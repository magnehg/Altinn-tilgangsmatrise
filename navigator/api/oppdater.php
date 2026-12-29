<?php
/**
 * tilganger.no – oppdateringssiden for dataene (GET/POST /api/oppdater). Lastes av api/index.php og kan ikke kjøres
 * direkte (api/.htaccess og router.php sperrer alle .php-filer unntatt index.php).
 *
 * Serveren har ikke egen cron. En ekstern tjeneste kaller denne adressen med jevne mellomrom:
 *   https://<vert>/api/oppdater?nokkel=<hemmelig nøkkel>      (eller nøkkelen i hodet X-Oppdater-Nokkel,
 *                                                              eller «Authorization: Bearer <nøkkel>»)
 * Svarene kommer innen et sekund, og hentingen fortsetter i bakgrunnen etter at svaret er sendt:
 *   202 {"status":"startet"}               en ny henting er startet
 *   200 {"status":"kjører allerede"}       en henting pågår (fillås), ingenting nytt startes
 *   200 {"status":"ikke nødvendig ennå"}   ingenting står for tur i tidsplanen
 *                                          (eller forrige forsøk feilet for mindre enn ventEtterFeil siden)
 *   403 {"feil":"Ingen tilgang."}          nøkkel mangler, er feil, eller ingen nøkkel er satt i konfig
 * I trinnvis modus trenger lenken ingen nøkkel: https://<vert>/api/oppdater gjør ett trinn når noe står for tur (202
 * {"status":"trinn"}), og ellers ingenting (204). Bare valgene status, tving og kode krever nøkkelen da.
 * ?status=1 (med nøkkel) viser siste kjøring: start, slutt, varighet, om den lyktes, antall og neste tidligste start.
 * ?tving=1 (med nøkkel) starter en full henting nå, ?tving=endring en endringssjekk og ?tving=roller en
 * rollesjekk (men aldri to kjøringer samtidig).
 *
 * Tidsplan (norsk tid): full henting kl. 04, rollesjekk kl. 07, 09, 11, 13, 15 og 17, og endringssjekk de andre timene 06–02.
 * En rollesjekk er en endringssjekk som også henter pakkene for hver rolle (rundt 155 kall til), for det finnes ikke noe
 * samlet oppslag for dem. En endringssjekk henter bare
 * listene og det som er endret siden forrige kjøring (endringer_siden() i bygg-data-lib.php). Etter en full henting som
 * feilet, er neste kjøring en endringssjekk, og så prøves full igjen. Pingen kan komme så ofte den
 * vil; siden starter noe bare når en ny time i planen har begynt. Er 'minsteAvstand' satt i konfig, gjelder den i stedet
 * for planen, og alle hentinger er fulle.
 * ?kode=1 (med nøkkel) ber i tillegg utrulleren se etter ny kode på GitHub ved neste kjøring (verktoy/utrull.php), så
 * reserven for webhooken virker også når pingen er det eneste som kommer jevnlig. Svaret får feltet «kode»:
 * «sjekk lagt i kø», «ikke satt opp» eller «kan ikke skrive i kømappa». Datahentingen går som ellers.
 *
 * Trinnvis modus (oppdatering.modus = 'trinnvis', for webhotell der PHP-kall stoppes etter 30–120 s): hvert ping svarer
 * straks med 202 {"status":"trinn","nyRunde":…,"runde":…,"trinn":…,"trinnNr":"N/6","fremdrift":"N/M"} og arbeider så i
 * høyst tidPerKall sekunder (pluss ett kalls tidsavbrudd) i runden som pågår; se verktoy/trinnvis.php. En ny runde
 * starter når tidsplanen (over) sier det; en runde som pågår, fortsetter i hvert ping, også neste
 * døgn, til den er ferdig eller eldre enn maksRundealder. ?tving=1 forkaster runden og starter en ny. ?status=1 har i
 * tillegg «modus», «runde» (trinn, fremdrift, antall ping, feilede ping, siste ping med tid og minne) og
 * «sisteFullforteRunde». Byttet av data skjer med de samme reglene (alt-eller-ingenting, maksFall, .aktiv).
 * Med 'besokende' => true kan også de besøkende drive runden, ett trinn per besøk, gjennom POST /api/oppfrisk uten
 * nøkkel (api/oppfrisk.php kaller oppd_trinnvis() her med $besok). ?status=1 har feltet «besokende»: «på», «av» eller
 * «av (virker bare i trinnvis modus)».
 *
 * Konfig: seksjonen 'oppdatering' i konfig/roller.php (eller fila i DATANAVIGATOR_KONFIG), se roller.php.eksempel.
 * Lås, status og logg ligger i lagringsmappa (utenfor webroten i drift): oppdatering.laas, oppdatering-status.json
 * og logg/oppdatering.logg.
 *
 * Skrivingen: alt-eller-ingenting. En henting der noen kall feilet for godt (nettfeil, 5xx, 429, tidsavbrudd), eller
 * der nøkkeltallene faller mer enn maksFall mot gjeldende data, avvises før noe skrives. Ellers skrives dataene til en
 * ny versjonsmappe data/.v-…, og pekerfila data/.aktiv byttes med én rename (se verktoy/datamappe.php), så API-et ser
 * enten hele det gamle eller hele det nye datasettet. Etter en vellykket kjøring tømmes API-ets hurtigbuffer
 * (data/.cache og APCu i samme prosessgruppe). Kommandolinjen (verktoy/bygg-data.php) bruker samme lås på data/.
 */
declare(strict_types=1);

use Navigatoren\Bygg\ByggFeil;
use function Navigatoren\Bygg\bygg_kjor;

if (!defined('DATANAVIGATOR_API')) {
    http_response_code(403);
    exit;
}

/** Innstillingene for oppdateringen, med standardverdier. */
function oppd_konfig(): array
{
    $k = rk()['oppdatering'] ?? [];
    $k = is_array($k) ? $k : [];
    $trinnvis = ($k['modus'] ?? 'samlet') === 'trinnvis';
    $k = array_replace([
        'nokkel' => '',             // minst 32 tegn; tom = oppdateringssiden er stengt (403)
        'modus' => 'samlet',        // 'samlet': alt i én bakgrunnsjobb | 'trinnvis': litt i hvert ping (webhotell)
        'minsteAvstand' => null,    // null: tidsplanen (se øverst) | sekunder mellom vellykkede fulle hentinger
        'ventEtterFeil' => 1800,    // sekunder før nytt forsøk etter en feilet henting
        'maksFall' => 0.3,          // avvis nye data hvis antall tjenester, tilganger o.l. faller mer enn 30 %
        'hengerEtter' => 3600,      // sekunder: en kjøring som har gått lenger, meldes som «henger» i status
        // sekunder: er siste vellykkede henting eldre, sier status «iOrden»: false (trinnvis: 30 timer)
        'maksAlder' => $trinnvis ? 108000 : 86400,
        'varsleTil' => '',          // e-postadresse som får beskjed når en henting feiler; tom = av
        'logg' => null,             // loggfil (standard: <lagring>/logg/oppdatering.logg)
        'testFraMappe' => null,     // bare for test: bygg fra lagrede rådata i stedet for å hente fra nettet
        'testAltinnData' => null,   //   (som --fra-mappe og --altinn-data på kommandolinjen; bare samlet modus)
        // Bare trinnvis modus (se verktoy/trinnvis.php):
        'tidPerKall' => 40,         // sekunder arbeid per ping
        'kallTidsavbrudd' => 30,    // sekunder: øvre grense for ett kall mot Altinn (et ping varer høyst tidPerKall + dette)
        'maksFeiledePing' => 5,     // så mange ping med feilede kall (eller drepte ping) før runden gis opp
        'maksRundealder' => 129600, // sekunder: en runde som ikke er ferdig etter 36 timer, forkastes og startes på nytt
        // Besøksdrevet oppdatering (POST /api/oppfrisk fra siden; bare trinnvis modus, ignoreres i samlet modus):
        'besokende' => false,       // true: besøkende driver runden, ett trinn om gangen, mens de gamle dataene vises
        'besokendeAvstand' => 60,   // sekunder: minste tid fra forrige trinn (ping eller besøk) til et besøk gjør et nytt
        'besokendeIpAvstand' => 300, // sekunder: samme adresse (IPv6: /64) kan drive høyst ett trinn så ofte
        'besokendeVentEtterFeil' => 21600, // sekunder: etter en feilet runde starter et besøk ny runde tidligst så lenge etter
    ], $k);
    $k['modus'] = $k['modus'] === 'trinnvis' ? 'trinnvis' : 'samlet';
    $k['tidPerKall'] = max(1, (int) $k['tidPerKall']);
    $k['kallTidsavbrudd'] = max(1, (int) $k['kallTidsavbrudd']);
    $k['maksFeiledePing'] = max(1, (int) $k['maksFeiledePing']);
    $k['besokende'] = $k['besokende'] === true;
    $k['besokendeAvstand'] = max(0, (int) $k['besokendeAvstand']);
    $k['besokendeIpAvstand'] = max(0, (int) $k['besokendeIpAvstand']);
    $k['besokendeVentEtterFeil'] = max(0, (int) $k['besokendeVentEtterFeil']);
    return $k;
}

/** Arbeidsmappa til trinnvis henting (i lagringsmappa, utenfor webroten). */
function oppd_arbeidsmappe(): string
{
    return oppd_sti('oppdatering-arbeid');
}

/** Felt som legges til i neste vellykkede svar (brukes av ?kode=1). */
function oppd_tillegg(?array $sett = null): array
{
    static $tillegg = [];
    if ($sett !== null) {
        $tillegg = $sett;
    }
    return $tillegg;
}

/** ?kode=1: legger et ønske om å se etter ny kode i køen til utrulleren (se verktoy/utrulling-felles.php). */
function oppd_be_om_kodesjekk(): string
{
    require_once __DIR__ . '/../verktoy/utrulling-felles.php';
    $k = utr_konfig();
    if (!utr_satt_opp($k)) {
        return 'ikke satt opp';
    }
    return utr_legg_i_ko($k, ['kilde' => 'ping'], 'sjekk') ? 'sjekk lagt i kø' : 'kan ikke skrive i kømappa';
}

function oppd_svar(int $status, array $innhold): void
{
    if ($status < 300) {
        $innhold += oppd_tillegg();
    }
    $tekst = json_encode($innhold, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT) . "\n";
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('X-Robots-Tag: noindex');
    header('Content-Length: ' . strlen($tekst));
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'HEAD') {
        echo $tekst;
    }
}

/** 204 uten innhold (POST /api/oppfrisk når ingenting skal gjøres). */
function oppd_svar_tomt(int $status = 204): void
{
    http_response_code($status);
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('X-Robots-Tag: noindex');
}

function oppd_nokkel_fra_foresporsel(): string
{
    foreach ([$_GET['nokkel'] ?? null, $_SERVER['HTTP_X_OPPDATER_NOKKEL'] ?? null] as $v) {
        if (is_string($v) && $v !== '') {
            return $v;
        }
    }
    $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if (is_string($auth) && preg_match('/^Bearer\s+(\S+)\s*$/i', $auth, $m)) {
        return $m[1];
    }
    return '';
}

function oppd_sti(string $navn): string
{
    return rsti($navn);
}

function oppd_loggfil(array $k): string
{
    return is_string($k['logg']) && $k['logg'] !== '' ? $k['logg'] : oppd_sti('logg/oppdatering.logg');
}

function oppd_logg(array $k, string $tekst): void
{
    // Loggen roteres selv (uten logrotate): over 1 MB flyttes den til <logg>.1, og den forrige .1 slettes.
    $fil = oppd_loggfil($k);
    if (@filesize($fil) > 1048576) {
        @rename($fil, $fil . '.1');
    }
    $linjer = '';
    foreach (explode("\n", rtrim($tekst, "\n")) as $l) {
        $linjer .= gmdate('Y-m-d\TH:i:s\Z') . ' [' . getmypid() . '] ' . $l . "\n";
    }
    @file_put_contents(oppd_loggfil($k), $linjer, FILE_APPEND | LOCK_EX);
}

function oppd_les_status(): array
{
    $s = json_decode((string) @file_get_contents(oppd_sti('oppdatering-status.json')), true);
    return is_array($s) ? $s : [];
}

function oppd_skriv_status(array $s): void
{
    $fil = oppd_sti('oppdatering-status.json');
    $tmp = $fil . '.' . getmypid() . '.tmp';
    if (@file_put_contents($tmp, json_encode($s, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT)) !== false) {
        @chmod($tmp, 0600);
        @rename($tmp, $fil);
    }
}

function oppd_tid(?int $t): ?string
{
    return $t === null ? null : gmdate('Y-m-d\TH:i:sP', $t);
}

/** Neste time i tidsplanen etter $t: hver hele time unntatt kl. 03 og 05, norsk tid. */
function oppd_neste_i_planen(int $t): int
{
    $t -= $t % 3600;
    do {
        $t += 3600;
        $time = (int) (new DateTimeImmutable('@' . $t))->setTimezone(new DateTimeZone('Europe/Oslo'))->format('G');
    } while ($time === 3 || $time === 5);
    return $t;
}

/**
 * 'full' når ingen full henting har lyktes siden siste kl. 04 (norsk tid), ellers 'roller' i oddetallstimene 07–17 og
 * 'endring' i de andre. Feilet forrige kjøring og var full eller en rollesjekk, blir det en endringssjekk først, så ett
 * kall som feiler, ikke stopper alt nytt til det er rettet.
 */
function oppd_type(array $s, array $k, int $na): string
{
    if ($k['minsteAvstand'] !== null) {
        return 'full';
    }
    // Har ingen full henting lyktes ennå, finnes det ingen regler å gjenbruke, og da er det full som gjelder.
    if (($s['lyktes'] ?? null) === false && in_array($s['sisteType'] ?? '', ['full', 'roller'], true) && isset($s['sisteFulle'])) {
        return 'endring';
    }
    $oslo = (new DateTimeImmutable('@' . $na))->setTimezone(new DateTimeZone('Europe/Oslo'));
    $fire = $oslo->setTime(4, 0);
    if ($fire->getTimestamp() > $na) {
        $fire = $fire->modify('-1 day');
    }
    if ((int) ($s['sisteFulle'] ?? 0) < $fire->getTimestamp()) {
        return 'full';
    }
    return in_array((int) $oslo->format('G'), [7, 9, 11, 13, 15, 17], true) ? 'roller' : 'endring';
}

function oppd_typenavn(string $type): string
{
    return ['full' => 'full henting', 'roller' => 'rollesjekk'][$type] ?? 'endringssjekk';
}

/** Typen denne hentingen skal ha: det ?tving ber om, ellers det planen sier. */
function oppd_onsket_type(array $s, array $k): string
{
    $tving = $_GET['tving'] ?? '';
    return empty($tving) ? oppd_type($s, $k, time()) : (in_array($tving, ['endring', 'roller'], true) ? $tving : 'full');
}

/**
 * Legger en kjøring øverst i loggen over kall og treff, som den som driver nettstedet, ser på Min side (r_kallogg() i roller.php).
 * Kalles med låsen holdt.
 */
function oppd_kallogg(string $type, bool $lyktes, array $kall, ?array $treff): void
{
    $fil = oppd_sti('oppdatering-kall.json');
    $l = json_decode((string) @file_get_contents($fil), true);
    $rad = ['slutt' => oppd_tid(time()), 'type' => $type, 'lyktes' => $lyktes, 'kall' => (object) $kall, 'treff' => $treff];
    try {
        \Navigatoren\Bygg\trinn_skriv($fil, (string) json_encode(array_slice([$rad, ...(is_array($l) ? $l : [])], 0, 1000)));
    } catch (Throwable $e) {
        r_feillogg('loggen over kall kan ikke skrives: ' . $e->getMessage());
    }
}

/** Reglene fra forrige vellykkede kjøring (se lagre_regellager() i bygg-data-lib.php). */
function oppd_regellager(): string
{
    return oppd_sti('oppdatering-regler.json');
}

/** Tidligste tidspunkt en ny henting kan starte (uten tving). */
function oppd_neste(array $s, array $k): int
{
    $neste = 0;
    if (isset($s['sisteVellykkede'])) {
        $siste = (int) $s['sisteVellykkede'];
        $neste = $k['minsteAvstand'] === null ? oppd_neste_i_planen($siste) : $siste + (int) $k['minsteAvstand'];
    }
    if (isset($s['sisteSlutt']) && ($s['lyktes'] ?? null) === false) {
        $neste = max($neste, (int) $s['sisteSlutt'] + (int) $k['ventEtterFeil']);
    }
    return $neste;
}

/** Sender svaret og lukker forbindelsen, så klienten ikke venter mens hentingen går. */
function oppd_svar_og_fortsett(int $status, array $innhold): void
{
    ignore_user_abort(true);
    set_time_limit(0);
    @ini_set('zlib.output_compression', '0');
    header('Connection: close');
    oppd_svar($status, $innhold);
    r_avslutt_svar();
}

/** Tømmer API-ets hurtigbuffer (filer i data/.cache og APCu). */
function oppd_tom_cache(): void
{
    $mappe = DATAMAPPE . '/.cache';
    if (is_dir($mappe) && !is_link($mappe)) {
        foreach (scandir($mappe) ?: [] as $f) {
            $sti = $mappe . '/' . $f;
            if ($f !== '.' && $f !== '..' && (is_file($sti) || is_link($sti))) {
                @unlink($sti);
            }
        }
    }
    if (function_exists('apcu_clear_cache')) {
        @apcu_clear_cache();
    }
}

/** Minnegrensen og toppforbruket, for loggen ved feil. */
function oppd_minne(): string
{
    return sprintf('memory_limit=%s, topp %.0f MB', (string) ini_get('memory_limit'), memory_get_peak_usage(true) / 1048576);
}

/**
 * Har forrige kjøring stoppet uten å skrive sluttstatus (prosessen drept, f.eks. av tidsavbrudd i PHP-FPM)?
 * Kalles bare når ingen holder låsen, så «kjorer» i statusfila kan ikke være sann lenger. Statusen rettes da til
 * «feilet», så ventEtterFeil gjelder og status-siden ikke viser en kjøring som aldri slutter.
 */
function oppd_rett_avbrutt(array $s, array $k): array
{
    if (($s['kjorer'] ?? false) !== true) {
        return $s;
    }
    $s = array_replace($s, ['kjorer' => false, 'sisteSlutt' => (int) ($s['sisteStart'] ?? time()), 'varighetSek' => null,
        'lyktes' => false, 'melding' => 'Forrige kjøring stoppet uten å bli ferdig (prosessen ble avsluttet); se loggen.']);
    oppd_skriv_status($s);
    oppd_logg($k, 'FEIL. Forrige kjøring (start ' . oppd_tid((int) $s['sisteSlutt']) . ') stoppet uten å bli ferdig.');
    oppd_varsle_drift($k, $s['melding']);
    return $s;
}

/** E-postvarslene til dem som følger noe som er endret (api/roller.php). En feil her skal ikke velte oppdateringen. */
function oppd_varsle(array $k): void
{
    try {
        $n = r_varsle(aktiv_datamappe(DATAMAPPE));
        if ($n > 0) {
            oppd_logg($k, "Varsler: $n e-post(er) sendt.");
        }
    } catch (Throwable $e) {
        r_feillogg('varsler feilet: ' . $e->getMessage());
    }
}

/**
 * Valgfritt varsel til den som drifter (varsleTil i konfig): én e-post ved første feil, og ingen flere før en full henting har
 * lyktes (en endringssjekk kan lykkes mens den fulle hentingen fortsatt feiler). Sendes etter svaret, så pingen ikke venter på e-posttjeneren. Feiler utsendingen, prøves den ved neste feil.
 */
function oppd_varsle_drift(array $k, string $melding, bool $forkastet = false): void
{
    if ((string) $k['varsleTil'] !== '') {
        register_shutdown_function(static fn() => oppd_send_driftsvarsel($k, $melding, $forkastet));
    }
}

/** Sender varselet nå. $forkastet: en runde ble forkastet, og statusen gjelder fortsatt runden før. */
function oppd_send_driftsvarsel(array $k, string $melding, bool $forkastet = false): void
{
    $til = (string) $k['varsleTil'];
    try {
        $s = oppd_les_status();
        if ($til === '' || !empty($s['driftVarslet']) || (!$forkastet && ($s['lyktes'] ?? null) === true)) {
            return; // av, varslet før, eller en ny henting i samme kall har lyktes
        }
        r_avslutt_svar();
        r_send_epost($til, 'tilganger.no: oppdateringen av data stoppet',
            "Hentingen av nye data fra Altinn stoppet " . (new DateTimeImmutable('now', new DateTimeZone('Europe/Oslo')))->format('d.m.Y \k\l. H.i') . ". De gamle dataene vises fortsatt.\n\n$melding\n\n"
            . "Et nytt forsøk starter av seg selv. Du får ikke flere e-poster før en full henting har lyktes. Se loggen for detaljer.\n");
        oppd_skriv_status(['driftVarslet' => time()] + oppd_les_status());
        oppd_logg($k, 'Varsel om avvik er sendt til den som drifter.');
    } catch (Throwable $e) {
        r_feillogg('driftsvarselet feilet: ' . $e->getMessage());
    }
}

/** Selve jobben. Kjøres etter at svaret er sendt, med låsen holdt. */
function oppd_jobb(array $k, string $type): void
{
    set_time_limit(0);
    $start = time();
    $t0 = microtime(true);
    $s = oppd_les_status();
    if (($s['lyktes'] ?? null) === false) { // sendes før hentingen: drepes prosessen igjen, kjører ingen avslutningsfunksjoner
        oppd_send_driftsvarsel($k, (string) ($s['melding'] ?? ''));
        $s = oppd_les_status();
    }
    $s = array_replace($s, ['kjorer' => true, 'sisteType' => $type, 'sisteStart' => $start, 'sisteSlutt' => null, 'varighetSek' => null]);
    oppd_skriv_status($s);
    $testmodus = is_string($k['testFraMappe']) && $k['testFraMappe'] !== '';
    oppd_logg($k, 'Start: ' . oppd_typenavn($type) . ($testmodus ? ' (testmodus: leser lagrede rådata)' : '') . '.');
    // Stopper prosessen uten unntak (minnegrense, tidsavbrudd i PHP), skal statusen ikke bli stående på «kjører».
    // Halvferdige mapper ryddes av neste kjøring (rydd_ut i bygget). Ved SIGKILL kjører ikke dette; da retter
    // oppd_rett_avbrutt() statusen ved neste kall.
    $ferdig = false;
    register_shutdown_function(static function () use (&$ferdig, $k, $start): void {
        if ($ferdig) {
            return;
        }
        $feil = error_get_last();
        oppd_skriv_status(array_replace(oppd_les_status(), ['kjorer' => false, 'sisteStart' => $start, 'sisteSlutt' => time(),
            'varighetSek' => time() - $start, 'lyktes' => false, 'melding' => 'Hentingen ble avbrutt; se loggen.']));
        oppd_logg($k, 'FEIL. Avbrutt' . ($feil ? ': ' . $feil['message'] : '.') . ' (' . oppd_minne() . ')');
        oppd_varsle_drift($k, 'Hentingen ble avbrutt' . ($feil ? ': ' . $feil['message'] : '.'));
    });
    $melding = '';
    $lyktes = false;
    $antall = null;
    try {
        require_once __DIR__ . '/../verktoy/bygg-data-lib.php';
        $valg = [
            'ut' => DATAMAPPE,
            'versjonert' => true,
            'regellager' => oppd_regellager(),
            'bare_endringer' => $type !== 'full',
            'alle_roller' => $type === 'roller',
            'maks_fall' => (float) $k['maksFall'],
            'logg' => static function (string $t) use ($k): void {
                oppd_logg($k, '  ' . $t);
            },
            'logg_feil' => static function (string $t) use ($k): void {
                oppd_logg($k, '  ' . $t);
            },
        ];
        if ($testmodus) {
            $valg['fra_mappe'] = $k['testFraMappe'];
            $valg['altinn_data'] = $k['testAltinnData'];
        }
        $r = bygg_kjor($valg);
        oppd_tom_cache();
        if (is_dir(oppd_arbeidsmappe())) {
            \Navigatoren\Bygg\fjern_mappe(oppd_arbeidsmappe()); // en halv trinnvis runde fra før modus ble byttet
        }
        $antall = $r['antall'];
        $lyktes = true;
        $melding = sprintf('Ferdig: henting %.1f s, bygging %.1f s.', $r['tid_henting'], $r['tid_bygg']);
    } catch (ByggFeil $e) {
        $melding = 'Feilet: ' . $e->getMessage();
    } catch (Throwable $e) {
        $melding = 'Feilet: ' . get_class($e) . ': ' . $e->getMessage() . ' (' . oppd_minne() . ')';
    }
    $slutt = time();
    $s = oppd_les_status();
    $s = array_replace($s, ['kjorer' => false, 'sisteStart' => $start, 'sisteSlutt' => $slutt,
        'varighetSek' => round(microtime(true) - $t0, 1), 'lyktes' => $lyktes,
        'melding' => $lyktes ? $melding : 'Hentingen feilet; se loggen.']);
    if ($lyktes) {
        $s['sisteVellykkede'] = $slutt;
        if ($type === 'full') {
            $s['sisteFulle'] = $slutt;
            $s['driftVarslet'] = null;
        }
        $s['antall'] = $antall;
    }
    oppd_skriv_status($s);
    $ferdig = true;
    oppd_kallogg($type, $lyktes, \Navigatoren\Bygg\kallteller(), $r['treff'] ?? null);
    oppd_logg($k, ($lyktes ? 'Slutt. ' : 'FEIL. ') . $melding . sprintf(' Varighet %.1f s.', microtime(true) - $t0));
    if (!$lyktes) {
        error_log('tilganger.no-oppdatering: ' . $melding);
        oppd_varsle_drift($k, $melding);
        return;
    }
    oppd_varsle($k);
}

/** Logglinjer fra trinnvis henting (med innrykk, som fremdriften i en samlet henting). */
function oppd_trinn_logg(array $k): \Closure
{
    return static function (string $t) use ($k): void {
        oppd_logg($k, '  ' . $t);
    };
}

/** Runden som pågår, til status-siden (null når ingen runde pågår). */
function oppd_trinn_status(): ?array
{
    require_once __DIR__ . '/../verktoy/trinnvis.php';
    $A = oppd_arbeidsmappe();
    $r = \Navigatoren\Bygg\trinn_les_runde($A);
    if ($r === null) {
        return null;
    }
    $sp = is_array($r['sistePing'] ?? null) ? $r['sistePing'] : null;
    if ($sp !== null && isset($sp['start'])) {
        $sp['start'] = oppd_tid((int) $sp['start']);
    }
    return ['id' => $r['id'], 'type' => $r['type'] ?? 'full', 'startet' => oppd_tid((int) $r['startet'])] + \Navigatoren\Bygg\trinn_fremdrift($A, $r) + [
        'ping' => (int) $r['ping'],
        'feiledePing' => (int) $r['feiledePing'],
        'avbrutteBesok' => (int) ($r['avbrutteBesok'] ?? 0),
        'sisteFeil' => $r['sisteFeil'] ?? null,
        'pingPagarSiden' => oppd_tid(isset($r['pingPagar']) ? (int) $r['pingPagar'] : null),
        'sistePing' => $sp,
    ];
}

/** Skriver sluttstatus for en trinnvis runde som er ferdig eller har feilet. */
function oppd_trinn_avslutt(array $k, array $r, bool $lyktes, string $melding, ?array $res): void
{
    $slutt = time();
    $s = array_replace(oppd_les_status(), [
        'kjorer' => false,
        'sisteType' => $r['type'] ?? 'full',
        'sisteStart' => (int) $r['startet'],
        'sisteSlutt' => $slutt,
        'varighetSek' => $slutt - (int) $r['startet'],
        'lyktes' => $lyktes,
        'melding' => $lyktes ? $melding : 'Hentingen feilet; se loggen.',
        'sisteRunde' => ['id' => $r['id'], 'startet' => oppd_tid((int) $r['startet']), 'slutt' => oppd_tid($slutt), 'lyktes' => $lyktes,
            'ping' => (int) $r['ping'], 'feiledePing' => (int) $r['feiledePing'], 'hentetidSek' => (float) $r['tidHenting']],
    ]);
    if ($lyktes && $res !== null) {
        $s['sisteVellykkede'] = $slutt;
        if (($r['type'] ?? 'full') === 'full') {
            $s['sisteFulle'] = $slutt;
            $s['driftVarslet'] = null;
        }
        $s['antall'] = $res['antall'];
    }
    oppd_skriv_status($s);
    oppd_kallogg($r['type'] ?? 'full', $lyktes, $r['kall'] ?? [], $res['treff'] ?? null);
    // Grensen per adresse for besøksdrevet oppdatering (api/oppfrisk.php) trengs ikke etter runden.
    @unlink(oppd_sti('oppfrisk-adresser.json'));
}

/**
 * Ett ping i trinnvis modus: arbeider i høyst tidPerKall sekunder (pluss ett kalls tidsavbrudd) i runden $r og lagrer
 * det som er hentet. Kjøres etter at svaret er sendt, med låsen holdt. Se verktoy/trinnvis.php.
 * $besok: trinnet ble utløst av et besøk (POST /api/oppfrisk, api/oppfrisk.php), ikke av pingen; det står i loggen.
 *
 * Et trinn som stoppet uten å skrive at det var ferdig (pingPagar står), telles i feiledePing, og etter
 * maksFeiledePing gis runden opp. Unntaket er et besøkstrinn som ble drept utenfra uten feil i PHP: på CGI uten
 * fastcgi_finish_request kan webserveren drepe prosessen når den besøkende lukker forbindelsen (fanen lukkes, mobilen
 * låses), og det sier ingenting om at trinnet feiler. Det telles i avbrutteBesok i stedet, så besøkende (eller noen
 * som med vilje kutter forbindelsen) ikke kan få runden gitt opp. Stopper PHP selv (minnegrense, tidsavbrudd),
 * noterer avslutningsfunksjonen pingFatal, og da telles trinnet som før. En runde som aldri blir ferdig, forkastes
 * uansett etter maksRundealder.
 */
function oppd_trinn_ping(array $k, string $A, array $r, bool $besok = false): void
{
    set_time_limit(0);
    if (function_exists('memory_reset_peak_usage')) {
        memory_reset_peak_usage(); // PHP 8.2+: minnetoppen gjelder bare dette pinget
    }
    $t0 = microtime(true);
    $logg = oppd_trinn_logg($k);
    if (!empty($r['pingPagar']) && !empty($r['pingBesok']) && empty($r['pingFatal'])) {
        // Forrige trinn kom fra et besøk og ble drept utenfra uten feil i PHP (trolig fordi forbindelsen ble lukket).
        $r['avbrutteBesok'] = (int) ($r['avbrutteBesok'] ?? 0) + 1;
        oppd_logg($k, sprintf('Merk: Forrige trinn (besøk, startet %s, trinn %s) ble avbrutt utenfra før det ble ferdig; telles ikke som feil '
            . '(%d slike i runden). Det som var lagret, beholdes.', oppd_tid((int) $r['pingPagar']), $r['trinn'], $r['avbrutteBesok']));
    } elseif (!empty($r['pingPagar'])) {
        // Forrige ping holdt ikke låsen lenger, men skrev ikke at det var ferdig: det ble drept (tidsavbrudd, minne).
        $r['feiledePing']++;
        $r['sisteFeil'] = sprintf('ping som startet %s (trinn %s) ble avbrutt før det ble ferdig', oppd_tid((int) $r['pingPagar']), $r['trinn']);
        oppd_logg($k, 'Merk: Forrige ' . $r['sisteFeil'] . ' (tidsavbrudd eller minnegrense i PHP?). Det som var lagret, beholdes.');
    }
    $r['ping']++;
    $r['pingPagar'] = time();
    $r['pingBesok'] = $besok;
    unset($r['pingFatal']);
    \Navigatoren\Bygg\trinn_lagre_runde($A, $r);
    $fraTrinn = $r['trinn'];
    oppd_logg($k, sprintf('Ping %d i runde %s: trinn %s%s.', $r['ping'], $r['id'], $r['trinn'], $besok ? ' (besøk)' : ''));
    $ferdig = false;
    register_shutdown_function(static function () use (&$ferdig, $k, $A): void {
        if (!$ferdig) {
            // PHP stoppet selv (ignore_user_abort er på, så ikke fordi klienten forsvant): et ekte feilet trinn.
            try {
                $rn = \Navigatoren\Bygg\trinn_les_runde($A);
                if ($rn !== null && !empty($rn['pingPagar'])) {
                    $rn['pingFatal'] = true;
                    \Navigatoren\Bygg\trinn_lagre_runde($A, $rn);
                }
            } catch (Throwable $e) {
                // Kan ikke noteres: neste trinn ser det som drept utenfra.
            }
            $feil = error_get_last();
            oppd_logg($k, 'FEIL. Pinget ble avbrutt' . ($feil ? ': ' . $feil['message'] : '.') . ' (' . oppd_minne() . '). Runden fortsetter i neste ping.');
        }
    });
    if ($r['feiledePing'] >= $k['maksFeiledePing']) {
        [$utfall, $melding, $res] = ['feilet', sprintf('%d ping med feil i runden; sist: %s.', $r['feiledePing'], $r['sisteFeil']), null];
    } else {
        try {
            [$r, $utfall, $melding, $res] = \Navigatoren\Bygg\trinn_arbeid($A, $r, $k, [
                'start' => $t0,
                'ut' => DATAMAPPE,
                'regellager' => oppd_regellager(),
                'maks_fall' => (float) $k['maksFall'],
                'logg' => $logg,
                'logg_feil' => $logg,
            ]);
        } catch (Throwable $e) {
            [$utfall, $melding, $res] = ['feilet', get_class($e) . ': ' . $e->getMessage() . ' (' . oppd_minne() . ')', null];
        }
    }
    $sek = round(microtime(true) - $t0, 1);
    $mb = (int) round(memory_get_peak_usage(true) / 1048576);
    $r['pingPagar'] = null;
    $r['sistePing'] = ['start' => (int) $t0, 'sek' => $sek, 'minneMB' => $mb, 'fraTrinn' => $fraTrinn, 'tilTrinn' => $r['trinn']];
    if ($utfall === 'fortsetter') {
        try {
            \Navigatoren\Bygg\trinn_lagre_runde($A, $r);
        } catch (Throwable $e) {
            oppd_logg($k, 'FEIL. Kan ikke lagre runden: ' . $e->getMessage());
        }
        $f = \Navigatoren\Bygg\trinn_fremdrift($A, $r);
        oppd_logg($k, sprintf('Ping ferdig: trinn %s → %s (%s), fremdrift %s, %.1f s, minnetopp %d MB.', $fraTrinn, $f['trinn'], $f['trinnNr'],
            $f['fremdrift'], $sek, $mb));
    } elseif ($utfall === 'ferdig') {
        oppd_tom_cache();
        $melding = sprintf('Ferdig: %d ping, henting %.1f s, bygging %.1f s.', $r['ping'], $r['tidHenting'], $res['tid_bygg']);
        oppd_trinn_avslutt($k, $r, true, $melding, $res);
        \Navigatoren\Bygg\trinn_forkast($A);
        oppd_logg($k, sprintf('Slutt. Runde %s: %s Siste ping %.1f s, minnetopp %d MB.', $r['id'], $melding, $sek, $mb));
        $ferdig = true; // runden er over; stopper utsendingen, er ikke det et feilet trinn
        oppd_varsle($k);
    } else {
        oppd_trinn_avslutt($k, $r, false, $melding, null);
        \Navigatoren\Bygg\trinn_forkast($A);
        oppd_logg($k, sprintf('FEIL. Runde %s feilet: %s Ingenting er skrevet; de gamle dataene gjelder fortsatt.', $r['id'], $melding));
        error_log('tilganger.no-oppdatering: runde ' . $r['id'] . ' feilet: ' . $melding);
        oppd_varsle_drift($k, $melding);
    }
    $ferdig = true;
}

/**
 * Ping i trinnvis modus (låsen er tatt). Svarer straks, og arbeider så i høyst tidPerKall sekunder.
 * $tving: ?tving=1 fra pingen med nøkkel. $besok: kalt fra POST /api/oppfrisk (api/oppfrisk.php): aldri tving, og
 * svarene er bare 204 (ingenting gjort) eller 202 {"status":"trinn"}, uten runde, trinn, fremdrift eller tider.
 */
function oppd_trinnvis(array $k, string $metode, int $neste, mixed $las, bool $tving = false, bool $besok = false): void
{
    $tving = $tving && !$besok;
    require_once __DIR__ . '/../verktoy/trinnvis.php';
    $A = oppd_arbeidsmappe();
    $r = \Navigatoren\Bygg\trinn_les_runde($A);
    $slipp = static function () use ($las): void {
        flock($las, LOCK_UN);
        fclose($las);
    };
    $for_gammel = $r !== null && time() - (int) $r['startet'] > (int) $k['maksRundealder'];
    if ($metode === 'HEAD') {
        // HEAD har ingen bivirkninger: en for gammel runde vises som ingen runde, men forkastes først av neste ping.
        $slipp();
        oppd_svar(200, $r !== null && !$for_gammel ? ['status' => 'runde pågår', 'runde' => $r['id']] + \Navigatoren\Bygg\trinn_fremdrift($A, $r)
            : ['status' => 'ikke nødvendig ennå', 'nesteTidligst' => oppd_tid($neste ?: null)]);
        return;
    }
    if ($for_gammel) {
        oppd_logg($k, sprintf('Merk: Runde %s (startet %s, trinn %s) ble ikke ferdig innen %d timer og forkastes. En ny runde starter.',
            $r['id'], oppd_tid((int) $r['startet']), $r['trinn'], intdiv((int) $k['maksRundealder'], 3600)));
        oppd_varsle_drift($k, sprintf('Runden ble ikke ferdig innen %d timer og ble forkastet.', intdiv((int) $k['maksRundealder'], 3600)), true);
        \Navigatoren\Bygg\trinn_forkast($A);
        $r = null;
    }
    if ($r !== null && $tving) {
        oppd_logg($k, sprintf('Merk: tving=1: runde %s (trinn %s) forkastes, og en ny runde starter.', $r['id'], $r['trinn']));
        \Navigatoren\Bygg\trinn_forkast($A);
        $r = null;
    }
    $ny = false;
    if ($r === null) {
        if (time() < $neste && !$tving) {
            $slipp();
            $besok ? oppd_svar_tomt() : oppd_svar(200, ['status' => 'ikke nødvendig ennå', 'nesteTidligst' => oppd_tid($neste ?: null)]);
            return;
        }
        try {
            $r = \Navigatoren\Bygg\trinn_ny_runde($A, $type = $besok ? oppd_type(oppd_les_status(), $k, time()) : oppd_onsket_type(oppd_les_status(), $k));
        } catch (Throwable $e) {
            $slipp();
            oppd_logg($k, 'FEIL. ' . $e->getMessage());
            $besok ? oppd_svar_tomt() : oppd_svar(503, ['feil' => 'Kan ikke lage arbeidsmappa.', 'status' => 503]);
            return;
        }
        $ny = true;
        oppd_logg($k, sprintf('Start: ny trinnvis runde %s, %s (tidPerKall %d s, kallTidsavbrudd %d s)%s.', $r['id'], oppd_typenavn($type), $k['tidPerKall'], $k['kallTidsavbrudd'],
            $besok ? ', startet av et besøk' : ''));
    }
    oppd_svar_og_fortsett(202, $besok ? ['status' => 'trinn']
        : ['status' => 'trinn', 'nyRunde' => $ny, 'runde' => $r['id']] + \Navigatoren\Bygg\trinn_fremdrift($A, $r));
    try {
        oppd_trinn_ping($k, $A, $r, $besok);
    } finally {
        $slipp();
    }
}

function oppdater_kjor(string $metode): void
{
    $k = oppd_konfig();
    $riktig = is_string($k['nokkel']) ? $k['nokkel'] : '';
    $gitt = oppd_nokkel_fra_foresporsel();
    // Uten nøkkel i konfig (eller for kort nøkkel) er siden stengt. Samme svar uansett hva som er galt.
    // Unntaket er lenken uten nøkkel og uten valg i trinnvis modus (webhotell): den gjør bare det tidsplanen alt sier, ett
    // trinn om gangen, og svarer som et besøk, uten detaljer. tving, status og kode krever nøkkelen.
    $apen = $k['modus'] === 'trinnvis' && $gitt === '' && !array_intersect_key($_GET, ['nokkel' => 1, 'tving' => 1, 'status' => 1, 'kode' => 1]);
    if (!$apen && (strlen($riktig) < 32 || $gitt === '' || !hash_equals($riktig, $gitt))) {
        oppd_svar(403, ['feil' => 'Ingen tilgang.', 'status' => 403]);
        return;
    }
    if (!in_array($metode, ['GET', 'POST', 'HEAD'], true)) {
        header('Allow: GET, POST, HEAD');
        oppd_svar(405, ['feil' => 'Metoden er ikke tillatt.', 'status' => 405]);
        return;
    }
    if (!empty($_GET['kode']) && !isset($_GET['status'])) {
        oppd_tillegg(['kode' => oppd_be_om_kodesjekk()]);
    }
    try {
        r_klargjor(); // lagringsmappa med logg/
    } catch (Throwable $e) {
        oppd_svar(503, ['feil' => 'Lagringsmappa er ikke tilgjengelig.', 'status' => 503]);
        return;
    }
    $las = @fopen(oppd_sti('oppdatering.laas'), 'c');
    if ($las === false) {
        oppd_svar(503, ['feil' => 'Kan ikke åpne låsfila.', 'status' => 503]);
        return;
    }
    $er_status = isset($_GET['status']);
    // Status tar en delt lås (så to statuskall eller et statuskall og et ping ikke stenger hverandre ute på samme måte
    // som en kjøring); en kjøring holder eksklusiv lås hele tiden.
    $har_las = flock($las, ($er_status ? LOCK_SH : LOCK_EX) | LOCK_NB);
    $s = oppd_les_status();
    if ($har_las) {
        $s = oppd_rett_avbrutt($s, $k);
    }
    $neste = oppd_neste($s, $k);

    if ($er_status) {
        if ($har_las) {
            flock($las, LOCK_UN);
        }
        $start = isset($s['sisteStart']) ? (int) $s['sisteStart'] : null;
        $runde = $k['modus'] === 'trinnvis' ? oppd_trinn_status() : null;
        if ($runde !== null) {
            // Trinnvis: et ping (ikke runden) som har holdt låsen lenger enn hengerEtter, henger.
            $start = $runde['pingPagarSiden'] !== null ? strtotime($runde['pingPagarSiden']) : null;
        }
        // En kjøring som har holdt på lenger enn hengerEtter, har trolig hengt seg opp (låsen slippes når prosessen dør).
        $henger = !$har_las && $start !== null && time() - $start > (int) $k['hengerEtter'];
        $vellykket = isset($s['sisteVellykkede']) ? (int) $s['sisteVellykkede'] : null;
        oppd_svar(200, [
            // Til overvåkingen: alt er i orden når forrige kjøring lyktes, ingen kjøring henger, og siste vellykkede
            // henting er nyere enn maksAlder. «lyktes» alene er ikke nok: den står uendret mens en kjøring pågår eller
            // henger, og når pingen har stoppet. Følges tidsplanen, må også siste fulle henting være nyere enn 48 timer, ellers
            // ville endringssjekkene skjult en full henting som aldri lykkes (mangler tidspunktet, er statusen fra en eldre utgave).
            'iOrden' => !$henger && ($s['lyktes'] ?? null) === true && $vellykket !== null && time() - $vellykket <= (int) $k['maksAlder']
                && ($k['minsteAvstand'] !== null || !isset($s['sisteFulle']) || time() - (int) $s['sisteFulle'] <= 172800),
            'kjorer' => !$har_las,
            'henger' => $henger,
            'sisteStart' => oppd_tid(isset($s['sisteStart']) ? (int) $s['sisteStart'] : null),
            'sisteSlutt' => oppd_tid(isset($s['sisteSlutt']) ? (int) $s['sisteSlutt'] : null),
            'varighetSek' => $s['varighetSek'] ?? null,
            'lyktes' => $s['lyktes'] ?? null,
            'melding' => $s['melding'] ?? null,
            'sisteVellykkede' => oppd_tid(isset($s['sisteVellykkede']) ? (int) $s['sisteVellykkede'] : null),
            'antall' => $s['antall'] ?? null,
            'nesteTidligst' => oppd_tid($neste ?: null),
            'sisteFulle' => oppd_tid(isset($s['sisteFulle']) ? (int) $s['sisteFulle'] : null),
            'minsteAvstandSek' => $k['minsteAvstand'] === null ? null : (int) $k['minsteAvstand'], // null: tidsplanen
            // Besøksdrevet oppdatering (POST /api/oppfrisk): virker bare i trinnvis modus.
            'besokende' => !$k['besokende'] ? 'av' : ($k['modus'] === 'trinnvis' ? 'på' : 'av (virker bare i trinnvis modus)'),
        ] + ($k['modus'] === 'trinnvis' ? [
            // Trinnvis: runden som pågår (trinn, fremdrift, antall ping), og den siste som ble ferdig eller feilet.
            'modus' => 'trinnvis',
            'runde' => $runde,
            'sisteFullforteRunde' => $s['sisteRunde'] ?? null,
        ] : []));
        return;
    }
    if (!$har_las) {
        $startet = isset($s['sisteStart']) ? (int) $s['sisteStart'] : null;
        if ($k['modus'] === 'trinnvis') {
            // Trinnvis: starten på pinget som arbeider nå (sisteStart er starten på forrige fullførte runde).
            $runde = oppd_trinn_status();
            $startet = $runde !== null && $runde['pingPagarSiden'] !== null ? strtotime($runde['pingPagarSiden']) : null;
        }
        oppd_svar(200, ['status' => 'kjører allerede', 'startet' => oppd_tid($startet ?: null)]);
        return;
    }
    if ($k['modus'] === 'trinnvis') {
        oppd_trinnvis($k, $metode, $neste, $las, !empty($_GET['tving']), $apen);
        return;
    }
    if ($metode === 'HEAD' || (time() < $neste && empty($_GET['tving']))) {
        flock($las, LOCK_UN);
        oppd_svar(200, ['status' => 'ikke nødvendig ennå', 'nesteTidligst' => oppd_tid($neste ?: null)]);
        return;
    }
    oppd_svar_og_fortsett(202, ['status' => 'startet']);
    try {
        oppd_jobb($k, oppd_onsket_type($s, $k));
    } finally {
        flock($las, LOCK_UN);
        fclose($las);
    }
}
