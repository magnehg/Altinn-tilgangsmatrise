<?php
/**
 * Navigatøren – oppdateringssiden for dataene (GET/POST /api/oppdater). Lastes av api/index.php og kan ikke kjøres
 * direkte (api/.htaccess og router.php sperrer alle .php-filer unntatt index.php).
 *
 * Serveren har ikke egen cron. En ekstern tjeneste kaller denne adressen med jevne mellomrom:
 *   https://<vert>/api/oppdater?nokkel=<hemmelig nøkkel>      (eller nøkkelen i hodet X-Oppdater-Nokkel,
 *                                                              eller «Authorization: Bearer <nøkkel>»)
 * Svarene kommer innen et sekund, og hentingen fortsetter i bakgrunnen etter at svaret er sendt:
 *   202 {"status":"startet"}               en ny henting er startet
 *   200 {"status":"kjører allerede"}       en henting pågår (fillås), ingenting nytt startes
 *   200 {"status":"ikke nødvendig ennå"}   forrige vellykkede henting er nyere enn minsteAvstand
 *                                          (eller forrige forsøk feilet for mindre enn ventEtterFeil siden)
 *   403 {"feil":"Ingen tilgang."}          nøkkel mangler, er feil, eller ingen nøkkel er satt i konfig
 * ?status=1 (med nøkkel) viser siste kjøring: start, slutt, varighet, om den lyktes, antall og neste tidligste start.
 * ?tving=1 (med nøkkel) starter selv om minsteAvstand ikke er gått (men aldri to kjøringer samtidig).
 * ?kode=1 (med nøkkel) ber i tillegg utrulleren se etter ny kode på GitHub ved neste kjøring (verktoy/utrull.php), så
 * reserven for webhooken virker også når pingen er det eneste som kommer jevnlig. Svaret får feltet «kode»:
 * «sjekk lagt i kø», «ikke satt opp» eller «kan ikke skrive i kømappa». Datahentingen går som ellers.
 *
 * Konfig: seksjonen 'oppdatering' i konfig/roller.php (eller fila i DATANAVIGATOR_KONFIG), se roller.php.eksempel.
 * Lås, status og logg ligger i lagringsmappa (utenfor webroten i drift): oppdatering.laas, oppdatering-status.json
 * og logg/oppdatering.logg.
 *
 * Skrivingen: alt-eller-ingenting. En henting der noen kall feilet for godt (nettfeil, 5xx, 429, tidsavbrudd), eller
 * der nøkkeltallene faller mer enn maksFall mot gjeldende data, avvises før noe skrives. Ellers skrives dataene til en
 * ny versjonsmappe data/.v-…, og pekerfila data/.aktiv byttes med én rename (se verktoy/datamappe.php), så API-et ser
 * enten hele det gamle eller hele det nye datasettet. Etter en vellykket kjøring tømmes API-ets hurtigbuffer
 * (data/.cache og APCu i samme prosessgruppe). Kommandolinjen (verktoy/bygg-data.php) bruker samme lås på data/.
 */
declare(strict_types=1);

use Navigatoren\Bygg\ByggFeil;
use function Navigatoren\Bygg\bygg_kjor;

if (!defined('DATANAVIGATOR_API')) {
    http_response_code(403);
    exit;
}

/** Innstillingene for oppdateringen, med standardverdier. */
function oppd_konfig(): array
{
    $k = rk()['oppdatering'] ?? [];
    $k = is_array($k) ? $k : [];
    return array_replace([
        'nokkel' => '',             // minst 32 tegn; tom = oppdateringssiden er stengt (403)
        'minsteAvstand' => 21600,   // sekunder mellom vellykkede hentinger (6 timer)
        'ventEtterFeil' => 1800,    // sekunder før nytt forsøk etter en feilet henting
        'maksFall' => 0.3,          // avvis nye data hvis antall tjenester, tilganger o.l. faller mer enn 30 %
        'hengerEtter' => 3600,      // sekunder: en kjøring som har gått lenger, meldes som «henger» i status
        'maksAlder' => 86400,       // sekunder: er siste vellykkede henting eldre, sier status «iOrden»: false
        'logg' => null,             // loggfil (standard: <lagring>/logg/oppdatering.logg)
        'testFraMappe' => null,     // bare for test: bygg fra lagrede rådata i stedet for å hente fra nettet
        'testAltinnData' => null,   //   (som --fra-mappe og --altinn-data på kommandolinjen)
    ], $k);
}

/** Felt som legges til i neste vellykkede svar (brukes av ?kode=1). */
function oppd_tillegg(?array $sett = null): array
{
    static $tillegg = [];
    if ($sett !== null) {
        $tillegg = $sett;
    }
    return $tillegg;
}

/** ?kode=1: legger et ønske om å se etter ny kode i køen til utrulleren (se verktoy/utrulling-felles.php). */
function oppd_be_om_kodesjekk(): string
{
    require_once __DIR__ . '/../verktoy/utrulling-felles.php';
    $k = utr_konfig();
    if (!utr_satt_opp($k)) {
        return 'ikke satt opp';
    }
    return utr_legg_i_ko($k, ['kilde' => 'ping'], 'sjekk') ? 'sjekk lagt i kø' : 'kan ikke skrive i kømappa';
}

function oppd_svar(int $status, array $innhold): void
{
    if ($status < 300) {
        $innhold += oppd_tillegg();
    }
    $tekst = json_encode($innhold, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT) . "\n";
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('X-Robots-Tag: noindex');
    header('Content-Length: ' . strlen($tekst));
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') {
        echo $tekst;
    }
}

function oppd_nokkel_fra_foresporsel(): string
{
    foreach ([$_GET['nokkel'] ?? null, $_SERVER['HTTP_X_OPPDATER_NOKKEL'] ?? null] as $v) {
        if (is_string($v) && $v !== '') {
            return $v;
        }
    }
    $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if (is_string($auth) && preg_match('/^Bearer\s+(\S+)\s*$/i', $auth, $m)) {
        return $m[1];
    }
    return '';
}

function oppd_sti(string $navn): string
{
    return rsti($navn);
}

function oppd_loggfil(array $k): string
{
    return is_string($k['logg']) && $k['logg'] !== '' ? $k['logg'] : oppd_sti('logg/oppdatering.logg');
}

function oppd_logg(array $k, string $tekst): void
{
    // Loggen roteres selv (uten logrotate): over 1 MB flyttes den til <logg>.1, og den forrige .1 slettes.
    $fil = oppd_loggfil($k);
    if (@filesize($fil) > 1048576) {
        @rename($fil, $fil . '.1');
    }
    $linjer = '';
    foreach (explode("\n", rtrim($tekst, "\n")) as $l) {
        $linjer .= gmdate('Y-m-d\TH:i:s\Z') . ' [' . getmypid() . '] ' . $l . "\n";
    }
    @file_put_contents(oppd_loggfil($k), $linjer, FILE_APPEND | LOCK_EX);
}

function oppd_les_status(): array
{
    $s = json_decode((string) @file_get_contents(oppd_sti('oppdatering-status.json')), true);
    return is_array($s) ? $s : [];
}

function oppd_skriv_status(array $s): void
{
    $fil = oppd_sti('oppdatering-status.json');
    $tmp = $fil . '.' . getmypid() . '.tmp';
    if (@file_put_contents($tmp, json_encode($s, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT)) !== false) {
        @chmod($tmp, 0600);
        @rename($tmp, $fil);
    }
}

function oppd_tid(?int $t): ?string
{
    return $t === null ? null : gmdate('Y-m-d\TH:i:sP', $t);
}

/** Tidligste tidspunkt en ny henting kan starte (uten tving=1). */
function oppd_neste(array $s, array $k): int
{
    $neste = 0;
    if (isset($s['sisteVellykkede'])) {
        $neste = (int) $s['sisteVellykkede'] + (int) $k['minsteAvstand'];
    }
    if (isset($s['sisteSlutt']) && ($s['lyktes'] ?? null) === false) {
        $neste = max($neste, (int) $s['sisteSlutt'] + (int) $k['ventEtterFeil']);
    }
    return $neste;
}

/** Sender svaret og lukker forbindelsen, så klienten ikke venter mens hentingen går. */
function oppd_svar_og_fortsett(int $status, array $innhold): void
{
    ignore_user_abort(true);
    set_time_limit(0);
    @ini_set('zlib.output_compression', '0');
    header('Connection: close');
    oppd_svar($status, $innhold);
    if (function_exists('fastcgi_finish_request')) {
        fastcgi_finish_request(); // PHP-FPM
    } elseif (function_exists('litespeed_finish_request')) {
        litespeed_finish_request();
    } else {
        while (ob_get_level() > 0) {
            ob_end_flush();
        }
        flush(); // mod_php og php -S: Content-Length og Connection: close gjør at klienten ikke venter på resten
    }
}

/** Tømmer API-ets hurtigbuffer (filer i data/.cache og APCu). */
function oppd_tom_cache(): void
{
    $mappe = DATAMAPPE . '/.cache';
    if (is_dir($mappe) && !is_link($mappe)) {
        foreach (scandir($mappe) ?: [] as $f) {
            $sti = $mappe . '/' . $f;
            if ($f !== '.' && $f !== '..' && (is_file($sti) || is_link($sti))) {
                @unlink($sti);
            }
        }
    }
    if (function_exists('apcu_clear_cache')) {
        @apcu_clear_cache();
    }
}

/** Minnegrensen og toppforbruket, for loggen ved feil. */
function oppd_minne(): string
{
    return sprintf('memory_limit=%s, topp %.0f MB', (string) ini_get('memory_limit'), memory_get_peak_usage(true) / 1048576);
}

/**
 * Har forrige kjøring stoppet uten å skrive sluttstatus (prosessen drept, f.eks. av tidsavbrudd i PHP-FPM)?
 * Kalles bare når ingen holder låsen, så «kjorer» i statusfila kan ikke være sann lenger. Statusen rettes da til
 * «feilet», så ventEtterFeil gjelder og status-siden ikke viser en kjøring som aldri slutter.
 */
function oppd_rett_avbrutt(array $s, array $k): array
{
    if (($s['kjorer'] ?? false) !== true) {
        return $s;
    }
    $s = array_replace($s, ['kjorer' => false, 'sisteSlutt' => (int) ($s['sisteStart'] ?? time()), 'varighetSek' => null,
        'lyktes' => false, 'melding' => 'Forrige kjøring stoppet uten å bli ferdig (prosessen ble avsluttet); se loggen.']);
    oppd_skriv_status($s);
    oppd_logg($k, 'FEIL. Forrige kjøring (start ' . oppd_tid((int) $s['sisteSlutt']) . ') stoppet uten å bli ferdig.');
    return $s;
}

/** Selve jobben. Kjøres etter at svaret er sendt, med låsen holdt. */
function oppd_jobb(array $k): void
{
    set_time_limit(0);
    $start = time();
    $t0 = microtime(true);
    $s = oppd_les_status();
    $s = array_replace($s, ['kjorer' => true, 'sisteStart' => $start, 'sisteSlutt' => null, 'varighetSek' => null]);
    oppd_skriv_status($s);
    $testmodus = is_string($k['testFraMappe']) && $k['testFraMappe'] !== '';
    oppd_logg($k, 'Start' . ($testmodus ? ' (testmodus: leser lagrede rådata)' : '') . '.');
    // Stopper prosessen uten unntak (minnegrense, tidsavbrudd i PHP), skal statusen ikke bli stående på «kjører».
    // Halvferdige mapper ryddes av neste kjøring (rydd_ut i bygget). Ved SIGKILL kjører ikke dette; da retter
    // oppd_rett_avbrutt() statusen ved neste kall.
    $ferdig = false;
    register_shutdown_function(static function () use (&$ferdig, $k, $start): void {
        if ($ferdig) {
            return;
        }
        $feil = error_get_last();
        oppd_skriv_status(array_replace(oppd_les_status(), ['kjorer' => false, 'sisteStart' => $start, 'sisteSlutt' => time(),
            'varighetSek' => time() - $start, 'lyktes' => false, 'melding' => 'Hentingen ble avbrutt; se loggen.']));
        oppd_logg($k, 'FEIL. Avbrutt' . ($feil ? ': ' . $feil['message'] : '.') . ' (' . oppd_minne() . ')');
    });
    $melding = '';
    $lyktes = false;
    $antall = null;
    try {
        require_once __DIR__ . '/../verktoy/bygg-data-lib.php';
        $valg = [
            'ut' => DATAMAPPE,
            'versjonert' => true,
            'maks_fall' => (float) $k['maksFall'],
            'logg' => static function (string $t) use ($k): void {
                oppd_logg($k, '  ' . $t);
            },
            'logg_feil' => static function (string $t) use ($k): void {
                oppd_logg($k, '  ' . $t);
            },
        ];
        if ($testmodus) {
            $valg['fra_mappe'] = $k['testFraMappe'];
            $valg['altinn_data'] = $k['testAltinnData'];
        }
        $r = bygg_kjor($valg);
        oppd_tom_cache();
        $antall = $r['antall'];
        $lyktes = true;
        $melding = sprintf('Ferdig: henting %.1f s, bygging %.1f s.', $r['tid_henting'], $r['tid_bygg']);
    } catch (ByggFeil $e) {
        $melding = 'Feilet: ' . $e->getMessage();
    } catch (Throwable $e) {
        $melding = 'Feilet: ' . get_class($e) . ': ' . $e->getMessage() . ' (' . oppd_minne() . ')';
    }
    $slutt = time();
    $s = oppd_les_status();
    $s = array_replace($s, ['kjorer' => false, 'sisteStart' => $start, 'sisteSlutt' => $slutt,
        'varighetSek' => round(microtime(true) - $t0, 1), 'lyktes' => $lyktes,
        'melding' => $lyktes ? $melding : 'Hentingen feilet; se loggen.']);
    if ($lyktes) {
        $s['sisteVellykkede'] = $slutt;
        $s['antall'] = $antall;
    }
    oppd_skriv_status($s);
    $ferdig = true;
    oppd_logg($k, ($lyktes ? 'Slutt. ' : 'FEIL. ') . $melding . sprintf(' Varighet %.1f s.', microtime(true) - $t0));
    if (!$lyktes) {
        error_log('Navigatøren-oppdatering: ' . $melding);
    }
}

function oppdater_kjor(string $metode): void
{
    $k = oppd_konfig();
    $riktig = is_string($k['nokkel']) ? $k['nokkel'] : '';
    $gitt = oppd_nokkel_fra_foresporsel();
    // Uten nøkkel i konfig (eller for kort nøkkel) er siden stengt. Samme svar uansett hva som er galt.
    if (strlen($riktig) < 32 || $gitt === '' || !hash_equals($riktig, $gitt)) {
        oppd_svar(403, ['feil' => 'Ingen tilgang.', 'status' => 403]);
        return;
    }
    if (!in_array($metode, ['GET', 'POST', 'HEAD'], true)) {
        header('Allow: GET, POST, HEAD');
        oppd_svar(405, ['feil' => 'Metoden er ikke tillatt.', 'status' => 405]);
        return;
    }
    if (!empty($_GET['kode']) && !isset($_GET['status'])) {
        oppd_tillegg(['kode' => oppd_be_om_kodesjekk()]);
    }
    try {
        r_klargjor(); // lagringsmappa med logg/
    } catch (Throwable $e) {
        oppd_svar(503, ['feil' => 'Lagringsmappa er ikke tilgjengelig.', 'status' => 503]);
        return;
    }
    $las = @fopen(oppd_sti('oppdatering.laas'), 'c');
    if ($las === false) {
        oppd_svar(503, ['feil' => 'Kan ikke åpne låsfila.', 'status' => 503]);
        return;
    }
    $er_status = isset($_GET['status']);
    // Status tar en delt lås (så to statuskall eller et statuskall og et ping ikke stenger hverandre ute på samme måte
    // som en kjøring); en kjøring holder eksklusiv lås hele tiden.
    $har_las = flock($las, ($er_status ? LOCK_SH : LOCK_EX) | LOCK_NB);
    $s = oppd_les_status();
    if ($har_las) {
        $s = oppd_rett_avbrutt($s, $k);
    }
    $neste = oppd_neste($s, $k);

    if ($er_status) {
        if ($har_las) {
            flock($las, LOCK_UN);
        }
        $start = isset($s['sisteStart']) ? (int) $s['sisteStart'] : null;
        // En kjøring som har holdt på lenger enn hengerEtter, har trolig hengt seg opp (låsen slippes når prosessen dør).
        $henger = !$har_las && $start !== null && time() - $start > (int) $k['hengerEtter'];
        $vellykket = isset($s['sisteVellykkede']) ? (int) $s['sisteVellykkede'] : null;
        oppd_svar(200, [
            // Til overvåkingen: alt er i orden når forrige kjøring lyktes, ingen kjøring henger, og siste vellykkede
            // henting er nyere enn maksAlder. «lyktes» alene er ikke nok: den står uendret mens en kjøring pågår eller
            // henger, og når pingen har stoppet.
            'iOrden' => !$henger && ($s['lyktes'] ?? null) === true && $vellykket !== null && time() - $vellykket <= (int) $k['maksAlder'],
            'kjorer' => !$har_las,
            'henger' => $henger,
            'sisteStart' => oppd_tid(isset($s['sisteStart']) ? (int) $s['sisteStart'] : null),
            'sisteSlutt' => oppd_tid(isset($s['sisteSlutt']) ? (int) $s['sisteSlutt'] : null),
            'varighetSek' => $s['varighetSek'] ?? null,
            'lyktes' => $s['lyktes'] ?? null,
            'melding' => $s['melding'] ?? null,
            'sisteVellykkede' => oppd_tid(isset($s['sisteVellykkede']) ? (int) $s['sisteVellykkede'] : null),
            'antall' => $s['antall'] ?? null,
            'nesteTidligst' => oppd_tid($neste ?: null),
            'minsteAvstandSek' => (int) $k['minsteAvstand'],
        ]);
        return;
    }
    if (!$har_las) {
        oppd_svar(200, ['status' => 'kjører allerede', 'startet' => oppd_tid(isset($s['sisteStart']) ? (int) $s['sisteStart'] : null)]);
        return;
    }
    if ($metode === 'HEAD' || (time() < $neste && empty($_GET['tving']))) {
        flock($las, LOCK_UN);
        oppd_svar(200, ['status' => 'ikke nødvendig ennå', 'nesteTidligst' => oppd_tid($neste ?: null)]);
        return;
    }
    oppd_svar_og_fortsett(202, ['status' => 'startet']);
    try {
        oppd_jobb($k);
    } finally {
        flock($las, LOCK_UN);
        fclose($las);
    }
}
