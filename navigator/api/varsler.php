<?php
/**
 * tilganger.no – varslene bak bjellen: loggen på Min side, valgene per type, svar på invitasjoner og nettleservarsler (Web Push).
 * Lastes av api/roller.php og bruker lagringen der. Samle-e-posten sendes av r_varsle().
 *
 *   varsler/<konto-id>.json   {varsler: […] (nyeste først, slettes etter 90 dager), sett: hvor langt i endringsloggen kontoen er varslet}
 *   .vapid                    nøkkelen nettleservarslene signeres med (lages første gang)
 * I kontofila: varselvalg {type: {epost, nettleser}} og nettlesere [{endepunkt, p256dh, auth, nokkel}]. nokkel er innloggingen i
 * nettleseren, så varslene stopper når den logges ut.
 *
 *   GET    /api/konto/varsler        {uleste, varsler}
 *   PUT    /api/konto/varsler        {lest: id} eller {lest: true} (alle)
 *   GET    /api/konto/varselvalg     {valg, hyppighet, nokkel (offentlig, til nettleseren), her: varsles denne innloggingen?}
 *   PUT    /api/konto/varselvalg     {type, kanal: epost|nettleser, paa} → som GET
 *   POST   /api/konto/nettleser      {endepunkt, p256dh, auth} slår på varsler i nettleseren. DELETE slår dem av
 *   POST   /api/konto/provevarsel    {minutter: 0–15} et prøvevarsel til nettleserne til kontoen → {tid}
 *   POST   /api/konto/provevent      {token} fra serveren til seg selv: fortsetter ventetiden (v_prove())
 *   POST   /api/konto/invitasjon     {arbeidsomrade, godta}
 */
declare(strict_types=1);

if (!defined('DATANAVIGATOR_API')) {
    http_response_code(403);
    exit;
}

/** Typene i «Varselvalg», og hva som er på fra start. null = alltid på. «På siden» er alltid på. */
const V_TYPER = [
    'folger' => ['epost' => true, 'nettleser' => false],
    'arbeid' => ['epost' => null, 'nettleser' => true],
    'andre' => ['epost' => false, 'nettleser' => true],
    'nyheter' => ['epost' => false, 'nettleser' => false],
    'brukere' => ['epost' => false, 'nettleser' => true], // bare for den som driver nettstedet
];
const V_BEHOLD = 90 * 86400;
const V_MAKS = 300;           // varsler per konto
const V_MAKS_NETTLESERE = 10;
const V_PROVE_MAKS = 15;      // minutter et prøvevarsel kan vente
const V_TTL = 3 * 86400;      // så lenge varselet venter på en nettleser som er av
/** Meldingstjenestene nettleserne bruker. Bare hit sendes noe, ellers kunne en konto fått serveren til å kalle hvem som helst. */
const V_TJENESTER = '~^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)/~';

function v_valg(array $k, string $type, string $kanal): bool
{
    return V_TYPER[$type][$kanal] === null || ($k['varselvalg'][$type][$kanal] ?? V_TYPER[$type][$kanal]);
}

/** Får kontoen e-post uten å være i bruk? Da slettes den ikke etter 12 måneder. */
function v_far_epost(array $k): bool
{
    return (($k['folger']['varsler'] ?? []) !== [] && v_valg($k, 'folger', 'epost')) || v_valg($k, 'nyheter', 'epost');
}

function v_les(string $kid): array
{
    $v = r_les_fil(rsti('varsler', "$kid.json")) ?? [];
    $v['varsler'] = array_values(array_filter($v['varsler'] ?? [], fn($x) => $x['tid'] > time() - V_BEHOLD));
    return $v;
}

function v_lagre(string $kid, array $v): void
{
    r_skriv(rsti('varsler', "$kid.json"), $v);
}

/** Det som er endret til og med $til, er varslet. */
function v_sett(string $kid, string $til): void
{
    v_lagre($kid, ['sett' => $til] + v_les($kid));
}

/**
 * Et nytt varsel til kontoen. Kalles med låsen. Et ulest varsel i samme gruppe byttes ut med det nye og teller opp.
 * $brev: e-posten som sendes med en gang (Arbeidsområdet); de andre typene samles av r_varsle().
 */
function v_nytt(string $kid, string $type, array $x, ?array $brev = null): void
{
    $k = r_konto($kid);
    if ($k === null) {
        return;
    }
    $v = v_les($kid);
    $x += ['id' => bin2hex(random_bytes(6)), 'type' => $type, 'tid' => time(), 'lest' => false, 'antall' => 1,
        'venter' => $type !== 'folger' && $brev === null && v_valg($k, $type, 'epost')];
    $nettleser = v_valg($k, $type, 'nettleser') && v_nettlesere($k) !== [];
    $x['kanaler'] = array_values(array_filter([$brev !== null || v_valg($k, $type, 'epost') ? 'epost' : null, $nettleser ? 'nettleser' : null]));
    foreach ($v['varsler'] as $i => $g) {
        if (isset($x['gruppe']) && ($g['gruppe'] ?? null) === $x['gruppe'] && !$g['lest']) {
            $x['id'] = $g['id'];
            $x['antall'] += $g['antall'];
            if (isset($x['objekter'])) {
                $x['objekter'] = array_slice(array_values(array_unique([...$x['objekter'], ...$g['objekter']], SORT_REGULAR)), 0, 4);
            }
            $nettleser = $nettleser && $g['tid'] < $x['tid'] - 3600; // mange lagringer på rad gir ett varsel i nettleseren
            unset($v['varsler'][$i]);
        }
    }
    $v['varsler'] = array_slice([$x, ...$v['varsler']], 0, V_MAKS);
    v_lagre($kid, $v);
    if ($brev !== null) {
        v_ko(fn() => r_send_trygt(fn() => r_send_epost($k['epost'], ...$brev)));
    }
    if ($nettleser) {
        v_ko(fn() => v_send($kid, $x));
    }
}

/** E-post og nettleservarsler sendes når svaret er levert og låsen er sluppet. */
function v_ko(callable $f): void
{
    static $ko = [];
    if ($ko === []) {
        register_shutdown_function(static function () use (&$ko): void {
            r_laas_opp();
            while ($f = array_shift($ko)) {
                try {
                    $f();
                } catch (Throwable $e) {
                    r_feillogg('varsel feilet: ' . $e->getMessage());
                }
            }
        });
    }
    $ko[] = $f;
}

/* ---------- hendelsene ---------- */

/** Fra r_logg(): en profil eller pakke er endret. De andre i arbeidsområdet varsles. */
function v_logg(array $ws, string $av, string $hva, string $navn, string $detaljer): void
{
    [$felt, $handling] = explode('.', $hva) + ['', ''];
    if (!in_array($felt, ['rolle', 'pakke'], true) || $av === R_SYSTEM_AV) {
        return;
    }
    $id = array_column($ws[$felt === 'rolle' ? 'roller' : 'pakker'], 'id', 'navn')[$navn] ?? null;
    foreach ($ws['medlemmer'] as $m) {
        if ($m['godtatt'] !== null && !str_ends_with($av, '|' . $m['konto'])) {
            v_nytt($m['konto'], 'andre', ['mal' => $handling, 'ikon' => $felt === 'rolle' ? 'profil' : 'pakke', 'navn' => $navn, 'av' => $av, 'ws' => $ws['navn'],
                'detaljer' => mb_strimwidth($detaljer, 0, 160, ' …'), 'gruppe' => "$hva:{$ws['id']}:" . ($id ?? $navn) . ":$av",
                'lenke' => "#/roller/{$ws['id']}/" . ($id === null || $handling === 'slettet' ? 'logg' : "$felt/$id")]);
        }
    }
}

/** Noe har skjedd med et arbeidsområde: invitasjon, ny-eier, fjernet, slettes eller slettet. Har invitasjonen eller advarselen sin egen e-post, er $brev null. */
function v_arbeid(string $kid, string $mal, array $ws, ?string $av): void
{
    $x = ['mal' => $mal, 'ikon' => 'mappe', 'ws' => $ws['navn'], 'av' => $av, 'aid' => $ws['id'],
        'lenke' => in_array($mal, ['ny-eier', 'slettes'], true) ? "#/roller/{$ws['id']}" : null] + ($mal === 'invitasjon' ? ['gruppe' => "invitasjon:{$ws['id']}"] : []);
    $egen = in_array($mal, ['invitasjon', 'slettes'], true);
    [$tittel, $detalj] = v_tekst($x + ['antall' => 1], true);
    v_nytt($kid, 'arbeid', $x + ['antall' => 1, 'venter' => false], $egen ? null : r_brev_hendelse($tittel, $detalj, $x['lenke']));
}

/** Et innlegg er publisert. Alle med konto får varselet, unntatt den som skrev det. */
function v_nyhet(array $innlegg, string $av): void
{
    // shortcut: én fil per konto skrives i samme forespørsel; ved mange tusen kontoer må det flyttes til oppdateringen
    foreach (glob(rsti('kontoer', '*.json')) ?: [] as $f) {
        if (($kid = basename($f, '.json')) !== $av && r_uten_skadet(fn() => r_konto($kid)) !== null) {
            v_nytt($kid, 'nyheter', ['mal' => 'nyhet', 'ikon' => $innlegg['kategori'], 'navn' => $innlegg['tittel'], 'innlegg' => $innlegg['id'], 'lenke' => '#/tips/' . $innlegg['id']]);
        }
    }
}

/** Noen logger inn for første gang. Den som driver nettstedet, varsles. Adressen slås opp når varselet vises, så den ikke blir liggende når kontoen slettes. */
function v_ny_bruker(string $kid): void
{
    $drift = r_konto_id(r_drift_epost());
    if ($kid !== $drift) {
        v_nytt($drift, 'brukere', ['mal' => 'ny-bruker', 'ikon' => 'person', 'bruker' => $kid, 'lenke' => '#/roller/min-side']);
    }
}

/** Hemmeligheten hos en innloggingsleverandør utløper snart. Den som driver nettstedet, får alltid e-post. */
function v_hemmelighet_utloper(string $leverandor, string $dato): void
{
    $x = ['mal' => 'hemmelighet', 'ikon' => 'person', 'navn' => R_LEVERANDORER[$leverandor]['navn'], 'dato' => date('d.m.Y', strtotime($dato)), 'lenke' => '#/roller/palogging'];
    [$tittel, $detalj] = v_tekst($x, true);
    v_nytt(r_konto_id(r_drift_epost()), 'arbeid', $x, ['Innloggingen på tilganger.no trenger ny hemmelighet', r_brev_hendelse($tittel, $detalj, $x['lenke'])[1]]);
}

/** Endringene i det kontoen følger, siden sist. Ett varsel for hver ting som følges. Kalles av r_varsle() etter hver henting. */
function v_folger(string $mappe, string $hentet, callable $hentLogg): void
{
    foreach (glob(rsti('kontoer', '*.json')) ?: [] as $fil) {
        $kid = basename($fil, '.json');
        r_laas();
        try {
            $k = r_uten_skadet(fn() => r_konto($kid));
            if (($k['folger']['varsler'] ?? []) === []) {
                continue;
            }
            $sett = v_les($kid)['sett'] ?? $k['folger']['til'];
            if (strtotime($sett) >= strtotime($hentet)) {
                continue;
            }
            $folger = array_flip($k['folger']['varsler']);
            $treff = [];
            foreach ($hentLogg() as [$x, $n]) {
                if (strtotime($x['tid']) <= strtotime($sett) || in_array(endringskategori($x), ENDRINGER_SKJULT, true) || !($felles = array_intersect_key($n, $folger))) {
                    continue;
                }
                // Det nærmeste: selve tingen, så tjenesten, pakken, rollen, eieren og til slutt området.
                $rang = ['tjeneste' => 1, 'pakke' => 2, 'rolle' => 3, 'eier' => 4, 'omrade' => 5];
                $mal = array_keys($felles);
                usort($mal, fn($a, $b) => ($a !== "{$x['type']}:{$x['id']}") <=> ($b !== "{$x['type']}:{$x['id']}") ?: $rang[strtok($a, ':')] <=> $rang[strtok($b, ':')]);
                $treff[$mal[0]][] = $x;
            }
            foreach ($treff as $n => $linjer) {
                [$type, $id] = explode(':', $n, 2);
                $objekter = array_map(fn($x) => [$x['type'], $x['id'], $x['navn']], array_reverse($linjer));
                v_nytt($kid, 'folger', ['mal' => 'folger', 'ikon' => $type, 'objekt' => [$type, $id], 'gruppe' => "folger:$n", 'antall' => count($linjer),
                    'objekter' => array_slice(array_values(array_unique($objekter, SORT_REGULAR)), 0, 4), 'lenke' => "#/$type/" . rawurlencode($id)]
                    + (count($linjer) === 1 ? ['linje' => array_diff_key($linjer[0], ['endr' => 1])] : []));
            }
            v_sett($kid, $hentet);
        } finally {
            r_laas_opp();
        }
    }
}

/* ---------- tekstene ---------- */

/** [tittel, detalj]. $nb: til e-post og nettleservarsler, som er på bokmål og uten lenker andre har skrevet inn. */
function v_tekst(array $x, bool $nb = false): array
{
    $t = static fn(string $mal, string ...$inn): string => strtr($nb ? $mal : tr_tekst($mal), array_combine(array_map(fn($i) => '{' . $i . '}', array_keys($inn)), $inn));
    $fri = static fn(string $s): string => $nb ? r_epost_navn($s) : $s;
    $av = r_person_vis($x['av'] ?? null) ?? '';
    $ws = $fri($x['ws'] ?? '');
    if ($x['mal'] === 'folger') {
        $D = data();
        $navn = static fn(array $o): string => ($o[1] === null ? null : ($nb ? $D['nb']["$o[0]:$o[1]"] ?? null : null) ?? objektnavn($D, $o[0], $o[1])) ?? $o[2] ?? $o[1];
        $tittel = $navn($x['objekt']);
        if ($x['antall'] > 1) {
            return [$t('{0}: {1} endringer', $tittel, (string) $x['antall']), implode(', ', array_map($navn, array_slice($x['objekter'], 0, 3))) . (count($x['objekter']) > 3 ? ' …' : '')];
        }
        $l = $x['linje'] + ['ref' => [], 'eier' => null];
        $l = $nb || sprak() === null ? $l : sprak_logg($D, $l + ['eierId' => null]);
        $hva = implode('. ', array_filter([['ny' => $t('Ny tjeneste'), 'borte' => $t('Tjenesten er fjernet')][$l['kat']] ?? '', $l['tekst']]));
        return [$tittel, [$l['type'], $l['id']] === $x['objekt'] ? $hva : "{$l['navn']}: $hva"];
    }
    return match ($x['mal']) {
        'invitasjon' => [$t('Invitasjon til «{0}»', $ws), $t('Fra {0}', $av)],
        'ny-eier' => [$t('Du er ny eier av «{0}»', $ws), $t('Overført fra {0}', $av)],
        'fjernet' => [$t('Du er fjernet fra «{0}»', $ws), $t('Fjernet av {0}', $av)],
        'slettes' => [$t('«{0}» slettes om 30 dager', $ws), $t('Ikke åpnet på 12 måneder. Åpne det for å beholde det.')],
        'slettet' => [$t('«{0}» er slettet', $ws), $av === '' ? $t('Ikke åpnet på 13 måneder') : $t('Slettet av {0}', $av)],
        'ny-bruker' => [$t('Ny bruker'), r_uten_skadet(fn() => r_konto($x['bruker']))['epost'] ?? $t('Kontoen er slettet')],
        'hemmelighet' => [$t('Hemmeligheten for {0} utløper {1}', $x['navn'], $x['dato']), $t('Lag en ny hos {0}, og legg den inn på Min side', $x['navn'])],
        'prove' => [$t('Prøvevarsel'), $t('Varslene virker.')],
        'nyhet' => [$x['navn'], $t($x['ikon'] === 'tips' ? 'Tips og triks' : 'Nyhet')],
        default => [$t(['opprettet' => '{0} er ny', 'slettet' => '{0} er slettet'][$x['mal']] ?? '{0} er endret', $fri($x['navn'])),
            $x['antall'] > 1 ? $t('{0} endringer av {1} i «{2}»', (string) $x['antall'], $av, $ws) : $t('{0} i «{1}»', $av, $ws) . ($x['detaljer'] === '' ? '' : ': ' . $fri($x['detaljer']))],
    };
}

/** Invitasjonen som venter på svar, eller null. */
function v_venter(string $kid, string $aid): ?array
{
    foreach (r_uten_skadet(fn() => r_ws($aid))['medlemmer'] ?? [] as $m) {
        if ($m['konto'] === $kid && $m['godtatt'] === null && (int) $m['invitasjonUtloper'] >= time()) {
            return $m;
        }
    }
    return null;
}

function v_vis(array $k): array
{
    $innlegg = null;
    $ut = [];
    foreach (v_les($k['id'])['varsler'] as $x) {
        if (isset($x['innlegg'])) {
            $innlegg ??= array_column((r_les_fil(rsti('innlegg.json')) ?? [])['innlegg'] ?? [], 'utkast', 'id');
            if ($innlegg[$x['innlegg']] ?? true) {
                continue; // slettet eller gjort om til utkast
            }
        }
        [$tittel, $detalj] = v_tekst($x);
        $m = $x['mal'] === 'invitasjon' ? v_venter($k['id'], $x['aid']) : null;
        $ut[] = ['id' => $x['id'], 'ikon' => $x['ikon'], 'tittel' => $tittel, 'detalj' => $detalj, 'lenke' => $x['lenke'] ?? null, 'tid' => r_iso($x['tid']), 'kanaler' => $x['kanaler'],
            'lest' => $x['lest'] && $m === null] + ($m === null ? [] : ['krever' => ['arbeidsomrade' => $x['aid'], 'utloper' => r_iso((int) $m['invitasjonUtloper'])]]);
    }
    return ['uleste' => count(array_filter($ut, fn($x) => !$x['lest'])), 'varsler' => $ut];
}

/* ---------- rutene ---------- */

/** null når ruten ikke er en av disse. */
function v_rute(string $rute, string $m): ?array
{
    switch ($rute) {
        case 'varsler':
            r_metode($m, ['GET', 'PUT']);
            $k = r_innlogget();
            if ($m === 'PUT') {
                $lest = r_kropp()['lest'] ?? null;
                if ($lest !== true && !is_string($lest)) {
                    throw new RFeil('Ugyldig verdi.', 400, 'felt', ['felt' => 'lest']);
                }
                $v = v_les($k['id']);
                foreach ($v['varsler'] as &$x) {
                    $x['lest'] = $x['lest'] || $lest === true || $x['id'] === $lest;
                }
                unset($x);
                v_lagre($k['id'], $v);
                return [200, ['lagret' => true]];
            }
            return [200, v_vis($k)];
        case 'varselvalg':
            r_metode($m, ['GET', 'PUT']);
            $k = r_innlogget();
            if ($m === 'PUT') {
                $b = r_kropp();
                [$type, $kanal, $paa] = [$b['type'] ?? null, $b['kanal'] ?? null, $b['paa'] ?? null];
                if (!is_string($type) || !is_string($kanal) || !is_bool(V_TYPER[$type][$kanal] ?? null) || !is_bool($paa) || ($type === 'brukere' && !r_driver($k))) {
                    throw new RFeil('Ugyldig verdi.', 400, 'felt', ['felt' => 'paa']);
                }
                if ($type === 'folger' && $kanal === 'epost' && $paa && !v_valg($k, $type, $kanal) && isset($k['folger'])) {
                    $k['folger'] = ['til' => data()['meta']['hentet'], 'kjort' => time()] + $k['folger']; // ikke e-post om det som skjedde mens den var av
                }
                $k['varselvalg'][$type][$kanal] = $paa;
                $innlogging = $k['_nokkel'];
                r_lagre_konto($k);
                $k['_nokkel'] = $innlogging;
            }
            $valg = [];
            foreach (array_diff_key(V_TYPER, r_driver($k) ? [] : ['brukere' => 1]) as $type => $kanaler) {
                foreach ($kanaler as $kanal => $std) {
                    $valg[$type][$kanal] = $std === null ? null : v_valg($k, $type, $kanal);
                }
            }
            try {
                $nokkel = v_b64(v_punkt(v_vapid()));
            } catch (RuntimeException $e) {
                r_feillogg('nettleservarsler: ' . $e->getMessage());
                $nokkel = null;
            }
            return [200, ['valg' => $valg, 'hyppighet' => $k['folger']['hyppighet'] ?? 'daglig', 'nokkel' => $nokkel,
                'noen' => v_nettlesere($k) !== [], 'her' => in_array($k['_nokkel'], array_column($k['nettlesere'] ?? [], 'nokkel'), true)]];
        case 'nettleser':
            r_metode($m, ['POST', 'DELETE']);
            $k = r_innlogget();
            $andre = array_values(array_filter($k['nettlesere'] ?? [], fn($n) => $n['nokkel'] !== $k['_nokkel']));
            if ($m === 'POST') {
                $b = r_kropp();
                $e = $b['endepunkt'] ?? null;
                $n = ['p256dh' => v_fra_b64($b['p256dh'] ?? null), 'auth' => v_fra_b64($b['auth'] ?? null)];
                if (!is_string($e) || strlen($e) > 1000 || !(preg_match(V_TJENESTER, $e) || (r_utvikling() && preg_match('~^http://127\.0\.0\.1:\d+/~', $e)))
                    || strlen($n['p256dh']) !== 65 || $n['p256dh'][0] !== "\x04" || strlen($n['auth']) !== 16) {
                    throw new RFeil('Nettleseren støttes ikke.', 400, 'felt', ['felt' => 'endepunkt']);
                }
                $andre = array_values(array_filter($andre, fn($x) => $x['endepunkt'] !== $e));
                $andre[] = ['endepunkt' => $e, 'p256dh' => v_b64($n['p256dh']), 'auth' => v_b64($n['auth']), 'nokkel' => $k['_nokkel']];
            }
            $k['nettlesere'] = array_slice($andre, -V_MAKS_NETTLESERE);
            r_lagre_konto($k);
            return [200, ['her' => $m === 'POST']];
        case 'provevarsel':
            r_metode($m, ['POST']);
            $k = r_innlogget();
            $min = r_kropp()['minutter'] ?? null;
            if (!is_int($min) || $min < 0 || $min > V_PROVE_MAKS) {
                throw new RFeil('Skriv et helt tall fra 0 til ' . V_PROVE_MAKS . '.', 400, 'felt', ['felt' => 'minutter']);
            }
            if (v_nettlesere($k) === []) {
                throw new RFeil('Slå på nettleservarsler først.', 409, 'nettleser');
            }
            r_grense('prove|' . $k['id'], 20);
            $tid = time() + 60 * $min;
            v_lagre($k['id'], ['prove' => $tid] + v_les($k['id'])); // et nytt prøvevarsel erstatter det som venter
            v_ko(fn() => v_ko(fn() => v_prove($k['id'], $tid))); // bakerst, så e-postene i køen ikke venter på den
            return [202, ['tid' => r_iso($tid)]];
        case 'provevent':
            r_metode($m, ['POST']);
            $t = r_kropp()['token'] ?? null;
            [$kid, $tid] = is_string($t) ? explode('.', $t) + ['', ''] : ['', ''];
            if (!is_string($t) || !hash_equals(v_prove_token($kid, (int) $tid), $t)) {
                throw new RFeil('Ugyldig verdi.', 404, 'ugyldig');
            }
            v_ko(fn() => v_ko(fn() => v_prove($kid, (int) $tid)));
            return [202, ['venter' => true]];
        case 'invitasjon':
            r_metode($m, ['POST']);
            return v_svar(r_innlogget(), r_kropp());
    }
    return null;
}

/** Godta eller avslå en invitasjon uten lenken i e-posten: adressen er alt bekreftet ved innloggingen. */
function v_svar(array $k, array $b): array
{
    $aid = $b['arbeidsomrade'] ?? null;
    $m = is_string($aid) && preg_match('/^[0-9a-f]{20}\z/', $aid) ? v_venter($k['id'], $aid) : null;
    if ($m === null) {
        throw new RFeil('Invitasjonen gjelder ikke lenger. Be eieren sende den på nytt.', 404, 'invitasjon');
    }
    if (!is_bool($b['godta'] ?? null)) {
        throw new RFeil('Ugyldig verdi.', 400, 'felt', ['felt' => 'godta']);
    }
    $ws = r_ws($aid);
    if ($m['invitasjonLenke']) {
        r_slett(rsti('lenker', $m['invitasjonLenke'] . '.json'));
    }
    $i = array_search($m['id'], array_column($ws['medlemmer'], 'id'), true);
    $k['invitasjoner'] = array_values(array_diff($k['invitasjoner'] ?? [], [$aid]));
    if ($b['godta']) {
        $ws['medlemmer'][$i] = ['godtatt' => time(), 'invitasjonUtloper' => null, 'invitasjonLenke' => null] + $m;
        $k['arbeidsomrader'] = array_values(array_unique([...($k['arbeidsomrader'] ?? []), $aid]));
    } else {
        array_splice($ws['medlemmer'], $i, 1);
        $k['minSide'] = true; // kontoen er i bruk, selv om den ikke har noe arbeidsområde
    }
    r_lagre_ws($ws);
    r_logg($ws, r_person($m), $b['godta'] ? 'redaktor.godtatt' : 'redaktor.avslatt', r_person($m), $b['godta'] ? 'Ble redaktør.' : 'Invitasjonslenken virker ikke lenger.');
    r_lagre_konto($k);
    $v = v_les($k['id']);
    foreach ($v['varsler'] as &$x) {
        $x['lest'] = $x['lest'] || ($x['mal'] === 'invitasjon' && $x['aid'] === $aid);
    }
    unset($x);
    v_lagre($k['id'], $v);
    return [200, ['godtatt' => $b['godta']]];
}

/* ---------- samle-e-posten ---------- */

/** Varslene som venter på samle-e-posten. $ta: merk dem som sendt. */
function v_ventende(string $kid, bool $ta = false): array
{
    $v = v_les($kid);
    $ut = array_values(array_filter($v['varsler'], fn($x) => $x['venter'] ?? false));
    if ($ta && $ut !== []) {
        v_lagre($kid, ['varsler' => array_map(fn($x) => ['venter' => false] + $x, $v['varsler'])] + $v);
    }
    return $ut;
}

/** Sendingen feilet: de skal med i neste. */
function v_vent_igjen(string $kid, array $varsler): void
{
    $v = v_les($kid);
    $ider = array_column($varsler, 'id');
    v_lagre($kid, ['varsler' => array_map(fn($x) => in_array($x['id'], $ider, true) ? ['venter' => true] + $x : $x, $v['varsler'])] + $v);
}

function r_brev_hendelse(string $tittel, string $detalj, ?string $lenke): array
{
    return ['Arbeidsområdet ditt på tilganger.no er endret', "Hei!\n\n$tittel.\n$detalj.\n\n" . ($lenke === null ? '' : r_basis_url() . "$lenke\n\n")
        . "Hilsen\ntilganger.no\n\n--\nDenne e-posten er sendt automatisk og kan ikke besvares.\n" . R_BUNNTEKST . "\n"];
}

/** Sletter varsler over 90 dager og varslene til kontoer som er borte. Kalles av r_rydd(). */
function v_rydd(): void
{
    foreach (glob(rsti('varsler', '*.json')) ?: [] as $f) {
        $kid = basename($f, '.json');
        $v = r_les($f);
        if ($v === null || !is_file(rsti('kontoer', "$kid.json"))) {
            r_slett($f);
        } elseif (count($ny = v_les($kid)['varsler']) !== count($v['varsler'] ?? [])) {
            v_lagre($kid, ['varsler' => $ny] + $v);
        }
    }
}

/* ---------- nettleservarsler (Web Push: RFC 8030, 8291 og 8292) ---------- */

function v_b64(string $s): string
{
    return rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
}

function v_fra_b64(mixed $s): string
{
    return is_string($s) && strlen($s) < 200 ? (string) base64_decode(strtr($s, '-_', '+/')) : '';
}

/** Nettleserne som fortsatt er innlogget. */
function v_nettlesere(array $k): array
{
    return array_values(array_filter($k['nettlesere'] ?? [], fn($n) => in_array($n['nokkel'], $k['nokler'] ?? [], true)));
}

function v_ec(): OpenSSLAsymmetricKey
{
    return openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]) ?: throw new RuntimeException('OpenSSL kunne ikke lage en nøkkel');
}

/** Den offentlige nøkkelen som 65 byte (ukomprimert punkt). */
function v_punkt(OpenSSLAsymmetricKey $n): string
{
    $ec = openssl_pkey_get_details($n)['ec'];
    return "\x04" . str_pad($ec['x'], 32, "\0", STR_PAD_LEFT) . str_pad($ec['y'], 32, "\0", STR_PAD_LEFT);
}

function v_vapid(): OpenSSLAsymmetricKey
{
    $fil = rsti('.vapid');
    if (!is_file($fil)) {
        openssl_pkey_export(v_ec(), $pem) ?: throw new RuntimeException('OpenSSL kunne ikke lagre nøkkelen');
        $tmp = $fil . '.' . getmypid() . '.tmp';
        $maske = umask(0077);
        $ok = @file_put_contents($tmp, $pem) === strlen($pem);
        umask($maske);
        if ($ok) {
            @link($tmp, $fil); // feiler hvis en annen kom først; da brukes den
        }
        @unlink($tmp);
    }
    return openssl_pkey_get_private((string) @file_get_contents($fil)) ?: throw new RuntimeException('.vapid i lagringsmappa kan ikke leses');
}

/** Innholdet kryptert til nettleseren (aes128gcm). Meldingstjenesten kan ikke lese det. */
function v_krypter(string $tekst, string $p256dh, string $auth, ?OpenSSLAsymmetricKey $egen = null, ?string $salt = null): string
{
    $egen ??= v_ec();
    $salt ??= random_bytes(16);
    $pem = "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode(hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $p256dh), 64, "\n") . '-----END PUBLIC KEY-----';
    $delt = ($deres = openssl_pkey_get_public($pem)) ? openssl_pkey_derive($deres, $egen) : false;
    if ($delt === false) {
        throw new RuntimeException('ugyldig nøkkel fra nettleseren');
    }
    $ikm = hash_hkdf('sha256', str_pad($delt, 32, "\0", STR_PAD_LEFT), 32, "WebPush: info\0" . $p256dh . v_punkt($egen), $auth);
    $kryptert = openssl_encrypt($tekst . "\x02", 'aes-128-gcm', hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\0", $salt), OPENSSL_RAW_DATA,
        hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\0", $salt), $tag);
    return $salt . pack('N', 4096) . chr(65) . v_punkt($egen) . $kryptert . $tag;
}

/** Beviset på at det er denne siden som sender (ES256). */
function v_bevis(string $endepunkt, OpenSSLAsymmetricKey $n): string
{
    $u = parse_url($endepunkt);
    $basis = r_basis_url();
    $jwt = v_b64('{"typ":"JWT","alg":"ES256"}') . '.' . v_b64(r_json(['aud' => "{$u['scheme']}://{$u['host']}" . (isset($u['port']) ? ":{$u['port']}" : ''), 'exp' => time() + 43200,
        'sub' => str_starts_with($basis, 'https://') ? $basis : 'https://localhost/']));
    openssl_sign($jwt, $der, $n, OPENSSL_ALGO_SHA256);
    // DER (to heltall) til 64 byte
    $r = substr($der, 4, ord($der[3]));
    $s = substr($der, 6 + strlen($r));
    return $jwt . '.' . v_b64(implode('', array_map(fn($t) => str_pad(ltrim($t, "\0"), 32, "\0", STR_PAD_LEFT), [$r, $s])));
}

function v_prove_token(string $kid, int $tid): string
{
    return "$kid.$tid." . hash_hmac('sha256', "prove|$kid|$tid", r_hemmelighet());
}

/**
 * Venter til $tid og sender prøvevarselet. Webhotellet har ikke cron og stopper PHP etter et halvt minutt eller to,
 * så serveren kaller seg selv hvert 20. sekund. Kalles etter at svaret er levert, uten låsen.
 */
function v_prove(string $kid, int $tid): void
{
    sleep(max(0, min(20, $tid - time())));
    r_laas();
    $v = v_les($kid);
    $gjelder = ($v['prove'] ?? null) === $tid;
    if ($gjelder && ($na = time() >= $tid)) {
        unset($v['prove']);
        v_lagre($kid, $v);
    }
    r_laas_opp();
    if (!$gjelder) {
        return; // erstattet av et nyere, eller kontoen er slettet
    }
    if ($na) {
        v_send($kid, ['id' => "prove$tid", 'mal' => 'prove', 'lenke' => '#/roller/min-side/varselvalg']);
        return;
    }
    $c = curl_init(r_basis_url() . 'api/konto/provevent');
    curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 5,
        CURLOPT_POSTFIELDS => r_json(['token' => v_prove_token($kid, $tid)]), CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'Expect:']]);
    curl_exec($c);
    // Uten svar innen 5 sekunder kan kallet likevel være i gang: noen servere svarer først når ventingen er over.
    if (!in_array(curl_getinfo($c, CURLINFO_RESPONSE_CODE), [202, 0], true) || (curl_errno($c) !== 0 && curl_errno($c) !== CURLE_OPERATION_TIMEDOUT)) {
        r_feillogg('prøvevarselet stoppet: ' . curl_getinfo($c, CURLINFO_RESPONSE_CODE) . ' ' . curl_error($c));
    }
}

/** Sender varselet til nettleserne til kontoen. De som ikke finnes lenger, glemmes. */
function v_send(string $kid, array $x): void
{
    $k = r_konto($kid);
    if ($k === null) {
        return;
    }
    [$tittel, $detalj] = v_tekst($x, true);
    $data = r_json(['tittel' => $tittel, 'tekst' => mb_strimwidth($detalj, 0, 300, ' …'), 'id' => $x['id'], 'lenke' => $x['lenke'] ?? '#/roller/min-side/varsler']);
    $vapid = v_vapid();
    $borte = [];
    foreach (v_nettlesere($k) as $n) {
        $c = curl_init($n['endepunkt']);
        curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 10,
            CURLOPT_POSTFIELDS => v_krypter($data, v_fra_b64($n['p256dh']), v_fra_b64($n['auth'])),
            CURLOPT_HTTPHEADER => ['Content-Type: application/octet-stream', 'Content-Encoding: aes128gcm', 'TTL: ' . V_TTL, 'Topic: ' . $x['id'], 'Expect:',
                'Authorization: vapid t=' . v_bevis($n['endepunkt'], $vapid) . ', k=' . v_b64(v_punkt($vapid))]]);
        curl_exec($c);
        $status = curl_getinfo($c, CURLINFO_RESPONSE_CODE);
        if (in_array($status, [404, 410], true)) {
            $borte[] = $n['endepunkt'];
        } elseif ($status < 200 || $status > 299) {
            r_feillogg("nettleservarsel feilet: $status " . curl_error($c));
        }
    }
    if ($borte !== []) {
        r_laas();
        if (($k = r_konto($kid)) !== null) {
            $k['nettlesere'] = array_values(array_filter($k['nettlesere'] ?? [], fn($n) => !in_array($n['endepunkt'], $borte, true)));
            r_lagre_konto($k);
        }
        r_laas_opp();
    }
}
