<?php
/**
 * Tester Datanavigator-API-et over HTTP.
 * Start først utviklingsserveren fra repoet:
 *   php -S 127.0.0.1:8765 -t navigator navigator/router.php
 * og kjør så:
 *   php navigator/verktoy/test-api.php [basis-URL]      (standard http://127.0.0.1:8765)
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
sjekk('46 områder, 223 pakker, 3 364 tjenester', ($m['antall']['omrader'] ?? 0) === 46 && ($m['antall']['pakker'] ?? 0) === 223 && ($m['antall']['tjenester'] ?? 0) === 3364);
sjekk('41 Altinn 2-roller og 1 378 Altinn 2-tjenester', ($m['antall']['altinn2Roller'] ?? 0) === 41 && ($m['antall']['altinn2Tjenester'] ?? 0) === 1378);
sjekk('11 temaer med petrol først', count($m['temaer'] ?? []) === 11 && ($m['temaer'][0]['id'] ?? '') === 'petrol'
    && ($m['temaer'][1]['id'] ?? '') === 'petrol-graa' && in_array('skog', array_column($m['temaer'], 'id'), true)
    && in_array('fjord', array_column($m['temaer'], 'id'), true));
sjekk('standardTema petrol', ($m['standardTema'] ?? '') === 'petrol');
sjekk('kildebeskrivelser for 6 endepunkter', count($m['kildebeskrivelser'] ?? []) === 6 && har_nokler($m['kildebeskrivelser'][0], ['url', 'beskrivelse']));
sjekk('kjente mangler: 126 uten regler, 0 uten eier', ($m['kjenteMangler']['tjenesterUtenRegler'] ?? -1) === 126 && ($m['kjenteMangler']['tjenesterUtenEier'] ?? -1) === 0);
sjekk('utvalg (standard: versjon 3, begge sektorer)', har_nokler($m['utvalg'] ?? null, ['versjon', 'sektor', 'for', 'omrader', 'pakker', 'tjenester', 'tjenesterIPakker', 'pakketilganger', 'roller'])
    && $m['utvalg']['versjon'] === '3' && $m['utvalg']['pakker'] === 223 && $m['utvalg']['tjenester'] === 3364 - 1378 && $m['utvalg']['roller'] === 170 - 41);
$mv = hent('GET', '/api/meta?versjon=begge')['json']['utvalg'] ?? [];
sjekk('utvalg versjon=begge teller alt', ($mv['tjenester'] ?? 0) === 3364 && ($mv['roller'] ?? 0) === 170);
$mv = hent('GET', '/api/meta?sektor=offentlig')['json']['utvalg'] ?? [];
sjekk('utvalg sektor=offentlig: 179 pakker (103 offentlige + 76 person)', ($mv['pakker'] ?? 0) === 179, json_encode($mv));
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
    && har_nokler($p['tilganger'][0]['tjeneste'] ?? null, ['id', 'tittel', 'eier', 'eierId', 'altinn2']));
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
sjekk('form', har_nokler($t, ['tjeneste', 'eier', 'gisAv']) && har_nokler($t['tjeneste'], ['id', 'tittel', 'beskrivelse', 'eier', 'eierId', 'type', 'altinn2', 'lenke', 'altinnApp', 'gjelderFor']));
sjekk('gis av 7 pakker', count($t['gisAv']['pakker'] ?? []) === 7, (string) count($t['gisAv']['pakker'] ?? []));
sjekk('pakkene har handlinger og område', har_nokler($t['gisAv']['pakker'][0] ?? null, ['id', 'navn', 'omrade', 'handlinger']));
sjekk('eier Skatteetaten', ($t['eier']['id'] ?? '') === 'skatteetaten');
sjekk('gis av roller', count($t['gisAv']['roller'] ?? []) >= 1 && har_nokler($t['gisAv']['roller'][0], ['id', 'navn', 'kilde', 'altinn2', 'handlinger']));
$tv = hent('GET', '/api/tjeneste/ske-innrapportering-amelding?for=virksomhet')['json'];
$tp = hent('GET', '/api/tjeneste/ske-innrapportering-amelding?for=person')['json'];
sjekk('for= filtrerer gisAv.pakker (6 virksomhet + 1 person)', count($tv['gisAv']['pakker']) === 6 && count($tp['gisAv']['pakker']) === 1);
sjekk('ukjent tjeneste gir 404', hent('GET', '/api/tjeneste/finnes_ikke_123')['status'] === 404);

echo "Altinn 2\n";
$a2id = null;
$alle = hent('GET', '/api/sok?q=altinn&type=tjeneste&a2=1&grense=200')['json'];
foreach ($alle as $x) {
    $d = hent('GET', '/api/tjeneste/' . rawurlencode($x['id']))['json'];
    if ($d['tjeneste']['altinn2'] ?? false) {
        $a2id = $x['id'];
        break;
    }
}
sjekk('fant en Altinn 2-tjeneste via søk med a2=1', $a2id !== null);
$utenA2 = hent('GET', '/api/sok?q=' . rawurlencode((string) $a2id) . '&type=tjeneste')['json'];
sjekk('Altinn 2-tjenesten skjules i søk uten a2', !in_array($a2id, array_column($utenA2, 'id'), true));
$r = hent('GET', '/api/rolle/a0212');
sjekk('Altinn 2-rolle kan slås opp direkte', $r['status'] === 200 && ($r['json']['rolle']['altinn2'] ?? false) === true);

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
sjekk('form', har_nokler($e, ['eier', 'tjenester']) && har_nokler($e['tjenester'][0] ?? null, ['id', 'tittel', 'altinn2', 'antallPakker']));
sjekk('Skatteetaten har org.nr.', ($e['eier']['orgnr'] ?? '') === '974761076', (string) ($e['eier']['orgnr'] ?? ''));
sjekk('A-melding i eierlisten med 7 pakker', in_array(['id' => 'ske-innrapportering-amelding', 'tittel' => 'Innrapportering A-melding', 'altinn2' => false, 'antallPakker' => 7], $e['tjenester'], true));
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
sjekk('parameter som liste gir 400', hent('GET', '/api/omrader?versjon%5B%5D=2')['status'] === 400 && hent('GET', '/api/omrader?sektor%5B%5D=a')['status'] === 400);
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
    $alleA2 = $alleA2 && (hent('GET', '/api/tjeneste/' . rawurlencode($x['id']))['json']['tjeneste']['altinn2'] ?? false);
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

echo "sektor (Tillegg 1)\n";
sjekk('ugyldig sektor gir 400 på alle ruter', hent('GET', '/api/omrader?sektor=kommune')['status'] === 400
    && hent('GET', '/api/pakke/a-ordning?sektor=x')['status'] === 400 && hent('GET', '/api/tjeneste/ske-innrapportering-amelding?sektor=x')['status'] === 400
    && hent('GET', '/api/sok?q=skatt&sektor=x')['status'] === 400 && hent('GET', '/api/rolle/daglig-leder?sektor=x')['status'] === 400);
sjekk('sektor=begge er standard', hent('GET', '/api/omrader?sektor=begge')['kropp'] === hent('GET', '/api/omrader')['kropp']);
$p = hent('GET', '/api/pakke/skogbruk')['json']['pakke'] ?? [];
sjekk('skogbruk er privat', ($p['sektor'] ?? null) === ['privat']);
sjekk('kommuneoverlege er offentlig', (hent('GET', '/api/pakke/kommuneoverlege')['json']['pakke']['sektor'] ?? null) === ['offentlig']);
sjekk('Person-pakker har ingen sektor', (hent('GET', '/api/pakke/innbygger-arbeidsliv')['json']['pakke']['sektor'] ?? null) === []);
foreach (['offentlig' => 179, 'privat' => 218] as $sek => $forventet) {
    $os = hent('GET', '/api/omrader?sektor=' . $sek)['json'];
    $ps = array_merge(...array_map(fn($o) => $o['pakker'], $os));
    sjekk("sektor=$sek: $forventet pakker, alle med sektoren eller uten sektor", count($ps) === $forventet
        && count(array_filter($ps, fn($x) => $x['sektor'] !== [] && !in_array($sek, $x['sektor'], true))) === 0
        && count(array_filter($os, fn($o) => $o['pakker'] === [])) === 0, (string) count($ps));
}
$ids = array_column(array_merge(...array_map(fn($o) => $o['pakker'], hent('GET', '/api/omrader?sektor=offentlig')['json'])), 'id');
sjekk('sektor=offentlig skjuler skogbruk, viser kommuneoverlege', !in_array('skogbruk', $ids, true) && in_array('kommuneoverlege', $ids, true));
sjekk('sektor=privat skjuler kommuneoverlege i søk', !in_array('kommuneoverlege', array_column(hent('GET', '/api/sok?q=kommuneoverlege&sektor=privat')['json'], 'id'), true)
    && in_array('kommuneoverlege', array_column(hent('GET', '/api/sok?q=kommuneoverlege&sektor=offentlig')['json'], 'id'), true));
$t = hent('GET', '/api/tjeneste/ske-innrapportering-amelding?sektor=offentlig')['json'];
sjekk('tjeneste: gisAv.pakker har sektor og filtreres', count($t['gisAv']['pakker']) === 7 && har_nokler($t['gisAv']['pakker'][0], ['sektor']));
sjekk('rolle: pakker filtreres på sektor', count(hent('GET', '/api/rolle/daglig-leder?sektor=offentlig')['json']['pakker']) < count(hent('GET', '/api/rolle/daglig-leder')['json']['pakker']));

echo "tjenestedetaljer (Tillegg 2)\n";
$r = hent('GET', '/api/tjeneste/ske-innrapportering-amelding');
$d = $r['json']['detaljer'] ?? [];
sjekk('detaljer er en ordnet liste med felt, etikett, type, verdi', is_array($d) && array_is_list($d) && count($d) >= 15 && har_nokler($d[0], ['felt', 'etikett', 'type', 'verdi']));
$felt = array_column($d, 'felt');
sjekk('rekkefølge: tittel, id, beskrivelse, hva tilgangen gir, eier, type, status, gjelder for', array_slice($felt, 0, 8) === ['title', 'identifier', 'description', 'rightDescription', 'hasCompetentAuthority', 'resourceType', 'status', 'availableForType'], implode(',', $felt));
$fd = array_column($d, null, 'felt');
sjekk('etiketter på norsk', ($fd['rightDescription']['etikett'] ?? '') === 'Hva tilgangen gir' && ($fd['delegable']['etikett'] ?? '') === 'Kan delegeres');
sjekk('type på norsk', ($fd['resourceType']['tekst'] ?? '') === 'Generisk tilgangsressurs' && ($fd['resourceType']['verdi']['kode'] ?? '') === 'GenericAccessResource');
sjekk('status på norsk', ($fd['status']['tekst'] ?? '') === 'Ferdig');
sjekk('gjelder for på norsk', ($fd['availableForType']['tekst'] ?? '') === 'Person, Virksomhet, Konkursbo');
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
$r = hent('GET', '/api/tjeneste/app_brg_a2-2705-201511?alle=1')['json'];
$fd = array_column($r['detaljer'] ?? [], null, 'felt');
sjekk('tjeneste bare i pakke-API-et: detaljer derfra', ($r['detaljkilde'] ?? '') === 'pakke-API' && ($fd['resourceType']['tekst'] ?? '') === 'Migrert Altinn 2-tjeneste'
    && ($fd['hasCompetentAuthority']['verdi']['orgnr'] ?? '') === '974760673' && ($r['raa']['post']['refId'] ?? '') === 'app_brg_a2-2705-201511');
sjekk('andre subjekter i reglene (org:)', ($fd['regler']['etikett'] ?? '') === 'Andre subjekter i reglene' && in_array(['Tjenesteeier (orgkode)', 'brg', 'Slett, Les'], $fd['regler']['verdi']['rader'] ?? [], true));
$fd = array_column(hent('GET', '/api/tjeneste/digdir-restanser-skatteetaten')['json']['detaljer'] ?? [], null, 'felt');
sjekk('andre subjekter: tilgangsliste', in_array(['Tilgangsliste', 'digdir:ebevis-samtykke-tilgang', 'Be om samtykke'], $fd['regler']['verdi']['rader'] ?? [], true), json_encode($fd['regler'] ?? null, JSON_UNESCAPED_UNICODE));
$fd = array_column(hent('GET', '/api/tjeneste/asf_5299_1')['json']['detaljer'] ?? [], null, 'felt');
sjekk('samtykketekst som lesbar tekst uten HTML', str_contains($fd['consentText']['verdi'] ?? '', '• Skatt') && !str_contains($fd['consentText']['verdi'] ?? '<', '<'));
sjekk('referanser som tabell (Altinn 2 tjenestekode)', in_array(['Altinn 2', 'Altinn 2 tjenestekode', '5299'], $fd['resourceReferences']['verdi']['rader'] ?? [], true));
sjekk('alle=1 gir ulik ETag', hent('GET', '/api/tjeneste/asf_5299_1')['hoder']['etag'] !== hent('GET', '/api/tjeneste/asf_5299_1?alle=1')['hoder']['etag']);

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

echo "\n$ok ok, $feil feil\n";
exit($feil === 0 ? 0 : 1);
