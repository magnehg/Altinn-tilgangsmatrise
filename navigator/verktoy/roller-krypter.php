<?php
/**
 * Navigatøren – krypteringen av lagringen for Egne roller (api/roller.php): status, migrering og nøkkelrotasjon.
 *
 *   php navigator/verktoy/roller-krypter.php status       hvor mange filer per mappe som er kryptert med den gjeldende
 *                                                         hovednøkkelen, med en tidligere, ukryptert, med en hovednøkkel som
 *                                                         ikke er satt opp, eller avvist, og hvilken nøkkel lagringen sist ble
 *                                                         skrevet med. Kode 0 når de to siste tallene er 0 overalt.
 *   php navigator/verktoy/roller-krypter.php migrer       krypterer filer fra før krypteringen, og pakker om filer som er
 *                                                         kryptert med en tidligere hovednøkkel (datanøklene beholdes)
 *   php navigator/verktoy/roller-krypter.php roter        som migrer, og i tillegg får hvert arbeidsområde en ny datanøkkel
 *                                                         (innholdet og endringsloggen krypteres på nytt), og alle kontoer
 *                                                         og lenker krypteres på nytt med den gjeldende hovednøkkelen
 *   php navigator/verktoy/roller-krypter.php ny-nokkel    skriver ut en ny tilfeldig hovednøkkel (32 byte, base64)
 *   php navigator/verktoy/roller-krypter.php vis <fil>    skriver ut fila dekryptert, som JSON (feilsøking: viser innholdet
 *                                                         i klartekst, også e-postadresser)
 *   php navigator/verktoy/roller-krypter.php skriv <fil>  krypterer JSON fra standard inn og lagrer den i fila
 *
 * Skriptet leser samme konfig som API-et (konfig/roller.php eller DATANAVIGATOR_KONFIG, og DATANAVIGATOR_HOVEDNOKKEL).
 * Kjør det som samme bruker som PHP på webserveren (for eksempel sudo -u www-data), så filene får riktig eier.
 * Det tar lagringslåsen, så det kan kjøres mens tjenesten er i drift. Hver fil skrives atomisk, og leses tilbake og
 * sammenlignes før neste fil; en fil som ikke kan leses, røres ikke. Avslutter med 0 når alt gikk bra, ellers 1.
 *
 * Nøkkelrotasjon: sett den nye nøkkelen som 'hovednokkel' og den gamle først i 'tidligereHovednokler', kjør roter,
 * sjekk at status viser 0 med en tidligere hovednøkkel, og fjern så den gamle nøkkelen fra konfig. Se README.
 */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

define('DATANAVIGATOR_API', true);
define('R_VERKTOY_MIGRER', true); // skriptet må kunne lese filer fra før krypteringen, også når godtaUkryptert er av
class ApiFeil extends Exception
{
}
require __DIR__ . '/../api/roller.php';

$kommando = $argv[1] ?? '';
if ($kommando === 'ny-nokkel') {
    echo base64_encode(random_bytes(32)), "\n";
    exit(0);
}
if (!in_array($kommando, ['status', 'migrer', 'roter', 'vis', 'skriv'], true) || (in_array($kommando, ['vis', 'skriv'], true) && !isset($argv[2]))) {
    fwrite(STDERR, "Bruk: php roller-krypter.php status | migrer | roter | ny-nokkel | vis <fil> | skriv <fil>\n");
    exit(2);
}

const K_MAPPER = ['arbeidsomrader' => '/^[0-9a-f]{20}\z/', 'logg' => '/^[0-9a-f]{20}\z/', 'kontoer' => '/^[0-9a-f]{64}\z/',
    'lenker' => '/^[0-9a-f]{64}\z/', 'nokler' => '/^[0-9a-f]{64}\z/', 'grenser' => '/^[0-9a-f]{64}\z/'];

try {
    date_default_timezone_set('Europe/Oslo');
    ini_set('zend.exception_ignore_args', '1');
    r_sodium_sjekk();
    if (trim((string) (getenv('DATANAVIGATOR_HOVEDNOKKEL') ?: '')) === '' && trim((string) rk()['hovednokkel']) === ''
        && is_file(rsti('.hovednokkel-utvikling'))) {
        define('R_VERKTOY_UTVIKLING', true); // lagring fra utviklingsserveren uten hovednøkkel i konfig
    }
    r_hovednokler();
    r_klargjor();
    r_laas();
    exit(match ($kommando) {
        'status' => k_status(),
        'migrer' => k_migrer(false),
        'roter' => k_migrer(true),
        'vis' => k_vis($argv[2]),
        'skriv' => k_skriv($argv[2]),
    });
} catch (RFeil $e) {
    fwrite(STDERR, $e->getMessage() . "\n");
    exit(1);
}

/** [mappe, id] for en fil i lagringsmappa, eller en feil. */
function k_fil(string $fil): array
{
    $mappe = basename(dirname($fil));
    $id = basename($fil, '.json');
    $rot = realpath(rsti());
    if (!isset(K_MAPPER[$mappe]) || !preg_match(K_MAPPER[$mappe], $id) || !str_ends_with($fil, '.json')
        || realpath(dirname($fil)) !== realpath(rsti($mappe)) || $rot === false) {
        throw new RFeil("Fila må ligge i en av undermappene i lagringsmappa (" . implode(', ', array_keys(K_MAPPER)) . ") og hete <id>.json.", 2, 'fil');
    }
    return [$mappe, $id];
}

function k_ider(string $mappe): array
{
    $ut = [];
    foreach (glob(rsti($mappe, '*.json')) ?: [] as $f) {
        $id = basename($f, '.json');
        if (preg_match(K_MAPPER[$mappe], $id)) {
            $ut[] = $id;
        }
    }
    sort($ut);
    return $ut;
}

/** Tilstanden til en fil ut fra konvolutten: ukryptert, gjeldende, tidligere eller ukjent (nøkkel som ikke er satt opp). */
function k_tilstand(string $mappe, string $id): string
{
    $v = r_les_raa(rsti($mappe, "$id.json"));
    if ($v === null) {
        return 'borte';
    }
    if (!r_er_kryptert($v)) {
        return 'ukryptert';
    }
    if ($mappe === 'logg') {
        return 'kryptert';
    }
    $n = r_hovednokler();
    $nid = $v['nokkel'] ?? null;
    return !is_string($nid) || !isset($n[$nid]) ? 'ukjent' : ($nid === array_key_first($n) ? 'gjeldende' : 'tidligere');
}

/** Leser innholdet (dekryptert). */
function k_les(string $mappe, string $id): ?array
{
    return match ($mappe) {
        'arbeidsomrader' => r_ws($id),
        'logg' => is_file(rsti('logg', "$id.json")) ? r_les_logg($id) : null,
        'kontoer' => r_konto($id),
        'lenker' => r_lenke($id),
        default => r_les(rsti($mappe, "$id.json")),
    };
}

function k_status(): int
{
    $n = r_hovednokler();
    echo 'Gjeldende hovednøkkel: id ', substr((string) array_key_first($n), 0, 12), '…', count($n) > 1 ? ' (+ ' . (count($n) - 1) . ' tidligere)' : '', "\n";
    $avvist = 0;
    foreach (['arbeidsomrader', 'logg', 'kontoer', 'lenker'] as $mappe) {
        $tall = ['gjeldende' => 0, 'kryptert' => 0, 'tidligere' => 0, 'ukryptert' => 0, 'ukjent' => 0, 'avvist' => 0];
        foreach (k_ider($mappe) as $id) {
            try {
                $t = k_tilstand($mappe, $id);
                if ($t === 'borte') {
                    continue;
                }
                if ($t !== 'ukjent') {
                    k_les($mappe, $id);
                }
                $tall[$t]++;
            } catch (RFeil $e) {
                $tall[$e->kode === 'hovednokkel' ? 'ukjent' : 'avvist']++;
            }
        }
        $avvist += $tall['ukjent'] + $tall['avvist'];
        $deler = $mappe === 'logg' ? ["{$tall['kryptert']} kryptert"]
            : ["{$tall['gjeldende']} kryptert med den gjeldende hovednøkkelen", "{$tall['tidligere']} med en tidligere"];
        $deler[] = "{$tall['ukryptert']} ukryptert";
        $deler[] = "{$tall['ukjent']} med en hovednøkkel som ikke er satt opp";
        $deler[] = "{$tall['avvist']} avvist (skadet eller endret)";
        echo str_pad("$mappe:", 16), implode(', ', $deler), "\n";
    }
    // Id-en lagringen sist ble skrevet med (se r_hovednokkel_kontroll i api/roller.php): API-et skriver ingenting når den
    // ikke er blant nøklene som er satt opp.
    $idFil = trim((string) @file_get_contents(rsti('.hovednokkel-id')));
    if ($idFil === '') {
        echo "Sist skrevet med: ikke registrert ennå (registreres ved neste lagring)\n";
    } elseif (isset($n[$idFil])) {
        echo 'Sist skrevet med: ', $idFil === array_key_first($n) ? 'den gjeldende hovednøkkelen' : 'en tidligere hovednøkkel (fullfør rotasjonen med roter)', "\n";
    } else {
        echo 'Sist skrevet med: en hovednøkkel som ikke er satt opp (id ', substr($idFil, 0, 12), "…). API-et skriver ingenting før riktig nøkkel er satt opp.\n";
        $avvist++;
    }
    echo 'godtaUkryptert: ', rk()['godtaUkryptert'] === true ? 'på (sett false når ingen filer er ukryptert)' : 'av', "\n";
    if (is_file(rsti('.hemmelighet'))) {
        echo "Merk: HMAC-hemmeligheten ligger i lagringsmappa (.hemmelighet). Flytt den til 'hemmelighet' i konfig (se README).\n";
    }
    if (defined('R_VERKTOY_UTVIKLING')) {
        echo "Advarsel: hovednøkkelen er utviklingsnøkkelen i lagringsmappa (.hovednokkel-utvikling). Den gir ikke noe vern.\n";
    }
    return $avvist === 0 ? 0 : 1;
}

/** Migrering (ny = false) eller rotasjon (ny = true). */
function k_migrer(bool $ny): int
{
    $tall = ['arbeidsomrader' => 0, 'logg' => 0, 'kontoer' => 0, 'lenker' => 0];
    $feil = 0;
    $forsok = function (string $hva, callable $f) use (&$feil) {
        try {
            $f();
        } catch (Throwable $e) {
            $feil++;
            fwrite(STDERR, "IKKE ENDRET  $hva: " . ($e instanceof RFeil ? $e->getMessage() : get_class($e)) . "\n");
        }
    };
    $sammenlign = function (string $mappe, string $id, array $forventet) {
        if ($mappe === 'arbeidsomrader' || $mappe === 'logg') {
            r_deks($id, []); // les fra disken, ikke fra minnet
            r_logg_minne($id, null, true);
        }
        if (r_json(k_les($mappe, $id) ?? []) !== r_json($forventet)) {
            throw new RFeil('innholdet ble ikke likt etter skrivingen', 1, 'kontroll');
        }
    };
    foreach (k_ider('arbeidsomrader') as $aid) {
        $forsok("arbeidsomrader/$aid.json", function () use ($aid, $ny, &$tall, $sammenlign) {
            $ws = r_ws($aid);
            $loggFinnes = is_file(rsti('logg', "$aid.json"));
            $logg = $loggFinnes ? r_les_logg($aid) : null;
            $tws = k_tilstand('arbeidsomrader', $aid);
            $tlogg = $loggFinnes ? k_tilstand('logg', $aid) : 'borte';
            if ($ny) {
                // 1) ny datanøkkel som gjeldende (den gamle beholdes, fordi loggen er kryptert med den), 2) loggen med den
                // nye, 3) arbeidsområdet igjen, nå uten den gamle. Et avbrudd underveis etterlater alltid lesbare filer.
                r_skriv_ws($ws, random_bytes(32));
                if ($logg !== null) {
                    r_skriv_logg($aid, $logg);
                }
                r_skriv_ws($ws);
            } else {
                if ($tws !== 'gjeldende') {
                    r_skriv_ws($ws);
                }
                if ($logg !== null && $tlogg === 'ukryptert') {
                    r_skriv_logg($aid, $logg);
                }
            }
            $sammenlign('arbeidsomrader', $aid, $ws);
            if ($logg !== null) {
                $sammenlign('logg', $aid, $logg);
            }
            $tall['arbeidsomrader'] += $ny || $tws !== 'gjeldende' ? 1 : 0;
            $tall['logg'] += $logg !== null && ($ny || $tlogg === 'ukryptert') ? 1 : 0;
        });
    }
    foreach (k_ider('logg') as $aid) {
        if (!is_file(rsti('arbeidsomrader', "$aid.json"))) {
            fwrite(STDERR, "Merk: logg/$aid.json hører ikke til noe arbeidsområde og er ikke endret.\n");
        }
    }
    foreach (['kontoer' => 'r_lagre_konto', 'lenker' => null] as $mappe => $lagre) {
        foreach (k_ider($mappe) as $id) {
            $forsok("$mappe/$id.json", function () use ($mappe, $id, $ny, &$tall, $sammenlign) {
                $t = k_tilstand($mappe, $id);
                $d = k_les($mappe, $id);
                if ($d === null || (!$ny && $t === 'gjeldende')) {
                    return;
                }
                unset($d['_nokkel']); // eldre kontofiler kan ha fått med dette interne feltet; det lagres ikke lenger
                $mappe === 'kontoer' ? r_lagre_konto($d) : r_lagre_lenke($id, $d);
                $sammenlign($mappe, $id, $d);
                $tall[$mappe]++;
            });
        }
    }
    echo ($ny ? 'Rotert' : 'Migrert'), ": {$tall['arbeidsomrader']} arbeidsområder, {$tall['logg']} endringslogger, {$tall['kontoer']} kontoer, {$tall['lenker']} lenker.",
        $feil ? " $feil filer kunne ikke leses og er ikke endret." : '', "\n";
    return $feil === 0 ? 0 : 1;
}

function k_vis(string $fil): int
{
    [$mappe, $id] = k_fil($fil);
    $d = k_les($mappe, $id);
    if ($d === null) {
        fwrite(STDERR, "Fila finnes ikke.\n");
        return 1;
    }
    echo json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT), "\n";
    return 0;
}

function k_skriv(string $fil): int
{
    [$mappe, $id] = k_fil($fil);
    $d = json_decode((string) stream_get_contents(STDIN), true);
    if (!is_array($d)) {
        fwrite(STDERR, "Standard inn er ikke gyldig JSON.\n");
        return 1;
    }
    if (in_array($mappe, ['arbeidsomrader', 'kontoer'], true) && ($d['id'] ?? null) !== $id) {
        fwrite(STDERR, "Id-en i JSON-en er ikke den samme som i filnavnet.\n");
        return 1;
    }
    match ($mappe) {
        'arbeidsomrader' => r_skriv_ws($d),
        'logg' => array_is_list($d) ? r_skriv_logg($id, $d) : throw new RFeil('En endringslogg er en liste.', 1, 'fil'),
        'kontoer' => r_lagre_konto($d),
        'lenker' => r_lagre_lenke($id, $d),
        default => r_skriv(rsti($mappe, "$id.json"), $d),
    };
    return 0;
}
