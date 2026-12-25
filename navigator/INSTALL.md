# Installere og drifte Navigatøren

Denne veiledningen gjelder en vanlig Linux-server (LAMP) med Apache eller nginx. Den er prøvd på Ubuntu 24.04 med Apache 2.4.58 (mod_php, og med PHP-FPM 8.3) og med nginx 1.24 og PHP-FPM 8.3, alle med HTTPS.

Kommandoene står i den rekkefølgen de kjøres. Der ikke noe annet står, kjøres de fra rota av git-utsjekken, `/var/www/altinn-tilgangsmatrise` (der `navigator/` ligger). `node navigator/verktoy/test-drift.js` sjekker at oppsettet er riktig (se «Sjekk etter hver utrulling»). Bakgrunnen for valgene står i README, særlig i «Drift av Egne roller» (ROS-analysen) og «Oppdatere dataene».

Kort om hvordan Navigatøren kjører:

- **Siden** (`index.html`, `assets/`) er statiske filer. Webserveren leverer dem som de er.
- **API-et** er én PHP-fil, `api/index.php`. Alt under `/api/` går dit. Ingen andre PHP-filer skal kunne kjøres over HTTP.
- **Dataene** er flate JSON-filer i `navigator/data/`. Det trengs ingen database. Etter første henting ligger de i en versjonsmappe `data/.v-…`, og pekerfila `data/.aktiv` sier hvilken versjon som gjelder.
- **Egne roller** lagrer arbeidsområder, kontoer og lenker kryptert i en egen *lagringsmappe utenfor webroten*. Innlogging skjer med en lenke på e-post (SMTP).
- **Oppdateringen** av dataene startes av et kall fra en annen server («ekstern ping»), fordi serveren ikke trenger egen cron.

## 1. Krav

| Hva | Krav |
|---|---|
| Webserver | Apache 2.4.13 eller nyere med `mod_rewrite`, `mod_headers` og `mod_ssl` (og helst `mod_deflate`), med mod_php eller PHP-FPM. Eller nginx (prøvd med 1.24) med PHP-FPM. |
| PHP | 8.1 eller nyere (prøvd med 8.3). Støttet versjon med sikkerhetsoppdateringer. |
| PHP-utvidelser | `curl` (datahentingen), `json` (innebygd), `mbstring`, `sodium` (krypteringen i Egne roller; API-et svarer 503 uten den), `openssl` (TLS mot SMTP-tjeneren). Valgfritt: `apcu` (raskere oppslag), `posix`. På Ubuntu/Debian: `apt install php8.3-cli php8.3-curl php8.3-mbstring` (sodium, json og openssl følger med `php8.3-common`), og `libapache2-mod-php8.3` eller `php8.3-fpm`. |
| `memory_limit` | Minst **256M** for datahentingen (bruker opptil rundt 160 MB). Skriptet hever selv til 512M hvis `ini_set` er tillatt. Er grensen låst (`php_admin_value`), sett den til 512M. |
| `serialize_precision` | Må være **-1**, som er standard i PHP. Gamle `php.ini` kan ha 17. Da stopper datahentingen med en melding, fordi flyttallene i datafilene ellers blir feil. Sjekk med `php -i \| grep serialize_precision`, og for webserveren på status-siden til oppdateringen (feilen står i loggen). |
| Tidsavbrudd | Med PHP-FPM: `request_terminate_timeout` i poolen `0` eller minst `600`. Med mod_fcgid: `FcgidIOTimeout` og `FcgidBusyTimeout` minst 600. `max_execution_time` overstyres av skriptet. |
| Disk | Rundt 15 MB per dataversjon. To versjoner beholdes, og i tillegg kommer hurtigbufferen `data/.cache/`. Lagringsmappa er liten (noen kB per arbeidsområde). |
| Nett ut | HTTPS til `platform.altinn.no` og `altinncdn.no` (ikonene), og til SMTP-tjeneren (vanligvis port 587 eller 465). |
| E-post | En SMTP-tjeneste med TLS (STARTTLS på 587 eller implisitt TLS på 465) og innlogging, og SPF, DKIM og DMARC på avsenderdomenet. |
| HTTPS | Et gyldig sertifikat, for eksempel fra Let's Encrypt (certbot). Navigatøren skal bare tilbys over HTTPS. |

Node.js og Playwright trengs bare for testene, og helst på en annen maskin enn serveren. Python trengs ikke.

## 2. Mappestruktur og rettigheter

Eksemplene bruker disse stiene. Tilpass dem, men hold lagringsmappa og konfigen utenfor webroten eller sperret.

| Sti | Hva | Eier og rettighet |
|---|---|---|
| `/var/www/altinn-tilgangsmatrise/` | Git-utsjekk av repoet | Driftsbrukeren (her `deploy`), lesbar for alle: mapper 0755, filer 0644 |
| `…/navigator/` | Webroten (`DocumentRoot` / `root`) | Som over |
| `…/navigator/data/` | Datafilene fra git, og versjonsmappene, `.aktiv` og `.cache/` som PHP lager | `deploy:www-data`, **2775** (PHP må kunne skrive her; setgid gjør at nye filer får gruppen `www-data`) |
| `…/navigator/konfig/roller.php` | Konfig med hemmeligheter (ikke i git) | `root:www-data`, **0640** |
| `/var/lib/datanavigator/` | Lagringsmappa: Egne roller (kryptert), låsfil, status og logg for oppdateringen | `www-data:www-data`, **0700** (filene får 0600 automatisk) |
| `…/navigator/verktoy/`, `…/navigator/lagring/` | Verktøy og tester, og lagringen for utviklingsserveren | Sperret for HTTP. `lagring/` i webroten skal ikke brukes i drift (API-et nekter). |

`www-data` er webserverbrukeren på Debian og Ubuntu. Med PHP-FPM er det brukeren i poolen (`user =`). På et webhotell er det kontoens egen bruker. Kjør alle verktøyene på kommandolinjen som den samme brukeren, for eksempel `sudo -u www-data php …`, så filene får riktig eier.

```bash
sudo adduser --system --group deploy          # eller en eksisterende driftsbruker
sudo git clone https://github.com/<eier>/altinn-tilgangsmatrise.git /var/www/altinn-tilgangsmatrise
sudo chown -R deploy:deploy /var/www/altinn-tilgangsmatrise
cd /var/www/altinn-tilgangsmatrise
sudo chown deploy:www-data navigator/data && sudo chmod 2775 navigator/data
sudo install -d -o www-data -g www-data -m 0700 /var/lib/datanavigator
```

## 3. Apache

1. Installer: `sudo apt install apache2 libapache2-mod-php8.3 php8.3-curl php8.3-mbstring` (eller `php8.3-fpm` i stedet for mod_php, se kommentaren i eksempelfila).
2. Slå på modulene: `sudo a2enmod rewrite headers ssl` (mod_deflate er vanligvis på).
3. Kopier `navigator/apache-vhost.conf.eksempel` til `/etc/apache2/sites-available/datanavigator.conf`, og bytt ut vertsnavnet, stiene og sertifikatet.
4. Skjul versjonen: sett `ServerTokens Prod` i `/etc/apache2/conf-available/security.conf`.
5. `sudo a2dissite 000-default && sudo a2ensite datanavigator && sudo apachectl configtest && sudo systemctl reload apache2`.

Dette står i eksempelfila og i `.htaccess`-filene, og må være med:

- `AllowOverride All` for webroten. `.htaccess` sender `/api/*` til `api/index.php` (med flagget `B`, så Apache 2.4.56+ ikke avviser ruter med mellomrom med 403), sperrer `verktoy/`, `data/`, `lagring/`, `konfig/`, skjulte filer, `router.php` og filtypene `.py .md .ser .tmp .eksempel .logg`, og setter sikkerhetshodene. Undermappene har i tillegg egne `.htaccess` med `Require all denied`, og vhost-fila sperrer de samme mappene med `<Directory>`. Kan du ikke bruke `AllowOverride All`, må alt fra `.htaccess`-filene flyttes inn i vhost-fila.
- `CGIPassAuth On` (i `api/.htaccess`), så `Authorization: Bearer <nøkkel>` når oppdateringssiden. Uten den virker bare hodet `X-Oppdater-Nokkel`.
- `AllowEncodedSlashes NoDecode` (i vhost-fila), så en id med `%2F` får 400 fra API-et og ikke 404 fra Apache.
- Port 80 sender videre til HTTPS, og HSTS står i ett år.
- Med PHP-FPM: `SetHandler "proxy:unix:/run/php/php8.3-fpm.sock|fcgi://localhost"` for `.php`, `a2dismod php8.3 mpm_prefork && a2enmod mpm_event proxy_fcgi`, og kravene til poolen under «nginx». Apache sender da API-svarene uten `Content-Length` (chunked, eller med `Connection: close` til HTTP/1.0-klienter). Det er lov og virker; `test-api.php` godtar det.

## 4. nginx og PHP-FPM

1. Installer: `sudo apt install nginx php8.3-fpm php8.3-curl php8.3-mbstring`.
2. Kopier `navigator/nginx.conf.eksempel` til `/etc/nginx/sites-available/datanavigator`, og bytt ut vertsnavnet, stiene, sertifikatet og PHP-versjonen i `fastcgi_pass`. Har serveren ikke IPv6, fjerner du linjene `listen [::]…`.
3. `sudo rm /etc/nginx/sites-enabled/default; sudo ln -s ../sites-available/datanavigator /etc/nginx/sites-enabled/`, så `sudo nginx -t && sudo systemctl reload nginx`.
4. Poolen (`/etc/php/8.3/fpm/pool.d/www.conf`), og deretter `sudo systemctl restart php8.3-fpm`:

   ```ini
   request_terminate_timeout = 600
   php_admin_value[memory_limit] = 512M
   ```

`.htaccess` virker ikke med nginx. Derfor står alt i serverblokken: sperrene, sikkerhetshodene, `try_files`, og at bare `api/index.php` kjøres (`location ~ \.php$ { return 403; }`). `PATH_INFO` er stien slik klienten sendte den (`$request_uri` uten spørrestreng, via `map`), så API-et selv avviser ugyldige id-er. `fastcgi_hide_header` gjør at hodene som PHP og nginx begge setter, bare står én gang. Endrer du `navigator/.htaccess`, må nginx-oppsettet endres på samme måte. `test-drift.js` sjekker at sikkerhetshodene er like.

## 5. Konfig

```bash
cd /var/www/altinn-tilgangsmatrise
sudo install -o root -g www-data -m 0640 navigator/konfig/roller.php.eksempel navigator/konfig/roller.php
sudoedit navigator/konfig/roller.php
```

Fila eies av `root` og kan leses av gruppen `www-data` (0640). Da kan PHP lese den, men ikke endre den.

Fyll inn:

| Nøkkel | Verdi |
|---|---|
| `lagring` | `/var/lib/datanavigator` (utenfor webroten, eid av `www-data`, 0700) |
| `basisUrl` | `https://navigator.eksempel.no/`. Lenkene i e-postene peker hit. Må begynne med `https://`. |
| `hemmelighet` | 64 tilfeldige tegn: `openssl rand -hex 32`. Gir konto-id-ene (HMAC av e-postadressen) og delingslenkene. Byttes den, finnes ikke kontoene lenger, og alle delingslenker slutter å virke. |
| `hovednokkel` | Hovednøkkelen for krypteringen av lagringen: `openssl rand -base64 32` (eller `php navigator/verktoy/roller-krypter.php ny-nokkel`). Den kan i stedet stå i miljøvariabelen `DATANAVIGATOR_HOVEDNOKKEL` (`SetEnv` i vhost-fila, eller `env[DATANAVIGATOR_HOVEDNOKKEL]` i FPM-poolen), som går foran. Står den i miljøet, må `roller-krypter.php` få den samme variabelen. Se README, «Kryptering av lagringen». |
| `godtaUkryptert` | `false` (standard). Med `true` leses ukrypterte filer, og da kan den som kan skrive i lagringsmappa, men ikke har hovednøkkelen, legge inn en falsk konto. Oppgraderer du fra en utgave uten kryptering, kjør heller `sudo -u www-data php navigator/verktoy/roller-krypter.php migrer`. |
| `epost` | `metode => 'smtp'`, `fra` (avsenderadressen på domenet med SPF/DKIM/DMARC), `fraNavn => 'Navigatøren'`, og `smtp`: `vert`, `port` (587 med `kryptering => 'tls'`, eller 465 med `'ssl'`), `bruker`, `passord`, `tidsavbrudd` (15). Har SMTP-tjeneren et sertifikat fra en intern CA, sett `cafil` til CA-fila. Sertifikatet sjekkes alltid. Uten STARTTLS hos tjeneren sendes ingenting. |
| `oppdatering.nokkel` | Nøkkelen den eksterne pingen bruker, minst 32 tegn: `openssl rand -hex 32`. Uten nøkkel er oppdateringssiden stengt (403). |
| `grenser` | Rate-begrensningen. Standardverdiene passer vanligvis. |

Konfigfila har hemmeligheter. Den skal aldri i git (den står i `navigator/.gitignore`), aldri i lagringsmappa (API-et nekter da å kjøre) og aldri i samme sikkerhetskopi som lagringsmappa. Endringer gjelder med en gang, eller etter høyst 2 sekunder med opcache (`opcache.revalidate_freq`). Med `opcache.validate_timestamps=0` må PHP startes på nytt.

Sjekk at Egne roller er satt opp: `curl -s https://navigator.eksempel.no/api/konto` skal gi `401` med `"kode":"ikke-innlogget"`. Får du `503`, står årsaken i svaret, se «Feilsøking».

## 6. Første datahenting

Datafilene i git virker med en gang, så Navigatøren kan brukes før første henting. Første henting gjøres helst med oppdateringssiden. Den skriver en ny versjonsmappe og setter `data/.aktiv`, og rører ikke filene fra git:

```bash
curl -fsS --max-time 30 -H "X-Oppdater-Nokkel: <nøkkel>" "https://navigator.eksempel.no/api/oppdater?tving=1"
# {"status": "startet"}  – hentingen tar et par minutter; følg med på status:
curl -fsS -H "X-Oppdater-Nokkel: <nøkkel>" "https://navigator.eksempel.no/api/oppdater?status=1"
```

Når `"iOrden": true` står i status (forrige henting lyktes, ingen henger, og den er nyere enn et døgn), er de nye dataene i bruk. Loggen er `/var/lib/datanavigator/logg/oppdatering.logg`. Den roteres selv: over 1 MB flyttes den til `oppdatering.logg.1`. Feiler hentingen, står det i loggen hvorfor, og de gamle dataene gjelder fortsatt.

Det samme kan gjøres fra kommandolinjen, fra rota av utsjekken:

```bash
sudo -u www-data php navigator/verktoy/bygg-data.php --versjonert --maks-fall 0.3
```

`--versjonert` skriver en ny versjonsmappe og setter `data/.aktiv`, som oppdateringssiden. Bruk alltid det på serveren. Uten `--versjonert`, og når `data/.aktiv` ikke finnes, skriver skriptet rett over datafilene fra git i `data/`. Da stopper neste `git pull` med «Your local changes … would be overwritten» (se «Oppdatere koden»). `--maks-fall 0.3` avviser nye data der tallene har falt mer enn 30 %, som oppdateringssiden gjør. En kjøring fra kommandolinjen står ikke i statusen til oppdateringssiden, så overvåkingen med `?status=1` ser den ikke.

## 7. Ekstern ping

En annen server (eller en overvåkingstjeneste som kan sende egne hoder) kaller oppdateringssiden jevnlig. Siden henter bare når forrige vellykkede henting er eldre enn `minsteAvstand` (standard 6 timer), og venter `ventEtterFeil` (30 minutter) etter en feil. Kall hver time er derfor nok, og hyppigere kall gjør ingenting.

På den eksterne serveren lager du en egen bruker og legger nøkkelen i en fil som bare den brukeren kan lese. Da står den verken i crontab, i prosesslista (`ps`) eller i tilgangsloggen på Navigatøren-serveren:

```bash
sudo adduser --disabled-password --gecos '' navigator-ping
sudo -u navigator-ping sh -c 'umask 077; printf "X-Oppdater-Nokkel: %s\n" "<nøkkel>" > ~/.navigator-nokkel'
sudo crontab -u navigator-ping -e
```

```cron
# Navigatøren: be om ny henting hver time (17 over, ikke på hel time). Svaret kommer på under ett sekund.
# --max-time 30: gi opp etter 30 s. --retry 2: prøv igjen ved nettfeil og 5xx. -f: kode 22 ved 403 (feil nøkkel), så cron sender e-post.
17 * * * * curl -fsS --max-time 30 --retry 2 --retry-delay 60 -H @"$HOME/.navigator-nokkel" https://navigator.eksempel.no/api/oppdater >/dev/null
# Overvåking hver morgen: varsle (cron sender utskriften på e-post) hvis siste henting feilet, henger eller er eldre enn et døgn.
40 6 * * * curl -fsS --max-time 30 -H @"$HOME/.navigator-nokkel" "https://navigator.eksempel.no/api/oppdater?status=1" | grep -q '"iOrden": true' || echo "Navigatøren: datahentingen er ikke i orden (feilet, henger eller er eldre enn et døgn) – se ?status=1 og /var/lib/datanavigator/logg/oppdatering.logg"
```

`"iOrden": true` betyr at forrige henting lyktes, at ingen henting henger (`"henger"`), og at siste vellykkede henting (`"sisteVellykkede"`) er nyere enn `maksAlder` i konfig (standard 24 timer). Sjekk ikke bare `"lyktes"`: den beholder verdien fra forrige kjøring mens en ny kjøring pågår eller henger, og når pingen har stoppet.

`-H @fil` krever curl 7.55 eller nyere. Kan tjenesten ikke sende egne hoder, går `?nokkel=<nøkkel>` også an, men da havner nøkkelen i tilgangsloggene. Svarene er beskrevet i README, «Drift: automatisk oppdatering uten cron».

## 8. Sjekk etter hver utrulling

Fra en maskin med Node.js og Playwright (for eksempel en utviklermaskin med repoet):

```bash
node navigator/verktoy/test-drift.js https://navigator.eksempel.no
OPPDATER_NOKKEL=<nøkkel> node navigator/verktoy/test-drift.js https://navigator.eksempel.no --oppdater   # med en full henting
```

Testen sjekker sikkerhetshodene (CSP, HSTS, nosniff, X-Frame-Options, Referrer-Policy, Permissions-Policy og Cross-Origin-Opener-Policy, at hvert hode bare står én gang, og ingen versjon i `Server`) og at `http://` sender videre. Den sjekker også at `verktoy/`, `data/`, `konfig/`, `lagring/`, skjulte filer, eksempelfiler og andre PHP-filer gir 403 eller 404, også med `%2F`, `//` og `../`, og at oppdateringssiden avviser feil nøkkel. Til slutt åpner den forsiden, et område, en pakke, en tjeneste, Datakart i begge visningene og Egne roller i Chromium, uten konsollfeil og uten brudd på CSP. `--uten-nettleser` hopper over Chromium. `php navigator/verktoy/test-api.php https://navigator.eksempel.no` sjekker API-et grundigere. Begge rører bare data som er offentlige. `test-drift.js` sender ingen e-post og lager ingen konto. Bare med `--smtp-mappe <mappe>` (SMTP-tjeneren for test, se «Feilsøking») ber den om en innloggingslenke til en adresse på det reserverte domenet `.invalid`, logger inn med lenken og sletter arbeidsområdet og kontoen etterpå. Den brukte lenken ryddes bort av seg selv etter et døgn.

Sikkerhetshodene står tre steder: `navigator/.htaccess` (fasit), `nginx.conf.eksempel` og `router.php` (utviklingsserveren). CSP tillater bare det innebygde skriptet i `index.html` med hashen. Endres det skriptet, skriver `test-api.php` ut den nye hashen, og den må byttes alle tre stedene og i nginx-oppsettet på serveren.

## 9. Oppdatere koden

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
- Har `konfig/roller.php.eksempel` fått nye nøkler, legges de inn i `konfig/roller.php` ved behov. Standardverdiene gjelder ellers.
- `git pull` endrer ikke dataene som er i bruk, så lenge `data/.aktiv` finnes. Vil du bruke nye datafiler fra git, sletter du `data/.aktiv`, eller du venter til neste henting.
- Viser `git status` endrede filer i `navigator/data/`, er `bygg-data.php` kjørt uten `--versjonert` før `data/.aktiv` fantes. Da stopper `git pull`. Legg filene fra git tilbake med `sudo -u deploy git checkout -- navigator/data`, og hent på nytt med oppdateringssiden (eller `bygg-data.php --versjonert`).
- Rettighetene på `data/` (2775) og `konfig/roller.php` (0640) beholdes av git. Sjekk dem hvis du har klonet på nytt.

## 10. Sikkerhetskopi og gjenoppretting

Dette trengs for å gjenopprette:

| Hva | Hvor | Hvordan |
|---|---|---|
| Lagringsmappa | `/var/lib/datanavigator/` | Daglig kopi med eiere og rettigheter, i en mappe bare root kan lese: `sudo install -d -m 0700 /backup` én gang, så `sudo sh -c 'umask 077; tar -C /var/lib -czpf /backup/datanavigator-$(date +%F).tar.gz datanavigator'`. Arkivet får da rettighet 0600. Innholdet er kryptert, bortsett fra metadata som `nokler/`, `grenser/` og oppdateringsloggen (se README). |
| Hovednøkkelen | `hovednokkel` i konfig, eller `DATANAVIGATOR_HOVEDNOKKEL` | **Separat**, i kommunens passordhvelv, aldri i samme sikkerhetskopi som lagringsmappa. Uten den kan kontoene, endringsloggene og arbeidsområdene ikke åpnes for redigering. Arbeidsområdene kan da bare leses med delingslenkene. |
| Hemmeligheten | `hemmelighet` i konfig | Også i passordhvelvet. Uten den samme verdien finnes ikke kontoene (konto-id-ene er HMAC av e-postadressen med den), og delingslenkene virker ikke. |
| Resten av konfigen | `konfig/roller.php` | SMTP-passordet og nøkkelen til oppdateringssiden kan lages på nytt. Ta gjerne vare på hele fila i passordhvelvet. |
| Koden og dataene | git og `data/` | Trengs ikke. Koden hentes fra git, og dataene hentes på nytt med oppdateringssiden. |

Ta sikkerhetskopien uten konfigfila og uten miljøet (vhost-fila eller FPM-poolen med `DATANAVIGATOR_HOVEDNOKKEL`), eller lagre dem adskilt. Ellers ligger nøkkelen ved siden av dataene den beskytter. Sikkerhetskopier skal slettes etter avtalt tid (README, «Lagringstid»). En gammel sikkerhetskopi kan ha med kontoer og arbeidsområder som er slettet siden.

Gjenoppretting:

```bash
cd /var/www/altinn-tilgangsmatrise
sudo tar -C /var/lib -xzpf /backup/datanavigator-<dato>.tar.gz      # til en tom /var/lib/datanavigator
sudo chown -R www-data:www-data /var/lib/datanavigator && sudo chmod 0700 /var/lib/datanavigator
# Legg hovednokkel og hemmelighet fra passordhvelvet inn i navigator/konfig/roller.php (0640 root:www-data), så:
sudo -u www-data php navigator/verktoy/roller-krypter.php status
curl -fsS -H "X-Oppdater-Nokkel: <nøkkel>" "https://navigator.eksempel.no/api/oppdater?tving=1"   # nye data
```

`status` skriver én linje per mappe, for eksempel `kontoer: 3 kryptert med den gjeldende hovednøkkelen, 0 med en tidligere, 0 ukryptert, 0 med en hovednøkkel som ikke er satt opp, 0 avvist (skadet eller endret)`, og til slutt `Sist skrevet med: den gjeldende hovednøkkelen`. Alt er i orden når tallene for «ukryptert», «med en hovednøkkel som ikke er satt opp» og «avvist» er 0 i alle mappene, og utgangskoden er 0. Er tallet for «med en hovednøkkel som ikke er satt opp» over 0, eller står det «Sist skrevet med: en hovednøkkel som ikke er satt opp», er hovednøkkelen feil (kode 1). API-et svarer da 503 «hovednokkel» og lager eller endrer ingen filer, heller ikke for nye brukere. «Avvist» betyr at filene er endret, og API-et svarer 500 «skadet». Gjenopprettes lagringsmappa til en ny server, må `basisUrl` peke på den nye adressen.

## 11. Feilsøking

Loggene: PHPs feillogg, med linjer som begynner med `Navigatøren-roller:`, `Navigatøren-API:` og `Navigatøren-oppdatering:`. Med Apache og mod_php står den i `/var/log/apache2/datanavigator-error.log`. Apache skriver tegn utenfor ASCII med kode, så der står `Navigat\xc3\xb8ren-roller:`. Søk derfor med `grep -E 'Navigat(ø|\\xc3\\xb8)ren-'` (eller bare `grep 'ren-roller:'`), som virker i begge loggene. Med nginx og PHP-FPM står den i `/var/log/nginx/datanavigator-error.log` som `FastCGI sent in stderr: "PHP message: …"`, så lenge `error_log` ikke er satt i poolen. Oppdateringen logger i `/var/lib/datanavigator/logg/oppdatering.logg` (roteres ved 1 MB). Har du ellers lagt loggfiler i lagringsmappa (for eksempel fra cron), roter dem med logrotate. E-postadresser skrives aldri i feilloggen (de byttes ut med `[e-post]`), og nøkler og passord står aldri der.

| Symptom | Årsak og løsning |
|---|---|
| `/api/…` gir 404 fra Apache (HTML, ikke JSON) | `mod_rewrite` er ikke på, eller `AllowOverride` er ikke `All`. |
| `/api/…` gir 403 fra Apache med «AH10411» i feilloggen | Gammel `api/.htaccess` uten flagget `B`. Oppdater koden. |
| Siden er blank, og konsollen sier «Refused to execute inline script» | Hashen i CSP stemmer ikke med skriptet i `index.html`. `php navigator/verktoy/test-api.php <adresse>` skriver ut den riktige. Bytt den i `.htaccess`, nginx-oppsettet og `router.php`. |
| Egne roller: 503 «… ikke ferdig satt opp (…)» | Årsaken står i parentesen: konfig mangler, e-post i logg-modus, `basisUrl` ikke `https://`, lagringen i webroten, konfigfila i lagringsmappa, SMTP uten TLS, eller hovednøkkelen mangler eller ikke er 32 byte. |
| 503 med kode `hovednokkel` | Hovednøkkelen er feil (for eksempel etter en flytting), eller en tidligere nøkkel mangler under rotasjon. Ingenting er skrevet over, og det lages ingen nye filer. Sett riktig nøkkel og sjekk med `roller-krypter.php status`. Feilloggen sier om det er en enkelt fil, eller at lagringen ble sist skrevet med en annen nøkkel (`lagring/.hovednokkel-id` har id-en, ikke nøkkelen). Er nøkkelen virkelig tapt, kan arbeidsområdene bare leses med delingslenkene. |
| 500 med kode `skadet` | En fil i lagringsmappa er endret, byttet eller flyttet, eller den er ukryptert og `godtaUkryptert` er `false`. Feilloggen sier hvilken. Gjenopprett fila fra sikkerhetskopien, eller kjør `roller-krypter.php migrer` hvis den er fra en utgave før krypteringen. |
| 503 med kode `epost`, «Vi fikk ikke sendt e-posten akkurat nå …» | SMTP feilet. Feilloggen har linjen `Navigatøren-roller: e-post feilet: SMTP: …`: «får ikke kontakt» (vert, port eller brannmur), «STARTTLS feilet (sertifikatet kunne ikke godkjennes)» (sertifikatet passer ikke til `vert`, eller `cafil` mangler for en intern CA), «CA-fila i cafil kan ikke leses av PHP-brukeren» (feil sti, mappa eller fila kan ikke leses av `www-data`, eller fila ligger i `/tmp`, som Apache ikke ser med `PrivateTmp=true`), «tjeneren tilbyr ikke STARTTLS» (bruk port 587 med `tls` eller 465 med `ssl`), «uventet svar (innlogging): 535» (feil bruker eller passord), «uventet svar (RCPT TO): 550» (tjeneren avviser mottakeren eller avsenderen), eller «tidsavbrudd». En invitasjon som ikke kom fram, er lagret og kan sendes på nytt. Varselet før sletting prøves igjen ved neste rydding. |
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
