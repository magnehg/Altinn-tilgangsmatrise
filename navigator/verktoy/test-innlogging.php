<?php
/**
 * Tester api/innlogging.php og Min side over HTTP: passord, og Google, Microsoft og Facebook mot en falsk leverandør.
 * Starter sin egen utviklingsserver med midlertidig lagring, og stopper den etterpå.
 *   php navigator/verktoy/test-innlogging.php [port]      (standard 8795; leverandøren bruker porten over)
 *   … [port] vent    lar serveren stå (Ctrl-C stopper), for å se på sidene
 */
declare(strict_types=1);

if (PHP_SAPI === 'cli-server') {
    // Den falske leverandøren. Innloggingen sender rett tilbake; koden er den påståtte brukeren (hvem.json i LEV_MAPPE).
    $mappe = getenv('LEV_MAPPE');
    $sti = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
    if ($sti === '/auth') {
        file_put_contents("$mappe/auth.json", json_encode($_GET));
        header('Location: ' . $_GET['redirect_uri'] . '?' . http_build_query(['state' => $_GET['state'], 'code' => '4/kode+x', 'scope' => 'email https://www.googleapis.com/auth/userinfo.email']));
        return;
    }
    $auth = json_decode(file_get_contents("$mappe/auth.json"), true);
    $c = json_decode(file_get_contents("$mappe/hvem.json"), true);
    header('Content-Type: application/json');
    if ($sti === '/meg') {
        $riktig = ($_GET['appsecret_proof'] ?? '') === hash_hmac('sha256', 'tilgang', 'hemmelig') && ($_SERVER['HTTP_AUTHORIZATION'] ?? '') === 'Bearer tilgang';
        http_response_code($riktig ? 200 : 400);
        echo json_encode($riktig ? $c : ['error' => ['type' => 'proof']]);
        return;
    }
    $pkce = !isset($auth['code_challenge']) || rtrim(strtr(base64_encode(hash('sha256', $_POST['code_verifier'] ?? '', true)), '+/', '-_'), '=') === $auth['code_challenge'];
    if (!$pkce || ($_POST['code'] ?? '') !== '4/kode+x' || ($_POST['client_secret'] ?? '') !== 'hemmelig' || ($_POST['redirect_uri'] ?? '') !== $auth['redirect_uri']) {
        http_response_code(400);
        echo '{"error":"invalid_grant"}';
        return;
    }
    $c += ['aud' => $auth['client_id'], 'exp' => time() + 600, 'nonce' => $auth['nonce'] ?? ''];
    echo json_encode(['access_token' => 'tilgang', 'id_token' => 'x.' . rtrim(strtr(base64_encode(json_encode($c)), '+/', '-_'), '=') . '.x']);
    return;
}

$PORT = (int) ($argv[1] ?? 8795);
$LEV = 'http://127.0.0.1:' . ($PORT + 1);
$NAV = dirname(__DIR__);
$TMP = sys_get_temp_dir() . '/datanavigator-test-innlogging-' . bin2hex(random_bytes(4));
$L = "$TMP/lagring";
mkdir($TMP, 0700, true);
$lev = fn(array $mer = []) => ['klientId' => 'klient', 'hemmelighet' => 'hemmelig', 'adresser' => ['innlogging' => "$LEV/auth", 'token' => "$LEV/token"] + $mer];
$KONFIG = ['lagring' => $L, 'hemmelighet' => bin2hex(random_bytes(32)), 'epost' => ['metode' => 'logg'],
    'skribenter' => ['Drift@eksempel.no' => 'Drift', 'ola@eksempel.no' => 'Ola'],
    'grenser' => ['epostMellomrom' => 0, 'epostPerTime' => 50, 'ipPerTime' => 500],
    'innlogging' => ['google' => $lev(), 'microsoft' => $lev(), 'facebook' => $lev(['meg' => "$LEV/meg"])]];
$konfig = fn(array $k) => file_put_contents("$TMP/konfig.php", '<?php return ' . var_export($k, true) . ';');
$konfig($KONFIG);
$prosesser = [];
foreach ([[$PORT, ['-t', $NAV, "$NAV/router.php"]], [$PORT + 1, [__FILE__]]] as [$p, $arg]) {
    $ut = ['file', "$TMP/server.log", 'a'];
    $prosesser[] = proc_open([PHP_BINARY, '-d', 'opcache.enable=0', '-S', "127.0.0.1:$p", ...$arg], [['file', '/dev/null', 'r'], $ut, $ut], $ror, null,
        ['DATANAVIGATOR_KONFIG' => "$TMP/konfig.php", 'LEV_MAPPE' => $TMP] + getenv());
    for ($i = 0; $i < 50 && @fsockopen('127.0.0.1', $p) === false; $i++) {
        usleep(100000);
    }
}
register_shutdown_function(function () use ($prosesser, $TMP) {
    foreach ($prosesser as $p) {
        proc_terminate($p);
    }
    exec('rm -rf ' . escapeshellarg($TMP));
});

$ok = $feil = 0;
function sjekk(string $navn, bool $vilkar, mixed $r = null): void
{
    global $ok, $feil;
    $vilkar ? $ok++ : $feil++;
    echo $vilkar ? "  ok    $navn\n" : "  FEIL  $navn" . ($r === null ? '' : ' — ' . substr(json_encode($r, JSON_UNESCAPED_UNICODE), 0, 400)) . "\n";
}
/** Svaret som {s: status, h: Location, …JSON}. */
function kall(string $m, string $url, ?array $b = null, string $nokkel = ''): array
{
    global $PORT;
    $c = curl_init(str_starts_with($url, 'http') ? $url : "http://127.0.0.1:$PORT/api/$url");
    curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_CUSTOMREQUEST => $m, CURLOPT_HTTPHEADER => ['Content-Type: application/json', "X-Nokkel: $nokkel"]]
        + ($b === null ? [] : [CURLOPT_POSTFIELDS => json_encode($b)]));
    $t = curl_exec($c);
    return ['s' => curl_getinfo($c, CURLINFO_RESPONSE_CODE), 'h' => curl_getinfo($c, CURLINFO_REDIRECT_URL)] + (json_decode((string) $t, true) ?? ['raa' => $t]);
}
function siste_token(string $epost): string
{
    global $L;
    $t = '';
    foreach (preg_split('/^---- /m', (string) @file_get_contents("$L/epost.logg")) as $d) {
        if (str_contains($d, "Til: $epost\n") && preg_match('~#/roller/inn/([A-Za-z0-9_-]{43})~', $d, $m)) {
            $t = $m[1];
        }
    }
    return $t;
}
function med_lenke(string $epost, array $mer = []): array
{
    kall('POST', 'konto/lenke', ['epost' => $epost, 'til' => 'min-side']);
    return kall('POST', 'konto/inn', ['token' => siste_token($epost)] + $mer + ['passord' => 'en lang nok frase']);
}
function ny_bind(): string
{
    return rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
}
/** Hele runden hos leverandøren. $c: det leverandøren sier om brukeren. */
function ekstern(string $lev, array $c, string $nokkel = '', ?string $bindInn = null, ?string &$bind = null, bool $prov = false): array
{
    global $TMP;
    file_put_contents("$TMP/hvem.json", json_encode($c));
    $bind = ny_bind();
    $r = kall('POST', 'konto/ekstern', ['leverandor' => $lev, 'bind' => $bind, 'koble' => $nokkel !== '', 'prov' => $prov], $nokkel);
    if ($r['s'] !== 200) {
        return $r;
    }
    $til = kall('GET', kall('GET', $r['url'])['h'])['h'];
    [, $state, $kode] = explode('/', explode('#/roller/', $til)[1]);
    return kall('POST', 'konto/ekstern/inn', ['state' => $state, 'kode' => rawurldecode($kode), 'bind' => $bindInn ?? $bind], $nokkel) + ['state' => $state];
}
function kontoer(): int
{
    global $L;
    return count(glob("$L/kontoer/*.json") ?: []);
}
/** Gjør alle innlogginger eldre enn grensen for nye innloggingsmåter. */
function foreld(): void
{
    global $L;
    foreach (glob("$L/nokler/*.json") as $f) {
        file_put_contents($f, json_encode(['opprettet' => time() - 1000] + json_decode(file_get_contents($f), true)));
    }
}
$google = fn(string $sub, string $epost, array $mer = []) => $mer + ['iss' => 'https://accounts.google.com', 'sub' => $sub, 'email' => $epost, 'email_verified' => true];
$ms = fn(string $sub, string $epost, string $tid, array $mer = []) => $mer + ['iss' => "https://login.microsoftonline.com/$tid/v2.0", 'tid' => $tid, 'sub' => $sub, 'email' => $epost];
$PRIVAT = '9188040d-6c67-4c5b-b112-36a304b66dad';
$ENTRA = '11111111-2222-3333-4444-555555555555';

if (($argv[2] ?? '') === 'vent') {
    file_put_contents("$TMP/hvem.json", json_encode($google('g1', 'kari@gmail.com')));
    echo "http://127.0.0.1:$PORT/#/roller/min-side ($TMP)\n";
    pcntl_async_signals(true);
    pcntl_signal(SIGTERM, fn() => exit(0));
    pcntl_signal(SIGINT, fn() => exit(0));
    while (true) {
        sleep(3600);
    }
}

echo "Min side uten arbeidsområde\n";
kall('POST', 'konto/lenke', ['epost' => 'ola@eksempel.no', 'til' => 'min-side']);
$r = kall('POST', 'konto/inn', ['token' => siste_token('ola@eksempel.no')]);
sjekk('lenken alene logger ikke inn', $r['s'] === 200 && $r['velgPassord'] === 'ola@eksempel.no' && !isset($r['nokkel']) && glob("$L/kontoer/*.json") === [], $r);
$r = kall('POST', 'konto/inn', ['token' => siste_token('ola@eksempel.no'), 'passord' => 'kort']);
sjekk('for kort passord bruker ikke opp lenken', $r['s'] === 400 && $r['kode'] === 'passord', $r);
$r = kall('POST', 'konto/inn', ['token' => siste_token('ola@eksempel.no'), 'passord' => 'en lang nok frase']);
$n = $r['nokkel'] ?? '';
sjekk('lenken og et passord logger inn uten å lage arbeidsområde', $r['s'] === 200 && $r['minSide'] === true && $r['arbeidsomrade'] === null && kall('GET', 'konto', null, $n)['arbeidsomrader'] === [], $r);
$r = kall('GET', 'konto/nytt', null, $n);
sjekk('uten noe å følge er det ingen endringer', $r['s'] === 200 && $r['folger'] === 0 && $r['linjer'] === [], $r);
$logg = json_decode(file_get_contents("$NAV/data/endringer.json"), true)['logg'];
$treff = current(array_filter($logg, fn($x) => $x['type'] === 'tjeneste' && $x['id'] !== null && $x['kat'] !== 'borte'));
$r = kall('PUT', 'konto/folger', ['type' => 'tjeneste', 'id' => $treff['id'], 'favoritt' => true], $n);
$r = kall('GET', 'konto/nytt', null, $n);
sjekk('endringene i en favoritt vises', $r['folger'] === 1 && in_array($treff['id'], array_column($r['linjer'], 'id'), true), $r);
sjekk('uten innlogging: 401', kall('GET', 'konto/nytt')['s'] === 401);
$r = kall('POST', 'konto/lenke', ['epost' => 'arbeid@eksempel.no']);
sjekk('uten til=min-side lages arbeidsområdet som før', is_string(kall('POST', 'konto/inn', ['token' => siste_token('arbeid@eksempel.no'), 'passord' => 'en lang nok frase'])['arbeidsomrade']));

$eier = kall('POST', 'konto/lenke', ['epost' => 'eier@eksempel.no']);
$eier = kall('POST', 'konto/inn', ['token' => siste_token('eier@eksempel.no'), 'passord' => 'en lang nok frase']);
$tom = med_lenke('tom@eksempel.no')['nokkel'];
$sti = 'arbeidsomrade/' . $eier['arbeidsomrade'] . '/redaktorer';
$r = kall('POST', $sti, ['epost' => 'tom@eksempel.no'], $eier['nokkel']);
$mid = current(array_filter(kall('GET', 'arbeidsomrade/' . $eier['arbeidsomrade'], null, $eier['nokkel'])['medlemmer'] ?? [], fn($m) => $m['rolle'] !== 'eier'))['id'] ?? '';
$r = kall('DELETE', "$sti/$mid", [], $eier['nokkel']);
sjekk('en invitasjon som trekkes tilbake, logger ikke ut personen', $mid !== '' && $r['s'] === 200 && kall('GET', 'konto', null, $tom)['s'] === 200, [$mid, $r]);

$r = kall('POST', 'arbeidsomrade/' . $eier['arbeidsomrade'] . '/roller', ['navn' => 'Personalleder hemmelig'], $eier['nokkel']);
$egen = kall('POST', 'konto/lenke', ['epost' => 'drift@eksempel.no']);
$egen = kall('POST', 'konto/inn', ['token' => siste_token('drift@eksempel.no'), 'passord' => 'en lang nok frase'])['nokkel'];
$b = kall('GET', 'konto', null, $egen);
sjekk('driftsansvarlig ser antallet andre har lagret og eierens adresse, men ikke sitt eget eller navn på profiler', $r['s'] === 201 && $b['bruk']['arbeidsomrader'] === 2 && $b['bruk']['medProfiler'] === 1
    && $b['bruk']['profiler'] === 1 && array_column($b['bruk']['eiere'], 'epost') === ['eier@eksempel.no'] && !str_contains(json_encode($b['bruk']), 'hemmelig'), [$r['s'], $b]);
$r = kall('GET', 'konto/kall', null, $egen);
sjekk('loggen over kall: driftsansvarlig får den, også tom', $r['s'] === 200 && $r['kjoringer'] === [], $r);
sjekk('… og ingen andre', kall('GET', 'konto/kall', null, $eier['nokkel'])['s'] === 403 && kall('GET', 'konto/kall', null, $n)['s'] === 403 && kall('GET', 'konto/kall')['s'] === 401);
sjekk('andre ser det ikke, heller ikke de andre skribentene', !isset(kall('GET', 'konto', null, $eier['nokkel'])['bruk']) && !isset(kall('GET', 'konto', null, $n)['bruk']));

$r = kall('PUT', 'konto/kallenavn', ['kallenavn' => '  Skogtrollet '], $eier['nokkel']);
sjekk('kallenavn: vises for personen selv og driftsansvarlig', $r['kallenavn'] === 'Skogtrollet' && kall('GET', 'konto', null, $eier['nokkel'])['kallenavn'] === 'Skogtrollet'
    && kall('GET', 'konto', null, $egen)['bruk']['eiere'][0]['kallenavn'] === 'Skogtrollet', $r);
sjekk('kallenavn: for langt avvises, og tomt fjerner det', kall('PUT', 'konto/kallenavn', ['kallenavn' => str_repeat('x', 41)], $eier['nokkel'])['s'] === 400
    && kall('PUT', 'konto/kallenavn', ['kallenavn' => ''], $eier['nokkel'])['kallenavn'] === '' && kall('GET', 'konto', null, $eier['nokkel'])['kallenavn'] === '');

echo "Passord\n";
$P = 'fire blå hester løper';
$sett = fn(string $p, string $nk, array $mer = []) => kall('PUT', 'konto/passord', ['passord' => $p] + $mer, $nk);
$inn = fn(string $p, string $e = 'ola@eksempel.no') => kall('POST', 'konto/passord/inn', ['epost' => $e, 'passord' => $p]);
sjekk('for kort', $sett('kort', $n)['s'] === 400);
sjekk('for lett: samme tegn, adressen, kjent ord', $sett('aaaaaaaaaaaaaa', $n)['s'] === 400 && $sett('hei-eier-heisann', $eier['nokkel'])['s'] === 400 && $sett('Password123!', $n)['s'] === 400);
$r = $sett($P, $n, ['gammelt' => 'en lang nok frase']);
sjekk('passordet lagres', $r['s'] === 200 && $r['passord'] === true, $r);
sjekk('passordet står ikke i lagringen', !str_contains((string) shell_exec('cat ' . escapeshellarg($L) . '/kontoer/*'), 'hester'));
sjekk('beskjed på e-post', str_contains(file_get_contents("$L/epost.logg"), 'Passordet ditt er endret.'));
$r = $inn($P);
$np = $r['nokkel'] ?? '';
sjekk('innlogging med passord', $r['s'] === 200 && $np !== '', $r);
$a = $inn('feil passord her');
$b = $inn('feil passord her', 'finnes-ikke@eksempel.no');
sjekk('feil passord og ukjent adresse gir samme svar', $a['s'] === 401 && $a === $b, [$a, $b]);
sjekk('en innlogging med passord kan ikke bytte passord uten det gamle', $sett('et helt nytt passord', $np)['kode'] === 'fersk');
sjekk('feil gammelt passord', ($sett('et helt nytt passord', $np, ['gammelt' => 'tull og tøys'])['kode'] ?? '') === 'gammelt');
$r = $sett('et helt nytt passord', $np, ['gammelt' => $P]);
sjekk('riktig gammelt passord', $r['s'] === 200, $r);
sjekk('andre nettlesere er logget ut', kall('GET', 'konto', null, $n)['s'] === 401 && kall('GET', 'konto', null, $np)['s'] === 200);
sjekk('det gamle passordet virker ikke', $inn($P)['s'] === 401);
sjekk('… og kan ikke omgå det ved å fjerne passordet eller koble til', (kall('DELETE', 'konto/passord', [], $np)['kode'] ?? '') === 'fersk'
    && (ekstern('google', $google('ond', 'ond@gmail.com'), $np)['kode'] ?? '') === 'fersk');
$n = med_lenke('ola@eksempel.no', ['passord' => $P])['nokkel'];
sjekk('glemt passord: nytt med lenken, og andre nettlesere logges ut', $inn($P)['s'] === 200 && kall('GET', 'konto', null, $np)['s'] === 401 && $inn('et helt nytt passord')['s'] === 401);
foreld();
sjekk('gammel innlogging kan ikke sette passord', $sett('enda et nytt passord', $n)['kode'] === 'fersk');
for ($i = 0; $i < 10; $i++) {
    $r = $inn('gjetter i vei');
}
sjekk('gjetting stoppes, også med riktig passord', $inn($P)['s'] === 429);
sjekk('gammel innlogging kan ikke fjerne passordet', (kall('DELETE', 'konto/passord', [], $n)['kode'] ?? '') === 'fersk');
$n = med_lenke('ola@eksempel.no')['nokkel'];
sjekk('passordet kan fjernes', kall('DELETE', 'konto/passord', [], $n)['passord'] === false);

$red = 'red@eksempel.no';
kall('POST', $sti, ['epost' => $red], $eier['nokkel']);
kall('POST', 'konto/inn', ['token' => siste_token($red), 'passord' => $P]);
$rn = $inn($P, $red)['nokkel'] ?? '';
$mid = current(array_filter(kall('GET', 'arbeidsomrade/' . $eier['arbeidsomrade'], null, $eier['nokkel'])['medlemmer'] ?? [], fn($m) => $m['rolle'] !== 'eier'))['id'] ?? '';
$r = kall('DELETE', "$sti/$mid", [], $eier['nokkel']);
sjekk('en fjernet redaktør beholder kontoen og passordet', $r['s'] === 200 && kall('GET', 'konto', null, $rn)['s'] === 200 && $inn($P, $red)['s'] === 200, [$mid, $r]);
med_lenke($red, ['passord' => $P]);
sjekk('samme passord valgt på nytt logger også ut andre nettlesere', kall('GET', 'konto', null, $rn)['s'] === 401);

echo "Google\n";
$r = ekstern('google', $google('g1', 'kari@gmail.com'));
$nk = $r['nokkel'] ?? '';
sjekk('ny bruker med gmail', $r['s'] === 200 && ($r['epost'] ?? '') === 'kari@gmail.com', $r);
$r = ekstern('google', $google('g1', 'ny-adresse@gmail.com'));
sjekk('samme Google-konto gir samme konto, også med ny adresse', ($r['epost'] ?? '') === 'kari@gmail.com', $r);
$r = kall('POST', 'konto/ekstern/inn', ['state' => $r['state'], 'kode' => '4/kode+x', 'bind' => ny_bind()]);
sjekk('state kan bare brukes én gang', $r['s'] === 410, $r);
$r = ekstern('google', $google('g1', 'kari@gmail.com'), '', ny_bind());
sjekk('en annen nettleser kan ikke fullføre', $r['s'] === 410 && !isset($r['nokkel']), $r);
foreach (['feil utsteder' => ['iss' => 'https://ond.no'], 'feil klient' => ['aud' => 'annen'], 'utløpt' => ['exp' => time() - 3600], 'feil nonce' => ['nonce' => 'x']] as $hva => $mer) {
    $r = ekstern('google', $google('g1', 'kari@gmail.com', $mer));
    sjekk("ID-token avvises: $hva", $r['s'] === 502 && !isset($r['nokkel']), $r);
}
$for = kontoer();
$r = ekstern('google', $google('g2', 'ola@eksempel.no'), '', null, $bind);
sjekk('annen adresse enn gmail må bekreftes', $r['s'] === 202 && $r['bekreft'] === 'ola@eksempel.no' && !isset($r['nokkel']) && kontoer() === $for, $r);
$r = kall('POST', 'konto/inn', ['token' => siste_token('ola@eksempel.no')]);
sjekk('åpnes lenken i en annen nettleser, må det velges passord', isset($r['velgPassord']) && !isset($r['nokkel']), $r);
$r = kall('POST', 'konto/inn', ['token' => siste_token('ola@eksempel.no'), 'passord' => $P]);
sjekk('… og Google-kontoen kobles ikke til', $r['s'] === 200 && kall('GET', 'konto', null, $r['nokkel'])['innlogging']['koblinger'] === [], $r);
ekstern('google', $google('g2', 'ola@eksempel.no'), '', null, $bind);
$r = kall('POST', 'konto/inn', ['token' => siste_token('ola@eksempel.no'), 'bind' => $bind]);
$no = $r['nokkel'] ?? '';
sjekk('i samme nettleser kobles den til', $r['s'] === 200 && kall('GET', 'konto', null, $no)['innlogging']['koblinger'] === ['google'], $r);
sjekk('og neste gang er det nok med Google', (ekstern('google', $google('g2', 'ola@eksempel.no'))['epost'] ?? '') === 'ola@eksempel.no');
sjekk('Google Workspace (hd) trenger ikke bekreftelse', isset(ekstern('google', $google('g3', 'per@firma.no', ['hd' => 'firma.no']))['nokkel']));

echo "Microsoft\n";
sjekk('privat konto', isset(ekstern('microsoft', $ms('m1', 'siv@outlook.com', $PRIVAT))['nokkel']));
$r = ekstern('microsoft', $ms('m4', 'siv@kommune.no', $PRIVAT));
sjekk('privat konto med jobbadresse må bekreftes', $r['s'] === 202 && !isset($r['nokkel']), $r);
$r = ekstern('microsoft', $ms('m2', 'kari@gmail.com', $ENTRA));
sjekk('Entra kan ikke påstå en annens adresse', $r['s'] === 202 && !isset($r['nokkel']), $r);
sjekk('Entra med bekreftet domene', isset(ekstern('microsoft', $ms('m3', 'jo@firma.no', $ENTRA, ['xms_edov' => true]))['nokkel']));
sjekk('utsteder og tenant må stemme', ekstern('microsoft', $ms('m1', 'siv@outlook.com', $PRIVAT, ['iss' => "https://login.microsoftonline.com/$ENTRA/v2.0"]))['s'] === 502);

echo "Facebook\n";
$r = ekstern('facebook', ['id' => 'f1', 'email' => 'kari@gmail.com']);
sjekk('adressen må alltid bekreftes', $r['s'] === 202 && !isset($r['nokkel']), $r);
$r = ekstern('facebook', ['id' => 'f2'], '', null, $bind);
sjekk('uten adresse spørres det etter den', isset($r['trengerEpost']) && !isset($r['nokkel']), $r);
$t = $r['trengerEpost'] ?? '';
sjekk('bare i den samme nettleseren', kall('POST', 'konto/ekstern/epost', ['state' => $t, 'bind' => ny_bind(), 'epost' => 'tor@eksempel.no'])['s'] === 410);
$r = kall('POST', 'konto/ekstern/epost', ['state' => $t, 'bind' => $bind, 'epost' => 'tor@eksempel.no']);
sjekk('lenken sendes', $r['s'] === 202 && $r['bekreft'] === 'tor@eksempel.no', $r);
$r = kall('POST', 'konto/inn', ['token' => siste_token('tor@eksempel.no'), 'bind' => $bind]);
sjekk('lenken kan sendes på nytt', kall('POST', 'konto/ekstern/epost', ['state' => $t, 'bind' => $bind, 'epost' => 'tor@eksempel.no'])['s'] === 202);
sjekk('og kontoen kobles', isset($r['nokkel']) && isset(ekstern('facebook', ['id' => 'f2'])['nokkel']), $r);

echo "Koble til og fra på Min side\n";
$r = ekstern('microsoft', $ms('m9', 'noe-annet@firma.no', $ENTRA), $nk);
sjekk('innlogget: kobles til, også med en annen adresse', ($r['koblet'] ?? '') === 'microsoft' && $r['koblinger'] === ['google', 'microsoft'], $r);
sjekk('og gir riktig konto', (ekstern('microsoft', $ms('m9', 'noe-annet@firma.no', $ENTRA))['epost'] ?? '') === 'kari@gmail.com');
$r = ekstern('google', $google('g2', 'ola@eksempel.no'), $nk);
sjekk('en konto som er koblet til en annen, avvises', $r['s'] === 409, $r);
$annen = ekstern('microsoft', $ms('m9', 'noe-annet@firma.no', $ENTRA))['nokkel'];
$r = kall('DELETE', 'konto/ekstern/microsoft', [], $nk);
sjekk('kobles fra, og den som var inne med den, logges ut', $r['koblinger'] === ['google'] && kall('GET', 'konto', null, $annen)['s'] === 401, $r);
sjekk('da logger den ikke lenger inn', !isset(ekstern('microsoft', $ms('m9', 'noe-annet@firma.no', $ENTRA))['nokkel']));
foreld();
sjekk('gammel innlogging kan ikke koble til', (ekstern('microsoft', $ms('m9', 'x@firma.no', $ENTRA), $nk)['kode'] ?? '') === 'fersk');

echo "Sletting og avslått\n";
$antall = count(glob("$L/koblinger/*"));
$r = kall('DELETE', 'konto', [], $nk);
sjekk('«Slett konto» sletter også koblingen', $r['s'] === 200 && count(glob("$L/koblinger/*")) === $antall - 1 && kall('GET', 'konto', null, $nk)['s'] === 401, $r);
unset($KONFIG['innlogging']);
$konfig($KONFIG);
$r = kall('GET', 'konto/innlogging');
sjekk('uten konfig er leverandørene av', $r['leverandorer'] === [], $r);
sjekk('og rutene finnes ikke', kall('GET', 'konto/retur/google?state=x&code=y')['s'] === 404
    && kall('POST', 'konto/ekstern', ['leverandor' => 'google', 'bind' => ny_bind()])['s'] === 404);

echo "Oppsettet på Min side\n";
$KONFIG['utvikling'] = true; // varselet kjøres fra kommandolinjen
$KONFIG['innlogging'] = ['google' => ['adresser' => $lev()['adresser']], 'facebook' => ['klientId' => 'fil', 'hemmelighet' => 'filhemmelig']];
$konfig($KONFIG);
$drift = med_lenke('drift@eksempel.no')['nokkel'];
$G = 'konto/leverandorer/google';
$av = fn(array $r, int $i = 0) => $r['leverandorer'][$i] ?? [];
$hent = fn() => kall('GET', 'konto/leverandorer', null, $drift);
sjekk('bare den som driver nettstedet, får se og endre', kall('GET', 'konto/leverandorer')['s'] === 401 && kall('GET', 'konto/leverandorer', null, $eier['nokkel'])['s'] === 403
    && kall('PUT', $G, ['klientId' => 'x', 'hemmelighet' => 'y'], $eier['nokkel'])['s'] === 403 && kall('DELETE', $G, [], $eier['nokkel'])['s'] === 403
    && kall('POST', 'konto/ekstern', ['leverandor' => 'google', 'bind' => ny_bind(), 'prov' => true], $eier['nokkel'])['s'] === 403);
sjekk('felt som mangler eller er ugyldige', kall('PUT', $G, ['klientId' => 'klient'], $drift)['kode'] === 'hemmelighet' && kall('PUT', $G, ['hemmelighet' => 'x'], $drift)['kode'] === 'klientId'
    && kall('PUT', $G, ['klientId' => 'a b', 'hemmelighet' => 'x'], $drift)['kode'] === 'klientId' && kall('PUT', $G, ['klientId' => 'a', 'hemmelighet' => 'x', 'utloper' => '2027-02-31'], $drift)['kode'] === 'utloper'
    && kall('PUT', $G, ['paa' => true], $drift)['s'] === 400 && kall('PUT', 'konto/leverandorer/annet', [], $drift)['s'] === 404);
$r = kall('PUT', $G, ['klientId' => 'klient', 'hemmelighet' => 'feil-hemmelighet'], $drift);
sjekk('lagres uten å slås på, og hemmeligheten er ikke i svaret', $r['s'] === 200 && $av($r)['satt'] !== null && $av($r)['paa'] === false && $av($r)['retur'] === "http://127.0.0.1:$PORT/api/konto/retur/google"
    && !str_contains(json_encode($r), 'feil-hemmelighet') && !in_array('google', kall('GET', 'konto/innlogging')['leverandorer'], true), $r);
sjekk('… og står ikke i klartekst i lagringen eller e-posten', !str_contains((string) shell_exec('grep -r feil-hemmelighet ' . escapeshellarg($L)), 'feil-hemmelighet') && str_contains(file_get_contents("$L/epost.logg"), 'for Google er endret'));
sjekk('avslått kan ikke brukes av andre', ekstern('google', $google('p1', 'pia@gmail.com'))['s'] === 404);
$provRunde = fn() => ekstern('google', $google('p1', 'pia@gmail.com'), $drift, null, $bind, true);
$r = $provRunde();
sjekk('prøven sier fra om feil hemmelighet', $r['s'] === 502 && str_contains($r['feil'] ?? '', 'invalid_grant') && $av($hent())['provd'] === null, $r);
kall('PUT', $G, ['klientId' => 'klient', 'hemmelighet' => 'hemmelig'], $drift);
$for = [kontoer(), count(glob("$L/koblinger/*"))];
$r = $provRunde();
sjekk('prøven virker før den er slått på, og ingen logges inn eller kobles', ($r['provd'] ?? '') === 'google' && !isset($r['nokkel']) && $av($hent())['provd'] !== null && $for === [kontoer(), count(glob("$L/koblinger/*"))], $r);
foreld();
sjekk('gammel innlogging kan ikke endre eller fjerne nøklene', kall('PUT', $G, ['klientId' => 'annen', 'hemmelighet' => 'x'], $drift)['kode'] === 'fersk' && kall('DELETE', $G, [], $drift)['kode'] === 'fersk' && $hent()['fersk'] === false);
$r = kall('PUT', $G, ['paa' => true], $drift);
sjekk('… men kan slå på, og da virker den for alle', $av($r)['paa'] === true && isset(ekstern('google', $google('p1', 'pia@gmail.com'))['nokkel']), $r);
$drift = med_lenke('drift@eksempel.no')['nokkel'];
$r = kall('PUT', $G, ['klientId' => 'klient', 'hemmelighet' => '', 'utloper' => date('Y-m-d', time() + 20 * 86400)], $drift);
sjekk('tom hemmelighet beholder den som er lagret', $av($r)['paa'] === true && $av($r)['provd'] !== null && isset(ekstern('google', $google('p1', 'pia@gmail.com'))['nokkel']), $r);
$varsle = function (string $dag) use ($NAV, $TMP): string {
    file_put_contents("$TMP/varsle.php", "<?php define('DATANAVIGATOR_API', true); final class V extends RuntimeException {} "
        . "class ApiFeil extends RuntimeException { public function __construct(string \$m, public int \$status = 500) { parent::__construct(\$m); } } "
        . "require '$NAV/api/roller.php'; r_klargjor(); r_palogging_varsle(strtotime('$dag'));");
    return (string) shell_exec('DATANAVIGATOR_KONFIG=' . escapeshellarg("$TMP/konfig.php") . ' ' . escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg("$TMP/varsle.php") . ' 2>&1');
};
$antallBrev = fn() => substr_count(file_get_contents("$L/epost.logg"), 'Hemmeligheten for Google utløper');
$ut = [];
foreach (['now' => 1, '+1 day' => 1, '+14 days' => 2, '+15 days' => 2] as $dag => $ventet) {
    $ut[] = [$varsle($dag), $antallBrev(), $ventet];
}
sjekk('varsel 30 og 7 dager før hemmeligheten utløper, én gang hver', array_column($ut, 1) === array_column($ut, 2), $ut);
$r = $av(kall('GET', 'konto/leverandorer', null, $drift), 2);
sjekk('det som står i konfig, vises som det', $r['konfig'] === true && $r['paa'] === true && $r['satt'] === null, $r);
$r = kall('PUT', 'konto/leverandorer/facebook', ['klientId' => 'ny', 'hemmelighet' => 'ny-hemmelighet'], $drift);
sjekk('nye nøkler over konfig beholder innloggingen på', $av($r, 2)['paa'] === true && $av($r, 2)['satt'] !== null, $r);
$r = kall('DELETE', 'konto/leverandorer/facebook', [], $drift);
sjekk('… og når de fjernes, gjelder konfig igjen, med beskjed', $av($r, 2)['paa'] === true && $av($r, 2)['satt'] === null && str_contains(file_get_contents("$L/epost.logg"), 'Nøklene i konfigfilen'), $r);
$fil = json_decode(file_get_contents("$L/innlogging.json"), true);
file_put_contents("$L/innlogging.json", json_encode(['google' => ['hemmelighet' => base64_encode(random_bytes(40)), 'paa' => false] + $fil['google']]));
$r = kall('PUT', $G, ['paa' => true], $drift);
$h = kall('GET', 'konto/leverandorer', null, $drift);
sjekk('en hemmelighet som ikke kan leses, vises som ikke satt opp og kan ikke slås på', $r['s'] === 400 && $h['s'] === 200 && $av($h)['satt'] === null, [$r, $h]);
file_put_contents("$L/innlogging.json", json_encode($fil));
$r = kall('DELETE', $G, [], $drift);
sjekk('fjernes', $r['s'] === 200 && $av($r)['satt'] === null && $av($r)['paa'] === false && ekstern('google', $google('p1', 'pia@gmail.com'))['s'] === 404, $r);
sjekk('passord virker fortsatt', $inn($P)['s'] === 200 || $inn($P)['s'] === 429);

echo "\n$ok ok, $feil feil\n";
exit($feil ? 1 : 0);
