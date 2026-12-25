<?php
/**
 * Navigatøren – plasseringene i Datakart-visningen (data/kart.json). Brukes av bygg-data.php.
 * Ren PHP (ingen utvidelser utover mbstring), deterministisk.
 *
 * Dette er en port av den tidligere Python-utgaven (kartlayout.py, nå fjernet), som igjen var en port av forslag 6 («fortløpende nettverkskart»,
 * N6-Fortlopende.py, med numpy). Tallene blir de samme, bit for bit: summer tas i samme rekkefølge,
 * round(x, 1) på numpy-tall etterlignes med round(x * 10) / 10, og prikkproduktet i rdp() med fma, slik
 * numpy/OpenBLAS regnet det. Kraftsimuleringene hopper bare over ledd som er nøyaktig 0.
 * I tillegg etterlignes det Python gjorde av seg selv (se py-kompat.php): bankers avrunding, math.dist,
 * math.fma og rekkefølgen i settet av kanter når omrissene av temafeltene settes sammen.
 *
 * Hva som regnes ut:
 *   - pakke–tjeneste-koblingene: reglene i tilganger.json og tjenestene pakkene lister i pakker.json (se pakkekoblinger());
 *   - tema for hver tjeneste: fullmaktsområdet med flest av tjenestens pakker (særskilte områder teller bare
 *     når tjenesten ikke har andre pakker), ellers en enkel ordmatch mot områdenavn og pakkenavn (vår
 *     inndeling), ellers «Uten tema»;
 *   - et jevnt sekskantgitter der hvert tema får et sammenhengende felt med plass til sine tjenester
 *     (kapasitetsbalansert power-diagram), og fast plass for hver tjeneste i feltet;
 *   - omrisset av temafeltene (SVG-sti), etikettpunkt og tone (naboer får ulik tone);
 *   - plassering av tjenesteeiere, tilgangspakker og roller (kraftutlegging rundt tjenestene deres).
 * Utlegget regnes med tjenestene og rollene i dataene (bygg-data.php har allerede tatt ut de utfasede).
 */
declare(strict_types=1);

namespace Navigatoren\Bygg;

require_once __DIR__ . '/py-kompat.php';

const KW = 1380.0;
const KH = 1000.0;
const X0 = 14.0;
const Y0 = 14.0;
const X1 = KW - 14;
const Y1 = KH - 14;
const GR = ['Allment', 'Bransje', 'Innbygger', 'Særskilt', 'Vergemål'];
const TINTER = 5; // antall toner for temafeltene (fargene settes i assets/kart.css per fargetema)

const STOPPORD = 'og tilgang tilganger tjenester tjeneste virksomhet virksomheten andre annen utvidet generelle generell for med til ved fra eller '
    . 'bruke behandle skjema søknader søknad motta privatperson privatpersoner næring næringer informasjon virksomhetens rapportering '
    . 'offentlige godkjenning personell leder ordningen oppgi kategori lignende produsere overføre innhold ordinær støtte kommunale '
    . 'elektronisk kommunikasjon institusjon tilskudd politikk personopplysninger dialoger hendelser scopes maskinporten administrere '
    . 'administrator forhold innspilte';

const ACT_NB = ['orgnrSearchAction' => 'Søk på organisasjonsnummer', 'fnrSearchAction' => 'Søk på fødselsnummer', 'customKopier' => 'Kopier',
    'patchDialogTask' => 'Oppdater dialogoppgave', 'sftp' => 'SFTP-overføring', 'fiksArkiv' => 'Fiks arkiv', 'SfagApiServiceTask' => 'SFAG API-oppgave',
    'hentEnhetsregisteret' => 'Hent fra Enhetsregisteret', 'probate-read-write' => 'Skifte: les og skriv', 'setStyremedlemmer' => 'Sett styremedlemmer',
    'analyzeImages' => 'Analyser bilder', 'saveandnextpageaction' => 'Lagre og gå videre', 'submitdeclaration' => 'Send inn erklæring',
    'personLookup' => 'Slå opp person', 'fetchEiendom' => 'Hent eiendom', 'fetchHytte' => 'Hent hytte', 'fetchProperty' => 'Hent eiendom',
    'correspondence-ansvarshavende' => 'Korrespondanse til ansvarshavende', 'correspondence-organisasjon' => 'Korrespondanse til organisasjon',
    'brreg' => 'Brønnøysundregistrene', 'parallel_signing' => 'Parallell signering', 'RemoveAdminAction' => 'Fjern administrator',
    'RemoveSokerAction' => 'Fjern søker', 'ShowAdminPersonLookupAction' => 'Vis personoppslag for administrator',
    'chooseFormAndNavigate' => 'Velg skjema og gå videre', 'updateAllApplications' => 'Oppdater alle søknader',
    'HentApotekerKontaktinformasjon' => 'Hent apotekers kontaktinformasjon', 'searchEktefelleSamboer' => 'Søk ektefelle eller samboer',
    'lookup-parties' => 'Slå opp parter', 'expenseVerification' => 'Utgiftskontroll', 'externalApproval' => 'Ekstern godkjenning',
    'apiBobel' => 'API (bobel)', 'apiBobes' => 'API (bobes)', 'removePanel' => 'Fjern panel', 'searchParty' => 'Søk part', 'searchUser' => 'Søk bruker',
    'signAndSend' => 'Signer og send', 'signing' => 'Signering', 'gettaxinfo' => 'Hent skatteopplysninger', 'send-message' => 'Send melding',
    'searchSoekerEktefellePartnerBarn' => 'Søk søker, ektefelle, partner og barn', 'fill' => 'Fyll ut', 'newfill' => 'Fyll ut på nytt',
    'lookupPersonForDelegatedAuthority1' => 'Slå opp person med delegert myndighet 1', 'lookupPersonForDelegatedAuthority2' => 'Slå opp person med delegert myndighet 2',
    'lookupPersonForElectionOfficer1' => 'Slå opp person for valgfunksjonær 1', 'lookupPersonForElectionOfficer2' => 'Slå opp person for valgfunksjonær 2',
    'manage-datasets' => 'Administrer datasett', 'manage-services' => 'Administrer tjenester', 'register-building-blocks' => 'Registrer byggeklosser',
    'use-services' => 'Bruk tjenester', 'view-usage' => 'Se bruk', 'resetAarligBudsjettAction' => 'Nullstill årlig budsjett',
    'resetAarligUtbetalingAction' => 'Nullstill årlig utbetaling', 'resetAnsvarligDepartementAction' => 'Nullstill ansvarlig departement',
    'resetGarantibeloepAction' => 'Nullstill garantibeløp', 'resetTotaltBudsjettAction' => 'Nullstill totalt budsjett', 'resetVarighetAction' => 'Nullstill varighet',
    'hent utestående arbeidsprogram/vilkår' => 'Hent utestående arbeidsprogram eller vilkår', 'se_saker_begrenset' => 'Se saker (begrenset)', 'se_saker_full' => 'Se saker (full)',
    'soke_transportutbetalinger' => 'Søke transportutbetalinger', 'beregnBetalingsevneEgenandel' => 'Beregn betalingsevne for egenandel'];
const WORD_NB = ['fetch' => 'hent', 'get' => 'hent', 'search' => 'søk', 'lookup' => 'slå opp', 'delete' => 'slett', 'remove' => 'fjern', 'update' => 'oppdater', 'read' => 'les',
    'write' => 'skriv', 'sign' => 'signer', 'send' => 'send', 'submit' => 'send inn', 'view' => 'se', 'show' => 'vis', 'manage' => 'administrer', 'reset' => 'nullstill',
    'choose' => 'velg', 'and' => 'og', 'for' => 'for', 'action' => '', 'task' => 'oppgave', 'all' => 'alle', 'message' => 'melding', 'person' => 'person', 'party' => 'part',
    'user' => 'bruker', 'approval' => 'godkjenning', 'aarlig' => 'årlig', 'soke' => 'søke', 'soeker' => 'søker'];
const ORD = ['read', 'write', 'sign', 'subscribe', 'instantiate', 'confirm', 'delete', 'access', 'scopeaccess'];
const TY = ['MaskinportenSchema' => 'Maskinporten-skjema', 'GenericAccessResource' => 'Generisk tilgangsressurs', 'CorrespondenceService' => 'Korrespondanse',
    'BrokerService' => 'Formidlingstjeneste', 'Systemresource' => 'Systemressurs', 'AltinnApp' => 'Altinn-app', 'Consent' => 'Samtykke'];
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Tall i [0, 1] fra md5 av teksten (deterministisk «tilfeldighet»). */
function h01(string $s, string $k = ''): float
{
    return hexdec(substr(md5($k . $s), 0, 8)) / 4294967295.0;
}

/** Vanlig summering fra venstre (slik sum() gjør for numpy-tall). */
function plain_sum(array $v): float
{
    $t = 0.0;
    foreach ($v as $x) {
        $t += $x;
    }
    return $t;
}

/** sum() slik CPython 3.12+ gjør det for float (Neumaier-kompensasjon). */
function py_sum(array $v): float
{
    $f = 0.0;
    $c = 0.0;
    foreach ($v as $x) {
        $t = $f + $x;
        if (abs($f) >= abs($x)) {
            $c += ($f - $t) + $x;
        } else {
            $c += ($x - $t) + $f;
        }
        $f = $t;
    }
    if ($c != 0.0 && is_finite($c)) {
        $f += $c;
    }
    return $f;
}

/** round(x, 1) slik numpy gjør det for float64 (x*10, rint, /10). */
function r1(float $x): float
{
    return pyround_f($x * 10.0) / 10.0;
}

function pmin(float|int $a, float|int $b): float|int
{
    return $b < $a ? $b : $a;
}

function pmax(float|int $a, float|int $b): float|int
{
    return $b > $a ? $b : $a;
}

/* ---------------- kompakt koding (dekodes i assets/kart.js) ---------------- */

/** Varint i base64-alfabet: 5 bit per tegn + fortsettelsesbit. */
function enc(array $vals): string
{
    $out = '';
    foreach ($vals as $v) {
        $v = (int) $v;
        if ($v < 0) {
            throw new \RuntimeException('enc: negativt tall');
        }
        while (true) {
            $g = $v & 31;
            $v >>= 5;
            $out .= B64[$g + ($v ? 32 : 0)];
            if (!$v) {
                break;
            }
        }
    }
    return $out;
}

/** Sortert indeksliste: 'd' + deltaer, eller 'r' + (gap, løpelengde)-par; det korteste vinner. */
function enc_set(array $idx): string
{
    sort($idx, SORT_NUMERIC);
    $d = [];
    $prev = -1;
    foreach ($idx as $i) {
        $d[] = $i - $prev - 1;
        $prev = $i;
    }
    $a = 'd' . enc($d);
    $rl = [];
    $prev = -1;
    $k = 0;
    $n = count($idx);
    while ($k < $n) {
        $j = $k;
        while ($j + 1 < $n && $idx[$j + 1] === $idx[$j] + 1) {
            $j++;
        }
        $rl[] = $idx[$k] - $prev - 1;
        $rl[] = $j - $k + 1;
        $prev = $idx[$j];
        $k = $j + 1;
    }
    $b = 'r' . enc($rl);
    return strlen($a) <= strlen($b) ? $a : $b;
}

/** Frontkoding av sortert liste: første tegn (B64) = antall tegn felles med forrige linje. */
function fcode(array $liste): string
{
    $out = [];
    $prev = [];
    foreach ($liste as $u) {
        if (str_contains($u, "\n")) {
            throw new \RuntimeException('fcode: linjeskift i verdi');
        }
        $tegn = mb_str_split($u, 1, 'UTF-8');
        $k = 0;
        $m = min(count($tegn), count($prev), 63);
        while ($k < $m && $tegn[$k] === $prev[$k]) {
            $k++;
        }
        $out[] = B64[$k] . implode('', array_slice($tegn, $k));
        $prev = $tegn;
    }
    return implode("\n", $out);
}

function wrap(string $txt, int $n): array
{
    $lines = [''];
    foreach (py_split($txt) as $w) {
        $siste = count($lines) - 1;
        if ($lines[$siste] !== '' && mb_strlen($lines[$siste], 'UTF-8') + 1 + mb_strlen($w, 'UTF-8') > $n) {
            $lines[] = $w;
        } else {
            $lines[$siste] = py_strip($lines[$siste] . ' ' . $w);
        }
    }
    return $lines;
}

/* ---------------- geometri for omrissene ---------------- */

function chaikin(array $pts, int $n = 2): array
{
    for ($r = 0; $r < $n; $r++) {
        $q = [];
        $m = count($pts);
        for ($i = 0; $i < $m; $i++) {
            $a = $pts[$i];
            $b = $pts[($i + 1) % $m];
            $q[] = [$a[0] * .75 + $b[0] * .25, $a[1] * .75 + $b[1] * .25];
            $q[] = [$a[0] * .25 + $b[0] * .75, $a[1] * .25 + $b[1] * .75];
        }
        $pts = $q;
    }
    return $pts;
}

function rdp(array $pts, float $eps): array
{
    $n = count($pts);
    if ($n < 3) {
        return $pts;
    }
    [$a0, $a1] = $pts[0];
    $ab0 = $pts[$n - 1][0] - $a0;
    $ab1 = $pts[$n - 1][1] - $a1;
    $L2 = $ab0 * $ab0 + $ab1 * $ab1;
    $best = -1.0;
    $bi = 0;
    for ($i = 1; $i < $n - 1; $i++) {
        $p = $pts[$i];
        if ($L2 == 0) {
            $dd = dist($p[0], $p[1], $pts[0][0], $pts[0][1]);
        } else {
            $tt = pmax(0, pmin(1, fma($p[1] - $a1, $ab1, ($p[0] - $a0) * $ab0) / $L2));
            $dd = dist($p[0], $p[1], $a0 + $tt * $ab0, $a1 + $tt * $ab1);
        }
        if ($dd > $best) {
            $best = $dd;
            $bi = $i;
        }
    }
    if ($best > $eps) {
        $v = rdp(array_slice($pts, 0, $bi + 1), $eps);
        array_pop($v);
        return array_merge($v, rdp(array_slice($pts, $bi), $eps));
    }
    return [$pts[0], $pts[$n - 1]];
}

function clampb(float $x, float $y): array
{
    return [pmin(pmax($x, X0 - 4), X1 + 4), pmin(pmax($y, Y0 - 4), Y1 + 4)];
}

/* ---------------- frastøting (kraftutlegging av noder) ---------------- */

/**
 * Noder i P (liste av [x, y]) med radius R skyves fra hverandre (og fra faste noder), med fjær mot P0.
 * Samme regnestykke og summeringsrekkefølge som numpy-versjonen; par uten overlapp (ledd = 0) hoppes over.
 */
function frastot(array $P, array $R, array $P0, int $iterasjoner, int|float $gap, float $styrke, array $klem,
                 ?array $fast = null, int|float $fast_gap = 0.0, float $fast_styrke = 0.0): array
{
    $n = count($P);
    $rmax = $R ? max($R) : 0.0;
    $FPx = $FPy = $FR = $fb = [];
    $fcelle = 1.0;
    if ($fast !== null) {
        foreach ($fast[0] as $q) {
            $FPx[] = $q[0];
            $FPy[] = $q[1];
        }
        $FR = $fast[1];
        $frmax = max($FR);
        $fcelle = $rmax + $frmax + $fast_gap + 1.0;
        foreach ($FPx as $j => $x) {
            $fb[(int) floor($x / $fcelle) . ',' . (int) floor($FPy[$j] / $fcelle)][] = $j;
        }
    }
    $celle = 2 * $rmax + $gap + 1.0;
    for ($it = 0; $it < $iterasjoner; $it++) {
        $Px = [];
        $Py = [];
        foreach ($P as $p) {
            $Px[] = $p[0];
            $Py[] = $p[1];
        }
        $b = [];
        for ($j = 0; $j < $n; $j++) {
            $b[(int) floor($Px[$j] / $celle) . ',' . (int) floor($Py[$j] / $celle)][] = $j;
        }
        $Fx = array_fill(0, $n, 0.0);
        $Fy = array_fill(0, $n, 0.0);
        for ($i = 0; $i < $n; $i++) {
            $xi = $Px[$i];
            $yi = $Py[$i];
            $ri = $R[$i];
            $cx = (int) floor($xi / $celle);
            $cy = (int) floor($yi / $celle);
            $kand = [];
            for ($gx = $cx - 1; $gx <= $cx + 1; $gx++) {
                for ($gy = $cy - 1; $gy <= $cy + 1; $gy++) {
                    if (isset($b["$gx,$gy"])) {
                        array_push($kand, ...$b["$gx,$gy"]);
                    }
                }
            }
            sort($kand);
            $sx = $sy = 0.0;
            foreach ($kand as $j) {
                if ($j === $i) {
                    continue;
                }
                $dx = $Px[$j] - $xi;
                $dy = $Py[$j] - $yi;
                $dist = sqrt($dx * $dx + $dy * $dy) + 1e-6;
                $ov = (($ri + $R[$j]) + $gap) - $dist;
                if ($ov > 0) {
                    $sx += $ov * $styrke * $dx / $dist;
                    $sy += $ov * $styrke * $dy / $dist;
                }
            }
            $fx = -$sx;
            $fy = -$sy;
            if ($fast !== null) {
                $cx = (int) floor($xi / $fcelle);
                $cy = (int) floor($yi / $fcelle);
                $kand = [];
                for ($gx = $cx - 1; $gx <= $cx + 1; $gx++) {
                    for ($gy = $cy - 1; $gy <= $cy + 1; $gy++) {
                        if (isset($fb["$gx,$gy"])) {
                            array_push($kand, ...$fb["$gx,$gy"]);
                        }
                    }
                }
                sort($kand);
                $sx = $sy = 0.0;
                foreach ($kand as $j) {
                    $dx = $FPx[$j] - $xi;
                    $dy = $FPy[$j] - $yi;
                    $dist = sqrt($dx * $dx + $dy * $dy) + 1e-6;
                    $ov = (($ri + $FR[$j]) + $fast_gap) - $dist;
                    if ($ov > 0) {
                        $sx += $ov * $fast_styrke * $dx / $dist;
                        $sy += $ov * $fast_styrke * $dy / $dist;
                    }
                }
                $fx -= $sx;
                $fy -= $sy;
            }
            $Fx[$i] = $fx + ($P0[$i][0] - $xi) * 0.01;
            $Fy[$i] = $fy + ($P0[$i][1] - $yi) * 0.01;
        }
        for ($i = 0; $i < $n; $i++) {
            $x = $Px[$i] + $Fx[$i];
            $y = $Py[$i] + $Fy[$i];
            [$lo, $hi] = $klem[$i];
            $P[$i] = [pmin(pmax($x, X0 + $R[$i]), X1 - $R[$i]), pmin(pmax($y, $lo), $hi)];
        }
    }
    return $P;
}

/** Teller forekomster i første rekkefølge (collections.Counter). */
function tell(array $v): array
{
    $c = [];
    foreach ($v as $x) {
        $c[$x] = ($c[$x] ?? 0) + 1;
    }
    return $c;
}

function toks(?string $s): array
{
    preg_match_all('/[a-zæøå]+/u', py_lower($s ?? ''), $m);
    return $m[0];
}

/** Streng som identifiserer et punkt (to flyttall) eksakt. */
function pkt(array $p): string
{
    return pack('dd', $p[0], $p[1]);
}

/* ---------------- hovedberegning ---------------- */

/**
 * Pakke–tjeneste-koblingene kartet regnes fra: reglene i tilganger.json, pluss tjenestene som pakke-API-et lister i en pakke
 * (pakker.json) uten at pakken har noen regel for dem. De siste får koblingen «pakke:<id>» uten handlinger, så de teller med
 * overalt i kartet: i temaet (fullmaktsområdet med flest av tjenestens pakker), i pakkens tjenester, i plassene og som linje
 * i nettverkskartet. Tjenestesidene og pakkesidene regner dem med på samme måte («Uten regel»).
 * Bare tjenester som er i dataene, tas med. Rekkefølgen er pakkenes rekkefølge i pakker.json, deretter tjenestenes.
 */
function pakkekoblinger(array $ti, array $pa, array $tj): array
{
    foreach ($pa as $p) {
        $kobling = 'pakke:' . $p['id'];
        foreach (sann($p['tjenester'] ?? null) ? $p['tjenester'] : [] as $t) {
            $t = (string) $t;
            if (array_key_exists($t, $tj) && !array_key_exists($kobling, is_array($ti[$t] ?? null) ? $ti[$t] : [])) {
                $ti[$t][$kobling] = [];
            }
        }
    }
    return $ti;
}

/**
 * d: ordbok med omrader, pakker, tjenester, tilganger, eiere, meta, roller, tjenester-detaljer
 * (samme form som data/*.json). Returnerer alt som trengs for å lage kartdataene.
 */
function beregn(array $d): array
{
    $om = $d['omrader'];
    $pa = $d['pakker'];
    $tj = is_array($d['tjenester']) ? $d['tjenester'] : [];
    $ti = pakkekoblinger(is_array($d['tilganger']) ? $d['tilganger'] : [], $pa, $tj);
    $d['tilganger'] = $ti; // lag_data() leser koblingene herfra (bare kopien kartet regnes fra; tilganger.json er urørt)
    $ei = $d['eiere'];
    $me = $d['meta'];
    $ro = $d['roller'];
    $det = is_array($d['tjenester-detaljer']) ? $d['tjenester-detaljer'] : [];
    $P = [];
    foreach ($pa as $p) {
        $P[$p['id']] = $p;
    }
    $O = [];
    foreach ($om as $o) {
        $O[$o['id']] = $o;
    }
    $HN = is_array($me['handlinger']) ? $me['handlinger'] : [];
    $tjids = array_map('strval', array_keys($tj));

    $pks = static function (string $t) use ($ti): array {
        $ut = [];
        foreach ($ti[$t] ?? [] as $s => $_) {
            $s = (string) $s;
            if (str_starts_with($s, 'pakke:')) {
                $ut[] = substr($s, 6);
            }
        }
        return $ut;
    };
    $npk = [];
    foreach ($tjids as $t) {
        foreach ($pks($t) as $p) {
            $npk[$p] = ($npk[$p] ?? 0) + 1;
        }
    }

    // ---- tema ----
    $SAER = [];
    foreach ($om as $o) {
        if ($o['gruppe'] === 'Særskilt') {
            $SAER[$o['id']] = true;
        }
    }
    $main_theme = static function (string $t) use ($pks, $P, $SAER, $npk): ?string {
        $ps = $pks($t);
        if (!$ps) {
            return null;
        }
        $use = array_values(array_filter($ps, static fn($p) => !isset($SAER[$P[$p]['omrade']])));
        if (!$use) {
            $use = $ps;
        }
        $c = tell(array_map(static fn($p) => $P[$p]['omrade'], $use));
        $best = max($c);
        $cand = [];
        foreach ($c as $o => $n) {
            if ($n === $best) {
                $cand[] = (string) $o;
            }
        }
        $cand = sortert($cand);
        $cand = sorter_etter($cand, static function ($o) use ($use, $P, $npk) {
            $m = PHP_INT_MAX;
            foreach ($use as $p) {
                if ($P[$p]['omrade'] === $o) {
                    $m = min($m, $npk[$p]);
                }
            }
            return $m;
        });
        return $cand[0];
    };

    $stopp = array_fill_keys(explode(' ', STOPPORD), true);
    $TK = [];
    foreach ($om as $o) {
        if ($o['gruppe'] === 'Særskilt' || $o['gruppe'] === 'Vergemål') {
            continue;
        }
        $ws = [];
        foreach (toks($o['navn']) as $w) {
            if (mb_strlen($w, 'UTF-8') >= 4 && !isset($stopp[$w])) {
                $ws[$w] = true;
            }
        }
        foreach (sann($o['pakker'] ?? null) ? $o['pakker'] : [] as $pid) {
            if (isset($P[$pid])) {
                foreach (toks($P[$pid]['navn']) as $w) {
                    if (mb_strlen($w, 'UTF-8') >= 5 && !isset($stopp[$w])) {
                        $ws[$w] = true;
                    }
                }
            }
        }
        $TK[$o['id']] = sortert(array_keys($ws));
    }

    $text_theme = static function (string $t) use ($tj, $det, $TK): ?string {
        $v = $tj[$t];
        $f = $det[$t]['felt'] ?? [];
        $kw = [];
        $kws = is_array($f) ? ($f['keywords'] ?? null) : null;
        foreach (sann($kws) ? $kws : [] as $k) {
            if (er_dikt($k)) {
                $kw[] = $k['word'];
            }
        }
        $words = toks(((string) eller($v['tittel'], '')) . ' ' . ((string) eller($v['beskrivelse'], '')) . ' ' . implode(' ', $kw));
        $sc = [];
        foreach ($TK as $o => $ws) {
            foreach ($ws as $w) {
                $st = mb_substr($w, 0, max(5, mb_strlen($w, 'UTF-8') - 2), 'UTF-8');
                foreach ($words as $x) {
                    if (str_starts_with($x, $st)) {
                        $sc[$o] = ($sc[$o] ?? 0) + 1;
                        break;
                    }
                }
            }
        }
        if (!$sc) {
            return null;
        }
        $best = max($sc);
        $c = [];
        foreach ($sc as $o => $n) {
            if ($n === $best) {
                $c[] = (string) $o;
            }
        }
        return sortert($c)[0];
    };

    $THEME = [];
    $KILDE = []; // 0 pakke, 1 tekst (vår inndeling), 2 uten tema
    foreach ($tjids as $t) {
        $m = $main_theme($t);
        if ($m !== null && $m !== '') {
            $THEME[$t] = $m;
            $KILDE[$t] = 0;
            continue;
        }
        $m = $text_theme($t);
        if ($m !== null && $m !== '') {
            $THEME[$t] = $m;
            $KILDE[$t] = 1;
            continue;
        }
        $THEME[$t] = 'uten';
        $KILDE[$t] = 2;
    }

    $A3 = sorter_etter($tjids, static fn($t) => h01($t));
    $cnt = [];
    foreach ($A3 as $t) {
        $cnt[$THEME[$t]] = ($cnt[$THEME[$t]] ?? 0) + 1;
    }
    $TH = sorter_etter(array_map('strval', array_keys($cnt)), static fn($o) => -$cnt[$o]);
    $K = count($TH);
    $TI = array_flip($TH);

    $sim = array_fill(0, $K, array_fill(0, $K, 0.0));
    foreach ($A3 as $t) {
        $a = $TI[$THEME[$t]];
        $bs = [];
        foreach ($pks($t) as $p) {
            $bs[$P[$p]['omrade']] = true;
        }
        foreach ($bs as $b => $_) {
            if (isset($TI[$b]) && $TI[$b] !== $a) {
                $sim[$a][$TI[$b]] += 1;
                $sim[$TI[$b]][$a] += 1;
            }
        }
    }
    foreach ($ei as $e) {
        $v = [];
        foreach ($e['tjenester'] as $t) {
            $v[$TI[$THEME[$t]]] = ($v[$TI[$THEME[$t]]] ?? 0) + 1;
        }
        foreach ($v as $i => $vi) {
            foreach ($v as $j => $vj) {
                if ($i < $j) {
                    $s_ = min($vi, $vj) * 0.5;
                    $sim[$i][$j] += $s_;
                    $sim[$j][$i] += $s_;
                }
            }
        }
    }
    $nv = array_map(static fn($o) => (float) $cnt[$o], $TH);
    $simn = [];
    for ($i = 0; $i < $K; $i++) {
        for ($j = 0; $j < $K; $j++) {
            $simn[$i][$j] = $sim[$i][$j] / sqrt($nv[$i] * $nv[$j]);
        }
    }

    // ---- sekskantgitter ----
    $NC_T = (int) (count($A3) * 1.075);
    $s = sqrt((X1 - X0) * (Y1 - Y0) / ($NC_T * sqrt(3) / 2));
    $cells = [];
    $rader = [];
    for ($forsok = 0; $forsok < 40; $forsok++) {
        $cells = [];
        $rader = [];
        $dy = $s * sqrt(3) / 2;
        $r = 0;
        $y = Y0 + $dy / 2;
        while ($y <= Y1 - $dy / 2 + 1e-6) {
            $x = X0 + $s / 2 + ($r % 2 ? $s / 2 : 0);
            $rader[] = count($cells);
            while ($x <= X1 - $s / 2 + 1e-6) {
                $cells[] = [$x, $y];
                $x += $s;
            }
            $y += $dy;
            $r++;
        }
        if (count($cells) >= $NC_T) {
            break;
        }
        $s *= 0.995;
    }
    $C = $cells;
    $NC = count($C);
    $Cx = array_column($C, 0);
    $Cy = array_column($C, 1);
    $tot = plain_sum($nv);
    $cap = array_map(static fn($v) => $v / $tot * $NC, $nv);

    // ---- frø: kraftsimulering der like temaer trekkes sammen ----
    $rad = array_map(static fn($c) => sqrt($c * $s * $s * 0.866 / M_PI), $cap);
    $Sx = array_fill(0, $K, 0.0);
    $Sy = array_fill(0, $K, 0.0);
    $order = [0];
    $left = $K > 1 ? range(1, $K - 1) : []; // et sett av små heltall itereres stigende i CPython
    while ($left) {
        $sist = $order[count($order) - 1];
        $bj = null;
        $bv = 0.0;
        foreach ($left as $j) {
            $v = $simn[$sist][$j] + 1e-6 * -$j;
            if ($bj === null || $v > $bv) {
                $bj = $j;
                $bv = $v;
            }
        }
        $order[] = $bj;
        $left = array_values(array_diff($left, [$bj]));
    }
    foreach ($order as $k => $i) {
        $a = 2 * M_PI * $k / $K;
        $Sx[$i] = KW / 2 + 420 * cos($a);
        $Sy[$i] = KH / 2 + 330 * sin($a);
    }
    $klo = $khi = $kloy = $khiy = [];
    foreach ($rad as $r_) {
        $m = pmin($r_, 300);
        $klo[] = X0 + $m * 0.6;
        $khi[] = X1 - $m * 0.6;
        $kloy[] = Y0 + $m * 0.6;
        $khiy[] = Y1 - $m * 0.6;
    }
    for ($it = 0; $it < 900; $it++) {
        $Fx = array_fill(0, $K, 0.0);
        $Fy = array_fill(0, $K, 0.0);
        for ($i = 0; $i < $K; $i++) {
            $ax = $ay = 0.0;
            $ox = $oy = 0.0;
            $si = $simn[$i];
            for ($j = 0; $j < $K; $j++) {
                $dx = $Sx[$j] - $Sx[$i];
                $dy_ = $Sy[$j] - $Sy[$i];
                $dist = sqrt($dx * $dx + $dy_ * $dy_) + 1e-6;
                $rr = ($rad[$i] + $rad[$j]) * 0.92;
                $g = $dist - $rr;
                $att = $si[$j] * ($g > 0 ? $g : 0.0) * 0.02;
                $ax += $att * $dx / $dist;
                $ay += $att * $dy_ / $dist;
                if ($j !== $i) {
                    $ov = $rr - $dist;
                    if ($ov > 0) {
                        $ox += $ov * 0.25 * $dx / $dist;
                        $oy += $ov * 0.25 * $dy_ / $dist;
                    }
                }
            }
            $Fx[$i] = ($ax - $ox) + (KW / 2 - $Sx[$i]) * 0.002;
            $Fy[$i] = ($ay - $oy) + (KH / 2 - $Sy[$i]) * 0.002;
        }
        for ($i = 0; $i < $K; $i++) {
            $Sx[$i] = pmin(pmax($Sx[$i] + $Fx[$i], $klo[$i]), $khi[$i]);
            $Sy[$i] = pmin(pmax($Sy[$i] + $Fy[$i], $kloy[$i]), $khiy[$i]);
        }
    }

    // ---- power-diagram med vekter til hvert tema får sin kapasitet; Lloyd-steg gir kompakte felt ----
    $Wt = array_fill(0, $K, 0.0);
    $wfakt = 0.6 * $s * $s;
    $capr = array_map(static fn($c) => sqrt(pmax($c, 1)), $cap);
    $asg = [];
    for ($it = 0; $it < 1400; $it++) {
        // min(zip(v, RK))[1]: lavest verdi, ved likhet lavest tema-indeks
        $asg = [];
        for ($i = 0; $i < $NC; $i++) {
            $cx = $Cx[$i];
            $cy = $Cy[$i];
            $bk = 0;
            $bv = 0.0;
            for ($k = 0; $k < $K; $k++) {
                $ex = $cx - $Sx[$k];
                $ey = $cy - $Sy[$k];
                $v = $ex * $ex + $ey * $ey - $Wt[$k];
                if ($k === 0 || $v < $bv) {
                    $bv = $v;
                    $bk = $k;
                }
            }
            $asg[] = $bk;
        }
        $got = array_fill(0, $K, 0);
        foreach ($asg as $a) {
            $got[$a]++;
        }
        for ($k = 0; $k < $K; $k++) {
            $Wt[$k] += $wfakt * ($cap[$k] - $got[$k]) / $capr[$k];
        }
        if ($it % 10 === 5 && $it < 1100) {
            $sumx = array_fill(0, $K, 0.0);
            $sumy = array_fill(0, $K, 0.0);
            $first = array_fill(0, $K, true);
            foreach ($asg as $i => $a) {
                if ($first[$a]) {
                    $sumx[$a] = $Cx[$i];
                    $sumy[$a] = $Cy[$i];
                    $first[$a] = false;
                } else {
                    $sumx[$a] += $Cx[$i];
                    $sumy[$a] += $Cy[$i];
                }
            }
            for ($k = 0; $k < $K; $k++) {
                if ($got[$k]) {
                    $Sx[$k] = $Sx[$k] * 0.6 + ($sumx[$k] / $got[$k]) * 0.4;
                    $Sy[$k] = $Sy[$k] * 0.6 + ($sumy[$k] / $got[$k]) * 0.4;
                }
            }
        }
    }
    $need = array_map(static fn($o) => $cnt[$o], $TH);

    // naboer i gitteret
    $lim = $s * 1.1;
    $radlengde = 0;
    $rs = array_merge($rader, [$NC]);
    for ($i = 0; $i + 1 < count($rs); $i++) {
        $radlengde = max($radlengde, $rs[$i + 1] - $rs[$i]);
    }
    $vindu = 2 * $radlengde + 2;
    $NB = [];
    for ($i = 0; $i < $NC; $i++) {
        $nb_ = [];
        $slutt = min($NC, $i + $vindu + 1);
        for ($j = max(0, $i - $vindu); $j < $slutt; $j++) {
            $dx = $Cx[$i] - $Cx[$j];
            $dy_ = $Cy[$i] - $Cy[$j];
            $dd = sqrt($dx * $dx + $dy_ * $dy_);
            if ($dd > 0 && $dd < $lim) {
                $nb_[] = $j;
            }
        }
        $NB[] = $nb_;
    }

    // rett opp underskudd: ta nabocelle fra et tema med overskudd
    for ($runde = 0; $runde < 5000; $runde++) {
        $got = array_fill(0, $K, 0);
        foreach ($asg as $a) {
            $got[$a]++;
        }
        $k = null;
        for ($kk = 0; $kk < $K; $kk++) {
            if ($got[$kk] < $need[$kk]) {
                $k = $kk;
                break;
            }
        }
        if ($k === null) {
            break;
        }
        $best = null;
        for ($i = 0; $i < $NC; $i++) {
            if ($asg[$i] !== $k) {
                continue;
            }
            foreach ($NB[$i] as $j) {
                $o = $asg[$j];
                if ($o !== $k && $got[$o] > $need[$o]) {
                    $dx = $Cx[$j] - $Sx[$k];
                    $dy_ = $Cy[$j] - $Sy[$k];
                    $dj = $dx * $dx + $dy_ * $dy_;
                    if ($best === null || $dj < $best[0]) {
                        $best = [$dj, $j];
                    }
                }
            }
        }
        if ($best === null) {
            $bj = null;
            $bv = 0.0;
            for ($j = 0; $j < $NC; $j++) {
                if ($asg[$j] !== $k && $got[$asg[$j]] > $need[$asg[$j]]) {
                    $v = ($Cx[$j] - $Sx[$k]) * ($Cx[$j] - $Sx[$k]) + ($Cy[$j] - $Sy[$k]) * ($Cy[$j] - $Sy[$k]);
                    if ($bj === null || $v < $bv) {
                        $bj = $j;
                        $bv = $v;
                    }
                }
            }
            $best = [0, $bj];
        }
        $asg[$best[1]] = $k;
    }
    $got = array_fill(0, $K, 0);
    foreach ($asg as $a) {
        $got[$a]++;
    }
    for ($k = 0; $k < $K; $k++) {
        if ($got[$k] < $need[$k]) {
            throw new \RuntimeException('kartlayout: et tema fikk for få celler');
        }
    }

    // tomme celler: overskuddet i hvert tema tas fra grensen (stille renner mellom temaene)
    $foreign = [];
    for ($i = 0; $i < $NC; $i++) {
        $f = 0;
        foreach ($NB[$i] as $j) {
            if ($asg[$j] !== $asg[$i]) {
                $f++;
            }
        }
        $foreign[] = $f + (6 - count($NB[$i])) * 0.5;
    }
    $empty = array_fill(0, $NC, false);
    $perTema = array_fill(0, $K, []);
    for ($i = 0; $i < $NC; $i++) {
        $perTema[$asg[$i]][] = $i;
    }
    for ($k = 0; $k < $K; $k++) {
        $idx = sorter_etter($perTema[$k], static fn($i) => [-$foreign[$i], h01((string) $i, 'e')]);
        foreach (array_slice($idx, 0, $got[$k] - $need[$k]) as $i) {
            $empty[$i] = true;
        }
    }

    // tjenester til celler innen tema: deterministisk stokking
    $pos = [];
    foreach ($TH as $k => $o) {
        $cs = array_values(array_filter($perTema[$k], static fn($i) => !$empty[$i]));
        $cs = sorter_etter($cs, static fn($i) => h01((string) $i, 'c'));
        $ts = sorter_etter(array_values(array_filter($A3, static fn($t) => $THEME[$t] === $o)), static fn($t) => h01($t, 'p'));
        $n = min(count($ts), count($cs));
        for ($m = 0; $m < $n; $m++) {
            $t = $ts[$m];
            $i = $cs[$m];
            $jx = (h01($t, 'jx') - 0.5) * $s * 0.34;
            $jy = (h01($t, 'jy') - 0.5) * $s * 0.34;
            $pos[$t] = [r1($Cx[$i] + $jx), r1($Cy[$i] + $jy)];
        }
    }
    if (count($pos) !== count($A3)) {
        throw new \RuntimeException('kartlayout: ikke alle tjenester fikk plass');
    }

    // ---- temafelt som omriss ----
    $R_ = $s / sqrt(3);
    $HEXV = [];
    for ($j = 0; $j < 6; $j++) {
        $v = 90 + 60 * $j;
        $HEXV[] = [$R_ * cos($v * (M_PI / 180.0)), $R_ * sin($v * (M_PI / 180.0))]; // math.radians, ikke deg2rad
    }
    $fhash = [];
    $hf = static function (float $x) use (&$fhash): int {
        $n = pack('d', $x);
        return $fhash[$n] ??= hash_float($x);
    };
    $REG = [];
    foreach ($TH as $k => $o) {
        $cs = $perTema[$k];
        // es: settet av kanter (punktpar), med CPythons iterasjonsrekkefølge
        $es = new PySett();
        $kant = []; // nøkkel → [a, b]
        foreach ($cs as $i) {
            $vs = [];
            foreach ($HEXV as [$vx, $vy]) {
                $c = clampb($Cx[$i] + $vx, $Cy[$i] + $vy);
                $vs[] = [r1($c[0]), r1($c[1])];
            }
            for ($j = 0; $j < 6; $j++) {
                $a = $vs[$j];
                $b = $vs[($j + 1) % 6];
                $nk = pkt($a) . pkt($b);
                if (!$es->har($nk)) {
                    $h = hash_tuppel([hash_tuppel([$hf($a[0]), $hf($a[1])]), hash_tuppel([$hf($b[0]), $hf($b[1])])]);
                    $es->legg_til($nk, $h);
                    $kant[$nk] = [$a, $b];
                }
            }
        }
        $bd = [];
        foreach ($es->nokler() as $nk) {
            [$a, $b] = $kant[$nk];
            $pa_ = pkt($a);
            $pb_ = pkt($b);
            if (!$es->har($pb_ . $pa_) && $pa_ !== $pb_) {
                $bd[] = [$a, $b, $pa_, $pb_];
            }
        }
        $nxt = [];
        $punkt = [];
        foreach ($bd as [$a, $b, $pa_, $pb_]) {
            $nxt[$pa_][] = $pb_;
            $punkt[$pa_] = $a;
            $punkt[$pb_] = $b;
        }
        $used = [];
        $loops = [];
        foreach ($bd as [$a, $b, $pa_, $pb_]) {
            if (isset($used[$pa_ . $pb_])) {
                continue;
            }
            $loop = [$pa_];
            $cur = [$pa_, $pb_];
            while (!isset($used[$cur[0] . $cur[1]])) {
                $used[$cur[0] . $cur[1]] = true;
                $loop[] = $cur[1];
                $cands = [];
                foreach ($nxt[$cur[1]] ?? [] as $c) {
                    if (!isset($used[$cur[1] . $c])) {
                        $cands[] = $c;
                    }
                }
                if (!$cands) {
                    break;
                }
                $cur = [$cur[1], $cands[0]];
            }
            if (count($loop) > 3) {
                array_pop($loop);
                $loops[] = array_map(static fn($p) => $punkt[$p], $loop);
            }
        }
        $dpath = '';
        foreach ($loops as $lp) {
            $sm = chaikin($lp, 2);
            $sm[] = $sm[0];
            $sm = rdp($sm, 0.9);
            array_pop($sm);
            if (count($sm) < 3) {
                continue;
            }
            $ip = array_map(static fn($p) => [pyround($p[0]), pyround($p[1])], $sm);
            $t = '';
            for ($m = 0; $m + 1 < count($ip); $m++) {
                $a = $ip[$m];
                $b = $ip[$m + 1];
                $q = ($b[0] - $a[0]) . ($b[1] - $a[1] >= 0 ? ' ' : '') . ($b[1] - $a[1]);
                $t .= ($t === '' || $q[0] === '-') ? $q : ' ' . $q;
            }
            $dpath .= 'M' . $ip[0][0] . ' ' . $ip[0][1] . 'l' . $t . 'z';
        }
        $inside = array_fill_keys($cs, true);
        $dist = [];
        $frontier = [];
        foreach ($cs as $i) {
            $grense = count($NB[$i]) < 6;
            if (!$grense) {
                foreach ($NB[$i] as $j) {
                    if ($asg[$j] !== $k) {
                        $grense = true;
                        break;
                    }
                }
            }
            if ($grense) {
                $frontier[] = $i;
            }
        }
        foreach ($frontier as $i) {
            $dist[$i] = 0;
        }
        $q = $frontier;
        while ($q) {
            $nq = [];
            foreach ($q as $i) {
                foreach ($NB[$i] as $j) {
                    if (isset($inside[$j]) && !isset($dist[$j])) {
                        $dist[$j] = $dist[$i] + 1;
                        $nq[] = $j;
                    }
                }
            }
            $q = $nq;
        }
        $mx = $my = 0.0;
        foreach ($cs as $n_ => $i) {
            if ($n_ === 0) {
                $mx = $Cx[$i];
                $my = $Cy[$i];
            } else {
                $mx += $Cx[$i];
                $my += $Cy[$i];
            }
        }
        $cen = [$mx / count($cs), $my / count($cs)];
        $li = null;
        $lv = 0.0;
        foreach ($cs as $i) {
            $v = ($dist[$i] ?? 0) * 3 - dist($Cx[$i], $Cy[$i], $cen[0], $cen[1]) / $s * 0.8;
            if ($li === null || $v > $lv) {
                $li = $i;
                $lv = $v;
            }
        }
        $xs = array_map(static fn($i) => $Cx[$i], $cs);
        $ys = array_map(static fn($i) => $Cy[$i], $cs);
        $REG[] = ['d' => $dpath, 'lx' => pyround1($Cx[$li]), 'ly' => pyround1($Cy[$li]),
            'cx' => pyround1($cen[0]), 'cy' => pyround1($cen[1]), 'depth' => $dist[$li] ?? 0,
            'x0' => pyround(fmin_liste($xs)), 'x1' => pyround(fmax_liste($xs)), 'y0' => pyround(fmin_liste($ys)), 'y1' => pyround(fmax_liste($ys))];
    }
    // toner: grådig fargelegging så naboer får ulik tone
    $adj = array_fill(0, $K, []);
    for ($i = 0; $i < $NC; $i++) {
        foreach ($NB[$i] as $j) {
            if ($asg[$i] !== $asg[$j]) {
                $adj[$asg[$i]][$asg[$j]] = true;
            }
        }
    }
    $tint = [];
    foreach (sorter_etter(range(0, $K - 1), static fn($k) => -count($adj[$k])) as $k) {
        $usedc = [];
        foreach ($adj[$k] as $j => $_) {
            if (isset($tint[$j])) {
                $usedc[$tint[$j]] = true;
            }
        }
        $tint[$k] = 0;
        for ($c = 0; $c < TINTER; $c++) {
            if (!isset($usedc[$c])) {
                $tint[$k] = $c;
                break;
            }
        }
    }

    // ---- dimensjoner: tjenesteeiere og pakker ----
    $SV = $A3;
    $EV = sorter_etter(array_values(array_filter($ei, static fn($e) => (bool) $e['tjenester'])), static fn($e) => -count($e['tjenester']));
    $pk_svcs = [];
    foreach ($SV as $t) {
        foreach ($ti[$t] ?? [] as $s_ => $a) {
            $s_ = (string) $s_;
            if (str_starts_with($s_, 'pakke:')) {
                $pk_svcs[substr($s_, 6)][] = [$t, $a];
            }
        }
    }
    $PV = sorter_etter(array_values(array_filter($pa, static fn($p) => !empty($pk_svcs[$p['id']]))), static fn($p) => -count($pk_svcs[$p['id']]));

    $cen_ = static function (array $ts) use ($pos): array {
        $xs = [];
        $ys = [];
        foreach ($ts as $t) {
            $xs[] = $pos[$t][0];
            $ys[] = $pos[$t][1];
        }
        return [plain_sum($xs) / count($ts), plain_sum($ys) / count($ts)];
    };
    $nodes = []; // [type, id, x, y, r]
    foreach ($EV as $e) {
        $ts = $e['tjenester'];
        [$x, $y] = $cen_($ts);
        $nodes[] = ['e', $e['id'], $x, $y, 5 + 1.5 * sqrt(count($ts))];
    }
    foreach ($PV as $p) {
        $ts = array_map(static fn($x) => $x[0], $pk_svcs[$p['id']]);
        [$x, $y] = $cen_($ts);
        $nodes[] = ['p', $p['id'], $x, $y, 5 + 0.75 * sqrt(count($ts))];
    }
    $NP = array_map(static fn($n) => [$n[2], $n[3]], $nodes);
    $NR = array_map(static fn($n) => $n[4], $nodes);
    $NP0 = $NP;
    $klem = array_map(static fn($r) => [Y0 + $r, Y1 - $r], $NR);
    $NP = frastot($NP, $NR, $NP0, 500, 7, 0.35, $klem);
    foreach ($nodes as $i => $n) {
        $nodes[$i][2] = pyround1($NP[$i][0]);
        $nodes[$i][3] = pyround1($NP[$i][1]);
    }

    // ---- roller (regler rolle -> tjeneste og rolle -> pakke), lagt ut med pakker og eiere holdt fast ----
    $PI = [];
    foreach ($PV as $j => $p) {
        $PI[$p['id']] = $j;
    }
    $r_svcs = [];
    foreach ($SV as $t) {
        foreach ($ti[$t] ?? [] as $s_ => $a) {
            $s_ = (string) $s_;
            if (str_starts_with($s_, 'rolle:')) {
                $r_svcs[substr($s_, 6)][] = [$t, $a];
            }
        }
    }
    $RV = [];
    foreach ($ro as $r_) {
        // Roller i Enhetsregisteret, Privatperson, brukertypen Selvregistrert bruker, rollene i Digitalt dødsbo og
        // vergemålsområder som ikke er slått sammen med pakken sin, står i kartet. Tekniske koblinger, koder i reglene,
        // ER-relasjoner og den interne Hovedadministrator-rollen gjør det ikke (feltene gruppe og skjult fra marker_roller()
        // i bygg-data-lib.php). Hvilke av dem ArchiMate tegner som Business Role, avgjør kart.js (bare Enhetsregisteret og
        // Folkeregisteret, pluss vergemålsområdene til vergemålspakkene, se 'pv').
        if (isset($r_['gruppe']) && (!empty($r_['skjult'])
                || !in_array($r_['gruppe'], ['er', 'folkeregisteret', 'vergemal', 'brukertype', 'dodsbo'], true))) {
            continue;
        }
        $med = !empty($r_svcs[$r_['id']]);
        if (!$med) {
            foreach ($r_['pakker'] as $p) {
                if (isset($PI[$p])) {
                    $med = true;
                    break;
                }
            }
        }
        if ($med) {
            $RV[] = $r_;
        }
    }
    $RV = sorter_etter($RV, static fn($r_) => [-count($r_svcs[$r_['id']] ?? []), (string) $r_['navn']]);
    $rnodes = [];
    foreach ($RV as $r_) {
        $al = array_map(static fn($x) => $x[0], $r_svcs[$r_['id']] ?? []);
        if ($al) {
            [$x, $y] = $cen_($al);
            $n_ = count($al);
        } else {
            $pp = [];
            foreach ($r_['pakker'] as $p) {
                if (isset($PI[$p])) {
                    $pp[] = $nodes[count($EV) + $PI[$p]];
                }
            }
            $x = py_sum(array_map(static fn($q) => $q[2], $pp)) / count($pp);
            $y = py_sum(array_map(static fn($q) => $q[3], $pp)) / count($pp);
            $n_ = count($pp);
        }
        $rnodes[] = [$x, $y, 5 + 0.75 * sqrt($n_)];
    }
    $FP = array_map(static fn($n) => [$n[2], $n[3]], $nodes);
    $FR = array_map(static fn($n) => $n[4], $nodes);
    $RP = array_map(static fn($n) => [$n[0], $n[1]], $rnodes);
    $RR = array_map(static fn($n) => $n[2], $rnodes);
    $RP0 = $RP;
    $klem = array_map(static fn($r) => [Y0 + $r, Y1 - $r], $RR);
    $RGAP = 44; // romslig avstand mellom rollenoder, så lenkene til nabo-roller kan treffes hver for seg
    if ($RP) {
        $RP = frastot($RP, $RR, $RP0, 600, $RGAP, 0.35, $klem, [$FP, $FR], 8, 0.5);
    }

    // ---- lesbare handlingsnavn ----
    $readable = static function (string $a) use ($HN): string {
        if (array_key_exists($a, ACT_NB)) {
            return ACT_NB[$a];
        }
        if (array_key_exists($a, $HN) && $HN[$a] !== $a) {
            return $HN[$a];
        }
        $t0 = preg_replace('/([a-zæøå0-9])([A-ZÆØÅ])/u', '$1 $2', $a);
        $ws = py_split(str_replace(['-', '_'], ' ', $t0));
        $ut = [];
        foreach ($ws as $w) {
            $l = py_lower($w);
            $w2 = array_key_exists($l, WORD_NB) ? WORD_NB[$l] : $l;
            if ($w2 !== '') {
                $ut[] = $w2;
            }
        }
        $t = implode(' ', $ut);
        return $t !== '' ? mb_strtoupper(mb_substr($t, 0, 1, 'UTF-8'), 'UTF-8') . mb_substr($t, 1, null, 'UTF-8') : $a;
    };

    return [
        'd' => $d, 'P' => $P, 'O' => $O, 'THEME' => $THEME, 'KILDE' => $KILDE, 'TH' => $TH, 'cnt' => $cnt, 'A3' => $A3,
        'pos' => $pos, 'REG' => $REG, 'tint' => $tint, 'EV' => $EV, 'PV' => $PV, 'RV' => $RV, 'nodes' => $nodes, 'rnodes' => $rnodes,
        'RP' => $RP, 'pk_svcs' => $pk_svcs, 'r_svcs' => $r_svcs, 'readable' => $readable, 's' => $s, 'NC' => $NC,
    ];
}

function fmin_liste(array $v): float
{
    $m = $v[0];
    foreach ($v as $x) {
        if ($x < $m) {
            $m = $x;
        }
    }
    return $m;
}

function fmax_liste(array $v): float
{
    $m = $v[0];
    foreach ($v as $x) {
        if ($x > $m) {
            $m = $x;
        }
    }
    return $m;
}

/* ---------------- data til klienten ---------------- */

/** Kartdata i samme form som i N6 (pluss id-er, omriss og filterfelt). */
function lag_data(array $L): array
{
    $d = $L['d'];
    $tj = is_array($d['tjenester']) ? $d['tjenester'] : [];
    $ti = is_array($d['tilganger']) ? $d['tilganger'] : [];
    $om = $d['omrader'];
    $P = $L['P'];
    $O = $L['O'];
    $THEME = $L['THEME'];
    $TH = $L['TH'];
    $cnt = $L['cnt'];
    $pos = $L['pos'];
    $readable = $L['readable'];
    $SV = $L['A3'];
    $SI = array_flip($SV);
    $nodes = $L['nodes'];
    $nE = count($L['EV']);
    $ecoord = [];
    foreach (array_slice($nodes, 0, $nE) as $n) {
        $ecoord[$n[1]] = $n;
    }
    $pcoord = [];
    foreach (array_slice($nodes, $nE) as $n) {
        $pcoord[$n[1]] = $n;
    }
    $rcoord = [];
    foreach ($L['RV'] as $j => $r_) {
        $rcoord[$r_['id']] = $L['RP'][$j];
    }
    $pk_svcs = $L['pk_svcs'];
    $EV = $L['EV'];
    $PV = $L['PV'];
    $PI = [];
    foreach ($PV as $j => $p) {
        $PI[$p['id']] = $j;
    }
    $RV = $L['RV'];
    $RIDS = [];
    $r_svcs = [];
    foreach ($RV as $r_) {
        $RIDS[$r_['id']] = true;
        $r_svcs[$r_['id']] = $L['r_svcs'][$r_['id']] ?? [];
    }

    // handlinger
    $HNB = [];
    foreach ($SV as $t) {
        foreach ($ti[$t] ?? [] as $s_ => $akt) {
            $s_ = (string) $s_;
            if (!str_starts_with($s_, 'rolle:') || isset($RIDS[substr($s_, 6)])) {
                foreach ($akt as $x) {
                    if (!array_key_exists($x, $HNB)) {
                        $HNB[$x] = $readable($x);
                    }
                }
            }
        }
    }
    $ACTS = [];
    $AI = [];
    $ordplass = array_flip(ORD);
    $combo = static function (array $alist) use (&$ACTS, &$AI, $HNB, $readable, $ordplass): int {
        $sortert = sorter_etter($alist, static fn($a) => $ordplass[$a] ?? count(ORD));
        $deler = [];
        foreach ($sortert as $a) {
            $h = $HNB[$a] ?? null;
            $deler[] = sann($h) ? $h : $readable($a);
        }
        // en pakke som bare lister tjenesten (ingen regel, se pakkekoblinger()) gir ingen handlinger: «Uten regel», 0 handlinger
        $lab = $deler ? implode(' · ', $deler) : 'Uten regel';
        $k = $lab . '|' . count($alist);
        if (!array_key_exists($k, $AI)) {
            $AI[$k] = count($ACTS);
            $ACTS[] = [$lab, count($alist)];
        }
        return $AI[$k];
    };

    $EI = [];
    foreach ($EV as $i => $e) {
        $EI[$e['id']] = $i;
    }
    $tyl = [];
    foreach ($SV as $t) {
        $tyl[TY[$tj[$t]['type']] ?? $tj[$t]['type']] = true;
    }
    $TYL = sortert(array_keys($tyl));
    $TYI = array_flip($TYL);
    $TH2 = $TH;
    $iTH = array_flip($TH2);
    $ekstra = [];
    foreach ($PV as $p) {
        $o = $P[$p['id']]['omrade'];
        if (!isset($iTH[$o])) {
            $ekstra[$o] = true;
        }
    }
    $TH2 = array_merge($TH2, sorter_etter(array_map('strval', array_keys($ekstra)), static fn($o) => (string) $O[$o]['navn']));
    $TI2 = array_flip($TH2);

    $tname = static fn($o) => $o === 'uten' ? 'Uten tema' : $O[$o]['navn'];
    $eier_of = [];
    foreach ($EV as $e) {
        foreach ($e['tjenester'] as $t) {
            $eier_of[$t] = $EI[$e['id']];
        }
    }
    $xy = [];
    foreach ($SV as $t) {
        $xy[] = pyround($pos[$t][0] * 10);
        $xy[] = pyround($pos[$t][1] * 10);
    }
    $WL = [];
    $wsv = [];
    $asv = [];
    foreach ($SV as $i => $t) {
        if (sann($tj[$t]['lenke'] ?? null)) {
            $WL[$tj[$t]['lenke']] = true;
            $wsv[] = $i;
        }
        if (sann($tj[$t]['altinnApp'] ?? null)) {
            $asv[] = $i;
        }
    }
    $WL = sortert(array_keys($WL));
    $stripw = static fn(string $u) => str_starts_with($u, 'https://') ? substr($u, 8) : $u;
    $WLs = sortert(array_keys(array_fill_keys(array_map($stripw, $WL), true)));
    $WLSI = array_flip($WLs);
    $ass = [];
    foreach ($asv as $i) {
        $ass[$tj[$SV[$i]]['altinnApp']] = true;
    }
    $ASs = sortert(array_keys($ass));
    $ASI = array_flip($ASs);
    $EXT = [
        'w' => fcode($WLs),
        'wi' => enc_set($wsv),
        'wu' => enc(array_map(static fn($i) => $WLSI[$stripw($tj[$SV[$i]]['lenke'])], $wsv)),
        'ai' => enc_set($asv),
        'a' => fcode($ASs),
        'au' => enc(array_map(static fn($i) => $ASI[$tj[$SV[$i]]['altinnApp']], $asv)),
    ];
    $REG = $L['REG'];
    $DATA = ['W' => KW, 'H' => KH];
    $th = [];
    foreach ($TH2 as $o) {
        $c = $cnt[$o] ?? 0;
        $gi = -1;
        if (isset($O[$o])) {
            $gi = array_search($O[$o]['gruppe'], GR, true);
            if ($gi === false) {
                throw new \RuntimeException('kartlayout: ukjent gruppe ' . $O[$o]['gruppe']);
            }
        }
        $th[] = [$tname($o), wrap($tname($o), $c >= 60 ? 22 : 16), $c, $gi];
    }
    $DATA['th'] = $th;
    $DATA['gr'] = GR;
    $DATA['reg'] = array_map(static fn($r) => [$r['lx'], $r['ly'], $r['depth'], $r['x0'], $r['x1'], $r['y0'], $r['y1']], $REG);
    $sn = [];
    $st = [];
    $se = [];
    $sty = [];
    $si = [];
    foreach ($SV as $i => $t) {
        $sn[] = py_strip((string) eller($tj[$t]['tittel'], ''));
        $st[] = $TI2[$THEME[$t]];
        $se[] = ($eier_of[$t] ?? -1) + 1;
        // ressurstype og temakilde i ett tegn: type * 3 + kilde (0 pakke, 1 tekst, 2 uten tema)
        $sty[] = $TYI[TY[$tj[$t]['type']] ?? $tj[$t]['type']] * 3 + $L['KILDE'][$t];
        // tjenester som kan delegeres enkeltvis (enkelttilganger; Vis: Enkelttilganger). Påvirker ikke plassene.
        if (sann($tj[$t]['enkeltvis'] ?? null)) {
            $si[] = $i;
        }
    }
    $DATA['s'] = ['n' => $sn, 'xy' => enc($xy), 't' => enc($st), 'e' => enc($se), 'ty' => enc($sty), 'i' => enc_set($si)];
    $DATA['ty'] = $TYL;
    $DATA['e'] = array_map(static fn($e) => [$e['navn'], $ecoord[$e['id']][2], $ecoord[$e['id']][3]], $EV);
    $DATA['p'] = [];
    $DATA['acts'] = []; // fylles inn til slutt (combo() legger til underveis)
    $DATA['x'] = $EXT;
    foreach ($PV as $p) {
        $n = $pcoord[$p['id']];
        $lst = sorter_etter($pk_svcs[$p['id']], static fn($x) => $SI[$x[0]]);
        $DATA['p'][] = [$p['navn'], $n[2], $n[3], $O[$p['omrade']]['navn'], enc_set(array_map(static fn($x) => $SI[$x[0]], $lst)),
            enc(array_map(static fn($x) => $combo($x[1]), $lst)), $TI2[$p['omrade']]];
    }
    // roller: standardhandlinger per tjeneste (vanligste blant tjenestens rolleregler) + unntak per rolle
    $rc_cnt = [];
    $svc_def = [];
    foreach ($SV as $t) {
        $ss = [];
        foreach ($ti[$t] ?? [] as $s_ => $a) {
            $s_ = (string) $s_;
            if (str_starts_with($s_, 'rolle:') && isset($RIDS[substr($s_, 6)])) {
                $ss[] = $combo($a);
            }
        }
        if ($ss) {
            $c_ = tell($ss);
            $ks = array_keys($c_);
            sort($ks);
            $bk = null;
            foreach ($ks as $kk) {
                if ($bk === null || $c_[$kk] > $c_[$bk]) {
                    $bk = $kk;
                }
            }
            $svc_def[$t] = $bk;
            foreach ($ss as $x) {
                $rc_cnt[$x] = ($rc_cnt[$x] ?? 0) + 1;
            }
        }
    }
    $RCA = sorter_etter(array_keys($rc_cnt), static fn($k) => -$rc_cnt[$k]); // most_common(): stabil ved likhet
    $RCI = array_flip($RCA);
    $DATA['rca'] = $RCA;
    $DATA['rd'] = enc(array_map(static fn($t) => isset($svc_def[$t]) ? $RCI[$svc_def[$t]] + 1 : 0, $SV));
    // Kilden slik den bør vises (Folkeregisteret for Privatperson), se marker_roller() i bygg-data-lib.php.
    $rkilde = static fn(array $r_): string => (string) ($r_['visningskilde'] ?? $r_['kilde']);
    $rk = [];
    foreach ($RV as $r_) {
        $rk[$rkilde($r_)] = true;
    }
    $DATA['rk'] = sortert(array_keys($rk));
    $RKI = array_flip($DATA['rk']);
    $DATA['r'] = [];
    foreach ($RV as $r_) {
        $lst = sorter_etter($r_svcs[$r_['id']], static fn($x) => $SI[$x[0]]);
        $exc = [];
        $prev = -1;
        foreach ($lst as $k => [$t, $a]) {
            $c_ = $combo($a);
            if ($c_ !== $svc_def[$t]) {
                $exc[] = $k - $prev - 1;
                $exc[] = $RCI[$c_];
                $prev = $k;
            }
        }
        [$rx, $ry] = $rcoord[$r_['id']];
        $pp = [];
        foreach ($r_['pakker'] as $p) {
            if (isset($PI[$p])) {
                $pp[] = $PI[$p];
            }
        }
        // r[3] = 2: rollen ligger i kartet (fast verdi, beholdt så formatet er det samme)
        $DATA['r'][] = [$r_['navn'], pyround1($rx), pyround1($ry), 2, $RKI[$rkilde($r_)], enc_set($pp),
            enc_set(array_map(static fn($x) => $SI[$x[0]], $lst)), enc($exc)];
    }
    $DATA['acts'] = $ACTS;

    // ---- tillegg for Navigatøren (ikke i N6) ----
    $gtype = [];
    foreach ($om as $o) {
        $gtype[$o['id']] = (string) eller($o['gruppetype'] ?? null, '');
    }
    $kilde = tell(array_map(static fn($t) => $L['KILDE'][$t], $SV));
    $DATA['id'] = ['s' => $SV, 'p' => array_map(static fn($p) => $p['id'], $PV), 'e' => array_map(static fn($e) => $e['id'], $EV),
        'r' => array_map(static fn($r_) => $r_['id'], $RV), 'th' => $TH2];
    $DATA['regd'] = array_map(static fn($r) => $r['d'], $REG);          // omriss av temafeltene (SVG-sti, samme rekkefølge som reg/th)
    $DATA['regt'] = array_map(static fn($k) => $L['tint'][$k], array_keys($REG)); // tone 0–4 per temafelt (farge fra fargetemaet)
    $DATA['thg'] = array_map(static fn($o) => $gtype[$o] ?? '', $TH2); // gruppetype (Organisasjon/Person) per tema, for «Gjelder for»
    $DATA['tema'] = ['antall' => count($TH), 'pakke' => $kilde[0] ?? 0, 'tekst' => $kilde[1] ?? 0, 'uten' => $kilde[2] ?? 0];
    // Vergemålspakkene: [pakkeindeks, vergemålsområdet (rolle-id)]. Vergemålsområdet er slått sammen med pakken (samme navn),
    // og ArchiMate tegner det som Business Role pakken følger av (se marker_roller() i bygg-data-lib.php).
    $pv = [];
    foreach ($PV as $j => $p) {
        if (!empty($p['vergemalsomrade']) && is_string($p['vergemalsomrade'])) {
            $pv[] = [$j, $p['vergemalsomrade']];
        }
    }
    $DATA['pv'] = $pv;
    return $DATA;
}

/** Returnerer kartdataene som en ordbok klar for json_skriv. */
function lag_kart(array $d): array
{
    return lag_data(beregn($d));
}
