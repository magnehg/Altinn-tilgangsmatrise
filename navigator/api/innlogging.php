<?php
/**
 * tilganger.no – innlogging med passord og med Google, Microsoft og Facebook. Lastes av api/roller.php.
 * Google, Microsoft og Facebook er av til den som driver nettstedet, slår dem på (Min side eller 'innlogging' i konfig/roller.php). Nye brukere og de som har glemt
 * passordet, velger det med en engangslenke på e-post (r_lenke_bruk). Lenken alene logger ikke inn.
 *
 * Kontoen er e-postadressen (r_konto_id). En ekstern innlogging kobles til kontoen i koblinger/<hmac(leverandør|id)>.json.
 * Adressen fra leverandøren brukes bare direkte når leverandøren går god for den (r_ekstern_sikker_epost). Ellers må den
 * bekreftes med en lenke på e-post, så ingen kommer inn på en annens konto ved å oppgi adressen hos leverandøren.
 *
 *   GET    /api/konto/innlogging         → {leverandorer: [google, …]} (det som er slått på)
 *   POST   /api/konto/passord/inn        {epost, passord} → som konto/inn
 *   PUT    /api/konto/passord            {passord, gammelt?}  krever det gamle passordet eller en ny innlogging (403 «fersk»)
 *   DELETE /api/konto/passord
 *   POST   /api/konto/ekstern            {leverandor, bind, koble?} → {url} hos leverandøren. koble: til kontoen som er innlogget
 *   GET    /api/konto/retur/{leverandør} hit sender leverandøren brukeren; sendes videre til #/roller/retur/…
 *   POST   /api/konto/ekstern/inn        {state, kode, bind} → som konto/inn, {koblet}, {bekreft} eller {trengerEpost}
 *   POST   /api/konto/ekstern/epost      {state, bind, epost}: adressen når leverandøren ikke ga en
 *   DELETE /api/konto/ekstern/{leverandør}
 * Bare den som driver nettstedet (lagres i innlogging.json, hemmeligheten kryptert og aldri i et svar):
 *   GET    /api/konto/leverandorer              oppsettet, med returadressene
 *   PUT    /api/konto/leverandorer/{leverandør} {paa} eller {klientId, hemmelighet?, utloper?} (nye nøkler krever «fersk»)
 *   DELETE /api/konto/leverandorer/{leverandør}
 *   konto/ekstern med prov: true går hele runden, også når leverandøren er av, og svarer {provd}. Ingen logges inn eller kobles.
 * bind er en tilfeldig verdi nettleseren beholder: bare nettleseren som startet innloggingen, kan fullføre den.
 */
declare(strict_types=1);

if (!defined('DATANAVIGATOR_API')) {
    http_response_code(403);
    exit;
}

const R_LEVERANDORER = [
    'google' => ['navn' => 'Google', 'innlogging' => 'https://accounts.google.com/o/oauth2/v2/auth', 'token' => 'https://oauth2.googleapis.com/token'],
    'microsoft' => ['navn' => 'Microsoft', 'innlogging' => 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
        'token' => 'https://login.microsoftonline.com/common/oauth2/v2.0/token'],
    'facebook' => ['navn' => 'Facebook', 'innlogging' => 'https://www.facebook.com/v24.0/dialog/oauth',
        'token' => 'https://graph.facebook.com/v24.0/oauth/access_token', 'meg' => 'https://graph.facebook.com/v24.0/me'],
];
const R_MS_PRIVAT = '9188040d-6c67-4c5b-b112-36a304b66dad'; // «tenant» for private Microsoft-kontoer
const R_EKSTERN_LEVETID = 900;   // fra knappen til retur: 15 min
const R_FERSK = 900;             // nytt passord og ny kobling krever innlogging de siste 15 min
const R_PASSORD_MIN = 12;
const R_PASSORD_MAKS = 200;

/** Det som er lagt inn på Min side: {leverandør: {klientId, hemmelighet, paa, satt, utloper, provd, varslet}}. */
function r_palogging(): array
{
    return r_les(rsti('innlogging.json')) ?? [];
}

/** Krypterer (eller dekrypterer) med en nøkkel fra serverhemmeligheten, så lagringsmappa alene ikke gir hemmeligheten når den står i konfig. */
function r_palogging_krypter(string $navn, string $v, bool $tilbake = false): string
{
    $nokkel = hash_hkdf('sha256', r_hemmelighet(), 32, 'innlogging');
    if ($tilbake) {
        $r = (string) base64_decode($v);
        return strlen($r) < 29 ? '' : (string) openssl_decrypt(substr($r, 28), 'aes-256-gcm', $nokkel, OPENSSL_RAW_DATA, substr($r, 0, 12), substr($r, 12, 16), $navn);
    }
    $iv = random_bytes(12);
    $ut = openssl_encrypt($v, 'aes-256-gcm', $nokkel, OPENSSL_RAW_DATA, $iv, $merke, $navn);
    return $ut === false ? throw new RuntimeException('hemmeligheten kunne ikke krypteres') : base64_encode($iv . $merke . $ut);
}

/** Innstillingene for leverandøren, eller null når den ikke er slått på. Det som er lagt inn på Min side, går foran konfig. */
function r_leverandor(string $navn, bool $ogsaAv = false): ?array
{
    $fil = rk()['innlogging'][$navn] ?? null;
    $k = r_palogging()[$navn] ?? null;
    if ($k === null) {
        $k = $fil;
    } elseif (!$k['paa'] && !$ogsaAv) {
        return null;
    } else {
        $k['hemmelighet'] = r_palogging_krypter($navn, $k['hemmelighet'], true);
    }
    if (!isset(R_LEVERANDORER[$navn]) || !is_array($k) || ($k['klientId'] ?? '') === '' || ($k['hemmelighet'] ?? '') === '') {
        return null;
    }
    // Testene kjører mot en falsk leverandør. Bare i utvikling.
    return (r_utvikling() ? $fil['adresser'] ?? [] : []) + R_LEVERANDORER[$navn] + ['klientId' => (string) $k['klientId'], 'hemmelighet' => (string) $k['hemmelighet']];
}

function r_maater(): array
{
    return ['leverandorer' => array_values(array_filter(array_keys(R_LEVERANDORER), fn($n) => r_leverandor($n) !== null))];
}

/** @return array{0:int,1:array} */
function r_innlogging_rute(array $d, string $m): array
{
    $n = count($d);
    $ukjent = fn() => throw new RFeil('Ukjent rute.', 404, 'rute');
    if ($d[0] === 'innlogging' && $n === 1) {
        r_metode($m, ['GET']);
        return [200, r_maater()];
    }
    if ($d[0] === 'passord') {
        if ($n === 1) {
            r_metode($m, ['PUT', 'DELETE']);
            return $m === 'PUT' ? r_passord_sett() : r_passord_fjern();
        }
        if ($n === 2 && $d[1] === 'inn') {
            r_metode($m, ['POST']);
            return r_passord_inn();
        }
    }
    if ($d[0] === 'retur' && $n === 2) {
        r_metode($m, ['GET']);
        return r_leverandor($d[1], true) === null ? $ukjent() : r_ekstern_retur();
    }
    if ($d[0] === 'leverandorer' && ($n === 1 || ($n === 2 && isset(R_LEVERANDORER[$d[1]])))) {
        r_metode($m, $n === 1 ? ['GET'] : ['PUT', 'DELETE']);
        return r_palogging_rute($d[1] ?? '', $m);
    }
    if ($d[0] === 'ekstern') {
        if ($n === 1) {
            r_metode($m, ['POST']);
            return r_ekstern_start();
        }
        if ($n === 2 && in_array($d[1], ['inn', 'epost'], true)) {
            r_metode($m, ['POST']);
            return $d[1] === 'inn' ? r_ekstern_inn() : r_ekstern_epost();
        }
        if ($n === 2 && isset(R_LEVERANDORER[$d[1]])) {
            r_metode($m, ['DELETE']);
            return r_ekstern_fjern($d[1]);
        }
    }
    $ukjent();
}

/* ---------- oppsettet (bare den som driver nettstedet) ---------- */

/** @return array{0:int,1:array} */
function r_palogging_rute(string $navn, string $m): array
{
    $k = r_krev_driver();
    if ($m !== 'GET') {
        $alle = r_palogging();
        $b = r_kropp();
        $vist = R_LEVERANDORER[$navn]['navn'];
        if ($m === 'PUT' && isset($b['paa'])) {
            if (!isset($alle[$navn]) || ($b['paa'] === true && r_leverandor($navn, true) === null)) {
                throw new RFeil('Legg inn klient-id og hemmelighet først.', 400, 'felt');
            }
            $alle[$navn]['paa'] = $b['paa'] === true;
            $hva = $b['paa'] === true ? "Innlogging med $vist er slått på for nettstedet." : "Innlogging med $vist er slått av for nettstedet.";
        } else {
            r_krev_fersk($k, isset($k['passord']));
            if ($m === 'DELETE') {
                unset($alle[$navn]);
                $hva = "Klient-id og hemmelighet for $vist er fjernet fra nettstedet." . (r_palogging_i_konfig($navn) ? ' Nøklene i konfigfilen på serveren gjelder nå, og innloggingen er på.' : '');
            } else {
                $alle[$navn] = r_palogging_felt($navn, $b, $alle[$navn] ?? null);
                $hva = "Klient-id eller hemmelighet for $vist er endret på nettstedet.";
            }
        }
        r_skriv(rsti('innlogging.json'), $alle);
        r_meld_endring($k['epost'], $hva);
    }
    return [200, r_palogging_vis($k)];
}

function r_palogging_i_konfig(string $navn): bool
{
    $k = rk()['innlogging'][$navn] ?? [];
    return ($k['klientId'] ?? '') !== '' && ($k['hemmelighet'] ?? '') !== '';
}

function r_palogging_felt(string $navn, array $b, ?array $for): array
{
    $les = function (string $felt) use ($b): string {
        $v = is_string($b[$felt] ?? null) ? trim($b[$felt]) : '';
        if (strlen($v) > 500 || preg_match('/[^\x21-\x7e]/', $v)) {
            throw new RFeil('Feltet kan ikke ha mellomrom eller være lengre enn 500 tegn.', 400, $felt);
        }
        return $v;
    };
    $id = $les('klientId');
    $hemmelig = $les('hemmelighet');
    if ($id === '') {
        throw new RFeil('Legg inn klient-id.', 400, 'klientId');
    }
    if ($hemmelig === '' && ($for === null || r_palogging_krypter($navn, $for['hemmelighet'], true) === '')) {
        throw new RFeil('Legg inn hemmeligheten.', 400, 'hemmelighet');
    }
    $dato = is_string($b['utloper'] ?? null) ? $b['utloper'] : '';
    if ($dato !== '' && (!preg_match('/^(\d{4})-(\d\d)-(\d\d)\z/', $dato, $d) || !checkdate((int) $d[2], (int) $d[3], (int) $d[1]))) {
        throw new RFeil('Datoen er ugyldig.', 400, 'utloper');
    }
    $nye = $for === null || $hemmelig !== '' || $id !== $for['klientId'];
    return ['klientId' => $id, 'hemmelighet' => $hemmelig === '' ? $for['hemmelighet'] : r_palogging_krypter($navn, $hemmelig), 'paa' => $for['paa'] ?? r_leverandor($navn) !== null,
        'satt' => $hemmelig === '' ? $for['satt'] : time(), 'utloper' => $dato, 'provd' => $nye ? null : $for['provd'], 'varslet' => $dato === ($for['utloper'] ?? '') ? $for['varslet'] ?? null : null];
}

function r_palogging_vis(array $k): array
{
    $alle = r_palogging();
    $ut = [];
    foreach (R_LEVERANDORER as $navn => $_) {
        $l = $alle[$navn] ?? null;
        $klar = r_leverandor($navn, true) !== null; // false også når hemmeligheten ikke kan dekrypteres lenger
        $ut[] = ['id' => $navn, 'retur' => r_retur_adresse($navn), 'paa' => r_leverandor($navn) !== null, 'klar' => $klar,
            'konfig' => r_palogging_i_konfig($navn), 'klientId' => $l['klientId'] ?? '', 'satt' => $l === null || !$klar ? null : r_iso($l['satt']),
            'utloper' => $l['utloper'] ?? '', 'provd' => isset($l['provd']) ? r_iso($l['provd']) : null];
    }
    try {
        r_krev_fersk($k, isset($k['passord']));
        $fersk = true;
    } catch (RFeil) {
        $fersk = false;
    }
    return ['epost' => $k['epost'], 'fersk' => $fersk, 'leverandorer' => $ut];
}

/** Hemmeligheter som snart utløper: varsel og e-post til den som driver nettstedet, 30 og 7 dager før. Kalles av r_varsle(). */
function r_palogging_varsle(int $na): void
{
    r_laas();
    try {
        $alle = r_palogging();
        $endret = false;
        foreach ($alle as $navn => &$l) {
            $dager = $l['utloper'] === '' ? 99 : (strtotime($l['utloper']) - $na) / 86400;
            $grense = $dager <= 7 ? 7 : ($dager <= 30 ? 30 : null);
            if ($grense !== null && ($l['varslet'] === null || $l['varslet'] > $grense)) {
                $l['varslet'] = $grense;
                $endret = true;
                v_hemmelighet_utloper($navn, $l['utloper']);
            }
        }
        unset($l);
        if ($endret) {
            r_skriv(rsti('innlogging.json'), $alle);
        }
    } finally {
        r_laas_opp();
    }
}

/* ---------- felles ---------- */

/** Logger inn kontoen, og lager den hvis adressen er ny. Adressen må være bekreftet. */
function r_logg_inn(string $epost, ?array $kobling = null): array
{
    $kid = r_konto_id($epost);
    $k = r_konto($kid) ?? ['id' => $kid, 'epost' => $epost, 'opprettet' => time(), 'arbeidsomrader' => [], 'invitasjoner' => [], 'nokler' => []];
    if ($kobling !== null) {
        r_koble($k, $kobling);
    }
    $nokkel = r_ny_nokkel($k);
    $k['minSide'] = true;
    r_lagre_konto($k);
    return [200, ['nokkel' => $nokkel, 'epost' => $k['epost'], 'kallenavn' => $k['kallenavn'] ?? '', 'minSide' => true]];
}

/** Hvordan kontoen kan logges inn på (Min side). */
function r_innlogging_vis(array $k): array
{
    return ['passord' => isset($k['passord']), 'koblinger' => array_keys($k['koblinger'] ?? []), 'mulig' => r_maater()];
}

/** Nøkkelen i en nettleser varer i et år. Nye måter å logge inn på krever derfor at personen nettopp har logget inn. */
function r_krev_fersk(array $k, bool $utenPassord = false): void
{
    $n = r_les(rsti('nokler', $k['_nokkel'] . '.json')) ?? [];
    if ((int) ($n['opprettet'] ?? 0) < time() - R_FERSK || ($utenPassord && ($n['medPassord'] ?? false))) {
        throw new RFeil('Bekreft at det er deg med en lenke på e-post først.', 403, 'fersk');
    }
}

/** Logger ut andre nettlesere: har noen andre vært inne, er de ute nå. */
function r_logg_ut_andre(array &$k): void
{
    foreach (array_diff($k['nokler'], [$k['_nokkel']]) as $h) {
        r_slett(rsti('nokler', "$h.json"));
    }
    $k['nokler'] = [$k['_nokkel']];
}

/** Beskjed om endringen til adressen. Endringen gjelder også om e-posten ikke kommer fram. */
function r_meld_endring(string $epost, string $hva): void
{
    r_laas_opp();
    try {
        r_send_trygt(fn() => r_send_epost($epost, ...r_brev_endring($hva)));
    } finally {
        r_laas();
    }
}

function r_brev_endring(string $hva): array
{
    return ['Innloggingen din på tilganger.no er endret', "Hei!\n\n$hva\n\nVar det ikke deg? Velg nytt passord med «Ny bruker eller glemt passord». Da logges andre nettlesere ut. Koble også fra det du ikke kjenner igjen på Min side:\n"
        . r_basis_url() . "#/roller/logg-inn\n\nHilsen\ntilganger.no\n\n--\nDenne e-posten er sendt automatisk og kan ikke besvares.\n" . R_BUNNTEKST . "\n"];
}

/* ---------- passord ---------- */

function r_passord_les(mixed $v): string
{
    if (!is_string($v) || !mb_check_encoding($v, 'UTF-8') || mb_strlen($v) > R_PASSORD_MAKS) {
        throw new RFeil('Passordet kan ha høyst ' . R_PASSORD_MAKS . ' tegn.', 400, 'passord');
    }
    // æøå kan skrives på to måter, avhengig av tastaturet
    return class_exists('Normalizer') ? (Normalizer::normalize($v, Normalizer::FORM_C) ?: $v) : $v;
}

/** bcrypt leser bare 72 byte, så passordet hashes til fast lengde først. */
function r_passord_form(string $p): string
{
    return base64_encode(hash('sha384', $p, true));
}

function r_passord_inn(): array
{
    $b = r_kropp();
    $epost = r_normal_epost($b['epost'] ?? null);
    $p = r_passord_form(r_passord_les($b['passord'] ?? null));
    $kid = r_konto_id($epost);
    r_grense('passord-ip|' . r_ip(), 60);
    r_grense('passord|' . $kid, 10);
    $hash = r_konto($kid)['passord'] ?? null;
    r_laas_opp(); // hashingen er treg med vilje
    // Uten passord hashes det likevel, så tiden ikke røper om adressen finnes.
    $ok = $hash === null ? password_hash($p, PASSWORD_DEFAULT) === '' : password_verify($p, $hash);
    r_laas();
    $k = r_konto($kid);
    if (!$ok || $k === null || ($k['passord'] ?? null) !== $hash) {
        throw new RFeil('Feil e-postadresse eller passord. Har du glemt passordet, eller aldri valgt et, trykker du «Ny bruker eller glemt passord».', 401, 'passord');
    }
    r_slett(rsti('grenser', r_hash('passord|' . $kid) . '.json'));
    $k['minSide'] = true;
    $nokkel = r_ny_nokkel($k);
    $fil = rsti('nokler', r_hash($nokkel) . '.json');
    r_skriv($fil, ['medPassord' => true] + r_les($fil));
    r_lagre_konto($k);
    return [200, ['nokkel' => $nokkel, 'epost' => $k['epost'], 'kallenavn' => $k['kallenavn'] ?? '', 'minSide' => true]];
}

/** Et nytt passord, sjekket mot reglene. */
function r_passord_nytt(mixed $v, string $epost): string
{
    $nytt = r_passord_les($v);
    if (mb_strlen($nytt) < R_PASSORD_MIN) {
        throw new RFeil('Passordet må ha minst ' . R_PASSORD_MIN . ' tegn.', 400, 'passord');
    }
    if (count(array_unique(mb_str_split(mb_strtolower($nytt)))) < 5 || (strlen($navn = explode('@', $epost)[0]) >= 4 && str_contains(mb_strtolower($nytt), $navn))
        || preg_match('/^(passord|password|qwerty|tilganger)[\W\d_]*$/i', $nytt)) {
        throw new RFeil('Passordet er for lett å gjette. Bruk for eksempel fire tilfeldige ord.', 400, 'passord');
    }
    return $nytt;
}

function r_passord_sett(): array
{
    $k = r_innlogget();
    $b = r_kropp();
    $nytt = r_passord_nytt($b['passord'] ?? null, $k['epost']);
    $gammelt = $k['passord'] ?? null;
    $harGammelt = $gammelt !== null && ($b['gammelt'] ?? '') !== '';
    if ($harGammelt) {
        r_grense('passord|' . $k['id'], 10);
        $g = r_passord_form(r_passord_les($b['gammelt']));
    } else {
        r_krev_fersk($k, $gammelt !== null);
    }
    r_laas_opp();
    $riktig = !$harGammelt || password_verify($g, $gammelt);
    $hash = $riktig ? password_hash(r_passord_form($nytt), PASSWORD_DEFAULT) : '';
    r_laas();
    if (!$riktig) {
        throw new RFeil('Det gamle passordet er feil.', 400, 'gammelt');
    }
    $k = r_innlogget();
    if (($k['passord'] ?? null) !== $gammelt) {
        throw new RFeil('Passordet er endret et annet sted. Prøv igjen.', 409, 'endret');
    }
    $k['passord'] = $hash;
    r_logg_ut_andre($k);
    r_lagre_konto($k);
    r_meld_endring($k['epost'], $gammelt === null ? 'Du kan nå logge inn med passord.' : 'Passordet ditt er endret. Andre nettlesere er logget ut.');
    return [200, r_innlogging_vis($k)];
}

function r_passord_fjern(): array
{
    $k = r_innlogget();
    if (isset($k['passord'])) {
        r_krev_fersk($k, true); // ellers kunne kravet om det gamle passordet omgås
        unset($k['passord']);
        r_logg_ut_andre($k);
        r_lagre_konto($k);
        r_meld_endring($k['epost'], 'Passordet ditt er fjernet. Andre nettlesere er logget ut.');
    }
    return [200, r_innlogging_vis($k)];
}

/* ---------- Google, Microsoft og Facebook ---------- */

function r_kobling_sti(string $leverandor, string $sub): string
{
    return rsti('koblinger', hash_hmac('sha256', "kobling|$leverandor|$sub", r_hemmelighet()) . '.json');
}

/** Kobler {leverandor, sub} til kontoen. Kontoen må lagres etterpå. */
function r_koble(array &$k, array $kobling): void
{
    ['leverandor' => $l, 'sub' => $sub] = $kobling;
    $sti = r_kobling_sti($l, $sub);
    $eier = r_les($sti)['konto'] ?? null;
    if ($eier !== null && $eier !== $k['id'] && (r_konto($eier)['koblinger'][$l] ?? null) === basename($sti, '.json')) {
        throw new RFeil('Kontoen hos ' . R_LEVERANDORER[$l]['navn'] . ' er alt koblet til en annen e-postadresse på tilganger.no.', 409, 'koblet');
    }
    if (isset($k['koblinger'][$l])) {
        r_slett(rsti('koblinger', $k['koblinger'][$l] . '.json'));
    }
    r_skriv($sti, ['konto' => $k['id']]);
    $k['koblinger'][$l] = basename($sti, '.json');
}

function r_slett_koblinger(array $k): void
{
    foreach ($k['koblinger'] ?? [] as $h) {
        r_slett(rsti('koblinger', "$h.json"));
    }
}

function r_ekstern_fjern(string $l): array
{
    $k = r_innlogget();
    if (isset($k['koblinger'][$l])) {
        r_slett(rsti('koblinger', $k['koblinger'][$l] . '.json'));
        unset($k['koblinger'][$l]);
        r_logg_ut_andre($k);
        r_lagre_konto($k);
        r_meld_endring($k['epost'], 'Du kan ikke lenger logge inn med ' . R_LEVERANDORER[$l]['navn'] . '. Andre nettlesere er logget ut.');
    }
    return [200, r_innlogging_vis($k)];
}

function r_retur_adresse(string $leverandor): string
{
    return r_basis_url() . 'api/konto/retur/' . $leverandor;
}

function r_bind(mixed $v): string
{
    if (!is_string($v) || !preg_match('/^[A-Za-z0-9_-]{43}\z/', $v)) {
        throw new RFeil('Innloggingen må fullføres i nettleseren du startet den i. Prøv igjen.', 400, 'bind');
    }
    return r_hash($v);
}

function r_ekstern_start(): array
{
    $b = r_kropp();
    $navn = is_string($b['leverandor'] ?? null) ? $b['leverandor'] : '';
    $prov = ($b['prov'] ?? false) === true ? r_krev_driver()['id'] : null;
    $l = r_leverandor($navn, $prov !== null) ?? throw new RFeil('Denne innloggingen er ikke slått på.', 404, 'leverandor');
    r_grense('ekstern-ip|' . r_ip(), 60);
    $data = ['type' => 'ekstern', 'leverandor' => $navn, 'bind' => r_bind($b['bind'] ?? null), 'opprettet' => time(),
        'utloper' => time() + R_EKSTERN_LEVETID, 'brukt' => null, 'nonce' => r_token(), 'verifier' => r_token()];
    if ($prov !== null) {
        $data['prov'] = $prov;
    } elseif (($b['koble'] ?? false) === true) {
        $k = r_innlogget();
        r_krev_fersk($k, isset($k['passord']));
        $data['koble'] = $k['id'];
    }
    $state = r_token();
    r_lagre_lenke(r_hash($state), $data);
    $q = ['client_id' => $l['klientId'], 'redirect_uri' => r_retur_adresse($navn), 'response_type' => 'code', 'state' => $state];
    $q += $navn === 'facebook' ? ['scope' => 'email'] : ['scope' => 'openid email', 'nonce' => $data['nonce'], 'prompt' => 'select_account',
        'code_challenge' => rtrim(strtr(base64_encode(hash('sha256', $data['verifier'], true)), '+/', '-_'), '='), 'code_challenge_method' => 'S256'];
    return [200, ['url' => $l['innlogging'] . '?' . http_build_query($q, '', '&', PHP_QUERY_RFC3986)]];
}

/** Gjør ingenting med koden: den legges bak #, og nettleseren som startet innloggingen, sender den inn med POST. */
function r_ekstern_retur(): array
{
    $g = fn(string $n) => is_string($_GET[$n] ?? null) ? $_GET[$n] : '';
    $ok = preg_match('/^[A-Za-z0-9_-]{43}\z/', $g('state')) && $g('code') !== '' && strlen($g('code')) <= 4096;
    header('Location: ' . r_basis_url() . '#/roller/retur/' . ($ok ? $g('state') . '/' . rawurlencode($g('code')) : 'avbrutt'), true, 302);
    return [0, []];
}

/** Lenkefilen for en påbegynt innlogging. Den kan bare brukes av nettleseren som startet. */
function r_ekstern_ta(array $b, string $type): array
{
    $feil = fn() => throw new RFeil('Innloggingen ble avbrutt eller tok for lang tid. Prøv igjen.', 410, 'utlopt');
    $state = $b['state'] ?? null;
    $l = is_string($state) && preg_match('/^[A-Za-z0-9_-]{43}\z/', $state) ? r_lenke(r_hash($state)) : null;
    if ($l === null || $l['type'] !== $type || (int) $l['utloper'] < time() || !hash_equals($l['bind'], r_bind($b['bind'] ?? null))) {
        $feil();
    }
    return $l;
}

function r_ekstern_inn(): array
{
    $b = r_kropp();
    $l = r_ekstern_ta($b, 'ekstern');
    r_slett(rsti('lenker', r_hash($b['state']) . '.json')); // brukes bare én gang
    $navn = $l['leverandor'];
    $lev = r_leverandor($navn, isset($l['prov'])) ?? throw new RFeil('Denne innloggingen er ikke slått på.', 404, 'leverandor');
    $kode = $b['kode'] ?? null;
    if (!is_string($kode) || $kode === '' || strlen($kode) > 4096) {
        throw new RFeil('Innloggingen ble avbrutt. Prøv igjen.', 400, 'kode');
    }
    r_laas_opp();
    try {
        ['sub' => $sub, 'epost' => $epost, 'sikker' => $sikker] = r_ekstern_hvem($navn, $lev, $l, $kode);
    } catch (RuntimeException $e) {
        r_feillogg("innlogging med $navn feilet: " . $e->getMessage());
        if (isset($l['prov'])) {
            throw new RFeil("{$lev['navn']} godtok ikke innloggingen ({$e->getMessage()}). Sjekk klient-id, hemmelighet og returadresse.", 502, 'leverandor');
        }
        throw new RFeil("Innloggingen med {$lev['navn']} virket ikke. Prøv igjen, eller logg inn med e-postadresse og passord.", 502, 'leverandor');
    } finally {
        r_laas();
    }
    if (isset($l['prov'])) {
        if (r_krev_driver()['id'] !== $l['prov']) {
            throw new RFeil('Du har logget inn med en annen e-postadresse imens. Prøv igjen.', 409, 'konto');
        }
        $alle = r_palogging();
        $naa = r_leverandor($navn, true); // nøklene kan være byttet imens
        if (isset($alle[$navn]) && $naa !== null && [$naa['klientId'], $naa['hemmelighet']] === [$lev['klientId'], $lev['hemmelighet']]) {
            $alle[$navn]['provd'] = time();
            r_skriv(rsti('innlogging.json'), $alle);
        }
        return [200, ['provd' => $navn]];
    }
    $kobling = ['leverandor' => $navn, 'sub' => $sub];
    if (isset($l['koble'])) {
        $k = r_innlogget();
        if ($k['id'] !== $l['koble']) {
            throw new RFeil('Du har logget inn med en annen e-postadresse imens. Prøv igjen.', 409, 'konto');
        }
        r_koble($k, $kobling);
        r_lagre_konto($k);
        r_meld_endring($k['epost'], "Du kan nå logge inn med {$lev['navn']}.");
        return [200, ['koblet' => $navn] + r_innlogging_vis($k)];
    }
    $sti = r_kobling_sti($navn, $sub);
    $k = r_konto((string) (r_les($sti)['konto'] ?? ''));
    if ($k !== null && ($k['koblinger'][$navn] ?? null) === basename($sti, '.json')) {
        return r_logg_inn($k['epost']);
    }
    if ($sikker) {
        $finnes = r_konto(r_konto_id($epost)) !== null;
        $svar = r_logg_inn($epost, $kobling);
        if ($finnes) {
            r_meld_endring($epost, "Du kan nå logge inn med {$lev['navn']}.");
        }
        return $svar;
    }
    // Adressen må bekreftes. state virker til den utløper, så lenken kan sendes på nytt eller til en annen adresse.
    $state = r_token();
    r_lagre_lenke(r_hash($state), ['type' => 'ekstern-epost', 'kobling' => $kobling, 'bind' => $l['bind'], 'opprettet' => time(),
        'utloper' => time() + R_EKSTERN_LEVETID, 'brukt' => null]);
    return $epost === null ? [200, ['trengerEpost' => $state, 'leverandor' => $navn]] : r_ekstern_bekreft($epost, $kobling, $l['bind'], $state);
}

function r_ekstern_epost(): array
{
    $b = r_kropp();
    $epost = r_normal_epost($b['epost'] ?? null);
    r_grense('ip|' . r_ip(), (int) rk()['grenser']['ipPerTime']);
    $l = r_ekstern_ta($b, 'ekstern-epost');
    return r_ekstern_bekreft($epost, $l['kobling'], $l['bind'], $b['state']);
}

/** Sender den vanlige engangslenken. Koblingen lages når den åpnes i den samme nettleseren (se r_lenke_bruk). */
function r_ekstern_bekreft(string $epost, array $kobling, string $bind, string $state): array
{
    [, $svar] = r_lenke_til($epost, ['kobling' => $kobling, 'bind' => $bind]);
    return [202, ['bekreft' => $epost, 'state' => $state] + $svar];
}

/** Kaller leverandøren og gir svaret som JSON-objekt. */
function r_ekstern_kall(string $url, ?array $skjema, array $hoder = []): array
{
    $c = curl_init($url);
    curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 10,
        CURLOPT_HTTPHEADER => ['Accept: application/json', ...$hoder]] + ($skjema === null ? [] : [CURLOPT_POSTFIELDS => http_build_query($skjema, '', '&')]));
    $t = curl_exec($c);
    $status = curl_getinfo($c, CURLINFO_RESPONSE_CODE);
    $d = is_string($t) ? json_decode($t, true) : null;
    if ($status !== 200 || !is_array($d)) {
        // Bare feilkoden: resten av svaret kan ha personopplysninger.
        $kode = is_array($d) ? ($d['error']['type'] ?? $d['error'] ?? '') : curl_error($c);
        throw new RuntimeException("HTTP $status " . (is_string($kode) ? substr($kode, 0, 100) : ''));
    }
    return $d;
}

/**
 * Hvem som logget inn: {sub, epost|null, sikker}. ID-tokenet kommer rett fra leverandøren over TLS, så signaturen trenger
 * ikke å sjekkes (OpenID Connect Core 3.1.3.7, punkt 6). Resten av feltene sjekkes.
 */
function r_ekstern_hvem(string $navn, array $lev, array $l, string $kode): array
{
    $svar = r_ekstern_kall($lev['token'], ['client_id' => $lev['klientId'], 'client_secret' => $lev['hemmelighet'], 'code' => $kode,
        'grant_type' => 'authorization_code', 'redirect_uri' => r_retur_adresse($navn)] + ($navn === 'facebook' ? [] : ['code_verifier' => $l['verifier']]));
    if ($navn === 'facebook') {
        $t = (string) ($svar['access_token'] ?? '');
        $c = r_ekstern_kall($lev['meg'] . '?' . http_build_query(['fields' => 'id,email', 'appsecret_proof' => hash_hmac('sha256', $t, $lev['hemmelighet'])]),
            null, ["Authorization: Bearer $t"]);
        $c['sub'] = $c['id'] ?? null;
    } else {
        $c = json_decode((string) base64_decode(strtr(explode('.', (string) ($svar['id_token'] ?? ''))[1] ?? '', '-_', '+/')), true);
        $tid = is_string($c['tid'] ?? null) ? $c['tid'] : '';
        $iss = $navn === 'google' ? ['https://accounts.google.com', 'accounts.google.com']
            : (preg_match('/^[0-9a-f-]{36}\z/', $tid) ? ["https://login.microsoftonline.com/$tid/v2.0"] : []);
        if (!is_array($c) || !in_array($c['iss'] ?? null, $iss, true) || ($c['aud'] ?? null) !== $lev['klientId']
            || (int) ($c['exp'] ?? 0) < time() - 60 || !hash_equals($l['nonce'], (string) ($c['nonce'] ?? ''))) {
            throw new RuntimeException('ugyldig ID-token');
        }
    }
    if (!is_string($c['sub'] ?? null) || $c['sub'] === '') {
        throw new RuntimeException('svaret mangler id');
    }
    try {
        $epost = r_normal_epost($c['email'] ?? null);
    } catch (RFeil) {
        $epost = null;
    }
    return ['sub' => $c['sub'], 'epost' => $epost, 'sikker' => $epost !== null && r_ekstern_sikker_epost($navn, $c, $epost)];
}

/**
 * Om leverandøren går god for at personen har adressen nå. Google gjør det for Gmail og for domener de drifter (hd). I
 * Microsoft Entra kan en administrator skrive hvilken som helst adresse, så bare Microsofts egne domener og adresser i et
 * bekreftet domene (xms_edov) godtas. En privat Microsoft-konto kan ha en jobbadresse personen ikke har lenger. Facebook
 * lover det ikke.
 */
function r_ekstern_sikker_epost(string $navn, array $c, string $epost): bool
{
    return match ($navn) {
        'google' => in_array($c['email_verified'] ?? false, [true, 'true'], true) && (str_ends_with($epost, '@gmail.com') || ($c['hd'] ?? '') !== ''),
        'microsoft' => ($c['tid'] === R_MS_PRIVAT && preg_match('/@(outlook\.com|hotmail\.(com|no)|live\.(com|no)|msn\.com)\z/', $epost)) || in_array($c['xms_edov'] ?? false, [true, 'true', 1, '1'], true),
        default => false,
    };
}
