<?php
/**
 * tilganger.no – felles for den automatiske utrullingen fra GitHub: konfigen (konfig/utrulling.php), køen med ønsker
 * om utrulling og statusen. Brukes av webhooken (api/github.php), statussiden (api/utrulling.php), oppdateringssiden
 * (api/oppdater.php med ?kode=1) og utrulleren på kommandolinjen (verktoy/utrull.php). Se INSTALL.md, «Automatisk
 * oppdatering fra GitHub».
 *
 * Arbeidsdelingen: webserveren (www-data) kjører aldri git og skriver aldri kode. Webhooken legger bare et lite ønske
 * (en JSON-fil med commit og tid) i kømappa <tilstand>/ko/. Utrulleren kjøres av en egen driftsbruker (deploy) fra cron
 * eller systemd, leser køen, henter koden og bytter utgave. Statusen skriver utrulleren til <tilstand>/status.json, som
 * webserveren kan lese.
 */
declare(strict_types=1);

const UTR_UTGAVEFIL = '.utgave.json';
// Navnet på en utgave i releases/: <tid>-<sha>, for eksempel 20261225T031500Z-9463d86a1b2c.
const UTR_UTGAVE_RE = '/^\d{8}T\d{6}Z-[0-9a-f]{7,40}\z/';

/**
 * Konfigen for utrullingen, med standardverdier. Fila er konfig/utrulling.php (en symlenke til den delte konfigen når
 * tilganger.no kjører fra releases/), eller fila i miljøvariabelen DATANAVIGATOR_UTRULLING, eller $sti.
 * Hemmeligheten til webhooken kan i stedet stå i miljøvariabelen DATANAVIGATOR_GITHUB_HEMMELIGHET (for webserveren), og
 * tokenet mot GitHub i DATANAVIGATOR_GITHUB_TOKEN eller i fila github.tokenFil (bare for utrulleren). Miljøvariablene
 * går foran fila.
 */
function utr_konfig(?string $sti = null, bool $paNytt = false): array
{
    static $hurtig = [];
    $sti ??= (getenv('DATANAVIGATOR_UTRULLING') ?: __DIR__ . '/../konfig/utrulling.php');
    if (!$paNytt && isset($hurtig[$sti])) {
        return $hurtig[$sti];
    }
    $finnes = is_file($sti) && is_readable($sti);
    $fil = $finnes ? (require $sti) : [];
    $fil = is_array($fil) ? $fil : [];
    $k = array_replace_recursive([
        'rot' => '',                // mappa med releases/, current, delt/ og repo.git, f.eks. /var/www/navigator
        'tilstand' => '',           // kø, status, lås og logg, f.eks. /var/lib/navigator-utrulling (utenfor webroten)
        'kilde' => '',              // git@github.com:<eier>/<repo>.git (deploy key) eller https://github.com/<eier>/<repo>.git
        'gren' => 'main',           // grenen serveren følger
        'sshNokkel' => '',          // privat deploy key (bare lesetilgang); tom = ssh-oppsettet til brukeren eller HTTPS
        'sshKnownHosts' => '',      // known_hosts med github.com (standard: known_hosts ved siden av sshNokkel)
        'repo' => '',               // det bare git-repoet utrulleren henter til (standard <rot>/repo.git)
        'github' => [
            'repo' => '',           // <eier>/<repo> slik GitHub skriver det i repository.full_name
            'hemmelighet' => '',    // hemmeligheten til webhooken (Secret), minst 32 tegn
            'maksStorrelse' => 1048576, // største kropp webhooken tar imot (byte)
            'krevGronneSjekker' => false, // rull bare ut commits der alle sjekkene i GitHub er grønne
            'token' => '',          // finkornet token med bare lesetilgang (privat repo); tomt for et offentlig repo
            'tokenFil' => '',       // fil med tokenet, som bare driftsbrukeren kan lese (bedre enn token, se eksempelfila)
            'api' => 'https://api.github.com',
            'ventPaSjekkerMaks' => 3600, // sekunder: ingen grønne sjekker etter så lang tid gir «avvist»
        ],
        'sjekkHvert' => 600,        // sekunder: reserven ser selv etter ny commit så ofte, også uten webhook
        'behold' => 5,              // antall utgaver som beholdes i releases/
        'adresse' => '',            // https://<vert>/: røyktesten etter byttet går hit
        'statusNokkel' => '',       // nøkkelen røyktesten bruker mot /api/utrulling (minst 32 tegn)
        'etterBytte' => [],         // kommandoer etter byttet, f.eks. 'sudo -n /usr/bin/systemctl reload php8.3-fpm'
        'rokTidsavbrudd' => 60,     // sekunder røyktesten venter på at serveren kjører den nye utgaven
        'ventPaDatahenting' => 900, // sekunder utrulleren høyst venter på en datahenting før etterBytte (se utrull.php)
        'rokSjekker' => [],         // ekstra sjekker: [['sti' => '/api/meta', 'status' => 200, 'inneholder' => '"generert"']]
        'ca' => '',                 // CA-fil for røyktesten (bare for et testsertifikat)
        'koble' => '',              // IP-adresse røyktesten kobler til i stedet for DNS (som curl --resolve)
        'proxy' => '',              // mellomtjener for GitHub-API-et, f.eks. tcp://proxy.eksempel.no:3128
        'maksAlder' => 3600,        // sekunder: er siste vellykkede sjekk mot GitHub eldre, er status «iOrden»: false
        'hengerEtter' => 900,       // sekunder: en kjøring som har gått lenger, meldes som «henger»
        'krevdeFiler' => [],        // erstatter standardlista over filer en utgave må ha (se utrull.php)
        'git' => 'git',
        'php' => '',                // PHP på kommandolinjen (standard: den som kjører utrulleren)
        'logg' => '',               // standard <tilstand>/logg/utrulling.logg
    ], $fil);
    foreach (['DATANAVIGATOR_GITHUB_HEMMELIGHET' => 'hemmelighet', 'DATANAVIGATOR_GITHUB_TOKEN' => 'token'] as $env => $felt) {
        $v = getenv($env);
        if (is_string($v) && $v !== '') {
            $k['github'][$felt] = $v;
        }
    }
    foreach (['etterBytte', 'rokSjekker', 'krevdeFiler'] as $liste) {
        if (isset($fil[$liste])) {
            $k[$liste] = array_values((array) $fil[$liste]); // lister, ikke flettet med standardverdien
        }
    }
    $k['rot'] = rtrim((string) $k['rot'], '/');
    $k['tilstand'] = rtrim((string) $k['tilstand'], '/');
    if ((string) $k['repo'] === '' && $k['rot'] !== '') {
        $k['repo'] = $k['rot'] . '/repo.git';
    }
    $k['_konfigfil'] = $finnes;
    $k['_konfigsti'] = $sti;
    return $hurtig[$sti] = $k;
}

/** Om webhooken og køen kan brukes: konfig med tilstandsmappe. */
function utr_satt_opp(array $k): bool
{
    return $k['_konfigfil'] && $k['tilstand'] !== '' && str_starts_with($k['tilstand'], '/');
}

function utr_ko_mappe(array $k): string
{
    return $k['tilstand'] . '/ko';
}

function utr_tid(?int $t): ?string
{
    return $t === null ? null : gmdate('Y-m-d\TH:i:sP', $t);
}

/**
 * Skriver en fil atomisk (midlertidig fil og rename) med rettigheten $modus. Trygt også i en mappe som andre brukere kan
 * skrive i (delt/data): den midlertidige fila har et navn som ikke kan gjettes, lages med «x» (O_CREAT|O_EXCL, som aldri
 * følger en symlenke), og rettigheten settes med umask når fila lages, ikke med chmod etterpå (chmod følger symlenker).
 */
function utr_skriv_atomisk(string $fil, string $innhold, int $modus): bool
{
    $tmp = dirname($fil) . '/.' . basename($fil) . '.' . getmypid() . '.' . bin2hex(random_bytes(8)) . '.tmp';
    $gml = umask(0777 & ~$modus);
    $h = @fopen($tmp, 'xb');
    umask($gml);
    if ($h === false) {
        return false;
    }
    $ok = @fwrite($h, $innhold) === strlen($innhold);
    $ok = @fflush($h) && $ok;
    fclose($h);
    if (!$ok || !@rename($tmp, $fil)) {
        @unlink($tmp);
        return false;
    }
    return true;
}

/**
 * Legger et ønske om utrulling i køen. Ønsket er en liten JSON-fil som utrulleren leser og sletter. $navn er filnavnet
 * uten .json (et fast navn, som «sjekk», gjør at gjentatte ønsker erstatter hverandre). Filene er lesbare for alle
 * (0644): de har ingen hemmeligheter, og utrulleren kjører som en annen bruker enn webserveren.
 */
function utr_legg_i_ko(array $k, array $onske, string $navn): bool
{
    if (!utr_satt_opp($k) || !preg_match('/^[A-Za-z0-9-]{1,120}\z/', $navn)) {
        return false;
    }
    $mappe = utr_ko_mappe($k);
    if (!is_dir($mappe) || !is_writable($mappe)) {
        return false;
    }
    $onske += ['mottatt' => time()];
    return utr_skriv_atomisk("$mappe/$navn.json", json_encode($onske, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . "\n", 0644);
}

/**
 * Ønskene som venter i køen (filnavn => innhold). Skjulte filer (.leveringer.json, .webhook.logg) er ikke ønsker.
 * Innholdet brukes bare i loggteksten. Køen skrives av webserveren, så den leses varsomt: bare vanlige filer på høyst
 * 4 kB, og høyst $maks av dem. Symlenker, andre filtyper, for store filer og filene over $maks kommer med uten innhold
 * (utrulleren sletter alle filene den får).
 */
function utr_les_ko(array $k, int $maks = 50): array
{
    $ut = [];
    $filer = glob(utr_ko_mappe($k) . '/*.json') ?: [];
    sort($filer);
    foreach ($filer as $i => $fil) {
        $v = null;
        if ($i < $maks && !is_link($fil) && is_file($fil) && (int) @filesize($fil) <= 4096) {
            $v = json_decode((string) @file_get_contents($fil, false, null, 0, 4096), true);
        }
        $ut[$fil] = is_array($v) ? $v : [];
    }
    return $ut;
}

function utr_statusfil(array $k): string
{
    return $k['tilstand'] . '/status.json';
}

function utr_les_status(array $k): array
{
    $s = json_decode((string) @file_get_contents(utr_statusfil($k)), true);
    return is_array($s) ? $s : [];
}

/** Opplysningene om en utgave (sha, navn, tid), fra <utgave>/.utgave.json. Null når fila ikke finnes (git-utsjekk). */
function utr_utgave_info(string $utgaveRot): ?array
{
    $v = json_decode((string) @file_get_contents(rtrim($utgaveRot, '/') . '/' . UTR_UTGAVEFIL), true);
    return is_array($v) && isset($v['sha']) && is_string($v['sha']) ? $v : null;
}

/**
 * Statusen slik statussiden og «utrull.php status» viser den. $kjorende er utgaven koden som svarer, kjører fra (bare
 * statussiden vet det). $lasLedig: null = ukjent, true = ingen utrulling holder låsen nå.
 *
 * «iOrden» er sann når forrige forsøk gikk bra, ingen commit er avvist, serveren kjører det siste på grenen, siste
 * vellykkede sjekk mot GitHub er nyere enn maksAlder, ingen kjøring henger, og (på statussiden) koden som svarer, er
 * den samme som utrulleren sist rullet ut.
 */
function utr_status_utdata(array $k, array $s, ?array $kjorende, ?bool $lasLedig, int $iKo): array
{
    $na = time();
    $start = isset($s['sisteForsok']['start']) ? (int) $s['sisteForsok']['start'] : null;
    $kjorer = ($s['kjorer'] ?? false) === true && $lasLedig !== true;
    $henger = $kjorer && $start !== null && $na - $start > (int) $k['hengerEtter'];
    $stoppet = ($s['kjorer'] ?? false) === true && $lasLedig === true; // prosessen døde uten å skrive sluttstatus
    $sjekk = isset($s['sisteSjekk']) ? (int) $s['sisteSjekk'] : null;
    $gjeldende = is_array($s['gjeldende'] ?? null) ? $s['gjeldende'] : null;
    $resultat = $s['sisteForsok']['resultat'] ?? null;
    // En avvist commit er et avvik så lenge den er den nyeste på grenen (en eldre avvist commit er passert). avvisteSha
    // har alle som er avvist eller rullet tilbake fra siden forrige vellykkede utrulling (også ved flere «tilbake» på rad).
    $avviste = is_array($s['avvisteSha'] ?? null) ? $s['avvisteSha'] : [];
    $avvikAvvist = (!empty($s['avvist']) && (($s['gren'] ?? null) === null || ($s['avvist']['sha'] ?? null) === ($s['gren'] ?? null)))
        || (is_string($s['gren'] ?? null) && isset($avviste[$s['gren']]));
    $iOrden = !$henger && !$stoppet && $gjeldende !== null && !$avvikAvvist
        // En enkelt feil mot GitHub (nettet) er i orden så lenge siste vellykkede sjekk er nyere enn maksAlder.
        && (in_array($resultat, ['utrullet', 'ingen endring', 'venter på sjekker', 'installert', 'tilbake manuelt'], true)
            || ($resultat === 'feilet' && !empty($s['sisteForsok']['hentefeil'])))
        && $sjekk !== null && $na - $sjekk <= (int) $k['maksAlder']
        && (($s['gren'] ?? null) === null || ($s['gren'] ?? null) === ($gjeldende['sha'] ?? null) || $resultat === 'venter på sjekker')
        && ($kjorende === null || ($kjorende['sha'] ?? null) === ($gjeldende['sha'] ?? null));
    $utgave = static fn($u): ?array => is_array($u) ? ['utgave' => $u['utgave'] ?? null, 'sha' => $u['sha'] ?? null,
        'utrullet' => utr_tid(isset($u['utrullet']) ? (int) $u['utrullet'] : null), 'melding' => $u['melding'] ?? null] : null;
    $forsok = is_array($s['sisteForsok'] ?? null) ? $s['sisteForsok'] : null;
    return [
        'iOrden' => $iOrden,
        'kjorende' => $kjorende === null ? null : ['utgave' => $kjorende['utgave'] ?? null, 'sha' => $kjorende['sha'] ?? null],
        'gjeldende' => $utgave($gjeldende),
        'forrige' => $utgave($s['forrige'] ?? null),
        'gren' => $k['gren'],
        'sistePaGren' => $s['gren'] ?? null,
        'sisteSjekk' => utr_tid($sjekk),
        'sisteForsok' => $forsok === null ? null : [
            'start' => utr_tid(isset($forsok['start']) ? (int) $forsok['start'] : null),
            'slutt' => utr_tid(isset($forsok['slutt']) ? (int) $forsok['slutt'] : null),
            'sha' => $forsok['sha'] ?? null,
            'resultat' => $stoppet ? 'stoppet' : $resultat,
            'melding' => $stoppet ? 'Forrige kjøring stoppet uten å bli ferdig; se loggen.' : ($forsok['melding'] ?? null),
        ],
        'avvist' => empty($s['avvist']) ? null : ['sha' => $s['avvist']['sha'] ?? null, 'grunn' => $s['avvist']['grunn'] ?? null,
            'tid' => utr_tid(isset($s['avvist']['tid']) ? (int) $s['avvist']['tid'] : null)],
        'feil' => $s['feil'] ?? null,
        'kjorer' => $kjorer,
        'henger' => $henger,
        'iKo' => $iKo,
    ];
}
