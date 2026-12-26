#!/usr/bin/env bash
# tilganger.no – automatisk test av installasjonsskriptet (navigator/verktoy/installer-server.sh).
#
# BARE PÅ EN TESTMASKIN ELLER I EN CONTAINER, IKKE I CI OG ALDRI PÅ EN SERVER I DRIFT: testen kjører som root, sletter
# /var/www/navigator, /var/lib/navigator-utrulling, /var/lib/datanavigator, driftsbrukeren deploy, vhosten
# datanavigator.conf, sudoers-regelen og cron-fila for tilganger.no, bytter Apache til mod_php, og installerer pakker
# med apt (installasjonsskriptet gjør det). Krever Ubuntu/Debian med apache2 og libapache2-mod-php.
#
#   sudo bash navigator/verktoy/test-installer.sh --ja-slett-testoppsettet [--raadata <mappe>] [--gren main] [--uten-nettleser]
#   sudo bash navigator/verktoy/test-installer.sh --rydd          # fjern bare testoppsettet
#
# Uten nett mot github.com og Altinn: koden hentes fra en lokal git daemon (et bart repo der grenen main har filene i
# denne utsjekken), vertsnøkkelen til github.com kommer fra en fil med GitHubs ed25519-nøkkel (sjekkes som før),
# dataene bygges fra lagrede rådata (--raadata, standard /var/lib/navigator-raadata; lages med
# «php navigator/verktoy/bygg-data.php --lagre-kilder <mappe>» på en maskin med nett, pluss altinn-data.js fra rota av
# repoet), sertifikatet er selvsignert (egen test-CA), og e-posten går til SMTP-tjeneren for test (test-smtp.php tjener).
# navigator.eksempel.no og annet.eksempel.no legges i /etc/hosts.
#
# Testen (fra rent oppsett, med et annet nettsted, annet.eksempel.no med PHP, som ikke skal merke noe):
#   0. en annen tjener på port 443 og mod_ssl av: skriptet stopper før det endrer Apache; uten terminal: stopper med en
#      gang
#   1. første kjøring uten spørsmål: skal gi kode 0 og bare ✔
#   2. eiere og rettigheter, at loggen og skjermen ikke har hemmelighetene, at sammendraget har dem (0600), og at det
#      andre nettstedet virker med sine egne PHP-innstillinger
#   3. andre kjøring: kode 0, og ingenting er endret (samme hemmeligheter, konfig, vhost, utgave og data); feil
#      SMTP-passord gir ✘ i sluttsjekken
#   4. feil fingeravtrykk for github.com: skriptet stopper uten å lagre nøkkelen; deploy kan ikke få root til å endre
#      filer (symlenke som known_hosts, roller.php byttet ut); en deploy-bruker som brukes til noe annet (gruppe,
#      skall, sudo, hjemmemappe et annet sted), stopper skriptet uten å endre noe
#   5. domenet: skrivefeil uten DNS stopper før noe endres; bytte av domene med --bytt-domene og tilbake
#   6. Let's Encrypt med en falsk certbot: feiler den, fjernes den midlertidige vhosten igjen; ellers HTTP-01 mot
#      webroten med vhosten bare på port 80
#   7. med spørsmål i en terminal (script): bare Enter endrer ingenting (også med et eget sertifikat); pausen for
#      deploy key med feilmeldingen fra git; webhook-pausen ser en «Redeliver» som kommer mens den spør
#   8. test-api.php og 9. test-drift.js (Chromium hvis Playwright finnes, og innlogging med e-post) mot resultatet
# Avslutter med kode 0 når alt er grønt. Testen tar 3–4 minutter (webhook-pausen venter ett minutt).
# shellcheck disable=SC2016 # PHP-kode og bash -c i enkle anførselstegn skal ikke utvides her
set -euo pipefail

HER=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO_ROT=$(cd "$HER/../.." && pwd)
INSTALLER=$HER/installer-server.sh
DOMENE=navigator.eksempel.no
DOMENE2=navigator2.eksempel.no
ANNET=annet.eksempel.no
TEST=/var/lib/navigator-installer-test
SSL=/etc/ssl/navigator-installer-test
SMTP_MAPPE=/var/lib/navigator-smtp-test
RAADATA=/var/lib/navigator-raadata
GREN=main
UTEN_NETTLESER=0
JA=0
BARE_RYDD=0
while [ $# -gt 0 ]; do
    case "$1" in
        --ja-slett-testoppsettet) JA=1 ;;
        --rydd) BARE_RYDD=1 ;;
        --raadata) RAADATA=$2; shift ;;
        --gren) GREN=$2; shift ;;
        --uten-nettleser) UTEN_NETTLESER=1 ;;
        -h|--hjelp) sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "Ukjent valg: $1" >&2; exit 2 ;;
    esac
    shift
done
if [ -n "${CI:-}${GITHUB_ACTIONS:-}" ]; then
    echo "test-installer.sh kjøres ikke i CI (krever root, apt og en maskin som kan ryddes). Hoppet over."
    exit 0
fi
[ "$(id -u)" -eq 0 ] || { echo "Kjør som root (sudo)." >&2; exit 1; }
if [ "$JA" != 1 ] && [ "$BARE_RYDD" != 1 ]; then
    echo "Testen sletter oppsettet til tilganger.no på denne maskinen. Bare på en testmaskin/container:" >&2
    echo "  sudo bash $0 --ja-slett-testoppsettet" >&2
    exit 2
fi

OK=0
FEIL=0
sjekk() { # sjekk <navn> <kommando …>
    local navn=$1
    shift
    if "$@" >/dev/null 2>&1; then OK=$((OK + 1)); echo "  ok    $navn"; else FEIL=$((FEIL + 1)); echo "  FEIL  $navn"; fi
}
tittel() { echo; echo "== $* =="; }

rydd() {
    tittel "Rydder testoppsettet"
    pkill -f "git daemon.*navigator-installer-test" 2>/dev/null || true
    pkill -f "test-smtp.php tjener 2525" 2>/dev/null || true
    pkill -f "navigator-installer-test-443" 2>/dev/null || true
    if [ -e /etc/apache2/sites-enabled/datanavigator.conf ]; then a2dissite -q datanavigator || true; fi
    if [ -e /etc/apache2/sites-enabled/annet-test.conf ]; then a2dissite -q annet-test || true; fi
    rm -f /etc/apache2/sites-available/datanavigator.conf /etc/apache2/sites-available/annet-test.conf
    rm -rf /var/www/navigator /var/www/altinn-tilgangsmatrise /var/lib/navigator-utrulling /var/lib/datanavigator \
        /var/www/letsencrypt /var/www/annet-test /var/backups/navigatoren "$TEST" "$SSL" "$SMTP_MAPPE"
    rm -f /etc/sudoers.d/navigatoren-utrulling /etc/sudoers.d/zz-navigator-installer-test /etc/cron.d/navigatoren-utrulling \
        /root/navigatoren-oppsett.txt /var/log/navigatoren-installasjon.log /root/navigator-installer-test-offer
    if id deploy >/dev/null 2>&1; then pkill -u deploy 2>/dev/null || true; userdel -r deploy 2>/dev/null || userdel deploy; fi
    rm -rf /home/deploy "/etc/letsencrypt/live/$DOMENE" "/etc/letsencrypt/live/$DOMENE2" # bare testsertifikatene fra den falske certbot
    rm -f /tmp/navigator-installer-test-uid
    sed -i "/ $DOMENE\$/d; / $DOMENE2\$/d; / $ANNET\$/d" /etc/hosts
    echo "  ryddet"
}
rydd
[ "$BARE_RYDD" = 1 ] && exit 0

for f in rules.json altinn-data.js; do
    [ -f "$RAADATA/$f" ] || { echo "Mangler $RAADATA/$f (rådata for testmodus, se --raadata)." >&2; exit 1; }
done

tittel "Forbereder: Apache med mod_php, et annet nettsted, test-CA, git daemon og SMTP-tjener"
export DEBIAN_FRONTEND=noninteractive
command -v apache2ctl >/dev/null || { echo "apache2 er ikke installert." >&2; exit 1; }
# cron trengs for utrulleren; uten systemd må testen starte den selv (under).
dpkg-query -W -f='${Status}' cron 2>/dev/null | grep -q 'install ok installed' || apt-get install -y -q cron >/dev/null
PHPV=$(find /etc/apache2/mods-available -name 'php*.load' -printf '%f\n' | sed -n 's/^php\([0-9.]*\)\.load$/\1/p' | sort -V | tail -n 1)
[ -n "$PHPV" ] || { echo "libapache2-mod-php er ikke installert." >&2; exit 1; }
nginx -s stop 2>/dev/null || true
pkill -f "php-fpm: master" 2>/dev/null || true
apache2ctl stop 2>/dev/null || true
sleep 1
a2dismod -q mpm_event proxy_fcgi 2>/dev/null || true
a2enmod -q mpm_prefork "php$PHPV" >/dev/null
a2ensite -q 000-default >/dev/null
a2dissite -q default-ssl 2>/dev/null || true
a2dismod -q -f ssl 2>/dev/null || true # skriptet skal slå den på (og først sjekke port 443)
# Ubuntus standard (skriptet skal sette Prod)
sed -i -E 's/^ServerTokens .*/ServerTokens OS/' /etc/apache2/conf-available/security.conf
printf '127.0.0.1 %s\n127.0.0.1 %s\n127.0.0.1 %s\n' "$DOMENE" "$DOMENE2" "$ANNET" >>/etc/hosts

# Et annet nettsted med PHP: PHP-innstillingene for tilganger.no skal ikke gjelde her.
install -d -m 0755 /var/www/annet-test
cat >/var/www/annet-test/index.php <<'PHP'
<?php echo 'memory_limit=', ini_get('memory_limit'), ' serialize_precision=', ini_get('serialize_precision'), "\n";
PHP
cat >/etc/apache2/sites-available/annet-test.conf <<EOF
<VirtualHost *:80>
    ServerName $ANNET
    DocumentRoot /var/www/annet-test
</VirtualHost>
EOF
a2ensite -q annet-test >/dev/null

# Test-CA og sertifikat for navigator.eksempel.no
install -d -m 0755 "$SSL"
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj '/CN=tilganger.no test-CA' -keyout "$SSL/ca.key" -out "$SSL/ca.pem" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=$DOMENE" -keyout "$SSL/server.key" -out "$SSL/server.csr" 2>/dev/null
printf 'subjectAltName=DNS:%s,DNS:%s\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n' "$DOMENE" "$DOMENE2" >"$SSL/ext.cnf"
openssl x509 -req -in "$SSL/server.csr" -CA "$SSL/ca.pem" -CAkey "$SSL/ca.key" -CAcreateserial -days 30 -extfile "$SSL/ext.cnf" -out "$SSL/server.pem" 2>/dev/null
cat "$SSL/server.pem" "$SSL/ca.pem" >"$SSL/fullchain.pem"
chmod 0644 "$SSL/ca.pem" "$SSL/fullchain.pem"
chmod 0600 "$SSL/ca.key" "$SSL/server.key"

# Lokal git-kilde: et bart repo der grenen $GREN har én commit med filene i denne utsjekken slik de er nå (også det som
# ikke er committet, som om det var flettet inn i main), servert av git daemon (som GitHub, men uten SSH).
install -d -m 0755 "$TEST/git" "$TEST/kilde"
git -C "$REPO_ROT" ls-files -z --cached --others --exclude-standard | (cd "$REPO_ROT" && tar --null -T - -cf -) | tar -x -C "$TEST/kilde"
git -C "$TEST/kilde" init --quiet --initial-branch="$GREN"
git -C "$TEST/kilde" add -A
git -C "$TEST/kilde" -c user.name=test -c user.email=test@eksempel.invalid commit --quiet -m "Test: innholdet i $(git -C "$REPO_ROT" rev-parse --short HEAD)"
git clone --quiet --bare "$TEST/kilde" "$TEST/git/navigator.git"
git daemon --reuseaddr --listen=127.0.0.1 --port=9418 --base-path="$TEST/git" --export-all --detach \
    --pid-file="$TEST/git-daemon.pid" "$TEST/git"
sleep 1
git ls-remote "git://127.0.0.1/navigator.git" "refs/heads/$GREN" >/dev/null

# Vertsnøkkelen til github.com slik ssh-keyscan gir den (GitHubs publiserte ed25519-nøkkel), og en med feil nøkkel.
echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' >"$TEST/keyscan-riktig"
ssh-keygen -q -t ed25519 -N '' -f "$TEST/falsk" -C x
echo "github.com $(cut -d' ' -f1,2 "$TEST/falsk.pub")" >"$TEST/keyscan-falsk"

# SMTP-tjeneren for test, som www-data (mappa utenfor /tmp, se INSTALL.md «Feilsøking»).
install -d -o www-data -g www-data -m 0700 "$SMTP_MAPPE"
install -m 0644 "$HER/test-smtp.php" "$TEST/test-smtp.php"
runuser -u www-data -- php "$TEST/test-smtp.php" tjener 2525 "$SMTP_MAPPE" >"$TEST/smtp.log" 2>&1 &
for _ in $(seq 50); do [ -f "$SMTP_MAPPE/ca.pem" ] && [ -f "$SMTP_MAPPE/innlogging" ] && break; sleep 0.2; done
SMTP_BRUKER=$(cut -d: -f1 "$SMTP_MAPPE/innlogging")
SMTP_PASSORD=$(cut -d: -f2- "$SMTP_MAPPE/innlogging")

apache2ctl start 2>&1 | grep -v AH00558 || true
pgrep -x cron >/dev/null || cron
sleep 1
sjekk "Apache svarer for det andre nettstedet før installasjonen" curl -fsS --noproxy '*' "http://$ANNET/"
echo "  klart (PHP $PHPV, git daemon på 127.0.0.1:9418, SMTP-tjener på 127.0.0.1:2525)"

# Felles valg og miljø for installasjonsskriptet. NAVIGATOREN_TEST_* finnes bare for testing.
TEST_MILJO=(NAVIGATOREN_TEST_KILDE="git://127.0.0.1/navigator.git" NAVIGATOREN_TEST_KEYSCAN_FIL="$TEST/keyscan-riktig"
    NAVIGATOREN_TEST_RAADATA="$RAADATA" NAVIGATOREN_TEST_CA="$SSL/ca.pem" NAVIGATOREN_TEST_SIMULER_PING=1)
SERT_EGET=(--sertifikat "$SSL/fullchain.pem" --sertifikatnokkel "$SSL/server.key")
SERT_ARG=("${SERT_EGET[@]}")
EKSTRA_ARG=() # flere valg til neste kjøring (kommer sist, så de vinner over de faste)
kjor_installer() { # kjor_installer <utfil> [ekstra miljø …]
    local ut=$1
    shift
    env "${TEST_MILJO[@]}" NAVIGATOREN_SMTP_PASSORD="$SMTP_PASSORD" "$@" \
        bash "$INSTALLER" --ikke-interaktiv --domene "$DOMENE" "${SERT_ARG[@]}" \
            --smtp-vert localhost --smtp-port 2525 --smtp-kryptering tls --smtp-bruker "$SMTP_BRUKER" \
            --smtp-cafil "$SMTP_MAPPE/ca.pem" --avsender "ikke-svar@$DOMENE" --gren "$GREN" \
            --repo magnehg/Altinn-tilgangsmatrise --mailto drift@eksempel.no "${EKSTRA_ARG[@]}" </dev/null >"$ut" 2>&1
}
# Skriver svar til skriptet i en terminal (script) når utskriften viser teksten det venter på: svar_nar <utfil> <tekst> <svar>
svar_nar() {
    local ut=$1 tekst=$2 svar=$3
    for _ in $(seq 600); do
        if tr -d '\r' <"$ut" 2>/dev/null | grep -qF -- "$tekst"; then printf '%s' "$svar"; return 0; fi
        sleep 0.25
    done
    return 1
}
signert_ping() { # som GitHub sender den (simulerer en «Redeliver»)
    local h kropp sig
    h=$(les /var/www/navigator/delt/konfig/utrulling.php github.hemmelighet)
    kropp='{"zen":"Redeliver fra test-installer.sh","hook_id":1,"repository":{"full_name":"magnehg/Altinn-tilgangsmatrise"}}'
    sig=$(printf '%s' "$kropp" | H=$h php -r 'echo hash_hmac("sha256", stream_get_contents(STDIN), getenv("H"));')
    curl -sS --noproxy '*' --cacert "$SSL/ca.pem" -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
        -H 'X-GitHub-Event: ping' -H "X-GitHub-Delivery: test-$RANDOM$RANDOM" -H "X-Hub-Signature-256: sha256=$sig" \
        --data-binary "$kropp" "https://$DOMENE/api/github"
}
les() { php -r '$k = include $argv[1]; foreach (explode(".", $argv[2]) as $d) { $k = $k[$d]; } echo $k;' "$1" "$2"; }
fingeravtrykk() { # det som ikke skal endres ved neste kjøring
    sha256sum /var/www/navigator/delt/konfig/roller.php /var/www/navigator/delt/konfig/utrulling.php \
        /home/deploy/.ssh/navigator_deploy /home/deploy/.ssh/known_hosts /etc/apache2/sites-available/datanavigator.conf \
        /etc/sudoers.d/navigatoren-utrulling /etc/cron.d/navigatoren-utrulling
    readlink /var/www/navigator/current
    find /var/www/navigator/releases -mindepth 1 -maxdepth 1 | sort
    cat /var/www/navigator/delt/data/.aktiv
}

# ---------------------------------------------------------------------------------------------------------------------
tittel "0. Før installasjonen: en annen tjener på port 443, og ingen terminal"
python3 -c 'import socket,sys,time
s=socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(("0.0.0.0", 443)); s.listen(1); time.sleep(600)' navigator-installer-test-443 &
LYTTER=$!
sleep 1
if kjor_installer "$TEST/kjoring0.txt"; then kode=0; else kode=$?; fi
kill "$LYTTER" 2>/dev/null || true
wait "$LYTTER" 2>/dev/null || true
sed -n '/1. Sjekker/,$p' "$TEST/kjoring0.txt" | sed 's/^/    | /'
sjekk "annen tjener på 443: skriptet stopper (kode 1) med forklaring" bash -c '[ "$1" = 1 ] && grep -q "En annen tjener enn Apache lytter allerede på port 443: python3" "$2"' _ "$kode" "$TEST/kjoring0.txt"
sjekk "annen tjener på 443: mod_ssl er fortsatt av, og ingen driftsbruker er laget" bash -c '! a2query -q -m ssl && ! id deploy'
if env "${TEST_MILJO[@]}" setsid -w bash "$INSTALLER" </dev/null >"$TEST/kjoring0b.txt" 2>&1; then kode=0; else kode=$?; fi
sed 's/^/    | /' "$TEST/kjoring0b.txt"
sjekk "uten terminal og uten --ikke-interaktiv: stopper med en gang (kode 2), sier hvorfor" bash -c '[ "$1" = 2 ] && grep -q "Fant ingen terminal" "$2" && grep -q "Ingenting er endret" "$2" && ! grep -q "Sjekker serveren" "$2"' _ "$kode" "$TEST/kjoring0b.txt"

# ---------------------------------------------------------------------------------------------------------------------
tittel "1. Første kjøring (uten spørsmål)"
t0=$(date +%s)
if kjor_installer "$TEST/kjoring1.txt"; then kode=0; else kode=$?; fi
sed 's/^/    | /' "$TEST/kjoring1.txt"
echo "  ($(( $(date +%s) - t0 )) s)"
sjekk "første kjøring gir kode 0" test "$kode" = 0
sjekk "første kjøring: ingen ✘ i sluttsjekken" grep -q 'Ferdig: [0-9]* ✔, 0 ✘' "$TEST/kjoring1.txt"
sjekk "første kjøring installerte certbot med apt" test -x /usr/bin/certbot
if [ "$kode" != 0 ]; then echo; echo "Første kjøring feilet; stopper testen her (se over og /var/log/navigatoren-installasjon.log)."; exit 1; fi

tittel "2. Eiere, rettigheter og hemmeligheter"
st() { stat -c '%U:%G %a' "$1"; }
sjekk "deploy er systembruker med nologin og /home/deploy" test "$(getent passwd deploy | cut -d: -f6,7)" = "/home/deploy:/usr/sbin/nologin"
sjekk "deploy key 0600 deploy" test "$(st /home/deploy/.ssh/navigator_deploy)" = "deploy:deploy 600"
sjekk "known_hosts har bare github.com med ed25519" test "$(ssh-keygen -lf /home/deploy/.ssh/known_hosts | awk '{print $2, $3, $4}')" = "SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU github.com (ED25519)"
sjekk "roller.php root:www-data 0640" test "$(st /var/www/navigator/delt/konfig/roller.php)" = "root:www-data 640"
sjekk "utrulling.php deploy:www-data 0640" test "$(st /var/www/navigator/delt/konfig/utrulling.php)" = "deploy:www-data 640"
sjekk "delt/konfig deploy:www-data 0750" test "$(st /var/www/navigator/delt/konfig)" = "deploy:www-data 750"
sjekk "delt/data deploy:www-data 2775" test "$(st /var/www/navigator/delt/data)" = "deploy:www-data 2775"
sjekk "lagringsmappa www-data 0700" test "$(st /var/lib/datanavigator)" = "www-data:www-data 700"
sjekk "kømappa deploy:www-data 3770" test "$(st /var/lib/navigator-utrulling/ko)" = "deploy:www-data 3770"
sjekk "sudoers 0440 root, gyldig" visudo -cf /etc/sudoers.d/navigatoren-utrulling
sjekk "sudoers har bare linja for Apache" test "$(grep -vc '^#' /etc/sudoers.d/navigatoren-utrulling)" = 1
sjekk "cron-fila har MAILTO og php$PHPV" grep -qx "MAILTO=drift@eksempel.no" /etc/cron.d/navigatoren-utrulling
sjekk "sammendraget er 0600 root" test "$(st /root/navigatoren-oppsett.txt)" = "root:root 600"
sjekk "loggen er 0600 root" test "$(st /var/log/navigatoren-installasjon.log)" = "root:root 600"
HEMMELIGHETER=()
for n in hemmelighet oppdatering.nokkel epost.smtp.passord; do HEMMELIGHETER+=("$(les /var/www/navigator/delt/konfig/roller.php "$n")"); done
for n in github.hemmelighet statusNokkel; do HEMMELIGHETER+=("$(les /var/www/navigator/delt/konfig/utrulling.php "$n")"); done
i=0
for h in "${HEMMELIGHETER[@]}"; do
    i=$((i + 1))
    sjekk "hemmelighet $i har minst 24 tegn" test "${#h}" -ge 24
    sjekk "hemmelighet $i står ikke i loggen" bash -c '! grep -qF -- "$1" /var/log/navigatoren-installasjon.log' _ "$h"
    sjekk "hemmelighet $i står ikke på skjermen" bash -c '! grep -qF -- "$1" "$2"' _ "$h" "$TEST/kjoring1.txt"
    sjekk "hemmelighet $i står i sammendraget" grep -qF -- "$h" /root/navigatoren-oppsett.txt
done
sjekk "basisUrl er https://$DOMENE/" test "$(les /var/www/navigator/delt/konfig/roller.php basisUrl)" = "https://$DOMENE/"
sjekk "etterBytte er Apache-omlastingen" grep -q "sudo -n /usr/\(s\)\?bin/\(systemctl reload apache2\|apache2ctl graceful\)" /var/www/navigator/delt/konfig/utrulling.php
sjekk "vhosten har php_admin_value for minne og serialize_precision" grep -q 'php_admin_value serialize_precision -1' /etc/apache2/sites-available/datanavigator.conf
sjekk "ServerTokens Prod" grep -qx 'ServerTokens Prod' /etc/apache2/conf-available/security.conf
sjekk "000-default er fortsatt på" test -e /etc/apache2/sites-enabled/000-default.conf
annet=$(curl -fsS --noproxy '*' "http://$ANNET/" || true)
sjekk "det andre nettstedet virker og har sine egne PHP-innstillinger ($annet)" bash -c '[[ "$1" == memory_limit=* && "$1" != *512M* ]]' _ "$annet"
sjekk "webhook-loggen har pingen (200)" grep -q 'hendelse=ping status=200' /var/lib/navigator-utrulling/ko/.webhook.logg
sjekk "datahentingen har laget data/.aktiv" test -f /var/www/navigator/delt/data/.aktiv
fingeravtrykk >"$TEST/foer.txt"

# ---------------------------------------------------------------------------------------------------------------------
tittel "3. Andre kjøring (skal ikke endre noe)"
if kjor_installer "$TEST/kjoring2.txt"; then kode=0; else kode=$?; fi
sed 's/^/    | /' "$TEST/kjoring2.txt"
sjekk "andre kjøring gir kode 0" test "$kode" = 0
sjekk "andre kjøring: ingen ✘" grep -q 'Ferdig: [0-9]* ✔, 0 ✘' "$TEST/kjoring2.txt"
fingeravtrykk >"$TEST/etter.txt"
sjekk "konfig, nøkler, vhost, sudoers, cron, utgaven og dataene er uendret" diff "$TEST/foer.txt" "$TEST/etter.txt"
sjekk "andre kjøring hoppet over installeren" grep -q 'installeren hoppes over' "$TEST/kjoring2.txt"
sjekk "andre kjøring hentet ikke data på nytt" grep -q 'Dataene er hentet fra før' "$TEST/kjoring2.txt"
sjekk "andre kjøring ventet ikke på webhooken" grep -q 'Webhooken har levert før' "$TEST/kjoring2.txt"
sjekk "andre kjøring: roller.php uendret" grep -q 'roller.php er uendret' "$TEST/kjoring2.txt"
# Nytt SMTP-passord (som når SMTP fylles inn senere): bare det endres i roller.php, hemmeligheten og nøkkelen beholdes.
R=/var/www/navigator/delt/konfig/roller.php
for n in hemmelighet oppdatering.nokkel; do les "$R" "$n"; echo; done >"$TEST/hemmeligheter-foer.txt"
if kjor_installer "$TEST/kjoring2b.txt" NAVIGATOREN_SMTP_PASSORD="nytt-passord-for-test"; then kode=0; else kode=$?; fi
sjekk "nytt SMTP-passord: roller.php er oppdatert, med kopi av den gamle" bash -c 'grep -q "Oppdaterte .*roller.php (hemmeligheten og nøkkelen er beholdt" "$1" && ls /var/backups/navigatoren/roller.php.* >/dev/null' _ "$TEST/kjoring2b.txt"
grep -F 'SMTP:' "$TEST/kjoring2b.txt" | tail -n 2 | sed 's/^/    | /'
sjekk "feil SMTP-passord: sluttsjekken gir ✘ for SMTP med svaret fra tjeneren (535), og kode 1" bash -c '[ "$1" = 1 ] && grep -q "✘ SMTP: innlogging og avsender godtas" "$2" && grep -q "uventet svar (innlogging): 535" "$2"' _ "$kode" "$TEST/kjoring2b.txt"
sjekk "nytt SMTP-passord: passordet er byttet" test "$(les "$R" epost.smtp.passord)" = "nytt-passord-for-test"
sjekk "nytt SMTP-passord: hemmeligheten og oppdateringsnøkkelen er de samme" diff "$TEST/hemmeligheter-foer.txt" <(for n in hemmelighet oppdatering.nokkel; do les "$R" "$n"; echo; done)
sjekk "nytt SMTP-passord: root:www-data 0640, og ikke en symlenke" bash -c '[ ! -L "$1" ] && [ "$(stat -c "%U:%G %a" "$1")" = "root:www-data 640" ]' _ "$R"
if kjor_installer "$TEST/kjoring2c.txt"; then kode=0; else kode=$?; fi
sjekk "det riktige SMTP-passordet er lagt tilbake (kode 0, SMTP ✔)" bash -c '[ "$1" = 0 ] && [ "$2" = "$3" ] && grep -q "✔ SMTP: innlogging og avsender godtas" "$4"' _ "$kode" "$(les "$R" epost.smtp.passord)" "$SMTP_PASSORD" "$TEST/kjoring2c.txt"
sjekk "høyst tre kopier av roller.php i /var/backups/navigatoren" test "$(find /var/backups/navigatoren -name 'roller.php.*' | wc -l)" -le 3

# ---------------------------------------------------------------------------------------------------------------------
tittel "4. Feil fingeravtrykk for github.com"
mv /home/deploy/.ssh/known_hosts "$TEST/known_hosts.riktig"
if kjor_installer "$TEST/kjoring3.txt" NAVIGATOREN_TEST_KEYSCAN_FIL="$TEST/keyscan-falsk"; then kode=0; else kode=$?; fi
sed -n '/Driftsbrukeren/,$p' "$TEST/kjoring3.txt" | sed 's/^/    | /'
sjekk "skriptet stopper (kode 1)" test "$kode" = 1
sjekk "feilmeldingen sier at fingeravtrykket avviker" grep -q 'men GitHub har publisert SHA256:+DiY3' "$TEST/kjoring3.txt"
sjekk "den falske nøkkelen er ikke lagret" test ! -e /home/deploy/.ssh/known_hosts
mv "$TEST/known_hosts.riktig" /home/deploy/.ssh/known_hosts

# ---------------------------------------------------------------------------------------------------------------------
tittel "4b. Deploy kan ikke få root til å endre filer eller kjøre kode"
OFFER=/etc/navigator-installer-test-offer
OFFERMAPPE=/etc/navigator-installer-test-mappe
printf 'bare root\n' >"$OFFER"
chmod 0600 "$OFFER"
install -d -m 0755 "$OFFERMAPPE"
offer_foer=$(stat -c '%U:%G %a' "$OFFER" "$OFFERMAPPE"; sha256sum "$OFFER")
# known_hosts som symlenke til en fil bare root kan skrive i (deploy eier mappa og kan legge lenken der).
runuser -u deploy -- sh -c 'cd /home/deploy/.ssh && mv known_hosts known_hosts.riktig && ln -s "$1" known_hosts' _ "$OFFER"
if kjor_installer "$TEST/kjoring3b.txt"; then kode=0; else kode=$?; fi
grep -E '✘|known_hosts' "$TEST/kjoring3b.txt" | head -n 4 | sed 's/^/    | /'
sjekk "known_hosts som symlenke: skriptet stopper (kode 1)" test "$kode" = 1
sjekk "known_hosts som symlenke: målet er urørt (eier, rettighet og innhold)" test "$(stat -c '%U:%G %a' "$OFFER" "$OFFERMAPPE"; sha256sum "$OFFER")" = "$offer_foer"
runuser -u deploy -- sh -c 'cd /home/deploy/.ssh && rm -f known_hosts && mv known_hosts.riktig known_hosts'
# .ssh som symlenke til en mappe som eies av root.
runuser -u deploy -- sh -c 'cd /home/deploy && mv .ssh .ssh.riktig && ln -s "$1" .ssh' _ "$OFFERMAPPE"
if kjor_installer "$TEST/kjoring3c.txt"; then kode=0; else kode=$?; fi
sjekk ".ssh som symlenke: skriptet stopper (kode 1), og mappa lenken peker på, er urørt" bash -c '[ "$1" = 1 ] && [ "$(stat -c "%U:%G %a" "$2" "$3"; sha256sum "$2")" = "$4" ] && [ -z "$(ls -A "$3")" ]' _ "$kode" "$OFFER" "$OFFERMAPPE" "$offer_foer"
runuser -u deploy -- sh -c 'cd /home/deploy && rm -f .ssh && mv .ssh.riktig .ssh'
rm -rf "$OFFER" "$OFFERMAPPE"
# roller.php byttet ut av deploy (mappa eies av deploy): skriptet stopper uten å kjøre fila.
R=/var/www/navigator/delt/konfig/roller.php
cp -p "$R" "$TEST/roller.php.riktig"
NYTTELAST='<?php @file_put_contents("/tmp/navigator-installer-test-uid", (string) posix_geteuid()); return [];'
runuser -u deploy -- sh -c 'cd /var/www/navigator/delt/konfig && printf "%s\n" "$1" >.ny && mv -f .ny roller.php' _ "$NYTTELAST"
rm -f /tmp/navigator-installer-test-uid
if kjor_installer "$TEST/kjoring3d.txt"; then kode=0; else kode=$?; fi
sjekk "roller.php byttet ut av deploy: stopper (kode 1) uten å kjøre fila" bash -c '[ "$1" = 1 ] && grep -q "er ikke en vanlig fil eid av root" "$2" && [ ! -e /tmp/navigator-installer-test-uid ]' _ "$kode" "$TEST/kjoring3d.txt"
# Som om deploy vant kappløpet etter eiersjekken (fila eies av root, men innholdet er deploy sitt): fila kjøres bare
# av webserverbrukeren, aldri av root.
install -m 0640 -o root -g www-data /dev/stdin "$R" <<<"$NYTTELAST"
if kjor_installer "$TEST/kjoring3e.txt"; then kode=0; else kode=$?; fi
sjekk "roller.php med kode i: kjøres av www-data (uid $(id -u www-data)), ikke av root" test "$(cat /tmp/navigator-installer-test-uid 2>/dev/null)" = "$(id -u www-data)"
install -m 0640 -o root -g www-data "$TEST/roller.php.riktig" "$R"
rm -f /tmp/navigator-installer-test-uid
# En deploy-bruker som brukes til noe annet: skriptet stopper uten å endre noe.
usermod -aG www-data deploy
if kjor_installer "$TEST/kjoring3f.txt"; then kode=0; else kode=$?; fi
gpasswd -d deploy www-data >/dev/null
sjekk "deploy i gruppa www-data: stopper (kode 1) og sier hvorfor" bash -c '[ "$1" = 1 ] && grep -q "er med i gruppene www-data" "$2"' _ "$kode" "$TEST/kjoring3f.txt"
usermod -s /bin/bash deploy
if kjor_installer "$TEST/kjoring3g.txt"; then kode=0; else kode=$?; fi
usermod -s /usr/sbin/nologin deploy
sjekk "deploy med innloggingsskall: stopper (kode 1)" bash -c '[ "$1" = 1 ] && grep -q "har skallet /bin/bash og kan logge inn" "$2"' _ "$kode" "$TEST/kjoring3g.txt"
install -m 0440 /dev/stdin /etc/sudoers.d/zz-navigator-installer-test <<<'deploy ALL=(ALL) NOPASSWD: ALL'
if kjor_installer "$TEST/kjoring3h.txt"; then kode=0; else kode=$?; fi
rm -f /etc/sudoers.d/zz-navigator-installer-test
sjekk "deploy med flere sudo-rettigheter: stopper (kode 1)" bash -c '[ "$1" = 1 ] && grep -q "har sudo-rettighetene (ALL) NOPASSWD: ALL" "$2"' _ "$kode" "$TEST/kjoring3h.txt"
www_foer=$(stat -c '%U:%G %a' /var/www)
usermod -d /var/www deploy
if kjor_installer "$TEST/kjoring3i.txt"; then kode=0; else kode=$?; fi
usermod -d /home/deploy deploy
sjekk "deploy med hjemmemappa /var/www: stopper (kode 1), og /var/www er urørt" bash -c '[ "$1" = 1 ] && grep -q "Hjemmemappa til deploy er /var/www, som eies av root" "$2" && [ "$(stat -c "%U:%G %a" /var/www)" = "$3" ]' _ "$kode" "$TEST/kjoring3i.txt" "$www_foer"
sjekk "det andre nettstedet virker etter forsøkene" curl -fsS --noproxy '*' "http://$ANNET/"
if kjor_installer "$TEST/kjoring3j.txt"; then kode=0; else kode=$?; fi
sjekk "etter forsøkene: ny kjøring gir kode 0 og ingen ✘" bash -c '[ "$1" = 0 ] && grep -q "Ferdig: [0-9]* ✔, 0 ✘" "$2"' _ "$kode" "$TEST/kjoring3j.txt"

# ---------------------------------------------------------------------------------------------------------------------
tittel "5. Domenet: skrivefeil og bytte"
fingeravtrykk >"$TEST/foer5.txt"
hemmeligheter() {
    for n in hemmelighet oppdatering.nokkel epost.smtp.passord; do les /var/www/navigator/delt/konfig/roller.php "$n"; echo; done
    for n in github.hemmelighet statusNokkel; do les /var/www/navigator/delt/konfig/utrulling.php "$n"; echo; done
}
hemmeligheter >"$TEST/hemmeligheter5.txt"
EKSTRA_ARG=(--domene navigatr.eksempel.no)
if kjor_installer "$TEST/kjoring5a.txt"; then kode=0; else kode=$?; fi
sjekk "annet domene uten --bytt-domene: stopper og nevner --bytt-domene" bash -c '[ "$1" = 1 ] && grep -q "kjør skriptet på nytt med --bytt-domene" "$2"' _ "$kode" "$TEST/kjoring5a.txt"
EKSTRA_ARG=(--domene navigatr.eksempel.no --bytt-domene)
SERT_ARG=(--epost drift@eksempel.no)
if kjor_installer "$TEST/kjoring5b.txt"; then kode=0; else kode=$?; fi
grep -E '✘' "$TEST/kjoring5b.txt" | head -n 2 | sed 's/^/    | /'
fingeravtrykk >"$TEST/etter5.txt"
sjekk "skrivefeil i domenet (ingen DNS) med Let's Encrypt: stopper i steg 2, før noe endres" bash -c '[ "$1" = 1 ] && grep -q "navigatr.eksempel.no finnes ikke i DNS" "$2" && ! grep -q "3. Driftsbrukeren" "$2" && diff -q "$3" "$4"' _ "$kode" "$TEST/kjoring5b.txt" "$TEST/foer5.txt" "$TEST/etter5.txt"
SERT_ARG=("${SERT_EGET[@]}")
EKSTRA_ARG=(--domene "$DOMENE2" --bytt-domene)
if kjor_installer "$TEST/kjoring5c.txt"; then kode=0; else kode=$?; fi
grep -E 'Domenet|✘' "$TEST/kjoring5c.txt" | sed 's/^/    | /'
sjekk "bytte til $DOMENE2: kode 0 og ingen ✘" bash -c '[ "$1" = 0 ] && grep -q "Ferdig: [0-9]* ✔, 0 ✘" "$2"' _ "$kode" "$TEST/kjoring5c.txt"
sjekk "bytte til $DOMENE2: adresse, basisUrl og vhosten har det nye domenet" bash -c '[ "$2" = "https://$1/" ] && [ "$3" = "https://$1/" ] && grep -q "ServerName $1\$" /etc/apache2/sites-available/datanavigator.conf' _ "$DOMENE2" \
    "$(les /var/www/navigator/delt/konfig/utrulling.php adresse)" "$(les /var/www/navigator/delt/konfig/roller.php basisUrl)"
sjekk "bytte til $DOMENE2: hemmelighetene og nøklene er de samme" diff "$TEST/hemmeligheter5.txt" <(hemmeligheter)
EKSTRA_ARG=(--domene "$DOMENE" --bytt-domene)
if kjor_installer "$TEST/kjoring5d.txt"; then kode=0; else kode=$?; fi
sjekk "tilbake til $DOMENE: kode 0, ingen ✘, adresse som før" bash -c '[ "$1" = 0 ] && grep -q "Ferdig: [0-9]* ✔, 0 ✘" "$2" && [ "$4" = "https://$3/" ]' _ "$kode" "$TEST/kjoring5d.txt" "$DOMENE" \
    "$(les /var/www/navigator/delt/konfig/utrulling.php adresse)"
EKSTRA_ARG=()

# ---------------------------------------------------------------------------------------------------------------------
tittel "6. Let's Encrypt med en falsk certbot (HTTP-01 mot webroten, så sertifikatet der certbot legger det)"
install -d -m 0755 "$TEST/bin"
cat >"$TEST/bin/certbot" <<EOF
#!/bin/bash
# Falsk certbot for test-installer.sh: lagrer valgene, legger en utfordring i webroten og henter den over HTTP slik
# Let's Encrypt gjør (bare port 80 skal svare da), og legger testsertifikatet i /etc/letsencrypt/live/<domene>/.
# Med CERTBOT_FEIL=1 feiler den som når Let's Encrypt ikke når serveren.
set -euo pipefail
echo "\$*" >"$TEST/certbot-valg"
if [ -n "\${CERTBOT_FEIL:-}" ]; then echo "Some challenges have failed." >&2; exit 1; fi
webroot=""; domene=""
while [ \$# -gt 0 ]; do case "\$1" in -w) webroot=\$2; shift ;; -d) domene=\$2; shift ;; esac; shift; done
token=proeve-\$RANDOM\$RANDOM
echo "\$token.svar" >"\$webroot/.well-known/acme-challenge/\$token"
svar=\$(curl -fsS --noproxy '*' "http://\$domene/.well-known/acme-challenge/\$token")
rm -f "\$webroot/.well-known/acme-challenge/\$token"
[ "\$svar" = "\$token.svar" ] || { echo "HTTP-01 feilet: \$svar" >&2; exit 1; }
if curl -fsS --noproxy '*' --cacert "$SSL/ca.pem" -o /dev/null "https://\$domene/" 2>/dev/null; then echo "HTTPS svarte mens sertifikatet ble hentet" >"$TEST/certbot-https"; fi
install -d -m 0755 "/etc/letsencrypt/live/\$domene"
cp "$SSL/fullchain.pem" "/etc/letsencrypt/live/\$domene/fullchain.pem"
install -m 0600 "$SSL/server.key" "/etc/letsencrypt/live/\$domene/privkey.pem"
echo "Successfully received certificate."
EOF
chmod 0755 "$TEST/bin/certbot"
# Som en server uten vhost for tilganger.no: certbot feiler først (den midlertidige vhosten skal fjernes igjen), så virker den.
a2dissite -q datanavigator
rm -f /etc/apache2/sites-available/datanavigator.conf
apache2ctl graceful
SERT_ARG=(--epost "drift@eksempel.no")
if kjor_installer "$TEST/kjoring6a.txt" PATH="$TEST/bin:$PATH" CERTBOT_FEIL=1; then kode=0; else kode=$?; fi
sed -n '/5. Apache-vhost/,$p' "$TEST/kjoring6a.txt" | sed 's/^/    | /'
sjekk "certbot feiler: stopper (kode 1), og den midlertidige vhosten er fjernet igjen" bash -c '[ "$1" = 1 ] && grep -q "Den midlertidige vhosten er fjernet igjen" "$2" && [ ! -e /etc/apache2/sites-available/datanavigator.conf ] && [ ! -e /etc/apache2/sites-enabled/datanavigator.conf ]' _ "$kode" "$TEST/kjoring6a.txt"
sjekk "certbot feiler: Apache og det andre nettstedet virker" curl -fsS --noproxy '*' "http://$ANNET/"
if kjor_installer "$TEST/kjoring6b.txt" PATH="$TEST/bin:$PATH"; then kode=0; else kode=$?; fi
sed -n '/5. Apache-vhost/,/6. Sudoers/p' "$TEST/kjoring6b.txt" | sed 's/^/    | /'
sjekk "kjøringen med Let's Encrypt gir kode 0 og ingen ✘" bash -c '[ "$1" = 0 ] && grep -q "Ferdig: [0-9]* ✔, 0 ✘" "$2"' _ "$kode" "$TEST/kjoring6b.txt"
sjekk "certbot fikk --webroot, domenet, e-posten, --agree-tos og --deploy-hook" grep -q -- "certonly --webroot -w /var/www/letsencrypt -d $DOMENE --email drift@eksempel.no --agree-tos --no-eff-email --non-interactive --deploy-hook" "$TEST/certbot-valg"
sjekk "HTTP-01 virket med den midlertidige vhosten (bare port 80)" test ! -e "$TEST/certbot-https"
sjekk "vhosten bruker sertifikatet fra /etc/letsencrypt/live" grep -q "SSLCertificateFile    /etc/letsencrypt/live/$DOMENE/fullchain.pem" /etc/apache2/sites-available/datanavigator.conf
sjekk "kopiene av vhosten er tatt vare på" bash -c 'ls /var/backups/navigatoren/datanavigator.conf.* >/dev/null'
if kjor_installer "$TEST/kjoring6c.txt" PATH="$TEST/bin:$PATH"; then kode=0; else kode=$?; fi
sjekk "ny kjøring: finner sertifikatet, ingen ny certbot, vhosten uendret, kode 0" bash -c '[ "$1" = 0 ] && grep -q "Fant sertifikat fra Let" "$2" && grep -q "datanavigator.conf er uendret" "$2"' _ "$kode" "$TEST/kjoring6c.txt"
# Tilbake til et eget sertifikat (ikke fra Let's Encrypt) for neste del.
rm -rf "/etc/letsencrypt/live/$DOMENE"
SERT_ARG=("${SERT_EGET[@]}")
if kjor_installer "$TEST/kjoring6d.txt"; then kode=0; else kode=$?; fi
sjekk "eget sertifikat igjen: kode 0, vhosten bruker det" bash -c '[ "$1" = 0 ] && grep -q "SSLCertificateFile    $2" /etc/apache2/sites-available/datanavigator.conf' _ "$kode" "$SSL/fullchain.pem"

# ---------------------------------------------------------------------------------------------------------------------
tittel "7. Med spørsmål (i en terminal, med script)"
# Bare Enter på hvert spørsmål: standardverdiene kommer fra konfigen, vhosten og cron-fila som finnes. Sertifikatet er
# et eget (ikke Let's Encrypt): det skal brukes videre, uten å spørre.
fingeravtrykk >"$TEST/foer7.txt"
printf '\n\n\n\n\n\n\n\n\n\n' >"$TEST/svar-enter"
if (export "${TEST_MILJO[@]}"; script -qec "bash $INSTALLER" /dev/null <"$TEST/svar-enter" >"$TEST/kjoring7a.txt" 2>&1); then kode=0; else kode=$?; fi
tr -d '\r' <"$TEST/kjoring7a.txt" | sed -n '/2. Spørsmål/,/3. Driftsbrukeren/p' | sed 's/^/    | /'
sjekk "med spørsmål: kode 0 og ingen ✘" bash -c '[ "$1" = 0 ] && grep -q "Ferdig: [0-9]* ✔, 0 ✘" "$2"' _ "$kode" "$TEST/kjoring7a.txt"
sjekk "med spørsmål: spurte om domenet med standardverdien fra konfigen" grep -q "Domenenavn for tilganger.no (f.eks. navigator.kommune.no) \[$DOMENE\]" "$TEST/kjoring7a.txt"
sjekk "med spørsmål: brukte det egne sertifikatet fra vhosten uten å spørre" bash -c 'grep -q "Bruker sertifikatet som står i vhosten fra før: $1" "$2" && ! grep -q "Har du allerede et sertifikat" "$2"' _ "$SSL/fullchain.pem" "$TEST/kjoring7a.txt"
sjekk "med spørsmål: spurte om SMTP, gren, repo og cron-e-post med verdiene fra forrige gang" bash -c 'grep -q "SMTP er satt opp fra før (localhost). Vil du endre det?" "$1" && grep -q "Grenen serveren følger \[$2\]" "$1" && grep -q "GitHub-repoet (eier/navn) \[magnehg/Altinn-tilgangsmatrise\]" "$1" && grep -q "\[drift@eksempel.no\]" "$1"' _ "$TEST/kjoring7a.txt" "$GREN"
fingeravtrykk >"$TEST/etter7.txt"
sjekk "med spørsmål: ingenting er endret" diff "$TEST/foer7.txt" "$TEST/etter7.txt"
# Et ugyldig svar gir spørsmålet på nytt (her domenet med https:// og en skrivefeil først).
printf 'navigator eksempel\nhttps://%s/\n\n\n\n\n\n\n\n\n' "$DOMENE" >"$TEST/svar-ugyldig"
if (export "${TEST_MILJO[@]}"; script -qec "bash $INSTALLER" /dev/null <"$TEST/svar-ugyldig" >"$TEST/kjoring7b.txt" 2>&1); then kode=0; else kode=$?; fi
sjekk "ugyldig domene: spør på nytt, og https://…/ godtas som domenet" bash -c '[ "$1" = 0 ] && grep -q "Ugyldig domenenavn.*«navigator eksempel». Prøv igjen." "$2"' _ "$kode" "$TEST/kjoring7b.txt"
# Deploy key virker ikke: pausen, nytt forsøk etter Enter med feilmeldingen fra git, og «n» på «Prøve igjen?» stopper.
printf '\n\n\n\n\n\n\n\nn\n' >"$TEST/svar-pause"
if (export "${TEST_MILJO[@]}" NAVIGATOREN_TEST_KILDE="git://127.0.0.1/finnes-ikke.git"; script -qec "bash $INSTALLER" /dev/null <"$TEST/svar-pause" >"$TEST/kjoring7c.txt" 2>&1); then kode=0; else kode=$?; fi
tr -d '\r' <"$TEST/kjoring7c.txt" | sed -n '/3. Driftsbrukeren/,$p' | sed 's/^/    | /'
sjekk "uten kontakt med kilden: pausen ber om Enter, og «n» stopper med kode 1" bash -c '[ "$1" = 1 ] && grep -q "Trykk Enter når nøkkelen er lagt inn i GitHub" "$2" && grep -q "git ls-remote som deploy feilet" "$2" && grep -q "Fikk ikke kontakt med git://127.0.0.1/finnes-ikke.git" "$2"' _ "$kode" "$TEST/kjoring7c.txt"
sjekk "uten kontakt med kilden: årsaken fra git vises, med hva den betyr" bash -c 'grep -q "not exported" "$1" && grep -q "Repoet finnes ikke, eller nøkkelen gir ikke tilgang" "$1"' _ "$TEST/kjoring7c.txt"
# Webhook-pausen: ingen levering først; en «Redeliver» mens skriptet spør «Sjekke igjen?» skal telle.
mv /var/lib/navigator-utrulling/ko/.webhook.logg "$TEST/webhook.logg.foer"
rm -f "$TEST/svar.fifo"
mkfifo "$TEST/svar.fifo"
: >"$TEST/kjoring7d.txt"
(
    exec 7>"$TEST/svar.fifo"
    printf '\n\n\n\n\n\n\n' >&7
    svar_nar "$TEST/kjoring7d.txt" "Trykk Enter når webhooken er lagt inn" $'\n' >&7
    svar_nar "$TEST/kjoring7d.txt" "Sjekke igjen (nei: hopp over)?" "" >&7
    signert_ping >"$TEST/redeliver-kode"
    printf 'j\n' >&7
    sleep 2
) &
SVARER=$!
if (export "${TEST_MILJO[@]}" NAVIGATOREN_TEST_SIMULER_PING=0; script -qec "bash $INSTALLER" /dev/null <"$TEST/svar.fifo" >"$TEST/kjoring7d.txt" 2>&1); then kode=0; else kode=$?; fi
wait "$SVARER" 2>/dev/null || true
tr -d '\r' <"$TEST/kjoring7d.txt" | sed -n '/8. Webhook/,/9. Crontab/p' | grep -v 'Secret:' | sed 's/^/    | /'
sjekk "webhook-pausen: en «Redeliver» mens den spør, blir sett (kode 0, ingen ✘)" bash -c '[ "$1" = 0 ] && [ "$(cat "$3")" = 200 ] && grep -q "Ingen levering kom fram" "$2" && grep -q "Pingen fra GitHub kom fram og ble godtatt" "$2" && grep -q "Ferdig: [0-9]* ✔, 0 ✘" "$2"' _ "$kode" "$TEST/kjoring7d.txt" "$TEST/redeliver-kode"
rm -f "$TEST/svar.fifo"

# ---------------------------------------------------------------------------------------------------------------------
tittel "8. test-api.php mot https://$DOMENE"
if php -d openssl.cafile="$SSL/ca.pem" "$HER/test-api.php" "https://$DOMENE" >"$TEST/test-api.txt" 2>&1; then kode=0; else kode=$?; fi
grep -E 'FEIL|ok, [0-9]+ feil|^[0-9]+ ok' "$TEST/test-api.txt" | sed 's/^/    | /' || true
tail -n 1 "$TEST/test-api.txt" | sed 's/^/    | /'
sjekk "test-api.php er grønn" test "$kode" = 0

tittel "9. test-drift.js mot https://$DOMENE"
if command -v node >/dev/null; then
    DRIFT=("$HER/test-drift.js" "https://$DOMENE" --ca "$SSL/ca.pem" --smtp-mappe "$SMTP_MAPPE")
    if [ "$UTEN_NETTLESER" = 1 ] || ! (cd "$REPO_ROT" && node -e 'require("playwright")') >/dev/null 2>&1; then DRIFT+=(--uten-nettleser); fi
    NOKKEL=$(les /var/www/navigator/delt/konfig/roller.php oppdatering.nokkel)
    if env -u HTTPS_PROXY -u HTTP_PROXY -u https_proxy -u http_proxy OPPDATER_NOKKEL="$NOKKEL" node "${DRIFT[@]}" >"$TEST/test-drift.txt" 2>&1; then kode=0; else kode=$?; fi
    grep -E 'FEIL|ok, [0-9]+ feil|^[0-9]+ ok' "$TEST/test-drift.txt" | sed 's/^/    | /' || true
    sjekk "test-drift.js er grønn" test "$kode" = 0
else
    echo "  (node finnes ikke; test-drift.js hoppet over)"
fi

echo
echo "$OK ok, $FEIL feil   (utskriftene: $TEST/kjoring*.txt, test-api.txt, test-drift.txt; oppsettet står til «--rydd»)"
[ "$FEIL" -eq 0 ]
