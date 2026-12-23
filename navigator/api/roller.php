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
 *   kontoer/<hmac(e-post)>.json   e-postadressen (det eneste stedet den lagres), arbeidsområder, nøkkel-hasher
 *   arbeidsomrader/<aid>.json     navn, medlemmer (intern konto-id + maskert adresse), roller, skreddersydde pakker
 *   logg/<aid>.json               endringslogg (12 måneder)
 *   nokler/<sha256>.json          innlogging i en nettleser (nøkkelen selv lagres ikke)
 *   lenker/<sha256>.json          engangslenker (innlogging 30 min, invitasjon 7 dager; slettes etter 24 t / ved utløp)
 *   grenser/<sha256>.json         rate-begrensning
 *   .hemmelighet                  serverhemmelighet (HMAC) hvis den ikke står i konfig
 *   epost.logg                    bare i utvikling (epost.metode = logg)
 * Alle skrivinger skjer under én fillås (.laas) og atomisk (tmp + rename).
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
 * versjon=3|2|begge gjelder som i resten av API-et: Altinn 2-elementer regnes bare med når det er slått på.
 * Lagrede valg som peker på Altinn 2 blir stående og merkes «skjult» i oppslagene når Altinn 2 er av.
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
        'epost' => [
            'metode' => 'logg', // logg | mail | smtp
            'fra' => 'ikke-svar@localhost',
            'fraNavn' => 'Navigatøren',
            'smtp' => ['vert' => '', 'port' => 587, 'kryptering' => 'tls', 'bruker' => '', 'passord' => '', 'tidsavbrudd' => 15],
        ],
        'grenser' => ['epostMellomrom' => 60, 'epostPerTime' => 5, 'ipPerTime' => 20, 'invitasjonerPerTime' => 20,
            'invitasjonerPerKontoPerTime' => 30],
    ], $fil);
    $k['_konfigfil'] = $finnes;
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
    file_put_contents($tmp, $ny);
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

function r_skriv(string $sti, array $data, int $maks = 0): void
{
    $t = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    if ($maks > 0 && strlen($t) > $maks) {
        throw new RFeil('Arbeidsområdet er for stort. Fjern noe før du legger til mer.', 413, 'for-stort');
    }
    $tmp = $sti . '.' . getmypid() . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($tmp, $t, LOCK_EX) === false) {
        throw new RFeil('Kunne ikke lagre.', 503, 'lagring');
    }
    @chmod($tmp, 0600);
    if (!@rename($tmp, $sti)) {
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

/** Minimal SMTP-klient: STARTTLS eller implisitt TLS, AUTH LOGIN, én mottaker. */
function r_smtp(array $s, string $fra, string $fraNavn, string $til, string $emne, string $tekst): void
{
    r_smtp_sjekk($s);
    $krypt = (string) ($s['kryptering'] ?? 'tls');
    $vert = (string) $s['vert'];
    $adr = ($krypt === 'ssl' ? 'ssl://' : 'tcp://') . $vert . ':' . (int) $s['port'];
    $ctx = stream_context_create(['ssl' => ['verify_peer' => true, 'verify_peer_name' => true, 'peer_name' => $vert]]);
    $c = @stream_socket_client($adr, $en, $es, (float) ($s['tidsavbrudd'] ?? 15), STREAM_CLIENT_CONNECT, $ctx);
    if ($c === false) {
        throw new RuntimeException("SMTP: får ikke kontakt ($es)");
    }
    stream_set_timeout($c, (int) ($s['tidsavbrudd'] ?? 15));
    $les = function (int $forventet) use ($c): string {
        $svar = '';
        while (($l = fgets($c, 1024)) !== false) {
            $svar .= $l;
            if (strlen($l) < 4 || $l[3] === ' ') {
                break;
            }
        }
        if ((int) substr($svar, 0, 3) !== $forventet) {
            throw new RuntimeException('SMTP: uventet svar: ' . trim($svar));
        }
        return $svar;
    };
    $si = function (string $kmd, int $forventet) use ($c, $les): string {
        fwrite($c, $kmd . "\r\n");
        return $les($forventet);
    };
    try {
        $les(220);
        $navn = preg_replace('/[^A-Za-z0-9.-]/', '', (string) (gethostname() ?: 'localhost'));
        $si("EHLO $navn", 250);
        if ($krypt === 'tls') {
            $si('STARTTLS', 220);
            if (!stream_socket_enable_crypto($c, true, STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT | STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT)) {
                throw new RuntimeException('SMTP: STARTTLS feilet');
            }
            $si("EHLO $navn", 250);
        }
        if ((string) ($s['bruker'] ?? '') !== '') {
            $si('AUTH LOGIN', 334);
            $si(base64_encode((string) $s['bruker']), 334);
            $si(base64_encode((string) $s['passord']), 235);
        }
        $si("MAIL FROM:<$fra>", 250);
        $si("RCPT TO:<$til>", 250);
        $si('DATA', 354);
        $kropp = preg_replace('/^\./m', '..', str_replace(["\r\n", "\r"], "\n", $tekst));
        $melding = 'From: ' . mb_encode_mimeheader($fraNavn, 'UTF-8', 'Q') . " <$fra>\r\nTo: <$til>\r\n"
            . 'Subject: ' . mb_encode_mimeheader($emne, 'UTF-8', 'Q') . "\r\nDate: " . date('r') . "\r\n"
            . 'Message-ID: <' . bin2hex(random_bytes(12)) . '@' . substr(strrchr($fra, '@') ?: '@localhost', 1) . ">\r\n"
            . "MIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\nAuto-Submitted: auto-generated\r\n\r\n"
            . str_replace("\n", "\r\n", $kropp) . "\r\n.";
        $si($melding, 250);
        $si('QUIT', 221);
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
    return preg_match('/^[0-9a-f]{64}\z/', $kid) ? r_les(rsti('kontoer', "$kid.json")) : null;
}

function r_lagre_konto(array $k): void
{
    r_skriv(rsti('kontoer', $k['id'] . '.json'), $k);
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

function r_ws(string $aid): ?array
{
    return preg_match('/^[0-9a-f]{20}\z/', $aid) ? r_les(rsti('arbeidsomrader', "$aid.json")) : null;
}

function r_lagre_ws(array &$ws): void
{
    $ws['endret'] = time();
    r_skriv(rsti('arbeidsomrader', $ws['id'] . '.json'), $ws, R_MAKS_FIL);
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

/** $detaljerA2: hele teksten når den nevner Altinn 2-valg; $detaljer er da teksten uten dem (vises med Altinn 2 av). */
function r_logg(array $ws, string $av, string $type, string $objekt, string $detaljer, ?string $detaljerA2 = null): void
{
    $fil = rsti('logg', $ws['id'] . '.json');
    $l = r_les($fil) ?? [];
    $grense = time() - R_LOGG_BEHOLD;
    $l = array_values(array_filter($l, fn($x) => (int) ($x['tid'] ?? 0) >= $grense));
    $x = ['tid' => time(), 'av' => $av, 'type' => $type, 'objekt' => $objekt, 'detaljer' => $detaljer];
    if ($detaljerA2 !== null && $detaljerA2 !== $detaljer) {
        $x['detaljerA2'] = $detaljerA2;
    }
    $l[] = $x;
    if (count($l) > R_LOGG_MAKS) {
        $l = array_slice($l, -R_LOGG_MAKS);
    }
    r_skriv($fil, $l);
}

function r_loggvisning(array $ws, string $versjon): array
{
    $grense = time() - R_LOGG_BEHOLD;
    $ut = [];
    foreach (array_reverse(r_les(rsti('logg', $ws['id'] . '.json')) ?? []) as $x) {
        if ((int) $x['tid'] < $grense) {
            continue;
        }
        [$navn, $kat] = R_LOGGTYPER[$x['type']] ?? [$x['type'], 'annet'];
        $ut[] = ['tid' => r_iso((int) $x['tid']), 'av' => $x['av'], 'type' => $x['type'], 'handling' => $navn, 'kategori' => $kat,
            'objekt' => $x['objekt'], 'detaljer' => $versjon !== '3' && isset($x['detaljerA2']) ? $x['detaljerA2'] : $x['detaljer']];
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

function r_er_a2_rolle(array $D, string $rid): bool
{
    $r = $D['roller'][$rid] ?? null;
    return $r !== null && !rolle_synlig($D, $r, '3');
}

/*
 * Altinn 2-regelen for lagrede valg: Altinn 2 vises bare når det eksplisitt er slått på (versjon=begge|2).
 * Et Altinn 2-valg (Altinn 2-rolle, Altinn 2-tjeneste, eller tilgang fra en Altinn 2-rolle) som ble lagret mens
 * Altinn 2 var på, beholdes på serveren, men sendes ikke ut i noen form når Altinn 2 er av (versjon=3):
 * ikke i visningen, ikke i samlet tilgang, eksport eller endringslogg. Ved lagring med Altinn 2 av legges de
 * skjulte valgene tilbake (r_behold_a2_*), så de ikke forsvinner fordi brukeren ikke kunne se dem.
 */
function r_tj_a2(array $D, string $tid): bool
{
    return isset($D['tjenester'][$tid]) && !tjeneste_synlig($D, $tid, '3');
}

function r_tilgang_a2(array $D, array $t): bool
{
    [$kt, $kid] = explode(':', (string) $t['kilde'], 2) + [1 => ''];
    return r_tj_a2($D, (string) $t['tjeneste']) || ($kt === 'rolle' && r_er_a2_rolle($D, $kid));
}

function r_rolle_uten_a2(array $D, array $r): array
{
    $r['altinnRoller'] = array_values(array_filter($r['altinnRoller'], fn($id) => !r_er_a2_rolle($D, (string) $id)));
    $r['enkelttilganger'] = array_values(array_filter($r['enkelttilganger'] ?? [], fn($e) => !r_tj_a2($D, (string) $e['tjeneste'])));
    return $r;
}

function r_pakke_uten_a2(array $D, array $s): array
{
    $s['tilganger'] = array_values(array_filter($s['tilganger'], fn($t) => !r_tilgang_a2($D, $t)));
    return $s;
}

function r_ws_uten_a2(array $D, array $ws): array
{
    $ws['roller'] = array_map(fn($r) => r_rolle_uten_a2($D, $r), $ws['roller']);
    $ws['pakker'] = array_map(fn($p) => r_pakke_uten_a2($D, $p), $ws['pakker']);
    return $ws;
}

/** Med Altinn 2 av: legg skjulte Altinn 2-valg fra den lagrede rollen tilbake etter en endring. */
function r_behold_a2_rolle(array $D, array $ny, array $gammel, array $b): array
{
    if (array_key_exists('altinnRoller', $b)) {
        foreach ($gammel['altinnRoller'] as $id) {
            if (r_er_a2_rolle($D, (string) $id) && !in_array($id, $ny['altinnRoller'], true)) {
                $ny['altinnRoller'][] = $id;
            }
        }
    }
    if (array_key_exists('enkelttilganger', $b)) {
        $har = array_column($ny['enkelttilganger'], 'tjeneste');
        foreach ($gammel['enkelttilganger'] ?? [] as $e) {
            if (r_tj_a2($D, (string) $e['tjeneste']) && !in_array($e['tjeneste'], $har, true)) {
                $ny['enkelttilganger'][] = $e;
            }
        }
    }
    return $ny;
}

/** Med Altinn 2 av: legg skjulte Altinn 2-tilganger fra den lagrede pakken tilbake etter en endring. */
function r_behold_a2_tilganger(array $D, array $ny, array $gamle): array
{
    $har = array_map(fn($t) => $t['tjeneste'] . '|' . $t['kilde'], $ny);
    foreach ($gamle as $t) {
        if (r_tilgang_a2($D, $t) && !in_array($t['tjeneste'] . '|' . $t['kilde'], $har, true)) {
            $ny[] = $t;
        }
    }
    return $ny;
}

/** Loggtekst uten Altinn 2 når hele teksten nevner Altinn 2-valg som ikke vises med Altinn 2 av. */
function r_logg_uten_a2(string $uten, string $full, string $tom): string
{
    return $uten === $tom && $full !== $tom ? 'Ingen endringer i innholdet som vises med innstillingene dine.' : $uten;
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
function r_enkelt_handlinger(array $D, string $tid, string $versjon): array
{
    $h = [];
    foreach ($D['tilganger'][$tid] ?? [] as $k => $l) {
        [$typ, $id] = explode(':', (string) $k, 2) + [1 => ''];
        if ($typ === 'rolle' && $versjon === '3' && r_er_a2_rolle($D, $id)) {
            continue;
        }
        $h = array_merge($h, $l);
    }
    return r_handlingssort($h);
}

/** Handlingene en kilde gir for tjenesten i dagens data, eller null om kilden ikke gir den. */
function r_kilde_gir(array $D, string $tid, string $kilde, string $versjon): ?array
{
    if ($kilde === R_KILDE_ENKELT) {
        return tjeneste_synlig($D, $tid, $versjon) && !empty($D['tjenester'][$tid]['enkeltvis']) ? r_enkelt_handlinger($D, $tid, $versjon) : null;
    }
    return $D['tilganger'][$tid][$kilde] ?? null;
}

/** Hva en lagret tilgang gir i dag: snittet med det kilden gir (tom liste når tjenesten mangler regler), null = ingenting. */
function r_gir_na(array $D, string $tid, string $kilde, array $h, string $versjon): ?array
{
    $gir = r_kilde_gir($D, $tid, $kilde, $versjon);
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
function r_sjekk_enkelt(array $D, string $tid, array $h, ?array $gammel, string $versjon, string $felt): array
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
    if ($gammel === null && (empty($t['enkeltvis']) || !tjeneste_synlig($D, $tid, $versjon))) {
        throw new RFeil("Tjenesten «{$t['tittel']}» kan ikke delegeres enkeltvis.", 400, 'felt', ['felt' => $felt]);
    }
    $tillatt = r_enkelt_handlinger($D, $tid, $versjon === '3' ? '3' : 'begge');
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
function r_valider_enkelttilganger(array $D, mixed $v, array $gamle, string $versjon): array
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
        $h = array_merge($ut[$tid]['handlinger'] ?? [], $h);
        $ut[$tid] = ['tjeneste' => $tid, 'handlinger' => r_sjekk_enkelt($D, $tid, $h, $gm[$tid] ?? null, $versjon, 'enkelttilganger')];
    }
    return array_values($ut);
}

/** Validerer en id-liste mot dataene. Id-er som allerede var lagret, beholdes selv om de nå er borte eller Altinn 2. */
function r_valider_ider(array $D, mixed $v, string $felt, int $maks, string $type, array $gamle, string $versjon): array
{
    $ut = [];
    foreach (r_liste($v, $felt, $maks) as $id) {
        if (!is_string($id) || !preg_match(ID_RE, $id)) {
            throw new RFeil("Ugyldig id i «{$felt}».", 400, 'felt', ['felt' => $felt]);
        }
        $id = strtolower($id);
        if (!in_array($id, $gamle, true)) {
            if ($type === 'pakke' && !isset($D['pakker'][$id])) {
                throw new RFeil("Fant ikke Altinn-pakken «{$id}».", 400, 'felt', ['felt' => $felt]);
            }
            if ($type === 'rolle') {
                if (!isset($D['roller'][$id])) {
                    throw new RFeil("Fant ikke Altinn-rollen «{$id}».", 400, 'felt', ['felt' => $felt]);
                }
                if ($versjon === '3' && r_er_a2_rolle($D, $id)) {
                    throw new RFeil("Fant ikke Altinn-rollen «{$id}».", 400, 'felt', ['felt' => $felt]);
                }
            }
        }
        $ut[$id] = true;
    }
    return array_keys($ut);
}

/** Tilgangene i en skreddersydd pakke: hver handling må gis av kilden (Altinn-pakke) i tilganger.json. Altinn-rolle er utfaset som kilde. */
function r_valider_tilganger(array $D, mixed $v, array $gamle, string $versjon): array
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
        if ($kilde === R_KILDE_ENKELT) {
            $h = r_liste($x['handlinger'], 'handlinger', 50);
            if (array_filter($h, fn($a) => !is_string($a)) !== []) {
                throw new RFeil('Ugyldig handling i «tilganger».', 400, 'felt', ['felt' => 'tilganger']);
            }
            $nokkel = "$tid|$kilde";
            $h = array_merge($ut[$nokkel]['handlinger'] ?? [], $h);
            $ut[$nokkel] = ['tjeneste' => $tid, 'handlinger' => r_sjekk_enkelt($D, $tid, $h, $gamleNokler[$nokkel] ?? null, $versjon, 'tilganger'), 'kilde' => $kilde];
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
            if ($gammel === null && $versjon === '3') {
                $kildeA2 = $km[1] === 'rolle' ? r_er_a2_rolle($D, $km[2]) : false;
                if (!tjeneste_synlig($D, $tid, '3') || $kildeA2) {
                    throw new RFeil("Kilden gir ikke tjenesten «{$tid}».", 400, 'felt', ['felt' => 'tilganger']);
                }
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

function r_samlet(array $D, array $ws, array $rolle, string $versjon): array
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
        foreach (pakke_tilganger($D, $p, $versjon) as $tid => $h) {
            $legg((string) $tid, $h, $k);
        }
    }
    foreach ($rolle['altinnRoller'] as $rid) {
        $r = $D['roller'][$rid] ?? null;
        if ($r === null || !rolle_synlig($D, $r, $versjon === '2' ? 'begge' : $versjon)) {
            continue;
        }
        $k = ['type' => 'rolle', 'id' => $rid, 'navn' => $r['navn']];
        $kilder[] = $k;
        foreach ($D['perRolle'][$rid] ?? [] as $tid => $h) {
            if (tjeneste_synlig($D, (string) $tid, $versjon)) {
                $legg((string) $tid, $h, $k);
            }
        }
        foreach ($r['pakker'] ?? [] as $pid) {
            if (isset($D['pakker'][$pid])) {
                foreach (pakke_tilganger($D, $D['pakker'][$pid], $versjon) as $tid => $h) {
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
            [$kt, $kid] = explode(':', $t['kilde'], 2) + [1 => ''];
            if (!tjeneste_synlig($D, $t['tjeneste'], $versjon) || ($kt === 'rolle' && $versjon === '3' && r_er_a2_rolle($D, $kid))) {
                continue;
            }
            // Kan aldri gi mer enn kilden gir i dagens data.
            $h = r_gir_na($D, $t['tjeneste'], $t['kilde'], $t['handlinger'], $versjon);
            if ($h !== null) {
                $legg($t['tjeneste'], $h, $k);
            }
        }
    }
    // Kilden «Enkelttilgang» tas med når rollen har enkelttilganger som vises med valgt Altinn-versjon.
    $synligeEnkelt = array_filter($rolle['enkelttilganger'] ?? [], fn($e) => $versjon !== '3' || !r_tj_a2($D, (string) $e['tjeneste']));
    if ($synligeEnkelt !== []) {
        $k = ['type' => R_KILDE_ENKELT, 'id' => R_KILDE_ENKELT, 'navn' => 'Enkelttilgang'];
        $kilder[] = $k;
        foreach ($synligeEnkelt as $e) {
            $h = r_gir_na($D, $e['tjeneste'], R_KILDE_ENKELT, $e['handlinger'], $versjon);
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

function r_pakke_antall(array $D, array $s, string $versjon): array
{
    $tj = [];
    $n = 0;
    $eiere = [];
    foreach ($s['tilganger'] as $t) {
        if (!tjeneste_synlig($D, $t['tjeneste'], $versjon)) {
            continue;
        }
        $h = r_gir_na($D, $t['tjeneste'], $t['kilde'], $t['handlinger'], $versjon);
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

function r_visning(array $D, array $ws, ?array $meg, string $versjon): array
{
    if ($versjon === '3') {
        $ws = r_ws_uten_a2($D, $ws); // Altinn 2 av: lagrede Altinn 2-valg sendes ikke ut
    }
    $rediger = $meg !== null;
    $oppslag = ['pakker' => [], 'roller' => [], 'tjenester' => []];
    $merk = function (bool $a2, bool $finnes) use ($versjon): array {
        $x = [];
        if (!$finnes) {
            $x['finnesIkke'] = true;
        } elseif ($versjon === '3' && $a2) {
            $x['skjult'] = true; // lagret valg fra Altinn 2, som er slått av i Innstillinger
        } elseif ($versjon !== '3') {
            $x['altinn2'] = $a2;
        }
        return $x;
    };
    $tjOppslag = function (string $tid) use ($D, $merk, $versjon): array {
        $tj = $D['tjenester'][$tid] ?? null;
        return $tj === null ? ['tittel' => $tid] + $merk(false, false)
            : ['tittel' => $tj['tittel'], 'eier' => $tj['eier'], 'eierId' => $tj['eierId'], 'enkeltvis' => !empty($tj['enkeltvis']),
                'enkeltHandlinger' => r_enkelt_handlinger($D, $tid, $versjon)] + $merk((bool) $tj['altinn2'], true);
    };
    $brukesI = [];
    foreach ($ws['roller'] as $r) {
        foreach ($r['skreddersydde'] as $sid) {
            $brukesI[$sid][] = $r['id'];
        }
        foreach ($r['pakker'] as $pid) {
            $p = $D['pakker'][$pid] ?? null;
            $oppslag['pakker'][$pid] = $p === null ? ['navn' => $pid] + $merk(false, false)
                : ['navn' => $p['navn'], 'omrade' => $p['omrade'], 'omradeNavn' => $D['omrader'][$p['omrade']]['navn'] ?? '',
                    'tjenester' => count(pakke_tilganger($D, $p, $versjon))] + $merk(false, true);
        }
        foreach ($r['altinnRoller'] as $rid) {
            $x = $D['roller'][$rid] ?? null;
            $oppslag['roller'][$rid] = $x === null ? ['navn' => $rid] + $merk(false, false)
                : ['navn' => $x['navn'], 'kilde' => $versjon === '3' && r_er_a2_rolle($D, $rid) ? '' : $x['kilde']] + $merk(r_er_a2_rolle($D, $rid), true);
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
                $oppslag['pakker'][$kid] ??= $p === null ? ['navn' => $kid] + $merk(false, false)
                    : ['navn' => $p['navn'], 'omrade' => $p['omrade'], 'omradeNavn' => $D['omrader'][$p['omrade']]['navn'] ?? '',
                        'tjenester' => count(pakke_tilganger($D, $p, $versjon))] + $merk(false, true);
            } else {
                $x = $D['roller'][$kid] ?? null;
                $oppslag['roller'][$kid] ??= $x === null ? ['navn' => $kid] + $merk(false, false)
                    : ['navn' => $x['navn'], 'kilde' => $versjon === '3' && r_er_a2_rolle($D, $kid) ? '' : $x['kilde']] + $merk(r_er_a2_rolle($D, $kid), true);
            }
        }
        $p = ['id' => $s['id'], 'navn' => $s['navn'], 'beskrivelse' => $s['beskrivelse'], 'lagetFor' => $s['lagetFor'],
            'tilganger' => $s['tilganger'], 'brukesI' => $brukesI[$s['id']] ?? [], 'antall' => r_pakke_antall($D, $s, $versjon),
            'opprettet' => r_iso($s['opprettet']), 'endret' => r_iso($s['endret'])];
        if ($rediger) {
            $p['endretAv'] = $s['endretAv'] ?? null;
        }
        $pakker[] = $p;
    }
    $roller = [];
    foreach ($ws['roller'] as $r) {
        $sam = r_samlet($D, $ws, $r, $versjon);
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
function r_archimate(array $D, array $ws, array $rolle, array $sam, string $versjon): string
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
        'altinnversjon' => 'Altinn-versjon', 'generert' => 'Generert'];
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
        . $egenskaper(['altinnversjon' => $versjon, 'generert' => date(DATE_ATOM)], '  ')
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

function r_eksport(array $D, array $ws, array $rolle, array $sam, string $format, string $versjon, bool $hode): bool
{
    $hl = $D['meta']['handlinger'] ?? [];
    $navn = r_filnavn($rolle['navn']);
    if ($format === 'archimate') {
        r_send_fil(r_archimate($D, $ws, $rolle, $sam, $versjon), 'application/xml; charset=utf-8', "samlet-tilgang-$navn.xml", $hode);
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
            'altinnVersjon' => $versjon,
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
        $l = r_les($f);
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
            if ($n !== null && ($k = r_konto((string) $n['konto'])) !== null) {
                $k['nokler'] = array_values(array_diff($k['nokler'] ?? [], [basename($f, '.json')]));
                r_lagre_konto($k);
            }
        }
    }
    foreach (glob(rsti('arbeidsomrader', '*.json')) ?: [] as $f) {
        $ws = r_les($f);
        if ($ws === null) {
            continue;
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
            r_skriv($f, $ws);
        }
        if ((int) $ws['sistApnet'] < $na - R_INAKTIV) {
            if ($ws['varslet'] === null) {
                foreach ($ws['medlemmer'] as $m) {
                    if ($m['godtatt'] !== null && ($k = r_konto($m['konto'])) !== null) {
                        r_send_trygt(fn() => r_epost_inaktiv($k['epost'], $ws['navn']));
                    }
                }
                $ws['varslet'] = $na;
                r_skriv($f, $ws);
                $tall['varslet']++;
            } elseif ((int) $ws['varslet'] < $na - R_INAKTIV_FRIST) {
                r_slett_ws($ws);
                $tall['slettet']++;
            }
        }
    }
    return $tall;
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
        return [200, r_visning(data(), $ws, null, versjon())];
    }
    // arbeidsomrade
    if ($n === 1) {
        r_metode($m, ['POST']);
        $k = r_innlogget();
        $b = r_kropp();
        $ws = r_ny_ws($k, r_tekst($b['navn'] ?? '', 'navn', R_NAVN_MAKS, true));
        r_lagre_konto($k);
        return [201, r_visning(data(), $ws, $ws['medlemmer'][0], versjon())];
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
            return [200, r_visning(data(), r_uten_intern($ws), $ws['_meg'], versjon())];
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
        $logg = r_loggvisning($ws, versjon());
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
        r_logg($ws, $meg['maskert'], 'deling.fornyet', '', 'Den gamle lenken virker ikke lenger.');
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
        $w = r_ws($aid);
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
    r_skriv(rsti('lenker', r_hash($token) . '.json'), $data);
    r_send_trygt(fn() => r_epost_innlogging($epost, $lenke, $ny));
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
    $fil = rsti('lenker', r_hash($token) . '.json');
    $l = r_les($fil);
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
    r_skriv($fil, $l);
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
        r_skriv($fil, $l);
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
                r_skriv(rsti('arbeidsomrader', "$aid.json"), $w);
            }
        }
        return [200, r_visning($D, r_uten_intern($ws), $ws['_meg'], versjon())];
    }
    $deling = r_hode('X-Delingslenke');
    if ($deling === '') {
        throw new RFeil('Du er ikke logget inn. Logg inn med e-post, eller bruk en delingslenke.', 401, 'ikke-innlogget');
    }
    $ws = r_ws_fra_deling($deling);
    if ($ws['id'] !== $aid) {
        throw new RFeil('Lenken er ufullstendig eller ugyldig.', 404, 'ugyldig');
    }
    return [200, r_visning($D, $ws, null, versjon())];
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
        r_inviter($ws, $i, $epost, $meg);
        r_logg($ws, $meg['maskert'], 'redaktor.invitert', $nytt['maskert'], 'Invitasjon sendt på e-post. Utløper ' . date('j.n.Y', time() + R_INVITASJON_LEVETID) . '.');
        return [201, ['medlem' => r_medlemsvisning($ws['medlemmer'][$i], $meg)]];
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
        r_inviter($ws, $i, $kt['epost'], $meg);
        r_logg($ws, $meg['maskert'], 'redaktor.sendt', $mal['maskert'], 'Utløper ' . date('j.n.Y', time() + R_INVITASJON_LEVETID) . '.');
        return [200, ['medlem' => r_medlemsvisning($ws['medlemmer'][$i], $meg)]];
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

function r_inviter(array &$ws, int $i, string $epost, array $meg): void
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
    r_skriv(rsti('lenker', r_hash($token) . '.json'), ['type' => 'invitasjon', 'konto' => $m['konto'], 'arbeidsomrade' => $ws['id'],
        'medlem' => $m['id'], 'opprettet' => time(), 'utloper' => $m['invitasjonUtloper'], 'brukt' => null]);
    unset($m);
    r_lagre_ws($ws);
    r_send_trygt(fn() => r_epost_invitasjon($epost, $lenke, $ws['navn'], $meg['maskert']));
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
function r_rolle_fra(array $D, array $ws, array $b, ?array $gammel, string $versjon): array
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
        $r['pakker'] = r_valider_ider($D, $b['pakker'], 'pakker', R_MAKS_PAKKER_I_ROLLE, 'pakke', $gammel['pakker'] ?? [], $versjon);
    }
    if (array_key_exists('altinnRoller', $b)) {
        $r['altinnRoller'] = r_valider_ider($D, $b['altinnRoller'], 'altinnRoller', R_MAKS_ALTINNROLLER_I_ROLLE, 'rolle', $gammel['altinnRoller'] ?? [], $versjon);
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
        $r['enkelttilganger'] = r_valider_enkelttilganger($D, $b['enkelttilganger'], $gammel['enkelttilganger'] ?? [], $versjon);
    }
    if ($versjon === '3' && $gammel !== null) {
        $r = r_behold_a2_rolle($D, $r, $gammel, $b);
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
    $versjon = versjon();
    $D = data();
    if ($n === 2 && $rest[1] === 'samlet') {
        r_metode($m, ['GET']);
        $ws = r_hode('X-Nokkel') !== '' ? r_uten_intern(r_ws_redaktor($aid, r_innlogget())) : r_ws_fra_deling(r_hode('X-Delingslenke'));
        if ($ws['id'] !== $aid) {
            throw new RFeil('Lenken er ufullstendig eller ugyldig.', 404, 'ugyldig');
        }
        $i = r_finn($ws['roller'], $rest[0]) ?? throw new RFeil('Fant ikke rollen.', 404, 'ikke-funnet');
        $r = $ws['roller'][$i];
        if ($versjon === '3') {
            $ws = r_ws_uten_a2($D, $ws);
            $r = r_rolle_uten_a2($D, $r);
        }
        $sam = r_samlet($D, $ws, $r, $versjon);
        $format = param('format');
        if (!in_array($format, ['', 'json', 'integrasjon', 'csv', 'archimate'], true)) {
            throw new RFeil('Ugyldig format. Bruk json, integrasjon, csv eller archimate.', 400, 'format');
        }
        if (r_eksport($D, $ws, $r, $sam, $format, $versjon, $hode)) {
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
    $ws = r_uten_intern($ws);
    if ($n === 0) {
        r_metode($m, ['POST']);
        if (count($ws['roller']) >= R_MAKS_ROLLER) {
            throw new RFeil('Et arbeidsområde kan ha høyst ' . R_MAKS_ROLLER . ' roller.', 409, 'grense');
        }
        $r = r_rolle_fra($D, $ws, r_kropp(), null, $versjon);
        r_unikt_navn($ws['roller'], $r['navn'], null, 'en rolle');
        $r = ['id' => 'r' . bin2hex(random_bytes(6))] + $r + ['opprettet' => time(), 'endret' => time(), 'endretAv' => $meg['maskert']];
        $ws['roller'][] = $r;
        r_lagre_ws($ws);
        $full = r_rolle_innhold($D, $ws, $r);
        r_logg($ws, $meg['maskert'], 'rolle.opprettet', $r['navn'],
            r_logg_uten_a2(r_rolle_innhold($D, r_ws_uten_a2($D, $ws), r_rolle_uten_a2($D, $r)), $full, 'Tom rolle.'), $full);
        return [201, ['rolle' => $r['id']] + r_visning($D, $ws, $meg, $versjon)];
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
        return [200, r_visning($D, $ws, $meg, $versjon)];
    }
    $r = r_rolle_fra($D, $ws, r_kropp(), $gammel, $versjon);
    r_unikt_navn($ws['roller'], $r['navn'], $gammel['id'], 'en rolle');
    $r['endret'] = time();
    $r['endretAv'] = $meg['maskert'];
    $ws['roller'][$i] = $r;
    r_lagre_ws($ws);
    $full = r_rolle_endringer($D, $ws, $gammel, $r);
    r_logg($ws, $meg['maskert'], 'rolle.endret', $r['navn'], r_logg_uten_a2(
        r_rolle_endringer($D, r_ws_uten_a2($D, $ws), r_rolle_uten_a2($D, $gammel), r_rolle_uten_a2($D, $r)), $full, 'Ingen endringer i innholdet.'), $full);
    return [200, r_visning($D, $ws, $meg, $versjon)];
}

/* ---------- skreddersydde pakker ---------- */

function r_pakker_rute(string $aid, array $rest, string $m): array
{
    $n = count($rest);
    $versjon = versjon();
    $D = data();
    $k = r_innlogget();
    $ws = r_ws_redaktor($aid, $k);
    $meg = $ws['_meg'];
    $ws = r_uten_intern($ws);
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
        $t = r_valider_tilganger($D, $b['tilganger'] ?? null, [], $versjon);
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
        $a = r_pakke_antall($D, $s, 'begge');
        $a3 = r_pakke_antall($D, $s, '3');
        $hvor = $ri === null ? 'Felles for arbeidsområdet, ikke lagt til noen rolle ennå.' : "Laget for rollen {$ws['roller'][$ri]['navn']}.";
        r_logg($ws, $meg['maskert'], 'pakke.opprettet', $navn, "$hvor {$a3['tjenester']} tjenester, {$a3['tilganger']} tilganger.",
            "$hvor {$a['tjenester']} tjenester, {$a['tilganger']} tilganger.");
        if ($ri !== null) {
            r_logg($ws, $meg['maskert'], 'rolle.endret', $ws['roller'][$ri]['navn'], "La til den skreddersydde pakken «{$navn}».");
        }
        return [201, ['pakke' => $s['id']] + r_visning($D, $ws, $meg, $versjon)];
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
        return [200, r_visning($D, $ws, $meg, $versjon)];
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
        $s['tilganger'] = r_valider_tilganger($D, $b['tilganger'], $gammel['tilganger'], $versjon);
        if ($s['tilganger'] === []) {
            throw new RFeil('Pakken må ha minst én tilgang.', 400, 'felt', ['felt' => 'tilganger']);
        }
        if ($versjon === '3') {
            $s['tilganger'] = r_behold_a2_tilganger($D, $s['tilganger'], $gammel['tilganger']);
        }
    }
    $s['endret'] = time();
    $s['endretAv'] = $meg['maskert'];
    $ws['pakker'][$i] = $s;
    r_lagre_ws($ws);
    $full = r_pakke_endringer($D, $gammel, $s, count($bruker));
    r_logg($ws, $meg['maskert'], 'pakke.endret', $s['navn'],
        r_pakke_endringer($D, r_pakke_uten_a2($D, $gammel), r_pakke_uten_a2($D, $s), count($bruker), $full), $full);
    return [200, r_visning($D, $ws, $meg, $versjon)];
}

/** Loggtekst for endret skreddersydd pakke. $full: hele teksten, når denne er versjonen uten Altinn 2. */
function r_pakke_endringer(array $D, array $gammel, array $s, int $antRoller, ?string $full = null): string
{
    $tomt = 'Ingen endringer i innholdet. Gjelder ' . $antRoller . ($antRoller === 1 ? ' rolle.' : ' roller.');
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
    $tekst = ($deler ? implode('. ', $deler) . '.' : ($full !== null && $full !== $tomt ? 'Ingen endringer i innholdet som vises med innstillingene dine.' : 'Ingen endringer i innholdet.')) . ' Gjelder ' . $antRoller . ($antRoller === 1 ? ' rolle.' : ' roller.');
    return $tekst;
}
