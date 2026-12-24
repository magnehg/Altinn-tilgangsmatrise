<?php
/**
 * Navigatøren – hjelpefunksjoner som gjør at PHP-utgaven av datahentingen (bygg-data.php og kartlayout.php)
 * gir nøyaktig de samme filene som den tidligere Python-utgaven, byte for byte.
 *
 * Det som må etterlignes:
 *   - JSON som Pythons json.dump(ensure_ascii=False, separators=(',', ':')): flyttall som Pythons repr
 *     (1380.0, ikke 1380), tomme objekter som {} og tomme lister som [].
 *   - Pythons sannhetsverdier («0» er sann, tom ordbok er usann), mellomrom slik str.isspace() forstår dem
 *     (også \xa0, \u202f, \u2028 …), strip(), split() og splitlines().
 *   - round(): bankers avrunding, og round(x, 1) korrekt avrundet ut fra den eksakte desimalverdien.
 *   - math.fma (eksakt a*b+c med én avrunding) og math.dist (CPythons vector_norm), bare med flyttall.
 *   - Rekkefølgen i et CPython-sett av punktpar (hash(float), hash(tuple) og set-tabellen i CPython 3.13),
 *     fordi omrissene av temafeltene i Datakart avhenger av den.
 * Ingen utvidelser utover standard PHP 8.1+ (mbstring trengs), ingen bcmath/gmp: alt regnes i 64-bit heltall
 * og IEEE-754-flyttall.
 */
declare(strict_types=1);

namespace Navigatoren\Bygg;

use stdClass;

// Flyttall skrives med korteste sifferfølge som gir samme tall tilbake (som Pythons repr).
if (function_exists('ini_set')) {
    ini_set('serialize_precision', '-1');
}

const JSON_VALG = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_LINE_TERMINATORS | JSON_THROW_ON_ERROR;

/** Tegnene Pythons str.isspace() regner som mellomrom (brukes i regex-klasser, med /u). */
const PY_MELLOMROM = '\x{9}-\x{d}\x{1c}-\x{20}\x{85}\x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}';

/* ---------- JSON ---------- */

/**
 * En JSON-ordbok som PHP ellers ville forveksle med en liste: nøklene er "0", "1" … "n-1" i rekkefølge, så PHP-arrayen
 * får heltallsnøklene 0..n-1 og array_is_list() blir sann. Python beholder den som dict ({"0": …}), og det gjør vi også.
 */
final class TallDikt extends \ArrayObject
{
}

/** Et heltall fra JSON som ikke får plass i PHP_INT_MAX. Python beholder det eksakt, og det skrives tilbake som sifrene. */
final class StortTall implements \JsonSerializable
{
    public function __construct(public readonly string $sifre)
    {
    }

    public function __toString(): string
    {
        return $this->sifre;
    }

    public function jsonSerialize(): mixed
    {
        return $this->sifre;
    }
}

/** Merket for store heltall mens JSON-teksten tolkes (tilfeldig per prosess, så ingen ekte tekst kan ligne). */
function stort_merke(): string
{
    static $m = null;
    return $m ??= "\u{0}STORTTALL-" . bin2hex(random_bytes(8)) . ':';
}

/** Leser JSON slik Python gjør: objekter blir PHP-arrayer med nøkler, tomme objekter blir et tomt stdClass ({}). */
function json_les(string $tekst): mixed
{
    // Heltall over PHP_INT_MAX ville blitt flyttall. De gjøres om til merkede strenger før tolkingen og til StortTall
    // etterpå. Raskt forbi når teksten ikke har 19 sifre etter hverandre.
    if (preg_match('/[0-9]{19}/', $tekst)) {
        $merke = json_encode(stort_merke(), JSON_THROW_ON_ERROR);
        $merke = substr($merke, 1, -1);
        $tekst = preg_replace_callback('/"(?:[^"\\\\]++|\\\\.)*+"|(?<![\w.+-])-?[0-9]{19,}+(?![\w.])/s', static function (array $m) use ($merke): string {
            $t = $m[0];
            if ($t[0] === '"') {
                return $t;
            }
            $neg = $t[0] === '-';
            $sifre = $neg ? substr($t, 1) : $t;
            $grense = $neg ? '9223372036854775808' : '9223372036854775807';
            if (strlen($sifre) === 19 && strcmp($sifre, $grense) <= 0) {
                return $t;
            }
            return '"' . $merke . $t . '"';
        }, $tekst, -1, $antall);
        if ($antall > 0 && str_contains($tekst, $merke)) {
            return fra_json(json_decode($tekst, false, 4096, JSON_THROW_ON_ERROR), true);
        }
    }
    return fra_json(json_decode($tekst, false, 4096, JSON_THROW_ON_ERROR));
}

/** Gjør json_decode-resultatet om til Python-lik form ($store: se etter merkede store heltall i strengene). */
function fra_json(mixed $v, bool $store = false): mixed
{
    if ($v instanceof stdClass) {
        $a = get_object_vars($v);
        if (!$a) {
            return new stdClass();
        }
        foreach ($a as $k => $x) {
            if (is_array($x) || is_object($x) || ($store && is_string($x))) {
                $a[$k] = fra_json($x, $store);
            }
        }
        // {"0": …, "1": …} ville sett ut som en liste; merk den så den forblir en ordbok.
        return array_is_list($a) ? new TallDikt($a) : $a;
    }
    if (is_array($v)) {
        foreach ($v as $k => $x) {
            if (is_array($x) || is_object($x) || ($store && is_string($x))) {
                $v[$k] = fra_json($x, $store);
            }
        }
        return $v;
    }
    if ($store && is_string($v) && $v !== '' && $v[0] === "\0" && str_starts_with($v, stort_merke())) {
        return new StortTall(substr($v, strlen(stort_merke())));
    }
    return $v;
}

/** Ordbok som kan være tom: tom blir stdClass, så den skrives som {} (ikke []). */
function dikt(array $a): array|stdClass
{
    return $a ? $a : new stdClass();
}

/** Er verdien en ordbok (Python dict)? Lister er arrayer med nøklene 0..n-1; tom ordbok er stdClass. */
function er_dikt(mixed $v): bool
{
    return $v instanceof stdClass || $v instanceof TallDikt || (is_array($v) && $v && !array_is_list($v));
}

function er_liste(mixed $v): bool
{
    return is_array($v) && array_is_list($v);
}

/** dict.get(k): null når verdien ikke er en ordbok eller nøkkelen mangler. */
function g(mixed $d, string $k): mixed
{
    if ($d instanceof TallDikt) {
        return $d->offsetExists($k) ? $d[$k] : null;
    }
    return is_array($d) && array_key_exists($k, $d) ? $d[$k] : null;
}

/** JSON som Pythons json.dumps(v, ensure_ascii=False, separators=(',', ':')). */
function json_skriv(mixed $v): string
{
    if (is_array($v)) {
        if (!$v) {
            return '[]';
        }
        if (array_is_list($v)) {
            $d = [];
            foreach ($v as $x) {
                $d[] = json_skriv($x);
            }
            return '[' . implode(',', $d) . ']';
        }
        $d = [];
        foreach ($v as $k => $x) {
            $d[] = json_encode((string) $k, JSON_VALG) . ':' . json_skriv($x);
        }
        return '{' . implode(',', $d) . '}';
    }
    if ($v instanceof stdClass) {
        return '{}';
    }
    if ($v instanceof TallDikt) {
        $d = [];
        foreach ($v as $k => $x) {
            $d[] = json_encode((string) $k, JSON_VALG) . ':' . json_skriv($x);
        }
        return '{' . implode(',', $d) . '}';
    }
    if ($v instanceof StortTall) {
        return $v->sifre;
    }
    if (is_float($v)) {
        return pyfloat($v);
    }
    return json_encode($v, JSON_VALG);
}

/** Flat ordbok med heltall som json.dumps(v, ensure_ascii=False) med standardskilletegn («, » og «: »). */
function json_skriv_luftig(array $v): string
{
    $d = [];
    foreach ($v as $k => $x) {
        $d[] = json_encode((string) $k, JSON_VALG) . ': ' . json_skriv($x);
    }
    return '{' . implode(', ', $d) . '}';
}

/** Flyttall som Pythons repr(): korteste sifre, «.0» på hele tall, e-notasjon når eksponenten er < -4 eller > 16. */
function pyfloat(float $x): string
{
    if (is_nan($x)) {
        return 'NaN';
    }
    if (is_infinite($x)) {
        return $x > 0 ? 'Infinity' : '-Infinity';
    }
    if ($x == 0.0) {
        return (fdiv(1.0, $x) < 0) ? '-0.0' : '0.0';
    }
    $r = json_encode($x, JSON_VALG); // korteste sifre (serialize_precision = -1), men PHPs egen formatering
    if (!preg_match('/^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/', $r, $m)) {
        throw new \RuntimeException('Uventet flyttallsformat: ' . $r);
    }
    $fortegn = $m[1];
    $heltall = $m[2];
    $brok = $m[3] ?? '';
    $eksp = isset($m[4]) && $m[4] !== '' ? (int) $m[4] : 0;
    $sifre = $heltall . $brok;
    $decpt = strlen($heltall) + $eksp; // desimalkommaets plass i forhold til starten av $sifre
    $null = strspn($sifre, '0');
    $sifre = substr($sifre, $null);
    $decpt -= $null;
    $sifre = rtrim($sifre, '0');
    if ($sifre === '') {
        return $fortegn . '0.0';
    }
    if ($decpt <= -4 || $decpt > 16) {
        $e = $decpt - 1;
        $man = $sifre[0] . (strlen($sifre) > 1 ? '.' . substr($sifre, 1) : '');
        return $fortegn . $man . 'e' . ($e < 0 ? '-' : '+') . str_pad((string) abs($e), 2, '0', STR_PAD_LEFT);
    }
    if ($decpt <= 0) {
        return $fortegn . '0.' . str_repeat('0', -$decpt) . $sifre;
    }
    if ($decpt >= strlen($sifre)) {
        return $fortegn . $sifre . str_repeat('0', $decpt - strlen($sifre)) . '.0';
    }
    return $fortegn . substr($sifre, 0, $decpt) . '.' . substr($sifre, $decpt);
}

/* ---------- Python-semantikk ---------- */

/** Pythons bool(v). */
function sann(mixed $v): bool
{
    if ($v === null || $v === false || $v === '' || $v === 0 || $v === 0.0 || $v === []) {
        return false;
    }
    if ($v instanceof stdClass) {
        return (bool) get_object_vars($v);
    }
    if ($v instanceof TallDikt) {
        return count($v) > 0;
    }
    return true;
}

/** Pythons «a or b or …»: første sanne verdi, ellers den siste. */
function eller(mixed ...$v): mixed
{
    foreach ($v as $x) {
        if (sann($x)) {
            return $x;
        }
    }
    return $v[count($v) - 1];
}

function py_strip(string $s): string
{
    return preg_replace('/^[' . PY_MELLOMROM . ']+|[' . PY_MELLOMROM . ']+$/u', '', $s);
}

/** str.split() uten argument. */
function py_split(string $s): array
{
    $d = preg_split('/[' . PY_MELLOMROM . ']+/u', $s, -1, PREG_SPLIT_NO_EMPTY);
    return $d === false ? [] : $d;
}

/** str.splitlines(). */
function py_splitlines(string $s): array
{
    if ($s === '') {
        return [];
    }
    $d = preg_split('/\r\n|[\n\r\x{b}\x{c}\x{1c}\x{1d}\x{1e}\x{85}\x{2028}\x{2029}]/u', $s);
    if (end($d) === '') {
        array_pop($d); // et avsluttende linjeskift gir ikke en tom siste linje
    }
    return $d;
}

/**
 * str.lower(). mb_strtolower følger regelen for gresk sluttsigma (Σ → ς på slutten av et ord) først fra PHP 8.3;
 * på 8.1/8.2 gjøres den her, som i CPython (handle_capital_sigma). «Cased» og «case-ignorable» er tilnærmet med
 * Unicode-kategorier (Lu/Ll/Lt og Mn/Me/Cf/Lm/Sk pluss de vanlige skilletegnene), som dekker alle vanlige navn.
 */
function py_lower(string $s): string
{
    if (PHP_VERSION_ID >= 80300 || !str_contains($s, "\u{3a3}")) {
        return mb_strtolower($s, 'UTF-8');
    }
    return lower_med_sluttsigma($s);
}

/** Små bokstaver med Pythons regel for Σ (brukes på PHP < 8.3, og i testene). */
function lower_med_sluttsigma(string $s): string
{
    $tegn = mb_str_split($s, 1, 'UTF-8');
    $cased = static fn(string $c): bool => preg_match('/^[\p{Lu}\p{Ll}\p{Lt}]$/u', $c) === 1;
    $ignorer = static fn(string $c): bool => preg_match(
        "/^[\\p{Mn}\\p{Me}\\p{Cf}\\p{Lm}\\p{Sk}'.:^`\\x{a8}\\x{ad}\\x{af}\\x{b4}\\x{b7}\\x{b8}\\x{387}\\x{55f}\\x{5f4}\\x{2018}\\x{2019}\\x{2024}\\x{2027}\\x{fe13}\\x{fe52}\\x{fe55}\\x{ff07}\\x{ff0e}\\x{ff1a}]$/u", $c) === 1;
    $ut = '';
    $n = count($tegn);
    foreach ($tegn as $i => $c) {
        if ($c !== "\u{3a3}") {
            $ut .= mb_strtolower($c, 'UTF-8');
            continue;
        }
        $j = $i - 1;
        while ($j >= 0 && $ignorer($tegn[$j])) {
            $j--;
        }
        $slutt = $j >= 0 && $cased($tegn[$j]);
        if ($slutt && $i + 1 < $n) {
            $j = $i + 1;
            while ($j < $n && $ignorer($tegn[$j])) {
                $j++;
            }
            $slutt = $j === $n || !$cased($tegn[$j]);
        }
        $ut .= $slutt ? "\u{3c2}" : "\u{3c3}";
    }
    return $ut;
}

/* ---------- html.unescape ---------- */

// Tabellene er hentet fra Pythons html-modul (html._invalid_charrefs, html._invalid_codepoints og navnene i
// html.entities.html5 uten semikolon). Navnene med semikolon gir html_entity_decode(ENT_HTML5) likt (alle 2125 sjekket).
const HTML_UGYLDIGE_TEGNREF = [0x0 => "\u{fffd}", 0xd => "\u{d}", 0x80 => "\u{20ac}", 0x81 => "\u{81}", 0x82 => "\u{201a}", 0x83 => "\u{192}", 0x84 => "\u{201e}", 0x85 => "\u{2026}", 0x86 => "\u{2020}", 0x87 => "\u{2021}", 0x88 => "\u{2c6}", 0x89 => "\u{2030}", 0x8a => "\u{160}", 0x8b => "\u{2039}", 0x8c => "\u{152}", 0x8d => "\u{8d}", 0x8e => "\u{17d}", 0x8f => "\u{8f}", 0x90 => "\u{90}", 0x91 => "\u{2018}", 0x92 => "\u{2019}", 0x93 => "\u{201c}", 0x94 => "\u{201d}", 0x95 => "\u{2022}", 0x96 => "\u{2013}", 0x97 => "\u{2014}", 0x98 => "\u{2dc}", 0x99 => "\u{2122}", 0x9a => "\u{161}", 0x9b => "\u{203a}", 0x9c => "\u{153}", 0x9d => "\u{9d}", 0x9e => "\u{17e}", 0x9f => "\u{178}"];
const HTML_UGYLDIGE_KODEPUNKTER = [[0x1, 0x8], [0xb, 0xb], [0xe, 0x1f], [0x7f, 0x9f], [0xfdd0, 0xfdef], [0xfffe, 0xffff], [0x1fffe, 0x1ffff], [0x2fffe, 0x2ffff], [0x3fffe, 0x3ffff], [0x4fffe, 0x4ffff], [0x5fffe, 0x5ffff], [0x6fffe, 0x6ffff], [0x7fffe, 0x7ffff], [0x8fffe, 0x8ffff], [0x9fffe, 0x9ffff], [0xafffe, 0xaffff], [0xbfffe, 0xbffff], [0xcfffe, 0xcffff], [0xdfffe, 0xdffff], [0xefffe, 0xeffff], [0xffffe, 0xfffff], [0x10fffe, 0x10ffff]];
const HTML5_UTEN_SEMIKOLON = ['AElig' => "\u{c6}", 'AMP' => "&", 'Aacute' => "\u{c1}", 'Acirc' => "\u{c2}", 'Agrave' => "\u{c0}", 'Aring' => "\u{c5}", 'Atilde' => "\u{c3}", 'Auml' => "\u{c4}", 'COPY' => "\u{a9}", 'Ccedil' => "\u{c7}", 'ETH' => "\u{d0}", 'Eacute' => "\u{c9}", 'Ecirc' => "\u{ca}", 'Egrave' => "\u{c8}", 'Euml' => "\u{cb}", 'GT' => ">", 'Iacute' => "\u{cd}", 'Icirc' => "\u{ce}", 'Igrave' => "\u{cc}", 'Iuml' => "\u{cf}", 'LT' => "<", 'Ntilde' => "\u{d1}", 'Oacute' => "\u{d3}", 'Ocirc' => "\u{d4}", 'Ograve' => "\u{d2}", 'Oslash' => "\u{d8}", 'Otilde' => "\u{d5}", 'Ouml' => "\u{d6}", 'QUOT' => "\u{22}", 'REG' => "\u{ae}", 'THORN' => "\u{de}", 'Uacute' => "\u{da}", 'Ucirc' => "\u{db}", 'Ugrave' => "\u{d9}", 'Uuml' => "\u{dc}", 'Yacute' => "\u{dd}", 'aacute' => "\u{e1}", 'acirc' => "\u{e2}", 'acute' => "\u{b4}", 'aelig' => "\u{e6}", 'agrave' => "\u{e0}", 'amp' => "&", 'aring' => "\u{e5}", 'atilde' => "\u{e3}", 'auml' => "\u{e4}", 'brvbar' => "\u{a6}", 'ccedil' => "\u{e7}", 'cedil' => "\u{b8}", 'cent' => "\u{a2}", 'copy' => "\u{a9}", 'curren' => "\u{a4}", 'deg' => "\u{b0}", 'divide' => "\u{f7}", 'eacute' => "\u{e9}", 'ecirc' => "\u{ea}", 'egrave' => "\u{e8}", 'eth' => "\u{f0}", 'euml' => "\u{eb}", 'frac12' => "\u{bd}", 'frac14' => "\u{bc}", 'frac34' => "\u{be}", 'gt' => ">", 'iacute' => "\u{ed}", 'icirc' => "\u{ee}", 'iexcl' => "\u{a1}", 'igrave' => "\u{ec}", 'iquest' => "\u{bf}", 'iuml' => "\u{ef}", 'laquo' => "\u{ab}", 'lt' => "<", 'macr' => "\u{af}", 'micro' => "\u{b5}", 'middot' => "\u{b7}", 'nbsp' => "\u{a0}", 'not' => "\u{ac}", 'ntilde' => "\u{f1}", 'oacute' => "\u{f3}", 'ocirc' => "\u{f4}", 'ograve' => "\u{f2}", 'ordf' => "\u{aa}", 'ordm' => "\u{ba}", 'oslash' => "\u{f8}", 'otilde' => "\u{f5}", 'ouml' => "\u{f6}", 'para' => "\u{b6}", 'plusmn' => "\u{b1}", 'pound' => "\u{a3}", 'quot' => "\u{22}", 'raquo' => "\u{bb}", 'reg' => "\u{ae}", 'sect' => "\u{a7}", 'shy' => "\u{ad}", 'sup1' => "\u{b9}", 'sup2' => "\u{b2}", 'sup3' => "\u{b3}", 'szlig' => "\u{df}", 'thorn' => "\u{fe}", 'times' => "\u{d7}", 'uacute' => "\u{fa}", 'ucirc' => "\u{fb}", 'ugrave' => "\u{f9}", 'uml' => "\u{a8}", 'uuml' => "\u{fc}", 'yacute' => "\u{fd}", 'yen' => "\u{a5}", 'yuml' => "\u{ff}"];


/** Pythons html.unescape(): også entiteter uten semikolon, cp1252-tallene 0x80–0x9f, &#0; og ugyldige kodepunkter. */
function py_html_unescape(string $s): string
{
    if (!str_contains($s, '&')) {
        return $s;
    }
    return preg_replace_callback('/&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)/u', static function (array $m): string {
        $r = $m[1];
        if ($r[0] === '#') {
            $hex = $r[1] === 'x' || $r[1] === 'X';
            $sifre = ltrim(rtrim(substr($r, $hex ? 2 : 1), ';'), '0');
            if ($sifre === '') {
                $num = 0;
            } elseif (strlen($sifre) > ($hex ? 7 : 8)) {
                return "\u{fffd}"; // større enn 0x10FFFF
            } else {
                $num = $hex ? (int) hexdec($sifre) : (int) $sifre;
            }
            if (isset(HTML_UGYLDIGE_TEGNREF[$num])) {
                return HTML_UGYLDIGE_TEGNREF[$num];
            }
            if (($num >= 0xD800 && $num <= 0xDFFF) || $num > 0x10FFFF) {
                return "\u{fffd}";
            }
            foreach (HTML_UGYLDIGE_KODEPUNKTER as [$fra, $til]) {
                if ($num >= $fra && $num <= $til) {
                    return '';
                }
            }
            return mb_chr($num, 'UTF-8');
        }
        if (str_ends_with($r, ';')) {
            $d = html_entity_decode('&' . $r, ENT_QUOTES | ENT_HTML5, 'UTF-8');
            if ($d !== '&' . $r) {
                return $d;
            }
        } elseif (isset(HTML5_UTEN_SEMIKOLON[$r])) {
            return HTML5_UTEN_SEMIKOLON[$r];
        }
        // lengste navn uten semikolon som teksten begynner med (som standarden sier)
        for ($x = mb_strlen($r, 'UTF-8') - 1; $x > 1; $x--) {
            $p = mb_substr($r, 0, $x, 'UTF-8');
            if (isset(HTML5_UTEN_SEMIKOLON[$p])) {
                return HTML5_UTEN_SEMIKOLON[$p] . mb_substr($r, $x, null, 'UTF-8');
            }
        }
        return '&' . $r;
    }, $s);
}

/** Pythons innebygde str-sammenligning (kodepunkter = UTF-8-bytes). */
function sml(mixed $a, mixed $b): int
{
    return strcmp((string) $a, (string) $b) <=> 0;
}

/** sorted() for strenger. */
function sortert(array $a): array
{
    $a = array_map('strval', array_values($a));
    usort($a, 'strcmp');
    return $a;
}

/** Nøklene i en ordbok som strenger, sortert (sorted(dict)). */
function sorterte_nokler(array|stdClass|TallDikt $d): array
{
    if ($d instanceof TallDikt) {
        return sortert(array_keys($d->getArrayCopy()));
    }
    return is_array($d) ? sortert(array_keys($d)) : [];
}

/** Unike verdier i første rekkefølge (list(dict.fromkeys(x))). */
function unike(array $a): array
{
    $sett = [];
    $ut = [];
    foreach ($a as $x) {
        $n = is_string($x) ? 's' . $x : serialize($x);
        if (!isset($sett[$n])) {
            $sett[$n] = true;
            $ut[] = $x;
        }
    }
    return $ut;
}

/** Stabil sortering etter nøkkel (sorted(a, key=f)); nøkkelen er tall, streng eller liste av slike (tuppel). */
function sorter_etter(array $a, callable $nokkel): array
{
    $a = array_values($a);
    $k = array_map($nokkel, $a);
    $i = array_keys($a);
    usort($i, static fn($x, $y) => sml_tuppel($k[$x], $k[$y]));
    $ut = [];
    foreach ($i as $j) {
        $ut[] = $a[$j];
    }
    return $ut;
}

function sml_tuppel(mixed $a, mixed $b): int
{
    if (is_array($a)) {
        $n = min(count($a), count($b));
        for ($i = 0; $i < $n; $i++) {
            $c = sml_tuppel($a[$i], $b[$i]);
            if ($c !== 0) {
                return $c;
            }
        }
        return count($a) <=> count($b);
    }
    if (is_string($a)) {
        return strcmp($a, (string) $b) <=> 0;
    }
    return $a <=> $b;
}

/* ---------- avrunding ---------- */

/** round(x) i Python: nærmeste heltall, halvveis til partall. Returnerer int. */
function pyround(float $x): int
{
    $f = floor($x);
    $d = $x - $f;
    if ($d > 0.5) {
        return (int) $f + 1;
    }
    if ($d < 0.5) {
        return (int) $f;
    }
    return fmod($f, 2.0) == 0.0 ? (int) $f : (int) $f + 1;
}

/** round(x) i Python som flyttall (for mellomregning der heltallet deles på nytt). */
function pyround_f(float $x): float
{
    $f = floor($x);
    $d = $x - $f;
    if ($d > 0.5) {
        return $f + 1.0;
    }
    if ($d < 0.5) {
        return $f;
    }
    return fmod($f, 2.0) == 0.0 ? $f : $f + 1.0;
}

/**
 * round(x, 1) i Python: korrekt avrundet ut fra den eksakte desimalverdien, halvveis til partall.
 * PHPs sprintf bruker samme dtoa-algoritme (PHPs egen round() gjør det ikke, den har en forhåndsavrunding).
 */
function pyround1(float $x): float
{
    $r = (float) sprintf('%.1F', $x);
    return $r == 0.0 && $x < 0 ? -0.0 : $r;
}

/* ---------- eksakt flyttallsaritmetikk ---------- */

function biter(float $x): int
{
    return unpack('q', pack('d', $x))[1];
}

function fra_biter(int $b): float
{
    return unpack('d', pack('q', $b))[1];
}

/** Veltkamp-splitt: x = hi + lo eksakt, hver del med høyst 26 signifikante biter. */
function splitt(float $x): array
{
    $t = $x * 134217729.0;
    $hi = $t - ($t - $x);
    return [$hi, $x - $hi];
}

/** Feilen i produktet a*b (TwoProduct, Dekker): a*b = p + feil eksakt (uten under-/overflyt). */
function produktfeil(float $a, float $b, float $p): float
{
    [$ah, $al] = splitt($a);
    [$bh, $bl] = splitt($b);
    return (($ah * $bh - $p) + $ah * $bl + $al * $bh) + $al * $bl;
}

/**
 * math.fma(a, b, c) = a*b+c med én avrunding, bare med flyttall (Boldo og Melquiond: TwoProduct, TwoSum og
 * summering med «round to odd»). Gir samme svar som Python 3.13s math.fma for dataene her (testet på alle
 * kall i kartberegningen og en million tilfeldige verdier).
 */
function fma(float $a, float $b, float $c): float
{
    $p = $a * $b;
    $e = produktfeil($a, $b, $p);
    $th = $c + $p;
    $bb = $th - $c;
    $tl = ($c - ($th - $bb)) + ($p - $bb);
    $z = $tl + $e;
    $bb = $z - $tl;
    $ee = ($tl - ($z - $bb)) + ($e - $bb);
    if ($ee != 0.0 && (biter($z) & 1) === 0) {
        $z = fra_biter(biter($z) + ((($ee > 0) === ($z > 0)) ? 1 : -1));
    }
    return $th + $z;
}

/** frexp(x) for normale tall: [m, e] med x = m * 2**e og 0.5 <= |m| < 1. */
function frexp(float $x): array
{
    if ($x == 0.0 || is_nan($x) || is_infinite($x)) {
        return [$x, 0];
    }
    $b = biter($x);
    $e = ($b >> 52) & 0x7ff;
    if ($e === 0) { // subnormalt: skaler opp først
        [$m, $e2] = frexp($x * 18014398509481984.0); // 2**54
        return [$m, $e2 - 54];
    }
    $m = fra_biter(($b & ~(0x7ff << 52)) | (1022 << 52));
    return [$m, $e - 1022];
}

/** math.dist(p, q) for to punkter i planet, som CPythons vector_norm (nøyaktig avrundet hypotenus). */
function dist(float $px, float $py, float $qx, float $qy): float
{
    $v = [abs($px - $qx), abs($py - $qy)];
    $max = $v[0] > $v[1] ? $v[0] : $v[1];
    if (is_infinite($max) || $max == 0.0) {
        return $max;
    }
    [, $max_e] = frexp($max);
    if ($max_e < -1023) {
        return sqrt($v[0] * $v[0] + $v[1] * $v[1]); // forekommer ikke her
    }
    $scale = 2.0 ** (-$max_e);
    $csum = 1.0;
    $frac1 = 0.0;
    $frac2 = 0.0;
    foreach ($v as $x) {
        $x *= $scale;
        $hi = $x * $x;
        $lo = produktfeil($x, $x, $hi);
        $s = $csum + $hi;
        $frac2 += ($csum - $s) + $hi;
        $csum = $s;
        $frac1 += $lo;
    }
    $h = sqrt($csum - 1.0 + ($frac1 + $frac2));
    $hi = -$h * $h;
    $lo = produktfeil(-$h, $h, $hi);
    $s = $csum + $hi;
    $frac2 += ($csum - $s) + $hi;
    $csum = $s;
    $frac1 += $lo;
    $x = $csum - 1.0 + ($frac1 + $frac2);
    $h += $x / (2.0 * $h);
    return $h / $scale;
}

/* ---------- rekkefølgen i et CPython-sett ---------- */

const HASH_MOD = (1 << 61) - 1;
const XXPRIME_1 = -7046029288634856825; // 11400714785074694791 som 64-bit bitmønster
const XXPRIME_2 = -4417276706812531889; // 14029467366897019727
const XXPRIME_5 = 2870177450012600261;

/** (a + b) mod 2**64 som bitmønster i en signert int (PHP gjør + om til flyttall ved overflyt). */
function u_add(int $a, int $b): int
{
    $lo = ($a & 0xffffffff) + ($b & 0xffffffff);
    $hi = (($a >> 32) & 0xffffffff) + (($b >> 32) & 0xffffffff) + ($lo >> 32);
    return (($hi & 0xffffffff) << 32) | ($lo & 0xffffffff);
}

/** (a * b) mod 2**64 med 16-bits lemmer. */
function u_mul(int $a, int $b): int
{
    $A = [$a & 0xffff, ($a >> 16) & 0xffff, ($a >> 32) & 0xffff, ($a >> 48) & 0xffff];
    $B = [$b & 0xffff, ($b >> 16) & 0xffff, ($b >> 32) & 0xffff, ($b >> 48) & 0xffff];
    $r = [0, 0, 0, 0];
    for ($i = 0; $i < 4; $i++) {
        $c = 0;
        for ($j = 0; $i + $j < 4; $j++) {
            $t = $r[$i + $j] + $A[$i] * $B[$j] + $c;
            $r[$i + $j] = $t & 0xffff;
            $c = $t >> 16;
        }
    }
    return ($r[3] << 48) | ($r[2] << 32) | ($r[1] << 16) | $r[0];
}

/** Logisk høyreskift (PHPs >> er aritmetisk). */
function u_shr(int $a, int $n): int
{
    return $n === 0 ? $a : (($a >> $n) & (PHP_INT_MAX >> ($n - 1)));
}

/** hash(float) i CPython (_Py_HashDouble). */
function hash_float(float $v): int
{
    [$m, $e] = frexp($v);
    $sign = 1;
    if ($m < 0) {
        $sign = -1;
        $m = -$m;
    }
    $x = 0;
    while ($m != 0.0) {
        $x = (($x << 28) & HASH_MOD) | u_shr($x, 33);
        $m *= 268435456.0;
        $e -= 28;
        $y = (int) $m;
        $m -= $y;
        $x += $y;
        if ($x >= HASH_MOD) {
            $x -= HASH_MOD;
        }
    }
    $e = $e >= 0 ? $e % 61 : 61 - 1 - ((-1 - $e) % 61);
    $x = (($x << $e) & HASH_MOD) | u_shr($x, 61 - $e);
    if ($sign < 0) {
        $x = -$x;
    }
    return $x === -1 ? -2 : $x;
}

/** hash(tuple) i CPython 3.13 (xxHash-basert tuplehash) av ferdige elementhasher. */
function hash_tuppel(array $lanes): int
{
    $acc = XXPRIME_5;
    foreach ($lanes as $l) {
        $acc = u_add($acc, u_mul($l, XXPRIME_2));
        $acc = ($acc << 31) | u_shr($acc, 33);
        $acc = u_mul($acc, XXPRIME_1);
    }
    $acc = u_add($acc, count($lanes) ^ (XXPRIME_5 ^ 3527539));
    return $acc === -1 ? 1546275796 : $acc;
}

/**
 * Et sett med samme iterasjonsrekkefølge som CPython 3.13s set (setobject.c): åpen adressering med
 * LINEAR_PROBES = 9, perturb-skift 5, start på 8 plasser og ny størrelse når fill*5 >= mask*3.
 * Nøklene identifiseres med en streng; hashen oppgis av den som legger inn.
 */
final class PySett
{
    private const LP = 9;
    private int $mask = 7;
    /** @var array<int, array{int, string}|null> */
    private array $tab;
    private int $fill = 0;
    private int $used = 0;
    /** @var array<string, true> */
    private array $finnes = [];

    public function __construct()
    {
        $this->tab = array_fill(0, 8, null);
    }

    public function har(string $nokkel): bool
    {
        return isset($this->finnes[$nokkel]);
    }

    public function legg_til(string $nokkel, int $hash): void
    {
        if (isset($this->finnes[$nokkel])) {
            return;
        }
        $mask = $this->mask;
        $i = $hash & $mask;
        $perturb = $hash;
        while (true) {
            $probes = ($i + self::LP <= $mask) ? self::LP : 0;
            $k = $i;
            while (true) {
                if ($this->tab[$k] === null) {
                    $this->tab[$k] = [$hash, $nokkel];
                    $this->finnes[$nokkel] = true;
                    $this->fill++;
                    $this->used++;
                    if ($this->fill * 5 >= $mask * 3) {
                        $this->ny_storrelse($this->used > 50000 ? $this->used * 2 : $this->used * 4);
                    }
                    return;
                }
                if ($probes === 0) {
                    break;
                }
                $probes--;
                $k++;
            }
            $perturb = u_shr($perturb, 5);
            $i = ($i * 5 + 1 + ($perturb & $mask)) & $mask;
        }
    }

    private function ny_storrelse(int $minused): void
    {
        $ns = 8;
        while ($ns <= $minused) {
            $ns <<= 1;
        }
        $gammel = $this->tab;
        $this->tab = array_fill(0, $ns, null);
        $this->mask = $ns - 1;
        foreach ($gammel as $e) {
            if ($e !== null) {
                $this->sett_inn_rent($e[1], $e[0]);
            }
        }
    }

    private function sett_inn_rent(string $nokkel, int $hash): void
    {
        $mask = $this->mask;
        $perturb = $hash;
        $i = $hash & $mask;
        while (true) {
            if ($this->tab[$i] === null) {
                $this->tab[$i] = [$hash, $nokkel];
                return;
            }
            if ($i + self::LP <= $mask) {
                for ($j = 1; $j <= self::LP; $j++) {
                    if ($this->tab[$i + $j] === null) {
                        $this->tab[$i + $j] = [$hash, $nokkel];
                        return;
                    }
                }
            }
            $perturb = u_shr($perturb, 5);
            $i = ($i * 5 + 1 + ($perturb & $mask)) & $mask;
        }
    }

    /** Nøklene i CPythons iterasjonsrekkefølge. */
    public function nokler(): array
    {
        $ut = [];
        foreach ($this->tab as $e) {
            if ($e !== null) {
                $ut[] = $e[1];
            }
        }
        return $ut;
    }
}
