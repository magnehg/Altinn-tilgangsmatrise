<?php
/**
 * tilganger.no – test av trinnvis datahenting (oppdatering.modus = 'trinnvis', api/oppdater.php og verktoy/trinnvis.php).
 *
 * Bruk:
 *   php navigator/verktoy/test-trinnvis.php <rådatamappe> [altinn-data.js] [port] [--maaling]
 *
 * Rådatamappa er den samme som test-bygg-data.php bruker (rules.json, extra.json, tjenesteregisteret og
 * tilgangspakke-eksporten og rollene slik Altinn ga dem). Ingen kall går til Altinn: testen lager en falsk
 * Altinn-tjener (test-falsk-altinn.php) på port+1 som serverer rådataene på de samme stiene, og peker henteren dit med
 * miljøvariabelen NAVIGATOREN_TEST_ALTINN. tilganger.no (en kopi i en midlertidig mappe) kjører på port (standard 8880).
 *
 * Sjekker:
 *   - samlet henting mot den falske tjeneren gir de samme datafilene som bygg-data.php --fra-mappe (fasit)
 *   - en hel trinnvis runde over mange ping med lav tidPerKall gir byte-like datafiler (unntatt meta.hentet og
 *     meta.generert), og hvert ping holder seg innenfor tidPerKall + kallTidsavbrudd
 *   - lås (to ping samtidig), svarene, status-feltene (runde, trinn, fremdrift, siste fullførte runde, iOrden),
 *     rettighetene i arbeidsmappa
 *   - et ping som drepes midt i et trinn: neste ping fortsetter der det slapp, og dataene blir like
 *   - en arbeidsmappe eldre enn maksRundealder forkastes; ?tving=1 starter ny runde
 *   - kall som feiler, prøves igjen i et senere ping; for mange ping med feil gir en feilet runde uten nye data
 *   - policy/rules leses når policyfilen (XACML) gir 500, og en endringssjekk (?tving=endring) henter bare reglene som
 *     er endret, i begge modusene, og gir de samme dataene som en full henting
 *   - maksFall avviser nye data med stort fall
 *   - et nytt forsøk som starter like før fristen, kuttes ved tidPerKall + kallTidsavbrudd (hent_mange med 'slutt'),
 *     og HEAD forkaster ikke en gammel runde
 *   - besøksdrevet oppdatering (POST /api/oppfrisk, api/oppfrisk.php): av som standard (204, ingen arbeid); på: ett
 *     besøk gjør ett trinn (202 {"status":"trinn"}) mens de gamle dataene vises; 20 samtidige besøk gir ett trinn;
 *     besokendeAvstand og grensen per adresse (429, bare HMAC lagret, utgåtte oppføringer slettes); feil Origin eller
 *     Sec-Fetch-Site gir 403; GET/HEAD gir 405; tving=1 og andre parametre leses ikke; ferske data gir ingen arbeid;
 *     en hel runde bare med besøk gir byte-like data (og fila med grensen per adresse slettes); et besøkstrinn drept
 *     utenfra telles i avbrutteBesok, ikke feiledePing (med pingFatal, eller fra pingen, telles det som før); IPv4 vist
 *     som ::ffff:a.b.c.d regnes som IPv4; etter en feilet runde venter besøk besokendeVentEtterFeil; ingen svar har
 *     mer enn {"status"}; samlet modus ignorerer valget
 * Port+2 brukes av en treg testtjener for kuttet.
 * Med --maaling kjøres i tillegg en runde med standardinnstillingene (tidPerKall 40) mot en tjener med 300 ms
 * forsinkelse per kall, og tid og minne per ping skrives ut.
 * Avslutter med kode 0 når alt er grønt, ellers 1.
 */
declare(strict_types=1);

namespace Navigatoren\Bygg;

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

require_once __DIR__ . '/bygg-data-lib.php';
require_once __DIR__ . '/test-falsk-policy.php';

$args = array_values(array_filter(array_slice($argv, 1), static fn($a) => $a !== '--maaling'));
$MAALING = in_array('--maaling', $argv, true);
$NAV = dirname(__DIR__);
$RAA = $args[0] ?? null;
if ($RAA === null || !is_dir($RAA)) {
    echo "Bruk: php navigator/verktoy/test-trinnvis.php <rådatamappe> [altinn-data.js] [port] [--maaling]\n";
    exit(2);
}
$RAA = realpath($RAA);
$ALTINN = realpath($args[1] ?? dirname($NAV) . '/altinn-data.js');
$PORT = (int) ($args[2] ?? 8880);
$FPORT = $PORT + 1;
$FILER = ['meta', 'omrader', 'pakker', 'roller', 'tjenester', 'eiere', 'tilganger', 'tjenester-detaljer', 'fjernede', 'kart'];
$TMP = sys_get_temp_dir() . '/navigator-test-trinnvis-' . bin2hex(random_bytes(4));
mkdir($TMP, 0700);
$ok = 0;
$feil = 0;
$prosesser = [];

function sjekk(string $navn, bool $vilkar, string $detalj = ''): void
{
    global $ok, $feil;
    if ($vilkar) {
        $ok++;
        echo "  ok    $navn\n";
    } else {
        $feil++;
        echo "  FEIL  $navn" . ($detalj !== '' ? " — " . substr($detalj, 0, 1500) : '') . "\n";
    }
}

/** Sammenligner datafilene i to mapper byte for byte (meta uten hentet og generert). Gir filene som avviker. */
function sammenlign(string $a, string $b, array $filer): array
{
    $avvik = [];
    foreach ($filer as $f) {
        $x = @file_get_contents("$a/$f.json");
        $y = @file_get_contents("$b/$f.json");
        if ($f === 'meta' && is_string($x) && is_string($y)) {
            $x = preg_replace('/"(hentet|generert)":"[^"]*"/', '"$1":""', $x, 2);
            $y = preg_replace('/"(hentet|generert)":"[^"]*"/', '"$1":""', $y, 2);
        }
        if (!is_string($x) || !is_string($y) || $x !== $y) {
            $avvik[] = "$f.json";
        }
    }
    return $avvik;
}

/** Starter php -S i bakgrunnen og venter til porten svarer. */
function start_tjener(string $navn, array $kommando, array $miljo): mixed
{
    global $TMP, $prosesser;
    $p = proc_open($kommando, [0 => ['file', '/dev/null', 'r'], 1 => ['file', "$TMP/$navn.log", 'a'], 2 => ['file', "$TMP/$navn.log", 'a']],
        $ror, null, $miljo + getenv());
    $port = (int) substr((string) $kommando[2], strrpos((string) $kommando[2], ':') + 1);
    for ($i = 0; $i < 100 && @fsockopen('127.0.0.1', $port) === false; $i++) {
        usleep(50000);
    }
    $prosesser[$navn] = $p;
    return $p;
}

/** Dreper en tjener med alle arbeiderprosessene (SIGKILL, som når webhotellet stopper et kall). */
function drep_tjener(string $navn): void
{
    global $prosesser;
    if (!isset($prosesser[$navn])) {
        return;
    }
    $pid = proc_get_status($prosesser[$navn])['pid'];
    exec('pkill -9 -P ' . (int) $pid . ' 2>/dev/null');
    posix_kill($pid, 9);
    proc_close($prosesser[$navn]);
    unset($prosesser[$navn]);
}

register_shutdown_function(static function () use ($TMP): void {
    global $prosesser;
    foreach (array_keys($prosesser) as $n) {
        drep_tjener($n);
    }
    exec('rm -rf ' . escapeshellarg($TMP));
});

function kall(string $sti, array $hoder = [], string $metode = 'GET'): array
{
    global $PORT;
    $ch = curl_init("http://127.0.0.1:$PORT$sti");
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 120, CURLOPT_HTTPHEADER => $hoder,
        CURLOPT_CUSTOMREQUEST => $metode, CURLOPT_NOBODY => $metode === 'HEAD', CURLOPT_PROXY => '']);
    $t = microtime(true);
    $kropp = (string) curl_exec($ch);
    $r = ['status' => (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE), 'kropp' => $kropp, 'json' => json_decode($kropp, true),
        'sek' => microtime(true) - $t];
    curl_close($ch);
    return $r;
}

function status(): array
{
    global $NOKKEL;
    return kall('/api/oppdater?status=1', ['X-Oppdater-Nokkel: ' . $NOKKEL])['json'] ?? [];
}

/** Ett ping, og vent til arbeidet etter svaret er ferdig (låsen er sluppet). Gir [svar, status etterpå, sekunder]. */
function ping(string $q = ''): array
{
    global $NOKKEL;
    $t0 = microtime(true);
    $r = kall('/api/oppdater' . $q, ['X-Oppdater-Nokkel: ' . $NOKKEL]);
    do {
        usleep(50000);
        $st = status();
    } while (($st['kjorer'] ?? true) && microtime(true) - $t0 < 300);
    return [$r, $st, microtime(true) - $t0];
}

/** Pinger til runden er over (ingen runde i status). Gir [antall ping, status, alle svar]. */
function ping_til_ferdig(int $maks = 400): array
{
    $n = 0;
    $svar = [];
    do {
        [$r, $st] = ping();
        $svar[] = $r;
        $n++;
    } while (($st['runde'] ?? null) !== null && $n < $maks);
    return [$n, $st, $svar];
}

function styr(array $s): void
{
    global $TMP;
    file_put_contents("$TMP/svar/styring.json", json_encode($s));
    @unlink("$TMP/svar/feilteller.json");
}

function loggtekst(): string
{
    global $TMP;
    return (string) @file_get_contents("$TMP/lagring/logg/oppdatering.logg");
}

/** Tid og minne for hvert ping i loggen etter posisjonen $fra: [[trinn, sek, MB], …]. */
function pingtall(int $fra = 0): array
{
    preg_match_all('/Ping ferdig: trinn (\w+) → .*?, ([0-9.]+) s, minnetopp (\d+) MB|Slutt\. Runde .*? Siste ping ([0-9.]+) s, minnetopp (\d+) MB/',
        substr(loggtekst(), $fra), $m, PREG_SET_ORDER);
    return array_map(static fn($x) => ($x[1] ?? '') !== '' ? [$x[1], (float) $x[2], (int) $x[3]] : ['bygg', (float) $x[4], (int) $x[5]], $m);
}

function oppsummer_ping(array $tall): string
{
    $per = [];
    foreach ($tall as [$t, $s, $mb]) {
        $per[$t][] = [$s, $mb];
    }
    $ut = [];
    foreach ($per as $t => $l) {
        $ut[] = sprintf('%s: %d ping, høyst %.1f s, høyst %d MB', $t, count($l), max(array_column($l, 0)), max(array_column($l, 1)));
    }
    return implode('; ', $ut);
}

/* ---------- fasit ---------- */
echo "Fasit og falsk Altinn-tjener\n";
exec(implode(' ', array_map('escapeshellarg', [PHP_BINARY, __DIR__ . '/test-falsk-altinn.php', '--lag', $RAA, $ALTINN, "$TMP/svar"])) . ' 2>&1', $u, $k);
sjekk('svarene til den falske tjeneren er laget', $k === 0, implode("\n", $u));
start_tjener('falsk', [PHP_BINARY, '-S', "127.0.0.1:$FPORT", __DIR__ . '/test-falsk-altinn.php'],
    ['FALSK_ALTINN_SVAR' => "$TMP/svar", 'PHP_CLI_SERVER_WORKERS' => '12']);
$TEST_ALTINN = "http://127.0.0.1:$FPORT";
exec(implode(' ', array_map('escapeshellarg', [PHP_BINARY, __DIR__ . '/bygg-data.php', '--fra-mappe', $RAA, '--altinn-data', $ALTINN,
    '--ut', "$TMP/fasit-fra"])) . ' >/dev/null 2>&1', $u, $k);
sjekk('bygg-data.php --fra-mappe (fasit) virker', $k === 0);
exec('env NAVIGATOREN_TEST_ALTINN=' . escapeshellarg($TEST_ALTINN) . ' ' . implode(' ', array_map('escapeshellarg', [PHP_BINARY,
    __DIR__ . '/bygg-data.php', '--ut', "$TMP/fasit-samlet"])) . ' 2>&1', $u, $k);
sjekk('samlet henting mot den falske tjeneren virker', $k === 0, implode("\n", array_slice($u, -5)));
$avvik = sammenlign("$TMP/fasit-samlet", "$TMP/fasit-fra", $FILER);
sjekk('samlet henting gir samme datafiler som --fra-mappe av de samme rådataene', !$avvik, implode(', ', $avvik));
$kall = count(file("$TMP/svar/kall.logg"));
sjekk('… og bare den falske tjeneren ble kalt (ingen kall til platform.altinn.no)', $kall > 3000, "$kall kall");
exec('env NAVIGATOREN_TEST_ALTINN=http://platform.altinn.no:80 ' . escapeshellarg(PHP_BINARY) . ' -r '
    . escapeshellarg('require "' . __DIR__ . '/bygg-data-lib.php"; echo Navigatoren\Bygg\altinn_url("https://platform.altinn.no/x");'), $u2);
sjekk('NAVIGATOREN_TEST_ALTINN godtar bare en lokal adresse', ($u2[0] ?? '') === 'https://platform.altinn.no/x', implode(' ', $u2));

/* ---------- oppsett ---------- */
$KOPI = "$TMP/nav";
exec('cp -a ' . escapeshellarg($NAV) . ' ' . escapeshellarg($KOPI));
exec('rm -rf ' . escapeshellarg("$KOPI/lagring") . ' ' . escapeshellarg("$KOPI/data/.cache") . ' ' . escapeshellarg("$KOPI/data/.aktiv")
    . ' ' . implode(' ', array_map('escapeshellarg', glob("$KOPI/data/.v-*") ?: [])));
$NOKKEL = bin2hex(random_bytes(32));
$konfig = static function (array $oppdatering) use ($TMP): void {
    file_put_contents("$TMP/konfig.php.tmp", '<?php return ' . var_export(['lagring' => "$TMP/lagring", 'epost' => ['metode' => 'logg'],
        'oppdatering' => $oppdatering], true) . ";\n");
    static $n = 0;
    touch("$TMP/konfig.php.tmp", time() + 10 * ++$n);
    rename("$TMP/konfig.php.tmp", "$TMP/konfig.php");
    if ($n > 1) {
        sleep(3); // OPcache i serveren leser fila på nytt
    }
};
// minsteAvstand i stedet for tidsplanen, så testen ikke avhenger av klokka (planen testes i test-api.php).
$standard = ['nokkel' => $NOKKEL, 'modus' => 'trinnvis', 'minsteAvstand' => 72000, 'tidPerKall' => 1, 'kallTidsavbrudd' => 5, 'maksFeiledePing' => 5];
$konfig($standard);
$miljo = ['DATANAVIGATOR_KONFIG' => "$TMP/konfig.php", 'PHP_CLI_SERVER_WORKERS' => '4', 'NAVIGATOREN_TEST_ALTINN' => $TEST_ALTINN];
$nav = [PHP_BINARY, '-S', "127.0.0.1:$PORT", '-t', $KOPI, "$KOPI/router.php"];
start_tjener('nav', $nav, $miljo);
$A = "$TMP/lagring/oppdatering-arbeid";

/* ---------- en hel runde ---------- */
echo "\nEn hel trinnvis runde (tidPerKall 1 s, kallTidsavbrudd 5 s, 20 ms per kall)\n";
styr(['forsinkelseMs' => 20]);
$st = status();
sjekk('status før første runde: modus trinnvis, ingen runde, iOrden = false', ($st['modus'] ?? '') === 'trinnvis'
    && array_key_exists('runde', $st) && $st['runde'] === null && ($st['iOrden'] ?? null) === false
    && array_key_exists('sisteFullforteRunde', $st) && $st['sisteFullforteRunde'] === null,
    json_encode($st));
$r = kall('/api/oppdater', ['X-Oppdater-Nokkel: ' . $NOKKEL]);
sjekk('første ping: 202 «trinn», ny runde, trinn grunnlag 1/6', $r['status'] === 202 && ($r['json']['status'] ?? '') === 'trinn'
    && ($r['json']['nyRunde'] ?? null) === true && ($r['json']['trinn'] ?? '') === 'grunnlag' && ($r['json']['trinnNr'] ?? '') === '1/6'
    && is_string($r['json']['runde'] ?? null), $r['kropp']);
sjekk('svaret kom innen ett sekund', $r['sek'] < 1.0, sprintf('%.2f s', $r['sek']));
$r2 = kall('/api/oppdater', ['X-Oppdater-Nokkel: ' . $NOKKEL]);
sjekk('ping mens et ping arbeider: 200 «kjører allerede» (lås)', $r2['status'] === 200 && ($r2['json']['status'] ?? '') === 'kjører allerede', $r2['kropp']);
$st2 = is_string($r2['json']['startet'] ?? null) ? strtotime($r2['json']['startet']) : false;
sjekk('… med starttiden til pinget som arbeider (ikke forrige runde)', $st2 !== false && abs(time() - $st2) <= 5, $r2['kropp']);
$st = status();
sjekk('status under pinget: kjorer = true, runde med trinn og fremdrift', ($st['kjorer'] ?? null) === true
    && isset($st['runde']['trinn'], $st['runde']['fremdrift'], $st['runde']['trinnNr'], $st['runde']['ping']), json_encode($st));
do {
    usleep(50000);
    $st = status();
} while ($st['kjorer'] ?? true);
$runde1 = $r['json']['runde'];
sjekk('etter første ping: grunnlaget er hentet, runden står på et senere trinn', ($st['runde']['id'] ?? '') === $runde1
    && ($st['runde']['trinn'] ?? 'grunnlag') !== 'grunnlag' && ($st['runde']['ping'] ?? 0) === 1, json_encode($st['runde'] ?? null));
// lenken uten nøkkel: ett trinn i runden, uten detaljer i svaret
$r = kall('/api/oppdater');
sjekk('uten nøkkel: 202 {"status":"trinn"} uten detaljer', $r['status'] === 202 && $r['json'] === ['status' => 'trinn'], $r['kropp']);
do {
    usleep(50000);
    $st = status();
} while ($st['kjorer'] ?? true);
sjekk('uten nøkkel: runden er den samme og ett ping lenger', ($st['runde']['id'] ?? '') === $runde1 && ($st['runde']['ping'] ?? 0) === 2, json_encode($st['runde'] ?? null));
sjekk('arbeidsmappa er 0700 og filene 0600', (fileperms($A) & 0777) === 0700 && array_reduce(glob("$A/*") ?: [], static fn($c, $f) => $c && (fileperms($f) & 0777) === 0600, true)
    && count(glob("$A/*") ?: []) > 3, sprintf('%o', fileperms($A) & 0777));
sjekk('mens runden pågår, er de gamle dataene urørt', !is_file("$KOPI/data/.aktiv"));
$sett_trinn = [];
$fremdrift_ok = true;
$n = 2;
$fra = 0;
do {
    [$r, $st, $sek] = ping();
    $n++;
    if (isset($st['runde']['trinn'])) {
        $sett_trinn[$st['runde']['trinn']] = true;
        $fremdrift_ok = $fremdrift_ok && preg_match('~^\d+/\d+$~', (string) $st['runde']['fremdrift']) === 1;
    }
    $alle_202 = !isset($alle_202) || $alle_202 ? $r['status'] === 202 && ($r['json']['nyRunde'] ?? true) === false && ($r['json']['runde'] ?? '') === $runde1 : false;
} while (($st['runde'] ?? null) !== null && $n < 300);
$tall = pingtall($fra);
printf("        (%d ping; %s)\n", $n, oppsummer_ping($tall));
sjekk('runden ble ferdig over mange ping', array_key_exists('runde', $st) && $st['runde'] === null && $n >= 6, "$n ping: " . json_encode($st));
sjekk('alle senere ping svarte 202 «trinn» i samme runde', $alle_202);
sjekk('status viste trinnene underveis med fremdrift N/M', isset($sett_trinn['regler']) && $fremdrift_ok, implode(',', array_keys($sett_trinn)));
$maks = max(array_map(static fn($x) => $x[0] === 'bygg' ? 0 : $x[1], $tall));
sjekk('ingen hente-ping varte lenger enn tidPerKall + kallTidsavbrudd', $maks <= 1 + 5 + 0.5, "høyst $maks s");
sjekk('runden lyktes: lyktes, iOrden, siste fullførte runde', ($st['lyktes'] ?? null) === true && ($st['iOrden'] ?? null) === true
    && ($st['sisteFullforteRunde']['id'] ?? '') === $runde1 && ($st['sisteFullforteRunde']['lyktes'] ?? null) === true
    && ($st['sisteFullforteRunde']['ping'] ?? 0) === $n && ($st['antall']['tjenester'] ?? 0) === 1986, json_encode($st));
$AKTIV = aktiv_datamappe("$KOPI/data");
sjekk('data/.aktiv peker på en ny versjonsmappe', str_starts_with(basename($AKTIV), '.v-'), $AKTIV);
$avvik = sammenlign($AKTIV, "$TMP/fasit-samlet", $FILER);
sjekk('trinnvis runde gir byte-like datafiler med samlet henting (unntatt meta.hentet/generert)', !$avvik, implode(', ', $avvik));
sjekk('meta.hentet er tidspunktet grunnlaget ble hentet', preg_match('/"hentet":"20\d\d-\d\d-\d\dT[0-9:]+\+00:00"/', (string) file_get_contents("$AKTIV/meta.json")) === 1);
sjekk('arbeidsmappa er ryddet bort', !file_exists($A));
sjekk('loggen har start, trinn, ping og slutt', str_contains(loggtekst(), 'Start: ny trinnvis runde') && str_contains(loggtekst(), 'Trinnet regler er ferdig')
    && str_contains(loggtekst(), 'Ping ferdig: trinn') && str_contains(loggtekst(), 'Slutt. Runde ' . $runde1));
$r = kall('/api/oppdater', ['X-Oppdater-Nokkel: ' . $NOKKEL]);
sjekk('neste ping: «ikke nødvendig ennå» (minsteAvstand)', $r['status'] === 200 && ($r['json']['status'] ?? '') === 'ikke nødvendig ennå'
    && ($st['minsteAvstandSek'] ?? 0) === 72000, $r['kropp']);
$r = kall('/api/oppdater', ['X-Oppdater-Nokkel: ' . $NOKKEL], 'HEAD');
sjekk('HEAD starter ingen runde', $r['status'] === 200 && !file_exists($A));
$r = kall('/api/oppdater', ['X-Oppdater-Nokkel: feil']);
sjekk('feil nøkkel: 403', $r['status'] === 403);
sjekk('uten nøkkel når ingenting står for tur: 204', kall('/api/oppdater')['status'] === 204 && !file_exists($A));
foreach (['tving=1', 'status=1', 'kode=1', 'nokkel='] as $q) {
    sjekk("uten nøkkel med $q: 403", kall("/api/oppdater?$q")['status'] === 403 && !file_exists($A));
}

/* ---------- drept ping ---------- */
echo "\nEt ping som drepes midt i et trinn\n";
styr(['forsinkelseMs' => 5]);
$fra = strlen(loggtekst());
[$r] = ping('?tving=1');
$runde2 = $r['json']['runde'] ?? '';
sjekk('?tving=1 starter en ny runde selv om minsteAvstand ikke er gått', $r['status'] === 202 && ($r['json']['nyRunde'] ?? null) === true && $runde2 !== $runde1, $r['kropp']);
for ($i = 0; $i < 100 && (status()['runde']['trinn'] ?? '') !== 'regler'; $i++) {
    ping();
}
$st = status();
[$ferdigeFor] = explode('/', (string) ($st['runde']['fremdrift'] ?? '0/0'));
styr(['forsinkelseMs' => 300]);
kall('/api/oppdater', ['X-Oppdater-Nokkel: ' . $NOKKEL]);
usleep(600000);
$st = status();
sjekk('pinget arbeider i trinnet regler', ($st['kjorer'] ?? null) === true && ($st['runde']['trinn'] ?? '') === 'regler', json_encode($st['runde'] ?? null));
drep_tjener('nav');
styr(['forsinkelseMs' => 5]);
start_tjener('nav', $nav, $miljo);
$st = status();
sjekk('etter at prosessen er drept: ingen holder låsen, runden står med pingPagarSiden', ($st['kjorer'] ?? null) === false
    && ($st['runde']['id'] ?? '') === $runde2 && ($st['runde']['pingPagarSiden'] ?? null) !== null, json_encode($st));
[$r, $st] = ping();
sjekk('neste ping fortsetter samme runde og teller det drepte pinget', ($r['json']['runde'] ?? '') === $runde2 && ($r['json']['nyRunde'] ?? null) === false
    && ($st['runde']['feiledePing'] ?? 0) >= 1 && str_contains(substr(loggtekst(), $fra), 'ble avbrutt før det ble ferdig'), json_encode($st['runde'] ?? $st));
[$ferdigeEtter] = explode('/', (string) ($st['runde']['fremdrift'] ?? '0/0'));
sjekk('det som var lagret før drapet, er beholdt', (int) $ferdigeEtter >= (int) $ferdigeFor && (int) $ferdigeFor > 0, "$ferdigeFor → $ferdigeEtter");
[$n2, $st] = ping_til_ferdig();
sjekk('runden ble ferdig etter drapet', ($st['lyktes'] ?? null) === true && ($st['sisteFullforteRunde']['id'] ?? '') === $runde2, json_encode($st));
$AKTIV = aktiv_datamappe("$KOPI/data");
$avvik = sammenlign($AKTIV, "$TMP/fasit-samlet", $FILER);
sjekk('… og dataene er fortsatt byte-like med samlet henting', !$avvik, implode(', ', $avvik));

/* ---------- gammel arbeidsmappe ---------- */
echo "\nGammel arbeidsmappe og ?tving=1\n";
[$r] = ping('?tving=1');
$runde3 = $r['json']['runde'] ?? '';
$rj = json_decode((string) file_get_contents("$A/runde.json"), true);
$rj['startet'] = time() - 37 * 3600;
file_put_contents("$A/runde.json", json_encode($rj));
$sf = "$TMP/lagring/oppdatering-status.json";
$s = json_decode((string) file_get_contents($sf), true);
$s['sisteVellykkede'] = time() - 30 * 3600; // så minsteAvstand er gått
file_put_contents($sf, json_encode($s));
$r = kall('/api/oppdater', ['X-Oppdater-Nokkel: ' . $NOKKEL], 'HEAD');
sjekk('HEAD med en runde eldre enn 36 timer: ingen bivirkning (runden står til neste ping)', $r['status'] === 200
    && (json_decode((string) file_get_contents("$A/runde.json"), true)['id'] ?? '') === $runde3);
$fra = strlen(loggtekst());
[$r, $st] = ping();
sjekk('runde eldre enn 36 timer: forkastes, og en ny runde starter', ($r['json']['nyRunde'] ?? null) === true && ($r['json']['runde'] ?? '') !== $runde3
    && str_contains(substr(loggtekst(), $fra), 'ble ikke ferdig innen 36 timer og forkastes'), $r['kropp']);
$runde4 = $r['json']['runde'] ?? '';
[$r] = ping('?tving=1');
sjekk('?tving=1 midt i en runde: runden forkastes og en ny starter', ($r['json']['nyRunde'] ?? null) === true && ($r['json']['runde'] ?? '') !== $runde4
    && str_contains(loggtekst(), 'tving=1: runde ' . $runde4), $r['kropp']);

/* ---------- feilede kall ---------- */
echo "\nKall som feiler\n";
styr(['forsinkelseMs' => 2, 'feil' => ['/resource/resourcelist' => 2, '/policy' => 25]]);
$fra = strlen(loggtekst());
[$r, $st] = ping('?tving=1');
$runde5 = $r['json']['runde'] ?? '';
sjekk('tjenesteregisteret svarer 500: grunnlaget er ikke hentet, pinget telles som feilet', ($st['runde']['trinn'] ?? '') === 'grunnlag'
    && ($st['runde']['feiledePing'] ?? 0) === 1 && is_string($st['runde']['sisteFeil'] ?? null), json_encode($st['runde'] ?? $st));
[$r, $st] = ping();
[$r, $st] = ping();
sjekk('… prøves igjen i senere ping og lykkes når tjeneren svarer igjen', ($st['runde']['trinn'] ?? 'grunnlag') !== 'grunnlag'
    && ($st['runde']['feiledePing'] ?? 0) === 2 && str_contains(substr(loggtekst(), $fra), 'Prøves igjen i neste ping'), json_encode($st['runde'] ?? $st));
[$n5, $st] = ping_til_ferdig();
sjekk('policy-kall som feilet (500), ble hentet på nytt, og runden lyktes', ($st['lyktes'] ?? null) === true
    && ($st['sisteFullforteRunde']['id'] ?? '') === $runde5, json_encode($st));
// Med tidPerKall 1 rekker ikke policyfilen et nytt forsøk, så de opptil 25 som feilet, kommer fra reserven uten nivå.
$avvik = sammenlign(aktiv_datamappe("$KOPI/data"), "$TMP/fasit-samlet", array_diff($FILER, ['tjenester']));
$fasit5 = json_decode((string) file_get_contents("$TMP/fasit-samlet/tjenester.json"), true);
$uten5 = 0;
foreach (json_decode((string) file_get_contents(aktiv_datamappe("$KOPI/data") . '/tjenester.json'), true) as $i => $t) {
    $uten5 += (int) ($t['niva'] === null && $fasit5[$i]['niva'] !== null);
    $t === $fasit5[$i] || array_replace($fasit5[$i], ['niva' => null]) === $t || $avvik[] = "tjenester: $i";
}
sjekk("… med like data, bortsett fra nivået for de som kom fra reserven ($uten5)", !$avvik && $uten5 <= 25, implode(', ', $avvik));

$konfig(['maksFeiledePing' => 3] + $standard);
styr(['feil' => ['/resource/resourcelist' => 1000]]);
$AKTIV = aktiv_datamappe("$KOPI/data");
$fra = strlen(loggtekst());
[$r, $st] = ping('?tving=1');
$runde6 = $r['json']['runde'] ?? '';
[$n6, $st] = ping_til_ferdig(10);
sjekk('uten varsleTil sendes ingen e-post når runden feiler', !is_file("$TMP/lagring/epost.logg"));
sjekk('for mange ping med feil (maksFeiledePing 3): runden feiler', ($st['lyktes'] ?? null) === false && ($st['iOrden'] ?? null) === false
    && ($st['sisteFullforteRunde']['id'] ?? '') === $runde6 && ($st['sisteFullforteRunde']['lyktes'] ?? null) === false && $n6 + 1 <= 4
    && ($st['melding'] ?? '') === 'Hentingen feilet; se loggen.', "$n6 ping: " . json_encode($st));
sjekk('… de gamle dataene gjelder, arbeidsmappa er ryddet, og feilen står i loggen', aktiv_datamappe("$KOPI/data") === $AKTIV && !file_exists($A)
    && str_contains(substr(loggtekst(), $fra), 'FEIL. Runde ' . $runde6 . ' feilet: 3 ping med feil'));
$r = kall('/api/oppdater', ['X-Oppdater-Nokkel: ' . $NOKKEL]);
sjekk('etter en feilet runde ventes det (ventEtterFeil)', ($r['json']['status'] ?? '') === 'ikke nødvendig ennå', $r['kropp']);

/* ---------- feil 500 på policyfilen og endringssjekk ---------- */
echo "\npolicy/rules som reserve, og endringssjekk\n";
$konfig($standard);
$antallKall = static fn(): int => count(file("$TMP/svar/kall.logg"));
$regelkall = static fn(): int => count(preg_grep('~/policy$~', file("$TMP/svar/kall.logg", FILE_IGNORE_NEW_LINES)));
$lagret = json_decode((string) file_get_contents("$TMP/lagring/oppdatering-policy.json"), true);
sjekk('reglene fra siste vellykkede runde er lagret (0600)', count($lagret['regler'] ?? []) > 1500 && (fileperms("$TMP/lagring/oppdatering-policy.json") & 0777) === 0600);
$ider = array_values(array_filter(array_map('strval', array_keys($lagret['regler'])), static fn($i) => $lagret['regler'][$i]));
$feilende = array_slice($ider, 0, 40);
styr(['regelfeil' => $feilende]);
$fra = strlen(loggtekst());
ping('?tving=1');
[, $st] = ping_til_ferdig();
// Nivået finnes bare i policyfilen, så tjenester.json skal være lik når det er tatt bort for de 40.
$fasit40 = json_decode((string) file_get_contents("$TMP/fasit-samlet/tjenester.json"), true);
foreach ($feilende as $i) {
    isset($fasit40[$i]) && $fasit40[$i]['niva'] = null;
}
$avvik = sammenlign(aktiv_datamappe("$KOPI/data"), "$TMP/fasit-samlet", array_diff($FILER, ['tjenester']));
json_decode((string) file_get_contents(aktiv_datamappe("$KOPI/data") . '/tjenester.json'), true) === $fasit40 || $avvik[] = 'tjenester';
sjekk('40 tjenester der policyfilen alltid gir 500: runden lykkes med byte-like data fra policy/rules (uten sikkerhetsnivå)', ($st['lyktes'] ?? null) === true && !$avvik
    && ($st['sisteFullforteRunde']['feiledePing'] ?? null) === 0 && str_contains(substr(loggtekst(), $fra), 'er lest fra policy/rules'), implode(', ', $avvik) . json_encode($st));
styr([]);
ping('?tving=1'); // nivåene for de 40 tilbake i de lagrede svarene
ping_til_ferdig();
$for = $regelkall();
$forAlle = $antallKall();
[$r] = ping('?tving=endring');
[, $st] = ping_til_ferdig();
$uten = $antallKall() - $forAlle;
sjekk('endringssjekk uten endringer: bare de 9 faste kallene, og dataene er byte-like', ($st['lyktes'] ?? null) === true && $uten === 9
    && !sammenlign(aktiv_datamappe("$KOPI/data"), "$TMP/fasit-samlet", $FILER), "$uten kall " . json_encode($st));
// Én tjeneste får nye regler og står i endringslisten; en annen får ny tittel i tjenesteregisteret.
$svarfil = static fn(string $url): string => "$TMP/svar/" . sha1(substr($url, strlen('https:/')));
$rfil = $svarfil(regel_url($ider[50]));
$lfil = $svarfil(RR . 'resourcelist');
$gammel = [file_get_contents($rfil), file_get_contents($lfil)];
file_put_contents($rfil, \falsk_policy(['rolecode:DAGL' => ['read'], 'niva:bruker' => ['4']]));
$liste = json_decode($gammel[1]);
$tittelId = null;
foreach ($liste as $x) {
    if (in_array($x->identifier, $ider, true) && $x->identifier !== $ider[50]) {
        $x->title->nb = 'Ny tittel fra testen';
        $tittelId = $x->identifier;
        break;
    }
}
file_put_contents($lfil, json_encode($liste, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
// En pakke mister den siste tjenesten sin.
$pakke = null;
foreach (pakkeliste(json_decode((string) file_get_contents($svarfil(AM . 'accesspackages/export')), true)) as $t) {
    $pfil = $svarfil(pakke_url($t));
    $gammelPakke = (string) file_get_contents($pfil);
    if (count($innhold = json_decode($gammelPakke)) > 5) {
        $pakke = $t[2]['urn'];
        file_put_contents($pfil, json_encode(array_slice($innhold, 0, -1), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        break;
    }
}
foreach (['samlet' => ['nokkel' => $NOKKEL, 'minsteAvstand' => 21600], 'trinnvis' => $standard] as $modus => $cfg) {
    copy("$TMP/lagring/oppdatering-policy.json", "$TMP/regler-for.json");
    copy("$TMP/lagring/oppdatering-avtrykk.json", "$TMP/avtrykk-for.json");
    $konfig($cfg);
    styr(['endret' => [$ider[50]]]); // pakken finnes bare med det samlede oppslaget
    $for = $antallKall();
    ping('?tving=endring');
    $modus === 'trinnvis' && ping_til_ferdig();
    $n = $antallKall() - $for;
    exec('rm -rf ' . escapeshellarg("$TMP/fasit-ny") . '; env NAVIGATOREN_TEST_ALTINN=' . escapeshellarg($TEST_ALTINN) . ' ' . implode(' ', array_map('escapeshellarg',
        [PHP_BINARY, __DIR__ . '/bygg-data.php', '--ut', "$TMP/fasit-ny"])) . ' >/dev/null 2>&1');
    $avvik = sammenlign(aktiv_datamappe("$KOPI/data"), "$TMP/fasit-ny", $FILER);
    $ny = json_decode((string) file_get_contents(aktiv_datamappe("$KOPI/data") . '/tjenester.json'), true);
    sjekk("endringssjekk ($modus): nye regler, ny tittel og endret pakke kommer med, bare tre kall mer, og dataene er som en full henting", !$avvik
        && $n === $uten + 3 && ($ny[$tittelId]['tittel'] ?? '') === 'Ny tittel fra testen', "$n kall, uten endringer $uten; " . implode(', ', $avvik));
    $kl = json_decode((string) file_get_contents("$TMP/lagring/oppdatering-kall.json"), true)[0];
    sjekk("loggen over kall ($modus): riktig antall kall og treff per kategori", $kl['type'] === 'endring' && $kl['lyktes'] && array_sum($kl['kall']) === $n
        && $kl['kall']['pakker'] === 2 && $kl['kall']['regler'] === 2 && $kl['treff']['pakker'] === 1 && $kl['treff']['regler'] === 1 && $kl['treff']['lister'] === 1
        && $kl['treff']['roller'] === 0 && $kl['treff']['ikoner'] === 0, json_encode($kl));
    copy("$TMP/avtrykk-for.json", "$TMP/lagring/oppdatering-avtrykk.json");
    copy("$TMP/regler-for.json", "$TMP/lagring/oppdatering-policy.json"); // så begge modusene starter fra det samme
}
// En rolle mister den siste pakken sin. Bare rollesjekken finner det.
$rolle = null;
foreach ($alleRoller = json_decode((string) file_get_contents($svarfil(AM . 'roles')), true) as $x) {
    $gammelRolle = (string) @file_get_contents($rofil = $svarfil(rolle_url($x)));
    if (count($innhold = json_decode($gammelRolle, true) ?: []) > 5) {
        file_put_contents($rofil, json_encode(array_slice($innhold, 0, -1)));
        break;
    }
}
$styrt = ['samlet' => ['nokkel' => $NOKKEL, 'minsteAvstand' => 21600], 'trinnvis' => $standard];
foreach ($styrt as $modus => $cfg) {
    $konfig($cfg);
    styr([]);
    foreach (['endring' => 0, 'roller' => 1] as $type => $treff) {
        ping("?tving=$type");
        $modus === 'trinnvis' && ping_til_ferdig();
        $kl = json_decode((string) file_get_contents("$TMP/lagring/oppdatering-kall.json"), true)[0];
        sjekk("$type ($modus): " . ($treff ? 'alle rollene hentes, og den endrede rollen er et treff' : 'finner ikke at en rolle har mistet en pakke'), $kl['type'] === $type && $kl['lyktes']
            && ($kl['treff']['roller'] ?? null) === $treff && ($kl['kall']['roller'] ?? 0) === ($treff ? count($alleRoller) : 0) && ($kl['kall']['pakker'] ?? 0) < 3, json_encode($kl));
    }
    $modus === 'samlet' && file_put_contents($rofil, $gammelRolle);
    if ($modus === 'samlet') {
        ping('?tving=roller');
        file_put_contents($rofil, json_encode(array_slice($innhold, 0, -1)));
    }
}
file_put_contents($rofil, $gammelRolle);
sjekk('status: en endringssjekk endrer ikke tidspunktet for siste fulle henting', is_string(status()['sisteFulle'] ?? null)
    && strtotime(status()['sisteFulle']) < strtotime(status()['sisteVellykkede']), json_encode(status()));
unlink("$TMP/lagring/oppdatering-policy.json");
$for = $regelkall();
ping('?tving=endring');
ping_til_ferdig();
sjekk('endringssjekk uten lagrede regler henter alle', $regelkall() - $for > 1800 && is_file("$TMP/lagring/oppdatering-policy.json"));
[file_put_contents($pfil, $gammelPakke), file_put_contents($rfil, $gammel[0]), file_put_contents($lfil, $gammel[1])];
styr([]);
ping('?tving=1');
ping_til_ferdig();
$AKTIV = aktiv_datamappe("$KOPI/data");

/* ---------- maksFall ---------- */
echo "\nmaksFall\n";
$konfig($standard);
styr(['kutt' => true]);
$fra = strlen(loggtekst());
[$r] = ping('?tving=1');
[, $st] = ping_til_ferdig();
sjekk('tjenesteregisteret med en fjerdedel av tjenestene: runden avvises av maksFall, pekeren står', ($st['lyktes'] ?? null) === false
    && aktiv_datamappe("$KOPI/data") === $AKTIV && str_contains(substr(loggtekst(), $fra), 'Nye data avvist: mer enn 30 % nedgang'), json_encode($st));
sjekk('… og ingen halvferdige mapper i data/', !glob("$KOPI/data/.ny-*") && !file_exists($A));

/* ---------- besøksdrevet oppdatering (POST /api/oppfrisk) ---------- */
echo "\nBesøksdrevet oppdatering (POST /api/oppfrisk)\n";

/** Hodene fra siden selv (som sendBeacon fra tilganger.no sender dem). */
function egne_hoder(): array
{
    global $PORT;
    return ["Origin: http://127.0.0.1:$PORT", 'Sec-Fetch-Site: same-origin'];
}

function besok_handtak(string $metode, array $hoder, string $q): \CurlHandle
{
    global $PORT;
    $ch = curl_init("http://127.0.0.1:$PORT/api/oppfrisk$q");
    $h = [];
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 60, CURLOPT_HTTPHEADER => $hoder, CURLOPT_PROXY => '',
        CURLOPT_CUSTOMREQUEST => $metode, CURLOPT_NOBODY => $metode === 'HEAD', CURLOPT_HEADER => true]);
    if ($metode === 'POST') {
        curl_setopt($ch, CURLOPT_POSTFIELDS, ''); // som sendBeacon uten innhold: Content-Length 0
    }
    return $ch;
}

function besok_svar(\CurlHandle $ch, string $raa, float $sek): array
{
    $hs = (int) curl_getinfo($ch, CURLINFO_HEADER_SIZE);
    $hoder = [];
    foreach (explode("\r\n", substr($raa, 0, $hs)) as $l) {
        if (str_contains($l, ':')) {
            [$n, $v] = explode(':', $l, 2);
            $hoder[strtolower(trim($n))] = trim($v);
        }
    }
    $kropp = substr($raa, $hs);
    return ['status' => (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE), 'kropp' => $kropp, 'json' => json_decode($kropp, true),
        'hoder' => $hoder, 'sek' => $sek];
}

/** Ett besøk (standard: POST med hodene fra siden). Alle svar samles i $BESOKSVAR for lekkasjesjekken. */
function besok(?array $hoder = null, string $metode = 'POST', string $q = ''): array
{
    global $BESOKSVAR;
    $ch = besok_handtak($metode, $hoder ?? egne_hoder(), $q);
    $t = microtime(true);
    $raa = (string) curl_exec($ch);
    $r = besok_svar($ch, $raa, microtime(true) - $t);
    curl_close($ch);
    $BESOKSVAR[] = $r;
    return $r;
}

/** $n besøk samtidig (curl_multi). Gir svarene. */
function besok_samtidig(int $n): array
{
    global $BESOKSVAR;
    $mh = curl_multi_init();
    $hs = [];
    for ($i = 0; $i < $n; $i++) {
        $hs[$i] = besok_handtak('POST', egne_hoder(), '');
        curl_multi_add_handle($mh, $hs[$i]);
    }
    $t = microtime(true);
    do {
        $st = curl_multi_exec($mh, $aktive);
        if ($aktive) {
            curl_multi_select($mh, 1.0);
        }
    } while ($aktive && $st === CURLM_OK);
    $ut = [];
    foreach ($hs as $ch) {
        $ut[] = $r = besok_svar($ch, (string) curl_multi_getcontent($ch), microtime(true) - $t);
        $BESOKSVAR[] = $r;
        curl_multi_remove_handle($mh, $ch);
        curl_close($ch);
    }
    curl_multi_close($mh);
    return $ut;
}

/** Venter til ingen kjøring holder låsen. Gir status etterpå. */
function vent_ferdig(): array
{
    $t0 = microtime(true);
    do {
        usleep(50000);
        $st = status();
    } while (($st['kjorer'] ?? true) && microtime(true) - $t0 < 120);
    return $st;
}

/** Statusfila med gamle data (forrige vellykkede runde for 30 timer siden), så minsteAvstand er gått. */
function gamle_data(): void
{
    global $TMP;
    $sf = "$TMP/lagring/oppdatering-status.json";
    $s = json_decode((string) file_get_contents($sf), true);
    $s = array_replace($s, ['lyktes' => true, 'sisteVellykkede' => time() - 30 * 3600, 'sisteSlutt' => time() - 30 * 3600, 'kjorer' => false]);
    file_put_contents($sf, json_encode($s));
}

/** Flytter forrige ping i runde.json $sek sekunder bakover (i stedet for å vente på besokendeAvstand). */
function forrige_trinn_for(int $sek): void
{
    global $A;
    $rj = json_decode((string) file_get_contents("$A/runde.json"), true);
    $rj['sistePing']['start'] = time() - $sek;
    $rj['sistePing']['sek'] = 0;
    $rj['pingPagar'] = null;
    file_put_contents("$A/runde.json", json_encode($rj));
}

function antall_ping(): int
{
    return (int) (status()['runde']['ping'] ?? 0);
}

$BESOKSVAR = [];
$besokCfg = ['besokende' => true, 'besokendeAvstand' => 0, 'besokendeIpAvstand' => 0] + $standard;
styr(['forsinkelseMs' => 60]); // så runden trenger flere trinn enn sjekkene under bruker før den hele runden

// Av som standard
$konfig($standard);
gamle_data();
$fra = strlen(loggtekst());
$st = status();
sjekk('av som standard: status sier «besokende»: «av»', ($st['besokende'] ?? '') === 'av', json_encode($st['besokende'] ?? null));
$r = besok();
sjekk('av: POST /api/oppfrisk svarer 204 uten innhold, med Cache-Control: no-store', $r['status'] === 204 && $r['kropp'] === ''
    && ($r['hoder']['cache-control'] ?? '') === 'no-store', $r['status'] . ' ' . $r['kropp']);
sjekk('… og gjør ingenting (ingen runde, ingenting i loggen)', !file_exists($A) && strlen(loggtekst()) === $fra);

// På: ett besøk driver ett trinn
$konfig($besokCfg);
$st = status();
sjekk('på: status sier «besokende»: «på»', ($st['besokende'] ?? '') === 'på', json_encode($st['besokende'] ?? null));
$metaFor = kall('/api/meta')['json']['generert'] ?? null;
$AKTIV = aktiv_datamappe("$KOPI/data");
$fra = strlen(loggtekst());
$r = besok();
sjekk('på, gamle data: ett besøk svarer 202 med bare {"status":"trinn"}, innen ett sekund', $r['status'] === 202 && $r['json'] === ['status' => 'trinn']
    && $r['sek'] < 1.0 && ($r['hoder']['cache-control'] ?? '') === 'no-store', sprintf('%d %s %.2f s', $r['status'], $r['kropp'], $r['sek']));
$st = vent_ferdig();
$rundeB = $st['runde']['id'] ?? '';
sjekk('… og gjør ett trinn: ny runde med ett ping, merket «besøk» i loggen', ($st['runde']['ping'] ?? 0) === 1 && $rundeB !== ''
    && str_contains(substr(loggtekst(), $fra), 'startet av et besøk') && str_contains(substr(loggtekst(), $fra), "Ping 1 i runde $rundeB: trinn grunnlag (besøk)."),
    json_encode($st['runde'] ?? $st));
sjekk('mens runden pågår, ser besøkende de gamle dataene (samme meta.generert, samme .aktiv)', $metaFor !== null
    && (kall('/api/meta')['json']['generert'] ?? '') === $metaFor && aktiv_datamappe("$KOPI/data") === $AKTIV);

// ?tving=1, GET og HEAD
$r = besok(null, 'POST', '?tving=1&status=1&nokkel=x');
$st = vent_ferdig();
sjekk('POST /api/oppfrisk?tving=1&status=1: parametrene leses ikke (samme runde, intet statusinnhold)', ($st['runde']['id'] ?? '') === $rundeB
    && in_array($r['status'], [202, 204], true) && ($r['status'] === 204 ? $r['kropp'] === '' : $r['json'] === ['status' => 'trinn']), $r['kropp']);
$n0 = antall_ping();
$rg = besok(null, 'GET');
$rh = besok(null, 'HEAD');
sjekk('GET og HEAD: 405 med Allow: POST, og ingen arbeid', $rg['status'] === 405 && $rh['status'] === 405 && ($rg['hoder']['allow'] ?? '') === 'POST'
    && $rg['json'] === ['status' => 405] && $rh['kropp'] === '' && ($rg['hoder']['cache-control'] ?? '') === 'no-store');
usleep(300000);
sjekk('… (antall ping uendret)', antall_ping() === $n0 && (status()['kjorer'] ?? true) === false);

// Feil opphav
$n0 = antall_ping();
$avvist = [];
foreach ([['Origin: https://ondsinnet.example', 'Sec-Fetch-Site: cross-site'], ['Origin: https://ondsinnet.example'], ['Sec-Fetch-Site: cross-site'],
    ['Sec-Fetch-Site: same-site', "Origin: http://127.0.0.1:$PORT"], ['Origin: null'], ["Origin: http://127.0.0.1:" . ($PORT + 7)],
    ["Origin: http://127.0.0.1:$PORT/sti"]] as $h) {
    $r = besok($h);
    $avvist[] = $r['status'] === 403 && $r['json'] === ['status' => 403];
}
usleep(300000);
sjekk('feil Origin eller Sec-Fetch-Site (annet nettsted, «null», annen port): 403 og ingen arbeid', !in_array(false, $avvist, true) && antall_ping() === $n0,
    json_encode($avvist));

// besokendeAvstand
$konfig(['besokendeAvstand' => 30] + $besokCfg);
forrige_trinn_for(10);
$n0 = antall_ping();
$r = besok();
usleep(300000);
sjekk('besokendeAvstand 30 s, forrige trinn for 10 s siden: 204 og ingen arbeid', $r['status'] === 204 && antall_ping() === $n0, $r['status'] . ' ' . $r['kropp']);
forrige_trinn_for(40);
$r = besok();
$st = vent_ferdig();
sjekk('… forrige trinn for 40 s siden: 202 og ett trinn', $r['status'] === 202 && ($st['runde']['ping'] ?? 0) === $n0 + 1, json_encode($st['runde'] ?? null));
$r = besok();
usleep(300000);
sjekk('… rett etter et trinn: 204 igjen', $r['status'] === 204 && antall_ping() === $n0 + 1, (string) $r['status']);

// Mange samtidige besøk
forrige_trinn_for(100);
$n0 = antall_ping();
$fra = strlen(loggtekst());
$svar = besok_samtidig(20);
$st = vent_ferdig();
$koder = array_count_values(array_map(static fn($x) => $x['status'], $svar));
sjekk('20 samtidige besøk: ett svarer 202, resten 204, og det blir nøyaktig ett trinn', ($koder[202] ?? 0) === 1 && ($koder[204] ?? 0) === 19
    && ($st['runde']['ping'] ?? 0) === $n0 + 1 && substr_count(substr(loggtekst(), $fra), '(besøk).') === 1, json_encode($koder) . ' ping ' . ($st['runde']['ping'] ?? '?'));
$svar = besok_samtidig(20);
usleep(300000);
sjekk('… og 20 til rett etterpå gir bare 204 (besokendeAvstand)', array_count_values(array_map(static fn($x) => $x['status'], $svar)) === [204 => 20]
    && antall_ping() === $n0 + 1);

// Grense per adresse
$konfig(['besokendeIpAvstand' => 300] + $besokCfg);
$n0 = antall_ping();
$r1 = besok();
vent_ferdig();
$r2 = besok();
$r3 = besok(array_merge(egne_hoder(), ['X-Forwarded-For: 203.0.113.9']));
usleep(300000);
sjekk('grense per adresse (300 s): første besøk 202, neste fra samme adresse 429 med Retry-After, også med X-Forwarded-For',
    $r1['status'] === 202 && $r2['status'] === 429 && $r2['json'] === ['status' => 429] && ($r2['hoder']['retry-after'] ?? '') === '300'
    && $r3['status'] === 429 && antall_ping() === $n0 + 1, "{$r1['status']} {$r2['status']} {$r3['status']}");
$af = "$TMP/lagring/oppfrisk-adresser.json";
$innhold = (string) @file_get_contents($af);
$adr = json_decode($innhold, true) ?: [];
sjekk('… adressene lagres bare som avkortet HMAC (ingen IP-adresse), fila er 0600', is_file($af) && (fileperms($af) & 0777) === 0600
    && count($adr) === 1 && preg_match('/^[0-9a-f]{24}$/', (string) array_key_first($adr)) === 1 && !str_contains($innhold, '127.0.0.1'), $innhold);
file_put_contents($af, json_encode([array_key_first($adr) => time() - 301, 'abcdefabcdefabcdefabcdef' => time() - 5000]));
$r = besok();
vent_ferdig();
$adr = json_decode((string) file_get_contents($af), true) ?: [];
sjekk('… etter 300 s slipper adressen til igjen, og utgåtte oppføringer slettes', $r['status'] === 202 && count($adr) === 1
    && !isset($adr['abcdefabcdefabcdefabcdef']) && antall_ping() === $n0 + 2, json_encode($adr));

// Et besøkstrinn som blir drept utenfra (forbindelsen lukket på CGI) teller ikke som feilet trinn; stopper PHP selv, teller det.
$konfig($besokCfg);
/** Lar runde.json se ut som om forrige trinn ble drept for 100 s siden (pingPagar står), fra besøk eller ping, med eller uten pingFatal. */
function drept_trinn(bool $besok, bool $fatal): void
{
    global $A;
    $rj = json_decode((string) file_get_contents("$A/runde.json"), true);
    $rj['pingPagar'] = time() - 100;
    $rj['pingBesok'] = $besok;
    if ($fatal) {
        $rj['pingFatal'] = true;
    } else {
        unset($rj['pingFatal']);
    }
    file_put_contents("$A/runde.json", json_encode($rj));
}
$st0 = status()['runde'] ?? [];
drept_trinn(true, false);
$fra = strlen(loggtekst());
$r = besok();
$st = vent_ferdig();
$rj = json_decode((string) file_get_contents("$A/runde.json"), true);
sjekk('besøkstrinn drept utenfra: neste besøk fortsetter, telles i avbrutteBesok, ikke i feiledePing', $r['status'] === 202
    && ($st['runde']['feiledePing'] ?? -1) === ($st0['feiledePing'] ?? -2) && ($st['runde']['avbrutteBesok'] ?? 0) === ($st0['avbrutteBesok'] ?? 0) + 1
    && str_contains(substr(loggtekst(), $fra), 'avbrutt utenfra') && empty($rj['pingPagar']) && ($rj['pingBesok'] ?? null) === true && !isset($rj['pingFatal']),
    json_encode($st['runde'] ?? $st));
drept_trinn(true, true);
$r = besok();
$st = vent_ferdig();
sjekk('… besøkstrinn der PHP stoppet selv (pingFatal): telles i feiledePing som før', $r['status'] === 202
    && ($st['runde']['feiledePing'] ?? 0) === ($st0['feiledePing'] ?? 0) + 1 && ($st['runde']['avbrutteBesok'] ?? 0) === ($st0['avbrutteBesok'] ?? 0) + 1,
    json_encode($st['runde'] ?? $st));
drept_trinn(false, false);
$r = besok();
$st = vent_ferdig();
sjekk('… drept trinn fra pingen: telles i feiledePing som før', $r['status'] === 202
    && ($st['runde']['feiledePing'] ?? 0) === ($st0['feiledePing'] ?? 0) + 2 && ($st['runde']['avbrutteBesok'] ?? 0) === ($st0['avbrutteBesok'] ?? 0) + 1,
    json_encode($st['runde'] ?? $st));
// Adressen grensen gjelder (r_ip), kalt direkte.
$ut = shell_exec(escapeshellarg(PHP_BINARY) . ' -r ' . escapeshellarg('define("DATANAVIGATOR_API", 1); class ApiFeil extends Exception {} require ' . var_export("$NAV/api/roller.php", true) . ';
    foreach (["::ffff:1.2.3.4", "::ffff:5.6.7.8", "1.2.3.4", "2001:db8:0:1::1", "2001:db8:0:1::2", "2001:db8:0:2::1"] as $i) {
        $_SERVER["REMOTE_ADDR"] = $i; echo bin2hex(r_ip()), " "; }'));
sjekk('grense per adresse: IPv4 vist som IPv6 (::ffff:a.b.c.d) regnes som IPv4, ikke som felles /64; IPv6 per /64', trim((string) $ut)
    === '01020304 05060708 01020304 20010db800000001 20010db800000001 20010db800000002', (string) $ut);

// En hel runde bare med besøk
$konfig($besokCfg);
$n = 0;
$kodene = [];
do {
    $r = besok();
    $kodene[] = $r['status'];
    $st = vent_ferdig();
    $n++;
} while (($st['runde'] ?? null) !== null && $n < 300);
$logg = loggtekst();
preg_match_all('/Ping \d+ i runde ' . preg_quote($rundeB, '/') . ': trinn \w+( \(besøk\))?\./u', $logg, $m);
sjekk(sprintf('hele runden ble fullført bare med besøk (%d trinn i alt, alle merket «besøk»; %d besøk etter de over, alle 202)', count($m[0]), $n),
    ($st['lyktes'] ?? null) === true && ($st['sisteFullforteRunde']['id'] ?? '') === $rundeB && count($m[0]) > 3
    && count(array_filter($m[1])) === count($m[0]) && array_count_values($kodene) === [202 => $n],
    json_encode(array_count_values($kodene)) . ' ' . json_encode($st['sisteFullforteRunde'] ?? $st));
$NYAKTIV = aktiv_datamappe("$KOPI/data");
$avvik = sammenlign($NYAKTIV, "$TMP/fasit-samlet", $FILER);
sjekk('… med byte-like datafiler (data/.aktiv byttet til en ny versjon)', $NYAKTIV !== $AKTIV && !$avvik, implode(', ', $avvik));
sjekk('… og først nå ser besøkende de nye dataene (ny meta.generert)', (kall('/api/meta')['json']['generert'] ?? $metaFor) !== $metaFor);
sjekk('… og fila med grensen per adresse er slettet når runden er ferdig', !file_exists($af));

// Ferske data
$fra = strlen(loggtekst());
$r = besok();
usleep(300000);
sjekk('ferske data: 204 og ingen arbeid (ingen runde, ingenting i loggen)', $r['status'] === 204 && !file_exists($A) && strlen(loggtekst()) === $fra);

// Etter en feilet runde: besøk venter besokendeVentEtterFeil (standard 6 t), ikke bare ventEtterFeil (30 min)
$konfig(['besokende' => true, 'besokendeAvstand' => 0, 'besokendeIpAvstand' => 0] + $standard);
/** Statusfila som etter en feilet runde som sluttet for $sek sekunder siden (forrige vellykkede for 30 timer siden). */
function feilet_runde_for(int $sek): void
{
    global $TMP;
    $sf = "$TMP/lagring/oppdatering-status.json";
    $s = array_replace(json_decode((string) file_get_contents($sf), true), ['lyktes' => false, 'sisteVellykkede' => time() - 30 * 3600,
        'sisteSlutt' => time() - $sek, 'kjorer' => false]);
    file_put_contents($sf, json_encode($s));
}
feilet_runde_for(31 * 60);
$fra = strlen(loggtekst());
$r = besok();
usleep(300000);
sjekk('feilet runde for 31 min siden (ventEtterFeil 30 min er gått): besøk gir 204 og starter ingen ny runde', $r['status'] === 204 && !file_exists($A)
    && strlen(loggtekst()) === $fra, (string) $r['status']);
feilet_runde_for(5 * 3600);
$r = besok();
usleep(300000);
sjekk('… for 5 t siden: fortsatt 204', $r['status'] === 204 && !file_exists($A), (string) $r['status']);
feilet_runde_for(6 * 3600 + 60);
$r = besok();
$st = vent_ferdig();
sjekk('… for 6 t siden: besøket starter en ny runde (202)', $r['status'] === 202 && ($st['runde']['ping'] ?? 0) === 1
    && str_contains(substr(loggtekst(), $fra), 'startet av et besøk'), json_encode($st['runde'] ?? $st));
$konfig(['besokendeVentEtterFeil' => 1000] + ['besokende' => true, 'besokendeAvstand' => 0, 'besokendeIpAvstand' => 0] + $standard);
$rundeF = $st['runde']['id'] ?? '';
exec('rm -rf ' . escapeshellarg($A));
feilet_runde_for(35 * 60); // over både ventEtterFeil (30 min) og besokendeVentEtterFeil (1000 s)
$r = besok();
$st = vent_ferdig();
sjekk('… besokendeVentEtterFeil 1000 s, feilet for 35 min siden: 202 (ny runde)', $r['status'] === 202 && ($st['runde']['id'] ?? $rundeF) !== $rundeF, json_encode($st['runde'] ?? $st));
exec('rm -rf ' . escapeshellarg($A));

// Ingen lekkasje
$lekker = array_filter($BESOKSVAR, static fn($x) => !($x['kropp'] === '' || (is_array($x['json']) && array_keys($x['json']) === ['status']
    && (is_int($x['json']['status']) || $x['json']['status'] === 'trinn'))));
sjekk(sprintf('ingen statuslekkasje: alle %d svar er tomme eller bare {"status": …}', count($BESOKSVAR)), !$lekker,
    implode(' | ', array_map(static fn($x) => $x['kropp'], array_slice($lekker, 0, 3))));
sjekk('… og alle har Cache-Control: no-store', !array_filter($BESOKSVAR, static fn($x) => ($x['hoder']['cache-control'] ?? '') !== 'no-store'));

/* ---------- samlet modus ---------- */
echo "\nSamlet modus (uendret)\n";
mkdir($A, 0700);
file_put_contents("$A/runde.json", '{}');
$konfig(['nokkel' => $NOKKEL, 'minsteAvstand' => 21600]);
styr([]);
$r = kall('/api/oppdater?tving=1', ['X-Oppdater-Nokkel: ' . $NOKKEL]);
sjekk('modus samlet: 202 «startet» som før', $r['status'] === 202 && ($r['json']['status'] ?? '') === 'startet', $r['kropp']);
do {
    usleep(200000);
    $st = status();
} while ($st['kjorer'] ?? true);
sjekk('samlet henting mot den falske tjeneren lyktes, uten trinnvis-felt i status', ($st['lyktes'] ?? null) === true && !array_key_exists('runde', $st)
    && !sammenlign(aktiv_datamappe("$KOPI/data"), "$TMP/fasit-samlet", $FILER), json_encode($st));
sjekk('… og en halv trinnvis runde fra før er ryddet bort', !file_exists($A));
$konfig(['nokkel' => $NOKKEL, 'minsteAvstand' => 21600, 'besokende' => true, 'besokendeAvstand' => 0, 'besokendeIpAvstand' => 0]);
gamle_data();
$fra = strlen(loggtekst());
$r = besok();
usleep(300000);
$st = status();
sjekk('samlet modus med besokende => true: ignoreres (204, ingen arbeid), status sier det', $r['status'] === 204 && !file_exists($A)
    && strlen(loggtekst()) === $fra && ($st['besokende'] ?? '') === 'av (virker bare i trinnvis modus)', json_encode($st['besokende'] ?? null));

/* ---------- kutt ved tidPerKall + kallTidsavbrudd ---------- */
echo "\nNytt forsøk like før fristen\n";
// Treg tjener: første kall svarer 500 etter 2 s; det neste drypper ett tegn i sekundet i 40 s.
file_put_contents("$TMP/treg.php", '<?php $f = __DIR__ . "/treg-teller"; $n = (int) @file_get_contents($f); file_put_contents($f, (string) ($n + 1));'
    . ' if ($n === 0) { sleep(2); http_response_code(500); echo "{}"; return true; }'
    . ' header("Content-Type: application/json"); echo "["; flush(); for ($i = 0; $i < 40; $i++) { echo " "; flush(); sleep(1); } echo "[]]"; return true;');
$TPORT = $PORT + 2;
start_tjener('treg', [PHP_BINARY, '-S', "127.0.0.1:$TPORT", "$TMP/treg.php"], []);
// Fristen er 5 s og slutt 7 s; det andre forsøket starter etter 3,5 s med totaltid 8 s og måtte ellers ha vart til 11,5 s.
file_put_contents("$TMP/kutt.php", '<?php require ' . var_export(__DIR__ . '/bygg-data-lib.php', true) . '; $t = microtime(true);'
    . ' $svar = Navigatoren\Bygg\hent_mange([["url" => "https://platform.altinn.no/resourceregistry/api/v1/resource/resourcelist", "type" => "json",'
    . ' "raa" => true, "forsok" => 2, "tidsavbrudd" => 8, "totaltid" => 8]], ["frist" => $t + 5, "slutt" => $t + 7, "logg" => fn($x) => null,'
    . ' "logg_feil" => fn($x) => null], 4, null, $harde, $utsatt);'
    . ' echo json_encode(["sek" => round(microtime(true) - $t, 1), "harde" => $harde, "utsatt" => $utsatt]);');
exec('env NAVIGATOREN_TEST_ALTINN=http://127.0.0.1:' . $TPORT . ' ' . escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg("$TMP/kutt.php"), $u3);
$kutt = json_decode(implode('', $u3), true) ?: [];
sjekk('et nytt forsøk som startet før fristen, kuttes ved slutt (tidPerKall + kallTidsavbrudd)', ($kutt['sek'] ?? 99) <= 7.5
    && ($kutt['sek'] ?? 0) >= 6.5, implode('', $u3));
sjekk('… og står som utsatt til neste ping, ikke som feilet', ($kutt['utsatt'] ?? null) === [0] && ($kutt['harde'] ?? null) === [], implode('', $u3));
drep_tjener('treg');

/* ---------- måling ---------- */
if ($MAALING) {
    echo "\nMåling: standardinnstillinger (tidPerKall 40, kallTidsavbrudd 30) og 300 ms per kall\n";
    $konfig(['nokkel' => $NOKKEL, 'modus' => 'trinnvis']);
    styr(['forsinkelseMs' => 300]);
    $fra = strlen(loggtekst());
    $t0 = microtime(true);
    ping('?tving=1');
    [$nm, $st] = ping_til_ferdig();
    $tall = pingtall($fra);
    printf("        %d ping, %.0f s i alt; %s\n", $nm + 1, microtime(true) - $t0, oppsummer_ping($tall));
    foreach ($tall as $i => [$t, $s, $mb]) {
        printf("          ping %d: %-8s %5.1f s %4d MB\n", $i + 1, $t, $s, $mb);
    }
    sjekk('målerunden lyktes med byte-like data', ($st['lyktes'] ?? null) === true && !sammenlign(aktiv_datamappe("$KOPI/data"), "$TMP/fasit-samlet", $FILER));
    sjekk('ingen hente-ping over tidPerKall + kallTidsavbrudd (70 s)', max(array_map(static fn($x) => $x[1], $tall)) <= 70.5);
}

echo "\n$ok ok, $feil feil\n";
exit($feil ? 1 : 0);
