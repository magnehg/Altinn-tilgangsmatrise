<?php
/**
 * tilganger.no – kjernen i datahentingen: henter fra Altinns åpne API-er (eller leser lagrede rådata), sammenstiller,
 * tar ut utfasede tjenester og roller, lager tjenestedetaljene og Datakart, validerer og skriver data/*.json.
 * Brukes av kommandolinjen (verktoy/bygg-data.php) og av oppdateringssiden (api/oppdater.php).
 *
 * Om dataene:
 *   - pakke → tjeneste er unionen av pakke-API-et (altinn-data.js) og policy-reglene. Noen få tjenester nevner en
 *     pakke bare i policyen (nøkkel på URN-form, f.eks. accesspackage:urn:altinn:accesspackage:<slug>); de tas med
 *     fordi regelen faktisk gir tilgang.
 *   - Mangler eiernavnet i kildene, slås eieren opp via hasCompetentAuthority: først orgkode, så orgnr når bare ett
 *     eiernavn bruker nummeret.
 *   - Pakkene deles ikke inn i offentlig og privat sektor: alle virksomheter ser alle tilgangspakker, slik Altinn
 *     gjør. Det eneste skillet er Altinns eget: om fullmaktsområdet gjelder for person eller organisasjon (gruppetype).
 *   - Enkelttilganger: feltet enkeltvis på hver tjeneste er delegable fra tjenesteregisteret (for tjenester uten
 *     registerpost: pakke-API-posten). Feltet synlig er visible fra tjenesteregisteret (null uten registerpost).
 *     Altinn avgjør hva den enkelte faktisk får delegert; feltet sier bare hva tjenesteeieren har registrert.
 *   - data/tjenester-detaljer.json: {tjeneste-id: {kilde, felt (alle felt, bokmål der feltet er flerspråklig, tomme
 *     utelatt), detaljer (ordnet feltliste med norske etiketter for tjenestepanelet), raa (posten slik den kom fra
 *     tjenesteregisteret eller pakke-API-et), regler (alle subjekter i policyen med handlinger)}}.
 *   - data/kart.json: plasseringene i Datakart-visningen, regnet ut i kartlayout.php.
 *   - Utfasede tjenester og roller tas ikke med: tjenester som er migrert fra den gamle plattformen (ressurstypen
 *     MigratedApp, migrert korrespondanse eller merket som migrert i tittelen), roller med den gamle plattformen som
 *     kilde, og ukjente rollekoder som bare finnes på grunn av slike tjenester. Referanser til de gamle
 *     tjenestekodene fjernes fra tjenesteregisterpostene, og regler for de utfasede rollene fra reglene.
 *   - data/endringer.json: endringsloggen, mot de forrige dataene i samme mappe (se endringslogg()).
 *   - data/fjernede.json: {"roller": [...], "tjenester": [...]}, id-ene som er tatt ut.
 *   - «Rollene» er merket med hva de er for brukeren (marker_roller(): gruppe, visningskilde, teknisk, skjult, telles,
 *     tilsvarendePakke, troligFeil). Den interne Hovedadministrator-rollen og vergemålsområdene står ikke i «roller» på
 *     pakkene; pakken Hovedadministrator har kanGiVidere, alle pakker delegerbarAvHovedadministrator, og vergemålspakkene
 *     vergemalsomrade. meta.antall.roller teller bare roller med telles; meta.rollegrupper har alle, fordelt på gruppe.
 *
 * Utdataene ble laget byte for byte likt den tidligere Python-utgaven (bygg-data.py, nå fjernet); se py-kompat.php for
 * hvordan Pythons oppførsel etterlignes. Rollemerkingen (marker_roller()) og utvalget av roller i kartet kom senere og
 * finnes bare i PHP-utgaven. Bare PHP 8.1+ med curl, json og mbstring.
 */
declare(strict_types=1);

namespace Navigatoren\Bygg;

use stdClass;

require_once __DIR__ . '/py-kompat.php';
require_once __DIR__ . '/kartlayout.php';
require_once __DIR__ . '/datamappe.php';
require_once __DIR__ . '/statuser.php';

/** Feil som stopper bygget (tilsvarer sys.exit('tekst') i Python-utgaven: tekst til stderr, kode 1). */
class ByggFeil extends \RuntimeException
{
}

/** En annen kjøring holder byggelåsen på ut-mappen (forbigående: trinnvis oppdatering prøver igjen i neste ping). */
class ByggOpptatt extends ByggFeil
{
}

const AM = 'https://platform.altinn.no/accessmanagement/api/v1/meta/info/';
const RR = 'https://platform.altinn.no/resourceregistry/api/v1/resource/';
const VARIANT = 'KOMM'; // API-et krever en organisasjonsform, men svaret er det samme for alle
const KILDER = [
    AM . 'accesspackages/export',
    AM . 'roles',
    AM . 'roles/{id}/packages?variant=' . VARIANT,
    AM . 'accesspackages/package/{id}/resources',
    RR . 'resourcelist',
    RR . '{id}/policy',
];
const NIVAER = [
    'urn:altinn:minimum-authenticationlevel' => 'bruker',
    'urn:altinn:minimum-authenticationlevel-org' => 'eier',
    'urn:altinn:minimum-authenticationlevel-systemuser' => 'system',
];
const HANDLINGER = [
    'read' => 'Les', 'write' => 'Skriv', 'sign' => 'Signer', 'subscribe' => 'Abonner', 'delete' => 'Slett',
    'instantiate' => 'Opprett', 'access' => 'Tilgang', 'confirm' => 'Bekreft', 'complete' => 'Fullfør',
    'reject' => 'Avvis', 'pay' => 'Betal', 'archiveread' => 'Arkiv les', 'archivedelete' => 'Arkiv slett',
    'scopeaccess' => 'Scope-tilgang', 'consent' => 'Samtykke', 'requestconsent' => 'Be om samtykke',
    'publish' => 'Publiser', 'submit' => 'Send inn', 'update' => 'Oppdater', 'download' => 'Last ned',
    'usersign' => 'Brukersignering', 'restrictedfileread' => 'Les begrenset fil',
    'restrictedfilewrite' => 'Skriv begrenset fil',
];
const GRUPPETYPE = ['Organisasjon' => 'Organisasjon', 'Person' => 'Person'];
const KILDEBESKRIVELSER = [
    [KILDER[0], 'Alle fullmaktsområder og tilgangspakker (navn, beskrivelse, gruppe, ikon, kan delegeres/tildeles).'],
    [KILDER[1], 'Alle roller med kode, eldre rollekode (legacy), beskrivelse og kilde (provider).'],
    [KILDER[2], 'Hvilke tilgangspakker hver rolle gir (varianten KOMM; svaret var likt for alle varianter vi testet).'],
    [KILDER[3], 'Tjenestene hver tilgangspakke er knyttet til i pakke-API-et.'],
    [KILDER[4], 'Tjenesteregisterets ressursliste: alle felt om hver tjeneste (tittel, beskrivelse, eier, type, status, referanser, kontaktpunkter …).'],
    [KILDER[5], 'Policy-reglene per tjeneste: hvilke subjekter (pakker, roller, org, partytype, tilgangslister …) som får hvilke handlinger, og sikkerhetsnivået tjenesten krever.'],
];

// Norske etiketter for tjenesteregisterets koder.
const RESSURSTYPE = [
    'AltinnApp' => 'Altinn 3-app', 'GenericAccessResource' => 'Generisk tilgangsressurs',
    'MaskinportenSchema' => 'Maskinporten-skjema', 'Consent' => 'Samtykke',
    'CorrespondenceService' => 'Korrespondanse', 'Systemresource' => 'Systemressurs', 'BrokerService' => 'Formidlingstjeneste',
    'Default' => 'Standard',
];
const PARTSTYPE = [
    'PrivatePerson' => 'Privatperson', 'LegalEntityEnterprise' => 'Virksomhet', 'Company' => 'Selskap (underenhet)',
    'BankruptcyEstate' => 'Konkursbo', 'SelfRegisteredUser' => 'Selvregistrert bruker',
];
const TILGANGSLISTE = ['Disabled' => 'Av', 'Enabled' => 'På'];
const REFERANSETYPE = [
    'ApplicationId' => 'App-id', 'MaskinportenScope' => 'Maskinporten-scope',
    'Uri' => 'URI', 'DelegationSchemeId' => 'Delegeringsskjema-id', 'Default' => 'Standard',
];
const REFERANSEKILDE = ['Altinn3' => 'Altinn 3', 'ExternalPlatform' => 'Ekstern plattform', 'Default' => 'Standard'];
// Utfasede tjenester og roller tas ikke med (se utfaset() i bygg()): roller med denne kilden (provider), og
// referanser i tjenesteregisteret med denne kilden eller disse typene (kodene fra den gamle plattformen).
const UTFASET_ROLLEKILDE = 'Altinn 2';
const UTFASET_REFERANSEKILDE = 'Altinn2';
const UTFASEDE_REFERANSETYPER = ['ServiceCode', 'ServiceEditionCode', 'ServiceEditionVersion'];

/*
 * Hva «rollene» i dataene er for brukeren (se marker_roller()). Rollelisten i Altinn og rollekodene i tjenestenes regler
 * blander roller i Enhetsregisteret med vergemålsområder, brukertyper, tekniske koblinger og koder ingen kan ha.
 * Feltet gruppe skiller dem, så API-et og nettleseren kan vise ekte roller som roller og holde resten utenfor lister,
 * søk, nøkkeltall og «Gis av».
 */
// Koblingstyper og interne maler i Altinn 3 (IsAssignable = false): ingen har dem som rolle.
const TEKNISKE_ROLLER = ['hovedadministrator', 'agent', 'rettighetshaver', 'appstyrt-rettighetshaver', 'supplier'];
// Den interne rollen urn:altinn:role:hovedadministrator samler pakkene den som har tilgangspakken Hovedadministrator,
// kan gi videre. Den er ikke noe som gir pakkene: den tas ut av «roller» på pakkene og blir lista kanGiVidere på pakken.
const HOVEDADMIN = 'hovedadministrator';
// Registreringer i Enhetsregisteret som beskriver forholdet mellom to enheter (konsern, fusjon, adresser …), ikke en
// rolle en person har. 0 pakker og 0 regler i dataene fra desember 2026.
const ER_RELASJONER = ['administrativ-enhet-offentlig-sektor', 'eierkommune', 'felles-registrert-med', 'fisjonsovertaker',
    'foretaksgruppe-med', 'fusjonsovertaker', 'helseforetak', 'hovedenhet', 'hovedforetak', 'ikke-naeringsdrivende-hovedenhet',
    'kirkelig-fellesraad', 'konsern-datter', 'konsern-grunnlag', 'konsern-mor', 'kontorfelleskapmedlem',
    'organisasjonsledd-offentlig-sektor', 'personlige-konkurs', 'regnskapsforeradressat', 'revisoradressat',
    'saerskilt-oppdelt-enhet', 'utleiebygg', 'virksomhet-fellesskap-drifter'];
// Roller for arvinger i Digitalt dødsbo (oed-authz). De står ikke i rollelisten i Altinn, bare i tjenestenes regler.
const DODSBO_ROLLER = [
    'urn:domstolene:digitaltdodsbo:skifteattest' => ['Skifteattest',
        'Arving som har overtatt gjeldsansvaret og fått skifteattest. Kan handle på vegne av dødsboet sammen med de andre arvingene som har skifteattest. Tildeles av tingretten.'],
    'urn:domstolene:digitaltdodsbo:formuesfullmakt' => ['Formuesfullmakt',
        'Arving med formuesfullmakt. Gir innsyn i verdiene i dødsboet. Tildeles av tingretten.'],
    'urn:altinn:digitaltdodsbo:skiftefullmakt:individuell' => ['Skiftefullmakt (individuell)',
        'Fullmakt fra én arving med skifteattest til å handle på vegne av den arvingen i dødsboet. Gis av arvingen i Digitalt dødsbo.'],
    'urn:altinn:digitaltdodsbo:skiftefullmakt:kollektiv' => ['Skiftefullmakt (kollektiv)',
        'Fullmakt fra alle arvingene med skifteattest. Kan handle på vegne av dødsboet alene. Gis av arvingene i Digitalt dødsbo.'],
];
// Andre koder i reglene til Digitalt dødsbo: eldre eller interne koder som ingen tildeles.
const INTERNE_KODER = ['oed', 'oed:proxy', 'urn:altinn:digitaltdodsbo:superadmin'];
// Pakkene mottakeren av rollen Konkursbo administrator får for hvert konkursbo (BankruptcyEstateDelegationService i altinn-auth).
const KONKURSBO_ROLLE = 'innbygger-konkursbo-administrator';
const KONKURSBO_PAKKER = ['hovedadministrator', 'konkursbo-lesetilgang', 'konkursbo-skrivetilgang'];
// Grupper som telles som «Roller» i nøkkeltallene: personroller i Enhetsregisteret, Privatperson og Konkursbo administrator.
const TELLES_SOM_ROLLE = ['er', 'folkeregisteret', 'konkursbo'];
// Grupper som ikke er noe man tildeles eller har (tekniske koblinger og koder i reglene).
const TEKNISKE_GRUPPER = ['teknisk', 'intern-kode', 'ukjent', 'pakkekode'];
const VISNINGSKILDE = [
    'er' => 'Enhetsregisteret', 'er-relasjon' => 'Enhetsregisteret', 'folkeregisteret' => 'Folkeregisteret',
    'konkursbo' => 'Konkursbo (tildeles av bostyrer)', 'vergemal' => 'Vergemålsregisteret (Sivilrettsforvaltningen)',
    'brukertype' => 'Brukertype i Altinn', 'dodsbo' => 'Domstolene / Digitalt dødsbo', 'teknisk' => 'Teknisk kobling i Altinn',
    'intern-kode' => 'Intern kode i tjenestens regler', 'ukjent' => 'Rollekode i tjenestens regler',
    'pakkekode' => 'Rollekode i tjenestens regler',
];
// Rekkefølgen i meta.rollegrupper.
const ROLLEGRUPPER = ['er', 'folkeregisteret', 'konkursbo', 'vergemal', 'brukertype', 'dodsbo', 'er-relasjon', 'teknisk',
    'intern-kode', 'ukjent', 'pakkekode'];
const SUBJEKTTYPE = [
    'org' => 'Tjenesteeier (orgkode)', 'partytype' => 'Partstype', 'access-list' => 'Tilgangsliste',
    'delegation' => 'Delegering', 'identifier-no' => 'Fødselsnummer', 'organizationnumber' => 'Organisasjonsnummer',
    'partyid' => 'Part-id', 'accesspackage' => 'Tilgangspakke', 'rolecode' => 'Rolle',
];
const MANEDER = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november',
    'desember'];
// Rekkefølgen i tjenestepanelet (Tillegg 2 B). Felt som ikke står her, kommer etter, under «Øvrige felt».
const FELTREKKEFOLGE = [
    ['title', 'Tittel'], ['identifier', 'Id'], ['description', 'Beskrivelse'], ['rightDescription', 'Hva tilgangen gir'],
    ['hasCompetentAuthority', 'Tjenesteeier'], ['resourceType', 'Type'], ['status', 'Status'],
    ['availableForType', 'Gjelder for'], ['delegable', 'Kan delegeres enkeltvis'], ['visible', 'Synlig i Altinn'],
    ['accessListMode', 'Tilgangsliste-modus'], ['selfIdentifiedUserEnabled', 'Selvidentifiserte brukere'],
    ['enterpriseUserEnabled', 'Virksomhetsbrukere'], ['isOneTimeConsent', 'Engangssamtykke'], ['homepage', 'Nettside'],
    ['resourceReferences', 'Referanser'], ['contactPoints', 'Kontaktpunkter'], ['keywords', 'Nøkkelord'],
    ['isPartOf', 'Del av'], ['version', 'Versjon'], ['versionId', 'Versjons-id'], ['createdAt', 'Opprettet'],
    ['updatedAt', 'Oppdatert'], ['consentTemplate', 'Samtykkemal'], ['consentText', 'Samtykketekst'],
    ['consentMetadata', 'Samtykkemetadata'],
];
const OVRIGE_ETIKETTER = [
    'authorizationReference' => 'Autorisasjonsreferanse', 'spatial' => 'Geografisk dekning', 'produces' => 'Produserer',
    'thematicAreas' => 'Tematiske områder',
];
const USER_AGENT = 'tilganger.no/1.0 (+https://tilganger.no/kontakt)'; // siden forklarer bruken til dem som eier API-ene; vises også i app.js (BRUKERAGENT)
const SAMTIDIGE = 10; // samtidige kall mot Altinn
const MINSTE_MINNE = 256 * 1024 * 1024; // memory_limit bygget trenger (toppen er rundt 160 MB)
const TOTALTID = 300; // sekunder: øvre grense for ett kall (tjenesteregisteret er rundt 10 MB)
const TEST_ALTINN_MILJO = 'NAVIGATOREN_TEST_ALTINN'; // bare for test, se altinn_url()

/* ---------- hjelpere ---------- */

function slug(?string $t): string
{
    $t = str_replace(['æ', 'ø', 'å'], ['ae', 'o', 'a'], py_lower($t ?? ''));
    $t = trim(preg_replace('/[^a-z0-9]+/u', '-', $t), '-');
    return $t !== '' ? $t : 'ukjent';
}

/** Norsk alfabetisk rekkefølge (æ, ø, å etter z). */
function sorteringsnokkel(?string $t): string
{
    return strtr(py_lower($t ?? ''), ['æ' => '{', 'ø' => '|', 'å' => '}']);
}

function nb(mixed $t): mixed
{
    if (er_dikt($t)) {
        return eller(g($t, 'nb'), g($t, 'nn'), g($t, 'en'), '');
    }
    return eller($t, '');
}

function kort(?string $t, int $maks = 400): string
{
    $t = py_strip(preg_replace('/[' . PY_MELLOMROM . ']+/u', ' ', $t ?? ''));
    if (mb_strlen($t, 'UTF-8') <= $maks) {
        return $t;
    }
    $kutt = mb_substr($t, 0, $maks, 'UTF-8');
    $p = strrpos($kutt, ' ');
    if ($p !== false) {
        $kutt = substr($kutt, 0, $p);
    }
    return rtrim($kutt, ' ,.;:') . ' …';
}

function tom(mixed $v): bool
{
    return $v === null || $v === '' || $v === [] || ($v instanceof stdClass && !get_object_vars($v))
        || (is_string($v) && py_strip($v) === '');
}

const SPRAKNOKLER = ['nb' => 1, 'nn' => 1, 'en' => 1, 'se' => 1, 'nb-no' => 1, 'nn-no' => 1, 'en-gb' => 1, 'en-us' => 1];

/** Rekursivt: språkobjekter ({nb, nn, en …}) blir bokmålsverdien; tomme felt utelates. */
function flat_nb(mixed $v): mixed
{
    if (er_dikt($v)) {
        if (is_array($v)) {
            $bare_sprak = true;
            foreach ($v as $k => $_) {
                if (!isset(SPRAKNOKLER[(string) $k])) {
                    $bare_sprak = false;
                    break;
                }
            }
            if ($bare_sprak) {
                $x = nb($v);
                if (sann($x)) {
                    return $x;
                }
                foreach ($v as $y) {
                    if (sann($y)) {
                        return $y;
                    }
                }
                return '';
            }
        }
        $ut = [];
        foreach ($v instanceof stdClass ? [] : $v as $k => $x) {
            $x = flat_nb($x);
            if (!tom($x)) {
                $ut[$k] = $x;
            }
        }
        // {"0": …} er fortsatt en ordbok i Python, selv om PHP-arrayen ser ut som en liste.
        return $ut && array_is_list($ut) ? new TallDikt($ut) : dikt($ut);
    }
    if (is_array($v)) {
        $ut = [];
        foreach ($v as $x) {
            $y = flat_nb($x);
            if (!tom($y)) {
                $ut[] = $y;
            }
        }
        return $ut;
    }
    return $v;
}

function norsk_dato(mixed $iso): string
{
    // Python-utgaven brukte \d (alle Unicode-sifre); datoene fra Altinn har bare ASCII-sifre.
    if (!is_string($iso) || !preg_match('/^([0-9]{4})-([0-9]{2})-([0-9]{2})/', $iso, $m)) {
        return sann($iso) ? (string) $iso : '';
    }
    // Som MANEDER[int(m) - 1] i Python: måned 00 gir indeks -1 (desember), måned 13–99 stopper bygget (IndexError).
    $i = (int) $m[2] - 1;
    if ($i === -1) {
        $i = 11;
    } elseif ($i > 11) {
        throw new ByggFeil('Ugyldig måned i dato: ' . $iso);
    }
    return sprintf('%d. %s %s', (int) $m[3], MANEDER[$i], $m[1]);
}

/** HTML til ren tekst (entitetene som Pythons html.unescape, se py_html_unescape). */
function html_til_tekst(?string $h): string
{
    $ws = '[' . PY_MELLOMROM . ']';
    $h = preg_replace('#<' . $ws . '*(br|/p|/li|/div|/h[0-9])' . $ws . '*/?>#iu', "\n", $h ?? '');
    $h = preg_replace('#<' . $ws . '*li[^>]*>#iu', '• ', $h);
    $h = py_html_unescape(preg_replace('/<[^>]+>/u', '', $h));
    $ut = [];
    foreach (py_splitlines($h) as $x) {
        if (py_strip($x) !== '') {
            $ut[] = py_strip($x);
        }
    }
    return implode("\n", $ut);
}

/** Tjenesteregisterposten uten referanser til utfasede tjenester (resourceReferences, se UTFASEDE_REFERANSETYPER). */
function uten_utfasede_referanser(mixed $post): mixed
{
    $refs = is_array($post) ? g($post, 'resourceReferences') : null;
    if (!er_liste($refs)) {
        return $post;
    }
    $behold = [];
    foreach ($refs as $r) {
        if (!er_dikt($r) || (g($r, 'referenceSource') !== UTFASET_REFERANSEKILDE
                && !in_array(g($r, 'referenceType'), UTFASEDE_REFERANSETYPER, true))) {
            $behold[] = $r;
        }
    }
    if ($behold) {
        $post['resourceReferences'] = $behold;
    } else {
        unset($post['resourceReferences']);
    }
    return $post;
}

function ja_nei(bool $b): string
{
    return $b ? 'Ja' : 'Nei';
}

function er_lenke(mixed $u): bool
{
    return is_string($u) && preg_match('#^https?://#', $u) === 1 && !str_contains($u, 'schemas.altinn.no');
}

/** dict.get(k, standard) på en verdi som kan være en ordbok eller noe annet. */
function hent_felt(mixed $d, string $k): mixed
{
    return er_dikt($d) ? g($d, $k) : null;
}

function str_eller_tom(mixed $v): string
{
    return sann($v) ? (string) $v : '';
}

/* ---------- henting ---------- */

/** Skriver en linje til stdout (fremdrift) via den oppgitte loggfunksjonen. */
function logg(array $valg, string $tekst): void
{
    ($valg['logg'] ?? static function (string $t): void {
        echo $t, "\n";
    })($tekst);
}

function logg_feil(array $valg, string $tekst): void
{
    ($valg['logg_feil'] ?? static function (string $t): void {
        fwrite(STDERR, $t . "\n");
    })($tekst);
}

/**
 * Adressen et kall faktisk går til. I drift er det alltid adressen selv. Bare for testene: er miljøvariabelen
 * NAVIGATOREN_TEST_ALTINN satt til en lokal adresse (http://127.0.0.1:<port> eller http://localhost:<port>), går alle
 * https-kall dit i stedet, som http://127.0.0.1:<port>/<vert>/<sti> (en falsk Altinn-tjener, se test-trinnvis.php).
 * Andre verdier overses, og miljøvariabelen kan ikke settes fra konfig eller over HTTP.
 */
function altinn_url(string $url): string
{
    static $base = null;
    if ($base === null) {
        $v = getenv(TEST_ALTINN_MILJO);
        $base = is_string($v) && preg_match('~^http://(?:127\.0\.0\.1|localhost):[0-9]{2,5}\z~', $v) ? $v : '';
    }
    if ($base !== '' && preg_match('~^https://([A-Za-z0-9.-]+)(/.*)?\z~s', $url, $m)) {
        return $base . '/' . $m[1] . ($m[2] ?? '/');
    }
    return $url;
}

/**
 * Henter mange adresser med curl_multi, høyst SAMTIDIGE om gangen, og gir svarene tilbake i samme rekkefølge.
 * Hver jobb: ['url' => …, 'type' => 'json'|'ikon', 'forsok' => n, 'tidsavbrudd' => sekunder].
 * JSON (som get() i Python-utgaven): 4 forsøk (policy-reglene 3) med 1,5·n sekunders pause, 400/404 gir null med
 * en gang, tom kropp gir [], ugyldig JSON, nettfeil og andre HTTP-feil (også 401/403: sperret, ikke «finnes ikke») prøves på nytt. Ikon: ett forsøk, data-URI eller ''.
 * 429 (struping): pausen følger Retry-After (høyst 60 s), og antallet samtidige kall halveres (ned til 2).
 * $harde får [url, feil] for hvert kall som feilet for godt av andre grunner enn et legitimt «finnes ikke»
 * (nettfeil, tidsavbrudd, 5xx, 401, 403, 429, ugyldig JSON). hent_alt() avbryter bygget når noen slike finnes, så en delvis
 * henting aldri erstatter gode data.
 * Valgfritt for trinnvis oppdatering: jobben kan ha 'totaltid' (øvre grense for hele kallet, ellers TOTALTID) og
 * 'raa' => true (svaret gis som tekst, '' for tom kropp, etter at JSON-en er sjekket; null som ellers for 400 og 404).
 * Med $valg['frist'] (microtime) startes ingen kall etter fristen, og heller ingen nye forsøk; jobbene som da ikke er
 * ferdige, står i $utsatt (indeksene) og har null i svaret. Kall som allerede går, får gå ferdig (høyst totaltid).
 * Med 'kropp' (JSON) sendes kallet som POST.
 * Type 'policy' henter policyfilen (XACML) og gir {"<type>:<verdi>": [handlinger]} med sikkerhetsnivåene (policy_fra_xacml()).
 * Gir den 5xx i siste forsøk (eller det siste før fristen), eller kan den ikke leses, hentes reglene fra 'reserve'
 * (policy/rules, JSON uten nivåene). Svarer heller ikke den, gjelder feilen som ellers. policy/rules kan ikke være førstevalget: det svarer
 * fast med feil 500 for rundt 100 tjenester.
 * Med $valg['slutt'] (microtime) i tillegg: ingen kall får vare forbi dette tidspunktet, heller ikke et nytt forsøk som
 * startet før fristen. Et kall som blir kuttet av slutt (eller ikke rekker å starte), står i $utsatt, ikke i $harde.
 */
function hent_mange(array $jobber, array $valg, int $samtidige = SAMTIDIGE, ?callable $fremdrift = null, ?array &$harde = null,
    ?array &$utsatt = null): array
{
    $harde = [];
    $utsatt = [];
    $frist = isset($valg['frist']) ? (float) $valg['frist'] : null;
    $slutt = isset($valg['slutt']) ? (float) $valg['slutt'] : null;
    $svar = array_fill(0, count($jobber), null);
    if (!$jobber) {
        return $svar;
    }
    $mh = curl_multi_init();
    $ko = []; // [indeks, ikke-før-tid, forsøk-nr]
    foreach (array_keys($jobber) as $i) {
        $ko[] = [$i, 0.0, 0];
    }
    $aktive = []; // (int) handle-id → [handle, indeks, forsøk-nr, kuttet av slutt]
    $ferdige = 0;
    $reserve = []; // indeks → true mens reserven prøves
    $viaReserve = 0;
    $venteTid = []; // (int) handle-id → Retry-After i sekunder
    $start = static function (int $i, int $n) use ($jobber, $mh, $slutt, &$reserve, &$aktive, &$venteTid, &$utsatt): void {
        $j = $jobber[$i];
        // Øvre grense for hele kallet i millisekunder; med 'slutt' aldri forbi det tidspunktet.
        $grense = (int) (($j['totaltid'] ?? TOTALTID) * 1000);
        $kuttet = false;
        if ($slutt !== null) {
            $igjen = (int) (($slutt - microtime(true)) * 1000);
            if ($igjen < 1000) {
                $utsatt[] = $i; // rekker ikke et kall før slutt: tas i neste ping
                return;
            }
            if ($igjen < $grense) {
                [$grense, $kuttet] = [$igjen, true];
            }
        }
        $url = empty($reserve[$i]) ? $j['url'] : $j['reserve'];
        kallteller($url);
        $ch = curl_init(altinn_url($url));
        $id = spl_object_id($ch);
        unset($venteTid[$id]);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_MAXREDIRS => 10,
            CURLOPT_HTTPHEADER => ['User-Agent: ' . USER_AGENT, 'Accept: ' . ($j['type'] === 'policy' ? '*/*' : 'application/json'), ...(isset($j['sprak']) ? ['Accept-Language: ' . $j['sprak']] : [])],
            // '' = curl ber om alle komprimeringer den kan pakke ut (gzip, br …) og pakker ut selv; svaret blir det samme.
            CURLOPT_ENCODING => '',
            // urllib sitt tidsavbrudd gjelder hver nettoperasjon: tilkobling, og stillstand under lesing.
            CURLOPT_CONNECTTIMEOUT => $j['tidsavbrudd'],
            CURLOPT_LOW_SPEED_LIMIT => 1,
            CURLOPT_LOW_SPEED_TIME => $j['tidsavbrudd'],
            // I tillegg en øvre grense for hele kallet, så et svar som drypper inn ikke kan holde jobben (og låsen) for alltid.
            CURLOPT_TIMEOUT_MS => $grense,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS | CURLPROTO_HTTP,
            CURLOPT_HEADERFUNCTION => static function ($ch, string $linje) use (&$venteTid, $id): int {
                if (preg_match('/^Retry-After:\s*([0-9]{1,6})\s*$/i', $linje, $m)) {
                    $venteTid[$id] = (int) $m[1];
                }
                return strlen($linje);
            },
        ]);
        if (isset($j['kropp'])) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, $j['kropp']);
            curl_setopt($ch, CURLOPT_HTTPHEADER, ['User-Agent: ' . USER_AGENT, 'Accept: application/json', 'Content-Type: application/json']);
        }
        curl_multi_add_handle($mh, $ch);
        $aktive[spl_object_id($ch)] = [$ch, $i, $n, $kuttet];
    };
    while ($ko || $aktive) {
        $na = microtime(true);
        if ($frist !== null && $na >= $frist && $ko) {
            // Fristen er nådd: ingen nye kall. Det som står i køen, tas i neste runde (neste ping).
            foreach ($ko as [$i]) {
                $utsatt[] = $i;
            }
            $ko = [];
        }
        if (!$ko && !$aktive) {
            break;
        }
        // start nye kall så lenge det er ledig kapasitet og jobber som har ventet lenge nok
        foreach ($ko as $p => [$i, $ikkeFor, $n]) {
            if (count($aktive) >= $samtidige) {
                break;
            }
            if ($ikkeFor <= $na) {
                unset($ko[$p]);
                $start($i, $n);
            }
        }
        if (!$ko && !$aktive) {
            break; // det som var igjen, rakk ikke å starte før slutt (står i $utsatt)
        }
        if (!$aktive) {
            $neste = min(array_map(static fn($x) => $x[1], $ko));
            if ($frist !== null) {
                $neste = min($neste, $frist);
            }
            usleep((int) max(10000, ($neste - microtime(true)) * 1e6));
            continue;
        }
        do {
            $st = curl_multi_exec($mh, $kjorer);
        } while ($st === CURLM_CALL_MULTI_PERFORM);
        while ($info = curl_multi_info_read($mh)) {
            $ch = $info['handle'];
            $id = spl_object_id($ch);
            [, $i, $n, $kuttet] = $aktive[$id];
            unset($aktive[$id]);
            $retryAfter = $venteTid[$id] ?? null;
            unset($venteTid[$id]);
            $j = $jobber[$i];
            $raa = !empty($j['raa']);
            $kode = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
            $kropp = curl_multi_getcontent($ch);
            $feil = $info['result'] !== CURLE_OK ? curl_error($ch) : '';
            curl_multi_remove_handle($mh, $ch);
            curl_close($ch);
            if ($kuttet && $info['result'] === CURLE_OPERATION_TIMEDOUT) {
                $utsatt[] = $i; // kuttet av slutt, ikke av Altinn: prøves igjen i neste ping uten å telle som feil
                continue;
            }
            if ($j['type'] === 'ikon') {
                if ($feil === '' && $kode >= 200 && $kode < 300 && is_string($kropp)) {
                    $svar[$i] = (!str_contains(substr($kropp, 0, 400), '<svg') || strlen($kropp) > 20000)
                        ? '' : 'data:image/svg+xml;base64,' . base64_encode($kropp);
                } else {
                    $f = $feil !== '' ? $feil : 'HTTP Error ' . $kode;
                    logg_feil($valg, 'Fant ikke ikon: ' . $j['url'] . ' ' . $f);
                    $svar[$i] = '';
                    // Et ikon som ikke finnes (4xx) gir tomt ikon som før; nettfeil, 5xx og 429 regnes som feilet henting.
                    if ($feil !== '' || $kode >= 500 || $kode === 429 || $kode < 400) {
                        $harde[] = [$j['url'], $f, $i];
                    }
                }
                continue;
            }
            $ok = false;
            $xacml = $j['type'] === 'policy' && empty($reserve[$i]) && $feil === '' && $kode === 200 ? policy_fra_xacml((string) $kropp) : null;
            if ($xacml !== null) {
                $svar[$i] = $xacml;
                $ok = true;
            } elseif (!empty($reserve[$i])) {
                $liste = $feil === '' && $kode === 200 ? json_decode((string) $kropp, true) : null;
                if (er_liste($liste)) {
                    $svar[$i] = regler_fra_policy($liste);
                    $viaReserve++;
                    $fremdrift && $fremdrift(++$ferdige);
                    continue;
                }
                unset($reserve[$i]);
                $feil = 'policyfilen kunne ikke leses, og policy/rules svarte ikke';
            } elseif ($feil === '' && $j['type'] === 'policy' && ($kode === 200 || ($kode >= 500 && ($n + 1 >= $j['forsok']
                || ($frist !== null && microtime(true) + 1.5 * ($n + 1) >= $frist))))) {
                $reserve[$i] = true;
                $ko[] = [$i, 0.0, $n];
                continue;
            } elseif ($feil === '' && $kode >= 200 && $kode < 300) {
                if (trim((string) $kropp, " \t\n\r\x0b\x0c") === '') {
                    $svar[$i] = $raa ? '' : [];
                    $ok = true;
                } else {
                    try {
                        $svar[$i] = json_les((string) $kropp);
                        if ($raa) {
                            $svar[$i] = (string) $kropp; // sjekket; tolkes på nytt med dekod_svar() når det brukes
                        }
                        $ok = true;
                    } catch (\JsonException $e) {
                        $feil = 'ugyldig JSON: ' . $e->getMessage();
                    }
                }
            } elseif ($feil === '' && in_array($kode, [400, 404], true)) {
                $svar[$i] = null; // nytter ikke å prøve igjen
                $ok = true;
            } elseif ($feil === '') {
                $feil = 'HTTP Error ' . $kode;
            }
            if ($ok) {
                $fremdrift && $fremdrift(++$ferdige);
                continue;
            }
            $pause = 1.5 * ($n + 1);
            if ($kode === 429) {
                $pause = max($pause, min((float) ($retryAfter ?? 0), 60.0));
                $samtidige = max(2, intdiv($samtidige, 2));
            }
            if ($n + 1 < $j['forsok'] && $frist !== null && microtime(true) + $pause >= $frist) {
                $utsatt[] = $i; // nytt forsøk først i neste ping
            } elseif ($n + 1 < $j['forsok']) {
                $ko[] = [$i, microtime(true) + $pause, $n + 1];
            } else {
                logg_feil($valg, 'Feil ved henting: ' . $j['url'] . ' ' . $feil);
                $svar[$i] = null;
                $harde[] = [$j['url'], $feil, $i];
                $fremdrift && $fremdrift(++$ferdige);
            }
        }
        if ($aktive && curl_multi_select($mh, 0.2) === -1) {
            usleep(20000);
        }
    }
    curl_multi_close($mh);
    if ($viaReserve) {
        logg($valg, sprintf('Reglene for %d tjenester er lest fra policy/rules (policyfilen kunne ikke leses), uten sikkerhetsnivå.', $viaReserve));
    }
    sort($utsatt);
    return $svar;
}

/** Teller kallene til Altinn (også nye forsøk) per kategori. Uten $url gir den tallene og begynner på nytt. */
function kallteller(?string $url = null): array
{
    static $n = [];
    if ($url === null) {
        [$ut, $n] = [$n, []];
        return $ut;
    }
    $kat = match (true) {
        str_starts_with($url, AM . 'accesspackages/package/'), $url === RR . 'bysubjects' => 'pakker',
        str_starts_with($url, AM . 'roles/') => 'roller',
        str_ends_with($url, '/policy'), str_ends_with($url, '/policy/rules') => 'regler',
        str_starts_with($url, AM), str_starts_with($url, RR) => 'lister',
        default => 'ikoner',
    };
    $n[$kat] = ($n[$kat] ?? 0) + 1;
    return $n;
}

/** Tolker et svar fra hent_mange med 'raa' => true slik hent_mange ellers ville gjort: null, '' (tom kropp) gir [], ellers JSON. */
function dekod_svar(?string $raa): mixed
{
    if ($raa === null) {
        return null;
    }
    return $raa === '' ? [] : json_les($raa);
}

function get(string $url, array $valg, int $forsok = 4, ?array &$harde = null): mixed
{
    return hent_mange([['url' => $url, 'type' => 'json', 'forsok' => $forsok, 'tidsavbrudd' => 60]], $valg, SAMTIDIGE, null, $harde)[0];
}

/** Stopper bygget hvis noen kall feilet for godt (se hent_mange): en delvis henting skal aldri skrives. */
function krev_alle(array $harde, string $hva): void
{
    if ($harde) {
        $eks = array_map(static fn($x) => $x[0] . ' (' . $x[1] . ')', array_slice($harde, 0, 3));
        throw new ByggFeil(sprintf('%d kall for %s feilet (f.eks. %s). Ingenting er skrevet.', count($harde), $hva, implode('; ', $eks)));
    }
}

/**
 * Policyfilen (XACML) på samme form som svaret fra policy/rules, eller null når den ikke kan leses.
 * Gir en regel flere grupper (AnyOf) med subjekter, tas bare den siste med, som i policy/rules.
 */
function regler_fra_xacml(string $xml): ?array
{
    if (!function_exists('simplexml_load_string')) {
        return null; // PHP uten utvidelsen xml: policy/rules brukes
    }
    $dok = @simplexml_load_string($xml, \SimpleXMLElement::class, LIBXML_NONET, 'urn:oasis:names:tc:xacml:3.0:core:schema:wd-17');
    if ($dok === false || $dok->getName() !== 'Policy') {
        return null;
    }
    $ut = [];
    foreach ($dok->Rule as $regel) {
        if ((string) $regel->attributes()['Effect'] !== 'Permit') {
            continue;
        }
        $subjekter = [];
        $handlinger = [];
        foreach ($regel->Target->AnyOf ?? [] as $gruppe) {
            $s = [];
            $h = [];
            foreach ($gruppe->AllOf as $alle) {
                $sammen = [];
                foreach ($alle->Match as $m) {
                    $a = $m->AttributeDesignator->attributes();
                    $verdi = trim((string) $m->AttributeValue);
                    if (str_ends_with((string) $a['Category'], ':access-subject')) {
                        $sammen[] = ['type' => (string) $a['AttributeId'], 'value' => $verdi];
                    } elseif (str_ends_with((string) $a['Category'], ':action')) {
                        $h[] = $verdi;
                    }
                }
                if ($sammen) {
                    $s[] = $sammen;
                }
            }
            $subjekter = $s ?: $subjekter;
            $handlinger = $h ?: $handlinger;
        }
        foreach ($subjekter as $s) {
            foreach ($handlinger as $h) {
                $ut[] = ['action' => ['value' => $h], 'subject' => $s];
            }
        }
    }
    return $ut;
}

/**
 * Policyfilen som {"<type>:<verdi>": [handlinger]}, med kravene til sikkerhetsnivå i samme form: "niva:bruker" => ["4"],
 * "niva:eier" (tjenesteeierens egne systemer) og "niva:system" (eget unntak for systembrukere). null når filen ikke kan leses.
 */
function policy_fra_xacml(string $xml): ?array
{
    $liste = regler_fra_xacml($xml);
    if ($liste === null) {
        return null;
    }
    $ut = regler_fra_policy($liste);
    $dok = simplexml_load_string($xml, \SimpleXMLElement::class, LIBXML_NONET, 'urn:oasis:names:tc:xacml:3.0:core:schema:wd-17');
    foreach ($dok->ObligationExpressions->ObligationExpression ?? [] as $o) {
        foreach ($o->AttributeAssignmentExpression as $a) {
            $hvem = NIVAER[(string) $a->attributes()['Category']] ?? null;
            $n = trim((string) $a->AttributeValue);
            if ($hvem !== null && preg_match('/^[0-4]\z/', $n)) {
                $ut['niva:' . $hvem] = [$n];
            }
        }
    }
    return $ut;
}

/** Gjør policy/rules-svaret om til {"<type>:<verdi>": [handlinger]}. */
function regler_fra_policy(mixed $liste): array
{
    $m = [];
    foreach (is_array($liste) ? $liste : [] as $regel) {
        $a = (string) eller(g(eller(g($regel, 'action'), []), 'value'), '');
        foreach (eller(g($regel, 'subject'), []) as $s) {
            $typ = explode(':', (string) eller(g($s, 'type'), ''));
            $k = end($typ) . ':' . eller(g($s, 'value'), '');
            $m[$k][$a] = true;
        }
    }
    $ut = [];
    foreach ($m as $k => $v) {
        $ut[(string) $k] = sortert(array_keys($v));
    }
    return $ut;
}

/* Sammenstillingen av rådataene er delt i små funksjoner, så samlet henting (hent_alt()) og trinnvis henting
   (trinnvis.php) bruker nøyaktig den samme koden og gir byte-like datafiler. */

/** Alle pakker i eksporten, i rekkefølge: [[gruppe, område, pakke], …]. */
function pakkeliste(mixed $export): array
{
    $pk = [];
    foreach (is_array($export) ? $export : [] as $g_) {
        foreach (eller(g($g_, 'areas'), []) as $a) {
            foreach (eller(g($a, 'packages'), []) as $p) {
                $pk[] = [$g_, $a, $p];
            }
        }
    }
    return $pk;
}

/** Adressene for «tjenester per pakke» og «pakker per rolle». */
function pakke_url(array $t): string
{
    return AM . 'accesspackages/package/' . $t[2]['id'] . '/resources';
}

function rolle_url(array $r): string
{
    return AM . 'roles/' . $r['id'] . '/packages?variant=' . VARIANT;
}

function regel_url(int|string $id): string
{
    return RR . rawurlencode((string) $id) . '/policy';
}

/** Skriver JSON (eller tekst) atomisk med rettighet 0600. */
function trinn_skriv(string $fil, string $innhold): void
{
    $tmp = $fil . '.' . getmypid() . '.tmp';
    if (@file_put_contents($tmp, $innhold) === false) {
        @unlink($tmp);
        throw new ByggFeil('Kan ikke skrive ' . basename($fil) . ' (full disk eller manglende rettigheter?)');
    }
    @chmod($tmp, 0600);
    if (!@rename($tmp, $fil)) {
        @unlink($tmp);
        throw new ByggFeil('Kan ikke flytte ' . basename($fil) . ' på plass.');
    }
}

/** Avtrykk av hver post i tjenesteregisteret: endres posten, hentes reglene for tjenesten på nytt. */
function avtrykk(array $rlist): array
{
    $ut = [];
    foreach ($rlist as $r) {
        $ut[(string) $r['identifier']] = md5((string) json_encode($r));
    }
    return $ut;
}

/** Lagrer svarene fra en vellykket kjøring, så neste endringssjekk bare trenger å hente det som er endret. */
function lagre_regellager(string $fil, array $altinn, array $rules, array $rlist, array $extra): void
{
    $json = static fn(mixed $v): string => json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    trinn_skriv($fil, $json(['hentet' => $altinn['fetched'], 'avtrykk' => (object) avtrykk($rlist), 'regler' => (object) $rules,
        'uten' => array_values(array_filter(sorterte_nokler($altinn['resources']), static fn($id) => !isset($rules[$id]))), // ingen policy
        // Pakker og roller som tekst, slik svarene fra Altinn også lagres i trinnvis henting. Av rollene brukes bare pakkenes urn.
        'pakkeurner' => array_column($altinn['packages'], 'urn'),
        'pakker' => (object) array_map(json_skriv(...), $extra),
        'roller' => (object) array_map(static fn($pk) => $json(array_map(static fn($u) => ['urn' => $u], $pk)), array_column($altinn['roles'], 'pk', 'id')),
        'ikoner' => (object) array_filter(array_column($altinn['areas'], 'icon', 'iconUrl'))]));
}

/** Avtrykk av svarene i de samme kategoriene som kallteller(). Rekkefølgen i et svar har ikke noe å si. */
function svaravtrykk(array $altinn, array $rules, array $rlist): array
{
    $m = static fn(mixed $v): string => md5((string) json_encode($v));
    $ut = ['lister' => [], 'pakker' => [], 'roller' => [], 'ikoner' => array_map($m, array_column($altinn['areas'], 'icon', 'iconUrl')), 'regler' => []];
    foreach (avtrykk($rlist) as $id => $a) {
        $ut['lister']["tjeneste:$id"] = $a;
    }
    foreach ($altinn['packages'] as $p) {
        $ut['lister']['pakke:' . $p['id']] = $m(array_diff_key($p, ['res' => 1]));
        $ut['pakker'][$p['id']] = $m(sortert($p['res']));
    }
    foreach ($altinn['roles'] as $r) {
        $ut['lister']['rolle:' . $r['id']] = $m(array_diff_key($r, ['pk' => 1]));
        $ut['roller'][$r['id']] = $m(sortert($r['pk']));
    }
    foreach ($rules as $id => $r) {
        $r = array_map(sortert(...), (array) $r);
        ksort($r);
        $ut['regler'][$id] = $m($r);
    }
    return $ut;
}

/** Treff per kategori: svar som er nye, borte eller annerledes enn i forrige kjøring. null når det ikke finnes noen forrige. */
function treff(array $ny, mixed $for): ?array
{
    if (!is_array($for)) {
        return null;
    }
    foreach ($ny as $kat => $a) {
        $ny[$kat] = count(array_diff_assoc($a, $for[$kat] ?? [])) + count(array_diff_key($for[$kat] ?? [], $a));
    }
    return $ny;
}

function les_regellager(string $fil): ?array
{
    $l = json_decode((string) @file_get_contents($fil), true);
    return is_array($l) && is_array($l['regler'] ?? null) && is_array($l['avtrykk'] ?? null) ? $l : null;
}

/**
 * Endringssjekk: svarene fra forrige kjøring, med det som står i Altinns liste over endrede koblinger (resource/updated)
 * siden da i 'endret' (urn → true, både tjenester og pakker), og pakkene som har fått andre tjenester. Mangler lageret eller listen, er svaret null, og da hentes alt.
 */
function endringer_siden(string $fil, array $valg): ?array
{
    $l = les_regellager($fil);
    $siden = $l ? strtotime((string) ($l['hentet'] ?? '')) : false;
    if ($siden === false) {
        logg($valg, 'Endringssjekk: ingen lagrede svar; henter alt.');
        return null;
    }
    $l['endret'] = [];
    // En time ekstra bakover: Altinns svar kan være mellomlagret.
    $url = RR . 'updated?limit=1000&since=' . gmdate('Y-m-d\TH:i:s\Z', $siden - 3600);
    for ($side = 0; $url !== null; $side++) {
        $svar = $side < 50 && str_starts_with($url, RR) ? get($url, $valg) : null;
        if (!er_liste(g($svar, 'data'))) {
            logg($valg, 'Endringssjekk: listen over endringer kunne ikke hentes; henter alt.');
            return null;
        }
        foreach (g($svar, 'data') as $x) {
            $l['endret'][(string) g($x, 'resourceUrn')] = $l['endret'][(string) g($x, 'subjectUrn')] = true;
        }
        $url = g(g($svar, 'links'), 'next');
    }
    $l['endret'] += endrede_pakker($l, $valg);
    return $l;
}

/**
 * Pakkene som har andre tjenester enn sist, urn → true. Ett samlet oppslag (resource/bysubjects) i stedet for ett kall per
 * pakke; det gir bare id-ene, så de endrede pakkene hentes enkeltvis etterpå. Svarer det ikke, gjelder listen over endringer.
 */
function endrede_pakker(array $l, array $valg): array
{
    if (count($l['pakkeurner'] ?? []) !== count($l['pakker'] ?? [])) {
        return []; // lagret av en eldre utgave
    }
    $svar = hent_mange([['url' => RR . 'bysubjects', 'kropp' => (string) json_encode($l['pakkeurner']), 'type' => 'json', 'forsok' => 2, 'tidsavbrudd' => 60]], $valg)[0];
    if (!er_liste(g($svar, 'data'))) {
        logg($valg, 'Merk: det samlede oppslaget for pakkene kunne ikke hentes; bruker bare listen over endringer.');
        return [];
    }
    $na = [];
    foreach ($svar['data'] as $x) {
        $na[$x['subject']['urn']] = array_column($x['resources'], 'value');
    }
    $endret = [];
    foreach (array_combine($l['pakkeurner'], $l['pakker']) as $urn => $tekst) {
        $R = [];
        if (sortert(array_unique(legg_til_pakketjenester($R, dekod_svar($tekst)))) !== sortert(array_unique($na[$urn] ?? []))) {
            $endret[$urn] = true;
        }
    }
    logg($valg, sprintf('Endringssjekk: %d av %d pakker har fått andre tjenester.', count($endret), count($l['pakker'])));
    return $endret;
}

/**
 * Reglene som ikke er endret siden forrige kjøring ($l fra endringer_siden()), {id: regler, eller null uten policy}. En
 * tjeneste er endret når posten i tjenesteregisteret er en annen, eller når den står i listen over endringer. Endres bare
 * handlingene i en policy, fanger den fulle hentingen kl. 04 det opp.
 */
function uendrede_regler(?array $l, array $ids, array $rlist, array $valg): array
{
    if (!$l) {
        return [];
    }
    $na = avtrykk($rlist);
    $kjente = $l['regler'] + array_fill_keys($l['uten'] ?? [], null);
    $ut = [];
    foreach ($ids as $id) {
        if (array_key_exists($id, $kjente) && !isset($l['endret']['urn:altinn:resource:' . $id]) && ($l['avtrykk'][$id] ?? '') === ($na[$id] ?? '')) {
            $ut[$id] = $kjente[$id];
        }
    }
    logg($valg, sprintf('Endringssjekk: henter reglene for %d av %d tjenester på nytt.', count($ids) - count($ut), count($ids)));
    return $ut;
}

/**
 * Svarene som ikke er endret siden forrige kjøring, indeks → svar for pakkene ($pk), rollene og ikonene. Altinn sier ikke fra
 * når en rolle får andre pakker eller et ikon tegnes om på samme adresse; rollene hentes derfor i rollesjekken, og alt
 * kl. 04. Er det kommet en ny pakke eller tatt bort en, hentes alle rollene.
 */
function uendrede_lister(?array $l, array $pk, array $roles, array $ikonurler): array
{
    $ut = ['pakker' => [], 'roller' => [], 'ikoner' => []];
    if (!isset($l['pakker'], $l['roller'], $l['ikoner'], $l['pakkeurner'])) {
        return $ut;
    }
    foreach ($pk as $n => [, , $p]) {
        if (isset($l['pakker'][$p['id']]) && !isset($l['endret'][$p['urn']])) {
            $ut['pakker'][$n] = $l['pakker'][$p['id']];
        }
    }
    if (sortert(array_map(static fn($t) => $t[2]['urn'], $pk)) === sortert($l['pakkeurner'])) {
        foreach ($roles as $n => $r) {
            if (isset($l['roller'][$r['id']])) {
                $ut['roller'][$n] = $l['roller'][$r['id']];
            }
        }
    }
    foreach ($ikonurler as $n => $u) {
        if (isset($l['ikoner'][$u])) {
            $ut['ikoner'][$n] = $l['ikoner'][$u];
        }
    }
    return $ut;
}

/** Som hent_mange(), men bare for jobbene som ikke har et svar i $kjente (indeks → svar). */
function hent_resten(array $jobber, array $kjente, array $valg, ?array &$harde): array
{
    $resten = array_diff_key($jobber, $kjente);
    return $kjente + array_combine(array_keys($resten), hent_mange(array_values($resten), $valg, SAMTIDIGE, null, $harde));
}

/** Fullmaktsområdene i første rekkefølge (uten ikon). */
function omrader_fra(array $pk): array
{
    $areas = [];
    $sett = [];
    foreach ($pk as [$g_, $a]) {
        $key = $g_['name'] . '|' . $a['name'];
        if (!isset($sett[$key])) {
            $sett[$key] = true;
            $areas[] = ['k' => $key, 'group' => $g_['name'], 'gtype' => eller(g($g_, 'type'), ''), 'name' => $a['name'],
                'desc' => eller(g($a, 'description'), ''), 'iconUrl' => eller(g($a, 'iconUrl'), '')];
        }
    }
    return $areas;
}

/** Ikonene som skal hentes: [jobber, plass (område-indeks → jobb-indeks)]. */
function ikonjobber(array $areas): array
{
    $jobber = [];
    $plass = [];
    foreach ($areas as $i => $ar) {
        $u = $ar['iconUrl'];
        if (is_string($u) && str_starts_with($u, 'https://')) {
            $plass[$i] = count($jobber);
            $jobber[] = ['url' => $u, 'type' => 'ikon', 'forsok' => 1, 'tidsavbrudd' => 30];
        }
    }
    return [$jobber, $plass];
}

/** Tjeneste-id-ene i ressurslisten, i rekkefølge (lagres av trinnvis henting, så regel_ider() slipper hele lista). */
function ressurs_ider(array $rlist): array
{
    return array_map(static fn($r) => $r['identifier'], $rlist);
}

/** Legger tjenestene fra pakke-API-et som ikke står i ressurslisten, til $R (samme regel i begge hentemåtene). */
function legg_til_pakketjenester(array &$R, mixed $res, ?callable $verdi = null): array
{
    $ids = [];
    foreach (sann($res) ? $res : [] as $s) {
        $rid = eller(g($s, 'refId'), g($s, 'id'));
        $ids[] = $rid;
        if (!array_key_exists((string) $rid, $R)) {
            $R[$rid] = $verdi ? $verdi($s, $rid) : true;
        }
    }
    return $ids;
}

/** Tjenestene det hentes policy-regler for, sortert: ressurslisten og tjenestene fra pakke-API-et ($pres[n] for $pk[n]). */
function regel_ider(array $rlist_ider, array $pres): array
{
    $R = [];
    foreach ($rlist_ider as $id) {
        $R[$id] = true;
    }
    foreach ($pres as $res) {
        legg_til_pakketjenester($R, $res);
    }
    return sorterte_nokler($R);
}

/** Sammenstiller pakkene: [R (tjenester), areas, packages, extra]. $pres[n] er svaret for $pk[n]. */
function sett_sammen_pakker(array $rlist, array $pk, array $pres): array
{
    $R = [];
    foreach ($rlist as $r) {
        $R[$r['identifier']] = [nb(g($r, 'title')), nb(g(eller(g($r, 'hasCompetentAuthority'), []), 'name')), eller(g($r, 'resourceType'), '')];
    }
    $areas = omrader_fra($pk);
    $packages = [];
    $extra = [];
    foreach ($pk as $n => [$g_, $a, $p]) {
        $res = $pres[$n];
        $key = $g_['name'] . '|' . $a['name'];
        $ids = legg_til_pakketjenester($R, $res, static fn($s, $rid) => [eller(g($s, 'name'), $rid),
            eller(g(eller(g($s, 'provider'), []), 'name'), ''), eller(g(eller(g($s, 'type'), []), 'name'), '')]);
        $extra[$p['id']] = sann($res) ? $res : [];
        $packages[] = ['id' => $p['id'], 'urn' => $p['urn'], 'name' => $p['name'], 'desc' => eller(g($p, 'description'), ''), 'area' => $key,
            'deleg' => sann(g($p, 'isDelegable')), 'assign' => sann(g($p, 'isAssignable')), 'res' => $ids];
    }
    return [$R, $areas, $packages, $extra];
}

/** Setter inn ikonene (svarene fra ikonjobber()) i områdene. */
function sett_inn_ikoner(array $areas, array $plass, array $ikoner): array
{
    foreach ($areas as $i => $ar) {
        $areas[$i]['icon'] = isset($plass[$i]) ? $ikoner[$plass[$i]] : '';
    }
    return $areas;
}

/** Rollene med pakkene sine. $rpk[n] er svaret for $roles[n]. */
function sett_sammen_roller(array $roles, array $rpk): array
{
    $outroles = [];
    foreach ($roles as $n => $r) {
        $ps = $rpk[$n];
        $pkurn = [];
        foreach (sann($ps) ? $ps : [] as $x) {
            if (sann(g($x, 'urn'))) {
                $pkurn[] = $x['urn'];
            }
        }
        $outroles[] = ['id' => $r['id'], 'name' => $r['name'], 'code' => eller(g($r, 'code'), ''), 'urn' => eller(g($r, 'urn'), ''),
            'desc' => eller(g($r, 'description'), ''), 'legacy' => eller(g($r, 'legacyRoleCode'), ''),
            'provider' => eller(g(eller(g($r, 'provider'), []), 'name'), ''), 'pk' => $pkurn];
    }
    return $outroles;
}

/** Stopper hvis grunnlaget mangler (som før: pakker og roller må finnes, ressurslisten må være en ikke-tom liste). */
function sjekk_grunnlag(mixed $export, mixed $roles, mixed $rlist): void
{
    if (!sann($export) || !sann($roles)) {
        throw new ByggFeil('Fikk ikke hentet pakker eller roller. Ingenting er skrevet.');
    }
    if (!er_liste($rlist) || !$rlist) {
        // Uten registeret ville alle tjenester mistet beskrivelse og felt; da beholdes heller de gamle dataene.
        throw new ByggFeil('Tjenesteregisteret var tomt eller hadde uventet form. Ingenting er skrevet.');
    }
}

/** Språkene i språkvelgeren utenom bokmål. Navn og beskrivelser på dem står i data/sprak-nn.json og sprak-en.json. */
const SPRAKENE = ['nn', 'en'];

/** Kallene for pakkene og rollene på de andre språkene, i rekkefølgen sprak_svar() venter. */
function sprakjobber(): array
{
    $ut = [];
    foreach (SPRAKENE as $l) {
        foreach (['accesspackages/export', 'roles'] as $sti) {
            $ut[] = ['url' => AM . $sti, 'type' => 'json', 'forsok' => 2, 'tidsavbrudd' => 60, 'sprak' => $l];
        }
    }
    return $ut;
}

/**
 * Det språkfilene trenger fra svarene: språk → ['pakker' => urn → [navn, beskrivelse, områdets navn, områdets beskrivelse],
 * 'roller' => id → [navn, beskrivelse]]. Et språk som ikke ble hentet, mangler; da beholdes de forrige navnene (lag_sprak()).
 */
function sprak_svar(array $svar): array
{
    $ut = [];
    foreach (SPRAKENE as $n => $l) {
        [$export, $roles] = [$svar[2 * $n] ?? null, $svar[2 * $n + 1] ?? null];
        if (!sann($export) || !er_liste($roles) || !$roles) {
            continue;
        }
        $x = ['pakker' => [], 'roller' => []];
        foreach (pakkeliste($export) as [, $a, $p]) {
            $x['pakker'][$p['urn']] = [str_eller_tom(g($p, 'name')), str_eller_tom(g($p, 'description')), str_eller_tom(g($a, 'name')), str_eller_tom(g($a, 'description'))];
        }
        foreach ($roles as $r) {
            $x['roller'][$r['id']] = [str_eller_tom(g($r, 'name')), str_eller_tom(g($r, 'description'))];
        }
        $ut[$l] = $x;
    }
    return $ut;
}

/**
 * data/sprak-<språk>.json: navn og beskrivelser som er annerledes enn på bokmål, per id. API-et legger dem over dataene når
 * siden vises på språket (api/sprak.php). Det som mangler, vises på bokmål.
 *   omrader, pakker, roller: id → [navn, beskrivelse]; eiere: id → navn; tjenester: id → [tittel, beskrivelse, hva tilgangen gir]
 * '' = som på bokmål. $gammel er forrige fil: pakkene, rollene og områdene derfra beholdes når Altinn ikke svarte på språket.
 */
function lag_sprak(string $l, array $data, array $altinn, array $rlist, ?array $gammel): array
{
    $ny = static fn(string $t, ?string $nb): string => ($t = py_strip($t)) !== '' && $t !== '-' && $t !== py_strip((string) $nb) ? $t : '';
    $legg = static function (array &$til, string $id, array $t): void {
        if (array_filter($t, static fn($x) => $x !== '')) {
            $til[$id] = $t;
        }
    };
    $ut = ['omrader' => [], 'pakker' => [], 'roller' => [], 'eiere' => [], 'tjenester' => []];
    $x = $altinn['sprak'][$l] ?? null;
    if ($x === null) {
        foreach (['omrader', 'pakker', 'roller'] as $f) {
            $ut[$f] = is_array($gammel[$f] ?? null) ? $gammel[$f] : [];
        }
    } else {
        $omr = array_column($data['omrader'], null, 'id');
        $brukt = [];
        foreach ($data['pakker'] as $p) {
            $t = $x['pakker'][$p['urn']] ?? null;
            if ($t === null) {
                continue;
            }
            $legg($ut['pakker'], $p['id'], [$ny($t[0], $p['navn']), $ny($t[1], $p['beskrivelse'])]);
            $o = $omr[$p['omrade']];
            $brukt[py_strip($t[2])][$o['id']] = true;
            $legg($ut['omrader'], $o['id'], [$ny($t[2], $o['navn']), $ny($t[3], $o['beskrivelse'])]);
        }
        // Altinn har gitt noen områder et annet områdes navn på nynorsk («Helse og omsorg» heter «Familie og fritid»).
        foreach ($brukt as $ider) {
            if (count($ider) > 1) {
                $ut['omrader'] = array_diff_key($ut['omrader'], $ider);
            }
        }
        $roller = array_column($data['roller'], null, 'id');
        foreach ($altinn['roles'] as $r) {
            $id = py_lower((string) eller(g($r, 'code'), $r['id']));
            $t = $x['roller'][$r['id']] ?? null;
            // Roller med vårt eget navn i dataene (marker_roller()) beholder det.
            if ($t !== null && isset($roller[$id])) {
                $legg($ut['roller'], $id, [$roller[$id]['navn'] === $r['name'] ? $ny($t[0], $r['name']) : '',
                    $roller[$id]['beskrivelse'] === eller(g($r, 'desc'), '') ? $ny($t[1], $roller[$id]['beskrivelse']) : '']);
            }
        }
    }
    $paa = static fn(mixed $v): string => er_dikt($v) && is_string($t = g($v, $l)) ? $t : '';
    $eiere = [];
    foreach ($rlist as $r) {
        $id = (string) $r['identifier'];
        $t = $data['tjenester'][$id] ?? null;
        if ($t === null) {
            continue;
        }
        [$b, $h] = [g($r, 'description'), g($r, 'rightDescription')];
        $legg($ut['tjenester'], $id, [$ny($paa(g($r, 'title')), $t['tittel']), $ny($paa($b), (string) nb($b)), $ny($paa($h), (string) nb($h))]);
        $navn = $ny($paa(g(eller(g($r, 'hasCompetentAuthority'), []), 'name')), $t['eier']);
        if ($navn !== '' && $t['eierId'] !== null) {
            $eiere[$t['eierId']][$navn] = ($eiere[$t['eierId']][$navn] ?? 0) + 1;
        }
    }
    foreach ($eiere as $id => $navn) {
        arsort($navn);
        $ut['eiere'][$id] = (string) array_key_first($navn);
    }
    return array_map(static fn($x) => dikt($x), $ut);
}

/** Henter alt fra Altinns åpne API-er. Gir [altinn, rules, rlist, extra]. */
function hent_alt(?string $lagre, array $valg): array
{
    logg($valg, 'Henter tilgangspakker …');
    $export = get(AM . 'accesspackages/export', $valg);
    logg($valg, 'Henter roller …');
    $roles = get(AM . 'roles', $valg);
    logg($valg, 'Henter tjenesteregisteret …');
    $rlist = get(RR . 'resourcelist', $valg, 4, $harde);
    // Samme rekkefølge som før: manglende pakker eller roller først, så feilede kall, så formen på registeret.
    if (!sann($export) || !sann($roles)) {
        sjekk_grunnlag($export, $roles, $rlist);
    }
    krev_alle($harde, 'tjenesteregisteret');
    sjekk_grunnlag($export, $roles, $rlist);
    $pk = pakkeliste($export);
    [$jobber, $plass] = ikonjobber(omrader_fra($pk));
    $lager = empty($valg['bare_endringer']) ? null : endringer_siden($valg['regellager'], $valg);
    if ($lager && !empty($valg['alle_roller'])) {
        $lager['roller'] = [];
    }
    $kjent = uendrede_lister($lager, $pk, $roles, array_column($jobber, 'url'));
    logg($valg, 'Henter tjenester per pakke …');
    $pres = hent_resten(array_map(static fn($t) => ['url' => pakke_url($t), 'type' => 'json', 'forsok' => 4, 'tidsavbrudd' => 60], $pk),
        array_map(dekod_svar(...), $kjent['pakker']), $valg, $harde);
    krev_alle($harde, 'tjenester per pakke');
    logg($valg, 'Henter pakker per rolle …');
    $rpk = hent_resten(array_map(static fn($r) => ['url' => rolle_url($r), 'type' => 'json', 'forsok' => 4, 'tidsavbrudd' => 60], $roles),
        array_map(dekod_svar(...), $kjent['roller']), $valg, $harde);
    krev_alle($harde, 'pakker per rolle');
    [$R, $areas, $packages, $extra] = sett_sammen_pakker($rlist, $pk, $pres);
    logg($valg, 'Henter ikoner …');
    $ikoner = hent_resten($jobber, $kjent['ikoner'], $valg, $harde);
    krev_alle($harde, 'ikoner');
    $areas = sett_inn_ikoner($areas, $plass, $ikoner);
    $outroles = sett_sammen_roller($roles, $rpk);
    logg($valg, 'Henter navn på nynorsk og engelsk …');
    $altinn = ['fetched' => gmdate('Y-m-d\TH:i:sP'), 'areas' => $areas, 'packages' => $packages,
        'roles' => $outroles, 'resources' => dikt($R), 'sprak' => sprak_svar(hent_mange(sprakjobber(), $valg))];
    $ids = sorterte_nokler($R);
    $kjente = uendrede_regler($lager, $ids, $rlist, $valg);
    unset($lager, $kjent);
    $hentes = array_values(array_filter($ids, static fn($i) => !array_key_exists($i, $kjente)));
    logg($valg, sprintf('Henter policy-regler for %d tjenester (%d samtidige kall) …', count($hentes), SAMTIDIGE));
    $svarliste = hent_mange(array_map(static fn($i) => ['url' => regel_url($i), 'reserve' => regel_url($i) . '/rules', 'type' => 'policy',
        'forsok' => 3, 'tidsavbrudd' => 60], $hentes), $valg, SAMTIDIGE, static function (int $n) use ($valg, $hentes): void {
            if ($n % 500 === 0) {
                logg($valg, sprintf('  %d/%d', $n, count($hentes)));
            }
        }, $harde);
    $rules = [];
    $mangler = 0;
    $n = 0;
    foreach ($ids as $i) {
        $svar = array_key_exists($i, $kjente) ? $kjente[$i] : $svarliste[$n++];
        if ($svar === null) {
            $mangler++;
        } else {
            $rules[$i] = dikt($svar);
        }
    }
    logg($valg, sprintf('Regler hentet for %d tjenester, %d manglet.', count($rules), $mangler));
    // «Manglet» er tjenester uten policy (404, rundt 126 i dag). Kall som feilet (5xx, 401, 403, 429, tidsavbrudd) stopper bygget.
    krev_alle($harde, 'policy-regler');
    if ($lagre !== null && $lagre !== '') {
        if (!is_dir($lagre) && !mkdir($lagre, 0777, true) && !is_dir($lagre)) {
            throw new ByggFeil('Kan ikke lage mappen ' . $lagre);
        }
        foreach ([['rules.json', dikt($rules)], ['resourceregistry_api_v1_resource_resourcelist', $rlist],
                     ['extra.json', ['res' => dikt($extra)]]] as [$navn, $innhold]) {
            file_put_contents($lagre . '/' . $navn, json_skriv($innhold));
        }
        file_put_contents($lagre . '/altinn-data.js', 'window.ALTINN_DATA=' . json_skriv($altinn) . ";\n");
        logg($valg, 'Rådata lagret i ' . $lagre);
    }
    return [$altinn, $rules, $rlist, $extra];
}

/** Leser lagrede rådata (som --fra-mappe og --altinn-data). */
function les_filer(string $mappe, string $altinn_fil): array
{
    $les = static function (string $sti): string {
        $s = @file_get_contents($sti);
        if ($s === false) {
            throw new ByggFeil('Finner ikke ' . $sti);
        }
        return $s;
    };
    $s = $les($altinn_fil);
    $a = strpos($s, '{');
    $b = strrpos($s, '}');
    if ($a === false || $b === false) {
        throw new ByggFeil('Fant ikke JSON i ' . $altinn_fil);
    }
    $altinn = json_les(substr($s, $a, $b - $a + 1));
    $rules = json_les($les($mappe . '/rules.json'));
    $rlist = json_les($les($mappe . '/resourceregistry_api_v1_resource_resourcelist'));
    $ep = $mappe . '/extra.json';
    $extra = [];
    if (file_exists($ep)) {
        $e = json_les($les($ep));
        $extra = is_array($e) && array_key_exists('res', $e) ? $e['res'] : [];
    }
    return [$altinn, is_array($rules) ? $rules : [], is_array($rlist) ? $rlist : [], is_array($extra) ? $extra : []];
}

/* ---------- tjenestedetaljer (Tillegg 2) ---------- */

/** Tjenester som bare finnes i pakke-API-et (ikke i ressurslisten): samme feltnavn som tjenesteregisteret. */
function felt_fra_pakke_api(array $e): mixed
{
    $pv = eller(g($e, 'provider'), []);
    $refId = g($pv, 'refId');
    $beskr = g($e, 'description');
    $f = [
        'identifier' => eller(g($e, 'refId'), g($e, 'id')),
        'title' => g($e, 'name'),
        'description' => !in_array(py_strip((string) eller($beskr, '')), ['', '-'], true) ? $beskr : null,
        'rightDescription' => g($e, 'rightDescription'),
        'hasCompetentAuthority' => ['name' => g($pv, 'name'),
            'organization' => preg_match('/^[0-9]{9}\z/', (string) eller($refId, '')) ? $refId : null,
            'orgcode' => g($pv, 'code')],
        'resourceType' => g(eller(g($e, 'type'), []), 'name'),
        'delegable' => g($e, 'delegable'),
        'accessListMode' => g($e, 'accessListMode'),
    ];
    return flat_nb($f);
}

/** Ordnet feltliste med norske etiketter for tjenestepanelet. Bare felt med verdi. */
function lag_detaljer(array $felt, ?array $regler, string $eier, ?string $eier_id): array
{
    $ut = [];
    $legg = static function (string $nokkel, string $etikett, string $typ, mixed $verdi, mixed $tekst = null) use (&$ut): void {
        if (tom($verdi) && $typ !== 'ja-nei') {
            return;
        }
        $x = ['felt' => $nokkel, 'etikett' => $etikett, 'type' => $typ, 'verdi' => $verdi];
        if ($tekst !== null) {
            $x['tekst'] = $tekst;
        }
        $ut[] = $x;
    };
    $oppslag = static fn(array $ordbok, mixed $k) => (is_string($k) || is_int($k)) && array_key_exists($k, $ordbok) ? $ordbok[$k] : $k;
    $kode = static fn(array $ordbok, mixed $k) => ['kode' => $k, 'tekst' => $oppslag($ordbok, $k)];

    foreach (FELTREKKEFOLGE as [$k, $etikett]) {
        if (!array_key_exists($k, $felt)) {
            continue;
        }
        $v = $felt[$k];
        if ($k === 'identifier') {
            $legg($k, $etikett, 'id', $v);
        } elseif ($k === 'hasCompetentAuthority') {
            $legg($k, $etikett, 'eier', ['navn' => eller($eier, hent_felt($v, 'name'), ''), 'orgnr' => eller(hent_felt($v, 'organization'), null),
                'kode' => eller(hent_felt($v, 'orgcode'), null), 'id' => $eier_id]);
        } elseif ($k === 'resourceType') {
            $legg($k, $etikett, 'kode', $kode(RESSURSTYPE, $v), $oppslag(RESSURSTYPE, $v));
        } elseif ($k === 'status') {
            $navn = is_string($v) && $v !== '' ? \tjenestestatus($v)['navn'] : $v;
            $legg($k, $etikett, 'kode', ['kode' => $v, 'tekst' => $navn], $navn);
        } elseif ($k === 'accessListMode') {
            $legg($k, $etikett, 'kode', $kode(TILGANGSLISTE, $v), $oppslag(TILGANGSLISTE, $v));
        } elseif ($k === 'availableForType') {
            $liste = array_map(static fn($x) => $kode(PARTSTYPE, $x), is_array($v) ? array_values($v) : []);
            $legg($k, $etikett, 'kodeliste', $liste, implode(', ', array_map(static fn($x) => (string) $x['tekst'], $liste)));
        } elseif (is_bool($v)) {
            $legg($k, $etikett, 'ja-nei', $v, ja_nei($v));
        } elseif ($k === 'homepage') {
            $legg($k, $etikett, er_lenke($v) ? 'lenke' : 'tekst', py_strip((string) $v));
        } elseif ($k === 'resourceReferences') {
            $rader = [];
            foreach ($v as $r) {
                if (py_strip(str_eller_tom(g($r, 'reference'))) !== '') {
                    $rs = g($r, 'referenceSource');
                    $rt = g($r, 'referenceType');
                    $rader[] = [is_string($rs) && isset(REFERANSEKILDE[$rs]) ? REFERANSEKILDE[$rs] : eller($rs, ''),
                        is_string($rt) && isset(REFERANSETYPE[$rt]) ? REFERANSETYPE[$rt] : eller($rt, ''), eller(g($r, 'reference'), '')];
                }
            }
            $legg($k, $etikett, 'tabell', $rader ? ['kolonner' => ['Kilde', 'Type', 'Verdi'], 'rader' => $rader] : null);
        } elseif ($k === 'contactPoints') {
            $rader = [];
            foreach ($v as $c) {
                $noe = false;
                foreach (['category', 'email', 'telephone', 'contactPage'] as $x) {
                    if (py_strip(str_eller_tom(g($c, $x))) !== '') {
                        $noe = true;
                        break;
                    }
                }
                if ($noe) {
                    $rader[] = [eller(g($c, 'category'), ''), eller(g($c, 'email'), ''), eller(g($c, 'telephone'), ''),
                        py_strip(str_eller_tom(g($c, 'contactPage')))];
                }
            }
            $legg($k, $etikett, 'tabell', $rader ? ['kolonner' => ['Kategori', 'E-post', 'Telefon', 'Kontaktside'], 'rader' => $rader] : null);
        } elseif ($k === 'keywords') {
            $ord_ = [];
            foreach ($v as $w) {
                if (er_dikt($w) && sann(g($w, 'word'))) {
                    $sprak = is_array($w) && array_key_exists('language', $w) ? $w['language'] : 'nb';
                    if ($sprak === 'nb' || $sprak === '') {
                        $ord_[] = g($w, 'word');
                    }
                }
            }
            if (!$ord_) {
                foreach ($v as $w) {
                    if (er_dikt($w) && sann(g($w, 'word'))) {
                        $ord_[] = g($w, 'word');
                    }
                }
            }
            $legg($k, $etikett, 'chips', unike($ord_));
        } elseif ($k === 'createdAt' || $k === 'updatedAt') {
            $legg($k, $etikett, 'dato', $v, norsk_dato($v));
        } elseif ($k === 'consentText') {
            $legg($k, $etikett, 'tekst', is_string($v) ? html_til_tekst($v) : $v);
        } elseif ($k === 'consentMetadata') {
            $rader = [];
            foreach (is_array($v) || $v instanceof TallDikt ? $v : [] as $n => $m) {
                $rader[] = [(string) $n, sann(hent_felt(eller($m, []), 'optional')) ? 'Valgfri' : 'Påkrevd'];
            }
            $legg($k, $etikett, 'tabell', ['kolonner' => ['Felt', 'Påkrevd'], 'rader' => $rader]);
        } elseif ($k === 'versionId') {
            $legg($k, $etikett, 'tekst', is_bool($v) ? ($v ? 'True' : 'False') : (string) $v);
        } else {
            $legg($k, $etikett, is_string($v) ? 'tekst' : 'data', $v);
        }
    }
    $kjente = [];
    foreach (FELTREKKEFOLGE as [$k]) {
        $kjente[$k] = true;
    }
    foreach (sorterte_nokler($felt) as $k) {
        if (isset($kjente[$k])) {
            continue;
        }
        $v = $felt[$k];
        $etikett = OVRIGE_ETIKETTER[$k] ?? $k;
        if ($k === 'authorizationReference' && er_liste($v)) {
            $rader = [];
            foreach ($v as $x) {
                if (er_dikt($x)) {
                    $rader[] = [eller(g($x, 'id'), ''), eller(g($x, 'value'), '')];
                }
            }
            $legg($k, $etikett, 'tabell', ['kolonner' => ['Type', 'Verdi'], 'rader' => $rader]);
        } elseif (is_bool($v)) {
            $legg($k, $etikett, 'ja-nei', $v, ja_nei($v));
        } else {
            $legg($k, $etikett, is_string($v) ? 'tekst' : 'data', $v);
        }
    }
    // Andre subjekter i reglene enn pakker og roller (org:, partytype:, access-list: …)
    $rader = [];
    foreach (sorterte_nokler($regler ?? []) as $subj) {
        $akt = $regler[$subj];
        [$typ, $verdi] = array_pad(explode(':', $subj, 2), 2, '');
        if ($typ === 'accesspackage' || $typ === 'rolecode') {
            continue;
        }
        $rader[] = [SUBJEKTTYPE[$typ] ?? $typ, $verdi, implode(', ', array_map(static fn($a) => handlingsnavn((string) $a), $akt))];
    }
    $legg('regler', 'Andre subjekter i reglene', 'tabell', $rader ? ['kolonner' => ['Type', 'Verdi', 'Handlinger'], 'rader' => $rader] : null);
    return $ut;
}

function handlingsnavn(string $a): string
{
    return HANDLINGER[py_lower($a)] ?? $a;
}

/* ---------- bygging ---------- */

/** Sammenstiller rådataene. Gir [data, advarsler]. */
function bygg(array $altinn, array $rules, array $rlist, array $extra): array
{
    $advarsler = [];
    // Sikkerhetsnivåene ligger sammen med reglene (policy_fra_xacml()), men er krav til innloggingen og ikke regler.
    $niva = [];
    foreach ($rules as $tid => $regel) {
        foreach (is_array($regel) ? $regel : [] as $k => $v) {
            if (str_starts_with((string) $k, 'niva:')) {
                $niva[$tid][substr($k, 5)] = (int) $v[0];
                unset($rules[$tid][$k]);
            }
        }
    }
    $rl = [];
    foreach ($rlist as $r) {
        $rl[$r['identifier']] = $r;
    }
    $ekstra = []; // tjeneste-id -> post fra pakke-API-et (beskrivelse, eier m.m.)
    foreach ($extra as $liste) {
        foreach (sann($liste) ? $liste : [] as $s) {
            $rid = eller(g($s, 'refId'), g($s, 'id'));
            if (sann($rid) && !array_key_exists((string) $rid, $ekstra)) {
                $ekstra[$rid] = $s;
            }
        }
    }
    // Utfasede tjenester (migrert fra den gamle plattformen) tas ikke med i dataene.
    $utfaset = static fn(string $rid, mixed $tittel, mixed $typ): bool => $typ === 'MigratedApp'
        || str_contains($rid, 'migratedcorrespondence')
        || preg_match('/migrert fra altinn ?2/iu', (string) eller($tittel, '')) === 1;

    // Områder
    $omrader = [];
    $omr_for_nokkel = [];
    $brukt = [];
    foreach ($altinn['areas'] as $a) {
        $oid = slug($a['name']);
        if (isset($brukt[$oid])) {
            $oid = slug($a['group'] . '-' . $a['name']);
        }
        $brukt[$oid] = true;
        $omr_for_nokkel[$a['k']] = $oid;
        $gt = g($a, 'gtype');
        $omrader[] = ['id' => $oid, 'navn' => $a['name'], 'gruppe' => $a['group'],
            'gruppetype' => is_string($gt) && isset(GRUPPETYPE[$gt]) ? GRUPPETYPE[$gt] : eller($gt, ''),
            'beskrivelse' => eller(g($a, 'desc'), ''), 'ikon' => eller(g($a, 'icon'), ''), 'pakker' => []];
    }
    $omr = []; // id → indeks i $omrader
    foreach ($omrader as $i => $o) {
        $omr[$o['id']] = $i;
    }

    // Pakker
    $pakker = [];
    $pakke_for_urn = [];
    foreach ($altinn['packages'] as $p) {
        $deler = explode(':', $p['urn']);
        $pid = py_lower(end($deler));
        $pakke_for_urn[$p['urn']] = $pid;
        $oid = $omr_for_nokkel[$p['area']];
        $omrader[$omr[$oid]]['pakker'][] = $pid;
        $pakker[] = ['id' => $pid, 'urn' => $p['urn'], 'navn' => $p['name'], 'beskrivelse' => eller(g($p, 'desc'), ''), 'omrade' => $oid,
            'kanDelegeres' => sann(g($p, 'deleg')), 'kanTildeles' => sann(g($p, 'assign')),
            'tjenester' => unike(sann(g($p, 'res')) ? $p['res'] : []), 'roller' => []];
    }
    $pk = []; // id → indeks i $pakker
    foreach ($pakker as $i => $p) {
        $pk[$p['id']] = $i;
    }

    // Roller
    $roller = [];
    $rolle_for_kode = [];
    $utfasede_roller = [];
    foreach ($altinn['roles'] as $r) {
        $rid = py_lower((string) eller(g($r, 'code'), $r['id']));
        $rp = [];
        foreach (sann(g($r, 'pk')) ? $r['pk'] : [] as $u) {
            if (array_key_exists($u, $pakke_for_urn)) {
                $rp[] = $pakke_for_urn[$u];
            }
        }
        $roller[] = ['id' => $rid, 'urn' => eller(g($r, 'urn'), ''), 'navn' => $r['name'], 'beskrivelse' => eller(g($r, 'desc'), ''),
            'kilde' => eller(g($r, 'provider'), ''), 'pakker' => $rp];
        if (g($r, 'provider') === UTFASET_ROLLEKILDE) {
            $utfasede_roller[$rid] = true;
        }
        foreach ([g($r, 'code'), g($r, 'legacy')] as $k) {
            if (sann($k) && !array_key_exists(py_lower($k), $rolle_for_kode)) {
                $rolle_for_kode[py_lower($k)] = $rid;
            }
        }
        foreach ($rp as $p) {
            $pakker[$pk[$p]]['roller'][] = $rid;
        }
    }
    $rl_by_id = [];
    foreach ($roller as $r) {
        $rl_by_id[$r['id']] = true;
    }

    // Tjenester og eiere
    $orgnr_for_navn = [];
    foreach ($rlist as $r) {
        $ca = eller(g($r, 'hasCompetentAuthority'), []);
        $navn = nb(g($ca, 'name'));
        if (sann($navn) && sann(g($ca, 'organization')) && !array_key_exists((string) $navn, $orgnr_for_navn)) {
            $orgnr_for_navn[$navn] = $ca['organization'];
        }
    }
    foreach ($ekstra as $s) {
        $pv = eller(g($s, 'provider'), []);
        $refId = g($pv, 'refId');
        if (sann(g($pv, 'name')) && preg_match('/^[0-9]{9}\z/', (string) eller($refId, ''))
            && !array_key_exists((string) $pv['name'], $orgnr_for_navn)) {
            $orgnr_for_navn[$pv['name']] = $refId;
        }
    }
    // Omvendt oppslag for tjenester der eiernavnet mangler i kildene: orgkode først (entydig),
    // deretter orgnr når nøyaktig ett navn bruker det (DIGDIR-nummeret deles f.eks. av to «eiere»).
    $navn_for_orgkode = [];
    $navn_for_orgnr = [];
    foreach ($rlist as $r) {
        $ca = eller(g($r, 'hasCompetentAuthority'), []);
        if (sann(nb(g($ca, 'name'))) && sann(g($ca, 'orgcode'))) {
            $kk = py_lower($ca['orgcode']);
            if (!array_key_exists($kk, $navn_for_orgkode)) {
                $navn_for_orgkode[$kk] = py_strip((string) nb(g($ca, 'name')));
            }
        }
    }
    foreach ($orgnr_for_navn as $navn => $nr) {
        $navn_for_orgnr[$nr][py_strip((string) $navn)] = true;
    }
    $eier_fra_myndighet = static function (mixed $ca) use ($navn_for_orgkode, $navn_for_orgnr): string {
        $kode = py_lower((string) eller(g($ca, 'orgcode'), ''));
        if (array_key_exists($kode, $navn_for_orgkode)) {
            return $navn_for_orgkode[$kode];
        }
        $org = (string) eller(g($ca, 'organization'), '');
        $kandidater = $navn_for_orgnr[$org] ?? [];
        return count($kandidater) === 1 ? (string) array_key_first($kandidater) : '';
    };
    $tjenester = [];
    $eiere = [];
    $utfasede_tjenester = [];
    foreach (sorterte_nokler($altinn['resources']) as $tid) {
        [$tittel, $eier, $typ] = $altinn['resources'][$tid];
        $r = eller($rl[$tid] ?? null, []);
        $e = eller($ekstra[$tid] ?? null, []);
        $tittel = eller($tittel, nb(g($r, 'title')), g($e, 'name'), $tid);
        $eier = py_strip((string) eller($eier, nb(g(eller(g($r, 'hasCompetentAuthority'), []), 'name')), g(eller(g($e, 'provider'), []), 'name'), ''));
        if ($eier === '') {
            $eier = $eier_fra_myndighet(eller(g($r, 'hasCompetentAuthority'), []));
        }
        $typ = eller($typ, g($r, 'resourceType'), g(eller(g($e, 'type'), []), 'name'), '');
        $lenke = er_lenke(g($r, 'homepage')) ? g($r, 'homepage') : null;
        $app = null;
        foreach (eller(g($r, 'resourceReferences'), []) as $ref) {
            if (g($ref, 'referenceType') === 'Uri' && !sann($lenke) && er_lenke(g($ref, 'reference'))) {
                $lenke = $ref['reference'];
            }
            if (g($ref, 'referenceType') === 'ApplicationId' && !sann($app)) {
                $app = g($ref, 'reference');
            }
        }
        $eid = $eier !== '' ? slug($eier) : null;
        // Enkelttilgang: tjenesten kan delegeres enkeltvis (delegable i tjenesteregisteret; ellers pakke-API-posten).
        // synlig: visible i tjenesteregisteret (null når tjenesten ikke har registerpost).
        $kilde_post = sann($r) ? $r : $e;
        $enkeltvis = sann(g($kilde_post, 'delegable'));
        $synlig = sann($r) ? sann(g($r, 'visible')) : null;
        $tjenester[$tid] = ['tittel' => $tittel, 'beskrivelse' => kort((string) eller(nb(g($r, 'description')), g($e, 'description'), '')),
            'eier' => $eier, 'eierId' => $eid, 'type' => $typ, 'lenke' => $lenke,
            'altinnApp' => $app, 'gjelderFor' => array_values(sann(g($r, 'availableForType')) ? (array) $r['availableForType'] : []),
            'enkeltvis' => $enkeltvis, 'synlig' => $synlig, 'niva' => $niva[$tid] ?? null];
        if ($utfaset($tid, $tittel, $typ)) {
            $utfasede_tjenester[$tid] = true;
        }
        if ($eid !== null) {
            if (!array_key_exists($eid, $eiere)) {
                $eiere[$eid] = ['id' => $eid, 'navn' => $eier, 'orgnr' => $orgnr_for_navn[$eier] ?? null, 'tjenester' => []];
            }
            $eiere[$eid]['tjenester'][] = $tid;
        }
    }

    // Tilganger fra policy-reglene
    $tilganger = [];
    $ukjente_pakker = [];
    $ukjente_roller = [];
    foreach (sorterte_nokler($rules) as $tid) {
        if (!array_key_exists($tid, $tjenester)) {
            $advarsler[] = 'Regler for ukjent tjeneste hoppet over: ' . $tid;
            continue;
        }
        $m = [];
        foreach (is_array($rules[$tid]) ? $rules[$tid] : [] as $subj => $akt) {
            [$typ, $verdi] = array_pad(explode(':', (string) $subj, 2), 2, '');
            $as = [];
            foreach ($akt as $a) {
                if (sann($a) && py_strip($a) !== '') {
                    $as[py_strip($a)] = true;
                }
            }
            $akt = sortert(array_keys($as));
            if ($typ === 'accesspackage') {
                $deler = explode(':', $verdi);
                $pid = py_lower(end($deler));
                if (!array_key_exists($pid, $pk)) {
                    $ukjente_pakker[$verdi] = ($ukjente_pakker[$verdi] ?? 0) + 1;
                    continue;
                }
                $n = 'pakke:' . $pid;
                if (!in_array($tid, $pakker[$pk[$pid]]['tjenester'], true)) {
                    $pakker[$pk[$pid]]['tjenester'][] = $tid;
                }
            } elseif ($typ === 'rolecode') {
                $kode = py_lower($verdi);
                $rid = $rolle_for_kode[$kode] ?? null;
                if (!sann($rid)) {
                    $rid = $kode;
                    if (!array_key_exists($rid, $rl_by_id)) {
                        $rl_by_id[$rid] = true;
                        $roller[] = ['id' => $rid, 'urn' => '', 'navn' => $verdi, 'beskrivelse' => '', 'kilde' => 'Ukjent', 'pakker' => []];
                    }
                    $ukjente_roller[$verdi] = ($ukjente_roller[$verdi] ?? 0) + 1;
                }
                $n = 'rolle:' . $rid;
            } else {
                continue; // org:, partytype: o.l. er ikke pakker eller roller
            }
            $m[$n] = sortert(array_keys(array_fill_keys(array_merge($m[$n] ?? [], $akt), true)));
        }
        if ($m) {
            $tilganger[$tid] = $m;
        }
    }
    // Utfasede tjenester og roller tas ikke med. Ukjente rollekoder (kilde «Ukjent») som bare finnes fordi utfasede
    // tjenester har regler for dem (ingen pakker, og alle direkte tilganger gjelder utfasede tjenester), tas heller ikke med.
    $per_rolle = [];
    foreach ($tilganger as $tid => $m) {
        foreach ($m as $n => $_) {
            if (str_starts_with((string) $n, 'rolle:')) {
                $per_rolle[substr((string) $n, 6)][] = (string) $tid;
            }
        }
    }
    $avledet = [];
    foreach ($roller as $r) {
        if ($r['kilde'] === 'Ukjent' && !$r['pakker'] && !empty($per_rolle[$r['id']]) && !isset($utfasede_roller[$r['id']])) {
            $alle = true;
            foreach ($per_rolle[$r['id']] as $t) {
                if (!isset($utfasede_tjenester[$t])) {
                    $alle = false;
                    break;
                }
            }
            if ($alle) {
                $avledet[$r['id']] = true;
            }
        }
    }
    $fjern_roller = $utfasede_roller + $avledet;
    $fjernede = ['roller' => sortert(array_keys($fjern_roller)), 'tjenester' => sortert(array_keys($utfasede_tjenester))];
    foreach ($utfasede_tjenester as $tid => $_) {
        unset($tjenester[$tid], $tilganger[$tid]);
    }
    foreach (array_keys($tilganger) as $tid) {
        $m = [];
        foreach ($tilganger[$tid] as $n => $a) {
            $n = (string) $n;
            if (!(str_starts_with($n, 'rolle:') && isset($fjern_roller[substr($n, 6)]))) {
                $m[$n] = $a;
            }
        }
        if ($m) {
            $tilganger[$tid] = $m;
        } else {
            unset($tilganger[$tid]);
        }
    }
    $roller = array_values(array_filter($roller, static fn($r) => !isset($fjern_roller[$r['id']])));
    foreach ($pakker as $i => $p) {
        $pakker[$i]['tjenester'] = array_values(array_filter($p['tjenester'], static fn($t) => !isset($utfasede_tjenester[(string) $t])));
        $pakker[$i]['roller'] = array_values(array_filter($p['roller'], static fn($r) => !isset($fjern_roller[$r])));
    }
    foreach ($eiere as $k => $e) {
        $eiere[$k]['tjenester'] = array_values(array_filter($e['tjenester'], static fn($t) => !isset($utfasede_tjenester[$t])));
    }
    $eiere = array_filter($eiere, static fn($e) => (bool) $e['tjenester']);
    // Reglene: uten subjekter som er utfasede roller (rolecode:<kode> der koden er id-en til en slik rolle).
    $regler_for = [];
    foreach ($rules as $tid => $regel) {
        if (!array_key_exists((string) $tid, $tjenester)) {
            continue;
        }
        $m = [];
        foreach (is_array($regel) ? $regel : [] as $s_ => $a) {
            $s_ = (string) $s_;
            if (!(str_starts_with($s_, 'rolecode:') && isset($utfasede_roller[py_lower(substr($s_, 9))]))) {
                $m[$s_] = $a;
            }
        }
        $regler_for[(string) $tid] = $m;
    }
    $brukte_roller = [];
    foreach ($tilganger as $m) {
        foreach ($m as $n => $_) {
            if (str_starts_with((string) $n, 'rolle:')) {
                $brukte_roller[substr((string) $n, 6)] = true;
            }
        }
    }
    $ukjente_roller = array_filter($ukjente_roller, static fn($k) => isset($brukte_roller[py_lower((string) $k)]), ARRAY_FILTER_USE_KEY);
    $pakker_i_regler = [];
    foreach ($regler_for as $m) {
        foreach ($m as $s_ => $_) {
            if (str_starts_with($s_, 'accesspackage:')) {
                $pakker_i_regler[substr($s_, strlen('accesspackage:'))] = true;
            }
        }
    }
    $ukjente_pakker = array_filter($ukjente_pakker, static fn($v) => isset($pakker_i_regler[(string) $v]), ARRAY_FILTER_USE_KEY);
    foreach (sorterte_nokler($ukjente_pakker) as $v) {
        $advarsler[] = sprintf('Ukjent pakke i regler hoppet over: %s (%d tjenester)', $v, $ukjente_pakker[$v]);
    }
    if ($ukjente_roller) {
        $advarsler[] = 'Rollekoder uten treff, tatt med som kilde «Ukjent»: ' . implode(', ', sorterte_nokler($ukjente_roller));
    }

    // Hva hver «rolle» er (rolle i Enhetsregisteret, vergemålsområde, teknisk kobling, kode i reglene …), se marker_roller().
    [$roller, $pakker, $rollegrupper] = marker_roller($roller, $pakker);
    $pakkekoder = [];
    $telles = 0;
    foreach ($roller as $r) {
        $telles += $r['telles'] ? 1 : 0;
        if ($r['gruppe'] === 'pakkekode') {
            $pakkekoder[] = $r['id'];
        }
    }

    // Alle felt per tjeneste (Tillegg 2): ressurslisten, ellers pakke-API-posten, pluss alle regler.
    $detaljer = [];
    $uten_regler = 0;
    $fra_pakke_api = 0;
    foreach ($tjenester as $tid => $t) {
        $tid = (string) $tid;
        if (array_key_exists($tid, $rl)) {
            $kilde = 'tjenesteregisteret';
            $raa = uten_utfasede_referanser($rl[$tid]);
            $felt = flat_nb($raa);
        } elseif (array_key_exists($tid, $ekstra)) {
            $kilde = 'pakke-API';
            $raa = $ekstra[$tid];
            $felt = felt_fra_pakke_api(is_array($raa) ? $raa : []);
            $fra_pakke_api++;
        } else {
            $kilde = 'ingen';
            $raa = null;
            $felt = ['identifier' => $tid, 'title' => $t['tittel']];
        }
        if ($felt instanceof stdClass) {
            $felt = [];
        }
        if (!array_key_exists('identifier', $felt)) {
            $felt['identifier'] = $tid;
        }
        $regler = $regler_for[$tid] ?? null;
        if ($regler === null) {
            $uten_regler++;
        }
        $detaljer[$tid] = ['kilde' => $kilde, 'felt' => $felt,
            'detaljer' => lag_detaljer($felt, $regler, $t['eier'], $t['eierId']),
            'raa' => $raa, 'regler' => $regler === null ? null : dikt($regler)];
    }

    // Sortering
    $omrader = sorter_etter($omrader, static fn($o) => [$o['gruppetype'] === 'Organisasjon' ? 0 : 1, sorteringsnokkel($o['navn'])]);
    $eierliste = sorter_etter(array_values($eiere), static fn($e) => sorteringsnokkel($e['navn']));
    $alle = [];
    foreach ($tilganger as $m) {
        foreach ($m as $x) {
            foreach ($x as $a) {
                $alle[$a] = true;
            }
        }
    }
    $handlinger = [];
    foreach (sortert(array_keys($alle)) as $a) {
        $handlinger[$a] = HANDLINGER[py_lower($a)] ?? $a;
    }
    // Alle (tjeneste, handling)-par i reglene, uansett hvem som får dem (pakke, rolle, org …)
    $par = 0;
    foreach ($regler_for as $m) {
        $s = [];
        foreach ($m as $x) {
            foreach ($x as $a) {
                if (sann($a) && py_strip($a) !== '') {
                    $s[py_strip($a)] = true;
                }
            }
        }
        $par += count($s);
    }
    $enkelttilganger = 0;
    $uten_eier = 0;
    foreach ($tjenester as $t) {
        $enkelttilganger += $t['enkeltvis'] ? 1 : 0;
        $uten_eier += $t['eier'] === '' ? 1 : 0;
    }
    $uten_registerpost = 0;
    foreach ($detaljer as $x) {
        $uten_registerpost += $x['kilde'] !== 'tjenesteregisteret' ? 1 : 0;
    }

    $meta = [
        'hentet' => g($altinn, 'fetched'),
        'generert' => gmdate('Y-m-d\TH:i:sP'),
        'kilder' => KILDER,
        // roller: bare det som telles som rolle (personroller i Enhetsregisteret, Privatperson, Konkursbo administrator).
        // Alle «rollene» i roller.json, fordelt på gruppe, står i rollegrupper.
        'antall' => ['omrader' => count($omrader), 'pakker' => count($pakker), 'roller' => $telles, 'tilganger' => $par,
            'tjenester' => count($tjenester), 'eiere' => count($eierliste), 'enkelttilganger' => $enkelttilganger],
        'rollegrupper' => $rollegrupper,
        'handlinger' => dikt($handlinger),
        'kildebeskrivelser' => array_map(static fn($x) => ['url' => $x[0], 'beskrivelse' => $x[1]], KILDEBESKRIVELSER),
        'kjenteMangler' => [
            'tjenesterUtenRegler' => $uten_regler,
            'tjenesterUtenRegisterpost' => $uten_registerpost,
            'tjenesterBareIPakkeApi' => $fra_pakke_api,
            'tjenesterUtenEier' => $uten_eier,
            'rollekoderUtenTreff' => sorterte_nokler($ukjente_roller),
            'ukjentePakkerIRegler' => sorterte_nokler($ukjente_pakker),
            // Pakke-id-er som tjenestenes regler bruker som rollekode (trolig feil i tjenestens regel).
            'pakkeIderSomRollekode' => sortert($pakkekoder),
        ],
    ];
    $data = ['meta' => $meta, 'omrader' => $omrader, 'pakker' => $pakker, 'roller' => $roller,
        'tjenester' => dikt($tjenester), 'eiere' => $eierliste, 'tilganger' => dikt($tilganger),
        'tjenester-detaljer' => dikt($detaljer), 'fjernede' => $fjernede];
    valider($data);
    return [$data, $advarsler];
}

/**
 * Merker hva hver «rolle» er for brukeren, og rydder i koblingene mellom roller og pakker. Gir [roller, pakker, antall
 * per gruppe]. Nye felt på hver rolle:
 *   gruppe          er | er-relasjon | folkeregisteret | konkursbo | vergemal | brukertype | dodsbo | teknisk |
 *                   intern-kode | ukjent | pakkekode | annen (se konstantene over)
 *   visningskilde   kilden slik den bør vises (Folkeregisteret for Privatperson, Vergemålsregisteret for vergemål …)
 *   teknisk         ikke noe man tildeles eller har (tekniske koblinger og koder i reglene)
 *   skjult          holdes utenfor rollelister, søk, nøkkeltall og «Gis av» (teknisk, ER-relasjoner og vergemålsområder
 *                   som er slått sammen med pakken sin); vises bare i utvidet informasjon («Alle»)
 *   telles          telles som «Roller» i nøkkeltallene
 *   tilsvarendePakke  pakken rollen egentlig er (hovedadministrator, vergemålsområdet) eller har kode som (pakkekode)
 *   troligFeil      rollekoden i tjenestens regel finnes ikke i Altinn (ukjent kode, eller pakke-id brukt som rollekode)
 * Pakkene mister skjulte roller i «roller» (den interne Hovedadministrator-rollen og vergemålsområdene), og får
 * delegerbarAvHovedadministrator; pakken Hovedadministrator får kanGiVidere, og vergemålspakkene vergemalsomrade.
 * Den interne Hovedadministrator-rollen får tom pakkeliste: pakkene står i kanGiVidere på tilgangspakken.
 */
function marker_roller(array $roller, array $pakker): array
{
    $pk = [];
    foreach ($pakker as $i => $p) {
        $pk[$p['id']] = $i;
    }
    $giVidere = [];
    foreach ($roller as $r) {
        if ($r['id'] === HOVEDADMIN && $r['kilde'] === 'Altinn 3') {
            $giVidere = array_values(array_filter($r['pakker'], static fn($p) => isset($pk[$p])));
        }
    }
    $antall = array_fill_keys(ROLLEGRUPPER, 0);
    $vergemal_for = []; // pakke-id → vergemålsområdet (rolle-id)
    $skjulte = [];
    foreach ($roller as $i => $r) {
        $id = $r['id'];
        $urn = (string) $r['urn'];
        $kilde = (string) $r['kilde'];
        $navn = $r['navn'];
        $beskrivelse = $r['beskrivelse'];
        $tilsvarende = null;
        if ($kilde === 'Enhetsregisteret') {
            $gruppe = in_array($id, ER_RELASJONER, true) ? 'er-relasjon' : 'er';
        } elseif ($id === 'privatperson') {
            $gruppe = 'folkeregisteret';
        } elseif ($id === KONKURSBO_ROLLE) {
            $gruppe = 'konkursbo';
        } elseif ($id === 'selvregistrert') {
            $gruppe = 'brukertype';
        } elseif ($kilde === 'Altinn 3' && in_array($id, TEKNISKE_ROLLER, true)) {
            $gruppe = 'teknisk';
            if ($id === HOVEDADMIN && isset($pk[HOVEDADMIN])) {
                $tilsvarende = HOVEDADMIN;
            }
        } elseif ($kilde === 'Sivilrettsforvaltningen' || str_starts_with($urn, 'urn:altinn:external-role:cra:')) {
            $gruppe = 'vergemal';
            if (count($r['pakker']) === 1 && isset($pk[$r['pakker'][0]])) {
                $tilsvarende = $r['pakker'][0];
                $vergemal_for[$tilsvarende] = $id;
            }
        } elseif (isset(DODSBO_ROLLER[$id])) {
            $gruppe = 'dodsbo';
            [$navn, $beskrivelse] = DODSBO_ROLLER[$id];
        } elseif (in_array($id, INTERNE_KODER, true)) {
            $gruppe = 'intern-kode';
            if ($beskrivelse === '') {
                $beskrivelse = 'Kode i reglene til Digitalt dødsbo. Den står ikke i rollelisten i Altinn og tildeles ikke.';
            }
        } elseif ($kilde === 'Ukjent' && isset($pk[$id])) {
            $gruppe = 'pakkekode';
            $tilsvarende = $id;
            if ($beskrivelse === '') {
                $beskrivelse = 'Tjenestens regel bruker id-en til tilgangspakken «' . $pakker[$pk[$id]]['navn'] . '» som rollekode. '
                    . 'Ingen har en rolle med denne koden, så regelen gir trolig ingen tilgang (trolig feil i tjenestens regel).';
            }
        } elseif ($kilde === 'Ukjent') {
            $gruppe = 'ukjent';
            if ($beskrivelse === '') {
                $beskrivelse = 'Rollekoden står i tjenestens regler, men finnes ikke i rollelisten i Altinn. Ingen kan ha den, '
                    . 'så regelen gir trolig ingen tilgang (trolig feil i tjenestens regel).';
            }
        } else {
            $gruppe = 'annen';
        }
        $teknisk = in_array($gruppe, TEKNISKE_GRUPPER, true);
        $skjult = $teknisk || $gruppe === 'er-relasjon' || ($gruppe === 'vergemal' && $tilsvarende !== null);
        if ($skjult) {
            $skjulte[$id] = true;
        }
        $ny = ['id' => $id, 'urn' => $r['urn'], 'navn' => $navn, 'beskrivelse' => $beskrivelse, 'kilde' => $r['kilde'],
            'pakker' => $id === HOVEDADMIN && $gruppe === 'teknisk' ? [] : $r['pakker'],
            'gruppe' => $gruppe, 'visningskilde' => VISNINGSKILDE[$gruppe] ?? ($kilde !== '' ? $kilde : 'Ukjent'),
            'teknisk' => $teknisk, 'skjult' => $skjult, 'telles' => in_array($gruppe, TELLES_SOM_ROLLE, true),
            'tilsvarendePakke' => $tilsvarende, 'troligFeil' => in_array($gruppe, ['ukjent', 'pakkekode'], true)];
        if ($gruppe === 'konkursbo') {
            $ny['pakkerPerKonkursbo'] = array_values(array_filter(KONKURSBO_PAKKER, static fn($p) => isset($pk[$p])));
        }
        $roller[$i] = $ny;
        $antall[$gruppe] = ($antall[$gruppe] ?? 0) + 1;
    }
    $gv = array_fill_keys($giVidere, true);
    foreach ($pakker as $i => $p) {
        $pakker[$i]['roller'] = array_values(array_filter($p['roller'], static fn($r) => !isset($skjulte[$r])));
        $pakker[$i]['delegerbarAvHovedadministrator'] = isset($gv[$p['id']]);
        if ($p['id'] === HOVEDADMIN) {
            $pakker[$i]['kanGiVidere'] = $giVidere;
        }
        if (isset($vergemal_for[$p['id']])) {
            $pakker[$i]['vergemalsomrade'] = $vergemal_for[$p['id']];
        }
    }
    // 'annen' (en ny rolle fra Altinn som ikke er klassifisert ennå) står sist i meta.rollegrupper, og bare når den finnes.
    if (($antall['annen'] ?? 0) === 0) {
        unset($antall['annen']);
    }
    return [$roller, $pakker, $antall];
}

/** Sjekker at alle id-er som refereres, finnes. */
function valider(array $d): void
{
    $sett = static fn(array $l) => array_fill_keys(array_map(static fn($x) => (string) $x['id'], $l), true);
    $o = $sett($d['omrader']);
    $p = $sett($d['pakker']);
    $r = $sett($d['roller']);
    $tj = is_array($d['tjenester']) ? $d['tjenester'] : [];
    $t = array_fill_keys(array_map('strval', array_keys($tj)), true);
    $e = $sett($d['eiere']);
    $feil = [];
    foreach ($d['omrader'] as $x) {
        foreach ($x['pakker'] as $i) {
            if (!isset($p[$i])) {
                $feil[] = sprintf('område %s: pakke %s', $x['id'], $i);
            }
        }
    }
    foreach ($d['pakker'] as $x) {
        if (!isset($o[$x['omrade']])) {
            $feil[] = sprintf('pakke %s: område %s', $x['id'], $x['omrade']);
        }
        foreach ($x['tjenester'] as $i) {
            if (!isset($t[(string) $i])) {
                $feil[] = sprintf('pakke %s: tjeneste %s', $x['id'], $i);
            }
        }
        foreach ($x['roller'] as $i) {
            if (!isset($r[$i])) {
                $feil[] = sprintf('pakke %s: rolle %s', $x['id'], $i);
            }
        }
    }
    foreach ($d['roller'] as $x) {
        foreach ($x['pakker'] as $i) {
            if (!isset($p[$i])) {
                $feil[] = sprintf('rolle %s: pakke %s', $x['id'], $i);
            }
        }
    }
    foreach ($tj as $i => $x) {
        if (sann($x['eierId']) && !isset($e[$x['eierId']])) {
            $feil[] = sprintf('tjeneste %s: eier %s', $i, $x['eierId']);
        }
    }
    foreach ($d['eiere'] as $x) {
        foreach ($x['tjenester'] as $i) {
            if (!isset($t[(string) $i])) {
                $feil[] = sprintf('eier %s: tjeneste %s', $x['id'], $i);
            }
        }
    }
    foreach (is_array($d['tilganger']) ? $d['tilganger'] : [] as $i => $m) {
        if (!isset($t[(string) $i])) {
            $feil[] = 'tilganger: tjeneste ' . $i;
        }
        foreach ($m as $k => $_) {
            [$typ, $v] = array_pad(explode(':', (string) $k, 2), 2, '');
            if (($typ === 'pakke' && !isset($p[$v])) || ($typ === 'rolle' && !isset($r[$v]))) {
                $feil[] = sprintf('tilganger %s: %s', $i, $k);
            }
        }
    }
    foreach ($d['pakker'] as $x) {
        if (array_key_exists('sektor', $x)) {
            $feil[] = sprintf('pakke %s: har sektor (skillet offentlig/privat er fjernet)', $x['id']);
        }
    }
    if (array_key_exists('sektor', $d['meta'])) {
        $feil[] = 'meta: har sektor (skillet offentlig/privat er fjernet)';
    }
    $td = is_array($d['tjenester-detaljer'] ?? null) ? $d['tjenester-detaljer'] : [];
    $tdn = array_fill_keys(array_map('strval', array_keys($td)), true);
    if (array_diff_key($t, $tdn) || array_diff_key($tdn, $t)) {
        $feil[] = sprintf('tjenester-detaljer: %d tjenester mangler, %d ukjente', count(array_diff_key($t, $tdn)), count(array_diff_key($tdn, $t)));
    }
    foreach ($td as $i => $x) {
        if (!$x['detaljer'] || !in_array($x['detaljer'][0]['felt'], ['title', 'identifier'], true)) {
            $feil[] = sprintf('tjenester-detaljer %s: mangler tittel/id', $i);
        }
        foreach ($x['detaljer'] as $f) {
            if ($f['felt'] === 'hasCompetentAuthority') {
                if (sann($f['verdi']['id']) && !isset($e[$f['verdi']['id']])) {
                    $feil[] = sprintf('tjenester-detaljer %s: eier %s', $i, $f['verdi']['id']);
                }
                break;
            }
        }
    }
    foreach ([$o, $p, $r, $t, $e] as $samling) {
        foreach ($samling as $i => $_) {
            if (!preg_match('/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,200}$/', (string) $i)) {
                $feil[] = 'ugyldig id: ' . $i;
            }
        }
    }
    if (count($p) !== count($d['pakker']) || count($r) !== count($d['roller']) || count($o) !== count($d['omrader'])) {
        $feil[] = 'duplikate id-er';
    }
    if ($feil) {
        throw new ByggFeil("Validering feilet:\n  " . implode("\n  ", array_slice($feil, 0, 50)));
    }
}

/** Dekoder varint-strengene i kartdataene (motsatt av kartlayout enc). Ugyldige tegn gir unntak. */
function kart_dec(string $s): array
{
    $ut = [];
    $v = 0;
    $sh = 0;
    $n = strlen($s);
    for ($i = 0; $i < $n; $i++) {
        $c = strpos(B64, $s[$i]);
        if ($c === false) {
            throw new \ValueError('ugyldig tegn i kartdata');
        }
        $v += ($c & 31) << $sh;
        if ($c & 32) {
            $sh += 5;
        } else {
            $ut[] = $v;
            $v = 0;
            $sh = 0;
        }
    }
    if ($sh) {
        throw new \ValueError('avkuttet varint');
    }
    return $ut;
}

/** Dekoder en indeksmengde ('d' + deltaer eller 'r' + løp), som i assets/kart.js. */
function kart_dec_set(string $s): array
{
    if ($s === '' || !str_contains('dr', $s[0])) {
        throw new \ValueError('ukjent mengdekoding');
    }
    $a = kart_dec(substr($s, 1));
    $ut = [];
    $prev = -1;
    if ($s[0] === 'd') {
        foreach ($a as $x) {
            $prev += $x + 1;
            $ut[] = $prev;
        }
    } else {
        if (count($a) % 2) {
            throw new \ValueError('ulike par i løpskoding');
        }
        for ($k = 0; $k < count($a); $k += 2) {
            $prev += $a[$k] + 1;
            for ($j = $prev; $j < $prev + $a[$k + 1]; $j++) {
                $ut[] = $j;
            }
            $prev += $a[$k + 1] - 1;
        }
    }
    return $ut;
}

/**
 * Sjekker at kartdataene peker på id-er som finnes, og at plassene er gyldige. Tjenesteeiere og roller i kartet må
 * ha innhold (tjenester eller pakker).
 */
function valider_kart(array $d): void
{
    $tj = is_array($d['tjenester']) ? $d['tjenester'] : [];
    $sett = static fn(array $l) => array_fill_keys(array_map(static fn($x) => (string) $x['id'], $l), true);
    $kjent = ['p' => $sett($d['pakker']), 'e' => $sett($d['eiere']), 'r' => $sett($d['roller']),
        'th' => $sett($d['omrader']) + ['uten' => true]];
    $feil = [];
    $k = $d['kart'];
    $ids = $k['id'];
    $n = count($k['s']['n']);
    if (count($ids['s']) !== $n || count($ids['p']) !== count($k['p']) || count($ids['e']) !== count($k['e'])
        || count($ids['r']) !== count($k['r']) || count($ids['th']) !== count($k['th'])) {
        $feil[] = 'kart: id-listene har feil lengde';
    }
    foreach ($ids['s'] as $i) {
        if (!array_key_exists((string) $i, $tj)) {
            $feil[] = 'kart: ukjent tjeneste ' . $i;
        }
    }
    $iss = array_fill_keys(array_map('strval', $ids['s']), true);
    $tjs = array_fill_keys(array_map('strval', array_keys($tj)), true);
    if ($iss != $tjs) {
        $feil[] = sprintf('kart: %d tjenester mangler i kartet', count(array_diff_key($tjs, $iss)));
    }
    foreach ([['p', 'pakke'], ['e', 'tjenesteeier'], ['r', 'rolle'], ['th', 'tema']] as [$t, $tekst]) {
        foreach ($ids[$t] as $i) {
            if (!isset($kjent[$t][$i])) {
                $feil[] = sprintf('kart: ukjent %s %s', $tekst, $i);
            }
        }
        if (count(array_unique(array_map('strval', $ids[$t]))) !== count($ids[$t])) {
            $feil[] = 'kart: doble id-er for ' . $tekst;
        }
    }
    try {
        $xy = kart_dec($k['s']['xy']);
        $utenfor = count($xy) !== 2 * $n;
        for ($j = 0; !$utenfor && $j < count($xy); $j += 2) {
            if (!(0 <= $xy[$j] && $xy[$j] <= $k['W'] * 10 && 0 <= $xy[$j + 1] && $xy[$j + 1] <= $k['H'] * 10)) {
                $utenfor = true;
            }
        }
        if ($utenfor) {
            $feil[] = 'kart: tjenesteplassene (s.xy) mangler eller ligger utenfor kartet';
        }
        foreach (['t', 'e', 'ty'] as $felt) {
            if (count(kart_dec($k['s'][$felt])) !== $n) {
                $feil[] = sprintf('kart: s.%s har feil lengde', $felt);
            }
        }
        $ei = kart_dec_set($k['s']['i']);
        $antallEnkelt = 0;
        foreach ($ids['s'] as $i) {
            if (sann($tj[$i]['enkeltvis'] ?? null)) {
                $antallEnkelt++;
            }
        }
        $ugyldig = false;
        foreach ($ei as $si) {
            if (!(0 <= $si && $si < $n)) {
                $ugyldig = true;
            }
        }
        if ($ugyldig || count($ei) !== $antallEnkelt) {
            $feil[] = 'kart: enkelttilgangene (s.i) stemmer ikke med tjenestene';
        }
        foreach (kart_dec($k['s']['t']) as $t) {
            if (!(0 <= $t && $t < count($k['th']))) {
                $feil[] = 'kart: tjeneste med ukjent tema';
                break;
            }
        }
        foreach ($k['p'] as $p) {
            foreach (kart_dec_set($p[4]) as $si) {
                if (!(0 <= $si && $si < $n)) {
                    $feil[] = sprintf('kart: pakken %s peker på ukjent tjeneste', $p[0]);
                    break;
                }
            }
        }
        foreach ($k['r'] as $r) {
            $bad = false;
            foreach (kart_dec_set($r[6]) as $si) {
                $bad = $bad || !(0 <= $si && $si < $n);
            }
            foreach (kart_dec_set($r[5]) as $pi) {
                $bad = $bad || !(0 <= $pi && $pi < count($k['p']));
            }
            if ($bad) {
                $feil[] = sprintf('kart: rollen %s peker på ukjent tjeneste eller pakke', $r[0]);
            }
        }
        $eier_n = [];
        foreach (kart_dec($k['s']['e']) as $e) {
            $eier_n[$e - 1] = ($eier_n[$e - 1] ?? 0) + 1;
        }
        $tomme = [];
        for ($i = 0; $i < count($k['e']); $i++) {
            if (empty($eier_n[$i])) {
                $tomme[] = $ids['e'][$i];
            }
        }
        foreach ($k['r'] as $i => $r) {
            if (!kart_dec_set($r[5]) && !kart_dec_set($r[6])) {
                $tomme[] = $ids['r'][$i];
            }
        }
        if ($tomme) {
            $feil[] = 'kart: tjenesteeiere eller roller uten innhold: ' . implode(', ', array_slice($tomme, 0, 10));
        }
    } catch (\ValueError | \TypeError $x) {
        $feil[] = sprintf('kart: kan ikke dekode kartdataene (%s)', $x->getMessage());
    }
    if ($feil) {
        throw new ByggFeil("Validering av kartdata feilet:\n  " . implode("\n  ", array_slice($feil, 0, 50)));
    }
}

/** Sjekker at ingen utfasede tjenester eller roller er med, og at ingen post har feltet altinn2. */
function valider_uten_utfasede(array $d): void
{
    $fj = $d['fjernede'];
    $tj = is_array($d['tjenester']) ? $d['tjenester'] : [];
    $feil = [];
    foreach ($fj['tjenester'] as $t) {
        if (array_key_exists($t, $tj)) {
            $feil[] = sprintf('tjeneste %s er utfaset', $t);
        }
    }
    $fr = array_fill_keys($fj['roller'], true);
    foreach ($d['roller'] as $r) {
        if (isset($fr[$r['id']])) {
            $feil[] = sprintf('rolle %s er utfaset', $r['id']);
        }
    }
    $har_felt = static function (mixed $v) use (&$har_felt): bool {
        if (!is_array($v)) {
            return false;
        }
        if (!array_is_list($v) && array_key_exists('altinn2', $v)) {
            return true;
        }
        foreach ($v as $x) {
            if (is_array($x) && $har_felt($x)) {
                return true;
            }
        }
        return false;
    };
    foreach ($d as $navn => $v) {
        if ($navn !== 'fjernede' && $har_felt($v)) {
            $feil[] = sprintf('%s: har feltet altinn2', $navn);
        }
    }
    if ($feil) {
        throw new ByggFeil("Validering feilet:\n  " . implode("\n  ", array_slice($feil, 0, 50)));
    }
}

/** Sletter en mappe med innhold (filer og undermapper, ikke symlenker videre). */
function fjern_mappe(string $mappe): void
{
    if (is_link($mappe) || !is_dir($mappe)) {
        @unlink($mappe);
        return;
    }
    foreach (scandir($mappe) ?: [] as $f) {
        if ($f !== '.' && $f !== '..') {
            fjern_mappe($mappe . '/' . $f);
        }
    }
    @rmdir($mappe);
}

/**
 * Rydder etter avbrutte kjøringer. Kalles med byggelåsen holdt, så ingen annen kjøring kan bruke mappene:
 * halvferdige .ny-*-mapper og pekerfiler, og versjonsmapper som verken er gjeldende eller forrige ($behold).
 */
function rydd_ut(string $ut, array $behold = []): void
{
    $behold = array_map('basename', $behold);
    foreach (scandir($ut) ?: [] as $f) {
        if (str_starts_with($f, '.ny-') || (str_starts_with($f, '.aktiv.') && str_ends_with($f, '.tmp'))
            || (str_starts_with($f, '.v-') && !in_array($f, $behold, true))) {
            fjern_mappe($ut . '/' . $f);
        }
    }
}

/**
 * Skriver datafilene slik at en leser aldri ser en blanding av gammelt og nytt. Alle filene skrives først til en ny
 * mappe <ut>/.ny-…; feiler det, er ingenting endret. Så, avhengig av modus:
 *   - versjonert (oppdateringssiden, eller når <ut>/.aktiv finnes): mappen blir <ut>/.v-<tid>-…, og pekerfila
 *     <ut>/.aktiv byttes med én rename (se datamappe.php). Gjeldende og forrige versjon beholdes, eldre slettes.
 *   - ellers (kommandolinjen mot data/ i repoet): filene flyttes på plass med rename (meta.json sist, siden ETag og
 *     cachenøkler bygger på den). De gamle tas vare på som harde lenker, og feiler en rename, legges alle tilbake.
 * Gir mappen dataene nå ligger i.
 */
function publiser(array $data, string $ut, bool $versjonert): string
{
    $ny = $ut . '/.ny-' . getmypid() . '-' . bin2hex(random_bytes(4));
    if (!@mkdir($ny, 0755)) {
        throw new ByggFeil('Kan ikke lage mappen ' . $ny);
    }
    try {
        foreach ($data as $navn => $innhold) {
            if (@file_put_contents($ny . '/' . $navn . '.json', json_skriv($innhold)) === false) {
                throw new ByggFeil('Kan ikke skrive ' . $ny . '/' . $navn . '.json (full disk eller manglende rettigheter?)');
            }
        }
        if ($versjonert || is_file($ut . '/.aktiv')) {
            $forrige = aktiv_datamappe($ut);
            $navn = '.v-' . gmdate('Ymd\THis\Z') . '-' . bin2hex(random_bytes(3));
            if (!@rename($ny, $ut . '/' . $navn)) {
                throw new ByggFeil('Kan ikke flytte ' . $ny . ' til ' . $ut . '/' . $navn);
            }
            $ny = $ut . '/' . $navn; // ryddes i finally hvis pekeren ikke kan byttes
            $tmp = $ut . '/.aktiv.' . getmypid() . '.tmp';
            if (@file_put_contents($tmp, $navn . "\n") === false || !@rename($tmp, $ut . '/.aktiv')) {
                @unlink($tmp);
                throw new ByggFeil('Kan ikke bytte pekerfila ' . $ut . '/.aktiv; de gamle dataene gjelder fortsatt.');
            }
            $ferdig = $ny;
            $ny = null;
            // Forrige versjon beholdes litt, så forespørsler som allerede har lest pekeren, kan lese ferdig.
            rydd_ut($ut, [$ferdig, $forrige]);
            return $ferdig;
        }
        $gammel = $ny . '/.gammel';
        if (!@mkdir($gammel)) {
            throw new ByggFeil('Kan ikke lage mappen ' . $gammel);
        }
        $navnene = array_keys($data);
        usort($navnene, static fn($a, $b) => ($a === 'meta') <=> ($b === 'meta') ?: strcmp((string) $a, (string) $b));
        $byttet = []; // navn → om det fantes en gammel fil
        try {
            foreach ($navnene as $navn) {
                $mal = $ut . '/' . $navn . '.json';
                $fantes = is_file($mal);
                if ($fantes && !@link($mal, $gammel . '/' . $navn . '.json') && !@copy($mal, $gammel . '/' . $navn . '.json')) {
                    throw new ByggFeil('Kan ikke ta vare på ' . $mal);
                }
                if (!@rename($ny . '/' . $navn . '.json', $mal)) {
                    throw new ByggFeil('Kan ikke flytte ' . $navn . '.json på plass i ' . $ut);
                }
                $byttet[$navn] = $fantes;
            }
        } catch (ByggFeil $e) {
            foreach ($byttet as $navn => $fantes) {
                $mal = $ut . '/' . $navn . '.json';
                if ($fantes) {
                    @rename($gammel . '/' . $navn . '.json', $mal);
                } else {
                    @unlink($mal);
                }
            }
            throw new ByggFeil($e->getMessage() . '. De gamle filene er lagt tilbake.');
        }
        $eldre = $ut . '/kart-altinn2.json'; // fra eldre bygg (før utfasede tjenester ble tatt ut)
        if (file_exists($eldre)) {
            @unlink($eldre);
        }
        return $ut;
    } finally {
        if ($ny !== null && file_exists($ny)) {
            fjern_mappe($ny);
        }
    }
}

/** memory_limit i byte (-1 = ubegrenset). */
function minnegrense(): int
{
    $v = trim((string) ini_get('memory_limit'));
    if ($v === '' || $v === '-1') {
        return -1;
    }
    $n = (int) $v;
    return match (strtolower(substr($v, -1))) {
        'g' => $n * 1024 ** 3,
        'm' => $n * 1024 ** 2,
        'k' => $n * 1024,
        default => $n,
    };
}

/** Navnene i en liste som tekst: «A, B, C og 4 til». */
function navneliste(array $navn): string
{
    $rest = count($navn) - 5;
    return implode(', ', array_slice($navn, 0, $rest > 1 ? 5 : null)) . ($rest > 1 ? " og $rest til" : '');
}

/**
 * Teksten i en linje i endringsloggen («Lagt til: A, B. Tatt ut: C») og objektene den nevner, så navnene kan bli lenker.
 * $deler: ledetekst → [[type, id, navn], …]. Objektene som ikke får plass i teksten («og 3 til»), kommer sist. Hvert objekt
 * får «+» (lagt til, gis nå av), «-» (tatt ut, gis ikke lenger av) eller «» bakerst, så siden til objektet kan si det samme.
 * @return array{0:string,1:array}
 */
function endringstekst(array $deler): array
{
    $tekst = $vist = $rest = [];
    foreach (array_filter($deler) as $hva => $l) {
        $tekst[] = $hva . ' ' . navneliste(array_column($l, 2));
        $l = array_map(static fn(array $o): array => [...$o, ['Lagt til:' => '+', 'Gis nå av' => '+', 'Tatt ut:' => '-', 'Gis ikke lenger av' => '-'][$hva] ?? ''], $l);
        $n = count($l) - 5 > 1 ? 5 : count($l); // som navneliste()
        array_push($vist, ...array_slice($l, 0, $n));
        array_push($rest, ...array_slice($l, $n));
    }
    return [implode('. ', $tekst), array_merge($vist, $rest)];
}

/** Feltene som ikke gir egen linje under «Endret:»: de har sine egne linjer i loggen, eller er bare interne numre og datoer. */
const IKKE_LOGGET = ['identifier', 'title', 'status', 'delegable', 'visible', 'version', 'versionId', 'createdAt', 'updatedAt', 'authorizationReference'];

/** Et felt fra tjenestedetaljene som tekst, til «før» og «nå» i endringsloggen. */
function felttekst(mixed $f): string
{
    $v = $f['verdi'] ?? '';
    return match (true) {
        is_string($f['tekst'] ?? null) => $f['tekst'],
        is_string($v) => $v,
        isset($v['navn']) => $v['navn'],
        isset($v['rader']) => implode("\n", array_map(static fn($r) => implode(' · ', array_filter((array) $r, static fn($c) => is_string($c) && $c !== '')), $v['rader'])),
        is_array($v) && array_is_list($v) && array_filter($v, 'is_string') === $v => implode(', ', $v),
        default => (string) json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
    };
}

/**
 * Feltene som er endret på hver tjeneste: id → [[felt, etikett, før, nå], …]. Sammenligner Altinns egne verdier, så en
 * endring i hvordan vi viser dem, ikke blir en endring i loggen. Den gamle detaljfila (12 MB) deles i tekst og leses én
 * tjeneste om gangen, for hele fila som PHP-array bruker over 100 MB.
 */
function feltendringer(array $ny, string $gammelfil): array
{
    $ut = [];
    $gammel = (string) @file_get_contents($gammelfil);
    foreach (preg_split('/,(?="[^"]+":\{"kilde":)/', substr($gammel, 1, -1)) ?: [] as $bit) {
        $g = json_decode('{' . $bit . '}', true);
        $id = is_array($g) ? array_key_first($g) : null;
        if ($id === null || !isset($ny[$id])) {
            continue;
        }
        [$n, $g] = [json_decode((string) json_encode($ny[$id]), true), $g[$id]];
        [$nd, $gd] = [array_column($n['detaljer'] ?? [], null, 'felt'), array_column($g['detaljer'] ?? [], null, 'felt')];
        foreach (array_diff_key($nd + $gd, array_flip(IKKE_LOGGET)) as $felt => $f) {
            $verdi = static fn(array $d, array $det): mixed => $felt === 'regler' ? $det['regler']['verdi'] ?? null : $d['felt'][$felt] ?? null;
            [$for, $naa] = [felttekst($gd[$felt] ?? null), felttekst($nd[$felt] ?? null)];
            // Bare en annen rekkefølge, eller noe som ikke vises, er ingen endring.
            if ($verdi($n, $nd) != $verdi($g, $gd) && sortert(preg_split('/\n|, /', $for)) !== sortert(preg_split('/\n|, /', $naa))) {
                // Kontaktpunkter kan være navn og e-post til personer. Det som er tatt bort, skal ikke bli stående i loggen.
                $ut[$id][] = $felt === 'contactPoints' ? [$felt, $f['etikett']] : [$felt, $f['etikett'], $for, $naa];
            }
        }
    }
    return $ut;
}

/**
 * Endringsloggen (data/endringer.json): sammenligner de nye dataene med de forrige og legger linjene øverst i loggen.
 *   status  statuskoden per tjeneste, så neste sammenligning slipper å lese detaljfila (12 MB)
 *   logg    [{tid, kat, type, id, navn, eier, tekst, ref}], nyeste først. Det som er fjernet, beholder id-en (API-et gir null for det som ikke finnes).
 *           ref: [[type, id, navn, «+», «-» eller «»], …], objektene teksten nevner (mangler i linjer fra før 0.11.0)
 *           endr: [[hva, før, nå], …], det som sto før og det som står nå (fra 0.32.0). Uten før og nå for kontaktpunkter.
 * $felt er feltendringer(). Loggen beholder alle linjer.
 * $gammel er de forrige datafilene (navn → innhold). Mangler de, beholdes loggen uten nye linjer, så første bygg ikke
 * melder alt som nytt.
 */
function endringslogg(array $ny, array $gammel, array $felt = []): array
{
    $status = [];
    foreach ($ny['tjenester-detaljer'] as $id => $d) {
        $s = $d['felt']['status'] ?? null;
        if (is_string($s) && $s !== '') {
            $status[$id] = $s;
        }
    }
    $forrige = is_array($gammel['endringer'] ?? null) ? $gammel['endringer'] : [];
    // Engangsrettelse: linjen sto i loggen bare fordi overflødige mellomrom i Altinns policyfil ble borte. Kan slettes når den er ute av loggen.
    $logg = array_values(array_filter($forrige['logg'] ?? [], static fn(array $x): bool => [$x['id'] ?? null, $x['tid'] ?? null] !== ['app_din_innsending', '2027-01-02T00:01:02+00:00']));
    $filer = ['tjenester', 'pakker', 'roller', 'eiere', 'omrader', 'tilganger'];
    foreach ($filer as $f) {
        if (!is_array($gammel[$f] ?? null)) {
            return ['status' => dikt($status), 'logg' => $logg];
        }
    }
    $nye = [];
    $legg = static function (string $kat, string $type, int|string|null $id, string $navn, ?string $eier, string $tekst, array $ref = [], array $endr = []) use (&$nye, $ny): void {
        $nye[] = ['tid' => $ny['meta']['hentet'], 'kat' => $kat, 'type' => $type, 'id' => $id === null ? null : (string) $id,
            'navn' => $navn, 'eier' => $eier, 'tekst' => $tekst, 'ref' => $ref] + ($endr ? ['endr' => $endr] : []);
    };
    $per_id = static fn(array $l): array => array_column($l, null, 'id');
    // Tekniske roller vises ikke på tilganger.no og logges ikke.
    $roller = static fn(array $l): array => $per_id(array_filter($l, static fn($r) => empty($r['skjult'])));
    [$tj, $gtj] = [(array) $ny['tjenester'], $gammel['tjenester']];
    [$pak, $gpak] = [$per_id($ny['pakker']), $per_id($gammel['pakker'])];
    [$rol, $grol] = [$roller($ny['roller']), $roller($gammel['roller'])];
    [$til, $gtil] = [(array) $ny['tilganger'], $gammel['tilganger']];

    foreach ($tj as $id => $t) {
        $g = $gtj[$id] ?? null;
        if ($g === null) {
            $legg('ny', 'tjeneste', $id, $t['tittel'], $t['eier'], ($status[$id] ?? '') === 'UnderDevelopment' ? 'Under utvikling' : '');
            continue;
        }
        $s = $status[$id] ?? null;
        if ($s !== null && isset($forrige['status']) && $s !== ($forrige['status'][$id] ?? null)) {
            $legg('status', 'tjeneste', $id, $t['tittel'], $t['eier'], 'Ny status: ' . tjenestestatus($s)['navn']);
        }
        $e = [];
        if ($t['enkeltvis'] !== $g['enkeltvis']) {
            $e[] = $t['enkeltvis'] ? 'Kan nå gis som enkelttilgang' : 'Kan ikke lenger gis som enkelttilgang';
        }
        if ($t['synlig'] !== $g['synlig']) {
            $e[] = $t['synlig'] ? 'Er nå synlig i Altinn' : 'Er ikke lenger synlig i Altinn';
        }
        if ($e) {
            $legg('enkelt', 'tjeneste', $id, $t['tittel'], $t['eier'], implode('. ', $e));
        }
        // Tjenester lagt til i og tatt ut av pakker logges på pakken; her står rollene og endrede handlinger.
        [$na, $da] = [(array) ($til[$id] ?? []), $gtil[$id] ?? []];
        $deler = ['Gis nå av' => [], 'Gis ikke lenger av' => [], 'Endrede handlinger for' => []];
        $endr = [];
        $navn = static fn(array $h): string => implode(', ', array_map(handlingsnavn(...), $h));
        foreach ($na + $da as $n => $_) {
            [$type, $kilde] = explode(':', (string) $n, 2);
            $x = $type === 'rolle' ? ($rol[$kilde] ?? $grol[$kilde] ?? null) : ($pak[$kilde] ?? null);
            $hva = !isset($da[$n]) ? 'Gis nå av' : (!isset($na[$n]) ? 'Gis ikke lenger av' : 'Endrede handlinger for');
            if ($x === null || ($hva === 'Endrede handlinger for' ? !array_diff($na[$n], $da[$n]) && !array_diff($da[$n], $na[$n]) : $type !== 'rolle')) {
                continue;
            }
            $deler[$hva][] = [$type, $kilde, $x['navn']];
            if ($hva === 'Endrede handlinger for') {
                $endr[] = [$x['navn'], $navn($da[$n]), $navn($na[$n])];
            }
        }
        if (array_filter($deler)) {
            $legg('tilgang', 'tjeneste', $id, $t['tittel'], $t['eier'], ...[...endringstekst($deler), $endr]);
        }
    }
    foreach (array_diff_key($gtj, $tj) as $id => $t) {
        $var = [];
        foreach ($gtil[$id] ?? [] as $n => $_) {
            [$type, $kilde] = explode(':', (string) $n, 2);
            if (($x = ($type === 'rolle' ? $grol : $gpak)[$kilde] ?? null) !== null) {
                $var[] = [$type, $kilde, $x['navn']];
            }
        }
        $legg('borte', 'tjeneste', $id, $t['tittel'], $t['eier'], ...endringstekst(['Ble gitt av' => $var]));
    }
    foreach (['pakke' => [$pak, $gpak, 'pakker', 'Ny tilgangspakke', 'Tilgangspakken er fjernet'],
        'rolle' => [$rol, $grol, 'roller', 'Ny rolle', 'Rollen er fjernet'],
        'eier' => [$per_id($ny['eiere']), $per_id($gammel['eiere']), 'eiere', 'Ny tjenesteeier', 'Har ingen tjenester lenger']] as $type => [$na, $da, $kat, $nytt, $vekk]) {
        foreach ($na as $id => $x) {
            $g = $da[$id] ?? null;
            if ($g === null) {
                $legg($kat, $type, $id, $x['navn'], null, $nytt);
                continue;
            }
            // Innholdet: tjenestene i pakken og pakkene rollen gir. Nye og fjernede tjenester og pakker har egne linjer.
            [$liste, $n, $f] = $type === 'pakke' ? ['tjenester', $tj, $gtj] : ['pakker', $pak, $gpak];
            $objekter = static fn(array $ider): array => array_map(static fn($i) => [$type === 'pakke' ? 'tjeneste' : 'pakke', (string) $i, $n[$i]['tittel'] ?? $n[$i]['navn']], $ider);
            $begge = static fn($i): bool => isset($n[$i], $f[$i]);
            $inn = $type === 'eier' ? [] : array_values(array_filter(array_diff($x[$liste], $g[$liste]), $begge));
            $ut = $type === 'eier' ? [] : array_values(array_filter(array_diff($g[$liste], $x[$liste]), $begge));
            if ($inn || $ut) {
                $legg($kat, $type, $id, $x['navn'], null, ...endringstekst(['Lagt til:' => $objekter($inn), 'Tatt ut:' => $objekter($ut)]));
            }
        }
        foreach (array_diff_key($da, $na) as $id => $x) {
            $legg($kat, $type, $id, $x['navn'], null, $vekk);
        }
    }
    foreach (['tjeneste' => [$tj, $gtj, 'tittel'], 'pakke' => [$pak, $gpak, 'navn'], 'rolle' => [$rol, $grol, 'navn'],
        'omrade' => [$per_id($ny['omrader']), $per_id($gammel['omrader']), 'navn'], 'eier' => [$per_id($ny['eiere']), $per_id($gammel['eiere']), 'navn']] as $type => [$na, $da, $navnefelt]) {
        foreach (array_intersect_key($na, $da) as $id => $x) {
            $g = $da[$id];
            // Beskrivelsen av en tjeneste er kuttet i $tj. Er detaljene sammenlignet, står hele teksten der.
            $f = array_column($type === 'tjeneste' ? $felt[$id] ?? [] : [], null, 0);
            if (!isset($f['description']) && ($x['beskrivelse'] ?? null) !== ($g['beskrivelse'] ?? null)) {
                $f = ['description' => ['description', 'Beskrivelse', (string) ($g['beskrivelse'] ?? ''), (string) ($x['beskrivelse'] ?? '')]] + $f;
            }
            if ($type === 'pakke') {
                $omr = static fn(array $d, ?string $o): string => array_column($d['omrader'], 'navn', 'id')[$o] ?? (string) $o;
                if (($x['omrade'] ?? null) !== ($g['omrade'] ?? null)) {
                    $f[] = ['omrade', 'Fullmaktsområde', $omr($gammel, $g['omrade'] ?? null), $omr($ny, $x['omrade'] ?? null)];
                }
                foreach (['kanDelegeres' => 'Kan delegeres', 'kanTildeles' => 'Kan tildeles'] as $k => $etikett) {
                    if (($x[$k] ?? null) !== ($g[$k] ?? null)) {
                        $f[] = [$k, $etikett, empty($g[$k]) ? 'Nei' : 'Ja', empty($x[$k]) ? 'Nei' : 'Ja'];
                    }
                }
            }
            $andre = array_column(array_diff_key($f, ['description' => 1]), 1);
            $e = array_filter([$x[$navnefelt] !== $g[$navnefelt] ? 'Nytt navn, het før «' . $g[$navnefelt] . '»' : '',
                isset($f['description']) ? 'Ny beskrivelse' : '', $andre ? 'Endret: ' . implode(', ', $andre) : '']);
            if ($e) {
                $legg('tekst', $type, $id, $x[$navnefelt], $x['eier'] ?? null, implode('. ', $e), [], array_map(static fn($r) => array_slice($r, 1), array_values($f)));
            }
        }
    }
    // shortcut: hele loggen leses og skrives i hver kjøring, bytt til én fil per år når den passerer rundt 10 MB
    return ['status' => dikt($status), 'logg' => array_merge($nye, $logg)];
}

/**
 * Stopper hvis nøkkeltall har falt mye siden forrige datasett (f.eks. fordi en kilde svarte med for lite).
 * $maksFall 0.3 = mer enn 30 % nedgang i antall tjenester, tilganger, pakker, roller, områder, eiere eller
 * enkelttilganger avviser bygget. Tall under 20 i forrige datasett sjekkes ikke.
 */
function sjekk_mot_forrige(array $antall, string $ut, float $maksFall): void
{
    $m = json_decode((string) @file_get_contents(aktiv_datamappe($ut) . '/meta.json'), true);
    $forrige = is_array($m) && is_array($m['antall'] ?? null) ? $m['antall'] : [];
    $fall = [];
    foreach ($antall as $k => $n) {
        if ($k === 'roller' && !isset($m['rollegrupper'])) {
            continue; // de gjeldende dataene talte alle «roller» (128), de nye bare ekte roller: ikke et fall
        }
        $f = $forrige[$k] ?? null;
        if (is_int($f) && is_int($n) && $f >= 20 && $n < $f * (1 - $maksFall)) {
            $fall[] = sprintf('%s %d → %d', $k, $f, $n);
        }
    }
    if ($fall) {
        throw new ByggFeil(sprintf('Nye data avvist: mer enn %d %% nedgang (%s). De gamle dataene gjelder fortsatt. '
            . 'Er nedgangen riktig, kjør bygg-data.php på kommandolinjen, eller sett oppdatering.maksFall høyere.',
            (int) round($maksFall * 100), implode(', ', $fall)));
    }
}

/** os.path.normpath for stier av typen som brukes her. */
function normpath(string $sti): string
{
    $abs = str_starts_with($sti, '/');
    $deler = [];
    foreach (explode('/', $sti) as $d) {
        if ($d === '' || $d === '.') {
            continue;
        }
        if ($d === '..' && $deler && end($deler) !== '..') {
            array_pop($deler);
        } elseif ($d === '..' && $abs) {
            continue;
        } else {
            $deler[] = $d;
        }
    }
    $r = ($abs ? '/' : '') . implode('/', $deler);
    return $r === '' ? '.' : $r;
}

/**
 * Kjører hele bygget. Valg:
 *   fra_mappe, altinn_data: les lagrede rådata i stedet for å hente fra nettet
 *   ut: mappen datafilene skrives til (standard: data/ ved siden av verktoy/)
 *   lagre_kilder: lagre rådata hit ved henting
 *   logg, logg_feil: funksjoner for fremdrift og feil (standard: stdout og stderr)
 *   versjonert: skriv som versjonsmappe med pekerfil (se publiser()); oppdateringssiden bruker dette
 *   maks_fall: avvis bygget hvis nøkkeltall faller mer enn denne andelen mot gjeldende data (se sjekk_mot_forrige())
 *   kilder_fra: funksjon som gir [altinn, rules, rlist, extra] (trinnvis oppdatering: rådata hentet over flere ping)
 * Bare én kjøring kan skrive til samme ut-mappe om gangen (flock på mappen, holdt hele kjøringen).
 * Gir ['ut' => normalisert ut-mappe, 'mappe' => der filene ligger, 'antall' => meta.antall, 'advarsler' => [...],
 * 'tid_henting' => s, 'tid_bygg' => s]. Kaster ByggFeil ved feil (ingenting er da endret i ut-mappen).
 */
function bygg_kjor(array $valg): array
{
    // Toppen måles til rundt 160 MB. Hev grensen til 512M hvis den er lavere og det er tillatt (aldri senk den).
    $grense = minnegrense();
    if ($grense !== -1 && $grense < 512 * 1024 * 1024 && function_exists('ini_set')) {
        @ini_set('memory_limit', '512M');
        $grense = minnegrense();
    }
    if ($grense !== -1 && $grense < MINSTE_MINNE) {
        throw new ByggFeil(sprintf('memory_limit er %s, men bygget trenger minst 256M (helst 512M) og fikk ikke økt den. '
            . 'Sett memory_limit for PHP (eller FPM-poolen) til minst 256M.', ini_get('memory_limit')));
    }
    // Noen webhotell (bl.a. one.com) har serialize_precision = 100. Sett riktig verdi selv; stopp bare hvis det ikke går.
    if ((string) ini_get('serialize_precision') !== '-1' && function_exists('ini_set')) {
        @ini_set('serialize_precision', '-1');
    }
    if ((string) ini_get('serialize_precision') !== '-1') {
        throw new ByggFeil('serialize_precision må være -1 (standard i PHP), ellers blir flyttallene i datafilene feil.');
    }
    set_time_limit(0);
    $fra = (string) ($valg['fra_mappe'] ?? '');
    if ($fra !== '' && (string) ($valg['altinn_data'] ?? '') === '') {
        throw new ByggFeil('--altinn-data må oppgis sammen med --fra-mappe');
    }
    $ut = normpath($valg['ut'] ?? (__DIR__ . '/../data'));
    if (!is_dir($ut) && !@mkdir($ut, 0777, true) && !is_dir($ut)) {
        throw new ByggFeil('Kan ikke lage mappen ' . $ut);
    }
    // Låsen tas på selve ut-mappen (flock på en mappe virker på Linux), så ingen låsfil blir liggende blant
    // datafilene. Går det ikke, brukes låsfila <ut>/.bygg.laas.
    $las = @fopen($ut, 'r') ?: @fopen($ut . '/.bygg.laas', 'c');
    if ($las === false) {
        throw new ByggFeil('Kan ikke åpne en lås for ' . $ut);
    }
    try {
        if (!flock($las, LOCK_EX | LOCK_NB)) {
            throw new ByggOpptatt('En annen kjøring bygger dataene i ' . $ut . ' nå. Prøv igjen når den er ferdig.');
        }
        rydd_ut($ut, [aktiv_datamappe($ut)]); // halvferdige mapper fra avbrutte kjøringer
        $t0 = microtime(true);
        $kilder = isset($valg['kilder_fra']) ? ($valg['kilder_fra'])()
            : ($fra !== '' ? les_filer($fra, (string) $valg['altinn_data']) : hent_alt($valg['lagre_kilder'] ?? null, $valg));
        $t1 = microtime(true);
        [$data, $advarsler] = bygg(...$kilder);
        $data['kart'] = lag_kart($data);
        valider_kart($data);
        valider_uten_utfasede($data);
        foreach ($advarsler as $x) {
            logg_feil($valg, 'Merk: ' . $x);
        }
        if (isset($valg['maks_fall'])) {
            sjekk_mot_forrige($data['meta']['antall'], $ut, (float) $valg['maks_fall']);
        }
        $gammel = [];
        foreach (['tjenester', 'pakker', 'roller', 'eiere', 'omrader', 'tilganger', 'endringer'] as $f) {
            $gammel[$f] = json_decode((string) @file_get_contents(aktiv_datamappe($ut) . "/$f.json"), true);
        }
        $data['endringer'] = endringslogg($data, $gammel, feltendringer((array) $data['tjenester-detaljer'], aktiv_datamappe($ut) . '/tjenester-detaljer.json'));
        foreach (SPRAKENE as $l) {
            $data["sprak-$l"] = lag_sprak($l, $data, $kilder[0], $kilder[2],
                json_decode((string) @file_get_contents(aktiv_datamappe($ut) . "/sprak-$l.json"), true));
        }
        $mappe = publiser($data, $ut, !empty($valg['versjonert']));
        $t2 = microtime(true);
        $treff = null;
        if (isset($valg['regellager'])) {
            try {
                lagre_regellager($valg['regellager'], ...$kilder);
                $avtrykk = svaravtrykk(...array_slice($kilder, 0, 3));
                $fil = dirname($valg['regellager']) . '/oppdatering-avtrykk.json';
                $treff = treff($avtrykk, json_decode((string) @file_get_contents($fil), true));
                trinn_skriv($fil, (string) json_encode($avtrykk));
            } catch (ByggFeil $e) {
                logg_feil($valg, 'Merk: ' . $e->getMessage() . ' Neste endringssjekk henter mer enn nødvendig.');
            }
        }
        logg($valg, sprintf('Skrev %s: %s', $ut, json_skriv_luftig($data['meta']['antall'])));
        return ['ut' => $ut, 'mappe' => $mappe, 'antall' => $data['meta']['antall'], 'advarsler' => $advarsler, 'treff' => $treff,
            'tid_henting' => $t1 - $t0, 'tid_bygg' => $t2 - $t1];
    } finally {
        flock($las, LOCK_UN);
        fclose($las);
    }
}
