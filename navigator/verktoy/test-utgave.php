<?php
/**
 * Tester POST /api/utgave: en kopi av navigator/ får en ny utgave pakket med pakk-utgave.php.
 *   php navigator/verktoy/test-utgave.php [port]     (standard 8831)
 */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}
$port = (int) ($argv[1] ?? 8831);
$repo = dirname(__DIR__, 2);
$t = sys_get_temp_dir() . '/tilganger-utgave-' . bin2hex(random_bytes(4));
mkdir($t);
$feil = 0;
$sjekk = static function (string $navn, bool $ok, mixed $info = '') use (&$feil): void {
    echo $ok ? 'ok    ' : 'FEIL  ', $navn, $ok ? '' : ' – ' . json_encode($info, JSON_UNESCAPED_UNICODE), "\n";
    $feil += $ok ? 0 : 1;
};
exec('cp -r ' . escapeshellarg("$repo/navigator") . ' ' . escapeshellarg($t));
$nav = "$t/navigator";
$nokkel = bin2hex(random_bytes(32));
$konfig = '<?php return ' . var_export(['lagring' => "$t/lagring", 'basisUrl' => "http://127.0.0.1:$port/", 'utgivelse' => ['nokkel' => $nokkel]], true) . ';';
file_put_contents("$nav/konfig/roller.php", $konfig);
putenv('PHP_CLI_SERVER_WORKERS=4'); // serveren kaller seg selv
$p = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", '-t', $nav, "$nav/router.php"], [1 => ['file', "$t/logg", 'w'], 2 => ['file', "$t/logg", 'a']], $ror);
for ($i = 0; $i < 50 && !@file_get_contents("http://127.0.0.1:$port/api/meta"); $i++) {
    usleep(100000);
}
$send = static function (array $u, ?string $n = null) use ($port, $nokkel): array {
    $kropp = gzencode(json_encode($u));
    $c = curl_init("http://127.0.0.1:$port/api/utgave");
    curl_setopt_array($c, [CURLOPT_POSTFIELDS => $kropp, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 90,
        CURLOPT_HTTPHEADER => ['Content-Type: application/octet-stream', 'X-Signatur: sha256=' . hash_hmac('sha256', $kropp, $n ?? $nokkel)]]);
    $svar = json_decode((string) curl_exec($c), true);
    return [curl_getinfo($c, CURLINFO_RESPONSE_CODE), $svar];
};
$u = json_decode(gzdecode((string) shell_exec(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__DIR__ . '/pakk-utgave.php') . ' 5 ' . escapeshellarg($repo))), true);
$med = static fn(array $filer, int $nr = 5): array => ['nr' => $nr, 'filer' => array_merge($u['filer'], array_map(base64_encode(...), $filer))] + $u;
$app = "$nav/assets/app.js";
$for = file_get_contents($app);

$sjekk('pakken har koden, men ikke data, lagring, tester, konfig med hemmeligheter eller filer for egen server', isset($u['filer']['index.html'], $u['filer']['assets/navigator-tekster.js'], $u['filer']['assets/navigator-tekstkilder.js'], $u['filer']['.htaccess'], $u['filer']['api/utgave.php'], $u['filer']['verktoy/trinnvis.php'], $u['filer']['verktoy/utrulling-felles.php'])
    && !preg_grep('#^(data/|lagring/|testutgave/|konfig/[a-z]+\.php$|verktoy/(test-|utrull\.php|utrulling/|installer-)|konfig/utrulling|.*\.conf)#', array_keys($u['filer'])), array_keys($u['filer']));
$r = $send($med(['assets/app.js' => 'x']), str_repeat('a', 64));
$sjekk('feil signatur gir 401', $r[0] === 401 && file_get_contents($app) === $for, $r);
foreach (['konfig/roller.php', 'data/meta.json', 'lagring/x', '../x.php', 'assets/../../x', '/etc/x', 'assets/..', "a\n"] as $sti) {
    $r = $send($med(['assets/app.js' => 'x', $sti => 'x']));
    $sjekk('stien ' . json_encode($sti) . ' avvises, og ingenting skrives', $r[0] === 400 && file_get_contents($app) === $for, $r);
}
$r = $send($med(['api/roller.php' => '<?php function (']));
$sjekk('PHP med syntaksfeil avvises', $r[0] === 422, $r);
$r = $send($med(['assets/app.js' => "$for\n// ny", 'ny/mappe/fil.js' => 'ny']));
$sjekk('en gyldig utgave legges inn og prøves', $r[0] === 200 && $r[1]['provd'] === true && str_ends_with(file_get_contents($app), '// ny') && file_get_contents("$nav/ny/mappe/fil.js") === 'ny', $r);
$sjekk('konfigen er urørt', file_get_contents("$nav/konfig/roller.php") === $konfig);
$r = $send($med(['assets/app.js' => 'gammel'], 4));
$sjekk('en eldre utgave avvises (409)', $r[0] === 409 && file_get_contents($app) !== 'gammel', $r);
foreach (['api/index.php' => '<?php http_response_code(500);', 'api/roller.php' => '<?php throw new Exception("x");'] as $f => $innhold) {
    $naa = file_get_contents("$nav/$f");
    $r = $send($med(['assets/app.js' => 'odelagt', $f => $innhold, 'enda/en.js' => 'x'], 6));
    $sjekk("$f som ikke virker: alt legges tilbake", $r[0] === 500 && file_get_contents("$nav/$f") === $naa && file_get_contents($app) !== 'odelagt' && !is_file("$nav/enda/en.js") && @file_get_contents("http://127.0.0.1:$port/api/meta") !== false, $r);
}
$sjekk('ingen midlertidige filer ligger igjen', trim((string) shell_exec('find ' . escapeshellarg($nav) . " -name '.ny-*'")) === '');
file_put_contents("$nav/konfig/roller.php", str_replace($nokkel, '', $konfig));
sleep(3); // opcache ser etter endringer hvert 2. sekund
$r = $send($u);
$sjekk('uten nøkkel i konfigen er ruten av (503)', $r[0] === 503, $r);
proc_terminate($p);
proc_close($p);
exec('rm -rf ' . escapeshellarg($t));
echo $feil ? "\n$feil feil\n" : "\nAlt er grønt.\n";
exit($feil ? 1 : 0);
