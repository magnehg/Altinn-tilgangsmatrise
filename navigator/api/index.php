<?php
/**
 * tilganger.no – lese-API over flate JSON-filer i ../data (og Egne roller, se api/roller.php).
 * PHP 8.1+, ingen rammeverk, ingen database.
 *
 * Ruter (PATH_INFO eller ?r=):
 *   GET /api/meta
 *   GET /api/omrader
 *   GET /api/pakke/{id}
 *   GET /api/tjeneste/{id}
 *   GET /api/rolle/{id}
 *   GET /api/eier/{id}
 *   GET /api/sok?q=…&type=alle|pakke|tjeneste|rolle|eier&grense=50&for=…
 *     Med for= bare treff som gjelder gruppen: pakker etter gruppetype, tjenester etter availableForType, roller etter
 *     gruppen i roller.json og eiere som har tjenester i utvalget (antallet teller bare dem).
 *   GET /api/enkelttilganger?q=…&eier=…&enkeltvis=1|0|alle&beskrivelse=1
 *     Tjenestene gruppert per tjenesteeier, med feltet enkeltvis. Standard enkeltvis=1: bare tjenester som kan
 *     delegeres enkeltvis (delegable i tjenesteregisteret). q søker i tittel og id, eier= er en eier-id.
 *     Med beskrivelse=1 følger beskrivelsen av hver tjeneste med.
 *   GET /api/tjenester?for=…
 *     Tjenestene gruppert per tjenesteeier, til listen bak nøkkeltallet Tjenester. Med for= bare tjenestene i pakkene som vises.
 *   GET /api/rolleliste?for=…
 *     Rollene som telles i nøkkeltallet Roller, med antall tilgangspakker som følger av rollen.
 * Enkelttilganger: hver tjeneste har feltet enkeltvis (true når tjenesten kan delegeres enkeltvis, i tillegg til via
 *   tilgangspakker). Lister med tjenester (pakke, eier, rolle, søk, enkelttilganger) tar enkeltvis=1 for å vise bare
 *   slike tjenester (enkeltvis=0: bare dem som ikke kan). Altinn avgjør hva den enkelte faktisk får delegert.
 *   GET /api/virksomhet?q=… og /api/virksomhet/{nr}   oppslag i Enhetsregisteret, aldri i hurtigbuffer (api/virksomhet.php)
 * Egne roller og skreddersydde tilgangspakker (lagring, innlogging med e-post, skriving): se api/roller.php
 *   (rutene /api/konto…, /api/arbeidsomrade… og /api/delt).
 *   GET|POST /api/oppdater?nokkel=…   henter dataene på nytt i bakgrunnen (kalles av en ekstern tjeneste; se api/oppdater.php)
 *     med kode=1 i tillegg: be utrulleren se etter ny kode på GitHub (se api/github.php og verktoy/utrull.php)
 *   POST /api/oppfrisk                besøksdrevet oppdatering (sendBeacon fra assets/oppfrisk.js): ett trinn i den
 *     trinnvise runden når 'besokende' er på; ingen parametre, svarer 204 eller 202 {"status":"trinn"} (api/oppfrisk.php)
 *   POST /api/github                  webhooken fra GitHub (signert): legger et ønske om utrulling i køen (api/github.php)
 *   POST /api/utgave                  ny kode fra GitHub til et webhotell (signert, api/utgave.php)
 *   GET /api/utrulling?nokkel=…       status for den automatiske utrullingen fra GitHub (api/utrulling.php)
 *   GET /api/kart    plasseringene i Datakart-visningen (data/kart.json, laget av verktoy/bygg-data.php).
 *     for= filtreres i klienten (feltet thg i svaret), men valideres som ellers (ugyldig verdi gir 400).
 *   GET /api/malsystemer  målsystemet for hver tjeneste der tjenesteregisteret oppgir det (resourceReferences med
 *     referenceType ApplicationId eller MaskinportenScope), til ArchiMate-visningen i Datakart:
 *     { antall: { tjenester, app, scope, uten }, tjenester: { <id>: [{ type, referanse }] }, status: { <id>: 'utvikling' | 'ut' } }.
 *     status er tjenestene under utvikling og på vei ut (avviklet, trukket tilbake eller nedlagt), til «Status på pakkene». for= valideres, men filtrerer ikke.
 *   GET /api/endringer  endringsloggen, nyeste først: [{ tid, kat, type, id, navn, eier, tekst, ref, endr }] (data/endringer.json).
 *     De 1000 siste linjene, eller alle som gjelder ett objekt med objekt=<type>:<id> (tjeneste, pakke, rolle, eier eller omrade).
 *     for= tar bort endringer på det som bare gjelder den andre gruppen; er det ikke oppgitt hvem noe gjelder for, er det med.
 * Felles parametre:
 *   for=person|virksomhet  filtrerer områder/pakker på gruppetype, og søket (se /api/sok).
 *   sektor=, versjon= og a2= ignoreres (bakoverkompatibilitet: eldre delte lenker virker fortsatt). Skillet
 *     offentlig/privat er fjernet, og utfasede tjenester og roller er tatt ut av dataene (se verktoy/bygg-data-lib.php).
 * /api/tjeneste/{id} gir også «detaljer» (alle felt fra tjenesteregisteret med norske etiketter; feltet status har
 * navnet, forklaringen og kilden for koden, se verktoy/statuser.php);
 * med alle=1 i tillegg «raa» (hele rådataposten og alle regler).
 */
declare(strict_types=1);

// Noen webhotell (bl.a. one.com) har serialize_precision = 100; da blir flyttall i JSON-svarene lange og feil.
if ((string) ini_get('serialize_precision') !== '-1' && function_exists('ini_set')) {
    @ini_set('serialize_precision', '-1');
}

const DATAMAPPE = __DIR__ . '/../data';
require_once __DIR__ . '/../verktoy/datamappe.php';
require_once __DIR__ . '/../verktoy/statuser.php';
require_once __DIR__ . '/sprak.php';

/**
 * Mappen datafilene leses fra i denne forespørselen: data/ eller versjonsmappen som data/.aktiv peker på (se
 * verktoy/datamappe.php). Pekeren leses én gang per forespørsel, så alle filene kommer fra samme datasett.
 */
function datamappe(): string
{
    static $m = null;
    return $m ??= aktiv_datamappe(DATAMAPPE);
}
const DATAFILER = ['meta', 'omrader', 'pakker', 'roller', 'tjenester', 'eiere', 'tilganger'];
// \z (ikke $) så et avsluttende linjeskift ikke slipper gjennom.
const ID_RE = '/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,200}\z/';
const DETALJFIL = 'tjenester-detaljer';
// Datakart: ferdig serialisert JSON som sendes som den er.
const KARTFIL = 'kart';
// Økes når strukturen i de bufrede indeksene endres, så gamle cachefiler ikke brukes.
const INDEKSVERSJON = 12;
// Petrol er standard. Samme rekkefølge som temavelgeren.
const STANDARDTEMA = 'petrol';
const TEMAER = [
    ['id' => 'petrol', 'navn' => 'Petrol'],
    ['id' => 'kontrollrom', 'navn' => 'Kontrollrom'],
    ['id' => 'raster', 'navn' => 'Høy kontrast'],
    ['id' => 'kartotek', 'navn' => 'Kartotek'],
];
const ROLLE_TILGANG_GRENSE = 500;
class ApiFeil extends Exception
{
}

/* ---------- datalasting og indekser ---------- */

/** Nøkkel som endres når datafilene skrives på nytt. */
function dataversjon(): string
{
    $v = 'indeks:' . INDEKSVERSJON . ';';
    foreach (DATAFILER as $f) {
        $sti = datamappe() . "/$f.json";
        $v .= $f . ':' . (@filemtime($sti) ?: 0) . ':' . (@filesize($sti) ?: 0) . ';';
    }
    return md5($v);
}

/** Leser alle datafiler og bygger oppslagsindekser. */
function bygg_indekser(): array
{
    $d = [];
    foreach (DATAFILER as $f) {
        $tekst = @file_get_contents(datamappe() . "/$f.json");
        if ($tekst === false) {
            throw new ApiFeil("Datafilen $f.json mangler. Kjør verktoy/bygg-data.php.", 503);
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
    // Gruppene hver tjeneste kan knyttes til: det tjenesteregisteret oppgir, og gruppen til tilgangspakkene som har den.
    $grupper = [];
    foreach ($d['omrader'] as $o) {
        foreach ($o['pakker'] as $pid) {
            foreach ($pak[$pid]['tjenester'] as $tid) {
                $grupper[$tid][$o['gruppetype']] = true;
            }
        }
    }
    foreach ($d['tjenester'] as $tid => &$t) {
        foreach ($t['gjelderFor'] ?? [] as $type) {
            $grupper[$tid][in_array($type, ['PrivatePerson', 'SelfRegisteredUser'], true) ? 'Person' : 'Organisasjon'] = true;
        }
        $t['grupper'] = array_keys($grupper[$tid] ?? []);
        $t['mangler'] = tjeneste_mangler((string) $tid, $t, $d['tilganger'][$tid] ?? []);
    }
    unset($t);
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
        $m = json_decode((string) @file_get_contents(datamappe() . '/meta.json'), true);
        $g = is_array($m) ? (string) ($m['generert'] ?? '') : '';
    }
    return $g;
}

/**
 * Data med cache: statisk variabel → APCu → serialisert fil i data/.cache/ → JSON-filene.
 * Filcachen ligger i applikasjonens egen mappe (ikke delt /tmp, nektet fra web) og leses bare
 * hvis prosessen selv eier filen, så en annen bruker ikke kan legge inn forfalskede data.
 */
/**
 * Filcachen i data/.cache kan slås av med miljøvariabelen DATANAVIGATOR_FILCACHE=av. Det gjør røyktesten i utrulleren
 * (verktoy/utrull.php), som kjører som driftsbrukeren: ellers kunne den lage data/.cache med feil eier, og da får ikke
 * webserveren bufret dataene.
 */
function filcache_pa(): bool
{
    return getenv('DATANAVIGATOR_FILCACHE') !== 'av';
}

function data(): array
{
    static $data = null;
    if ($data !== null) {
        return $data;
    }
    // Bare når noe leses: endringer lagres i arbeidsområdene og sendes på e-post på bokmål.
    $l = in_array($_SERVER['REQUEST_METHOD'] ?? '', ['GET', 'HEAD'], true) ? sprak() : null;
    $lag = static fn(): array => $l === null ? bygg_indekser() : sprak_data(bygg_indekser());
    $versjon = dataversjon() . ($l === null ? '' : '-' . md5(sprakversjon()));
    $nokkel = "datanavigator$l:" . $versjon;
    if (function_exists('apcu_fetch') && filter_var(ini_get('apc.enabled'), FILTER_VALIDATE_BOOLEAN)) {
        $hit = false;
        $v = apcu_fetch($nokkel, $hit);
        if ($hit && is_array($v)) {
            return $data = $v;
        }
        $data = $lag();
        apcu_store($nokkel, $data, 86400);
        return $data;
    }
    if (!filcache_pa()) {
        return $data = $lag();
    }
    $mappe = DATAMAPPE . '/.cache';
    $forled = $mappe . '/data' . ($l === null ? '' : '.' . $l) . '-';
    $cachefil = $forled . $versjon . '.ser';
    $uid = function_exists('posix_geteuid') ? posix_geteuid() : getmyuid();
    clearstatcache();
    if (is_file($cachefil) && !is_link($cachefil) && @fileowner($cachefil) === $uid) {
        $v = @unserialize((string) @file_get_contents($cachefil), ['allowed_classes' => false]);
        if (is_array($v)) {
            return $data = $v;
        }
    }
    $data = $lag();
    if ((is_dir($mappe) || @mkdir($mappe, 0700)) && !is_link($mappe) && @fileowner($mappe) === $uid) {
        foreach (glob($forled . '*.ser') ?: [] as $gammel) {
            if ($gammel !== $cachefil) { // en samtidig forespørsel kan ha laget den for denne versjonen
                @unlink($gammel); // eldre dataversjoner
            }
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
 * en serialisert blob-fil med en liten indeks (id → posisjon, lengde) i data/.cache/. Ikke APCu: én dataversjon er rundt
 * 19 MB, og blir minnet fullt (standard 32 MB), mangler noen av tjenestene.
 */
function tjenestedetaljer(string $id): ?array
{
    $sti = datamappe() . '/' . DETALJFIL . '.json';
    clearstatcache();
    $versjon = md5(generert() . ':' . (@filemtime($sti) ?: 0) . ':' . (@filesize($sti) ?: 0));
    $alle = static function () use ($sti): array {
        $tekst = @file_get_contents($sti);
        if ($tekst === false) {
            throw new ApiFeil('Datafilen ' . DETALJFIL . '.json mangler. Kjør verktoy/bygg-data.php.', 503);
        }
        return json_decode($tekst, true, 512, JSON_THROW_ON_ERROR);
    };
    if (!filcache_pa()) {
        return $alle()[$id] ?? null;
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
                if ($gammel !== $indeksfil && $gammel !== $blobfil) { // en samtidig forespørsel kan ha laget dem for denne versjonen
                    @unlink($gammel);
                }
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
        // F.eks. for[]=person: parametre sendt som liste er alltid ugyldige.
        throw new ApiFeil('Ugyldig verdi for «' . $navn . '». Parameteren kan bare ha én verdi.', 400);
    }
    return trim($v);
}

/** Av/på-parameter (alle): tom/0/false/nei = av, 1/true/ja = på, alt annet gir 400. */
function bryter(string $navn): bool
{
    return match (strtolower(param($navn))) {
        '', '0', 'false', 'nei' => false,
        '1', 'true', 'ja' => true,
        default => throw new ApiFeil('Ugyldig verdi for «' . $navn . '». Bruk 1 eller 0.', 400),
    };
}

/** Samlet filtervalg fra query-parametrene (validerer alle, så ugyldige verdier gir 400 på alle ruter). */
function filtre(): array
{
    return ['gruppe' => gruppefilter(), 'enkeltvis' => enkeltvisfilter()];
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
 * Om tjenesten gjelder for valgt gruppe (for=): etter availableForType i tjenesteregisteret (Person = PrivatePerson,
 * Organisasjon = alle andre typer) eller tilgangspakkene den er i. Tjenester uten noen av delene passer med begge i søket
 * og på sidene til roller og eiere; listene viser dem for seg (#/tjenester?gjelder=ingen).
 */
function tjeneste_gjelder(array $t, ?string $gruppe): bool
{
    return $gruppe === null || mangler_gruppe($t) || in_array($gruppe, $t['grupper'], true);
}

/** Opplysningene tjenesten mangler i Altinn, til filteret i tjenestelisten. Regnes før oversettelsene legges over. */
function tjeneste_mangler(string $tid, array $t, array $regler): array
{
    $n = static fn(?string $s): string => mb_strtolower(trim((string) $s));
    return array_keys(array_filter([
        'malgruppe' => empty($t['gjelderFor']),
        'beskrivelse' => in_array($n($t['beskrivelse'] ?? ''), ['', $n($t['tittel']), $n($tid)], true),
        'regler' => $regler === [],
        'tittel' => $n($t['tittel']) === $n($tid),
    ]));
}

/** Om tjenesten verken har målgruppe eller tilgangspakke, og derfor ikke kan knyttes til virksomhet eller privatperson. */
function mangler_gruppe(array $t): bool
{
    return ($t['grupper'] ?? []) === [];
}

function gjelder_begge(array $t): bool
{
    return count($t['grupper']) > 1;
}

/** Gruppene i roller.json som hører til privatpersoner; alle andre roller hører til virksomheter. */
const PERSONROLLER = ['folkeregisteret', 'vergemal', 'brukertype', 'dodsbo'];

/**
 * Om rollen gjelder for valgt gruppe (for=): Privatperson, vergemålsområdene, selvregistrert bruker og rollene i Digitalt
 * dødsbo er for privatpersoner, rollene i Enhetsregisteret og Konkursbo administrator for virksomheter. Data bygget før
 * rollene ble merket med gruppe, har bare kilden.
 */
function rolle_gjelder(array $r, ?string $gruppe): bool
{
    $person = isset($r['gruppe']) ? in_array($r['gruppe'], PERSONROLLER, true)
        : $r['id'] === 'privatperson' || ($r['kilde'] ?? '') === 'Sivilrettsforvaltningen';
    return $gruppe === null || $person === ($gruppe === 'Person');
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

/** Om pakken vises med valgte filtre (gruppetype, for=). */
function pakke_synlig(array $D, array $p, array $f): bool
{
    return $f['gruppe'] === null || ($D['omrader'][$p['omrade']]['gruppetype'] ?? '') === $f['gruppe'];
}

/** Tjenestene en pakke gir, med handlinger (handlinger = [] når pakke-API-et lister tjenesten uten regel). */
function pakke_tilganger(array $D, array $p): array
{
    $ut = [];
    $regler = $D['perPakke'][$p['id']] ?? [];
    foreach ($p['tjenester'] as $tid) {
        if (isset($D['tjenester'][$tid])) {
            $ut[$tid] = $regler[$tid] ?? [];
        }
    }
    return $ut;
}

/** Rollene pakken følger automatisk av, som [{id, navn}] sortert etter navn (uten tekniske og skjulte roller). */
function pakke_rollenavn(array $D, array $p): array
{
    $ut = [];
    foreach ($p['roller'] as $rid) {
        $r = $D['roller'][$rid] ?? null;
        if ($r !== null && !rolle_skjult($r)) {
            $ut[] = ['id' => $rid, 'navn' => $r['navn']];
        }
    }
    usort($ut, fn($a, $b) => sammenlign_norsk($a['navn'], $b['navn']));
    return $ut;
}

/**
 * Hvordan en pakke gis, til typeikonet i detaljkortet for tjenesten: 'er' når en rolle i Enhetsregisteret gir pakken,
 * 'privatperson' når rollen Privatperson (Folkeregisteret) gjør det, 'vergemal' når en vergemålsrolle fra
 * Sivilrettsforvaltningen (urn:altinn:external-role:cra:*) gjør det. Pakkene for norskregistrerte utenlandske foretak (id som
 * slutter på -nuf) får alltid 'er': de følger av roller i Enhetsregisteret, men to av dem (Delegerbare Maskinporten scopes -
 * NUF og Forretningsfører-tilgangsstyrer NUF) har ingen roller i Altinns metadata.
 * Tom liste: pakken må delegeres, eller gis på annen måte når kanDelegeres (sendes ved siden av) er false.
 * Vergemålspakkene har feltet vergemalsomrade (vergemålsområdet er slått sammen med pakken og står ikke i roller).
 * Interne Altinn 3-roller (Hovedadministrator, Agent o.l.) teller ikke, og står heller ikke i roller på pakkene. Rekkefølgen er fast: er, privatperson, vergemal.
 */
function pakke_via(array $D, array $p): array
{
    $via = [];
    if (!empty($p['vergemalsomrade'])) {
        $via['vergemal'] = true; // vergemålsområdet er slått sammen med pakken (står ikke lenger i roller)
    }
    foreach ($p['roller'] as $rid) {
        $r = $D['roller'][$rid] ?? [];
        $kilde = $r['kilde'] ?? '';
        if ($kilde === 'Enhetsregisteret') {
            $via['er'] = true;
        } elseif ($rid === 'privatperson') {
            $via['privatperson'] = true;
        } elseif ($kilde === 'Sivilrettsforvaltningen' || str_starts_with((string) ($r['urn'] ?? ''), 'urn:altinn:external-role:cra:')) {
            $via['vergemal'] = true;
        }
    }
    if (str_ends_with((string) $p['id'], '-nuf')) {
        $via['er'] = true;
    }
    return array_values(array_filter(['er', 'privatperson', 'vergemal'], fn($k) => !empty($via[$k])));
}

/**
 * Detaljene med navn, forklaring og kilde for statusen (verktoy/statuser.php). Legges på her, så de er riktige også når
 * datafilene er bygget med eldre navn på statusene.
 */
function med_status(array $detaljer): array
{
    foreach ($detaljer as &$f) {
        $kode = ($f['felt'] ?? '') === 'status' ? ($f['verdi']['kode'] ?? null) : null;
        if (is_string($kode) && $kode !== '') {
            $s = tjenestestatus($kode);
            $f['verdi'] = ['kode' => $kode, 'tekst' => $s['navn'], 'forklaring' => $s['forklaring'], 'kilde' => $s['kilde']];
            $f['tekst'] = $s['navn'];
        }
    }
    unset($f);
    return $detaljer;
}

/*
 * Rollene i dataene er merket i byggingen (marker_roller() i verktoy/bygg-data-lib.php): gruppe, visningskilde, teknisk,
 * skjult, telles, tilsvarendePakke og troligFeil. Data bygget før merkingen har ikke feltene; da regnes alle som roller.
 */
function rolle_skjult(array $r): bool
{
    return !empty($r['skjult']);
}

function rolle_telles(array $r): bool
{
    return (bool) ($r['telles'] ?? true);
}

/** Feltene som forteller hva en rolle er, til lister der rollen vises (Gis av, Roller med direkte tilgang). */
function rolle_merking(array $r): array
{
    return ['gruppe' => $r['gruppe'] ?? null, 'visningskilde' => $r['visningskilde'] ?? (($r['kilde'] ?? '') !== '' ? $r['kilde'] : null),
        'teknisk' => !empty($r['teknisk']), 'skjult' => rolle_skjult($r), 'tilsvarendePakke' => $r['tilsvarendePakke'] ?? null,
        'troligFeil' => !empty($r['troligFeil'])];
}

/**
 * Rollesiden sendes videre til pakken når «rollen» egentlig er en tilgangspakke: den interne Hovedadministrator-rollen
 * (til tilgangspakken Hovedadministrator) og vergemålsområder som er slått sammen med pakken sin. En pakke-id brukt som
 * rollekode (gruppe pakkekode) sendes ikke videre: regelen gir ikke pakken.
 */
function rolle_omdiriger(array $D, array $r): ?array
{
    $pid = $r['tilsvarendePakke'] ?? null;
    if (!is_string($pid) || !isset($D['pakker'][$pid]) || !in_array($r['gruppe'] ?? '', ['teknisk', 'vergemal'], true)) {
        return null;
    }
    return ['type' => 'pakke', 'id' => $pid];
}

/** Rollene i nøkkeltallet Roller: de som telles, og som gjelder for valgt gruppe (for=). */
function antall_roller(array $D, ?string $gruppe): int
{
    return count(array_filter($D['roller'], fn($r) => rolle_telles($r) && rolle_gjelder($r, $gruppe)));
}

function tjeneste_kort(array $D, string $tid): array
{
    $t = $D['tjenester'][$tid];
    return ['id' => $tid, 'tittel' => $t['tittel'], 'eier' => $t['eier'], 'eierId' => $t['eierId'],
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
    return $D['meta'] + ['temaer' => TEMAER, 'standardTema' => STANDARDTEMA, 'utvalg' => utvalg($D, $f), 'rolleoversikt' => rolleoversikt($D)];
}

/**
 * Det i rollelisten som ikke er en rolle i Enhetsregisteret eller Privatperson, og som ikke er slått sammen med en
 * tilgangspakke (vergemålsområdene med pakke): id, navn og gruppe, i rekkefølgen i roller.json. Til Om-siden, som viser
 * «Andre registreringer i Enhetsregisteret», tekniske koblinger og koder i reglene samlet (de står ikke i søket).
 */
function rolleoversikt(array $D): array
{
    $ut = [];
    foreach ($D['roller'] as $r) {
        $g = $r['gruppe'] ?? 'annen';
        if ($g === 'er' || $g === 'folkeregisteret' || ($g === 'vergemal' && !empty($r['tilsvarendePakke']))) {
            continue;
        }
        $ut[] = ['id' => $r['id'], 'navn' => $r['navn'], 'gruppe' => $g];
    }
    return $ut;
}

/** Nøkkeltall for valgte filtre (for), slik at toppfeltet kan følge innstillingene. */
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
            foreach (pakke_tilganger($D, $p) as $tid => $h) {
                $iPakker[$tid] = true;
                $tilganger += count($h);
            }
        }
        $pakker += $n;
        $omrader += $n > 0 ? 1 : 0;
    }
    // Enkelttilganger: tjenester som kan delegeres enkeltvis, med valgt «Gjelder for» (som /api/enkelttilganger).
    // enkelttilgangerPer: tallene i boksene på forsiden, uansett «Data for». begge: de som telles i begge. ingen: de som ikke
    // kan knyttes til noen gruppe.
    $delegerbare = array_filter($D['tjenester'], static fn($t) => !empty($t['enkeltvis']));
    $enkelt = static fn(?string $g): int => count(array_filter($delegerbare, static fn($t) => $g === null || in_array($g, $t['grupper'], true)));
    return [
        'for' => match ($f['gruppe']) { 'Person' => 'person', 'Organisasjon' => 'virksomhet', default => 'alle' },
        'omrader' => $omrader, 'pakker' => $pakker, 'tjenester' => count($D['tjenester']), 'tjenesterIPakker' => count($iPakker),
        'pakketilganger' => $tilganger, 'roller' => antall_roller($D, $f['gruppe']), 'enkelttilganger' => $enkelt($f['gruppe']),
        'enkelttilgangerPer' => ['Organisasjon' => $enkelt('Organisasjon'), 'Person' => $enkelt('Person')],
        'begge' => ['tjenester' => count(array_filter($D['tjenester'], 'gjelder_begge')), 'enkelttilganger' => count(array_filter($delegerbare, 'gjelder_begge'))],
        'ingen' => ['tjenester' => count(array_filter($D['tjenester'], 'mangler_gruppe')), 'enkelttilganger' => count(array_filter($delegerbare, 'mangler_gruppe'))],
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
            $t = pakke_tilganger($D, $p);
            $pakker[] = [
                'id' => $pid, 'navn' => $p['navn'], 'antallTjenester' => count($t),
                'antallTilganger' => array_sum(array_map('count', $t)),
            ];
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
        if (rolle_skjult($r)) {
            continue; // tekniske koblinger gir ikke pakken (står ikke i roller i data bygget etter merkingen)
        }
        $roller[] = ['id' => $rid, 'navn' => $r['navn'], 'kilde' => $r['kilde'], 'gruppe' => $r['gruppe'] ?? null,
            'visningskilde' => $r['visningskilde'] ?? $r['kilde']];
    }
    // Pakkene den som har tilgangspakken Hovedadministrator, kan gi videre (bare på pakken Hovedadministrator).
    $giVidere = [];
    foreach ($p['kanGiVidere'] ?? [] as $pid) {
        if (isset($D['pakker'][$pid])) {
            $q = $D['pakker'][$pid];
            $giVidere[] = ['id' => $pid, 'navn' => $q['navn'], 'omrade' => $q['omrade'], 'kanTildeles' => !empty($q['kanTildeles'])];
        }
    }
    usort($giVidere, fn($a, $b) => sammenlign_norsk($a['navn'], $b['navn']));
    // Roller som får pakken for hvert konkursbo (Konkursbo administrator, pakkerPerKonkursbo fra marker_roller()).
    $perBo = [];
    foreach ($D['roller'] as $rid => $r) {
        if (in_array($p['id'], $r['pakkerPerKonkursbo'] ?? [], true)) {
            $perBo[] = ['id' => (string) $rid, 'navn' => $r['navn'], 'gruppe' => $r['gruppe'] ?? null,
                'visningskilde' => $r['visningskilde'] ?? $r['kilde']];
        }
    }
    $vm = null;
    $vid = $p['vergemalsomrade'] ?? null;
    if (is_string($vid) && isset($D['roller'][$vid])) {
        $vr = $D['roller'][$vid];
        $vm = ['id' => $vid, 'navn' => $vr['navn'], 'urn' => $vr['urn'], 'visningskilde' => $vr['visningskilde'] ?? $vr['kilde']];
    }
    $tilganger = [];
    $antall = 0;
    foreach (pakke_tilganger($D, $p) as $tid => $h) {
        if (!enkeltvis_passer($D['tjenester'][$tid], $f['enkeltvis'])) {
            continue;
        }
        $tilganger[] = ['tjeneste' => tjeneste_kort($D, (string) $tid), 'handlinger' => $h];
        $antall += count($h);
    }
    $o = $D['omrader'][$p['omrade']];
    return [
        'pakke' => $p,
        'omrade' => ['id' => $o['id'], 'navn' => $o['navn'], 'gruppetype' => $o['gruppetype']],
        'roller' => $roller,
        'delegerbarAvHovedadministrator' => !empty($p['delegerbarAvHovedadministrator']),
        'kanGiVidere' => $giVidere,
        'vergemalsomrade' => $vm,
        'perKonkursbo' => $perBo,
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
    // gisAv.pakker filtreres på for=.
    $pakker = [];
    $roller = [];
    $sett = [];
    foreach ($D['tilganger'][$id] ?? [] as $nokkel => $h) {
        [$typ, $sid] = explode(':', $nokkel, 2);
        if ($typ === 'pakke') {
            $p = $D['pakker'][$sid];
            $sett[$sid] = true;
            if (pakke_synlig($D, $p, $f)) {
                $pakker[] = ['id' => $sid, 'navn' => $p['navn'], 'omrade' => $p['omrade'], 'handlinger' => $h, 'via' => pakke_via($D, $p),
                    'roller' => pakke_rollenavn($D, $p), 'kanDelegeres' => !empty($p['kanDelegeres'])];
            }
        } elseif ($typ === 'rolle') {
            $r = $D['roller'][$sid];
            // Alle rollekodene i reglene er med, også tekniske og ukjente koder: merkingen sier hva de er, så nettleseren
            // kan holde dem utenfor «Gis av» og bare vise dem i utvidet informasjon («Alle»).
            $roller[] = ['id' => $sid, 'navn' => $r['navn'], 'kilde' => $r['kilde'], 'handlinger' => $h] + rolle_merking($r);
        }
    }
    // Pakker som lister tjenesten i pakke-API-et, men mangler regel i policyen.
    foreach ($D['pakker'] as $pid => $p) {
        if (!isset($sett[$pid]) && in_array($id, $p['tjenester'], true) && pakke_synlig($D, $p, $f)) {
            $pakker[] = ['id' => $pid, 'navn' => $p['navn'], 'omrade' => $p['omrade'], 'handlinger' => [], 'via' => pakke_via($D, $p),
                'roller' => pakke_rollenavn($D, $p), 'kanDelegeres' => !empty($p['kanDelegeres'])];
        }
    }
    usort($pakker, fn($a, $b) => sammenlign_norsk($a['navn'], $b['navn']));
    usort($roller, fn($a, $b) => sammenlign_norsk($a['navn'], $b['navn']));
    $eier = $t['eierId'] !== null ? ['id' => $t['eierId'], 'navn' => $t['eier']] : null;
    $det = tjenestedetaljer($id);
    $ut = [
        'tjeneste' => ['id' => $id] + array_diff_key($t, ['grupper' => 1, 'mangler' => 1]), 'eier' => $eier, 'gisAv' => ['pakker' => $pakker, 'roller' => $roller],
        // Handlingene tjenesten kan velges med som enkelttilgang i Egne roller (alle handlinger pakkene og rollene gir).
        'enkeltHandlinger' => empty($t['enkeltvis']) ? [] : r_enkelt_handlinger($D, $id),
        'detaljer' => sprak() === null ? med_status($det['detaljer'] ?? []) : sprak_detaljer($id, med_status($det['detaljer'] ?? [])),
        'detaljkilde' => $det['kilde'] ?? 'ingen',
    ];
    if (sprak() !== null && sprak_mangler($id, (string) $t['beskrivelse'])) {
        $ut['paaBokmaal'] = true;
    }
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
        $t = $D['tjenester'][$tid] ?? null;
        if ($t !== null && enkeltvis_passer($t, $f['enkeltvis']) && tjeneste_gjelder($t, $f['gruppe'])) {
            $direkte[] = ['tjeneste' => ['id' => (string) $tid, 'tittel' => $t['tittel'], 'eier' => $t['eier'],
                'enkeltvis' => !empty($t['enkeltvis'])], 'handlinger' => $h];
        }
    }
    usort($direkte, fn($a, $b) => sammenlign_norsk($a['tjeneste']['tittel'], $b['tjeneste']['tittel']));
    $totalt = count($direkte);
    return [
        'rolle' => $r,
        // {type: 'pakke', id} når rollen egentlig er en tilgangspakke (siden sendes dit), ellers null
        'omdiriger' => rolle_omdiriger($D, $r),
        // false når for= skjuler rollen i søket og rollelisten; siden kan likevel åpnes direkte
        'synligMedFiltre' => rolle_gjelder($r, $f['gruppe']),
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
    foreach ($e['tjenester'] as $tid) {
        $n = 0;
        foreach (array_keys($D['tilganger'][$tid] ?? []) as $k) {
            $n += str_starts_with($k, 'pakke:') ? 1 : 0;
        }
        $t = $D['tjenester'][$tid];
        if (!enkeltvis_passer($t, $f['enkeltvis']) || !tjeneste_gjelder($t, $f['gruppe'])) {
            continue;
        }
        $tjenester[] = ['id' => $tid, 'tittel' => $t['tittel'], 'enkeltvis' => !empty($t['enkeltvis']),
            'antallPakker' => $n];
    }
    usort($tjenester, fn($a, $b) => sammenlign_norsk($a['tittel'], $b['tittel']));
    $eier = $e;
    unset($eier['tjenester']);
    $eier['antallTjenester'] = count($e['tjenester']);
    return ['eier' => $eier, 'tjenester' => $tjenester, 'antall' => ['tjenester' => count($tjenester)]];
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
                $legg('pakke', $p['id'], $p['navn'], $o['navn'] . ' · ' . tr_tekst($o['gruppetype'] === 'Person' ? 'Privatperson' : 'Virksomhet'), $rang($p['navn'], $p['id']));
            }
        }
    }
    if ($type === 'alle' || $type === 'rolle') {
        foreach ($D['roller'] as $r) {
            if (rolle_skjult($r) || !rolle_gjelder($r, $f['gruppe'])) {
                continue; // skjult: tekniske koblinger, koder i reglene, ER-relasjoner og vergemålsområder som er pakker
            }
            $legg('rolle', $r['id'], $r['navn'], ($r['visningskilde'] ?? '') ?: ($r['kilde'] ?: 'Rolle'), $rang($r['navn'], $r['id']),
                ['gruppe' => $r['gruppe'] ?? null]); // hva slags rolle det er, til ikonet i trefflisten
        }
    }
    if ($type === 'alle' || $type === 'eier') {
        foreach ($D['eiere'] as $e) {
            // Med for= teller bare tjenestene i utvalget, og eiere uten slike vises ikke.
            $n = $f['gruppe'] === null ? count($e['tjenester'])
                : count(array_filter($e['tjenester'], fn($tid) => tjeneste_gjelder($D['tjenester'][$tid] ?? [], $f['gruppe'])));
            if ($n === 0 && $f['gruppe'] !== null) {
                continue;
            }
            $orgnr = preg_replace('/^(\d{3})(\d{3})(\d{3})$/', "$1\u{a0}$2\u{a0}$3", (string) $e['orgnr']); // 974 761 076, som på sidene; begge skrivemåtene gir treff
            $legg('eier', $e['id'], $e['navn'], $n . ($n === 1 ? ' tjeneste' : ' tjenester') . ($orgnr ? ' · org.nr. ' . $orgnr : ''), $rang($e['navn'], (string) $e['orgnr'], $orgnr));
        }
    }
    if ($type === 'alle' || $type === 'tjeneste') {
        foreach ($D['tjenester'] as $tid => $t) {
            if (enkeltvis_passer($t, $f['enkeltvis']) && tjeneste_gjelder($t, $f['gruppe'])) {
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
 * eier-id. Følger for= (etter gruppene i tjeneste_gjelder; de som mangler gruppe er bare med uten for=).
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
    $om = param('beskrivelse') === '1';
    $antall = ['tjenester' => 0, 'enkeltvis' => 0, 'ikkeEnkeltvis' => 0];
    foreach ($D['tjenester'] as $tid => $t) {
        $tid = (string) $tid;
        if ($f['gruppe'] !== null && !in_array($f['gruppe'], $t['grupper'], true)) {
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
        $grupper[$gid]['tjenester'][] = ['id' => $tid, 'tittel' => $t['tittel'], 'type' => $t['type'],
            'enkeltvis' => $e, 'synlig' => $t['synlig'] ?? null, 'gjelderFor' => $t['gjelderFor'] ?? [], 'grupper' => $t['grupper'], 'antallPakker' => $n]
            + ($om ? ['beskrivelse' => $t['beskrivelse'] ?? ''] : []);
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
            'for' => match ($f['gruppe']) { 'Person' => 'person', 'Organisasjon' => 'virksomhet', default => 'alle' }],
        'antall' => $antall,
        'eiere' => $grupper,
    ];
}

/**
 * GET /api/tjenester: tjenestene gruppert per tjenesteeier (alfabetisk), til listen bak nøkkeltallet Tjenester.
 * Uten for= kommer alle tjenester. Med for= kommer tjenestene i pakkene som vises (det tjenesterIPakker i utvalg teller).
 * gruppe=ingen gir bare tjenestene uten både målgruppe og tilgangspakke, og gruppe=begge dem som gjelder både virksomheter
 * og privatpersoner, uansett for=.
 * pakker er pakkene som vises og gir tjenesten (id-er, med navnene i «pakker» øverst), og antallPakker teller dem.
 */
function rute_tjenester(array $D): array
{
    $f = filtre();
    $navn = [];
    $gruppe = param('gruppe');
    if (!in_array($gruppe, ['', 'begge', 'ingen'], true)) {
        throw new ApiFeil('Ugyldig verdi for «gruppe». Bruk begge eller ingen.', 400);
    }
    if ($gruppe !== '') {
        $f['gruppe'] = null;
    }
    $iPakker = [];
    foreach ($D['omradeliste'] as $o) {
        if ($f['gruppe'] !== null && $o['gruppetype'] !== $f['gruppe']) {
            continue;
        }
        foreach ($o['pakker'] as $pid) {
            $p = $D['pakker'][$pid];
            if (!pakke_synlig($D, $p, $f)) {
                continue;
            }
            foreach (array_keys(pakke_tilganger($D, $p)) as $tid) {
                $iPakker[(string) $tid][] = $pid;
                $navn[$pid] = $p['navn'];
            }
        }
    }
    $grupper = [];
    $antall = ['tjenester' => 0, 'enkeltvis' => 0];
    foreach ($D['tjenester'] as $tid => $t) {
        $tid = (string) $tid;
        if (($gruppe === 'ingen' && !mangler_gruppe($t)) || ($gruppe === 'begge' && !gjelder_begge($t)) || ($f['gruppe'] !== null && !isset($iPakker[$tid]))) {
            continue;
        }
        $e = !empty($t['enkeltvis']);
        $antall['tjenester']++;
        $antall['enkeltvis'] += $e ? 1 : 0;
        $gid = $t['eierId'] ?? '';
        $grupper[$gid] ??= ['id' => $t['eierId'], 'navn' => $t['eier'] ?: 'Ukjent eier', 'tjenester' => []];
        $grupper[$gid]['tjenester'][] = ['id' => $tid, 'tittel' => $t['tittel'], 'enkeltvis' => $e,
            'synlig' => $t['synlig'] ?? null, 'gjelderFor' => $t['gjelderFor'] ?? [], 'grupper' => $t['grupper'], 'mangler' => $t['mangler'], 'antallPakker' => count($iPakker[$tid] ?? []), 'pakker' => $iPakker[$tid] ?? []];
    }
    $grupper = array_values($grupper);
    usort($grupper, fn($a, $b) => ($a['id'] === null) <=> ($b['id'] === null) ?: sammenlign_norsk($a['navn'], $b['navn']));
    foreach ($grupper as &$g) {
        usort($g['tjenester'], fn($a, $b) => sammenlign_norsk($a['tittel'], $b['tittel']));
    }
    unset($g);
    $antall['eiere'] = count($grupper);
    return [
        'filter' => ['for' => match ($f['gruppe']) { 'Person' => 'person', 'Organisasjon' => 'virksomhet', default => 'alle' }],
        'antall' => $antall,
        'pakker' => (object) $navn,
        'eiere' => $grupper,
    ];
}

/** Rekkefølgen på gruppene i rollelisten: roller i Enhetsregisteret, Privatperson og Konkursbo administrator. */
const ROLLELISTE_ORDEN = ['er' => 0, 'folkeregisteret' => 1, 'konkursbo' => 2];

/**
 * GET /api/rolleliste: rollene som telles i nøkkeltallet Roller (telles i roller.json) og gjelder for valgt gruppe (for=),
 * sortert etter gruppe og navn.
 * antallPakker teller tilgangspakkene som følger av rollen og vises med for=. antallPerKonkursbo er pakkene en
 * konkursbo-administrator får for hvert konkursbo (uten filter, som på rollesiden).
 * andre er vergemålsområdene og rollene i Digitalt dødsbo, som ikke telles i nøkkeltallet. pakke er tilgangspakken
 * vergemålsområdet er det samme som (eller null), og antallTjenester er tjenestene den eller rollen selv gir.
 */
function rute_rolleliste(array $D): array
{
    $f = filtre();
    $ut = $andre = [];
    foreach ($D['roller'] as $r) {
        if (!rolle_gjelder($r, $f['gruppe'])) {
            continue;
        }
        if (in_array($r['gruppe'] ?? '', ['vergemal', 'dodsbo'], true)) {
            $pakke = rolle_omdiriger($D, $r)['id'] ?? null;
            $andre[] = ['id' => $r['id'], 'navn' => $r['navn'], 'beskrivelse' => $r['beskrivelse'] ?? '', 'gruppe' => $r['gruppe'], 'pakke' => $pakke,
                'antallTjenester' => $pakke !== null ? count(pakke_tilganger($D, $D['pakker'][$pakke]))
                    : count(array_filter(array_keys($D['perRolle'][$r['id']] ?? []), fn($tid) => isset($D['tjenester'][$tid]) && tjeneste_gjelder($D['tjenester'][$tid], $f['gruppe'])))];
            continue;
        }
        if (!rolle_telles($r)) {
            continue;
        }
        $n = 0;
        foreach ($r['pakker'] ?? [] as $pid) {
            $n += isset($D['pakker'][$pid]) && pakke_synlig($D, $D['pakker'][$pid], $f) ? 1 : 0;
        }
        $ut[] = ['id' => $r['id'], 'navn' => $r['navn'], 'beskrivelse' => $r['beskrivelse'] ?? '', 'gruppe' => $r['gruppe'] ?? null,
            'visningskilde' => $r['visningskilde'] ?? (($r['kilde'] ?? '') !== '' ? $r['kilde'] : null), 'antallPakker' => $n,
            'antallPerKonkursbo' => count($r['pakkerPerKonkursbo'] ?? [])];
    }
    usort($ut, fn($a, $b) => (ROLLELISTE_ORDEN[$a['gruppe'] ?? ''] ?? 9) <=> (ROLLELISTE_ORDEN[$b['gruppe'] ?? ''] ?? 9)
        ?: sammenlign_norsk($a['navn'], $b['navn']));
    usort($andre, fn($a, $b) => sammenlign_norsk($a['navn'], $b['navn']));
    return [
        'filter' => ['for' => match ($f['gruppe']) { 'Person' => 'person', 'Organisasjon' => 'virksomhet', default => 'alle' }],
        'antall' => ['roller' => count($ut)],
        'roller' => $ut,
        'andre' => $andre,
    ];
}

/* ---------- Datakart ---------- */

/** Endres når kartfila skrives på nytt (inngår i ETag-en for /api/kart). */
function kartversjon(): string
{
    clearstatcache();
    $sti = datamappe() . '/' . KARTFIL . '.json';
    return KARTFIL . ':' . (@filemtime($sti) ?: 0) . ':' . (@filesize($sti) ?: 0) . ';';
}

/**
 * GET /api/kart: sender kartfila uendret (den er allerede JSON, så den verken dekodes eller kodes på nytt).
 * Samme ETag/304 og Cache-Control som de andre rutene.
 */
function rute_kart(string $etag, bool $hode): void
{
    // for= filtreres i klienten, men valideres som på de andre rutene (ugyldig verdi gir 400); sektor= ignoreres
    filtre();
    $tekst = @file_get_contents(datamappe() . '/' . KARTFIL . '.json');
    if ($tekst === false || $tekst === '') {
        throw new ApiFeil('Kartdataene mangler. Kjør verktoy/bygg-data.php.', 503);
    }
    if (trim((string) ($_SERVER['HTTP_IF_NONE_MATCH'] ?? '')) === '*') {
        http_response_code(304);
        header('ETag: ' . $etag);
        header('Cache-Control: public, max-age=300');
        return;
    }
    send_tekst(200, sprak() === null ? $tekst : sprak_kart($tekst), $hode, $etag);
}

/* ---------- målsystemer (ArchiMate i Datakart) ---------- */

/** Referansetypene i tjenesteregisteret som peker på et målsystem: app-id i Altinn 3 og API-scope i Maskinporten. */
const MALSYSTEMTYPER = ['ApplicationId', 'MaskinportenScope'];
/** Statusene som telles i «Status på pakkene» (navnene står i verktoy/statuser.php). */
const STATUSGRUPPER = ['UnderDevelopment' => 'utvikling', 'Deprecated' => 'ut', 'Withdrawn' => 'ut', 'Discontinued' => 'ut'];

/**
 * Målsystemene per tjeneste, hentet fra feltet resourceReferences i tjenesteregisterposten (felt i tjenester-detaljer.json).
 * Den store detaljfila leses bare når svaret ikke er bufret: statisk variabel → APCu → data/.cache/malsystemer-*.ser.
 * Samme utregning som malsystemer() i verktoy/bygg-testutgave.py (testutgaven leser den ferdige fila).
 */
function malsystemer(array $D): array
{
    static $ut = null;
    if ($ut !== null) {
        return $ut;
    }
    $sti = datamappe() . '/' . DETALJFIL . '.json';
    clearstatcache();
    $versjon = md5(INDEKSVERSJON . ':' . generert() . ':' . dataversjon() . ':' . (@filemtime($sti) ?: 0) . ':' . (@filesize($sti) ?: 0));
    $apcu = function_exists('apcu_fetch') && filter_var(ini_get('apc.enabled'), FILTER_VALIDATE_BOOLEAN);
    if ($apcu) {
        $hit = false;
        $v = apcu_fetch('datanavigator-malsystemer:' . $versjon, $hit);
        if ($hit && is_array($v)) {
            return $ut = $v;
        }
    }
    $mappe = DATAMAPPE . '/.cache';
    $cachefil = $mappe . '/malsystemer-' . $versjon . '.ser';
    $uid = function_exists('posix_geteuid') ? posix_geteuid() : getmyuid();
    if (!$apcu && filcache_pa() && is_file($cachefil) && !is_link($cachefil) && @fileowner($cachefil) === $uid) {
        $v = @unserialize((string) @file_get_contents($cachefil), ['allowed_classes' => false]);
        if (is_array($v)) {
            return $ut = $v;
        }
    }
    $tekst = @file_get_contents($sti);
    if ($tekst === false) {
        throw new ApiFeil('Datafilen ' . DETALJFIL . '.json mangler. Kjør verktoy/bygg-data.php.', 503);
    }
    $alle = json_decode($tekst, true, 512, JSON_THROW_ON_ERROR);
    unset($tekst);
    $tj = [];
    $status = [];
    $antall = ['tjenester' => 0, 'app' => 0, 'scope' => 0, 'uten' => 0];
    foreach ($D['tjenester'] as $tid => $_) {
        $tid = (string) $tid;
        $antall['tjenester']++;
        $s = $alle[$tid]['felt']['status'] ?? null;
        if (is_string($s) && isset(STATUSGRUPPER[$s])) {
            $status[$tid] = STATUSGRUPPER[$s];
        }
        $refs = $alle[$tid]['felt']['resourceReferences'] ?? null;
        $liste = [];
        foreach (is_array($refs) ? $refs : [] as $r) {
            $type = is_array($r) ? ($r['referenceType'] ?? null) : null;
            $ref = is_array($r) && is_string($r['reference'] ?? null) ? trim($r['reference']) : '';
            if (in_array($type, MALSYSTEMTYPER, true) && $ref !== '') {
                $liste[] = ['type' => $type, 'referanse' => $ref];
            }
        }
        if ($liste) {
            $tj[$tid] = $liste;
            $typer = array_column($liste, 'type');
            if (in_array('ApplicationId', $typer, true)) {
                $antall['app']++;
            }
            if (in_array('MaskinportenScope', $typer, true)) {
                $antall['scope']++;
            }
        } else {
            $antall['uten']++;
        }
    }
    unset($alle);
    $ut = ['antall' => $antall, 'tjenester' => $tj, 'status' => $status];
    if ($apcu) {
        apcu_store('datanavigator-malsystemer:' . $versjon, $ut, 86400);
    } elseif (filcache_pa() && (is_dir($mappe) || @mkdir($mappe, 0700)) && !is_link($mappe) && @fileowner($mappe) === $uid) {
        foreach (glob($mappe . '/malsystemer-*.ser') ?: [] as $gammel) {
            if ($gammel !== $cachefil) { // en samtidig forespørsel kan ha laget den for denne versjonen
                @unlink($gammel);
            }
        }
        $tmp = $cachefil . '.' . getmypid() . '.tmp';
        if (@file_put_contents($tmp, serialize($ut)) !== false) {
            @chmod($tmp, 0600);
            @rename($tmp, $cachefil);
        }
    }
    return $ut;
}

function rute_malsystemer(array $D): array
{
    filtre(); // for= valideres som på de andre rutene (ugyldig verdi gir 400), men målsystemene filtreres ikke
    $m = malsystemer($D);
    return ['antall' => $m['antall'], 'tjenester' => (object) $m['tjenester'], 'status' => (object) $m['status']]; // {} også når ingen har målsystem
}

/** Endringsloggen (nyeste først). Tom på data bygget før loggen fantes. for= tar bort det som bare gjelder den andre gruppen:
 *  tjenester etter pakkene de er i og availableForType, pakker etter området og roller etter rollegruppen. Eiere, det som er
 *  fjernet, og tjenester uten noe av dette, er med i begge. */
function rute_endringer(array $D): array
{
    $g = filtre()['gruppe'];
    $d = json_decode((string) @file_get_contents(datamappe() . '/endringer.json'), true);
    $logg = is_array($d['logg'] ?? null) ? $d['logg'] : [];
    if (($objekt = param('objekt')) !== '') {
        return endringer_for($D, $logg, $objekt);
    }
    if ($g === null) {
        return endringer_med_lenker($D, array_slice($logg, 0, 1000));
    }
    $pakker = $tjenester = [];
    foreach ($D['omradeliste'] as $o) {
        foreach ($o['pakker'] as $pid) {
            $pakker[$pid][$o['gruppetype']] = true;
            foreach ($D['pakker'][$pid]['tjenester'] as $tid) {
                $tjenester[$tid][$o['gruppetype']] = true;
            }
        }
    }
    return endringer_med_lenker($D, array_slice(array_values(array_filter($logg, static function (array $x) use ($D, $g, $pakker, $tjenester): bool {
        $id = $x['id'] ?? '';
        if ($x['type'] === 'rolle') {
            return !isset($D['roller'][$id]) || rolle_gjelder($D['roller'][$id], $g);
        }
        $i = ($x['type'] === 'pakke' ? $pakker : ($x['type'] === 'tjeneste' ? $tjenester : []))[$id] ?? [];
        $t = $x['type'] === 'tjeneste' ? $D['tjenester'][$id] ?? [] : [];
        return isset($i[$g]) || (empty($t['gjelderFor']) ? $i === [] : tjeneste_gjelder($t, $g));
    })), 0, 1000));
}

/** Alle linjene som gjelder eller nevner ett objekt («type:id»). For et fullmaktsområde: også pakkene i det, for en eier: også tjenestene. */
function endringer_for(array $D, array $logg, string $objekt): array
{
    [$type, $id] = explode(':', $objekt, 2) + [1 => ''];
    if (!in_array($type, ['tjeneste', 'pakke', 'rolle', 'eier', 'omrade'], true) || $id === '') {
        throw new ApiFeil('Ugyldig verdi for «objekt». Bruk for eksempel pakke:lonn.', 400);
    }
    $med = [$objekt => true] + ($type === 'omrade' ? array_fill_keys(array_map(static fn($p) => "pakke:$p", $D['omrader'][$id]['pakker'] ?? []), true) : []);
    return array_values(array_filter(endringer_med_lenker($D, $logg), static function (array $x) use ($type, $id, $med): bool {
        foreach ([[$x['type'], $x['id']], ...$x['ref']] as $r) {
            if (isset($med["$r[0]:$r[1]"])) {
                return true;
            }
        }
        return $type === 'eier' && $x['eierId'] === $id;
    }));
}

/** Navnet på et objekt i dataene (type: pakke, tjeneste, rolle, eier eller omrade), eller null når det ikke finnes. */
function objektnavn(array $D, string $type, string $id): ?string
{
    $x = $D[['pakke' => 'pakker', 'tjeneste' => 'tjenester', 'rolle' => 'roller', 'eier' => 'eiere', 'omrade' => 'omrader'][$type] ?? ''][$id] ?? null;
    return $x['tittel'] ?? $x['navn'] ?? null;
}

/**
 * Det som kan bli lenker i loggen, sjekket mot dataene nå: id (også i ref) er null når objektet ikke finnes lenger,
 * eierId er tjenesteeieren, og ref for en ny tjeneste er pakkene og rollene som gir den.
 */
function endringer_med_lenker(array $D, array $logg): array
{
    $eiere = array_column($D['eiere'], 'id', 'navn');
    if (sprak() !== null) { // loggen har eiernavnene på bokmål
        $eiere = array_column(json_decode((string) @file_get_contents(datamappe() . '/eiere.json'), true) ?: [], 'id', 'navn');
    }
    return array_map(static function (array $x) use ($D, $eiere): array {
        $finnes = static fn(string $type, ?string $id): ?string => $id !== null && objektnavn($D, $type, $id) !== null ? $id : null;
        $x['id'] = $finnes($x['type'], $x['id']);
        $x['eierId'] = $eiere[$x['eier'] ?? ''] ?? null;
        if ($x['kat'] === 'ny') {
            $x['ref'] = [];
            foreach ($D['tilganger'][$x['id'] ?? ''] ?? [] as $n => $_) {
                [$type, $id] = explode(':', (string) $n, 2);
                if (($navn = objektnavn($D, $type, $id)) !== null && ($type !== 'rolle' || !rolle_skjult($D['roller'][$id]))) {
                    $x['ref'][] = [$type, $id, $navn];
                }
            }
        } else {
            // Linjer fra før 0.32.0 sier ikke om objektet kom til eller falt bort. Har linjen bare én ledetekst, gjelder den alle.
            $retning = preg_match_all('/(?:^|\. )(Lagt til:|Gis nå av|Tatt ut:|Gis ikke lenger av|Endrede handlinger for) /u', $x['tekst'], $m) === 1
                ? ['Lagt til:' => '+', 'Gis nå av' => '+', 'Tatt ut:' => '-', 'Gis ikke lenger av' => '-'][$m[1][0]] ?? '' : '';
            $x['ref'] = array_map(static fn(array $r): array => [$r[0], $finnes($r[0], $r[1]), $r[2], $r[3] ?? $retning], $x['ref'] ?? []);
        }
        $kat = endringskategori($x);
        return ['kat' => $kat] + (sprak() === null ? $x : sprak_logg($D, $x));
    }, $logg);
}

/* ---------- utsending ---------- */

function send_json(int $status, mixed $innhold, bool $hode, ?string $etag = null, string $buffer = 'public, max-age=300'): void
{
    $tekst = (string) json_encode($innhold, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    send_tekst($status, $tekst, $hode, $etag, $buffer);
}

/** Sender ferdig JSON-tekst med felles hoder (Cache-Control og ETag bare for 200). */
function send_tekst(int $status, string $tekst, bool $hode, ?string $etag = null, string $buffer = 'public, max-age=300'): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    if ($status === 200) {
        header('Cache-Control: ' . $buffer);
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
    if ($forste === 'oppdater' && rute() === 'oppdater') {
        require_once __DIR__ . '/oppdater.php'; // oppdatering av dataene, kalt av en ekstern tjeneste (se README)
        oppdater_kjor($metode);
        return;
    }
    if ($forste === 'oppfrisk' && rute() === 'oppfrisk') {
        require_once __DIR__ . '/oppfrisk.php'; // besøksdrevet oppdatering: ett trinn i den trinnvise runden (se README)
        oppfrisk_kjor($metode);
        return;
    }
    if ($forste === 'github' && rute() === 'github') {
        require_once __DIR__ . '/github.php'; // webhooken fra GitHub: legger et ønske om utrulling i køen (se INSTALL.md)
        github_kjor($metode);
        return;
    }
    if ($forste === 'utgave' && rute() === 'utgave') {
        require_once __DIR__ . '/utgave.php'; // ny kode fra GitHub til et webhotell (signert)
        utgave_kjor($metode);
        return;
    }
    if ($forste === 'utrulling' && rute() === 'utrulling') {
        require_once __DIR__ . '/utrulling.php'; // status for den automatiske utrullingen (med nøkkel)
        utrulling_kjor($metode);
        return;
    }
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
        if (in_array($navn, ['meta', 'omrader', 'sok', 'kart', 'enkelttilganger', 'tjenester', 'rolleliste', 'malsystemer', 'endringer'], true) && $arg !== null) {
            throw new ApiFeil('Ukjent rute.', 404);
        }
        if ($navn === 'virksomhet') {
            require_once __DIR__ . '/virksomhet.php';
            send_json(200, rute_virksomhet(data(), $arg), $hode, null, 'no-store'); // navn på personer: ikke i noen hurtigbuffer
            return;
        }
        $etag = '"' . md5(generert() . '|' . INDEKSVERSJON . '|' . (@filemtime(__FILE__) ?: 0) . '|'
            . (@filemtime(__DIR__ . '/../verktoy/statuser.php') ?: 0) . '|' . ($_SERVER['REQUEST_URI'] ?? '') . '|' . rute() . '|' . http_build_query($_GET)
            . (sprak() === null ? '' : '|' . sprakversjon()) . ($navn === 'kart' ? '|' . kartversjon() : '')) . '"';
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
            'tjenester' => rute_tjenester($D),
            'rolleliste' => rute_rolleliste($D),
            'malsystemer' => rute_malsystemer($D),
            'endringer' => rute_endringer($D),
            default => throw new ApiFeil('Ukjent rute.', 404),
        };
        // «*» betyr «hvilken som helst versjon»; svar 304 først når vi vet at ressursen finnes.
        if (trim((string) ($_SERVER['HTTP_IF_NONE_MATCH'] ?? '')) === '*') {
            http_response_code(304);
            header('ETag: ' . $etag);
            header('Cache-Control: public, max-age=300');
            return;
        }
        send_json(200, sprak() === null ? $svar : sprak_svar($svar), $hode, $etag);
    } catch (ApiFeil $e) {
        send_json($e->getCode(), ['feil' => tr_tekst($e->getMessage()), 'status' => $e->getCode()], $hode);
    } catch (Throwable $e) {
        error_log('tilganger.no-API: ' . $e);
        send_json(500, ['feil' => 'Intern feil.', 'status' => 500], $hode);
    }
}

define('DATANAVIGATOR_API', true);
require __DIR__ . '/roller.php';

if (!defined('DATANAVIGATOR_SIDE')) { // side.php bruker bare funksjonene
    kjor();
}
