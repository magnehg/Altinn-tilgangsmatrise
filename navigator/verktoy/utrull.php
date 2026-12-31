<?php
/**
 * tilganger.no – utrulleren: henter ny kode fra GitHub og bytter utgave. Kommandolinje, kjøres av driftsbrukeren
 * (for eksempel «deploy»), aldri av webserveren. Se INSTALL.md, «Automatisk oppdatering fra GitHub».
 *
 *   php utrull.php kjor [--tving] [--tillat-tilbakespoling] [--stille]
 *       Fra cron hvert minutt eller fra systemd. Leser køen fra webhooken (api/github.php) og pingen (?kode=1). Er køen
 *       tom, ser den likevel selv etter ny commit på grenen når det er gått sjekkHvert sekunder siden sist (reserven).
 *       Finnes en ny commit, og den er en etterkommer av den som kjører, lages en ny utgave i releases/, utgaven
 *       sjekkes (php -l, krevde filer, CSP-hashen, røyktest med php -S), symlenken «current» byttes atomisk,
 *       kommandoene i etterBytte kjøres (tømmer OPcache), og røyktesten går over HTTP mot den ekte adressen. Feiler
 *       den, rulles det tilbake til forrige utgave. Commit-en som ble avvist eller rullet tilbake, prøves ikke igjen før
 *       det kommer en ny commit (eller med --tving).
 *       --tving: se etter ny kode nå, og prøv også en commit som er avvist før.
 *       --tillat-tilbakespoling: rull ut også når den nye commit-en ikke er en etterkommer av den som kjører.
 *       --stille: skriv bare noe når det skjer noe nytt (en utrulling, eller en ny feil), så cron bare sender e-post da.
 *   php utrull.php status          statusen som JSON og utgavene i releases/ (kode 0 når «iOrden» er sann, ellers 1)
 *   php utrull.php tilbake [utgave] [--tving]
 *       Bytt til forrige utgave (eller den som er oppgitt) med etterBytte og røyktest. Feiler røyktesten, byttes det
 *       tilbake til utgaven som kjørte (med --tving blir den stående likevel). Commit-en det ble rullet tilbake fra,
 *       rulles ikke ut igjen før det kommer en ny commit på grenen (også etter flere «tilbake» på rad).
 *   php utrull.php sjekk           sjekker konfig, mapper, rettigheter og kontakten med GitHub uten å endre noe
 *   php utrull.php installer --fra <git-utsjekk> --rot <mappe> --tilstand <mappe> --kilde <url> --repo <eier/navn>
 *                            [--adresse https://<vert>/] [--bruker deploy] [--webgruppe www-data] [--gren main]
 *                            [--ssh-nokkel <fil>] [--etter-bytte '<kommando>'] [--tving]
 *       Første gang (som root): går fra en vanlig git-utsjekk til releases/current-oppsettet uten å miste data/,
 *       konfig/ eller lagringen. Utsjekken røres ikke. Som root kjører installeren bare fra en kopi eid av root
 *       (se INSTALL.md), og bare mappene, eierne og kopien av data/ og konfig/ gjøres som root: git, den første
 *       utgaven og sjekkene gjøres som driftsbrukeren (runuser).
 *
 * kjor og tilbake kjøres bare av brukeren som eier rot (driftsbrukeren), aldri av root eller webserveren.
 *   php utrull.php hjelp
 * Felles valg: --konfig <fil> (standard konfig/utrulling.php ved siden av verktoy/, eller DATANAVIGATOR_UTRULLING).
 *
 * Mappene (under rot):
 *   releases/<tid>-<sha>/   én utgave per commit (git archive), med .utgave.json. Endres aldri etter at den er laget.
 *   current -> releases/…   symlenken webserveren peker på (DocumentRoot/root er <rot>/current/navigator)
 *   delt/data/              datafilene, versjonsmappene .v-* og .aktiv (navigator/data i hver utgave peker hit)
 *   delt/konfig/            roller.php og utrulling.php (symlenket inn i navigator/konfig/ i hver utgave; rediger dem her)
 *   repo.git/               bart git-repo som koden hentes til
 * Tilstanden (kø, status, lås og logg) ligger i en egen mappe utenfor webroten, se konfig/utrulling.php.eksempel.
 * Utgangskoder: 0 i orden (eller ingenting å gjøre), 1 feil, avvist eller tilbakerullet, 2 feil i argumentene.
 */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

require_once __DIR__ . '/utrulling-felles.php';

const UT_BRUK = 'Bruk: php utrull.php kjor [--tving] [--tillat-tilbakespoling] [--stille] | status | tilbake [utgave] [--tving] | sjekk
       | installer --fra <utsjekk> --rot <mappe> --tilstand <mappe> --kilde <url> --repo <eier/navn> [--adresse <url>]
                   [--bruker deploy] [--webgruppe www-data] [--gren main] [--ssh-nokkel <fil>] [--etter-bytte <kommando>] [--tving]
       | hjelp      (felles: --konfig <fil>)';

// Filene en utgave må ha (relativt til utgaven). Kan erstattes med krevdeFiler i konfig.
const UT_KREVDE_FILER = [
    'navigator/index.html', 'navigator/side.php', 'navigator/.htaccess', 'navigator/router.php', 'navigator/nginx.conf.eksempel',
    'navigator/api/.htaccess', 'navigator/api/index.php', 'navigator/api/oppdater.php', 'navigator/api/roller.php', 'navigator/api/innlogging.php', 'navigator/api/varsler.php', 'navigator/api/innhold.php', 'navigator/api/om-tekst.json', 'navigator/api/sprak.php',
    'navigator/api/github.php', 'navigator/api/utrulling.php', 'navigator/api/oppfrisk.php', 'navigator/assets/app.js', 'navigator/assets/adresse.js', 'navigator/assets/logoer.js',
    'navigator/assets/app.css', 'navigator/assets/oppfrisk.js',
    'navigator/data/.htaccess', 'navigator/data/meta.json', 'navigator/konfig/.htaccess', 'navigator/verktoy/.htaccess',
    'navigator/verktoy/datamappe.php', 'navigator/verktoy/statuser.php', 'navigator/verktoy/bygg-data-lib.php', 'navigator/verktoy/utrull.php',
    'navigator/verktoy/utrulling-felles.php',
];

final class UtFeil extends RuntimeException
{
}

/* ---------- utskrift og logg ---------- */

function ut_k(?array $sett = null): array
{
    static $k = [];
    if ($sett !== null) {
        $k = $sett;
    }
    return $k;
}

function ut_stille(?bool $sett = null): bool
{
    static $s = false;
    if ($sett !== null) {
        $s = $sett;
    }
    return $s;
}

function ut_loggfil(array $k): string
{
    return $k['logg'] !== '' ? $k['logg'] : $k['tilstand'] . '/logg/utrulling.logg';
}

/** Skriver til loggen (roteres ved 1 MB) og til skjermen (ikke med --stille). */
function ut_logg(string $tekst): void
{
    $k = ut_k();
    if (!ut_stille()) {
        echo $tekst, "\n";
    }
    if (($k['tilstand'] ?? '') === '') {
        return;
    }
    $fil = ut_loggfil($k);
    if (!is_dir(dirname($fil))) {
        @mkdir(dirname($fil), 0750, true);
    }
    if (@filesize($fil) > 1048576) {
        @rename($fil, $fil . '.1');
    }
    $linjer = '';
    foreach (explode("\n", rtrim($tekst, "\n")) as $l) {
        $linjer .= gmdate('Y-m-d\TH:i:s\Z') . ' [' . getmypid() . '] ' . $l . "\n";
    }
    @file_put_contents($fil, $linjer, FILE_APPEND | LOCK_EX);
}

function ut_skriv_status(array $k, array $s): void
{
    if (!utr_skriv_atomisk(utr_statusfil($k), json_encode($s, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT) . "\n", 0640)) {
        throw new UtFeil('Kan ikke skrive statusfila ' . utr_statusfil($k) . '.');
    }
}

/* ---------- prosesser ---------- */

/**
 * Kjører en kommando (en liste, uten skall) og gir [utgangskode, stdout, stderr]. Valg: cwd, env (legges til miljøet),
 * tid (sekunder før prosessen drepes; kode 124), inn (stdin).
 */
function ut_prosess(array $kommando, array $valg = []): array
{
    $env = array_merge(getenv(), $valg['env'] ?? []);
    $p = @proc_open($kommando, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $ror, $valg['cwd'] ?? null, $env);
    if (!is_resource($p)) {
        return [127, '', 'Kunne ikke starte ' . $kommando[0]];
    }
    fwrite($ror[0], (string) ($valg['inn'] ?? ''));
    fclose($ror[0]);
    stream_set_blocking($ror[1], false);
    stream_set_blocking($ror[2], false);
    $ut = ['', ''];
    $frist = microtime(true) + (float) ($valg['tid'] ?? 300);
    while (true) {
        $les = array_filter([1 => $ror[1], 2 => $ror[2]], static fn($r) => !feof($r));
        if ($les === []) {
            break;
        }
        $igjen = $frist - microtime(true);
        if ($igjen <= 0) {
            proc_terminate($p, 9);
            fclose($ror[1]);
            fclose($ror[2]);
            proc_close($p);
            return [124, $ut[0], $ut[1] . "\nTidsavbrudd etter " . (int) ($valg['tid'] ?? 300) . ' s.'];
        }
        $s = $e = null;
        $r = array_values($les);
        if (@stream_select($r, $s, $e, 0, (int) (min(0.5, $igjen) * 1e6)) === false) {
            break;
        }
        foreach ($r as $strom) {
            $biter = (string) fread($strom, 65536);
            $ut[$strom === $ror[1] ? 0 : 1] .= $biter;
        }
    }
    fclose($ror[1]);
    fclose($ror[2]);
    return [proc_close($p), $ut[0], $ut[1]];
}

function ut_php(array $k): string
{
    return (string) $k['php'] !== '' ? (string) $k['php'] : PHP_BINARY;
}

/** known_hosts for henting over SSH: sshKnownHosts, ellers known_hosts ved siden av sshNokkel. Tom uten sshNokkel. */
function ut_known_hosts(array $k): string
{
    if ((string) $k['sshKnownHosts'] !== '') {
        return (string) $k['sshKnownHosts'];
    }
    return (string) $k['sshNokkel'] !== '' ? dirname((string) $k['sshNokkel']) . '/known_hosts' : '';
}

/**
 * Miljøet for git. Med sshNokkel: BatchMode og StrictHostKeyChecking=yes (aldri spørsmål om passord, og en ukjent
 * vertsnøkkel avvises), og known_hosts oppgis med full sti, så det ikke avhenger av hjemmemappa til brukeren (en
 * systembruker kan ha /nonexistent).
 */
function ut_git_env(array $k): array
{
    $env = ['GIT_TERMINAL_PROMPT' => '0', 'LC_ALL' => 'C', 'GIT_ASKPASS' => '/bin/true'];
    if ((string) $k['sshNokkel'] !== '') {
        $env['GIT_SSH_COMMAND'] = 'ssh -i ' . escapeshellarg((string) $k['sshNokkel']) . ' -o IdentitiesOnly=yes -o BatchMode=yes'
            . ' -o StrictHostKeyChecking=yes -o UserKnownHostsFile=' . escapeshellarg(ut_known_hosts($k));
    }
    return $env;
}

/** git mot det bare repoet (som driftsbrukeren, som eier det). */
function ut_git(array $k, array $args, int $tid = 180): array
{
    return ut_prosess(array_merge([(string) $k['git'], '-C', (string) $k['repo']], $args), ['env' => ut_git_env($k), 'tid' => $tid]);
}

/** Kortet ned og på én linje (til status, logg og e-post fra cron). */
function ut_kort(string $tekst, int $maks = 600): string
{
    $tekst = trim(preg_replace('/\s*\n\s*/', ' ', $tekst) ?? $tekst);
    return mb_strlen($tekst) > $maks ? mb_substr($tekst, 0, $maks) . ' …' : $tekst;
}

/* ---------- filer og mapper ---------- */

/** Sletter en mappe med innhold, uten å følge symlenker. */
function ut_fjern(string $sti): void
{
    if (is_link($sti) || is_file($sti)) {
        @unlink($sti);
        return;
    }
    if (!is_dir($sti)) {
        return;
    }
    foreach (scandir($sti) ?: [] as $f) {
        if ($f !== '.' && $f !== '..') {
            ut_fjern("$sti/$f");
        }
    }
    @rmdir($sti);
}

function ut_releases(array $k): string
{
    return $k['rot'] . '/releases';
}

/** Navnet på utgaven «current» peker på, eller null. */
function ut_gjeldende_navn(array $k): ?string
{
    $mal = @readlink($k['rot'] . '/current');
    if (!is_string($mal)) {
        return null;
    }
    $navn = basename($mal);
    return preg_match(UTR_UTGAVE_RE, $navn) && is_dir(ut_releases($k) . '/' . $navn) ? $navn : null;
}

/** Utgavene i releases/, eldste først. */
function ut_utgaver(array $k): array
{
    $ut = [];
    foreach (scandir(ut_releases($k)) ?: [] as $f) {
        if (preg_match(UTR_UTGAVE_RE, $f) && is_dir(ut_releases($k) . "/$f") && !is_link(ut_releases($k) . "/$f")) {
            $ut[] = $f;
        }
    }
    sort($ut);
    return $ut;
}

function ut_info(array $k, string $navn): ?array
{
    return utr_utgave_info(ut_releases($k) . '/' . $navn);
}

/* ---------- HTTP ---------- */

/**
 * En HTTP-forespørsel uten mellomtjener. Med 'koble' i konfig kobles det til den IP-adressen (som curl --resolve), med
 * vertsnavnet i Host og SNI. Gir ['status', 'hoder' (små bokstaver), 'kropp', 'json'].
 */
function ut_http(array $k, string $url, string $metode = 'GET', array $hoder = [], ?string $kropp = null, int $tid = 15, bool $brukKoble = true): array
{
    $u = parse_url($url);
    if (!is_array($u) || !isset($u['scheme'], $u['host'])) {
        return ['status' => 0, 'hoder' => [], 'kropp' => '', 'json' => null, 'feil' => 'ugyldig adresse'];
    }
    $vert = $u['host'];
    $koble = $brukKoble ? (string) $k['koble'] : '';
    if ($koble !== '') {
        $hoder[] = 'Host: ' . $vert . (isset($u['port']) ? ':' . $u['port'] : '');
        $url = $u['scheme'] . '://' . (str_contains($koble, ':') ? "[$koble]" : $koble) . (isset($u['port']) ? ':' . $u['port'] : '')
            . ($u['path'] ?? '/') . (isset($u['query']) ? '?' . $u['query'] : '');
    }
    $hoder[] = 'User-Agent: navigatoren-utrulling';
    $ssl = ['verify_peer' => true, 'verify_peer_name' => true, 'peer_name' => $vert, 'SNI_enabled' => true];
    if ((string) $k['ca'] !== '') {
        $ssl['cafile'] = (string) $k['ca'];
    }
    $http = ['method' => $metode, 'header' => implode("\r\n", $hoder), 'ignore_errors' => true, 'timeout' => $tid,
        'follow_location' => 0];
    if ($kropp !== null) {
        $http['content'] = $kropp;
    }
    $ctx = stream_context_create(['http' => $http, 'ssl' => $ssl]);
    $svar = @file_get_contents($url, false, $ctx);
    $linjer = function_exists('http_get_last_response_headers') ? (http_get_last_response_headers() ?? []) : ($http_response_header ?? []);
    $status = 0;
    $h = [];
    foreach ($linjer as $linje) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $linje, $m)) {
            $status = (int) $m[1];
            $h = [];
        } elseif (str_contains($linje, ':')) {
            [$n, $v] = explode(':', $linje, 2);
            $h[strtolower(trim($n))] = trim($v);
        }
    }
    $tekst = is_string($svar) ? $svar : '';
    $feil = $status === 0 ? (error_get_last()['message'] ?? 'ingen kontakt') : null;
    return ['status' => $status, 'hoder' => $h, 'kropp' => $tekst, 'json' => $tekst !== '' ? json_decode($tekst, true) : null, 'feil' => $feil];
}

/** Kort tekst om et svar til feilmeldingene: feltet «feil» fra JSON, ellers ingenting (ikke HTML-feilsider). */
function ut_svar_tekst(array $r): string
{
    if (is_array($r['json']) && isset($r['json']['feil'])) {
        return ' «' . ut_kort((string) $r['json']['feil'], 150) . '»';
    }
    return $r['status'] === 0 ? ' (' . ut_kort((string) $r['feil'], 150) . ')' : '';
}

/* ---------- sjekkene før byttet ---------- */

/** Hashene ('sha256-…') av de innebygde skriptene i index.html, som CSP må tillate. */
function ut_csp_hasher(string $indexHtml): array
{
    preg_match_all('~<script>(.*?)</script>~s', $indexHtml, $m);
    return array_map(static fn($t) => "'sha256-" . base64_encode(hash('sha256', $t, true)) . "'", $m[1]);
}

/** Sjekker en utgave før byttet. Gir en liste med feil (tom når alt er i orden). */
function ut_sjekk_utgave(array $k, string $mappe, string $sha): array
{
    $feil = [];
    $krevde = $k['krevdeFiler'] !== [] ? $k['krevdeFiler'] : UT_KREVDE_FILER;
    foreach ($krevde as $f) {
        if (!is_file("$mappe/$f")) {
            $feil[] = "mangler $f";
        }
    }
    // php -l på alle PHP-filene (også eksemplene i konfig/). Én fil om gangen: eldre PHP sjekker bare den første.
    $php = ut_php($k);
    $filer = [];
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($mappe, FilesystemIterator::SKIP_DOTS));
    foreach ($it as $fil) {
        $sti = $fil->getPathname();
        if ($fil->isFile() && !$fil->isLink() && preg_match('/\.php(\.eksempel)?$/', $sti)) {
            $filer[] = $sti;
        }
    }
    sort($filer);
    foreach ($filer as $sti) {
        [$kode, $ut, $err] = ut_prosess([$php, '-n', '-d', 'display_errors=1', '-l', $sti], ['tid' => 60]);
        if ($kode !== 0) {
            $feil[] = 'php -l ' . substr($sti, strlen($mappe) + 1) . ': ' . ut_kort(trim($ut . "\n" . $err), 300);
        }
    }
    // CSP: hashen av det innebygde skriptet i index.html må stå i .htaccess, nginx.conf.eksempel og router.php.
    $html = (string) @file_get_contents("$mappe/navigator/index.html");
    $hasher = ut_csp_hasher($html);
    if ($hasher === []) {
        $feil[] = 'index.html har ikke det innebygde skriptet (temaet)';
    }
    foreach (['.htaccess', 'nginx.conf.eksempel', 'router.php'] as $f) {
        $tekst = (string) @file_get_contents("$mappe/navigator/$f");
        foreach ($hasher as $h) {
            if (!str_contains($tekst, $h)) {
                $feil[] = "CSP-hashen $h for skriptet i index.html står ikke i navigator/$f";
            }
        }
    }
    if ($feil !== []) {
        return $feil; // røyktesten trenger ikke kjøres når filene alt er feil
    }
    // Den nye utrulleren må kunne starte, ellers kan ikke neste utrulling rette opp.
    [$kode, $ut] = ut_prosess([$php, "$mappe/navigator/verktoy/utrull.php", 'hjelp'], ['tid' => 30]);
    if ($kode !== 0 || !str_contains($ut, 'utrull.php')) {
        $feil[] = 'den nye utrull.php starter ikke: ' . ut_kort($ut, 300);
    }
    return array_merge($feil, ut_rok_lokal($k, $mappe, $sha));
}

function ut_ledig_port(): int
{
    $s = @stream_socket_server('tcp://127.0.0.1:0', $nr, $tekst);
    if ($s === false) {
        throw new UtFeil('Finner ingen ledig port for røyktesten: ' . $tekst);
    }
    $navn = stream_socket_get_name($s, false);
    fclose($s);
    return (int) substr((string) strrchr((string) $navn, ':'), 1);
}

/**
 * Røyktesten før byttet: starter PHPs innebygde server (php -S) med utgavens router.php på en ledig port og sjekker
 * forsiden, API-et, Egne roller, oppdateringssiden, webhooken og statussiden. Dataene er de delte (data/ peker på
 * delt/data), men de leses bare.
 *
 * Røyktesten kjører som driftsbrukeren og skal ikke skrive noe der webserveren kan skrive: den får en tom konfig for
 * Egne roller (ingen hemmeligheter, ingen lagring) og en egen, midlertidig tilstandsmappe (med kø og webhook-logg) i
 * stedet for den ekte. Ellers kunne en webserver som er tatt over, legge en symlenke i kømappa og få driftsbrukeren
 * til å skrive i filer den ikke skal.
 */
function ut_rok_lokal(array $k, string $mappe, string $sha): array
{
    $port = ut_ledig_port();
    $tmp = sys_get_temp_dir() . '/navigator-utrull-rok-' . getmypid() . '-' . bin2hex(random_bytes(8));
    if (!@mkdir($tmp, 0700) || !@mkdir("$tmp/tilstand", 0700) || !@mkdir("$tmp/tilstand/ko", 0700)) {
        ut_fjern($tmp);
        return ['røyktest: kan ikke lage en midlertidig mappe i ' . sys_get_temp_dir()];
    }
    // Ingen hemmeligheter fra roller.php i røyktesten, og lagringen til Egne roller i den midlertidige mappa (php -S er
    // utviklingsmodus, som ellers ville laget navigator/lagring i utgaven).
    file_put_contents("$tmp/roller.php", "<?php\nreturn ['lagring' => " . var_export("$tmp/lagring", true) . "];\n");
    file_put_contents("$tmp/utrulling.php", "<?php\n\$k = require " . var_export((string) $k['_konfigsti'], true) . ";\n"
        . "\$k['tilstand'] = " . var_export("$tmp/tilstand", true) . ";\nreturn \$k;\n");
    $logg = "$tmp/php-s.logg";
    // Uten filcache: røyktesten skal ikke lage data/.cache med feil eier.
    $env = array_merge(getenv(), ['DATANAVIGATOR_KONFIG' => "$tmp/roller.php", 'DATANAVIGATOR_UTRULLING' => "$tmp/utrulling.php",
        'DATANAVIGATOR_FILCACHE' => 'av']);
    $p = proc_open([ut_php($k), '-S', "127.0.0.1:$port", '-t', "$mappe/navigator", "$mappe/navigator/router.php"],
        [0 => ['file', '/dev/null', 'r'], 1 => ['file', $logg, 'a'], 2 => ['file', $logg, 'a']], $ror, $mappe, $env);
    if (!is_resource($p)) {
        ut_fjern($tmp);
        return ['røyktest: php -S starter ikke'];
    }
    $basis = "http://127.0.0.1:$port";
    try {
        for ($i = 0; $i < 100; $i++) {
            $s = @fsockopen('127.0.0.1', $port, $nr, $tekst, 0.2);
            if ($s !== false) {
                fclose($s);
                break;
            }
            usleep(100000);
        }
        $lokal = array_replace($k, ['koble' => '', 'ca' => '']);
        $feil = ut_rok_sjekker($lokal, $basis, $mappe, $sha, 'røyktest med php -S', false, null);
        if ($feil !== []) {
            $feil[] = 'utskrift fra php -S: ' . ut_kort((string) @file_get_contents($logg), 400);
        }
        return $feil;
    } finally {
        proc_terminate($p);
        for ($i = 0; $i < 50 && (proc_get_status($p)['running'] ?? false); $i++) {
            usleep(50000);
        }
        if (proc_get_status($p)['running'] ?? false) {
            proc_terminate($p, 9);
        }
        proc_close($p);
        ut_fjern($tmp);
    }
}

/**
 * Svarene fra Egne roller og oppdateringssiden uten innlogging og uten nøkkel: [sti => [status, kode]]. Røyktesten over
 * HTTP tar dem før byttet, så den etter byttet kan kreve de samme svarene (401 «ikke-innlogget» og 403, eller 503 med
 * samme kode når Egne roller ikke er satt opp på serveren).
 */
function ut_rok_for(array $k): ?array
{
    if ((string) $k['adresse'] === '') {
        return null;
    }
    $ut = [];
    foreach (['/api/konto', '/api/oppdater'] as $sti) {
        $r = ut_http($k, rtrim((string) $k['adresse'], '/') . $sti);
        if ($r['status'] === 0) {
            return null; // serveren svarer ikke nå; røyktesten etter byttet bruker da de vanlige kravene
        }
        $ut[$sti] = [$r['status'], is_array($r['json']) ? ($r['json']['kode'] ?? null) : null];
    }
    return $ut;
}

/** Sjekker at et svar fra Egne roller eller oppdateringssiden er som forventet. Gir feilteksten, eller null. */
function ut_rok_vakt(string $sti, array $r, ?array $for): ?string
{
    $kode = is_array($r['json']) ? ($r['json']['kode'] ?? null) : null;
    if (!is_array($r['json']) || !isset($r['json']['feil'])) {
        return "$sti gir " . $r['status'] . ' uten JSON-feilmelding';
    }
    if ($for !== null && isset($for[$sti])) {
        [$fs, $fk] = $for[$sti];
        // Før byttet svarte den gamle utgaven slik; den nye skal svare likt (en feil i den gamle godtas ikke som fasit).
        if ($fs < 500 || ($fs === 503 && $fk !== null)) {
            return $r['status'] === $fs && $kode === $fk ? null
                : "$sti gir " . $r['status'] . ($kode !== null ? " «{$kode}»" : '') . ', men ga ' . $fs . ($fk !== null ? " «{$fk}»" : '') . ' før byttet' . ut_svar_tekst($r);
        }
    }
    // 403 uten nøkkel; i trinnvis modus svarer lenken uten nøkkel som et besøk (se api/oppdater.php).
    $ok = $sti === '/api/oppdater' ? in_array($r['status'], [403, 200, 202, 204], true)
        : ($r['status'] === 401 && $kode === 'ikke-innlogget') || ($r['status'] === 503 && $kode !== null);
    return $ok ? null : "$sti gir " . $r['status'] . ($kode !== null ? " «{$kode}»" : '') . ut_svar_tekst($r);
}

/**
 * Sjekkene i røyktesten (både med php -S og over HTTP mot den ekte adressen). $venter: vent til statussiden sier at
 * utgaven med $sha svarer (etter et bytte kan PHP bruke den gamle koden en liten stund). $for: svarene fra Egne roller
 * og oppdateringssiden før byttet (ut_rok_for), eller null.
 */
function ut_rok_sjekker(array $k, string $basis, string $mappe, string $sha, string $hva, bool $venter, ?array $for): array
{
    $basis = rtrim($basis, '/');
    $feil = [];
    $nokkel = (string) $k['statusNokkel'];
    if (strlen($nokkel) >= 32) {
        $frist = time() + ($venter ? max(1, (int) $k['rokTidsavbrudd']) : 0);
        do {
            $r = ut_http($k, "$basis/api/utrulling", 'GET', ['X-Oppdater-Nokkel: ' . $nokkel]);
            $kjorer = is_array($r['json']) ? ($r['json']['kjorende']['sha'] ?? null) : null;
            if ($r['status'] === 200 && $kjorer === $sha) {
                break;
            }
            // Vent bare når serveren svarer med den gamle koden, eller ikke svarer (omstart av PHP-FPM); ikke ved 500 og 403.
            $ventbar = $r['status'] === 200 || in_array($r['status'], [0, 502, 503, 504], true);
            if (time() >= $frist || !$ventbar) {
                $feil[] = "$hva: /api/utrulling gir " . $r['status'] . ($r['status'] === 200 ? ' med kjørende commit ' . substr((string) $kjorer, 0, 12)
                    . ', ikke ' . substr($sha, 0, 12) . ' (OPcache eller PHP bruker den gamle koden; se etterBytte)' : ut_svar_tekst($r));
                break;
            }
            sleep(1);
        } while (true);
    } else {
        $r = ut_http($k, "$basis/api/utrulling");
        if ($r['status'] !== 403) {
            $feil[] = "$hva: /api/utrulling uten nøkkel gir " . $r['status'] . ', ikke 403';
        }
    }
    $hasher = ut_csp_hasher((string) @file_get_contents("$mappe/navigator/index.html"));
    $side = ut_http($k, "$basis/");
    $csp = (string) ($side['hoder']['content-security-policy'] ?? '');
    if ($side['status'] !== 200 || !str_contains((string) ($side['hoder']['content-type'] ?? ''), 'text/html') || !str_contains($side['kropp'], '<script>')) {
        $feil[] = "$hva: forsiden gir " . $side['status'] . ut_svar_tekst($side);
    } elseif (array_filter($hasher, static fn($h) => !str_contains($csp, $h)) !== []) {
        $feil[] = "$hva: CSP-hodet fra serveren tillater ikke skriptet i den nye index.html (hash " . implode(' ', $hasher)
            . '). Med nginx må hashen også byttes i serverens egen konfig.';
    }
    $meta = ut_http($k, "$basis/api/meta");
    if ($meta['status'] !== 200 || !is_array($meta['json']) || empty($meta['json']['generert'])) {
        $feil[] = "$hva: /api/meta gir " . $meta['status'] . ut_svar_tekst($meta);
    }
    $omr = ut_http($k, "$basis/api/omrader");
    if ($omr['status'] !== 200 || !is_array($omr['json']) || $omr['json'] === []) {
        $feil[] = "$hva: /api/omrader gir " . $omr['status'] . ut_svar_tekst($omr);
    }
    $kart = ut_http($k, "$basis/api/kart");
    if ($kart['status'] !== 200 || !is_array($kart['json'])) {
        $feil[] = "$hva: /api/kart gir " . $kart['status'];
    }
    if (is_file("$mappe/navigator/side.php")) {
        $om = ut_http($k, "$basis/om");
        if ($om['status'] !== 200 || !str_contains($om['kropp'], '<script>')) {
            $feil[] = "$hva: /om gir " . $om['status'] . '. Med nginx: ta inn blokken «Sidene» i serverens egen konfig (INSTALL.md).';
        }
    }
    $js = ut_http($k, "$basis/assets/app.js");
    if ($js['status'] !== 200 || strlen($js['kropp']) < 1000) {
        $feil[] = "$hva: /assets/app.js gir " . $js['status'];
    }
    $gh = ut_http($k, "$basis/api/github", 'POST', ['Content-Type: application/json'], '{}');
    if (!in_array($gh['status'], [401, 503], true) || !is_array($gh['json'])) {
        $feil[] = "$hva: /api/github uten signatur gir " . $gh['status'] . ', ikke 401';
    }
    // Egne roller (uten innlogging) og oppdateringssiden (uten nøkkel): skal svare med JSON, ikke 500.
    foreach (['/api/konto', '/api/oppdater'] as $sti) {
        $t = ut_rok_vakt($sti, ut_http($k, $basis . $sti), $for);
        if ($t !== null) {
            $feil[] = "$hva: $t";
        }
    }
    $sperret = ut_http($k, "$basis/konfig/utrulling.php");
    if (!in_array($sperret['status'], [403, 404], true)) {
        $feil[] = "$hva: /konfig/utrulling.php gir " . $sperret['status'] . ', ikke 403';
    }
    foreach ($k['rokSjekker'] as $x) {
        if (!is_array($x) || !isset($x['sti'])) {
            continue;
        }
        $r = ut_http($k, $basis . (string) $x['sti']);
        if ($r['status'] !== (int) ($x['status'] ?? 200) || (isset($x['inneholder']) && !str_contains($r['kropp'], (string) $x['inneholder']))) {
            $feil[] = "$hva: " . $x['sti'] . ' gir ' . $r['status'] . (isset($x['inneholder']) ? ' (skal inneholde ' . $x['inneholder'] . ')' : '');
        }
    }
    return $feil;
}

/* ---------- GitHub-sjekkene (valgfritt) ---------- */

/** ['ok'|'venter'|'feilet'|'feil', melding]: om alle sjekkene i GitHub (check runs) for commit-en er grønne. */
function ut_github_sjekker(array $k, string $sha): array
{
    $g = $k['github'];
    $url = rtrim((string) $g['api'], '/') . '/repos/' . $g['repo'] . "/commits/$sha/check-runs?per_page=100";
    $hoder = ['Accept: application/vnd.github+json', 'X-GitHub-Api-Version: 2022-11-28'];
    $token = (string) $g['token'];
    if ($token === '' && (string) $g['tokenFil'] !== '') {
        $token = trim((string) @file_get_contents((string) $g['tokenFil']));
        if ($token === '') {
            return ['feil', 'github.tokenFil ' . $g['tokenFil'] . ' finnes ikke, er tom eller kan ikke leses'];
        }
    }
    if ($token !== '') {
        $hoder[] = 'Authorization: Bearer ' . $token;
    }
    $kk = array_replace($k, ['koble' => '', 'ca' => '']);
    if ((string) $k['proxy'] !== '') {
        $ctxProxy = $k['proxy'];
    }
    $r = isset($ctxProxy) ? ut_http_proxy($kk, $url, $hoder, (string) $ctxProxy) : ut_http($kk, $url, 'GET', $hoder, null, 20, false);
    if ($r['status'] !== 200 || !is_array($r['json'])) {
        return ['feil', 'GitHub-API-et svarer ' . $r['status'] . ' for sjekkene (' . ut_kort((string) ($r['json']['message'] ?? $r['feil'] ?? ''), 120) . ')'];
    }
    $runs = $r['json']['check_runs'] ?? [];
    if (!is_array($runs) || $runs === []) {
        return ['venter', 'ingen sjekker for commit-en ennå'];
    }
    $roede = [];
    $venter = [];
    foreach ($runs as $run) {
        $navn = (string) ($run['name'] ?? '?');
        if (($run['status'] ?? '') !== 'completed') {
            $venter[] = $navn;
        } elseif (!in_array($run['conclusion'] ?? '', ['success', 'neutral', 'skipped'], true)) {
            $roede[] = $navn . ' (' . ($run['conclusion'] ?? '?') . ')';
        }
    }
    if ($roede !== []) {
        return ['feilet', 'sjekkene i GitHub er ikke grønne: ' . implode(', ', $roede)];
    }
    return $venter !== [] ? ['venter', 'venter på sjekkene ' . implode(', ', $venter)] : ['ok', count($runs) . ' sjekker er grønne'];
}

function ut_http_proxy(array $k, string $url, array $hoder, string $proxy): array
{
    $hoder[] = 'User-Agent: navigatoren-utrulling';
    $ctx = stream_context_create(['http' => ['method' => 'GET', 'header' => implode("\r\n", $hoder), 'ignore_errors' => true,
        'timeout' => 20, 'proxy' => $proxy, 'request_fulluri' => true]]);
    $svar = @file_get_contents($url, false, $ctx);
    $linjer = function_exists('http_get_last_response_headers') ? (http_get_last_response_headers() ?? []) : ($http_response_header ?? []);
    $status = 0;
    foreach ($linjer as $l) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $l, $m)) {
            $status = (int) $m[1];
        }
    }
    return ['status' => $status, 'hoder' => [], 'kropp' => (string) $svar, 'json' => is_string($svar) ? json_decode($svar, true) : null, 'feil' => null];
}

/* ---------- utgaver ---------- */

function ut_gren_gyldig(string $gren): bool
{
    return (bool) preg_match('~^[A-Za-z0-9._/-]{1,100}\z~', $gren) && !str_contains($gren, '..') && !str_starts_with($gren, '-');
}

/** Henter grenen fra kilden til det bare repoet. Gir sha-en til tuppen av grenen. */
function ut_hent(array $k): string
{
    if (!is_dir($k['repo'] . '/objects')) {
        [$kode, , $err] = ut_prosess([(string) $k['git'], 'init', '--bare', '--quiet', $k['repo']], ['tid' => 30]);
        if ($kode !== 0) {
            throw new UtFeil('git init feilet: ' . ut_kort($err));
        }
    }
    $gren = (string) $k['gren'];
    [$kode, , $err] = ut_git($k, ['fetch', '--quiet', '--no-tags', (string) $k['kilde'], "+refs/heads/$gren:refs/remotes/origin/$gren"], 300);
    if ($kode !== 0) {
        throw new UtFeil('git fetch fra ' . $k['kilde'] . ' feilet: ' . ut_kort($err, 400));
    }
    [$kode, $ut, $err] = ut_git($k, ['rev-parse', '--verify', "refs/remotes/origin/$gren^{commit}"], 30);
    $sha = trim($ut);
    if ($kode !== 0 || !preg_match('/^[0-9a-f]{40}\z/', $sha)) {
        throw new UtFeil("Fant ikke grenen $gren i " . $k['kilde'] . ': ' . ut_kort($err));
    }
    return $sha;
}

/** Emne og tid for en commit. */
function ut_commit(array $k, string $sha): array
{
    [, $ut] = ut_git($k, ['log', '-1', '--format=%ct%x09%s', $sha], 30);
    $d = explode("\t", trim($ut), 2);
    return ['tid' => (int) ($d[0] ?? 0), 'emne' => mb_substr($d[1] ?? '', 0, 200)];
}

/**
 * Lager en ny utgave av $sha i releases/ med git archive, og kobler inn det delte (data/ og konfig/). Utgaven lages
 * først i releases/.ny-<navn> og flyttes på plass med rename, så en halvferdig utgave aldri ser ferdig ut.
 */
function ut_lag_utgave(array $k, string $sha): string
{
    $releases = ut_releases($k);
    if (!is_dir($releases) && !@mkdir($releases, 0755, true)) {
        throw new UtFeil("Kan ikke lage $releases.");
    }
    do {
        $navn = gmdate('Ymd\THis\Z') . '-' . substr($sha, 0, 12);
        if (is_dir("$releases/$navn")) {
            sleep(1);
        }
    } while (is_dir("$releases/$navn"));
    $tmp = "$releases/.ny-$navn";
    ut_fjern($tmp);
    if (!@mkdir($tmp, 0755)) {
        throw new UtFeil("Kan ikke lage $tmp.");
    }
    try {
        $tar = "$tmp.tar";
        [$kode, , $err] = ut_git($k, ['-c', 'tar.umask=022', 'archive', '--format=tar', '-o', $tar, $sha], 300);
        if ($kode !== 0) {
            throw new UtFeil('git archive feilet: ' . ut_kort($err));
        }
        [$kode, , $err] = ut_prosess(['tar', '-x', '--no-same-owner', '-f', $tar, '-C', $tmp], ['tid' => 300]);
        @unlink($tar);
        if ($kode !== 0) {
            throw new UtFeil('tar feilet: ' . ut_kort($err));
        }
        if (!is_dir("$tmp/navigator")) {
            throw new UtFeil('Commit-en har ikke mappa navigator/.');
        }
        $c = ut_commit($k, $sha);
        $info = ['sha' => $sha, 'utgave' => $navn, 'laget' => time(), 'gren' => $k['gren'], 'commitTid' => $c['tid'], 'emne' => $c['emne']];
        file_put_contents("$tmp/" . UTR_UTGAVEFIL, json_encode($info, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT) . "\n");
        ut_koble_delt($k, $tmp);
        if (!@rename($tmp, "$releases/$navn")) {
            throw new UtFeil("Kan ikke flytte utgaven til $releases/$navn.");
        }
    } catch (Throwable $e) {
        ut_fjern($tmp);
        @unlink("$tmp.tar");
        throw $e;
    }
    return $navn;
}

/**
 * Kobler det delte inn i en utgave: navigator/data blir en symlenke til delt/data (filene fra git tas vare på i
 * .data-fra-git/, så de kan legges i delt/data ved byttet), og hver PHP-fil i delt/konfig/ (roller.php, utrulling.php)
 * får en symlenke i navigator/konfig/. Lenkene er relative, så rot-mappa kan flyttes.
 */
function ut_koble_delt(array $k, string $utgave): void
{
    $delt = $k['rot'] . '/delt';
    if (!is_dir("$delt/data")) {
        throw new UtFeil("Mappa $delt/data finnes ikke. Kjør utrull.php installer først (se INSTALL.md).");
    }
    $nav = "$utgave/navigator";
    if (is_dir("$nav/data") && !is_link("$nav/data")) {
        if (!@rename("$nav/data", "$utgave/.data-fra-git")) {
            throw new UtFeil('Kan ikke flytte navigator/data i utgaven.');
        }
    }
    if (!@symlink('../../../delt/data', "$nav/data")) {
        throw new UtFeil('Kan ikke lage symlenken navigator/data.');
    }
    if (!is_dir("$nav/konfig")) {
        @mkdir("$nav/konfig", 0755);
    }
    foreach (glob("$delt/konfig/*.php") ?: [] as $fil) {
        $f = basename($fil);
        if (file_exists("$nav/konfig/$f") || is_link("$nav/konfig/$f")) {
            ut_fjern("$nav/konfig/$f");
        }
        if (!@symlink("../../../../delt/konfig/$f", "$nav/konfig/$f")) {
            throw new UtFeil("Kan ikke lage symlenken navigator/konfig/$f.");
        }
    }
    // Ingen lagringsmappe i webroten (den er bare for utviklingsserveren).
    if (is_dir("$nav/lagring") && !is_link("$nav/lagring")) {
        ut_fjern("$nav/lagring");
    }
}

/**
 * Legger datafilene fra git i utgaven inn i delt/data. De brukes bare når data/.aktiv ikke finnes (før første henting).
 * En fil som er endret på serveren (bygget rett i data/ uten --versjonert), beholdes: den byttes bare når den er lik
 * filen fra git i utgaven som kjører nå, eller når .aktiv finnes.
 */
function ut_synk_data(array $k, string $ny, ?string $gml): void
{
    $data = $k['rot'] . '/delt/data';
    $fra = "$ny/.data-fra-git";
    if (!is_dir($fra)) {
        return;
    }
    // delt/data kan skrives av webserveren. Bare vanlige filer leses (ikke symlenker eller FIFO-er), og nye filer skrives
    // med utr_skriv_atomisk (midlertidig fil med O_EXCL og et navn som ikke kan gjettes, ingen chmod etterpå).
    $vanlig = static fn(string $sti): bool => !is_link($sti) && is_file($sti);
    $aktiv = $vanlig("$data/.aktiv");
    foreach (scandir($fra) ?: [] as $f) {
        if ($f === '.' || $f === '..' || !$vanlig("$fra/$f")) {
            continue;
        }
        $her = "$data/$f";
        $herVanlig = $vanlig($her);
        if ($herVanlig && @sha1_file($her) === @sha1_file("$fra/$f")) {
            continue;
        }
        $iBruk = $herVanlig && !$aktiv && ($gml === null || !$vanlig("$gml/.data-fra-git/$f") || @sha1_file($her) !== @sha1_file("$gml/.data-fra-git/$f"));
        if ($iBruk) {
            ut_logg("  data/$f er endret på serveren og er i bruk (ingen data/.aktiv); beholdes.");
            continue;
        }
        $innhold = @file_get_contents("$fra/$f");
        if (!is_string($innhold) || !utr_skriv_atomisk($her, $innhold, 0644)) {
            ut_logg("  Kunne ikke legge data/$f fra git i $data (beholder den gamle).");
        }
    }
}

/** Bytter «current» til utgaven $navn med én rename (atomisk). */
function ut_bytt(array $k, string $navn, bool $synk = true): void
{
    $rot = $k['rot'];
    $gml = ut_gjeldende_navn($k);
    if ($synk) {
        ut_synk_data($k, ut_releases($k) . "/$navn", $gml === null ? null : ut_releases($k) . "/$gml");
    }
    $tmp = "$rot/.current." . getmypid() . '.tmp';
    @unlink($tmp);
    if (!@symlink("releases/$navn", $tmp) || !@rename($tmp, "$rot/current")) {
        @unlink($tmp);
        throw new UtFeil("Kan ikke bytte $rot/current til releases/$navn" . (is_dir("$rot/current") && !is_link("$rot/current") ? ' (current er en mappe, ikke en symlenke)' : '') . '.');
    }
}

/** Kjører kommandoene i etterBytte (tømmer OPcache, laster PHP-FPM eller Apache på nytt). Gir feilene. */
function ut_etter_bytte(array $k): array
{
    $feil = [];
    foreach ($k['etterBytte'] as $kommando) {
        $kommando = (string) $kommando;
        if ($kommando === '') {
            continue;
        }
        [$kode, $ut, $err] = ut_prosess(['/bin/sh', '-c', $kommando], ['tid' => 120]);
        ut_logg("  etterBytte: $kommando → kode $kode" . (trim($ut . $err) !== '' ? ': ' . ut_kort($ut . $err, 300) : ''));
        if ($kode !== 0) {
            $feil[] = "«{$kommando}» gav kode $kode";
        }
    }
    return $feil;
}

/**
 * Røyktesten etter byttet, mot adressen i konfig. Uten adresse: ingen røyktest (gir en advarsel i loggen). $for: svarene
 * fra Egne roller og oppdateringssiden før byttet (ut_rok_for).
 */
function ut_rok_http(array $k, string $navn, ?array $for): array
{
    if ((string) $k['adresse'] === '') {
        ut_logg('  Advarsel: adresse er ikke satt i konfig, så røyktesten over HTTP er hoppet over.');
        return [];
    }
    $info = ut_info($k, $navn) ?? ['sha' => ''];
    return ut_rok_sjekker($k, (string) $k['adresse'], ut_releases($k) . "/$navn", (string) $info['sha'], 'røyktest over HTTP', true, $for);
}

/**
 * Før et bytte som kjører etterBytte: vent til en datahenting som pågår (/api/oppdater), er ferdig. En omlasting av
 * PHP-FPM (systemctl reload, med standardverdien process_control_timeout = 0) stopper prosessen som henter, og da blir
 * ikke dataene oppdatert før neste vellykkede henting. Venter høyst ventPaDatahenting sekunder (standard 15 minutter).
 * Krever adresse og statusNokkel (statussiden melder «datahentingPagar»).
 */
function ut_vent_pa_datahenting(array $k): void
{
    if ($k['etterBytte'] === [] || (string) $k['adresse'] === '' || strlen((string) $k['statusNokkel']) < 32) {
        return;
    }
    $frist = time() + max(0, (int) $k['ventPaDatahenting']);
    $meldt = false;
    while (true) {
        $r = ut_http($k, rtrim((string) $k['adresse'], '/') . '/api/utrulling', 'GET', ['X-Oppdater-Nokkel: ' . $k['statusNokkel']]);
        $pagar = $r['status'] === 200 && is_array($r['json']) && ($r['json']['datahentingPagar'] ?? null) === true;
        if (!$pagar) {
            if ($meldt) {
                ut_logg('  Datahentingen er ferdig.');
            }
            return;
        }
        if (time() >= $frist) {
            ut_logg('  Datahentingen pågår fortsatt etter ' . (int) $k['ventPaDatahenting'] . ' s; bytter likevel (hentingen kan bli avbrutt av etterBytte).');
            return;
        }
        if (!$meldt) {
            ut_logg('  En datahenting pågår; venter til den er ferdig før byttet og etterBytte.');
            $meldt = true;
        }
        sleep(5);
    }
}

/** Sletter gamle utgaver: de nyeste $behold beholdes, og alltid gjeldende og forrige. Rydder også halvferdige. */
function ut_rydd(array $k, array $s): void
{
    $behold = max(2, (int) $k['behold']);
    $alle = ut_utgaver($k);
    $vern = array_filter([ut_gjeldende_navn($k), $s['forrige']['utgave'] ?? null]);
    $nyeste = array_slice($alle, -$behold);
    foreach ($alle as $u) {
        if (!in_array($u, $nyeste, true) && !in_array($u, $vern, true)) {
            ut_fjern(ut_releases($k) . "/$u");
            ut_logg("  Slettet den gamle utgaven $u.");
        }
    }
    foreach (glob(ut_releases($k) . '/.ny-*') ?: [] as $f) {
        if (@filemtime($f) < time() - 3600) {
            ut_fjern($f);
        }
    }
}

/* ---------- kommandoene ---------- */

function ut_las(array $k, bool $vent = false)
{
    if (!is_dir($k['tilstand'])) {
        throw new UtFeil('Tilstandsmappa ' . $k['tilstand'] . ' finnes ikke (se konfig/utrulling.php og INSTALL.md).');
    }
    // 0600: bare driftsbrukeren kan åpne låsfila. Kunne webserveren lese den, kunne en webserver som er tatt over, holde
    // en delt lås og stoppe alle utrullingene.
    $gml = umask(0077);
    $las = @fopen($k['tilstand'] . '/utrulling.laas', 'c');
    umask($gml);
    if ($las === false) {
        throw new UtFeil('Kan ikke åpne låsfila i ' . $k['tilstand'] . '.');
    }
    @chmod($k['tilstand'] . '/utrulling.laas', 0600);
    if (!flock($las, LOCK_EX | ($vent ? 0 : LOCK_NB))) {
        fclose($las);
        return null;
    }
    return $las;
}

/**
 * kjor og tilbake kjøres bare av brukeren som eier rot (driftsbrukeren), ikke av root og ikke av webserveren. Som root
 * ville røyktesten og git kjørt som root mot filer andre kan endre.
 */
function ut_krev_eier(array $k): void
{
    if (!function_exists('posix_geteuid') || !is_dir($k['rot'])) {
        return;
    }
    $eier = (int) @fileowner($k['rot']);
    if (posix_geteuid() !== $eier) {
        $navn = function_exists('posix_getpwuid') ? (posix_getpwuid($eier)['name'] ?? (string) $eier) : (string) $eier;
        $meg = function_exists('posix_getpwuid') ? (posix_getpwuid(posix_geteuid())['name'] ?? '?') : '?';
        throw new UtFeil("Kjør utrulleren som eieren av {$k['rot']} ($navn), for eksempel sudo -u $navn php …/utrull.php, ikke som $meg.");
    }
}

function ut_krev_konfig(array $k): void
{
    $mangler = [];
    if (!$k['_konfigfil']) {
        throw new UtFeil('Konfigfila ' . $k['_konfigsti'] . ' finnes ikke eller kan ikke leses. Se konfig/utrulling.php.eksempel.');
    }
    foreach (['rot', 'tilstand', 'kilde'] as $felt) {
        if ((string) $k[$felt] === '') {
            $mangler[] = $felt;
        }
    }
    if ($mangler !== []) {
        throw new UtFeil('Mangler i konfig: ' . implode(', ', $mangler) . '.');
    }
    if (!str_starts_with($k['rot'], '/') || !str_starts_with($k['tilstand'], '/')) {
        throw new UtFeil('rot og tilstand må være absolutte stier.');
    }
    if (!ut_gren_gyldig((string) $k['gren'])) {
        throw new UtFeil('Ugyldig gren i konfig: ' . $k['gren']);
    }
}

/** Beskrivelse av ønskene i køen, til loggen. */
function ut_ko_tekst(array $ko): string
{
    $deler = [];
    foreach ($ko as $o) {
        $deler[] = ($o['kilde'] ?? '?') === 'github' ? 'webhook (' . substr((string) ($o['sha'] ?? ''), 0, 12) . ', levering ' . ($o['levering'] ?? '?') . ')'
            : (string) ($o['kilde'] ?? '?');
    }
    return implode(', ', $deler);
}

function ut_kjor(array $k, array $flagg): int
{
    ut_krev_konfig($k);
    ut_krev_eier($k);
    $las = ut_las($k);
    if ($las === null) {
        ut_logg('En annen utrulling kjører nå; prøver igjen ved neste kjøring.');
        return 0;
    }
    try {
        $s = utr_les_status($k);
        if (($s['kjorer'] ?? false) === true) {
            ut_logg('Forrige kjøring stoppet uten å bli ferdig (start ' . utr_tid((int) ($s['sisteForsok']['start'] ?? 0)) . ').');
            // Stoppet den mellom byttet og røyktesten, kjører serveren en utgave som ikke er godkjent: tilbake til den siste
            // godkjente, så forsøket under ruller ut den nye igjen med alle sjekkene.
            $godkjent = $s['gjeldende']['utgave'] ?? null;
            if ($godkjent !== null && $godkjent !== ut_gjeldende_navn($k) && in_array($godkjent, ut_utgaver($k), true)) {
                ut_logg("  Utgaven som kjører, er ikke ferdig sjekket. Bytter tilbake til $godkjent.");
                ut_bytt($k, $godkjent);
                ut_etter_bytte($k);
            }
            $s['kjorer'] = false;
            $s['sisteForsok'] = array_replace($s['sisteForsok'] ?? [], ['slutt' => time(), 'resultat' => 'feilet',
                'melding' => 'Forrige kjøring stoppet uten å bli ferdig; se loggen.']);
            ut_skriv_status($k, $s);
        }
        $ko = utr_les_ko($k);
        foreach (array_keys($ko) as $fil) {
            @unlink($fil); // ønskene er tatt; går forsøket galt, står det i statusen
        }
        $na = time();
        $grunn = null;
        if ($flagg['tving']) {
            $grunn = 'tvunget fra kommandolinjen';
        } elseif ($ko !== []) {
            $grunn = 'ønske fra ' . ut_ko_tekst($ko);
        } elseif (!empty($s['venter']) && $na - (int) ($s['venter']['sist'] ?? 0) >= 120) {
            $grunn = 'ser på nytt etter sjekkene i GitHub';
        } elseif ($na - (int) ($s['sisteSjekkForsok'] ?? 0) >= (int) $k['sjekkHvert']) {
            $grunn = !isset($s['sisteSjekkForsok']) ? 'reserve: første sjekk'
                : 'reserve: ' . ((int) $k['sjekkHvert'] >= 120 ? round((int) $k['sjekkHvert'] / 60) . ' minutter' : (int) $k['sjekkHvert'] . ' s') . ' siden forrige sjekk';
        }
        if ($grunn === null) {
            return 0; // ingenting å gjøre
        }
        $s['kjorer'] = true;
        $forrigeForsok = $s['sisteForsok'] ?? null;
        $s['sisteForsok'] = ['start' => $na, 'grunn' => $grunn];
        ut_skriv_status($k, $s);
        $kode = 0;
        try {
            [$s, $kode] = ut_prov($k, $s, $flagg, $forrigeForsok, $grunn);
        } catch (Throwable $e) {
            $s['sisteForsok'] = array_replace($s['sisteForsok'], ['resultat' => 'feilet', 'melding' => ut_kort($e->getMessage())]);
            $s['feil'] = ut_kort($e->getMessage());
            ut_logg('FEIL. ' . $e->getMessage());
            $kode = 1;
        }
        $s['kjorer'] = false;
        $s['sisteForsok']['slutt'] = time();
        // Med --stille: skriv bare når noe nytt har skjedd (cron sender da e-post).
        $resultat = (string) ($s['sisteForsok']['resultat'] ?? '');
        $linje = 'tilganger.no-utrulling: ' . $resultat . ($s['sisteForsok']['sha'] ?? null ? ' ' . substr((string) $s['sisteForsok']['sha'], 0, 12) : '')
            . ' – ' . ($s['sisteForsok']['melding'] ?? '');
        if (ut_stille() && ($resultat === 'utrullet' || (in_array($resultat, ['avvist', 'tilbakerullet', 'feilet'], true)
            && ($s['sisteVarsel'] ?? null) !== $linje && empty($s['sisteForsok']['gjentatt'])))) {
            echo $linje, "\n";
        }
        $s['sisteVarsel'] = in_array($resultat, ['avvist', 'tilbakerullet', 'feilet'], true) ? $linje : null;
        unset($s['sisteForsok']['gjentatt']);
        ut_skriv_status($k, $s);
        return $kode;
    } finally {
        flock($las, LOCK_UN);
        fclose($las);
    }
}

/** Selve forsøket. Gir [status, utgangskode]. */
function ut_prov(array $k, array $s, array $flagg, ?array $forrigeForsok, string $grunn): array
{
    ut_logg("Ser etter ny kode på {$k['gren']} ($grunn).");
    $s['sisteSjekkForsok'] = time();
    try {
        $ny = ut_hent($k);
    } catch (UtFeil $e) {
        $s['feil'] = $e->getMessage();
        $s['sisteForsok'] += ['resultat' => 'feilet', 'melding' => 'Kunne ikke hente fra GitHub: ' . ut_kort($e->getMessage(), 300), 'hentefeil' => true];
        ut_logg('FEIL. ' . $e->getMessage());
        return [$s, 1];
    }
    $s['sisteSjekk'] = time();
    $s['gren'] = $ny;
    $s['feil'] = null;
    $s['sisteForsok']['sha'] = $ny;
    $gjNavn = ut_gjeldende_navn($k);
    $gj = $gjNavn !== null ? ut_info($k, $gjNavn) : null;
    $gjSha = $gj['sha'] ?? null;
    if ($ny === $gjSha) {
        $s['avvist'] = null;
        $s['avvisteSha'] = [];
        $s['venter'] = null;
        $s['sisteForsok'] += ['resultat' => 'ingen endring', 'melding' => 'Kjører allerede det siste på ' . $k['gren'] . '.'];
        ut_logg("  Ingen endring: kjører allerede $gjNavn.");
        return [$s, 0];
    }
    $avvist = $s['avvist'] ?? null;
    if (!$flagg['tving'] && ((is_array($avvist) && ($avvist['sha'] ?? null) === $ny) || isset($s['avvisteSha'][$ny]))) {
        // Samme commit som er avvist eller rullet tilbake før: ikke prøv igjen før det kommer en ny commit.
        $s['sisteForsok'] += ['resultat' => $forrigeForsok['resultat'] ?? 'avvist', 'melding' => 'Commit ' . substr($ny, 0, 12) . ' er avvist før ('
            . ($avvist['grunn'] ?? '') . '). Venter på en ny commit på ' . $k['gren'] . ', eller kjør utrull.php kjor --tving.', 'gjentatt' => true];
        ut_logg('  ' . $s['sisteForsok']['melding']);
        return [$s, 0];
    }
    $avvis = static function (string $grunnTekst, bool $logg = true) use (&$s, $ny): array {
        $s['avvist'] = ['sha' => $ny, 'grunn' => ut_kort($grunnTekst, 600), 'tid' => time()];
        $s['avvisteSha'] = ut_legg_til_avvist($s['avvisteSha'] ?? null, $ny);
        $s['venter'] = null;
        $s['sisteForsok'] += ['resultat' => 'avvist', 'melding' => ut_kort($grunnTekst, 600)];
        if ($logg) {
            ut_logg('AVVIST ' . substr($ny, 0, 12) . ': ' . $grunnTekst);
        }
        return [$s, 1];
    };
    if ($gjSha !== null) {
        [$kode, , $err] = ut_git($k, ['merge-base', '--is-ancestor', $gjSha, $ny], 60);
        if ($kode !== 0 && !$flagg['tillat_tilbakespoling']) {
            return $avvis($kode === 1
                ? 'Commit-en er ikke en etterkommer av den som kjører (' . substr($gjSha, 0, 12) . '): grenen er spolt tilbake eller skrevet om. Kjør utrull.php kjor --tillat-tilbakespoling for å rulle ut likevel.'
                : 'Kan ikke sjekke at commit-en er en etterkommer av den som kjører (' . substr($gjSha, 0, 12) . '): ' . ut_kort($err, 200) . '. Kjør utrull.php kjor --tillat-tilbakespoling for å rulle ut likevel.');
        }
    }
    if (!empty($k['github']['krevGronneSjekker'])) {
        [$svar, $tekst] = ut_github_sjekker($k, $ny);
        ut_logg("  Sjekkene i GitHub: $svar ($tekst).");
        if ($svar === 'feilet') {
            return $avvis($tekst);
        }
        if ($svar !== 'ok') {
            $fra = ($s['venter']['sha'] ?? null) === $ny ? (int) $s['venter']['fra'] : time();
            if ($svar === 'venter' && time() - $fra > (int) $k['github']['ventPaSjekkerMaks']) {
                return $avvis('Ingen grønne sjekker i GitHub etter ' . round((time() - $fra) / 60) . " minutter ($tekst).");
            }
            $s['venter'] = ['sha' => $ny, 'fra' => $fra, 'sist' => time()];
            $s['sisteForsok'] += ['resultat' => $svar === 'venter' ? 'venter på sjekker' : 'feilet', 'melding' => ucfirst($tekst) . '.'];
            return [$s, $svar === 'venter' ? 0 : 1];
        }
    }
    $s['venter'] = null;
    $c = ut_commit($k, $ny);
    ut_logg('  Ny commit ' . substr($ny, 0, 12) . ' «' . $c['emne'] . '». Lager en ny utgave.');
    $navn = ut_lag_utgave($k, $ny);
    $feil = ut_sjekk_utgave($k, ut_releases($k) . "/$navn", $ny);
    if ($feil !== []) {
        ut_fjern(ut_releases($k) . "/$navn");
        return $avvis('Utgaven bestod ikke sjekkene før byttet: ' . implode('; ', $feil));
    }
    ut_vent_pa_datahenting($k);
    $for = ut_rok_for($k);
    ut_logg("  Sjekkene før byttet er i orden. Bytter current til $navn.");
    ut_bytt($k, $navn);
    $etter = ut_etter_bytte($k);
    $rok = ut_rok_http($k, $navn, $for);
    if ($rok !== []) {
        $tekst = 'Røyktesten etter byttet feilet: ' . implode('; ', array_merge($etter, $rok));
        if ($gjNavn === null) {
            $s['sisteForsok'] += ['resultat' => 'feilet', 'melding' => $tekst . ' Ingen forrige utgave å rulle tilbake til.'];
            ut_logg('FEIL. ' . $s['sisteForsok']['melding']);
            return [$s, 1];
        }
        ut_logg("  $tekst Ruller tilbake til $gjNavn.");
        ut_bytt($k, $gjNavn);
        $etter2 = ut_etter_bytte($k);
        $rok2 = ut_rok_http($k, $gjNavn, $for);
        [$s, $kode] = $avvis($tekst, false);
        $s['sisteForsok']['resultat'] = 'tilbakerullet';
        $s['sisteForsok']['melding'] = $tekst . ($rok2 === [] ? " Rullet tilbake til $gjNavn." : " Rullet tilbake til $gjNavn, men røyktesten feiler fortsatt: " . implode('; ', array_merge($etter2, $rok2)));
        ut_logg('TILBAKERULLET. ' . $s['sisteForsok']['melding']);
        return [$s, 1];
    }
    $s['forrige'] = is_array($s['gjeldende'] ?? null) && ($s['gjeldende']['utgave'] ?? null) === $gjNavn ? $s['gjeldende']
        : ($gjNavn !== null ? ['utgave' => $gjNavn, 'sha' => $gjSha, 'utrullet' => null] : null);
    $s['gjeldende'] = ['utgave' => $navn, 'sha' => $ny, 'utrullet' => time(), 'melding' => $c['emne']];
    $s['avvist'] = null;
    $s['avvisteSha'] = [];
    $s['sisteForsok'] += ['resultat' => 'utrullet', 'melding' => "Rullet ut $navn «" . $c['emne'] . '».' . ($etter !== [] ? ' Merk: ' . implode('; ', $etter) . '.' : '')];
    ut_logg('UTRULLET ' . $navn . '.');
    ut_rydd($k, $s);
    return [$s, 0];
}

/** Legger $sha til lista over avviste commits (sha => tid), høyst de 20 siste. */
function ut_legg_til_avvist(mixed $liste, string $sha): array
{
    $liste = is_array($liste) ? $liste : [];
    $liste[$sha] = time();
    asort($liste);
    return array_slice($liste, -20, null, true);
}

/**
 * Bytter til en eldre utgave med etterBytte og røyktest. Feiler røyktesten, byttes det tilbake til utgaven som kjørte
 * (med --tving blir den nye utgaven stående likevel). Commit-en det ble rullet tilbake fra, legges i avvisteSha, så den
 * ikke rulles ut igjen før det kommer en ny commit, også etter flere «tilbake» på rad.
 */
function ut_tilbake(array $k, ?string $mal, bool $tving = false): int
{
    ut_krev_konfig($k);
    ut_krev_eier($k);
    $las = ut_las($k, true);
    try {
        $s = utr_les_status($k);
        $gjNavn = ut_gjeldende_navn($k);
        $alle = ut_utgaver($k);
        if ($mal === null) {
            $mal = $s['forrige']['utgave'] ?? null;
            if ($mal === null || !in_array($mal, $alle, true) || $mal === $gjNavn) {
                $eldre = array_values(array_filter($alle, static fn($u) => $gjNavn === null || strcmp($u, $gjNavn) < 0));
                $mal = $eldre === [] ? null : end($eldre);
            }
        }
        if ($mal === null || !in_array($mal, $alle, true) || ut_info($k, $mal) === null) {
            throw new UtFeil('Fant ingen utgave å rulle tilbake til' . ($mal !== null ? " («{$mal}» finnes ikke i releases/)" : '') . '. Utgavene: ' . implode(', ', $alle));
        }
        if ($mal === $gjNavn) {
            throw new UtFeil("$mal kjører allerede.");
        }
        $info = ut_info($k, $mal);
        $gj = $gjNavn !== null ? ut_info($k, $gjNavn) : null;
        ut_logg("Ruller tilbake fra " . ($gjNavn ?? '(ingen)') . " til $mal.");
        ut_vent_pa_datahenting($k);
        $for = ut_rok_for($k);
        ut_bytt($k, $mal);
        $feil = array_merge(ut_etter_bytte($k), ut_rok_http($k, $mal, $for));
        $start = time();
        if ($feil !== [] && !$tving && $gjNavn !== null) {
            // Målet virker ikke (for eksempel en CSP-hash nginx ikke har lenger): tilbake til utgaven som kjørte.
            ut_logg('  Røyktesten feiler for ' . $mal . ': ' . implode('; ', $feil) . " Bytter tilbake til $gjNavn.");
            ut_bytt($k, $gjNavn);
            $feil2 = array_merge(ut_etter_bytte($k), ut_rok_http($k, $gjNavn, $for));
            $s['sisteForsok'] = ['start' => $start, 'slutt' => time(), 'sha' => $gj['sha'] ?? null, 'resultat' => 'feilet',
                'melding' => "Tilbakerullingen til $mal er avbrutt fordi røyktesten feiler: " . implode('; ', $feil) . " Kjører fortsatt $gjNavn"
                    . ($feil2 === [] ? '.' : ', men røyktesten feiler også der: ' . implode('; ', $feil2)) . ' Kjør tilbake --tving for å bytte likevel.'];
            ut_skriv_status($k, $s);
            ut_logg('FEIL. ' . $s['sisteForsok']['melding']);
            return 1;
        }
        $s['forrige'] = is_array($s['gjeldende'] ?? null) ? $s['gjeldende'] : null;
        $s['gjeldende'] = ['utgave' => $mal, 'sha' => $info['sha'], 'utrullet' => time(), 'melding' => $info['emne'] ?? null];
        if ($gj !== null) {
            // Commit-en det ble rullet tilbake fra, rulles ikke ut på nytt før det kommer en ny commit (eller --tving).
            $s['avvist'] = ['sha' => $gj['sha'], 'grunn' => 'rullet tilbake manuelt med utrull.php tilbake', 'tid' => time()];
            $s['avvisteSha'] = ut_legg_til_avvist($s['avvisteSha'] ?? null, (string) $gj['sha']);
        }
        // «tilbake manuelt» er i orden i status så lenge røyktesten består og utgaven er den nyeste på grenen; er den eldre,
        // melder status avvik til grenen får en ny commit (eller kjor --tving), slik at overvåkingen ser det.
        $s['sisteForsok'] = ['start' => $start, 'slutt' => time(), 'sha' => $info['sha'], 'resultat' => $feil === [] ? 'tilbake manuelt' : 'tilbakerullet',
            'melding' => "Rullet tilbake manuelt til $mal." . ($feil !== [] ? ' Røyktesten feiler (byttet likevel med --tving): ' . implode('; ', $feil) : '')];
        ut_skriv_status($k, $s);
        ut_logg($s['sisteForsok']['melding']);
        return $feil === [] ? 0 : 1;
    } finally {
        flock($las, LOCK_UN);
        fclose($las);
    }
}

function ut_status(array $k): int
{
    ut_krev_konfig($k);
    $las = @fopen($k['tilstand'] . '/utrulling.laas', 'r');
    $ledig = null;
    if ($las !== false) {
        $ledig = flock($las, LOCK_SH | LOCK_NB);
        fclose($las);
    }
    $ut = utr_status_utdata($k, utr_les_status($k), null, $ledig, count(utr_les_ko($k)));
    $gj = ut_gjeldende_navn($k);
    $ut['utgaver'] = array_map(static fn($u) => ['utgave' => $u, 'sha' => ut_info($k, $u)['sha'] ?? null, 'gjeldende' => $u === $gj], ut_utgaver($k));
    echo json_encode($ut, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT), "\n";
    return $ut['iOrden'] ? 0 : 1;
}

function ut_sjekk(array $k): int
{
    $ok = 0;
    $feil = 0;
    $s = static function (string $navn, bool $vilkar, string $detalj = '', bool $advarsel = false) use (&$ok, &$feil): void {
        if ($vilkar) {
            $ok++;
            echo "  ok    $navn\n";
        } elseif ($advarsel) {
            echo "  merk  $navn" . ($detalj !== '' ? " – $detalj" : '') . "\n";
        } else {
            $feil++;
            echo "  FEIL  $navn" . ($detalj !== '' ? " – $detalj" : '') . "\n";
        }
    };
    // Rettigheten til en fil eller mappe som tekst, og om andre enn eieren kan skrive i den.
    $modus = static fn(string $sti): string => file_exists($sti) ? sprintf('%04o', @fileperms($sti) & 07777) : 'finnes ikke';
    $andreSkriver = static fn(string $sti): bool => (@fileperms($sti) & 0022) !== 0;
    $euid = function_exists('posix_geteuid') ? posix_geteuid() : null;
    echo 'Konfig: ' . (realpath($k['_konfigsti']) ?: $k['_konfigsti']) . "\n";
    $s('konfigfila finnes og kan leses', $k['_konfigfil']);
    if (!$k['_konfigfil']) {
        return 1;
    }
    $konfig = realpath($k['_konfigsti']) ?: $k['_konfigsti'];
    $s('konfigfila kan ikke skrives av gruppen eller andre (deploy:www-data 0640)', !$andreSkriver($konfig) && in_array(@fileowner($konfig), [0, $euid], true), $modus($konfig));
    if ($euid !== null && is_dir($k['rot'])) {
        $eier = (int) @fileowner($k['rot']);
        $s('kjører som eieren av rot (driftsbrukeren, for eksempel sudo -u deploy), ikke som root eller webserveren', $euid === $eier,
            'eier ' . (function_exists('posix_getpwuid') ? (posix_getpwuid($eier)['name'] ?? $eier) : $eier));
    }
    $s('rot er en absolutt sti som finnes og kan skrives', str_starts_with($k['rot'], '/') && is_dir($k['rot']) && is_writable($k['rot']), $k['rot']);
    $s('releases/ finnes og kan skrives', is_dir(ut_releases($k)) && is_writable(ut_releases($k)));
    $gj = ut_gjeldende_navn($k);
    $s('current er en symlenke til en utgave med .utgave.json', $gj !== null && ut_info($k, $gj) !== null, (string) @readlink($k['rot'] . '/current'));
    $s('delt/data finnes og kan skrives (også av webserveren: deploy:www-data 2775)', is_dir($k['rot'] . '/delt/data') && is_writable($k['rot'] . '/delt/data'));
    $dk = $k['rot'] . '/delt/konfig';
    $s('delt/konfig finnes og kan ikke skrives av gruppen eller andre (0750)', is_dir($dk) && !$andreSkriver($dk), $modus($dk));
    if (is_file("$dk/roller.php")) {
        $s('delt/konfig/roller.php kan ikke skrives av gruppen eller andre (root:www-data 0640)', !$andreSkriver("$dk/roller.php"), $modus("$dk/roller.php"));
    }
    if ($gj !== null) {
        $nav = ut_releases($k) . "/$gj/navigator";
        $s('navigator/data i utgaven peker på delt/data', is_link("$nav/data") && realpath("$nav/data") === realpath($k['rot'] . '/delt/data'));
    }
    $t = $k['tilstand'];
    $s('tilstand er en absolutt sti utenfor rot', str_starts_with($t, '/') && !str_starts_with($t . '/', $k['rot'] . '/'), $t);
    $s('tilstandsmappa finnes, kan skrives og kan ikke skrives av gruppen eller andre (2750)', is_dir($t) && is_writable($t) && !$andreSkriver($t), $modus($t));
    $s('kømappa finnes, kan skrives (også av webserveren) og har sticky-bit (deploy:www-data 3770)',
        is_dir("$t/ko") && is_writable("$t/ko") && (@fileperms("$t/ko") & 01000) !== 0, $modus("$t/ko"));
    if (file_exists("$t/utrulling.laas")) {
        $s('låsfila kan bare åpnes av driftsbrukeren (0600)', (@fileperms("$t/utrulling.laas") & 0077) === 0, $modus("$t/utrulling.laas"));
    }
    $s('kilde er satt', (string) $k['kilde'] !== '', '', false);
    $s('grenen er gyldig', ut_gren_gyldig((string) $k['gren']), (string) $k['gren']);
    $s('github.repo er satt (eier/navn)', (bool) preg_match('~^[\w.-]+/[\w.-]+\z~', (string) $k['github']['repo']), (string) $k['github']['repo']);
    $s('github.hemmelighet har minst 32 tegn (ellers virker bare reserven)', strlen((string) $k['github']['hemmelighet']) >= 32, '', true);
    $s('adresse er satt med https:// (røyktesten etter byttet)', (bool) preg_match('~^https://~', (string) $k['adresse']), (string) $k['adresse'], true);
    $s('statusNokkel har minst 32 tegn (røyktesten ser hvilken utgave som svarer)', strlen((string) $k['statusNokkel']) >= 32, '', (string) $k['adresse'] === '');
    $s('etterBytte er satt (må settes med Apache, ellers rulles hver utrulling tilbake; tom med nginx og $realpath_root)', $k['etterBytte'] !== [], '', true);
    if ((string) $k['github']['token'] !== '') {
        echo "  merk  github.token står i konfigfila, som webserveren kan lese; bruk heller github.tokenFil (0600, bare driftsbrukeren)\n";
    }
    if ((string) $k['github']['tokenFil'] !== '') {
        $tf = (string) $k['github']['tokenFil'];
        $s('github.tokenFil kan leses, og bare av driftsbrukeren (0600)', is_readable($tf) && (@fileperms($tf) & 0077) === 0, $modus($tf));
    }
    if ((string) $k['sshNokkel'] !== '') {
        $s('deploy key finnes og kan leses', is_readable((string) $k['sshNokkel']), (string) $k['sshNokkel']);
        $kh = ut_known_hosts($k);
        $vert = preg_match('~^(?:ssh://)?(?:[^@/]+@)?(\[[^\]]+\]|[^:/]+)~', (string) $k['kilde'], $m) ? $m[1] : 'github.com';
        [$kkode] = ut_prosess(['ssh-keygen', '-F', $vert, '-f', $kh], ['tid' => 10]);
        $s("known_hosts har vertsnøkkelen til $vert", is_readable($kh) && $kkode === 0, $kh . (is_readable($kh) ? '' : ' finnes ikke eller kan ikke leses'));
    }
    [$kode, $ut, $err] = ut_prosess([(string) $k['git'], '--version'], ['tid' => 10]);
    $s('git finnes', $kode === 0, trim($ut . $err));
    if ($kode === 0 && (string) $k['kilde'] !== '') {
        [$kode, $ut, $err] = ut_prosess([(string) $k['git'], 'ls-remote', (string) $k['kilde'], 'refs/heads/' . $k['gren']], ['env' => ut_git_env($k), 'tid' => 60]);
        $sha = substr(trim($ut), 0, 40);
        $s('git ls-remote når grenen ' . $k['gren'] . ' i kilden', $kode === 0 && preg_match('/^[0-9a-f]{40}\z/', $sha) === 1, ut_kort($err, 300));
        if ($sha !== '') {
            $gjSha = $gj !== null ? (ut_info($k, $gj)['sha'] ?? '') : '';
            echo '  info  ' . $k['gren'] . ' er ' . substr($sha, 0, 12) . ', serveren kjører ' . ($gjSha !== '' ? substr($gjSha, 0, 12) : '(ingen utgave)')
                . ($sha === $gjSha ? ' (samme)' : ' (ny kode venter)') . "\n";
        }
    }
    if (!empty($k['github']['krevGronneSjekker']) && $gj !== null) {
        [$svar, $tekst] = ut_github_sjekker($k, (string) (ut_info($k, $gj)['sha'] ?? ''));
        $s('GitHub-API-et svarer for sjekkene', $svar !== 'feil', $tekst);
    }
    echo "\n$ok ok, $feil feil\n";
    return $feil === 0 ? 0 : 1;
}

/* ---------- første installasjon ---------- */

function ut_chown(string $sti, string $bruker, ?string $gruppe = null): void
{
    if (function_exists('posix_geteuid') && posix_geteuid() !== 0) {
        return; // bare root kan bytte eier; som driftsbrukeren selv er eieren allerede riktig
    }
    @lchown($sti, $bruker);
    if ($gruppe !== null) {
        @lchgrp($sti, $gruppe);
    }
}

/**
 * Som root kjøres installeren bare fra filer som eies av root, i mapper bare root kan endre (ellers kunne den som eier
 * utsjekken, endre koden root kjører). Gir feilteksten, eller null.
 */
function ut_rotkopi_feil(): ?string
{
    $daarlige = [];
    foreach ([__FILE__, __DIR__ . '/utrulling-felles.php'] as $f) {
        $st = @lstat($f);
        if ($st === false || $st['uid'] !== 0 || ($st['mode'] & 0022) !== 0 || is_link($f)) {
            $daarlige[] = $f;
        }
    }
    for ($m = __DIR__; ; $m = dirname($m)) {
        $st = @lstat($m);
        // En mappe med sticky-bit (som /tmp) er trygg: andre kan ikke flytte eller slette det root har laget der.
        if ($st === false || $st['uid'] !== 0 || (($st['mode'] & 0022) !== 0 && ($st['mode'] & 01000) === 0)) {
            $daarlige[] = $m;
        }
        if ($m === '/' || $m === '.' || dirname($m) === $m) {
            break;
        }
    }
    if ($daarlige === []) {
        return null;
    }
    return "installer: som root kjøres installeren bare fra en kopi som eies av root, ikke fra utsjekken (den kan endres av andre"
        . " enn root): " . implode(', ', $daarlige) . ".\nKopier de to filene først, og kjør kopien:\n"
        . "  sudo install -D -m 0644 -t /usr/local/lib/navigatoren-installer navigator/verktoy/utrull.php navigator/verktoy/utrulling-felles.php\n"
        . "  sudo php /usr/local/lib/navigatoren-installer/utrull.php installer …\n(se INSTALL.md, «Første installasjon»).";
}

/**
 * Første installasjon, del 1 (som root, eller som driftsbrukeren selv): mappene med eiere og rettigheter, kopien av
 * data/ og konfig/ fra utsjekken, og konfig/utrulling.php. Så lages den første utgaven i del 2
 * (ut_installer_utgave), som alltid kjører som driftsbrukeren: som root startes den med runuser.
 */
function ut_installer(array $valg): int
{
    $root = function_exists('posix_geteuid') && posix_geteuid() === 0;
    $bruker = (string) ($valg['bruker'] ?? 'deploy');
    $webgruppe = (string) ($valg['webgruppe'] ?? 'www-data');
    $fra = isset($valg['fra']) ? rtrim((string) $valg['fra'], '/') : null;
    foreach (['rot', 'tilstand', 'kilde', 'repo'] as $p) {
        if (empty($valg[$p])) {
            throw new UtFeil("installer: --$p mangler.\n" . UT_BRUK);
        }
    }
    $rot = rtrim((string) $valg['rot'], '/');
    $tilstand = rtrim((string) $valg['tilstand'], '/');
    if (!str_starts_with($rot, '/') || !str_starts_with($tilstand, '/')) {
        throw new UtFeil('installer: --rot og --tilstand må være absolutte stier.');
    }
    if ($root && ($t = ut_rotkopi_feil()) !== null) {
        throw new UtFeil($t);
    }
    $pw = function_exists('posix_getpwnam') ? posix_getpwnam($bruker) : null;
    if (function_exists('posix_getpwnam') && $pw === false) {
        throw new UtFeil("installer: driftsbrukeren $bruker finnes ikke (se INSTALL.md, avsnitt 2).");
    }
    if (!$root && function_exists('posix_getpwuid') && (posix_getpwuid(posix_geteuid())['name'] ?? '') !== $bruker) {
        throw new UtFeil("installer: kjør som root (sudo), eller som driftsbrukeren $bruker selv.");
    }
    if (file_exists("$rot/current") || is_link("$rot/current")) {
        throw new UtFeil("installer: $rot/current finnes allerede. Bruk utrull.php kjor for nye utgaver.");
    }
    $gren = (string) ($valg['gren'] ?? 'main');
    if (!ut_gren_gyldig($gren)) {
        throw new UtFeil('installer: ugyldig gren.');
    }
    if ($fra !== null && !is_file("$fra/navigator/api/index.php")) {
        throw new UtFeil("installer: $fra/navigator/api/index.php finnes ikke (--fra skal være rota av git-utsjekken).");
    }
    echo "Installerer automatisk oppdatering i $rot (tilstand $tilstand, driftsbruker $bruker, webgruppe $webgruppe).\n";
    // Mappene. ko/ har sticky-bit: webserveren skriver ønsker der, men kan ikke bytte ut filer som tilhører andre.
    // Som root: mappene kan eies av driftsbrukeren fra et tidligere forsøk. En symlenke der ville fått chmod og chown til å
    // gjelde målet (lchown følger ikke lenker, men chmod gjør det), så da stopper installeren i stedet.
    foreach ([$rot, "$rot/releases", "$rot/delt", "$rot/delt/data", "$rot/delt/konfig", $tilstand, "$tilstand/ko", "$tilstand/logg"] as $m) {
        if (is_link($m)) {
            throw new UtFeil("installer: $m er en symlenke. Fjern den og kjør installeren på nytt.");
        }
    }
    foreach ([[$rot, 0755], ["$rot/releases", 0755], ["$rot/delt", 0755]] as [$m, $modus]) {
        if (!is_dir($m) && !@mkdir($m, $modus, true)) {
            throw new UtFeil("installer: kan ikke lage $m.");
        }
        ut_chown($m, $bruker, $bruker);
        @chmod($m, $modus);
    }
    foreach ([["$rot/delt/data", 02775], ["$rot/delt/konfig", 0750], [$tilstand, 02750], ["$tilstand/ko", 03770], ["$tilstand/logg", 02750]] as [$m, $modus]) {
        if (!is_dir($m) && !@mkdir($m, 0755, true)) {
            throw new UtFeil("installer: kan ikke lage $m.");
        }
        ut_chown($m, $bruker, $webgruppe);
        @chmod($m, $modus);
    }
    // data/ og konfig/ fra den gamle utsjekken (med eiere og rettigheter); hurtigbufferen lages på nytt.
    if ($fra !== null) {
        $tomData = (scandir("$rot/delt/data") ?: []) === ['.', '..'];
        if ($tomData) {
            [$kode, , $err] = ut_prosess(['cp', '-a', "$fra/navigator/data/.", "$rot/delt/data/"], ['tid' => 600]);
            if ($kode !== 0) {
                throw new UtFeil('installer: kopien av data/ feilet: ' . ut_kort($err));
            }
            foreach (array_merge(["$rot/delt/data/.cache", "$rot/delt/data/.bygg.laas"], glob("$rot/delt/data/.ny-*") ?: []) as $f) {
                ut_fjern($f);
            }
            ut_chown("$rot/delt/data", $bruker, $webgruppe);
            @chmod("$rot/delt/data", 02775);
            echo "  Kopierte $fra/navigator/data til $rot/delt/data (med versjonsmappene og .aktiv).\n";
        } else {
            echo "  $rot/delt/data har innhold fra før; ikke kopiert.\n";
        }
        foreach (glob("$fra/navigator/konfig/*.php") ?: [] as $f) {
            $mal = "$rot/delt/konfig/" . basename($f);
            if (!is_link($f) && is_file($f) && !file_exists($mal)) {
                [$kode, , $err] = ut_prosess(['cp', '-a', $f, $mal], ['tid' => 30]);
                if ($kode !== 0) {
                    throw new UtFeil('installer: kopien av ' . basename($f) . ' feilet: ' . ut_kort($err));
                }
                echo '  Kopierte konfig/' . basename($f) . " til $rot/delt/konfig/ (med eier og rettighet).\n";
            }
        }
        if (is_dir("$fra/navigator/lagring") && count(scandir("$fra/navigator/lagring") ?: []) > 3) {
            echo "  Merk: $fra/navigator/lagring har innhold. I drift skal lagringen ligge utenfor webroten ('lagring' i roller.php); den flyttes ikke.\n";
        }
    }
    // Konfigen for utrullingen
    $konfig = "$rot/delt/konfig/utrulling.php";
    if (!file_exists($konfig)) {
        $kilde = (string) $valg['kilde'];
        $ssh = (bool) preg_match('~^(ssh://|[^/:@]+@[^/:]+:)~', $kilde);
        $hjem = is_array($pw) && ($pw['dir'] ?? '') !== '' && $pw['dir'] !== '/nonexistent' ? $pw['dir'] : "/home/$bruker";
        $sshNokkel = (string) ($valg['ssh-nokkel'] ?? ($ssh ? "$hjem/.ssh/navigator_deploy" : ''));
        $etter = isset($valg['etter-bytte']) && (string) $valg['etter-bytte'] !== '' ? [(string) $valg['etter-bytte']] : [];
        $v = static fn($x): string => var_export($x, true);
        $tekst = "<?php\n// Konfig for den automatiske utrullingen fra GitHub, laget av «utrull.php installer» " . gmdate('Y-m-d') . ".\n"
            . "// Alle valgene står forklart i navigator/konfig/utrulling.php.eksempel og INSTALL.md, avsnitt 12.\n"
            . "// Fila har hemmeligheter: deploy:www-data 0640. Endre den med sudoedit.\n"
            . "return [\n"
            . '    \'rot\' => ' . $v($rot) . ",\n"
            . '    \'tilstand\' => ' . $v($tilstand) . ",\n"
            . "    // Hvor koden hentes fra, og grenen serveren følger.\n"
            . '    \'kilde\' => ' . $v($kilde) . ",\n"
            . '    \'gren\' => ' . $v($gren) . ",\n"
            . "    // Den private delen av deploy key (bare lesetilgang i GitHub). github.com må stå i known_hosts i samme mappe\n"
            . "    // (INSTALL.md, «Deploy key»). Tom for et offentlig repo over HTTPS.\n"
            . '    \'sshNokkel\' => ' . $v($sshNokkel) . ",\n"
            . "    'github' => [\n"
            . '        \'repo\' => ' . $v((string) $valg['repo']) . ",\n"
            . "        // Secret for webhooken i GitHub (Settings → Webhooks). Legg den også i passordhvelvet.\n"
            . '        \'hemmelighet\' => ' . $v(bin2hex(random_bytes(32))) . ",\n"
            . "        // true: rull bare ut commits der sjekkene i GitHub Actions er grønne (INSTALL.md, «Sjekker i GitHub»).\n"
            . "        'krevGronneSjekker' => false,\n"
            . "        // Privat repo med krevGronneSjekker: fil med et finkornet token (bare «Checks: Read-only»), eid av\n"
            . "        // driftsbrukeren med 0600. Ikke tokenet selv her: denne fila kan leses av webserveren.\n"
            . "        'tokenFil' => '',\n"
            . "    ],\n"
            . "    // Adressen til tilganger.no. Røyktesten etter byttet går hit.\n"
            . '    \'adresse\' => ' . $v((string) ($valg['adresse'] ?? '')) . ",\n"
            . "    // Nøkkelen røyktesten bruker mot /api/utrulling.\n"
            . '    \'statusNokkel\' => ' . $v(bin2hex(random_bytes(32))) . ",\n"
            . "    // Kommandoen som får PHP til å bruke den nye koden etter byttet (med sudoers-regelen i INSTALL.md):\n"
            . "    //   Apache med mod_php:  'sudo -n /usr/bin/systemctl reload apache2'\n"
            . "    //   Apache med PHP-FPM:  'sudo -n /usr/bin/systemctl reload php8.3-fpm'\n"
            . "    //   nginx med PHP-FPM og \$realpath_root (som i nginx.conf.eksempel): ingenting, la lista være tom.\n"
            . "    // Med Apache MÅ den fylles ut: ellers ser røyktesten at PHP kjører den gamle koden, og hver utrulling rulles tilbake.\n"
            . '    \'etterBytte\' => ' . $v($etter) . ",\n"
            . "];\n";
        if (!utr_skriv_atomisk($konfig, $tekst, 0640)) {
            throw new UtFeil("installer: kan ikke skrive $konfig.");
        }
        ut_chown($konfig, $bruker, $webgruppe);
        echo "  Skrev $konfig med ny hemmelighet for webhooken og ny statusnøkkel.\n";
    } else {
        echo "  $konfig finnes; brukes som den er.\n";
    }
    // Del 2 som driftsbrukeren: git, den første utgaven, sjekkene (php -l, php -S) og byttet.
    if ($root && $bruker !== 'root') {
        $kommando = array_merge(['runuser', '-u', $bruker, '--', PHP_BINARY, __FILE__, 'installer-utgave', '--konfig', $konfig],
            $fra !== null ? ['--fra', $fra] : [], !empty($valg['tving']) ? ['--tving'] : []);
        $p = proc_open($kommando, [0 => ['file', '/dev/null', 'r'], 1 => STDOUT, 2 => STDERR], $ror, sys_get_temp_dir());
        if (!is_resource($p)) {
            throw new UtFeil("installer: kan ikke starte runuser for $bruker.");
        }
        $kode = proc_close($p);
        if ($kode !== 0) {
            fwrite(STDERR, "tilganger.no-utrulling: installer stoppet i del 2 (som $bruker). Mappene og konfigen er laget; rett feilen og kjør installeren på nytt.\n");
        }
        return $kode;
    }
    return ut_installer_utgave(['konfig' => $konfig, 'fra' => $fra, 'tving' => !empty($valg['tving'])]);
}

/** Første installasjon, del 2 (som driftsbrukeren): det bare repoet, den første utgaven, sjekkene og current. */
function ut_installer_utgave(array $valg): int
{
    $fra = isset($valg['fra']) && $valg['fra'] !== null ? rtrim((string) $valg['fra'], '/') : null;
    if (empty($valg['konfig'])) {
        throw new UtFeil('installer-utgave: --konfig mangler (kjøres av «utrull.php installer»).');
    }
    $k = utr_konfig((string) $valg['konfig'], true);
    ut_k($k);
    ut_krev_konfig($k);
    ut_krev_eier($k);
    $rot = $k['rot'];
    if (file_exists("$rot/current") || is_link("$rot/current")) {
        throw new UtFeil("installer: $rot/current finnes allerede. Bruk utrull.php kjor for nye utgaver.");
    }
    if ($fra !== null) {
        // git i utsjekken kjøres som driftsbrukeren, og bare når utsjekken eies av den eller av root (ellers kunne
        // .git/config i en annen brukers utsjekk kjøre kommandoer som driftsbrukeren).
        $euid = function_exists('posix_geteuid') ? posix_geteuid() : null;
        $eier = @fileowner("$fra/.git");
        if ($euid !== null && !in_array($eier, [0, $euid], true)) {
            $navn = function_exists('posix_getpwuid') ? (posix_getpwuid((int) $eier)['name'] ?? (string) $eier) : (string) $eier;
            throw new UtFeil("installer: $fra/.git eies av $navn, ikke av driftsbrukeren eller root. Utsjekken skal eies av driftsbrukeren (INSTALL.md, avsnitt 2).");
        }
        $gitFra = static fn(array $args, int $tid = 60): array => ut_prosess(array_merge(['git', '-c', 'safe.directory=' . $fra, '-C', $fra], $args),
            ['tid' => $tid, 'env' => ['GIT_TERMINAL_PROMPT' => '0', 'LC_ALL' => 'C']]);
        [$kode, $ut, $err] = $gitFra(['rev-parse', '--verify', 'HEAD^{commit}'], 30);
        $sha = trim($ut);
        if ($kode !== 0 || !preg_match('/^[0-9a-f]{40}\z/', $sha)) {
            throw new UtFeil("installer: $fra er ikke en git-utsjekk: " . ut_kort($err));
        }
        [, $endret] = $gitFra(['status', '--porcelain', '--untracked-files=no', '--', '.', ':!navigator/data']);
        if (trim($endret) !== '' && empty($valg['tving'])) {
            throw new UtFeil("installer: utsjekken har lokale endringer som ikke følger med til den nye utgaven:\n" . rtrim($endret)
                . "\nLegg dem inn i git (via main), eller kjør med --tving for å installere commit-en uten dem.");
        }
        if (!is_dir($k['repo'] . '/objects')) {
            [$kode, , $err] = ut_prosess(['git', 'init', '--bare', '--quiet', $k['repo']], ['tid' => 60]);
            if ($kode !== 0) {
                throw new UtFeil('installer: git init --bare feilet: ' . ut_kort($err));
            }
        }
        [$kode, , $err] = $gitFra(['push', '--quiet', '--no-verify', $k['repo'], "+$sha:refs/navigator/installert"], 600);
        if ($kode !== 0) {
            throw new UtFeil('installer: kopien av commit-en til ' . $k['repo'] . ' feilet: ' . ut_kort($err));
        }
        echo '  Første utgave er commit-en som kjører i utsjekken: ' . substr($sha, 0, 12) . ".\n";
    } else {
        $sha = ut_hent($k);
        echo '  Første utgave er tuppen av ' . $k['gren'] . ': ' . substr($sha, 0, 12) . ".\n";
    }
    $navn = ut_lag_utgave($k, $sha);
    if ($fra === null) {
        // Uten --fra er delt/data tom: legg datafilene fra git i utgaven der før sjekkene (navigator/data i utgaven er en
        // symlenke hit, og sjekkene krever data/.htaccess og meta.json). Filer som finnes fra før, beholdes.
        ut_synk_data($k, ut_releases($k) . "/$navn", null);
    }
    $feil = ut_sjekk_utgave($k, ut_releases($k) . "/$navn", $sha);
    if ($feil !== []) {
        ut_fjern(ut_releases($k) . "/$navn");
        throw new UtFeil("installer: utgaven bestod ikke sjekkene:\n  " . implode("\n  ", $feil));
    }
    ut_bytt($k, $navn, $fra === null); // dataene fra utsjekken beholdes som de er
    $info = ut_info($k, $navn);
    ut_skriv_status($k, ['kjorer' => false, 'gjeldende' => ['utgave' => $navn, 'sha' => $sha, 'utrullet' => time(), 'melding' => $info['emne'] ?? null],
        'forrige' => null, 'sisteSjekk' => null, 'gren' => null, 'avvist' => null, 'avvisteSha' => [],
        'sisteForsok' => ['start' => time(), 'slutt' => time(), 'sha' => $sha, 'resultat' => 'installert', 'melding' => "Installert $navn fra " . ($fra ?? $k['kilde']) . '.']]);
    $meg = function_exists('posix_getpwuid') ? (posix_getpwuid(posix_geteuid())['name'] ?? 'deploy') : 'deploy';
    echo "  Laget releases/$navn og current -> releases/$navn.\n\nNeste steg (se INSTALL.md, «Automatisk oppdatering fra GitHub»):\n"
        . "  1. Les {$k['_konfigsti']} (sudoedit). Med Apache må etterBytte fylles ut.\n"
        . "  2. Pek webserveren på $rot/current/navigator (DocumentRoot / root) og last den inn på nytt.\n"
        . "  3. Legg inn sudoers-regelen for etterBytte (Apache), og sjekk: sudo -u $meg php $rot/current/navigator/verktoy/utrull.php sjekk\n"
        . "  4. Slå på cron eller systemd for $meg, og første kjøring: sudo -u $meg php $rot/current/navigator/verktoy/utrull.php kjor\n"
        . "     (til da sier status «iOrden»: false, fordi ingen sjekk mot GitHub er gjort ennå).\n"
        . "  5. Lag webhooken i GitHub.\n"
        . "  Den gamle utsjekken" . ($fra !== null ? " ($fra)" : '') . " er ikke endret; slett den når alt virker.\n";
    return 0;
}

/* ---------- argumentene ---------- */

function ut_argumenter(array $args): array
{
    $kommando = null;
    $pos = [];
    $valg = [];
    $medVerdi = ['--konfig', '--fra', '--rot', '--tilstand', '--kilde', '--repo', '--adresse', '--bruker', '--webgruppe', '--gren', '--ssh-nokkel',
        '--etter-bytte'];
    $uten = ['--tving', '--tillat-tilbakespoling', '--stille'];
    for ($i = 0; $i < count($args); $i++) {
        $a = $args[$i];
        if (str_starts_with($a, '--')) {
            $verdi = null;
            if (str_contains($a, '=')) {
                [$a, $verdi] = explode('=', $a, 2);
            }
            if (in_array($a, $uten, true) && $verdi === null) {
                $valg[substr($a, 2)] = true;
            } elseif (in_array($a, $medVerdi, true)) {
                if ($verdi === null) {
                    if (!isset($args[$i + 1])) {
                        throw new InvalidArgumentException("$a mangler en verdi.");
                    }
                    $verdi = $args[++$i];
                }
                $valg[substr($a, 2)] = $verdi;
            } else {
                throw new InvalidArgumentException("Ukjent valg: $a");
            }
        } elseif ($kommando === null) {
            $kommando = $a;
        } else {
            $pos[] = $a;
        }
    }
    return [$kommando ?? 'hjelp', $pos, $valg];
}

function ut_main(array $argv): int
{
    try {
        [$kommando, $pos, $valg] = ut_argumenter(array_slice($argv, 1));
    } catch (InvalidArgumentException $e) {
        fwrite(STDERR, $e->getMessage() . "\n" . UT_BRUK . "\n");
        return 2;
    }
    if (in_array($kommando, ['hjelp', '-h', '--help'], true)) {
        echo UT_BRUK, "\n\nSe dokumentasjonen øverst i navigator/verktoy/utrull.php og INSTALL.md, «Automatisk oppdatering fra GitHub».\n";
        return 0;
    }
    ut_stille(!empty($valg['stille']));
    try {
        if ($kommando === 'installer') {
            return ut_installer($valg);
        }
        if ($kommando === 'installer-utgave') {
            return ut_installer_utgave($valg); // del 2 av installer, som driftsbrukeren (startes av installer)
        }
        $k = utr_konfig($valg['konfig'] ?? null);
        ut_k($k);
        return match ($kommando) {
            'kjor' => ut_kjor($k, ['tving' => !empty($valg['tving']), 'tillat_tilbakespoling' => !empty($valg['tillat-tilbakespoling'])]),
            'status' => ut_status($k),
            'tilbake' => ut_tilbake($k, $pos[0] ?? null, !empty($valg['tving'])),
            'sjekk' => ut_sjekk($k),
            default => throw new InvalidArgumentException("Ukjent kommando: $kommando"),
        };
    } catch (InvalidArgumentException $e) {
        fwrite(STDERR, $e->getMessage() . "\n" . UT_BRUK . "\n");
        return 2;
    } catch (UtFeil $e) {
        fwrite(STDERR, 'tilganger.no-utrulling: ' . $e->getMessage() . "\n");
        if ((ut_k()['tilstand'] ?? '') !== '' && is_dir(ut_k()['tilstand'])) {
            ut_stille(true);
            ut_logg('FEIL. ' . $e->getMessage());
        }
        return 1;
    }
}

exit(ut_main($argv));
