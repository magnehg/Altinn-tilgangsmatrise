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
 *
 * Konfig: seksjonen 'oppdatering' i konfig/roller.php (eller fila i DATANAVIGATOR_KONFIG), se roller.php.eksempel.
 * Lås, status og logg ligger i lagringsmappa (utenfor webroten i drift): oppdatering.laas, oppdatering-status.json
 * og logg/oppdatering.logg.
 *
 * Skrivingen: dataene bygges i en ny mappe (data/.ny-…), valideres, og hver fil flyttes så på plass med rename
 * (meta.json sist, siden ETag og cachenøkler bygger på den). En feilet henting rører ikke de gamle filene.
 * Etter en vellykket kjøring tømmes API-ets hurtigbuffer (data/.cache og APCu i samme prosessgruppe).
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
        'logg' => null,             // loggfil (standard: <lagring>/logg/oppdatering.logg)
        'testFraMappe' => null,     // bare for test: bygg fra lagrede rådata i stedet for å hente fra nettet
        'testAltinnData' => null,   //   (som --fra-mappe og --altinn-data på kommandolinjen)
    ], $k);
}

function oppd_svar(int $status, array $innhold): void
{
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

function oppd_fjern_mappe(string $mappe): void
{
    foreach (glob($mappe . '/{,.}*', GLOB_BRACE) ?: [] as $f) {
        if (is_file($f) || is_link($f)) {
            @unlink($f);
        }
    }
    @rmdir($mappe);
}

/** Selve jobben. Kjøres etter at svaret er sendt, med låsen holdt. */
function oppd_jobb(array $k): void
{
    @ini_set('memory_limit', '512M');
    set_time_limit(0);
    $start = time();
    $t0 = microtime(true);
    $s = oppd_les_status();
    $s = array_replace($s, ['kjorer' => true, 'sisteStart' => $start, 'sisteSlutt' => null, 'varighetSek' => null]);
    oppd_skriv_status($s);
    $testmodus = is_string($k['testFraMappe']) && $k['testFraMappe'] !== '';
    oppd_logg($k, 'Start' . ($testmodus ? ' (testmodus: leser lagrede rådata)' : '') . '.');
    $ny = DATAMAPPE . '/.ny-' . getmypid() . '-' . bin2hex(random_bytes(4));
    // Stopper prosessen uten unntak (minnegrense, tidsavbrudd i PHP-FPM), skal statusen ikke bli stående på «kjører».
    $ferdig = false;
    register_shutdown_function(static function () use (&$ferdig, $k, $start, $ny): void {
        if ($ferdig) {
            return;
        }
        $feil = error_get_last();
        if (is_dir($ny)) {
            oppd_fjern_mappe($ny);
        }
        oppd_skriv_status(array_replace(oppd_les_status(), ['kjorer' => false, 'sisteStart' => $start, 'sisteSlutt' => time(),
            'varighetSek' => time() - $start, 'lyktes' => false, 'melding' => 'Hentingen ble avbrutt; se loggen.']));
        oppd_logg($k, 'FEIL. Avbrutt' . ($feil ? ': ' . $feil['message'] : '.'));
    });
    $melding = '';
    $lyktes = false;
    $antall = null;
    try {
        require_once __DIR__ . '/../verktoy/bygg-data-lib.php';
        $valg = [
            'ut' => $ny,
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
        // Flytt filene på plass: alle andre først, meta.json sist.
        $filer = glob($ny . '/*.json') ?: [];
        usort($filer, static fn($a, $b) => (basename($a) === 'meta.json') <=> (basename($b) === 'meta.json') ?: strcmp($a, $b));
        foreach ($filer as $f) {
            if (!@rename($f, DATAMAPPE . '/' . basename($f))) {
                throw new RuntimeException('Kunne ikke flytte ' . basename($f) . ' på plass.');
            }
        }
        @unlink(DATAMAPPE . '/kart-altinn2.json'); // fra eldre bygg
        oppd_tom_cache();
        $antall = $r['antall'];
        $lyktes = true;
        $melding = sprintf('Ferdig: henting %.1f s, bygging %.1f s.', $r['tid_henting'], $r['tid_bygg']);
    } catch (ByggFeil $e) {
        $melding = 'Feilet: ' . $e->getMessage();
    } catch (Throwable $e) {
        $melding = 'Feilet: ' . get_class($e) . ': ' . $e->getMessage();
    } finally {
        if (is_dir($ny)) {
            oppd_fjern_mappe($ny);
        }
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
    $har_las = flock($las, LOCK_EX | LOCK_NB);
    $s = oppd_les_status();
    $neste = oppd_neste($s, $k);

    if (isset($_GET['status'])) {
        if ($har_las) {
            flock($las, LOCK_UN);
        }
        oppd_svar(200, [
            'kjorer' => !$har_las,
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
