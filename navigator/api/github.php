<?php
/**
 * tilganger.no – webhooken fra GitHub (POST /api/github). Lastes av api/index.php og kan ikke kjøres direkte
 * (api/.htaccess, nginx-oppsettet og router.php sperrer alle .php-filer unntatt index.php).
 *
 * Webhooken kjører som webserverbrukeren og gjør bare dette: sjekker signaturen (X-Hub-Signature-256, HMAC-SHA256 av
 * kroppen med hemmeligheten i konfig/utrulling.php), sjekker repoet og grenen, og legger et ønske om utrulling (commit
 * og tid) i kømappa <tilstand>/ko/. Den kjører aldri git og skriver aldri kode. Utrulleren (verktoy/utrull.php, som
 * driftsbrukeren) tar ønsket fra køen innen et minutt.
 *
 * Svar (JSON):
 *   202 {"status":"lagt i kø","sha":…}      push til grenen serveren følger
 *   200 {"status":"ok"}                     ping (sendes når webhooken lages i GitHub)
 *   200 {"status":"ignorert","grunn":…}     push til en annen gren, sletting av grenen, eller en annen hendelse
 *   200 {"status":"allerede mottatt"}       samme X-GitHub-Delivery eller samme kropp som før (også «Redeliver» i GitHub)
 *   400 ugyldig kropp eller leverings-id, 401 feil eller manglende signatur, 403 feil repo, 405 ikke POST,
 *   413 for stor kropp, 415 ikke application/json, 503 ikke satt opp (ingen hemmelighet eller kømappe)
 * Hver levering med gyldig signatur logges i <tilstand>/ko/.webhook.logg (tid, leverings-id, hendelse, resultat), uten
 * kroppen og uten signaturen. Kall uten gyldig signatur (401, og 413 før signaturen er sjekket) logges for seg i
 * .webhook-avvist.logg, så hvem som helst ikke kan fortrenge de ekte leveringene fra loggen.
 *
 * Bare webserveren skriver i kømappa (utrulleren leser og sletter ønskene). Mappa har sticky-bit (3770), så webserveren
 * ikke kan bytte ut filer som tilhører driftsbrukeren.
 */
declare(strict_types=1);

if (!defined('DATANAVIGATOR_API')) {
    http_response_code(403);
    exit;
}

require_once __DIR__ . '/../verktoy/utrulling-felles.php';

function gh_svar(int $status, array $innhold): void
{
    $tekst = json_encode($innhold, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\n";
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header('X-Robots-Tag: noindex');
    header('Content-Length: ' . strlen($tekst));
    echo $tekst;
}

/**
 * En linje i webhook-loggen (.webhook.logg, eller .webhook-avvist.logg for kall uten gyldig signatur). Loggen roteres
 * ved 256 kB (flyttes til <logg>.1). En symlenke eller noe annet enn en vanlig fil på stedet brukes ikke.
 */
function gh_logg(array $k, string $levering, string $hendelse, int $status, string $tekst, bool $signert = true): void
{
    if (!utr_satt_opp($k) || !is_dir(utr_ko_mappe($k))) {
        return;
    }
    $fil = utr_ko_mappe($k) . ($signert ? '/.webhook.logg' : '/.webhook-avvist.logg');
    if (is_link($fil) || (file_exists($fil) && !is_file($fil))) {
        return;
    }
    if (@filesize($fil) > 262144) {
        @rename($fil, $fil . '.1');
    }
    // Kontrolltegn (linjeskift og annet) blir «?», så ingen kan skrive egne linjer i loggen; ugyldig UTF-8 blir tomt.
    $rens = static fn(string $s): string => (string) preg_replace('/[\x00-\x1F\x7F]/u', '?', mb_substr($s, 0, 200));
    @file_put_contents($fil, gmdate('Y-m-d\TH:i:s\Z') . ' levering=' . ($rens($levering) ?: '-') . ' hendelse=' . ($rens($hendelse) ?: '-')
        . " status=$status " . $rens($tekst) . "\n", FILE_APPEND | LOCK_EX);
}

/** Svarer og logger. $signert: kallet har gyldig signatur (ellers logges det i .webhook-avvist.logg). */
function gh_slutt(array $k, string $levering, string $hendelse, int $status, array $innhold, bool $signert = true): void
{
    gh_logg($k, $levering, $hendelse, $status, (string) ($innhold['feil'] ?? $innhold['status'] ?? '') . (isset($innhold['grunn']) ? ' (' . $innhold['grunn'] . ')' : '')
        . (isset($innhold['sha']) ? ' sha=' . $innhold['sha'] : ''), $signert);
    gh_svar($status, $innhold);
}

/**
 * Har vi sett denne leveringen før? Både leverings-id-en og en hash av kroppen lagres i <tilstand>/ko/.leveringer.json
 * (de siste 4000, høyst 30 dager) med en fillås, så to samtidige leveringer med samme id ikke begge slipper gjennom.
 * Hashen av kroppen trengs fordi X-GitHub-Delivery ikke er med i signaturen: en signert kropp som sendes på nytt med en
 * ny leverings-id, er også «allerede mottatt». Gir null hvis lista ikke kan leses eller skrives.
 */
function gh_sett_for(array $k, string $levering, string $kropp): ?bool
{
    $kroppNokkel = 'kropp:' . hash('sha256', $kropp);
    $fil = utr_ko_mappe($k) . '/.leveringer.json';
    $las = @fopen($fil . '.laas', 'c');
    if ($las === false || !flock($las, LOCK_EX)) {
        return null;
    }
    try {
        $liste = json_decode((string) @file_get_contents($fil), true);
        $liste = is_array($liste) ? $liste : [];
        if (isset($liste[$levering]) || isset($liste[$kroppNokkel])) {
            return true;
        }
        $grense = time() - 30 * 86400;
        $liste = array_filter($liste, static fn($t) => is_int($t) && $t >= $grense);
        $liste[$levering] = time();
        $liste[$kroppNokkel] = time();
        if (count($liste) > 4000) {
            asort($liste);
            $liste = array_slice($liste, -4000, null, true);
        }
        return utr_skriv_atomisk($fil, json_encode($liste) . "\n", 0640) ? false : null;
    } finally {
        flock($las, LOCK_UN);
        fclose($las);
    }
}

function github_kjor(string $metode): void
{
    $k = utr_konfig();
    $hendelse = (string) ($_SERVER['HTTP_X_GITHUB_EVENT'] ?? '');
    $levering = (string) ($_SERVER['HTTP_X_GITHUB_DELIVERY'] ?? '');
    if ($metode !== 'POST') {
        header('Allow: POST');
        gh_svar(405, ['feil' => 'Metoden er ikke tillatt. GitHub sender POST.', 'status' => 405]);
        return;
    }
    $hemmelighet = (string) $k['github']['hemmelighet'];
    if (!utr_satt_opp($k) || strlen($hemmelighet) < 32 || !is_dir(utr_ko_mappe($k))) {
        gh_svar(503, ['feil' => 'Automatisk oppdatering er ikke satt opp på denne serveren.', 'status' => 503]);
        return;
    }
    // Kroppen leses aldri lenger enn grensen (+1 byte for å se at den er for stor).
    $maks = max(1024, (int) $k['github']['maksStorrelse']);
    $lengde = $_SERVER['CONTENT_LENGTH'] ?? $_SERVER['HTTP_CONTENT_LENGTH'] ?? null;
    if (is_numeric($lengde) && (int) $lengde > $maks) {
        gh_slutt($k, $levering, $hendelse, 413, ['feil' => 'Kroppen er for stor.', 'status' => 413], false);
        return;
    }
    $inn = @fopen('php://input', 'rb');
    $kropp = $inn === false ? '' : (string) stream_get_contents($inn, $maks + 1);
    if (strlen($kropp) > $maks) {
        gh_slutt($k, $levering, $hendelse, 413, ['feil' => 'Kroppen er for stor.', 'status' => 413], false);
        return;
    }
    $signatur = (string) ($_SERVER['HTTP_X_HUB_SIGNATURE_256'] ?? '');
    if ($signatur === '' || !hash_equals('sha256=' . hash_hmac('sha256', $kropp, $hemmelighet), $signatur)) {
        gh_slutt($k, $levering, $hendelse, 401, ['feil' => 'Ugyldig signatur.', 'status' => 401], false);
        return;
    }
    // Herfra er kroppen fra GitHub (eller fra noen som har hemmeligheten).
    if (!preg_match('/^[A-Za-z0-9-]{1,100}\z/', $levering)) {
        gh_slutt($k, '', $hendelse, 400, ['feil' => 'Leverings-id (X-GitHub-Delivery) mangler eller er ugyldig.', 'status' => 400]);
        return;
    }
    $type = strtolower(trim(explode(';', (string) ($_SERVER['CONTENT_TYPE'] ?? $_SERVER['HTTP_CONTENT_TYPE'] ?? ''))[0]));
    if ($type !== 'application/json') {
        gh_slutt($k, $levering, $hendelse, 415, ['feil' => 'Velg «Content type: application/json» for webhooken i GitHub.', 'status' => 415]);
        return;
    }
    $data = json_decode($kropp, true);
    if (!is_array($data)) {
        gh_slutt($k, $levering, $hendelse, 400, ['feil' => 'Kroppen er ikke gyldig JSON.', 'status' => 400]);
        return;
    }
    $repo = (string) ($data['repository']['full_name'] ?? '');
    $forventet = (string) $k['github']['repo'];
    if ($forventet === '' || strcasecmp($repo, $forventet) !== 0) {
        gh_slutt($k, $levering, $hendelse, 403, ['feil' => 'Webhooken er ikke for repoet serveren følger.', 'status' => 403]);
        return;
    }
    $sett = gh_sett_for($k, $levering, $kropp);
    if ($sett === null) {
        gh_slutt($k, $levering, $hendelse, 503, ['feil' => 'Kan ikke skrive i kømappa.', 'status' => 503]);
        return;
    }
    if ($sett) {
        gh_slutt($k, $levering, $hendelse, 200, ['status' => 'allerede mottatt']);
        return;
    }
    if ($hendelse === 'ping') {
        gh_slutt($k, $levering, $hendelse, 200, ['status' => 'ok']);
        return;
    }
    if ($hendelse !== 'push') {
        gh_slutt($k, $levering, $hendelse, 200, ['status' => 'ignorert', 'grunn' => 'bare push-hendelser brukes']);
        return;
    }
    $gren = (string) $k['gren'];
    if (($data['ref'] ?? null) !== 'refs/heads/' . $gren) {
        gh_slutt($k, $levering, $hendelse, 200, ['status' => 'ignorert', 'grunn' => "ikke grenen $gren"]);
        return;
    }
    $sha = (string) ($data['after'] ?? '');
    if (($data['deleted'] ?? false) === true || preg_match('/^0{40}\z/', $sha)) {
        gh_slutt($k, $levering, $hendelse, 200, ['status' => 'ignorert', 'grunn' => 'grenen ble slettet']);
        return;
    }
    if (!preg_match('/^[0-9a-f]{40}\z/', $sha)) {
        gh_slutt($k, $levering, $hendelse, 400, ['feil' => 'Commit (after) mangler eller er ugyldig.', 'status' => 400]);
        return;
    }
    $onske = ['kilde' => 'github', 'sha' => $sha, 'ref' => $data['ref'], 'levering' => $levering];
    if (!utr_legg_i_ko($k, $onske, 'github-' . gmdate('Ymd\THis') . '-' . substr(hash('sha256', $levering), 0, 12))) {
        gh_slutt($k, $levering, $hendelse, 503, ['feil' => 'Kan ikke skrive i kømappa.', 'status' => 503]);
        return;
    }
    gh_slutt($k, $levering, $hendelse, 202, ['status' => 'lagt i kø', 'sha' => $sha]);
}
