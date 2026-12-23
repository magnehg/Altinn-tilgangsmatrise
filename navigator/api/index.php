<?php
/**
 * Datanavigator – lese-API over flate JSON-filer i ../data (og Egne roller, se api/roller.php).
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
 *   GET /api/enkelttilganger?q=…&eier=…&enkeltvis=1|0|alle
 *     Tjenestene gruppert per tjenesteeier, med feltet enkeltvis. Standard enkeltvis=1: bare tjenester som kan
 *     delegeres enkeltvis (delegable i tjenesteregisteret). q søker i tittel og id, eier= er en eier-id.
 * Enkelttilganger: hver tjeneste har feltet enkeltvis (true når tjenesten kan delegeres enkeltvis, i tillegg til via
 *   tilgangspakker). Lister med tjenester (pakke, eier, rolle, søk, enkelttilganger) tar enkeltvis=1 for å vise bare
 *   slike tjenester (enkeltvis=0: bare dem som ikke kan). Altinn avgjør hva den enkelte faktisk får delegert.
 * Egne roller og skreddersydde tilgangspakker (lagring, innlogging med e-post, skriving): se api/roller.php
 *   (rutene /api/konto…, /api/arbeidsomrade… og /api/delt).
 *   GET /api/kart    plasseringene i Datakart-visningen (data/kart.json, laget av verktoy/bygg-data.py).
 *     Standard: uten Altinn 2. versjon=2|begge eller a2=1 gir data/kart-altinn2.json (alt, med Altinn 2-sonen).
 *     for= filtreres i klienten (feltet thg i svaret), men valideres som ellers (ugyldig verdi gir 400).
 *     versjon=2 gir også hele kartet (med Altinn 3): pakkene, som kartet er bygd rundt, finnes bare i Altinn 3.
 * Felles parametre:
 *   versjon=3|2|begge  Altinn 3 (standard), bare Altinn 2, eller begge. a2=1 er alias for versjon=begge.
 *     Altinn 2 vises bare når det eksplisitt bes om (versjon=2|begge eller a2=1). I standardmodus (versjon=3)
 *     finnes det ingen spor av Altinn 2 i noe svar: ingen Altinn 2-tjenester, -roller eller -tilganger, ingen
 *     tellere av skjulte elementer, ingen felt som heter altinn2, ingen Altinn 2-referanser i detaljer eller raa,
 *     og /api/tjeneste/{id} og /api/rolle/{id} gir 404 for Altinn 2-tjenester og -roller.
 *     Definisjonen av Altinn 2 er den samme som i verktoy/bygg-data.py (feltet altinn2 i datafilene):
 *       - rolle: provider (kilde) er «Altinn 2» i rollelisten (den offisielle merkingen i kilden);
 *         i standardmodus skjules også ukjente rollekoder (kilde «Ukjent») som bare finnes på grunn av
 *         Altinn 2-tjenester (ingen pakker, og alle direkte tilganger gjelder Altinn 2-tjenester, f.eks. «sens»);
 *       - tjeneste: ressurstypen er MigratedApp, id-en inneholder «migratedcorrespondence», eller tittelen
 *         inneholder «migrert fra Altinn 2» (vår tolkning);
 *       - tilgang: en regel fra en Altinn 2-rolle, eller en regel for en Altinn 2-tjeneste;
 *       - referanse i tjenesteregisteret: referenceSource Altinn2, eller referenceType ServiceCode,
 *         ServiceEditionCode eller ServiceEditionVersion (Altinn 2-kodene).
 *     Unntak: fritekst og lenker som tjenesteeieren selv har lagt inn på en Altinn 3-tjeneste, vises uendret
 *     (f.eks. en skjemalenke med serviceCode=… i URL-en). Det er kildedata, ikke Altinn 2-data.
 *   sektor= ignoreres (bakoverkompatibilitet): skillet offentlig/privat er fjernet, alle virksomheter ser alle pakker.
 *   for=person|virksomhet  filtrerer områder/pakker på gruppetype.
 * /api/tjeneste/{id} gir også «detaljer» (alle felt fra tjenesteregisteret med norske etiketter);
 * med alle=1 i tillegg «raa» (hele rådataposten og alle regler). I standardmodus er raa posten uten
 * Altinn 2-referanser (resourceReferences fra Altinn 2 og regler for Altinn 2-roller er fjernet);
 * med versjon=2|begge er raa posten uendret.
 */
declare(strict_types=1);

const DATAMAPPE = __DIR__ . '/../data';
const DATAFILER = ['meta', 'omrader', 'pakker', 'roller', 'tjenester', 'eiere', 'tilganger'];
// \z (ikke $) så et avsluttende linjeskift ikke slipper gjennom.
const ID_RE = '/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,200}\z/';
const DETALJFIL = 'tjenester-detaljer';
// Datakart: ferdig serialisert JSON som sendes som den er. Standardfila er uten Altinn 2.
const KARTFIL = 'kart';
const KARTFIL_A2 = 'kart-altinn2';
// Økes når strukturen i de bufrede indeksene endres (f.eks. meta3), så gamle cachefiler ikke brukes.
const INDEKSVERSJON = 6;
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
// Altinn 2-referanser i tjenesteregisteret (se definisjonen øverst). Etikettene er de samme som i bygg-data.py.
const A2_REFERANSEKILDE = 'Altinn2';
const A2_REFERANSETYPER = ['ServiceCode', 'ServiceEditionCode', 'ServiceEditionVersion'];
const A2_KILDEETIKETT = 'Altinn 2';
const A2_TYPEETIKETTER = ['Altinn 2 tjenestekode', 'Altinn 2 utgavekode', 'Altinn 2 utgaveversjon'];

class ApiFeil extends Exception
{
}

/* ---------- datalasting og indekser ---------- */

/** Nøkkel som endres når datafilene skrives på nytt. */
function dataversjon(): string
{
    $v = 'indeks:' . INDEKSVERSJON . ';';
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
    $a2roller = [];
    foreach ($d['roller'] as $r) {
        if ($r['altinn2']) {
            $a2roller[$r['id']] = true;
        }
    }
    // Ukjente rollekoder (kilde «Ukjent», laget av bygg-data.py fra regler) som bare finnes fordi Altinn 2-tjenester
    // har regler for dem: ingen pakker, og alle direkte tilganger gjelder Altinn 2-tjenester (f.eks. «sens»).
    // Roller fra rolleregisteret (Altinn 3, Enhetsregisteret osv.) vises alltid, også om de gir 0 tilganger.
    // De skjules i standardmodus på samme måte som Altinn 2-roller.
    $a2avledet = [];
    foreach ($d['roller'] as $r) {
        $tids = array_keys($perRolle[$r['id']] ?? []);
        if (!$r['altinn2'] && $r['kilde'] === 'Ukjent' && ($r['pakker'] ?? []) === [] && $tids !== []
            && array_filter($tids, fn($tid) => !($d['tjenester'][$tid]['altinn2'] ?? false)) === []) {
            $a2avledet[$r['id']] = true;
        }
    }
    return [
        'meta' => $d['meta'], 'meta3' => meta_altinn3($d, $a2roller, $a2avledet), 'a2roller' => $a2roller, 'a2avledet' => $a2avledet, 'omradeliste' => $d['omrader'], 'omrader' => $omr, 'pakker' => $pak,
        'roller' => $rol, 'tjenester' => $d['tjenester'], 'eiere' => $eie, 'tilganger' => $d['tilganger'],
        'perPakke' => $perPakke, 'perRolle' => $perRolle,
    ];
}

/**
 * Meta for standardmodus (bare Altinn 3): samme struktur som meta.json, men tall, kjente mangler og
 * handlingsnavn er regnet bare over det som ikke er Altinn 2, og altinn2-tellerne er fjernet.
 * Bygges én gang sammen med indeksene (leser tjenester-detaljer.json for reglene).
 */
function meta_altinn3(array $d, array $a2roller, array $a2avledet): array
{
    $m = $d['meta'];
    $tekst = @file_get_contents(DATAMAPPE . '/' . DETALJFIL . '.json');
    $det = $tekst === false ? [] : json_decode($tekst, true, 512, JSON_THROW_ON_ERROR);
    $tjenester = 0;
    $utenRegler = 0;
    $utenRegisterpost = 0;
    $bareIPakkeApi = 0;
    $utenEier = 0;
    $par = 0;
    $brukteHandlinger = [];
    $brukteRoller = [];
    foreach ($d['tjenester'] as $tid => $t) {
        if ($t['altinn2']) {
            continue;
        }
        $tjenester++;
        $x = $det[$tid] ?? null;
        $kilde = $x['kilde'] ?? 'ingen';
        $utenRegisterpost += $kilde !== 'tjenesteregisteret' ? 1 : 0;
        $bareIPakkeApi += $kilde === 'pakke-API' ? 1 : 0;
        $utenEier += $t['eier'] ? 0 : 1;
        $regler = $x['regler'] ?? null;
        if ($regler === null) {
            $utenRegler++;
        } else {
            $h = [];
            foreach (a3_regler($regler, $a2roller) as $akt) {
                foreach ($akt as $a) {
                    if (is_string($a) && trim($a) !== '') {
                        $h[trim($a)] = true;
                    }
                }
            }
            $par += count($h);
        }
        foreach ($d['tilganger'][$tid] ?? [] as $nokkel => $akt) {
            [$typ, $id] = explode(':', $nokkel, 2);
            if ($typ === 'rolle' && isset($a2roller[$id])) {
                continue;
            }
            if ($typ === 'rolle') {
                $brukteRoller[$id] = true;
            }
            foreach ($akt as $a) {
                $brukteHandlinger[$a] = true;
            }
        }
    }
    $roller = 0;
    foreach ($d['roller'] as $r) {
        $roller += $r['altinn2'] || isset($a2avledet[$r['id']]) ? 0 : 1;
    }
    $eiere = 0;
    foreach ($d['eiere'] as $e) {
        foreach ($e['tjenester'] as $tid) {
            if (isset($d['tjenester'][$tid]) && !$d['tjenester'][$tid]['altinn2']) {
                $eiere++;
                break;
            }
        }
    }
    $enkelt = 0;
    foreach ($d['tjenester'] as $t) {
        $enkelt += !$t['altinn2'] && !empty($t['enkeltvis']) ? 1 : 0;
    }
    $antall = $m['antall'];
    unset($antall['altinn2Roller'], $antall['altinn2Tjenester'], $antall['altinn2Enkelttilganger']);
    $m['antall'] = ['roller' => $roller, 'tilganger' => $par, 'tjenester' => $tjenester, 'eiere' => $eiere,
        'enkelttilganger' => $enkelt] + $antall;
    $m['handlinger'] = array_intersect_key($m['handlinger'] ?? [], $brukteHandlinger);
    $km = $m['kjenteMangler'] ?? [];
    $km['tjenesterUtenRegler'] = $utenRegler;
    $km['tjenesterUtenRegisterpost'] = $utenRegisterpost;
    $km['tjenesterBareIPakkeApi'] = $bareIPakkeApi;
    $km['tjenesterUtenEier'] = $utenEier;
    // Ukjente rollekoder blir roller med kilde «Ukjent»; ta bare med dem som brukes av tjenester som vises.
    $km['rollekoderUtenTreff'] = array_values(array_filter($km['rollekoderUtenTreff'] ?? [],
        fn($k) => isset($brukteRoller[strtolower((string) $k)])));
    $m['kjenteMangler'] = $km;
    return $m;
}

/** Regler uten subjekter som er Altinn 2-roller (rolecode:<kode> der koden er id-en til en Altinn 2-rolle). */
function a3_regler(array $regler, array $a2roller): array
{
    $ut = [];
    foreach ($regler as $subj => $akt) {
        if (str_starts_with((string) $subj, 'rolecode:') && isset($a2roller[strtolower(substr((string) $subj, 9))])) {
            continue;
        }
        $ut[$subj] = $akt;
    }
    return $ut;
}

/** Fjerner Altinn 2-referanser fra en rå tjenesteregisterpost (resourceReferences). */
function a3_post(mixed $post): mixed
{
    if (!is_array($post) || !isset($post['resourceReferences']) || !is_array($post['resourceReferences'])) {
        return $post;
    }
    $post['resourceReferences'] = array_values(array_filter($post['resourceReferences'], fn($r) => !is_array($r)
        || (($r['referenceSource'] ?? '') !== A2_REFERANSEKILDE && !in_array($r['referenceType'] ?? '', A2_REFERANSETYPER, true))));
    if ($post['resourceReferences'] === []) {
        unset($post['resourceReferences']);
    }
    return $post;
}

/** Fjerner Altinn 2-referanser fra den ferdige feltlisten (tabellen «Referanser»). */
function a3_detaljer(array $detaljer): array
{
    $ut = [];
    foreach ($detaljer as $f) {
        if (($f['felt'] ?? '') === 'resourceReferences' && isset($f['verdi']['rader'])) {
            $f['verdi']['rader'] = array_values(array_filter($f['verdi']['rader'],
                fn($r) => ($r[0] ?? '') !== A2_KILDEETIKETT && !in_array($r[1] ?? '', A2_TYPEETIKETTER, true)));
            if ($f['verdi']['rader'] === []) {
                continue;
            }
        }
        $ut[] = $f;
    }
    return $ut;
}

/** Fjerner feltet altinn2 overalt i et svar (standardmodus: flagget i seg selv er et spor av Altinn 2). */
function uten_altinn2_felt(mixed $v): mixed
{
    if (!is_array($v)) {
        return $v;
    }
    unset($v['altinn2']);
    foreach ($v as $k => $x) {
        if (is_array($x)) {
            $v[$k] = uten_altinn2_felt($x);
        }
    }
    return $v;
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

/** Altinn-versjonen et element med altinn2-flagg hører til, sjekket mot valgt versjon. */
function versjon_passer(bool $altinn2, string $versjon): bool
{
    return $versjon === 'begge' || ($versjon === '2' ? $altinn2 : !$altinn2);
}

/** Samlet filtervalg fra query-parametrene (validerer alle, så ugyldige verdier gir 400 på alle ruter). */
function filtre(): array
{
    return ['versjon' => versjon(), 'gruppe' => gruppefilter(), 'enkeltvis' => enkeltvisfilter()];
}

/** enkeltvis=1|0|alle → true (bare tjenester som kan delegeres enkeltvis), false (bare dem som ikke kan) eller null (alle). */
function enkeltvisfilter(?string $standard = null): ?bool
{
    $v = strtolower(param('enkeltvis'));
    if ($v === '' && $standard !== null) {
        $v = $standard;
    }
    return match ($v) {
        '', 'alle' => null,
        '1', 'true', 'ja' => true,
        '0', 'false', 'nei' => false,
        default => throw new ApiFeil('Ugyldig verdi for «enkeltvis». Bruk 1, 0 eller alle.', 400),
    };
}

/** Om tjenesten passer med enkeltvis-filteret. */
function enkeltvis_passer(array $t, ?bool $enkeltvis): bool
{
    return $enkeltvis === null || !empty($t['enkeltvis']) === $enkeltvis;
}

/**
 * Om tjenesten gjelder for valgt gruppe (for=), etter availableForType i tjenesteregisteret: Person = PrivatePerson,
 * Organisasjon = alle andre typer. Tjenester uten availableForType (ikke oppgitt) passer med begge.
 */
function tjeneste_gjelder(array $t, ?string $gruppe): bool
{
    $g = $t['gjelderFor'] ?? [];
    if ($gruppe === null || $g === []) {
        return true;
    }
    $person = array_intersect($g, ['PrivatePerson', 'SelfRegisteredUser']) !== [];
    $org = array_diff($g, ['PrivatePerson', 'SelfRegisteredUser']) !== [];
    return $gruppe === 'Person' ? $person : $org;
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
 * Om pakken vises med valgte filtre: gruppetype (for=) og, for versjon=2, at pakken har minst én Altinn 2-tjeneste.
 */
function pakke_synlig(array $D, array $p, array $f): bool
{
    if ($f['gruppe'] !== null && ($D['omrader'][$p['omrade']]['gruppetype'] ?? '') !== $f['gruppe']) {
        return false;
    }
    return $f['versjon'] !== '2' || count(pakke_tilganger($D, $p, '2')) > 0;
}

function tjeneste_synlig(array $D, string $tid, string $versjon): bool
{
    return isset($D['tjenester'][$tid]) && versjon_passer((bool) $D['tjenester'][$tid]['altinn2'], $versjon);
}

function rolle_synlig(array $D, array $r, string $versjon): bool
{
    if ($versjon === '3' && isset($D['a2avledet'][$r['id']])) {
        return false; // rollen finnes bare på grunn av Altinn 2-tjenester
    }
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
    return ['id' => $tid, 'tittel' => $t['tittel'], 'eier' => $t['eier'], 'eierId' => $t['eierId'], 'altinn2' => $t['altinn2'],
        'enkeltvis' => !empty($t['enkeltvis'])];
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
    $meta = $f['versjon'] === '3' ? $D['meta3'] : $D['meta'];
    return $meta + ['temaer' => TEMAER, 'standardTema' => STANDARDTEMA, 'utvalg' => utvalg($D, $f)];
}

/** Nøkkeltall for valgte filtre (versjon, for), slik at toppfeltet kan følge innstillingene. */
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
        $roller += rolle_synlig($D, $r, $f['versjon']) ? 1 : 0;
    }
    // Enkelttilganger: tjenester som kan delegeres enkeltvis, med valgt versjon og «Gjelder for» (som /api/enkelttilganger).
    $enkelt = 0;
    foreach ($D['tjenester'] as $t) {
        $enkelt += !empty($t['enkeltvis']) && versjon_passer((bool) $t['altinn2'], $f['versjon']) && tjeneste_gjelder($t, $f['gruppe']) ? 1 : 0;
    }
    return [
        'versjon' => $f['versjon'],
        'for' => match ($f['gruppe']) { 'Person' => 'person', 'Organisasjon' => 'virksomhet', default => 'alle' },
        'omrader' => $omrader, 'pakker' => $pakker, 'tjenester' => $tjenester, 'tjenesterIPakker' => count($iPakker),
        'pakketilganger' => $tilganger, 'roller' => $roller, 'enkelttilganger' => $enkelt,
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
                'id' => $pid, 'navn' => $p['navn'], 'antallTjenester' => count($t),
                'antallTilganger' => array_sum(array_map('count', $t)),
            ];
        }
        if ($pakker === [] && $f['versjon'] === '2') {
            continue; // områder uten treff skjules når versjonsfilteret tømmer dem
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
        if (rolle_synlig($D, $r, $f['versjon'])) {
            $roller[] = ['id' => $rid, 'navn' => $r['navn'], 'kilde' => $r['kilde'], 'altinn2' => $r['altinn2']];
        }
    }
    $tilganger = [];
    $antall = 0;
    foreach (pakke_tilganger($D, $p, $f['versjon']) as $tid => $h) {
        if (!enkeltvis_passer($D['tjenester'][$tid], $f['enkeltvis'])) {
            continue;
        }
        $tilganger[] = ['tjeneste' => tjeneste_kort($D, (string) $tid), 'handlinger' => $h];
        $antall += count($h);
    }
    $o = $D['omrader'][$p['omrade']];
    if ($f['versjon'] === '3') {
        // Pakkens egne lister skal ikke avsløre Altinn 2-tjenester eller -roller.
        $p['tjenester'] = array_values(array_filter($p['tjenester'], fn($tid) => tjeneste_synlig($D, (string) $tid, '3')));
        $p['roller'] = array_values(array_filter($p['roller'], fn($rid) => rolle_synlig($D, $D['roller'][$rid], '3')));
    }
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
    if ($f['versjon'] === '3' && $t['altinn2']) {
        throw new ApiFeil('Fant ikke tjenesten.', 404); // Altinn 2 vises bare når det bes om
    }
    $alle = bryter('alle');
    // gisAv.pakker filtreres på for= (ikke versjon: tjenesten er allerede valgt).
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
                $pakker[] = ['id' => $sid, 'navn' => $p['navn'], 'omrade' => $p['omrade'], 'handlinger' => $h];
            }
        } elseif ($typ === 'rolle') {
            $r = $D['roller'][$sid];
            if (rolle_synlig($D, $r, $f['versjon'])) {
                $roller[] = ['id' => $sid, 'navn' => $r['navn'], 'kilde' => $r['kilde'], 'altinn2' => $r['altinn2'], 'handlinger' => $h];
            }
        }
    }
    // Pakker som lister tjenesten i pakke-API-et, men mangler regel i policyen.
    foreach ($D['pakker'] as $pid => $p) {
        if (!isset($sett[$pid]) && in_array($id, $p['tjenester'], true) && pakke_synlig($D, $p, $fp)) {
            $pakker[] = ['id' => $pid, 'navn' => $p['navn'], 'omrade' => $p['omrade'], 'handlinger' => []];
        }
    }
    usort($pakker, fn($a, $b) => sammenlign_norsk($a['navn'], $b['navn']));
    usort($roller, fn($a, $b) => sammenlign_norsk($a['navn'], $b['navn']));
    $eier = $t['eierId'] !== null ? ['id' => $t['eierId'], 'navn' => $t['eier']] : null;
    $det = tjenestedetaljer($id);
    $a3 = $f['versjon'] === '3';
    $ut = [
        'tjeneste' => ['id' => $id] + $t, 'eier' => $eier, 'gisAv' => ['pakker' => $pakker, 'roller' => $roller],
        // Handlingene tjenesten kan velges med som enkelttilgang i Egne roller (alle handlinger pakkene og rollene gir).
        'enkeltHandlinger' => empty($t['enkeltvis']) ? [] : r_enkelt_handlinger($D, $id, $f['versjon']),
        'detaljer' => $a3 ? a3_detaljer($det['detaljer'] ?? []) : ($det['detaljer'] ?? []),
        'detaljkilde' => $det['kilde'] ?? 'ingen',
    ];
    if ($alle) {
        // Standardmodus: raa er posten uten Altinn 2-referanser. Med versjon=2|begge: posten uendret.
        $regler = $det['regler'] ?? null;
        $ut['raa'] = ['kilde' => $det['kilde'] ?? 'ingen',
            'post' => $a3 ? a3_post($det['raa'] ?? null) : ($det['raa'] ?? null),
            'regler' => $a3 && is_array($regler) ? a3_regler($regler, $D['a2roller']) : $regler];
    }
    return $ut;
}

function rute_rolle(array $D, string $id): array
{
    $r = $D['roller'][strtolower(sjekk_id($id))] ?? throw new ApiFeil('Fant ikke rollen.', 404);
    $f = filtre();
    if ($f['versjon'] === '3' && !rolle_synlig($D, $r, '3')) {
        throw new ApiFeil('Fant ikke rollen.', 404); // Altinn 2 vises bare når det bes om
    }
    $pakker = [];
    foreach ($r['pakker'] as $pid) {
        $p = $D['pakker'][$pid];
        if (pakke_synlig($D, $p, $f)) {
            $pakker[] = ['id' => $pid, 'navn' => $p['navn'], 'omrade' => $p['omrade']];
        }
    }
    $direkte = [];
    foreach ($D['perRolle'][$r['id']] ?? [] as $tid => $h) {
        if (tjeneste_synlig($D, (string) $tid, $f['versjon']) && enkeltvis_passer($D['tjenester'][$tid], $f['enkeltvis'])) {
            $t = $D['tjenester'][$tid];
            $direkte[] = ['tjeneste' => ['id' => (string) $tid, 'tittel' => $t['tittel'], 'eier' => $t['eier'],
                'enkeltvis' => !empty($t['enkeltvis'])], 'handlinger' => $h];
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
    $a3 = $f['versjon'] === '3';
    $egne = $a3 ? eier_tjenester_a3($D, $e) : $e['tjenester'];
    if ($a3 && $egne === []) {
        throw new ApiFeil('Fant ikke tjenesteeieren.', 404); // eier med bare Altinn 2-tjenester
    }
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
        if (!enkeltvis_passer($t, $f['enkeltvis'])) {
            continue;
        }
        $tjenester[] = ['id' => $tid, 'tittel' => $t['tittel'], 'altinn2' => $t['altinn2'], 'enkeltvis' => !empty($t['enkeltvis']),
            'antallPakker' => $n];
    }
    usort($tjenester, fn($a, $b) => sammenlign_norsk($a['tittel'], $b['tittel']));
    $eier = $e;
    unset($eier['tjenester']);
    $eier['antallTjenester'] = count($egne);
    // Tellere av skjulte tjenester gis bare når Altinn 2 er slått på (ellers ville de avsløre Altinn 2).
    $antall = $a3 ? ['tjenester' => count($tjenester)]
        : ['tjenester' => count($tjenester), 'skjulte' => $skjult, 'skjulteAltinn2' => $skjultA2];
    return ['eier' => $eier, 'tjenester' => $tjenester, 'antall' => $antall];
}

/** Eierens tjenester som ikke er Altinn 2. */
function eier_tjenester_a3(array $D, array $e): array
{
    return array_values(array_filter($e['tjenester'], fn($tid) => tjeneste_synlig($D, (string) $tid, '3')));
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
    $legg = function (string $typ, string $id, string $navn, string $under, ?int $r, array $ekstra = []) use (&$treff, $typeOrden) {
        if ($r !== null) {
            $treff[] = ['type' => $typ, 'id' => $id, 'navn' => $navn, 'undertekst' => $under] + $ekstra + ['_r' => $r, '_t' => $typeOrden[$typ]];
        }
    };
    if ($type === 'alle' || $type === 'pakke') {
        foreach ($D['pakker'] as $p) {
            if (pakke_synlig($D, $p, $f)) {
                $o = $D['omrader'][$p['omrade']];
                $legg('pakke', $p['id'], $p['navn'], $o['navn'] . ' · ' . ($o['gruppetype'] === 'Person' ? 'Privatperson' : 'Virksomhet'), $rang($p['navn'], $p['id']));
            }
        }
    }
    if ($type === 'alle' || $type === 'rolle') {
        foreach ($D['roller'] as $r) {
            if (rolle_synlig($D, $r, $f['versjon'])) {
                $legg('rolle', $r['id'], $r['navn'], $r['kilde'] ?: 'Rolle', $rang($r['navn'], $r['id']));
            }
        }
    }
    if ($type === 'alle' || $type === 'eier') {
        foreach ($D['eiere'] as $e) {
            $egne = $f['versjon'] === '3' ? eier_tjenester_a3($D, $e) : $e['tjenester'];
            if ($egne === []) {
                continue;
            }
            $legg('eier', $e['id'], $e['navn'], count($egne) . ' tjenester' . ($e['orgnr'] ? ' · org.nr. ' . $e['orgnr'] : ''), $rang($e['navn'], (string) $e['orgnr']));
        }
    }
    if ($type === 'alle' || $type === 'tjeneste') {
        foreach ($D['tjenester'] as $tid => $t) {
            if (versjon_passer((bool) $t['altinn2'], $f['versjon']) && enkeltvis_passer($t, $f['enkeltvis'])) {
                $legg('tjeneste', (string) $tid, $t['tittel'], ($t['eier'] ?: 'Ukjent eier') . ' · ' . $tid, $rang($t['tittel'], (string) $tid),
                    ['enkeltvis' => !empty($t['enkeltvis'])]);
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

/**
 * GET /api/enkelttilganger: tjenestene gruppert per tjenesteeier (alfabetisk), med enkeltvis.
 * Standard enkeltvis=1 (bare tjenester som kan delegeres enkeltvis). q søker i tittel og id (minst 2 tegn), eier= er en
 * eier-id. Følger versjon= og for= (for= etter availableForType; tjenester uten den passer med begge).
 */
function rute_enkelttilganger(array $D): array
{
    $f = filtre();
    $ev = enkeltvisfilter('1');
    $q = param('q');
    if ($q !== '' && mb_strlen($q) < 2) {
        throw new ApiFeil('Søket må ha minst 2 tegn.', 400);
    }
    if (mb_strlen($q) > 100) {
        throw new ApiFeil('Søket er for langt.', 400);
    }
    $nq = norm($q);
    $eier = param('eier');
    if ($eier !== '') {
        $eier = strtolower(sjekk_id($eier));
        if (!isset($D['eiere'][$eier])) {
            throw new ApiFeil('Fant ikke tjenesteeieren.', 404);
        }
    }
    $grupper = [];
    $antall = ['tjenester' => 0, 'enkeltvis' => 0, 'ikkeEnkeltvis' => 0];
    foreach ($D['tjenester'] as $tid => $t) {
        $tid = (string) $tid;
        if (!versjon_passer((bool) $t['altinn2'], $f['versjon']) || !tjeneste_gjelder($t, $f['gruppe'])) {
            continue;
        }
        if ($eier !== '' && $t['eierId'] !== $eier) {
            continue;
        }
        if ($nq !== '' && !str_contains(norm($t['tittel']), $nq) && !str_contains(norm($tid), $nq)) {
            continue;
        }
        $e = !empty($t['enkeltvis']);
        $antall[$e ? 'enkeltvis' : 'ikkeEnkeltvis']++;
        if ($ev !== null && $e !== $ev) {
            continue;
        }
        $antall['tjenester']++;
        $n = 0;
        foreach (array_keys($D['tilganger'][$tid] ?? []) as $k) {
            $n += str_starts_with($k, 'pakke:') ? 1 : 0;
        }
        $gid = $t['eierId'] ?? '';
        $grupper[$gid] ??= ['id' => $t['eierId'], 'navn' => $t['eier'] ?: 'Ukjent eier', 'tjenester' => []];
        $grupper[$gid]['tjenester'][] = ['id' => $tid, 'tittel' => $t['tittel'], 'type' => $t['type'], 'altinn2' => $t['altinn2'],
            'enkeltvis' => $e, 'synlig' => $t['synlig'] ?? null, 'gjelderFor' => $t['gjelderFor'] ?? [], 'antallPakker' => $n];
    }
    $grupper = array_values($grupper);
    usort($grupper, fn($a, $b) => ($a['id'] === null) <=> ($b['id'] === null) ?: sammenlign_norsk($a['navn'], $b['navn']));
    foreach ($grupper as &$g) {
        usort($g['tjenester'], fn($a, $b) => sammenlign_norsk($a['tittel'], $b['tittel']));
    }
    unset($g);
    $antall['eiere'] = count($grupper);
    return [
        'filter' => ['enkeltvis' => $ev === null ? 'alle' : ($ev ? '1' : '0'), 'q' => $q, 'eier' => $eier,
            'for' => match ($f['gruppe']) { 'Person' => 'person', 'Organisasjon' => 'virksomhet', default => 'alle' },
            'versjon' => $f['versjon']],
        'antall' => $antall,
        'eiere' => $grupper,
    ];
}

/* ---------- Datakart ---------- */

/** Stien til kartfila for valgt versjon: kart.json (standard, uten Altinn 2) eller kart-altinn2.json (versjon=2|begge, a2=1). */
function kartfil(string $versjon): string
{
    return DATAMAPPE . '/' . ($versjon === '3' ? KARTFIL : KARTFIL_A2) . '.json';
}

/** Endres når kartfilene skrives på nytt (inngår i ETag-en for /api/kart). */
function kartversjon(): string
{
    clearstatcache();
    $v = '';
    foreach ([KARTFIL, KARTFIL_A2] as $f) {
        $sti = DATAMAPPE . "/$f.json";
        $v .= $f . ':' . (@filemtime($sti) ?: 0) . ':' . (@filesize($sti) ?: 0) . ';';
    }
    return $v;
}

/**
 * GET /api/kart: sender kartfila uendret (den er allerede JSON, så den verken dekodes eller kodes på nytt).
 * Samme versjonsregler, ETag/304 og Cache-Control som de andre rutene.
 */
function rute_kart(string $etag, bool $hode): void
{
    // for= filtreres i klienten, men valideres som på de andre rutene (ugyldig verdi gir 400); sektor= ignoreres
    $tekst = @file_get_contents(kartfil(filtre()['versjon']));
    if ($tekst === false || $tekst === '') {
        throw new ApiFeil('Kartdataene mangler. Kjør verktoy/bygg-data.py.', 503);
    }
    if (trim((string) ($_SERVER['HTTP_IF_NONE_MATCH'] ?? '')) === '*') {
        http_response_code(304);
        header('ETag: ' . $etag);
        header('Cache-Control: public, max-age=300');
        return;
    }
    send_tekst(200, $tekst, $hode, $etag);
}

/* ---------- utsending ---------- */

function send_json(int $status, mixed $innhold, bool $hode, ?string $etag = null): void
{
    $tekst = (string) json_encode($innhold, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    send_tekst($status, $tekst, $hode, $etag);
}

/** Sender ferdig JSON-tekst med felles hoder (Cache-Control og ETag bare for 200). */
function send_tekst(int $status, string $tekst, bool $hode, ?string $etag = null): void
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
    $forste = explode('/', rute())[0];
    if (r_er_rute($forste)) {
        roller_kjor(explode('/', rute()), $metode); // Egne roller: egen ruting, skriving, ingen cache (api/roller.php)
        return;
    }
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
        if (in_array($navn, ['meta', 'omrader', 'sok', 'kart', 'enkelttilganger'], true) && $arg !== null) {
            throw new ApiFeil('Ukjent rute.', 404);
        }
        $etag = '"' . md5(generert() . '|' . INDEKSVERSJON . '|' . (@filemtime(__FILE__) ?: 0) . '|' . ($_SERVER['REQUEST_URI'] ?? '') . '|' . rute() . '|' . http_build_query($_GET)
            . ($navn === 'kart' ? '|' . kartversjon() : '')) . '"';
        if (etag_treffer($etag, (string) ($_SERVER['HTTP_IF_NONE_MATCH'] ?? ''))) {
            http_response_code(304);
            header('ETag: ' . $etag);
            header('Cache-Control: public, max-age=300');
            return;
        }
        if ($navn === 'kart') {
            rute_kart($etag, $hode); // leser bare kartfila, ikke de andre datafilene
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
            'enkelttilganger' => rute_enkelttilganger($D),
            default => throw new ApiFeil('Ukjent rute.', 404),
        };
        // «*» betyr «hvilken som helst versjon»; svar 304 først når vi vet at ressursen finnes.
        if (trim((string) ($_SERVER['HTTP_IF_NONE_MATCH'] ?? '')) === '*') {
            http_response_code(304);
            header('ETag: ' . $etag);
            header('Cache-Control: public, max-age=300');
            return;
        }
        if (versjon() === '3') {
            $svar = uten_altinn2_felt($svar);
        }
        send_json(200, $svar, $hode, $etag);
    } catch (ApiFeil $e) {
        send_json($e->getCode(), ['feil' => $e->getMessage(), 'status' => $e->getCode()], $hode);
    } catch (Throwable $e) {
        error_log('Datanavigator-API: ' . $e);
        send_json(500, ['feil' => 'Intern feil.', 'status' => 500], $hode);
    }
}

define('DATANAVIGATOR_API', true);
require __DIR__ . '/roller.php';

kjor();
