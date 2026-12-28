# Installere og drifte tilganger.no

Denne veiledningen gjelder en vanlig Linux-server (LAMP) med Apache eller nginx. Den er prøvd på Ubuntu 24.04 med Apache 2.4.58 (mod_php, og med PHP-FPM 8.3) og med nginx 1.24 og PHP-FPM 8.3, alle med HTTPS.

## Raskest: installasjonsskriptet

På en server med Ubuntu eller Debian der Apache med mod_php (PHP 8.1 eller nyere) allerede kjører, gjør `navigator/verktoy/installer-server.sh` det avsnitt 1–12 beskriver: pakkene og Apache-modulene, driftsbrukeren `deploy` med deploy key, den første utgaven i `/var/www/navigator` med automatisk oppdatering fra GitHub, konfigen med nye hemmeligheter, vhosten med HTTPS (Let's Encrypt med certbot, eller et sertifikat du har), sudoers-regelen og cron for utrulleren, første datahenting og en sluttsjekk med ✔/✘. Det spør om domene, e-post til Let's Encrypt, SMTP (kan fylles inn senere), avsender, gren og repo, og stopper to ganger for det du gjør i GitHub: deploy key og webhook.

Last ned skriptet til en mappe bare du kan skrive i (ikke `/tmp`, der en annen bruker kunne bytte ut fila mellom gjennomlesingen og kjøringen), les det, og kjør akkurat den fila. Vil du være sikker på hvilken utgave du får, bytter du `main` i adressen med commit-en du har sett gjennom på GitHub (hele sha-en):

```bash
mkdir -p -m 0700 ~/navigatoren-installasjon && cd ~/navigatoren-installasjon
curl -fsSLO https://raw.githubusercontent.com/magnehg/Altinn-tilgangsmatrise/main/navigator/verktoy/installer-server.sh
less installer-server.sh                      # les gjennom før du kjører det som root
sudo bash installer-server.sh                 # --hjelp viser alle valgene
sudo cat /root/navigatoren-oppsett.txt        # hemmelighetene: legg dem i passordhvelvet …
sudo shred -u /root/navigatoren-oppsett.txt   # … og slett fila
```

Kjør det i en terminal (over SSH: `ssh -t`). Uten terminal stopper skriptet før det endrer noe, med mindre du bruker `--ikke-interaktiv` og gir svarene som valg.

Før du starter: DNS for domenet peker på serveren, port 80 og 443 er åpne inn (Let's Encrypt og webhooken fra GitHub), og serveren når `github.com` på port 22 (SSH) og `platform.altinn.no` og `altinncdn.no` på 443. Med Let's Encrypt sjekker skriptet at domenet finnes i DNS før det setter opp noe.

Skriptet kan kjøres på nytt etter en feil, eller for å legge inn SMTP senere (`--smtp-vert …`): det som er gjort, blir stående, og hemmelighetene beholdes. Svarene fra forrige gang er standardverdiene, også sertifikatet: et eget sertifikat som står i vhosten, brukes videre. Ble domenet feil, byttes det med `--domene <riktig> --bytt-domene` (eller ved å svare ja når skriptet spør); da skrives `adresse` i `utrulling.php`, `basisUrl` i `roller.php` og vhosten om, etter at sertifikatet for det nye domenet finnes. Feiler certbot, legges vhosten tilbake slik den var.

Andre nettsteder: vhosten er en egen fil (`datanavigator.conf`), og PHP-innstillingene tilganger.no trenger (`memory_limit` og `serialize_precision`), står bare i den, som `php_admin_value`. Feiler `apachectl configtest` med den nye vhosten, legges den gamle tilbake. Dette gjelder hele Apache: modulene `rewrite`, `headers`, `ssl` og `alias` slås på hvis de er av (de endrer ikke andre nettsteder før de selv bruker dem, men `ssl` gir Apache `Listen 443`; lytter en annen tjener allerede på 443, stopper skriptet før det endrer noe), og `ServerTokens Prod` (avsnitt 3, med en kopi av den gamle `security.conf` i `/var/backups/navigatoren`). `mod_deflate` slås ikke på, fordi den ville komprimert svarene til alle nettstedene.

Driftsbrukeren `deploy` lages hvis den ikke finnes. Finnes den fra før, må den være en ren driftsbruker (skallet `nologin`, ingen andre grupper, ingen andre sudo-regler, egen hjemmemappe); ellers stopper skriptet uten å endre den, fordi den kjører kode fra GitHub hvert minutt. Alt i hjemmemappa til `deploy` gjøres som `deploy`, og root kjører aldri `roller.php` (den ligger i en mappe `deploy` eier); den leses av `www-data`.

Alle svarene kan gis som valg eller miljøvariabler, også for en kjøring uten spørsmål (`--ikke-interaktiv`). Loggen, uten hemmeligheter, er `/var/log/navigatoren-installasjon.log`. Sluttsjekken logger inn på SMTP-tjeneren og prøver avsenderadressen (uten å sende e-post). Når SMTP eller avsenderen endres, legges en kopi av den gamle `roller.php` i `/var/backups/navigatoren` (bare root, de tre siste); kopiene har hemmelighetene, så slett dem når du ikke trenger dem. Den eksterne pingen (avsnitt 7) settes opp på den andre serveren; skriptet skriver ut crontab-linjene. Med PHP-FPM eller nginx følger du avsnittene under.

`sudo bash navigator/verktoy/test-installer.sh --ja-slett-testoppsettet` prøver skriptet fra rent oppsett, også ny kjøring, feil og forsøk på å misbruke driftsbrukeren, og kjører `test-api.php` og `test-drift.js` mot resultatet. Testen sletter oppsettet til tilganger.no og trenger root og apt, så den kjøres bare i en container eller på en testmaskin, ikke i GitHub Actions (der sjekkes skriptet med `shellcheck`). `sudo bash navigator/verktoy/test-installer.sh --rydd` fjerner testoppsettet.

Kommandoene står i den rekkefølgen de kjøres. Der ikke noe annet står, kjøres de fra rota av git-utsjekken, `/var/www/altinn-tilgangsmatrise` (der `navigator/` ligger). Med automatisk oppdatering fra GitHub (avsnitt 12) er rota i stedet `/var/www/navigator/current`, og webroten er `/var/www/navigator/current/navigator`. Avsnitt 2 til 11 beskriver en vanlig git-utsjekk; avsnitt 12 sier hva som er annerledes. `node navigator/verktoy/test-drift.js` sjekker at oppsettet er riktig (se «Sjekk etter hver utrulling»). Bakgrunnen for valgene står i README, særlig i «Drift av Ditt arbeidsområde» (med driftssjekklista) og «Oppdatere dataene».

Kort om hvordan tilganger.no kjører:

- **Siden** (`index.html`, `assets/`) er statiske filer. Webserveren leverer dem som de er.
- **API-et** er én PHP-fil, `api/index.php`. Alt under `/api/` går dit. Ingen andre PHP-filer skal kunne kjøres over HTTP.
- **Dataene** er flate JSON-filer i `navigator/data/`. Det trengs ingen database. Etter første henting ligger de i en versjonsmappe `data/.v-…`, og pekerfila `data/.aktiv` sier hvilken versjon som gjelder.
- **Ditt arbeidsområde** (tidligere «Egne roller») lagrer arbeidsområder, kontoer og lenker som JSON-filer i en egen *lagringsmappe utenfor webroten*. Innlogging skjer med e-postadresse og passord. Passordet velges med en lenke på e-post (SMTP).
- **Oppdateringen** av dataene startes av et kall fra en annen server («ekstern ping»), fordi serveren ikke trenger egen cron.
- **Koden** kan oppdateres automatisk fra grenen `main` på GitHub: en webhook sier fra, og en utruller som kjører som driftsbrukeren, lager en ny utgave, sjekker den, bytter og ruller tilbake ved feil (avsnitt 12).

## 1. Krav

| Hva | Krav |
|---|---|
| Webserver | Apache 2.4.13 eller nyere med `mod_rewrite`, `mod_headers` og `mod_ssl` (og helst `mod_deflate`), med mod_php eller PHP-FPM. Eller nginx (prøvd med 1.24) med PHP-FPM. |
| PHP | 8.1 eller nyere (prøvd med 8.3). Støttet versjon med sikkerhetsoppdateringer. |
| PHP-utvidelser | `curl` (datahentingen), `json` (innebygd), `mbstring`, `xml` (policyfilene), `openssl` (TLS mot SMTP-tjeneren). Valgfritt: `apcu` (raskere oppslag, men ikke for tjenestedetaljene), `posix`. På Ubuntu/Debian: `apt install php8.3-cli php8.3-curl php8.3-mbstring php8.3-xml` (json og openssl følger med `php8.3-common`), og `libapache2-mod-php8.3` eller `php8.3-fpm`. |
| `memory_limit` | Minst **256M** for datahentingen (bruker opptil rundt 160 MB). Skriptet hever selv til 512M hvis `ini_set` er tillatt. Er grensen låst (`php_admin_value`), sett den til 512M. |
| `serialize_precision` | Må være **-1**, som er standard i PHP. Gamle `php.ini` kan ha 17. Da stopper datahentingen med en melding, fordi flyttallene i datafilene ellers blir feil. Sjekk med `php -i \| grep serialize_precision`, og for webserveren på status-siden til oppdateringen (feilen står i loggen). |
| Tidsavbrudd | Med PHP-FPM: `request_terminate_timeout` i poolen `0` eller minst `600`. Med mod_fcgid: `FcgidIOTimeout` og `FcgidBusyTimeout` minst 600. `max_execution_time` overstyres av skriptet. |
| Disk | Rundt 15 MB per dataversjon. To versjoner beholdes, og i tillegg kommer hurtigbufferen `data/.cache/`. Lagringsmappa er liten (noen kB per arbeidsområde). Med automatisk oppdatering (avsnitt 12) kommer rundt 20 MB per utgave i `releases/` (5 beholdes) og det bare git-repoet (`repo.git`, vokser med historikken). |
| git | Bare med automatisk oppdatering: `git` (prøvd med 2.43), `tar` og `openssh-client` på serveren. |
| Nett ut | HTTPS til `platform.altinn.no` og `altinncdn.no` (ikonene), og til SMTP-tjeneren (vanligvis port 587 eller 465). |
| E-post | En SMTP-tjeneste med TLS (STARTTLS på 587 eller implisitt TLS på 465) og innlogging, og SPF, DKIM og DMARC på avsenderdomenet. |
| HTTPS | Et gyldig sertifikat, for eksempel fra Let's Encrypt (certbot). tilganger.no skal bare tilbys over HTTPS. |

Node.js og Playwright trengs bare for testene, og helst på en annen maskin enn serveren. Python trengs ikke.

## 2. Mappestruktur og rettigheter

Eksemplene bruker disse stiene. Tilpass dem, men hold lagringsmappa og konfigen utenfor webroten eller sperret. Med automatisk oppdatering fra GitHub gjelder oppsettet i avsnitt 12 i stedet for de tre første radene (installeren lager det fra en slik utsjekk).

| Sti | Hva | Eier og rettighet |
|---|---|---|
| `/var/www/altinn-tilgangsmatrise/` | Git-utsjekk av repoet | Driftsbrukeren (her `deploy`), lesbar for alle: mapper 0755, filer 0644 |
| `…/navigator/` | Webroten (`DocumentRoot` / `root`) | Som over |
| `…/navigator/data/` | Datafilene fra git, og versjonsmappene, `.aktiv` og `.cache/` som PHP lager | `deploy:www-data`, **2775** (PHP må kunne skrive her; setgid gjør at nye filer får gruppen `www-data`) |
| `…/navigator/konfig/roller.php` | Konfig med hemmeligheter (ikke i git) | `root:www-data`, **0640** |
| `/var/lib/datanavigator/` | Lagringsmappa: Ditt arbeidsområde, låsfil, status og logg for oppdateringen | `www-data:www-data`, **0700** (filene får 0600 automatisk) |
| `…/navigator/verktoy/`, `…/navigator/lagring/` | Verktøy og tester, og lagringen for utviklingsserveren | Sperret for HTTP. `lagring/` i webroten skal ikke brukes i drift (API-et nekter uten `lagringIWebroten`, se «Webhotell»). |

`www-data` er webserverbrukeren på Debian og Ubuntu. Med PHP-FPM er det brukeren i poolen (`user =`). På et webhotell er det kontoens egen bruker. Kjør alle verktøyene på kommandolinjen som den samme brukeren, for eksempel `sudo -u www-data php …`, så filene får riktig eier.

```bash
sudo adduser --system --group --home /home/deploy --shell /usr/sbin/nologin deploy   # eller en eksisterende driftsbruker
sudo git clone https://github.com/<eier>/altinn-tilgangsmatrise.git /var/www/altinn-tilgangsmatrise
sudo chown -R deploy:deploy /var/www/altinn-tilgangsmatrise
cd /var/www/altinn-tilgangsmatrise
sudo chown deploy:www-data navigator/data && sudo chmod 2775 navigator/data
sudo install -d -o www-data -g www-data -m 0700 /var/lib/datanavigator
```

## 3. Apache

1. Installer: `sudo apt install apache2 libapache2-mod-php8.3 php8.3-curl php8.3-mbstring php8.3-xml` (eller `php8.3-fpm` i stedet for mod_php, se kommentaren i eksempelfila).
2. Slå på modulene: `sudo a2enmod rewrite headers ssl` (mod_deflate er vanligvis på).
3. Kopier `navigator/apache-vhost.conf.eksempel` til `/etc/apache2/sites-available/datanavigator.conf`, og bytt ut vertsnavnet, stiene og sertifikatet. Eksempelfila peker på `/var/www/navigator/current/navigator` (automatisk oppdatering, avsnitt 12). For en vanlig git-utsjekk bytter du `/var/www/navigator/current` med `/var/www/altinn-tilgangsmatrise` og fjerner blokken `<Directory /var/www/navigator>`, som kommentaren øverst i fila sier.
4. Skjul versjonen: sett `ServerTokens Prod` i `/etc/apache2/conf-available/security.conf`.
5. `sudo a2dissite 000-default && sudo a2ensite datanavigator && sudo apachectl configtest && sudo systemctl reload apache2`.

Dette står i eksempelfila og i `.htaccess`-filene, og må være med:

- `AllowOverride All` for webroten. `.htaccess` sender `/api/*` til `api/index.php` (med flagget `B`, så Apache 2.4.56+ ikke avviser ruter med mellomrom med 403), sperrer `verktoy/`, `data/`, `lagring/`, `konfig/`, skjulte filer, `router.php` og filtypene `.py .md .ser .tmp .eksempel .logg`, og setter sikkerhetshodene. Undermappene har i tillegg egne `.htaccess` med `Require all denied`, og vhost-fila sperrer de samme mappene med `<Directory>`. Kan du ikke bruke `AllowOverride All`, må alt fra `.htaccess`-filene flyttes inn i vhost-fila.
- `CGIPassAuth On` (i `api/.htaccess`), så `Authorization: Bearer <nøkkel>` når oppdateringssiden. Uten den virker bare hodet `X-Oppdater-Nokkel`.
- `AllowEncodedSlashes NoDecode` (i vhost-fila), så en id med `%2F` får 400 fra API-et og ikke 404 fra Apache.
- Port 80 sender videre til HTTPS, og HSTS står i ett år.
- Med PHP-FPM: `SetHandler "proxy:unix:/run/php/php8.3-fpm.sock|fcgi://localhost"` for `.php`, `a2dismod php8.3 mpm_prefork && a2enmod mpm_event proxy_fcgi`, og kravene til poolen under «nginx». Apache sender da API-svarene uten `Content-Length` (chunked, eller med `Connection: close` til HTTP/1.0-klienter). Det er lov og virker; `test-api.php` godtar det.

## 4. nginx og PHP-FPM

1. Installer: `sudo apt install nginx php8.3-fpm php8.3-curl php8.3-mbstring php8.3-xml`.
2. Kopier `navigator/nginx.conf.eksempel` til `/etc/nginx/sites-available/datanavigator`, og bytt ut vertsnavnet, stiene, sertifikatet og PHP-versjonen i `fastcgi_pass`. Har serveren ikke IPv6, fjerner du linjene `listen [::]…`. Eksempelet har `root /var/www/navigator/current/navigator` (automatisk oppdatering, avsnitt 12); for en vanlig git-utsjekk er det `root /var/www/altinn-tilgangsmatrise/navigator`.
3. `sudo rm /etc/nginx/sites-enabled/default; sudo ln -s ../sites-available/datanavigator /etc/nginx/sites-enabled/`, så `sudo nginx -t && sudo systemctl reload nginx`.
4. Poolen (`/etc/php/8.3/fpm/pool.d/www.conf`), og deretter `sudo systemctl restart php8.3-fpm`:

   ```ini
   request_terminate_timeout = 600
   php_admin_value[memory_limit] = 512M
   ```

`.htaccess` virker ikke med nginx. Derfor står alt i serverblokken: sperrene, sikkerhetshodene, `Cache-Control: no-cache` for filene (`expires -1`), `try_files`, og at bare `api/index.php` kjøres (`location ~ \.php$ { return 403; }`). `PATH_INFO` er stien slik klienten sendte den (`$request_uri` uten spørrestreng, via `map`), så API-et selv avviser ugyldige id-er. `fastcgi_hide_header` gjør at hodene som PHP og nginx begge setter, bare står én gang. Endrer du `navigator/.htaccess`, må nginx-oppsettet endres på samme måte. `test-drift.js` sjekker at sikkerhetshodene er like.

## 5. Konfig

```bash
cd /var/www/altinn-tilgangsmatrise
sudo install -o root -g www-data -m 0640 navigator/konfig/roller.php.eksempel navigator/konfig/roller.php
sudoedit navigator/konfig/roller.php
```

Fila eies av `root` og kan leses av gruppen `www-data` (0640). Da kan PHP lese den, men ikke endre den.

Med automatisk oppdatering fra GitHub (avsnitt 12) ligger fila i `/var/www/navigator/delt/konfig/roller.php` (installeren kopierer den dit). Rediger den der, med `sudoedit /var/www/navigator/delt/konfig/roller.php`. `navigator/konfig/roller.php` i en utgave er en symlenke, og den nekter `sudoedit` å redigere.

Fyll inn:

| Nøkkel | Verdi |
|---|---|
| `lagring` | `/var/lib/datanavigator` (utenfor webroten, eid av `www-data`, 0700) |
| `basisUrl` | `https://navigator.eksempel.no/`. Lenkene i e-postene peker hit. Må begynne med `https://`. |
| `hemmelighet` | 64 tilfeldige tegn: `openssl rand -hex 32`. Gir konto-id-ene (HMAC av e-postadressen) og delingslenkene. Byttes den, finnes ikke kontoene lenger, og alle delingslenker slutter å virke. |
| `epost` | `metode => 'smtp'`, `fra` (avsenderadressen på domenet med SPF/DKIM/DMARC), `fraNavn => 'tilganger.no'`, og `smtp`: `vert`, `port` (587 med `kryptering => 'tls'`, eller 465 med `'ssl'`), `bruker`, `passord`, `tidsavbrudd` (5). Har SMTP-tjeneren et sertifikat fra en intern CA, sett `cafil` til CA-fila. Sertifikatet sjekkes alltid. Uten STARTTLS hos tjeneren sendes ingenting. |
| `oppdatering.nokkel` | Nøkkelen den eksterne pingen bruker, minst 32 tegn: `openssl rand -hex 32`. Uten nøkkel er oppdateringssiden stengt (403). |
| `skribenter` | Hvem som kan skrive på «Nyheter, tips og triks» og Om-siden: `'navn@eksempel.no' => 'Fornavn Etternavn'`. Uten denne vises ikke «Nytt innlegg» for noen. |
| `utgivelse.nokkel` | Bare webhotell: gir ny kode fra GitHub (se «Webhotell: ny kode fra GitHub»). Tom = av. |
| `grenser` | Rate-begrensningen. Standardverdiene passer vanligvis. |

Konfigfila har hemmeligheter. Den skal aldri i git (den står i `navigator/.gitignore`), aldri i lagringsmappa (API-et nekter da å kjøre) og aldri i samme sikkerhetskopi som lagringsmappa. Endringer gjelder med en gang, eller etter høyst 2 sekunder med opcache (`opcache.revalidate_freq`). Med `opcache.validate_timestamps=0` må PHP startes på nytt.

Sjekk at Ditt arbeidsområde er satt opp: `curl -s https://navigator.eksempel.no/api/konto` skal gi `401` med `"kode":"ikke-innlogget"`. Får du `503`, står årsaken i svaret, se «Feilsøking».

## 6. Første datahenting

Datafilene i git virker med en gang, så tilganger.no kan brukes før første henting. Første henting gjøres helst med oppdateringssiden. Den skriver en ny versjonsmappe og setter `data/.aktiv`, og rører ikke filene fra git:

```bash
curl -fsS --max-time 30 -H "X-Oppdater-Nokkel: <nøkkel>" "https://navigator.eksempel.no/api/oppdater?tving=1"
# {"status": "startet"}  – hentingen tar et par minutter; følg med på status:
curl -fsS -H "X-Oppdater-Nokkel: <nøkkel>" "https://navigator.eksempel.no/api/oppdater?status=1"
```

Når `"iOrden": true` står i status (se avsnitt 7), er de nye dataene i bruk. Loggen er `/var/lib/datanavigator/logg/oppdatering.logg`. Den roteres selv: over 1 MB flyttes den til `oppdatering.logg.1`. Feiler hentingen, står det i loggen hvorfor, og de gamle dataene gjelder fortsatt.

Det samme kan gjøres fra kommandolinjen, fra rota av utsjekken:

```bash
sudo -u www-data php navigator/verktoy/bygg-data.php --versjonert --maks-fall 0.3
```

`--versjonert` skriver en ny versjonsmappe og setter `data/.aktiv`, som oppdateringssiden. Bruk alltid det på serveren. Uten `--versjonert`, og når `data/.aktiv` ikke finnes, skriver skriptet rett over datafilene fra git i `data/`. Da stopper neste `git pull` med «Your local changes … would be overwritten» (se «Oppdatere koden»). `--maks-fall 0.3` avviser nye data der tallene har falt mer enn 30 %, som oppdateringssiden gjør. En kjøring fra kommandolinjen står ikke i statusen til oppdateringssiden, så overvåkingen med `?status=1` ser den ikke.

## 7. Ekstern ping

En annen server (eller en overvåkingstjeneste som kan sende egne hoder) kaller oppdateringssiden jevnlig. Siden følger en fast tidsplan (norsk tid): full henting kl. 04, og endringssjekk hver time fra kl. 06 til og med kl. 02. Sett `varsleTil` i `oppdatering` til en e-postadresse for å få beskjed når en henting feiler eller avvises (én e-post til neste fulle henting har lyktes, av som standard). Etter en feil venter den `ventEtterFeil` (30 minutter); feilet en full henting, er neste forsøk en endringssjekk, og så prøves full igjen. Ett kall i timen er derfor nok, og hyppigere kall gjør ingenting. Står `minsteAvstand` i `konfig/roller.php` fra en eldre installasjon, gjelder den i stedet for planen; slett linjen. Planen er forklart i README, «Drift: automatisk oppdatering uten cron».

På den eksterne serveren lager du en egen bruker og legger nøkkelen i en fil som bare den brukeren kan lese. Da står den verken i crontab, i prosesslista (`ps`) eller i tilgangsloggen på tilganger.no-serveren. Lim inn nøkkelen når kommandoen spør (den vises ikke, og havner ikke i historikken):

```bash
sudo adduser --disabled-password --gecos '' navigator-ping
sudo -u navigator-ping bash -c 'umask 077; read -rs -p "Oppdateringsnøkkel: " n; echo; printf "X-Oppdater-Nokkel: %s\n" "$n" > ~/.navigator-nokkel'
sudo crontab -u navigator-ping -e
```

```cron
# tilganger.no: be om ny henting hver time (17 over, ikke på hel time). Svaret kommer på under ett sekund.
# --max-time 30: gi opp etter 30 s. --retry 2: prøv igjen ved nettfeil og 5xx. -f: kode 22 ved 403 (feil nøkkel), så cron sender e-post.
17 * * * * curl -fsS --max-time 30 --retry 2 --retry-delay 60 -H @"$HOME/.navigator-nokkel" https://navigator.eksempel.no/api/oppdater >/dev/null
# Overvåking hver morgen: varsle (cron sender utskriften på e-post) hvis siste henting feilet, henger eller er eldre enn et døgn.
40 6 * * * curl -fsS --max-time 30 -H @"$HOME/.navigator-nokkel" "https://navigator.eksempel.no/api/oppdater?status=1" | grep -q '"iOrden": true' || echo "tilganger.no: datahentingen er ikke i orden (feilet, henger eller er eldre enn et døgn) – se ?status=1 og /var/lib/datanavigator/logg/oppdatering.logg"
```

`"iOrden": true` betyr at forrige henting lyktes, at ingen henting henger (`"henger"`), at siste vellykkede henting (`"sisteVellykkede"`) er nyere enn `maksAlder` i konfig (standard 24 timer), og at siste fulle henting (`"sisteFulle"`) er nyere enn 48 timer. Sjekk ikke bare `"lyktes"`: den beholder verdien fra forrige kjøring mens en ny kjøring pågår eller henger, og når pingen har stoppet.

`-H @fil` krever curl 7.55 eller nyere. Kan tjenesten ikke sende egne hoder, går `?nokkel=<nøkkel>` også an, men da havner nøkkelen i tilgangsloggene. Svarene er beskrevet i README, «Drift: automatisk oppdatering uten cron».

### Webhotell: trinnvis henting

På et webhotell blir PHP-kall ofte stoppet etter 30–120 sekunder, også etter at svaret er sendt, og `request_terminate_timeout` eller `FcgidIOTimeout` kan ikke endres. Da blir en samlet henting (et par minutter) aldri ferdig. Bruk trinnvis modus: hvert ping arbeider i høyst `tidPerKall` sekunder, lagrer det som er hentet, og neste ping fortsetter. Bakgrunnen står i README, «Trinnvis modus (webhotell)».

1. Sett i `oppdatering` i `konfig/roller.php`:

   ```php
   'oppdatering' => [
       'nokkel' => '<64 tegn fra openssl rand -hex 32>',
       'modus' => 'trinnvis',
       'tidPerKall' => 40,       // et ping varer høyst tidPerKall + kallTidsavbrudd = 70 s
       'kallTidsavbrudd' => 30,
       'maksFall' => 0.3,
       // la minsteAvstand og maksAlder stå ute: da gjelder tidsplanen, og 30 timer som grense for «iOrden»
   ],
   ```

   I eksempelfila står `minsteAvstand` og `maksAlder` kommentert ut; la dem være det (tar du bort `//` foran `minsteAvstand`, gjelder ikke tidsplanen). Er webhotellets grense lavere enn 75 sekunder, senk `tidPerKall` og `kallTidsavbrudd` (for eksempel 25 og 20 ved en grense på 60 s). Lagringsmappa må ha plass til rundt 16 MB ekstra mens en runde pågår (`oppdatering-arbeid/`).
   Har webhotellet `serialize_precision` satt til noe annet enn -1 (one.com har 100), setter tilganger.no riktig verdi selv med `ini_set`; du trenger ikke endre noe.
2. `memory_limit` må fortsatt være minst 256M: pingene som henter, bruker under 100 MB, men pinget som bygger dataene, bruker rundt 150 MB.
3. Det enkleste: la en ekstern tjeneste besøke `https://navigator.eksempel.no/api/oppdater` hvert femte minutt hele døgnet. I trinnvis modus trenger lenken ingen nøkkel, og besøk når ingenting står for tur, gjør ingenting. Med nøkkel, og med overvåking: en tjeneste som kan kalle en adresse hvert minutt de første 15 minuttene av hver time. Én linje er nok; siden avgjør selv hva som skal gjøres:

   ```cron
   # tilganger.no, trinnvis: ett ping i minuttet, minutt 0–14 hver time (ekstra ping gjør ingenting).
   0-14 * * * * curl -fsS --max-time 90 -H @"$HOME/.navigator-nokkel" https://navigator.eksempel.no/api/oppdater >/dev/null
   # Overvåking etter vinduet: varsle hvis runden feilet, et ping henger, eller dataene er eldre enn 30 timer.
   30 4 * * * curl -fsS --max-time 30 -H @"$HOME/.navigator-nokkel" "https://navigator.eksempel.no/api/oppdater?status=1" | grep -q '"iOrden": true' || echo "tilganger.no: datahentingen er ikke i orden – se ?status=1 og logg/oppdatering.logg i lagringsmappa"
   ```

4. Første runde: kall `…/api/oppdater?tving=1` én gang og så `…/api/oppdater` en gang i minuttet (eller vent til vinduet), og følg med på `…/api/oppdater?status=1`. `"runde"` viser trinnet (`grunnlag`, `pakker`, `roller`, `ikoner`, `regler`, `bygg`), `"fremdrift"` og antall ping. Når runden er ferdig, er `"runde": null`, `"sisteFullforteRunde"` har `"lyktes": true`, og `"iOrden": true`.

Blir ikke runden ferdig, fortsetter den ved første ping neste time, og de gamle dataene gjelder så lenge. En runde som er eldre enn 36 timer (`maksRundealder`), startes på nytt. Feiler kall i 5 ping (`maksFeiledePing`), eller blir ping drept av webhotellet, gis runden opp; da står årsaken i loggen, og ny runde starter etter `ventEtterFeil` (30 minutter, i praksis neste time). Ser du i loggen at ping blir avbrutt («Forrige ping … ble avbrutt før det ble ferdig»), er `tidPerKall + kallTidsavbrudd` høyere enn webhotellets grense, eller `memory_limit` for lav i byggepinget.

Tidspunktet for datainnhentingen (`meta.hentet`) er når grunnlaget ble hentet i første ping. Går runden over flere timer, er resten av dataene hentet senere; loggen sier fra ved bygget.

**Lagringsmappa på webhotellet.** Kan ikke PHP skrive utenfor webroten (one.com), sett `'lagring' => dirname(__DIR__) . '/lagring/<16 tilfeldige tegn>'` og `'lagringIWebroten' => true` i `konfig/roller.php`. Mappa sperres av `navigator/.htaccess` og av sin egen `.htaccess`. Sjekk etter opplasting at `https://<vert>/lagring/` og `https://<vert>/data/meta.json` gir 403. Får du noe annet, mangler `.htaccess`-filene (Mac skjuler dem i Finder; vis dem med Cmd + Shift + punktum).

#### Besøksdrevet oppdatering (anbefalt på webhotell)

Har webhotellet ingen cron, kan de besøkende drive runden i bakgrunnen mens de ser forrige versjon av dataene. Hver økt i nettleseren sender høyst én liten forespørsel (`POST /api/oppfrisk`, med `sendBeacon`) når dataene er eldre enn 12 timer, og serveren gjør da høyst ett trinn, aldri oftere enn hvert `besokendeAvstand` sekund (60) uansett antall besøkende. Nye data vises først når hele runden er bygd og byttet (alt-eller-ingenting). Slik slår du det på:

1. Legg til i `oppdatering` i `konfig/roller.php` (modus må være `trinnvis`; i samlet modus ignoreres valget):

   ```php
   'modus' => 'trinnvis',
   'besokende' => true,
   // 'besokendeAvstand' => 60,    // sekunder mellom to trinn drevet av besøk (standard 60)
   // 'besokendeIpAvstand' => 300, // samme adresse driver høyst ett trinn per 5 minutter (0 = av)
   // 'besokendeVentEtterFeil' => 21600, // etter en feilet runde starter et besøk ny runde tidligst etter 6 timer
   ```

2. Sjekk med `…/api/oppdater?status=1` (med nøkkel) at `"besokende": "på"`. Trinn fra besøk står i `logg/oppdatering.logg` med «(besøk)».
3. La gjerne pingen stå som reserve, så runden blir ferdig også på dager med få besøk. Pinger og besøk deler låsen, så de går aldri samtidig.
4. Sjekk etter et døgn eller to i `?status=1` at `runde.avbrutteBesok` ikke stiger jevnt. Gjør den det, dreper webhotellet PHP-prosessen når en besøkende lukker fanen før trinnet er ferdig (CGI uten `fastcgi_finish_request` svarer først når trinnet er ferdig). Det skader ikke (trinnet telles ikke som feil, det som var lagret, beholdes, og neste trinn fortsetter), men da er det pingen som fullfører rundene. Du kan prøve det selv: `curl -X POST --max-time 1 https://<vert>/api/oppfrisk` med gamle data, og se i loggen om neste trinn melder «avbrutt utenfra».

`/api/oppfrisk` tar ingen parametre, svarer `204` når ingenting skal gjøres og `202 {"status":"trinn"}` når et trinn starter, avviser andre nettsteder (`403`) og `GET`/`HEAD` (`405`), og har en grense per adresse (`429`). Adressene lagres aldri, bare en avkortet HMAC med dagens dato i nøkkelen, i `oppfrisk-adresser.json` i lagringsmappa. Utgåtte oppføringer slettes ved neste besøk som driver runden, og hele fila slettes når runden er ferdig. Detaljene står i README, «Besøksdrevet oppdatering (webhotell)». En egen server med cron eller ping hver time trenger ikke dette; la `besokende` stå av der.

## 8. Sjekk etter hver utrulling

Fra en maskin med Node.js og Playwright (for eksempel en utviklermaskin med repoet):

```bash
node navigator/verktoy/test-drift.js https://navigator.eksempel.no
read -rs -p "Oppdateringsnøkkel: " OPPDATER_NOKKEL; echo; export OPPDATER_NOKKEL   # nøkkelen havner ikke i historikken
node navigator/verktoy/test-drift.js https://navigator.eksempel.no --oppdater   # med en full henting
```

Testen sjekker sikkerhetshodene (CSP, HSTS, nosniff, X-Frame-Options, Referrer-Policy, Permissions-Policy og Cross-Origin-Opener-Policy, at hvert hode bare står én gang, og ingen versjon i `Server`) og at `http://` sender videre. Den sjekker også at `verktoy/`, `data/`, `konfig/`, `lagring/`, skjulte filer, eksempelfiler og andre PHP-filer gir 403 eller 404, også med `%2F`, `//` og `../`, og at oppdateringssiden avviser feil nøkkel. Til slutt åpner den forsiden, et område, en pakke, en tjeneste, Datakart i begge visningene og Ditt arbeidsområde i Chromium, uten konsollfeil og uten brudd på CSP. `--uten-nettleser` hopper over Chromium. `php navigator/verktoy/test-api.php https://navigator.eksempel.no` sjekker API-et grundigere. Begge rører bare data som er offentlige. `test-drift.js` sender ingen e-post og lager ingen konto. Bare med `--smtp-mappe <mappe>` (SMTP-tjeneren for test, se «Feilsøking») ber den om en innloggingslenke til en adresse på det reserverte domenet `.invalid`, logger inn med lenken og sletter arbeidsområdet og kontoen etterpå. Den brukte lenken ryddes bort av seg selv etter et døgn.

Sikkerhetshodene står tre steder: `navigator/.htaccess` (fasit), `nginx.conf.eksempel` og `router.php` (utviklingsserveren). CSP tillater bare det innebygde skriptet i `index.html` med hashen. Endres det skriptet, skriver `test-api.php` ut den nye hashen, og den må byttes alle tre stedene og i nginx-oppsettet på serveren.

Med automatisk oppdatering (avsnitt 12) kjører utrulleren en røyktest selv etter hvert bytte og ruller tilbake hvis den feiler. `test-drift.js` er da en grundigere sjekk av hele oppsettet, for eksempel etter endringer i vhost-fila eller nginx-oppsettet. Med `OPPDATER_NOKKEL` satt sjekker den også at `/api/utrulling` sier `"iOrden": true`.

## 9. Oppdatere koden

**Fra 0.10.x:** sett `epost.fraNavn` til `tilganger.no` og legg til `skribenter` i `konfig/roller.php`. Filen overskrives aldri av en ny versjon.

### Webhotell: ny kode fra GitHub

Utrulleren i avsnitt 12 krever egen server. På et webhotell sender GitHub koden i stedet, hver gang testene på `main` er grønne:

1. Lag en nøkkel (`openssl rand -hex 32`) og sett den i `konfig/roller.php`: `'utgivelse' => ['nokkel' => '…'],`.
2. Legg den samme verdien i GitHub: **Settings → Secrets and variables → Actions → New repository secret**, med navnet `TILGANGER_NOKKEL`.
3. Kjør **Actions → Tester → Run workflow** på `main`, eller flett inn en endring.

Jobben «Ny utgave til webhotellet» sender filene signert til `POST /api/utgave`. Nettstedet avviser feil signatur og eldre utgaver, skriver aldri i `data/`, `lagring/` eller `konfig/roller.php`, og legger de gamle filene tilbake hvis det svarer feil etterpå. PHP må kunne skrive i mappa til nettstedet. Filer som er fjernet fra repoet, blir liggende. Den som har nøkkelen, kan bytte all koden: hold den hemmelig, og bytt den begge steder hvis den kommer på avveie. Adressen står i `.github/workflows/test.yml`.

Med automatisk oppdatering fra GitHub (avsnitt 12) gjøres dette av utrulleren, og ingen skal kjøre `git pull` på serveren. Det som står her, gjelder en vanlig git-utsjekk. Punktene om vhost-fila, nginx-oppsettet og `roller.php.eksempel` under gjelder i begge tilfeller. Med automatisk oppdatering ser du endringene i disse filene med `sudo -u deploy git -C /var/www/navigator/repo.git diff --stat <forrige sha> <ny sha> -- navigator/apache-vhost.conf.eksempel navigator/nginx.conf.eksempel navigator/konfig/roller.php.eksempel` (sha-ene står i `utrull.php status`), og `roller.php` er `/var/www/navigator/delt/konfig/roller.php`.

```bash
cd /var/www/altinn-tilgangsmatrise
sudo -u deploy git status --short    # skal ikke vise noe; se under hvis navigator/data/ er endret
sudo -u deploy git pull --ff-only
sudo -u deploy git diff HEAD@{1} --stat -- navigator/apache-vhost.conf.eksempel navigator/nginx.conf.eksempel navigator/konfig/roller.php.eksempel
sudo systemctl reload php8.3-fpm     # eller apache2 med mod_php: tømmer opcache, så ny kode brukes med en gang
node navigator/verktoy/test-drift.js https://navigator.eksempel.no
```

Git-kommandoene kjøres som `deploy`, som eier utsjekken. Som en annen bruker (også root) avviser git utsjekken («dubious ownership»).

- `.htaccess`-filene gjelder med en gang. Har `apache-vhost.conf.eksempel` eller `nginx.conf.eksempel` endret seg, må endringen tas inn i serverens egen konfig for hånd.
- Har `konfig/roller.php.eksempel` fått nye nøkler, legges de inn i `konfig/roller.php` ved behov (med automatisk oppdatering: `/var/www/navigator/delt/konfig/roller.php`). Standardverdiene gjelder ellers.
- `git pull` endrer ikke dataene som er i bruk, så lenge `data/.aktiv` finnes. Vil du bruke nye datafiler fra git, sletter du `data/.aktiv`, eller du venter til neste henting.
- Viser `git status` endrede filer i `navigator/data/`, er `bygg-data.php` kjørt uten `--versjonert` før `data/.aktiv` fantes. Da stopper `git pull`. Legg filene fra git tilbake med `sudo -u deploy git checkout -- navigator/data`, og hent på nytt med oppdateringssiden (eller `bygg-data.php --versjonert`).
- Rettighetene på `data/` (2775) og `konfig/roller.php` (0640) beholdes av git. Sjekk dem hvis du har klonet på nytt.

## 10. Sikkerhetskopi og gjenoppretting

Dette trengs for å gjenopprette:

| Hva | Hvor | Hvordan |
|---|---|---|
| Lagringsmappa | `/var/lib/datanavigator/` | Daglig kopi med eiere og rettigheter, i en mappe bare root kan lese: `sudo install -d -m 0700 /backup` én gang, så `sudo sh -c 'umask 077; tar -C /var/lib -czpf /backup/datanavigator-$(date +%F).tar.gz datanavigator'`. Arkivet får da rettighet 0600. |
| Hemmeligheten | `hemmelighet` i konfig | I kommunens passordhvelv. Uten den samme verdien finnes ikke kontoene (konto-id-ene er HMAC av e-postadressen med den), og delingslenkene virker ikke. |
| Resten av konfigen | `konfig/roller.php` (med automatisk oppdatering: `/var/www/navigator/delt/konfig/roller.php`, og `utrulling.php` ved siden av) | SMTP-passordet og nøkkelen til oppdateringssiden kan lages på nytt. Ta gjerne vare på hele fila i passordhvelvet. |
| Koden og dataene | git og `data/` | Trengs ikke. Koden hentes fra git, og dataene hentes på nytt med oppdateringssiden. |

Sikkerhetskopier skal slettes etter avtalt tid (README, «Lagringstid»). En gammel sikkerhetskopi kan ha med kontoer og arbeidsområder som er slettet siden.

Gjenoppretting:

```bash
cd /var/www/altinn-tilgangsmatrise          # med automatisk oppdatering (avsnitt 12): cd /var/www/navigator/current
sudo tar -C /var/lib -xzpf /backup/datanavigator-<dato>.tar.gz      # til en tom /var/lib/datanavigator
sudo chown -R www-data:www-data /var/lib/datanavigator && sudo chmod 0700 /var/lib/datanavigator
# Legg hemmelighet fra passordhvelvet inn i navigator/konfig/roller.php (0640 root:www-data; med
# automatisk oppdatering i /var/www/navigator/delt/konfig/roller.php), så:
curl -fsS -H "X-Oppdater-Nokkel: <nøkkel>" "https://navigator.eksempel.no/api/oppdater?tving=1"   # nye data
```

Sjekk etterpå at `curl -s https://navigator.eksempel.no/api/konto` gir `401` med `"kode":"ikke-innlogget"`, og at feilloggen ikke har linjer med `tilganger.no-roller: avviste`. Gjenopprettes lagringsmappa til en ny server, må `basisUrl` peke på den nye adressen.

Med automatisk oppdatering (avsnitt 12) på en ny server: lag driftsbrukeren, deploy key og en git-utsjekk som i avsnitt 2, legg `roller.php` fra passordhvelvet i utsjekken (`navigator/konfig/roller.php`, `root:www-data` 0640), og kjør installeren (avsnitt 12, «Første installasjon»). Den kopierer `roller.php` til `/var/www/navigator/delt/konfig/` og lager en ny `utrulling.php` med ny hemmelighet for webhooken; legg den nye hemmeligheten inn i webhooken i GitHub. Har du tatt vare på `utrulling.php`, kan du i stedet legge den i `/var/www/navigator/delt/konfig/` (`deploy:www-data` 0640) før installeren kjøres. Gjenopprett så lagringsmappa som over, med kommandoene fra `/var/www/navigator/current`. Slett utsjekken når alt virker.

## 11. Feilsøking

Loggene: PHPs feillogg, med linjer som begynner med `tilganger.no-roller:`, `tilganger.no-API:` og `tilganger.no-oppdatering:`. Med Apache og mod_php står den i `/var/log/apache2/datanavigator-error.log`. Apache skriver tegn utenfor ASCII med kode, så der står `Navigat\xc3\xb8ren-roller:`. Søk derfor med `grep -E 'Navigat(ø|\\xc3\\xb8)ren-'` (eller bare `grep 'ren-roller:'`), som virker i begge loggene. Med nginx og PHP-FPM står den i `/var/log/nginx/datanavigator-error.log` som `FastCGI sent in stderr: "PHP message: …"`, så lenge `error_log` ikke er satt i poolen. Oppdateringen logger i `/var/lib/datanavigator/logg/oppdatering.logg` (roteres ved 1 MB). Har du ellers lagt loggfiler i lagringsmappa (for eksempel fra cron), roter dem med logrotate. E-postadresser skrives aldri i feilloggen (de byttes ut med `[e-post]`), og nøkler og passord står aldri der.

| Symptom | Årsak og løsning |
|---|---|
| `/api/…` gir 404 fra Apache (HTML, ikke JSON) | `mod_rewrite` er ikke på, eller `AllowOverride` er ikke `All`. |
| `/api/…` gir 403 fra Apache med «AH10411» i feilloggen | Gammel `api/.htaccess` uten flagget `B`. Oppdater koden. |
| Siden er blank, og konsollen sier «Refused to execute inline script» | Hashen i CSP stemmer ikke med skriptet i `index.html`. `php navigator/verktoy/test-api.php <adresse>` skriver ut den riktige. Bytt den i `.htaccess`, nginx-oppsettet og `router.php`. |
| Ditt arbeidsområde: 503 «… ikke ferdig satt opp (…)» | Årsaken står i parentesen: konfig mangler, e-post i logg-modus, `basisUrl` ikke `https://`, lagringen i webroten, konfigfila i lagringsmappa, eller SMTP uten TLS. |
| 500 med kode `skadet` | En fil i lagringsmappa er skadet (ikke gyldig JSON), har feil id (byttet med en annen fil), eller har et filformat denne utgaven ikke kan lese (for eksempel fra en utviklingsutgave). Feilloggen sier hvilken fil og hvorfor (`tilganger.no-roller: avviste …`). Ingenting er skrevet over. Gjenopprett fila fra sikkerhetskopien, eller slett den hvis den ikke trengs. De andre arbeidsområdene virker som før. |
| 503 med kode `epost`, «Vi fikk ikke sendt e-posten akkurat nå …» | SMTP feilet. Feilloggen har linjen `tilganger.no-roller: e-post feilet: SMTP: …`: «får ikke kontakt» (vert, port eller brannmur), «STARTTLS feilet (sertifikatet kunne ikke godkjennes)» (sertifikatet passer ikke til `vert`, eller `cafil` mangler for en intern CA), «CA-fila i cafil kan ikke leses av PHP-brukeren» (feil sti, mappa eller fila kan ikke leses av `www-data`, eller fila ligger i `/tmp`, som Apache ikke ser med `PrivateTmp=true`), «tjeneren tilbyr ikke STARTTLS» (bruk port 587 med `tls` eller 465 med `ssl`), «uventet svar (innlogging): 535» (feil bruker eller passord), «uventet svar (RCPT TO): 550» (tjeneren avviser mottakeren eller avsenderen), eller «tidsavbrudd». En invitasjon som ikke kom fram, er lagret og kan sendes på nytt. Varselet før sletting prøves igjen ved neste rydding. |
| E-postene kommer ikke fram, men ingen feil | Sjekk søppelpost, og SPF, DKIM og DMARC for avsenderdomenet. `fra` må være en adresse SMTP-tjenesten får sende fra. |
| Oppdateringssiden svarer alltid 403 | Nøkkelen i konfig mangler eller er kortere enn 32 tegn, eller den eksterne tjenesten sender feil nøkkel. Med `Authorization: Bearer` på Apache trengs `CGIPassAuth On` (står i `api/.htaccess`). |
| Status viser `"henger": true` | En henting har gått lenger enn `hengerEtter`. Vanligvis er den drept av `request_terminate_timeout` eller minnegrensen. Neste kall retter statusen. Se loggen (ved feil står `memory_limit` og minnetoppen der). |
| Hentingen feiler med «Fant ikke ikon … » eller nettfeil | Serveren når ikke `platform.altinn.no` eller `altinncdn.no` (brannmur eller mellomtjener). Hentingen er alt-eller-ingenting, så de gamle dataene gjelder fortsatt. |
| Hentingen stopper med «serialize_precision må være -1» | Rett `serialize_precision = -1` i `php.ini` for webserveren (og CLI), og start PHP på nytt. |
| Konfigendringer virker ikke | Opcache kan bruke den gamle fila i opptil 2 sekunder, eller til PHP startes på nytt hvis `opcache.validate_timestamps=0`. |

E-posten kan prøves uten ekte e-post med SMTP-tjeneren for test. Mappa må kunne leses av PHP-brukeren, og den må ikke ligge i `/tmp`: på Ubuntu har `apache2.service` og `php8.3-fpm.service` `PrivateTmp=true`, så webserveren ser ikke `/tmp` slik du ser den. Kjør tjeneren som `www-data`:

```bash
sudo install -d -o www-data -g www-data -m 0700 /var/lib/navigator-smtp-test
sudo -u www-data php navigator/verktoy/test-smtp.php tjener 2525 /var/lib/navigator-smtp-test
```

Sett så `vert => 'localhost'`, `port => 2525`, `cafil => '/var/lib/navigator-smtp-test/ca.pem'` og bruker/passord fra `/var/lib/navigator-smtp-test/innlogging` i konfig. E-postene havner i `/var/lib/navigator-smtp-test/post.jsonl`. Den er bare for test. Sett konfigen tilbake og slett mappa etterpå. `php navigator/verktoy/test-smtp.php` tester hele e-postflyten automatisk, uten nett.

## 12. Automatisk oppdatering fra GitHub

Serveren kan følge grenen `main` i GitHub-repoet selv. Det som er flettet inn i `main`, kommer ut på serveren innen et minutt, uten at noen logger inn på serveren. **Endringer kommer altså ut via `main`**: lag en gren, åpne en pull request, la testene i GitHub Actions (`.github/workflows/test.yml`) bli grønne, og flett inn. Skyv aldri noe rett til `main` som ikke skal i drift, og kjør ikke `git pull` på serveren.

Slik virker det:

1. GitHub sender en **webhook** til `https://<vert>/api/github` for hver push. `api/github.php` sjekker signaturen (HMAC-SHA256 med hemmeligheten), at den gjelder riktig repo og grenen `main`, og at leveringen ikke er sett før (verken leverings-id-en eller den samme kroppen). Så legger den et ønske i kømappa og svarer med en gang (202). Webserveren kjører aldri git og skriver aldri kode.
2. **Utrulleren** `verktoy/utrull.php kjor` kjøres hvert minutt av driftsbrukeren `deploy` (cron eller systemd). Er køen tom, gjør den ingenting, bortsett fra at den selv ser etter ny commit hvert tiende minutt (`sjekkHvert`), i tilfelle en webhook ikke kom fram. Pingen `/api/oppdater?kode=1` legger også et ønske i køen.
3. For en ny commit: `git fetch` til `repo.git`, sjekk at commit-en er en etterkommer av den som kjører (ellers avvises den, se `--tillat-tilbakespoling`), eventuelt at sjekkene i GitHub er grønne (`krevGronneSjekker`), og så `git archive` til en ny mappe `releases/<tid>-<sha>/`.
4. **Sjekkene før byttet**: `php -l` på alle PHP-filer, at de nødvendige filene finnes, at CSP-hashen i `.htaccess`, `nginx.conf.eksempel` og `router.php` stemmer med skriptet i `index.html`, og en røyktest med `php -S` mot den nye utgaven. Røyktesten bruker en tom konfig for Ditt arbeidsområde og en egen, midlertidig tilstandsmappe, så den aldri skriver der webserveren kan skrive. Feiler noe, byttes ingenting, og commit-en er «avvist».
5. **Byttet**: pågår en datahenting, venter utrulleren til den er ferdig (høyst `ventPaDatahenting`, 15 minutter), fordi omlastingen i neste punkt ellers ville stoppet den. Så byttes symlenken `current` atomisk til den nye utgaven, og kommandoene i `etterBytte` kjøres (får PHP til å bruke den nye koden).
6. **Røyktesten over HTTP** mot den ekte adressen: `/api/utrulling` må melde den nye commit-en (beviser at PHP kjører den nye koden), forsiden må ha en CSP som tillater skriptet i den nye `index.html`, API-et må svare, Ditt arbeidsområde (`/api/konto` uten innlogging) og oppdateringssiden (`/api/oppdater` uten nøkkel) må svare som før byttet, og webhooken og konfigen må være sperret. Feiler den, **rulles det tilbake** til forrige utgave med en gang.
7. De 5 nyeste utgavene beholdes (`behold`). Forrige utgave beholdes alltid.

Datafilene (`data/`), konfigen og lagringsmappa til Ditt arbeidsområde deles av alle utgavene og røres ikke av en utrulling.

### Mapper og rettigheter

| Sti | Hva | Eier og rettighet |
|---|---|---|
| `/var/www/navigator/releases/<tid>-<sha>/` | Én utgave per commit, med `.utgave.json` (sha, tid, melding). Endres ikke etter at den er laget. | `deploy:deploy`, 0755/0644 |
| `/var/www/navigator/current` | Symlenke til utgaven som gjelder. `DocumentRoot` / `root` er `/var/www/navigator/current/navigator`. | `deploy` |
| `/var/www/navigator/delt/data/` | Datafilene, versjonsmappene `.v-…`, `.aktiv` og `.cache/`. `navigator/data` i hver utgave er en symlenke hit. Datafilene fra git i hver utgave ligger i `.data-fra-git/`. | `deploy:www-data`, **2775** |
| `/var/www/navigator/delt/konfig/` | `roller.php` (`root:www-data` 0640) og `utrulling.php` (`deploy:www-data` 0640). Symlenket inn i `navigator/konfig/` i hver utgave. **Rediger dem her**, ikke i `current/` (`sudoedit` nekter å redigere en symlenke). | `deploy:www-data`, 0750 |
| `/var/www/navigator/repo.git/` | Bart git-repo som koden hentes til | `deploy`, 0755 |
| `/var/lib/navigator-utrulling/` | Tilstanden: `status.json`, låsfila `utrulling.laas` (0600, bare `deploy`), `logg/utrulling.logg` | `deploy:www-data`, **2750** |
| `/var/lib/navigator-utrulling/ko/` | Køen: ønsker fra webhooken og pingen, leverings-id-ene (`.leveringer.json`), `.webhook.logg` og `.webhook-avvist.logg`. Bare webserveren skriver her; utrulleren leser og sletter. | `deploy:www-data`, **3770** (sticky-bit: webserveren kan ikke bytte ut filer som ikke er dens egne) |
| `/var/lib/datanavigator/` | Lagringsmappa til Ditt arbeidsområde, som før | `www-data:www-data`, 0700 |

Mappa over rota (`/var/www/navigator`) er sperret i vhost-fila (`Require all denied`), og bare `current/navigator` er webroten. `delt/` og `repo.git/` kan derfor ikke nås over HTTP.

Arbeidsdelingen er med vilje streng. `www-data` kan bare legge små ønsker i køen og lese `status.json`. `deploy` kjører git, lager utgavene og bytter, men skriver aldri i en mappe der `www-data` kan legge symlenker, uten å gjøre det trygt (midlertidige filer med `O_EXCL` og navn som ikke kan gjettes, ingen `chmod` som følger symlenker). `kjor` og `tilbake` nekter å kjøre som noen annen enn eieren av `/var/www/navigator`, altså aldri som root eller `www-data`.

### Driftsbrukeren og deploy key

Driftsbrukeren trenger en hjemmemappe for SSH-nøkkelen. Lages den med `adduser --system` uten `--home`, får den `/nonexistent` (se avsnitt 2). En eksisterende `deploy` uten hjemmemappe får en med `sudo usermod -d /home/deploy deploy && sudo install -d -o deploy -g deploy -m 0750 /home/deploy`.

Serveren henter koden med en egen SSH-nøkkel som bare kan lese dette ene repoet. Det anbefales også for et offentlig repo (da kan `kilde` alternativt være `https://github.com/magnehg/Altinn-tilgangsmatrise.git` uten nøkkel, og dette steget hoppes over).

```bash
sudo apt install git openssh-client
sudo install -d -o deploy -g deploy -m 0700 /home/deploy/.ssh
sudo -u deploy ssh-keygen -t ed25519 -N '' -C 'navigator-utrulling' -f /home/deploy/.ssh/navigator_deploy
ssh-keyscan -t ed25519 github.com | sudo -u deploy tee -a /home/deploy/.ssh/known_hosts > /dev/null
sudo ssh-keygen -lf /home/deploy/.ssh/known_hosts   # sammenlign med fingeravtrykket GitHub oppgir («GitHub's SSH key fingerprints»)
sudo cat /home/deploy/.ssh/navigator_deploy.pub
```

I GitHub: repoet → **Settings → Deploy keys → Add deploy key**. Tittel `navigator-server`, lim inn den offentlige nøkkelen, og la **Allow write access** være av. `sshNokkel` i `utrulling.php` peker på den private nøkkelen (installeren setter `/home/deploy/.ssh/navigator_deploy` når `kilde` er en SSH-adresse), og `known_hosts` leses fra samme mappe (`sshKnownHosts` kan peke et annet sted). Utrulleren bruker `BatchMode`, `StrictHostKeyChecking=yes` og full sti til `known_hosts`, så den spør aldri om noe og avhenger ikke av hjemmemappa i `/etc/passwd`. Mangler `github.com` i `known_hosts`, feiler hentingen med «Host key verification failed».

### Første installasjon (fra en vanlig git-utsjekk)

Installeren går fra en utsjekk som i avsnitt 2 (`/var/www/altinn-tilgangsmatrise`) til oppsettet over. Den kopierer `navigator/data/` (med versjonsmappene og `.aktiv`) og `navigator/konfig/*.php` med eiere og rettigheter, lager `konfig/utrulling.php` med ny hemmelighet og statusnøkkel, lager den første utgaven fra commit-en som kjører i utsjekken, sjekker den og setter `current`. Utsjekken og lagringsmappa røres ikke, så det er bare å peke webserveren tilbake hvis noe går galt. Har utsjekken lokale endringer (bortsett fra `navigator/data/`), stopper den, fordi de ikke ville kommet med.

Installeren kjøres som root, men bare fra en kopi som eies av root: utsjekken eies av `deploy`, og root skal ikke kjøre kode som andre kan endre. Som root lager den bare mappene, setter eiere og kopierer `data/` og `konfig/`. Git, den første utgaven og sjekkene (`php -l`, `php -S`) kjører den som `deploy` (med `runuser`).

```bash
cd /var/www/altinn-tilgangsmatrise
sudo -u deploy git pull --ff-only           # siste gang: utsjekken på main, med utrull.php
sudo -u deploy git status --short           # skal ikke vise noe
sudo install -D -m 0644 -t /usr/local/lib/navigatoren-installer navigator/verktoy/utrull.php navigator/verktoy/utrulling-felles.php
sudo php /usr/local/lib/navigatoren-installer/utrull.php installer --fra /var/www/altinn-tilgangsmatrise \
     --rot /var/www/navigator --tilstand /var/lib/navigator-utrulling \
     --kilde git@github.com:magnehg/Altinn-tilgangsmatrise.git --repo magnehg/Altinn-tilgangsmatrise \
     --adresse https://navigator.eksempel.no/ --bruker deploy --webgruppe www-data \
     --etter-bytte 'sudo -n /usr/bin/systemctl reload apache2'      # se tabellen under; utelates med nginx
sudo rm -r /usr/local/lib/navigatoren-installer
sudoedit /var/www/navigator/delt/konfig/utrulling.php            # les gjennom; kommentarene i fila forklarer valgene
```

`--etter-bytte` er kommandoen som får PHP til å bruke den nye koden etter byttet (se «Tømme OPcache etter byttet» under). **Med Apache må den settes**, her eller i `utrulling.php` etterpå; ellers ser røyktesten at PHP kjører den gamle koden, og hver utrulling rulles tilbake. Med nginx og `$realpath_root` utelates den.

Installeren skriver ut neste steg. Forklaringene på alle valgene står også i `konfig/utrulling.php.eksempel`. Hemmeligheten til webhooken (`github.hemmelighet`) trengs i GitHub under; hent den med `sudo grep "'hemmelighet'" /var/www/navigator/delt/konfig/utrulling.php`, og legg den i passordhvelvet. Fram til første `kjor` sier statusen `"iOrden": false`, fordi ingen sjekk mot GitHub er gjort ennå.

### Webserveren

- **Apache**: i vhost-fila blir `DocumentRoot /var/www/navigator/current/navigator`, alle `<Directory /var/www/altinn-tilgangsmatrise/navigator…>` blir `<Directory /var/www/navigator/current/navigator…>`, og blokken `<Directory /var/www/navigator>` med `Options FollowSymLinks` og `Require all denied` kommer i tillegg. Webroten trenger `Options FollowSymLinks` (symlenkene til `delt/`). Se `navigator/apache-vhost.conf.eksempel`. `sudo apachectl configtest && sudo systemctl reload apache2`.
- **nginx**: `root /var/www/navigator/current/navigator;`, og i begge `location`-blokkene for PHP `fastcgi_param SCRIPT_FILENAME $realpath_root/api/index.php;` og `fastcgi_param DOCUMENT_ROOT $realpath_root;`. Med `$realpath_root` får PHP-FPM den faktiske stien til utgaven, så OPcache ikke blander gammel og ny kode, og ingen omlasting trengs. Se `navigator/nginx.conf.eksempel`. `sudo nginx -t && sudo systemctl reload nginx`.

### Tømme OPcache etter byttet (etterBytte og sudoers)

PHP holder kompilert kode i OPcache. Uten en omlasting kan Apache med mod_php og PHP-FPM bak Apache fortsette å kjøre den gamle utgaven. Røyktesten ser det (`/api/utrulling` melder den gamle commit-en) og ruller tilbake. Derfor:

| Oppsett | `etterBytte` i `utrulling.php` | sudoers-linje |
|---|---|---|
| Apache med mod_php | `'sudo -n /usr/bin/systemctl reload apache2'` | `deploy ALL=(root) NOPASSWD: /usr/bin/systemctl reload apache2` |
| Apache med PHP-FPM | `'sudo -n /usr/bin/systemctl reload php8.3-fpm'` | `deploy ALL=(root) NOPASSWD: /usr/bin/systemctl reload php8.3-fpm` |
| nginx med PHP-FPM og `$realpath_root` | ingenting (tom liste) | ingen |

```bash
sudo install -m 0440 /var/www/navigator/current/navigator/verktoy/utrulling/navigatoren-utrulling.sudoers.eksempel /etc/sudoers.d/navigatoren-utrulling
sudoedit /etc/sudoers.d/navigatoren-utrulling     # behold bare linja for ditt oppsett
sudo visudo -cf /etc/sudoers.d/navigatoren-utrulling
```

Kommandoen i `etterBytte` må være nøyaktig den samme som i sudoers, med full sti og `-n`.

Omlastingene er ikke like snille. `systemctl reload apache2` (graceful) lar forespørsler som pågår, bli ferdige. `systemctl reload php8.3-fpm` sender USR2 til PHP-FPM, og med standardverdien `process_control_timeout = 0` stopper det forespørsler som pågår med en gang, også en datahenting fra `/api/oppdater` (den fortsetter etter svaret). Derfor venter utrulleren før byttet til en datahenting som pågår, er ferdig (statussiden melder `"datahentingPagar"`; høyst `ventPaDatahenting`, 15 minutter). Ventingen krever `adresse` og `statusNokkel`. Med nginx og `$realpath_root` trengs ingen omlasting, så ingenting blir avbrutt. Blir en henting likevel stoppet, står det i statusen til oppdateringssiden, og neste ping henter på nytt etter `ventEtterFeil`.

### Sjekk

```bash
sudo -u deploy php /var/www/navigator/current/navigator/verktoy/utrull.php sjekk
node navigator/verktoy/test-drift.js https://navigator.eksempel.no    # fra en utviklermaskin
```

`sjekk` går gjennom konfig, mapper, eiere og rettigheter (blant annet at `utrulling.php` og `roller.php` ikke kan skrives av gruppen, at kømappa har sticky-bit og at låsfila er 0600), deploy key og `known_hosts`, og kontakten med GitHub (`git ls-remote`), uten å endre noe. Den skal gi `0 feil`.

### Cron eller systemd

Utrulleren kjøres som `deploy`, aldri som root eller `www-data` (den nekter). Velg én av disse:

```bash
# cron (e-post til MAILTO bare når noe er rullet ut eller noe nytt har gått galt):
sudo install -m 0644 /var/www/navigator/current/navigator/verktoy/utrulling/navigatoren-utrulling.cron.eksempel /etc/cron.d/navigatoren-utrulling
sudoedit /etc/cron.d/navigatoren-utrulling       # MAILTO

# eller systemd (timeren hvert minutt, og .path starter med en gang et ønske kommer i køen):
cd /var/www/navigator/current/navigator/verktoy/utrulling
sudo install -m 0644 navigatoren-utrulling.service.eksempel /etc/systemd/system/navigatoren-utrulling.service
sudo install -m 0644 navigatoren-utrulling.timer.eksempel /etc/systemd/system/navigatoren-utrulling.timer
sudo install -m 0644 navigatoren-utrulling.path.eksempel /etc/systemd/system/navigatoren-utrulling.path
sudo systemctl daemon-reload && sudo systemctl enable --now navigatoren-utrulling.timer navigatoren-utrulling.path
journalctl -u navigatoren-utrulling.service -n 50
```

Så den første kjøringen, som sjekker mot GitHub og setter statusen: `sudo -u deploy php /var/www/navigator/current/navigator/verktoy/utrull.php kjor` (skal si «Ingen endring»). Kjøringene kan ikke gå samtidig (låsfila `utrulling.laas`). Kommer flere push mens en utrulling pågår, tas bare den nyeste commit-en.

### Webhook i GitHub

Repoet → **Settings → Webhooks → Add webhook**:

| Felt | Verdi |
|---|---|
| Payload URL | `https://navigator.eksempel.no/api/github` |
| Content type | `application/json` |
| Secret | `github.hemmelighet` fra `utrulling.php` (64 tegn) |
| SSL verification | Enable |
| Which events | **Just the push event** |
| Active | på |

GitHub sender en `ping` med en gang; under **Recent Deliveries** skal den ha svar 200 `{"status":"ok"}`. En push til `main` gir 202 `{"status":"lagt i kø"}`, til andre grener 200 `ignorert`. Svarene: 401 feil signatur, 403 feil repo, 413 for stor kropp, 415 ikke JSON, 503 når hemmeligheten ikke er satt. En «Redeliver» av samme levering gir 200 `allerede mottatt` og gjør ingenting; bruk `utrull.php kjor --tving` i stedet.

### CSP-hashen med nginx

Med Apache følger CSP med utgaven (`.htaccess`). Med nginx står den i serverens eget oppsett. Endres det innebygde skriptet i `index.html`, feiler røyktesten etter byttet («CSP-hodet fra serveren tillater ikke skriptet i den nye index.html»), og det rulles tilbake. Gjør det slik: legg den nye hashen *ved siden av* den gamle i `script-src` i nginx-oppsettet (`script-src 'self' 'sha256-gammel' 'sha256-ny';`), `sudo nginx -t && sudo systemctl reload nginx`, og kjør `sudo -u deploy php …/utrull.php kjor --tving`. Den nye hashen står i feilmeldingen.

**La den gamle hashen stå** så lenge en utgave i `releases/` bruker den (de 5 siste utgavene). Ellers får en tilbakerulling til en slik utgave en CSP som stopper skriptet, og siden blir blank. `tilbake` ser det i røyktesten og bytter da tilbake til utgaven som kjørte. To hasher i `script-src` er ufarlig.

### Ekte adresser med nginx (fra 0.16.0)

Endres teksten på Om-siden i `assets/app.js`, må `api/om-tekst.json` lages på nytt med `node navigator/verktoy/bygg-om-tekst.js http://127.0.0.1:8765` (testene sier fra).

Sidene (`/pakke/…`, `/om` og forsiden) sendes av `side.php`. Med Apache følger reglene med utgaven. Med nginx må blokken «Sidene» fra `nginx.conf.eksempel` inn i serverens eget oppsett *før* utgaven rulles ut. Utelat `$|index\.html$|` først (ellers gir forsiden 404 til `side.php` er på plass), last nginx på nytt, rull ut, og legg det til etterpå. Mangler blokken, sier røyktesten «/om gir 404», og det rulles tilbake.

### Status og overvåking

```bash
sudo -u deploy php /var/www/navigator/current/navigator/verktoy/utrull.php status    # JSON; kode 0 når iOrden
curl -fsS -H "X-Oppdater-Nokkel: <nøkkel>" https://navigator.eksempel.no/api/utrulling
```

`/api/utrulling` tar `oppdatering.nokkel` fra `roller.php` (samme nøkkel som den eksterne pingen) eller `statusNokkel` fra `utrulling.php`, i hodet `X-Oppdater-Nokkel`, som `Authorization: Bearer` eller som `?nokkel=`. Uten nøkkel gir den 403. Svaret har `kjorende` (utgaven PHP faktisk kjører), `gjeldende` og `forrige`, `sistePaGren` (siste commit på `main` som er sett), `sisteSjekk`, `sisteForsok` (med `resultat`: `utrullet`, `ingen endring`, `venter på sjekker`, `avvist`, `tilbakerullet`, `tilbake manuelt`, `feilet` eller `installert`), `avvist`, `kjorer`, `henger`, `iKo` og `datahentingPagar`.

`"iOrden": true` betyr: siste forsøk gikk bra, ingen kjøring henger, siste vellykkede sjekk mot GitHub er nyere enn `maksAlder` (1 time), serveren kjører den nyeste commit-en på `main`, og PHP kjører den samme utgaven som `current` peker på. En enkelt nettfeil mot GitHub er i orden så lenge forrige sjekk er ny nok. Legg overvåkingen inn ved siden av den for datahentingen (avsnitt 7):

```cron
45 * * * * curl -fsS --max-time 30 -H @"$HOME/.navigator-nokkel" https://navigator.eksempel.no/api/utrulling | grep -q '"iOrden": true' || echo "tilganger.no: utrullingen fra GitHub er ikke i orden – se /api/utrulling og /var/lib/navigator-utrulling/logg/utrulling.logg"
```

Pingen kan også be om en sjekk av koden med en gang: `/api/oppdater?kode=1` (samme nøkkel). Svaret har da `"kode": "sjekk lagt i kø"`.

### Rulle tilbake for hånd

```bash
sudo -u deploy php /var/www/navigator/current/navigator/verktoy/utrull.php tilbake                  # til forrige utgave
sudo -u deploy php /var/www/navigator/current/navigator/verktoy/utrull.php tilbake 20261224T101500Z-1a2b3c4d5e6f
```

`tilbake` venter på en datahenting som pågår, og kjører `etterBytte` og røyktesten. Feiler røyktesten for utgaven det rulles tilbake til, byttes det tilbake til utgaven som kjørte, og kommandoen gir kode 1 (med `--tving` blir den nye utgaven stående likevel). Commit-en det ble rullet tilbake fra, rulles ikke ut igjen før det kommer en ny commit på `main` (eller med `kjor --tving`), også etter flere `tilbake` på rad. Så lenge en eldre utgave kjører enn den nyeste på `main`, melder statusen `"iOrden": false`, slik at det ikke blir glemt. Den varige løsningen er en ny commit på `main` som retter feilen (for eksempel `git revert` i en pull request).

### Sjekker i GitHub (valgfritt)

Med `'krevGronneSjekker' => true` under `github` i `utrulling.php` rulles en commit bare ut når alle sjekkene i GitHub for den (check runs, her jobbene i `.github/workflows/test.yml`) er ferdige og grønne. Uferdige sjekker gir `venter på sjekker` (prøves igjen hvert annet minutt i høyst `ventPaSjekkerMaks`, 1 time), og røde gir `avvist`. Utrulleren spør `api.github.com` og må nå den. For et privat repo trengs et token: GitHub → **Settings → Developer settings → Fine-grained tokens**, bare dette repoet, bare **Checks: Read-only**. Tokenet trengs bare av utrulleren, så legg det i en egen fil som bare `deploy` kan lese, ikke i `utrulling.php` (den kan webserveren lese):

```bash
sudo install -d -o deploy -g deploy -m 0700 /home/deploy/.config
sudo -u deploy sh -c 'umask 077; cat > /home/deploy/.config/navigator-github-token'   # lim inn tokenet, så Ctrl-D
```

og sett `'tokenFil' => '/home/deploy/.config/navigator-github-token'` under `github`. Standard er av: testene i Actions kjører uansett for hver pull request, og sjekkene før byttet på serveren gjelder alltid.

### Feilsøking

| Symptom | Årsak og løsning |
|---|---|
| Ingen levering under **Recent Deliveries**, eller tidsavbrudd | Feil Payload URL, eller brannmuren slipper ikke GitHub inn på 443. Reserven tar likevel commit-en innen 10 minutter. |
| 401 «Ugyldig signatur» | Secret i GitHub er ikke lik `github.hemmelighet`. |
| 503 «Automatisk oppdatering er ikke satt opp» | `utrulling.php` mangler eller kan ikke leses av `www-data` (skal være `deploy:www-data` 0640), eller hemmeligheten er kortere enn 32 tegn. |
| 202, men ingenting skjer | Cron eller systemd kjører ikke utrulleren, eller `deploy` kan ikke lese køen. Se `ls -la /var/lib/navigator-utrulling/ko/` og kjør `sudo -u deploy php …/utrull.php kjor` for hånd. |
| «Kjør utrulleren som eieren av /var/www/navigator» | Kjørt som root eller en annen bruker. Bruk `sudo -u deploy`. |
| «git fetch feilet: Permission denied (publickey)» | Deploy key mangler i GitHub, eller `sshNokkel` peker feil. «Host key verification failed»: `github.com` mangler i `known_hosts` ved siden av nøkkelen (se «Driftsbrukeren og deploy key»). |
| «avvist: Commit-en er ikke en etterkommer av den som kjører …» | Historikken på `main` er skrevet om eller spolt tilbake (force push). Sjekk hva som har skjedd, og kjør `kjor --tillat-tilbakespoling` hvis det er meningen. |
| «avvist: Utgaven bestod ikke sjekkene før byttet: php -l …» | Syntaksfeil, manglende fil eller feil CSP-hash i commit-en. Ingenting er byttet. Rett det med en ny commit på `main`. |
| «avvist: … /api/konto gir 500» | Ditt arbeidsområde feiler i den nye utgaven. Ingenting er byttet. Rett det med en ny commit på `main`. |
| «tilbakerullet: … kjørende commit … ikke …» | PHP kjører fortsatt den gamle koden: `etterBytte` mangler eller virker ikke (sudoers). Se tabellen over, og kjør `kjor --tving`. |
| «tilbakerullet: … CSP-hodet fra serveren …» | nginx med gammel hash, se «CSP-hashen med nginx». |
| Status `"henger": true` | En kjøring har gått lenger enn `hengerEtter` (15 minutter). Se loggen; neste kjøring tar over når låsen er ledig. |

Loggene: `/var/lib/navigator-utrulling/logg/utrulling.logg` (hver kjøring med årsak), `/var/lib/navigator-utrulling/ko/.webhook.logg` (hver levering med gyldig signatur: tid, leverings-id, hendelse og svar, uten kropp og signatur), `/var/lib/navigator-utrulling/ko/.webhook-avvist.logg` (kall uten gyldig signatur, holdt for seg så de ikke fortrenger de ekte leveringene), og `journalctl -u navigatoren-utrulling` eller e-posten fra cron. `sudo -u deploy php …/utrull.php sjekk` går gjennom konfig, mapper, rettigheter og kontakten med GitHub uten å endre noe.

Sikkerhetskopi (avsnitt 10): konfigen ligger nå i `delt/konfig/` (`roller.php` og `utrulling.php`, med hemmeligheten til webhooken); ta vare på den i passordhvelvet som før. Utgavene, `repo.git`, `delt/data/` og tilstandsmappa trengs ikke: koden hentes fra GitHub, og dataene hentes på nytt med oppdateringssiden.

## 13. Flytte fra webhotellet til egen server

Alt som må flyttes, er **lagringsmappa** og **`hemmelighet`** i `konfig/roller.php`. Det er ingen database. Koden kommer fra GitHub, og dataene hentes på nytt. Domenet og e-posten kan bli værende hos webhotellet; bare A- og AAAA-postene i DNS endres (la MX stå).

**En uke før**

1. Sett levetiden (TTL) på A- og AAAA-postene til 300 sekunder.
2. Pek et midlertidig navn (for eksempel `ny.tilganger.no`) til serveren, og kjør installasjonsskriptet med det navnet (øverst i denne veiledningen).
3. Kopier `hemmelighet` og `skribenter` fra webhotellets `konfig/roller.php` til serverens (`/var/www/navigator/delt/konfig/roller.php`). `hemmelighet` må være helt lik, ellers finnes ingen kontoer, og delingslenkene og avmeldingslenkene slutter å virke. Behold serverens egne `lagring`, `epost` og `oppdatering`.
4. Prøv flyttingen med en kopi av lagringsmappa (punkt 2 og 3 under). Logg inn på det midlertidige navnet, og se at arbeidsområdene er der. Slett kopien etterpå (`sudo rm -rf` på innholdet i `/var/lib/datanavigator`). Kjører pingen mot serveren mens kopien ligger der, kan brukere få varsler på e-post fra begge steder.

**Flyttedagen** (Utforsk og Datakart virker hele tiden; Ditt arbeidsområde er stengt noen minutter)

1. Steng for endringer: gi `konfig/roller.php` på webhotellet navnet `roller-flyttet.php`. `/api/konto` skal da svare `503`. Slett den ikke; den trengs hvis du må tilbake.
2. Last ned hele lagringsmappa med SFTP, også skjulte filer (`lagring/<tilfeldig navn>/`), og legg innholdet i `/var/lib/datanavigator`. `oppdatering-arbeid/` trengs ikke.
3. Rett eier og rettigheter: `sudo chown -R www-data:www-data /var/lib/datanavigator && sudo chmod -R u=rwX,go= /var/lib/datanavigator`.
4. Endre A- og AAAA-postene for `tilganger.no` til serveren. Når `dig +short tilganger.no` viser den nye adressen, kjører du installasjonsskriptet på nytt med `--domene tilganger.no --bytt-domene`.
5. Sjekk: `curl -s https://tilganger.no/api/konto` gir `401`, en innloggingslenke kommer fram på e-post, og arbeidsområdene er der. Kjør `node navigator/verktoy/test-drift.js https://tilganger.no`.
6. Slett hemmeligheten `TILGANGER_NOKKEL` i GitHub, så koden ikke lenger sendes til webhotellet. Serveren henter den selv (avsnitt 12, med webhooken).
7. Bytt nøkkelen i tjenesten som pinger `/api/oppdater`, til `oppdatering.nokkel` på serveren.

**Må du tilbake:** endre DNS-postene tilbake og gi `roller-flyttet.php` det gamle navnet. Endringer gjort på serveren i mellomtiden må i så fall kopieres tilbake: steng der først, og kopier lagringsmappa motsatt vei.

**Etter en uke:** slett lagringsmappa, `roller-flyttet.php` og de nedlastede kopiene. De har e-postadresser og hemmeligheter.

Tekstene du har endret med «Rediger tekster», ligger i `lagring/tekster.json` og følger med. Tekstkatalogen de bruker, og nynorsk og engelsk utgave er ikke i git, så lag dem etter hver ny utgave på egen server (`utrull.php` gjør det ikke):

```bash
python3 navigator/verktoy/bygg-testutgave.py --tekster
```

```bash
python3 navigator/verktoy/sprak.py
```
