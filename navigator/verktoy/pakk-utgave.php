<?php
/**
 * Pakker koden til POST /api/utgave (se api/utgave.php) og skriver den til stdout: gzippet JSON med nummeret, commit-en og
 * filene git følger, og tekstkatalogen til «Rediger tekster» (lages her), uten tester, testutgaven, data og det som bare trengs på egen server.   php navigator/verktoy/pakk-utgave.php <nr> [<rot av repoet>]
 */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}
chdir($argv[2] ?? dirname(__DIR__, 2));
$filer = [];
foreach (explode("\0", rtrim((string) shell_exec('git ls-files -z -- navigator'), "\0")) as $f) {
    $rel = substr($f, strlen('navigator/'));
    if (!preg_match('#^(data/|testutgave/|\.gitignore|INSTALL\.md|(apache-vhost|nginx)\.conf|konfig/utrulling\.|verktoy/(utrull(ing/|\.php)|installer-server|rapport-sjekk|test-|falsk-|tilgjengelighet|mobil|kartlegg-|tekstmaler|bygg-testutgave|pakk-utgave))#', $rel)) {
        $filer[$rel] = base64_encode((string) file_get_contents($f));
    }
}
// shortcut: hashene av Altinn-tekstene er fra data/ i repoet; lag katalogen på serveren hvis nye navn fra Altinn må vernes samme dag.
exec('python3 navigator/verktoy/bygg-testutgave.py --tekster 2>&1', $ut, $kode);
if ($kode !== 0) {
    fwrite(STDERR, "Tekstkatalogen kunne ikke lages:\n" . implode("\n", $ut) . "\n");
    exit(1);
}
foreach (['assets/navigator-tekster.js', 'assets/navigator-tekstkilder.js'] as $rel) {
    $filer[$rel] = base64_encode((string) file_get_contents("navigator/$rel"));
}
echo gzencode(json_encode(['nr' => (int) ($argv[1] ?? 0), 'sha' => trim((string) shell_exec('git rev-parse HEAD')), 'filer' => $filer], JSON_THROW_ON_ERROR), 9);
