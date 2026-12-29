<?php
/**
 * tilganger.no – falsk Altinn-tjener for testene av datahentingen (test-trinnvis.php og test-api.php). Ingen ekte kall mot Altinn.
 *
 * 1. Lag svarene fra lagrede rådata (samme filer som bygg-data.php --fra-mappe bruker):
 *      php verktoy/test-falsk-altinn.php --lag <rådatamappe> <altinn-data.js> <svarmappe>
 *    Hvert svar blir en fil i <svarmappe>, med sha1 av stien (/<vert>/<sti>?<spørring>) som navn:
 *      tilgangspakke-eksporten, rollene og tjenesteregisteret (filene slik de er), tjenester per pakke (extra.json),
 *      pakker per rolle (pk i altinn-data.js), policy-reglene (rules.json, gjort om til policy-form) og ikonene
 *      (data-URI-ene i altinn-data.js). Det som ikke finnes, gir 404, som hos Altinn.
 * 2. Start tjeneren med svarmappa i miljøvariabelen FALSK_ALTINN_SVAR:
 *      FALSK_ALTINN_SVAR=<svarmappe> PHP_CLI_SERVER_WORKERS=10 php -S 127.0.0.1:<port> verktoy/test-falsk-altinn.php
 *    og pek henteren dit med NAVIGATOREN_TEST_ALTINN=http://127.0.0.1:<port> (se altinn_url() i bygg-data-lib.php).
 * Styring underveis i <svarmappe>/styring.json (leses ved hvert kall):
 *      {"forsinkelseMs": 20}                    vent så lenge før hvert svar
 *      {"feil": {"/policy/rules": 3}}           de 3 første kallene med denne teksten i stien gir 500
 *      {"avvis": "/policy"}                     alle kall med denne teksten i stien gir 403
 *      {"kutt": true}                           tjenesteregisteret med bare hver fjerde tjeneste og ingen tjenester i
 *                                               pakke-API-et (stort fall, for maksFall)
 *      {"regelfeil": ["<id>", …]}               policy/rules for disse gir alltid 500, men policyfilen (/policy) finnes
 *      {"endret": ["<id>", …]}                  tjenestene i listen over endringer (resource/updated); ellers er den tom
 *      {"endretPakke": ["<urn>", …]}           pakkene i den samme listen
 * Alle kall skrives i <svarmappe>/kall.logg.
 */
declare(strict_types=1);

if (PHP_SAPI === 'cli') {
    if (($argv[1] ?? '') !== '--lag' || count($argv) !== 5) {
        fwrite(STDERR, "Bruk: php test-falsk-altinn.php --lag <rådatamappe> <altinn-data.js> <svarmappe>\n");
        exit(2);
    }
    require_once __DIR__ . '/bygg-data-lib.php';
    [, , $raa, $altinnFil, $ut] = $argv;
    if (!is_dir($ut) && !mkdir($ut, 0700, true)) {
        exit(1);
    }
    $skriv = static function (string $url, string $innhold) use ($ut): void {
        file_put_contents($ut . '/' . sha1(substr($url, strlen('https:/'))), $innhold);
    };
    $am = Navigatoren\Bygg\AM;
    $rr = Navigatoren\Bygg\RR;
    $export = (string) file_get_contents("$raa/accessmanagement_api_v1_meta_info_accesspackages_export");
    $roller = (string) file_get_contents("$raa/accessmanagement_api_v1_meta_info_roles");
    $rlist = (string) file_get_contents("$raa/resourceregistry_api_v1_resource_resourcelist");
    $skriv($am . 'accesspackages/export', $export);
    $skriv($am . 'roles', $roller);
    $skriv($rr . 'resourcelist', $rlist);
    // Kuttet tjenesteregister (hver fjerde tjeneste), for testen av maksFall.
    $liste = Navigatoren\Bygg\json_les($rlist);
    file_put_contents("$ut/kutt-resourcelist", Navigatoren\Bygg\json_skriv(array_values(array_filter($liste,
        static fn($i) => $i % 4 === 0, ARRAY_FILTER_USE_KEY))));
    unset($liste);
    $extra = Navigatoren\Bygg\json_les((string) file_get_contents("$raa/extra.json"))['res'];
    foreach (Navigatoren\Bygg\pakkeliste(Navigatoren\Bygg\json_les($export)) as $t) {
        $id = $t[2]['id'];
        $res = Navigatoren\Bygg\g($extra, (string) $id);
        $skriv(Navigatoren\Bygg\pakke_url($t), Navigatoren\Bygg\json_skriv($res ?? []));
    }
    $s = (string) file_get_contents($altinnFil);
    $altinn = json_decode(substr($s, strpos($s, '{'), strrpos($s, '}') - strpos($s, '{') + 1), true);
    $pk = [];
    foreach ($altinn['roles'] as $r) {
        $pk[$r['id']] = array_map(static fn($u) => ['urn' => $u], $r['pk']);
    }
    foreach (json_decode($roller, true) as $r) {
        $skriv(Navigatoren\Bygg\rolle_url($r), json_encode($pk[$r['id']] ?? [], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    }
    foreach ($altinn['areas'] as $a) {
        $pre = 'data:image/svg+xml;base64,';
        if (is_string($a['iconUrl'] ?? null) && str_starts_with((string) ($a['icon'] ?? ''), $pre)) {
            $skriv($a['iconUrl'], base64_decode(substr($a['icon'], strlen($pre))));
        }
    }
    // Policy-reglene: {"<type>:<verdi>": [handlinger]} tilbake til lista policy/rules gir (én regel per handling og subjekt).
    foreach (json_decode((string) file_get_contents("$raa/rules.json"), true) as $id => $regler) {
        $liste = [];
        foreach ($regler as $nokkel => $handlinger) {
            [$type, $verdi] = explode(':', (string) $nokkel, 2);
            foreach ($handlinger as $h) {
                $liste[] = ['action' => ['value' => $h], 'subject' => [['type' => 'urn:altinn:' . $type, 'value' => $verdi]]];
            }
        }
        $skriv(Navigatoren\Bygg\regel_url($id), json_encode($liste, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    }
    echo count(glob("$ut/*")), " svar laget i $ut\n";
    exit(0);
}

if (PHP_SAPI !== 'cli-server') {
    http_response_code(403);
    exit;
}
$mappe = (string) getenv('FALSK_ALTINN_SVAR');
$sti = (string) ($_SERVER['REQUEST_URI'] ?? '/');
$styring = json_decode((string) @file_get_contents("$mappe/styring.json"), true) ?: [];
@file_put_contents("$mappe/kall.logg", $sti . "\n", FILE_APPEND | LOCK_EX);
if (!empty($styring['forsinkelseMs'])) {
    usleep((int) $styring['forsinkelseMs'] * 1000);
}
if (isset($styring['avvis']) && str_contains($sti, $styring['avvis'])) {
    http_response_code(403);
    return true;
}
foreach ((array) ($styring['feil'] ?? []) as $tekst => $antall) {
    if (str_contains($sti, (string) $tekst)) {
        $h = fopen("$mappe/feilteller.json", 'c+');
        flock($h, LOCK_EX);
        $teller = json_decode((string) stream_get_contents($h), true) ?: [];
        $n = (int) ($teller[$tekst] ?? 0);
        if ($n < (int) $antall) {
            $teller[$tekst] = $n + 1;
            ftruncate($h, 0);
            rewind($h);
            fwrite($h, (string) json_encode($teller));
            flock($h, LOCK_UN);
            fclose($h);
            http_response_code(500);
            echo '{"feil":"testfeil"}';
            return true;
        }
        flock($h, LOCK_UN);
        fclose($h);
    }
}
$fil = "$mappe/" . sha1($sti);
if (str_ends_with($sti, '/resource/bysubjects') && count(glob("$mappe/*")) > 100) { // test-api.php har bare noen få svar: 404
    // Laget av svarene per pakke, slik at en endret pakke også er endret her. Som hos Altinn mangler pakker uten tjenester.
    require_once __DIR__ . '/bygg-data-lib.php';
    $fila = static fn(string $url): mixed => json_decode((string) file_get_contents("$mappe/" . sha1(substr($url, strlen('https:/')))), true);
    $spurt = json_decode((string) file_get_contents('php://input'), true);
    $data = [];
    foreach (Navigatoren\Bygg\pakkeliste($fila(Navigatoren\Bygg\AM . 'accesspackages/export')) as $t) {
        $res = in_array($t[2]['urn'], $spurt, true) ? $fila(Navigatoren\Bygg\pakke_url($t)) : [];
        if ($res) {
            $data[] = ['subject' => ['urn' => $t[2]['urn']], 'resources' => array_map(static fn($r) => ['value' => $r['refId'] ?? $r['id']], array_reverse($res))];
        }
    }
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['links' => (object) [], 'data' => $data]);
    return true;
}
if (str_contains($sti, '/resource/updated?')) {
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['links' => ['next' => null], 'data' => [...array_map(static fn($id) => ['subjectUrn' => 'urn:altinn:rolecode:dagl',
        'resourceUrn' => 'urn:altinn:resource:' . $id, 'updatedAt' => gmdate('c'), 'deleted' => false], $styring['endret'] ?? []),
        ...array_map(static fn($urn) => ['subjectUrn' => $urn, 'resourceUrn' => 'urn:altinn:resource:finnes-ikke', 'updatedAt' => gmdate('c'), 'deleted' => false], $styring['endretPakke'] ?? [])]]);
    return true;
}
if (preg_match('~/resource/([^/]+)/policy(/rules)?\z~', $sti, $m) && in_array(rawurldecode($m[1]), $styring['regelfeil'] ?? [], true)) {
    if (isset($m[2])) {
        http_response_code(500);
        return true;
    }
    // Policyfilen, laget av de samme reglene: én Rule per regel, med subjektet og handlingen i hver sin AnyOf.
    $treff = static fn(string $kat, string $id, string $v): string => '<x:AnyOf><x:AllOf><x:Match><x:AttributeValue>' . htmlspecialchars($v, ENT_XML1)
        . '</x:AttributeValue><x:AttributeDesignator AttributeId="' . $id . '" Category="' . $kat . '"/></x:Match></x:AllOf></x:AnyOf>';
    echo '<?xml version="1.0"?><x:Policy xmlns:x="urn:oasis:names:tc:xacml:3.0:core:schema:wd-17">';
    foreach (json_decode((string) file_get_contents("$mappe/" . sha1($sti . '/rules')), true) as $r) {
        echo '<x:Rule Effect="Permit"><x:Target>', $treff('urn:oasis:names:tc:xacml:1.0:subject-category:access-subject', $r['subject'][0]['type'], $r['subject'][0]['value']),
            $treff('urn:oasis:names:tc:xacml:3.0:attribute-category:action', 'urn:oasis:names:tc:xacml:1.0:action:action-id', $r['action']['value']), '</x:Target></x:Rule>';
    }
    echo '</x:Policy>';
    return true;
}
if (!empty($styring['kutt']) && str_ends_with($sti, '/resource/resourcelist')) {
    $fil = "$mappe/kutt-resourcelist";
}
if (!empty($styring['kutt']) && str_contains($sti, '/accesspackages/package/')) {
    header('Content-Type: application/json; charset=utf-8');
    echo '[]';
    return true;
}
if (!is_file($fil)) {
    http_response_code(404);
    header('Content-Type: application/json');
    echo '{ "statusCode": 404, "message": "Resource not found" }';
    return true;
}
header(str_contains($sti, '.svg') ? 'Content-Type: image/svg+xml' : 'Content-Type: application/json; charset=utf-8');
readfile($fil);
return true;
