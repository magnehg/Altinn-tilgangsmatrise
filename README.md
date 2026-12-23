# Altinn-tilgangsmatrise

Oversikt over tilgangspakker, roller og tjenester i Altinn 3, bygd på Altinns åpne API-er. Siden er én HTML-fil som kjører i nettleseren uten server og uten innlogging.

## Hva siden gjør

- **Tilgangspakker:** alle fullmaktsområder i alfabetisk rekkefølge med ikoner, slik Altinn viser dem. Hvert område kan åpnes og viser pakkene sine i samme rekkefølge som i Altinn. For hver pakke ser du beskrivelse, URN, om den kan delegeres, hvilke roller som gir den og alle tjenestene den gir tilgang til. Du kan søke og filtrere på tjenesteeier.
- **Roller:** alle roller fra Enhetsregisteret, Altinn 3 og Sivilrettsforvaltningen, og hvilke pakker hver rolle gir.
- **Gjelder for:** filter for person eller virksomhet, etter Altinns eget skille (gruppetypen på fullmaktsområdet). Det er ingen egen inndeling av virksomheter: alle virksomheter ser alle tilgangspakker for virksomheter, slik Altinn gjør.
- **Altinn 2:** Altinn 2-roller og tilganger som er migrert fra Altinn 2, er skjult som standard, og ingenting annet på siden (tellere, merknader, eksport) nevner Altinn 2 før du krysser av i «Vis Altinn 2-roller» eller «Vis Altinn 2-tilganger».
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

En egen nettapplikasjon i `navigator/` der du kan bla i hele kjeden fra fullmaktsområde til tilgangspakke, tilgang, tjeneste og tjenesteeier, i begge retninger. Den har søk, rolle- og eiervisning, filter for «Gjelder for» (person eller virksomhet, Altinns eget skille; alle virksomheter ser alle tilgangspakker), og 11 fargetemaer. Siden «Om tjenesten og dataene» (`#/om`) forklarer kildene og behandlingen. Altinn er bare datakilden. Navigatoren er ikke laget av Altinn og ligner ikke Altinns grensesnitt.

**Datakart (`#/datakart`).** Bryteren «Liste | Datakart» øverst bytter mellom listevisningen og et nettverkskart over de samme dataene, og beholder det valgte (pakke, tjeneste, eier, rolle eller område) begge veier. Listesidene har «Vis i datakart», og skuffen i kartet har «Åpne i liste». Kartet starter tomt med tre innganger: søk, pakkelisten etter område og «Velg klynge». Tjenestene har faste plasser i temafelt (vår egen inndeling, ikke Altinns), med lenker til pakker, tjenesteeiere og roller, og tilgangene som perler på lenkene. Over 80 tjenester fra én kilde samles i bobler per tema. Hele visningen står i adressen (`#/datakart?valgt=pakke:<id>&vis=…&z=…&x=…`), så lenken kan deles. Kartet følger fargetemaet, «Gjelder for» og Altinn 2-valget i Innstillinger, og alt kan nås med tastaturet via skuffen og Tab. Koden ligger i `assets/kart.js` og `assets/kart.css` og lastes først når kartet åpnes. Plasseringene regnes ut på forhånd av `verktoy/kartlayout.py` (kalles av `bygg-data.py`) til `data/kart.json` og `data/kart-altinn2.json`, som leveres av `GET /api/kart` (`versjon=begge` gir Altinn 2-fila; `versjon=2` gir den samme fila, så «Bare Altinn 2» viser hele kartet med Altinn 2 i kantsonen, fordi kartet er bygd rundt tilgangspakkene). «Gjelder for» filtreres i nettleseren, men en ugyldig verdi gir 400 som på de andre rutene. Parameteren `sektor=` fra tidligere versjoner ignoreres. På smal skjerm følger kartet bredden, og detaljskuffen står under kartet.

**Altinn 2 vises bare når det bes om.** I standardtilstanden finnes det ingen spor av Altinn 2, verken i API-svar eller i grensesnittet: ingen Altinn 2-tjenester, -roller eller -tilganger, ingen tellere av skjulte elementer, ingen felt som heter `altinn2`, og ingen Altinn 2-referanser i tjenestedetaljene. Med `?alle=1` er `raa` da posten uten Altinn 2-referanser. Det eneste stedet Altinn 2 nevnes, er valget «Vis Altinn 2 (utfases)» i Innstillinger. Når det er slått på (eller lenken har `versjon=2`/`versjon=begge`), vises alt som før, med chipen «Altinn 2 vises» for å slå det av igjen. I API-et er `versjon=3` standard; `versjon=2|begge` eller `a2=1` tar Altinn 2 med. Definisjonen er den samme overalt: en rolle er Altinn 2 når kilden (provider) er «Altinn 2»; en tjeneste er Altinn 2 når typen er MigratedApp, id-en inneholder «migratedcorrespondence» eller tittelen inneholder «migrert fra Altinn 2»; en referanse er Altinn 2 når kilden er Altinn2 eller typen er ServiceCode, ServiceEditionCode eller ServiceEditionVersion. I standardtilstanden skjules også ukjente rollekoder (kilde «Ukjent») som bare finnes fordi Altinn 2-tjenester har regler for dem (i dag «sens»). Lenker som er lagt inn av tjenesteeieren (f.eks. en skjemalenke med `serviceCode=` i adressen) er kildedata og vises uendret. En `versjon`- eller `a2`-parameter i lenken lagres som valg og fjernes deretter fra adressen, så valget kan slås av igjen.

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

Skriptet bruker bare Pythons standardbibliotek (3.10 eller nyere). Det skriver `navigator/data/*.json` og sjekker at alle id-er som det vises til, finnes. Policy-reglene hentes per tjeneste, så en full henting tar noen minutter. Kartlayouten (`kart.json` og `kart-altinn2.json`) bygges til slutt og tar 10–20 sekunder ekstra. Ingenting skrives tilbake til Altinn, og API-et leser bare filer.

**Tester:** Start utviklingsserveren og kjør:

```bash
php navigator/verktoy/test-api.php [basis-URL]
```

Skriptet sjekker status, svarformat, kjente fakta, validering, 405 og 304 i API-et, og at standardsvarene fra alle ruter (alle pakker, roller, eiere og Altinn 3-tjenester med `alle=1`, meta, områder og søk) ikke inneholder «Altinn 2» eller Altinn 2-id-er, mens de samme rutene med `versjon=begge` gir Altinn 2-innhold. Eneste kjente unntak er én Altinn 3-tjeneste (`altinn-broker-test-resource-2`) der tjenesteeierens egen beskrivelse nevner Altinn 2. Ukjente rollekoder som bare finnes på grunn av Altinn 2 (som «sens») skal gi 404 i standardmodus. Det avslutter med kode 0 når alt er grønt.

Datakartet har en røyktest i nettleser (Node og Playwright med Chromium):

```bash
node navigator/verktoy/test-datakart.js [basis-URL] [mappe-for-skjermbilder]
```

Den sjekker tom start, søk, valg av pakke, merkelapp og klikk på en lenke, bytte til liste og tilbake, fargetema, Altinn 2 av og på i Innstillinger (ingen spor når det er av), «Gjelder for», at det ikke finnes noe sektorvalg, at delt lenke gir samme visning, at tekst i kartet ikke overlapper, at konsollen er uten feil, og ytelsen (første tegning under 500 ms etter at dataene er lastet, interaksjoner under 100 ms).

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
