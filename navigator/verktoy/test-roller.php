<?php
/**
 * Tester Egne roller og skreddersydde tilgangspakker (api/roller.php) over HTTP, med hele flyten:
 * innlogging med e-post (engangslenke), arbeidsområde, roller, skreddersydde pakker, samlet tilgang og eksport,
 * delingslenke (lesetilgang) og fornying, redaktører og invitasjoner, endringslogg, sletting, utfasede roller og tjenester
 * i eldre lagrede valg (fjernes stille: vises ikke, gir ingen feil, og er borte etter neste lagring), e-postene (navn og bunntekst som siste linje), og feiltilfeller
 * (ugyldige/utløpte/brukte lenker, validering, størrelsesgrenser, rate-begrensning, sperret lagring, ingen e-post i svar).
 *
 * Kryptering på disken: ingen klartekst (navn, e-post) i filene, formatet dekryptert uavhengig med libsodium, filrettigheter,
 * manipulerte og byttede filer avvises uten at noe skrives, feil hovednøkkel gir 503 uten datatap (delingslenken virker
 * fortsatt), nøkkelrotasjon og migrering av filer fra før krypteringen (verktoy/roller-krypter.php), og ingen nøkler i loggene.
 *
 * Skriptet starter selv en egen utviklingsserver med en midlertidig lagringsmappe og testkonfig (e-post i logg-modus),
 * og stopper den og sletter mappa etterpå. Den virkelige lagringsmappa (navigator/lagring) berøres ikke. Testene av
 * kryptering starter i tillegg en server til på porten over, med en annen konfig mot samme lagringsmappe.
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
$HOVED = base64_encode(random_bytes(32));     // hovednøkkelen i testkonfigen
$HOVED_B = base64_encode(random_bytes(32));   // en annen hovednøkkel (feil nøkkel og rotasjon)
$HEMMELIGHET = bin2hex(random_bytes(32));
$KONFIG = [
    'lagring' => $LAGRING,
    'hemmelighet' => $HEMMELIGHET,
    'hovednokkel' => $HOVED,
    'epost' => ['metode' => 'logg'],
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
    $ALLE_SVAR[] = implode("\n", $http_response_header ?? []) . "\n" . $svar;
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
    $inn = hent('POST', '/api/konto/inn', ['token' => (string) $t]);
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

/** Kjører verktoy/roller-krypter.php med testkonfigen (eller en annen konfigfil): ['kode', 'ut', 'feil']. */
function krypter(array $arg, string $inn = '', ?string $konfig = null): array
{
    global $TMP, $NAV;
    $p = proc_open(array_merge(['php', "$NAV/verktoy/roller-krypter.php"], $arg), [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
        $r, null, ['DATANAVIGATOR_KONFIG' => $konfig ?? "$TMP/konfig.php"] + getenv());
    fwrite($r[0], $inn);
    fclose($r[0]);
    $ut = (string) stream_get_contents($r[1]);
    $feil = (string) stream_get_contents($r[2]);
    return ['kode' => proc_close($p), 'ut' => $ut, 'feil' => $feil];
}

/** En lagret fil dekryptert (med roller-krypter.php vis), eller null. */
function les_fil(string $fil): ?array
{
    $x = krypter(['vis', $fil]);
    return $x['kode'] === 0 ? json_decode($x['ut'], true) : null;
}

/** Krypterer og lagrer en fil direkte på disken (med roller-krypter.php skriv). */
function skriv_fil(string $fil, array $d): void
{
    $x = krypter(['skriv', $fil], json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    if ($x['kode'] !== 0) {
        fwrite(STDERR, "Kunne ikke skrive $fil: {$x['feil']}\n");
        exit(1);
    }
}

/** Det lagrede arbeidsområdet slik det ligger på disken (dekryptert). */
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
$s1 = hent('POST', '/api/konto/lenke', ['epost' => $EIER]);
sjekk('send lenke gir 202', $s1['status'] === 202, vis($s1));
sjekk('svar på send lenke har ingen-store og ingen e-post', ($s1['hoder']['cache-control'] ?? '') === 'no-store' && !str_contains($s1['kropp'], 'personal'));
$t1 = lenke_til($EIER);
sjekk('lenken står i e-postloggen (logg-modus)', $t1 !== null);
sjekk('e-posten for ny adresse sier «Opprett arbeidsområde»', str_contains(siste_epost($EIER), 'Opprett arbeidsområde'));
sjekk('e-posten sier 30 minutter og én gang', str_contains(siste_epost($EIER), '30 minutter og kan brukes én gang'));
$x = hent('POST', '/api/konto/lenke', ['epost' => $EIER]);
sjekk('ny lenke straks etter gir 429 med Retry-After', $x['status'] === 429 && isset($x['hoder']['retry-after']), vis($x));
$x = hent('POST', '/api/konto/inn', ['token' => $t1]);
sjekk('lenken logger inn (200, nøkkel, maskert adresse, nytt arbeidsområde)', $x['status'] === 200 && strlen($x['json']['nokkel'] ?? '') === 43
    && ($x['json']['maskert'] ?? '') === 'p***@eksempel.kommune.no' && preg_match('/^[0-9a-f]{20}$/', (string) ($x['json']['arbeidsomrade'] ?? '')), vis($x));
$NE = $x['json']['nokkel'] ?? '';
$AID = $x['json']['arbeidsomrade'] ?? '';
$x = hent('POST', '/api/konto/inn', ['token' => $t1]);
sjekk('brukt lenke gir 410 «brukt»', $x['status'] === 410 && ($x['json']['kode'] ?? '') === 'brukt', vis($x));
foreach (['', 'abc', str_repeat('A', 43), str_repeat('A', 42) . '!', $t1 . 'x'] as $t) {
    $x = hent('POST', '/api/konto/inn', ['token' => $t]);
    sjekk('ugyldig lenke gir 404 «ugyldig» (' . substr($t, 0, 8) . '…)', $x['status'] === 404 && ($x['json']['kode'] ?? '') === 'ugyldig', vis($x));
}
hent('POST', '/api/konto/lenke', ['epost' => $UTLOPT]);
$tu = lenke_til($UTLOPT);
$l = les_fil(lenkefil($tu));
$l['utloper'] = time() - 1;
skriv_fil(lenkefil($tu), $l);
$x = hent('POST', '/api/konto/inn', ['token' => $tu]);
sjekk('utløpt lenke gir 410 «utlopt»', $x['status'] === 410 && ($x['json']['kode'] ?? '') === 'utlopt', vis($x));
sjekk('lenker lagres hashet (tokenet finnes ikke i noen fil)', trim((string) shell_exec('grep -rl ' . escapeshellarg($tu) . ' ' . escapeshellarg($LAGRING) . ' --exclude=epost.logg')) === '');
sjekk('nøkler lagres hashet', trim((string) shell_exec('grep -rl ' . escapeshellarg($NE) . ' ' . escapeshellarg($LAGRING))) === '');

echo "likt svar om adressen finnes eller ikke\n";
sleep(1);
$a = hent('POST', '/api/konto/lenke', ['epost' => $EIER]);
$b = hent('POST', '/api/konto/lenke', ['epost' => $FINNES_IKKE]);
sjekk('samme status og kropp for kjent og ukjent adresse', $a['status'] === 202 && $a['status'] === $b['status'] && $a['kropp'] === $b['kropp'], vis($a) . ' / ' . vis($b));
sjekk('e-post til kjent adresse er vanlig innlogging', str_contains(siste_epost($EIER), 'Logg inn på Egne roller'));
sjekk('ingen konto lages før lenken brukes', count(glob("$LAGRING/kontoer/*.json")) === 1, (string) count(glob("$LAGRING/kontoer/*.json")));

echo "konto\n";
$x = hent('GET', '/api/konto', null, n($NE));
sjekk('GET /api/konto viser maskert adresse og arbeidsområdet', $x['status'] === 200 && ($x['json']['maskert'] ?? '') === 'p***@eksempel.kommune.no'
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
// Utfasede roller (data/fjernede.json, f.eks. a0236 og den ukjente koden sens) fjernes stille.
$x = hent('POST', "/api/arbeidsomrade/$AID/roller?versjon=begge", ['navn' => 'Arkivleder', 'altinnRoller' => ['a0236', 'daglig-leder'], 'pakker' => ['lonn']], n($NE));
sjekk('utfaset rolle fjernes stille ved opprettelse (også med versjon=begge fra en eldre klient)', $x['status'] === 201
    && (rolle_i($x['json']['roller'] ?? [], $x['json']['rolle'] ?? '')['altinnRoller'] ?? null) === ['daglig-leder'] && !str_contains($x['kropp'], 'a0236'), vis($x));
$R_ARK = $x['json']['rolle'] ?? '';
$lagretRoller = fn() => rolle_i(lagret($AID)['roller'] ?? [], $R_ARK)['altinnRoller'] ?? null;
sjekk('den utfasede rollen er ikke lagret', $lagretRoller() === ['daglig-leder'], json_encode($lagretRoller()));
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

echo "Altinn-roller er utfaset som kilde for skreddersydde pakker\n";
$RTJ = 'altinn-profil-api-varslingsdaresser-for-virksomheter'; // gis av rolle:daglig-leder og av Altinn-pakker
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'Med rolle', 'tilganger' => [['tjeneste' => $RTJ, 'handlinger' => ['read'], 'kilde' => 'rolle:daglig-leder']]], n($NE));
sjekk('ny pakke med tilgang fra Altinn-rolle gir 400 (felt tilganger, «utfaset»)', $x['status'] === 400 && ($x['json']['felt'] ?? '') === 'tilganger'
    && str_contains($x['json']['feil'] ?? '', 'utfaset'), vis($x));
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'Med pakke', 'tilganger' => [['tjeneste' => $RTJ, 'handlinger' => ['read'], 'kilde' => 'pakke:hovedadministrator']]], n($NE));
sjekk('samme tjeneste fra en Altinn-pakke godtas', $x['status'] === 201, vis($x));
$P_MP = $x['json']['pakke'] ?? '';
$x = hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_SL", ['tilganger' => array_merge($til($SKR_SKOLELEDER), [['tjeneste' => $RTJ, 'handlinger' => ['read'], 'kilde' => 'rolle:daglig-leder']])], n($NE));
sjekk('PUT som legger til en ny Altinn-rolle-kilde gir 400', $x['status'] === 400 && str_contains($x['json']['feil'] ?? '', 'utfaset'), vis($x));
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
sjekk('eksisterende Altinn-rolle-kilde kan ikke få nye handlinger (400)', $x['status'] === 400 && str_contains($x['json']['feil'] ?? '', 'utfaset'), vis($x));
$x = hent('PUT', "/api/arbeidsomrade/$AID/pakker/$P_SL", ['tilganger' => array_merge($til($SKR_SKOLELEDER), [['tjeneste' => $RTJ, 'handlinger' => ['read'], 'kilde' => 'rolle:daglig-leder'],
    ['tjeneste' => $RTJ, 'handlinger' => ['read'], 'kilde' => 'rolle:styreleder']])], n($NE));
sjekk('en annen Altinn-rolle for samme tjeneste avvises (400)', $x['status'] === 400 && str_contains($x['json']['feil'] ?? '', 'utfaset'), vis($x));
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
sjekk('endringsloggen: pakke.slettet nevner begge rollene', ($lg[0]['type'] ?? '') === 'pakke.slettet' && str_contains($lg[0]['detaljer'] ?? '', 'rollene'), json_encode($lg[0] ?? null, JSON_UNESCAPED_UNICODE));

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
sjekk('ArchiMate: Altinn-pakken og de skreddersydde pakkene er Grouping, aggregert av rollen', ($gr['SFO-leder'] ?? '') === 'Altinn-pakke'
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
sjekk('tjeneste som ikke kan delegeres enkeltvis har ingen enkeltHandlinger', (hent('GET', '/api/tjeneste/minid-i-skolen')['json']['enkeltHandlinger'] ?? null) === []);
$e = fn(string $tid, array $h) => ['tjeneste' => $tid, 'handlinger' => $h];
$x = hent('POST', "/api/arbeidsomrade/$AID/roller", ['navn' => 'X', 'enkelttilganger' => [$e('minid-i-skolen', ['scopeaccess'])]], n($NE));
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
$x = hent('POST', "/api/arbeidsomrade/$AID/pakker", ['navn' => 'Enkelt-pakke', 'forRolle' => $R_ENK, 'tilganger' => [['tjeneste' => 'minid-i-skolen', 'handlinger' => ['scopeaccess'], 'kilde' => 'enkelttilgang']]], n($NE));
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
sjekk('loggen for pakken nevner bare endringen brukeren gjorde', ($lgp['json']['logg'][0]['detaljer'] ?? '') === 'Endret beskrivelse. Gjelder 1 rolle.'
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
sjekk('slett pakken og rollen med enkelttilganger', hent('DELETE', "/api/arbeidsomrade/$AID/pakker/$P_ENK", [], n($NE))['status'] === 200
    && hent('DELETE', "/api/arbeidsomrade/$AID/roller/$R_ENK", [], n($NE))['status'] === 200);

echo "delingslenke (lesetilgang)\n";
$x = hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $DEL]);
sjekk('delingslenken gir lesevisning', $x['status'] === 200 && ($x['json']['tilgang'] ?? '') === 'les' && count($x['json']['roller'] ?? []) === 3, vis($x));
sjekk('lesevisningen har ingen redaktører, maskerte adresser, delingslenke eller logg', !isset($x['json']['medlemmer']) && !isset($x['json']['delingslenke'])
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
// En kopi av lagringsmappa fra før fornyingen og den gamle lenken skal ikke låse opp noe som lagres etterpå.
$wsKopi = json_decode((string) file_get_contents("$LAGRING/arbeidsomrader/$AID.json"), true);
$delNokkel = fn(string $aid, string $lenke) => sodium_crypto_generichash("roller-krypt-1|delingslenke|$aid", (string) base64_decode(strtr(explode('.', $lenke)[1], '-_', '+/')), 32);
$pakkOpp = fn(array $v, string $aid, string $lenke) => sodium_crypto_aead_xchacha20poly1305_ietf_decrypt((string) base64_decode($v['deling']['c']),
    "roller-krypt-1|deling|$aid|" . $v['deling']['id'], (string) base64_decode($v['deling']['n']), $delNokkel($aid, $lenke));
$dekGammel = $pakkOpp($wsKopi, $AID, $DEL);
$x = hent('POST', "/api/arbeidsomrade/$AID/del/forny", null, n($NE));
sjekk('forny lenke', $x['status'] === 200 && ($x['json']['delingslenke'] ?? $DEL) !== $DEL, vis($x));
$DEL2 = $x['json']['delingslenke'] ?? '';
$wsEtter = json_decode((string) file_get_contents("$LAGRING/arbeidsomrader/$AID.json"), true);
$loggEtter = json_decode((string) file_get_contents("$LAGRING/logg/$AID.json"), true);
$dekNy = $pakkOpp($wsEtter, $AID, $DEL2);
$aapneMed = fn(array $v, string $ad, $k) => is_string($k) && sodium_crypto_aead_xchacha20poly1305_ietf_decrypt((string) base64_decode($v['c']), $ad, (string) base64_decode($v['n']), $k) !== false;
sjekk('fornyet lenke: arbeidsområdet har fått en ny datanøkkel (bare den nye ligger i fila, og loggen er kryptert med den)', is_string($dekGammel) && is_string($dekNy)
    && $dekGammel !== $dekNy && ($wsEtter['deling']['id'] ?? '') !== ($wsKopi['deling']['id'] ?? '') && count($wsEtter['dek'] ?? []) === 1
    && ($wsEtter['dek'][0]['id'] ?? '') === $wsEtter['deling']['id'] && ($loggEtter['dek'] ?? '') === $wsEtter['deling']['id'], json_encode([$wsEtter['dek'] ?? null, $loggEtter['dek'] ?? null]));
sjekk('fornyet lenke: den gamle lenken og en gammel kopi av mappa låser ikke opp det som er lagret etterpå (arbeidsområdet, det nye saltet, loggen)',
    $aapneMed($wsEtter, "roller-krypt-1|arbeidsomrade|$AID", $dekNy) && !$aapneMed($wsEtter, "roller-krypt-1|arbeidsomrade|$AID", $dekGammel)
    && !$aapneMed($loggEtter, "roller-krypt-1|logg|$AID", $dekGammel) && $aapneMed($loggEtter, "roller-krypt-1|logg|$AID", $dekNy));
$x = hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $DEL]);
sjekk('gammel delingslenke gir 410 «fornyet»', $x['status'] === 410 && ($x['json']['kode'] ?? '') === 'fornyet', vis($x));
sjekk('ny delingslenke virker', hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $DEL2])['status'] === 200);
sjekk('delingslenken lagres ikke i klartekst', trim((string) shell_exec('grep -rl ' . escapeshellarg(explode('.', $DEL2)[1]) . ' ' . escapeshellarg($LAGRING))) === '');

echo "redaktører\n";
$x = hent('POST', "/api/arbeidsomrade/$AID/redaktorer", ['epost' => $RED], n($NE));
sjekk('eier inviterer redaktør', $x['status'] === 201 && ($x['json']['medlem']['status'] ?? '') === 'invitert' && ($x['json']['medlem']['maskert'] ?? '') === 'k***@eksempel.kommune.no', vis($x));
$MID = $x['json']['medlem']['id'] ?? '';
sjekk('invitasjonen sendes på e-post og sier 7 dager', str_contains(siste_epost($RED), 'Lenken virker i 7 dager') && str_contains(siste_epost($RED), 'Invitasjonen er sendt av p***@e***.no.')
    && !str_contains(siste_epost($RED), 'p***@eksempel.kommune.no'));
sjekk('invitasjonen: emnet har ikke navnet på arbeidsområdet (fritekst)', str_contains(siste_epost($RED), "Emne: Du er invitert som redaktør i Egne roller i Navigatøren\n")
    && !preg_match('/^Emne:.*Eksempel kommune/m', siste_epost($RED)) && str_contains(siste_epost($RED), '«Eksempel kommune – oppvekst»'), siste_epost($RED));
sjekk('samme person igjen gir 409', hent('POST', "/api/arbeidsomrade/$AID/redaktorer", ['epost' => strtoupper($RED)], n($NE))['status'] === 409);
$ti = lenke_til($RED);
$x = hent('POST', '/api/konto/inn', ['token' => $ti]);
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
sjekk('den første invitasjonslenken virker ikke etter ny utsending', hent('POST', '/api/konto/inn', ['token' => $tinv])['status'] === 404);
$tinv2 = lenke_til($RED2);
$l = les_fil(lenkefil($tinv2));
$l['utloper'] = time() - 1;
skriv_fil(lenkefil($tinv2), $l);
$x = hent('POST', '/api/konto/inn', ['token' => $tinv2]);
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
sjekk('nyeste først, med maskert redaktør', ($L[0]['type'] ?? '') === 'redaktor.fjernet' && ($L[0]['av'] ?? '') === 'p***@eksempel.kommune.no');
$pe = array_values(array_filter($L, fn($e) => $e['type'] === 'pakke.opprettet' && $e['objekt'] === 'Skoleleder standard'))[0] ?? [];
sjekk('detaljer som i skissen («Laget for rollen Skoleleder. 8 tjenester, 17 tilganger.»)', ($pe['detaljer'] ?? '') === 'Laget for rollen Skoleleder. 8 tjenester, 17 tilganger.', $pe['detaljer'] ?? '');
$re = array_values(array_filter($L, fn($e) => $e['type'] === 'rolle.opprettet' && $e['objekt'] === 'Skoleleder'))[0] ?? [];
sjekk('rolle opprettet: innholdet beskrives', ($re['detaljer'] ?? '') === 'Altinn-pakken «SFO-leder» og den skreddersydde pakken «Personalleder».', $re['detaljer'] ?? '');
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
$stor = les_fil($fil);
sjekk('fila er fortsatt hel og kan dekrypteres, med innhold under 1 MB (atomisk skriving)', is_array($stor) && strlen(json_encode($stor, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)) <= 1048576
    && is_array(json_decode((string) file_get_contents($fil), true)));
sjekk('ingen tmp-filer ligger igjen', glob("$LAGRING/*/*.tmp") === []);

echo "personvern: e-post bare i kontofila (kryptert)\n";
$kidEier = hash_hmac('sha256', 'konto|' . $EIER, $HEMMELIGHET);
$kontoEier = les_fil("$LAGRING/kontoer/$kidEier.json");
sjekk('eierens e-post ligger i kontofila (dekryptert)', ($kontoEier['epost'] ?? '') === $EIER, json_encode($kontoEier));
sjekk('eierens e-post står ikke i klartekst i noen fil', trim((string) shell_exec('grep -rlF ' . escapeshellarg($EIER) . ' ' . escapeshellarg($LAGRING) . ' --exclude=epost.logg')) === '');
$medEier = array_filter(glob("$LAGRING/*/*.json"), fn($f) => str_contains(json_encode(les_fil($f)), json_encode($EIER)));
sjekk('dekryptert finnes eierens e-post bare i én kontofil', array_values(array_map('basename', $medEier)) === ["$kidEier.json"], implode(' ', $medEier));
sjekk('e-post for ukjent adresse er ikke lagret i noen konto', !is_file("$LAGRING/kontoer/" . hash_hmac('sha256', 'konto|' . $FINNES_IKKE, $HEMMELIGHET) . '.json'));
sjekk('kontofila har rettighet 0600', (fileperms("$LAGRING/kontoer/$kidEier.json") & 0777) === 0600);

echo "kryptering på disken\n";
$raa = fn(string $f) => json_decode((string) file_get_contents($f), true);
$nokkelId = fn(string $b64, string $hva = 'hovednokkel') => bin2hex(sodium_crypto_generichash("roller-krypt-1|id|$hva", $hva === 'hovednokkel' ? base64_decode($b64) : $b64, 16));
$avledet = fn(string $hoved, int $nr, string $ktx) => sodium_crypto_kdf_derive_from_key(32, $nr, $ktx, base64_decode($hoved));
$aapne = fn(array $b, string $ad, string $k) => sodium_crypto_aead_xchacha20poly1305_ietf_decrypt((string) base64_decode((string) ($b['c'] ?? '')), $ad, (string) base64_decode((string) ($b['n'] ?? '')), $k);
$idA = $nokkelId($HOVED);
$idB = $nokkelId($HOVED_B);
/** Sha256 av alle filer i lagringsmappa som inneholder data (ikke grenser, som endres av hvert forsøk). */
$fingeravtrykk = function () use ($LAGRING): array {
    $h = [];
    foreach (['kontoer', 'arbeidsomrader', 'logg', 'nokler', 'lenker'] as $m) {
        foreach (glob("$LAGRING/$m/*") as $f) {
            $h[$f] = hash_file('sha256', $f);
        }
    }
    ksort($h);
    return $h;
};
/** En konfigfil med endringer fra testkonfigen (for verktøyet og server nr. 2). */
$konfigFil = function (array $endring) use ($KONFIG, $TMP): string {
    $f = "$TMP/konfig-" . bin2hex(random_bytes(4)) . '.php';
    file_put_contents($f, '<?php return ' . var_export(array_replace($KONFIG, $endring), true) . ";\n");
    return $f;
};
/** Kjører $f mot en server nr. 2 (porten over) med en annen konfig mot samme lagringsmappe. */
$server2 = function (array $endring, callable $f) use ($konfigFil, $TMP, $NAV, $PORT): void {
    global $BASIS;
    $port = $PORT + 1;
    $p = proc_open(['php', '-S', "127.0.0.1:$port", '-t', $NAV, "$NAV/router.php"], [0 => ['file', '/dev/null', 'r'],
        1 => ['file', "$TMP/server.log", 'a'], 2 => ['file', "$TMP/server.log", 'a']], $r, null, ['DATANAVIGATOR_KONFIG' => $konfigFil($endring)] + getenv());
    for ($i = 0; $i < 50 && @fsockopen('127.0.0.1', $port) === false; $i++) {
        usleep(100000);
    }
    $gammel = $BASIS;
    $BASIS = "http://127.0.0.1:$port";
    try {
        $f();
    } finally {
        $BASIS = $gammel;
        proc_terminate($p);
        proc_close($p);
        for ($i = 0; $i < 50 && @fsockopen('127.0.0.1', $port) !== false; $i++) {
            usleep(100000);
        }
    }
};
$W = hent('GET', "/api/arbeidsomrade/$AID", null, n($NE))['json'];
$DELNA = $W['delingslenke'] ?? '';
$ROLLER_FOR = array_column($W['roller'] ?? [], 'navn');
$LOGG_FOR = count(hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE))['json']['logg'] ?? []);

$KJENTE = [$EIER, $RED, 'Eksempel kommune', 'Personalleder', 'Skoleleder', 'Arkivleder', 'HR-sjef', 'rekruttering', 'p***@eksempel.kommune.no',
    'k***@eksempel.kommune.no', 'nav_syfo_dialog', 'pakke:sykefravaer', 'arbeidsomrade.opprettet', 'Registrert til eierens e-postadresse', $HEMMELIGHET];
$funn = [];
foreach ($KJENTE as $t) {
    $r = trim((string) shell_exec('grep -rlF ' . escapeshellarg($t) . ' ' . escapeshellarg($LAGRING) . ' --exclude=epost.logg'));
    if ($r !== '') {
        $funn[] = "$t: " . str_replace("$LAGRING/", '', $r);
    }
}
sjekk('ingen navn, e-postadresser (heller ikke maskerte), tjeneste-id-er eller loggtekster står i klartekst i lagringen (' . count($KJENTE) . ' søk)', $funn === [], implode('; ', $funn));
$ukr = [];
$antKrypt = 0;
foreach (['arbeidsomrader', 'logg', 'kontoer', 'lenker'] as $m) {
    foreach (glob("$LAGRING/$m/*.json") as $f) {
        $antKrypt++;
        if (($raa($f)['kryptert'] ?? null) !== 'roller-krypt-1') {
            $ukr[] = "$m/" . basename($f);
        }
    }
}
sjekk("alle arbeidsområder, endringslogger, kontoer og lenker er kryptert ($antKrypt filer)", $ukr === [] && $antKrypt > 8, implode(' ', $ukr));
$wsFil = "$LAGRING/arbeidsomrader/$AID.json";
$v = $raa($wsFil);
sjekk('arbeidsområdet på disken er bare konvolutten: format, hovednøkkel-id, pakket datanøkkel, delingspakke, nonce og chiffertekst',
    array_keys($v) === ['kryptert', 'nokkel', 'dek', 'deling', 'n', 'c'] && $v['nokkel'] === $idA && count($v['dek']) === 1
    && strlen((string) base64_decode($v['n'])) === 24, json_encode(array_keys($v)));
// Uavhengig dekryptering med libsodium, slik formatet er beskrevet i README og i roller.php.
$dekId = (string) ($v['dek'][0]['id'] ?? '');
$dek = $aapne($v['dek'][0], "roller-krypt-1|dek|$AID|$dekId", $avledet($HOVED, 2, 'NavDek__'));
$innhold = is_string($dek) ? json_decode((string) $aapne($v, "roller-krypt-1|arbeidsomrade|$AID", $dek), true) : null;
sjekk('formatet: datanøkkelen pakkes opp med kdf(hovednøkkel, 2, «NavDek__»), og arbeidsområdet dekrypteres med den',
    ($innhold['navn'] ?? '') === 'Eksempel kommune – oppvekst' && is_string($dek) && $dekId === $nokkelId($dek, 'datanokkel'));
$lv = $raa("$LAGRING/logg/$AID.json");
$logg = is_string($dek) ? json_decode((string) $aapne($lv, "roller-krypt-1|logg|$AID", $dek), true) : null;
sjekk('formatet: endringsloggen er kryptert med den samme datanøkkelen', array_keys($lv) === ['kryptert', 'dek', 'n', 'c'] && $lv['dek'] === $dekId
    && is_array($logg) && count($logg) === $LOGG_FOR, json_encode(array_keys($lv)));
$kv = $raa("$LAGRING/kontoer/$kidEier.json");
$konto = json_decode((string) $aapne($kv, "roller-krypt-1|konto|$kidEier", $avledet($HOVED, 1, 'NavPost_')), true);
sjekk('formatet: kontoen (med e-postadressen) dekrypteres med kdf(hovednøkkel, 1, «NavPost_»)', ($konto['epost'] ?? '') === $EIER
    && array_keys($kv) === ['kryptert', 'nokkel', 'n', 'c'] && !isset($konto['_nokkel']));
$delBytes = (string) base64_decode(strtr(explode('.', $DELNA)[1] ?? '', '-_', '+/'));
$dn = strlen($delBytes) === 24 ? sodium_crypto_generichash("roller-krypt-1|delingslenke|$AID", $delBytes, 32) : '';
sjekk('formatet: delingslenken låser opp den samme datanøkkelen (generichash med de 24 bytene i lenken)', $dn !== ''
    && ($v['deling']['id'] ?? '') === $dekId && $aapne($v['deling'], "roller-krypt-1|deling|$AID|$dekId", $dn) === $dek);
sjekk('tilleggsdataene binder fila til arbeidsområdet (dekryptering som et annet arbeidsområde feiler)', is_string($dek)
    && $aapne($v, "roller-krypt-1|arbeidsomrade|$AID2", $dek) === false && $aapne($v, "roller-krypt-1|logg|$AID", $dek) === false);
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

echo "kryptering: endrede og byttede filer avvises uten at noe skrives\n";
$ws2Fil = "$LAGRING/arbeidsomrader/$AID2.json";
$for = (string) file_get_contents($ws2Fil);
$v2 = json_decode($for, true);
$c = (string) base64_decode($v2['c']);
$c[200] = chr(ord($c[200]) ^ 1);
$v2['c'] = base64_encode($c);
file_put_contents($ws2Fil, json_encode($v2, JSON_UNESCAPED_SLASHES));
$endret = (string) file_get_contents($ws2Fil);
$x = hent('GET', "/api/arbeidsomrade/$AID2", null, n($NE));
sjekk('én endret bit i chifferteksten: 500 «skadet» med forklaring', $x['status'] === 500 && ($x['json']['kode'] ?? '') === 'skadet'
    && str_contains($x['json']['feil'] ?? '', 'skadet eller endret utenfor Navigatøren'), vis($x));
$x = hent('PUT', "/api/arbeidsomrade/$AID2", ['navn' => 'Overskrevet'], n($NE));
sjekk('… en lagring avvises også, og fila er ikke skrevet over', $x['status'] === 500 && file_get_contents($ws2Fil) === $endret, vis($x));
$x = hent('GET', '/api/konto', null, n($NE));
$ider = array_column($x['json']['arbeidsomrader'] ?? [], 'id');
sjekk('… de andre arbeidsområdene vises fortsatt i lista', $x['status'] === 200 && in_array($AID, $ider, true) && !in_array($AID2, $ider, true), vis($x));
sjekk('… avvisningen står i feilloggen, uten innhold', str_contains((string) file_get_contents("$TMP/server.log"), "avviste arbeidsomrader/$AID2.json: autentiseringen feilet"));
copy($wsFil, $ws2Fil);
$x = hent('GET', "/api/arbeidsomrade/$AID2", null, n($NE));
sjekk('et annet arbeidsområdes (gyldige) fil lagt under dette navnet avvises', $x['status'] === 500 && ($x['json']['kode'] ?? '') === 'skadet', vis($x));
$v2 = json_decode($for, true);
$v2['dek'][0]['n'] = base64_encode(random_bytes(24));
file_put_contents($ws2Fil, json_encode($v2, JSON_UNESCAPED_SLASHES));
sjekk('en endret pakket datanøkkel avvises', hent('GET', "/api/arbeidsomrade/$AID2", null, n($NE))['status'] === 500);
file_put_contents($ws2Fil, $for);
$x = hent('GET', "/api/arbeidsomrade/$AID2", null, n($NE));
sjekk('den riktige fila tilbake: arbeidsområdet er urørt', $x['status'] === 200 && ($x['json']['arbeidsomrade']['navn'] ?? '') === 'Eksempel kommune – helse og omsorg', vis($x));
$lf = "$LAGRING/logg/$AID.json";
$lfor = (string) file_get_contents($lf);
$wfor = (string) file_get_contents($wsFil);
$lv2 = json_decode($lfor, true);
$lv2['n'] = base64_encode(random_bytes(24));
file_put_contents($lf, json_encode($lv2, JSON_UNESCAPED_SLASHES));
$lendret = (string) file_get_contents($lf);
$x = hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE));
$y = hent('PUT', "/api/arbeidsomrade/$AID/roller/$R_PL", ['ansvarlig' => 'Overskrevet'], n($NE));
sjekk('endret endringslogg: 500 «skadet», og en endring avvises før noe lagres (verken arbeidsområdet eller loggen)', $x['status'] === 500
    && ($x['json']['kode'] ?? '') === 'skadet' && $y['status'] === 500 && file_get_contents($lf) === $lendret && file_get_contents($wsFil) === $wfor, vis($x) . ' / ' . vis($y));
file_put_contents($lf, $lfor);
sjekk('… den riktige loggen tilbake virker', count(hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE))['json']['logg'] ?? []) === $LOGG_FOR);
$kf = "$LAGRING/kontoer/$kidEier.json";
$kfor = (string) file_get_contents($kf);
$annenKid = hash_hmac('sha256', 'konto|en.annen@eksempel.kommune.no', $HEMMELIGHET);
$annen = "$LAGRING/kontoer/$annenKid.json";
skriv_fil($annen, ['id' => $annenKid, 'epost' => 'en.annen@eksempel.kommune.no', 'opprettet' => time(), 'arbeidsomrader' => [$AID],
    'invitasjoner' => [], 'nokler' => $kontoEier['nokler'] ?? []]);
copy($annen, $kf);
unlink($annen);
$x = hent('GET', '/api/konto', null, n($NE));
sjekk('en annen persons (gyldige) kontofil lagt under eierens navn avvises (500 «skadet»)', $x['status'] === 500 && ($x['json']['kode'] ?? '') === 'skadet', vis($x));
file_put_contents($kf, $kfor);
sjekk('… den riktige kontofila tilbake virker', hent('GET', '/api/konto', null, n($NE))['status'] === 200);
$LENKETEST = 'lenke.test@eksempel.kommune.no';
$EPOSTER[] = $LENKETEST;
hent('POST', '/api/konto/lenke', ['epost' => $LENKETEST]);
$tl = (string) lenke_til($LENKETEST);
sjekk('en lenke til en ny adresse har e-postadressen kryptert', ($raa(lenkefil($tl))['kryptert'] ?? '') === 'roller-krypt-1'
    && !str_contains((string) file_get_contents(lenkefil($tl)), 'lenke.test') && (les_fil(lenkefil($tl))['epost'] ?? '') === $LENKETEST);
$lv3 = $raa(lenkefil($tl));
$lv3['c'] = base64_encode(strrev((string) base64_decode($lv3['c'])));
file_put_contents(lenkefil($tl), json_encode($lv3));
$x = hent('POST', '/api/konto/inn', ['token' => $tl]);
sjekk('en endret lenkefil gir samme svar som en ukjent lenke (404 «ugyldig»), og ingen konto lages', $x['status'] === 404 && ($x['json']['kode'] ?? '') === 'ugyldig'
    && !is_file("$LAGRING/kontoer/" . hash_hmac('sha256', 'konto|' . $LENKETEST, $HEMMELIGHET) . '.json'), vis($x));
unlink(lenkefil($tl)); // ellers melder status og roter den som avvist

echo "kryptering: feil hovednøkkel gir tydelig feil uten datatap\n";
$fa = $fingeravtrykk();
sleep(1);
$server2(['hovednokkel' => $HOVED_B], function () use ($NE, $AID, $R_PL, $EIER, $DELNA) {
    $x = hent('GET', '/api/konto', null, n($NE));
    sjekk('feil hovednøkkel: GET /api/konto gir 503 «hovednokkel» med forklaring', $x['status'] === 503 && ($x['json']['kode'] ?? '') === 'hovednokkel'
        && str_contains($x['json']['feil'] ?? '', 'kan ikke låses opp med hovednøkkelen') && str_contains($x['json']['feil'] ?? '', 'Ingenting er endret'), vis($x));
    sjekk('feil hovednøkkel: arbeidsområdet gir 503', hent('GET', "/api/arbeidsomrade/$AID", null, n($NE))['status'] === 503);
    sjekk('feil hovednøkkel: endringer avvises med 503', hent('PUT', "/api/arbeidsomrade/$AID/roller/$R_PL", ['ansvarlig' => 'Overskrevet'], n($NE))['status'] === 503);
    $x = hent('POST', '/api/konto/lenke', ['epost' => $EIER]);
    sjekk('feil hovednøkkel: innloggingslenke til en kjent adresse gir 503 (det lages ingen ny konto over den gamle)', $x['status'] === 503, vis($x));
    $y = hent('POST', '/api/konto/lenke', ['epost' => 'helt.ny.person@eksempel.kommune.no']);
    sjekk('feil hovednøkkel: en ny adresse får samme 503 «hovednokkel» (det lages ingen lenke, konto eller arbeidsområde, og svaret sier ikke hvem som har konto)',
        $y['status'] === 503 && ($y['json']['kode'] ?? '') === 'hovednokkel' && $y['kropp'] === $x['kropp'], vis($y) . ' / ' . vis($x));
    $x = hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $DELNA]);
    sjekk('feil hovednøkkel: delingslenken låser fortsatt opp lesevisningen (datanøkkelen er pakket med lenken)', $x['status'] === 200
        && ($x['json']['tilgang'] ?? '') === 'les' && ($x['json']['arbeidsomrade']['navn'] ?? '') === 'Eksempel kommune – oppvekst', vis($x));
    $x = hent('GET', "/api/arbeidsomrade/$AID/roller/$R_PL/samlet?format=csv", null, ['X-Delingslenke: ' . $DELNA]);
    sjekk('feil hovednøkkel: samlet tilgang med delingslenken virker også', $x['status'] === 200 && str_contains($x['kropp'], 'tjeneste_id'), vis($x));
});
sjekk('feil hovednøkkel: ingen filer er endret, lagt til eller slettet', $fingeravtrykk() === $fa);
sjekk('lagring/.hovednokkel-id har id-en til hovednøkkelen lagringen er skrevet med (0600, ikke nøkkelen)', trim((string) @file_get_contents("$LAGRING/.hovednokkel-id")) === $idA
    && (fileperms("$LAGRING/.hovednokkel-id") & 0777) === 0600);
$x = krypter(['skriv', "$LAGRING/lenker/" . str_repeat('ab', 32) . '.json'], '{"type":"inn"}', $konfigFil(['hovednokkel' => $HOVED_B]));
sjekk('feil hovednøkkel: roller-krypter.php skriv nekter også (kode 1), og lager ingen fil', $x['kode'] === 1 && str_contains($x['feil'], 'kan ikke låses opp')
    && !is_file("$LAGRING/lenker/" . str_repeat('ab', 32) . '.json'), $x['ut'] . $x['feil']);
$st = krypter(['status'], '', $konfigFil(['hovednokkel' => $HOVED_B]));
sjekk('feil hovednøkkel: roller-krypter.php status melder det (kode 1)', $st['kode'] === 1 && str_contains($st['ut'], 'med en hovednøkkel som ikke er satt opp'), $st['ut'] . $st['feil']);
sjekk('med riktig hovednøkkel igjen virker alt', hent('GET', "/api/arbeidsomrade/$AID", null, n($NE))['status'] === 200 && hent('GET', '/api/konto', null, n($NE))['status'] === 200);

echo "kryptering: ryddingen hopper over en enkelt fil med ukjent hovednøkkel\n";
$fremmedHash = hash('sha256', 'fremmed lenke');
$fremmed = "$LAGRING/lenker/$fremmedHash.json";
$nb = random_bytes(24);
file_put_contents($fremmed, json_encode(['kryptert' => 'roller-krypt-1', 'nokkel' => $idB, 'n' => base64_encode($nb), 'c' => base64_encode(
    sodium_crypto_aead_xchacha20poly1305_ietf_encrypt('{"type":"inn","konto":"x","opprettet":1,"utloper":1,"brukt":null}', "roller-krypt-1|lenke|$fremmedHash", $nb, $avledet($HOVED_B, 1, 'NavPost_')))]));
chmod($fremmed, 0600);
$utlopt = "$LAGRING/lenker/" . hash('sha256', 'utløpt lenke') . '.json';
krypter(['skriv', $utlopt], json_encode(['type' => 'inn', 'konto' => str_repeat('0', 64), 'opprettet' => time() - 3 * 86400, 'utloper' => time() - 3 * 86400, 'brukt' => null]));
$rydd = function () use ($LAGRING, $NE, $AID) {
    touch("$LAGRING/.rydd", time() - 7200);
    return hent('PUT', "/api/arbeidsomrade/$AID", ['navn' => 'Eksempel kommune – oppvekst'], n($NE));
};
$loggFor = strlen((string) @file_get_contents("$TMP/server.log"));
$x = $rydd();
$nyLogg = substr((string) @file_get_contents("$TMP/server.log"), $loggFor);
sjekk('ryddingen går videre forbi en fil med ukjent hovednøkkel: den utløpte lenken er slettet, den ukjente står (ny), og ryddingen feiler ikke',
    $x['status'] === 200 && is_file($fremmed) && !is_file($utlopt) && !str_contains($nyLogg, 'rydding feilet') && filemtime("$LAGRING/.rydd") > time() - 60, vis($x) . ' ' . substr($nyLogg, 0, 300));
touch($fremmed, time() - 9 * 86400);
$x = $rydd();
sjekk('… og den ukjente lenkefila slettes når den er eldre enn en lenke kan leve (8 dager)', $x['status'] === 200 && !is_file($fremmed), vis($x));

echo "kryptering: nøkkelrotasjon\n";
$kBA = $konfigFil(['hovednokkel' => $HOVED_B, 'tidligereHovednokler' => [$HOVED]]);
$kAB = $konfigFil(['hovednokkel' => $HOVED, 'tidligereHovednokler' => [$HOVED_B]]);
$kB = $konfigFil(['hovednokkel' => $HOVED_B]);
$server2(['hovednokkel' => $HOVED_B, 'tidligereHovednokler' => [$HOVED]], function () use ($NE, $AID, $R_PL, $raa, $wsFil, $idB, $dekId) {
    sjekk('ny hovednøkkel med den gamle som tidligere: alt kan leses', hent('GET', '/api/konto', null, n($NE))['status'] === 200
        && hent('GET', "/api/arbeidsomrade/$AID", null, n($NE))['status'] === 200);
    $x = hent('PUT', "/api/arbeidsomrade/$AID/roller/$R_PL", ['ansvarlig' => 'HR-direktør'], n($NE));
    sjekk('… det som lagres, pakkes med den nye hovednøkkelen (samme datanøkkel)', $x['status'] === 200 && ($raa($wsFil)['nokkel'] ?? '') === $idB
        && ($raa($wsFil)['dek'][0]['id'] ?? '') === $dekId, vis($x));
});
sjekk('… og kan da ikke leses med bare den gamle nøkkelen (503, ikke tap)', hent('GET', "/api/arbeidsomrade/$AID", null, n($NE))['status'] === 503);
$x = krypter(['roter'], '', $kBA);
sjekk('roller-krypter.php roter (til den nye nøkkelen) går uten feil', $x['kode'] === 0 && str_contains($x['ut'], 'Rotert:'), $x['ut'] . $x['feil']);
$st = krypter(['status'], '', $kB);
sjekk('… etterpå trengs bare den nye nøkkelen (status: 0 med en tidligere, 0 ukryptert)', $st['kode'] === 0 && substr_count($st['ut'], ', 0 med en tidligere') === 3
    && substr_count($st['ut'], ', 0 ukryptert') === 4, $st['ut'] . $st['feil']);
$vNy = $raa($wsFil);
$lNy = $raa("$LAGRING/logg/$AID.json");
sjekk('… arbeidsområdet har fått en ny datanøkkel, og loggen er kryptert med den (den gamle er borte)', ($vNy['nokkel'] ?? '') === $idB && count($vNy['dek'] ?? []) === 1
    && ($vNy['dek'][0]['id'] ?? $dekId) !== $dekId && ($lNy['dek'] ?? '') === $vNy['dek'][0]['id'] && $aapne($lNy, "roller-krypt-1|logg|$AID", (string) $dek) === false);
$server2(['hovednokkel' => $HOVED_B], function () use ($NE, $AID, $ROLLER_FOR, $LOGG_FOR, $DELNA) {
    $x = hent('GET', "/api/arbeidsomrade/$AID", null, n($NE));
    sjekk('bare den nye nøkkelen: arbeidsområdet, loggen og delingslenken virker, og ingenting er tapt', $x['status'] === 200
        && array_column($x['json']['roller'] ?? [], 'navn') === $ROLLER_FOR
        && count(hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE))['json']['logg'] ?? []) === $LOGG_FOR + 1
        && hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $DELNA])['status'] === 200, vis($x));
});
$x = krypter(['roter'], '', $kAB);
sjekk('roter tilbake til den første nøkkelen', $x['kode'] === 0 && krypter(['status'])['kode'] === 0, $x['ut'] . $x['feil']);
$x = hent('GET', "/api/arbeidsomrade/$AID", null, n($NE));
sjekk('… og testserveren (med den første nøkkelen) leser alt igjen', $x['status'] === 200 && array_column($x['json']['roller'] ?? [], 'navn') === $ROLLER_FOR
    && hent('GET', '/api/konto', null, n($NE))['status'] === 200 && count(hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE))['json']['logg'] ?? []) === $LOGG_FOR + 1, vis($x));

echo "kryptering: migrering av filer fra før krypteringen\n";
$GAMMEL = 'gammel.bruker@eksempel.kommune.no';
$EPOSTER[] = $GAMMEL;
$gkid = hash_hmac('sha256', 'konto|' . $GAMMEL, $HEMMELIGHET);
$gnok = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
$gtok = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
$gaid = bin2hex(random_bytes(10));
$gaid2 = bin2hex(random_bytes(10));
$na = time();
$gammeltWs = fn(string $aid, string $navn) => ['format' => 1, 'id' => $aid, 'navn' => $navn, 'opprettet' => $na - 2592000, 'endret' => $na - 2592000,
    'sistApnet' => $na, 'varslet' => null, 'deling' => ['salt' => "gammeltsalt$aid", 'fornyet' => $na - 2592000, 'gamle' => []],
    'medlemmer' => [['id' => 'm00000000a001', 'konto' => $gkid, 'rolle' => 'eier', 'maskert' => 'g***@eksempel.kommune.no', 'lagtTil' => $na - 2592000,
        'godtatt' => $na - 2592000, 'invitasjonUtloper' => null, 'invitasjonLenke' => null]],
    'roller' => [['id' => 'r00000000a001', 'navn' => "Gammel rolle i $navn", 'behov' => 'Lagret før krypteringen.', 'ansvarlig' => 'Arkivsjef',
        'pakker' => ['lonn'], 'altinnRoller' => [], 'skreddersydde' => [], 'enkelttilganger' => [], 'opprettet' => $na - 2592000, 'endret' => $na - 2592000,
        'endretAv' => 'g***@eksempel.kommune.no']],
    'pakker' => []];
$gammelLogg = fn(string $navn) => [['tid' => $na - 2592000, 'av' => 'g***@eksempel.kommune.no', 'type' => 'arbeidsomrade.opprettet', 'objekt' => $navn,
    'detaljer' => 'Registrert til eierens e-postadresse.']];
$gammelDeling = fn(string $aid) => $aid . '.' . rtrim(strtr(base64_encode(substr(hash_hmac('sha256', "deling|$aid|gammeltsalt$aid", $HEMMELIGHET, true), 0, 24)), '+/', '-_'), '=');
$skrivUkryptert = function (string $f, array $d): void {
    file_put_contents($f, json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    chmod($f, 0600);
};
$skrivUkryptert("$LAGRING/arbeidsomrader/$gaid.json", $gammeltWs($gaid, 'Gamle Oppvekst'));
$skrivUkryptert("$LAGRING/logg/$gaid.json", $gammelLogg('Gamle Oppvekst'));
$skrivUkryptert("$LAGRING/arbeidsomrader/$gaid2.json", $gammeltWs($gaid2, 'Gamle Helse'));
$skrivUkryptert("$LAGRING/logg/$gaid2.json", $gammelLogg('Gamle Helse'));
$skrivUkryptert("$LAGRING/kontoer/$gkid.json", ['id' => $gkid, 'epost' => $GAMMEL, 'opprettet' => $na - 2592000, 'arbeidsomrader' => [$gaid, $gaid2],
    'invitasjoner' => [], 'nokler' => [hash('sha256', $gnok)], '_nokkel' => hash('sha256', $gnok)]);
$skrivUkryptert("$LAGRING/nokler/" . hash('sha256', $gnok) . '.json', ['konto' => $gkid, 'opprettet' => $na, 'sistBrukt' => $na]);
$skrivUkryptert(lenkefil($gtok), ['type' => 'inn', 'konto' => $gkid, 'opprettet' => $na, 'utloper' => $na + 1800, 'brukt' => null]);
$x = hent('GET', "/api/arbeidsomrade/$gaid", null, n($gnok));
sjekk('med standardverdien (godtaUkryptert = false) avvises ukrypterte filer (500 «skadet»), også en ukryptert kontofil', $x['status'] === 500 && ($x['json']['kode'] ?? '') === 'skadet'
    && hent('GET', '/api/konto', null, n($gnok))['status'] === 500, vis($x));
$server2(['godtaUkryptert' => true], function () use ($gnok, $gtok, $gaid, $gkid, $raa, $gammelDeling, $LAGRING) {
    $x = hent('GET', '/api/konto', null, n($gnok));
    sjekk('ukrypterte filer fra før krypteringen leses: kontoen med begge arbeidsområdene', $x['status'] === 200
        && array_column($x['json']['arbeidsomrader'] ?? [], 'navn') === ['Gamle Helse', 'Gamle Oppvekst'], vis($x));
    $x = hent('GET', "/api/arbeidsomrade/$gaid", null, n($gnok));
    sjekk('… arbeidsområdet med rollen, og endringsloggen', $x['status'] === 200 && ($x['json']['roller'][0]['navn'] ?? '') === 'Gammel rolle i Gamle Oppvekst'
        && (hent('GET', "/api/arbeidsomrade/$gaid/logg", null, n($gnok))['json']['logg'][0]['objekt'] ?? '') === 'Gamle Oppvekst', vis($x));
    sjekk('… og den gamle delingslenken', (hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $gammelDeling($gaid)])['json']['arbeidsomrade']['navn'] ?? '') === 'Gamle Oppvekst');
    sjekk('å lese krypterer ikke (filene er urørt til neste lagring)', !isset($raa("$LAGRING/arbeidsomrader/$gaid.json")['kryptert'])
        && !isset($raa("$LAGRING/kontoer/$gkid.json")['kryptert']));
    $x = hent('PUT', "/api/arbeidsomrade/$gaid/roller/r00000000a001", ['ansvarlig' => 'Dokumentsenteret'], n($gnok));
    $gv = $raa("$LAGRING/arbeidsomrader/$gaid.json");
    $gl = les_fil("$LAGRING/logg/$gaid.json");
    sjekk('første lagring krypterer arbeidsområdet og endringsloggen, uten tap', $x['status'] === 200 && ($gv['kryptert'] ?? '') === 'roller-krypt-1'
        && ($raa("$LAGRING/logg/$gaid.json")['kryptert'] ?? '') === 'roller-krypt-1' && array_column($gl ?? [], 'type') === ['arbeidsomrade.opprettet', 'rolle.endret']
        && (les_fil("$LAGRING/arbeidsomrader/$gaid.json")['roller'][0]['behov'] ?? '') === 'Lagret før krypteringen.', vis($x));
    sjekk('… og den gamle delingslenken virker, nå med datanøkkelen pakket med lenken', isset($gv['deling'])
        && hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $gammelDeling($gaid)])['status'] === 200);
    $x = hent('POST', '/api/konto/inn', ['token' => $gtok]);
    sjekk('en ukryptert innloggingslenke virker, og lenken og kontoen krypteres når de lagres', $x['status'] === 200 && strlen($x['json']['nokkel'] ?? '') === 43
        && ($raa(lenkefil($gtok))['kryptert'] ?? '') === 'roller-krypt-1' && ($raa("$LAGRING/kontoer/$gkid.json")['kryptert'] ?? '') === 'roller-krypt-1'
        && !array_key_exists('_nokkel', les_fil("$LAGRING/kontoer/$gkid.json") ?? ['_nokkel' => 1]), vis($x));
});
$st = krypter(['status']);
sjekk('roller-krypter.php status viser det som ennå er ukryptert', $st['kode'] === 0 && str_contains($st['ut'], 'arbeidsomrader: ') && preg_match('/arbeidsomrader:\s.*1 ukryptert/', $st['ut'])
    && preg_match('/logg:\s.*1 ukryptert/', $st['ut']), $st['ut'] . $st['feil']);
$x = krypter(['migrer']);
$st = krypter(['status']);
sjekk('roller-krypter.php migrer krypterer resten, og status viser 0 ukryptert', $x['kode'] === 0 && str_contains($x['ut'], 'Migrert: 1 arbeidsområder, 1 endringslogger')
    && $st['kode'] === 0 && substr_count($st['ut'], ', 0 ukryptert') === 4, $x['ut'] . $x['feil'] . $st['ut']);
$x = krypter(['migrer']);
sjekk('… en ny migrering endrer ingenting', $x['kode'] === 0 && str_contains($x['ut'], 'Migrert: 0 arbeidsområder, 0 endringslogger, 0 kontoer, 0 lenker'), $x['ut'] . $x['feil']);
$funn = trim((string) shell_exec('grep -rlE ' . escapeshellarg('gammel\.bruker|Gammel rolle|Gamle (Helse|Oppvekst)|Arkivsjef') . ' ' . escapeshellarg($LAGRING) . ' --exclude=epost.logg'));
sjekk('… ingen av de gamle dataene står i klartekst lenger', $funn === '', $funn);
$server2(['godtaUkryptert' => false, 'hovednokkel' => $HOVED_B, 'tidligereHovednokler' => [$HOVED]], function () use ($gnok, $gaid2, $gammelDeling) {
    $x = hent('GET', "/api/arbeidsomrade/$gaid2", null, n($gnok));
    sjekk('etter migreringen virker alt med godtaUkryptert = false, uten tap', $x['status'] === 200 && ($x['json']['roller'][0]['navn'] ?? '') === 'Gammel rolle i Gamle Helse'
        && (hent('GET', "/api/arbeidsomrade/$gaid2/logg", null, n($gnok))['json']['logg'][0]['objekt'] ?? '') === 'Gamle Helse'
        && count(hent('GET', '/api/konto', null, n($gnok))['json']['arbeidsomrader'] ?? []) === 2, vis($x));
});
$server2(['hovednokkel' => $HOVED_B], function () use ($gaid2, $gammelDeling) {
    sjekk('… og delingslenken til et migrert arbeidsområde låser opp uten hovednøkkelen', hent('GET', '/api/delt', null, ['X-Delingslenke: ' . $gammelDeling($gaid2)])['status'] === 200);
});
$UTV = "$TMP/lagring-utvikling";
$server2(['lagring' => $UTV, 'hovednokkel' => ''], function () use ($UTV) {
    $x = hent('POST', '/api/konto/lenke', ['epost' => 'utvikling@eksempel.no']);
    $f = glob("$UTV/lenker/*.json")[0] ?? '';
    sjekk('utviklingsserveren uten hovednøkkel: en tilfeldig nøkkel i lagring/.hovednokkel-utvikling (0600), og lagringen krypteres med den',
        $x['status'] === 202 && is_file("$UTV/.hovednokkel-utvikling") && (fileperms("$UTV/.hovednokkel-utvikling") & 0777) === 0600
        && strlen((string) base64_decode((string) file_get_contents("$UTV/.hovednokkel-utvikling"), true)) === 32
        && $f !== '' && (json_decode((string) file_get_contents($f), true)['kryptert'] ?? '') === 'roller-krypt-1', vis($x));
});
$st = krypter(['status'], '', $konfigFil(['lagring' => $UTV, 'hovednokkel' => '']));
sjekk('… roller-krypter.php status bruker den, med en advarsel om at den ikke gir vern', $st['kode'] === 0 && str_contains($st['ut'], 'utviklingsnøkkelen')
    && preg_match('/^lenker:\s+1 kryptert med den gjeldende/m', $st['ut']), $st['ut'] . $st['feil']);
sjekk('verktøyet nekter filer utenfor undermappene i lagringen', krypter(['vis', "$TMP/konfig.php"])['kode'] !== 0 && krypter(['vis', "$LAGRING/epost.logg"])['kode'] !== 0);
$nk = trim(krypter(['ny-nokkel'])['ut']);
sjekk('roller-krypter.php ny-nokkel gir 32 tilfeldige byte i base64', strlen((string) base64_decode($nk, true)) === 32 && $nk !== trim(krypter(['ny-nokkel'])['ut']));

echo "logg ut, fjern e-post, slett arbeidsområdet\n";
$x = hent('DELETE', '/api/konto', null, n($NE));
sjekk('eier kan ikke fjerne e-postadressen (409, må overføre eller slette først)', $x['status'] === 409 && ($x['json']['kode'] ?? '') === 'eier', vis($x));
sleep(1);
$x = hent('POST', "/api/arbeidsomrade/$AID/redaktorer", ['epost' => $RED2], n($NE));
$x = hent('POST', '/api/konto/inn', ['token' => (string) lenke_til($RED2)]);
$N2 = $x['json']['nokkel'] ?? '';
sjekk('ny redaktør logget inn', $x['status'] === 200, vis($x));
$x = hent('DELETE', '/api/konto', null, n($N2));
sjekk('redaktør fjerner e-postadressen sin', $x['status'] === 200, vis($x));
sjekk('adressen er borte fra lagringen', trim((string) shell_exec('grep -rlF ' . escapeshellarg($RED2) . ' ' . escapeshellarg($LAGRING) . ' --exclude=epost.logg')) === '');
sjekk('nøkkelen virker ikke lenger', hent('GET', '/api/konto', null, n($N2))['status'] === 401);
$L = hent('GET', "/api/arbeidsomrade/$AID/logg", null, n($NE))['json']['logg'] ?? [];
sjekk('endringene står i loggen, maskert', ($L[0]['type'] ?? '') === 'redaktor.forlot' && ($L[0]['av'] ?? '') === 'd***@eksempel.kommune.no');
$NE2 = logg_inn($EIER)['nokkel'];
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
$god = ['lagring' => "$TMP/drift-lagring", 'basisUrl' => 'https://navigator.eksempel.no/', 'hovednokkel' => $HOVED,
    'epost' => ['metode' => 'smtp', 'fra' => 'ikke-svar@eksempel.no', 'smtp' => ['vert' => 'smtp.eksempel.no', 'kryptering' => 'tls']]];
sjekk('drift: godt oppsett godtas', $drift($god, $sjekkDrift) === 'OK', $drift($god, $sjekkDrift));
foreach ([
    'uten konfigfil' => [null, 'konfig/roller.php mangler'],
    'e-post i logg-modus' => [array_replace_recursive($god, ['epost' => ['metode' => 'logg']]), 'mail eller smtp'],
    'basisUrl med http://' => [array_replace($god, ['basisUrl' => 'http://navigator.eksempel.no/']), 'https://'],
    'lagring i webroten' => [array_replace($god, ['lagring' => "$NAV/lagring"]), 'utenfor webroten'],
    'lagring i webroten via ..' => [array_replace($god, ['lagring' => "$NAV/api/../lagring/ny"]), 'utenfor webroten'],
    'SMTP uten kryptering mot ekstern vert' => [array_replace_recursive($god, ['epost' => ['smtp' => ['kryptering' => 'ingen']]]), 'uten kryptering'],
    'SMTP uten kryptering med passord mot localhost' => [array_replace_recursive($god, ['epost' => ['smtp' => ['kryptering' => 'ingen', 'vert' => 'localhost', 'bruker' => 'u']]]), 'uten kryptering'],
    'uten hovednøkkel' => [array_diff_key($god, ['hovednokkel' => 1]), 'hovednøkkelen mangler'],
    'hovednøkkel som ikke er 32 byte' => [array_replace($god, ['hovednokkel' => base64_encode(random_bytes(16))]), '32 tilfeldige byte'],
    'hovednøkkel som er tekst' => [array_replace($god, ['hovednokkel' => 'et passord som ikke er en nøkkel']), '32 tilfeldige byte'],
    'tidligere hovednøkkel som er ugyldig' => [array_replace($god, ['tidligereHovednokler' => ['abc']]), '32 tilfeldige byte'],
] as $navn => [$k, $forventet]) {
    $ut = $drift($k, $sjekkDrift);
    sjekk("drift: $navn gir 503", str_starts_with($ut, '503 ') && str_contains($ut, $forventet), $ut);
}
$ut = $drift(array_replace($god, ['lagring' => $TMP]), $sjekkDrift);
sjekk('drift: konfigfila (med hovednøkkelen) i lagringsmappa gir 503', str_starts_with($ut, '503 ') && str_contains($ut, 'kan ikke ligge i lagringsmappa'), $ut);
$ut = $drift(array_diff_key($god, ['hovednokkel' => 1]), $sjekkDrift, 'DATANAVIGATOR_HOVEDNOKKEL=' . escapeshellarg($HOVED));
sjekk('drift: hovednøkkel i miljøvariabelen DATANAVIGATOR_HOVEDNOKKEL godtas', $ut === 'OK', $ut);
$ut = $drift($god, 'echo array_key_first(r_hovednokler());', 'DATANAVIGATOR_HOVEDNOKKEL=' . escapeshellarg($HOVED_B));
$idB = bin2hex(sodium_crypto_generichash('roller-krypt-1|id|hovednokkel', base64_decode($HOVED_B), 16));
sjekk('drift: miljøvariabelen går foran hovednokkel i konfig', $ut === $idB, $ut);
$ut = $drift($god, 'echo count(r_hovednokler()), " ", array_key_first(r_hovednokler());', '', '', null);
$ut2 = $drift(array_replace($god, ['tidligereHovednokler' => [$HOVED_B, bin2hex(base64_decode($HOVED_B))]]), 'echo count(r_hovednokler());');
sjekk('drift: tidligere hovednøkler (base64 eller heks) legges til, og samme nøkkel telles én gang', str_starts_with($ut, '1 ') && $ut2 === '2', "$ut / $ut2");
$ut = $drift($god, $sjekkDrift, '', '-d disable_functions=sodium_crypto_aead_xchacha20poly1305_ietf_encrypt');
sjekk('drift: uten libsodium (sodium) gir 503 med forklaring', str_starts_with($ut, '503 ') && str_contains($ut, 'sodium mangler'), $ut);
// Også med argumenter i stakksporet slått på (zend.exception_ignore_args=0): nøkkelparametrene er #[\SensitiveParameter].
$ut = $drift($god, 'try { r_tolk_nokkel("hemmelig-nokkel-som-ikke-skal-i-loggen", "x"); } catch (Throwable $e) { r_feillogg((string) $e); }'
    . ' try { r_lukk("hemmelig-klartekst", "ad", "for-kort"); } catch (Throwable $e) { r_feillogg((string) $e); }', '', '-d zend.exception_ignore_args=0');
sjekk('drift: feil med nøkler i stakksporet får ikke nøkkelen eller klarteksten med i feilloggen', str_contains($ut, 'r_tolk_nokkel(') && str_contains($ut, 'SodiumException')
    && !str_contains($ut, 'hemmelig-nokkel') && !str_contains($ut, 'hemmelig-klartekst') && !str_contains($ut, 'for-kort'), $ut);
$lokal = array_replace_recursive($god, ['epost' => ['smtp' => ['kryptering' => 'ingen', 'vert' => 'localhost']]]);
sjekk('drift: SMTP uten kryptering mot localhost uten passord godtas', $drift($lokal, $sjekkDrift) === 'OK', $drift($lokal, $sjekkDrift));
$ut = $drift($god, 'r_feillogg("SMTP: uventet svar: 550 5.1.1 <ola.nordmann@eksempel.kommune.no>: Recipient address rejected (kari@x.no)");');
sjekk('feilloggen får ikke e-postadresser', str_contains($ut, '<[e-post]>') && !str_contains($ut, 'ola.nordmann') && !str_contains($ut, 'kari@'), $ut);
$ut = $drift($god, 'echo r_epost_navn("Klikk her: https://evil.example/x eller www.evil.no og evil.example.com/logg-inn – Oppvekst v2.0");');
sjekk('e-post: lenker og domenenavn fjernes fra navnet på arbeidsområdet', !preg_match('~evil|https?:|www\.~', $ut) && str_contains($ut, 'Oppvekst v2.0'), $ut);

echo "e-postene: navn og bunntekst\n";
$BUNN = 'Navigatøren er et privat initiativ uten tilknytning til Altinn eller Digitaliseringsdirektoratet.';
$eposter = array_values(array_filter(preg_split('/^---- /m', (string) @file_get_contents("$LAGRING/epost.logg")), fn($d) => str_contains($d, 'Emne:')));
$utenBunn = array_filter($eposter, fn($d) => !str_ends_with(rtrim($d), $BUNN));
sjekk('alle ' . count($eposter) . ' e-poster har bunnteksten som siste linje', count($eposter) > 3 && $utenBunn === [], substr((string) reset($utenBunn), -300));
sjekk('e-postene heter «Navigatøren» (emne og hilsen) og nevner aldri «Datanavigator»', $eposter !== []
    && array_filter($eposter, fn($d) => stripos($d, 'datanavigator') !== false || stripos($d, 'navigatoren') !== false) === []
    && array_filter($eposter, fn($d) => !str_contains($d, "Hilsen\nNavigatøren\n") || !preg_match('/^Emne: .*Navigatøren/m', $d)) === []);

echo "ingen e-postadresse i noe svar\n";
$lekk = [];
foreach ($ALLE_SVAR as $s) {
    foreach ($EPOSTER as $e) {
        if (stripos($s, $e) !== false) {
            $lekk[] = $e;
        }
    }
}
sjekk('ingen av ' . count($ALLE_SVAR) . ' svar inneholder en full e-postadresse', $lekk === [], implode(', ', array_unique($lekk)));
$slog = (string) @file_get_contents("$TMP/server.log");
$nokkelTekster = [$HOVED, $HOVED_B, bin2hex(base64_decode($HOVED)), bin2hex(base64_decode($HOVED_B)), $HEMMELIGHET];
$alleFiler = $slog . implode("\n", array_map(fn($f) => (string) file_get_contents($f), array_filter(array_merge(glob("$LAGRING/*"), glob("$LAGRING/.[!.]*"), glob("$LAGRING/*/*")), 'is_file')));
sjekk('hovednøklene og hemmeligheten står verken i serverloggen eller i noen fil i lagringen', array_filter($nokkelTekster, fn($t) => str_contains($alleFiler, $t)) === []);
sjekk('ingen PHP-advarsler eller -feil i serverloggen', !preg_match('/PHP (Warning|Notice|Fatal|Deprecated|Parse)/', $slog), substr((string) preg_replace('/^(?!.*PHP).*$\n?/m', '', $slog), 0, 400));

echo "\n$ok ok, $feil feil\n";
exit($feil === 0 ? 0 : 1);
