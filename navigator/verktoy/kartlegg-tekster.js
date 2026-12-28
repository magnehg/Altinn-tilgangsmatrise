#!/usr/bin/env node
/* Kartlegging av «Rediger tekster» i testutgaven: hvilke synlige tekster kan IKKE redigeres?
 *
 *   node navigator/verktoy/kartlegg-tekster.js [port] [testutgave-mappe] [utfil.json]
 *
 * Går gjennom alle rutene (forsiden, Om med alle seksjonene, en pakke, en tjeneste, en rolle, en eier, et område,
 * Enkelttilganger, listene #/omrader #/pakker #/tjenester #/rolleliste, Datakart med begge visningene, Ditt arbeidsområde
 * med eksempelarbeidsområdet, Innstillinger-panelet og bunnteksten) med «Rediger tekster» på, og lister de synlige
 * tekstene som ikke kan redigeres. Unntak som skal forbli ikke-redigerbare, regnes ikke med:
 *  - data fra Altinn: tekster som står i datafilene (navn, titler, beskrivelser, id-er) og ikke også er en tekst i koden,
 *    deler av navn som Datakart bryter over flere linjer eller forkorter, navn satt sammen med « · » eller «, », og tall;
 *  - tekst brukerne har skrevet i arbeidsområder (eksempelarbeidsområdet: navn og beskrivelser av roller og pakker);
 *  - lagrede hendelser i endringsloggen (radene i #r-loggtabell), som er innhold i arbeidsområdet;
 *  - rå verdier i JSON-treet i teknisk visning (.tre-v: true, false, tall og strenger fra Altinn) og navnet på den innloggede (.r-konto-navn);
 *  - translate="no" (navn fra Altinn som ikke skal oversettes);
 *  - kode (code, pre, kbd, .mono): filnavn, API-ruter, kommandoer og nøkler i lagringen, som er tekniske navn og ikke tekst;
 *  - datoer, og UNNTAK: en kort, begrunnet liste (produktnavn).
 * En tekst som både står i dataene og i koden (f.eks. «Tilgang», «Tjenesteeier», «Ja»), regnes som en tekst i grensesnittet,
 * unntatt i visningene av detaljene fra ressursregisteret (DATAOMRADE), der den er data.
 * Kartleggingen lister også det motsatte: tekster fra Altinn (står i dataene, ikke i koden) som KAN redigeres (data: true).
 * Brukes også av test-testutgave.js (kartlegg(side, ...)). Uten testutgave-mappe bygges testutgaven i en midlertidig mappe. */
'use strict';
const fs = require('fs');
const path = require('path');

/** Alle tekster i datafilene (normalisert), for å skille Altinn-data fra brukergrensesnittet. */
function dataTekster(ut) {
  const sett = new Set();
  const norm = (t) => String(t).replace(/\s+/g, ' ').trim();
  const gaa = (v) => {
    if (typeof v === 'string') { const n = norm(v); if (n) sett.add(n); } else if (Array.isArray(v)) v.forEach(gaa);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { sett.add(norm(k)); gaa(x); }
  };
  const d = path.join(ut, 'data');
  for (const f of fs.readdirSync(d)) if (f.endsWith('.json')) gaa(JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')));
  for (const f of fs.readdirSync(path.join(d, 'detaljer'))) gaa(JSON.parse(fs.readFileSync(path.join(d, 'detaljer', f), 'utf8')));
  return sett;
}
/** Navnene fra Altinn: områder, grupper, pakker, roller, eiere, tjenester og handlinger. Et slikt navn er data også når det
 *  står i koden (f.eks. som eksempel i en tekst). */
function navnFraAltinn(ut) {
  const sett = new Set();
  const norm = (t) => String(t).replace(/\s+/g, ' ').trim();
  const les = (f) => JSON.parse(fs.readFileSync(path.join(ut, 'data', f + '.json'), 'utf8'));
  for (const f of ['omrader', 'pakker', 'roller', 'eiere']) for (const x of les(f)) for (const k of ['navn', 'gruppe']) if (typeof x[k] === 'string') sett.add(norm(x[k]));
  for (const x of Object.values(les('tjenester'))) for (const k of ['tittel', 'eier']) if (typeof x[k] === 'string') sett.add(norm(x[k]));
  for (const v of Object.values(les('meta').handlinger || {})) sett.add(norm(v));
  return sett;
}

/** Tekster i grensesnittet som med vilje ikke kan redigeres: [tekst, begrunnelse]. */
const UNNTAK = [
  ['ArchiMate', 'produktnavnet (The Open Group) på knappen for ArchiMate-visningen i Datakart skrives alltid slik; ett ord med to store bokstaver'],
  ['LinkedIn', 'merkenavnet på knappen på Om-siden'],
  ['Facebook', 'merkenavnet på knappen på Om-siden'],
];
/** Datoer er data (se bygg-testutgave.py). */
const DATO = /^\d{1,2}\. [a-z]{3,9}( \d{4})?$/;
/** Visningene av detaljene fra ressursregisteret og teknisk visning: her er en tekst som står i dataene, data (også når
 *  den er lik en tekst i koden, f.eks. et nøkkelord «Tilgang» eller kontaktpunktet «Tjenesteeier»). */
const DATAOMRADE = '.fakta dd, .detaljer dd, .felt-rad dd, .tre, .kontakt, .nokkelord';
/** Rutene som kartlegges: [navn, hash, (valgfritt) handling i siden etter at ruten er klar]. */
const RUTER = [
  ['forsiden', '#/'],
  ['Om', '#/om'],
  ['pakke', '#/pakke/ansettelsesforhold'],
  ['tjeneste', '#/tjeneste/nav_syfo_dialog'],
  ['rolle', '#/rolle/daglig-leder'],
  ['eier', '#/eier/arbeids-og-velferdsetaten-nav'],
  ['område', '#/omrade/skatt-avgift-regnskap-og-toll'],
  ['Enkelttilganger', '#/enkelttilganger'],
  ['områdelisten', '#/omrader'],
  ['pakkelisten', '#/pakker'],
  ['tjenestelisten', '#/tjenester'],
  ['sammenligningen', '#/sammenlign?a=regnskapsforer-med-signeringsrettighet&b=regnskapsforer-uten-signeringsrettighet'],
  ['rollelisten', '#/rolleliste'],
  ['Datakart', '#/datakart'],
  ['Datakart: Hvem eier hva', '#/datakart?visning=eiere'],
  ['Ditt arbeidsområde', '#/roller'],
  ['eksempelarbeidsområdet', '#/roller/eksempel'],
  ['eksempel: rolle', '#/roller/eksempel/rolle/rrektorer'],
  ['eksempel: samlet tilgang', '#/roller/eksempel/rolle/rrektorer/samlet'],
  ['Innstillinger', '#/', 'innstillinger'],
  ['Fullmaktsområder-panelet', '#/', 'omrader'],
];

/** Samler de synlige tekstnodene i siden, med om de kan redigeres (kjøres i nettleseren). */
function samleISiden(DATAOMRADE) {
  const tu = window.__tuTekster;
  const HOPP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'NOSCRIPT', 'OPTION', 'TITLE']);
  const ut = [];
  const sti = (e) => {
    const d = [];
    for (let x = e; x && x !== document.body && d.length < 5; x = x.parentElement) {
      d.unshift(x.tagName.toLowerCase() + (x.id ? '#' + x.id : '') + (x.classList.length ? '.' + [...x.classList].filter((c) => !c.startsWith('tu-')).slice(0, 2).join('.') : ''));
    }
    return d.join(' > ');
  };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const p = n.parentElement;
    const t = n.nodeValue.replace(/\s+/g, ' ').trim();
    if (!p || !t || !/\p{L}/u.test(t) || HOPP.has(p.tagName)) continue;
    if (p.closest('.tu-ui, .merke-beta, .merke-navn > span, #tu-melding, [translate="no"], svg, .skjult, #r-loggtabell tbody, .tre-v, .r-konto-navn')) continue;
    if (!p.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const r = document.createRange(); r.selectNodeContents(n);
    const b = r.getBoundingClientRect();
    if (b.width < 2 || b.height < 2) continue; // skjult for øyet (f.eks. .skjult for skjermlesere)
    const eier = tu && tu.eier ? tu.eier(n) : (p.closest('[data-tu-tekst]') ? 'ja' : null);
    const bruker = globalThis.__tuBrukertekster;
    const navn = p.closest('.kart-g-navn');
    ut.push({ tekst: t, datalenke: !!p.closest('a[href^="#/pakke/"], a[href^="#/tjeneste/"], a[href^="#/rolle/"], a[href^="#/eier/"], a[href^="#/omrade/"]'), red: !!(eier && eier !== 'plass'), nokkel: eier || '', ui: !!(tu && tu.iKatalog && tu.iKatalog(t)), dataomrade: !!p.closest(DATAOMRADE), helNavn: navn ? navn.textContent.replace(/\s+/g, ' ').trim() : '', sti: sti(p), plass: eier === 'plass', kode: !!p.closest('code, pre, kbd, .mono'), bruker: !!(bruker && bruker.has(t)), wbr: !!(n.previousSibling && n.previousSibling.nodeName === 'WBR') || !!(n.nextSibling && n.nextSibling.nodeName === 'WBR') });
  }
  return ut;
}

/** Kartlegger alle rutene i en side der «Rediger tekster» er slått på. gaa(side, hash) skal vente til ruten er klar. */
async function kartlegg(side, gaa, ut) {
  const data = dataTekster(ut);
  const altinnNavn = navnFraAltinn(ut);
  const samlet = '\n' + [...data].join('\n') + '\n';
  const erData = (x) => {
    const t = x.tekst;
    if (data.has(t) && (!x.ui || x.dataomrade || altinnNavn.has(t))) return true;
    // et navn fra Altinn med et antall i parentes (f.eks. «Privatperson (1)»)
    const utenTall = t.replace(/\s*\(\d[\d\s]*\)$/, '');
    if (utenTall !== t && data.has(utenTall)) return true;
    // korte navn på eiere o.l. i en lenke til siden for det (f.eks. «SSB», «Digdir» i kolonnene i «Hvem eier hva»)
    if (x.datalenke && (!x.ui || data.has(t)) && !/\s/.test(t)) return true;
    if (!/\p{L}{2}/u.test(t)) return true; // tall, koder og tegn
    // deler av navn fra Altinn (Datakart bryter lange navn i linjer og forkorter med «…» eller «.»)
    const kjerne = t.replace(/…$/, '').replace(/\s*[-–]$/, '').replace(/\.$/, '').trim();
    if ((x.wbr || x.helNavn || /…$/.test(t)) && kjerne.length >= 2 && samlet.includes(kjerne)) return true;
    // navn fra Altinn satt sammen (f.eks. «eier · id» eller en liste med rollenavn)
    const deler = t.split(/ · |, /).map((d) => d.trim()).filter(Boolean);
    if (deler.length > 1 && deler.every((d) => data.has(d) || data.has(d.replace(/\.$/, '')))) return true;
    // navnet på en boks i Datakart (brutt i linjer, med området i parentes ved like navn)
    if (x.helNavn) {
      const n = x.helNavn.replace(/…$/, '').trim();
      const m = /^(.*?) \((.*)\)$/.exec(n);
      if (data.has(n) || samlet.includes(n) || (m && data.has(m[1]) && data.has(m[2]))) return true;
    }
    return false;
  };
  const funn = [];
  for (const [navn, hash, handling] of RUTER) {
    await gaa(side, hash);
    if (/datakart/.test(hash)) await side.waitForSelector('#ov-rot .kart-g-boks, #ov-rot .ov-rutenett', { timeout: 15000 }).catch(() => {});
    if (handling === 'innstillinger') { await side.evaluate(() => document.querySelector('#innst-knapp').click()); await side.waitForSelector('#innst-panel:not([hidden])'); }
    if (handling === 'omrader') { await side.evaluate(() => document.querySelector('#mm-knapp').click()); await side.waitForSelector('#mm-panel:not([hidden])'); }
    await side.waitForTimeout(500);
    const liste = await side.evaluate(samleISiden, DATAOMRADE);
    if (handling) await side.keyboard.press('Escape');
    for (const x of liste) {
      if (x.red) {
        // det motsatte: en tekst fra Altinn (står i dataene og ikke i koden) som kan redigeres
        // (navn, id-er og lengre tekster; ett vanlig ord som også er et nøkkelord i dataene, f.eks. «enkelttilganger», og kode regnes ikke)
        if (data.has(x.tekst) && !x.ui && !x.bruker && !x.kode && (altinnNavn.has(x.tekst) || x.tekst.length >= 25 || /[_:/\d]/.test(x.tekst))) funn.push({ rute: navn, data: true, ...x });
        continue;
      }
      if (x.bruker || erData(x) || DATO.test(x.tekst) || x.kode || UNNTAK.some(([t]) => t === x.tekst)) continue;
      funn.push({ rute: navn, ...x });
    }
  }
  // Én linje per tekst (første rute der den står).
  const sett = new Map();
  for (const f of funn) if (!sett.has(f.tekst + '|' + f.sti)) sett.set(f.tekst + '|' + f.sti, f);
  return [...sett.values()];
}

module.exports = { kartlegg, dataTekster, navnFraAltinn, RUTER, DATAOMRADE, UNNTAK };

if (require.main === module) {
  const { chromium } = require('playwright');
  const os = require('os');
  const net = require('net');
  const { spawn, execFileSync } = require('child_process');
  const { lagDb, falskClaude } = require('./falsk-claude');
  const PORT = Number(process.argv[2] || 8799);
  let UT = process.argv[3] || '';
  const UTFIL = process.argv[4] || '';
  if (!UT) {
    UT = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'navigator-kartlegg-')), 'ut');
    execFileSync('python3', [path.join(__dirname, 'bygg-testutgave.py'), UT], { stdio: 'inherit' });
  }
  const BASIS = `http://127.0.0.1:${PORT}`;
  let server;
  let nettleser;
  (async () => {
    server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', UT], { stdio: 'ignore' });
    for (let i = 0; i < 80; i++) {
      const oppe = await new Promise((r) => { const s = net.connect(PORT, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); });
      if (oppe) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    nettleser = await chromium.launch();
    const { dbKall } = lagDb();
    const k = await nettleser.newContext({ viewport: { width: 1440, height: 1000 } });
    await k.exposeFunction('tuTestDb', dbKall);
    await k.addInitScript(falskClaude, { id: 'user_eier_7f3a9c01', eier: true });
    const side = await k.newPage();
    const feil = [];
    side.on('pageerror', (e) => feil.push(e.message));
    side.on('response', (r) => { if (r.status() >= 400) feil.push(r.status() + ' ' + r.url()); });
    await side.goto(BASIS + '/');
    await side.waitForSelector('#tu-rediger:not([hidden])', { timeout: 20000 });
    await side.click('#tu-rediger');
    const gaa = async (s, hash) => {
      await s.evaluate((h) => { location.hash = h; }, hash);
      await s.waitForTimeout(80);
      await s.waitForFunction(() => !document.querySelector('#innhold[aria-busy]') && document.querySelector('#innhold .h1, #innhold h1'), null, { timeout: 20000 });
      await s.waitForTimeout(150);
    };
    const funn = await kartlegg(side, gaa, UT);
    const perRute = {};
    for (const f of funn) (perRute[f.rute] ||= []).push(f);
    for (const [r, l] of Object.entries(perRute)) {
      console.log(`\n== ${r} (${l.length})`);
      for (const f of l) console.log(`  ${f.data ? '[DATA KAN REDIGERES: ' + f.nokkel + '] ' : f.plass ? '[plassholder] ' : ''}${f.tekst.slice(0, 110)}   ‹${f.sti}›`);
    }
    console.log(`\nIkke redigerbare tekster i alt: ${funn.length} (unike tekster: ${new Set(funn.map((f) => f.tekst)).size})`);
    if (feil.length) console.log('Sidefeil:', feil.join('\n'));
    if (UTFIL) fs.writeFileSync(UTFIL, JSON.stringify(funn, null, 1));
  })().catch((e) => { console.error(e); process.exitCode = 1; }).finally(async () => {
    if (nettleser) await nettleser.close();
    if (server) server.kill();
  });
}
