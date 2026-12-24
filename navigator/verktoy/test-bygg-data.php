<?php
/**
 * Tester datahentingen i PHP (bygg-data.php, bygg-data-lib.php, kartlayout.php, py-kompat.php) og oppdateringssiden
 * (api/oppdater.php). Trenger ikke nett og ikke Python.
 *
 *   php navigator/verktoy/test-bygg-data.php <rådatamappe> [altinn-data.js] [port]
 *
 * <rådatamappe> er en mappe med lagrede rådata (rules.json, resourceregistry_api_v1_resource_resourcelist, extra.json),
 * som --fra-mappe. altinn-data.js er standard den i roten av repoet. Port er standard 8865.
 *
 * 1. Enhetstester av Python-etterligningen (flyttall som repr, round, fma, math.dist, hash og settrekkefølge).
 * 2. Kommandolinjen: bygger fra rådataene til en midlertidig mappe og sammenligner alle filene byte for byte med de
 *    innsjekkede navigator/data/*.json (laget med Python-utgaven fra de samme rådataene). Eneste lovlige avvik er
 *    tidsstempelet meta.generert.
 * 3. Oppdateringssiden over HTTP: starter en egen utviklingsserver (php -S med 4 arbeidere) på en midlertidig kopi av
 *    navigator/ med testkonfig (testFraMappe = rådatamappa, så ingenting hentes fra nett), og sjekker feil nøkkel (403),
 *    riktig nøkkel (202 innen ett sekund), samtidig kall (200 «kjører allerede»), status, at dataene blir byte-like med
 *    fasit, at hurtigbufferen tømmes, minsteavstand (200 «ikke nødvendig ennå»), en feilet henting (gamle data
 *    beholdes) og sperringene.
 * Uten rådatamappe kjøres bare del 1. Avslutter med kode 0 når alt er grønt, ellers 1.
 */
declare(strict_types=1);

namespace Navigatoren\Bygg;

require_once __DIR__ . '/bygg-data-lib.php';

$NAV = dirname(__DIR__);
$RAA = $argv[1] ?? null;
$ALTINN = $argv[2] ?? dirname($NAV) . '/altinn-data.js';
$PORT = (int) ($argv[3] ?? 8865);
$FILER = ['meta', 'omrader', 'pakker', 'roller', 'tjenester', 'eiere', 'tilganger', 'tjenester-detaljer', 'fjernede', 'kart'];
$ok = 0;
$feil = 0;

function sjekk(string $navn, bool $vilkar, string $detalj = ''): void
{
    global $ok, $feil;
    if ($vilkar) {
        $ok++;
        echo "  ok    $navn\n";
    } else {
        $feil++;
        echo "  FEIL  $navn" . ($detalj !== '' ? " — $detalj" : '') . "\n";
    }
}

/** Sammenligner datafilene i to mapper byte for byte (meta uten generert). Gir lista over filer som avviker. */
function sammenlign(string $a, string $b, array $filer): array
{
    $avvik = [];
    foreach ($filer as $f) {
        $x = @file_get_contents("$a/$f.json");
        $y = @file_get_contents("$b/$f.json");
        if ($f === 'meta' && is_string($x) && is_string($y)) {
            $x = preg_replace('/"generert":"[^"]*"/', '"generert":""', $x, 1);
            $y = preg_replace('/"generert":"[^"]*"/', '"generert":""', $y, 1);
        }
        if (!is_string($x) || !is_string($y) || $x !== $y) {
            $avvik[] = "$f.json";
        }
    }
    return $avvik;
}

/* ---------- 1. enhetstester ---------- */
echo "Python-etterligning\n";
$repr = ['1380.0', '0.1', '-0.0', '1e+16', '1e-05', '123.4', '2.5e-07', '1e+22', '0.0001', '1.2345678901234568e+16', '1.5'];
$tall = [1380.0, 0.1, -0.0, 1e16, 1e-05, 123.4, 2.5e-07, 1e22, 0.0001, 12345678901234567.0, 1.5];
sjekk('flyttall skrives som Pythons repr', array_map(__NAMESPACE__ . '\pyfloat', $tall) === $repr,
    implode(' ', array_map(__NAMESPACE__ . '\pyfloat', $tall)));
sjekk('json: {} og [] holdes fra hverandre', json_skriv(json_les('{"a":{},"b":[],"c":[{}],"d":1.0,"e":"æ/\u2028\t"}'))
    === "{\"a\":{},\"b\":[],\"c\":[{}],\"d\":1.0,\"e\":\"æ/\u{2028}\\t\"}");
sjekk('round(): halvveis til partall', [pyround(0.5), pyround(1.5), pyround(2.5), pyround(-0.5), pyround(2.6)] === [0, 2, 2, 0, 3]);
sjekk('round(x, 1) fra eksakt desimalverdi', [pyround1(0.25), pyround1(0.35), pyround1(2.675), pyround1(1.05)] === [0.2, 0.3, 2.7, 1.1]);
// a*b+c med to avrundinger gir 0 her; fma gir den eksakte resten.
$a = 1.0 + 2.0 ** -27;
sjekk('fma med én avrunding', fma($a, $a, -(1.0 + 2.0 ** -26)) === 2.0 ** -54 && $a * $a - (1.0 + 2.0 ** -26) === 0.0);
sjekk('fma: kjente verdier fra kartberegningen', fma(-3.7750000000000057, 436.22499999999997, 0.0) === -1646.7493750000024);
sjekk('math.dist (vector_norm)', dist(929.6187499999999, 65.36250000000001, 928.8, 72.4375) === 7.122217110036711);
sjekk('hash(float) og hash(tuple) som CPython', [hash_float(0.1), hash_float(-2.5), hash_tuppel([hash_tuppel([hash_float(1.5), hash_float(2.0)]),
    hash_tuppel([hash_float(3.25), hash_float(-4.0)])])] === [230584300921369408, -1152921504606846978, -8244976127082936743]);
// Rekkefølgen Python 3.13 gir for et sett av kanter fra fem sekskanter (regnet ut med CPython).
$s = 23.7;
$R_ = $s / sqrt(3);
$ins = [];
foreach ([[100.0, 100.0], [123.7, 100.0], [111.85, 120.5], [135.55, 120.5], [147.4, 100.0]] as [$cx, $cy]) {
    $vs = [];
    for ($j = 0; $j < 6; $j++) {
        $v = 90 + 60 * $j;
        $vs[] = [r1($cx + $R_ * cos($v * (M_PI / 180.0))), r1($cy + $R_ * sin($v * (M_PI / 180.0)))];
    }
    for ($j = 0; $j < 6; $j++) {
        $ins[] = [$vs[$j], $vs[($j + 1) % 6]];
    }
}
$sett = new PySett();
$unik = [];
foreach ($ins as [$p, $q]) {
    $n = pkt($p) . pkt($q);
    $unik[$n] ??= count($unik);
    $sett->legg_til($n, hash_tuppel([hash_tuppel([hash_float($p[0]), hash_float($p[1])]), hash_tuppel([hash_float($q[0]), hash_float($q[1])])]));
}
sjekk('settrekkefølge som CPython 3.13', array_map(static fn($n) => $unik[$n], $sett->nokler())
    === [21, 12, 23, 18, 8, 2, 17, 10, 3, 14, 5, 11, 24, 26, 19, 29, 6, 7, 28, 20, 15, 25, 22, 27, 13, 0, 9, 4, 1, 16]);
sjekk('Unicode-mellomrom som str.isspace()', py_strip("\u{a0} a\u{202f}b \u{2028}") === "a\u{202f}b" && py_split("a\u{a0}b\tc") === ['a', 'b', 'c']);

if ($RAA === null || !is_dir($RAA)) {
    echo "\nIngen rådatamappe oppgitt: hopper over bygget og oppdateringssiden.\n";
    echo "Bruk: php navigator/verktoy/test-bygg-data.php <rådatamappe> [altinn-data.js] [port]\n";
    echo "\n$ok ok, $feil feil\n";
    exit($feil ? 1 : 0);
}

$TMP = sys_get_temp_dir() . '/navigator-test-bygg-' . bin2hex(random_bytes(4));
mkdir($TMP, 0700, true);
$server = null;
register_shutdown_function(static function () use (&$server, $TMP): void {
    if (is_resource($server)) {
        proc_terminate($server);
        proc_close($server);
    }
    exec('rm -rf ' . escapeshellarg($TMP));
});

/* ---------- 2. kommandolinjen ---------- */
echo "\nKommandolinjen (php bygg-data.php --fra-mappe …)\n";
$t = microtime(true);
exec(implode(' ', array_map('escapeshellarg', [PHP_BINARY, __DIR__ . '/bygg-data.php', '--fra-mappe', $RAA, '--altinn-data', $ALTINN,
    '--ut', "$TMP/ut"])) . ' 2>' . escapeshellarg("$TMP/cli.err"), $utdata, $kode);
$sek = microtime(true) - $t;
sjekk('kjører uten feil', $kode === 0, "kode $kode: " . @file_get_contents("$TMP/cli.err"));
sjekk('siste linje er «Skrev …: {antall}»', (bool) preg_match('#^Skrev .+/ut: \{"omrader": \d+, "pakker": \d+, "roller": \d+, "tilganger": \d+, "tjenester": \d+, "eiere": \d+, "enkelttilganger": \d+\}$#',
    (string) end($utdata)), (string) end($utdata));
$avvik = sammenlign("$TMP/ut", "$NAV/data", $FILER);
sjekk('alle ' . count($FILER) . ' datafiler er byte-like med navigator/data (unntatt meta.generert)', !$avvik, implode(', ', $avvik));
sjekk('ingen .tmp-filer igjen', !glob("$TMP/ut/*.tmp"));
printf("        (bygget tok %.1f s)\n", $sek);
sjekk('feil argument gir kode 2', (function (): bool {
    exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__DIR__ . '/bygg-data.php') . ' --fra-mappe x 2>/dev/null', $u, $k);
    return $k === 2;
})());
sjekk('manglende rådata gir kode 1', (function () use ($TMP): bool {
    exec(implode(' ', array_map('escapeshellarg', [PHP_BINARY, __DIR__ . '/bygg-data.php', '--fra-mappe', "$TMP/finnes-ikke",
        '--altinn-data', "$TMP/finnes-ikke.js", '--ut', "$TMP/ut2"])) . ' 2>/dev/null', $u, $k);
    return $k === 1 && !is_dir("$TMP/ut2");
})());

/* ---------- 3. oppdateringssiden ---------- */
echo "\nOppdateringssiden (/api/oppdater)\n";
$KOPI = "$TMP/nav";
exec('cp -a ' . escapeshellarg($NAV) . ' ' . escapeshellarg($KOPI));
exec('rm -rf ' . escapeshellarg("$KOPI/lagring") . ' ' . escapeshellarg("$KOPI/data/.cache"));
// Gamle data i kopien: meta med annet tidsstempel og ingen kartfil, så vi ser at alt skrives på nytt.
file_put_contents("$KOPI/data/meta.json", preg_replace('/"generert":"[^"]*"/', '"generert":"2000-01-01T00:00:00+00:00"',
    (string) file_get_contents("$NAV/data/meta.json"), 1));
unlink("$KOPI/data/kart.json");
mkdir("$KOPI/data/.cache", 0700);
file_put_contents("$KOPI/data/.cache/data-gammel.ser", 'x');
$NOKKEL = bin2hex(random_bytes(32));
$konfig = static function (array $oppdatering) use ($TMP): void {
    file_put_contents("$TMP/konfig.php.tmp", '<?php return ' . var_export([
        'lagring' => "$TMP/lagring",
        'epost' => ['metode' => 'logg'],
        'oppdatering' => $oppdatering,
    ], true) . ";\n");
    // Nytt endringstidspunkt og en kort pause, så OPcache i serveren (revalidate_freq = 2 s) leser fila på nytt.
    static $n = 0;
    touch("$TMP/konfig.php.tmp", time() + 10 * ++$n);
    rename("$TMP/konfig.php.tmp", "$TMP/konfig.php");
    if ($n > 1) {
        sleep(3);
    }
};
$standard = ['nokkel' => $NOKKEL, 'minsteAvstand' => 21600, 'ventEtterFeil' => 1800,
    'testFraMappe' => realpath($RAA), 'testAltinnData' => realpath($ALTINN)];
$konfig($standard);
$server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$PORT", '-t', $KOPI, "$KOPI/router.php"], [0 => ['file', '/dev/null', 'r'],
    1 => ['file', "$TMP/server.log", 'a'], 2 => ['file', "$TMP/server.log", 'a']], $ror, null,
    ['DATANAVIGATOR_KONFIG' => "$TMP/konfig.php", 'PHP_CLI_SERVER_WORKERS' => '4'] + getenv());
for ($i = 0; $i < 50 && @fsockopen('127.0.0.1', $PORT) === false; $i++) {
    usleep(100000);
}

function kall(string $sti, array $hoder = [], string $metode = 'GET'): array
{
    global $PORT;
    $ch = curl_init("http://127.0.0.1:$PORT$sti");
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 30, CURLOPT_HTTPHEADER => $hoder,
        CURLOPT_CUSTOMREQUEST => $metode, CURLOPT_NOBODY => $metode === 'HEAD', CURLOPT_PROXY => '']);
    $t = microtime(true);
    $kropp = (string) curl_exec($ch);
    $r = ['status' => (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE), 'kropp' => $kropp, 'json' => json_decode($kropp, true),
        'sek' => microtime(true) - $t, 'cache' => ''];
    curl_close($ch);
    return $r;
}

$ingen = ['feil' => 'Ingen tilgang.', 'status' => 403];
$r = kall('/api/oppdater');
sjekk('uten nøkkel: 403 uten detaljer', $r['status'] === 403 && $r['json'] === $ingen, $r['status'] . ' ' . $r['kropp']);
$r = kall('/api/oppdater?nokkel=' . str_repeat('0', 64));
sjekk('feil nøkkel i adressen: 403', $r['status'] === 403 && $r['json'] === $ingen);
$r = kall('/api/oppdater', ['X-Oppdater-Nokkel: feil']);
sjekk('feil nøkkel i hodet: 403', $r['status'] === 403 && $r['json'] === $ingen);
$r = kall('/api/oppdater?status=1&nokkel=feil');
sjekk('status med feil nøkkel: 403', $r['status'] === 403 && $r['json'] === $ingen);
$r = kall('/api/oppdater?nokkel=' . substr($NOKKEL, 0, 63));
sjekk('nesten riktig nøkkel: 403', $r['status'] === 403);
$r = kall('/api/oppdater?status=1&nokkel=' . $NOKKEL);
sjekk('status før første kjøring', $r['status'] === 200 && $r['json']['kjorer'] === false && $r['json']['sisteStart'] === null, $r['kropp']);

$r = kall('/api/oppdater?nokkel=' . $NOKKEL);
sjekk('riktig nøkkel: 202 «startet»', $r['status'] === 202 && ($r['json']['status'] ?? '') === 'startet', $r['status'] . ' ' . $r['kropp']);
sjekk('svaret kom innen ett sekund', $r['sek'] < 1.0, sprintf('%.2f s', $r['sek']));
printf("        (svartid %.1f ms)\n", $r["sek"] * 1000);
$r = kall('/api/oppdater', ['X-Oppdater-Nokkel: ' . $NOKKEL]);
sjekk('samtidig kall (nøkkel i hodet): 200 «kjører allerede»', $r['status'] === 200 && ($r['json']['status'] ?? '') === 'kjører allerede', $r['status'] . ' ' . $r['kropp']);
sjekk('… også det raskt', $r['sek'] < 1.0, sprintf('%.2f s', $r['sek']));
$r = kall('/api/oppdater?tving=1', ['Authorization: Bearer ' . $NOKKEL]);
sjekk('tving=1 under kjøring (Bearer): fortsatt «kjører allerede»', $r['status'] === 200 && ($r['json']['status'] ?? '') === 'kjører allerede', $r['kropp']);
$r = kall('/api/oppdater?status=1&nokkel=' . $NOKKEL);
sjekk('status under kjøring: kjorer = true', $r['status'] === 200 && $r['json']['kjorer'] === true, $r['kropp']);
sjekk('gamle data er urørt mens hentingen går', !is_file("$KOPI/data/kart.json")
    && str_contains((string) file_get_contents("$KOPI/data/meta.json"), '2000-01-01'));
$t0 = microtime(true);
do {
    usleep(500000);
    $st = kall('/api/oppdater?status=1&nokkel=' . $NOKKEL);
} while (($st['json']['kjorer'] ?? true) && microtime(true) - $t0 < 300);
sjekk('hentingen ble ferdig og lyktes', ($st['json']['kjorer'] ?? null) === false && ($st['json']['lyktes'] ?? null) === true, $st['kropp']);
sjekk('status har start, slutt, varighet og antall', isset($st['json']['sisteStart'], $st['json']['sisteSlutt'], $st['json']['varighetSek'],
    $st['json']['sisteVellykkede'], $st['json']['nesteTidligst']) && ($st['json']['antall']['tjenester'] ?? 0) > 0, $st['kropp']);
printf("        (hentingen i bakgrunnen tok %s s)\n", $st['json']['varighetSek'] ?? '?');
$avvik = sammenlign("$KOPI/data", "$NAV/data", $FILER);
sjekk('dataene etter oppdateringen er byte-like med fasit (unntatt meta.generert)', !$avvik, implode(', ', $avvik));
sjekk('meta.generert er nytt', !str_contains((string) file_get_contents("$KOPI/data/meta.json"), '2000-01-01'));
sjekk('ingen halvferdige mapper eller .tmp-filer i data/', !glob("$KOPI/data/.ny-*") && !glob("$KOPI/data/*.tmp"));
sjekk('hurtigbufferen (data/.cache) er tømt', !is_file("$KOPI/data/.cache/data-gammel.ser"));
$logg = (string) @file_get_contents("$TMP/lagring/logg/oppdatering.logg");
sjekk('loggen har start og slutt', str_contains($logg, 'Start (testmodus') && str_contains($logg, 'Slutt. Ferdig'), $logg);
$m = kall('/api/meta');
sjekk('API-et svarer med de nye dataene', $m['status'] === 200 && !str_contains($m['kropp'], '2000-01-01'), $m['status'] . ' ' . substr($m['kropp'], 0, 200));
$k = kall('/api/kart');
sjekk('/api/kart virker igjen', $k['status'] === 200 && $k['kropp'] === file_get_contents("$NAV/data/kart.json"));
$r = kall('/api/oppdater?nokkel=' . $NOKKEL);
sjekk('nytt kall rett etter: 200 «ikke nødvendig ennå»', $r['status'] === 200 && ($r['json']['status'] ?? '') === 'ikke nødvendig ennå', $r['kropp']);
$r = kall('/api/oppdater?nokkel=' . $NOKKEL, [], 'HEAD');
sjekk('HEAD starter aldri en henting', $r['status'] === 200);
$r = kall('/api/oppdater?nokkel=' . $NOKKEL, [], 'DELETE');
sjekk('DELETE: 405', $r['status'] === 405);

// En henting som feiler: de gamle dataene skal stå urørt.
$for = [];
foreach ($FILER as $f) {
    $for[$f] = md5_file("$KOPI/data/$f.json");
}
$konfig(['testFraMappe' => "$TMP/finnes-ikke"] + $standard);
$r = kall('/api/oppdater?tving=1&nokkel=' . $NOKKEL);
sjekk('tving=1: 202 «startet» selv om minsteavstanden ikke er gått', $r['status'] === 202, $r['kropp']);
$t0 = microtime(true);
do {
    usleep(300000);
    $st = kall('/api/oppdater?status=1&nokkel=' . $NOKKEL);
} while (($st['json']['kjorer'] ?? true) && microtime(true) - $t0 < 60);
sjekk('feilet henting vises i status uten detaljer', ($st['json']['lyktes'] ?? null) === false
    && ($st['json']['melding'] ?? '') === 'Hentingen feilet; se loggen.' && !str_contains($st['kropp'], $TMP), $st['kropp']);
$etter = [];
foreach ($FILER as $f) {
    $etter[$f] = md5_file("$KOPI/data/$f.json");
}
sjekk('de gamle dataene er urørt etter feilen', $for === $etter);
sjekk('ingen halvferdig mappe igjen etter feilen', !glob("$KOPI/data/.ny-*"));
sjekk('feilen står i loggen', str_contains((string) @file_get_contents("$TMP/lagring/logg/oppdatering.logg"), 'FEIL. Feilet: Finner ikke'));
$r = kall('/api/oppdater?nokkel=' . $NOKKEL);
sjekk('etter en feil ventes det (ventEtterFeil): «ikke nødvendig ennå»', ($r['json']['status'] ?? '') === 'ikke nødvendig ennå', $r['kropp']);

// Nøkkel i konfig som er for kort, eller ingen nøkkel: siden er stengt.
$konfig(['nokkel' => 'kort'] + $standard);
$r = kall('/api/oppdater?nokkel=kort');
sjekk('for kort nøkkel i konfig: 403', $r['status'] === 403 && $r['json'] === $ingen);
$konfig(['nokkel' => ''] + $standard);
$r = kall('/api/oppdater?nokkel=');
sjekk('ingen nøkkel i konfig: 403', $r['status'] === 403 && $r['json'] === $ingen);

// Sperrer
foreach (['/api/oppdater.php', '/verktoy/bygg-data.php', '/verktoy/bygg-data-lib.php', '/verktoy/py-kompat.php',
             '/data/.cache/', '/konfig/roller.php.eksempel', '/lagring/logg/oppdatering.logg'] as $sti) {
    $r = kall($sti . (str_contains($sti, 'oppdater') ? '?nokkel=' . $NOKKEL : ''));
    // /api/oppdater.php: 403 fra Apache (api/.htaccess); router.php sender den til index.php, som svarer 404.
    sjekk("$sti er sperret", $r['status'] === 403 || ($sti === '/api/oppdater.php' && $r['status'] === 404 && !str_contains($r['kropp'], 'startet')),
        (string) $r['status']);
}

echo "\n$ok ok, $feil feil\n";
exit($feil ? 1 : 0);
