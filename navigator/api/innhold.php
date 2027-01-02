<?php
/**
 * Teksten på Om, Nyheter og Endringer som HTML til side.php, så søkemotorer og lesere uten JavaScript får hele innholdet.
 * Grunnteksten på Om-siden står i app.js (visOm). om-tekst.json er en kopi av den, laget av verktoy/bygg-om-tekst.js.
 * Lenker til sider på nettstedet skrives «#/…», som i app.js; i_adresser() gjør dem om.
 */
declare(strict_types=1);

if (!defined('DATANAVIGATOR_SIDE')) {
    http_response_code(404);
    exit;
}

/** Som SIDER i app.js: [[side:<nøkkel>]] → [adresse, navn]. */
const I_SIDER = [
    'endringer' => ['#/endringer', 'Endringer'], 'enkelttilganger' => ['#/enkelttilganger', 'Enkelttilganger'], 'omrader' => ['#/omrader', 'Fullmaktsområder'], 'pakker' => ['#/pakker', 'Tilgangspakker'],
    'tjenester' => ['#/tjenester', 'Tjenester'], 'rolleliste' => ['#/rolleliste', 'Roller'], 'datakart' => ['#/figurer', 'Figurer'], 'arbeidsomrade' => ['#/roller', 'Ditt arbeidsområde'], 'min-side' => ['#/roller/min-side', 'Min side'], 'om' => ['#/om', 'Om tjenesten'],
    'tilbakemelding' => ['#/tilbakemelding', 'Gi tilbakemelding'], 'eposter' => ['#/eposter', 'E-postene vi sender'], 'om-arbeidsomrade' => ['#/om/egne-roller', 'Om Ditt arbeidsområde'],
    'kontakt' => ['#/kontakt', 'Kontakt'], 'personvern' => ['#/personvern', 'Personvern'], 'vilkar' => ['#/vilkar', 'Vilkår'], 'tilgjengelighet' => ['#/tilgjengelighet', 'Tilgjengelighetserklæring'], 'virksomhet' => ['#/virksomhet', 'Finn virksomhet'], 'pakkestatus' => ['#/pakkestatus', 'Status på pakkene'], 'mangler' => ['#/tjenester?gjelder=ingen', 'Mangler opplysninger'],
];
const I_KATEGORIER = [ // de som vises som standard, som ENDRINGER i app.js
    'ny' => 'Ny tjeneste', 'borte' => 'Fjernede tjenester', 'status' => 'Satt i produksjon og ny status', 'enkelt' => 'Enkelttilgang og synlighet',
    'pakker' => 'Tilgangspakker', 'tilgang' => 'Hvem som får tilgang', 'roller' => 'Roller',
];

function i_e(?string $t): string
{
    return htmlspecialchars((string) $t, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

/** «#/pakke/x» → «{rot}pakke/x». Sidene med hemmelige nøkler beholder # (se assets/adresse.js). */
function i_adresser(string $html): string
{
    return (string) preg_replace(['~href="#/(?=(?:pakke|tjeneste|rolle|eier|omrade|omrader|pakker|tjenester|rolleliste|enkelttilganger|sammenlign|figurer|datakart|endringer|tips|om|virksomhet|pakkestatus|kontakt|personvern|vilkar|tilgjengelighet)[/?"])~', '~href="#/"~', '~href="#/~'],
        ['href="{rot}', 'href="{rot}"', 'href="{rot}#/'], $html);
}

/** Som innleggHtml() i app.js, der formatet er beskrevet. test-adresser.js sammenligner de to. */
function i_innlegg(string $tekst, array $objekter = []): string
{
    $gjemt = [];
    $gjem = static function (string $html) use (&$gjemt): string {
        $gjemt[] = $html;
        return "\x01" . (count($gjemt) - 1) . "\x01";
    };
    $tilbake = static function (array $m) use (&$tilbake, &$gjemt): string {
        return (string) preg_replace_callback('/\x01(\d+)\x01/', $tilbake, $gjemt[(int) $m[1]] ?? '');
    };
    $linje = static function (string $t) use ($gjem, $tilbake, $objekter): string {
        $t = str_replace("\x01", '', $t);
        $t = preg_replace_callback('/\\\\([\\\\*_`[\]#:-])/', static fn($m) => $gjem(i_e($m[1])), $t);
        $t = preg_replace_callback('/\[\[([a-z]+):([^\]|]+)(?:\|([^\]]*))?\]\]/u', static function ($m) use ($gjem, $objekter): string {
            [, $type, $id] = $m;
            if ($type === 'fast') {
                return $gjem('<span data-fast="' . i_e($id) . '"></span>');
            }
            [$href, $navn] = $type === 'side' ? I_SIDER[$id] ?? ['', null] : ["#/$type/" . rawurlencode($id), $objekter["$type:$id"] ?? null];
            $egen = $m[3] ?? '';
            return $gjem($navn !== null ? '<a href="' . i_e($href) . '">' . i_e($egen !== '' ? $egen : $navn) . '</a>' : i_e($egen !== '' ? $egen : $id));
        }, $t);
        $t = preg_replace_callback('/`([^`]+)`/u', static fn($m) => $gjem('<code>' . i_e($m[1]) . '</code>'), $t);
        $t = preg_replace_callback('/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/u', static fn($m) => $gjem('<a class="ekstern" href="' . i_e($m[2]) . '" rel="noopener noreferrer">' . i_e($m[1]) . '</a>'), $t);
        $t = preg_replace(['/\*\*(.+?)\*\*/u', '/_(.+?)_/u'], ['<strong>$1</strong>', '<em>$1</em>'], i_e($t));
        return (string) preg_replace_callback('/\x01(\d+)\x01/', $tilbake, (string) $t);
    };
    $ut = '';
    $dl = false;
    $lukk = static function () use (&$dl, &$ut): void {
        $ut .= $dl ? '</dd></dl>' : '';
        $dl = false;
    };
    foreach (preg_split('/\n{2,}/', $tekst) ?: [] as $blokk) {
        $liste = $avsnitt = [];
        $tom = static function () use (&$liste, &$avsnitt, &$ut): void {
            $ut .= ($avsnitt ? '<p>' . implode('<br>', $avsnitt) . '</p>' : '') . ($liste ? '<ul><li>' . implode('</li><li>', $liste) . '</li></ul>' : '');
            $liste = $avsnitt = [];
        };
        foreach (explode("\n", $blokk) as $l) {
            if (str_starts_with($l, '## ')) {
                $tom();
                $lukk();
                $ut .= '<h3>' . $linje(substr($l, 3)) . '</h3>';
            } elseif (str_starts_with($l, ':: ')) {
                $tom();
                $ut .= ($dl ? '</dd>' : '<dl>') . '<dt>' . $linje(substr($l, 3)) . '</dt><dd>';
                $dl = true;
            } elseif (rtrim($l) === '::') {
                $tom();
                $lukk();
            } elseif (str_starts_with($l, '- ')) {
                if ($avsnitt) {
                    $tom();
                }
                $liste[] = $linje(substr($l, 2));
            } elseif (trim($l) !== '') {
                if ($liste) {
                    $tom();
                }
                $avsnitt[] = $linje($l);
            }
        }
        $tom();
    }
    $lukk();
    return $ut;
}

/** Innleggene og tekstene slik alle ser dem. Uten lagringsmappe vises bare det som følger med utgaven. */
function i_lagret(): array
{
    unset($_SERVER['HTTP_X_NOKKEL']); // aldri utkast, heller ikke for skribenten
    try {
        return r_innlegg_rute([], 'GET')[1];
    } catch (RFeil $e) {
        error_log('tilganger.no, innhold.php: ' . $e->getMessage());
        return ['innlegg' => [], 'tekster' => (object) []];
    }
}

function i_dato(string $tid): string
{
    $d = (new DateTimeImmutable($tid))->setTimezone(new DateTimeZone('Europe/Oslo'));
    return $d->format('j. ') . ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'][(int) $d->format('n') - 1] . $d->format(' Y');
}

function i_nyheter(): string
{
    $ut = '';
    foreach (i_lagret()['innlegg'] as $x) {
        $ut .= '<article class="kort tips"><h2 id="h-' . i_e($x['id']) . '">' . i_e($x['tittel']) . '</h2><p class="tips-meta">' . ($x['kategori'] === 'tips' ? 'Tips og triks' : 'Nyhet')
            . ', <time datetime="' . i_e($x['tid']) . '">' . i_dato($x['tid']) . '</time>, ' . i_e($x['forfatter']) . '</p>' . i_innlegg($x['tekst'], (array) $x['objekter']) . '</article>';
    }
    return i_adresser($ut !== '' ? $ut : '<p>Ingen innlegg ennå.</p>');
}

function i_endringer(array $D): string
{
    $dager = [];
    foreach (rute_endringer($D) as $x) {
        if (!isset(I_KATEGORIER[$x['kat']])) {
            continue;
        }
        $navn = i_e($x['navn']);
        $eier = i_e($x['eier'] ?? '');
        $dager[i_dato($x['tid'])][] = '<li>' . ($x['id'] === null ? $navn : '<a href="{rot}' . $x['type'] . '/' . i_e(rawurlencode($x['id'])) . "\">$navn</a>")
            . ($eier !== '' ? " ($eier)" : '') . ': ' . i_e(($x['tekst'] ?? '') !== '' ? $x['tekst'] : I_KATEGORIER[$x['kat']]) . '</li>';
    }
    $ut = '';
    foreach ($dager as $dag => $l) {
        $ut .= "<h2>$dag</h2><ul>" . implode('', $l) . '</ul>';
    }
    return $ut;
}

/** Tallene i teksten på Om-siden, fra dataene nå (navnene er data-fast i visOm). */
function i_tall(array $meta): array
{
    $a = $meta['antall'];
    $km = $meta['kjenteMangler'] ?? [];
    $rg = ($meta['rollegrupper'] ?? []) + array_fill_keys(['er', 'folkeregisteret', 'konkursbo', 'vergemal', 'dodsbo', 'brukertype', 'er-relasjon', 'teknisk', 'intern-kode', 'ukjent', 'pakkekode'], 0);
    $tall = ['antall-tjenester' => $a['tjenester'], 'antall-enkelt' => $a['enkelttilganger'], 'antall-ikke-enkelt' => $a['tjenester'] - $a['enkelttilganger'], 'antall-roller' => $a['roller'],
        'uten-regler' => $km['tjenesterUtenRegler'] ?? null, 'uten-registerpost' => $km['tjenesterUtenRegisterpost'] ?? null, 'uten-eier' => $km['tjenesterUtenEier'] ?? null];
    $grupper = [$rg['er'], $rg['folkeregisteret'], $rg['konkursbo'], $rg['vergemal'], $rg['dodsbo'], $rg['brukertype'], $rg['er-relasjon'], $rg['teknisk'], $rg['intern-kode'] + $rg['ukjent'] + $rg['pakkekode']]; // rekkefølgen i visOm
    foreach ($grupper as $i => $n) {
        $tall['gruppe-' . ($i + 1)] = $n;
    }
    return array_map(static fn($n) => '<span>' . number_format($n, 0, ',', "\u{a0}") . '</span>', array_filter($tall, 'is_int'));
}

/** Kontakt, personvern, vilkår og tilgjengelighet: teksten fra app.js og tilgjengelighet.js. */
function i_fast(string $side): string
{
    return i_adresser((string) json_decode((string) file_get_contents(__DIR__ . '/om-tekst.json'), true, 512, JSON_THROW_ON_ERROR)[$side]);
}

/** @return array{tittel:string,html:string} Kapitlene på Om-siden, med det som er endret på nettstedet (som fyllOm i app.js). */
function i_om(array $D): array
{
    $grunn = json_decode((string) file_get_contents(__DIR__ . '/om-tekst.json'), true, 512, JSON_THROW_ON_ERROR);
    $fast = i_tall($D['meta']) + $grunn['fast'];
    $tekster = (array) i_lagret()['tekster'];
    $nye = array_filter($tekster, static fn($x) => str_starts_with($x['id'], 'om-ny-'));
    usort($nye, static fn($a, $b) => strtotime($a['tid']) <=> strtotime($b['tid']));
    $h1 = 'Om tjenesten';
    $ut = '';
    foreach ([...$grunn['kapitler'], ...array_map(static fn($x) => ['id' => $x['id'], 'tittel' => $x['tittel'], 'html' => ''], $nye)] as $k) {
        $x = $tekster[$k['id']] ?? null;
        if (!empty($x['skjult'])) {
            continue;
        }
        $html = $k['html'];
        if ($x !== null && !(preg_match('/^\[\[fast:([a-z-]+)\]\]$/', $x['tekst'], $m) && !isset($fast[$m[1]]))) {
            $html = i_innlegg($x['tekst'], (array) $x['objekter']);
        }
        // Som settInnFast(): en figur som står alene i et avsnitt, erstatter avsnittet.
        $html = preg_replace_callback('~<p><span data-fast="([^"]+)"></span></p>~', static fn($m) => isset($fast[$m[1]]) && !str_starts_with($fast[$m[1]], '<span') ? $fast[$m[1]] : $m[0], $html);
        $html = preg_replace_callback('~<span data-fast="([^"]+)"></span>~', static fn($m) => $fast[$m[1]] ?? '', (string) $html);
        $tittel = $x['tittel'] ?? $k['tittel'];
        if ($k['id'] === 'om-ingress') {
            $h1 = $tittel;
            $ut .= '<div class="ingress">' . $html . '</div>';
        } else {
            $ut .= '<section id="' . i_e($k['id']) . '"><h2>' . i_e($tittel) . '</h2>' . $html . '</section>';
        }
    }
    return ['tittel' => $h1, 'html' => i_adresser($ut)];
}
