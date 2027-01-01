<?php
/**
 * Tester Egne roller og skreddersydde tilgangspakker (api/roller.php) over HTTP, med hele flyten:
 * innlogging med e-post (engangslenke), arbeidsområde, roller, skreddersydde pakker, samlet tilgang og eksport,
 * delingslenke (lesetilgang) og fornying, redaktører og invitasjoner, endringslogg, sletting, utfasede roller og tjenester
 * i eldre lagrede valg (fjernes stille: vises ikke, gir ingen feil, og er borte etter neste lagring), e-postene (navn og bunntekst som siste linje), og feiltilfeller
 * (ugyldige/utløpte/brukte lenker, validering, størrelsesgrenser, rate-begrensning, sperret lagring, ingen e-post i svar).
 *
 * Lagringen: filrettigheter, skadede, byttede og ukjente filformater avvises uten at noe skrives (også filer fra en
 * utviklingsutgave med et annet format), ryddingen går forbi slike filer, og ingen hemmeligheter i loggene.
 *
 * Skriptet starter selv en egen utviklingsserver med en midlertidig lagringsmappe og testkonfig (e-post i logg-modus),
 * og stopper den og sletter mappa etterpå. Den virkelige lagringsmappa (navigator/lagring) berøres ikke.
 *   php navigator/verktoy/test-roller.php [port]          (standard 8791)
 * Avslutter med kode 0 når alt er grønt, ellers 1.
 */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

$PORT = (int) ($argv[1] ?? 8791);
$BASIS = "http://127.0.0.1:$PORT";
$NAV = dirname(__DIR__);
$TMP = sys_get_temp_dir() . '/datanavigator-test-roller-' . bin2hex(random_bytes(4));
$LAGRING = "$TMP/lagring";
mkdir($TMP, 0700, true);
$HEMMELIGHET = bin2hex(random_bytes(32));
$KONFIG = [
    'lagring' => $LAGRING,
    'hemmelighet' => $HEMMELIGHET,
    'epost' => ['metode' => 'logg'],
    'skribenter' => ['Skribent@eksempel.kommune.no' => 'Kari Skribent'],
    'grenser' => ['epostMellomrom' => 1, 'epostPerTime' => 5, 'ipPerTime' => 60, 'invitasjonerPerTime' => 20],
];
file_put_contents("$TMP/konfig.php", "<?php return " . var_export($KONFIG, true) . ";\n");

$server = proc_open(['php', '-S', "127.0.0.1:$PORT", '-t', $NAV, "$NAV/router.php"], [0 => ['file', '/dev/null', 'r'],
    1 => ['file', "$TMP/server.log", 'a'], 2 => ['file', "$TMP/server.log", 'a']], $rør, null,
    ['DATANAVIGATOR_KONFIG' => "$TMP/konfig.php"] + getenv());
register_shutdown_function(function () use (&$server, $TMP) {
    if (is_resource($server)) {
        proc_terminate($server);
        proc_close($server);
    }
    exec('rm -rf ' . escapeshellarg($TMP));
});
for ($i = 0; $i < 50 && @fsockopen('127.0.0.1', $PORT) === false; $i++) {
    usleep(100000);
}

$ok = 0;
$feil = 0;
$ALLE_SVAR = [];

function hent(string $metode, string $sti, ?array $kropp = null, array $hoder = [], ?string $raa = null): array
{
    global $BASIS, $ALLE_SVAR;
    $innhold = $raa ?? ($kropp === null ? '' : json_encode($kropp, JSON_UNESCAPED_UNICODE));
    if ($innhold !== '' && !preg_grep('/^content-type:/i', $hoder)) {
        $hoder[] = 'Content-Type: application/json';
    }
    $ctx = stream_context_create(['http' => ['method' => $metode, 'ignore_errors' => true, 'timeout' => 60,
        'header' => implode("\r\n", $hoder), 'content' => $innhold]]);
    $svar = @file_get_contents($BASIS . $sti, false, $ctx);
    $status = 0;
    $h = [];
    foreach ($http_response_header ?? [] as $linje) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $linje, $m)) {
            $status = (int) $m[1];
            $h = [];
        } elseif (str_contains($linje, ':')) {
            [$k, $v] = explode(':', $linje, 2);
            $h[strtolower(trim($k))] = trim($v);
        }
    }
    // En innlogget redaktør ser adressene. Alle andre svar skal være uten.
    if (!preg_grep('/^x-nokkel:/i', $hoder) && !str_contains((string) $svar, '"nokkel"')) {
        $ALLE_SVAR[] = implode("\n", $http_response_header ?? []) . "\n" . $svar;
    }
    $json = is_string($svar) && $svar !== '' ? json_decode($svar, true) : null;
    return ['status' => $status, 'hoder' => $h, 'kropp' => (string) $svar, 'json' => $json];
}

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

function vis(array $r): string
{
    return $r['status'] . ' ' . substr($r['kropp'], 0, 300);
}

/** Siste lenke i e-postloggen til adressen. */
function lenke_til(string $epost): ?string
{
    global $LAGRING;
    $logg = (string) @file_get_contents("$LAGRING/epost.logg");
    $deler = preg_split('/^---- /m', $logg);
    $token = null;
    foreach ($deler as $d) {
        if (str_contains($d, "Til: $epost\n") && preg_match('~#/roller/inn/([A-Za-z0-9_-]{43})~', $d, $m)) {
            $token = $m[1];
        }
    }
    return $token;
}

function siste_epost(string $epost): string
{
    global $LAGRING;
    $ut = '';
    foreach (preg_split('/^---- /m', (string) @file_get_contents("$LAGRING/epost.logg")) as $d) {
        if (str_contains($d, "Til: $epost\n")) {
            $ut = $d;
        }
    }
    return $ut;
}

function logg_inn(string $epost): array
{
    $r = hent('POST', '/api/konto/lenke', ['epost' => $epost]);
    $t = lenke_til($epost);
    $inn = hent('POST', '/api/konto/inn', ['token' => (string) $t, 'passord' => 'fire blå hester løper']);
    return ['nokkel' => $inn['json']['nokkel'] ?? '', 'aid' => $inn['json']['arbeidsomrade'] ?? null, 'svar' => $inn, 'send' => $r];
}

function n(string $nokkel): array
{
    return ['X-Nokkel: ' . $nokkel];
}

/**
 * Leser en ArchiMate-eksport (Open Group Model Exchange File Format). Gir ['feil' => tekst eller '', 'modell' => navn,
 * 'el' => [id => [type, navn, egenskaper]], 'rel' => [id => [type, kilde, mål, egenskaper]], 'noder' => antall, 'koblinger' => antall].
 */
function archimate(string $xml): array
{
    $NS = 'http://www.opengroup.org/xsd/archimate/3.0/';
    $XSI = 'http://www.w3.org/2001/XMLSchema-instance';
    $ut = ['feil' => '', 'modell' => '', 'el' => [], 'rel' => [], 'noder' => 0, 'koblinger' => 0];
    $d = new DOMDocument();
    if ($xml === '' || !@$d->loadXML($xml, LIBXML_NONET)) {
        return ['feil' => 'ikke velformet XML'] + $ut;
    }
    $m = $d->documentElement;
    if ($m->localName !== 'model' || $m->namespaceURI !== $NS) {
        return ['feil' => 'rotelementet er ikke model i ArchiMate-navnerommet'] + $ut;
    }
    $x = new DOMXPath($d);
    $x->registerNamespace('a', $NS);
    $ut['modell'] = (string) $x->evaluate('string(a:name[@xml:lang="nb"])', $m);
    $defs = [];
    foreach ($x->query('a:propertyDefinitions/a:propertyDefinition', $m) as $p) {
        $defs[$p->getAttribute('identifier')] = (string) $x->evaluate('string(a:name)', $p);
    }
    $eg = function (DOMElement $e) use ($x, $defs) {
        $r = [];
        foreach ($x->query('a:properties/a:property', $e) as $p) {
            $r[$defs[$p->getAttribute('propertyDefinitionRef')] ?? '?'] = (string) $x->evaluate('string(a:value)', $p);
        }
        return $r;
    };
    $ider = [];
    foreach ($x->query('//*[@identifier]') as $e) {
        $ider[] = $e->getAttribute('identifier');
    }
    $ugyldige = array_filter($ider, fn($i) => !preg_match('/^[A-Za-z_][A-Za-z0-9._-]*\z/', $i));
    if ($ugyldige !== [] || count($ider) !== count(array_unique($ider))) {
        return ['feil' => 'ugyldige eller like identifikatorer: ' . implode(' ', array_slice($ugyldige, 0, 3))] + $ut;
    }
    foreach ($x->query('a:elements/a:element', $m) as $e) {
        $ut['el'][$e->getAttribute('identifier')] = [$e->getAttributeNS($XSI, 'type'), (string) $x->evaluate('string(a:name)', $e), $eg($e)];
    }
    foreach ($x->query('a:relationships/a:relationship', $m) as $e) {
        $ut['rel'][$e->getAttribute('identifier')] = [$e->getAttributeNS($XSI, 'type'), $e->getAttribute('source'), $e->getAttribute('target'), $eg($e)];
    }
    foreach ($ut['rel'] as $id => [, $k, $t]) {
        if (!isset($ut['el'][$k], $ut['el'][$t])) {
            return ['feil' => "relasjonen $id peker på et element som ikke finnes"] + $ut;
        }
    }
    $noder = [];
    foreach ($x->query('a:views/a:diagrams/a:view/a:node', $m) as $e) {
        $noder[$e->getAttribute('identifier')] = true;
        if (!isset($ut['el'][$e->getAttribute('elementRef')])) {
            return ['feil' => 'en node i visningen peker på et element som ikke finnes'] + $ut;
        }
    }
    foreach ($x->query('a:views/a:diagrams/a:view/a:connection', $m) as $e) {
        if (!isset($ut['rel'][$e->getAttribute('relationshipRef')], $noder[$e->getAttribute('source')], $noder[$e->getAttribute('target')])) {
            return ['feil' => 'en kobling i visningen peker på noe som ikke finnes'] + $ut;
        }
        $ut['koblinger']++;
    }
    $ut['noder'] = count($noder);
    return $ut;
}

/** En lagret fil som JSON, eller null. */
function les_fil(string $fil): ?array
{
    $v = is_file($fil) ? json_decode((string) file_get_contents($fil), true) : null;
    return is_array($v) ? $v : null;
}

/** Lagrer en fil direkte på disken (med rettighet 0600, som tilganger.no). */
function skriv_fil(string $fil, array $d): void
{
    file_put_contents($fil, json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    chmod($fil, 0600);
}

/** Det lagrede arbeidsområdet slik det ligger på disken. */
function lagret(string $aid): array
{
    global $LAGRING;
    return les_fil("$LAGRING/arbeidsomrader/$aid.json") ?? [];
}

/** Endrer det lagrede arbeidsområdet direkte på disken, som om det var lagret før de utfasede valgene ble tatt ut av dataene. */
function endre_lagret(string $aid, callable $f): void
{
    global $LAGRING;
    skriv_fil("$LAGRING/arbeidsomrader/$aid.json", $f(lagret($aid)));
}

/** Rollen med id-en i en liste av roller (eller []). */
function rolle_i(array $roller, string $id): array
{
    return array_column($roller, null, 'id')[$id] ?? [];
}

function lenkefil(string $token): string
{
    global $LAGRING;
    return "$LAGRING/lenker/" . hash('sha256', $token) . '.json';
}

$SKR_PERSONALLEDER = [
    ['nav_syfo_oppgi-narmesteleder', ['access', 'read', 'write'], 'pakke:oppgi-naermeste-leder'],
    ['nav_syfo_dialog', ['access', 'read', 'write'], 'pakke:sykefravaer-personopplysninger-saerlig-kategori'],
    ['nav_syfo_oppfolgingsplan', ['access'], 'pakke:sykefravaer-personopplysninger-saerlig-kategori'],
    ['nav_syfo_dialogmote', ['access'], 'pakke:sykefravaer-personopplysninger-saerlig-kategori'],
    ['nav_sykepenger_sykmelding', ['access'], 'pakke:sykefravaer-personopplysninger-saerlig-kategori'],
    ['nav_sykepenger_soeknad', ['access'], 'pakke:lonn-personopplysninger-saerlig-kategori'],
    ['nav_forebygge-og-redusere-sykefravar_sykefravarsstatistikk', ['access'], 'pakke:sykefravaer'],
    ['app_ssb_ra0182-01', ['instantiate', 'read', 'write'], 'pakke:sykefravaer'],
    ['nav_rekruttering_stillingsannonser', ['access'], 'pakke:ansettelsesforhold'],
    ['nav_yrkesskade_skademelding', ['access'], 'pakke:ansettelsesforhold'],
];
$SKR_SKOLELEDER = [
    ['udir-nasjonalt-skoleregister-les-og-skriv', ['access'], 'pakke:skoleleder'],
    ['udir-tavla-les-og-skriv', ['access'], 'pakke:skoleleder'],
    ['udir-tilsyn-les', ['access'], 'pakke:barnehagemyndighet'],
    ['app_udir_digilaer-registrering-altinn3', ['instantiate', 'read', 'write', 'complete'], 'pakke:skoleleder'],
    ['app_nfk_henvisning-pedagogisk-skole', ['instantiate', 'read', 'write'], 'pakke:skoleleder'],
    ['app_nfk_fysio-ergo-barn-henvisning', ['instantiate', 'read', 'write'], 'pakke:skoleleder'],
    ['minid-i-skolen', ['scopeaccess'], 'pakke:skoleleder'],
    ['app_staf_melding-bedrift', ['instantiate', 'read', 'write'], 'pakke:skoleleder'],
];

$EIER = 'personal.leder@eksempel.kommune.no';
$RED = 'kollega.redaktor@eksempel.kommune.no';
$RED2 = 'dagny.tredje@eksempel.kommune.no';
$NY = 'ny.person@eksempel.kommune.no';
$UTLOPT = 'utlopt.lenke@eksempel.kommune.no';
$FINNES_IKKE = 'finnes.ikke@eksempel.kommune.no';
$EPOSTER = [$EIER, $RED, $RED2, $NY, $UTLOPT, $FINNES_IKKE];

$r = hent('GET', '/api/meta');
if ($r['status'] !== 200) {
    fwrite(STDERR, "Testserveren svarer ikke på $BASIS.\n" . @file_get_contents("$TMP/server.log") . vis($r) . "\n");
    exit(1);
}

echo "sperret lagring og konfig\n";
hent('POST', '/api/konto/lenke', ['epost' => 'oppvarming@eksempel.no']); // lager lagringsmappa
sjekk('lagringsmappa er laget med .htaccess (Require all denied)', str_contains((string) @file_get_contents("$LAGRING/.htaccess"), 'Require all denied'));
sjekk('lagringsmappa har rettighet 0700', (fileperms($LAGRING) & 0777) === 0700, decoct(fileperms($LAGRING) & 0777));
foreach (['/lagring/', '/lagring/.htaccess', '/lagring/epost.logg', '/lagring/kontoer/x.json', '/LAGRING/epost.logg', '//lagring/epost.logg',
    '/%6cagring/epost.logg', '/./lagring/epost.logg', '/konfig/roller.php.eksempel', '/konfig/roller.php', '/api/roller.php', '/api/../lagring/x'] as $sti) {
    $x = hent('GET', $sti);
    sjekk("$sti gir 403/404", in_array($x['status'], [403, 404], true), (string) $x['status']);
}
sjekk('navigator/.htaccess sperrer lagring/ og konfig/', str_contains((string) file_get_contents("$NAV/.htaccess"), 'lagring|konfig'));
sjekk('navigator/konfig/.htaccess sperrer alt', str_contains((string) file_get_contents("$NAV/konfig/.htaccess"), 'Require all denied'));
sjekk('api/.htaccess sperrer roller.php', str_contains((string) file_get_contents("$NAV/api/.htaccess"), 'index\.php'));
$gi = (string) file_get_contents("$NAV/.gitignore");
sjekk('.gitignore har lagring/ og konfig/roller.php', str_contains($gi, "lagring/") && str_contains($gi, 'konfig/roller.php'));

echo "send lenke: validering\n";
foreach ([['epost' => ''], ['epost' => 'ikke-en-adresse'], ['epost' => "a@b.no\nBcc: x@y.no"], ['epost' => ['a@b.no']], ['epost' => str_repeat('a', 250) . '@b.no'], []] as $b) {
    $x = hent('POST', '/api/konto/lenke', $b);
    sjekk('ugyldig e-post gir 400 (' . substr(json_encode($b), 0, 40) . ')', $x['status'] === 400, vis($x));
}
$x = hent('POST', '/api/konto/lenke', null, ['Content-Type: text/plain'], 'epost=a@b.no');
sjekk('ikke JSON gir 415', $x['status'] === 415, vis($x));
$x = hent('POST', '/api/konto/lenke', null, [], '{"epost":');
sjekk('ugyldig JSON gir 400', $x['status'] === 400, vis($x));
$x = hent('POST', '/api/konto/lenke', null, [], '["a@b.no"]');
sjekk('JSON-liste gir 400', $x['status'] === 400, vis($x));
$x = hent('POST', '/api/konto/lenke', null, [], json_encode(['epost' => 'a@b.no', 'x' => str_repeat('x', 300000)]));
sjekk('kropp over 256 KB gir 413', $x['status'] === 413, vis($x));
$x = hent('GET', '/api/konto/lenke');
sjekk('GET /api/konto/lenke gir 405 med Allow', $x['status'] === 405 && ($x['hoder']['allow'] ?? '') === 'POST', vis($x));
sjekk('ukjent rute under konto gir 404', hent('GET', '/api/konto/x')['status'] === 404);
sjekk('svar har Cache-Control: no-store', ($x['hoder']['cache-control'] ?? '') === 'no-store');

echo "innlogging med engangslenke\n";
time_sleep_until(floor(microtime(true)) + 1); // grensen teller hele sekunder: begge forsøkene under må komme i det samme
$s1 = hent('POST', '/api/konto/lenke', ['epost' => $EIER]);
sjekk('send lenke gir 202', $s1['status'] === 202, vis($s1));
sjekk('svar på send lenke har ingen-store og ingen e-post', ($s1['hoder']['cache-control'] ?? '') === 'no-store' && !str_contains($s1['kropp'], 'personal'));
$t1 = lenke_til($EIER);
sjekk('lenken står i e-postloggen (logg-modus)', $t1 !== null);
sjekk('e-posten for ny adresse sier at det opprettes et arbeidsområde', str_contains(siste_epost($EIER), 'opprettes et tomt arbeidsområde'));
sjekk('e-posten sier 30 minutter og én gang', str_contains(siste_epost($EIER), '30 minutter og kan brukes én gang'));
$x = hent('POST', '/api/konto/lenke', ['epost' => $EIER]);
sjekk('ny lenke straks etter gir 429 med Retry-After', $x['status'] === 429 && isset($x['hoder']['retry-after']), vis($x));
$x = hent('POST', '/api/konto/inn', ['token' => $t1, 'passord' => 'fire blå hester løper']);
sjekk('lenken logger inn (200, nøkkel, adressen, nytt arbeidsområde)', $x['status'] === 200 && strlen($x['json']['nokkel'] ?? '') === 43
    && ($x['json']['epost'] ?? '') === $EIER && preg_match('/^[0-9a-f]{20}$/', (string) ($x['json']['arbeidsomrade'] ?? '')), vis($x));
$NE = $x['json']['nokkel'] ?? '';
$AID = $x['json']['arbeidsomrade'] ?? '';
$x = hent('POST', '/api/konto/inn', ['token' => $t1, 'passord' => 'fire blå hester løper']);
sjekk('brukt lenke gir 410 «brukt»', $x['status'] === 410 && ($x['json']['kode'] ?? '') === 'brukt', vis($x));
foreach (['', 'abc', str_repeat('A', 43), str_repeat('A', 42) . '!', $t1 . 'x'] as $t) {
    $x = hent('POST', '/api/konto/inn', ['token' => $t, 'passord' => 'fire blå hester løper']);
    sjekk('ugyldig lenke gir 404 «ugyldig» (' . substr($t, 0, 8) . '…)', $x['status'] === 404 && ($x['json']['kode'] ?? '') === 'ugyldig', vis($x));
}
hent('POST', '/api/konto/lenke', ['epost' => $UTLOPT]);
$tu = lenke_til($UTLOPT);
$l = les_fil(lenkefil($tu));
$l['utloper'] = time() - 1;
skriv_fil(lenkefil($tu), $l);
$x = hent('POST', '/api/konto/inn', ['token' => $tu, 'passord' => 'fire blå hester løper']);
sjekk('utløpt lenke gir 410 «utlopt»', $x['status'] === 410 && ($x['json']['kode'] ?? '') === 'utlopt', vis($x));
sjekk('lenker lagres hashet (tokenet finnes ikke i noen fil)', trim((string) shell_exec('grep -rl ' . escapeshellarg($tu) . ' ' . escapeshellarg($LAGRING) . ' --exclude=epost.logg')) === '');
sjekk('nøkler lagres hashet', trim((string) shell_exec('grep -rl ' . escapeshellarg($NE) . ' ' . escapeshellarg($LAGRING))) === '');

echo "likt svar om adressen finnes eller ikke\n";
sleep(1);
$a = hent('POST', '/api/konto/lenke', ['epost' => $EIER]);
$b = hent('POST', '/api/konto/lenke', ['epost' => $FINNES_IKKE]);
sjekk('samme status og kropp for kjent og ukjent adresse', $a['status'] === 202 && $a['status'] === $b['status'] && $a['kropp'] === $b['kropp'], vis($a) . ' / ' . vis($b));
sjekk('e-post til kjent adresse er til å velge passord', str_contains(siste_epost($EIER), 'ba om å velge passord'));
sjekk('ingen konto lages før lenken brukes', count(glob("$LAGRING/kontoer/*.json")) === 1, (string) count(glob("$LAGRING/kontoer/*.json")));

echo "konto\n";
$x = hent('GET', '/api/konto', null, n($NE));
sjekk('GET /api/konto viser adressen og arbeidsområdet', $x['status'] === 200 && ($x['json']['epost'] ?? '') === $EIER
    && count($x['json']['arbeidsomrader'] ?? []) === 1 && ($x['json']['arbeidsomrader'][0]['rolle'] ?? '') === 'eier', vis($x));
sjekk('uten nøkkel gir 401', hent('GET', '/api/konto')['status'] === 401);
sjekk('feil nøkkel gir 401', hent('GET', '/api/konto', null, n(str_repeat('A', 43)))['status'] === 401);
sjekk('nøkkel i cookie gjelder ikke (CSRF-vern)', hent('GET', '/api/konto', null, ['Cookie: X-Nokkel=' . $NE])['status'] === 401);

echo "arbeidsområde\n";
$x = hent('PUT', "/api/arbeidsomrade/$AID", ['navn' => 'Eksempel kommune – oppvekst'], n($NE));
sjekk('endre navn', $x['status'] === 200 && ($x['json']['arbeidsomrade']['navn'] ?? '') === 'Eksempel kommune – oppvekst', vis($x));
sjekk('PUT uten nøkkel gir 401', hent('PUT', "/api/arbeidsomrade/$AID", ['navn' => 'x'])['status'] === 401);
sjekk('PUT med tomt navn gir 400', hent('PUT', "/api/arbeidsomrade/$AID", ['navn' => '  '], n($NE))['status'] === 400);
sjekk('PUT med for langt navn gir 400', hent('PUT', "/api/arbeidsomrade/$AID", ['navn' => str_repeat('æ', 81)], n($NE))['status'] === 400);
sjekk('PUT med kontrolltegn gir 400', hent('PUT', "/api/arbeidsomrade/$AID", ['navn' => "a\u{0007}b"], n($NE))['status'] === 400);
sjekk('PUT med retningstegn (bidi) gir 400', hent('PUT', "/api/arbeidsomrade/$AID", ['navn' => "a\u{202E}b"], n($NE))['status'] === 400);
sjekk('ukjent arbeidsområde gir 404', hent('GET', '/api/arbeidsomrade/' . str_repeat('0', 20), null, n($NE))['status'] === 404);
sjekk('ugyldig id gir 404', hent('GET', '/api/arbeidsomrade/..%2F..%2Fetc', null, n($NE))['status'] === 404);
$x = hent('GET', "/api/arbeidsomrade/$AID", null, n($NE));
$W = $x['json'];
sjekk('GET som redaktør: tilgang rediger, delingslenke, medlemmer, merknad', $x['status'] === 200 && ($W['tilgang'] ?? '') === 'rediger'
    && isset($W['delingslenke']) && count($W['medlemmer'] ?? []) === 1 && str_contains($W['merknad'] ?? '', 'Ikke en funksjon i Altinn'), vis($x));
$DEL = $W['delingslenke'] ?? '';
$x = hent('POST', '/api/arbeidsomrade', ['navn' => 'Eksempel kommune – helse og omsorg'], n($NE));
sjekk('opprett arbeidsområde nr. 2', $x['status'] === 201, vis($x));
$AID2 = $x['json']['arbeidsomrade']['id'] ?? '';
sjekk('GET /api/konto viser to arbeidsområder', count(hent('GET', '/api/konto', null, n($NE))['json']['arbeidsomrader'] ?? []) === 2);

echo "roller\n";
$x = hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'Personalleder', 'behov' => 'Leder med personalansvar: sykefravær, nærmeste leder, rekruttering.', 'ansvarlig' => 'HR-sjef'], n($NE));
sjekk('opprett rolle Personalleder', $x['status'] === 201 && isset($x['json']['rolle']), vis($x));
$R_PL = $x['json']['rolle'] ?? '';
sjekk('samme navn igjen gir 409', hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'personalleder'], n($NE))['status'] === 409);
sjekk('ukjent Altinn-pakke gir 400', hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'pakker' => ['finnes-ikke']], n($NE))['status'] === 400);
sjekk('ugyldig pakke-id gir 400', hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'pakker' => ['../x']], n($NE))['status'] === 400);
sjekk('pakker som tekst gir 400', hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'pakker' => 'lonn'], n($NE))['status'] === 400);
sjekk('for mange pakker gir 400', hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'pakker' => array_fill(0, 251, 'lonn')], n($NE))['status'] === 400);
sjekk('ukjent skreddersydd pakke gir 400', hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'skreddersydde' => ['pfinnes']], n($NE))['status'] === 400);
sjekk('for langt behov gir 400', hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'behov' => str_repeat('a', 1001)], n($NE))['status'] === 400);
// Roller kan ikke legges til (tilgang deles ut som tilgangspakker og enkelttilganger); lagrede rollevalg beholdes.
// Tidligere godtok API-et nye id-er i altinnRoller; nå lages den eldre rollen ved å skrive valget rett i fila.
$x = hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'altinnRoller' => ['daglig-leder']], n($NE));
sjekk('ny rolle (altinnRoller) gir 400 med felt altinnRoller og forklaring om tilgangspakker', $x['status'] === 400 && ($x['json']['felt'] ?? '') === 'altinnRoller'
    && str_contains($x['json']['feil'] ?? '', 'tilgangspakker og enkelttilganger'), vis($x));
// Utfasede roller (data/fjernede.json, f.eks. a0236 og den ukjente koden sens) fjernes stille.
$x = hent('POST', "/api/arbeidsomrade/$AID/roller?versjon=begge", ['navn' => 'Arkivleder', 'altinnRoller' => ['a0236'], 'pakker' => ['lonn']], n($NE));
sjekk('utfaset rolle fjernes stille ved opprettelse (også med versjon=begge fra en eldre klient)', $x['status'] === 201
    && (rolle_i($x['json']['roller'] ?? [], $x['json']['rolle'] ?? '')['altinnRoller'] ?? null) === [] && !str_contains($x['kropp'], 'a0236'), vis($x));
$R_ARK = $x['json']['rolle'] ?? '';
$lagretRoller = fn() => rolle_i(lagret($AID)['roller'] ?? [], $R_ARK)['altinnRoller'] ?? null;
sjekk('den utfasede rollen er ikke lagret', $lagretRoller() === [], json_encode($lagretRoller()));
endre_lagret($AID, function (array $ws) use ($R_ARK): array {
    foreach ($ws['roller'] as &$r) {
        if ($r['id'] === $R_ARK) {
            $r['altinnRoller'] = ['daglig-leder'];
        }
    }
    return $ws;
});
endre_lagret($AID, function (array $ws) use ($R_ARK): array {
    foreach ($ws['roller'] as &$r) {
        if ($r['id'] === $R_ARK) {
            $r['altinnRoller'] = ['a0236', 'daglig-leder', 'sens'];
        }
    }
    return $ws;
});
$x = hent('GET', "/api/arbeidsomrade/$AID", null, n($NE));
sjekk('eldre lagret rolle med utfasede roller: åpnes uten feil, og de vises ikke i noen form', $x['status'] === 200 && !str_contains($x['kropp'], 'a0236')
    && !str_contains($x['kropp'], '"sens"') && !str_contains($x['kropp'], '"skjult"') && !preg_match('/"altinn[2]"/', $x['kropp']) && !str_contains($x['kropp'], 'finnesIkke')
    && (rolle_i($x['json']['roller'] ?? [], $R_ARK)['altinnRoller'] ?? null) === ['daglig-leder'], vis($x));
$xs = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_ARK/samlet", null, n($NE));
sjekk('… heller ikke i samlet tilgang', $xs['status'] === 200 && !str_contains($xs['kropp'], 'a0236') && array_column($xs['json']['kilder'] ?? [], 'id') === ['lonn', 'daglig-leder'],
    json_encode(array_column($xs['json']['kilder'] ?? [], 'id')));
sjekk('visningen alene lagrer ikke (valget står i fila til neste lagring)', $lagretRoller() === ['a0236', 'daglig-leder', 'sens'], json_encode($lagretRoller()));
$x = hent('PUT', "/api/arbeidsomrade/$AID/roller/$R_ARK", ['navn' => 'Arkivleder', 'behov' => 'Arkiv.'], n($NE));
sjekk('neste lagring fjerner de utfasede rollene stille', $x['status'] === 200 && $lagretRoller() === ['daglig-leder'], vis($x) . ' ' . json_encode($lagretRoller()));
$lg = hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE));
sjekk('endringsloggen nevner ikke de utfasede rollene (bare endringen brukeren gjorde)', $lg['status'] === 200 && !str_contains($lg['kropp'], 'a0236')
    && ($lg['json']['logg'][0]['detaljer'] ?? '') === 'Endret tjenestelig behov.', substr($lg['kropp'], 0, 400));
$lgc = hent('GET', "/api/arbeidsomrade/$AID/logg?format=csv", null, n($NE));
sjekk('endringsloggen som CSV nevner heller ikke de utfasede rollene', $lgc['status'] === 200 && !str_contains($lgc['kropp'], 'a0236'));
$x = hent('PUT', "/api/arbeidsomrade/$AID/roller/$R_ARK", ['altinnRoller' => ['a0236', 'daglig-leder']], n($NE));
sjekk('utfaset rolle sendt fra en eldre klient fjernes stille (200, ikke lagret)', $x['status'] === 200 && $lagretRoller() === ['daglig-leder'], vis($x));
$x = hent('PUT', "/api/arbeidsomrade/$AID/roller/$R_ARK", ['altinnRoller' => ['daglig-leder', 'styreleder']], n($NE));
sjekk('PUT med en ny rolle ved siden av den lagrede gir 400, og ingenting lagres', $x['status'] === 400 && ($x['json']['felt'] ?? '') === 'altinnRoller'
    && $lagretRoller() === ['daglig-leder'], vis($x));
$x = hent('PUT', "/api/arbeidsomrade/$AID/roller/$R_ARK", ['altinnRoller' => ['daglig-leder', 'agent', 'dsb', 'regnskap-okonomi-rapport']], n($NE));
sjekk('tekniske koblinger og koder ingen kan ha (agent, dsb, pakke-id som rollekode) fjernes stille som de utfasede', $x['status'] === 200
    && $lagretRoller() === ['daglig-leder'], vis($x));

// Den interne rollen Hovedadministrator og vergemålsområdene er tilgangspakker: lagrede valg flyttes til tilgangspakkene,
// med én linje i endringsloggen. Samlet tilgang blir den pakken gir (8 tjenester), ikke alle 135 pakkene (≈1 349).
$x = hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'Gammel hovedadministrator', 'pakker' => ['lonn']], n($NE));
$R_HADM = $x['json']['rolle'] ?? '';
endre_lagret($AID, function (array $ws) use ($R_HADM): array {
    foreach ($ws['roller'] as &$r) {
        if ($r['id'] === $R_HADM) {
            $r['altinnRoller'] = ['hovedadministrator', 'nav-pensjon', 'kontaktperson-kommune', 'agent'];
        }
    }
    return $ws;
});
$loggFor = fn() => hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE))['json']['logg'] ?? [];
$antLogg = count($loggFor());
$hadmLagret = fn() => rolle_i(lagret($AID)['roller'] ?? [], $R_HADM);
$x = hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $DEL]);
$rd = rolle_i($x['json']['roller'] ?? [], $R_HADM);
sjekk('delingslenken viser rollen med Hovedadministrator og vergemålsområdet flyttet til tilgangspakker (i minnet, ikke lagret)', $x['status'] === 200
    && ($rd['pakker'] ?? null) === ['lonn', 'hovedadministrator', 'vergemal-nav-pensjon'] && ($rd['altinnRoller'] ?? null) === ['kontaktperson-kommune']
    && ($hadmLagret()['altinnRoller'] ?? null) === ['hovedadministrator', 'nav-pensjon', 'kontaktperson-kommune', 'agent'] && count($loggFor()) === $antLogg, json_encode($rd));
$x = hent('GET', "/api/arbeidsomrade/$AID", null, n($NE));
$rr = rolle_i($x['json']['roller'] ?? [], $R_HADM);
$lg = $loggFor();
sjekk('når en redaktør åpner arbeidsområdet, lagres flyttingen (agent fjernes stille først ved neste lagring)', $x['status'] === 200
    && ($rr['pakker'] ?? null) === ['lonn', 'hovedadministrator', 'vergemal-nav-pensjon'] && ($rr['altinnRoller'] ?? null) === ['kontaktperson-kommune']
    && ($hadmLagret()['pakker'] ?? null) === ['lonn', 'hovedadministrator', 'vergemal-nav-pensjon']
    && ($hadmLagret()['altinnRoller'] ?? null) === ['kontaktperson-kommune', 'agent'], json_encode([$rr, $hadmLagret()]));
sjekk('… med én linje i endringsloggen fra tilganger.no', count($lg) === $antLogg + 1 && ($lg[0]['av'] ?? '') === 'tilganger.no' && ($lg[0]['type'] ?? '') === 'rolle.endret'
    && ($lg[0]['objekt'] ?? '') === 'Gammel hovedadministrator'
    && ($lg[0]['detaljer'] ?? '') === '«Hovedadministrator» og «Nav - Pensjon» er tilgangspakker i Altinn 3 og er flyttet fra roller til tilgangspakker. Samlet tilgang er regnet ut på nytt.',
    json_encode($lg[0] ?? null, JSON_UNESCAPED_UNICODE));
hent('GET', "/api/arbeidsomrade/$AID", null, n($NE));
sjekk('… bare én gang', count($loggFor()) === $antLogg + 1);
$xs = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_HADM/samlet", null, n($NE));
$hadm8 = count(hent('GET', '/api/pakke/hovedadministrator')['json']['tilganger'] ?? []);
$fraHadm = array_filter($xs['json']['tilganger'] ?? [], fn($t) => in_array('hovedadministrator', array_column($t['kilder'], 'id'), true));
sjekk('samlet tilgang: tilgangspakken Hovedadministrator gir sine 8 tjenester, ikke alle pakkene den kan gi videre', $xs['status'] === 200 && $hadm8 === 8 && count($fraHadm) === 8
    && array_column($xs['json']['kilder'] ?? [], 'type', 'id') === ['lonn' => 'pakke', 'hovedadministrator' => 'pakke', 'vergemal-nav-pensjon' => 'pakke', 'kontaktperson-kommune' => 'rolle'],
    json_encode([count($fraHadm), $xs['json']['kilder'] ?? null, $xs['json']['antall'] ?? null], JSON_UNESCAPED_UNICODE));
// Forventet: unionen av tjenestene i de tre pakkene og de direkte tjenestene til kontaktperson i kommune (fra API-et).
$forventTj = [];
foreach (['lonn', 'hovedadministrator', 'vergemal-nav-pensjon'] as $fp) {
    foreach (hent('GET', "/api/pakke/$fp")['json']['tilganger'] ?? [] as $t) {
        $forventTj[$t['tjeneste']['id']] = true;
    }
}
$kk = hent('GET', '/api/rolle/kontaktperson-kommune')['json'] ?? [];
foreach ($kk['direkteTilganger'] ?? [] as $t) {
    $forventTj[$t['tjeneste']['id']] = true;
}
$samTj = array_column(array_column($xs['json']['tilganger'] ?? [], 'tjeneste'), 'id');
sort($samTj);
$fv = array_keys($forventTj);
sort($fv);
sjekk('samlet tilgang: totalen er nøyaktig pakkene og kontaktperson i kommune (' . count($fv) . ' tjenester), ikke ≈1 349 tjenester fra de 135 pakkene',
    ($kk['antall']['direkteTilganger'] ?? -1) === ($kk['antall']['vist'] ?? -2) && count($fv) > 8
    && ($xs['json']['antall']['tjenester'] ?? 0) === count($fv) && $samTj === $fv
    && ($xs['json']['antall']['kilder'] ?? 0) === 4, json_encode([$xs['json']['antall'] ?? null, count($fv)]));
$xc = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_HADM/samlet?format=csv", null, n($NE));
$csvLinjer = array_slice(explode("\n", trim(str_replace("\r", '', $xc['kropp']))), 1);
$forventLinjer = array_sum(array_map(fn($t) => max(1, count($t['handlinger'])), $xs['json']['tilganger'] ?? []));
sjekk('eksport (CSV) gir de samme tallene: én linje per tjeneste og handling (' . $forventLinjer . ' linjer), 17 av dem fra Hovedadministrator', $xc['status'] === 200
    && count($csvLinjer) === $forventLinjer && count(array_filter($csvLinjer, fn($l) => str_contains($l, 'Tilgangspakke Hovedadministrator (hovedadministrator)'))) === 17,
    json_encode([count($csvLinjer), $forventLinjer]));
sjekk('slett rollen Gammel hovedadministrator', hent('DELETE', "/api/arbeidsomrade/$AID/roller/$R_HADM", [], n($NE))['status'] === 200);
sjekk('PUT ukjent rolle gir 404', hent('PUT', "/api/arbeidsomrade/$AID/roller/rfinnes", ['navn' => 'x'], n($NE))['status'] === 404);
sjekk('rolle i annet arbeidsområde gir 404', hent('PUT', "/api/arbeidsomrade/$AID2/roller/$R_PL", ['navn' => 'x'], n($NE))['status'] === 404);

echo "skreddersydde pakker\n";
$til = fn(array $l) => array_map(fn($x) => ['tjeneste' => $x[0], 'handlinger' => $x[1], 'kilde' => $x[2]], $l);
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'Personalleder', 'forRolle' => 'rfinnes', 'tilganger' => $til($SKR_PERSONALLEDER)], n($NE));
sjekk('ukjent forRolle gir 400 (felt forRolle), og ingen pakke lages', $x['status'] === 400 && ($x['json']['felt'] ?? '') === 'forRolle'
    && count(hent('GET', "/api/arbeidsomrade/$AID", null, n($NE))['json']['pakker'] ?? [1]) === 0, vis($x));
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'Personalleder', 'forRolle' => 123, 'tilganger' => $til($SKR_PERSONALLEDER)], n($NE));
sjekk('forRolle som ikke er tekst gir 400', $x['status'] === 400 && ($x['json']['felt'] ?? '') === 'forRolle', vis($x));
$x = hent('POST', "/api/arbeidsomrade/$AID2/pakker", ['navn' => 'Personalleder', 'forRolle' => $R_PL, 'tilganger' => $til($SKR_PERSONALLEDER)], n($NE));
sjekk('forRolle fra et annet arbeidsområde gir 400', $x['status'] === 400 && ($x['json']['felt'] ?? '') === 'forRolle', vis($x));
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'Personalleder', 'forRolle' => $R_PL, 'tilganger' => []], n($NE));
sjekk('uten tilganger gir 400', $x['status'] === 400, vis($x));
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'X', 'forRolle' => $R_PL,
    'tilganger' => [['tjeneste' => 'udir-tilsyn-les', 'handlinger' => ['access', 'delete'], 'kilde' => 'pakke:barnehagemyndighet']]], n($NE));
sjekk('handling som kilden ikke gir, gir 400 (kan aldri gi mer enn Altinn-kilden)', $x['status'] === 400 && str_contains($x['json']['feil'] ?? '', 'mer enn'), vis($x));
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'X', 'forRolle' => $R_PL,
    'tilganger' => [['tjeneste' => 'udir-tilsyn-les', 'handlinger' => ['access'], 'kilde' => 'pakke:lonn']]], n($NE));
sjekk('kilde som ikke gir tjenesten gir 400', $x['status'] === 400, vis($x));
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'X', 'forRolle' => $R_PL,
    'tilganger' => [['tjeneste' => 'finnes-ikke', 'handlinger' => ['access'], 'kilde' => 'pakke:lonn']]], n($NE));
sjekk('ukjent tjeneste gir 400', $x['status'] === 400, vis($x));
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'X', 'forRolle' => $R_PL,
    'tilganger' => [['tjeneste' => 'udir-tilsyn-les', 'handlinger' => [], 'kilde' => 'pakke:barnehagemyndighet']]], n($NE));
sjekk('tom handlingsliste gir 400', $x['status'] === 400, vis($x));
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'X', 'forRolle' => $R_PL,
    'tilganger' => array_fill(0, 501, ['tjeneste' => 'udir-tilsyn-les', 'handlinger' => ['access'], 'kilde' => 'pakke:barnehagemyndighet'])], n($NE));
sjekk('over 500 tilganger gir 400', $x['status'] === 400, vis($x));
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'Personalleder', 'forRolle' => $R_PL, 'tilganger' => $til($SKR_PERSONALLEDER),
    'beskrivelse' => 'Oppfølging av egne ansatte: sykefravær, nærmeste leder, rekruttering og yrkesskade.'], n($NE));
sjekk('opprett skreddersydd pakke Personalleder for rollen', $x['status'] === 201, vis($x));
$P_PL = $x['json']['pakke'] ?? '';
$pk = array_column($x['json']['pakker'] ?? [], null, 'id')[$P_PL] ?? [];
sjekk('pakken: 10 tjenester, 16 tilganger, laget for og brukt i rollen', ($pk['antall']['tjenester'] ?? 0) === 10 && ($pk['antall']['tilganger'] ?? 0) === 16
    && ($pk['lagetFor'] ?? '') === $R_PL && ($pk['brukesI'] ?? []) === [$R_PL], json_encode($pk['antall'] ?? null));
$x = hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'Skoleleder', 'behov' => 'Rektor i grunnskolen med personalansvar og ansvar for SFO.',
    'ansvarlig' => 'Kommunalsjef oppvekst', 'pakker' => ['sfo-leder'], 'skreddersydde' => [$P_PL]], n($NE));
sjekk('opprett rolle Skoleleder med SFO-leder og den skreddersydde pakken Personalleder (ingen arv)', $x['status'] === 201, vis($x));
$R_SL = $x['json']['rolle'] ?? '';
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'Skoleleder standard', 'forRolle' => $R_SL, 'tilganger' => $til($SKR_SKOLELEDER)], n($NE));
sjekk('opprett Skoleleder standard for rollen Skoleleder', $x['status'] === 201, vis($x));
$P_SL = $x['json']['pakke'] ?? '';
$sl = array_column($x['json']['roller'] ?? [], null, 'id')[$R_SL] ?? [];
sjekk('pakken legges til rollen den ble laget for', ($sl['skreddersydde'] ?? []) === [$P_PL, $P_SL], json_encode($sl['skreddersydde'] ?? null));
sjekk('Skoleleder: 20 tjenester, 36 tilganger, 6 tjenesteeiere, 3 kilder, 1 overlapp (som i skissen)', ($sl['antall'] ?? null) === ['tjenester' => 20, 'tilganger' => 36, 'tjenesteeiere' => 6, 'kilder' => 3, 'overlapp' => 1], json_encode($sl['antall'] ?? null));
$pl = array_column($x['json']['pakker'] ?? [], null, 'id')[$P_PL] ?? [];
sjekk('Personalleder-pakken brukes i 2 roller', count($pl['brukesI'] ?? []) === 2);
$x = hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_SL", ['tilganger' => array_merge($til($SKR_SKOLELEDER),
    [['tjeneste' => 'app_staf_melding-bedrift', 'handlinger' => ['delete'], 'kilde' => 'pakke:sfo-leder']])], n($NE));
sjekk('PUT pakke med ny tilgang fra annen kilde', $x['status'] === 200, vis($x));
sjekk('PUT pakke med for mye gir 400', hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_SL", ['tilganger' => [['tjeneste' => 'minid-i-skolen', 'handlinger' => ['write'], 'kilde' => 'pakke:skoleleder']]], n($NE))['status'] === 400);
sjekk('PUT pakke med samme navn som en annen gir 409', hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_SL", ['navn' => 'Personalleder'], n($NE))['status'] === 409);
$x = hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_SL", ['tilganger' => $til($SKR_SKOLELEDER), 'beskrivelse' => "Daglig drift av grunnskole.\nTo linjer."], n($NE));
sjekk('PUT pakke tilbake + beskrivelse med linjeskift', $x['status'] === 200, vis($x));

echo "En rolle kan ikke være kilde i en skreddersydd pakke\n";
$RTJ = 'altinn-profil-api-varslingsdaresser-for-virksomheter'; // gis av rolle:daglig-leder og av Altinn-pakker
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'Med rolle', 'tilganger' => [['tjeneste' => $RTJ, 'handlinger' => ['read'], 'kilde' => 'rolle:daglig-leder']]], n($NE));
sjekk('ny pakke med tilgang fra en rolle gir 400 (felt tilganger, «kan ikke være kilde»)', $x['status'] === 400 && ($x['json']['felt'] ?? '') === 'tilganger'
    && str_contains($x['json']['feil'] ?? '', 'kan ikke være kilde i en skreddersydd pakke'), vis($x));
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'Med pakke', 'tilganger' => [['tjeneste' => $RTJ, 'handlinger' => ['read'], 'kilde' => 'pakke:hovedadministrator']]], n($NE));
sjekk('samme tjeneste fra en Altinn-pakke godtas', $x['status'] === 201, vis($x));
$P_MP = $x['json']['pakke'] ?? '';
$x = hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_SL", ['tilganger' => array_merge($til($SKR_SKOLELEDER), [['tjeneste' => $RTJ, 'handlinger' => ['read'], 'kilde' => 'rolle:daglig-leder']])], n($NE));
sjekk('PUT som legger til en ny Altinn-rolle-kilde gir 400', $x['status'] === 400 && str_contains($x['json']['feil'] ?? '', 'kan ikke være kilde i en skreddersydd pakke'), vis($x));
// En eldre pakke med tilgang fra en Altinn-rolle (lagret før rollene ble utfaset som kilde): legges rett i fila.
$fil = "$LAGRING/arbeidsomrader/$AID.json";
$wsf = les_fil($fil);
foreach ($wsf['pakker'] as &$pp) {
    if ($pp['id'] === $P_SL) {
        $pp['tilganger'][] = ['tjeneste' => $RTJ, 'handlinger' => ['read', 'write'], 'kilde' => 'rolle:daglig-leder'];
    }
}
unset($pp);
skriv_fil($fil, $wsf);
$x = hent('GET', "/api/arbeidsomrade/$AID", null, n($NE));
$pk = array_column($x['json']['pakker'] ?? [], null, 'id')[$P_SL] ?? [];
sjekk('eldre pakke med Altinn-rolle-kilde vises, med rollen i oppslaget', $x['status'] === 200 && in_array('rolle:daglig-leder', array_column($pk['tilganger'] ?? [], 'kilde'), true)
    && isset($x['json']['oppslag']['roller']['daglig-leder']), json_encode($pk['tilganger'] ?? null));
$x = hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_SL", ['navn' => 'Skoleleder standard', 'tilganger' => $pk['tilganger'] ?? []], n($NE));
$pk2 = array_column($x['json']['pakker'] ?? [], null, 'id')[$P_SL] ?? [];
$rt = array_values(array_filter($pk2['tilganger'] ?? [], fn($t) => $t['kilde'] === 'rolle:daglig-leder'));
sjekk('eldre pakke kan lagres uendret: Altinn-rolle-kilden beholdes', $x['status'] === 200 && count($rt) === 1 && $rt[0]['handlinger'] === ['read', 'write'], vis($x));
$x = hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_SL", ['tilganger' => array_merge($til($SKR_SKOLELEDER), [['tjeneste' => $RTJ, 'handlinger' => ['read'], 'kilde' => 'rolle:daglig-leder']])], n($NE));
sjekk('eksisterende Altinn-rolle-kilde kan få færre handlinger', $x['status'] === 200, vis($x));
$x = hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_SL", ['tilganger' => array_merge($til($SKR_SKOLELEDER), [['tjeneste' => $RTJ, 'handlinger' => ['read', 'delete'], 'kilde' => 'rolle:daglig-leder']])], n($NE));
sjekk('eksisterende Altinn-rolle-kilde kan ikke få nye handlinger (400)', $x['status'] === 400 && str_contains($x['json']['feil'] ?? '', 'kan ikke være kilde i en skreddersydd pakke'), vis($x));
$x = hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_SL", ['tilganger' => array_merge($til($SKR_SKOLELEDER), [['tjeneste' => $RTJ, 'handlinger' => ['read'], 'kilde' => 'rolle:daglig-leder'],
    ['tjeneste' => $RTJ, 'handlinger' => ['read'], 'kilde' => 'rolle:styreleder']])], n($NE));
sjekk('en annen Altinn-rolle for samme tjeneste avvises (400)', $x['status'] === 400 && str_contains($x['json']['feil'] ?? '', 'kan ikke være kilde i en skreddersydd pakke'), vis($x));
$xs = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_SL/samlet", null, n($NE));
sjekk('samlet tilgang virker med eldre Altinn-rolle-kilde', $xs['status'] === 200 && in_array($RTJ, array_column(array_column($xs['json']['tilganger'] ?? [], 'tjeneste'), 'id'), true), vis($xs));
$xi = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_SL/samlet?format=integrasjon", null, n($NE));
$xc = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_SL/samlet?format=csv", null, n($NE));
$xa = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_SL/samlet?format=archimate", null, n($NE));
sjekk('eksport (integrasjon, CSV, ArchiMate) virker med eldre Altinn-rolle-kilde', $xi['status'] === 200 && $xc['status'] === 200 && $xa['status'] === 200
    && str_contains($xc['kropp'], $RTJ), $xi['status'] . ' ' . $xc['status'] . ' ' . $xa['status']);
$x = hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_SL", ['tilganger' => $til($SKR_SKOLELEDER)], n($NE));
$pk3 = array_column($x['json']['pakker'] ?? [], null, 'id')[$P_SL] ?? [];
sjekk('Altinn-rolle-kilden kan fjernes', $x['status'] === 200 && !in_array('rolle:daglig-leder', array_column($pk3['tilganger'] ?? [], 'kilde'), true), vis($x));
$x = hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_SL", ['tilganger' => array_merge($til($SKR_SKOLELEDER), [['tjeneste' => $RTJ, 'handlinger' => ['read'], 'kilde' => 'rolle:daglig-leder']])], n($NE));
sjekk('fjernet Altinn-rolle-kilde kan ikke legges tilbake (400)', $x['status'] === 400, vis($x));
sjekk('slett hjelpepakken', hent('DELETE', "/api/arbeidsomrade/$AID/pakker/$P_MP", null, n($NE))['status'] === 200);

echo "skreddersydde pakker felles for arbeidsområdet (uten forRolle)\n";
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'Felles oppfølging', 'beskrivelse' => 'Laget uten rolle.', 'tilganger' => $til(array_slice($SKR_PERSONALLEDER, 0, 2))], n($NE));
sjekk('pakke uten forRolle opprettes (201)', $x['status'] === 201, vis($x));
$P_F = $x['json']['pakke'] ?? '';
$pk = array_column($x['json']['pakker'] ?? [], null, 'id')[$P_F] ?? [];
sjekk('pakken uten rolle: lagetFor null og brukesI tom', array_key_exists('lagetFor', $pk) && $pk['lagetFor'] === null && ($pk['brukesI'] ?? null) === [], json_encode($pk));
sjekk('ingen rolle fikk pakken', !array_filter($x['json']['roller'] ?? [], fn($r) => in_array($P_F, $r['skreddersydde'], true)));
$lg = hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE))['json']['logg'] ?? [];
sjekk('endringsloggen: pakke.opprettet uten rolle, ingen rolle.endret', ($lg[0]['type'] ?? '') === 'pakke.opprettet' && ($lg[0]['objekt'] ?? '') === 'Felles oppfølging'
    && str_contains($lg[0]['detaljer'] ?? '', 'Felles for arbeidsområdet') && !(($lg[1]['type'] ?? '') === 'rolle.endret' && str_contains($lg[1]['detaljer'] ?? '', 'Felles oppfølging')), json_encode(array_slice($lg, 0, 2), JSON_UNESCAPED_UNICODE));
$roller = array_column($x['json']['roller'] ?? [], null, 'id');
$x = hent('PUT', "/api/arbeidsomrade/$AID/roller/$R_PL", ['skreddersydde' => array_merge($roller[$R_PL]['skreddersydde'] ?? [], [$P_F])], n($NE));
sjekk('felles pakke legges til rollen Personalleder', $x['status'] === 200, vis($x));
$x = hent('PUT', "/api/arbeidsomrade/$AID/roller/$R_SL", ['skreddersydde' => array_merge($roller[$R_SL]['skreddersydde'] ?? [], [$P_F])], n($NE));
sjekk('felles pakke legges til rollen Skoleleder', $x['status'] === 200, vis($x));
$pk = array_column($x['json']['pakker'] ?? [], null, 'id')[$P_F] ?? [];
sjekk('felles pakke: brukesI har 2 roller, lagetFor fortsatt null', count($pk['brukesI'] ?? []) === 2 && in_array($R_PL, $pk['brukesI'], true) && in_array($R_SL, $pk['brukesI'], true)
    && $pk['lagetFor'] === null, json_encode($pk['brukesI'] ?? null));
$x = hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'Bare felles', 'skreddersydde' => [$P_F]], n($NE));
sjekk('ny rolle med bare den felles pakken', $x['status'] === 201, vis($x));
$R_F = $x['json']['rolle'] ?? '';
$xs = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_F/samlet", null, n($NE));
sjekk('samlet tilgang for rolle med felles pakke: 2 tjenester, kilden er pakken', $xs['status'] === 200 && count($xs['json']['tilganger'] ?? []) === 2
    && in_array('Felles oppfølging', array_column($xs['json']['kilder'] ?? [], 'navn'), true), vis($xs));
$xs = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_F/samlet?format=archimate", null, n($NE));
sjekk('ArchiMate for rolle med felles pakke er gyldig', $xs['status'] === 200 && str_contains($xs['kropp'], 'Felles oppfølging') && archimate($xs['kropp'])['feil'] === '', substr($xs['kropp'], 0, 200));
$xs = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_F/samlet?format=csv", null, n($NE));
sjekk('CSV for rolle med felles pakke', $xs['status'] === 200 && str_contains($xs['kropp'], 'Felles oppfølging'), substr($xs['kropp'], 0, 200));
sjekk('slett rollen Bare felles', hent('DELETE', "/api/arbeidsomrade/$AID/roller/$R_F", null, n($NE))['status'] === 200);
$x = hent('DELETE', "/api/arbeidsomrade/$AID/pakker/$P_F", null, n($NE));
$roller = array_column($x['json']['roller'] ?? [], null, 'id');
sjekk('sletting av felles pakke fjerner den fra begge roller', $x['status'] === 200 && ($roller[$R_PL]['skreddersydde'] ?? null) === [$P_PL]
    && ($roller[$R_SL]['skreddersydde'] ?? null) === [$P_PL, $P_SL] && !in_array($P_F, array_column($x['json']['pakker'] ?? [], 'id'), true), vis($x));
$lg = hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE))['json']['logg'] ?? [];
sjekk('endringsloggen: pakke.slettet nevner begge rollene', ($lg[0]['type'] ?? '') === 'pakke.slettet' && str_contains($lg[0]['detaljer'] ?? '', 'tilgangsprofilene'), json_encode($lg[0] ?? null, JSON_UNESCAPED_UNICODE));

echo "samlet tilgang og eksport\n";
$x = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_SL/samlet", null, n($NE));
$S = $x['json'];
sjekk('samlet: 200 med tilganger, kilder, antall og merknad', $x['status'] === 200 && count($S['tilganger'] ?? []) === 20 && count($S['kilder'] ?? []) === 3 && isset($S['merknad']), vis($x));
$ov = array_values(array_filter($S['tilganger'] ?? [], fn($t) => $t['overlapp']));
sjekk('overlappen er Melding fra bedrift (SFO-leder og Skoleleder standard), Slett bare fra SFO-leder', count($ov) === 1 && $ov[0]['tjeneste']['id'] === 'app_staf_melding-bedrift'
    && in_array('delete', $ov[0]['handlinger'], true) && count($ov[0]['kilder']) === 2, json_encode($ov));
sjekk('kilde per tilgang har type, navn og handlinger', isset($S['tilganger'][0]['kilder'][0]['type'], $S['tilganger'][0]['kilder'][0]['navn'], $S['tilganger'][0]['kilder'][0]['handlinger']));
sjekk('handlingsnavn på norsk', ($S['handlingsnavn']['access'] ?? '') === 'Tilgang' && ($S['handlingsnavn']['instantiate'] ?? '') === 'Opprett');
$x = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_SL/samlet?format=csv", null, n($NE));
sjekk('CSV: text/csv, vedlegg, tjeneste-id, handling og kilde', $x['status'] === 200 && str_starts_with($x['hoder']['content-type'] ?? '', 'text/csv')
    && str_contains($x['hoder']['content-disposition'] ?? '', 'samlet-tilgang-skoleleder.csv') && str_contains($x['kropp'], '"app_staf_melding-bedrift"')
    && str_contains($x['kropp'], 'Skreddersydd pakke Skoleleder standard') && substr_count($x['kropp'], "\r\n") === 37, vis($x));
$x = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_SL/samlet?format=integrasjon", null, n($NE));
$J = json_decode($x['kropp'], true);
sjekk('JSON for integrasjon: format, tjenesteId, handlinger, kilder med URN', $x['status'] === 200 && ($J['format'] ?? '') === 'datanavigator.egen-rolle.v1'
    && count($J['tilganger'] ?? []) === 20 && isset($J['tilganger'][0]['tjenesteId'], $J['tilganger'][0]['handlinger'], $J['tilganger'][0]['kilder'])
    && str_starts_with((string) ($J['kilder'][0]['urn'] ?? ''), 'urn:altinn:accesspackage:') && str_contains($x['hoder']['content-disposition'] ?? '', 'attachment'), vis($x));
$x = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_SL/samlet?format=archimate", null, n($NE));
$A = archimate($x['kropp']);
sjekk('ArchiMate: application/xml, vedlegg .xml, velformet, riktig navnerom og modellnavn', $x['status'] === 200 && str_starts_with($x['hoder']['content-type'] ?? '', 'application/xml')
    && str_contains($x['hoder']['content-disposition'] ?? '', 'attachment') && str_contains($x['hoder']['content-disposition'] ?? '', 'samlet-tilgang-skoleleder.xml')
    && $A['feil'] === '' && $A['modell'] === 'Samlet tilgang for Skoleleder', $A['feil'] . ' ' . vis($x));
sjekk('ArchiMate: gyldige, unike ID-er; alle relasjoner, noder og koblinger peker på ID-er som finnes', $A['feil'] === '' && count($A['rel']) > 20
    && $A['noder'] === count($A['el']) && $A['koblinger'] === count($A['rel']), $A['feil']);
$at = fn(string $type) => array_filter($A['el'], fn($e) => $e[0] === $type);
$rt = fn(string $type, string $fra, string $til) => array_filter($A['rel'], fn($r) => $r[0] === $type && $A['el'][$r[1]][0] === $fra && $A['el'][$r[2]][0] === $til);
$egen = array_key_first(array_filter($A['el'], fn($e) => $e[0] === 'BusinessRole' && $e[1] === 'Skoleleder'));
sjekk('ArchiMate: arbeidsområdet er BusinessActor med Assignment til rollen (BusinessRole) med behov og ansvarlig', $egen !== null
    && count($rt('Assignment', 'BusinessActor', 'BusinessRole')) === 1 && array_values($rt('Assignment', 'BusinessActor', 'BusinessRole'))[0][2] === $egen
    && ($A['el'][$egen][2]['Ansvarlig'] ?? '') === 'Kommunalsjef oppvekst', json_encode($A['el'][$egen] ?? null, JSON_UNESCAPED_UNICODE));
$gr = array_column(array_map(fn($e) => [$e[1], $e[2]['Type'] ?? ''], $at('Grouping')), 1, 0);
sjekk('ArchiMate: tilgangspakken og de skreddersydde pakkene er Grouping, aggregert av rollen', ($gr['SFO-leder'] ?? '') === 'Tilgangspakke'
    && ($gr['Personalleder'] ?? '') === 'Skreddersydd pakke' && ($gr['Skoleleder standard'] ?? '') === 'Skreddersydd pakke'
    && count(array_filter($rt('Aggregation', 'BusinessRole', 'Grouping'), fn($r) => $r[1] === $egen)) === count($gr), json_encode($gr, JSON_UNESCAPED_UNICODE));
$tjA = array_column(array_map(fn($e) => [$e[2]['Tjeneste-id'] ?? '', $e], $at('ApplicationService')), 1, 0);
$mb = array_search($tjA['app_staf_melding-bedrift'] ?? null, $A['el'], true);
$mbRel = array_filter($A['rel'], fn($r) => $r[2] === $mb && $r[0] === 'Aggregation');
sjekk('ArchiMate: 20 tjenester (ApplicationService), aggregert av pakkene, handlingene som egenskap', count($tjA) === 20 && count($mbRel) === 2
    && count(array_filter($mbRel, fn($r) => str_contains($r[3]['Handlinger'] ?? '', 'Slett') && str_contains($r[3]['Handlingsnøkler'] ?? '', 'delete'))) === 1,
    json_encode(array_values($mbRel), JSON_UNESCAPED_UNICODE));
sjekk('ArchiMate: tjenesteeieren er BusinessActor med Association til tjenesten', count($rt('Association', 'BusinessActor', 'ApplicationService')) === 20
    && count($at('BusinessActor')) === 1 + count(array_unique(array_column(array_column($J['tilganger'], null), 'tjenesteeier'))));
$x = hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'R&D <"test"> \'x\'', 'behov' => 'A & B < C', 'pakker' => ['sfo-leder']], n($NE));
$R_XML = $x['json']['rolle'] ?? '';
$x = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_XML/samlet?format=archimate", null, n($NE));
$A = archimate($x['kropp']);
sjekk('ArchiMate: tekst med & < > " \' er XML-escapet', $x['status'] === 200 && $A['feil'] === '' && $A['modell'] === 'Samlet tilgang for R&D <"test"> \'x\''
    && str_contains($x['kropp'], 'R&amp;D &lt;&quot;test&quot;&gt;') && str_contains($x['kropp'], 'A &amp; B &lt; C'), $A['feil'] . ' ' . vis($x));
hent('DELETE', "/api/arbeidsomrade/$AID/roller/$R_XML", null, n($NE));
sjekk('ugyldig format gir 400', hent('GET', "/api/arbeidsomrade/$AID/roller/$R_SL/samlet?format=pdf", null, n($NE))['status'] === 400);
sjekk('samlet for ukjent rolle gir 404', hent('GET', "/api/arbeidsomrade/$AID/roller/rfinnes/samlet", null, n($NE))['status'] === 404);
sjekk('samlet uten nøkkel og delingslenke gir 404', in_array(hent('GET', "/api/arbeidsomrade/$AID/roller/$R_SL/samlet")['status'], [401, 404], true));
$xa = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_ARK/samlet", null, n($NE));
$xb = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_ARK/samlet?versjon=begge&a2=1", null, n($NE));
sjekk('samlet tilgang: versjon= og a2= ignoreres', $xa['status'] === 200 && $xb['status'] === 200 && ($xa['json']['tilganger'] ?? null) === ($xb['json']['tilganger'] ?? [])
    && ($xa['json']['kilder'] ?? null) === ($xb['json']['kilder'] ?? []), count($xa['json']['tilganger'] ?? []) . ' / ' . count($xb['json']['tilganger'] ?? []));

echo "enkelttilganger (tjenester valgt enkeltvis)\n";
$x = hent('GET', '/api/tjeneste/nav_syfo_dialog');
sjekk('/api/tjeneste gir enkeltHandlinger (alle handlinger pakkene og rollene gir)', ($x['json']['enkeltHandlinger'] ?? null) === ['read', 'write', 'subscribe', 'access'], vis($x));
sjekk('tjeneste som ikke kan delegeres enkeltvis har ingen enkeltHandlinger', (hent('GET', '/api/tjeneste/avfallsdeklarering')['json']['enkeltHandlinger'] ?? null) === []);
$e = fn(string $tid, array $h) => ['tjeneste' => $tid, 'handlinger' => $h];
$x = hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'enkelttilganger' => [$e('avfallsdeklarering', ['read'])]], n($NE));
sjekk('tjeneste som ikke kan delegeres enkeltvis gir 400', $x['status'] === 400 && str_contains($x['json']['feil'] ?? '', 'enkeltvis'), vis($x));
$x = hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'enkelttilganger' => [$e('nav_syfo_dialog', ['delete'])]], n($NE));
sjekk('handling som Altinn ikke gir for tjenesten gir 400', $x['status'] === 400 && str_contains($x['json']['feil'] ?? '', 'mer enn'), vis($x));
sjekk('enkelttilgang uten handlinger (når tjenesten har handlinger) gir 400', hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'enkelttilganger' => [$e('nav_syfo_dialog', [])]], n($NE))['status'] === 400);
sjekk('ukjent tjeneste gir 400', hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'enkelttilganger' => [$e('finnes-ikke', ['read'])]], n($NE))['status'] === 400);
sjekk('ugyldig form gir 400', hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'enkelttilganger' => ['nav_syfo_dialog']], n($NE))['status'] === 400);
sjekk('over 500 enkelttilganger gir 400', hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'enkelttilganger' => array_fill(0, 501, $e('nav_syfo_dialog', ['read']))], n($NE))['status'] === 400);
sjekk('tjeneste uten kjente regler kan ikke få handlinger', hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'enkelttilganger' => [$e('altinn-support-dashboard-production', ['read'])]], n($NE))['status'] === 400);
$UT = 'acn-migratedcorrespondence-3008-102'; // utfaset tjeneste (data/fjernede.json)
$x = hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'enkelttilganger' => [$e($UT, ['read'])]], n($NE));
sjekk('utfaset tjeneste som enkelttilgang fjernes stille (201, uten enkelttilganger)', $x['status'] === 201
    && (rolle_i($x['json']['roller'] ?? [], $x['json']['rolle'] ?? '')['enkelttilganger'] ?? null) === [] && !str_contains($x['kropp'], $UT), vis($x));
hent('DELETE', "/api/arbeidsomrade/$AID/roller/" . ($x['json']['rolle'] ?? 'rx'), null, n($NE));
$x = hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'Sykefraværskontakt', 'pakker' => ['sykefravaer-personopplysninger-saerlig-kategori'],
    'enkelttilganger' => [$e('nav_syfo_dialog', ['read']), $e('nav_syfo_dialog', ['write']), $e('udir-tilsyn-les', ['access']), $e('altinn-support-dashboard-production', [])]], n($NE));
sjekk('opprett rolle med pakke og enkelttilganger', $x['status'] === 201, vis($x));
$R_ENK = $x['json']['rolle'] ?? '';
$re = array_column($x['json']['roller'] ?? [], null, 'id')[$R_ENK] ?? [];
sjekk('like tjenester slås sammen, handlinger sortert', ($re['enkelttilganger'] ?? null) === [$e('nav_syfo_dialog', ['read', 'write']), $e('udir-tilsyn-les', ['access']), $e('altinn-support-dashboard-production', [])], json_encode($re['enkelttilganger'] ?? null));
sjekk('oppslag har tittel og enkeltvis for enkelttilgangene', ($x['json']['oppslag']['tjenester']['udir-tilsyn-les']['enkeltvis'] ?? null) === true
    && ($x['json']['oppslag']['tjenester']['nav_syfo_dialog']['enkeltHandlinger'] ?? null) === ['read', 'write', 'subscribe', 'access']);
$x = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_ENK/samlet", null, n($NE));
$S = $x['json'];
$st = array_column(array_map(fn($t) => ['id' => $t['tjeneste']['id']] + $t, $S['tilganger'] ?? []), null, 'id');
sjekk('samlet har kilden «Enkelttilgang» én gang', count(array_filter($S['kilder'] ?? [], fn($k) => $k['type'] === 'enkelttilgang' && $k['navn'] === 'Enkelttilgang')) === 1, json_encode($S['kilder'] ?? null));
sjekk('enkelttilgang som også gis av pakken er overlapp', ($st['nav_syfo_dialog']['overlapp'] ?? false) === true
    && in_array('enkelttilgang', array_column($st['nav_syfo_dialog']['kilder'] ?? [], 'type'), true), json_encode($st['nav_syfo_dialog'] ?? null));
sjekk('enkelttilgang alene: kilde Enkelttilgang, ikke overlapp', ($st['udir-tilsyn-les']['overlapp'] ?? true) === false && ($st['udir-tilsyn-les']['kilder'][0]['type'] ?? '') === 'enkelttilgang'
    && ($st['udir-tilsyn-les']['tjeneste']['enkeltvis'] ?? null) === true);
sjekk('tjeneste uten kjente regler er med uten handlinger', ($st['altinn-support-dashboard-production']['handlinger'] ?? null) === []);
$x = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_ENK/samlet?format=csv", null, n($NE));
sjekk('CSV: kilden «Enkelttilgang» og kolonnen kan_delegeres_enkeltvis', str_contains($x['kropp'], '"kan_delegeres_enkeltvis"') && str_contains($x['kropp'], '"udir-tilsyn-les";"Tilsyn – Lesetilgang";"Utdanningsdirektoratet";"access";"Tilgang";"Enkelttilgang";"nei";"ja"')
    && str_contains($x['kropp'], '"altinn-support-dashboard-production"'), substr($x['kropp'], 0, 300));
$J = json_decode(hent('GET', "/api/arbeidsomrade/$AID/roller/$R_ENK/samlet?format=integrasjon", null, n($NE))['kropp'], true);
sjekk('JSON for integrasjon: rolle.enkelttilganger med URN og kilde enkelttilgang', ($J['rolle']['enkelttilganger'][1] ?? null) === ['tjenesteId' => 'udir-tilsyn-les', 'urn' => 'urn:altinn:resource:udir-tilsyn-les', 'handlinger' => ['access']]
    && in_array('enkelttilgang', array_column($J['kilder'] ?? [], 'type'), true)
    && (array_column($J['tilganger'] ?? [], 'kanDelegeresEnkeltvis', 'tjenesteId')['udir-tilsyn-les'] ?? null) === true, json_encode($J['rolle'] ?? null));
$A = archimate(hent('GET', "/api/arbeidsomrade/$AID/roller/$R_ENK/samlet?format=archimate", null, n($NE))['kropp']);
$egen = array_key_first(array_filter($A['el'], fn($e) => $e[0] === 'BusinessRole' && $e[1] === 'Sykefraværskontakt'));
$udir = array_key_first(array_filter($A['el'], fn($e) => ($e[2]['Tjeneste-id'] ?? '') === 'udir-tilsyn-les'));
$sv = array_values(array_filter($A['rel'], fn($r) => $r[0] === 'Serving' && $r[1] === $udir && $r[2] === $egen));
sjekk('ArchiMate: enkelttilgang er Serving fra tjenesten til rollen, med handlingen og «kan delegeres enkeltvis»', $A['feil'] === '' && count($sv) === 1
    && ($sv[0][3]['Handlinger'] ?? '') === 'Tilgang' && ($A['el'][$udir][2]['Kan delegeres enkeltvis'] ?? '') === 'ja'
    && isset(array_column(array_map(fn($e) => [$e[2]['Tjeneste-id'] ?? '', 1], $A['el']), 1, 0)['altinn-support-dashboard-production']), $A['feil'] . ' ' . json_encode($sv, JSON_UNESCAPED_UNICODE));
endre_lagret($AID, function (array $ws) use ($R_ENK, $UT): array {
    foreach ($ws['roller'] as &$r) {
        if ($r['id'] === $R_ENK) {
            $r['enkelttilganger'][] = ['tjeneste' => $UT, 'handlinger' => ['read']];
        }
    }
    return $ws;
});
$lagretEnk = fn() => array_column(rolle_i(lagret($AID)['roller'] ?? [], $R_ENK)['enkelttilganger'] ?? [], 'tjeneste');
foreach (['' => 'JSON', '?format=csv' => 'CSV', '?format=integrasjon' => 'integrasjons-JSON', '?format=archimate' => 'ArchiMate'] as $q => $f) {
    $xs = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_ENK/samlet$q", null, n($NE));
    sjekk("eldre lagret rolle med utfaset enkelttilgang: samlet tilgang ($f) uten den, uten feil", $xs['status'] === 200 && !str_contains($xs['kropp'], 'acn-migratedcorrespondence'), substr($xs['kropp'], 0, 200));
}
$x = hent('GET', "/api/arbeidsomrade/$AID", null, n($NE));
sjekk('… og arbeidsområdet viser bare de tre andre enkelttilgangene', $x['status'] === 200 && !str_contains($x['kropp'], 'acn-migratedcorrespondence')
    && count(rolle_i($x['json']['roller'] ?? [], $R_ENK)['enkelttilganger'] ?? []) === 3, vis($x));
$x = hent('PUT', "/api/arbeidsomrade/$AID/roller/$R_ENK", ['enkelttilganger' => [$e('nav_syfo_dialog', ['read', 'subscribe']), $e($UT, ['read'])]], n($NE));
sjekk('PUT der en eldre klient sender den utfasede tjenesten tilbake: 200, og den lagres ikke', $x['status'] === 200 && !str_contains($x['kropp'], 'acn-migratedcorrespondence')
    && $lagretEnk() === ['nav_syfo_dialog'], vis($x) . ' ' . json_encode($lagretEnk()));
$lg = hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE))['json']['logg'] ?? [];
sjekk('endringsloggen nevner enkelttilgangene og handlingene, ikke den utfasede tjenesten', (bool) array_filter($lg, fn($l) => $l['type'] === 'rolle.endret'
    && str_contains($l['detaljer'], 'enkelttilgangene') && str_contains($l['detaljer'], 'Endret handlinger for'))
    && !str_contains(json_encode($lg, JSON_UNESCAPED_UNICODE), 'acn-migratedcorrespondence'), json_encode(array_slice($lg, 0, 3), JSON_UNESCAPED_UNICODE));
sjekk('opprettelsen i loggen nevner enkelttilgangene', (bool) array_filter($lg, fn($l) => $l['type'] === 'rolle.opprettet' && $l['objekt'] === 'Sykefraværskontakt' && str_contains($l['detaljer'], 'enkelttilgangene')));
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'Enkelt-pakke', 'forRolle' => $R_ENK, 'tilganger' => [['tjeneste' => 'avfallsdeklarering', 'handlinger' => ['read'], 'kilde' => 'enkelttilgang']]], n($NE));
sjekk('skreddersydd pakke: enkelttilgang til tjeneste som ikke kan delegeres enkeltvis gir 400', $x['status'] === 400, vis($x));
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'Enkelt-pakke', 'forRolle' => $R_ENK, 'tilganger' => [['tjeneste' => 'udir-tilsyn-les', 'handlinger' => ['access', 'read'], 'kilde' => 'enkelttilgang']]], n($NE));
sjekk('skreddersydd pakke: enkelttilgang med handling Altinn ikke gir, gir 400', $x['status'] === 400, vis($x));
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'Enkelt-pakke', 'forRolle' => $R_ENK, 'tilganger' => [
    ['tjeneste' => 'udir-tilsyn-les', 'handlinger' => ['access'], 'kilde' => 'enkelttilgang'],
    ['tjeneste' => 'app_staf_melding-bedrift', 'handlinger' => ['read', 'delete'], 'kilde' => 'enkelttilgang']]], n($NE));
sjekk('skreddersydd pakke med enkelttilganger (kilde «enkelttilgang»)', $x['status'] === 201, vis($x));
$P_ENK = $x['json']['pakke'] ?? '';
$pk = array_column($x['json']['pakker'] ?? [], null, 'id')[$P_ENK] ?? [];
sjekk('pakken med enkelttilganger: 2 tjenester, 3 tilganger', ($pk['antall']['tjenester'] ?? 0) === 2 && ($pk['antall']['tilganger'] ?? 0) === 3, json_encode($pk['antall'] ?? null));
$PT = [['tjeneste' => 'udir-tilsyn-les', 'handlinger' => ['access'], 'kilde' => 'enkelttilgang'], ['tjeneste' => 'app_staf_melding-bedrift', 'handlinger' => ['read', 'delete'], 'kilde' => 'enkelttilgang']];
endre_lagret($AID, function (array $ws) use ($P_ENK, $UT): array {
    foreach ($ws['pakker'] as &$p) {
        if ($p['id'] === $P_ENK) {
            $p['tilganger'][] = ['tjeneste' => $UT, 'handlinger' => ['read'], 'kilde' => 'enkelttilgang'];
            $p['tilganger'][] = ['tjeneste' => 'ske-innrapportering-amelding', 'handlinger' => ['read'], 'kilde' => 'rolle:a0236'];
        }
    }
    return $ws;
});
$lagretPk = fn() => count(array_column(lagret($AID)['pakker'] ?? [], null, 'id')[$P_ENK]['tilganger'] ?? []);
$x = hent('GET', "/api/arbeidsomrade/$AID", null, n($NE));
$pk = array_column($x['json']['pakker'] ?? [], null, 'id')[$P_ENK] ?? [];
sjekk('eldre lagret skreddersydd pakke med utfasede tilganger (tjeneste og rolle som kilde): vises ikke, heller ikke i tallene', $x['status'] === 200
    && !str_contains($x['kropp'], 'acn-migratedcorrespondence') && !str_contains($x['kropp'], 'a0236')
    && count($pk['tilganger'] ?? []) === 2 && ($pk['antall']['tjenester'] ?? 0) === 2 && ($pk['antall']['tilganger'] ?? 0) === 3 && $lagretPk() === 4, json_encode($pk['antall'] ?? null));
$x = hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_ENK", ['tilganger' => $PT, 'beskrivelse' => 'Enkelttilganger.'], n($NE));
sjekk('neste lagring av pakken fjerner de utfasede tilgangene stille', $x['status'] === 200 && $lagretPk() === 2, vis($x));
$lgp = hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE));
sjekk('loggen for pakken nevner bare endringen brukeren gjorde', ($lgp['json']['logg'][0]['detaljer'] ?? '') === 'Endret beskrivelse. Gjelder 1 tilgangsprofil.'
    && !str_contains($lgp['kropp'], 'acn-migratedcorrespondence'), substr($lgp['kropp'], 0, 300));
$x = hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_ENK?versjon=begge", ['tilganger' => array_merge($PT, [['tjeneste' => $UT, 'handlinger' => ['read'], 'kilde' => 'enkelttilgang']])], n($NE));
sjekk('utfaset tilgang sendt fra en eldre klient fjernes stille (200, ikke lagret)', $x['status'] === 200 && $lagretPk() === 2
    && count(array_column($x['json']['pakker'] ?? [], null, 'id')[$P_ENK]['tilganger'] ?? []) === 2, vis($x));
// En eldre pakke der alle tilgangene var utfasede, blir tom og fjernes stille, også fra rollen som brukte den.
endre_lagret($AID, function (array $ws) use ($R_ENK, $UT): array {
    $ws['pakker'][] = ['id' => 'pa2only0001', 'navn' => 'Bare utfasede', 'beskrivelse' => '', 'lagetFor' => null,
        'tilganger' => [['tjeneste' => $UT, 'handlinger' => ['read'], 'kilde' => 'enkelttilgang']], 'opprettet' => time(), 'endret' => time(), 'endretAv' => 'test'];
    foreach ($ws['roller'] as &$r) {
        if ($r['id'] === $R_ENK) {
            $r['skreddersydde'][] = 'pa2only0001';
        }
    }
    return $ws;
});
$x = hent('GET', "/api/arbeidsomrade/$AID", null, n($NE));
sjekk('eldre pakke med bare utfasede tilganger: vises ikke (heller ikke i rollen), uten feil', $x['status'] === 200
    && !str_contains($x['kropp'], 'pa2only0001') && !str_contains($x['kropp'], 'Bare utfasede'), vis($x));
$xs = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_ENK/samlet", null, n($NE));
sjekk('… og samlet tilgang for rollen er uten den, uten feil', $xs['status'] === 200 && !str_contains($xs['kropp'], 'pa2only0001') && !str_contains($xs['kropp'], 'acn-migratedcorrespondence'), substr($xs['kropp'], 0, 200));
$x = hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_ENK", ['beskrivelse' => 'Enkelttilganger igjen.'], n($NE));
$lw = lagret($AID);
sjekk('neste lagring fjerner den tomme pakken stille fra pakkene og rollene', $x['status'] === 200
    && !in_array('pa2only0001', array_column($lw['pakker'] ?? [], 'id'), true)
    && !in_array('pa2only0001', rolle_i($lw['roller'] ?? [], $R_ENK)['skreddersydde'] ?? [], true), vis($x));
$S = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_ENK/samlet", null, n($NE))['json'];
$mb = array_values(array_filter($S['tilganger'] ?? [], fn($t) => $t['tjeneste']['id'] === 'app_staf_melding-bedrift'))[0] ?? [];
sjekk('samlet: enkelttilgang fra den skreddersydde pakken har pakken som kilde', ($mb['kilder'][0]['type'] ?? '') === 'skreddersydd' && ($mb['handlinger'] ?? []) === ['read', 'delete'], json_encode($mb));
$x = hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $DEL]);
$rd = array_column($x['json']['roller'] ?? [], null, 'id')[$R_ENK] ?? [];
sjekk('lesevisningen viser enkelttilgangene i rollen (uten utfasede tjenester og roller)', count($rd['enkelttilganger'] ?? []) === 1
    && !str_contains($x['kropp'], 'acn-migratedcorrespondence') && !str_contains($x['kropp'], 'a0236'), vis($x));
$xb = hent('GET', '/api/delt?versjon=begge', null, ['X-Delingslenke: ' . $DEL]);
sjekk('lesevisningen: versjon=begge ignoreres', $xb['status'] === 200 && ($xb['json']['roller'] ?? null) === ($x['json']['roller'] ?? []), vis($xb));
// Lagret før Altinn tok bort en handling: valget gir aldri mer enn dagens data (r_gir_na).
endre_lagret($AID, function (array $ws) use ($R_ENK, $P_ENK): array {
    foreach ($ws['roller'] as &$r) {
        if ($r['id'] === $R_ENK) {
            $r['enkelttilganger'] = [['tjeneste' => 'nav_syfo_dialog', 'handlinger' => ['read', 'delete']]];
        }
    }
    foreach ($ws['pakker'] as &$p) {
        if ($p['id'] === $P_ENK) {
            $p['tilganger'] = [['tjeneste' => 'udir-tilsyn-les', 'handlinger' => ['read', 'access'], 'kilde' => 'enkelttilgang']];
        }
    }
    return $ws;
});
$x = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_ENK/samlet", null, n($NE));
$h = array_column(array_map(fn($t) => [$t['tjeneste']['id'], $t['handlinger']], $x['json']['tilganger'] ?? []), 1, 0);
sjekk('lagret handling som Altinn ikke lenger gir: ikke med i samlet tilgang (enkelttilgang og skreddersydd pakke)',
    in_array('read', $h['nav_syfo_dialog'] ?? [], true) && !in_array('delete', $h['nav_syfo_dialog'] ?? [], true) && ($h['udir-tilsyn-les'] ?? null) === ['access'], json_encode($h));
$csv = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_ENK/samlet?format=csv", null, n($NE))['kropp'];
$rader = preg_grep('/"(nav_syfo_dialog|udir-tilsyn-les)"/', explode("\r\n", $csv));
sjekk('… og ikke i CSV-eksporten', count($rader) >= 2 && !preg_grep('/"nav_syfo_dialog".*delete|"udir-tilsyn-les".*read/', $rader), implode(' ', $rader));
sjekk('slett pakken og rollen med enkelttilganger', hent('DELETE', "/api/arbeidsomrade/$AID/pakker/$P_ENK", [], n($NE))['status'] === 200
    && hent('DELETE', "/api/arbeidsomrade/$AID/roller/$R_ENK", [], n($NE))['status'] === 200);

echo "delingslenke (lesetilgang)\n";
$x = hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $DEL]);
sjekk('delingslenken gir lesevisning', $x['status'] === 200 && ($x['json']['tilgang'] ?? '') === 'les' && count($x['json']['roller'] ?? []) === 3, vis($x));
sjekk('lesevisningen har ingen redaktører, adresser, delingslenke eller logg', !isset($x['json']['medlemmer']) && !isset($x['json']['delingslenke'])
    && !str_contains($x['kropp'], '***@') && !isset($x['json']['meg']));
$x = hent('GET', "/api/arbeidsomrade/$AID", null, ['X-Delingslenke: ' . $DEL]);
sjekk('GET arbeidsområdet med delingslenke gir lesevisning', $x['status'] === 200 && ($x['json']['tilgang'] ?? '') === 'les');
sjekk('delingslenken gjelder ikke andre arbeidsområder', hent('GET', "/api/arbeidsomrade/$AID2", null, ['X-Delingslenke: ' . $DEL])['status'] === 404);
$x = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_SL/samlet?format=csv", null, ['X-Delingslenke: ' . $DEL]);
sjekk('delingslenken kan eksportere samlet tilgang', $x['status'] === 200 && str_contains($x['kropp'], 'app_staf_melding-bedrift'));
$x = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_SL/samlet?format=archimate", null, ['X-Delingslenke: ' . $DEL]);
sjekk('delingslenken kan eksportere samlet tilgang som ArchiMate', $x['status'] === 200 && archimate($x['kropp'])['feil'] === '' && str_contains($x['kropp'], 'app_staf_melding-bedrift'));
foreach ([['PUT', "/api/arbeidsomrade/$AID", ['navn' => 'Hacket']], ['POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'Hacket']],
    ['PUT', "/api/arbeidsomrade/$AID/roller/$R_SL", ['navn' => 'Hacket']], ['DELETE', "/api/arbeidsomrade/$AID/pakker/$P_SL", null],
    ['POST', "/api/arbeidsomrade/$AID/del/forny", null], ['GET', "/api/arbeidsomrade/$AID/logg", null], ['POST', "/api/arbeidsomrade/$AID/redaktorer", ['epost' => 'x@y.no']]] as [$met, $sti, $b]) {
    $x = hent($met, $sti, $b, ['X-Delingslenke: ' . $DEL]);
    sjekk("delingslenken kan ikke $met " . str_replace($AID, '{aid}', $sti), $x['status'] === 401, vis($x));
}
sjekk('ugyldig delingslenke gir 404', hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $AID . '.' . str_repeat('A', 32)])['status'] === 404);
sjekk('delingslenke i feil format gir 404', hent('GET', '/api/delt', null, ['X-Delingslenke: x'])['status'] === 404);
$x = hent('POST', "/api/arbeidsomrade/$AID/del/forny", null, n($NE));
sjekk('forny lenke', $x['status'] === 200 && ($x['json']['delingslenke'] ?? $DEL) !== $DEL, vis($x));
$DEL2 = $x['json']['delingslenke'] ?? '';
$x = hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $DEL]);
sjekk('gammel delingslenke gir 410 «fornyet»', $x['status'] === 410 && ($x['json']['kode'] ?? '') === 'fornyet', vis($x));
sjekk('ny delingslenke virker', hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $DEL2])['status'] === 200);
sjekk('delingslenken lagres ikke i klartekst', trim((string) shell_exec('grep -rl ' . escapeshellarg(explode('.', $DEL2)[1]) . ' ' . escapeshellarg($LAGRING))) === '');

echo "redaktører\n";
$x = hent('POST', "/api/arbeidsomrade/$AID/redaktorer", ['epost' => $RED], n($NE));
sjekk('eier inviterer redaktør', $x['status'] === 201 && ($x['json']['medlem']['status'] ?? '') === 'invitert' && ($x['json']['medlem']['epost'] ?? '') === $RED, vis($x));
$MID = $x['json']['medlem']['id'] ?? '';
sjekk('invitasjonen sendes på e-post og sier 7 dager', str_contains(siste_epost($RED), 'Lenken virker i 7 dager') && str_contains(siste_epost($RED), 'Invitasjonen er sendt av ' . $EIER . '.'));
sjekk('invitasjonen: emnet har ikke navnet på arbeidsområdet (fritekst)', str_contains(siste_epost($RED), "Emne: Du er invitert som redaktør av et arbeidsområde på tilganger.no\n")
    && !preg_match('/^Emne:.*Eksempel kommune/m', siste_epost($RED)) && str_contains(siste_epost($RED), '«Eksempel kommune – oppvekst»'), siste_epost($RED));
sjekk('samme person igjen gir 409', hent('POST', "/api/arbeidsomrade/$AID/redaktorer", ['epost' => strtoupper($RED)], n($NE))['status'] === 409);
$ti = lenke_til($RED);
$x = hent('POST', '/api/konto/inn', ['token' => $ti, 'passord' => 'fire blå hester løper']);
sjekk('invitert godtar og logger inn', $x['status'] === 200 && ($x['json']['arbeidsomrade'] ?? '') === $AID, vis($x));
$NR = $x['json']['nokkel'] ?? '';
$x = hent('GET', "/api/arbeidsomrade/$AID", null, n($NR));
sjekk('redaktøren ser arbeidsområdet som redaktør', $x['status'] === 200 && ($x['json']['meg']['rolle'] ?? '') === 'redaktor');
sjekk('redaktøren kan endre en rolle', hent('PUT', "/api/arbeidsomrade/$AID/roller/$R_PL", ['ansvarlig' => 'Personalsjef'], n($NR))['status'] === 200);
sjekk('redaktøren kan ikke invitere (403)', hent('POST', "/api/arbeidsomrade/$AID/redaktorer", ['epost' => $RED2], n($NR))['status'] === 403);
sjekk('redaktøren kan ikke slette arbeidsområdet (403)', hent('DELETE', "/api/arbeidsomrade/$AID", ['bekreft' => 'Eksempel kommune – oppvekst'], n($NR))['status'] === 403);
sjekk('redaktøren har ikke tilgang til eierens andre arbeidsområde', hent('GET', "/api/arbeidsomrade/$AID2", null, n($NR))['status'] === 404);
$eierMid = $W['medlemmer'][0]['id'] ?? '';
$x = hent('DELETE', "/api/arbeidsomrade/$AID/redaktorer/$eierMid", null, n($NE));
sjekk('eieren kan ikke fjernes (minst én redaktør og en eier)', $x['status'] === 409 && ($x['json']['kode'] ?? '') === 'siste-redaktor', vis($x));
sleep(1);
$x = hent('POST', "/api/arbeidsomrade/$AID/redaktorer", ['epost' => $RED2], n($NE));
$MID2 = $x['json']['medlem']['id'] ?? '';
$tinv = lenke_til($RED2);
sleep(1);
$x = hent('POST', "/api/arbeidsomrade/$AID/redaktorer/$MID2/send", null, n($NE));
sjekk('send invitasjonen på nytt', $x['status'] === 200, vis($x));
sjekk('den første invitasjonslenken virker ikke etter ny utsending', hent('POST', '/api/konto/inn', ['token' => $tinv, 'passord' => 'fire blå hester løper'])['status'] === 404);
$tinv2 = lenke_til($RED2);
$l = les_fil(lenkefil($tinv2));
$l['utloper'] = time() - 1;
skriv_fil(lenkefil($tinv2), $l);
$x = hent('POST', '/api/konto/inn', ['token' => $tinv2, 'passord' => 'fire blå hester løper']);
sjekk('utløpt invitasjon gir 410 «utlopt»', $x['status'] === 410 && ($x['json']['kode'] ?? '') === 'utlopt', vis($x));
$x = hent('DELETE', "/api/arbeidsomrade/$AID/redaktorer/$MID2", null, n($NE));
sjekk('trekk tilbake invitasjon', $x['status'] === 200, vis($x));
sjekk('kontoen til en som bare var invitert, slettes når invitasjonen trekkes', count(glob("$LAGRING/kontoer/*.json")) === 2, (string) count(glob("$LAGRING/kontoer/*.json")));
$x = hent('POST', "/api/arbeidsomrade/$AID/eier", ['medlem' => $MID], n($NE));
sjekk('overfør eierskap til redaktøren', $x['status'] === 200, vis($x));
sjekk('tidligere eier kan ikke lenger invitere', hent('POST', "/api/arbeidsomrade/$AID/redaktorer", ['epost' => $RED2], n($NE))['status'] === 403);
$x = hent('POST', "/api/arbeidsomrade/$AID/eier", ['medlem' => $eierMid], n($NR));
sjekk('og tilbake', $x['status'] === 200, vis($x));
$x = hent('DELETE', "/api/arbeidsomrade/$AID/redaktorer/$MID", null, n($NE));
sjekk('eier fjerner redaktøren', $x['status'] === 200, vis($x));
sjekk('fjernet redaktør mister tilgangen', in_array(hent('GET', "/api/arbeidsomrade/$AID", null, n($NR))['status'], [401, 404], true));
sjekk('og kontoen (e-postadressen) er slettet', hent('GET', '/api/konto', null, n($NR))['status'] === 401);

echo "endringslogg\n";
$x = hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE));
$L = $x['json']['logg'] ?? [];
$typer = array_column($L, 'type');
sjekk('loggen har oppføringer for alle typer endringer', $x['status'] === 200 && count(array_intersect(['arbeidsomrade.opprettet', 'arbeidsomrade.endret', 'rolle.opprettet', 'rolle.endret',
    'pakke.opprettet', 'pakke.endret', 'deling.fornyet', 'redaktor.invitert', 'redaktor.godtatt', 'redaktor.sendt', 'redaktor.trukket', 'redaktor.fjernet', 'eier.overfort'], $typer)) === 13, implode(',', array_unique($typer)));
sjekk('nyeste først, med adressen til redaktøren', ($L[0]['type'] ?? '') === 'redaktor.fjernet' && ($L[0]['av'] ?? '') === $EIER);
$pe = array_values(array_filter($L, fn($e) => $e['type'] === 'pakke.opprettet' && $e['objekt'] === 'Skoleleder standard'))[0] ?? [];
sjekk('detaljer som i skissen («Laget for tilgangsprofilen Skoleleder. 8 tjenester, 17 tilganger.»)', ($pe['detaljer'] ?? '') === 'Laget for tilgangsprofilen Skoleleder. 8 tjenester, 17 tilganger.', $pe['detaljer'] ?? '');
$re = array_values(array_filter($L, fn($e) => $e['type'] === 'rolle.opprettet' && $e['objekt'] === 'Skoleleder'))[0] ?? [];
sjekk('rolle opprettet: innholdet beskrives', ($re['detaljer'] ?? '') === 'Tilgangspakken «SFO-leder» og den skreddersydde pakken «Personalleder».', $re['detaljer'] ?? '');
$x = hent('GET', "/api/arbeidsomrade/$AID/logg?format=csv", null, n($NE));
sjekk('logg som CSV', $x['status'] === 200 && str_starts_with($x['hoder']['content-type'] ?? '', 'text/csv') && str_contains($x['kropp'], 'Delingslenken fornyet'));
sjekk('logg-format ugyldig gir 400', hent('GET', "/api/arbeidsomrade/$AID/logg?format=xml", null, n($NE))['status'] === 400);

echo "sletting av pakke og rolle\n";
$x = hent('DELETE', "/api/arbeidsomrade/$AID/pakker/$P_PL", null, n($NE));
$rl = array_column($x['json']['roller'] ?? [], null, 'id');
sjekk('slett pakke: fjernes fra alle roller', $x['status'] === 200 && ($rl[$R_PL]['skreddersydde'] ?? null) === [] && ($rl[$R_SL]['skreddersydde'] ?? null) === [$P_SL], vis($x));
$x = hent('DELETE', "/api/arbeidsomrade/$AID/roller/$R_SL", null, n($NE));
sjekk('slett rolle: pakken den brukte beholdes', $x['status'] === 200 && in_array($P_SL, array_column($x['json']['pakker'] ?? [], 'id'), true)
    && !in_array($R_SL, array_column($x['json']['roller'] ?? [], 'id'), true), vis($x));
sjekk('slett ukjent pakke gir 404', hent('DELETE', "/api/arbeidsomrade/$AID/pakker/$P_PL", null, n($NE))['status'] === 404);

echo "størrelsesgrense for arbeidsområdet\n";
$alle = json_decode((string) file_get_contents("$NAV/data/tilganger.json"), true);
$tj = json_decode((string) file_get_contents("$NAV/data/tjenester.json"), true);
$par = [];
foreach ($alle as $tid => $m) {
    if (!isset($tj[$tid])) {
        continue;
    }
    foreach ($m as $kilde => $h) {
        if (str_starts_with($kilde, 'pakke:') && $h) {
            $par[] = ['tjeneste' => (string) $tid, 'handlinger' => $h, 'kilde' => $kilde];
        }
    }
}
$fikk413 = false;
for ($i = 0; $i < 40 && !$fikk413; $i++) {
    $bit = array_slice($par, ($i * 500) % max(1, count($par) - 500), 500);
    $x = hent('POST', "/api/arbeidsomrade/$AID2/pakker", ['navn' => "Stor $i", 'forRolle' => $i === 0 ? 'x' : $RSTOR ?? 'x', 'tilganger' => $bit], n($NE));
    if ($i === 0) {
        $RSTOR = hent('POST', "/api/arbeidsomrade/$AID2/roller", ['navn' => 'Stor'], n($NE))['json']['rolle'] ?? '';
        $RSTOR2 = hent('POST', "/api/arbeidsomrade/$AID2/roller", ['navn' => 'Stor 2'], n($NE))['json']['rolle'] ?? '';
        continue;
    }
    if ($x['status'] === 413) {
        $fikk413 = true;
    } elseif ($x['status'] !== 201) {
        if ($x['status'] === 409) { // høyst 50 skreddersydde per rolle: bytt rolle
            $RSTOR = $RSTOR2;
            continue;
        }
        sjekk('stor pakke ble lagret', false, vis($x));
        break;
    }
}
sjekk('arbeidsområdet over 1 MB gir 413', $fikk413, "etter $i pakker");
$fil = "$LAGRING/arbeidsomrader/$AID2.json";
sjekk('fila er fortsatt gyldig JSON under 1 MB (atomisk skriving)', is_array(json_decode((string) file_get_contents($fil), true)) && filesize($fil) <= 1048576);
sjekk('ingen tmp-filer ligger igjen', glob("$LAGRING/*/*.tmp") === []);

echo "personvern: e-post bare i kontofila\n";
$kidEier = hash_hmac('sha256', 'konto|' . $EIER, $HEMMELIGHET);
$treff = trim((string) shell_exec('grep -rlF ' . escapeshellarg($EIER) . ' ' . escapeshellarg($LAGRING) . ' --exclude=epost.logg'));
sjekk('eierens e-post finnes bare i én kontofil', $treff === "$LAGRING/kontoer/$kidEier.json", $treff);
sjekk('e-post for ukjent adresse er ikke lagret i noen konto', trim((string) shell_exec('grep -rlF ' . escapeshellarg($FINNES_IKKE) . ' ' . escapeshellarg("$LAGRING/kontoer"))) === ''
    && !is_file("$LAGRING/kontoer/" . hash_hmac('sha256', 'konto|' . $FINNES_IKKE, $HEMMELIGHET) . '.json'));
sjekk('kontofila har rettighet 0600', (fileperms("$LAGRING/kontoer/$kidEier.json") & 0777) === 0600);
$kontoEier = les_fil("$LAGRING/kontoer/$kidEier.json");
sjekk('kontofila har ikke den interne nøkkelmarkøren (_nokkel)', is_array($kontoEier) && !array_key_exists('_nokkel', $kontoEier), json_encode(array_keys($kontoEier ?? [])));
$rett = [];
foreach (glob("$LAGRING/*/*.json") as $f) {
    if ((fileperms($f) & 0777) !== 0600) {
        $rett[] = str_replace("$LAGRING/", '', $f) . ' ' . decoct(fileperms($f) & 0777);
    }
}
foreach (glob("$LAGRING/*", GLOB_ONLYDIR) as $d) {
    if ((fileperms($d) & 0777) !== 0700) {
        $rett[] = basename($d) . '/ ' . decoct(fileperms($d) & 0777);
    }
}
sjekk('alle filer i lagringen har rettighet 0600, og alle mapper 0700', $rett === [], implode(', ', $rett));

echo "lagringen: skadede, byttede og ukjente filer avvises uten at noe skrives\n";
$raa = fn(string $f) => json_decode((string) file_get_contents($f), true);
$wsFil = "$LAGRING/arbeidsomrader/$AID.json";
$ws2Fil = "$LAGRING/arbeidsomrader/$AID2.json";
$for = (string) file_get_contents($ws2Fil);
file_put_contents($ws2Fil, substr($for, 0, -20));
$endret = (string) file_get_contents($ws2Fil);
$x = hent('GET', "/api/arbeidsomrade/$AID2", null, n($NE));
sjekk('en skadet arbeidsområdefil (ugyldig JSON): 500 «skadet» med forklaring', $x['status'] === 500 && ($x['json']['kode'] ?? '') === 'skadet'
    && str_contains($x['json']['feil'] ?? '', 'skadet eller har et format') && str_contains($x['json']['feil'] ?? '', 'Ingenting er endret'), vis($x));
$x = hent('PUT', "/api/arbeidsomrade/$AID2", ['navn' => 'Overskrevet'], n($NE));
sjekk('… en lagring avvises også, og fila er ikke skrevet over', $x['status'] === 500 && file_get_contents($ws2Fil) === $endret, vis($x));
$x = hent('GET', '/api/konto', null, n($NE));
$ider = array_column($x['json']['arbeidsomrader'] ?? [], 'id');
sjekk('… de andre arbeidsområdene vises fortsatt i lista', $x['status'] === 200 && in_array($AID, $ider, true) && !in_array($AID2, $ider, true), vis($x));
sjekk('… avvisningen står i feilloggen, uten innhold', str_contains((string) file_get_contents("$TMP/server.log"), "avviste arbeidsomrader/$AID2.json: ikke gyldig JSON"));
copy($wsFil, $ws2Fil);
$x = hent('GET', "/api/arbeidsomrade/$AID2", null, n($NE));
sjekk('et annet arbeidsområdes (gyldige) fil lagt under dette navnet avvises (feil id)', $x['status'] === 500 && ($x['json']['kode'] ?? '') === 'skadet', vis($x));
file_put_contents($ws2Fil, $for);
$x = hent('GET', "/api/arbeidsomrade/$AID2", null, n($NE));
sjekk('den riktige fila tilbake: arbeidsområdet er urørt', $x['status'] === 200 && ($x['json']['arbeidsomrade']['navn'] ?? '') === 'Eksempel kommune – helse og omsorg', vis($x));
$DEL_2 = (string) ($x['json']['delingslenke'] ?? '');
// En fil i formatet fra en utviklingsutgave ({"kryptert": …}) gir en tydelig feil, ikke en intern feil eller en tom visning.
$fremmedFormat = ['kryptert' => 'roller-krypt-1', 'nokkel' => str_repeat('ab', 16), 'n' => base64_encode(random_bytes(24)), 'c' => base64_encode(random_bytes(64))];
file_put_contents($ws2Fil, json_encode($fremmedFormat));
$endret = (string) file_get_contents($ws2Fil);
$x = hent('GET', "/api/arbeidsomrade/$AID2", null, n($NE));
$y = hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $DEL_2]);
$z = hent('PUT', "/api/arbeidsomrade/$AID2", ['navn' => 'Overskrevet'], n($NE));
sjekk('en arbeidsområdefil i et format denne utgaven ikke kan lese: 500 «skadet» med forklaring (også med delingslenken), og den skrives ikke over',
    $x['status'] === 500 && ($x['json']['kode'] ?? '') === 'skadet' && str_contains($x['json']['feil'] ?? '', 'format') && $y['status'] === 500
    && ($y['json']['kode'] ?? '') === 'skadet' && $z['status'] === 500 && file_get_contents($ws2Fil) === $endret, vis($x) . ' / ' . vis($y) . ' / ' . vis($z));
sjekk('… feilloggen sier hvilket format fila har', str_contains((string) file_get_contents("$TMP/server.log"), "avviste arbeidsomrader/$AID2.json: filformatet «roller-krypt-1» støttes ikke"));
$x = hent('GET', '/api/konto', null, n($NE));
sjekk('… og de andre arbeidsområdene vises fortsatt i lista', $x['status'] === 200 && in_array($AID, array_column($x['json']['arbeidsomrader'] ?? [], 'id'), true), vis($x));
file_put_contents($ws2Fil, $for);
$LOGG_FOR = count(hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE))['json']['logg'] ?? []);
$lf = "$LAGRING/logg/$AID.json";
$lfor = (string) file_get_contents($lf);
$wfor = (string) file_get_contents($wsFil);
file_put_contents($lf, '{"ikke":"en liste"}');
$lendret = (string) file_get_contents($lf);
$x = hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE));
$y = hent('PUT', "/api/arbeidsomrade/$AID/roller/$R_PL", ['ansvarlig' => 'Overskrevet'], n($NE));
sjekk('skadet endringslogg: 500 «skadet», og en endring avvises før noe lagres (verken arbeidsområdet eller loggen)', $x['status'] === 500
    && ($x['json']['kode'] ?? '') === 'skadet' && $y['status'] === 500 && file_get_contents($lf) === $lendret && file_get_contents($wsFil) === $wfor, vis($x) . ' / ' . vis($y));
file_put_contents($lf, $lfor);
sjekk('… den riktige loggen tilbake virker', $LOGG_FOR > 0 && count(hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE))['json']['logg'] ?? []) === $LOGG_FOR);
$kf = "$LAGRING/kontoer/$kidEier.json";
$kfor = (string) file_get_contents($kf);
$annenKid = hash_hmac('sha256', 'konto|en.annen@eksempel.kommune.no', $HEMMELIGHET);
skriv_fil($kf, ['id' => $annenKid, 'epost' => 'en.annen@eksempel.kommune.no', 'opprettet' => time(), 'arbeidsomrader' => [$AID],
    'invitasjoner' => [], 'nokler' => $kontoEier['nokler'] ?? []]);
$x = hent('GET', '/api/konto', null, n($NE));
sjekk('en annen persons kontofil lagt under eierens navn avvises (500 «skadet»)', $x['status'] === 500 && ($x['json']['kode'] ?? '') === 'skadet', vis($x));
file_put_contents($kf, json_encode($fremmedFormat));
$x = hent('GET', '/api/konto', null, n($NE));
sjekk('en kontofil i et format denne utgaven ikke kan lese, avvises også (500 «skadet»)', $x['status'] === 500 && ($x['json']['kode'] ?? '') === 'skadet', vis($x));
file_put_contents($kf, $kfor);
sjekk('… den riktige kontofila tilbake virker', hent('GET', '/api/konto', null, n($NE))['status'] === 200);
$LENKETEST = 'lenke.test@eksempel.kommune.no';
$EPOSTER[] = $LENKETEST;
foreach (['skadet' => fn(string $t) => substr($t, 0, -5), 'i et ukjent format' => fn(string $t) => json_encode($fremmedFormat)] as $hva => $endre) {
    hent('POST', '/api/konto/lenke', ['epost' => $LENKETEST]);
    $tl = (string) lenke_til($LENKETEST);
    file_put_contents(lenkefil($tl), $endre((string) file_get_contents(lenkefil($tl))));
    $x = hent('POST', '/api/konto/inn', ['token' => $tl, 'passord' => 'fire blå hester løper']);
    sjekk("en lenkefil som er $hva, gir samme svar som en ukjent lenke (404 «ugyldig»), og ingen konto lages", $x['status'] === 404 && ($x['json']['kode'] ?? '') === 'ugyldig'
        && !is_file("$LAGRING/kontoer/" . hash_hmac('sha256', 'konto|' . $LENKETEST, $HEMMELIGHET) . '.json'), vis($x));
    unlink(lenkefil($tl));
    sleep(1); // epostMellomrom i testkonfigen
}

echo "to redaktører samtidig: 409 når rollen eller pakken er endret siden den ble lest\n";
$AID3 = hent('POST', '/api/arbeidsomrade', ['navn' => 'Samtidighet'], n($NE))['json']['arbeidsomrade']['id'] ?? '';
foreach (['roller' => ['Tilgangsprofilen', 'behov', ['navn' => 'Felles']], 'pakker' => ['Pakken', 'beskrivelse', ['navn' => 'Felles',
    'tilganger' => [['tjeneste' => 'udir-tilsyn-les', 'handlinger' => ['access'], 'kilde' => 'enkelttilgang']]]]] as $del => [$hva, $felt, $ny]) {
    $x = hent('POST', "/api/arbeidsomrade/$AID3/$del", $ny, n($NE));
    $lest = $x['json'][$del][0]['endret'] ?? '';
    $sti = "/api/arbeidsomrade/$AID3/$del/" . ($x['json'][$del][0]['id'] ?? '');
    $a = hent('PUT', $sti, [$felt => 'Anne', 'endret' => $lest], n($NE));
    $b = hent('PUT', $sti, [$felt => 'Bjørn', 'endret' => $lest], n($NE));
    sjekk("$hva: den andre lagringen med samme «endret» gir 409, og den første beholdes", $lest !== '' && $a['status'] === 200 && $b['status'] === 409
        && ($b['json']['kode'] ?? '') === 'endret-annet-sted' && str_starts_with($b['json']['feil'] ?? '', "$hva er endret et annet sted")
        && lagret($AID3)[$del][0][$felt] === 'Anne', vis($a) . ' ' . vis($b));
    $b = hent('PUT', $sti, [$felt => 'Bjørn', 'endret' => $a['json'][$del][0]['endret'] ?? ''], n($NE));
    $c = hent('PUT', $sti, [$felt => 'Eldre klient'], n($NE));
    sjekk("$hva: lagres med ny «endret», og fra en eldre klient uten feltet", $b['status'] === 200 && $c['status'] === 200, vis($b) . ' ' . vis($c));
}

echo "samtidige forespørsler: fillåsen, og e-post til en SMTP-tjener som ikke svarer\n";
// Egen server med flere arbeidere og samme lagring. SMTP-tjeneren tar imot forbindelsen, men svarer aldri.
$TREG = stream_socket_server('tcp://127.0.0.1:0');
file_put_contents("$TMP/konfig-samtidig.php", '<?php return ' . var_export(array_replace_recursive($KONFIG, ['basisUrl' => 'https://navigator.eksempel.no/',
    'epost' => ['metode' => 'smtp', 'fra' => 'ikke-svar@eksempel.no', 'smtp' => ['vert' => '127.0.0.1', 'port' => (int) substr(strrchr(stream_socket_get_name($TREG, false), ':'), 1), 'kryptering' => 'ingen', 'tidsavbrudd' => 3]],
    'grenser' => ['epostMellomrom' => 60, 'epostPerTime' => 1, 'ipPerTime' => 200]]), true) . ';');
$PORT2 = $PORT + 1;
$server2 = proc_open(['php', '-S', "127.0.0.1:$PORT2", '-t', $NAV, "$NAV/router.php"], [0 => ['file', '/dev/null', 'r'],
    1 => ['file', "$TMP/server.log", 'a'], 2 => ['file', "$TMP/server.log", 'a']], $rør2, null,
    ['DATANAVIGATOR_KONFIG' => "$TMP/konfig-samtidig.php", 'PHP_CLI_SERVER_WORKERS' => '6'] + getenv());
$stopp2 = function () use (&$server2): void {
    if (is_resource($server2)) {
        exec('pkill -P ' . proc_get_status($server2)['pid']); // arbeiderne stopper ikke sammen med hovedprosessen
        proc_terminate($server2);
        proc_close($server2);
    }
};
register_shutdown_function($stopp2);
for ($i = 0; $i < 50 && @fsockopen('127.0.0.1', $PORT2) === false; $i++) {
    usleep(100000);
}
/** Sender kallene [metode, sti, kropp] samtidig, og $senere et halvt sekund etter dem. Gir [status, json, sekunder] per kall. */
$samtidig = function (array $kall, array $senere = []) use ($PORT2, $NE): array {
    $mh = curl_multi_init();
    $ch = [];
    $legg = function (array $k) use ($mh, &$ch, $PORT2, $NE): void {
        $c = curl_init("http://127.0.0.1:$PORT2$k[1]");
        curl_setopt_array($c, [CURLOPT_CUSTOMREQUEST => $k[0], CURLOPT_POSTFIELDS => json_encode($k[2]), CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 30,
            CURLOPT_HTTPHEADER => ['Content-Type: application/json', "X-Nokkel: $NE"], CURLOPT_PROXY => '']);
        curl_multi_add_handle($mh, $c);
        $ch[] = $c;
    };
    array_map($legg, $kall);
    $start = microtime(true);
    do {
        if ($senere !== [] && microtime(true) - $start > 0.5) {
            array_map($legg, $senere);
            $senere = [];
        }
        curl_multi_exec($mh, $kjorer);
        curl_multi_select($mh, 0.05);
    } while ($kjorer > 0 || $senere !== []);
    return array_map(fn($c) => [curl_getinfo($c, CURLINFO_RESPONSE_CODE), json_decode((string) curl_multi_getcontent($c), true), curl_getinfo($c, CURLINFO_TOTAL_TIME)], $ch);
};
$sv = $samtidig(array_map(fn($i) => ['POST', "/api/arbeidsomrade/$AID3/roller", ['navn' => "Samtidig $i"]], range(1, 10)));
$navn = array_filter(array_column(lagret($AID3)['roller'] ?? [], 'navn'), fn($s) => str_starts_with($s, 'Samtidig '));
$lg = array_filter(hent('GET', "/api/arbeidsomrade/$AID3/logg", null, n($NE))['json']['logg'] ?? [], fn($l) => $l['type'] === 'rolle.opprettet' && str_starts_with($l['objekt'], 'Samtidig '));
sjekk('ti roller opprettet samtidig: alle svarer 201, og alle ti rollene og logglinjene er lagret',
    array_column($sv, 0) === array_fill(0, 10, 201) && count($navn) === 10 && count($lg) === 10, json_encode(array_column($sv, 0)) . ' ' . count($navn) . ' roller, ' . count($lg) . ' linjer');
$lenke = ['POST', '/api/konto/lenke', ['epost' => 'treg@eksempel.no']];
$lagre = ['PUT', "/api/arbeidsomrade/$AID3", ['navn' => 'Samtidighet']];
$sv = $samtidig([$lenke, ['POST', "/api/arbeidsomrade/$AID3/redaktorer", ['epost' => 'treg2@eksempel.no']]], [$lagre]);
sjekk('mens innloggingslenke og invitasjon venter på SMTP-tjeneren, kan andre lagre med en gang', $sv[0][0] === 503 && $sv[0][2] > 2 && $sv[1][0] === 201
    && ($sv[1][1]['epostFeilet'] ?? false) === true && $sv[1][2] > 2 && $sv[2][0] === 200 && $sv[2][2] < 1.5, json_encode($sv));
$sv = $samtidig([$lenke, ['POST', "/api/arbeidsomrade/$AID3/redaktorer/" . ($sv[1][1]['medlem']['id'] ?? '') . '/send', []]]);
sjekk('e-post som ikke kom fram, bruker ikke av kvoten: nytt forsøk gir 503 og 200, ikke 429', array_column($sv, 0) === [503, 200], json_encode($sv));
endre_lagret($AID3, fn(array $ws) => ['sistApnet' => time() - 366 * 86400] + $ws);
touch("$LAGRING/.rydd", time() - 7200);
$loggFor = strlen((string) @file_get_contents("$TMP/server.log"));
$sv = $samtidig([['PUT', "/api/arbeidsomrade/$AID", ['navn' => 'Eksempel kommune – oppvekst']]], [['PUT', "/api/arbeidsomrade/$AID", ['navn' => 'Eksempel kommune – oppvekst']]]);
sjekk('ryddingen med e-postvarsel holder verken svaret eller låsen', array_column($sv, 0) === [200, 200] && max(array_column($sv, 2)) < 1.5, json_encode(array_column($sv, 2)));
for ($i = 0; $i < 60 && !str_contains($nyLogg = substr((string) file_get_contents("$TMP/server.log"), $loggFor), 'varsel før sletting'); $i++) {
    usleep(100000);
}
sjekk('… og arbeidsområdet er ikke merket som varslet når e-posten ikke kom fram', str_contains($nyLogg, 'varsel før sletting kunne ikke sendes') && array_key_exists('varslet', lagret($AID3)) && lagret($AID3)['varslet'] === null, $nyLogg);
$stopp2();
fclose($TREG);
$x = hent('DELETE', "/api/arbeidsomrade/$AID3", ['bekreft' => 'Samtidighet'], n($NE));
sjekk('slett arbeidsområdet for samtidighet', $x['status'] === 200, vis($x));

echo "lagringen: ryddingen går forbi en lenkefil som ikke kan leses\n";
$fremmed = "$LAGRING/lenker/" . hash('sha256', 'fremmed lenke') . '.json';
file_put_contents($fremmed, json_encode($fremmedFormat));
chmod($fremmed, 0600);
$utlopt = "$LAGRING/lenker/" . hash('sha256', 'utløpt lenke') . '.json';
skriv_fil($utlopt, ['type' => 'inn', 'konto' => str_repeat('0', 64), 'opprettet' => time() - 3 * 86400, 'utloper' => time() - 3 * 86400, 'brukt' => null]);
$rydd = function () use ($LAGRING, $NE, $AID) {
    touch("$LAGRING/.rydd", time() - 7200);
    return hent('PUT', "/api/arbeidsomrade/$AID", ['navn' => 'Eksempel kommune – oppvekst'], n($NE));
};
$loggFor = strlen((string) @file_get_contents("$TMP/server.log"));
$x = $rydd();
$nyLogg = substr((string) @file_get_contents("$TMP/server.log"), $loggFor);
sjekk('ryddingen går videre forbi en lenkefil som ikke kan leses: den utløpte lenken er slettet, den ukjente står (ny), og ryddingen feiler ikke',
    $x['status'] === 200 && is_file($fremmed) && !is_file($utlopt) && !str_contains($nyLogg, 'rydding feilet') && filemtime("$LAGRING/.rydd") > time() - 60, vis($x) . ' ' . substr($nyLogg, 0, 300));
touch($fremmed, time() - 9 * 86400);
$x = $rydd();
sjekk('… og den ukjente lenkefila slettes når den er eldre enn en lenke kan leve (8 dager)', $x['status'] === 200 && !is_file($fremmed), vis($x));

echo "innlegg (Nyheter, tips og triks og tekstene på Om-siden)\n";
$SKR = logg_inn('skribent@eksempel.kommune.no')['nokkel'];
$x = hent('GET', '/api/tekster');
sjekk('tekster: uten innlogging vises de, uten skrivetilgang', $x['status'] === 200 && $x['json']['kanSkrive'] === false && $x['json']['tekster'] === [], vis($x));
$ny = ['nokkel' => 'app.mal.abc@def', 'tekst' => '<p>Hei <strong>du</strong></p>', 'format' => 'html', 'original' => '<p>Hei</p>'];
sjekk('tekster: PUT uten innlogging gir 401, som en annen enn skribenten 403, og en ugyldig nøkkel 400', hent('PUT', '/api/tekster', $ny)['status'] === 401
    && hent('PUT', '/api/tekster', $ny, n($NE))['status'] === 403 && hent('PUT', '/api/tekster', ['nokkel' => '../x'] + $ny, n($SKR))['status'] === 400);
$x = [hent('PUT', '/api/tekster', $ny, n($SKR)), hent('GET', '/api/tekster')];
sjekk('tekster: skribenten lagrer, og alle ser endringen', $x[0]['status'] === 200 && ($x[1]['json']['tekster']['app.mal.abc@def']['tekst'] ?? '') === $ny['tekst'] && hent('GET', '/api/tekster', null, n($SKR))['json']['kanSkrive'] === true, vis($x[1]));
sjekk('tekster: tom tekst gir originalen tilbake', hent('PUT', '/api/tekster', ['nokkel' => $ny['nokkel'], 'tekst' => ''], n($SKR))['status'] === 200 && hent('GET', '/api/tekster')['json']['tekster'] === []);
$x = hent('GET', '/api/innlegg');
sjekk('uten innlogging: de faste innleggene, uten skrivetilgang', $x['status'] === 200 && $x['json']['kanSkrive'] === false && array_column($x['json']['innlegg'], 'id') === ['endringer', 'spk-min-virksomhet'], vis($x));
$ny = ['tittel' => 'Nytt om pakker', 'tekst' => 'Se [[pakke:hovedadministrator]] og [[eier:finnes-ikke|den gamle]].', 'utkast' => true];
sjekk('POST uten innlogging gir 401, og som en annen enn skribenten 403', hent('POST', '/api/innlegg', $ny)['status'] === 401 && hent('POST', '/api/innlegg', $ny, n($NE))['status'] === 403);
$x = hent('POST', '/api/innlegg', $ny, n($SKR));
$iid = $x['json']['id'] ?? '';
sjekk('skribenten lagrer et utkast; navnene kommer fra dataene, og et objekt som ikke finnes, er null', $x['status'] === 201 && ($x['json']['forfatter'] ?? '') === 'Kari Skribent'
    && $x['json']['kategori'] === 'nyhet' && $x['json']['objekter'] === ['pakke:hovedadministrator' => 'Hovedadministrator', 'eier:finnes-ikke' => null], vis($x));
sjekk('utkastet vises bare for skribenten', !in_array($iid, array_column(hent('GET', '/api/innlegg')['json']['innlegg'], 'id'), true)
    && !in_array($iid, array_column(hent('GET', '/api/innlegg', null, n($NE))['json']['innlegg'], 'id'), true) && in_array($iid, array_column(hent('GET', '/api/innlegg', null, n($SKR))['json']['innlegg'], 'id'), true));
$forst = $x['json']['endret'];
$x = hent('PUT', "/api/innlegg/$iid", ['utkast' => false, 'endret' => $forst] + $ny, n($SKR));
sjekk('lagt ut: alle ser det, øverst', $x['status'] === 200 && (hent('GET', '/api/innlegg')['json']['innlegg'][0]['id'] ?? '') === $iid, vis($x));
$tid = $x['json']['tid'];
sjekk('lagring på en gammel utgave gir 409, og uten rettigheter 403', hent('PUT', "/api/innlegg/$iid", ['endret' => $forst] + $ny, n($SKR))['status'] === 409
    && hent('PUT', "/api/innlegg/$iid", ['endret' => $x['json']['endret']] + $ny, n($NE))['status'] === 403 && hent('DELETE', "/api/innlegg/$iid", null, n($NE))['status'] === 403);
sleep(1);
$x = hent('PUT', "/api/innlegg/$iid", ['kategori' => 'tips', 'tittel' => 'Rettet', 'utkast' => false, 'endret' => $x['json']['endret']] + $ny, n($SKR));
sjekk('en rettelse endrer ikke datoen', $x['status'] === 200 && $x['json']['tid'] === $tid && $x['json']['tittel'] === 'Rettet', vis($x));
$x = hent('PUT', "/api/innlegg/$iid", ['utkast' => false, 'endret' => $x['json']['endret']] + $ny, n($SKR));
sjekk('kategorien beholdes når den ikke sendes, og en ukjent avvises', $x['status'] === 200 && $x['json']['kategori'] === 'tips' && hent('POST', '/api/innlegg', ['kategori' => 'annet'] + $ny, n($SKR))['status'] === 400, vis($x));
sjekk('tom tittel og tom tekst avvises', hent('POST', '/api/innlegg', ['tittel' => ' ', 'tekst' => 'x'], n($SKR))['status'] === 400 && hent('POST', '/api/innlegg', ['tittel' => 'x', 'tekst' => ''], n($SKR))['status'] === 400);
$x = hent('PUT', '/api/innlegg/om-hva', ['tittel' => 'Hva dette er', 'tekst' => 'Min tekst.', 'endret' => null], n($SKR));
$g = hent('GET', '/api/innlegg')['json'];
sjekk('en tekst på Om-siden ligger i «tekster», ikke blant innleggene', $x['status'] === 201 && ($g['tekster']['om-hva']['tittel'] ?? '') === 'Hva dette er' && !in_array('om-hva', array_column($g['innlegg'], 'id'), true), vis($x));
sjekk('Om-teksten: gammel utgave gir 409, ukjent innlegg 404', hent('PUT', '/api/innlegg/om-hva', ['tittel' => 'x', 'tekst' => 'y', 'endret' => null], n($SKR))['status'] === 409 && hent('PUT', '/api/innlegg/finnes-ikke', $ny, n($SKR))['status'] === 404);
$k = hent('PUT', '/api/innlegg/om-roller', ['tittel' => 'Roller', 'tekst' => '', 'skjult' => true, 'endret' => null], n($SKR));
sjekk('et slettet kapittel på Om-siden trenger ingen tekst og er merket skjult; ellers kreves tekst', $k['status'] === 201 && $k['json']['skjult'] === true
    && hent('PUT', '/api/innlegg/om-roller', ['tittel' => 'Roller', 'tekst' => '', 'endret' => $k['json']['endret']], n($SKR))['status'] === 400
    && !isset(hent('PUT', '/api/innlegg/om-roller', ['tittel' => 'Roller', 'tekst' => 'x', 'endret' => $k['json']['endret']], n($SKR))['json']['skjult']), vis($k));
hent('DELETE', '/api/innlegg/om-roller', ['endret' => hent('GET', '/api/innlegg')['json']['tekster']['om-roller']['endret']], n($SKR));
$e = array_column(hent('GET', '/api/innlegg')['json']['innlegg'], 'endret', 'id')[$iid];
sjekk('slett; med en gammel utgave 409', hent('DELETE', '/api/innlegg/om-hva', ['endret' => $x['json']['endret']], n($SKR))['status'] === 200 && hent('DELETE', "/api/innlegg/$iid", ['endret' => $forst], n($SKR))['status'] === 409
    && hent('DELETE', "/api/innlegg/$iid", ['endret' => $e], n($SKR))['status'] === 200
    && hent('GET', '/api/innlegg')['json']['tekster'] === [] && count(hent('GET', '/api/innlegg')['json']['innlegg']) === 2);
hent('DELETE', '/api/konto', null, n($SKR));

echo "logg ut, fjern e-post, slett arbeidsområdet\n";
$x = hent('DELETE', '/api/konto', null, n($NE));
sjekk('eier kan ikke fjerne e-postadressen (409, må overføre eller slette først)', $x['status'] === 409 && ($x['json']['kode'] ?? '') === 'eier', vis($x));
sleep(1);
$x = hent('POST', "/api/arbeidsomrade/$AID/redaktorer", ['epost' => $RED2], n($NE));
$x = hent('POST', '/api/konto/inn', ['token' => (string) lenke_til($RED2), 'passord' => 'fire blå hester løper']);
$N2 = $x['json']['nokkel'] ?? '';
sjekk('ny redaktør logget inn', $x['status'] === 200, vis($x));
$x = hent('DELETE', '/api/konto', null, n($N2));
sjekk('redaktør fjerner e-postadressen sin', $x['status'] === 200, vis($x));
sjekk('adressen er borte fra lagringen', trim((string) shell_exec('grep -rlF ' . escapeshellarg($RED2) . ' ' . escapeshellarg($LAGRING) . ' --exclude=epost.logg')) === '');
sjekk('nøkkelen virker ikke lenger', hent('GET', '/api/konto', null, n($N2))['status'] === 401);
$L = hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE))['json']['logg'] ?? [];
sjekk('endringene står i loggen, med maskert adresse når kontoen er slettet', ($L[0]['type'] ?? '') === 'redaktor.forlot' && ($L[0]['av'] ?? '') === 'd***@eksempel.kommune.no');
$NE = logg_inn($EIER)['nokkel']; // logger ut den gamle nøkkelen
$NE2 = hent('POST', '/api/konto/passord/inn', ['epost' => $EIER, 'passord' => 'fire blå hester løper'])['json']['nokkel'] ?? '';
// Innlogging med passord gjør kontoen til en Min side-konto. Lenger ned slettes en konto som ikke er det.
$fil = trim((string) shell_exec('grep -rlF ' . escapeshellarg($EIER) . ' ' . escapeshellarg("$LAGRING/kontoer")));
$kf = json_decode((string) file_get_contents($fil), true);
unset($kf['minSide']);
file_put_contents($fil, json_encode($kf));
sjekk('logg inn i en nettleser til (egen nøkkel)', strlen($NE2) === 43 && $NE2 !== $NE);
$x = hent('POST', '/api/konto/ut', null, n($NE2));
sjekk('logg ut (glem i denne nettleseren)', $x['status'] === 200 && hent('GET', '/api/konto', null, n($NE2))['status'] === 401 && hent('GET', '/api/konto', null, n($NE))['status'] === 200);
sjekk('slett med feil bekreftelse gir 400', hent('DELETE', "/api/arbeidsomrade/$AID", ['bekreft' => 'feil'], n($NE))['status'] === 400);
$x = hent('DELETE', "/api/arbeidsomrade/$AID", ['bekreft' => 'Eksempel kommune – oppvekst'], n($NE));
sjekk('slett arbeidsområdet', $x['status'] === 200 && ($x['json']['kontoSlettet'] ?? true) === false, vis($x));
sjekk('fila og loggen er borte', !is_file("$LAGRING/arbeidsomrader/$AID.json") && !is_file("$LAGRING/logg/$AID.json"));
sjekk('delingslenken virker ikke lenger', hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $DEL2])['status'] === 404);
$x = hent('DELETE', "/api/arbeidsomrade/$AID2", ['bekreft' => 'Eksempel kommune – helse og omsorg'], n($NE));
sjekk('slett siste arbeidsområde: kontoen og e-postadressen slettes også', $x['status'] === 200 && ($x['json']['kontoSlettet'] ?? false) === true
    && trim((string) shell_exec('grep -rlF ' . escapeshellarg($EIER) . ' ' . escapeshellarg($LAGRING) . ' --exclude=epost.logg')) === '', vis($x));

echo "rate-begrensning\n";
$antall = 0;
$sist = null;
for ($i = 0; $i < 7; $i++) {
    $sist = hent('POST', '/api/konto/lenke', ['epost' => $NY]);
    if ($sist['status'] === 202) {
        $antall++;
    }
    if ($sist['status'] === 429 && $antall >= 5) {
        break;
    }
    sleep(1);
}
sjekk('høyst 5 lenker per adresse i timen', $antall === 5 && $sist['status'] === 429, "$antall, " . vis($sist));
$ip429 = false;
for ($i = 0; $i < 80; $i++) {
    $x = hent('POST', '/api/konto/lenke', ['epost' => "ip$i@eksempel.no"]);
    if ($x['status'] === 429) {
        $ip429 = true;
        break;
    }
}
sjekk('per IP: 429 etter grensen (60 i testkonfig)', $ip429, "etter $i");

echo "drift: utrygt oppsett nektes utenfor utviklingsserveren\n";
// Kjøres med php-cli (ikke cli-server), slik at API-et oppfører seg som i drift.
$drift = function (?array $konfig, string $kode, string $env = '', string $php = '', ?string $f = null) use ($TMP, $NAV): string {
    $f ??= "$TMP/drift-" . bin2hex(random_bytes(4)) . '.php';
    file_put_contents($f, '<?php return ' . var_export($konfig ?? [], true) . ';');
    $hode = 'define("DATANAVIGATOR_API", 1); class ApiFeil extends Exception {} require ' . var_export("$NAV/api/roller.php", true) . '; ';
    $env = 'DATANAVIGATOR_KONFIG=' . escapeshellarg($konfig === null ? "$TMP/finnes-ikke.php" : $f) . ' ' . $env;
    return (string) shell_exec("$env php -d error_log=/dev/stdout $php -r " . escapeshellarg($hode . $kode) . ' 2>&1');
};
$sjekkDrift = 'try { r_driftssjekk(); echo "OK"; } catch (RFeil $e) { echo $e->getCode(), " ", $e->getMessage(); }';
$god = ['lagring' => "$TMP/drift-lagring", 'basisUrl' => 'https://navigator.eksempel.no/',
    'epost' => ['metode' => 'smtp', 'fra' => 'ikke-svar@eksempel.no', 'smtp' => ['vert' => 'smtp.eksempel.no', 'kryptering' => 'tls']]];
sjekk('drift: godt oppsett godtas', $drift($god, $sjekkDrift) === 'OK', $drift($god, $sjekkDrift));
foreach ([
    'uten konfigfil' => [null, 'konfig/roller.php mangler'],
    'e-post i logg-modus' => [array_replace_recursive($god, ['epost' => ['metode' => 'logg']]), 'mail eller smtp'],
    'basisUrl med http://' => [array_replace($god, ['basisUrl' => 'http://navigator.eksempel.no/']), 'https://'],
    'lagring i webroten' => [array_replace($god, ['lagring' => "$NAV/lagring"]), 'utenfor webroten'],
    'lagring i webroten utenfor lagring/, selv med lagringIWebroten' => [array_replace($god, ['lagring' => "$NAV/data/ny", 'lagringIWebroten' => true]), 'utenfor webroten'],
    'lagring i webroten via ..' => [array_replace($god, ['lagring' => "$NAV/api/../lagring/ny"]), 'utenfor webroten'],
    'SMTP uten TLS mot ekstern vert' => [array_replace_recursive($god, ['epost' => ['smtp' => ['kryptering' => 'ingen']]]), 'uten TLS'],
    'SMTP uten TLS med passord mot localhost' => [array_replace_recursive($god, ['epost' => ['smtp' => ['kryptering' => 'ingen', 'vert' => 'localhost', 'bruker' => 'u']]]), 'uten TLS'],
] as $navn => [$k, $forventet]) {
    $ut = $drift($k, $sjekkDrift);
    sjekk("drift: $navn gir 503", str_starts_with($ut, '503 ') && str_contains($ut, $forventet), $ut);
}
$ut = $drift(array_replace($god, ['lagring' => "$NAV/lagring/navigatoren-prove", 'lagringIWebroten' => true]), $sjekkDrift);
sjekk('drift: lagring under lagring/ i webroten er lov med lagringIWebroten (webhotell)', $ut === 'OK', $ut);
// PHP hos one.com kaster TypeError når mail() får det femte argumentet (-f).
$ut = $drift(array_replace_recursive($god, ['epost' => ['metode' => 'mail']]), 'function mail(...$a) { if (count($a) > 4) { throw new TypeError("null given"); } echo "sendt til $a[0]"; return true; } '
    . 'r_send_epost("a@eksempel.no", "Emne", "Tekst");', '', '-d disable_functions=mail');
sjekk('e-post med mail() sendes også der PHP ikke tar imot -f (one.com)', $ut === 'sendt til a@eksempel.no', $ut);
$ut = $drift(array_replace($god, ['lagring' => $TMP]), $sjekkDrift);
sjekk('drift: konfigfila (med hemmeligheten og SMTP-passordet) i lagringsmappa gir 503', str_starts_with($ut, '503 ') && str_contains($ut, 'kan ikke ligge i lagringsmappa'), $ut);
$lokal = array_replace_recursive($god, ['epost' => ['smtp' => ['kryptering' => 'ingen', 'vert' => 'localhost']]]);
sjekk('drift: SMTP uten TLS mot localhost uten passord godtas', $drift($lokal, $sjekkDrift) === 'OK', $drift($lokal, $sjekkDrift));
$ut = $drift($god, 'foreach (["2001:db8:0:1::1", "2001:db8:0:1::2", "2001:db8:0:2::1", "::ffff:1.2.3.4", "1.2.3.4"] as $i) { $_SERVER["REMOTE_ADDR"] = $i; echo bin2hex(r_ip()), " "; }');
sjekk('grensen per IP: IPv6 per /64, IPv4 hele adressen', $ut === '20010db800000001 20010db800000001 20010db800000002 01020304 01020304 ', $ut);
$sjekkHem = 'try { echo strlen(r_hemmelighet()); } catch (RFeil $e) { echo $e->getCode(); }';
mkdir("$TMP/hem", 0700);
$ut = $drift(array_replace($god, ['lagring' => "$TMP/hem"]), $sjekkHem);
file_put_contents("$TMP/hem/.hemmelighet", 'forkort');
$ut2 = $drift(array_replace($god, ['lagring' => "$TMP/hem"]), $sjekkHem);
sjekk('.hemmelighet: lages med 64 tegn; en avkortet fil gir 503 og en linje i feilloggen', $ut === '64' && str_ends_with($ut2, '503') && str_contains($ut2, 'kortere enn 32 tegn'), "$ut / $ut2");
$ut = $drift($god, 'r_feillogg("SMTP: uventet svar: 550 5.1.1 <ola.nordmann@eksempel.kommune.no>: Recipient address rejected (kari@x.no)");');
sjekk('feilloggen får ikke e-postadresser', str_contains($ut, '<[e-post]>') && !str_contains($ut, 'ola.nordmann') && !str_contains($ut, 'kari@'), $ut);
// Stakksporet i feilloggen: roller_kjor() slår av funksjonsargumenter (zend.exception_ignore_args), så et SMTP-passord eller
// et innloggingstoken som er argument til en funksjon som feiler, havner ikke i loggen. Med argumentene slått på i php.ini og
// uten roller_kjor() står de der (kontrollen viser at sjekken virker).
$stakk = 'function smtp_logg_inn_test(string $passord, string $token) { throw new RuntimeException("SMTP: innlogging feilet"); } %s'
    . ' try { smtp_logg_inn_test("hemmelig-smtp-passord", "hemmelig-innloggingstoken"); } catch (Throwable $e) { r_feillogg((string) $e); }';
$medArg = '-d zend.exception_ignore_args=0 -d zend.exception_string_param_max_len=1000';
$utUten = $drift($god, sprintf($stakk, ''), '', $medArg);
$ut = $drift($god, sprintf($stakk, 'ob_start(); roller_kjor(["finnes-ikke"], "GET"); ob_end_clean();'), '', $medArg);
sjekk('drift: stakksporet i feilloggen får ikke med SMTP-passord eller token som var argumenter (kontrollen uten roller_kjor() har dem)',
    str_contains($utUten, 'hemmelig-smtp') && str_contains($ut, 'smtp_logg_inn_test(') && str_contains($ut, 'innlogging feilet')
    && !str_contains($ut, 'hemmelig-smtp') && !str_contains($ut, 'hemmelig-innlogg'), "$utUten / $ut");
$ut = $drift($god, 'echo r_epost_navn("Klikk her: https://evil.example/x eller www.evil.no og evil.example.com/logg-inn – Oppvekst v2.0");');
sjekk('e-post: lenker og domenenavn fjernes fra navnet på arbeidsområdet', !preg_match('~evil|https?:|www\.~', $ut) && str_contains($ut, 'Oppvekst v2.0'), $ut);

$x = hent('GET', '/api/eposter');
sjekk('e-posttekstene kan leses uten innlogging, med eksempelverdier', $x['status'] === 200 && count($x['json']['eposter']) === 9 && str_contains($x['json']['eposter'][0]['tekst'], '#/roller/inn/…')
    && !array_filter($x['json']['eposter'], fn($e) => $e['emne'] === '' || $e['tekst'] === '') && hent('POST', '/api/eposter')['status'] === 405, vis($x));
echo "favoritter og varsler\n";
array_map('unlink', glob("$LAGRING/grenser/*.json"));
$FOLG = 'folger@eksempel.kommune.no';
$EPOSTER[] = $FOLG;
sjekk('favoritter krever innlogging', hent('GET', '/api/konto/folger')['status'] === 401 && hent('PUT', '/api/konto/folger', ['hyppighet' => 'daglig'])['status'] === 401);
$F = logg_inn($FOLG)['nokkel'];
$x = hent('PUT', '/api/konto/folger', ['type' => 'pakke', 'id' => 'lonn', 'favoritt' => true, 'varsel' => true], n($F));
$x = hent('PUT', '/api/konto/folger', ['type' => 'eier', 'id' => 'skatteetaten', 'varsel' => true], n($F));
$x = hent('PUT', '/api/konto/folger', ['type' => 'pakke', 'id' => 'lonn', 'favoritt' => false], n($F));
$p = array_column($x['json']['punkter'] ?? [], null, 'id');
sjekk('stjernen og bjellen virker hver for seg', $x['status'] === 200 && ($p['lonn']['favoritt'] ?? null) === false && ($p['lonn']['varsel'] ?? null) === true && ($p['lonn']['navn'] ?? '') !== '' && $x['json']['hyppighet'] === 'daglig', vis($x));
sjekk('ukjent objekt gir 404, ugyldig type, verdi og hyppighet 400', array_map(fn($b) => hent('PUT', '/api/konto/folger', $b, n($F))['status'], [['type' => 'pakke', 'id' => 'finnes-ikke', 'varsel' => true],
    ['type' => 'annet', 'id' => 'lonn', 'varsel' => true], ['type' => 'pakke', 'id' => 'lonn', 'varsel' => 'ja'], ['hyppighet' => 'aldri']]) === [404, 400, 400, 400]);
// En egen datamappe med en nyere endringslogg: én linje for hver måte noe kan gjelde det som følges.
$DM = "$TMP/varseldata";
mkdir($DM);
$nyTid = date(DATE_ATOM, time() + 3600);
$l = fn(string $kat, string $type, ?string $id, string $navn, string $tekst, array $ref = [], ?string $eier = null, ?string $tid = null): array =>
    ['tid' => $tid ?? $nyTid, 'kat' => $kat, 'type' => $type, 'id' => $id, 'navn' => $navn, 'eier' => $eier, 'tekst' => $tekst, 'ref' => $ref];
foreach (['meta' => ['hentet' => $nyTid], 'pakker' => [['id' => 'lonn', 'omrade' => 'personale']], 'eiere' => [['id' => 'skatteetaten', 'navn' => 'Skatteetaten']],
    'tjenester' => ['t-skd' => ['eier' => 'Skatteetaten'], 't1' => ['eier' => 'NAV']], 'tilganger' => ['t1' => ['pakke:lonn' => ['read']]],
    'endringer' => ['logg' => [$l('pakker', 'pakke', 'lonn', 'Lønn', 'Lagt til: Abc'), $l('ny', 'tjeneste', 't1', 'Ny i lønn', ''), $l('borte', 'tjeneste', 'x', 'Borte fra lønn', 'Ble gitt av: Lønn', [['pakke', 'lonn', 'Lønn']]),
        $l('pakker', 'pakke', 'annen', 'Annen pakke', 'Lagt til: S', [['tjeneste', 't-skd', 'S']]), $l('status', 'tjeneste', 'y', 'Uvedkommende', 'Ny status', [], 'NAV'),
        $l('tekst', 'tjeneste', 't-skd', 'Bare ny beskrivelse', 'Ny beskrivelse', [], 'Skatteetaten'), $l('pakker', 'pakke', 'lonn', 'Gammel linje', 'x', [], null, '2020-01-01T00:00:00+00:00')]]] as $navn => $d) {
    file_put_contents("$DM/$navn.json", json_encode($d));
}
$VK = $KONFIG + ['basisUrl' => 'https://tilganger.eksempel.no/', 'utvikling' => true];
$varsle = fn(int $na, array $k = []): string => $drift(array_replace_recursive($VK, $k), 'echo "sendt=", r_varsle(' . var_export($DM, true) . ", $na);");
$i = new DateTimeImmutable('tomorrow 07:00', new DateTimeZone('Europe/Oslo'));
$forN = substr_count((string) file_get_contents("$LAGRING/epost.logg"), "Til: $FOLG\n");
$ut = [$varsle(time())];
$ut[] = $varsle($i->getTimestamp() + 60, ['epost' => ['metode' => 'smtp', 'fra' => 'a@b.no', 'smtp' => ['vert' => '127.0.0.1', 'port' => 1, 'kryptering' => 'ingen']]]);
$ut[] = $varsle($i->getTimestamp() + 120);
$ut[] = $varsle($i->getTimestamp() + 2 * 86400 - 3 * 3600); // kl. 04: forfalt siden i går
$ut[] = $varsle($i->getTimestamp() + 2 * 86400 + 60);
$ut[] = $varsle($i->getTimestamp() + 3 * 86400 + 60);
sjekk('varselet sendes etter kl. 07, ikke to ganger, ikke om natta, og en feilet sending tas med senere', array_map(fn($u) => preg_match('/sendt=(?:\[.*\n)?(\d)/', $u, $m) ? $m[1] : $u, $ut) === ['0', '0', '0', '0', '1', '0'], implode(' | ', $ut));
$brev = siste_epost($FOLG);
sjekk('e-posten har endringene i pakken, nye og fjernede tjenester i den, og alt hos eieren', substr_count((string) file_get_contents("$LAGRING/epost.logg"), "Til: $FOLG\n") === $forN + 1
    && str_contains($brev, 'Emne: 4 endringer') && str_contains($brev, "Tilgangspakke: Lønn\n  Lagt til: Abc\n  https://tilganger.eksempel.no/#/pakke/lonn")
    && str_contains($brev, 'Ny i lønn') && str_contains($brev, 'Borte fra lønn') && str_contains($brev, 'Annen pakke') && !str_contains($brev, 'Uvedkommende') && !str_contains($brev, 'Bare ny beskrivelse') && !str_contains($brev, 'Gammel linje'), $brev);
$frist = fn(string $h, string $t): string => $drift($VK, 'echo date("Y-m-d H:i", r_varsel_frist("' . $h . '", (new DateTime("' . $t . '", new DateTimeZone("Europe/Oslo")))->getTimestamp()));', '', '-d date.timezone=Europe/Oslo');
sjekk('fristen er kl. 07 hver dag eller mandag, også over sommertid', [$frist('daglig', '2026-12-30 06:59'), $frist('daglig', '2026-12-30 07:00'), $frist('ukentlig', '2026-12-28 06:59'), $frist('ukentlig', '2026-12-28 07:00'), $frist('ukentlig', '2027-03-28 12:00'), $frist('ukentlig', '2027-04-04 23:00')]
    === ['2026-12-29 07:00', '2026-12-30 07:00', '2026-12-21 07:00', '2026-12-28 07:00', '2027-03-22 07:00', '2027-03-29 07:00']);
$fkonto = hent('GET', '/api/konto', null, n($F))['json']['arbeidsomrader'][0];
$x = hent('DELETE', '/api/arbeidsomrade/' . $fkonto['id'], ['bekreft' => $fkonto['navn']], n($F));
sjekk('med varsler på beholdes kontoen når det siste arbeidsområdet slettes', ($x['json']['kontoSlettet'] ?? null) === false, vis($x));
preg_match('~#/roller/varsler-av/(\S+)~', $brev, $m);
$x = hent('GET', '/api/konto/varsler', null, n($F))['json'];
sjekk('bjellen: ett varsel for hver ting som følges, med antall og navn, og ikke det som er skjult på Endringer', $x['uleste'] === 2 && array_column($x['varsler'], 'detalj', 'tittel')['Skatteetaten'] === 'Annen pakke: Lagt til: S'
    && array_column($x['varsler'], 'lenke', 'tittel')['Lønn: 3 endringer'] === '#/pakke/lonn' && $x['varsler'][0]['kanaler'] === ['epost'], json_encode($x, JSON_UNESCAPED_UNICODE));
sjekk('avmelding: feil lenke gir 404; lenken i e-posten virker uten innlogging og slår av e-posten, ikke bjellen', hent('POST', '/api/konto/varsler-av', ['token' => substr($m[1] ?? '', 0, -1) . 'x'])['status'] === 404
    && hent('POST', '/api/konto/varsler-av', ['token' => $m[1] ?? ''])['status'] === 200 && hent('GET', '/api/konto/varselvalg', null, n($F))['json']['valg']['folger']['epost'] === false
    && hent('GET', '/api/konto/folger', null, n($F))['json']['punkter'][0]['varsel'] === true);
hent('DELETE', '/api/konto', [], n($F));

echo "varsler\n";
array_map('unlink', glob("$LAGRING/grenser/*.json"));
[$V1, $V2, $V3] = ['varsel-eier@eksempel.kommune.no', 'varsel-red@eksempel.kommune.no', 'skribent@eksempel.kommune.no'];
array_push($EPOSTER, $V1, $V2);
$v1 = logg_inn($V1);
[$n1, $n2] = [n($v1['nokkel']), n(logg_inn($V2)['nokkel'])];
$aid = $v1['aid'];
$varsler = fn(array $n): array => hent('GET', '/api/konto/varsler', null, $n)['json'];
$vent = function (callable $f): bool { // sendes etter svaret
    for ($i = 0; $i < 50 && !$f(); $i++) {
        usleep(100000);
    }
    return $f();
};
sjekk('varslene krever innlogging, og en ny konto har ingen', hent('GET', '/api/konto/varsler')['status'] === 401 && hent('PUT', '/api/konto/varselvalg', ['type' => 'andre', 'kanal' => 'epost', 'paa' => true])['status'] === 401 && $varsler($n1) === ['uleste' => 0, 'varsler' => []]);
$driver = n(logg_inn($V3)['nokkel']);
$nye = fn(): array => array_column(array_filter($varsler($driver)['varsler'], fn($x) => $x['tittel'] === 'Ny bruker'), 'detalj');
$for = $nye();
array_map('unlink', glob("$LAGRING/grenser/*.json"));
$V4 = 'varsel-ny@eksempel.kommune.no';
$EPOSTER[] = $V4;
hent('POST', "/api/arbeidsomrade/$aid/redaktorer", ['epost' => $V4], $n1);
sjekk('nye brukere: den som driver nettstedet, varsles om de nye, ikke om seg selv eller en som bare er invitert', array_slice($for, 0, 2) === [$V2, $V1] && !in_array($V3, $for, true) && $nye() === $for, json_encode($for));
hent('POST', '/api/konto/inn', ['token' => (string) lenke_til($V4), 'passord' => 'fire blå hester løper']);
array_map('unlink', glob("$LAGRING/grenser/*.json"));
$x = $nye();
$n4 = n(logg_inn($V4)['nokkel']);
sjekk('nye brukere: ett varsel ved første innlogging, ikke ved den neste', $x === [$V4, ...$for] && $nye() === $x, json_encode($nye()));
sjekk('nye brukere: andre får verken varselet eller valget', !in_array('Ny bruker', array_column($varsler($n1)['varsler'], 'tittel'), true) && !isset(hent('GET', '/api/konto/varselvalg', null, $n1)['json']['valg']['brukere'])
    && hent('PUT', '/api/konto/varselvalg', ['type' => 'brukere', 'kanal' => 'epost', 'paa' => true], $n1)['status'] === 400 && hent('GET', '/api/konto/varselvalg', null, $driver)['json']['valg']['brukere'] === ['epost' => false, 'nettleser' => true]);
hent('DELETE', '/api/konto', [], $n4);
sjekk('nye brukere: adressen er borte når kontoen er slettet', $nye()[0] === 'Kontoen er slettet', json_encode($nye()));
array_map('unlink', glob("$LAGRING/grenser/*.json"));
hent('POST', "/api/arbeidsomrade/$aid/redaktorer", ['epost' => $V2], $n1);
$x = $varsler($n2);
sjekk('invitasjonen krever handling, også etter «Merk alle som lest»', $x['uleste'] === 1 && $x['varsler'][0]['tittel'] === 'Invitasjon til «Mitt arbeidsområde»' && $x['varsler'][0]['krever']['arbeidsomrade'] === $aid && $x['varsler'][0]['kanaler'] === ['epost']
    && hent('PUT', '/api/konto/varsler', ['lest' => true], $n2)['status'] === 200 && $varsler($n2)['uleste'] === 1, json_encode($x));
sjekk('avslå: ute av arbeidsområdet, kontoen beholdes, og en gang til gir 404', hent('POST', '/api/konto/invitasjon', ['arbeidsomrade' => $aid, 'godta' => false], $n2)['status'] === 200 && $varsler($n2)['uleste'] === 0
    && hent('POST', '/api/konto/invitasjon', ['arbeidsomrade' => $aid, 'godta' => true], $n2)['status'] === 404 && count(hent('GET', "/api/arbeidsomrade/$aid/redaktorer", null, $n1)['json']['medlemmer']) === 1
    && hent('GET', "/api/arbeidsomrade/$aid", null, $n2)['status'] >= 400);
array_map('unlink', glob("$LAGRING/grenser/*.json"));
hent('POST', "/api/arbeidsomrade/$aid/redaktorer", ['epost' => $V2], $n1);
$gammel = lenke_til($V2);
sjekk('andre kan ikke godta invitasjonen', hent('POST', '/api/konto/invitasjon', ['arbeidsomrade' => $aid, 'godta' => true], $n1)['status'] === 404);
sjekk('godta: redaktør uten lenken, som ikke virker etterpå', hent('POST', '/api/konto/invitasjon', ['arbeidsomrade' => $aid, 'godta' => true], $n2)['status'] === 200 && hent('GET', "/api/arbeidsomrade/$aid", null, $n2)['json']['meg']['rolle'] === 'redaktor'
    && hent('POST', '/api/konto/inn', ['token' => $gammel])['status'] === 404);
$rid = hent('POST', "/api/arbeidsomrade/$aid/roller", ['navn' => 'Skoleleder www.evil.example', 'pakker' => ['lonn']], $n2)['json']['rolle'] ?? '';
foreach (['a', 'b'] as $behov) {
    $x = hent('PUT', "/api/arbeidsomrade/$aid/roller/$rid", ['behov' => $behov], $n2);
}
$x = $varsler($n1);
sjekk('de andre varsles om profilen, den som endret ikke, og flere endringer på rad er ett varsel', $x['uleste'] === 2 && $x['varsler'][0]['tittel'] === 'Skoleleder www.evil.example er endret' && $x['varsler'][0]['detalj'] === "2 endringer av $V2 i «Mitt arbeidsområde»"
    && $x['varsler'][0]['lenke'] === "#/roller/$aid/rolle/$rid" && $varsler($n2)['uleste'] === 0, json_encode($x, JSON_UNESCAPED_UNICODE));
$en = hent('GET', '/api/konto/varsler?sprak=en', null, $n1)['json']['varsler'][0];
sjekk('varslene er på språket som er valgt', str_contains($en['detalj'], '2 changes by') && str_contains($en['tittel'], 'has been changed'), json_encode($en));
hent('PUT', '/api/konto/varsler', ['lest' => $x['varsler'][0]['id']], $n1);
sjekk('ett varsel merkes som lest', $varsler($n1)['uleste'] === 1);
$valg = fn(string $t, string $kanal, mixed $paa): int => hent('PUT', '/api/konto/varselvalg', ['type' => $t, 'kanal' => $kanal, 'paa' => $paa], $n1)['status'];
sjekk('valgene: arbeidsområdet er alltid på e-post, ukjent type og verdi avvises', [$valg('arbeid', 'epost', false), $valg('x', 'epost', true), $valg('andre', 'epost', 1), $valg('andre', 'epost', true), $valg('nyheter', 'epost', true)] === [400, 400, 400, 200, 200]
    && hent('GET', '/api/konto/varselvalg', null, $n1)['json']['valg']['arbeid']['epost'] === null);
hent('PUT', "/api/arbeidsomrade/$aid/roller/$rid", ['behov' => 'c'], $n2);
$v3 = n(logg_inn($V3)['nokkel']);
$innlegg = hent('POST', '/api/innlegg', ['tittel' => 'Nytt med varsler', 'tekst' => 'Hei', 'utkast' => true], $v3)['json'];
$forst = $varsler($n1)['uleste'];
$innlegg = hent('PUT', "/api/innlegg/{$innlegg['id']}", ['tittel' => 'Nytt med varsler', 'tekst' => 'Hei', 'endret' => $innlegg['endret']], $v3)['json'];
$x = $varsler($n1);
hent('PUT', "/api/innlegg/{$innlegg['id']}", ['tittel' => 'Nytt med varsler', 'tekst' => 'Hei igjen', 'endret' => $innlegg['endret']], $v3);
sjekk('et innlegg varsles når det publiseres, ikke som utkast eller ved rettelser, og ikke til den som skrev det', $x['uleste'] === $forst + 1 && $x['varsler'][0]['tittel'] === 'Nytt med varsler' && $varsler($n1)['uleste'] === $forst + 1 && !in_array('Nytt med varsler', array_column($varsler($v3)['varsler'], 'tittel'), true), json_encode($x, JSON_UNESCAPED_UNICODE));
$varsle($i->getTimestamp() + 60);
$varsle($i->getTimestamp() + 120);
$brev = siste_epost($V1);
sjekk('samle-e-posten har de andre typene som er valgt, én gang og uten lenker andre har skrevet inn', str_contains($brev, 'Emne: 2 varsler fra tilganger.no') && str_contains($brev, "Nytt med varsler\n  Nyhet\n  https://tilganger.eksempel.no/#/tips/") && str_contains($brev, 'Skoleleder [lenke fjernet] er endret')
    && !str_contains($brev, 'evil') && substr_count((string) file_get_contents("$LAGRING/epost.logg"), 'Emne: 2 varsler fra') === 1, $brev);
hent('DELETE', "/api/innlegg/{$innlegg['id']}", ['endret' => hent('GET', '/api/innlegg', null, $v3)['json']['innlegg'][0]['endret']], $v3);
sjekk('et slettet innlegg er borte fra varslene', !in_array('Nytt med varsler', array_column($varsler($n1)['varsler'], 'tittel'), true));

// Nettleservarsler mot en meldingstjeneste vi lager her
$PP = $PORT + 40;
file_put_contents("$TMP/push.php", '<?php file_put_contents(__DIR__ . "/push.json", json_encode(["h" => array_change_key_case(getallheaders()), "k" => base64_encode(file_get_contents("php://input"))])); http_response_code(is_file(__DIR__ . "/borte") ? 410 : 201);');
$push = proc_open(['php', '-S', "127.0.0.1:$PP", "$TMP/push.php"], [0 => ['file', '/dev/null', 'r'], 1 => ['file', '/dev/null', 'a'], 2 => ['file', '/dev/null', 'a']], $r2);
register_shutdown_function(fn() => proc_terminate($push));
for ($j = 0; $j < 50 && @fsockopen('127.0.0.1', $PP) === false; $j++) {
    usleep(100000);
}
$b64 = fn(string $s): string => rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
$fra64 = fn(string $s): string => base64_decode(strtr($s, '-_', '+/'));
$punkt = fn($n): string => "\x04" . str_pad(openssl_pkey_get_details($n)['ec']['x'], 32, "\0", STR_PAD_LEFT) . str_pad(openssl_pkey_get_details($n)['ec']['y'], 32, "\0", STR_PAD_LEFT);
$pem = fn(string $p) => openssl_pkey_get_public("-----BEGIN PUBLIC KEY-----\n" . base64_encode(hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $p) . "\n-----END PUBLIC KEY-----");
$min = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
$auth = random_bytes(16);
$abb = ['endepunkt' => "http://127.0.0.1:$PP/abc", 'p256dh' => $b64($punkt($min)), 'auth' => $b64($auth)];
sjekk('nettleservarsler: bare kjente meldingstjenester og gyldige nøkler', array_map(fn($b) => hent('POST', '/api/konto/nettleser', $b + $abb, $n1)['status'], [['endepunkt' => 'https://evil.example/x'], ['endepunkt' => 'https://fcm.googleapis.com.evil.example/x'],
    ['endepunkt' => 'http://fcm.googleapis.com/x'], ['auth' => 'kort'], ['p256dh' => $b64(random_bytes(20))], ['endepunkt' => 'https://fcm.googleapis.com/fcm/send/x'], ['endepunkt' => 'https://updates.push.services.mozilla.com/wpush/v2/x'], []]) === [400, 400, 400, 400, 400, 200, 200, 200]
    && hent('GET', '/api/konto/varselvalg', null, $n1)['json']['her'] === true);
hent('POST', "/api/arbeidsomrade/$aid/roller", ['navn' => 'Rektor', 'pakker' => ['lonn']], $n2);
$vent(fn() => is_file("$TMP/push.json"));
$p = json_decode((string) @file_get_contents("$TMP/push.json"), true);
$k = base64_decode($p['k'] ?? '');
[$salt, $deres, $innhold] = [substr($k, 0, 16), substr($k, 21, 65), substr($k, 86)];
$ikm = hash_hkdf('sha256', openssl_pkey_derive($pem($deres), $min), 32, "WebPush: info\0" . $punkt($min) . $deres, $auth);
$klar = openssl_decrypt(substr($innhold, 0, -16), 'aes-128-gcm', hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\0", $salt), OPENSSL_RAW_DATA, hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\0", $salt), substr($innhold, -16));
$klar = json_decode(rtrim((string) $klar, "\x02"), true);
sjekk('nettleservarselet er kryptert til nettleseren', ($klar['tittel'] ?? '') === 'Rektor er ny' && str_starts_with($klar['lenke'], "#/roller/$aid/rolle/") && !str_contains($k, 'Rektor') && ($p['h']['ttl'] ?? '') === '259200' && ($p['h']['content-encoding'] ?? '') === 'aes128gcm', json_encode($klar));
preg_match('/^vapid t=([^.]+\.([^.]+))\.([^,]+), k=(.+)$/', $p['h']['authorization'] ?? '', $m);
$sig = $fra64($m[3] ?? '');
$tall = fn(string $t): string => "\x02" . chr(strlen($t = (ord($t = ltrim($t, "\0")) > 127 ? "\0" : '') . $t)) . $t;
$der = strlen($sig) === 64 ? $tall(substr($sig, 0, 32)) . $tall(substr($sig, 32)) : '';
$krav = json_decode($fra64($m[2] ?? ''), true);
sjekk('… og signert med nøkkelen nettleseren fikk', openssl_verify($m[1] ?? '', "\x30" . chr(strlen($der)) . $der, $pem($fra64($m[4] ?? '')), OPENSSL_ALGO_SHA256) === 1 && $krav['aud'] === "http://127.0.0.1:$PP" && $krav['exp'] > time()
    && $m[4] === hent('GET', '/api/konto/varselvalg', null, $n1)['json']['nokkel'], json_encode($krav));
$rfc = $drift($VK, '$b = fn($s) => v_fra_b64($s); $d = $b("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"); $p = $b("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");'
    . '$pem = "-----BEGIN EC PRIVATE KEY-----\n" . base64_encode(hex2bin("30770201010420") . $d . hex2bin("a00a06082a8648ce3d030107a144034200") . $p) . "\n-----END EC PRIVATE KEY-----";'
    . 'echo v_b64(v_krypter("When I grow up, I want to be a watermelon", $b("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"), $b("BTBZMqHH6r4Tts7J_aSIgg"), openssl_pkey_get_private($pem), $b("DGv6ra1nlYgDCS1FRnbzlw")));');
sjekk('krypteringen gir svaret i eksemplet i RFC 8291', str_ends_with($rfc, 'yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'), $rfc);
// Prøvevarselet, med en gang og etter ventetid
$dekk = function () use (&$min, $auth, $TMP, $punkt, $pem): array {
    $k = base64_decode(json_decode((string) @file_get_contents("$TMP/push.json"), true)['k'] ?? '');
    [$salt, $deres, $innhold] = [substr($k, 0, 16), substr($k, 21, 65), substr($k, 86)];
    $ikm = hash_hkdf('sha256', openssl_pkey_derive($pem($deres), $min), 32, "WebPush: info\0" . $punkt($min) . $deres, $auth);
    return json_decode(rtrim((string) openssl_decrypt(substr($innhold, 0, -16), 'aes-128-gcm', hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\0", $salt), OPENSSL_RAW_DATA, hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\0", $salt), substr($innhold, -16)), "\x02"), true) ?? [];
};
$prov = fn(mixed $min, array $n): int => hent('POST', '/api/konto/provevarsel', ['minutter' => $min], $n)['status'];
sjekk('prøvevarsel: krever innlogging, en nettleser med varsler og 0–15 hele minutter', [$prov(0, []), $prov(0, $n2), $prov(-1, $n1), $prov(16, $n1), $prov('1', $n1), $prov(null, $n1)] === [401, 409, 400, 400, 400, 400]);
unlink("$TMP/push.json");
sjekk('prøvevarselet sendes med en gang', $prov(0, $n1) === 202 && $vent(fn() => is_file("$TMP/push.json")) && $dekk()['tittel'] === 'Prøvevarsel', json_encode($dekk()));
unlink("$TMP/push.json");
$pk = basename((string) current(array_filter(glob("$LAGRING/kontoer/*.json"), fn($f) => str_contains(file_get_contents($f), $V1))), '.json');
$pf = "$LAGRING/varsler/$pk.json";
$pt = time() + 2;
file_put_contents($pf, json_encode(['prove' => $pt] + json_decode(file_get_contents($pf), true)));
$ptok = fn(int $t): string => "$pk.$t." . hash_hmac('sha256', "prove|$pk|$t", $HEMMELIGHET);
sjekk('prøvevarselet venter til tiden er inne, og en ugyldig signatur avvises', hent('POST', '/api/konto/provevent', ['token' => "$pk.$pt." . str_repeat('0', 64)])['status'] === 404
    && hent('POST', '/api/konto/provevent', ['token' => $ptok($pt)])['status'] === 202 && $vent(fn() => is_file("$TMP/push.json")) && filemtime("$TMP/push.json") >= $pt && !isset(json_decode(file_get_contents($pf), true)['prove']));
unlink("$TMP/push.json");
hent('POST', '/api/konto/provevent', ['token' => $ptok($pt)]);
hent('GET', '/api/konto', null, $n1);
sjekk('et prøvevarsel som er sendt eller erstattet, sendes ikke igjen', !is_file("$TMP/push.json"));
touch("$TMP/borte");
hent('POST', "/api/arbeidsomrade/$aid/roller", ['navn' => 'Inspektør', 'pakker' => ['lonn']], $n2);
sjekk('en nettleser som har sagt fra seg varslene, glemmes', $vent(fn() => hent('GET', '/api/konto/varselvalg', null, $n1)['json']['her'] === false));
hent('POST', '/api/konto/nettleser', $abb, $n1);
hent('DELETE', '/api/konto/nettleser', [], $n1);
sjekk('nettleservarsler kan slås av', hent('GET', '/api/konto/varselvalg', null, $n1)['json']['her'] === false);
$medlem = array_values(array_filter(hent('GET', "/api/arbeidsomrade/$aid/redaktorer", null, $n1)['json']['medlemmer'], fn($m) => $m['rolle'] !== 'eier'))[0];
hent('POST', "/api/arbeidsomrade/$aid/eier", ['medlem' => $medlem['id']], $n1);
$x = $varsler($n2)['varsler'][0];
sjekk('ny eier får varsel og e-post', $x['tittel'] === 'Du er ny eier av «Mitt arbeidsområde»' && $x['lenke'] === "#/roller/$aid" && $vent(fn() => str_contains(siste_epost($V2), 'Du er ny eier av «Mitt arbeidsområde».')), siste_epost($V2));
hent('DELETE', "/api/arbeidsomrade/$aid", ['bekreft' => 'Mitt arbeidsområde'], $n2);
$x = $varsler($n1)['varsler'][0] ?? [];
sjekk('de andre får vite at arbeidsområdet er slettet', ($x['tittel'] ?? '') === '«Mitt arbeidsområde» er slettet' && $x['lenke'] === null && $vent(fn() => str_contains(siste_epost($V1), "Slettet av $V2")), json_encode($x));
$kid = basename((string) current(array_filter(glob("$LAGRING/kontoer/*.json"), fn($f) => str_contains(file_get_contents($f), $V1))), '.json');
$fil = "$LAGRING/varsler/$kid.json";
$d = json_decode(file_get_contents($fil), true);
$forN = count($d['varsler']);
$d['varsler'][0]['tid'] = time() - 91 * 86400;
file_put_contents($fil, json_encode($d));
$drift($VK, 'r_rydd(true);');
sjekk('varsler slettes etter 90 dager', count(json_decode(file_get_contents($fil), true)['varsler']) === $forN - 1);
hent('DELETE', '/api/konto', [], $n1);
sjekk('varslene slettes med kontoen', !is_file($fil) && !is_file("$LAGRING/kontoer/$kid.json"));

echo "tilbakemelding\n";
array_map('unlink', glob("$LAGRING/grenser/*.json"));
$TM = 'gjest@eksempel.kommune.no';
$EPOSTER[] = $TM;
$EIERPOST = 'Skribent@eksempel.kommune.no';
sjekk('tom tekst og manglende adresse avvises', hent('POST', '/api/tilbakemelding', ['tekst' => ' ', 'epost' => $TM])['status'] === 400 && hent('POST', '/api/tilbakemelding', ['tekst' => 'Hei'])['status'] === 400);
$x = hent('POST', '/api/tilbakemelding', ['tekst' => "Fant en feil.\nLinje to", 'epost' => $TM]);
$brev = siste_epost($TM);
sjekk('uten innlogging: først en bekreftelse, uten teksten i e-posten, og ingenting til mottakeren', $x['status'] === 202 && str_contains($brev, '#/tilbakemelding/') && !str_contains($brev, 'Fant en feil') && !str_contains(siste_epost($EIERPOST), 'Fant en feil'), vis($x));
preg_match('~#/tilbakemelding/([A-Za-z0-9_-]{43})~', $brev, $m);
$x = hent('POST', '/api/tilbakemelding/bekreft', ['token' => $m[1] ?? '']);
sjekk('bekreftet: tilbakemeldingen sendes med adressen, og lenken virker én gang', $x['status'] === 200 && str_contains(siste_epost($EIERPOST), "Tilbakemelding fra $TM:\n\nFant en feil.\nLinje to\n")
    && hent('POST', '/api/tilbakemelding/bekreft', ['token' => $m[1] ?? ''])['status'] === 404, vis($x));
sjekk('teksten og adressen er borte fra lagringen etterpå', trim((string) shell_exec('grep -rlF ' . escapeshellarg($TM) . ' ' . escapeshellarg($LAGRING) . ' --exclude=epost.logg')) === '');
$F = logg_inn($FOLG)['nokkel'];
$x = hent('POST', '/api/tilbakemelding', ['tekst' => 'Fra en innlogget'], n($F));
sjekk('innlogget: sendes med en gang', $x['status'] === 200 && str_contains(siste_epost($EIERPOST), "Tilbakemelding fra $FOLG:\n\nFra en innlogget"), vis($x));

echo "e-postene: navn og bunntekst\n";
$BUNN = "tilganger.no er et privat initiativ fra Magne Haagen Grøtting.\nTjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.";
$eposter = array_values(array_filter(preg_split('/^---- /m', (string) @file_get_contents("$LAGRING/epost.logg")), fn($d) => str_contains($d, 'Emne:')));
$utenBunn = array_filter($eposter, fn($d) => !str_ends_with(rtrim($d), $BUNN));
sjekk('alle ' . count($eposter) . ' e-poster har bunnteksten som de to siste linjene', count($eposter) > 3 && $utenBunn === [], substr((string) reset($utenBunn), -300));
sjekk('e-postene heter «tilganger.no» (emne og hilsen) og nevner aldri «Datanavigator»', $eposter !== []
    && array_filter($eposter, fn($d) => stripos($d, 'datanavigator') !== false || stripos($d, 'navigatoren') !== false) === []
    && array_filter($eposter, fn($d) => !str_contains($d, "Hilsen\ntilganger.no\n") || !preg_match('/^Emne: .*tilganger.no/m', $d)) === []);

echo "ingen e-postadresse i svar til dem som ikke er innlogget\n";
$lekk = [];
foreach ($ALLE_SVAR as $s) {
    foreach ($EPOSTER as $e) {
        if (stripos($s, $e) !== false) {
            $lekk[] = $e;
        }
    }
}
sjekk('ingen av ' . count($ALLE_SVAR) . ' svar uten innlogging inneholder en e-postadresse', count($ALLE_SVAR) > 50 && $lekk === [], implode(', ', array_unique($lekk)));
$slog = (string) @file_get_contents("$TMP/server.log");
$nokkelTekster = [$HEMMELIGHET];
$alleFiler = $slog . implode("\n", array_map(fn($f) => (string) file_get_contents($f), array_filter(array_merge(glob("$LAGRING/*"), glob("$LAGRING/.[!.]*"), glob("$LAGRING/*/*")), 'is_file')));
sjekk('serverhemmeligheten står verken i serverloggen eller i noen fil i lagringen', array_filter($nokkelTekster, fn($t) => str_contains($alleFiler, $t)) === []);
sjekk('ingen PHP-advarsler eller -feil i serverloggen', !preg_match('/PHP (Warning|Notice|Fatal|Deprecated|Parse)/', $slog), substr((string) preg_replace('/^(?!.*PHP).*$\n?/m', '', $slog), 0, 400));

echo "\n$ok ok, $feil feil\n";
exit($feil === 0 ? 0 : 1);
