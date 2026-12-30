<?php
/**
 * tilganger.no – svarene på nynorsk og engelsk. Siden ber om dem med ?sprak=nn eller ?sprak=en; uten er alt på bokmål og
 * ingenting her gjør noe. Navn og beskrivelser kommer fra Altinn (data/sprak-<språk>.json, laget av lag_sprak() i
 * verktoy/bygg-data-lib.php), etiketter og feilmeldinger fra api/ord-<språk>.json (laget av verktoy/sprak.py).
 */
declare(strict_types=1);

/** 'nn', 'en' eller null (bokmål). */
function sprak(): ?string
{
    static $l = false;
    return $l === false ? $l = (in_array($_GET['sprak'] ?? null, ['nn', 'en'], true) ? $_GET['sprak'] : null) : $l;
}

/** Endres når noe av det språket bygger på, endres. Til ETag og hurtigbufferen. */
function sprakversjon(): string
{
    return implode('|', array_map(static fn($f) => (string) @filemtime($f), [__FILE__, __DIR__ . '/ord-' . sprak() . '.json', __DIR__ . '/rettet-' . sprak() . '.json', datamappe() . '/sprak-' . sprak() . '.json']));
}

/** [faste tekster, [mønster, oversettelse] for tekstene med {0}] */
function sprak_ord(): array
{
    static $o = null;
    if ($o === null) {
        $o = [json_decode((string) @file_get_contents(__DIR__ . '/ord-' . sprak() . '.json'), true) ?: [], []];
        foreach ($o[0] as $fra => $til) {
            if (str_contains((string) $fra, '{0}')) {
                $o[1][] = ['/^' . preg_replace('/\\\\\{\d+\\\\\}/', '(.*?)', preg_quote((string) $fra, '/')) . '$/us', $til];
            }
        }
    }
    return $o;
}

/** En tekst fra serveren på språket. Finnes den ikke, vises den på bokmål. */
function tr_tekst(string $t): string
{
    if (sprak() === null) {
        return $t;
    }
    [$ord, $monstre] = sprak_ord();
    if (isset($ord[$t])) {
        return $ord[$t];
    }
    static $mnd = ['januar' => 'January', 'februar' => 'February', 'mars' => 'March', 'april' => 'April', 'mai' => 'May', 'juni' => 'June', 'juli' => 'July',
        'august' => 'August', 'september' => 'September', 'oktober' => 'October', 'november' => 'November', 'desember' => 'December'];
    if (sprak() === 'en' && preg_match('/^(\d{1,2})\. (\p{L}+) (\d{4})$/u', $t, $m) && isset($mnd[$m[2]])) {
        return "$m[1] {$mnd[$m[2]]} $m[3]";
    }
    foreach ($monstre as [$m, $til]) {
        if (preg_match($m, $t, $treff)) {
            return (string) preg_replace_callback('/\{(\d+)\}/', static fn($x) => $ord[$treff[$x[1] + 1] ?? ''] ?? $treff[$x[1] + 1] ?? '', $til);
        }
    }
    return $t;
}

/** Navnene i data/sprak-<språk>.json. */
function sprak_navn(): array
{
    static $n = null;
    if ($n === null) {
        $n = (json_decode((string) @file_get_contents(datamappe() . '/sprak-' . sprak() . '.json'), true) ?: [])
            + ['omrader' => [], 'pakker' => [], 'roller' => [], 'eiere' => [], 'tjenester' => []];
        // Rettet språk i beskrivelsene, med teksten fra Altinn som nøkkel: endrer etaten teksten, vises den nye. Navnene står som i Altinn.
        $rettet = json_decode((string) @file_get_contents(__DIR__ . '/rettet-' . sprak() . '.json'), true) ?: [];
        foreach ($rettet ? ['omrader', 'pakker', 'roller', 'tjenester'] : [] as $f) {
            foreach ($n[$f] as $id => $t) {
                foreach ($t as $i => $x) {
                    $n[$f][$id][$i] = $i > 0 ? $rettet[$x] ?? $x : $x;
                }
            }
        }
    }
    return $n;
}

/** Tekster som er engelske på alle språk. */
const ENGELSK = '/\b(the|this|and|of|to)\b/i';

/** Dataene fra bygg_indekser() med navn og beskrivelser på språket. */
function sprak_data(array $D): array
{
    $n = sprak_navn();
    foreach (['pakke' => 'pakker', 'tjeneste' => 'tjenester', 'rolle' => 'roller', 'eier' => 'eiere', 'omrade' => 'omrader'] as $type => $f) { // til innleggene, som er skrevet på bokmål
        foreach ($D[$f] as $id => $x) {
            $D['nb']["$type:$id"] = $x['tittel'] ?? $x['navn'];
        }
    }
    foreach (['omrader', 'pakker', 'roller'] as $f) {
        foreach ($D[$f] as $id => $x) {
            $D[$f][$id]['navn'] = ($n[$f][$id][0] ?? '') ?: tr_tekst((string) $x['navn']);
            $D[$f][$id]['beskrivelse'] = ($n[$f][$id][1] ?? '') ?: tr_tekst((string) ($x['beskrivelse'] ?? ''));
        }
    }
    $D['omradeliste'] = array_map(static fn($o) => $D['omrader'][$o['id']], $D['omradeliste']);
    foreach ($D['eiere'] as $id => $_) {
        $D['eiere'][$id]['navn'] = $n['eiere'][$id] ?? $D['eiere'][$id]['navn'];
    }
    foreach ($D['tjenester'] as $id => $t) {
        [$tittel, $om] = ($n['tjenester'][$id] ?? []) + ['', ''];
        $D['tjenester'][$id]['tittel'] = $tittel ?: $t['tittel'];
        if ($tittel === '' && !preg_match(ENGELSK, $t['tittel'])) {
            $D['meta']['nbTitler'][] = (string) $id;
        }
        $D['tjenester'][$id]['beskrivelse'] = $om === '' ? $t['beskrivelse'] : (mb_strlen($om) > 400 ? rtrim((string) preg_replace('/\s+\S*$/u', '', mb_substr($om, 0, 400)), ' ,.;:') . ' …' : $om);
        $D['tjenester'][$id]['eier'] = $n['eiere'][$t['eierId'] ?? ''] ?? $t['eier'];
    }
    // Alfabetisk etter navnet på språket, som bygget gjør på bokmål.
    $etter = static fn($a, $b) => sammenlign_norsk($a['navn'], $b['navn']);
    uasort($D['eiere'], $etter);
    usort($D['omradeliste'], static fn($a, $b) => ($a['gruppetype'] !== 'Organisasjon') <=> ($b['gruppetype'] !== 'Organisasjon') ?: $etter($a, $b));
    $D['meta']['handlinger'] = array_map('tr_tekst', $D['meta']['handlinger'] ?? []);
    return $D;
}

/** Vises beskrivelsen på bokmål fordi etaten ikke har lagt den inn på språket? Korte tekster kan være like på nynorsk, og noen er engelske på alle språk. */
function sprak_mangler(string $id, string $bokmaal): bool
{
    return (sprak_navn()['tjenester'][$id][1] ?? '') === '' && preg_match_all('/\p{L}+/u', $bokmaal) > 3 && !preg_match(ENGELSK, $bokmaal);
}

/** Tjenestedetaljene (feltene i tjenester-detaljer.json) på språket; etikettene tas av sprak_svar(). */
function sprak_detaljer(string $id, array $felt): array
{
    $t = sprak_navn()['tjenester'][$id] ?? [];
    foreach ($felt as &$f) {
        $ny = $t[['title' => 0, 'description' => 1, 'rightDescription' => 2][$f['felt'] ?? ''] ?? 9] ?? '';
        if ($ny !== '' && is_string($f['verdi'] ?? null)) {
            $f['verdi'] = $ny;
        }
        if (is_array($f['verdi'] ?? null) && isset($f['verdi']['id'], $f['verdi']['navn'])) { // tjenesteeieren
            $f['verdi']['navn'] = sprak_navn()['eiere'][$f['verdi']['id']] ?? $f['verdi']['navn'];
        }
        if (isset($f['tekst']) && is_string($f['tekst'])) { // også «Privatperson, Virksomhet»
            $f['tekst'] = implode(', ', array_map('tr_tekst', explode(', ', $f['tekst'])));
        }
    }
    return $felt;
}

/** Linjene i endringsloggen er lagret på bokmål. Navnene står også i ref, så de byttes i teksten før resten oversettes. */
function sprak_logg(array $D, array $x): array
{
    $navn = static fn(string $type, ?string $id, string $ellers): string => ($id === null ? null : objektnavn($D, $type, $id)) ?? $ellers;
    $bytt = [];
    foreach ($x['ref'] as $i => $r) {
        $bytt[$r[2]] = $x['ref'][$i][2] = $navn($r[0], $r[1], $r[2]);
    }
    $x['navn'] = $navn($x['type'], $x['id'], $x['navn']);
    $x['eier'] = $D['eiere'][$x['eierId'] ?? '']['navn'] ?? $x['eier'];
    $ord = sprak_ord()[0];
    $faste = array_intersect_key($ord, array_flip(['Lagt til:', 'Tatt ut:', 'Gis nå av', 'Gis ikke lenger av', 'Endrede handlinger for', 'Ble gitt av']));
    if (strtok($x['tekst'], ' ') !== false && ($x['kat'] === 'borte' || preg_match('/^(?:' . implode('|', array_map('preg_quote', array_keys($faste))) . ') /u', $x['tekst']))) {
        $t = strtr($x['tekst'], array_filter($bytt, static fn($k) => $k !== '', ARRAY_FILTER_USE_KEY));
        $t = strtr($t, $faste);
        $x['tekst'] = (string) preg_replace_callback('/ og (\d+) til(?=\. |$)/u', static fn($m) => tr_tekst($m[0]), $t);
    } else {
        $x['tekst'] = implode('. ', array_map(static fn($t) => str_starts_with($t, 'Endret: ')
            ? tr_tekst('Endret:') . ' ' . implode(', ', array_map('tr_tekst', explode(', ', substr($t, 8)))) : tr_tekst($t), explode('. ', $x['tekst'])));
    }
    foreach ($x['endr'] ?? [] as $i => $e) {
        $x['endr'][$i][0] = $bytt[$e[0]] ?? tr_tekst($e[0]);
        // Koder som «Les, Skriv» og «Ja» oversettes. Tekster fra Altinn står som de er.
        foreach (array_slice($e, 1, null, true) as $j => $v) {
            $deler = explode(', ', $v);
            if ($v !== '' && array_diff_key(array_flip($deler), $ord)) {
                $x['endr'][$i][3] = true; // står på bokmål
            } elseif ($v !== '') {
                $x['endr'][$i][$j] = implode(', ', array_map(static fn($d) => $ord[$d], $deler));
            }
        }
    }
    return $x;
}

/** Kartfila på språket. Plasseringene er de samme. */
function sprak_kart(string $json): string
{
    $k = json_decode($json, true, 512, JSON_THROW_ON_ERROR);
    $n = sprak_navn();
    $omr = array_column(json_decode((string) file_get_contents(datamappe() . '/omrader.json'), true) ?: [], 'id', 'navn');
    $omrade = static fn(string $nb): string => ($n['omrader'][$omr[$nb] ?? ''][0] ?? '') ?: tr_tekst($nb);
    foreach ($k['id']['s'] as $i => $id) {
        $k['s']['n'][$i] = ($n['tjenester'][$id][0] ?? '') ?: $k['s']['n'][$i];
    }
    foreach ($k['id']['e'] as $i => $id) {
        $k['e'][$i][0] = $n['eiere'][$id] ?? $k['e'][$i][0];
    }
    foreach ($k['id']['p'] as $i => $id) {
        $k['p'][$i][0] = ($n['pakker'][$id][0] ?? '') ?: $k['p'][$i][0];
        $k['p'][$i][3] = $omrade($k['p'][$i][3]);
    }
    foreach ($k['id']['r'] as $i => $id) {
        $k['r'][$i][0] = ($n['roller'][$id][0] ?? '') ?: tr_tekst($k['r'][$i][0]);
    }
    foreach ($k['th'] as $i => $t) {
        $k['th'][$i][0] = $omrade($t[0]);
        $k['th'][$i][1] = explode("\n", wordwrap($k['th'][$i][0], 18, "\n"));
    }
    $k['rk'] = array_map('tr_tekst', $k['rk']);
    $k['gr'] = array_map('tr_tekst', $k['gr']);
    $k['ty'] = array_map('tr_tekst', $k['ty']);
    foreach ($k['acts'] as $i => $a) {
        $k['acts'][$i][0] = implode(' · ', array_map('tr_tekst', explode(' · ', $a[0])));
    }
    return json_encode($k, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR | JSON_PRESERVE_ZERO_FRACTION);
}

/** Etiketter, statuser og andre faste tekster i et svar. Id-er og koder står som de er; $bare: ta bare disse nøklene. */
function sprak_svar(mixed $v, ?array $bare = null, string|int $nokkel = ''): mixed
{
    if (is_array($v) || $v instanceof stdClass) {
        foreach ($v as $k => $x) {
            $ny = sprak_svar($x, $bare, is_int($k) ? $nokkel : $k);
            is_array($v) ? $v[$k] = $ny : $v->$k = $ny;
        }
        return $v;
    }
    if (!is_string($v) || $v === '' || ($bare !== null && !in_array($nokkel, $bare, true))
        || in_array($nokkel, ['id', 'urn', 'kode', 'felt', 'type', 'kat', 'gruppetype', 'eierId', 'referanse', 'lenke', 'ikon'], true)) {
        return $v;
    }
    return $bare === null ? (sprak_ord()[0][$v] ?? (preg_match('/^\d{1,2}\. \p{L}+ \d{4}$/u', $v) ? tr_tekst($v) : $v)) : tr_tekst($v);
}
