<?php
/**
 * tilganger.no – Egne roller og skreddersydde tilgangspakker (lagring og API).
 * Lastes av api/index.php og kan ikke kjøres direkte.
 *
 * Rollene finnes ikke i Altinn, men er lister for den enkelte bruker, som f.eks. kan brukes ved oppsett av
 * integrasjoner eller manuell tilgangsstyring. Skreddersydde pakker finnes ikke i Altinn i dag.
 *
 * Lagring: JSON-filer i en egen skrivbar mappe (standard ../lagring, sperret med .htaccess og i router.php;
 * anbefalt utenfor webroten i produksjon, se konfig/roller.php.eksempel):
 *   kontoer/<hmac(e-post)>.json   e-postadressen (det eneste stedet den lagres), arbeidsområder, nøkkel-hasher,
 *                                 favoritter og varsler (folger), varselvalg og nettlesere (se varsler.php)
 *   arbeidsomrader/<aid>.json     navn, medlemmer (intern konto-id + maskert adresse), roller, skreddersydde pakker
 *   varsler/<konto-id>.json       varslene bak bjellen (90 dager), se varsler.php
 *   koblinger/<hmac>.json         innlogging med Google, Microsoft eller Facebook → konto-id
 *   logg/<aid>.json               endringslogg (12 måneder)
 *   nokler/<sha256>.json          innlogging i en nettleser (nøkkelen selv lagres ikke)
 *   lenker/<sha256>.json          engangslenker (innlogging 30 min, invitasjon 7 dager; slettes etter 24 t / ved utløp)
 *   grenser/<sha256>.json         rate-begrensning
 *   tekster.json                  faste tekster endret med «Rediger tekster»: {tekster: {nøkkel: {…}}}
 *   innlegg.json                  innleggene på Nyheter, tips og triks; finnes den ikke, vises api/innlegg-start.json
 *   .hemmelighet                  serverhemmelighet (HMAC) hvis den ikke står i konfig
 *   epost.logg                    bare i utvikling (epost.metode = logg)
 * Alle skrivinger skjer under én fillås (.laas) og atomisk (tmp med rettighet 0600, fsync, rename).
 * Låsen slippes mens e-post sendes, så en treg SMTP-tjener ikke stopper andre. Det som skal lagres etterpå, leses på nytt.
 * En fil som ikke er gyldig JSON, har feil id eller et filformat denne utgaven ikke kan lese (for eksempel fra en
 * utviklingsutgave), avvises med en tydelig feil (500 «skadet», årsaken står i feilloggen). Ingenting overskrives.
 *
 * Ruter (alle svar har Cache-Control: no-store; skriveoperasjoner krever JSON-kropp og nøkkel i X-Nokkel):
 *   POST   /api/konto/lenke                        {epost, til?}  → 202 (likt svar om adressen finnes eller ikke). til = min-side:
 *                                                  innlogging uten at det lages et arbeidsområde
 *   POST   /api/konto/inn                          {token, passord?}  → {nokkel, epost, arbeidsomrade}, eller {velgPassord: epost} når det må velges
 *   GET    /api/konto                              → adressen og arbeidsområdene
 *   POST   /api/konto/ut                           glem denne nettleseren
 *   PUT    /api/konto/kallenavn                    {kallenavn}: valgfritt, tomt fjerner det. Vises for personen selv og den som driver nettstedet
 *   DELETE /api/konto                              slett kontoen
 *   GET    /api/konto/folger                       favoritter og varsler: {hyppighet, punkter:[{type, id, navn, favoritt, varsel}]}
 *   PUT    /api/konto/folger                       {type, id, favoritt?, varsel?} og/eller {hyppighet: daglig|ukentlig} → som GET
 *   GET    /api/konto/nytt                         siste endringer i det kontoen følger: {folger, linjer}
 *   GET    /api/konto/kall                         bare for den første skribenten: kall mot Altinn og treff per kjøring, nyeste først
 *   (passord, Google, Microsoft og Facebook: se innlogging.php. Varsler, varselvalg og invitasjoner: se varsler.php)
 *   POST   /api/konto/varsler-av                   {token} fra e-posten: slår av samle-e-posten, uten innlogging
 *   GET    /api/eposter                            tekstene i e-postene løsningen sender, med eksempelverdier
 *   POST   /api/arbeidsomrade                      {navn}   nytt arbeidsområde
 *   GET    /api/arbeidsomrade/{aid}                X-Nokkel (redaktør) eller X-Delingslenke (lesetilgang)
 *   GET    /api/delt                               X-Delingslenke → samme lesevisning
 *   PUT    /api/arbeidsomrade/{aid}                {navn}
 *   DELETE /api/arbeidsomrade/{aid}                {bekreft: navn}  (eier)
 *   POST   /api/arbeidsomrade/{aid}/del/forny      ny delingslenke, den gamle slutter å virke
 *   GET    /api/arbeidsomrade/{aid}/logg[?format=csv]
 *   POST   /api/arbeidsomrade/{aid}/redaktorer     {epost}  inviter (eier)
 *   POST   /api/arbeidsomrade/{aid}/redaktorer/{mid}/send   send invitasjonen på nytt (eier)
 *   DELETE /api/arbeidsomrade/{aid}/redaktorer/{mid}        fjern / trekk tilbake (eier, eller seg selv)
 *   POST   /api/arbeidsomrade/{aid}/eier           {medlem} overfør eierskap (eier)
 *   POST   /api/arbeidsomrade/{aid}/roller         {navn, behov, ansvarlig, pakker, altinnRoller, skreddersydde, enkelttilganger}
 *   PUT    /api/arbeidsomrade/{aid}/roller/{rid}   (felt som sendes, erstattes; med «endret» fra det klienten leste gis 409
 *                                                  når rollen er endret siden. Det samme gjelder pakker)
 *   DELETE /api/arbeidsomrade/{aid}/roller/{rid}
 *   GET    /api/arbeidsomrade/{aid}/roller/{rid}/samlet?format=json|integrasjon|csv|archimate
 *   POST   /api/arbeidsomrade/{aid}/pakker         {navn, beskrivelse, tilganger:[{tjeneste, handlinger, kilde}], forRolle?}
 *                                                  kilde = pakke:<id> eller enkelttilgang. Roller (rolle:<id>) kan ikke være kilde
 *                                                  lenger: nye avvises med 400, men de som alt står i en lagret pakke beholdes.
 *                                                  forRolle er valgfri: uten den lages pakken felles for arbeidsområdet
 *                                                  (lagetFor = null, brukesI = []); med den legges pakken også til rollen.
 *   POST   /api/tilbakemelding                     {tekst, epost?}  til den første skribenten i konfig (ellers epost.fra): sendes straks
 *                                                  når du er innlogget (200), ellers når adressen i epost er bekreftet (202)
 *   POST   /api/tilbakemelding/bekreft             {token} fra e-posten → tilbakemeldingen sendes
 *   GET    /api/innlegg                            Nyheter, tips og triks: {kanSkrive, innlegg}. Krever ikke innlogging; en skribent får også utkastene
 *   POST   /api/innlegg                            {kategori, tittel, tekst, utkast} (skribent, se 'skribenter' i konfig)
 *   PUT    /api/innlegg/{id}                       som over, med «endret» fra det klienten leste (409 når innlegget er endret siden)
 *   DELETE /api/innlegg/{id}
 *   GET    /api/tekster                            tekster endret med «Rediger tekster»: {kanSkrive, tekster: {nøkkel: {…}}}. Krever ikke innlogging
 *   PUT    /api/tekster                            {nokkel, tekst, format, original} (skribent); tom tekst gir originalen tilbake
 *          Id-ene om-<del> er tekstene på Om-siden: PUT lager dem, DELETE gir den opprinnelige teksten tilbake, og GET
 *          gir dem i «tekster» (id → tekst).
 * Skreddersydde pakker lages én gang per arbeidsområde og kan legges til alle roller i arbeidsområdet
 * (rolle.skreddersydde = [pakke-id]). brukesI i oppslaget viser hvilke roller som bruker pakken.
 * Enkelttilganger: en rolle (enkelttilganger:[{tjeneste, handlinger}]) og en skreddersydd pakke (kilde «enkelttilgang»)
 * kan inneholde tjenester valgt enkeltvis. Bare tjenester som kan delegeres enkeltvis (enkeltvis i dataene) kan velges,
 * og bare handlinger som Altinn-pakkene og -rollene gir for tjenesten. Har tjenesten ingen kjente regler, lagres den
 * uten handlinger. Altinn avgjør hva den enkelte faktisk får se og delegere.
 *   PUT    /api/arbeidsomrade/{aid}/pakker/{pid}
 *   DELETE /api/arbeidsomrade/{aid}/pakker/{pid}   fjernes også fra alle roller
 * Utfasede tjenester og roller (data/fjernede.json, laget av verktoy/bygg-data.php) fjernes stille fra eldre lagrede
 * roller og pakker: de tas ut når arbeidsområdet leses (visning, samlet tilgang, eksport, delt lesevisning), og blir
 * ikke lagret igjen. En skreddersydd pakke der alle tilgangene var utfasede, fjernes på samme måte (også fra rollene).
 * Id-er som sendes inn for slike valg, hoppes over uten feil. Andre id-er som ikke lenger finnes
 * i dataene, merkes «finnesIkke» som før.
 */
declare(strict_types=1);

if (!defined('DATANAVIGATOR_API')) {
    http_response_code(403);
    exit;
}

require_once __DIR__ . '/sprak.php';
require __DIR__ . '/innlogging.php';
require __DIR__ . '/varsler.php';

const R_INN_LEVETID = 1800;              // innloggingslenke: 30 min
const R_INVITASJON_LEVETID = 7 * 86400;   // invitasjon: 7 dager
const R_LENKE_BEHOLD = 86400;             // brukte/utløpte innloggingslenker slettes etter 24 t
const R_INVITASJON_BEHOLD = 30 * 86400;   // utløpte invitasjoner fjernes 30 dager etter utløp
const R_NOKKEL_LEVETID = 365 * 86400;     // innlogging i nettleseren: 12 mnd uten bruk
const R_LOGG_BEHOLD = 365 * 86400;        // endringslogg: 12 mnd
const R_LOGG_MAKS = 5000;
const R_INAKTIV = 365 * 86400;            // 12 mnd uten åpning → varsel
const R_INAKTIV_FRIST = 30 * 86400;       // … og sletting 30 dager etter varselet
const R_MAKS_KROPP = 262144;              // 256 KB
// Svar når e-posten ikke kunne sendes (SMTP-tjeneren svarer ikke, avviser innloggingen o.l.). Detaljene står i feilloggen.
const R_EPOST_FEILET = 'Vi fikk ikke sendt e-posten akkurat nå. Prøv igjen om noen minutter. Hjelper ikke det, kontakt driftsansvarlig.';
const R_INVITASJON_FEILET = 'Invitasjonen er lagret, men e-posten kunne ikke sendes. Prøv «Send på nytt» om noen minutter. Hjelper ikke det, kontakt driftsansvarlig.';
const R_MAKS_FIL = 1048576;               // 1 MB per arbeidsområde
const R_MAKS_ROLLER = 200;
const R_MAKS_PAKKER = 200;
const R_MAKS_TILGANGER_I_PAKKE = 500;
const R_MAKS_PAKKER_I_ROLLE = 250;
const R_MAKS_ALTINNROLLER_I_ROLLE = 50;
const R_MAKS_SKR_I_ROLLE = 50;
const R_MAKS_ENKELT_I_ROLLE = 500;
const R_KILDE_ENKELT = 'enkelttilgang';
const R_MAKS_MEDLEMMER = 50;
const R_MAKS_ARBEIDSOMRADER = 20;
const R_MAKS_NOKLER = 20;
const R_NAVN_MAKS = 80;
const R_TEKST_MAKS = 1000;
const R_MAKS_INNLEGG = 500;
const R_FOLG_TYPER = ['pakke' => 'Tilgangspakke', 'tjeneste' => 'Tjeneste', 'rolle' => 'Rolle', 'eier' => 'Tjenesteeier', 'omrade' => 'Fullmaktsområde'];
const R_MAKS_FOLGER = 500;                // favoritter og varsler per konto
const R_TILBAKEMELDING_MAKS = 5000;
const R_VARSEL_TIME = 7;                  // samle-e-posten sendes tidligst kl. 07 (daglig, eller mandag)
const R_VARSEL_LINJER = 50;               // endringer i én e-post; resten står på Siste endringer
const R_INNLEGG_KATEGORIER = ['nyhet', 'tips']; // den første gjelder når kategorien mangler
const R_INNLEGG_MAKS = 20000;             // tegn i teksten i ett innlegg
const R_HANDLINGSREKKEFOLGE = ['instantiate', 'read', 'write', 'complete', 'confirm', 'sign', 'delete', 'subscribe', 'access', 'scopeaccess'];
const R_MERKNAD = 'Tilgangsprofilen finnes ikke i Altinn, men er en liste for den enkelte bruker, som for eksempel kan benyttes ved oppsett av integrasjoner eller manuell tilgangsstyring. obs: Ikke en funksjon i Altinn.';
const R_BUNNTEKST = "tilganger.no er et privat initiativ fra Magne Haagen Grøtting.\nTjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.";

final class RFeil extends ApiFeil
{
    public function __construct(string $melding, int $status, public string $kode = '', public array $ekstra = [])
    {
        parent::__construct($melding, $status);
    }
}

/* ---------- konfig og lagring ---------- */

function rk(): array
{
    static $k = null;
    if ($k !== null) {
        return $k;
    }
    $sti = getenv('DATANAVIGATOR_KONFIG') ?: __DIR__ . '/../konfig/roller.php';
    $finnes = is_file($sti);
    $fil = $finnes ? (require $sti) : [];
    $fil = is_array($fil) ? $fil : [];
    $k = array_replace_recursive([
        // Standardverdiene under er bare for utvikling (php -S). I drift krever r_driftssjekk() en konfigfil.
        'lagring' => __DIR__ . '/../lagring',
        'lagringIWebroten' => false,
        'basisUrl' => '',
        'utvikling' => false,
        'hemmelighet' => '',
        'skribenter' => [],
        'innlogging' => [], // google, microsoft og facebook: av når det ikke står i konfig
        'epost' => [
            'metode' => 'logg', // logg | mail | smtp
            'fra' => 'ikke-svar@localhost',
            'fraNavn' => 'tilganger.no',
            'smtp' => ['vert' => '', 'port' => 587, 'kryptering' => 'tls', 'bruker' => '', 'passord' => '', 'tidsavbrudd' => 5],
        ],
        'grenser' => ['epostMellomrom' => 60, 'epostPerTime' => 5, 'ipPerTime' => 20, 'invitasjonerPerTime' => 20,
            'invitasjonerPerKontoPerTime' => 30],
    ], $fil);
    $k['_konfigfil'] = $finnes;
    $k['_konfigsti'] = $sti;
    return $k;
}

/** Utviklingsmodus: PHPs innebygde server (php -S) eller 'utvikling' => true i konfig. */
function r_utvikling(): bool
{
    return PHP_SAPI === 'cli-server' || rk()['utvikling'] === true;
}

/** Om SMTP-verten er på samme maskin (bare da kan SMTP-innstillingen kryptering være «ingen»). */
function r_lokal_vert(string $vert): bool
{
    return in_array(strtolower(trim($vert, '[]')), ['localhost', '127.0.0.1', '::1'], true);
}

/**
 * Nekter å kjøre Egne roller i drift med utrygt oppsett:
 * konfigfil påkrevd, ikke e-post i logg-modus, basisUrl med https://, lagring utenfor navigator-mappa (webroten),
 * konfigfila utenfor lagringsmappa, og SMTP med TLS (uten TLS bare mot en lokal vert og uten innlogging).
 * Gjelder ikke i utviklingsmodus.
 */
function r_driftssjekk(): void
{
    if (r_utvikling()) {
        return;
    }
    $k = rk();
    $ikke = fn(string $hva) => throw new RFeil("Ditt arbeidsområde er ikke ferdig satt opp på denne serveren ($hva). Kontakt driftsansvarlig.", 503, 'konfig');
    if (!$k['_konfigfil']) {
        $ikke('konfig/roller.php mangler');
    }
    $metode = (string) ($k['epost']['metode'] ?? '');
    if (!in_array($metode, ['mail', 'smtp'], true)) {
        $ikke('e-post må sendes med mail eller smtp');
    }
    if (!preg_match('~^https://[^/\s]+~i', trim((string) $k['basisUrl']))) {
        $ikke('basisUrl må begynne med https://');
    }
    $webrot = realpath(__DIR__ . '/..');
    // Mappa finnes kanskje ikke ennå: finn nærmeste eksisterende foreldermappe og løs opp den.
    $lagring = (string) $k['lagring'];
    $hale = '';
    while (realpath($lagring) === false && dirname($lagring) !== $lagring) {
        $hale = '/' . basename($lagring) . $hale;
        $lagring = dirname($lagring);
    }
    $lagring = (realpath($lagring) ?: $lagring) . $hale;
    // Webhotell der PHP bare kan skrive i webroten: bare under lagring/, som er sperret i navigator/.htaccess i tillegg til
    // sperren r_klargjor() legger i mappa selv.
    $tillatt = $k['lagringIWebroten'] === true && $webrot !== false && str_starts_with($lagring, $webrot . '/lagring/');
    if (!$tillatt && $webrot !== false && ($lagring === $webrot || str_starts_with(rtrim($lagring, '/') . '/', $webrot . '/'))) {
        $ikke('lagringsmappa må ligge utenfor webroten');
    }
    // Konfigfila har serverhemmeligheten og SMTP-passordet. Ligger den i lagringsmappa, følger de med dataene.
    $konfig = realpath((string) $k['_konfigsti']);
    if ($konfig !== false && str_starts_with($konfig, rtrim($lagring, '/') . '/')) {
        $ikke('konfigfila kan ikke ligge i lagringsmappa');
    }
    if ($metode === 'smtp') {
        r_smtp_sjekk($k['epost']['smtp']);
    }
}

/** SMTP uten TLS bare mot lokal vert og uten innlogging (ellers går passord og innloggingslenker i klartekst). */
function r_smtp_sjekk(array $s): void
{
    $krypt = (string) ($s['kryptering'] ?? 'tls');
    if (!in_array($krypt, ['tls', 'ssl', 'ingen'], true)) {
        throw new RFeil('Ukjent SMTP-kryptering i konfig (bruk tls eller ssl).', 503, 'konfig');
    }
    if ($krypt === 'ingen' && (!r_lokal_vert((string) ($s['vert'] ?? '')) || (string) ($s['bruker'] ?? '') !== '')) {
        throw new RFeil('SMTP uten TLS er bare tillatt mot en lokal vert uten innlogging (bruk tls eller ssl).', 503, 'konfig');
    }
}

/** Skriver til serverens feillogg uten e-postadresser (SMTP-svar inneholder ofte mottakeradressen). */
function r_feillogg(string $melding): void
{
    error_log('tilganger.no-roller: ' . preg_replace('/[^\s<>"\'(),;:\[\]]+@[^\s<>"\'(),;:\[\]]+/u', '[e-post]', $melding));
}

/**
 * Navnet på et arbeidsområde slik det står i e-post til andre: uten lenker og domenenavn,
 * så tjenesten ikke kan brukes til å sende lenker til vilkårlige adresser.
 */
function r_epost_navn(string $navn): string
{
    $n = preg_replace('~(?:[a-z][a-z0-9+.-]*://|www\.)\S*~iu', '[lenke fjernet]', $navn);
    $n = preg_replace('~[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*\.\p{L}{2,}\b(?:/\S*)?~u', '[lenke fjernet]', (string) $n);
    return (string) $n;
}

function rsti(string ...$deler): string
{
    return rtrim((string) rk()['lagring'], '/') . ($deler ? '/' . implode('/', $deler) : '');
}

/** Lager lagringsmappa med undermapper og sperrer (.htaccess) første gang. */
function r_klargjor(): void
{
    static $ferdig = false;
    if ($ferdig) {
        return;
    }
    $rot = rsti();
    if (!is_dir($rot) && !@mkdir($rot, 0700, true)) {
        throw new RFeil('Lagringsmappa finnes ikke og kan ikke opprettes.', 503, 'lagring');
    }
    if (!is_writable($rot)) {
        throw new RFeil('Lagringsmappa er ikke skrivbar.', 503, 'lagring');
    }
    foreach (['kontoer', 'arbeidsomrader', 'logg', 'nokler', 'lenker', 'grenser', 'koblinger', 'varsler'] as $m) {
        if (!is_dir("$rot/$m")) {
            @mkdir("$rot/$m", 0700);
        }
    }
    if (!is_file("$rot/.htaccess")) {
        @file_put_contents("$rot/.htaccess", "# Lagring for Egne roller – skal aldri kunne hentes over HTTP.\nRequire all denied\n");
    }
    if (!is_file("$rot/index.html")) {
        @file_put_contents("$rot/index.html", '');
    }
    $ferdig = true;
}

function r_hemmelighet(): string
{
    static $h = null;
    if ($h !== null) {
        return $h;
    }
    $k = (string) rk()['hemmelighet'];
    if (strlen($k) >= 32) {
        return $h = $k;
    }
    $fil = rsti('.hemmelighet');
    $v = @file_get_contents($fil);
    if (is_string($v) && strlen(trim($v)) >= 32) {
        return $h = trim($v);
    }
    $ny = bin2hex(random_bytes(32));
    $tmp = $fil . '.' . getmypid() . '.tmp';
    $maske = umask(0077);
    $skrevet = @file_put_contents($tmp, $ny) === strlen($ny);
    umask($maske);
    @chmod($tmp, 0600);
    // link() feiler hvis en annen prosess kom først; da brukes dens hemmelighet.
    if ($skrevet) {
        @link($tmp, $fil);
    }
    @unlink($tmp);
    $v = trim((string) @file_get_contents($fil));
    if (strlen($v) < 32) {
        r_feillogg('.hemmelighet i lagringsmappa kunne ikke skrives, eller er kortere enn 32 tegn');
        throw new RFeil('Kunne ikke lagre.', 503, 'lagring');
    }
    return $h = $v;
}

/** Eksklusiv lås for hele lagringen. Holdes til forespørselen er ferdig eller r_laas_opp() kalles. */
function r_laas(bool $opp = false): void
{
    static $fh = null;
    if ($opp) {
        if ($fh !== null) {
            flock($fh, LOCK_UN);
            fclose($fh);
            $fh = null;
        }
        return;
    }
    if ($fh !== null) {
        return;
    }
    r_klargjor();
    $f = fopen(rsti('.laas'), 'c');
    if ($f === false || !flock($f, LOCK_EX)) {
        throw new RFeil('Lagringen er opptatt. Prøv igjen.', 503, 'opptatt');
    }
    $fh = $f;
}

/** Slipper låsen før e-post sendes. Data som er lest før dette, kan være endret av andre og skal ikke lagres. */
function r_laas_opp(): void
{
    r_laas(true);
}

/** Nøkler og grenser: en fil som mangler eller ikke kan leses, regnes som borte (den lages på nytt ved behov). */
function r_les(string $sti): ?array
{
    if (!is_file($sti)) {
        return null;
    }
    $t = @file_get_contents($sti);
    if ($t === false) {
        return null;
    }
    $v = json_decode($t, true);
    return is_array($v) ? $v : null;
}

function r_json(array $data): string
{
    return json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
}

/** Skriver data som JSON. Med $maks avvises data som blir større enn $maks byte (413). */
function r_skriv(string $sti, array $data, int $maks = 0): void
{
    $t = r_json($data);
    if ($maks > 0 && strlen($t) > $maks) {
        throw new RFeil('Arbeidsområdet er for stort. Fjern noe før du legger til mer.', 413, 'for-stort');
    }
    r_skriv_raa($sti, $t);
}

/**
 * Atomisk skriving: en ny tmp-fil med rettighet 0600 fra start (umask), fsync, så rename over den gamle.
 * Den gamle fila er urørt til den nye er helt skrevet, så et avbrudd gir aldri en halv fil.
 */
function r_skriv_raa(string $sti, string $tekst): void
{
    $tmp = $sti . '.' . getmypid() . '.' . bin2hex(random_bytes(4)) . '.tmp';
    $maske = umask(0077);
    $fh = @fopen($tmp, 'xb');
    umask($maske);
    $ok = $fh !== false && @fwrite($fh, $tekst) === strlen($tekst) && @fflush($fh) && (!function_exists('fsync') || @fsync($fh));
    if ($fh !== false) {
        @fclose($fh);
    }
    if (!$ok || !@chmod($tmp, 0600) || !@rename($tmp, $sti)) {
        @unlink($tmp);
        throw new RFeil('Kunne ikke lagre.', 503, 'lagring');
    }
}

function r_slett(string $sti): void
{
    if (is_file($sti)) {
        @unlink($sti);
    }
}

/** Mappe/fil, uten resten av stien (til feilloggen). */
function r_filnavn_logg(string $sti): string
{
    return basename(dirname($sti)) . '/' . basename($sti);
}

/** En fil som er skadet, har feil id eller et ukjent format, avvises. Ingenting skrives. */
function r_skadet(string $sti, string $hvorfor): never
{
    r_feillogg('avviste ' . r_filnavn_logg($sti) . ": $hvorfor");
    throw new RFeil('En lagret fil er skadet eller har et format denne utgaven av tilganger.no ikke kan lese, og ble ikke brukt. Ingenting er endret eller slettet. Kontakt driftsansvarlig.', 500, 'skadet');
}

/**
 * Kontoer, arbeidsområder, endringslogger og lenker: fila som JSON, eller null om den ikke finnes.
 * Ugyldig JSON og filer i et format denne utgaven ikke kan lese (en utviklingsutgave lagret filene som
 * {"kryptert": "<format>", …}), avvises med r_skadet i stedet for å bli lest feil eller overskrevet.
 */
function r_les_fil(string $sti): ?array
{
    if (!is_file($sti)) {
        return null;
    }
    $t = @file_get_contents($sti);
    if ($t === false) {
        throw new RFeil('Kunne ikke lese lagringen.', 503, 'lagring');
    }
    $v = json_decode($t, true);
    if (!is_array($v)) {
        r_skadet($sti, 'ikke gyldig JSON');
    }
    if (array_key_exists('kryptert', $v)) {
        $format = is_string($v['kryptert']) ? substr((string) preg_replace('/[^A-Za-z0-9._-]/', '', $v['kryptert']), 0, 40) : '?';
        r_skadet($sti, "filformatet «{$format}» støttes ikke av denne utgaven (fila er fra en utviklingsutgave og må slettes eller legges inn på nytt)");
    }
    return $v;
}

function r_ws(string $aid): ?array
{
    if (!preg_match('/^[0-9a-f]{20}\z/', $aid)) {
        return null;
    }
    $sti = rsti('arbeidsomrader', "$aid.json");
    $ws = r_les_fil($sti);
    return $ws === null || ($ws['id'] ?? null) === $aid ? $ws : r_skadet($sti, 'feil id i fila');
}

function r_skriv_ws(array $ws): void
{
    r_skriv(rsti('arbeidsomrader', $ws['id'] . '.json'), $ws, R_MAKS_FIL);
}

/** Endringsloggen (liste), [] om den ikke finnes. */
function r_les_logg(string $aid): array
{
    $sti = rsti('logg', "$aid.json");
    $l = r_les_fil($sti);
    if ($l === null) {
        return [];
    }
    return array_is_list($l) ? $l : r_skadet($sti, 'ikke en liste');
}

function r_skriv_logg(string $aid, array $l): void
{
    r_skriv(rsti('logg', "$aid.json"), $l);
}

function r_lenke(string $hash): ?array
{
    return preg_match('/^[0-9a-f]{64}\z/', $hash) ? r_les_fil(rsti('lenker', "$hash.json")) : null;
}

function r_lagre_lenke(string $hash, array $l): void
{
    r_skriv(rsti('lenker', "$hash.json"), $l);
}

function r_token(int $byte = 32): string
{
    return rtrim(strtr(base64_encode(random_bytes($byte)), '+/', '-_'), '=');
}

function r_hash(string $token): string
{
    return hash('sha256', $token);
}

function r_iso(?int $t): ?string
{
    return $t === null ? null : date(DATE_ATOM, $t);
}

/* ---------- e-post ---------- */

function r_normal_epost(mixed $v): string
{
    if (!is_string($v)) {
        throw new RFeil('Skriv en gyldig e-postadresse.', 400, 'epost');
    }
    $e = strtolower(trim($v));
    if ($e === '' || strlen($e) > 254 || !filter_var($e, FILTER_VALIDATE_EMAIL) || preg_match('/[\s<>,;"\\\\]/', $e)) {
        throw new RFeil('Skriv en gyldig e-postadresse.', 400, 'epost');
    }
    return $e;
}

/** k***@orland.kommune.no */
function r_masker(string $epost): string
{
    [$lokal, $domene] = explode('@', $epost, 2);
    return mb_substr($lokal, 0, 1) . '***@' . $domene;
}

/** Personen slik den lagres i logg og «endret av»: maskert adresse og konto-id. Hele adressen står bare i kontofila. */
function r_person(array $m): string
{
    return $m['maskert'] . '|' . $m['konto'];
}

/** Hele adressen så lenge kontoen finnes, ellers den maskerte (også eldre oppføringer uten konto-id). */
function r_person_vis(?string $p): ?string
{
    static $kjent = [];
    if ($p === null || !preg_match('/^(.*)\|([0-9a-f]{64})\z/s', $p, $d)) {
        return $p;
    }
    return $kjent[$d[2]] ??= r_konto($d[2])['epost'] ?? $d[1];
}

function r_konto_id(string $epost): string
{
    return hash_hmac('sha256', 'konto|' . $epost, r_hemmelighet());
}

function r_basis_url(): string
{
    $b = trim((string) rk()['basisUrl']);
    if ($b !== '') {
        if (!r_utvikling() && !preg_match('~^https://~i', $b)) {
            throw new RFeil('Utsending av e-post er ikke ferdig satt opp (basisUrl må begynne med https://).', 503, 'konfig');
        }
        return rtrim($b, '/') . '/';
    }
    if ((rk()['epost']['metode'] ?? 'logg') !== 'logg') {
        // Utledet fra Host-hodet ville latt hvem som helst styre hvor lenkene peker (vertshode-injeksjon).
        throw new RFeil('Utsending av e-post er ikke ferdig satt opp (basisUrl mangler i konfig).', 503, 'konfig');
    }
    $https = ($_SERVER['HTTPS'] ?? '') !== '' && ($_SERVER['HTTPS'] ?? '') !== 'off';
    $vert = preg_replace('/[^A-Za-z0-9.:\[\]-]/', '', (string) ($_SERVER['HTTP_HOST'] ?? 'localhost'));
    $mappe = rtrim(str_replace('\\', '/', dirname(dirname((string) ($_SERVER['SCRIPT_NAME'] ?? '/api/index.php')))), '/');
    return ($https ? 'https' : 'http') . '://' . $vert . $mappe . '/';
}

function r_send_epost(string $til, string $emne, string $tekst): void
{
    $k = rk()['epost'];
    $fra = (string) $k['fra'];
    $fraNavn = (string) $k['fraNavn'];
    if (!filter_var($fra, FILTER_VALIDATE_EMAIL) && $k['metode'] !== 'logg') {
        throw new RFeil('Avsenderadressen i konfig er ugyldig.', 503, 'konfig');
    }
    $fraNavn = preg_replace('/[\r\n"<>]/', '', $fraNavn);
    switch ($k['metode']) {
        case 'logg':
            if (!r_utvikling()) {
                throw new RFeil('E-post i logg-modus er bare for utvikling.', 503, 'konfig');
            }
            $linje = "---- " . date(DATE_ATOM) . "\nTil: $til\nEmne: $emne\n\n$tekst\n";
            file_put_contents(rsti('epost.logg'), $linje, FILE_APPEND | LOCK_EX);
            @chmod(rsti('epost.logg'), 0600);
            return;
        case 'mail':
            $hoder = "From: " . mb_encode_mimeheader($fraNavn, 'UTF-8', 'Q') . " <$fra>\r\nMIME-Version: 1.0\r\n"
                . "Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\nAuto-Submitted: auto-generated";
            $send = fn(string ...$valg): bool => mail($til, mb_encode_mimeheader($emne, 'UTF-8', 'Q'), str_replace("\n", "\r\n", $tekst), $hoder, ...$valg);
            try {
                $ok = $send('-f' . $fra);
            } catch (TypeError) {
                $ok = $send(); // PHP hos one.com kaster TypeError for det femte argumentet uansett verdi; ingenting er sendt da
            }
            if (!$ok) {
                throw new RuntimeException('mail() feilet');
            }
            return;
        case 'smtp':
            r_smtp($k['smtp'], $fra, $fraNavn, $til, $emne, $tekst);
            return;
        default:
            throw new RFeil('Ukjent e-postmetode i konfig.', 503, 'konfig');
    }
}

/**
 * Minimal SMTP-klient: STARTTLS eller implisitt TLS, AUTH PLAIN eller LOGIN, én mottaker.
 * Sertifikatet til SMTP-tjeneren sjekkes alltid (mot systemets rotsertifikater, eller mot 'cafil' i konfig for en intern
 * CA). Kroppen sendes som quoted-printable, så den er 7-biters og virker også mot tjenere uten 8BITMIME.
 * Feil kastes som RuntimeException med en melding for feilloggen (r_feillogg fjerner adresser fra den).
 */
function r_smtp(array $s, string $fra, string $fraNavn, string $til, string $emne, string $tekst): void
{
    r_smtp_sjekk($s);
    $krypt = (string) ($s['kryptering'] ?? 'tls');
    $vert = (string) $s['vert'];
    $tid = max(1, (int) ($s['tidsavbrudd'] ?? 5));
    $adr = ($krypt === 'ssl' ? 'ssl://' : 'tcp://') . $vert . ':' . (int) $s['port'];
    $ssl = ['verify_peer' => true, 'verify_peer_name' => true, 'peer_name' => $vert, 'SNI_enabled' => true];
    if ((string) ($s['cafil'] ?? '') !== '') {
        if (!is_readable((string) $s['cafil'])) {
            // Ellers feiler TLS bare med «STARTTLS feilet», uten at årsaken (fila) står noe sted.
            throw new RuntimeException('SMTP: CA-fila i cafil kan ikke leses av PHP-brukeren (finnes ikke, mangler leserettighet, eller ligger i en privat /tmp for webserveren)');
        }
        $ssl['cafile'] = (string) $s['cafil'];
    }
    $ctx = stream_context_create(['ssl' => $ssl]);
    $c = @stream_socket_client($adr, $en, $es, (float) $tid, STREAM_CLIENT_CONNECT, $ctx);
    if ($c === false) {
        $tls = error_get_last()['message'] ?? '';
        throw new RuntimeException("SMTP: får ikke kontakt med $vert:" . (int) $s['port'] . " ($es"
            . (str_contains($tls, 'certificate') ? '; sertifikatet kunne ikke godkjennes' : '') . ')');
    }
    stream_set_timeout($c, $tid);
    $les = function (int $forventet, string $steg) use ($c): string {
        $svar = '';
        while (($l = fgets($c, 1024)) !== false) {
            $svar .= $l;
            if (strlen($l) < 4 || $l[3] === ' ') {
                break;
            }
        }
        if ($svar === '' && (stream_get_meta_data($c)['timed_out'] ?? false)) {
            throw new RuntimeException("SMTP: tidsavbrudd ($steg)");
        }
        if ((int) substr($svar, 0, 3) !== $forventet) {
            throw new RuntimeException("SMTP: uventet svar ($steg): " . ($svar === '' ? 'forbindelsen ble lukket' : trim($svar)));
        }
        return $svar;
    };
    $si = function (string $kmd, int $forventet, string $steg) use ($c, $les): string {
        fwrite($c, $kmd . "\r\n");
        return $les($forventet, $steg);
    };
    /** Utvidelsene tjeneren oppgir i svaret på EHLO (store bokstaver), f.eks. ['STARTTLS' => '', 'AUTH' => 'PLAIN LOGIN']. */
    $utvidelser = function (string $svar): array {
        $u = [];
        foreach (array_slice(preg_split('/\r?\n/', trim($svar)), 1) as $l) {
            $ord = explode(' ', strtoupper(trim(substr($l, 4))), 2);
            $u[$ord[0]] = $ord[1] ?? '';
        }
        return $u;
    };
    try {
        $les(220, 'hilsen');
        $navn = preg_replace('/[^A-Za-z0-9.-]/', '', (string) (gethostname() ?: 'localhost')) ?: 'localhost';
        $ehlo = $utvidelser($si("EHLO $navn", 250, 'EHLO'));
        if ($krypt === 'tls') {
            // Uten STARTTLS ville brukernavn, passord og innloggingslenken gå i klartekst: stopp heller.
            if (!array_key_exists('STARTTLS', $ehlo)) {
                throw new RuntimeException('SMTP: tjeneren tilbyr ikke STARTTLS (kryptering tls i konfig)');
            }
            $si('STARTTLS', 220, 'STARTTLS');
            if (!@stream_socket_enable_crypto($c, true, STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT | STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT)) {
                $tls = error_get_last()['message'] ?? '';
                throw new RuntimeException('SMTP: STARTTLS feilet' . (str_contains($tls, 'certificate') ? ' (sertifikatet kunne ikke godkjennes)' : ''));
            }
            $ehlo = $utvidelser($si("EHLO $navn", 250, 'EHLO etter STARTTLS'));
        }
        if ((string) ($s['bruker'] ?? '') !== '') {
            $metoder = preg_split('/\s+/', (string) ($ehlo['AUTH'] ?? ''), -1, PREG_SPLIT_NO_EMPTY);
            if (in_array('PLAIN', $metoder, true)) {
                $si('AUTH PLAIN ' . base64_encode("\0" . $s['bruker'] . "\0" . $s['passord']), 235, 'innlogging');
            } elseif (in_array('LOGIN', $metoder, true)) {
                $si('AUTH LOGIN', 334, 'innlogging');
                $si(base64_encode((string) $s['bruker']), 334, 'innlogging');
                $si(base64_encode((string) $s['passord']), 235, 'innlogging');
            } else {
                throw new RuntimeException('SMTP: tjeneren tilbyr ikke innlogging med PLAIN eller LOGIN');
            }
        }
        $si("MAIL FROM:<$fra>", 250, 'MAIL FROM');
        $si("RCPT TO:<$til>", 250, 'RCPT TO');
        $si('DATA', 354, 'DATA');
        // Kroppen: CRLF, quoted-printable (høyst 76 tegn per linje), og punktum først på en linje dobles (RFC 5321).
        $kropp = quoted_printable_encode(str_replace("\n", "\r\n", str_replace(["\r\n", "\r"], "\n", rtrim($tekst, "\r\n"))));
        $kropp = preg_replace('/^\./m', '..', $kropp);
        $melding = 'From: ' . mb_encode_mimeheader($fraNavn, 'UTF-8', 'Q') . " <$fra>\r\nTo: <$til>\r\n"
            . 'Subject: ' . mb_encode_mimeheader($emne, 'UTF-8', 'Q') . "\r\nDate: " . date('r') . "\r\n"
            . 'Message-ID: <' . bin2hex(random_bytes(12)) . '@' . substr(strrchr($fra, '@') ?: '@localhost', 1) . ">\r\n"
            . "MIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n"
            . "Auto-Submitted: auto-generated\r\n\r\n" . $kropp . "\r\n.";
        $si($melding, 250, 'sending');
        // E-posten er tatt imot. Et manglende svar på QUIT er ikke en feil i utsendingen.
        try {
            $si('QUIT', 221, 'QUIT');
        } catch (RuntimeException) {
        }
    } finally {
        fclose($c);
    }
}

/* Hver r_brev_… gir [emne, tekst]. De brukes både ved sending og på siden «E-postene vi sender» (r_eposter). */

/** @return array{0:string,1:string} */
function r_brev_innlogging(string $lenke, string $type): array
{
    $bekreft = $type === 'bekreft';
    $avsnitt = match ($type) {
        'ny' => 'Det finnes ikke noe arbeidsområde registrert til denne adressen ennå. Når du har valgt passord, opprettes et tomt arbeidsområde som du blir eier av.',
        'bekreft' => 'Noen – forhåpentligvis du – ba om å logge inn på tilganger.no med denne e-postadressen.',
        default => 'Noen – forhåpentligvis du – ba om å velge passord på tilganger.no for denne e-postadressen.',
    };
    $tekst = "Hei!\n\n$avsnitt\n\n" . ($bekreft ? 'Bekreft adressen og logg inn' : 'Velg passord') . ":\n$lenke\n\n"
        . "Lenken virker i 30 minutter og kan brukes én gang.\n\n"
        . "Ba du ikke om denne lenken? Da kan du se bort fra e-posten. Ingen får tilgang uten å åpne lenken.\n\n"
        . "Del ikke lenken – den er personlig.\n\n"
        . "Hilsen\ntilganger.no\n\n--\nDenne e-posten er sendt automatisk og kan ikke besvares. Adressen din brukes bare til innlogging, invitasjoner og varsler du selv slår på.\n" . R_BUNNTEKST . "\n";
    return [$bekreft ? 'Bekreft e-postadressen din på tilganger.no' : 'Velg passord på tilganger.no', $tekst];
}

/** @return array{0:string,1:string} */
function r_brev_invitasjon(string $lenke, string $wsNavn, string $av): array
{
    $wsNavn = r_epost_navn($wsNavn);
    $tekst = "Hei!\n\nDu er lagt til som redaktør for arbeidsområdet «{$wsNavn}» på tilganger.no. Invitasjonen er sendt av {$av}.\n\n"
        . "Som redaktør kan du opprette og endre tilgangsprofiler og skreddersydde tilgangspakker. Endringene dine føres i en endringslogg som andre redaktører kan se, med e-postadressen din.\n\n"
        . "Godta og logg inn:\n$lenke\n\n"
        . "Lenken virker i 7 dager og kan brukes én gang. Har du ikke logget inn før, velger du et passord først. Senere logger du inn med e-postadressen og passordet.\n\n"
        . "Tilgangsprofilene i arbeidsområdet finnes ikke i Altinn, men er lister for den enkelte bruker, for eksempel til oppsett av integrasjoner eller manuell tilgangsstyring. Ingen tilganger i Altinn endres.\n\n"
        . "Kjenner du ikke til dette? Se bort fra e-posten. Du blir ikke redaktør før du har åpnet lenken og logget inn, og eieren kan trekke invitasjonen tilbake.\n\n"
        . "Hilsen\ntilganger.no\n\n--\nDenne e-posten er sendt automatisk og kan ikke besvares. Adressen din brukes bare til innloggingslenker, invitasjoner og varsler du selv slår på.\n" . R_BUNNTEKST . "\n";
    // Emnet har ikke navnet på arbeidsområdet: det er fritekst fra den som inviterer.
    return ['Du er invitert som redaktør av et arbeidsområde på tilganger.no', $tekst];
}

/** @return array{0:string,1:string} */
function r_brev_inaktiv(string $wsNavn): array
{
    $wsNavn = r_epost_navn($wsNavn);
    $tekst = "Hei!\n\nArbeidsområdet «{$wsNavn}» på tilganger.no er ikke åpnet på 12 måneder. Det slettes om 30 dager.\n\n"
        . "Vil du beholde det, logger du inn og åpner arbeidsområdet før den tid.\n\n"
        . "Hilsen\ntilganger.no\n\n--\nDenne e-posten er sendt automatisk og kan ikke besvares.\n" . R_BUNNTEKST . "\n";
    return ['Et arbeidsområde på tilganger.no slettes om 30 dager', $tekst];
}

/** Alle e-postene løsningen sender, med eksempelverdier: [{tittel, emne, tekst}]. */
function r_eposter(): array
{
    $url = r_basis_url() . '#/';
    $linjer = [['type' => 'pakke', 'id' => 'lonn', 'navn' => 'Lønn', 'kat' => 'pakker', 'tekst' => 'Lagt til: Eksempeltjeneste']];
    $ut = [];
    foreach ([
        'Nytt eller glemt passord' => r_brev_innlogging("{$url}roller/inn/…", 'inn'),
        'Nytt arbeidsområde' => r_brev_innlogging("{$url}roller/inn/…", 'ny'),
        'Invitasjon til redaktør' => r_brev_invitasjon("{$url}roller/inn/…", 'Eksempel kommune', 'kari@eksempel.no'),
        'Varsel om endringer' => r_brev_varsel($linjer, '…', [['Skoleleder er endret', 'kari@eksempel.no i «Eksempel kommune»', '#/roller/…']]),
        'Ny eier, fjernet eller slettet arbeidsområde' => r_brev_hendelse('Du er ny eier av «Eksempel kommune»', 'Overført fra kari@eksempel.no', '#/roller/…'),
        'Arbeidsområde som ikke er i bruk' => r_brev_inaktiv('Eksempel kommune'),
        ...(r_maater()['leverandorer'] === [] ? [] : ['Bekreft adressen' => r_brev_innlogging("{$url}roller/inn/…", 'bekreft')]),
        'Endret innlogging' => r_brev_endring('Passordet ditt er endret. Andre nettlesere er logget ut.'),
        'Bekreftelse av tilbakemelding' => r_brev_bekreft('…'),
        'Tilbakemelding til driftsansvarlig' => r_brev_tilbakemelding('kari@eksempel.no', 'Teksten i tilbakemeldingen.'),
    ] as $tittel => [$emne, $tekst]) {
        $ut[] = ['tittel' => $tittel, 'emne' => $emne, 'tekst' => $tekst];
    }
    return $ut;
}

/** Sender uten å la feil i utsendingen endre svaret (feilen logges på serveren). */
function r_send_trygt(callable $f): bool
{
    try {
        $f();
        return true;
    } catch (RFeil $e) {
        throw $e; // konfigurasjonsfeil: samme svar uansett adresse
    } catch (Throwable $e) {
        r_feillogg('e-post feilet: ' . $e->getMessage());
        return false;
    }
}

/* ---------- rate-begrensning ---------- */

/** Registrerer et forsøk; kaster 429 hvis det er for tett eller for mange den siste timen. */
function r_grense(string $nokkel, int $perTime, int $mellomrom = 0): void
{
    $fil = rsti('grenser', r_hash($nokkel) . '.json');
    $na = time();
    $g = r_les($fil) ?? ['t' => []];
    $t = array_values(array_filter(array_map('intval', $g['t'] ?? []), fn($x) => $x > $na - 3600));
    $vent = 0;
    if ($mellomrom > 0 && $t !== [] && max($t) > $na - $mellomrom) {
        $vent = max($t) + $mellomrom - $na;
    }
    if (count($t) >= $perTime) {
        $vent = max($vent, min($t) + 3600 - $na);
    }
    if ($vent > 0) {
        throw new RFeil("Vent litt før du prøver igjen (om $vent s).", 429, 'vent', ['ventSekunder' => $vent]);
    }
    $t[] = $na;
    r_skriv($fil, ['t' => $t]);
}

/**
 * En e-post som ikke kom fram, skal ikke bruke av kvoten til adressen.
 * shortcut: hele telleren slettes, også for e-poster som kom fram den siste timen. Grensen per IP gjelder fortsatt.
 */
function r_glem_forsok(string $kid): void
{
    r_slett(rsti('grenser', r_hash('epost|' . $kid) . '.json'));
}

/**
 * Adressen en grense gjelder: IPv4 hele, IPv6 de første 64 bitene (én kunde får ofte et helt /64). En IPv4-adresse som
 * serveren viser som IPv6 (::ffff:a.b.c.d, dual-stack-socket eller proxy), regnes som IPv4, ellers ville alle
 * IPv4-besøkende havnet i samme /64.
 */
function r_ip(): string
{
    $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? 'ukjent');
    $b = @inet_pton($ip);
    if ($b === false) {
        return $ip;
    }
    if (strlen($b) === 16 && str_starts_with($b, str_repeat("\0", 10) . "\xff\xff")) {
        return substr($b, 12);
    }
    return strlen($b) === 16 ? substr($b, 0, 8) : $b;
}

/* ---------- forespørsel ---------- */

function r_kropp(): array
{
    $type = strtolower(trim(explode(';', (string) ($_SERVER['CONTENT_TYPE'] ?? $_SERVER['HTTP_CONTENT_TYPE'] ?? ''))[0]));
    $lengde = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
    if ($lengde > R_MAKS_KROPP) {
        throw new RFeil('Forespørselen er for stor.', 413, 'for-stort');
    }
    $t = (string) file_get_contents('php://input', false, null, 0, R_MAKS_KROPP + 1);
    if (strlen($t) > R_MAKS_KROPP) {
        throw new RFeil('Forespørselen er for stor.', 413, 'for-stort');
    }
    if ($t === '') {
        return [];
    }
    if ($type !== 'application/json') {
        throw new RFeil('Kroppen må være JSON (Content-Type: application/json).', 415, 'type');
    }
    try {
        $v = json_decode($t, true, 32, JSON_THROW_ON_ERROR);
    } catch (JsonException) {
        throw new RFeil('Ugyldig JSON.', 400, 'json');
    }
    if (!is_array($v) || ($v !== [] && array_is_list($v))) {
        throw new RFeil('Kroppen må være et JSON-objekt.', 400, 'json');
    }
    return $v;
}

function r_hode(string $navn): string
{
    $v = $_SERVER['HTTP_' . strtoupper(str_replace('-', '_', $navn))] ?? '';
    return is_string($v) ? trim($v) : '';
}

/** Tekstfelt: trimmes, ingen kontrolltegn (linjeskift bare i lange felt), maks lengde. */
function r_tekst(mixed $v, string $felt, int $maks, bool $paakrevd = false, bool $linjer = false): string
{
    if ($v === null) {
        $v = '';
    }
    if (!is_string($v)) {
        throw new RFeil("«{$felt}» må være tekst.", 400, 'felt', ['felt' => $felt]);
    }
    if (!mb_check_encoding($v, 'UTF-8')) {
        throw new RFeil("«{$felt}» har ugyldige tegn.", 400, 'felt', ['felt' => $felt]);
    }
    if (class_exists('Normalizer')) {
        $v = Normalizer::normalize($v, Normalizer::FORM_C) ?: $v;
    }
    $v = str_replace(["\r\n", "\r"], "\n", $v);
    if (preg_match($linjer ? '/[\x00-\x09\x0B-\x1F\x7F\x{202A}-\x{202E}\x{2066}-\x{2069}]/u' : '/[\x00-\x1F\x7F\x{202A}-\x{202E}\x{2066}-\x{2069}]/u', $v)) {
        throw new RFeil("«{$felt}» har ugyldige tegn.", 400, 'felt', ['felt' => $felt]);
    }
    $v = $linjer ? trim(preg_replace("/\n{3,}/", "\n\n", $v)) : trim(preg_replace('/\s+/u', ' ', $v));
    if ($paakrevd && $v === '') {
        throw new RFeil("«{$felt}» må fylles ut.", 400, 'felt', ['felt' => $felt]);
    }
    if (mb_strlen($v) > $maks) {
        throw new RFeil("«{$felt}» kan ha høyst $maks tegn.", 400, 'felt', ['felt' => $felt]);
    }
    return $v;
}

function r_liste(mixed $v, string $felt, int $maks): array
{
    if ($v === null) {
        return [];
    }
    if (!is_array($v) || !array_is_list($v)) {
        throw new RFeil("«{$felt}» må være en liste.", 400, 'felt', ['felt' => $felt]);
    }
    if (count($v) > $maks) {
        throw new RFeil("«{$felt}» kan ha høyst $maks elementer.", 400, 'felt', ['felt' => $felt]);
    }
    return $v;
}

/* ---------- kontoer og nøkler ---------- */

function r_konto(string $kid): ?array
{
    $k = preg_match('/^[0-9a-f]{64}\z/', $kid) ? r_les_fil(rsti('kontoer', "$kid.json")) : null;
    return $k === null || ($k['id'] ?? null) === $kid ? $k : r_skadet(rsti('kontoer', "$kid.json"), 'feil id i fila');
}

function r_sett_kallenavn(array &$k, array $b): void
{
    $navn = r_tekst($b['kallenavn'] ?? '', 'kallenavn', 40);
    unset($k['kallenavn']);
    if ($navn !== '') {
        $k['kallenavn'] = $navn;
    }
}

function r_lagre_konto(array $k): void
{
    unset($k['_nokkel']);
    r_skriv(rsti('kontoer', $k['id'] . '.json'), $k);
}

/**
 * Sletter kontoen (e-postadressen) når den ikke er i bruk: ingen arbeidsområder, invitasjoner eller varsler, og heller ikke
 * favoritter, Min side eller koblinger. inaktiv: de tre siste holder ikke på en konto ingen har logget inn på i 12 måneder.
 */
function r_konto_rydd(string $kid, bool $inaktiv = false): bool
{
    $k = r_konto($kid);
    if ($k === null) {
        return true;
    }
    if (($k['arbeidsomrader'] ?? []) !== [] || ($k['invitasjoner'] ?? []) !== [] || v_far_epost($k) || v_nettlesere($k) !== []) {
        return false;
    }
    if (!$inaktiv && (($k['folger']['favoritter'] ?? []) !== [] || ($k['folger']['varsler'] ?? []) !== [] || isset($k['minSide']) || ($k['koblinger'] ?? []) !== [])) {
        return false; // minSide: en bruker av Min side skal ikke miste kontoen fordi en invitasjon trekkes tilbake
    }
    r_slett_koblinger($k);
    foreach ($k['nokler'] ?? [] as $h) {
        r_slett(rsti('nokler', "$h.json"));
    }
    r_slett(rsti('varsler', "$kid.json"));
    r_slett(rsti('kontoer', "$kid.json"));
    return true;
}

/** Kalles ved hver innlogging, før kontoen lagres. */
function r_ny_nokkel(array &$konto): string
{
    // En invitert har en konto før første innlogging, men bare med invitasjonen i.
    if (!array_filter(array_intersect_key(r_konto($konto['id']) ?? [], ['passord' => 1, 'koblinger' => 1, 'nokler' => 1, 'minSide' => 1, 'arbeidsomrader' => 1]))) {
        v_ny_bruker($konto['id']);
    }
    $n = r_token();
    $h = r_hash($n);
    r_skriv(rsti('nokler', "$h.json"), ['konto' => $konto['id'], 'opprettet' => time(), 'sistBrukt' => time()]);
    $konto['nokler'][] = $h;
    while (count($konto['nokler']) > R_MAKS_NOKLER) {
        r_slett(rsti('nokler', array_shift($konto['nokler']) . '.json'));
    }
    return $n;
}

/** Kontoen for nøkkelen i X-Nokkel, eller null/401. */
function r_innlogget(bool $paakrevd = true): ?array
{
    $n = r_hode('X-Nokkel');
    $feil = fn() => $paakrevd ? throw new RFeil('Du er ikke logget inn, eller innloggingen er utløpt. Logg inn med e-post.', 401, 'ikke-innlogget') : null;
    if ($n === '') {
        return $feil();
    }
    if (!preg_match('/^[A-Za-z0-9_-]{43}\z/', $n)) {
        return $feil();
    }
    $h = r_hash($n);
    $nk = r_les(rsti('nokler', "$h.json"));
    if ($nk === null || (int) ($nk['sistBrukt'] ?? 0) < time() - R_NOKKEL_LEVETID) {
        return $feil();
    }
    $k = r_konto((string) $nk['konto']);
    if ($k === null || !in_array($h, $k['nokler'] ?? [], true)) {
        return $feil();
    }
    if ((int) $nk['sistBrukt'] < time() - 86400) {
        $nk['sistBrukt'] = time();
        r_skriv(rsti('nokler', "$h.json"), $nk);
    }
    $k['_nokkel'] = $h;
    return $k;
}

/* ---------- arbeidsområder ---------- */

function r_lagre_ws(array &$ws): void
{
    // Endringsloggen leses før noe lagres: kan den ikke leses (avvist som skadet), lagres heller ikke endringen.
    r_les_logg((string) $ws['id']);
    $ws['endret'] = time();
    r_skriv_ws($ws);
}

function r_ny_ws(array &$konto, string $navn): array
{
    if (count($konto['arbeidsomrader'] ?? []) >= R_MAKS_ARBEIDSOMRADER) {
        throw new RFeil('Du kan ha høyst ' . R_MAKS_ARBEIDSOMRADER . ' arbeidsområder.', 409, 'grense');
    }
    do {
        $aid = bin2hex(random_bytes(10));
    } while (is_file(rsti('arbeidsomrader', "$aid.json")));
    $na = time();
    $ws = [
        'format' => 1, 'id' => $aid, 'navn' => $navn, 'opprettet' => $na, 'endret' => $na, 'sistApnet' => $na, 'varslet' => null,
        'deling' => ['salt' => r_token(16), 'fornyet' => $na, 'gamle' => []],
        'medlemmer' => [[
            'id' => 'm' . bin2hex(random_bytes(6)), 'konto' => $konto['id'], 'rolle' => 'eier', 'maskert' => r_masker($konto['epost']),
            'lagtTil' => $na, 'godtatt' => $na, 'invitasjonUtloper' => null, 'invitasjonLenke' => null,
        ]],
        'roller' => [], 'pakker' => [],
    ];
    r_lagre_ws($ws);
    $konto['arbeidsomrader'][] = $aid;
    r_logg($ws, r_person(['maskert' => r_masker($konto['epost']), 'konto' => $konto['id']]), 'arbeidsomrade.opprettet', $navn, 'Registrert til eierens e-postadresse.');
    return $ws;
}

function r_slett_ws(array $ws, ?array $av): void
{
    foreach ($ws['medlemmer'] as $m) {
        if ($m['godtatt'] !== null && $m['id'] !== ($av['id'] ?? null)) {
            v_arbeid($m['konto'], 'slettet', $ws, $av === null ? null : r_person($av));
        }
        if ($m['invitasjonLenke'] ?? null) {
            r_slett(rsti('lenker', $m['invitasjonLenke'] . '.json'));
        }
        $k = r_konto($m['konto']);
        if ($k !== null) {
            $k['arbeidsomrader'] = array_values(array_diff($k['arbeidsomrader'] ?? [], [$ws['id']]));
            $k['invitasjoner'] = array_values(array_diff($k['invitasjoner'] ?? [], [$ws['id']]));
            r_lagre_konto($k);
            r_konto_rydd($k['id']);
        }
    }
    r_slett(rsti('logg', $ws['id'] . '.json'));
    r_slett(rsti('arbeidsomrader', $ws['id'] . '.json'));
}

function r_delingslenke(array $ws): string
{
    $mac = hash_hmac('sha256', 'deling|' . $ws['id'] . '|' . $ws['deling']['salt'], r_hemmelighet(), true);
    return $ws['id'] . '.' . rtrim(strtr(base64_encode(substr($mac, 0, 24)), '+/', '-_'), '=');
}

/** Arbeidsområdet for en delingslenke (X-Delingslenke). 404 ugyldig, 410 fornyet. */
function r_ws_fra_deling(string $token): array
{
    if (!preg_match('/^([0-9a-f]{20})\.[A-Za-z0-9_-]{32}\z/', $token, $m)) {
        throw new RFeil('Lenken er ufullstendig eller ugyldig.', 404, 'ugyldig');
    }
    $ws = r_ws($m[1]);
    if ($ws === null) {
        throw new RFeil('Lenken er ufullstendig eller ugyldig.', 404, 'ugyldig');
    }
    if (hash_equals(r_delingslenke($ws), $token)) {
        return $ws;
    }
    if (in_array(r_hash($token), $ws['deling']['gamle'] ?? [], true)) {
        throw new RFeil('En redaktør har fornyet delingslenken til dette arbeidsområdet, så den gamle lenken er stengt. Be den som delte lenken med deg om den nye.', 410, 'fornyet');
    }
    throw new RFeil('Lenken er ufullstendig eller ugyldig.', 404, 'ugyldig');
}

function r_medlem(array $ws, string $kid): ?array
{
    foreach ($ws['medlemmer'] as $m) {
        if ($m['konto'] === $kid && $m['godtatt'] !== null) {
            return $m;
        }
    }
    return null;
}

/** Arbeidsområdet for innlogget redaktør (eller eier). Samme 404 om det ikke finnes eller man ikke er redaktør. */
function r_ws_redaktor(string $aid, array $konto, bool $eier = false): array
{
    $ws = r_ws($aid);
    $m = $ws === null ? null : r_medlem($ws, $konto['id']);
    if ($m === null) {
        throw new RFeil('Fant ikke arbeidsområdet, eller du er ikke redaktør for det.', 404, 'ikke-funnet');
    }
    if ($eier && $m['rolle'] !== 'eier') {
        throw new RFeil('Bare eieren kan gjøre dette.', 403, 'ikke-eier');
    }
    $ws['_meg'] = $m;
    return $ws;
}

function r_uten_intern(array $ws): array
{
    unset($ws['_meg']);
    return $ws;
}

function r_status(array $m): string
{
    if ($m['godtatt'] !== null) {
        return 'aktiv';
    }
    return (int) $m['invitasjonUtloper'] < time() ? 'utlopt' : 'invitert';
}

/* ---------- endringslogg ---------- */

const R_LOGGTYPER = [
    'arbeidsomrade.opprettet' => ['Opprettet arbeidsområdet', 'deling'],
    'arbeidsomrade.endret' => ['Endret navn på arbeidsområdet', 'deling'],
    'rolle.opprettet' => ['Opprettet tilgangsprofil', 'roller'],
    'rolle.endret' => ['Endret tilgangsprofil', 'roller'],
    'rolle.slettet' => ['Slettet tilgangsprofil', 'roller'],
    'pakke.opprettet' => ['Opprettet skreddersydd pakke', 'pakker'],
    'pakke.endret' => ['Endret skreddersydd pakke', 'pakker'],
    'pakke.slettet' => ['Slettet skreddersydd pakke', 'pakker'],
    'deling.fornyet' => ['Delingslenken fornyet', 'deling'],
    'redaktor.invitert' => ['Redaktør invitert', 'deling'],
    'redaktor.sendt' => ['Invitasjon sendt på nytt', 'deling'],
    'redaktor.godtatt' => ['Godtok invitasjon', 'deling'],
    'redaktor.avslatt' => ['Avslo invitasjon', 'deling'],
    'redaktor.trukket' => ['Invitasjon trukket tilbake', 'deling'],
    'redaktor.fjernet' => ['Redaktør fjernet', 'deling'],
    'redaktor.forlot' => ['Fjernet seg selv som redaktør', 'deling'],
    'eier.overfort' => ['Eierskap overført', 'deling'],
];

function r_logg(array $ws, string $av, string $type, string $objekt, string $detaljer): void
{
    $l = r_les_logg($ws['id']);
    $grense = time() - R_LOGG_BEHOLD;
    $l = array_values(array_filter($l, fn($x) => (int) ($x['tid'] ?? 0) >= $grense));
    $l[] = ['tid' => time(), 'av' => $av, 'type' => $type, 'objekt' => $objekt, 'detaljer' => $detaljer];
    if (count($l) > R_LOGG_MAKS) {
        $l = array_slice($l, -R_LOGG_MAKS);
    }
    r_skriv_logg($ws['id'], $l);
    v_logg($ws, $av, $type, $objekt, $detaljer);
}

/** Endringsloggen. Eldre oppføringer kan ha et ekstra felt med en lengre tekst; bare «detaljer» vises. */
function r_loggvisning(array $ws): array
{
    $grense = time() - R_LOGG_BEHOLD;
    $ut = [];
    foreach (array_reverse(r_les_logg($ws['id'])) as $x) {
        if ((int) $x['tid'] < $grense) {
            continue;
        }
        [$navn, $kat] = R_LOGGTYPER[$x['type']] ?? [$x['type'], 'annet'];
        $ut[] = ['tid' => r_iso((int) $x['tid']), 'av' => r_person_vis($x['av']), 'type' => $x['type'], 'handling' => $navn, 'kategori' => $kat,
            'objekt' => r_person_vis($x['objekt']), 'detaljer' => $x['detaljer']];
    }
    return $ut;
}

function r_sitat(array $navn): string
{
    $s = array_map(fn($n) => "«{$n}»", $navn);
    if (count($s) <= 1) {
        return implode('', $s);
    }
    return implode(', ', array_slice($s, 0, -1)) . ' og ' . end($s);
}

/* ---------- oppslag i Altinn-dataene ---------- */

/** Id-ene for utfasede roller og tjenester som er tatt ut av dataene (data/fjernede.json), som oppslag. */
function r_fjernede(): array
{
    static $f = null;
    if ($f === null) {
        $v = json_decode((string) @file_get_contents(datamappe() . '/fjernede.json'), true);
        $f = ['roller' => array_fill_keys(array_map('strval', $v['roller'] ?? []), true),
            'tjenester' => array_fill_keys(array_map('strval', $v['tjenester'] ?? []), true)];
    }
    return $f;
}

function r_utgatt_rolle(string $rid): bool
{
    return isset(r_fjernede()['roller'][strtolower($rid)]);
}

function r_utgatt_tjeneste(string $tid): bool
{
    return isset(r_fjernede()['tjenester'][$tid]);
}

/** En tilgang i en skreddersydd pakke som gjelder en utfaset tjeneste, eller kommer fra en utfaset rolle. */
function r_utgatt_tilgang(array $t): bool
{
    [$kt, $kid] = explode(':', (string) ($t['kilde'] ?? ''), 2) + [1 => ''];
    return r_utgatt_tjeneste((string) ($t['tjeneste'] ?? '')) || ($kt === 'rolle' && r_utgatt_rolle($kid));
}

/**
 * Et lagret rollevalg som ikke er noe man kan ha: en teknisk kobling eller en kode i tjenestenes regler (feltet teknisk i
 * roller.json, se marker_roller() i verktoy/bygg-data-lib.php). Fjernes stille, som de utfasede.
 */
function r_teknisk_rolle(string $rid): bool
{
    return !empty(data()['roller'][strtolower($rid)]['teknisk']);
}

/** Avsenderen i endringsloggen for endringer tilganger.no gjør selv (ikke en redaktør). */
const R_SYSTEM_AV = 'tilganger.no';

/**
 * Lagrede rollevalg som egentlig er tilgangspakker, flyttes til tilgangspakkene: den interne Hovedadministrator-rollen
 * (til tilgangspakken Hovedadministrator) og vergemålsområdene (til vergemålspakken med samme navn), se rolle_omdiriger()
 * i index.php. Gir [arbeidsområdet, [[rollenavn, linje i endringsloggen], …]]. Samlet tilgang blir da den pakken gir
 * (tilgangspakken Hovedadministrator gir omtrent 8 tjenester), ikke alle pakkene den som har den, kan gi videre.
 */
function r_flytt_til_pakker(array $ws): array
{
    $D = data();
    $logg = [];
    foreach ($ws['roller'] ?? [] as $i => $r) {
        $flyttet = [];
        $behold = [];
        foreach ($r['altinnRoller'] ?? [] as $rid) {
            $x = $D['roller'][strtolower((string) $rid)] ?? null;
            $mal = $x === null ? null : rolle_omdiriger($D, $x);
            if ($mal === null) {
                $behold[] = $rid;
                continue;
            }
            if (!in_array($mal['id'], $r['pakker'] ?? [], true)) {
                $r['pakker'][] = $mal['id'];
            }
            $flyttet[] = $D['pakker'][$mal['id']]['navn'];
        }
        if ($flyttet !== []) {
            $r['altinnRoller'] = $behold;
            $ws['roller'][$i] = $r;
            $logg[] = [(string) ($r['navn'] ?? ''), r_sitat($flyttet) . (count($flyttet) > 1 ? ' er tilgangspakker' : ' er en tilgangspakke')
                . ' i Altinn 3 og er flyttet fra roller til tilgangspakker. Samlet tilgang er regnet ut på nytt.'];
        }
    }
    return [$ws, $logg];
}

/**
 * Lagrer flyttingen i r_flytt_til_pakker() med én linje per rolle i endringsloggen, første gang en redaktør åpner eller
 * endrer arbeidsområdet. Visningene flytter uansett i minnet (r_fjern_utgatte), så også en delingslenke viser riktig.
 */
function r_flytt_og_lagre(array $ws): array
{
    if (r_flytt_til_pakker(r_uten_intern($ws))[1] === []) {
        return $ws;
    }
    r_laas();
    $fersk = r_ws((string) $ws['id']);
    if ($fersk === null) {
        return $ws;
    }
    [$ny, $logg] = r_flytt_til_pakker($fersk);
    if ($logg !== []) {
        r_lagre_ws($ny);
        foreach ($logg as [$navn, $linje]) {
            r_logg($ny, R_SYSTEM_AV, 'rolle.endret', $navn, $linje);
        }
    }
    return isset($ws['_meg']) ? $ny + ['_meg' => $ws['_meg']] : $ny;
}

/** Rollen uten utfasede roller og enkelttilganger, og uten tekniske koblinger og koder ingen kan ha. */
function r_rolle_uten_utgatte(array $r): array
{
    $r['altinnRoller'] = array_values(array_filter($r['altinnRoller'] ?? [], fn($id) => !r_utgatt_rolle((string) $id) && !r_teknisk_rolle((string) $id)));
    $r['enkelttilganger'] = array_values(array_filter($r['enkelttilganger'] ?? [], fn($e) => !r_utgatt_tjeneste((string) $e['tjeneste'])));
    return $r;
}

/**
 * Arbeidsområdet uten utfasede valg i rollene og de skreddersydde pakkene («fjern stille»). En skreddersydd pakke
 * der alle tilgangene var utfasede, blir tom og fjernes også stille, både fra pakkene og fra rollene som brukte den.
 */
function r_fjern_utgatte(array $ws): array
{
    $ws = r_flytt_til_pakker($ws)[0]; // Hovedadministrator og vergemålsområder er tilgangspakker
    $tomme = [];
    $pakker = [];
    foreach ($ws['pakker'] ?? [] as $s) {
        $for = $s['tilganger'] ?? [];
        $s['tilganger'] = array_values(array_filter($for, fn($t) => !r_utgatt_tilgang($t)));
        if ($for !== [] && $s['tilganger'] === []) {
            $tomme[] = $s['id'] ?? null;
            continue;
        }
        $pakker[] = $s;
    }
    $ws['pakker'] = $pakker;
    $ws['roller'] = array_map(function ($r) use ($tomme) {
        $r = r_rolle_uten_utgatte($r);
        if ($tomme && isset($r['skreddersydde'])) {
            $r['skreddersydde'] = array_values(array_diff($r['skreddersydde'], $tomme));
        }
        return $r;
    }, $ws['roller'] ?? []);
    return $ws;
}

function r_handlingssort(array $h): array
{
    $h = array_values(array_unique($h));
    usort($h, function ($a, $b) {
        $ia = array_search($a, R_HANDLINGSREKKEFOLGE, true);
        $ib = array_search($b, R_HANDLINGSREKKEFOLGE, true);
        return [$ia === false ? 99 : $ia, $a] <=> [$ib === false ? 99 : $ib, $b];
    });
    return $h;
}

/** Handlingene en tjeneste kan ha som enkelttilgang: alle handlinger Altinn-pakkene og -rollene gir for den. */
function r_enkelt_handlinger(array $D, string $tid): array
{
    $h = [];
    foreach ($D['tilganger'][$tid] ?? [] as $l) {
        $h = array_merge($h, $l);
    }
    return r_handlingssort($h);
}

/** Handlingene en kilde gir for tjenesten i dagens data, eller null om kilden ikke gir den. */
function r_kilde_gir(array $D, string $tid, string $kilde): ?array
{
    if ($kilde === R_KILDE_ENKELT) {
        return !empty($D['tjenester'][$tid]['enkeltvis']) ? r_enkelt_handlinger($D, $tid) : null;
    }
    return $D['tilganger'][$tid][$kilde] ?? null;
}

/** Hva en lagret tilgang gir i dag: snittet med det kilden gir (tom liste når tjenesten mangler regler), null = ingenting. */
function r_gir_na(array $D, string $tid, string $kilde, array $h): ?array
{
    $gir = r_kilde_gir($D, $tid, $kilde);
    if ($gir === null) {
        return null;
    }
    if ($gir === [] || $h === []) {
        return $gir === [] && $h === [] ? [] : null;
    }
    $x = array_values(array_intersect($h, $gir));
    return $x === [] ? null : $x;
}

/** Validerer én enkelttilgang (tjeneste + handlinger). Lagrede valg beholdes selv om tjenesten er endret siden. */
function r_sjekk_enkelt(array $D, string $tid, array $h, ?array $gammel, string $felt): array
{
    $h = array_values(array_unique($h));
    $nye = $gammel === null ? $h : array_values(array_diff($h, $gammel));
    $t = $D['tjenester'][$tid] ?? null;
    if ($t === null) {
        if ($gammel === null || $nye !== []) {
            throw new RFeil("Fant ikke tjenesten «{$tid}».", 400, 'felt', ['felt' => $felt]);
        }
        return r_handlingssort($h);
    }
    if ($gammel === null && empty($t['enkeltvis'])) {
        throw new RFeil("Tjenesten «{$t['tittel']}» kan ikke delegeres enkeltvis.", 400, 'felt', ['felt' => $felt]);
    }
    $tillatt = r_enkelt_handlinger($D, $tid);
    if ($tillatt === []) {
        if ($nye !== []) {
            throw new RFeil("Tjenesten «{$t['tittel']}» har ingen kjente handlinger og lagres uten handlinger.", 400, 'felt', ['felt' => $felt]);
        }
    } else {
        if ($h === []) {
            throw new RFeil('Velg minst én handling for hver tjeneste.', 400, 'felt', ['felt' => $felt]);
        }
        if (array_diff($nye, $tillatt) !== []) {
            throw new RFeil("En enkelttilgang kan ikke gi mer enn Altinn gir for tjenesten: «{$tid}» har ikke "
                . implode(', ', array_diff($nye, $tillatt)) . '.', 400, 'felt', ['felt' => $felt]);
        }
    }
    return r_handlingssort($h);
}

/** Enkelttilgangene i en rolle: [{tjeneste, handlinger}], én per tjeneste. */
function r_valider_enkelttilganger(array $D, mixed $v, array $gamle): array
{
    $gm = [];
    foreach ($gamle as $g) {
        $gm[$g['tjeneste']] = $g['handlinger'];
    }
    $ut = [];
    foreach (r_liste($v, 'enkelttilganger', R_MAKS_ENKELT_I_ROLLE) as $x) {
        if (!is_array($x) || !is_string($x['tjeneste'] ?? null) || !is_array($x['handlinger'] ?? null) || !preg_match(ID_RE, $x['tjeneste'])) {
            throw new RFeil('Hver enkelttilgang må ha tjeneste og handlinger.', 400, 'felt', ['felt' => 'enkelttilganger']);
        }
        $h = r_liste($x['handlinger'], 'handlinger', 50);
        if (array_filter($h, fn($a) => !is_string($a)) !== []) {
            throw new RFeil('Ugyldig handling i «enkelttilganger».', 400, 'felt', ['felt' => 'enkelttilganger']);
        }
        $tid = $x['tjeneste'];
        if (r_utgatt_tjeneste($tid)) {
            continue; // utfaset tjeneste: fjernes stille
        }
        $h = array_merge($ut[$tid]['handlinger'] ?? [], $h);
        $ut[$tid] = ['tjeneste' => $tid, 'handlinger' => r_sjekk_enkelt($D, $tid, $h, $gm[$tid] ?? null, 'enkelttilganger')];
    }
    return array_values($ut);
}

/**
 * Validerer en id-liste mot dataene. Id-er som allerede var lagret, beholdes selv om de nå er borte.
 * Utfasede roller og tekniske koblinger fjernes stille. Nye roller (altinnRoller) avvises: bare lagrede valg beholdes.
 */
function r_valider_ider(array $D, mixed $v, string $felt, int $maks, string $type, array $gamle): array
{
    $ut = [];
    foreach (r_liste($v, $felt, $maks) as $id) {
        if (!is_string($id) || !preg_match(ID_RE, $id)) {
            throw new RFeil("Ugyldig id i «{$felt}».", 400, 'felt', ['felt' => $felt]);
        }
        $id = strtolower($id);
        if ($type === 'rolle' && (r_utgatt_rolle($id) || r_teknisk_rolle($id))) {
            continue;
        }
        if (!in_array($id, $gamle, true)) {
            if ($type === 'pakke' && !isset($D['pakker'][$id])) {
                throw new RFeil("Fant ikke tilgangspakken «{$id}».", 400, 'felt', ['felt' => $felt]);
            }
            if ($type === 'rolle') {
                // Roller kan ikke legges til: tilgang deles ut som tilgangspakker og enkelttilganger. Lagrede valg beholdes.
                throw new RFeil("Roller kan ikke legges til. I Altinn 3 deles tilgang ut som tilgangspakker og enkelttilganger. Velg en tilgangspakke i stedet for «{$id}».", 400, 'felt', ['felt' => $felt]);
            }
        }
        $ut[$id] = true;
    }
    return array_keys($ut);
}

/** Tilgangene i en skreddersydd pakke: hver handling må gis av kilden (tilgangspakke) i tilganger.json. En rolle kan ikke være kilde. */
function r_valider_tilganger(array $D, mixed $v, array $gamle): array
{
    $gamleNokler = [];
    foreach ($gamle as $g) {
        $gamleNokler[$g['tjeneste'] . '|' . $g['kilde']] = $g['handlinger'];
    }
    $ut = [];
    foreach (r_liste($v, 'tilganger', R_MAKS_TILGANGER_I_PAKKE) as $i => $x) {
        if (!is_array($x) || !is_string($x['tjeneste'] ?? null) || !is_string($x['kilde'] ?? null) || !is_array($x['handlinger'] ?? null)) {
            throw new RFeil('Hver tilgang må ha tjeneste, kilde og handlinger.', 400, 'felt', ['felt' => 'tilganger']);
        }
        $tid = $x['tjeneste'];
        $kilde = strtolower($x['kilde']);
        if (!preg_match(ID_RE, $tid) || ($kilde !== R_KILDE_ENKELT && !preg_match('/^(pakke|rolle):([A-Za-z0-9][A-Za-z0-9_.:-]{0,200})\z/', $kilde, $km))) {
            throw new RFeil('Ugyldig tjeneste eller kilde i «tilganger».', 400, 'felt', ['felt' => 'tilganger']);
        }
        if (r_utgatt_tilgang(['tjeneste' => $tid, 'kilde' => $kilde])) {
            continue; // utfaset tjeneste eller rolle: fjernes stille
        }
        if ($kilde === R_KILDE_ENKELT) {
            $h = r_liste($x['handlinger'], 'handlinger', 50);
            if (array_filter($h, fn($a) => !is_string($a)) !== []) {
                throw new RFeil('Ugyldig handling i «tilganger».', 400, 'felt', ['felt' => 'tilganger']);
            }
            $nokkel = "$tid|$kilde";
            $h = array_merge($ut[$nokkel]['handlinger'] ?? [], $h);
            $ut[$nokkel] = ['tjeneste' => $tid, 'handlinger' => r_sjekk_enkelt($D, $tid, $h, $gamleNokler[$nokkel] ?? null, 'tilganger'), 'kilde' => $kilde];
            continue;
        }
        $h = r_liste($x['handlinger'], 'handlinger', 50);
        if ($h === [] || array_filter($h, fn($a) => !is_string($a)) !== []) {
            throw new RFeil('Velg minst én handling for hver tjeneste.', 400, 'felt', ['felt' => 'tilganger']);
        }
        $h = array_values(array_unique($h));
        $nokkel = "$tid|$kilde";
        if ($km[1] === 'rolle') {
            // En rolle kan ikke være kilde i en skreddersydd pakke. Bare tilganger som alt står i den lagrede
            // pakken beholdes (uten nye handlinger), så eldre pakker kan lagres uten å miste noe.
            $lagretH = $gamleNokler[$nokkel] ?? null;
            if ($lagretH === null) {
                throw new RFeil("En rolle kan ikke være kilde i en skreddersydd pakke. I Altinn 3 delegeres tilganger som tilgangspakker eller enkelttilganger. Velg en tilgangspakke eller enkelttilgang for «{$tid}».", 400, 'felt', ['felt' => 'tilganger']);
            }
            if (array_diff($h, $lagretH) !== []) {
                throw new RFeil("En rolle kan ikke være kilde i en skreddersydd pakke: «{$tid}» kan ikke få nye handlinger fra {$kilde}.", 400, 'felt', ['felt' => 'tilganger']);
            }
        }
        $tillatt = $D['tilganger'][$tid][$kilde] ?? null;
        $gammel = $gamleNokler[$nokkel] ?? null;
        if ($tillatt === null) {
            if ($gammel === null || array_diff($h, $gammel) !== []) {
                throw new RFeil("Kilden gir ikke tjenesten «{$tid}».", 400, 'felt', ['felt' => 'tilganger']);
            }
        } else {
            $nye = $gammel === null ? $h : array_diff($h, $gammel);
            if (array_diff($nye, $tillatt) !== []) {
                throw new RFeil("En skreddersydd pakke kan ikke gi mer enn Altinn-kilden: «{$tid}» får ikke "
                    . implode(', ', array_diff($nye, $tillatt)) . ' fra ' . $kilde . '.', 400, 'felt', ['felt' => 'tilganger']);
            }
            if ($km[1] === 'pakke' && !isset($D['pakker'][$km[2]]) || $km[1] === 'rolle' && !isset($D['roller'][$km[2]])) {
                throw new RFeil("Ukjent kilde «{$kilde}».", 400, 'felt', ['felt' => 'tilganger']);
            }
        }
        if (isset($ut[$nokkel])) {
            $ut[$nokkel]['handlinger'] = r_handlingssort(array_merge($ut[$nokkel]['handlinger'], $h));
        } else {
            $ut[$nokkel] = ['tjeneste' => $tid, 'handlinger' => r_handlingssort($h), 'kilde' => $kilde];
        }
    }
    return array_values($ut);
}

/* ---------- samlet tilgang ---------- */

function r_samlet(array $D, array $ws, array $rolle): array
{
    $u = [];
    $kilder = [];
    $legg = function (string $tid, array $h, array $kilde) use (&$u, $D) {
        if (!isset($D['tjenester'][$tid])) {
            return;
        }
        $nokkel = $kilde['type'] . ':' . $kilde['id'];
        $u[$tid]['h'] = array_merge($u[$tid]['h'] ?? [], $h);
        $u[$tid]['k'][$nokkel] = ['type' => $kilde['type'], 'id' => $kilde['id'], 'navn' => $kilde['navn'],
            'handlinger' => array_merge($u[$tid]['k'][$nokkel]['handlinger'] ?? [], $h)];
    };
    foreach ($rolle['pakker'] as $pid) {
        $p = $D['pakker'][$pid] ?? null;
        if ($p === null) {
            continue;
        }
        $k = ['type' => 'pakke', 'id' => $pid, 'navn' => $p['navn']];
        $kilder[] = $k;
        foreach (pakke_tilganger($D, $p) as $tid => $h) {
            $legg((string) $tid, $h, $k);
        }
    }
    foreach ($rolle['altinnRoller'] as $rid) {
        $r = $D['roller'][$rid] ?? null;
        if ($r === null || !empty($r['teknisk'])) {
            continue; // en teknisk kobling (som den interne Hovedadministrator-rollen) utvides aldri til tilganger
        }
        $k = ['type' => 'rolle', 'id' => $rid, 'navn' => $r['navn']];
        $kilder[] = $k;
        foreach ($D['perRolle'][$rid] ?? [] as $tid => $h) {
            $legg((string) $tid, $h, $k);
        }
        foreach ($r['pakker'] ?? [] as $pid) {
            if (isset($D['pakker'][$pid])) {
                foreach (pakke_tilganger($D, $D['pakker'][$pid]) as $tid => $h) {
                    $legg((string) $tid, $h, $k);
                }
            }
        }
    }
    $skr = array_column($ws['pakker'], null, 'id');
    foreach ($rolle['skreddersydde'] as $sid) {
        $s = $skr[$sid] ?? null;
        if ($s === null) {
            continue;
        }
        $k = ['type' => 'skreddersydd', 'id' => $sid, 'navn' => $s['navn']];
        $kilder[] = $k;
        foreach ($s['tilganger'] as $t) {
            if (!isset($D['tjenester'][$t['tjeneste']])) {
                continue;
            }
            // Kan aldri gi mer enn kilden gir i dagens data.
            $h = r_gir_na($D, $t['tjeneste'], $t['kilde'], $t['handlinger']);
            if ($h !== null) {
                $legg($t['tjeneste'], $h, $k);
            }
        }
    }
    // Kilden «Enkelttilgang» tas med når rollen har enkelttilganger.
    if (($rolle['enkelttilganger'] ?? []) !== []) {
        $k = ['type' => R_KILDE_ENKELT, 'id' => R_KILDE_ENKELT, 'navn' => 'Enkelttilgang'];
        $kilder[] = $k;
        foreach ($rolle['enkelttilganger'] as $e) {
            $h = r_gir_na($D, $e['tjeneste'], R_KILDE_ENKELT, $e['handlinger']);
            if ($h !== null) {
                $legg($e['tjeneste'], $h, $k);
            }
        }
    }
    $liste = [];
    $antTilganger = 0;
    $eiere = [];
    $overlapp = 0;
    foreach ($u as $tid => $x) {
        $tj = $D['tjenester'][$tid];
        $h = r_handlingssort($x['h']);
        $ks = array_values(array_map(fn($k) => ['handlinger' => r_handlingssort($k['handlinger'])] + $k, $x['k']));
        $liste[] = ['tjeneste' => ['id' => (string) $tid, 'tittel' => $tj['tittel'], 'eier' => $tj['eier'], 'eierId' => $tj['eierId'],
            'enkeltvis' => !empty($tj['enkeltvis'])],
            'handlinger' => $h, 'kilder' => $ks, 'overlapp' => count($ks) > 1];
        $antTilganger += count($h);
        $eiere[(string) ($tj['eierId'] ?? $tj['eier'] ?? '')] = true;
        $overlapp += count($ks) > 1 ? 1 : 0;
    }
    usort($liste, fn($a, $b) => sammenlign_norsk((string) $a['tjeneste']['eier'], (string) $b['tjeneste']['eier'])
        ?: sammenlign_norsk($a['tjeneste']['tittel'], $b['tjeneste']['tittel']));
    return [
        'tilganger' => $liste,
        'kilder' => $kilder,
        'antall' => ['tjenester' => count($liste), 'tilganger' => $antTilganger, 'tjenesteeiere' => count($eiere),
            'kilder' => count($kilder), 'overlapp' => $overlapp],
    ];
}

function r_pakke_antall(array $D, array $s): array
{
    $tj = [];
    $n = 0;
    $eiere = [];
    foreach ($s['tilganger'] as $t) {
        if (!isset($D['tjenester'][$t['tjeneste']])) {
            continue;
        }
        $h = r_gir_na($D, $t['tjeneste'], $t['kilde'], $t['handlinger']);
        if ($h === null) {
            continue;
        }
        $tj[$t['tjeneste']] = array_unique(array_merge($tj[$t['tjeneste']] ?? [], $h));
        $eiere[(string) ($D['tjenester'][$t['tjeneste']]['eierId'] ?? '')] = true;
    }
    foreach ($tj as $h) {
        $n += count($h);
    }
    return ['tjenester' => count($tj), 'tilganger' => $n, 'tjenesteeiere' => count($eiere)];
}

/* ---------- visninger ---------- */

function r_visning(array $D, array $ws, ?array $meg): array
{
    $ws = r_fjern_utgatte($ws); // utfasede valg i eldre lagrede roller og pakker fjernes stille
    $rediger = $meg !== null;
    $oppslag = ['pakker' => [], 'roller' => [], 'tjenester' => []];
    $finnesIkke = ['finnesIkke' => true];
    $tjOppslag = function (string $tid) use ($D, $finnesIkke): array {
        $tj = $D['tjenester'][$tid] ?? null;
        return $tj === null ? ['tittel' => $tid] + $finnesIkke
            : ['tittel' => $tj['tittel'], 'eier' => $tj['eier'], 'eierId' => $tj['eierId'], 'enkeltvis' => !empty($tj['enkeltvis']),
                'enkeltHandlinger' => r_enkelt_handlinger($D, $tid)];
    };
    $brukesI = [];
    foreach ($ws['roller'] as $r) {
        foreach ($r['skreddersydde'] as $sid) {
            $brukesI[$sid][] = $r['id'];
        }
        foreach ($r['pakker'] as $pid) {
            $p = $D['pakker'][$pid] ?? null;
            $oppslag['pakker'][$pid] = $p === null ? ['navn' => $pid] + $finnesIkke
                : ['navn' => $p['navn'], 'omrade' => $p['omrade'], 'omradeNavn' => $D['omrader'][$p['omrade']]['navn'] ?? '',
                    'tjenester' => count(pakke_tilganger($D, $p))];
        }
        foreach ($r['altinnRoller'] as $rid) {
            $x = $D['roller'][$rid] ?? null;
            $oppslag['roller'][$rid] = $x === null ? ['navn' => $rid] + $finnesIkke : ['navn' => $x['navn'], 'kilde' => $x['kilde']]
                + array_intersect_key(rolle_merking($x), ['gruppe' => 1, 'visningskilde' => 1]);
        }
        foreach ($r['enkelttilganger'] ?? [] as $e) {
            $oppslag['tjenester'][$e['tjeneste']] = $tjOppslag($e['tjeneste']);
        }
    }
    $pakker = [];
    foreach ($ws['pakker'] as $s) {
        foreach ($s['tilganger'] as $t) {
            $tid = $t['tjeneste'];
            [$kt, $kid] = explode(':', $t['kilde'], 2) + [1 => ''];
            $oppslag['tjenester'][$tid] = $tjOppslag($tid);
            if ($kt === R_KILDE_ENKELT) {
                continue;
            }
            if ($kt === 'pakke') {
                $p = $D['pakker'][$kid] ?? null;
                $oppslag['pakker'][$kid] ??= $p === null ? ['navn' => $kid] + $finnesIkke
                    : ['navn' => $p['navn'], 'omrade' => $p['omrade'], 'omradeNavn' => $D['omrader'][$p['omrade']]['navn'] ?? '',
                        'tjenester' => count(pakke_tilganger($D, $p))];
            } else {
                $x = $D['roller'][$kid] ?? null;
                $oppslag['roller'][$kid] ??= $x === null ? ['navn' => $kid] + $finnesIkke : ['navn' => $x['navn'], 'kilde' => $x['kilde']]
                    + array_intersect_key(rolle_merking($x), ['gruppe' => 1, 'visningskilde' => 1]);
            }
        }
        $p = ['id' => $s['id'], 'navn' => $s['navn'], 'beskrivelse' => $s['beskrivelse'], 'lagetFor' => $s['lagetFor'],
            'tilganger' => $s['tilganger'], 'brukesI' => $brukesI[$s['id']] ?? [], 'antall' => r_pakke_antall($D, $s),
            'opprettet' => r_iso($s['opprettet']), 'endret' => r_iso($s['endret'])];
        if ($rediger) {
            $p['endretAv'] = r_person_vis($s['endretAv'] ?? null);
        }
        $pakker[] = $p;
    }
    $roller = [];
    foreach ($ws['roller'] as $r) {
        $sam = r_samlet($D, $ws, $r);
        $x = ['id' => $r['id'], 'navn' => $r['navn'], 'behov' => $r['behov'], 'ansvarlig' => $r['ansvarlig'],
            'pakker' => $r['pakker'], 'altinnRoller' => $r['altinnRoller'], 'skreddersydde' => $r['skreddersydde'],
            'enkelttilganger' => $r['enkelttilganger'] ?? [], 'antall' => $sam['antall'], 'opprettet' => r_iso($r['opprettet']), 'endret' => r_iso($r['endret'])];
        if ($rediger) {
            $x['endretAv'] = r_person_vis($r['endretAv'] ?? null);
        }
        $roller[] = $x;
    }
    $ut = [
        'tilgang' => $rediger ? 'rediger' : 'les',
        'merknad' => R_MERKNAD,
        'arbeidsomrade' => ['id' => $ws['id'], 'navn' => $ws['navn'], 'opprettet' => r_iso($ws['opprettet']), 'endret' => r_iso($ws['endret'])],
        'roller' => $roller,
        'pakker' => $pakker,
        'oppslag' => $oppslag,
    ];
    if ($rediger) {
        $ut['meg'] = ['id' => $meg['id'], 'rolle' => $meg['rolle'], 'epost' => r_person_vis(r_person($meg))];
        $ut['delingslenke'] = r_delingslenke($ws);
        $ut['delingFornyet'] = r_iso($ws['deling']['fornyet']);
        $ut['medlemmer'] = array_map(fn($m) => r_medlemsvisning($m, $meg), $ws['medlemmer']);
    }
    return $ut;
}

function r_medlemsvisning(array $m, ?array $meg): array
{
    return ['id' => $m['id'], 'epost' => r_person_vis(r_person($m)), 'rolle' => $m['rolle'], 'status' => r_status($m),
        'lagtTil' => r_iso($m['lagtTil']), 'godtatt' => r_iso($m['godtatt']), 'invitasjonUtloper' => r_iso($m['invitasjonUtloper']),
        'deg' => $meg !== null && $m['id'] === $meg['id']];
}

/* ---------- eksport ---------- */

function r_csv_celle(string $v): string
{
    if ($v !== '' && strpbrk($v[0], "=+-@\t\r") !== false) {
        $v = "'" . $v; // ikke la regneark tolke cellen som formel
    }
    return '"' . str_replace('"', '""', $v) . '"';
}

function r_filnavn(string $navn): string
{
    $f = strtolower(strtr($navn, ['æ' => 'ae', 'ø' => 'o', 'å' => 'a', 'Æ' => 'ae', 'Ø' => 'o', 'Å' => 'a']));
    $f = trim(preg_replace('/[^a-z0-9]+/', '-', $f) ?? '', '-');
    return $f === '' ? 'rolle' : substr($f, 0, 60);
}

function r_send_fil(string $tekst, string $type, string $filnavn, bool $hode): void
{
    http_response_code(200);
    header("Content-Type: $type");
    header('Content-Disposition: attachment; filename="' . $filnavn . '"');
    header('Content-Length: ' . strlen($tekst));
    if (!$hode) {
        echo $tekst;
    }
}

/** Tekst til XML: escapet, uten tegn XML 1.0 ikke tillater. */
function r_xml(string $v): string
{
    $v = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F]/', '', $v) ?? '';
    return htmlspecialchars($v, ENT_XML1 | ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

/** Gyldig xs:ID av en stabil nøkkel: «id-» + nøkkelen, der alt utenom A–Z, a–z, 0–9, . og - blir _ og byteverdien i heks. */
function r_xml_id(string $nokkel): string
{
    return 'id-' . preg_replace_callback('/[^A-Za-z0-9.-]/', fn($m) => '_' . bin2hex($m[0]), $nokkel);
}

/**
 * Samlet tilgang som ArchiMate-modell (The Open Group ArchiMate Model Exchange File Format, 3.x). Koblingen:
 *   arbeidsområdet = BusinessActor, tildelt (Assignment) den egne rollen = BusinessRole (tjenestelig behov som dokumentasjon);
 *   tilgangspakke og skreddersydd pakke = Grouping (en samling tjenester, ikke et informasjonsobjekt), aggregert av rollen;
 *   rolle (eldre valg) = BusinessRole, aggregert av den egne rollen;
 *   tjeneste = ApplicationService: aggregert av pakken, eller betjener (Serving) rollen (eldre valg) / den egne rollen (enkelttilgang),
 *   med handlingene som egenskap på relasjonen; tjenesteeier = BusinessActor med Association (rettet) til tjenesten.
 * Med én visning (diagram) i kolonner, så modellen åpnes pent i Archi.
 */
function r_archimate(array $D, array $ws, array $rolle, array $sam): string
{
    $hl = $D['meta']['handlinger'] ?? [];
    $hn = fn(array $h) => implode(', ', array_map(fn($x) => (string) ($hl[$x] ?? $x), $h));
    $el = [];   // id => [type, navn, dokumentasjon, egenskaper, kolonne]
    $rel = [];  // id => [type, kilde, mål, navn, egenskaper, rettet]
    $nyEl = function (string $id, string $type, string $navn, int $kol, array $eg = [], string $dok = '') use (&$el) {
        $el[$id] ??= [$type, $navn, $dok, $eg, $kol];
        return $id;
    };
    $nyRel = function (string $type, string $fra, string $til, array $eg = [], string $navn = '', bool $rettet = false) use (&$rel) {
        // «_til_» kan ikke stå i en kodet nøkkel (etter _ kommer alltid to heks-sifre), så id-en er entydig.
        $id = 'id-rel-' . substr($fra, 3) . '_til_' . substr($til, 3);
        $rel[$id] ??= [$type, $fra, $til, $navn, $eg, $rettet];
    };
    $aktor = $nyEl(r_xml_id('arbeidsomrade.' . $ws['id']), 'BusinessActor', $ws['navn'], 0, ['kildetype' => 'Arbeidsområde']);
    $egen = $nyEl(r_xml_id('egenrolle.' . $rolle['id']), 'BusinessRole', $rolle['navn'], 1,
        array_filter(['kildetype' => 'Tilgangsprofil', 'ansvarlig' => $rolle['ansvarlig']], fn($v) => $v !== ''), $rolle['behov']);
    $nyRel('Assignment', $aktor, $egen);
    $kildeId = [];
    foreach ($sam['kilder'] as $k) {
        if ($k['type'] === R_KILDE_ENKELT) {
            $kildeId[R_KILDE_ENKELT . ':' . R_KILDE_ENKELT] = $egen;
            continue;
        }
        [$type, $kt, $urn] = match ($k['type']) {
            'pakke' => ['Grouping', 'Tilgangspakke', $D['pakker'][$k['id']]['urn'] ?? ''],
            'rolle' => ['BusinessRole', 'Rolle (eldre valg)', $D['roller'][$k['id']]['urn'] ?? ''],
            default => ['Grouping', 'Skreddersydd pakke', ''],
        };
        $id = $nyEl(r_xml_id($k['type'] . '.' . $k['id']), $type, $k['navn'], 2, array_filter(['kildetype' => $kt, 'urn' => (string) $urn], fn($v) => $v !== ''));
        $kildeId[$k['type'] . ':' . $k['id']] = $id;
        $nyRel('Aggregation', $egen, $id);
    }
    foreach ($sam['tilganger'] as $t) {
        $tj = $t['tjeneste'];
        $tid = $nyEl(r_xml_id('tjeneste.' . $tj['id']), 'ApplicationService', $tj['tittel'], 3,
            ['tjenesteid' => $tj['id'], 'handlinger' => $hn($t['handlinger']), 'handlingsnokler' => implode(', ', $t['handlinger']),
                'enkeltvis' => $tj['enkeltvis'] ? 'ja' : 'nei']);
        foreach ($t['kilder'] as $k) {
            $fra = $kildeId[$k['type'] . ':' . $k['id']] ?? null;
            if ($fra === null) {
                continue;
            }
            $eg = ['handlinger' => $hn($k['handlinger']), 'handlingsnokler' => implode(', ', $k['handlinger'])];
            if ($el[$fra][0] === 'Grouping') {
                $nyRel('Aggregation', $fra, $tid, $eg);
            } else {
                $nyRel('Serving', $tid, $fra, $eg);
            }
        }
        $eier = (string) ($tj['eier'] ?? '');
        if ($eier !== '') {
            $eid = $nyEl(r_xml_id('eier.' . ($tj['eierId'] ?? $eier)), 'BusinessActor', $eier, 4, ['kildetype' => 'Tjenesteeier']);
            $nyRel('Association', $eid, $tid, [], 'Tjenesteeier', true);
        }
    }
    $defs = ['kildetype' => 'Type', 'ansvarlig' => 'Ansvarlig', 'urn' => 'URN', 'tjenesteid' => 'Tjeneste-id',
        'handlinger' => 'Handlinger', 'handlingsnokler' => 'Handlingsnøkler', 'enkeltvis' => 'Kan delegeres enkeltvis',
        'generert' => 'Generert'];
    $navn = fn(string $v, string $tag = 'name') => "<$tag xml:lang=\"nb\">" . r_xml($v) . "</$tag>";
    $egenskaper = function (array $eg, string $inn) use ($navn) {
        if (array_filter($eg, fn($v) => $v !== '') === []) {
            return '';
        }
        $x = "$inn<properties>\n";
        foreach (array_filter($eg, fn($v) => $v !== '') as $k => $v) {
            $x .= "$inn  <property propertyDefinitionRef=\"" . r_xml_id('egenskap.' . $k) . "\">" . $navn((string) $v, 'value') . "</property>\n";
        }
        return $x . "$inn</properties>\n";
    };
    $x = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
        . "<model xmlns=\"http://www.opengroup.org/xsd/archimate/3.0/\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\""
        . " xsi:schemaLocation=\"http://www.opengroup.org/xsd/archimate/3.0/ http://www.opengroup.org/xsd/archimate/3.1/archimate3_Diagram.xsd\""
        . " identifier=\"" . r_xml_id('modell.' . $ws['id'] . '.' . $rolle['id']) . "\">\n"
        . '  ' . $navn('Samlet tilgang for ' . $rolle['navn']) . "\n  " . $navn(R_MERKNAD, 'documentation') . "\n"
        . $egenskaper(['generert' => date(DATE_ATOM)], '  ')
        . "  <elements>\n";
    uasort($el, fn($a, $b) => $a[4] <=> $b[4]); // kolonnevis: aktør, rolle, kilder, tjenester, tjenesteeiere
    foreach ($el as $id => [$type, $n, $dok, $eg]) {
        $x .= "    <element identifier=\"$id\" xsi:type=\"$type\">\n      " . $navn($n) . "\n"
            . ($dok !== '' ? '      ' . $navn($dok, 'documentation') . "\n" : '') . $egenskaper($eg, '      ') . "    </element>\n";
    }
    $x .= "  </elements>\n  <relationships>\n";
    foreach ($rel as $id => [$type, $fra, $til, $n, $eg, $rettet]) {
        $x .= "    <relationship identifier=\"$id\" source=\"$fra\" target=\"$til\" xsi:type=\"$type\"" . ($rettet ? ' isDirected="true"' : '') . ">\n"
            . ($n !== '' ? '      ' . $navn($n) . "\n" : '') . $egenskaper($eg, '      ') . "    </relationship>\n";
    }
    $x .= "  </relationships>\n  <propertyDefinitions>\n";
    foreach ($defs as $k => $n) {
        $x .= "    <propertyDefinition identifier=\"" . r_xml_id('egenskap.' . $k) . "\" type=\"string\">" . $navn($n) . "</propertyDefinition>\n";
    }
    // Visningen: én kolonne per nivå (aktør, rolle, kilder, tjenester, tjenesteeiere), midtstilt i høyden.
    $kol = array_fill(0, 5, []);
    foreach ($el as $id => $e) {
        $kol[$e[4]][] = $id;
    }
    $maks = max(array_map('count', $kol));
    $x .= "  </propertyDefinitions>\n  <views>\n    <diagrams>\n"
        . "      <view identifier=\"" . r_xml_id('visning.' . $rolle['id']) . "\" xsi:type=\"Diagram\">\n        " . $navn('Samlet tilgang for ' . $rolle['navn']) . "\n";
    foreach ($kol as $i => $ids) {
        foreach ($ids as $j => $id) {
            $x .= "        <node identifier=\"id-v-" . substr($id, 3) . "\" elementRef=\"$id\" xsi:type=\"Element\" x=\"" . (24 + $i * 300)
                . '" y="' . (24 + ($maks - count($ids)) * 40 + $j * 80) . "\" w=\"240\" h=\"60\"/>\n";
        }
    }
    foreach ($rel as $id => [, $fra, $til]) {
        $x .= "        <connection identifier=\"id-v-" . substr($id, 3) . "\" relationshipRef=\"$id\" xsi:type=\"Relationship\""
            . ' source="id-v-' . substr($fra, 3) . '" target="id-v-' . substr($til, 3) . "\"/>\n";
    }
    return $x . "      </view>\n    </diagrams>\n  </views>\n</model>\n";
}

function r_eksport(array $D, array $ws, array $rolle, array $sam, string $format, bool $hode): bool
{
    $hl = $D['meta']['handlinger'] ?? [];
    $navn = r_filnavn($rolle['navn']);
    if ($format === 'archimate') {
        r_send_fil(r_archimate($D, $ws, $rolle, $sam), 'application/xml; charset=utf-8', "samlet-tilgang-$navn.xml", $hode);
        return true;
    }
    if ($format === 'csv') {
        $linjer = [implode(';', array_map('r_csv_celle', ['tjeneste_id', 'tjeneste', 'tjenesteeier', 'handling', 'handlingsnavn', 'kilder', 'overlapp', 'kan_delegeres_enkeltvis']))];
        foreach ($sam['tilganger'] as $t) {
            // Tjenester uten kjente regler (ingen handlinger) får én linje uten handling.
            foreach ($t['handlinger'] === [] ? [''] : $t['handlinger'] as $h) {
                $k = array_filter($t['kilder'], fn($x) => $h === '' ? $x['handlinger'] === [] : in_array($h, $x['handlinger'], true));
                $kt = implode(' | ', array_map(fn($x) => $x['type'] === R_KILDE_ENKELT ? 'Enkelttilgang'
                    : ['pakke' => 'Tilgangspakke', 'rolle' => 'Rolle (eldre valg)', 'skreddersydd' => 'Skreddersydd pakke'][$x['type']] . ' ' . $x['navn'] . ' (' . $x['id'] . ')', $k));
                $linjer[] = implode(';', array_map('r_csv_celle', [$t['tjeneste']['id'], $t['tjeneste']['tittel'], (string) $t['tjeneste']['eier'],
                    $h, $h === '' ? '' : (string) ($hl[$h] ?? $h), $kt, count($k) > 1 ? 'ja' : 'nei', $t['tjeneste']['enkeltvis'] ? 'ja' : 'nei']));
            }
        }
        r_send_fil("\u{FEFF}" . implode("\r\n", $linjer) . "\r\n", 'text/csv; charset=utf-8', "samlet-tilgang-$navn.csv", $hode);
        return true;
    }
    if ($format === 'integrasjon') {
        $ut = [
            'format' => 'datanavigator.egen-rolle.v1',
            'generert' => date(DATE_ATOM),
            'merknad' => R_MERKNAD,
            'rolle' => ['navn' => $rolle['navn'], 'tjenesteligBehov' => $rolle['behov'], 'ansvarlig' => $rolle['ansvarlig'],
                'enkelttilganger' => array_map(fn($e) => ['tjenesteId' => $e['tjeneste'], 'urn' => 'urn:altinn:resource:' . $e['tjeneste'],
                    'handlinger' => $e['handlinger']], $rolle['enkelttilganger'] ?? [])],
            'kilder' => array_map(fn($k) => ['type' => $k['type'], 'id' => $k['id'], 'navn' => $k['navn']]
                + ($k['type'] === 'pakke' ? ['urn' => $D['pakker'][$k['id']]['urn'] ?? null] : [])
                + ($k['type'] === 'rolle' ? ['urn' => $D['roller'][$k['id']]['urn'] ?? null] : []), $sam['kilder']),
            'antall' => $sam['antall'],
            'tilganger' => array_map(fn($t) => ['tjenesteId' => $t['tjeneste']['id'], 'tjeneste' => $t['tjeneste']['tittel'],
                'tjenesteeier' => $t['tjeneste']['eier'], 'kanDelegeresEnkeltvis' => $t['tjeneste']['enkeltvis'], 'handlinger' => $t['handlinger'],
                'kilder' => array_map(fn($k) => ['type' => $k['type'], 'id' => $k['id'], 'navn' => $k['navn'], 'handlinger' => $k['handlinger']], $t['kilder'])],
                $sam['tilganger']),
        ];
        r_send_fil(json_encode($ut, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT) . "\n",
            'application/json; charset=utf-8', "samlet-tilgang-$navn.json", $hode);
        return true;
    }
    return false;
}

/* ---------- vedlikehold ---------- */

/** Rydder utløpte lenker, nøkler, grenser, gamle invitasjoner og inaktive arbeidsområder. Kjøres høyst én gang i timen. */
function r_rydd(bool $tving = false): array
{
    r_laas();
    $merke = rsti('.rydd');
    if (!$tving && is_file($merke) && filemtime($merke) > time() - 3600) {
        return [];
    }
    @touch($merke);
    $na = time();
    $tall = ['lenker' => 0, 'nokler' => 0, 'grenser' => 0, 'invitasjoner' => 0, 'varslet' => 0, 'slettet' => 0];
    foreach (glob(rsti('lenker', '*.json')) ?: [] as $f) {
        try {
            $l = r_lenke(basename($f, '.json'));
        } catch (RFeil $e) {
            // En avvist lenkefil (står i feilloggen) kan ikke brukes. Den slettes når den uansett ville vært utløpt og ryddet.
            if ($e->kode !== 'skadet') {
                throw $e;
            }
            if ((int) @filemtime($f) < $na - R_INVITASJON_LEVETID - R_LENKE_BEHOLD) {
                @unlink($f);
                $tall['lenker']++;
            }
            continue;
        }
        $grense = ($l['type'] ?? '') === 'invitasjon' ? (int) ($l['utloper'] ?? 0) : (int) ($l['opprettet'] ?? 0) + R_LENKE_BEHOLD;
        if ($l === null || $grense < $na) {
            @unlink($f);
            $tall['lenker']++;
        }
    }
    foreach (glob(rsti('grenser', '*.json')) ?: [] as $f) {
        if (filemtime($f) < $na - 3600) {
            @unlink($f);
            $tall['grenser']++;
        }
    }
    foreach (glob(rsti('nokler', '*.json')) ?: [] as $f) {
        $n = r_les($f);
        if ($n === null || (int) ($n['sistBrukt'] ?? 0) < $na - R_NOKKEL_LEVETID) {
            @unlink($f);
            $tall['nokler']++;
            if ($n !== null && ($k = r_uten_skadet(fn() => r_konto((string) $n['konto']))) !== null) {
                $k['nokler'] = array_values(array_diff($k['nokler'] ?? [], [basename($f, '.json')]));
                $sist = filemtime(rsti('kontoer', $k['id'] . '.json'));
                r_lagre_konto($k);
                touch(rsti('kontoer', $k['id'] . '.json'), $sist); // tiden sier når kontoen sist ble brukt, se under
            }
        }
    }
    // Kontofila skrives ved hver innlogging. Er den et år gammel og alle nøklene utløpt, er kontoen ikke i bruk.
    foreach (glob(rsti('kontoer', '*.json')) ?: [] as $f) {
        if (filemtime($f) < $na - R_NOKKEL_LEVETID && ($k = r_uten_skadet(fn() => r_konto(basename($f, '.json')))) !== null && ($k['nokler'] ?? []) === []) {
            r_konto_rydd($k['id'], true);
        }
    }
    v_rydd();
    foreach (glob(rsti('arbeidsomrader', '*.json')) ?: [] as $f) {
        try {
            r_rydd_ws(basename($f, '.json'), $na, $tall);
        } catch (RFeil $e) {
            // En fil som er avvist (står i feilloggen): den slettes ikke, resten ryddes.
            if ($e->kode !== 'skadet') {
                throw $e;
            }
        }
    }
    return $tall;
}

/** Ryddingen av ett arbeidsområde: utløpte invitasjoner, varsel før sletting og sletting etter fristen. */
function r_rydd_ws(string $aid, int $na, array &$tall): void
{
    r_laas(); // forrige arbeidsområde kan ha feilet mens låsen var sluppet
    $ws = r_ws($aid);
    if ($ws === null) {
        return;
    }
    $endret = false;
    foreach ($ws['medlemmer'] as $i => $m) {
        if ($m['godtatt'] === null && (int) $m['invitasjonUtloper'] < $na - R_INVITASJON_BEHOLD) {
            unset($ws['medlemmer'][$i]);
            $endret = true;
            $tall['invitasjoner']++;
            if (($k = r_konto($m['konto'])) !== null) {
                $k['invitasjoner'] = array_values(array_diff($k['invitasjoner'] ?? [], [$ws['id']]));
                r_lagre_konto($k);
                r_konto_rydd($k['id']);
            }
        }
    }
    if ($endret) {
        $ws['medlemmer'] = array_values($ws['medlemmer']);
        r_skriv_ws($ws);
    }
    if ((int) $ws['sistApnet'] < $na - R_INAKTIV) {
        if ($ws['varslet'] === null) {
            r_laas_opp();
            $mottakere = 0;
            $sendt = 0;
            foreach ($ws['medlemmer'] as $m) {
                if ($m['godtatt'] !== null && ($k = r_konto($m['konto'])) !== null) {
                    $mottakere++;
                    $sendt += r_send_trygt(fn() => r_send_epost($k['epost'], ...r_brev_inaktiv($ws['navn']))) ? 1 : 0;
                }
            }
            r_laas();
            if ($mottakere > 0 && $sendt === 0) {
                // Ingen fikk varselet: prøv igjen ved neste rydding, så ingenting slettes uten varsel.
                r_feillogg('varsel før sletting kunne ikke sendes for et arbeidsområde; prøver igjen ved neste rydding');
                return;
            }
            // Merkes først etter sendingen, så ingenting slettes uten varsel. Kan være åpnet eller slettet imens.
            $ws = r_ws($aid);
            if ($ws === null || (int) $ws['sistApnet'] >= $na - R_INAKTIV) {
                return;
            }
            $ws['varslet'] = $na;
            r_skriv_ws($ws);
            foreach ($ws['medlemmer'] as $m) {
                if ($m['godtatt'] !== null) {
                    v_arbeid($m['konto'], 'slettes', $ws, null);
                }
            }
            $tall['varslet']++;
        } elseif ((int) $ws['varslet'] < $na - R_INAKTIV_FRIST) {
            r_slett_ws($ws, null);
            $tall['slettet']++;
        }
    }
}

/**
 * Leser én fil der en fil som er avvist som skadet (eller med et ukjent format), skal hoppes over (null), så resten
 * blir behandlet (ryddingen og lista over arbeidsområder).
 */
function r_uten_skadet(callable $les): ?array
{
    try {
        return $les();
    } catch (RFeil $e) {
        if ($e->kode === 'skadet') {
            return null;
        }
        throw $e;
    }
}

/* ---------- ruter ---------- */

function r_svar(int $status, array $innhold, bool $hode): void
{
    $innhold = sprak() === null ? $innhold : sprak_svar($innhold, ['feil', 'melding', 'merknad']);
    $t = (string) json_encode($innhold, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Content-Length: ' . strlen($t));
    if (!$hode) {
        echo $t;
    }
}

/** Fullfører svaret, så klienten ikke venter på arbeidet etterpå. */
function r_avslutt_svar(): void
{
    if (function_exists('fastcgi_finish_request')) {
        fastcgi_finish_request(); // PHP-FPM
    } elseif (function_exists('litespeed_finish_request')) {
        litespeed_finish_request();
    } else {
        while (ob_get_level() > 0) {
            ob_end_flush();
        }
        flush(); // mod_php og php -S: Content-Length og Connection: close gjør at klienten ikke venter på resten
    }
}

function r_er_rute(string $navn): bool
{
    return in_array($navn, ['konto', 'arbeidsomrade', 'delt', 'innlegg', 'tekster', 'tilbakemelding', 'eposter'], true);
}

function roller_kjor(array $deler, string $metode): void
{
    $hode = $metode === 'HEAD';
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    header('X-Robots-Tag: noindex');
    if (($_SERVER['HTTPS'] ?? '') !== '' && strtolower((string) $_SERVER['HTTPS']) !== 'off') {
        header('Strict-Transport-Security: max-age=31536000');
    }
    // Funksjonsargumenter (som nøkler) skal aldri med i stakksporet i feilloggen.
    ini_set('zend.exception_ignore_args', '1');
    try {
        date_default_timezone_set('Europe/Oslo');
        foreach ($deler as $d) {
            if ($d === '' || strlen($d) > 100) {
                throw new RFeil('Ukjent rute.', 404, 'rute');
            }
        }
        // Innleggene og de endrede tekstene vises for alle, også der innloggingen ikke er satt opp ennå.
        if (!in_array($deler[0], ['innlegg', 'tekster'], true) || !in_array($metode, ['GET', 'HEAD'], true) || r_hode('X-Nokkel') !== '') {
            r_driftssjekk();
            r_klargjor();
        }
        if ($metode !== 'GET' && $metode !== 'HEAD') {
            r_laas();
        }
        [$status, $svar] = r_rute($deler, $metode === 'HEAD' ? 'GET' : $metode, $hode);
        if ($status === 0) {
            return; // fil sendt
        }
        if ($metode === 'GET' || $metode === 'HEAD') {
            r_svar($status, $svar, $hode);
            return;
        }
        // Svaret sendes før ryddingen, som kan sende e-post.
        ignore_user_abort(true);
        @ini_set('zlib.output_compression', '0');
        header('Connection: close');
        r_svar($status, $svar, $hode);
        r_avslutt_svar();
        try {
            r_rydd();
        } catch (Throwable $e) {
            r_feillogg('rydding feilet: ' . $e->getMessage());
        }
    } catch (RFeil $e) {
        if ($e->getCode() === 429 && isset($e->ekstra['ventSekunder'])) {
            header('Retry-After: ' . (int) $e->ekstra['ventSekunder']);
        }
        if ($e->getCode() === 405) {
            header('Allow: ' . ($e->ekstra['allow'] ?? 'GET'));
            unset($e->ekstra['allow']);
        }
        r_svar($e->getCode(), ['feil' => $e->getMessage(), 'status' => $e->getCode(), 'kode' => $e->kode] + $e->ekstra, $hode);
    } catch (ApiFeil $e) {
        r_svar($e->getCode(), ['feil' => $e->getMessage(), 'status' => $e->getCode()], $hode);
    } catch (Throwable $e) {
        r_feillogg((string) $e);
        r_svar(500, ['feil' => 'Intern feil.', 'status' => 500], $hode);
    }
}

function r_metode(string $metode, array $tillatt): void
{
    if (!in_array($metode, $tillatt, true)) {
        $allow = $tillatt;
        if (in_array('GET', $tillatt, true)) {
            $allow[] = 'HEAD';
        }
        throw new RFeil('Metoden er ikke tillatt.', 405, 'metode', ['allow' => implode(', ', $allow)]);
    }
}

/** @return array{0:int,1:array} */
function r_rute(array $d, string $m, bool $hode): array
{
    $n = count($d);
    if ($d[0] === 'konto') {
        if ($n === 1) {
            r_metode($m, ['GET', 'DELETE']);
            return $m === 'GET' ? r_konto_vis() : r_konto_slett();
        }
        if ($n === 2 && $d[1] === 'lenke') {
            r_metode($m, ['POST']);
            return r_lenke_send();
        }
        if ($n === 2 && $d[1] === 'inn') {
            r_metode($m, ['POST']);
            return r_lenke_bruk();
        }
        if ($n === 2 && $d[1] === 'ut') {
            r_metode($m, ['POST']);
            return r_logg_ut();
        }
        if ($n === 2 && $d[1] === 'kallenavn') {
            r_metode($m, ['PUT']);
            $k = r_innlogget();
            r_sett_kallenavn($k, r_kropp());
            r_lagre_konto($k);
            return [200, ['kallenavn' => $k['kallenavn'] ?? '']];
        }
        if ($n === 2 && $d[1] === 'folger') {
            r_metode($m, ['GET', 'PUT']);
            return $m === 'GET' ? [200, r_folger_vis(r_innlogget())] : r_folger_endre();
        }
        if ($n === 2 && $d[1] === 'varsler-av') {
            r_metode($m, ['POST']);
            return r_varsler_av();
        }
        if ($n === 2 && $d[1] === 'kall') {
            r_metode($m, ['GET']);
            return r_kallogg();
        }
        if ($n === 2 && $d[1] === 'nytt') {
            r_metode($m, ['GET']);
            return r_nytt_vis();
        }
        if ($n === 2 && ($svar = v_rute($d[1], $m)) !== null) {
            return $svar;
        }
        if (in_array($d[1], ['innlogging', 'leverandorer', 'passord', 'ekstern', 'retur'], true)) {
            return r_innlogging_rute(array_slice($d, 1), $m);
        }
        throw new RFeil('Ukjent rute.', 404, 'rute');
    }
    if ($d[0] === 'innlegg') {
        return r_innlegg_rute(array_slice($d, 1), $m);
    }
    if ($d[0] === 'tekster') {
        if ($n !== 1) {
            throw new RFeil('Ukjent rute.', 404, 'rute');
        }
        r_metode($m, ['GET', 'PUT']);
        return r_tekster_rute($m);
    }
    if ($d[0] === 'eposter') {
        if ($n !== 1) {
            throw new RFeil('Ukjent rute.', 404, 'rute');
        }
        r_metode($m, ['GET']);
        return [200, ['eposter' => r_eposter()]];
    }
    if ($d[0] === 'tilbakemelding') {
        if ($n > 2 || ($n === 2 && $d[1] !== 'bekreft')) {
            throw new RFeil('Ukjent rute.', 404, 'rute');
        }
        r_metode($m, ['POST']);
        return $n === 1 ? r_tilbakemelding() : r_tilbakemelding_bekreft();
    }
    if ($d[0] === 'delt') {
        if ($n !== 1) {
            throw new RFeil('Ukjent rute.', 404, 'rute');
        }
        r_metode($m, ['GET']);
        $ws = r_ws_fra_deling(r_hode('X-Delingslenke'));
        return [200, r_visning(data(), $ws, null)];
    }
    // arbeidsomrade
    if ($n === 1) {
        r_metode($m, ['POST']);
        $k = r_innlogget();
        $b = r_kropp();
        $ws = r_ny_ws($k, r_tekst($b['navn'] ?? '', 'navn', R_NAVN_MAKS, true));
        r_lagre_konto($k);
        return [201, r_visning(data(), $ws, $ws['medlemmer'][0])];
    }
    $aid = $d[1];
    if ($n === 2) {
        r_metode($m, ['GET', 'PUT', 'DELETE']);
        if ($m === 'GET') {
            return r_ws_vis($aid);
        }
        $k = r_innlogget();
        $ws = r_ws_redaktor($aid, $k, $m === 'DELETE');
        $b = r_kropp();
        if ($m === 'PUT') {
            $navn = r_tekst($b['navn'] ?? '', 'navn', R_NAVN_MAKS, true);
            if ($navn !== $ws['navn']) {
                $gammelt = $ws['navn'];
                $ws['navn'] = $navn;
                $meg = $ws['_meg'];
                $ws = r_uten_intern($ws);
                r_lagre_ws($ws);
                r_logg($ws, r_person($meg), 'arbeidsomrade.endret', $navn, "Fra «{$gammelt}».");
                $ws['_meg'] = $meg;
            }
            return [200, r_visning(data(), r_uten_intern($ws), $ws['_meg'])];
        }
        // DELETE
        if (!is_string($b['bekreft'] ?? null) || trim($b['bekreft']) !== $ws['navn']) {
            throw new RFeil('Skriv navnet på arbeidsområdet for å bekrefte.', 400, 'bekreft');
        }
        r_slett_ws(r_uten_intern($ws), $ws['_meg']);
        return [200, ['slettet' => true, 'kontoSlettet' => r_konto($k['id']) === null]];
    }
    $del = $d[2];
    if ($del === 'logg' && $n === 3) {
        r_metode($m, ['GET']);
        $ws = r_ws_redaktor($aid, r_innlogget());
        $logg = r_loggvisning($ws);
        if (param('format') === 'csv') {
            $linjer = [implode(';', array_map('r_csv_celle', ['tidspunkt', 'redaktor', 'endring', 'objekt', 'detaljer']))];
            foreach ($logg as $x) {
                $linjer[] = implode(';', array_map('r_csv_celle', [$x['tid'], $x['av'], $x['handling'], $x['objekt'], $x['detaljer']]));
            }
            r_send_fil("\u{FEFF}" . implode("\r\n", $linjer) . "\r\n", 'text/csv; charset=utf-8', 'endringslogg-' . r_filnavn($ws['navn']) . '.csv', $hode);
            return [0, []];
        }
        if (!in_array(param('format'), ['', 'json'], true)) {
            throw new RFeil('Ugyldig format. Bruk json eller csv.', 400, 'format');
        }
        return [200, ['logg' => $logg, 'beholdesManeder' => 12]];
    }
    if ($del === 'del' && $n === 4 && $d[3] === 'forny') {
        r_metode($m, ['POST']);
        $ws = r_ws_redaktor($aid, r_innlogget());
        $meg = $ws['_meg'];
        $ws = r_uten_intern($ws);
        $ws['deling']['gamle'][] = r_hash(r_delingslenke($ws));
        $ws['deling']['gamle'] = array_slice($ws['deling']['gamle'], -20);
        $ws['deling']['salt'] = r_token(16);
        $ws['deling']['fornyet'] = time();
        r_lagre_ws($ws);
        r_logg($ws, r_person($meg), 'deling.fornyet', '', 'Den gamle lenken virker ikke lenger.');
        return [200, ['delingslenke' => r_delingslenke($ws), 'delingFornyet' => r_iso($ws['deling']['fornyet'])]];
    }
    if ($del === 'redaktorer') {
        return r_redaktorer($aid, array_slice($d, 3), $m);
    }
    if ($del === 'eier' && $n === 3) {
        r_metode($m, ['POST']);
        return r_eier_overfor($aid);
    }
    if ($del === 'roller') {
        return r_roller_rute($aid, array_slice($d, 3), $m, $hode);
    }
    if ($del === 'pakker') {
        return r_pakker_rute($aid, array_slice($d, 3), $m);
    }
    throw new RFeil('Ukjent rute.', 404, 'rute');
}

/* ---------- innlegg (Nyheter, tips og triks) ---------- */

/** Navnet skribenten vises med, eller null når kontoen ikke står i 'skribenter' i konfig (e-post → navn, eller bare e-post). */
function r_skribent(?array $konto): ?string
{
    foreach ($konto === null ? [] : (array) rk()['skribenter'] as $epost => $navn) {
        [$epost, $navn] = is_int($epost) ? [$navn, 'tilganger.no'] : [$epost, $navn];
        if (strtolower(trim((string) $epost)) === $konto['epost']) {
            return (string) $navn;
        }
    }
    return null;
}

/**
 * Innlegget slik det sendes. Lenkene i teksten står som [[type:id]] eller [[type:id|tekst]], aldri som adresser, så de
 * tåler at sidene flyttes. objekter gir navnet objektet har nå, eller null når det ikke finnes lenger.
 */
function r_innlegg_visning(array $x): array
{
    $objekter = [];
    preg_match_all('/\[\[(pakke|tjeneste|rolle|eier|omrade):([^\]|]+)/u', $x['tekst'], $treff, PREG_SET_ORDER);
    foreach ($treff as [, $type, $id]) {
        $objekter["$type:$id"] = data()['nb']["$type:$id"] ?? objektnavn(data(), $type, $id);
    }
    return ['tid' => r_iso($x['tid']), 'endret' => r_iso($x['endret']), 'objekter' => (object) $objekter] + $x + ['kategori' => R_INNLEGG_KATEGORIER[0]];
}

/** Svaret til den som ikke er logget inn, kan brukes om igjen i ett minutt. */
function r_kort_buffer(): void
{
    if (!isset($_SERVER['HTTP_X_NOKKEL'])) {
        header('Cache-Control: private, max-age=60');
        header('Vary: X-Nokkel');
    }
}

/**
 * Tekstene i grensesnittet som er endret med «Rediger tekster» (assets/tekster.js, som renser riktekst med en hvitliste
 * hver gang den vises). Nøkkelen kommer fra tekstkatalogen; en som ikke finnes i koden lenger, beholdes.
 * @return array{0:int,1:array}
 */
function r_tekster_rute(string $m): array
{
    $navn = r_skribent(r_innlogget($m !== 'GET'));
    $sti = rsti('tekster.json');
    $tekster = (r_les_fil($sti) ?? [])['tekster'] ?? [];
    if ($m === 'GET') {
        r_kort_buffer();
        return [200, ['kanSkrive' => $navn !== null, 'tekster' => (object) $tekster]];
    }
    if ($navn === null) {
        throw new RFeil('Du har ikke tilgang til å endre tekster.', 403, 'ikke-skribent');
    }
    $b = r_kropp();
    $nokkel = $b['nokkel'] ?? null;
    if (!is_string($nokkel) || !preg_match('/^[a-z][\w.@~-]{2,999}\z/i', $nokkel)) {
        throw new RFeil('Ugyldig nøkkel.', 400, 'felt', ['felt' => 'nokkel']);
    }
    $tekst = r_tekst($b['tekst'] ?? '', 'tekst', 8000, false, true);
    unset($tekster[$nokkel]);
    if ($tekst !== '') {
        $tekster[$nokkel] = [
            'tekst' => $tekst,
            'format' => ($b['format'] ?? '') === 'html' ? 'html' : 'tekst',
            'original' => r_tekst($b['original'] ?? '', 'original', 8000, false, true),
            'endret' => r_iso(time()),
        ];
    }
    r_skriv($sti, ['tekster' => $tekster]);
    return [200, ['lagret' => true]];
}

/** @return array{0:int,1:array} */
function r_innlegg_rute(array $rest, string $m): array
{
    if (count($rest) > 1) {
        throw new RFeil('Ukjent rute.', 404, 'rute');
    }
    r_metode($m, $rest === [] ? ['GET', 'POST'] : ['PUT', 'DELETE']);
    $navn = r_skribent(r_innlogget($m !== 'GET'));
    $sti = rsti('innlegg.json');
    $liste = (r_les_fil($sti) ?? r_les_fil(__DIR__ . '/innlegg-start.json') ?? [])['innlegg'] ?? [];
    if ($m === 'GET') {
        usort($liste, static fn($a, $b) => $b['tid'] <=> $a['tid']);
        $innlegg = $tekster = [];
        foreach ($liste as $x) {
            if (str_starts_with($x['id'], 'om-')) {
                $tekster[$x['id']] = r_innlegg_visning($x);
            } elseif ($navn !== null || !$x['utkast']) {
                $innlegg[] = r_innlegg_visning($x);
            }
        }
        r_kort_buffer();
        return [200, ['kanSkrive' => $navn !== null, 'varslerDrift' => (rk()['oppdatering']['varsleTil'] ?? '') !== '', 'innlegg' => $innlegg, 'tekster' => (object) $tekster]];
    }
    if ($navn === null) {
        throw new RFeil('Du har ikke tilgang til å skrive innlegg.', 403, 'ikke-skribent');
    }
    $om = preg_match('/^om-[a-z-]{2,30}\z/', $rest[0] ?? '') === 1;
    $i = $rest === [] ? null : r_finn($liste, $rest[0]);
    if ($i === null && $rest !== [] && !($om && $m === 'PUT')) {
        throw new RFeil('Innlegget finnes ikke.', 404, 'innlegg');
    }
    $b = r_kropp();
    $gammel = $i === null ? null : $liste[$i];
    if ($rest !== [] && ($b['endret'] ?? null) !== r_iso($gammel['endret'] ?? null)) {
        throw new RFeil('Innlegget er endret et annet sted etter at du åpnet det. Endringen din er ikke lagret. Kopier teksten din, last siden på nytt og gjør den igjen.', 409, 'endret-annet-sted');
    }
    if ($m === 'DELETE') {
        array_splice($liste, $i, 1);
        r_skriv($sti, ['innlegg' => $liste]);
        return [200, ['slettet' => true]];
    }
    if ($gammel === null && count($liste) >= R_MAKS_INNLEGG) {
        throw new RFeil('Du kan ha høyst ' . R_MAKS_INNLEGG . ' innlegg.', 409, 'for-mange');
    }
    $utkast = !$om && ($b['utkast'] ?? false) === true;
    $skjult = $om && ($b['skjult'] ?? false) === true; // et slettet kapittel på Om-siden
    $kategori = $b['kategori'] ?? $gammel['kategori'] ?? R_INNLEGG_KATEGORIER[0];
    if (!in_array($kategori, R_INNLEGG_KATEGORIER, true)) {
        throw new RFeil('Ugyldig kategori.', 400, 'felt', ['felt' => 'kategori']);
    }
    $x = [
        'id' => $rest[0] ?? bin2hex(random_bytes(5)),
        'kategori' => $kategori,
        'tittel' => r_tekst($b['tittel'] ?? '', 'tittel', 120, true),
        'tekst' => r_tekst($b['tekst'] ?? '', 'tekst', R_INNLEGG_MAKS, !$utkast && !$skjult, true),
        'forfatter' => $gammel['forfatter'] ?? $navn,
        // Datoen settes når innlegget publiseres første gang, og endres ikke av rettelser.
        'tid' => $gammel === null || !$gammel['publisert'] ? time() : $gammel['tid'],
        'endret' => $gammel === null ? time() : r_ny_endret($gammel),
        'utkast' => $utkast,
        'publisert' => !$utkast || ($gammel['publisert'] ?? false),
    ] + ($skjult ? ['skjult' => true] : []);
    $liste[$i ?? count($liste)] = $x;
    r_skriv($sti, ['innlegg' => $liste]);
    if (!$om && !$utkast && !($gammel['publisert'] ?? false)) {
        v_nyhet($x, r_innlogget()['id']);
    }
    return [$gammel === null ? 201 : 200, r_innlegg_visning($x)];
}

function r_konto_vis(): array
{
    $k = r_innlogget();
    $ws = [];
    foreach ($k['arbeidsomrader'] ?? [] as $aid) {
        // Et arbeidsområde som er avvist (skadet eller i et ukjent format, se feilloggen), vises ikke i lista,
        // men de andre gjør det.
        $w = r_uten_skadet(fn() => r_ws($aid));
        $m = $w === null ? null : r_medlem($w, $k['id']);
        if ($m !== null) {
            $ws[] = ['id' => $aid, 'navn' => $w['navn'], 'rolle' => $m['rolle'], 'roller' => count($w['roller']),
                'pakker' => count($w['pakker']), 'endret' => r_iso($w['endret'])];
        }
    }
    usort($ws, fn($a, $b) => sammenlign_norsk($a['navn'], $b['navn']));
    return [200, ['epost' => $k['epost'], 'kallenavn' => $k['kallenavn'] ?? '', 'arbeidsomrader' => $ws, 'innlogging' => r_innlogging_vis($k)]
        + (r_driver($k) ? ['bruk' => r_bruk($k['id'])] : [])];
}

/** Den som driver nettstedet, altså den første skribenten i konfig. */
function r_drift_epost(): string
{
    $drift = array_key_first((array) rk()['skribenter']);
    $drift = is_int($drift) ? rk()['skribenter'][$drift] : $drift;
    return strtolower(trim((string) $drift));
}

function r_driver(array $k): bool
{
    return r_drift_epost() === $k['epost'];
}

function r_krev_driver(): array
{
    $k = r_innlogget();
    return r_driver($k) ? $k : throw new RFeil('Bare den som driver nettstedet, kan se denne siden.', 403, 'ikke-drift');
}

/** Loggen over kall mot Altinn og treff (oppd_kallogg() i oppdater.php). */
function r_kallogg(): array
{
    r_krev_driver();
    return [200, ['kjoringer' => json_decode((string) @file_get_contents(rsti('oppdatering-kall.json')), true) ?: []]];
}

/** Tall for driftsansvarlig (den første skribenten) på Min side: hva andre har lagret, og e-postadressen til eierne som har laget profiler. Aldri navn på eller innhold i arbeidsområdene. */
function r_bruk(string $kid): array
{
    // shortcut: leser alle arbeidsområdene hver gang, lagre tallene ved flere tusen
    $t = ['arbeidsomrader' => 0, 'medProfiler' => 0, 'profiler' => 0, 'pakker' => 0];
    $eiere = [];
    foreach (glob(rsti('arbeidsomrader', '*.json')) ?: [] as $f) {
        $w = r_uten_skadet(fn() => r_ws(basename($f, '.json')));
        if ($w === null || r_medlem($w, $kid) !== null) {
            continue;
        }
        $t['arbeidsomrader']++;
        $t['profiler'] += count($w['roller']);
        $t['pakker'] += count($w['pakker']);
        if ($w['roller'] !== []) {
            $t['medProfiler']++;
            $eier = array_column($w['medlemmer'], null, 'rolle')['eier']['konto'] ?? '';
            $eier = r_uten_skadet(fn() => r_konto($eier));
            $eiere[] = ['epost' => $eier['epost'] ?? null, 'kallenavn' => $eier['kallenavn'] ?? '', 'profiler' => count($w['roller']), 'endret' => r_iso($w['endret'])];
        }
    }
    usort($eiere, fn($a, $b) => strtotime($b['endret']) <=> strtotime($a['endret']));
    return $t + ['eiere' => $eiere];
}

/* ---------- favoritter og varsler ---------- */

function r_folger_vis(array $k): array
{
    $f = $k['folger'] ?? [];
    [$fav, $var] = [$f['favoritter'] ?? [], $f['varsler'] ?? []];
    $D = data();
    $punkter = [];
    foreach (array_unique([...$fav, ...$var]) as $n) {
        [$type, $id] = explode(':', $n, 2);
        $punkter[] = ['type' => $type, 'id' => $id, 'navn' => objektnavn($D, $type, $id),
            'favoritt' => in_array($n, $fav, true), 'varsel' => in_array($n, $var, true)];
    }
    usort($punkter, fn($a, $b) => sammenlign_norsk($a['navn'] ?? $a['id'], $b['navn'] ?? $b['id']));
    return ['hyppighet' => $f['hyppighet'] ?? 'daglig', 'punkter' => $punkter];
}

function r_folger_endre(): array
{
    $k = r_innlogget();
    $b = r_kropp();
    $f = ($k['folger'] ?? []) + ['favoritter' => [], 'varsler' => [], 'hyppighet' => 'daglig'];
    $haddeVarsler = $f['varsler'] !== [];
    if (isset($b['hyppighet'])) {
        if (!in_array($b['hyppighet'], ['daglig', 'ukentlig'], true)) {
            throw new RFeil('Velg daglig eller ukentlig.', 400, 'felt', ['felt' => 'hyppighet']);
        }
        $f['hyppighet'] = $b['hyppighet'];
    }
    if (isset($b['type']) || isset($b['id'])) {
        [$type, $id] = [$b['type'] ?? null, $b['id'] ?? null];
        if (!is_string($type) || !isset(R_FOLG_TYPER[$type]) || !is_string($id) || !preg_match(ID_RE, $id)) {
            throw new RFeil('Ugyldig type eller id.', 400, 'felt', ['felt' => 'id']);
        }
        foreach (['favoritt' => 'favoritter', 'varsel' => 'varsler'] as $felt => $liste) {
            if (!is_bool($b[$felt] ?? false)) {
                throw new RFeil('Ugyldig verdi.', 400, 'felt', ['felt' => $felt]);
            }
            if (!isset($b[$felt])) {
                continue;
            }
            $f[$liste] = array_values(array_diff($f[$liste], ["$type:$id"]));
            if ($b[$felt]) {
                if (objektnavn(data(), $type, $id) === null) {
                    throw new RFeil('Fant ikke det du vil følge.', 404, 'ikke-funnet');
                }
                if (count($f[$liste]) >= R_MAKS_FOLGER) {
                    throw new RFeil('Du kan ha høyst ' . R_MAKS_FOLGER . '.', 409, 'for-mange');
                }
                $f[$liste][] = "$type:$id";
            }
        }
    }
    if (!$haddeVarsler) {
        // Bare endringer i nyere data enn de som gjelder nå, skal varsles.
        $f = ['til' => data()['meta']['hentet'], 'kjort' => time()] + $f;
        v_sett($k['id'], $f['til']);
    }
    $k['folger'] = $f;
    r_lagre_konto($k);
    return [200, r_folger_vis($k)];
}

/** Tokenet i avmeldingslenken: konto-id og en signatur, så den virker uten innlogging og uten å lagres. */
function r_avmeld_token(string $kid): string
{
    return $kid . '.' . substr(hash_hmac('sha256', 'varsler-av|' . $kid, r_hemmelighet()), 0, 32);
}

function r_varsler_av(): array
{
    $t = r_kropp()['token'] ?? null;
    $kid = is_string($t) ? substr($t, 0, 64) : '';
    if (!is_string($t) || !hash_equals(r_avmeld_token($kid), $t)) {
        throw new RFeil('Lenken er ufullstendig eller ugyldig. Kopier hele lenken fra e-posten.', 404, 'ugyldig');
    }
    $k = r_konto($kid);
    if ($k !== null) {
        foreach (['folger', 'andre', 'nyheter', 'brukere'] as $type) {
            $k['varselvalg'][$type]['epost'] = false;
        }
        r_lagre_konto($k);
    }
    return [200, ['avmeldt' => true]];
}

/** Siste tidspunkt samle-e-posten skulle vært sendt: kl. 07 i dag (eller i går), eller mandag kl. 07. */
function r_varsel_frist(string $hyppighet, int $na): int
{
    $t = (new DateTimeImmutable('@' . $na))->setTimezone(new DateTimeZone('Europe/Oslo'));
    $f = $t->setTime(R_VARSEL_TIME, 0);
    if ($hyppighet === 'ukentlig') {
        $f = $f->modify('-' . ((int) $t->format('N') - 1) . ' days');
    }
    return ($f <= $t ? $f : $f->modify($hyppighet === 'ukentlig' ? '-7 days' : '-1 day'))->getTimestamp();
}

require_once __DIR__ . '/../verktoy/statuser.php';

/** Endringsloggen i datamappa, med det hver linje gjelder: [linje, ['pakke:<id>' => true, …]]. */
function r_varsel_logg(string $mappe): array
{
    $les = static fn(string $f): array => (array) json_decode((string) @file_get_contents("$mappe/$f.json"), true);
    [$tj, $til] = [$les('tjenester'), $les('tilganger')];
    $omrade = array_column($les('pakker'), 'omrade', 'id');
    $eier = array_column($les('eiere'), 'id', 'navn');
    return array_map(static function (array $x) use ($tj, $til, $omrade, $eier): array {
        $n = $x['id'] === null ? [] : [$x['type'] . ':' . $x['id'] => true];
        foreach ($x['ref'] ?? [] as [$type, $id]) {
            $n["$type:$id"] = true;
        }
        if ($x['kat'] === 'ny') {
            $n += array_fill_keys(array_keys($til[$x['id']] ?? []), true); // pakkene og rollene som gir den nye tjenesten
        }
        $eiere = [$x['eier'] ?? ''];
        foreach (array_keys($n) as $k) {
            [$type, $id] = explode(':', $k, 2);
            if ($type === 'pakke' && isset($omrade[$id])) {
                $n['omrade:' . $omrade[$id]] = true;
            } elseif ($type === 'tjeneste') {
                $eiere[] = $tj[$id]['eier'] ?? '';
            }
        }
        foreach ($eiere as $e) {
            if (isset($eier[$e])) {
                $n['eier:' . $eier[$e]] = true;
            }
        }
        return [$x, $n];
    }, $les('endringer')['logg'] ?? []);
}

/** Endringene som gjelder det kontoen følger, de nyeste først. Følger den ingenting, er listen tom. */
function r_nytt_vis(): array
{
    $k = r_innlogget();
    $folger = array_flip([...($k['folger']['favoritter'] ?? []), ...($k['folger']['varsler'] ?? [])]);
    $linjer = [];
    foreach ($folger === [] ? [] : r_varsel_logg(datamappe()) as [$x, $n]) {
        if (array_intersect_key($n, $folger)) {
            $linjer[] = array_intersect_key(sprak() === null ? $x : sprak_logg(data(), $x + ['ref' => [], 'eierId' => null]), array_flip(['type', 'id', 'navn', 'kat', 'tekst', 'tid']));
        }
    }
    usort($linjer, fn($a, $b) => strtotime($b['tid']) <=> strtotime($a['tid']));
    return [200, ['folger' => count($folger), 'linjer' => array_slice($linjer, 0, R_VARSEL_LINJER)]];
}

/** @return array{0:string,1:string} */
function r_brev_varsel(array $linjer, string $avmeld, array $andre = []): array
{
    $url = r_basis_url() . '#/';
    $tekst = "Hei!\n\n" . ($linjer === [] ? '' : "Dette er endret i det du følger på tilganger.no:\n\n");
    foreach (array_slice($linjer, 0, R_VARSEL_LINJER) as $x) {
        $hva = trim((['ny' => 'Ny tjeneste. ', 'borte' => 'Tjenesten er fjernet. '][$x['kat']] ?? '') . $x['tekst']);
        $tekst .= R_FOLG_TYPER[$x['type']] . ": {$x['navn']}\n  $hva\n"
            . ($x['kat'] === 'borte' || $x['id'] === null ? '' : "  {$url}{$x['type']}/" . rawurlencode($x['id']) . "\n") . "\n";
    }
    $rest = count($linjer) - R_VARSEL_LINJER;
    $tekst .= $rest > 0 ? "… og $rest til. Se alle: {$url}endringer\n\n" : '';
    if ($andre !== []) {
        $tekst .= ($linjer === [] ? 'Nytt på tilganger.no' : 'Annet nytt') . ":\n\n";
        foreach (array_slice($andre, 0, R_VARSEL_LINJER) as [$tittel, $detalj, $lenke]) {
            $tekst .= "$tittel\n  $detalj\n  " . r_basis_url() . "$lenke\n\n";
        }
    }
    $tekst .= "Velg hva du varsles om, og hvor ofte du får e-post:\n{$url}roller/min-side/varselvalg\n\n"
        . "Slå av varsler på e-post:\n{$url}roller/varsler-av/$avmeld\n\n"
        . "Hilsen\ntilganger.no\n\n--\nDenne e-posten er sendt automatisk og kan ikke besvares.\n" . R_BUNNTEKST . "\n";
    if ($linjer === []) {
        return [count($andre) === 1 ? '1 varsel fra tilganger.no' : count($andre) . ' varsler fra tilganger.no', $tekst];
    }
    return [count($linjer) === 1 ? '1 endring i det du følger på tilganger.no' : count($linjer) . ' endringer i det du følger på tilganger.no', $tekst];
}

/**
 * Sender samle-e-postene som er forfalt. Kalles etter en vellykket oppdatering av dataene (api/oppdater.php).
 * Kontoen merkes før sendingen, så ingen får samme e-post to ganger. Feiler sendingen, kommer endringene med neste gang.
 * shortcut: leser alle kontofilene og sender høyst 200 per oppdatering, bytt til en kø ved flere tusen mottakere
 */
function r_varsle(string $mappe, ?int $na = null): int
{
    $na ??= time();
    // En e-post som ble forsinket, skal ikke komme om natta: den venter til kl. 07.
    if ((int) (new DateTimeImmutable('@' . $na))->setTimezone(new DateTimeZone('Europe/Oslo'))->format('G') < R_VARSEL_TIME) {
        return 0;
    }
    $sendt = $feil = 0;
    $logg = null;
    $hentet = json_decode((string) @file_get_contents("$mappe/meta.json"), true)['hentet'] ?? null;
    if (!is_string($hentet)) {
        return 0;
    }
    $hentLogg = static function () use (&$logg, $mappe): array {
        return $logg ??= r_varsel_logg($mappe);
    };
    v_folger($mappe, $hentet, $hentLogg);
    r_palogging_varsle($na);
    foreach (glob(rsti('kontoer', '*.json')) ?: [] as $fil) {
        $les = static fn(): ?array => r_uten_skadet(static fn() => r_konto(basename($fil, '.json')));
        $folgEpost = static fn(array $k): bool => ($k['folger']['varsler'] ?? []) !== [] && v_valg($k, 'folger', 'epost');
        $forfalt = static fn(?array $k): bool => $k !== null && ($k['folger']['kjort'] ?? 0) < r_varsel_frist($k['folger']['hyppighet'] ?? 'daglig', $na)
            && ($folgEpost($k) || v_ventende($k['id']) !== []);
        if (!$forfalt($les())) {
            continue;
        }
        r_laas();
        try {
            $k = $les(); // kan være endret mens vi ventet på låsen
            if (!$forfalt($k)) {
                continue;
            }
            $fra = $k['folger']['til'] ?? $hentet;
            $k['folger'] = ['til' => $hentet, 'kjort' => $na] + ($k['folger'] ?? []);
            r_lagre_konto($k);
            $venter = v_ventende($k['id'], true);
        } finally {
            r_laas_opp();
        }
        $folger = array_flip($k['folger']['varsler'] ?? []);
        $linjer = [];
        foreach ($folgEpost($k) ? $hentLogg() : [] as [$x, $n]) {
            if (strtotime($x['tid']) > strtotime($fra) && array_intersect_key($n, $folger) && !in_array(endringskategori($x), ENDRINGER_SKJULT, true)) {
                $linjer[] = $x;
            }
        }
        if ($linjer === [] && $venter === []) {
            continue;
        }
        try {
            r_send_epost($k['epost'], ...r_brev_varsel($linjer, r_avmeld_token($k['id']), array_map(static fn($x) => [...v_tekst($x, true), $x['lenke']], $venter)));
            $sendt++;
        } catch (Throwable $e) {
            r_feillogg('varsel feilet: ' . $e->getMessage());
            r_laas();
            $k = $les();
            if (isset($k['folger'])) {
                $k['folger']['til'] = $fra;
                r_lagre_konto($k);
                v_vent_igjen($k['id'], $venter);
            }
            r_laas_opp();
            $feil++;
        }
        if ($sendt >= 200 || $feil >= 3) {
            break;
        }
    }
    return $sendt;
}

/* ---------- tilbakemeldinger ---------- */

function r_tilbakemelding(): array
{
    $k = r_innlogget(false);
    $b = r_kropp();
    $tekst = r_tekst($b['tekst'] ?? '', 'tekst', R_TILBAKEMELDING_MAKS, true, true);
    $g = rk()['grenser'];
    r_grense('ip|' . r_ip(), (int) $g['ipPerTime']);
    if ($k !== null) {
        r_grense('tilbakemelding|' . $k['id'], (int) $g['epostPerTime']);
        r_laas_opp();
        r_tilbakemelding_videre($k['epost'], $tekst);
        return [200, ['sendt' => true]];
    }
    $epost = r_normal_epost($b['epost'] ?? null);
    $kid = r_konto_id($epost);
    r_grense('epost|' . $kid, (int) $g['epostPerTime'], (int) $g['epostMellomrom']);
    $token = r_token();
    r_lagre_lenke(r_hash($token), ['type' => 'tilbakemelding', 'konto' => $kid, 'opprettet' => time(), 'utloper' => time() + R_LENKE_BEHOLD,
        'brukt' => null, 'epost' => $epost, 'tekst' => $tekst]);
    r_laas_opp();
    if (!r_send_trygt(fn() => r_send_epost($epost, ...r_brev_bekreft($token)))) {
        r_laas();
        r_slett(rsti('lenker', r_hash($token) . '.json'));
        r_glem_forsok($kid);
        throw new RFeil(R_EPOST_FEILET, 503, 'epost');
    }
    return [202, ['bekreft' => true]];
}

/** Teksten i tilbakemeldingen står ikke i e-posten: den kunne ellers brukes til å sende hva som helst til hvem som helst.
 *  @return array{0:string,1:string} */
function r_brev_bekreft(string $token): array
{
    return ['Bekreft tilbakemeldingen din på tilganger.no',
        "Hei!\n\nDu, eller noen som skrev adressen din, har skrevet en tilbakemelding på tilganger.no.\n\nBekreft adressen, så sendes tilbakemeldingen:\n"
        . r_basis_url() . "#/tilbakemelding/$token\n\nLenken virker i 24 timer.\n\nKjenner du ikke til dette? Se bort fra e-posten. Da sendes ingenting, og adressen og teksten slettes.\n\n"
        . "Hilsen\ntilganger.no\n\n--\nDenne e-posten er sendt automatisk og kan ikke besvares.\n" . R_BUNNTEKST . "\n"];
}

/** @return array{0:string,1:string} */
function r_brev_tilbakemelding(string $fra, string $tekst): array
{
    return ['Tilbakemelding på tilganger.no', "Tilbakemelding fra $fra:\n\n$tekst\n\nSvar til: $fra\n\nHilsen\ntilganger.no\n\n--\n" . R_BUNNTEKST . "\n"];
}

function r_tilbakemelding_bekreft(): array
{
    $token = r_kropp()['token'] ?? null;
    $l = is_string($token) && preg_match('/^[A-Za-z0-9_-]{43}\z/', $token) ? r_lenke(r_hash($token)) : null;
    if ($l === null || $l['type'] !== 'tilbakemelding' || (int) $l['utloper'] < time()) {
        throw new RFeil('Lenken er brukt, utløpt eller ufullstendig. Er tilbakemeldingen ikke sendt, må du skrive den på nytt.', 404, 'ugyldig');
    }
    r_laas_opp();
    r_tilbakemelding_videre($l['epost'], $l['tekst']);
    r_laas();
    r_slett(rsti('lenker', r_hash($token) . '.json'));
    return [200, ['sendt' => true]];
}

function r_tilbakemelding_videre(string $fra, string $tekst): void
{
    $s = (array) rk()['skribenter'];
    $forste = array_key_first($s);
    $til = $forste === null ? (string) rk()['epost']['fra'] : (is_string($forste) ? $forste : (string) $s[$forste]);
    if (!r_send_trygt(fn() => r_send_epost($til, ...r_brev_tilbakemelding($fra, $tekst)))) {
        throw new RFeil(R_EPOST_FEILET, 503, 'epost');
    }
}

function r_lenke_send(): array
{
    $b = r_kropp();
    $epost = r_normal_epost($b['epost'] ?? null);
    $g = rk()['grenser'];
    r_grense('ip|' . r_ip(), (int) $g['ipPerTime']);
    return r_lenke_til($epost, ($b['til'] ?? null) === 'min-side' ? [] : null);
}

/** Lager og sender engangslenken. ekstra: innlogging til Min side, uten at det lages et arbeidsområde (og ev. en kobling). */
function r_lenke_til(string $epost, ?array $ekstra = null): array
{
    $g = rk()['grenser'];
    $kid = r_konto_id($epost);
    r_grense('epost|' . $kid, (int) $g['epostPerTime'], (int) $g['epostMellomrom']);
    $k = r_konto($kid);
    $type = $ekstra !== null ? 'konto' : ($k === null || ($k['arbeidsomrader'] ?? []) === [] ? 'ny' : 'inn');
    $token = r_token();
    $lenke = r_basis_url() . '#/roller/inn/' . $token;
    $data = ['type' => $type, 'konto' => $kid, 'opprettet' => time(), 'utloper' => time() + R_INN_LEVETID, 'brukt' => null] + ($ekstra ?? []);
    if ($k === null) {
        $data['epost'] = $epost; // slettes sammen med lenken etter 24 timer
    }
    r_lagre_lenke(r_hash($token), $data);
    r_laas_opp();
    if (!r_send_trygt(fn() => r_send_epost($epost, ...r_brev_innlogging($lenke, isset($ekstra['kobling']) ? 'bekreft' : $type)))) {
        // Feilen gjelder utsendingen (SMTP-tjeneren), ikke adressen: svaret er det samme for alle adresser, så det sier
        // ikke noe om hvem som har en konto. Lenken som ikke kom fram, slettes.
        r_laas();
        r_slett(rsti('lenker', r_hash($token) . '.json'));
        r_glem_forsok($kid);
        throw new RFeil(R_EPOST_FEILET, 503, 'epost');
    }
    return [202, ['melding' => 'Hvis adressen er gyldig, har vi sendt en lenke. Den virker i 30 minutter og kan brukes én gang.',
        'gyldigMinutter' => 30, 'ventSekunder' => (int) $g['epostMellomrom']]];
}

function r_lenke_bruk(): array
{
    $b = r_kropp();
    $token = $b['token'] ?? null;
    $ugyldig = fn() => throw new RFeil('Lenken er ufullstendig eller ugyldig. Den kan ha blitt kuttet av e-postprogrammet. Kopier hele lenken fra e-posten, eller be om en ny.', 404, 'ugyldig');
    if (!is_string($token) || !preg_match('/^[A-Za-z0-9_-]{43}\z/', $token)) {
        $ugyldig();
    }
    $hash = r_hash($token);
    $hent = function () use ($hash, $ugyldig): array {
        try {
            $l = r_lenke($hash);
        } catch (RFeil $e) {
            if ($e->kode !== 'skadet') {
                throw $e;
            }
            $l = null; // en endret lenkefil gir samme svar som en ukjent lenke (avvisningen står i feilloggen)
        }
        if ($l === null) {
            $ugyldig();
        }
        if ($l['brukt'] !== null) {
            throw new RFeil('Hver lenke kan bare brukes én gang. Logg inn med passordet ditt, eller be om en ny lenke.', 410, 'brukt', ['minSide' => $l['type'] === 'konto']);
        }
        if ((int) $l['utloper'] < time()) {
            throw new RFeil($l['type'] === 'invitasjon' ? 'Invitasjonen er utløpt. Be eieren sende den på nytt.'
                : 'Lenker på e-post virker i 30 minutter. Denne lenken er eldre enn det. Be om en ny lenke.', 410, 'utlopt', ['minSide' => $l['type'] === 'konto']);
        }
        return $l;
    };
    $l = $hent();
    $k = r_konto((string) $l['konto']);
    $bundet = isset($l['kobling']) && is_string($b['bind'] ?? null) && hash_equals($l['bind'], r_hash($b['bind']));
    // Lenken alene logger ikke inn: den er til for å velge passord. Unntakene er en innlogging hos en leverandør som
    // bekreftes, og en invitasjon til en konto som alt har en innlogging.
    $nyttPassord = null;
    if (!$bundet && !($l['type'] === 'invitasjon' && (isset($k['passord']) || ($k['koblinger'] ?? []) !== []))) {
        $epost = $k['epost'] ?? $l['epost'] ?? $ugyldig();
        if (!isset($b['passord'])) {
            return [200, ['velgPassord' => $epost, 'kallenavn' => $k['kallenavn'] ?? '']];
        }
        $p = r_passord_form(r_passord_nytt($b['passord'], $epost));
        r_tekst($b['kallenavn'] ?? '', 'kallenavn', 40); // en feil her skal ikke bruke opp lenken
        r_grense('passord-ip|' . r_ip(), 60);
        r_laas_opp(); // hashingen er treg med vilje
        $nyttPassord = password_hash($p, PASSWORD_DEFAULT);
        r_laas();
        $l = $hent(); // kan være brukt imens
    }
    $l['brukt'] = time();
    r_lagre_lenke($hash, $l);
    $k = r_konto((string) $l['konto']);
    $aid = null;
    if ($l['type'] === 'inn') {
        if ($k === null || ($k['arbeidsomrader'] ?? []) === []) {
            $ugyldig();
        }
    } elseif ($l['type'] === 'ny' || $l['type'] === 'konto') {
        if ($k === null) {
            if (!isset($l['epost'])) {
                $ugyldig();
            }
            $k = ['id' => (string) $l['konto'], 'epost' => (string) $l['epost'], 'opprettet' => time(), 'arbeidsomrader' => [], 'invitasjoner' => [], 'nokler' => []];
        }
        unset($l['epost']);
        r_lagre_lenke($hash, $l);
        if ($l['type'] === 'konto') {
            $k['minSide'] = true;
        }
        // Koblingen lages bare i nettleseren som startet innloggingen. Ellers kunne noen fått koblet sin konto til en annens adresse.
        if ($bundet) {
            r_koble($k, $l['kobling']);
        }
        if ($l['type'] === 'ny' && ($k['arbeidsomrader'] ?? []) === []) {
            $aid = r_ny_ws($k, 'Mitt arbeidsområde')['id'];
        }
    } elseif ($l['type'] === 'invitasjon') {
        $ws = r_ws((string) $l['arbeidsomrade']);
        if ($k === null || $ws === null) {
            $ugyldig();
        }
        $funnet = false;
        foreach ($ws['medlemmer'] as &$m) {
            if ($m['id'] === $l['medlem'] && $m['konto'] === $k['id'] && $m['godtatt'] === null && $m['invitasjonLenke'] === r_hash($token)) {
                $m['godtatt'] = time();
                $m['invitasjonUtloper'] = null;
                $m['invitasjonLenke'] = null;
                $funnet = true;
                $person = r_person($m);
            }
        }
        unset($m);
        if (!$funnet) {
            $ugyldig();
        }
        r_lagre_ws($ws);
        r_logg($ws, $person, 'redaktor.godtatt', $person, 'Ble redaktør.');
        $k['invitasjoner'] = array_values(array_diff($k['invitasjoner'] ?? [], [$ws['id']]));
        $k['arbeidsomrader'] = array_values(array_unique(array_merge($k['arbeidsomrader'] ?? [], [$ws['id']])));
        $aid = $ws['id'];
    } else {
        $ugyldig();
    }
    $varInne = isset($k['passord']) || $k['nokler'] !== [];
    if ($nyttPassord !== null && isset($b['kallenavn'])) {
        r_sett_kallenavn($k, $b);
    }
    if ($nyttPassord !== null) { // andre nettlesere logges ut, også når passordet er det samme som før
        foreach ($k['nokler'] as $h) {
            r_slett(rsti('nokler', "$h.json"));
        }
        $k['nokler'] = [];
        $k['passord'] = $nyttPassord;
        r_slett(rsti('grenser', r_hash('passord|' . $k['id']) . '.json'));
    }
    $nokkel = r_ny_nokkel($k);
    r_lagre_konto($k);
    if ($nyttPassord !== null && $varInne) {
        r_meld_endring($k['epost'], 'Du har valgt nytt passord. Andre nettlesere er logget ut.');
    }
    return [200, ['nokkel' => $nokkel, 'epost' => $k['epost'], 'kallenavn' => $k['kallenavn'] ?? '', 'arbeidsomrade' => $aid, 'minSide' => $l['type'] === 'konto']];
}

function r_logg_ut(): array
{
    $k = r_innlogget();
    r_slett(rsti('nokler', $k['_nokkel'] . '.json'));
    $k['nokler'] = array_values(array_diff($k['nokler'], [$k['_nokkel']]));
    unset($k['_nokkel']);
    r_lagre_konto($k);
    return [200, ['loggetUt' => true]];
}

/** «Slett konto»: fjerner personen som redaktør overalt og sletter kontoen. */
function r_konto_slett(): array
{
    $k = r_innlogget();
    $eierAv = [];
    foreach ($k['arbeidsomrader'] ?? [] as $aid) {
        $ws = r_ws($aid);
        if ($ws !== null && (r_medlem($ws, $k['id'])['rolle'] ?? '') === 'eier') {
            $eierAv[] = $ws['navn'];
        }
    }
    if ($eierAv !== []) {
        throw new RFeil('Du er eier av ' . r_sitat($eierAv) . '. Overfør eierskapet til en annen redaktør eller slett arbeidsområdet først.', 409, 'eier');
    }
    foreach (array_unique(array_merge($k['arbeidsomrader'] ?? [], $k['invitasjoner'] ?? [])) as $aid) {
        $ws = r_ws($aid);
        if ($ws === null) {
            continue;
        }
        foreach ($ws['medlemmer'] as $i => $m) {
            if ($m['konto'] === $k['id']) {
                if ($m['invitasjonLenke']) {
                    r_slett(rsti('lenker', $m['invitasjonLenke'] . '.json'));
                }
                unset($ws['medlemmer'][$i]);
                $ws['medlemmer'] = array_values($ws['medlemmer']);
                r_lagre_ws($ws);
                if ($m['godtatt'] !== null) {
                    r_logg($ws, r_person($m), 'redaktor.forlot', r_person($m), 'Fjernet e-postadressen sin. Endringer personen har gjort, står fortsatt i loggen.');
                }
                break;
            }
        }
    }
    $k['arbeidsomrader'] = [];
    $k['invitasjoner'] = [];
    r_slett_koblinger($k);
    unset($k['folger'], $k['varselvalg'], $k['nettlesere'], $k['kallenavn'], $k['passord'], $k['koblinger'], $k['minSide']);
    r_lagre_konto($k);
    r_konto_rydd($k['id']);
    return [200, ['slettet' => true]];
}

function r_ws_vis(string $aid): array
{
    $D = data();
    $nokkel = r_hode('X-Nokkel');
    if ($nokkel !== '') {
        $k = r_innlogget();
        $ws = r_flytt_og_lagre(r_ws_redaktor($aid, $k));
        if ((int) $ws['sistApnet'] < time() - 86400 || $ws['varslet'] !== null) {
            r_laas();
            $w = r_ws($aid);
            if ($w !== null) {
                $w['sistApnet'] = time();
                $w['varslet'] = null;
                r_skriv_ws($w);
            }
        }
        return [200, r_visning($D, r_uten_intern($ws), $ws['_meg'])];
    }
    $deling = r_hode('X-Delingslenke');
    if ($deling === '') {
        throw new RFeil('Du er ikke logget inn. Logg inn med e-post, eller bruk en delingslenke.', 401, 'ikke-innlogget');
    }
    $ws = r_ws_fra_deling($deling);
    if ($ws['id'] !== $aid) {
        throw new RFeil('Lenken er ufullstendig eller ugyldig.', 404, 'ugyldig');
    }
    return [200, r_visning($D, $ws, null)];
}

function r_redaktorer(string $aid, array $rest, string $m): array
{
    $k = r_innlogget();
    $n = count($rest);
    if ($n === 0) {
        r_metode($m, ['GET', 'POST']);
        if ($m === 'GET') {
            $ws = r_ws_redaktor($aid, $k);
            return [200, ['medlemmer' => array_map(fn($x) => r_medlemsvisning($x, $ws['_meg']), $ws['medlemmer'])]];
        }
        $ws = r_ws_redaktor($aid, $k, true);
        $meg = $ws['_meg'];
        $ws = r_uten_intern($ws);
        $b = r_kropp();
        $epost = r_normal_epost($b['epost'] ?? null);
        $kid = r_konto_id($epost);
        foreach ($ws['medlemmer'] as $x) {
            if ($x['konto'] === $kid) {
                throw new RFeil('Personen er allerede redaktør eller invitert.', 409, 'finnes');
            }
        }
        if (count($ws['medlemmer']) >= R_MAKS_MEDLEMMER) {
            throw new RFeil('Et arbeidsområde kan ha høyst ' . R_MAKS_MEDLEMMER . ' redaktører.', 409, 'grense');
        }
        $g = rk()['grenser'];
        r_grense('inv|' . $aid, (int) $g['invitasjonerPerTime']);
        r_grense('invkonto|' . $k['id'], (int) $g['invitasjonerPerKontoPerTime']);
        r_grense('epost|' . $kid, (int) $g['epostPerTime'], (int) $g['epostMellomrom']);
        $mal = r_konto($kid) ?? ['id' => $kid, 'epost' => $epost, 'opprettet' => time(), 'arbeidsomrader' => [], 'invitasjoner' => [], 'nokler' => []];
        $mal['invitasjoner'] = array_values(array_unique(array_merge($mal['invitasjoner'] ?? [], [$aid])));
        r_lagre_konto($mal);
        $nytt = ['id' => 'm' . bin2hex(random_bytes(6)), 'konto' => $kid, 'rolle' => 'redaktor', 'maskert' => r_masker($epost),
            'lagtTil' => time(), 'godtatt' => null, 'invitasjonUtloper' => null, 'invitasjonLenke' => null];
        $ws['medlemmer'][] = $nytt;
        $i = count($ws['medlemmer']) - 1;
        $sendt = r_inviter($ws, $i, $epost, $meg);
        v_arbeid($kid, 'invitasjon', $ws, r_person($meg));
        r_logg($ws, r_person($meg), 'redaktor.invitert', r_person($nytt), ($sendt ? 'Invitasjon sendt på e-post. Utløper ' : 'Invitasjonen er lagret, men e-posten kunne ikke sendes. Utløper ') . date('j.n.Y', time() + R_INVITASJON_LEVETID) . '.');
        return [201, ['medlem' => r_medlemsvisning($ws['medlemmer'][$i], $meg)] + ($sendt ? [] : ['epostFeilet' => true, 'melding' => R_INVITASJON_FEILET])];
    }
    $mid = $rest[0];
    $ws = r_ws_redaktor($aid, $k);
    $meg = $ws['_meg'];
    $ws = r_uten_intern($ws);
    $i = null;
    foreach ($ws['medlemmer'] as $j => $x) {
        if ($x['id'] === $mid) {
            $i = $j;
        }
    }
    if ($i === null) {
        throw new RFeil('Fant ikke redaktøren.', 404, 'ikke-funnet');
    }
    $mal = $ws['medlemmer'][$i];
    if ($n === 2 && $rest[1] === 'send') {
        r_metode($m, ['POST']);
        if ($meg['rolle'] !== 'eier') {
            throw new RFeil('Bare eieren kan gjøre dette.', 403, 'ikke-eier');
        }
        if ($mal['godtatt'] !== null) {
            throw new RFeil('Redaktøren har allerede godtatt invitasjonen.', 409, 'godtatt');
        }
        $kt = r_konto($mal['konto']) ?? throw new RFeil('Fant ikke redaktøren.', 404, 'ikke-funnet');
        $g = rk()['grenser'];
        r_grense('inv|' . $aid, (int) $g['invitasjonerPerTime']);
        r_grense('invkonto|' . $k['id'], (int) $g['invitasjonerPerKontoPerTime']);
        r_grense('epost|' . $kt['id'], (int) $g['epostPerTime'], (int) $g['epostMellomrom']);
        $sendt = r_inviter($ws, $i, $kt['epost'], $meg);
        v_arbeid($kt['id'], 'invitasjon', $ws, r_person($meg));
        r_logg($ws, r_person($meg), 'redaktor.sendt', r_person($mal), ($sendt ? '' : 'E-posten kunne ikke sendes. ') . 'Utløper ' . date('j.n.Y', time() + R_INVITASJON_LEVETID) . '.');
        return [200, ['medlem' => r_medlemsvisning($ws['medlemmer'][$i], $meg)] + ($sendt ? [] : ['epostFeilet' => true, 'melding' => R_INVITASJON_FEILET])];
    }
    if ($n !== 1) {
        throw new RFeil('Ukjent rute.', 404, 'rute');
    }
    r_metode($m, ['DELETE']);
    $selv = $mal['id'] === $meg['id'];
    if (!$selv && $meg['rolle'] !== 'eier') {
        throw new RFeil('Bare eieren kan legge til og fjerne redaktører.', 403, 'ikke-eier');
    }
    if ($mal['rolle'] === 'eier') {
        throw new RFeil('Et arbeidsområde må alltid ha minst én redaktør og en eier. Overfør eierskapet først, eller slett hele arbeidsområdet under Innstillinger.', 409, 'siste-redaktor');
    }
    if ($mal['invitasjonLenke']) {
        r_slett(rsti('lenker', $mal['invitasjonLenke'] . '.json'));
    }
    unset($ws['medlemmer'][$i]);
    $ws['medlemmer'] = array_values($ws['medlemmer']);
    r_lagre_ws($ws);
    if (!$selv && $mal['godtatt'] !== null) {
        v_arbeid($mal['konto'], 'fjernet', $ws, r_person($meg));
    }
    $kt = r_konto($mal['konto']);
    if ($kt !== null) {
        $kt['arbeidsomrader'] = array_values(array_diff($kt['arbeidsomrader'] ?? [], [$aid]));
        $kt['invitasjoner'] = array_values(array_diff($kt['invitasjoner'] ?? [], [$aid]));
        r_lagre_konto($kt);
        r_konto_rydd($kt['id']);
    }
    if ($selv) {
        r_logg($ws, r_person($meg), 'redaktor.forlot', r_person($mal), 'Endringer personen har gjort, står fortsatt i loggen.');
    } elseif ($mal['godtatt'] === null) {
        r_logg($ws, r_person($meg), 'redaktor.trukket', r_person($mal), 'Invitasjonslenken virker ikke lenger.');
    } else {
        r_logg($ws, r_person($meg), 'redaktor.fjernet', r_person($mal), 'Personen kan ikke lenger endre. Har personen delingslenken, kan hen fortsatt lese.');
    }
    return [200, ['fjernet' => true]];
}

/** Lagrer invitasjonen og sender den. Gir false hvis e-posten ikke kunne sendes (invitasjonen er lagret likevel). */
function r_inviter(array &$ws, int $i, string $epost, array $meg): bool
{
    $m = &$ws['medlemmer'][$i];
    if ($m['invitasjonLenke']) {
        r_slett(rsti('lenker', $m['invitasjonLenke'] . '.json'));
    }
    $token = r_token();
    $lenke = r_basis_url() . '#/roller/inn/' . $token;
    $m['invitasjonLenke'] = r_hash($token);
    $m['invitasjonUtloper'] = time() + R_INVITASJON_LEVETID;
    $m['lagtTil'] = time();
    r_lagre_lenke(r_hash($token), ['type' => 'invitasjon', 'konto' => $m['konto'], 'arbeidsomrade' => $ws['id'],
        'medlem' => $m['id'], 'opprettet' => time(), 'utloper' => $m['invitasjonUtloper'], 'brukt' => null]);
    unset($m);
    r_lagre_ws($ws);
    r_laas_opp();
    $sendt = r_send_trygt(fn() => r_send_epost($epost, ...r_brev_invitasjon($lenke, $ws['navn'], r_person_vis(r_person($meg)))));
    r_laas();
    if (!$sendt) {
        r_glem_forsok($ws['medlemmer'][$i]['konto']);
    }
    if (r_ws($ws['id']) === null) {
        throw new RFeil('Arbeidsområdet er slettet.', 404, 'ikke-funnet'); // slettet mens e-posten ble sendt: ingen ny logg
    }
    return $sendt;
}

function r_eier_overfor(string $aid): array
{
    $k = r_innlogget();
    $ws = r_ws_redaktor($aid, $k, true);
    $meg = $ws['_meg'];
    $ws = r_uten_intern($ws);
    $b = r_kropp();
    $mid = $b['medlem'] ?? null;
    $ny = null;
    foreach ($ws['medlemmer'] as $x) {
        if ($x['id'] === $mid && $x['godtatt'] !== null && $x['id'] !== $meg['id']) {
            $ny = $x;
        }
    }
    if ($ny === null) {
        throw new RFeil('Velg en redaktør som har godtatt invitasjonen.', 400, 'medlem');
    }
    foreach ($ws['medlemmer'] as &$x) {
        $x['rolle'] = $x['id'] === $ny['id'] ? 'eier' : ($x['id'] === $meg['id'] ? 'redaktor' : $x['rolle']);
    }
    unset($x);
    r_lagre_ws($ws);
    r_logg($ws, r_person($meg), 'eier.overfort', r_person($ny), 'Ny eier av arbeidsområdet.');
    v_arbeid($ny['konto'], 'ny-eier', $ws, r_person($meg));
    return [200, ['medlemmer' => array_map(fn($x) => r_medlemsvisning($x, $meg), $ws['medlemmer'])]];
}

/* ---------- roller ---------- */

function r_finn(array $liste, string $id): ?int
{
    foreach ($liste as $i => $x) {
        if ($x['id'] === $id) {
            return $i;
        }
    }
    return null;
}

function r_unikt_navn(array $liste, string $navn, ?string $unntak, string $hva): void
{
    foreach ($liste as $x) {
        if ($x['id'] !== $unntak && mb_strtolower($x['navn']) === mb_strtolower($navn)) {
            throw new RFeil("Det finnes allerede $hva med navnet «{$navn}».", 409, 'navn');
        }
    }
}

/** 409 når rollen eller pakken er endret siden klienten leste den. Eldre klienter sender ikke «endret». */
function r_sjekk_uendret(array $b, array $gammel, string $hva): void
{
    if (isset($b['endret']) && $b['endret'] !== r_iso($gammel['endret'])) {
        throw new RFeil("$hva er endret et annet sted etter at du åpnet den. Endringen din er ikke lagret. Last siden på nytt og gjør den igjen.", 409, 'endret-annet-sted');
    }
}

/** Nytt «endret»: alltid senere enn forrige, også ved to lagringer i samme sekund (se r_sjekk_uendret). */
function r_ny_endret(array $gammel): int
{
    return max(time(), (int) $gammel['endret'] + 1);
}

/** Bygger/oppdaterer en rolle fra kroppen. Felt som ikke sendes, beholdes (PUT er delvis oppdatering). */
function r_rolle_fra(array $D, array $ws, array $b, ?array $gammel): array
{
    $r = ($gammel ?? ['navn' => '', 'behov' => '', 'ansvarlig' => '', 'pakker' => [], 'altinnRoller' => [], 'skreddersydde' => []]) + ['enkelttilganger' => []];
    if ($gammel === null || array_key_exists('navn', $b)) {
        $r['navn'] = r_tekst($b['navn'] ?? '', 'navn', R_NAVN_MAKS, true);
    }
    if (array_key_exists('behov', $b)) {
        $r['behov'] = r_tekst($b['behov'], 'behov', R_TEKST_MAKS, false, true);
    }
    if (array_key_exists('ansvarlig', $b)) {
        $r['ansvarlig'] = r_tekst($b['ansvarlig'], 'ansvarlig', R_NAVN_MAKS);
    }
    if (array_key_exists('pakker', $b)) {
        $r['pakker'] = r_valider_ider($D, $b['pakker'], 'pakker', R_MAKS_PAKKER_I_ROLLE, 'pakke', $gammel['pakker'] ?? []);
    }
    if (array_key_exists('altinnRoller', $b)) {
        $r['altinnRoller'] = r_valider_ider($D, $b['altinnRoller'], 'altinnRoller', R_MAKS_ALTINNROLLER_I_ROLLE, 'rolle', $gammel['altinnRoller'] ?? []);
    }
    if (array_key_exists('skreddersydde', $b)) {
        $ider = [];
        foreach (r_liste($b['skreddersydde'], 'skreddersydde', R_MAKS_SKR_I_ROLLE) as $sid) {
            if (!is_string($sid) || r_finn($ws['pakker'], $sid) === null) {
                throw new RFeil('Fant ikke den skreddersydde pakken.', 400, 'felt', ['felt' => 'skreddersydde']);
            }
            $ider[$sid] = true;
        }
        $r['skreddersydde'] = array_keys($ider);
    }
    if (array_key_exists('enkelttilganger', $b)) {
        $r['enkelttilganger'] = r_valider_enkelttilganger($D, $b['enkelttilganger'], $gammel['enkelttilganger'] ?? []);
    }
    return $r;
}

function r_rolle_endringer(array $D, array $ws, array $f, array $t): string
{
    $deler = [];
    $navnP = fn($id) => $D['pakker'][$id]['navn'] ?? $id;
    $navnR = fn($id) => $D['roller'][$id]['navn'] ?? $id;
    $skr = array_column($ws['pakker'], 'navn', 'id');
    $navnS = fn($id) => $skr[$id] ?? $id;
    foreach ([['pakker', 'tilgangspakken', 'tilgangspakkene', $navnP], ['altinnRoller', 'rollen', 'rollene', $navnR],
        ['skreddersydde', 'den skreddersydde pakken', 'de skreddersydde pakkene', $navnS]] as [$felt, $en, $flere, $nf]) {
        $lagt = array_values(array_diff($t[$felt], $f[$felt]));
        $fjernet = array_values(array_diff($f[$felt], $t[$felt]));
        if ($lagt) {
            $deler[] = 'La til ' . (count($lagt) > 1 ? $flere : $en) . ' ' . r_sitat(array_map($nf, $lagt));
        }
        if ($fjernet) {
            $deler[] = 'Fjernet ' . (count($fjernet) > 1 ? $flere : $en) . ' ' . r_sitat(array_map($nf, $fjernet));
        }
    }
    $navnT = fn($id) => $D['tjenester'][$id]['tittel'] ?? $id;
    $fe = array_column($f['enkelttilganger'] ?? [], 'handlinger', 'tjeneste');
    $te = array_column($t['enkelttilganger'] ?? [], 'handlinger', 'tjeneste');
    $lagt = array_keys(array_diff_key($te, $fe));
    $fjernet = array_keys(array_diff_key($fe, $te));
    if ($lagt) {
        $deler[] = 'La til ' . (count($lagt) > 1 ? 'enkelttilgangene ' : 'enkelttilgangen ') . r_sitat(array_map($navnT, $lagt));
    }
    if ($fjernet) {
        $deler[] = 'Fjernet ' . (count($fjernet) > 1 ? 'enkelttilgangene ' : 'enkelttilgangen ') . r_sitat(array_map($navnT, $fjernet));
    }
    $endretH = array_keys(array_filter(array_intersect_key($te, $fe), fn($h, $id) => $h !== $fe[$id], ARRAY_FILTER_USE_BOTH));
    if ($endretH) {
        $deler[] = 'Endret handlinger for ' . r_sitat(array_map($navnT, $endretH));
    }
    if ($f['navn'] !== $t['navn']) {
        $deler[] = "Nytt navn (var «{$f['navn']}»)";
    }
    if ($f['behov'] !== $t['behov']) {
        $deler[] = 'Endret tjenestelig behov';
    }
    if ($f['ansvarlig'] !== $t['ansvarlig']) {
        $deler[] = 'Endret ansvarlig';
    }
    return $deler === [] ? 'Ingen endringer i innholdet.' : implode('. ', $deler) . '.';
}

function r_rolle_innhold(array $D, array $ws, array $r): string
{
    $deler = [];
    if ($r['pakker']) {
        $deler[] = (count($r['pakker']) > 1 ? 'tilgangspakkene ' : 'tilgangspakken ') . r_sitat(array_map(fn($id) => $D['pakker'][$id]['navn'] ?? $id, $r['pakker']));
    }
    if ($r['altinnRoller']) {
        $deler[] = (count($r['altinnRoller']) > 1 ? 'rollene ' : 'rollen ') . r_sitat(array_map(fn($id) => $D['roller'][$id]['navn'] ?? $id, $r['altinnRoller']));
    }
    if ($r['skreddersydde']) {
        $skr = array_column($ws['pakker'], 'navn', 'id');
        $deler[] = (count($r['skreddersydde']) > 1 ? 'de skreddersydde pakkene ' : 'den skreddersydde pakken ') . r_sitat(array_map(fn($id) => $skr[$id] ?? $id, $r['skreddersydde']));
    }
    if ($r['enkelttilganger'] ?? []) {
        $deler[] = (count($r['enkelttilganger']) > 1 ? 'enkelttilgangene ' : 'enkelttilgangen ')
            . r_sitat(array_map(fn($e) => $D['tjenester'][$e['tjeneste']]['tittel'] ?? $e['tjeneste'], $r['enkelttilganger']));
    }
    return $deler === [] ? 'Tom tilgangsprofil.' : ucfirst(implode(' og ', $deler)) . '.';
}

function r_roller_rute(string $aid, array $rest, string $m, bool $hode): array
{
    $n = count($rest);
    $D = data();
    if ($n === 2 && $rest[1] === 'samlet') {
        r_metode($m, ['GET']);
        $ws = r_hode('X-Nokkel') !== '' ? r_uten_intern(r_ws_redaktor($aid, r_innlogget())) : r_ws_fra_deling(r_hode('X-Delingslenke'));
        if ($ws['id'] !== $aid) {
            throw new RFeil('Lenken er ufullstendig eller ugyldig.', 404, 'ugyldig');
        }
        $i = r_finn($ws['roller'], $rest[0]) ?? throw new RFeil('Fant ikke tilgangsprofilen.', 404, 'ikke-funnet');
        $ws = r_fjern_utgatte($ws);
        $r = $ws['roller'][$i];
        $sam = r_samlet($D, $ws, $r);
        $format = param('format');
        if (!in_array($format, ['', 'json', 'integrasjon', 'csv', 'archimate'], true)) {
            throw new RFeil('Ugyldig format. Bruk json, integrasjon, csv eller archimate.', 400, 'format');
        }
        if (r_eksport($D, $ws, $r, $sam, $format, $hode)) {
            return [0, []];
        }
        return [200, ['rolle' => ['id' => $r['id'], 'navn' => $r['navn'], 'behov' => $r['behov'], 'ansvarlig' => $r['ansvarlig'],
            'enkelttilganger' => $r['enkelttilganger'] ?? []],
            'merknad' => R_MERKNAD, 'handlingsnavn' => array_intersect_key($D['meta']['handlinger'] ?? [],
                array_flip(array_merge([], ...array_map(fn($t) => $t['handlinger'], $sam['tilganger']))))] + $sam];
    }
    $k = r_innlogget();
    $ws = r_flytt_og_lagre(r_ws_redaktor($aid, $k)); // Hovedadministrator og vergemål: flyttet til pakker, med logglinje
    $meg = $ws['_meg'];
    $ws = r_fjern_utgatte(r_uten_intern($ws)); // utfasede valg lagres ikke igjen
    if ($n === 0) {
        r_metode($m, ['POST']);
        if (count($ws['roller']) >= R_MAKS_ROLLER) {
            throw new RFeil('Et arbeidsområde kan ha høyst ' . R_MAKS_ROLLER . ' tilgangsprofiler.', 409, 'grense');
        }
        $r = r_rolle_fra($D, $ws, r_kropp(), null);
        r_unikt_navn($ws['roller'], $r['navn'], null, 'en tilgangsprofil');
        $r = ['id' => 'r' . bin2hex(random_bytes(6))] + $r + ['opprettet' => time(), 'endret' => time(), 'endretAv' => r_person($meg)];
        $ws['roller'][] = $r;
        r_lagre_ws($ws);
        r_logg($ws, r_person($meg), 'rolle.opprettet', $r['navn'], r_rolle_innhold($D, $ws, $r));
        return [201, ['rolle' => $r['id']] + r_visning($D, $ws, $meg)];
    }
    if ($n !== 1) {
        throw new RFeil('Ukjent rute.', 404, 'rute');
    }
    r_metode($m, ['PUT', 'DELETE']);
    $i = r_finn($ws['roller'], $rest[0]) ?? throw new RFeil('Fant ikke tilgangsprofilen.', 404, 'ikke-funnet');
    $gammel = $ws['roller'][$i];
    if ($m === 'DELETE') {
        array_splice($ws['roller'], $i, 1);
        r_lagre_ws($ws);
        $skr = array_column($ws['pakker'], 'navn', 'id');
        $beholdt = array_map(fn($id) => $skr[$id] ?? $id, $gammel['skreddersydde']);
        r_logg($ws, r_person($meg), 'rolle.slettet', $gammel['navn'], $beholdt ? 'De skreddersydde pakkene ' . r_sitat($beholdt) . ' er beholdt.' : 'Tilgangsprofilen er fjernet.');
        return [200, r_visning($D, $ws, $meg)];
    }
    $b = r_kropp();
    r_sjekk_uendret($b, $gammel, 'Tilgangsprofilen');
    $r = r_rolle_fra($D, $ws, $b, $gammel);
    r_unikt_navn($ws['roller'], $r['navn'], $gammel['id'], 'en tilgangsprofil');
    $r['endret'] = r_ny_endret($gammel);
    $r['endretAv'] = r_person($meg);
    $ws['roller'][$i] = $r;
    r_lagre_ws($ws);
    r_logg($ws, r_person($meg), 'rolle.endret', $r['navn'], r_rolle_endringer($D, $ws, $gammel, $r));
    return [200, r_visning($D, $ws, $meg)];
}

/* ---------- skreddersydde pakker ---------- */

function r_pakker_rute(string $aid, array $rest, string $m): array
{
    $n = count($rest);
    $D = data();
    $k = r_innlogget();
    $ws = r_flytt_og_lagre(r_ws_redaktor($aid, $k)); // Hovedadministrator og vergemål: flyttet til pakker, med logglinje
    $meg = $ws['_meg'];
    $ws = r_fjern_utgatte(r_uten_intern($ws)); // utfasede valg lagres ikke igjen
    if ($n === 0) {
        r_metode($m, ['POST']);
        $b = r_kropp();
        if (count($ws['pakker']) >= R_MAKS_PAKKER) {
            throw new RFeil('Et arbeidsområde kan ha høyst ' . R_MAKS_PAKKER . ' skreddersydde pakker.', 409, 'grense');
        }
        // En skreddersydd pakke lages én gang for arbeidsområdet og kan brukes i alle roller. Med forRolle
        // («Ny skreddersydd pakke for denne rollen») legges den samtidig til den rollen.
        $fr = $b['forRolle'] ?? null;
        if ($fr !== null && $fr !== '' && !is_string($fr)) {
            throw new RFeil('forRolle må være id-en til en tilgangsprofil.', 400, 'felt', ['felt' => 'forRolle']);
        }
        $ri = null;
        if (is_string($fr) && $fr !== '') {
            $ri = r_finn($ws['roller'], $fr);
            if ($ri === null) {
                throw new RFeil('Fant ikke tilgangsprofilen pakken skulle legges til (forRolle).', 400, 'felt', ['felt' => 'forRolle']);
            }
            if (count($ws['roller'][$ri]['skreddersydde']) >= R_MAKS_SKR_I_ROLLE) {
                throw new RFeil('Tilgangsprofilen har allerede så mange skreddersydde pakker som er tillatt.', 409, 'grense');
            }
        }
        $navn = r_tekst($b['navn'] ?? '', 'navn', R_NAVN_MAKS, true);
        r_unikt_navn($ws['pakker'], $navn, null, 'en skreddersydd pakke');
        $t = r_valider_tilganger($D, $b['tilganger'] ?? null, []);
        if ($t === []) {
            throw new RFeil('Pakken må ha minst én tilgang.', 400, 'felt', ['felt' => 'tilganger']);
        }
        $s = ['id' => 'p' . bin2hex(random_bytes(6)), 'navn' => $navn, 'beskrivelse' => r_tekst($b['beskrivelse'] ?? '', 'beskrivelse', R_TEKST_MAKS, false, true),
            'lagetFor' => $ri === null ? null : $ws['roller'][$ri]['id'], 'tilganger' => $t, 'opprettet' => time(), 'endret' => time(), 'endretAv' => r_person($meg)];
        $ws['pakker'][] = $s;
        if ($ri !== null) {
            $ws['roller'][$ri]['skreddersydde'][] = $s['id'];
            $ws['roller'][$ri]['endret'] = r_ny_endret($ws['roller'][$ri]);
            $ws['roller'][$ri]['endretAv'] = r_person($meg);
        }
        r_lagre_ws($ws);
        $a = r_pakke_antall($D, $s);
        $hvor = $ri === null ? 'Felles for arbeidsområdet, ikke lagt til noen tilgangsprofil ennå.' : "Laget for tilgangsprofilen {$ws['roller'][$ri]['navn']}.";
        r_logg($ws, r_person($meg), 'pakke.opprettet', $navn, "$hvor {$a['tjenester']} tjenester, {$a['tilganger']} tilganger.");
        if ($ri !== null) {
            r_logg($ws, r_person($meg), 'rolle.endret', $ws['roller'][$ri]['navn'], "La til den skreddersydde pakken «{$navn}».");
        }
        return [201, ['pakke' => $s['id']] + r_visning($D, $ws, $meg)];
    }
    if ($n !== 1) {
        throw new RFeil('Ukjent rute.', 404, 'rute');
    }
    r_metode($m, ['PUT', 'DELETE']);
    $i = r_finn($ws['pakker'], $rest[0]) ?? throw new RFeil('Fant ikke den skreddersydde pakken.', 404, 'ikke-funnet');
    $gammel = $ws['pakker'][$i];
    $bruker = array_values(array_filter($ws['roller'], fn($r) => in_array($gammel['id'], $r['skreddersydde'], true)));
    if ($m === 'DELETE') {
        array_splice($ws['pakker'], $i, 1);
        foreach ($ws['roller'] as &$r) {
            $r['skreddersydde'] = array_values(array_diff($r['skreddersydde'], [$gammel['id']]));
        }
        unset($r);
        r_lagre_ws($ws);
        r_logg($ws, r_person($meg), 'pakke.slettet', $gammel['navn'], $bruker
            ? 'Fjernet fra ' . (count($bruker) > 1 ? 'tilgangsprofilene ' : 'tilgangsprofilen ') . r_sitat(array_column($bruker, 'navn')) . '.' : 'Pakken var ikke i bruk.');
        return [200, r_visning($D, $ws, $meg)];
    }
    $b = r_kropp();
    r_sjekk_uendret($b, $gammel, 'Pakken');
    $s = $gammel;
    if (array_key_exists('navn', $b)) {
        $s['navn'] = r_tekst($b['navn'], 'navn', R_NAVN_MAKS, true);
        r_unikt_navn($ws['pakker'], $s['navn'], $s['id'], 'en skreddersydd pakke');
    }
    if (array_key_exists('beskrivelse', $b)) {
        $s['beskrivelse'] = r_tekst($b['beskrivelse'], 'beskrivelse', R_TEKST_MAKS, false, true);
    }
    if (array_key_exists('tilganger', $b)) {
        $s['tilganger'] = r_valider_tilganger($D, $b['tilganger'], $gammel['tilganger']);
        if ($s['tilganger'] === []) {
            throw new RFeil('Pakken må ha minst én tilgang.', 400, 'felt', ['felt' => 'tilganger']);
        }
    }
    $s['endret'] = r_ny_endret($gammel);
    $s['endretAv'] = r_person($meg);
    $ws['pakker'][$i] = $s;
    r_lagre_ws($ws);
    r_logg($ws, r_person($meg), 'pakke.endret', $s['navn'], r_pakke_endringer($D, $gammel, $s, count($bruker)));
    return [200, r_visning($D, $ws, $meg)];
}

/** Loggtekst for endret skreddersydd pakke. */
function r_pakke_endringer(array $D, array $gammel, array $s, int $antRoller): string
{
    $deler = [];
    $fn = fn($l) => array_map(fn($t) => $t['tjeneste'] . '|' . $t['kilde'] . '|' . implode(',', $t['handlinger']), $l);
    $tittel = fn($tid) => $D['tjenester'][$tid]['tittel'] ?? $tid;
    $lagt = array_diff(array_column($s['tilganger'], 'tjeneste'), array_column($gammel['tilganger'], 'tjeneste'));
    $fjernet = array_diff(array_column($gammel['tilganger'], 'tjeneste'), array_column($s['tilganger'], 'tjeneste'));
    if ($lagt) {
        $deler[] = 'La til ' . r_sitat(array_map($tittel, array_values(array_unique($lagt))));
    }
    if ($fjernet) {
        $deler[] = 'Fjernet ' . r_sitat(array_map($tittel, array_values(array_unique($fjernet))));
    }
    if (!$lagt && !$fjernet && $fn($s['tilganger']) !== $fn($gammel['tilganger'])) {
        $deler[] = 'Endret handlinger';
    }
    if ($s['navn'] !== $gammel['navn']) {
        $deler[] = "Nytt navn (var «{$gammel['navn']}»)";
    }
    if ($s['beskrivelse'] !== $gammel['beskrivelse']) {
        $deler[] = 'Endret beskrivelse';
    }
    $tekst = ($deler ? implode('. ', $deler) . '.' : 'Ingen endringer i innholdet.') . ' Gjelder ' . $antRoller . ($antRoller === 1 ? ' tilgangsprofil.' : ' tilgangsprofiler.');
    return $tekst;
}
