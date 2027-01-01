<?php
/**
 * tilganger.no – slå opp en virksomhet i Enhetsregisteret og se hva rollene der gir i Altinn.
 *   GET /api/virksomhet?q=…    treff på navn eller organisasjonsnummer: { treff: [{nr, navn, form, sted, underenhet}], flere }
 *   GET /api/virksomhet/{nr}   virksomheten: rollene, hvem som har dem, signatur og prokura, hvordan den er bygd opp, og
 *                              «tilgang»: pakkene og tjenestene hver rolle gir, fra våre egne data. En underenhet har ingen
 *                              roller selv, så for den gjelder svaret enheten over, med underenheten i feltet «valgt».
 * Opplysningene hentes fra data.brreg.no for hvert oppslag og lagres ikke. Fødselsdatoen brukes bare her, til å samle rollene
 * til én person og til å kjenne igjen den som kan signere. Den sendes aldri ut.
 */
declare(strict_types=1);

const V_BRREG = 'https://data.brreg.no/';
/** Rollekodene i Enhetsregisteret → rollene i roller.json. KONT avhenger av organisasjonsformen (se v_rolle). Koblinger mellom enheter (ORGL, EIKM …) gir ingen tilgang og er ikke med. */
const V_ROLLER = [
    'DAGL' => 'daglig-leder', 'INNH' => 'innehaver', 'LEDE' => 'styreleder', 'NEST' => 'nestleder', 'MEDL' => 'styremedlem', 'VARA' => 'varamedlem',
    'OBS' => 'observator', 'KONT' => 'kontaktperson', 'DTSO' => 'deltaker-fullt-ansvar', 'DTPR' => 'deltaker-delt-ansvar', 'KOMP' => 'komplementar',
    'BEST' => 'bestyrende-reder', 'BOBE' => 'bostyrer', 'REPR' => 'norsk-representant', 'FFØR' => 'forretningsforer', 'REVI' => 'revisor',
    'REGN' => 'regnskapsforer', 'KDEB' => 'konkursdebitor',
];
/** Kontaktpersonens rolle i Altinn. shortcut: antatt ut fra navnene på rollene, må bekreftes av Digdir. */
const V_KONTAKT = ['NUF' => 'kontaktperson-nuf', 'ADOS' => 'kontaktperson-ados', 'KOMM' => 'kontaktperson-kommune', 'FYLK' => 'kontaktperson-kommune'];
/** Rekkefølgen på rollene i svaret; andre kommer etter. */
const V_REKKE = ['DAGL', 'INNH', 'BOBE', 'LEDE', 'NEST', 'MEDL', 'VARA', 'OBS', 'KONT'];
/** Næringskoden (de første sifrene) → fullmaktsområdet underenhetene samles under når de er mange. Den lengste som passer, gjelder. */
const V_OMRADER = [
    'jordbruk-skogbruk-jakt-fiske-og-akvakultur' => ['01', '02', '03'],
    'industrier' => ['05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '32', '33'],
    'energi-vann-avlop-og-avfall' => ['35', '36', '37', '38', '39'],
    'bygg-anlegg-og-eiendom' => ['41', '42', '43', '68', '81'],
    'handel-overnatting-og-servering' => ['45', '46', '47', '55', '56'],
    'transport-og-lagring' => ['49', '50', '51', '52', '53'],
    'oppvekst-og-utdanning' => ['85', '88.91'],
    'helse-pleie-omsorg-og-vern' => ['86', '87', '88'],
    'kultur-og-frivillighet' => ['59', '90', '91', '92', '93', '94'],
];
const V_ANNET = 'andre-tjenesteytende-naeringer';
const V_TREFF = 5; // enheter, og like mange underenheter
const V_ENHETER = 500; // underenheter vi henter for én virksomhet
const V_KOMBINASJONER = 6;

/** Henter flere adresser hos Brønnøysundregistrene samtidig. Svar: JSON-en, null når den ikke finnes, false når oppslaget feilet. */
function v_hent(array $stier): array
{
    require_once __DIR__ . '/../verktoy/bygg-data-lib.php';
    $mh = curl_multi_init();
    $kall = $ut = [];
    foreach ($stier as $k => $sti) {
        $c = curl_init(\Navigatoren\Bygg\altinn_url(V_BRREG . $sti));
        curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_ENCODING => '', CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 12,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS | CURLPROTO_HTTP, CURLOPT_HTTPHEADER => ['User-Agent: ' . \Navigatoren\Bygg\USER_AGENT, 'Accept: application/json']]);
        curl_multi_add_handle($mh, $c);
        $kall[$k] = $c;
    }
    do {
        curl_multi_exec($mh, $aktive);
        if ($aktive) {
            curl_multi_select($mh, 1.0);
        }
    } while ($aktive);
    foreach ($kall as $k => $c) {
        $status = curl_getinfo($c, CURLINFO_RESPONSE_CODE);
        $json = $status === 200 ? json_decode((string) curl_multi_getcontent($c), true) : null;
        $ut[$k] = is_array($json) ? $json : (in_array($status, [404, 410], true) ? null : false);
        curl_multi_remove_handle($mh, $c);
    }
    return $ut;
}

function v_feilet(mixed ...$svar): void
{
    if (in_array(false, $svar, true)) {
        throw new ApiFeil('Enhetsregisteret svarer ikke akkurat nå. Prøv igjen om litt.', 503);
    }
}

/**
 * Registeret skriver navn på virksomheter med store bokstaver. Her: stor forbokstav i navn, små i vanlige ord, og forkortelser som de er.
 * shortcut: en ordliste, ikke en navneliste. Et forkortet navn med vokal («IKEA») blir «Ikea»; legg det i listen hvis noen reagerer.
 */
function v_navn(string $navn): string
{
    static $store = ['AS', 'ASA', 'SA', 'KF', 'FKF', 'IKS', 'DA', 'ANS', 'BA', 'AB', 'OY', 'IL', 'IF', 'UL', 'SFO', 'PPT', 'NAV', 'NRK', 'AL', 'ENK', 'NUF', 'STI', 'USA', 'BDO', 'EY', 'IT', 'II', 'III', 'IV', 'VI', 'VII'];
    static $sma = ['og', 'i', 'på', 'av', 'for', 'til', 'ved', 'med', 'om', 'under', 'avd', 'avdeling', 'kommune', 'fylkeskommune', 'skole', 'barneskole', 'ungdomsskole', 'barnehage', 'sykehjem', 'omsorgssenter',
        'kirkelige', 'fellesråd', 'menighet', 'sokn', 'borettslag', 'sameie', 'eierseksjonssameie', 'idrettslag', 'videregående', 'kulturskole', 'bibliotek', 'legekontor', 'legesenter', 'helsestasjon'];
    $navn = trim((string) preg_replace('/\s+/u', ' ', $navn));
    if (mb_strtoupper($navn) !== $navn) {
        return $navn; // skrevet med små bokstaver fra før
    }
    $ut = [];
    foreach (explode(' ', $navn) as $i => $ord) {
        $rent = trim($ord, '.,()');
        $liten = mb_strtolower($rent);
        $ut[] = match (true) {
            in_array($rent, $store, true) || preg_match('/[\d&\/]/', $rent) || !preg_match('/[AEIOUYÆØÅ]/u', $rent) => $ord,
            $i > 0 && in_array($liten, $sma, true) => mb_strtolower($ord),
            default => mb_convert_case($ord, MB_CASE_TITLE),
        };
    }
    return implode(' ', $ut);
}

/** Det som er felles for en enhet i treff, i strukturen og på siden. */
function v_enhet(array $e): array
{
    return ['nr' => (string) $e['organisasjonsnummer'], 'navn' => v_navn((string) ($e['navn'] ?? '')), 'form' => (string) ($e['organisasjonsform']['beskrivelse'] ?? ''),
        'sted' => mb_convert_case((string) ($e['forretningsadresse']['poststed'] ?? $e['beliggenhetsadresse']['poststed'] ?? $e['postadresse']['poststed'] ?? ''), MB_CASE_TITLE)];
}

/** Bransje og ansatte, til toppen av siden. */
function v_fakta(array $e): array
{
    $naring = [];
    foreach (['naeringskode1', 'naeringskode2', 'naeringskode3'] as $k) {
        if (isset($e[$k]['kode'])) {
            $naring[] = ['kode' => (string) $e[$k]['kode'], 'navn' => (string) ($e[$k]['beskrivelse'] ?? '')];
        }
    }
    return ['naring' => $naring, 'ansatte' => isset($e['antallAnsatte']) ? (int) $e['antallAnsatte'] : null, 'slettet' => isset($e['slettedato'])];
}

function v_omrade(array $e): string
{
    $kode = (string) ($e['naeringskode1']['kode'] ?? '');
    foreach ([5, 2] as $n) {
        foreach (V_OMRADER as $id => $koder) {
            if (in_array(substr($kode, 0, $n), $koder, true)) {
                return $id;
            }
        }
    }
    return V_ANNET;
}

/** Rolleid i roller.json for en kode fra registeret, eller null når den ikke gir noe i Altinn. */
function v_rolle(array $D, string $kode, string $form): ?string
{
    $id = $kode === 'KONT' ? V_KONTAKT[$form] ?? V_ROLLER['KONT'] : V_ROLLER[$kode] ?? null;
    return $id !== null && isset($D['roller'][$id]) ? $id : null;
}

function v_personnavn(array $p): string
{
    return implode(' ', array_filter([$p['navn']['fornavn'] ?? '', $p['navn']['mellomnavn'] ?? '', $p['navn']['etternavn'] ?? '']));
}

/** @return array{0:list<array>,1:list<array>} Rollene slik registeret har dem, og innehaverne med alle rollene sine. «hvem» i en rolle peker på innehaveren. */
function v_roller(array $D, array $svar, string $form): array
{
    $roller = $hvem = [];
    foreach ($svar['rollegrupper'] ?? [] as $gruppe) {
        foreach ($gruppe['roller'] ?? [] as $r) {
            [$p, $e, $bo] = [$r['person'] ?? null, $r['enhet'] ?? null, $r['bostyrer'] ?? null];
            if (!empty($r['avregistrert']) || !empty($r['fratraadt']) || !empty($p['erDoed']) || !empty($bo['erDoed']) || !empty($e['erSlettet'])) {
                continue;
            }
            $navn = $p ? v_personnavn($p) : ($e ? v_navn(implode(' ', (array) ($e['navn'] ?? ''))) : (string) ($bo['navn'] ?? ''));
            if ($navn === '') {
                continue;
            }
            $nr = $e ? (string) ($e['organisasjonsnummer'] ?? '') : '';
            $kode = (string) ($r['type']['kode'] ?? '');
            $id = v_rolle($D, $kode, $form);
            $nokkel = $e ? "e$nr" : 'p' . mb_strtolower($navn) . '|' . ($p['fodselsdato'] ?? '');
            $hvem[$nokkel] ??= ['navn' => $navn, 'nr' => $nr ?: null, 'roller' => [], 'signerer' => null];
            if ($id !== null && !in_array($id, $hvem[$nokkel]['roller'], true)) {
                $hvem[$nokkel]['roller'][] = $id;
            }
            $roller[$kode] ??= ['navn' => $id !== null ? $D['roller'][$id]['navn'] : (string) ($r['type']['beskrivelse'] ?? $kode), 'id' => $id, 'hvem' => []];
            if (!in_array($nokkel, $roller[$kode]['hvem'], true)) {
                $roller[$kode]['hvem'][] = $nokkel;
            }
        }
    }
    $plass = static fn(string $k): int => ($i = array_search($k, V_REKKE, true)) === false ? 99 : $i;
    uksort($roller, static fn($a, $b) => $plass((string) $a) <=> $plass((string) $b));
    return [array_values($roller), $hvem];
}

/**
 * Reglene for signatur eller prokura, og hvem som fyller dem i dag: [{tekst, hvem: [[navn, …], …], flere}]. null: registeret oppgir det ikke,
 * false: oppslaget feilet. Med $hvem merkes de som er med i en kombinasjon, med «alene» eller «sammen».
 */
function v_fullmakt(array|null|false $svar, ?array &$hvem = null): array|null|false
{
    if ($svar === false) {
        return false;
    }
    if (($svar['status']['rutineStatus']['kode'] ?? '') !== 'OK') {
        $fri = $svar['signeringsGrunnlag']['signaturProkuraRoller']['signaturProkuraFritekst'] ?? null;
        return is_string($fri) ? [['tekst' => $fri, 'hvem' => [], 'flere' => 0]] : null;
    }
    $ut = [];
    foreach ($svar['signeringsKombinasjon']['kombinasjon'] ?? [] as $k) {
        $tekst = (string) ($k['tekstforklaring'] ?? '');
        $sett = $k['personRolleKombinasjon'] ?? [];
        $navn = [];
        foreach ($sett as $p) {
            $n = trim((string) ($p['navn'] ?? ''));
            $navn[] = mb_strtoupper($n) === $n ? mb_convert_case($n, MB_CASE_TITLE) : $n;
            if ($hvem !== null) {
                $nokkel = 'p' . mb_strtolower($n) . '|' . preg_replace('/^(\d\d)\.(\d\d)\.(\d{4})$/', '$3-$2-$1', (string) ($p['fodselsdato'] ?? '')); // her står datoen på norsk
                if (isset($hvem[$nokkel]) && $hvem[$nokkel]['signerer'] !== 'alene') {
                    $hvem[$nokkel]['signerer'] = count($sett) === 1 ? 'alene' : 'sammen';
                }
            }
        }
        $ut[$tekst] ??= ['tekst' => $tekst, 'hvem' => [], 'flere' => 0];
        if (!in_array($navn, $ut[$tekst]['hvem'], true)) {
            if (count($ut[$tekst]['hvem']) < V_KOMBINASJONER) {
                $ut[$tekst]['hvem'][] = $navn;
            } else {
                $ut[$tekst]['flere']++;
            }
        }
    }
    // Vedtektene kan ha en regel registeret ikke har regnet ut hvem som fyller.
    $fri = trim((string) ($svar['signeringsGrunnlag']['signaturProkuraRoller']['signaturProkuraFritekst'] ?? ''));
    if ($fri !== '' && !isset($ut[rtrim($fri, '.')])) {
        $ut = [$fri => ['tekst' => $fri, 'hvem' => [], 'flere' => 0]] + $ut;
    }
    return array_values($ut) ?: null;
}

/** Pakkene og tjenestene rollene gir. Skjulte tjenester og testtjenester er ikke med. */
function v_tilgang(array $D, array $roller): array
{
    $med = static fn(string $tid): bool => ($t = $D['tjenester'][$tid] ?? null) !== null && ($t['synlig'] ?? true) !== false && ($t['eierId'] ?? '') !== 'testdepartementet';
    $ut = ['roller' => [], 'pakker' => [], 'omrader' => [], 'tjenester' => []];
    $legg = static function (array $l) use ($med, $D, &$ut): array {
        $l = array_values(array_filter(array_map('strval', array_keys($l)), $med));
        foreach ($l as $tid) {
            $ut['tjenester'][$tid] ??= [$D['tjenester'][$tid]['tittel'], $D['tjenester'][$tid]['eier'] ?? null];
        }
        return $l;
    };
    foreach ($roller as $id) {
        $ut['roller'][$id] = ['navn' => $D['roller'][$id]['navn'], 'pakker' => $D['roller'][$id]['pakker'], 'direkte' => $legg($D['perRolle'][$id] ?? [])];
        foreach ($D['roller'][$id]['pakker'] as $pid) {
            $p = $D['pakker'][$pid];
            $ut['pakker'][$pid] ??= ['navn' => $p['navn'], 'omrade' => $p['omrade'], 'tjenester' => $legg($D['perPakke'][$pid] ?? [])];
            $ut['omrader'][$p['omrade']] ??= ['navn' => $D['omrader'][$p['omrade']]['navn'], 'ikon' => $D['omrader'][$p['omrade']]['ikon']];
        }
    }
    return $ut;
}

/** Organisasjonsformene det kan søkes i (de samme som i virksomhet.js). «UNDER» er underenhetene. */
const V_FORMER = ['AS', 'ASA', 'DA', 'ANS', 'BRL', 'ESEK', 'ENK', 'FLI', 'FYLK', 'IKS', 'KOMM', 'KF', 'NUF', 'ORGL', 'SA', 'SF', 'STI', 'UNDER'];

/** $form: en av V_FORMER. Alt annet gir alle formene. */
function v_sok(string $q, string $form = ''): array
{
    $q = trim($q);
    $nr = (string) preg_replace('/[\s.]/u', '', $q);
    $tall = preg_match('/^\d+\z/', $nr) === 1;
    if (mb_strlen($q) < 2 || mb_strlen($q) > 100 || ($tall && strlen($nr) !== 9)) {
        return ['treff' => [], 'flere' => 0];
    }
    $base = 'enhetsregisteret/api/';
    if ($tall) {
        [$e, $u] = v_hent([$base . "enheter/$nr", $base . "underenheter/$nr"]);
        if (!$e && !$u) {
            v_feilet($e, $u);
        }
        $treff = $e ? [v_enhet($e) + ['underenhet' => false]] : ($u ? [v_enhet($u) + ['underenhet' => true]] : []);
        return ['treff' => $treff, 'flere' => 0];
    }
    $sporring = '?size=' . V_TREFF . '&navn=' . rawurlencode($q);
    if (!in_array($form, V_FORMER, true)) {
        $form = '';
    }
    $u = $e = [];
    if ($form === 'UNDER') {
        [$u] = v_hent([$base . 'underenheter' . $sporring]);
    } elseif ($form !== '') {
        [$e] = v_hent([$base . 'enheter' . $sporring . '&organisasjonsform=' . rawurlencode($form)]);
    } else {
        [$e, $u] = v_hent([$base . 'enheter' . $sporring, $base . 'underenheter' . $sporring]);
    }
    if (!is_array($e) || !is_array($u)) {
        v_feilet(false);
    }
    $treff = array_merge(array_map(static fn($x) => v_enhet($x) + ['underenhet' => false], $e['_embedded']['enheter'] ?? []),
        array_map(static fn($x) => v_enhet($x) + ['underenhet' => true], $u['_embedded']['underenheter'] ?? []));
    return ['treff' => $treff, 'flere' => max(0, (int) ($e['page']['totalElements'] ?? 0) + (int) ($u['page']['totalElements'] ?? 0) - count($treff))];
}

function v_virksomhet(array $D, string $nr): array
{
    $base = 'enhetsregisteret/api/';
    $alt = static fn(string $n): array => ['enhet' => $base . "enheter/$n", 'roller' => $base . "enheter/$n/roller", 'signatur' => "fullmakt/enheter/$n/signatur", 'prokura' => "fullmakt/enheter/$n/prokura",
        'barn' => $base . "enheter?overordnetEnhet=$n&size=" . V_ENHETER, 'under' => $base . "underenheter?overordnetEnhet=$n&size=" . V_ENHETER];
    $s = v_hent($alt($nr) + ['valgt' => $base . "underenheter/$nr"]);
    $valgt = null;
    if (!$s['enhet'] && $s['valgt']) {
        $valgt = $s['valgt'];
        $over = (string) ($valgt['overordnetEnhet'] ?? '');
        if (!preg_match('/^\d{9}\z/', $over)) { // registeret fjerner koblingen når underenheten slettes
            throw new ApiFeil('Underenheten er slettet i Enhetsregisteret.', 404);
        }
        $s = v_hent($alt($over));
    }
    if (!$s['enhet']) {
        v_feilet($s['enhet'], $s['valgt'] ?? null);
        throw new ApiFeil('Fant ikke virksomheten i Enhetsregisteret.', 404);
    }
    v_feilet($s['roller'], $s['barn'], $s['under']); // en halv liste ville sett ut som hele
    $e = $s['enhet'];
    $form = (string) ($e['organisasjonsform']['kode'] ?? '');
    [$roller, $hvem] = v_roller($D, $s['roller'] ?? [], $form);
    $signatur = v_fullmakt($s['signatur'], $hvem);
    $prokura = v_fullmakt($s['prokura']);
    $over = (string) ($e['overordnetEnhet'] ?? '');
    $o = preg_match('/^\d{9}\z/', $over) ? v_hent([$base . "enheter/$over"])[0] : null;
    $lever = static fn(array|null $l, string $felt): array => array_values(array_filter($l['_embedded'][$felt] ?? [], static fn($x) => !isset($x['slettedato'])));
    $under = array_map(static fn($x) => v_enhet($x) + ['omrade' => v_omrade($x)], $lever($s['under'], 'underenheter'));
    $tilgang = v_tilgang($D, array_values(array_unique(array_merge([], ...array_column($hvem, 'roller')))));
    foreach (array_unique(array_column($under, 'omrade')) as $id) {
        $tilgang['omrader'][$id] ??= ['navn' => $D['omrader'][$id]['navn'] ?? $id, 'ikon' => $D['omrader'][$id]['ikon'] ?? null];
    }
    $plass = array_flip(array_keys($hvem));
    foreach ($roller as &$r) {
        $r['hvem'] = array_map(static fn($k) => $plass[$k], $r['hvem']);
    }
    unset($r);
    return v_enhet($e) + v_fakta($e) + [
        'konkurs' => !empty($e['konkurs']), 'avvikles' => !empty($e['underAvvikling']) || !empty($e['underTvangsavviklingEllerTvangsopplosning']),
        'valgt' => $valgt ? v_enhet($valgt) + v_fakta($valgt) : null, 'over' => $o ? v_enhet($o) : null,
        'eier' => v_eier($D, (string) ($valgt ?? $e)['organisasjonsnummer']),
        'roller' => $roller, 'hvem' => array_values($hvem), 'signatur' => $signatur, 'prokura' => $prokura,
        'barn' => array_map(v_enhet(...), $lever($s['barn'], 'enheter')), 'under' => $under,
        'antallBarn' => (int) ($s['barn']['page']['totalElements'] ?? 0), 'antallUnder' => (int) ($s['under']['page']['totalElements'] ?? 0),
        'tilgang' => array_map(static fn($x) => (object) $x, $tilgang),
    ];
}

/** Tjenesteeierne med dette nummeret. Noen etater står med to navn i Altinn; Testdepartementet låner nummeret til Digdir. */
function v_eier(array $D, string $nr): array
{
    return array_values(array_map(static fn($e) => ['id' => $e['id'], 'navn' => $e['navn'], 'tjenester' => count($e['tjenester'])],
        array_filter($D['eiere'], static fn($e) => (string) $e['orgnr'] === $nr && $e['id'] !== 'testdepartementet')));
}

/** Svaret på ruten. Grensen per adresse verner registeret mot at noen bruker siden vår til å tømme det. */
function rute_virksomhet(array $D, ?string $nr): array
{
    if ($nr !== null && !preg_match('/^\d{9}\z/', $nr)) {
        throw new ApiFeil('Et organisasjonsnummer har 9 sifre.', 400);
    }
    try {
        r_klargjor();
        r_grense('virksomhet|' . r_ip(), 400);
    } catch (RFeil $f) {
        if ($f->getCode() === 429) {
            throw new ApiFeil('Du har søkt mange ganger på kort tid. Prøv igjen senere.', 429);
        }
        error_log('tilganger.no-virksomhet: ' . $f->getMessage()); // telleren kan ikke lagres: oppslaget virker likevel
    }
    return $nr === null ? v_sok(param('q'), param('form')) : v_virksomhet($D, $nr);
}
