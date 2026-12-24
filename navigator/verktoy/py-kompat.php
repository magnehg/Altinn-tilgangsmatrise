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
ini_set('serialize_precision', '-1');

const JSON_VALG = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_LINE_TERMINATORS | JSON_THROW_ON_ERROR;

/** Tegnene Pythons str.isspace() regner som mellomrom (brukes i regex-klasser, med /u). */
const PY_MELLOMROM = '\x{9}-\x{d}\x{1c}-\x{20}\x{85}\x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}';

/* ---------- JSON ---------- */

/** Leser JSON slik Python gjør: objekter blir PHP-arrayer med nøkler, tomme objekter blir et tomt stdClass ({}). */
function json_les(string $tekst): mixed
{
    return fra_json(json_decode($tekst, false, 4096, JSON_THROW_ON_ERROR));
}

function fra_json(mixed $v): mixed
{
    if ($v instanceof stdClass) {
        $a = get_object_vars($v);
        if (!$a) {
            return new stdClass();
        }
        foreach ($a as $k => $x) {
            if (is_array($x) || is_object($x)) {
                $a[$k] = fra_json($x);
            }
        }
        return $a;
    }
    if (is_array($v)) {
        foreach ($v as $k => $x) {
            if (is_array($x) || is_object($x)) {
                $v[$k] = fra_json($x);
            }
        }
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
    return $v instanceof stdClass || (is_array($v) && $v && !array_is_list($v));
}

function er_liste(mixed $v): bool
{
    return is_array($v) && array_is_list($v);
}

/** dict.get(k): null når verdien ikke er en ordbok eller nøkkelen mangler. */
function g(mixed $d, string $k): mixed
{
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

function py_lower(string $s): string
{
    return mb_strtolower($s, 'UTF-8');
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
function sorterte_nokler(array|stdClass $d): array
{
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
