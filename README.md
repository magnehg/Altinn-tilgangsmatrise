# Altinn-tilgangsmatrise

Oversikt over tilgangspakker, roller og tjenester i Altinn 3, bygd på Altinns åpne API-er, under navnet Navigatøren (logoen «Grønn rute», slagordet «Skaper oversikt over virksomhetens Altinn-tilganger» og bunnteksten om privat initiativ nederst). Siden er én HTML-fil som kjører i nettleseren uten server og uten innlogging.

## Hva siden gjør

- **Tilgangspakker:** alle fullmaktsområder i alfabetisk rekkefølge med ikoner, slik Altinn viser dem. Hvert område kan åpnes og viser pakkene sine i samme rekkefølge som i Altinn. For hver pakke ser du beskrivelse, URN, om den kan delegeres, hvilke roller som gir den og alle tjenestene den gir tilgang til. Du kan søke og filtrere på tjenesteeier.
- **Roller:** alle roller fra Enhetsregisteret, Altinn 3 og Sivilrettsforvaltningen, og hvilke pakker hver rolle gir.
- **Gjelder for:** filter for privatperson eller virksomhet (Altinns gruppetype Person vises som «Privatperson»; verdien i adresser og API er fortsatt `person`), etter Altinns eget skille (gruppetypen på fullmaktsområdet). Det er ingen egen inndeling av virksomheter: alle virksomheter ser alle tilgangspakker for virksomheter, slik Altinn gjør.
- **Utfasede roller og tjenester:** roller og tjenester fra den gamle plattformen (som ble migrert) vises ikke noe sted på siden, heller ikke i tellere, søk og eksport. Gamle valg om å vise dem er fjernet.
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

## Navigatøren (navigator/)

*Skaper oversikt over virksomhetens Altinn-tilganger*

Navigatøren er en egen nettapplikasjon i `navigator/` der du kan bla i hele kjeden fra fullmaktsområde til tilgangspakke, tilgang, tjeneste og tjenesteeier, i begge retninger. Den har søk, rolle- og eiervisning, filter for «Gjelder for» (privatperson eller virksomhet, Altinns eget skille; alle virksomheter ser alle tilgangspakker), og 11 fargetemaer. Siden «Om tjenesten og dataene» (`#/om`) forklarer kildene og behandlingen. Altinn er bare datakilden. Navigatøren er ikke laget av Altinn og ligner ikke Altinns grensesnitt.

**Navn, logo og bunntekst.** Appen heter «Navigatøren» (med stor N og ø) i all tekst: toppfeltet, sidetittelen (`<title>`), Om-siden, feilmeldinger, e-postene fra Egne roller og denne README-en. Logoen er «Grønn rute» (forslag 03A): en N som en rute fra et lyst startpunkt via en grønn skråstrek til en kobbernål som mål, på mørk petrol bunn. Den står som inline SVG i toppfeltet og som `navigator/assets/favicon.svg`, med faste merkefarger (#0b3b3c, #eef5f3, #5fb0a3, #c9822f) i alle fargetemaer. Den gamle oversikten (`index.html` i roten) har samme logo og samme favicon (som data-URI). Delene i SVG-en har klassene `merke-bunn` (petrolfarget bunn), `merke-start` og `merke-startpunkt` (lys startstrek og startprikk), `merke-rute` (grønn skråstrek), `merke-mal` og `merke-malpunkt` (kobbernålens stamme og hode); fargene står i `app.css` og i `index.html`, og testene sjekker at alle seks delene finnes og at ingen klasser fra kompass- eller fjell-logoen er igjen. Slagordet «Skaper oversikt over virksomhetens Altinn-tilganger» står på oversikten, Om-siden, forsiden til Egne roller og i `<meta name="description">`. Nederst på alle sider (også Datakart, Egne roller, lesevisningen via delingslenke, feilsider og «Fant ikke», og i utskrift og PDF/Word-eksport av en rolle) og som siste linje i alle e-poster står: «Navigatøren bruker åpne data fra Altinn, men er et privat initiativ uten tilknytning til Altinn eller Digitaliseringsdirektoratet.» Tekniske navn er uendret: mappa `navigator/`, API-rutene, formatnavnet `datanavigator.egen-rolle.v1`, localStorage-nøklene (`navigator-…`) og miljøvariabelen `DATANAVIGATOR_KONFIG`.

**Datakart (`#/datakart`).** Bryteren «Utforsk | Datakart | Ditt arbeidsområde» øverst bytter mellom listevisningen, Datakart og Egne roller. Datakart har to visninger med en egen bryter: «Klyngeoversikt» og «Hvem eier hva». Klyngeoversikten viser ett fullmaktsområde som et tre: området øverst, gruppene under (delt inn etter «Pakke (Altinn)», «Leverandør» eller «Ressurstype») og tjenestene under gruppen sin, med en pil fra hver gruppe som gir tjenesten. En tjeneste regnes med i en pakke både når pakken har en regel for den og når pakke-API-et bare lister den (`pl` i kartdataene), så tallene er de samme som på pakkesidene. Treet går i full høyde uten egen rulling; er det bredere enn plassen, forminskes det (helst ikke under 70 %, og aldri under 60 %, så boksene er store nok å treffe), og har området mange grupper, brytes de i rader. Et bredere vindu gir aldri mindre tekst. I store områder viser treet et utvalg med noe fra hver gruppe: «+ N flere» åpner pakken eller tjenesteeieren, og for «Uten pakke» og ressurstypene listes alle tjenestene i gruppen under treet (`liste=`). Tab følger treet: en gruppe, tjenestene under den, så neste gruppe. «Hvem eier hva» er et rutenett med fullmaktsområdene som rader og de største tjenesteeierne som kolonner; en celle lister tjenestene og pakkene som gir dem. Adressene er `#/datakart?omrade=<id>[&u=e|y][&merk=pakke:<id>][&liste=<gruppe>]` og `#/datakart?visning=eiere[&celle=<område>~<eier>]`, så lenken kan deles. En lenke til noe som ikke finnes i dataene (for eksempel en gammel lenke eller en rolle uten pakker og tjenester), forklares i en linje over treet. Datakart følger fargetemaet og «Gjelder for», og alt kan nås med tastaturet. Koden ligger i `assets/kart.js` og `assets/kart.css` og lastes først når Datakart åpnes. Kartdataene regnes ut på forhånd av `verktoy/kartlayout.php` (kalles av `bygg-data.php`) til `data/kart.json`, som leveres av `GET /api/kart`. «Gjelder for» filtreres i nettleseren, men en ugyldig verdi gir 400 som på de andre rutene. Det eldre nettverkskartet (tjenestene på faste plasser i temafelt, med skuff, «Velg klynge» og perler på lenkene) er skjult inntil videre og nås bare med `#/datakart?nettverk=1`; parametrene `sektor=`, `versjon=` og `a2=` fra tidligere versjoner ignoreres der.

**«Vis i datakart» i klyngeoversikten.** Nettverkskartet over er skjult inntil videre (`#/datakart?nettverk=1`); `#/datakart` viser klyngeoversikten og «Hvem eier hva». «Vis i datakart» på en pakke, tjeneste, tjenesteeier eller et område åpner området det hører til, med det markert. På en rolle (en Altinn-rolle, eller en av Egne roller med pakkene, også dem de skreddersydde pakkene henter fra) markeres alle rollens pakker: `#/datakart?omrade=<id>&merk=pakke:<a>&merk=pakke:<b>&merk=rolle:<c>&fra=rolle` (`merk=rolle:` står for alle pakkene Altinn-rollen gir). Uten `omrade=` åpnes området med flest av pakkene, og linjen «Rollen har også pakker i: …» over treet lenker til de andre områdene. Gamle lenker med `valgt=` og `x=` virker fortsatt. Kan det lenken ber om ikke vises (en tjeneste uten fullmaktsområde, en rolle uten pakker), står det i en linje over treet.

**Rapporter («Skriv ut og last ned»).** Sidene for tilgangspakke, tjeneste (også enkelttilgang), tjenesteeier og Altinn-rolle, Datakart og Egne roller (én rolle, én skreddersydd pakke eller hele arbeidsområdet) har knappen «Skriv ut og last ned». Den åpner en utskriftsvisning med egen utskrifts-CSS (bare rapporten skrives ut, uten meny og knapper, tabeller med gjentatt overskriftsrad) og «Skriv ut / lagre som PDF», og nedlasting som PDF, Word (.docx), ODT, HTML, Markdown, CSV (UTF-8 med BOM, semikolon) og ODS. Datakart gir i tillegg bildet som PNG og SVG: i klyngeoversikten treet i full størrelse (uten forminskningen på skjermen), i «Hvem eier hva» hele rutenettet med forklaringen, og i nettverkskartet kartet (eller grafen i «Velg klynge»). Rapporten fra klyngeoversikten har gruppene og alle tjenestene i området (gruppe, tjeneste, tjenesteeier, pakker); rapporten fra «Hvem eier hva» har rutenettet som tabeller med rene tall (område × eier med antall, totaler og antall via flere pakker, egne ark i ODS), eierne i kolonnene, det som er samlet i «Andre», og tjenestene i den valgte cellen. Tekstene i disse to rapportene står i `kart.js` (`Oversikt.rapport()`), så de kan redigeres i testutgaven. Alt lages i nettleseren av `assets/rapport.js` uten server og uten eksterne biblioteker: én felles rapportmodell (tittel, ingress, nøkkelfelt, seksjoner med tabeller over tjenester, handlinger, pakker, roller, eiere og kilder), en liten zip-skriver (uten komprimering, med CRC32) for DOCX, ODT og ODS, og en liten PDF-skriver med standardfonten Helvetica (WinAnsi, så æøå virker), sideskift, topptekst og bunntekst. Alle rapporter har bunnteksten og «Data hentet …». Filene heter `navigatoren-<type>-<id>.<ext>`. De eldre eksportene i Egne roller (PDF-utskrift, Word, CSV, JSON og ArchiMate) er beholdt. I testutgaven går nedlastingen via `lastNedFil` i `testutgave/tilkobling.js` (capability downloads, med en vanlig nedlastingslenke som reserve; claude.ai tar ikke imot .odt og .ods, så de bruker alltid reserven). Felles sjekker for testene står i `verktoy/rapport-sjekk.js`.

**Enkelttilganger (`#/enkelttilganger`).** En enkelttilgang (enkeltrettighet) er tilgang til én bestemt tjeneste, gitt enkeltvis i stedet for gjennom en hel tilgangspakke. Tjenester der tjenesteeieren har satt `delegable` i tjenesteregisteret, kan velges og delegeres hver for seg, i tillegg til via pakker og roller. I uttrekket 22.12.2026 gjelder det 1 699 av 1 986 tjenester (1 643 av dem er også `visible`); 287 kan ikke delegeres enkeltvis. `bygg-data.php` legger feltene `enkeltvis` (fra `delegable`) og `synlig` (fra `visible`) på hver tjeneste, og tallet `enkelttilganger` i `meta.json`. Listen «Enkelttilganger» viser tjenestene gruppert per tjenesteeier, med søk, filter på tjenesteeier og valget «Kan / kan ikke delegeres enkeltvis / alle»; filteret står i adressen (`#/enkelttilganger?q=…&eier=…&vis=1|0|alle`). Tjenestesiden og alle tjenestelister viser «Kan delegeres enkeltvis» (merket med ikonet for enkelttilgang, en sirkel med punkt etter tjenesteeieren), toppfeltet og oversikten har tallet «Enkelttilganger» med lenke til listen, Om-siden har et eget avsnitt, og i det skjulte nettverkskartet (`#/datakart?nettverk=1`) markerer valget «Enkelttilganger» i Vis tjenestene med en ring (`s.i` i kartfilene). Altinn bestemmer hva den enkelte faktisk får se og kan delegere; Navigatøren viser alle tjenester og pakker, også dem brukeren selv ikke har tilgang til. I API-et har hver tjeneste feltet `enkeltvis`, `GET /api/enkelttilganger` gir lista gruppert per eier (`q=`, `eier=`, `enkeltvis=1|0|alle`, standard 1), og pakke-, eier-, rolle- og søkerutene tar `enkeltvis=1` (eller `0`) som filter. «Gjelder for» følger her `availableForType` i tjenesteregisteret (Privatperson = PrivatePerson); tjenester der feltet ikke er oppgitt, er med for begge.

**Egne roller (`#/roller`).** Her kan en virksomhet bygge egne roller og skreddersydde tilgangspakker for en type ansatt sitt tjenestelige behov, for eksempel Personalleder og Skoleleder. En rolle er et utvalg av Altinns tilgangspakker, Altinn-roller, skreddersydde pakker og enkelttilganger. Rollen er ikke en teknisk rolle i Altinn, men en liste for den enkelte bruker, som for eksempel kan benyttes ved oppsett av integrasjoner eller manuell tilgangsstyring. Skreddersydde tilgangspakker finnes ikke i Altinn i dag. En skreddersydd pakke lages én gang for arbeidsområdet (fra oversikten over roller eller inne i en rolle) og kan søkes opp og legges til i alle roller; endres den, gjelder det alle roller som bruker den. Tilgangene i en skreddersydd pakke hentes fra Altinns tilgangspakker eller velges som enkelttilganger. Altinn-roller kan ikke velges som kilde, fordi de er utfaset før Navigatøren kommer i drift; eldre pakker med tilganger fra Altinn-roller vises merket «Altinn-rolle (utfases)», og tilgangene kan fjernes eller byttes ut. Ingen tilganger gis eller endres i Altinn. «Samlet tilgang» viser alt en rolle gir, med kilde og overlapp, og kan eksporteres til PDF, Word, CSV og JSON. Rollene og pakkene ligger i et arbeidsområde som lagres som JSON-filer på serveren (`api/roller.php`). Innlogging skjer uten passord: du skriver e-postadressen din og får en engangslenke (30 minutter). Delingslenken til et arbeidsområde gir bare lesetilgang; endringer krever at du er redaktør og logger inn med din egen e-post, og eieren inviterer redaktører. Alle endringer føres i en endringslogg.

*Personopplysninger.* Egne roller er den eneste delen av Navigatøren som behandler personopplysninger. E-postadressen til hver redaktør lagres i en egen kontofil i lagringsmappa (`kontoer/<HMAC av e-post>.json`), og ingen andre steder: i arbeidsområdet og endringsloggen står bare en intern id og en maskert adresse (for eksempel `k***@kommune.no`), og den maskerte adressen vises bare for redaktører. Adressen brukes bare til innloggingslenker, invitasjoner og varsel før sletting, og slettes når brukeren velger «Fjern min e-postadresse». Den skrives ikke i serverens feillogg (adresser i SMTP-feil erstattes med `[e-post]`). Fritekstfeltene har hjelpetekst om ikke å skrive personopplysninger, og «ansvarlig» skal være en funksjon eller stilling, ikke et navn. Navnet på et arbeidsområde står i invitasjoner uten lenker og domenenavn, og ikke i emnefeltet.

*Lagringstid.* Arbeidsområdet lagres så lenge det er i bruk. Er det ikke åpnet på 24 måneder, varsles redaktørene, og det slettes 30 dager etter. Endringsloggen beholdes i 12 måneder. Brukte og utløpte innloggingslenker slettes etter 24 timer, invitasjoner virker i 7 dager og fjernes 30 dager etter utløp, og en innlogging i nettleseren utløper etter 12 måneder uten bruk. Det samme står på Om-siden (`#/om/egne-roller` og `#/om/personvern`).

*Lagring og konfig.* Egne roller trenger en skrivbar lagringsmappe og en konfigfil. Kopier `navigator/konfig/roller.php.eksempel` til `navigator/konfig/roller.php` (eller pek miljøvariabelen `DATANAVIGATOR_KONFIG` til en fil utenfor webroten) og sett `lagring` (en mappe utenfor webroten, for eksempel `/var/lib/datanavigator`, eiet av webserverbrukeren med rettighet 0700), `basisUrl` (med `https://`), `epost` (`smtp` med `tls` eller `ssl`, eller `mail`) og eventuelt `hemmelighet`. Begge ligger i `.gitignore`. Mappa får undermappene `kontoer/`, `arbeidsomrader/`, `logg/`, `nokler/`, `lenker/` og `grenser/`, og fila `.hemmelighet` hvis ingen hemmelighet er satt i konfig. Ta sikkerhetskopi av hele mappa; byttes hemmeligheten, slutter alle delingslenker å virke. Utsending av lenker er rate-begrenset per adresse, per IP-adresse, per arbeidsområde og per redaktør (`grenser` i konfig).

*Utrygt oppsett nektes.* Utenfor utviklingsserveren (`php -S`) svarer API-et for Egne roller `503` med en forklaring hvis `konfig/roller.php` mangler, hvis e-post står i logg-modus, hvis `basisUrl` ikke begynner med `https://`, hvis lagringsmappa ligger inne i `navigator/`, eller hvis SMTP er satt opp uten kryptering mot en annen vert enn `localhost` (eller med brukernavn og passord). Resten av Navigatøren virker som før. For lokal utvikling på Apache kan `'utvikling' => true` settes i konfig; det skal aldri brukes i drift.

**Drift av Egne roller.** Det er gjort en risiko- og sårbarhetsanalyse (ROS) av lagringen: [ROS-analyse: Navigatøren med egne roller på webhotell](https://claude.ai/artifact/9Y88gJYtoL7zCmMfM1bPZ6). Den konkluderer med at et delt webhotell kan brukes bare hvis alle de åtte vilkårene under er oppfylt før drift. Blir rollelistene lest direkte inn i en integrasjon som tildeler tilganger i Altinn, bør løsningen i stedet driftes av kommunen, med innlogging via Entra ID eller ID-porten. Sjekkliste for driftsansvarlig:

- [ ] 1. Databehandleravtale med webhotellet og e-posttjenesten. Lagring og backup skal skje i EØS, og backupregimet og slettetidene skal stå i avtalen.
- [ ] 2. Tofaktor på kontrollpanelet, bare SFTP, unike passord i kommunens passordhvelv og færrest mulig med tilgang.
- [ ] 3. PHP kjører som kontoens egen bruker (PHP-FPM eller tilsvarende), med en støttet PHP-versjon.
- [ ] 4. Lagringsmappa ligger utenfor webroot. Det testes etter hver utrulling at den ikke kan hentes over HTTP (for eksempel at `https://<vert>/lagring/.hemmelighet` og `https://<vert>/konfig/roller.php` ikke gir innhold). API-et nekter å kjøre hvis lagringen ligger inne i `navigator/`.
- [ ] 5. Bare HTTPS, med HSTS og overvåking av sertifikatet. Se `navigator/apache-vhost.conf.eksempel` (port 80 sender videre til 443, HSTS i ett år); `basisUrl` må begynne med `https://`, og SMTP må bruke `tls` eller `ssl`.
- [ ] 6. SPF, DKIM og DMARC på domenet som sender innloggingslenker.
- [ ] 7. Hver bruker har sin egen innlogging, og alle endringer logges med hvem og når. Delingslenken gir bare lesetilgang. (Dette er bygd inn i løsningen: redaktører med egen e-postinnlogging, endringslogg og delingslenke med lesetilgang.)
- [ ] 8. Kommunens rutine sier at to personer kontrollerer en rolleliste mot tjenestelig behov før tilganger tildeles i Altinn.

**Utfasede roller og tjenester er tatt ut.** Roller og tjenester fra den gamle plattformen er ikke med i dataene i det hele tatt: `bygg-data.php` tar dem ikke med, og ingen post har et felt som skiller gammelt fra nytt. Det finnes derfor ingen bryter, chip, teller, merknad eller forklaring om dem, verken i grensesnittet, i API-et eller i testutgaven. Definisjonen (i `verktoy/bygg-data-lib.php`): en tjeneste er utfaset når ressurstypen er MigratedApp, id-en inneholder «migratedcorrespondence» eller tittelen sier at den er migrert; en rolle er utfaset når kilden (provider) er den gamle plattformen; en referanse i tjenestedetaljene tas bort når den peker til en gammel tjenestekode (ServiceCode, ServiceEditionCode, ServiceEditionVersion). Ukjente rollekoder (kilde «Ukjent») som bare fantes fordi utfasede tjenester hadde regler for dem (som «sens»), er også tatt ut. Id-ene som er tatt ut, står i `data/fjernede.json` (42 roller og 1 378 tjenester i uttrekket 22.12.2026), og API-et gir 404 for dem. Lenker som er lagt inn av tjenesteeieren (f.eks. en skjemalenke med `serviceCode=` i adressen) og tjenesteeierens egne beskrivelser er kildedata og vises uendret; eneste kjente tilfelle er Altinn 3-tjenesten `altinn-broker-test-resource-2`, der beskrivelsen nevner overgangsløsningen. Parametrene `versjon=` og `a2=` i eldre lenker og API-kall ignoreres (lenkene virker fortsatt), og nettleseren fjerner dem fra adressen og sletter de gamle valgene i localStorage (`navigator-versjon`, `navigator-a2`).

*Eldre lagrede valg i Egne roller.* Roller og skreddersydde pakker som ble lagret før de utfasede rollene og tjenestene ble tatt ut, kan ha slike valg (en utfaset Altinn-rolle, en utfaset tjeneste som enkelttilgang, eller en tilgang i en pakke fra en utfaset tjeneste eller rolle). En skreddersydd pakke der alle tilgangene var utfasede, blir tom og fjernes på samme måte, også fra rollene som brukte den. De fjernes stille: de vises ikke i noen form (rollen, pakken, oppslagene, samlet tilgang, eksport, tallene og endringsloggen), de gir ingen feil, og de er borte fra lagringen etter neste lagring. Et eldre klientkall som sender dem, får 200, og de lagres ikke. `api/roller.php` og testutgaven (`testutgave/roller-lokal.js`) gjør det likt, med `data/fjernede.json` som liste.

**Krav:** Apache 2.4 med `mod_rewrite` (`mod_headers` og `mod_deflate` er valgfrie for resten av Navigatøren, men `mod_headers` og `mod_ssl` trengs for HSTS og HTTPS) og PHP 8.1 eller nyere (mod_php eller PHP-FPM) med `curl`, `json` og `mbstring`. Det trengs ingen database og ingen Python på serveren (`oppdater-data.py` i roten gjelder bare den gamle oversikten og kjøres lokalt): API-et (`api/index.php`) leser flate JSON-filer i `navigator/data/`. Egne roller skriver i tillegg JSON-filer i en egen skrivbar lagringsmappe utenfor webroten og trenger `konfig/roller.php` og en e-posttjeneste (se «Egne roller» og «Drift av Egne roller» over). Tjenesten skal bare tilbys over HTTPS, fordi innloggingsnøkler, delingslenker og engangslenker ellers går i klartekst. APCu brukes hvis det er installert.

**Oppsett:** Pek en virtuell vert eller en undermappe mot `navigator/`. Se `navigator/apache-vhost.conf.eksempel` og kjør `a2enmod rewrite headers`. `navigator/.htaccess` sender `/api/*` til `api/index.php` og stenger `verktoy/`, `data/`, `lagring/` og `konfig/` for nettet. `verktoy/`, `data/` og `konfig/` har i tillegg hver sin `.htaccess` med `Require all denied`, så de er stengt også uten `mod_rewrite`, og testskriptene i `verktoy/` nekter å kjøre utenfor kommandolinjen. Derfor må `AllowOverride All` være på. Bruker du nginx eller `AllowOverride None`, må de samme sperrene og omskrivingen settes opp i serverkonfigurasjonen (se nginx-eksemplet under «Oppdatere dataene»).

**Utvikling:** Kjør dette fra roten av repoet:

```bash
php -S 127.0.0.1:8765 -t navigator navigator/router.php
```

Åpne deretter http://127.0.0.1:8765/. `router.php` gjør det samme som `.htaccess` og skal bare brukes til utvikling.

**Oppdatere dataene:** Datahentingen er skrevet i PHP, så serveren trenger bare PHP (ingen Python). Fra kommandolinjen:

```bash
php navigator/verktoy/bygg-data.php                                     # hent alt på nytt fra platform.altinn.no
php navigator/verktoy/bygg-data.php --fra-mappe <mappe> --altinn-data altinn-data.js   # bygg fra lagrede filer
php navigator/verktoy/bygg-data.php --ut /tmp/nye-data --lagre-kilder /tmp/raadata    # annen utmappe, og lagre rådata
```

Skriptet krever PHP 8.1 eller nyere med `curl`, `json` og `mbstring` (ingen Composer, ingen andre utvidelser) og `memory_limit` på minst 256M (se under). Det henter med 10 samtidige kall (samme tidsavbrudd, antall forsøk og User-Agent som før, og i tillegg høyst 300 sekunder per kall), skriver `navigator/data/*.json` og sjekker at alle id-er som det vises til, finnes. En full henting gjør rundt 3 500 kall mot Altinn og tar et par minutter. Selve sammenstillingen og kartlayouten (`kart.json`) tar 5–8 sekunder og bruker opptil rundt 160 MB minne. Ingenting skrives tilbake til Altinn. Kjernen ligger i `verktoy/bygg-data-lib.php`, kartlayouten i `verktoy/kartlayout.php` og etterligningen av Python i `verktoy/py-kompat.php`. Filene blir byte for byte de samme som fra den tidligere Python-utgaven: tall og omriss i kartet regnes med de samme flyttallsoperasjonene, inkludert `fma`, `math.dist`, bankers avrunding og rekkefølgen i Pythons sett, og JSON, `html.unescape`, `str.lower` (også gresk sluttsigma på PHP 8.1/8.2), objekter med nøklene `"0"`, `"1"` … og heltall større enn 64 bit behandles som i Python.

Hentingen er alt-eller-ingenting: feiler et kall for godt (nettfeil, tidsavbrudd, 5xx, eller 429 etter at `Retry-After` er fulgt), stopper skriptet med kode 1 og skriver ingenting, i stedet for å lagre data med hull. «Finnes ikke» (404) er derimot et gyldig svar, for eksempel for de rundt 126 tjenestene som ikke har policy-regler. Bare én kjøring kan skrive til samme mappe om gangen (lås på mappen, felles med oppdateringssiden), og filene skrives først til en ny mappe og flyttes på plass etterpå, med `meta.json` sist; feiler en flytting, legges de gamle filene tilbake. Utgangskodene er 0 (ferdig), 1 (feil, med én linje på stderr) og 2 (feil i argumentene).

**Drift: automatisk oppdatering uten cron.** Serveren har ikke egen cron. En ekstern tjeneste (en overvåkingstjeneste, en annen server med cron eller lignende) kaller i stedet oppdateringssiden med jevne mellomrom:

```
https://<vert>/api/oppdater?nokkel=<hemmelig nøkkel>
```

1. Lag en nøkkel, for eksempel med `php -r 'echo bin2hex(random_bytes(32)), "\n";'`, og legg den i `konfig/roller.php` (samme konfigfil som Egne roller, utenfor git; eller fila i `DATANAVIGATOR_KONFIG`) under `'oppdatering' => ['nokkel' => '…', 'minsteAvstand' => 21600, 'ventEtterFeil' => 1800, 'maksFall' => 0.3]`. Se `konfig/roller.php.eksempel`. Uten nøkkel, eller med under 32 tegn, er siden stengt.
2. Sett opp den eksterne tjenesten til å kalle adressen over med GET (eller POST), for eksempel **hver time**. Kan tjenesten sende egne hoder, er det bedre å sende nøkkelen i hodet `X-Oppdater-Nokkel: <nøkkel>` (eller `Authorization: Bearer <nøkkel>`) og kalle `https://<vert>/api/oppdater` uten nøkkel i adressen, siden adresser havner i tilgangslogger. Sett tidsavbruddet hos tjenesten til minst 10 sekunder.
3. Siden henter bare på nytt når forrige vellykkede henting er eldre enn `minsteAvstand` (standard 6 timer), så hyppige kall gjør ingenting. Etter en feilet henting ventes det `ventEtterFeil` (standard 30 minutter) før neste forsøk. Med kall hver time blir dataene altså oppdatert omtrent hver 6. time.

Svarene kommer på under ett sekund, og hentingen fortsetter i bakgrunnen etter at svaret er sendt:

| Svar | Betyr |
|---|---|
| `202 {"status":"startet"}` | En ny henting er startet. |
| `200 {"status":"kjører allerede"}` | En henting pågår (fillås), og ingenting nytt startes. |
| `200 {"status":"ikke nødvendig ennå"}` | Minsteavstanden er ikke gått. Svaret har også `nesteTidligst`. |
| `403 {"feil":"Ingen tilgang."}` | Nøkkelen mangler eller er feil, eller ingen nøkkel er satt. Svaret er det samme i alle tilfellene. |

`https://<vert>/api/oppdater?status=1` (med nøkkel) viser siste kjøring: start, slutt, varighet i sekunder, om den lyktes, antall og når neste henting tidligst kan starte, og `henger: true` hvis en kjøring har pågått lenger enn `hengerEtter` (standard 1 time). Ble forrige kjøring drept uten å skrive sluttstatus (f.eks. av tidsavbrudd i PHP-FPM), vises den som feilet. `?tving=1` (med nøkkel) starter en ny henting selv om minsteavstanden ikke er gått, men aldri to samtidig. Overvåkingen kan gjerne kalle status-adressen og varsle hvis `lyktes` er `false`, hvis `henger` er `true`, eller hvis `sisteVellykkede` er eldre enn et døgn.

Slik skrives dataene: en henting der noe feilet, avvises før noe skrives (se over). Det samme gjør nye data der antall tjenester, tilganger, pakker, roller, områder, eiere eller enkelttilganger har falt mer enn `maksFall` (standard 30 %) mot de gjeldende dataene; er nedgangen riktig, kjør `bygg-data.php` på kommandolinjen én gang, eller sett `maksFall` høyere. Ellers skrives filene til en ny versjonsmappe, `data/.v-<tid>-…`, og pekerfila `data/.aktiv` byttes med én `rename`. API-et leser pekeren én gang per forespørsel, så det ser enten hele det gamle eller hele det nye datasettet, aldri en blanding. Gjeldende og forrige versjon beholdes, eldre slettes, og halvferdige mapper fra avbrutte kjøringer ryddes ved neste kjøring. Etter en vellykket henting tømmes API-ets hurtigbuffer (`data/.cache/` og APCu i samme PHP-prosessgruppe). Låsfila (`oppdatering.laas`), statusen (`oppdatering-status.json`) og loggen (`logg/oppdatering.logg`, med start, fremdrift, slutt og feil, og ved feil også `memory_limit` og minnetoppen) ligger i lagringsmappa, som skal være utenfor webroten. Selve oppdateringssiden ligger i `api/oppdater.php`. Den lastes av `api/index.php` og kan ikke kalles direkte.

Så lenge `data/.aktiv` finnes, gjelder versjonsmappa, ikke filene rett i `data/` (de i git). Har du lagt inn nye datafiler med `git pull` og vil bruke dem, slett `data/.aktiv` (eller vent til neste henting). Kjører du `bygg-data.php` mot `data/` mens pekeren finnes, skrives også det som en ny versjon.

Krav til webserveren, så bakgrunnsjobben får gå ferdig:

- *PHP-FPM* (anbefalt): svaret avsluttes med `fastcgi_finish_request()`. `request_terminate_timeout` i FPM-poolen må være `0` eller minst `600`, ellers drepes jobben. `max_execution_time` overstyres av skriptet.
- *Minne:* jobben bruker opptil rundt 160 MB. `memory_limit` må være minst **256M**. Skriptet hever den selv til 512M når den er lavere og `ini_set` er tillatt, men er grensen låst lavere (f.eks. `php_admin_value[memory_limit] = 128M` i FPM-poolen eller Apache, eller `ini_set` i `disable_functions`), stopper bygget med en tydelig melding i loggen i stedet for å gå tom underveis. Sett i så fall `php_admin_value[memory_limit] = 512M` for poolen.
- *mod_php*: svaret sendes med `Content-Length` og `Connection: close`, og jobben fortsetter med `ignore_user_abort`. `mod_deflate` må ikke komprimere svaret, for da holdes det tilbake til jobben er ferdig. `navigator/.htaccess` slår det av for `/api/oppdater` (`no-gzip`).
- *mod_fcgid*: `FcgidIOTimeout` og `FcgidBusyTimeout` må være høyere enn hentingen tar (sett minst 600).
- Serveren må kunne nå `platform.altinn.no` og `altinncdn.no` (ikonene) over HTTPS.

Har serveren likevel cron (eller den eksterne serveren har det), går det an å bruke den direkte:

```cron
# Ekstern server: kall oppdateringssiden hver time (nøkkel i hodet, ikke i adressen)
17 * * * * curl -fsS -m 30 -H 'X-Oppdater-Nokkel: <nøkkel>' https://<vert>/api/oppdater >/dev/null
# Eller på selve serveren, uten oppdateringssiden: bygg direkte med PHP to ganger i døgnet
23 4,16 * * * cd /var/www/navigator && php navigator/verktoy/bygg-data.php >>/var/log/navigator-bygg.logg 2>&1
```

Kommandolinjen og oppdateringssiden bruker samme lås på `data/`, så de kan ikke skrive samtidig; den som kommer sist, stopper med en melding (kode 1) eller svarer «kjører allerede». Kjør cron-jobben som samme bruker som webserveren, så filene får riktig eier.

**nginx i stedet for Apache.** `.htaccess` virker ikke med nginx, så sperringene og omskrivingen må stå i serverblokken. Eksempel med PHP-FPM:

```nginx
server {
    listen 443 ssl;
    server_name navigator.eksempel.no;
    root /var/www/navigator/navigator;
    index index.html;
    add_header Strict-Transport-Security "max-age=31536000" always;
    add_header X-Content-Type-Options "nosniff" always;

    # Verktøy (og testene), data (med data/.cache, data/.aktiv og versjonsmappene), lagring, konfig, skjulte filer
    # og logger skal aldri kunne hentes eller kjøres.
    location ~ ^/(verktoy|data|lagring|konfig)(/|$) { return 403; }
    location ~ /\.                                  { return 403; }
    location ~ \.(py|md|ser|tmp|eksempel|logg)$     { return 403; }

    # Alt under /api går til api/index.php (også /api/oppdater). Ingen andre PHP-filer kjøres.
    location ~ ^/api(/|$) {
        include fastcgi_params;
        fastcgi_pass unix:/run/php/php8.3-fpm.sock;
        fastcgi_param SCRIPT_FILENAME $document_root/api/index.php;
        fastcgi_param SCRIPT_NAME /api/index.php;
        fastcgi_param PATH_INFO $uri;
        gzip off;                  # gjelder også /api/oppdater; slå gjerne på for resten med en egen location
    }
    location ~ \.php$ { return 403; }

    location / { try_files $uri $uri/ =404; }
}
```

Lagringsmappa (med lås, status og logg) skal ligge utenfor `root`, for eksempel `/var/lib/datanavigator`. Med nginx gjelder kravet til `request_terminate_timeout` i PHP-FPM over. `fastcgi_read_timeout` trenger ikke økes, fordi svaret kommer med en gang.

**Tester:** Start utviklingsserveren og kjør:

```bash
php navigator/verktoy/test-api.php [basis-URL]
```

Skriptet sjekker status, svarformat, kjente fakta, validering, 405 og 304 i API-et, og at svarene fra alle ruter (alle pakker, roller, eiere og tjenester med `alle=1`, meta, områder og søk) ikke inneholder utfasede roller eller tjenester, at ingen datafil har dem (eneste kjente unntak er tjenesteeierens egen beskrivelse av Altinn 3-tjenesten `altinn-broker-test-resource-2`), at id-ene i `data/fjernede.json` gir 404 (også med de gamle parametrene), og at `versjon=` og `a2=` ikke endrer noe svar. Det sjekker også enkelttilgangene: tallene (1 699 av 1 986, 287 som ikke kan, 1 643 også synlige), `/api/enkelttilganger` med alle filtre og ugyldige verdier, feltet `enkeltvis` og filteret `enkeltvis=1|0` på pakke, eier, rolle og søk, `for=` etter `availableForType`, og «Privatperson» i søketreff og feltet «Gjelder for». Det avslutter med kode 0 når alt er grønt.

Datahentingen og oppdateringssiden har egne tester, som ikke trenger nett eller Python: `php navigator/verktoy/test-bygg-data.php <rådatamappe> [altinn-data.js] [port]` (standard port 8865). De sjekker etterligningen av Python (flyttall, avrunding, `fma`, `math.dist`, hash og settrekkefølge, JSON med `{"0": …}` og store heltall, `html.unescape`, sluttsigma og datoer), skrivingen (versjonsmappe og peker, tilbakerulling når en fil ikke kan flyttes), avvisning ved stort fall og ved kall som feiler, låsen og utgangskodene. Så bygger de fra de lagrede rådataene og sammenligner alle filene byte for byte med de innsjekkede `navigator/data/*.json` (eneste lovlige avvik er `meta.generert`). Deretter starter de en egen utviklingsserver med fire arbeidere på en midlertidig kopi av `navigator/`, med testkonfig der hentingen leser rådatamappa i stedet for nettet (`testFraMappe` og `testAltinnData` i seksjonen `oppdatering`). Der sjekkes feil og manglende nøkkel (403), riktig nøkkel (202 på under ett sekund), samtidig kall («kjører allerede», også fra kommandolinjen), status, at dataene blir byte-like med fasit, at hurtigbufferen tømmes, minsteavstanden, en feilet henting og en avvist henting (de gamle dataene og pekeren står urørt), en drept kjøring i status og sperringene. Uten rådatamappe kjøres bare enhetstestene.

Egne roller har egne tester som starter sin egen utviklingsserver med midlertidig lagring og e-post i logg-modus: `php navigator/verktoy/test-roller.php [port]` (API, innlogging, deling, redaktører, validering, rate-begrensning, sperret lagring, at utrygt driftsoppsett nektes, at utfasede valg i eldre lagrede roller og pakker fjernes stille, og at alle e-poster heter «Navigatøren» og har bunnteksten som siste linje) og `node navigator/verktoy/test-roller.js [port] [mappe-for-skjermbilder]` (skjermene i nettleser, også at Innstillinger ikke har noe valg for utfasede roller og tjenester, at utfasede valg i en eldre lagret rolle eller pakke ikke vises og er borte etter neste lagring, at søkene i rolleoversikten, «Legg til eksisterende», Altinn-roller, enkelttilganger og pakkens tjenester ikke treffer utfasede roller og tjenester, og navn, logo, sidetittel og bunntekst på alle rolle-ruter). `test-api.php` sjekker i tillegg navn, logoen «Grønn rute», favicon, slagord og bunntekst i `index.html`, og at det gamle navnet (eller «Navigatøren» skrevet med liten n eller uten ø) ikke står i tekstene; `test-datakart.js` sjekker navn, logo, favicon, sidetittel og bunntekst på alle ruter i nettleseren (også «Fant ikke»), slagordet på oversikten og Om-siden, og den gamle oversikten.

Datakartet har en røyktest i nettleser (Node og Playwright med Chromium):

```bash
node navigator/verktoy/test-datakart.js [basis-URL] [mappe-for-skjermbilder]
```

Den sjekker tom start, søk, valg av pakke, merkelapp og klikk på en lenke, bytte til liste og tilbake, fargetema, at det ikke finnes noe valg, chip eller felt for utfasede roller og tjenester (og at gamle `versjon=`/`a2=` i adressen og localStorage ryddes bort), «Gjelder for» (som heter «Privatperson», ikke «Person»), at det ikke finnes noe sektorvalg, enkelttilganger (valget «Enkelttilganger» i Vis gir ringer og antall i skuffen, listen `#/enkelttilganger` med søk, filtre og adresse, tallet i toppfeltet og på oversikten, tjenestesiden og Om-siden), at delt lenke gir samme visning, at tekst i kartet ikke overlapper, at konsollen er uten feil, og ytelsen (første tegning under 500 ms etter at dataene er lastet, interaksjoner under 100 ms).

**Tilgjengelighet (WCAG 2.1 AA):** `test-datakart.js`, `test-roller.js` og `test-testutgave.js` kjører en automatisk tilgjengelighetssjekk (`navigator/verktoy/tilgjengelighet.js`): `test-datakart.js` på alle ruter i lyst (Petrol) og mørkt (Kontrollrom) tema, med Innstillinger, søkeforslag, utskriftsvisningen og klyngegrafen åpne, og klyngeoversikten og «Hvem eier hva» i alle de 11 temaene i `temaer.css` (der måles også tallene i cellene mot 4,5:1 og det oransje hjørnet, søylene, kantene, pilene og fokusmarkeringen mot 3:1), pluss tastatur (hopp-lenken, synlig fokus, Escape), fokus etter rutebytte, reflow på 320 og 640 px og `prefers-reduced-motion`; de to andre på hvert skjermbildepunkt i Egne roller og testutgaven. Sjekken bruker [axe-core](https://github.com/dequelabs/axe-core) når miljøvariabelen `AXE_CORE` peker på `axe.min.js` (installer den utenfor repoet, for eksempel `npm i axe-core` i en egen mappe; axe-core har lisensen MPL-2.0 og ligger derfor ikke i repoet, og den hentes aldri fra nettet under testen):

```bash
AXE_CORE=/sti/til/node_modules/axe-core/axe.min.js node navigator/verktoy/test-datakart.js
```

Uten `AXE_CORE` kjøres bare de egne sjekkene: kontrast for all synlig tekst (også utenfor vinduet), navn og etiketter, synlig tekst først i navnet, overskrifter, landemerket `main`, unike id-er og alternativtekst. To kjente axe-funn er vurdert som ikke-brudd og unntatt: søkeforslagene (`#sok-panel`) kan rulles uten å kunne få fokus, men er en combobox-liste som betjenes med piltastene fra søkefeltet; og tjenesteboksene i klyngegrafen viser lange navn delt med bindestrek eller kuttet med «…», mens navnet til skjermlesere og talestyring har hele tjenestenavnet først.

**Mobil og nettbrett:** `test-datakart.js`, `test-roller.js` og `test-testutgave.js` kjører også en mobilsjekk (`navigator/verktoy/mobil.js`) med Playwright-enhetene iPhone 13 (390 px) og iPad Mini (768 px) i lyst og mørkt tema, og en smal telefon på 360 px: alle ruter i Utforsk og Datakart med Innstillinger, søkeforslag, områdemenyen og utskriftsvisningen åpne, Egne roller innlogget (arbeidsområde, rolle, samlet tilgang, skreddersydd pakke, logg, innstillinger, rapport og bekreftelse) og testutgaven med banneret og eksempelarbeidsområdet. Sjekken krever at siden ikke ruller vannrett, at ingenting går ut over skjermkanten (brede tabeller ligger i egen rullboks), at ingen tekst ligger oppå annen tekst, og at knapper, faner, brikker og skjemafelt har minst 44 × 44 px trykkflate på berøringsskjerm (`pointer: coarse`). Unntatt er lenker i løpende tekst og i tabellceller, punktene i Datakart (de har en usynlig trykkflate på 44 × 44 px rundt tegningen) og boksene i klyngegrafen. `test-datakart.js` prøver i tillegg Datakart med berøring: zoom, et trykk like ved et tjenestepunkt og skuffen.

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

---

Navigatøren er et privat initiativ uten tilknytning til Altinn eller Digitaliseringsdirektoratet.
