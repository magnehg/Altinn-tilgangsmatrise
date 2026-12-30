<?php
/**
 * tilganger.no – statusene en tjeneste kan ha i tjenesteregisteret: navn, forklaring og kilde per kode. Brukes av bygget
 * (bygg-data-lib.php, navnet i detaljene) og av API-et (api/index.php), som legger på navnet, forklaringen og kilden når
 * svaret lages. Slik er de riktige også når datafilene på serveren er bygget med eldre navn.
 *
 * Navnene er Altinn Studios (Completed, UnderDevelopment, Deprecated, Withdrawn). Active og Discontinued er ikke blant
 * Altinns faste verdier, men brukes av noen tjenesteeiere. Lenkene til kildene står i «Om dataene» (behandling i
 * assets/app.js). Samme tabell står i testutgave/api-lokal.js; test-testutgave-api.js sammenligner svarene.
 */
declare(strict_types=1);

const TJENESTESTATUSER = [
    'Completed' => ['navn' => 'Fullført', 'forklaring' => 'Tjenesteeier har oppgitt at tjenesten er ferdig utviklet.',
        'kilde' => 'Navn fra Altinn Studio; forklaring fra CPSV-AP-NO.'],
    'UnderDevelopment' => ['navn' => 'Under utvikling', 'forklaring' => 'Tjenesteeier har oppgitt at tjenesten er under utvikling.',
        'kilde' => 'Altinn Studio.'],
    'Deprecated' => ['navn' => 'Avviklet', 'forklaring' => 'Tjenesteeier fraråder bruk av tjenesten.',
        'kilde' => 'Altinn Studio; forklaring fra EU-vokabularet (Felles datakatalog: «Frarådet»).'],
    'Withdrawn' => ['navn' => 'Trukket tilbake', 'forklaring' => 'Tjenesteeier har trukket tjenesten tilbake.',
        'kilde' => 'Altinn Studio.'],
    'Active' => ['navn' => 'Aktiv', 'forklaring' => 'Tjenesteeier har oppgitt at tjenesten er aktiv.',
        'kilde' => 'Ikke en av Altinns faste verdier.'],
    'Discontinued' => ['navn' => 'Nedlagt', 'forklaring' => 'Tjenesteeier har oppgitt at tjenesten er nedlagt.',
        'kilde' => 'Ikke en av Altinns faste verdier.'],
];

/**
 * Kategorien en linje i endringsloggen vises i. «Under utvikling» og navnebytter har egne valg i filteret på Endringer, men
 * er lagret som status og tekst.
 */
function endringskategori(array $x): string
{
    return match (true) {
        $x['kat'] === 'status' && $x['tekst'] === 'Ny status: Under utvikling' => 'utvikling',
        $x['kat'] === 'tekst' && str_starts_with($x['tekst'], 'Nytt navn') => 'navn',
        default => $x['kat'],
    };
}
/** Kategoriene som ikke vises før de velges (som ENDRINGER i app.js), og som ikke gir e-post. */
const ENDRINGER_SKJULT = ['utvikling', 'navn', 'eiere', 'tekst'];

/** Navn, forklaring og kilde for en statuskode. En kode som ikke står i tabellen, vises med koden og «Ukjent status». */
function tjenestestatus(string $kode): array
{
    return TJENESTESTATUSER[$kode] ?? ['navn' => "Ukjent status ($kode)", 'forklaring' => 'Ukjent status.',
        'kilde' => 'Ikke en av Altinns faste verdier.'];
}
