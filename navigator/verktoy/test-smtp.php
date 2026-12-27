<?php
/**
 * Tester e-postutsendingen i Ditt arbeidsområde (api/roller.php) med SMTP ende til ende, uten nett: skriptet starter selv en
 * liten SMTP-tjener for test (STARTTLS med et sertifikat fra en CA som lages for testen, AUTH PLAIN og LOGIN), og en
 * utviklingsserver med testkonfig der e-posten går dit. Så sjekkes:
 *   - innloggingslenken, invitasjonen og varselet før sletting: konvolutt, hoder (avsender «tilganger.no», emne, dato,
 *     MIME, quoted-printable), at alt er 7-biters med CRLF og korte linjer, at teksten er riktig norsk ord for ord,
 *     at lenken virker, at bunnteksten er de to siste linjene, og at invitasjonen ikke har navnet på arbeidsområdet i emnet
 *     eller lenker fra navnet;
 *   - at TLS er på før innloggingen hos tjeneren, og at klienten stopper (uten å sende passordet) når tjeneren ikke
 *     tilbyr STARTTLS, når sertifikatet ikke kan godkjennes, og når tjeneren ikke tilbyr PLAIN eller LOGIN;
 *   - feil hos tjeneren (avvist innlogging, avvist mottaker, lukket forbindelse, tidsavbrudd, ingen tjener): pen
 *     feilmelding til brukeren (503 «Vi fikk ikke sendt e-posten …»), lagret invitasjon med beskjed om at e-posten ikke
 *     kom fram, varsel før sletting som prøves igjen, og årsaken i feilloggen uten e-postadresser og uten passord;
 *   - punktum først på linjen, lange linjer og æøå direkte gjennom r_smtp() (modusen «direkte» under).
 *
 *   php navigator/verktoy/test-smtp.php [port]     (standard 8781; SMTP-tjeneren bruker porten over)
 *
 * SMTP-tjeneren kan også startes alene, for å prøve et oppsett med Apache eller nginx uten ekte e-post:
 *   php navigator/verktoy/test-smtp.php tjener <port> <mappe>
 * Den lager <mappe>/ca.pem (pek 'cafil' i SMTP-konfigen dit), tar imot bruker/passord fra <mappe>/innlogging
 * («bruker:passord», lages hvis den mangler), skriver hver e-post som en JSON-linje i <mappe>/post.jsonl, og leser
 * <mappe>/modus ved hver ny forbindelse (normal | avvis-innlogging | avvis-mottaker | steng | treg | uten-starttls |
 * bare-login | uten-auth). Tjeneren svarer bare på 127.0.0.1.
 * Avslutter med kode 0 når alt er grønt, ellers 1.
 */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

/* ---------- SMTP-tjeneren for test ---------- */

/** Lager en CA og et sertifikat for localhost signert av den, hvis de ikke finnes. */
function smtp_sertifikat(string $mappe): void
{
    if (is_file("$mappe/ca.pem") && is_file("$mappe/tjener.pem")) {
        return;
    }
    $cnf = "$mappe/openssl.cnf";
    file_put_contents($cnf, "[req]\ndistinguished_name=dn\n[dn]\n[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n"
        . "subjectKeyIdentifier=hash\n[tjener]\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\n"
        . "extendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n");
    $valg = ['config' => $cnf, 'digest_alg' => 'sha256', 'private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA];
    $caNokkel = openssl_pkey_new($valg);
    $caCsr = openssl_csr_new(['commonName' => 'Navigatoren SMTP-test-CA'], $caNokkel, $valg);
    $ca = openssl_csr_sign($caCsr, null, $caNokkel, 2, $valg + ['x509_extensions' => 'ca'], random_int(1, PHP_INT_MAX));
    $nokkel = openssl_pkey_new($valg);
    $csr = openssl_csr_new(['commonName' => 'localhost'], $nokkel, $valg);
    $cert = openssl_csr_sign($csr, $ca, $caNokkel, 2, $valg + ['x509_extensions' => 'tjener'], random_int(1, PHP_INT_MAX));
    openssl_x509_export($ca, $caPem);
    openssl_x509_export($cert, $certPem);
    openssl_pkey_export($nokkel, $nokkelPem);
    file_put_contents("$mappe/tjener.pem", $certPem . $nokkelPem);
    chmod("$mappe/tjener.pem", 0600);
    file_put_contents("$mappe/ca.pem", $caPem);
    chmod("$mappe/ca.pem", 0644);
}

function smtp_tjener(int $port, string $mappe): never
{
    if (!is_dir($mappe)) {
        mkdir($mappe, 0700, true);
    }
    smtp_sertifikat($mappe);
    if (!is_file("$mappe/innlogging")) {
        file_put_contents("$mappe/innlogging", 'navigator:' . bin2hex(random_bytes(12)));
        chmod("$mappe/innlogging", 0600);
    }
    $ctx = stream_context_create(['ssl' => ['local_cert' => "$mappe/tjener.pem", 'verify_peer' => false]]);
    $lytt = @stream_socket_server("tcp://127.0.0.1:$port", $en, $es, STREAM_SERVER_BIND | STREAM_SERVER_LISTEN, $ctx);
    if ($lytt === false) {
        fwrite(STDERR, "SMTP-tjeneren kan ikke lytte på $port: $es\n");
        exit(1);
    }
    fwrite(STDERR, "SMTP-tjener for test på 127.0.0.1:$port (mappe $mappe)\n");
    while (true) {
        $c = @stream_socket_accept($lytt, -1);
        if ($c === false) {
            continue;
        }
        // Hver forbindelse i en egen prosess (når pcntl finnes), så en treg forbindelse ikke holder igjen de neste.
        $pid = function_exists('pcntl_fork') ? pcntl_fork() : -1;
        if ($pid > 0) {
            @fclose($c);
            while (pcntl_waitpid(-1, $status, WNOHANG) > 0) {
            }
            continue;
        }
        try {
            smtp_samtale($c, $mappe);
        } catch (Throwable $e) {
            smtp_hendelse($mappe, ['feil' => $e->getMessage()]);
        }
        @fclose($c);
        if ($pid === 0) {
            exit(0);
        }
    }
}

function smtp_hendelse(string $mappe, array $h): void
{
    file_put_contents("$mappe/hendelser.jsonl", json_encode(['tid' => microtime(true)] + $h, JSON_UNESCAPED_UNICODE) . "\n", FILE_APPEND | LOCK_EX);
}

function smtp_samtale($c, string $mappe): void
{
    $modus = trim((string) @file_get_contents("$mappe/modus")) ?: 'normal';
    [$bruker, $passord] = explode(':', trim((string) file_get_contents("$mappe/innlogging")), 2);
    stream_set_timeout($c, 20);
    $si = fn(string $t) => fwrite($c, $t . "\r\n");
    $les = function () use ($c): ?string {
        $l = fgets($c, 4096);
        return $l === false ? null : rtrim($l, "\r\n");
    };
    smtp_hendelse($mappe, ['forbindelse' => $modus]);
    if ($modus === 'treg') {
        sleep(8); // lenger enn tidsavbruddet i testkonfigen
        return;
    }
    if ($modus === 'steng') {
        return; // lukker uten hilsen
    }
    $si('220 localhost ESMTP tilganger.no-test');
    $tls = false;
    $innlogget = false;
    $fra = null;
    $til = [];
    while (($l = $les()) !== null) {
        $kmd = strtoupper(explode(' ', $l, 2)[0]);
        $arg = explode(' ', $l, 2)[1] ?? '';
        smtp_hendelse($mappe, ['kmd' => $kmd, 'tls' => $tls, 'innlogget' => $innlogget]);
        if ($kmd === 'EHLO') {
            $u = ['250-localhost hei ' . $arg, '250-PIPELINING', '250-SIZE 10485760'];
            if (!$tls && $modus !== 'uten-starttls') {
                $u[] = '250-STARTTLS';
            }
            if ($tls || $modus === 'uten-starttls') {
                if ($modus === 'bare-login') {
                    $u[] = '250-AUTH LOGIN';
                } elseif ($modus !== 'uten-auth') {
                    $u[] = '250-AUTH PLAIN LOGIN';
                }
            }
            $u[] = '250 8BITMIME';
            $si(implode("\r\n", $u));
        } elseif ($kmd === 'STARTTLS' && !$tls && $modus !== 'uten-starttls') {
            $si('220 2.0.0 klar for TLS');
            if (!@stream_socket_enable_crypto($c, true, STREAM_CRYPTO_METHOD_TLS_SERVER)) {
                smtp_hendelse($mappe, ['feil' => 'TLS-håndtrykket feilet']);
                return;
            }
            $tls = true;
        } elseif ($kmd === 'AUTH') {
            $deler = explode(' ', $arg);
            $metode = strtoupper($deler[0]);
            if ($metode === 'PLAIN') {
                $b = base64_decode($deler[1] ?? '', true);
                [, $gittBruker, $gittPassord] = array_pad(explode("\0", (string) $b), 3, '');
            } elseif ($metode === 'LOGIN') {
                $si('334 VXNlcm5hbWU6');
                $gittBruker = (string) base64_decode((string) $les(), true);
                $si('334 UGFzc3dvcmQ6');
                $gittPassord = (string) base64_decode((string) $les(), true);
            } else {
                $si('504 5.5.4 ukjent metode');
                continue;
            }
            smtp_hendelse($mappe, ['auth' => $metode, 'tls' => $tls, 'riktig' => $gittBruker === $bruker && $gittPassord === $passord]);
            if ($modus === 'avvis-innlogging' || $gittBruker !== $bruker || $gittPassord !== $passord) {
                $si('535 5.7.8 Authentication credentials invalid');
            } else {
                $innlogget = true;
                $si('235 2.7.0 innlogget');
            }
        } elseif ($kmd === 'MAIL') {
            if (!$innlogget) {
                $si('530 5.7.0 Authentication required');
                continue;
            }
            $fra = preg_match('/^FROM:<([^>]*)>/i', $arg, $m) ? $m[1] : null;
            $til = [];
            $si('250 2.1.0 ok');
        } elseif ($kmd === 'RCPT') {
            $adr = preg_match('/^TO:<([^>]*)>/i', $arg, $m) ? $m[1] : '';
            if ($modus === 'avvis-mottaker') {
                $si("550 5.1.1 <$adr>: Recipient address rejected: User unknown");
                continue;
            }
            $til[] = $adr;
            $si('250 2.1.5 ok');
        } elseif ($kmd === 'DATA') {
            if ($fra === null || $til === []) {
                $si('503 5.5.1 feil rekkefølge');
                continue;
            }
            $si('354 avslutt med <CRLF>.<CRLF>');
            $data = '';
            while (($r = fgets($c, 4096)) !== false && $r !== ".\r\n") {
                $data .= $r;
            }
            file_put_contents("$mappe/post.jsonl", json_encode(['tid' => time(), 'tls' => $tls, 'fra' => $fra, 'til' => $til,
                'data' => $data], JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) . "\n", FILE_APPEND | LOCK_EX);
            $fra = null;
            $til = [];
            $si('250 2.0.0 tatt imot');
        } elseif ($kmd === 'RSET') {
            $fra = null;
            $til = [];
            $si('250 ok');
        } elseif ($kmd === 'QUIT') {
            $si('221 2.0.0 ha det');
            return;
        } else {
            $si('502 5.5.2 ukjent kommando');
        }
    }
}

/** Leser e-postene tjeneren har tatt imot, og pakker ut hoder og kropp. */
function smtp_post(string $mappe): array
{
    $ut = [];
    foreach (file("$mappe/post.jsonl", FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $l) {
        $p = json_decode($l, true);
        [$hode, $kropp] = array_pad(explode("\r\n\r\n", $p['data'], 2), 2, '');
        $hoder = [];
        foreach (preg_split('/\r\n(?![ \t])/', $hode) as $h) {
            [$k, $v] = array_pad(explode(':', $h, 2), 2, '');
            $hoder[strtolower($k)] = trim(preg_replace('/\r\n[ \t]+/', ' ', $v));
        }
        // Avslutningen «.» er tatt bort av tjeneren; doble punktum først på linjen gjøres om (RFC 5321, 4.5.2).
        $kroppRaa = preg_replace('/^\.\./m', '.', $kropp);
        $p['hoder'] = $hoder;
        $p['raa'] = $kropp;
        $p['tekst'] = quoted_printable_decode($kroppRaa);
        $p['emne'] = iconv_mime_decode($hoder['subject'] ?? '', ICONV_MIME_DECODE_CONTINUE_ON_ERROR, 'UTF-8');
        $p['avsender'] = iconv_mime_decode($hoder['from'] ?? '', ICONV_MIME_DECODE_CONTINUE_ON_ERROR, 'UTF-8');
        $ut[] = $p;
    }
    return $ut;
}

/* ---------- direkte: r_smtp() med vanskelig tekst ---------- */

if (($argv[1] ?? '') === 'direkte') {
    // Kjøres som egen prosess av testen under: laster roller.php slik api/index.php gjør.
    define('DATANAVIGATOR_API', true);
    class ApiFeil extends Exception
    {
    }
    require __DIR__ . '/../api/roller.php';
    $s = json_decode((string) file_get_contents($argv[2]), true);
    try {
        r_smtp($s['smtp'], $s['fra'], $s['fraNavn'], $s['til'], $s['emne'], $s['tekst']);
        echo "sendt\n";
        exit(0);
    } catch (Throwable $e) {
        echo get_class($e), ': ', $e->getMessage(), "\n";
        exit(1);
    }
}

if (($argv[1] ?? '') === 'tjener') {
    smtp_tjener((int) ($argv[2] ?? 2525), (string) ($argv[3] ?? sys_get_temp_dir() . '/navigator-smtp'));
}

/* ---------- testen ---------- */

$PORT = (int) ($argv[1] ?? 8781);
$SMTP_PORT = $PORT + 1;
$BASIS = "http://127.0.0.1:$PORT";
$NAV = dirname(__DIR__);
$TMP = sys_get_temp_dir() . '/datanavigator-test-smtp-' . bin2hex(random_bytes(4));
$LAGRING = "$TMP/lagring";
$POST = "$TMP/smtp";
mkdir($POST, 0700, true);
$PASSORD = 'hemmelig-' . bin2hex(random_bytes(8));
file_put_contents("$POST/innlogging", "navigator-test:$PASSORD");
$KARI = 'kari.nordmann@kommune.no';
$OLA = 'ola.hansen@kommune.no';
$PER = 'per.berg@kommune.no';
$FRA = 'ikke-svar@navigator.eksempel.no';

$SMTP = ['vert' => 'localhost', 'port' => $SMTP_PORT, 'kryptering' => 'tls', 'bruker' => 'navigator-test', 'passord' => $PASSORD,
    'tidsavbrudd' => 2, 'cafil' => "$POST/ca.pem"];
function skriv_konfig(array $smtp): void
{
    global $TMP, $LAGRING, $FRA;
    $k = [
        'lagring' => $LAGRING,
        'basisUrl' => 'https://navigator.eksempel.no/',
        'hemmelighet' => str_repeat('h', 64),
        'epost' => ['metode' => 'smtp', 'fra' => $FRA, 'fraNavn' => 'tilganger.no', 'smtp' => $smtp],
        'grenser' => ['epostMellomrom' => 0, 'epostPerTime' => 100, 'ipPerTime' => 200, 'invitasjonerPerTime' => 100,
            'invitasjonerPerKontoPerTime' => 100],
    ];
    // Atomisk: utviklingsserveren leser konfigen på nytt ved hver forespørsel.
    file_put_contents("$TMP/konfig.php.tmp", "<?php return " . var_export($k, true) . ";\n");
    rename("$TMP/konfig.php.tmp", "$TMP/konfig.php");
}
skriv_konfig($SMTP);

$env = ['DATANAVIGATOR_KONFIG' => "$TMP/konfig.php"] + getenv();
$smtpTjener = proc_open([PHP_BINARY, __FILE__, 'tjener', (string) $SMTP_PORT, $POST], [0 => ['file', '/dev/null', 'r'],
    1 => ['file', "$TMP/smtp.log", 'a'], 2 => ['file', "$TMP/smtp.log", 'a']], $rør);
// Uten opcache: konfigen skrives om underveis, og opcache i utviklingsserveren ville brukt den gamle i opptil 2 sekunder.
$server = proc_open([PHP_BINARY, '-d', 'opcache.enable=0', '-S', "127.0.0.1:$PORT", '-t', $NAV, "$NAV/router.php"], [0 => ['file', '/dev/null', 'r'],
    1 => ['file', "$TMP/server.log", 'a'], 2 => ['file', "$TMP/server.log", 'a']], $rør2, null, $env);
register_shutdown_function(function () use (&$server, &$smtpTjener, $TMP) {
    foreach ([&$server, &$smtpTjener] as &$p) {
        if (is_resource($p)) {
            proc_terminate($p);
            proc_close($p);
        }
    }
    exec('rm -rf ' . escapeshellarg($TMP));
});
foreach ([$PORT, $SMTP_PORT] as $p) {
    for ($i = 0; $i < 100 && @fsockopen('127.0.0.1', $p) === false; $i++) {
        usleep(100000);
    }
}

$ok = 0;
$feil = 0;
function sjekk(string $navn, bool $vilkar, string $detalj = ''): void
{
    global $ok, $feil;
    if ($vilkar) {
        $ok++;
        echo "  ok    $navn\n";
    } else {
        $feil++;
        echo "  FEIL  $navn" . ($detalj !== '' ? " — $detalj" : '') . "\n";
    }
}

function hent(string $metode, string $sti, ?array $kropp = null, array $hoder = []): array
{
    global $BASIS;
    $innhold = $kropp === null ? '' : json_encode($kropp, JSON_UNESCAPED_UNICODE);
    if ($innhold !== '') {
        $hoder[] = 'Content-Type: application/json';
    }
    $ctx = stream_context_create(['http' => ['method' => $metode, 'ignore_errors' => true, 'timeout' => 30,
        'header' => implode("\r\n", $hoder), 'content' => $innhold]]);
    $t0 = microtime(true);
    $svar = @file_get_contents($BASIS . $sti, false, $ctx);
    $status = 0;
    foreach ($http_response_header ?? [] as $linje) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $linje, $m)) {
            $status = (int) $m[1];
        }
    }
    return ['status' => $status, 'kropp' => (string) $svar, 'json' => is_string($svar) ? json_decode($svar, true) : null,
        'sek' => microtime(true) - $t0];
}

function modus(string $m): void
{
    global $POST;
    file_put_contents("$POST/modus", $m);
}

/** E-postene til en adresse som er kommet siden forrige kall. */
function ny_post(?string $til = null): array
{
    global $POST;
    static $sett = 0;
    $alle = smtp_post($POST);
    $nye = array_slice($alle, $sett);
    $sett = count($alle);
    return $til === null ? $nye : array_values(array_filter($nye, fn($p) => in_array($til, $p['til'], true)));
}

function serverlogg(): string
{
    global $TMP;
    return (string) @file_get_contents("$TMP/server.log");
}

/** Felles sjekker av formen på en e-post fra tilganger.no. */
function sjekk_form(string $hva, array $p, string $til, string $emne): void
{
    global $FRA;
    $h = $p['hoder'];
    sjekk("$hva: konvolutt fra $FRA til mottakeren", $p['fra'] === $FRA && $p['til'] === [$til], json_encode([$p['fra'], $p['til']]));
    sjekk("$hva: sendt over TLS", $p['tls'] === true);
    sjekk("$hva: avsender «tilganger.no <$FRA>»", $p['avsender'] === "tilganger.no <$FRA>", $p['avsender']);
    sjekk("$hva: To-hodet er mottakeren", ($h['to'] ?? '') === "<$til>", $h['to'] ?? '');
    sjekk("$hva: emnet «{$emne}»", $p['emne'] === $emne, $p['emne']);
    sjekk("$hva: Date kan leses og er nå", isset($h['date']) && abs(strtotime($h['date']) - time()) < 120, $h['date'] ?? '');
    sjekk("$hva: Message-ID på avsenderdomenet", (bool) preg_match('/^<[0-9a-f]{24}@navigator\.eksempel\.no>$/', $h['message-id'] ?? ''), $h['message-id'] ?? '');
    sjekk("$hva: MIME med text/plain i UTF-8 og quoted-printable", ($h['mime-version'] ?? '') === '1.0'
        && ($h['content-type'] ?? '') === 'text/plain; charset=UTF-8' && ($h['content-transfer-encoding'] ?? '') === 'quoted-printable');
    sjekk("$hva: Auto-Submitted: auto-generated", ($h['auto-submitted'] ?? '') === 'auto-generated');
    sjekk("$hva: hele meldingen er 7-biters ASCII", !preg_match('/[^\x09\x0a\x0d\x20-\x7e]/', $p['data']));
    sjekk("$hva: alle linjeskift er CRLF", !preg_match('/(?<!\r)\n|\r(?!\n)/', $p['data']));
    $lange = array_filter(explode("\r\n", $p['raa']), fn($l) => strlen($l) > 76);
    sjekk("$hva: ingen linje i kroppen er lengre enn 76 tegn", $lange === [], (string) reset($lange));
    sjekk("$hva: teksten er gyldig UTF-8", mb_check_encoding($p['tekst'], 'UTF-8'));
    $linjer = explode("\r\n", rtrim($p['tekst'], "\r\n"));
    sjekk("$hva: bunnteksten er de to siste linjene", implode("\n", array_slice($linjer, -2)) === "tilganger.no er et privat initiativ fra Magne Haagen Grøtting.\nTjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.", (string) end($linjer));
    sjekk("$hva: ingen andre e-postadresser i teksten enn mottakerens", !preg_match_all('/[\w.+-]+@[\w-]+(\.[\w-]+)+/', str_replace($til, '', $p['tekst'])));
}

echo "SMTP-tjener for test på $SMTP_PORT, utviklingsserver på $PORT\n";
sjekk('SMTP-tjeneren for test kjører', @fsockopen('127.0.0.1', $SMTP_PORT) !== false, (string) @file_get_contents("$TMP/smtp.log"));
modus('normal');

/* --- innloggingslenke (ny konto) --- */
$r = hent('POST', '/api/konto/lenke', ['epost' => $KARI]);
sjekk('innloggingslenke: 202', $r['status'] === 202, $r['status'] . ' ' . substr($r['kropp'], 0, 300));
$post = ny_post($KARI);
sjekk('innloggingslenke: én e-post tatt imot', count($post) === 1, (string) count($post));
$p = $post[0] ?? ['hoder' => [], 'data' => '', 'raa' => '', 'tekst' => '', 'emne' => '', 'avsender' => '', 'fra' => '', 'til' => [], 'tls' => false];
sjekk_form('innloggingslenke', $p, $KARI, 'Innloggingslenke til Ditt arbeidsområde på tilganger.no');
$tekst = rtrim(str_replace("\r\n", "\n", $p['tekst']), "\n");
preg_match('~^https://navigator\.eksempel\.no/#/roller/inn/([A-Za-z0-9_-]{43})$~m', $tekst, $m);
$token = $m[1] ?? '';
sjekk('innloggingslenke: lenken peker til basisUrl og står alene på en linje', $token !== '', $tekst);
$forventet = "Hei!\n\nDet finnes ikke noe arbeidsområde registrert til denne adressen ennå. Klikker du lenken, opprettes et tomt arbeidsområde som du blir eier av.\n\n"
    . "Opprett arbeidsområde:\nhttps://navigator.eksempel.no/#/roller/inn/$token\n\n"
    . "Lenken virker i 30 minutter og kan brukes én gang. Den logger inn nettleseren du åpner den i.\n\n"
    . "Ba du ikke om denne lenken? Da kan du se bort fra e-posten. Ingen får tilgang uten å klikke lenken.\n\n"
    . "Del ikke lenken – den er personlig. Vil du gi en kollega tilgang, bruk delingslenken (lesetilgang) eller legg kollegaen til som redaktør.\n\n"
    . "Hilsen\ntilganger.no\n\n--\nDenne e-posten er sendt automatisk og kan ikke besvares. Adressen din brukes bare til innloggingslenker, invitasjoner og varsler du selv slår på.\n"
    . "tilganger.no er et privat initiativ fra Magne Haagen Grøtting.\nTjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.";
sjekk('innloggingslenke: teksten er nøyaktig som ventet (norsk, æøå, tankestrek)', $tekst === $forventet, "\n" . $tekst);
$hend = array_map(fn($l) => json_decode($l, true), file("$POST/hendelser.jsonl", FILE_IGNORE_NEW_LINES) ?: []);
$auth = array_values(array_filter($hend, fn($h) => isset($h['auth'])));
sjekk('innloggingslenke: AUTH PLAIN med riktig bruker og passord, etter STARTTLS', ($auth[0]['auth'] ?? '') === 'PLAIN'
    && ($auth[0]['tls'] ?? false) === true && ($auth[0]['riktig'] ?? false) === true, json_encode($auth));
$foerTls = array_filter($hend, fn($h) => isset($h['kmd']) && !$h['tls'] && !in_array($h['kmd'], ['EHLO', 'STARTTLS'], true));
sjekk('innloggingslenke: ingen kommandoer utenom EHLO og STARTTLS før TLS', $foerTls === [], json_encode(array_values($foerTls)));
$inn = hent('POST', '/api/konto/inn', ['token' => $token]);
sjekk('innloggingslenke: lenken fra e-posten logger inn', $inn['status'] === 200 && strlen((string) ($inn['json']['nokkel'] ?? '')) > 20, $inn['status'] . ' ' . substr($inn['kropp'], 0, 200));
$NOKKEL = ['X-Nokkel: ' . ($inn['json']['nokkel'] ?? '')];
$AID = (string) ($inn['json']['arbeidsomrade'] ?? '');

/* --- innloggingslenke (konto finnes) --- */
$r = hent('POST', '/api/konto/lenke', ['epost' => $KARI]);
$p = ny_post($KARI)[0] ?? ['tekst' => ''];
$tekst = rtrim(str_replace("\r\n", "\n", $p['tekst']), "\n");
sjekk('innloggingslenke for eksisterende konto: 202 og egen tekst', $r['status'] === 202
    && str_starts_with($tekst, "Hei!\n\nNoen – forhåpentligvis du – ba om å logge inn på Ditt arbeidsområde på tilganger.no med denne e-postadressen.\n\nLogg inn på Ditt arbeidsområde:\nhttps://navigator.eksempel.no/#/roller/inn/"), $tekst);

/* --- invitasjon --- */
$r = hent('PUT', "/api/arbeidsomrade/$AID", ['navn' => 'Personal og lønn (se www.svindel.no eller https://svindel.no/x)'], $NOKKEL);
sjekk('arbeidsområdet får et navn med lenker', $r['status'] === 200, $r['status'] . ' ' . substr($r['kropp'], 0, 200));
$r = hent('POST', "/api/arbeidsomrade/$AID/redaktorer", ['epost' => $OLA], $NOKKEL);
sjekk('invitasjon: 201 uten epostFeilet', $r['status'] === 201 && !isset($r['json']['epostFeilet']), $r['status'] . ' ' . substr($r['kropp'], 0, 300));
$MID = (string) ($r['json']['medlem']['id'] ?? '');
$post = ny_post($OLA);
sjekk('invitasjon: én e-post tatt imot', count($post) === 1, (string) count($post));
$p = $post[0] ?? $p;
sjekk_form('invitasjon', $p, $OLA, 'Du er invitert som redaktør av et arbeidsområde på tilganger.no');
$tekst = rtrim(str_replace("\r\n", "\n", $p['tekst']), "\n");
preg_match('~^https://navigator\.eksempel\.no/#/roller/inn/([A-Za-z0-9_-]{43})$~m', $tekst, $m);
$invToken = $m[1] ?? '';
$forventet = "Hei!\n\nDu er lagt til som redaktør for arbeidsområdet «Personal og lønn (se [lenke fjernet] eller [lenke fjernet]» på tilganger.no. Invitasjonen er sendt av k***@k***.no.\n\n"
    . "Som redaktør kan du opprette og endre tilgangsprofiler og skreddersydde tilgangspakker. Endringene dine føres i en endringslogg som andre redaktører kan se, med e-postadressen din maskert.\n\n"
    . "Godta og logg inn:\nhttps://navigator.eksempel.no/#/roller/inn/$invToken\n\n"
    . "Lenken virker i 7 dager og kan brukes én gang. Senere logger du inn med e-postadressen din på innloggingssiden.\n\n"
    . "Tilgangsprofilene i arbeidsområdet finnes ikke i Altinn, men er lister for den enkelte bruker, for eksempel til oppsett av integrasjoner eller manuell tilgangsstyring. Ingen tilganger i Altinn endres.\n\n"
    . "Kjenner du ikke til dette? Se bort fra e-posten. Du blir ikke redaktør før du klikker lenken, og eieren kan trekke invitasjonen tilbake.\n\n"
    . "Hilsen\ntilganger.no\n\n--\nDenne e-posten er sendt automatisk og kan ikke besvares. Adressen din brukes bare til innloggingslenker, invitasjoner og varsler du selv slår på.\n"
    . "tilganger.no er et privat initiativ fra Magne Haagen Grøtting.\nTjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.";
sjekk('invitasjon: teksten er nøyaktig som ventet, uten lenker fra navnet og med maskert avsender (også domenet)', $tekst === $forventet, "\n" . $tekst);
sjekk('invitasjon: inviterende adresse står ikke i e-posten', !str_contains($p['data'], 'kari'));

/* --- varsel før sletting --- */
function sett_inaktiv(string $aid): void
{
    global $LAGRING;
    $fil = "$LAGRING/arbeidsomrader/$aid.json";
    $ws = json_decode((string) file_get_contents($fil), true);
    $ws['sistApnet'] = time() - 366 * 86400;
    $ws['varslet'] = null;
    file_put_contents($fil, json_encode($ws, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    chmod($fil, 0600);
    @unlink("$LAGRING/.rydd"); // ryddingen kjører ellers bare én gang i timen
}
function varslet(string $aid): mixed
{
    global $LAGRING;
    $raa = (string) @file_get_contents("$LAGRING/arbeidsomrader/$aid.json");
    $ws = json_decode($raa, true);
    return is_array($ws) && array_key_exists('varslet', $ws) ? $ws['varslet'] : 'ukjent: ' . substr($raa, 0, 300);
}
sett_inaktiv($AID);
modus('avvis-mottaker');
// Ryddingen (med varselet) kjører etter en vellykket skrivende forespørsel, her et nytt arbeidsområde.
$r = hent('POST', '/api/arbeidsomrade', ['navn' => 'Et annet arbeidsområde'], $NOKKEL);
hent('GET', '/api/konto'); // svaret kommer før ryddingen: tjeneren (én arbeider) tar neste kall først når den er ferdig
sjekk('varsel før sletting: e-posten avvises → arbeidsområdet er ikke merket som varslet (prøves igjen)', varslet($AID) === null, json_encode(varslet($AID)));
sjekk('varsel før sletting: feilen står i feilloggen', str_contains(serverlogg(), 'varsel før sletting kunne ikke sendes'));
modus('normal');
@unlink("$LAGRING/.rydd");
$r = hent('POST', '/api/arbeidsomrade', ['navn' => 'Et tredje arbeidsområde'], $NOKKEL);
hent('GET', '/api/konto'); // svaret kommer før ryddingen: tjeneren (én arbeider) tar neste kall først når den er ferdig
$post = ny_post($KARI);
sjekk('varsel før sletting: sendt til eieren (ikke til den som bare er invitert)', count($post) === 1 && ny_post($OLA) === [], (string) count($post));
$p = $post[0] ?? $p;
sjekk_form('varsel før sletting', $p, $KARI, 'Et arbeidsområde på tilganger.no slettes om 30 dager');
$tekst = rtrim(str_replace("\r\n", "\n", $p['tekst']), "\n");
$forventet = "Hei!\n\nArbeidsområdet «Personal og lønn (se [lenke fjernet] eller [lenke fjernet]» på tilganger.no er ikke åpnet på 12 måneder. Det slettes om 30 dager.\n\n"
    . "Vil du beholde det, logger du inn og åpner arbeidsområdet før den tid.\n\n"
    . "Hilsen\ntilganger.no\n\n--\nDenne e-posten er sendt automatisk og kan ikke besvares.\n"
    . "tilganger.no er et privat initiativ fra Magne Haagen Grøtting.\nTjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.";
sjekk('varsel før sletting: teksten er nøyaktig som ventet', $tekst === $forventet, "\n" . $tekst);
sjekk('varsel før sletting: arbeidsområdet er merket som varslet', is_int(varslet($AID)));

/* --- feil hos SMTP-tjeneren --- */
$FEILMELDING = 'Vi fikk ikke sendt e-posten akkurat nå. Prøv igjen om noen minutter. Hjelper ikke det, kontakt driftsansvarlig.';
$lenkerFoer = count(glob("$LAGRING/lenker/*.json") ?: []);
$tilfeller = [
    'avvis-innlogging' => ['tjeneren avviser innloggingen', 'uventet svar (innlogging): 535'],
    'avvis-mottaker' => ['tjeneren avviser mottakeren', 'uventet svar (RCPT TO): 550 5.1.1 <[e-post]>'],
    'steng' => ['tjeneren lukker forbindelsen', 'uventet svar (hilsen): forbindelsen ble lukket'],
    'treg' => ['tjeneren svarer ikke (tidsavbrudd)', 'tidsavbrudd (hilsen)'],
    'uten-starttls' => ['tjeneren tilbyr ikke STARTTLS', 'tjeneren tilbyr ikke STARTTLS'],
    'uten-auth' => ['tjeneren tilbyr ikke innlogging', 'tjeneren tilbyr ikke innlogging med PLAIN eller LOGIN'],
];
foreach ($tilfeller as $mod => [$hva, $iLogg]) {
    modus($mod);
    $foer = strlen(serverlogg());
    $antHend = count(file("$POST/hendelser.jsonl") ?: []);
    $r = hent('POST', '/api/konto/lenke', ['epost' => $PER]);
    sjekk("$hva: 503 med pen feilmelding", $r['status'] === 503 && ($r['json']['feil'] ?? '') === $FEILMELDING
        && ($r['json']['kode'] ?? '') === 'epost', $r['status'] . ' ' . substr($r['kropp'], 0, 300));
    sjekk("$hva: svaret kommer innen tidsavbruddet", $r['sek'] < 6, sprintf('%.1f s', $r['sek']));
    $ny = substr(serverlogg(), $foer);
    sjekk("$hva: årsaken står i feilloggen («{$iLogg}»)", str_contains($ny, 'e-post feilet: SMTP: ' . $iLogg), trim($ny));
    sjekk("$hva: ingen e-post tatt imot", ny_post() === []);
    if ($mod === 'uten-starttls') {
        $nye = array_slice(array_map(fn($l) => json_decode($l, true), file("$POST/hendelser.jsonl") ?: []), $antHend);
        sjekk("$hva: ingen innlogging eller avsender sendt i klartekst", array_filter($nye, fn($h) => isset($h['auth'])
            || in_array($h['kmd'] ?? '', ['AUTH', 'MAIL', 'RCPT'], true)) === [], json_encode($nye));
    }
}
sjekk('feil hos tjeneren: lenkene som ikke kom fram, er slettet', count(glob("$LAGRING/lenker/*.json") ?: []) === $lenkerFoer,
    count(glob("$LAGRING/lenker/*.json") ?: []) . " mot $lenkerFoer");

modus('bare-login');
$r = hent('POST', '/api/konto/lenke', ['epost' => $PER]);
$hend = array_map(fn($l) => json_decode($l, true), file("$POST/hendelser.jsonl") ?: []);
$sisteAuth = array_values(array_filter($hend, fn($h) => isset($h['auth'])));
sjekk('tjeneren tilbyr bare AUTH LOGIN: innloggingen bruker LOGIN og e-posten sendes', $r['status'] === 202 && count(ny_post($PER)) === 1
    && (end($sisteAuth)['auth'] ?? '') === 'LOGIN' && (end($sisteAuth)['riktig'] ?? false) === true, $r['status'] . ' ' . json_encode(end($sisteAuth)));
modus('normal');

// Sertifikatet kan ikke godkjennes (uten cafil er test-CA-en ukjent) og ingen tjener på porten.
foreach ([['sertifikatet kan ikke godkjennes', ['cafil' => ''], 'STARTTLS feilet (sertifikatet kunne ikke godkjennes)'],
    ['ingen tjener på porten', ['port' => $SMTP_PORT + 7], 'får ikke kontakt med localhost:' . ($SMTP_PORT + 7)],
    ['feil passord', ['passord' => 'feil'], 'uventet svar (innlogging): 535'],
    ['CA-fila kan ikke leses', ['cafil' => "$POST/finnes-ikke.pem"], 'CA-fila i cafil kan ikke leses av PHP-brukeren']] as [$hva, $endring, $iLogg]) {
    skriv_konfig(array_replace($SMTP, $endring));
    $foer = strlen(serverlogg());
    $r = hent('POST', '/api/konto/lenke', ['epost' => $PER]);
    $ny = substr(serverlogg(), $foer);
    sjekk("$hva: 503 med pen feilmelding og årsaken i feilloggen", $r['status'] === 503 && ($r['json']['feil'] ?? '') === $FEILMELDING
        && str_contains($ny, $iLogg), $r['status'] . ' ' . trim($ny));
}
skriv_konfig(array_replace($SMTP, ['kryptering' => 'ingen']));
$r = hent('POST', '/api/konto/lenke', ['epost' => $PER]);
sjekk('SMTP uten TLS med innlogging nektes (503 konfig)', $r['status'] === 503 && ($r['json']['kode'] ?? '') === 'konfig', $r['status'] . ' ' . substr($r['kropp'], 0, 200));
skriv_konfig($SMTP);

/* --- invitasjon når e-posten ikke kommer fram --- */
modus('avvis-mottaker');
$r = hent('POST', "/api/arbeidsomrade/$AID/redaktorer", ['epost' => $PER], $NOKKEL);
sjekk('invitasjon som ikke kommer fram: 201, lagret, med epostFeilet og forklaring', $r['status'] === 201 && ($r['json']['epostFeilet'] ?? false) === true
    && str_starts_with((string) ($r['json']['melding'] ?? ''), 'Invitasjonen er lagret, men e-posten kunne ikke sendes.'), $r['status'] . ' ' . substr($r['kropp'], 0, 300));
$PERID = (string) ($r['json']['medlem']['id'] ?? '');
$logg = hent('GET', "/api/arbeidsomrade/$AID/logg", null, $NOKKEL);
$siste = $logg['json']['logg'][0] ?? $logg['json'][0] ?? null;
sjekk('invitasjon som ikke kommer fram: endringsloggen sier at e-posten ikke ble sendt', str_contains($logg['kropp'], 'Invitasjonen er lagret, men e-posten kunne ikke sendes.'), substr($logg['kropp'], 0, 300));
modus('normal');
$r = hent('POST', "/api/arbeidsomrade/$AID/redaktorer/$PERID/send", null, $NOKKEL);
sjekk('invitasjonen sendt på nytt når tjeneren virker: 200 uten epostFeilet, og e-posten kommer', $r['status'] === 200 && !isset($r['json']['epostFeilet'])
    && count(ny_post($PER)) === 1, $r['status'] . ' ' . substr($r['kropp'], 0, 200));
modus('avvis-mottaker');
$r = hent('POST', "/api/arbeidsomrade/$AID/redaktorer/$PERID/send", null, $NOKKEL);
sjekk('invitasjonen sendt på nytt når e-posten ikke kommer fram: 200 med epostFeilet', $r['status'] === 200 && ($r['json']['epostFeilet'] ?? false) === true, $r['status'] . ' ' . substr($r['kropp'], 0, 200));
modus('normal');
$godta = hent('POST', '/api/konto/inn', ['token' => $invToken]);
sjekk('invitasjonslenken fra e-posten virker', $godta['status'] === 200, $godta['status'] . ' ' . substr($godta['kropp'], 0, 200));

/* --- r_smtp() direkte: punktum først på linjen, lange linjer, æøå og linjeskift av alle slag --- */
$vanskelig = "Første linje med æøå ÆØÅ – og «sitat».\r\n.\n.punktum først\r..to punktum\n"
    . str_repeat('Lang linje med blåbærsyltetøy og ', 12) . "slutt.\n\n=?UTF-8?Q?ikke-et-hode?= = likhetstegn\n  innrykk og tabulator\t\nSiste linje 😀";
file_put_contents("$TMP/direkte.json", json_encode(['smtp' => $SMTP, 'fra' => $FRA, 'fraNavn' => 'tilganger.no', 'til' => $PER,
    'emne' => 'Ærlig talt – en «lang» emnelinje med æøå som må brytes over flere linjer fordi den er lengre enn sytti tegn', 'tekst' => $vanskelig], JSON_UNESCAPED_UNICODE));
$ut = shell_exec('DATANAVIGATOR_KONFIG=' . escapeshellarg("$TMP/konfig.php") . ' ' . escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__FILE__) . ' direkte ' . escapeshellarg("$TMP/direkte.json") . ' 2>&1');
sjekk('r_smtp direkte: sendt', trim((string) $ut) === 'sendt', (string) $ut);
$p = ny_post($PER)[0] ?? ['tekst' => '', 'emne' => '', 'data' => '', 'raa' => ''];
$normal = str_replace(["\r\n", "\r"], "\n", $vanskelig);
sjekk('r_smtp direkte: teksten kommer fram uendret (punktum, lange linjer, æøå, emoji, likhetstegn)', rtrim(str_replace("\r\n", "\n", $p['tekst']), "\n") === $normal,
    json_encode(str_replace("\r\n", "\n", $p['tekst']), JSON_UNESCAPED_UNICODE));
sjekk('r_smtp direkte: punktum først på en linje er doblet i overføringen', str_contains("\r\n" . $p['raa'], "\r\n..\r\n") && str_contains($p['raa'], "\r\n..punktum først") === false
    && str_contains($p['raa'], "\r\n..punktum f=C3=B8rst"), json_encode(substr($p['raa'], 0, 200)));
sjekk('r_smtp direkte: lang emnelinje brytes og dekodes riktig', $p['emne'] === 'Ærlig talt – en «lang» emnelinje med æøå som må brytes over flere linjer fordi den er lengre enn sytti tegn', $p['emne']);
$lange = array_filter(explode("\r\n", $p['data']), fn($l) => strlen($l) > 998);
sjekk('r_smtp direkte: ingen linje over 998 tegn, og kroppen høyst 76', $lange === [] && array_filter(explode("\r\n", $p['raa']), fn($l) => strlen($l) > 76) === []);

/* --- ingenting følsomt i loggene --- */
$logg = serverlogg() . (string) @file_get_contents("$TMP/smtp.log");
foreach ([$KARI, $OLA, $PER, 'kari.nordmann', 'ola.hansen', 'per.berg'] as $s) {
    sjekk("feilloggen har ikke «{$s}»", !str_contains($logg, $s));
}
sjekk('feilloggen har ikke SMTP-passordet (heller ikke i base64)', !str_contains($logg, $PASSORD) && !str_contains($logg, base64_encode($PASSORD))
    && !str_contains($logg, base64_encode("\0navigator-test\0$PASSORD")));
sjekk('feilloggen har [e-post] der tjeneren gjentok adressen', str_contains($logg, '<[e-post]>'));
sjekk('ingen epost.logg i SMTP-modus', !is_file("$LAGRING/epost.logg"));
$utenfor = [];
$iKonto = false;
foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($LAGRING, FilesystemIterator::SKIP_DOTS)) as $f) {
    $innhold = (string) file_get_contents((string) $f);
    if (array_filter([$KARI, $OLA, $PER], fn($e) => str_contains($innhold, $e)) === []) {
        continue;
    }
    $mappe = basename(dirname((string) $f));
    $iKonto = $iKonto || $mappe === 'kontoer';
    if (!in_array($mappe, ['kontoer', 'lenker'], true)) {
        $utenfor[] = $mappe . '/' . basename((string) $f);
    }
}
sjekk('fulle e-postadresser står bare i kontofilene (og i lenker til nye adresser), ikke i arbeidsområder, logger, nøkler eller grenser', $iKonto && $utenfor === [], implode(' ', $utenfor));

echo "\n$ok ok, $feil feil\n";
exit($feil === 0 ? 0 : 1);
