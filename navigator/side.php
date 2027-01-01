<?php
/**
 * Sidene på ekte adresser (/pakke/a-ordning, /tjeneste/… og forsiden): index.html med tittel, beskrivelse, delingskort og
 * hovedinnhold fra datafilene, så søkemotorer og lenkeforhåndsvisninger ser riktig side uten JavaScript. app.js tegner
 * deretter hele siden. Lager også sitemap.xml og robots.txt. Sendes hit av .htaccess, nginx (se eksempelet) og router.php.
 * Feiler noe her, sendes index.html som den er: appen virker uansett.
 */
declare(strict_types=1);

const DATANAVIGATOR_SIDE = true;

$rot = rtrim(str_replace('\\', '/', dirname((string) ($_SERVER['SCRIPT_NAME'] ?? '/side.php'))), '/') . '/';
// Språket er valgt i språkvelgeren (informasjonskapselen «sprak»). Uten valg, og for søkemotorer, er siden på bokmål.
$sprak = in_array($_COOKIE['sprak'] ?? '', ['nn', 'en'], true) && is_file(__DIR__ . "/index-{$_COOKIE['sprak']}.html") ? '-' . $_COOKIE['sprak'] : '';
header('Vary: Cookie');
$html = (string) file_get_contents(__DIR__ . "/index$sprak.html");
// index.html har adresser fra mappen den ligger i; siden kan ha en adresse lenger ned.
$html = (string) preg_replace('/\b(href|src)="assets\//', '$1="' . htmlspecialchars($rot, ENT_QUOTES) . 'assets/', $html);
// Forteller assets/adresse.js at serveren svarer på adressene. Sendes index.html uten side.php, brukes #-adressene.
$html = str_replace('<meta name="referrer"', "<meta name=\"adresser\" content=\"sti\">\n<meta name=\"referrer\"", $html);
$sti = rawurldecode(explode('?', (string) ($_SERVER['REQUEST_URI'] ?? '/'), 2)[0]);
$sti = trim(substr($sti, min(strlen($rot), strlen($sti))), '/');
if ($sti === 'datakart') { // siden het Datakart til 0.21.0
    header('Location: ' . $rot . 'figurer' . (($_SERVER['QUERY_STRING'] ?? '') !== '' ? '?' . $_SERVER['QUERY_STRING'] : ''), true, 301);
    exit;
}
$type = 'text/html';
$status = 200;
$ut = $html;
try {
    $filter = $_GET;
    $_GET = []; // siden er lik for alle: filtrene i API-et (for=, enkeltvis=) gjelder ikke her
    // rk() og r_basis_url() regner ut mappen fra stien til API-et
    $_SERVER['SCRIPT_NAME'] = $rot . 'api/index.php';
    require __DIR__ . '/api/index.php';
    require __DIR__ . '/api/innhold.php';
    // Er adressen til nettstedet ikke satt opp, blir det ingen canonical eller sitemap: Host-hodet styres av den som spør.
    $basis = trim((string) rk()['basisUrl']) !== '' || r_utvikling() ? r_basis_url() : null;
    if ($sti === 'robots.txt') {
        [$type, $ut] = ['text/plain', "User-agent: *\nAllow: /\n" . ($basis ? "\nSitemap: {$basis}sitemap.xml\n" : '')];
    } elseif ($sti === 'sitemap.xml') {
        [$type, $status, $ut] = $basis ? ['application/xml', 200, s_sitemap(data(), $basis)] : ['text/plain', 404, "Finnes ikke.\n"];
    } else {
        $side = s_side(data(), $sti, is_string($filter['q'] ?? null) ? $filter['q'] : '');
        $status = $side['status'] ?? 200;
        $ut = $sprak === '' ? s_fyll($html, $side, $basis, $rot) : $html; // på de andre språkene tegner app.js hele siden
    }
} catch (Throwable $e) {
    error_log('tilganger.no, side.php: ' . $e);
    if ($sti === 'sitemap.xml' || $sti === 'robots.txt') {
        [$type, $status, $ut] = ['text/plain', 503, "Ikke tilgjengelig nå.\n"];
    }
}
http_response_code($status);
header("Content-Type: $type; charset=utf-8");
header('Cache-Control: no-cache');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') {
    echo $ut;
}

function s_e(?string $t): string
{
    return htmlspecialchars((string) $t, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

/** Adressen til en side, uten mappen foran (samme koding som encodeURIComponent i app.js). */
function s_sti(string $type, string $id): string
{
    return $type . '/' . rawurlencode($id);
}

/** Lenke til en side. «{rot}» byttes med mappen i s_fyll. */
function s_lenke(string $type, string $id, string $navn): string
{
    return '<a href="{rot}' . s_e(s_sti($type, $id)) . '">' . s_e($navn) . '</a>';
}

function s_liste(string $tittel, array $lenker): string
{
    return $lenker === [] ? '' : '<h2>' . s_e($tittel) . '</h2><ul><li>' . implode('</li><li>', $lenker) . '</li></ul>';
}

function s_antall(int $n, string $en, string $flere): string
{
    return number_format($n, 0, ',', ' ') . ' ' . ($n === 1 ? $en : $flere);
}

/** Tittel (h1), beskrivelse, adresse og innhold for en side; ukjente sider får status 404. */
function s_side(array $D, string $sti, string $q): array
{
    if ($sti === '' || $sti === 'index.html') {
        return ['forside' => true, 'sti' => '', 'tittel' => 'Få oversikt!', 'html' => s_omrader($D)];
    }
    [$type, $id] = explode('/', $sti, 2) + [1 => ''];
    $etikett = ['pakke' => 'Tilgangspakke', 'tjeneste' => 'Tjeneste', 'rolle' => 'Rolle', 'eier' => 'Tjenesteeier', 'omrade' => 'Fullmaktsområde'][$type] ?? null;
    try {
        if ($type === 'pakke') {
            $d = rute_pakke($D, explode('/', $id)[0]); // /pakke/x/tjeneste er samme side
            $p = $d['pakke'];
            return ['etikett' => $etikett, 'sti' => s_sti($type, $p['id']), 'tittel' => $p['navn'],
                'tekst' => $p['beskrivelse'], 'beskrivelse' => 'Tilgangspakke i Altinn med ' . s_antall($d['antall']['tjenester'], 'tjeneste', 'tjenester') . '. ' . $p['beskrivelse'],
                'html' => '<p>Fullmaktsområde: ' . s_lenke('omrade', $d['omrade']['id'], $d['omrade']['navn']) . '</p>'
                    . s_liste('Roller som får pakken automatisk', array_map(fn($r) => s_lenke('rolle', $r['id'], $r['navn']), $d['roller']))
                    . s_liste('Tjenester', array_map(fn($t) => s_lenke('tjeneste', $t['tjeneste']['id'], $t['tjeneste']['tittel']), $d['tilganger']))];
        }
        if ($type === 'tjeneste') {
            $d = rute_tjeneste($D, $id);
            $t = $d['tjeneste'];
            $eier = $d['eier']['navn'] ?? 'Ukjent eier';
            return ['etikett' => $etikett, 'sti' => s_sti($type, $t['id']), 'tittel' => $t['tittel'], 'tekst' => $t['beskrivelse'] ?? '',
                'beskrivelse' => "Tjeneste fra $eier i Altinn, og hvilke tilgangspakker som gir tilgang til den. " . ($t['beskrivelse'] ?? ''),
                'html' => (($t['synlig'] ?? true) === false ? '<p class="varsel">Tjenesten er merket som «ikke synlig» i Altinns tjenesteregister.</p>' : '') . '<p>Tjenesteeier: ' . ($d['eier'] ? s_lenke('eier', $d['eier']['id'], $eier) : s_e($eier)) . '</p>'
                    . s_liste('Tilgangspakker som gir tilgang', array_map(fn($p) => s_lenke('pakke', $p['id'], $p['navn']), $d['gisAv']['pakker']))];
        }
        if ($type === 'rolle') {
            $d = rute_rolle($D, $id);
            if ($d['omdiriger']) {
                return s_side($D, s_sti('pakke', $d['omdiriger']['id']), '');
            }
            $r = $d['rolle'];
            $pakker = $d['pakker'] ?: array_map(fn($p) => $D['pakker'][$p], $r['pakkerPerKonkursbo'] ?? []);
            return ['etikett' => rolle_telles($r) ? $etikett : ($r['visningskilde'] ?? $etikett), 'skjul' => !rolle_telles($r), 'sti' => s_sti($type, $r['id']), 'tittel' => $r['navn'], 'tekst' => $r['beskrivelse'] ?? '',
                'beskrivelse' => ($pakker ? $r['navn'] . ' får ' . s_antall(count($pakker), 'tilgangspakke', 'tilgangspakker') . ' automatisk' . ($d['pakker'] ? '' : ' for hvert konkursbo') . ' i Altinn. '
                    : 'Rollen ' . $r['navn'] . ' i Altinn. ') . ($r['beskrivelse'] ?? ''),
                'html' => s_liste('Tilgangspakker rollen får automatisk', array_map(fn($p) => s_lenke('pakke', $p['id'], $p['navn']), $pakker))];
        }
        if ($type === 'eier') {
            $d = rute_eier($D, $id);
            $e = $d['eier'];
            return ['etikett' => $etikett, 'sti' => s_sti($type, $e['id']), 'tittel' => $e['navn'],
                'beskrivelse' => $e['navn'] . ' har ' . s_antall($d['antall']['tjenester'], 'tjeneste', 'tjenester') . ' i Altinn. Se tjenestene og hvilke tilgangspakker som gir tilgang.',
                'html' => s_liste('Tjenester', array_map(fn($t) => s_lenke('tjeneste', (string) $t['id'], $t['tittel']), $d['tjenester']))];
        }
        if ($type === 'omrade') {
            $o = $D['omrader'][strtolower(sjekk_id($id))] ?? throw new ApiFeil('Fant ikke fullmaktsområdet.', 404);
            return ['etikett' => $etikett, 'sti' => s_sti($type, $o['id']), 'tittel' => $o['navn'], 'tekst' => $o['beskrivelse'],
                'beskrivelse' => 'Fullmaktsområde i Altinn med ' . s_antall(count($o['pakker']), 'tilgangspakke', 'tilgangspakker') . '. ' . $o['beskrivelse'],
                'html' => s_liste('Tilgangspakker', array_map(fn($p) => s_lenke('pakke', $p, $D['pakker'][$p]['navn']), $o['pakker']))];
        }
    } catch (ApiFeil) {
        return ['status' => 404, 'sti' => $sti, 'tittel' => 'Fant ikke siden', 'beskrivelse' => 'Siden finnes ikke.', 'html' => ''];
    }
    if ($type === 'sok') {
        return ['sti' => 'sok', 'skjul' => true, 'tittel' => $q !== '' ? "«{$q}»" : 'Søk', 'beskrivelse' => 'Søk i tilgangspakker, tjenester, roller og tjenesteeiere i Altinn.', 'html' => ''];
    }
    $faste = [
        'omrader' => ['Fullmaktsområder', 'Alle fullmaktsområdene i Altinn, med tilgangspakkene i hvert område.', fn() => s_omrader($D)],
        'pakker' => ['Tilgangspakker', 'Alle tilgangspakkene i Altinn, sortert etter fullmaktsområde.', fn() => s_omrader($D)],
        'tjenester' => ['Tjenester', 'Alle tjenestene i Altinn, sortert etter tjenesteeier.', fn() => s_eiere($D)],
        'rolleliste' => ['Roller', 'Rollene i Altinn og Enhetsregisteret, og hvilke tilgangspakker som følger av dem.', fn() => s_liste('Roller', array_map(
            fn($r) => s_lenke('rolle', (string) $r['id'], $r['navn']), array_values(array_filter($D['roller'], 'rolle_telles'))))],
        'enkelttilganger' => ['Enkelttilganger', 'Tjenestene i Altinn som kan gis enkeltvis, i stedet for gjennom en hel tilgangspakke.', fn() => s_eiere($D)],
        'sammenlign' => ['Sammenlign tilgangspakker', 'Se hvilke tjenester og handlinger som skiller to tilgangspakker i Altinn.', fn() => ''],
        'figurer' => ['Figurer', 'Figurer som viser tilgangsstyringen i Altinn: tilgangspakker, roller, tjenester og tjenesteeiere, og hvordan de henger sammen.', fn() => ''],
        'endringer' => ['Endringer', 'Hva som er nytt, endret og fjernet blant tilgangspakker, roller og tjenester i Altinn.', fn() => i_endringer($D)],
        'tips' => ['Nyheter, tips og triks', 'Nyheter, tips og triks om tilgangsstyring i Altinn.', fn() => i_nyheter()],
        'om' => ['Om tjenesten', 'Hva tilganger.no er, hvor dataene kommer fra, og hvordan tilgangsstyringen i Altinn henger sammen.', fn() => ''],
        'pakkestatus' => ['Status på pakkene', 'Se hvilke tilgangspakker i Altinn som har tjenester uten beskrivelse, tjenester på vei ut eller ingen tjenester.', fn() => ''],
        'virksomhet' => ['Finn virksomhet', 'Søk opp en virksomhet og se hva rollene i Enhetsregisteret gir tilgang til i Altinn, person for person.', fn() => ''],
        'kontakt' => ['Slik bruker vi API-et ditt', 'Hva tilganger.no henter fra API-ene til Altinn og Enhetsregisteret, hvor ofte, og hvordan du som eier et API når oss.', fn() => i_fast('kontakt')],
        'personvern' => ['Personvern', 'Hva tilganger.no lagrer om deg, hvorfor og hvor lenge, og hvordan du sletter det.', fn() => i_fast('personvern')],
        'vilkar' => ['Vilkår', 'Vilkårene for å bruke tilganger.no.', fn() => i_fast('vilkar')],
        'tilgjengelighet' => ['Tilgjengelighetserklæring', 'Hvordan tilganger.no oppfyller kravene til universell utforming, krav for krav.', fn() => i_fast('tilgjengelighet')],
    ];
    if (!isset($faste[$type]) || ($id !== '' && !in_array($type, ['om', 'tips'], true) && !($type === 'virksomhet' && preg_match('/^\d{9}\z/', $id)))) {
        return ['status' => 404, 'sti' => $sti, 'tittel' => 'Fant ikke siden', 'beskrivelse' => 'Siden finnes ikke.', 'html' => ''];
    }
    [$tittel, $om, $innhold] = $faste[$type];
    if ($type === 'om') {
        return i_om($D) + ['sti' => 'om', 'beskrivelse' => $om];
    }
    // et avsnitt på Om-siden eller et innlegg (/om/…, /tips/…) er samme side
    return ['sti' => $type, 'skjul' => $type === 'virksomhet' && $id !== '' || $type === 'tips' && in_array(explode('/', $id)[0], ['ny', 'rediger'], true),
        'tittel' => $tittel, 'tekst' => $om, 'beskrivelse' => $om, 'html' => $innhold()];
}

function s_omrader(array $D): string
{
    $ut = '';
    foreach ($D['omradeliste'] as $o) {
        $ut .= '<h2>' . s_lenke('omrade', $o['id'], $o['navn']) . '</h2><ul>';
        foreach ($o['pakker'] as $p) {
            $ut .= '<li>' . s_lenke('pakke', $p, $D['pakker'][$p]['navn']) . '</li>';
        }
        $ut .= '</ul>';
    }
    return $ut;
}

function s_eiere(array $D): string
{
    $l = array_values($D['eiere']);
    usort($l, fn($a, $b) => sammenlign_norsk($a['navn'], $b['navn']));
    return s_liste('Tjenesteeiere', array_map(fn($e) => s_lenke('eier', $e['id'], $e['navn']), $l));
}

/** Setter tittel, beskrivelse, delingskort og innhold inn i index.html. Bytter bare det som finnes der. */
function s_fyll(string $html, array $s, ?string $basis, string $rot): string
{
    $sett = static function (string $monster, string $verdi) use (&$html): void {
        $html = (string) preg_replace_callback($monster, static fn($m) => $m[1] . $verdi . $m[2], $html, 1);
    };
    $finnes = ($s['status'] ?? 200) === 200;
    if (empty($s['forside'])) {
        $om = trim((string) preg_replace('/\s+/u', ' ', strip_tags((string) $s['beskrivelse'])));
        if (mb_strlen($om) > 200) {
            $om = rtrim(preg_replace('/\s+\S*$/u', '', mb_substr($om, 0, 199)), ' .,;:') . ' …';
        }
        $sett('#(<title>).*?(</title>)#s', s_e($s['tittel'] . ' – tilganger.no'));
        $sett('#(<meta name="description" content=")[^"]*(")#', s_e($om));
        $sett('#(<meta property="og:title" content=")[^"]*(")#', s_e($s['tittel'] . ' – tilganger.no'));
        $sett('#(<meta property="og:description" content=")[^"]*(")#', s_e($om));
    }
    if (!$finnes || !empty($s['skjul'])) {
        $html = str_replace('</title>', "</title>\n<meta name=\"robots\" content=\"noindex\">", $html);
    } elseif ($basis !== null) {
        $adr = s_e($basis . $s['sti']);
        $sett('#(<meta property="og:url" content=")[^"]*(")#', $adr);
        $html = str_replace('</title>', "</title>\n<link rel=\"canonical\" href=\"$adr\">", $html);
    }
    // Uten JavaScript: innholdet er ferdig, og menyen har ekte adresser.
    $html = (string) preg_replace(['# aria-busy="true"#', '#<noscript>.*?</noscript>#s'], '', $html);
    $html = str_replace(['href="#/datakart"', 'href="#/"', 'href="#/personvern"', 'href="#/vilkar"', 'href="#/tilgjengelighet"'],
        ['href="' . s_e($rot) . 'figurer"', 'href="' . s_e($rot) . '"', 'href="' . s_e($rot) . 'personvern"', 'href="' . s_e($rot) . 'vilkar"', 'href="' . s_e($rot) . 'tilgjengelighet"'], $html);
    $innhold = '<div class="inn">' . (isset($s['etikett']) ? '<p class="etikett">' . s_e($s['etikett']) . '</p>' : '')
        . '<h1 class="h1">' . s_e($s['tittel']) . '</h1>'
        . (trim((string) ($s['tekst'] ?? '')) !== '' ? '<p class="ingress">' . s_e($s['tekst']) . '</p>' : '')
        . str_replace('{rot}', s_e($rot), $s['html']) . '</div>';
    $sett('#(<main id="innhold"[^>]*>).*?(</main>)#s', $innhold);
    return $html;
}

function s_sitemap(array $D, string $basis): string
{
    $l = ['', 'omrader', 'pakker', 'tjenester', 'rolleliste', 'enkelttilganger', 'sammenlign', 'figurer', 'endringer', 'tips', 'om', 'virksomhet', 'pakkestatus', 'kontakt', 'personvern', 'vilkar', 'tilgjengelighet'];
    foreach ($D['omradeliste'] as $o) {
        $l[] = s_sti('omrade', $o['id']);
    }
    foreach (array_keys($D['pakker']) as $id) {
        $l[] = s_sti('pakke', (string) $id);
    }
    foreach ($D['roller'] as $id => $r) {
        if (rolle_telles($r) && rolle_omdiriger($D, $r) === null) {
            $l[] = s_sti('rolle', (string) $id);
        }
    }
    foreach (array_keys($D['eiere']) as $id) {
        $l[] = s_sti('eier', (string) $id);
    }
    foreach (array_keys($D['tjenester']) as $id) {
        $l[] = s_sti('tjeneste', (string) $id);
    }
    return "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n"
        . implode('', array_map(fn($s) => '<url><loc>' . s_e($basis . $s) . "</loc></url>\n", $l)) . "</urlset>\n";
}
