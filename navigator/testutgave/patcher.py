"""Testutgavens eksakte tekstbytter i index.html, assets/app.js, assets/roller.js og assets/rapport.js.

Hvert bytte er (gammel, ny) og må treffe nøyaktig én gang, ellers stopper bygg-testutgave.py. Slik merkes det med en
gang om repoets filer er endret på en måte testutgaven må følge opp. Repoets filer endres aldri; byttene gjøres i kopien.
"""

INDEX = [
    # Min side krever kontoer på serveren. Favoritter og varsler ligger i Ditt arbeidsområde i testutgaven.
    ('id="konto-knapp"', 'id="konto-knapp" style="display:none"'),
    # Besøksdrevet oppdatering (POST /api/oppfrisk) finnes bare med PHP; testutgaven laster ikke skriptet.
    ('<script defer src="assets/oppfrisk.js"></script>\n', ''),
    # Testutgavens stil og oppstartsskript (fetch for api/ må kobles om før app.js starter).
    ('<script type="module" src="assets/app.js"></script>',
     '<link rel="stylesheet" href="assets/tekster.css">\n'
     '<link rel="stylesheet" href="assets/testutgave.css">\n'
     '<script src="assets/testutgave.js"></script>\n'
     '<script type="module" src="assets/app.js"></script>'),
    # Det synlige slagordet står først i navnet, i samme rekkefølge som på skjermen (WCAG 2.5.3).
    # Banner øverst: dette er en testversjon, og alle data slettes ved flytting til produksjonsserveren.
    ('<header class="topp">\n',
     '<div class="tu-banner" role="region" aria-label="Varsel om testutgaven" id="tu-banner">'
     '<strong>Tjenesten er under utvikling.</strong> Funksjoner endres fortløpende. '
     'Alle brukerdata slettes når løsningen flyttes til produksjonsserveren.</div>\n'
     '<header class="topp">\n'),
]

APP = [
    # «Rediger tekster» startes av testutgave.js, med lagring i claude.ai.
    ("visTekster();\nwindow.addEventListener('hashchange', visTekster);\n", ''),
    # mailto virker ikke i claude.ai: adressen vises som tekst.
    ("    if (epost) linjer.push(['E-post', h('a', { href: 'mailto:' + epost }, epost)]);",
     "    if (epost) linjer.push(['E-post', h('span', { class: 'tu-epost' }, epost)]);"),
    # Ingen nedlasting i testutgaven: «Kopier som JSON» står rett før.
    ("        h('button', { type: 'button', class: 'knapp sekundar liten', onclick: lastNed }, "
     "h('span', { class: 'ikon-boks', html: ikon.last, 'aria-hidden': 'true' }), 'Last ned JSON'),\n",
     ''),
]

# Om-siden beskriver Ditt arbeidsområde med egen server (e-post, kontofil, delingslenke). I testutgaven gjelder noe annet;
# tekstene byttes, så Om-siden ikke sier det motsatte av «Om testutgaven».
APP += [
    ("    ['navigator-roller-nokkel', 'Ditt arbeidsområde: innloggingen i denne nettleseren (bare når du har logget inn)'],\n"
     "    ['navigator-roller-maskert', 'Ditt arbeidsområde: kallenavnet eller e-postadressen din'], ['navigator-roller-sist', 'Ditt arbeidsområde: sist åpnede arbeidsområde'],\n"
     "    ['navigator-innlogging', 'Innlogging med Google, Microsoft eller Facebook: en tilfeldig verdi til innloggingen er fullført'],\n",
     "    ['navigator-tu-koder', 'Ditt arbeidsområde (testutgaven): delingskodene du har valgt å huske på denne enheten'],\n"
     "    ['navigator-roller-sist', 'Ditt arbeidsområde: sist åpnede arbeidsområde'],\n"),
    ('<h3>Innlogging</h3>\n<p>Du logger inn med e-postadressen og et passord du velger selv. Er du ny, eller har du glemt passordet, får du en lenke på e-post der du velger passord. Den virker i 30 minutter. Innloggingen lagres i nettleseren (nøkkelen <code class="mono kodeord">navigator-roller-nokkel</code>) til du logger ut.</p>\n<p>Logger du inn på Min side, kan du ha favoritter og varsler uten å lage et arbeidsområde.</p>\n'
     '<h3>Deling</h3>\n<p>Et arbeidsområde har en delingslenke som bare gir lesetilgang. Endringer krever at du er redaktør og logger inn med din egen e-post. Eieren inviterer redaktører.</p>\n'
     '<h3>Endringslogg</h3>\n<p>Hver endring føres med tidspunkt og e-postadresse, og vises bare for redaktører. Loggen beholdes i 12 måneder.</p>\n'
     '<h3>Lagringstid</h3>\n<p>Arbeidsområdet lagres som en fil på serveren så lenge det er i bruk. Er det ikke åpnet på 12 måneder, varsles redaktørene, og det slettes 30 dager etter. Innloggingslenker slettes etter 24 timer, invitasjoner virker i 7 dager.</p>',
     '<h3>Innlogging</h3>\n<p>I testutgaven er det ingen e-post og ingen passord. Du bruker claude.ai-innloggingen din.</p>\n'
     '<h3>Deling</h3>\n<p>Et arbeidsområde har en delingskode. Den som har koden, kan lese. Redaktørlisten avgjør hvem siden lar endre. Det er en regel i siden, ikke en tilgangskontroll på serveren.</p>\n'
     '<h3>Endringslogg</h3>\n<p>Hver endring føres med tidspunkt og hvem som gjorde den (vist med navnet fra claude.ai), og vises bare for redaktører. Loggen beholdes i 12 måneder.</p>\n'
     '<h3>Lagringstid</h3>\n<p>Arbeidsområdet lagres i lagringen til denne siden i claude.ai til en redaktør sletter det. Mister alle delingskoden, kan det ikke leses av noen.</p>'),
    ('<p>I <a href="#/om/egne-roller">Ditt arbeidsområde</a> lagres e-postadressen til hver redaktør i en egen kontofil på serveren. Logger du inn på Min side, lagres adressen, favorittene og varslene dine i en slik fil. Den slettes etter 12 måneder uten innlogging, hvis du ikke har varsler på eller er med i et arbeidsområde.</p>\n<p>Når innlogging med passord, Google, Microsoft eller Facebook er slått på, lagres passordet bare som en kode som ikke kan leses tilbake. Fra Google, Microsoft og Facebook får vi e-postadressen din og en id. Id-en lagres også bare som en kode, og slettes når du kobler fra.</p>\n<p>E-postadressen brukes bare til innloggingslenker, invitasjoner og varsler du selv slår på. Den vises bare for redaktørene i arbeidsområdene dine, og slettes når du velger «Slett konto». Du kan lese <a href="#/eposter">e-postene vi sender</a>.</p>\n<p>Skriv ikke personnavn eller andre personopplysninger i tilgangsprofiler og pakker.</p>\n<h3>Slik sletter du dataene dine</h3>\n<ol>\n<li>Logg inn på <a href="#/roller/min-side">Min side</a>.</li>\n<li>Er du eier av et arbeidsområde, må du først slette det eller overføre det til en annen redaktør. Det gjør du under «Innstillinger» i arbeidsområdet.</li>\n<li>Velg «Slett konto» under «Kontoen din», og bekreft.</li>\n</ol>\n<p>Da slettes e-postadressen, passordet, favorittene og varslene dine med en gang. Det kan ikke angres. Det du har endret i andres arbeidsområder, blir stående i loggen med skjult e-postadresse.</p>\n<p>Vil du beholde kontoen, kan du fjerne favoritter og varsler én og én under «Favoritter».</p>\n<h3>Tilbakemeldinger</h3>\n<p>Sender du en <a href="#/tilbakemelding">tilbakemelding</a>, får du først en e-post der du bekrefter tilbakemeldingen og e-postadressen din. Når du har bekreftet, sendes teksten og e-postadressen til driftsansvarlig på e-post. Bekrefter du ikke innen 24 timer, slettes tilbakemeldingen. Er du logget inn, er adressen alt bekreftet, og tilbakemeldingen sendes med en gang.</p>',
     '<p>I testutgaven av <a href="#/om/egne-roller">Ditt arbeidsområde</a> lagres ingen e-postadresser. Redaktørlisten inneholder claude.ai-bruker-id-er, lagret sammen med resten av arbeidsområdet, og navnene hentes fra claude.ai når de vises. Favoritter og varsler lagres bare i nettleseren.</p>\n<p>Skriv ikke personnavn eller andre personopplysninger i tilgangsprofiler og pakker.</p>'),
    # Favoritter og varsler ligger i nettleseren (roller-lokal.js), uten innlogging.
    ("const folgInnlogget = () => innloggingsnokkel() !== '';", 'const folgInnlogget = () => true;'),
]

# Funksjonene som roller-tillegg.js erstatter, får nytt navn her (to funksjoner med samme navn er ikke lov i en modul).
_ERSTATTES = [
    'function settKonto(modus, ws = null) {',
    'async function loggUt() {',
    'function glemLokalt() {',
    'async function visInn(token) {',
    'async function apneDeltDialog() {',
    "async function visLoggInn(melding = '', minSide = false) {",
    'function visMineInnhold(k) {',
    'function lastNedBlob(blob, navn) {',
    'async function eksporter(format, ws, rid, deling) {',
    'function eksportKnapper(ws, rid, deling) {',
    'function visInnst(ws) {',
    'function delDialog(ws) {',
    'function wsLinje(ws, aktiv, lesemodus = false) {',
]


def _omdop(linje: str) -> str:
    navn = linje.split('function ', 1)[1].split('(', 1)[0]
    return linje.replace(f'function {navn}(', f'function {navn}_original(', 1)


ROLLER = [
    ("    if (a === 'min-side') return b === 'varsler' ? await visVarsler() : b === 'varselvalg' ? await visVarselvalg() : await visMinSide();\n",
     "    if (a === 'min-side') return await visFavoritter();\n"),
    # Uten server er det ingen varsler å velge.
    ("...msTopp('favoritter', antallUleste(varsler)), h('h2', { class: 'skjult' }, T.folgTittel)", "h('h1', { class: 'h1', tabindex: '-1' }, T.folgTittel)"),
    ("h('p', {}, h('a', { href: rlenke('min-side', 'varselvalg') }, T.folgValg))", 'null'),
    ("import { T } from './roller-tekster.js';",
     "import { T } from './roller-tekster.js';\n"
     "import * as TU from './roller-lokal.js';\n"
     "import { mittNavn as tuMittNavn, sokPersoner as tuSokPersoner, lastNedTekst as tuLastNedTekst } from './tilkobling.js';\n"
     "import { kopierTekst as tuKopier } from './tekster.js';"),
    # «Innlogget» betyr i testutgaven at minst én delingskode er åpnet i nettleseren.
    ("const nokkel = () => les(LS.nokkel) || '';",
     "const nokkel = () => (TU.harNokler() ? 'testutgave' : '');"),
    ('export async function vis(deler, ctx) {', 'async function visOriginal(deler, ctx) {'),
    # Forsiden: «Prøv eksempelarbeidsområdet» ved siden av «Opprett eller åpne» (virker uten innlogging og lagring).
    # Kan besøkende ikke lagre (user.can('data.write') / isOwner()), er eksemplet hovedvalget og «Opprett» vises ikke.
    ("lenkeKnapp(T.loggInnMedEpost, rlenke('logg-inn'), { klasse: 'primar', ikon: 'epost', id: 'r-til-logg-inn' }),",
     "...tuForsideKnapper(),"),
    # Varsel med en gang for den som ikke kan lagre (ikke først når en lagring feiler).
    ("      avsnitt(T.forsideSkreddersydd, 'ingress r-ingress'),\n",
     "      avsnitt(T.forsideSkreddersydd, 'ingress r-ingress'),\n      leseVarsel(),\n"),
    # Avvises en lagring (can() svarte ikke), blir feltene skrivebeskyttet resten av besøket.
    ("    f.data = d;\n",
     "    f.data = d;\n    if (f.kode === 'avvist') tuSkrivingAvvist();\n"),
    # Eksempelarbeidsområdet (id «eksempel», bare i minnet) åpnes uten delingskode.
    ("    if (!/^[0-9a-f]{20}$/.test(a)) throw Object.assign(new Error('Fant ikke arbeidsområdet.'), { status: 404 });\n"
     "    if (!nokkel()) { settKonto('ute'); return visLoggInn(T.ikkeInnloggetFeil); }\n",
     "    if (!/^[0-9a-f]{20}$/.test(a) && a !== TU.EKSEMPEL_ID) throw Object.assign(new Error('Fant ikke arbeidsområdet.'), { status: 404 });\n"
     "    if (!nokkel() && a !== TU.EKSEMPEL_ID) { settKonto('ute'); return visLoggInn(T.ikkeInnloggetFeil); }\n"),
    # Det sist åpnede arbeidsområdet huskes ikke for eksemplet.
    ("  S.ws = ws;\n  skriv(LS.sist, aid);\n",
     "  S.ws = ws;\n  if (aid !== TU.EKSEMPEL_ID) skriv(LS.sist, aid);\n"),
    # Endringsloggen i eksemplet: egen innledning (ikke lagret), og «Du» i stedet for «deg» som redaktør.
    ("avsnitt(T.loggIngress, 'r-tekst')",
     "avsnitt(ws.eksempel ? TU_EKS_LOGG : T.loggIngress, 'r-tekst')"),
    ("h('td', {}, x.av)",
     "h('td', {}, ws.eksempel && x.av === 'deg' ? 'Du' : x.av)"),
    # Lesebanneret: den som står i redaktørlisten, men ikke kan lagre i claude.ai, får vite det (ikke «be eieren legge deg til»).
    ("    h('p', { class: 'r-banner', role: 'note' }, ik('laas'), h('span', {}, T.lesBanner(ws.arbeidsomrade.navn), h('a', { href: rlenke('logg-inn') }, T.lesBannerLenke), T.lesBannerSlutt)),\n",
     "    tuLesBanner(ws, token),\n"),
    # Forsiden for den som ikke kan lagre: hjelpeteksten og steg 1 viser ikke til «Opprett eller åpne», som ikke finnes der.
    ("      avsnitt(T.apneDeltHjelp, 'r-hjelp'),\n",
     "      avsnitt(kanLagre() === 'nei' ? TU_APNE_DELT_HJELP_LES : T.apneDeltHjelp, 'r-hjelp'),\n"),
    ("T.steg.map(([t, x], i) =>",
     "(kanLagre() === 'nei' ? [TU_STEG1_LES, ...T.steg.slice(1)] : T.steg).map(([t, x], i) =>"),
] + [(x, _omdop(x)) for x in _ERSTATTES]


# Rapportene (assets/rapport.js) laster ned via tilkobling.js (capability downloads, med Blob som reserve).
RAPPORT = [
    ("const TESTUTGAVE_NEDLASTER = null;",
     "import { lastNedFil as TESTUTGAVE_NEDLASTER } from './tilkobling.js';"),
    # ODT og ODS står ikke på listen over filendelser claude.ai tar imot; da brukes en nedlastingslenke som kan være blokkert.
    ("const NEDLASTING_MERKNAD = null;",
     "const NEDLASTING_MERKNAD = 'I testutgaven kan ODT og ODS ikke lastes ned gjennom claude.ai. tilganger.no prøver da en vanlig nedlastingslenke, som kan være blokkert her. Velg PDF, Word eller CSV hvis ingen fil kommer.';"),
    ("tittel: 'OpenDocument-tekst (.odt), for LibreOffice og andre' }",
     "tittel: 'OpenDocument-tekst (.odt), for LibreOffice og andre. I testutgaven kan nedlastingen være blokkert' }"),
    ("tittel: 'OpenDocument-regneark (.ods), ett ark per tabell' }",
     "tittel: 'OpenDocument-regneark (.ods), ett ark per tabell. I testutgaven kan nedlastingen være blokkert' }"),
]
