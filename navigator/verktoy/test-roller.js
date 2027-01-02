#!/usr/bin/env node
/* Test av Egne roller (#/roller…) i en ekte nettleser (Playwright + Chromium), hele flyten.
 *
 *   node navigator/verktoy/test-roller.js [port] [mappe-for-skjermbilder]
 *
 * Skriptet starter selv en egen utviklingsserver (php -S på porten, standard 8796) med en midlertidig lagringsmappe
 * og e-post i logg-modus, og stopper den og sletter mappa etterpå. Den virkelige lagringsmappa berøres ikke.
 * Dekker: forside, innlogging med e-post (passord valgt med lenken fra e-postloggen, brukt lenke, ugyldig adresse),
 * tomt arbeidsområde, ny rolle med tilgangspakke, «Tilganger i tilgangsprofilen» som én samlet liste (offisielle pakker → skreddersydde →
 * enkelttilganger, typeetikett som tekst på hver rad, fokus og live-melding etter legg til og fjern), «Legg til»-menyen (WAI-ARIA
 * menyknapp: tastatur med piltaster, Home/End, bokstavhopp, Escape og Tab, klikk utenfor, nøyaktig tre valg og ingen Altinn-rolle),
 * «Alle enkelttilganger rollen gir» (alfabetisk og tematisk, dubletter slått sammen, valget huskes), varsel om stor overlapp med
 * en offisiell pakke (role=status, «Bruk pakken i stedet» med bekreftelse og Angre, «Ikke nå»), merket «Overflødig», kontrast og
 * tilgjengelighet på rolleredigeringen i alle 4 fargetemaer, eldre pakke med Altinn-rolle-kilde (vises merket, «Start med en kopi av» kopierer
 * ikke rolle-tilgangene, viser merknaden og kan lagres), enkelttilganger (bare tjenester som kan delegeres enkeltvis, handlinger
 * av og på), ny skreddersydd pakke for rollen (fra offisielle pakker og som enkelttilgang), ny skreddersydd pakke uten rolle fra
 * oversikten, søk i pakkene i oversikten og på tvers av roller i «Legg til eksisterende», rolleoversikt, samlet tilgang
 * (tall, overlapp, kilde «Enkelttilgang»), eksport (CSV, JSON, ArchiMate, Word og PDF-utskrift) med innhold, rapporter for én rolle,
 * én skreddersydd pakke og hele arbeidsområdet (utskriftsvisning, PDF, Word, ODT, HTML, Markdown, CSV, ODS, også i lesevisningen), «Vis som figur»
 * (alle rollens pakker markert, også dem skreddersydde pakker henter fra, i området med flest, og «Tilgangspakkene fra tilgangsprofilen ligger også i: …»),
 * deling (lesetilgang i en annen nettleserkontekst, ingen endringsknapper, skriving avvises), redaktør via invitasjon,
 * endringslogg med filter, innstillinger (uten valg for utfasede roller), utfasede roller og tjenester i eldre lagrede roller og
 * pakker (fjernes stille: vises ikke i noen form, gir ingen feil og er borte etter neste lagring; søkene i oversikten, skreddersydde
 * pakker i «Legg til», rollesøket i data-API-et, enkelttilganger og pakkens tjenester treffer dem ikke), Altinn-roller lagret fra
 * før (vises sist som «Altinn-roller (utfases)», kan fjernes, kan ikke legges til), navn «tilganger.no», logo, sidetittel og bunntekst på alle rolle-ruter (også lesevisning og feilside), bekreftelser (fokus på Avbryt,
 * Escape), fornyet delingslenke, fargetema, tastatur (Tab, mellomrom, piltaster, Escape), toppfeltet
 * Utforsk / Datakart / Roller, tilgjengelighet (axe-core når AXE_CORE er satt, og egne sjekker) på hvert skjermbildepunkt,
 * mobil og nettbrett (iPhone 13, iPad Mini og 360 px i lyst og mørkt tema: ingen vannrett rulling, ingen tekst oppå annen tekst,
 * 44 px trykkflate, se mobil.js), og ingen konsollfeil.
 * Avslutter med kode 0 når alt er grønt. */
'use strict';
const { chromium } = require('playwright');
const { medAdr, adrN } = require('./adresse-hjelp');
const { tilgjengelighet, axeKilde, beskrivBrudd } = require('./tilgjengelighet');
const { mobilsjekk, beskrivMobil, ENHETER } = require('./mobil');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const net = require('net');

const PORT = Number(process.argv[2] || 8796);
const BILDER = process.argv[3] || '';
if (BILDER) fs.mkdirSync(BILDER, { recursive: true });
const NAV = path.dirname(__dirname);
const BASIS = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'datanavigator-test-roller-js-'));
const LAGRING = path.join(TMP, 'lagring');
require('child_process').execFileSync('python3', [path.join(__dirname, 'bygg-testutgave.py'), '--tekster']); // tekstkatalogen til «Rediger tekster» er ikke i git
fs.writeFileSync(path.join(TMP, 'konfig.php'), `<?php return ['lagring' => ${JSON.stringify(LAGRING)}, 'epost' => ['metode' => 'logg'], 'skribenter' => ['per.eier@eksempel.kommune.no' => 'Per Eier'],
  'grenser' => ['epostMellomrom' => 1, 'epostPerTime' => 20, 'ipPerTime' => 200, 'invitasjonerPerTime' => 20]];\n`);
/* Testen leser og endrer filene i lagringen direkte (JSON). */
const lesFil = (fil) => JSON.parse(fs.readFileSync(fil, 'utf8'));
const skrivFil = (fil, data) => fs.writeFileSync(fil, JSON.stringify(data));

const EIER = 'per.eier@eksempel.kommune.no';
const RED = 'kari.redaktor@eksempel.kommune.no';

let ok = 0;
const feil = [];
const sjekk = (navn, betingelse, detalj = '') => {
  if (betingelse) { ok++; console.log('  ok   ' + navn); } else { feil.push(navn + (detalj ? ' – ' + detalj : '')); console.log('  FEIL ' + navn + (detalj ? ' – ' + String(detalj).slice(0, 400) : '')); }
};
/* Tilgjengelighet (WCAG 2.1 AA): på hvert skjermbildepunkt kjøres axe-core (når AXE_CORE peker på axe.min.js, se
   tilgjengelighet.js) og de egne sjekkene (kontrast for all tekst, navn og etiketter, overskrifter, alternativtekst). */
let tilgjSjekket = 0;
const bilde = async (side, navn, helside = true) => {
  await side.evaluate(() => Promise.race([Promise.allSettled(document.getAnimations().map((x) => x.finished)), new Promise((r) => { setTimeout(r, 1000); })])); // siden toner inn, og halvveis er kontrasten for lav
  const brudd = await tilgjengelighet(side);
  tilgjSjekket++;
  sjekk(`tilgjengelighet: ${navn}`, brudd.length === 0, beskrivBrudd(brudd));
  if (!BILDER) return;
  await side.waitForTimeout(500); // innfadingen er ferdig
  await side.screenshot({ path: path.join(BILDER, navn + '.png'), fullPage: helside });
};
/** Bare skjermbilde (når en mappe er oppgitt), uten egen tilgjengelighetssjekk; brukes der sjekken alt er gjort. */
const skjermbilde = async (side, navn, helside = true) => {
  if (!BILDER) return;
  await side.waitForTimeout(400);
  await side.screenshot({ path: path.join(BILDER, navn + '.png'), fullPage: helside });
};
/** Siste innloggings- eller invitasjonslenke i e-postloggen til adressen. */
const velgPassord = async (s) => { await s.fill('#r-nytt-passord', 'fire blå hester løper'); await s.click('#r-velg button[type=submit]'); };
function lenkeTil(epost) {
  const logg = fs.existsSync(path.join(LAGRING, 'epost.logg')) ? fs.readFileSync(path.join(LAGRING, 'epost.logg'), 'utf8') : '';
  let t = null;
  for (const d of logg.split(/^---- /m)) {
    const m = /#\/roller\/inn\/([A-Za-z0-9_-]{43})/.exec(d);
    if (d.includes(`Til: ${epost}\n`) && m) t = m[1];
  }
  return t;
}
const vent = (ms) => new Promise((r) => setTimeout(r, ms));
async function ventPaaPort() {
  for (let i = 0; i < 60; i++) {
    const oppe = await new Promise((r) => { const s = net.connect(PORT, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); });
    if (oppe) return;
    await vent(100);
  }
  throw new Error('Serveren startet ikke');
}
/** Venter til en rolle-rute er tegnet (ingen aria-busy, overskrift finnes). */
async function klar(side) {
  await side.waitForTimeout(60); // hashchange er behandlet
  await side.waitForFunction(() => !document.querySelector('#innhold[aria-busy]') && document.querySelector('#innhold .h1, #innhold .feil-tittel, #innhold .r-side'));
  await side.waitForTimeout(80);
}
async function gaa(side, hash) {
  await side.evaluate((h) => { location.hash = h; }, hash);
  await side.waitForFunction((h) => adr() === h || adr().startsWith(h), hash);
  await klar(side);
}
/** Ikonene i Ditt arbeidsområde: samtlige «E» har forklaringsboble og tilgjengelig navn, handlingsikonene har én setning for hele
 *  rekken som navn og boble, og ingen ikoner er fokuserbare inne i lenker og knapper. */
const ikonsjekk = async (side, hvor) => {
  const m = await side.evaluate(() => {
    const e = [...document.querySelectorAll('.e-svg')].filter((x) => x.checkVisibility());
    const hl = [...document.querySelectorAll('.k-hl')].filter((x) => x.checkVisibility());
    return { e: e.length, hl: hl.length, eFeil: e.filter((x) => { const b = x.closest('[data-boble]'); return !b || b.dataset.boble !== 'Enkelttilgang: kan delegeres som enkelttilgang.' || !/enkelttilgang/i.test(b.getAttribute('aria-label') || b.textContent); }).map((x) => x.parentElement.outerHTML.slice(0, 160)),
      alene: [...document.querySelectorAll('.enk-fest')].filter((f) => f.checkVisibility()).filter((f) => { const r = document.createRange(); r.selectNodeContents(f.previousSibling); return f.querySelector('.enk-ikon').getBoundingClientRect().top > [...r.getClientRects()].at(-1).bottom - 2; }).length,
      hlFeil: hl.filter((x) => x.getAttribute('aria-label') !== x.dataset.boble || !/^Du kan .+\.$/.test(x.dataset.boble)).map((x) => x.outerHTML.slice(0, 160)), inni: document.querySelectorAll('a[href] [tabindex], button [tabindex]').length };
  });
  sjekk(`ikonene i ${hvor}: alle «E» (${m.e}) og handlingsrekker (${m.hl}) har forklaringsboble og navn, og «E» står aldri alene på en ny linje`, !m.alene && m.e > 0 && m.hl > 0 && !m.eFeil.length && !m.hlFeil.length && !m.inni, JSON.stringify([m.eFeil[0], m.hlFeil[0], m.inni, m.alene]));
};
const tekst = (side, sel) => side.evaluate((s) => (document.querySelector(s) || {}).textContent || '', sel);
/** Åpner «Legg til»-menyen i rolleredigeringen og velger en type (pakke, skr, enkelt). */
async function leggTil(side, type) {
  await side.click('#r-legg-til');
  await side.click('#r-lt-' + type);
  await side.waitForSelector('#r-velger.r-velger-' + type);
}
/** Åpner tjenestene i en offisiell pakke i «Fra tilgangspakke»-velgeren i pakkeredigeringen. */
async function apnePakke(side, sok, id) {
  if (!(await side.$('#r-velger.r-velger-pakke:not([hidden])'))) await leggTil(side, 'pakke');
  await side.fill('#r-pakkesok', sok);
  if (await side.getAttribute('#r-apne-' + id, 'aria-expanded') !== 'true') await side.click('#r-apne-' + id);
  await side.waitForSelector(`.r-gruppe [data-kilde="pakke:${id}"]`);
}
/** Gruppene i «Tilganger i tilgangsprofilen», i rekkefølgen de står. */
const grupper = (side) => side.$$eval('#r-tilgliste .r-tgruppe', (l) => l.map((g) => g.dataset.gruppe).join(','));
/** Rader i listen uten typeetikett som tekst. */
const utenEtikett = (side) => side.$$eval('#r-tilgliste .r-trad', (l) => l.filter((r) => !/\S/.test((r.querySelector('.r-typeetikett') || {}).textContent || '')).length);
/** Etikettlinjen (.r-overlinje) i boksen har ikonet foran teksten (3D, aria-hidden) og står over tittelen. */
const etikettIkon = (side, boks, navn = '') => side.evaluate(([b, n]) => {
  const o = document.querySelector(b + ' .r-overlinje'), ik = o && o.querySelector('.et-ik[aria-hidden="true"] svg'), h1 = document.querySelector(b + ' h1');
  return !!ik && ik.matches('.kloss') && ik.getBoundingClientRect().width === 20 && (!n || o.textContent === n) && (!h1 || o.getBoundingClientRect().bottom <= h1.getBoundingClientRect().top + 1);
}, [boks, navn]);
const finnes = (side, sel) => side.evaluate((s) => !!document.querySelector(s), sel);
/** Navn, logo, favicon, sidetittel og bunntekst, og ingen gamle navn i det brukeren ser. Gir en liste med avvik. */
const BUNNTEKST = 'tilganger.no er et privat initiativ fra Magne Haagen Grøtting. Tjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.';
const merkevare = (side) => side.evaluate((bunn) => {
  const avvik = [];
  if ((document.querySelector('.topp .merke-navn') || {}).textContent !== 'tilganger.no') avvik.push('navn');
  if (['vei', 'oransje', 'hvit', 'gronn'].some((d) => !document.querySelector('.topp .merke svg .merke-' + d)) || document.querySelector('.merke-rute, .merke-fjell, .merke-sjo, .merke-skive, .merke-nord, .merke-sor, .merke-strek, .merke-ramme, .merke-nav, .merke-ring, .merke-nal, .merke-blad, .merke-hale')) avvik.push('logo');
  if (!document.querySelector('link[rel="icon"][href*="favicon.svg"]')) avvik.push('favicon');
  const b = document.querySelector('#bunn-privat');
  // bunnteksten: to avsnitt, der navnet er en lenke som åpnes i nytt vindu (det sies i skjult tekst)
  const bLenke = b && b.querySelector('a');
  const bTekst = b ? [...b.querySelectorAll('p')].map((p) => { const k = p.cloneNode(true); k.querySelectorAll('.skjult').forEach((x) => x.remove()); return k.textContent.trim(); }).join(' ') : '';
  if (!bLenke || bLenke.href !== 'https://magnehg.no/' || bLenke.target !== '_blank' || bLenke.rel !== 'noopener' || bLenke.textContent !== 'Magne Haagen Grøtting (åpnes i nytt vindu)') avvik.push('lenken i bunnteksten');
  if (!b || bTekst !== bunn || !b.checkVisibility()) avvik.push('bunntekst');
  if (!/ – tilganger.no$/.test(document.title)) avvik.push('tittel: ' + document.title);
  const sett = [document.body.innerText, document.title, ...[...document.querySelectorAll('[aria-label],[title],[placeholder]')]
    .flatMap((e) => ['aria-label', 'title', 'placeholder'].map((a) => e.getAttribute(a) || ''))].join('\n');
  if (/datanavigator/i.test(sett)) avvik.push('«Datanavigator» i teksten');
  if (/navigatoren/.test(sett)) avvik.push('«navigatoren» i teksten');
  return avvik;
}, BUNNTEKST);
/** Last ned via knappen og returner innhold og filnavn. */
async function lastNed(side, sel) {
  const [d] = await Promise.all([side.waitForEvent('download', { timeout: 10000 }), side.click(sel)]);
  const fil = await d.path();
  return { navn: d.suggestedFilename(), innhold: fs.readFileSync(fil, 'utf8') };
}

let server;
(async () => {
  server = spawn('php', ['-S', `127.0.0.1:${PORT}`, '-t', NAV, path.join(NAV, 'router.php')], {
    env: { ...process.env, DATANAVIGATOR_KONFIG: path.join(TMP, 'konfig.php') }, stdio: ['ignore', 'ignore', 'ignore'],
  });
  await ventPaaPort();
  const nettleser = medAdr(await chromium.launch());
  const konsoll = [];
  const nyKontekst = async () => {
    const k = await nettleser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
    await k.addInitScript(() => {
      if (!sessionStorage.getItem('test-init')) { localStorage.clear(); localStorage.setItem('navigator-tema', 'petrol'); sessionStorage.setItem('test-init', '1'); }
    });
    return k;
  };
  const lytt = (side, navn) => {
    side.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of (401|404|409|410)/.test(m.text())) konsoll.push(`${navn}: ${m.text()}`); });
    side.on('pageerror', (e) => konsoll.push(`${navn}: ${e.message}`));
  };
  const k1 = await nyKontekst();
  const side = await k1.newPage();
  lytt(side, 'eier');

  // ---------- RS00 forside ----------
  console.log('Forside og toppfelt');
  await side.goto(BASIS + '/#/roller');
  await klar(side);
  sjekk('forsiden har tittel og «Logg inn med e-post»', /Ditt arbeidsområde/.test(await tekst(side, '#innhold .h1')) && await finnes(side, '#r-til-logg-inn'));
  sjekk('forsiden har «obs: Ikke en funksjon i Altinn»', /Ikke en funksjon i Altinn/i.test(await tekst(side, '#innhold')));
  // Slagordet i Egne roller kommer fra roller-tekster.js (redigeres for seg); forsiden i Utforsk har «tilganger.no skaper …».
  sjekk('forsiden har slagordet «Skaper oversikt over virksomhetens Altinn-tilganger»', (await tekst(side, '#innhold .slagord')) === 'Skaper oversikt over virksomhetens Altinn-tilganger');
  sjekk('forsiden: navn, logo, tittel og bunntekst', (await merkevare(side)).length === 0, (await merkevare(side)).join(', '));
  sjekk('forsiden har ingen lenke til claude.ai', await side.evaluate(() => ![...document.querySelectorAll('#innhold a')].some((a) => a.href.includes('claude.ai/'))));
  const topp = await side.evaluate(() => [...document.querySelectorAll('.visning-valg')].map((a) => a.innerText.trim() + (a.getAttribute('aria-current') ? '*' : '')));
  sjekk('toppfeltet: Utforsk / Figurer / Ditt arbeidsområde / Finn virksomhet, Ditt arbeidsområde valgt', topp.join('|') === 'Utforsk|Figurer|Ditt arbeidsområde*|Finn virksomhet', topp.join('|'));
  // Områdevelgeren heter .omradevelger i nyere utgaver av index.html (.omrader før); begge godtas, men den må finnes og være skjult.
  sjekk('søk, nøkkeltall og områder er skjult i Roller', await side.evaluate(() => ['.sok', '.omrader, .omradevelger'].every((s) => { const e = document.querySelector(s); return !!e && !e.checkVisibility(); }) && !document.querySelector('.nokkeltall')));
  sjekk('toppfeltet sier «Ikke innlogget»', /Ikke innlogget/.test(await tekst(side, '#roller-konto')));
  sjekk('tittel i fanen', (await side.title()).startsWith('Ditt arbeidsområde'), await side.title());
  await bilde(side, 'RS00-forside');

  // ---------- RS01/RS02 logg inn ----------
  console.log('Innlogging');
  await side.click('#r-til-logg-inn');
  await klar(side);
  sjekk('logg inn: navn, logo, tittel og bunntekst', (await merkevare(side)).length === 0, (await merkevare(side)).join(', '));
  await side.fill('#r-epost', 'ikke-en-adresse');
  await side.click('#r-send-lenke');
  sjekk('ugyldig adresse gir feilmelding (role=alert)', /gyldig e-postadresse/i.test(await tekst(side, '#r-logginn-feil')), await tekst(side, '#r-logginn-feil'));
  await bilde(side, 'RS01-logg-inn', false);
  sjekk('innloggingen lenker til vilkårene og personvern', await side.locator('#r-godtar a').evaluateAll((l) => l.map((a) => new URL(a.href).pathname).join()) === '/vilkar,/personvern');
  await side.fill('#r-epost', EIER);
  await side.keyboard.press('Enter');
  sjekk('uten passord: melding om å skrive det', /Skriv passordet/.test(await tekst(side, '#r-logginn-feil')));
  await side.click('#r-send-lenke');
  await side.waitForSelector('#r-sendt');
  sjekk('«Sjekk e-posten din» med adressen', (await tekst(side, '#r-sendt')).includes(EIER));
  sjekk('«Send på nytt» venter', await side.isDisabled('#r-send-igjen'));
  sjekk('teksten sier at lenken virker i 30 minutter', /30 minutter/.test(await tekst(side, '#r-sendt')));
  await bilde(side, 'RS02-sendt', false);
  const t1 = lenkeTil(EIER);
  sjekk('e-postloggen har lenken', !!t1);

  // ---------- engangslenken ----------
  await side.goto(BASIS + '/#/roller/inn/' + t1);
  await side.waitForSelector('#r-velg');
  await side.fill('#r-nytt-passord', 'kort');
  await side.keyboard.press('Enter');
  sjekk('velg passord: for kort gir melding, og adressen vises', /minst 12 tegn/.test(await tekst(side, '#r-velg-feil')) && (await tekst(side, '#r-velg')).includes(EIER));
  await bilde(side, 'RS02-velg-passord', false);
  await velgPassord(side);
  await side.waitForFunction(() => /^#\/roller\/[0-9a-f]{20}$/.test(adr()));
  await klar(side);
  const aid = (await side.evaluate(() => adr())).split('/')[2];
  sjekk('passordet lagres, og arbeidsområdet åpnes: lenken logger inn og åpner arbeidsområdet (lenken er fjernet fra adressen)', !!aid && !(await side.evaluate(() => location.href)).includes(t1));

  // ---------- innlegg (Nyheter, tips og triks) og tekstene på Om-siden: skribenten er logget inn ----------
  {
    const kp = await nettleser.newContext({ viewport: { width: 1440, height: 1000 } });
    await kp.addInitScript((n) => localStorage.setItem('navigator-roller-nokkel', n), await side.evaluate(() => localStorage.getItem('navigator-roller-nokkel')));
    const p = await kp.newPage();
    p.on('console', (m) => { if (m.type() === 'error') konsoll.push('innlegg: ' + m.text()); });
    p.on('pageerror', (e) => konsoll.push('innlegg: ' + e.message));
    p.on('dialog', (d) => d.accept());
    const vent = () => p.waitForFunction(() => document.querySelector('#innhold .h1') && !document.querySelector('#innhold[aria-busy]'));
    // «Rediger tekster» på nettstedet
    let gk = await nettleser.newContext({ viewport: { width: 390, height: 800 } }); let g = await gk.newPage();
    g.on('pageerror', (e) => konsoll.push('tekster: ' + e.message));
    const lastet = []; g.on('request', (r) => lastet.push(r.url()));
    await g.goto(BASIS + '/#/'); await g.waitForSelector('#innhold .h1'); await g.waitForLoadState('networkidle');
    sjekk('tekster: uten endrede tekster lastes ingenting ekstra for den som leser, og knappen vises ikke', !lastet.some((u) => /assets\/(navigator-tekst|tekster)/.test(u)) && !(await g.isVisible('#tu-rediger')));
    await p.goto(BASIS + '/#/'); await vent(); await p.waitForSelector('#tu-rediger:visible');
    await bilde(p, 'TEK1-knapp', false);
    await p.click('#tu-rediger');
    await p.click('#innhold .h1');
    await p.waitForSelector('#tu-tekstfelt');
    const gammelH1 = (await p.textContent('#tu-tekstfelt')).trim();
    await p.keyboard.press('Control+A'); await p.keyboard.type('Hei på deg'); await bilde(p, 'TEK2-dialog', false);
    await p.click('#tu-lagre-tekst'); await p.waitForSelector('.tu-dialog', { state: 'detached' });
    await gk.close(); gk = await nettleser.newContext({ viewport: { width: 390, height: 800 } }); g = await gk.newPage(); // (svaret til den som leser, mellomlagres i ett minutt)
    await g.goto(BASIS + '/#/'); await g.waitForFunction(() => document.querySelector('#innhold .h1')?.textContent.trim() === 'Hei på deg', null, { timeout: 10000 }).catch(() => {});
    sjekk('tekster: skribenten endrer overskriften på forsiden, og alle ser den', (await g.textContent('#innhold .h1')).trim() === 'Hei på deg' && !(await g.isVisible('#tu-rediger')) && !(await g.isVisible('#tu-endrede')), await g.textContent('#innhold .h1'));
    await p.click('#tu-endrede'); await p.click('.tu-endrede-liste button'); await p.waitForFunction(() => /Ingen tekster/.test(document.querySelector('.tu-endrede-liste').textContent));
    await p.keyboard.press('Escape');
    sjekk('tekster: «Tilbakestill» gir originalen', (await p.textContent('#innhold .h1')).trim() === gammelH1, gammelH1);
    await p.evaluate(() => { localStorage.setItem('x', localStorage.getItem('navigator-roller-nokkel')); localStorage.removeItem('navigator-roller-nokkel'); location.hash = '#/om'; });
    await p.waitForSelector('#tu-rediger', { state: 'hidden' });
    sjekk('tekster: knappen forsvinner ved utlogging', !(await p.isVisible('#tu-endrede')));
    await p.evaluate(() => { localStorage.setItem('navigator-roller-nokkel', localStorage.getItem('x')); localStorage.removeItem('x'); });
    await gk.close();
    await p.goto(BASIS + '/#/tips'); await vent();
    await p.click('a[href="/tips/ny"]');
    await p.selectOption('#skriv-kategori', 'tips');
    await p.fill('#skriv-tittel', 'Se på hovedadministrator');
    await p.click('#skriv-tekst');
    await p.keyboard.type('Les om ');
    await p.click('.skriv-linje button:has-text("Lenke")');
    await p.fill('#skriv-sok', 'hovedadmin');
    await p.click('.skriv-treff:has-text("Hovedadministrator")');
    await p.keyboard.type('og ');
    await p.click('.skriv-linje button:has-text("Fet")');
    await p.keyboard.type('mer');
    await p.click('.skriv-linje button:has-text("Fet")');
    await p.keyboard.press('Enter');
    await p.click('.skriv-linje button:has-text("Punktliste")');
    await p.keyboard.type('<b>en</b>'); await p.keyboard.press('Enter'); await p.keyboard.type('to_a*b*[[c]]');
    await bilde(p, 'INN1-skriv', false);
    await p.goto(BASIS + '/#/tips/rediger/endringer'); await p.waitForFunction(() => document.querySelector('#skriv-tittel')?.value.startsWith('Følg'));
    await p.click('.skriv-lagre a:has-text("Avbryt")'); // skal ikke ta med seg det andre innlegget
    await p.goto(BASIS + '/#/tips/ny'); await p.waitForFunction(() => document.querySelector('#skriv-tittel')?.value.startsWith('Se')); await p.reload(); await vent();
    sjekk('innlegg: teksten er der etter omlasting', /fortsetter på tekst/.test(await p.textContent('.skriv')) && await p.inputValue('#skriv-kategori') === 'tips' && /Les om Hovedadministrator og mer/.test((await p.textContent('#skriv-tekst')).replace(/\s+/g, ' ')));
    await p.click('button:has-text("Legg ut")');
    await p.waitForFunction(() => document.querySelectorAll('#innhold article.tips').length === 3); await vent();
    const ut = await p.evaluate(() => document.querySelector('article.tips').innerHTML);
    sjekk('innlegg: lagt ut med lenke til pakken, fet skrift og punktliste, og HTML som tekst', /<a href="\/pakke\/hovedadministrator"[^>]*>Hovedadministrator<\/a> og <strong>mer<\/strong>/.test(ut) && /<ul><li>&lt;b&gt;en&lt;\/b&gt;<\/li><li>to_a\*b\*\[\[c\]\]<\/li><\/ul>/.test(ut) && /Tips og triks, .*Per Eier/s.test(ut), ut);
    sjekk('innlegg: lagret som type og id, ikke som adresse', /\[\[pakke:hovedadministrator\]\] og \*\*mer\*\*\\n\\n- <b>en/.test(fs.readFileSync(path.join(LAGRING, 'innlegg.json'), 'utf8')), fs.readFileSync(path.join(LAGRING, 'innlegg.json'), 'utf8'));
    await bilde(p, 'INN2-tips', false);
    await p.goto(BASIS + '/#/pakke/hovedadministrator'); await p.waitForSelector('#nytt li');
    sjekk('innlegg: siden til pakken viser innlegget som lenker til den', /Se på hovedadministrator/.test(await p.textContent('#nytt')));
    await bilde(p, 'INN3-pakke', false);
    // Lenker i et innlegg som redigeres. Innlegget settes inn gjennom API-et, og det som lagres, leses derfra.
    const innleggApi = (metode, id, kropp) => p.evaluate(async ([m, i, k]) => (await fetch('/api/innlegg' + (i ? '/' + i : ''), { method: m, headers: { 'Content-Type': 'application/json', 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel') }, body: k && JSON.stringify(k) })).json(), [metode, id, kropp]);
    const rediger = async (tekst, gjor) => {
      const x = await innleggApi('POST', '', { tittel: 'Lenkeprøve', tekst, utkast: true });
      await p.goto(BASIS + '/#/tips/rediger/' + x.id); await p.waitForFunction(() => document.querySelector('#skriv-tittel')?.value === 'Lenkeprøve');
      await gjor(x);
      await p.click('.skriv-lagre button:has-text("utkast")');
      await p.waitForFunction((h) => adr() === h, '#/tips/' + x.id); await vent();
      const ut = (await innleggApi('GET')).innlegg.find((y) => y.id === x.id);
      await innleggApi('DELETE', x.id, { endret: ut.endret });
      return ut.tekst;
    };
    const velg = (sel, fra = 0, til = null) => p.evaluate(([s, a, b]) => { const n = document.querySelector('#skriv-tekst ' + s).firstChild; document.querySelector('#skriv-tekst').focus(); getSelection().setBaseAndExtent(n, a, n, b ?? n.length); }, [sel, fra, til]);
    const lenkTil = async (sok, treff) => { await p.click('.skriv-linje button:has-text("Lenke")'); await p.fill('#skriv-sok', sok); await p.click(`.skriv-treff:has-text("${treff}")`); };
    const l1 = await rediger('Se [Kasse to](https://a.no/) her.', async () => { await velg('a'); await lenkTil('endringer', 'Endringer'); });
    sjekk('innlegg: en ekstern lenke som byttes, tar ikke med «(åpnes i nytt vindu)»', l1 === 'Se [[side:endringer|Kasse to]] her.', l1);
    const l2 = await rediger('Se [[side:endringer]] og [Kasse](https://a.no/) nå.', async () => { for (const [s, k] of [['a[data-obj]', 'Fet'], ['a.ekstern', 'Kursiv']]) { await velg(s); await p.click(`.skriv-linje button:has-text("${k}")`); } });
    sjekk('innlegg: fet og kursiv på en lenke blir lagret', l2 === 'Se **[[side:endringer]]** og _[Kasse](https://a.no/)_ nå.', l2);
    const l3 = await rediger('Kjør `npm` nå.', async () => { await p.click('#skriv-tekst'); await p.keyboard.press('Control+a'); await lenkTil('https://x.no/a\\_b', 'https://x.no'); });
    sjekk('innlegg: kode og omvendt skråstrek i en lenke ødelegger ikke teksten', l3 === '[Kjør npm nå.](https://x.no/a%5C_b)', l3);
    const l4 = await rediger('Se [[pakke:borte|Gammel pakke]] her.', async () => { await velg('[data-obj]', 0, 6); await lenkTil('endringer', 'Endringer'); });
    sjekk('innlegg: en ny lenke på en del av en død lenke bytter hele', /^Se \[\[side:endringer(\|Gammel( pakke)?)?\]\]\s?her\.$/.test(l4), l4);
    const l5 = await rediger('Første.', async (x) => {
      await innleggApi('PUT', x.id, { tittel: 'Lenkeprøve', tekst: 'Andre.', utkast: true, endret: x.endret });
      await p.click('.skriv-lagre a:has-text("Avbryt")'); await vent();
      await p.goto(BASIS + '/#/tips/rediger/' + x.id); await p.waitForFunction(() => /Andre/.test((document.querySelector('#skriv-tekst') || {}).textContent));
    });
    sjekk('innlegg: «Rediger» henter den siste teksten, også når den er endret et annet sted', l5 === 'Andre.', l5);
    // Om-siden: lagre hver del uten endringer. Teksten, tallene og tabellene skal være de samme etterpå.
    await p.goto(BASIS + '/#/om'); await p.waitForSelector('#om-hva .tips-valg button');
    const les = () => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#innhold .om section')].map((s) => [s.id, {
      begreper: [...s.querySelectorAll('dl, dt, dd, dd ul')].map((e) => e.tagName).join(),
      tekst: s.textContent.replace(/\s+/g, ''), faste: [...s.querySelectorAll('[data-fast]')].map((e) => e.outerHTML), lenker: [...s.querySelectorAll('a')].map((a) => adr(a.getAttribute('href'))) }])));
    const for_ = await les();
    for (const id of Object.keys(for_)) {
      await p.click(`#${id} .tips-valg button`);
      if (id === 'om-hva') { await p.waitForSelector('#skriv-tittel'); await bilde(p, 'INN4-om', false); }
      await p.click('.skriv-lagre button[type="submit"]');
      await p.waitForSelector(`#${id} .tips-valg button`);
    }
    const etter = await les();
    const ulike = Object.keys(for_).filter((id) => JSON.stringify(for_[id]) !== JSON.stringify(etter[id]));
    sjekk('Om-siden: alle delene kan lagres uten at tekst, lenker, tall eller tabeller går tapt', Object.keys(for_).length === 12 && !ulike.length, ulike.map((id) => {
      const k = ['begreper', 'tekst', 'faste', 'lenker'].find((n) => JSON.stringify(for_[id][n]) !== JSON.stringify(etter[id][n])); const [a, b] = [for_, etter].map((x) => JSON.stringify(x[id][k]));
      const i = [...a].findIndex((c, j) => c !== b[j]); return `${id}.${k}: ${a.slice(Math.max(0, i - 30), i + 50)} → ${b.slice(Math.max(0, i - 30), i + 50)}`; }).join(' | '));
    await p.click('#om-hva .tips-valg button');
    await p.fill('#skriv-tittel', 'Hva dette er');
    await p.click('.skriv-lagre button[type="submit"]');
    await p.waitForSelector('#om-hva .tips-valg button');
    const u = await (await nettleser.newContext()).newPage();
    await u.goto(BASIS + '/#/om'); await u.waitForSelector('#om-hva');
    sjekk('Om-siden: andre ser den nye overskriften, også i innholdslisten, uten «Rediger»', /Hva dette er/.test(await u.textContent('#om-hva h2')) && /Hva dette er/.test(await u.textContent('.om-toc')) && !(await u.$('.tips-valg')));
    await u.context().close();
    await p.click('#om-hva .tips-valg button');
    await p.click('button:has-text("Opprinnelig tekst")');
    await p.waitForFunction(() => /Hva tilganger.no er/.test((document.querySelector('#om-hva h2') || {}).textContent));
    sjekk('Om-siden: «Opprinnelig tekst» gir teksten fra koden tilbake', (await les())['om-hva'].tekst === for_['om-hva'].tekst);
    // Felt fjernes, kapitler slettes, hentes tilbake og legges til.
    await p.click('#om-hva .tips-valg button');
    await p.click('#skriv-tekst .kjede .skriv-fjern');
    await p.click('.skriv-lagre button[type="submit"]');
    await p.waitForSelector('#om-hva .tips-valg button');
    sjekk('Om-siden: et felt kan fjernes i editoren', !(await p.$('#om-hva .kjede')) && /Kjeden kan leses/.test(await p.textContent('#om-hva')) && !/×/.test(await p.textContent('#om-hva')));
    for (const id of ['om-hva', 'om-lisenser']) { await p.click(`#${id} button:has-text("Slett")`); await p.waitForFunction((x) => !document.getElementById(x) && document.querySelector('.om-nytt'), id); }
    const toc = () => p.$$eval('.om-toc li', (l) => l.map((x) => x.textContent).join('|'));
    sjekk('Om-siden: et slettet kapittel er borte, og de andre får nye numre', /^1Hvem som står bak\|2Slik henger dataene sammen\|3Slik kommer dataene hit\|4Enkelttilganger\|5Roller/.test(await toc()) && (await p.textContent('#om-enkelttilganger h2')).startsWith('4. '), await toc());
    await p.click('button:has-text("Hent tilbake «Hva")');
    await p.waitForSelector('#om-hva .tips-valg button');
    sjekk('Om-siden: et slettet kapittel kan hentes tilbake med teksten det hadde', !(await p.$('#om-hva .kjede')) && /Kjeden kan leses/.test(await p.textContent('#om-hva')));
    await p.click('button:has-text("Nytt kapittel")');
    await p.fill('#skriv-tittel', 'Spørsmål og svar');
    await p.click('#skriv-tekst'); await p.keyboard.type('Første svar.');
    await p.click('.skriv-lagre button[type="submit"]');
    await p.waitForSelector('[id^=om-ny-] .tips-valg button');
    sjekk('Om-siden: et nytt kapittel står sist, med nummer i innholdslisten', /11Spørsmål og svar$/.test(await toc()) && /Første svar/.test(await p.textContent('[id^=om-ny-]')), await toc());
    await bilde(p, 'INN5-om-kapitler');
    await p.click('[id^=om-ny-] button:has-text("Slett")');
    await p.waitForFunction(() => !document.querySelector('[id^=om-ny-]') && document.querySelector('.om-nytt'));
    sjekk('Om-siden: et nytt kapittel kan slettes', !/Spørsmål/.test(await toc()));
    // En lagret tekst som bare er et felt som er fjernet fra koden, viser teksten fra koden.
    await p.evaluate(async () => { await fetch('/api/innlegg/om-mangler', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel') }, body: JSON.stringify({ tittel: 'Mangler i datafilene', tekst: '[[fast:mangler]]', endret: ((await (await fetch('/api/innlegg')).json()).tekster['om-mangler'] || {}).endret || null }) }); });
    await p.goto(BASIS + '/#/tips'); await p.reload(); await p.goto(BASIS + '/#/om'); await p.waitForSelector('#om-mangler .tips-valg button');
    sjekk('Om-siden: egen tittel beholdes når feltet i teksten ikke finnes lenger', /Mangler i datafilene/.test(await p.textContent('#om-mangler h2')) && await p.locator('#om-mangler li').count() > 2, await p.textContent('#om-mangler'));
    await kp.close();
  }
  sjekk('tomt arbeidsområde (RS08)', /Ingen tilgangsprofiler ennå/.test(await tekst(side, '#innhold .h1')), await tekst(side, '#innhold .h1'));
  sjekk('toppfeltet viser adressen og Eier', (await tekst(side, '#roller-konto')).includes(EIER) && /Eier/.test(await tekst(side, '#roller-konto')), await tekst(side, '#roller-konto'));
  sjekk('nøkkelen lagres i localStorage', await side.evaluate(() => !!localStorage.getItem('navigator-roller-nokkel')));
  await bilde(side, 'RS08-tom');
  const k3 = await nyKontekst();
  const sideX = await k3.newPage();
  lytt(sideX, 'brukt');
  await sideX.goto(BASIS + '/#/roller/inn/' + t1);
  await klar(sideX);
  sjekk('brukt lenke (RS03): forklaring og ny lenke', /allerede brukt/i.test(await tekst(sideX, '#innhold .h1')) && await finnes(sideX, '.r-lenkefeil #r-epost'), await tekst(sideX, '#innhold .h1'));
  await bilde(sideX, 'RS03-lenke-brukt', false);
  await sideX.goto(BASIS + '/#/roller/inn/kort');
  await klar(sideX);
  sjekk('ugyldig lenke gir egen melding', /ugyldig|ufullstendig/i.test(await tekst(sideX, '#innhold')));
  await k3.close();

  // ---------- innstillinger: navn ----------
  await gaa(side, `#/roller/${aid}/innstillinger`);
  await side.fill('#r-wsnavn', 'Eksempel kommune – oppvekst');
  await side.click('#r-lagre-wsnavn');
  await side.waitForFunction(() => /oppvekst/.test(document.querySelector('.r-wsnavn').textContent));
  sjekk('arbeidsområdet har fått nytt navn', true);

  // ---------- RS09 ny rolle ----------
  console.log('Rolle med pakke, Altinn-rolle og enkelttilganger');
  await gaa(side, `#/roller/${aid}`);
  await side.click('#r-ny-rolle');
  await klar(side);
  sjekk('ny rolle: «Ikke lagret ennå»', /ikke lagret ennå/i.test(await tekst(side, '#r-rolle-status')));
  await side.click('#r-lagre-rolle');
  sjekk('lagre uten navn gir feil', /navn/i.test(await tekst(side, '#r-rolle-feil')));
  await side.fill('#r-rolle-navn', 'Skoleleder');
  await side.fill('#r-rolle-ansvarlig', 'Kommunalsjef oppvekst');
  await side.fill('#r-rolle-behov', 'Rektor i grunnskolen med personalansvar og ansvar for SFO.');
  sjekk('hjelpetekstene sier ikke personnavn / personopplysninger', /personnavn/i.test(await tekst(side, '#r-rolle-ansvarlig-hjelp')) && /personopplysninger/i.test(await tekst(side, '#r-rolle-behov-hjelp')));
  // «Legg til»-menyen (WAI-ARIA menyknapp) med tastatur.
  const menyvalg = await side.$$eval('#r-legg-til-meny [role=menuitem]', (l) => l.map((x) => x.querySelector('.r-menyvalg-navn').textContent));
  sjekk('«Legg til» er en menyknapp (aria-haspopup=menu, aria-expanded=false, menyen skjult)', await side.getAttribute('#r-legg-til', 'aria-haspopup') === 'menu'
    && await side.getAttribute('#r-legg-til', 'aria-expanded') === 'false' && await side.isHidden('#r-legg-til-meny'));
  sjekk('«Legg til»: nøyaktig tre valg i fast rekkefølge, ingen Altinn-rolle', menyvalg.join('|') === 'Tilgangspakke|Skreddersydd tilgangspakke|Enkelttilgang', menyvalg.join('|'));
  const aktiv = () => side.evaluate(() => document.activeElement.id);
  await side.focus('#r-legg-til');
  await side.keyboard.press('Enter');
  sjekk('meny: Enter åpner menyen med fokus på første valg', await side.getAttribute('#r-legg-til', 'aria-expanded') === 'true' && await side.isVisible('#r-legg-til-meny') && await aktiv() === 'r-lt-pakke', await aktiv());
  const sti = [];
  for (const tast of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'Home', 'End', 's', 't']) { await side.keyboard.press(tast); sti.push(await aktiv()); }
  sjekk('meny: piltastene går rundt, Home/End, og en bokstav hopper til valget som starter med den',
    sti.join(',') === 'r-lt-skr,r-lt-enkelt,r-lt-pakke,r-lt-enkelt,r-lt-pakke,r-lt-enkelt,r-lt-skr,r-lt-pakke', sti.join(','));
  await side.keyboard.press('Escape');
  sjekk('meny: Escape lukker menyen og setter fokus på knappen', await side.isHidden('#r-legg-til-meny') && await side.getAttribute('#r-legg-til', 'aria-expanded') === 'false' && await aktiv() === 'r-legg-til');
  await side.keyboard.press('ArrowUp');
  sjekk('meny: pil opp på knappen åpner med fokus på siste valg', await aktiv() === 'r-lt-enkelt', await aktiv());
  await side.keyboard.press('Tab');
  sjekk('meny: Tab lukker menyen', await side.isHidden('#r-legg-til-meny') && await side.getAttribute('#r-legg-til', 'aria-expanded') === 'false');
  await side.click('#r-legg-til');
  sjekk('meny: klikk åpner med fokus på første valg', await side.isVisible('#r-legg-til-meny') && await aktiv() === 'r-lt-pakke');
  await side.click('#r-rolle-navn');
  sjekk('meny: klikk utenfor lukker menyen', await side.isHidden('#r-legg-til-meny') && await side.getAttribute('#r-legg-til', 'aria-expanded') === 'false');
  await side.focus('#r-legg-til');
  await side.keyboard.press('ArrowDown');
  await side.keyboard.press('Enter');
  await side.waitForSelector('#r-velger.r-velger-pakke');
  sjekk('meny: Enter på «Tilgangspakke» åpner pakkevelgeren med fokus i søkefeltet', await aktiv() === 'r-pakkesok' && await side.isHidden('#r-legg-til-meny'), await aktiv());
  await side.fill('#r-pakkesok', 'sfo');
  await side.waitForSelector('#r-pakketreff .r-treff');
  await side.click('#r-pakketreff button[aria-label="Legg til SFO-leder"]');
  await side.waitForSelector('#r-gr-pakker [data-pakke="sfo-leder"]');
  sjekk('pakken SFO-leder er valgt (gruppen Offisielle tilgangspakker)', /SFO-leder/.test(await tekst(side, '#r-gr-pakker')) && /Offisielle tilgangspakker \(1\)/.test(await tekst(side, '#r-gr-pakker-t')), await tekst(side, '#r-gr-pakker'));
  sjekk('fokus tilbake i søkefeltet etter «Legg til»', await side.evaluate(() => document.activeElement.id === 'r-pakkesok'));
  await side.waitForFunction(() => /er lagt til i tilgangsprofilen/.test(document.querySelector('#r-tilg-melding').textContent));
  sjekk('live-melding (role=status): «SFO-leder» er lagt til i tilgangsprofilen', /«SFO-leder» er lagt til i tilgangsprofilen/.test(await tekst(side, '#r-tilg-melding')) && await side.getAttribute('#r-tilg-melding', 'role') === 'status');
  sjekk('raden har typeetiketten «Offisiell pakke» som tekst', /Offisiell pakke/i.test(await tekst(side, '#r-gr-pakker .r-typeetikett')));
  await side.keyboard.press('Escape');
  sjekk('Escape i velgeren (tomt felt etter Escape) lukker den med fokus på «Legg til»', await side.isHidden('#r-velger') || (await side.keyboard.press('Escape'), await side.isHidden('#r-velger')));
  sjekk('… og fokus står på «Legg til»', await aktiv() === 'r-legg-til', await aktiv());
  // Enkelttilgang som ikke kan delegeres enkeltvis finnes ikke i søket.
  await side.keyboard.press('ArrowDown');
  await side.keyboard.press('e');
  await side.keyboard.press('Enter');
  await side.waitForSelector('#r-velger.r-velger-enkelt');
  sjekk('meny: bokstaven «e» og Enter åpner velgeren for enkelttilganger med fokus i søkefeltet', await aktiv() === 'r-enkeltsok', await aktiv());
  await side.fill('#r-enkeltsok', 'bestill_tilsyn');
  await side.waitForTimeout(400);
  sjekk('tjeneste som ikke kan delegeres enkeltvis kan ikke velges', !(await tekst(side, '#r-enkelttreff')).includes('bestill_tilsyn'), await tekst(side, '#r-enkelttreff'));
  await side.fill('#r-enkeltsok', 'sykefraværsoppfølging til arbeidsgiver');
  await side.waitForSelector('#r-enkelttreff button');
  await side.click('#r-enkelttreff button[aria-label^="Legg til Meldinger om sykefraværsoppfølging"]');
  await side.waitForSelector('#r-enkeltliste [data-tjeneste="nav_syfo_dialog"]');
  const hl1 = await side.$$eval('#r-enkeltliste [data-tjeneste="nav_syfo_dialog"] .r-hl', (b) => b.map((x) => x.getAttribute('aria-pressed')));
  sjekk('enkelttilgangen får alle handlingene Altinn gir (4, på)', hl1.length === 4 && hl1.every((x) => x === 'true'), hl1.join(','));
  sjekk('samlet liste: offisielle pakker før enkelttilganger, typeetikett på hver rad', await grupper(side) === 'pakke,enkelt' && await utenEtikett(side) === 0, await grupper(side));
  sjekk('samlet liste: «Tilganger i tilgangsprofilen (2)»', /Tilganger i tilgangsprofilen \(2\)/.test(await tekst(side, '#r-tilganger-t')), await tekst(side, '#r-tilganger-t'));
  // Tastatur: Tab til handlingsknapp og slå av med mellomrom.
  await side.focus('#r-e-nav_syfo_dialog-read');
  await side.keyboard.press('Tab');
  const fokusId = await side.evaluate(() => document.activeElement.id);
  await side.keyboard.press(' ');
  await side.waitForTimeout(100);
  sjekk('tastatur: Tab til neste handling og mellomrom slår den av', fokusId === 'r-e-nav_syfo_dialog-write' && await side.getAttribute('#r-e-nav_syfo_dialog-write', 'aria-pressed') === 'false'
    && await side.evaluate(() => document.activeElement.id) === 'r-e-nav_syfo_dialog-write', fokusId);
  sjekk('status sier at endringene ikke er lagret', /endringer som ikke er lagret/.test(await tekst(side, '#r-rolle-status')));
  await side.click('#r-lagre-rolle');
  await side.waitForFunction(() => /^#\/roller\/[0-9a-f]{20}\/rolle\/r[0-9a-f]+$/.test(adr()));
  await klar(side);
  const rid = (await side.evaluate(() => adr())).split('/').pop();
  sjekk('rollen er lagret («Sist lagret … av …»)', (await tekst(side, '#r-rolle-status')).includes(' av ' + EIER), await tekst(side, '#r-rolle-status'));
  const lagret = await side.evaluate(async ([a, r]) => {
    const s = await fetch(`/api/arbeidsomrade/${a}`, { headers: { 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel') } });
    return (await s.json()).roller.find((x) => x.id === r);
  }, [aid, rid]);
  sjekk('enkelttilgangen er lagret uten Skriv', JSON.stringify(lagret.enkelttilganger) === JSON.stringify([{ tjeneste: 'nav_syfo_dialog', handlinger: ['read', 'subscribe', 'access'] }]), JSON.stringify(lagret.enkelttilganger));
  sjekk('samlet-linjen på rollen viser tall', /Samlet tilgang:/.test(await tekst(side, '.r-samletlinje')) && /\d+\s*tjenester/.test(await tekst(side, '.r-samletlinje')));
  sjekk('samlet-linjen: ingen merknad om utdaterte tall når alt er lagret', await side.isHidden('.r-samletlinje .r-ulagret-tall'));
  await side.click('#r-e-nav_syfo_dialog-write');
  sjekk('samlet-linjen: «Lagre for å oppdatere tallene» så snart noe er endret', await side.isVisible('.r-samletlinje .r-ulagret-tall')
    && /Lagre for å oppdatere tallene/.test(await tekst(side, '.r-samletlinje')), await tekst(side, '.r-samletlinje'));
  await side.click('#r-e-nav_syfo_dialog-write');
  await side.click('#r-lagre-rolle');
  await side.waitForFunction(() => /Sist lagret/.test(document.querySelector('#r-rolle-status').textContent));
  sjekk('samlet-linjen: merknaden forsvinner etter lagring', await side.isHidden('.r-samletlinje .r-ulagret-tall'));

  // ---------- RS11 ny skreddersydd pakke ----------
  console.log('Skreddersydd pakke');
  await leggTil(side, 'skr');
  sjekk('«Skreddersydd tilgangspakke» uten andre pakker: fokus på «Lag ny skreddersydd tilgangspakke»', await side.evaluate(() => document.activeElement.id) === 'r-ny-skr');
  await side.click('#r-ny-skr');
  await side.waitForFunction(() => adr().endsWith('/ny-pakke'));
  await klar(side);
  sjekk('ny pakke: «for rollen Skoleleder»', /Skoleleder/.test(await tekst(side, '.r-redhode .r-overlinje')));
  sjekk('ny pakke: rolleikonet foran «For rollen …»', await etikettIkon(side, '.r-redhode'));
  sjekk('ny pakke: «Legg til» har Fra tilgangspakke / Fra tjeneste / Enkelttilgang', (await side.$$eval('#r-legg-til-meny .r-menyvalg-navn', (t) => t.map((x) => x.textContent))).join('|') === 'Fra tilgangspakke|Fra tjeneste|Enkelttilgang');
  await leggTil(side, 'pakke');
  sjekk('ny pakke for en tilgangsprofil: pakkene i profilen vises uten søk', await finnes(side, '#r-apne-sfo-leder'));
  await side.fill('#r-pakke-navn', 'Skoleleder standard');
  await side.fill('#r-pakke-beskrivelse', 'Daglig drift av grunnskole.');
  await apnePakke(side, 'skole', 'skoleleder');
  const forste = await side.$$eval('.r-gruppe [data-kilde="pakke:skoleleder"] .r-avkryss:not([disabled])', (x) => x.slice(0, 3).map((b) => b.id));
  for (const id of forste) await side.check('#' + id);
  await side.waitForTimeout(150);
  const iPakken = await side.$$eval('#r-tilgliste .r-trad', (l) => l.length);
  sjekk('tre tjenester fra pakken Skoleleder er i pakken', iPakken === 3, String(iPakken));
  // Én tjeneste fra SFO-leder, som rollen også har som Altinn-pakke (gir overlapp i samlet tilgang).
  await apnePakke(side, 'sfo', 'sfo-leder');
  await side.check((await side.$$eval('.r-gruppe [data-kilde="pakke:sfo-leder"] .r-avkryss:not([disabled])', (x) => '#' + x[0].id)));
  await side.waitForTimeout(150);
  // Handlingene kan slås av én og én på raden i listen (en pakke gir aldri mer enn kilden).
  const hlKnapp = await side.$$eval('#r-tilgliste [data-kilde="pakke:sfo-leder"] .r-hl[aria-pressed="true"]', (x) => x.map((b) => '#' + CSS.escape(b.id)));
  if (hlKnapp.length > 1) await side.click(hlKnapp[hlKnapp.length - 1]);
  sjekk('handlingen er slått av i raden, og fokus står på knappen', hlKnapp.length < 2 || (await side.getAttribute(hlKnapp[hlKnapp.length - 1], 'aria-pressed') === 'false' && '#' + await side.evaluate(() => CSS.escape(document.activeElement.id)) === hlKnapp[hlKnapp.length - 1]));
  sjekk('ny pakke: bunnlinjen har ikke «null»', !/null/.test(await tekst(side, '.r-samletlinje')), await tekst(side, '.r-samletlinje'));
  // «Velg alle» og «Fjern alle» i en pakke; valgene som var der fra før, beholdes.
  await apnePakke(side, 'oppvekst', 'barnehageeier');
  const antallBe = () => side.$$eval('#r-tilgliste [data-kilde="pakke:barnehageeier"]', (l) => l.length);
  const kanBe = await side.$$eval('.r-gruppe [data-kilde="pakke:barnehageeier"] .r-avkryss:not([disabled])', (l) => l.length);
  await side.click('#r-alle-barnehageeier');
  sjekk('«Velg alle» legger til alle tjenestene i pakken, og fokus blir på knappen', await antallBe() === kanBe && kanBe > 1 && await side.evaluate(() => document.activeElement.id) === 'r-alle-barnehageeier', `${await antallBe()} av ${kanBe}`);
  sjekk('knappen heter nå «Fjern alle»', /Fjern alle/.test(await tekst(side, '#r-alle-barnehageeier')));
  await side.click('#r-alle-barnehageeier');
  sjekk('«Fjern alle» fjerner bare tjenestene fra den pakken', await antallBe() === 0 && (await side.$$eval('#r-tilgliste .r-trad', (l) => l.length)) === 4);
  // Altinn-roller er utfaset som kilde: bare Altinn-pakker og enkelttilgang tilbys.
  await side.click('#r-lukk-velger');
  sjekk('«Ferdig» lukker velgeren med fokus på «Legg til»', await side.isHidden('#r-velger') && await side.evaluate(() => document.activeElement.id) === 'r-legg-til');
  await leggTil(side, 'tjeneste');
  sjekk('«Fra tjeneste»: teksten sier at roller ikke kan velges', /Roller kan ikke velges/.test(await tekst(side, '#r-velger')), await tekst(side, '#r-velger'));
  await side.fill('#r-tjenestesok', 'varslingsadresser for virksomheter');
  await side.click('#r-velg-altinn-profil-api-varslingsdaresser-for-virksomheter');
  await side.waitForSelector('#r-velger [data-tjeneste="altinn-profil-api-varslingsdaresser-for-virksomheter"][data-kilde^="pakke:"]');
  const rkilder = await side.$$eval('#r-velger .r-tjrad[data-tjeneste="altinn-profil-api-varslingsdaresser-for-virksomheter"]', (l) => l.map((x) => x.dataset.kilde));
  sjekk('pakkeeditoren: tjeneste som gis av både Altinn-pakker og Altinn-roller tilbyr bare pakkene', rkilder.length >= 1 && rkilder.every((k) => k.startsWith('pakke:')), rkilder.join());
  await side.fill('#r-tjenestesok', 'lovregulerte yrker');
  await side.click('#r-velg-app_brg_lovregulerte-yrker');
  await side.waitForSelector('.r-kunrolle[data-tjeneste="app_brg_lovregulerte-yrker"]');
  sjekk('pakkeeditoren: tjeneste som bare gis av Altinn-roller kan ikke velges, med forklaring', /følger bare direkte av en oppføring/.test(await tekst(side, '.r-kunrolle[data-tjeneste="app_brg_lovregulerte-yrker"]'))
    && !(await finnes(side, '#r-velger .r-tjrad[data-tjeneste="app_brg_lovregulerte-yrker"]')), await tekst(side, '.r-kunrolle'));
  await leggTil(side, 'enkelt');
  await side.fill('#r-enkeltsok', 'Tilsyn – Lesetilgang');
  await side.click('#r-enkelttreff [data-treff="udir-tilsyn-les"] button');
  await side.waitForSelector('#r-enkeltliste [data-tjeneste="udir-tilsyn-les"][data-kilde="enkelttilgang"]');
  sjekk('listen viser enkelttilgangen med kilden', /Enkelttilgang/.test(await tekst(side, '#r-enkeltliste [data-tjeneste="udir-tilsyn-les"]')));
  // Beskrivelsen av tjenesten og hvem den gjelder for, ved mouseover og med tastaturet.
  await side.fill('#r-enkeltsok', 'BASIL');
  const basil = '#r-enkelttreff [data-treff="udir-basil-administrasjon"]';
  await side.hover(basil + ' strong');
  await side.waitForSelector('#boble:not([hidden])');
  sjekk('mouseover på et treff viser beskrivelsen og hvem tjenesten gjelder for', /registrering av opplysninger om barnehager/.test(await tekst(side, '#boble')) && /Gjelder for: Privatperson, Virksomhet, Selskap/.test(await tekst(side, '#boble')), await tekst(side, '#boble'));
  await side.mouse.move(0, 0);
  await side.waitForSelector('#boble', { state: 'hidden' });
  await side.focus('#r-enkeltsok');
  for (let i = 0; i < 4 && !(await side.evaluate((b) => document.activeElement.closest(b), basil)); i++) await side.keyboard.press('Tab');
  sjekk('tastaturfokus viser det samme, og knappen har det som beskrivelse for skjermlesere', /Gjelder for: Privatperson/.test(await tekst(side, '#boble')) && await side.evaluate(() => /barnehager.*Gjelder for/s.test(document.getElementById(document.activeElement.getAttribute('aria-describedby')).textContent)));
  await side.fill('#r-enkeltsok', 'Tilsyn – Lesetilgang');
  sjekk('treffet er merket «Valgt», og fokus er i søkefeltet', /Valgt/.test(await tekst(side, '#r-enkelttreff [data-treff="udir-tilsyn-les"]')) && await side.evaluate(() => document.activeElement.id) === 'r-enkeltsok');
  sjekk('«Pakken gir» teller 5 tjenester', /5\s*tjenester/.test(await tekst(side, '.r-samletlinje')) && /\(5\)/.test(await tekst(side, '#r-tilganger-t')), await tekst(side, '.r-samletlinje'));
  // Tjenesteeiere som treff, og flere enn 20 treff.
  await side.fill('#r-enkeltsok', 'udir');
  const treffN = () => side.$$eval('#r-enkelttreff > li', (l) => l.length);
  sjekk('søk på kortnavnet «udir» gir tjenesteeieren som eget treff', /Utdanningsdirektoratet · \d+ tjenester/.test(await tekst(side, '#r-enkelteiere')) && await treffN() === 20, `${await tekst(side, '#r-enkelteiere')} ${await treffN()}`);
  await side.click('#r-velger .r-flere button');
  sjekk('«Vis 20 til» viser flere treff med fokus på det første nye', await treffN() > 20 && await side.evaluate(() => [...document.querySelectorAll('#r-enkelttreff > li')].indexOf(document.activeElement.closest('li'))) === 20, String(await treffN()));
  await side.click('#r-enkelteiere button');
  const iEier = Number((/(\d+) tjenester/.exec(await tekst(side, '#r-enkeltstatus')) || [])[1]);
  while (await finnes(side, '#r-velger .r-flere button')) await side.click('#r-velger .r-flere button');
  sjekk('«Vis tjenester» viser samtlige tjenester fra tjenesteeieren', iEier > 20 && await treffN() === iEier && /Søk hos Utdanningsdirektoratet/.test(await tekst(side, '#r-velger')), `${await treffN()} av ${iEier}`);
  await bilde(side, 'RS11b-tjenesteeier');
  await side.fill('#r-enkeltsok', 'tilsyn');
  sjekk('søket går bare blant tjenestene til eieren', await treffN() > 0 && await treffN() < 20 && !(await finnes(side, '#r-enkelteiere li')), String(await treffN()));
  await side.click('.r-eierhode button');
  sjekk('«Alle treff» går tilbake til søket', await side.inputValue('#r-enkeltsok') === 'udir' && await finnes(side, '#r-enkelteiere li'));
  await side.fill('#r-enkeltsok', 'utdanningsdir');
  sjekk('søk på navnet til tjenesteeieren gir eieren og tjenestene', await finnes(side, '#r-enkelteiere li') && await treffN() === 20);
  await leggTil(side, 'pakke');
  await bilde(side, 'RS11-ny-pakke');
  await side.click('#r-lagre-pakke');
  await side.waitForFunction((r) => adr().endsWith('/rolle/' + r), rid);
  await klar(side);
  sjekk('pakken er lagt til rollen (gruppen Skreddersydde tilgangspakker)', /Skoleleder standard/.test(await tekst(side, '#r-gr-skr')) && /Laget for denne tilgangsprofilen/.test(await tekst(side, '#r-gr-skr')));
  sjekk('samlet liste i fast rekkefølge: offisielle pakker → skreddersydde → enkelttilganger', await grupper(side) === 'pakke,skr,enkelt' && await utenEtikett(side) === 0, await grupper(side));
  sjekk('typeetikettene er tekst: Offisiell pakke, Skreddersydd pakke, Enkelttilgang', (await side.$$eval('#r-tilgliste .r-typeetikett', (l) => [...new Set(l.map((x) => x.textContent))].join('|'))) === 'Offisiell pakke|Skreddersydd pakke|Enkelttilgang');
  await bilde(side, 'RS09-rolle-rediger');
  // Rediger pakken (RS10)
  await side.click('#r-gr-skr a[href*="/pakke/"]');
  await side.waitForFunction(() => /\/pakke\/p[0-9a-f]+$/.test(adr()));
  await klar(side);
  const pakkeHash = await side.evaluate(() => adr());
  sjekk('rediger pakke: «Brukes i 1 tilgangsprofil: Skoleleder»', /Brukes i 1 tilgangsprofil: Skoleleder/.test(await tekst(side, '.r-samletlinje')), await tekst(side, '.r-samletlinje'));
  sjekk('rediger pakke: samme type liste som i tilgangsprofilen, gruppert etter kilde, med typeetikett på hver rad', /Fra tilgangspakken Skoleleder \(3\)/.test(await tekst(side, '#r-tilgliste')) && await utenEtikett(side) === 0, await tekst(side, '#r-tilgliste'));
  await side.waitForSelector('#r-tilgliste [data-kilde="pakke:sfo-leder"] .r-hl[aria-pressed="false"]');
  sjekk('rediger pakke: handlinger som ikke er valgt, vises også på raden', true);
  // Når kilden ikke kan hentes, skal en lagret handling fortsatt kunne slås av og på.
  await side.route('**/api/pakke/**', (x) => x.fulfill({ contentType: 'application/json', body: 'ugyldig' })); // ugyldig svar, ikke brudd: brudd gir konsollfeil
  await side.reload({ waitUntil: 'networkidle' });
  const sHl = '#r-tilgliste [data-kilde="pakke:sfo-leder"] .r-hl', sN = () => side.$$eval(sHl, (l) => l.length);
  await side.waitForSelector(sHl);
  const sFor = await sN();
  await side.click(sHl);
  sjekk('rediger pakke: lagret handling kan slås på igjen når kilden ikke kan hentes', sFor > 0 && await sN() === sFor, `${sFor} → ${await sN()}`);
  await side.click(sHl);
  await side.unroute('**/api/pakke/**');
  side.once('dialog', (d) => d.accept());
  await side.reload({ waitUntil: 'networkidle' });
  await klar(side);
  sjekk('rediger pakke: «Fra tilgangspakke» viser pakkene som er i bruk, uten søk', (await leggTil(side, 'pakke'), await finnes(side, '#r-apne-skoleleder') && await finnes(side, '#r-apne-sfo-leder')));
  await apnePakke(side, '', 'skoleleder');
  sjekk('rediger pakke: de tre valgte tjenestene er krysset av', (await side.$$eval('.r-tjrad.valgt', (l) => l.length)) === 3);
  await bilde(side, 'RS10-pakke-rediger');
  // Ctrl-klikk åpner i ny fane: utkastet her skal fortsatt varsle om endringer som ikke er lagret. Selve fanen åpnes ikke i testen.
  await side.evaluate(() => {
    addEventListener('click', (e) => e.preventDefault(), { once: true });
    document.querySelector('#r-tilgliste .r-trad a').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
  });
  await side.fill('#r-pakke-beskrivelse', 'Endret');
  sjekk('rediger pakke: varsler om ulagret endring også etter Ctrl-klikk på en tjeneste', await side.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); dispatchEvent(e); return e.defaultPrevented; }));
  await side.click('.r-smuler a:has-text("Skoleleder")');
  await side.click('#r-b-ok');
  await side.waitForFunction((r) => adr().endsWith('/rolle/' + r), rid);
  await klar(side);

  // Eldre pakke med tilgang fra en Altinn-rolle (lagret før rollene ble utfaset som kilde): vises merket, kan lagres og fjernes.
  console.log('Eldre pakke med Altinn-rolle-kilde');
  const wsFil = path.join(LAGRING, 'arbeidsomrader', aid + '.json');
  const PID = pakkeHash.split('/').pop();
  const RTJ = 'altinn-profil-api-varslingsdaresser-for-virksomheter';
  const harRolleKilde = () => lesFil(wsFil).pakker.find((p) => p.id === PID).tilganger.some((t) => t.kilde === 'rolle:daglig-leder');
  { const w = lesFil(wsFil); w.pakker.find((p) => p.id === PID).tilganger.push({ tjeneste: RTJ, handlinger: ['read'], kilde: 'rolle:daglig-leder' }); skrivFil(wsFil, w); }
  await gaa(side, pakkeHash);
  const utf = '#r-tilgliste [data-kilde="rolle:daglig-leder"]';
  sjekk('eldre pakke: tilgangen fra rollen vises i «I pakken», merket «Fra rolle (eldre valg)»', await finnes(side, utf) && /Fra rolle \(eldre valg\)/.test(await tekst(side, utf)) && /Daglig leder/.test(await tekst(side, utf)), await tekst(side, utf));
  sjekk('eldre pakke: forklaring om at roller ikke kan velges som kilde lenger', /Det kan ikke velges lenger/.test(await tekst(side, '#r-rolle-utfases')), await tekst(side, '#r-tilgliste'));
  await side.click('#r-lagre-pakke');
  await side.waitForFunction((r) => adr().endsWith('/rolle/' + r), rid);
  await klar(side);
  sjekk('eldre pakke kan lagres uendret, og Altinn-rolle-kilden beholdes', harRolleKilde());
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  sjekk('rolleredigering: etikettlinjen «Tilgangsprofil» med ikon over tittelen', await etikettIkon(side, '.r-redhode', 'Tilgangsprofil'));
  await gaa(side, `#/roller/${aid}/rolle/${rid}/samlet`);
  sjekk('samlet tilgang: etikettlinjen «Tilgangsprofil» med ikon over tittelen', await etikettIkon(side, '.r-samlet-hode', 'Tilgangsprofil'));
  sjekk('samlet tilgang virker med eldre Altinn-rolle-kilde', await finnes(side, `#r-samlet-tabell tr[data-tjeneste="${RTJ}"]`));
  // «Start med en kopi av» en eldre pakke: tilganger fra Altinn-roller kopieres ikke, merknaden sier det, og kopien kan lagres.
  await gaa(side, `#/roller/${aid}/pakke/ny`);
  sjekk('kopi: merknaden er skjult før noe er valgt', await side.evaluate(() => document.querySelector('#r-kopi-merknad').hidden));
  await side.selectOption('#r-kopi-av', PID);
  await side.waitForTimeout(150);
  sjekk('kopi av eldre pakke: merknad om at 1 tilgang fra roller ikke ble kopiert',
    await side.evaluate(() => !document.querySelector('#r-kopi-merknad').hidden) && /1 tilgang fra roller ble ikke kopiert/.test(await tekst(side, '#r-kopi-merknad')), await tekst(side, '#r-kopi-merknad'));
  sjekk('kopi av eldre pakke: Altinn-rolle-kilden er ikke med i «I pakken», de andre tilgangene er det',
    !(await finnes(side, '#r-tilgliste [data-kilde^="rolle:"]')) && await finnes(side, '#r-tilgliste [data-kilde="pakke:skoleleder"]'));
  await side.fill('#r-pakke-navn', 'Kopi uten Altinn-rolle');
  const [kopiSvar] = await Promise.all([
    side.waitForResponse((r) => r.request().method() === 'POST' && /\/pakker$/.test(new URL(r.url()).pathname)),
    side.click('#r-lagre-pakke'),
  ]);
  sjekk('kopi av eldre pakke kan lagres (201, ikke 400)', kopiSvar.status() === 201, String(kopiSvar.status()));
  // Ved feil blir editoren stående; da venter vi ikke på at adressen skifter, men går videre.
  if (kopiSvar.status() === 201) { await side.waitForFunction((a) => adr() === '#/roller/' + a, aid); await klar(side); }
  const kopi = lesFil(wsFil).pakker.find((p) => p.navn === 'Kopi uten Altinn-rolle');
  sjekk('den lagrede kopien har ingen tilgang fra Altinn-roller, men har resten', !!kopi && kopi.tilganger.length > 0 && !kopi.tilganger.some((t) => String(t.kilde).startsWith('rolle:')), JSON.stringify(kopi && kopi.tilganger.map((t) => t.kilde)));
  sjekk('originalen beholder Altinn-rolle-kilden etter kopieringen', harRolleKilde());
  // Rydd bort kopien, så tellingene lenger ned i testen stemmer.
  const slettet = await side.evaluate(async ([a, id]) => (await fetch(`/api/arbeidsomrade/${a}/pakker/${id}`, { method: 'DELETE', headers: { 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel'), 'Content-Type': 'application/json' }, body: '{}' })).status, [aid, kopi ? kopi.id : 'mangler']);
  sjekk('kopien slettes igjen', slettet === 200 || slettet === 204, String(slettet));
  await gaa(side, pakkeHash);
  await side.click(utf + ' button');
  await side.waitForTimeout(100);
  sjekk('eldre pakke: tilgangen fra Altinn-rollen kan fjernes, og forklaringen forsvinner', !(await finnes(side, utf)) && !(await finnes(side, '#r-rolle-utfases')));
  await side.click('#r-lagre-pakke');
  await side.waitForFunction((r) => adr().endsWith('/rolle/' + r), rid);
  await klar(side);
  sjekk('eldre pakke: fjerningen er lagret', !harRolleKilde());

  // ---------- «Alle enkelttilganger rollen gir»: alfabetisk og tematisk ----------
  console.log('Alle enkelttilganger rollen gir');
  {
    const lagretNa = await side.evaluate(async ([a, r]) => (await (await fetch(`/api/arbeidsomrade/${a}`, { headers: { 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel') } })).json()).roller.find((x) => x.id === r), [aid, rid]);
    sjekk('«Alle enkelttilganger» er lukket til å begynne med, med antallet i overskriften', await side.getAttribute('#r-vis-alle', 'aria-expanded') === 'false' && await side.isHidden('#r-alle-innhold')
      && new RegExp(`\\(${lagretNa.antall.tjenester}\\)`).test(await tekst(side, '#r-alle-t')), await tekst(side, '#r-alle-t'));
    await side.evaluate(() => localStorage.removeItem('navigator-roller-visning'));
    await side.click('#r-vis-alle');
    await side.waitForSelector('#r-alle-liste .r-alle-rad');
    const alfa = await side.$$eval('#r-alle-liste .r-alle-rad', (l) => l.map((x) => ({ id: x.dataset.tjeneste, t: x.querySelector('.r-tnavn').textContent, k: x.querySelectorAll('.r-chip').length, o: x.classList.contains('r-alle-overlapp') })));
    const sortert = [...alfa].map((x) => x.t).sort((a, b) => a.localeCompare(b, 'nb'));
    sjekk('alfabetisk er standard (aria-pressed) og vist', await side.getAttribute('#r-alle-alfa', 'aria-pressed') === 'true' && await side.getAttribute('#r-alle-tema', 'aria-pressed') === 'false' && await side.getAttribute('#r-vis-alle', 'aria-expanded') === 'true');
    sjekk('alfabetisk: tjenestene står i alfabetisk rekkefølge', JSON.stringify(alfa.map((x) => x.t)) === JSON.stringify(sortert), alfa.map((x) => x.t).join(' | '));
    sjekk('alle tjenestene rollen gir, én gang hver (dubletter slått sammen; samme antall som serveren)', alfa.length === lagretNa.antall.tjenester && new Set(alfa.map((x) => x.id)).size === alfa.length, `${alfa.length} / ${lagretNa.antall.tjenester}`);
    sjekk('overlapp: tjenester med flere kilder vises én gang med alle kildene (samme antall som serveren)', alfa.filter((x) => x.o).length === lagretNa.antall.overlapp && lagretNa.antall.overlapp >= 1
      && alfa.filter((x) => x.o).every((x) => x.k >= 2), JSON.stringify(alfa.filter((x) => x.o)));
    // Kildebrikkene sier typen som tekst (ikke bare farge og strek): «Offisiell pakke: SFO-leder», «Skreddersydd pakke: …».
    const brikker = await side.$$eval('#r-alle-liste .r-chip', (l) => l.map((x) => x.textContent));
    sjekk('kildebrikkene har typen som tekst (offisiell / skreddersydd / enkelttilgang)', brikker.length > 0 && brikker.every((t) => /^(Offisiell pakke: |Skreddersydd pakke: |Rolle \(eldre valg\): |Enkelttilgang$)/.test(t))
      && brikker.some((t) => t === 'Offisiell pakke: SFO-leder') && brikker.some((t) => t === 'Skreddersydd pakke: Skoleleder standard'), [...new Set(brikker)].join(' | '));
    sjekk('overskriften sier «Alle tjenester tilgangsprofilen gir»', /^Alle tjenester tilgangsprofilen gir/.test(await tekst(side, '#r-alle-t')), await tekst(side, '#r-alle-t'));
    await side.click('#r-alle-tema');
    await side.waitForSelector('#r-alle-liste .r-tema');
    const tema = await side.$$eval('#r-alle-liste .r-tema', (l) => l.map((x) => ({ o: x.dataset.omrade, kilder: [...x.querySelectorAll('.r-tema-kilde-t')].map((k) => k.textContent), n: x.querySelectorAll('.r-alle-rad').length })));
    const temaIder = await side.$$eval('#r-alle-liste .r-alle-rad', (l) => l.map((x) => x.dataset.tjeneste));
    sjekk('tematisk: gruppert etter fullmaktsområde og kilde (Oppvekst og utdanning med SFO-leder)', await side.getAttribute('#r-alle-tema', 'aria-pressed') === 'true'
      && tema.some((x) => x.o === 'Oppvekst og utdanning' && x.kilder.some((k) => /SFO-leder/.test(k))), JSON.stringify(tema));
    sjekk('tematisk: hver tjeneste står én gang, de samme som alfabetisk', temaIder.length === alfa.length && new Set(temaIder).size === temaIder.length && temaIder.every((x) => alfa.some((y) => y.id === x)), `${temaIder.length}`);
    sjekk('tematisk: overlapp vises med «Også fra» og de andre kildene', /Også fra/.test(await tekst(side, '#r-alle-liste')) && /Overlapp: 2 kilder/.test(await tekst(side, '#r-alle-liste')));
    const enkOverskrift = tema.flatMap((x) => x.kilder).filter((k) => /Enkelttilgang/i.test(k));
    sjekk('tematisk: overskriften for enkelttilganger gjentar seg ikke («Enkelttilganger (1)», ikke «Enkelttilgang Enkelttilganger»)', enkOverskrift.length >= 1 && enkOverskrift.every((k) => /^Enkelttilganger \(\d+\)$/.test(k.trim())), enkOverskrift.join(' | '));
    sjekk('valget huskes i nettleseren (navigator-roller-visning)', await side.evaluate(() => localStorage.getItem('navigator-roller-visning')) === 'tematisk');
    await bilde(side, 'RS09-alle-tematisk');
    await ikonsjekk(side, '«Alle tjenester tilgangsprofilen gir»');
    const bredde = side.viewportSize();
    await side.setViewportSize({ width: 390, height: bredde.height });
    await ikonsjekk(side, '«Alle tjenester tilgangsprofilen gir» på 390 px');
    await side.setViewportSize(bredde);
    await side.reload();
    await klar(side);
    await side.click('#r-vis-alle');
    await side.waitForSelector('#r-alle-liste .r-tema');
    sjekk('etter omlasting: «Tematisk» er fortsatt valgt', await side.getAttribute('#r-alle-tema', 'aria-pressed') === 'true');
    await side.focus('#r-alle-alfa');
    await side.keyboard.press('Enter');
    await side.waitForSelector('#r-alle-liste [data-modus="alfabetisk"]');
    sjekk('tastatur: Enter på «Alfabetisk» bytter tilbake', await side.getAttribute('#r-alle-alfa', 'aria-pressed') === 'true' && await side.evaluate(() => localStorage.getItem('navigator-roller-visning')) === 'alfabetisk');
  }

  // ---------- varsel om stor overlapp, «Bruk pakken i stedet», «Overflødig» (ny rolle, lagres ikke) ----------
  console.log('Overlapp med offisielle pakker');
  {
    // En felles skreddersydd pakke med 3 av de 4 tjenestene i Renovasjon (brukes ikke i noen tilgangsprofil; slettes igjen til slutt).
    const SKR3 = 'p0e0e0e0e0e0e';
    const renov = await side.evaluate(async () => (await (await fetch('/api/pakke/renovasjon')).json()).tilganger.map((t) => ({ tjeneste: t.tjeneste.id, handlinger: t.handlinger })));
    {
      const w = lesFil(wsFil);
      const t = Math.floor(Date.now() / 1000);
      w.pakker.push({ id: SKR3, navn: 'Renovasjon tre', beskrivelse: 'Tre av tjenestene i Renovasjon.', lagetFor: null,
        tilganger: renov.slice(0, 3).map((x) => ({ ...x, kilde: 'pakke:renovasjon' })), opprettet: t, endret: t, endretAv: 'p***@eksempel.kommune.no' });
      skrivFil(wsFil, w);
    }
    await gaa(side, `#/roller/${aid}/rolle/ny`);
    await side.fill('#r-rolle-navn', 'Renovasjonskontakt');
    await leggTil(side, 'pakke');
    await side.fill('#r-pakkesok', 'sfo');
    await side.waitForSelector('#r-pakketreff .r-treff');
    await side.click('#r-pakketreff button[aria-label="Legg til SFO-leder"]');
    await side.waitForSelector('#r-gr-pakker [data-pakke="sfo-leder"]');
    await leggTil(side, 'enkelt');
    for (const [q, tittel, id] of [['Avfallsdeklarering', 'Avfallsdeklarering', 'avfallsdeklarering-test'], ['min-side-tilgang', 'min-side-tilgang', 'min-side-tilgang'],
      ['Melding fra bedrift', 'Melding fra bedrift/organisasjon til Statsforvalteren', 'app_staf_melding-bedrift']]) {
      await side.fill('#r-enkeltsok', q);
      await side.waitForSelector(`#r-enkelttreff button[aria-label="Legg til ${tittel}"]`);
      await side.click(`#r-enkelttreff button[aria-label="Legg til ${tittel}"]`);
      await side.waitForSelector(`#r-enkeltliste [data-tjeneste="${id}"]`);
    }
    const varsel = '.r-overlappvarsel[data-pakke="renovasjon"]';
    await side.waitForSelector(varsel);
    sjekk('varsel om stor overlapp (role=status, ikke modalt): «3 av 4 tjenester i pakken Renovasjon (75 %) er allerede med som enkelttilganger»', await side.getAttribute(varsel, 'role') === 'status'
      && /3 av 4 tjenester i pakken Renovasjon \(75\u00a0%\) er allerede med som enkelttilganger\. Vurder å bruke pakken i stedet\./.test(await tekst(side, varsel))
      && !(await finnes(side, 'dialog[open]')), await tekst(side, varsel));
    sjekk('varselet: hardt mellomrom mellom tallet og %, så prosenttegnet ikke havner alene på neste linje', (await tekst(side, varsel)).includes('75\u00a0%'));
    // Varselet har nøytrale farger og egen kant, ikke kobberfargen til skreddersydde pakker eller aksentfargen til offisielle pakker.
    const farger = await side.evaluate((v) => {
      const cs = (e) => getComputedStyle(e);
      const tmp = (navn) => { const i = document.createElement('i'); i.style.color = getComputedStyle(document.documentElement).getPropertyValue(navn); document.body.append(i); const c = getComputedStyle(i).color; i.remove(); return c; };
      const el = document.querySelector(v);
      return { bg: cs(el).backgroundColor, kant: cs(el).borderLeftColor, stil: cs(el).borderLeftStyle, skr: [tmp('--okSoft'), tmp('--ok'), tmp('--okInk')], pakke: [tmp('--accentSoft'), tmp('--accent')] };
    }, varsel);
    sjekk('varselet skiller seg fra radene for skreddersydde og offisielle pakker (farge og kant)', farger.stil === 'solid' && ![...farger.skr, ...farger.pakke].includes(farger.bg) && ![...farger.skr, ...farger.pakke].includes(farger.kant), JSON.stringify(farger));
    await side.waitForSelector('#r-enkeltliste [data-tjeneste="app_staf_melding-bedrift"] .r-merke-overflodig');
    sjekk('«Overflødig»: enkelttilgangen som SFO-leder allerede gir, er merket med tekst', /Overflødig: gis allerede av SFO-leder/.test(await tekst(side, '#r-enkeltliste [data-tjeneste="app_staf_melding-bedrift"]'))
      && !(await finnes(side, '#r-enkeltliste [data-tjeneste="min-side-tilgang"] .r-merke-overflodig')));
    // «Alle tjenester»: en enkelttilgang uten handlinger gir ingenting (som r_gir_na på serveren), og vises ikke.
    await side.click('#r-vis-alle');
    await side.click('#r-alle-alfa');
    await side.waitForSelector('#r-alle-liste [data-tjeneste="min-side-tilgang"]');
    const hlPaa = await side.$$eval('#r-enkeltliste [data-tjeneste="min-side-tilgang"] .r-hl[aria-pressed="true"]', (l) => l.map((b) => '#' + CSS.escape(b.id)));
    for (const b of hlPaa) await side.click(b);
    await side.waitForSelector('#r-alle-liste [data-tjeneste="min-side-tilgang"]', { state: 'detached', timeout: 5000 }).catch(() => {});
    sjekk('«Alle tjenester»: en enkelttilgang der alle handlingene er slått av, gir ingen tjeneste (som serveren)', hlPaa.length >= 1 && !(await finnes(side, '#r-alle-liste [data-tjeneste="min-side-tilgang"]'))
      && /Velg minst én handling/.test(await tekst(side, '#r-enkeltliste [data-tjeneste="min-side-tilgang"]')), String(hlPaa.length));
    for (const b of hlPaa) await side.click(b);
    await side.waitForSelector('#r-alle-liste [data-tjeneste="min-side-tilgang"]');
    // trykkflater ≥ 24 px
    const smaa = await side.$$eval('#r-tilganger button, #r-tilganger a, #r-legg-til', (l) => l.filter((b) => b.getClientRects().length && (b.getBoundingClientRect().height < 24 || b.getBoundingClientRect().width < 24)).map((b) => b.id || b.className));
    sjekk('trykkflater i listen er minst 24 × 24 px (WCAG 2.5.8)', smaa.length === 0, smaa.join(', '));
    await leggTil(side, 'skr');
    sjekk('ny rolle som ikke er lagret: «Lag ny skreddersydd tilgangspakke» er aria-disabled, og hjelpeteksten sier at rollen må lagres først',
      await side.getAttribute('#r-ny-skr', 'aria-disabled') === 'true' && /Lagre tilgangsprofilen først/.test(await tekst(side, '#r-ny-skr-hjelp')) && await side.getAttribute('#r-ny-skr', 'aria-describedby') === 'r-ny-skr-hjelp',
      await tekst(side, '#r-ny-skr-hjelp'));
    await side.focus('#r-ny-skr');
    await side.keyboard.press('Enter');
    sjekk('… et trykk på den blir på siden og leser opp forklaringen', /\/rolle\/ny$/.test(await side.evaluate(() => adr())) && await side.evaluate(() => new Promise((ok) => setTimeout(() => ok(/Lagre tilgangsprofilen først/.test(document.querySelector('#r-tilg-melding').textContent)), 150))));
    await side.click('#r-alle-tema');
    await side.waitForSelector('#r-alle-liste .r-tema');
    // Tematisk: enkelttilgangene som utløser varselet om Renovasjon, står samlet under området til Renovasjon (ikke under
    // tilfeldig første pakke i alfabetet).
    const omradeFor = (id) => side.evaluate((t) => { const r = document.querySelector(`#r-alle-liste .r-alle-rad[data-tjeneste="${t}"]`); return r ? r.closest('.r-tema').dataset.omrade : null; }, id);
    const omrAvfall = await omradeFor('avfallsdeklarering-test');
    const omrMinSide = await omradeFor('min-side-tilgang');
    sjekk('tematisk: enkelttilgangene fra samme pakke står samlet under pakkens område (Miljø, ulykke og sikkerhet)', omrAvfall === 'Miljø, ulykke og sikkerhet' && omrMinSide === omrAvfall, `${omrAvfall} / ${omrMinSide}`);
    await bilde(side, 'RS09-rolle-overlapp');
    // kontrast og tilgjengelighet i alle fargetemaene
    const temaer = await side.$$eval('#innst-panel input[name="tema"]', (l) => l.map((x) => x.value));
    sjekk('alle 4 fargetemaer finnes', temaer.length === 4, temaer.join(','));
    const temaBrudd = [];
    for (const t of temaer) {
      await side.evaluate((v) => document.querySelector(`#innst-panel input[name="tema"][value="${v}"]`).click(), t);
      await side.waitForTimeout(60);
      const b = await tilgjengelighet(side);
      if (b.length) temaBrudd.push(`${t}: ${beskrivBrudd(b)}`);
      if (t === 'kontrollrom') {
        await side.evaluate(() => document.querySelector('#r-overlapp').scrollIntoView({ block: 'center' }));
        await skjermbilde(side, 'RS09-rolle-overlapp-' + t, false);
      }
    }
    await side.evaluate(() => document.querySelector('#innst-panel input[name="tema"][value="petrol"]').click());
    sjekk('rolleredigeringen (liste, velger, varsel, merker og «Alle tjenester»): kontrast og tilgjengelighet i alle 4 temaer', temaBrudd.length === 0, temaBrudd.join(' || '));
    // Pakkevelgeren er åpen med treff på Renovasjon mens «Bruk pakken i stedet» brukes: treffet må følge listen.
    await leggTil(side, 'pakke');
    await side.fill('#r-pakkesok', 'renovasjon');
    await side.waitForSelector('#r-pakketreff button[aria-label="Legg til Renovasjon"]');
    // «Bruk pakken i stedet»: Avbryt endrer ingenting
    await side.click('#r-bruk-renovasjon');
    await side.waitForSelector('dialog.r-bekreft[open]');
    sjekk('«Bruk pakken i stedet» ber om bekreftelse og sier hva som fjernes', /Bruke pakken Renovasjon i stedet/.test(await tekst(side, 'dialog.r-bekreft h2')) && /Avfallsdeklarering/.test(await tekst(side, 'dialog.r-bekreft'))
      && /fjernes/.test(await tekst(side, 'dialog.r-bekreft')), await tekst(side, 'dialog.r-bekreft'));
    await side.click('#r-b-avbryt');
    sjekk('Avbryt: ingenting er endret', !(await finnes(side, '#r-gr-pakker [data-pakke="renovasjon"]')) && (await side.$$eval('#r-enkeltliste [data-tjeneste]', (l) => l.length)) === 3);
    await side.click('#r-bruk-renovasjon');
    await side.waitForSelector('dialog.r-bekreft[open]');
    await side.click('#r-b-ok');
    await side.waitForSelector('#r-gr-pakker [data-pakke="renovasjon"]');
    await side.waitForFunction(() => /Renovasjon er lagt til/.test(document.querySelector('#r-tilg-melding').textContent));
    sjekk('«Bruk pakken i stedet»: pakken er lagt til, og de tre enkelttilgangene pakken dekker er fjernet', !(await finnes(side, '#r-enkeltliste')) && /3 enkelttilganger er fjernet/.test(await tekst(side, '#r-tilg-melding')), await tekst(side, '#r-tilg-melding'));
    sjekk('… fokus går til pakkens rad, og varselet er borte', await side.evaluate(() => !!document.activeElement.closest('[data-pakke="renovasjon"]')) && !(await finnes(side, varsel)));
    sjekk('… den åpne pakkevelgeren viser Renovasjon som «Valgt» (ingen «Legg til» som ville gitt pakken to ganger)', !(await finnes(side, '#r-pakketreff button[aria-label="Legg til Renovasjon"]'))
      && /Renovasjon.*Valgt/.test(await tekst(side, '#r-pakketreff')), await tekst(side, '#r-pakketreff'));
    sjekk('«Angre» har et navn som sier hva som hentes tilbake', await side.getAttribute('#r-angre', 'aria-label') === 'Angre: ta bort pakken Renovasjon og hent tilbake de 3 enkelttilgangene', await side.getAttribute('#r-angre', 'aria-label'));
    await side.click('#r-angre');
    await side.waitForSelector('#r-enkeltliste [data-tjeneste="avfallsdeklarering-test"]');
    sjekk('«Angre» tar bort pakken og henter tilbake enkelttilgangene', !(await finnes(side, '#r-gr-pakker [data-pakke="renovasjon"]')) && (await side.$$eval('#r-enkeltliste [data-tjeneste]', (l) => l.length)) === 3);
    sjekk('… og pakkevelgeren tilbyr Renovasjon igjen', await finnes(side, '#r-pakketreff button[aria-label="Legg til Renovasjon"]'));
    await side.click('#r-lukk-velger');
    await side.waitForSelector(varsel);
    await side.click('#r-ikke-naa-renovasjon');
    sjekk('«Ikke nå» skjuler varselet og flytter fokus videre', !(await finnes(side, varsel)) && await side.evaluate(() => document.activeElement !== document.body));
    // Fjern: fokus til neste rads fjern-knapp, og live-melding.
    const forste = await side.$$eval('#r-tilgliste .r-fjern', (l) => l.map((b) => b.getAttribute('aria-label')));
    await side.click('#r-enkeltliste [data-tjeneste="avfallsdeklarering-test"] .r-fjern');
    await side.waitForFunction(() => /er fjernet fra tilgangsprofilen/.test(document.querySelector('#r-tilg-melding').textContent));
    const fokusEtter = await side.evaluate(() => document.activeElement.getAttribute('aria-label'));
    sjekk('fjern: live-melding og fokus på neste rads fjern-knapp', /«Avfallsdeklarering» er fjernet fra tilgangsprofilen/.test(await tekst(side, '#r-tilg-melding'))
      && fokusEtter === forste[forste.indexOf('Fjern Avfallsdeklarering fra tilgangsprofilen') + 1], `${fokusEtter}`);
    for (let i = 0; i < 4; i++) { const f = await side.$('#r-tilgliste .r-fjern'); if (f) await f.click(); }
    sjekk('fjern den siste: fokus går til «Legg til», og listen sier at rollen er tom', await side.evaluate(() => document.activeElement.id) === 'r-legg-til' && /ingen tilganger ennå/.test(await tekst(side, '#r-tilgliste')));

    // En skreddersydd pakke som dekker 3 av 4 tjenester i Renovasjon gir ikke varsel (den er en bevisst avgrensning, og
    // «Bruk pakken i stedet» bytter bare ut enkelttilganger). Legges pakken Renovasjon til, merkes den skreddersydde «Overflødig».
    await gaa(side, `#/roller/${aid}`);
    await gaa(side, `#/roller/${aid}/rolle/ny`);
    await side.fill('#r-rolle-navn', 'Renovasjon med skreddersydd');
    await leggTil(side, 'skr');
    await side.fill('#r-eks-sok', 'Renovasjon tre');
    await side.click('#r-eks-treff button[aria-label="Legg til Renovasjon tre i tilgangsprofilen"]');
    await side.waitForSelector(`#r-gr-skr [data-pakke="${SKR3}"]`);
    await side.waitForTimeout(800);
    sjekk('skreddersydd pakke med 3 av 4 tjenester i Renovasjon: ingen varsel om å bruke pakken i stedet', !(await finnes(side, '.r-overlappvarsel')) && !(await finnes(side, `#r-gr-skr [data-pakke="${SKR3}"] .r-merke-overflodig`)));
    await leggTil(side, 'pakke');
    await side.fill('#r-pakkesok', 'renovasjon');
    await side.click('#r-pakketreff button[aria-label="Legg til Renovasjon"]');
    await side.waitForSelector(`#r-gr-skr [data-pakke="${SKR3}"] .r-merke-overflodig`, { timeout: 5000 }).catch(() => {});
    sjekk('… når pakken Renovasjon legges til, merkes den skreddersydde pakken «Overflødig: gis allerede av Renovasjon»', /Overflødig: gis allerede av Renovasjon/.test(await tekst(side, `#r-gr-skr [data-pakke="${SKR3}"]`)), await tekst(side, `#r-gr-skr [data-pakke="${SKR3}"]`));
    await skjermbilde(side, 'RS09-skr-overflodig');
    sjekk('… og pakkevelgeren gir ikke pakken to ganger', !(await finnes(side, '#r-pakketreff button[aria-label="Legg til Renovasjon"]')) && (await side.$$eval('#r-gr-pakker [data-pakke="renovasjon"]', (l) => l.length)) === 1);
    await gaa(side, `#/roller/${aid}`);
    const slettetSkr3 = await side.evaluate(async ([a, id]) => (await fetch(`/api/arbeidsomrade/${a}/pakker/${id}`, { method: 'DELETE', headers: { 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel'), 'Content-Type': 'application/json' }, body: '{}' })).status, [aid, SKR3]);
    sjekk('testpakken «Renovasjon tre» slettes igjen', slettetSkr3 === 200 || slettetSkr3 === 204, String(slettetSkr3));
  }
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);

  // ---------- RS07 oversikt ----------
  await gaa(side, `#/roller/${aid}`);
  const kortTekst = await tekst(side, '[data-rolle] .r-rolle-innhold');
  sjekk('rolleoversikt: pakke, skreddersydd og enkelttilganger på kortet', /SFO-leder/.test(kortTekst) && /Skoleleder standard/.test(kortTekst) && /1 enkelttilgang/.test(kortTekst), kortTekst);
  sjekk('rolleoversikt: «obs: Ikke en funksjon i Altinn» og merknaden', /Ikke en funksjon i Altinn/i.test(await tekst(side, '[data-rolle]')) && /Tilgangsprofilen finnes ikke i Altinn/.test(await tekst(side, '.r-sidekolonne')));
  sjekk('rolleoversikt: tegnforklaringen har enkelttilgang', /Enkelttilgang/.test(await tekst(side, '.r-tf')));
  await side.fill('#r-rollesok', 'sykefravær');
  sjekk('søk i roller finner rollen via enkelttilgangen', (await side.$$eval('[data-rolle]', (l) => l.length)) === 1);
  await side.fill('#r-rollesok', 'finnes-ikke-xyz');
  sjekk('søk uten treff', (await side.$$eval('[data-rolle]', (l) => l.length)) === 0);
  await side.fill('#r-rollesok', '');
  await bilde(side, 'RS07-rolleoversikt');

  // ---------- RS12 samlet tilgang ----------
  console.log('Samlet tilgang og eksport');
  await gaa(side, `#/roller/${aid}/rolle/${rid}/samlet`);
  sjekk('samlet: tittel', /Samlet tilgang.*Skoleleder/.test(await tekst(side, '#innhold .h1')), await tekst(side, '#innhold .h1'));
  const rad = await tekst(side, '#r-samlet-tabell tr[data-tjeneste="nav_syfo_dialog"]');
  sjekk('samlet: enkelttilgangen med kilde «Enkelttilgang» og uten Skriv', /Enkelttilgang/.test(rad) && !/Skriv/.test(rad) && /Les/.test(rad), rad);
  sjekk('samlet: overlapp er markert (pakke + skreddersydd gir samme tjeneste)', (await side.$$eval('tr.r-overlapp', (l) => l.length)) >= 1 && String(await side.$$eval('tr.r-overlapp', (l) => l.length)) === (await tekst(side, '[data-tall="overlapp"] dd')).trim());
  sjekk('samlet: tall for tjenester og kilder', /^\d+$/.test((await tekst(side, '[data-tall="tjenester"] dd')).replace(/\s/g, '')) && (await tekst(side, '[data-tall="kilder"] dd')).trim() === '3', await tekst(side, '.r-stat'));
  const ikSamlet = await side.evaluate(() => {
    const rader = [...document.querySelectorAll('#r-samlet-tabell tbody th.r-kol-tj')];
    return { over: !!document.querySelector('#innhold .r-overlinje svg'), n: rader.length,
      dok: rader.every((c) => { const i = c.querySelector('.rad-ik[aria-hidden="true"] svg'), a = c.querySelector('a'); return i && a && i.getBoundingClientRect().right <= a.getBoundingClientRect().left; }) };
  });
  sjekk('samlet: «Tilgangsprofil» har ikon, og hver tjeneste har dokumentikonet foran navnet', ikSamlet.over && ikSamlet.n > 0 && ikSamlet.dok, JSON.stringify(ikSamlet));
  sjekk('samlet: bred tjenestekolonne', await side.evaluate(() => document.querySelector('th.r-kol-tj').getBoundingClientRect().width >= 300));
  const kartHref = adrN(await side.getAttribute('#r-vis-kart', 'href'));
  sjekk('«Vis som figur» markerer alle rollens pakker, også dem den skreddersydde pakken henter fra (merk= for hver, fra=rolle)', kartHref === '#/datakart?merk=pakke:sfo-leder&merk=pakke:skoleleder&fra=rolle', kartHref);
  await bilde(side, 'RS12-samlet-tilgang');
  await ikonsjekk(side, 'samlet tilgang');
  const samIk = await side.evaluate(() => { const r = document.querySelector('#r-samlet-tabell tr.r-overlapp'); return { note: r.querySelector('.r-overlapp-note').textContent, ikoner: r.querySelectorAll('td .k-hl-en svg').length, gamle: document.querySelectorAll('.r-hlvis').length, stiplet: /stiplet kant/.test(document.querySelector('#innhold, main').textContent) }; });
  sjekk('samlet tilgang: handlingene er ikoner, og hva bare én kilde gir, står som tekst i kolonnen Overlapp', / bare fra /.test(samIk.note) && samIk.ikoner > 1 && !samIk.gamle && !samIk.stiplet, JSON.stringify(samIk));
  await side.hover('#r-samlet-tabell tbody .k-hl');
  await side.waitForSelector('#boble:not([hidden])');
  sjekk('samlet tilgang: forklaringsboblen gjelder hele rekken av handlinger, og Esc lukker den', /^Du kan .+\.$/.test(await tekst(side, '#boble')) && (await side.keyboard.press('Escape'), await side.isHidden('#boble')), await tekst(side, '#boble'));
  const csv = await lastNed(side, '#r-eksport-csv');
  sjekk('CSV: filnavn og kolonner', /\.csv$/.test(csv.navn) && /kan_delegeres_enkeltvis/.test(csv.innhold.split('\n')[0]), csv.navn + ' ' + csv.innhold.split('\n')[0]);
  sjekk('CSV: enkelttilgangen med kilden «Enkelttilgang»', csv.innhold.split('\n').some((l) => l.includes('nav_syfo_dialog') && l.includes('Enkelttilgang')));
  sjekk('CSV: ingen Skriv for nav_syfo_dialog fra enkelttilgangen', !csv.innhold.split('\n').some((l) => l.includes('nav_syfo_dialog') && l.includes('Enkelttilgang') && /write|Skriv/.test(l)));
  const json = await lastNed(side, '#r-eksport-json');
  const j = JSON.parse(json.innhold);
  sjekk('JSON: integrasjonsformat med urn for enkelttilgangen', /\.json$/.test(json.navn) && j.rolle && j.rolle.enkelttilganger.some((e) => e.urn === 'urn:altinn:resource:nav_syfo_dialog' && !e.handlinger.includes('write')), JSON.stringify(j.rolle || j).slice(0, 300));
  sjekk('JSON: tilgangene har kanDelegeresEnkeltvis', j.tilganger.every((t) => typeof t.kanDelegeresEnkeltvis === 'boolean'));
  const archi = await lastNed(side, '#r-eksport-archimate');
  const am = await side.evaluate((xml) => {
    const d = new DOMParser().parseFromString(xml, 'application/xml');
    if (d.querySelector('parsererror')) return { feil: 'ikke velformet' };
    const NS = 'http://www.opengroup.org/xsd/archimate/3.0/';
    const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
    const m = d.documentElement;
    const barn = (e, navn) => [...e.getElementsByTagNameNS(NS, navn)];
    const navnPa = (e) => (barn(e, 'name')[0] || {}).textContent || '';
    const el = Object.fromEntries(barn(m, 'element').map((e) => [e.getAttribute('identifier'), { type: e.getAttributeNS(XSI, 'type'), navn: navnPa(e), tekst: e.textContent }]));
    const rel = barn(m, 'relationship').map((e) => ({ type: e.getAttributeNS(XSI, 'type'), fra: e.getAttribute('source'), til: e.getAttribute('target'), tekst: e.textContent }));
    const ider = [...d.querySelectorAll('[identifier]')].map((e) => e.getAttribute('identifier'));
    const noder = new Set(barn(m, 'node').map((e) => e.getAttribute('identifier')));
    return { rot: m.localName, ns: m.namespaceURI, modell: navnPa(m), el, rel,
      iderOk: ider.every((i) => /^[A-Za-z_][A-Za-z0-9._-]*$/.test(i)) && new Set(ider).size === ider.length,
      refOk: rel.every((r) => el[r.fra] && el[r.til]) && barn(m, 'node').every((e) => el[e.getAttribute('elementRef')])
        && barn(m, 'connection').every((e) => noder.has(e.getAttribute('source')) && noder.has(e.getAttribute('target'))) };
  }, archi.innhold);
  sjekk('ArchiMate: .xml, velformet, model i ArchiMate-navnerommet, gyldige ID-er og referanser', /\.xml$/.test(archi.navn) && !am.feil && am.rot === 'model'
    && am.ns === 'http://www.opengroup.org/xsd/archimate/3.0/' && /^Samlet tilgang for Skoleleder/.test(am.modell) && am.iderOk && am.refOk, archi.navn + ' ' + JSON.stringify(am).slice(0, 300));
  const amTyper = am.el ? Object.values(am.el).map((e) => e.type) : [];
  sjekk('ArchiMate: aktør, rolle, pakker som Grouping, tjenester som ApplicationService', ['BusinessActor', 'BusinessRole', 'Grouping', 'ApplicationService'].every((t) => amTyper.includes(t))
    && amTyper.filter((t) => t === 'ApplicationService').length === Number((await tekst(side, '[data-tall="tjenester"] dd')).replace(/\s/g, '')), amTyper.join(','));
  const amSyfo = am.el ? Object.keys(am.el).find((id) => am.el[id].type === 'ApplicationService' && am.el[id].tekst.includes('nav_syfo_dialog')) : null;
  const amServ = (am.rel || []).filter((r) => r.type === 'Serving' && r.fra === amSyfo && am.el[r.til].type === 'BusinessRole' && /^Skoleleder/.test(am.el[r.til].navn));
  sjekk('ArchiMate: enkelttilgangen er Serving til rollen med handlingen Les og uten Skriv', amServ.length === 1 && /Les/.test(amServ[0].tekst) && !/Skriv|write/.test(amServ[0].tekst), JSON.stringify(amServ));
  sjekk('ArchiMate-knappen har aria-label og title, og formatet er forklart', (await side.getAttribute('#r-eksport-archimate', 'aria-label')) === 'Eksporter ArchiMate'
    && /ArchiMate/.test(await side.getAttribute('#r-eksport-archimate', 'title') || '') && /ArchiMate:/.test(await tekst(side, '.r-formater')));
  const word = await lastNed(side, '#r-eksport-word');
  sjekk('Word: .doc med tittel, obs-merket og tabellen', /\.doc$/.test(word.navn) && /Samlet tilgang/.test(word.innhold) && /Ikke en funksjon i Altinn/i.test(word.innhold) && word.innhold.includes('nav_syfo_dialog') && /Enkelttilgang/.test(word.innhold), word.navn);
  await side.click('#r-eksport-pdf');
  await side.waitForSelector('iframe.r-utskrift', { state: 'attached' });
  const pdf = await side.evaluate(() => document.querySelector('iframe.r-utskrift').contentDocument.body.innerText);
  sjekk('PDF: utskriftsdokument med rollen og tjenestene', /Samlet tilgang/.test(pdf) && /Skoleleder/.test(pdf) && /nav_syfo_dialog/.test(pdf));
  await side.click('#r-vis-kart');
  // Datakart viser klyngeoversikten: området med flest av rollens pakker, med alle pakkene der markert
  const kartTilstand = () => side.evaluate(() => ({ hash: adr(), vb: document.querySelector('#vb-kart').getAttribute('aria-current'),
    trykket: [...document.querySelectorAll('#ov-rot .kart-g-gruppe[aria-pressed="true"]')].map((g) => g.getAttribute('aria-label').replace(/^Tilgangspakke: ([^,]+),.*$/, '$1')).sort(),
    mk: (document.querySelector('.ov-markert:not([hidden])') || {}).textContent || '', ogsa: (document.querySelector('.ov-ogsa .ov-ogsa-t') || {}).textContent || '',
    lenker: [...document.querySelectorAll('.ov-ogsa a')].map((a) => a.textContent) }));
  await side.waitForFunction(() => document.querySelectorAll('#ov-rot .kart-g-gruppe[aria-pressed="true"]').length === 2, null, { timeout: 15000 });
  await side.waitForTimeout(300);
  let kt = await kartTilstand();
  sjekk('«Vis som figur» åpner klyngeoversikten med begge rollens pakker markert', kt.hash === '#/datakart?omrade=oppvekst-og-utdanning&merk=pakke:sfo-leder&merk=pakke:skoleleder&fra=rolle' && kt.vb === 'page'
    && kt.trykket.join() === 'SFO-leder,Skoleleder' && /^Markert:? Tilgangspakker i området fra tilgangsprofilen \(2\): SFO-leder og Skoleleder/.test(kt.mk) && !kt.ogsa, JSON.stringify(kt));
  await bilde(side, 'RS12b-datakart-rollens-pakker');
  await side.goBack();
  await klar(side);
  sjekk('tilbake til samlet tilgang', /Samlet tilgang/.test(await tekst(side, '#innhold .h1')));
  // Skreddersydd pakke med tilganger fra en pakke i et annet område (A-ordningen, Personale) og fra en Altinn-rolle (eldre pakke):
  // pakken markeres også, og linjen over treet lenker til Personale. Tilgangen fra Altinn-rollen gjelder bare én tjeneste, så rollen
  // (og alle pakkene den gir) tas ikke med. Arbeidsområdet settes tilbake etterpå.
  {
    const for0 = fs.readFileSync(wsFil, 'utf8'); // fila legges tilbake uendret etterpå
    const w = lesFil(wsFil);
    w.pakker.find((p) => p.id === PID).tilganger.push({ tjeneste: 'ske-innrapportering-amelding', handlinger: ['read'], kilde: 'pakke:a-ordning' }, { tjeneste: RTJ, handlinger: ['read'], kilde: 'rolle:daglig-leder' });
    skrivFil(wsFil, w);
    await gaa(side, `#/roller/${aid}`);   // samlet tilgang står allerede i adressen: en annen rute først, så den hentes på nytt
    await gaa(side, `#/roller/${aid}/rolle/${rid}/samlet`);
    const href2 = adrN(await side.getAttribute('#r-vis-kart', 'href'));
    sjekk('«Vis som figur» med skreddersydd pakke fra flere områder: pakken fra det andre området er med, Altinn-rollen i den eldre pakken er ikke', href2 === '#/datakart?merk=pakke:sfo-leder&merk=pakke:skoleleder&merk=pakke:a-ordning&fra=rolle', href2);
    await side.click('#r-vis-kart');
    await side.waitForSelector('.ov-ogsa a', { timeout: 15000 });
    await side.waitForTimeout(300);
    kt = await kartTilstand();
    sjekk('Datakart: området med flest av pakkene, begge markert, og «Tilgangspakkene fra tilgangsprofilen ligger også i: Personale (1)»', kt.hash === '#/datakart?omrade=oppvekst-og-utdanning&' + href2.split('?')[1]
      && kt.trykket.join() === 'SFO-leder,Skoleleder' && /\(2 av 3\): SFO-leder og Skoleleder/.test(kt.mk) && kt.ogsa === 'Tilgangspakkene fra tilgangsprofilen ligger også i:' && kt.lenker.join() === 'Personale (1)', JSON.stringify(kt));
    await bilde(side, 'RS12c-datakart-rollen-har-ogsa-pakker-i');
    await side.click('.ov-ogsa a');
    await side.waitForFunction(() => /^#\/datakart\?omrade=personale&/.test(adr()) && document.querySelectorAll('#ov-rot .kart-g-gruppe[aria-pressed="true"]').length === 1);
    await side.waitForTimeout(200);
    kt = await kartTilstand();
    sjekk('Datakart: lenken til Personale viser A-ordningen markert, og lenker tilbake til Oppvekst og utdanning', kt.trykket.join() === 'A-ordningen' && /\(1 av 3\): A-ordningen/.test(kt.mk) && kt.lenker.join() === 'Oppvekst og utdanning (2)', JSON.stringify(kt));
    fs.writeFileSync(wsFil, for0);
    await gaa(side, `#/roller/${aid}/rolle/${rid}/samlet`);
    sjekk('arbeidsområdet er satt tilbake', (adrN(await side.getAttribute('#r-vis-kart', 'href'))) === kartHref);
  }

  // ---------- rapporter: én rolle, én skreddersydd pakke og hele arbeidsområdet ----------
  console.log('Rapporter (skriv ut og last ned)');
  const RS = require('./rapport-sjekk.js');
  const rapportModell = () => side.evaluate(async () => { const m = (await import(new URL('assets/rapport.js', location.origin + '/').href)).aktivModell(); return { type: m.type, id: m.id, tittel: m.tittel, seksjoner: m.seksjoner.map((x) => x.tittel), rader: m.seksjoner.map((x) => (x.rader || []).length) }; });
  const rapportAlle = async (navn, type, id, aeoa, bildenavn, maa = '') => {
    await side.waitForSelector('#rapport-visning');
    const m = await rapportModell();
    if (maa) sjekk(`rapport ${type}: «${maa}» står i utskriftsvisningen`, (await tekst(side, '#rapport-dok')).includes(maa));
    sjekk(`rapport ${type}: modellen gjelder «${navn}» (${m.seksjoner.join(', ')})`, m.type === type && m.id === id && m.tittel === navn, JSON.stringify(m));
    const u = await RS.utskrift(side);
    sjekk(`rapport ${type}: utskriftsvisningen viser alle seksjonene, bunnteksten og «Data hentet …»`, u.length === 0, u.join('; '));
    if (bildenavn) await bilde(side, bildenavn, false);
    for (const f of await RS.lastNedAlle(side)) {
      const avvik = RS.sjekkFil(f.format, f.buf, { navn, aeoa });
      sjekk(`rapport ${type} ${f.format.toUpperCase()}: ${f.filnavn} har riktig signatur, navnet og æøå`, f.filnavn === `navigatoren-${type}-${id}.${f.format}` && avvik.length === 0, avvik.join('; ') || f.filnavn);
    }
    await side.keyboard.press('Escape');
    await side.waitForSelector('#rapport-visning', { state: 'detached' });
    return m;
  };
  sjekk('samlet: knappen «Skriv ut og last ned» står ved eksporten, og de gamle eksportknappene er beholdt', await side.isVisible('#r-rapport-rolle') && await side.isVisible('#r-eksport-pdf') && await side.isVisible('#r-eksport-word') && await side.isVisible('#r-eksport-archimate'));
  await side.click('#r-rapport-rolle');
  const mr = await rapportAlle('Skoleleder', 'egen-rolle', rid, 'Arbeidsområde', 'RS17-rapport-rolle', 'nav_syfo_dialog');
  sjekk('rapport egen rolle: kildene og tjenestene er med (også enkelttilgangen)', mr.seksjoner.includes('Kilder til tilgangen') && mr.seksjoner.includes('Tjenester og handlinger') && mr.rader[0] === 3);
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  sjekk('rollesiden: «Skriv ut og last ned» for den lagrede rollen', await side.isVisible('#r-rapport-rolle'));
  await gaa(side, `#/roller/${aid}`);
  const skrHref = adrN(await side.getAttribute('.r-skrliste a', 'href'));
  const skrPid = skrHref.split('/').pop();
  await gaa(side, skrHref);
  await side.click('#r-rapport-pakke');
  const mp = await rapportAlle('Skoleleder standard', 'skreddersydd', skrPid, 'Arbeidsområde');
  sjekk('rapport skreddersydd pakke: tilgangene i pakken er med', mp.seksjoner[0] === 'Tilganger i pakken' && mp.rader[0] > 0, JSON.stringify(mp));
  await gaa(side, `#/roller/${aid}`);
  await side.click('#r-rapport-ws');
  const mw = await rapportAlle('Eksempel kommune – oppvekst', 'arbeidsomrade', aid, 'Skreddersydde', 'RS17-rapport-arbeidsomrade');
  sjekk('rapport hele arbeidsområdet: hver rolle og hver skreddersydde pakke har egen seksjon', mw.seksjoner.includes('Tilgangsprofil: Skoleleder') && mw.seksjoner.includes('Tjenester og handlinger: Skoleleder')
    && mw.seksjoner.includes('Skreddersydd pakke: Skoleleder standard') && mw.seksjoner.includes('Tilgangsprofiler'), mw.seksjoner.join(' | '));

  // ---------- RS13 deling ----------
  console.log('Deling, lesetilgang og redaktør');
  await gaa(side, `#/roller/${aid}`);
  await side.click('#r-del');
  await side.waitForSelector('#r-deldialog[open]');
  sjekk('deling: fokus på «Kopier lenke»', await side.evaluate(() => document.activeElement.id) === 'r-kopier-lenke');
  sjekk('deling: lenken gir bare lesetilgang', /lesetilgang/i.test(await tekst(side, '#r-deldialog')));
  const delt = await side.inputValue('#r-delingslenke');
  sjekk('deling: lenken har #/roller/delt/', /#\/roller\/delt\/[0-9a-f]{20}\.[A-Za-z0-9_-]{32}$/.test(delt), delt);
  await side.fill('#r-ny-redaktor', RED);
  await side.click('#r-inviter');
  await side.waitForFunction(() => document.querySelectorAll('#r-medlemmer li').length === 2);
  sjekk('deling: invitert redaktør er listet som Invitert', /Invitert/.test(await tekst(side, '#r-medlemmer li[data-status="invitert"]')) && (await tekst(side, '#r-medlemmer')).includes(RED));
  sjekk('deling: hele adressen vises', (await tekst(side, '#r-deldialog')).includes(RED));
  sjekk('deling: eierens egen rad har ingen «Fjern» (som i skissen RS13)', /Eier/.test(await tekst(side, '#r-medlemmer li[data-status="eier"], #r-medlemmer li:first-child'))
    && (await side.$$eval('#r-medlemmer li:first-child button', (b) => b.length)) === 0, await tekst(side, '#r-medlemmer li:first-child'));
  await bilde(side, 'RS13-deling', false);
  await side.keyboard.press('Escape');
  await side.waitForSelector('#r-deldialog', { state: 'detached' });
  sjekk('Escape lukker dialogen og fokus går tilbake til «Del arbeidsområdet»', await side.evaluate(() => document.activeElement.id) === 'r-del');

  // ---------- RS14 lesevisning i en annen kontekst ----------
  const k2 = await nyKontekst();
  const les = await k2.newPage();
  lytt(les, 'les');
  await les.goto(delt);
  await klar(les);
  sjekk('lesevisning: banner om delingslenken (kan ikke endre)', /delingslenke/.test(await tekst(les, '.r-banner')) && /ikke endre/.test(await tekst(les, '.r-banner')));
  sjekk('lesevisning: toppfeltet sier «Lesetilgang»', /Lesetilgang/.test(await tekst(les, '#roller-konto')));
  sjekk('lesevisning: ingen endringsknapper', !(await finnes(les, '#r-ny-rolle, #r-lagre-rolle, #r-del, #r-slett-rolle, a[href$="/innstillinger"], a[href$="/logg"], .r-fane[href$="/logg"]')));
  sjekk('lesevisning: rollen med seksjonen Enkelttilganger', /Skoleleder/.test(await tekst(les, '#r-les-h1')) && /Enkelttilganger \(1\)/.test(await tekst(les, '.r-lesdetalj')) && /Meldinger om sykefraværsoppfølging/.test(await tekst(les, '.r-lesdetalj')));
  sjekk('lesevisning: etikettlinjen «Tilgangsprofil» med ikon over tittelen', await etikettIkon(les, '.r-lesdetalj', 'Tilgangsprofil'));
  sjekk('lesevisning: samme samlede liste i samme rekkefølge, uten meny og fjern-knapper', await grupper(les) === 'pakke,skr,enkelt' && await utenEtikett(les) === 0
    && !(await finnes(les, '#r-legg-til, .r-fjern, #r-tilgliste .r-hl')), await grupper(les));
  await les.click('#r-vis-alle');
  await les.waitForSelector('#r-alle-liste .r-alle-rad');
  await les.click('#r-alle-tema');
  await les.waitForSelector('#r-alle-liste .r-tema');
  sjekk('lesevisning: «Alle enkelttilganger» med alfabetisk og tematisk (fra serverens samlet tilgang)', (await les.$$eval('#r-alle-liste .r-alle-rad', (l) => l.length)) >= 3 && await les.getAttribute('#r-alle-tema', 'aria-pressed') === 'true');
  sjekk('lesevisning: ingen nøkkel lagret i nettleseren', await les.evaluate(() => !localStorage.getItem('navigator-roller-nokkel')));
  sjekk('lesevisning: navn, logo, tittel og bunntekst', (await merkevare(les)).length === 0, (await merkevare(les)).join(', '));
  await bilde(les, 'RS14-lesevisning');
  const skriv = await les.evaluate(async ([a, tok]) => (await fetch(`/api/arbeidsomrade/${a}/roller`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Delingslenke': tok }, body: '{"navn":"x"}' })).status,
    [aid, delt.split('/delt/')[1]]);
  sjekk('lesevisning: skriving med delingslenken avvises', skriv === 401 || skriv === 403, String(skriv));
  sjekk('lesevisning: «Vis som figur» markerer alle rollens pakker', (adrN(await les.getAttribute('#r-vis-kart', 'href'))) === kartHref, adrN(await les.getAttribute('#r-vis-kart', 'href')));
  await les.click('#r-se-samlet');
  await les.waitForFunction(() => adr().endsWith('/samlet'));
  await klar(les);
  sjekk('lesevisning: samlet tilgang virker', /Samlet tilgang/.test(await tekst(les, '#innhold .h1')) && await finnes(les, 'tr[data-tjeneste="nav_syfo_dialog"]'));
  const csvLes = await lastNed(les, '#r-eksport-csv');
  sjekk('lesevisning: CSV-eksport virker', csvLes.innhold.includes('nav_syfo_dialog'));
  const archiLes = await lastNed(les, '#r-eksport-archimate');
  sjekk('lesevisning: ArchiMate-eksport virker', /\.xml$/.test(archiLes.navn) && archiLes.innhold.includes('nav_syfo_dialog') && archiLes.innhold.includes('xsi:type="ApplicationService"'));
  await les.click('#r-rapport-rolle');
  await les.waitForSelector('#rapport-visning');
  const lesPdf = (await RS.lastNedAlle(les, ['pdf']))[0];
  sjekk('lesevisning: rapporten for rollen kan lastes ned som PDF', RS.sjekkFil('pdf', lesPdf.buf, { navn: 'Skoleleder' }).length === 0 && /^navigatoren-egen-rolle-/.test(lesPdf.filnavn), lesPdf.filnavn);
  await les.keyboard.press('Escape');
  await les.goBack();
  await klar(les);
  await les.click('#r-rapport-ws');
  await les.waitForSelector('#rapport-visning');
  const lesOdt = (await RS.lastNedAlle(les, ['odt']))[0];
  sjekk('lesevisning: rapporten for hele arbeidsområdet kan lastes ned (ODT)', RS.sjekkFil('odt', lesOdt.buf, { navn: 'Skoleleder' }).length === 0, lesOdt.filnavn);
  await les.keyboard.press('Escape');

  // ---------- redaktør via invitasjon ----------
  const k4 = await nyKontekst();
  const red = await k4.newPage();
  lytt(red, 'redaktør');
  const tInv = lenkeTil(RED);
  sjekk('invitasjonen er sendt på e-post', !!tInv);
  await red.goto(BASIS + '/#/roller/inn/' + tInv);
  await velgPassord(red);
  await red.waitForFunction((a) => adr() === '#/roller/' + a, aid);
  await klar(red);
  sjekk('redaktøren åpner arbeidsområdet og er Redaktør', /Redaktør/.test(await tekst(red, '#roller-konto')) && (await tekst(red, '#roller-konto')).includes(RED));
  await gaa(red, `#/roller/${aid}/rolle/${rid}`);
  await red.fill('#r-rolle-behov', 'Rektor i grunnskolen med personalansvar, SFO og tilsyn.');
  await red.click('#r-lagre-rolle');
  await red.waitForFunction(() => /Sist lagret/.test(document.querySelector('#r-rolle-status').textContent));
  // Rollen endres et annet sted mens redaktøren har den åpen: lagringen avvises, og går igjen når rollen er lest på nytt.
  const tilsyn = 'Rektor i grunnskolen med personalansvar, SFO og tilsyn.';
  await side.evaluate(async ([a, r]) => fetch(`/api/arbeidsomrade/${a}/roller/${r}`, { method: 'PUT', body: '{"behov":"Endret av eieren."}',
    headers: { 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel'), 'Content-Type': 'application/json' } }), [aid, rid]);
  await red.fill('#r-rolle-behov', tilsyn);
  await red.click('#r-lagre-rolle');
  await red.waitForFunction(() => /endret et annet sted/.test(document.querySelector('#r-rolle-feil').textContent));
  await gaa(red, `#/roller/${aid}`);
  await gaa(red, `#/roller/${aid}/rolle/${rid}`);
  sjekk('rolle endret et annet sted: lagringen avvises, og den andre endringen beholdes', await red.inputValue('#r-rolle-behov') === 'Endret av eieren.');
  for (const behov of ['Første lagring.', tilsyn]) {
    await red.fill('#r-rolle-behov', behov);
    const [s] = await Promise.all([red.waitForResponse((r) => r.request().method() === 'PUT'), red.click('#r-lagre-rolle')]);
    await red.waitForFunction(() => /Sist lagret/.test(document.querySelector('#r-rolle-status').textContent));
    sjekk('… og rollen kan lagres igjen (to ganger på samme side)', s.status() === 200, String(s.status()));
  }
  sjekk('redaktøren kan endre rollen', (await tekst(red, '#r-rolle-status')).includes(RED));

  // ---------- RS15 endringslogg ----------
  console.log('Endringslogg, innstillinger og utfasede valg');
  await gaa(side, `#/roller/${aid}/logg`);
  const logg = await tekst(side, '#r-loggtabell tbody');
  sjekk('loggen: endringer med hele adressen og enkelttilgang', logg.includes(RED) && logg.includes(EIER) && /enkelttilgang/i.test(logg), logg.slice(0, 300));
  sjekk('WCAG 3.1.2: handlingen og detaljene i loggen er merket som norske', await side.$$eval('#r-loggtabell tbody tr', (l) => l.length > 0 && l.every((x) => x.querySelector('strong').lang === 'no' && x.lastElementChild.lang === 'no')));
  await side.click('#r-loggfilter-deling');
  const dl = await side.$$eval('#r-loggtabell tbody tr', (l) => l.map((x) => x.dataset.type));
  sjekk('loggfilter «Deling og redaktører»', dl.length > 0 && dl.every((t) => /^(redaktor|deling|eier|arbeidsomrade)/.test(t)), dl.join(','));
  await side.click('#r-loggfilter-alle');
  await bilde(side, 'RS15-endringslogg');
  const lcsv = await lastNed(side, '#r-logg-csv');
  sjekk('loggen kan eksporteres som CSV', /\.csv$/.test(lcsv.navn) && lcsv.innhold.split('\n').length > 3);

  // ---------- RS16 innstillinger (uten valg for utfasede roller og tjenester) ----------
  await gaa(side, `#/roller/${aid}/innstillinger`);
  sjekk('innstillinger: ingen valg eller tekst om utfasede roller og tjenester', !(await finnes(side, '#r-vis-a2')) && !/Altinn ?[2]|Altinn-versjon/.test(await tekst(side, '#innhold')));
  await bilde(side, 'RS16-innstillinger');

  // ---------- utfasede valg i eldre lagrede roller og pakker fjernes stille ----------
  // Arbeidsområdet endres direkte på disken, som om det var lagret før de utfasede rollene og tjenestene ble tatt ut av dataene.
  const A2TJ = 'acn-migratedcorrespondence-3008-102';
  const lagretWs = () => lesFil(wsFil);
  const gammelPakke = 'p0a2a2a2a2a2a';
  const rollerFor = [...lagretWs().roller.find((x) => x.id === rid).altinnRoller];
  {
    const ws = lagretWs();
    const r = ws.roller.find((x) => x.id === rid);
    r.altinnRoller.push('a0236', 'sens');
    r.enkelttilganger.push({ tjeneste: A2TJ, handlinger: ['read'] });
    const t = Math.floor(Date.now() / 1000);
    ws.pakker.push({ id: gammelPakke, navn: 'Fellespakke for gammel post', beskrivelse: 'Brukes i testen av søk.', lagetFor: null,
      tilganger: [{ tjeneste: A2TJ, handlinger: ['read'], kilde: 'enkelttilgang' }, { tjeneste: 'ske-innrapportering-amelding', handlinger: ['read'], kilde: 'rolle:a0236' },
        { tjeneste: 'udir-tilsyn-les', handlinger: ['access'], kilde: 'enkelttilgang' }], opprettet: t, endret: t, endretAv: 'p***@eksempel.kommune.no' });
    skrivFil(wsFil, ws);
  }
  const a2spor = /Taushetsbelagt|Correspondence Sanity|acn-migratedcorrespondence|a0236|skjult|Altinn ?[2]|migrert fra Altinn/;
  const innhold = () => side.evaluate(() => document.querySelector('#innhold').innerText);
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  await side.reload();
  await klar(side);
  sjekk('eldre lagret rolle med utfasede valg: åpnes uten feil, og valgene vises ikke i noen form', /Skoleleder/.test(await tekst(side, '#innhold .h1')) && !a2spor.test(await innhold())
    && !(await finnes(side, `#r-enkeltliste [data-tjeneste="${A2TJ}"]`)) && !(await finnes(side, '.feilboks:not([hidden]), .r-feil:not(:empty)')), await tekst(side, '#r-tilganger'));
  await gaa(side, `#/roller/${aid}/rolle/${rid}/samlet`);
  sjekk('samlet tilgang uten de utfasede valgene', !(await finnes(side, `tr[data-tjeneste="${A2TJ}"]`)) && !a2spor.test(await innhold()));
  /** Antall roller og skreddersydde pakker i oversikten som søkene treffer. */
  const oversiktSok = async (q) => {
    await side.fill('#r-rollesok', q);
    await side.fill('#r-skrsok', q);
    return { roller: await side.$$eval('#r-rolleliste [data-rolle]', (l) => l.length), pakker: await side.$$eval('#r-skrliste [data-pakke]', (l) => l.length) };
  };
  await gaa(side, `#/roller/${aid}`);
  sjekk('oversikten: ingen spor av de utfasede valgene', !a2spor.test(await innhold()));
  for (const q of ['Taushetsbelagt', 'Correspondence Sanity', 'acn-migratedcorrespondence']) {
    const n = await oversiktSok(q);
    sjekk(`søket i oversikten treffer ikke utfasede valg («${q}»)`, n.roller === 0 && n.pakker === 0, JSON.stringify(n));
  }
  const nVanlig = await oversiktSok('gammel post');
  sjekk('søket finner den eldre skreddersydde pakken på navnet', nVanlig.pakker === 1, JSON.stringify(nVanlig));
  const kortPakke = await tekst(side, `#r-skrliste [data-pakke="${gammelPakke}"]`);
  sjekk('den eldre pakken teller bare tilgangen som ikke er utfaset', /\b1 tjeneste\b/.test(kortPakke) && !a2spor.test(kortPakke), kortPakke);
  await side.fill('#r-rollesok', '');
  await side.fill('#r-skrsok', '');
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  await leggTil(side, 'skr');
  await side.fill('#r-eks-sok', 'Correspondence Sanity');
  sjekk('«Legg til eksisterende» treffer ikke pakken på den utfasede tjenesten', !(await finnes(side, `#r-eks-treff [data-pakke="${gammelPakke}"]`)));
  await side.fill('#r-eks-sok', 'gammel post');
  sjekk('«Legg til eksisterende» finner pakken på navnet', await finnes(side, `#r-eks-treff [data-pakke="${gammelPakke}"]`));
  await side.fill('#r-eks-sok', '');
  // Altinn-roller kan ikke legges til lenger (ikke i menyen), og rollesøket i data-API-et treffer heller ikke utfasede roller.
  sjekk('«Legg til» har ikke Altinn-rolle', !/Altinn-rolle/.test(await tekst(side, '#r-legg-til-meny')) && (await side.$$eval('#r-legg-til-meny [role=menuitem]', (l) => l.length)) === 3);
  const rolleTreff = await side.evaluate(async () => (await (await fetch('/api/sok?q=Taushetsbelagt%20post&type=rolle&grense=15')).json()).map((t) => t.navn).join('|'));
  sjekk('rollesøket finner ikke utfasede roller', !/Taushetsbelagt/.test(rolleTreff), rolleTreff);
  await leggTil(side, 'enkelt');
  await side.fill('#r-enkeltsok', 'Correspondence Sanity');
  await side.waitForFunction(() => /Ingen treff/.test(document.querySelector('#r-enkeltstatus').textContent));
  sjekk('søket etter enkelttilganger finner ikke utfasede tjenester', !(await finnes(side, '#r-enkelttreff button')) && !/Correspondence Sanity/.test(await tekst(side, '#r-enkelttreff')), await tekst(side, '#r-enkelttreff'));
  await side.fill('#r-enkeltsok', '');
  const forLagring = lagretWs().roller.find((x) => x.id === rid);
  sjekk('visningen alene lagrer ikke (valgene står i fila til neste lagring)', forLagring.altinnRoller.includes('a0236') && forLagring.enkelttilganger.some((e) => e.tjeneste === A2TJ));
  await side.fill('#r-rolle-behov', 'Rektor i grunnskolen med personalansvar og ansvar for SFO. Endret etter oppryddingen.');
  await side.click('#r-lagre-rolle');
  await side.waitForFunction(() => /Sist lagret/.test(document.querySelector('#r-rolle-status').textContent));
  await klar(side);
  const etterLagring = lagretWs().roller.find((x) => x.id === rid);
  sjekk('lagring virker, og de utfasede valgene er borte fra den lagrede rollen', !a2spor.test(await innhold()) && !etterLagring.altinnRoller.includes('a0236')
    && !etterLagring.altinnRoller.includes('sens') && !etterLagring.enkelttilganger.some((e) => e.tjeneste === A2TJ) && JSON.stringify(etterLagring.altinnRoller) === JSON.stringify(rollerFor), JSON.stringify(etterLagring.altinnRoller));
  sjekk('… og fra den eldre pakken (arbeidsområdet lagres uten dem)', lagretWs().pakker.find((x) => x.id === gammelPakke).tilganger.map((t) => t.tjeneste).join(',') === 'udir-tilsyn-les',
    JSON.stringify(lagretWs().pakker.find((x) => x.id === gammelPakke).tilganger));
  // En Altinn-rolle lagret fra før (ikke utfaset i dataene): vises sist som «Altinn-roller (utfases)», kan fjernes, men ikke legges til.
  { const ws = lagretWs(); ws.roller.find((x) => x.id === rid).altinnRoller.push('daglig-leder'); skrivFil(wsFil, ws); }
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  await side.reload();
  await klar(side);
  sjekk('rolle lagret fra før: står sist i listen, merket «Roller (eldre valg, kan ikke legges til)» og «Rolle (eldre valg)»', (await grupper(side)).endsWith(',rolle')
    && /Roller \(eldre valg, kan ikke legges til\) \(1\)/.test(await tekst(side, '#r-gr-roller-t')) && /Daglig leder/.test(await tekst(side, '#r-gr-roller')) && /^Rolle \(eldre valg\)$/.test(await tekst(side, '#r-gr-roller .r-typeetikett')), await tekst(side, '#r-gr-roller'));
  {
    // «Alle tjenester» med en Altinn-rolle lagret fra før (Daglig leder har over 500 direkte tilganger, som GET /api/rolle kutter):
    // samme antall og samme overlapp som serverens samlede tilgang.
    const srv = await side.evaluate(async ([a, r]) => (await (await fetch(`/api/arbeidsomrade/${a}/roller/${r}/samlet`, { headers: { 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel') } })).json()), [aid, rid]);
    if (await side.getAttribute('#r-vis-alle', 'aria-expanded') !== 'true') await side.click('#r-vis-alle');
    if (await side.getAttribute('#r-alle-alfa', 'aria-pressed') !== 'true') await side.click('#r-alle-alfa');
    await side.waitForFunction((n) => document.querySelectorAll('#r-alle-liste .r-alle-rad').length === n, srv.antall.tjenester, { timeout: 15000 }).catch(() => {});
    const klient = await side.evaluate(() => ({ n: document.querySelectorAll('#r-alle-liste .r-alle-rad').length, o: document.querySelectorAll('#r-alle-liste .r-alle-overlapp').length }));
    sjekk('«Alle tjenester» med Altinn-rollen Daglig leder (over 500 direkte tilganger): samme antall og overlapp som serveren', srv.antall.tjenester > 500 && klient.n === srv.antall.tjenester && klient.o === srv.antall.overlapp,
      `${klient.n}/${srv.antall.tjenester} tjenester, ${klient.o}/${srv.antall.overlapp} overlapp`);
  }
  await side.click('#r-gr-roller .r-fjern');
  await side.click('#r-lagre-rolle');
  await side.waitForFunction(() => /Sist lagret/.test(document.querySelector('#r-rolle-status').textContent));
  await klar(side);
  sjekk('Altinn-rollen kan fjernes, og fjerningen lagres', !(await finnes(side, '#r-gr-roller')) && JSON.stringify(lagretWs().roller.find((x) => x.id === rid).altinnRoller) === JSON.stringify(rollerFor));
  await gaa(side, `#/roller/${aid}/logg`);
  sjekk('endringsloggen nevner ikke de utfasede valgene', !a2spor.test(await innhold()));
  sjekk('testpakken for søk er slettet igjen', await side.evaluate(async ([a, p]) => (await fetch(`/api/arbeidsomrade/${a}/pakker/${p}`,
    { method: 'DELETE', headers: { 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel'), Accept: 'application/json' } })).ok, [aid, gammelPakke]));
  // Ny skreddersydd pakke: pakkens tjenester har ingen utfasede tjenester.
  await gaa(side, `#/roller/${aid}/pakke/ny`);
  await apnePakke(side, 'aksjer', 'aksjer-og-eierforhold');
  const hode = await tekst(side, '.r-gruppe-hode');
  sjekk('pakkens tjenester: ingen utfasede tjenester (2 tjenester i Aksjer og eierforhold)', !(await finnes(side, '.r-grupper [data-tjeneste="brg-migratedcorrespondence-5640-2021"]'))
    && /\b2 tjenester\b/.test(hode) && (await side.$$eval('.r-grupper .r-tjrad', (l) => l.length)) === 2, hode);
  await leggTil(side, 'tjeneste');
  await side.fill('#r-tjenestesok', 'Tidligere melding');
  await side.waitForFunction(() => /treff|tjenest/.test(document.querySelector('#r-tjenestestatus').textContent));
  sjekk('søket i pakkens tjenester treffer ikke den utfasede tjenesten', !(await finnes(side, '#r-tjenestetreff [data-treff="brg-migratedcorrespondence-5640-2021"]')), await tekst(side, '#r-tjenestetreff'));
  await side.fill('#r-tjenestesok', 'Correspondence Sanity');
  sjekk('tjenestesøket i pakken treffer ikke utfasede tjenester', /Ingen treff/.test(await tekst(side, '#r-tjenestestatus')) && !(await finnes(side, '#r-tjenestetreff li')), await tekst(side, '#r-tjenestetreff'));
  await gaa(side, `#/roller/${aid}`);
  for (const [navn, h] of [['arbeidsområdet', `#/roller/${aid}`], ['rolle', `#/roller/${aid}/rolle/${rid}`], ['samlet tilgang', `#/roller/${aid}/rolle/${rid}/samlet`],
    ['endringslogg', `#/roller/${aid}/logg`], ['innstillinger', `#/roller/${aid}/innstillinger`], ['ukjent rolle (feilside)', `#/roller/${aid}/rolle/rfinnesikke`]]) {
    await gaa(side, h);
    const avvik = await merkevare(side);
    sjekk(`${navn}: navn, logo, tittel og bunntekst`, avvik.length === 0, avvik.join(', '));
  }

  // ---------- RS17 bekreftelser ----------
  console.log('Bekreftelser, fornyet lenke, tema og tastatur');
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  await side.click('#r-slett-rolle');
  await side.waitForSelector('dialog.r-bekreft[open]');
  sjekk('slett rolle: dialog med fokus på Avbryt', await side.evaluate(() => document.activeElement.id) === 'r-b-avbryt' && /Slette tilgangsprofilen Skoleleder/.test(await tekst(side, 'dialog.r-bekreft h2')));
  sjekk('slett rolle: sier at den skreddersydde pakken ikke slettes', /Skoleleder standard/.test(await tekst(side, 'dialog.r-bekreft')));
  sjekk('slett rolle: ingen «null» i dialogteksten', !/null/.test(await tekst(side, 'dialog.r-bekreft')), await tekst(side, 'dialog.r-bekreft'));
  await bilde(side, 'RS17-bekreftelse', false);
  await side.keyboard.press('Escape');
  await side.waitForSelector('dialog.r-bekreft', { state: 'detached' });
  sjekk('Escape avbryter, rollen finnes fortsatt, fokus tilbake på knappen', /\/rolle\/r/.test(await side.evaluate(() => adr())) && await side.evaluate(() => document.activeElement.id) === 'r-slett-rolle');
  // Ulagrede endringer → bekreftelse ved navigering bort.
  await side.fill('#r-rolle-navn', 'Skoleleder 2');
  await side.click('.r-smuler a');
  await side.waitForSelector('dialog.r-bekreft[open]');
  sjekk('ulagrede endringer: bekreftelse før du forlater rollen', /Forkaste endringene/.test(await tekst(side, 'dialog.r-bekreft')));
  sjekk('ulagrede endringer: ingen «null» i dialogteksten', !/null/.test(await tekst(side, 'dialog.r-bekreft')), await tekst(side, 'dialog.r-bekreft'));
  await side.click('#r-b-avbryt');
  sjekk('ulagrede endringer: Avbryt blir på siden', /\/rolle\/r/.test(await side.evaluate(() => adr())) && await side.inputValue('#r-rolle-navn') === 'Skoleleder 2');
  await side.click('.r-smuler a');
  await side.click('#r-b-ok');
  await side.waitForFunction((a) => adr() === '#/roller/' + a, aid);
  await klar(side);
  sjekk('ulagrede endringer forkastes ved «Forlat siden»', /Skoleleder/.test(await tekst(side, '[data-rolle] h2')) && !/Skoleleder 2/.test(await tekst(side, '#innhold')));
  // Forny delingslenken
  await side.click('#r-del');
  await side.waitForSelector('#r-deldialog[open]');
  await side.click('#r-forny-lenke');
  await side.waitForSelector('dialog.r-bekreft[open]');
  await side.click('#r-b-ok');
  await side.waitForFunction((g) => document.querySelector('#r-delingslenke') && document.querySelector('#r-delingslenke').value !== g, delt);
  const ny = await side.inputValue('#r-delingslenke');
  sjekk('ny delingslenke etter fornying', ny !== delt);
  await side.keyboard.press('Escape');
  await les.goto(delt.replace('#/roller', '#/roller') + '/rolle/' + rid);
  await les.reload();
  await klar(les);
  sjekk('gammel delingslenke: forklaring om at den er fornyet', /fornyet/i.test(await tekst(les, '#innhold')), await tekst(les, '#innhold .h1'));
  await les.goto(ny);
  await klar(les);
  sjekk('ny delingslenke virker', /Skoleleder/.test(await tekst(les, '#innhold')));
  const lesTekst = await les.evaluate(() => document.querySelector('#innhold').innerText);
  sjekk('lesevisning: ingen utfasede valg', !/Taushetsbelagt|Correspondence Sanity|Post\/arkiv|skjult|Altinn ?[2]/.test(lesTekst),
    (lesTekst.match(/.{0,60}(Taushetsbelagt|Correspondence Sanity|Post\/arkiv|skjult|Altinn ?[2]).{0,60}/) || [''])[0]);
  await k2.close();

  // ---------- tema ----------
  sjekk('WCAG 1.3.1: typen på merkelappene står som skjult tekst', await side.$$eval('.r-rollekort .r-chip:is(.r-pakke, .r-skr)', (l) => l.length > 0 && l.every((x) => /: $/.test(x.querySelector('.skjult')?.textContent))));
  for (const tema of ['kartotek', 'kontrollrom', 'petrol']) {
    await side.click('#innst-knapp');
    await side.evaluate((t) => document.querySelector(`#innst-panel input[name="tema"][value="${t}"]`).click(), tema);
    await side.keyboard.press('Escape');
    await side.waitForTimeout(100);
    const farge = await side.evaluate(() => {
      const c = document.querySelector('.r-chip.r-pakke');
      const v = getComputedStyle(document.documentElement).getPropertyValue('--accentSoft').trim();
      const tmp = document.createElement('i'); tmp.style.color = v; document.body.append(tmp); const fasit = getComputedStyle(tmp).color; tmp.remove();
      return { bg: getComputedStyle(c).backgroundColor, fasit, tema: document.documentElement.dataset.tema || 'petrol' };
    });
    sjekk(`tema ${tema}: pakkebrikkene følger temaet`, farge.bg === farge.fasit && farge.tema === tema, JSON.stringify(farge));
    if (tema === 'kontrollrom') await bilde(side, 'RS07-tema-kontrollrom', false);
  }

  // ---------- tastatur i oversikten ----------
  await side.focus('#r-ny-rolle');
  await side.keyboard.press('Enter');
  await side.waitForFunction(() => adr().endsWith('/rolle/ny'));
  await klar(side);
  sjekk('tastatur: Enter på «Ny tilgangsprofil» åpner skjemaet med fokus på overskriften', await side.evaluate(() => document.activeElement.classList.contains('h1')));
  await side.goBack();
  await klar(side);

  // ---------- skreddersydde pakker felles for arbeidsområdet ----------
  console.log('Skreddersydd pakke uten rolle, søk på tvers av roller');
  await gaa(side, `#/roller/${aid}`);
  sjekk('oversikt: hjelpeteksten sier at pakkene kan brukes i alle roller', /kan brukes i alle tilgangsprofiler/.test(await tekst(side, '.r-sidekolonne')), await tekst(side, '.r-sidekolonne'));
  await side.click('#r-ny-skr-felles');
  await side.waitForFunction((a) => adr() === `#/roller/${a}/pakke/ny`, aid);
  await klar(side);
  sjekk('ny pakke uten rolle: ingen «For rollen …», felles ingress', (await tekst(side, '.r-redhode .r-overlinje')) === 'Skreddersydd pakke' && /én gang for arbeidsområdet/.test(await tekst(side, '.r-redhode')), await tekst(side, '.r-redhode'));
  await side.fill('#r-pakke-navn', 'Felles lederstøtte');
  await side.fill('#r-pakke-beskrivelse', 'Laget fra oversikten, uten rolle.');
  await apnePakke(side, 'skole', 'skoleleder');
  for (const id of await side.$$eval('.r-gruppe [data-kilde="pakke:skoleleder"] .r-avkryss:not([disabled])', (x) => x.slice(0, 2).map((b) => b.id))) await side.check('#' + id);
  await side.waitForTimeout(150);
  await side.click('#r-lagre-pakke');
  await side.waitForFunction((a) => adr() === '#/roller/' + a, aid);
  await klar(side);
  const skrSide = await tekst(side, '#r-skrliste');
  sjekk('pakken uten rolle står i oversikten og brukes ikke i noen tilgangsprofil', /Felles lederstøtte/.test(skrSide) && /brukes ikke i noen tilgangsprofil/.test(await tekst(side, '#r-skrliste li:first-child')), skrSide);
  sjekk('oversikten: «Skreddersydde pakker (2)»', /\(2\)/.test(await tekst(side, '#r-skr-t')));
  await side.fill('#r-skrsok', 'lederstøtte');
  sjekk('søk i oversikten filtrerer på navn', (await side.$$eval('#r-skrliste > li[data-pakke]', (l) => l.length)) === 1 && /Felles lederstøtte/.test(await tekst(side, '#r-skrliste')));
  sjekk('søk i oversikten: statusmelding med antall', /1 pakke av 2/.test(await tekst(side, '#r-skrsok-status')), await tekst(side, '#r-skrsok-status'));
  // Søk på en tjenestetittel som bare står i pakkens tilganger (ikke i navnet eller beskrivelsen).
  const fellesTjTittel = await side.evaluate(async (a) => {
    const w = await (await fetch(`/api/arbeidsomrade/${a}`, { headers: { 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel') } })).json();
    const p = w.pakker.find((x) => x.navn === 'Felles lederstøtte');
    return w.oppslag.tjenester[p.tilganger[0].tjeneste].tittel;
  }, aid);
  sjekk('tjenestetittelen står ikke i pakkenavnet', !/lederstøtte|laget fra oversikten/i.test(fellesTjTittel), fellesTjTittel);
  await side.fill('#r-skrsok', fellesTjTittel);
  sjekk('søk i oversikten finner på tjenestetittel', /Felles lederstøtte/.test(await tekst(side, '#r-skrliste')), `${fellesTjTittel}: ${await tekst(side, '#r-skrliste')}`);
  await side.fill('#r-skrsok', 'finnesikkexyz');
  sjekk('søk i oversikten uten treff', /Ingen skreddersydde pakker passer/.test(await tekst(side, '#r-skrliste')));
  await side.fill('#r-skrsok', '');
  // Ny rolle: finn pakken laget i en annen rolle og pakken uten rolle med søket i «Legg til eksisterende».
  await side.click('#r-ny-rolle');
  await klar(side);
  await side.fill('#r-rolle-navn', 'Assistent');
  sjekk('rolleredigeringen har ingen <select> for eksisterende pakker', !(await finnes(side, '#r-velg-eksisterende')) && !(await finnes(side, '#r-tilganger select')));
  await leggTil(side, 'skr');
  sjekk('«Legg til» → «Skreddersydd tilgangspakke» åpner søket i eksisterende pakker med fokus i feltet, og «Lag ny»', await side.evaluate(() => document.activeElement.id === 'r-eks-sok') && await side.getAttribute('#r-legg-til', 'aria-expanded') === 'false'
    && await finnes(side, '#r-ny-skr'));
  sjekk('søkefeltet har etikett, listen har navn', /Søk i arbeidsområdets skreddersydde pakker/.test(await tekst(side, 'label[for="r-eks-sok"]')) && !!(await side.getAttribute('#r-eks-treff', 'aria-label')));
  sjekk('uten søk vises alle pakkene i arbeidsområdet (2)', (await side.$$eval('#r-eks-treff li[data-pakke]', (l) => l.length)) === 2 && /2 pakker kan legges til/.test(await tekst(side, '#r-eks-status')), await tekst(side, '#r-eks-status'));
  await side.fill('#r-eks-sok', 'skoleleder standard');
  sjekk('søket finner pakken laget i en annen rolle, med hvilke roller som bruker den', /Skoleleder standard/.test(await tekst(side, '#r-eks-treff')) && /brukes i 1 tilgangsprofil \(Skoleleder\)/.test(await tekst(side, '#r-eks-treff')), await tekst(side, '#r-eks-treff'));
  await side.fill('#r-eks-sok', fellesTjTittel);
  sjekk('«Legg til eksisterende» finner på tjenestetittel', /Felles lederstøtte/.test(await tekst(side, '#r-eks-treff')), await tekst(side, '#r-eks-treff'));
  await side.fill('#r-eks-sok', 'lederstøtte');
  sjekk('søket finner pakken uten rolle (felles)', (await side.$$eval('#r-eks-treff li[data-pakke]', (l) => l.length)) === 1 && /Felles for arbeidsområdet/.test(await tekst(side, '#r-eks-treff')), await tekst(side, '#r-eks-treff'));
  sjekk('statusmelding (aria-live) med antall treff', /1 pakke kan legges til/.test(await tekst(side, '#r-eks-status')) && await side.getAttribute('#r-eks-status', 'aria-live') === 'polite');
  await side.focus('#r-eks-sok');
  await side.keyboard.press('ArrowDown');
  await side.evaluate(() => { window.__skrMelding = document.querySelector('#r-tilg-melding'); });
  sjekk('tastatur: pil ned går til «Legg til»', await side.evaluate(() => document.activeElement.getAttribute('aria-label')) === 'Legg til Felles lederstøtte i tilgangsprofilen');
  await side.keyboard.press('Enter');
  await side.waitForFunction(() => /Felles lederstøtte/.test(document.querySelector('#r-gr-skr')?.textContent || ''));
  await side.waitForFunction(() => /er lagt til i tilgangsprofilen/.test(document.querySelector('#r-tilg-melding')?.textContent || ''));
  sjekk('pakken er lagt til rollen, med melding', /er lagt til i tilgangsprofilen/.test(await tekst(side, '#r-tilg-melding')) && /\(1\)/.test(await tekst(side, '#r-gr-skr-t')));
  sjekk('meldingen står i den samme live-regionen som før (lages ikke på nytt)', await side.evaluate(() => window.__skrMelding === document.querySelector('#r-tilg-melding')));
  sjekk('fokus står i søkefeltet etter «Legg til»', await side.evaluate(() => document.activeElement.id) === 'r-eks-sok');
  sjekk('søket er tømt etter «Legg til», statusen viser pakkene som er igjen', await side.inputValue('#r-eks-sok') === '' && /1 pakke kan legges til/.test(await tekst(side, '#r-eks-status')), await tekst(side, '#r-eks-status'));
  sjekk('pakken står ikke lenger blant treffene', !/Felles lederstøtte/.test(await tekst(side, '#r-eks-treff')));
  await side.click('#r-lagre-rolle');
  await side.waitForFunction(() => /\/rolle\/r[0-9a-f]+$/.test(adr()));
  await klar(side);
  const assistent = await side.evaluate(() => adr().split('/').pop());
  sjekk('rollen Assistent er lagret med den felles pakken', /Felles lederstøtte/.test(await tekst(side, '#r-gr-skr')) && /brukes i 1 tilgangsprofil/.test(await tekst(side, '#r-gr-skr')), await tekst(side, '#r-gr-skr'));
  // Pakkens side uten rolle: «Brukes i tilgangsprofiler (1)» og at den er felles.
  await gaa(side, `#/roller/${aid}`);
  // Søk på rollenavnet (står verken i pakkenavnet eller beskrivelsen): bare pakken som brukes i rollen Assistent.
  await side.fill('#r-skrsok', 'assistent');
  sjekk('søk i oversikten finner på rollenavn', (await side.$$eval('#r-skrliste > li[data-pakke]', (l) => l.length)) === 1 && /Felles lederstøtte/.test(await tekst(side, '#r-skrliste')), await tekst(side, '#r-skrliste'));
  await side.fill('#r-skrsok', '');
  await side.click('#r-skrliste a:text("Felles lederstøtte")');
  await side.waitForFunction(() => /\/pakke\/p[0-9a-f]+$/.test(adr()));
  await klar(side);
  sjekk('pakkens side: brukes i 1 tilgangsprofil', /Brukes i 1 tilgangsprofil: Assistent/.test(await tekst(side, '.r-samletlinje')), await tekst(side, '.r-samletlinje'));
  // Rydd opp: slett rollen Assistent og pakken.
  await gaa(side, `#/roller/${aid}/rolle/${assistent}`);
  await side.click('#r-slett-rolle');
  await side.click('#r-b-ok');
  await side.waitForFunction((a) => adr() === '#/roller/' + a, aid);
  await klar(side);
  await side.click('#r-skrliste a:text("Felles lederstøtte")');
  await klar(side);
  await side.click('#r-slett-pakke');
  await side.waitForSelector('dialog.r-bekreft[open]');
  await side.click('#r-b-ok');
  await side.waitForFunction((a) => adr() === '#/roller/' + a, aid);
  await klar(side);
  sjekk('den felles pakken er slettet', /\(1\)/.test(await tekst(side, '#r-skr-t')) && !/Felles lederstøtte/.test(await tekst(side, '#r-skrliste')));

  // ---------- mobil og nettbrett (iPhone 13, iPad Mini, 360 px; lyst og mørkt tema) ----------
  // Innlogget med samme nøkkel som eieren. Ingen vannrett rulling, ingenting utenfor skjermkanten, ingen tekst oppå
  // annen tekst, og minst 44 × 44 px trykkflate på knapper og faner (se mobil.js).
  console.log('Mobil og nettbrett');
  {
    const nokkel = await side.evaluate(() => localStorage.getItem('navigator-roller-nokkel'));
    const skrHref = await side.evaluate((a) => { const x = [...document.querySelectorAll('a[href]')].map((e) => adr(e.getAttribute('href'))).find((h) => h.startsWith(`#/roller/${a}/`) && h.includes('/pakke/') && !h.endsWith('/ny')); return x || null; }, aid);
    const ruter = [['arbeidsområdet', `#/roller/${aid}`], ['rollen', `#/roller/${aid}/rolle/${rid}`], ['samlet tilgang', `#/roller/${aid}/rolle/${rid}/samlet`],
      ['ny skreddersydd pakke', `#/roller/${aid}/pakke/ny`], ['endringsloggen', `#/roller/${aid}/logg`], ['innstillinger', `#/roller/${aid}/innstillinger`], ['mine arbeidsområder', '#/roller/mine']];
    if (skrHref) ruter.splice(3, 0, ['skreddersydd pakke', skrHref]);
    for (const [enhet, tema] of [['iPhone 13', 'petrol'], ['iPhone 13', 'kontrollrom'], ['iPad Mini', 'petrol'], ['iPad Mini', 'kontrollrom'], ['360 px', 'petrol']]) {
      const km = await nettleser.newContext({ ...ENHETER[enhet] });
      await km.addInitScript(([t, n]) => { if (!sessionStorage.getItem('mob-init')) { localStorage.clear(); localStorage.setItem('navigator-tema', t); if (n) localStorage.setItem('navigator-roller-nokkel', n); sessionStorage.setItem('mob-init', '1'); } }, [tema, nokkel]);
      const ms = await km.newPage();
      lytt(ms, 'mobil ' + enhet);
      await ms.goto(BASIS + '/#/roller/' + aid);
      await klar(ms);
      const avvik = [];
      let a;
      for (const [navn, hash] of ruter) {
        await gaa(ms, hash);
        const a = await mobilsjekk(ms);
        if (a.length) avvik.push(`${navn}: ${beskrivMobil(a)}`);
      }
      // «Legg til»-menyen åpen, velgeren for skreddersydde pakker og «Alle enkelttilganger» (tematisk) åpne
      await gaa(ms, `#/roller/${aid}/rolle/${rid}`);
      await ms.tap('#r-legg-til');
      a = await mobilsjekk(ms);
      const menyInne = await ms.evaluate(() => { const r = document.querySelector('#r-legg-til-meny').getBoundingClientRect(); return r.left >= 0 && r.right <= document.documentElement.clientWidth; });
      if (a.length || !menyInne) avvik.push(`«Legg til»-menyen: ${beskrivMobil(a)}${menyInne ? '' : ' menyen går utenfor skjermen'}`);
      await ms.tap('#r-lt-skr');
      await ms.waitForSelector('#r-velger:not([hidden])');
      await ms.tap('#r-vis-alle');
      await ms.tap('#r-alle-tema');
      await ms.waitForSelector('#r-alle-liste .r-tema');
      a = await mobilsjekk(ms);
      if (a.length) avvik.push(`velger og alle enkelttilganger: ${beskrivMobil(a)}`);
      if (enhet === 'iPhone 13' && tema === 'petrol') await skjermbilde(ms, 'RS40-mobil-rolle-alle-tematisk');
      // rapporten for rollen (utskriftsvisningen) og bekreftelsesdialogen
      await gaa(ms, `#/roller/${aid}/rolle/${rid}`);
      await ms.tap('#r-rapport-rolle');
      await ms.waitForSelector('#rapport-visning');
      a = await mobilsjekk(ms);
      if (a.length) avvik.push(`rapport: ${beskrivMobil(a)}`);
      await ms.keyboard.press('Escape');
      await ms.tap('#r-slett-rolle');
      await ms.waitForSelector('dialog.r-bekreft[open]');
      a = await mobilsjekk(ms);
      const dlg = await ms.evaluate(() => { const r = document.querySelector('dialog.r-bekreft[open]').getBoundingClientRect(); return r.left >= 0 && r.right <= document.documentElement.clientWidth; });
      if (a.length || !dlg) avvik.push(`bekreftelse: ${beskrivMobil(a)}${dlg ? '' : ' dialogen går utenfor skjermen'}`);
      await ms.tap('#r-b-avbryt');
      sjekk(`mobil ${enhet} [${tema}]: Egne roller uten vannrett rulling, kuttet eller overlappende tekst, og med 44 px trykkflate`, avvik.length === 0, avvik.join(' || '));
      await km.close();
    }
    // forsiden og innloggingen uten nøkkel (kontolinjen «Ikke innlogget» / «Logg inn» ligger ikke oppå navnet)
    for (const enhet of ['iPhone 13', '360 px']) {
      const km = await nettleser.newContext({ ...ENHETER[enhet] });
      const ms = await km.newPage();
      lytt(ms, 'mobil uten nøkkel');
      const avvik = [];
      for (const hash of ['#/roller', '#/roller/logg-inn']) { await ms.goto(BASIS + '/' + hash); await klar(ms); const a = await mobilsjekk(ms); if (a.length) avvik.push(`${hash}: ${beskrivMobil(a)}`); }
      sjekk(`mobil ${enhet}: forsiden og innloggingen i Egne roller (kontolinjen ligger under visningsvalgene)`, avvik.length === 0, avvik.join(' || '));
      const oppaa = await ms.evaluate(() => { const [g, i] = ['.topp .sprak-velg', '#innst-knapp'].map((v) => [...document.querySelectorAll(v)].find((x) => x.checkVisibility()).getBoundingClientRect()); return g.left < i.right && g.right > i.left && g.top < i.bottom && g.bottom > i.top; });
      sjekk(`mobil ${enhet}: globusen ligger ikke oppå innstillingene`, !oppaa);
      if (enhet === 'iPhone 13') await bilde(ms, 'RS40-mobil-forside', false);
      await km.close();
    }
  }

  // ---------- slett rollen og pakken ----------
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  await side.click('#r-slett-rolle');
  await side.click('#r-b-ok');
  await side.waitForFunction((a) => adr() === '#/roller/' + a, aid);
  await klar(side);
  sjekk('rollen er slettet, pakken er beholdt', /Ingen tilgangsprofiler ennå/.test(await tekst(side, '#innhold .h1')) && /Skoleleder standard/.test(await tekst(side, '.r-sidekolonne')));
  await side.click('.r-skrliste a');
  await klar(side);
  await side.click('#r-slett-pakke');
  await side.waitForSelector('dialog.r-bekreft[open]');
  await side.click('#r-b-ok');
  await side.waitForFunction((a) => adr() === '#/roller/' + a, aid);
  await klar(side);
  sjekk('pakken er slettet', /\(0\)/.test(await tekst(side, '#r-skr-t')));

  // ---------- Utforsk fortsatt i orden, og logg ut ----------
  await side.click('#vb-liste');
  await side.waitForFunction(() => adr() === '#/' && !document.querySelector('#innhold[aria-busy]'));
  await klar(side);
  // Forsiden har søkefeltet under overskriften.
  sjekk('Utforsk: forsiden med søkefeltet og områdelisten vises igjen, uten arbeidsområdets konto', await side.isVisible('.forside-sok > .sok') && (await side.isVisible('.snarvei[data-apne-omrader]')) && !(await side.isVisible('#roller-konto')));
  // Snarveiene på forsiden endres i andre arbeider: bruk en områdelenke i innholdet om den finnes, ellers områdemenyen
  // (megamenyen «Fullmaktsområder» i nyere utgaver av index.html).
  if (await side.locator('#innhold a[href^="/omrade/"]').count()) await side.locator('#innhold a[href^="/omrade/"]').first().click();
  else { await side.click('.snarvei[data-apne-omrader]'); await side.locator('#mm-panel:not([hidden]) a.mm-omr').first().click(); }
  await side.waitForFunction(() => /^#\/omrade\//.test(adr()) && !document.querySelector('#innhold[aria-busy]'));
  await klar(side);
  sjekk('Utforsk: søk i toppfeltet og områdelisten vises igjen på områdesiden', await side.isVisible('.topp-indre > .sok') && await side.isVisible('.omrader, .omradevelger') && !(await side.isVisible('#roller-konto')));
  await gaa(side, '#/roller/mine');
  sjekk('Min side: arbeidsområdene er en fane, og alle fanene har ikon', /oppvekst/.test(await tekst(side, '.r-wsliste')) && await side.evaluate(() => { const l = [...document.querySelectorAll('.r-ms-faner .r-fane')]; return l.length === 5 && l.every((a) => a.querySelector('.r-ik svg')) && l.filter((a) => a.hasAttribute('aria-current')).map((a) => a.textContent).join() === 'Arbeidsområder'; }));
  await bilde(side, 'MS-arbeidsomrader', false);
  await bilde(side, 'RS06-mine', false);
  await side.click('#r-logg-ut');
  await side.waitForFunction(() => !localStorage.getItem('navigator-roller-nokkel'));
  await klar(side);
  sjekk('logg ut glemmer nettleseren og viser forsiden', /Ikke innlogget/.test(await tekst(side, '#roller-konto')) && /Ditt arbeidsområde/.test(await tekst(side, '#innhold .h1')));
  await k4.close();

  // ---------- favoritter, varsler og tilbakemelding ----------
  const FOLGER = 'folger@eksempel.kommune.no';
  const k5 = await nettleser.newContext({ viewport: { width: 1300, height: 900 } });
  const f5 = await k5.newPage();
  f5.on('pageerror', (e) => konsoll.push('favoritter: ' + e.message));
  await f5.goto(side.url().split('#')[0] + '#/pakke/lonn');
  await klar(f5);
  await f5.click('[data-folg=varsel]');
  await f5.waitForSelector('#r-epost');
  sjekk('bjellen uten innlogging fører til innlogging, med en forklaring', /lagrer vi valget/.test(await tekst(f5, '#r-logginn')));
  await f5.fill('#r-epost', FOLGER);
  await f5.click('#r-send-lenke');
  await f5.waitForSelector('#r-sendt');
  await gaa(f5, '#/roller/inn/' + lenkeTil(FOLGER)).catch(() => {});
  await velgPassord(f5);
  await f5.waitForSelector('#r-folger .r-folg');
  await f5.waitForSelector('#r-folger [data-folg=varsel][aria-pressed=true]');
  sjekk('valget lagres etter innloggingen og vises i «Favoritter og varsler»', /Lønn/.test(await tekst(f5, '#r-folger')) && await f5.locator('#r-folger [data-folg=favoritt][aria-pressed=false]').count() === 1);
  await bilde(f5, 'FOLG-side', false);
  // varselvalgene lagres med en gang, og nettleseren blir aldri spurt før knappen er trykket
  await gaa(f5, '#/roller/min-side/varselvalg');
  await f5.waitForSelector('.r-vv');
  const kryss = (rad, navn) => f5.locator('.r-vv tbody tr').nth(rad).getByRole('checkbox', { name: new RegExp(navn + '$') });
  sjekk('varselvalg: fire typer, og e-post om arbeidsområdet kan ikke slås av', await f5.locator('.r-vv tbody tr').count() === 4 && await f5.locator('.r-vv input').count() === 7 && await kryss(0, 'E-post').isChecked() && !await kryss(3, 'E-post').isChecked());
  await kryss(3, 'E-post').click();
  await kryss(1, 'Nettleser').click();
  await f5.click('input[value=ukentlig]');
  await f5.waitForTimeout(500);
  await f5.reload();
  await f5.waitForSelector('.r-vv');
  sjekk('varselvalg: valgene er lagret', await kryss(3, 'E-post').isChecked() && !await kryss(1, 'Nettleser').isChecked() && await f5.isChecked('input[value=ukentlig]'));
  // prøvevarselet: svaret og feilen skal kunne ses, ikke bare leses opp
  await f5.route('**/api/konto/varselvalg', async (r) => { const svar = await r.fetch(); await r.fulfill({ response: svar, json: { ...await svar.json(), noen: true } }); });
  await f5.route('**/api/konto/provevarsel', (r) => { const { minutter: m } = r.request().postDataJSON(); return m === 99 ? r.fulfill({ status: 400, json: { feil: 'Skriv et helt tall fra 0 til 15.', kode: 'felt' } }) : r.fulfill({ status: 202, json: { tid: '2026-09-22T14:05:00+02:00' } }); });
  await f5.reload(); await klar(f5); await f5.waitForSelector('.r-prove');
  await f5.fill('#r-prove-min', '99'); await f5.click('.r-prove button'); await f5.waitForSelector('#r-prove-feil:not([hidden])');
  const pf = await f5.evaluate(() => { const e = document.querySelector('#r-prove-min'); return [document.querySelector('#r-prove-feil').innerText.trim(), e.getAttribute('aria-invalid'), e.getAttribute('aria-describedby'), document.activeElement === e]; });
  await f5.fill('#r-prove-min', '5'); await f5.click('.r-prove button'); await f5.waitForFunction(() => document.querySelector('.r-prove [role=status]').textContent);
  const po = await f5.evaluate(() => { const e = document.querySelector('.r-prove [role=status]'); return [e.innerText, e.getBoundingClientRect().height > 10, document.querySelector('#r-prove-feil').hidden, document.querySelector('#r-prove-min').hasAttribute('aria-invalid')]; });
  sjekk('prøvevarsel: feilen vises ved feltet, og klokkeslettet vises når det er bestilt', pf.join() === 'Skriv et helt tall fra 0 til 15.,true,r-prove-feil,true' && po.join() === 'Prøvevarselet sendes kl. 14.05.,true,true,false', JSON.stringify([pf, po]));
  const brp = await tilgjengelighet(f5);
  sjekk('prøvevarsel: ingen brudd på WCAG', brp.length === 0, beskrivBrudd(brp));
  await f5.unroute('**/api/konto/varselvalg'); await f5.unroute('**/api/konto/provevarsel');
  await bilde(f5, 'VARSEL-valg', false);
  sjekk('ingen bjelle når ingenting er ulest', await f5.isHidden('#varsel'));
  // varslene: svarene fra serveren er testet i test-roller.php, her er de laget for hånd
  {
    const dag = (n) => new Date(Date.now() - n * 864e5).toISOString();
    let liste = [{ id: 'v1', ikon: 'mappe', tittel: 'Invitasjon til «Helse»', detalj: 'Fra ola@eksempel.no', lenke: null, tid: dag(0), kanaler: ['epost'], lest: false, krever: { arbeidsomrade: 'a'.repeat(20), utloper: dag(-5) } },
      { id: 'v2', ikon: 'pakke', tittel: 'Lønn', detalj: 'Tjeneste: Ny tjeneste', lenke: '#/pakke/lonn', tid: dag(0), kanaler: [], lest: false }, { id: 'v3', ikon: 'nyhet', tittel: '<b>Nyhet</b>', detalj: 'Nyhet', lenke: '#/tips/x', tid: dag(4), kanaler: [], lest: true }];
    const sendt = [];
    await f5.route('**/api/konto/varsler', (r) => {
      if (r.request().method() === 'GET') return r.fulfill({ json: { uleste: 0, varsler: liste } });
      const { lest } = r.request().postDataJSON(); sendt.push(lest);
      liste = liste.map((x) => (!x.krever && (lest === true || lest === x.id) ? { ...x, lest: true } : x));
      return r.fulfill({ json: { lagret: true } });
    });
    await f5.route('**/api/konto/invitasjon', (r) => { sendt.push(r.request().postDataJSON().godta); liste = liste.filter((x) => !x.krever); return r.fulfill({ json: { godtatt: false } }); });
    await gaa(f5, '#/omrader'); await f5.reload(); await klar(f5);
    await f5.waitForSelector('#varsel-knapp');
    await f5.click('#varsel-knapp');
    sjekk('bjellen: to uleste i telleren og i navnet, og panelet viser dem med det som krever handling øverst', await tekst(f5, '#varsel-teller') === '2' && await f5.textContent('#varsel-tekst') === 'Varsler (2)' && /^Invitasjon/.test(await tekst(f5, '#varsel-panel li')) && await f5.locator('#varsel-panel li').count() === 2);
    const br = await tilgjengelighet(f5);
    sjekk('tilgjengelighet: varselpanelet', br.length === 0, beskrivBrudd(br));
    await f5.keyboard.press('Escape');
    sjekk('Esc lukker panelet, og fokus går tilbake til bjellen', await f5.isHidden('#varsel-panel') && await f5.evaluate(() => document.activeElement.id === 'varsel-knapp'));
    await f5.click('#varsel-knapp');
    await f5.click('#varsel-panel a[href$="/pakke/lonn"]');
    await f5.waitForFunction(() => document.querySelector('#varsel-teller').textContent === '1');
    sjekk('varselet er lest når siden er åpnet', sendt.join() === 'v2' && await f5.isHidden('#varsel-panel'), sendt.join());
    await f5.setViewportSize({ width: 390, height: 844 });
    await f5.click('#varsel-knapp');
    await f5.waitForSelector('.r-krever');
    const br2 = await tilgjengelighet(f5);
    sjekk('mobil: bjellen åpner varselsiden, med teller og logg ut, uten brudd på WCAG', br2.length === 0 && await f5.isVisible('.r-ms-ut') && await f5.locator('.r-ms-faner .r-ms-antall').textContent() === '1' && await f5.locator('.r-va-dag').count() === 2 && await f5.locator('.varsel-liste b').count() === 0, beskrivBrudd(br2));
    await f5.click('.r-krever .r-knapp:not(.primar)');
    await f5.waitForSelector('.r-krever', { state: 'detached' });
    await f5.waitForTimeout(100);
    sjekk('WCAG 2.4.3: fokus går til varslene når invitasjonen er besvart', await f5.evaluate(() => document.activeElement.className === 'r-va-dag'), await f5.evaluate(() => document.activeElement.outerHTML.slice(0, 80)));
    sjekk('avslått invitasjon: boksen og bjellen forsvinner', sendt.at(-1) === false && await f5.isHidden('#varsel'));
    await f5.setViewportSize({ width: 1300, height: 900 });
    // WCAG 2.4.3: «Merk alle som lest» forsvinner, og fokus går videre
    const fokus = () => f5.evaluate(() => { const e = document.activeElement; return e.id || e.className || e.tagName; });
    const meldt = () => f5.waitForFunction(() => document.querySelector('#melding').textContent === 'Varslene er merket som lest.', null, { timeout: 4000 }).then(() => true, () => false);
    const ulest = liste.map((x) => ({ ...x, lest: false }));
    liste = ulest; await gaa(f5, '#/roller/min-side/varsler'); await f5.reload(); await klar(f5); await f5.waitForSelector('.r-va-linje [data-les-alle]');
    await f5.focus('.r-va-linje [data-les-alle]'); await f5.keyboard.press('Enter');
    sjekk('WCAG 2.4.3: «Merk alle som lest» på varselsiden gir beskjed, og fokus går til varslene', await meldt() && await fokus() === 'r-va-dag', await fokus());
    liste = ulest; await gaa(f5, '#/omrader'); await f5.reload(); await klar(f5); await f5.waitForSelector('#varsel-knapp');
    await f5.click('#varsel-knapp'); await f5.focus('#varsel-panel [data-les-alle]'); await f5.keyboard.press('Enter');
    sjekk('WCAG 2.4.3: «Merk alle som lest» i panelet gir beskjed, og fokus går til knappen etter bjellen', await meldt() && await fokus() === 'innst-knapp' && await f5.isHidden('#varsel'), await fokus());
    liste = ulest.map((x, i) => (i ? x : { ...x, krever: { arbeidsomrade: 'a' } })); await f5.reload(); await klar(f5); await f5.waitForSelector('#varsel-knapp');
    await f5.click('#varsel-knapp'); await f5.focus('#varsel-panel [data-les-alle]'); await f5.keyboard.press('Enter');
    sjekk('WCAG 2.4.3: står det igjen en invitasjon i panelet, går fokus til den', await meldt() && await f5.evaluate(() => document.activeElement.matches('#varsel-panel a')), await fokus());
    await f5.unroute('**/api/konto/varsler'); await f5.unroute('**/api/konto/invitasjon');
  }
  // sw.js viser varselet den får
  sjekk('nettleservarselet vises med tittel, tekst og lenke', await (async () => {
    // Nettleseren i testen tillater aldri varsler, så vi ser hva sw.js ber den vise
    const [sw] = await Promise.all([k5.waitForEvent('serviceworker'), f5.evaluate(() => navigator.serviceWorker.register('/sw.js').then(() => 1))]);
    await f5.evaluate(() => navigator.serviceWorker.ready.then(() => 1));
    const v = await sw.evaluate(async () => { const vist = []; ServiceWorkerRegistration.prototype.showNotification = async (t, o) => { vist.push([t, o.body, o.tag, o.data].join()); }; self.dispatchEvent(new PushEvent('push', { data: JSON.stringify({ tittel: 'A', tekst: 'B', id: 'x', lenke: 'pakke/lonn' }) })); return vist; });
    await f5.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.unregister()));
    return v.join() === 'A,B,x,pakke/lonn';
  })());
  await gaa(f5, '#/pakke/lonn');
  await f5.waitForSelector('[data-folg=varsel][aria-pressed=true]');
  await f5.click('[data-folg=favoritt]');
  await f5.waitForSelector('[data-folg=favoritt][aria-pressed=true]');
  await bilde(f5, 'FOLG-pakke', false);
  await f5.reload();
  await f5.waitForSelector('[data-folg=favoritt][aria-pressed=true]');
  await gaa(f5, '#/roller/favoritter');
  sjekk('stjernen er lagret', await f5.locator('#r-folger [aria-pressed=true]').count() === 2);
  await gaa(f5, '#/tilbakemelding');
  sjekk('tilbakemelding: innlogget trenger ikke skrive adressen, og «Ditt arbeidsområde» er ikke markert', await f5.locator('#r-epost').count() === 0 && await f5.getAttribute('#vb-roller', 'aria-current') === null);
  await gaa(f5, '#/eposter');
  await f5.click('#r-eposter summary >> nth=0');
  sjekk('e-postene vi sender: ni tekster, og den første kan leses', await f5.locator('#r-eposter details').count() === 9 && /Lenken virker i 30 minutter/.test(await f5.innerText('#r-eposter pre >> nth=0')) && await f5.getAttribute('#vb-roller', 'aria-current') === null);
  await k5.close();
  const k6 = await nettleser.newContext({ viewport: { width: 390, height: 844 } });
  const g6 = await k6.newPage();
  g6.on('pageerror', (e) => konsoll.push('tilbakemelding: ' + e.message));
  await g6.goto(side.url().split('#')[0] + '#/');
  await klar(g6);
  await g6.click('#bunn-data a[href="/#/tilbakemelding"]');
  await g6.waitForSelector('#r-tm');
  await g6.click('#r-tm-send');
  sjekk('tilbakemelding: tomt skjema gir en feilmelding ved feltet', await g6.getAttribute('#r-tm-tekst', 'aria-invalid') === 'true');
  await g6.fill('#r-tm-tekst', 'Fin side!');
  await g6.fill('#r-epost', 'gjest@eksempel.kommune.no');
  await bilde(g6, 'TM-skjema', false);
  await g6.click('#r-tm-send');
  await g6.waitForSelector('#r-kvittering');
  const tm = /#\/tilbakemelding\/[A-Za-z0-9_-]{43}/.exec(fs.readFileSync(path.join(LAGRING, 'epost.logg'), 'utf8').split('Til: gjest@').pop())[0];
  await gaa(g6, tm);
  await g6.waitForSelector('#r-kvittering');
  sjekk('tilbakemelding: sendes når adressen er bekreftet', /Takk/.test(await tekst(g6, '#r-kvittering')) && /Fin side!/.test(fs.readFileSync(path.join(LAGRING, 'epost.logg'), 'utf8')));
  await k6.close();

  // ---------- grafen på Endringer: klikk går til dagen i listen ----------
  const k7 = await nettleser.newContext({ viewport: { width: 1300, height: 900 } });
  const e7 = await k7.newPage();
  e7.on('pageerror', (e) => konsoll.push('endringer: ' + e.message));
  await e7.goto(BASIS + '/#/endringer');
  await e7.waitForSelector('#endr-dag');
  const flate = await e7.locator('.graf-flate').boundingBox();
  await e7.mouse.click(flate.x + flate.width * 0.5, flate.y + 50);
  const maal = await e7.evaluate(() => {
    const el = document.activeElement, dager = [...document.querySelectorAll('.tl h2.tl-dato')].map((x) => Date.parse(x.id.slice(2)));
    const siste = Math.max(...dager), forste = Math.min(...dager), midt = (siste + forste) / 2, valgt = Date.parse(el.id.slice(2));
    return { id: el.id, rull: window.scrollY, synlig: el.getBoundingClientRect().top >= 0 && el.getBoundingClientRect().bottom <= innerHeight, naermest: Math.abs(valgt - midt) <= Math.min(...dager.map((d) => Math.abs(d - midt))) + 864e5 };
  });
  sjekk('endringer: klikk i grafen går til dagen i listen (eller den nærmeste)', /^d-\d{4}/.test(maal.id) && maal.rull > 0 && maal.synlig && maal.naermest, JSON.stringify(maal));
  await e7.focus('#endr-dag');
  await e7.keyboard.press('End');
  await e7.keyboard.press('Enter');
  sjekk('endringer: Enter i grafen går til dagen i listen', await e7.evaluate(() => document.activeElement === document.querySelector('.tl h2.tl-dato')));
  await k7.close();

  sjekk('ingen konsollfeil', konsoll.length === 0, konsoll.join(' | '));
  console.log(`  (tilgjengelighet sjekket på ${tilgjSjekket} skjermer, ${axeKilde() ? 'med axe-core' : 'uten axe-core (sett AXE_CORE for full sjekk); bare de egne sjekkene'})`);
  await nettleser.close();
})().catch((e) => { feil.push('Unntak: ' + (e && e.stack || e)); console.log('  FEIL ' + (e && e.stack || e)); }).finally(() => {
  if (server) server.kill();
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\n${ok} ok, ${feil.length} feil`);
  if (feil.length) { console.log(feil.map((f) => ' - ' + f).join('\n')); process.exitCode = 1; }
});
