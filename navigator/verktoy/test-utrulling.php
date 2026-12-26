<?php
/**
 * Tester den automatiske oppdateringen fra GitHub ende til ende, uten nett: webhooken (api/github.php), statussiden
 * (api/utrulling.php), pingen med ?kode=1 (api/oppdater.php) og utrulleren (verktoy/utrull.php).
 *
 * Skriptet lager alt selv i en midlertidig mappe og sletter den etterpå:
 *   - et lokalt «GitHub»: et bart git-repo med grenen main, med koden fra arbeidstreet (også filer som ikke er lagt inn);
 *   - en gammel git-utsjekk med data/.aktiv, en versjonsmappe, konfig/roller.php og en lagringsmappe utenfor, som
 *     «utrull.php installer» gjør om til releases/current-oppsettet;
 *   - en «webserver»: php -S med en liten ruter foran utgavens router.php. Den holder seg til utgaven den startet med
 *     (som PHP-FPM med OPcache) og setter CSP-hodet for forsiden fra en fast fil (som nginx), og kommandoen i
 *     etterBytte starter den på nytt;
 *   - en falsk GitHub-API-tjener for sjekkene (krevGronneSjekker).
 * Så sjekkes: signerte webhook-kall (gyldig, feil signatur, feil gren, feil repo, gjentatt id, for stor kropp, feil
 * innholdstype, ping, samme kropp med ny leverings-id), at en ny commit rulles ut og at data/, .aktiv og lagringen er
 * urørt, at en commit med syntaksfeil og en som feiler røyktesten før byttet (API-et eller Egne roller) avvises, at en
 * som feiler røyktesten etter byttet (CSP-hashen på «serveren», glemt omstart) rulles tilbake, reserven uten webhook,
 * pingen, tilbake-kommandoen (også to ganger på rad, og et mål som feiler røyktesten), tilbakespoling av grenen,
 * sjekkene i GitHub, låsen, ventingen på en datahenting, opprydding av gamle utgaver, status og --stille. Og vernet mot
 * en webserver som er tatt over: symlenker i kømappa og i delt/data, rettighetene på kømappa, låsfila og konfigen.
 *
 *   php navigator/verktoy/test-utrulling.php [port]     (standard 8801; den falske GitHub-API-tjeneren bruker porten over)
 * Krever git og tar. Avslutter med kode 0 når alt er grønt, ellers 1.
 */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

$PORT = (int) ($argv[1] ?? 8801);
$APIPORT = $PORT + 1;
$REPO = dirname(__DIR__, 2);
$TMP = sys_get_temp_dir() . '/navigator-test-utrulling-' . bin2hex(random_bytes(4));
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
        echo "  FEIL  $navn" . ($detalj !== '' ? ' — ' . mb_substr($detalj, 0, 1500) : '') . "\n";
    }
}

/** Kjører en kommando (liste) og gir [kode, stdout + stderr]. */
function kjor(array $kommando, ?string $cwd = null, array $env = []): array
{
    $p = proc_open($kommando, [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['redirect', 1]], $ror, $cwd, array_merge(getenv(), $env));
    $ut = stream_get_contents($ror[1]);
    fclose($ror[1]);
    return [proc_close($p), (string) $ut];
}

function git(string $mappe, string ...$args): array
{
    return kjor(array_merge(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'init.defaultBranch=main',
        '-c', 'advice.detachedHead=false', '-C', $mappe], $args));
}

function sha(string $mappe, string $ref = 'HEAD'): string
{
    return trim(git($mappe, 'rev-parse', $ref)[1]);
}

/** Lager en commit i arbeidsmappa med endringene i $filer (sti => innhold, null = slett) og sender den til «GitHub». */
function commit(string $melding, array $filer): string
{
    global $ARB;
    foreach ($filer as $f => $innhold) {
        if ($innhold === null) {
            @unlink("$ARB/$f");
        } else {
            @mkdir(dirname("$ARB/$f"), 0755, true);
            file_put_contents("$ARB/$f", $innhold);
        }
    }
    git($ARB, 'add', '-A');
    [$k, $u] = git($ARB, 'commit', '-q', '-m', $melding);
    if ($k !== 0) {
        echo $u;
    }
    git($ARB, 'push', '-q', 'origin', 'HEAD:main');
    return sha($ARB);
}

function utrull(string ...$args): array
{
    global $ROT;
    return kjor(array_merge([PHP_BINARY, "$ROT/current/navigator/verktoy/utrull.php"], $args));
}

function status(): array
{
    global $TILSTAND;
    return json_decode((string) @file_get_contents("$TILSTAND/status.json"), true) ?: [];
}

function hent(string $metode, string $sti, array $hoder = [], ?string $kropp = null, int $port = 0): array
{
    global $PORT;
    $ctx = stream_context_create(['http' => ['method' => $metode, 'header' => implode("\r\n", $hoder), 'ignore_errors' => true,
        'timeout' => 30, 'content' => $kropp ?? '']]);
    $svar = @file_get_contents('http://127.0.0.1:' . ($port ?: $PORT) . $sti, false, $ctx);
    $status = 0;
    $h = [];
    foreach ($http_response_header ?? [] as $l) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $l, $m)) {
            $status = (int) $m[1];
        } elseif (str_contains($l, ':')) {
            [$n, $v] = explode(':', $l, 2);
            $h[strtolower(trim($n))] = trim($v);
        }
    }
    return ['status' => $status, 'hoder' => $h, 'kropp' => (string) $svar, 'json' => is_string($svar) ? json_decode($svar, true) : null];
}

/** Et webhook-kall som GitHub sender det. $hemmelighet null = uten signatur. */
function webhook(string $hendelse, array $kropp, ?string $hemmelighet, ?string $levering = null, array $ekstra = [], ?string $raa = null): array
{
    $tekst = $raa ?? json_encode($kropp);
    $type = preg_grep('/^Content-Type:/i', $ekstra) ? [] : ['Content-Type: application/json'];
    $hoder = array_merge($type, ['X-GitHub-Event: ' . $hendelse,
        'X-GitHub-Delivery: ' . ($levering ?? sprintf('%08x-0000-4000-8000-%012x', random_int(0, 0xffffffff), random_int(0, 0xffffffffffff))),
        'User-Agent: GitHub-Hookshot/test'], $ekstra);
    if ($hemmelighet !== null) {
        $hoder[] = 'X-Hub-Signature-256: sha256=' . hash_hmac('sha256', $tekst, $hemmelighet);
    }
    return hent('POST', '/api/github', $hoder, $tekst);
}

/** En push-hendelse. Hver hendelse har sin egen kropp (som hos GitHub), så ingen to regnes som samme levering. */
function push(string $sha, string $ref = 'refs/heads/main', string $repo = 'test/navigator'): array
{
    return ['ref' => $ref, 'before' => str_repeat('0', 40), 'after' => $sha, 'deleted' => false,
        'repository' => ['full_name' => $repo], 'head_commit' => ['id' => $sha, 'message' => 'test', 'timestamp' => microtime(true) . '-' . bin2hex(random_bytes(4))]];
}

/** Starter (eller starter på nytt) «webserveren» via skriptet som også står i etterBytte. */
function webserver(): void
{
    global $TMP;
    kjor(['bash', "$TMP/omstart.sh"]);
}

/** Leser konfigen for utrullingen, endrer den og skriver den tilbake. */
function endre_konfig(callable $f): void
{
    global $KONFIG;
    $k = require $KONFIG;
    $k = $f($k);
    file_put_contents($KONFIG, '<?php return ' . var_export($k, true) . ";\n");
}

function kjorende(): ?string
{
    global $STATUSNOKKEL;
    return hent('GET', '/api/utrulling', ['X-Oppdater-Nokkel: ' . $STATUSNOKKEL])['json']['kjorende']['sha'] ?? null;
}

function rydd_opp(): void
{
    global $TMP;
    foreach (['server.pid', 'api.pid'] as $p) {
        $pid = (int) @file_get_contents("$TMP/$p");
        if ($pid > 0) {
            @posix_kill($pid, 15);
        }
    }
    usleep(200000);
    if (is_dir($TMP)) {
        kjor(['rm', '-rf', $TMP]);
    }
}
register_shutdown_function('rydd_opp');

foreach (['git', 'tar'] as $v) {
    if (kjor(['sh', '-c', "command -v $v"])[0] !== 0) {
        fwrite(STDERR, "test-utrulling.php: $v mangler.\n");
        exit(1);
    }
}

$GH = "$TMP/github.git";        // «GitHub»
$ARB = "$TMP/arbeid";           // utviklerens utsjekk (commits går til main i «GitHub»)
$GAMMEL = "$TMP/gammel";        // den gamle utsjekken på serveren
$ROT = "$TMP/rot";              // releases/, current, delt/, repo.git
$TILSTAND = "$TMP/tilstand";
$LAGRING = "$TMP/lagring";      // Egne roller
$KONFIG = "$ROT/delt/konfig/utrulling.php";
mkdir($TMP, 0700, true);
$bruker = posix_getpwuid(posix_geteuid())['name'];
$gruppe = posix_getgrgid(posix_getegid())['name'];

echo "oppsett (lokalt «GitHub», gammel utsjekk, installer)\n";
git($TMP, 'init', '-q', '--bare', $GH);
git($TMP, 'init', '-q', $ARB);
// Koden fra arbeidstreet, også nye filer som ikke er lagt inn ennå (men ikke det som står i .gitignore).
[, $liste] = git($REPO, 'ls-files', '-co', '--exclude-standard', '-z');
foreach (array_filter(explode("\0", $liste)) as $f) {
    if (is_file("$REPO/$f") && !is_link("$REPO/$f")) {
        @mkdir(dirname("$ARB/$f"), 0755, true);
        copy("$REPO/$f", "$ARB/$f");
    }
}
git($ARB, 'remote', 'add', 'origin', $GH);
$sha0 = commit('Start', []);
sjekk('«GitHub» har main med første commit', sha($GH, 'refs/heads/main') === $sha0, sha($GH, 'refs/heads/main'));
[$k] = git($TMP, 'clone', '-q', $GH, $GAMMEL);
// Serveren slik den er i dag: datafiler hentet av oppdateringssiden (versjonsmappe og .aktiv), konfig og lagring.
$V = '.v-20261225T000000Z-test';
mkdir("$GAMMEL/navigator/data/$V", 0755);
foreach (glob("$GAMMEL/navigator/data/*.json") as $f) {
    copy($f, "$GAMMEL/navigator/data/$V/" . basename($f));
}
$meta = json_decode(file_get_contents("$GAMMEL/navigator/data/$V/meta.json"), true);
$MERKE = '2026-12-25T00:00:00+00:00';
$meta['generert'] = $MERKE;
file_put_contents("$GAMMEL/navigator/data/$V/meta.json", json_encode($meta, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
file_put_contents("$GAMMEL/navigator/data/.aktiv", "$V\n");
mkdir("$GAMMEL/navigator/data/.cache", 0700);
file_put_contents("$GAMMEL/navigator/data/.cache/data-gammel.ser", 'x');
mkdir("$LAGRING/kontoer", 0700, true);
$VAKT = bin2hex(random_bytes(16));
file_put_contents("$LAGRING/kontoer/vakt.json", $VAKT);
// Oppdateringssiden har nettopp hentet data, så pingen under ikke starter en ny henting (bare ser etter ny kode).
file_put_contents("$LAGRING/oppdatering-status.json", json_encode(['kjorer' => false, 'sisteStart' => time(), 'sisteSlutt' => time(),
    'lyktes' => true, 'sisteVellykkede' => time()]));
$OPPDNOKKEL = bin2hex(random_bytes(32));
file_put_contents("$GAMMEL/navigator/konfig/roller.php", '<?php return ' . var_export(['lagring' => $LAGRING,
    'oppdatering' => ['nokkel' => $OPPDNOKKEL, 'minsteAvstand' => 86400 * 365]], true) . ";\n");
chmod("$GAMMEL/navigator/konfig/roller.php", 0640);
file_put_contents("$TMP/server-csp.txt", (preg_match('/Header always set Content-Security-Policy "([^"]+)"/', file_get_contents("$GAMMEL/navigator/.htaccess"), $m) ? $m[1] : '') . "\n");

if (posix_geteuid() === 0) {
    // Som root kjører installeren bare fra filer som andre ikke kan endre.
    chmod("$GAMMEL/navigator/verktoy/utrull.php", 0664);
    [$k, $u] = kjor([PHP_BINARY, "$GAMMEL/navigator/verktoy/utrull.php", 'installer', '--fra', $GAMMEL, '--rot', $ROT, '--tilstand', $TILSTAND,
        '--kilde', $GH, '--repo', 'test/navigator', '--bruker', $bruker, '--webgruppe', $gruppe]);
    sjekk('installer som root fra en fil gruppen kan skrive i: avvist, ingenting laget', $k === 1 && str_contains($u, 'kopi som eies av root') && !is_dir($ROT), $u);
    chmod("$GAMMEL/navigator/verktoy/utrull.php", 0644);
}
// Installer fra den gamle utsjekken (som serverens driftsbruker; i drift med sudo som root fra en kopi eid av root).
[$k, $u] = kjor([PHP_BINARY, "$GAMMEL/navigator/verktoy/utrull.php", 'installer', '--fra', $GAMMEL, '--rot', $ROT, '--tilstand', $TILSTAND,
    '--kilde', $GH, '--repo', 'test/navigator', '--adresse', "http://127.0.0.1:$PORT/", '--bruker', $bruker, '--webgruppe', $gruppe]);
sjekk('installer: kode 0', $k === 0, $u);
$utg0 = basename((string) readlink("$ROT/current"));
sjekk('installer: current -> releases/<tid>-<sha> med første commit', is_link("$ROT/current") && str_ends_with($utg0, '-' . substr($sha0, 0, 12))
    && (json_decode((string) @file_get_contents("$ROT/current/.utgave.json"), true)['sha'] ?? '') === $sha0, $utg0);
sjekk('installer: data/ i utgaven er en symlenke til delt/data', is_link("$ROT/current/navigator/data") && realpath("$ROT/current/navigator/data") === realpath("$ROT/delt/data"));
sjekk('installer: delt/data har versjonsmappa og .aktiv fra den gamle utsjekken, men ikke .cache', trim((string) @file_get_contents("$ROT/delt/data/.aktiv")) === $V
    && is_file("$ROT/delt/data/$V/meta.json") && !is_dir("$ROT/delt/data/.cache"));
sjekk('installer: delt/data har rettighet 2775', (fileperms("$ROT/delt/data") & 07777) === 02775, decoct(fileperms("$ROT/delt/data") & 07777));
sjekk('installer: konfig/roller.php er kopiert til delt/konfig med samme rettighet (0640) og symlenket inn',
    is_file("$ROT/delt/konfig/roller.php") && (fileperms("$ROT/delt/konfig/roller.php") & 0777) === 0640
    && is_link("$ROT/current/navigator/konfig/roller.php") && realpath("$ROT/current/navigator/konfig/roller.php") === realpath("$ROT/delt/konfig/roller.php"));
sjekk('installer: konfig/utrulling.php er laget (0640) med hemmelighet og statusnøkkel, og symlenket inn', is_file($KONFIG)
    && (fileperms($KONFIG) & 0777) === 0640 && is_link("$ROT/current/navigator/konfig/utrulling.php"));
sjekk('installer: tilstand (2750) med ko/ (3770, sticky-bit) og status.json', is_dir("$TILSTAND/ko") && (fileperms("$TILSTAND/ko") & 07777) === 03770
    && (fileperms($TILSTAND) & 07777) === 02750 && (status()['sisteForsok']['resultat'] ?? '') === 'installert', decoct(fileperms("$TILSTAND/ko") & 07777));
$utrKonfig = (string) file_get_contents($KONFIG);
sjekk('installer: utrulling.php har kommentarer om etterBytte, sshNokkel og tokenFil', str_contains($utrKonfig, "'sudo -n /usr/bin/systemctl reload apache2'")
    && str_contains($utrKonfig, 'deploy key') && str_contains($utrKonfig, "'tokenFil' => ''") && (require $KONFIG)['etterBytte'] === []);
sjekk('installer: den gamle utsjekken er urørt', trim((string) file_get_contents("$GAMMEL/navigator/data/.aktiv")) === $V
    && is_file("$GAMMEL/navigator/konfig/roller.php") && git($GAMMEL, 'status', '--porcelain', '--untracked-files=no')[1] === '');
[$k, $u] = kjor([PHP_BINARY, "$GAMMEL/navigator/verktoy/utrull.php", 'installer', '--fra', $GAMMEL, '--rot', $ROT, '--tilstand', $TILSTAND,
    '--kilde', $GH, '--repo', 'test/navigator', '--bruker', $bruker, '--webgruppe', $gruppe]);
sjekk('installer en gang til: avvist fordi current finnes', $k === 1 && str_contains($u, 'finnes allerede'), $u);
file_put_contents("$GAMMEL/navigator/assets/lokal-endring.txt", 'x');
git($GAMMEL, 'add', 'navigator/assets/lokal-endring.txt');
[$k, $u] = kjor([PHP_BINARY, "$GAMMEL/navigator/verktoy/utrull.php", 'installer', '--fra', $GAMMEL, '--rot', "$TMP/rot2", '--tilstand', "$TMP/tilstand2",
    '--kilde', $GH, '--repo', 'test/navigator', '--bruker', $bruker, '--webgruppe', $gruppe]);
sjekk('installer: avviser en utsjekk med lokale endringer (uten --tving)', $k === 1 && str_contains($u, 'lokale endringer') && !is_link("$TMP/rot2/current"), $u);
git($GAMMEL, 'reset', '-q', '--hard');
// Uten --fra (ny server, slik installer-server.sh gjør): delt/data er tom, og datafilene fra git legges der før sjekkene.
[$k, $u] = kjor([PHP_BINARY, "$GAMMEL/navigator/verktoy/utrull.php", 'installer', '--rot', "$TMP/rot3", '--tilstand', "$TMP/tilstand3",
    '--kilde', $GH, '--repo', 'test/navigator', '--bruker', $bruker, '--webgruppe', $gruppe]);
sjekk('installer uten --fra: kode 0, current finnes, og delt/data har datafilene fra git (uten .aktiv)', $k === 0 && is_link("$TMP/rot3/current")
    && is_file("$TMP/rot3/delt/data/meta.json") && is_file("$TMP/rot3/delt/data/.htaccess") && !file_exists("$TMP/rot3/delt/data/.aktiv"), $u);
// Som root: en symlenke der installeren skal lage en mappe (lagt der av driftsbrukeren etter et avbrutt forsøk), stopper den.
@mkdir("$TMP/rot4/delt", 0755, true);
symlink("$TMP/mal-for-symlenke", "$TMP/rot4/delt/konfig");
@mkdir("$TMP/mal-for-symlenke", 0700);
[$k, $u] = kjor([PHP_BINARY, "$GAMMEL/navigator/verktoy/utrull.php", 'installer', '--rot', "$TMP/rot4", '--tilstand', "$TMP/tilstand4",
    '--kilde', $GH, '--repo', 'test/navigator', '--bruker', $bruker, '--webgruppe', $gruppe]);
sjekk('installer: stopper ved en symlenke i stedet for delt/konfig, og målet er urørt', $k === 1 && str_contains($u, 'er en symlenke')
    && (fileperms("$TMP/mal-for-symlenke") & 0777) === 0700 && !is_dir("$TMP/tilstand4"), $u);

$kfg = require $KONFIG;
$HEMMELIGHET = $kfg['github']['hemmelighet'];
$STATUSNOKKEL = $kfg['statusNokkel'];
sjekk('konfig: hemmeligheten og statusnøkkelen har 64 tegn', strlen($HEMMELIGHET) === 64 && strlen($STATUSNOKKEL) === 64);

// «Webserveren»: ruteren foran holder seg til utgaven den startet med, og setter CSP for forsiden fra en fast fil.
file_put_contents("$TMP/foran.php", <<<'PHP'
<?php
$utgave = getenv('TEST_UTGAVE');
$sti = explode('?', $_SERVER['REQUEST_URI'] ?? '/', 2)[0];
if ($sti === '/' || $sti === '/index.html') {
    header('Content-Security-Policy: ' . trim((string) file_get_contents(getenv('TEST_CSP'))));
    header('Content-Type: text/html; charset=utf-8');
    readfile("$utgave/navigator/index.html");
    return true;
}
return require "$utgave/navigator/router.php";
PHP);
file_put_contents("$TMP/omstart.sh", "#!/bin/bash\n"
    . "P=\$(cat $TMP/server.pid 2>/dev/null); [ -n \"\$P\" ] && kill \$P 2>/dev/null; for i in \$(seq 50); do kill -0 \$P 2>/dev/null || break; sleep 0.1; done\n"
    . "U=\$(readlink -f $ROT/current)\n"
    . "TEST_UTGAVE=\$U TEST_CSP=$TMP/server-csp.txt nohup " . escapeshellarg(PHP_BINARY) . " -S 127.0.0.1:$PORT -t \$U/navigator $TMP/foran.php >>$TMP/server.logg 2>&1 </dev/null &\n"
    . "echo \$! > $TMP/server.pid\n"
    . "for i in \$(seq 100); do (exec 3<>/dev/tcp/127.0.0.1/$PORT) 2>/dev/null && break; sleep 0.1; done\n");
endre_konfig(static function (array $k) use ($TMP): array {
    $k['etterBytte'] = ['bash ' . $TMP . '/omstart.sh'];
    $k['rokTidsavbrudd'] = 5;
    $k['sjekkHvert'] = 86400;
    $k['behold'] = 3;
    return $k;
});
webserver();
$m = hent('GET', '/api/meta');
sjekk('webserveren svarer fra current, med dataene fra versjonsmappa (.aktiv)', $m['status'] === 200 && ($m['json']['generert'] ?? '') === $MERKE, $m['status'] . ' ' . ($m['json']['generert'] ?? ''));
sjekk('/api/konto virker med konfig/roller.php som symlenke (401, ikke innlogget)', hent('GET', '/api/konto')['status'] === 401);
[$k, $u] = utrull('sjekk');
sjekk('utrull.php sjekk: kode 0 (ingen feil)', $k === 0 && str_contains($u, '0 feil'), $u);
sjekk('utrull.php sjekk: ser at main er det som kjører', str_contains($u, '(samme)'), $u);
chmod($KONFIG, 0660);
[$k, $u] = utrull('sjekk');
sjekk('utrull.php sjekk: FEIL når konfigfila kan skrives av gruppen', $k === 1 && str_contains($u, 'FEIL  konfigfila kan ikke skrives av gruppen'), $u);
chmod($KONFIG, 0640);
if (posix_geteuid() === 0) {
    chown($ROT, 65534);
    [$k, $u] = utrull('kjor', '--tving');
    sjekk('kjor som en annen bruker enn eieren av rot (her root): nektet', $k === 1 && str_contains($u, 'Kjør utrulleren som eieren av'), $u);
    chown($ROT, 0);
}

echo "statussiden /api/utrulling\n";
sjekk('uten nøkkel: 403', hent('GET', '/api/utrulling')['status'] === 403);
sjekk('feil nøkkel: 403', hent('GET', '/api/utrulling', ['X-Oppdater-Nokkel: ' . str_repeat('a', 64)])['status'] === 403);
$r = hent('GET', '/api/utrulling', ['Authorization: Bearer ' . $STATUSNOKKEL]);
sjekk('statusNokkel (Bearer): 200 med kjørende utgave', $r['status'] === 200 && ($r['json']['kjorende']['sha'] ?? '') === $sha0 && ($r['json']['gjeldende']['utgave'] ?? '') === $utg0, $r['kropp']);
$r = hent('GET', "/api/utrulling?nokkel=$OPPDNOKKEL");
sjekk('oppdatering.nokkel fra roller.php: 200', $r['status'] === 200 && array_key_exists('iOrden', $r['json'] ?? []), $r['kropp']);
sjekk('POST: 405', hent('POST', '/api/utrulling', ['X-Oppdater-Nokkel: ' . $STATUSNOKKEL])['status'] === 405);
sjekk('«datahentingPagar»: false når ingen henting kjører', ($r['json']['datahentingPagar'] ?? null) === false, $r['kropp']);

echo "webhooken /api/github\n";
$sha1 = commit('Ny tekst og data/.htaccess', ['navigator/assets/merke-1.txt' => "utgave 1\n",
    'navigator/data/.htaccess' => file_get_contents("$ARB/navigator/data/.htaccess") . "# endret i git\n"]);
$r = hent('GET', '/api/github');
sjekk('GET: 405 med Allow: POST', $r['status'] === 405 && ($r['hoder']['allow'] ?? '') === 'POST');
$r = webhook('push', push($sha1), null);
sjekk('uten signatur: 401', $r['status'] === 401 && ($r['json']['feil'] ?? '') === 'Ugyldig signatur.', $r['kropp']);
$r = webhook('push', push($sha1), 'feil-hemmelighet-' . str_repeat('x', 40));
sjekk('feil signatur: 401', $r['status'] === 401, $r['kropp']);
$tekst = json_encode(push($sha1));
$r = hent('POST', '/api/github', ['Content-Type: application/json', 'X-GitHub-Event: push', 'X-GitHub-Delivery: a1b2c3d4-0000-4000-8000-0000000000ff',
    'X-Hub-Signature-256: sha256=' . hash_hmac('sha256', $tekst, $HEMMELIGHET)], $tekst . ' ');
sjekk('kroppen endret etter signering (ett mellomrom til): 401', $r['status'] === 401, $r['kropp']);
$r = hent('POST', '/api/github', ['Content-Type: application/json', 'X-GitHub-Event: push', 'X-GitHub-Delivery: a1b2c3d4-0000-4000-8000-0000000000fe',
    'X-Hub-Signature: sha1=' . hash_hmac('sha1', $tekst, $HEMMELIGHET)], $tekst);
sjekk('bare den gamle SHA-1-signaturen (X-Hub-Signature): 401', $r['status'] === 401, $r['kropp']);
$r = webhook('ping', ['zen' => 'Keep it logically awesome.', 'hook_id' => 1, 'repository' => ['full_name' => 'test/navigator']], $HEMMELIGHET);
sjekk('ping: 200 ok', $r['status'] === 200 && ($r['json']['status'] ?? '') === 'ok', $r['kropp']);
$r = webhook('push', push($sha1, 'refs/heads/funksjon'), $HEMMELIGHET);
sjekk('push til en annen gren: 200 ignorert', $r['status'] === 200 && ($r['json']['status'] ?? '') === 'ignorert', $r['kropp']);
$r = webhook('push', push($sha1, 'refs/tags/v1'), $HEMMELIGHET);
sjekk('push av en tagg: 200 ignorert', $r['status'] === 200 && ($r['json']['status'] ?? '') === 'ignorert', $r['kropp']);
$r = webhook('push', push($sha1, 'refs/heads/main', 'noen-andre/navigator'), $HEMMELIGHET);
sjekk('feil repo: 403', $r['status'] === 403, $r['kropp']);
$r = webhook('issues', ['action' => 'opened', 'repository' => ['full_name' => 'test/navigator']], $HEMMELIGHET);
sjekk('annen hendelse: 200 ignorert', $r['status'] === 200 && ($r['json']['status'] ?? '') === 'ignorert', $r['kropp']);
$r = webhook('push', push($sha1), $HEMMELIGHET, null, ['Content-Type: application/x-www-form-urlencoded']);
sjekk('Content-Type som skjema: 415', $r['status'] === 415, $r['kropp']);
$r = webhook('push', push($sha1), $HEMMELIGHET, 'ugyldig id med mellomrom');
sjekk('ugyldig leverings-id: 400', $r['status'] === 400, $r['kropp']);
$r = webhook('push', ['ref' => 'refs/heads/main', 'after' => 'ikke-en-sha', 'repository' => ['full_name' => 'test/navigator']], $HEMMELIGHET);
sjekk('ugyldig commit i «after»: 400', $r['status'] === 400, $r['kropp']);
$r = webhook('push', push($sha1), $HEMMELIGHET, null, [], str_repeat(' ', 1048577));
sjekk('for stor kropp (over 1 MB): 413', $r['status'] === 413, (string) $r['status']);
$r = webhook('push', ['ref' => 'refs/heads/main', 'after' => str_repeat('0', 40), 'deleted' => true, 'repository' => ['full_name' => 'test/navigator']], $HEMMELIGHET);
sjekk('sletting av grenen: 200 ignorert', $r['status'] === 200 && ($r['json']['status'] ?? '') === 'ignorert', $r['kropp']);
sjekk('ingenting er lagt i køen ennå', glob("$TILSTAND/ko/*.json") === []);
$LEV = 'a1b2c3d4-0000-4000-8000-000000000001';
$r = webhook('push', push($sha1), $HEMMELIGHET, $LEV);
sjekk('gyldig push til main: 202 lagt i kø med commit-en', $r['status'] === 202 && ($r['json']['status'] ?? '') === 'lagt i kø' && ($r['json']['sha'] ?? '') === $sha1, $r['kropp']);
$ko = glob("$TILSTAND/ko/*.json");
$onske = json_decode((string) @file_get_contents($ko[0] ?? ''), true);
sjekk('køen har ett ønske med commit, levering og tid (0644)', count($ko) === 1 && ($onske['sha'] ?? '') === $sha1 && ($onske['levering'] ?? '') === $LEV
    && is_int($onske['mottatt'] ?? null) && (fileperms($ko[0]) & 0777) === 0644, json_encode($onske));
$r = webhook('push', push($sha1), $HEMMELIGHET, $LEV);
sjekk('samme leverings-id igjen: 200 «allerede mottatt», ikke lagt i kø på nytt', $r['status'] === 200 && ($r['json']['status'] ?? '') === 'allerede mottatt'
    && count(glob("$TILSTAND/ko/*.json")) === 1, $r['kropp']);
$kroppen = json_encode(push($sha1));
$r = webhook('push', [], $HEMMELIGHET, 'a1b2c3d4-0000-4000-8000-000000000002', [], $kroppen);
$r2 = webhook('push', [], $HEMMELIGHET, 'a1b2c3d4-0000-4000-8000-000000000003', [], $kroppen);
sjekk('samme signerte kropp sendt på nytt med en ny leverings-id: «allerede mottatt»', $r['status'] === 202 && $r2['status'] === 200
    && ($r2['json']['status'] ?? '') === 'allerede mottatt' && count(glob("$TILSTAND/ko/*.json")) === 2, $r2['kropp']);
foreach (glob("$TILSTAND/ko/github-*.json") as $f) {
    if (str_contains((string) file_get_contents($f), '000000000002')) {
        unlink($f);
    }
}
$logg = (string) @file_get_contents("$TILSTAND/ko/.webhook.logg");
$avvistLogg = (string) @file_get_contents("$TILSTAND/ko/.webhook-avvist.logg");
sjekk('webhook-loggen har leverings-id-ene og resultatene, ikke hemmeligheten', str_contains($logg, "levering=$LEV hendelse=push status=202")
    && str_contains($logg, 'status=403') && !str_contains($logg, $HEMMELIGHET), $logg);
sjekk('kall uten gyldig signatur (401, 413) står i .webhook-avvist.logg, ikke i .webhook.logg', !str_contains($logg, 'status=401') && !str_contains($logg, 'status=413')
    && str_contains($avvistLogg, 'status=401') && str_contains($avvistLogg, 'status=413'), $avvistLogg);
// En webserver som er tatt over, bytter webhook-loggene med symlenker til en fil den ikke kan skrive i.
file_put_contents("$TMP/offer.txt", "hemmelig\n");
chmod("$TMP/offer.txt", 0640);
foreach (['.webhook.logg', '.webhook-avvist.logg'] as $f) {
    rename("$TILSTAND/ko/$f", "$TMP/lagret$f");
    symlink("$TMP/offer.txt", "$TILSTAND/ko/$f");
}

echo "utrulling av en ny commit\n";
[$k, $u] = utrull('kjor');
$s = status();
sjekk('symlenkene i kømappa er ikke fulgt (verken av webhooken eller røyktesten): offerfila er urørt med 0640',
    file_get_contents("$TMP/offer.txt") === "hemmelig\n" && (fileperms("$TMP/offer.txt") & 0777) === 0640, decoct(fileperms("$TMP/offer.txt") & 0777));
foreach (['.webhook.logg', '.webhook-avvist.logg'] as $f) {
    unlink("$TILSTAND/ko/$f");
    rename("$TMP/lagret$f", "$TILSTAND/ko/$f");
}
sjekk('låsfila kan bare åpnes av driftsbrukeren (0600)', (fileperms("$TILSTAND/utrulling.laas") & 0777) === 0600, decoct(fileperms("$TILSTAND/utrulling.laas") & 0777));
$utg1 = basename((string) readlink("$ROT/current"));
sjekk('kjor: kode 0 og «utrullet»', $k === 0 && ($s['sisteForsok']['resultat'] ?? '') === 'utrullet', $u);
sjekk('current peker på en ny utgave med den nye commit-en', $utg1 !== $utg0 && str_ends_with($utg1, substr($sha1, 0, 12)) && ($s['gjeldende']['sha'] ?? '') === $sha1, $utg1);
sjekk('køen er tom etterpå', glob("$TILSTAND/ko/*.json") === []);
sjekk('webserveren kjører den nye utgaven (etterBytte startet den på nytt)', kjorende() === $sha1 && trim(hent('GET', '/assets/merke-1.txt')['kropp']) === 'utgave 1');
$m = hent('GET', '/api/meta');
sjekk('dataene er de samme (fra versjonsmappa i delt/data)', ($m['json']['generert'] ?? '') === $MERKE && trim((string) file_get_contents("$ROT/delt/data/.aktiv")) === $V);
sjekk('data/.htaccess fra git er lagt i delt/data (.aktiv finnes, så filene fra git er ikke i bruk)', str_contains((string) file_get_contents("$ROT/delt/data/.htaccess"), '# endret i git'));
sjekk('lagringen til Egne roller er urørt', file_get_contents("$LAGRING/kontoer/vakt.json") === $VAKT && count(scandir("$LAGRING/kontoer")) === 3);
sjekk('forrige utgave er tatt vare på', ($s['forrige']['utgave'] ?? '') === $utg0 && is_dir("$ROT/releases/$utg0"));
$r = hent('GET', '/api/utrulling', ['X-Oppdater-Nokkel: ' . $STATUSNOKKEL]);
sjekk('statussiden: iOrden, kjørende = gjeldende = main', ($r['json']['iOrden'] ?? null) === true && ($r['json']['kjorende']['sha'] ?? '') === $sha1
    && ($r['json']['sistePaGren'] ?? '') === $sha1 && ($r['json']['sisteForsok']['resultat'] ?? '') === 'utrullet', $r['kropp']);
sjekk('utgaven er ikke en git-utsjekk og har .utgave.json utenfor webroten', !is_dir("$ROT/current/.git") && is_file("$ROT/current/.utgave.json")
    && hent('GET', '/.utgave.json')['status'] !== 200);
$loggen = (string) @file_get_contents("$TILSTAND/logg/utrulling.logg");
sjekk('loggen sier hva som skjedde', str_contains($loggen, 'ønske fra webhook (' . substr($sha1, 0, 12)) && str_contains($loggen, "UTRULLET $utg1"), $loggen);
[$k, $u] = utrull('kjor');
sjekk('kjor igjen uten ønske: ingenting å gjøre (kode 0, samme utgave)', $k === 0 && basename((string) readlink("$ROT/current")) === $utg1, $u);
[$k, $u] = utrull('status');
$j = json_decode($u, true);
sjekk('utrull.php status: JSON, iOrden og utgavene (kode 0)', $k === 0 && ($j['iOrden'] ?? null) === true && count($j['utgaver'] ?? []) === 2, $u);

echo "utrulleren drept mellom byttet og røyktesten\n";
// Som etter SIGKILL rett etter byttet: current peker på en ny utgave, men statusen sier «kjører», og gjeldende er den gamle.
$sha0b = $sha1;
$sha1 = commit('Drept etter byttet', ['navigator/assets/merke-1b.txt' => "utgave 1b\n"]);
webhook('push', push($sha1), $HEMMELIGHET);
$forDrept = status();
utrull('kjor');
$utg1 = basename((string) readlink("$ROT/current"));
file_put_contents("$TILSTAND/status.json", json_encode(['kjorer' => true] + $forDrept));
[$k, $u] = utrull('kjor', '--tving');
$s = status();
$utgIgjen = basename((string) readlink("$ROT/current"));
sjekk('neste kjøring bytter tilbake til den godkjente utgaven og ruller ut den nye igjen med røyktest', $k === 0 && str_contains($u, 'ikke ferdig sjekket')
    && ($s['sisteForsok']['resultat'] ?? '') === 'utrullet' && $utgIgjen !== $utg1 && ($s['gjeldende']['utgave'] ?? '') === $utgIgjen
    && ($s['forrige']['sha'] ?? '') === $sha0b && kjorende() === $sha1, $u);
$utg1 = $utgIgjen;

echo "commit med syntaksfeil\n";
$shaSyntaks = commit('Syntaksfeil', ['navigator/verktoy/datamappe.php' => file_get_contents("$ARB/navigator/verktoy/datamappe.php") . "\nfunction (\n"]);
webhook('push', push($shaSyntaks), $HEMMELIGHET);
$antall = count(scandir("$ROT/releases"));
[$k, $u] = utrull('kjor', '--stille');
$s = status();
sjekk('avvist (kode 1) med php -l i grunnen', $k === 1 && ($s['sisteForsok']['resultat'] ?? '') === 'avvist' && ($s['avvist']['sha'] ?? '') === $shaSyntaks
    && str_contains($s['avvist']['grunn'] ?? '', 'php -l navigator/verktoy/datamappe.php'), json_encode($s['avvist'] ?? null, JSON_UNESCAPED_UNICODE));
sjekk('--stille: én linje om avvisningen', substr_count(trim($u), "\n") === 0 && str_contains($u, 'tilganger.no-utrulling: avvist'), $u);
sjekk('current er uendret, og den avviste utgaven er slettet', basename((string) readlink("$ROT/current")) === $utg1 && count(scandir("$ROT/releases")) === $antall && kjorende() === $sha1);
webhook('push', push($shaSyntaks), $HEMMELIGHET);
[$k, $u] = utrull('kjor', '--stille');
sjekk('samme commit igjen: ikke prøvd på nytt, og --stille skriver ingenting', $k === 0 && trim($u) === '' && ($s = status())['avvist']['sha'] === $shaSyntaks, $u);
$r = hent('GET', '/api/utrulling', ['X-Oppdater-Nokkel: ' . $STATUSNOKKEL]);
sjekk('statussiden: iOrden false med den avviste commit-en', ($r['json']['iOrden'] ?? null) === false && ($r['json']['avvist']['sha'] ?? '') === $shaSyntaks, $r['kropp']);

echo "commit som feiler røyktesten før byttet\n";
$idx = file_get_contents("$ARB/navigator/api/index.php");
$shaRok = commit('API-et feiler', ['navigator/verktoy/datamappe.php' => file_get_contents("$REPO/navigator/verktoy/datamappe.php"),
    'navigator/api/index.php' => str_replace("    \$D = data();\n", "    \$D = data();\n    if (\$navn === 'omrader') {\n        throw new RuntimeException('test');\n    }\n", $idx)]);
webhook('push', push($shaRok), $HEMMELIGHET);
$linjerFor = substr_count((string) @file_get_contents("$TILSTAND/ko/.webhook-avvist.logg"), "\n");
[$k, $u] = utrull('kjor');
$s = status();
sjekk('røyktesten med php -S skriver ikke i den ekte kømappa (den har sin egen, midlertidige tilstandsmappe)',
    substr_count((string) @file_get_contents("$TILSTAND/ko/.webhook-avvist.logg"), "\n") === $linjerFor && glob("$TILSTAND/ko/*") === []);
sjekk('avvist med røyktesten (php -S) i grunnen', $k === 1 && ($s['avvist']['sha'] ?? '') === $shaRok && str_contains($s['avvist']['grunn'] ?? '', 'røyktest med php -S: /api/omrader gir 500'),
    json_encode($s['avvist'] ?? null, JSON_UNESCAPED_UNICODE));
sjekk('current er uendret', basename((string) readlink("$ROT/current")) === $utg1 && kjorende() === $sha1);
$roller = file_get_contents("$ARB/navigator/api/roller.php");
$shaRoller = commit('Egne roller feiler', ['navigator/api/index.php' => $idx,
    'navigator/api/roller.php' => preg_replace('/(function roller_kjor\(array \$deler, string \$metode\): void\n\{\n)/', "\$1    throw new RuntimeException('test');\n", $roller, 1)]);
webhook('push', push($shaRoller), $HEMMELIGHET);
[$k, $u] = utrull('kjor');
$s = status();
sjekk('Egne roller feiler (/api/konto gir 500): avvist med røyktesten', $k === 1 && ($s['avvist']['sha'] ?? '') === $shaRoller
    && str_contains($s['avvist']['grunn'] ?? '', '/api/konto gir 500') && kjorende() === $sha1, json_encode($s['avvist'] ?? null, JSON_UNESCAPED_UNICODE));
commit('Egne roller virker igjen', ['navigator/api/roller.php' => $roller]);

echo "commit som feiler røyktesten etter byttet (CSP på serveren) og tilbakerulling\n";
$html = file_get_contents("$ARB/navigator/index.html");
preg_match('~<script>(.*?)</script>~s', $html, $sk);
$nyttSkript = $sk[1] . '/* ny */';
$gmlHash = "'sha256-" . base64_encode(hash('sha256', $sk[1], true)) . "'";
$nyHash = "'sha256-" . base64_encode(hash('sha256', $nyttSkript, true)) . "'";
$filer = ['navigator/api/index.php' => $idx, 'navigator/index.html' => str_replace("<script>{$sk[1]}</script>", "<script>$nyttSkript</script>", $html)];
foreach (['.htaccess', 'nginx.conf.eksempel', 'router.php'] as $f) {
    $filer["navigator/$f"] = str_replace($gmlHash, $nyHash, file_get_contents("$ARB/navigator/$f"));
}
$shaCsp = commit('Nytt temaskript (ny CSP-hash)', $filer);
webhook('push', push($shaCsp), $HEMMELIGHET);
[$k, $u] = utrull('kjor');
$s = status();
sjekk('tilbakerullet (kode 1): CSP-hodet fra serveren stemmer ikke med den nye index.html', $k === 1 && ($s['sisteForsok']['resultat'] ?? '') === 'tilbakerullet'
    && ($s['avvist']['sha'] ?? '') === $shaCsp && str_contains($s['sisteForsok']['melding'] ?? '', 'CSP-hodet fra serveren'), ($s['sisteForsok']['melding'] ?? '') . "\n" . $u);
sjekk('current og webserveren er tilbake på forrige utgave', basename((string) readlink("$ROT/current")) === $utg1 && kjorende() === $sha1
    && str_contains($s['sisteForsok']['melding'] ?? '', "Rullet tilbake til $utg1."));
// Driftsansvarlig retter CSP-hashen i serverens konfig og prøver igjen med --tving.
file_put_contents("$TMP/server-csp.txt", str_replace($gmlHash, $nyHash, file_get_contents("$TMP/server-csp.txt")));
[$k, $u] = utrull('kjor');
sjekk('uten --tving: den tilbakerullede commit-en prøves ikke igjen', $k === 0 && basename((string) readlink("$ROT/current")) === $utg1, $u);
[$k, $u] = utrull('kjor', '--tving');
$utgCsp = basename((string) readlink("$ROT/current"));
sjekk('med --tving etter at serveren er rettet: utrullet', $k === 0 && (status()['sisteForsok']['resultat'] ?? '') === 'utrullet' && kjorende() === $shaCsp
    && str_contains(hent('GET', '/')['hoder']['content-security-policy'] ?? '', $nyHash), $u);
sjekk('avvisningen er borte', empty(status()['avvist']));

echo "glemt omstart (serveren kjører den gamle koden etter byttet)\n";
endre_konfig(static function (array $k): array {
    $k['etterBytte'] = [];
    $k['rokTidsavbrudd'] = 2;
    return $k;
});
$shaOm = commit('Endring uten omstart', ['navigator/assets/merke-2.txt' => "utgave 2\n"]);
webhook('push', push($shaOm), $HEMMELIGHET);
[$k, $u] = utrull('kjor');
$s = status();
sjekk('tilbakerullet: statussiden viser den gamle commit-en (OPcache)', $k === 1 && ($s['sisteForsok']['resultat'] ?? '') === 'tilbakerullet'
    && str_contains($s['sisteForsok']['melding'] ?? '', 'OPcache') && basename((string) readlink("$ROT/current")) === $utgCsp, $s['sisteForsok']['melding'] ?? $u);
endre_konfig(static function (array $k) use ($TMP): array {
    $k['etterBytte'] = ['bash ' . $TMP . '/omstart.sh'];
    $k['rokTidsavbrudd'] = 5;
    return $k;
});
[$k, $u] = utrull('kjor', '--tving');
$utgOm = basename((string) readlink("$ROT/current"));
sjekk('med etterBytte på plass igjen og --tving: utrullet', $k === 0 && kjorende() === $shaOm, $u);

echo "delt/data med en symlenke, og venting på en datahenting\n";
// En webserver som er tatt over, bytter data/.htaccess med en symlenke til en fil som bare driftsbrukeren kan skrive i.
file_put_contents("$TMP/offer2.txt", "driftsbrukerens fil\n");
chmod("$TMP/offer2.txt", 0600);
unlink("$ROT/delt/data/.htaccess");
symlink("$TMP/offer2.txt", "$ROT/delt/data/.htaccess");
// Og en datahenting pågår (oppdateringssiden holder låsen sin): utrulleren venter før byttet og etterBytte.
$hLas = fopen("$LAGRING/oppdatering.laas", 'c');
flock($hLas, LOCK_EX);
sjekk('statussiden: «datahentingPagar» true mens hentingen holder låsen',
    (hent('GET', '/api/utrulling', ['X-Oppdater-Nokkel: ' . $STATUSNOKKEL])['json']['datahentingPagar'] ?? null) === true);
endre_konfig(static function (array $k): array {
    $k['ventPaDatahenting'] = 2;
    return $k;
});
$shaData = commit('Ny data/.htaccess', ['navigator/data/.htaccess' => file_get_contents("$ARB/navigator/data/.htaccess") . "# endret igjen\n"]);
webhook('push', push($shaData), $HEMMELIGHET);
[$k, $u] = utrull('kjor');
flock($hLas, LOCK_UN);
fclose($hLas);
sjekk('utrulleren ventet på datahentingen (høyst ventPaDatahenting) før byttet, og rullet ut', $k === 0 && kjorende() === $shaData
    && str_contains($u, 'En datahenting pågår') && str_contains($u, 'bytter likevel'), $u);
sjekk('delt/data: symlenken er erstattet av fila fra git, og offerfila er urørt (0600)', !is_link("$ROT/delt/data/.htaccess")
    && str_contains((string) file_get_contents("$ROT/delt/data/.htaccess"), '# endret igjen')
    && file_get_contents("$TMP/offer2.txt") === "driftsbrukerens fil\n" && (fileperms("$TMP/offer2.txt") & 0777) === 0600);
$shaOm = $shaData;

echo "reserven uten webhook, og pingen med ?kode=1\n";
$shaRes = commit('Uten webhook', ['navigator/assets/merke-3.txt' => "utgave 3\n"]);
[$k, $u] = utrull('kjor');
sjekk('uten ønske i køen og før sjekkHvert: ingenting skjer', $k === 0 && kjorende() === $shaOm, $u);
endre_konfig(static function (array $k): array {
    $k['sjekkHvert'] = 1;
    return $k;
});
sleep(2);
[$k, $u] = utrull('kjor');
sjekk('etter sjekkHvert: reserven finner den nye commit-en og ruller den ut', $k === 0 && kjorende() === $shaRes && str_contains($u, 'reserve'), $u);
endre_konfig(static function (array $k): array {
    $k['sjekkHvert'] = 86400;
    return $k;
});
$shaPing = commit('Etter ping', ['navigator/assets/merke-4.txt' => "utgave 4\n"]);
$r = hent('HEAD', '/api/oppdater?kode=1', ['X-Oppdater-Nokkel: ' . $OPPDNOKKEL]);
sjekk('pingen med ?kode=1 (HEAD, ingen datahenting): 200 og et ønske i køen', $r['status'] === 200 && is_file("$TILSTAND/ko/sjekk.json"), (string) $r['status']);
$r = hent('GET', '/api/oppdater?kode=1', ['X-Oppdater-Nokkel: ' . $OPPDNOKKEL]);
sjekk('pingen med ?kode=1 (GET): «kode»: «sjekk lagt i kø» i svaret', ($r['json']['kode'] ?? '') === 'sjekk lagt i kø' && count(glob("$TILSTAND/ko/*.json")) === 1, $r['kropp']);
$r = hent('GET', '/api/oppdater?kode=1', ['X-Oppdater-Nokkel: feil']);
sjekk('pingen med feil nøkkel: 403, ingen nytt ønske', $r['status'] === 403 && !isset($r['json']['kode']));
[$k, $u] = utrull('kjor');
sjekk('utrulleren tar ønsket fra pingen og ruller ut', $k === 0 && kjorende() === $shaPing && str_contains($u, 'ønske fra ping'), $u);
$utgPing = basename((string) readlink("$ROT/current"));

echo "tilbake-kommandoen\n";
[$k, $u] = utrull('tilbake');
sjekk('tilbake: til forrige utgave (kode 0)', $k === 0 && kjorende() === $shaRes && (status()['sisteForsok']['resultat'] ?? '') === 'tilbake manuelt', $u);
sjekk('tilbake: commit-en det ble rullet tilbake fra, er avvist', (status()['avvist']['sha'] ?? '') === $shaPing);
[$k, $u] = utrull('status');
sjekk('tilbake: status melder avvik (main har en nyere commit enn den som kjører)', $k === 1 && (json_decode($u, true)['iOrden'] ?? null) === false, $u);
webhook('push', push($shaPing), $HEMMELIGHET);
[$k, $u] = utrull('kjor');
sjekk('kjor etter tilbake: rulles ikke ut på nytt uten en ny commit', $k === 0 && kjorende() === $shaRes, $u);
$eldst = array_values(array_filter(scandir("$ROT/releases"), static fn($f) => $f[0] !== '.'))[0];
$shaEldst = json_decode((string) file_get_contents("$ROT/releases/$eldst/.utgave.json"), true)['sha'];
[$k, $u] = utrull('tilbake', $eldst);
sjekk('tilbake <utgave>: til en bestemt (den eldste) utgave', $k === 0 && kjorende() === $shaEldst && basename((string) readlink("$ROT/current")) === $eldst, $u);
[$k, $u] = utrull('tilbake', 'finnes-ikke');
sjekk('tilbake til en utgave som ikke finnes: kode 1, ingen endring', $k === 1 && kjorende() === $shaEldst, $u);
endre_konfig(static function (array $k): array {
    $k['sjekkHvert'] = 1;
    return $k;
});
sleep(2);
[$k, $u] = utrull('kjor');
sjekk('to «tilbake» på rad: reserven ruller ikke ut igjen commit-en det først ble rullet tilbake fra', $k === 0 && kjorende() === $shaEldst
    && isset(status()['avvisteSha'][$shaPing]) && str_contains($u, 'er avvist før'), $u);
endre_konfig(static function (array $k): array {
    $k['sjekkHvert'] = 86400;
    return $k;
});
// Et mål som feiler røyktesten (som nginx uten den gamle CSP-hashen): tilbake avbrytes, og utgaven som kjørte, beholdes.
$csp = file_get_contents("$TMP/server-csp.txt");
file_put_contents("$TMP/server-csp.txt", str_replace($nyHash, "'sha256-ingen'", $csp));
$forTilbake = basename((string) readlink("$ROT/current"));
$mal = array_values(array_filter(scandir("$ROT/releases"), static fn($f) => $f[0] !== '.' && $f !== $forTilbake));
[$k, $u] = utrull('tilbake', end($mal));
sjekk('tilbake til et mål som feiler røyktesten: kode 1, avbrutt, current uendret', $k === 1 && basename((string) readlink("$ROT/current")) === $forTilbake
    && str_contains(status()['sisteForsok']['melding'] ?? '', 'er avbrutt'), $u);
file_put_contents("$TMP/server-csp.txt", $csp);
$shaEtter = commit('Ny commit etter tilbakerulling', ['navigator/assets/merke-5.txt' => "utgave 5\n"]);
webhook('push', push($shaEtter), $HEMMELIGHET);
[$k, $u] = utrull('kjor');
sjekk('en ny commit på main etter tilbakerullingen rulles ut', $k === 0 && kjorende() === $shaEtter && empty(status()['avvist']), $u);

echo "tilbakespoling av grenen\n";
git($ARB, 'push', '-q', '--force', 'origin', "$shaRes:refs/heads/main");
webhook('push', push($shaRes), $HEMMELIGHET);
[$k, $u] = utrull('kjor');
sjekk('main spolt tilbake: avvist (ikke en etterkommer)', $k === 1 && str_contains(status()['avvist']['grunn'] ?? '', 'ikke en etterkommer') && kjorende() === $shaEtter, $u);
[$k, $u] = utrull('kjor', '--tving', '--tillat-tilbakespoling');
sjekk('med --tillat-tilbakespoling: utrullet', $k === 0 && kjorende() === $shaRes, $u);
git($ARB, 'push', '-q', '--force', 'origin', "$shaEtter:refs/heads/main");
[$k, $u] = utrull('kjor', '--tving');
sjekk('main tilbake til siste commit: utrullet', $k === 0 && kjorende() === $shaEtter, $u);

echo "sjekkene i GitHub (krevGronneSjekker)\n";
file_put_contents("$TMP/api.php", <<<'PHP'
<?php
$sti = explode('?', $_SERVER['REQUEST_URI'], 2)[0];
file_put_contents(getenv('TEST_API') . '.logg', $sti . ' ' . ($_SERVER['HTTP_AUTHORIZATION'] ?? '-') . "\n", FILE_APPEND);
if (!preg_match('~^/repos/test/navigator/commits/([0-9a-f]{40})/check-runs\z~', $sti)) {
    http_response_code(404);
    echo '{"message":"Not Found"}';
    return true;
}
header('Content-Type: application/json');
readfile(getenv('TEST_API'));
return true;
PHP);
$api = proc_open([PHP_BINARY, '-S', "127.0.0.1:$APIPORT", "$TMP/api.php"], [0 => ['file', '/dev/null', 'r'], 1 => ['file', "$TMP/api-server.logg", 'a'], 2 => ['file', "$TMP/api-server.logg", 'a']],
    $ror, $TMP, array_merge(getenv(), ['TEST_API' => "$TMP/sjekker.json"]));
file_put_contents("$TMP/api.pid", (string) proc_get_status($api)['pid']);
usleep(500000);
endre_konfig(static function (array $k) use ($APIPORT): array {
    $k['github']['krevGronneSjekker'] = true;
    $k['github']['api'] = "http://127.0.0.1:$APIPORT";
    $k['github']['token'] = 'github_pat_test';
    return $k;
});
$run = static fn(string $navn, string $status, ?string $konkl) => ['name' => $navn, 'status' => $status, 'conclusion' => $konkl];
file_put_contents("$TMP/sjekker.json", json_encode(['total_count' => 2, 'check_runs' => [$run('php', 'completed', 'success'), $run('nettleser', 'in_progress', null)]]));
$shaCi = commit('Venter på CI', ['navigator/assets/merke-6.txt' => "utgave 6\n"]);
webhook('push', push($shaCi), $HEMMELIGHET);
[$k, $u] = utrull('kjor');
sjekk('sjekkene er ikke ferdige: «venter på sjekker», ikke rullet ut', $k === 0 && (status()['sisteForsok']['resultat'] ?? '') === 'venter på sjekker' && kjorende() === $shaEtter, $u);
sjekk('GitHub-API-et ble spurt om commit-en, med tokenet', str_contains((string) @file_get_contents("$TMP/sjekker.json.logg"), "/repos/test/navigator/commits/$shaCi/check-runs Bearer github_pat_test"));
file_put_contents("$TMP/sjekker.json", json_encode(['total_count' => 2, 'check_runs' => [$run('php', 'completed', 'success'), $run('nettleser', 'completed', 'failure')]]));
[$k, $u] = utrull('kjor', '--tving');
sjekk('en rød sjekk: avvist med navnet på sjekken', $k === 1 && str_contains(status()['avvist']['grunn'] ?? '', 'nettleser (failure)') && kjorende() === $shaEtter, $u);
file_put_contents("$TMP/sjekker.json", json_encode(['total_count' => 2, 'check_runs' => [$run('php', 'completed', 'success'), $run('nettleser', 'completed', 'success')]]));
$shaGronn = commit('Grønn CI', ['navigator/assets/merke-7.txt' => "utgave 7\n"]);
webhook('push', push($shaGronn), $HEMMELIGHET);
[$k, $u] = utrull('kjor');
sjekk('alle sjekkene grønne: utrullet', $k === 0 && kjorende() === $shaGronn, $u);
endre_konfig(static function (array $k): array {
    $k['github']['krevGronneSjekker'] = false;
    return $k;
});

echo "lås, opprydding og status\n";
$las = fopen("$TILSTAND/utrulling.laas", 'c');
flock($las, LOCK_EX);
$shaLas = commit('Mens låsen holdes', ['navigator/assets/merke-8.txt' => "utgave 8\n"]);
webhook('push', push($shaLas), $HEMMELIGHET);
[$k, $u] = utrull('kjor');
sjekk('en annen utrulling holder låsen: kode 0, ingenting endret, ønsket ligger fortsatt i køen', $k === 0 && str_contains($u, 'En annen utrulling kjører')
    && kjorende() === $shaGronn && count(glob("$TILSTAND/ko/*.json")) === 1, $u);
flock($las, LOCK_UN);
fclose($las);
[$k, $u] = utrull('kjor');
sjekk('når låsen er ledig: utrullet', $k === 0 && kjorende() === $shaLas, $u);
$utgaver = array_values(array_filter(scandir("$ROT/releases"), static fn($f) => $f[0] !== '.'));
sjekk('høyst «behold» (3) utgaver i releases/, og ingen halvferdige', count($utgaver) <= 3 && count(glob("$ROT/releases/.ny-*")) === 0, implode(', ', $utgaver));
sjekk('det bare repoet har grenen fra «GitHub»', sha("$ROT/repo.git", 'refs/remotes/origin/main') === $shaLas);
$m = hent('GET', '/api/meta');
sjekk('etter alle utrullingene: dataene og .aktiv er urørt', ($m['json']['generert'] ?? '') === $MERKE && trim((string) file_get_contents("$ROT/delt/data/.aktiv")) === $V
    && is_file("$ROT/delt/data/$V/tjenester.json"));
sjekk('etter alle utrullingene: lagringen og konfig/roller.php er urørt', file_get_contents("$LAGRING/kontoer/vakt.json") === $VAKT
    && str_contains((string) file_get_contents("$ROT/delt/konfig/roller.php"), $OPPDNOKKEL));
[$k, $u] = utrull('status');
$j = json_decode($u, true);
sjekk('status til slutt: iOrden (kode 0)', $k === 0 && ($j['iOrden'] ?? null) === true && ($j['gjeldende']['sha'] ?? '') === $shaLas, $u);
$r = hent('GET', '/api/utrulling', ['X-Oppdater-Nokkel: ' . $OPPDNOKKEL]);
sjekk('statussiden til slutt: iOrden', ($r['json']['iOrden'] ?? null) === true && ($r['json']['iKo'] ?? -1) === 0, $r['kropp']);
[$k, $u] = kjor([PHP_BINARY, "$ROT/current/navigator/verktoy/utrull.php", 'kjor', '--ukjent']);
sjekk('ukjent valg: kode 2', $k === 2, $u);

echo "\n$ok ok, $feil feil\n";
exit($feil === 0 ? 0 : 1);
