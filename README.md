# Altinn-tilgangsmatrise

Oversikt over tilgangspakker, roller og tjenester i Altinn 3, bygd på Altinns åpne API-er. Siden er én HTML-fil som kjører i nettleseren uten server og uten innlogging.

## Hva siden gjør

- **Tilgangspakker:** alle fullmaktsområder i alfabetisk rekkefølge med ikoner, slik Altinn viser dem. Hvert område kan åpnes og viser pakkene sine i samme rekkefølge som i Altinn. For hver pakke ser du beskrivelse, URN, om den kan delegeres, hvilke roller som gir den og alle tjenestene den gir tilgang til. Du kan søke og filtrere på tjenesteeier.
- **Roller:** alle roller fra Enhetsregisteret, Altinn 3 og Sivilrettsforvaltningen, og hvilke pakker hver rolle gir.
- **Gjelder for:** filter for person, privat virksomhet, kommune, fylkeskommune og statlig virksomhet. Altinn skiller bare mellom person og organisasjon. Inndelingen av virksomhetstyper er en egen vurdering ut fra pakkenavnene, og den kan justeres per pakke.
- **Altinn 2:** Altinn 2-roller og tilganger som er migrert fra Altinn 2, er skjult som standard. De kan vises med avkryssingsboksene «Vis Altinn 2-roller» og «Vis Altinn 2-tilganger».
- **Mine tilgangspakker:** bygg egne pakker av offisielle pakker og enkelttjenester. Egne pakker lagres i nettleseren (localStorage). De kan sikkerhetskopieres og importeres som JSON.
- **Eksport:** til PDF, Word (.docx), tekst og Markdown, enten én pakke, rolle eller egen pakke, eller hele lista slik den er filtrert.

Valg som filtre og egne pakker lagres bare i nettleseren som brukes. De blir ikke sendt noe sted.

## Bruk

Åpne `index.html` i en nettleser. `altinn-data.js` og mappa `lib/` må ligge ved siden av.

## Oppdatere dataene

Altinn tillater ikke at nettsider henter direkte fra API-ene (de mangler CORS-hoder). Derfor ligger et uttrekk i `altinn-data.js`. Slik henter du alt på nytt:

```bash
python3 oppdater-data.py
```

Skriptet bruker bare Pythons standardbibliotek og skriver `altinn-data.js` på nytt i mappa det kjøres fra.

## Datanavigatoren (navigator/)

En egen nettapplikasjon i `navigator/` der du kan bla i hele kjeden fra fullmaktsområde til tilgangspakke, tilgang, tjeneste og tjenesteeier, i begge retninger. Den har søk, rolle- og eiervisning, filtre for Altinn-versjon, sektor og «Gjelder for», og 11 fargetemaer. Siden «Om tjenesten og dataene» (`#/om`) forklarer kildene og behandlingen. Altinn er bare datakilden. Navigatoren er ikke laget av Altinn og ligner ikke Altinns grensesnitt.

**Krav:** Apache 2.4 med `mod_rewrite` (`mod_headers` og `mod_deflate` er valgfrie) og PHP 8.1 eller nyere (mod_php eller PHP-FPM). Det trengs ingen database: API-et (`api/index.php`) leser flate JSON-filer i `navigator/data/`. APCu brukes hvis det er installert.

**Oppsett:** Pek en virtuell vert eller en undermappe mot `navigator/`. Se `navigator/apache-vhost.conf.eksempel` og kjør `a2enmod rewrite headers`. `navigator/.htaccess` sender `/api/*` til `api/index.php` og stenger `verktoy/` og `data/` for nettet. Derfor må `AllowOverride All` være på.

**Utvikling:** Kjør dette fra roten av repoet:

```bash
php -S 127.0.0.1:8765 -t navigator navigator/router.php
```

Åpne deretter http://127.0.0.1:8765/. `router.php` gjør det samme som `.htaccess` og skal bare brukes til utvikling.

**Oppdatere dataene:**

```bash
python3 navigator/verktoy/bygg-data.py                                  # hent alt på nytt fra platform.altinn.no
python3 navigator/verktoy/bygg-data.py --fra-mappe <mappe> --altinn-data altinn-data.js   # bygg fra lagrede filer
```

Skriptet bruker bare Pythons standardbibliotek (3.10 eller nyere). Det skriver `navigator/data/*.json` og sjekker at alle id-er som det vises til, finnes. Policy-reglene hentes per tjeneste, så en full henting tar noen minutter. Ingenting skrives tilbake til Altinn, og API-et leser bare filer.

**Tester:** Start utviklingsserveren og kjør:

```bash
php navigator/verktoy/test-api.php [basis-URL]
```

Skriptet sjekker status, svarformat, kjente fakta, validering, 405 og 304 i API-et. Det avslutter med kode 0 når alt er grønt.

## Kilder

Alle endepunktene under er åpne og krever ingen innlogging.

| Data | Endepunkt |
|---|---|
| Tilgangspakker, gruppert i grupper og fullmaktsområder | `https://platform.altinn.no/accessmanagement/api/v1/meta/info/accesspackages/export` |
| Tjenester i en pakke | `https://platform.altinn.no/accessmanagement/api/v1/meta/info/accesspackages/package/{id}/resources` |
| Roller | `https://platform.altinn.no/accessmanagement/api/v1/meta/info/roles` |
| Pakker en rolle gir | `https://platform.altinn.no/accessmanagement/api/v1/meta/info/roles/{id}/packages?variant=KOMM` |
| Tjenesteregisteret | `https://platform.altinn.no/resourceregistry/api/v1/resource/resourcelist` |
| Ikoner for fullmaktsområdene | `https://altinncdn.no/authorization/accesspackageicons/…` |

`variant` er en organisasjonsform og må være med i oppslaget, men svaret er det samme for alle organisasjonsformer.

## Tredjepartskode

- [jsPDF](https://github.com/parallax/jsPDF) 4.2.1 (MIT) og [JSZip](https://github.com/Stuk/jszip) 3.10.1 (MIT eller GPLv3) i `lib/`. Brukes til PDF- og Word-eksporten.
- Ikonene er Aksel-ikoner fra Nav ([@navikt/aksel-icons](https://aksel.nav.no/ikoner) 8.24.0, MIT), bygd inn i `altinn-data.js`. Fire av Altinns egne ikoner finnes ikke i Aksel og er erstattet med nærmeste Aksel-ikon.

Lisensene ligger i `lib/`.
