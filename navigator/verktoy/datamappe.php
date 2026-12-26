<?php
/**
 * tilganger.no – hvilken mappe datafilene leses fra. Brukes av API-et (api/index.php, api/roller.php) og av bygget.
 *
 * Datafilene ligger enten rett i data/ (slik de er sjekket inn i repoet), eller – etter at oppdateringssiden har
 * hentet nye data – i en versjonsmappe data/.v-<tid>-<tilfeldig>/. Pekerfila data/.aktiv sier da hvilken versjon som
 * gjelder. Pekeren byttes med én rename, så en leser ser enten hele det gamle eller hele det nye datasettet, aldri
 * en blanding. Slett data/.aktiv for å gå tilbake til filene i data/ (f.eks. etter git pull med nye datafiler).
 */
declare(strict_types=1);

/** Mappen med gjeldende datafiler: data/<versjon> hvis data/.aktiv peker på en gyldig versjonsmappe, ellers data/. */
function aktiv_datamappe(string $mappe): string
{
    $navn = @file_get_contents($mappe . '/.aktiv');
    if (is_string($navn)) {
        $navn = trim($navn);
        if (preg_match('/^\.v-[A-Za-z0-9-]{1,80}\z/', $navn) === 1 && is_dir($mappe . '/' . $navn)) {
            return $mappe . '/' . $navn;
        }
    }
    return $mappe;
}
