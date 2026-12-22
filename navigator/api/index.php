<?php
/**
 * Datanavigator – lese-API over flate JSON-filer i ../data.
 * PHP 8.1+, ingen rammeverk, ingen database.
 *
 * Ruter (PATH_INFO eller ?r=):
 *   GET /api/meta
 *   GET /api/omrader
 *   GET /api/pakke/{id}
 *   GET /api/tjeneste/{id}
 *   GET /api/rolle/{id}
 *   GET /api/eier/{id}
 *   GET /api/sok?q=…&type=alle|pakke|tjeneste|rolle|eier&grense=50
 * Felles parametre:
 *   versjon=3|2|begge  Altinn 3 (standard), bare Altinn 2, eller begge. a2=1 er alias for versjon=begge.
 *   sektor=offentlig|privat|begge  filtrerer virksomhetspakker etter vår egen forslagsliste (Person-pakker berøres ikke).
 *   for=person|virksomhet  filtrerer områder/pakker på gruppetype.
 * /api/tjeneste/{id} gir også «detaljer» (alle felt fra tjenesteregisteret med norske etiketter);
 * med alle=1 i tillegg «raa» (hele rådataposten og alle regler).
 */
declare(strict_types=1);

const DATAMAPPE = __DIR__ . '/../data';
const DATAFILER = ['meta', 'omrader', 'pakker', 'roller', 'tjenester', 'eiere', 'tilganger'];
// \z (ikke $) så et avsluttende linjeskift ikke slipper gjennom.
const ID_RE = '/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,200}\z/';
const DETALJFIL = 'tjenester-detaljer';
// Tillegg 2 F: Petrol er standard, Petrol grå er alternativet med grå bakgrunn. Samme rekkefølge som temavelgeren.
const STANDARDTEMA = 'petrol';
const TEMAER = [
    ['id' => 'petrol', 'navn' => 'Petrol'],
    ['id' => 'petrol-graa', 'navn' => 'Petrol grå'],
    ['id' => 'skog', 'navn' => 'Skog'],
    ['id' => 'fjord', 'navn' => 'Fjord'],
    ['id' => 'kontrollrom', 'navn' => 'Kontrollrom'],
    ['id' => 'avis', 'navn' => 'Avis'],
    ['id' => 'raster', 'navn' => 'Raster'],
    ['id' => 'terminal', 'navn' => 'Terminal'],
    ['id' => 'lune', 'navn' => 'Lune'],
    ['id' => 'bento', 'navn' => 'Bento'],
    ['id' => 'kartotek', 'navn' => 'Kartotek'],
];
const ROLLE_TILGANG_GRENSE = 500;

final class ApiFeil extends Exception
{
}

/* ---------- datalasting og indekser ---------- */

/** Nøkkel som endres når datafilene skrives på nytt. */
function dataversjon(): string
{
    $v = '';
    foreach (DATAFILER as $f) {
        $sti = DATAMAPPE . "/$f.json";
        $v .= $f . ':' . (@filemtime($sti) ?: 0) . ':' . (@filesize($sti) ?: 0) . ';';
    }
    return md5($v);
}

/** Leser alle datafiler og bygger oppslagsindekser. */
function bygg_indekser(): array
{
    $d = [];
    foreach (DATAFILER as $f) {
        $tekst = @file_get_contents(DATAMAPPE . "/$f.json");
        if ($tekst === false) {
            throw new ApiFeil("Datafilen $f.json mangler. Kjør verktoy/bygg-data.py.", 503);
        }
        $d[$f] = json_decode($tekst, true, 512, JSON_THROW_ON_ERROR);
    }
    $omr = [];
    foreach ($d['omrader'] as $o) {
        $omr[$o['id']] = $o;
    }
    $pak = [];
    foreach ($d['pakker'] as $p) {
        $pak[$p['id']] = $p;
    }
    $rol = [];
    foreach ($d['roller'] as $r) {
        $rol[$r['id']] = $r;
    }
    $eie = [];
    foreach ($d['eiere'] as $e) {
        $eie[$e['id']] = $e;
    }
    // Baklengs: hvilke tjenester (med handlinger) gir hver pakke og hver rolle.
    $perPakke = [];
    $perRolle = [];
    foreach ($d['tilganger'] as $tid => $m) {
        foreach ($m as $nokkel => $handlinger) {
            [$typ, $id] = explode(':', $nokkel, 2);
            if ($typ === 'pakke') {
                $perPakke[$id][$tid] = $handlinger;
            } elseif ($typ === 'rolle') {
                $perRolle[$id][$tid] = $handlinger;
            }
        }
    }
    return [
        'meta' => $d['meta'], 'omradeliste' => $d['omrader'], 'omrader' => $omr, 'pakker' => $pak,
        'roller' => $rol, 'tjenester' => $d['tjenester'], 'eiere' => $eie, 'tilganger' => $d['tilganger'],
        'perPakke' => $perPakke, 'perRolle' => $perRolle,
    ];
}

/** meta.generert, lest fra den lille meta.json, slik at 304-svar ikke krever at alle data lastes. */
function generert(): string
{
    static $g = null;
    if ($g === null) {
        $m = json_decode((string) @file_get_contents(DATAMAPPE . '/meta.json'), true);
        $g = is_array($m) ? (string) ($m['generert'] ?? '') : '';
    }
    return $g;
}

/**
 * Data med cache: statisk variabel → APCu → serialisert fil i data/.cache/ → JSON-filene.
 * Filcachen ligger i applikasjonens egen mappe (ikke delt /tmp, nektet fra web) og leses bare
 * hvis prosessen selv eier filen, så en annen bruker ikke kan legge inn forfalskede data.
 */
function data(): array
{
    static $data = null;
    if ($data !== null) {
        return $data;
    }
    $versjon = dataversjon();
    $nokkel = 'datanavigator:' . $versjon;
    if (function_exists('apcu_fetch') && filter_var(ini_get('apc.enabled'), FILTER_VALIDATE_BOOLEAN)) {
        $hit = false;
        $v = apcu_fetch($nokkel, $hit);
        if ($hit && is_array($v)) {
            return $data = $v;
        }
        $data = bygg_indekser();
        apcu_store($nokkel, $data, 86400);
        return $data;
    }
    $mappe = DATAMAPPE . '/.cache';
    $cachefil = $mappe . '/data-' . $versjon . '.ser';
    $uid = function_exists('posix_geteuid') ? posix_geteuid() : getmyuid();
    clearstatcache();
    if (is_file($cachefil) && !is_link($cachefil) && @fileowner($cachefil) === $uid) {
        $v = @unserialize((string) @file_get_contents($cachefil), ['allowed_classes' => false]);
        if (is_array($v)) {
            return $data = $v;
        }
    }
    $data = bygg_indekser();
    if ((is_dir($mappe) || @mkdir($mappe, 0700)) && !is_link($mappe) && @fileowner($mappe) === $uid) {
        foreach (glob($mappe . '/data-*.ser') ?: [] as $gammel) {
            @unlink($gammel); // eldre dataversjoner
        }
        $tmp = $cachefil . '.' . getmypid() . '.tmp';
        if (@file_put_contents($tmp, serialize($data)) !== false) {
            @chmod($tmp, 0600);
            @rename($tmp, $cachefil);
        }
    }
    return $data;
}

/**
 * Tjenestedetaljene (stor fil) lastes bare for /api/tjeneste og bare for den ene tjenesten:
 * APCu per tjeneste, ellers en serialisert blob-fil med en liten indeks (id → posisjon, lengde) i data/.cache/.
 */
function tjenestedetaljer(string $id): ?array
{
    $sti = DATAMAPPE . '/' . DETALJFIL . '.json';
    clearstatcache();
    $versjon = md5(generert() . ':' . (@filemtime($sti) ?: 0) . ':' . (@filesize($sti) ?: 0));
    $alle = static function () use ($sti): array {
        $tekst = @file_get_contents($sti);
        if ($tekst === false) {
            throw new ApiFeil('Datafilen ' . DETALJFIL . '.json mangler. Kjør verktoy/bygg-data.py.', 503);
        }
        return json_decode($tekst, true, 512, JSON_THROW_ON_ERROR);
    };
    if (function_exists('apcu_fetch') && filter_var(ini_get('apc.enabled'), FILTER_VALIDATE_BOOLEAN)) {
        $merke = 'datanavigator-detaljer:' . $versjon;
        if (!apcu_fetch($merke)) {
            foreach ($alle() as $k => $v) {
                apcu_store($merke . ':' . $k, $v, 86400);
            }
            apcu_store($merke, true, 86400);
        }
        $hit = false;
        $v = apcu_fetch($merke . ':' . $id, $hit);
        return $hit && is_array($v) ? $v : null;
    }
    $mappe = DATAMAPPE . '/.cache';
    $uid = function_exists('posix_geteuid') ? posix_geteuid() : getmyuid();
    $indeksfil = $mappe . '/detaljer-' . $versjon . '.idx';
    $blobfil = $mappe . '/detaljer-' . $versjon . '.blob';
    $eget = static fn(string $f): bool => is_file($f) && !is_link($f) && @fileowner($f) === $uid;
    static $indeks = null;
    if ($indeks === null && $eget($indeksfil) && $eget($blobfil)) {
        $v = @unserialize((string) @file_get_contents($indeksfil), ['allowed_classes' => false]);
        $indeks = is_array($v) ? $v : null;
    }
    if ($indeks === null) {
        // Bygg cachen: alle poster serialisert etter hverandre i én fil, med posisjoner i indeksen.
        $data = $alle();
        if ((is_dir($mappe) || @mkdir($mappe, 0700)) && !is_link($mappe) && @fileowner($mappe) === $uid) {
            foreach (array_merge(glob($mappe . '/detaljer-*.idx') ?: [], glob($mappe . '/detaljer-*.blob') ?: []) as $gammel) {
                @unlink($gammel);
            }
            $blob = '';
            $idx = [];
            foreach ($data as $k => $v) {
                $s = serialize($v);
                $idx[(string) $k] = [strlen($blob), strlen($s)];
                $blob .= $s;
            }
            $tmp = '.' . getmypid() . '.tmp';
            if (@file_put_contents($blobfil . $tmp, $blob) !== false && @file_put_contents($indeksfil . $tmp, serialize($idx)) !== false) {
                @chmod($blobfil . $tmp, 0600);
                @chmod($indeksfil . $tmp, 0600);
                @rename($blobfil . $tmp, $blobfil);
                @rename($indeksfil . $tmp, $indeksfil);
            }
        }
        return $data[$id] ?? null;
    }
    if (!isset($indeks[$id])) {
        return null;
    }
    [$pos, $len] = $indeks[$id];
    $f = @fopen($blobfil, 'rb');
    if ($f === false) {
        return $alle()[$id] ?? null;
    }
    fseek($f, $pos);
    $s = $len > 0 ? (string) fread($f, $len) : '';
    fclose($f);
    $v = @unserialize($s, ['allowed_classes' => false]);
    return is_array($v) ? $v : ($alle()[$id] ?? null);
}

/* ---------- hjelpere ---------- */

function param(string $navn, string $standard = ''): string
{
    $v = $_GET[$navn] ?? $standard;
    if (!is_string($v)) {
        // F.eks. versjon[]=2: parametre sendt som liste er alltid ugyldige.
        throw new ApiFeil('Ugyldig verdi for «' . $navn . '». Parameteren kan bare ha én verdi.', 400);
    }
    return trim($v);
}

/** Av/på-parameter (a2, alle): tom/0/false/nei = av, 1/true/ja = på, alt annet gir 400. */
function bryter(string $navn): bool
{
    return match (strtolower(param($navn))) {
        '', '0', 'false', 'nei' => false,
        '1', 'true', 'ja' => true,
        default => throw new ApiFeil('Ugyldig verdi for «' . $navn . '». Bruk 1 eller 0.', 400),
    };
}

/** versjon=3|2|begge → '3', '2' eller 'begge'. a2=1 (eldre parameter) betyr begge. Standard: 3. */
function versjon(): string
{
    $v = strtolower(param('versjon'));
    if ($v === '') {
        return bryter('a2') ? 'begge' : '3';
    }
    return match ($v) {
        '3', 'altinn3' => '3',
        '2', 'altinn2' => '2',
        'begge', 'alle' => 'begge',
        default => throw new ApiFeil('Ugyldig verdi for «versjon». Bruk 3, 2 eller begge.', 400),
    };
}

/** sektor=offentlig|privat|begge → 'offentlig', 'privat' eller null for begge. */
function sektorfilter(): ?string
{
    return match (strtolower(param('sektor'))) {
        '', 'begge', 'alle' => null,
        'offentlig' => 'offentlig',
        'privat' => 'privat',
        default => throw new ApiFeil('Ugyldig verdi for «sektor». Bruk offentlig, privat eller begge.', 400),
    };
}

/** Altinn-versjonen et element med altinn2-flagg hører til, sjekket mot valgt versjon. */
function versjon_passer(bool $altinn2, string $versjon): bool
{
    return $versjon === 'begge' || ($versjon === '2' ? $altinn2 : !$altinn2);
}

/** Samlet filtervalg fra query-parametrene (validerer alle, så ugyldige verdier gir 400 på alle ruter). */
function filtre(): array
{
    return ['versjon' => versjon(), 'sektor' => sektorfilter(), 'gruppe' => gruppefilter()];
}

/** for=person|virksomhet → gruppetype, eller null for alle. */
function gruppefilter(): ?string
{
    $f = strtolower(param('for'));
    return match ($f) {
        '', 'alle' => null,
        'person' => 'Person',
        'virksomhet', 'organisasjon' => 'Organisasjon',
        default => throw new ApiFeil('Ugyldig verdi for «for». Bruk person eller virksomhet.', 400),
    };
}

function sjekk_id(string $id): string
{
    if (!preg_match(ID_RE, $id)) {
        throw new ApiFeil('Ugyldig id.', 400);
    }
    return $id;
}

/**
 * Om pakken vises med valgte filtre: gruppetype (for=), sektor (Person-pakker har ingen sektor og
 * berøres ikke) og, for versjon=2, at pakken har minst én Altinn 2-tjeneste.
 */
function pakke_synlig(array $D, array $p, array $f): bool
{
    if ($f['gruppe'] !== null && ($D['omrader'][$p['omrade']]['gruppetype'] ?? '') !== $f['gruppe']) {
        return false;
    }
    if ($f['sektor'] !== null && ($p['sektor'] ?? []) !== [] && !in_array($f['sektor'], $p['sektor'], true)) {
        return false;
    }
    return $f['versjon'] !== '2' || count(pakke_tilganger($D, $p, '2')) > 0;
}

function tjeneste_synlig(array $D, string $tid, string $versjon): bool
{
    return isset($D['tjenester'][$tid]) && versjon_passer((bool) $D['tjenester'][$tid]['altinn2'], $versjon);
}

function rolle_synlig(array $r, string $versjon): bool
{
    return versjon_passer((bool) $r['altinn2'], $versjon);
}

/** Tjenestene en pakke gir, med handlinger (handlinger = [] når pakke-API-et lister tjenesten uten regel). */
function pakke_tilganger(array $D, array $p, string $versjon): array
{
    $ut = [];
    $regler = $D['perPakke'][$p['id']] ?? [];
    foreach ($p['tjenester'] as $tid) {
        if (tjeneste_synlig($D, (string) $tid, $versjon)) {
            $ut[$tid] = $regler[$tid] ?? [];
        }
    }
    return $ut;
}

function tjeneste_kort(array $D, string $tid): array
{
    $t = $D['tjenester'][$tid];
    return ['id' => $tid, 'tittel' => $t['tittel'], 'eier' => $t['eier'], 'eierId' => $t['eierId'], 'altinn2' => $t['altinn2']];
}

function sammenlign_norsk(string $a, string $b): int
{
    $m = ['æ' => '{', 'ø' => '|', 'å' => '}', 'Æ' => '{', 'Ø' => '|', 'Å' => '}'];
    return strcmp(strtr(mb_strtolower($a), $m), strtr(mb_strtolower($b), $m));
}

/** Normaliserer for søk: små bokstaver, ø→o, æ→ae, å→a, andre aksenter fjernes. */
function norm(string $t): string
{
    $t = mb_strtolower($t, 'UTF-8');
    $t = strtr($t, ['æ' => 'ae', 'ø' => 'o', 'å' => 'a', 'é' => 'e', 'è' => 'e', 'ê' => 'e', 'ü' => 'u', 'ö' => 'o', 'ä' => 'a',
        'á' => 'a', 'à' => 'a', 'ó' => 'o', 'ò' => 'o', 'ô' => 'o', 'í' => 'i', 'ú' => 'u', 'č' => 'c', 'š' => 's', 'ž' => 'z',
        'đ' => 'd', 'ŋ' => 'n', 'ŧ' => 't', '–' => '-', '—' => '-']);
    return preg_replace('/\s+/u', ' ', $t) ?? $t;
}

/* ---------- ruter ---------- */

function rute_meta(array $D): array
{
    $f = filtre();
    return $D['meta'] + ['temaer' => TEMAER, 'standardTema' => STANDARDTEMA, 'utvalg' => utvalg($D, $f)];
}

/** Nøkkeltall for valgte filtre (versjon, sektor, for), slik at toppfeltet kan følge innstillingene. */
function utvalg(array $D, array $f): array
{
    $omrader = 0;
    $pakker = 0;
    $iPakker = [];
    $tilganger = 0;
    foreach ($D['omradeliste'] as $o) {
        if ($f['gruppe'] !== null && $o['gruppetype'] !== $f['gruppe']) {
            continue;
        }
        $n = 0;
        foreach ($o['pakker'] as $pid) {
            $p = $D['pakker'][$pid];
            if (!pakke_synlig($D, $p, $f)) {
                continue;
            }
            $n++;
            foreach (pakke_tilganger($D, $p, $f['versjon']) as $tid => $h) {
                $iPakker[$tid] = true;
                $tilganger += count($h);
            }
        }
        $pakker += $n;
        $omrader += $n > 0 ? 1 : 0;
    }
    $tjenester = 0;
    foreach ($D['tjenester'] as $t) {
        $tjenester += versjon_passer((bool) $t['altinn2'], $f['versjon']) ? 1 : 0;
    }
    $roller = 0;
    foreach ($D['roller'] as $r) {
        $roller += rolle_synlig($r, $f['versjon']) ? 1 : 0;
    }
    return [
        'versjon' => $f['versjon'], 'sektor' => $f['sektor'] ?? 'begge',
        'for' => match ($f['gruppe']) { 'Person' => 'person', 'Organisasjon' => 'virksomhet', default => 'alle' },
        'omrader' => $omrader, 'pakker' => $pakker, 'tjenester' => $tjenester, 'tjenesterIPakker' => count($iPakker),
        'pakketilganger' => $tilganger, 'roller' => $roller,
    ];
}

function rute_omrader(array $D): array
{
    $f = filtre();
    $ut = [];
    foreach ($D['omradeliste'] as $o) {
        if ($f['gruppe'] !== null && $o['gruppetype'] !== $f['gruppe']) {
            continue;
        }
        $pakker = [];
        foreach ($o['pakker'] as $pid) {
            $p = $D['pakker'][$pid];
            if (!pakke_synlig($D, $p, $f)) {
                continue;
            }
            $t = pakke_tilganger($D, $p, $f['versjon']);
            $pakker[] = [
                'id' => $pid, 'navn' => $p['navn'], 'sektor' => $p['sektor'] ?? [], 'antallTjenester' => count($t),
                'antallTilganger' => array_sum(array_map('count', $t)),
            ];
        }
        if ($pakker === [] && ($f['sektor'] !== null || $f['versjon'] === '2')) {
            continue; // områder uten treff skjules når sektor- eller versjonsfilteret tømmer dem
        }
        $ut[] = [
            'id' => $o['id'], 'navn' => $o['navn'], 'gruppe' => $o['gruppe'], 'gruppetype' => $o['gruppetype'],
            'beskrivelse' => $o['beskrivelse'], 'ikon' => $o['ikon'], 'pakker' => $pakker,
        ];
    }
    return $ut;
}

function rute_pakke(array $D, string $id): array
{
    $p = $D['pakker'][strtolower(sjekk_id($id))] ?? throw new ApiFeil('Fant ikke tilgangspakken.', 404);
    $f = filtre();
    $roller = [];
    foreach ($p['roller'] as $rid) {
        $r = $D['roller'][$rid];
        if (rolle_synlig($r, $f['versjon'])) {
            $roller[] = ['id' => $rid, 'navn' => $r['navn'], 'kilde' => $r['kilde'], 'altinn2' => $r['altinn2']];
        }
    }
    $tilganger = [];
    $antall = 0;
    foreach (pakke_tilganger($D, $p, $f['versjon']) as $tid => $h) {
        $tilganger[] = ['tjeneste' => tjeneste_kort($D, (string) $tid), 'handlinger' => $h];
        $antall += count($h);
    }
    $o = $D['omrader'][$p['omrade']];
    return [
        'pakke' => $p,
        'omrade' => ['id' => $o['id'], 'navn' => $o['navn'], 'gruppetype' => $o['gruppetype']],
        'roller' => $roller,
        'tilganger' => $tilganger,
        'antall' => ['tjenester' => count($tilganger), 'tilganger' => $antall, 'roller' => count($roller)],
        'synligMedFiltre' => pakke_synlig($D, $p, $f),
    ];
}

function rute_tjeneste(array $D, string $id): array
{
    sjekk_id($id);
    $t = $D['tjenester'][$id] ?? null;
    if ($t === null) {
        // Tjeneste-id-er kan ha store bokstaver; prøv uten å skille store/små.
        foreach ($D['tjenester'] as $k => $v) {
            if (strcasecmp((string) $k, $id) === 0) {
                [$id, $t] = [(string) $k, $v];
                break;
            }
        }
    }
    if ($t === null) {
        throw new ApiFeil('Fant ikke tjenesten.', 404);
    }
    $f = filtre();
    $alle = bryter('alle');
    // gisAv.pakker filtreres på for= og sektor (ikke versjon: tjenesten er allerede valgt).
    $fp = ['versjon' => 'begge'] + $f;
    $pakker = [];
    $roller = [];
    $sett = [];
    foreach ($D['tilganger'][$id] ?? [] as $nokkel => $h) {
        [$typ, $sid] = explode(':', $nokkel, 2);
        if ($typ === 'pakke') {
            $p = $D['pakker'][$sid];
            $sett[$sid] = true;
            if (pakke_synlig($D, $p, $fp)) {
                $pakker[] = ['id' => $sid, 'navn' => $p['navn'], 'omrade' => $p['omrade'], 'sektor' => $p['sektor'] ?? [], 'handlinger' => $h];
            }
        } elseif ($typ === 'rolle') {
            $r = $D['roller'][$sid];
            if (rolle_synlig($r, $f['versjon'])) {
                $roller[] = ['id' => $sid, 'navn' => $r['navn'], 'kilde' => $r['kilde'], 'altinn2' => $r['altinn2'], 'handlinger' => $h];
            }
        }
    }
    // Pakker som lister tjenesten i pakke-API-et, men mangler regel i policyen.
    foreach ($D['pakker'] as $pid => $p) {
        if (!isset($sett[$pid]) && in_array($id, $p['tjenester'], true) && pakke_synlig($D, $p, $fp)) {
            $pakker[] = ['id' => $pid, 'navn' => $p['navn'], 'omrade' => $p['omrade'], 'sektor' => $p['sektor'] ?? [], 'handlinger' => []];
        }
    }
    usort($pakker, fn($a, $b) => sammenlign_norsk($a['navn'], $b['navn']));
    usort($roller, fn($a, $b) => sammenlign_norsk($a['navn'], $b['navn']));
    $eier = $t['eierId'] !== null ? ['id' => $t['eierId'], 'navn' => $t['eier']] : null;
    $det = tjenestedetaljer($id);
    $ut = [
        'tjeneste' => ['id' => $id] + $t, 'eier' => $eier, 'gisAv' => ['pakker' => $pakker, 'roller' => $roller],
        'detaljer' => $det['detaljer'] ?? [],
        'detaljkilde' => $det['kilde'] ?? 'ingen',
    ];
    if ($alle) {
        $ut['raa'] = ['kilde' => $det['kilde'] ?? 'ingen', 'post' => $det['raa'] ?? null, 'regler' => $det['regler'] ?? null];
    }
    return $ut;
}

function rute_rolle(array $D, string $id): array
{
    $r = $D['roller'][strtolower(sjekk_id($id))] ?? throw new ApiFeil('Fant ikke rollen.', 404);
    $f = filtre();
    $pakker = [];
    foreach ($r['pakker'] as $pid) {
        $p = $D['pakker'][$pid];
        if (pakke_synlig($D, $p, $f)) {
            $pakker[] = ['id' => $pid, 'navn' => $p['navn'], 'omrade' => $p['omrade']];
        }
    }
    $direkte = [];
    foreach ($D['perRolle'][$r['id']] ?? [] as $tid => $h) {
        if (tjeneste_synlig($D, (string) $tid, $f['versjon'])) {
            $t = $D['tjenester'][$tid];
            $direkte[] = ['tjeneste' => ['id' => (string) $tid, 'tittel' => $t['tittel'], 'eier' => $t['eier']], 'handlinger' => $h];
        }
    }
    usort($direkte, fn($a, $b) => sammenlign_norsk($a['tjeneste']['tittel'], $b['tjeneste']['tittel']));
    $totalt = count($direkte);
    return [
        'rolle' => $r,
        'pakker' => $pakker,
        'direkteTilganger' => array_slice($direkte, 0, ROLLE_TILGANG_GRENSE),
        'antall' => ['pakker' => count($pakker), 'direkteTilganger' => $totalt, 'vist' => min($totalt, ROLLE_TILGANG_GRENSE)],
    ];
}

function rute_eier(array $D, string $id): array
{
    $e = $D['eiere'][strtolower(sjekk_id($id))] ?? throw new ApiFeil('Fant ikke tjenesteeieren.', 404);
    $f = filtre();
    $tjenester = [];
    $skjult = 0;
    $skjultA2 = 0;
    foreach ($e['tjenester'] as $tid) {
        if (!tjeneste_synlig($D, $tid, $f['versjon'])) {
            $skjult++;
            $skjultA2 += $D['tjenester'][$tid]['altinn2'] ? 1 : 0;
            continue;
        }
        $n = 0;
        foreach (array_keys($D['tilganger'][$tid] ?? []) as $k) {
            $n += str_starts_with($k, 'pakke:') ? 1 : 0;
        }
        $t = $D['tjenester'][$tid];
        $tjenester[] = ['id' => $tid, 'tittel' => $t['tittel'], 'altinn2' => $t['altinn2'], 'antallPakker' => $n];
    }
    usort($tjenester, fn($a, $b) => sammenlign_norsk($a['tittel'], $b['tittel']));
    $eier = $e;
    unset($eier['tjenester']);
    $eier['antallTjenester'] = count($e['tjenester']);
    return ['eier' => $eier, 'tjenester' => $tjenester,
        'antall' => ['tjenester' => count($tjenester), 'skjulte' => $skjult, 'skjulteAltinn2' => $skjultA2]];
}

function rute_sok(array $D): array
{
    $q = param('q');
    if (mb_strlen($q) < 2) {
        throw new ApiFeil('Søket må ha minst 2 tegn.', 400);
    }
    if (mb_strlen($q) > 100) {
        throw new ApiFeil('Søket er for langt.', 400);
    }
    $type = param('type', 'alle');
    if (!in_array($type, ['alle', 'pakke', 'tjeneste', 'rolle', 'eier'], true)) {
        throw new ApiFeil('Ugyldig type. Bruk alle, pakke, tjeneste, rolle eller eier.', 400);
    }
    $grense = filter_var(param('grense', '50'), FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 200]]);
    if ($grense === false) {
        throw new ApiFeil('Ugyldig grense. Bruk et heltall fra 1 til 200.', 400);
    }
    $f = filtre();
    $nq = norm($q);
    $treff = [];
    // Rangering: 0 = eksakt, 1 = starter med, 2 = et ord starter med, 3 = inneholder.
    $rang = function (string ...$tekster) use ($nq): ?int {
        $best = null;
        foreach ($tekster as $t) {
            if ($t === '') {
                continue;
            }
            $n = norm($t);
            $r = match (true) {
                $n === $nq => 0,
                str_starts_with($n, $nq) => 1,
                str_contains($n, ' ' . $nq) || str_contains($n, '-' . $nq) || str_contains($n, '(' . $nq) => 2,
                str_contains($n, $nq) => 3,
                default => null,
            };
            if ($r !== null && ($best === null || $r < $best)) {
                $best = $r;
            }
        }
        return $best;
    };
    $typeOrden = ['pakke' => 0, 'rolle' => 1, 'eier' => 2, 'tjeneste' => 3];
    $legg = function (string $typ, string $id, string $navn, string $under, ?int $r) use (&$treff, $typeOrden) {
        if ($r !== null) {
            $treff[] = ['type' => $typ, 'id' => $id, 'navn' => $navn, 'undertekst' => $under, '_r' => $r, '_t' => $typeOrden[$typ]];
        }
    };
    if ($type === 'alle' || $type === 'pakke') {
        foreach ($D['pakker'] as $p) {
            if (pakke_synlig($D, $p, $f)) {
                $o = $D['omrader'][$p['omrade']];
                $legg('pakke', $p['id'], $p['navn'], $o['navn'] . ' · ' . ($o['gruppetype'] === 'Person' ? 'Person' : 'Virksomhet'), $rang($p['navn'], $p['id']));
            }
        }
    }
    if ($type === 'alle' || $type === 'rolle') {
        foreach ($D['roller'] as $r) {
            if (rolle_synlig($r, $f['versjon'])) {
                $legg('rolle', $r['id'], $r['navn'], $r['kilde'] ?: 'Rolle', $rang($r['navn'], $r['id']));
            }
        }
    }
    if ($type === 'alle' || $type === 'eier') {
        foreach ($D['eiere'] as $e) {
            $legg('eier', $e['id'], $e['navn'], count($e['tjenester']) . ' tjenester' . ($e['orgnr'] ? ' · org.nr. ' . $e['orgnr'] : ''), $rang($e['navn'], (string) $e['orgnr']));
        }
    }
    if ($type === 'alle' || $type === 'tjeneste') {
        foreach ($D['tjenester'] as $tid => $t) {
            if (versjon_passer((bool) $t['altinn2'], $f['versjon'])) {
                $legg('tjeneste', (string) $tid, $t['tittel'], ($t['eier'] ?: 'Ukjent eier') . ' · ' . $tid, $rang($t['tittel'], (string) $tid));
            }
        }
    }
    usort($treff, fn($a, $b) => [$a['_r'], $a['_t'], mb_strlen($a['navn'])] <=> [$b['_r'], $b['_t'], mb_strlen($b['navn'])]
        ?: sammenlign_norsk($a['navn'], $b['navn']));
    $ut = array_slice($treff, 0, $grense);
    foreach ($ut as &$x) {
        unset($x['_r'], $x['_t']);
    }
    return $ut;
}

/* ---------- utsending ---------- */

function send_json(int $status, mixed $innhold, bool $hode, ?string $etag = null): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    if ($status === 200) {
        header('Cache-Control: public, max-age=300');
        if ($etag !== null) {
            header('ETag: ' . $etag);
        }
    } else {
        header('Cache-Control: no-store');
    }
    $tekst = json_encode($innhold, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    header('Content-Length: ' . strlen($tekst));
    if (!$hode) {
        echo $tekst;
    }
}

/**
 * Svak sammenligning (RFC 9110): godtar W/-prefiks og halen som mod_deflate legger til
 * («-gzip», og «-br» fra mod_brotli).
 */
function etag_treffer(string $etag, string $inm): bool
{
    $inm = trim($inm);
    if ($inm === '') {
        return false;
    }
    $kjerne = trim($etag, '"');
    foreach (explode(',', $inm) as $kandidat) {
        $k = trim($kandidat);
        if (str_starts_with($k, 'W/')) {
            $k = substr($k, 2);
        }
        $k = preg_replace('/-(gzip|br)$/', '', trim($k, '"'));
        if ($k === $kjerne) {
            return true;
        }
    }
    return false;
}

function rute(): string
{
    $r = $_GET['r'] ?? null;
    if (!is_string($r) || $r === '') {
        $r = $_SERVER['PATH_INFO'] ?? '';
    }
    $r = trim((string) $r, '/');
    // Tåler også at hele stien kommer med (f.eks. «api/pakke/x»).
    if (str_starts_with($r, 'api/')) {
        $r = substr($r, 4);
    }
    return $r;
}

function kjor(): void
{
    $metode = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $hode = $metode === 'HEAD';
    try {
        if ($metode !== 'GET' && $metode !== 'HEAD') {
            header('Allow: GET, HEAD');
            throw new ApiFeil('Metoden er ikke tillatt. Bruk GET.', 405);
        }
        $deler = explode('/', rute());
        $navn = $deler[0];
        $arg = isset($deler[1]) ? rawurldecode(implode('/', array_slice($deler, 1))) : null;
        if (in_array($navn, ['pakke', 'tjeneste', 'rolle', 'eier'], true) && ($arg === null || $arg === '')) {
            throw new ApiFeil('Id mangler.', 400);
        }
        if (in_array($navn, ['meta', 'omrader', 'sok'], true) && $arg !== null) {
            throw new ApiFeil('Ukjent rute.', 404);
        }
        $etag = '"' . md5(generert() . '|' . ($_SERVER['REQUEST_URI'] ?? '') . '|' . rute() . '|' . http_build_query($_GET)) . '"';
        if (etag_treffer($etag, (string) ($_SERVER['HTTP_IF_NONE_MATCH'] ?? ''))) {
            http_response_code(304);
            header('ETag: ' . $etag);
            header('Cache-Control: public, max-age=300');
            return;
        }
        $D = data();
        $svar = match ($navn) {
            'meta' => rute_meta($D),
            'omrader' => rute_omrader($D),
            'pakke' => rute_pakke($D, $arg),
            'tjeneste' => rute_tjeneste($D, $arg),
            'rolle' => rute_rolle($D, $arg),
            'eier' => rute_eier($D, $arg),
            'sok' => rute_sok($D),
            default => throw new ApiFeil('Ukjent rute.', 404),
        };
        // «*» betyr «hvilken som helst versjon»; svar 304 først når vi vet at ressursen finnes.
        if (trim((string) ($_SERVER['HTTP_IF_NONE_MATCH'] ?? '')) === '*') {
            http_response_code(304);
            header('ETag: ' . $etag);
            header('Cache-Control: public, max-age=300');
            return;
        }
        send_json(200, $svar, $hode, $etag);
    } catch (ApiFeil $e) {
        send_json($e->getCode(), ['feil' => $e->getMessage(), 'status' => $e->getCode()], $hode);
    } catch (Throwable $e) {
        error_log('Datanavigator-API: ' . $e);
        send_json(500, ['feil' => 'Intern feil.', 'status' => 500], $hode);
    }
}

kjor();
