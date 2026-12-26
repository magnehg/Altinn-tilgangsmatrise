"""Testutgavens eksakte tekstbytter i index.html, assets/app.js, assets/roller.js og assets/rapport.js.

Hvert bytte er (gammel, ny) og må treffe nøyaktig én gang, ellers stopper bygg-testutgave.py. Slik merkes det med en
gang om repoets filer er endret på en måte testutgaven må følge opp. Repoets filer endres aldri; byttene gjøres i kopien.
"""

INDEX = [
    # Besøksdrevet oppdatering (POST /api/oppfrisk) finnes bare med PHP; testutgaven laster ikke skriptet.
    ('<script defer src="assets/oppfrisk.js"></script>\n', ''),
    # Testutgavens stil og oppstartsskript (fetch for api/ må kobles om før app.js starter).
    ('<script type="module" src="assets/app.js"></script>',
     '<link rel="stylesheet" href="assets/testutgave.css">\n'
     '<script src="assets/testutgave.js"></script>\n'
     '<script type="module" src="assets/app.js"></script>'),
    # Merket «Testutgave» ved navnet (navnet selv er uendret).
    # Det synlige slagordet står først i navnet, i samme rekkefølge som på skjermen (WCAG 2.5.3).
    ('<a class="merke" href="#/" aria-label="tilganger.no – Skaper oversikt over dine Altinn-tilganger. Til forsiden">',
     '<a class="merke" href="#/" aria-label="tilganger.no Testutgave – Skaper oversikt over dine Altinn-tilganger. Til forsiden">'),
    ('        <span class="merke-navn">tilganger.no</span>\n',
     '        <span class="tu-navnlinje"><span class="merke-navn">tilganger.no</span> <span class="tu-merke tu-ui" aria-hidden="true">Testutgave</span></span>\n'),
    # Banner øverst: dette er en testversjon, og alle data slettes ved flytting til produksjonsserveren.
    ('<header class="topp">\n',
     '<div class="tu-banner" role="region" aria-label="Varsel om testutgaven" id="tu-banner">'
     '<strong>Tjenesten er under utvikling.</strong> Funksjoner vil endres fortløpende. '
     'Alle brukerdata slettes når løsningen flyttes til produksjonsserveren.</div>\n'
     '<header class="topp">\n'),
    # «Rediger tekster» og «Endrede tekster» først i verktøyene i toppfeltet.
    ('    <div class="verktoy">\n',
     '    <div class="verktoy">\n'
     '      <button type="button" class="tu-bryter tu-ui" id="tu-rediger" aria-pressed="false" hidden>Rediger tekster</button>\n'
     '      <button type="button" class="tu-lenke tu-ui" id="tu-endrede" hidden>Endrede tekster (0)</button>\n'),
]

APP = [
    # Innleggene er brukertekst, ikke faste tekster: «Rediger tekster» lar dem stå.
    ('<article class="kort tips">', '<article class="kort tips" data-tu-ekstra>'),
    ("      tittel.textContent = x.tittel;\n", "      tittel.textContent = x.tittel;\n      del.dataset.tuEkstra = '';\n"),
    # Linjene i endringsloggen er data.
    ('return t && `<span class="endr-under">', 'return t && `<span class="endr-under" translate="no" data-tu-ekstra>'),
    # mailto virker ikke i claude.ai: adressen vises som tekst.
    ("    if (epost) linjer.push(['E-post', h('a', { href: 'mailto:' + epost }, epost)]);",
     "    if (epost) linjer.push(['E-post', h('span', { class: 'tu-epost' }, epost)]);"),
    # Ingen nedlasting i testutgaven: «Kopier som JSON» står rett før.
    ("        h('button', { type: 'button', class: 'knapp sekundar liten', onclick: lastNed }, "
     "h('span', { class: 'ikon-boks', html: ikon.last, 'aria-hidden': 'true' }), 'Last ned JSON'),\n",
     ''),
    # Testutgaven har ingen server, så dataene oppdateres ikke.
    (' Løsningen oppdateres med ferske data fra Altinn hver time.', ' Dataene er fra byggetidspunktet.'),
]

# Om-siden beskriver Ditt arbeidsområde med egen server (e-post, kontofil, delingslenke). I testutgaven gjelder noe annet;
# tekstene byttes, så Om-siden ikke sier det motsatte av «Om testutgaven».
APP += [
    ("    ['navigator-roller-nokkel', 'Ditt arbeidsområde: innloggingen i denne nettleseren (bare når du har logget inn)'],\n"
     "    ['navigator-roller-maskert', 'Ditt arbeidsområde: din e-postadresse, maskert'], ['navigator-roller-sist', 'Ditt arbeidsområde: sist åpnede arbeidsområde'],\n",
     "    ['navigator-tu-koder', 'Ditt arbeidsområde (testutgaven): delingskodene du har valgt å huske på denne enheten'],\n"
     "    ['navigator-roller-sist', 'Ditt arbeidsområde: sist åpnede arbeidsområde'],\n"),
    ("    ['/api/konto, /api/arbeidsomrade/…, /api/delt', 'Ditt arbeidsområde: innlogging med e-post, arbeidsområder, roller, skreddersydde pakker, samlet tilgang og eksport (også POST, PUT og DELETE; se api/roller.php)'],\n",
     "    ['/api/konto, /api/arbeidsomrade/…, /api/delt', 'Ditt arbeidsområde: arbeidsområder, roller, skreddersydde pakker, samlet tilgang og eksport. I testutgaven svarer siden selv på disse kallene og lagrer i claude.ai (ingen server, ingen e-post).'],\n"),
    ("kan eksporteres til PDF, Word, CSV, JSON (for integrasjonsoppsett) og ArchiMate (for arkitekturverktøy).</p>",
     "kan kopieres som tabell, CSV, JSON (for integrasjonsoppsett) og ArchiMate (for arkitekturverktøy).</p>"),
    ('<div><dt>Innlogging</dt><dd>Ingen passord. Du skriver e-postadressen din og får en engangslenke som virker i 30 minutter. Innloggingen lagres i nettleseren (nøkkelen <code class="mono kodeord">navigator-roller-nokkel</code>) til du logger ut.</dd></div>\n'
     '<div><dt>Deling</dt><dd>Et arbeidsområde har en delingslenke som bare gir lesetilgang. Endringer krever at du er redaktør og logger inn med din egen e-post. Eieren inviterer redaktører.</dd></div>\n'
     '<div><dt>Endringslogg</dt><dd>Hver endring føres med tidspunkt og maskert e-postadresse (for eksempel k***@kommune.no), og vises bare for redaktører. Loggen beholdes i 12 måneder.</dd></div>\n'
     '<div><dt>Lagringstid</dt><dd>Arbeidsområdet lagres som en fil på serveren så lenge det er i bruk. Er det ikke åpnet på 24 måneder, varsles redaktørene, og det slettes 30 dager etter. Innloggingslenker slettes etter 24 timer, invitasjoner virker i 7 dager.</dd></div>\n',
     '<div><dt>Innlogging</dt><dd>I testutgaven er det ingen e-post og ingen passord. Du bruker claude.ai-innloggingen din.</dd></div>\n'
     '<div><dt>Deling</dt><dd>Et arbeidsområde har en delingskode. Den som har koden, kan lese. Redaktørlisten avgjør hvem siden lar endre. Det er en regel i siden, ikke en tilgangskontroll på serveren.</dd></div>\n'
     '<div><dt>Endringslogg</dt><dd>Hver endring føres med tidspunkt og hvem som gjorde den (vist med navnet fra claude.ai), og vises bare for redaktører. Loggen beholdes i 12 måneder.</dd></div>\n'
     '<div><dt>Lagringstid</dt><dd>Arbeidsområdet lagres i lagringen til denne siden i claude.ai til en redaktør sletter det. Mister alle delingskoden, kan det ikke leses av noen.</dd></div>\n'),
    ('Unntaket er <a href="#/om/egne-roller">Ditt arbeidsområde</a>: der lagres e-postadressen til hver redaktør i en egen kontofil på serveren. Den brukes bare til innloggingslenker og invitasjoner, vises ikke for andre (redaktører ser den maskert), og slettes når du velger «Fjern min e-postadresse».',
     'Unntaket er <a href="#/om/egne-roller">Ditt arbeidsområde</a>: i testutgaven lagres ingen e-postadresser. Redaktørlisten inneholder claude.ai-bruker-id-er, lagret sammen med resten av arbeidsområdet, og navnene hentes fra claude.ai når de vises.'),
]

# Funksjonene som roller-tillegg.js erstatter, får nytt navn her (to funksjoner med samme navn er ikke lov i en modul).
_ERSTATTES = [
    'function settKonto(modus, ws = null) {',
    'async function loggUt() {',
    'function glemLokalt() {',
    'async function visInn(token) {',
    'async function apneDeltDialog() {',
    "function visLoggInn(melding = '') {",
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
    ("import { T } from './roller-tekster.js';",
     "import { T } from './roller-tekster.js';\n"
     "import * as TU from './roller-lokal.js';\n"
     "import { mittNavn as tuMittNavn, sokPersoner as tuSokPersoner, lastNedTekst as tuLastNedTekst } from './tilkobling.js';\n"
     "import { kopierTekst as tuKopier } from './tekster-lokal.js';"),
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
