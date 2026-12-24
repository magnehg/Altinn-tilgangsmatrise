<?php
/**
 * Tester Navigatøren-API-et over HTTP.
 * Start først utviklingsserveren fra repoet:
 *   php -S 127.0.0.1:8765 -t navigator navigator/router.php
 * og kjør så:
 *   php navigator/verktoy/test-api.php [basis-URL]      (standard http://127.0.0.1:8765)
 * Søk på titlene til alle Altinn 2-roller og et utvalg Altinn 2-tjenester gir ingen Altinn 2-treff i standardmodus (søk og enkelttilganger).
 * Dekker også navn («Navigatøren»), logoen «Grønn rute», favicon, slagord og bunntekst i index.html og tekstfilene, og /api/kart (Datakart): form, standard uten Altinn 2-spor, versjon=begge med, ETag/304 og 400.
 * Avslutter med kode 0 når alt er grønt, ellers 1.
 */
declare(strict_types=1);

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

/** Logoen «Grønn rute»: alle seks delene (bunn, startstrek, startpunkt, rute, mål, målpunkt) og ingen klasser fra kompass- eller fjell-logoen. */
function har_logo(string $html): bool
{
    foreach (['bunn', 'start', 'startpunkt', 'rute', 'mal', 'malpunkt'] as $del) {
        if (!str_contains($html, 'class="merke-' . $del . '"')) {
            return false;
        }
    }
    return !preg_match('/merke-(fjell|sjo|skive|nord|sor|strek|ramme|nav)\b(?!n)/', $html);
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
sjekk('standard: 46 områder, 223 pakker, 1 986 tjenester, 128 roller (uten Altinn 2 og den ukjente koden sens)', ($m['antall']['omrader'] ?? 0) === 46 && ($m['antall']['pakker'] ?? 0) === 223
    && ($m['antall']['tjenester'] ?? 0) === 3364 - 1378 && ($m['antall']['roller'] ?? 0) === 170 - 41 - 1);
sjekk('standard: ingen altinn2-tellere i meta', !isset($m['antall']['altinn2Roller']) && !isset($m['antall']['altinn2Tjenester']) && !isset($m['antall']['altinn2Enkelttilganger']));
sjekk('standard: 1 699 enkelttilganger i meta og utvalg', ($m['antall']['enkelttilganger'] ?? 0) === 1699 && ($m['utvalg']['enkelttilganger'] ?? 0) === 1699,
    json_encode([$m['antall']['enkelttilganger'] ?? null, $m['utvalg']['enkelttilganger'] ?? null]));
$mb = hent('GET', '/api/meta?versjon=begge')['json'];
sjekk('versjon=begge: 3 364 tjenester, 41 Altinn 2-roller og 1 378 Altinn 2-tjenester', ($mb['antall']['tjenester'] ?? 0) === 3364
    && ($mb['antall']['altinn2Roller'] ?? 0) === 41 && ($mb['antall']['altinn2Tjenester'] ?? 0) === 1378);
sjekk('11 temaer med petrol først', count($m['temaer'] ?? []) === 11 && ($m['temaer'][0]['id'] ?? '') === 'petrol'
    && ($m['temaer'][1]['id'] ?? '') === 'petrol-graa' && in_array('skog', array_column($m['temaer'], 'id'), true)
    && in_array('fjord', array_column($m['temaer'], 'id'), true));
sjekk('standardTema petrol', ($m['standardTema'] ?? '') === 'petrol');
sjekk('kildebeskrivelser for 6 endepunkter', count($m['kildebeskrivelser'] ?? []) === 6 && har_nokler($m['kildebeskrivelser'][0], ['url', 'beskrivelse']));
sjekk('kjente mangler: 126 uten regler, 0 uten eier', ($m['kjenteMangler']['tjenesterUtenRegler'] ?? -1) === 126 && ($m['kjenteMangler']['tjenesterUtenEier'] ?? -1) === 0);
sjekk('standard: kjente mangler uten Altinn 2 (ingen tjenester bare i pakke-API-et)', ($m['kjenteMangler']['tjenesterBareIPakkeApi'] ?? -1) === 0
    && ($mb['kjenteMangler']['tjenesterBareIPakkeApi'] ?? 0) === 1105);
sjekk('utvalg (standard: versjon 3, alle pakker)', !isset($m['utvalg']['sektor']) && har_nokler($m['utvalg'] ?? null, ['versjon', 'for', 'omrader', 'pakker', 'tjenester', 'tjenesterIPakker', 'pakketilganger', 'roller'])
    && $m['utvalg']['versjon'] === '3' && $m['utvalg']['pakker'] === 223 && $m['utvalg']['tjenester'] === 3364 - 1378 && $m['utvalg']['roller'] === 170 - 41 - 1);
$mv = hent('GET', '/api/meta?versjon=begge')['json']['utvalg'] ?? [];
sjekk('utvalg versjon=begge teller alt', ($mv['tjenester'] ?? 0) === 3364 && ($mv['roller'] ?? 0) === 170);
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
sjekk('versjon=begge: tjenestene har feltet altinn2', har_nokler(hent('GET', '/api/pakke/a-ordning?versjon=begge')['json']['tilganger'][0]['tjeneste'] ?? null, ['altinn2']));
sjekk('a-ordning har 8 tjenester uten a2', ($p['antall']['tjenester'] ?? 0) === 8 && count($p['tilganger'] ?? []) === 8);
sjekk('a-ordning: 11 roller, 21 tilganger', ($p['antall']['roller'] ?? 0) === 11 && ($p['antall']['tilganger'] ?? 0) === 21);
sjekk('daglig-leder gir a-ordning', in_array('daglig-leder', array_column($p['roller'] ?? [], 'id'), true));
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
sjekk('eier Skatteetaten', ($t['eier']['id'] ?? '') === 'skatteetaten');
sjekk('gis av roller', count($t['gisAv']['roller'] ?? []) >= 1 && har_nokler($t['gisAv']['roller'][0], ['id', 'navn', 'kilde', 'handlinger']));
$tv = hent('GET', '/api/tjeneste/ske-innrapportering-amelding?for=virksomhet')['json'];
$tp = hent('GET', '/api/tjeneste/ske-innrapportering-amelding?for=person')['json'];
sjekk('for= filtrerer gisAv.pakker (6 virksomhet + 1 person)', count($tv['gisAv']['pakker']) === 6 && count($tp['gisAv']['pakker']) === 1);
sjekk('ukjent tjeneste gir 404', hent('GET', '/api/tjeneste/finnes_ikke_123')['status'] === 404);

echo "Altinn 2\n";
$a2id = null;
$alle = hent('GET', '/api/sok?q=altinn&type=tjeneste&a2=1&grense=200')['json'];
foreach ($alle as $x) {
    $d = hent('GET', '/api/tjeneste/' . rawurlencode($x['id']) . '?a2=1')['json'];
    if ($d['tjeneste']['altinn2'] ?? false) {
        $a2id = $x['id'];
        break;
    }
}
sjekk('fant en Altinn 2-tjeneste via søk med a2=1', $a2id !== null);
$utenA2 = hent('GET', '/api/sok?q=' . rawurlencode((string) $a2id) . '&type=tjeneste')['json'];
sjekk('Altinn 2-tjenesten skjules i søk uten a2', !in_array($a2id, array_column($utenA2, 'id'), true));
$r = hent('GET', '/api/rolle/a0212?versjon=begge');
sjekk('Altinn 2-rolle kan slås opp direkte med versjon=begge', $r['status'] === 200 && ($r['json']['rolle']['altinn2'] ?? false) === true);
sjekk('Altinn 2-rolle gir 404 uten versjon', hent('GET', '/api/rolle/a0212')['status'] === 404);
sjekk('Altinn 2-tjeneste gir 404 uten versjon, 200 med a2=1 og versjon=2', hent('GET', '/api/tjeneste/' . rawurlencode((string) $a2id))['status'] === 404
    && hent('GET', '/api/tjeneste/' . rawurlencode((string) $a2id) . '?a2=1')['status'] === 200
    && hent('GET', '/api/tjeneste/' . rawurlencode((string) $a2id) . '?versjon=2')['status'] === 200);

echo "rolle\n";
$r = hent('GET', '/api/rolle/daglig-leder');
$ro = $r['json'];
sjekk('status 200', $r['status'] === 200);
sjekk('form', har_nokler($ro, ['rolle', 'pakker', 'direkteTilganger', 'antall']));
sjekk('daglig-leder gir pakken a-ordning', in_array('a-ordning', array_column($ro['pakker'] ?? [], 'id'), true));
sjekk('direkte tilganger begrenset til 500', count($ro['direkteTilganger']) <= 500 && $ro['antall']['direkteTilganger'] >= count($ro['direkteTilganger']));
$m500 = hent('GET', '/api/rolle/daglig-leder?a2=1')['json'];
sjekk('a2=1 gir flere direkte tilganger', $m500['antall']['direkteTilganger'] >= $ro['antall']['direkteTilganger']);
sjekk('ukjent rolle gir 404', hent('GET', '/api/rolle/ingen-slik-rolle')['status'] === 404);

echo "eier\n";
$r = hent('GET', '/api/eier/skatteetaten');
$e = $r['json'];
sjekk('status 200', $r['status'] === 200);
sjekk('form', har_nokler($e, ['eier', 'tjenester']) && har_nokler($e['tjenester'][0] ?? null, ['id', 'tittel', 'antallPakker']));
sjekk('standard: ingen tellere av skjulte tjenester', !isset($e['antall']['skjulte']) && !isset($e['antall']['skjulteAltinn2'])
    && $e['eier']['antallTjenester'] === $e['antall']['tjenester']);
sjekk('Skatteetaten har org.nr.', ($e['eier']['orgnr'] ?? '') === '974761076', (string) ($e['eier']['orgnr'] ?? ''));
sjekk('A-melding i eierlisten med 7 pakker og enkeltvis', in_array(['id' => 'ske-innrapportering-amelding', 'tittel' => 'Innrapportering A-melding', 'enkeltvis' => true, 'antallPakker' => 7], $e['tjenester'], true));
sjekk('ukjent eier gir 404', hent('GET', '/api/eier/ingen-slik-eier')['status'] === 404);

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
$s = hent('GET', '/api/sok?q=skatt&grense=3')['json'];
sjekk('grense virker', count($s) === 3);
sjekk('for kort søk gir 400', hent('GET', '/api/sok?q=a')['status'] === 400);
sjekk('ugyldig grense gir 400', hent('GET', '/api/sok?q=skatt&grense=abc')['status'] === 400);
sjekk('id med linjeskift på slutten gir 400', hent('GET', '/api/pakke/a-ordning%0A')['status'] === 400);
$t = hent('GET', '/api/tjeneste/asf_5299_1')['json'];
sjekk('tjeneste uten eiernavn i kilden får eier via orgkode', ($t['eier']['id'] ?? null) === 'altinn-sentralforvaltning', json_encode($t['eier'] ?? null, JSON_UNESCAPED_UNICODE));
sjekk('ugyldig type gir 400', hent('GET', '/api/sok?q=skatt&type=tull')['status'] === 400);

echo "versjon (Tillegg 1)\n";
sjekk('ugyldig versjon gir 400', hent('GET', '/api/omrader?versjon=4')['status'] === 400);
sjekk('ugyldig versjon gir 400 også på meta og sok', hent('GET', '/api/meta?versjon=x')['status'] === 400 && hent('GET', '/api/sok?q=skatt&versjon=x')['status'] === 400);
sjekk('parameter som liste gir 400', hent('GET', '/api/omrader?versjon%5B%5D=2')['status'] === 400 && hent('GET', '/api/omrader?for%5B%5D=a')['status'] === 400);
sjekk('ugyldig alle= og a2= gir 400', hent('GET', '/api/tjeneste/ske-innrapportering-amelding?alle=x')['status'] === 400 && hent('GET', '/api/omrader?a2=tull')['status'] === 400);
sjekk('a2=1 er alias for versjon=begge', hent('GET', '/api/omrader?a2=1')['kropp'] === hent('GET', '/api/omrader?versjon=begge')['kropp']);
sjekk('versjon=3 er standard', hent('GET', '/api/omrader?versjon=3')['kropp'] === hent('GET', '/api/omrader')['kropp']);
$o2 = hent('GET', '/api/omrader?versjon=2')['json'];
$p2 = array_merge(...array_map(fn($o) => $o['pakker'], $o2));
sjekk('versjon=2 skjuler pakker og områder uten Altinn 2-tjenester', count($o2) === 10 && count($p2) === 19
    && count(array_filter($p2, fn($p) => $p['antallTjenester'] < 1)) === 0, count($o2) . '/' . count($p2));
$pk = hent('GET', '/api/pakke/regnskapsforer-lonn?versjon=2')['json'];
sjekk('versjon=2: pakken viser bare Altinn 2-tjenester og -roller', count($pk['tilganger']) > 0
    && count(array_filter($pk['tilganger'], fn($t) => !$t['tjeneste']['altinn2'])) === 0
    && count(array_filter($pk['roller'], fn($r) => !$r['altinn2'])) === 0);
$a3 = hent('GET', '/api/pakke/regnskapsforer-lonn?versjon=3')['json'];
$ab = hent('GET', '/api/pakke/regnskapsforer-lonn?versjon=begge')['json'];
sjekk('versjon 2 + 3 = begge (tjenester i pakke)', $pk['antall']['tjenester'] + $a3['antall']['tjenester'] === $ab['antall']['tjenester']);
$s2 = hent('GET', '/api/sok?q=altinn&type=tjeneste&versjon=2&grense=200')['json'];
$alleA2 = true;
foreach (array_slice($s2, 0, 5) as $x) {
    $alleA2 = $alleA2 && (hent('GET', '/api/tjeneste/' . rawurlencode($x['id']) . '?versjon=2')['json']['tjeneste']['altinn2'] ?? false);
}
sjekk('versjon=2 i søk gir bare Altinn 2-tjenester', count($s2) > 0 && $alleA2);
sjekk('versjon=2 finner Altinn 2-rolle i søk, versjon=3 ikke',
    in_array('a0212', array_column(hent('GET', '/api/sok?q=a0212&type=rolle&versjon=2')['json'], 'id'), true)
    && !in_array('a0212', array_column(hent('GET', '/api/sok?q=a0212&type=rolle&versjon=3')['json'], 'id'), true));
$r2 = hent('GET', '/api/rolle/daglig-leder?versjon=2')['json']['antall']['direkteTilganger'];
$r3 = hent('GET', '/api/rolle/daglig-leder?versjon=3')['json']['antall']['direkteTilganger'];
$rb = hent('GET', '/api/rolle/daglig-leder?versjon=begge')['json']['antall']['direkteTilganger'];
sjekk('rolle: direkte tilganger versjon 2 + 3 = begge', $r2 > 0 && $r2 + $r3 === $rb, "$r2 + $r3 / $rb");
$e2 = hent('GET', '/api/eier/skatteetaten?versjon=2')['json'];
sjekk('eier: versjon=2 viser bare Altinn 2-tjenester', count($e2['tjenester']) > 0 && count(array_filter($e2['tjenester'], fn($t) => !$t['altinn2'])) === 0
    && har_nokler($e2['antall'], ['skjulte', 'skjulteAltinn2']));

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
sjekk('status på norsk', ($fd['status']['tekst'] ?? '') === 'Ferdig');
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
sjekk('alle=1 gir alle regler', ($ra['regler']['accesspackage:a-ordning'] ?? []) === ['read', 'subscribe', 'write'] && isset($ra['regler']['rolecode:knuf']));
$r = hent('GET', '/api/tjeneste/app_brg_a2-2705-201511?alle=1&versjon=begge')['json'];
$fd = array_column($r['detaljer'] ?? [], null, 'felt');
sjekk('tjeneste bare i pakke-API-et: detaljer derfra', ($r['detaljkilde'] ?? '') === 'pakke-API' && ($fd['resourceType']['tekst'] ?? '') === 'Migrert Altinn 2-tjeneste'
    && ($fd['hasCompetentAuthority']['verdi']['orgnr'] ?? '') === '974760673' && ($r['raa']['post']['refId'] ?? '') === 'app_brg_a2-2705-201511');
sjekk('andre subjekter i reglene (org:)', ($fd['regler']['etikett'] ?? '') === 'Andre subjekter i reglene' && in_array(['Tjenesteeier (orgkode)', 'brg', 'Slett, Les'], $fd['regler']['verdi']['rader'] ?? [], true));
$fd = array_column(hent('GET', '/api/tjeneste/digdir-restanser-skatteetaten')['json']['detaljer'] ?? [], null, 'felt');
sjekk('andre subjekter: tilgangsliste', in_array(['Tilgangsliste', 'digdir:ebevis-samtykke-tilgang', 'Be om samtykke'], $fd['regler']['verdi']['rader'] ?? [], true), json_encode($fd['regler'] ?? null, JSON_UNESCAPED_UNICODE));
$fd = array_column(hent('GET', '/api/tjeneste/asf_5299_1')['json']['detaljer'] ?? [], null, 'felt');
sjekk('samtykketekst som lesbar tekst uten HTML', str_contains($fd['consentText']['verdi'] ?? '', '• Skatt') && !str_contains($fd['consentText']['verdi'] ?? '<', '<'));
sjekk('standard: ingen Altinn 2-referanser i tabellen', !isset($fd['resourceReferences']) || count(array_filter($fd['resourceReferences']['verdi']['rader'], fn($r) => $r[0] === 'Altinn 2')) === 0);
$fd = array_column(hent('GET', '/api/tjeneste/asf_5299_1?versjon=begge')['json']['detaljer'] ?? [], null, 'felt');
sjekk('versjon=begge: referanser som tabell (Altinn 2 tjenestekode)', in_array(['Altinn 2', 'Altinn 2 tjenestekode', '5299'], $fd['resourceReferences']['verdi']['rader'] ?? [], true));
sjekk('alle=1 gir ulik ETag', hent('GET', '/api/tjeneste/asf_5299_1')['hoder']['etag'] !== hent('GET', '/api/tjeneste/asf_5299_1?alle=1')['hoder']['etag']);

echo "enkelttilganger\n";
$DATA = __DIR__ . '/../data';
$tjE = json_decode((string) file_get_contents("$DATA/tjenester.json"), true);
$a3 = array_filter($tjE, fn($t) => !$t['altinn2']);
sjekk('alle tjenester har feltet enkeltvis (bool)', count(array_filter($tjE, fn($t) => !is_bool($t['enkeltvis'] ?? null))) === 0);
sjekk('datafila: 1 699 av 1 986 Altinn 3-tjenester kan delegeres enkeltvis, 1 643 også synlige',
    count(array_filter($a3, fn($t) => $t['enkeltvis'])) === 1699 && count(array_filter($a3, fn($t) => $t['enkeltvis'] && $t['synlig'] === true)) === 1643);
$x = hent('GET', '/api/enkelttilganger');
$et = $x['json'];
sjekk('status 200 og form', $x['status'] === 200 && har_nokler($et, ['filter', 'antall', 'eiere']) && har_nokler($et['eiere'][0] ?? null, ['id', 'navn', 'tjenester'])
    && har_nokler($et['eiere'][0]['tjenester'][0] ?? null, ['id', 'tittel', 'type', 'enkeltvis', 'synlig', 'gjelderFor', 'antallPakker']));
$alleT = array_merge(...array_map(fn($g) => $g['tjenester'], $et['eiere'] ?? [['tjenester' => []]]));
sjekk('standard enkeltvis=1: 1 699 tjenester, alle enkeltvis, 287 ikke', ($et['antall']['tjenester'] ?? 0) === 1699 && count($alleT) === 1699
    && count(array_filter($alleT, fn($t) => $t['enkeltvis'] !== true)) === 0 && ($et['antall']['ikkeEnkeltvis'] ?? 0) === 287, json_encode($et['antall'] ?? null));
$navn = array_column($et['eiere'] ?? [], 'navn');
$sortert = $navn;
usort($sortert, fn($a, $b) => strcmp(strtr(mb_strtolower($a), ['æ' => '{', 'ø' => '|', 'å' => '}']), strtr(mb_strtolower($b), ['æ' => '{', 'ø' => '|', 'å' => '}'])));
sjekk('gruppert per tjenesteeier i alfabetisk rekkefølge, hver eier én gang', $navn === $sortert && count($navn) === count(array_unique($navn)) && count($navn) === ($et['antall']['eiere'] ?? -1));
sjekk('enkeltvis=0 gir de 287 som ikke kan delegeres enkeltvis', (hent('GET', '/api/enkelttilganger?enkeltvis=0')['json']['antall']['tjenester'] ?? 0) === 287);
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
$vp = hent('GET', '/api/enkelttilganger?for=person')['json']['antall']['tjenester'] ?? 0;
$vv = hent('GET', '/api/enkelttilganger?for=virksomhet')['json']['antall']['tjenester'] ?? 0;
$uten = count(array_filter($a3, fn($t) => $t['enkeltvis'] && ($t['gjelderFor'] ?? []) === []));
sjekk('for=person/virksomhet følger availableForType; tjenester uten den er med i begge', $vp < 1699 && $vv < 1699 && $vp >= $uten && $vv >= $uten && $vp + $vv >= 1699,
    "$vp / $vv / uten $uten");
sjekk('meta utvalg følger for= (som /api/enkelttilganger)', (hent('GET', '/api/meta?for=person')['json']['utvalg']['enkelttilganger'] ?? -1) === $vp);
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
$mb = hent('GET', '/api/meta?versjon=begge')['json'];
sjekk('versjon=begge: meta har enkelttilganger med Altinn 2 (3 019, 1 320 Altinn 2)', ($mb['antall']['enkelttilganger'] ?? 0) === 3019 && ($mb['antall']['altinn2Enkelttilganger'] ?? 0) === 1320);
sjekk('versjon=begge: /api/enkelttilganger tar med Altinn 2', (hent('GET', '/api/enkelttilganger?versjon=begge')['json']['antall']['tjenester'] ?? 0) === 3019);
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

echo "ingen spor av Altinn 2 i standardsvar\n";
// Samme definisjon som API-et: feltet altinn2 i datafilene (se toppen av api/index.php).
$DATA = __DIR__ . '/../data';
$tj = json_decode((string) file_get_contents("$DATA/tjenester.json"), true);
$ro = json_decode((string) file_get_contents("$DATA/roller.json"), true);
$pa = json_decode((string) file_get_contents("$DATA/pakker.json"), true);
$ei = json_decode((string) file_get_contents("$DATA/eiere.json"), true);
$a2ider = [];
foreach ($tj as $id => $x) {
    if ($x['altinn2']) {
        $a2ider[(string) $id] = true;
    }
}
foreach ($ro as $x) {
    if ($x['altinn2']) {
        $a2ider[$x['id']] = true;
    }
}
// Ukjente rollekoder (kilde «Ukjent») som bare finnes på grunn av Altinn 2-tjenester (ingen pakker, alle direkte regler gjelder Altinn 2-tjenester),
// f.eks. den ukjente koden «sens». API-et skjuler dem i standardmodus; de regnes her som Altinn 2-id-er.
$tg = json_decode((string) file_get_contents("$DATA/tilganger.json"), true);
$rolleTj = [];
foreach ($tg as $tid => $m) {
    foreach (array_keys($m) as $k) {
        if (str_starts_with($k, 'rolle:')) {
            $rolleTj[substr($k, 6)][] = (string) $tid;
        }
    }
}
$a2avledet = [];
foreach ($ro as $x) {
    $tids = $rolleTj[$x['id']] ?? [];
    if (!$x['altinn2'] && $x['kilde'] === 'Ukjent' && ($x['pakker'] ?? []) === [] && $tids !== []
        && array_filter($tids, fn($t) => !($tj[$t]['altinn2'] ?? false)) === []) {
        $a2avledet[$x['id']] = true;
        $a2ider[$x['id']] = true;
    }
}
// Kjent unntak: fritekst som tjenesteeieren selv har skrevet om en Altinn 3-tjeneste (ikke Altinn 2-data).
$UNNTAK = ['altinn-broker-test-resource-2' => 'Test-ressurs for Broker overgangsløsning mellom Altinn 2 og Altinn 3'];
/** Returnerer en beskrivelse av første spor av Altinn 2 i svaret, eller '' når det er rent. */
function a2_spor(array $r, array $a2ider, string $tillatt = ''): string
{
    $kropp = (string) $r['kropp'];
    if ($tillatt !== '') {
        $kropp = str_replace($tillatt, '', $kropp);
    }
    if (preg_match('/.{0,40}altinn\s?-?2.{0,40}/iu', $kropp, $m)) {
        return 'tekst: ' . $m[0];
    }
    $funnet = '';
    $gaa = function ($v) use (&$gaa, &$funnet, $a2ider) {
        if ($funnet !== '') {
            return;
        }
        if (is_string($v) && isset($a2ider[$v])) {
            $funnet = 'id: ' . $v;
        } elseif (is_array($v)) {
            foreach ($v as $k => $x) {
                if (is_string($k) && str_starts_with($k, 'rolecode:') && isset($a2ider[strtolower(substr($k, 9))])) {
                    $funnet = 'regel: ' . $k;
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
$sjekkRen = function (string $sti, string $tillatt = '') use (&$skitne, $a2ider): void {
    $r = hent('GET', $sti);
    $spor = $r['status'] === 200 ? a2_spor($r, $a2ider, $tillatt) : 'status ' . $r['status'];
    if ($spor !== '') {
        $skitne[] = "$sti ($spor)";
    }
};
$sjekkRen('/api/meta');
$sjekkRen('/api/omrader');
foreach (['sektor=offentlig', 'for=person', 'for=virksomhet'] as $q) {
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
    if (!$x['altinn2']) {
        $n++;
        $sjekkRen('/api/tjeneste/' . rawurlencode((string) $id) . '?alle=1', $UNNTAK[$id] ?? '');
    }
}
sjekk("alle $n tjenester med alle=1 (Altinn 2-referanser fjernet fra raa)", $skitne === [], implode('; ', array_slice($skitne, 0, 5)));
$skitne = [];
foreach (array_slice(array_keys($UNNTAK), 0, 1) as $id) {
    $sjekkRen('/api/tjeneste/' . rawurlencode($id), $UNNTAK[$id]);
}
sjekk('kjent unntak: bare tjenesteeierens egen beskrivelse nevner Altinn 2', $skitne === [] && str_contains((string) hent('GET', '/api/tjeneste/altinn-broker-test-resource-2')['kropp'], 'Altinn 2'));
$skitne = [];
$n = 0;
foreach ($ro as $x) {
    if (!$x['altinn2'] && !isset($a2avledet[$x['id']])) {
        $n++;
        $sjekkRen('/api/rolle/' . rawurlencode($x['id']));
    }
}
sjekk("alle $n roller", $skitne === [], implode('; ', array_slice($skitne, 0, 5)));
$avOk = $a2avledet !== [];
foreach (array_keys($a2avledet) as $rid) {
    $avOk = $avOk && hent('GET', '/api/rolle/' . rawurlencode($rid))['status'] === 404
        && hent('GET', '/api/rolle/' . rawurlencode($rid) . '?versjon=begge')['status'] === 200;
}
sjekk('roller som bare finnes på grunn av Altinn 2 (' . implode(', ', array_keys($a2avledet)) . ') gir 404 i standardmodus, 200 med versjon=begge', $avOk);
sjekk('meta: rolletallet er antall roller som vises', (hent('GET', '/api/meta')['json']['antall']['roller'] ?? -1) === $n);
$skitne = [];
$borte = 0;
foreach ($ei as $x) {
    $harA3 = count(array_filter($x['tjenester'], fn($t) => !$tj[$t]['altinn2'])) > 0;
    if ($harA3) {
        $sjekkRen('/api/eier/' . rawurlencode($x['id']));
    } else {
        $borte += hent('GET', '/api/eier/' . rawurlencode($x['id']))['status'] === 404 ? 1 : 0;
        $skitne = hent('GET', '/api/eier/' . rawurlencode($x['id']) . '?versjon=begge')['status'] === 200 ? $skitne : [...$skitne, $x['id'] . ' med versjon=begge'];
    }
}
sjekk('alle eiere; eiere med bare Altinn 2-tjenester gir 404 (' . $borte . ')', $skitne === [] && $borte > 0, implode('; ', array_slice($skitne, 0, 5)));
$skitne = [];
foreach (['altinn', 'altinn 2', 'altinn2', 'migrert', 'migrert fra altinn', 'a2', 'brg', 'skatt', 'regnskap', 'a0212', 'regna', 'revisor', 'mva', 'lønn', 'app_', 'sens'] as $q) {
    $sjekkRen('/api/sok?q=' . rawurlencode($q) . '&grense=200');
    foreach (['tjeneste', 'rolle', 'eier'] as $type) {
        $sjekkRen('/api/sok?q=' . rawurlencode($q) . "&type=$type&grense=200");
    }
}
sjekk('søk med ord som treffer Altinn 2-tjenester og -roller', $skitne === [], implode('; ', array_slice($skitne, 0, 5)));
// Søk på selve titlene: alle Altinn 2-roller og hver 12. Altinn 2-tjeneste. Ingen treff skal være Altinn 2 når det er av,
// og med versjon=begge skal søket finne elementet (kontroll av at søket faktisk treffer).
$a2tj = array_keys(array_filter($tj, fn($t) => $t['altinn2']));
$a2ro = array_values(array_filter($ro, fn($x) => $x['altinn2'] || isset($a2avledet[$x['id']])));
$prover = [];
foreach ($a2ro as $x) {
    $prover[] = ['rolle', $x['id'], $x['navn']];
}
foreach ($a2tj as $i => $tid) {
    if ($i % 12 === 0) {
        $prover[] = ['tjeneste', (string) $tid, $tj[$tid]['tittel']];
    }
}
$lekker = [];
$funnet = 0;
foreach ($prover as [$typ, $id, $tittel]) {
    $q = rawurlencode(mb_substr($tittel, 0, 100));
    foreach (hent('GET', "/api/sok?q=$q&grense=200")['json'] ?? [] as $t) {
        if (($t['type'] === 'tjeneste' && ($tj[$t['id']]['altinn2'] ?? false)) || ($t['type'] === 'rolle' && in_array($t['id'], array_column($a2ro, 'id'), true))) {
            $lekker[] = "«{$tittel}» → {$t['type']} {$t['id']}";
        }
    }
    if ($typ === 'tjeneste') {
        foreach (hent('GET', "/api/enkelttilganger?enkeltvis=alle&q=$q")['json']['eiere'] ?? [] as $g) {
            foreach ($g['tjenester'] as $t) {
                if ($tj[$t['id']]['altinn2'] ?? false) {
                    $lekker[] = "enkelttilganger «{$tittel}» → {$t['id']}";
                }
            }
        }
    }
    $funnet += in_array($id, array_column(hent('GET', "/api/sok?q=$q&type=$typ&grense=200&versjon=begge")['json'] ?? [], 'id'), true) ? 1 : 0;
}
sjekk('søk på titlene til ' . count($prover) . ' Altinn 2-roller og -tjenester treffer ikke Altinn 2 når det er av (søk og enkelttilganger)', $lekker === [], implode('; ', array_slice($lekker, 0, 5)));
sjekk('… og med versjon=begge finner søket dem (' . $funnet . ' av ' . count($prover) . ')', $funnet === count($prover));
$skitne = [];
foreach (['', '?enkeltvis=0', '?enkeltvis=alle', '?enkeltvis=alle&for=person', '?enkeltvis=alle&q=altinn', '?enkeltvis=alle&q=migrert', '?enkeltvis=alle&eier=bronnoysundregistrene'] as $q) {
    $sjekkRen('/api/enkelttilganger' . $q);
}
sjekk('enkelttilganger (alle filtre)', $skitne === [], implode('; ', array_slice($skitne, 0, 5)));
sjekk('Altinn 2-id-er gir 404 i standardmodus', hent('GET', '/api/tjeneste/app_brg_a2-2705-201511')['status'] === 404 && hent('GET', '/api/rolle/regna')['status'] === 404);

echo "Altinn 2-innhold når det bes om (versjon=begge)\n";
$har = fn(string $sti) => a2_spor(hent('GET', $sti), $a2ider) !== '';
sjekk('meta', $har('/api/meta?versjon=begge'));
sjekk('pakke', $har('/api/pakke/regnskapsforer-lonn?versjon=begge'));
sjekk('tjeneste (Altinn 2-tjeneste og Altinn 3-tjeneste med Altinn 2-referanser i raa)', $har('/api/tjeneste/app_brg_a2-2705-201511?versjon=begge')
    && $har('/api/tjeneste/skd-maskinportenschemaid-18?versjon=begge&alle=1'));
sjekk('rolle', $har('/api/rolle/a0212?versjon=begge') && $har('/api/rolle/daglig-leder?versjon=begge'));
sjekk('eier', $har('/api/eier/skatteetaten?versjon=begge'));
sjekk('søk', $har('/api/sok?q=altinn&versjon=begge&grense=200') && $har('/api/sok?q=a0212&versjon=begge'));
sjekk('enkelttilganger', $har('/api/enkelttilganger?versjon=begge&enkeltvis=alle'));
$rb = hent('GET', '/api/tjeneste/skd-maskinportenschemaid-18?versjon=begge&alle=1')['json']['raa']['post'] ?? [];
$r3 = hent('GET', '/api/tjeneste/skd-maskinportenschemaid-18?alle=1')['json']['raa']['post'] ?? [];
sjekk('raa: uendret med versjon=begge, uten Altinn 2-referanser i standardmodus', count($rb['resourceReferences'] ?? []) === 4 && !isset($r3['resourceReferences'])
    && array_diff_key($rb, ['resourceReferences' => 1]) === $r3);

echo "kart (Datakart)\n";
/** Dekoder varint-strengene i kartdataene (5 bit per tegn i base64-alfabetet, fortsettelsesbit 32). */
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
sjekk('Content-Length stemmer', (int) ($k['hoder']['content-length'] ?? -1) === strlen((string) $k['kropp']));
sjekk('form', har_nokler($kj, ['nA3', 'W', 'H', 'th', 'gr', 'reg', 's', 'ty', 'e', 'p', 'acts', 'x', 'rca', 'rd', 'rk', 'r', 'id', 'regd', 'regt', 'thg', 'tema']) && !isset($kj['ps'])
    && har_nokler($kj['s'] ?? null, ['n', 'xy', 't', 'e', 'ty']) && har_nokler($kj['id'] ?? null, ['s', 'p', 'e', 'r', 'th']));
$ns = count($kj['s']['n'] ?? []);
sjekk('standard: 1 986 tjenester, alle med plass i hovedkartet', $ns === 3364 - 1378 && ($kj['nA3'] ?? 0) === $ns && count($kj['id']['s']) === $ns
    && count(kart_dec($kj['s']['xy'])) === 2 * $ns
    && array_filter(array_chunk(kart_dec($kj['s']['xy']), 2), fn($q) => $q[0] > $kj['W'] * 10 || $q[1] > $kj['H'] * 10) === []);
sjekk('id-listene har samme lengde som dataene', count($kj['id']['p']) === count($kj['p']) && count($kj['id']['e']) === count($kj['e'])
    && count($kj['id']['r']) === count($kj['r']) && count($kj['id']['th']) === count($kj['th']) && count($kj['regd']) === count($kj['reg'])
    && count($kj['regt']) === count($kj['reg']) && count($kj['thg']) === count($kj['th']));
sjekk('kjente fakta: pakken regnskapsforer-lonn og eieren skatteetaten finnes, 34 temafelt', in_array('regnskapsforer-lonn', $kj['id']['p'], true)
    && in_array('skatteetaten', $kj['id']['e'], true) && count($kj['reg']) === 34 && ($kj['tema']['antall'] ?? 0) === 34);
sjekk('standard: ingen Altinn 2-spor (tekst, id-er, Altinn 2-sone, rolleflagg)', a2_spor($k, $a2ider, $UNNTAK['altinn-broker-test-resource-2']) === ''
    && !isset($kj['HB']) && !str_contains((string) $k['kropp'], '"altinn2"') && !in_array('Migrert app', $kj['ty'], true)
    && array_filter($kj['r'], fn($r) => ($r[3] & 1) === 1) === [] && !in_array('Altinn 2', $kj['rk'], true),
    a2_spor($k, $a2ider, $UNNTAK['altinn-broker-test-resource-2']));
foreach (['sektor=offentlig', 'for=person', 'versjon=3'] as $q) {
    $x = hent('GET', "/api/kart?$q");
    sjekk("standard også med $q (samme innhold)", $x['status'] === 200 && $x['kropp'] === $k['kropp']);
}
$kb = hent('GET', '/api/kart?versjon=begge');
$kbj = $kb['json'];
sjekk('versjon=begge: 3 364 tjenester med Altinn 2-sonen', $kb['status'] === 200 && count($kbj['s']['n'] ?? []) === 3364 && ($kbj['nA3'] ?? 0) === 3364 - 1378
    && isset($kbj['HB']) && count($kbj['id']['s']) === 3364);
sjekk('versjon=begge: Altinn 2-innhold', a2_spor($kb, $a2ider) !== '' && array_filter($kbj['r'], fn($r) => ($r[3] & 1) === 1) !== []);
sjekk('Altinn 3-plassene er de samme i begge svarene', array_slice(kart_dec($kbj['s']['xy']), 0, 2 * $ns) === kart_dec($kj['s']['xy'])
    && array_slice($kbj['id']['s'], 0, $ns) === $kj['id']['s'] && $kbj['regd'] === $kj['regd']);
sjekk('versjon=2 og a2=1 gir det samme som versjon=begge', hent('GET', '/api/kart?versjon=2')['kropp'] === $kb['kropp']
    && hent('GET', '/api/kart?a2=1')['kropp'] === $kb['kropp']);
sjekk('ulik ETag for standard og begge', ($k['hoder']['etag'] ?? '') !== ($kb['hoder']['etag'] ?? ''));
$e = $k['hoder']['etag'] ?? '"x"';
$x = hent('GET', '/api/kart', ['If-None-Match: ' . $e]);
sjekk('304 ved If-None-Match', $x['status'] === 304 && ($x['kropp'] === '' || $x['kropp'] === false), (string) $x['status']);
sjekk('304 ved svak ETag og -gzip-hale', hent('GET', '/api/kart', ['If-None-Match: W/' . $e])['status'] === 304
    && hent('GET', '/api/kart', ['If-None-Match: ' . substr($e, 0, -1) . '-gzip"'])['status'] === 304);
sjekk('304 ved If-None-Match: *', hent('GET', '/api/kart', ['If-None-Match: *'])['status'] === 304);
sjekk('standard-ETag gir 200 for versjon=begge', hent('GET', '/api/kart?versjon=begge', ['If-None-Match: ' . $e])['status'] === 200);
$x = hent('HEAD', '/api/kart');
sjekk('HEAD gir 200 uten kropp', $x['status'] === 200 && ($x['kropp'] === '' || $x['kropp'] === false));
foreach (['versjon=4', 'versjon=x', 'versjon[]=2', 'a2=2', 'for=xx', 'for=%3Cscript%3E'] as $q) {
    $x = hent('GET', "/api/kart?$q");
    sjekk("ugyldig $q gir 400", $x['status'] === 400 && ($x['json']['status'] ?? 0) === 400 && ($x['hoder']['cache-control'] ?? '') === 'no-store');
}
sjekk('/api/kart/x gir 404', hent('GET', '/api/kart/x')['status'] === 404);
sjekk('POST /api/kart gir 405', hent('POST', '/api/kart')['status'] === 405);
sjekk('data/kart.json er stengt', hent('GET', '/data/kart.json')['status'] === 403);

echo "ruting og metoder\n";
$r = hent('POST', '/api/meta');
sjekk('POST gir 405', $r['status'] === 405 && ($r['json']['status'] ?? 0) === 405);
sjekk('405 har Allow', ($r['hoder']['allow'] ?? '') === 'GET, HEAD');
sjekk('DELETE gir 405', hent('DELETE', '/api/pakke/a-ordning')['status'] === 405);
sjekk('ukjent rute gir 404', hent('GET', '/api/finnes-ikke')['status'] === 404);
sjekk('?r= virker også', hent('GET', '/api/index.php?r=pakke/a-ordning')['json']['pakke']['id'] === 'a-ordning');
sjekk('verktoy/ er stengt', hent('GET', '/verktoy/bygg-data.py')['status'] === 403);
sjekk('data/ er stengt', hent('GET', '/data/meta.json')['status'] === 403);
sjekk('data/ er stengt også med //', hent('GET', '//data/meta.json')['status'] === 403);

echo "navn, logo, slagord og bunntekst (index.html, favicon, tekstfiler)\n";
$BUNN = 'Navigatøren er et privat initiativ uten tilknytning til Altinn eller Digitaliseringsdirektoratet.';
$r = hent('GET', '/');
$html = $r['kropp'];
sjekk('index.html: <title> med «Navigatøren»', $r['status'] === 200 && (bool) preg_match('#<title>Navigatøren – [^<]+</title>#u', $html));
sjekk('index.html: meta description med slagordet', (bool) preg_match('#<meta name="description" content="Skaper oversikt over virksomhetens Altinn-tilganger. Navigatøren #u', $html));
sjekk('index.html: logoen «Grønn rute» (aria-hidden, alle seks deler) og navnet ved siden av, ikke gamle logoer', har_logo($html)
    && (bool) preg_match('#<svg aria-hidden="true" class="merke-logo"#', $html) && str_contains($html, '<span class="merke-navn">Navigatøren</span>'));
sjekk('index.html: favicon i SVG', str_contains($html, '<link rel="icon" href="assets/favicon.svg" type="image/svg+xml">'));
sjekk('index.html: bunnteksten står i HTML-en (vises også før skriptet har kjørt og på feilsider)', str_contains($html, ">$BUNN</p>"));
sjekk('index.html: ingen «Datanavigator» eller «navigatoren»', stripos($html, 'datanavigator') === false && !str_contains($html, 'navigatoren'));
$f = hent('GET', '/assets/favicon.svg');
sjekk('favicon.svg: 200, SVG med logoen «Grønn rute» (grønn rute, kobberfarget mål)', $f['status'] === 200 && str_contains($f['hoder']['content-type'] ?? '', 'svg') && str_contains($f['kropp'], '<svg')
    && str_contains($f['kropp'], 'M18 17L46 47') && str_contains($f['kropp'], '#5fb0a3') && str_contains($f['kropp'], '#c9822f'));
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
sjekk('roller-tekster.js: navn, slagord og bunntekst', str_contains($rt, "app: 'Navigatøren'") && str_contains($rt, "slagord: 'Skaper oversikt over virksomhetens Altinn-tilganger'") && str_contains($rt, "bunntekst: '$BUNN'"));
$gammel = (string) file_get_contents(dirname($NAVDIR) . '/index.html');
sjekk('gammel oversikt: navn, logo (også som favicon), slagord og bunntekst', str_contains($gammel, '<span class="merke-navn">Navigatøren</span>') && har_logo($gammel)
    && str_contains($gammel, "M18 17L46 47' stroke='%235fb0a3'")
    && str_contains($gammel, 'Skaper oversikt over virksomhetens Altinn-tilganger') && str_contains($gammel, ">$BUNN</p>"));

echo "\n$ok ok, $feil feil\n";
exit($feil === 0 ? 0 : 1);
