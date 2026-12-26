<?php
/**
 * tilganger.no – status for den automatiske utrullingen (GET /api/utrulling). Lastes av api/index.php og kan ikke
 * kjøres direkte.
 *
 * Krever en nøkkel, som oppdateringssiden: oppdatering.nokkel i konfig/roller.php (så den eksterne overvåkingen kan
 * bruke samme nøkkel for dataene og koden), eller statusNokkel i konfig/utrulling.php (røyktesten i utrulleren, som ikke
 * kan lese roller.php). Nøkkelen står i hodet X-Oppdater-Nokkel, som «Authorization: Bearer <nøkkel>» eller ?nokkel=.
 *
 * Svar: 200 med statusen fra utrulleren (<tilstand>/status.json) og «kjorende»: utgaven og commit-en koden som svarer,
 * kjører fra (lest fra .utgave.json i utgaven). «iOrden» er sann når forrige forsøk gikk bra, ingen commit er avvist,
 * serveren kjører det siste på grenen, siste sjekk mot GitHub er nyere enn maksAlder, og koden som svarer, er den som
 * ble rullet ut. «datahentingPagar» er sann mens en datahenting fra /api/oppdater kjører (null når det ikke kan sees):
 * utrulleren venter på den før etterBytte laster PHP-FPM på nytt, fordi en omlasting stopper hentingen.
 * 403 uten riktig nøkkel, 404 når automatisk oppdatering ikke er satt opp.
 */
declare(strict_types=1);

if (!defined('DATANAVIGATOR_API')) {
    http_response_code(403);
    exit;
}

require_once __DIR__ . '/../verktoy/utrulling-felles.php';
require_once __DIR__ . '/oppdater.php'; // oppd_svar() og oppd_nokkel_fra_foresporsel()

function utrulling_kjor(string $metode): void
{
    $k = utr_konfig();
    $gitt = oppd_nokkel_fra_foresporsel();
    $nokler = array_filter([(string) (oppd_konfig()['nokkel'] ?? ''), (string) $k['statusNokkel']], static fn($n) => strlen($n) >= 32);
    $riktig = false;
    foreach ($nokler as $n) {
        $riktig = $riktig || ($gitt !== '' && hash_equals($n, $gitt));
    }
    if (!$riktig) {
        oppd_svar(403, ['feil' => 'Ingen tilgang.', 'status' => 403]);
        return;
    }
    if (!in_array($metode, ['GET', 'HEAD'], true)) {
        header('Allow: GET, HEAD');
        oppd_svar(405, ['feil' => 'Metoden er ikke tillatt.', 'status' => 405]);
        return;
    }
    if (!utr_satt_opp($k)) {
        oppd_svar(404, ['feil' => 'Automatisk oppdatering er ikke satt opp på denne serveren.', 'status' => 404]);
        return;
    }
    // Utgaven denne koden kjører fra: mappa over navigator/ (releases/<utgave>/). Med en vanlig git-utsjekk finnes ikke
    // .utgave.json, og «kjorende» blir null.
    $kjorende = utr_utgave_info(dirname(__DIR__, 2));
    // Låsfila kan bare leses av driftsbrukeren (0600), så en webserver som er tatt over, ikke kan holde en delt lås og
    // stoppe utrullingene. Her blir $ledig da null («kjorer» og «henger» kommer fra status.json).
    $las = @fopen($k['tilstand'] . '/utrulling.laas', 'r');
    $ledig = null;
    if ($las !== false) {
        $ledig = flock($las, LOCK_SH | LOCK_NB);
        if ($ledig) {
            flock($las, LOCK_UN);
        }
        fclose($las);
    }
    $iKo = count(glob(utr_ko_mappe($k) . '/*.json') ?: []);
    $ut = utr_status_utdata($k, utr_les_status($k), $kjorende ?? ['sha' => null, 'utgave' => null], $ledig, $iKo);
    $ut['datahentingPagar'] = utrulling_datahenting_pagar();
    oppd_svar(200, $ut);
}

/** Om en datahenting (api/oppdater.php) holder låsen sin nå. Null når lagringsmappa ikke er satt opp eller ikke kan leses. */
function utrulling_datahenting_pagar(): ?bool
{
    try {
        $las = @fopen(oppd_sti('oppdatering.laas'), 'r');
    } catch (Throwable $e) {
        return null;
    }
    if ($las === false) {
        return is_dir(rsti()) ? false : null; // ingen låsfil: ingen henting har startet ennå
    }
    $ledig = flock($las, LOCK_SH | LOCK_NB);
    if ($ledig) {
        flock($las, LOCK_UN);
    }
    fclose($las);
    return !$ledig;
}
