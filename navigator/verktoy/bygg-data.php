<?php
/**
 * tilganger.no – bygger datafilene (navigator/data/*.json). Kommandolinje; selve arbeidet gjøres i bygg-data-lib.php.
 *
 * Bruk:
 *   php verktoy/bygg-data.php
 *       Henter alt på nytt fra Altinns åpne API-er (platform.altinn.no): tilgangspakker, roller, pakker per rolle,
 *       tjenester per pakke, tjenesteregisteret, ikoner og policy-regler for hver tjeneste (10 samtidige kall).
 *   php verktoy/bygg-data.php --fra-mappe <mappe> --altinn-data <altinn-data.js>
 *       Bygger fra lagrede filer. Mappen skal inneholde rules.json
 *       ({tjeneste-id: {"accesspackage:<slug>": [handlinger], "rolecode:<KODE>": [...]}}),
 *       resourceregistry_api_v1_resource_resourcelist (tjenesteregisteret) og eventuelt
 *       extra.json ({"res": {pakke-uuid: [tjenester fra pakke-API-et]}}).
 *
 * Valgfritt: --ut <mappe> (standard: data/ ved siden av verktoy/), --lagre-kilder <mappe>
 * (lagrer rådata ved henting, slik at bygget kan gjentas med --fra-mappe), --versjonert (skriv en ny versjonsmappe og
 * sett pekerfila .aktiv, som oppdateringssiden; filene fra git i data/ røres ikke, så git pull ikke stopper) og
 * --maks-fall <andel> (avvis bygget hvis nøkkeltall faller mer enn andelen mot de gjeldende dataene, som maksFall).
 * På en server med git-utsjekk: bruk --versjonert --maks-fall 0.3, eller helst oppdateringssiden.
 * Krav: PHP 8.1+ med curl, json, mbstring og xml, og memory_limit minst 256M. Ingen Composer, ingen andre utvidelser.
 * På serveren kjøres oppdateringen vanligvis via api/oppdater (se README), ikke herfra.
 *
 * Alt-eller-ingenting: feiler et kall mot Altinn for godt, skrives ingenting. Bare én kjøring kan skrive til samme
 * ut-mappe om gangen (samme lås som oppdateringssiden), og filene byttes slik at de gamle legges tilbake hvis noe feiler.
 * Utgangskoder som i den tidligere Python-utgaven: 0 ferdig, 1 feil (én linje på stderr), 2 feil i argumentene.
 */
declare(strict_types=1);

namespace Navigatoren\Bygg;

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit;
}

require_once __DIR__ . '/bygg-data-lib.php';

const BRUK = 'usage: bygg-data.php [-h] [--fra-mappe FRA_MAPPE] [--altinn-data ALTINN_DATA]
                     [--ut UT] [--lagre-kilder LAGRE_KILDER] [--versjonert]
                     [--maks-fall MAKS_FALL]';

function argfeil(string $melding): never
{
    fwrite(STDERR, BRUK . "\nbygg-data.php: error: " . $melding . "\n");
    exit(2);
}

$flagg = ['--fra-mappe' => 'fra_mappe', '--altinn-data' => 'altinn_data', '--ut' => 'ut', '--lagre-kilder' => 'lagre_kilder',
    '--versjonert' => 'versjonert', '--maks-fall' => 'maks_fall'];
$uten_verdi = ['--versjonert'];
$valg = [];
$args = array_slice($argv, 1);
for ($i = 0; $i < count($args); $i++) {
    $a = $args[$i];
    if ($a === '-h' || $a === '--help') {
        echo BRUK, "\n\nBygger navigator/data/*.json fra Altinns åpne API-er eller lagrede filer.\n\n",
            "options:\n  -h, --help            vis denne hjelpen\n",
            "  --fra-mappe FRA_MAPPE mappe med rules.json, resourceregistry_api_v1_resource_resourcelist og extra.json\n",
            "  --altinn-data ALTINN_DATA\n                        altinn-data.js (kreves sammen med --fra-mappe)\n",
            "  --ut UT               utmappe (standard: data/ ved siden av verktoy/)\n",
            "  --lagre-kilder LAGRE_KILDER\n                        lagre rådata hit ved henting\n",
            "  --versjonert          skriv en ny versjonsmappe og sett .aktiv (filene fra git røres ikke)\n",
            "  --maks-fall MAKS_FALL\n                        avvis bygget hvis nøkkeltall faller mer enn andelen (f.eks. 0.3)\n";
        exit(0);
    }
    $verdi = null;
    if (str_contains($a, '=') && str_starts_with($a, '--')) {
        [$a, $verdi] = explode('=', $a, 2);
    }
    // argparse godtar entydige forkortelser (--fra for --fra-mappe)
    $treff = array_values(array_filter(array_keys($flagg), static fn($f) => $f === $a || ($a !== '--' && str_starts_with($f, $a) && strlen($a) > 2)));
    if (count($treff) !== 1 || !str_starts_with($a, '--')) {
        argfeil(count($treff) > 1 ? 'ambiguous option: ' . $a : 'unrecognized arguments: ' . $a);
    }
    if (in_array($treff[0], $uten_verdi, true)) {
        if ($verdi !== null) {
            argfeil('argument ' . $treff[0] . ': ignored explicit argument ' . var_export($verdi, true));
        }
        $valg[$flagg[$treff[0]]] = true;
        continue;
    }
    if ($verdi === null) {
        // Som argparse: en verdi som ser ut som et flagg (begynner med «-», men er ikke «-» alene eller et negativt
        // tall), godtas ikke som verdi. Med «=» (--ut=-x) godtas alt.
        $neste = $args[$i + 1] ?? null;
        if ($neste === null || (str_starts_with($neste, '-') && $neste !== '-' && !preg_match('/^-[0-9]+$|^-[0-9]*\.[0-9]+$/', $neste))) {
            argfeil('argument ' . $treff[0] . ': expected one argument');
        }
        $verdi = $args[++$i];
    }
    $valg[$flagg[$treff[0]]] = $verdi;
}
if (isset($valg['maks_fall']) && (!is_numeric($valg['maks_fall']) || (float) $valg['maks_fall'] <= 0 || (float) $valg['maks_fall'] >= 1)) {
    argfeil('argument --maks-fall: må være et tall mellom 0 og 1 (for eksempel 0.3)');
}
// Som «if a.fra_mappe» i Python: bare en tom verdi regnes som manglende («0» er en gyldig mappe).
if (($valg['fra_mappe'] ?? '') !== '' && ($valg['altinn_data'] ?? '') === '') {
    argfeil('--altinn-data må oppgis sammen med --fra-mappe');
}

try {
    bygg_kjor($valg);
} catch (ByggFeil $e) {
    fwrite(STDERR, $e->getMessage() . "\n");
    exit(1);
} catch (\Throwable $e) {
    // Uventede feil (korrupt JSON, uventet form på et API-svar …): kode 1 som et uncaught exception i Python, ikke 255.
    fwrite(STDERR, 'Feil: ' . get_class($e) . ': ' . $e->getMessage() . ' (' . basename($e->getFile()) . ':' . $e->getLine() . ")\n");
    exit(1);
}
