#!/usr/bin/env node
/* Test av testutgaven av tilganger.no (statisk side for claude.ai) i en ekte nettleser (Playwright + Chromium).
 *
 *   node navigator/verktoy/test-testutgave.js [port] [testutgave-mappe] [mappe-for-skjermbilder]
 *
 * Uten testutgave-mappe bygges testutgaven i en midlertidig mappe med verktoy/bygg-testutgave.py. Skriptet starter
 * en egen statisk server (python3 -m http.server på porten, standard 8798) og stopper den etterpå.
 *
 * claude.ai-kjøretiden finnes ikke her, så testen setter inn en falsk `claude.use` (bare i testen, via addInitScript;
 * den finnes ikke i testutgavens filer). Lagringen (db) ligger i Node og deles av alle nettleserkontekster, med de
 * samme reglene som deklareres for nettstedet: arbeidsomrader kan skrives av alle, tekster bare av eieren; dokumenter
 * over 256 KiB avvises. Hver kontekst har sin egen claude-bruker-id (user.id()) og eier-flagg (user.isOwner()).
 *
 * Dekker: hele tilganger.no (Utforsk via det lokale API-et, Datakart, Om-siden uten «Om testutgaven»), merket «Beta»,
 * Egne roller hele flyten (opprett med nøkkelskjermen, rolle med pakke og enkelttilgang via «Legg til»-menyen, én samlet liste
 * (offisielle pakker → skreddersydde → enkelttilganger), «Alle enkelttilganger rollen gir» tematisk, skreddersydd pakke for rollen og
 * uten rolle fra oversikten, søk i pakkene i oversikten og på tvers av roller i «Legg til» → «Skreddersydd», samlet
 * tilgang, kopier CSV/JSON/ArchiMate/tabell, deling med delingskode i en annen kontekst = lesetilgang, feil kode gir ryddig
 * feilmelding (feil kode ≠ fornyet kode), redaktør valgt med navnesøk (id-en vises aldri), endringslogg med navn, forny kode
 * (gammel kode stenges, og en samtidig lagring med gammel kode angrer ikke fornyelsen), nøkkelskjermen kan ikke forlates
 * før avkrysning, husk på enheten, sikkerhetskopi
 * og gjenoppretting, slett), eksempelarbeidsområdet (uten innlogging, som leser uten skrivetilgang og uten lagring; endre,
 * tilbakestill og omlasting; aldri i lagringen), ingenting lesbart i lagringen, Rediger tekster (eier lagrer, andre ser endringen, andre kan
 * ikke lagre, Endrede tekster, Tilbakestill), at utfasede roller og tjenester er fjernet (ingen valg i Innstillinger; hovedsøket, søk i rolleoversikten, Altinn-roller,
 * enkelttilganger og pakkens tjenester treffer ikke utfasede roller og tjenester; utfasede valg sendt til API-et eller lagret i en eldre
 * rolle eller pakke fjernes stille, som i roller.php), fargetema, mobilbredde 390 px,
 * mobil og nettbrett med berøring (iPhone 13, iPad Mini og 360 px i lyst og mørkt tema, se mobil.js), uten lagring, ingen
 * alert/confirm/prompt, rapporter (utskriftsvisning; nedlasting via downloads-stubben, .odt/.ods via reserven; Datakart PNG/SVG,
 * også fra klyngeoversikten og «Hvem eier hva», med redigerbare tekster;
 * eksempelarbeidsområdet), ingen andre nedlastinger, ingen hemmeligheter i adressen, tilgjengelighet (axe-core når AXE_CORE er satt,
 * og egne sjekker) på hvert skjermbildepunkt, ingen konsollfeil. */
'use strict';
const { chromium } = require('playwright');
const { tilgjengelighet, axeKilde, beskrivBrudd } = require('./tilgjengelighet');
const { mobilsjekk, beskrivMobil, ENHETER } = require('./mobil');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const net = require('net');

const PORT = Number(process.argv[2] || 8798);
const NAV = path.dirname(__dirname);
let UT = process.argv[3] || '';
const BILDER = process.argv[4] || '';
if (BILDER) fs.mkdirSync(BILDER, { recursive: true });
let TMP = null;
if (!UT) {
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'navigator-testutgave-'));
  UT = path.join(TMP, 'ut');
  execFileSync('python3', [path.join(__dirname, 'bygg-testutgave.py'), UT], { stdio: 'inherit' });
}
const BASIS = `http://127.0.0.1:${PORT}`;

let ok = 0;
const feil = [];
const sjekk = (navn, betingelse, detalj = '') => {
  if (betingelse) { ok++; console.log('  ok   ' + navn); } else { feil.push(navn + (detalj ? ' – ' + detalj : '')); console.log('  FEIL ' + navn + (detalj ? ' – ' + String(detalj).slice(0, 400) : '')); }
};
/* Tilgjengelighet (WCAG 2.1 AA): på hvert skjermbildepunkt kjøres axe-core (når AXE_CORE peker på axe.min.js, se
   tilgjengelighet.js) og de egne sjekkene (kontrast for all tekst, navn og etiketter, overskrifter, alternativtekst). */
const tilgjSjekket = [];
const tilgj = async (side, navn) => {
  const brudd = await tilgjengelighet(side);
  tilgjSjekket.push(navn);
  sjekk(`tilgjengelighet: ${navn}`, brudd.length === 0, beskrivBrudd(brudd));
};
const bilde = async (side, navn, helside = true) => {
  await tilgj(side, navn);
  if (!BILDER) return;
  await side.waitForTimeout(400);
  await side.screenshot({ path: path.join(BILDER, navn + '.png'), fullPage: helside });
};
const vent = (ms) => new Promise((r) => setTimeout(r, ms));
async function ventPaaPort() {
  for (let i = 0; i < 80; i++) {
    const oppe = await new Promise((r) => { const s = net.connect(PORT, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); });
    if (oppe) return;
    await vent(100);
  }
  throw new Error('Serveren startet ikke');
}
async function klar(side) {
  await side.waitForTimeout(60);
  await side.waitForFunction(() => !document.querySelector('#innhold[aria-busy]') && !document.querySelector('#r-kobler')
    && document.querySelector('#innhold .h1, #innhold .feil-tittel, #innhold h1'), null, { timeout: 20000 });
  await side.waitForTimeout(120);
}
async function gaa(side, hash) {
  await side.evaluate((h) => { location.hash = h; }, hash);
  await side.waitForFunction((h) => location.hash === h || location.hash.startsWith(h), hash);
  await klar(side);
}
const tekst = (side, sel) => side.evaluate((s) => (document.querySelector(s) || {}).textContent || '', sel);
const finnes = (side, sel) => side.evaluate((s) => !!document.querySelector(s), sel);
const feltTekst = (side) => side.evaluate(() => { const f = document.querySelector('#tu-tekstfelt'); return f ? (f.value !== undefined ? f.value : f.innerText.replace(/\n{3,}/g, '\n\n').trim()) : ''; });
/** Åpner «Legg til»-menyen i rolleredigeringen og velger en type (pakke, skr, enkelt). */
async function leggTil(side, type) {
  await side.click('#r-legg-til');
  await side.click('#r-lt-' + type);
  await side.waitForSelector('#r-velger.r-velger-' + type);
}
const BUNNTEKST = 'tilganger.no er et privat initiativ fra Magne Haagen Grøtting. Tjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.';
const merkevare = (side) => side.evaluate((bunn) => {
  const avvik = [];
  if ((document.querySelector('.topp .merke-navn') || {}).textContent !== 'tilganger.no') avvik.push('navn');
  if (['vei', 'oransje', 'hvit', 'gronn'].some((d) => !document.querySelector('.topp .merke svg .merke-' + d)) || document.querySelector('.merke-rute, .merke-fjell, .merke-sjo, .merke-skive, .merke-nord, .merke-sor, .merke-strek, .merke-ramme, .merke-nav, .merke-ring, .merke-nal, .merke-blad, .merke-hale')) avvik.push('logo');
  const b = document.querySelector('#bunn-privat');
  // bunnteksten: to avsnitt, der navnet er en lenke som åpnes i nytt vindu (det sies i skjult tekst)
  const bLenke = b && b.querySelector('a');
  const bTekst = b ? [...b.querySelectorAll('p')].map((p) => { const k = p.cloneNode(true); k.querySelectorAll('.skjult').forEach((x) => x.remove()); return k.textContent.trim(); }).join(' ') : '';
  if (!bLenke || bLenke.href !== 'https://magnehg.no/' || bLenke.target !== '_blank' || bLenke.rel !== 'noopener' || bLenke.textContent !== 'Magne Haagen Grøtting (åpnes i nytt vindu)') avvik.push('lenken i bunnteksten');
  if (!b || bTekst !== bunn) avvik.push('bunntekst');
  if (!/tilganger.no$/.test(document.title)) avvik.push('tittel: ' + document.title);
  if (/navigatoren|Datanavigator/i.test(document.body.innerText.replace(/tilganger.no/g, ''))) avvik.push('feil navn i teksten');
  if (!document.querySelector('.merke-beta') || document.querySelector('.merke-beta').textContent !== 'Beta') avvik.push('merket «Beta»');
  return avvik;
}, BUNNTEKST);

/* ---------- falsk lagring i Node (deles av alle kontekster) og falsk claude-kjøretid: se falsk-claude.js ---------- */
const { lagDb, falskClaude } = require('./falsk-claude');
const { kartlegg } = require('./kartlegg-tekster');
const { lager, dbLogg, dbKall } = lagDb();

let server;
let nettleser;
(async () => {
  server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', UT], { stdio: ['ignore', 'ignore', 'ignore'] });
  await ventPaaPort();
  nettleser = await chromium.launch();
  const konsoll = [];
  const dialoger = [];
  const nedlastinger = [];
  const adresser = [];
  const nyKontekst = async (cfg, viewport = { width: 1440, height: 1000 }, enhet = null) => {
    const k = await nettleser.newContext(enhet ? { ...enhet, acceptDownloads: true } : { viewport, acceptDownloads: true });
    await k.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASIS });
    await k.exposeFunction('tuTestDb', dbKall);
    await k.addInitScript(falskClaude, cfg);
    await k.addInitScript(() => {
      try { // (ikke i den sandkassede forhåndsvisningsrammen, som ikke har lagring)
        if (!sessionStorage.getItem('test-init')) { localStorage.clear(); localStorage.setItem('navigator-tema', 'petrol'); sessionStorage.setItem('test-init', '1'); }
      } catch { /* */ }
    });
    return k;
  };
  const lytt = (side, navn) => {
    side.on('console', (m) => { if (m.type() === 'error') konsoll.push(`${navn}: ${m.text()}`); });
    side.on('pageerror', (e) => konsoll.push(`${navn}: ${e.message}`));
    side.on('dialog', (d) => { dialoger.push(`${navn}: ${d.type()} ${d.message()}`); d.dismiss().catch(() => {}); });
    side.on('download', (d) => nedlastinger.push(`${navn}: ${d.suggestedFilename()}`));
    side.on('popup', (p) => dialoger.push(`${navn}: popup ${p.url()}`));
    side.on('framenavigated', (f) => { if (f === side.mainFrame()) adresser.push(f.url()); });
    return side;
  };
  const hashLogg = async (side) => { adresser.push(await side.evaluate(() => location.href)); };

  const EIER = 'user_eier_7f3a9c01';
  const LESER = 'user_les_2b8d4e02';
  const kA = await nyKontekst({ id: EIER, eier: true });
  const side = lytt(await kA.newPage(), 'eier');

  // ---------- Utforsk, API uten PHP ----------
  console.log('tilganger.no: Utforsk, Datakart og Om');
  await side.goto(BASIS + '/');
  await side.waitForSelector('#mm-antall:not([hidden])', { timeout: 20000 });
  await klar(side);
  // Fullmaktsområdene ligger i menyen i filterraden (megamenyen); det er ingen venstrekolonne.
  sjekk('Utforsk: ingen venstrekolonne, knappen «Fullmaktsområder» viser antallet (lokalt API)', !(await finnes(side, '#omrader, .omrader')) && /^Fullmaktsområder\s*46/.test((await tekst(side, '#mm-knapp')).trim()), await tekst(side, '#mm-knapp'));
  await side.click('#mm-knapp');
  await side.waitForSelector('#mm-panel:not([hidden]) .mm-omr');
  // På forsiden er ingen område valgt: forhåndsvisningen viser pakkene når pekeren står over et område.
  await side.hover('#mm-panel .mm-omr[data-omrade="personale"]');
  await side.waitForSelector('#mm-forh .mm-pakke', { timeout: 3000 }).catch(() => {});
  sjekk('Utforsk: megamenyen viser områdene og forhåndsvisningen (lokalt API)', (await side.$$eval('#mm-panel .mm-omr', (l) => l.length)) > 10 && (await side.$$eval('#mm-forh .mm-pakke', (l) => l.length)) > 0
    && await side.getAttribute('#mm-knapp', 'aria-expanded') === 'true');
  await side.click('#mm-panel .mm-omr[data-omrade="personale"]');
  await side.waitForFunction(() => location.hash === '#/omrade/personale' && document.querySelector('#innhold .h1') && /Personale/.test(document.querySelector('#innhold .h1').textContent));
  sjekk('Utforsk: et område i megamenyen åpner områdesiden, og menyen lukkes', await side.evaluate(() => document.querySelector('#mm-panel').hidden && document.querySelector('#mm-knapp').getAttribute('aria-expanded') === 'false'));
  await side.click('#mm-knapp');
  await side.waitForSelector('#mm-panel:not([hidden]) .mm-omr');
  await side.keyboard.press('Escape');
  sjekk('Utforsk: Esc lukker megamenyen og gir fokus til knappen', await side.evaluate(() => document.querySelector('#mm-panel').hidden && document.activeElement === document.querySelector('#mm-knapp')));
  await gaa(side, '#/');
  sjekk('Utforsk: velgeren og tallene i boksene vises', /\d/.test(await tekst(side, '#hoyre .velg .smaa-tall')) && await side.evaluate(() => document.querySelectorAll('[data-velg-for]').length === 3));
  sjekk('navn, logo, tittel, bunntekst og merket «Beta»', (await merkevare(side)).length === 0, (await merkevare(side)).join(', '));
  const maler = await side.evaluate(async () => (await import('./assets/navigator-tekster.js')).MALER.map((m) => m.k));
  sjekk('Rediger tekster: datoer kan ikke redigeres (én endring ville truffet hele måneden)', maler.length > 100 && !maler.includes('app.mal.553229237c'));
  sjekk('«Rediger tekster» vises for eieren', await side.isVisible('#tu-rediger'));
  sjekk('banneret: under utvikling, data slettes ved flytting til produksjon (uten setningen om claude-bruker)', /^Tjenesten er under utvikling\. Funksjoner endres fortløpende\. Alle brukerdata slettes når løsningen flyttes til produksjonsserveren\.$/.test(await tekst(side, '#tu-banner')));
  await bilde(side, 'T01-utforsk');
  await side.fill('#sok-felt', 'sykefravær');
  await side.waitForSelector('#sok-liste [role=option]', { timeout: 10000 });
  sjekk('søk gir treff', (await side.$$eval('#sok-liste [role=option]', (l) => l.length)) > 0);
  await side.keyboard.press('Escape');
  await gaa(side, '#/tjeneste/nav_syfo_dialog');
  sjekk('tjenestesiden vises med detaljer fra delfilene', /sykefravær/i.test(await tekst(side, '#innhold h1')), await tekst(side, '#innhold h1'));
  // detaljkortet: «Sentrale» som standard, «Alle» viser «Alle data» (hele posten fra delfilene)
  sjekk('detaljkortet: bryteren «Sentrale | Alle» med «Sentrale» valgt, og ikonene for hvordan tilgangen gis', await finnes(side, '#hoyre .k-bryter button[data-kort="sentrale"][aria-pressed="true"]') && await finnes(side, '#hoyre .k-gis .k-merke'));
  await side.click('#hoyre .k-bryter button[data-kort="alle"]');
  await side.waitForSelector('#hoyre .alle-data .tre', { timeout: 10000 });
  const alleData = await finnes(side, '.alle-data');
  sjekk('detaljkortet: «Alle» viser alle felt og «Alle data»', alleData && await finnes(side, '#hoyre dl.egenskaper'));
  if (alleData) sjekk('«Alle data»: ingen «Last ned JSON»-knapp, men «Kopier som JSON»', !/Last ned JSON/.test(await tekst(side, '.alle-data')) && /Kopier som JSON/.test(await tekst(side, '.alle-data')));
  sjekk('ingen mailto-lenker', !(await finnes(side, 'a[href^="mailto:"]')));
  for (const h of ['#/finnesikke-xyz', '#/innstillinger', '#/pakke']) {
    await gaa(side, h);
    sjekk(`ukjent rute ${h} gir «Fant ikke» (ikke oversikten), med bunntekst`, /Fant ikke det du lette etter/.test(await tekst(side, '#innhold h1')) && (await merkevare(side)).length === 0, await tekst(side, '#innhold h1'));
  }
  await gaa(side, '#/om');
  await side.waitForSelector('#innhold h1', { timeout: 5000 });
  await side.waitForTimeout(500);
  sjekk('Om: boksen «Om testutgaven» er fjernet', !(await finnes(side, '#tu-om')) && !/Om testutgaven/.test(await tekst(side, '#innhold')));
  const omSide = await side.evaluate(() => { const k = document.querySelector('#innhold').cloneNode(true); k.querySelector('#tu-om')?.remove(); return k.textContent; });
  sjekk('Om: ingen påstander om e-post og kontofil i testutgaven', !/kontofil|innlogging med e-post|engangslenke|PDF, Word/i.test(omSide), (omSide.match(/.{60}(kontofil|innlogging med e-post|engangslenke|PDF, Word).{60}/i) || [''])[0]);
  await bilde(side, 'T02-om-testutgaven', false);
  await side.click('#vb-kart');
  await side.waitForSelector('#ov-rot .ov-graf .kart-g-boks', { timeout: 20000 });
  await side.waitForTimeout(500);
  sjekk('Datakart vises (klyngeoversikten)', await side.isVisible('#ov-rot .ov-graf') && !(await side.isVisible('.kart-flate')));
  await bilde(side, 'T03-datakart', false);

  // ---------- Egne roller: forside og opprett ----------
  console.log('Egne roller: opprett med nøkkelskjermen');
  await gaa(side, '#/roller');
  sjekk('forsiden: «Opprett eller åpne arbeidsområde» og «Åpne med delingskode»', /Opprett eller åpne/.test(await tekst(side, '#r-til-logg-inn')) && /Åpne med delingskode/.test(await tekst(side, '#r-apne-delt')));
  sjekk('forsiden: ingen e-post i teksten', !/e-post/i.test(await side.evaluate(() => document.querySelector('#innhold').innerText)), '');
  await bilde(side, 'T10-roller-forside');
  await side.click('#r-til-logg-inn');
  await klar(side);
  await side.fill('#r-kode', 'NAV1-123');
  await side.click('#r-apne-kode');
  await side.waitForSelector('#r-kode-feil:not([hidden])');
  sjekk('ufullstendig kode gir ryddig feilmelding', /ufullstendig/.test(await tekst(side, '#r-kode-feil')), await tekst(side, '#r-kode-feil'));
  await side.fill('#r-kode', 'NAV1-0123456789abcdef0123.' + 'A'.repeat(43));
  await side.click('#r-apne-kode');
  await side.waitForFunction(() => /Fant ikke/.test(document.querySelector('#r-kode-feil').textContent));
  sjekk('ukjent kode gir «Fant ikke …»', true);
  await bilde(side, 'T11-opprett-eller-apne', false);
  await side.fill('#r-nytt-navn', 'Eksempel kommune – oppvekst');
  await side.click('#r-opprett');
  await side.waitForSelector('#r-nokkelside', { timeout: 15000 });
  const kode = await tekst(side, '#r-nokkel');
  sjekk('kodeskjermen: «Delingskoden er <delingskode>.»', /^NAV1-[0-9a-f]{20}\.[A-Za-z0-9_-]{43}$/.test(kode) && (await tekst(side, '#r-nokkeltekst')) === `Delingskoden er ${kode}.`, await tekst(side, '#r-nokkeltekst'));
  sjekk('kodeskjermen: overskriften er «Ta vare på delingskoden», og kryptering nevnes ikke', (await tekst(side, '#r-nokkelside h1')) === 'Ta vare på delingskoden' && !/krypt/i.test(await tekst(side, '#r-nokkelside')), await tekst(side, '#r-nokkelside h1'));
  sjekk('kodeskjermen: varselteksten', (await tekst(side, '#r-nokkelvarsel')) === 'Ta godt vare på denne. Uten koden kan dataene ikke hentes fram igjen – heller ikke av oss.');
  {
    const [dl] = await Promise.all([side.waitForEvent('download', { timeout: 10000 }).catch(() => null), side.click('#r-last-ned-nokkel')]);
    let inn = '';
    if (dl) { const fs = require('fs'); const f = await dl.path(); inn = f ? fs.readFileSync(f, 'utf8') : ''; }
    sjekk('kodeskjermen: «Last ned koden som tekstfil» gir en .txt med koden', !!dl && /^delingskode-[a-z0-9-]+\.txt$/.test(dl.suggestedFilename()) && inn.includes(kode) && !/krypt/i.test(inn), dl ? dl.suggestedFilename() : 'ingen nedlasting');
  }
  sjekk('kodeskjermen: kan ikke gå videre før avkrysning', await side.isDisabled('#r-fortsett'));
  await side.click('#r-kopier-nokkel');
  const utklipp = await side.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  sjekk('«Kopier koden» kopierer setningen med koden', utklipp === `Delingskoden er ${kode}.`, utklipp);
  await bilde(side, 'T12-nokkel', false);
  await side.evaluate(() => { location.hash = '#/'; });
  await side.waitForSelector('#r-nokkelside', { timeout: 10000 });
  sjekk('kodeskjermen: navigasjon bort før avkrysning sender tilbake til nøkkelen', (await tekst(side, '#r-nokkel')) === kode && /^#\/roller/.test(await side.evaluate(() => location.hash)));
  await side.evaluate(() => { location.hash = '#/roller/eksempel'; });
  await side.waitForSelector('#r-nokkelside', { timeout: 10000 });
  await side.waitForTimeout(300);
  sjekk('kodeskjermen: eksemplet kan ikke åpnes før avkrysning (nøkkelen vises fortsatt)', (await tekst(side, '#r-nokkel')) === kode
    && await finnes(side, '#r-nokkelside') && !(await finnes(side, '#tu-eksempel-varsel')));
  await side.reload();
  await side.waitForSelector('#r-nokkelside', { timeout: 20000 });
  sjekk('kodeskjermen: vises igjen etter omlasting før avkrysning (nøkkelen er ikke tapt)', (await tekst(side, '#r-nokkel')) === kode);
  await side.check('#r-tatt-vare');
  await side.click('#r-fortsett');
  await side.waitForFunction(() => /^#\/roller\/[0-9a-f]{20}$/.test(location.hash));
  await klar(side);
  const aid = (await side.evaluate(() => location.hash)).split('/')[2];
  sjekk('koden står ikke i adressen', !(await side.evaluate(() => location.href)).includes('NAV1-') && kode.includes(aid));
  sjekk('tomt arbeidsområde', /Ingen tilgangsprofiler ennå/.test(await tekst(side, '#innhold .h1')), await tekst(side, '#innhold .h1'));
  sjekk('koden huskes ikke uten avkrysning', await side.evaluate(() => !localStorage.getItem('navigator-tu-koder')));
  sjekk('nøkkelen er fjernet fra fanens midlertidige lager etter avkrysning', await side.evaluate(() => !sessionStorage.getItem('navigator-tu-ventende-nokkel')));

  // ---------- rolle ----------
  console.log('Rolle, skreddersydd pakke og samlet tilgang');
  await side.click('#r-ny-rolle');
  await klar(side);
  await side.fill('#r-rolle-navn', 'Skoleleder');
  await side.fill('#r-rolle-ansvarlig', 'Kommunalsjef oppvekst');
  await side.fill('#r-rolle-behov', 'Rektor i grunnskolen med personalansvar og ansvar for SFO.');
  sjekk('«Legg til» er en menyknapp med tre valg: tilgangspakke, skreddersydd, enkelttilgang', await side.getAttribute('#r-legg-til', 'aria-haspopup') === 'menu'
    && (await side.$$eval('#r-legg-til-meny [role=menuitem]', (l) => l.map((x) => x.id).join())) === 'r-lt-pakke,r-lt-skr,r-lt-enkelt');
  await leggTil(side, 'pakke');
  await side.fill('#r-pakkesok', 'sfo');
  await side.waitForSelector('#r-pakketreff .r-treff');
  await side.click('#r-pakketreff button[aria-label="Legg til SFO-leder"]');
  await side.waitForSelector('#r-gr-pakker [data-pakke="sfo-leder"]');
  await leggTil(side, 'enkelt');
  await side.fill('#r-enkeltsok', 'bestill_tilsyn');
  await side.waitForTimeout(400);
  sjekk('enkelttilganger: tjeneste som ikke kan delegeres enkeltvis kan ikke velges', !(await tekst(side, '#r-enkelttreff')).includes('bestill_tilsyn'));
  await side.fill('#r-enkeltsok', 'sykefraværsoppfølging til arbeidsgiver');
  await side.waitForSelector('#r-enkelttreff button');
  await side.click('#r-enkelttreff button[aria-label^="Legg til Meldinger om sykefraværsoppfølging"]');
  await side.waitForSelector('#r-enkeltliste [data-tjeneste="nav_syfo_dialog"]');
  await side.click('#r-e-nav_syfo_dialog-write');
  await side.click('#r-lagre-rolle');
  await side.waitForFunction(() => /^#\/roller\/[0-9a-f]{20}\/rolle\/r[0-9a-f]+$/.test(location.hash), null, { timeout: 15000 });
  await klar(side);
  const rid = (await side.evaluate(() => location.hash)).split('/').pop();
  sjekk('rollen er lagret', /Sist lagret/.test(await tekst(side, '#r-rolle-status')), await tekst(side, '#r-rolle-status'));
  const lagret = await side.evaluate(async ([a, r]) => (await (await fetch(`api/arbeidsomrade/${a}`, { headers: { 'X-Nokkel': 'x' } })).json()).roller.find((x) => x.id === r), [aid, rid]);
  sjekk('enkelttilgangen er lagret uten Skriv (samme regler som roller.php)', JSON.stringify(lagret.enkelttilganger) === JSON.stringify([{ tjeneste: 'nav_syfo_dialog', handlinger: ['read', 'subscribe', 'access'] }]), JSON.stringify(lagret.enkelttilganger));
  const forMye = await side.evaluate(async ([a, r]) => { const s = await fetch(`api/arbeidsomrade/${a}/roller/${r}`, { method: 'PUT', headers: { 'X-Nokkel': 'x', 'Content-Type': 'application/json' }, body: JSON.stringify({ navn: 'x'.repeat(81) }) }); return [s.status, (await s.json()).feil]; }, [aid, rid]);
  sjekk('servergrense portert: navn over 80 tegn avvises', forMye[0] === 400 && /80 tegn/.test(forMye[1]), JSON.stringify(forMye));
  const ikkeDelegerbar = await side.evaluate(async ([a, r]) => { const s = await fetch(`api/arbeidsomrade/${a}/roller/${r}`, { method: 'PUT', headers: { 'X-Nokkel': 'x', 'Content-Type': 'application/json' }, body: JSON.stringify({ enkelttilganger: [{ tjeneste: 'udir-minid-i-skolen', handlinger: ['read'] }] }) }); return s.status; }, [aid, rid]);
  sjekk('servergrense portert: ukjent / ikke-delegerbar enkelttilgang avvises', ikkeDelegerbar === 400, String(ikkeDelegerbar));

  await leggTil(side, 'skr');
  await side.click('#r-ny-skr');
  await side.waitForFunction(() => location.hash.endsWith('/ny-pakke'));
  await klar(side);
  await side.fill('#r-pakke-navn', 'Skoleleder standard');
  await side.fill('#r-pakke-beskrivelse', 'Daglig drift av grunnskole.');
  await side.selectOption('#r-velg-omrade', 'oppvekst-og-utdanning');
  await side.waitForSelector('#r-apne-skoleleder');
  await side.click('#r-apne-skoleleder');
  await side.waitForSelector('.r-gruppe [data-kilde="pakke:skoleleder"]');
  for (const id of await side.$$eval('.r-gruppe [data-kilde="pakke:skoleleder"] .r-avkryss:not([disabled])', (x) => x.slice(0, 3).map((b) => b.id))) await side.check('#' + id);
  await side.click('#r-apne-sfo-leder');
  await side.waitForSelector('.r-gruppe [data-kilde="pakke:sfo-leder"]');
  await side.check(await side.$$eval('.r-gruppe [data-kilde="pakke:sfo-leder"] .r-avkryss:not([disabled])', (x) => '#' + x[0].id));
  await side.waitForTimeout(150);
  await side.click('#r-lagre-pakke');
  await side.waitForFunction((r) => location.hash.endsWith('/rolle/' + r), rid, { timeout: 15000 });
  await klar(side);
  sjekk('skreddersydd pakke lagt til rollen', /Skoleleder standard/.test(await tekst(side, '#r-gr-skr')));
  sjekk('én samlet liste: offisielle pakker → skreddersydde → enkelttilganger, typeetikett på hver rad',
    (await side.$$eval('#r-tilgliste .r-tgruppe', (l) => l.map((g) => g.dataset.gruppe).join())) === 'pakke,skr,enkelt'
    && (await side.$$eval('#r-tilgliste .r-trad', (l) => l.every((r) => /\S/.test((r.querySelector('.r-typeetikett') || {}).textContent || '')))));
  await side.click('#r-vis-alle');
  await side.waitForSelector('#r-alle-liste .r-alle-rad');
  await side.click('#r-alle-tema');
  await side.waitForSelector('#r-alle-liste .r-tema');
  const alleIder = await side.$$eval('#r-alle-liste .r-alle-rad', (l) => l.map((x) => x.dataset.tjeneste));
  sjekk('«Alle enkelttilganger rollen gir»: tematisk, hver tjeneste én gang, valget huskes', alleIder.length >= 3 && new Set(alleIder).size === alleIder.length
    && await side.evaluate(() => localStorage.getItem('navigator-roller-visning')) === 'tematisk', alleIder.join());
  await side.click('#r-alle-alfa');
  await bilde(side, 'T13-rolle');
  await gaa(side, `#/roller/${aid}`);
  sjekk('rolleoversikten viser rollen', /Skoleleder/.test(await tekst(side, '[data-rolle]')));
  await bilde(side, 'T14-rolleoversikt');

  await gaa(side, `#/roller/${aid}/rolle/${rid}/samlet`);
  const rad = await tekst(side, '#r-samlet-tabell tr[data-tjeneste="nav_syfo_dialog"]');
  sjekk('samlet tilgang: enkelttilgangen uten Skriv', /Enkelttilgang/.test(rad) && !/Skriv/.test(rad), rad);
  sjekk('samlet tilgang: tre kilder og overlapp', (await tekst(side, '[data-tall="kilder"] dd')).trim() === '3' && (await side.$$eval('tr.r-overlapp', (l) => l.length)) >= 1);
  await bilde(side, 'T15-samlet');
  await side.click('#r-eksport-csv');
  await side.waitForSelector('#r-eksport-tekst');
  const csv = await side.inputValue('#r-eksport-tekst');
  sjekk('Kopier CSV: semikolon, kolonner og enkelttilgang', /"tjeneste_id";"tjeneste"/.test(csv.split('\n')[0]) && csv.split('\n').some((l) => l.includes('nav_syfo_dialog') && l.includes('Enkelttilgang')), csv.split('\n')[0]);
  await side.click('#r-eksport-kopier');
  sjekk('Kopier CSV: på utklippstavlen', (await side.evaluate(() => navigator.clipboard.readText())).includes('nav_syfo_dialog'));
  await bilde(side, 'T16-kopier-csv', false);
  await side.keyboard.press('Escape');
  await side.click('#r-eksport-json');
  await side.waitForSelector('#r-eksport-tekst');
  const j = JSON.parse(await side.inputValue('#r-eksport-tekst'));
  sjekk('Kopier JSON: integrasjonsformatet datanavigator.egen-rolle.v1', j.format === 'datanavigator.egen-rolle.v1' && j.rolle.enkelttilganger.some((e) => e.urn === 'urn:altinn:resource:nav_syfo_dialog'));
  await side.keyboard.press('Escape');
  await side.click('#r-eksport-archimate');
  await side.waitForSelector('#r-eksport-tekst');
  const amTekst = await side.inputValue('#r-eksport-tekst');
  const am = await side.evaluate((xml) => {
    const d = new DOMParser().parseFromString(xml, 'application/xml');
    if (d.querySelector('parsererror')) return { feil: 'ikke velformet' };
    const NS = 'http://www.opengroup.org/xsd/archimate/3.0/';
    const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
    const m = d.documentElement;
    const barn = (navn) => [...m.getElementsByTagNameNS(NS, navn)];
    const el = Object.fromEntries(barn('element').map((e) => [e.getAttribute('identifier'), { type: e.getAttributeNS(XSI, 'type'), tekst: e.textContent }]));
    const rel = barn('relationship').map((e) => ({ type: e.getAttributeNS(XSI, 'type'), fra: e.getAttribute('source'), til: e.getAttribute('target'), tekst: e.textContent }));
    const ider = [...d.querySelectorAll('[identifier]')].map((e) => e.getAttribute('identifier'));
    const syfo = Object.keys(el).find((id) => el[id].type === 'ApplicationService' && el[id].tekst.includes('nav_syfo_dialog'));
    return { ns: m.namespaceURI, rot: m.localName, typer: [...new Set(Object.values(el).map((e) => e.type))].sort(),
      iderOk: ider.every((i) => /^[A-Za-z_][A-Za-z0-9._-]*$/.test(i)) && new Set(ider).size === ider.length,
      refOk: rel.every((r) => el[r.fra] && el[r.til]) && barn('node').every((e) => el[e.getAttribute('elementRef')]),
      syfoServing: rel.filter((r) => r.type === 'Serving' && r.fra === syfo && el[r.til].type === 'BusinessRole').length, visning: barn('view').length };
  }, amTekst);
  sjekk('Kopier ArchiMate: velformet modell i ArchiMate-navnerommet med gyldige ID-er og referanser', !am.feil && am.rot === 'model' && am.ns === 'http://www.opengroup.org/xsd/archimate/3.0/'
    && am.iderOk && am.refOk && am.visning === 1, JSON.stringify(am));
  sjekk('Kopier ArchiMate: aktør, roller, pakker (Grouping) og tjenester, enkelttilgangen som Serving', ['ApplicationService', 'BusinessActor', 'BusinessRole', 'Grouping'].every((t) => am.typer.includes(t))
    && am.syfoServing === 1 && /Archi/.test(await tekst(side, 'dialog[open]')), JSON.stringify(am.typer));
  await side.keyboard.press('Escape');
  await side.click('#r-eksport-tabell');
  await side.waitForSelector('iframe.tu-forhandsvisning');
  await side.waitForTimeout(300);
  const tabell = await side.frameLocator('iframe.tu-forhandsvisning').locator('body').innerText();
  sjekk('Tabell: forhåndsvisning med rollen og tjenestene', /Samlet tilgang/.test(tabell) && /nav_syfo_dialog/.test(tabell));
  await side.click('#r-kopier-tabell');
  await side.keyboard.press('Escape');

  // ---------- skreddersydde pakker felles for arbeidsområdet ----------
  console.log('Skreddersydd pakke uten rolle, søk på tvers av roller');
  const apiPost = (sti, kropp) => side.evaluate(async ([s, k]) => { const r = await fetch(s, { method: 'POST', headers: { 'X-Nokkel': 'x', 'Content-Type': 'application/json' }, body: JSON.stringify(k) }); return [r.status, await r.json()]; }, [sti, kropp]);
  const ukjentRolle = await apiPost(`api/arbeidsomrade/${aid}/pakker`, { navn: 'X', forRolle: 'rfinnes', tilganger: [{ tjeneste: 'udir-tilsyn-les', handlinger: ['access'], kilde: 'enkelttilgang' }] });
  sjekk('API (lokalt): ukjent forRolle gir 400 med samme melding som roller.php', ukjentRolle[0] === 400 && ukjentRolle[1].felt === 'forRolle' && ukjentRolle[1].feil === 'Fant ikke tilgangsprofilen pakken skulle legges til (forRolle).', JSON.stringify(ukjentRolle));
  const talRolle = await apiPost(`api/arbeidsomrade/${aid}/pakker`, { navn: 'X', forRolle: 123, tilganger: [{ tjeneste: 'udir-tilsyn-les', handlinger: ['access'], kilde: 'enkelttilgang' }] });
  sjekk('API (lokalt): forRolle som ikke er tekst gir 400 med samme melding som roller.php', talRolle[0] === 400 && talRolle[1].felt === 'forRolle' && talRolle[1].feil === 'forRolle må være id-en til en tilgangsprofil.', JSON.stringify(talRolle));
  // Altinn-roller er utfaset som kilde for skreddersydde pakker: samme avvisning og melding som roller.php.
  const medRolle = await apiPost(`api/arbeidsomrade/${aid}/pakker`, { navn: 'X', tilganger: [{ tjeneste: 'altinn-profil-api-varslingsdaresser-for-virksomheter', handlinger: ['read'], kilde: 'rolle:daglig-leder' }] });
  sjekk('API (lokalt): ny tilgang fra en rolle gir 400 med samme melding som roller.php', medRolle[0] === 400 && medRolle[1].felt === 'tilganger'
    && medRolle[1].feil === 'En rolle kan ikke være kilde i en skreddersydd pakke. I Altinn 3 delegeres tilganger som tilgangspakker eller enkelttilganger. Velg en tilgangspakke eller enkelttilgang for «altinn-profil-api-varslingsdaresser-for-virksomheter».', JSON.stringify(medRolle));
  // Uten forRolle: 201, pakken er felles (lagetFor null, brukes ikke i noen tilgangsprofil). Slettes igjen så resten av flyten er uendret.
  const utenRolle = await apiPost(`api/arbeidsomrade/${aid}/pakker`, { navn: 'API felles', tilganger: [{ tjeneste: 'udir-tilsyn-les', handlinger: ['access'], kilde: 'enkelttilgang' }] });
  const utenRollePakke = (utenRolle[1].pakker || []).find((p) => p.id === utenRolle[1].pakke);
  sjekk('API (lokalt): POST uten forRolle gir 201 med lagetFor null og brukesI []', utenRolle[0] === 201 && !!utenRollePakke && utenRollePakke.lagetFor === null
    && Array.isArray(utenRollePakke.brukesI) && utenRollePakke.brukesI.length === 0, JSON.stringify(utenRollePakke || utenRolle));
  if (utenRollePakke) {
    const slettet = await side.evaluate(async ([a, p]) => (await fetch(`api/arbeidsomrade/${a}/pakker/${p}`, { method: 'DELETE', headers: { 'X-Nokkel': 'x' } })).status, [aid, utenRollePakke.id]);
    sjekk('API (lokalt): pakken uten rolle kan slettes igjen', slettet === 200, String(slettet));
  }
  await gaa(side, `#/roller/${aid}`);
  sjekk('oversikt: hjelpeteksten sier at pakkene kan brukes i alle roller', /kan brukes i alle tilgangsprofiler/.test(await tekst(side, '.r-sidekolonne')));
  await side.click('#r-ny-skr-felles');
  await side.waitForFunction((a) => location.hash === `#/roller/${a}/pakke/ny`, aid);
  await klar(side);
  sjekk('ny pakke uten rolle: ingen «For rollen …»', !(await finnes(side, '.r-redhode .r-overlinje')) && /én gang for arbeidsområdet/.test(await tekst(side, '.r-redhode')));
  // Altinn-roller er utfaset som kilde: pakkeeditoren tilbyr bare Altinn-pakker og enkelttilgang.
  await side.click('#r-fane-tjenester');
  await side.waitForSelector('#r-velg-tjsok');
  sjekk('pakkeeditoren: «Fra tjenester» sier at roller ikke kan velges', /Roller kan ikke velges/.test(await tekst(side, '#r-velg-innhold')), await tekst(side, '#r-velg-innhold .r-mini'));
  await side.fill('#r-velg-tjsok', 'varslingsadresser for virksomheter');
  await side.waitForSelector('#r-velg-altinn-profil-api-varslingsdaresser-for-virksomheter');
  await side.click('#r-velg-altinn-profil-api-varslingsdaresser-for-virksomheter');
  await side.waitForSelector('.r-gruppe [data-tjeneste="altinn-profil-api-varslingsdaresser-for-virksomheter"][data-kilde^="pakke:"]');
  const tuKilder = await side.$$eval('.r-gruppe [data-tjeneste="altinn-profil-api-varslingsdaresser-for-virksomheter"]', (l) => l.map((x) => x.dataset.kilde));
  sjekk('pakkeeditoren: tjeneste fra både Altinn-pakker og Altinn-roller tilbyr bare pakkene', tuKilder.length >= 1 && tuKilder.every((k) => k.startsWith('pakke:')) && !(await finnes(side, '#r-velg-innhold [data-kilde^="rolle:"]')), tuKilder.join());
  await side.fill('#r-velg-tjsok', 'lovregulerte yrker');
  await side.waitForSelector('#r-velg-app_brg_lovregulerte-yrker');
  await side.click('#r-velg-app_brg_lovregulerte-yrker');
  await side.waitForSelector('.r-kunrolle[data-tjeneste="app_brg_lovregulerte-yrker"]');
  sjekk('pakkeeditoren: tjeneste som bare følger av roller kan ikke velges, med forklaring', /følger bare direkte av en oppføring/.test(await tekst(side, '.r-kunrolle'))
    && !(await finnes(side, '.r-gruppe [data-tjeneste="app_brg_lovregulerte-yrker"] .r-avkryss')), await tekst(side, '.r-kunrolle'));
  await side.click('#r-fane-pakker');
  await side.waitForSelector('#r-velg-omrade');
  await side.fill('#r-pakke-navn', 'Felles lederstøtte');
  await side.selectOption('#r-velg-omrade', 'oppvekst-og-utdanning');
  await side.waitForSelector('#r-apne-skoleleder');
  await side.click('#r-apne-skoleleder');
  await side.waitForSelector('.r-gruppe [data-kilde="pakke:skoleleder"]');
  for (const id of await side.$$eval('.r-gruppe [data-kilde="pakke:skoleleder"] .r-avkryss:not([disabled])', (x) => x.slice(0, 2).map((b) => b.id))) await side.check('#' + id);
  await side.waitForTimeout(150);
  await side.click('#r-lagre-pakke');
  await side.waitForFunction((a) => location.hash === '#/roller/' + a, aid, { timeout: 15000 });
  await klar(side);
  sjekk('pakken uten rolle står i oversikten og brukes ikke i noen tilgangsprofil', /Felles lederstøtte/.test(await tekst(side, '#r-skrliste')) && /brukes ikke i noen tilgangsprofil/.test(await tekst(side, '#r-skrliste li:first-child')), await tekst(side, '#r-skrliste'));
  const fellesLagret = await side.evaluate(async (a) => (await (await fetch(`api/arbeidsomrade/${a}`, { headers: { 'X-Nokkel': 'x' } })).json()).pakker.find((p) => p.navn === 'Felles lederstøtte'), aid);
  sjekk('API (lokalt): lagetFor null og brukesI tom', fellesLagret && fellesLagret.lagetFor === null && fellesLagret.brukesI.length === 0, JSON.stringify(fellesLagret));
  await side.fill('#r-skrsok', 'lederstøtte');
  sjekk('søk i oversikten filtrerer', (await side.$$eval('#r-skrliste > li[data-pakke]', (l) => l.length)) === 1 && /1 pakke av 2/.test(await tekst(side, '#r-skrsok-status')), await tekst(side, '#r-skrsok-status'));
  await side.fill('#r-skrsok', '');
  await side.click('#r-ny-rolle');
  await klar(side);
  await side.fill('#r-rolle-navn', 'Assistent');
  sjekk('rolleredigeringen har ingen <select> for eksisterende pakker', !(await finnes(side, '#r-tilganger select')));
  await leggTil(side, 'skr');
  await side.fill('#r-eks-sok', 'skoleleder standard');
  sjekk('søket finner pakken laget i en annen rolle', /Skoleleder standard/.test(await tekst(side, '#r-eks-treff')) && /\(Skoleleder\)/.test(await tekst(side, '#r-eks-treff')), await tekst(side, '#r-eks-treff'));
  const fellesTjTittel = await side.evaluate(async (a) => {
    const w = await (await fetch(`api/arbeidsomrade/${a}`, { headers: { 'X-Nokkel': 'x' } })).json();
    return w.oppslag.tjenester[w.pakker.find((p) => p.navn === 'Felles lederstøtte').tilganger[0].tjeneste].tittel;
  }, aid);
  await side.fill('#r-eks-sok', fellesTjTittel);
  sjekk('«Legg til eksisterende» finner på tjenestetittel (ikke i pakkenavnet)', !/lederstøtte/i.test(fellesTjTittel) && /Felles lederstøtte/.test(await tekst(side, '#r-eks-treff')), `${fellesTjTittel}: ${await tekst(side, '#r-eks-treff')}`);
  await side.fill('#r-eks-sok', 'lederstøtte');
  sjekk('søket finner pakken uten rolle', /1 pakke kan legges til/.test(await tekst(side, '#r-eks-status')) && /Felles for arbeidsområdet/.test(await tekst(side, '#r-eks-treff')));
  await side.click('#r-eks-treff button[aria-label="Legg til Felles lederstøtte i tilgangsprofilen"]');
  await side.waitForFunction(() => /Felles lederstøtte/.test(document.querySelector('#r-gr-skr')?.textContent || ''));
  await side.click('#r-lagre-rolle');
  await side.waitForFunction(() => /\/rolle\/r[0-9a-f]+$/.test(location.hash), null, { timeout: 15000 });
  await klar(side);
  const assistent = (await side.evaluate(() => location.hash)).split('/').pop();
  sjekk('rollen med den felles pakken er lagret', /Felles lederstøtte/.test(await tekst(side, '#r-gr-skr')) && /brukes i 1 tilgangsprofil/.test(await tekst(side, '#r-gr-skr')), await tekst(side, '#r-gr-skr'));
  await gaa(side, `#/roller/${aid}`);
  await side.fill('#r-skrsok', 'assistent');
  sjekk('søk i oversikten finner på rollenavn (ikke i pakkenavnet)', (await side.$$eval('#r-skrliste > li[data-pakke]', (l) => l.length)) === 1 && /Felles lederstøtte/.test(await tekst(side, '#r-skrliste')), await tekst(side, '#r-skrliste'));
  await side.fill('#r-skrsok', fellesTjTittel);
  sjekk('søk i oversikten finner på tjenestetittel', /Felles lederstøtte/.test(await tekst(side, '#r-skrliste')), await tekst(side, '#r-skrliste'));
  await gaa(side, `#/roller/${aid}/rolle/${assistent}`);
  await side.click('#r-slett-rolle');
  await side.click('#r-b-ok');
  await side.waitForFunction((a) => location.hash === '#/roller/' + a, aid, { timeout: 15000 });
  await klar(side);
  await side.click('#r-skrliste a:text("Felles lederstøtte")');
  await klar(side);
  await side.click('#r-slett-pakke');
  await side.waitForSelector('dialog.r-bekreft[open]');
  await side.click('#r-b-ok');
  await side.waitForFunction((a) => location.hash === '#/roller/' + a, aid, { timeout: 15000 });
  await klar(side);
  sjekk('den felles pakken og rollen er slettet igjen', /\(1\)/.test(await tekst(side, '#r-skr-t')) && (await side.$$eval('[data-rolle]', (l) => l.length)) === 1);

  // ---------- ingenting lesbart i lagringen ----------
  console.log('Lagring');
  const alt = JSON.stringify([...lager]);
  const lesbart = ['Skoleleder', 'oppvekst', 'Kommunalsjef', 'Rektor', 'nav_syfo_dialog', 'sfo-leder', EIER, 'Eksempel kommune'].filter((x) => alt.includes(x));
  sjekk('ingenting står lesbart i lagrede dokumenter (navn, roller, tjenester, bruker-id)', lesbart.length === 0, lesbart.join(', '));
  const ws = lager.get('arbeidsomrader/' + aid);
  sjekk('arbeidsområdet er { v:1, kid, z, iv, ct, endret }', ws && ws.v === 1 && Object.keys(ws).sort().join() === 'ct,endret,iv,kid,v,z', ws && Object.keys(ws).join());
  const loggDok = [...lager.keys()].filter((k) => k.startsWith(`arbeidsomrader/${aid}/logg/`));
  sjekk('endringsloggen ligger i egne dokumenter, i samme format som arbeidsområdet', loggDok.length >= 1 && loggDok.every((k) => lager.get(k).v === 1 && lager.get(k).ct));
  const ivFor = ws.iv;
  await gaa(side, `#/roller/${aid}/innstillinger`);
  await side.fill('#r-wsnavn', 'Eksempel kommune – oppvekst og skole');
  await side.click('#r-lagre-wsnavn');
  await side.waitForFunction(() => /skole/.test(document.querySelector('.r-wsnavn').textContent));
  sjekk('ny IV for hver lagring', lager.get('arbeidsomrader/' + aid).iv !== ivFor);
  sjekk('sikkerhetsteksten i Innstillinger er ærlig om regelen i siden', /ikke en tilgangskontroll på serveren/.test(await tekst(side, '#r-sikkerhet')) && /dataene tapt/.test(await tekst(side, '#r-sikkerhet')));
  await bilde(side, 'T17-innstillinger');

  // ---------- deling ----------
  console.log('Deling med delingskode');
  await gaa(side, `#/roller/${aid}`);
  await side.click('#r-del');
  await side.waitForSelector('#r-deldialog[open]');
  const delt = await side.inputValue('#r-delingslenke');
  sjekk('deling: delingskoden vises i dialogen', delt === kode, delt);
  sjekk('deling: ingen e-post i dialogen', !/e-post/i.test(await tekst(side, '#r-deldialog')));
  await bilde(side, 'T18-deling', false);
  await side.keyboard.press('Escape');

  const kB = await nyKontekst({ id: LESER, eier: false });
  const les = lytt(await kB.newPage(), 'leser');
  await les.goto(BASIS + '/#/roller');
  await klar(les);
  sjekk('leser: «Rediger tekster» vises ikke', !(await les.isVisible('#tu-rediger')));
  await les.click('#r-apne-delt');
  await klar(les);
  await les.waitForTimeout(100);
  sjekk('«Åpne med delingskode» gir fokus i kodefeltet', await les.evaluate(() => document.activeElement.id) === 'r-kode');
  const galKode = kode.slice(0, -6) + (kode.slice(-6) === 'AAAAAA' ? 'BBBBBB' : 'AAAAAA');
  await les.fill('#r-kode', galKode);
  await les.click('#r-apne-kode');
  await les.waitForSelector('#r-kode-feil:not([hidden])');
  const galFeil = await tekst(les, '#r-kode-feil');
  sjekk('feil nøkkel gir «passer ikke» (ikke «fornyet»), uten tekniske detaljer', /passer ikke/.test(galFeil) && !/fornyet|virker ikke lenger/.test(galFeil) && !/Error|exception|undefined|AES|Operation/i.test(galFeil), galFeil);
  await les.fill('#r-kode', '  ' + kode + '\n');
  await les.click('#r-apne-kode');
  await les.waitForFunction((a) => location.hash === '#/roller/delt/' + a, aid, { timeout: 15000 });
  await klar(les);
  await hashLogg(les);
  sjekk('leser: lesevisning med banner og rollen', /delingskoden/.test(await tekst(les, '.r-banner')) && /Skoleleder/.test(await tekst(les, '#r-les-h1')));
  sjekk('leser: ingen endringsknapper', !(await finnes(les, '#r-ny-rolle, #r-lagre-rolle, #r-del, #r-slett-rolle, .r-fane[href$="/logg"]')));
  sjekk('leser: toppfeltet sier «Lesetilgang»', /Lesetilgang/.test(await tekst(les, '#roller-konto')));
  await bilde(les, 'T20-lesevisning');
  const skriv = await les.evaluate(async (a) => (await fetch(`api/arbeidsomrade/${a}/roller`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Nokkel': 'x' }, body: '{"navn":"x"}' })).status, aid);
  sjekk('leser: skriving avvises av siden (ikke redaktør)', skriv === 403, String(skriv));
  await gaa(les, `#/roller/${aid}`);
  sjekk('leser: arbeidsområde-adressen sender til lesevisningen', (await les.evaluate(() => location.hash)) === '#/roller/delt/' + aid);
  await les.click('#r-se-samlet');
  await les.waitForFunction(() => location.hash.endsWith('/samlet'));
  await klar(les);
  sjekk('leser: samlet tilgang virker', await finnes(les, 'tr[data-tjeneste="nav_syfo_dialog"]'));
  await les.click('#r-eksport-csv');
  await les.waitForSelector('#r-eksport-tekst');
  sjekk('leser: Kopier CSV virker', (await les.inputValue('#r-eksport-tekst')).includes('nav_syfo_dialog'));
  await les.keyboard.press('Escape');
  await les.click('#r-eksport-archimate');
  await les.waitForSelector('#r-eksport-tekst');
  sjekk('leser: Kopier ArchiMate virker', /xsi:type="ApplicationService"/.test(await les.inputValue('#r-eksport-tekst')));
  await les.keyboard.press('Escape');
  await les.click('#r-bli-redaktor');
  await les.waitForSelector('dialog.tu-rdialog[open]');
  const bli = await tekst(les, 'dialog.tu-rdialog');
  sjekk('leser: «Slik blir du redaktør» forklarer navnesøk og Contributor, uten å vise bruker-id-en', /søker på navnet ditt/.test(bli) && /Contributor/.test(bli) && !bli.includes(LESER), bli.slice(0, 200));
  await les.keyboard.press('Escape');

  // ---------- redaktør ----------
  console.log('Redaktør med bruker-id');
  await side.click('#r-del');
  await side.waitForSelector('#r-deldialog[open]');
  await side.fill('#r-ny-redaktor', 'lars');
  await side.waitForSelector('#r-redaktor-treff button');
  sjekk('redaktør: søk på navn gir treff (uten id)', /Lars Leser/.test(await tekst(side, '#r-redaktor-treff')) && !(await tekst(side, '#r-redaktor-treff')).includes(LESER));
  await side.click('#r-redaktor-treff button');
  await side.waitForFunction(() => document.querySelectorAll('#r-medlemmer li').length === 2);
  sjekk('redaktøren er lagt til (vist med navn, ikke id)', /Lars Leser/.test(await tekst(side, '#r-medlemmer')) && /Eva Eier/.test(await tekst(side, '#r-medlemmer')), await tekst(side, '#r-medlemmer'));
  sjekk('ingen bruker-id vises i delingsdialogen', !/user_/.test(await tekst(side, '#r-deldialog')));
  sjekk('delingsdialogen: ærlig om at redigering er en regel i siden', /tekniske grep/.test(await tekst(side, '#r-deldialog')) && /Contributor/.test(await tekst(side, '#r-deldialog')));
  await side.keyboard.press('Escape');
  sjekk('redaktørlisten står ikke lesbart i lagringen (bruker-id-en finnes ikke der)', !JSON.stringify([...lager]).includes(LESER));
  await gaa(les, `#/roller/${aid}/rolle/${rid}`);
  sjekk('redaktøren åpner rollen for redigering', await finnes(les, '#r-lagre-rolle'));
  await les.fill('#r-rolle-behov', 'Rektor i grunnskolen med personalansvar, SFO og tilsyn.');
  await les.click('#r-lagre-rolle');
  await les.waitForFunction(() => /Sist lagret/.test(document.querySelector('#r-rolle-status').textContent), null, { timeout: 15000 });
  sjekk('redaktøren kan endre rollen (status viser navnet)', /Lars Leser/.test(await tekst(les, '#r-rolle-status')), await tekst(les, '#r-rolle-status'));

  // ---------- endringslogg ----------
  await gaa(side, `#/roller/${aid}/logg`);
  const logg = await tekst(side, '#r-loggtabell tbody');
  sjekk('endringslogg: oppføringer fra begge redaktørene, med navn', /Lars Leser/.test(logg) && /Eva Eier/.test(logg) && /Redaktør lagt til/.test(logg) && !/user_|…/.test(logg), logg.slice(0, 300));
  sjekk('ingen bruker-id i endringsloggen', !/user_/.test(await side.evaluate(() => document.body.innerText)));
  sjekk('endringslogg: opprettelsen har teksten om delingskoden, uten omtale av kryptering', /Bare de som har delingskoden, kan lese\./.test(logg) && !/krypt/i.test(logg), logg.slice(-300));
  await bilde(side, 'T21-endringslogg');
  await side.click('#r-logg-csv');
  await side.waitForSelector('#r-eksport-tekst');
  sjekk('endringslogg: Kopier CSV', (await side.inputValue('#r-eksport-tekst')).split('\n').length > 3);
  await side.keyboard.press('Escape');

  // ---------- sikkerhetskopi og gjenoppretting ----------
  console.log('Sikkerhetskopi, forny og husk');
  await gaa(side, `#/roller/${aid}/innstillinger`);
  await side.click('#r-kopier-kopi');
  await side.waitForSelector('#r-eksport-tekst');
  const kopi = await side.inputValue('#r-eksport-tekst');
  sjekk('sikkerhetskopi: JSON med koden, uten lesbart innhold', /navigator\.testutgave\.sikkerhetskopi\.v1/.test(kopi) && kopi.includes(kode) && !kopi.includes('Skoleleder'));
  await side.keyboard.press('Escape');
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  await side.click('#r-slett-rolle');
  await side.waitForSelector('dialog.r-bekreft[open]');
  await side.click('#r-b-ok');
  await side.waitForFunction((a) => location.hash === '#/roller/' + a, aid);
  await klar(side);
  sjekk('rollen er slettet', /Ingen tilgangsprofiler ennå/.test(await tekst(side, '#innhold .h1')));
  await gaa(side, `#/roller/${aid}/innstillinger`);
  await side.click('#r-gjenopprett');
  await side.fill('#r-gjenopprett-tekst', '{"tull":1}');
  await side.click('#r-gjenopprett-ok');
  await side.waitForSelector('#r-gjenopprett-feil:not([hidden])');
  sjekk('gjenoppretting: ugyldig kopi gir ryddig feil', /ikke en sikkerhetskopi/.test(await tekst(side, '#r-gjenopprett-feil')));
  await side.fill('#r-gjenopprett-tekst', kopi);
  await side.click('#r-gjenopprett-ok');
  await side.waitForTimeout(800);
  await gaa(side, `#/roller/${aid}`);
  sjekk('gjenoppretting: rollen er tilbake', /Skoleleder/.test(await tekst(side, '[data-rolle]')), await tekst(side, '#innhold'));

  // ---------- forny (med en samtidig lagring fra en redaktør som har den gamle koden) ----------
  await gaa(les, `#/roller/${aid}/rolle/${rid}`);
  await les.fill('#r-rolle-behov', 'Lagret med gammel kode etter fornyelse – skal avvises.');
  await gaa(side, `#/roller/${aid}/innstillinger`);
  await side.click('#r-innst-forny');
  await side.waitForSelector('dialog.r-bekreft[open]');
  await side.click('#r-b-ok');
  await side.waitForSelector('#r-eksport-tekst');
  const nyKode = ((await side.inputValue('#r-eksport-tekst')).match(/NAV1-[0-9a-f]{20}\.[A-Za-z0-9_-]{43}/) || [''])[0];
  sjekk('forny: ny kode for samme arbeidsområde', nyKode && nyKode !== kode && nyKode.includes(aid), nyKode);
  await side.keyboard.press('Escape');
  await klar(side);
  sjekk('forny: Innstillinger viser den nye koden', (await side.inputValue('#r-innst-kode')) === nyKode);
  const kidFor = lager.get('arbeidsomrader/' + aid).kid;
  await les.click('#r-lagre-rolle');
  await les.waitForTimeout(1500);
  const etterSamtidig = lager.get('arbeidsomrader/' + aid);
  sjekk('samtidig lagring med gammel kode etter fornyelse avvises og angrer ikke fornyelsen', etterSamtidig.kid === kidFor && (etterSamtidig.gamle || []).length === 1
    && /fornyet|virker ikke lenger/i.test(await les.evaluate(() => document.querySelector('#innhold').innerText)), JSON.stringify({ kid: etterSamtidig.kid, kidFor, gamle: etterSamtidig.gamle }));
  const kC = await nyKontekst({ id: 'user_tredje_00c3', eier: false });
  const tredje = lytt(await kC.newPage(), 'tredje');
  await tredje.goto(BASIS + '/#/roller/logg-inn');
  await klar(tredje);
  await tredje.fill('#r-kode', kode);
  await tredje.click('#r-apne-kode');
  await tredje.waitForSelector('#r-kode-feil:not([hidden])');
  sjekk('forny: den gamle koden virker ikke lenger', /virker ikke lenger/.test(await tekst(tredje, '#r-kode-feil')), await tekst(tredje, '#r-kode-feil'));
  await bilde(tredje, 'T22-gammel-kode', false);
  await gaa(les, `#/roller/delt/${aid}`);
  sjekk('forny: redaktøren med gammel kode får beskjed om fornyet kode', /fornyet/i.test(await tekst(les, '#innhold')), await tekst(les, '#innhold'));
  await tredje.fill('#r-kode', nyKode);
  await tredje.check('#r-husk');
  await tredje.click('#r-apne-kode');
  await tredje.waitForFunction((a) => location.hash === '#/roller/delt/' + a, aid, { timeout: 15000 });
  await klar(tredje);
  sjekk('husk: koden lagres i localStorage bare når det er krysset av', await tredje.evaluate(() => !!localStorage.getItem('navigator-tu-koder')));
  await tredje.reload();
  await klar(tredje);
  sjekk('husk: etter ny lasting er arbeidsområdet fortsatt åpent', /Skoleleder/.test(await tekst(tredje, '#r-les-h1')), await tekst(tredje, '#innhold'));
  await les.reload();
  await klar(les);
  await gaa(les, `#/roller/delt/${aid}`);
  sjekk('uten «husk»: koden er glemt etter ny lasting', /ikke åpnet/i.test(await tekst(les, '#innhold')), await tekst(les, '#innhold'));
  await kC.close();

  // ---------- utfasede roller og tjenester er fjernet ----------
  console.log('Utfasede roller og tjenester fjernet, Rediger tekster, tema og mobil');
  const rid2 = await side.evaluate(async (a) => (await (await fetch(`api/arbeidsomrade/${a}`, { headers: { 'X-Nokkel': 'x' } })).json()).roller[0].id, aid);
  await gaa(side, `#/roller/${aid}/innstillinger`);
  sjekk('innstillinger: ingen valg eller tekst om utfasede roller og tjenester', !(await finnes(side, '#r-vis-a2')) && !/Altinn ?[2]|Altinn-versjon/.test(await tekst(side, '#innhold')));
  await side.click('#innst-knapp');
  sjekk('Innstillinger i toppfeltet: ingen bryter for utfasede roller og tjenester', !(await finnes(side, '#a2-bryter')) && !/Altinn ?[2]/.test(await tekst(side, '#innst-panel')));
  await side.keyboard.press('Escape');
  // Utfasede valg sendt til API-et (f.eks. fra en eldre fane) fjernes stille, også med versjon=begge.
  const utSvar = await side.evaluate(async ([a, r]) => {
    const s = await fetch(`api/arbeidsomrade/${a}/roller/${r}?versjon=begge`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Nokkel': 'x' },
      body: JSON.stringify({ altinnRoller: ['a0236', 'sens'], enkelttilganger: [{ tjeneste: 'acn-migratedcorrespondence-3008-102', handlinger: ['read'] }] }) });
    const j = await s.json();
    const rolle = (j.roller || []).find((x) => x.id === r) || {};
    return { status: s.status, roller: rolle.altinnRoller, enk: (rolle.enkelttilganger || []).map((e) => e.tjeneste), tekst: JSON.stringify(j) };
  }, [aid, rid2]);
  sjekk('API (lokalt): utfasede roller og tjenester i en lagring fjernes stille (200, ikke lagret)', utSvar.status === 200 && JSON.stringify(utSvar.roller) === '[]'
    && JSON.stringify(utSvar.enk) === '[]' && !/a0236|acn-migratedcorrespondence|"sens"/.test(utSvar.tekst), JSON.stringify({ ...utSvar, tekst: utSvar.tekst.slice(0, 200) }));
  const hovedsok = async (q) => {
    await side.fill('#sok-felt', q);
    await side.waitForFunction((x) => !document.querySelector('#sok-panel').hidden && /«/.test(document.querySelector('#sok-liste').textContent) && document.querySelector('#sok-felt').value === x, q);
    await side.waitForTimeout(150);
    const t = await tekst(side, '#sok-liste');
    await side.fill('#sok-felt', ''); await side.keyboard.press('Escape');
    return t;
  };
  await gaa(side, `#/roller/${aid}/rolle/${rid2}`);
  sjekk('rollen: ingen spor av de utfasede valgene', !/Taushetsbelagt|Correspondence Sanity|acn-migratedcorrespondence|a0236|Altinn ?[2]/.test(await side.evaluate(() => document.querySelector('#innhold').innerText)));
  sjekk('«Legg til» har ikke Altinn-rolle (kan ikke legges til lenger)', !/Altinn-rolle/.test(await tekst(side, '#r-legg-til-meny')) && (await side.$$eval('#r-legg-til-meny [role=menuitem]', (l) => l.length)) === 3);
  await leggTil(side, 'enkelt');
  await side.fill('#r-enkeltsok', 'Correspondence Sanity');
  await side.waitForSelector('#r-enkelttreff li');
  sjekk('søket etter enkelttilganger finner ikke utfasede tjenester', !/Correspondence Sanity/.test(await tekst(side, '#r-enkelttreff')), await tekst(side, '#r-enkelttreff'));
  await side.fill('#r-enkeltsok', '');
  await gaa(side, '#/');
  const hovedRolle = await hovedsok('Taushetsbelagt');
  sjekk('hovedsøket treffer ikke utfasede roller', !/Taushetsbelagt post - oppvekst/.test(hovedRolle), hovedRolle);
  const hovedTj = await hovedsok('Correspondence Sanity');
  sjekk('hovedsøket treffer ikke utfasede tjenester', !/Correspondence Sanity/.test(hovedTj.replace(/«[^»]*»/g, '')), hovedTj);
  await gaa(side, `#/roller/${aid}/pakke/ny`);
  await side.selectOption('#r-velg-omrade', 'forhold-ved-virksomheten');
  await klar(side);
  await side.click('#r-apne-aksjer-og-eierforhold');
  await side.waitForSelector('.r-gruppe-hode');
  await side.waitForTimeout(200);
  sjekk('pakkens tjenester: ingen utfasede tjenester (2 tjenester i Aksjer og eierforhold)', !(await finnes(side, '.r-grupper [data-tjeneste="brg-migratedcorrespondence-5640-2021"]'))
    && /\b2 tjenester\b/.test(await tekst(side, '.r-gruppe-hode')), await tekst(side, '.r-gruppe-hode'));
  await side.fill('#r-velg-sok', 'Tidligere melding');
  await side.waitForTimeout(200);
  sjekk('søket i pakkens tjenester treffer ikke den utfasede tjenesten', !/Tidligere melding/.test(await tekst(side, '.r-grupper')), await tekst(side, '.r-grupper'));
  await side.fill('#r-velg-sok', '');

  // ---------- Rediger tekster ----------
  await gaa(side, '#/');
  await side.click('#tu-rediger');
  sjekk('Rediger tekster: bryteren er på', await side.getAttribute('#tu-rediger', 'aria-pressed') === 'true');
  await side.waitForSelector('#vb-liste[data-tu-tekst]', { timeout: 5000 });
  await bilde(side, 'T30-rediger-tekster', false);
  await side.click('#vb-liste');
  await side.waitForSelector('#tu-tekstfelt');
  sjekk('Rediger tekster: klikk åpner redigering (ikke lenken)', (await side.evaluate(() => location.hash)) === '#/' && /index\.html/.test(await tekst(side, '.tu-dialog')));
  const feltH = await side.$eval('#tu-tekstfelt', (e) => { const cs = getComputedStyle(e); return { h: e.clientHeight, lh: parseFloat(cs.lineHeight) }; });
  sjekk('Rediger tekster: tekstfeltet er minst 10 linjer høyt', feltH.h >= 10 * feltH.lh, JSON.stringify(feltH));
  await side.fill('#tu-tekstfelt', 'Utforsk dataene');
  await bilde(side, 'T31-rediger-tekst', false);
  await side.click('#tu-lagre-tekst');
  await side.waitForFunction(() => document.querySelector('#vb-liste').textContent.trim() === 'Utforsk dataene');
  const tekstDok = [...lager.entries()].find(([k]) => k.startsWith('tekster/'));
  sjekk('Rediger tekster: lagret i db som tekster/<nøkkel> { tekst, endret, av }', tekstDok && tekstDok[1].tekst === 'Utforsk dataene' && tekstDok[1].endret && tekstDok[1].av === EIER, JSON.stringify(tekstDok));
  await les.waitForFunction(() => document.querySelector('#vb-liste').textContent.trim() === 'Utforsk dataene', null, { timeout: 5000 }).catch(() => {});
  sjekk('Rediger tekster: andre ser den endrede teksten', (await tekst(les, '#vb-liste')).trim() === 'Utforsk dataene', await tekst(les, '#vb-liste'));
  const avvist = await les.evaluate(async () => { const db = await window.claude.use('db'); try { await db.doc('tekster/x').set({ tekst: 'y' }); return 'lagret'; } catch (e) { return e.code; } });
  sjekk('Rediger tekster: andre enn eieren kan ikke lagre (regelen tekster: write owner)', avvist === 'invalid_argument', avvist);
  // Hver tekst hører til én fil: på oversikten er slagordet og «Enkelttilganger» tekster fra navigator-tekster.js.
  await gaa(side, '#/');
  await side.waitForTimeout(300);
  const noklerOversikt = await side.evaluate(() => [...document.querySelectorAll('#innhold [data-tu-tekst], #hoyre [data-tu-tekst]')].map((e) => [e.dataset.tuTekst, e.textContent.trim()]));
  const rollerPaaOversikt = noklerOversikt.filter(([k]) => k.startsWith('roller.'));
  sjekk('Rediger tekster: på oversikten brukes ingen nøkler fra roller-tekster.js', rollerPaaOversikt.length === 0, JSON.stringify(rollerPaaOversikt.slice(0, 5)));
  const harTekst = (t) => noklerOversikt.some(([, x]) => x === t);
  const oversiktTekster = ['Finn tjenester som kan gis én og én.', 'Enkelttilganger', 'Virksomheter', 'Se alle tilganger og tjenester i Altinn, bygg egne tilgangsprofiler for virksomheten', 'Nyheter, tips og triks', 'Velkommen', 'Bygg egne tilgangsprofiler for virksomheten.'];
  sjekk('Rediger tekster: snarveier og overskrifter på oversikten kan redigeres', oversiktTekster.every(harTekst), oversiktTekster.filter((t) => !harTekst(t)).join(', '));
  sjekk('Rediger tekster: banneret øverst kan redigeres', await side.evaluate(() => { const b = document.querySelector('#tu-banner'); return !!b.dataset.tuTekst || !!b.querySelector('[data-tu-tekst]'); }));
  // introteksten på forsiden (brukerens egen tekst) står i app.js og kan redigeres som én tekst
  const forsideIngress = await side.evaluate(() => { const p = document.querySelector('#innhold .forside ul.ingress li:last-child'); return p ? [p.textContent, p.dataset.tuTekst || ''] : ['', '']; });
  sjekk('Rediger tekster: introteksten på forsiden er den nye og kan redigeres', harTekst('tilganger.no er et verktøy for å visualisere tilgangsstyringen i Altinn.')
    && /formater for videre bruk\.$/.test(forsideIngress[0]) && !/vsualiseres/.test(forsideIngress[0]) && harTekst(forsideIngress[0]) && !!forsideIngress[1], JSON.stringify(forsideIngress).slice(0, 200));
  // figuren «Slik fungerer tilgangsstyringen i Altinn» (skissen F-3): spørsmålene, boksene og forklaringene kan redigeres,
  // også teksten for pilene (.tf-flyt, skjult på bred skjerm). «Tilgangsstyrer» er navnet på en pakke fra Altinn og kan ikke redigeres.
  const figurTekster = ['Hvem gir?', 'Hva gis?', 'Hva gir det?', 'Enhetsregisteret', 'Rolle knyttet til en virksomhet', 'Tilgangspakke', 'Automatisk', 'Tilgangspakker følger automatisk', 'Tjenestene som inngår', 'Én enkelt tjeneste', 'Gir én enkelttilgang direkte'];
  sjekk('Rediger tekster: tekstene i figuren på oversikten kan redigeres', figurTekster.every(harTekst), figurTekster.filter((t) => !harTekst(t)).join(', '));
  sjekk('Rediger tekster: «For eksempel» foran lenkene i figuren kan redigeres', await side.evaluate(() => [...document.querySelectorAll('#forside-figur .tf-liten')].filter((p) => /^For eksempel /.test(p.textContent)).every((p) => !!p.dataset.tuTekst)));
  sjekk('Rediger tekster: «Tilgangsstyrer» i figuren er Altinn-data og kan ikke redigeres', !harTekst('Tilgangsstyrer') && await side.evaluate(() => !!document.querySelector('#forside-figur .tf-styrer a[href="#/pakke/tilgangsstyrer"]')));
  sjekk('Rediger tekster: handlingene Les, Skriv og Signer i figuren er Altinn-navn (translate="no") og kan ikke redigeres', ['Les', 'Skriv', 'Signer'].every((t) => !harTekst(t))
    && await side.evaluate(() => document.querySelector('#forside-figur .tf-chips').getAttribute('translate') === 'no' && document.querySelectorAll('#forside-figur .tf-chips li').length === 3));
  await gaa(side, '#/rolle/daglig-leder');
  await side.waitForTimeout(300);
  sjekk('Rediger tekster: Altinn-navn som er lik en katalogtekst («Daglig leder»), kan ikke redigeres', !(await side.evaluate(() => [...document.querySelectorAll('[data-tu-tekst]')].some((e) => e.textContent.trim() === 'Daglig leder'))));
  await gaa(side, '#/om');
  await side.waitForTimeout(300);
  sjekk('Rediger tekster: innholdslisten på Om kan redigeres (f.eks. «Kjente mangler», «Personvern»)', await side.evaluate(() => ['Kjente mangler', 'Personvern', 'Lisenser'].every((t) => [...document.querySelectorAll('#innhold [data-tu-tekst]')].some((e) => e.textContent.trim() === t))));
  // forklaringen i «Om figurene» (boblen) kan redigeres, og merknaden «Tidlig versjon …» er borte
  await gaa(side, '#/datakart');
  await side.waitForSelector('.kart-om', { timeout: 10000 });
  await side.hover('.kart-om');
  await side.waitForTimeout(500);
  const om = await side.evaluate(() => { const p = document.querySelector('#boble [data-tu-tekst]') || document.querySelector('#boble'); return { p: p.dataset.tuTekst || null, deler: p.childNodes.length, vist: p.checkVisibility(), tidlig: /Tidlig versjon/.test(document.querySelector('#innhold').textContent) }; });
  sjekk('Rediger tekster: forklaringen i «Om figurene» er én tekst som kan redigeres, og «Tidlig versjon …» er borte', !!om.p && om.deler === 1 && om.vist && !om.tidlig, JSON.stringify(om));
  if (om.p) {
    await side.click('#boble', { position: { x: 100, y: 25 } });
    const dlg = await side.waitForSelector('#tu-tekstfelt', { timeout: 3000 }).catch(() => null);
    sjekk('Rediger tekster: klikk på forklaringen i boblen åpner redigering av hele teksten', !!dlg && /^Klyngeoversikten viser ett fullmaktsområde/.test(await feltTekst(side)));
    if (dlg) await side.keyboard.press('Escape');
  }
  // de nye tekstene i Datakart (klyngeoversikten og «Hvem eier hva») kan redigeres
  const kanRedigeres = (tekster) => side.evaluate((tekster) => tekster.filter((t) => ![...document.querySelectorAll('#innhold [data-tu-tekst]')].some((e) => e.textContent.trim() === t)), tekster);
  const ikkeKl = await kanRedigeres(['Klyngeoversikt', 'Hvem eier hva', 'Vis for', 'Tilpass', 'Last ned', 'Underinndeling', 'Pakke (Altinn)', 'Leverandør', 'Ressurstype']);
  sjekk('Rediger tekster: knappene og etikettene i klyngeoversikten kan redigeres (også «Vis for» og menyene Tilpass og Last ned; produktnavnet ArchiMate er ett ord med to store bokstaver og står fast)', ikkeKl.length === 0, ikkeKl.join(', '));
  // ArchiMate: fanene, Tilpass-valgene, nedlastingene og forklaringene kan redigeres
  await gaa(side, '#/datakart?visning=archimate&utsnitt=pakke:a-ordning');
  await side.waitForSelector('#ov-rot .am-svg', { timeout: 10000 });
  await side.waitForTimeout(500);
  const ikkeAm = await kanRedigeres(['Lagdelt', 'Bokser', 'Systemer', 'Roller', 'Tjenesteeiere', 'Handlinger på linjene', 'Manglende målsystem', 'Teknologilaget', 'ArchiMate-fil (.xml)', 'Diagrammet som tekst', 'Slik er Altinn koblet til ArchiMate']);
  sjekk('Rediger tekster: fanene, Tilpass, Last ned og forklaringene i ArchiMate kan redigeres', ikkeAm.length === 0, ikkeAm.join(', '));
  await gaa(side, '#/datakart');
  await side.waitForSelector('#ov-rot .ov-graf .kart-g-boks', { timeout: 10000 });
  await side.waitForTimeout(300);
  await gaa(side, '#/datakart?visning=eiere');
  await side.waitForSelector('.ov-rutenett', { timeout: 10000 });
  await side.waitForTimeout(500);
  const ikkeEi = await kanRedigeres(['Hvem eier hva i tilgangspakkene?', 'Antall tjenester per fullmaktsområde og tjenesteeier', 'Tjenester i området', 'Tjenester per eier', 'Tjenester i cellen',
    'Minst halvparten nås via flere pakker', 'Via én pakke', 'Via flere pakker (tallet i parentes)', 'Klikk på en celle for å se tjenestene og pakkene som gir dem. Med tastaturet går du med Tab til rutenettet og med piltastene mellom cellene.',
    'Rutenettet er bredere enn skjermen. Rull sideveis for å se alle kolonnene.']);
  sjekk('Rediger tekster: tekstene i «Hvem eier hva» kan redigeres', ikkeEi.length === 0, ikkeEi.join(', '));
  // rapporten fra «Hvem eier hva» og klyngeoversikten: knappen og tekstene i rapporten (fra kart.js) kan redigeres.
  // Knappen klikkes i koden (på selve knappen, ikke teksten), så «Rediger tekster» ikke fanger klikket.
  const iRapport = (tekster) => side.evaluate((t) => t.filter((x) => ![...document.querySelectorAll('#rapport-visning [data-tu-tekst]')].some((e) => e.textContent.trim() === x)), tekster);
  const apneOvRapport = async () => { await side.evaluate(() => document.querySelector('#ov-rapport').click()); await side.waitForSelector('#rapport-visning', { timeout: 10000 }); await side.waitForTimeout(400); };
  const ikkeRk = await kanRedigeres(['Last ned', 'Rapport', 'Bilde (SVG)', 'Bilde (PNG)']);
  sjekk('Rediger tekster: «Last ned» og valgene Rapport, SVG og PNG i oversikten kan redigeres', ikkeRk.length === 0, ikkeRk.join(', '));
  await apneOvRapport();
  const ikkeRe = await iRapport(['Hvem eier hva i tilgangspakkene: hvor mange tjenester hver tjenesteeier har i hvert fullmaktsområde, nådd via minst én tilgangspakke. Tabellene har rene tall, så de kan brukes i regneark. Last ned rutenettet som PNG eller SVG for selve bildet.',
    'Rutenettet', 'Tjenester via flere pakker', 'Tjenesteeierne i kolonnene', 'Andre tjenesteeiere', 'Tjenester via pakker', 'Tjenesteeiere', 'Bilde av rutenettet']);
  sjekk('Rediger tekster: tekstene i rapporten fra «Hvem eier hva» kan redigeres', ikkeRe.length === 0, ikkeRe.join(', '));
  await side.keyboard.press('Escape');
  await gaa(side, '#/datakart?omrade=skatt-avgift-regnskap-og-toll');
  await side.waitForSelector('#ov-rot .ov-graf .kart-g-boks', { timeout: 10000 });
  await apneOvRapport();
  const ikkeRkl = await iRapport(['Klyngeoversikten i Datakart viser ett fullmaktsområde som et tre: området øverst, gruppene (pakkene, leverandørene eller ressurstypene) under, og tjenestene under gruppen sin. Tabellene har alle tjenestene i området, også dem grafen ikke har plass til. Last ned treet som PNG eller SVG for selve bildet.',
    'Grupper', 'Tjenester i gruppene', 'Områdegruppe', 'I grafen', 'Bilde av treet', 'Gruppene i treet, de største først. En tjeneste kan høre til flere grupper (for eksempel flere tilgangspakker).']);
  sjekk('Rediger tekster: tekstene i rapporten fra klyngeoversikten kan redigeres', ikkeRkl.length === 0, ikkeRkl.join(', '));
  await side.keyboard.press('Escape');
  // markeringslinjen for en rolles pakker, linjen om pakker i andre områder, notisene og listen under treet kan redigeres.
  // Oversikten skriver adressen om (omrade= foran merk=), så her ventes det bare på Datakart.
  const gaaDk = async (hash) => { await side.evaluate((h) => { location.hash = h; }, hash); await side.waitForFunction(() => location.hash.startsWith('#/datakart')); await klar(side); };
  await gaaDk('#/datakart?merk=rolle:daglig-leder');
  await side.waitForSelector('#ov-rot .ov-graf .kart-g-boks', { timeout: 10000 });
  await side.waitForTimeout(400);
  const ikkeMk = await kanRedigeres(['Markert', 'Tilgangspakker i området som følger av rollen', 'Åpne rollen', 'Fjern markeringen', 'Tilgangspakkene fra rollen ligger også i:']);
  sjekk('Rediger tekster: markeringslinjen for rollens pakker og «Tilgangspakkene fra rollen ligger også i:» kan redigeres', ikkeMk.length === 0, ikkeMk.join(', '));
  const notisTekst = async (hash) => {
    await gaaDk(hash);
    await side.waitForSelector('#ov-rot .ov-notis', { timeout: 10000 });
    await side.waitForTimeout(300);
    return side.evaluate(() => { const s = [...document.querySelectorAll('.ov-notis > span:not(.ov-notis-navn)')].pop(); return s ? [s.textContent.trim(), !!s.dataset.tuTekst] : null; });
  };
  const nNest = await notisTekst('#/datakart?merk=rolle:nestleder');
  sjekk('Rediger tekster: notisen for en rolle uten pakker (Nestleder) kan redigeres', !!nNest && /^Ingen tilgangspakker som vises, følger av rollen/.test(nNest[0]) && nNest[1], JSON.stringify(nNest));
  const nUkjent = await notisTekst('#/datakart?valgt=pakke:finnesikke');
  sjekk('Rediger tekster: notisen for en lenke til noe som ikke finnes, kan redigeres', !!nUkjent && /^Finnes ikke i dataene for Datakart/.test(nUkjent[0]) && nUkjent[1], JSON.stringify(nUkjent));
  await gaaDk('#/datakart?omrade=forhold-ved-virksomheten&liste=uten');
  await side.waitForSelector('#ov-gliste li', { timeout: 10000 });
  await side.waitForTimeout(300);
  const ikkeGl = await kanRedigeres(['Lukk listen', 'Søk i listen', 'Sorter etter', 'Kan delegeres som enkelttilgang', 'Om figurene']);
  sjekk('Rediger tekster: listen ved treet, tegnforklaringen til «E» og «Om figurene» kan redigeres', ikkeGl.length === 0, ikkeGl.join(', '));
  // listen for en pakke eller leverandør: listehodet lenker til pakken eller tjenesteeieren
  for (const [hash, lenke] of [['#/datakart?omrade=forhold-ved-virksomheten&liste=dokumentbasert-tilsyn', 'Åpne pakken'], ['#/datakart?omrade=forhold-ved-virksomheten&u=e&liste=statistisk-sentralbyra', 'Åpne tjenesteeieren']]) {
    await gaaDk(hash);
    await side.waitForSelector('#ov-gliste [data-ov-gside]', { timeout: 10000 });
    await side.waitForTimeout(300);
    const ikke = await kanRedigeres([lenke, 'Lukk listen']);
    sjekk(`Rediger tekster: lenken «${lenke}» i listen ved treet kan redigeres`, ikke.length === 0, ikke.join(', '));
  }
  // Tekst fra roller-tekster.js
  await gaa(side, `#/roller/${aid}/logg`);
  await side.waitForSelector('[data-tu-tekst^="roller."]', { timeout: 5000 });
  sjekk('Rediger tekster: tekster fra roller-tekster.js kan redigeres', await finnes(side, '[data-tu-tekst^="roller."]'));
  sjekk('Rediger tekster: data fra Altinn kan ikke redigeres', !(await finnes(side, '#r-loggtabell td[data-tu-tekst]')));
  sjekk('Endrede tekster: telleren ved blyanten viser antallet, med navn for skjermlesere', await side.evaluate(() => { const l = document.querySelector('#tu-endrede'), n = l.querySelector('.tu-tall').textContent; return Number(n) > 0 && l.querySelector('.innst-tekst').textContent === `Endrede tekster (${n})`; }));
  await side.click('#tu-endrede');
  await side.waitForSelector('.tu-endrede-liste');
  sjekk('Endrede tekster: listen viser endringen', /Utforsk dataene/.test(await tekst(side, '.tu-endrede-liste')));
  await side.click('#tu-kopier-tekster');
  const kopiert = await side.evaluate(() => navigator.clipboard.readText());
  sjekk('Endrede tekster: Kopier alle (JSON)', /"tekst": "Utforsk dataene"/.test(kopiert) && /"fil": "index.html"/.test(kopiert), kopiert.slice(0, 200));
  await bilde(side, 'T32-endrede-tekster', false);
  await side.click('.tu-endrede-liste button');
  await side.waitForFunction(() => document.querySelector('#vb-liste').textContent.trim() === 'Utforsk');
  sjekk('Tilbakestill: originalteksten er tilbake og dokumentet er slettet', ![...lager.keys()].some((k) => k.startsWith('tekster/')));
  await side.keyboard.press('Escape');
  // En tom linje i teksten gir et nytt avsnitt, også etter lagring og for andre.
  await gaa(side, '#/om');
  await side.waitForSelector('#innhold p[data-tu-tekst]', { timeout: 5000 });
  const avsNokkel = await side.evaluate(() => { const p = document.querySelector('#innhold p[data-tu-tekst]'); p.id = p.id || 'tu-test-avsnitt'; return [p.dataset.tuTekst, p.id]; });
  await side.click('#' + avsNokkel[1]);
  await side.waitForSelector('#tu-tekstfelt');
  sjekk('Rediger tekster: hjelpeteksten forklarer tom linje', /tom linje/.test(await tekst(side, '.tu-dialog')));
  // Enter i tekstfeltet gir et nytt avsnitt (som en tom linje i ren tekst).
  await side.focus('#tu-tekstfelt');
  await side.keyboard.press('Control+A');
  await side.keyboard.press('Delete');
  await side.keyboard.type('Første avsnitt fortsetter her.');
  await side.keyboard.press('Enter');
  await side.keyboard.type('Andre avsnitt.');
  await side.click('#tu-lagre-tekst');
  await side.waitForSelector(`[data-tu-ekstra="${avsNokkel[0]}"]`, { timeout: 5000 }).catch(() => {});
  const avs = await side.evaluate((k) => { const p = document.querySelector(`[data-tu-delt="${k}"]`); const q = p && p.nextElementSibling; return p && q ? [p.tagName, p.textContent, q.tagName, q.textContent, q.dataset.tuEkstra, q.className === p.className] : null; }, avsNokkel[0]);
  sjekk('Rediger tekster: tom linje gir et nytt avsnitt med samme stil', avs && avs[0] === 'P' && avs[1] === 'Første avsnitt fortsetter her.' && avs[2] === 'P' && avs[3] === 'Andre avsnitt.' && avs[4] === avsNokkel[0] && avs[5], JSON.stringify(avs));
  const avsDok = lager.get('tekster/' + avsNokkel[0]);
  sjekk('Rediger tekster: avsnittsskillet lagres som to linjeskift', avsDok && avsDok.tekst === 'Første avsnitt fortsetter her.\n\nAndre avsnitt.', JSON.stringify(avsDok));
  await gaa(les, '#/om');
  await les.waitForSelector(`[data-tu-ekstra="${avsNokkel[0]}"]`, { timeout: 5000 }).catch(() => {});
  sjekk('Rediger tekster: andre ser avsnittene', (await les.evaluate((k) => { const q = document.querySelector(`[data-tu-ekstra="${k}"]`); return q && q.textContent; }, avsNokkel[0])) === 'Andre avsnitt.');
  await side.click('#tu-endrede');
  await side.waitForSelector('.tu-endrede-liste');
  await side.click('.tu-endrede-liste button');
  await side.waitForFunction((k) => !document.querySelector(`[data-tu-ekstra="${k}"], [data-tu-delt="${k}"]`), avsNokkel[0], { timeout: 5000 }).catch(() => {});
  sjekk('Tilbakestill: de ekstra avsnittene er borte', !(await finnes(side, `[data-tu-ekstra="${avsNokkel[0]}"]`)) && !lager.has('tekster/' + avsNokkel[0]));
  await side.keyboard.press('Escape');

  // ---------- Rediger tekster: blandet innhold, korte ord, riktekst og sikkerhet ----------
  const tilbakestillEn = async () => {
    await side.click('#tu-endrede');
    await side.waitForSelector('.tu-endrede-liste');
    await side.click('.tu-endrede-liste button');
    await side.waitForFunction(() => ![...document.querySelectorAll('.tu-endrede-liste button')].length || true);
    await side.waitForTimeout(300);
    await side.keyboard.press('Escape');
  };
  const apneRedigering = async (sel) => {
    const id = await side.evaluate((s) => { const e = typeof s === 'string' ? document.querySelector(s) : null; if (!e) return ''; e.id = e.id || 'tu-test-' + Math.random().toString(36).slice(2); return e.id; }, sel);
    if (!id) return false;
    await side.click('#' + id);
    return !!(await side.waitForSelector('#tu-tekstfelt', { timeout: 3000 }).catch(() => null));
  };
  // Et avsnitt på Om-siden med en lenke i (malen fra app.js): teksten kan endres, lenken beholdes.
  await gaa(side, '#/om');
  await side.waitForSelector('#innhold p[data-tu-tekst] a[href="#/roller"]', { timeout: 5000 }).catch(() => {});
  const blandSel = await side.evaluate(() => { const a = [...document.querySelectorAll('#innhold p[data-tu-tekst] a[href="#/roller"]')].find((x) => x.closest('p').dataset.tuTekst.includes('.mal.')); if (!a) return ''; const p = a.closest('p'); p.id = 'tu-test-bland'; return '#tu-test-bland'; });
  sjekk('Rediger tekster: avsnittet med lenke på Om-siden kan redigeres som én tekst (mal med lenke)', !!blandSel);
  const blandNokkel = blandSel ? await side.getAttribute(blandSel, 'data-tu-tekst') : '';
  if (blandSel && await apneRedigering(blandSel)) {
    const iFelt = await side.evaluate(() => { const f = document.querySelector('#tu-tekstfelt'); const a = f.querySelector('a[href="#/roller"]'); return [!!a, a && a.textContent, f.textContent.slice(0, 40)]; });
    sjekk('Rediger tekster: lenken står som lenke i tekstfeltet', iFelt[0] && iFelt[1] === 'Ditt arbeidsområde', JSON.stringify(iFelt));
    await side.evaluate(() => { const f = document.querySelector('#tu-tekstfelt'); const w = document.createTreeWalker(f, NodeFilter.SHOW_TEXT); for (let t = w.nextNode(); t; t = w.nextNode()) if (/\p{L}/u.test(t.nodeValue) && !t.parentElement.closest('.tu-plass, a')) { t.nodeValue = t.nodeValue.replace('lar en', 'hjelper en'); break; } });
    await side.click('#tu-lagre-tekst');
    await side.waitForFunction(() => /^Ditt arbeidsområde hjelper en/.test(document.querySelector('#tu-test-bland, [data-tu-delt]') ? (document.querySelector('#tu-test-bland') || {}).textContent || '' : ''), null, { timeout: 5000 }).catch(() => {});
    const etter = await side.evaluate(() => { const p = document.querySelector('#tu-test-bland'); const a = p && p.querySelector('a'); return p ? [p.textContent.slice(0, 40), a && a.getAttribute('href'), a && a.textContent, p.tagName] : null; });
    sjekk('Rediger tekster: endret avsnitt med lenke vises med ny tekst og lenken er beholdt', !!etter && /^Ditt arbeidsområde hjelper en/.test(etter[0]) && etter[1] === '#/roller' && etter[2] === 'Ditt arbeidsområde', JSON.stringify(etter));
    const blandDok = lager.get('tekster/' + blandNokkel);
    sjekk('Rediger tekster: avsnittet med lenke lagres som riktekst med originalen', !!blandDok && blandDok.format === 'html' && /<a href="#\/roller">Ditt arbeidsområde<\/a>/.test(blandDok.tekst) && !!blandDok.original, JSON.stringify(blandDok).slice(0, 300));
    await gaa(les, '#/om');
    await les.waitForFunction(() => [...document.querySelectorAll('#innhold p')].some((p) => /^Ditt arbeidsområde hjelper en/.test(p.textContent)), null, { timeout: 5000 }).catch(() => {});
    sjekk('Rediger tekster: andre ser avsnittet med lenken', await les.evaluate(() => [...document.querySelectorAll('#innhold p')].some((p) => /^Ditt arbeidsområde hjelper en/.test(p.textContent) && p.querySelector('a[href="#/roller"]'))));
    await tilbakestillEn();
    await side.waitForFunction(() => /^Ditt arbeidsområde lar en/.test((document.querySelector('#tu-test-bland') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    sjekk('Tilbakestill: avsnittet med lenke er som før', /^Ditt arbeidsområde lar en/.test(await tekst(side, '#tu-test-bland')) && !lager.has('tekster/' + blandNokkel));
  }
  // Korte ord i kjeden på Om-siden («Tilgang», «Tjenesteeier»)
  const kjedeEiere = await side.evaluate(() => { const k = document.querySelector('.kjede'); const ut = {}; if (!k) return ut; const w = document.createTreeWalker(k, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue.trim()) ut[n.nodeValue.trim()] = window.__tuTekster.eier(n); return ut; });
  sjekk('Rediger tekster: alle ordene i kjeden (også «Tilgang» og «Tjenesteeier») kan redigeres', ['Fullmaktsområde', 'Tilgangspakke', 'Tilgang', 'Tjeneste', 'Tjenesteeier'].every((t) => kjedeEiere[t] && kjedeEiere[t] !== 'plass'), JSON.stringify(kjedeEiere));
  const tilgSel = await side.evaluate(() => { const s = [...document.querySelectorAll('.kjede [data-tu-tekst]')].find((e) => e.textContent.trim() === 'Tilgang'); if (!s) return ''; s.id = 'tu-test-tilgang'; return '#tu-test-tilgang'; });
  if (tilgSel && await apneRedigering(tilgSel)) {
    sjekk('Rediger tekster: «Tilgang» åpnes med teksten «Tilgang»', (await feltTekst(side)) === 'Tilgang', await feltTekst(side));
    await side.fill('#tu-tekstfelt', 'Tilgangen');
    await side.click('#tu-lagre-tekst');
    await side.waitForFunction(() => [...document.querySelectorAll('.kjede *')].some((e) => e.textContent.trim() === 'Tilgangen'), null, { timeout: 5000 }).catch(() => {});
    const kj = await side.evaluate(() => [...document.querySelectorAll('.kjede span')].map((e) => e.textContent.trim()).filter((t) => /^Tilgang|^Tjeneste/.test(t)));
    sjekk('Rediger tekster: «Tilgang» i kjeden kan endres uten å endre «Tilgangspakke»', kj.includes('Tilgangen') && kj.some((t) => /^Tilgangspakke/.test(t)) && !kj.includes('Tilgang'), JSON.stringify(kj));
    await tilbakestillEn();
    await side.waitForFunction(() => [...document.querySelectorAll('.kjede span')].some((e) => e.textContent.trim() === 'Tilgang'), null, { timeout: 5000 }).catch(() => {});
    sjekk('Tilbakestill: «Tilgang» er tilbake', await side.evaluate(() => [...document.querySelectorAll('.kjede span')].some((e) => e.textContent.trim() === 'Tilgang')));
  } else sjekk('Rediger tekster: «Tilgang» i kjeden kan åpnes for redigering', false);
  // Riktekst: fet, kursiv, punktliste og lenke med verktøylinjen
  const rikSel = await side.evaluate(() => { const p = document.querySelector('#innhold p[data-tu-tekst]:not([data-tu-tekst*=".mal."])'); if (!p) return ''; p.id = p.id || 'tu-test-rik'; return '#' + p.id; });
  const rikNokkel = rikSel ? await side.getAttribute(rikSel, 'data-tu-tekst') : '';
  if (rikSel && await apneRedigering(rikSel)) {
    sjekk('Rediger tekster: verktøylinjen har Fet, Kursiv, Lenke og Punktliste', await side.evaluate(() => ['#tu-fet', '#tu-kursiv', '#tu-lenke', '#tu-punktliste'].every((s) => !!document.querySelector(s))));
    await side.focus('#tu-tekstfelt');
    await side.keyboard.press('Control+A');
    await side.keyboard.press('Delete');
    await side.keyboard.type('Fet tekst');
    await side.keyboard.press('Shift+Home');
    await side.click('#tu-fet');
    await side.keyboard.press('End');
    await side.click('#tu-fet');
    await side.keyboard.type(' og ');
    await side.keyboard.type('kursiv');
    for (let i = 0; i < 'kursiv'.length; i++) await side.keyboard.press('Shift+ArrowLeft');
    await side.click('#tu-kursiv');
    await side.keyboard.press('End');
    await side.click('#tu-kursiv');
    await side.keyboard.type('.');
    await side.keyboard.press('Enter');
    await side.click('#tu-punktliste');
    await side.keyboard.type('Punkt én');
    await side.keyboard.press('Enter');
    await side.keyboard.type('Punkt to');
    await side.keyboard.press('Enter');
    await side.keyboard.press('Enter');
    await side.keyboard.type('Les mer hos Altinn');
    for (let i = 0; i < 'Altinn'.length; i++) await side.keyboard.press('Shift+ArrowLeft');
    await side.click('#tu-lenke');
    await side.waitForSelector('#tu-lenke-adresse', { state: 'visible', timeout: 3000 }).catch(() => {});
    await side.fill('#tu-lenke-adresse', 'https://www.altinn.no/');
    await side.click('#tu-sett-lenke');
    const feltHtml = await side.$eval('#tu-tekstfelt', (f) => f.innerHTML);
    await bilde(side, 'T33-riktekst', false);
    await side.click('#tu-lagre-tekst');
    await side.waitForSelector(`[data-tu-ekstra="${rikNokkel}"]`, { timeout: 5000 }).catch(() => {});
    const rik = await side.evaluate((k) => {
      const deler = [...document.querySelectorAll(`[data-tu-delt="${k}"], [data-tu-ekstra="${k}"]`)];
      const html = deler.map((d) => d.outerHTML).join('');
      const a = deler.map((d) => d.querySelector('a') || (d.tagName === 'A' ? d : null)).find(Boolean);
      return { tags: deler.map((d) => d.tagName), fet: deler.some((d) => [...d.querySelectorAll('strong')].some((s) => s.textContent === 'Fet tekst')), kursiv: deler.some((d) => [...d.querySelectorAll('em')].some((s) => s.textContent === 'kursiv')),
        li: deler.flatMap((d) => [...d.querySelectorAll('li')].map((l) => l.textContent)), a: a ? [a.getAttribute('href'), a.getAttribute('rel'), a.getAttribute('target'), a.textContent] : null, html: html.slice(0, 600) };
    }, rikNokkel);
    sjekk('Riktekst: fet og kursiv lagres og vises', rik.fet && rik.kursiv, JSON.stringify(rik) + ' felt: ' + feltHtml.slice(0, 300));
    sjekk('Riktekst: punktlisten lagres og vises', JSON.stringify(rik.li) === '["Punkt én","Punkt to"]' && rik.tags.includes('UL'), JSON.stringify(rik));
    sjekk('Riktekst: lenken lagres og vises med rel og target satt av koden', !!rik.a && rik.a[0] === 'https://www.altinn.no/' && /noopener/.test(rik.a[1] || '') && rik.a[2] === '_blank' && rik.a[3] === 'Altinn', JSON.stringify(rik.a));
    const rikDok = lager.get('tekster/' + rikNokkel);
    sjekk('Riktekst: lagret som format html med bare tillatte merker', !!rikDok && rikDok.format === 'html' && /<strong>Fet tekst<\/strong>/.test(rikDok.tekst) && /<em>kursiv<\/em>/.test(rikDok.tekst) && /<ul><li>Punkt én<\/li><li>Punkt to<\/li><\/ul>/.test(rikDok.tekst)
      && !/<(?!\/?(p|strong|em|a|ul|ol|li|br)[\s>])/.test(rikDok.tekst), JSON.stringify(rikDok).slice(0, 400));
    await gaa(les, '#/om');
    await les.waitForSelector(`[data-tu-ekstra="${rikNokkel}"]`, { timeout: 5000 }).catch(() => {});
    sjekk('Riktekst: andre ser fet, kursiv, liste og lenke', await les.evaluate((k) => { const d = [...document.querySelectorAll(`[data-tu-delt="${k}"], [data-tu-ekstra="${k}"]`)]; return d.some((x) => x.querySelector('strong')) && d.some((x) => x.querySelector('em')) && d.some((x) => x.tagName === 'UL') && d.some((x) => x.querySelector('a[href="https://www.altinn.no/"]')); }, rikNokkel));
    await side.click('#tu-endrede');
    await side.waitForSelector('.tu-endrede-liste');
    const listeTekst = await tekst(side, '.tu-endrede-liste');
    sjekk('Endrede tekster: riktekst vises som tekst (uten merker) i listen', /Fet tekst og kursiv/.test(listeTekst) && !/<strong>/.test(listeTekst), listeTekst.slice(0, 200));
    await side.click('#tu-kopier-tekster');
    const rikKopi = JSON.parse(await side.evaluate(() => navigator.clipboard.readText()) || '{}');
    const rikPost = Object.values(rikKopi).find((x) => x && x.format === 'html') || (Array.isArray(rikKopi) ? rikKopi.find((x) => x.format === 'html') : null);
    sjekk('Endrede tekster: eksporten har riktekst med format og original', !!rikPost && /<strong>Fet tekst<\/strong>/.test(rikPost.tekst) && 'original' in rikPost, JSON.stringify(rikKopi).slice(0, 300));
    await side.click('.tu-endrede-liste button');
    await side.waitForTimeout(300);
    await side.keyboard.press('Escape');
    await side.waitForFunction((k) => !document.querySelector(`[data-tu-ekstra="${k}"]`), rikNokkel, { timeout: 5000 }).catch(() => {});
    sjekk('Tilbakestill: rikteksten er borte', !(await finnes(side, `[data-tu-ekstra="${rikNokkel}"]`)) && !lager.has('tekster/' + rikNokkel));
  } else sjekk('Riktekst: et avsnitt på Om-siden kan åpnes', false);
  // XSS ved lagring: farlig innhold i tekstfeltet fjernes før det lagres
  if (rikSel && await apneRedigering(rikSel)) {
    await side.evaluate(() => {
      const f = document.querySelector('#tu-tekstfelt');
      f.innerHTML = '<p>Trygg <script>window.__xss = 1<\/script><b onmouseover="window.__xss = 2">fet</b> <a href="javascript:window.__xss = 3">lenke</a> <span style="color:red">rød</span> <a href="https://www.altinn.no/" onclick="window.__xss = 4" target="_self" rel="opener">altinn</a></p>';
    });
    await side.click('#tu-lagre-tekst');
    await side.waitForTimeout(500);
    const xDok = lager.get('tekster/' + rikNokkel);
    const xt = xDok ? xDok.tekst : '';
    sjekk('Sikkerhet ved lagring: script, on*-attributter, javascript:-lenker og style fjernes', !!xDok && /Trygg/.test(xt) && /lenke/.test(xt) && /rød/.test(xt) && !/script|onmouseover|onclick|javascript:|style=|__xss|opener"/.test(xt), xt);
    sjekk('Sikkerhet ved lagring: tillatt lenke beholdes med rel og target fra koden', /<a href="https:\/\/www\.altinn\.no\/"[^>]*>altinn<\/a>/.test(xt) || /<a href="https:\/\/www\.altinn\.no\/">altinn<\/a>/.test(xt), xt);
    await tilbakestillEn();
  }
  // XSS ved visning: et dokument som er lagret utenom redigeringen (rett i db), vises renset
  if (rikNokkel) {
    await side.evaluate(async (k) => {
      const db = await window.claude.use('db');
      await db.doc('tekster/' + k).set({ tekst: '<p>Farlig <img src="x" onerror="window.__xss = 5"><script>window.__xss = 6<\/script><a href="javascript:window.__xss = 7">klikk</a> <span style="background:url(javascript:alert(1))" onclick="window.__xss = 8">stil</span><iframe src="https://example.com"></iframe><svg onload="window.__xss = 9"></svg></p>', format: 'html', original: '', endret: new Date().toISOString(), av: 'x' });
    }, rikNokkel);
    for (const s of [side, les]) {
      await gaa(s, '#/');
      await gaa(s, '#/om');
      await s.waitForFunction(() => [...document.querySelectorAll('#innhold p')].some((p) => /^Farlig/.test(p.textContent)), null, { timeout: 5000 }).catch(() => {});
      const vist = await s.evaluate(() => {
        const p = [...document.querySelectorAll('#innhold p')].find((x) => /^Farlig/.test(x.textContent));
        if (!p) return null;
        const alle = [p, ...p.querySelectorAll('*')];
        return { tekst: p.textContent, farlig: alle.filter((e) => /^(IMG|SCRIPT|IFRAME|SVG|STYLE)$/i.test(e.tagName) || [...e.attributes].some((a) => /^on/i.test(a.name) || a.name === 'style' || /javascript:/i.test(a.value))).map((e) => e.tagName), xss: window.__xss };
      });
      sjekk(`Sikkerhet ved visning (${s === side ? 'eier' : 'leser'}): farlige merker og attributter vises ikke og kjøres ikke`, !!vist && /Farlig/.test(vist.tekst) && /klikk/.test(vist.tekst) && !vist.farlig.length && vist.xss === undefined, JSON.stringify(vist));
    }
    await side.evaluate(async (k) => { const db = await window.claude.use('db'); await db.doc('tekster/' + k).delete(); }, rikNokkel);
    // Gamle verdier i ren tekst (fra før riktekst): avsnitt med tom linje, og tegn som < og > vises som tekst
    await side.evaluate(async (k) => {
      const db = await window.claude.use('db');
      await db.doc('tekster/' + k).set({ tekst: 'Gammel tekst med <b>ikke fet</b> & mer.\n\nAndre gamle avsnitt.', endret: new Date().toISOString(), av: 'x' });
    }, rikNokkel);
    await gaa(side, '#/');
    await gaa(side, '#/om');
    await side.waitForSelector(`[data-tu-ekstra="${rikNokkel}"]`, { timeout: 5000 }).catch(() => {});
    const gammel = await side.evaluate((k) => { const p = document.querySelector(`[data-tu-delt="${k}"]`); const q = p && p.nextElementSibling; return p && q ? [p.tagName, p.textContent, !!p.querySelector('b, strong'), q.tagName, q.textContent] : null; }, rikNokkel);
    sjekk('Gamle verdier i ren tekst vises som før (avsnitt, og <b> vises som tekst)', !!gammel && gammel[0] === 'P' && gammel[1] === 'Gammel tekst med <b>ikke fet</b> & mer.' && !gammel[2] && gammel[3] === 'P' && gammel[4] === 'Andre gamle avsnitt.', JSON.stringify(gammel));
    await side.evaluate(async (k) => { const db = await window.claude.use('db'); await db.doc('tekster/' + k).delete(); }, rikNokkel);
    await gaa(side, '#/');
  }
  // ---------- Rediger tekster: kontrollfunnene (data fra Altinn, mellomrom, nøkler, ytelse) ----------
  const eierAv = (s, sel) => s.evaluate((sel) => {
    const ut = [];
    for (const e of document.querySelectorAll(sel)) { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/\p{L}/u.test(n.nodeValue)) ut.push([n.nodeValue.trim().slice(0, 60), window.__tuTekster.eier(n)]); }
    return ut;
  }, sel);
  const redigerbare = (liste) => liste.filter(([, e]) => e && e !== 'plass');
  // Navn og beskrivelser fra Altinn kan ikke redigeres (en kort mal som «… til …» eller «… og …» skal ikke treffe dem)
  await gaa(side, '#/tjenester');
  // (titlene, og id-ene under; resten av linjen under, f.eks. «Gjelder for: …» og «4 pakker», er tekst i grensesnittet)
  const tjRader = [...await eierAv(side, '#innhold .rad-tittel'), ...(await eierAv(side, '#innhold .rad-under')).filter(([t]) => /^[a-z0-9]+(?:[_-][a-z0-9]+)+$/.test(t))];
  sjekk('Altinn-data: navn og id-er i tjenestelisten kan ikke redigeres', tjRader.length > 100 && redigerbare(tjRader).length === 0, JSON.stringify(redigerbare(tjRader).slice(0, 5)));
  const tjKlikk = await side.evaluate(() => { const e = [...document.querySelectorAll('#innhold .rad-tittel')].find((x) => /arbeidsmarkedstiltak/.test(x.textContent)); if (!e) return 'mangler'; e.click(); return document.querySelector('#tu-tekstfelt') ? 'dialog' : 'ingen dialog'; });
  sjekk('Altinn-data: klikk på «… arbeidsmarkedstiltak» i tjenestelisten åpner ikke redigering', tjKlikk !== 'dialog', tjKlikk);
  if (tjKlikk === 'dialog') await side.keyboard.press('Escape');
  await gaa(side, '#/tjeneste/nav_syfo_dialog');
  const tjSide = await eierAv(side, '#innhold h1, #innhold .ingress');
  sjekk('Altinn-data: tittel og ingress på tjenestesiden kan ikke redigeres', tjSide.length > 0 && redigerbare(tjSide).length === 0, JSON.stringify(redigerbare(tjSide).slice(0, 5)));
  await gaa(side, '#/pakke/ansettelsesforhold');
  const pkSide = await eierAv(side, '#innhold h1, #innhold .ingress');
  sjekk('Altinn-data: navn og beskrivelse på pakkesiden kan ikke redigeres', pkSide.length > 0 && redigerbare(pkSide).length === 0, JSON.stringify(redigerbare(pkSide).slice(0, 5)));
  await gaa(side, '#/pakker');
  const pkListe = await eierAv(side, '#innhold .rad-tittel');
  sjekk('Altinn-data: pakkenavnene i pakkelisten kan ikke redigeres (f.eks. «Møbler og annen industri»)', pkListe.length > 50 && redigerbare(pkListe).length === 0, JSON.stringify(redigerbare(pkListe).slice(0, 5)));
  // Mellomrommene rundt utheving, kode og lenker er med i teksten som redigeres (og blir ikke borte når den lagres)
  await gaa(side, '#/om');
  const mellomSel = await side.evaluate(() => { const p = [...document.querySelectorAll('#innhold p[data-tu-tekst]')].find((x) => /^En enkelttilgang \(enkeltrettighet\)/.test(x.textContent.trim()) && x.querySelector('strong, em, code')); if (!p) return ''; p.id = 'tu-test-mellom'; return '#tu-test-mellom'; });
  const mellomFor = mellomSel ? (await tekst(side, mellomSel)).replace(/\s+/g, ' ').trim() : '';
  if (mellomSel && await apneRedigering(mellomSel)) {
    const orig = await side.evaluate(() => document.querySelector('.tu-original').textContent.replace(/\s+/g, ' ').trim());
    sjekk('Rediger tekster: originalen i dialogen har mellomrommene rundt uthevingen («En enkelttilgang (enkeltrettighet)»)', orig === mellomFor, orig.slice(0, 80) + ' ≠ ' + mellomFor.slice(0, 80));
    await side.evaluate(() => { const w = document.createTreeWalker(document.querySelector('#tu-tekstfelt'), NodeFilter.SHOW_TEXT); for (let t = w.nextNode(); t; t = w.nextNode()) if (t.nodeValue.includes('bestemt')) { t.nodeValue = t.nodeValue.replace('bestemt', 'BESTEMT'); break; } });
    await side.click('#tu-lagre-tekst');
    await side.waitForFunction(() => /BESTEMT/.test((document.querySelector('#tu-test-mellom') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    const mellomEtter = (await tekst(side, mellomSel)).replace(/\s+/g, ' ').trim();
    sjekk('Rediger tekster: lagret avsnitt beholder mellomrommene rundt utheving og kode', mellomEtter === mellomFor.replace('bestemt', 'BESTEMT'), mellomEtter.slice(0, 120));
    await tilbakestillEn();
  } else sjekk('Rediger tekster: avsnittet «En enkelttilgang (enkeltrettighet) …» kan åpnes', false, mellomSel);
  // Samme nøkkel brukes ikke for ulike steder: «Tjenesteeier» i kjeden er ikke etiketten på eiersiden
  const kjedeEierNokkel = await side.evaluate(() => { const s = [...document.querySelectorAll('.kjede [data-tu-tekst]')].find((e) => e.textContent.trim() === 'Tjenesteeier'); if (!s) return ''; s.id = 'tu-test-tjeier'; return s.dataset.tuTekst; });
  if (kjedeEierNokkel && await apneRedigering('#tu-test-tjeier')) {
    await side.fill('#tu-tekstfelt', 'EIER-ENDRET');
    await side.click('#tu-lagre-tekst');
    await side.waitForTimeout(400);
    await gaa(side, '#/eier/arbeids-og-velferdsetaten-nav');
    const etikett = await side.evaluate(() => [...document.querySelectorAll('#innhold .etikett')].map((e) => e.textContent.trim()).join(' | '));
    sjekk('Rediger tekster: endret «Tjenesteeier» i kjeden endrer ikke etiketten på eiersiden', /Tjenesteeier/.test(etikett) && !/EIER-ENDRET/.test(etikett), etikett);
    await tilbakestillEn();
  } else sjekk('Rediger tekster: «Tjenesteeier» i kjeden kan åpnes', false, kjedeEierNokkel);
  // {{0}} som er skrevet i teksten, er tekst (ikke en plassholder)
  await gaa(side, '#/om');
  const krollSel = await side.evaluate(() => { const p = document.querySelector('#innhold p[data-tu-tekst]:not([data-tu-tekst*=".mal."])'); if (!p) return ''; p.id = p.id || 'tu-test-kroll'; return '#' + p.id; });
  if (krollSel && await apneRedigering(krollSel)) {
    await side.fill('#tu-tekstfelt', 'Tekst med {{0}} i.');
    await side.click('#tu-lagre-tekst');
    await side.waitForTimeout(500);
    const vist = (await tekst(side, krollSel)).replace(/\u2060/g, '');
    sjekk('Rediger tekster: «{{0}}» skrevet i teksten vises som tekst', vist === 'Tekst med {{0}} i.', vist);
    await tilbakestillEn();
  }
  // En lagret tekst med en nøkkel som ikke lenger finnes i koden, blir ikke borte: den står i listen og i eksporten
  await side.evaluate(async () => { const db = await window.claude.use('db'); await db.doc('tekster/app.mal.0000000000').set({ tekst: 'Foreldreløs tekst', endret: new Date().toISOString(), av: 'x' }); });
  await side.waitForTimeout(300);
  await side.click('#tu-endrede');
  await side.waitForSelector('.tu-endrede-liste');
  const ukjentListe = await tekst(side, '.tu-endrede-liste');
  await side.evaluate(() => { window.__kopiert = ''; navigator.clipboard.writeText = async (t) => { window.__kopiert = t; }; });
  await side.click('#tu-kopier-tekster');
  await side.waitForTimeout(200);
  const ukjentJson = JSON.parse((await side.evaluate(() => window.__kopiert)) || '{}');
  sjekk('Endrede tekster: en tekst med ukjent nøkkel står i listen og i JSON-en (merket ukjent)', /Foreldreløs tekst/.test(ukjentListe) && /Finnes ikke lenger i koden/.test(ukjentListe) && !!ukjentJson['app.mal.0000000000'] && ukjentJson['app.mal.0000000000'].ukjent === true, ukjentListe.slice(0, 200));
  await side.keyboard.press('Escape');
  await side.evaluate(async () => { const db = await window.claude.use('db'); await db.doc('tekster/app.mal.0000000000').delete(); });
  {
    // Etikettlinjen over sidetitlene er en egen variant: en endring av ordet «Virksomhet» et annet sted endrer den ikke.
    const settTekst = (k, tekst) => side.evaluate(async ([k, tekst]) => { const db = await window.claude.use('db'); const d = db.doc('tekster/' + k); if (tekst === null) await d.delete(); else await d.set({ tekst, endret: new Date().toISOString(), av: 'x' }); }, [k, tekst]);
    const nokkelTil = (tekst) => Object.entries(nokler).filter(([, v]) => v.tekst === tekst && !/^roller/.test(v.fil || '')).map(([k]) => k);
    const nokler = await side.evaluate(async () => { const m = await import('./assets/navigator-tekster.js'); return m.TEKSTER; });
    const nVirk = nokkelTil('Virksomhet')[0], nEnk = nokkelTil('Enkelttilgang: kan delegeres som enkelttilgang.')[0];
    await gaa(side, '#/pakke/a-ordning');
    const etikett = () => side.evaluate(() => document.querySelector('#innhold .etikett').textContent);
    const etNokkel = await side.evaluate(() => [...document.querySelectorAll('#innhold .etikett [data-tu-tekst]')].map((e) => [e.textContent.trim(), e.dataset.tuTekst]).find((x) => x[0] === 'Virksomhet'));
    const et0 = await etikett();
    await settTekst(nVirk, 'Bedrift'); await side.waitForTimeout(500);
    const et1 = await etikett();
    await settTekst(nVirk, null);
    await settTekst(nVirk + '@etikett', 'Foretak'); await side.waitForTimeout(500);
    const et2 = await etikett();
    await settTekst(nVirk + '@etikett', null); await side.waitForTimeout(500);
    const et3 = await etikett();
    sjekk('Rediger tekster: etikettlinjen er en egen tekst (nøkkel@etikett) og endres ikke av det samme ordet andre steder', !!nVirk && !!etNokkel && etNokkel[1] === nVirk + '@etikett' && et0 === 'Tilgangspakke · Virksomhet' && et1 === et0 && et2 === 'Tilgangspakke · Foretak' && et3 === et0, JSON.stringify([nVirk, etNokkel, et0, et1, et2, et3]));
    // Et ikon med forklaringsboble: endres forklaringen, får også navnet for skjermlesere den nye teksten.
    const enkNavn = () => side.evaluate(() => [...new Set([...document.querySelectorAll('#innhold .enk-ikon')].map((e) => e.getAttribute('aria-label')))].join('|'));
    const en0 = await enkNavn();
    await settTekst(nEnk, 'Kan gis som enkelttilgang.'); await side.waitForTimeout(500);
    const en1 = await enkNavn();
    await settTekst(nEnk, null); await side.waitForTimeout(500);
    const en2 = await enkNavn();
    sjekk('Rediger tekster: endret forklaring i boblen gir også nytt navn på ikonet for skjermlesere, og tilbakestilling gir det gamle', en0 === 'Enkelttilgang: kan delegeres som enkelttilgang.' && en1 === 'Kan gis som enkelttilgang.' && en2 === en0, JSON.stringify([nEnk, en0, en1, en2]));
  }
  // Nøkkelen til en mal for et element endres ikke når noe annet i samme streng endres
  const nokler = JSON.parse(execFileSync('python3', ['-c', `
import sys, json
sys.dont_write_bytecode = True
sys.path.insert(0, ${JSON.stringify(__dirname)})
import tekstmaler
def k(s):
    return sorted(m['k'] for m in tekstmaler.maler([('app', 'assets/app.js', s)]) if m['r'] == 'p')
a = k("const x = \`<div><p>Se <a href=\\"#/om\\">siden</a> for mer.</p><span>\${n} ting</span></div>\`;")
b = k("const x = \`<div><p>Se <a href=\\"#/om\\">siden</a> for mer.</p><span>\${n} andre ting</span></div>\`;")
print(json.dumps([a, b]))
`], { encoding: 'utf8' }));
  sjekk('Rediger tekster: nøkkelen til et avsnitt er den samme når noe annet i strengen endres', nokler[0].length === 1 && JSON.stringify(nokler[0]) === JSON.stringify(nokler[1]), JSON.stringify(nokler));
  // Av og på igjen etterlater ingen spor i siden (heller ikke tomme class-attributter)
  await side.click('#tu-rediger');
  await gaa(side, '#/om');
  const forHtml = await side.evaluate(() => document.querySelector('#innhold').outerHTML);
  await side.click('#tu-rediger');
  await side.waitForTimeout(300);
  await side.click('#tu-rediger');
  await side.waitForTimeout(300);
  const etterHtml = await side.evaluate(() => document.querySelector('#innhold').outerHTML);
  sjekk('Rediger tekster: på og av igjen etterlater ingen spor på Om-siden (ingen tomme class="")', forHtml === etterHtml, (() => { let i = 0; while (i < forHtml.length && forHtml[i] === etterHtml[i]) i++; return forHtml.slice(Math.max(0, i - 80), i + 80) + ' ≠ ' + etterHtml.slice(Math.max(0, i - 80), i + 80); })());
  await side.click('#tu-rediger');
  // Ytelse: med én endret tekst går store sider fort for den som leser, og bryteren går fort for eieren
  const forsideNokkel = await side.evaluate(() => { const e = document.querySelector('[data-tu-tekst^="index."]'); return e ? e.dataset.tuTekst : ''; });
  await side.click('#tu-rediger'); // av
  await side.evaluate(async (k) => { const db = await window.claude.use('db'); await db.doc('tekster/' + k).set({ tekst: 'Endret for ytelsestesten', endret: new Date().toISOString(), av: 'x' }); }, forsideNokkel);
  for (const hash of ['#/tjenester', '#/enkelttilganger']) {
    await gaa(les, '#/');
    const t0 = Date.now();
    await gaa(les, hash);
    await les.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
    const ms = Date.now() - t0;
    sjekk(`Ytelse: ${hash} med én endret tekst åpnes raskt for den som leser (${ms} ms < 3000 ms)`, ms < 3000, String(ms));
  }
  await gaa(side, '#/tjenester');
  const tPaa = Date.now();
  await side.click('#tu-rediger');
  await side.evaluate(() => 1);
  const msPaa = Date.now() - tPaa;
  const tAv = Date.now();
  await side.click('#tu-rediger');
  await side.evaluate(() => 1);
  const msAv = Date.now() - tAv;
  sjekk(`Ytelse: «Rediger tekster» på og av på #/tjenester (${msPaa} ms og ${msAv} ms, under 8000 ms)`, msPaa < 8000 && msAv < 8000, `${msPaa} ${msAv}`);
  await side.evaluate(async (k) => { const db = await window.claude.use('db'); await db.doc('tekster/' + k).delete(); }, forsideNokkel);
  await side.click('#tu-rediger');
  // Kartleggingen: alle synlige tekster i grensesnittet kan redigeres (unntatt data fra Altinn, brukernes tekst, translate="no",
  // kode og UNNTAK i kartlegg-tekster.js), og ingen tekst fra Altinn kan redigeres
  const kartFunn = await kartlegg(side, gaa, UT);
  const ikkeRedigerbare = kartFunn.filter((f) => !f.data);
  const dataRedigerbar = kartFunn.filter((f) => f.data);
  sjekk('Kartlegging: alle synlige tekster i grensesnittet kan redigeres på alle rutene', ikkeRedigerbare.length === 0, ikkeRedigerbare.slice(0, 12).map((f) => `${f.rute}: «${f.tekst.slice(0, 60)}» (${f.sti.split(' > ').slice(-2).join(' > ')})`).join(' | '));
  sjekk('Kartlegging: ingen navn, id-er eller beskrivelser fra Altinn kan redigeres på noen rute', dataRedigerbar.length === 0, dataRedigerbar.slice(0, 12).map((f) => `${f.rute}: «${f.tekst.slice(0, 60)}» (${f.nokkel})`).join(' | '));
  await gaa(side, '#/');
  await side.click('#tu-rediger');
  sjekk('Rediger tekster: av igjen', await side.getAttribute('#tu-rediger', 'aria-pressed') === 'false' && !(await finnes(side, '[data-tu-tekst]')));

  // ---------- tema ----------
  for (const tema of ['kartotek', 'kontrollrom', 'petrol']) {
    await side.click('#innst-knapp');
    await side.evaluate((t) => document.querySelector(`#innst-panel input[name="tema"][value="${t}"]`).click(), tema);
    await side.keyboard.press('Escape');
    await side.waitForTimeout(100);
    sjekk(`tema ${tema}`, (await side.evaluate(() => document.documentElement.dataset.tema || 'petrol')) === tema);
    if (tema === 'kontrollrom') { await gaa(side, `#/roller/${aid}`); await bilde(side, 'T33-tema-kontrollrom', false); }
  }

  // ---------- mobil ----------
  const kM = await nyKontekst({ id: 'user_mobil_00d4', eier: false }, { width: 390, height: 844 });
  const mob = lytt(await kM.newPage(), 'mobil');
  for (const [navn, h] of [['Utforsk', '#/'], ['Roller', '#/roller'], ['Opprett eller åpne', '#/roller/logg-inn'], ['Om', '#/om']]) {
    await mob.goto(BASIS + '/' + h);
    await klar(mob);
    const bredde = await mob.evaluate(() => document.documentElement.scrollWidth);
    sjekk(`mobil 390 px: ${navn} uten vannrett rulling`, bredde <= 391, String(bredde));
  }
  await mob.goto(BASIS + '/#/roller/logg-inn');
  await klar(mob);
  await mob.fill('#r-kode', nyKode);
  await mob.click('#r-apne-kode');
  await mob.waitForFunction((a) => location.hash === '#/roller/delt/' + a, aid, { timeout: 15000 });
  await klar(mob);
  sjekk('mobil 390 px: lesevisning uten vannrett rulling', (await mob.evaluate(() => document.documentElement.scrollWidth)) <= 391);
  await bilde(mob, 'T40-mobil-lesevisning');
  await mob.goto(BASIS + '/#/');
  await klar(mob);
  await bilde(mob, 'T41-mobil-utforsk', false);
  await kM.close();

  // ---------- mobil og smalt vindu som eier: redigeringen er skjult på mobil og ligger ikke oppå navnet ellers ----------
  for (const bredde of [700, 390, 360]) {
    const kE = await nyKontekst({ id: EIER, eier: true }, { width: bredde, height: 800 });
    const me = lytt(await kE.newPage(), 'mobil-eier');
    await me.goto(BASIS + '/#/');
    await klar(me);
    await me.waitForSelector('#tu-rediger:not([hidden])', { state: 'attached', timeout: 20000 });
    if (bredde < 600) {
      await me.evaluate(() => { document.querySelector('#tu-endrede').hidden = false; });
      sjekk(`mobil ${bredde} px som eier: verken «Rediger tekster» eller «Endrede tekster» vises`, !(await me.isVisible('#tu-rediger')) && !(await me.isVisible('#tu-endrede')));
    } else sjekk(`${bredde} px som eier: «Rediger tekster» er en blyant med navn`, await me.isVisible('#tu-rediger') && await me.evaluate(() => { const b = document.querySelector('#tu-rediger'); return !!b.querySelector('svg.kloss') && b.textContent.trim() === 'Rediger tekster'; }));
    sjekk(`${bredde} px som eier: søkefeltet står nederst i toppfeltet`, await me.evaluate(() => { const y = (e) => document.querySelector(e).getBoundingClientRect(); return y('.topp .sok').top >= y('.topp .verktoy').bottom; }));
    const overlapp = await me.evaluate(() => {
      const b = document.querySelector('#tu-rediger').getBoundingClientRect();
      return ['.merke-navn', '.merke-beta', '.merke-logo'].filter((s) => {
        const r = document.querySelector(s).getBoundingClientRect();
        return r.width && b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top;
      });
    });
    sjekk(`${bredde} px som eier: «Rediger tekster» overlapper ikke navn, merke eller undertittel`, overlapp.length === 0, overlapp.join(', '));
    sjekk(`mobil ${bredde} px som eier: uten vannrett rulling`, (await me.evaluate(() => document.documentElement.scrollWidth)) <= bredde + 1);
    if (bredde === 390) await bilde(me, 'T43-mobil-eier', false);
    await kE.close();
  }

  // ---------- uten lagring ----------
  const kU = await nyKontekst({ ingen: true });
  const uten = lytt(await kU.newPage(), 'uten-lagring');
  await uten.goto(BASIS + '/#/roller');
  await uten.waitForSelector('#r-ingen-lagring', { timeout: 20000 });
  sjekk('uten lagring: «Lagring er ikke tilgjengelig her»', /Lagring er ikke tilgjengelig her/.test(await tekst(uten, '#innhold h1')));
  sjekk('uten lagring: «Rediger tekster» vises ikke', !(await uten.isVisible('#tu-rediger')));
  sjekk('uten lagring: «Prøv eksempelarbeidsområdet» vises', /Prøv eksempelarbeidsområdet/.test(await tekst(uten, '#r-prov-eksempel-uten')));
  await uten.click('#r-prov-eksempel-uten');
  await uten.waitForFunction(() => location.hash === '#/roller/eksempel');
  await klar(uten);
  sjekk('uten lagring: eksemplet åpnes med Rektorer og varselet', /Rektorer/.test(await tekst(uten, '[data-rolle]')) && await finnes(uten, '#tu-eksempel-varsel'), await tekst(uten, '#innhold'));
  await bilde(uten, 'T42-uten-lagring', false);
  await gaa(uten, '#/');
  await uten.waitForSelector('#mm-antall:not([hidden])', { timeout: 20000 });
  await uten.click('#mm-knapp');
  await uten.waitForSelector('#mm-panel:not([hidden]) .mm-omr');
  sjekk('uten lagring: resten av tilganger.no virker (megamenyen med områdene)', (await uten.$$eval('#mm-panel .mm-omr', (l) => l.length)) > 10);
  await uten.keyboard.press('Escape');
  await kU.close();

  // ---------- eksempelarbeidsområdet ----------
  console.log('Eksempelarbeidsområdet');
  const EKS_VARSEL = 'Dette er et eksempel. Endringer lagres ikke i testutgaven nå, men vil være mulig i produksjonsversjonen.';
  const dbFor = dbLogg.length;
  const utenInnlegg = () => JSON.stringify([...lager].filter(([k]) => !/^(innlegg|utkast)\//.test(k))); // innleggene testes for seg underveis
  const lagerFor = utenInnlegg();
  const kX = await nyKontekst({ id: null, eier: false });
  const ex = lytt(await kX.newPage(), 'eksempel-uten-innlogging');
  await ex.goto(BASIS + '/#/roller');
  await klar(ex);
  sjekk('eksempel: forsiden har «Prøv eksempelarbeidsområdet» uten innlogging', /Prøv eksempelarbeidsområdet/.test(await tekst(ex, '#r-til-eksempel')));
  await gaa(ex, '#/roller/logg-inn');
  sjekk('eksempel: «Opprett eller åpne» har «Prøv eksempelarbeidsområdet» uten innlogging', await ex.isVisible('#r-prov-eksempel') && /Prøv eksempelarbeidsområdet/.test(await tekst(ex, '#r-prov-eksempel')));
  await bilde(ex, 'T50-eksempel-inngang', false);
  await ex.click('#r-prov-eksempel');
  await ex.waitForFunction(() => location.hash === '#/roller/eksempel');
  await klar(ex);
  sjekk('eksempel: varselet øverst', (await ex.evaluate(() => document.querySelector('#tu-eksempel-tekst').textContent.trim())) === EKS_VARSEL
    && await ex.evaluate(() => { const v = document.querySelector('#tu-eksempel-varsel'); const l = document.querySelector('.r-wslinje'); return !!(v.compareDocumentPosition(l) & Node.DOCUMENT_POSITION_FOLLOWING); }), await tekst(ex, '#tu-eksempel-varsel'));
  sjekk('eksempel: «Tilbakestill eksemplet»-knappen', /Tilbakestill eksemplet/.test(await tekst(ex, '#tu-tilbakestill-eksempel')));
  sjekk('eksempel: navnet og rollen «Rektorer» i oversikten', /Eksempel: Skole i Eksempel kommune/.test(await tekst(ex, '.r-wsnavn')) && /Rektorer/.test(await tekst(ex, '[data-rolle]')));
  sjekk('eksempel: toppfeltet sier at eksemplet ikke lagres', /Eksempel – lagres ikke/.test(await tekst(ex, '#roller-konto')), await tekst(ex, '#roller-konto'));
  await bilde(ex, 'T51-eksempel-oversikt');
  const eksWs = await ex.evaluate(async () => (await fetch('api/arbeidsomrade/eksempel')).json());
  const rektor = (eksWs.roller || []).find((r) => r.navn === 'Rektorer') || {};
  const enk = Object.fromEntries((rektor.enkelttilganger || []).map((e) => [e.tjeneste, e.handlinger]));
  sjekk('eksempel: Rektorer har tilgangspakken Skoleleder og er merket som eksempelrolle', eksWs.eksempel === true && JSON.stringify(rektor.pakker) === '["skoleleder"]'
    && /^Eksempelrolle for rektorer/.test(rektor.behov || '') && rektor.altinnRoller.length === 0, JSON.stringify(rektor).slice(0, 300));
  const muligeArb = (eksWs.oppslag.tjenester.nav_tiltak_arbeidstrening || {}).enkeltHandlinger || [];
  const muligeSt = (eksWs.oppslag.tjenester.nav_rekruttering_stillingsannonser || {}).enkeltHandlinger || [];
  sjekk('eksempel: enkelttilgang «Avtale om arbeidstrening» (signering hvis den finnes, ellers alle handlinger)', !!enk.nav_tiltak_arbeidstrening
    && (muligeArb.includes('sign') ? enk.nav_tiltak_arbeidstrening.includes('sign') : JSON.stringify(enk.nav_tiltak_arbeidstrening) === JSON.stringify(muligeArb)) && muligeArb.length > 0,
    JSON.stringify({ har: enk.nav_tiltak_arbeidstrening, mulige: muligeArb }));
  sjekk('eksempel: enkelttilgang «Stillingsannonser på arbeidsplassen.no» (signering hvis den finnes, ellers alle handlinger)', !!enk.nav_rekruttering_stillingsannonser
    && (muligeSt.includes('sign') ? enk.nav_rekruttering_stillingsannonser.includes('sign') : JSON.stringify(enk.nav_rekruttering_stillingsannonser) === JSON.stringify(muligeSt)) && muligeSt.length > 0,
    JSON.stringify({ har: enk.nav_rekruttering_stillingsannonser, mulige: muligeSt }));
  sjekk('eksempel: ingen merker for utfasede tjenester og ingen personnavn', Object.keys(rektor.enkelttilganger || []).length === 2
    && Object.values(eksWs.oppslag.tjenester).every((t) => !Object.keys(t).some((k) => /^(altinn[2]|skjult)$/.test(k))) && !/Eva|Lars|Tora|Mona|user_/.test(JSON.stringify(eksWs)));
  // Eldre lagret rolle og pakke med utfasede valg: fjernes stille (vises ikke, ingen feil, borte etter neste lagring).
  const A2TJ = 'acn-migratedcorrespondence-3008-102';
  const lagtInn = await ex.evaluate(async (t) => (await import('./assets/roller-lokal.js')).testLeggUtfasedeValgIEksempel('rrektorer', ['a0236', 'sens'], [{ tjeneste: t, handlinger: ['read'] }]), A2TJ);
  const utPid = await ex.evaluate(async (t) => (await import('./assets/roller-lokal.js')).testLeggEldrePakkeIEksempel({ navn: 'Eldre pakke med gammel post',
    tilganger: [{ tjeneste: t, handlinger: ['read'], kilde: 'enkelttilgang' }, { tjeneste: 'ske-innrapportering-amelding', handlinger: ['read'], kilde: 'rolle:a0236' },
      { tjeneste: 'nav_tiltak_arbeidstrening', handlinger: ['access'], kilde: 'enkelttilgang' }] }), A2TJ);
  sjekk('eksempel: utfasede valg er lagt inn i minnet (som i en eldre lagret rolle og pakke)', !!lagtInn && lagtInn.altinnRoller.includes('a0236') && lagtInn.enkelttilganger.some((e) => e.tjeneste === A2TJ) && !!utPid);
  const utSpor = /Taushetsbelagt|Correspondence Sanity|acn-migratedcorrespondence|a0236|Altinn ?[2]|skjult/;
  const eksUt = await ex.evaluate(async () => { const s = await fetch('api/arbeidsomrade/eksempel'); return [s.status, await s.text()]; });
  const eksUtJ = JSON.parse(eksUt[1]);
  const pUt = (eksUtJ.pakker || []).find((p) => p.id === utPid) || {};
  sjekk('eksempel: API-et viser ikke de utfasede valgene, heller ikke i tallene for pakken', eksUt[0] === 200 && !/a0236|acn-migratedcorrespondence|"sens"|"skjult"|"altinn[2]"/.test(eksUt[1])
    && ((eksUtJ.roller || []).find((r) => r.id === 'rrektorer') || {}).altinnRoller.length === 0 && (pUt.tilganger || []).length === 1 && (pUt.antall || {}).tjenester === 1,
    JSON.stringify(pUt).slice(0, 300));
  await gaa(ex, '#/roller/eksempel/rolle/rrektorer');
  sjekk('eksempel: rollen med utfasede valg åpnes uten feil, og valgene vises ikke', /Rektorer/.test(await tekst(ex, '#innhold .h1')) && !utSpor.test(await ex.evaluate(() => document.querySelector('#innhold').innerText))
    && !(await finnes(ex, `#r-enkeltliste [data-tjeneste="${A2TJ}"]`)));
  await gaa(ex, '#/roller/eksempel/rolle/rrektorer/samlet');
  sjekk('eksempel: samlet tilgang uten de utfasede valgene', !(await finnes(ex, `tr[data-tjeneste="${A2TJ}"]`)) && !utSpor.test(await ex.evaluate(() => document.querySelector('#innhold').innerText)));
  await gaa(ex, `#/roller/eksempel/rolle/rrektorer/pakke/${utPid}`);
  sjekk('eksempel: den eldre pakken viser bare tilgangen som ikke er utfaset', !utSpor.test(await ex.evaluate(() => document.querySelector('#innhold').innerText))
    && !(await finnes(ex, `#r-ipakken-liste [data-tjeneste="${A2TJ}"]`)), await tekst(ex, '.r-ipakken'));
  await ex.click('#r-lagre-pakke');
  await ex.waitForFunction(() => location.hash.endsWith('/rolle/rrektorer'), null, { timeout: 15000 });
  await klar(ex);
  const iMinnet = await ex.evaluate(async () => { const m = await import('./assets/roller-lokal.js'); return { r: await m.testLeggUtfasedeValgIEksempel('rrektorer'), p: await m.testEksempelPakker() }; });
  const utPakke = (iMinnet.p || []).find((p) => p.id === utPid) || { tilganger: [] };
  sjekk('eksempel: etter neste lagring er de utfasede valgene borte (rolle og pakke)', !iMinnet.r.altinnRoller.includes('a0236') && !iMinnet.r.altinnRoller.includes('sens')
    && !iMinnet.r.enkelttilganger.some((e) => e.tjeneste === A2TJ) && utPakke.tilganger.map((t) => t.tjeneste).join() === 'nav_tiltak_arbeidstrening', JSON.stringify(iMinnet).slice(0, 300));
  const slettUt = await ex.evaluate(async (p) => (await fetch('api/arbeidsomrade/eksempel/pakker/' + p, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, utPid);
  sjekk('eksempel: den eldre pakken kan slettes igjen', slettUt === 200, String(slettUt));
  await gaa(ex, '#/roller/eksempel/rolle/rrektorer/samlet');
  sjekk('eksempel: samlet tilgang viser Skoleleder og de to enkelttilgangene', await finnes(ex, 'tr[data-tjeneste="nav_tiltak_arbeidstrening"]')
    && await finnes(ex, 'tr[data-tjeneste="nav_rekruttering_stillingsannonser"]') && /Skoleleder/.test(await tekst(ex, '#innhold')) && await finnes(ex, '#tu-eksempel-varsel'));
  // Eldre lagret rolle med den interne rollen Hovedadministrator (og et vergemålsområde): flyttes til tilgangspakkene med én
  // linje i endringsloggen, og samlet tilgang er tjenestene i tilgangspakkene, ikke ≈1 349 fra de 135 pakkene.
  await ex.evaluate(async () => (await import('./assets/roller-lokal.js')).testLeggUtfasedeValgIEksempel('rrektorer', ['hovedadministrator', 'nav-pensjon', 'agent']));
  const hadmV = await ex.evaluate(async () => { const s = await fetch('api/arbeidsomrade/eksempel'); return [s.status, await s.json()]; });
  const hadmR = ((hadmV[1].roller || []).find((r) => r.id === 'rrektorer')) || {};
  sjekk('eksempel: eldre rolle med Hovedadministrator og et vergemålsområde: begge er flyttet til tilgangspakker (som i roller.php), den tekniske koden er borte',
    hadmV[0] === 200 && JSON.stringify(hadmR.altinnRoller) === '[]' && JSON.stringify(hadmR.pakker) === JSON.stringify(['skoleleder', 'hovedadministrator', 'vergemal-nav-pensjon']),
    JSON.stringify({ a: hadmR.altinnRoller, p: hadmR.pakker }));
  const hadmLinjer = ((await ex.evaluate(async () => (await (await fetch('api/arbeidsomrade/eksempel/logg')).json()))).logg || []).filter((l) => l.av === 'tilganger.no');
  sjekk('eksempel: flyttingen står én gang i endringsloggen, av tilganger.no', hadmLinjer.length === 1 && hadmLinjer[0].type === 'rolle.endret' && hadmLinjer[0].objekt === 'Rektorer'
    && hadmLinjer[0].detaljer === '«Hovedadministrator» og «Nav - Pensjon» er tilgangspakker i Altinn 3 og er flyttet fra roller til tilgangspakker. Samlet tilgang er regnet ut på nytt.',
    JSON.stringify(hadmLinjer));
  const hadmSam = await ex.evaluate(async () => (await (await fetch('api/arbeidsomrade/eksempel/roller/rrektorer/samlet')).json()));
  sjekk('eksempel: samlet tilgang med tilgangspakken Hovedadministrator er noen titalls tjenester, ikke ≈1 349', (hadmSam.antall || {}).tjenester > 8 && (hadmSam.antall || {}).tjenester < 100,
    JSON.stringify(hadmSam.antall));
  const hadmTilbake = await ex.evaluate(async () => { const r = await fetch('api/arbeidsomrade/eksempel/roller/rrektorer', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pakker: ['skoleleder'] }) });
    const j = await r.json(); return [r.status, ((j.roller || []).find((x) => x.id === 'rrektorer') || {}).pakker]; });
  sjekk('eksempel: tilgangspakkene kan settes tilbake', hadmTilbake[0] === 200 && JSON.stringify(hadmTilbake[1]) === '["skoleleder"]', JSON.stringify(hadmTilbake));
  await gaa(ex, '#/roller/eksempel/rolle/rrektorer');
  sjekk('eksempel: listen uten skreddersydde pakker har ingen tom gruppe og ingen løs «null»-tekst', await ex.evaluate(() => { const s = document.querySelector('#r-tilganger');
    const tekstnoder = (e) => [...e.childNodes].flatMap((n) => n.nodeType === 3 ? [n] : tekstnoder(n));
    return !!s && !s.querySelector('#r-gr-skr') && !tekstnoder(s).some((n) => n.textContent.trim() === 'null') && !/\)null|undefined/.test(s.textContent); }), await tekst(ex, '#r-tilganger'));
  await ex.fill('#r-rolle-behov', 'Eksempelrolle for rektorer – endret i testen.');
  await ex.click('#r-lagre-rolle');
  await ex.waitForFunction(() => /Sist lagret/.test(document.querySelector('#r-rolle-status').textContent), null, { timeout: 15000 });
  sjekk('eksempel: endre rollen virker (uten innlogging)', /Sist lagret/.test(await tekst(ex, '#r-rolle-status')) && !/Ukjent person/.test(await tekst(ex, '#r-rolle-status')), await tekst(ex, '#r-rolle-status'));
  await bilde(ex, 'T52-eksempel-rolle');
  await gaa(ex, '#/roller/eksempel');
  await ex.click('#r-ny-rolle');
  await klar(ex);
  await ex.fill('#r-rolle-navn', 'Inspektører');
  await leggTil(ex, 'pakke');
  await ex.fill('#r-pakkesok', 'sfo');
  await ex.waitForSelector('#r-pakketreff .r-treff');
  await ex.click('#r-pakketreff button[aria-label="Legg til SFO-leder"]');
  await ex.waitForSelector('#r-gr-pakker [data-pakke="sfo-leder"]');
  await ex.click('#r-lagre-rolle');
  await ex.waitForFunction(() => /^#\/roller\/eksempel\/rolle\/r[0-9a-f]+$/.test(location.hash), null, { timeout: 15000 });
  await klar(ex);
  await gaa(ex, '#/roller/eksempel');
  sjekk('eksempel: legge til en rolle virker', (await ex.$$eval('[data-rolle]', (l) => l.length)) === 2 && /Inspektører/.test(await tekst(ex, '#r-rolleliste')));
  // Lagret før Altinn tok bort en handling: valget gir aldri mer enn dagens data (girNa, som r_gir_na i roller.php).
  const videre = await ex.evaluate(async (enkFor) => {
    const m = await import('./assets/roller-lokal.js');
    await m.testLeggUtfasedeValgIEksempel('rrektorer', [], [{ tjeneste: 'nav_syfo_dialog', handlinger: ['read', 'delete'] }]);
    const pid = await m.testLeggEldrePakkeIEksempel({ navn: 'For vid pakke', tilganger: [{ tjeneste: 'udir-tilsyn-les', handlinger: ['read', 'access'], kilde: 'enkelttilgang' }] }, 'rrektorer');
    const sti = 'api/arbeidsomrade/eksempel/';
    const sam = await (await fetch(sti + 'roller/rrektorer/samlet')).json();
    const csv = await (await fetch(sti + 'roller/rrektorer/samlet?format=csv')).text();
    const send = async (metode, s, b) => (await fetch(sti + s, { method: metode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).status;
    const ryddet = [await send('PUT', 'roller/rrektorer', { enkelttilganger: enkFor }), await send('DELETE', 'pakker/' + pid, {})];
    const hl = (t) => (sam.tilganger.find((x) => x.tjeneste.id === t) || {}).handlinger || [];
    return { syfo: hl('nav_syfo_dialog'), udir: hl('udir-tilsyn-les'), rader: csv.split('\r\n').filter((l) => /"(nav_syfo_dialog|udir-tilsyn-les)"/.test(l)), ryddet };
  }, rektor.enkelttilganger);
  sjekk('eksempel: lagret handling som Altinn ikke lenger gir, er ikke med i samlet tilgang eller CSV', videre.syfo.includes('read') && !videre.syfo.includes('delete') && videre.udir.join() === 'access'
    && videre.rader.length >= 2 && !videre.rader.some((l) => /"nav_syfo_dialog".*delete|"udir-tilsyn-les".*read/.test(l)) && videre.ryddet.join() === '200,200', JSON.stringify(videre));
  const eksPakke = await ex.evaluate(async () => { const r = await fetch('api/arbeidsomrade/eksempel/pakker', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ navn: 'Felles eksempelpakke', tilganger: [{ tjeneste: 'nav_tiltak_arbeidstrening', handlinger: ['access'], kilde: 'enkelttilgang' }] }) }); return r.status; });
  sjekk('eksempel: skreddersydd pakke kan lages (i minnet)', eksPakke === 201, String(eksPakke));
  // Eldre pakke med tilgang fra en Altinn-rolle (lagret før rollene ble utfaset som kilde): vises merket, kan lagres og fjernes.
  const RTJ = 'altinn-profil-api-varslingsdaresser-for-virksomheter';
  const eldrePid = await ex.evaluate(async (t) => (await import('./assets/roller-lokal.js')).testLeggEldrePakkeIEksempel({ navn: 'Eldre rektorpakke',
    tilganger: [{ tjeneste: t, handlinger: ['read', 'write'], kilde: 'rolle:daglig-leder' }, { tjeneste: 'nav_tiltak_arbeidstrening', handlinger: ['access'], kilde: 'enkelttilgang' }] }, 'rrektorer'), RTJ);
  await gaa(ex, `#/roller/eksempel/rolle/rrektorer/pakke/${eldrePid}`);
  const tuUtf = '#r-ipakken-liste [data-kilde="rolle:daglig-leder"]';
  sjekk('eksempel: eldre pakke viser tilgangen fra rollen merket «Fra rolle (eldre valg)», med forklaring', /Fra rolle \(eldre valg\)/.test(await tekst(ex, tuUtf)) && /Daglig leder/.test(await tekst(ex, tuUtf))
    && /Det kan ikke velges lenger/.test(await tekst(ex, '#r-rolle-utfases')), await tekst(ex, '.r-ipakken'));
  await ex.click('#r-lagre-pakke');
  await ex.waitForFunction(() => location.hash.endsWith('/rolle/rrektorer'), null, { timeout: 15000 });
  await klar(ex);
  const eldreKilder = async () => ((await ex.evaluate(async () => (await fetch('api/arbeidsomrade/eksempel')).json())).pakker.find((p) => p.navn === 'Eldre rektorpakke') || { tilganger: [] }).tilganger.map((t) => t.kilde);
  sjekk('eksempel: eldre pakke kan lagres uendret, og Altinn-rolle-kilden beholdes (som i roller.php)', (await eldreKilder()).includes('rolle:daglig-leder'), (await eldreKilder()).join());
  const nyHl = await ex.evaluate(async ([p, t]) => { const r = await fetch('api/arbeidsomrade/eksempel/pakker/' + p, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tilganger: [{ tjeneste: t, handlinger: ['read', 'delete'], kilde: 'rolle:daglig-leder' }] }) }); return [r.status, await r.json()]; }, [eldrePid, RTJ]);
  sjekk('API (lokalt): eksisterende Altinn-rolle-kilde kan ikke få nye handlinger, samme melding som roller.php', nyHl[0] === 400
    && nyHl[1].feil === 'En rolle kan ikke være kilde i en skreddersydd pakke: «altinn-profil-api-varslingsdaresser-for-virksomheter» kan ikke få nye handlinger fra rolle:daglig-leder.', JSON.stringify(nyHl));
  await gaa(ex, '#/roller/eksempel/rolle/rrektorer/samlet');
  sjekk('eksempel: samlet tilgang virker med eldre Altinn-rolle-kilde', await finnes(ex, `tr[data-tjeneste="${RTJ}"]`));
  await gaa(ex, `#/roller/eksempel/rolle/rrektorer/pakke/${eldrePid}`);
  await ex.click(tuUtf + ' button');
  await ex.waitForTimeout(100);
  sjekk('eksempel: tilgangen fra Altinn-rollen kan fjernes, og forklaringen forsvinner', !(await finnes(ex, tuUtf)) && !(await finnes(ex, '#r-rolle-utfases')));
  await ex.click('#r-lagre-pakke');
  await ex.waitForFunction(() => location.hash.endsWith('/rolle/rrektorer'), null, { timeout: 15000 });
  await klar(ex);
  sjekk('eksempel: fjerningen er lagret', !(await eldreKilder()).includes('rolle:daglig-leder'), (await eldreKilder()).join());
  await gaa(ex, '#/roller/eksempel/logg');
  const eksLoggInn = await tekst(ex, '#innhold .r-tittelrad');
  sjekk('eksempel: endringsloggen har egen innledning (ikke lagret)', /bare i denne nettleserfanen/.test(eksLoggInn) && !/Loggen vises bare for redaktører, og redaktørene/.test(eksLoggInn) && !/krypt/i.test(eksLoggInn), eksLoggInn);
  sjekk('eksempel: endringsloggen viser «Du», ikke «deg», som redaktør', (await ex.$$eval('#r-loggtabell tbody tr td:nth-child(2)', (l) => l.map((x) => x.textContent))).some((x) => x === 'Du')
    && !(await ex.$$eval('#r-loggtabell tbody tr td:nth-child(2)', (l) => l.map((x) => x.textContent))).includes('deg'));
  sjekk('eksempel: endringsloggen viser endringene', /Inspektører/.test(await tekst(ex, '#r-loggtabell tbody')) && /Opprettet arbeidsområdet/.test(await tekst(ex, '#r-loggtabell tbody')), await tekst(ex, '#r-loggtabell tbody'));
  await gaa(ex, '#/roller/eksempel');
  await ex.click('#r-del');
  await ex.waitForSelector('#r-deldialog[open]');
  sjekk('eksempel: «Del arbeidsområdet» forklarer at eksemplet ikke kan deles', /kan ikke deles/.test(await tekst(ex, '#r-deldialog')) && !(await finnes(ex, '#r-delingslenke')));
  await ex.keyboard.press('Escape');
  await gaa(ex, '#/roller/eksempel/innstillinger');
  sjekk('eksempel: Innstillinger har egen innledning uten «Bare eieren kan slette»', !/Bare eieren kan slette/.test(await tekst(ex, '#innhold')), await tekst(ex, '#innhold > div > p, #innhold p.r-tekst'));
  sjekk('eksempel: Innstillinger uten sletting, sikkerhetskopi og ny kode, med forklaring', await finnes(ex, '#r-eksempel-innst') && !(await finnes(ex, '#r-slett-ws, #r-innst-forny, #r-kopier-kopi, #r-gjenopprett, #r-innst-kode')));
  const eksSlett = await ex.evaluate(async () => (await fetch('api/arbeidsomrade/eksempel', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: '{"bekreft":"Eksempel: Skole i Eksempel kommune"}' })).status);
  const eksForny = await ex.evaluate(async () => (await fetch('api/arbeidsomrade/eksempel/del/forny', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status);
  sjekk('eksempel: API-et avviser sletting og ny kode', eksSlett === 403 && eksForny === 403, `${eksSlett} ${eksForny}`);
  await gaa(ex, '#/roller/eksempel');
  await ex.click('#tu-tilbakestill-eksempel');
  await ex.waitForFunction(() => document.querySelectorAll('[data-rolle]').length === 1, null, { timeout: 10000 });
  await klar(ex);
  const etterTb = await ex.evaluate(async () => (await fetch('api/arbeidsomrade/eksempel')).json());
  sjekk('eksempel: «Tilbakestill eksemplet» gir originalen', etterTb.roller.length === 1 && etterTb.pakker.length === 0 && etterTb.roller[0].behov === rektor.behov, JSON.stringify(etterTb.roller.map((r) => r.navn)));
  await ex.evaluate(async () => fetch('api/arbeidsomrade/eksempel/roller', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"navn":"Midlertidig"}' }));
  await ex.reload();
  await klar(ex);
  sjekk('eksempel: omlasting gir originalen', (await ex.$$eval('[data-rolle]', (l) => l.length)) === 1 && /Rektorer/.test(await tekst(ex, '[data-rolle]')) && !/Midlertidig/.test(await tekst(ex, '#innhold')));
  const kontoEx = await ex.evaluate(async () => (await (await fetch('api/konto')).json()).arbeidsomrader || []);
  sjekk('eksempel: står ikke blant arbeidsområdene som er åpnet i nettleseren', !kontoEx.some((w) => w.id === 'eksempel'), JSON.stringify(kontoEx));
  await kX.close();

  // Inngangen på Mine arbeidsområder (som eier)
  await gaa(side, '#/roller/mine');
  sjekk('eksempel: Mine arbeidsområder har «Prøv eksempelarbeidsområdet»', await side.isVisible('#r-mine-eksempel') && /Prøv eksempelarbeidsområdet/.test(await tekst(side, '#r-mine-eksempel')));
  await side.click('#r-mine-eksempel');
  await side.waitForFunction(() => location.hash === '#/roller/eksempel');
  await klar(side);
  sjekk('eksempel: åpnes fra Mine arbeidsområder', /Rektorer/.test(await tekst(side, '[data-rolle]')) && await finnes(side, '#tu-eksempel-varsel'));

  // Innleggene: skrevet av eieren gjennom den samme API-porten som siden bruker
  {
    const kall = (s, m, id, kropp) => s.evaluate(async ([a, b, c]) => { const r = await fetch('api/innlegg' + (b ? '/' + b : ''), { method: a, headers: { 'Content-Type': 'application/json' }, body: c && JSON.stringify(c) }); return { status: r.status, d: await r.json() }; }, [m, id, kropp]);
    const kI = await nyKontekst({ id: EIER, eier: true });
    const kL = await nyKontekst({ id: LESER, eier: false });
    const [ei, le] = [lytt(await kI.newPage(), 'innlegg-eier'), lytt(await kL.newPage(), 'innlegg-leser')];
    for (const s of [ei, le]) { await s.goto(BASIS + '/#/tips'); await klar(s); }
    const loggFor = dbLogg.length;
    const har = async (s, id) => (await kall(s, 'GET')).d.innlegg.some((x) => x.id === id);
    const ny = await kall(ei, 'POST', '', { tittel: 'Prøve', tekst: 'Hei', utkast: true });
    const id = ny.d.id;
    sjekk('innlegg: et utkast ligger i en egen samling, og leseren får det ikke', ny.status === 201 && lager.has('utkast/' + id) && !lager.has('innlegg/' + id) && await har(ei, id) && !(await har(le, id)), JSON.stringify(ny));
    const ut = await kall(ei, 'PUT', id, { tittel: 'Prøve', tekst: 'Hei', endret: ny.d.endret });
    sjekk('innlegg: lagt ut, og leseren ser det med navnet på forfatteren', ut.status === 200 && (await kall(le, 'GET')).d.innlegg.find((x) => x.id === id)?.forfatter === (await kall(ei, 'GET')).d.innlegg.find((x) => x.id === id).forfatter && /⟦b:/.test(lager.get('innlegg/' + id).forfatter), JSON.stringify(ut));
    sjekk('innlegg: en endring av en gammel utgave avvises (409), og en leser kan ikke skrive (403)', (await kall(ei, 'PUT', id, { tittel: 'X', tekst: 'Y', endret: ny.d.endret })).status === 409 && (await kall(le, 'POST', '', { tittel: 'X', tekst: 'Y' })).status === 403);
    await kall(ei, 'PUT', id, { tittel: 'Prøve', tekst: 'Nytt', utkast: true, endret: ut.d.endret });
    sjekk('innlegg: gjøres det til utkast igjen, forsvinner det for leseren', await har(ei, id) && !(await har(le, id)));
    const start = (await kall(ei, 'GET')).d.innlegg.find((x) => x.id === 'endringer');
    await kall(ei, 'DELETE', 'endringer', { endret: start.endret });
    sjekk('innlegg: et fast innlegg som slettes, blir borte', !(await har(ei, 'endringer')) && !(await har(le, 'endringer')));
    dbLogg.splice(loggFor); // sjekken av eksemplet under teller skrivingene
    await kI.close(); await kL.close();
  }

  // Som leser uten skrivetilgang på nettstedet («Viewer»)
  const kV = await nyKontekst({ id: LESER, eier: false, kanSkrive: false });
  const vw = lytt(await kV.newPage(), 'eksempel-leser');
  await vw.goto(BASIS + '/#/roller');
  await klar(vw);
  await vw.click('#r-til-eksempel');
  await vw.waitForFunction(() => location.hash === '#/roller/eksempel');
  await klar(vw);
  sjekk('eksempel som leser uten skrivetilgang: åpnes med varselet og Rektorer', (await vw.evaluate(() => document.querySelector('#tu-eksempel-tekst').textContent.trim())) === EKS_VARSEL && /Rektorer/.test(await tekst(vw, '[data-rolle]')));
  await gaa(vw, '#/roller/eksempel/rolle/rrektorer');
  await vw.fill('#r-rolle-navn', 'Rektorer og avdelingsledere');
  await vw.click('#r-lagre-rolle');
  await vw.waitForFunction(() => /Sist lagret/.test(document.querySelector('#r-rolle-status').textContent), null, { timeout: 15000 });
  await gaa(vw, '#/roller/eksempel');
  sjekk('eksempel som leser uten skrivetilgang: kan endre rollen i eksemplet', /Rektorer og avdelingsledere/.test(await tekst(vw, '[data-rolle]')));
  await kV.close();

  // Mobil 390 px
  const kXm = await nyKontekst({ id: null, eier: false }, { width: 390, height: 844 });
  const exm = lytt(await kXm.newPage(), 'eksempel-mobil');
  for (const h of ['#/roller', '#/roller/logg-inn', '#/roller/eksempel', '#/roller/eksempel/rolle/rrektorer', '#/roller/eksempel/rolle/rrektorer/samlet', '#/roller/eksempel/innstillinger']) {
    await exm.goto(BASIS + '/' + h);
    await klar(exm);
    const b = await exm.evaluate(() => document.documentElement.scrollWidth);
    sjekk(`eksempel mobil 390 px: ${h} uten vannrett rulling`, b <= 391, String(b));
  }
  await exm.goto(BASIS + '/#/roller/eksempel');
  await klar(exm);
  await bilde(exm, 'T53-eksempel-mobil');
  await kXm.close();

  // Mobil og nettbrett med berøring (iPhone 13, iPad Mini, 360 px; lyst og mørkt tema): banneret, Utforsk, Datakart og
  // eksempelarbeidsområdet (oversikt, rolle, samlet tilgang, ny skreddersydd pakke, endringslogg, innstillinger og rapporten).
  // Ingen vannrett rulling, ingenting utenfor skjermkanten, ingen tekst oppå annen tekst og 44 px trykkflate (se mobil.js).
  for (const [enhet, tema] of [['iPhone 13', 'petrol'], ['iPhone 13', 'kontrollrom'], ['iPad Mini', 'petrol'], ['iPad Mini', 'kontrollrom'], ['360 px', 'petrol']]) {
    const kD = await nyKontekst({ id: null, eier: false }, null, ENHETER[enhet]);
    await kD.addInitScript((t) => { try { localStorage.setItem('navigator-tema', t); } catch { /* */ } }, tema);
    const md = lytt(await kD.newPage(), 'mobil ' + enhet);
    const avvik = [];
    const mål = async (navn) => { const a = await mobilsjekk(md); if (a.length) avvik.push(`${navn}: ${beskrivMobil(a)}`); };
    await md.goto(BASIS + '/');
    await klar(md);
    await mål('Utforsk med banneret');
    for (const h of ['#/pakke/a-ordning', '#/datakart?valgt=pakke:a-ordning', '#/datakart?visning=eiere&celle=forhold-ved-virksomheten~skatteetaten', '#/roller', '#/roller/logg-inn', '#/roller/eksempel', '#/roller/eksempel/rolle/rrektorer',
      '#/roller/eksempel/rolle/rrektorer/samlet', '#/roller/eksempel/logg', '#/roller/eksempel/innstillinger']) {
      await gaa(md, h);
      if (h.startsWith('#/datakart')) { await md.waitForSelector(/visning=eiere/.test(h) ? '.ov-rutenett' : '#ov-rot .ov-graf .kart-g-boks'); await md.waitForTimeout(200); }
      await mål(h);
    }
    await gaa(md, '#/roller/eksempel/pakke/ny');
    await md.waitForSelector('.r-velg-verktoy');
    await mål('ny skreddersydd pakke (pakkevelgeren)');
    await gaa(md, '#/roller/eksempel');
    await md.tap('#r-rapport-ws');
    await md.waitForSelector('#rapport-visning');
    await mål('rapport for arbeidsområdet');
    await md.keyboard.press('Escape');
    sjekk(`mobil ${enhet} [${tema}]: banneret og eksempelarbeidsområdet uten vannrett rulling, kuttet eller overlappende tekst, og med 44 px trykkflate`, avvik.length === 0, avvik.join(' || '));
    await kD.close();
  }

  const nyeKall = dbLogg.slice(dbFor);
  const skrivinger = nyeKall.filter(([op]) => op === 'set' || op === 'delete');
  sjekk('eksempel: ingen skriving til lagringen', skrivinger.length === 0 && utenInnlegg() === lagerFor, JSON.stringify(skrivinger.slice(0, 5)));
  sjekk('eksempel: aldri lest fra eller lagt i «arbeidsomrader» i lagringen', !nyeKall.some(([, sti]) => /eksempel/i.test(sti)) && ![...lager.keys()].some((k) => /eksempel/i.test(k))
    && !/Rektorer|Inspektører|Eksempel: Skole/.test(JSON.stringify([...lager])), JSON.stringify(nyeKall.filter(([, sti]) => /eksempel/i.test(sti)).slice(0, 5)));

  // ---------- eksemplet først: varsel ved lesetilgang (user.can('data.write') / isOwner()) ----------
  console.log('Eksemplet først og varsel ved lesetilgang');
  const LES_FORKLARING = 'Du kan se tilganger.no og prøve eksemplet, men ikke opprette arbeidsområder i testutgaven. Det krever at eieren gir deg tilgang som redaktør.';
  const lagerForLes = JSON.stringify([...lager]);
  const kL = await nyKontekst({ id: LESER, eier: false, kanSkrive: false });
  const lv = lytt(await kL.newPage(), 'leser-uten-skriving');
  await lv.goto(BASIS + '/#/roller');
  await klar(lv);
  sjekk('leser uten skrivetilgang: varselet vises med en gang på forsiden', await lv.isVisible('#tu-lesevarsel') && (await tekst(lv, '#tu-lesevarsel')).includes(LES_FORKLARING), await tekst(lv, '#tu-lesevarsel'));
  sjekk('leser uten skrivetilgang: «Prøv eksempelarbeidsområdet» er hovedvalget, uten «Opprett»', /Prøv eksempelarbeidsområdet/.test(await tekst(lv, '#r-til-eksempel'))
    && await lv.evaluate(() => document.querySelector('#r-til-eksempel').classList.contains('primar')) && !(await finnes(lv, '#r-til-logg-inn')) && await lv.isVisible('#r-apne-delt'));
  sjekk('leser uten skrivetilgang: toppfeltet tilbyr «Åpne med delingskode», ikke «Opprett»', !/Opprett/.test(await tekst(lv, '#roller-konto')), await tekst(lv, '#roller-konto'));
  sjekk('leser uten skrivetilgang: forsiden viser ikke til «Opprett eller åpne» (hjelpetekst og steg 1)', !/Opprett eller åpne|Opprett et arbeidsområde/.test(await tekst(lv, '.r-forside'))
    && !/Opprett eller åpne|Opprett et arbeidsområde/.test(await tekst(lv, '.r-slik')) && /Åpne med delingskode/.test(await tekst(lv, '.r-forside .r-hjelp')) && /Prøv eller åpne/.test(await tekst(lv, '.r-steg li')), await tekst(lv, '.r-slik'));
  await bilde(lv, 'T54-lesetilgang-forside');
  await gaa(lv, '#/roller/logg-inn');
  sjekk('leser uten skrivetilgang: «Opprett arbeidsområde» vises ikke, bare forklaringen', !(await finnes(lv, '#r-nytt, #r-opprett, #r-nytt-navn'))
    && (await tekst(lv, '#r-nytt-last')).includes(LES_FORKLARING) && await lv.isVisible('#tu-lesevarsel'), await tekst(lv, '#r-nytt-last'));
  sjekk('leser uten skrivetilgang: eksemplet står først, deretter åpning med kode', await lv.evaluate(() => { const e = document.querySelector('#r-prov-eksempel'); const a = document.querySelector('#r-apne-kode-skjema');
    return !!e && !!a && !!(e.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING); }));
  await bilde(lv, 'T55-lesetilgang-opprett-eller-apne');
  const lesPost = await lv.evaluate(async () => (await fetch('api/arbeidsomrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"navn":"Forsøk"}' })).status);
  sjekk('leser uten skrivetilgang: API-et avviser opprettelse uten å skrive', lesPost === 403 && JSON.stringify([...lager]) === lagerForLes, String(lesPost));
  await lv.fill('#r-kode', nyKode);
  await lv.click('#r-apne-kode');
  await lv.waitForFunction((a) => location.hash === '#/roller/delt/' + a, aid, { timeout: 15000 });
  await klar(lv);
  sjekk('leser uten skrivetilgang (står i redaktørlisten): delt arbeidsområde åpnes med delingskode i lesevisningen', /Skoleleder/.test(await tekst(lv, '#r-les-h1')) && /Lesetilgang/.test(await tekst(lv, '#roller-konto')));
  sjekk('leser uten skrivetilgang (står i redaktørlisten): banneret forklarer tilgangen i claude.ai, ikke «be eieren legge deg til»', await finnes(lv, '#r-banner-uten-lagring')
    && /står i redaktørlisten/.test(await tekst(lv, '.r-banner')) && /Contributor/.test(await tekst(lv, '.r-banner')) && !/legge deg til som redaktør/.test(await tekst(lv, '.r-banner')), await tekst(lv, '.r-banner'));
  await kL.close();

  // Ikke innlogget (ingen claude-bruker-id): som leseren.
  const kI = await nyKontekst({ id: null, eier: false });
  const ii = lytt(await kI.newPage(), 'ikke-innlogget');
  await ii.goto(BASIS + '/#/roller/logg-inn');
  await klar(ii);
  sjekk('ikke innlogget: varsel og eksempel, ikke «Opprett arbeidsområde»', await ii.isVisible('#tu-lesevarsel') && await ii.isVisible('#r-prov-eksempel') && !(await finnes(ii, '#r-opprett')) && await finnes(ii, '#r-nytt-last'));
  await kI.close();

  // Eier av nettstedet: som før.
  await gaa(side, '#/roller/logg-inn');
  sjekk('eier: ser «Opprett arbeidsområde» og intet lesevarsel', await side.isVisible('#r-opprett') && !(await side.isDisabled('#r-opprett')) && !(await finnes(side, '#tu-lesevarsel, #r-nytt-last')));

  // Ukjent (can() svarer null): som før, og en avvist lagring gjør feltene skrivebeskyttet resten av besøket.
  const kUk = await nyKontekst({ id: 'user_tredje_00c3', eier: false, kanSkrive: null, dbAvviser: true });
  const uk = lytt(await kUk.newPage(), 'ukjent-skrivetilgang');
  await uk.goto(BASIS + '/#/roller');
  await klar(uk);
  sjekk('ukjent skrivetilgang: forsiden som før («Opprett eller åpne» er hovedvalget, intet varsel)', await uk.isVisible('#r-til-logg-inn')
    && await uk.evaluate(() => document.querySelector('#r-til-logg-inn').classList.contains('primar')) && await finnes(uk, '#r-til-eksempel') && !(await finnes(uk, '#tu-lesevarsel')));
  await gaa(uk, '#/roller/logg-inn');
  sjekk('ukjent skrivetilgang: «Opprett arbeidsområde» vises som før', await uk.isVisible('#r-opprett') && !(await uk.isDisabled('#r-opprett')) && !(await finnes(uk, '#r-nytt-last')));
  await uk.fill('#r-nytt-navn', 'Avvist arbeidsområde');
  await uk.click('#r-opprett');
  await uk.waitForSelector('#r-nytt-feil:not([hidden])', { timeout: 15000 });
  await uk.waitForSelector('#tu-avvist-varsel', { timeout: 5000 }).catch(() => {});
  sjekk('ukjent skrivetilgang: avvist lagring gir forklaring', /avviste skrivingen/.test(await tekst(uk, '#r-nytt-feil')), await tekst(uk, '#r-nytt-feil'));
  sjekk('ukjent skrivetilgang: etter avvisning er feltene skrivebeskyttet, kodefeltet virker', await finnes(uk, '#tu-avvist-varsel')
    && await uk.evaluate(() => document.querySelector('#r-nytt-navn').readOnly && document.querySelector('#r-opprett').disabled && !document.querySelector('#r-kode').readOnly));
  await gaa(uk, '#/roller');
  sjekk('ukjent skrivetilgang: resten av besøket vises eksemplet først, uten «Opprett»', await uk.isVisible('#tu-lesevarsel') && !(await finnes(uk, '#r-til-logg-inn')) && await uk.isVisible('#r-til-eksempel'));
  sjekk('ukjent skrivetilgang: ingenting lagret', ![...lager.values()].some((v) => /Avvist arbeidsområde/.test(JSON.stringify(v))) && JSON.stringify([...lager]) === lagerForLes);
  await bilde(uk, 'T56-avvist-skrivebeskyttet');
  await kUk.close();

  // Ukjent skrivetilgang som redaktør: en avvist lagring i rolleredigeringen stenger også søk og knapper, ikke bare tekstfeltene.
  const kUr = await nyKontekst({ id: LESER, eier: false, kanSkrive: null, dbAvviser: true });
  const ur = lytt(await kUr.newPage(), 'ukjent-redaktor');
  await ur.goto(BASIS + '/#/roller/logg-inn');
  await klar(ur);
  await ur.fill('#r-kode', nyKode);
  await ur.click('#r-apne-kode');
  await ur.waitForFunction((a) => location.hash.startsWith('#/roller/' + a), aid, { timeout: 15000 });
  /** Tre enkelttilganger fra pakken Renovasjon (3 av 4 tjenester), så varselet om stor overlapp kommer. */
  const renovasjonEnkelt = async (sd) => {
    await leggTil(sd, 'enkelt');
    for (const [q, tittel] of [['Avfallsdeklarering', 'Avfallsdeklarering'], ['min-side-tilgang', 'min-side-tilgang'], ['Melding fra bedrift', 'Melding fra bedrift/organisasjon til Statsforvalteren']]) {
      await sd.fill('#r-enkeltsok', q);
      await sd.click(`#r-enkelttreff button[aria-label="Legg til ${tittel}"]`);
    }
    await sd.waitForSelector('#r-bruk-renovasjon', { timeout: 15000 });
  };
  await gaa(ur, `#/roller/${aid}/rolle/ny`);
  await ur.fill('#r-rolle-navn', 'Avvist rolle');
  await renovasjonEnkelt(ur);
  const lagerForUr = JSON.stringify([...lager]);
  await ur.click('#r-lagre-rolle');
  await ur.waitForSelector('#tu-avvist-varsel', { timeout: 15000 }).catch(() => {});
  await ur.waitForTimeout(200);
  const urLast = await ur.evaluate(() => {
    const av = (s) => { const e = document.querySelector(s); return !e || e.disabled || e.readOnly; };
    return { felt: av('#r-rolle-navn') && av('#r-rolle-behov'), sok: av('#r-pakkesok') && av('#r-enkeltsok'),
      knapper: ['#r-lagre-rolle', '#r-legg-til'].every(av) && [...document.querySelectorAll('.r-side .r-fjern')].every((b) => b.disabled),
      del: !!document.querySelector('#r-del') && !document.querySelector('#r-del').disabled };
  });
  sjekk('ukjent skrivetilgang (redaktør): etter avvist lagring er felt, søk, «Legg til» og «Lagre rolle» stengt, deling virker', await finnes(ur, '#tu-avvist-varsel') && urLast.felt && urLast.sok && urLast.knapper && urLast.del, JSON.stringify(urLast));
  sjekk('ukjent skrivetilgang (redaktør): ingenting lagret', JSON.stringify([...lager]) === lagerForUr);
  sjekk('ukjent skrivetilgang (redaktør): «Bruk pakken i stedet» på overlappvarselet er stengt, «Ikke nå» og visningsknappene virker',
    await ur.isDisabled('#r-bruk-renovasjon') && !(await ur.isDisabled('#r-ikke-naa-renovasjon')) && !(await ur.isDisabled('#r-vis-alle')));
  await bilde(ur, 'T56b-avvist-rolleredigering');
  // «Angre» som står fra før (etter «Bruk pakken i stedet») stenges også etter avvisningen. Nytt besøk (ny side i samme
  // kontekst; den gamle har ulagrede endringer, så omlasting ville stoppet på «forlat siden?»).
  await ur.close();
  const ur2 = lytt(await kUr.newPage(), 'ukjent-redaktor-2');
  await ur2.goto(BASIS + '/#/roller/logg-inn');
  await klar(ur2);
  if (await finnes(ur2, '#r-kode')) {
    await ur2.fill('#r-kode', nyKode);
    await ur2.click('#r-apne-kode');
    await ur2.waitForFunction((a) => location.hash.startsWith('#/roller/' + a), aid, { timeout: 15000 });
  }
  await gaa(ur2, `#/roller/${aid}/rolle/ny`);
  await ur2.fill('#r-rolle-navn', 'Avvist rolle 2');
  await renovasjonEnkelt(ur2);
  await ur2.click('#r-bruk-renovasjon');
  await ur2.waitForSelector('dialog.r-bekreft[open]');
  await ur2.click('#r-b-ok');
  await ur2.waitForSelector('#r-angre:not([disabled])');
  await ur2.click('#r-lagre-rolle');
  await ur2.waitForSelector('#tu-avvist-varsel', { timeout: 15000 }).catch(() => {});
  await ur2.waitForTimeout(200);
  sjekk('ukjent skrivetilgang (redaktør): «Angre» og fjern-knappene er stengt etter avvist lagring', await finnes(ur2, '#tu-avvist-varsel') && await ur2.isDisabled('#r-angre')
    && await ur2.evaluate(() => [...document.querySelectorAll('.r-side .r-fjern')].every((b) => b.disabled)));
  sjekk('ukjent skrivetilgang (redaktør): fortsatt ingenting lagret', JSON.stringify([...lager]) === lagerForUr);
  await kUr.close();

  // ---------- rapporter: nedlasting via tilkobling.js (capability downloads) ----------
  console.log('Rapporter: nedlasting via downloads i claude.ai');
  {
    const RS = require('./rapport-sjekk.js');
    const kR = await nyKontekst({ id: 'user_tredje_00c3', eier: false, nedlasting: true });
    const rs = lytt(await kR.newPage(), 'rapport');
    const lagrede = () => rs.evaluate(() => (window.__tuNedlastinger || []).map((x) => x.filename));
    const hentLagret = async (sel) => {
      const n = (await lagrede()).length;
      await rs.click(sel);
      await rs.waitForFunction((n) => (window.__tuNedlastinger || []).length > n, n, { timeout: 15000 });
      const x = await rs.evaluate(() => window.__tuNedlastinger[window.__tuNedlastinger.length - 1]);
      return { filnavn: x.filename, buf: Buffer.from(x.b64, 'base64') };
    };
    await rs.goto(BASIS + '/#/pakke/a-ordning');
    await klar(rs);
    await rs.click('#rapport-knapp');
    await rs.waitForSelector('#rapport-visning');
    const u = await RS.utskrift(rs);
    sjekk('rapport: utskriftsvisningen i testutgaven viser alle seksjonene', u.length === 0, u.join('; '));
    await bilde(rs, '40-rapport-testutgave', false);
    for (const f of ['pdf', 'docx', 'html', 'md', 'csv']) {
      const x = await hentLagret('#rapport-fil-' + f);
      const avvik = RS.sjekkFil(f, x.buf, { navn: 'A-ordningen', aeoa: 'Fullmaktsområde' });
      sjekk(`rapport ${f.toUpperCase()}: lastes ned via downloads.save (${x.filnavn}) med riktig innhold`, x.filnavn === 'navigatoren-pakke-a-ordning.' + f && avvik.length === 0, avvik.join('; ') || x.filnavn);
    }
    sjekk('rapport: statuslinjen melder nedlastingen', /er lastet ned/.test(await tekst(rs, '#rapport-status')));
    // .odt og .ods tar ikke claude.ai imot: da brukes en vanlig nedlastingslenke (Blob) som reserve.
    for (const f of ['odt', 'ods']) {
      const for1 = (await lagrede()).length;
      const [d] = await Promise.all([rs.waitForEvent('download', { timeout: 10000 }), rs.click('#rapport-fil-' + f)]);
      const buf = fs.readFileSync(await d.path());
      const avvik = RS.sjekkFil(f, buf, { navn: 'A-ordningen', aeoa: 'Fullmaktsområde' });
      sjekk(`rapport ${f.toUpperCase()}: avvist filendelse i downloads gir reserven (Blob) med gyldig fil`, (await lagrede()).length === for1 && d.suggestedFilename() === 'navigatoren-pakke-a-ordning.' + f && avvik.length === 0, avvik.join('; '));
    }
    const st = await tekst(rs, '#rapport-status');
    sjekk('rapport: reserven for .odt/.ods sier ikke at filen er lastet ned, men gir et forbehold', !/er lastet ned/.test(st) && /kan være blokkert/.test(st), st);
    sjekk('rapport: testutgaven har en merknad om ODT og ODS ved nedlastingsknappene', /ODT og ODS/.test(await tekst(rs, '#rapport-merknad')));
    await rs.keyboard.press('Escape');
    await gaa(rs, '#/datakart?valgt=pakke:a-ordning&nettverk=1');   // rapporten i Datakart finnes i nettverkskartet
    await rs.waitForSelector('.kart-flate .kart-n', { timeout: 20000 });
    await rs.waitForTimeout(300);
    await rs.click('#kart-rapport');
    await rs.waitForSelector('#rapport-visning');
    for (const f of ['png', 'svg']) {
      const x = await hentLagret('#rapport-bilde-' + f);
      const avvik = RS.sjekkFil(f, x.buf, f === 'svg' ? { navn: 'A-ordningen' } : {});
      sjekk(`rapport i Datakart ${f.toUpperCase()}: lastes ned via downloads.save`, x.filnavn === 'navigatoren-pakke-a-ordning.' + f && avvik.length === 0, avvik.join('; ') || x.filnavn);
    }
    await rs.keyboard.press('Escape');
    // klyngeoversikten og «Hvem eier hva»: tabellene og bildene lastes ned via downloads.save
    for (const [hash, vent, navn, formater] of [['#/datakart?omrade=forhold-ved-virksomheten', '#ov-rot .ov-graf .kart-g-boks', 'klyngeoversikt-forhold-ved-virksomheten', ['bilde-png', 'bilde-svg', 'fil-csv', 'fil-pdf']],
      ['#/datakart?visning=eiere&celle=forhold-ved-virksomheten~skatteetaten', '.ov-tj-liste', 'hvem-eier-hva-forhold-ved-virksomheten-skatteetaten', ['bilde-png', 'bilde-svg', 'fil-csv', 'fil-html']]]) {
      await gaa(rs, hash);
      await rs.waitForSelector(vent, { timeout: 20000 });
      await rs.waitForTimeout(300);
      await rs.click('#ov-last-ned'); await rs.click('#ov-rapport');
      await rs.waitForSelector('#rapport-visning');
      for (const f of formater) {
        const x = await hentLagret('#rapport-' + f), ext = f.split('-')[1];
        const avvik = RS.sjekkFil(ext, x.buf, ext === 'png' ? {} : { navn: navn.startsWith('klynge') ? 'Forhold ved virksomheten' : 'Hvem eier hva' });
        const innhold = ext !== 'csv' || (navn.startsWith('klynge') ? /Gruppe;Tjeneste;Tjenesteeier;Pakker/ : /Tjeneste;Tjenesteeier;Gis av;Flere pakker/).test(x.buf.toString('utf8'));
        sjekk(`rapport i ${navn.startsWith('klynge') ? 'klyngeoversikten' : '«Hvem eier hva»'} ${ext.toUpperCase()}: lastes ned via downloads.save (${x.filnavn})`, x.filnavn === `navigatoren-${navn}.${ext}` && avvik.length === 0 && innhold, avvik.join('; ') || x.filnavn);
      }
      await rs.keyboard.press('Escape');
    }
    await gaa(rs, '#/roller/eksempel');
    await rs.click('#r-rapport-ws');
    await rs.waitForSelector('#rapport-visning');
    const ws = await hentLagret('#rapport-fil-pdf');
    sjekk('rapport for eksempelarbeidsområdet: PDF via downloads.save, med rollene', ws.filnavn === 'navigatoren-arbeidsomrade-eksempel.pdf' && RS.sjekkFil('pdf', ws.buf, { navn: 'Rektorer' }).length === 0, ws.filnavn + ' ' + RS.sjekkFil('pdf', ws.buf, { navn: 'Rektorer' }).join('; '));
    await rs.keyboard.press('Escape');
    await kR.close();
  }

  // ---------- slett arbeidsområdet ----------
  await gaa(side, `#/roller/${aid}/innstillinger`);
  await side.click('#r-slett-ws');
  await side.waitForSelector('dialog.r-bekreft[open]');
  await side.fill('dialog.r-bekreft input', 'Eksempel kommune – oppvekst og skole');
  await side.click('#r-b-ok');
  await side.waitForFunction(() => location.hash === '#/roller');
  await klar(side);
  sjekk('slett: arbeidsområdet og loggen er borte fra lagringen', ![...lager.keys()].some((k) => k.includes(aid)));
  await kB.close();

  // ---------- generelt ----------
  sjekk('ingen alert/confirm/prompt eller popup', dialoger.length === 0, dialoger.join(' | '));
  // Den eneste tillatte nedlastingen er kodefilen fra kodeskjermen (brukeren ba om den).
  // Rapportene går via downloads.save; bare .odt og .ods (som claude.ai ikke tar imot) bruker reserven med en nedlastingslenke.
  const andre = nedlastinger.filter((x) => !/^eier: delingskode-[a-z0-9-]+\.txt$/.test(x) && !/^rapport: navigatoren-pakke-a-ordning\.(odt|ods)$/.test(x));
  sjekk('ingen andre nedlastinger enn kodefilen (og reserven for .odt og .ods i rapportene)', andre.length === 0, andre.join(' | '));
  sjekk('ingen delingskode i adressen', !adresser.some((a) => /NAV1-/.test(a)), adresser.filter((a) => /NAV1-/.test(a)).join(' '));
  const filer = fs.readdirSync(path.join(UT, 'assets')).concat(['index.html']).filter((f) => /\.(js|html|css)$/.test(f))
    .filter((f) => /tuTestDb|falskClaude/.test(fs.readFileSync(path.join(UT, f === 'index.html' ? '' : 'assets', f), 'utf8'))).join(', ');
  sjekk('den falske claude.use finnes ikke i testutgavens filer', filer === '', filer);
  sjekk('ingen konsollfeil', konsoll.length === 0, konsoll.join(' | '));
  console.log(`  (tilgjengelighet sjekket på ${tilgjSjekket.length} skjermer, ${axeKilde() ? 'med axe-core fra ' + axeKilde() : 'uten axe-core (sett AXE_CORE for full sjekk); bare de egne sjekkene'})`);
  await kA.close();
  await nettleser.close();
})().catch((e) => {
  feil.push('Unntak: ' + (e && e.stack || e)); console.log('  FEIL ' + (e && e.stack || e));
}).finally(async () => {
  if (nettleser) await nettleser.close().catch(() => {});
  if (server) server.kill();
  if (TMP) fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\n${ok} ok, ${feil.length} feil`);
  if (feil.length) { console.log(feil.map((f) => ' - ' + f).join('\n')); process.exitCode = 1; }
  process.exit();
});
