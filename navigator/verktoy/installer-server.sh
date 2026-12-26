#!/usr/bin/env bash
# shellcheck disable=SC2016 # PHP-koden i enkle anførselstegn skal ikke utvides av bash
# tilganger.no – installasjonsskript for en server som allerede har LAMP (Ubuntu eller Debian, Apache med mod_php).
#
# Setter opp tilganger.no med automatisk oppdatering fra GitHub slik navigator/INSTALL.md beskriver (avsnitt 1–12):
# pakker og Apache-moduler, driftsbrukeren deploy med deploy key, første utgave i /var/www/navigator (releases/,
# current, delt/), konfig med nye hemmeligheter, Apache-vhost med HTTPS (Let's Encrypt eller et sertifikat du har),
# sudoers-regelen og cron for utrulleren, første datahenting, webhooken i GitHub og en sluttsjekk.
#
# Bruk (se --hjelp og INSTALL.md, «Raskest: installasjonsskriptet»):
#   mkdir -p -m 0700 ~/navigatoren-installasjon && cd ~/navigatoren-installasjon  # en mappe bare du kan skrive i
#   curl -fsSLO https://raw.githubusercontent.com/magnehg/Altinn-tilgangsmatrise/main/navigator/verktoy/installer-server.sh
#   less installer-server.sh          # les gjennom før du kjører
#   sudo bash installer-server.sh
#
# Skriptet kan kjøres på nytt etter en feil: det som er gjort, blir stående, og hemmelighetene som finnes, beholdes.
# Andre nettsteder: egen vhost-fil, og PHP-innstillingene står bare i den vhosten. Det som gjelder hele Apache, er
# modulene rewrite, headers, ssl og alias (slås på hvis de er av; ssl gir Listen 443) og ServerTokens Prod.
# Logg uten hemmeligheter: /var/log/navigatoren-installasjon.log. Hemmelighetene havner til slutt i
# /root/navigatoren-oppsett.txt (0600), som skal i passordhvelvet og så slettes.
set -euo pipefail
umask 022
cd /

# ---------- faste valg (som i INSTALL.md) ----------
readonly LOGG=/var/log/navigatoren-installasjon.log
readonly SAMMENDRAG=/root/navigatoren-oppsett.txt
readonly ROT=/var/www/navigator
readonly TILSTAND=/var/lib/navigator-utrulling
readonly LAGRING=/var/lib/datanavigator
readonly BRUKER=deploy
readonly WEBGRUPPE=www-data
readonly VHOST=/etc/apache2/sites-available/datanavigator.conf
readonly ACME_ROT=/var/www/letsencrypt
readonly SUDOERS=/etc/sudoers.d/navigatoren-utrulling
readonly CRONFIL=/etc/cron.d/navigatoren-utrulling
readonly INSTALLER_KOPI=/usr/local/lib/navigatoren-installer
readonly SIKKERHETSKOPI=/var/backups/navigatoren
# GitHubs publiserte fingeravtrykk for ed25519-vertsnøkkelen («GitHub's SSH key fingerprints» i GitHub Docs).
readonly GITHUB_ED25519='SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU'

# ---------- svar (flagg eller miljøvariabler; ellers spør skriptet) ----------
DOMENE=${NAVIGATOREN_DOMENE:-}
LE_EPOST=${NAVIGATOREN_LE_EPOST:-}
SERT=${NAVIGATOREN_SERTIFIKAT:-}
SERT_NOKKEL=${NAVIGATOREN_SERTIFIKATNOKKEL:-}
SMTP_VERT=${NAVIGATOREN_SMTP_VERT:-}
SMTP_PORT=${NAVIGATOREN_SMTP_PORT:-}
SMTP_KRYPTERING=${NAVIGATOREN_SMTP_KRYPTERING:-}
SMTP_BRUKER=${NAVIGATOREN_SMTP_BRUKER:-}
SMTP_PASSORD=${NAVIGATOREN_SMTP_PASSORD:-}
SMTP_CAFIL=${NAVIGATOREN_SMTP_CAFIL:-}
UTEN_SMTP=${NAVIGATOREN_UTEN_SMTP:-0}
AVSENDER=${NAVIGATOREN_AVSENDER:-}
GREN=${NAVIGATOREN_GREN:-}
REPO=${NAVIGATOREN_REPO:-}
MAILTO=${NAVIGATOREN_MAILTO:-}
IKKE_INTERAKTIV=${NAVIGATOREN_IKKE_INTERAKTIV:-0}
HOPP_OVER_WEBHOOK=${NAVIGATOREN_HOPP_OVER_WEBHOOK:-0}
VENT_PA_NOKKEL=${NAVIGATOREN_VENT_PA_NOKKEL:-0}
BYTT_DOMENE=${NAVIGATOREN_BYTT_DOMENE:-0}

# ---------- BARE FOR TESTING (ikke bruk på en ekte server) ----------
# Brukes av navigator/verktoy/test-installer.sh i en container der github.com:22 og Altinn ikke kan nås.
T_KILDE=${NAVIGATOREN_TEST_KILDE:-}             # git-adresse i stedet for git@github.com:<repo>.git (git://, file://)
T_KEYSCAN=${NAVIGATOREN_TEST_KEYSCAN_FIL:-}     # fil med utdata fra ssh-keyscan i stedet for å spørre github.com:22
T_RAADATA=${NAVIGATOREN_TEST_RAADATA:-}         # mappe med lagrede rådata (testFraMappe) i stedet for henting fra Altinn
T_CA=${NAVIGATOREN_TEST_CA:-}                   # CA-fil for et selvsignert testsertifikat (curl og røyktesten)
T_PING=${NAVIGATOREN_TEST_SIMULER_PING:-0}      # 1: skriptet sender selv en signert ping i stedet for GitHub
# Passordet skal ikke følge med i miljøet til prosessene skriptet starter (andre brukere kan lese miljøet til sine egne).
unset NAVIGATOREN_SMTP_PASSORD

bruk() {
    cat <<'TEKST'
tilganger.no – installasjonsskript for en server med LAMP (Ubuntu/Debian, Apache med mod_php).

Bruk:  sudo bash installer-server.sh [valg]

Uten valg spør skriptet om det som trengs, med standardverdier, og stopper der du må gjøre noe i GitHub
(deploy key og webhook). Alle svar kan også gis som valg eller miljøvariabler (i parentes), for eksempel for en
kjøring uten spørsmål med --ikke-interaktiv.

  --domene <vert>             vertsnavnet tilganger.no skal ha, f.eks. navigator.kommune.no   (NAVIGATOREN_DOMENE)
  --epost <adresse>           e-post til Let's Encrypt (varsler om fornyelse)                 (NAVIGATOREN_LE_EPOST)
  --sertifikat <fil>          bruk et sertifikat du har (fullchain), i stedet for certbot     (NAVIGATOREN_SERTIFIKAT)
  --sertifikatnokkel <fil>    privatnøkkelen til sertifikatet                                 (NAVIGATOREN_SERTIFIKATNOKKEL)
  --smtp-vert <vert>          SMTP-tjeneren for innloggingslenkene i Egne roller              (NAVIGATOREN_SMTP_VERT)
  --smtp-port <port>          587 (STARTTLS, standard) eller 465 (implisitt TLS)             (NAVIGATOREN_SMTP_PORT)
  --smtp-kryptering tls|ssl   tls for 587, ssl for 465                                        (NAVIGATOREN_SMTP_KRYPTERING)
  --smtp-bruker <navn>        innloggingen hos SMTP-tjeneren                                  (NAVIGATOREN_SMTP_BRUKER)
                              Passordet spørres om uten ekko, eller leses fra NAVIGATOREN_SMTP_PASSORD.
  --smtp-cafil <fil>          CA-fil når SMTP-tjeneren har et sertifikat fra en intern CA     (NAVIGATOREN_SMTP_CAFIL)
  --uten-smtp                 hopp over SMTP nå (fyll inn senere i delt/konfig/roller.php)    (NAVIGATOREN_UTEN_SMTP=1)
  --avsender <adresse>        avsenderadressen på e-postene (standard ikke-svar@<domene>)    (NAVIGATOREN_AVSENDER)
  --gren <gren>               grenen serveren følger (standard main)                          (NAVIGATOREN_GREN)
  --repo <eier/navn>          GitHub-repoet (standard magnehg/Altinn-tilgangsmatrise)         (NAVIGATOREN_REPO)
  --mailto <adresse>          e-post fra cron når utrulleren har noe å si (valgfritt)         (NAVIGATOREN_MAILTO)
  --ikke-interaktiv           ingen spørsmål og pauser: bruk valgene og standardverdiene     (NAVIGATOREN_IKKE_INTERAKTIV=1)
  --vent-pa-nokkel <sek>      uten spørsmål: vent så lenge på at deploy key virker i GitHub   (NAVIGATOREN_VENT_PA_NOKKEL)
  --hopp-over-webhook         ikke vent på pingen fra webhooken i GitHub                      (NAVIGATOREN_HOPP_OVER_WEBHOOK=1)
  --bytt-domene               bytt til --domene når tilganger.no er satt opp for et annet domene (NAVIGATOREN_BYTT_DOMENE=1)
                              (for eksempel etter en skrivefeil i domenet; med spørsmål spør skriptet i stedet)
  --hjelp                     denne teksten

Det skriptet gjør (INSTALL.md, avsnitt 1–12):
   1. sjekker OS, Apache med mod_php og PHP ≥ 8.1, installerer det som mangler (apt) og slår på Apache-modulene
   2. spør om domene, sertifikat, SMTP, avsender, gren og repo
   3. lager driftsbrukeren deploy, deploy key og known_hosts (fingeravtrykket til github.com sjekkes);
      PAUSE: du legger nøkkelen inn i GitHub (Settings → Deploy keys)
   4. henter koden og kjører «utrull.php installer» (/var/www/navigator), og lager konfigen med nye hemmeligheter
   5. lager Apache-vhosten (datanavigator.conf) med HTTPS og skaffer sertifikat (certbot), eller bruker ditt
   6. legger inn sudoers-regelen og cron for utrulleren
   7. første datahenting (1–2 minutter)
   8. PAUSE: du lager webhooken i GitHub (Settings → Webhooks), og skriptet ser at pingen kom fram
   9. skriver ut crontab-linjene for den eksterne serveren (ping og overvåking)
  10. sluttsjekk med ✔/✘
  11. lagrer hemmelighetene i /root/navigatoren-oppsett.txt (0600): legg dem i passordhvelvet og slett fila

Skriptet kan kjøres på nytt: det som er gjort, blir stående, og hemmelighetene som finnes, beholdes. Svarene fra
forrige gang (domene, sertifikat, SMTP, avsender, cron-e-post) er standardverdiene. Grenen og repoet står i
/var/www/navigator/delt/konfig/utrulling.php; grenen kan byttes med --gren, repoet bare for hånd.
Logg (uten hemmeligheter): /var/log/navigatoren-installasjon.log.

Uten terminal (for eksempel «ssh vert sudo bash …» uten -t) må --ikke-interaktiv brukes, med valgene over.

Bare for testing (aldri på en ekte server; brukes av navigator/verktoy/test-installer.sh):
  NAVIGATOREN_TEST_KILDE, NAVIGATOREN_TEST_KEYSCAN_FIL, NAVIGATOREN_TEST_RAADATA, NAVIGATOREN_TEST_CA,
  NAVIGATOREN_TEST_SIMULER_PING=1 (se kommentarene øverst i skriptet).
TEKST
}

while [ $# -gt 0 ]; do
    case "$1" in
        --hjelp|-h|--help) bruk; exit 0 ;;
        --ikke-interaktiv) IKKE_INTERAKTIV=1 ;;
        --uten-smtp) UTEN_SMTP=1 ;;
        --hopp-over-webhook) HOPP_OVER_WEBHOOK=1 ;;
        --bytt-domene) BYTT_DOMENE=1 ;;
        --domene|--epost|--sertifikat|--sertifikatnokkel|--smtp-vert|--smtp-port|--smtp-kryptering|--smtp-bruker|\
        --smtp-cafil|--avsender|--gren|--repo|--mailto|--vent-pa-nokkel)
            if [ $# -lt 2 ]; then echo "$1 mangler en verdi. Se --hjelp." >&2; exit 2; fi
            case "$1" in
                --domene) DOMENE=$2 ;;
                --epost) LE_EPOST=$2 ;;
                --sertifikat) SERT=$2 ;;
                --sertifikatnokkel) SERT_NOKKEL=$2 ;;
                --smtp-vert) SMTP_VERT=$2 ;;
                --smtp-port) SMTP_PORT=$2 ;;
                --smtp-kryptering) SMTP_KRYPTERING=$2 ;;
                --smtp-bruker) SMTP_BRUKER=$2 ;;
                --smtp-cafil) SMTP_CAFIL=$2 ;;
                --avsender) AVSENDER=$2 ;;
                --gren) GREN=$2 ;;
                --repo) REPO=$2 ;;
                --mailto) MAILTO=$2 ;;
                --vent-pa-nokkel) VENT_PA_NOKKEL=$2 ;;
            esac
            shift ;;
        --smtp-passord) echo "Passordet gis ikke som valg (det havner i prosesslista og historikken). Bruk NAVIGATOREN_SMTP_PASSORD, eller svar på spørsmålet." >&2; exit 2 ;;
        *) echo "Ukjent valg: $1. Se --hjelp." >&2; exit 2 ;;
    esac
    shift
done

# ---------- utskrift og logg ----------
if [ "$(id -u)" -ne 0 ]; then
    echo "Kjør skriptet som root: sudo bash $0" >&2
    exit 1
fi
# Uten terminal kan ikke skriptet spørre eller vente i pausene. Da stopper det før noe er endret, i stedet for å gå
# videre uten spørsmål (og stoppe midtveis på et svar som mangler).
if [ "$IKKE_INTERAKTIV" != 1 ] && ! { : </dev/tty; } 2>/dev/null; then
    echo "Fant ingen terminal å spørre i (for eksempel «ssh vert sudo bash …» uten -t, cron eller setsid). Ingenting er endret." >&2
    echo "Kjør skriptet i en terminal (ssh -t), eller uten spørsmål med --ikke-interaktiv og valgene (se --hjelp)." >&2
    exit 2
fi
if [ "$IKKE_INTERAKTIV" = 1 ] && [ -z "$DOMENE" ] && [ ! -e /var/www/navigator/delt/konfig/utrulling.php ]; then
    echo "--ikke-interaktiv krever --domene første gang. Ingenting er endret. Se --hjelp." >&2
    exit 2
fi
if [ "$IKKE_INTERAKTIV" = 1 ] && [ -z "$SERT$LE_EPOST" ] && [ ! -e "$VHOST" ] && [ ! -e "/etc/letsencrypt/live/$DOMENE/fullchain.pem" ]; then
    echo "--ikke-interaktiv krever --epost (Let's Encrypt) eller --sertifikat og --sertifikatnokkel første gang. Ingenting er endret." >&2
    exit 2
fi

(umask 077; touch "$LOGG")
chmod 0600 "$LOGG"
exec 3>>"$LOGG"

tty_ok() { [ "$IKKE_INTERAKTIV" != 1 ] && { : </dev/tty; } 2>/dev/null; }
logg() { printf '%s\n' "$*"; printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >&3; }
logg_fil() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >&3; }
steg() { logg ""; logg "━━━ $* ━━━"; }
ok() { logg "  ✔ $*"; }
merk() { logg "  ! $*"; }
stopp() {
    logg ""
    logg "✘ $*"
    logg "Rett feilen og kjør skriptet på nytt (det fortsetter der det stoppet). Logg: $LOGG"
    exit 1
}
# Kjører en kommando med utdata bare i loggen. Feiler den, vises slutten av utdataene og skriptet stopper.
kjor() {
    local start ut
    start=$(wc -l <"$LOGG")
    logg_fil "\$ $*"
    if ! "$@" >&3 2>&1; then
        ut=$(tail -n +"$((start + 2))" "$LOGG" | tail -n 15)
        printf '%s\n' "$ut" | sed 's/^/    /'
        stopp "Kommandoen feilet: $*"
    fi
}
trap 'logg "✘ Stoppet på linje $LINENO (kommandoen: $BASH_COMMAND). Se $LOGG. Skriptet kan kjøres på nytt når feilen er rettet."' ERR
# shellcheck disable=SC2317 # kalles fra trap
avbrutt() {
    trap - ERR INT TERM
    { printf '\n' >/dev/tty; } 2>/dev/null || true
    logg "✘ Avbrutt (Ctrl-C eller stoppsignal). Det som var gjort, blir stående, og ingen hemmeligheter er byttet."
    logg "  Kjør skriptet på nytt for å fortsette der det stoppet. Logg: $LOGG"
    exit 130
}
trap avbrutt INT TERM

ARBEID=$(mktemp -d /root/.navigatoren-installer.XXXXXX)
# shellcheck disable=SC2317 # kalles fra trap
rydd() {
    rm -rf "$ARBEID"
    rm -rf "$INSTALLER_KOPI"
}
trap rydd EXIT

# sporsmal VAR "tekst" "standard" [sjekk "feilmelding"]: spør (eller bruker verdien som er gitt som valg). Med en
# sjekk (en funksjon som får svaret) spørres det på nytt ved et ugyldig svar; uten terminal stopper skriptet.
sporsmal() {
    local var=$1 tekst=$2 standard=${3:-} sjekkf=${4:-} feil=${5:-Ugyldig svar} svar gitt=0
    [ -n "${!var}" ] && gitt=1
    while true; do
        if [ "$gitt" = 1 ]; then
            gitt=0
        elif tty_ok; then
            read -r -p "  $tekst${standard:+ [$standard]}: " svar </dev/tty || true
            printf -v "$var" '%s' "${svar:-$standard}"
        else
            printf -v "$var" '%s' "$standard"
        fi
        if [ -z "$sjekkf" ] || "$sjekkf" "${!var}"; then return 0; fi
        if tty_ok; then
            logg "  ✘ $feil: «${!var}». Prøv igjen."
            [ "${!var}" = "$standard" ] && standard=""
            printf -v "$var" '%s' ""
            continue
        fi
        stopp "$feil: «${!var}»."
    done
}
ja_nei() { # ja_nei "tekst" j|n
    local svar
    if ! tty_ok; then [ "$2" = j ]; return; fi
    while true; do
        if [ "$2" = j ]; then read -r -p "  $1 [J/n]: " svar </dev/tty || true; else read -r -p "  $1 [j/N]: " svar </dev/tty || true; fi
        case "${svar:-$2}" in
            [jJyY]*) return 0 ;;
            [nN]*) return 1 ;;
        esac
    done
}
vent_enter() {
    if tty_ok; then read -r -p "  $1" _ </dev/tty || true; fi
}

har_systemd() { [ -d /run/systemd/system ]; }
apache_last_pa_nytt() {
    if har_systemd; then kjor systemctl reload apache2; else kjor apache2ctl graceful; fi
}

steg "tilganger.no – installasjon på $(hostname -f 2>/dev/null || hostname)"
logg "Logg: $LOGG (uten hemmeligheter)"
if [ -n "$T_KILDE$T_KEYSCAN$T_RAADATA$T_CA" ] || [ "$T_PING" = 1 ]; then
    logg ""
    logg "  !!! TESTMODUS: NAVIGATOREN_TEST_* er satt. Bare for testing i en container, aldri på en ekte server. !!!"
fi

# =====================================================================================================================
steg "1. Sjekker serveren"
# =====================================================================================================================
if [ ! -r /etc/os-release ]; then stopp "Finner ikke /etc/os-release. Skriptet er for Ubuntu og Debian."; fi
# shellcheck source=/dev/null
OS_ID=$(. /etc/os-release && printf '%s %s' "${ID:-}" "${ID_LIKE:-}")
# shellcheck source=/dev/null
OS_NAVN=$(. /etc/os-release && printf '%s' "${PRETTY_NAME:-ukjent}")
case " $OS_ID " in
    *" ubuntu "*|*" debian "*) ok "Operativsystem: $OS_NAVN" ;;
    *) stopp "Operativsystemet er $OS_NAVN. Skriptet er for Ubuntu og Debian (apt, a2enmod). Se INSTALL.md for andre." ;;
esac
command -v apache2ctl >/dev/null || stopp "Apache (apache2) er ikke installert. Skriptet er for en server med LAMP (Apache med mod_php); se INSTALL.md, avsnitt 3."

PHPV=$(find /etc/apache2/mods-enabled -maxdepth 1 -name 'php*.load' -printf '%f\n' 2>/dev/null | sed -n 's/^php\([0-9]\+\.[0-9]\+\)\.load$/\1/p' | sort -V | tail -n 1)
if [ -z "$PHPV" ]; then
    stopp "Apache bruker ikke mod_php (ingen php*.load i /etc/apache2/mods-enabled). Skriptet er laget for Apache med mod_php og endrer ikke MPM eller PHP-FPM, fordi det kan ødelegge andre nettsteder. Se INSTALL.md, avsnitt 3, for PHP-FPM."
fi
PHP_MAJ=${PHPV%%.*}
PHP_MIN=${PHPV#*.}
if [ "$PHP_MAJ" -lt 8 ] || { [ "$PHP_MAJ" -eq 8 ] && [ "$PHP_MIN" -lt 1 ]; }; then
    stopp "Apache bruker PHP $PHPV. tilganger.no krever PHP 8.1 eller nyere (INSTALL.md, avsnitt 1)."
fi
ok "Apache med mod_php (PHP $PHPV)"

# Nettstedene som er på fra før (sjekkes til slutt: de skal fortsatt være på).
ANDRE_SIDER=$(find /etc/apache2/sites-enabled -maxdepth 1 \( -type l -o -type f \) -printf '%f\n' 2>/dev/null | grep -vx 'datanavigator.conf' | sort || true)

MODULER_ENDRET=0 # 1: Apache må lastes på nytt (nye moduler, PHP-utvidelser eller ServerTokens)
pakke_mangler() { ! dpkg-query -W -f='${Status}' "$1" 2>/dev/null | grep -q 'install ok installed'; }
PAKKER=("php$PHPV-cli" "php$PHPV-curl" "php$PHPV-mbstring" "php$PHPV-xml" git openssh-client certbot python3-certbot-apache curl ca-certificates
    openssl sudo cron tar iproute2)
MANGLER=()
for p in "${PAKKER[@]}"; do
    if pakke_mangler "$p"; then MANGLER+=("$p"); fi
done
if [ ${#MANGLER[@]} -gt 0 ]; then
    logg "  Installerer: ${MANGLER[*]}"
    export DEBIAN_FRONTEND=noninteractive
    kjor apt-get update
    kjor apt-get install -y --no-install-recommends "${MANGLER[@]}"
    [[ " ${MANGLER[*]}" == *" php"* ]] && MODULER_ENDRET=1
    ok "Installerte ${MANGLER[*]}"
else
    ok "Pakkene finnes: ${PAKKER[*]}"
fi
PHP=/usr/bin/php$PHPV
[ -x "$PHP" ] || stopp "Finner ikke $PHP (php$PHPV-cli)."

# PHP-utvidelsene tilganger.no bruker (INSTALL.md, avsnitt 1), både for Apache og på kommandolinjen.
UTVIDELSER=(curl json mbstring simplexml openssl posix iconv ctype)
php_moduler_apache() { PHP_INI_SCAN_DIR=/etc/php/$PHPV/apache2/conf.d "$PHP" -c "/etc/php/$PHPV/apache2/php.ini" -m 2>/dev/null; }
for sapi in apache2 cli; do
    if [ "$sapi" = apache2 ]; then moduler=$(php_moduler_apache); else moduler=$("$PHP" -m 2>/dev/null); fi
    mangler=()
    for u in "${UTVIDELSER[@]}"; do
        if ! grep -qix "$u" <<<"$moduler"; then mangler+=("$u"); fi
    done
    if [ ${#mangler[@]} -gt 0 ]; then
        kjor phpenmod -v "$PHPV" -s "$sapi" "${mangler[@]}"
        [ "$sapi" = apache2 ] && MODULER_ENDRET=1
        if [ "$sapi" = apache2 ]; then moduler=$(php_moduler_apache); else moduler=$("$PHP" -m 2>/dev/null); fi
        for u in "${mangler[@]}"; do
            grep -qix "$u" <<<"$moduler" || stopp "PHP-utvidelsen $u mangler for $sapi (php$PHPV-$u?)."
        done
    fi
done
ok "PHP-utvidelsene finnes for Apache og kommandolinjen: ${UTVIDELSER[*]}"

# mod_ssl legger til «Listen 443» (ports.conf). Lytter en annen tjener (for eksempel nginx) allerede på 443, ville
# Apache ikke fått porten ved neste omlasting, og alle nettstedene på serveren kunne stoppet. Da stopper skriptet her.
if ! a2query -q -m ssl 2>/dev/null; then
    if command -v ss >/dev/null; then
        lyttere=$(ss -Hltnp 'sport = :443' 2>/dev/null || true)
        if [ -n "$lyttere" ] && ! grep -q '"apache2"' <<<"$lyttere"; then
            stopp "En annen tjener enn Apache lytter allerede på port 443: $(grep -o 'users:(("[^"]*"' <<<"$lyttere" | head -n 1 | cut -d'"' -f2). mod_ssl ville gitt Apache «Listen 443», og da kunne Apache med alle nettstedene stoppe. Ingenting er endret i Apache. Flytt den andre tjeneren, eller sett opp tilganger.no for hånd (INSTALL.md, avsnitt 3)."
        fi
    else
        merk "Kan ikke sjekke om noe annet lytter på port 443 (ss mangler)."
    fi
fi
# Modulene tilganger.no krever (INSTALL.md, avsnitt 3). De gjelder hele Apache, men endrer ikke andre nettsteder før de
# selv bruker dem. alias trengs for Let's Encrypt-utfordringen i vhosten.
for m in rewrite headers ssl alias; do
    if ! a2query -q -m "$m" 2>/dev/null; then
        kjor a2enmod -q "$m"
        MODULER_ENDRET=1
        ok "Slo på Apache-modulen $m (gjelder hele Apache)"
    fi
done
ok "Apache-modulene er på: rewrite headers ssl alias"
# mod_deflate er «helst» (INSTALL.md, tabellen i avsnitt 1). Den slås ikke på her, fordi den ville komprimert svarene til
# alle nettstedene.
if ! a2query -q -m deflate 2>/dev/null; then
    merk "mod_deflate er av, så svarene komprimeres ikke. Vil du ha det: «a2enmod deflate» (gjelder alle nettstedene)."
fi

# ServerTokens Prod (INSTALL.md, avsnitt 3, punkt 4): skjuler versjonen i hodet Server. Gjelder hele Apache, men
# endrer bare hva Apache forteller om seg selv, ikke hvordan andre nettsteder virker.
SEC=/etc/apache2/conf-available/security.conf
if [ -f "$SEC" ] && grep -qE '^[[:space:]]*ServerTokens[[:space:]]' "$SEC" && ! grep -qE '^[[:space:]]*ServerTokens[[:space:]]+Prod[[:space:]]*$' "$SEC"; then
    install -d -m 0700 "$SIKKERHETSKOPI"
    cp -p "$SEC" "$SIKKERHETSKOPI/security.conf.$(date +%Y%m%d%H%M%S)"
    sed -i -E 's/^([[:space:]]*)ServerTokens[[:space:]].*/\1ServerTokens Prod/' "$SEC"
    MODULER_ENDRET=1
    ok "ServerTokens Prod i $SEC (kopi av den gamle i $SIKKERHETSKOPI)"
fi

if har_systemd; then
    systemctl is-active --quiet apache2 || kjor systemctl start apache2
else
    pgrep -x apache2 >/dev/null || kjor apache2ctl start
fi
if [ "$MODULER_ENDRET" = 1 ]; then
    kjor apache2ctl configtest
    apache_last_pa_nytt
fi
ok "Apache kjører"

if har_systemd; then
    ETTER_BYTTE="sudo -n $(command -v systemctl) reload apache2"
    SUDO_KOMMANDO="$(command -v systemctl) reload apache2"
    RELOAD_KOMMANDO="systemctl reload apache2"
else
    # Uten systemd (for eksempel i en container): samme omlasting med apache2ctl.
    ETTER_BYTTE="sudo -n /usr/sbin/apache2ctl graceful"
    SUDO_KOMMANDO="/usr/sbin/apache2ctl graceful"
    RELOAD_KOMMANDO="/usr/sbin/apache2ctl graceful"
fi

# =====================================================================================================================
steg "2. Spørsmål"
# =====================================================================================================================
ROLLER=$ROT/delt/konfig/roller.php
UTRULLING=$ROT/delt/konfig/utrulling.php
readonly WEBBRUKER=www-data

# som <bruker> [VAR=verdi …] <kommando …>: kjører som brukeren med et rent miljø, så ingenting fra miljøet til root
# (for eksempel NAVIGATOREN_SMTP_PASSORD) havner i prosesser som andre brukere kan lese miljøet til.
som() {
    local u=$1 hjem
    shift
    hjem=$(getent passwd "$u" | cut -d: -f6)
    runuser -u "$u" -- env -i PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin HOME="${hjem:-/}" LC_ALL=C.UTF-8 "$@"
}
# PHP som slår opp en sti (a.b.c) i tabellen $k og skriver verdien.
readonly PHP_STI='$v = $k; foreach (explode(".", $argv[2]) as $d) { $v = is_array($v) ? ($v[$d] ?? "") : ""; } echo is_array($v) ? json_encode($v, JSON_UNESCAPED_SLASHES) : (is_bool($v) ? ($v ? "1" : "") : (string) $v);'

# roller.php eies av root, men ligger i delt/konfig, som eies av driftsbrukeren. Den kan derfor byttes ut av deploy når
# som helst, og root kjører den aldri som PHP. Webserverbrukeren (som kan lese den, og som uansett kjører koden deploy
# ruller ut) leser den og gir verdiene som JSON. Root bruker bare dataene.
roller_last() {
    if [ ! -e "$ROLLER" ] && [ ! -L "$ROLLER" ]; then echo '[]' >"$ARBEID/roller.json"; return 0; fi
    if [ -L "$ROLLER" ] || [ ! -f "$ROLLER" ] || [ "$(stat -c %u "$ROLLER")" != 0 ]; then
        stopp "$ROLLER er ikke en vanlig fil eid av root (er $(if [ -L "$ROLLER" ]; then echo 'en symlenke'; else stat -c '%U:%G %a' "$ROLLER"; fi)). Den kan være byttet ut. Sjekk innholdet, og rett eieren (root:$WEBGRUPPE 0640, INSTALL.md avsnitt 12)."
    fi
    if ! som "$WEBBRUKER" "$PHP" -d display_errors=stderr -d serialize_precision=-1 -r '$k = include $argv[1]; if (!is_array($k)) { fwrite(STDERR, "fila gir ikke en tabell\n"); exit(3); } echo json_encode($k, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR);' "$ROLLER" >"$ARBEID/roller.json" 2>"$ARBEID/roller.err"; then
        stopp "Kan ikke lese $ROLLER (som $WEBBRUKER): $(head -c 300 "$ARBEID/roller.err"). Fila er ikke endret."
    fi
}
les_roller() { "$PHP" -r '$k = json_decode((string) file_get_contents($argv[1]), true);'"$PHP_STI" "$ARBEID/roller.json" "$1"; }
# utrulling.php eies av deploy og leses som deploy.
les_utrulling() {
    if [ -f "$UTRULLING" ] && id "$BRUKER" >/dev/null 2>&1; then
        som "$BRUKER" "$PHP" -d display_errors=stderr -r '$k = include $argv[1]; $k = is_array($k) ? $k : [];'"$PHP_STI" "$UTRULLING" "$1"
    fi
}
roller_last

# Svarene fra forrige kjøring (konfigen, vhosten og cron-fila) er standardverdiene.
TIDLIGERE_ADRESSE=$(les_utrulling adresse || true)
TIDLIGERE_DOMENE=$(sed -n 's#^https://\([^/]*\)/\?$#\1#p' <<<"$TIDLIGERE_ADRESSE")
TIDLIGERE_GREN=$(les_utrulling gren || true)
TIDLIGERE_REPO=$(les_utrulling github.repo || true)
TIDLIGERE_SMTP_VERT=$(les_roller epost.smtp.vert)
TIDLIGERE_MAILTO=""
if [ -f "$CRONFIL" ]; then TIDLIGERE_MAILTO=$(sed -n 's/^MAILTO=//p' "$CRONFIL" | tr -d '"' | head -n 1); fi
VHOST_SERT=""
VHOST_NOKKEL=""
if [ -f "$VHOST" ]; then
    VHOST_SERT=$(sed -n 's/^[[:space:]]*SSLCertificateFile[[:space:]]\+\([^[:space:]]\+\).*/\1/p' "$VHOST" | head -n 1)
    VHOST_NOKKEL=$(sed -n 's/^[[:space:]]*SSLCertificateKeyFile[[:space:]]\+\([^[:space:]]\+\).*/\1/p' "$VHOST" | head -n 1)
fi
if tty_ok; then
    logg "  Svar på spørsmålene (Enter gir verdien i hakeparentes; ved en ny kjøring er det svarene fra forrige gang)."
else
    logg "  Uten spørsmål (--ikke-interaktiv): bruker valgene, miljøvariablene og standardverdiene."
fi

# shellcheck disable=SC2317 # gyldig_* kalles indirekte fra sporsmal
{
    normaliser_domene() { local d=${1,,}; d=${d#https://}; d=${d#http://}; d=${d%%/*}; printf '%s' "$d"; }
    gyldig_domene() { [[ "$(normaliser_domene "$1")" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]]; }
    gyldig_epost() { [[ "$1" =~ ^[^@[:space:]\'\"]+@[^@[:space:]\'\"]+\.[^@[:space:]\'\"]+$ ]]; }
    gyldig_sertsti() { [[ "$1" =~ ^/[A-Za-z0-9._/@+-]+$ ]] && [ -r "$1" ]; }
    gyldig_vert() { [[ "$1" =~ ^[A-Za-z0-9.-]+$ ]]; }
    gyldig_port() { [[ "$1" =~ ^[0-9]{1,5}$ ]] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ]; }
    gyldig_krypt() { [[ "$1" =~ ^(tls|ssl)$ ]]; }
    gyldig_smtpbruker() { [[ "$1" != *$'\n'* ]]; }
    gyldig_cafil() { [ -z "$1" ] || [ -r "$1" ]; }
    gyldig_gren() { [[ "$1" =~ ^[A-Za-z0-9._/-]{1,100}$ ]] && [[ "$1" != *..* ]] && [[ "$1" != -* ]]; }
    gyldig_repo() { [[ "$1" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; }
    gyldig_mailto() { [ -z "$1" ] || [ "$1" = - ] || [[ "$1" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$ ]]; }
}
sert_passer() { openssl x509 -in "$1" -noout -checkhost "$DOMENE" 2>/dev/null | grep -q 'does match'; }

sporsmal DOMENE "Domenenavn for tilganger.no (f.eks. navigator.kommune.no)" "$TIDLIGERE_DOMENE" gyldig_domene \
    "Ugyldig domenenavn (skriv bare vertsnavnet, f.eks. navigator.kommune.no; --domene)"
DOMENE=$(normaliser_domene "$DOMENE")
DOMENE_BYTTES=0
if [ -n "$TIDLIGERE_DOMENE" ] && [ "$TIDLIGERE_DOMENE" != "$DOMENE" ]; then
    if [ "$BYTT_DOMENE" = 1 ] || { tty_ok && ja_nei "tilganger.no er satt opp for $TIDLIGERE_DOMENE. Bytte til $DOMENE (adresse i utrulling.php, basisUrl i roller.php og vhosten skrives om)?" n; }; then
        DOMENE_BYTTES=1
        merk "Domenet byttes fra $TIDLIGERE_DOMENE til $DOMENE."
    else
        stopp "tilganger.no er satt opp for $TIDLIGERE_DOMENE fra før ($UTRULLING). Skal den ha domenet $DOMENE (for eksempel etter en skrivefeil), kjør skriptet på nytt med --bytt-domene, eller svar ja på spørsmålet om å bytte."
    fi
fi

LE_LIVE=/etc/letsencrypt/live/$DOMENE
if [ -z "$SERT" ] && [ -f "$LE_LIVE/fullchain.pem" ]; then
    SERT=$LE_LIVE/fullchain.pem
    SERT_NOKKEL=$LE_LIVE/privkey.pem
    ok "Fant sertifikat fra Let's Encrypt i $LE_LIVE"
elif [ -z "$SERT" ] && [ -n "$VHOST_SERT" ] && [ -n "$VHOST_NOKKEL" ] && [ -r "$VHOST_SERT" ] && [ -r "$VHOST_NOKKEL" ] && sert_passer "$VHOST_SERT"; then
    # Et sertifikat du har lagt inn selv (ikke fra Let's Encrypt): brukes videre, så en ny kjøring ikke tar ned HTTPS.
    SERT=$VHOST_SERT
    SERT_NOKKEL=$VHOST_NOKKEL
    ok "Bruker sertifikatet som står i vhosten fra før: $SERT (--sertifikat for et annet)"
elif [ -z "$SERT" ] && ja_nei "Har du allerede et sertifikat for $DOMENE (ellers hentes et fra Let's Encrypt med certbot)?" n; then
    sporsmal SERT "Sertifikatfil (fullchain, PEM)" "" gyldig_sertsti "Finner ikke fila (absolutt sti uten mellomrom)"
    sporsmal SERT_NOKKEL "Privatnøkkel (PEM)" "" gyldig_sertsti "Finner ikke fila (absolutt sti uten mellomrom)"
fi
BRUK_CERTBOT=0
if [ -n "$SERT" ]; then
    [ -n "$SERT_NOKKEL" ] || stopp "--sertifikat krever --sertifikatnokkel."
    for f in "$SERT" "$SERT_NOKKEL"; do
        [[ "$f" =~ ^/[A-Za-z0-9._/@+-]+$ ]] || stopp "Sertifikatstien må være absolutt og uten mellomrom: $f"
        [ -r "$f" ] || stopp "Finner ikke $f."
    done
    openssl x509 -in "$SERT" -noout >/dev/null 2>&1 || stopp "$SERT er ikke et PEM-sertifikat."
    sert_passer "$SERT" || stopp "Sertifikatet i $SERT gjelder ikke for $DOMENE."
else
    BRUK_CERTBOT=1
    sporsmal LE_EPOST "E-post til Let's Encrypt (varsler om sertifikatet)" "" gyldig_epost "Ugyldig e-post til Let's Encrypt (--epost)"
    # Let's Encrypt må nå serveren på domenet. Uten DNS feiler certbot, så det sjekkes før noe settes opp for domenet.
    dns_ip=$(getent ahosts "$DOMENE" 2>/dev/null | awk '{print $1}' | sort -u | tr '\n' ' ' || true)
    if [ -z "$dns_ip" ]; then
        logg "  ✘ $DOMENE finnes ikke i DNS. Let's Encrypt må nå serveren på dette navnet (A/AAAA-post), ellers feiler certbot."
        if ! { tty_ok && ja_nei "Fortsette likevel?" n; }; then
            stopp "$DOMENE finnes ikke i DNS (skrivefeil i domenet, eller mangler A/AAAA-posten?). Ingenting er satt opp for domenet."
        fi
    else
        lokale=" $(hostname -I 2>/dev/null || true) "
        her=0
        for ip in $dns_ip; do
            case "$ip" in 127.*|::1) her=1 ;; esac
            [[ "$lokale" == *" $ip "* ]] && her=1
        done
        if [ "$her" = 1 ]; then ok "DNS: $DOMENE → $dns_ip(denne serveren)"; else merk "DNS: $DOMENE → $dns_ip– ingen av adressene står på denne serveren. Det er greit bak NAT eller en lastbalanserer; ellers peker DNS feil, og certbot vil feile."; fi
    fi
fi

# SMTP: spør bare når det ikke er satt opp fra før, eller når du vil endre det.
SMTP_ENDRE=0
if [ -n "$SMTP_VERT" ]; then
    SMTP_ENDRE=1
elif [ "$UTEN_SMTP" != 1 ] && tty_ok; then
    if [ -n "$TIDLIGERE_SMTP_VERT" ]; then
        ja_nei "SMTP er satt opp fra før ($TIDLIGERE_SMTP_VERT). Vil du endre det?" n && SMTP_ENDRE=1
    else
        ja_nei "Sette opp SMTP nå (e-post med innloggingslenker; kan fylles inn senere)?" j && SMTP_ENDRE=1
    fi
fi
if [ "$SMTP_ENDRE" = 1 ]; then
    sporsmal SMTP_VERT "SMTP-vert" "$TIDLIGERE_SMTP_VERT" gyldig_vert "Ugyldig SMTP-vert (--smtp-vert)"
    tidligere_port=$(les_roller epost.smtp.port)
    [ -n "$TIDLIGERE_SMTP_VERT" ] || tidligere_port=""
    sporsmal SMTP_PORT "SMTP-port (587 med STARTTLS, 465 med implisitt TLS)" "${tidligere_port:-587}" gyldig_port "Ugyldig SMTP-port (--smtp-port)"
    if [ "$SMTP_PORT" = 465 ]; then std_krypt=ssl; else std_krypt=tls; fi
    sporsmal SMTP_KRYPTERING "Kryptering (tls eller ssl)" "$std_krypt" gyldig_krypt "SMTP-kryptering må være tls eller ssl (--smtp-kryptering)"
    sporsmal SMTP_BRUKER "SMTP-bruker" "$(les_roller epost.smtp.bruker)" gyldig_smtpbruker "SMTP-brukeren kan ikke ha linjeskift"
    if [ -z "$SMTP_PASSORD" ] && tty_ok; then
        read -r -s -p "  SMTP-passord (vises ikke; Enter beholder det som står i konfig): " SMTP_PASSORD </dev/tty || true
        echo
    fi
    if [ -n "$SMTP_CAFIL" ]; then sporsmal SMTP_CAFIL "CA-fil for SMTP" "" gyldig_cafil "Finner ikke CA-fila (--smtp-cafil)"; fi
fi
[[ "$SMTP_PASSORD" != *$'\n'* ]] || stopp "SMTP-passordet kan ikke ha linjeskift."
TIDLIGERE_AVSENDER=$(les_roller epost.fra)
sporsmal AVSENDER "Avsenderadresse på e-postene" "${TIDLIGERE_AVSENDER:-ikke-svar@$DOMENE}" gyldig_epost "Ugyldig avsenderadresse (--avsender)"
sporsmal GREN "Grenen serveren følger" "${TIDLIGERE_GREN:-main}" gyldig_gren "Ugyldig gren (--gren)"
GREN_BYTTES=0
if [ -n "$TIDLIGERE_GREN" ] && [ "$TIDLIGERE_GREN" != "$GREN" ]; then
    GREN_BYTTES=1
    merk "Grenen byttes fra $TIDLIGERE_GREN til $GREN (gren i utrulling.php). Utrulleren følger den nye grenen fra neste kjøring."
fi
sporsmal REPO "GitHub-repoet (eier/navn)" "${TIDLIGERE_REPO:-magnehg/Altinn-tilgangsmatrise}" gyldig_repo "Ugyldig repo (eier/navn; --repo)"
if [ -n "$TIDLIGERE_REPO" ] && [ "$TIDLIGERE_REPO" != "$REPO" ]; then
    stopp "tilganger.no følger $TIDLIGERE_REPO. Bytte av repo gjøres for hånd, fordi deploy key og webhook må lages i det nye repoet: kilde og github.repo i $UTRULLING (sudoedit), deploy key og webhook i GitHub, og så «sudo -u $BRUKER $PHP $ROT/current/navigator/verktoy/utrull.php kjor --tving»."
fi
sporsmal MAILTO "E-post fra cron når utrulleren har noe å si (Enter: ${TIDLIGERE_MAILTO:+beholde den, «-»: }ingen)" "$TIDLIGERE_MAILTO" gyldig_mailto "Ugyldig e-postadresse (--mailto)"
[ "$MAILTO" = - ] && MAILTO=""
[[ "$VENT_PA_NOKKEL" =~ ^[0-9]+$ ]] || stopp "--vent-pa-nokkel må være et antall sekunder."

KILDE="git@github.com:$REPO.git"
if [ -n "$T_KILDE" ]; then KILDE=$T_KILDE; fi
SSH_KILDE=0
if [[ "$KILDE" =~ ^(ssh://|[^/:@]+@[^/:]+:) ]]; then SSH_KILDE=1; fi

logg ""
logg "  Domene:      https://$DOMENE/"
if [ "$BRUK_CERTBOT" = 1 ]; then logg "  Sertifikat:  Let's Encrypt (certbot), e-post $LE_EPOST"; else logg "  Sertifikat:  $SERT"; fi
if [ "$SMTP_ENDRE" = 1 ]; then logg "  SMTP:        $SMTP_VERT:$SMTP_PORT ($SMTP_KRYPTERING), bruker ${SMTP_BRUKER:-(ingen)}";
elif [ -n "$TIDLIGERE_SMTP_VERT" ]; then logg "  SMTP:        som før ($TIDLIGERE_SMTP_VERT)";
else logg "  SMTP:        ikke satt opp nå (fyll inn senere i $ROLLER)"; fi
logg "  Avsender:    $AVSENDER"
logg "  Kode:        $KILDE, grenen $GREN"
logg "  Cron-e-post: ${MAILTO:-(ingen)}"
if tty_ok && ! ja_nei "Fortsette?" j; then logg "Avbrutt. Ingenting mer er endret."; exit 1; fi

# =====================================================================================================================
steg "3. Driftsbrukeren $BRUKER og deploy key"
# =====================================================================================================================
if ! id "$BRUKER" >/dev/null 2>&1; then
    kjor adduser --system --group --home "/home/$BRUKER" --shell /usr/sbin/nologin "$BRUKER"
    ok "Laget driftsbrukeren $BRUKER (systembruker, nologin, hjemmemappe /home/$BRUKER)"
else
    # En deploy-bruker som finnes fra før, kan være en konto som brukes til noe annet (admin, CI, Capistrano). Den blir
    # kontoen som kjører kode fra GitHub hvert minutt, så den skal ikke kunne mer enn det: ingen innlogging, ingen andre
    # grupper (særlig ikke www-data, sudo eller adm, som gir hemmelighetene eller root) og ingen sudo-regler utover den
    # for Apache.
    problemer=()
    [ "$(id -u "$BRUKER")" != 0 ] || problemer+=("har uid 0")
    skall=$(getent passwd "$BRUKER" | cut -d: -f7)
    case "$skall" in
        /usr/sbin/nologin|/sbin/nologin|/bin/false|/usr/bin/false) ;;
        *) problemer+=("har skallet ${skall:-(tomt)} og kan logge inn") ;;
    esac
    grupper=$(id -Gn "$BRUKER" | tr ' ' '\n' | grep -vxE "$BRUKER|nogroup" | tr '\n' ' ' || true)
    [ -z "$grupper" ] || problemer+=("er med i gruppene ${grupper% }")
    sudo_regler=$(LC_ALL=C sudo -l -U "$BRUKER" 2>/dev/null | sed -n '/may run the following commands/,$p' | tail -n +2 \
        | sed 's/^[[:space:]]*//' | grep -v '^$' | grep -vxF "(root) NOPASSWD: $SUDO_KOMMANDO" | tr '\n' ';' || true)
    [ -z "$sudo_regler" ] || problemer+=("har sudo-rettighetene ${sudo_regler%;}")
    if [ ${#problemer[@]} -gt 0 ]; then
        tekst=""
        for p in "${problemer[@]}"; do tekst+="${tekst:+, }$p"; done
        stopp "Brukeren $BRUKER finnes fra før og ser ut til å brukes til noe annet: den $tekst. Driftsbrukeren kjører kode fra GitHub hvert minutt og skal ikke kunne mer enn det. Ingenting er endret for brukeren. Skal kontoen bare brukes til tilganger.no, rett det (skallet /usr/sbin/nologin, ingen andre grupper, ingen sudo-regler) og kjør skriptet på nytt; ellers bruk en server uten en slik konto."
    fi
    ok "Driftsbrukeren $BRUKER finnes (nologin, ingen andre grupper, ingen andre sudo-regler)"
fi
BRUKER_GRUPPE=$(id -gn "$BRUKER")

# Hjemmemappa og alt i den eies av deploy. Root endrer aldri noe der (en symlenke lagt av deploy ville fått root til å
# endre målet); det deploy eier, gjøres som deploy.
HJEM=$(getent passwd "$BRUKER" | cut -d: -f6)
if [ -z "$HJEM" ] || [ "$HJEM" = /nonexistent ]; then
    kjor usermod -d "/home/$BRUKER" "$BRUKER"
    HJEM=/home/$BRUKER
fi
[[ "$HJEM" == /* ]] || stopp "Hjemmemappa til $BRUKER er ikke en absolutt sti: $HJEM."
if [ -L "$HJEM" ]; then
    stopp "Hjemmemappa til $BRUKER ($HJEM) er en symlenke. Skriptet endrer den ikke."
elif [ ! -e "$HJEM" ]; then
    mkdir -m 0750 "$HJEM"
    chown -h "$BRUKER:$BRUKER_GRUPPE" "$HJEM"
    ok "Laget hjemmemappa $HJEM ($BRUKER, 0750)"
elif [ "$(stat -c %U "$HJEM")" != "$BRUKER" ]; then
    # For eksempel /var/www eller /srv for en eldre deploy-bruker: å gi den til deploy ville stengt ute andre nettsteder.
    stopp "Hjemmemappa til $BRUKER er $HJEM, som eies av $(stat -c %U "$HJEM"). Skriptet endrer ikke eier eller rettigheter på en mappe som finnes (den kan brukes av andre). Gi $BRUKER en egen hjemmemappe (usermod -d /home/$BRUKER $BRUKER, INSTALL.md avsnitt 12), og kjør skriptet på nytt."
fi
som "$BRUKER" mkdir -p -m 0700 "$HJEM/.ssh" || stopp "Kan ikke lage $HJEM/.ssh som $BRUKER."
som "$BRUKER" chmod 0700 "$HJEM/.ssh" || stopp "Kan ikke sette 0700 på $HJEM/.ssh som $BRUKER."
NOKKEL=$HJEM/.ssh/navigator_deploy
KH=$HJEM/.ssh/known_hosts
if ! som "$BRUKER" test -f "$NOKKEL"; then
    kjor som "$BRUKER" ssh-keygen -q -t ed25519 -N '' -C "navigator-utrulling@$(hostname -f 2>/dev/null || hostname)" -f "$NOKKEL"
    ok "Laget deploy key $NOKKEL (ed25519)"
else
    ok "Deploy key finnes: $NOKKEL"
fi
OFFENTLIG=$(som "$BRUKER" cat "$NOKKEL.pub" || true)
[[ "$OFFENTLIG" =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+(\ [^[:cntrl:]]*)?$ ]] || stopp "$NOKKEL.pub er ikke en offentlig ed25519-nøkkel. Fjern $NOKKEL og $NOKKEL.pub, og kjør skriptet på nytt."
NOKKEL_FP=$(ssh-keygen -lf /dev/stdin <<<"$OFFENTLIG" | awk '{print $2}')

# known_hosts: bare ed25519-nøkkelen til github.com, og bare når fingeravtrykket er det GitHub har publisert. Fila leses og
# skrives som deploy. Linja som er sjekket, legges også i en egen fil for root sin egen kloning (steg 4).
GITHUB_LINJE=""
github_kh_ok() {
    local linjer fp
    som "$BRUKER" test -f "$KH" || return 1
    linjer=$(som "$BRUKER" ssh-keygen -F github.com -f "$KH" 2>/dev/null | grep -v '^#' || true)
    [ -n "$linjer" ] && [ "$(wc -l <<<"$linjer")" -eq 1 ] || return 1
    fp=$(ssh-keygen -lf /dev/stdin <<<"$linjer" 2>/dev/null | awk '{print $2}')
    [ "$fp" = "$GITHUB_ED25519" ] || return 1
    GITHUB_LINJE=$linjer
}
if github_kh_ok; then
    ok "known_hosts har github.com med riktig fingeravtrykk ($GITHUB_ED25519)"
else
    while true; do
        if [ -n "$T_KEYSCAN" ]; then
            skann=$(cat "$T_KEYSCAN") # BARE FOR TESTING
        else
            skann=$(ssh-keyscan -T 15 -t ed25519 github.com 2>/dev/null || true)
        fi
        linje=$(grep -E '^github\.com ssh-ed25519 [A-Za-z0-9+/=]+$' <<<"$skann" | head -n 1 || true)
        if [ -n "$linje" ]; then break; fi
        logg "  ✘ Fikk ikke vertsnøkkelen fra github.com (port 22). Slipper brannmuren SSH ut til github.com?"
        if tty_ok && ja_nei "Prøve igjen?" j; then continue; fi
        stopp "Fikk ikke vertsnøkkelen til github.com med ssh-keyscan."
    done
    fp=$(ssh-keygen -lf /dev/stdin <<<"$linje" | awk '{print $2}')
    if [ "$fp" != "$GITHUB_ED25519" ]; then
        stopp "Fingeravtrykket til github.com er $fp, men GitHub har publisert $GITHUB_ED25519. Det kan bety at noen står mellom serveren og GitHub. Stopper uten å lagre nøkkelen. Sjekk https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints"
    fi
    if som "$BRUKER" test -e "$KH"; then
        som "$BRUKER" ssh-keygen -R github.com -f "$KH" >/dev/null 2>&1 || true
        som "$BRUKER" rm -f "$KH.old"
    fi
    printf '%s\n' "$linje" | som "$BRUKER" sh -c 'umask 022; cat >>"$1"' _ "$KH" \
        || stopp "Kan ikke skrive $KH som $BRUKER."
    som "$BRUKER" chmod 0644 "$KH"
    github_kh_ok || stopp "github.com står ikke riktig i $KH etter skrivingen (rett eller fjern fila, og kjør skriptet på nytt)."
    ok "La github.com i $KH (fingeravtrykket $fp stemmer med det GitHub har publisert)"
fi
(umask 077; printf '%s\n' "$GITHUB_LINJE" >"$ARBEID/known_hosts")

GIT_SSH="ssh -i $NOKKEL -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$KH"
ls_remote() { # som deploy; skriver sha-en til grenen, eller feilmeldingen til stderr
    som "$BRUKER" GIT_SSH_COMMAND="$GIT_SSH" GIT_TERMINAL_PROMPT=0 LC_ALL=C timeout 60 git ls-remote "$KILDE" "refs/heads/$GREN"
}
kontakt_ok() {
    local ut kode=0
    ut=$(ls_remote 2>"$ARBEID/ls-remote.err") || kode=$?
    if [ "$kode" = 124 ]; then echo "Tidsavbrudd: git ls-remote fikk ikke svar på 60 sekunder." >>"$ARBEID/ls-remote.err"; fi
    if [ "$kode" != 0 ]; then return 1; fi
    if [ -z "$ut" ]; then echo "Grenen $GREN finnes ikke i $REPO." >"$ARBEID/ls-remote.err"; return 1; fi
    return 0
}
# Hele feilmeldingen fra git og ssh (årsaken står først, «Please make sure …» til slutt), og hva den betyr.
vis_ls_remote_feil() {
    local feil hint
    feil=$(grep -v '^[[:space:]]*$' "$ARBEID/ls-remote.err" | grep -v '^Warning: Permanently added' | head -n 8 || true)
    logg "  ✘ git ls-remote som $BRUKER feilet:"
    while IFS= read -r l; do logg "      $l"; done <<<"${feil:-(ingen feilmelding)}"
    case "$feil" in
        *"Permission denied (publickey)"*) hint="Nøkkelen er ikke lagt inn som deploy key i $REPO (eller den er lagt inn i et annet repo)." ;;
        *"Repository not found"*|*"does not appear to be a git repository"*|*"not exported"*) hint="Repoet finnes ikke, eller nøkkelen gir ikke tilgang til det. Sjekk --repo, og at nøkkelen er lagt inn i akkurat det repoet." ;;
        *"Host key verification failed"*|*"REMOTE HOST IDENTIFICATION"*) hint="Vertsnøkkelen til github.com stemmer ikke med $KH." ;;
        *"timed out"*|*"Tidsavbrudd"*|*"Connection refused"*|*"No route to host"*|*"Network is unreachable"*) hint="Serveren når ikke github.com på port 22. Sjekk brannmuren ut (SSH til github.com)." ;;
        *"Could not resolve"*|*"Name or service not known"*|*"Temporary failure in name resolution"*) hint="Navneoppslaget feilet. Sjekk DNS på serveren." ;;
        *"Grenen "*" finnes ikke"*) hint="Sjekk grenen (--gren)." ;;
        *) hint="" ;;
    esac
    [ -z "$hint" ] || logg "    → $hint"
}
if kontakt_ok; then
    ok "Kontakt med $KILDE (grenen $GREN) som $BRUKER"
else
    if [ "$SSH_KILDE" = 1 ]; then
        logg ""
        logg "  ┌─ PAUSE: legg deploy key inn i GitHub ──────────────────────────────────────────────────────────"
        logg "  │ 1. Åpne https://github.com/$REPO/settings/keys"
        logg "  │    (repoet → Settings → Deploy keys → Add deploy key)"
        logg "  │ 2. Title: navigator-server ($(hostname -f 2>/dev/null || hostname))"
        logg "  │ 3. Key: lim inn hele linja under"
        logg "  │ 4. La «Allow write access» være AV, og trykk «Add key»."
        logg "  │"
        logg "  │ $OFFENTLIG"
        logg "  │ (fingeravtrykk $NOKKEL_FP)"
        logg "  └────────────────────────────────────────────────────────────────────────────────────────────────"
    fi
    if tty_ok; then
        while true; do
            vent_enter "Trykk Enter når nøkkelen er lagt inn i GitHub … "
            if kontakt_ok; then break; fi
            vis_ls_remote_feil
            ja_nei "Prøve igjen?" j || stopp "Fikk ikke kontakt med $KILDE. Kjør skriptet på nytt når det er rettet."
        done
    else
        frist=$(( $(date +%s) + VENT_PA_NOKKEL ))
        until kontakt_ok; do
            if [ "$(date +%s)" -ge "$frist" ]; then
                vis_ls_remote_feil
                stopp "Fikk ikke kontakt med $KILDE. Legg deploy key inn i GitHub (over), og kjør skriptet på nytt."
            fi
            sleep 10
        done
    fi
    ok "Kontakt med $KILDE (grenen $GREN) som $BRUKER"
fi

# =====================================================================================================================
steg "4. Koden, konfigen og første utgave"
# =====================================================================================================================
# Koden hentes som root til en mappe bare root kan skrive i: installeren og malene root bruker, skal ikke kunne endres
# av andre (INSTALL.md, «Første installasjon»). Root bruker egne kopier av nøkkelen og av github-linja som er sjekket,
# ikke filene i hjemmemappa til deploy.
if [ "$SSH_KILDE" = 1 ]; then
    (umask 077; som "$BRUKER" cat "$NOKKEL" >"$ARBEID/deploy_key") || stopp "Kan ikke lese $NOKKEL som $BRUKER."
fi
GIT_SSH_ROOT="ssh -i $ARBEID/deploy_key -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$ARBEID/known_hosts -F /dev/null"
kjor env GIT_SSH_COMMAND="$GIT_SSH_ROOT" GIT_TERMINAL_PROMPT=0 git clone --quiet --depth 1 --single-branch --branch "$GREN" "$KILDE" "$ARBEID/kode"
KODE=$ARBEID/kode
KODE_SHA=$(git -C "$KODE" rev-parse HEAD)
ok "Hentet $GREN (${KODE_SHA:0:12})"
for f in navigator/verktoy/utrull.php navigator/verktoy/utrulling-felles.php navigator/apache-vhost.conf.eksempel \
    navigator/verktoy/utrulling/navigatoren-utrulling.cron.eksempel navigator/konfig/roller.php.eksempel; do
    [ -f "$KODE/$f" ] || stopp "Koden på $GREN mangler $f. Er det riktig repo og gren?"
done

# Mappene som INSTALL.md avsnitt 2 og 12 beskriver (installeren lager resten og gir dem til deploy). Det som finnes,
# endres ikke her: $ROT og mappene under eies av deploy etter installeren, og en symlenke deploy har lagt der, ville fått
# install -d, chmod og chown (som følger lenker) til å endre målet. Nye mapper lages med mkdir (følger ingen lenke) og
# chgrp -h.
install -d -o "$WEBBRUKER" -g "$WEBGRUPPE" -m 0700 "$LAGRING"
for m in "$ROT" "$ROT/delt" "$ROT/delt/konfig"; do
    if [ -L "$m" ]; then stopp "$m er en symlenke. Fjern den, og kjør skriptet på nytt."; fi
    if [ ! -e "$m" ]; then
        if [ "$m" = "$ROT/delt/konfig" ]; then mkdir -m 0750 "$m"; chgrp -h "$WEBGRUPPE" "$m"; else mkdir -m 0755 "$m"; fi
    fi
    [ -d "$m" ] || stopp "$m er ikke en mappe."
done

# roller.php: lages første gang med nye hemmeligheter. Ved nye kjøringer beholdes alt som står der (også hemmeligheten
# og nøkkelen), og bare det du har oppgitt på nytt (SMTP, avsender, domenet), endres. De gamle verdiene kommer som JSON
# (roller_last, lest av webserverbrukeren); root kjører aldri selve fila.
roller_last
cat >"$ARBEID/roller.php.php" <<'PHP'
<?php
// Lager konfig/roller.php for tilganger.no (fra installer-server.sh). Verdiene kommer fra miljøet; ingenting skrives ut
// annet enn den nye fila (til stdout, som skriptet legger på plass).
$gammel = json_decode((string) file_get_contents($argv[1]), true);
$gammel = is_array($gammel) ? $gammel : [];
$e = static fn(string $n): string => (string) getenv($n);
$k = array_replace_recursive([
    'lagring' => '',
    'basisUrl' => '',
    'hemmelighet' => '',
    'epost' => [
        'metode' => 'smtp',
        'fra' => '',
        'fraNavn' => 'tilganger.no',
        'smtp' => ['vert' => '', 'port' => 587, 'kryptering' => 'tls', 'bruker' => '', 'passord' => '', 'tidsavbrudd' => 5],
    ],
    'grenser' => ['epostMellomrom' => 60, 'epostPerTime' => 5, 'ipPerTime' => 20, 'invitasjonerPerTime' => 20,
        'invitasjonerPerKontoPerTime' => 30],
    'oppdatering' => ['nokkel' => '', 'ventEtterFeil' => 1800, 'maksFall' => 0.3,
        'hengerEtter' => 3600, 'maksAlder' => 86400],
], $gammel);
$k['lagring'] = $e('NAV_LAGRING');
$k['basisUrl'] = 'https://' . $e('NAV_DOMENE') . '/';
if (strlen((string) $k['hemmelighet']) < 32) {
    $k['hemmelighet'] = $e('NAV_NY_HEMMELIGHET');
}
if (strlen((string) $k['oppdatering']['nokkel']) < 32) {
    $k['oppdatering']['nokkel'] = $e('NAV_NY_NOKKEL');
}
$k['epost']['fra'] = $e('NAV_AVSENDER');
if ($e('NAV_SMTP_ENDRE') === '1') {
    $k['epost']['metode'] = 'smtp';
    $k['epost']['smtp']['vert'] = $e('NAV_SMTP_VERT');
    $k['epost']['smtp']['port'] = (int) $e('NAV_SMTP_PORT');
    $k['epost']['smtp']['kryptering'] = $e('NAV_SMTP_KRYPTERING');
    $k['epost']['smtp']['bruker'] = $e('NAV_SMTP_BRUKER');
    if ($e('NAV_SMTP_PASSORD') !== '') {
        $k['epost']['smtp']['passord'] = $e('NAV_SMTP_PASSORD');
    }
    if ($e('NAV_SMTP_CAFIL') !== '') {
        $k['epost']['smtp']['cafil'] = $e('NAV_SMTP_CAFIL');
    }
}
if ($e('NAV_TEST_RAADATA') !== '') { // BARE FOR TESTING: bygg fra lagrede rådata i stedet for å hente fra Altinn
    $k['oppdatering']['testFraMappe'] = $e('NAV_TEST_RAADATA');
    $k['oppdatering']['testAltinnData'] = $e('NAV_TEST_RAADATA') . '/altinn-data.js';
}
function eksport(mixed $v, int $nivaa): string
{
    if (!is_array($v)) {
        return var_export($v, true);
    }
    $inn = str_repeat('    ', $nivaa + 1);
    $ut = "[\n";
    foreach ($v as $n => $x) {
        $ut .= $inn . var_export($n, true) . ' => ' . eksport($x, $nivaa + 1) . ",\n";
    }
    return $ut . str_repeat('    ', $nivaa) . ']';
}
echo "<?php\n"
    . "// Konfig for tilganger.no (Egne roller og oppdateringssiden), laget av navigator/verktoy/installer-server.sh.\n"
    . "// Alle valgene er forklart i navigator/konfig/roller.php.eksempel og INSTALL.md, avsnitt 5.\n"
    . "// Fila har hemmeligheter: root:www-data 0640. Endre den med sudoedit; skriptet beholder endringene dine.\n"
    . "// hemmelighet: må aldri byttes (konto-id-ene og delingslenkene bygger på den). Legg den i passordhvelvet.\n"
    . 'return ' . eksport($k, 0) . ";\n";
PHP
skriv_roller() { # skriv_roller <domene>: lager eller oppdaterer roller.php med basisUrl for domenet
    local domene=$1 tmp
    local NY_HEMMELIGHET NY_NOKKEL FANTES
    NY_HEMMELIGHET=$(openssl rand -hex 32)
    NY_NOKKEL=$(openssl rand -hex 32)
    (
        umask 077
        NAV_LAGRING=$LAGRING NAV_DOMENE=$domene NAV_NY_HEMMELIGHET=$NY_HEMMELIGHET NAV_NY_NOKKEL=$NY_NOKKEL NAV_AVSENDER=$AVSENDER \
        NAV_SMTP_ENDRE=$SMTP_ENDRE NAV_SMTP_VERT=$SMTP_VERT NAV_SMTP_PORT=$SMTP_PORT NAV_SMTP_KRYPTERING=$SMTP_KRYPTERING \
        NAV_SMTP_BRUKER=$SMTP_BRUKER NAV_SMTP_PASSORD=$SMTP_PASSORD NAV_SMTP_CAFIL=$SMTP_CAFIL NAV_TEST_RAADATA=$T_RAADATA \
            "$PHP" -d serialize_precision=-1 "$ARBEID/roller.php.php" "$ARBEID/roller.json" >"$ARBEID/roller.php.ny"
    )
    unset NY_HEMMELIGHET NY_NOKKEL
    "$PHP" -l "$ARBEID/roller.php.ny" >/dev/null || stopp "Den nye roller.php har syntaksfeil (feil i skriptet)."
    if [ -f "$ROLLER" ] && cmp -s "$ARBEID/roller.php.ny" "$ROLLER"; then
        ok "$ROLLER er uendret (hemmeligheten og nøkkelen er beholdt)"
    else
        FANTES=0
        [ -f "$ROLLER" ] && FANTES=1
        if [ "$FANTES" = 1 ]; then
            # Kopien har hemmelighetene (0600, bare root). De tre nyeste beholdes; eldre slettes med shred.
            install -d -m 0700 "$SIKKERHETSKOPI"
            (umask 077; som "$WEBBRUKER" cat "$ROLLER" >"$SIKKERHETSKOPI/roller.php.$(date +%Y%m%d%H%M%S)")
            find "$SIKKERHETSKOPI" -maxdepth 1 -type f -name 'roller.php.*' -printf '%f\n' | sort -r | tail -n +4 \
                | while IFS= read -r f; do shred -u "$SIKKERHETSKOPI/$f" 2>/dev/null || rm -f "$SIKKERHETSKOPI/$f"; done
        fi
        # Mappa eies av deploy: lag fila under et navn som ikke kan gjettes, med eier og rettighet, og flytt den på plass
        # med rename (erstatter en eventuell symlenke, aldri målet den peker på).
        tmp=$ROT/delt/konfig/.roller.php.$(openssl rand -hex 12)
        install -m 0640 -o root -g "$WEBGRUPPE" "$ARBEID/roller.php.ny" "$tmp"
        mv -f -T "$tmp" "$ROLLER"
        if [ "$FANTES" = 1 ]; then ok "Oppdaterte $ROLLER (hemmeligheten og nøkkelen er beholdt; kopi av den gamle i $SIKKERHETSKOPI)";
        else ok "Laget $ROLLER med ny hemmelighet og ny oppdateringsnøkkel (root:www-data 0640)"; fi
    fi
    rm -f "$ARBEID/roller.php.ny"
    roller_last
}
# Ved bytte av domene skrives det nye domenet i konfigen først når sertifikatet for det finnes (etter steg 5), så en
# certbot som feiler, ikke etterlater en konfig som peker på et domene vhosten ikke har.
if [ "$DOMENE_BYTTES" = 1 ]; then skriv_roller "$TIDLIGERE_DOMENE"; else skriv_roller "$DOMENE"; fi

# Installeren (INSTALL.md, avsnitt 12, «Første installasjon»): fra en kopi som eies av root.
if [ -L "$ROT/current" ] || [ -e "$ROT/current" ]; then
    ok "Første utgave finnes ($ROT/current -> $(readlink "$ROT/current")); installeren hoppes over"
else
    install -d -m 0755 "$INSTALLER_KOPI"
    install -m 0644 -o root -g root "$KODE/navigator/verktoy/utrull.php" "$KODE/navigator/verktoy/utrulling-felles.php" "$INSTALLER_KOPI/"
    INSTALLER_ARG=(installer --rot "$ROT" --tilstand "$TILSTAND" --kilde "$KILDE" --repo "$REPO" --gren "$GREN"
        --adresse "https://$DOMENE/" --bruker "$BRUKER" --webgruppe "$WEBGRUPPE" --etter-bytte "$ETTER_BYTTE")
    if [ "$SSH_KILDE" = 1 ]; then INSTALLER_ARG+=(--ssh-nokkel "$NOKKEL"); fi
    logg "  Kjører utrull.php installer (henter $GREN som $BRUKER, sjekker utgaven og setter current) …"
    logg_fil "\$ $PHP $INSTALLER_KOPI/utrull.php ${INSTALLER_ARG[*]}"
    # Utskriften står i loggen; «Neste steg» fra installeren vises ikke, fordi skriptet gjør de stegene selv.
    if ! "$PHP" "$INSTALLER_KOPI/utrull.php" "${INSTALLER_ARG[@]}" 2>&1 | tee -a "$LOGG" | awk '/^Neste steg/ { skjul = 1 } !skjul { print "    " $0 }'; then
        stopp "utrull.php installer feilet (over)."
    fi
    rm -rf "$INSTALLER_KOPI"
    ok "Første utgave: $ROT/current -> $(readlink "$ROT/current")"
fi
[ -f "$UTRULLING" ] || stopp "Finner ikke $UTRULLING."
[ "$(stat -c '%U:%G %a' "$UTRULLING")" = "$BRUKER:$WEBGRUPPE 640" ] || stopp "$UTRULLING skal være $BRUKER:$WEBGRUPPE 0640 (er $(stat -c '%U:%G %a' "$UTRULLING"))."
[ "$(stat -c '%U:%G %a' "$ROLLER")" = "root:$WEBGRUPPE 640" ] || stopp "$ROLLER skal være root:$WEBGRUPPE 0640 (er $(stat -c '%U:%G %a' "$ROLLER"))."
NAV=$ROT/current/navigator
[ -L "$NAV/konfig/roller.php" ] || merk "Utgaven som kjører, har ikke symlenken konfig/roller.php (den kommer med neste utgave). Kjør «sudo -u $BRUKER $PHP $NAV/verktoy/utrull.php kjor --tving» etter installasjonen."

# Endringer i utrulling.php ved en ny kjøring (domene, gren; CA-fila i testmodus). Fila eies av deploy, i en mappe deploy
# eier: root leser den som deploy (som tekst, aldri som PHP), lager den nye med eier og rettighet under et navn som ikke
# kan gjettes, og flytter den på plass med rename (som roller.php).
cat >"$ARBEID/endre-utrulling.php" <<'PHP'
<?php
// Bytter verdien til nøkler på øverste nivå i utrulling.php (linjer som «    'gren' => 'main',»), eller legger dem til.
$t = (string) file_get_contents($argv[1]);
for ($i = 2; $i + 1 < count($argv); $i += 2) {
    $linje = "    '" . $argv[$i] . "' => " . var_export($argv[$i + 1], true) . ',';
    $ny = preg_replace('~^    \'' . preg_quote($argv[$i], '~') . '\' => .*,$~m', addcslashes($linje, '\\$'), $t, -1, $antall);
    if ($antall === 0) {
        $ny = preg_replace('~^\];\s*\z~m', addcslashes($linje, '\\$') . "\n];\n", $t, 1, $antall);
    }
    if ($antall !== 1) {
        fwrite(STDERR, "fant ikke '{$argv[$i]}' nøyaktig én gang\n");
        exit(3);
    }
    $t = $ny;
}
echo $t;
PHP
skriv_utrulling() { # skriv_utrulling <nøkkel> <verdi> [<nøkkel> <verdi> …]
    local tmp
    som "$BRUKER" cat "$UTRULLING" >"$ARBEID/utrulling.gml" || stopp "Kan ikke lese $UTRULLING som $BRUKER."
    "$PHP" "$ARBEID/endre-utrulling.php" "$ARBEID/utrulling.gml" "$@" >"$ARBEID/utrulling.ny" 2>"$ARBEID/endre.err" \
        || stopp "Kan ikke endre $UTRULLING: $(cat "$ARBEID/endre.err"). Endre den for hånd (sudoedit)."
    "$PHP" -l "$ARBEID/utrulling.ny" >/dev/null 2>&1 || stopp "Den endrede utrulling.php har syntaksfeil (feil i skriptet). Ingenting er endret."
    if cmp -s "$ARBEID/utrulling.gml" "$ARBEID/utrulling.ny"; then return 0; fi
    tmp=$ROT/delt/konfig/.utrulling.php.$(openssl rand -hex 12)
    install -m 0640 -o "$BRUKER" -g "$WEBGRUPPE" "$ARBEID/utrulling.ny" "$tmp"
    mv -f -T "$tmp" "$UTRULLING"
    rm -f "$ARBEID/utrulling.gml" "$ARBEID/utrulling.ny"
}
endringer=()
if [ "$GREN_BYTTES" = 1 ]; then endringer+=(gren "$GREN"); fi
if [ -n "$T_CA" ] && ! som "$BRUKER" grep -q "^    'ca' => " "$UTRULLING"; then
    endringer+=(ca "$T_CA") # BARE FOR TESTING: røyktesten må stole på CA-en til testsertifikatet
    merk "TESTMODUS: legger 'ca' => '$T_CA' i $UTRULLING"
fi
if [ ${#endringer[@]} -gt 0 ]; then
    skriv_utrulling "${endringer[@]}"
    tekst=""
    for ((i = 0; i < ${#endringer[@]}; i += 2)); do tekst+="${tekst:+, }${endringer[i]} = ${endringer[i + 1]}"; done
    ok "Oppdaterte $UTRULLING ($tekst; deploy:$WEBGRUPPE 0640)"
fi
ETTER_BYTTE_KONFIG=$(les_utrulling etterBytte || true)
if [ "$ETTER_BYTTE_KONFIG" != "[\"${ETTER_BYTTE//\//\\/}\"]" ]; then
    merk "etterBytte i $UTRULLING er $ETTER_BYTTE_KONFIG, ikke [\"$ETTER_BYTTE\"]. Den må stemme med sudoers-regelen (INSTALL.md, avsnitt 12)."
fi

# =====================================================================================================================
steg "5. Apache-vhost og HTTPS"
# =====================================================================================================================
# En annen vhost med samme navn ville tatt forespørslene; da stopper skriptet i stedet for å endre den.
vhoster=$(apache2ctl -S 2>/dev/null || true)
konflikt=$(grep -E "(namevhost|alias) $DOMENE( |$)" <<<"$vhoster" | grep -v "$(basename "$VHOST")" || true)
if [ -n "$konflikt" ]; then
    stopp "En annen vhost bruker allerede $DOMENE: $konflikt. Fjern den, eller velg et annet domene."
fi
install -d -m 0755 "$ACME_ROT/.well-known/acme-challenge"

cat >"$ARBEID/vhost.php" <<'PHP'
<?php
// Lager Apache-vhosten fra navigator/apache-vhost.conf.eksempel (fra installer-server.sh).
[, $malfil, $domene, $sert, $nokkel, $fase, $acme] = $argv;
$v = file_get_contents($malfil);
$bytt = static function (string $fra, string $til) use (&$v): void {
    $n = substr_count($v, $fra);
    if ($n !== 1) {
        fwrite(STDERR, "apache-vhost.conf.eksempel har ikke linja «" . trim($fra) . "» nøyaktig én gang ($n). Skriptet må oppdateres.\n");
        exit(3);
    }
    $v = str_replace($fra, $til, $v);
};
$bytt("    SSLCertificateFile    /etc/letsencrypt/live/navigator.eksempel.no/fullchain.pem\n", "    SSLCertificateFile    $sert\n");
$bytt("    SSLCertificateKeyFile /etc/letsencrypt/live/navigator.eksempel.no/privkey.pem\n", "    SSLCertificateKeyFile $nokkel\n");
$bytt("    Redirect permanent / https://navigator.eksempel.no/\n",
    "    # Let's Encrypt (certbot --webroot) henter utfordringen over HTTP; alt annet sendes videre til HTTPS.\n"
    . "    Alias /.well-known/acme-challenge/ $acme/.well-known/acme-challenge/\n"
    . "    <Directory $acme/.well-known/acme-challenge>\n"
    . "        Options None\n        AllowOverride None\n        Require all granted\n    </Directory>\n"
    . "    RewriteEngine On\n"
    . "    RewriteCond %{REQUEST_URI} !^/\\.well-known/acme-challenge/\n"
    . "    RewriteRule ^ https://navigator.eksempel.no%{REQUEST_URI} [R=301,L]\n");
$bytt("    LimitRequestBody 1048576\n",
    "    LimitRequestBody 1048576\n\n"
    . "    # PHP-innstillingene tilganger.no trenger (INSTALL.md, avsnitt 1), bare for dette nettstedet: datahentingen bruker\n"
    . "    # opptil rundt 160 MB, og flyttallene i datafilene krever serialize_precision -1. Andre nettsteder påvirkes ikke.\n"
    . "    <IfModule php_module>\n"
    . "        php_admin_value memory_limit 512M\n"
    . "        php_admin_value serialize_precision -1\n"
    . "    </IfModule>\n");
$v = str_replace('navigator.eksempel.no', $domene, $v);
$hode = "# tilganger.no: laget av navigator/verktoy/installer-server.sh fra navigator/apache-vhost.conf.eksempel.\n"
    . "# Kjøres skriptet på nytt, skrives fila om (med en kopi av den gamle i /var/backups/navigatoren).\n";
if ($fase === 'http') {
    // Før sertifikatet finnes: bare port 80, så certbot kan hente utfordringen.
    if (!preg_match('~<VirtualHost \*:80>.*?</VirtualHost>\n~s', $v, $m)) {
        fwrite(STDERR, "Fant ikke <VirtualHost *:80> i apache-vhost.conf.eksempel.\n");
        exit(3);
    }
    $v = "# Midlertidig (bare HTTP) til sertifikatet er hentet.\n" . $m[0];
}
echo $hode, $v;
PHP

# Skriver vhosten, slår den på og sjekker konfigen. Feiler configtest, legges den gamle tilbake, så Apache aldri står
# med en konfig som ikke virker (andre nettsteder skal ikke merke noe).
VHOST_ENDRET=0
VHOST_KOPI=""
skriv_vhost() { # skriv_vhost http|full; setter VHOST_ENDRET og VHOST_KOPI (kopien av den gamle)
    local fase=$1 ny=$ARBEID/vhost.conf kopi=""
    VHOST_ENDRET=0
    VHOST_KOPI=""
    if ! "$PHP" "$ARBEID/vhost.php" "$KODE/navigator/apache-vhost.conf.eksempel" "$DOMENE" "${SERT:-/dev/null}" "${SERT_NOKKEL:-/dev/null}" "$fase" "$ACME_ROT" >"$ny" 2>"$ARBEID/vhost.err"; then
        stopp "Kunne ikke lage vhosten: $(cat "$ARBEID/vhost.err")"
    fi
    if [ -f "$VHOST" ] && cmp -s "$ny" "$VHOST" && [ -e /etc/apache2/sites-enabled/datanavigator.conf ]; then
        ok "Vhosten $VHOST er uendret"
        return 0
    fi
    if [ -f "$VHOST" ]; then
        install -d -m 0700 "$SIKKERHETSKOPI"
        kopi=$SIKKERHETSKOPI/datanavigator.conf.$(date +%Y%m%d%H%M%S)
        cp -p "$VHOST" "$kopi"
    fi
    install -m 0644 -o root -g root "$ny" "$VHOST"
    a2ensite -q datanavigator >&3 2>&1
    if ! apache2ctl configtest >"$ARBEID/configtest" 2>&1; then
        cat "$ARBEID/configtest" >&3
        if [ -n "$kopi" ]; then cp -p "$kopi" "$VHOST"; else a2dissite -q datanavigator >&3 2>&1; rm -f "$VHOST"; fi
        sed 's/^/    /' "$ARBEID/configtest" | grep -v AH00558 || true
        stopp "apache2ctl configtest feilet med den nye vhosten. Den gamle konfigen er lagt tilbake."
    fi
    VHOST_ENDRET=1
    VHOST_KOPI=$kopi
    apache_last_pa_nytt
    if [ "$fase" = http ]; then
        ok "Midlertidig vhost (bare port 80, til sertifikatet er hentet) i $VHOST${kopi:+ (kopi av den gamle: $kopi)}"
    else
        ok "Vhosten $VHOST er lagt inn og slått på${kopi:+ (kopi av den gamle: $kopi)}"
    fi
}

if [ "$BRUK_CERTBOT" = 1 ] && [ ! -f "$LE_LIVE/fullchain.pem" ]; then
    # En vhost for domenet som allerede slipper Let's Encrypt til (fra skriptet), beholdes mens sertifikatet hentes, så
    # HTTPS ikke tas ned. Ellers legges en midlertidig vhost med bare port 80 inn, og den gamle legges tilbake hvis
    # certbot feiler.
    midlertidig=0
    var_pa=0
    [ -e /etc/apache2/sites-enabled/datanavigator.conf ] && var_pa=1
    if [ "$var_pa" = 1 ] && grep -qF "Alias /.well-known/acme-challenge/ $ACME_ROT/.well-known/acme-challenge/" "$VHOST" \
        && grep -qE "^[[:space:]]*ServerName[[:space:]]+${DOMENE//./\\.}[[:space:]]*$" "$VHOST"; then
        ok "Vhosten som finnes, slipper Let's Encrypt til; den beholdes mens sertifikatet hentes"
    else
        skriv_vhost http
        midlertidig=$VHOST_ENDRET
    fi
    logg "  Henter sertifikat fra Let's Encrypt for $DOMENE (DNS må peke hit, og port 80 må være åpen) …"
    if ! certbot certonly --webroot -w "$ACME_ROT" -d "$DOMENE" --email "$LE_EPOST" --agree-tos --no-eff-email \
        --non-interactive --deploy-hook "$RELOAD_KOMMANDO" >"$ARBEID/certbot" 2>&1; then
        cat "$ARBEID/certbot" >&3
        tail -n 12 "$ARBEID/certbot" | sed 's/^/    /'
        tilbake=""
        if [ "$midlertidig" = 1 ]; then
            if [ -n "$VHOST_KOPI" ]; then
                cp -p "$VHOST_KOPI" "$VHOST"
                [ "$var_pa" = 1 ] || a2dissite -q datanavigator >&3 2>&1
                tilbake=" Vhosten er lagt tilbake slik den var."
            else
                a2dissite -q datanavigator >&3 2>&1 || true
                rm -f "$VHOST"
                tilbake=" Den midlertidige vhosten er fjernet igjen."
            fi
            if apache2ctl configtest >&3 2>&1; then apache_last_pa_nytt; fi
        fi
        stopp "certbot fikk ikke sertifikat for $DOMENE. Sjekk at domenet er riktig, at det peker på denne serveren (A/AAAA i DNS), og at port 80 er åpen inn.$tilbake Har du et sertifikat selv, kjør skriptet på nytt med --sertifikat og --sertifikatnokkel."
    fi
    cat "$ARBEID/certbot" >&3
    ok "Sertifikat fra Let's Encrypt i $LE_LIVE (fornyes av certbot)"
fi
if [ "$BRUK_CERTBOT" = 1 ]; then
    SERT=$LE_LIVE/fullchain.pem
    SERT_NOKKEL=$LE_LIVE/privkey.pem
fi
skriv_vhost full
if [ "$DOMENE_BYTTES" = 1 ]; then
    skriv_roller "$DOMENE"
    skriv_utrulling adresse "https://$DOMENE/"
    ok "Domenet er byttet til $DOMENE (adresse i $UTRULLING og basisUrl i $ROLLER)"
fi

# =====================================================================================================================
steg "6. Sudoers-regelen og cron for utrulleren"
# =====================================================================================================================
cat >"$ARBEID/sudoers" <<EOF
# tilganger.no: lar driftsbrukeren $BRUKER laste Apache på nytt etter et bytte av utgave (etterBytte i
# $UTRULLING), og ingenting annet. Laget av installer-server.sh fra
# navigator/verktoy/utrulling/navigatoren-utrulling.sudoers.eksempel (bare linja for Apache med mod_php).
$BRUKER ALL=(root) NOPASSWD: $SUDO_KOMMANDO
EOF
visudo -cf "$ARBEID/sudoers" >&3 2>&1 || stopp "visudo godtar ikke sudoers-regelen (feil i skriptet)."
if [ -f "$SUDOERS" ] && cmp -s "$ARBEID/sudoers" "$SUDOERS"; then
    ok "Sudoers-regelen $SUDOERS er uendret"
else
    install -m 0440 -o root -g root "$ARBEID/sudoers" "$SUDOERS"
    visudo -cf "$SUDOERS" >&3 2>&1 || { rm -f "$SUDOERS"; stopp "visudo godtar ikke $SUDOERS; fila er fjernet."; }
    ok "Sudoers-regelen $SUDOERS: $BRUKER kan kjøre «$SUDO_KOMMANDO»"
fi

if [ -n "$MAILTO" ]; then mailto_linje="MAILTO=$MAILTO"; else mailto_linje="# MAILTO=drift@eksempel.no   (ikke satt: e-posten fra cron går til $BRUKER lokalt)"; fi
sed -e "s|^MAILTO=.*|$mailto_linje|" -e "s|/usr/bin/php |$PHP |" \
    "$KODE/navigator/verktoy/utrulling/navigatoren-utrulling.cron.eksempel" >"$ARBEID/cron"
grep -q "^\* \* \* \* \* $BRUKER $PHP $NAV/verktoy/utrull.php kjor --stille\$" "$ARBEID/cron" || stopp "Cron-eksempelet har endret seg; skriptet må oppdateres."
if [ -f "$CRONFIL" ] && cmp -s "$ARBEID/cron" "$CRONFIL"; then
    ok "Cron-fila $CRONFIL er uendret"
else
    install -m 0644 -o root -g root "$ARBEID/cron" "$CRONFIL"
    ok "Cron-fila $CRONFIL: utrulleren hvert minutt som $BRUKER${MAILTO:+, e-post til $MAILTO}"
fi
if har_systemd; then
    systemctl is-active --quiet cron || kjor systemctl enable --now cron
elif ! pgrep -x cron >/dev/null; then
    merk "cron kjører ikke (ingen systemd). Start cron, ellers kjøres ikke utrulleren."
fi

logg "  Første kjøring av utrulleren (sjekker mot GitHub og setter statusen) …"
if som "$BRUKER" "$PHP" "$NAV/verktoy/utrull.php" kjor >"$ARBEID/kjor" 2>&1; then
    sed 's/^/    /' "$ARBEID/kjor" | tee -a "$LOGG"
    ok "utrull.php kjor gikk bra"
else
    sed 's/^/    /' "$ARBEID/kjor" | tee -a "$LOGG"
    merk "utrull.php kjor feilet (over). Sluttsjekken viser mer."
fi

# =====================================================================================================================
steg "7. Første datahenting"
# =====================================================================================================================
OPPD_NOKKEL=$(les_roller oppdatering.nokkel)
(umask 077; printf 'X-Oppdater-Nokkel: %s\n' "$OPPD_NOKKEL" >"$ARBEID/nokkel-hode")
CURL_LOKAL=(curl -sS --noproxy '*' --max-time 30 --resolve "$DOMENE:443:127.0.0.1" --resolve "$DOMENE:80:127.0.0.1")
if [ -n "$T_CA" ]; then CURL_LOKAL+=(--cacert "$T_CA"); fi # BARE FOR TESTING
json_felt() { "$PHP" -r '$d = json_decode(stream_get_contents(STDIN), true); $v = $d; foreach (explode(".", $argv[1]) as $n) { $v = is_array($v) ? ($v[$n] ?? null) : null; } echo is_bool($v) ? ($v ? "true" : "false") : (is_scalar($v) ? (string) $v : "");' "$1"; }
oppd_status() { "${CURL_LOKAL[@]}" -H @"$ARBEID/nokkel-hode" "https://$DOMENE/api/oppdater?status=1" 2>/dev/null || true; }

status=$(oppd_status)
if [ "$(json_felt iOrden <<<"$status")" = true ]; then
    ok "Dataene er hentet fra før (siste vellykkede: $(json_felt sisteVellykkede <<<"$status"))"
else
    if [ "$(json_felt kjorer <<<"$status")" != true ]; then
        svar=$("${CURL_LOKAL[@]}" -X POST -H @"$ARBEID/nokkel-hode" "https://$DOMENE/api/oppdater?tving=1" 2>&1 || true)
        case "$(json_felt status <<<"$svar")" in
            startet|"kjører allerede") logg "  Hentingen er startet. Den tar vanligvis 1–2 minutter …" ;;
            *) logg "  Svar fra /api/oppdater: $svar"; merk "Fikk ikke startet hentingen." ;;
        esac
    fi
    OPPD_LOGG=$LAGRING/logg/oppdatering.logg
    start=$(date +%s)
    sist=""
    while true; do
        sleep 5
        status=$(oppd_status)
        [ "$(json_felt kjorer <<<"$status")" = true ] || break
        linje=$(som "$WEBBRUKER" tail -n 1 "$OPPD_LOGG" 2>/dev/null | cut -c1-110 || true)
        if [ "$linje" != "$sist" ]; then logg "    $(( $(date +%s) - start )) s: ${linje#* }"; sist=$linje; fi
        if [ $(( $(date +%s) - start )) -gt 1200 ]; then merk "Hentingen har gått i over 20 minutter; venter ikke lenger."; break; fi
    done
    if [ "$(json_felt lyktes <<<"$status")" = true ] && [ -f "$ROT/delt/data/.aktiv" ]; then
        ok "Dataene er hentet ($(json_felt melding <<<"$status")), og data/.aktiv peker på den nye versjonen"
    else
        som "$WEBBRUKER" tail -n 8 "$OPPD_LOGG" 2>/dev/null | sed 's/^/    /' || true
        merk "Hentingen lyktes ikke ennå (se $OPPD_LOGG). tilganger.no bruker datafilene fra git til en henting lykkes."
    fi
fi

# =====================================================================================================================
steg "8. Webhook i GitHub"
# =====================================================================================================================
WEBHOOK_HEMMELIGHET=$(les_utrulling github.hemmelighet)
WEBHOOK_LOGG=$TILSTAND/ko/.webhook.logg
WEBHOOK_AVVIST=$TILSTAND/ko/.webhook-avvist.logg
WEBHOOK_OK=ukjent
simuler_ping() { # BARE FOR TESTING: en ping slik GitHub sender den
    local kropp sig
    kropp="{\"zen\":\"Test fra installer-server.sh\",\"hook_id\":1,\"repository\":{\"full_name\":\"$REPO\"}}"
    sig=$(printf '%s' "$kropp" | NAV_H=$WEBHOOK_HEMMELIGHET "$PHP" -r 'echo hash_hmac("sha256", stream_get_contents(STDIN), getenv("NAV_H"));')
    "${CURL_LOKAL[@]}" -o /dev/null -X POST -H 'Content-Type: application/json' -H 'X-GitHub-Event: ping' \
        -H "X-GitHub-Delivery: test-$(date +%s)-$RANDOM" -H "X-Hub-Signature-256: sha256=$sig" --data-binary "$kropp" \
        "https://$DOMENE/api/github" || true
}
# Ser etter en levering i webhook-loggene etter tidspunktet $1 (samme format som loggen: 2026-12-25T12:00:00Z).
ping_resultat() {
    local fra=$1 linje
    linje=$(som "$WEBBRUKER" cat "$WEBHOOK_LOGG" 2>/dev/null | awk -v fra="$fra" '$1 >= fra' | grep -E 'hendelse=(ping|push) ' | tail -n 1 || true)
    if [ -n "$linje" ]; then
        case "$linje" in
            *"status=200 ok"*|*"status=202"*|*"status=200 allerede"*|*"status=200 ignorert"*) echo ok ;;
            *"status=403"*) echo "feil-repo" ;;
            *"status=415"*) echo "feil-type" ;;
            *) echo "annet: ${linje#* }" ;;
        esac
        return
    fi
    linje=$(som "$WEBBRUKER" cat "$WEBHOOK_AVVIST" 2>/dev/null | awk -v fra="$fra" '$1 >= fra' | grep -E 'status=401' | tail -n 1 || true)
    if [ -n "$linje" ]; then echo "feil-secret"; return; fi
    echo ingen
}
if [ "$(ping_resultat 0000)" = ok ]; then
    WEBHOOK_OK=ja
    ok "Webhooken har levert før (se $WEBHOOK_LOGG); hopper over pausen"
elif [ "$HOPP_OVER_WEBHOOK" = 1 ]; then
    WEBHOOK_OK=hoppet
    merk "Hopper over webhooken (--hopp-over-webhook). Innstillingene står i $SAMMENDRAG."
else
    logg ""
    logg "  ┌─ PAUSE: lag webhooken i GitHub ───────────────────────────────────────────────────────────────"
    logg "  │ 1. Åpne https://github.com/$REPO/settings/hooks/new"
    logg "  │    (repoet → Settings → Webhooks → Add webhook)"
    logg "  │ 2. Payload URL:       https://$DOMENE/api/github"
    logg "  │ 3. Content type:      application/json"
    logg "  │ 4. Secret:            (vises under, står ikke i loggen)"
    logg "  │ 5. SSL verification:  Enable SSL verification"
    logg "  │ 6. Which events:      Just the push event"
    logg "  │ 7. Active:            på, og trykk «Add webhook»"
    logg "  └────────────────────────────────────────────────────────────────────────────────────────────────"
    if tty_ok; then
        printf '    Secret: %s\n' "$WEBHOOK_HEMMELIGHET" # bare på skjermen, ikke i loggen
    else
        logg "    Secret: skrives til $SAMMENDRAG til slutt (vises ikke på skjermen uten terminal)"
    fi
    # Leveringer fra og med nå teller, også en «Redeliver» mens skriptet venter på svar på «Sjekke igjen?».
    fra=$(date -u +%FT%TZ)
    forste=1
    while true; do
        if [ "$T_PING" = 1 ] && [ "$forste" = 1 ]; then
            merk "TESTMODUS: sender en signert ping selv (i stedet for GitHub)"
            simuler_ping
        elif tty_ok && [ "$forste" = 1 ]; then
            vent_enter "Trykk Enter når webhooken er lagt inn (GitHub sender en ping med en gang) … "
        fi
        forste=0
        logg "  Venter på pingen fra GitHub (inntil 60 sekunder) …"
        resultat=ingen
        for _ in $(seq 12); do
            resultat=$(ping_resultat "$fra")
            [ "$resultat" = ingen ] || break
            sleep 5
        done
        case "$resultat" in
            ok) WEBHOOK_OK=ja; ok "Pingen fra GitHub kom fram og ble godtatt (200)"; break ;;
            feil-secret) logg "  ✘ En levering kom fram, men signaturen stemmer ikke: Secret i GitHub er ikke lik den over." ;;
            feil-repo) logg "  ✘ Pingen kom fram, men fra et annet repo enn $REPO." ;;
            feil-type) logg "  ✘ Pingen kom fram, men med feil Content type: velg application/json." ;;
            ingen) logg "  ✘ Ingen levering kom fram. Sjekk Payload URL, at brannmuren slipper GitHub inn på 443, og «Recent Deliveries» i GitHub." ;;
            *) logg "  ✘ Uventet svar: $resultat" ;;
        esac
        logg "    Rett innstillingen i GitHub, og trykk «Redeliver» på pingen under «Recent Deliveries»."
        if tty_ok && ja_nei "Sjekke igjen (nei: hopp over)?" j; then continue; fi
        WEBHOOK_OK=nei
        merk "Hopper over sjekken av webhooken. Reserven i utrulleren ser likevel etter ny kode hvert tiende minutt."
        break
    done
fi

# =====================================================================================================================
steg "9. Crontab for den eksterne serveren"
# =====================================================================================================================
EKSTERN_CRON=$(cat <<EOF
# tilganger.no: be om ny henting hver time (17 over, ikke på hel time). Svaret kommer på under ett sekund.
17 * * * * curl -fsS --max-time 30 --retry 2 --retry-delay 60 -H @"\$HOME/.navigator-nokkel" https://$DOMENE/api/oppdater >/dev/null
# Overvåking hver morgen: varsle (cron sender utskriften på e-post) hvis siste henting feilet, henger eller er eldre enn et døgn.
40 6 * * * curl -fsS --max-time 30 -H @"\$HOME/.navigator-nokkel" "https://$DOMENE/api/oppdater?status=1" | grep -q '"iOrden": true' || echo "tilganger.no: datahentingen er ikke i orden (feilet, henger eller er eldre enn et døgn) – se ?status=1 og $LAGRING/logg/oppdatering.logg"
# Overvåking av utrullingen fra GitHub hver time.
45 * * * * curl -fsS --max-time 30 -H @"\$HOME/.navigator-nokkel" https://$DOMENE/api/utrulling | grep -q '"iOrden": true' || echo "tilganger.no: utrullingen fra GitHub er ikke i orden – se /api/utrulling og $TILSTAND/logg/utrulling.logg"
EOF
)
logg "  På den EKSTERNE serveren (INSTALL.md, avsnitt 7): lag brukeren og nøkkelfila (kommandoene med nøkkelen står i"
logg "  $SAMMENDRAG), og lim inn dette med «sudo crontab -u navigator-ping -e»:"
logg ""
printf '%s\n' "$EKSTERN_CRON" | sed 's/^/    /' | tee -a "$LOGG"

# =====================================================================================================================
steg "10. Sluttsjekk"
# =====================================================================================================================
ANTALL_OK=0
RETT=()
sjekk() { # sjekk <vilkår 0/1> "tekst" "hva som må rettes"
    if [ "$1" = 0 ]; then
        ANTALL_OK=$((ANTALL_OK + 1))
        logg "  ✔ $2"
    else
        logg "  ✘ $2"
        [ -z "${3:-}" ] || logg "      → $3"
        RETT+=("$2${3:+: $3}")
    fi
}
vilkar() { if "$@" >/dev/null 2>&1; then echo 0; else echo 1; fi; }
hent() { # hent <sti> [curl-valg]: skriver «status» og lagrer hoder og kropp i $ARBEID/h og $ARBEID/k
    local sti=$1
    shift
    "${CURL_LOKAL[@]}" -o "$ARBEID/k" -D "$ARBEID/h" -w '%{http_code}' "$@" "https://$DOMENE$sti" 2>/dev/null || echo 000
}

som "$BRUKER" "$PHP" "$NAV/verktoy/utrull.php" sjekk >"$ARBEID/sjekk" 2>&1 && r=0 || r=1
cat "$ARBEID/sjekk" >&3
sjekk "$r" "utrull.php sjekk: $(tail -n 1 "$ARBEID/sjekk")" "$(grep -E '^  FEIL' "$ARBEID/sjekk" | sed 's/^  FEIL  //' | head -n 3 | tr '\n' ';')"
som "$BRUKER" "$PHP" "$NAV/verktoy/utrull.php" status >"$ARBEID/ustatus" 2>&1 && r=0 || r=1
sjekk "$r" "Utrullingen er i orden (utrull.php status: iOrden)" "se $TILSTAND/logg/utrulling.logg og «sudo -u $BRUKER $PHP $NAV/verktoy/utrull.php status»"
sjekk "$(vilkar apache2ctl configtest)" "apache2ctl configtest" "apache2ctl configtest viser feilen"
manglende_sider=""
for s in $ANDRE_SIDER; do [ -e "/etc/apache2/sites-enabled/$s" ] || manglende_sider+="$s "; done
sjekk "$([ -z "$manglende_sider" ] && echo 0 || echo 1)" "Andre nettsteder er fortsatt på (${ANDRE_SIDER//$'\n'/ })" "slå på igjen: a2ensite $manglende_sider"

kode=$(hent /)
sjekk "$([ "$kode" = 200 ] && grep -q 'tilganger.no' "$ARBEID/k" && echo 0 || echo 1)" "Forsiden over HTTPS: $kode" "se /var/log/apache2/datanavigator-error.log"
cp "$ARBEID/h" "$ARBEID/forside-hoder"
for hode in content-security-policy strict-transport-security x-content-type-options x-frame-options referrer-policy permissions-policy cross-origin-opener-policy; do
    n=$(grep -ci "^$hode:" "$ARBEID/forside-hoder" || true)
    sjekk "$([ "$n" = 1 ] && echo 0 || echo 1)" "Sikkerhetshodet $hode (står $n gang(er))" "skal stå nøyaktig én gang (navigator/.htaccess og vhosten)"
done
server=$(grep -i '^server:' "$ARBEID/forside-hoder" | tr -d '\r' | cut -d' ' -f2- || true)
sjekk "$([[ "$server" =~ [0-9] ]] && echo 1 || echo 0)" "Hodet Server uten versjon (${server:-ingen})" "ServerTokens Prod i /etc/apache2/conf-available/security.conf"
dager=$(( ( $(date -d "$(openssl x509 -in "$SERT" -noout -enddate | cut -d= -f2)" +%s) - $(date +%s) ) / 86400 ))
sjekk "$([ "$dager" -ge 14 ] && echo 0 || echo 1)" "Sertifikatet er gyldig i $dager dager til" "forny sertifikatet"
kode=$("${CURL_LOKAL[@]}" -o /dev/null -w '%{http_code} %{redirect_url}' "http://$DOMENE/api/meta?x=1" 2>/dev/null || true)
sjekk "$([ "$kode" = "301 https://$DOMENE/api/meta?x=1" ] && echo 0 || echo 1)" "http:// sender videre til https:// ($kode)" "se <VirtualHost *:80> i $VHOST"
kode=$(hent /api/meta)
sjekk "$([ "$kode" = 200 ] && grep -q '"generert"' "$ARBEID/k" && echo 0 || echo 1)" "/api/meta gir 200 og JSON" "mod_rewrite og AllowOverride All (INSTALL.md, Feilsøking)"
kode=$(hent /api/konto)
sjekk "$([ "$kode" = 401 ] && grep -q 'ikke-innlogget' "$ARBEID/k" && echo 0 || echo 1)" "API-et for Egne roller svarer (/api/konto uten innlogging: $kode)" "$(json_felt feil <"$ARBEID/k")"
kode=$(hent /api/github)
sjekk "$([ "$kode" = 405 ] && echo 0 || echo 1)" "Webhooken /api/github svarer (GET: $kode)" "skal være 405"
for sti in /verktoy/utrull.php /verktoy/ /konfig/roller.php /konfig/utrulling.php /data/meta.json /data/.aktiv /.git/HEAD \
    /.htaccess /api/oppdater.php /api/github.php /router.php /INSTALL.md /apache-vhost.conf.eksempel /lagring/ /konfig/roller.php.eksempel; do
    kode=$(hent "$sti")
    sjekk "$([[ "$kode" =~ ^40[34]$ ]] && echo 0 || echo 1)" "Sperret: $sti ($kode)" "skal gi 403 eller 404 (navigator/.htaccess og <Directory> i vhosten)"
done
kode=$(hent /api/oppdater)
sjekk "$([ "$kode" = 403 ] && echo 0 || echo 1)" "Oppdateringssiden uten nøkkel: $kode" "skal være 403"
kode=$(hent '/api/oppdater?status=1' -H @"$ARBEID/nokkel-hode")
sjekk "$([ "$kode" = 200 ] && [ "$(json_felt iOrden <"$ARBEID/k")" = true ] && echo 0 || echo 1)" "Datahentingen er i orden (/api/oppdater?status=1: iOrden)" "$(json_felt melding <"$ARBEID/k") – se $LAGRING/logg/oppdatering.logg"
kode=$(hent /api/utrulling -H @"$ARBEID/nokkel-hode")
kj=$(json_felt kjorende.sha <"$ARBEID/k")
gj=$(json_felt gjeldende.sha <"$ARBEID/k")
sjekk "$([ "$kode" = 200 ] && [ "$(json_felt iOrden <"$ARBEID/k")" = true ] && [ -n "$kj" ] && [ "$kj" = "$gj" ] && echo 0 || echo 1)" \
    "/api/utrulling: iOrden, og PHP kjører utgaven current peker på (${kj:0:12})" "se /api/utrulling og $TILSTAND/logg/utrulling.logg"
sjekk "$(vilkar visudo -cf "$SUDOERS")" "Sudoers-regelen er gyldig (visudo -cf)" "visudo -cf $SUDOERS"
# shellcheck disable=SC2086 # kommandoen skal deles i ord
sjekk "$(vilkar som "$BRUKER" sudo -n -l $SUDO_KOMMANDO)" "$BRUKER kan kjøre «$SUDO_KOMMANDO» uten passord" "se $SUDOERS"
if har_systemd; then cron_kjorer=$(vilkar systemctl is-active --quiet cron); else cron_kjorer=$(vilkar pgrep -x cron); fi
sjekk "$([ -f "$CRONFIL" ] && echo "$cron_kjorer" || echo 1)" "Cron kjører utrulleren hvert minutt ($CRONFIL)" "start cron (systemctl enable --now cron)"
sjekk "$([ "$(stat -c '%U:%G %a' "$LAGRING")" = "$WEBGRUPPE:$WEBGRUPPE 700" ] && echo 0 || echo 1)" "Lagringsmappa $LAGRING er $WEBGRUPPE 0700" "chown $WEBGRUPPE:$WEBGRUPPE $LAGRING && chmod 0700 $LAGRING"
SMTP_NA=$(les_roller epost.smtp.vert)
SMTP_PORT_NA=$(les_roller epost.smtp.port)
# SMTP prøves slik tilganger.no bruker det (som webserverbrukeren, med konfigen): TLS med sjekk av sertifikatet, innlogging
# og avsenderadressen (MAIL FROM), men ingen e-post sendes (RSET og QUIT).
SMTP_SJEKK=$(cat <<'PHP'
$k = include $argv[1];
$e = is_array($k) ? ($k['epost'] ?? []) : [];
$s = $e['smtp'] ?? [];
$krypt = (string) ($s['kryptering'] ?? 'tls');
$vert = (string) ($s['vert'] ?? '');
$port = (int) ($s['port'] ?? 587);
$tid = max(1, (int) ($s['tidsavbrudd'] ?? 5));
$ssl = ['verify_peer' => true, 'verify_peer_name' => true, 'peer_name' => $vert, 'SNI_enabled' => true];
if ((string) ($s['cafil'] ?? '') !== '') {
    if (!is_readable((string) $s['cafil'])) {
        exit("CA-fila " . $s['cafil'] . " kan ikke leses av webserverbrukeren
");
    }
    $ssl['cafile'] = (string) $s['cafil'];
}
$c = @stream_socket_client(($krypt === 'ssl' ? 'ssl://' : 'tcp://') . "$vert:$port", $en, $es, (float) $tid, STREAM_CLIENT_CONNECT,
    stream_context_create(['ssl' => $ssl]));
if ($c === false) {
    $m = error_get_last()['message'] ?? '';
    exit("får ikke kontakt med $vert:$port ($es" . (str_contains($m, 'certificate') ? '; sertifikatet kunne ikke godkjennes' : '') . ")\n");
}
stream_set_timeout($c, $tid);
$les = function (int $forventet, string $steg) use ($c): string {
    $svar = '';
    while (($l = fgets($c, 1024)) !== false) {
        $svar .= $l;
        if (strlen($l) < 4 || $l[3] === ' ') {
            break;
        }
    }
    if ((int) substr($svar, 0, 3) !== $forventet) {
        exit("uventet svar ($steg): " . ($svar === '' ? 'forbindelsen ble lukket eller tidsavbrudd' : trim($svar)) . "\n");
    }
    return $svar;
};
$si = function (string $kmd, int $forventet, string $steg) use ($c, $les): string {
    fwrite($c, $kmd . "\r\n");
    return $les($forventet, $steg);
};
$ehlo = static function (string $svar): array {
    $u = [];
    foreach (array_slice(preg_split('/\r?\n/', trim($svar)), 1) as $l) {
        $o = explode(' ', strtoupper(trim(substr($l, 4))), 2);
        $u[$o[0]] = $o[1] ?? '';
    }
    return $u;
};
$les(220, 'hilsen');
$u = $ehlo($si('EHLO ' . (preg_replace('/[^A-Za-z0-9.-]/', '', (string) gethostname()) ?: 'localhost'), 250, 'EHLO'));
if ($krypt === 'tls') {
    if (!array_key_exists('STARTTLS', $u)) {
        exit("tjeneren tilbyr ikke STARTTLS (kryptering tls)\n");
    }
    $si('STARTTLS', 220, 'STARTTLS');
    if (!@stream_socket_enable_crypto($c, true, STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT | STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT)) {
        exit('STARTTLS feilet' . (str_contains(error_get_last()['message'] ?? '', 'certificate') ? ' (sertifikatet kunne ikke godkjennes)' : '') . "\n");
    }
    $u = $ehlo($si('EHLO ' . (preg_replace('/[^A-Za-z0-9.-]/', '', (string) gethostname()) ?: 'localhost'), 250, 'EHLO etter STARTTLS'));
}
if ((string) ($s['bruker'] ?? '') !== '') {
    $m = preg_split('/\s+/', (string) ($u['AUTH'] ?? ''), -1, PREG_SPLIT_NO_EMPTY);
    if (in_array('PLAIN', $m, true)) {
        $si('AUTH PLAIN ' . base64_encode("\0" . $s['bruker'] . "\0" . ($s['passord'] ?? '')), 235, 'innlogging');
    } elseif (in_array('LOGIN', $m, true)) {
        $si('AUTH LOGIN', 334, 'innlogging');
        $si(base64_encode((string) $s['bruker']), 334, 'innlogging');
        $si(base64_encode((string) ($s['passord'] ?? '')), 235, 'innlogging');
    } else {
        exit("tjeneren tilbyr ikke innlogging med PLAIN eller LOGIN\n");
    }
}
$si('MAIL FROM:<' . ($e['fra'] ?? '') . '>', 250, 'avsenderen (MAIL FROM)');
$si('RSET', 250, 'RSET');
fwrite($c, "QUIT\r\n");
echo "ok\n";
PHP
)
if [ -z "$SMTP_NA" ]; then
    sjekk 1 "SMTP er satt opp" "fyll inn epost.smtp i $ROLLER (sudoedit), eller kjør skriptet på nytt med --smtp-vert; uten SMTP kan ingen logge inn i Egne roller"
else
    smtp_svar=$(som "$WEBBRUKER" "$PHP" -d display_errors=stderr -r "$SMTP_SJEKK" "$ROLLER" 2>&1 | tail -n 1 || true)
    sjekk "$([ "$smtp_svar" = ok ] && echo 0 || echo 1)" "SMTP: innlogging og avsender godtas av $SMTP_NA:$SMTP_PORT_NA (ingen e-post sendt)" \
        "${smtp_svar:-ingen svar}. Rett epost.smtp i $ROLLER (sudoedit), eller kjør skriptet på nytt med --smtp-vert …; uten SMTP kan ingen logge inn i Egne roller"
fi
ip=$(getent ahosts "$DOMENE" | awk '{print $1; exit}' || true)
sjekk "$([ -n "$ip" ] && echo 0 || echo 1)" "DNS: $DOMENE → ${ip:-finnes ikke}" "lag A/AAAA-post for $DOMENE som peker på serveren"
if [ -n "$ip" ]; then
    CURL_DNS=(curl -sS --noproxy "$DOMENE" --max-time 20 -o /dev/null -w '%{http_code}')
    if [ -n "$T_CA" ]; then CURL_DNS+=(--cacert "$T_CA"); fi # BARE FOR TESTING
    kode=$("${CURL_DNS[@]}" "https://$DOMENE/" 2>/dev/null || true)
    sjekk "$([ "$kode" = 200 ] && echo 0 || echo 1)" "tilganger.no svarer via DNS og gyldig sertifikat (https://$DOMENE/: $kode)" "sjekk DNS, brannmuren (443 inn) og sertifikatet"
fi
case "$WEBHOOK_OK" in
    ja) sjekk 0 "Webhooken i GitHub leverer (pingen kom fram)" ;;
    *) sjekk 1 "Webhooken i GitHub er ikke bekreftet" "lag den med innstillingene i $SAMMENDRAG, og se «Recent Deliveries» (reserven tar ny kode innen 10 minutter uansett)" ;;
esac
cli_sp=$("$PHP" -r 'echo ini_get("serialize_precision");')
if [ "$cli_sp" != "-1" ]; then
    merk "serialize_precision er $cli_sp for PHP på kommandolinjen. Kjør bygg-data.php med «php -d serialize_precision=-1» (webserveren har -1 fra vhosten)."
fi
if [ "$BRUK_CERTBOT" = 1 ] && har_systemd; then
    sjekk "$(vilkar systemctl is-enabled certbot.timer)" "certbot fornyer sertifikatet (certbot.timer)" "systemctl enable --now certbot.timer"
fi
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q 'Status: active'; then
    ufw status | grep -qE '(^| )(80|443|Apache Full)' || merk "ufw er på, men ser ikke ut til å slippe inn 80 og 443 («ufw allow 'Apache Full'»)."
fi

# =====================================================================================================================
steg "11. Sammendrag med hemmelighetene"
# =====================================================================================================================
HEMMELIGHET=$(les_roller hemmelighet)
STATUSNOKKEL=$(les_utrulling statusNokkel)
SMTP_PASSORD_NA=$(les_roller epost.smtp.passord)
(
    umask 077
    cat >"$SAMMENDRAG.ny" <<EOF
tilganger.no på $DOMENE – oppsett $(date '+%F %T')
=====================================================================================================
LEGG INNHOLDET I PASSORDHVELVET, OG SLETT SÅ FILA:  sudo shred -u $SAMMENDRAG

Hemmeligheter
-------------
hemmelighet (roller.php; må aldri byttes – kontoene og delingslenkene bygger på den):
  $HEMMELIGHET
Oppdateringsnøkkel (oppdatering.nokkel i roller.php; den eksterne pingen og overvåkingen):
  $OPPD_NOKKEL
Webhook-hemmelighet (github.hemmelighet i utrulling.php; Secret i GitHub):
  $WEBHOOK_HEMMELIGHET
Statusnøkkel for røyktesten (statusNokkel i utrulling.php):
  $STATUSNOKKEL
SMTP-passord (epost.smtp.passord i roller.php):
  ${SMTP_PASSORD_NA:-(ikke satt)}

Filene
------
$ROLLER       root:www-data 0640
$UTRULLING    deploy:www-data 0640
Deploy key: $NOKKEL (privat, blir på serveren), offentlig del:
  $OFFENTLIG
  (fingeravtrykk $NOKKEL_FP; i GitHub: Settings → Deploy keys, uten «Allow write access»)

Webhook i GitHub (https://github.com/$REPO/settings/hooks)
------------------------------------------------------------------
Payload URL:   https://$DOMENE/api/github
Content type:  application/json
Secret:        $WEBHOOK_HEMMELIGHET
Events:        Just the push event

Den eksterne serveren (INSTALL.md, avsnitt 7)
---------------------------------------------
Nøkkelen limes inn når kommandoen spør (den vises ikke, og havner verken i prosesslista eller i historikken):
sudo adduser --disabled-password --gecos '' navigator-ping
sudo -u navigator-ping bash -c 'umask 077; read -rs -p "Oppdateringsnøkkel: " n; echo; printf "X-Oppdater-Nokkel: %s\\n" "\$n" > ~/.navigator-nokkel'
sudo crontab -u navigator-ping -e      # lim inn:
$EKSTERN_CRON

Sjekk fra en utviklermaskin (nøkkelen limes inn når read spør)
--------------------------------------------------------------
read -rs -p "Oppdateringsnøkkel: " OPPDATER_NOKKEL; echo; export OPPDATER_NOKKEL
node navigator/verktoy/test-drift.js https://$DOMENE

Kopier med hemmeligheter på serveren
------------------------------------
$SIKKERHETSKOPI/ (bare root, 0600): de tre siste utgavene av roller.php (lages når SMTP eller avsender
endres) og kopier av vhosten. Slett roller.php-kopiene når du ikke trenger dem: sudo shred -u $SIKKERHETSKOPI/roller.php.*
EOF
)
mv -f "$SAMMENDRAG.ny" "$SAMMENDRAG"
chmod 0600 "$SAMMENDRAG"
unset HEMMELIGHET STATUSNOKKEL SMTP_PASSORD_NA
ok "Hemmelighetene og innstillingene står i $SAMMENDRAG (0600, bare root)."
logg "    Vis med «sudo cat $SAMMENDRAG», legg innholdet i passordhvelvet, og slett fila: sudo shred -u $SAMMENDRAG"
if compgen -G "$SIKKERHETSKOPI/roller.php.*" >/dev/null; then
    logg "    Kopiene av roller.php i $SIKKERHETSKOPI (0600) har også hemmelighetene; slett dem når du ikke trenger dem."
fi

logg ""
if [ ${#RETT[@]} -eq 0 ]; then
    logg "━━━ Ferdig: $ANTALL_OK ✔, 0 ✘. tilganger.no kjører på https://$DOMENE/ ━━━"
    exit 0
fi
logg "━━━ Ferdig med $ANTALL_OK ✔ og ${#RETT[@]} ✘. Dette må rettes: ━━━"
for r in "${RETT[@]}"; do logg "  ✘ $r"; done
logg "Skriptet kan kjøres på nytt når det er rettet."
exit 1
