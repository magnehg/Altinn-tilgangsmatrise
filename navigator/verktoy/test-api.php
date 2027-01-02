<?php
/**
 * Tester tilganger.no-API-et over HTTP.
 * Start først utviklingsserveren fra repoet:
 *   php -S 127.0.0.1:8765 -t navigator navigator/router.php
 * og kjør så:
 *   php navigator/verktoy/test-api.php [basis-URL]      (standard http://127.0.0.1:8765)
 * Utfasede roller og tjenester (data/fjernede.json) er tatt ut av dataene: ingen svar har dem eller spor av dem, og søk på titlene
 * deres gir ingen treff. Gamle parametre fra eldre lenker (versjon=, a2=, sektor=) ignoreres.
 * Dekker også navn («tilganger.no»), logoen, favicon, slagord og bunntekst i index.html og tekstfilene, og /api/kart (Datakart): form, ett kart uten spor av utfasede valg, ETag/304 og 400.
 * Avslutter med kode 0 når alt er grønt, ellers 1.
 */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

require_once __DIR__ . '/statuser.php';

$BASIS = rtrim($argv[1] ?? 'http://127.0.0.1:8765', '/');
$ok = 0;
$feil = 0;

function hent(string $metode, string $sti, array $hoder = []): array
{
    global $BASIS;
    $ctx = stream_context_create(['http' => [
        'method' => $metode, 'ignore_errors' => true, 'timeout' => 30,
        'header' => implode("\r\n", $hoder),
    ]]);
    $kropp = @file_get_contents($BASIS . $sti, false, $ctx);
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
    $json = is_string($kropp) && $kropp !== '' ? json_decode($kropp, true) : null;
    return ['status' => $status, 'hoder' => $h, 'kropp' => $kropp, 'json' => $json];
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

define('DATANAVIGATOR_API', true);
require_once __DIR__ . '/../api/oppdater.php';
require_once __DIR__ . '/bygg-data-lib.php';
echo "Endringsloggen (uten server)\n";
$grunn = static fn(array $tj, array $til, array $pakketj, array $d): array => ['meta' => ['hentet' => '2026-12-27T08:00:00+00:00'], 'tjenester' => $tj, 'tilganger' => $til,
    'pakker' => [['id' => 'p1', 'navn' => 'Lønn', 'beskrivelse' => '', 'tjenester' => $pakketj, 'roller' => []]], 'eiere' => [['id' => 'e', 'navn' => 'Etaten']], 'omrader' => [],
    'roller' => [['id' => 'dagl', 'navn' => 'Daglig leder', 'beskrivelse' => '', 'pakker' => ['p1']], ['id' => 'x', 'navn' => 'Teknisk', 'skjult' => true, 'pakker' => []]], 'tjenester-detaljer' => $d];
$tj1 = static fn(string $t, bool $enkelt = false): array => ['tittel' => $t, 'beskrivelse' => '', 'eier' => 'Etaten', 'enkeltvis' => $enkelt, 'synlig' => true];
$st = static fn(string $s): array => ['felt' => ['status' => $s]];
$for = $grunn(['a' => $tj1('A'), 'b' => $tj1('B'), 'c' => $tj1('C')], ['a' => ['rolle:dagl' => ['read'], 'rolle:x' => ['read']]], ['a'], ['a' => $st('UnderDevelopment'), 'b' => $st('Completed')]);
$forste = Navigatoren\Bygg\endringslogg($for, []);
sjekk('første bygg melder ingenting som nytt, men lagrer statusene', $forste['logg'] === [] && $forste['status'] === ['a' => 'UnderDevelopment', 'b' => 'Completed'], json_encode($forste));
$for['endringer'] = $forste;
sjekk('samme data to ganger gir ingen linjer', Navigatoren\Bygg\endringslogg($for, $for)['logg'] === []);
$etter = $grunn(['a' => $tj1('A', true), 'b' => $tj1('Bedre B'), 'd' => $tj1('D')], ['a' => ['rolle:dagl' => ['read', 'write']], 'b' => ['rolle:dagl' => ['read'], 'pakke:p1' => ['read']]], ['a', 'b', 'd'], ['a' => $st('Completed'), 'b' => $st('Completed'), 'd' => $st('UnderDevelopment')]);
$el = Navigatoren\Bygg\endringslogg($etter, $for)['logg'];
$linjer = array_map(static fn($x) => $x['kat'] . '|' . ($x['id'] ?? '-') . '|' . $x['navn'] . '|' . $x['tekst'], $el);
sjekk('hver kategori får sin linje; tekniske roller logges ikke, og en ny tjeneste gir ikke linje på pakken', $linjer === ['status|a|A|Ny status: Fullført', 'enkelt|a|A|Kan nå gis som enkelttilgang',
    'tilgang|a|A|Endrede handlinger for Daglig leder', 'tilgang|b|Bedre B|Gis nå av Daglig leder', 'ny|d|D|Under utvikling', 'borte|c|C|', 'pakker|p1|Lønn|Lagt til: Bedre B',
    'tekst|b|Bedre B|Nytt navn, het før «B»'], implode("\n", $linjer));
sjekk('linjene sier hvilke objekter de nevner', array_column($el, 'ref') === [[], [], [['rolle', 'dagl', 'Daglig leder', '']], [['rolle', 'dagl', 'Daglig leder', '+']], [], [], [['tjeneste', 'b', 'Bedre B', '+']], []],
    json_encode(array_column($el, 'ref')));
[$tk, $rf] = Navigatoren\Bygg\endringstekst(['Lagt til:' => array_map(static fn($i) => ['pakke', "p$i", "P$i"], range(1, 8)), 'Tatt ut:' => [['pakke', 'x', 'X']]]);
sjekk('objektene som ikke får plass i teksten, står sist', $tk === 'Lagt til: P1, P2, P3, P4, P5 og 3 til. Tatt ut: X' && array_column($rf, 1) === ['p1', 'p2', 'p3', 'p4', 'p5', 'x', 'p6', 'p7', 'p8'], $tk . json_encode($rf));
sjekk('endrede handlinger har det som gjaldt før, og det som gjelder nå', ($el[2]['endr'] ?? null) === [['Daglig leder', 'Les', 'Les, Skriv']], json_encode($el[2]));
$etter['endringer'] = ['status' => [], 'logg' => array_fill(0, 1500, $el[0])];
sjekk('loggen beholder alle linjene', count(Navigatoren\Bygg\endringslogg($for, $etter)['logg']) > 1500);
$feilaktig = ['id' => 'app_din_innsending', 'tid' => '2027-01-02T00:01:02+00:00'];
$andre = [['tid' => '2027-01-03T00:00:00+00:00'] + $feilaktig, ['id' => 'en-annen'] + $feilaktig];
sjekk('den misvisende linjen tas ut av loggen, andre linjer blir stående', Navigatoren\Bygg\endringslogg($for, ['endringer' => ['logg' => [$feilaktig, ...$andre]] + $forste] + $for)['logg'] === $andre);
// Alle feltene på tjenesten, og hele beskrivelsen
$felt = static fn(string $k, string $navn, string $v): array => ['felt' => $k, 'etikett' => $navn, 'type' => 'tekst', 'verdi' => $v];
$post = static fn(array $f): array => ['kilde' => 'x', 'felt' => array_column($f, 'verdi', 'felt'), 'detaljer' => $f];
$gfil = tempnam(sys_get_temp_dir(), 'felt');
file_put_contents($gfil, json_encode($gd = ['a' => $post([$felt('description', 'Beskrivelse', 'Gammel, {"kilde": tekst'), $felt('homepage', 'Nettside', 'x.no'), $felt('versionId', 'Versjons-id', '1'), $felt('contactPoints', 'Kontaktpunkter', 'kari@x.no')]),
    'b' => $post([$felt('homepage', 'Nettside', 'y.no')])], JSON_UNESCAPED_UNICODE));
sjekk('feltendringer: samme detaljer gir ingen endringer', Navigatoren\Bygg\feltendringer($gd, $gfil) === []);
$fe = Navigatoren\Bygg\feltendringer(['a' => $post([$felt('description', 'Beskrivelse', 'Ny'), $felt('versionId', 'Versjons-id', '2'), $felt('contactPoints', 'Kontaktpunkter', 'ola@x.no')]), 'b' => $gd['b']], $gfil);
unlink($gfil);
sjekk('feltendringer: før og nå, uten interne numre og uten hvem kontaktpersonen var', $fe === ['a' => [['description', 'Beskrivelse', 'Gammel, {"kilde": tekst', 'Ny'], ['contactPoints', 'Kontaktpunkter'], ['homepage', 'Nettside', 'x.no', '']]], json_encode($fe));
$el = Navigatoren\Bygg\endringslogg($for, $for, $fe)['logg'];
sjekk('tjenesten får én linje for alle feltene', count($el) === 1 && $el[0]['tekst'] === 'Ny beskrivelse. Endret: Kontaktpunkter, Nettside' && $el[0]['endr'][0] === ['Beskrivelse', 'Gammel, {"kilde": tekst', 'Ny'] && $el[0]['endr'][1] === ['Kontaktpunkter'], json_encode($el));

echo "Tidsplanen for datahentingen og policyfilen (uten server)\n";
$oslo = static fn(string $t): int => (new DateTimeImmutable($t, new DateTimeZone('Europe/Oslo')))->getTimestamp();
$plan = ['minsteAvstand' => null, 'ventEtterFeil' => 1800];
foreach ([['01:10', '02:00'], ['02:01', '04:00'], ['04:12', '06:00'], ['06:00', '07:00'], ['23:59', '24:00'], ['03:30', '04:00']] as [$fra, $til]) {
    foreach (['2026-12-26', '2026-07-01'] as $dag) {
        sjekk("tidsplanen $dag: etter $fra kommer $til", oppd_neste(['sisteVellykkede' => $oslo("$dag $fra")], $plan)
            === ($til === '24:00' ? $oslo("$dag 00:00 +1 day") : $oslo("$dag $til")));
    }
}
foreach ([['2026-12-26 02:00', 'endring'], ['2026-12-26 04:00', 'full'], ['2026-12-26 09:00', 'full']] as [$na, $type]) {
    sjekk("siste fulle henting 25.12. kl. 04.10, nå $na: $type", oppd_type(['sisteFulle' => $oslo('2026-12-25 04:10')], $plan, $oslo($na)) === $type);
}
sjekk('etter dagens fulle henting er resten av døgnet endringssjekker', oppd_type(['sisteFulle' => $oslo('2026-12-26 04:10')], $plan, $oslo('2026-12-27 02:59')) === 'endring');
foreach (['2026-12-26', '2026-07-01'] as $dag) {
    $ro = array_values(array_filter(range(6, 23), static fn($t) => oppd_type(['sisteFulle' => $oslo("$dag 04:10")], $plan, $oslo("$dag $t:01")) === 'roller'));
    sjekk("rollesjekk $dag kl. 07, 09, 11, 13, 15 og 17, norsk tid", $ro === [7, 9, 11, 13, 15, 17], json_encode($ro));
}
sjekk('etter en rollesjekk som feilet: endringssjekk', oppd_type(['lyktes' => false, 'sisteType' => 'roller', 'sisteFulle' => $oslo('2026-12-26 04:10')], $plan, $oslo('2026-12-26 07:40')) === 'endring');
$av = static fn(array $pk, array $regler): array => Navigatoren\Bygg\svaravtrykk(['areas' => [], 'packages' => [['id' => 'p', 'res' => $pk]], 'roles' => [['id' => 'r', 'pk' => ['x']]]], $regler, [['identifier' => 'a']]);
sjekk('treff: rekkefølgen teller ikke, men endret, nytt og borte gjør det, og uten forrige kjøring er det ingen tall',
    Navigatoren\Bygg\treff($av(['a', 'b'], ['a' => ['x' => ['read', 'write']]]), $av(['b', 'a'], ['a' => ['x' => ['write', 'read']]])) === ['lister' => 0, 'pakker' => 0, 'roller' => 0, 'ikoner' => 0, 'regler' => 0]
    && Navigatoren\Bygg\treff($av(['a'], ['ny' => [], 'c' => ['x' => ['read']]]), $av(['b', 'a'], ['borte' => [], 'c' => []])) === ['lister' => 0, 'pakker' => 1, 'roller' => 0, 'ikoner' => 0, 'regler' => 3]
    && Navigatoren\Bygg\treff($av([], []), null) === null);
sjekk('uten tidligere kjøring: full henting med en gang', oppd_type([], $plan, time()) === 'full' && oppd_neste([], $plan) === 0);
$feilet = ['lyktes' => false, 'sisteType' => 'full', 'sisteFulle' => $oslo('2026-12-25 04:10')];
sjekk('etter en full henting som feilet: endringssjekk, og så full igjen', oppd_type($feilet, $plan, $oslo('2026-12-26 04:40')) === 'endring'
    && oppd_type(['lyktes' => true, 'sisteType' => 'endring'] + $feilet, $plan, $oslo('2026-12-26 06:00')) === 'full'
    && oppd_type(['lyktes' => false, 'sisteType' => 'endring'] + $feilet, $plan, $oslo('2026-12-26 06:00')) === 'full');
sjekk('… men full når ingen full henting har lyktes (ny installasjon), og når statusen ikke har typen (eldre utgave)',
    oppd_type(['lyktes' => false, 'sisteType' => 'full'], $plan, $oslo('2026-12-26 04:40')) === 'full'
    && oppd_type(['lyktes' => false, 'sisteFulle' => $oslo('2026-12-25 04:10')], $plan, $oslo('2026-12-26 04:40')) === 'full');
sjekk('minsteAvstand i konfig gjelder foran planen', oppd_neste(['sisteVellykkede' => 1000], ['minsteAvstand' => 50] + $plan) === 1050
    && oppd_type(['sisteFulle' => time()], ['minsteAvstand' => 50] + $plan, time()) === 'full');
$m = static fn(string $kat, string $id, string $v): string => "<a:Match><a:AttributeValue>$v</a:AttributeValue><a:AttributeDesignator AttributeId=\"$id\" Category=\"$kat\"/></a:Match>";
$rolle = static fn(string $v): string => $m('urn:x:access-subject', 'urn:altinn:rolecode', $v);
$gjor = static fn(string $v): string => $m('urn:x:action', 'action-id', $v);
$en = static fn(string ...$x): string => '<a:AnyOf>' . implode('', array_map(static fn($y) => "<a:AllOf>$y</a:AllOf>", $x)) . '</a:AnyOf>';
$pol = static fn(string $r): string => '<a:Policy xmlns:a="urn:oasis:names:tc:xacml:3.0:core:schema:wd-17"><a:Target/>' . $r . '</a:Policy>';
$les = static fn(string $x): ?array => ($l = Navigatoren\Bygg\regler_fra_xacml($x)) === null ? null : Navigatoren\Bygg\regler_fra_policy($l);
sjekk('policyfil: flere roller og handlinger', $les($pol('<a:Rule Effect="Permit"><a:Target>' . $en($rolle('DAGL'), $rolle('LEDE')) . $en($gjor('read'), $gjor('write'))
    . '</a:Target></a:Rule>')) === ['rolecode:DAGL' => ['read', 'write'], 'rolecode:LEDE' => ['read', 'write']]);
sjekk('policyfil: med flere grupper roller gjelder den siste, som i policy/rules', $les($pol('<a:Rule Effect="Permit"><a:Target>' . $en($rolle('LEDE')) . $en($rolle('DAGL'))
    . $en($gjor('read')) . '</a:Target></a:Rule>')) === ['rolecode:DAGL' => ['read']]);
sjekk('policyfil: Deny og regler uten mottaker gir ingen tilgang', $les($pol('<a:Rule Effect="Deny"><a:Target>' . $en($rolle('LEDE')) . $en($gjor('read'))
    . '</a:Target></a:Rule><a:Rule Effect="Permit"/><a:Rule Effect="Permit"><a:Target>' . $en($gjor('read')) . '</a:Target></a:Rule>')) === []);
sjekk('policyfil: ugyldig XML og andre dokumenter gir null', $les('tull') === null && $les('') === null && $les('<html/>') === null);

$plikt = static fn(string $hale, string $n): string => '<a:ObligationExpression><a:AttributeAssignmentExpression Category="urn:altinn:minimum-authenticationlevel'
    . $hale . '"><a:AttributeValue>' . $n . '</a:AttributeValue></a:AttributeAssignmentExpression></a:ObligationExpression>';
$niva = static fn(string $x): ?array => Navigatoren\Bygg\policy_fra_xacml($pol('<a:ObligationExpressions>' . $x . '</a:ObligationExpressions>'));
sjekk('policyfil: sikkerhetsnivå for brukere, tjenesteeieren og systembrukere', $niva($plikt('', '4') . $plikt('-org', ' 3 ') . $plikt('-systemuser', '3'))
    === ['niva:bruker' => ['4'], 'niva:eier' => ['3'], 'niva:system' => ['3']]);
sjekk('policyfil: uten krav, med ukjent krav eller ugyldig nivå blir ikke nivået oppgitt', Navigatoren\Bygg\policy_fra_xacml($pol('')) === []
    && $niva($plikt('-ny', '3') . $plikt('', '5') . $plikt('-org', '')) === [] && Navigatoren\Bygg\policy_fra_xacml('tull') === null);

echo "Hentingen mot en falsk Altinn-tjener\n";
$svar = sys_get_temp_dir() . '/navigator-test-api-' . bin2hex(random_bytes(4));
mkdir($svar, 0700);
$s = stream_socket_server('tcp://127.0.0.1:0'); // en ledig port
$falsk = stream_socket_get_name($s, false);
fclose($s);
putenv(Navigatoren\Bygg\TEST_ALTINN_MILJO . "=http://$falsk");
$tjener = proc_open([PHP_BINARY, '-S', $falsk, __DIR__ . '/test-falsk-altinn.php'], [['file', '/dev/null', 'r'], ['file', '/dev/null', 'w'], ['file', '/dev/null', 'w']],
    $ror, null, ['FALSK_ALTINN_SVAR' => $svar] + getenv());
register_shutdown_function(static function () use ($tjener, $svar): void {
    proc_terminate($tjener);
    array_map('unlink', glob("$svar/*"));
    rmdir($svar);
});
for ($i = 0; $i < 50 && !($h = @fsockopen('tcp://' . $falsk)); $i++) {
    usleep(100000);
}
$stille = ['logg' => static fn(string $t) => null, 'logg_feil' => static fn(string $t) => null];
require_once __DIR__ . '/test-falsk-policy.php';
$enkelRegel = ['rolecode:DAGL' => ['read']];
foreach (['a', 'b', 'c'] as $id) {
    file_put_contents("$svar/" . sha1(substr(Navigatoren\Bygg\regel_url($id), strlen('https:/'))),
        falsk_policy($enkelRegel + ['niva:bruker' => ['4']]));
    file_put_contents("$svar/" . sha1(substr(Navigatoren\Bygg\regel_url($id), strlen('https:/')) . '/rules'), falske_regler($enkelRegel));
}
$regler = static function (string $id, array $styring) use ($svar, $stille, &$harde): mixed {
    file_put_contents("$svar/styring.json", json_encode($styring));
    file_put_contents("$svar/kall.logg", '');
    $url = Navigatoren\Bygg\regel_url($id);
    return Navigatoren\Bygg\hent_mange([['url' => $url, 'reserve' => $url . '/rules', 'type' => 'policy', 'forsok' => 2, 'tidsavbrudd' => 5]], $stille, 1, null, $harde)[0];
};
sjekk('policyfilen gir reglene og sikkerhetsnivået i ett kall', $regler('a', []) === $enkelRegel + ['niva:bruker' => ['4']] && $harde === []
    && substr_count((string) file_get_contents("$svar/kall.logg"), "\n") === 1);
sjekk('policyfilen svarer 500 én gang: den prøves på nytt, så nivået ikke går tapt', $regler('a', ['feil' => ['/a/policy' => 1]]) === $enkelRegel + ['niva:bruker' => ['4']]
    && $harde === [] && substr_count((string) file_get_contents("$svar/kall.logg"), "\n") === 2);
sjekk('policyfilen svarer alltid 500: policy/rules gir reglene, uten nivå', $regler('a', ['regelfeil' => ['a']]) === $enkelRegel && $harde === []
    && substr_count((string) file_get_contents("$svar/kall.logg"), "\n") === 3, json_encode($harde));
unlink("$svar/feilteller.json");
sjekk('verken policyfilen eller policy/rules svarer: kallet teller som feil', $regler('a', ['feil' => ['/a/policy' => 9]]) === null && count($harde) === 1, json_encode($harde));
file_put_contents("$svar/" . sha1(substr(Navigatoren\Bygg\regel_url('ulest'), strlen('https:/'))), '<html/>');
sjekk('en policyfil som ikke kan leses og mangler i policy/rules, teller som feil og gir ikke tomme regler', $regler('ulest', []) === null && count($harde) === 1, json_encode($harde));
sjekk('404 godtas som tomt', $regler('finnes-ikke', []) === null && $harde === []);
sjekk('403 prøves på nytt og teller som feil', $regler('a', ['avvis' => '/policy']) === null && count($harde) === 1 && str_contains($harde[0][1], '403')
    && substr_count((string) file_get_contents("$svar/kall.logg"), "\n") === 2, json_encode($harde));
$reg = [['identifier' => 'a'], ['identifier' => 'b'], ['identifier' => 'c'], ['identifier' => 'd']];
Navigatoren\Bygg\lagre_regellager("$svar/lager.json", ['fetched' => gmdate('c'), 'resources' => ['a' => 1, 'b' => 1, 'c' => 1, 'd' => 1],
    'packages' => [['urn' => 'p1'], ['urn' => 'p2']], 'roles' => [['id' => 'r', 'pk' => ['p1']]], 'areas' => [['iconUrl' => 'https://i', 'icon' => 'data:x']]],
    ['a' => ['x' => ['read']], 'b' => [], 'c' => []], $reg, ['P1' => [['id' => 'a']], 'P2' => []]);
$reg[2]['title'] = 'Ny';
file_put_contents("$svar/styring.json", '{"endret": ["b"], "endretPakke": ["p2"]}');
$lager = Navigatoren\Bygg\endringer_siden("$svar/lager.json", $stille);
sjekk('endringssjekk: bare tjenestene som verken står i endringslisten eller har ny post i registeret, gjenbrukes (null = ingen policy)',
    Navigatoren\Bygg\uendrede_regler($lager, ['a', 'b', 'c', 'd', 'ny'], $reg, $stille) === ['a' => ['x' => ['read']], 'd' => null]);
$pakke = static fn(string $n): array => [[], [], ['id' => strtoupper($n), 'urn' => $n]];
sjekk('endringssjekk: pakker i endringslisten hentes, resten gjenbrukes',
    Navigatoren\Bygg\uendrede_lister($lager, [$pakke('p1'), $pakke('p2')], [['id' => 'r'], ['id' => 'ny']], ['https://i', 'https://ny'])
    === ['pakker' => ['[{"id":"a"}]'], 'roller' => ['[{"urn":"p1"}]'], 'ikoner' => ['data:x']]);
sjekk('endringssjekk: en ny pakke gjør at alle rollene hentes',
    Navigatoren\Bygg\uendrede_lister($lager, [$pakke('p1'), $pakke('p2'), $pakke('p3')], [['id' => 'r']], [])['roller'] === []);

/** Logoen (fire klosser i en rombe): alle delene, og ingen klasser fra tidligere logoer. */
function har_logo(string $html): bool
{
    foreach (['vei', 'oransje', 'hvit', 'gronn'] as $del) {
        if (!str_contains($html, 'class="merke-' . $del . '"')) {
            return false;
        }
    }
    return !preg_match('/merke-(rute|fjell|sjo|skive|nord|sor|strek|ramme|nav|ring|nal|blad|hale)\b(?!n)/', $html);
}

function sammenlign_norsk_test(string $a, string $b): int
{
    $m = ['æ' => '{', 'ø' => '|', 'å' => '}', 'Æ' => '{', 'Ø' => '|', 'Å' => '}'];
    return strcmp(strtr(mb_strtolower($a), $m), strtr(mb_strtolower($b), $m));
}

function har_nokler(?array $a, array $nokler): bool
{
    if (!is_array($a)) {
        return false;
    }
    foreach ($nokler as $k) {
        if (!array_key_exists($k, $a)) {
            return false;
        }
    }
    return true;
}

$r = hent('GET', '/api/meta');
if ($r['status'] === 0) {
    fwrite(STDERR, "Får ikke kontakt med $BASIS. Kjører serveren?\n");
    exit(1);
}

echo "meta\n";
sjekk('status 200', $r['status'] === 200, (string) $r['status']);
sjekk('Content-Type JSON utf-8', ($r['hoder']['content-type'] ?? '') === 'application/json; charset=utf-8', $r['hoder']['content-type'] ?? '');
sjekk('Cache-Control', ($r['hoder']['cache-control'] ?? '') === 'public, max-age=300');
sjekk('ETag finnes', isset($r['hoder']['etag']));
$m = $r['json'];
sjekk('form', har_nokler($m, ['hentet', 'generert', 'kilder', 'antall', 'handlinger', 'temaer']));
// «Roller» teller bare ekte roller: 39 personroller i Enhetsregisteret, Privatperson og Konkursbo administrator (41). Alle
// 129 «rollene» i roller.json står fordelt på gruppe i rollegrupper (tidligere telte roller alle 129).
sjekk('46 områder, 223 pakker, 1 986 tjenester, 41 roller, 82 tjenesteeiere, 7 338 tilganger', ($m['antall']['omrader'] ?? 0) === 46 && ($m['antall']['pakker'] ?? 0) === 223
    && ($m['antall']['tjenester'] ?? 0) === 1986 && ($m['antall']['roller'] ?? 0) === 41 && ($m['antall']['eiere'] ?? 0) === 82
    && ($m['antall']['tilganger'] ?? 0) === 7338, json_encode($m['antall'] ?? null));
sjekk('rollegrupper: alle 129 «roller» fordelt (39 ER, 22 ER-relasjoner, 45 vergemål, 5 tekniske, 2 pakkekoder …)', ($m['rollegrupper'] ?? null) === ['er' => 39,
    'folkeregisteret' => 1, 'konkursbo' => 1, 'vergemal' => 45, 'brukertype' => 1, 'dodsbo' => 4, 'er-relasjon' => 22, 'teknisk' => 5, 'intern-kode' => 3,
    'ukjent' => 6, 'pakkekode' => 2] && array_sum($m['rollegrupper']) === 129, json_encode($m['rollegrupper'] ?? null));
sjekk('kjente mangler: pakke-id-er brukt som rollekode', ($m['kjenteMangler']['pakkeIderSomRollekode'] ?? null) === ['rapportering-statistikk', 'regnskap-okonomi-rapport'],
    json_encode($m['kjenteMangler']['pakkeIderSomRollekode'] ?? null));
sjekk('meta har bare de vanlige tellerne', array_keys($m['antall']) === ['omrader', 'pakker', 'roller', 'tilganger', 'tjenester', 'eiere', 'enkelttilganger'], implode(',', array_keys($m['antall'])));
sjekk('1 700 enkelttilganger i meta og utvalg', ($m['antall']['enkelttilganger'] ?? 0) === 1700 && ($m['utvalg']['enkelttilganger'] ?? 0) === 1700,
    json_encode([$m['antall']['enkelttilganger'] ?? null, $m['utvalg']['enkelttilganger'] ?? null]));
sjekk('4 temaer med petrol først', count($m['temaer'] ?? []) === 4 && ($m['temaer'][0]['id'] ?? '') === 'petrol'
    && in_array('Høy kontrast', array_column($m['temaer'], 'navn'), true));
sjekk('standardTema petrol', ($m['standardTema'] ?? '') === 'petrol');
preg_match("/^const USER_AGENT = '([^']+)'/m", (string) file_get_contents(__DIR__ . '/bygg-data-lib.php'), $ua);
sjekk('avsenderen (User-Agent) er den kontaktsiden oppgir', isset($ua[1]) && str_contains((string) file_get_contents(__DIR__ . '/../assets/app.js'), "BRUKERAGENT = '{$ua[1]}'"));
sjekk('kildebeskrivelser for 6 endepunkter', count($m['kildebeskrivelser'] ?? []) === 6 && har_nokler($m['kildebeskrivelser'][0], ['url', 'beskrivelse']));
sjekk('kjente mangler: 26 uten regler, 0 uten eier', ($m['kjenteMangler']['tjenesterUtenRegler'] ?? -1) === 26 && ($m['kjenteMangler']['tjenesterUtenEier'] ?? -1) === 0);
sjekk('kjente mangler: ingen tjenester bare i pakke-API-et eller uten registerpost', ($m['kjenteMangler']['tjenesterBareIPakkeApi'] ?? -1) === 0
    && ($m['kjenteMangler']['tjenesterUtenRegisterpost'] ?? -1) === 0);
sjekk('utvalg (alle pakker, uten versjon og sektor)', !isset($m['utvalg']['sektor']) && !isset($m['utvalg']['versjon']) && har_nokler($m['utvalg'] ?? null, ['for', 'omrader', 'pakker', 'tjenester', 'tjenesterIPakker', 'pakketilganger', 'roller'])
    && $m['utvalg']['pakker'] === 223 && $m['utvalg']['tjenester'] === 1986 && $m['utvalg']['roller'] === 41);
$mv = hent('GET', '/api/meta?for=virksomhet')['json']['utvalg'] ?? [];
sjekk('utvalg for=virksomhet: 147 pakker (alle virksomhetspakker, uten skille offentlig/privat)', ($mv['pakker'] ?? 0) === 147, json_encode($mv));
sjekk('meta har ikke sektor', !isset($m['sektor']));
sjekk('handlinger på norsk', ($m['handlinger']['read'] ?? '') === 'Les' && ($m['handlinger']['write'] ?? '') === 'Skriv');

$r2 = hent('GET', '/api/meta', ['If-None-Match: ' . ($r['hoder']['etag'] ?? 'x')]);
sjekk('304 ved If-None-Match', $r2['status'] === 304 && ($r2['kropp'] === '' || $r2['kropp'] === false), (string) $r2['status']);
$e = $r['hoder']['etag'] ?? '"x"';
sjekk('304 ved svak ETag (W/)', hent('GET', '/api/meta', ['If-None-Match: W/' . $e])['status'] === 304);
sjekk('304 ved ETag med -gzip-hale', hent('GET', '/api/meta', ['If-None-Match: ' . substr($e, 0, -1) . '-gzip"'])['status'] === 304);
sjekk('304 ved If-None-Match: *', hent('GET', '/api/meta', ['If-None-Match: *'])['status'] === 304);
sjekk('ETag tar med statusnavnene (verktoy/statuser.php), så nettleseren ikke beholder gamle navn', str_contains((string) preg_replace('/\s+/', ' ', (string) file_get_contents(dirname(__DIR__) . '/api/index.php')), "filemtime(__DIR__ . '/../verktoy/statuser.php')"));
sjekk('200 ved annen ETag', hent('GET', '/api/meta', ['If-None-Match: "annen"'])['status'] === 200);
$h = hent('HEAD', '/api/meta');
sjekk('HEAD gir 200 uten kropp', $h['status'] === 200 && ($h['kropp'] === '' || $h['kropp'] === false));

echo "omrader\n";
$r = hent('GET', '/api/omrader');
$o = $r['json'];
sjekk('status 200 og 46 områder', $r['status'] === 200 && is_array($o) && count($o) === 46, (string) count($o ?? []));
sjekk('form', har_nokler($o[0] ?? null, ['id', 'navn', 'gruppe', 'gruppetype', 'beskrivelse', 'ikon', 'pakker'])
    && har_nokler($o[0]['pakker'][0] ?? null, ['id', 'navn', 'antallTjenester', 'antallTilganger']));
sjekk('Organisasjon først', ($o[0]['gruppetype'] ?? '') === 'Organisasjon' && (end($o)['gruppetype'] ?? '') === 'Person');
$sum = 0;
foreach ($o as $x) {
    $sum += count($x['pakker']);
}
sjekk('223 pakker totalt', $sum === 223, (string) $sum);
$ap = null;
foreach ($o as $x) {
    foreach ($x['pakker'] as $p) {
        if ($p['id'] === 'a-ordning') {
            $ap = $p + ['omrade' => $x['id']];
        }
    }
}
sjekk('a-ordning i Personale med 8 tjenester og 21 tilganger', ($ap['omrade'] ?? '') === 'personale' && ($ap['antallTjenester'] ?? 0) === 8 && ($ap['antallTilganger'] ?? 0) === 21, json_encode($ap));
$per = hent('GET', '/api/omrader?for=person')['json'];
$vir = hent('GET', '/api/omrader?for=virksomhet')['json'];
sjekk('for=person/virksomhet deler områdene', count($per) + count($vir) === 46 && count(array_filter($per, fn($x) => $x['gruppetype'] !== 'Person')) === 0);
sjekk('ugyldig for= gir 400', hent('GET', '/api/omrader?for=tull')['status'] === 400);

echo "pakke\n";
$r = hent('GET', '/api/pakke/a-ordning');
$p = $r['json'];
sjekk('status 200', $r['status'] === 200);
sjekk('form', har_nokler($p, ['pakke', 'omrade', 'roller', 'tilganger', 'antall'])
    && har_nokler($p['tilganger'][0] ?? null, ['tjeneste', 'handlinger'])
    && har_nokler($p['tilganger'][0]['tjeneste'] ?? null, ['id', 'tittel', 'eier', 'eierId'])
    && !array_key_exists('altinn2', $p['tilganger'][0]['tjeneste']));
sjekk('a-ordning har 8 tjenester', ($p['antall']['tjenester'] ?? 0) === 8 && count($p['tilganger'] ?? []) === 8);
// Den interne rollen Hovedadministrator gir ikke pakken (den viser bare hva den som har tilgangspakken, kan gi videre):
// 10 roller, ikke 11 som før.
sjekk('a-ordning: 10 roller (uten den interne Hovedadministrator-rollen), 21 tilganger', ($p['antall']['roller'] ?? 0) === 10 && ($p['antall']['tilganger'] ?? 0) === 21
    && !in_array('hovedadministrator', array_column($p['roller'] ?? [], 'id'), true), json_encode(array_column($p['roller'] ?? [], 'id')));
sjekk('daglig-leder gir a-ordning', in_array('daglig-leder', array_column($p['roller'] ?? [], 'id'), true));
sjekk('a-ordning: rollene er merket (gruppe er, visningskilde Enhetsregisteret)', array_reduce($p['roller'] ?? [], fn($ok, $r) => $ok && ($r['gruppe'] ?? '') === 'er'
    && ($r['visningskilde'] ?? '') === 'Enhetsregisteret', ($p['roller'] ?? []) !== []), json_encode($p['roller'] ?? null, JSON_UNESCAPED_UNICODE));
sjekk('a-ordning kan gis videre av den som har tilgangspakken Hovedadministrator, og er ikke vergemålsområde', ($p['delegerbarAvHovedadministrator'] ?? null) === true
    && ($p['kanGiVidere'] ?? null) === [] && array_key_exists('vergemalsomrade', $p) && $p['vergemalsomrade'] === null);
$ph = hent('GET', '/api/pakke/hovedadministrator')['json'];
$gv = array_column($ph['kanGiVidere'] ?? [], 'id');
sjekk('tilgangspakken Hovedadministrator: kan gi videre 135 pakker (med navn og område), sortert, uten seg selv', count($gv) === 135 && in_array('a-ordning', $gv, true)
    && !in_array('hovedadministrator', $gv, true) && har_nokler($ph['kanGiVidere'][0] ?? null, ['id', 'navn', 'omrade'])
    && array_column($ph['kanGiVidere'], 'navn') === (function (array $l) { usort($l, 'sammenlign_norsk_test'); return $l; })(array_column($ph['kanGiVidere'], 'navn')), (string) count($gv));
$gvt = array_column($ph['kanGiVidere'] ?? [], 'kanTildeles', 'id');
sjekk('kanGiVidere har kanTildeles: Eksplisitt tjenestedelegering kan ikke tildeles (gis som enkelttilganger), de andre 134 kan', ($gvt['eksplisitt'] ?? null) === false
    && count(array_filter($gvt, fn($v) => $v === true)) === 134, json_encode(array_keys(array_filter($gvt, fn($v) => $v !== true))));
sjekk('Konkursbo administrator står i perKonkursbo på Hovedadministrator, Konkursbo lesetilgang og skrivetilgang, og ikke på A-ordningen',
    array_column($ph['perKonkursbo'] ?? [], 'id') === ['innbygger-konkursbo-administrator']
    && array_column(hent('GET', '/api/pakke/konkursbo-lesetilgang')['json']['perKonkursbo'] ?? [], 'id') === ['innbygger-konkursbo-administrator']
    && array_column(hent('GET', '/api/pakke/konkursbo-skrivetilgang')['json']['perKonkursbo'] ?? [], 'id') === ['innbygger-konkursbo-administrator']
    && ($p['perKonkursbo'] ?? null) === [] && ($ph['perKonkursbo'][0]['gruppe'] ?? '') === 'konkursbo', json_encode($ph['perKonkursbo'] ?? null, JSON_UNESCAPED_UNICODE));
sjekk('tilgangspakken Hovedadministrator gis av 7 ER-roller (daglig leder, styrets leder, innehaver …) og gir 8 tjenester', ($ph['antall']['roller'] ?? 0) === 7
    && in_array('daglig-leder', array_column($ph['roller'] ?? [], 'id'), true) && ($ph['antall']['tjenester'] ?? 0) === 8, json_encode($ph['antall'] ?? null));
$pakkerFil = json_decode((string) file_get_contents(dirname(__DIR__) . '/data/pakker.json'), true);
$rollerFil = array_column(json_decode((string) file_get_contents(dirname(__DIR__) . '/data/roller.json'), true), null, 'id');
$medSkjult = array_filter($pakkerFil, fn($x) => array_filter($x['roller'], fn($r) => !empty($rollerFil[$r]['skjult'])) !== []);
sjekk('data: ingen pakke har skjulte roller (Hovedadministrator, vergemålsområder) i roller', $medSkjult === [], implode(', ', array_slice(array_column($medSkjult, 'id'), 0, 5)));
sjekk('data: 135 pakker delegerbarAvHovedadministrator, alle pakker har feltet', count(array_filter($pakkerFil, fn($x) => ($x['delegerbarAvHovedadministrator'] ?? null) === true)) === 135
    && count(array_filter($pakkerFil, fn($x) => is_bool($x['delegerbarAvHovedadministrator'] ?? null))) === 223);
$pv = hent('GET', '/api/pakke/vergemal-nav-pensjon')['json'];
sjekk('vergemålspakke: vergemålsområdet er slått sammen med pakken (roller tom, vergemalsomrade satt)', ($pv['roller'] ?? null) === [] && ($pv['antall']['roller'] ?? -1) === 0
    && ($pv['vergemalsomrade']['id'] ?? '') === 'nav-pensjon' && ($pv['vergemalsomrade']['navn'] ?? '') === 'Nav - Pensjon'
    && ($pv['vergemalsomrade']['visningskilde'] ?? '') === 'Vergemålsregisteret (Sivilrettsforvaltningen)' && ($pv['pakke']['vergemalsomrade'] ?? '') === 'nav-pensjon',
    json_encode([$pv['roller'] ?? null, $pv['vergemalsomrade'] ?? null], JSON_UNESCAPED_UNICODE));
sjekk('område Personale', ($p['omrade']['id'] ?? '') === 'personale');
$amelding = array_values(array_filter($p['tilganger'], fn($t) => $t['tjeneste']['id'] === 'ske-innrapportering-amelding'))[0] ?? null;
sjekk('A-melding: read, subscribe, write', ($amelding['handlinger'] ?? []) === ['read', 'subscribe', 'write']);
sjekk('store bokstaver i pakke-id tåles', hent('GET', '/api/pakke/A-ORDNING')['status'] === 200);
$r = hent('GET', '/api/pakke/finnes-ikke');
sjekk('ukjent pakke gir 404 med feil-JSON', $r['status'] === 404 && ($r['json']['status'] ?? 0) === 404 && isset($r['json']['feil']));
$r = hent('GET', '/api/pakke/' . rawurlencode('../data/meta'));
sjekk('ugyldig id gir 400', $r['status'] === 400 && ($r['json']['status'] ?? 0) === 400, (string) $r['status']);
sjekk('ugyldig id (mellomrom) gir 400', hent('GET', '/api/pakke/a%20b')['status'] === 400);
sjekk('manglende id gir 400', hent('GET', '/api/pakke/')['status'] === 400);

echo "tjeneste\n";
$r = hent('GET', '/api/tjeneste/ske-innrapportering-amelding');
$t = $r['json'];
sjekk('status 200', $r['status'] === 200);
sjekk('form', har_nokler($t, ['tjeneste', 'eier', 'gisAv']) && har_nokler($t['tjeneste'], ['id', 'tittel', 'beskrivelse', 'eier', 'eierId', 'type', 'lenke', 'altinnApp', 'gjelderFor']));
sjekk('gis av 7 pakker', count($t['gisAv']['pakker'] ?? []) === 7, (string) count($t['gisAv']['pakker'] ?? []));
sjekk('pakkene har handlinger og område', har_nokler($t['gisAv']['pakker'][0] ?? null, ['id', 'navn', 'omrade', 'handlinger']));
$ar = array_column($t['gisAv']['pakker'], 'roller', 'id');
sjekk('pakkene har rollene de følger av, som id og navn', ($ar['ansvarlig-revisor'] ?? null) === [['id' => 'revisor', 'navn' => 'Revisor']], json_encode($ar['ansvarlig-revisor'] ?? null));
sjekk('eier Skatteetaten', ($t['eier']['id'] ?? '') === 'skatteetaten');
// via: hvordan pakken gis (typeikonet i detaljkortet): 'er' (rolle i Enhetsregisteret), 'privatperson', 'vergemal', eller tom (må delegeres)
$via = array_column(array_map(fn($p) => ['id' => $p['id'], 'via' => implode(',', $p['via'] ?? ['mangler'])], $t['gisAv']['pakker']), 'via', 'id');
sjekk('pakkene har via: A-ordningen og Ansvarlig revisor via ER-rolle, Arbeidsliv via Privatperson', ($via['a-ordning'] ?? '') === 'er' && ($via['ansvarlig-revisor'] ?? '') === 'er'
    && ($via['innbygger-arbeidsliv'] ?? '') === 'privatperson' && array_reduce($t['gisAv']['pakker'], fn($ok, $p) => $ok && is_array($p['via'] ?? null), true), json_encode($via));
$tm = hent('GET', '/api/tjeneste/mldt-correspondence')['json'];
$p = array_values(array_filter($tm['gisAv']['pakker'] ?? [], fn($p) => $p['id'] === 'post-til-virksomheten-med-taushetsbelagt-innhold'))[0] ?? null;
sjekk('via: pakke som bare gis av Hovedadministrator (intern Altinn 3-rolle), har tom via og kanDelegeres (må delegeres)', $p !== null && $p['via'] === [] && ($p['kanDelegeres'] ?? null) === true, json_encode($p));
// Pakker som verken følger av ER-rolle/Privatperson eller kan delegeres (Eksplisitt tjenestedelegering), skal ikke få «må delegeres» i kortet.
$te = hent('GET', '/api/tjeneste/app_fhi_fhi-innsyn-daar-skjema')['json'];
$p = array_values(array_filter($te['gisAv']['pakker'] ?? [], fn($p) => $p['id'] === 'eksplisitt'))[0] ?? null;
sjekk('via: Eksplisitt tjenestedelegering har tom via og kanDelegeres false', $p !== null && $p['via'] === [] && ($p['kanDelegeres'] ?? null) === false, json_encode($p));
// Vergemål: pakker gitt av vergemålsroller fra Sivilrettsforvaltningen (urn:altinn:external-role:cra:*) får 'vergemal'.
// NUF: pakkene for norskregistrerte utenlandske foretak (id …-nuf) får 'er', også de som ikke har noen roller i Altinns metadata.
$tvg = hent('GET', '/api/tjeneste/app_nb_utbetaling-forsikringsoppgjor')['json'];
$vv = array_column(array_map(fn($p) => ['id' => $p['id'], 'via' => implode(',', $p['via'] ?? ['mangler']) . '|' . json_encode($p['kanDelegeres'] ?? null)], $tvg['gisAv']['pakker'] ?? []), 'via', 'id');
sjekk('via: vergemålspakkene (Bank - Representasjon dagligbank, Forsikringsselskap) har via vergemal og kan ikke delegeres', ($vv['vergemal-bank-representasjon-dagligbank'] ?? '') === 'vergemal|false'
    && ($vv['vergemal-forsikringsselskap-forvalte-forsikringsavtaler'] ?? '') === 'vergemal|false', json_encode($vv));
sjekk('via: Tjenester NUF har via er, én gang (gis av Kontaktperson NUF og Norsk representant i Enhetsregisteret)', ($vv['tjenester-nuf'] ?? '') === 'er|true', json_encode($vv));
$p = array_values(array_filter(hent('GET', '/api/tjeneste/svv-maskinportenschemaid-81')['json']['gisAv']['pakker'] ?? [], fn($p) => $p['id'] === 'maskinporten-scopes-nuf'))[0] ?? null;
sjekk('via: Delegerbare Maskinporten scopes - NUF (ingen roller i Altinns metadata, kan ikke delegeres) har via er', $p !== null && $p['via'] === ['er'] && ($p['kanDelegeres'] ?? null) === false, json_encode($p));
$p = array_values(array_filter(hent('GET', '/api/tjeneste/altinn_access_management_consent')['json']['gisAv']['pakker'] ?? [], fn($p) => $p['id'] === 'ffor-tilgangsstyrer-nuf'))[0] ?? null;
sjekk('via: Forretningsfører-tilgangsstyrer NUF har via er', $p !== null && $p['via'] === ['er'] && ($p['kanDelegeres'] ?? null) === false, json_encode($p));
sjekk('gis av roller', count($t['gisAv']['roller'] ?? []) >= 1 && har_nokler($t['gisAv']['roller'][0], ['id', 'navn', 'kilde', 'handlinger', 'gruppe', 'visningskilde', 'teknisk', 'skjult', 'tilsvarendePakke', 'troligFeil']));
// Alle rollekodene i reglene er med i gisAv.roller, merket: tekniske koder og pakke-id-er brukt som rollekode kan holdes utenfor «Gis av».
$tk = array_column(hent('GET', '/api/tjeneste/app_krt_krt-1015a-1')['json']['gisAv']['roller'] ?? [], null, 'id');
$rk = $tk['regnskap-okonomi-rapport'] ?? [];
sjekk('KRT-1015A: pakke-id-en regnskap-okonomi-rapport som rollekode er merket pakkekode, teknisk, skjult, trolig feil, med pakken', ($rk['gruppe'] ?? '') === 'pakkekode'
    && ($rk['teknisk'] ?? null) === true && ($rk['skjult'] ?? null) === true && ($rk['troligFeil'] ?? null) === true && ($rk['tilsvarendePakke'] ?? '') === 'regnskap-okonomi-rapport'
    && ($rk['visningskilde'] ?? '') === 'Rollekode i tjenestens regler', json_encode($rk, JSON_UNESCAPED_UNICODE));
$td = array_column(hent('GET', '/api/tjeneste/app_digdir_oed-declaration')['json']['gisAv']['roller'] ?? [], null, 'id');
$sk = $td['urn:domstolene:digitaltdodsbo:skifteattest'] ?? [];
$sa = $td['urn:altinn:digitaltdodsbo:superadmin'] ?? [];
sjekk('Digitalt dødsbo: arverollene har lesbart navn og kilde Domstolene, de interne kodene er tekniske', ($sk['navn'] ?? '') === 'Skifteattest' && ($sk['gruppe'] ?? '') === 'dodsbo'
    && ($sk['visningskilde'] ?? '') === 'Domstolene / Digitalt dødsbo' && ($sk['teknisk'] ?? null) === false && ($sk['skjult'] ?? null) === false
    && ($sa['gruppe'] ?? '') === 'intern-kode' && ($sa['teknisk'] ?? null) === true && ($sa['navn'] ?? '') === 'urn:altinn:digitaltdodsbo:superadmin'
    && ($td['oed']['teknisk'] ?? null) === true, json_encode([$sk, $sa], JSON_UNESCAPED_UNICODE));
$tf = array_column(hent('GET', '/api/tjeneste/app_dsb_uhell-med-fyrverkeri')['json']['gisAv']['roller'] ?? [], null, 'id');
sjekk('Selvregistrert bruker er en brukertype (ikke teknisk, ikke skjult), Privatperson har kilde Folkeregisteret', ($tf['selvregistrert']['gruppe'] ?? '') === 'brukertype'
    && ($tf['selvregistrert']['visningskilde'] ?? '') === 'Brukertype i Altinn' && ($tf['selvregistrert']['skjult'] ?? null) === false
    && ($tf['privatperson']['gruppe'] ?? '') === 'folkeregisteret' && ($tf['privatperson']['visningskilde'] ?? '') === 'Folkeregisteret'
    && ($tf['daglig-leder']['gruppe'] ?? '') === 'er', json_encode([$tf['selvregistrert'] ?? null, $tf['privatperson'] ?? null], JSON_UNESCAPED_UNICODE));
$tv = hent('GET', '/api/tjeneste/ske-innrapportering-amelding?for=virksomhet')['json'];
$tp = hent('GET', '/api/tjeneste/ske-innrapportering-amelding?for=person')['json'];
sjekk('for= filtrerer gisAv.pakker (6 virksomhet + 1 person)', count($tv['gisAv']['pakker']) === 6 && count($tp['gisAv']['pakker']) === 1);
sjekk('ukjent tjeneste gir 404', hent('GET', '/api/tjeneste/finnes_ikke_123')['status'] === 404);

echo "rolle\n";
$r = hent('GET', '/api/rolle/daglig-leder');
$ro = $r['json'];
sjekk('status 200', $r['status'] === 200);
sjekk('form', har_nokler($ro, ['rolle', 'pakker', 'direkteTilganger', 'antall']));
sjekk('daglig-leder gir pakken a-ordning', in_array('a-ordning', array_column($ro['pakker'] ?? [], 'id'), true));
sjekk('direkte tilganger begrenset til 500', count($ro['direkteTilganger']) <= 500 && $ro['antall']['direkteTilganger'] >= count($ro['direkteTilganger']));
sjekk('ukjent rolle gir 404', hent('GET', '/api/rolle/ingen-slik-rolle')['status'] === 404);
sjekk('daglig-leder: ekte rolle i Enhetsregisteret (gruppe er, telles, ikke skjult), sendes ikke videre', array_key_exists('omdiriger', $ro) && $ro['omdiriger'] === null
    && ($ro['rolle']['gruppe'] ?? '') === 'er' && ($ro['rolle']['telles'] ?? null) === true && ($ro['rolle']['skjult'] ?? null) === false);
$rh = hent('GET', '/api/rolle/hovedadministrator')['json'];
sjekk('den interne rollen Hovedadministrator sendes til tilgangspakken Hovedadministrator, og gir ingen pakker selv', ($rh['omdiriger'] ?? null) === ['type' => 'pakke', 'id' => 'hovedadministrator']
    && ($rh['rolle']['teknisk'] ?? null) === true && ($rh['rolle']['tilsvarendePakke'] ?? '') === 'hovedadministrator' && ($rh['pakker'] ?? null) === []
    && ($rh['rolle']['pakker'] ?? null) === [], json_encode([$rh['omdiriger'] ?? null, $rh['antall'] ?? null]));
$rv = hent('GET', '/api/rolle/nav-pensjon')['json'];
sjekk('vergemålsområdet Nav - Pensjon sendes til vergemålspakken', ($rv['omdiriger'] ?? null) === ['type' => 'pakke', 'id' => 'vergemal-nav-pensjon'] && ($rv['rolle']['gruppe'] ?? '') === 'vergemal', json_encode($rv['omdiriger'] ?? null));
$rv = hent('GET', '/api/rolle/ovrige-disponere-inntekter-dekke-utgifter')['json'];
sjekk('vergemålsområde uten pakke vises som vergemålsområde (ikke skjult, sendes ikke videre)', array_key_exists('omdiriger', $rv) && $rv['omdiriger'] === null && ($rv['rolle']['gruppe'] ?? '') === 'vergemal'
    && ($rv['rolle']['skjult'] ?? null) === false);
$rp = hent('GET', '/api/rolle/regnskap-okonomi-rapport')['json'];
sjekk('pakke-id som rollekode: sendes ikke videre (regelen gir ikke pakken), merket trolig feil', array_key_exists('omdiriger', $rp) && $rp['omdiriger'] === null && ($rp['rolle']['troligFeil'] ?? null) === true
    && str_contains((string) ($rp['rolle']['beskrivelse'] ?? ''), 'trolig feil i tjenestens regel'));
foreach (['agent', 'rettighetshaver', 'appstyrt-rettighetshaver', 'supplier'] as $tid_) {
    $x = hent('GET', '/api/rolle/' . $tid_)['json'];
    if (($x['rolle']['gruppe'] ?? '') !== 'teknisk' || ($x['rolle']['teknisk'] ?? null) !== true || ($x['rolle']['telles'] ?? null) !== false || !array_key_exists('omdiriger', $x) || $x['omdiriger'] !== null) {
        sjekk("teknisk kobling $tid_", false, json_encode($x['rolle'] ?? null));
    }
}
sjekk('Agent, Rettighetshaver, Appstyrt Rettighetshaver og Supplier er tekniske koblinger (finnes for «Alle», telles ikke)', true);
$rk = hent('GET', '/api/rolle/konsern-mor')['json'];
sjekk('ER-relasjonen «Har som mor i konsern» er merket er-relasjon og skjult', ($rk['rolle']['gruppe'] ?? '') === 'er-relasjon' && ($rk['rolle']['skjult'] ?? null) === true
    && ($rk['rolle']['visningskilde'] ?? '') === 'Enhetsregisteret');
$rk = hent('GET', '/api/rolle/innbygger-konkursbo-administrator')['json'];
sjekk('Konkursbo administrator er en ekte rolle (telles) med de tre pakkene per konkursbo', ($rk['rolle']['gruppe'] ?? '') === 'konkursbo' && ($rk['rolle']['telles'] ?? null) === true
    && ($rk['rolle']['pakkerPerKonkursbo'] ?? null) === ['hovedadministrator', 'konkursbo-lesetilgang', 'konkursbo-skrivetilgang']);

echo "eier\n";
$r = hent('GET', '/api/eier/skatteetaten');
$e = $r['json'];
sjekk('status 200', $r['status'] === 200);
sjekk('form', har_nokler($e, ['eier', 'tjenester']) && har_nokler($e['tjenester'][0] ?? null, ['id', 'tittel', 'antallPakker']));
sjekk('ingen tellere av skjulte tjenester', !isset($e['antall']['skjulte']) && !isset($e['antall']['skjulteAltinn2'])
    && $e['eier']['antallTjenester'] === $e['antall']['tjenester']);
sjekk('Skatteetaten har org.nr.', ($e['eier']['orgnr'] ?? '') === '974761076', (string) ($e['eier']['orgnr'] ?? ''));
sjekk('A-melding i eierlisten med 7 pakker og enkeltvis', in_array(['id' => 'ske-innrapportering-amelding', 'tittel' => 'Innrapportering A-melding', 'enkeltvis' => true, 'antallPakker' => 7], $e['tjenester'], true));
sjekk('ukjent eier gir 404', hent('GET', '/api/eier/ingen-slik-eier')['status'] === 404);
$gfT = json_decode((string) file_get_contents(__DIR__ . '/../data' . '/tjenester.json'), true);
// «Data for» gjelder også tjenestene på siden til tjenesteeieren og de direkte tilgangene på rollesiden
foreach (['person', 'virksomhet'] as $g) {
    $x = hent('GET', '/api/eier/skatteetaten?for=' . $g)['json'];
    $treff = array_values(array_filter(hent('GET', '/api/enkelttilganger?enkeltvis=alle&eier=skatteetaten&for=' . $g)['json']['eiere'] ?? [], fn($e) => $e['id'] === 'skatteetaten'));
    $a = array_column($x['tjenester'] ?? [], 'id');
    $b = array_column($treff[0]['tjenester'] ?? [], 'id');
    sort($a);
    sort($b);
    $iB = array_filter(array_diff($a, $b), fn($id) => !empty($gfT[$id]['gjelderFor']));
    sjekk("eier (for=$g): tjenestene som i /api/enkelttilganger, og i tillegg bare dem som ikke har målgruppe", $a !== [] && array_diff($b, $a) === [] && $iB === [] && count($a) < $x['eier']['antallTjenester']
        && $x['antall']['tjenester'] === count($a), json_encode([count($a), count($b), $x['eier']['antallTjenester'] ?? null]));
}
$bareVirk = fn($id) => ($gfT[$id]['gjelderFor'] ?? []) !== [] && array_intersect($gfT[$id]['gjelderFor'], ['PrivatePerson', 'SelfRegisteredUser']) === [];
$dA = hent('GET', '/api/rolle/daglig-leder')['json'];
$dP = hent('GET', '/api/rolle/daglig-leder?for=person')['json'];
$dV = hent('GET', '/api/rolle/daglig-leder?for=virksomhet')['json'];
sjekk('rolle (for=person): ingen direkte tilganger som bare gjelder virksomheter', $dP['antall']['direkteTilganger'] < $dA['antall']['direkteTilganger']
    && array_filter(array_column(array_column($dP['direkteTilganger'], 'tjeneste'), 'id'), $bareVirk) === [], json_encode([$dA['antall'], $dP['antall']]));
sjekk('rolle: synligMedFiltre er false når «Data for» skjuler rollen', $dA['synligMedFiltre'] === true && $dV['synligMedFiltre'] === true && $dP['synligMedFiltre'] === false
    && hent('GET', '/api/rolle/privatperson?for=virksomhet')['json']['synligMedFiltre'] === false && hent('GET', '/api/rolle/privatperson?for=person')['json']['synligMedFiltre'] === true);
sjekk('søk: rolletreff har gruppen, som gir ikonet', (hent('GET', '/api/sok?q=daglig+leder&type=rolle')['json'][0]['gruppe'] ?? '') === 'er'
    && (hent('GET', '/api/sok?q=privatperson&type=rolle')['json'][0]['gruppe'] ?? '') === 'folkeregisteret');

echo "sok\n";
$r = hent('GET', '/api/sok?q=a-meld');
$s = $r['json'];
sjekk('status 200 og liste', $r['status'] === 200 && is_array($s) && array_is_list($s));
sjekk('form', har_nokler($s[0] ?? null, ['type', 'id', 'navn', 'undertekst']));
sjekk('a-meld finner tjenester', count(array_filter($s, fn($x) => $x['type'] === 'tjeneste')) >= 1);
sjekk('a-meld finner A-meldingen', in_array('ske-innrapportering-amelding', array_column($s, 'id'), true));
$s = hent('GET', '/api/sok?q=a-ordningen')['json'];
sjekk('eksakt treff rangeres først', ($s[0]['id'] ?? '') === 'a-ordning', json_encode($s[0] ?? null, JSON_UNESCAPED_UNICODE));
$s = hent('GET', '/api/sok?q=sykefravaer&type=pakke')['json'];
sjekk('diakritikk-tolerant (sykefravaer → Sykefravær)', ($s[0]['id'] ?? '') === 'sykefravaer');
$s = hent('GET', '/api/sok?q=' . rawurlencode('regnskapsfører') . '&type=rolle')['json'];
sjekk('type=rolle gir bare roller', count($s) >= 1 && count(array_filter($s, fn($x) => $x['type'] !== 'rolle')) === 0);
foreach (['974761076', '974 761 076', "974\u{a0}761\u{a0}076"] as $q) {
    $s = hent('GET', '/api/sok?q=' . rawurlencode($q))['json'];
    sjekk("søk: org.nr. «$q» gir Skatteetaten, med nummeret som 974 761 076", ($s[0]['navn'] ?? '') === 'Skatteetaten' && str_ends_with($s[0]['undertekst'], "org.nr. 974\u{a0}761\u{a0}076"), json_encode($s[0] ?? null));
}
$s = hent('GET', '/api/sok?q=hovedadm')['json'];
sjekk('søk på «hovedadm» gir tilgangspakken Hovedadministrator, ikke den interne rollen', in_array(['pakke', 'hovedadministrator'], array_map(fn($x) => [$x['type'], $x['id']], $s), true)
    && count(array_filter($s, fn($x) => $x['type'] === 'rolle')) === 0, json_encode(array_map(fn($x) => $x['type'] . ':' . $x['id'], $s)));
$skjulteTreff = [];
$antSkjulte = count(array_filter($rollerFil, fn($x) => !empty($x['skjult'])));
// Hver skjult «rolle» søkes opp på navnet sitt (og på id-en): ingen av dem skal komme som rolletreff.
$sokeord = [];
foreach ($rollerFil as $x) {
    if (!empty($x['skjult'])) {
        $sokeord[] = mb_substr($x['navn'], 0, 100);
        $sokeord[] = mb_substr($x['id'], 0, 100);
    }
}
foreach (array_unique($sokeord) as $q) {
    foreach (hent('GET', '/api/sok?type=rolle&q=' . rawurlencode($q))['json'] ?? [] as $x) {
        if (!empty($rollerFil[$x['id']]['skjult'])) {
            $skjulteTreff[] = "$q → {$x['id']}";
        }
    }
}
sjekk("søket gir ingen av de $antSkjulte skjulte (tekniske koblinger, koder i reglene, ER-relasjoner, vergemålsområder som er pakker)", $antSkjulte === 79 && $skjulteTreff === [], implode('; ', array_slice($skjulteTreff, 0, 8)));
$s = array_column(hent('GET', '/api/sok?type=rolle&q=selvregistrert')['json'], null, 'id');
$s2 = array_column(hent('GET', '/api/sok?type=rolle&q=privatperson')['json'], null, 'id');
$s3 = array_column(hent('GET', '/api/sok?type=rolle&q=skifteattest')['json'], null, 'id');
sjekk('søket finner Selvregistrert bruker (brukertype), Privatperson (Folkeregisteret) og Skifteattest (Digitalt dødsbo), med visningskilde som undertekst',
    ($s['selvregistrert']['undertekst'] ?? '') === 'Brukertype i Altinn' && ($s2['privatperson']['undertekst'] ?? '') === 'Folkeregisteret'
    && ($s3['urn:domstolene:digitaltdodsbo:skifteattest']['undertekst'] ?? '') === 'Domstolene / Digitalt dødsbo', json_encode([$s, $s2, $s3], JSON_UNESCAPED_UNICODE));
$s = hent('GET', '/api/sok?q=skatt&grense=3')['json'];
sjekk('grense virker', count($s) === 3);
// «Data for» (for=) gjelder også søket: tjenester, pakker, roller og tjenesteeiere som ikke hører til utvalget, er ikke med.
$sokIder = fn(string $q) => array_map(fn($x) => $x['type'] . ':' . $x['id'], hent('GET', '/api/sok?grense=200&q=' . $q)['json'] ?? []);
sjekk('sok for=virksomhet: Daglig leder er med, Privatperson (Folkeregisteret) er ikke med', in_array('rolle:daglig-leder', $sokIder('daglig%20leder&for=virksomhet'), true)
    && in_array('rolle:privatperson', $sokIder('privatperson'), true) && !in_array('rolle:privatperson', $sokIder('privatperson&for=virksomhet'), true));
sjekk('sok for=person: Privatperson er med, Daglig leder er ikke med', in_array('rolle:privatperson', $sokIder('privatperson&for=person'), true)
    && in_array('rolle:daglig-leder', $sokIder('daglig%20leder'), true) && !in_array('rolle:daglig-leder', $sokIder('daglig%20leder&for=person'), true));
sjekk('sok for=person: tjenesteeier uten tjenester i utvalget (Statens pensjonskasse) er ikke med, men er med for virksomheter',
    preg_grep('/^eier:/', $sokIder('statens%20pensjonskasse&for=person')) === [] && count(preg_grep('/^eier:/', $sokIder('statens%20pensjonskasse&for=virksomhet'))) === 1);
$a = $sokIder('skatt&type=tjeneste'); $v = $sokIder('skatt&type=tjeneste&for=virksomhet'); $p = $sokIder('skatt&type=tjeneste&for=person');
sjekk('sok for=: tjenestene er delmengder av alle treffene, og hvert treff gjelder minst ett av utvalgene', count($a) < 200 && $v !== [] && $p !== []
    && array_diff($v, $a) === [] && array_diff($p, $a) === [] && array_diff($a, $v, $p) === [], count($a) . ' / ' . count($v) . ' / ' . count($p));
sjekk('sok uten for= og med for=alle er likt', $a === $sokIder('skatt&type=tjeneste&for=alle'));
sjekk('for kort søk gir 400', hent('GET', '/api/sok?q=a')['status'] === 400);
sjekk('ugyldig grense gir 400', hent('GET', '/api/sok?q=skatt&grense=abc')['status'] === 400);
sjekk('id med linjeskift på slutten gir 400', hent('GET', '/api/pakke/a-ordning%0A')['status'] === 400);
$t = hent('GET', '/api/tjeneste/asf_5299_1')['json'];
sjekk('tjeneste uten eiernavn i kilden får eier via orgkode', ($t['eier']['id'] ?? null) === 'altinn-sentralforvaltning', json_encode($t['eier'] ?? null, JSON_UNESCAPED_UNICODE));
sjekk('ugyldig type gir 400', hent('GET', '/api/sok?q=skatt&type=tull')['status'] === 400);

echo "gamle parametre (versjon=, a2=) fra eldre lenker\n";
// Altinn-versjon er ikke lenger et valg: versjon= og a2= ignoreres (ikke 400), og ingen svar har versjon-felt.
$gamleRuter = ['/api/meta', '/api/omrader', '/api/pakke/regnskapsforer-lonn', '/api/tjeneste/ske-innrapportering-amelding', '/api/tjeneste/asf_5299_1?alle=1',
    '/api/sok?q=altinn', '/api/rolle/daglig-leder', '/api/eier/skatteetaten', '/api/enkelttilganger?enkeltvis=alle', '/api/tjenester', '/api/rolleliste', '/api/kart'];
$ignorert = [];
foreach ($gamleRuter as $sti) {
    $std = hent('GET', $sti);
    foreach (['versjon=begge', 'versjon=2', 'versjon=3', 'versjon=4', 'versjon%5B%5D=2', 'a2=1', 'a2=tull'] as $v) {
        $x = hent('GET', $sti . (str_contains($sti, '?') ? '&' : '?') . $v);
        if ($x['status'] !== 200 || $x['kropp'] !== $std['kropp']) {
            $ignorert[] = "$sti $v ({$x['status']})";
        }
    }
}
sjekk('versjon= og a2= ignoreres på alle ruter (200, samme svar som uten)', $ignorert === [], implode('; ', array_slice($ignorert, 0, 5)));
$medVersjon = [];
foreach ($gamleRuter as $sti) {
    if (preg_match('/"versjon"\s*:|"altinn2"\s*:|"skjulteAltinn2"\s*:/', (string) hent('GET', $sti)['kropp'])) {
        $medVersjon[] = $sti;
    }
}
sjekk('ingen svar har feltene versjon, altinn2 eller skjulteAltinn2', $medVersjon === [], implode(', ', $medVersjon));
sjekk('ugyldig alle= gir fortsatt 400', hent('GET', '/api/tjeneste/ske-innrapportering-amelding?alle=x')['status'] === 400);
sjekk('parameter som liste gir 400 for for=', hent('GET', '/api/omrader?for%5B%5D=a')['status'] === 400);

echo "sektor er fjernet (alle virksomheter ser alle pakker)\n";
// sektor= fra eldre lenker og klienter ignoreres (ikke 400), og ingen svar har sektor-felt.
$sektorRuter = ['/api/meta', '/api/omrader', '/api/pakke/a-ordning', '/api/pakke/kommuneoverlege', '/api/tjeneste/ske-innrapportering-amelding',
    '/api/sok?q=skatt', '/api/rolle/daglig-leder', '/api/eier/skatteetaten'];
$ignorert = [];
foreach ($sektorRuter as $sti) {
    $std = hent('GET', $sti);
    foreach (['offentlig', 'privat', 'begge', 'kommune', 'x', '%3Cscript%3E'] as $v) {
        $x = hent('GET', $sti . (str_contains($sti, '?') ? '&' : '?') . 'sektor=' . $v);
        if ($x['status'] !== 200 || $x['kropp'] !== $std['kropp']) {
            $ignorert[] = "$sti sektor=$v ({$x['status']})";
        }
    }
}
sjekk('sektor= ignoreres på alle ruter (200, samme svar som uten)', $ignorert === [], implode('; ', array_slice($ignorert, 0, 5)));
sjekk('sektor[]= ignoreres også', hent('GET', '/api/omrader?sektor%5B%5D=a')['status'] === 200);
$medSektor = [];
foreach ($sektorRuter as $sti) {
    $k = (string) hent('GET', $sti)['kropp'];
    // Bare felt og egen tekst: tjenestetitler fra kilden kan inneholde «offentlig sektor» o.l.
    if (preg_match('/"sektor"\s*:|"ps"\s*:|forslagsliste|[Ii]nndelingen i offentlig og privat/u', $k)) {
        $medSektor[] = $sti;
    }
}
sjekk('ingen svar har sektor-felt eller sektor-tekst', $medSektor === [], implode(', ', $medSektor));
$os = hent('GET', '/api/omrader?for=virksomhet')['json'];
$ids = array_column(array_merge(...array_map(fn($o) => $o['pakker'], $os)), 'id');
sjekk('for=virksomhet viser alle virksomhetspakker, både skogbruk og kommuneoverlege', count($ids) === 147
    && in_array('skogbruk', $ids, true) && in_array('kommuneoverlege', $ids, true), (string) count($ids));
$t = hent('GET', '/api/tjeneste/ske-innrapportering-amelding')['json'];
sjekk('tjeneste: gisAv.pakker uten sektor-felt', count($t['gisAv']['pakker']) > 0 && !array_key_exists('sektor', $t['gisAv']['pakker'][0]));

echo "tjenestedetaljer (Tillegg 2)\n";
$r = hent('GET', '/api/tjeneste/ske-innrapportering-amelding');
$d = $r['json']['detaljer'] ?? [];
sjekk('detaljer er en ordnet liste med felt, etikett, type, verdi', is_array($d) && array_is_list($d) && count($d) >= 15 && har_nokler($d[0], ['felt', 'etikett', 'type', 'verdi']));
$felt = array_column($d, 'felt');
sjekk('rekkefølge: tittel, id, beskrivelse, hva tilgangen gir, eier, type, status, gjelder for', array_slice($felt, 0, 8) === ['title', 'identifier', 'description', 'rightDescription', 'hasCompetentAuthority', 'resourceType', 'status', 'availableForType'], implode(',', $felt));
$fd = array_column($d, null, 'felt');
sjekk('etiketter på norsk', ($fd['rightDescription']['etikett'] ?? '') === 'Hva tilgangen gir' && ($fd['delegable']['etikett'] ?? '') === 'Kan delegeres enkeltvis');
sjekk('type på norsk', ($fd['resourceType']['tekst'] ?? '') === 'Generisk tilgangsressurs' && ($fd['resourceType']['verdi']['kode'] ?? '') === 'GenericAccessResource');
sjekk('status på norsk', ($fd['status']['tekst'] ?? '') === 'Fullført');
sjekk('statusen har kode, forklaring og kilde', ($fd['status']['verdi'] ?? null) === ['kode' => 'Completed', 'tekst' => 'Fullført',
    'forklaring' => 'Tjenesteeier har oppgitt at tjenesten er ferdig utviklet.', 'kilde' => tjenestestatus('Completed')['kilde']], json_encode($fd['status'] ?? null, JSON_UNESCAPED_UNICODE));
$navn = array_map(fn($k) => tjenestestatus($k)['navn'], ['Completed', 'UnderDevelopment', 'Deprecated', 'Withdrawn', 'Active', 'Discontinued']);
sjekk('statusnavnene er Altinn Studios, med Aktiv og Nedlagt i tillegg', $navn === ['Fullført', 'Under utvikling', 'Avviklet', 'Trukket tilbake', 'Aktiv', 'Nedlagt'], implode(', ', $navn));
sjekk('ukjent statuskode får navn med koden og en nøktern forklaring', tjenestestatus('Nytt') === ['navn' => 'Ukjent status (Nytt)', 'forklaring' => 'Ukjent status.', 'kilde' => 'Ikke en av Altinns faste verdier.']);
// data bygget med de gamle navnene (uten forklaring og kilde) gir likevel de nye: med_status() i api/index.php slår opp koden
preg_match('/^function med_status\(.*?^}/ms', (string) file_get_contents(dirname(__DIR__) . '/api/index.php'), $mf);
eval($mf[0] ?? 'function med_status(array $d): array { return $d; }');
$gml = med_status([['felt' => 'status', 'tekst' => 'Utfaset', 'verdi' => ['kode' => 'Deprecated', 'tekst' => 'Utfaset']], ['felt' => 'type', 'tekst' => 'Utfaset']]);
sjekk('gamle data på serveren: «Utfaset» (Deprecated) blir «Avviklet» med forklaring og kilde, og andre felt er urørt', $gml[0]['tekst'] === 'Avviklet' && $gml[0]['verdi']['tekst'] === 'Avviklet'
    && ($gml[0]['verdi']['forklaring'] ?? '') === tjenestestatus('Deprecated')['forklaring'] && ($gml[0]['verdi']['kilde'] ?? '') !== '' && $gml[1] === ['felt' => 'type', 'tekst' => 'Utfaset'], json_encode($gml, JSON_UNESCAPED_UNICODE));
$alle = json_decode((string) file_get_contents(dirname(__DIR__) . '/data/tjenester-detaljer.json'), true);
$statuser = [];
array_walk_recursive($alle, function ($v, $k) use (&$statuser) { if ($k === 'tekst' && in_array($v, ['Ferdig', 'Utfaset'], true)) { $statuser[] = $v; } });
sjekk('datafilen har ingen av de gamle statusnavnene (Ferdig, Utfaset)', $statuser === [], implode(', ', array_unique($statuser)));
sjekk('gjelder for på norsk (Privatperson)', ($fd['availableForType']['tekst'] ?? '') === 'Privatperson, Virksomhet, Konkursbo');
sjekk('eier med navn, orgnr, kode og id', ($fd['hasCompetentAuthority']['verdi'] ?? null) === ['navn' => 'Skatteetaten', 'orgnr' => '974761076', 'kode' => 'skd', 'id' => 'skatteetaten']);
sjekk('ja/nei-felt', ($fd['delegable']['verdi'] ?? null) === true && ($fd['delegable']['tekst'] ?? '') === 'Ja' && ($fd['isOneTimeConsent']['tekst'] ?? '') === 'Nei');
sjekk('nettside er lenke', ($fd['homepage']['type'] ?? '') === 'lenke' && str_starts_with($fd['homepage']['verdi'] ?? '', 'https://www.skatteetaten.no/'));
sjekk('kontaktpunkter som tabell', ($fd['contactPoints']['verdi']['kolonner'] ?? []) === ['Kategori', 'E-post', 'Telefon', 'Kontaktside'] && count($fd['contactPoints']['verdi']['rader']) === 1);
sjekk('nøkkelord som chips', ($fd['keywords']['type'] ?? '') === 'chips' && ($fd['keywords']['verdi'] ?? []) === ['A-meldingen']);
sjekk('dato i norsk format', ($fd['createdAt']['tekst'] ?? '') === '15. desember 2025' && ($fd['updatedAt']['tekst'] ?? '') === '3. desember 2026');
sjekk('tomme felt utelates', count(array_filter($d, fn($x) => $x['verdi'] === '' || $x['verdi'] === [] || $x['verdi'] === null)) === 0);
sjekk('uten alle=1: ingen raa', !array_key_exists('raa', $r['json']) && ($r['json']['detaljkilde'] ?? '') === 'tjenesteregisteret');
$ra = hent('GET', '/api/tjeneste/ske-innrapportering-amelding?alle=1')['json']['raa'] ?? null;
sjekk('alle=1 gir raa med hele posten (språkobjekter beholdt)', ($ra['post']['identifier'] ?? '') === 'ske-innrapportering-amelding'
    && ($ra['post']['title']['nb'] ?? '') === 'Innrapportering A-melding' && ($ra['post']['title']['en'] ?? '') === 'Reporting for A-melding'
    && ($ra['post']['versionId'] ?? 0) === 5004 && ($ra['kilde'] ?? '') === 'tjenesteregisteret');
sjekk('sikkerhetsnivået tjenesten krever, er med og står ikke blant reglene', ($r['json']['tjeneste']['niva'] ?? null) === ['bruker' => 3, 'eier' => 3] && !str_contains((string) json_encode($ra['regler']), 'niva:'), json_encode($r['json']['tjeneste']['niva'] ?? null));
sjekk('alle=1 gir alle regler', ($ra['regler']['accesspackage:a-ordning'] ?? []) === ['read', 'subscribe', 'write'] && isset($ra['regler']['rolecode:knuf']));
$fd = array_column(hent('GET', '/api/tjeneste/digdir-restanser-skatteetaten')['json']['detaljer'] ?? [], null, 'felt');
sjekk('andre subjekter: tilgangsliste', in_array(['Tilgangsliste', 'digdir:ebevis-samtykke-tilgang', 'Be om samtykke'], $fd['regler']['verdi']['rader'] ?? [], true), json_encode($fd['regler'] ?? null, JSON_UNESCAPED_UNICODE));
$fd = array_column(hent('GET', '/api/tjeneste/asf_5299_1')['json']['detaljer'] ?? [], null, 'felt');
sjekk('samtykketekst som lesbar tekst uten HTML', str_contains($fd['consentText']['verdi'] ?? '', '• Skatt') && !str_contains($fd['consentText']['verdi'] ?? '<', '<'));
sjekk('ingen Altinn 2-referanser i tabellen', !isset($fd['resourceReferences']) || count(array_filter($fd['resourceReferences']['verdi']['rader'], fn($r) => str_contains($r[0] . ' ' . $r[1], 'Altinn 2'))) === 0);
sjekk('alle=1 gir ulik ETag', hent('GET', '/api/tjeneste/asf_5299_1')['hoder']['etag'] !== hent('GET', '/api/tjeneste/asf_5299_1?alle=1')['hoder']['etag']);

echo "enkelttilganger\n";
$DATA = __DIR__ . '/../data';
$tjE = json_decode((string) file_get_contents("$DATA/tjenester.json"), true);
$a3 = $tjE;
sjekk('alle tjenester har feltet enkeltvis (bool), ingen har feltet altinn2', count(array_filter($tjE, fn($t) => !is_bool($t['enkeltvis'] ?? null))) === 0
    && count(array_filter($tjE, fn($t) => array_key_exists('altinn2', $t))) === 0);
sjekk('datafila: 1 700 av 1 986 tjenester kan delegeres enkeltvis, 1 644 også synlige', count($a3) === 1986 &&
    count(array_filter($a3, fn($t) => $t['enkeltvis'])) === 1700 && count(array_filter($a3, fn($t) => $t['enkeltvis'] && $t['synlig'] === true)) === 1644);
$x = hent('GET', '/api/enkelttilganger');
$et = $x['json'];
sjekk('status 200 og form', $x['status'] === 200 && har_nokler($et, ['filter', 'antall', 'eiere']) && har_nokler($et['eiere'][0] ?? null, ['id', 'navn', 'tjenester'])
    && har_nokler($et['eiere'][0]['tjenester'][0] ?? null, ['id', 'tittel', 'type', 'enkeltvis', 'synlig', 'gjelderFor', 'grupper', 'antallPakker']));
$alleT = array_merge(...array_map(fn($g) => $g['tjenester'], $et['eiere'] ?? [['tjenester' => []]]));
sjekk('standard enkeltvis=1: 1 700 tjenester, alle enkeltvis, 286 ikke', ($et['antall']['tjenester'] ?? 0) === 1700 && count($alleT) === 1700
    && count(array_filter($alleT, fn($t) => $t['enkeltvis'] !== true)) === 0 && ($et['antall']['ikkeEnkeltvis'] ?? 0) === 286, json_encode($et['antall'] ?? null));
$b1 = hent('GET', '/api/enkelttilganger?beskrivelse=1')['json']['eiere'][0]['tjenester'][0] ?? [];
sjekk('beskrivelsen er med bare når det spørres om den', isset($b1['beskrivelse']) && !isset($et['eiere'][0]['tjenester'][0]['beskrivelse']));
$navn = array_column($et['eiere'] ?? [], 'navn');
$sortert = $navn;
usort($sortert, fn($a, $b) => strcmp(strtr(mb_strtolower($a), ['æ' => '{', 'ø' => '|', 'å' => '}']), strtr(mb_strtolower($b), ['æ' => '{', 'ø' => '|', 'å' => '}'])));
sjekk('gruppert per tjenesteeier i alfabetisk rekkefølge, hver eier én gang', $navn === $sortert && count($navn) === count(array_unique($navn)) && count($navn) === ($et['antall']['eiere'] ?? -1));
sjekk('enkeltvis=0 gir de 286 som ikke kan delegeres enkeltvis', (hent('GET', '/api/enkelttilganger?enkeltvis=0')['json']['antall']['tjenester'] ?? 0) === 286);
sjekk('enkeltvis=alle gir alle 1 986', (hent('GET', '/api/enkelttilganger?enkeltvis=alle')['json']['antall']['tjenester'] ?? 0) === 1986);
$ske = hent('GET', '/api/enkelttilganger?eier=skatteetaten')['json'];
sjekk('eier=skatteetaten: bare Skatteetaten', count($ske['eiere'] ?? []) === 1 && ($ske['eiere'][0]['id'] ?? '') === 'skatteetaten'
    && ($ske['antall']['tjenester'] ?? 0) === count(array_filter($a3, fn($t) => $t['eierId'] === 'skatteetaten' && $t['enkeltvis'])));
$q = hent('GET', '/api/enkelttilganger?q=a-melding')['json'];
$qt = array_merge([], ...array_map(fn($g) => $g['tjenester'], $q['eiere'] ?? []));
sjekk('q=a-melding finner Innrapportering A-melding', in_array('ske-innrapportering-amelding', array_column($qt, 'id'), true));
foreach (['enkeltvis=x', 'enkeltvis[]=1', 'q=a', 'eier=finnes-ikke', 'eier=%3Cx%3E', 'for=xx'] as $qq) {
    $st = hent('GET', "/api/enkelttilganger?$qq")['status'];
    sjekk("ugyldig $qq gir " . ($qq === 'eier=finnes-ikke' ? '404' : '400'), $st === ($qq === 'eier=finnes-ikke' ? 404 : 400), (string) $st);
}
sjekk('/api/enkelttilganger/x gir 404', hent('GET', '/api/enkelttilganger/x')['status'] === 404);
// Gruppene regnet ut fra datafilene: oppgitt målgruppe eller tilgangspakke. Tjenester uten noen av delene er for seg.
$gr = [];
$omrG = array_column(json_decode((string) file_get_contents(__DIR__ . '/../data/omrader.json'), true), 'gruppetype', 'id');
foreach (json_decode((string) file_get_contents(__DIR__ . '/../data/pakker.json'), true) as $p) {
    foreach ($p['tjenester'] as $tid) {
        $gr[$tid][$omrG[$p['omrade']]] = true;
    }
}
foreach ($gfT as $tid => $t) {
    foreach ($t['gjelderFor'] ?? [] as $x) {
        $gr[$tid][in_array($x, ['PrivatePerson', 'SelfRegisteredUser'], true) ? 'Person' : 'Organisasjon'] = true;
    }
}
$enkI = function (?string $g) use ($gfT, $gr): array {
    $ut = array_map('strval', array_keys(array_filter($gfT, fn($t, $id) => !empty($t['enkeltvis']) && ($g === null ? !isset($gr[$id]) : isset($gr[$id][$g])), ARRAY_FILTER_USE_BOTH)));
    sort($ut);
    return $ut;
};
$ider = function (string $sti): array {
    $ut = array_column(array_merge(...array_column(hent('GET', $sti)['json']['eiere'] ?? [], 'tjenester')), 'id');
    sort($ut);
    return $ut;
};
$vpI = $ider('/api/enkelttilganger?for=person');
$vvI = $ider('/api/enkelttilganger?for=virksomhet');
$vp = count($vpI);
$vv = count($vvI);
sjekk('for=person/virksomhet: enkelttilgangene som er merket med gruppen eller er i en pakke for den', $vpI !== [] && $vpI === $enkI('Person') && $vvI === $enkI('Organisasjon'), "$vp / $vv");
$utenG = array_map('strval', array_keys(array_diff_key($gfT, $gr)));
sort($utenG);
foreach (['', '&for=person', '&for=virksomhet'] as $g) {
    sjekk("tjenester?gruppe=ingen$g: bare dem uten målgruppe og tilgangspakke", $utenG !== [] && $ider('/api/tjenester?gruppe=ingen' . $g) === $utenG);
}
sjekk('meta har enkelttilgangene per gruppe, og tallet på dem som mangler gruppe', $m['utvalg']['enkelttilgangerPer'] === ['Organisasjon' => $vv, 'Person' => $vp]
    && $m['utvalg']['ingen'] === ['tjenester' => count($utenG), 'enkelttilganger' => count($enkI(null))], json_encode($m['utvalg']['ingen'] ?? null));
// Filteret «Mangler»: likt på alle språk, og beskrivelsen mangler når den er tom eller lik tittelen
$radM = fn(string $q) => array_column(array_merge(...array_column(hent('GET', '/api/tjenester' . $q)['json']['eiere'] ?? [], 'tjenester')), 'mangler', 'id');
$mNb = $radM('');
sjekk('mangler: målgruppe og beskrivelse som i datafilene, og likt på engelsk', $mNb == $radM('?sprak=en')
    && count(array_filter($mNb, fn($x) => in_array('malgruppe', $x, true))) === count(array_filter($gfT, fn($t) => empty($t['gjelderFor'])))
    && array_filter($gfT, fn($t, $id) => trim((string) ($t['beskrivelse'] ?? '')) === '' && !in_array('beskrivelse', $mNb[$id], true), ARRAY_FILTER_USE_BOTH) === []);
$beggeG = array_map('strval', array_keys(array_filter($gr, fn($x, $id) => count($x) > 1 && isset($gfT[$id]), ARRAY_FILTER_USE_BOTH)));
sort($beggeG);
sjekk('tjenester?gruppe=begge: dem som gjelder begge, uansett for=', $beggeG !== [] && $ider('/api/tjenester?gruppe=begge') === $beggeG && $ider('/api/tjenester?gruppe=begge&for=person') === $beggeG
    && $m['utvalg']['begge']['tjenester'] === count($beggeG));
$uv = $m['utvalg'];
sjekk('tallene på forsiden går opp: virksomhet + person - begge + ingen = alle enkelttilganger', $vv + $vp - $uv['begge']['enkelttilganger'] + $uv['ingen']['enkelttilganger'] === $uv['enkelttilganger']);
sjekk('tjenester?gruppe=tull gir 400', hent('GET', '/api/tjenester?gruppe=tull')['status'] === 400);
$utenBeskr = array_filter($gfT, fn($t, $id) => trim((string) ($t['beskrivelse'] ?? '')) === '' && isset($gr[$id]), ARRAY_FILTER_USE_BOTH);
sjekk('en tjeneste som bare mangler beskrivelse, er ikke blant dem som mangler opplysninger', $utenBeskr !== [] && array_intersect(array_map('strval', array_keys($utenBeskr)), $utenG) === []);
sjekk('meta utvalg følger for= (som /api/enkelttilganger)', (hent('GET', '/api/meta?for=person')['json']['utvalg']['enkelttilganger'] ?? -1) === $vp);

echo "listene bak nøkkeltallene (/api/tjenester og /api/rolleliste)\n";
foreach (['' => 'alle', '?for=person' => 'person', '?for=virksomhet' => 'virksomhet'] as $qq => $gf) {
    $u = hent('GET', '/api/meta' . $qq)['json']['utvalg'] ?? [];
    $x = hent('GET', '/api/tjenester' . $qq);
    $tj = $x['json'];
    $rader = array_merge([], ...array_map(fn($g) => $g['tjenester'], $tj['eiere'] ?? []));
    $forventet = $gf === 'alle' ? ($u['tjenester'] ?? -1) : ($u['tjenesterIPakker'] ?? -1);
    sjekk("tjenester ($gf): status 200, form og samme tall som nøkkeltallet ($forventet)", $x['status'] === 200 && har_nokler($tj, ['filter', 'antall', 'eiere'])
        && har_nokler($rader[0] ?? null, ['id', 'tittel', 'enkeltvis', 'synlig', 'gjelderFor', 'grupper', 'mangler', 'antallPakker', 'pakker'])
        && array_filter($rader, fn($t) => count($t['pakker']) !== $t['antallPakker'] || array_diff($t['pakker'], array_keys($tj['pakker']))) === []
        && ($tj['antall']['tjenester'] ?? -2) === $forventet && count($rader) === $forventet && count(array_unique(array_column($rader, 'id'))) === $forventet
        && ($tj['antall']['enkeltvis'] ?? -1) === count(array_filter($rader, fn($t) => $t['enkeltvis'])) && ($tj['antall']['eiere'] ?? -1) === count($tj['eiere'] ?? [])
        && ($tj['filter']['for'] ?? '') === $gf, json_encode([$tj['antall'] ?? null, $forventet]));
    if ($gf !== 'alle') {
        sjekk("tjenester ($gf): hver tjeneste er med i minst én pakke som vises", count(array_filter($rader, fn($t) => $t['antallPakker'] < 1)) === 0);
    }
    $r = hent('GET', '/api/rolleliste' . $qq);
    $rl = $r['json'];
    $grupper = array_count_values(array_map(fn($x) => (string) $x['gruppe'], $rl['roller'] ?? []));
    // «Data for» gjelder også rollene: Privatperson bare for privatpersoner, Enhetsregisteret og konkursbo bare for virksomheter
    $rolleGrupper = ['alle' => ['er' => 39, 'folkeregisteret' => 1, 'konkursbo' => 1], 'person' => ['folkeregisteret' => 1], 'virksomhet' => ['er' => 39, 'konkursbo' => 1]][$gf];
    $antR = array_sum($rolleGrupper);
    sjekk("rolleliste ($gf): status 200 og $antR roller som nøkkeltallet, bare de som gjelder", $r['status'] === 200
        && ($rl['antall']['roller'] ?? -1) === ($u['roller'] ?? -2) && count($rl['roller'] ?? []) === $antR
        && $grupper === $rolleGrupper && har_nokler($rl['roller'][0] ?? null, ['id', 'navn', 'beskrivelse', 'gruppe', 'visningskilde', 'antallPakker', 'antallPerKonkursbo']),
        json_encode([$rl['antall'] ?? null, $grupper]));
    $andre = $rl['andre'] ?? null;
    sjekk("rolleliste ($gf): vergemålsområdene og rollene i Digitalt dødsbo står for seg", is_array($andre)
        && array_count_values(array_column($andre, 'gruppe')) == ($gf === 'virksomhet' ? [] : ['vergemal' => 45, 'dodsbo' => 4]), json_encode(array_count_values(array_column($andre ?? [], 'gruppe'))));
    foreach ($gf === 'alle' ? array_filter($andre ?? [], fn($x) => in_array($x['id'], ['husbanken-bostotte', 'skatteetaten-innkreving', 'urn:domstolene:digitaltdodsbo:skifteattest'], true)) : [] as $x) {
        $n = $x['pakke'] !== null ? hent('GET', '/api/pakke/' . $x['pakke'])['json']['antall']['tjenester'] ?? -1 : hent('GET', '/api/rolle/' . rawurlencode($x['id']))['json']['antall']['direkteTilganger'] ?? -1;
        sjekk("rolleliste: {$x['navn']} har samme antall tjenester som siden sin", $x['antallTjenester'] === $n, json_encode([$x, $n]));
    }
}
$tjA = hent('GET', '/api/tjenester')['json'];
$navnT = array_column($tjA['eiere'] ?? [], 'navn');
$sortT = $navnT;
usort($sortT, fn($a, $b) => strcmp(strtr(mb_strtolower($a), ['æ' => '{', 'ø' => '|', 'å' => '}']), strtr(mb_strtolower($b), ['æ' => '{', 'ø' => '|', 'å' => '}'])));
sjekk('tjenester: gruppert per tjenesteeier i alfabetisk rekkefølge, 1 700 kan delegeres enkeltvis', $navnT === $sortT && ($tjA['antall']['enkeltvis'] ?? 0) === 1700);
$rlA = hent('GET', '/api/rolleliste')['json']['roller'] ?? [];
$perId = array_column($rlA, null, 'id');
sjekk('rolleliste: Enhetsregisteret først, så Privatperson og Konkursbo administrator; daglig leder gir 134 pakker, konkursbo 3 per bo',
    ($rlA[0]['gruppe'] ?? '') === 'er' && ($rlA[39]['id'] ?? '') === 'privatperson' && ($rlA[40]['id'] ?? '') === 'innbygger-konkursbo-administrator'
    && ($perId['daglig-leder']['antallPakker'] ?? 0) === 134 && ($perId['innbygger-konkursbo-administrator']['antallPerKonkursbo'] ?? 0) === 3,
    json_encode([$perId['daglig-leder'] ?? null, $perId['innbygger-konkursbo-administrator'] ?? null], JSON_UNESCAPED_UNICODE));
sjekk('rolleliste for=virksomhet: uten Privatperson, daglig leder gir fortsatt 134 pakker',
    (function () { $l = array_column(hent('GET', '/api/rolleliste?for=virksomhet')['json']['roller'] ?? [], null, 'id'); return !isset($l['privatperson']) && ($l['daglig-leder']['antallPakker'] ?? 0) === 134; })());
foreach (['/api/tjenester?for=xx' => 400, '/api/rolleliste?for=xx' => 400, '/api/tjenester/x' => 404, '/api/rolleliste/x' => 404, '/api/tjenester?for%5B%5D=person' => 400] as $sti => $kode) {
    sjekk("$sti gir $kode", hent('GET', $sti)['status'] === $kode);
}
$e1 = hent('GET', '/api/tjenester');
sjekk('tjenester: ETag og 304', isset($e1['hoder']['etag']) && hent('GET', '/api/tjenester', ['If-None-Match: ' . $e1['hoder']['etag']])['status'] === 304);

$t = hent('GET', '/api/tjeneste/ske-innrapportering-amelding')['json']['tjeneste'] ?? [];
sjekk('tjeneste: feltet enkeltvis og synlig', ($t['enkeltvis'] ?? null) === true && array_key_exists('synlig', $t));
$ikke = array_key_first(array_filter($a3, fn($t) => !$t['enkeltvis']));
sjekk('tjeneste som ikke kan delegeres enkeltvis: enkeltvis=false', (hent('GET', '/api/tjeneste/' . rawurlencode((string) $ikke))['json']['tjeneste']['enkeltvis'] ?? null) === false, (string) $ikke);
$pk = hent('GET', '/api/pakke/a-ordning')['json'];
$pk1 = hent('GET', '/api/pakke/a-ordning?enkeltvis=1')['json'];
$pk0 = hent('GET', '/api/pakke/a-ordning?enkeltvis=0')['json'];
sjekk('pakke: enkeltvis i tilgangene, og enkeltvis=1|0 deler dem', isset($pk['tilganger'][0]['tjeneste']['enkeltvis'])
    && count($pk1['tilganger']) + count($pk0['tilganger']) === count($pk['tilganger'])
    && count(array_filter($pk1['tilganger'], fn($x) => !$x['tjeneste']['enkeltvis'])) === 0);
$e1 = hent('GET', '/api/eier/skatteetaten?enkeltvis=1')['json'];
sjekk('eier: enkeltvis=1 gir bare tjenester som kan delegeres enkeltvis', count($e1['tjenester']) === ($ske['antall']['tjenester'] ?? -1)
    && count(array_filter($e1['tjenester'], fn($x) => !$x['enkeltvis'])) === 0);
$r1 = hent('GET', '/api/rolle/daglig-leder?enkeltvis=1')['json'];
sjekk('rolle: enkeltvis på direkte tilganger og filteret virker', count(array_filter($r1['direkteTilganger'] ?? [], fn($x) => !($x['tjeneste']['enkeltvis'] ?? false))) === 0
    && ($r1['antall']['direkteTilganger'] ?? 0) <= (hent('GET', '/api/rolle/daglig-leder')['json']['antall']['direkteTilganger'] ?? 0));
$s1 = hent('GET', '/api/sok?q=skatt&type=tjeneste&grense=200&enkeltvis=1')['json'];
sjekk('søk: tjenestetreff har enkeltvis, og enkeltvis=1 filtrerer', $s1 !== [] && count(array_filter($s1, fn($x) => ($x['enkeltvis'] ?? null) !== true)) === 0);
sjekk('ugyldig enkeltvis på andre ruter gir 400', hent('GET', '/api/pakke/a-ordning?enkeltvis=x')['status'] === 400 && hent('GET', '/api/sok?q=skatt&enkeltvis=2')['status'] === 400);
sjekk('Datakart: s.i har én markering per tjeneste som kan delegeres enkeltvis', (function () use ($tjE): bool {
    $k = hent('GET', '/api/kart')['json'];
    return isset($k['s']['i']) && is_string($k['s']['i']) && in_array($k['s']['i'][0], ['d', 'r'], true);
})());
sjekk('søk: pakker for privatperson har undertekst «Privatperson»', (function (): bool {
    foreach (hent('GET', '/api/sok?q=innbygger&type=pakke&grense=200')['json'] ?? [] as $x) {
        if (str_ends_with($x['undertekst'], '· Privatperson')) {
            return true;
        }
    }
    return false;
})());

echo "utfasede roller og tjenester er tatt ut (Altinn 2)\n";
$DATA = __DIR__ . '/../data';
$tj = json_decode((string) file_get_contents("$DATA/tjenester.json"), true);
$ro = json_decode((string) file_get_contents("$DATA/roller.json"), true);
$pa = json_decode((string) file_get_contents("$DATA/pakker.json"), true);
$ei = json_decode((string) file_get_contents("$DATA/eiere.json"), true);
$fj = json_decode((string) file_get_contents("$DATA/fjernede.json"), true);
sjekk('data/fjernede.json: 42 roller (41 Altinn 2-roller og den ukjente koden sens) og 1 378 tjenester', count($fj['roller'] ?? []) === 42
    && count($fj['tjenester'] ?? []) === 1378 && in_array('sens', $fj['roller'], true) && in_array('a0212', $fj['roller'], true)
    && in_array('app_brg_a2-2705-201511', $fj['tjenester'], true));
$utgatt = array_fill_keys(array_map('strval', array_merge($fj['roller'], $fj['tjenester'])), true);
sjekk('ingen av dem står i datafilene', array_filter(array_keys($tj), fn($id) => isset($utgatt[(string) $id])) === []
    && array_filter($ro, fn($x) => isset($utgatt[$x['id']])) === [] && array_filter($ro, fn($x) => $x['kilde'] === 'Altinn 2') === []);
// Kjent unntak: fritekst som tjenesteeieren selv har skrevet om en Altinn 3-tjeneste (ikke Altinn 2-data).
$UNNTAK = ['altinn-broker-test-resource-2' => 'Test-ressurs for Broker overgangsløsning mellom Altinn 2 og Altinn 3'];
$skitne = [];
foreach (scandir($DATA) as $f) {
    if (!str_ends_with($f, '.json') || $f === 'fjernede.json') {
        continue;
    }
    $t = str_replace($UNNTAK['altinn-broker-test-resource-2'], '', (string) file_get_contents("$DATA/$f"));
    if (preg_match('/.{0,30}(altinn\s?-?2|"altinn2"|migrert fra altinn|MigratedApp).{0,30}/iu', $t, $mm)) {
        $skitne[] = "$f: {$mm[0]}";
    }
}
sjekk('ingen datafil nevner Altinn 2 (utenom den kjente beskrivelsen)', $skitne === [], implode('; ', array_slice($skitne, 0, 5)));
/** Returnerer en beskrivelse av første spor av utfasede roller og tjenester i svaret, eller '' når det er rent. */
function utfaset_spor(array $r, array $utgatt, string $tillatt = ''): string
{
    $kropp = (string) $r['kropp'];
    if ($tillatt !== '') {
        $kropp = str_replace($tillatt, '', $kropp);
    }
    if (preg_match('/.{0,40}(altinn\s?-?2|migrert fra altinn).{0,40}/iu', $kropp, $m)) {
        return 'tekst: ' . $m[0];
    }
    $funnet = '';
    $gaa = function ($v) use (&$gaa, &$funnet, $utgatt) {
        if ($funnet !== '') {
            return;
        }
        if (is_string($v) && isset($utgatt[$v])) {
            $funnet = 'id: ' . $v;
        } elseif (is_array($v)) {
            foreach ($v as $k => $x) {
                if (is_string($k) && (isset($utgatt[$k]) || (str_starts_with($k, 'rolecode:') && isset($utgatt[strtolower(substr($k, 9))])))) {
                    $funnet = 'nøkkel: ' . $k;
                    return;
                }
                $gaa($x);
            }
        }
    };
    $gaa($r['json']);
    return $funnet;
}
$skitne = [];
$sjekkRen = function (string $sti, string $tillatt = '') use (&$skitne, $utgatt): void {
    $r = hent('GET', $sti);
    $spor = $r['status'] === 200 ? utfaset_spor($r, $utgatt, $tillatt) : 'status ' . $r['status'];
    if ($spor !== '') {
        $skitne[] = "$sti ($spor)";
    }
};
$sjekkRen('/api/meta');
$sjekkRen('/api/omrader');
foreach (['for=person', 'for=virksomhet'] as $q) {
    $sjekkRen("/api/meta?$q");
    $sjekkRen("/api/omrader?$q");
}
sjekk('meta og omrader', $skitne === [], implode('; ', array_slice($skitne, 0, 5)));
$skitne = [];
foreach ($pa as $x) {
    $sjekkRen('/api/pakke/' . rawurlencode($x['id']));
}
sjekk('alle ' . count($pa) . ' pakker', $skitne === [], implode('; ', array_slice($skitne, 0, 5)));
$skitne = [];
$n = 0;
foreach ($tj as $id => $x) {
    $n++;
    $sjekkRen('/api/tjeneste/' . rawurlencode((string) $id) . '?alle=1', $UNNTAK[$id] ?? '');
}
sjekk("alle $n tjenester med alle=1 (uten Altinn 2-referanser i raa og detaljer)", $n === 1986 && $skitne === [], implode('; ', array_slice($skitne, 0, 5)));
sjekk('kjent unntak: bare tjenesteeierens egen beskrivelse nevner Altinn 2', str_contains((string) hent('GET', '/api/tjeneste/altinn-broker-test-resource-2')['kropp'], 'Altinn 2'));
$skitne = [];
foreach ($ro as $x) {
    $sjekkRen('/api/rolle/' . rawurlencode($x['id']));
}
sjekk('alle ' . count($ro) . ' roller', count($ro) === 129 && $skitne === [], implode('; ', array_slice($skitne, 0, 5)));
sjekk('meta: rolletallet er antall roller som telles (telles = true)', (hent('GET', '/api/meta')['json']['antall']['roller'] ?? -1) === count(array_filter($ro, fn($x) => ($x['telles'] ?? null) === true)));
$skitne = [];
foreach ($ei as $x) {
    if ($x['tjenester'] === []) {
        $skitne[] = $x['id'] . ' uten tjenester';
    }
    $sjekkRen('/api/eier/' . rawurlencode($x['id']));
}
sjekk('alle ' . count($ei) . ' tjenesteeiere har tjenester og er rene', count($ei) === 82 && $skitne === [], implode('; ', array_slice($skitne, 0, 5)));
$skitne = [];
foreach (['altinn', 'altinn 2', 'altinn2', 'migrert', 'migrert fra altinn', 'a2', 'brg', 'skatt', 'regnskap', 'a0212', 'regna', 'revisor', 'mva', 'lønn', 'app_', 'sens'] as $q) {
    $sjekkRen('/api/sok?q=' . rawurlencode($q) . '&grense=200');
    foreach (['tjeneste', 'rolle', 'eier'] as $type) {
        $sjekkRen('/api/sok?q=' . rawurlencode($q) . "&type=$type&grense=200");
    }
}
sjekk('søk med ord som traff Altinn 2-tjenester og -roller', $skitne === [], implode('; ', array_slice($skitne, 0, 5)));
$skitne = [];
foreach (['', '?enkeltvis=0', '?enkeltvis=alle', '?enkeltvis=alle&for=person', '?enkeltvis=alle&q=altinn', '?enkeltvis=alle&q=migrert', '?enkeltvis=alle&eier=bronnoysundregistrene'] as $q) {
    $sjekkRen('/api/enkelttilganger' . $q);
}
foreach (['', '?for=person', '?for=virksomhet'] as $q) {
    $sjekkRen('/api/tjenester' . $q);
    $sjekkRen('/api/rolleliste' . $q);
}
sjekk('enkelttilganger (alle filtre)', $skitne === [], implode('; ', array_slice($skitne, 0, 5)));
$borte = [];
foreach (array_merge(array_map(fn($id) => "/api/rolle/$id", $fj['roller']), array_map(fn($i) => '/api/tjeneste/' . rawurlencode((string) $fj['tjenester'][$i]), range(0, count($fj['tjenester']) - 1, 25))) as $sti) {
    foreach (['', '?versjon=begge', '?a2=1'] as $q) {
        if (hent('GET', $sti . $q)['status'] !== 404) {
            $borte[] = $sti . $q;
        }
    }
}
sjekk('utfasede roller og tjenester gir 404, også med versjon=begge og a2=1', $borte === [], implode('; ', array_slice($borte, 0, 5)));
$r3 = hent('GET', '/api/tjeneste/skd-maskinportenschemaid-18?alle=1')['json']['raa']['post'] ?? [];
sjekk('raa: Altinn 2-referansene er tatt ut av posten', ($r3['identifier'] ?? '') === 'skd-maskinportenschemaid-18' && !isset($r3['resourceReferences']));

echo "kart (Datakart)\n";
/** Dekoder varint-strengene i kartdataene (5 bit per tegn i base64-alfabetet, fortsettelsesbit 32). */
/** Tjeneste-id-ene i /api/kart (id.s). */
function kart_dec_ids(array $k): array
{
    return array_values(array_filter($k['id']['s'] ?? [], 'is_string'));
}
function kart_dec(string $s): array
{
    $b64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    $ut = [];
    $v = 0;
    $sh = 0;
    for ($i = 0, $n = strlen($s); $i < $n; $i++) {
        $g = strpos($b64, $s[$i]);
        $v |= ($g & 31) << $sh;
        $sh += 5;
        if ($g < 32) {
            $ut[] = $v;
            $v = 0;
            $sh = 0;
        }
    }
    return $ut;
}
$k = hent('GET', '/api/kart');
$kj = $k['json'];
sjekk('status 200', $k['status'] === 200, (string) $k['status']);
sjekk('Content-Type JSON utf-8', ($k['hoder']['content-type'] ?? '') === 'application/json; charset=utf-8');
sjekk('Cache-Control og ETag', ($k['hoder']['cache-control'] ?? '') === 'public, max-age=300' && isset($k['hoder']['etag']));
// Apache med PHP-FPM (mod_proxy_fcgi) sender svaret uten Content-Length, selv om PHP setter hodet: chunked til
// HTTP/1.1-klienter, og med Connection: close til HTTP/1.0 (som denne testen). Det er lov; da er kroppen hel når
// forbindelsen lukkes. Står hodet, må det stemme.
$utenLengde = !isset($k['hoder']['content-length']) && (stripos((string) ($k['hoder']['transfer-encoding'] ?? ''), 'chunked') !== false
    || stripos((string) ($k['hoder']['connection'] ?? ''), 'close') !== false);
sjekk('Content-Length stemmer (eller er utelatt av webserveren)', $utenLengde || (int) ($k['hoder']['content-length'] ?? -1) === strlen((string) $k['kropp']));
sjekk('form (ett kart, uten Altinn 2-sone)', !isset($kj['nA3']) && !isset($kj['HB']) && har_nokler($kj, ['W', 'H', 'th', 'gr', 'reg', 's', 'ty', 'e', 'p', 'acts', 'x', 'rca', 'rd', 'rk', 'r', 'id', 'regd', 'regt', 'thg', 'tema']) && !isset($kj['ps'])
    && har_nokler($kj['s'] ?? null, ['n', 'xy', 't', 'e', 'ty']) && har_nokler($kj['id'] ?? null, ['s', 'p', 'e', 'r', 'th']));
$ns = count($kj['s']['n'] ?? []);
sjekk('1 986 tjenester, alle med plass i kartet', $ns === 1986 && count($kj['id']['s']) === $ns
    && count(kart_dec($kj['s']['xy'])) === 2 * $ns
    && array_filter(array_chunk(kart_dec($kj['s']['xy']), 2), fn($q) => $q[0] > $kj['W'] * 10 || $q[1] > $kj['H'] * 10) === []);
sjekk('id-listene har samme lengde som dataene', count($kj['id']['p']) === count($kj['p']) && count($kj['id']['e']) === count($kj['e'])
    && count($kj['id']['r']) === count($kj['r']) && count($kj['id']['th']) === count($kj['th']) && count($kj['regd']) === count($kj['reg'])
    && count($kj['regt']) === count($kj['reg']) && count($kj['thg']) === count($kj['th']));
sjekk('kjente fakta: pakken regnskapsforer-lonn og eieren skatteetaten finnes, 34 temafelt', in_array('regnskapsforer-lonn', $kj['id']['p'], true)
    && in_array('skatteetaten', $kj['id']['e'], true) && count($kj['reg']) === 34 && ($kj['tema']['antall'] ?? 0) === 34);
sjekk('ingen spor av utfasede valg (tekst, id-er, Altinn 2-sone, rolleflagg)', utfaset_spor($k, $utgatt, $UNNTAK['altinn-broker-test-resource-2']) === ''
    && !str_contains((string) $k['kropp'], '"altinn2"') && !in_array('Migrert app', $kj['ty'], true)
    && array_filter($kj['r'], fn($r) => ($r[3] & 1) === 1) === [] && !in_array('Altinn 2', $kj['rk'], true),
    utfaset_spor($k, $utgatt, $UNNTAK['altinn-broker-test-resource-2']));
// Rollene i kartet: roller i Enhetsregisteret, Privatperson, brukertypen og rollene i Digitalt dødsbo (med tjenester eller
// pakker), men ingen tekniske koblinger, koder i reglene, ER-relasjoner eller den interne Hovedadministrator-rollen.
$kr = array_combine($kj['id']['r'], array_map(fn($r) => $kj['rk'][$r[4]] ?? '', $kj['r']));
sjekk('kartet har Selvregistrert bruker og de fire rollene i Digitalt dødsbo (de har direkte tjenester), med visningskilden',
    ($kr['selvregistrert'] ?? '') === 'Brukertype i Altinn' && ($kr['urn:domstolene:digitaltdodsbo:skifteattest'] ?? '') === 'Domstolene / Digitalt dødsbo'
    && count(array_filter($kr, fn($k) => $k === 'Domstolene / Digitalt dødsbo')) === 4 && ($kr['daglig-leder'] ?? '') === 'Enhetsregisteret'
    && ($kr['privatperson'] ?? '') === 'Folkeregisteret', json_encode($kr, JSON_UNESCAPED_UNICODE));
sjekk('kartet har ingen skjulte koder (tekniske koblinger, koder i reglene, ER-relasjoner, den interne Hovedadministrator-rollen)',
    array_values(array_filter(array_keys($kr), fn($id) => !empty($rollerFil[$id]['skjult']))) === []
    && count(array_diff(array_unique(array_values($kr)), ['Enhetsregisteret', 'Folkeregisteret', 'Brukertype i Altinn', 'Domstolene / Digitalt dødsbo'])) === 0,
    json_encode(array_values(array_unique(array_values($kr))), JSON_UNESCAPED_UNICODE));
$pvK = array_map(fn($x) => [$kj['id']['p'][$x[0]] ?? '?', $x[1]], $kj['pv'] ?? []);
sjekk('kartet har vergemålsområdene til vergemålspakkene med tjenester (pv), og de stemmer med vergemalsomrade i pakkene',
    count($pvK) >= 1 && array_filter($pvK, fn($x) => ($pakkerFil[array_search($x[0], array_column($pakkerFil, 'id'), true)]['vergemalsomrade'] ?? '') !== $x[1]) === []
    && in_array(['vergemal-bank-representasjon-dagligbank', 'bank-representasjon-dagligbank'], $pvK, true), json_encode($pvK));
foreach (['sektor=offentlig', 'for=person', 'versjon=3', 'versjon=begge', 'versjon=2', 'a2=1', 'versjon=4'] as $q) {
    $x = hent('GET', "/api/kart?$q");
    sjekk("samme kart med $q", $x['status'] === 200 && $x['kropp'] === $k['kropp']);
}
$e = $k['hoder']['etag'] ?? '"x"';
$x = hent('GET', '/api/kart', ['If-None-Match: ' . $e]);
sjekk('304 ved If-None-Match', $x['status'] === 304 && ($x['kropp'] === '' || $x['kropp'] === false), (string) $x['status']);
sjekk('304 ved svak ETag og -gzip-hale', hent('GET', '/api/kart', ['If-None-Match: W/' . $e])['status'] === 304
    && hent('GET', '/api/kart', ['If-None-Match: ' . substr($e, 0, -1) . '-gzip"'])['status'] === 304);
sjekk('304 ved If-None-Match: *', hent('GET', '/api/kart', ['If-None-Match: *'])['status'] === 304);
$x = hent('HEAD', '/api/kart');
sjekk('HEAD gir 200 uten kropp', $x['status'] === 200 && ($x['kropp'] === '' || $x['kropp'] === false));
foreach (['for=xx', 'for=%3Cscript%3E', 'for[]=a'] as $q) {
    $x = hent('GET', "/api/kart?$q");
    sjekk("ugyldig $q gir 400", $x['status'] === 400 && ($x['json']['status'] ?? 0) === 400 && ($x['hoder']['cache-control'] ?? '') === 'no-store');
}
sjekk('/api/kart/x gir 404', hent('GET', '/api/kart/x')['status'] === 404);
sjekk('POST /api/kart gir 405', hent('POST', '/api/kart')['status'] === 405);
sjekk('data/kart.json er stengt', hent('GET', '/data/kart.json')['status'] === 403);

$x = hent('GET', '/api/endringer');
$kat = array_unique(array_column($x['json'] ?? [], 'kat'));
sjekk('endringskategori: «Under utvikling» og nytt navn har egne kategorier, og én linje med nytt navn og ny beskrivelse regnes som nytt navn', array_map(static fn($k, $t) => endringskategori(['kat' => $k, 'tekst' => $t]),
    ['status', 'status', 'tekst', 'tekst', 'ny'], ['Ny status: Under utvikling', 'Ny status: Fullført', 'Nytt navn (før: A). Ny beskrivelse', 'Ny beskrivelse', '']) === ['utvikling', 'status', 'navn', 'tekst', 'ny']);
sjekk('/api/endringer gir loggen med nyeste først', $x['status'] === 200 && count($x['json'] ?? []) > 0 && array_diff($kat, ['ny', 'borte', 'status', 'enkelt', 'pakker', 'tilgang', 'roller', 'eiere', 'tekst', 'utvikling', 'navn']) === []
    && array_column($x['json'], 'tid') === (static function (array $t) { rsort($t); return $t; })(array_column($x['json'], 'tid')), json_encode($kat));
$eierIder = array_merge(...array_map(static fn($e) => [$e['navn'] => $e['id']], hent('GET', '/api/tjenester')['json']['eiere']));
$nyMedPakke = array_values(array_filter($x['json'], static fn($e) => $e['kat'] === 'ny' && $e['ref'] !== []));
$gir = hent('GET', '/api/' . ($nyMedPakke[0]['ref'][0][0] ?? 'x') . '/' . rawurlencode($nyMedPakke[0]['ref'][0][1] ?? 'x'));
sjekk('/api/endringer: eieren har id, og en ny tjeneste har pakkene og rollene som gir den', $nyMedPakke !== [] && $gir['status'] === 200
    && array_filter($x['json'], static fn($e) => $e['eierId'] !== null && ($eierIder[$e['eier']] ?? null) !== $e['eierId']) === [], json_encode($nyMedPakke[0] ?? null));
$alleE = array_column($x['json'], 'id');
$persE = array_column(hent('GET', '/api/endringer?for=person')['json'], 'id');
$virkE = array_column(hent('GET', '/api/endringer?for=virksomhet')['json'], 'id');
$iPers = array_merge(...array_map(static fn($e) => array_column($e['tjenester'], 'id'), hent('GET', '/api/tjenester?for=person')['json']['eiere']));
$iVirk = array_merge(...array_map(static fn($e) => array_column($e['tjenester'], 'id'), hent('GET', '/api/tjenester?for=virksomhet')['json']['eiere']));
sjekk('/api/endringer følger «Data for»: tjenestene i gruppens pakker er med, begge utelater noe, og ingen endring faller ut av begge', array_diff(array_intersect($alleE, $iPers), $persE) === []
    && array_diff(array_intersect($alleE, $iVirk), $virkE) === [] && array_diff($alleE, $persE) !== [] && array_diff($alleE, $virkE) !== [] && array_diff($alleE, $persE, $virkE) === [], count($alleE) . ' ' . count($persE) . ' ' . count($virkE));
echo "malsystemer (Datakart: ArchiMate)\n";
// Målsystemene fra tjenesteregisteret (resourceReferences med typen ApplicationId eller MaskinportenScope) per tjeneste.
$x = hent('GET', '/api/malsystemer');
$ms = $x['json'] ?? [];
sjekk('/api/malsystemer gir 200 med antall og tjenester', $x['status'] === 200 && har_nokler($ms, ['antall', 'tjenester']) && array_keys($ms['antall'] ?? []) === ['tjenester', 'app', 'scope', 'uten'], json_encode($ms['antall'] ?? null));
$msTj = $ms['tjenester'] ?? [];
$msFeil = [];
$nApp = 0; $nScope = 0;
foreach ($msTj as $tid => $liste) {
    if (!is_array($liste) || !$liste) { $msFeil[] = "$tid: tom liste"; continue; }
    foreach ($liste as $m) {
        if (!in_array($m['type'] ?? '', ['ApplicationId', 'MaskinportenScope'], true) || trim((string) ($m['referanse'] ?? '')) === '' || array_keys($m) !== ['type', 'referanse']) $msFeil[] = "$tid: " . json_encode($m);
    }
    if (array_filter($liste, fn ($m) => $m['type'] === 'ApplicationId')) $nApp++;
    elseif (array_filter($liste, fn ($m) => $m['type'] === 'MaskinportenScope')) $nScope++;
}
sjekk('malsystemer: bare app-id og Maskinporten-scope, med referanse', $msFeil === [] && count($msTj) > 900, implode('; ', array_slice($msFeil, 0, 3)));
sjekk('malsystemer: antallet stemmer (1 986 tjenester; med app-id, med scope og uten)', ($ms['antall']['tjenester'] ?? 0) === 1986 && ($ms['antall']['app'] ?? 0) === $nApp && ($ms['antall']['scope'] ?? 0) === $nScope
    && $nApp + $nScope === count($msTj) && ($ms['antall']['uten'] ?? 0) === 1986 - count($msTj), json_encode([$ms['antall'] ?? null, $nApp, $nScope, count($msTj)]));
sjekk('malsystemer: et Maskinporten-scope (advokatregister-bulk)', ($msTj['advokatregister-bulk'] ?? null) === [['type' => 'MaskinportenScope', 'referanse' => 'altinn:dataaltinnno/advregbulk']], json_encode($msTj['advokatregister-bulk'] ?? null));
$kIds = array_flip(kart_dec_ids(hent('GET', '/api/kart')['json'] ?? []));
sjekk('malsystemer: alle tjenestene finnes i kartdataene', $kIds && !array_diff_key($msTj, $kIds), implode(', ', array_slice(array_keys(array_diff_key($msTj, $kIds)), 0, 3)));
sjekk('malsystemer: «Gjelder for» endrer ikke svaret (kartet filtrerer selv)', hent('GET', '/api/malsystemer?for=person')['kropp'] === $x['kropp'] && hent('GET', '/api/malsystemer?for=virksomhet')['kropp'] === $x['kropp']);
sjekk('malsystemer: status er bare utvikling og ut, for tjenester som finnes', count($ms['status'] ?? []) > 100 && !array_diff($ms['status'], ['utvikling', 'ut']) && !array_diff_key($ms['status'], $kIds), json_encode(array_count_values($ms['status'] ?? [])));
sjekk('malsystemer: ugyldig for= gir 400', hent('GET', '/api/malsystemer?for=barn')['status'] === 400);
sjekk('/api/malsystemer/x gir 404', hent('GET', '/api/malsystemer/x')['status'] === 404);
sjekk('POST /api/malsystemer gir 405', hent('POST', '/api/malsystemer')['status'] === 405);

echo "ruting og metoder\n";
$r = hent('POST', '/api/meta');
sjekk('POST gir 405', $r['status'] === 405 && ($r['json']['status'] ?? 0) === 405);
sjekk('405 har Allow', ($r['hoder']['allow'] ?? '') === 'GET, HEAD');
sjekk('DELETE gir 405', hent('DELETE', '/api/pakke/a-ordning')['status'] === 405);
sjekk('ukjent rute gir 404', hent('GET', '/api/finnes-ikke')['status'] === 404);
sjekk('?r= virker også', hent('GET', '/api/index.php?r=pakke/a-ordning')['json']['pakke']['id'] === 'a-ordning');
sjekk('verktoy/ er stengt', hent('GET', '/verktoy/bygg-data.php')['status'] === 403);
sjekk('verktoy/ er stengt (lib)', hent('GET', '/verktoy/bygg-data-lib.php')['status'] === 403);
// 403 fra Apache (api/.htaccess); router.php sender alt under /api til index.php, som svarer 404 for ukjent rute.
sjekk('api/oppdater.php kan ikke kalles direkte', in_array(hent('GET', '/api/oppdater.php')['status'], [403, 404], true));
sjekk('oppdateringssiden uten nøkkel gir 403', hent('GET', '/api/oppdater')['status'] === 403);
sjekk('data/ er stengt', hent('GET', '/data/meta.json')['status'] === 403);
sjekk('data/ er stengt også med //', hent('GET', '//data/meta.json')['status'] === 403);

echo "navn, logo, slagord og bunntekst (index.html, favicon, tekstfiler)\n";
$BUNN = 'tilganger.no er et privat initiativ fra Magne Haagen Grøtting. Tjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.';
$BUNN_HTML = '#privat initiativ fra <a (class="ekstern" )?href="https://magnehg\.no" target="_blank" rel="noopener">Magne Haagen Grøtting<.*</a>\.</p>\s*<p>Tjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet\.</p>#u';
$r = hent('GET', '/');
$html = $r['kropp'];
sjekk('index.html: <title> med «tilganger.no»', $r['status'] === 200 && (bool) preg_match('#<title>tilganger.no – [^<]+</title>#u', $html));
sjekk('index.html: meta description med slagordet', (bool) preg_match('#<meta name="description" content="Skaper oversikt over virksomhetens Altinn-tilganger. tilganger.no #u', $html));
sjekk('index.html: logoen (aria-hidden, alle delene) og navnet ved siden av, ikke gamle logoer', har_logo($html)
    && (bool) preg_match('#<svg aria-hidden="true" class="merke-logo"#', $html) && str_contains($html, '<span class="merke-navn">tilganger<span>.no</span></span>'));
sjekk('index.html: favicon i SVG', (bool) preg_match('#<link rel="icon" href="[^"]*assets/favicon\.svg\?v=4" type="image/svg\+xml">#', $html));
sjekk('index.html: bunnteksten står i HTML-en (vises også før skriptet har kjørt og på feilsider)', (bool) preg_match($BUNN_HTML, $html));
sjekk('index.html: ingen «Datanavigator» eller «navigatoren»', stripos($html, 'datanavigator') === false && !str_contains($html, 'navigatoren'));
$db = hent('GET', '/assets/delingsbilde.png');
sjekk('delingsbildet: PNG på 1200 × 630, og og:image peker på det', $db['status'] === 200 && str_contains($db['hoder']['content-type'] ?? '', 'image/png')
    && array_slice(getimagesizefromstring($db['kropp'] ?? '') ?: [], 0, 2) === [1200, 630] && str_contains($html, '<meta property="og:image" content="https://tilganger.no/assets/delingsbilde.png?v=2">'));
sjekk('favicon.ico i webroten (nettlesere uten støtte for SVG-ikon)', hent('GET', '/favicon.ico')['status'] === 200);
$f = hent('GET', '/assets/favicon.svg');
sjekk('favicon.svg: 200, SVG med logoen', $f['status'] === 200 && str_contains($f['hoder']['content-type'] ?? '', 'svg') && str_contains($f['kropp'], '<svg')
    && str_contains($f['kropp'], 'M32 48L13.81 37.5L32 27L50.19 37.5L32 37.5Z') && str_contains($f['kropp'], '#d97827') && str_contains($f['kropp'], '#6cb9ac'));
$NAVDIR = dirname(__DIR__);
$synlig = '';
foreach (['assets/app.js', 'assets/kart.js', 'assets/roller.js', 'assets/roller-tekster.js', 'api/roller.php'] as $fil) {
    $t = (string) file_get_contents("$NAVDIR/$fil");
    // tekniske navn (formatnavn, miljøvariabel, konstanter, midlertidige mapper) er unntatt
    $t = preg_replace('/datanavigator\.egen-rolle\.v1|DATANAVIGATOR_[A-Z_]+|datanavigator-[a-z-]+:?/', '', $t);
    if (stripos($t, 'datanavigator') !== false || preg_match('/(?<![\w-])navigatoren/u', $t)) {
        $synlig .= " $fil";
    }
}
sjekk('ingen «Datanavigator» eller «navigatoren» i tekstene (app, kart, roller, e-post)', $synlig === '', $synlig);
$rt = (string) file_get_contents("$NAVDIR/assets/roller-tekster.js");
sjekk('roller-tekster.js: navn, slagord og bunntekst', str_contains($rt, "app: 'tilganger.no'") && str_contains($rt, "slagord: 'Skaper oversikt over virksomhetens Altinn-tilganger'") && str_contains($rt, "bunntekst: '$BUNN'"));
$gammel = (string) file_get_contents(dirname($NAVDIR) . '/index.html');
sjekk('gammel oversikt: navn, logo (også som favicon), slagord og bunntekst', str_contains($gammel, '<span class="merke-navn">tilganger.no</span>') && har_logo($gammel)
    && str_contains($gammel, 'M32 48L13.81 37.5L32 27L50.19 37.5L32 37.5Z')
    && str_contains($gammel, 'Skaper oversikt over virksomhetens Altinn-tilganger') && (bool) preg_match($BUNN_HTML, $gammel));

echo "sikkerhetshoder (CSP m.fl. i .htaccess, nginx.conf.eksempel og router.php)\n";
// Fasiten er navigator/.htaccess. nginx-eksemplet og utviklingsserveren skal ha de samme hodene med samme verdi.
$ht = (string) file_get_contents("$NAVDIR/.htaccess");
$ngx = (string) file_get_contents("$NAVDIR/nginx.conf.eksempel");
$rtr = (string) file_get_contents("$NAVDIR/router.php");
preg_match_all('/^\s*Header always set ([A-Za-z-]+) "((?:[^"\\\\]|\\\\.)*)"/m', $ht, $m, PREG_SET_ORDER);
$hoderHt = [];
foreach ($m as $x) {
    $hoderHt[$x[1]] = $x[2];
}
unset($hoderHt['Strict-Transport-Security']); // bare på HTTPS; står i vhost-fila og nginx-eksemplet
$csp = $hoderHt['Content-Security-Policy'] ?? '';
$html = (string) file_get_contents("$NAVDIR/index.html");
preg_match_all('~<script>(.*?)</script>~s', $html, $sk);
$hasher = array_map(fn($t) => "'sha256-" . base64_encode(hash('sha256', $t, true)) . "'", $sk[1]);
sjekk('index.html har ett innebygd skript (temaet settes før første tegning)', count($hasher) === 1, (string) count($hasher));
sjekk('CSP i .htaccess har hashen av det innebygde skriptet i index.html', $hasher !== [] && array_filter($hasher, fn($h) => !str_contains($csp, $h)) === [],
    'riktig hash: ' . implode(' ', $hasher) . ' – bytt den i .htaccess, nginx.conf.eksempel og router.php');
sjekk("CSP: script-src uten 'unsafe-inline' og 'unsafe-eval', frame-ancestors 'none', object-src 'none'", $csp !== ''
    && !preg_match("/script-src[^;]*'unsafe-(inline|eval)'/", $csp) && str_contains($csp, "frame-ancestors 'none'") && str_contains($csp, "object-src 'none'"), $csp);
sjekk('.htaccess sender www til adressen uten www', (bool) preg_match('#RewriteCond %\{HTTP_HOST\} \^www\\\\\.\(\.\+\)\$ \[NC\]\n\s*RewriteRule \^ https://%1%\{REQUEST_URI\} \[R=301#', $ht));
sjekk('.htaccess har CSP, nosniff, X-Frame-Options, Referrer-Policy, Permissions-Policy og COOP', count(array_intersect(array_keys($hoderHt),
    ['Content-Security-Policy', 'X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Permissions-Policy', 'Cross-Origin-Opener-Policy'])) === 6, implode(', ', array_keys($hoderHt)));
foreach ($hoderHt as $navn => $verdi) {
    sjekk("nginx.conf.eksempel har $navn som i .htaccess", str_contains($ngx, "add_header $navn \"$verdi\" always;"));
    sjekk("router.php har $navn som i .htaccess", str_contains($rtr, "'$navn' => " . (str_contains($verdi, "'") ? "\"$verdi\"" : "'$verdi'")));
}
sjekk('HSTS i ett år i vhost-fila og nginx-eksemplet', str_contains((string) file_get_contents("$NAVDIR/apache-vhost.conf.eksempel"), 'Strict-Transport-Security "max-age=31536000"')
    && str_contains($ngx, 'add_header Strict-Transport-Security "max-age=31536000" always;'));
$side = hent('GET', '/');
sjekk('siden serveres med CSP og de andre hodene som i .htaccess', array_filter($hoderHt, fn($v, $k) => ($side['hoder'][strtolower($k)] ?? null) !== $v, ARRAY_FILTER_USE_BOTH) === [],
    json_encode(array_intersect_key($side['hoder'], array_change_key_case($hoderHt))));
if (str_starts_with($BASIS, 'https://')) {
    sjekk('HSTS på HTTPS', (bool) preg_match('/max-age=(\d+)/', $side['hoder']['strict-transport-security'] ?? '', $hs) && (int) $hs[1] >= 31536000);
}

echo "\n$ok ok, $feil feil\n";
exit($feil === 0 ? 0 : 1);
