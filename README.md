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
