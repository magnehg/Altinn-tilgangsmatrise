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
 * 1. Enhetstester av Python-etterligningen (flyttall som repr, round, fma, math.dist, hash og settrekkefølge, JSON med
 *    {"0": …} og store heltall, html.unescape, str.lower med sluttsigma, datoer) og av skrivingen (publiser: versjonert
 *    med pekerfil, og tilbakerulling når en fil ikke kan flyttes), lås og avvisning ved stort fall.
 * 2. Kommandolinjen: bygger fra rådataene til en midlertidig mappe og sammenligner alle filene byte for byte med de
 *    innsjekkede navigator/data/*.json (laget med Python-utgaven fra de samme rådataene; kart.json er bygget på nytt med
 *    PHP-utgaven etter at kartlayout.php fikk med tjenestene pakkene lister uten regel, se pakkekoblinger()). Eneste
 *    lovlige avvik er tidsstempelet meta.generert.
 * 3. Oppdateringssiden over HTTP: starter en egen utviklingsserver (php -S med 4 arbeidere) på en midlertidig kopi av
 *    navigator/ med testkonfig (testFraMappe = rådatamappa, så ingenting hentes fra nett), og sjekker feil nøkkel (403),
 *    riktig nøkkel (202 innen ett sekund), samtidig kall (200 «kjører allerede»), status, at dataene blir byte-like med
 *    fasit, at hurtigbufferen tømmes, minsteavstand (200 «ikke nødvendig ennå»), en feilet henting (gamle data
 *    beholdes) og sperringene.
 * Uten rådatamappe kjøres bare del 1. Avslutter med kode 0 når alt er grønt, ellers 1.
 */
declare(strict_types=1);

namespace Navigatoren\Bygg;

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

require_once __DIR__ . '/bygg-data-lib.php';

$NAV = dirname(__DIR__);
$RAA = $argv[1] ?? null;
$ALTINN = $argv[2] ?? dirname($NAV) . '/altinn-data.js';
$ALTINN = realpath($ALTINN) ?: $ALTINN;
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
$j = '{"m":{"0":{"optional":true},"1":{}},"l":[{"0":"a"}],"n":12345678901234567890,"o":-98765432109876543210,'
    . '"p":9223372036854775807,"q":"12345678901234567890","r":1.5e300}';
sjekk('json: {"0": …} forblir objekt, store heltall forblir eksakte', json_skriv(json_les($j)) === str_replace('1.5e300', '1.5e+300', $j),
    json_skriv(json_les($j)));
sjekk('flat_nb beholder {"0": …} som objekt', json_skriv(flat_nb(json_les('{"0":"a","2":"","b":{"0":"x","1":" "}}'))) === '{"0":"a","b":{"0":"x"}}');
sjekk('html.unescape som Python', py_html_unescape('&#150; &#x80; &copy og &amp &#0; &notit; &amp;lt; &#xD800; &#99999999; &zzz;')
    === "\u{2013} \u{20ac} \u{a9} og & \u{fffd} \u{ac}it; &lt; \u{fffd} \u{fffd} &zzz;");
sjekk('str.lower med gresk sluttsigma (også uten PHP 8.3)', lower_med_sluttsigma('ΑΣ ΟΔΟΣ. ΣΑ Σ') === 'ας οδος. σα σ'
    && py_lower('ΑΣ Ελλάς') === 'ας ελλάς');
sjekk('norsk_dato: måned 00 gir desember (som indeks -1 i Python)', norsk_dato('2025-00-10T00:00:00') === '10. desember 2025');
sjekk('norsk_dato: måned 13 stopper bygget (som IndexError i Python)', (static function (): bool {
    try {
        norsk_dato('2025-13-01');
        return false;
    } catch (ByggFeil) {
        return true;
    }
})());

echo "\nSkriving, lås og kontroller\n";
$P = sys_get_temp_dir() . '/navigator-test-publiser-' . bin2hex(random_bytes(4));
mkdir($P, 0700);
$data = ['meta' => ['generert' => 'ny'], 'a' => [1], 'b' => [2]];
file_put_contents("$P/meta.json", '"gammel"');
file_put_contents("$P/a.json", '"gammel a"');
mkdir("$P/b.json"); // en mappe der b.json skal: rename feiler
$f = '';
try {
    publiser($data, $P, false);
} catch (ByggFeil $e) {
    $f = $e->getMessage();
}
sjekk('publiser: feiler en fil, legges de gamle tilbake', str_contains($f, 'lagt tilbake') && file_get_contents("$P/a.json") === '"gammel a"'
    && file_get_contents("$P/meta.json") === '"gammel"' && !glob("$P/.ny-*"), $f);
rmdir("$P/b.json");
$m = publiser($data, $P, false);
sjekk('publiser: vanlige filer, meta skrevet', $m === $P && file_get_contents("$P/meta.json") === '{"generert":"ny"}' && file_get_contents("$P/b.json") === '[2]');
$v1 = publiser(['meta' => ['generert' => 'v1']] + $data, $P, true);
sjekk('publiser versjonert: pekerfila .aktiv peker på ny versjonsmappe', aktiv_datamappe($P) === $v1 && str_starts_with(basename($v1), '.v-')
    && file_get_contents("$v1/meta.json") === '{"generert":"v1"}' && file_get_contents("$P/meta.json") === '{"generert":"ny"}');
usleep(1100000);
$v2 = publiser(['meta' => ['generert' => 'v2']] + $data, $P, false); // .aktiv finnes: versjonert også uten flagget
usleep(1100000);
$v3 = publiser(['meta' => ['generert' => 'v3']] + $data, $P, true);
sjekk('publiser versjonert: gjeldende og forrige beholdes, eldre slettes', aktiv_datamappe($P) === $v3 && is_dir($v2) && !is_dir($v1)
    && !glob("$P/.ny-*") && !glob("$P/.aktiv.*"), implode(' ', array_map('basename', glob("$P/.*") ?: [])));
file_put_contents("$v3/meta.json", '{"antall":{"tjenester":3000,"tilganger":6836,"pakker":5}}');
$f = '';
try {
    sjekk_mot_forrige(['tjenester' => 1986, 'tilganger' => 6836, 'pakker' => 1], $P, 0.3);
} catch (ByggFeil $e) {
    $f = $e->getMessage();
}
sjekk('stort fall i antall tjenester avviser bygget (små tall sjekkes ikke)', str_contains($f, 'tjenester 3000 → 1986') && !str_contains($f, 'pakker'), $f);
$h = '';
try {
    krev_alle([['https://x/policy/rules', 'HTTP Error 503']], 'policy-regler');
} catch (ByggFeil $e) {
    $h = $e->getMessage();
}
sjekk('kall som feilet for godt stopper bygget', str_contains($h, '1 kall for policy-regler feilet'), $h);
exec('rm -rf ' . escapeshellarg($P));

echo "\nKartdata: pakke–tjeneste-koblingene\n";
$kob = pakkekoblinger(['t1' => ['pakke:a' => ['read']], 't2' => ['rolle:R' => ['read']]],
    [['id' => 'a', 'tjenester' => ['t1', 't2', 't3']], ['id' => 'b', 'tjenester' => ['t4']], ['id' => 'c']],
    ['t1' => [], 't2' => [], 't4' => []]);
sjekk('pakkekoblinger: en tjeneste pakken lister uten regel, får koblingen uten handlinger; regler og andre subjekter er urørt',
    $kob === ['t1' => ['pakke:a' => ['read']], 't2' => ['rolle:R' => ['read'], 'pakke:a' => []], 't4' => ['pakke:b' => []]], json_encode($kob));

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
// kartdataene: hver pakke har de samme tjenestene som pakke-API-et lister (pakker.json), også dem uten regel («Uten regel»)
$kd = json_les((string) file_get_contents("$TMP/ut/kart.json"));
$pkj = array_column(json_les((string) file_get_contents("$TMP/ut/pakker.json")), null, 'id');
$tjj = json_les((string) file_get_contents("$TMP/ut/tjenester.json"));
$ulike = [];
$utenRegel = 0;
$ur = array_search(['Uten regel', 0], $kd['acts'], true);
foreach ($kd['p'] as $pi => $p) {
    $id = $kd['id']['p'][$pi];
    $har = array_map(static fn($si) => (string) $kd['id']['s'][$si], kart_dec_set($p[4]));
    $liste = array_values(array_filter(array_map('strval', $pkj[$id]['tjenester'] ?? []), static fn($t) => array_key_exists($t, $tjj)));
    sort($har);
    sort($liste);
    if ($har !== $liste) {
        $ulike[] = $id;
    }
    $utenRegel += count(array_keys(kart_dec($p[5]), $ur, true));
}
sjekk('kart.json: alle 174 pakker har de samme tjenestene som i pakker.json', count($kd['p']) === 174 && !$ulike, implode(', ', array_slice($ulike, 0, 5)));
sjekk('kart.json: ingen koblinger «Uten regel» (listet i pakken, ingen regel), og ikke lenger noe eget felt pl', $ur === false && !array_key_exists('pl', $kd),
    "$utenRegel");
$si = array_search('app_krt_krt-1178a-1', $kd['id']['s'], true);
$tema = $kd['th'][kart_dec($kd['s']['t'])[$si]][0] ?? '';
sjekk('kart.json: KRT-1178 har tema Forhold ved virksomheten fra pakken (ikke fra tekst)', $tema === 'Forhold ved virksomheten'
    && kart_dec($kd['s']['ty'])[$si] % 3 === 0, $tema);
sjekk('kart.json: 1 406 tjenester har pakke (temakilde pakke)', $kd['tema']['pakke'] === 1406, json_encode($kd['tema']));
printf("        (bygget tok %.1f s)\n", $sek);
sjekk('feil argument gir kode 2', (function (): bool {
    exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__DIR__ . '/bygg-data.php') . ' --fra-mappe x 2>/dev/null', $u, $k);
    return $k === 2;
})());
sjekk('manglende rådata gir kode 1, og ingenting skrives', (function () use ($TMP): bool {
    exec(implode(' ', array_map('escapeshellarg', [PHP_BINARY, __DIR__ . '/bygg-data.php', '--fra-mappe', "$TMP/finnes-ikke",
        '--altinn-data', "$TMP/finnes-ikke.js", '--ut', "$TMP/ut2"])) . ' 2>/dev/null', $u, $k);
    return $k === 1 && !glob("$TMP/ut2/*");
})());
$kjor = static function (array $args, ?string $cwd = null) use ($TMP): array {
    $p = proc_open(array_merge([PHP_BINARY, __DIR__ . '/bygg-data.php'], $args), [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $ror, $cwd ?? $TMP);
    $ut = stream_get_contents($ror[1]);
    $err = stream_get_contents($ror[2]);
    return [proc_close($p), $ut, $err];
};
[$k, , $e] = $kjor(['--fra-mappe', '0', '--altinn-data', $ALTINN, '--ut', "$TMP/ut3"]);
sjekk('--fra-mappe 0 er mappa «0» (ikke henting fra nett)', $k === 1 && str_contains($e, 'Finner ikke 0/rules.json'), "kode $k: $e");
[$k, , $e] = $kjor(['--ut', '-x']);
sjekk('verdi som ser ut som et flagg gir kode 2', $k === 2 && str_contains($e, 'expected one argument'), "kode $k: $e");
mkdir("$TMP/korrupt");
file_put_contents("$TMP/korrupt/rules.json", '{"a":');
[$k, , $e] = $kjor(['--fra-mappe', "$TMP/korrupt", '--altinn-data', $ALTINN, '--ut', "$TMP/ut4"]);
sjekk('uventet feil (korrupt JSON) gir kode 1 og én linje, ikke 255', $k === 1 && str_starts_with($e, 'Feil: JsonException') && substr_count(trim($e), "\n") === 0, "kode $k: $e");
$las = fopen("$TMP/ut", 'r');
flock($las, LOCK_EX);
[$k, , $e] = $kjor(['--fra-mappe', $RAA, '--altinn-data', $ALTINN, '--ut', "$TMP/ut"]);
sjekk('to kjøringer mot samme mappe samtidig: den andre stopper', $k === 1 && str_contains($e, 'En annen kjøring'), "kode $k: $e");
flock($las, LOCK_UN);
fclose($las);
exec(escapeshellarg(PHP_BINARY) . ' -d memory_limit=128M -d disable_functions=ini_set ' . implode(' ', array_map('escapeshellarg', [__DIR__ . '/bygg-data.php',
    '--fra-mappe', $RAA, '--altinn-data', $ALTINN, '--ut', "$TMP/ut6"])) . ' 2>&1', $u6, $k6);
sjekk('for lav memory_limit som ikke kan økes: kode 1 med klar melding', $k6 === 1 && str_contains(implode("\n", $u6), 'memory_limit er 128M'), "kode $k6: " . implode("\n", $u6));

// Webhotell (bl.a. one.com) med serialize_precision = 100: bygget setter -1 selv og gir de samme filene.
exec(escapeshellarg(PHP_BINARY) . ' -d serialize_precision=100 ' . implode(' ', array_map('escapeshellarg', [__DIR__ . '/bygg-data.php',
    '--fra-mappe', $RAA, '--altinn-data', $ALTINN, '--ut', "$TMP/ut7"])) . ' 2>&1', $u7, $k7);
$avvik7 = $k7 === 0 ? sammenlign("$TMP/ut7", "$NAV/data", $FILER) : ['kode ' . $k7];
sjekk('serialize_precision = 100 (som one.com): bygget setter -1 selv, og filene er byte-like', !$avvik7, implode(', ', $avvik7) . ' ' . implode("\n", $u7));
exec(escapeshellarg(PHP_BINARY) . ' -d serialize_precision=100 -d disable_functions=ini_set ' . implode(' ', array_map('escapeshellarg', [__DIR__ . '/bygg-data.php',
    '--fra-mappe', $RAA, '--altinn-data', $ALTINN, '--ut', "$TMP/ut8"])) . ' 2>&1', $u8, $k8);
sjekk('serialize_precision = 100 som ikke kan endres: kode 1 med klar melding', $k8 === 1 && str_contains(implode("\n", $u8), 'serialize_precision'), "kode $k8: " . implode("\n", $u8));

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
sjekk('status før første kjøring: iOrden = false (ingen vellykket henting ennå)', ($r['json']['iOrden'] ?? null) === false, $r['kropp']);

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
sjekk('gamle data er urørt mens hentingen går', !is_file("$KOPI/data/kart.json") && aktiv_datamappe("$KOPI/data") === "$KOPI/data"
    && str_contains((string) file_get_contents("$KOPI/data/meta.json"), '2000-01-01'));
[$k, , $e] = $kjor(['--fra-mappe', $RAA, '--altinn-data', $ALTINN, '--ut', "$KOPI/data"]);
sjekk('kommandolinjen mot data/ mens oppdateringen går: stopper (samme lås)', $k === 1 && str_contains($e, 'En annen kjøring'), "kode $k: $e");
$t0 = microtime(true);
do {
    usleep(500000);
    $st = kall('/api/oppdater?status=1&nokkel=' . $NOKKEL);
} while (($st['json']['kjorer'] ?? true) && microtime(true) - $t0 < 300);
sjekk('hentingen ble ferdig og lyktes', ($st['json']['kjorer'] ?? null) === false && ($st['json']['lyktes'] ?? null) === true, $st['kropp']);
sjekk('… og status sier iOrden = true', ($st['json']['iOrden'] ?? null) === true, $st['kropp']);
sjekk('status har start, slutt, varighet og antall', isset($st['json']['sisteStart'], $st['json']['sisteSlutt'], $st['json']['varighetSek'],
    $st['json']['sisteVellykkede'], $st['json']['nesteTidligst']) && ($st['json']['antall']['tjenester'] ?? 0) > 0, $st['kropp']);
printf("        (hentingen i bakgrunnen tok %s s)\n", $st['json']['varighetSek'] ?? '?');
$AKTIV = aktiv_datamappe("$KOPI/data");
sjekk('pekerfila data/.aktiv peker på en ny versjonsmappe', str_starts_with(basename($AKTIV), '.v-'), $AKTIV);
$avvik = sammenlign($AKTIV, "$NAV/data", $FILER);
sjekk('dataene etter oppdateringen er byte-like med fasit (unntatt meta.generert)', !$avvik, implode(', ', $avvik));
sjekk('meta.generert er nytt', !str_contains((string) file_get_contents("$AKTIV/meta.json"), '2000-01-01'));
sjekk('ingen halvferdige mapper eller .tmp-filer i data/', !glob("$KOPI/data/.ny-*") && !glob("$KOPI/data/*.tmp") && !glob("$KOPI/data/.aktiv.*"));
sjekk('versjonsmappa har nøyaktig datafilene', sortert(array_map('basename', glob("$AKTIV/*"))) === sortert(array_map(static fn($f) => "$f.json", [...$FILER, 'endringer', 'sprak-nn', 'sprak-en'])));
sjekk('hurtigbufferen (data/.cache) er tømt', !is_file("$KOPI/data/.cache/data-gammel.ser"));
$logg = (string) @file_get_contents("$TMP/lagring/logg/oppdatering.logg");
sjekk('loggen har start og slutt', str_contains($logg, 'Start: full henting (testmodus') && str_contains($logg, 'Slutt. Ferdig'), $logg);
$m = kall('/api/meta');
sjekk('API-et svarer med de nye dataene', $m['status'] === 200 && !str_contains($m['kropp'], '2000-01-01'), $m['status'] . ' ' . substr($m['kropp'], 0, 200));
$k = kall('/api/kart');
sjekk('/api/kart virker igjen', $k['status'] === 200 && $k['kropp'] === file_get_contents("$NAV/data/kart.json"));
$k = kall('/api/tjeneste/' . rawurlencode((string) array_key_first(json_decode((string) file_get_contents("$NAV/data/tjenester-detaljer.json"), true))));
sjekk('/api/tjeneste leser detaljene fra den nye versjonen', $k['status'] === 200, (string) $k['status']);
$r = kall('/api/oppdater?nokkel=' . $NOKKEL);
sjekk('nytt kall rett etter: 200 «ikke nødvendig ennå»', $r['status'] === 200 && ($r['json']['status'] ?? '') === 'ikke nødvendig ennå', $r['kropp']);
$r = kall('/api/oppdater?nokkel=' . $NOKKEL, [], 'HEAD');
sjekk('HEAD starter aldri en henting', $r['status'] === 200);
$r = kall('/api/oppdater?nokkel=' . $NOKKEL, [], 'DELETE');
sjekk('DELETE: 405', $r['status'] === 405);

// Hentekall som feiler for godt (nektet tilkobling) og et legitimt «finnes ikke» (404) skilles.
$harde = null;
$sv = hent_mange([['url' => "http://127.0.0.1:$PORT/finnes-ikke.json", 'type' => 'json', 'forsok' => 2, 'tidsavbrudd' => 5],
    ['url' => 'http://127.0.0.1:1/', 'type' => 'json', 'forsok' => 2, 'tidsavbrudd' => 5]],
    ['logg_feil' => static function (string $t): void {
    }], SAMTIDIGE, null, $harde);
sjekk('henting: 404 gir null uten feil, nektet tilkobling gir feil etter nye forsøk', $sv === [null, null] && count($harde) === 1
    && $harde[0][0] === 'http://127.0.0.1:1/', json_encode($harde));

// En henting som feiler: de gamle dataene skal stå urørt.
$for = [];
foreach ($FILER as $f) {
    $for[$f] = md5_file("$AKTIV/$f.json");
}
$konfig(['testFraMappe' => "$TMP/finnes-ikke", 'varsleTil' => 'drift@example.no'] + $standard);
$varsler = static fn(): int => substr_count((string) @file_get_contents("$TMP/lagring/epost.logg"), 'Til: drift@example.no');
$r = kall('/api/oppdater?tving=1&nokkel=' . $NOKKEL);
sjekk('tving=1: 202 «startet» selv om minsteavstanden ikke er gått', $r['status'] === 202, $r['kropp']);
$t0 = microtime(true);
do {
    usleep(300000);
    $st = kall('/api/oppdater?status=1&nokkel=' . $NOKKEL);
} while (($st['json']['kjorer'] ?? true) && microtime(true) - $t0 < 60);
sjekk('feilet henting vises i status uten detaljer, med iOrden = false', ($st['json']['lyktes'] ?? null) === false && ($st['json']['iOrden'] ?? null) === false
    && ($st['json']['melding'] ?? '') === 'Hentingen feilet; se loggen.' && !str_contains($st['kropp'], $TMP), $st['kropp']);
$etter = [];
foreach ($FILER as $f) {
    $etter[$f] = md5_file("$AKTIV/$f.json");
}
sjekk('de gamle dataene er urørt etter feilen', $for === $etter && aktiv_datamappe("$KOPI/data") === $AKTIV);
sjekk('ingen halvferdig mappe igjen etter feilen', !glob("$KOPI/data/.ny-*"));
sjekk('feilen står i loggen', str_contains((string) @file_get_contents("$TMP/lagring/logg/oppdatering.logg"), 'FEIL. Feilet: Finner ikke'));
for ($i = 0; $i < 20 && $varsler() === 0; $i++) {
    usleep(200000);
}
sjekk('feilet henting med varsleTil: én e-post til den som drifter, med årsaken', $varsler() === 1 && str_contains((string) file_get_contents("$TMP/lagring/epost.logg"), 'Finner ikke'));
sjekk('… og Om-siden får vite at serveren varsler', (kall('/api/innlegg')['json']['varslerDrift'] ?? null) === true);
$r = kall('/api/oppdater?nokkel=' . $NOKKEL);
sjekk('etter en feil ventes det (ventEtterFeil): «ikke nødvendig ennå»', ($r['json']['status'] ?? '') === 'ikke nødvendig ennå', $r['kropp']);

// Nye data med mye lavere tall enn de gjeldende avvises (her: gjeldende meta later som om det fantes flere tilganger).
$konfig(['varsleTil' => 'drift@example.no'] + $standard);
$gml = (string) file_get_contents("$AKTIV/meta.json");
file_put_contents("$AKTIV/meta.json", preg_replace('/"tilganger":\d+/', '"tilganger":20000', $gml, 1));
$r = kall('/api/oppdater?tving=1&nokkel=' . $NOKKEL);
$t0 = microtime(true);
do {
    usleep(300000);
    $st = kall('/api/oppdater?status=1&nokkel=' . $NOKKEL);
} while (($st['json']['kjorer'] ?? true) && microtime(true) - $t0 < 120);
sjekk('stort fall mot gjeldende data: avvist, pekeren står', $r['status'] === 202 && ($st['json']['lyktes'] ?? null) === false
    && aktiv_datamappe("$KOPI/data") === $AKTIV
    && str_contains((string) @file_get_contents("$TMP/lagring/logg/oppdatering.logg"), 'Nye data avvist: mer enn 30 % nedgang (tilganger 20000 → '), $st['kropp']);
file_put_contents("$AKTIV/meta.json", $gml);
usleep(500000);
sjekk('ny feil før en henting har lyktes: ingen ny e-post', $varsler() === 1);

// En kjøring som ble drept uten å skrive sluttstatus (kjorer = true, men ingen holder låsen).
$sf = "$TMP/lagring/oppdatering-status.json";
file_put_contents($sf, json_encode(['kjorer' => true, 'sisteStart' => time() - 7200] + (array) json_decode((string) file_get_contents($sf), true)));
$st = kall('/api/oppdater?status=1&nokkel=' . $NOKKEL);
sjekk('drept kjøring: status viser feilet, ikke «kjører»', ($st['json']['kjorer'] ?? null) === false && ($st['json']['henger'] ?? null) === false
    && ($st['json']['lyktes'] ?? null) === false && str_contains((string) ($st['json']['melding'] ?? ''), 'stoppet uten å bli ferdig'), $st['kropp']);

// Overvåkingen (iOrden): siste vellykkede henting er eldre enn maksAlder, eller en kjøring henger, selv om «lyktes» er true.
$gammel = (array) json_decode((string) file_get_contents($sf), true);
file_put_contents($sf, json_encode(array_replace($gammel, ['kjorer' => false, 'lyktes' => true, 'sisteStart' => time() - 3 * 86400,
    'sisteSlutt' => time() - 3 * 86400, 'sisteVellykkede' => time() - 3 * 86400])));
$st = kall('/api/oppdater?status=1&nokkel=' . $NOKKEL);
sjekk('siste vellykkede henting er 3 døgn gammel: lyktes = true, men iOrden = false', ($st['json']['lyktes'] ?? null) === true && ($st['json']['iOrden'] ?? null) === false, $st['kropp']);
$konfig(['minsteAvstand' => null] + $standard);
foreach ([['3 døgn gammel, med vellykkede endringssjekker siden', 3 * 86400, false], ['ett døgn gammel', 86400, true], ['ukjent (status fra en eldre utgave)', null, true]] as [$navn, $alder, $orden]) {
    file_put_contents($sf, json_encode(array_replace($gammel, ['kjorer' => false, 'lyktes' => true, 'sisteVellykkede' => time(), 'sisteFulle' => $alder === null ? null : time() - $alder])));
    $st = kall('/api/oppdater?status=1&nokkel=' . $NOKKEL);
    sjekk("tidsplanen, siste fulle henting $navn: iOrden = " . json_encode($orden), ($st['json']['iOrden'] ?? null) === $orden, $st['kropp']);
}
$konfig($standard);
file_put_contents($sf, json_encode(array_replace($gammel, ['kjorer' => true, 'lyktes' => true, 'sisteStart' => time() - 7200, 'sisteVellykkede' => time() - 7200])));
$laas = fopen("$TMP/lagring/oppdatering.laas", 'c');
flock($laas, LOCK_EX);
$st = kall('/api/oppdater?status=1&nokkel=' . $NOKKEL);
flock($laas, LOCK_UN);
fclose($laas);
sjekk('en kjøring som henger (låsen holdes i 2 timer): henger = true og iOrden = false, selv om lyktes = true', ($st['json']['henger'] ?? null) === true
    && ($st['json']['lyktes'] ?? null) === true && ($st['json']['iOrden'] ?? null) === false, $st['kropp']);
file_put_contents($sf, json_encode($gammel));

// Kommandolinjen med --versjonert --maks-fall (anbefalt på en server med git-utsjekk): ny versjonsmappe og .aktiv, og
// filene som ligger rett i mappa (de fra git), røres ikke, så git pull ikke stopper på dem.
$CLI = "$TMP/cli-versjonert";
mkdir($CLI);
foreach ($FILER as $f) {
    copy("$NAV/data/$f.json", "$CLI/$f.json");
}
$forCli = md5_file("$CLI/meta.json");
[$k, , $e] = $kjor(['--fra-mappe', $RAA, '--altinn-data', $ALTINN, '--ut', $CLI, '--versjonert', '--maks-fall', '0.3']);
sjekk('bygg-data.php --versjonert --maks-fall 0.3: ny versjonsmappe og .aktiv, filene fra git er urørt', $k === 0 && str_starts_with(basename(aktiv_datamappe($CLI)), '.v-')
    && md5_file("$CLI/meta.json") === $forCli, "kode $k: $e");
file_put_contents(aktiv_datamappe($CLI) . '/meta.json', preg_replace('/"tilganger":\d+/', '"tilganger":20000', (string) file_get_contents(aktiv_datamappe($CLI) . '/meta.json'), 1));
$aktivCli = aktiv_datamappe($CLI);
[$k, , $e] = $kjor(['--fra-mappe', $RAA, '--altinn-data', $ALTINN, '--ut', $CLI, '--versjonert', '--maks-fall', '0.3']);
sjekk('… og --maks-fall avviser et bygg med stort fall mot de gjeldende dataene (kode 1), pekeren står', $k === 1 && str_contains($e, 'Nye data avvist')
    && aktiv_datamappe($CLI) === $aktivCli, "kode $k: $e");

// Loggen roteres selv: over 1 MB flyttes den til .1 ved neste linje.
$lf = "$TMP/lagring/logg/oppdatering.logg";
file_put_contents($lf, str_repeat("x\n", 600000));
$konfig(['testFraMappe' => "$TMP/finnes-ikke"] + $standard);
kall('/api/oppdater?tving=1&nokkel=' . $NOKKEL);
$t0 = microtime(true);
do {
    usleep(300000);
    $st = kall('/api/oppdater?status=1&nokkel=' . $NOKKEL);
} while (($st['json']['kjorer'] ?? true) && microtime(true) - $t0 < 60);
sjekk('loggen over 1 MB er flyttet til oppdatering.logg.1, og den nye loggen er liten', is_file("$lf.1") && filesize("$lf.1") >= 1048576 && filesize($lf) < 100000,
    @filesize($lf) . ' / ' . @filesize("$lf.1"));
$konfig($standard);

// Nøkkel i konfig som er for kort, eller ingen nøkkel: siden er stengt.
$konfig(['nokkel' => 'kort'] + $standard);
$r = kall('/api/oppdater?nokkel=kort');
sjekk('for kort nøkkel i konfig: 403', $r['status'] === 403 && $r['json'] === $ingen);
$konfig(['nokkel' => ''] + $standard);
$r = kall('/api/oppdater?nokkel=');
sjekk('ingen nøkkel i konfig: 403', $r['status'] === 403 && $r['json'] === $ingen);

// Sperrer
foreach (['/api/oppdater.php', '/verktoy/bygg-data.php', '/verktoy/bygg-data-lib.php', '/verktoy/py-kompat.php',
             '/verktoy/test-bygg-data.php', '/verktoy/datamappe.php', '/verktoy/statuser.php', '/data/.cache/', '/data/.aktiv', '/data/' . basename($AKTIV) . '/meta.json',
             '/konfig/roller.php.eksempel', '/lagring/logg/oppdatering.logg'] as $sti) {
    $r = kall($sti . (str_contains($sti, 'oppdater') ? '?nokkel=' . $NOKKEL : ''));
    // /api/oppdater.php: 403 fra Apache (api/.htaccess); router.php sender den til index.php, som svarer 404.
    sjekk("$sti er sperret", $r['status'] === 403 || ($sti === '/api/oppdater.php' && $r['status'] === 404 && !str_contains($r['kropp'], 'startet')),
        (string) $r['status']);
}

echo "\n$ok ok, $feil feil\n";
exit($feil ? 1 : 0);
