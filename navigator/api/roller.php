<?php
/**
 * Navigatøren – Egne roller og skreddersydde tilgangspakker (lagring og API).
 * Lastes av api/index.php og kan ikke kjøres direkte.
 *
 * Rollene er ikke roller i Altinn, men lister for den enkelte bruker, som f.eks. kan brukes ved oppsett av
 * integrasjoner eller manuell tilgangsstyring. Skreddersydde pakker finnes ikke i Altinn i dag.
 *
 * Lagring: JSON-filer i en egen skrivbar mappe (standard ../lagring, sperret med .htaccess og i router.php;
 * anbefalt utenfor webroten i produksjon, se konfig/roller.php.eksempel):
 *   kontoer/<hmac(e-post)>.json   e-postadressen (det eneste stedet den lagres), arbeidsområder, nøkkel-hasher   [kryptert]
 *   arbeidsomrader/<aid>.json     navn, medlemmer (intern konto-id + maskert adresse), roller, skreddersydde pakker [kryptert]
 *   logg/<aid>.json               endringslogg (12 måneder)                                                       [kryptert]
 *   nokler/<sha256>.json          innlogging i en nettleser (nøkkelen selv lagres ikke)
 *   lenker/<sha256>.json          engangslenker (innlogging 30 min, invitasjon 7 dager; slettes etter 24 t / ved utløp) [kryptert]
 *   grenser/<sha256>.json         rate-begrensning
 *   .hemmelighet                  serverhemmelighet (HMAC) hvis den ikke står i konfig
 *   .hovednokkel-utvikling        bare i utvikling, når ingen hovednøkkel er satt opp (aldri i drift)
 *   .hovednokkel-id               id-en til hovednøkkelen lagringen sist ble skrevet med (ikke nøkkelen; se r_hovednokkel_kontroll)
 *   epost.logg                    bare i utvikling (epost.metode = logg)
 * Alle skrivinger skjer under én fillås (.laas) og atomisk (tmp med rettighet 0600, fsync, rename).
 *
 * Kryptering på disken (libsodium, XChaCha20-Poly1305 med tilleggsdata, se «kryptering på disken» under og README):
 *   Hvert arbeidsområde har sin egen tilfeldige datanøkkel (32 byte). Innholdet og endringsloggen krypteres med den.
 *   Datanøkkelen ligger i arbeidsområdets fil, pakket (kryptert) to ganger: med en nøkkel avledet av hovednøkkelen
 *   (konfig 'hovednokkel' eller miljøvariabelen DATANAVIGATOR_HOVEDNOKKEL, aldri i lagringsmappa), og med en nøkkel
 *   avledet av delingslenken, så delingslenken alene låser opp lesevisningen. Kontoer og lenker krypteres med en
 *   nøkkel avledet av hovednøkkelen. Tilleggsdataene binder hver fil til sin type og sitt filnavn, så en fil som er
 *   endret, byttet ut eller flyttet, avvises. Ukrypterte filer fra før krypteringen leses bare når 'godtaUkryptert'
 *   er satt til true (standard er false), og krypteres da ved neste lagring; ellers krypteres de med
 *   verktoy/roller-krypter.php migrer. Fornyes delingslenken, får arbeidsområdet også en ny datanøkkel, så den gamle
 *   lenken ikke låser opp noe som lagres etterpå. Med feil hovednøkkel skrives ingenting (r_hovednokkel_kontroll).
 *
 * Ruter (alle svar har Cache-Control: no-store; skriveoperasjoner krever JSON-kropp og nøkkel i X-Nokkel):
 *   POST   /api/konto/lenke                        {epost}  → 202 (likt svar om adressen finnes eller ikke)
 *   POST   /api/konto/inn                          {token}  → {nokkel, maskert, arbeidsomrade}
 *   GET    /api/konto                              → maskert adresse og arbeidsområdene
 *   POST   /api/konto/ut                           glem denne nettleseren
 *   DELETE /api/konto                              fjern min e-postadresse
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
 *   PUT    /api/arbeidsomrade/{aid}/roller/{rid}   (felt som sendes, erstattes)
 *   DELETE /api/arbeidsomrade/{aid}/roller/{rid}
 *   GET    /api/arbeidsomrade/{aid}/roller/{rid}/samlet?format=json|integrasjon|csv|archimate
 *   POST   /api/arbeidsomrade/{aid}/pakker         {navn, beskrivelse, tilganger:[{tjeneste, handlinger, kilde}], forRolle?}
 *                                                  kilde = pakke:<id> eller enkelttilgang. Altinn-roller (rolle:<id>) er utfaset
 *                                                  som kilde: nye avvises med 400, men de som alt står i en lagret pakke beholdes.
 *                                                  forRolle er valgfri: uten den lages pakken felles for arbeidsområdet
 *                                                  (lagetFor = null, brukesI = []); med den legges pakken også til rollen.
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

const R_INN_LEVETID = 1800;              // innloggingslenke: 30 min
const R_INVITASJON_LEVETID = 7 * 86400;   // invitasjon: 7 dager
const R_LENKE_BEHOLD = 86400;             // brukte/utløpte innloggingslenker slettes etter 24 t
const R_INVITASJON_BEHOLD = 30 * 86400;   // utløpte invitasjoner fjernes 30 dager etter utløp
const R_NOKKEL_LEVETID = 365 * 86400;     // innlogging i nettleseren: 12 mnd uten bruk
const R_LOGG_BEHOLD = 365 * 86400;        // endringslogg: 12 mnd
const R_LOGG_MAKS = 5000;
const R_INAKTIV = 730 * 86400;            // 24 mnd uten åpning → varsel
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
const R_HANDLINGSREKKEFOLGE = ['instantiate', 'read', 'write', 'complete', 'confirm', 'sign', 'delete', 'subscribe', 'access', 'scopeaccess'];
const R_MERKNAD = 'Rollen er ikke en teknisk rolle i Altinn, men en liste for den enkelte bruker, som for eksempel kan benyttes ved oppsett av integrasjoner eller manuell tilgangsstyring. obs: Ikke en funksjon i Altinn.';
const R_BUNNTEKST = 'Navigatøren er et privat initiativ uten tilknytning til Altinn eller Digitaliseringsdirektoratet.';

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
        'basisUrl' => '',
        'utvikling' => false,
        'hemmelighet' => '',
        // Hovednøkkelen (32 byte, base64 eller heks). Miljøvariabelen DATANAVIGATOR_HOVEDNOKKEL går foran.
        'hovednokkel' => '',
        // Tidligere hovednøkler som fortsatt kan låse opp (under nøkkelrotasjon). Nye lagringer bruker alltid 'hovednokkel'.
        'tidligereHovednokler' => [],
        // Ukrypterte filer fra før krypteringen: avvises som endrede filer (false), eller leses og krypteres ved neste
        // lagring (true, bare under en overgang fra en eldre utgave; kjør heller roller-krypter.php migrer).
        'godtaUkryptert' => false,
        'epost' => [
            'metode' => 'logg', // logg | mail | smtp
            'fra' => 'ikke-svar@localhost',
            'fraNavn' => 'Navigatøren',
            'smtp' => ['vert' => '', 'port' => 587, 'kryptering' => 'tls', 'bruker' => '', 'passord' => '', 'tidsavbrudd' => 15],
        ],
        'grenser' => ['epostMellomrom' => 60, 'epostPerTime' => 5, 'ipPerTime' => 20, 'invitasjonerPerTime' => 20,
            'invitasjonerPerKontoPerTime' => 30],
    ], $fil);
    if (isset($fil['tidligereHovednokler'])) {
        $k['tidligereHovednokler'] = $fil['tidligereHovednokler']; // en liste, ikke flettet med standardverdien
    }
    $k['_konfigfil'] = $finnes;
    $k['_konfigsti'] = $sti;
    return $k;
}

/** Utviklingsmodus: PHPs innebygde server (php -S) eller 'utvikling' => true i konfig. */
function r_utvikling(): bool
{
    return PHP_SAPI === 'cli-server' || rk()['utvikling'] === true;
}

/** Om SMTP-verten er på samme maskin (bare da kan kryptering være «ingen»). */
function r_lokal_vert(string $vert): bool
{
    return in_array(strtolower(trim($vert, '[]')), ['localhost', '127.0.0.1', '::1'], true);
}

/**
 * Nekter å kjøre Egne roller i drift med utrygt oppsett (ROS-analysen, vilkår 4 og 5):
 * konfigfil påkrevd, ikke e-post i logg-modus, basisUrl med https://, lagring utenfor navigator-mappa (webroten),
 * og SMTP med TLS (uten kryptering bare mot en lokal vert og uten innlogging). Gjelder ikke i utviklingsmodus.
 */
function r_driftssjekk(): void
{
    r_sodium_sjekk(); // også i utvikling: uten libsodium kan ingenting lagres
    if (r_utvikling()) {
        return;
    }
    $k = rk();
    $ikke = fn(string $hva) => throw new RFeil("Egne roller er ikke ferdig satt opp på denne serveren ($hva). Kontakt driftsansvarlig.", 503, 'konfig');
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
    if ($webrot !== false && ($lagring === $webrot || str_starts_with(rtrim($lagring, '/') . '/', $webrot . '/'))) {
        $ikke('lagringsmappa må ligge utenfor webroten');
    }
    // Konfigfila har hovednøkkelen (eller kan ha den). Ligger den i lagringsmappa, følger nøkkelen med dataene.
    $konfig = realpath((string) $k['_konfigsti']);
    if ($konfig !== false && str_starts_with($konfig, rtrim($lagring, '/') . '/')) {
        $ikke('konfigfila med hovednøkkelen kan ikke ligge i lagringsmappa');
    }
    if ($metode === 'smtp') {
        r_smtp_sjekk($k['epost']['smtp']);
    }
    r_hovednokler(); // 503 hvis hovednøkkelen mangler eller er ugyldig
}

/** SMTP uten TLS bare mot lokal vert og uten innlogging (ellers går passord og innloggingslenker i klartekst). */
function r_smtp_sjekk(array $s): void
{
    $krypt = (string) ($s['kryptering'] ?? 'tls');
    if (!in_array($krypt, ['tls', 'ssl', 'ingen'], true)) {
        throw new RFeil('Ukjent SMTP-kryptering i konfig (bruk tls eller ssl).', 503, 'konfig');
    }
    if ($krypt === 'ingen' && (!r_lokal_vert((string) ($s['vert'] ?? '')) || (string) ($s['bruker'] ?? '') !== '')) {
        throw new RFeil('SMTP uten kryptering er bare tillatt mot en lokal vert uten innlogging (bruk tls eller ssl).', 503, 'konfig');
    }
}

/** Skriver til serverens feillogg uten e-postadresser (SMTP-svar inneholder ofte mottakeradressen). */
function r_feillogg(string $melding): void
{
    error_log('Navigatøren-roller: ' . preg_replace('/[^\s<>"\'(),;:\[\]]+@[^\s<>"\'(),;:\[\]]+/u', '[e-post]', $melding));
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
    foreach (['kontoer', 'arbeidsomrader', 'logg', 'nokler', 'lenker', 'grenser'] as $m) {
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
    file_put_contents($tmp, $ny);
    umask($maske);
    @chmod($tmp, 0600);
    // link() feiler hvis en annen prosess kom først; da brukes dens hemmelighet.
    if (!@link($tmp, $fil)) {
        @unlink($tmp);
        return $h = trim((string) file_get_contents($fil));
    }
    @unlink($tmp);
    return $h = $ny;
}

/** Eksklusiv lås for hele lagringen. Holdes til forespørselen er ferdig. */
function r_laas(): void
{
    static $fh = null;
    if ($fh !== null) {
        return;
    }
    r_klargjor();
    $fh = fopen(rsti('.laas'), 'c');
    if ($fh === false || !flock($fh, LOCK_EX)) {
        throw new RFeil('Lagringen er opptatt. Prøv igjen.', 503, 'opptatt');
    }
}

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

/** Ukryptert fil (nøkler og grenser, som ikke har personopplysninger). */
function r_skriv(string $sti, array $data): void
{
    r_skriv_raa($sti, r_json($data));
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

/* ---------- kryptering på disken ----------
 *
 * Format (JSON, alle binærverdier base64; n = nonce (24 byte), c = chiffertekst med autentiseringskode):
 *   arbeidsomrader/<aid>.json  {kryptert: R_KRYPT, nokkel: <hovednøkkel-id>,
 *                               dek: [{id, n, c}, …],   datanøkkelen pakket med hovednøkkelen (den første er gjeldende)
 *                               deling: {id, n, c},     samme datanøkkel pakket med delingslenken
 *                               n, c}                   arbeidsområdet, kryptert med datanøkkelen
 *   logg/<aid>.json            {kryptert, dek: <datanøkkel-id>, n, c}   endringsloggen, kryptert med datanøkkelen
 *   kontoer/<kid>.json         {kryptert, nokkel, n, c}                 hele kontoen (også e-postadressen)
 *   lenker/<hash>.json         {kryptert, nokkel, n, c}                 hele lenken (en ny konto har e-postadressen her)
 * Nøkler (sodium_crypto_kdf, 32 byte):  postnøkkel = kdf(hovednøkkel, 1, 'NavPost_'), pakkenøkkel = kdf(hovednøkkel,
 * 2, 'NavDek__'), delingsnøkkel = generichash(R_KRYPT . '|delingslenke|' . aid, nøkkel = de 24 bytene i delingslenken).
 * Tilleggsdata (AD) = R_KRYPT|<type>|<id>[|<datanøkkel-id>] med type arbeidsomrade, logg, konto, lenke, dek eller deling.
 * Id-ene er generichash av en fast tekst med nøkkelen som nøkkel (16 byte, heks), så de røper ikke nøkkelen.
 */
const R_KRYPT = 'roller-krypt-1';

/** Feiler tydelig hvis PHP mangler libsodium (følger med PHP fra 7.2, men kan være slått av). */
function r_sodium_sjekk(): void
{
    foreach (['sodium_crypto_aead_xchacha20poly1305_ietf_encrypt', 'sodium_crypto_aead_xchacha20poly1305_ietf_decrypt',
        'sodium_crypto_kdf_derive_from_key', 'sodium_crypto_generichash'] as $f) {
        if (!function_exists($f)) {
            throw new RFeil('Egne roller er ikke ferdig satt opp på denne serveren (PHP-utvidelsen sodium mangler, den trengs for å kryptere dataene). Kontakt driftsansvarlig.', 503, 'konfig');
        }
    }
}

function r_b64(string $b): string
{
    return base64_encode($b);
}

function r_fra_b64(mixed $v): ?string
{
    $b = is_string($v) ? base64_decode($v, true) : false;
    return $b === false ? null : $b;
}

/** En nøkkel fra konfig eller miljø: 32 byte, skrevet som base64 (også URL-sikker) eller 64 heks-tegn. */
function r_tolk_nokkel(#[\SensitiveParameter] string $v, string $hvor): string
{
    $v = trim($v);
    $b = preg_match('/^[0-9a-fA-F]{64}\z/', $v) ? hex2bin($v) : base64_decode(strtr($v, '-_', '+/'), true);
    if (!is_string($b) || strlen($b) !== SODIUM_CRYPTO_KDF_KEYBYTES) {
        throw new RFeil("Egne roller er ikke ferdig satt opp på denne serveren ($hvor må være 32 tilfeldige byte, skrevet som base64 eller heks). Kontakt driftsansvarlig.", 503, 'konfig');
    }
    return $b;
}

function r_nokkel_id(#[\SensitiveParameter] string $nokkel, string $hva = 'hovednokkel'): string
{
    return bin2hex(sodium_crypto_generichash(R_KRYPT . '|id|' . $hva, $nokkel, 16));
}

/**
 * Hovednøklene som id => nøkkel, den gjeldende først. Gjeldende: miljøvariabelen DATANAVIGATOR_HOVEDNOKKEL, ellers
 * 'hovednokkel' i konfig. Tidligere (under rotasjon): DATANAVIGATOR_TIDLIGERE_HOVEDNOKLER (kommaskilt) og
 * 'tidligereHovednokler'. Bare i utvikling, og bare når ingen er satt opp, brukes lagring/.hovednokkel-utvikling.
 */
function r_hovednokler(): array
{
    static $n = null;
    if ($n !== null) {
        return $n;
    }
    r_sodium_sjekk();
    $k = rk();
    $miljo = getenv('DATANAVIGATOR_HOVEDNOKKEL');
    $gjeldende = is_string($miljo) && trim($miljo) !== '' ? $miljo : (string) ($k['hovednokkel'] ?? '');
    $hvor = is_string($miljo) && trim($miljo) !== '' ? 'DATANAVIGATOR_HOVEDNOKKEL' : 'hovednokkel i konfig';
    if (trim($gjeldende) === '') {
        if (!r_utvikling() && !defined('R_VERKTOY_UTVIKLING')) {
            throw new RFeil('Egne roller er ikke ferdig satt opp på denne serveren (hovednøkkelen mangler: sett hovednokkel i konfig eller miljøvariabelen DATANAVIGATOR_HOVEDNOKKEL). Kontakt driftsansvarlig.', 503, 'konfig');
        }
        $gjeldende = r_utviklingsnokkel();
        $hvor = 'lagring/.hovednokkel-utvikling';
    }
    $alle = [r_tolk_nokkel($gjeldende, $hvor)];
    $tidligere = getenv('DATANAVIGATOR_TIDLIGERE_HOVEDNOKLER');
    $liste = array_merge(is_string($tidligere) && trim($tidligere) !== '' ? explode(',', $tidligere) : [],
        is_array($k['tidligereHovednokler'] ?? null) ? $k['tidligereHovednokler'] : []);
    foreach ($liste as $t) {
        if (is_string($t) && trim($t) !== '') {
            $alle[] = r_tolk_nokkel($t, 'en tidligere hovednøkkel');
        }
    }
    $n = [];
    foreach ($alle as $x) {
        $n[r_nokkel_id($x)] ??= $x;
    }
    return $n;
}

/** Bare for utvikling (php -S) uten hovednøkkel i konfig: en tilfeldig nøkkel i lagringsmappa. Gir ingen vern. */
function r_utviklingsnokkel(): string
{
    r_klargjor();
    $fil = rsti('.hovednokkel-utvikling');
    $v = @file_get_contents($fil);
    if (is_string($v) && trim($v) !== '') {
        return trim($v);
    }
    $ny = r_b64(random_bytes(32));
    $tmp = $fil . '.' . getmypid() . '.tmp';
    $maske = umask(0077);
    file_put_contents($tmp, $ny);
    umask($maske);
    if (!@link($tmp, $fil)) { // en annen prosess kom først
        @unlink($tmp);
        return trim((string) file_get_contents($fil));
    }
    @unlink($tmp);
    return $ny;
}

/** [id, nøkkel] for den gjeldende hovednøkkelen (brukes til alt som skrives). Feil hovednøkkel gir 503, se under. */
function r_gjeldende_hoved(): array
{
    r_hovednokkel_kontroll();
    $n = r_hovednokler();
    return [array_key_first($n), reset($n)];
}

/**
 * Vern mot å skrive med feil hovednøkkel: lagring/.hovednokkel-id har id-en til hovednøkkelen lagringen sist ble skrevet
 * med (id-en er en hash med nøkkelen som nøkkel og røper den ikke). Før noe krypteres, må den id-en være blant
 * hovednøklene som er satt opp (den gjeldende, eller en tidligere under rotasjon). Ellers svarer API-et 503
 * «hovednokkel», og ingenting opprettes: heller ikke nye kontoer, lenker og arbeidsområder, som ellers ville blitt
 * kryptert med en nøkkel som ikke låser opp resten. Svaret er da det samme for adresser med og uten konto.
 * Finnes ikke fila (ny lagring, eller lagring fra før vernet), lages den, men bare når alle krypterte filer har en
 * hovednøkkel som er satt opp. Under rotasjon oppdateres den til den nye gjeldende nøkkelen ved første skriving.
 * Lesing med delingslenken bruker ikke hovednøkkelen og virker også når den er feil.
 */
function r_hovednokkel_kontroll(): void
{
    static $ok = false;
    if ($ok) {
        return;
    }
    $n = r_hovednokler();
    $gjeldende = (string) array_key_first($n);
    r_klargjor();
    $fil = rsti('.hovednokkel-id');
    $lagret = @file_get_contents($fil);
    $lagret = is_string($lagret) ? trim($lagret) : '';
    $nekt = function (string $hvorfor): never {
        r_feillogg("skriver ikke: $hvorfor. Sjekk hovednokkel i konfig og DATANAVIGATOR_HOVEDNOKKEL (se roller-krypter.php status)");
        throw new RFeil('Lagrede data kan ikke låses opp med hovednøkkelen som er satt opp på serveren. Ingenting er endret eller slettet. Kontakt driftsansvarlig.', 503, 'hovednokkel');
    };
    if ($lagret === '') {
        foreach (['arbeidsomrader', 'kontoer', 'lenker'] as $mappe) {
            foreach (glob(rsti($mappe, '*.json')) ?: [] as $f) {
                $v = json_decode((string) @file_get_contents($f), true);
                if (is_array($v) && r_er_kryptert($v) && !(is_string($v['nokkel'] ?? null) && isset($n[$v['nokkel']]))) {
                    $nekt('lagringen har filer kryptert med en hovednøkkel som ikke er satt opp (for eksempel ' . r_filnavn_logg($f) . ')');
                }
            }
        }
        $tmp = $fil . '.' . getmypid() . '.' . bin2hex(random_bytes(4)) . '.tmp';
        $maske = umask(0077);
        $skrevet = @file_put_contents($tmp, $gjeldende . "\n");
        umask($maske);
        if ($skrevet === false) {
            throw new RFeil('Kunne ikke lagre.', 503, 'lagring');
        }
        if (!@link($tmp, $fil)) { // en annen prosess kom først: sjekk mot dens id
            @unlink($tmp);
            $lagret = trim((string) @file_get_contents($fil));
            if (!isset($n[$lagret])) {
                $nekt('lagringen ble sist skrevet med en annen hovednøkkel');
            }
        }
        @unlink($tmp);
    } elseif (!isset($n[$lagret])) {
        $nekt('lagringen ble sist skrevet med en annen hovednøkkel (id ' . substr(preg_replace('/[^0-9a-f]/', '', $lagret), 0, 12) . '…)');
    } elseif ($lagret !== $gjeldende) {
        r_skriv_raa($fil, $gjeldende . "\n"); // rotasjon: den nye nøkkelen er gjeldende, den forrige står blant de tidligere
    }
    $ok = true;
}

/** Hovednøkkelen med id-en fra en fil, eller en tydelig 503 (feil eller manglende hovednøkkel). Ingenting skrives. */
function r_hoved_for(mixed $id, string $sti): string
{
    $n = r_hovednokler();
    if (!is_string($id) || !isset($n[$id])) {
        r_feillogg('kan ikke låse opp ' . r_filnavn_logg($sti) . ': kryptert med en hovednøkkel som ikke er satt opp (id ' . (is_string($id) ? substr(preg_replace('/[^0-9a-f]/', '', $id), 0, 32) : '?') . ')');
        throw new RFeil('Lagrede data kan ikke låses opp med hovednøkkelen som er satt opp på serveren. Ingenting er endret eller slettet. Kontakt driftsansvarlig.', 503, 'hovednokkel');
    }
    return $n[$id];
}

/** Mappe/fil, uten resten av stien (til feilloggen). */
function r_filnavn_logg(string $sti): string
{
    return basename(dirname($sti)) . '/' . basename($sti);
}

/** En fil som er endret, byttet ut, skadet eller ukryptert (når det ikke er tillatt), avvises. Ingenting skrives. */
function r_skadet(string $sti, string $hvorfor): never
{
    r_feillogg('avviste ' . r_filnavn_logg($sti) . ": $hvorfor");
    throw new RFeil('En lagret fil er skadet eller endret utenfor Navigatøren og ble ikke brukt. Ingenting er endret eller slettet. Kontakt driftsansvarlig.', 500, 'skadet');
}

function r_undernokkel(#[\SensitiveParameter] string $hoved, int $nr, string $kontekst): string
{
    return sodium_crypto_kdf_derive_from_key(32, $nr, $kontekst, $hoved);
}

/** Krypterer med XChaCha20-Poly1305 (IETF) og tilfeldig nonce: ['n' => …, 'c' => …]. */
function r_lukk(#[\SensitiveParameter] string $klartekst, string $ad, #[\SensitiveParameter] string $nokkel): array
{
    $n = random_bytes(SODIUM_CRYPTO_AEAD_XCHACHA20POLY1305_IETF_NPUBBYTES);
    return ['n' => r_b64($n), 'c' => r_b64(sodium_crypto_aead_xchacha20poly1305_ietf_encrypt($klartekst, $ad, $n, $nokkel))];
}

/** Dekrypterer og autentiserer; null hvis noe er endret (innhold, nonce, tilleggsdata) eller nøkkelen er feil. */
function r_aapne(mixed $boks, string $ad, #[\SensitiveParameter] string $nokkel): ?string
{
    $n = is_array($boks) ? r_fra_b64($boks['n'] ?? null) : null;
    $c = is_array($boks) ? r_fra_b64($boks['c'] ?? null) : null;
    if ($n === null || $c === null || strlen($n) !== SODIUM_CRYPTO_AEAD_XCHACHA20POLY1305_IETF_NPUBBYTES
        || strlen($c) < SODIUM_CRYPTO_AEAD_XCHACHA20POLY1305_IETF_ABYTES) {
        return null;
    }
    $t = sodium_crypto_aead_xchacha20poly1305_ietf_decrypt($c, $ad, $n, $nokkel);
    return $t === false ? null : $t;
}

/** Fila som JSON, eller null om den ikke finnes. Ugyldig JSON avvises. */
function r_les_raa(string $sti): ?array
{
    if (!is_file($sti)) {
        return null;
    }
    $t = @file_get_contents($sti);
    if ($t === false) {
        throw new RFeil('Kunne ikke lese lagringen.', 503, 'lagring');
    }
    $v = json_decode($t, true);
    return is_array($v) ? $v : r_skadet($sti, 'ikke gyldig JSON');
}

function r_er_kryptert(array $v): bool
{
    return array_key_exists('kryptert', $v);
}

/** En fil fra før krypteringen: brukes som den er bare når 'godtaUkryptert' er true (og krypteres ved neste lagring). */
function r_ukryptert(array $v, string $sti): array
{
    if (rk()['godtaUkryptert'] !== true && !defined('R_VERKTOY_MIGRER')) {
        r_skadet($sti, 'ukryptert fil, og godtaUkryptert er av (kjør roller-krypter.php migrer)');
    }
    return $v;
}

function r_sjekk_format(array $v, string $sti): void
{
    if (($v['kryptert'] ?? null) !== R_KRYPT) {
        r_skadet($sti, 'ukjent krypteringsformat');
    }
}

/** En kryptert post (konto eller lenke). Null om fila ikke finnes. */
function r_les_post(string $type, string $id, string $sti): ?array
{
    $v = r_les_raa($sti);
    if ($v === null) {
        return null;
    }
    if (!r_er_kryptert($v)) {
        return r_ukryptert($v, $sti);
    }
    r_sjekk_format($v, $sti);
    $nokkel = r_undernokkel(r_hoved_for($v['nokkel'] ?? null, $sti), 1, 'NavPost_');
    $t = r_aapne($v, R_KRYPT . "|$type|$id", $nokkel);
    $d = $t === null ? null : json_decode($t, true);
    return is_array($d) ? $d : r_skadet($sti, 'autentiseringen feilet');
}

function r_skriv_post(string $type, string $id, string $sti, array $data): void
{
    [$hid, $hoved] = r_gjeldende_hoved();
    r_skriv_raa($sti, r_json(['kryptert' => R_KRYPT, 'nokkel' => $hid]
        + r_lukk(r_json($data), R_KRYPT . "|$type|$id", r_undernokkel($hoved, 1, 'NavPost_'))));
}

/**
 * Datanøklene som er låst opp i denne forespørselen, per arbeidsområde: [dek-id => nøkkel], den gjeldende først.
 * Med $sett lagres listen; med $sett = [] glemmes den (fila er ukryptert eller slettet).
 */
function r_deks(string $aid, ?array $sett = null): ?array
{
    static $l = [];
    if ($sett !== null) {
        if ($sett === []) {
            unset($l[$aid]);
            return null;
        }
        $l[$aid] = $sett;
    }
    return $l[$aid] ?? null;
}

/** Nøkkelen delingslenken låser opp datanøkkelen med (avledet av de 24 tilfeldige bytene i lenken). */
function r_delingsnokkel(string $aid, string $lenke): ?string
{
    $del = explode('.', $lenke, 2)[1] ?? '';
    $b = base64_decode(strtr($del, '-_', '+/'), true);
    return is_string($b) && strlen($b) === 24 ? sodium_crypto_generichash(R_KRYPT . '|delingslenke|' . $aid, $b, 32) : null;
}

/** Låser opp datanøklene i en kryptert arbeidsområdefil med hovednøkkelen. */
function r_ws_deks(string $aid, array $v, string $sti): array
{
    r_sjekk_format($v, $sti);
    $pakk = r_undernokkel(r_hoved_for($v['nokkel'] ?? null, $sti), 2, 'NavDek__');
    $deks = [];
    foreach (is_array($v['dek'] ?? null) ? $v['dek'] : [] as $b) {
        $id = is_array($b) && is_string($b['id'] ?? null) ? $b['id'] : '';
        $d = r_aapne($b, R_KRYPT . "|dek|$aid|$id", $pakk);
        if ($d === null || strlen($d) !== 32 || !hash_equals(r_nokkel_id($d, 'datanokkel'), $id)) {
            r_skadet($sti, 'datanøkkelen kan ikke låses opp');
        }
        $deks[$id] = $d;
    }
    return $deks !== [] ? $deks : r_skadet($sti, 'datanøkkelen mangler');
}

/** Innholdet i en kryptert arbeidsområdefil (kryptert med den gjeldende datanøkkelen). */
function r_ws_innhold(string $aid, array $v, string $sti, #[\SensitiveParameter] string $dek): array
{
    $t = r_aapne($v, R_KRYPT . "|arbeidsomrade|$aid", $dek);
    $ws = $t === null ? null : json_decode($t, true);
    return is_array($ws) && ($ws['id'] ?? null) === $aid ? $ws : r_skadet($sti, 'autentiseringen feilet');
}

function r_ws(string $aid): ?array
{
    if (!preg_match('/^[0-9a-f]{20}\z/', $aid)) {
        return null;
    }
    $sti = rsti('arbeidsomrader', "$aid.json");
    $v = r_les_raa($sti);
    if ($v === null) {
        r_deks($aid, []);
        return null;
    }
    if (!r_er_kryptert($v)) {
        r_deks($aid, []);
        $ws = r_ukryptert($v, $sti);
        return ($ws['id'] ?? null) === $aid ? $ws : r_skadet($sti, 'feil id i fila');
    }
    $deks = r_ws_deks($aid, $v, $sti);
    $ws = r_ws_innhold($aid, $v, $sti, reset($deks));
    r_deks($aid, $deks);
    return $ws;
}

/** Datanøklene for et arbeidsområde: fra denne forespørselen, ellers fra fila. [] hvis fila er ukryptert eller borte. */
function r_ws_nokler(string $aid): array
{
    if (r_deks($aid) === null) {
        r_ws($aid);
    }
    return r_deks($aid) ?? [];
}

/** Id-en til datanøkkelen endringsloggen er kryptert med (fra starten av fila), eller null. */
function r_logg_dek_id(string $aid): ?string
{
    $fh = @fopen(rsti('logg', "$aid.json"), 'rb');
    if ($fh === false) {
        return null;
    }
    $start = (string) fread($fh, 200);
    fclose($fh);
    return preg_match('/^\{"kryptert":"[^"]*","dek":"([0-9a-f]{32})"/', $start, $m) ? $m[1] : null;
}

/**
 * Lagrer arbeidsområdet kryptert. Datanøkkelen beholdes (eller lages første gang), pakkes med den gjeldende
 * hovednøkkelen og med delingslenken. En eldre datanøkkel beholdes bare så lenge endringsloggen er kryptert med den
 * (under rotasjon). $nyDek (bare rotasjon): en ny datanøkkel som blir gjeldende.
 */
function r_skriv_ws(array $ws, #[\SensitiveParameter] ?string $nyDek = null): void
{
    $aid = (string) $ws['id'];
    $json = r_json($ws);
    if (strlen($json) > R_MAKS_FIL) {
        throw new RFeil('Arbeidsområdet er for stort. Fjern noe før du legger til mer.', 413, 'for-stort');
    }
    $deks = r_ws_nokler($aid);
    $nyDek ??= $deks === [] ? random_bytes(32) : null;
    if ($nyDek !== null) {
        $deks = [r_nokkel_id($nyDek, 'datanokkel') => $nyDek] + $deks;
    }
    $gjeldende = array_key_first($deks);
    $logg = r_logg_dek_id($aid);
    $deks = array_filter($deks, fn($id) => $id === $gjeldende || $id === $logg, ARRAY_FILTER_USE_KEY);
    [$hid, $hoved] = r_gjeldende_hoved();
    $pakk = r_undernokkel($hoved, 2, 'NavDek__');
    $v = ['kryptert' => R_KRYPT, 'nokkel' => $hid, 'dek' => []];
    foreach ($deks as $id => $d) {
        $v['dek'][] = ['id' => $id] + r_lukk($d, R_KRYPT . "|dek|$aid|$id", $pakk);
    }
    if (is_string($ws['deling']['salt'] ?? null) && ($dn = r_delingsnokkel($aid, r_delingslenke($ws))) !== null) {
        $v['deling'] = ['id' => $gjeldende] + r_lukk($deks[$gjeldende], R_KRYPT . "|deling|$aid|$gjeldende", $dn);
    }
    $v += r_lukk($json, R_KRYPT . "|arbeidsomrade|$aid", $deks[$gjeldende]);
    r_skriv_raa(rsti('arbeidsomrader', "$aid.json"), r_json($v));
    r_deks($aid, $deks);
}

/** Endringsloggene som er lest i denne forespørselen (aid => liste). Med $sett lagres, med $glem fjernes. */
function r_logg_minne(string $aid, ?array $sett = null, bool $glem = false): ?array
{
    static $m = [];
    if ($glem) {
        unset($m[$aid]);
    } elseif ($sett !== null) {
        $m[$aid] = $sett;
    }
    return $m[$aid] ?? null;
}

/** Endringsloggen (liste), [] om den ikke finnes. */
function r_les_logg(string $aid): array
{
    if (($l = r_logg_minne($aid)) !== null) {
        return $l;
    }
    $l = r_les_logg_fil($aid);
    r_logg_minne($aid, $l);
    return $l;
}

function r_les_logg_fil(string $aid): array
{
    $sti = rsti('logg', "$aid.json");
    $v = r_les_raa($sti);
    if ($v === null) {
        return [];
    }
    if (!r_er_kryptert($v)) {
        $l = r_ukryptert($v, $sti);
        return array_is_list($l) ? $l : r_skadet($sti, 'ikke en liste');
    }
    r_sjekk_format($v, $sti);
    $deks = r_ws_nokler($aid);
    $id = is_string($v['dek'] ?? null) ? $v['dek'] : '';
    $t = isset($deks[$id]) ? r_aapne($v, R_KRYPT . "|logg|$aid", $deks[$id]) : null;
    $l = $t === null ? null : json_decode($t, true);
    return is_array($l) && array_is_list($l) ? $l : r_skadet($sti, 'autentiseringen feilet');
}

function r_skriv_logg(string $aid, array $l): void
{
    $deks = r_ws_nokler($aid);
    if ($deks === []) {
        // Arbeidsområdet er ennå ukryptert (fra før krypteringen): krypter det først, så får det en datanøkkel.
        $ws = r_ws($aid) ?? throw new RuntimeException('endringslogg uten arbeidsområde');
        r_skriv_ws($ws);
        $deks = r_ws_nokler($aid);
    }
    $id = array_key_first($deks);
    // «dek» står rett etter «kryptert», så r_logg_dek_id() kan lese den fra starten av fila.
    r_skriv_raa(rsti('logg', "$aid.json"), r_json(['kryptert' => R_KRYPT, 'dek' => $id]
        + r_lukk(r_json($l), R_KRYPT . "|logg|$aid", $deks[$id])));
    r_logg_minne($aid, $l);
}

function r_lenke(string $hash): ?array
{
    return preg_match('/^[0-9a-f]{64}\z/', $hash) ? r_les_post('lenke', $hash, rsti('lenker', "$hash.json")) : null;
}

function r_lagre_lenke(string $hash, array $l): void
{
    r_skriv_post('lenke', $hash, rsti('lenker', "$hash.json"), $l);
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

/** k***@orland.kommune.no → k***@o***.no (til e-post til andre, så domenet ikke blir en lenke i e-postprogrammet). */
function r_masker_domene(string $maskert): string
{
    [$lokal, $domene] = array_pad(explode('@', $maskert, 2), 2, '');
    $deler = explode('.', $domene);
    $tld = count($deler) > 1 ? array_pop($deler) : '';
    $tld = preg_match('/^\p{L}{2,24}\z/u', $tld) ? $tld : '';
    return $lokal . '@' . mb_substr($domene, 0, 1) . '***' . ($tld !== '' ? '.' . $tld : '');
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
            if (!mail($til, mb_encode_mimeheader($emne, 'UTF-8', 'Q'), str_replace("\n", "\r\n", $tekst), $hoder, '-f' . $fra)) {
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
    $tid = max(1, (int) ($s['tidsavbrudd'] ?? 15));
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

function r_epost_innlogging(string $til, string $lenke, bool $ny): void
{
    $avsnitt = $ny
        ? "Det finnes ikke noe arbeidsområde registrert til denne adressen ennå. Klikker du lenken, opprettes et tomt arbeidsområde som du blir eier av."
        : "Noen – forhåpentligvis du – ba om å logge inn på Egne roller i Navigatøren med denne e-postadressen.";
    $knapp = $ny ? 'Opprett arbeidsområde' : 'Logg inn på Egne roller';
    $tekst = "Hei!\n\n$avsnitt\n\n$knapp:\n$lenke\n\n"
        . "Lenken virker i 30 minutter og kan brukes én gang. Den logger inn nettleseren du åpner den i.\n\n"
        . "Ba du ikke om denne lenken? Da kan du se bort fra e-posten. Ingen får tilgang uten å klikke lenken.\n\n"
        . "Del ikke lenken – den er personlig. Vil du gi en kollega tilgang, bruk delingslenken (lesetilgang) eller legg kollegaen til som redaktør.\n\n"
        . "Hilsen\nNavigatøren\n\n--\nDenne e-posten er sendt automatisk og kan ikke besvares. Adressen din brukes bare til innloggingslenker og invitasjoner.\n" . R_BUNNTEKST . "\n";
    r_send_epost($til, 'Innloggingslenke til Egne roller i Navigatøren', $tekst);
}

function r_epost_invitasjon(string $til, string $lenke, string $wsNavn, string $avMaskert): void
{
    $wsNavn = r_epost_navn($wsNavn);
    // Domenet i avsenderens adresse er også fritekst (et eget domene kan se ut som en lenke): maskert som k***@o***.no.
    $avMaskert = r_masker_domene($avMaskert);
    $tekst = "Hei!\n\nDu er lagt til som redaktør for arbeidsområdet «{$wsNavn}» i Navigatøren – Egne roller. Invitasjonen er sendt av {$avMaskert}.\n\n"
        . "Som redaktør kan du opprette og endre roller og skreddersydde tilgangspakker. Endringene dine føres i en endringslogg som andre redaktører kan se, med e-postadressen din maskert.\n\n"
        . "Godta og logg inn:\n$lenke\n\n"
        . "Lenken virker i 7 dager og kan brukes én gang. Senere logger du inn med e-postadressen din på innloggingssiden.\n\n"
        . "Rollene i arbeidsområdet er ikke roller i Altinn, men lister for den enkelte bruker, for eksempel til oppsett av integrasjoner eller manuell tilgangsstyring. Ingen tilganger i Altinn endres.\n\n"
        . "Kjenner du ikke til dette? Se bort fra e-posten. Du blir ikke redaktør før du klikker lenken, og eieren kan trekke invitasjonen tilbake.\n\n"
        . "Hilsen\nNavigatøren\n\n--\nDenne e-posten er sendt automatisk og kan ikke besvares. Adressen din brukes bare til innloggingslenker og invitasjoner.\n" . R_BUNNTEKST . "\n";
    // Emnet har ikke navnet på arbeidsområdet: det er fritekst fra den som inviterer.
    r_send_epost($til, 'Du er invitert som redaktør i Egne roller i Navigatøren', $tekst);
}

function r_epost_inaktiv(string $til, string $wsNavn): void
{
    $wsNavn = r_epost_navn($wsNavn);
    $tekst = "Hei!\n\nArbeidsområdet «{$wsNavn}» i Navigatøren – Egne roller er ikke åpnet på 24 måneder. Det slettes om 30 dager.\n\n"
        . "Vil du beholde det, logger du inn og åpner arbeidsområdet før den tid.\n\n"
        . "Hilsen\nNavigatøren\n\n--\nDenne e-posten er sendt automatisk og kan ikke besvares.\n" . R_BUNNTEKST . "\n";
    r_send_epost($til, 'Et arbeidsområde i Egne roller i Navigatøren slettes om 30 dager', $tekst);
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
        throw new RFeil("Vent litt før du ber om en ny lenke (om $vent s).", 429, 'vent', ['ventSekunder' => $vent]);
    }
    $t[] = $na;
    r_skriv($fil, ['t' => $t]);
}

function r_ip(): string
{
    return (string) ($_SERVER['REMOTE_ADDR'] ?? 'ukjent');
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
    $k = preg_match('/^[0-9a-f]{64}\z/', $kid) ? r_les_post('konto', $kid, rsti('kontoer', "$kid.json")) : null;
    return $k === null || ($k['id'] ?? null) === $kid ? $k : r_skadet(rsti('kontoer', "$kid.json"), 'feil id i fila');
}

function r_lagre_konto(array $k): void
{
    unset($k['_nokkel']);
    r_skriv_post('konto', $k['id'], rsti('kontoer', $k['id'] . '.json'), $k);
}

/** Sletter kontoen (e-postadressen) når personen ikke lenger er redaktør eller invitert noe sted. */
function r_konto_rydd(string $kid): bool
{
    $k = r_konto($kid);
    if ($k === null) {
        return true;
    }
    if (($k['arbeidsomrader'] ?? []) !== [] || ($k['invitasjoner'] ?? []) !== []) {
        return false;
    }
    foreach ($k['nokler'] ?? [] as $h) {
        r_slett(rsti('nokler', "$h.json"));
    }
    r_slett(rsti('kontoer', "$kid.json"));
    return true;
}

function r_ny_nokkel(array &$konto): string
{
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
    // Endringsloggen leses før noe lagres: kan den ikke leses (avvist eller feil nøkkel), lagres heller ikke endringen.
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
    r_logg($ws, r_masker($konto['epost']), 'arbeidsomrade.opprettet', $navn, 'Registrert til eierens e-postadresse.');
    return $ws;
}

function r_slett_ws(array $ws): void
{
    foreach ($ws['medlemmer'] as $m) {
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
    r_deks($ws['id'], []);
    r_logg_minne($ws['id'], null, true);
}

function r_delingslenke(array $ws): string
{
    $mac = hash_hmac('sha256', 'deling|' . $ws['id'] . '|' . $ws['deling']['salt'], r_hemmelighet(), true);
    return $ws['id'] . '.' . rtrim(strtr(base64_encode(substr($mac, 0, 24)), '+/', '-_'), '=');
}

/**
 * Arbeidsområdet låst opp med delingslenken selv (uten hovednøkkelen): delingsnøkkelen pakker opp datanøkkelen.
 * Null når lenken ikke låser opp fila (feil eller fornyet lenke, eller en fil fra før krypteringen); da prøves
 * hovednøkkelen, som gir 404 eller 410 som før. Lenken må også være den gjeldende (HMAC med salt og hemmelighet).
 */
function r_ws_med_deling(string $aid, string $token): ?array
{
    $sti = rsti('arbeidsomrader', "$aid.json");
    $v = r_les_raa($sti);
    if ($v === null || !r_er_kryptert($v) || !is_array($v['deling'] ?? null) || ($dn = r_delingsnokkel($aid, $token)) === null) {
        return null;
    }
    r_sjekk_format($v, $sti);
    $id = is_string($v['deling']['id'] ?? null) ? $v['deling']['id'] : '';
    $dek = r_aapne($v['deling'], R_KRYPT . "|deling|$aid|$id", $dn);
    if ($dek === null || strlen($dek) !== 32 || !hash_equals(r_nokkel_id($dek, 'datanokkel'), $id)) {
        return null;
    }
    $ws = r_ws_innhold($aid, $v, $sti, $dek);
    return hash_equals(r_delingslenke($ws), $token) ? $ws : null;
}

/** Arbeidsområdet for en delingslenke (X-Delingslenke). 404 ugyldig, 410 fornyet. */
function r_ws_fra_deling(string $token): array
{
    if (!preg_match('/^([0-9a-f]{20})\.[A-Za-z0-9_-]{32}\z/', $token, $m)) {
        throw new RFeil('Lenken er ufullstendig eller ugyldig.', 404, 'ugyldig');
    }
    $ws = r_ws_med_deling($m[1], $token);
    if ($ws !== null) {
        return $ws;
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
    'rolle.opprettet' => ['Opprettet rolle', 'roller'],
    'rolle.endret' => ['Endret rolle', 'roller'],
    'rolle.slettet' => ['Slettet rolle', 'roller'],
    'pakke.opprettet' => ['Opprettet skreddersydd pakke', 'pakker'],
    'pakke.endret' => ['Endret skreddersydd pakke', 'pakker'],
    'pakke.slettet' => ['Slettet skreddersydd pakke', 'pakker'],
    'deling.fornyet' => ['Delingslenken fornyet', 'deling'],
    'redaktor.invitert' => ['Redaktør invitert', 'deling'],
    'redaktor.sendt' => ['Invitasjon sendt på nytt', 'deling'],
    'redaktor.godtatt' => ['Godtok invitasjon', 'deling'],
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
        $ut[] = ['tid' => r_iso((int) $x['tid']), 'av' => $x['av'], 'type' => $x['type'], 'handling' => $navn, 'kategori' => $kat,
            'objekt' => $x['objekt'], 'detaljer' => $x['detaljer']];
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

/** Rollen uten utfasede Altinn-roller og enkelttilganger. */
function r_rolle_uten_utgatte(array $r): array
{
    $r['altinnRoller'] = array_values(array_filter($r['altinnRoller'] ?? [], fn($id) => !r_utgatt_rolle((string) $id)));
    $r['enkelttilganger'] = array_values(array_filter($r['enkelttilganger'] ?? [], fn($e) => !r_utgatt_tjeneste((string) $e['tjeneste'])));
    return $r;
}

/**
 * Arbeidsområdet uten utfasede valg i rollene og de skreddersydde pakkene («fjern stille»). En skreddersydd pakke
 * der alle tilgangene var utfasede, blir tom og fjernes også stille, både fra pakkene og fra rollene som brukte den.
 */
function r_fjern_utgatte(array $ws): array
{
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
 * Utfasede roller fjernes stille.
 */
function r_valider_ider(array $D, mixed $v, string $felt, int $maks, string $type, array $gamle): array
{
    $ut = [];
    foreach (r_liste($v, $felt, $maks) as $id) {
        if (!is_string($id) || !preg_match(ID_RE, $id)) {
            throw new RFeil("Ugyldig id i «{$felt}».", 400, 'felt', ['felt' => $felt]);
        }
        $id = strtolower($id);
        if ($type === 'rolle' && r_utgatt_rolle($id)) {
            continue;
        }
        if (!in_array($id, $gamle, true)) {
            if ($type === 'pakke' && !isset($D['pakker'][$id])) {
                throw new RFeil("Fant ikke Altinn-pakken «{$id}».", 400, 'felt', ['felt' => $felt]);
            }
            if ($type === 'rolle' && !isset($D['roller'][$id])) {
                throw new RFeil("Fant ikke Altinn-rollen «{$id}».", 400, 'felt', ['felt' => $felt]);
            }
        }
        $ut[$id] = true;
    }
    return array_keys($ut);
}

/** Tilgangene i en skreddersydd pakke: hver handling må gis av kilden (Altinn-pakke) i tilganger.json. Altinn-rolle er utfaset som kilde. */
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
            // Altinn-roller er utfaset som kilde for skreddersydde pakker. Bare tilganger som alt står i den lagrede
            // pakken beholdes (uten nye handlinger), så eldre pakker kan lagres uten å miste noe.
            $lagretH = $gamleNokler[$nokkel] ?? null;
            if ($lagretH === null) {
                throw new RFeil("Altinn-roller er utfaset som kilde for skreddersydde pakker. Velg en Altinn-pakke eller enkelttilgang for «{$tid}».", 400, 'felt', ['felt' => 'tilganger']);
            }
            if (array_diff($h, $lagretH) !== []) {
                throw new RFeil("Altinn-roller er utfaset som kilde for skreddersydde pakker: «{$tid}» kan ikke få nye handlinger fra {$kilde}.", 400, 'felt', ['felt' => 'tilganger']);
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
        if ($r === null) {
            continue;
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
            $oppslag['roller'][$rid] = $x === null ? ['navn' => $rid] + $finnesIkke : ['navn' => $x['navn'], 'kilde' => $x['kilde']];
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
                $oppslag['roller'][$kid] ??= $x === null ? ['navn' => $kid] + $finnesIkke : ['navn' => $x['navn'], 'kilde' => $x['kilde']];
            }
        }
        $p = ['id' => $s['id'], 'navn' => $s['navn'], 'beskrivelse' => $s['beskrivelse'], 'lagetFor' => $s['lagetFor'],
            'tilganger' => $s['tilganger'], 'brukesI' => $brukesI[$s['id']] ?? [], 'antall' => r_pakke_antall($D, $s),
            'opprettet' => r_iso($s['opprettet']), 'endret' => r_iso($s['endret'])];
        if ($rediger) {
            $p['endretAv'] = $s['endretAv'] ?? null;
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
            $x['endretAv'] = $r['endretAv'] ?? null;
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
        $ut['meg'] = ['id' => $meg['id'], 'rolle' => $meg['rolle'], 'maskert' => $meg['maskert']];
        $ut['delingslenke'] = r_delingslenke($ws);
        $ut['delingFornyet'] = r_iso($ws['deling']['fornyet']);
        $ut['medlemmer'] = array_map(fn($m) => r_medlemsvisning($m, $meg), $ws['medlemmer']);
    }
    return $ut;
}

function r_medlemsvisning(array $m, ?array $meg): array
{
    return ['id' => $m['id'], 'maskert' => $m['maskert'], 'rolle' => $m['rolle'], 'status' => r_status($m),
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
 *   Altinn-pakke og skreddersydd pakke = Grouping (en samling tjenester, ikke et informasjonsobjekt), aggregert av rollen;
 *   Altinn-rolle = BusinessRole, aggregert av den egne rollen;
 *   tjeneste = ApplicationService: aggregert av pakken, eller betjener (Serving) Altinn-rollen / den egne rollen (enkelttilgang),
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
        array_filter(['kildetype' => 'Egen rolle', 'ansvarlig' => $rolle['ansvarlig']], fn($v) => $v !== ''), $rolle['behov']);
    $nyRel('Assignment', $aktor, $egen);
    $kildeId = [];
    foreach ($sam['kilder'] as $k) {
        if ($k['type'] === R_KILDE_ENKELT) {
            $kildeId[R_KILDE_ENKELT . ':' . R_KILDE_ENKELT] = $egen;
            continue;
        }
        [$type, $kt, $urn] = match ($k['type']) {
            'pakke' => ['Grouping', 'Altinn-pakke', $D['pakker'][$k['id']]['urn'] ?? ''],
            'rolle' => ['BusinessRole', 'Altinn-rolle', $D['roller'][$k['id']]['urn'] ?? ''],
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
                    : ['pakke' => 'Altinn-pakke', 'rolle' => 'Altinn-rolle', 'skreddersydd' => 'Skreddersydd pakke'][$x['type']] . ' ' . $x['navn'] . ' (' . $x['id'] . ')', $k));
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
    // Feil hovednøkkel stopper hele ryddingen før noe slettes (503 «hovednokkel»). Er nøkkelen riktig, er en enkelt fil
    // med en ukjent hovednøkkel en fil som ikke hører til (står i feilloggen): den hoppes over, så resten blir ryddet.
    r_hovednokkel_kontroll();
    @touch($merke);
    $na = time();
    $tall = ['lenker' => 0, 'nokler' => 0, 'grenser' => 0, 'invitasjoner' => 0, 'varslet' => 0, 'slettet' => 0];
    foreach (glob(rsti('lenker', '*.json')) ?: [] as $f) {
        try {
            $l = r_uten_skadet(fn() => r_lenke(basename($f, '.json')));
        } catch (RFeil $e) {
            // Ukjent hovednøkkel: lenken kan ikke brukes. Den slettes når den uansett ville vært utløpt og ryddet.
            if ($e->kode === 'hovednokkel' && (int) @filemtime($f) < $na - R_INVITASJON_LEVETID - R_LENKE_BEHOLD) {
                @unlink($f);
                $tall['lenker']++;
            } elseif ($e->kode !== 'hovednokkel') {
                throw $e;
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
            if ($n !== null && ($k = r_uten_skadet(fn() => r_konto((string) $n['konto']), true)) !== null) {
                $k['nokler'] = array_values(array_diff($k['nokler'] ?? [], [basename($f, '.json')]));
                r_lagre_konto($k);
            }
        }
    }
    foreach (glob(rsti('arbeidsomrader', '*.json')) ?: [] as $f) {
        try {
            r_rydd_ws(basename($f, '.json'), $na, $tall);
        } catch (RFeil $e) {
            // En fil som er avvist eller har en ukjent hovednøkkel (står i feilloggen): den slettes ikke, resten ryddes.
            if ($e->kode !== 'skadet' && $e->kode !== 'hovednokkel') {
                throw $e;
            }
        }
    }
    return $tall;
}

/** Ryddingen av ett arbeidsområde: utløpte invitasjoner, varsel før sletting og sletting etter fristen. */
function r_rydd_ws(string $aid, int $na, array &$tall): void
{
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
            $mottakere = 0;
            $sendt = 0;
            foreach ($ws['medlemmer'] as $m) {
                if ($m['godtatt'] !== null && ($k = r_konto($m['konto'])) !== null) {
                    $mottakere++;
                    $sendt += r_send_trygt(fn() => r_epost_inaktiv($k['epost'], $ws['navn'])) ? 1 : 0;
                }
            }
            if ($mottakere > 0 && $sendt === 0) {
                // Ingen fikk varselet: prøv igjen ved neste rydding, så ingenting slettes uten varsel.
                r_feillogg('varsel før sletting kunne ikke sendes for et arbeidsområde; prøver igjen ved neste rydding');
                return;
            }
            $ws['varslet'] = $na;
            r_skriv_ws($ws);
            $tall['varslet']++;
        } elseif ((int) $ws['varslet'] < $na - R_INAKTIV_FRIST) {
            r_slett_ws($ws);
            $tall['slettet']++;
        }
    }
}

/**
 * Leser én fil der en fil som er avvist som skadet eller endret, skal hoppes over (null), så resten blir behandlet
 * (ryddingen og lista over arbeidsområder). Feil hovednøkkel stopper alt, så ingenting slettes fordi det ikke kunne leses.
 * Med $ukjent hoppes også en enkelt fil med en ukjent hovednøkkel over (bare etter r_hovednokkel_kontroll()).
 */
function r_uten_skadet(callable $les, bool $ukjent = false): ?array
{
    try {
        return $les();
    } catch (RFeil $e) {
        if ($e->kode === 'skadet' || ($ukjent && $e->kode === 'hovednokkel')) {
            return null;
        }
        throw $e;
    }
}

/* ---------- ruter ---------- */

function r_svar(int $status, array $innhold, bool $hode): void
{
    $t = (string) json_encode($innhold, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Content-Length: ' . strlen($t));
    if (!$hode) {
        echo $t;
    }
}

function r_er_rute(string $navn): bool
{
    return in_array($navn, ['konto', 'arbeidsomrade', 'delt'], true);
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
        r_driftssjekk();
        r_klargjor();
        if ($metode !== 'GET' && $metode !== 'HEAD') {
            r_laas();
        }
        [$status, $svar] = r_rute($deler, $metode === 'HEAD' ? 'GET' : $metode, $hode);
        if ($status === 0) {
            return; // fil sendt
        }
        if ($metode !== 'GET' && $metode !== 'HEAD') {
            try {
                r_rydd();
            } catch (Throwable $e) {
                r_feillogg('rydding feilet: ' . $e->getMessage());
            }
        }
        r_svar($status, $svar, $hode);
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
        throw new RFeil('Ukjent rute.', 404, 'rute');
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
                r_logg($ws, $meg['maskert'], 'arbeidsomrade.endret', $navn, "Fra «{$gammelt}».");
                $ws['_meg'] = $meg;
            }
            return [200, r_visning(data(), r_uten_intern($ws), $ws['_meg'])];
        }
        // DELETE
        if (!is_string($b['bekreft'] ?? null) || trim($b['bekreft']) !== $ws['navn']) {
            throw new RFeil('Skriv navnet på arbeidsområdet for å bekrefte.', 400, 'bekreft');
        }
        r_slett_ws(r_uten_intern($ws));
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
        // Ny datanøkkel: den gamle lenken pakket opp den gamle datanøkkelen, og med den kunne den som også har en kopi av
        // lagringsmappa, ellers lest alt som lagres etterpå (også det nye saltet, og dermed den nye lenken). Som ved
        // rotasjon: 1) arbeidsområdet med den nye datanøkkelen (den gamle beholdes så lenge loggen er kryptert med den),
        // 2) loggen med den nye, 3) arbeidsområdet igjen, nå uten den gamle. Et avbrudd etterlater alltid lesbare filer.
        r_les_logg((string) $ws['id']);
        $ws['endret'] = time();
        r_skriv_ws($ws, random_bytes(32));
        r_logg($ws, $meg['maskert'], 'deling.fornyet', '', 'Den gamle lenken virker ikke lenger.');
        r_skriv_ws($ws);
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

function r_konto_vis(): array
{
    $k = r_innlogget();
    $ws = [];
    foreach ($k['arbeidsomrader'] ?? [] as $aid) {
        // Et arbeidsområde som er avvist (skadet eller endret utenfor Navigatøren, se feilloggen), vises ikke i lista,
        // men de andre gjør det. Feil hovednøkkel gir fortsatt 503 for hele svaret.
        $w = r_uten_skadet(fn() => r_ws($aid));
        $m = $w === null ? null : r_medlem($w, $k['id']);
        if ($m !== null) {
            $ws[] = ['id' => $aid, 'navn' => $w['navn'], 'rolle' => $m['rolle'], 'roller' => count($w['roller']),
                'pakker' => count($w['pakker']), 'endret' => r_iso($w['endret'])];
        }
    }
    usort($ws, fn($a, $b) => sammenlign_norsk($a['navn'], $b['navn']));
    return [200, ['maskert' => r_masker($k['epost']), 'arbeidsomrader' => $ws]];
}

function r_lenke_send(): array
{
    $b = r_kropp();
    $epost = r_normal_epost($b['epost'] ?? null);
    $g = rk()['grenser'];
    r_grense('ip|' . r_ip(), (int) $g['ipPerTime']);
    $kid = r_konto_id($epost);
    r_grense('epost|' . $kid, (int) $g['epostPerTime'], (int) $g['epostMellomrom']);
    $k = r_konto($kid);
    $ny = $k === null || ($k['arbeidsomrader'] ?? []) === [];
    $token = r_token();
    $lenke = r_basis_url() . '#/roller/inn/' . $token;
    $data = ['type' => $ny ? 'ny' : 'inn', 'konto' => $kid, 'opprettet' => time(), 'utloper' => time() + R_INN_LEVETID, 'brukt' => null];
    if ($k === null) {
        $data['epost'] = $epost; // slettes sammen med lenken etter 24 timer
    }
    r_lagre_lenke(r_hash($token), $data);
    if (!r_send_trygt(fn() => r_epost_innlogging($epost, $lenke, $ny))) {
        // Feilen gjelder utsendingen (SMTP-tjeneren), ikke adressen: svaret er det samme for alle adresser, så det sier
        // ikke noe om hvem som har en konto. Lenken som ikke kom fram, slettes.
        r_slett(rsti('lenker', r_hash($token) . '.json'));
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
        throw new RFeil('Hver innloggingslenke kan bare brukes én gang. Be om en ny lenke for å logge inn her.', 410, 'brukt');
    }
    if ((int) $l['utloper'] < time()) {
        throw new RFeil($l['type'] === 'invitasjon' ? 'Invitasjonen er utløpt. Be eieren sende den på nytt.'
            : 'Innloggingslenker virker i 30 minutter. Denne lenken er eldre enn det. Be om en ny lenke.', 410, 'utlopt');
    }
    $l['brukt'] = time();
    r_lagre_lenke($hash, $l);
    $k = r_konto((string) $l['konto']);
    $aid = null;
    if ($l['type'] === 'inn') {
        if ($k === null || ($k['arbeidsomrader'] ?? []) === []) {
            $ugyldig();
        }
    } elseif ($l['type'] === 'ny') {
        if ($k === null) {
            if (!isset($l['epost'])) {
                $ugyldig();
            }
            $k = ['id' => (string) $l['konto'], 'epost' => (string) $l['epost'], 'opprettet' => time(), 'arbeidsomrader' => [], 'invitasjoner' => [], 'nokler' => []];
        }
        unset($l['epost']);
        r_lagre_lenke($hash, $l);
        if (($k['arbeidsomrader'] ?? []) === []) {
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
                $maskert = $m['maskert'];
            }
        }
        unset($m);
        if (!$funnet) {
            $ugyldig();
        }
        r_lagre_ws($ws);
        r_logg($ws, $maskert, 'redaktor.godtatt', $maskert, 'Ble redaktør.');
        $k['invitasjoner'] = array_values(array_diff($k['invitasjoner'] ?? [], [$ws['id']]));
        $k['arbeidsomrader'] = array_values(array_unique(array_merge($k['arbeidsomrader'] ?? [], [$ws['id']])));
        $aid = $ws['id'];
    } else {
        $ugyldig();
    }
    $nokkel = r_ny_nokkel($k);
    r_lagre_konto($k);
    return [200, ['nokkel' => $nokkel, 'maskert' => r_masker($k['epost']), 'arbeidsomrade' => $aid]];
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

/** «Fjern min e-postadresse»: fjerner personen som redaktør overalt og sletter kontoen. */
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
                    r_logg($ws, $m['maskert'], 'redaktor.forlot', $m['maskert'], 'Fjernet e-postadressen sin. Endringer personen har gjort, står fortsatt i loggen.');
                }
                break;
            }
        }
    }
    $k['arbeidsomrader'] = [];
    $k['invitasjoner'] = [];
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
        $ws = r_ws_redaktor($aid, $k);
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
        r_logg($ws, $meg['maskert'], 'redaktor.invitert', $nytt['maskert'], ($sendt ? 'Invitasjon sendt på e-post. Utløper ' : 'Invitasjonen er lagret, men e-posten kunne ikke sendes. Utløper ') . date('j.n.Y', time() + R_INVITASJON_LEVETID) . '.');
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
        r_logg($ws, $meg['maskert'], 'redaktor.sendt', $mal['maskert'], ($sendt ? '' : 'E-posten kunne ikke sendes. ') . 'Utløper ' . date('j.n.Y', time() + R_INVITASJON_LEVETID) . '.');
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
    $kt = r_konto($mal['konto']);
    if ($kt !== null) {
        $kt['arbeidsomrader'] = array_values(array_diff($kt['arbeidsomrader'] ?? [], [$aid]));
        $kt['invitasjoner'] = array_values(array_diff($kt['invitasjoner'] ?? [], [$aid]));
        r_lagre_konto($kt);
        r_konto_rydd($kt['id']);
    }
    if ($selv) {
        r_logg($ws, $meg['maskert'], 'redaktor.forlot', $mal['maskert'], 'Endringer personen har gjort, står fortsatt i loggen.');
    } elseif ($mal['godtatt'] === null) {
        r_logg($ws, $meg['maskert'], 'redaktor.trukket', $mal['maskert'], 'Invitasjonslenken virker ikke lenger.');
    } else {
        r_logg($ws, $meg['maskert'], 'redaktor.fjernet', $mal['maskert'], 'Personen kan ikke lenger endre. Har personen delingslenken, kan hen fortsatt lese.');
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
    return r_send_trygt(fn() => r_epost_invitasjon($epost, $lenke, $ws['navn'], $meg['maskert']));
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
    r_logg($ws, $meg['maskert'], 'eier.overfort', $ny['maskert'], 'Ny eier av arbeidsområdet.');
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
    foreach ([['pakker', 'Altinn-pakken', 'Altinn-pakkene', $navnP], ['altinnRoller', 'Altinn-rollen', 'Altinn-rollene', $navnR],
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
        $deler[] = (count($r['pakker']) > 1 ? 'Altinn-pakkene ' : 'Altinn-pakken ') . r_sitat(array_map(fn($id) => $D['pakker'][$id]['navn'] ?? $id, $r['pakker']));
    }
    if ($r['altinnRoller']) {
        $deler[] = (count($r['altinnRoller']) > 1 ? 'Altinn-rollene ' : 'Altinn-rollen ') . r_sitat(array_map(fn($id) => $D['roller'][$id]['navn'] ?? $id, $r['altinnRoller']));
    }
    if ($r['skreddersydde']) {
        $skr = array_column($ws['pakker'], 'navn', 'id');
        $deler[] = (count($r['skreddersydde']) > 1 ? 'de skreddersydde pakkene ' : 'den skreddersydde pakken ') . r_sitat(array_map(fn($id) => $skr[$id] ?? $id, $r['skreddersydde']));
    }
    if ($r['enkelttilganger'] ?? []) {
        $deler[] = (count($r['enkelttilganger']) > 1 ? 'enkelttilgangene ' : 'enkelttilgangen ')
            . r_sitat(array_map(fn($e) => $D['tjenester'][$e['tjeneste']]['tittel'] ?? $e['tjeneste'], $r['enkelttilganger']));
    }
    return $deler === [] ? 'Tom rolle.' : ucfirst(implode(' og ', $deler)) . '.';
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
        $i = r_finn($ws['roller'], $rest[0]) ?? throw new RFeil('Fant ikke rollen.', 404, 'ikke-funnet');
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
    $ws = r_ws_redaktor($aid, $k);
    $meg = $ws['_meg'];
    $ws = r_fjern_utgatte(r_uten_intern($ws)); // utfasede valg lagres ikke igjen
    if ($n === 0) {
        r_metode($m, ['POST']);
        if (count($ws['roller']) >= R_MAKS_ROLLER) {
            throw new RFeil('Et arbeidsområde kan ha høyst ' . R_MAKS_ROLLER . ' roller.', 409, 'grense');
        }
        $r = r_rolle_fra($D, $ws, r_kropp(), null);
        r_unikt_navn($ws['roller'], $r['navn'], null, 'en rolle');
        $r = ['id' => 'r' . bin2hex(random_bytes(6))] + $r + ['opprettet' => time(), 'endret' => time(), 'endretAv' => $meg['maskert']];
        $ws['roller'][] = $r;
        r_lagre_ws($ws);
        r_logg($ws, $meg['maskert'], 'rolle.opprettet', $r['navn'], r_rolle_innhold($D, $ws, $r));
        return [201, ['rolle' => $r['id']] + r_visning($D, $ws, $meg)];
    }
    if ($n !== 1) {
        throw new RFeil('Ukjent rute.', 404, 'rute');
    }
    r_metode($m, ['PUT', 'DELETE']);
    $i = r_finn($ws['roller'], $rest[0]) ?? throw new RFeil('Fant ikke rollen.', 404, 'ikke-funnet');
    $gammel = $ws['roller'][$i];
    if ($m === 'DELETE') {
        array_splice($ws['roller'], $i, 1);
        r_lagre_ws($ws);
        $skr = array_column($ws['pakker'], 'navn', 'id');
        $beholdt = array_map(fn($id) => $skr[$id] ?? $id, $gammel['skreddersydde']);
        r_logg($ws, $meg['maskert'], 'rolle.slettet', $gammel['navn'], $beholdt ? 'De skreddersydde pakkene ' . r_sitat($beholdt) . ' er beholdt.' : 'Rollen er fjernet.');
        return [200, r_visning($D, $ws, $meg)];
    }
    $r = r_rolle_fra($D, $ws, r_kropp(), $gammel);
    r_unikt_navn($ws['roller'], $r['navn'], $gammel['id'], 'en rolle');
    $r['endret'] = time();
    $r['endretAv'] = $meg['maskert'];
    $ws['roller'][$i] = $r;
    r_lagre_ws($ws);
    r_logg($ws, $meg['maskert'], 'rolle.endret', $r['navn'], r_rolle_endringer($D, $ws, $gammel, $r));
    return [200, r_visning($D, $ws, $meg)];
}

/* ---------- skreddersydde pakker ---------- */

function r_pakker_rute(string $aid, array $rest, string $m): array
{
    $n = count($rest);
    $D = data();
    $k = r_innlogget();
    $ws = r_ws_redaktor($aid, $k);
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
            throw new RFeil('forRolle må være id-en til en rolle.', 400, 'felt', ['felt' => 'forRolle']);
        }
        $ri = null;
        if (is_string($fr) && $fr !== '') {
            $ri = r_finn($ws['roller'], $fr);
            if ($ri === null) {
                throw new RFeil('Fant ikke rollen pakken skulle legges til (forRolle).', 400, 'felt', ['felt' => 'forRolle']);
            }
            if (count($ws['roller'][$ri]['skreddersydde']) >= R_MAKS_SKR_I_ROLLE) {
                throw new RFeil('Rollen har allerede så mange skreddersydde pakker som er tillatt.', 409, 'grense');
            }
        }
        $navn = r_tekst($b['navn'] ?? '', 'navn', R_NAVN_MAKS, true);
        r_unikt_navn($ws['pakker'], $navn, null, 'en skreddersydd pakke');
        $t = r_valider_tilganger($D, $b['tilganger'] ?? null, []);
        if ($t === []) {
            throw new RFeil('Pakken må ha minst én tilgang.', 400, 'felt', ['felt' => 'tilganger']);
        }
        $s = ['id' => 'p' . bin2hex(random_bytes(6)), 'navn' => $navn, 'beskrivelse' => r_tekst($b['beskrivelse'] ?? '', 'beskrivelse', R_TEKST_MAKS, false, true),
            'lagetFor' => $ri === null ? null : $ws['roller'][$ri]['id'], 'tilganger' => $t, 'opprettet' => time(), 'endret' => time(), 'endretAv' => $meg['maskert']];
        $ws['pakker'][] = $s;
        if ($ri !== null) {
            $ws['roller'][$ri]['skreddersydde'][] = $s['id'];
            $ws['roller'][$ri]['endret'] = time();
            $ws['roller'][$ri]['endretAv'] = $meg['maskert'];
        }
        r_lagre_ws($ws);
        $a = r_pakke_antall($D, $s);
        $hvor = $ri === null ? 'Felles for arbeidsområdet, ikke lagt til noen rolle ennå.' : "Laget for rollen {$ws['roller'][$ri]['navn']}.";
        r_logg($ws, $meg['maskert'], 'pakke.opprettet', $navn, "$hvor {$a['tjenester']} tjenester, {$a['tilganger']} tilganger.");
        if ($ri !== null) {
            r_logg($ws, $meg['maskert'], 'rolle.endret', $ws['roller'][$ri]['navn'], "La til den skreddersydde pakken «{$navn}».");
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
        r_logg($ws, $meg['maskert'], 'pakke.slettet', $gammel['navn'], $bruker
            ? 'Fjernet fra ' . (count($bruker) > 1 ? 'rollene ' : 'rollen ') . r_sitat(array_column($bruker, 'navn')) . '.' : 'Pakken var ikke i bruk.');
        return [200, r_visning($D, $ws, $meg)];
    }
    $b = r_kropp();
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
    $s['endret'] = time();
    $s['endretAv'] = $meg['maskert'];
    $ws['pakker'][$i] = $s;
    r_lagre_ws($ws);
    r_logg($ws, $meg['maskert'], 'pakke.endret', $s['navn'], r_pakke_endringer($D, $gammel, $s, count($bruker)));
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
    $tekst = ($deler ? implode('. ', $deler) . '.' : 'Ingen endringer i innholdet.') . ' Gjelder ' . $antRoller . ($antRoller === 1 ? ' rolle.' : ' roller.');
    return $tekst;
}
