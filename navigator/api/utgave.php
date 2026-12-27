<?php
/**
 * tilganger.no – ny utgave av koden på et webhotell (POST /api/utgave). Lastes av api/index.php og kan ikke kjøres direkte.
 *
 * GitHub Actions (jobben «webhotell» i .github/workflows/test.yml) sender filene når testene på main er grønne: gzippet
 * JSON fra verktoy/pakk-utgave.php, signert med utgivelse.nokkel i konfig/roller.php (X-Signatur: sha256=<HMAC av kroppen>).
 * data/, lagring/ og konfig/roller.php kan aldri skrives herfra. Svarer nettstedet annerledes etterpå enn før, legges de
 * gamle filene tilbake. På egen server brukes verktoy/utrull.php i stedet; uten utgivelse.nokkel er ruten av (503).
 *
 * shortcut: filer som er fjernet fra repoet, blir liggende, og stopper serveren midt i byttet (noen millisekunder), må
 * utgaven sendes på nytt. Bytt til egen server med verktoy/utrull.php når det trengs.
 */
declare(strict_types=1);

if (!defined('DATANAVIGATOR_API')) {
    http_response_code(403);
    exit;
}

require_once __DIR__ . '/oppdater.php'; // oppd_svar()

const UTG_MAKS = 8 * 1024 * 1024;
/** Stier en utgave kan ha (relativt til navigator/). */
const UTG_STI = '#^(?!data/|lagring/|konfig/(?!\.htaccess\z|[\w-]+\.php\.eksempel\z))(?:[\w-]+/)*(?!\.\.?\z)[\w.-]+\z#i';

/** Statuskodene fra nettstedet selv, for å se om den nye koden virker. «om» sendes av side.php. */
function utg_prov(): array
{
    return array_map(static function (string $sti): int {
        $c = curl_init(rtrim((string) rk()['basisUrl'], '/') . '/' . $sti);
        curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10]);
        curl_exec($c);
        return (int) curl_getinfo($c, CURLINFO_RESPONSE_CODE);
    }, ['', 'api/meta', 'api/konto', 'api/innlegg', 'api/utgave', 'om']);
}

/** Bytter filene: [sti => innhold, eller null for å slette]. Alle skrives ved siden av før den første byttes. */
function utg_skriv(string $rot, array $filer): bool
{
    $nye = [];
    $ok = true;
    foreach ($filer as $rel => $innhold) {
        $mappe = dirname("$rot/$rel");
        $tmp = $mappe . '/.ny-' . bin2hex(random_bytes(6));
        if ($innhold !== null) {
            $nye[$rel] = $tmp;
            if ((!is_dir($mappe) && !@mkdir($mappe, 0755, true)) || @file_put_contents($tmp, $innhold) !== strlen($innhold) || !@chmod($tmp, 0644)) {
                $ok = false;
                break;
            }
        }
    }
    foreach ($ok ? $filer : [] as $rel => $innhold) {
        $ok = ($innhold === null ? !is_file("$rot/$rel") || @unlink("$rot/$rel") : @rename($nye[$rel], "$rot/$rel")) && $ok;
        if (function_exists('opcache_invalidate')) {
            @opcache_invalidate("$rot/$rel", true);
        }
    }
    foreach ($nye as $tmp) {
        if (is_file($tmp)) {
            @unlink($tmp);
        }
    }
    return $ok;
}

/** @return array{0:int,1:array} */
function utg_ta_imot(): array
{
    $feil = static fn(int $status, string $tekst): array => [$status, ['feil' => $tekst, 'status' => $status]];
    $nokkel = (string) (rk()['utgivelse']['nokkel'] ?? '');
    if (strlen($nokkel) < 32) {
        return $feil(503, 'Automatisk oppdatering av koden er ikke satt opp på denne serveren.');
    }
    $kropp = (string) file_get_contents('php://input', false, null, 0, UTG_MAKS + 1);
    if (strlen($kropp) > UTG_MAKS) {
        return $feil(413, 'Kroppen er for stor.');
    }
    if (!hash_equals('sha256=' . hash_hmac('sha256', $kropp, $nokkel), (string) ($_SERVER['HTTP_X_SIGNATUR'] ?? ''))) {
        return $feil(401, 'Ugyldig signatur.');
    }
    $u = json_decode((string) @gzdecode($kropp, 5 * UTG_MAKS), true);
    if (!is_int($u['nr'] ?? null) || !is_string($u['sha'] ?? null) || !isset($u['filer']['index.html'], $u['filer']['api/index.php'], $u['filer']['api/utgave.php'])) {
        return $feil(400, 'Ugyldig utgave.');
    }
    $rot = dirname(__DIR__);
    $nye = $gamle = [];
    foreach ($u['filer'] as $rel => $b64) {
        $rel = (string) $rel;
        $innhold = is_string($b64) ? base64_decode($b64, true) : false;
        if (!preg_match(UTG_STI, $rel) || $innhold === false) {
            return $feil(400, "Ugyldig fil i utgaven: $rel");
        }
        if (str_ends_with($rel, '.php')) {
            try {
                token_get_all($innhold, TOKEN_PARSE); // syntaksen, med PHP-versjonen på denne serveren
            } catch (\ParseError $e) {
                return $feil(422, "$rel kan ikke kjøres på denne serveren: " . $e->getMessage());
            }
        }
        $gammelt = is_file("$rot/$rel") ? (string) file_get_contents("$rot/$rel") : null;
        if ($gammelt !== $innhold) {
            [$nye[$rel], $gamle[$rel]] = [$innhold, $gammelt];
        }
    }
    r_klargjor();
    $las = @fopen(rsti('utgave.laas'), 'c');
    if ($las === false || !flock($las, LOCK_EX | LOCK_NB)) {
        return $feil(409, 'En annen utgave legges inn nå.');
    }
    // Signerte utgaver kan ikke spilles av på nytt for å gå tilbake til gammel kode.
    if ($u['nr'] < (int) ((r_les_fil(rsti('utgave.json')) ?? [])['nr'] ?? 0)) {
        return $feil(409, 'Serveren har en nyere utgave.');
    }
    ignore_user_abort(true);
    @set_time_limit(0);
    $for = utg_prov();
    if (!utg_skriv($rot, $nye)) {
        utg_skriv($rot, $gamle);
        return $feil(500, 'Filene kunne ikke skrives. De gamle er beholdt.');
    }
    $etter = utg_prov();
    $darlig = static fn(array $e): bool => $e[0] !== $for[0] || $e[1] !== 200 || max($e) >= 500 && max($for) < 500 || min($e) === 0
        || isset($u['filer']['side.php']) && $e[5] !== 200;
    // Webhotellet kan bruke noen sekunder på å se nye filer.
    for ($i = 0; $for[1] === 200 && $darlig($etter) && $i < 3; $i++) {
        sleep(2);
        $etter = utg_prov();
    }
    // Når nettstedet ikke når seg selv ($for[1] er ikke 200), kan utgaven ikke prøves her; da gjør jobben i GitHub det.
    if ($for[1] === 200 && $darlig($etter)) {
        $tilbake = utg_skriv($rot, $gamle);
        return $feil(500, 'Den nye utgaven svarte feil (' . implode(', ', $etter) . '). ' . ($tilbake ? 'De gamle filene er lagt tilbake.' : 'De gamle filene kunne IKKE legges tilbake.'));
    }
    r_skriv(rsti('utgave.json'), ['nr' => $u['nr'], 'sha' => $u['sha'], 'tid' => time()]);
    return [200, ['status' => 'lagt inn', 'sha' => $u['sha'], 'filer' => count($nye), 'provd' => $for[1] === 200]];
}

function utgave_kjor(string $metode): void
{
    if ($metode !== 'POST') {
        header('Allow: POST');
        oppd_svar(405, ['feil' => 'Metoden er ikke tillatt.', 'status' => 405]);
        return;
    }
    try {
        oppd_svar(...utg_ta_imot());
    } catch (ApiFeil $e) {
        oppd_svar($e->getCode() ?: 503, ['feil' => $e->getMessage()]);
    }
}
