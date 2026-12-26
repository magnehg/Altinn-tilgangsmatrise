<?php
/**
 * Navigatøren – test av trinnvis datahenting (oppdatering.modus = 'trinnvis', api/oppdater.php og verktoy/trinnvis.php).
 *
 * Bruk:
 *   php navigator/verktoy/test-trinnvis.php <rådatamappe> [altinn-data.js] [port] [--maaling]
 *
 * Rådatamappa er den samme som test-bygg-data.php bruker (rules.json, extra.json, tjenesteregisteret og
 * tilgangspakke-eksporten og rollene slik Altinn ga dem). Ingen kall går til Altinn: testen lager en falsk
 * Altinn-tjener (test-falsk-altinn.php) på port+1 som serverer rådataene på de samme stiene, og peker henteren dit med
 * miljøvariabelen NAVIGATOREN_TEST_ALTINN. Navigatøren (en kopi i en midlertidig mappe) kjører på port (standard 8880).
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
 *   - maksFall avviser nye data med stort fall
 *   - et nytt forsøk som starter like før fristen, kuttes ved tidPerKall + kallTidsavbrudd (hent_mange med 'slutt'),
 *     og HEAD forkaster ikke en gammel runde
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
$standard = ['nokkel' => $NOKKEL, 'modus' => 'trinnvis', 'tidPerKall' => 1, 'kallTidsavbrudd' => 5, 'maksFeiledePing' => 5];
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
sjekk('arbeidsmappa er 0700 og filene 0600', (fileperms($A) & 0777) === 0700 && array_reduce(glob("$A/*") ?: [], static fn($c, $f) => $c && (fileperms($f) & 0777) === 0600, true)
    && count(glob("$A/*") ?: []) > 3, sprintf('%o', fileperms($A) & 0777));
sjekk('mens runden pågår, er de gamle dataene urørt', !is_file("$KOPI/data/.aktiv"));
$sett_trinn = [];
$fremdrift_ok = true;
$n = 1;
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
sjekk('neste ping: «ikke nødvendig ennå» (minsteAvstand 20 timer i trinnvis modus)', $r['status'] === 200 && ($r['json']['status'] ?? '') === 'ikke nødvendig ennå'
    && ($st['minsteAvstandSek'] ?? 0) === 72000, $r['kropp']);
$r = kall('/api/oppdater', ['X-Oppdater-Nokkel: ' . $NOKKEL], 'HEAD');
sjekk('HEAD starter ingen runde', $r['status'] === 200 && !file_exists($A));
$r = kall('/api/oppdater', ['X-Oppdater-Nokkel: feil']);
sjekk('feil nøkkel: 403', $r['status'] === 403);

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
styr(['forsinkelseMs' => 2, 'feil' => ['/resource/resourcelist' => 2, '/policy/rules' => 25]]);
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
$avvik = sammenlign(aktiv_datamappe("$KOPI/data"), "$TMP/fasit-samlet", $FILER);
sjekk('… med byte-like data', !$avvik, implode(', ', $avvik));

$konfig(['maksFeiledePing' => 3] + $standard);
styr(['feil' => ['/resource/resourcelist' => 1000]]);
$AKTIV = aktiv_datamappe("$KOPI/data");
$fra = strlen(loggtekst());
[$r, $st] = ping('?tving=1');
$runde6 = $r['json']['runde'] ?? '';
[$n6, $st] = ping_til_ferdig(10);
sjekk('for mange ping med feil (maksFeiledePing 3): runden feiler', ($st['lyktes'] ?? null) === false && ($st['iOrden'] ?? null) === false
    && ($st['sisteFullforteRunde']['id'] ?? '') === $runde6 && ($st['sisteFullforteRunde']['lyktes'] ?? null) === false && $n6 + 1 <= 4
    && ($st['melding'] ?? '') === 'Hentingen feilet; se loggen.', "$n6 ping: " . json_encode($st));
sjekk('… de gamle dataene gjelder, arbeidsmappa er ryddet, og feilen står i loggen', aktiv_datamappe("$KOPI/data") === $AKTIV && !file_exists($A)
    && str_contains(substr(loggtekst(), $fra), 'FEIL. Runde ' . $runde6 . ' feilet: 3 ping med feil'));
$r = kall('/api/oppdater', ['X-Oppdater-Nokkel: ' . $NOKKEL]);
sjekk('etter en feilet runde ventes det (ventEtterFeil)', ($r['json']['status'] ?? '') === 'ikke nødvendig ennå', $r['kropp']);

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

/* ---------- samlet modus ---------- */
echo "\nSamlet modus (uendret)\n";
mkdir($A, 0700);
file_put_contents("$A/runde.json", '{}');
$konfig(['nokkel' => $NOKKEL]);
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
