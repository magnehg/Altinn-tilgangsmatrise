<?php
/**
 * Tester api/virksomhet.php over HTTP mot et falskt Enhetsregister med oppdiktede virksomheter og personer.
 *   php navigator/verktoy/test-virksomhet.php [port]      (standard 8841; registeret bruker porten over)
 *   … [port] vent    lar serverne stå til prosessen stoppes (brukes av test-virksomhet.js)
 */
declare(strict_types=1);

if (PHP_SAPI === 'cli-server') {
    header('Content-Type: application/json');
    file_put_contents(getenv('REG_LOGG'), ($_SERVER['HTTP_USER_AGENT'] ?? '') . ' ' . $_SERVER['REQUEST_URI'] . "\n", FILE_APPEND);
    $enhet = fn(string $nr, string $navn, string $kode, string $form, string $naring = '84.110', array $mer = []) => ['organisasjonsnummer' => $nr, 'navn' => $navn,
        'organisasjonsform' => ['kode' => $kode, 'beskrivelse' => $form], 'forretningsadresse' => ['poststed' => 'PRØVEVIK'], 'naeringskode1' => ['kode' => $naring, 'beskrivelse' => "Bransje $naring"]] + $mer;
    $person = fn(string $kode, string $for, string $etter, string $fodt, array $mer = []) => array_merge(['type' => ['kode' => $kode, 'beskrivelse' => "Rolle $kode"], 'person' => ['fodselsdato' => $fodt, 'navn' => ['fornavn' => $for, 'etternavn' => $etter], 'erDoed' => false], 'avregistrert' => false], $mer);
    $firma = fn(string $kode, string $nr, string $navn) => ['type' => ['kode' => $kode, 'beskrivelse' => "Rolle $kode"], 'enhet' => ['organisasjonsnummer' => $nr, 'navn' => [$navn], 'erSlettet' => false], 'avregistrert' => false];
    $sett = fn(string $tekst, array ...$folk) => ['tekstforklaring' => $tekst, 'personRolleKombinasjon' => array_map(fn($p) => ['navn' => $p[0], 'fodselsdato' => $p[1]], $folk)];
    $OK = fn(array ...$k) => ['status' => ['rutineStatus' => ['kode' => 'OK']], 'signeringsKombinasjon' => ['kombinasjon' => $k]];
    $enheter = [
        '911111111' => $enhet('911111111', 'PRØVEVIK KOMMUNE', 'KOMM', 'Kommune', '84.110', ['antallAnsatte' => 1200]),
        '922222222' => $enhet('922222222', 'EKSEMPEL HANDEL AS', 'AS', 'Aksjeselskap', '47.110'),
        '933333333' => $enhet('933333333', 'EKSEMPEL REVISJON AS', 'AS', 'Aksjeselskap', '69.201'),
        '944444444' => $enhet('944444444', 'TOM OG BORTE AS', 'AS', 'Aksjeselskap', '47.110', ['konkurs' => true]),
        '955555555' => $enhet('955555555', 'PRØVEVIK HAVN KF', 'KF', 'Kommunalt foretak', '52.220', ['overordnetEnhet' => '911111111']),
        '974761076' => $enhet('974761076', 'SKATTEETATEN', 'ORGL', 'Organisasjonsledd', '84.120'), // tjenesteeier i dataene våre
        '991825827' => $enhet('991825827', 'DIGITALISERINGSDIREKTORATET', 'ORGL', 'Organisasjonsledd', '84.120'),
        '977777777' => $enhet('977777777', 'TREG AS', 'AS', 'Aksjeselskap'),
    ];
    $under = [];
    foreach (range(1, 12) as $i) {
        $nr = (string) (966666600 + $i);
        $under[$nr] = $enhet($nr, "PRØVEVIK KOMMUNE SKOLE $i", 'BEDR', 'Underenhet til næringsdrivende', $i < 9 ? '85.201' : '86.211', ['overordnetEnhet' => '911111111']);
    }
    $under['988888888'] = ['slettedato' => '2026-01-01'] + array_diff_key($under['966666601'], ['overordnetEnhet' => 1]);
    $enheter['955555556'] = ['organisasjonsnummer' => '955555556', 'navn' => 'PRØVEVIK EIENDOM KF'] + $enheter['955555555'];
    $roller = [
        '911111111' => [$person('KONT', 'Kari', 'Prøve', '1970-01-02'), $person('DAGL', 'Ola', 'Eksempel', '1980-03-04'), $firma('REVI', '933333333', 'EKSEMPEL REVISJON AS')],
        '922222222' => [$person('LEDE', 'Kari', 'Prøve', '1970-01-02'), $person('DAGL', 'Kari', 'Prøve', '1970-01-02'), $person('MEDL', 'Ola', 'Eksempel', '1980-03-04'), $person('MEDL', 'Ola', 'Eksempel', '1999-09-09'),
            $person('VARA', 'Per', 'Skisse', '1960-05-06'), $person('MEDL', 'Gammel', 'Rolle', '1950-01-01', ['avregistrert' => true])],
        '944444444' => [['type' => ['kode' => 'BOBE', 'beskrivelse' => 'Bostyrer'], 'bostyrer' => ['navn' => 'Berit <b>Bo</b>'], 'avregistrert' => false]],
    ];
    parse_str($_SERVER['QUERY_STRING'] ?? '', $q);
    $sti = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
    $side = fn(string $felt, array $l) => ['_embedded' => [$felt => array_values($l)], 'page' => ['totalElements' => count($l)]];
    if (preg_match('~^/data\.brreg\.no/fullmakt/enheter/(\d+)/(signatur|prokura)$~', $sti, $m)) {
        $svar = ['922222222signatur' => $OK($sett('Daglig leder alene', ['Kari Prøve', '02.01.1970']), $sett('To styremedlemmer i fellesskap', ['Kari Prøve', '02.01.1970'], ['Ola Eksempel', '04.03.1980'])), '922222222prokura' => $OK(), '911111111signatur' => $OK()][$m[1] . $m[2]] ?? null;
    } elseif (preg_match('~^/data\.brreg\.no/enhetsregisteret/api/enheter/(\d+)/roller$~', $sti, $m)) {
        if ($m[1] === '977777777') {
            http_response_code(500);
            return;
        }
        $svar = ['rollegrupper' => [['roller' => $roller[$m[1]] ?? []]]];
    } elseif (preg_match('~^/data\.brreg\.no/enhetsregisteret/api/(enheter|underenheter)(?:/(\d+))?$~', $sti, $m)) {
        $alle = $m[1] === 'enheter' ? $enheter : $under;
        $svar = isset($m[2]) ? $alle[$m[2]] ?? null : $side($m[1], isset($q['overordnetEnhet']) ? array_filter($alle, fn($e) => ($e['overordnetEnhet'] ?? '') === $q['overordnetEnhet'])
            : array_slice(array_filter($alle, fn($e) => str_contains(mb_strtolower($e['navn']), mb_strtolower($q['navn'] ?? '')) && (!isset($q['organisasjonsform']) || $e['organisasjonsform']['kode'] === $q['organisasjonsform'])), 0, 5));
        if (!isset($m[2]) && ($q['navn'] ?? '') === 'nede') {
            http_response_code(503);
            return;
        }
    } else {
        $svar = null;
    }
    http_response_code($svar === null ? 404 : 200);
    echo json_encode($svar);
    return;
}

require __DIR__ . '/bygg-data-lib.php';
$PORT = (int) ($argv[1] ?? 8841);
$NAV = dirname(__DIR__);
$TMP = sys_get_temp_dir() . '/datanavigator-test-virksomhet-' . bin2hex(random_bytes(4));
mkdir($TMP, 0700, true);
file_put_contents("$TMP/konfig.php", '<?php return ' . var_export(['lagring' => "$TMP/lagring", 'hemmelighet' => bin2hex(random_bytes(32)), 'epost' => ['metode' => 'logg'], 'skribenter' => ['drift@eksempel.no' => 'Drift']], true) . ';');
$prosesser = [];
foreach ([[$PORT, ['-t', $NAV, "$NAV/router.php"]], [$PORT + 1, [__FILE__]]] as [$p, $arg]) {
    $ut = ['file', "$TMP/server.log", 'a'];
    $prosesser[] = proc_open([PHP_BINARY, '-d', 'memory_limit=512M', '-S', "127.0.0.1:$p", ...$arg], [['file', '/dev/null', 'r'], $ut, $ut], $ror, null,
        ['DATANAVIGATOR_KONFIG' => "$TMP/konfig.php", 'REG_LOGG' => "$TMP/kall.log", 'PHP_CLI_SERVER_WORKERS' => '4', \Navigatoren\Bygg\TEST_ALTINN_MILJO => 'http://127.0.0.1:' . ($PORT + 1)] + getenv());
    for ($i = 0; $i < 50 && @fsockopen('127.0.0.1', $p) === false; $i++) {
        usleep(100000);
    }
}
register_shutdown_function(function () use ($prosesser, $TMP) {
    array_map(proc_terminate(...), $prosesser);
    exec('rm -rf ' . escapeshellarg($TMP));
});
if (($argv[2] ?? '') === 'vent') {
    echo "klar\n";
    // Slutter når den som startet oss lukker inndata.
    stream_get_contents(STDIN);
    exit;
}

$ok = $feil = 0;
function sjekk(string $navn, bool $b, mixed $info = ''): void
{
    global $ok, $feil;
    $b ? $ok++ : $feil++;
    echo $b ? "  ok   $navn\n" : "  FEIL $navn – " . (is_string($info) ? $info : json_encode($info, JSON_UNESCAPED_UNICODE)) . "\n";
}
/** @return array{0:int,1:array,2:string,3:string} status, JSON, hodene, råteksten */
function hent(string $sti): array
{
    global $PORT;
    $tekst = (string) file_get_contents("http://127.0.0.1:$PORT/api/virksomhet$sti", false, stream_context_create(['http' => ['ignore_errors' => true, 'timeout' => 30]]));
    return [(int) explode(' ', $http_response_header[0])[1], json_decode($tekst, true) ?? [], implode("\n", $http_response_header), $tekst];
}
$finn = static fn(array $l, string $felt, mixed $v): array => array_values(array_filter($l, static fn($x) => ($x[$felt] ?? null) === $v));

[$s, $d, $hoder] = hent('?q=' . rawurlencode('prøvevik'));
sjekk('søk på navn: enheter og underenheter, og navnene er ikke med store bokstaver', $s === 200 && count($d['treff']) === 8 && $d['treff'][0]['navn'] === 'Prøvevik kommune' && $d['treff'][7]['underenhet'] === true, $d);
sjekk('svarene lagres ikke', str_contains(strtolower($hoder), 'cache-control: no-store'), $hoder);
sjekk('søk på nummer, også med mellomrom', hent('?q=' . rawurlencode('911 111 111'))[1]['treff'][0]['nr'] === '911111111' && hent('?q=966666601')[1]['treff'][0]['underenhet'] === true);
$form = static fn(string $f): array => hent('?q=' . rawurlencode('prøvevik') . '&form=' . rawurlencode($f))[1]['treff'];
sjekk('søk etter organisasjonsform: bare kommuner, bare underenheter, og en ukjent kode gir alle', array_column($form('KOMM'), 'nr') === ['911111111'] && array_unique(array_column($form('UNDER'), 'underenhet')) === [true] && count($form('XX')) === 8 && count($form('x&y=1')) === 8, [$form('KOMM'), $form('UNDER')]);
$kall = count(file("$TMP/kall.log"));
sjekk('et ufullstendig nummer og én bokstav spør ikke registeret', hent('?q=9111')[1]['treff'] === [] && hent('?q=a')[1]['treff'] === [] && count(file("$TMP/kall.log")) === $kall);
sjekk('registeret svarer ikke: 503 med forklaring', ($x = hent('?q=nede'))[0] === 503 && str_starts_with($x[1]['feil'] ?? '', 'Enhetsregisteret svarer ikke'), $x[3]);
sjekk('ukjent nummer: 404, og feil antall sifre: 400', hent('/999999999')[0] === 404 && hent('/12345')[0] === 400);
sjekk('rollene kan ikke hentes: 503, ikke en side uten roller', hent('/977777777')[0] === 503);

[$s, $d, , $raa] = hent('/922222222');
$kari = $finn($d['hvem'], 'navn', 'Kari Prøve');
$ola = $finn($d['hvem'], 'navn', 'Ola Eksempel');
sjekk('én person med to roller står én gang, og to med samme navn står hver for seg', $s === 200 && count($kari) === 1 && $kari[0]['roller'] === ['styreleder', 'daglig-leder'] && count($ola) === 2, $d['hvem'] ?? $raa);
sjekk('signatur: alene, sammen med andre, og den med samme navn er ikke med', $kari[0]['signerer'] === 'alene' && array_column($ola, 'signerer') === ['sammen', null], $d['hvem']);
sjekk('signaturreglene med navn, og ingen prokura', array_column($d['signatur'], 'tekst') === ['Daglig leder alene', 'To styremedlemmer i fellesskap'] && $d['signatur'][1]['hvem'] === [['Kari Prøve', 'Ola Eksempel']] && $d['prokura'] === null, [$d['signatur'], $d['prokura']]);
sjekk('den som har gått av, er ikke med', !str_contains($raa, 'Gammel Rolle'));
sjekk('fødselsdatoer sendes aldri ut', !preg_match('/19\d\d-\d\d-\d\d|\d\d\.\d\d\.19\d\d|fodsel/', $raa));
$dl = $d['tilgang']['roller']['daglig-leder'];
sjekk('tilgangen kommer fra våre data: pakker og tjenester for daglig leder, ingen for varamedlem', count($dl['pakker']) > 50 && count($dl['direkte']) > 50 && ($d['tilgang']['roller']['varamedlem']['pakker'] ?? null) === [], [count($dl['pakker']), count($dl['direkte'])]);
$rolle = json_decode((string) file_get_contents("http://127.0.0.1:$PORT/api/rolle/daglig-leder"), true);
sjekk('samme pakker som på siden for rollen', count($dl['pakker']) === count($rolle['pakker'] ?? []), [count($dl['pakker']), count($rolle['pakker'] ?? [])]);
$brukt = array_unique(array_merge(...array_column($d['tilgang']['pakker'], 'tjenester'), ...array_column($d['tilgang']['roller'], 'direkte')));
sjekk('alle tjenestene har tittel, og ingen fra Testdepartementet', !array_diff($brukt, array_keys($d['tilgang']['tjenester'])) && !in_array('Testdepartementet', array_column($d['tilgang']['tjenester'], 1), true));

[, $k] = hent('/911111111');
sjekk('kommunen: kontaktpersonen får rollen for kommuner', $finn($k['hvem'], 'navn', 'Kari Prøve')[0]['roller'] === ['kontaktperson-kommune'], $k['hvem']);
sjekk('revisor er en virksomhet med nummer', $finn($k['hvem'], 'navn', 'Eksempel Revisjon AS')[0]['nr'] === '933333333');
sjekk('underenheter med område, og foretaket for seg', $k['antallUnder'] === 12 && count($k['under']) === 12 && count(array_unique(array_column($k['under'], 'omrade'))) === 2 && array_column($k['barn'], 'navn') === ['Prøvevik Havn KF', 'Prøvevik Eiendom KF'], [$k['barn'], $k['under'][0]]);
sjekk('tom signatur: registeret oppgir den ikke', $k['signatur'] === null);
$eier = hent('/974761076')[1]['eier'];
$paaSiden = json_decode((string) file_get_contents("http://127.0.0.1:$PORT/api/eier/skatteetaten"), true)['antall']['tjenester'];
sjekk('tjenesteeier: virksomheten er koblet til eieren med det samme nummeret, og andre er ikke eiere', $eier === [['id' => 'skatteetaten', 'navn' => 'Skatteetaten', 'tjenester' => $paaSiden]] && $k['eier'] === [], $eier);
sjekk('tjenesteeier: Testdepartementet vises ikke for Digdir', array_column(hent('/991825827')[1]['eier'], 'id') === ['digitaliseringsdirektoratet']);

[, $u] = hent('/966666601');
sjekk('underenhet: svaret gjelder enheten over, med underenheten som valgt', $u['nr'] === '911111111' && $u['valgt']['nr'] === '966666601' && $u['roller'] === $k['roller'], $u['valgt'] ?? $u);
sjekk('slettet underenhet: si at den er slettet', ($x = hent('/988888888'))[0] === 404 && str_contains($x[1]['feil'], 'er slettet'), $x[3]);
sjekk('foretaket peker på kommunen', hent('/955555555')[1]['over']['nr'] === '911111111');
[, $b] = hent('/944444444');
sjekk('konkurs: bostyrer er med', $b['konkurs'] === true && $b['hvem'][0]['roller'] === ['bostyrer'], $b['hvem']);
sjekk('avsenderen er den samme som på kontaktsiden', !array_filter(file("$TMP/kall.log"), static fn($l) => !str_starts_with($l, \Navigatoren\Bygg\USER_AGENT . ' ')));
sjekk('siden: ett nummer er ikke for søkemotorer, og noe annet finnes ikke', str_contains((string) file_get_contents("http://127.0.0.1:$PORT/virksomhet/911111111"), 'noindex') && !str_contains((string) file_get_contents("http://127.0.0.1:$PORT/virksomhet"), 'noindex')
    && str_contains(get_headers("http://127.0.0.1:$PORT/virksomhet/abc")[0], '404'));
for ($i = 0, $s = 200; $i < 420 && $s !== 429; $i++) {
    [$s, $d] = hent('?q=9111');
}
sjekk('mange oppslag fra samme adresse stoppes', $s === 429 && $i > 350, [$s, $i]);

echo "\n$ok ok, $feil feil\n";
exit($feil ? 1 : 0);
