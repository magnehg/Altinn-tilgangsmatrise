<?php
/**
 * Navigatøren – besøksdrevet oppdatering (POST /api/oppfrisk). Lastes av api/index.php og kan ikke kjøres direkte.
 *
 * På et webhotell uten cron (trinnvis modus, se api/oppdater.php og verktoy/trinnvis.php) kan de besøkende holde
 * dataene oppdatert: siden (assets/oppfrisk.js) sender én navigator.sendBeacon('api/oppfrisk') per økt når dataene er
 * gamle, og et slikt besøk gjør da ETT trinn i den trinnvise runden, med nøyaktig samme kode som pinget med nøkkel
 * (oppd_trinnvis). De besøkende ser hele tiden de gamle dataene; byttet til nye skjer alt-eller-ingenting i
 * byggetrinnet (data/.aktiv, se verktoy/datamappe.php).
 *
 * Av som standard. Slås på med 'besokende' => true i seksjonen 'oppdatering' i konfig, og virker bare i modus
 * 'trinnvis' (i samlet modus svarer adressen alltid 204). En egen server med cron eller ping hver time trenger det ikke.
 *
 * Adressen tar ingen parametre: spørrestreng og innhold leses ikke (heller ikke tving=1). Et besøk gjør et trinn bare
 * når alt dette gjelder:
 *   - metoden er POST (GET, HEAD og andre gir 405 og gjør ingenting)
 *   - forespørselen kommer fra Navigatørens egen side: Sec-Fetch-Site er «same-origin» og Origin er samme vert som
 *     Host, når hodene er med (ellers 403). Hindrer at andre nettsteder får sine besøkende til å drive hentingen.
 *     Uten hodene (eldre nettlesere, curl) slipper kallet gjennom; de andre grensene gjelder da.
 *   - 'besokende' er på og modus er 'trinnvis' (ellers 204)
 *   - dataene er eldre enn minsteAvstand, eller en runde pågår (ellers 204); etter en feilet runde starter et besøk
 *     ny runde tidligst etter besokendeVentEtterFeil (standard 6 timer; pingen etter ventEtterFeil som før)
 *   - forrige trinn, fra ping eller besøk, sluttet for minst besokendeAvstand sekunder siden (standard 60; ellers 204)
 *   - samme adresse har ikke drevet et trinn de siste besokendeIpAvstand sekundene (standard 300; ellers 429)
 *   - ingen annen kjøring holder låsen (samme lås som pinget; ellers 204)
 * Da svarer den 202 {"status":"trinn"} med en gang og arbeider så i høyst tidPerKall + kallTidsavbrudd sekunder.
 * Svarene har aldri logg, feil, trinn, fremdrift eller tider (det står bare i ?status=1 med nøkkel), og alle har
 * Cache-Control: no-store og X-Robots-Tag: noindex.
 *
 * Grensen per adresse lagres i lagringsmappa (oppfrisk-adresser.json, 0600) som en avkortet HMAC av adressen (IPv6:
 * de første 64 bitene) med Navigatørens hemmelighet og dagens dato som nøkkel, aldri selve adressen. Utgåtte
 * oppføringer (eldre enn besokendeIpAvstand) slettes ved neste besøk som kommer forbi de billige sjekkene, og hele
 * fila slettes når runden er ferdig eller feilet (oppd_trinn_avslutt). Datoen i nøkkelen gjør at oppføringer fra
 * ulike døgn ikke kan kobles. Adressen er REMOTE_ADDR (X-Forwarded-For kan forfalskes og brukes ikke).
 */
declare(strict_types=1);

if (!defined('DATANAVIGATOR_API')) {
    http_response_code(403);
    exit;
}

require_once __DIR__ . '/oppdater.php';

/** 403/405/429 med et minimalt {"status": kode}. */
function oppfrisk_avvis(int $status, string $metode): void
{
    $tekst = json_encode(['status' => $status]) . "\n";
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('X-Robots-Tag: noindex');
    header('Content-Length: ' . strlen($tekst));
    if ($metode !== 'HEAD') {
        echo $tekst;
    }
}

/**
 * Kommer forespørselen fra Navigatørens egen side? Sec-Fetch-Site må være «same-origin», og Origin må ha samme vert
 * og port som Host, når nettleseren sender hodene. Origin «null» (sandkasse, data:-adresse) avvises.
 */
function oppfrisk_samme_opphav(): bool
{
    $sfs = $_SERVER['HTTP_SEC_FETCH_SITE'] ?? '';
    if (is_string($sfs) && $sfs !== '' && strtolower(trim($sfs)) !== 'same-origin') {
        return false;
    }
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if (!is_string($origin) || $origin === '') {
        return true;
    }
    $d = parse_url(trim($origin));
    $skjema = is_array($d) ? strtolower((string) ($d['scheme'] ?? '')) : '';
    $standard = ['http' => 80, 'https' => 443][$skjema] ?? null;
    if ($standard === null || !isset($d['host']) || ($d['path'] ?? '') !== '' || isset($d['query']) || isset($d['user'])) {
        return false;
    }
    $host = strtolower(trim((string) ($_SERVER['HTTP_HOST'] ?? '')));
    if (preg_match('/^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?\z/', $host, $m) !== 1) {
        return false;
    }
    return hash_equals($m[1] . ':' . (int) ($m[2] ?? $standard), strtolower($d['host']) . ':' . (int) ($d['port'] ?? $standard));
}

/**
 * Adressen grensen gjelder: IPv4 hele, IPv6 de første 64 bitene (én kunde får ofte et helt /64). En IPv4-adresse som
 * serveren viser som IPv6 (::ffff:a.b.c.d, dual-stack-socket eller proxy), regnes som IPv4, ellers ville alle
 * IPv4-besøkende havnet i samme /64.
 */
function oppfrisk_adresse(): string
{
    $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
    $b = @inet_pton($ip);
    if ($b === false) {
        return $ip;
    }
    if (strlen($b) === 16 && str_starts_with($b, str_repeat("\0", 10) . "\xff\xff")) {
        return substr($b, 12);
    }
    return strlen($b) === 16 ? substr($b, 0, 8) : $b;
}

/**
 * Grensen per adresse. Gir true når adressen ikke har drevet et trinn de siste besokendeIpAvstand sekundene; med
 * $merk noteres det samtidig at den gjør det nå. Utgåtte oppføringer slettes hver gang. Kan ikke fila åpnes, slipper
 * kallet gjennom (besokendeAvstand og låsen begrenser fortsatt arbeidet).
 */
function oppfrisk_adresse_fri(array $k, bool $merk): bool
{
    $grense = (int) $k['besokendeIpAvstand'];
    if ($grense <= 0) {
        return true;
    }
    $fil = oppd_sti('oppfrisk-adresser.json');
    $h = @fopen($fil, 'c+');
    if ($h === false) {
        return true;
    }
    @chmod($fil, 0600);
    flock($h, LOCK_EX);
    $d = json_decode((string) stream_get_contents($h), true);
    $na = time();
    $for = is_array($d) ? $d : [];
    $adr = array_filter($for, static fn($t) => is_int($t) && $na - $t < $grense && $t <= $na);
    $nokkel = substr(hash_hmac('sha256', 'oppfrisk|' . gmdate('Ymd', $na) . '|' . oppfrisk_adresse(), r_hemmelighet()), 0, 24);
    $fri = !isset($adr[$nokkel]);
    if ($fri && $merk) {
        $adr[$nokkel] = $na;
    }
    if ($adr !== $for) {
        ftruncate($h, 0);
        rewind($h);
        fwrite($h, $adr ? json_encode($adr) : '{}');
        fflush($h);
    }
    flock($h, LOCK_UN);
    fclose($h);
    return $fri;
}

/**
 * Tidligste tidspunkt et besøk kan starte en ny runde: som pingen (oppd_neste: minsteAvstand, og ventEtterFeil etter
 * en feilet runde), men etter en feilet runde minst besokendeVentEtterFeil (standard 6 timer). Uten den ville
 * besøkende startet en ny hel runde hvert ventEtterFeil (30 min) hele døgnet når runden feiler hver gang (maksFall,
 * lang nedetid hos Altinn); pingvinduet begrenset det før til ett forsøk i døgnet.
 */
function oppfrisk_neste(array $s, array $k): int
{
    $neste = oppd_neste($s, $k);
    if (isset($s['sisteSlutt']) && ($s['lyktes'] ?? null) === false) {
        $neste = max($neste, (int) $s['sisteSlutt'] + (int) $k['besokendeVentEtterFeil']);
    }
    return $neste;
}

/**
 * Skal et besøk gjøre et trinn nå? Ja når en runde pågår eller dataene er eldre enn minsteAvstand (oppfrisk_neste,
 * som også tar med ventetiden etter en feilet runde), og forrige trinn sluttet for minst besokendeAvstand sekunder
 * siden. Leser bare statusfila og runde.json, så svaret er billig når ingenting skal gjøres.
 */
function oppfrisk_behov(array $k, array $s): bool
{
    $r = json_decode((string) @file_get_contents(oppd_arbeidsmappe() . '/runde.json'), true);
    $r = is_array($r) && isset($r['id']) ? $r : null;
    $na = time();
    if ($r === null && $na < oppfrisk_neste($s, $k)) {
        return false; // ferske data og ingen runde
    }
    // Slutten på forrige trinn: et ping som pågår (pingPagar), forrige ping (start + varighet) eller slutten på forrige runde.
    $sp = is_array($r['sistePing'] ?? null) ? $r['sistePing'] : [];
    $siste = max((float) ($r['pingPagar'] ?? 0), (float) ($sp['start'] ?? 0) + (float) ($sp['sek'] ?? 0), (float) ($s['sisteSlutt'] ?? 0));
    return microtime(true) - $siste >= (int) $k['besokendeAvstand'];
}

function oppfrisk_kjor(string $metode): void
{
    if ($metode !== 'POST') {
        header('Allow: POST');
        oppfrisk_avvis(405, $metode);
        return;
    }
    if (!oppfrisk_samme_opphav()) {
        oppfrisk_avvis(403, $metode);
        return;
    }
    $k = oppd_konfig();
    if (!$k['besokende'] || $k['modus'] !== 'trinnvis' || !oppfrisk_behov($k, oppd_les_status())) {
        oppd_svar_tomt();
        return;
    }
    try {
        r_klargjor(); // lagringsmappa med logg/
    } catch (Throwable $e) {
        oppd_svar_tomt();
        return;
    }
    if (!oppfrisk_adresse_fri($k, false)) {
        header('Retry-After: ' . (int) $k['besokendeIpAvstand']);
        oppfrisk_avvis(429, $metode);
        return;
    }
    $las = @fopen(oppd_sti('oppdatering.laas'), 'c');
    if ($las === false) {
        oppd_svar_tomt();
        return;
    }
    if (!flock($las, LOCK_EX | LOCK_NB)) {
        fclose($las);
        oppd_svar_tomt(); // et ping eller et annet besøk arbeider nå
        return;
    }
    // Sjekk på nytt med låsen: et besøk som leste statusen før forrige trinn var ferdig, skal ikke gjøre et trinn til.
    $s = oppd_rett_avbrutt(oppd_les_status(), $k);
    if (!oppfrisk_behov($k, $s) || !oppfrisk_adresse_fri($k, true)) {
        flock($las, LOCK_UN);
        fclose($las);
        oppd_svar_tomt();
        return;
    }
    oppd_trinnvis($k, 'POST', oppfrisk_neste($s, $k), $las, false, true);
}
