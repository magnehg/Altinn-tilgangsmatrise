<?php
/**
 * tilganger.no – trinnvis datahenting: samme henting som hent_alt() i bygg-data-lib.php, men delt over mange korte
 * kall til oppdateringssiden (ping), så den passer på et webhotell der PHP-kall stoppes etter 30–120 sekunder.
 * Brukes av api/oppdater.php når oppdatering.modus er 'trinnvis'. Kan ikke kalles direkte (verktoy/ er sperret).
 *
 * En runde:
 *   1. grunnlag   tilgangspakke-eksporten, rollene og tjenesteregisteret (3 kall, alltid først i et ping)
 *   2. pakker     tjenester per pakke (rundt 223 kall)
 *   3. roller     pakker per rolle (rundt 128 kall)
 *   4. ikoner     ikonene til fullmaktsområdene
 *   5. regler     policy-reglene for hver tjeneste (rundt 3 400 kall: tjenesteregisteret pluss tjenestene
 *                 fra pakkene; det tyngste)
 *   6. bygg       sammenstilling, kontroller, maksFall og bytte av data/.aktiv, i et eget ping
 * En endringssjekk tar uendrede svar fra forrige kjøring og henter bare resten i trinn 2–5 (oftest ingen til noen få). En
 * rollesjekk gjør det samme, men henter alle rollene.
 * Hvert ping arbeider i høyst tidPerKall sekunder. Kall som går når fristen nås, får gå ferdig, men ingen kall (heller
 * ikke et nytt forsøk) varer forbi start + tidPerKall + kallTidsavbrudd ('slutt' i hent_mange); et kall som blir kuttet
 * der, tas i neste ping. Et ping varer altså høyst tidPerKall + kallTidsavbrudd sekunder pluss lagring.
 * meta.hentet er tidspunktet da grunnlaget ble hentet. Går en runde over flere vinduer (dager), er resten av dataene
 * hentet senere; det står i loggen ved bygget. Det som er hentet, lagres i
 * arbeidsmappa (lagringsmappa/oppdatering-arbeid, 0700, filene 0600, skrevet atomisk med rename) i biter:
 * <trinn>-<ping>-<bit>.json med indeksene på første linje og svarene på andre. En bit som er lagret, er ferdig;
 * blir et ping drept, hentes det som manglet, på nytt i neste ping. Svarene lagres som tekst (pakker, roller,
 * grunnlaget) eller ferdig tolket (ikoner, regler), og bygget setter dem sammen med de samme funksjonene som
 * hent_alt(), så datafilene blir byte-like med en samlet henting av de samme rådataene.
 *
 * Minne: hentetrinnene har bare én bit med svar i minnet om gangen (pluss jobblista). Grunnlaget tolker
 * tjenesteregisteret én gang for å sjekke det, og overgangen til «regler» leser svarene fra «pakker». Byggetrinnet
 * trenger alt samtidig, som en samlet henting (rundt 120–160 MB).
 */
declare(strict_types=1);

namespace Navigatoren\Bygg;

require_once __DIR__ . '/bygg-data-lib.php';

const TRINN = ['grunnlag', 'pakker', 'roller', 'ikoner', 'regler', 'bygg'];
const TRINN_BIT = 100;          // jobber per lagret bit
const TRINN_VERSJON = 1;        // formatet på arbeidsmappa; en mappe med annet format forkastes
const TRINN_MAKS_BYGGFORSOK = 2; // bygget prøves høyst så mange ganger i en runde (drept av tidsavbrudd/minne)

/* ---------- filer ---------- */

function trinn_json(mixed $v): string
{
    return json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
}

function trinn_les_json(string $fil): mixed
{
    $s = @file_get_contents($fil);
    if ($s === false) {
        throw new ByggFeil('Mangler ' . basename($fil) . ' i arbeidsmappa.');
    }
    return json_decode($s, true, 512, JSON_THROW_ON_ERROR);
}

/** Runden som pågår (runde.json), eller null. En mappe med annet format eller ødelagt runde.json regnes som ingen runde. */
function trinn_les_runde(string $A): ?array
{
    $r = json_decode((string) @file_get_contents($A . '/runde.json'), true);
    return is_array($r) && ($r['versjon'] ?? null) === TRINN_VERSJON && in_array($r['trinn'] ?? null, TRINN, true) ? $r : null;
}

function trinn_lagre_runde(string $A, array $r): void
{
    trinn_skriv($A . '/runde.json', json_encode($r, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR));
}

/** Sletter arbeidsmappa (en runde som er ferdig, feilet, for gammel eller erstattes med ?tving=1). */
function trinn_forkast(string $A): void
{
    if (file_exists($A) || is_link($A)) {
        fjern_mappe($A);
    }
}

/** Starter en ny runde i en tom arbeidsmappe. $type: 'full', 'endring' eller 'roller' (se oppd_type() i api/oppdater.php). */
function trinn_ny_runde(string $A, string $type = 'full'): array
{
    trinn_forkast($A);
    if (!@mkdir($A, 0700) && !is_dir($A)) {
        throw new ByggFeil('Kan ikke lage arbeidsmappa ' . $A);
    }
    @chmod($A, 0700);
    $na = time();
    $r = ['versjon' => TRINN_VERSJON, 'id' => gmdate('Ymd\THis\Z', $na) . '-' . bin2hex(random_bytes(3)), 'type' => $type, 'startet' => $na,
        'fetched' => null, 'trinn' => 'grunnlag', 'ping' => 0, 'feiledePing' => 0, 'byggForsok' => 0, 'pingPagar' => null,
        'antall' => [], 'tidHenting' => 0.0, 'sisteFeil' => null, 'sistePing' => null];
    trinn_lagre_runde($A, $r);
    return $r;
}

/** Bitene som er lagret for et trinn. */
function trinn_biter(string $A, string $trinn): array
{
    $f = glob($A . '/' . $trinn . '-*.json') ?: [];
    sort($f);
    return $f;
}

/** Lagrer en ferdig bit (indeks → svar): indeksene på første linje, svarene på andre. */
function trinn_skriv_bit(string $fil, array $bit): void
{
    trinn_skriv($fil, trinn_json(array_keys($bit)) . "\n" . trinn_json($bit) . "\n");
}

/** Indeksene som er ferdige i et trinn (leser bare første linje i hver bit). */
function trinn_ferdige(string $A, string $trinn): array
{
    $ferdige = [];
    foreach (trinn_biter($A, $trinn) as $f) {
        $h = @fopen($f, 'r');
        if ($h === false) {
            continue;
        }
        $linje = fgets($h);
        fclose($h);
        foreach (json_decode((string) $linje, true) ?: [] as $i) {
            $ferdige[(int) $i] = true;
        }
    }
    return $ferdige;
}

/** Alle svarene i et trinn: [indeks => svar] for 0 … $antall-1. Stopper hvis noe mangler. */
function trinn_resultater(string $A, string $trinn, int $antall): array
{
    $ut = [];
    foreach (trinn_biter($A, $trinn) as $f) {
        $linjer = explode("\n", (string) file_get_contents($f), 3);
        foreach (json_decode($linjer[1] ?? '', true, 512, JSON_THROW_ON_ERROR) ?: [] as $i => $v) {
            $ut[(int) $i] = $v;
        }
    }
    for ($i = 0; $i < $antall; $i++) {
        if (!array_key_exists($i, $ut)) {
            throw new ByggFeil(sprintf('Arbeidsmappa mangler svar %d i trinnet %s.', $i, $trinn));
        }
    }
    ksort($ut);
    return $ut;
}

/* ---------- trinnene ---------- */

/**
 * Valgene hent_mange får i et ping: frist (ingen nye kall etter den), slutt (ingen kall varer forbi den, heller ikke
 * nye forsøk: start + tidPerKall + kallTidsavbrudd) og logg.
 */
function trinn_hentevalg(array $valg, float $frist, array $k): array
{
    return ['frist' => $frist, 'slutt' => (float) $valg['start'] + (int) $k['tidPerKall'] + (int) $k['kallTidsavbrudd'],
        'logg' => $valg['logg'], 'logg_feil' => $valg['logg_feil'] ?? $valg['logg']];
}

/**
 * Trinn 1: grunnlaget. Lagrer svarene som tekst, sjekker dem som hent_alt() gjør, og lager jobblistene for trinn 2–4.
 * I en endringssjekk lagres svarene som ikke er endret, som ferdige biter, så trinnene bare henter resten.
 * Gir [] når alt er hentet, ellers lista over kall som feilet for godt.
 */
function trinn_grunnlag(string $A, array &$r, array $k, array $valg, float $frist): array
{
    // Listen over endringer først, mens pinget har god tid: uten den hentes alt.
    $lager = ($r['type'] ?? 'full') !== 'full' ? endringer_siden($valg['regellager'], ['frist' => null] + trinn_hentevalg($valg, $frist, $k)) : null;
    // Deretter det tyngste: tjenesteregisteret (rundt 10 MB) kan få hele pinget pluss ett vanlig kalls tid.
    $tot = (int) $k['tidPerKall'] + (int) $k['kallTidsavbrudd'];
    $jobb = static fn(string $url) => ['url' => $url, 'type' => 'json', 'raa' => true, 'forsok' => 2,
        'tidsavbrudd' => min(60, $tot), 'totaltid' => $tot];
    $svar = hent_mange([$jobb(AM . 'accesspackages/export'), $jobb(AM . 'roles'), $jobb(RR . 'resourcelist'),
        ...array_map(static fn($j) => ['raa' => true, 'totaltid' => $tot] + $j, sprakjobber())],
        trinn_hentevalg($valg, $frist, $k), SAMTIDIGE, null, $harde, $utsatt);
    // Nynorsk og engelsk stopper ikke runden: uten dem beholdes de forrige navnene.
    $harde = array_values(array_filter($harde, static fn($x) => $x[2] < 3));
    $utsatt = array_filter($utsatt, static fn($i) => $i < 3);
    if ($harde || $utsatt) {
        return $harde ?: [['grunnlaget', 'ikke ferdig før fristen']];
    }
    [$tExport, $tRoles, $tRlist] = $svar;
    $sprak = sprak_svar(array_map(static fn($t) => $t === null ? null : dekod_svar($t), array_slice($svar, 3)));
    $export = dekod_svar($tExport);
    $roles = dekod_svar($tRoles);
    $rlist = dekod_svar($tRlist);
    sjekk_grunnlag($export, $roles, $rlist); // kaster ByggFeil: runden feiler, som en samlet henting
    $pk = pakkeliste($export);
    trinn_skriv($A . '/jobber-pakker.json', trinn_json(array_map(static fn($t) => pakke_url($t), $pk)));
    trinn_skriv($A . '/jobber-roller.json', trinn_json(array_map(static fn($x) => rolle_url($x), $roles)));
    [$ikonjobber] = ikonjobber(omrader_fra($pk));
    trinn_skriv($A . '/jobber-ikoner.json', trinn_json(array_map(static fn($j) => $j['url'], $ikonjobber)));
    trinn_skriv($A . '/ressurs-ider.json', trinn_json(ressurs_ider($rlist)));
    if ($lager) {
        if ($r['type'] === 'roller') {
            $lager['roller'] = [];
        }
        foreach (uendrede_lister($lager, $pk, $roles, array_column($ikonjobber, 'url')) as $trinn => $bit) {
            trinn_skriv_bit("$A/$trinn-00000-000.json", $bit);
        }
        trinn_skriv($A . '/endret.json', trinn_json(array_keys($lager['endret'])));
    }
    unset($export, $roles, $rlist, $pk, $lager);
    trinn_skriv($A . '/grunnlag-export.txt', (string) $tExport);
    trinn_skriv($A . '/grunnlag-roles.txt', (string) $tRoles);
    trinn_skriv($A . '/grunnlag-rlist.txt', (string) $tRlist);
    trinn_skriv($A . '/grunnlag-sprak.json', trinn_json($sprak));
    $r['fetched'] = gmdate('Y-m-d\TH:i:sP'); // som 'fetched' i hent_alt(): når grunnlaget ble hentet
    return [];
}

/** Hent-jobbene for et listetrinn (trinn 2–5), fra jobblista som er lagret. */
function trinn_jobber(string $A, string $trinn, array $k): array
{
    $tid = (int) $k['kallTidsavbrudd'];
    $urler = trinn_les_json($A . '/jobber-' . $trinn . '.json');
    if ($trinn === 'regler') {
        $urler = array_map(static fn($id) => regel_url($id), $urler);
    }
    return array_map(static fn(string $u) => match ($trinn) {
        'ikoner' => ['url' => $u, 'type' => 'ikon', 'forsok' => 1, 'tidsavbrudd' => min(30, $tid), 'totaltid' => $tid],
        'regler' => ['url' => $u, 'reserve' => dirname($u), 'type' => 'json', 'forsok' => 3, 'tidsavbrudd' => min(60, $tid), 'totaltid' => $tid],
        default => ['url' => $u, 'type' => 'json', 'raa' => true, 'forsok' => 4, 'tidsavbrudd' => min(60, $tid), 'totaltid' => $tid],
    }, $urler);
}

/** Det som lagres for ett svar: tekst (pakker, roller), data-URI (ikoner) eller ferdige regler (null = ingen policy). */
function trinn_verdi(string $trinn, mixed $svar): mixed
{
    return $trinn === 'regler' ? ($svar === null ? null : regler_fra_policy($svar)) : $svar;
}

/**
 * Trinn 2–5: henter det som mangler i biter av TRINN_BIT, til fristen. Hver ferdig bit lagres med en gang.
 * Gir [ferdig, harde]: ferdig når alle jobbene i trinnet har svar; harde er kall som feilet for godt i dette pinget
 * (de lagres ikke og prøves igjen i neste ping).
 */
function trinn_liste(string $A, string $trinn, array &$r, array $k, array $valg, float $frist): array
{
    $jobber = trinn_jobber($A, $trinn, $k);
    $r['antall'][$trinn] = count($jobber);
    $ferdige = trinn_ferdige($A, $trinn);
    $mangler = array_values(array_filter(array_keys($jobber), static fn($i) => !isset($ferdige[$i])));
    $alle_harde = [];
    $bitnr = 0;
    foreach (array_chunk($mangler, TRINN_BIT) as $bit) {
        if (microtime(true) >= $frist) {
            break;
        }
        $svar = hent_mange(array_map(static fn($i) => $jobber[$i], $bit), trinn_hentevalg($valg, $frist, $k), SAMTIDIGE, null, $harde, $utsatt);
        $feilet = [];
        foreach ($harde as [$url]) {
            $feilet[$url] = true;
        }
        $ikke = array_flip($utsatt);
        $lagre = [];
        foreach ($bit as $n => $i) {
            if (!isset($ikke[$n]) && !isset($feilet[$jobber[$i]['url']])) {
                $lagre[$i] = trinn_verdi($trinn, $svar[$n]);
            }
        }
        if ($lagre) {
            trinn_skriv_bit(sprintf('%s/%s-%05d-%03d.json', $A, $trinn, $r['ping'], $bitnr++), $lagre);
            foreach ($lagre as $i => $_) {
                $ferdige[$i] = true;
            }
        }
        unset($svar, $lagre);
        if ($harde) {
            $alle_harde = $harde;
            break; // ikke fortsett mot en tjener som feiler; neste ping prøver igjen
        }
    }
    return [count($ferdige) >= count($jobber), $alle_harde];
}

/**
 * Ved overgangen til «regler»: tjenestene det skal hentes regler for (som i hent_alt()). I en endringsrunde lagres
 * reglene som ikke er endret, som en ferdig bit, så trinnet bare henter resten.
 */
function trinn_forbered_regler(string $A, array $r, array $valg): void
{
    $antall = count(trinn_les_json($A . '/jobber-pakker.json'));
    $pres = array_map(static fn($t) => dekod_svar($t), trinn_resultater($A, 'pakker', $antall));
    $ids = regel_ider(trinn_les_json($A . '/ressurs-ider.json'), $pres);
    unset($pres);
    if (($r['type'] ?? 'full') !== 'full') {
        $lager = is_file($A . '/endret.json') ? les_regellager($valg['regellager']) : null; // uten listen over endringer hentes alle
        if ($lager) {
            $lager['endret'] = array_fill_keys(trinn_les_json($A . '/endret.json'), true);
        }
        $kjente = uendrede_regler($lager, $ids, dekod_svar((string) file_get_contents($A . '/grunnlag-rlist.txt')), $valg);
        $bit = [];
        foreach ($ids as $n => $id) {
            if (array_key_exists($id, $kjente)) {
                $bit[$n] = $kjente[$id];
            }
        }
        trinn_skriv_bit($A . '/regler-00000-000.json', $bit);
    }
    trinn_skriv($A . '/jobber-regler.json', trinn_json($ids));
}

/** Setter sammen rådataene fra arbeidsmappa: [altinn, rules, rlist, extra], som hent_alt(). */
function trinn_kilder(string $A, array $r, array $valg): array
{
    $export = dekod_svar((string) file_get_contents($A . '/grunnlag-export.txt'));
    $roles = dekod_svar((string) file_get_contents($A . '/grunnlag-roles.txt'));
    $rlist = dekod_svar((string) file_get_contents($A . '/grunnlag-rlist.txt'));
    sjekk_grunnlag($export, $roles, $rlist);
    $pk = pakkeliste($export);
    $pres = array_map(static fn($t) => dekod_svar($t), trinn_resultater($A, 'pakker', count($pk)));
    $rpk = array_map(static fn($t) => dekod_svar($t), trinn_resultater($A, 'roller', count($roles)));
    [$R, $areas, $packages, $extra] = sett_sammen_pakker($rlist, $pk, $pres);
    unset($pres);
    [$ikonjobber, $plass] = ikonjobber($areas);
    $areas = sett_inn_ikoner($areas, $plass, trinn_resultater($A, 'ikoner', count($ikonjobber)));
    $outroles = sett_sammen_roller($roles, $rpk);
    $altinn = ['fetched' => $r['fetched'], 'areas' => $areas, 'packages' => $packages, 'roles' => $outroles, 'resources' => dikt($R),
        'sprak' => is_file($A . '/grunnlag-sprak.json') ? trinn_les_json($A . '/grunnlag-sprak.json') : []];
    $ids = sorterte_nokler($R);
    if ($ids !== trinn_les_json($A . '/jobber-regler.json')) {
        throw new ByggFeil('Tjenestelista i arbeidsmappa stemmer ikke med grunnlaget. Runden forkastes.');
    }
    $regler = trinn_resultater($A, 'regler', count($ids));
    $rules = [];
    $mangler = 0;
    foreach ($ids as $n => $i) {
        if ($regler[$n] === null) {
            $mangler++;
        } else {
            $rules[$i] = dikt($regler[$n]);
        }
    }
    logg($valg, sprintf('Regler hentet for %d tjenester, %d manglet.', count($rules), $mangler));
    return [$altinn, $rules, $rlist, $extra];
}

/** Trinnet og fremdriften i runden, til svar og status: ['trinn', 'trinnNr' => «N/6», 'fremdrift' => «N/M»]. */
function trinn_fremdrift(string $A, array $r): array
{
    $t = $r['trinn'];
    $nr = array_search($t, TRINN, true) + 1;
    if ($t === 'grunnlag') {
        $fremdrift = '0/3';
    } elseif ($t === 'bygg') {
        $fremdrift = '0/1';
    } else {
        $antall = $r['antall'][$t] ?? null;
        if ($antall === null) {
            $j = json_decode((string) @file_get_contents($A . '/jobber-' . $t . '.json'), true);
            $antall = is_array($j) ? count($j) : 0;
        }
        $fremdrift = count(trinn_ferdige($A, $t)) . '/' . $antall;
    }
    return ['trinn' => $t, 'trinnNr' => $nr . '/' . count(TRINN), 'fremdrift' => $fremdrift];
}

/**
 * Gjør ett pings arbeid i runden $r (låsen er holdt av kalleren). Valg:
 *   start (microtime da pinget begynte), ut (datamappa), regellager (reglene fra forrige kjøring), maks_fall, logg (funksjon), logg_feil.
 * $k er konfigen (tidPerKall, kallTidsavbrudd, maksFeiledePing).
 * Gir [runde, utfall, melding, resultat]: utfall 'fortsetter' (runden går videre i neste ping), 'ferdig' (dataene
 * er byttet; resultat fra bygg_kjor) eller 'feilet' (runden er over; ingenting er skrevet i data/).
 * Runden lagres i arbeidsmappa etter hvert trinn; kalleren lagrer den til slutt.
 */
function trinn_arbeid(string $A, array $r, array $k, array $valg): array
{
    $hentet = false; // har dette pinget hentet noe? Bygget får i så fall et eget ping.
    $t0 = microtime(true);
    try {
        [$utfall, $melding, $res, $harde] = trinn_steg($A, $r, $k, $valg, $hentet);
    } catch (ByggFeil $e) {
        [$utfall, $melding, $res, $harde] = ['feilet', $e->getMessage(), null, []];
    }
    // shortcut: kallene i et ping som blir drept, telles ikke; lagre tallene per bit hvis loggen må være nøyaktig
    foreach (kallteller() as $kat => $n) {
        $r['kall'][$kat] = ($r['kall'][$kat] ?? 0) + $n;
    }
    if ($hentet) {
        $r['tidHenting'] = round((float) $r['tidHenting'] + microtime(true) - $t0, 1);
    }
    if ($utfall === 'fortsetter' && $harde) {
        $r['feiledePing']++;
        $eks = implode('; ', array_map(static fn($x) => $x[0] . ' (' . $x[1] . ')', array_slice($harde, 0, 3)));
        $r['sisteFeil'] = sprintf('%d kall feilet i trinnet %s (f.eks. %s)', count($harde), $r['trinn'], $eks);
        logg($valg, 'Merk: ' . $r['sisteFeil'] . sprintf('. Prøves igjen i neste ping (%d av høyst %d ping med feil).',
            $r['feiledePing'], (int) $k['maksFeiledePing']));
        if ($r['feiledePing'] >= (int) $k['maksFeiledePing']) {
            return [$r, 'feilet', sprintf('%d ping med feil i runden; sist: %s.', $r['feiledePing'], $r['sisteFeil']), null];
        }
    }
    return [$r, $utfall, $melding, $res];
}

/** Selve arbeidet i trinn_arbeid(). Gir [utfall, melding, resultat, harde]. */
function trinn_steg(string $A, array &$r, array $k, array $valg, bool &$hentet): array
{
    $frist = $valg['start'] + (float) $k['tidPerKall'];
    while (microtime(true) < $frist || $r['trinn'] === 'bygg') {
        $t = $r['trinn'];
        if ($t === 'bygg') {
            if ($hentet) {
                break;
            }
            if ($r['byggForsok'] >= TRINN_MAKS_BYGGFORSOK) {
                return ['feilet', sprintf('Bygget ble avbrutt %d ganger (tidsavbrudd eller minnegrense i PHP?).', $r['byggForsok']), null, []];
            }
            $r['byggForsok']++;
            trinn_lagre_runde($A, $r); // telles før bygget, så et ping som blir drept, også telles
            $hentetTs = is_string($r['fetched'] ?? null) ? strtotime($r['fetched']) : false;
            if ($hentetTs !== false && time() - $hentetTs > 7200) {
                // meta.hentet er tidspunktet for grunnlaget; resten av dataene er hentet senere (runden gikk over flere vinduer).
                logg($valg, sprintf('Merk: runden gikk over %.1f timer: meta.hentet (%s) er når grunnlaget ble hentet, resten er hentet senere.',
                    (time() - $hentetTs) / 3600, $r['fetched']));
            }
            logg($valg, 'Bygger dataene …');
            $runde = $r;
            try {
                $res = bygg_kjor([
                    'ut' => $valg['ut'],
                    'versjonert' => true,
                    'maks_fall' => (float) $valg['maks_fall'],
                    'logg' => $valg['logg'],
                    'logg_feil' => $valg['logg_feil'] ?? $valg['logg'],
                    'regellager' => $valg['regellager'],
                    'kilder_fra' => static fn() => trinn_kilder($A, $runde, $valg),
                ]);
            } catch (ByggOpptatt $e) {
                $r['byggForsok']--; // en annen kjøring bygger nå; prøv igjen i neste ping
                return ['fortsetter', '', null, [['bygget', $e->getMessage()]]];
            }
            return ['ferdig', '', $res, []];
        }
        $hentet = true;
        if ($t === 'grunnlag') {
            $harde = trinn_grunnlag($A, $r, $k, $valg, $frist);
            if ($harde) {
                return ['fortsetter', '', null, $harde];
            }
            $r['trinn'] = 'pakker';
            logg($valg, 'Grunnlaget er hentet (tilgangspakker, roller, tjenesteregisteret).');
        } else {
            [$ferdig, $harde] = trinn_liste($A, $t, $r, $k, $valg, $frist);
            if ($harde || !$ferdig) {
                return ['fortsetter', '', null, $harde];
            }
            $neste = TRINN[array_search($t, TRINN, true) + 1];
            if ($neste === 'regler') {
                trinn_forbered_regler($A, $r, $valg);
            }
            logg($valg, sprintf('Trinnet %s er ferdig (%d svar).', $t, $r['antall'][$t] ?? 0));
            $r['trinn'] = $neste;
        }
        trinn_lagre_runde($A, $r);
    }
    return ['fortsetter', '', null, []];
}
