#!/usr/bin/env node
/* Røyktest for Datakart (#/datakart) i en ekte nettleser (Playwright + Chromium).
 *
 *   node navigator/verktoy/test-datakart.js [basis-URL] [mappe-for-skjermbilder]
 *
 * Start utviklingsserveren først (se README). Standard basis-URL er http://127.0.0.1:8765.
 * Dekker: tom start, søk, velg pakke, grafen i «Velg klynge» (område, pakker, tjenester, piler, «+ N flere», tastatur, tema, smal skjerm), merkelapp ved pekeren over en lenke, klikk på lenken, bytte til
 * liste og tilbake, «Vis som figur» og «Åpne i liste», fargetema, at utfasede roller og tjenester er fjernet (ingen bryter i Innstillinger, ingen spor i siden,
 * gamle lenker med versjon=/a2= og gamle lagrede valg tåles og ryddes bort), «Data for», at sektorvalget er borte (gammel lagret verdi og sektor= tåles), delbar lenke, bryteren «Standard bredde | Hele bredden» ved kartet, ingen overlappende tekst,
 * listene #/omrader, #/pakker, #/tjenester og #/rolleliste (samme tall som /api/meta
 *   for alle tre «Data for», søk, filter, fokus på overskriften, ingen konsollfeil og mobil),
 * enkelttilganger (Vis: Enkelttilganger markerer tjenester som kan delegeres enkeltvis, listen #/enkelttilganger med søk og
 * filter, tall på Om-siden), «Privatperson» i «Data for», forsiden (søk under overskriften,
 * seks ruter, figuren, velgeren «Velg hva du vil se», egne tekster for privatperson og «Data for» med én boks i full bredde), figuren
 * «Slik fungerer tilgangsstyringen i Altinn» etter skissen F-3 «Tre spørsmål» (tre kolonner, faktaene og lenkene, pilene som
 * tekst for skjermlesere, den direkte enkelttilgangen i kobber, kontrast i alle temaene, stablet på 390 px, større med «Hele bredden»),
 * navn «tilganger.no», logo, favicon, sidetittel og bunntekst på alle ruter (også «Fant ikke» og Egne roller), slagordet på
 * oversikten og Om-siden og i meta description, den gamle oversikten (index.html i roten, åpnet som fil),
 * temaøyene (klikk på et tema i tomt kart åpner temaet; pekeren, dra, øy uten tjenester, valg står, smal skjerm),
 * rapporter («Skriv ut og last ned» for tilgangspakke, tjeneste/enkelttilgang, tjenesteeier og Altinn-rolle, og i Datakart med
 * PNG og SVG av kartet, og i klyngeoversikten og «Hvem eier hva» med tabellene og PNG og SVG av treet i full størrelse og av
 * hele rutenettet: utskriftsvisning med alle seksjoner, PDF, Word, ODT, HTML, Markdown, CSV og ODS med riktig signatur,
 * navnet og æøå, gyldig zip, ingen felt eller kolonner for Altinn-versjon), ingen konsollfeil, og ytelse (første tegning < 500 ms etter at dataene er lastet, interaksjon < 100 ms).
 * Tilgjengelighet (WCAG 2.1 AA): axe-core (når AXE_CORE peker på axe.min.js) og egne sjekker på alle ruter i lyst og mørkt tema,
 * Innstillinger, søkeforslag, utskriftsvisningen og klyngegrafen; klyngeoversikten og «Hvem eier hva» i alle temaene i temaer.css, med kontrast
 * for tallene i cellene, det oransje hjørnet, søylene, kantene, pilene, teksten i boksene og fokusmarkeringen; tastatur og synlig fokus, fokus etter rutebytte, reflow på 320 og
 * 640 px og prefers-reduced-motion.
 * Fullmaktsområdene i megamenyen (ingen venstrekolonne): knappen i filterraden, panelet med kolonner og forhåndsvisning, tastatur,
 * «Data for», bredder, dialogen på mobil, kontrast i alle temaene, forced-colors og prefers-reduced-motion.
 * Mobil og nettbrett (iPhone 13 og iPad Mini i lyst og mørkt tema, og 360 px): ingen vannrett rulling, ingenting utenfor
 * skjermkanten, ingen tekst oppå annen tekst og 44 px trykkflate på alle ruter og åpne paneler (se mobil.js), og Datakart med
 * berøring (zoom, et trykk like ved et punkt i kartet, skuffen).
 * Detaljkortet for tjenesten: bryteren «Sentrale | Alle» (standard, huskes, gammel «Vis alle data» migreres), status, ikonene for
 * hvordan tilgangen gis (samme farge) med «?» (hover, fokus, Esc), setningen om hva pakken gir, tett «Gis også av» med «Vis alle»,
 * ingen org.nr. i «Sentrale», avviksvarsel, «Ekstra tilgjengelig visning», kontrast i alle temaene, axe, forced-colors og 390 px;
 * ikke hånd-ikonet for pakker som ikke kan delegeres, pakker uten regel teller ikke, «Les hele beskrivelsen» etter smalere vindu,
 * Enter på «?», ingen lyttere som blir liggende, hele navn i «Alle», feilet henting av hele posten, utskrift og 320–1100 px med tekst;
 * ikonet for vergemål, status «Aktiv» uten avviksvarsel, alle statuskodene, og ikonene i listene: eske, dokument, «E» og handlingene (navn, forklaringsboble og kontrast i alle temaene).
 * Avslutter med kode 0 når alt er grønt. */
'use strict';
const { chromium } = require('playwright');
const { medAdr, adrN } = require('./adresse-hjelp');
const { tilgjengelighet, axeKilde, beskrivBrudd } = require('./tilgjengelighet');
const { mobilsjekk, beskrivMobil, ENHETER } = require('./mobil');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const BASIS = (process.argv[2] || 'http://127.0.0.1:8765').replace(/\/$/, '');
const BILDER = process.argv[3] || '';
if (BILDER) fs.mkdirSync(BILDER, { recursive: true });

let ok = 0;
const feil = [];
const sjekk = (navn, betingelse, detalj = '') => {
  if (betingelse) { ok++; console.log('  ok   ' + navn + (detalj && String(detalj).length < 140 ? '  (' + detalj + ')' : '')); } else { feil.push(navn + (detalj ? ' – ' + detalj : '')); console.log('  FEIL ' + navn + (detalj ? ' – ' + detalj : '')); }
};
/** Underinndelingen i klyngeoversikten står under «Tilpass»: åpner menyen, velger og lukker den med Esc. */
const velgUi = async (side, u) => {
  if (await side.getAttribute('#ov-tilpass', 'aria-expanded') !== 'true') await side.click('#ov-tilpass');
  await side.click(`.ov-pop-valg:has(input[data-ov-ui="${u}"]) span`); // på teksten, som flytter fokus til <main>
  await side.keyboard.press('Escape');
};
/** «Vis for» (combobox): skriver teksten og klikker treffet med det navnet (og typen: Område, Pakke, Tjenesteeier, Rolle). */
const visFor = async (side, tekst, type = '') => {
  await side.fill('#ov-visfor', tekst);
  await side.waitForSelector('#ov-visfor-liste .ov-vf-valg');
  const i = await side.evaluate(([t, ty]) => [...document.querySelectorAll('#ov-visfor-liste .ov-vf-valg')].findIndex((o) => o.querySelector('.ov-vf-navn').textContent === t && (!ty || o.querySelector('.ov-vf-type').textContent === ty)), [tekst, type]);
  if (i < 0) throw new Error('Fant ikke «' + tekst + '» i «Vis for»');
  await side.click('#ov-vf-o' + i);
};
const bilde = async (side, navn) => { if (!BILDER) return; await side.waitForTimeout(450); /* innfadingen av nytt innhold er ferdig */ await side.screenshot({ path: path.join(BILDER, navn + '.png'), fullPage: false }); };

/** All tekst brukeren kan møte i siden: synlig tekst, aria-label, title, alt, placeholder og verdier. */
const allTekst = (side) => side.evaluate(() => {
  // #melding er den korte skjermlesermeldingen om brukerens eget valg, og tømmes etter 5 s.
  const m = document.querySelector('#melding'); const mt = m ? m.textContent : '';
  const deler = [mt ? document.body.innerText.split(mt).join('') : document.body.innerText, document.title];
  document.querySelectorAll('[aria-label],[title],[alt],[placeholder],input[value]').forEach((el) => {
    for (const a of ['aria-label', 'title', 'alt', 'placeholder', 'value']) if (el.getAttribute(a)) deler.push(el.getAttribute(a));
  });
  return deler.join('\n') + '\n' + location.href;
});
/** Navn, logo (fire klosser i en rombe), favicon, sidetittel og bunntekst, og ingen gamle navn i det brukeren ser. Gir en liste med avvik. */
const BUNNTEKST = 'tilganger.no er et privat initiativ fra Magne Haagen Grøtting. Tjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.';
const SLAGORD = 'Skaper oversikt over virksomhetens Altinn-tilganger'; // meta description og den gamle oversikten
// figuren «Slik fungerer tilgangsstyringen i Altinn» åpnes i et vindu fra forsiden
const apneFigur = async (p) => { await p.waitForSelector('[data-slik]'); await p.evaluate(() => document.querySelector('[data-slik]').click()); await p.waitForSelector('.tf-dialog[open] .tf-rute'); };
const lukkFigur = async (p) => { await p.click('.tf-dialog .lukk'); await p.waitForSelector('.tf-dialog', { state: 'detached' }); };
const SLAGORD_APP = 'Se alle tilganger og tjenester i Altinn. Slå opp en virksomhet, bygg egne tilgangsprofiler og bli varslet om endringer.'; // forsiden
const merkevare = (side) => side.evaluate((bunn) => {
  const avvik = [];
  if ((document.querySelector('.topp .merke-navn') || {}).textContent !== 'tilganger.no') avvik.push('navn');
  if (!/^tilganger.no/.test((document.querySelector('.topp .merke') || { getAttribute: () => '' }).getAttribute('aria-label') || '')) avvik.push('aria-label på merket');
  if (!document.querySelector('.topp .merke svg[aria-hidden="true"]') || ['vei', 'oransje', 'hvit', 'gronn'].some((d) => !document.querySelector('.topp .merke svg .merke-' + d)) || document.querySelector('.merke-rute, .merke-fjell, .merke-sjo, .merke-skive, .merke-nord, .merke-sor, .merke-strek, .merke-ramme, .merke-nav, .merke-ring, .merke-nal, .merke-blad, .merke-hale')) avvik.push('logo');
  if (!document.querySelector('link[rel="icon"][type="image/svg+xml"][href*="favicon.svg"]')) avvik.push('favicon');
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
/** Venter til Datakart er tegnet: nettverkskartet (nettverk=1, med skuffen når noe er valgt), ellers klyngeoversikten eller «Hvem eier hva». */
const ventDatakart = async (side, hash) => {
  if (/[?&]nettverk=1/.test(hash)) { await side.waitForSelector('.kart-flate'); if (hash.includes('valgt=')) await side.waitForSelector('.kart-skuff h2'); }
  else await side.waitForSelector(/visning=eiere/.test(hash) ? '#ov-rot .ov-rutenett' : /visning=archimate/.test(hash) ? '#ov-rot .am-svg' : '#ov-rot .ov-graf .kart-g-boks');
  await side.waitForTimeout(200);
};
/** Venter til kartet har tegnet ferdig (ingen planlagt tegning). */
const rolig = (side) => side.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const tilstand = (side) => side.evaluate(() => {
  const k = window.__datakart; const S = k.K.state;
  return { sel: S.sel, valgt: k.valgt(), svc: document.querySelectorAll('.kart-s[data-key^="S:"]').length, lenker: document.querySelectorAll('.kart-l').length,
    noder: document.querySelectorAll('.kart-n').length, hash: adr(), tittel: (document.querySelector('#kart-skuff-tittel') || {}).textContent || '',
    status: (document.querySelector('.kart-status') || {}).textContent || '', maaling: k.maaling };
});
/** Velger en radioknapp i Innstillinger (panelet åpnes og lukkes; klikket gjøres i siden, så rulling ikke spiller inn). */
const velg = async (side, sel) => {
  await side.click('#innst-knapp');
  await side.evaluate((sel) => document.querySelector(sel).click(), sel);
  await side.keyboard.press('Escape');
  await rolig(side);
};
/** Velger «Data for» i Innstillinger uten å åpne panelet (den vanlige veien, med panel, brikke og fokus, har egne tester). */
const dataFor = (side, verdi) => side.evaluate((v) => document.querySelector(`#innst-panel input[name="for"][value="${v}"]`).click(), verdi);
/** Kompakt visning («Detaljert visning» av) i alle sidene i konteksten. */
const kompakt = (k) => k.addInitScript(() => { try { localStorage.setItem('navigator-detaljert', '0'); } catch { /* */ } });
/** Tid fra en hendelse sendes til kartet er tegnet på nytt (ms), målt i siden. */
// Koden settes inn i et uttrykk som Playwright evaluerer, ikke med new Function i siden: CSP (script-src uten
// 'unsafe-eval', som i drift) stopper eval i siden, men ikke uttrykk fra Playwright.
const tidFor = (side, kode) => side.evaluate(`(async () => {
  const t0 = performance.now();
  ${kode};
  await new Promise((r) => requestAnimationFrame(r));
  return performance.now() - t0;
})()`);
/** Overlappende tekst i kartet (navn, merkelapper, bobler, temanavn), fra kartets egen plasseringsliste. */
const overlapp = (side) => side.evaluate(() => {
  const v = window.__datakart.v; const b = v._lb || []; let n = 0; const eks = [];
  for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
    const p = b[i], q = b[j];
    if (p.x0 < q.x1 - 0.5 && p.x1 > q.x0 + 0.5 && p.y0 < q.y1 - 0.5 && p.y1 > q.y0 + 0.5) { n++; if (eks.length < 3) eks.push(p.t + ' / ' + q.t); }
  }
  return { n, eks, antall: b.length };
});

/** Grafen i «Velg klynge»: tall og avvik målt i siden (bokser som overlapper, tekst som ikke får plass, piler, rulling). */
const grafen = (side) => side.evaluate(() => {
  const kl = document.querySelector('.kart-kl'); if (!kl) return null;
  const inn = kl.querySelector('.kart-panel-innhold'), F = window.__datakart.K.gmemo && window.__datakart.K.gmemo.v;
  const bx = [...kl.querySelectorAll('.kart-g-boks')].map((e) => ({ e, r: e.getBoundingClientRect() }));
  let over = 0; for (let i = 0; i < bx.length; i++) for (let j = i + 1; j < bx.length; j++) { const a = bx[i].r, b = bx[j].r; if (a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5) over++; }
  const kuttet = [...kl.querySelectorAll('.kart-g-linje')].filter((e) => e.scrollWidth > e.clientWidth + 0.5).map((e) => e.textContent);
  const tj = [...kl.querySelectorAll('.kart-g-tjeneste')], keys = tj.map((e) => e.dataset.key);
  const knapper = [...kl.querySelectorAll('.kart-g-gruppe, .kart-g-tjeneste, .kart-g-flere')];
  return { omrade: kl.querySelectorAll('.kart-g-omrade').length, grupper: kl.querySelectorAll('.kart-g-gruppe').length, tjenester: tj.length, unike: new Set(keys).size,
    flere: [...kl.querySelectorAll('.kart-g-flere')].map((e) => e.textContent), pilerOmr: F ? F.ar.length : -1, pilerTj: F ? F.ed.length : -1,
    medlemskap: F ? F.ss.reduce((n, x) => n + x.gj.length, 0) : -1, svgPiler: kl.querySelectorAll('.kart-g-svg path.kart-g-pil').length,
    tellerOk: F ? F.gs.every((g) => { const vist = F.ss.filter((x) => x.gj.indexOf(g.j) >= 0).length, m = F.more.find((x) => x.j === g.j); return vist + (m ? m.n : 0) === g.n; }) : false,
    over, kuttet, rull: inn.scrollWidth - inn.clientWidth, utenNavn: knapper.filter((e) => !(e.getAttribute('aria-label') || '').trim()).length,
    rammer: kl.querySelectorAll('.kart-s[data-key^="K"]').length, sum: (kl.querySelector('.kart-kl-sum') || {}).textContent || '',
    farge: (() => { const p = kl.querySelector('.kart-g-svg path.kart-g-pil'); return p ? getComputedStyle(p).stroke : ''; })() };
});

(async () => {
  const nettleser = medAdr(await chromium.launch());
  const kontekst = await nettleser.newContext({ viewport: { width: 1440, height: 1100 } });
  await kontekst.addInitScript(() => {
    // Første besøk: gamle lagrede valg (sektor og Altinn-versjon, fra før de ble fjernet) skal ignoreres og ryddes bort.
    if (!sessionStorage.getItem('test-init')) {
      localStorage.clear(); localStorage.setItem('navigator-sektor', 'offentlig'); localStorage.setItem('navigator-versjon', 'begge'); localStorage.setItem('navigator-a2', '1');
      localStorage.setItem('navigator-tema', 'petrol'); sessionStorage.setItem('test-init', '1');
    }
  });
  const side = await kontekst.newPage();
  const konsoll = [];
  side.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') konsoll.push(m.type() + ': ' + m.text()); });
  side.on('pageerror', (e) => konsoll.push('pageerror: ' + e.message));
  side.on('requestfailed', (r) => konsoll.push('requestfailed: ' + r.url()));

  console.log('Datakart: ' + BASIS);
  // ---------- 1) tom start ----------
  // gammel lenke med versjon= og a2= foran # og sektor= i kartadressen: tåles, og parameterne fjernes fra adressen
  await side.goto(BASIS + '/?versjon=begge&a2=1#/datakart?sektor=offentlig&nettverk=1');
  await side.waitForSelector('.kart-flate', { timeout: 15000 });
  await rolig(side);
  sjekk('ingen sektor: gammel lagret sektor er slettet og sektor= fjernet fra adressen', await side.evaluate(() => localStorage.getItem('navigator-sektor') === null && !/sektor/.test(location.href)),
    await side.evaluate(() => location.href));
  sjekk('ingen utfasede valg: gamle lagrede valg er slettet og versjon=/a2= fjernet fra adressen', await side.evaluate(() => localStorage.getItem('navigator-versjon') === null
    && localStorage.getItem('navigator-a2') === null && !/versjon=|a2=/.test(location.href) && !('a2' in window.__datakart.K.state)), await side.evaluate(() => location.href));
  sjekk('ingen sektor: ingen velkomstdialog og ingen sektorvalg i Innstillinger', await side.evaluate(() => !document.querySelector('dialog')
    && !document.querySelector('#innst-panel input[name="sektor"]') && !document.querySelector('#ig-sektor')));
  const tStart = await side.evaluate(() => document.body.innerText + '\n' + document.querySelector('#innst-panel').textContent);
  sjekk('ingen sektor: ingen sektortekst i siden, toppfeltet eller Innstillinger', !/sektor|offentlig og privat|privat virksomhet|offentlig virksomhet|forslagsliste/i.test(tStart),
    (tStart.match(/.{0,40}(sektor|offentlig og privat|privat virksomhet|offentlig virksomhet|forslagsliste).{0,40}/i) || [''])[0]);
  sjekk('ingen sektor: ingen API-kall med sektor=', await side.evaluate(() => performance.getEntriesByType('resource').every((e) => !/sektor=/.test(e.name))));
  let t = await tilstand(side);
  sjekk('tom start: ingenting valgt', !t.sel && !t.valgt);
  sjekk('tom start: ingen tjenester, lenker eller noder i kartet', t.svc === 0 && t.lenker === 0 && t.noder === 0, JSON.stringify([t.svc, t.lenker, t.noder]));
  sjekk('tom start: kortet «Ingen tjenester tegnet ennå» og pakkelisten vises', await side.isVisible('.kart-tom') && await side.isVisible('.kart-lp'));
  sjekk('tom start: «Velg klynge» har fullmaktsområder', (await side.$$eval('#kart-klynge option', (o) => o.length)) > 25);
  sjekk('tom start: Datakart er valgt i bryteren', (await side.getAttribute('#vb-kart', 'aria-current')) === 'page');
  sjekk('kart.js og kart.css er lastet', await side.evaluate(() => !!document.querySelector('link[href$="assets/kart.css"]')));
  const m0 = t.maaling;
  sjekk('ytelse: første tegning < 500 ms etter at dataene er lastet', m0.fraData < 500, m0.fraData.toFixed(1) + ' ms (dekoding ' + m0.prep.toFixed(1) + ' ms, tegning ' + m0.forste.toFixed(1) + ' ms)');
  await bilde(side, '01-tom-start');
  const t0 = await allTekst(side);
  sjekk('ingen spor av utfasede roller og tjenester i kartet', !/Altinn ?[2]|altinn[2]|migrert/i.test(t0), (t0.match(/.{0,40}(Altinn ?[2]|altinn[2]|migrert).{0,40}/i) || [''])[0]);

  // ---------- 2) søk ----------
  await side.click('#sok-felt');
  await side.keyboard.type('lønn');
  await side.waitForSelector('#kart-sok .kart-treff', { state: 'visible' });
  const grupper = await side.$$eval('#kart-sok .kart-treff-gruppe', (h) => h.map((x) => x.textContent));
  sjekk('søk: treff gruppert per type', grupper.length >= 2 && /^Tilgangspakker \(\d+\)$/.test(grupper[0]) && grupper.some((g) => /^Tjenester \(\d+\)$/.test(g)), grupper.join(', '));
  sjekk('søk: globus for ekstern adresse i treflista', (await side.$$('#kart-sok a.kart-ext[target="_blank"]')).length > 0);
  await bilde(side, '02-sok-lonn');
  await side.keyboard.press('ArrowDown');
  sjekk('søk: pil ned går til første treff', await side.evaluate(() => document.activeElement && document.activeElement.classList.contains('kart-treff-b')));
  await side.keyboard.press('ArrowUp');
  sjekk('søk: pil opp går tilbake til feltet', await side.evaluate(() => document.activeElement && document.activeElement.id === 'sok-felt'));
  await side.keyboard.press('Enter');
  await rolig(side);
  t = await tilstand(side);
  sjekk('søk: Enter legger alle treff i kartet', t.sel === 'q:lønn' && /valgt=sok:l%C3%B8nn|valgt=sok:lønn/.test(t.hash) && t.svc > 0, t.hash);
  sjekk('søk: feltet tømmes og fokus går til skuffen', (await side.inputValue('#sok-felt')) === '' && await side.evaluate(() => document.activeElement && document.activeElement.id === 'kart-skuff-tittel'));
  await bilde(side, '03-alle-treff-lonn');

  // ---------- 3) velg pakke fra søket ----------
  await side.fill('#sok-felt', 'regnskapsfører lønn');
  await side.waitForSelector('#kart-sok .kart-treff-b');
  await side.click('#kart-sok .kart-treff-b:has-text("Regnskapsfører lønn")');
  await rolig(side);
  t = await tilstand(side);
  sjekk('velg pakke: Regnskapsfører lønn er valgt', t.valgt && t.valgt.type === 'pakke' && t.valgt.id === 'regnskapsforer-lonn', JSON.stringify(t.valgt));
  sjekk('velg pakke: adressen har valgt=pakke:regnskapsforer-lonn', /^#\/datakart\?valgt=pakke:regnskapsforer-lonn(&|$)/.test(t.hash), t.hash);
  sjekk('velg pakke: tjenestene tegnes på faste plasser', t.svc >= 40 && /60 tjenester tegnet/.test(t.status), t.svc + ' / ' + t.status);
  sjekk('velg pakke: skuffen viser pakken', /Regnskapsfører lønn/.test(t.tittel));
  sjekk('velg pakke: Åpne i liste peker til pakken', (adrN(await side.getAttribute('.kart-til-liste', 'href'))) === '#/pakke/regnskapsforer-lonn');
  sjekk('velg pakke: bryteren Liste peker til pakken', (adrN(await side.getAttribute('#vb-liste', 'href'))) === '#/pakke/regnskapsforer-lonn');
  await bilde(side, '04-regnskapsforer-lonn');
  const ov1 = await overlapp(side);
  sjekk('ingen overlappende tekst (Regnskapsfører lønn, 1×)', ov1.n === 0, ov1.n + ' av ' + ov1.antall + ': ' + ov1.eks.join(' | '));

  // ---------- 4) merkelapp når pekeren står på en lenke ----------
  // Rull lenken fram først og vent på at kartet er tegnet på nytt (perleknappene lages for det som er i visningen).
  await side.evaluate(() => {
    const el = [...document.querySelectorAll('.kart-l')].find((p) => /^Leverandør: Skatteetaten/.test(p.getAttribute('aria-label')));
    if (el) el.scrollIntoView({ block: 'center' });
  });
  await rolig(side);
  await side.waitForTimeout(100);
  await rolig(side);
  const punkt = await side.evaluate(() => {
    const alle = [...document.querySelectorAll('.kart-l')].filter((p) => /^Leverandør: Skatteetaten/.test(p.getAttribute('aria-label')));
    if (!alle.length) return null;
    // et punkt på en av lenkene til Skatteetaten der ingen annen lenke, node eller perle ligger over (lenkene kan gå i bunt)
    for (const el of alle) {
      const L = el.getTotalLength();
      for (let i = 1; i < 80; i++) {
        const f = i / 80, q = el.getPointAtLength(L * f), m = el.getScreenCTM(), x = m.a * q.x + m.c * q.y + m.e, y = m.b * q.x + m.d * q.y + m.f;
        if (x > 0 && y > 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y) === el) return { id: el.getAttribute('data-key'), f };
      }
    }
    return { id: alle[0].getAttribute('data-key'), f: 0.7 };
  });
  sjekk('lenke til Skatteetaten finnes i kartet', !!punkt);
  let klikkMal = null;
  if (punkt) {
    await rolig(side);
    const xy = await side.evaluate(({ id, f }) => {
      const el = document.querySelector(`.kart-l[data-key="${CSS.escape(id)}"]`); const L = el.getTotalLength();
      const q = el.getPointAtLength(L * f); const m = el.getScreenCTM();
      return { x: m.a * q.x + m.c * q.y + m.e, y: m.b * q.x + m.d * q.y + m.f };
    }, punkt);
    const tHover = Date.now();
    await side.mouse.move(xy.x - 30, xy.y - 30);
    await side.mouse.move(xy.x, xy.y, { steps: 4 });
    await side.waitForSelector('.kart-tip', { state: 'visible', timeout: 2000 }).catch(() => null);
    const tip = await side.$eval('.kart-tip', (e) => e.textContent).catch(() => '');
    sjekk('merkelapp ved pekeren over lenken', /^Leverandør: Skatteetaten/.test(tip), tip.slice(0, 80) + ` (${Date.now() - tHover} ms rundtur)`);
    const mHover = (await tilstand(side)).maaling.siste;
    sjekk('ytelse: merkelapp tegnes < 100 ms', mHover < 100, mHover.toFixed(1) + ' ms');
    await bilde(side, '05-hover-lenke');
    // ---------- 5) klikk på lenken går dit ----------
    klikkMal = 'eier';
    await side.mouse.click(xy.x, xy.y);
    await rolig(side);
    t = await tilstand(side);
    sjekk('klikk på lenken navigerer til ' + klikkMal, t.valgt && t.valgt.type === klikkMal, JSON.stringify(t.valgt));
    sjekk('klikk: Tilbake er tilgjengelig', !(await side.isDisabled('.kart-verktoy button:has-text("Tilbake")')));
  }
  // også med tastaturet: Tab til en lenke, Enter går dit
  await side.evaluate(() => window.__datakart.K.pick('p:' + window.__datakart.K.RL));
  await rolig(side);
  const lFokus = await side.evaluate(() => { const el = document.querySelector('.kart-l'); el.focus(); return el.getAttribute('aria-label'); });
  await rolig(side);
  sjekk('lenke med fokus viser merkelapp', await side.isVisible('.kart-tip'), lFokus);
  await side.keyboard.press('Enter');
  await rolig(side);
  t = await tilstand(side);
  sjekk('Enter på lenken går dit', t.sel !== 'p:' + (await side.evaluate(() => window.__datakart.K.RL)), t.sel);

  // ---------- 6) bytt til liste og tilbake ----------
  await side.evaluate(() => { location.hash = '#/datakart?valgt=eier:skatteetaten&nettverk=1'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'skatteetaten');
  await rolig(side);
  t = await tilstand(side);
  sjekk('Skatteetaten: store mengder samles i bobler', /samlet i \d+ bobler/.test(t.status) && (await side.$$('.kart-n[data-key^="NB:"]')).length > 5, t.status);
  await bilde(side, '06-skatteetaten-bobler');
  const tBoble = await tidFor(side, "document.querySelector('.kart-n[data-key^=\"NB:\"]').click()");
  sjekk('ytelse: folde ut en boble < 100 ms', tBoble < 100, tBoble.toFixed(1) + ' ms');
  await side.click('#vb-liste');
  await side.waitForFunction(() => adr() === '#/eier/skatteetaten');
  await side.waitForSelector('#innhold .h1:not(.kart-h1)');   // ikke kartets egen overskrift, som står til listen er tegnet
  sjekk('Liste: samme valg (tjenesteeier Skatteetaten)', (await side.textContent('#innhold .h1')).trim() === 'Skatteetaten' && !(await side.isVisible('.kart-flate')), (await side.textContent('#innhold .h1')).trim());
  sjekk('Liste: lenken «Vis som figur» finnes', (adrN(await side.getAttribute('#innhold .kart-lenke', 'href')) || '').startsWith('#/datakart?valgt=eier:skatteetaten'));
  await bilde(side, '07-liste-skatteetaten');
  // «Datakart» i bryteren og «Vis som figur» åpner klyngeoversikten (nettverkskartet er skjult bak nettverk=1)
  await side.click('#vb-kart');
  await side.waitForFunction(() => /^#\/datakart\?omrade=/.test(adr()) && document.querySelector('#ov-rot .ov-graf .kart-g-boks'));
  const ovE = await side.evaluate(() => ({ hash: adr(), merket: (document.querySelector('.ov-markert:not([hidden])') || {}).textContent || '', ui: ((document.querySelector('input[data-ov-ui]:checked') || {}).closest || (() => null)).call(document.querySelector('input[data-ov-ui]:checked'), 'label')?.textContent, kart: !!document.querySelector('.kart-flate') }));
  sjekk('Datakart igjen: klyngeoversikten med Skatteetaten markert, underinndelt etter leverandør', /&u=e&merk=eier:skatteetaten$/.test(ovE.hash) && /Tjenesteeieren Skatteetaten/.test(ovE.merket) && ovE.ui === 'Leverandør' && !ovE.kart, JSON.stringify(ovE));
  await side.evaluate(() => { location.hash = '#/datakart?valgt=eier:skatteetaten&nettverk=1'; });
  await side.waitForFunction(() => window.__datakart && window.__datakart.valgt() && window.__datakart.valgt().id === 'skatteetaten' && document.querySelector('.kart-flate'));
  sjekk('nettverkskartet (nettverk=1): samme valg', true);
  // fra en pakke i listen
  await side.evaluate(() => { location.hash = '#/pakke/a-ordning'; });
  await side.waitForFunction(() => document.querySelector('#innhold .h1') && document.querySelector('#innhold .h1').textContent.trim() === 'A-ordningen');
  await side.click('#innhold .kart-lenke >> nth=0');
  await side.waitForFunction(() => /merk=pakke:a-ordning/.test(adr()) && document.querySelector('#ov-rot .kart-g-gruppe[aria-pressed="true"]'));
  const ovP = await side.evaluate(() => ({ hash: adr(), trykket: document.querySelector('#ov-rot .kart-g-gruppe[aria-pressed="true"]').getAttribute('aria-label'), omr: document.querySelector('#ov-kl-t').textContent.split(' · ')[0], chip: document.querySelector('.ov-chip').textContent }));
  sjekk('«Vis som figur» fra pakken i listen: pakkens område med pakken markert', /^#\/datakart\?omrade=[a-z-]+&merk=pakke:a-ordning$/.test(ovP.hash) && /^Tilgangspakke: A-ordningen/.test(ovP.trykket) && /Pakke\s*A-ordningen/i.test(ovP.chip), JSON.stringify(ovP));
  await side.click('.ov-markert .kart-lenke');
  await side.waitForFunction(() => adr() === '#/pakke/a-ordning');
  sjekk('«Åpne pakken» fra markeringen', true);
  await side.goBack();
  await side.waitForFunction(() => /merk=pakke:a-ordning/.test(adr()) && document.querySelector('#ov-rot .kart-g-gruppe[aria-pressed="true"]'));
  sjekk('Tilbake fra pakken gir klyngeoversikten med samme markering', true);
  await side.evaluate(() => { location.hash = '#/datakart?valgt=pakke:a-ordning&nettverk=1'; });
  await side.waitForFunction(() => window.__datakart && window.__datakart.valgt() && window.__datakart.valgt().id === 'a-ordning');
  await rolig(side);
  t = await tilstand(side);
  sjekk('nettverkskartet: pakken valgt', /valgt=pakke:a-ordning/.test(t.hash) && t.svc > 0, t.hash);
  await side.click('.kart-til-liste');
  await side.waitForFunction(() => adr() === '#/pakke/a-ordning');
  sjekk('«Åpne i liste» fra skuffen', true);
  // nettverkskartet: KRT-1178 (reglene leses fra policyfilen) ligger i pakkens tema og er koblet til pakken med handlingene sine
  await side.evaluate(() => { location.hash = '#/datakart?valgt=tjeneste:app_krt_krt-1178a-1&nettverk=1'; });
  await side.waitForFunction(() => window.__datakart && window.__datakart.valgt() && window.__datakart.valgt().id === 'app_krt_krt-1178a-1' && document.querySelector('.kart-skuff h2'));
  await rolig(side);
  const krt = await side.evaluate(() => { const sk = document.querySelector('.kart-skuff').innerText;
    return { tema: /Forhold ved virksomheten/.test(sk) && !/fra tekst/.test(sk), pakke: [...document.querySelectorAll('.kart-skuff .kart-rad')].some((r) => /^Tilgangspakke: Dokumentbasert tilsyn · .*Skriv/.test(r.textContent.trim())), perler: [...document.querySelectorAll('[aria-label^="Tilgang: "]')].length, lenker: document.querySelectorAll('.kart-flate path').length }; });
  sjekk('nettverkskartet: KRT-1178 ligger i Forhold ved virksomheten og er koblet til Dokumentbasert tilsyn med handlinger', krt.tema && krt.pakke, JSON.stringify(krt));
  await bilde(side, '07b-nettverk-krt-1178');
  // pakkeskuffen: gruppen heter «Tjenester i pakken»
  await side.evaluate(() => { location.hash = '#/datakart?valgt=pakke:dokumentbasert-tilsyn&nettverk=1'; });
  await side.waitForFunction(() => window.__datakart && window.__datakart.valgt() && window.__datakart.valgt().id === 'dokumentbasert-tilsyn' && /Tjenester i pakken|Tjenester med tilganger/.test(document.querySelector('.kart-skuff').textContent));
  const pskuff = await side.evaluate(() => document.querySelector('.kart-skuff').textContent);
  sjekk('nettverkskartet: pakkeskuffen har gruppen «Tjenester i pakken» med KRT-1178', /Tjenester i pakken/.test(pskuff) && !/Tjenester med tilganger/.test(pskuff) && /KRT-1178/.test(pskuff), pskuff.slice(0, 300));
  await side.evaluate(() => { location.hash = '#/omrade/personale'; });
  await side.waitForFunction(() => document.querySelector('#innhold .h1') && document.querySelector('#innhold .h1').textContent.trim() === 'Personale');
  await side.click('#innhold .kart-lenke');
  await side.waitForFunction(() => adr() === '#/datakart?omrade=personale' && document.querySelector('#ov-rot .kart-g-omrade'));
  sjekk('«Vis som figur» fra fullmaktsområdet: klyngeoversikten for området, og «Vis for» viser området', await side.evaluate(() => document.querySelector('#ov-kl-t').textContent.startsWith('Personale') && /Område\s*Personale/i.test(document.querySelector('.ov-chip').textContent)));
  await side.evaluate(() => { location.hash = '#/datakart?valgt=omrade:personale&nettverk=1'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().type === 'omrade');
  await rolig(side);
  sjekk('nettverkskartet: «Velg klynge» viser klyngen', await side.isVisible('.kart-kl'));
  await bilde(side, '08-klynge-personale');
  // Velg klynge: forenklet graf (området, pakkene, tjenestene) i stedet for de overlappende rammene
  let g = await grafen(side);
  sjekk('klyngen er en graf: området, pakkene og tjenestene, ingen rammer med prikker', g && g.omrade === 1 && g.grupper >= 9 && g.tjenester > 0 && g.rammer === 0, JSON.stringify(g && { o: g.omrade, gr: g.grupper, tj: g.tjenester, r: g.rammer }));
  sjekk('graf (Personale): høyst rundt 30 tjenester, hver én gang, og «+ N flere» for resten', g.tjenester <= 32 && g.unike === g.tjenester && g.flere.length > 0 && g.flere.every((t) => /^\+ \d+ flere$/.test(t)) && g.tellerOk, g.tjenester + ' / ' + g.flere.join(', '));
  sjekk('graf (Personale): én pil fra området til hver gruppe og én fra hver gruppe til hver tjeneste den har', g.pilerOmr === g.grupper && g.pilerTj === g.medlemskap && g.svgPiler === g.pilerOmr + g.pilerTj, g.pilerOmr + ' + ' + g.pilerTj);
  sjekk('graf (Personale): ingen bokser over hverandre, ingen kuttet tekst, ingen vannrett rulling, alle knapper har aria-label', g.over === 0 && !g.kuttet.length && g.rull <= 0 && g.utenNavn === 0, JSON.stringify({ over: g.over, kuttet: g.kuttet.slice(0, 3), rull: g.rull }));
  // administrere-tilganger: 5 pakker og 8 tjenester, alt vises
  await side.evaluate(() => { location.hash = '#/datakart?valgt=omrade:administrere-tilganger&nettverk=1'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'administrere-tilganger' && document.querySelector('.kart-g-omrade'));
  await rolig(side);
  g = await grafen(side);
  sjekk('graf (Administrere tilganger): 5 pakker og 8 tjenester, alle med, ingen «flere»', g.grupper === 5 && g.tjenester === 8 && g.unike === 8 && !g.flere.length && g.tellerOk && /8 tjenester i 5 pakker/.test(g.sum), JSON.stringify({ gr: g.grupper, tj: g.tjenester, sum: g.sum }));
  sjekk('graf (Administrere tilganger): tjenester i flere pakker står én gang, med en pil fra hver pakke', g.pilerTj === g.medlemskap && g.medlemskap > g.tjenester && g.pilerOmr === 5, g.pilerTj + ' piler til ' + g.tjenester + ' tjenester');
  sjekk('graf (Administrere tilganger): lange navn brytes over linjer, ikke kuttet; ingen overlapp', g.over === 0 && !g.kuttet.length && await side.evaluate(() => [...document.querySelectorAll('.kart-g-gruppe')].some((e) => e.querySelectorAll('.kart-g-linje').length >= 2)
    && ![...document.querySelectorAll('.kart-g-linje')].some((e) => /…$/.test(e.textContent))), JSON.stringify(g.kuttet));
  await bilde(side, '08b-graf-administrere-tilganger');
  // pekeren over en pakke fremhever pilene og tjenestene dens
  await side.hover('.kart-g-gruppe[data-key="G:1"]');
  await rolig(side);
  const hv = await side.evaluate(() => ({ on: document.querySelectorAll('.kart-g-tjeneste.on').length, dim: document.querySelectorAll('.kart-g-tjeneste.dim').length, pil: document.querySelectorAll('.kart-g-pil.on').length,
    n: window.__datakart.K.gmemo.v.ss.filter((x) => x.gj.indexOf(1) >= 0).length }));
  sjekk('graf: pekeren over en pakke fremhever tjenestene og pilene dens og toner ned resten', hv.on === hv.n && hv.on > 0 && hv.dim === 8 - hv.n && hv.pil === hv.n + 1, JSON.stringify(hv));
  // tastatur: Tab til en tjeneste og Enter velger den
  await side.focus('.kart-g-tjeneste');
  await side.keyboard.press('Enter');
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().type === 'tjeneste');
  sjekk('graf: Enter på en tjeneste velger tjenesten', true);
  await side.goBack();
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().type === 'omrade' && document.querySelector('.kart-g-gruppe'));
  await rolig(side);
  await side.click('.kart-g-gruppe[data-key="G:0"]');
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().type === 'pakke');
  sjekk('graf: klikk på en pakke velger pakken', /valgt=pakke:/.test(await side.evaluate(() => adr())));
  await side.goBack();
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().type === 'omrade' && document.querySelector('.kart-g-gruppe'));
  await rolig(side);
  // underinndeling etter leverandør og ressurstype, og «Vis på kartet»
  await side.click('.kart-kl-knapp:has-text("Leverandør")');
  await rolig(side);
  g = await grafen(side);
  sjekk('graf etter leverandør: knappen trykket, gruppene er leverandører', await side.getAttribute('.kart-kl-knapp:has-text("Leverandør")', 'aria-pressed') === 'true'
    && g.grupper >= 1 && g.tjenester === 8 && (await side.$$eval('.kart-g-gruppe', (l) => l.every((e) => /^Leverandør: /.test(e.getAttribute('aria-label'))))), String(g.grupper));
  await side.click('.kart-kl-knapp:has-text("Ressurstype")');
  await rolig(side);
  await side.click('.kart-g-gruppe[data-key="G:0"]');
  await rolig(side);
  sjekk('graf etter ressurstype: klikk på en gruppe markerer tjenestene dens (aria-pressed)', await side.evaluate(() => { const b = document.querySelector('.kart-g-gruppe[data-key="G:0"]');
    return b.getAttribute('aria-pressed') === 'true' && window.__datakart.valgt().type === 'omrade' && document.querySelectorAll('.kart-g-tjeneste.on').length > 0; }));
  await side.click('.kart-kl button:has-text("Vis på kartet (faste plasser)")');
  await rolig(side);
  sjekk('«Vis på kartet (faste plasser)» lukker grafen og tegner tjenestene på kartet', !(await side.$('.kart-g-omrade')) && (await tilstand(side)).svc + (await side.$$eval('.kart-svg path', (l) => l.length)) > 0);
  // et stort område: Skatt, avgift, regnskap og toll
  await side.evaluate(() => { location.hash = '#/datakart?valgt=omrade:skatt-avgift-regnskap-og-toll&nettverk=1'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'skatt-avgift-regnskap-og-toll' && document.querySelector('.kart-g-omrade'));
  await rolig(side);
  g = await grafen(side);
  sjekk('graf (stort område): høyst 30 tjenester, «+ N flere» under pakkene, tallene går opp', g.grupper >= 13 && g.tjenester <= 30 && g.unike === g.tjenester && g.flere.length >= 5 && g.tellerOk && /Grafen viser \d+ av/.test(g.sum), g.tjenester + ' tjenester, ' + g.flere.length + ' «flere»');
  sjekk('graf (stort område): ingen overlapp, ingen kuttet tekst, ingen vannrett rulling', g.over === 0 && !g.kuttet.length && g.rull <= 0, JSON.stringify({ over: g.over, kuttet: g.kuttet.slice(0, 3), rull: g.rull }));
  await bilde(side, '08c-graf-stort-omrade');
  await side.click('.kart-g-flere');
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().type === 'pakke');
  sjekk('graf: «+ N flere» under en pakke velger pakken (hele lista i skuffen)', true);
  await side.goBack();
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().type === 'omrade' && document.querySelector('.kart-g-omrade'));
  // mørkt tema: pilene følger fargetemaet
  const lys = (await grafen(side)).farge;
  await side.evaluate(() => { document.documentElement.dataset.tema = 'kontrollrom'; });
  const mork = (await grafen(side)).farge;
  await side.evaluate(() => { document.documentElement.dataset.tema = 'petrol'; });
  sjekk('graf: pilene følger fargetemaet (Kontrollrom gir en annen farge)', !!lys && !!mork && lys !== mork, lys + ' / ' + mork);

  // ---------- 7) fargetema ----------
  await side.evaluate(() => { location.hash = '#/datakart?valgt=pakke:regnskapsforer-lonn&nettverk=1'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'regnskapsforer-lonn');
  const farger = {};
  for (const [tema, navn] of [['petrol', 'Petrol'], ['raster', 'Høy kontrast'], ['kontrollrom', 'Kontrollrom']]) {
    await velg(side, `#innst-panel input[name="tema"][value="${tema}"]`);
    await rolig(side);
    farger[tema] = await side.evaluate(() => {
      const cs = (el, p) => getComputedStyle(el)[p];
      const n = document.querySelector('.kart-n[data-key^="Np:"] > span');
      return { flate: cs(document.querySelector('.kart-flate'), 'backgroundColor'), felt: cs(document.querySelector('.kart-svg path.kart-tone-0') || document.body, 'fill'),
        lenke: cs(document.querySelector('.kart-svg > path') || document.body, 'stroke'), pakke: n ? cs(n, 'backgroundColor') : '', surface: getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() };
    });
    await side.evaluate(() => window.scrollTo(0, document.querySelector('.kart-verktoy').getBoundingClientRect().top + scrollY - 8));
    await bilde(side, '09-tema-' + tema);
  }
  const ulike = new Set(Object.values(farger).map((f) => f.flate + f.felt)).size;
  sjekk('tema: kartet følger fargetemaet (4 temaer gir ulike farger)', ulike >= 3, JSON.stringify(farger));
  sjekk('tema: Kontrollrom har mørk kartflate', /rgb\((\d+), (\d+), (\d+)\)/.test(farger.kontrollrom.flate) && farger.kontrollrom.flate.match(/\d+/g).slice(0, 3).reduce((a, b) => a + Number(b), 0) < 200, farger.kontrollrom.flate);
  await velg(side, '#innst-panel input[name="tema"][value="petrol"]');
  await side.evaluate(() => window.scrollTo(0, 0));

  // ---------- 8) utfasede roller og tjenester er fjernet: ingen bryter i Innstillinger, ingen kantsone, ingen versjon i delbar lenke ----------
  await side.click('#innst-knapp');
  const innst = await side.evaluate(() => document.querySelector('#innst-panel').textContent);
  sjekk('Innstillinger: ingen bryter eller tekst om utfasede roller og tjenester', !(await side.$('#a2-bryter')) && !(await side.$('#a2-valg')) && !/Altinn ?[2]|Altinn-versjon/i.test(innst));
  await side.keyboard.press('Escape');
  t = await tilstand(side);
  const ta = await allTekst(side);
  sjekk('ingen statuschips, ingen kantsone og ingen egen avkrysning i kartet', !(await side.$('#statuschips')) && !(await side.$('.kart-band'))
    && (await side.$$('.kart input[type="checkbox"]')).length === 0);
  sjekk('valget står, og ingen spor av utfasede roller og tjenester i siden', t.valgt && t.valgt.id === 'regnskapsforer-lonn' && !/Altinn ?[2]|altinn[2]|migrert/i.test(ta),
    (ta.match(/.{0,40}(Altinn ?[2]|altinn[2]|migrert).{0,40}/i) || [''])[0]);
  const delUten = await side.evaluate(() => window.__datakart.K.shareUrl());
  sjekk('delbar lenke uten versjon= og a2=', !/versjon=|a2=/.test(delUten) && /\/figurer\?/.test(delUten), delUten);

  // ---------- «Data for» (Altinns eget skille; ingen sektor) ----------
  await side.evaluate(() => { location.hash = '#/datakart?nettverk=1'; });
  await side.waitForFunction(() => window.__datakart && !window.__datakart.K.state.sel);
  await rolig(side);
  if (!(await side.isVisible('.kart-lp'))) await side.click('.kart-verktoy button:has-text("Pakker etter område")');
  // vent til kartet har tatt filteret i bruk (vis → api('kart') → settFiltre er asynkront) før pakkene telles
  const antallPakker = (f) => side.waitForFunction((f) => {
    const d = window.__datakart;
    return d && d.K.filtre.for === f && d.v && d.K.fv === d.vFv ? d.v.startGroups.reduce((a, g) => a + g.areas.reduce((b, x) => b + x.n, 0), 0) : false;
  }, f, { timeout: 15000 }).then((h) => h.jsonValue());
  await dataFor(side, 'person');
  await side.waitForFunction(() => [...document.querySelectorAll('.kart-lp-gruppe')].every((h) => /Innbygger|Vergemål/.test(h.textContent)));
  sjekk('Data for = Privatperson: bare områder for privatpersoner i pakkelisten', true);
  sjekk('«Data for» heter Privatpersoner (verdien er fortsatt person)', await side.evaluate(() => {
    const b = document.querySelector('#innst-panel input[name="for"]:checked').closest('.radio').querySelector('.radio-tittel');
    return b.textContent.trim() === 'Privatpersoner' && ![...document.querySelectorAll('#innst-panel .radio-tittel')].some((x) => x.textContent.trim() === 'Person');
  }));
  const nPers = await antallPakker('person');
  await dataFor(side, 'virksomhet');
  const nVirk = await antallPakker('virksomhet');
  await dataFor(side, 'alle');
  const nAlle = await antallPakker('alle');
  sjekk('Data for: person + virksomhet = alle (ingen pakker for virksomheter skjules)', nPers > 0 && nVirk > nPers && nPers + nVirk === nAlle, nPers + ' + ' + nVirk + ' = ' + nAlle);
  sjekk('kartdata uten sektorfelt (ps)', await side.evaluate(() => !('ps' in window.__datakart.K.D)));
  // valget som et filter skjuler, forklares med navn og kommer tilbake når filteret tillates igjen
  await side.evaluate(() => { location.hash = '#/datakart?valgt=pakke:innbygger-kultur&vis=stper&nettverk=1'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'innbygger-kultur');
  await dataFor(side, 'virksomhet');
  await side.waitForFunction(() => window.__datakart.K.filtre.for === 'virksomhet' && !window.__datakart.valgt());
  const skjult = await side.evaluate(() => [document.querySelector('.kart-status').textContent, adr()]);
  sjekk('filter skjuler valget: navnet i statuslinjen, ikke rå id', /«Kultur» er skjult av «Data for» i Innstillinger/.test(skjult[0]) && !/pakke:innbygger-kultur/.test(skjult[0]) && !/sektor/i.test(skjult[0]), skjult.join(' | '));
  await dataFor(side, 'alle');
  await side.waitForFunction(() => window.__datakart.K.filtre.for === 'alle');
  const tilbake = await side.evaluate(() => [window.__datakart.valgt(), adr()]);
  sjekk('filter tilbake: valget og visningen kommer tilbake', tilbake[0] && tilbake[0].id === 'innbygger-kultur' && tilbake[1] === '#/datakart?valgt=pakke:innbygger-kultur&vis=stper&nettverk=1', JSON.stringify(tilbake));

  // ---------- 9) delbar lenke ----------
  await side.evaluate(() => { location.hash = '#/datakart?valgt=pakke:regnskapsforer-lonn&vis=stper&x=eier:skatteetaten&nettverk=1'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'regnskapsforer-lonn');
  await rolig(side);
  await side.click('.kart-del > button');
  const delt = await side.inputValue('#kart-del-felt');
  sjekk('delbar lenke: inneholder valg, synlige typer og utvidelse', /\/figurer\?valgt=pakke:regnskapsforer-lonn&vis=stper&x=eier:skatteetaten/.test(delt), delt);
  const fra = await tilstand(side);
  await bilde(side, '11-del-lenke');
  const side2 = await kontekst.newPage();
  side2.on('pageerror', (e) => konsoll.push('pageerror (side 2): ' + e.message));
  side2.on('console', (m) => { if (m.type() === 'error') konsoll.push('side 2: ' + m.text()); });
  await side2.goto(delt);
  await side2.waitForSelector('.kart-flate');
  await side2.waitForFunction(() => window.__datakart && window.__datakart.valgt());
  await rolig(side2);
  const til = await tilstand(side2);
  sjekk('delbar lenke: gjenoppretter samme visning', til.sel === fra.sel && til.svc === fra.svc && til.hash === fra.hash && (await side2.evaluate(() => window.__datakart.K.state.V.r === true && window.__datakart.K.state.xp.length === 1)), `${til.hash} ${til.svc}/${fra.svc}`);
  await side2.close();

  // ---------- å bla i skuffen: et klikk bytter visning, «+» legger til, Tilbake og nettleserens tilbake går til forrige ----------
  {
    const s3 = await kontekst.newPage();
    s3.on('pageerror', (e) => konsoll.push('pageerror (bla): ' + e.message));
    await s3.goto(BASIS + '/#/datakart?valgt=eier:skatteetaten&nettverk=1');
    await s3.waitForFunction(() => window.__datakart && window.__datakart.valgt() && window.__datakart.valgt().id === 'skatteetaten');
    await rolig(s3);
    const st = () => s3.evaluate(() => { const S = window.__datakart.K.state; return { sel: S.sel, fo: S.fo.slice(), xp: S.xp.slice(), hash: adr(), n: S.hist.length }; });
    const temaRad = (i) => s3.evaluate((i) => { const g = [...document.querySelectorAll('.kart-skuff h3')].find((h) => /^Temaer \(bobler\)/.test(h.textContent)); const r = g.parentElement.querySelectorAll('.kart-rad'); r[i].click(); return r[i].querySelector('.kart-rad-navn').textContent; }, i);
    const venteHash = (h) => s3.waitForFunction((h) => adr() !== h, h, { timeout: 3000 }).catch(() => null);
    const t0 = await st();
    const navnA = await temaRad(0); await rolig(s3); const tA = await st();
    const navnB = await temaRad(1); await rolig(s3); const tB = await st();
    sjekk('bla: temarad i skuffen viser ett tema', tA.fo.length === 1 && t0.fo.length === 0, navnA + ' ' + tA.hash);
    sjekk('bla: neste temarad bytter (legger ikke til)', tB.fo.length === 1 && tB.fo[0] !== tA.fo[0], navnB + ' ' + tB.hash);
    const pl = await s3.evaluate(() => { const b = [...document.querySelectorAll('.kart-rad-pluss')].find((x) => /i tillegg/.test(x.getAttribute('aria-label'))); const a = b.getAttribute('aria-label'); b.click(); return a; });
    await rolig(s3); const tC = await st();
    sjekk('bla: «+» ved temaraden folder ut i tillegg', tC.fo.length === 2 && tC.fo.includes(tB.fo[0]), pl);
    const ik = await s3.evaluate(() => { const r = [...document.querySelectorAll('.kart-rad-pluss')], f = [...document.querySelectorAll('.kart-n[data-key^="NF:"]')];
      return { rader: r.length, ikonRader: r.every((x) => !x.textContent.trim() && x.querySelector('.kart-ik-mer, .kart-ik-mindre') && x.title && x.getAttribute('aria-label')),
        piller: f.length, ikonPiller: f.every((x) => x.querySelector('svg') && !/Fold sammen/.test(x.textContent) && /^Fold sammen/.test(x.getAttribute('aria-label')) && /^Fold sammen/.test(x.title)),
        tekst: /Fold sammen|hent .* til/.test(document.querySelector('.kart-flate').innerText + document.querySelector('.kart-skuff').innerText),
        lupe: !!document.querySelector('.kart-verktoy button[aria-label="Zoom til valgt"][title] svg') }; });
    sjekk('ikonknapper: pluss/minus i skuffen og kartet, lupe for Zoom til valgt, ingen «Fold sammen»-tekst synlig', ik.rader > 2 && ik.ikonRader && ik.piller === 2 && ik.ikonPiller && !ik.tekst && ik.lupe, JSON.stringify(ik));
    await s3.goBack(); await venteHash(tC.hash); await rolig(s3); const tD = await st();
    sjekk('bla: nettleserens tilbake går til forrige visning', tD.hash === tB.hash && String(tD.fo) === String(tB.fo), tD.hash);
    await s3.click('.kart-verktoy button:has-text("Tilbake")'); await venteHash(tD.hash); await rolig(s3); const tE = await st();
    sjekk('bla: Tilbake-knappen går til visningen før', tE.hash === tA.hash && String(tE.fo) === String(tA.fo), tE.hash);
    // en annen rad (en pakke) er en ny side: det som var foldet ut, henger ikke igjen, men kommer tilbake med Tilbake
    await s3.evaluate(() => { const g = [...document.querySelectorAll('.kart-skuff h3')].find((h) => /^Tilgangspakker som gir/.test(h.textContent)); g.parentElement.querySelector('.kart-rad').click(); });
    await rolig(s3); const tF = await st();
    sjekk('bla: rad i skuffen bytter valg uten det som var foldet ut', tF.sel[0] === 'p' && !tF.fo.length && !tF.xp.length && !/[&?]f=/.test(tF.hash), tF.hash);
    await s3.goBack(); await venteHash(tF.hash); await rolig(s3); const tG = await st();
    sjekk('bla: tilbake gir Skatteetaten med temaet foldet ut igjen', tG.sel === tA.sel && String(tG.fo) === String(tA.fo) && tG.hash === tA.hash, tG.hash);
    await s3.goForward(); await venteHash(tG.hash); await rolig(s3); const tH = await st();
    sjekk('bla: fram i nettleseren går til pakken igjen', tH.sel === tF.sel && tH.hash === tF.hash, tH.hash);
    await s3.close();
  }

  // ---------- zoom og navn uten overlapp ----------
  for (const z of [1, 2]) {
    await side.evaluate((z) => window.__datakart.K.setState({ z }), z);
    await rolig(side);
    const ov = await overlapp(side);
    sjekk(`ingen overlappende tekst ved zoom ${['1', '1,6', '2,5'][z]}×`, ov.n === 0, ov.n + ': ' + ov.eks.join(' | '));
  }
  await bilde(side, '12-zoom-2-5');

  // ---------- sporing på siden for en tjeneste ----------
  await side.evaluate(() => { location.hash = '#/tjeneste/app_skd_mva-melding-innsending-v1'; });
  await side.waitForSelector('.spor-svar');
  const spor = await side.evaluate(() => {
    const s = document.querySelector('.spor'), svar = () => s.querySelector('.spor-svar').textContent;
    const node = (n) => [...s.querySelectorAll('.spor-node')].find((e) => (e.querySelector('.spor-navn') || e).textContent === n);
    const ut = [];
    s.querySelector('[data-hl="confirm"]').click(); ut.push(svar());
    node('Revisor').click(); ut.push(svar());
    node('Regnskapsfører').click(); ut.push(svar());
    ut.push([...s.querySelectorAll('.spor-node:not(.av) .spor-navn')].map((e) => e.textContent).join('|'));
    node('Regnskapsfører uten signeringsrettighet').click(); ut.push(svar());
    const ik = (q) => [...s.querySelectorAll(q)].every((e) => e.querySelector('.spor-ik .kloss'));
    return { ut, ikoner: ik('.spor-kol-roller .spor-node') && ik('.spor-node:not(.spor-direkte) .spor-navn') && ik('.spor-maal'), linjer: s.querySelectorAll('.spor-figur > svg path').length };
  });
  sjekk('Sporing: alle roller, tilgangspakker og tjenesten har ikon', spor.ikoner);
  const eierLenke = await side.evaluate(() => { const a = document.querySelector('#innhold .etikett a'); return a && [a.textContent, a.getAttribute('href')]; });
  sjekk('tjenestesiden: tjenesteeieren over tittelen er lenket til siden sin', eierLenke && eierLenke[0] === 'Skatteetaten' && /eier\/skatteetaten$/.test(eierLenke[1]), JSON.stringify(eierLenke));
  sjekk('Sporing: handlingen, rollen og pakken som er valgt, gir riktig svar', /roller kan bekrefte automatisk\. 2 av 6 tilgangspakker/.test(spor.ut[0]) && spor.ut[1] === 'Revisor kan ikke bekrefte.'
    && spor.ut[2] === 'Regnskapsfører kan bekrefte via Regnskapsfører med signeringsrettighet.' && spor.ut[3] === 'Regnskapsfører med signeringsrettighet'
    && spor.ut[4] === 'Regnskapsfører uten signeringsrettighet gir ikke lov til å bekrefte.' && spor.linjer > 10, JSON.stringify(spor));
  await side.evaluate(() => { location.hash = '#/tjeneste/app_staf_melding-bedrift'; });
  await side.waitForFunction(() => /41 tilgangspakker/.test((document.querySelector('.spor-svar') || {}).textContent));
  const synlige = () => side.$$eval('.spor-node:not([hidden]):not(.spor-direkte) .spor-navn', (l) => l.length);
  const forst = await synlige();
  const sent = await side.evaluate(() => { // en rolle viser alle pakkene; den niende skal bli stående når den velges
    const n = [...document.querySelectorAll('.spor-node:has(.spor-navn):not(.spor-direkte)')], rolle = [...document.querySelectorAll('.spor-node:not(:has(.spor-navn))')][0];
    rolle.click(); n[9].focus(); n[9].click();
    const r = { synlig: !n[9].hidden, fokus: document.activeElement === n[9] };
    n[9].click(); return r;
  });
  sjekk('Sporing: pakke nummer ti blir stående med fokus når den velges fra en rolle', sent.synlig && sent.fokus, JSON.stringify(sent));
  await side.click('.spor-kol .knapp');
  sjekk('Sporing: åtte pakker vises først, og «Vis alle» viser resten', forst === 8 && await synlige() === 41, `${forst}`);

  // ---------- figurene på sidene for en tilgangspakke og en rolle ----------
  await side.evaluate(() => { location.hash = '#/pakke/a-ordning'; });
  await side.waitForSelector('.spor-pakke');
  const figP = await side.evaluate(() => {
    const s = document.querySelector('.spor'), svar = () => s.querySelector('.spor-svar').textContent, alle = svar();
    s.querySelector('[data-hl="subscribe"]').click();
    return { alle, valgt: svar(), paa: s.querySelectorAll('.spor-kol:last-child .spor-node:not(.av)').length, roller: s.querySelectorAll('.spor-kol-roller a[href*="rolle/"]').length, linjer: s.querySelectorAll('.spor-figur > svg path').length, brikker: document.querySelectorAll('#innhold .blokk ul.brikker').length };
  });
  sjekk('Figur på pakkesiden: roller, pakken og tjenester, og handlingen velger tjenester', /^10 roller .* 8 tjenester\.$/.test(figP.alle) && figP.valgt.includes(`i ${figP.paa} av 8 tjenester`) && figP.paa > 0 && figP.paa < 8 && figP.roller === 10 && figP.linjer === 18 && figP.brikker === 0, JSON.stringify(figP));
  await side.evaluate(() => { location.hash = '#/rolle/daglig-leder'; });
  await side.waitForSelector('.spor-rolle');
  const figR = await side.evaluate(() => {
    const s = document.querySelector('.spor'), n = [...s.querySelectorAll('button.spor-node')], inn = () => [...s.querySelectorAll('.spor-kol-inn a')].map((a) => a.getAttribute('href').split('/').slice(-2)[0]);
    const synlige = n.filter((x) => !x.hidden).length;
    s.querySelector('.spor-rolle > .spor-kol > .knapp').click();
    const fokus = document.activeElement === n[8];
    n[1].click();
    const omr = [inn().length, parseInt(n[1].querySelector('.spor-roller').textContent, 10), inn()[0]];
    n[n.length - 1].click();
    const dir = [inn().length, inn()[0]];
    s.querySelector('.spor-kol-inn .knapp').click();
    return { synlige, alle: n.filter((x) => !x.hidden).length, n: n.length, fokus, omr, dir, liste: document.activeElement.id };
  });
  sjekk('Figur på rollesiden: områdene, pakkene i det valgte og direkte tilgang', figR.synlige === 9 && figR.alle === figR.n && figR.fokus && figR.omr[0] === figR.omr[1] && figR.omr[2] === 'pakke' && figR.dir[0] === 8 && figR.dir[1] === 'tjeneste' && figR.liste === 'rd-t', JSON.stringify(figR));
  const ved = await side.evaluate(() => {
    const b = [...document.querySelectorAll('.spor-rolle button.spor-node:not([hidden])')].pop();
    b.click();
    const midt = (e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; }, inn = [...document.querySelectorAll('.spor-kol-inn .spor-node')];
    return { avvik: Math.round(Math.abs(midt(b) - midt(inn[(inn.length - 1) >> 1]))), rollen: Math.round(Math.abs(midt(b) - midt(document.querySelector('.spor-rolle .spor-maal')))), n: inn.length };
  });
  sjekk('Figur på rollesiden: rollen og den midterste av pakkene står rett ved siden av området som er valgt', ved.n > 0 && ved.avvik <= 1 && ved.rollen <= 1, JSON.stringify(ved));
  for (const [navn, start] of [['Last ned bilde', '\x89PNG'], ['Last ned PDF', '%PDF-1.4']]) {
    const [fil] = await Promise.all([side.waitForEvent('download'), side.getByRole('button', { name: navn }).click()]);
    const data = require('fs').readFileSync(await fil.path()), etter = await side.evaluate(() => [document.querySelectorAll('.spor-eksport, .spor-fil-tittel, .spor-til').length, document.querySelector('.spor-svg, .spor svg path') !== null]);
    sjekk(`Figur: «${navn}» gir en fil med det som er valgt, og figuren er som før etterpå`, data.toString('latin1', 0, start.length) === start && data.length > 20000 && /^navigatoren-figur-daglig-leder-/.test(fil.suggestedFilename()) && etter[0] === 0 && etter[1], JSON.stringify([fil.suggestedFilename(), data.length, etter]));
  }

  // ---------- Om-siden ----------
  await side.evaluate(() => { location.hash = '#/om/mangler'; });
  await side.waitForSelector('#om-mangler');
  sjekk('Om-siden: elleve kapitler med to figurer, uten tabeller, rollene som begrepsliste og kjente mangler som punktliste', await side.evaluate(() => document.querySelectorAll('.om-toc li').length === 11 && document.querySelectorAll('.om-seksjon').length === 11
    && !!document.querySelector('#om-sammenheng svg') && document.querySelector('#om-dataflyt').textContent.includes('ca. 10–20 kall')
    && !document.querySelector('.om-tekst table') && document.querySelectorAll('#om-roller .om-innhold > dl > dt').length === 9 && document.querySelectorAll('#om-mangler li').length > 2));
  for (const [bredde, klasse] of [[1280, 'bred'], [360, 'smal']]) {
    const for_ = side.viewportSize();
    await side.setViewportSize({ width: bredde, height: 900 });
    const f = await side.evaluate(() => { const v = [...document.querySelectorAll('.om-figur svg')].filter((x) => x.checkVisibility()), r = v[0].getBoundingClientRect(), s = document.querySelector('#om-sammenheng').getBoundingClientRect();
      return { klasse: v.map((x) => x.getAttribute('class')).join(), full: Math.abs(r.width - s.width) < 2, utenfor: [...v[0].querySelectorAll('text')].filter((t) => { const q = t.getBoundingClientRect(); return q.left < r.left || q.right > r.right; }).map((t) => t.textContent) }; });
    sjekk(`Om-siden: figuren «Slik henger dataene sammen» fyller bredden og viser all teksten (${bredde} px)`, f.klasse === klasse && f.full && !f.utenfor.length, JSON.stringify(f));
    await side.setViewportSize(for_);
  }
  // Rollenavnene fra dataene under «Roller og tilgangspakker» (som «Organisasjonsledd i offentlig sektor», en registrering i
  // Enhetsregisteret) er ikke sektorfilteret som ble fjernet: de (.om-rollenavn) tas ut før sjekken.
  sjekk('Om: punktene med pakker og roller har ikon i stedet for prikk', await side.evaluate(() => {
    const p = [...document.querySelectorAll('.om-tekst dd li:has(> a)')];
    return p.length > 30 && p.every((li) => li.querySelectorAll('.om-ik svg').length === 1 && getComputedStyle(li).display === 'flex');
  }));
  const omAlt = await side.evaluate(() => { const c = document.querySelector('.om-tekst').cloneNode(true); c.querySelectorAll('.om-rollenavn').forEach((e) => e.remove()); return c.textContent; });
  sjekk('Om-siden: ingen sektor', !/sektor|offentlig og privat|forslagsliste|navigator-sektor/i.test(omAlt),
    (omAlt.match(/.{0,40}(sektor|offentlig og privat|forslagsliste).{0,40}/i) || [''])[0]);

  // ---------- tilgangspakker og «roller»: hva som følger av hva, og hvem som kan dele ut ----------
  const sideTekst = async (h) => {
    await side.evaluate((x) => { location.hash = x; }, h);
    await side.waitForFunction((x) => adr() === x || adr().startsWith('#/pakke/'), h, { timeout: 5000 }).catch(() => {});
    await side.waitForSelector('#innhold:not([aria-busy]) .h1', { timeout: 15000 }).catch(() => {});
    await rolig(side);
    return side.evaluate(() => ({ hash: adr(), tekst: document.querySelector('#innhold').innerText.replace(/\s+/g, ' '),
      fakta: [...document.querySelectorAll('#innhold .fakta')].map((e) => e.innerText.replace(/\s+/g, ' ')).join(' | '),
      kart: !!document.querySelector('#innhold .til-kart a[href^="/figurer"]'), rapport: !!document.querySelector('#innhold .til-kart button, #innhold [data-rapport]'),
      smuler: [...document.querySelectorAll('#smuler li:not(:has(.smule-hjem))')].map((e) => e.textContent.trim()).join(' › '),
      hoyre: ((document.querySelector('#hoyre .etikett') || {}).textContent || '').trim() }));
  };
  let pt = await sideTekst('#/pakke/eksplisitt');
  sjekk('pakkeside Eksplisitt tjenestedelegering: kan ikke tildeles, og Hovedadministrator kan gi tjenestene som enkelttilganger (ikke «Kan deles ut av …»)',
    /og den kan ikke tildeles\./.test(pt.tekst) && /Den som har tilgangspakken Hovedadministrator, kan gi tjenestene i den som enkelttilganger\./.test(pt.tekst)
    && !/Kan deles ut av den som har tilgangspakken Hovedadministrator/.test(pt.tekst), pt.tekst.slice(0, 400));
  pt = await sideTekst('#/pakke/maskinporten-scopes-nuf');
  sjekk('pakkeside Maskinporten scopes - NUF: lover ikke at Tilgangsstyrer eller Hovedadministrator kan dele den ut, og viser til Kjente mangler',
    !/Tilgangsstyrer eller Hovedadministrator/.test(pt.tekst) && /står ikke blant tilgangspakkene den som har Hovedadministrator, kan gi videre/.test(pt.tekst) && /Kjente mangler/.test(pt.tekst), pt.tekst.slice(0, 400));
  pt = await sideTekst('#/pakke/forretningsforer-eiendom');
  sjekk('pakkeside Forretningsforer eiendom (kan ikke tildeles, ingen roller i dataene): viser til Kjente mangler, ingen «må deles ut»',
    /og den kan ikke tildeles\./.test(pt.tekst) && /Kjente mangler/.test(pt.tekst) && !/må deles ut|Kan deles ut av/.test(pt.tekst), pt.tekst.slice(0, 400));
  pt = await sideTekst('#/pakke/tilgangsstyrer');
  sjekk('pakkeside Tilgangsstyrer: kan deles ut av Hovedadministrator, og Altinn merker den som ikke delegerbar',
    /Kan deles ut av den som har tilgangspakken Hovedadministrator\. Altinn merker den som ikke delegerbar, så den kan ikke gis videre av andre\./.test(pt.tekst), pt.tekst.slice(0, 400));
  pt = await sideTekst('#/pakke/vergemal-kommune-helse-omsorg');
  sjekk('pakkeside for en vergemålspakke: faktaraden viser «Vergemålsområde 1», ikke «Roller 0»', /Vergemålsområde 1/.test(pt.fakta) && !/Roller/.test(pt.fakta), pt.fakta);
  pt = await sideTekst('#/pakke/konkursbo-lesetilgang');
  sjekk('pakkeside Konkursbo lesetilgang: nevner at Konkursbo administrator får den for hvert konkursbo', /Den som har fått rollen Konkursbo administrator av bostyreren, får også tilgangspakken for hvert konkursbo bostyreren har\./.test(pt.tekst), pt.tekst.slice(0, 400));
  pt = await sideTekst('#/pakke/hovedadministrator');
  sjekk('pakkeside Hovedadministrator: Konkursbo administrator nevnt, og Eksplisitt i lista merket «bare tjenestene, som enkelttilganger»',
    /Den som har fått rollen Konkursbo administrator/.test(pt.tekst) && /Eksplisitt tjenestedelegering Forhold ved virksomheten · bare tjenestene, som enkelttilganger/.test(pt.tekst), pt.tekst.slice(0, 300));
  pt = await sideTekst('#/rolle/selvregistrert');
  sjekk('rolleside Selvregistrert bruker: «Den som er selvregistrert bruker i Altinn, får …» (uten feil komma), «brukertypen», og Vis som figur',
    /Den som er selvregistrert bruker i Altinn, får automatisk direkte tilgang til \d+ tjenester i Altinn\./.test(pt.tekst) && !/En selvregistrert bruker,/.test(pt.tekst)
    && /Ingen tilgangspakker følger av brukertypen/.test(pt.tekst) && pt.kart && pt.hoyre === 'Om brukertypen', JSON.stringify(Object.assign({}, pt, { tekst: pt.tekst.slice(0, 300) })));
  for (const [h, smule, hoyre] of [['#/rolle/agent', 'Tekniske koblinger i Altinn', 'Om koblingen'], ['#/rolle/konsern-mor', 'Registreringer i Enhetsregisteret', 'Om registreringen'], ['#/rolle/dsb', 'Koder i reglene', 'Om koden']]) {
    pt = await sideTekst(h);
    sjekk(`${h}: brødsmula «${smule}» og «${hoyre}», uten «Vis som figur» og «Skriv ut og last ned»`, pt.smuler.startsWith(smule) && pt.hoyre === hoyre && !pt.kart && !/Skriv ut og last ned/.test(pt.tekst), JSON.stringify(Object.assign({}, pt, { tekst: pt.tekst.slice(0, 200) })));
  }
  pt = await sideTekst('#/rolle/observator');
  sjekk('rolleside for en ER-rolle uten tilgangspakker og tjenester: ingen «Vis som figur» (rollen står ikke i kartet), men rapporten', !pt.kart && /Skriv ut og last ned/.test(pt.tekst), JSON.stringify(Object.assign({}, pt, { tekst: pt.tekst.slice(0, 200) })));

  // ---------- sektor= etter andre ruter (gamle lenker): ryddes, og id-en tolkes riktig ----------
  for (const [inn, ut, tittel] of [['#/pakke/skoleleder?sektor=privat', '#/pakke/skoleleder', 'Skoleleder'], ['#/rolle/daglig-leder?sektor=offentlig', '#/rolle/daglig-leder', 'Daglig leder']]) {
    await side.evaluate((h) => { location.hash = h; }, inn);
    await side.waitForFunction((ut) => adr() === ut, ut, { timeout: 5000 }).catch(() => {});
    await side.waitForSelector('main h1', { timeout: 5000 }).catch(() => {});
    await rolig(side);
    const r = await side.evaluate(() => ({ hash: adr(), h1: (document.querySelector('main h1') || {}).textContent || '', api: performance.getEntriesByType('resource').some((e) => /sektor/i.test(decodeURIComponent(e.name))) }));
    sjekk(`sektor= ryddes etter ${inn.split('?')[0]} (hashchange), siden vises`, r.hash === ut && !r.api && r.h1.startsWith(tittel), JSON.stringify(r));
  }
  await side.goto(BASIS + '/#/pakke/skoleleder?sektor=privat');
  await side.waitForSelector('main h1', { timeout: 15000 });
  await rolig(side);
  const rLast = await side.evaluate(() => ({ hash: adr(), h1: document.querySelector('main h1').textContent, api: performance.getEntriesByType('resource').some((e) => /sektor/i.test(decodeURIComponent(e.name))) }));
  sjekk('sektor= ryddes etter #/pakke/… (ny lasting), pakken vises', rLast.hash === '#/pakke/skoleleder' && /Skoleleder/.test(rLast.h1) && !rLast.api, JSON.stringify(rLast));
  await side.goto(BASIS + '/#/datakart?nettverk=1');
  await side.waitForSelector('.kart-flate', { timeout: 15000 });
  await rolig(side);

  // ---------- enkelttilganger i kartet (Vis: Enkelttilganger) ----------
  await side.evaluate(() => { location.hash = '#/datakart?valgt=pakke:a-ordning&nettverk=1'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'a-ordning');
  await rolig(side);
  const ekB = () => side.evaluate(() => { const b = [...document.querySelectorAll('.kart-bryter')].find((x) => /Enkelttilganger/.test(x.textContent)); return b ? b.getAttribute('aria-pressed') : null; });
  const ringer = () => side.evaluate(() => [...document.querySelectorAll('.kart-svg path')].filter((p) => /--kobber/.test(p.getAttribute('style') || '') && p.getAttribute('stroke-width') === '14')
    .reduce((n, p) => n + ((p.getAttribute('d') || '').match(/M/g) || []).length, 0));
  sjekk('Vis: «Enkelttilganger» finnes og er av som standard (ingen ringer)', (await ekB()) === 'false' && (await ringer()) === 0 && !/vis=[a-z]*i/.test(await side.evaluate(() => adr())));
  await side.evaluate(() => [...document.querySelectorAll('.kart-bryter')].find((x) => /Enkelttilganger/.test(x.textContent)).click());
  await rolig(side);
  const ek = await side.evaluate(() => {
    const K = window.__datakart.K, svc = [...document.querySelectorAll('.kart-svg path')].filter((p) => (p.getAttribute('style') || '').includes('var(--ink)') && p.getAttribute('stroke-width') === '7');
    const tegnet = svc.reduce((n, p) => n + ((p.getAttribute('d') || '').match(/M/g) || []).length, 0);
    return { hash: adr(), note: document.querySelector('.kart-skuff-note').textContent, tegnet, enk: Array.from(K.EI).reduce((a, b) => a + b, 0) };
  });
  const nRing = await ringer();
  const m = /Enkelttilganger: (\d+) av (\d+) tegnede tjenester/.exec(ek.note) || [];
  sjekk('Vis: Enkelttilganger på gir ring rundt tjenester som kan delegeres enkeltvis, og antall i skuffen', (await ekB()) === 'true' && /vis=stp[a-z]*i/.test(ek.hash)
    && nRing > 0 && Number(m[1]) === nRing && Number(m[2]) === ek.tegnet && nRing <= ek.tegnet, `${nRing} ringer av ${ek.tegnet} tegnet; ${m[0] || ek.note.slice(0, 80)}`);
  sjekk('kartdata: 1 700 tjenester merket som enkelttilganger (s.i)', ek.enk === 1700, String(ek.enk));
  sjekk('tegnforklaringen har enkelttilgang', /Enkelttilgang: tjenesten kan delegeres enkeltvis/.test(await side.textContent('.kart-forklaring')));
  await bilde(side, '14-enkelttilganger-kart');
  await side.evaluate(() => { location.hash = '#/datakart?valgt=tjeneste:ske-innrapportering-amelding&vis=stpei&nettverk=1'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'ske-innrapportering-amelding');
  await rolig(side);
  const fk = await side.$$eval('.kart-fakta > div', (d) => d.map((x) => x.textContent));
  sjekk('valgt tjeneste: «Kan delegeres enkeltvis: Ja» i skuffen, og delt lenke beholder Vis', fk.some((x) => /Kan delegeres enkeltvisJa/.test(x)) && await side.evaluate(() => window.__datakart.K.state.V.i === true), fk.join(' | '));

  // ---------- enkelttilganger i listen ----------
  await side.evaluate(() => { location.hash = '#/'; });
  await side.waitForSelector('#innhold .forside');
  await rolig(side);
  const bl = await side.$$eval('#innhold .boks', (b) => b.map((x) => { x.scrollIntoView({ block: 'center' }); const r = x.getBoundingClientRect(), e = document.elementFromPoint(r.right - 20, r.bottom - 12); return (e && e.closest('a') || { getAttribute: () => '' }).getAttribute('href'); }).map((h) => adr(h)));
  sjekk('oversikten: hele boksen Virksomheter og Privatpersoner er en lenke til fullmaktsområdene i gruppen', bl.join() === '#/omrader?gruppe=virksomheter,#/omrader?gruppe=privatperson', bl.join());
  sjekk('oversikten: boksene viser områder, pakker og enkelttilganger', (await side.$$eval('#innhold .boks', (l) => l.map((b) => [...b.querySelectorAll('.smaa-tall div')].map((x) => x.querySelector('dt').textContent + (Number(x.querySelector('dd').textContent.replace(/\D/g, '')) > 0)).join()))).every((x) => x === 'Områdertrue,Pakkertrue,Enkelttilgangertrue'));
  sjekk('oversikten: boksene heter Virksomheter og Privatpersoner, med ikon', (await side.$$eval('#innhold .boks h3', (h) => h.map((x) => x.textContent + ':' + x.querySelectorAll('svg').length))).join(',') === 'Virksomheter:1,Privatpersoner:1');
  // ---------- forsiden: søk under overskriften, seks ruter, og figuren ved siden av tallene ----------
  const fs = await side.evaluate(() => {
    const synlig = (sel) => { const e = document.querySelector(sel); return !!e && e.checkVisibility(); };
    const sok = document.querySelector('.sok');
    const kanter = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)].join('-'); };
    return {
      venstre: !document.querySelector('#omrader, .omrader') && !synlig('#mm-knapp'), hoyre: synlig('#hoyre'), velger: [...document.querySelectorAll('.merke + .topp-velg [data-velg-for]')].map((k) => `${k.textContent}:${k.getAttribute('aria-pressed')}`).join(','), velgIkon: document.querySelectorAll('.topp-velg button > svg').length, velgForside: !!document.querySelector('.side [data-velg-for]'), toBredde: (() => { const r = [...document.querySelectorAll('#innhold .boks')].map((x) => x.getBoundingClientRect()); return r.length === 2 && Math.abs(r[0].top - r[1].top) < 1 && r[1].left >= r[0].right - 1; })(), utenTall: !document.querySelector('#nokkeltall, .nokkeltall'), hoyreMeny: !!document.querySelector('#innhold .forside-hoyre'), modus: document.body.classList.contains('forside-modus'),
      sokPlass: !!sok && sok.parentNode === document.querySelector('.forside-sok') && document.querySelectorAll('#sok-felt').length === 1,
      hoyreRekke: [...document.querySelector('.forside-hoyre').children].map((x) => x.className.split(' ')[0] || x.id).join(','),
      plass: document.querySelector('#sok-felt').placeholder, kanter: ['.filterlinje', 'nav.forside-snarveier', '.forside-kol'].map(kanter),
      venstreRekke: [...document.querySelector('.forside-kol > div').children].map((x) => x.className.split(' ')[0] || x.id).join(','),
      snarveier: [...document.querySelectorAll('nav.forside-snarveier a, nav.forside-snarveier button')].map((x) => [x.querySelector('.snarvei-navn').textContent, x.tagName === 'A' ? adr(x.getAttribute('href')) : x.hasAttribute('data-apne-omrader') && `knapp:${x.getAttribute('aria-controls')}:${x.getAttribute('aria-expanded')}`]),
      rekkefolge: [...document.querySelectorAll('.forside-topp, #forside-rest > *')].map((x) => x.className.split(' ')[0] || x.tagName.toLowerCase()).join(','),
      om0: [...document.querySelectorAll('.forside-om .snarvei-navn')].map((e) => e.textContent).join('|'), figur: !!document.querySelector('.tilgangsfigur'),
      om: !!document.querySelector('#innhold .forside-om a[href="/om"]'),
    };
  });
  sjekk('forsiden: ingen venstrekolonne eller menyknapp for fullmaktsområder (de har en egen rute), og tallene i innholdet', fs.modus && fs.venstre && !fs.hoyre && fs.hoyreMeny && fs.utenTall, JSON.stringify([fs.venstre, fs.hoyre, fs.hoyreMeny, fs.utenTall]));
  sjekk('toppfeltet: velgeren Virksomheter | Privatpersoner | Alle med ikoner etter navnet, ikke i innholdet, og de to boksene i bredden der', fs.velgIkon === 3 && !fs.velgForside && fs.velger === 'Virksomheter:false,Privatpersoner:false,Alle:true' && fs.toBredde, JSON.stringify([fs.velgIkon, fs.velgForside, fs.velger, fs.toBredde]));
  sjekk('forsiden: boksen med nyhetene og høyre kolonne slutter på samme høyde', await side.waitForSelector('#forside-tips section') && await side.evaluate(() => { const [a, b] = ['.nytt-boks', '.forside-om'].map((q) => document.querySelector(q).getBoundingClientRect().bottom); return Math.abs(a - b) < 1; }));
  sjekk('forsiden: «Siste endringer» og nyhetene er to bokser som følger rutene over, med lenkene på linje nederst', await side.evaluate(() => { const r = (q) => [...document.querySelectorAll(q)].map((e) => e.getBoundingClientRect()), a = r('nav.forside-snarveier .snarvei'), b = r('.nytt-boks .ogsa'), l = r('.nytt-boks .ogsa > p a'); return b.length === 2 && b.every((x, i) => Math.abs(x.left - a[i].left) < 1 && Math.abs(x.right - a[i].right) < 1) && Math.abs(l[0].top - l[1].top) < 1; }));
  sjekk('forsiden: nyhetene har dato, lenke og ingress uten merking, alle rader har ikon, og de to nyeste har plass til flere linjer', await side.evaluate(() => { const l = [...document.querySelectorAll('.forside-tips')]; return l.length > 0 && l.length <= 3 && [...document.querySelectorAll('.endr-dagen')].every((e) => e.querySelector(':scope > .rad-ik svg.kloss'))
    && l.every((e, i) => /^\d+\. [a-z]+$/.test(e.querySelector('strong').textContent) && /tips\//.test(e.querySelector('a').href) && !/\[\[|\*\*|\]\(/.test(e.textContent) && getComputedStyle(e.querySelector('.endr-under')).webkitLineClamp === (i < 2 ? '5' : '2')); }));
  {
    const n = await side.context().newPage();
    await n.goto(BASIS + '/'); await n.waitForSelector('.forside-tips');
    const lenke = n.locator('.forside-tips a').last(), sti = new URL(await lenke.evaluate((e) => e.href)).pathname, id = sti.split('/').pop();
    await lenke.click(); await n.waitForFunction((h) => document.activeElement.id === h, 'h-' + id);
    const r = await n.evaluate(() => [scrollY, document.querySelector('#innhold article h2').id, document.querySelectorAll('.tips-flere').length, document.querySelectorAll('#innhold article').length]);
    sjekk('nyhet fra forsiden: siden åpnes øverst, med innlegget først og de andre under «Flere innlegg»', r[0] === 0 && r[1] === 'h-' + id && r[2] === (r[3] > 1 ? 1 : 0), r.join());
    await n.close();
  }
  sjekk('forsiden: siste endringer og nyhetene står side om side i samme boks', await side.waitForSelector('#forside-tips section') && await side.evaluate(() => { const [a, b] = ['#forside-endr-t', '#forside-tips-t'].map((q) => document.querySelector(q).getBoundingClientRect()); return Math.abs(a.top - b.top) < 1 && b.left > a.right; }));
  sjekk('forsiden: innholdet går kant i kant med filterraden', new Set(fs.kanter).size === 1, fs.kanter.join(' '));
  sjekk('forsiden: rekkefølgen (søk, ruter, og endringene og nyhetene ved siden av tallene)', fs.rekkefolge === 'forside-topp,forside-snarveier,forside-kol' && fs.venstreRekke === 'nytt-boks' && fs.hoyreRekke === 'velg,forside-snarveier', [fs.rekkefolge, fs.venstreRekke, fs.hoyreRekke].join(' | '));
  sjekk('forsiden: søkefeltet står under overskriften med samme tekst som på de andre sidene', fs.sokPlass && fs.plass === 'Søk i pakker, tjenester, roller og eiere', JSON.stringify([fs.sokPlass, fs.plass]));
  sjekk('forsiden: snarveiene Fullmaktsområder (åpner menyen over områdene), Figurer, Enkelttilganger, Roller, Finn virksomhet og Din side', fs.snarveier.length === 6 && fs.snarveier[0][0] === 'Fullmaktsområder' && fs.snarveier[0][1] === 'knapp:mm-panel:false'
    && fs.snarveier[1].join(' ') === 'Figurer #/datakart' && fs.snarveier[2].join(' ') === 'Enkelttilganger #/enkelttilganger' && fs.snarveier[3].join(' ') === 'Roller #/rolleliste' && fs.snarveier[4].join(' ') === 'Finn virksomhet #/virksomhet' && fs.snarveier[5].join(' ') === 'Din side #/roller/min-side', JSON.stringify(fs.snarveier));
  sjekk('forsiden: «Slik fungerer tilgangsstyringen» og «Om tjenesten» i samme boks, og figuren er ikke i siden', fs.om0 === 'Slik fungerer tilgangsstyringen|Om tjenesten' && !fs.figur && fs.om, JSON.stringify([fs.om0, fs.figur, fs.om]));
  {
    // Toppfeltet og filterraden er like på forsiden og på de andre sidene, på bred og smal skjerm.
    const lk = await nettleser.newContext(), lp = await lk.newPage(), avvik = [];
    for (const w of [1440, 1100, 760, 390]) {
      const maal = {};
      await lp.setViewportSize({ width: w, height: 900 });
      for (const h of ['#/', '#/tjenester']) {
        await lp.goto(BASIS + '/' + h);
        await lp.waitForSelector(h === '#/' ? '#innhold .boks' : '#liste-innhold .rad', { state: 'attached' });
        await rolig(lp);
        // Søkefeltet står i innholdet på forsiden, så på smal skjerm er toppfeltet lavere der.
        maal[h] = await lp.evaluate((smal) => JSON.stringify([...(smal ? [] : ['.topp']), '.merke', '.verktoy', '.topp-velg'].map((s) => { const b = document.querySelector(s).getBoundingClientRect(); return [s, b.left, b.width, ...(smal ? [] : [b.top]), b.height].map((x) => typeof x === 'number' ? Math.round(x) : x); })), w < 900);
      }
      if (maal['#/'] !== maal['#/tjenester']) avvik.push(w + ' ' + maal['#/'] + ' / ' + maal['#/tjenester']);
    }
    sjekk('forsiden: samme toppfelt som de andre sidene (1440, 1100, 760 og 390 px)', avvik.length === 0, avvik.join('; '));
    await lk.close();
  }
  // ---------- figuren på forsiden: tre spørsmål, og veien fra registeret og fra tilgangsstyreren i to rader ----------
  const figurSjekk = (pg) => pg.evaluate(() => {
    const f = document.querySelector('.tf-dialog .tilgangsfigur'), r = (e) => e.getBoundingClientRect(), fr = r(f);
    const syn = (s) => [...f.querySelectorAll(s)].filter((e) => e.checkVisibility());
    return {
      sp: syn('.tf-sp').map((h) => ({ t: h.textContent, tag: h.tagName, x: Math.round(r(h).left), y: Math.round(r(h).top) })),
      navn: syn('.tf-navn').map((e) => e.textContent), ikoner: syn('.tf-ik').length, x: ['.tf-giver', '.tf-hva', '.tf-res'].map((s) => syn(s).map((e) => Math.round(r(e).left))),
      lenker: syn('.tf-rute a, .tf-rute button').map((a) => [a.textContent.trim(), a.matches('button') ? 'meny:' + a.getAttribute('aria-controls') + ':' + a.getAttribute('aria-expanded') : adr(a.getAttribute('href'))].join(' > ')),
      piler: syn('.tf-pil').length, pilerSkjult: [...f.querySelectorAll('.tf-pil, .tf-ik')].every((e) => e.getAttribute('aria-hidden') === 'true'),
      flyt: syn('.tf-flyt li').map((l) => l.textContent),
      ut: syn('.tf-rute *').filter((e) => r(e).right > fr.right + 1 || r(e).left < fr.left - 1).length, rull: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  {
    await apneFigur(side);
    const f = await figurSjekk(side);
    sjekk('figuren: tre spørsmål som overskrifter i én rad og innholdet under, venstre mot høyre', f.sp.map((x) => x.t).join('|') === 'Hvem gir?|Hva gis?|Hva gir det?' && f.sp.every((x) => x.tag === 'H3' && x.y === f.sp[0].y)
      && f.x.every((k) => k.length === 2) && Math.max(...f.x[0]) < Math.min(...f.x[1]) && Math.max(...f.x[1]) < Math.min(...f.x[2]), JSON.stringify([f.sp, f.x]));
    sjekk('figuren: Enhetsregisteret og Tilgangsstyrer i hver sin rad, med seks ikoner og fem piler', f.navn.join('|') === 'Enhetsregisteret|Tilgangsstyrer|Tilgangspakke|Enkelttilgang|Flere tjenester|Én tjeneste' && f.ikoner === 6 && f.piler === 5, JSON.stringify(f));
    sjekk('figuren: lenker til tilgangsstyreren, tilgangspakkene og enkelttilgangene', f.lenker.join('|') === 'Tilgangsstyrer > #/pakke/tilgangsstyrer|Tilgangspakke > #/pakker|Enkelttilgang > #/enkelttilganger', JSON.stringify(f.lenker));
    sjekk('figuren: piler og ikoner er pynt (aria-hidden), og det pilene sier, står som tekst for skjermlesere', f.pilerSkjult && f.flyt.join('|') === 'Tilgangspakker følger automatisk|Gir en hel tilgangspakke|Gir én enkelttilgang direkte', JSON.stringify(f.flyt));
    const v = await side.evaluate(() => { const d = document.querySelector('.tf-dialog'), r = d.querySelector('.tf-dialog-rull'); return [d.getBoundingClientRect().width / innerWidth, r.scrollWidth - r.clientWidth, r.scrollHeight - r.clientHeight]; });
    sjekk('figuren: vinduet er stort, og ingenting går ut over figuren eller må rulles', v[0] > 0.75 && v[1] <= 0 && v[2] <= 0 && f.ut === 0 && f.rull <= 0, JSON.stringify([v, f.ut, f.rull]));
    const brudd = await tilgjengelighet(side);
    sjekk('tilgjengelighet: figuren i vinduet', brudd.length === 0, beskrivBrudd(brudd));
  }
  {
    // Uten venstremeny, med høyremenyen ved siden av: tre kolonner ved 1 024, 1 100 og 1 140 px (litt mindre skrift når figuren er 500–640 px bred).
    // Med «Data for: Privatperson»: egen tekst.
    const fk2 = await nettleser.newContext({ viewport: { width: 1100, height: 900 } });
    const f2 = await fk2.newPage();
    let ut2 = 0;
    const stablet = async (b) => { await f2.setViewportSize({ width: b, height: 900 }); await f2.waitForTimeout(150); return f2.evaluate(() => getComputedStyle(document.querySelector('.tf-dialog .tf-rute')).display === 'block'); };
    const utenfor = () => f2.evaluate(() => { const f = document.querySelector('.tf-dialog .tilgangsfigur'), fr = f.getBoundingClientRect(); return [...f.querySelectorAll('.tf-rute *')].filter((e) => e.checkVisibility() && (e.getBoundingClientRect().right > fr.right + 1)).length; });
    await f2.goto(BASIS + '/#/');
    await apneFigur(f2);
    const b = {};
    for (const w of [1024, 1100, 1140, 1440, 800]) { b[w] = await stablet(w); ut2 += await utenfor(); }
    sjekk('figuren: tre kolonner ved 1 024, 1 100, 1 140 og 1 440 px (med høyremenyen) og 800 px, og ingenting går utenfor', !b[1024] && !b[1100] && !b[1140] && !b[1440] && !b[800] && ut2 === 0, JSON.stringify(b) + ' ' + ut2);
    await lukkFigur(f2);
    await dataFor(f2, 'person');
    await f2.waitForFunction(() => /privatperson/.test(document.querySelector('.forside-topp p').textContent));
    await apneFigur(f2);
    await f2.waitForSelector('.tf-dialog a[href="/pakke/innbygger-tilgangsstyring-privatperson"]');
    const fpg = await f2.evaluate(() => { const f = document.querySelector('.tf-dialog .tilgangsfigur'), r = f.getBoundingClientRect(); return [f.textContent, [...f.querySelectorAll('.tf-rute *')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > r.right + 1).length]; });
    sjekk('figuren: med «Data for: Privatperson» er teksten for privatperson, uten merknad, og ingenting går utenfor', /Folkeregisteret ?Rolle knyttet til en privatperson/.test(fpg[0]) && !/Enhetsregisteret|gjelder virksomheter/.test(fpg[0]) && fpg[1] === 0, JSON.stringify(fpg[1]));
    await lukkFigur(f2);
    await dataFor(f2, 'alle');
    await fk2.close();
  }
  await bilde(side, '01b-forside-figur');
  await lukkFigur(side);
  await side.fill('#sok-felt', 'lønn');
  await side.waitForSelector('#sok-panel:not([hidden]) .sok-treff');
  sjekk('forsiden: søkefeltet gir forslag under feltet', await side.evaluate(() => !!document.querySelector('#sok-panel').closest('.forside-sok')));
  await side.keyboard.press('Escape');
  await side.fill('#sok-felt', 'lønn');
  await side.waitForSelector('#sok-panel:not([hidden]) .sok-treff');
  await side.press('#sok-felt', 'Enter');
  // Vent til forsiden faktisk er byttet ut: rett etter adresseendringen står forsidens overskrift ennå i innholdet.
  await side.waitForFunction(() => decodeURIComponent(adr()) === '#/sok/lønn' && document.querySelector('#innhold .h1') && !document.querySelector('#innhold .forside') && !document.querySelector('#innhold[aria-busy]'));
  const etterSok = await side.evaluate(() => ({ topp: !!document.querySelector('.topp-indre > .sok #sok-felt'), venstre: document.querySelector('#mm-knapp').checkVisibility(), tall: !document.querySelector('#nokkeltall'), modus: document.body.classList.contains('forside-modus') }));
  sjekk('forsiden: Enter i søkefeltet viser alle treff, og feltet står i toppfeltet igjen', etterSok.topp && etterSok.venstre && etterSok.tall && !etterSok.modus, JSON.stringify(etterSok));
  await side.goBack(); await side.waitForSelector('.forside-sok #sok-felt');
  await side.fill('#sok-felt', 'l'); await side.click('[data-sok]');
  const kort = await side.evaluate(() => document.activeElement.id === 'sok-felt' && !!document.querySelector('.forside'));
  await side.fill('#sok-felt', 'lønn'); await side.click('[data-sok]');
  sjekk('forsiden: «Søk» viser alle treff, og med for kort tekst går fokus til feltet', kort && await side.waitForFunction(() => decodeURIComponent(adr()) === '#/sok/lønn' && !document.querySelector('#innhold .forside')).then(() => true, () => false));
  // «Data for» gjelder også søket: linjen «Viser bare treff for virksomheter · Vis alle» over treffene i søkelisten og på #/sok
  for (const [bredde, enhet] of [[1440, {}], [320, { hasTouch: true, isMobile: true }]]) {
    const uk = await nettleser.newContext({ viewport: { width: bredde, height: 800 }, ...enhet });
    const u = await uk.newPage();
    u.on('pageerror', (e) => konsoll.push('pageerror (søk med utvalg): ' + e.message));
    const kall = [];
    u.on('request', (r) => { if (/\/api\/sok\?/.test(r.url())) kall.push(new URL(r.url()).searchParams.get('for')); });
    const liste = () => u.evaluate(() => ({ apen: !document.querySelector('#sok-panel').hidden, linje: document.querySelector('#sok-utvalg').textContent, status: document.querySelector('#sok-status').textContent,
      navn: [...document.querySelectorAll('#sok-liste [role=option]')].map((x) => x.textContent), fokus: document.activeElement.id || document.activeElement.textContent }));
    // svaret kan ligge i nettleserens hurtiglager, så det ventes på statusmeldingen, ikke på nettet
    const sok = async (q) => { await u.fill('#sok-felt', ''); await u.evaluate(() => { document.querySelector('#sok-status').textContent = ''; }); await u.fill('#sok-felt', q); await u.waitForFunction(() => document.querySelector('#sok-status').textContent && !document.querySelector('#sok-panel').hidden); return liste(); };
    await u.goto(BASIS + '/#/');
    await u.evaluate(() => { localStorage.setItem('navigator-for', 'virksomhet'); });
    await u.reload();
    await u.waitForSelector('#innhold:not([aria-busy]) .forside-sok .sok');
    const v = await sok('privatperson');
    sjekk(`søk med utvalg (${bredde} px): søket sender for=virksomhet, og linjen står i listen og i statusmeldingen`, kall.at(-1) === 'virksomhet' && v.linje === 'Viser bare treff for virksomheter · Vis alle' && / Viser bare treff for virksomheter\.$/.test(v.status), JSON.stringify([kall, v.linje, v.status]));
    const maal = await u.evaluate(() => { const b = document.querySelector('#sok-utvalg [data-for-alle]').getBoundingClientRect(); return { b: b.width, h: b.height, vannrett: document.documentElement.scrollWidth > innerWidth }; });
    sjekk(`søk med utvalg (${bredde} px): «Vis alle» er stor nok å treffe, og siden ruller ikke vannrett`, maal.h >= (enhet.hasTouch ? 44 : 24) && maal.b >= (enhet.hasTouch ? 44 : 24) && !maal.vannrett, JSON.stringify(maal));
    const brudd = await tilgjengelighet(u);
    sjekk(`søk med utvalg (${bredde} px): tilgjengelighet i søkelisten`, brudd.length === 0, beskrivBrudd(brudd));
    if (BILDER) await u.screenshot({ path: path.join(BILDER, `22-sok-utvalg-${bredde}.png`) });
    await u.focus('#sok-felt');
    await u.keyboard.press('Tab');
    const tab = await liste();
    await u.keyboard.press('Escape');
    const esc = await liste();
    sjekk(`søk med utvalg (${bredde} px): Tab fra feltet går til «Vis alle» mens listen er åpen, og Escape lukker og gir fokus til feltet`, tab.apen && tab.fokus === 'Vis alle' && !esc.apen && esc.fokus === 'sok-felt', JSON.stringify([tab.fokus, tab.apen, esc.fokus, esc.apen]));
    await sok('privatperson');
    await u.focus('#sok-utvalg [data-for-alle]');
    const s2 = u.waitForResponse((r) => /\/api\/sok\?/.test(r.url()));
    await u.keyboard.press('Enter');
    await s2;
    await u.waitForFunction(() => !document.querySelector('#sok-utvalg').textContent && !document.querySelector('#sok-panel').hidden);
    const alle = await liste();
    sjekk(`søk med utvalg (${bredde} px): «Vis alle» søker på nytt uten utvalg, linjen er borte, listen er åpen og feltet har fokus`, kall.at(-1) === null && alle.fokus === 'sok-felt' && alle.navn.length > v.navn.length && !/Viser bare/.test(alle.status), JSON.stringify([kall.at(-1), alle.fokus, v.navn.length, alle.navn.length]));
    await dataFor(u, 'person');
    const p = await sok('daglig leder');
    sjekk(`søk med utvalg (${bredde} px): Privatperson gir «privatpersoner», uten rollen Daglig leder`, p.linje === 'Viser bare treff for privatpersoner · Vis alle' && !p.navn.some((n) => /^Daglig leder/.test(n.trim())), JSON.stringify(p));
    await u.keyboard.press('Escape'); // forslagslisten ligger over siden til den lukkes
    await u.evaluate(() => { location.hash = '#/sok/skatt'; });
    await u.waitForSelector('#innhold .sok-utvalg');
    const side1 = await u.textContent('#innhold .sok-utvalg');
    if (BILDER) await u.screenshot({ path: path.join(BILDER, `23-sokeside-utvalg-${bredde}.png`) });
    await u.click('#innhold .sok-utvalg [data-for-alle]');
    await u.waitForFunction(() => document.querySelector('#innhold .h1') && !document.querySelector('#innhold .sok-utvalg'));
    sjekk(`søk med utvalg (${bredde} px): alle treff (#/sok) har samme linje, og «Vis alle» tar den bort`, side1 === 'Viser bare treff for privatpersoner · Vis alle');
    // søket i nettverkskartet (skjult bak nettverk=1) følger det samme utvalget
    await u.evaluate(() => { location.hash = '#/datakart?nettverk=1'; });
    await u.waitForSelector('#kart-rot svg');
    await u.fill('#sok-felt', 'daglig leder');
    await u.waitForSelector('#kart-sok .kart-treff-b');
    const kAlle = await u.evaluate(() => [...document.querySelectorAll('#kart-sok button')].map((x) => x.textContent));
    await dataFor(u, 'person');
    await u.fill('#sok-felt', 'privatperson');
    await u.waitForSelector('#kart-sok .sok-utvalg');
    const kPerson = await u.evaluate(() => document.querySelector('#kart-sok .sok-utvalg').textContent);
    await u.fill('#sok-felt', 'daglig leder');
    await u.waitForTimeout(400);
    const kLeder = await u.evaluate(() => [...document.querySelectorAll('#kart-sok .kart-treff-b')].map((x) => x.textContent));
    sjekk(`søk med utvalg (${bredde} px): nettverkskartets søk har linjen og tar ut roller utenfor utvalget`, kAlle.some((n) => /Daglig leder/.test(n)) && kPerson === 'Viser bare treff for privatpersoner · Vis alle' && !kLeder.some((n) => /^Daglig leder/.test(n.trim())), JSON.stringify([kAlle.slice(0, 3), kPerson, kLeder.slice(0, 3)]));
    await uk.close();
  }
  await side.fill('#sok-felt', '');
  await side.evaluate(() => { location.hash = '#/'; });
  await side.waitForSelector('#innhold .forside');
  await rolig(side);
  const alleBokser = await side.$$eval('#innhold .boks', (l) => l.map((b) => b.textContent.replace(/\s+/g, ' ')).join('|'));
  await dataFor(side, 'virksomhet');
  await rolig(side);
  const boksene = () => side.$$eval('#innhold .boks', (l) => l.map((b) => b.textContent.replace(/\s+/g, ' ')).join('|'));
  const kunVirk = await boksene();
  sjekk('forsiden: begge boksene vises med de samme tallene når «Data for» er Virksomheter, og søkefeltet blir stående', await side.isVisible('.forside-sok > .sok') && kunVirk === alleBokser && kunVirk.split('|').length === 2, kunVirk + ' / ' + alleBokser);
  await side.click('#innhold .boks a[data-gruppe="person"]');
  await side.waitForFunction(() => /Privatpersoner/.test((document.querySelector('#innhold .h1') || {}).textContent) && !document.querySelector('#innhold[aria-busy]'));
  sjekk('forsiden: boksen Privatpersoner åpner områdene for privatpersoner, og «Data for» følger med', await side.evaluate(() => localStorage.getItem('navigator-for') === 'person' && document.querySelector('[data-velg-for="person"]').getAttribute('aria-pressed') === 'true' && document.querySelectorAll('#innhold a[href*="omrade/"]').length > 0));
  await side.evaluate(() => { location.hash = '#/'; });
  await side.waitForSelector('#innhold .forside');
  await dataFor(side, 'virksomhet');
  // velgeren i toppfeltet: samme valg som «Data for» i Innstillinger, med egne tekster, figureksempler og eksempler for privatperson
  await side.focus('[data-velg-for="person"]');
  await side.keyboard.press('Enter');
  await side.waitForFunction(() => /privatperson/.test((document.querySelector('.forside-topp p') || {}).textContent) && document.querySelectorAll('nav.forside-snarveier .snarvei').length === 5);
  await rolig(side);
  const fp = await side.evaluate(() => ({ fokus: document.activeElement.dataset.velgFor, trykket: document.querySelector('[data-velg-for][aria-pressed="true"]').dataset.velgFor, innst: document.querySelector('#innst-panel input[name="for"]:checked').value, lagret: localStorage.getItem('navigator-for'),
    tekst: document.querySelector('.forside-topp p').textContent, ruter: document.querySelectorAll('nav.forside-snarveier .snarvei').length, hel: Math.abs(document.querySelector('nav.forside-snarveier').getBoundingClientRect().right - document.querySelector('nav.forside-snarveier .snarvei:last-child').getBoundingClientRect().right) < 1,
  }));
  await apneFigur(side);
  fp.figur = await side.evaluate(() => [...document.querySelectorAll('.tilgangsfigur a')].map((a) => adr(a.getAttribute('href'))));
  await lukkFigur(side);
  sjekk('forsiden: velgeren Privatpersoner setter «Data for», beholder fokus, bytter tekst og viser fem ruter uten hull', fp.fokus === 'person' && fp.trykket === 'person' && fp.innst === 'person' && fp.lagret === 'person' && fp.ruter === 5 && fp.hel && !/virksomhet/i.test(fp.tekst) && /privatperson/.test(fp.tekst), JSON.stringify(fp));
  sjekk('forsiden for privatperson: figuren viser bare til innhold for privatperson', fp.figur.includes('#/pakke/innbygger-tilgangsstyring-privatperson') && !fp.figur.some((h) => /daglig-leder|tilgangsstyrer$|ansettelsesforhold/.test(h)), JSON.stringify(fp.figur));
  for (const h of [...new Set(fp.figur)].filter((x) => /^#\/(pakke|tjeneste|rolle|eier)\//.test(x))) {
    const [, type, id] = /^#\/(\w+)\/(.+)$/.exec(h);
    const sv = await side.evaluate(async (u) => { const r = await fetch(u); return r.ok; }, `api/${type}/${id}?for=person`);
    sjekk(`forsiden for privatperson: ${h} finnes`, sv);
  }
  await side.click('[data-velg-for="alle"]');
  sjekk('forsiden: menyen «Utforsk | Figurer | …» vises ikke, og raden har ingen høyde (rutene er menyen)', await side.isHidden('.visning') && await side.evaluate(() => document.querySelector('.filterlinje').getBoundingClientRect().height === 0));
  const vm = await side.evaluate(async () => {
    document.body.classList.remove('forside-modus'); // på de andre sidene er den valgte fylt
    const gm = document.documentElement.dataset.tema, ut = {};
    const L = (f) => { const [r, g, b] = f.match(/[\d.]+/g).map((x) => { x /= 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
    const R = (a, b) => (Math.max(L(a), L(b)) + .05) / (Math.min(L(a), L(b)) + .05);
    for (const t of ['petrol', 'kontrollrom', 'kartotek', 'raster']) {
      document.documentElement.dataset.tema = t; await new Promise((r) => setTimeout(r, 400));
      const v = getComputedStyle(document.querySelector('.visning-valg[aria-current]')), topp = getComputedStyle(document.querySelector('.velg-for [aria-pressed="true"]'));
      ut[t] = [R(v.color, v.backgroundColor), R(v.backgroundColor, getComputedStyle(document.querySelector('.visning')).backgroundColor), R(topp.color, topp.backgroundColor)].map((x) => +x.toFixed(1));
    }
    document.documentElement.dataset.tema = gm;
    document.body.classList.add('forside-modus');
    return { ut, ramme: getComputedStyle(document.querySelector('.velg-for')).borderTopColor };
  });
  sjekk('velgerne: toppen har ingen ramme, og det valgte har nok kontrast i alle tema (tekst 4,5:1, flate 3:1)', vm.ramme === 'rgba(0, 0, 0, 0)' && Object.values(vm.ut).every(([a, b, c]) => a >= 4.5 && b >= 3 && c >= 4.5), JSON.stringify(vm));
  {
    const kp = await side.context().newPage();
    await kp.setViewportSize({ width: 1280, height: 750 });
    await kp.goto(BASIS + '/pakke/a-ordning'); await kp.waitForSelector('#innhold .rad'); await kp.waitForSelector('#hoyre .k-inn');
    await kp.evaluate(() => { const k = document.querySelector('#samtykke'); if (k) k.remove(); });
    const les = () => kp.evaluate(() => { const h = document.querySelector('#hoyre'), r = h.getBoundingClientRect(), v = document.querySelector('.visning').getBoundingClientRect(); return { topp: Math.round(r.top), rull: getComputedStyle(h).overflowY, kant: Math.round(r.right - v.right), y: Math.round(scrollY), bunn: Math.round(r.bottom + scrollY) <= document.documentElement.scrollHeight }; });
    const tittel = await kp.textContent('#hoyre .panel-tittel');
    await kp.locator('#innhold .rad').last().click();
    await kp.waitForFunction((t) => { const e = document.querySelector('#hoyre .panel-tittel'); return e && e.textContent !== t; }, tittel); await kp.waitForTimeout(200);
    const k1 = await les();
    { // museklikk på stedet: kp.click() ruller selv siden når det må prøve på nytt
      const r = await kp.locator('#hoyre [data-kort="alle"]').first().boundingBox();
      await kp.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
    }
    await kp.waitForSelector('#hoyre .alle-data'); await kp.waitForTimeout(200);
    const k2 = await les();
    sjekk('høyre kolonne: ruller med siden uten eget rullefelt, på linje med toppen, og kortet starter øverst i vinduet når en tjeneste langt nede velges, også etter «Alle data»',
      [k1, k2].every((k) => k.topp === 16 && k.rull === 'visible' && k.kant === 0 && k.y > 100 && k.bunn) && k1.y === k2.y, JSON.stringify([k1, k2]));
    await kp.evaluate(() => localStorage.removeItem('navigator-kort')); await kp.close();
  }
  await side.waitForFunction(() => document.querySelectorAll('nav.forside-snarveier .snarvei').length === 6);
  await rolig(side);
  await side.click('.forside-snarveier a[href="/enkelttilganger"]');
  await side.waitForSelector('#enk-liste .enk-gruppe');
  await rolig(side);
  const el = await side.evaluate(() => ({ h1: document.querySelector('#innhold .h1').textContent, status: document.querySelector('#enk-status').textContent,
    grupper: document.querySelectorAll('#enk-liste .enk-gruppe').length, rader: document.querySelectorAll('#enk-liste .rad').length,
    ikke: document.querySelectorAll('#enk-liste .merkelapp.ikke-enkeltvis').length, foran: document.querySelectorAll('#enk-liste .rad > .rad-ik-e:first-child').length, etter: document.querySelectorAll('#enk-liste .enk-ikon').length,
    smule: document.querySelector('#smuler').textContent }));
  sjekk('#/enkelttilganger: 1 700 tjenester gruppert per tjenesteeier, bare enkeltvis, med «E» foran navnet', el.h1 === 'Enkelttilganger' && el.rader === 1700 && el.ikke === 0 && el.foran === 1700 && el.etter === 0 && el.grupper > 50
    && el.status === '1\u00a0700 tjenester hos ' + el.grupper + ' tjenesteeiere', JSON.stringify(el));
  sjekk('#/enkelttilganger: brødsmulene', /Enkelttilganger/.test(el.smule));
  await bilde(side, '15-enkelttilganger-liste');
  { // funnene i WCAG-gjennomgangen 26.12.2026
    const w = await (await nettleser.newContext({ viewport: { width: 1300, height: 900 } })).newPage();
    const til = async (h) => { await w.goto(BASIS + '/' + h); await w.reload(); await rolig(w); };
    await til('#/datakart');
    await w.waitForSelector('.kart-g-gruppe');
    const uten = await w.evaluate(() => { document.querySelectorAll('.kart-g-boks').forEach((b) => b.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))); return [...document.querySelectorAll('.kart-g-navn[data-boble]')].filter((n) => !n.textContent.includes('…')).length; });
    await w.addStyleTag({ content: '*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}' });
    const b1 = await w.evaluate(() => { const l = [...document.querySelectorAll('.kart-g-boks')].filter((b) => [...b.querySelectorAll('.kart-g-linje')].some((x) => x.scrollWidth > x.clientWidth));
      l.forEach((b) => b.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))); return [l.length, l.filter((b) => b.querySelector('.kart-g-navn').dataset.boble && b.matches('[data-boble-rad]')).length]; });
    sjekk('WCAG 1.4.12: navn som kuttes i Datakart ved stor tekstavstand, vises helt i boblen (ingen boble når alt får plass)', uten === 0 && b1[0] > 0 && b1[0] === b1[1], JSON.stringify([uten, b1]));
    await til('#/pakke/tilgangsstyring-enkeltinstanser');
    await w.waitForSelector('#hoyre .k-ogsa .hvor');
    const piler = [];
    for (const width of [1440, 1100, 390, 320]) { await w.setViewportSize({ width, height: 900 }); piler.push(await w.evaluate(() => { const l = [...document.querySelectorAll('#hoyre .k-ogsa li:not([hidden]) .k-rad')]; return [l.length, l.filter((e) => { const r = e.getBoundingClientRect(), i = e.querySelector('.ikon-boks').getBoundingClientRect(); return Math.abs(r.right - i.right - 6) > 1 || [...e.children].some((c) => { const q = c.getBoundingClientRect(); return !c.matches('.ikon-boks') && q.right > i.left && q.bottom > i.top && q.top < i.bottom; }); }).length]; })); }
    sjekk('«Gis også av»: pilen står til høyre på alle rader, uten å dekke teksten', piler.every(([n, feil]) => n > 0 && !feil), JSON.stringify(piler));
    await til('#/pakke/lonn');
    await w.waitForSelector('#hoyre .k-ogsa .hvor');
    await w.addStyleTag({ content: '*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}' });
    const omr = [];
    for (const width of [1440, 1100, 390, 320]) { await w.setViewportSize({ width, height: 900 }); omr.push(await w.evaluate(() => { const l = [...document.querySelectorAll('#hoyre .k-ogsa li:not([hidden]) .hvor')]; return [l.length, l.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth).length]; })); }
    await w.setViewportSize({ width: 1300, height: 900 });
    sjekk('WCAG 1.4.12: området i «Gis også av» vises helt ved stor tekstavstand', omr.every(([n, kuttet]) => n > 0 && !kuttet), JSON.stringify(omr));
    await til('#/datakart?visning=archimate&utsnitt=pakke:a-ordning');
    await w.waitForSelector('svg a.am-lenke[href*="rolle:"]');
    await w.evaluate(() => document.querySelector('svg a.am-lenke[href*="rolle:"]').focus());
    await w.keyboard.press('Enter');
    await w.waitForFunction(() => document.activeElement.id === 'ov-am-t', null, { timeout: 5000 }).catch(() => {});
    sjekk('WCAG 2.4.3: et nytt utsnitt i ArchiMate gir fokus til overskriften', await w.evaluate(() => document.activeElement.id === 'ov-am-t'));
    await til('#/datakart?visning=eiere');
    const b2 = await w.evaluate(() => [...document.querySelectorAll('tbody .ov-stolpe')].filter((s) => s.querySelector('.ov-stolpe-fl').offsetWidth > 1).every((s) => /\d/.test(s.querySelector('.ov-stolpe-del')?.textContent)));
    await w.fill('#ov-visfor', 'skatt');
    const b3 = await w.waitForFunction(() => /^\d+ forslag$/.test(document.querySelector('#melding').textContent), null, { timeout: 3000 }).then(() => true, () => false);
    sjekk('WCAG 1.4.1 og 4.1.3: delen «via flere pakker» står som tall, og «Vis for» melder antall forslag', b2 && b3, JSON.stringify([b2, b3]));
    const h2 = [];
    for (const r of ['#/tjeneste/minid-i-skolen', '#/rolle/daglig-leder', '#/enkelttilganger', '#/pakker']) { await til(r); await w.waitForSelector('#hoyre .panel-tittel'); h2.push(await w.evaluate(() => document.querySelector('#hoyre .panel-tittel').tagName)); }
    sjekk('WCAG 1.3.1: tittelen i høyrepanelet er alltid en h2', h2.every((x) => x === 'H2'), h2.join());
    await til('#/');
    await w.waitForSelector('button.snarvei');
    await w.click('button.snarvei');
    const b4 = await w.evaluate(() => [...document.querySelectorAll('[aria-controls="mm-panel"]')].map((k) => k.getAttribute('aria-expanded')));
    sjekk('WCAG 4.1.2: alle knappene til områdemenyen sier det samme om den er åpen', b4.length > 1 && b4.every((x) => x === 'true'), b4.join());
    await w.keyboard.press('Escape');
    const tema = async () => w.evaluate(() => document.documentElement.dataset.tema), bryt = () => w.evaluate(() => document.querySelector('#tilgjengelig-bryter').click());
    await w.evaluate(() => document.querySelector('#innst-panel input[name="tema"][value="kartotek"]').click());
    const t = []; for (let i = 0; i < 2; i++) { await bryt(); t.push(await tema()); }
    sjekk('«Ekstra tilgjengelig visning» velger Høy kontrast, og temaet fra før kommer tilbake når den slås av', t.join() === 'raster,kartotek', t.join());
    await w.context().close();
  }
  await side.fill('#enk-q', 'a-melding');
  await side.waitForFunction(() => /a-melding|q=a-melding/i.test(adr()) && document.querySelectorAll('#enk-liste .rad').length < 100);
  const sok = await side.evaluate(() => ({ hash: adr(), rader: [...document.querySelectorAll('#enk-liste .rad')].map((r) => adr(r.getAttribute('href'))), apne: [...document.querySelectorAll('#enk-liste details')].every((d) => d.open) }));
  sjekk('#/enkelttilganger: søk filtrerer, åpner gruppene og står i adressen', sok.hash === '#/enkelttilganger?q=a-melding' && sok.rader.includes('#/tjeneste/ske-innrapportering-amelding') && sok.apne, JSON.stringify(sok).slice(0, 200));
  await side.fill('#enk-q', '');
  await side.selectOption('#enk-vis', '0');
  await side.waitForFunction(() => adr() === '#/enkelttilganger?vis=0');
  const n0 = await side.evaluate(() => [document.querySelectorAll('#enk-liste .rad').length, document.querySelectorAll('#enk-liste .e-svg').length]);
  sjekk('#/enkelttilganger: filteret «Kan ikke delegeres enkeltvis» gir 286', n0[0] === 286 && n0[1] === 0, n0.join('/'));
  await side.selectOption('#enk-vis', '1');
  await side.selectOption('#enk-eier', 'skatteetaten');
  await side.waitForFunction(() => adr() === '#/enkelttilganger?eier=skatteetaten');
  const nS = await side.evaluate(() => [document.querySelectorAll('#enk-liste .enk-gruppe').length, document.querySelector('#enk-liste .enk-gruppe h2').textContent]);
  sjekk('#/enkelttilganger: filter på tjenesteeier', nS[0] === 1 && nS[1] === 'Skatteetaten', nS.join(' '));
  await side.reload();
  await side.waitForSelector('#enk-liste .enk-gruppe');
  sjekk('#/enkelttilganger: filteret i adressen gjenopprettes ved omlasting', await side.evaluate(() => document.querySelector('#enk-eier').value === 'skatteetaten' && document.querySelectorAll('#enk-liste .enk-gruppe').length === 1));
  const vbE = adrN(await side.getAttribute('#vb-kart', 'href'));
  sjekk('#/enkelttilganger: «Datakart» i bryteren går til klyngeoversikten (der den sist var), ikke til nettverkskartet', /^#\/datakart(\?omrade=[a-z0-9-]+(&u=[ey])?)?$/.test(vbE), vbE);
  sjekk('#/enkelttilganger: ingen lenke «Marker enkelttilganger i datakart»', !(await side.evaluate(() => /Marker enkelttilganger i datakart/.test(document.body.innerText))));
  const tE = await allTekst(side);
  sjekk('#/enkelttilganger: ingen spor av utfasede tjenester i standardtilstanden', !/Altinn ?[2]|altinn[2]|migrert/i.test(tE), (tE.match(/.{0,40}(Altinn ?[2]|altinn[2]|migrert).{0,40}/i) || [''])[0]);
  // ---------- listene viser samme tall som /api/meta med samme «Data for» ----------
  {
    const LISTER = { omrader: ['omrader', 'Fullmaktsområder'], pakker: ['pakker', 'Tilgangspakker'], tjenester: ['tjenester', 'Tjenester'], roller: ['rolleliste', 'Roller'] };
    const forsteTall = (t) => Number((/^[\d\u00a0 ]+/.exec(t || '') || ['-1'])[0].replace(/\D/g, ''));
    const k0 = konsoll.length;
    for (const gf of ['alle', 'person', 'virksomhet']) {
      await side.evaluate(() => { location.hash = '#/'; });
      await side.waitForSelector('#innhold .forside');
      await dataFor(side, gf);
      await side.waitForFunction((g) => document.querySelector(`#innst-panel input[name="for"][value="${g}"]:checked`), gf);
      await rolig(side);
      const utvalg = await side.evaluate(async (g) => (await (await fetch('/api/meta?for=' + g)).json()).utvalg, gf);
      for (const [k, [rute, navn]] of Object.entries(LISTER)) {
        const bareIPakker = k === 'tjenester' && gf !== 'alle';
        const h1 = bareIPakker ? 'Tjenester i pakkene' : navn;
        const t = { v: utvalg[bareIPakker ? 'tjenesterIPakker' : k] };
        await side.evaluate((r) => { location.hash = '#/' + r; }, rute);
        await side.waitForFunction((r) => adr() === '#/' + r && document.querySelector(`#innhold [data-liste="${r}"] #liste-status`) && document.querySelector('#liste-status').textContent && !document.querySelector('#innhold[aria-busy]'), rute);
        await rolig(side);
        const l = await side.evaluate(() => ({ h1: document.querySelector('#innhold .h1').textContent, fokus: document.activeElement === document.querySelector('#innhold .h1'),
          status: document.querySelector('#liste-status').textContent, live: document.querySelector('#liste-status').getAttribute('aria-live'), rader: document.querySelectorAll('#liste-innhold .rad').length,
          andre: document.querySelectorAll('[aria-labelledby=lr-vergemal] .rad, [aria-labelledby=lr-dodsbo] .rad').length, // telles ikke i nøkkeltallet Roller
          smule: document.querySelector('#smuler').textContent, etikett: document.querySelector('#innhold .etikett').textContent, hoyre: (document.querySelector('#hoyre .etikett') || {}).textContent || '',
          tittel: document.title }));
        sjekk(`#/${rute} (${gf}): listen viser ${t.v} som /api/meta`, l.h1 === h1 && forsteTall(l.status) === l.rader && l.rader - l.andre === t.v,
          JSON.stringify({ tall: t.v, ...l }));
        sjekk(`#/${rute} (${gf}): fokus på overskriften, statuslinje med aria-live, brødsmuler, etikett og «Om …»`, l.fokus && l.live === 'polite' && l.smule === 'Oversikt' + h1 && l.etikett.endsWith('data for ' + { alle: 'alle', person: 'privatpersoner', virksomhet: 'virksomheter' }[gf]) && /^Om /.test(l.hoyre) && l.tittel === h1 + ' – tilganger.no', JSON.stringify(l));
      }
    }
    await dataFor(side, 'alle');
    // Boksene «Gjelder begge» og «Mangler opplysninger» på forsiden: listen bak har samme tall, og summen av boksene er alle enkelttilganger
    const tekstTall = (t) => Number(String(t).replace(/[^\d]/g, ''));
    const boksTall = {};
    for (const [g, navn, rad] of [['begge', 'Gjelder begge', /./], ['ingen', 'Mangler opplysninger', /Gjelder for: Ikke oppgitt[\s\S]*Ingen pakker/]]) {
      await side.evaluate(() => { location.hash = '#/'; });
      await side.waitForSelector('.uten-boks');
      const b = side.locator('.uten-boks', { hasText: navn });
      boksTall[g] = tekstTall(await b.locator('b').textContent());
      await b.click();
      await side.waitForSelector('[data-liste="tjenester"] .enk-gruppe');
      const l = await side.evaluate(() => ({ h1: document.querySelector('h1').textContent, rader: [...document.querySelectorAll('#liste-innhold .rad')].map((x) => x.textContent) }));
      sjekk(`boksen «${navn}» og listen bak har samme tall`, boksTall[g] > 0 && l.h1 === navn && l.rader.length === boksTall[g] && l.rader.every((x) => rad.test(x)), JSON.stringify([boksTall[g], l.h1, l.rader.length]));
    }
    await side.evaluate(() => { location.hash = '#/'; });
    await side.waitForSelector('.uten-boks');
    const toBokser = (await side.$$eval('.forside-hoyre .boks .smaa-tall div:last-child dd', (l) => l.map((x) => x.textContent))).map(tekstTall);
    sjekk('forsiden: virksomheter + privatpersoner - begge + mangler = 1 700 enkelttilganger', toBokser.length === 2 && toBokser[0] + toBokser[1] - boksTall.begge + boksTall.ingen === 1700, JSON.stringify({ toBokser, boksTall }));
    await side.evaluate(() => { location.hash = '#/tjenester'; });
    await side.waitForSelector('#liste-gjelder');
    // «Gjelder for» og «Mangler» snevrer inn listen, og «Alle» går tilbake til hele listen
    await side.selectOption('#liste-gjelder', 'begge');
    await side.waitForFunction(() => document.querySelector('h1').textContent === 'Gjelder begge' && document.querySelectorAll('#liste-innhold .rad').length);
    const nB = await side.$$eval('#liste-innhold .rad', (l) => l.length);
    // «Ordne etter»: samme tjenester gruppert etter pakke (én tjeneste kan stå under flere) og forbokstav
    const ordnet = () => side.evaluate(() => ({ h2: [...document.querySelectorAll('#liste-innhold h2')].map((e) => e.textContent), idAntall: new Set([...document.querySelectorAll('#liste-innhold .rad')].map((e) => adr(e.href))).size, status: document.querySelector('#liste-status').textContent }));
    const etterEier = await ordnet();
    await side.selectOption('#liste-ordne', 'pakke');
    const etterPakke = await ordnet();
    await side.selectOption('#liste-ordne', 'alfabetisk');
    const etterBokstav = await ordnet();
    const norsk = (l) => JSON.stringify(l) === JSON.stringify([...l].sort(new Intl.Collator('nb').compare));
    sjekk('tjenester ordnet etter eier, pakke og forbokstav har de samme tjenestene', etterEier.idAntall > 0 && etterPakke.idAntall === etterEier.idAntall && etterBokstav.idAntall === etterEier.idAntall && etterPakke.status === etterEier.status, JSON.stringify([etterEier.idAntall, etterPakke.idAntall, etterBokstav.idAntall]));
    sjekk('gruppene er tilgangspakker eller bokstaver, i norsk rekkefølge', norsk(etterPakke.h2.filter((x) => x !== 'Ingen tilgangspakke')) && etterBokstav.h2.filter((x) => x !== 'Tall og tegn').every((x) => x.length === 1) && norsk(etterBokstav.h2.filter((x) => x !== 'Tall og tegn')), JSON.stringify(etterBokstav.h2));
    await side.selectOption('#liste-ordne', '');
    await side.selectOption('#liste-mangler', 'beskrivelse');
    await side.waitForFunction(() => /gjelder=begge/.test(adr()) && /mangler=beskrivelse/.test(adr()));
    const nBM = await side.$$eval('#liste-innhold .rad', (l) => l.length);
    sjekk('tjenestelisten: «Både virksomheter og privatpersoner» og «Mangler: Beskrivelse» snevrer inn, og står i adressen', nB > 0 && nBM > 0 && nBM < nB, `${nB} ${nBM}`);
    // Områder: gruppert Virksomheter / Privatperson, søk i navn, lenke til området
    await side.evaluate(() => { location.hash = '#/omrader'; });
    await side.waitForSelector('[data-liste="omrader"] #liste-innhold .rad');
    const og = await side.$$eval('#liste-innhold .liste-gruppe h2', (h) => h.map((x) => x.textContent));
    sjekk('#/omrader: gruppert Virksomheter og Privatpersoner', og.join('|') === 'Virksomheter|Privatpersoner', og.join('|'));
    await bilde(side, '15b-liste-omrader');
    await side.fill('#liste-q', 'skatt');
    await side.waitForFunction(() => adr() === '#/omrader?q=skatt');
    const os = await side.evaluate(() => [...document.querySelectorAll('#liste-innhold .rad')].map((r) => adr(r.getAttribute('href'))));
    sjekk('#/omrader: søket filtrerer og står i adressen', os.includes('#/omrade/skatt-avgift-regnskap-og-toll') && os.length < 5, JSON.stringify(os));
    await side.fill('#liste-q', 'vergemål');
    await side.waitForFunction(() => decodeURIComponent(adr()) === '#/omrader?q=vergemål');
    const ov = await side.evaluate(() => [...document.querySelectorAll('#liste-innhold .rad')].map((r) => r.textContent));
    const ovg = await side.$$eval('#liste-innhold .liste-under', (h) => h.map((x) => x.textContent).join('|'));
    sjekk('#/omrader: søket finner også gruppen (vergemål)', ov.length > 5 && ovg === 'Vergemål', ov.length + ' ' + ovg);
    await side.fill('#liste-q', 'zzzz');
    await side.waitForFunction(() => adr() === '#/omrader?q=zzzz');
    const ot = await side.evaluate(() => document.querySelector('#liste-innhold').textContent);
    sjekk('#/omrader: null treff med «Data for: Alle» gir ikke tipset om «Data for»', /Ingen områder passer/.test(ot) && !/Data for/.test(ot), ot);
    const saml = await side.evaluate(async () => {
      const vent = async (s, ok = () => true) => { for (let i = 0; i < 160; i++) { const e = document.querySelector(s); if (e && ok(e)) return e; await new Promise((r) => setTimeout(r, 50)); } return null; };
      const gaa = (h) => { location.hash = h; };
      const forste = async (q, id) => { gaa('#/sok/' + encodeURIComponent(q)); await vent('.h1', (e) => e.textContent.includes(q)); const a = await vent('#innhold .kort .rad'); return a.closest('section').getAttribute('aria-labelledby') + ' ' + adr(a.getAttribute('href')); };
      const ut = { v: await forste('vergemål'), d: await forste('dødsbo'), ingen: await forste('a-melding') };
      gaa('#/pakker?omrade=vergemal'); await vent('#liste-omrade', (e) => e.value === 'vergemal'); ut.p = document.querySelector('#liste-status').textContent;
      gaa('#/rolleliste?gruppe=dodsbo'); await vent('#ld-tjenester'); ut.b = document.querySelector('.h1').textContent + ' ' + document.querySelector('#liste-status').textContent;
      gaa('#/rolleliste?gruppe=tull'); await vent('.h1', (e) => e.textContent === 'Roller'); ut.t = adr();
      return ut;
    });
    sjekk('samlinger: Vergemål og Digitalt dødsbo står først i søket, Vergemål kan velges i filteret for pakkene, og Digitalt dødsbo har egen side', saml.v === 's-samling #/omrader?gruppe=vergemal' && saml.d === 's-samling #/rolleliste?gruppe=dodsbo' && !/samling/.test(saml.ingen)
      && saml.p === '41 tilgangspakker i 15 fullmaktsområder' && saml.b === 'Digitalt dødsbo 4 roller og 4 tjenester' && saml.t === '#/rolleliste', JSON.stringify(saml));
    // Nivåene: Privatperson viser alt under seg, Innbygger bare sitt, og en ukjent gruppe gir hele listen
    const omrData = (await side.evaluate(async () => (await (await fetch('/api/omrader')).json()))).filter((o) => o.gruppetype === 'Person' && o.pakker.length);
    const nivaa = async (g, h1) => { await side.evaluate((x) => { location.hash = '#/omrader?gruppe=' + x; }, g);
      await side.waitForFunction((x) => (document.querySelector('#innhold .h1') || {}).textContent === x, h1);
      return side.evaluate(() => ({ pakker: document.querySelectorAll('#liste-innhold .rad').length, omr: document.querySelectorAll('#liste-innhold .liste-gruppe').length,
        niva: [...document.querySelectorAll('#liste-innhold .liste-niva')].map((x) => x.textContent).join('|'), smuler: [...document.querySelectorAll('#smuler a')].map((a) => adr(a.getAttribute('href'))).join('|'),
        kart: adr(document.querySelector('#innhold .til-kart a')?.getAttribute('href')), hash: adr() })); };
    const antP = (l) => l.reduce((n, o) => n + o.pakker.length, 0), inn = omrData.filter((o) => o.gruppe === 'Innbygger');
    const np = await nivaa('privatperson', 'Privatpersoner');
    sjekk('#/omrader?gruppe=privatperson: alle områdene og pakkene under, delt i Innbygger og Vergemål', np.pakker === antP(omrData) && np.omr === omrData.length && np.niva === 'Innbygger|Vergemål' && np.kart === '#/datakart?valgt=omrade:privatperson', JSON.stringify(np));
    const ni = await nivaa('innbygger', 'Innbygger');
    sjekk('#/omrader?gruppe=innbygger: bare Innbygger, og brødsmulene går via Privatpersoner', ni.pakker === antP(inn) && ni.omr === inn.length && ni.smuler === '#/|#/omrader|#/omrader?gruppe=privatperson', JSON.stringify(ni));
    const nu = await nivaa('finnesikke', 'Fullmaktsområder');
    sjekk('#/omrader?gruppe= ukjent: hele listen og ren adresse', nu.hash === '#/omrader' && nu.omr === 2, JSON.stringify(nu));
    // Datakart for et helt nivå: områdene er grenene, og et klikk på et område viser veien ned til pakkene
    await side.evaluate(() => { location.hash = '#/datakart?valgt=omrade:privatperson'; });
    await side.waitForSelector('.ov-graf .kart-g-o');
    await rolig(side);
    const dk = await side.evaluate(() => { const o = window.__oversikt, K = o.K, ks = K.niva[o.S.ti].filter((k) => K.valid('t:' + k));
      return { hash: adr(), grener: document.querySelectorAll('.ov-graf .kart-g-gruppe.kart-g-o').length, ventet: ks.length, tj: o.F.n, tjVentet: new Set(ks.flatMap((k) => o.omrListe(k))).size,
        topp: adr(document.querySelector('.kart-g-omrade').getAttribute('href')), standard: !K.niva[o.standardOmrade()], tittel: document.querySelector('#ov-kl-t').textContent }; });
    sjekk('Datakart for Privatperson: ett tre med alle fullmaktsområdene og alle tjenestene under', dk.hash === '#/datakart?omrade=privatperson' && dk.grener === dk.ventet && dk.grener > 5 && dk.tj === dk.tjVentet && dk.topp === '#/omrader?gruppe=privatperson'
      && dk.standard && dk.tittel === 'Privatpersoner · underinndelt etter fullmaktsområde', JSON.stringify(dk));
    await side.click('.ov-graf .kart-g-gruppe.kart-g-o');
    await side.waitForSelector('.ov-markert a[href^="/figurer?omrade="]');
    const dm = await side.evaluate(() => ({ hash: adr(), trykt: document.querySelectorAll('.kart-g-o[aria-pressed="true"]').length, ned: adr(document.querySelector('.ov-markert a[href^="/figurer?omrade="]').getAttribute('href')) }));
    await side.click('.ov-markert a[href^="/figurer?omrade="]');
    await side.waitForSelector('.ov-graf .kart-g-p');
    sjekk('Datakart for Privatperson: et område kan markeres og åpnes med pakkene sine', /&merk=omrade:/.test(dm.hash) && dm.trykt === 1 && await side.evaluate((h) => adr() === h, dm.ned), JSON.stringify(dm));
    // Sammenligning av to tilgangspakker: tallene regnes ut her fra API-et, uavhengig av koden i app.js
    const PA = 'regnskapsforer-med-signeringsrettighet', PB = 'regnskapsforer-uten-signeringsrettighet';
    const fasit = await side.evaluate(async ([a, b]) => {
      const [x, y] = await Promise.all([a, b].map(async (i) => new Map((await (await fetch('/api/pakke/' + i)).json()).tilganger.map((t) => [t.tjeneste.id, [...t.handlinger].sort().join()]))));
      const alle = [...new Set([...x.keys(), ...y.keys()])];
      const antall = (f) => alle.filter(f).length;
      return { a: antall((i) => !y.has(i)), b: antall((i) => !x.has(i)), ulik: antall((i) => x.has(i) && y.has(i) && x.get(i) !== y.get(i)), lik: antall((i) => x.has(i) && x.get(i) === y.get(i)) };
    }, [PA, PB]);
    const pakkenavn = (id) => side.evaluate(async (x) => (await (await fetch('/api/omrader')).json()).flatMap((o) => o.pakker).find((q) => q.id === x).navn, id);
    // Velger en pakke i det søkbare feltet: skriver navnet og klikker på den i listen
    const velgPakke = async (felt, id) => { await side.fill(felt, await pakkenavn(id)); await side.click(`${felt}-liste [data-id="${id}"]`); };
    await side.evaluate(() => { location.hash = '#/pakker'; });
    await side.waitForSelector('.til-kart a[href="/sammenlign"]');
    sjekk('listen over tilgangspakker lenker til Figurer, sammenligningen og Status på pakkene', await side.evaluate(() => [...document.querySelectorAll('.til-kart a')].map((a) => a.getAttribute('href')).join() === '/figurer,/sammenlign,/pakkestatus'));
    await side.evaluate((a) => { location.hash = '#/pakke/' + a; }, PA);
    await side.waitForSelector('a[href="/sammenlign?a=' + PA + '"]');
    await side.click('a[href="/sammenlign?a=' + PA + '"]');
    await side.waitForSelector('#saml-b');
    sjekk('sammenligning: er en av visningene i Figurer, med lenker til de andre', await side.evaluate(() => { const n = document.querySelector('.saml .ov-visning'); return document.querySelector('#vb-kart').getAttribute('aria-current') === 'true' && !document.querySelector('#vb-liste').hasAttribute('aria-current')
      && n.querySelector('[aria-current="page"]').textContent === 'Sammenlign pakker' && [...n.querySelectorAll('a')].map((a) => /visning=\w+|^#\/\w+/.exec(adr(a.getAttribute('href')).replace(/.*(?=visning=)/, ''))[0]).join() === '#/datakart,visning=eiere,visning=archimate,#/sammenlign' && /Figurer.*Sammenlign/s.test(document.querySelector('#smuler').textContent); }));
    sjekk('sammenligning: Figurer og sammenligningen husker hverandres valg', await side.evaluate(async (id) => {
      const vent = async (s) => { for (let i = 0; i < 100 && !document.querySelector(s); i++) await new Promise((r) => setTimeout(r, 50)); return document.querySelector(s); };
      const q = adr();
      location.hash = '#/datakart?visning=eiere&eiere=alle&alfabetisk=eiere'; const l = await vent('#ov-rot .ov-rutenett') && await vent('#ov-rot .ov-visning a');
      const med = adr(l.getAttribute('href')) === q && q.includes(id); l.click(); await vent('#saml-b');
      return med && adr() === q && [...document.querySelectorAll('.saml .ov-visning a')].some((a) => adr(a.getAttribute('href')) === '#/datakart?visning=eiere&eiere=alle&alfabetisk=eiere');
    }, PA));
    sjekk('sammenligning: knappen på pakkesiden fyller inn pakke A, og siden ber om den andre', await side.evaluate((n) => document.querySelector('#saml-a').value === n && /Velg to tilgangspakker/.test(document.querySelector('#saml-status').textContent), await pakkenavn(PA)));
    await side.waitForFunction(() => document.activeElement.classList.contains('h1')); // siden er ferdig tegnet
    await side.focus('#saml-b');
    const pakkeListe = () => side.evaluate(() => { const i = document.querySelector('#saml-b'), l = document.querySelector('#saml-b-liste'), o = [...l.querySelectorAll('[role="option"]')], x = document.getElementById(i.getAttribute('aria-activedescendant'));
      return { apen: !l.hidden && i.getAttribute('aria-expanded') === 'true', n: o.length, aktiv: x && x.dataset.id, ett: o.filter((e) => e.getAttribute('aria-selected') === 'true').length, verdi: i.value, sagt: i.parentElement.querySelector('[role="status"]').textContent, tekst: l.textContent }; });
    await side.click('#saml-b');
    const p0 = await pakkeListe(), antPakker = await side.evaluate(async () => (await (await fetch('/api/omrader')).json()).flatMap((o) => o.pakker).length);
    sjekk('pakkefeltet: klikk åpner listen med alle pakkene, uten at noen er valgt', p0.apen && p0.n === antPakker && !p0.aktiv, JSON.stringify({ ...p0, tekst: '' }));
    await side.keyboard.type('signeringsrettighet regnskapsforer');
    const p1 = await pakkeListe();
    sjekk('pakkefeltet: søk i flere ord i vilkårlig rekkefølge, også med o for ø, og antallet leses opp', p1.n > 0 && p1.n < 10 && p1.ett === 1 && !!p1.aktiv && p1.sagt.startsWith(p1.n + ' tilgangspakke'), JSON.stringify(p1));
    const vp = side.viewportSize();
    await side.setViewportSize({ width: 390, height: 800 });
    sjekk('pakkefeltet: på mobil ligger listen øverst, ikke under høyrepanelet, og siden kan ikke rulles sidelengs', await side.evaluate(() => { const l = document.querySelector('#saml-b-liste'); l.scrollIntoView({ block: 'center' }); const r = l.getBoundingClientRect();
      return [0.1, 0.5, 0.9].every((d) => l.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height * d))) && document.documentElement.scrollWidth <= innerWidth; }));
    await side.setViewportSize(vp);
    await side.keyboard.press('ArrowDown'); const p2 = await pakkeListe(); await side.keyboard.press('ArrowUp');
    sjekk('pakkefeltet: piltastene flytter valget i listen', p2.aktiv !== p1.aktiv && p2.ett === 1 && (await pakkeListe()).aktiv === p1.aktiv, JSON.stringify([p1.aktiv, p2.aktiv]));
    await side.fill('#saml-b', 'zzzz'); const p3 = await pakkeListe();
    sjekk('pakkefeltet: søk uten treff sier fra, og Enter velger ingenting', p3.n === 0 && p3.tekst === 'Ingen treff.' && p3.sagt === 'Ingen treff.');
    await side.keyboard.press('Enter'); await side.keyboard.press('Escape');
    const p4 = await pakkeListe();
    sjekk('pakkefeltet: Esc lukker listen og setter tilbake det som var valgt', !p4.apen && p4.verdi === '' && !/b=/.test(await side.evaluate(() => adr())), JSON.stringify(p4));
    await side.fill('#saml-b', await pakkenavn(PB));
    await side.keyboard.press('Enter');
    await side.waitForSelector('[data-saml-vis]');
    const samlTall = () => side.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-saml-vis]:has(.saml-n)')].map((k) => [k.dataset.samlVis, Number(k.querySelector('.saml-n').textContent.replace(/\D/g, ''))])));
    const st = await samlTall();
    sjekk('sammenligning: antallet ulike, bare i A, bare i B og like stemmer med API-et', st.forskjeller === fasit.ulik + fasit.a + fasit.b && st.a === fasit.a && st.b === fasit.b && st.ulike === fasit.ulik && st.like === fasit.lik && fasit.ulik > 0 && fasit.lik > 0, JSON.stringify([st, fasit]));
    sjekk('sammenligning: valget står i adressen og fokus blir på feltet', await side.evaluate(([a, b]) => adr() === `#/sammenlign?a=${a}&b=${b}` && document.activeElement.id === 'saml-b', [PA, PB]));
    sjekk('sammenligning: forskjellen står som tekst på raden', await side.evaluate(() => /^Bare [AB]: \S/.test(document.querySelector('#saml-liste .saml-ulik').textContent)));
    // Figuren: en pil fra hver pakke som gir noe til boksen, tomme bokser er av, og boksene styrer listen.
    const samlFigur = () => side.evaluate(() => {
      const f = document.querySelector('.saml-figur'), bokser = [...f.querySelectorAll('.saml-boks')], w = document.documentElement;
      return { piler: f.querySelectorAll('.saml-piler path').length, vente: bokser.filter((b) => !b.disabled).reduce((n, b) => n + b.dataset.fra.length, 0),
        av: bokser.every((b) => b.disabled === (b.querySelector('.saml-n').textContent === '0')), utenfor: w.scrollWidth > w.clientWidth || [...f.querySelectorAll('.saml-boks, .saml-pakker')].some((e) => e.scrollWidth > e.clientWidth + 1),
        nan: /NaN/.test(f.querySelector('.saml-piler').innerHTML), signer: /\d+ Bare A: Signer/.test(f.querySelector('.saml-b-ulike').textContent) };
    });
    for (const w of [390, 1440]) {
      const for_ = side.viewportSize();
      await side.setViewportSize({ width: w, height: for_.height });
      await side.waitForTimeout(150);
      const f = await samlFigur();
      sjekk(`sammenligning: figuren har riktige piler og får plass (${w} px)`, f.piler === f.vente && f.piler > 0 && f.av && !f.utenfor && !f.nan && f.signer, JSON.stringify(f));
      await side.setViewportSize(for_);
    }
    await side.click('.saml-b-ulike');
    // Handlingsfiguren: tallene stemmer med pakkene, pilen er tykkest der antallet er størst, resten foldes ut, og boksen styrer listen.
    sjekk('sammenligning: merkene i figuren har full bredde, med A til venstre og B til høyre', await side.evaluate(() => { const l = [...document.querySelectorAll('.saml-figur .saml-skiller .saml-ulik')], w = l.map((e) => Math.round(e.getBoundingClientRect().width));
      return l.length > 1 && w.every((x) => x === w[0]) && l.every((e) => (getComputedStyle(e).textAlign === 'right') === e.classList.contains('saml-kun-b')); }));
    sjekk('sammenligning: teksten i boksene og merkene starter på samme sted uansett antall sifre', await side.evaluate(() => { const x = (v, kant) => new Set([...document.querySelectorAll(v)].map((e) => Math.round(e.getBoundingClientRect()[kant]))).size;
      return x('.saml-tittel > span', 'left') === 1 && x('.saml-kun-a > span', 'left') === 1 && x('.saml-kun-b > span', 'right') <= 1; }));
    sjekk('sammenligning: under pakkenavnet står bare antallet tjenester når pakkene heter forskjellig', await side.evaluate(() => { const l = [...document.querySelectorAll('.saml-pakker dd')]; return l.length === 2 && l.every((e) => /^\d+ tjenester?$/.test(e.textContent.trim())); }));
    const hf = () => side.evaluate(() => { const f = document.querySelectorAll('.saml-figur')[1], b = [...f.querySelectorAll('.saml-hb:not([hidden])')], w = [...f.querySelectorAll('.saml-piler path')].map((x) => Number(x.getAttribute('stroke-width')));
      return { rader: b.map((x) => [x.dataset.samlVis.slice(3), ...['a', 'b'].map((m) => Number(x.querySelector('.saml-t' + m).textContent.replace(/\D/g, '')))]), vente: b.reduce((n, x) => n + x.dataset.fra.length, 0), w, ok: w.every((x, i) => x > 0) && b.every((x) => x.scrollWidth <= x.clientWidth + 1) }; });
    const hlFasit = await side.evaluate(async ([a, b]) => { const n = {}; for (const [i, id] of [a, b].entries()) for (const t of (await (await fetch('/api/pakke/' + id)).json()).tilganger) for (const hl of t.handlinger) (n[hl] ||= [0, 0])[i]++; return n; }, [PA, PB]);
    const h1 = await hf();
    sjekk('sammenligning: handlingsfiguren har riktige tall og piler', h1.rader.length > 0 && h1.w.length === h1.vente && h1.ok && h1.rader.every(([hl, a, b]) => hlFasit[hl][0] === a && hlFasit[hl][1] === b)
      && Math.max(...h1.w) === 14.5 && h1.rader.every(([, a, b], i) => !i || Math.abs(h1.rader[i - 1][1] - h1.rader[i - 1][2]) >= Math.abs(a - b)), JSON.stringify([h1, hlFasit]).slice(0, 600));
    if (await side.$('.saml-flere')) {
      await side.click('.saml-flere');
      await side.waitForTimeout(150);
      const h2 = await hf();
      sjekk('sammenligning: resten av handlingene foldes ut, med piler', h2.rader.length === Object.keys(hlFasit).length && h2.w.length === h2.vente && await side.evaluate(() => document.activeElement.classList.contains('saml-hb')), JSON.stringify(h2).slice(0, 400));
    }
    const [hl0, a0, b0] = h1.rader[0];
    await side.click(`[data-saml-vis="hl-${hl0}"]`);
    sjekk('sammenligning: en handling i figuren viser tjenestene med den', await side.evaluate(([hl, a, b]) => { const n = Number(document.querySelector('#saml-status').textContent.replace(/\D/g, '')); return adr().includes('vis=hl-' + hl) && n >= Math.max(a, b) && n <= a + b; }, [hl0, a0, b0]));
    await side.click('.saml-b-ulike');
    sjekk('sammenligning: boksen i figuren viser bare tjenestene i den', await side.evaluate((n) => /vis=ulike/.test(adr()) && document.querySelector('.saml-b-ulike').getAttribute('aria-pressed') === 'true' && document.querySelectorAll('#saml-liste .kort').length === 1 && document.querySelector('#saml-status').textContent.startsWith(`Viser ${n} `), fasit.ulik));
    // Boblen ved en boks og vinduet med hele listen
    await side.mouse.move(0, 0);
    await side.hover('.saml-b-like');
    await side.waitForSelector('#boble [data-saml-alle]');
    sjekk('sammenligning: boblen viser åtte tjenester og hvor mange det er til', await side.evaluate((n) => document.querySelectorAll('#boble .saml-linje').length === 8 && document.querySelector('#boble [data-saml-alle]').textContent.replace(/\D/g, '') === String(n - 8), fasit.lik));
    await side.click('#boble [data-saml-alle]');
    await side.waitForSelector('dialog.saml-dialog[open]');
    sjekk('sammenligning: «og … til» åpner hele listen, og boblen lukkes', await side.evaluate((n) => document.querySelectorAll('.saml-dialog .rad').length === n && document.querySelector('#boble').hidden, fasit.lik));
    await side.keyboard.press('Escape');
    sjekk('sammenligning: fokus går tilbake til boksen når listen lukkes, uten at boblen kommer igjen', await side.evaluate(() => !document.querySelector('.saml-dialog') && document.querySelector('#boble').hidden && document.activeElement.classList.contains('saml-b-like')));
    await side.mouse.move(0, 0);
    await side.click('[data-saml-vis="forskjeller"]');
    await bilde(side, '15b-sammenlign');
    if (await side.$('#saml-liste [data-vis-alle]')) {
      const n = await side.$$eval('#saml-liste .liste-gruppe:has([data-vis-alle]) .rad', (r) => r.length);
      await side.focus('#saml-liste [data-vis-alle]');
      await side.keyboard.press('Enter');
      await side.waitForFunction((x) => document.querySelectorAll('#saml-liste .liste-gruppe .rad').length > x && document.activeElement !== document.body, n);
      sjekk('sammenligning: «Vis alle» flytter fokus til den første nye raden', await side.evaluate((x) => [...document.activeElement.closest('.kort').querySelectorAll('.rad')].indexOf(document.activeElement) === x, n));
    }
    await side.click('#rapport-knapp');
    await side.waitForSelector('#rapport-dok');
    sjekk('sammenligning: rapporten har de samme tallene', await side.evaluate((n) => new RegExp('I begge, med ulike handlinger\\s*' + n).test(document.querySelector('#rapport-dok').textContent), fasit.ulik));
    await side.keyboard.press('Escape');
    await side.click('[data-saml-vis="like"]');
    await side.fill('#saml-q', 'zzzz');
    await side.waitForFunction(() => /q=zzzz/.test(adr()));
    sjekk('sammenligning: søk uten treff sier fra', await side.evaluate(() => /vis=like/.test(adr()) && document.querySelector('#saml-status').textContent === 'Ingen tjenester passer med søket.' && !document.querySelector('#saml-liste .rad')));
    // samme navn hos virksomhet og privatperson: området skiller dem, og to tomme pakker kalles ikke like
    await side.evaluate(() => { location.hash = '#/sammenlign?a=byggesoknad&b=innbygger-byggesoknad'; });
    await side.waitForFunction(() => document.querySelectorAll('.saml-pakker dd').length === 2 && document.querySelector('.saml-pakker a[href="/pakke/byggesoknad"]'));
    sjekk('sammenligning: pakker med samme navn skilles med område og hvem de gjelder for', await side.evaluate(() => { const [x, y] = [...document.querySelectorAll('.saml-pakker dd')].map((e) => e.textContent); return /, virksomhet \d/.test(x) && /, privatperson \d/.test(y); }));
    const tomme = await side.evaluate(async () => (await (await fetch('/api/omrader')).json()).flatMap((o) => o.pakker).filter((x) => !x.antallTjenester).slice(0, 2).map((x) => x.id));
    await side.evaluate(([a, b]) => { location.hash = `#/sammenlign?a=${a}&b=${b}`; }, tomme);
    await side.waitForFunction(() => document.querySelector('#saml-status')?.textContent === 'Ingen av pakkene har tjenester.');
    await side.evaluate(([a, b]) => { location.hash = `#/sammenlign?a=${a}&b=${b}`; }, [PA, PB]);
    await side.waitForSelector(`.saml-pakker a[href="/pakke/${PB}"]`);
    await velgPakke('#saml-b', PA);
    sjekk('sammenligning: samme pakke to ganger gir en forklaring', await side.evaluate(() => document.querySelector('#saml-status').textContent === 'Velg to ulike tilgangspakker.'));
    await side.fill('#saml-b', ''); await side.keyboard.press('Tab');
    sjekk('pakkefeltet: et tomt felt fjerner valget', await side.evaluate((a) => adr() === `#/sammenlign?a=${a}`, PA));
    await side.evaluate((a) => { location.hash = `#/sammenlign?a=${a}&b=finnesikke`; }, PA);
    await side.waitForFunction((a) => adr() === `#/sammenlign?a=${a}`, PA);
    sjekk('sammenligning: en ukjent pakke fjernes fra adressen', await side.evaluate(() => document.querySelector('#saml-b').value === ''));

    // Pakker: filter på område og søk
    await side.evaluate(() => { location.hash = '#/pakker'; });
    await side.waitForSelector('[data-liste="pakker"] #liste-innhold .rad');
    await bilde(side, '15c-liste-pakker');
    const og2 = await side.$$eval('#liste-omrade optgroup', (g) => g.map((x) => x.label + ':' + x.children.length));
    sjekk('#/pakker: områdene i nedtrekkslisten er gruppert i Samlinger, Virksomheter og Privatpersoner', og2.length === 3 && og2[0] === 'Samlinger:7' && /^Virksomheter:\d+$/.test(og2[1]) && /^Privatpersoner:\d+$/.test(og2[2]), og2.join('|'));
    await side.selectOption('#liste-omrade', 'administrere-tilganger');
    await side.waitForFunction(() => adr() === '#/pakker?omrade=administrere-tilganger');
    const pf = await side.evaluate(() => ({ g: document.querySelectorAll('#liste-innhold .liste-gruppe').length, r: document.querySelectorAll('#liste-innhold .rad').length, status: document.querySelector('#liste-status').textContent }));
    sjekk('#/pakker: filter på fullmaktsområde (Administrere tilganger: 5 pakker)', pf.g === 1 && pf.r === 5 && /^5 tilgangspakker i 1 fullmaktsområde$/.test(pf.status), JSON.stringify(pf));
    // Et område som ikke finnes med «Data for: Privatperson», nullstilles, også i adressen
    await dataFor(side, 'person');
    await side.waitForFunction(() => adr() === '#/pakker' && document.querySelector('#liste-omrade')?.value === '');
    await dataFor(side, 'alle');
    await side.waitForFunction(() => document.querySelectorAll('#liste-innhold .rad').length > 100);
    sjekk('#/pakker: et område som forsvinner med «Data for», fjernes også fra adressen og kommer ikke tilbake', await side.evaluate(() => adr() === '#/pakker' && document.querySelector('#liste-omrade').value === ''));
    await side.fill('#liste-q', 'revisor');
    await side.waitForFunction(() => adr() === '#/pakker?q=revisor');
    const ps = await side.evaluate(() => [...document.querySelectorAll('#liste-innhold .rad')].map((r) => adr(r.getAttribute('href'))));
    sjekk('#/pakker: søket filtrerer og lenker til pakkesiden', ps.includes('#/pakke/ansvarlig-revisor') && ps.every((h) => h.startsWith('#/pakke/')), JSON.stringify(ps));
    await side.reload();
    await side.waitForSelector('[data-liste="pakker"] #liste-innhold .rad');
    sjekk('#/pakker: filteret i adressen gjenopprettes ved omlasting', await side.evaluate(() => document.querySelector('#liste-q').value === 'revisor'));
    // Tjenester: filter på tjenesteeier og «Vis», søk, merket enkelttilganger
    await side.evaluate(() => { location.hash = '#/tjenester'; });
    await side.waitForSelector('[data-liste="tjenester"] #liste-innhold .rad', { state: 'attached' });
    await bilde(side, '15d-liste-tjenester');
    const tm = await side.evaluate(() => [document.querySelectorAll('#liste-innhold .rad-tittel > .enk-fest:last-child > .enk-ikon').length, document.querySelectorAll('#liste-innhold .merkelapp.ikke-enkeltvis').length, document.querySelectorAll('#liste-innhold .rad > .rad-ik:not(.rad-ik-e):first-child').length]);
    sjekk('#/tjenester: enkelttilgangene er merket med «E» etter navnet (1 700 enkeltvis, 286 ikke), og alle radene har dokumentet foran', tm[0] === 1700 && tm[1] === 286 && tm[2] === 1986, tm.join('/'));
    await side.selectOption('#liste-eier', 'skatteetaten');
    await side.waitForFunction(() => adr() === '#/tjenester?eier=skatteetaten');
    const te = await side.evaluate(() => ({ g: [...document.querySelectorAll('#liste-innhold .enk-gruppe h2')].map((h) => h.textContent), apen: [...document.querySelectorAll('#liste-innhold details')].every((d) => d.open) }));
    sjekk('#/tjenester: filter på tjenesteeier', te.g.join() === 'Skatteetaten' && te.apen, JSON.stringify(te));
    await side.selectOption('#liste-vis', '0');
    await side.waitForFunction(() => adr() === '#/tjenester?eier=skatteetaten&vis=0');
    sjekk('#/tjenester: «Kan ikke delegeres enkeltvis» viser bare de som ikke kan', await side.evaluate(() => !document.querySelector('#liste-innhold .e-svg')));
    await side.selectOption('#liste-vis', 'alle');
    await side.selectOption('#liste-eier', '');
    await side.fill('#liste-q', 'a-melding');
    await side.waitForFunction(() => adr() === '#/tjenester?q=a-melding');
    sjekk('#/tjenester: søket i tittel og id filtrerer', (await side.$$eval('#liste-innhold .rad', (r) => r.map((x) => adr(x.getAttribute('href'))))).includes('#/tjeneste/ske-innrapportering-amelding'));
    // Roller: gruppert etter hvor rollen kommer fra, med antall tilgangspakker og lenke til rollen
    await side.evaluate(() => { location.hash = '#/rolleliste'; });
    await side.waitForSelector('[data-liste="rolleliste"] #liste-innhold .rad');
    await bilde(side, '15e-liste-roller');
    const rg = await side.evaluate(() => ({ g: [...document.querySelectorAll('#liste-innhold .liste-gruppe')].map((s) => s.querySelector('h2').textContent + ':' + s.querySelectorAll('.rad').length),
      dl: [...document.querySelectorAll('#liste-innhold .rad')].filter((r) => adr(r.getAttribute('href')) === '#/rolle/daglig-leder').map((r) => r.textContent)[0] || '',
      kb: [...document.querySelectorAll('#liste-innhold .rad')].filter((r) => adr(r.getAttribute('href')) === '#/rolle/innbygger-konkursbo-administrator').map((r) => r.textContent)[0] || '', tekst: document.querySelector('#innhold').textContent + document.querySelector('#hoyre').textContent }));
    sjekk('#/rolleliste: 41 roller gruppert i Roller i Enhetsregisteret (39), Privatperson (1) og Konkursbo (1), og så vergemålsområder (45) og Digitalt dødsbo (4)', rg.g.join('|') === 'Roller i Enhetsregisteret:39|Privatperson:1|Konkursbo:1|Vergemålsområder:45|Digitalt dødsbo:4', rg.g.join('|'));
    sjekk('#/rolleliste: et vergemålsområde lenker til tilgangspakken sin', await side.locator('#lr-vergemal').locator('xpath=ancestor::section').locator('a[href="/pakke/vergemal-husbanken-bostotte"]').count() === 1);
    sjekk('#/rolleliste: antall tilgangspakker som følger av rollen (Daglig leder 134, Konkursbo administrator per konkursbo)', /134 tilgangspakker/.test(rg.dl) && /3 tilgangspakker per konkursbo/.test(rg.kb), JSON.stringify([rg.dl, rg.kb]));
    sjekk('#/rolleliste: ordbruken følger navnereglene', !/Altinn-rolle|roller i Altinn|tilleggspakke/i.test(rg.tekst), (rg.tekst.match(/.{0,30}(Altinn-rolle|roller i Altinn|tilleggspakke).{0,30}/i) || [''])[0]);
    await side.fill('#liste-q', 'leder');
    await side.waitForFunction(() => adr() === '#/rolleliste?q=leder');
    const rs = await side.$$eval('#liste-innhold .rad', (r) => r.map((x) => adr(x.getAttribute('href'))));
    sjekk('#/rolleliste: søket filtrerer', rs.includes('#/rolle/daglig-leder') && rs.length < 12, JSON.stringify(rs));
    await side.fill('#liste-q', 'qqqzzz');
    await side.waitForFunction(() => /Ingen roller/.test(document.querySelector('#liste-status').textContent));
    sjekk('#/rolleliste: uten treff står det i statuslinjen og i listen', await side.evaluate(() => /Ingen roller passer/.test(document.querySelector('#liste-innhold').textContent)));
    await side.evaluate(() => { location.hash = '#/roller'; });
    await side.waitForFunction(() => document.body.classList.contains('roller-modus'));
    sjekk('#/roller er fortsatt Ditt arbeidsområde', await side.evaluate(() => !document.querySelector('[data-liste]')));
    // Brødsmulene på område, tjeneste og rolle lenker til listene
    await side.evaluate(() => { location.hash = '#/omrade/personale'; });
    await side.waitForSelector('#smuler a[href="/omrader"]');
    await side.evaluate(() => { location.hash = '#/rolle/daglig-leder'; });
    await side.waitForSelector('#smuler a[href="/rolleliste"]');
    sjekk('brødsmulene på områdesiden og rollesiden lenker til listene', true);
    sjekk('listene: ingen konsollfeil', konsoll.length === k0, konsoll.slice(k0, k0 + 3).join(' | '));
    // Smal skjerm (iPhone 13): ingen vannrett rulling, ingenting utenfor skjermen, 44 px trykkflate
    const lm = await nettleser.newContext({ ...ENHETER['iPhone 13'] });
    const ls = await lm.newPage();
    ls.on('pageerror', (e) => konsoll.push('lister mobil: ' + e.message));
    for (const r of ['omrader', 'pakker', 'tjenester?eier=skatteetaten', 'rolleliste']) {
      await ls.goto(BASIS + '/#/' + r);
      await ls.waitForSelector('#innhold:not([aria-busy]) #liste-innhold .rad', { state: 'attached' });
      await ls.waitForTimeout(500);
      const avvik = await mobilsjekk(ls);
      sjekk(`#/${r} på mobil: ingen tekst utenfor skjermen eller oppå annen tekst, og 44 px trykkflate (mobil.js)`, avvik.length === 0, beskrivMobil(avvik));
      if (BILDER) await bilde(ls, '15f-liste-mobil-' + r.split('?')[0]);
    }
    await lm.close();
  }
  await side.evaluate(() => { location.hash = '#/tjeneste/ske-innrapportering-amelding'; });
  await side.waitForSelector('#hoyre .k-slik .k-enkelt');
  sjekk('tjenesten: ikonet for enkelttilgang i detaljkortet («Kan delegeres som enkelttilgang.»), merke i overskriften og nøkkeltall', await side.evaluate(() => document.querySelector('#hoyre .k-slik .k-enkelt').parentElement.textContent === 'Kan delegeres som enkelttilgang.'
    && !!document.querySelector('#innhold .h1 .enk-ikon') && [...document.querySelectorAll('#innhold .fakta dt')].some((d) => d.textContent === 'Kan delegeres enkeltvis')));
  await bilde(side, '16-tjeneste-enkeltvis');
  await side.evaluate(() => { location.hash = '#/pakke/a-ordning'; });
  await side.waitForSelector('#innhold .radliste');
  sjekk('pakkelisten: tjenester som kan delegeres enkeltvis er merket', (await side.$$('#innhold .rad .enk-ikon')).length > 0);
  await side.evaluate(() => { location.hash = '#/om/enkelttilganger'; });
  await side.waitForSelector('#om-enkelttilganger');
  const omE = await side.evaluate(() => ({ t: document.querySelector('#om-enkelttilganger').textContent }));
  sjekk('Om-siden: avsnittet Enkelttilganger (hva det er, at Altinn bestemmer, tallet)', /enkelttilgang/i.test(omE.t) && /Altinn bestemmer hva den enkelte faktisk får/.test(omE.t) && /1\u00a0700 av 1\u00a0986/.test(omE.t), omE.t.slice(0, 200));
  await side.goto(BASIS + '/#/datakart?nettverk=1');
  await side.waitForSelector('.kart-flate', { timeout: 15000 });
  await rolig(side);

  // ---------- ytelse samlet og konsoll ----------
  await side.evaluate(() => { location.hash = '#/datakart?valgt=pakke:regnskapsforer-lonn&nettverk=1'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'regnskapsforer-lonn');
  const tVis = await tidFor(side, "[...document.querySelectorAll('.kart-bryter')].find((b) => /Roller/.test(b.textContent)).click()");
  const tSkuff = await tidFor(side, "document.querySelector('.kart-rad').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))");
  const tVelg = await tidFor(side, "document.querySelector('.kart-n[data-key^=\"Ne:\"]').click()");
  const maks = (await tilstand(side)).maaling.maks;
  sjekk('ytelse: interaksjon < 100 ms (Vis, pekeren i skuffen, velg node)', Math.max(tVis, tSkuff, tVelg) < 100, [tVis, tSkuff, tVelg].map((x) => x.toFixed(1)).join(' / ') + ' ms; tregeste tegning i økten ' + maks.toFixed(1) + ' ms');
  // tunge tilstander: rollen Daglig leder (rundt 700 tjenester, 30 bobler, 700 rader i skuffen) og et bredt søk.
  // Målt fra endringen til etter neste ramme (med stil og layout). Én oppvarmingsrunde som ikke telles, og medianen
  // av fem målinger, så en enkelt treg ramme (søppeltømming, annen last på maskinen) ikke avgjør utfallet.
  const tilRamme = (kode) => side.evaluate(`(async () => {
    const d = window.__datakart; d.settHash(''); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    const t0 = performance.now(); ${kode}; await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    return performance.now() - t0;
  })()`);
  const median = async (kode) => { await tilRamme(kode); const r = []; for (let i = 0; i < 5; i++) r.push(await tilRamme(kode)); return r.sort((a, b) => a - b)[2]; };
  const tDL = await median("window.__datakart.settHash('valgt=rolle:daglig-leder')");
  const tSokEr = await median("window.__datakart.settHash('valgt=sok:er')");
  await side.evaluate(() => { location.hash = '#/datakart?valgt=rolle:daglig-leder&vis=stperoh&nettverk=1'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'daglig-leder');
  await rolig(side);
  const tHover = [];
  for (let i = 0; i < 5; i++) {
    tHover.push(await side.evaluate(async () => {
      const b = document.querySelector('#kart-rot .kart-n:not([aria-pressed="true"])');
      const t0 = performance.now(); b.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      const t = performance.now() - t0; b.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))); return t;
    }));
  }
  const tHov = tHover.sort((a, b) => a - b)[2];
  sjekk('ytelse: tunge tilstander < 100 ms til ramme (Daglig leder, søk «er», pekeren over en node med alle typer på)', Math.max(tDL, tSokEr, tHov) < 100, [tDL, tSokEr, tHov].map((x) => x.toFixed(1)).join(' / ') + ' ms');
  sjekk('pekeren i kartet beholder skuffen (markerer bare raden)', await side.evaluate(() => {
    const sk = document.querySelector('.kart-skuff'), n = document.querySelector('#kart-rot .kart-n:not([aria-pressed="true"])');
    n.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); window.__datakart.tegnNa();
    const k = window.__datakart.K.state.hv, rad = document.querySelector(`.kart-skuff li[data-key="${CSS.escape('I' + k)}"] > .kart-rad`);
    const ok = document.querySelector('.kart-skuff') === sk && (!rad || rad.classList.contains('over'));
    n.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })); window.__datakart.tegnNa();
    return ok && !document.querySelector('.kart-skuff .kart-rad.over');
  }));
  // ---------- navn, logo, slagord og bunntekst på alle ruter ----------
  for (const [navn, h] of [['oversikt', '#/'], ['Om', '#/om'], ['Om (del)', '#/om/personvern'], ['Personvern', '#/personvern'], ['Vilkår', '#/vilkar'], ['Tilgjengelighetserklæring', '#/tilgjengelighet'], ['Figurer', '#/datakart'], ['Datakart: Hvem eier hva', '#/datakart?visning=eiere'], ['Nettverkskart med valg', '#/datakart?valgt=pakke:regnskapsforer-lonn&nettverk=1'],
    ['endringer', '#/endringer'], ['tips', '#/tips'], ['enkelttilganger', '#/enkelttilganger'], ['områdeliste', '#/omrader'], ['pakkeliste', '#/pakker'], ['tjenesteliste', '#/tjenester'], ['rolleliste', '#/rolleliste'], ['pakke', '#/pakke/regnskapsforer-lonn'], ['tjeneste', '#/tjeneste/ske-innrapportering-amelding'], ['rolle', '#/rolle/daglig-leder'],
    ['eier', '#/eier/skatteetaten'], ['område', '#/omrade/administrere-tilganger'], ['søk', '#/sok/lønn'], ['Fant ikke (pakke)', '#/pakke/finnes-ikke'], ['Fant ikke (tjeneste)', '#/tjeneste/finnes-ikke'],
    ['Egne roller', '#/roller']]) {
    const forKonsoll = konsoll.length;
    await side.evaluate((x) => { location.hash = x; }, h);
    await side.waitForFunction(() => !document.querySelector('#innhold[aria-busy]') && document.querySelector('#innhold .h1, #innhold .feil-tittel, #innhold .kart-rot, #kart-rot'));
    await side.waitForTimeout(150);
    // «Fant ikke»-rutene gir 404 fra API-et med vilje; nettleseren logger det som en ressursfeil.
    if (/^Fant ikke/.test(navn)) for (let i = konsoll.length - 1; i >= forKonsoll; i--) if (/status of 404/.test(konsoll[i])) konsoll.splice(i, 1);
    const avvik = await merkevare(side);
    sjekk(`${navn}: navn «tilganger.no», logo, favicon, sidetittel og bunntekst`, avvik.length === 0, avvik.join(', '));
  }
  await side.evaluate(() => { location.hash = '#/'; });
  await side.waitForFunction(() => document.querySelector('#innhold .h1') && /Få oversikt!/.test(document.querySelector('#innhold .h1').textContent));
  sjekk('oversikten har slagordet under overskriften', await side.evaluate((s) => { const h = document.querySelector('#innhold .h1'); const n = h.nextElementSibling; return !!n && n.textContent === s; }, SLAGORD_APP));
  sjekk('meta description begynner med slagordet og nevner tilganger.no', await side.evaluate((s) => { const c = document.querySelector('meta[name="description"]').content; return c.startsWith(s) && c.includes('tilganger.no'); }, SLAGORD));
  await bilde(side, '20-oversikt-merkevare');
  await side.evaluate(() => { location.hash = '#/om'; });
  await side.waitForFunction(() => document.querySelector('#innhold .om-tekst'));
  sjekk('Om-siden har ikke slagordet, men «tilganger.no» i ingressen og avsnittet om privat initiativ', await side.evaluate(() => !document.querySelector('#innhold .slagord')
    && /^tilganger.no viser/.test(document.querySelector('#innhold .ingress').textContent) && /Hva tilganger.no er/.test(document.querySelector('#innhold').innerText)
    && /privat initiativ fra Magne Haagen Grøtting/.test(document.querySelector('#innhold .om-tekst').innerText) && /Tjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet\./.test(document.querySelector('#innhold .om-tekst').innerText)
    && !!document.querySelector('#innhold .om-tekst a[href="https://magnehg.no"][target="_blank"][rel="noopener"]') && !/\(magnehg\.no\)/.test(document.body.innerText)
    && [...document.querySelectorAll('#om-bak .kart-lenke')].map((x) => x.href).join() === 'https://www.linkedin.com/in/magnehg,https://www.facebook.com/profile.php?id=61596835476092'));
  const fav = await side.evaluate(async () => { const r = await fetch('/assets/favicon.svg'); return { status: r.status, type: r.headers.get('content-type') || '', tekst: await r.text() }; });
  sjekk('favicon.svg finnes og er logoen i SVG (fire klosser i en rombe)', fav.status === 200 && /svg/.test(fav.type) && /<svg/.test(fav.tekst) && fav.tekst.includes('M32 48L13.81 37.5L32 27L50.19 37.5L32 37.5Z') && /#d97827/.test(fav.tekst) && /#6cb9ac/.test(fav.tekst), fav.status + ' ' + fav.type);
  // den gamle oversikten (index.html i roten) åpnes som fil
  const gammel = await kontekst.newPage();
  gammel.on('pageerror', (e) => konsoll.push('pageerror (gammel oversikt): ' + e.message));
  await gammel.goto('file://' + path.resolve(__dirname, '../../index.html') + '#pakker');
  await gammel.waitForSelector('.merke-navn');
  const go = await gammel.evaluate((bunn) => ({ navn: document.querySelector('.merke-navn').textContent, slagord: (document.querySelector('.merke-slagord') || {}).textContent,
    logo: !!document.querySelector('.merke svg[aria-hidden="true"]') && ['vei', 'oransje', 'hvit', 'gronn'].every((d) => !!document.querySelector('.merke svg .merke-' + d)) && !document.querySelector('.merke-rute, .merke-fjell, .merke-sjo, .merke-skive, .merke-nord, .merke-sor, .merke-strek, .merke-ramme, .merke-nav, .merke-ring, .merke-nal, .merke-blad, .merke-hale'),
    bunn: [...document.querySelectorAll('footer.bunn p')].map((p) => p.textContent.replace(' (åpnes i nytt vindu)', '')).join(' ') === bunn && !!document.querySelector('footer.bunn a[href="https://magnehg.no"][target="_blank"][rel="noopener"]'), fav: /^data:image\/svg\+xml,/.test((document.querySelector('link[rel="icon"]') || {}).href || '') && decodeURIComponent((document.querySelector('link[rel="icon"]') || {}).href || '').includes('M32 48L13.81 37.5L32 27L50.19 37.5L32 37.5Z'),
    tittel: document.title, desc: (document.querySelector('meta[name="description"]') || {}).content || '',
    gammelt: /datanavigator/i.test(document.body.innerText + document.title) || /navigatoren/.test(document.body.innerText) }), BUNNTEKST);
  sjekk('gammel oversikt: navn, logo, slagord, favicon og bunntekst', go.navn === 'tilganger.no' && go.slagord === SLAGORD && go.logo && go.bunn && go.fav && /tilganger.no$/.test(go.tittel)
    && go.desc.startsWith(SLAGORD) && !go.gammelt, JSON.stringify(go));
  if (BILDER) await gammel.screenshot({ path: path.join(BILDER, '21-gammel-oversikt.png') });
  await gammel.close();

  // smal skjerm: kartet følger bredden, skuffen står under kartflaten, ingen vannrett rulling
  const smal = await kontekst.newPage();
  smal.on('pageerror', (e) => konsoll.push('pageerror (smal): ' + e.message));
  smal.on('console', (m) => { if (m.type() === 'error') konsoll.push('smal: ' + m.text()); });
  await smal.setViewportSize({ width: 390, height: 844 });
  await smal.goto(BASIS + '/#/datakart?valgt=pakke:regnskapsforer-lonn&nettverk=1');
  await smal.waitForFunction(() => window.__datakart && window.__datakart.valgt());
  await rolig(smal);
  const sm = await smal.evaluate(() => { const r = document.querySelector('#kart-rot'), f = r.querySelector('.kart-flate'), sk = r.querySelector('.kart-skuff');
    return { mw: window.__datakart.K.MW, rot: r.clientWidth, flate: Math.round(f.getBoundingClientRect().right), vindu: innerWidth, under: !!sk && sk.parentElement === r && sk.getBoundingClientRect().top >= f.getBoundingClientRect().bottom, sw: document.documentElement.scrollWidth }; });
  sjekk('smal skjerm (390 px): hele kartflaten synlig og skuffen under kartet', sm.mw <= sm.rot && sm.flate <= sm.vindu && sm.under && sm.sw <= sm.vindu, JSON.stringify(sm));
  await bilde(smal, '13-smal');
  await smal.evaluate(() => { location.hash = '#/datakart?valgt=omrade:personale&nettverk=1'; });
  await smal.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().type === 'omrade' && document.querySelector('.kart-g-omrade'));
  await rolig(smal);
  const gs = await grafen(smal);
  sjekk('smal skjerm (390 px): grafen får plass i bredden, uten overlapp eller kuttet tekst', gs && gs.tjenester > 0 && gs.over === 0 && !gs.kuttet.length && gs.rull <= 0
    && await smal.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('.kart-kl .kart-panel-innhold').clientHeight > 300), JSON.stringify(gs && { over: gs.over, kuttet: gs.kuttet.slice(0, 2), rull: gs.rull }));
  await bilde(smal, '13b-smal-graf');
  await smal.close();

  // maksimer: kartet fyller nettleservinduet, Esc går tilbake, fokus står på knappen
  const mxs = await kontekst.newPage();
  mxs.on('pageerror', (e) => konsoll.push('pageerror (maks): ' + e.message));
  mxs.on('console', (m) => { if (m.type() === 'error') konsoll.push('maks: ' + m.text()); });
  await mxs.setViewportSize({ width: 1280, height: 800 });
  await mxs.goto(BASIS + '/#/datakart?valgt=pakke:regnskapsforer-lonn&nettverk=1');
  await mxs.waitForFunction(() => window.__datakart && window.__datakart.valgt());
  // Sjekken sammenligner maksimert visning med «Standard bredde» (Datakart åpnes ellers med «Hele bredden»).
  await mxs.evaluate(() => localStorage.setItem('navigator-kart-bredde', '0'));
  await mxs.reload();
  await mxs.waitForFunction(() => window.__datakart && window.__datakart.valgt());
  await rolig(mxs);
  const mwFor = await mxs.evaluate(() => window.__datakart.K.MW);
  await mxs.click('.kart-maks-knapp');
  await rolig(mxs);
  const mp = await mxs.evaluate(() => { const r = document.querySelector('#kart-rot'), b = r.getBoundingClientRect(), k = r.querySelector('.kart-maks-knapp');
    return { x: b.left, y: b.top, w: Math.round(b.width), h: Math.round(b.height), vw: innerWidth, vh: innerHeight, mw: window.__datakart.K.MW, trykket: k && k.getAttribute('aria-pressed'), aria: k && k.getAttribute('aria-label'), fokus: document.activeElement === k, rull: getComputedStyle(document.documentElement).overflow };
  });
  sjekk('maksimer: kartet fyller vinduet, knappen er trykket og har fokus, siden bak ruller ikke',
    mp.x === 0 && mp.y === 0 && mp.w === mp.vw && mp.h === mp.vh && mp.mw > mwFor && mp.trykket === 'true' && mp.aria === 'Gå ut av maksimert visning' && mp.fokus && mp.rull === 'hidden', JSON.stringify(mp));
  await bilde(mxs, '22-maksimert');
  await mxs.keyboard.press('Escape');
  await rolig(mxs);
  const mt = await mxs.evaluate(() => { const r = document.querySelector('#kart-rot'), k = r.querySelector('.kart-maks-knapp');
    return { maks: r.classList.contains('kart-maks'), pos: getComputedStyle(r).position, mw: window.__datakart.K.MW, trykket: k && k.getAttribute('aria-pressed'), aria: k && k.getAttribute('aria-label'), html: document.documentElement.classList.contains('kart-maks-aktiv') };
  });
  sjekk('maksimer: Esc går tilbake til vanlig visning med samme bredde som før', !mt.maks && mt.pos !== 'fixed' && mt.mw === mwFor && mt.trykket === 'false' && mt.aria === 'Maksimer kartet' && !mt.html, JSON.stringify(mt));
  await mxs.close();

  // ---------- «Standard bredde | Hele bredden» ved Datakart og figuren på forsiden (egen kontekst, så valget ikke smitter over) ----------
  const bk = await nettleser.newContext({ viewport: { width: 1700, height: 950 } });
  await bk.addInitScript(() => { if (!sessionStorage.getItem('bk-init')) { localStorage.clear(); localStorage.setItem('navigator-tema', 'petrol'); sessionStorage.setItem('bk-init', '1'); } });
  const br = await bk.newPage();
  br.on('pageerror', (e) => konsoll.push('pageerror (bredde): ' + e.message));
  br.on('console', (m) => { if (m.type() === 'error') konsoll.push('bredde: ' + m.text()); });
  await br.goto(BASIS + '/#/datakart?valgt=pakke:regnskapsforer-lonn&nettverk=1');
  await br.waitForFunction(() => window.__datakart && window.__datakart.valgt());
  await rolig(br);
  const std = await br.evaluate(() => { const r = document.querySelector('#kart-rot').getBoundingClientRect(); return { venstre: Math.round(r.left), hoyre: Math.round(r.right), vb: document.documentElement.clientWidth, trykket: [...document.querySelectorAll('.kart-bredde button')].map((x) => x.getAttribute('aria-pressed')).join('|') }; });
  sjekk('bredde: Datakart åpnes med «Hele bredden» som standard (uten lagret valg)', std.venstre === 16 && std.hoyre === std.vb - 16 && std.trykket === 'false|true', JSON.stringify(std));
  // Resten av testene starter fra «Standard bredde», lagret som et valg.
  await br.evaluate(() => localStorage.setItem('navigator-kart-bredde', '0'));
  await br.reload();
  await br.waitForFunction(() => window.__datakart && window.__datakart.valgt());
  await rolig(br);
  /** Kartets plass, bryterens tilstand og om resten av siden står som før. */
  const breddeInfo = (pg) => pg.evaluate(() => {
    const r = document.querySelector('#kart-rot'), b = r.getBoundingClientRect(), g = r.querySelector('.kart-vis > .kart-bredde');
    const knapper = g ? [...g.querySelectorAll('button')] : [];
    return { venstre: Math.round(b.left), hoyre: Math.round(b.right), vb: document.documentElement.clientWidth, mw: window.__datakart.K.MW,
      gruppe: g && g.getAttribute('role'), aria: g && g.getAttribute('aria-label'), tekster: knapper.map((k) => k.textContent), trykket: knapper.map((k) => k.getAttribute('aria-pressed')),
      synlig: !!g && g.checkVisibility(), fokus: document.activeElement && document.activeElement.textContent, lagret: localStorage.getItem('navigator-kart-bredde'),
      h1: Math.round(document.querySelector('.kart-h1').getBoundingClientRect().left), filter: Math.round(document.querySelector('.filterlinje').getBoundingClientRect().width),
      side: localStorage.getItem('navigator-full-bredde'), fullSide: document.documentElement.classList.contains('full-bredde'), rull: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      verktoyH: Math.round(r.querySelector('.kart-verktoy').getBoundingClientRect().height), linjeEtter: g && g.nextElementSibling && g.nextElementSibling.className };
  });
  const b0 = await breddeInfo(br);
  sjekk('bredde: bryteren «Standard bredde | Hele bredden» står i kartets verktøyrad ved «Del lenke», som gruppe med aria-pressed',
    b0.gruppe === 'group' && b0.aria === 'Bredde på kartet' && b0.tekster.join('|') === 'Standard bredde|Hele bredden' && b0.trykket.join('|') === 'true|false' && b0.synlig && /kart-del/.test(b0.linjeEtter || '') && b0.verktoyH <= 70, JSON.stringify(b0));
  sjekk('bredde: standard bredde følger siden (høyst 1440 piksler)', b0.hoyre - b0.venstre <= 1440 - 80 && b0.venstre > 100, JSON.stringify([b0.venstre, b0.hoyre]));
  await bilde(br, '23-bredde-standard');
  await br.click('.kart-bredde [data-bredde="hel"]');
  await rolig(br);
  const b1 = await breddeInfo(br);
  sjekk('bredde: «Hele bredden» gir kartet hele vinduet (16 px fra kanten), og kartet er tegnet om bredere',
    b1.venstre === 16 && b1.hoyre === b1.vb - 16 && b1.mw > b0.mw + 200 && b1.rull <= 0, JSON.stringify([b1.venstre, b1.hoyre, b1.vb, b0.mw, b1.mw, b1.rull]));
  sjekk('bredde: bryteren viser valget, fokus står på knappen, og valget er lagret', b1.trykket.join('|') === 'false|true' && b1.fokus === 'Hele bredden' && b1.lagret === '1', JSON.stringify(b1));
  sjekk('bredde: resten av siden står som før, og «Full sidebredde» er urørt', b1.h1 === b0.h1 && b1.filter === b0.filter && b1.side === null && !b1.fullSide, JSON.stringify([b0.h1, b1.h1, b0.filter, b1.filter, b1.side]));
  await bilde(br, '24-bredde-hel');
  // mørkt tema: den valgte knappen skiller seg tydelig fra den andre
  await br.evaluate(() => { document.documentElement.dataset.tema = 'kontrollrom'; });
  const morkB = await br.evaluate(() => { const [s, h] = document.querySelectorAll('.kart-bredde button'); const cs = (e) => getComputedStyle(e);
    return { valgtBg: cs(h).backgroundColor, valgtFg: cs(h).color, annenBg: cs(s).backgroundColor, flate: cs(document.querySelector('.kart-flate')).backgroundColor }; });
  sjekk('bredde: i mørkt tema (Kontrollrom) skiller den valgte knappen seg ut', morkB.valgtBg !== morkB.annenBg && morkB.valgtBg !== morkB.valgtFg, JSON.stringify(morkB));
  await bilde(br, '25-bredde-hel-mork');
  await br.evaluate(() => { document.documentElement.dataset.tema = 'petrol'; });
  // valget huskes etter ny innlasting
  await br.reload();
  await br.waitForFunction(() => window.__datakart && window.__datakart.valgt());
  await rolig(br);
  const b2 = await breddeInfo(br);
  sjekk('bredde: «Hele bredden» huskes etter ny innlasting', b2.venstre === 16 && b2.hoyre === b2.vb - 16 && b2.trykket.join('|') === 'false|true' && b2.mw === b1.mw, JSON.stringify([b2.venstre, b2.hoyre, b2.mw, b1.mw]));
  // maksimert kart: fyller vinduet som før, og bryteren er skjult
  await br.click('.kart-maks-knapp');
  await rolig(br);
  const bm = await br.evaluate(() => { const r = document.querySelector('#kart-rot').getBoundingClientRect(); return { x: r.left, w: Math.round(r.width), vw: innerWidth, bryter: document.querySelector('.kart-bredde').checkVisibility() }; });
  sjekk('bredde: maksimert kart fyller vinduet også med «Hele bredden», og bryteren er skjult', bm.x === 0 && bm.w === bm.vw && !bm.bryter, JSON.stringify(bm));
  await br.keyboard.press('Escape');
  await rolig(br);
  // tilbake til standard bredde med tastaturet
  await br.focus('.kart-bredde [data-bredde="standard"]');
  await br.keyboard.press('Enter');
  await rolig(br);
  const b3 = await breddeInfo(br);
  sjekk('bredde: «Standard bredde» (med tastaturet) gir samme bredde som før', b3.venstre === b0.venstre && b3.hoyre === b0.hoyre && b3.mw === b0.mw && b3.trykket.join('|') === 'true|false' && b3.lagret === '0' && b3.fokus === 'Standard bredde', JSON.stringify([b3.venstre, b3.hoyre, b3.mw, b0.mw]));
  // uavhengig av «Full sidebredde»: med den på er standard bredde sidens bredde, og hele bredden går helt ut
  await br.click('#innst-knapp');
  await br.evaluate(() => document.querySelector('#bredde-bryter').click());
  await br.keyboard.press('Escape');
  await br.waitForTimeout(250);
  await rolig(br);
  const b4 = await breddeInfo(br);
  await br.click('.kart-bredde [data-bredde="hel"]');
  await rolig(br);
  const b5 = await breddeInfo(br);
  sjekk('bredde: uavhengig av «Full sidebredde» (standard følger siden, hele bredden går 16 px fra kanten)', b4.fullSide && b4.trykket[0] === 'true' && b4.venstre > 16 && b5.venstre === 16 && b5.hoyre === b5.vb - 16 && b5.side === '1' && b5.lagret === '1', JSON.stringify([b4.venstre, b5.venstre, b5.hoyre, b5.vb]));
  // filterboksene på Endringer ligger i en nedtrekksmeny
  await br.goto(BASIS + '/#/endringer'); await br.waitForSelector('#endr-liste section');
  sjekk('bunnteksten har knapper til LinkedIn og Facebook-siden, som åpnes i nytt vindu', await br.evaluate(() => [...document.querySelectorAll('.bunn-knapper a')].map((x) => x.textContent + ' ' + new URL(x.href).hostname + ' ' + x.target + ' ' + x.rel).join('|')) === 'LinkedIn (åpnes i nytt vindu) www.linkedin.com _blank noopener|Facebook (åpnes i nytt vindu) www.facebook.com _blank noopener');
  sjekk('bunnteksten har lenker til Om tjenesten, Nyheter, tips og triks, Endringer og Gi tilbakemelding', await br.evaluate(() => [...document.querySelectorAll('#bunn-data a')].map((x) => adr(x.getAttribute('href'))).join()) === '#/om,#/tips,#/endringer,#/tilbakemelding');
  await br.setViewportSize({ width: 1280, height: 800 });
  sjekk('Endringer: grafen går i full bredde, og filteret starter på linje med det første innlegget, til høyre for listen', await br.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(), f = r('#endr-filter-plass .endr-panel'), k = r('#endr-liste .kort'), g = r('#endr-graf'); return Math.abs(f.top - k.top) <= 1 && f.left > k.right && Math.abs(g.right - f.right) <= 1 && Math.abs(g.left - r('#endr-liste').left) <= 1; }));
  sjekk('Endringer: nye navn, beskrivelser, tjenesteeiere og «Under utvikling» er ikke valgt fra start', await br.evaluate(() => [...document.querySelectorAll('.endr-panel input:not(:checked)')].map((x) => x.value).join()) === 'utvikling,navn,tekst,eiere');
  sjekk('Endringer: filteret er delt i tre navngitte grupper', await br.evaluate(() => [...document.querySelectorAll('.endr-panel fieldset')].map((f) => f.querySelector('legend').textContent + ' ' + f.querySelectorAll('input').length).join()) === 'Tjenester 4,Tilganger 4,Annet 3');
  sjekk('Endringer: datoen har ikke punktum, kort måned, og hele måneden for skjermlesere', await br.evaluate(() => { if (!/^\d+$/.test(document.querySelector('.tl-dato b').textContent)) return false; const [kort, hel] = [...document.querySelectorAll('.tl-dato b ~ span')].map((x) => x.textContent); return /^\S{3} \d{4}$/.test(kort) && hel.startsWith(kort.slice(0, 3)) && hel.endsWith(kort.slice(3)); }), await br.locator('.tl-dato').first().innerText());
  await br.setViewportSize({ width: 1280, height: 800 });
  await br.evaluate(() => scrollTo(0, 1500)); await br.waitForTimeout(200);
  sjekk('Endringer: hele filteret kan nås når listen rulles i et lavt vindu', await br.evaluate(() => { const r = document.querySelector('#endr-filter-plass .endr-valg').getBoundingClientRect(); return r.top > 0 && r.bottom <= innerHeight; }));
  await br.evaluate(() => scrollTo(0, 0));
  await br.click('.endr-panel label >> nth=0', { position: { x: 5, y: 18 } });
  sjekk('Endringer: et klikk ved kanten av brikken slår valget av', await br.evaluate(() => !document.querySelector('.endr-panel input').checked && !adr().includes('vis=ny')));
  await br.setViewportSize({ width: 800, height: 900 });
  const ef = [await br.isVisible('.endr-panel')];
  await br.click('.endr-filter summary'); await br.click('.endr-valg button >> nth=1');
  ef.push(await br.isVisible('.endr-panel'), await br.locator('#endr-liste section').count());
  await br.keyboard.press('Escape'); ef.push(await br.isVisible('.endr-panel'), await br.evaluate(() => document.activeElement.tagName));
  sjekk('Endringer: på smal skjerm er filteret lukket fra start, «Skjul alle» tømmer listen, og Esc lukker med fokus på knappen', ef.join() === 'false,true,0,false,SUMMARY', ef.join());
  await br.setViewportSize({ width: 1280, height: 720 });
  // lenkene i endringsloggen og «Historikk» på siden til en pakke
  {
    const es = await bk.newPage();
    const tid = '2026-12-01T10:00:00+00:00';
    const pakke = ['pakke', 'regnskapsforer-lonn', 'Regnskapsfører lønn'];
    const mal = (await (await es.request.get(BASIS + '/api/endringer')).json());
    const linjer = [
      { tid, kat: 'tilgang', type: 'tjeneste', id: 'prove-a', navn: 'Prøve A', eier: 'Prøveetaten', eierId: null, tekst: 'Lagt til: P0, P1, P2, P3, P4 og 2 til', ref: [0, 1, 2, 3, 4, 5, 6].map((i) => ['pakke', i === 1 ? null : 'p' + i, 'P' + i]) },
      { tid, kat: 'ny', type: 'tjeneste', id: 'prove-b', navn: 'Prøve B', eier: 'Annen etat', eierId: null, tekst: '', ref: [pakke] },
    ];
    await es.route('**/api/endringer*', (r) => r.fulfill({ json: Array.isArray(mal) ? linjer : { ...mal, [Object.keys(mal).find((k) => Array.isArray(mal[k]))]: linjer } }));
    await es.goto(BASIS + '/#/endringer'); await es.waitForSelector('#endr-liste section');
    const l = await es.evaluate(() => { const d = document.querySelector('#endr-liste details'); return { alle: [...document.querySelectorAll('#endr-liste a[href^="/pakke/p"]')].map((a) => a.textContent).join(), sum: d && d.querySelector('summary').textContent, rest: d && d.querySelectorAll('li').length }; });
    sjekk('Endringer: objektene i en linje er lenker, resten står bak «Vis 2 til», og et objekt som ikke finnes, er uten lenke', l.alle === 'P0,P2,P3,P4,P5,P6' && l.sum === 'Vis 2 til' && l.rest === 2, JSON.stringify(l));
    // to nye tjenester samme dag er én innførsel som åpnes, og grafen kan leses med piltastene
    linjer.push({ ...linjer[1], id: 'prove-c', navn: 'Aprøve C' }, { ...linjer[1], id: 'prove-d', navn: 'Prøve D', tid: '2026-11-29T10:00:00+00:00' });
    await es.reload(); await es.waitForSelector('.endr-fold');
    const f0 = await es.isVisible('text=Aprøve C');
    await es.click('.endr-fold > details > summary');
    sjekk('Endringer: «2 nye tjenester» viser tjenestene når den åpnes', !f0 && await es.isVisible('text=Aprøve C') && /^Aprøve C/.test((await es.textContent('.endr-fold .endr-nye li')).trim()) && /2 nye tjenester/.test(await es.textContent('.endr-fold summary')));
    const graf = [await es.textContent('.graf output')];
    await es.focus('.graf input');
    for (let i = 0; i < 2; i++) { await es.keyboard.press('ArrowLeft'); graf.push(await es.getAttribute('.graf input', 'aria-valuetext')); }
    sjekk('Endringer: grafen har alle dagene, også de uten endringer', graf.join() === 'tirsdag 1. desember: 3 endringer,mandag 30. november: 0 endringer,søndag 29. november: 1 endring', graf.join());
    // forsiden: én linje per dag. Samme tjeneste to ganger telles én gang, og lenken går til dagen i loggen
    linjer.push({ ...linjer[0], kat: 'status', tekst: 'Ny status: Fullført' }, { ...linjer[0], kat: 'pakker', type: 'pakke', id: 'p0' }, { ...linjer[0], kat: 'borte', id: null, navn: 'Prøve E' }, { ...linjer[0], kat: 'tekst', id: 'prove-f' }, { ...linjer[0], kat: 'navn', id: 'prove-g' });
    await es.goto(BASIS + '/'); await es.waitForSelector('#forside-endr-t');
    const dager = await es.evaluate(() => [...document.querySelectorAll('[aria-labelledby="forside-endr-t"] li')].map((x) => [...x.querySelectorAll(':scope > :not(.rad-ik)')].map((y) => y.textContent).join(': ')).join(' | '));
    sjekk('forsiden: siste endringer har datoen øverst og én oppsummering per dag', dager === '1. desember: 2 nye tjenester, 1 tjeneste fjernet, endringer i 1 pakke, endret tilgang til 1 tjeneste og 1 tjeneste satt til «Fullført»: Prøveetaten og Annen etat | 29. november: 1 ny tjeneste: Annen etat', dager);
    await es.click('[aria-labelledby="forside-endr-t"] li:nth-child(2)', { force: true }); await es.waitForSelector('#endr-liste section');
    sjekk('forsiden: hele listen med siste endringer er én lenke til Endringer', new URL(es.url()).pathname === '/endringer', es.url());
    await es.goto(BASIS + '/#/pakke/regnskapsforer-lonn'); await es.waitForSelector('#nytt li');
    sjekk('Historikk: hver rad har ikon', await es.evaluate(() => { const n = document.querySelectorAll('#nytt li > time').length; return n > 0 && document.querySelectorAll('#nytt .nytt-rad > .rad-ik svg').length === n; }));
    sjekk('Historikk: siden til pakken viser tjenesten som er ny i den', /Prøve B/.test(await es.textContent('#nytt')) && !/Prøve A/.test(await es.textContent('#nytt')), await es.textContent('#nytt'));
    await es.goto(BASIS + '/#/tjeneste/ske-innrapportering-amelding'); await es.waitForFunction(() => document.querySelector('#nytt-t')?.textContent === 'Historikk');
    const hist = await es.$$eval('#nytt li', (l) => l.map((x) => x.textContent.trim()));
    sjekk('Historikk på siden til en tjeneste: datoene fra Altinn, nyeste først', /Sist oppdatert i Altinn/.test(hist.at(-2)) && /^15\. desember 2025\s*Registrert i Altinn$/.test(hist.at(-1)), hist.join(' | '));
    await es.close();
  }
  // gamle lagrede valg for figuren ryddes bort. «Nullstill» gjelder kartet.
  await br.evaluate(() => { localStorage.setItem('navigator-figur-bredde', '1'); localStorage.setItem('navigator-figur-vist', '1'); });
  await br.goto(BASIS + '/#/'); await br.reload();
  await rolig(br);
  sjekk('forsiden: de gamle nøklene for figuren er ryddet bort', await br.evaluate(() => ['bredde', 'vist'].every((k) => localStorage.getItem('navigator-figur-' + k) === null)));
  await br.click('#innst-knapp');
  await br.click('#nullstill');
  await rolig(br);
  sjekk('bredde: «Nullstill innstillinger» fjerner det lagrede valget', await br.evaluate(() => localStorage.getItem('navigator-kart-bredde') === null));
  sjekk('bredde: nøkkelen står blant de lagrede innstillingene på Om-siden', await (async () => { await br.goto(BASIS + '/#/om/personvern'); await br.waitForSelector('#om-personvern'); return br.evaluate(() => /navigator-kart-bredde/.test(document.querySelector('#om-personvern').textContent) && !/figur-bredde/.test(document.querySelector('#om-personvern').textContent)); })());
  // Innstillinger-panelet ligger helt innenfor vinduet på alle bredder, også på forsiden.
  // Fra 901 px står knappen til høyre i toppfeltet på forsiden som på de andre sidene.
  {
    const avvik = [];
    for (const w of [760, 900, 1024, 1100, 1280, 1400, 1600, 1920]) {
      await br.setViewportSize({ width: w, height: 900 });
      for (const h of ['#/', '#/pakke/a-ordning']) {
        await br.goto(BASIS + '/' + h);
        await br.waitForSelector('#innst-knapp');
        await br.click('#innst-knapp');
        await br.waitForSelector('#innst-panel:not([hidden])');
        const m = await br.evaluate(() => { const k = document.querySelector('#innst-knapp').getBoundingClientRect(), p = document.querySelector('#innst-panel').getBoundingClientRect();
          return { knapp: Math.round(k.left), venstre: Math.round(p.left), hoyre: Math.round(p.right), vb: document.documentElement.clientWidth }; });
        if (m.venstre < 0 || m.hoyre > m.vb || (w > 900 && m.knapp < m.vb / 2)) avvik.push(`${w} ${h} ${JSON.stringify(m)}`);
        await br.keyboard.press('Escape');
      }
    }
    sjekk('Innstillinger: panelet ligger innenfor vinduet på 760–1920 px, og knappen står til høyre fra 901 px (også på forsiden)', avvik.length === 0, avvik.join('; '));
  }
  // smal skjerm (mobil): kartet er allerede fullt, bryteren er skjult, og et lagret «Hele bredden» gir ingen vannrett rulling
  await br.evaluate(() => localStorage.setItem('navigator-kart-bredde', '1'));
  await br.setViewportSize({ width: 390, height: 800 });
  await br.goto(BASIS + '/#/datakart?valgt=pakke:regnskapsforer-lonn&nettverk=1');
  await br.waitForFunction(() => window.__datakart && window.__datakart.valgt());
  await rolig(br);
  const bs = await br.evaluate(() => { const r = document.querySelector('#kart-rot').getBoundingClientRect();
    return { venstre: Math.round(r.left), hoyre: Math.round(r.right), vb: document.documentElement.clientWidth, bryter: document.querySelector('.kart-bredde').checkVisibility(), rull: document.documentElement.scrollWidth - document.documentElement.clientWidth }; });
  sjekk('bredde: smal skjerm (390 px): bryteren er skjult, kartet følger sidens marg og ingenting ruller vannrett', !bs.bryter && bs.venstre === 20 && bs.hoyre === bs.vb - 20 && bs.rull <= 0, JSON.stringify(bs));
  await bilde(br, '27-bredde-smal');
  await bk.close();
  // ---------- temaøyene: klikk på et tema i tomt kart åpner temaet med alle tjenestene ----------
  /** Punkter (i vinduet) der en temaøy ligger øverst, per tema: { k: [antall, [x, y]] }. */
  const oyPunkter = (pg, alle) => pg.evaluate((alle) => {
    const fl = document.querySelector('.kart-flate').getBoundingClientRect(), ut = {};
    for (let y = Math.max(fl.top, 0) + 5; y < Math.min(fl.bottom, innerHeight); y += 10) for (let x = fl.left + 5; x < fl.right; x += 10) {
      const e = document.elementFromPoint(x, y); if (!e || !e.closest('.kart-svg')) continue;
      const k = alle ? [...e.parentNode.children].indexOf(e) : e.getAttribute('data-oy');
      if (e.tagName === 'path' && e.parentNode.closest('.kart-svg') && k != null && k >= 0 && (alle ? e.parentNode.parentNode.parentNode.classList.contains('kart-svg') : true)) (ut[k] = ut[k] || []).push([x, y]);
    }
    return Object.fromEntries(Object.entries(ut).map(([k, v]) => [k, [v.length, v[Math.floor(v.length / 2)]]]));
  }, !!alle);
  const oy = await kontekst.newPage();
  oy.on('pageerror', (e) => konsoll.push('pageerror (øy): ' + e.message));
  oy.on('console', (m) => { if (m.type() === 'error') konsoll.push('øy: ' + m.text()); });
  await oy.goto(BASIS + '/#/datakart?nettverk=1');
  await oy.waitForFunction(() => window.__datakart && document.querySelector('.kart-flate'));
  await dataFor(oy, 'alle');
  await rolig(oy);
  await oy.evaluate(() => { const f = document.querySelector('.kart-flate'); window.scrollTo(0, f.getBoundingClientRect().top + scrollY - 10); });
  await rolig(oy);
  const oyInfo = await oy.evaluate(() => { const K = window.__datakart.K; return { pers: K.D.th.findIndex((t) => t[0] === 'Personale'), uten: K.D.th.findIndex((t) => t[0] === 'Uten tema'),
    n: document.querySelectorAll('.kart-svg path[data-oy]').length, reg: K.D.reg.length, gyldige: K.D.reg.filter((g, k) => K.valid('t:' + k)).length };
  });
  sjekk('temaøy: i tomt kart kan alle temaøyer med tjenester klikkes, og ingen øy er et fokusstopp', oyInfo.n === oyInfo.gyldige && oyInfo.n > 20
    && await oy.evaluate(() => !document.querySelector('.kart-svg [tabindex], .kart-oy-lag [tabindex]') && document.querySelector('.kart-svg').getAttribute('aria-hidden') === 'true'), JSON.stringify(oyInfo));
  sjekk('temaøy: tomtilstanden og statusen sier at man kan klikke på et tema i kartet', await oy.evaluate(() => /Klikk på et tema i kartet/.test(document.querySelector('.kart-tom').textContent)
    && /Klikk på et tema i kartet, eller bruk «Velg klynge»/.test(document.querySelector('.kart-status').textContent)));
  let op = await oyPunkter(oy);
  const pPers = op[oyInfo.pers] && op[oyInfo.pers][1];
  sjekk('temaøy: Personale er synlig i kartet', !!pPers, Object.keys(op).join(','));
  // pekeren over øya: håndpeker, omriss og merkelapp med navn og antall
  await oy.mouse.move(pPers[0], pPers[1]);
  await oy.waitForTimeout(80);
  const oyHv = await oy.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y), tip = document.querySelector('.kart-oy-tip'), K = window.__datakart.K;
    return { cursor: getComputedStyle(e).cursor, omriss: (document.querySelector('.kart-oy-omriss').getAttribute('d') || '').length, tip: tip && !tip.hidden && tip.checkVisibility() ? tip.innerText : '',
      n: K.areaN(K.D.th.findIndex((t) => t[0] === 'Personale')), farge: getComputedStyle(document.querySelector('.kart-oy-omriss')).stroke };
  }, pPers);
  sjekk('temaøy: pekeren over øya gir håndpeker, omriss og merkelapp med temanavn og antall tjenester',
    oyHv.cursor === 'pointer' && oyHv.omriss > 10 && oyHv.tip.indexOf('Personale · ' + oyHv.n + ' tjenester') === 0 && /Klikk for å vise alle tjenestene/.test(oyHv.tip) && oyHv.farge && oyHv.farge !== 'none', JSON.stringify(oyHv));
  await bilde(oy, '23-temaoy-peker');
  // dra over kartet: ikke et klikk
  await oy.mouse.down();
  await oy.mouse.move(pPers[0] + 25, pPers[1] + 12, { steps: 4 });
  await oy.mouse.move(pPers[0], pPers[1], { steps: 4 });
  await oy.mouse.move(pPers[0] + 30, pPers[1], { steps: 4 });
  await oy.mouse.up();
  await rolig(oy);
  sjekk('temaøy: dra over øya endrer ikke valget', (await tilstand(oy)).sel === '');
  // pekeren ut av kartet: merkelappen forsvinner
  await oy.mouse.move(5, 5);
  sjekk('temaøy: merkelappen og omrisset forsvinner når pekeren forlater øya', await oy.evaluate(() => document.querySelector('.kart-oy-tip').hidden && !document.querySelector('.kart-oy-omriss').getAttribute('d')));
  // klikk: temaet åpnes som i «Velg klynge»
  await oy.mouse.click(pPers[0], pPers[1]);
  await rolig(oy);
  t = await tilstand(oy);
  const etter = await grafen(oy);
  sjekk('temaøy: klikk på Personale i tomt kart velger temaet (valgt=omrade:personale) og tegner tjenestene', t.sel === 't:' + oyInfo.pers && /valgt=omrade:personale(&|$)/.test(t.hash)
    && t.tittel === 'Personale' && etter && etter.tjenester > 0 && (await oy.inputValue('#kart-klynge')) === 't:' + oyInfo.pers, JSON.stringify({ sel: t.sel, hash: t.hash, tittel: t.tittel, tj: etter && etter.tjenester }));
  sjekk('temaøy: detaljskuffen lister tjenestene i temaet', await oy.evaluate(() => document.querySelectorAll('.kart-skuff .kart-rad').length > 0 && /tjeneste/i.test(document.querySelector('.kart-skuff').innerText)));
  sjekk('temaøy: øyene kan ikke klikkes og merkelappen er borte når noe er valgt', await oy.evaluate(() => !document.querySelector('[data-oy]') && !document.querySelector('.kart-oy-tip')));
  await bilde(oy, '24-temaoy-etter-klikk');
  // noe er valgt (en pakke): klikk på en temaøy endrer ikke valget
  await oy.evaluate(() => { location.hash = '#/datakart?valgt=pakke:regnskapsforer-lonn&nettverk=1'; });
  await oy.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().type === 'pakke');
  await rolig(oy);
  const opAlle = await oyPunkter(oy, true), fri = Object.values(opAlle).sort((a, b) => b[0] - a[0])[0];
  if (fri) { await oy.mouse.move(fri[1][0], fri[1][1]); await oy.mouse.click(fri[1][0], fri[1][1]); await rolig(oy); }
  t = await tilstand(oy);
  sjekk('temaøy: klikk på en øy når en pakke er valgt endrer ikke valget, og ingen håndpeker', !!fri && t.valgt && t.valgt.id === 'regnskapsforer-lonn'
    && await oy.evaluate(([x, y]) => getComputedStyle(document.elementFromPoint(x, y)).cursor !== 'pointer', fri[1]), JSON.stringify({ fri: fri && fri[1], valgt: t.valgt }));
  // «Uten tema» virker også
  await oy.click('.kart-verktoy button:has-text("Fjern valg")');
  await rolig(oy);
  op = await oyPunkter(oy);
  const pUten = op[oyInfo.uten] && op[oyInfo.uten][1];
  if (pUten) { await oy.mouse.click(pUten[0], pUten[1]); await rolig(oy); }
  t = await tilstand(oy);
  sjekk('temaøy: klikk på «Uten tema» velger det temaet', !!pUten && t.sel === 't:' + oyInfo.uten && t.tittel === 'Uten tema', JSON.stringify({ sel: t.sel, tittel: t.tittel }));
  // øy uten tjenester (Privatperson: Personale har ingen): ingen håndpeker, klikk gjør ingenting
  await oy.click('.kart-verktoy button:has-text("Fjern valg")');
  await dataFor(oy, 'person');
  await rolig(oy);
  // Øya som prøves: Personale når den er synlig i visningen, ellers en annen temaøy uten tjenester for Privatperson
  // (kortet «Ingen tjenester tegnet ennå» kan dekke en øy, avhengig av hvor temaene ligger i kartet).
  const alleOyer = await oyPunkter(oy, true);
  const tomK = await oy.evaluate((synlige) => { const K = window.__datakart.K, pers = K.D.th.findIndex((t) => t[0] === 'Personale');
    const uten = K.D.th.map((t, k) => k).filter((k) => !K.valid('t:' + k) && K.areaN(k) > 0 && synlige.includes(String(k)));
    return uten.includes(pers) ? pers : (uten.length ? uten[0] : pers); }, Object.keys(alleOyer));
  const tom = await oy.evaluate((k) => { const K = window.__datakart.K; return { k, navn: K.D.th[k][0], gyldig: K.valid('t:' + k), n: K.areaN(k), oy: !!document.querySelector('path[data-oy="' + k + '"]'), sel: K.state.sel }; }, tomK);
  const pTom = alleOyer[tom.k];
  if (pTom) { await oy.mouse.move(pTom[1][0], pTom[1][1]); await oy.waitForTimeout(80); }
  const tomHv = pTom ? await oy.evaluate(([x, y]) => ({ cursor: getComputedStyle(document.elementFromPoint(x, y)).cursor, tip: !document.querySelector('.kart-oy-tip').hidden }), pTom[1]) : null;
  if (pTom) { await oy.mouse.click(pTom[1][0], pTom[1][1]); await rolig(oy); }
  t = await tilstand(oy);
  sjekk('temaøy: øy uten tjenester for Privatperson (' + tom.navn + ') har ingen håndpeker og klikk gjør ingenting', !tom.gyldig && !tom.oy && !tom.sel && !!pTom && tomHv && tomHv.cursor !== 'pointer' && !tomHv.tip && t.sel === '',
    JSON.stringify({ tom, tomHv, sel: t.sel }));
  await dataFor(oy, 'alle');
  await oy.close();
  // smal skjerm og berøring: et trykk på en øy fungerer likt
  const oyM = await nettleser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const mob = await oyM.newPage();
  mob.on('pageerror', (e) => konsoll.push('pageerror (øy mobil): ' + e.message));
  mob.on('console', (m) => { if (m.type() === 'error') konsoll.push('øy mobil: ' + m.text()); });
  await mob.goto(BASIS + '/#/datakart?nettverk=1');
  await mob.waitForFunction(() => window.__datakart && document.querySelector('.kart-flate'));
  await rolig(mob);
  await mob.evaluate(() => { const lp = document.querySelector('.kart-lp .kart-ikonknapp'); if (lp) lp.click(); });
  await rolig(mob);
  await mob.evaluate(() => { const f = document.querySelector('.kart-flate'); window.scrollTo(0, f.getBoundingClientRect().top + scrollY - 10); });
  await rolig(mob);
  const mop = await oyPunkter(mob), mbest = Object.entries(mop).sort((a, b) => b[1][0] - a[1][0])[0];
  if (mbest) { await mob.touchscreen.tap(mbest[1][1][0], mbest[1][1][1]); await rolig(mob); }
  t = await tilstand(mob);
  sjekk('temaøy: smal skjerm (390 px), et trykk på en øy velger temaet og viser tjenestene', !!mbest && t.sel === 't:' + mbest[0] && /valgt=omrade:/.test(t.hash) && !!t.tittel
    && await mob.evaluate(() => document.documentElement.scrollWidth <= innerWidth), JSON.stringify({ k: mbest && mbest[0], sel: t.sel, hash: t.hash }));
  await bilde(mob, '25-temaoy-smal');
  await oyM.close();

  // ---------- rapporter: skriv ut og last ned (rapport.js) ----------
  console.log('Rapporter: utskriftsvisning og nedlasting i alle formater');
  const RS = require('./rapport-sjekk.js');
  const rk = await nettleser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  await rk.addInitScript(() => { if (!sessionStorage.getItem('rapport-init')) { localStorage.clear(); localStorage.setItem('navigator-tema', 'petrol'); sessionStorage.setItem('rapport-init', '1'); } });
  const rs = await rk.newPage();
  rs.on('pageerror', (e) => konsoll.push('pageerror (rapport): ' + e.message));
  rs.on('console', (m) => { if (m.type() === 'error') konsoll.push('rapport: ' + m.text()); });
  const rKlar = async () => { await rs.waitForTimeout(60); await rs.waitForFunction(() => !document.querySelector('#innhold[aria-busy]') && document.querySelector('#innhold .h1')); await rs.waitForTimeout(60); };
  /** Et ord med æøå fra dataene i rapporten (ikke fra faste tekster), så æøå i selve dataene sjekkes i alle formatene. */
  const aeoaOrd = () => rs.evaluate(async () => {
    const m = (await import(new URL('assets/rapport.js', location.origin + '/').href)).aktivModell();
    for (const s of m.seksjoner) for (const r of s.rader || []) for (const c of r) { const o = String(c).split(/\s+/).find((w) => /[æøåÆØÅ]/.test(w) && w.length > 3); if (o) return o.replace(/[,.;:()«»]/g, ''); }
    return null;
  });
  const OBJEKTER = [
    ['pakke', 'a-ordning', 'A-ordningen'],
    ['tjeneste', 'ske-innrapportering-amelding', 'Innrapportering A-melding'], // kan delegeres enkeltvis (enkelttilgang)
    ['eier', 'skatteetaten', 'Skatteetaten'],
    ['rolle', 'daglig-leder', 'Daglig leder'],
  ];
  await rs.goto(BASIS + '/#/');
  await rKlar();
  for (const [type, id, navn] of OBJEKTER) {
    await rs.evaluate((h) => { location.hash = h; }, `#/${type}/${id}`);
    await rKlar();
    sjekk(`rapport ${type}: knappen «Skriv ut og last ned» står på siden`, await rs.isVisible('#rapport-knapp') && /Skriv ut og last ned/.test(await rs.textContent('#rapport-knapp')));
    await rs.click('#rapport-knapp');
    await rs.waitForSelector('#rapport-visning');
    const fokus = await rs.evaluate(() => document.activeElement && document.activeElement.id);
    const m = await rs.evaluate(async () => { const x = (await import(new URL('assets/rapport.js', location.origin + '/').href)).aktivModell(); return { type: x.type, id: x.id, tittel: x.tittel, seksjoner: x.seksjoner.map((s) => s.tittel), kol: x.seksjoner.map((s) => s.kolonner || []) }; });
    sjekk(`rapport ${type}: modellen gjelder objektet (${navn}), og fokus står i dialogen`, m.type === type && m.id === id && m.tittel === navn && fokus === 'rapport-dialog-t', JSON.stringify({ m: [m.type, m.id, m.tittel], fokus }));
    sjekk(`rapport ${type}: seksjonene ${m.seksjoner.join(', ')}`, m.seksjoner.includes('Kilder') && m.seksjoner.length >= 2 && (type !== 'tjeneste' || m.seksjoner.includes('Enkelttilgang')));
    sjekk(`rapport ${type}: ingen merking av utfasede roller og tjenester`, !m.kol.flat().some((k) => /^Altinn [2]$/.test(k)) && !/Altinn [2]/.test(await rs.textContent('#rapport-dok')));
    const u = await RS.utskrift(rs);
    sjekk(`rapport ${type}: utskriftsvisningen viser alle seksjonene, bunnteksten og «Data hentet …», og bare rapporten skrives ut`, u.length === 0, u.join('; '));
    if (type === 'pakke') {
      await bilde(rs, '30-rapport-pakke-utskriftsvisning');
      await rs.emulateMedia({ media: 'print' });
      if (BILDER) await rs.screenshot({ path: path.join(BILDER, '31-rapport-pakke-utskrift.png'), fullPage: true });
      await rs.emulateMedia({ media: 'screen' });
    }
    const aeoa = await aeoaOrd();
    const filer = await RS.lastNedAlle(rs);
    for (const f of filer) {
      const avvik = RS.sjekkFil(f.format, f.buf, { navn, aeoa });
      sjekk(`rapport ${type} ${f.format.toUpperCase()}: ${f.filnavn} har riktig signatur, navnet og æøå («${aeoa || 'Fullmaktsområde'}»)`, f.filnavn === `navigatoren-${type}-${id}.${f.format}` && avvik.length === 0, avvik.join('; ') || f.filnavn);
    }
    const [pdf, html] = ['pdf', 'html'].map((f) => filer.find((x) => x.format === f).buf.toString('latin1'));
    sjekk(`rapport ${type}: nettadressene kan klikkes i PDF og HTML, men ikke maler med {id}`, /\/URI \(https:[^)]*resourcelist\)/.test(pdf) && /<a href="https:[^"]*resourcelist" target="_blank"/.test(html)
      && !/\/URI \([^)]*(\{|%7B)/.test(pdf) && !/<a href="[^"]*(\{|%7B)/.test(html));
    sjekk(`rapport ${type}: statuslinjen melder nedlastingen`, /er lastet ned/.test(await rs.textContent('#rapport-status')));
    await rs.keyboard.press('Escape');
    await rs.waitForSelector('#rapport-visning', { state: 'detached' });
    sjekk(`rapport ${type}: Escape lukker visningen og gir fokus tilbake til knappen`, await rs.evaluate(() => document.activeElement && document.activeElement.id === 'rapport-knapp' && !document.documentElement.classList.contains('rapport-aapen')));
  }
  // Utfasede roller og tjenester er fjernet: heller ikke et gammelt lagret valg (navigator-versjon=begge) gir felt eller kolonner for Altinn-versjon i rapportene.
  await rs.evaluate(() => { localStorage.setItem('navigator-versjon', 'begge'); location.hash = '#/rolle/daglig-leder'; location.reload(); });
  await rs.waitForLoadState('load');
  await rKlar();
  await rs.click('#rapport-knapp');
  await rs.waitForSelector('#rapport-visning');
  const ra = await rs.evaluate(async () => { const x = (await import(new URL('assets/rapport.js', location.origin + '/').href)).aktivModell(); return { harA2: 'a2' in x, felt: x.felt.map((f) => f[0]), lagret: localStorage.getItem('navigator-versjon') }; });
  sjekk('rapport for rolle med gammelt lagret valg: ingen Altinn-versjon i modellen, og valget er ryddet bort', !ra.harA2 && !ra.felt.includes('Altinn-versjon') && ra.lagret === null, JSON.stringify(ra));
  await rs.keyboard.press('Escape');
  await rs.evaluate(() => { location.hash = '#/pakke/a-ordning'; });
  await rKlar();
  await rs.click('#rapport-knapp');
  await rs.waitForSelector('#rapport-visning');
  sjekk('rapport for pakke: ingen kolonne eller tekst om utfasede roller og tjenester', await rs.evaluate(() => ![...document.querySelectorAll('#rapport-dok th')].some((t) => /Altinn ?[2]/.test(t.textContent)) && !/Altinn ?[2]|Altinn-versjon/.test(document.querySelector('#rapport-dok').textContent)));
  await rs.keyboard.press('Escape');

  // Datakart: rapport for det valgte objektet, og kartet som PNG og SVG.
  await rs.evaluate(() => { location.hash = '#/datakart?valgt=pakke:a-ordning&nettverk=1'; });
  await rs.waitForFunction(() => window.__datakart && document.querySelector('.kart-flate .kart-n'));
  await rolig(rs);
  sjekk('rapport i Datakart: knappen står i kartets hode', await rs.isVisible('#kart-rapport'));
  await rs.click('#kart-rapport');
  await rs.waitForSelector('#rapport-visning');
  const km = await rs.evaluate(async () => { const x = (await import(new URL('assets/rapport.js', location.origin + '/').href)).aktivModell(); return [x.type, x.id]; });
  sjekk('rapport i Datakart: rapporten gjelder det valgte (tilgangspakken A-ordningen), med knapper for PNG og SVG', km.join(':') === 'pakke:a-ordning' && await rs.isVisible('#rapport-bilde-png') && await rs.isVisible('#rapport-bilde-svg'), km.join(':'));
  const kb = await RS.lastNedAlle(rs, ['png', 'svg'], 'rapport-bilde-');
  for (const f of kb) {
    const avvik = RS.sjekkFil(f.format, f.buf, f.format === 'svg' ? { navn: 'A-ordningen' } : {});
    sjekk(`rapport i Datakart ${f.format.toUpperCase()}: ${f.filnavn} har riktig signatur${f.format === 'svg' ? ', navnene i kartet som tekst' : ''}`, /^navigatoren-pakke-a-ordning\.(png|svg)$/.test(f.filnavn) && avvik.length === 0, avvik.join('; ') || f.filnavn);
    if (BILDER) require('fs').writeFileSync(path.join(BILDER, '32-rapport-datakart.' + f.format), f.buf);
  }
  const svgTekst = kb[1].buf.toString('utf8');
  sjekk('rapport i Datakart SVG: lenkene (stier) og nodene er med, uten skript og hendelser', (svgTekst.match(/<path/g) || []).length > 10 && (svgTekst.match(/<rect/g) || []).length > 5 && !/<script|\son[a-z]+=/i.test(svgTekst));
  const kp = await RS.lastNedAlle(rs, ['pdf']);
  sjekk('rapport i Datakart PDF: rapporten for den valgte pakken', RS.sjekkFil('pdf', kp[0].buf, { navn: 'A-ordningen' }).length === 0);
  await rs.keyboard.press('Escape');
  await rs.evaluate(() => { location.hash = '#/datakart?nettverk=1'; });
  await rs.waitForFunction(() => adr() === '#/datakart?nettverk=1' && window.__datakart && !window.__datakart.valgt());
  await rolig(rs);
  await rs.click('#kart-rapport');
  await rs.waitForSelector('#rapport-visning');
  const km2 = await rs.evaluate(async () => (await import(new URL('assets/rapport.js', location.origin + '/').href)).aktivModell().type);
  const kf = await RS.lastNedAlle(rs, ['png'], 'rapport-bilde-');
  const kh = await RS.lastNedAlle(rs, ['html']);
  sjekk('rapport i Datakart uten valg: rapport for utsnittet og PNG av hele kartet', km2 === 'datakart' && RS.sjekkFil('png', kf[0].buf).length === 0 && RS.sjekkFil('html', kh[0].buf, { navn: 'Figurer' }).length === 0, km2);
  await rs.keyboard.press('Escape');
  // Fullmaktsområde valgt i Datakart og på siden #/omrade/{id}: rapporten har tabellen over pakkene i området.
  const OMR = 'skatt-avgift-regnskap-og-toll';
  await rs.evaluate((o) => { location.hash = '#/datakart?valgt=omrade:' + o + '&nettverk=1'; }, OMR);
  await rs.waitForFunction((o) => window.__datakart && window.__datakart.valgt() && window.__datakart.valgt().id === o, OMR);
  await rolig(rs);
  await rs.click('#kart-rapport');
  await rs.waitForSelector('#rapport-visning');
  const omR = await rs.evaluate(async () => { const x = (await import(new URL('assets/rapport.js', location.origin + '/').href)).aktivModell(); const t = x.seksjoner.find((s) => s.tittel === 'Tilgangspakker'); return { type: x.type, id: x.id, rader: t ? t.rader.length : 0 }; });
  sjekk('rapport i Datakart for et fullmaktsområde: tabellen over tilgangspakkene i området', omR.type === 'omrade' && omR.id === OMR && omR.rader > 0, JSON.stringify(omR));
  await rs.keyboard.press('Escape');
  await rs.evaluate((o) => { location.hash = '#/omrade/' + o; }, OMR);
  await rs.waitForSelector('#rapport-knapp[data-rapport="omrade"]');
  await rs.click('#rapport-knapp');
  await rs.waitForSelector('#rapport-visning');
  const oh = await RS.lastNedAlle(rs, ['html']);
  sjekk('rapport på siden for fullmaktsområdet: knappen finnes, og HTML-filen har pakkene', oh[0].filnavn === `navigatoren-omrade-${OMR}.html` && /<th scope="col">Tilgangspakke<\/th>/.test(oh[0].buf.toString('utf8')), oh[0].filnavn);
  await rs.keyboard.press('Escape');

  // Tilbake i nettleseren lukker utskriftsvisningen (den skal ikke bli stående over den forrige siden).
  await rs.evaluate(() => { location.hash = '#/'; });
  await rKlar();
  await rs.evaluate(() => { location.hash = '#/pakke/a-ordning'; });
  await rs.waitForSelector('#rapport-knapp[data-rapport="pakke"]');
  await rs.click('#rapport-knapp');
  await rs.waitForSelector('#rapport-visning');
  await rs.goBack();
  await rs.waitForSelector('#rapport-visning', { state: 'detached', timeout: 5000 }).catch(() => {});
  const tb = await rs.evaluate(() => ({ hash: adr(), apen: !!document.querySelector('#rapport-visning'), laas: document.documentElement.classList.contains('rapport-aapen') }));
  sjekk('rapport: Tilbake i nettleseren lukker utskriftsvisningen og låser ikke rullingen', (tb.hash === '#/' || tb.hash === '') && !tb.apen && !tb.laas, JSON.stringify(tb));

  // CSV: celler som begynner med =, +, - eller @ får en apostrof foran (formelinjeksjon), tall skrives som før.
  const csv = await rs.evaluate(async () => {
    const R = await import(new URL('assets/rapport.js', location.origin + '/').href);
    return R.tilCsv({ typeNavn: 'Tilgangsprofil', tittel: '=HYPERLINK("https://example.invalid";"Klikk")', felt: [['A', '+1+1'], ['B', '@SUM(A1)'], ['C', '-12'], ['D', '+47 22 00 00 00'], ['E', ' =1']], seksjoner: [{ tittel: 'T', kolonner: ['K'], rader: [['-2+3']] }], hentet: 'Data hentet', laget: '2026-01-01T00:00:00Z' });
  });
  const csvL = csv.replace(/^\ufeff/, '').split('\r\n');
  sjekk('rapport CSV: vern mot formelinjeksjon', csvL[0] === `Tilgangsprofil;"'=HYPERLINK(""https://example.invalid"";""Klikk"")"` && csvL[1] === "A;'+1+1" && csvL[2] === "B;'@SUM(A1)" && csvL[3] === 'C;-12' && csvL[4] === 'D;+47 22 00 00 00' && csvL[5] === "E;' =1" && csvL.includes("'-2+3"), csvL.slice(0, 9).join(' | '));
  await rk.close();

  // ---------- Datakart: klyngeoversikten og «Hvem eier hva» (standard i #/datakart; nettverkskartet er skjult bak nettverk=1) ----------
  console.log('Datakart: klyngeoversikten og «Hvem eier hva»');
  {
    const ok0 = konsoll.length;
    const ovk = await nettleser.newContext({ viewport: { width: 1440, height: 1000 } });
    const ov = await ovk.newPage();
    ov.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') konsoll.push('oversikt: ' + m.type() + ': ' + m.text()); });
    ov.on('pageerror', (e) => konsoll.push('oversikt: pageerror: ' + e.message));
    const graf = '#ov-rot .ov-graf .kart-g-boks';
    const tilOv = async (hash, sel = graf) => { await ov.evaluate((h) => { location.hash = h; }, hash); await ov.waitForFunction((h) => adr() !== h || !/valgt=/.test(h), hash); await ov.waitForSelector(sel); await rolig(ov); };
    /** Grafen i klyngeoversikten målt i siden: forminskning, rader, overlapp, kuttet tekst, piler og rulling. */
    const ovGraf = () => ov.evaluate(() => {
      const o = window.__oversikt, F = o.F, L = o.L, el = document.querySelector('.ov-graf'), ramme = el.querySelector('.ov-graf-ramme'), skala = el.querySelector('.ov-graf-skala');
      const bx = [...el.querySelectorAll('.kart-g-boks')].map((e) => e.getBoundingClientRect());
      let over = 0; for (let i = 0; i < bx.length; i++) for (let j = i + 1; j < bx.length; j++) { const a = bx[i], b = bx[j]; if (a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5) over++; }
      const rr = ramme.getBoundingClientRect(), sr = skala.getBoundingClientRect();
      const utenfor = bx.filter((b) => b.left < rr.left - 1 || b.right > rr.right + 1 || b.top < rr.top - 1 || b.bottom > rr.bottom + 1).length;
      const grupper = [...el.querySelectorAll('.kart-g-gruppe')], topper = [...new Set(grupper.map((g) => Math.round(g.getBoundingClientRect().top)))];
      const forste = grupper.filter((g) => Math.round(g.getBoundingClientRect().top) === Math.min(...topper)).length;
      const loddrett = []; for (let e = el; e && e !== document.body; e = e.parentElement) { const cs = getComputedStyle(e); if (/auto|scroll/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 1) loddrett.push(e.className); if (cs.height !== 'auto' && e.style.height && e !== ramme) loddrett.push('fast høyde: ' + e.className); }
      return { s: L.s, rader: topper.length, forste, grupper: grupper.length, gs: F.gs.length, over, utenfor, loddrett,
        hoyde: Math.round(rr.height), skalaHoyde: Math.round(sr.height), breddeRamme: Math.round(rr.width), plass: Math.round(el.clientWidth), rull: el.scrollWidth - el.clientWidth,
        kuttet: [...el.querySelectorAll('.kart-g-linje')].filter((e) => e.scrollWidth > e.clientWidth + 0.5).length,
        pilerOmr: el.querySelectorAll('path.kart-g-pil:not([data-si])').length, pilerTj: el.querySelectorAll('path.kart-g-pil[data-si]').length,
        medlemskap: F.ss.reduce((n, x) => n + x.gj.length, 0), tellerOk: F.gs.every((g) => { const vist = F.ss.filter((x) => x.gj.indexOf(g.j) >= 0).length, m = F.more.find((x) => x.j === g.j); return vist + (m ? m.n : 0) === g.n; }),
        utenNavn: [...el.querySelectorAll('.kart-g-boks')].filter((e) => !(e.getAttribute('aria-label') || '').trim()).length,
        sum: document.querySelector('.ov-sum').textContent, sideRull: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
    await ov.goto(BASIS + '/#/datakart');
    await ov.waitForSelector(graf, { timeout: 15000 });
    await rolig(ov);
    const st = await ov.evaluate(() => {
      const o = window.__oversikt, K = o.K, D = K.D; let best = -1, bn = -1;
      for (let k = 1; k < D.th.length; k++) if (!K.niva[k] && K.valid('t:' + k) && K.areaN(k) > bn) { bn = K.areaN(k); best = k; }
      return { hash: adr(), storst: D.id.th[best], valgt: o.S.ti === best && document.querySelector('.ov-chip').textContent.includes(D.th[best][0]), h1: document.querySelector('#innhold .h1').textContent,
        tidlig: /Tidlig versjon/.test(document.querySelector('#innhold').textContent) || !!document.querySelector('.kart-tidlig, .kart-ingress'), visning: [...document.querySelectorAll('[data-ov-visning]')].map((b) => b.textContent + '=' + b.getAttribute('aria-pressed')).join(','),
        gruppe: document.querySelector('.ov-visning').getAttribute('role'), ui: [...document.querySelectorAll('input[data-ov-ui]')].map((b) => b.closest('label').textContent + '=' + b.checked).join(','),
        nettverk: !!document.querySelector('.kart-flate, #kart-rot, #kart-klynge'), bredde: (document.querySelector('[data-ov-bredde][aria-pressed="true"]') || { getAttribute: () => '' }).getAttribute('aria-label'),
        kart: document.body.classList.contains('kart-modus'), tekst: document.body.innerText, vbKart: document.querySelector('#vb-kart').getAttribute('aria-current') };
    });
    sjekk('oversikt: #/datakart åpner klyngeoversikten for det største fullmaktsområdet, og adressen får området', st.hash === '#/datakart?omrade=' + st.storst && st.valgt, st.hash + ' / ' + st.storst);
    sjekk('oversikt: overskriften «Datakart», uten merknaden «Tidlig versjon …» og uten ingress i siden', st.h1 === 'Figurer' && !st.tidlig, st.h1);
    {
      // «Om figurene»: ingressen står i en forklaringsboble (hover, fokus og trykk; Esc lukker; pekeren kan flyttes inn i boblen)
      const om = () => ov.evaluate(() => { const m = document.querySelector('#kart-om-t'), k = document.querySelector('.kart-om'), t = document.querySelector('#boble') || document.createElement('i'), r = t.getBoundingClientRect(); return { vist: t.checkVisibility() && t.textContent === m.textContent, tekst: t.textContent,
        kobling: k.getAttribute('aria-describedby') === m.id && !!m.textContent, navn: k.textContent, inne: r.left >= 0 && r.right <= document.documentElement.clientWidth, x: r.left + 20, y: r.top + 20 }; });
      await ov.mouse.move(5, 5);
      const o0 = await om();
      await ov.hover('.kart-om'); await ov.waitForSelector('#boble:not([hidden])'); const o1 = await om();
      await ov.mouse.move(o1.x, o1.y, { steps: 4 }); await ov.waitForTimeout(300); const o2 = await om();
      await ov.keyboard.press('Escape'); const o3 = await om();
      await ov.mouse.move(5, 5); await ov.waitForTimeout(50);
      sjekk('Om figurene: boblen med ingressen er lukket fra start, vises ved hover, står når pekeren er over den, og Esc lukker den', !o0.vist && o1.vist && o2.vist && !o3.vist && o1.kobling && o1.inne && o1.navn === 'Om figurene' && /^Klyngeoversikten viser ett fullmaktsområde som et tre: .* så lenken kan deles\.$/.test(o1.tekst), JSON.stringify([o0.vist, o1.vist, o2.vist, o3.vist, o1.tekst.slice(0, 40)]));
      await ov.focus('#vb-roller'); await ov.focus('#innhold .h1'); await ov.keyboard.press('Tab'); const f1 = await om();
      const paa = await ov.evaluate(() => document.activeElement.classList.contains('kart-om'));
      await ov.keyboard.press('Escape'); const f2 = await om(); await ov.keyboard.press('Enter'); const f3 = await om(); await ov.keyboard.press('Enter'); const f4 = await om();
      sjekk('Om figurene: tastaturfokus viser boblen, Esc lukker, og Enter slår den av og på', paa && f1.vist && !f2.vist && f3.vist && !f4.vist, JSON.stringify([paa, f1.vist, f2.vist, f3.vist, f4.vist]));
      await ov.keyboard.press('Tab'); await ov.mouse.move(5, 5);
      await ov.click('.kart-om'); await ov.mouse.move(5, 5); await ov.waitForTimeout(300); const t1 = await om(); await ov.mouse.click(5, 300); const t2 = await om();
      sjekk('Om figurene: trykk lar boblen stå til man trykker utenfor', t1.vist && !t2.vist, JSON.stringify([t1.vist, t2.vist]));
      await ov.focus('#innhold .h1'); await ov.hover('.kart-om'); await ov.waitForSelector('#boble:not([hidden])'); const t3 = await om(); await ov.mouse.click(t3.x, t3.y); const t4 = await om();
      sjekk('Om figurene: et trykk i boblen lukker den ikke (teksten kan merkes)', t3.vist && t4.vist, JSON.stringify([t3.vist, t4.vist])); await ov.keyboard.press('Escape');
      await ov.click('.kart-om'); const omA = await tilgjengelighet(ov); sjekk('tilgjengelighet: Datakart med «Om figurene» åpen', omA.length === 0, beskrivBrudd(omA)); await ov.keyboard.press('Escape'); await ov.mouse.move(5, 5);
    }
    sjekk('oversikt: bryteren «Klyngeoversikt | Hvem eier hva | ArchiMate» (gruppe med aria-pressed)', st.visning === 'Klyngeoversikt=true,Hvem eier hva=false,ArchiMate=false' && st.gruppe === 'group', st.visning);
    sjekk('oversikt: underinndelingen «Pakke (Altinn) | Leverandør | Ressurstype» (radioknapper under «Tilpass»)', st.ui === 'Pakke (Altinn)=true,Leverandør=false,Ressurstype=false', st.ui);
    sjekk('oversikt: nettverkskartet tegnes ikke, og «Vis på kartet (faste plasser)» finnes ikke', !st.nettverk && !/Vis på kartet|faste plasser/.test(st.tekst));
    sjekk('oversikt: «Hele bredden» er standard, og Datakart er valgt i bryteren', st.bredde === 'Hele bredden' && st.vbKart === 'page', st.bredde);
    // stort område: forminsket, bredt tre i jevne rader, ingen egen rulling, høyden følger forminskningen
    let gS = await ovGraf();
    sjekk('oversikt (største område): grafen er forminsket (0,5–1) og vist som et bredt tre (mange grupper side om side)', gS.s < 1 && gS.s >= 0.45 && gS.forste >= 5 && gS.rader <= 4 && /forminsket til \d+ %/.test(gS.sum), JSON.stringify({ s: gS.s, rader: gS.rader, forste: gS.forste, g: gS.grupper }));
    sjekk('oversikt: ingen egen loddrett rulling og ingen fast høyde; høyden følger forminskningen', gS.loddrett.length === 0 && Math.abs(gS.hoyde - gS.skalaHoyde) <= 2, JSON.stringify({ l: gS.loddrett, h: gS.hoyde, sh: gS.skalaHoyde }));
    sjekk('oversikt: grafen får plass i bredden (ingen vannrett rulling, verken i grafen eller siden)', gS.rull <= 0 && gS.sideRull <= 0 && gS.breddeRamme <= gS.plass, JSON.stringify({ r: gS.rull, b: gS.breddeRamme, p: gS.plass }));
    sjekk('oversikt: ingen bokser over hverandre eller utenfor rammen, ingen kuttet tekst, alle bokser har aria-label', gS.over === 0 && gS.utenfor === 0 && gS.kuttet === 0 && gS.utenNavn === 0, JSON.stringify({ o: gS.over, u: gS.utenfor, k: gS.kuttet, n: gS.utenNavn }));
    sjekk('oversikt: én pil fra området til hver gruppe og én fra hver gruppe til hver tjeneste den gir; «+ N flere» stemmer', gS.pilerOmr === gS.gs && gS.pilerTj === gS.medlemskap && gS.tellerOk, gS.pilerOmr + ' + ' + gS.pilerTj);
    await bilde(ov, '50-oversikt-storste-omrade');
    // lite område: naturlig størrelse, alle gruppene på én rad
    await tilOv('#/datakart?omrade=administrere-tilganger');
    let gA = await ovGraf();
    sjekk('oversikt (Administrere tilganger): naturlig størrelse, alle gruppene på én rad', gA.s === 1 && gA.rader === 1 && gA.forste === gA.grupper && gA.over === 0 && gA.loddrett.length === 0, JSON.stringify({ s: gA.s, r: gA.rader, g: gA.grupper }));
    // Skatt, avgift, regnskap og toll
    await tilOv('#/datakart?omrade=skatt-avgift-regnskap-og-toll');
    gS = await ovGraf();
    sjekk('oversikt (Skatt, avgift, regnskap og toll): bredt tre, ingen overlapp, ingen egen rulling', gS.forste >= 5 && gS.over === 0 && gS.utenfor === 0 && gS.loddrett.length === 0 && gS.rull <= 0 && gS.pilerTj === gS.medlemskap, JSON.stringify({ s: gS.s, r: gS.rader, f: gS.forste }));
    // alle områdene og underinndelingene: teksten forminskes aldri under 70 % på skrivebordet, heller ikke i et bredere vindu
    const lesbar = async () => ov.evaluate(() => { const o = window.__oversikt, ut = []; const ti0 = o.S.ti, ui0 = o.S.ui;
      const K = o.K; [...K.D.th.keys()].filter((k) => k > 0 && K.valid('t:' + k)).forEach((ti) => ['p', 'e', 'y'].forEach((u) => { o.gaa({ ti, ui: u, mk: '' }); const el = document.querySelector('.ov-graf');
        ut.push({ s: o.L.s, rull: el.scrollWidth - el.clientWidth, b: document.querySelector('.ov-graf-ramme').getBoundingClientRect().width, p: el.clientWidth, kol: o.L.kol, ng: o.F.ng }); }));
      o.gaa({ ti: ti0, ui: ui0, mk: '' }); return ut; });
    for (const bredde of [1440, 1800]) {
      await ov.setViewportSize({ width: bredde, height: 1000 }); await ov.waitForTimeout(250);
      const ls = await lesbar(), min = Math.min(...ls.map((x) => x.s)), ille = ls.filter((x) => x.rull > 0 || x.b > x.p + 1 || (x.s < 1 && x.kol < Math.min(3, x.ng)));
      sjekk(`oversikt (${bredde} px): alle ${ls.length} trær forminskes høyst til 70 % (minst ${Math.round(min * 100)} %), får plass i bredden og har minst tre grupper side om side`, min >= 0.7 && ille.length === 0, JSON.stringify(ille.slice(0, 3)));
    }
    await ov.setViewportSize({ width: 1440, height: 1000 }); await ov.waitForTimeout(250);
    // smalere vindu: regnes ut på nytt
    await ov.setViewportSize({ width: 1000, height: 900 });
    await ov.waitForFunction((s) => window.__oversikt.L.s !== s || window.__oversikt.L.kol !== undefined && document.querySelector('.ov-graf-ramme').getBoundingClientRect().width <= document.querySelector('.ov-graf').clientWidth, gS.s);
    await ov.waitForTimeout(250);
    const gSm = await ovGraf();
    sjekk('oversikt: endret vindusbredde gir ny utregning (grafen får fortsatt plass, ingen overlapp)', gSm.plass < gS.plass && gSm.breddeRamme <= gSm.plass && gSm.over === 0 && gSm.rull <= 0 && Math.abs(gSm.hoyde - gSm.skalaHoyde) <= 2, JSON.stringify({ s: gSm.s, p: gSm.plass, b: gSm.breddeRamme }));
    await ov.setViewportSize({ width: 1440, height: 1000 });
    await ov.waitForFunction((p) => document.querySelector('.ov-graf').clientWidth > p, gSm.plass);
    // underinndeling og områdevelger
    await velgUi(ov, 'e');
    await ov.waitForFunction(() => adr() === '#/datakart?omrade=skatt-avgift-regnskap-og-toll&u=e' && document.querySelector('.kart-g-gruppe.kart-g-e'));
    sjekk('oversikt: «Leverandør» deler inn etter tjenesteeier og står i adressen; Esc lukker «Tilpass» og gir fokus til knappen', await ov.evaluate(() => document.querySelector('[data-ov-ui="e"]').checked && /underinndelt etter leverandør/.test(document.querySelector('#ov-kl-t').textContent)
      && document.querySelector('#ov-tilpass-panel').hidden && document.activeElement.id === 'ov-tilpass' && document.querySelector('#ov-tilpass').getAttribute('aria-expanded') === 'false'));
    await velgUi(ov, 'y');
    await ov.waitForFunction(() => adr() === '#/datakart?omrade=skatt-avgift-regnskap-og-toll&u=y' && document.querySelector('.kart-g-gruppe'));
    await velgUi(ov, 'p');
    await ov.waitForFunction(() => adr() === '#/datakart?omrade=skatt-avgift-regnskap-og-toll');
    sjekk('oversikt: «Ressurstype» og tilbake til «Pakke (Altinn)»', true);
    await visFor(ov, 'Personale', 'Område');
    await ov.waitForFunction(() => adr() === '#/datakart?omrade=personale' && /^Personale/.test(document.querySelector('#ov-kl-t').textContent));
    await ov.goBack();
    await ov.waitForFunction(() => adr() === '#/datakart?omrade=skatt-avgift-regnskap-og-toll' && /^Skatt, avgift/.test(document.querySelector('#ov-kl-t').textContent));
    sjekk('oversikt: området valgt i «Vis for» står i adressen, og Tilbake gir forrige område', true);
    // «Vis for» beholder underinndelingen når et område velges (som den gamle områdevelgeren)
    await velgUi(ov, 'e');
    await ov.waitForFunction(() => adr() === '#/datakart?omrade=skatt-avgift-regnskap-og-toll&u=e');
    await visFor(ov, 'Personale', 'Område');
    await ov.waitForFunction(() => /^#\/datakart\?omrade=personale/.test(adr()) && /^Personale/.test(document.querySelector('#ov-kl-t').textContent));
    const uiBeholdt = await ov.evaluate(() => ({ h: adr(), t: document.querySelector('#ov-kl-t').textContent }));
    sjekk('oversikt: et område valgt i «Vis for» beholder underinndelingen (Leverandør, u=e)', uiBeholdt.h === '#/datakart?omrade=personale&u=e' && /underinndelt etter leverandør/.test(uiBeholdt.t), JSON.stringify(uiBeholdt));
    await ov.goBack();
    await ov.waitForFunction(() => adr() === '#/datakart?omrade=skatt-avgift-regnskap-og-toll&u=e');
    await velgUi(ov, 'p');
    await ov.waitForFunction(() => adr() === '#/datakart?omrade=skatt-avgift-regnskap-og-toll');
    // markere en gruppe, fremheving ved pekeren, fjerne markeringen
    await ov.click('.kart-g-gruppe[data-key="G:0"]');
    await ov.waitForFunction(() => /&merk=pakke:/.test(adr()) && document.querySelector('.kart-g-gruppe[aria-pressed="true"]'));
    const mk = await ov.evaluate(() => ({ hash: adr(), on: document.querySelectorAll('.kart-g-tjeneste.on').length, dim: document.querySelectorAll('.kart-g-tjeneste.dim').length, linje: document.querySelector('.ov-markert').textContent, lenke: adr(document.querySelector('.ov-markert .kart-lenke').getAttribute('href')) }));
    sjekk('oversikt: klikk på en gruppe markerer den (tjenestene fremheves, resten tones ned), med lenke til pakken', mk.on > 0 && mk.dim > 0 && /^Markert:?\s/.test(mk.linje) && /^#\/pakke\//.test(mk.lenke) && mk.hash.endsWith(mk.lenke.replace('#/pakke/', 'merk=pakke:')), JSON.stringify(mk));
    const hov = await ov.evaluate(() => { const g = document.querySelector('.kart-g-gruppe[data-key="G:1"]'); g.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      const r = { g: g.classList.contains('on'), on: [...document.querySelectorAll('.kart-g-tjeneste.on')].every((e) => e.dataset.gj.split(' ').includes('1')) };
      g.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })); return r; });
    sjekk('oversikt: pekeren over en gruppe fremhever bare dens tjenester', hov.g && hov.on, JSON.stringify(hov));
    await ov.click('[data-ov-fjern]');
    await ov.mouse.move(5, 5);   // grafen flytter seg opp når linjen forsvinner; pekeren skal ikke stå over en gruppe
    await ov.waitForFunction(() => adr() === '#/datakart?omrade=skatt-avgift-regnskap-og-toll' && !document.querySelector('.kart-g-gruppe[aria-pressed="true"]'));
    sjekk('oversikt: «Fjern markeringen»', await ov.evaluate(() => document.querySelector('.ov-markert').hidden && !document.querySelector('.kart-g-boks.dim')));
    // gamle lenker (valgt=) og ugyldige verdier
    for (const [inn, ut, navn] of [['valgt=omrade:personale', /^#\/datakart\?omrade=personale$/, 'område'], ['valgt=pakke:a-ordning', /^#\/datakart\?omrade=[a-z-]+&merk=pakke:a-ordning$/, 'pakke'],
      ['valgt=tjeneste:ske-innrapportering-amelding', /^#\/datakart\?omrade=[a-z-]+&merk=tjeneste:ske-innrapportering-amelding$/, 'tjeneste'], ['valgt=eier:skatteetaten', /^#\/datakart\?omrade=[a-z-]+&u=e&merk=eier:skatteetaten$/, 'tjenesteeier'],
      ['valgt=rolle:daglig-leder', /^#\/datakart\?omrade=forhold-ved-virksomheten&merk=rolle:daglig-leder&fra=rolle$/, 'rolle (pakkene rollen gir)'], ['valgt=sok:lønn', new RegExp('^#/datakart\\?omrade=' + st.storst + '$'), 'søk (standard)'],
      ['valgt=pakke:finnes-ikke', new RegExp('^#/datakart\\?omrade=' + st.storst + '$'), 'ukjent pakke (standard)'], ['omrade=finnes-ikke&u=z&merk=pakke:a-ordning', new RegExp('^#/datakart\\?omrade=' + st.storst + '$'), 'ukjent område (standard)'],
      ['visning=eiere&celle=finnes~ikke', /^#\/datakart\?visning=eiere$/, 'ukjent celle']]) {
      await ov.evaluate(() => { location.hash = '#/'; });
      await ov.waitForSelector('#innhold .forside');
      await ov.evaluate((h) => { location.hash = '#/datakart?' + h; }, inn);
      await ov.waitForFunction((h) => adr() !== '#/datakart?' + h || false, inn, { timeout: 5000 }).catch(() => {});
      await ov.waitForSelector(/visning=eiere/.test(inn) ? '#ov-rot .ov-rutenett' : graf);
      await rolig(ov);
      const r = await ov.evaluate(() => ({ hash: adr(), mk: (document.querySelector('.ov-markert:not([hidden])') || {}).textContent || '', tj: (document.querySelector('.kart-g-tjeneste.on') || {}).dataset }));
      sjekk(`oversikt: gammel lenke ${inn} → ${navn}`, ut.test(r.hash) && (/merk=/.test(r.hash) ? /^Markert:?\s/.test(r.mk) : !r.mk), r.hash);
    }
    // etterarbeid: tallene stemmer med pakkesidene, «+ N flere» lister resten, Tab følger treet, lenker til noe som ikke finnes
    {
      const til = async (h, sel) => { await ov.evaluate((x) => { location.hash = x; }, h); await ov.waitForSelector(sel || graf); await rolig(ov); };
      // pakkene i kartdataene har alle tjenestene pakke-API-et lister (også dem uten regel, koblet som «Uten regel» i kartlayout.php),
      // som pakkesidene; klyngeoversikten bruker koblingene direkte
      const pk = JSON.parse(require('fs').readFileSync(path.join(__dirname, '..', 'data', 'pakker.json'), 'utf8'));
      const tjAlle = JSON.parse(require('fs').readFileSync(path.join(__dirname, '..', 'data', 'tjenester.json'), 'utf8'));
      const pAlle = await ov.evaluate(() => { const K = window.__oversikt.K; return K.D.id.p.map((id, pi) => [id, K.D.p[pi][4].map((si) => K.D.id.s[si])]); });
      const ulikeP = pAlle.filter(([id, l]) => { const P = pk.find((x) => x.id === id), f = new Set((P.tjenester || []).filter((t) => tjAlle[t])); return l.length !== f.size || l.some((t) => !f.has(t)); }).map(([id]) => id);
      sjekk('oversikt: alle 174 pakker har de samme tjenestene som pakke-API-et (pakkesiden), også dem uten regel', pAlle.length === 174 && ulikeP.length === 0, ulikeP.slice(0, 5).join(', '));
      const kd = await ov.evaluate(() => { const D = window.__oversikt.K.D, si = window.__oversikt.K.IX.s.get('app_krt_krt-1178a-1'), u = D.acts.findIndex((a) => a[0] === 'Uten regel');
        const ur = D.p.reduce((n, p) => n + p[5].filter((c) => c === u).length, 0);
        return { pl: 'pl' in D, tema: D.th[D.s.t[si]][0], kilde: D.s.src[si], u, ur }; });
      sjekk('kartdata: KRT-1178 har tema Forhold ved virksomheten fra pakken (ikke fra tekst), og det trengs ikke lenger noe eget felt pl', kd.tema === 'Forhold ved virksomheten' && kd.kilde === 0 && !kd.pl, JSON.stringify(kd));
      sjekk('kartdata: ingen tjenester i pakkene står «Uten regel» (reglene leses fra policyfilen når policy/rules svarer med feil)', kd.u === -1 && kd.ur === 0, JSON.stringify(kd));
      await til('#/datakart?omrade=forhold-ved-virksomheten');
      const dok = await ov.evaluate(() => { const o = window.__oversikt, K = o.K, t = K.IX.th.get('forhold-ved-virksomheten'), R = o.rutenett(), si = K.IX.s.get('app_krt_krt-1178a-1');
        const b = [...document.querySelectorAll('.kart-g-gruppe')].find((e) => /^Dokumentbasert tilsyn/.test(e.textContent));
        return { boks: b ? b.querySelector('.kart-g-tall').textContent : '', n: o.omrListe(t).length, uten: K.aTx[t].length, eiere: (R.rad.find((x) => x.omr[0] === t) || {}).n, krtHer: o.omrListe(t).includes(si),
          krtPriv: o.omrListe(K.IX.th.get('skatt-avgift-bank-og-forsikring')).includes(si) }; });
      sjekk('oversikt: Dokumentbasert tilsyn har 30 tjenester som på pakkesiden, og KRT-1178 står i virksomhetsområdet, ikke i privatpersonområdet', dok.boks === '30 tjenester' && dok.krtHer && !dok.krtPriv, JSON.stringify(dok));
      sjekk('oversikt: tjenestene i pakkene i klyngetreet er de samme som «Hvem eier hva» teller (pluss «Uten pakke»)', dok.n === dok.eiere + dok.uten, JSON.stringify(dok));
      // «+ N flere» folder ut kolonnen med tjenestene i gruppen, 50 om gangen; tilstanden står i adressen
      const kol = (nk) => ov.evaluate((nk) => { const o = window.__oversikt, F = o.F, g = F.gs.find((x) => x.nk === nk); if (!g) return null; const c = document.querySelector('#ov-g-celler-' + g.j);
        const celler = [...c.querySelectorAll('a.kart-g-tjeneste')], knapper = [...c.querySelectorAll('button')], kb = celler.map((e) => e.getBoundingClientRect());
        const full = o.K.klyngeGrupper(o.S.ti, o.S.ui, o.omrListe(o.S.ti)).find((x) => x.nokkel === nk);
        const alle = [...document.querySelectorAll('.ov-graf .kart-g-boks:not(.klistret)')].map((e) => e.getBoundingClientRect()); let over = 0;
        for (let i = 0; i < alle.length; i++) for (let k = i + 1; k < alle.length; k++) { const a = alle[i], b = alle[k]; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) over++; }
        const synlige = new Set(F.ss.map((x) => x.si));
        return { hash: adr(), n: full.sv.length, vist: g.vist, foldet: !!g.fold, celler: celler.length, avGruppen: celler.every((e) => full.sv.includes(Number(e.dataset.si))), enKolonne: new Set(kb.map((r) => Math.round(r.left))).size === 1,
          knapper: knapper.map((b) => b.textContent), exp: knapper.map((b) => b.getAttribute('aria-expanded')), styrer: knapper.every((b) => !!document.getElementById(b.getAttribute('aria-controls'))),
          fokus: document.activeElement.dataset.si ? celler.indexOf(document.activeElement) : document.activeElement.textContent, over, dobbelt: F.ss.length - synlige.size,
          piler: document.querySelectorAll('path.kart-g-pil[data-si]').length === F.ss.reduce((a, x) => a + x.gj.length, 0) && [...document.querySelectorAll('path.kart-g-pil[data-si]')].every((p) => synlige.has(Number(p.dataset.si))),
          si: celler.map((e) => Number(e.dataset.si)), aria: (document.querySelector('#meldinger, #live, [aria-live]') || {}).textContent, sideRull: document.documentElement.scrollWidth - document.documentElement.clientWidth }; }, nk);
      const FO = '#/datakart?omrade=forhold-ved-virksomheten', trykk = async (nk, sel) => { await ov.evaluate(([nk, sel]) => { const g = window.__oversikt.F.gs.find((x) => x.nk === nk); document.querySelector(`#ov-g-celler-${g.j} ${sel}`).focus(); }, [nk, sel]); await ov.keyboard.press('Enter'); await rolig(ov); };
      const TIL = '.kart-g-flere[data-key^="M:"]';
      const d0 = await kol('dokumentbasert-tilsyn');
      sjekk('oversikt: «+ N flere» er en knapp med aria-expanded="false" og aria-controls til kolonnen', !d0.foldet && d0.knapper.length === 1 && /^\+ \d+ flere$/.test(d0.knapper[0]) && d0.exp[0] === 'false' && d0.styrer, JSON.stringify(d0.knapper));
      await trykk('dokumentbasert-tilsyn', TIL);
      const m1 = await ov.waitForFunction(() => document.querySelector('#melding').textContent, null, { timeout: 4000 }).then((h) => h.jsonValue(), () => ''); // meldingen kommer etter 30 ms og tømmes etter 5 s
      const d1 = await kol('dokumentbasert-tilsyn');
      sjekk('oversikt: «+ N flere» folder ut kolonnen med alle de 30 tjenestene som celler (høyst 50), i adressen (fold=), uten overlapp', d1.hash === FO + '&fold=dokumentbasert-tilsyn:50' && d1.n === 30 && d1.celler === 30 && d1.avGruppen && d1.enKolonne && d1.over === 0 && d1.sideRull <= 0, JSON.stringify(Object.assign({}, d1, { si: 0 })));
      sjekk('oversikt: utfoldet kolonne har «Vis færre» øverst og nederst (aria-expanded="true"), og ikke «Vis alle … i listen» når alt vises', d1.knapper.join() === 'Vis færre,Vis færre' && d1.exp.join() === 'true,true' && d1.styrer, d1.knapper.join());
      sjekk('oversikt: tjenestene som alt var vist, står fortsatt øverst, og fokus går til den første nye', d0.si.every((x, k) => d1.si[k] === x) && d1.fokus === d0.celler, JSON.stringify([d0.celler, d1.fokus]));
      sjekk('oversikt: en tjeneste står bare én gang, og pilene (også fra andre grupper) går bare til synlige celler', d1.dobbelt === 0 && d1.piler);
      sjekk('oversikt: skjermlesere får «Viser 30 av 30 tjenester i Dokumentbasert tilsyn.»', m1.includes('Viser 30 av 30 tjenester i Dokumentbasert tilsyn.'), m1);
      const rf = await ov.evaluate(() => Object.fromEntries(window.__oversikt.rapport().info.felt));
      sjekk('oversikt: rapporten nevner gruppen som er foldet ut', rf['Foldet ut i treet'] === 'Dokumentbasert tilsyn (30 av 30 tjenester)', JSON.stringify(rf['Foldet ut i treet']));
      await trykk('dokumentbasert-tilsyn', '.ov-g-bunn');
      const d2 = await kol('dokumentbasert-tilsyn');
      sjekk('oversikt: «Vis færre» folder sammen og gir fokus tilbake til «+ N flere»', d2.hash === FO && !d2.foldet && d2.si.join() === d0.si.join() && d2.fokus === d0.knapper[0], JSON.stringify([d2.hash, d2.fokus]));
      await ov.goBack(); await ov.waitForFunction(() => /&fold=dokumentbasert-tilsyn:50$/.test(adr())); await rolig(ov);
      sjekk('oversikt: Tilbake folder ut kolonnen igjen', (await kol('dokumentbasert-tilsyn')).celler === 30);
      // over 50: porsjoner, «Vis alle N i listen», og grupper med hundrevis av tjenester
      await til(FO + '&u=e');
      const s0 = await kol('statistisk-sentralbyra');
      await trykk('statistisk-sentralbyra', TIL); const s1 = await kol('statistisk-sentralbyra');
      sjekk('oversikt: over 50 tjenester gir de første 50, «+ 50 til», «Vis alle N i listen» og «Vis færre»', s1.n > 100 && s1.celler === 50 && s1.vist === 50 && s1.knapper.join() === `Vis færre,+ 50 til,Vis alle ${s1.n} i listen,Vis færre` && s1.hash === FO + '&u=e&fold=statistisk-sentralbyra:50' && s1.over === 0, JSON.stringify([s1.n, s1.celler, s1.knapper, s1.hash]));
      await bilde(ov, '50b-oversikt-utfoldet');
      await trykk('statistisk-sentralbyra', TIL); const s2 = await kol('statistisk-sentralbyra');
      sjekk('oversikt: «+ 50 til» viser 100, med fokus på nummer 51, og resten i neste knapp', s2.celler === 100 && s2.fokus === 50 && s1.si.every((x, k) => s2.si[k] === x) && s2.knapper[1] === `+ ${Math.min(50, s2.n - 100)} til` && /:100$/.test(s2.hash), JSON.stringify([s2.celler, s2.fokus, s2.knapper]));
      // boksen til gruppen følger med øverst i vinduet, og stopper nederst i kolonnen
      const klister = async (andel) => ov.evaluate(async (andel) => { const o = window.__oversikt, g = o.F.gs.find((x) => x.nk === 'statistisk-sentralbyra'), c = [...document.querySelectorAll('#ov-g-celler-' + g.j + ' a')], e = c[Math.round(andel * (c.length - 1))];
        window.scrollBy(0, e.getBoundingClientRect().top - (andel === 1 ? -20 : 300)); await new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)));
        const b = document.querySelector(`.kart-g-gruppe[data-j="${g.j}"]`), r = b.getBoundingClientRect(), siste = c[c.length - 1].getBoundingClientRect(), midt = document.elementFromPoint(r.left + 30, Math.max(1, r.top + r.height / 2));
        return { top: Math.round(r.top), klistret: b.classList.contains('klistret'), overst: !!midt && !!midt.closest('.kart-g-gruppe'), forbi: r.bottom - siste.bottom }; }, andel);
      const k1 = await klister(0.5), k2 = await klister(1);
      sjekk('oversikt: gruppens boks følger med øverst i vinduet (8 px) mens kolonnen rulles, over cellene', k1.klistret && k1.top === 8 && k1.overst, JSON.stringify(k1));
      await ov.emulateMedia({ media: 'print' });
      const kp = await ov.evaluate(() => { const g = document.querySelector('.kart-g-gruppe.klistret'); return g && getComputedStyle(g).transform; });
      await ov.emulateMedia({ media: 'screen' });
      sjekk('oversikt: på utskrift står gruppens boks på plassen sin i treet, ikke der den var klistret', kp === 'none', String(kp));
      sjekk('oversikt: den klistrede boksen går ikke forbi den siste cellen i kolonnen', k2.forbi <= 1, JSON.stringify(k2));
      // Shift+Tab oppover: cellen med fokus havner ikke under den klistrede boksen (WCAG 2.4.11)
      await klister(0.5);
      const skjult = await ov.evaluate(() => { const g = window.__oversikt.F.gs.find((x) => x.nk === 'statistisk-sentralbyra'), k = document.querySelector(`.kart-g-gruppe[data-j="${g.j}"]`).getBoundingClientRect(); const e = [...document.querySelectorAll('#ov-g-celler-' + g.j + ' a')].find((x) => x.getBoundingClientRect().bottom > k.bottom + 20); e.focus({ preventScroll: true }); return true; });
      let under = 0; for (let k = 0; k < 6; k++) { await ov.keyboard.press('Shift+Tab'); await ov.waitForTimeout(40); under += await ov.evaluate(() => { const g = document.querySelector('.kart-g-gruppe.klistret'), e = document.activeElement.getBoundingClientRect(); return g && e.top < g.getBoundingClientRect().bottom - 1 && document.activeElement !== g ? 1 : 0; }); }
      sjekk('oversikt: tjenesten som har fokus, havner ikke under den klistrede boksen', skjult && under === 0, String(under));
      await ov.evaluate(() => window.scrollTo(0, 0));
      // «Vis alle N i listen»: listen ved siden av treet, med søk og sortering
      await trykk('statistisk-sentralbyra', '.ov-g-liste');
      await ov.waitForFunction(() => /&fold=statistisk-sentralbyra:100&liste=statistisk-sentralbyra$/.test(adr()) && document.querySelector('#ov-gliste li'));
      const liste = () => ov.evaluate(() => { const l = document.querySelector('#ov-gliste'), gr = document.querySelector('.ov-graf').getBoundingClientRect(), r = l.getBoundingClientRect(), a = l.querySelector('[data-ov-gside]'), navn = [...l.querySelectorAll('a.ov-tj')].map((x) => x.textContent), eiere = [...l.querySelectorAll('.ov-tj-eier')].map((x) => x.textContent);
        return { n: navn.length, navn, eiere, sum: l.querySelector('.ov-liste-sum').textContent, fokus: document.activeElement.id, t: l.querySelector('#ov-gliste-t').textContent, a: a ? [a.textContent, adr(a.getAttribute('href'))] : null, side: r.left >= gr.right, iVinduet: r.top >= 0 && r.top < innerHeight,
          lenker: [...l.querySelectorAll('a.ov-tj')].every((x) => /^#\/tjeneste\//.test(adr(x.getAttribute('href')))), sorter: [...l.querySelectorAll('#ov-gl-sort option')].map((x) => x.value).join() }; });
      const l1 = await liste();
      sjekk('oversikt: «Vis alle N i listen» viser alle tjenestene i gruppen til høyre for treet, med fokus på overskriften og lenken «Åpne tjenesteeieren»', l1.n === s1.n && l1.side && l1.iVinduet && l1.fokus === 'ov-gliste-t' && l1.lenker && l1.eiere.length === 0 && l1.a[0] === 'Åpne tjenesteeieren' && l1.a[1] === '#/eier/statistisk-sentralbyra' && l1.sorter === 'navn,navn-ned', JSON.stringify(Object.assign({}, l1, { navn: 0 })));
      await bilde(ov, '50c-oversikt-liste-leverandor');
      const ett = l1.navn[3].split(' ')[0];
      await ov.fill('#ov-gl-sok', ett); const l2 = await liste();
      sjekk('oversikt: søket i listen viser bare treffene, og antallet', l2.n > 0 && l2.n <= l1.n && l2.navn.every((x) => x.toLowerCase().includes(ett.toLowerCase())) && l2.sum === `${l2.n} av ${l1.n} tjenester passer med søket.`, JSON.stringify([ett, l2.n, l2.sum]));
      await ov.fill('#ov-gl-sok', ''); await ov.selectOption('#ov-gl-sort', 'navn-ned'); const l3 = await liste();
      sjekk('oversikt: sorteringen Å til A snur listen', l3.n === l1.n && l3.navn[0] === l1.navn[l1.n - 1] && l3.navn[l3.n - 1] === l1.navn[0]);
      await ov.click('[data-ov-glukk]');
      await ov.waitForFunction(() => /&fold=statistisk-sentralbyra:100$/.test(adr()) && document.querySelector('#ov-gliste').hidden);
      sjekk('oversikt: «Lukk listen» gir fokus tilbake til «Vis alle N i listen»', await ov.evaluate(() => document.activeElement.dataset.ovListe === 'statistisk-sentralbyra'));
      await ov.goBack(); await ov.waitForFunction(() => /&liste=statistisk-sentralbyra$/.test(adr()) && document.querySelector('#ov-gliste li'));
      sjekk('oversikt: Tilbake åpner listen igjen, med standardsortering', (await liste()).navn[0] === l1.navn[0]);
      // en annen underinndeling har andre grupper: ingen er foldet ut
      await velgUi(ov, 'p'); await ov.waitForFunction((h) => adr() === h, FO);
      sjekk('oversikt: ny underinndeling folder sammen', !(await ov.evaluate(() => window.__oversikt.F.gs.some((g) => g.fold))));
      // to utfoldede grupper, og ugyldige verdier i adressen
      await til(FO + '&fold=dokumentbasert-tilsyn:7&fold=uten:9999&fold=finnes-ikke:50');
      const t1 = await kol('dokumentbasert-tilsyn'), t2 = await kol('uten');
      sjekk('oversikt: flere grupper kan være foldet ut; antallet rettes til hele porsjoner, og ukjente grupper tas bort fra adressen', t1.hash === FO + `&fold=dokumentbasert-tilsyn:50&fold=uten:${50 * Math.ceil(t2.n / 50)}` && t1.vist === t1.n && t2.celler === t2.n && t1.over === 0 && t1.dobbelt === 0 && t1.piler, JSON.stringify([t1.hash, t1.vist, t2.celler, t2.n, t1.over]));
      // den største gruppen i dataene: alt kan foldes ut
      await til('#/datakart?omrade=fullmakter-for-regnskapsforer');
      const stor = await ov.evaluate(() => { const o = window.__oversikt, g = o.K.klyngeGrupper(o.S.ti, 'p', o.omrListe(o.S.ti))[0]; return { nk: g.nokkel, n: g.sv.length }; });
      await til('#/datakart?omrade=fullmakter-for-regnskapsforer&fold=' + stor.nk + ':500'); const st1 = await kol(stor.nk);
      sjekk('oversikt: en gruppe med over 300 tjenester kan vises helt, uten overlapp', stor.n > 300 && st1.vist === stor.n && st1.over === 0 && st1.knapper.join() === `Vis færre,Vis alle ${stor.n} i listen,Vis færre`, JSON.stringify([stor, st1.vist, st1.over, st1.knapper]));
      // listen fra adressen (også gamle lenker): pakke, «Uten pakke» og ressurstype
      await til(FO + '&liste=dokumentbasert-tilsyn', '#ov-gliste li'); const pl = await liste();
      sjekk('oversikt: liste=<pakke> i adressen lister alle tjenestene i pakken med tjenesteeieren, og «Åpne pakken»', pl.n === 30 && pl.eiere.length === 30 && pl.sum === '30 tjenester i gruppen.' && pl.t === 'Dokumentbasert tilsyn · Forhold ved virksomheten' && pl.a[0] === 'Åpne pakken' && pl.a[1] === '#/pakke/dokumentbasert-tilsyn' && pl.sorter === 'navn,navn-ned,eier', JSON.stringify(Object.assign({}, pl, { navn: 0, eiere: 0 })));
      await ov.selectOption('#ov-gl-sort', 'eier'); const pe = await liste();
      sjekk('oversikt: listen kan sorteres etter tjenesteeier', pe.eiere.every((x, k) => !k || pe.eiere[k - 1].localeCompare(x, 'nb') <= 0));
      const rl = await ov.evaluate(() => Object.fromEntries(window.__oversikt.rapport().info.felt));
      sjekk('oversikt: rapporten nevner gruppen som er listet ved treet', rl['Listet ved treet'] === 'Dokumentbasert tilsyn (30 tjenester)', JSON.stringify(rl['Listet ved treet']));
      await ov.click('#ov-gliste [data-ov-gside]');
      await ov.waitForFunction(() => adr() === '#/pakke/dokumentbasert-tilsyn');
      await ov.goBack();
      await ov.waitForFunction(() => /&liste=dokumentbasert-tilsyn$/.test(adr()) && document.querySelector('#ov-gliste li'));
      sjekk('oversikt: «Åpne pakken» åpner pakkesiden, og Tilbake gir Datakart med listen åpen', true);
      await ov.click('[data-ov-glukk]');
      await ov.waitForFunction((h) => adr() === h && document.querySelector('#ov-gliste').hidden, FO);
      sjekk('oversikt: «Lukk listen» uten utfoldet kolonne gir fokus til «+ N flere» i gruppen', await ov.evaluate(() => document.activeElement.dataset.ovFold === 'dokumentbasert-tilsyn'));
      const hel = await ov.evaluate(() => { const F = window.__oversikt.F, g = F.gs.find((x) => x.kind === 'p' && !F.more.some((m) => m.j === x.j)); return g ? g.nk : ''; });
      await til(FO + '&liste=' + hel, '#ov-gliste li');
      await ov.click('[data-ov-glukk]');
      await ov.waitForFunction((h) => adr() === h && document.querySelector('#ov-gliste').hidden, FO);
      sjekk('oversikt: «Lukk listen» for en gruppe uten «+ N flere» gir fokus til overskriften over treet', !!hel && await ov.evaluate(() => document.activeElement.id === 'ov-kl-t'), hel);
      for (const h of [FO + '&liste=uten', FO + '&u=y&liste=altinn-app']) {
        await til(h, '#ov-gliste li'); const x = await ov.evaluate(() => { const g = window.__oversikt.listeGruppe(); return g.sv.length; }), y = await liste();
        sjekk(`oversikt: listen for en gruppe uten egen side har alle tjenestene og ingen «Åpne …»-lenke (${h.split('&').pop()})`, y.n === x && x > 30 && !y.a, y.n + ' / ' + x);
      }
      await til('#/datakart?omrade=personale&liste=altinn-app&fold=altinn-app:50');
      sjekk('oversikt: en gruppe som ikke finnes i området, tas bort fra adressen (liste= og fold=)', await ov.evaluate(() => adr() === '#/datakart?omrade=personale' && document.querySelector('#ov-gliste').hidden));
      // 1024 px: listen står under treet
      // «E» etter navnet i listene (ved treet og i «Hvem eier hva»), med den felles boblen når lenken får tastaturfokus
      for (const [h, vent] of [[FO + '&liste=dokumentbasert-tilsyn', '#ov-gliste li'], ['#/datakart?visning=eiere&celle=forhold-ved-virksomheten~skatteetaten', '#ov-rot .ov-tj-liste li']]) {
        await til(h, vent);
        const el = await ov.evaluate((flagg) => { const li = [...document.querySelectorAll('#ov-rot .ov-tj-liste > li')].map((x) => { const a = x.querySelector('a.ov-tj'), e = a.querySelector('.enk-ikon'); return { skal: !!flagg[decodeURIComponent(adr(a.getAttribute('href')).split('/').pop())], har: !!e, ok: !e || (e.dataset.boble === 'Enkelttilgang: kan delegeres som enkelttilgang.' && e.getAttribute('aria-label') === e.dataset.boble) }; });
          return { n: li.length, med: li.filter((x) => x.har).length, feil: li.filter((x) => x.skal !== x.har || !x.ok).length }; }, Object.fromEntries(Object.entries(tjAlle).filter(([, t]) => t.enkeltvis).map(([k]) => [k, 1])));
        await ov.evaluate(() => { const l = [...document.querySelectorAll('#ov-rot .ov-tj-liste a')], i = l.findIndex((a) => a.querySelector('.enk-ikon')); (l[i - 1] || document.querySelector('[data-ov-lukk], #ov-gl-sort')).focus(); });
        for (let i = 0; i < 3 && !await ov.evaluate(() => !!document.activeElement.querySelector('.enk-ikon')); i++) await ov.keyboard.press('Tab');
        const bt = await ov.evaluate(() => { const b = document.querySelector('#boble'); return b && b.checkVisibility() ? b.textContent : ''; });
        sjekk(`Datakart (${vent}): «E» står etter navnet på tjenestene som kan delegeres enkeltvis og ingen andre, med boble ved tastaturfokus`, el.feil === 0 && el.med > 0 && bt === 'Enkelttilgang: kan delegeres som enkelttilgang.', JSON.stringify([el, bt]));
        await ov.keyboard.press('Escape');
      }
      await ov.setViewportSize({ width: 1024, height: 900 }); await til(FO + '&liste=uten', '#ov-gliste li');
      sjekk('oversikt (1024 px): listen står under treet, uten vannrett rulling', await ov.evaluate(() => document.querySelector('#ov-gliste').getBoundingClientRect().top >= document.querySelector('.ov-graf').getBoundingClientRect().bottom - 1 && document.documentElement.scrollWidth <= document.documentElement.clientWidth));
      await ov.setViewportSize({ width: 1440, height: 1000 });
      // «E»: tjenestene som kan delegeres enkeltvis, med boble, tilgjengelig navn og tegnforklaring
      await til('#/datakart?omrade=energi-vann-avlop-og-avfall');
      const enk = await ov.evaluate((flagg) => { const K = window.__oversikt.K, c = [...document.querySelectorAll('.ov-graf .kart-g-tjeneste')], e = [...document.querySelectorAll('.ov-enk')], cs = getComputedStyle(c.find((x) => x.querySelector('.ov-enk')).querySelector('.ov-enk'));
        const farge = (v) => { const d = document.createElement('i'); d.style.color = `var(${v})`; document.body.append(d); const f = getComputedStyle(d).color; d.remove(); return f; };
        return { feil: c.filter((x) => !!x.querySelector('.ov-enk') !== !!flagg[K.D.id.s[Number(x.dataset.si)]] || /Kan delegeres som enkelttilgang/.test(x.getAttribute('aria-label')) !== !!x.querySelector('.ov-enk')).length, med: c.filter((x) => x.querySelector('.ov-enk')).length, n: c.length,
          boble: e.every((x) => x.dataset.boble === 'Enkelttilgang: kan delegeres som enkelttilgang.' && x.getAttribute('aria-hidden') === 'true' && !!x.querySelector('svg.e-svg')), ft: document.querySelector('.ov-enk-ft').textContent.replace(/\s+/g, ' ').trim(),
          farger: getComputedStyle(document.querySelector('.ov-graf .ov-enk .e-svg')).color === farge('--ok') && getComputedStyle(document.querySelector('.ov-graf .ov-enk .e-svg path')).stroke === farge('--ok') && cs.backgroundColor === farge('--surface') }; }, Object.fromEntries(Object.entries(tjAlle).filter(([, t]) => t.enkeltvis).map(([k]) => [k, 1])));
      sjekk('oversikt: «E» står på alle tjenestene som kan delegeres enkeltvis (enkeltvis i tjenester.json) og ingen andre, også i det tilgjengelige navnet', enk.feil === 0 && enk.med > 10 && enk.med < enk.n && enk.boble, JSON.stringify(enk));
      sjekk('oversikt: tegnforklaringen til «E» har antallet, og «E» har sin egen farge (--ok) i grå ramme', enk.ft === `Kan delegeres som enkelttilgang (${enk.med} av ${enk.n} viste tjenester)` && enk.farger, enk.ft);
      const bob = () => ov.evaluate(() => { const x = document.querySelector('#boble'), r = x.getBoundingClientRect(); return { vist: x.checkVisibility(), t: x.textContent, inne: r.left >= 0 && r.right <= document.documentElement.clientWidth }; });
      // Grafen tegnes på nytt etter endret vindusbredde; skjer det under pekeren, flyttes den bort og tilbake.
      for (let n = 0; n < 5; n++) {
        await ov.mouse.move(5, 5); await ov.hover('.ov-graf .ov-enk');
        if (await ov.waitForSelector('#boble:not([hidden])', { timeout: 2000 }).then(() => true, () => false)) break;
      }
      const e1 = await bob(); await ov.keyboard.press('Escape'); const e2 = await bob(); await ov.mouse.move(5, 5);
      await ov.focus('.ov-graf .kart-g-gruppe[data-j="0"]'); await ov.keyboard.press('Tab'); const e3 = Object.assign(await bob(), { med: await ov.evaluate(() => !!document.activeElement.querySelector('.ov-enk')), dekker: await ov.evaluate(() => { const a = document.activeElement.getBoundingClientRect(), x = document.querySelector('#boble').getBoundingClientRect(); return x.top < a.bottom && x.bottom > a.top; }) }); await ov.keyboard.press('Escape'); const e4 = await bob();
      sjekk('oversikt: «E» har forklaringsboble ved hover og når tjenesten får tastaturfokus (uten å dekke den), og Esc lukker den', e1.vist && e1.inne && e1.t === 'Enkelttilgang: kan delegeres som enkelttilgang.' && !e2.vist && e3.med && e3.vist && !e3.dekker && !e4.vist, JSON.stringify([e1, e2.vist, e3, e4.vist]));
      await ov.emulateMedia({ forcedColors: 'active' });
      sjekk('oversikt (forced-colors): «E» og rammen får systemfargen CanvasText', await ov.evaluate(() => { const d = document.createElement('i'); d.style.color = 'CanvasText'; document.body.append(d); const f = getComputedStyle(d).color; d.remove(); const c = getComputedStyle(document.querySelector('.ov-graf .ov-enk')); return c.color === f && getComputedStyle(document.querySelector('.ov-graf .ov-enk .e-svg path')).stroke === f; }));
      await ov.emulateMedia({ forcedColors: 'none' });
      await til(FO);
      // «+ 1 til», aldri «+ 1 flere»
      const enFlere = await ov.evaluate(() => { const o = window.__oversikt, K = o.K, ut = [];
        for (let t = 1; t < K.D.th.length; t++) { if (!K.valid('t:' + t)) continue; const l = o.omrListe(t); ['p', 'e', 'y'].forEach((u) => K.graf(t, u, l, 1200, { maks: 30 }).more.forEach((m) => { if (m.n === 1) ut.push(m.text); })); }
        return ut; });
      sjekk('oversikt: én tjeneste igjen gir «+ 1 til» (ikke «+ 1 flere»)', enFlere.length > 0 && enFlere.every((t) => t === '+ 1 til'), JSON.stringify(enFlere.slice(0, 4)));
      // Tab følger treet: gruppen, tjenestene under den, «+ N flere», så neste gruppe (rad for rad)
      await til('#/datakart?omrade=forhold-ved-virksomheten&merk=rolle:daglig-leder&fra=rolle');
      const ord = await ov.evaluate(() => { const F = window.__oversikt.F, hjem = {}; F.ss.forEach((s) => { hjem[s.si] = s.home; });
        const j = [...document.querySelectorAll('.ov-graf a.kart-g-tjeneste, .ov-graf button.kart-g-gruppe, .ov-graf .kart-g-flere')].map((e) => (e.classList.contains('kart-g-tjeneste') ? hjem[e.dataset.si] : Number(e.dataset.j)));
        const g = [...document.querySelectorAll('.ov-graf .kart-g-boks')].map((e) => (e.classList.contains('kart-g-gruppe') ? 'G' : '-')).join('');
        return { stigende: j.every((x, i) => !i || x >= j[i - 1]), grupper: F.gs.length, rader: window.__oversikt.L.rader, forsteEtterGruppe: g.indexOf('G-') >= 0 }; });
      sjekk('oversikt: rekkefølgen for Tab følger treet (gruppe for gruppe, tjenestene rett etter gruppen sin)', ord.stigende && ord.forsteEtterGruppe && ord.rader > 1, JSON.stringify(ord));
      // en lenke til noe som ikke finnes i kartdataene (gammel lenke, Agent uten pakker og tjenester): linje over treet
      for (const [h, navn] of [['valgt=rolle:agent', 'Rollen «agent»'], ['merk=pakke:finnesikke', 'Tilgangspakken «finnesikke»'], ['valgt=tjeneste:finnesikke', 'Tjenesten «finnesikke»'], ['valgt=eier:finnesikke', 'Tjenesteeieren «finnesikke»']]) {
        await til('#/datakart?' + h);
        const n = await ov.evaluate(() => { const e = document.querySelector('.ov-notis'); return e ? [e.querySelector('.ov-notis-navn').textContent, e.textContent] : null; });
        sjekk(`oversikt: ${h} gir en linje om at det ikke finnes i dataene`, !!n && n[0] === navn && /Finnes ikke i dataene for Figurer/.test(n[1]) && /Lenken kan være gammel/.test(n[1]), JSON.stringify(n));
      }
      // merk=rolle: med u=e i en håndskrevet lenke: pakkene markeres (underinndelt etter pakke), ingen feil forklaring
      await til('#/datakart?merk=rolle:daglig-leder&u=e');
      const ru = await ov.evaluate(() => ({ hash: adr(), notis: !!document.querySelector('.ov-notis'), trykket: document.querySelectorAll('.kart-g-gruppe[aria-pressed="true"]').length }));
      sjekk('oversikt: merk=rolle: sammen med u=e markerer rollens pakker (inndelt etter pakke) uten feil forklaring', /^#\/datakart\?omrade=forhold-ved-virksomheten&merk=rolle:daglig-leder&fra=rolle$/.test(ru.hash) && !ru.notis && ru.trykket > 5, JSON.stringify(ru));
      sjekk('oversikt: etiketten «Markert» vises med kolon (fra stilarket)', await ov.evaluate(() => getComputedStyle(document.querySelector('.ov-markert-t'), '::after').content === '":"'));
      // kolonneoverskriften for NAV: forkortelsen står bare én gang i navnet, og ikke i parentes (det ser talestyring og
      // axe-core bort fra, så den synlige teksten ville ikke stått i navnet)
      await til('#/datakart?visning=eiere', '#ov-rot .ov-rutenett');
      const nav = await ov.evaluate(() => [...document.querySelectorAll('th.ov-kol a')].map((a) => ({ al: a.getAttribute('aria-label'), synlig: a.textContent.trim() }))
        .filter(({ al, synlig }) => { const ord = (t) => ' ' + t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ') + ' ';
          return /\(([^()]+)\).*\(\1\)/.test(al) || !ord(al.replace(/\([^()]*\)/g, '')).includes(ord(synlig)) || ord(al).split(ord(synlig)).length > 2; }).map((x) => x.al));
      sjekk('Hvem eier hva: kolonneoverskriftene har forkortelsen én gang i navnet og utenfor parentes (som «Arbeids- og velferdsetaten, NAV»)', nav.length === 0, nav.join(', '));
      // alfabetisk: eiere og områder hver for seg, i adressen, med «Andre» sist og tallene på rett plass
      const azLes = () => ov.evaluate(() => { const nb = (x) => x.every((y, i) => !i || x[i - 1].localeCompare(y, 'nb') <= 0), kol = [...document.querySelectorAll('th.ov-kol')].map((x) => x.querySelector('.ov-kol-navn').dataset.navn.replace(/[^\p{L}\p{N} .()]/gu, '')), rad = [...document.querySelectorAll('tbody .ov-rad')].map((x) => x.textContent);
        return { h: adr(), kol: nb(kol.slice(0, -1)), sist: kol[kol.length - 1], rad: nb(rad), celle: document.querySelector('[data-celle="forhold-ved-virksomheten~skatteetaten"]').textContent }; });
      const az0 = await azLes();
      await ov.click('[data-ov-az="eiere"][data-paa="1"]'); await ov.waitForFunction(() => /alfabetisk=eiere$/.test(adr())); await rolig(ov); const az1 = await azLes();
      await ov.click('[data-ov-az="omrader"][data-paa="1"]'); await ov.waitForFunction(() => /alfabetisk=eiere,omrader$/.test(adr())); await rolig(ov); const az2 = await azLes();
      sjekk('Hvem eier hva: eierne og områdene kan stå alfabetisk hver for seg, «Andre» står sist, og tallene følger med', !az0.kol && !az0.rad && az1.kol && !az1.rad && az2.kol && az2.rad && /^Andre/.test(az2.sist) && az0.celle === az2.celle, JSON.stringify([az0, az1, az2]));
      await ov.click('[data-ov-az="eiere"][data-paa="0"]'); await ov.click('[data-ov-az="omrader"][data-paa="0"]'); await ov.waitForFunction(() => adr() === '#/datakart?visning=eiere'); await rolig(ov);
      // kolonnenavnene: vannrett midt over kolonnen, rutenettet aldri bredere enn boksen, og fullt navn i boble der det ikke står helt
      for (const w of [1440, 1280, 1152, 1024]) {
        await ov.setViewportSize({ width: w, height: 1000 }); await ov.waitForTimeout(250); await rolig(ov);
        const k = await ov.evaluate(() => { const r = document.querySelector('.ov-rull'), rad = document.querySelector('.ov-rutenett tbody tr'), th = [...document.querySelectorAll('thead th.ov-kol')];
          const x = th.map((t) => { const n = t.querySelector('.ov-kol-navn'), u = n.parentElement, rg = document.createRange(); rg.selectNodeContents(n); const b = rg.getBoundingClientRect(), c = rad.children[t.cellIndex].getBoundingClientRect(), cs = getComputedStyle(n);
            const kort = n.textContent !== u.dataset.full || n.scrollWidth > n.clientWidth;
            return { navn: [...n.childNodes].map((x) => (x.nodeType === 3 ? x.data : '|')).join(''), avvik: Math.abs(b.left + b.width / 2 - c.left - c.width / 2), w: c.width, vannrett: cs.writingMode === 'horizontal-tb' && cs.transform === 'none', px: parseFloat(cs.fontSize), kutt: n.scrollWidth > n.clientWidth, boble: kort ? u.dataset.boble === u.dataset.full : u.dataset.boble == null }; });
          return { rull: r.scrollWidth - r.clientWidth, side: document.documentElement.scrollWidth - document.documentElement.clientWidth, avvik: Math.max(...x.map((y) => y.avvik)), like: Math.max(...x.map((y) => y.w)) - Math.min(...x.map((y) => y.w)), vannrett: x.every((y) => y.vannrett), px: Math.min(...x.map((y) => y.px)), kutt: x.filter((y) => y.kutt).map((y) => y.navn), boble: x.every((y) => y.boble), navn: x.map((y) => y.navn) }; });
        sjekk(`Hvem eier hva (${w} px): rutenettet er ikke bredere enn boksen, og kolonnene er like brede`, k.rull <= 0 && k.side <= 0 && k.like <= 1, JSON.stringify([k.rull, k.side, k.like]));
        sjekk(`Hvem eier hva (${w} px): kolonnenavnene står vannrett midt over kolonnen (±1 px), minst 11 px, uten avkutting, og med det fulle navnet i boble når det ikke står helt`, k.vannrett && k.avvik <= 1 && k.px >= 11 && k.kutt.length === 0 && k.boble, JSON.stringify(k));
        if (w === 1440) sjekk('Hvem eier hva: myk bindestrek ved sammensetningsgrensen (Skatte|etaten, Landbruks|direktoratet, Finans|tilsynet, Mat|tilsynet), Brønnøysund|registrene eller Brreg. når det er trangt, og kortnavnene SSB, NAV, DFØ, Digdir og Udir',
          ['Skatte|etaten', 'Landbruks|direktoratet', 'Finans|tilsynet', 'Mat|tilsynet', 'Statens vegvesen', 'SSB', 'NAV', 'DFØ', 'Digdir', 'Udir'].every((n) => k.navn.includes(n)) && (k.navn.includes('Brønnøysund|registrene') || k.navn.includes('Brreg.')), k.navn.join(', '));
        if (w === 1024) await bilde(ov, '51b-hvem-eier-hva-1024');
      }
      await ov.setViewportSize({ width: 1440, height: 1000 }); await ov.waitForTimeout(250);
      await ov.hover('th.ov-kol a[href="/eier/statistisk-sentralbyra"]'); await ov.waitForSelector('#boble:not([hidden])');
      const kb1 = await ov.evaluate(() => { const x = document.querySelector('#boble'); return x.checkVisibility() ? x.textContent : ''; }); await ov.keyboard.press('Escape');
      sjekk('Hvem eier hva: «SSB» har det fulle navnet i forklaringsboblen, og Esc lukker den', kb1 === 'Statistisk sentralbyrå' && await ov.evaluate(() => !document.querySelector('#boble').checkVisibility()), kb1);
      await ov.mouse.move(5, 5);
      // Oversikt lever videre når en annen rute vises: endret vindusstørrelse tegner ikke treet på nytt utenfor siden
      await til('#/datakart?omrade=forhold-ved-virksomheten');
      await ov.evaluate(() => { const o = window.__oversikt; window.__frakoblet = 0; const f = o.K.graf.bind(o.K); o.K.graf = (...a) => { if (!o.rot.isConnected) window.__frakoblet++; return f(...a); }; o.__grafFor = f; });
      await ov.evaluate(() => { location.hash = '#/'; }); await ov.waitForSelector('#innhold .forside');
      const vp = ov.viewportSize();
      for (const w of [1000, 1180, 900]) { await ov.setViewportSize({ width: w, height: vp.height }); await ov.waitForTimeout(150); }
      await ov.setViewportSize(vp); await ov.waitForTimeout(200);
      const frak = await ov.evaluate(() => { const o = window.__oversikt, n = window.__frakoblet; o.K.graf = o.__grafFor; return n; });
      sjekk('oversikt: utenfor Datakart tegnes treet ikke på nytt når vinduet endres (lytterne gjør ingenting)', frak === 0, String(frak));
      await til('#/datakart?omrade=forhold-ved-virksomheten');
      sjekk('oversikt: tilbake i Datakart er treet tegnet for bredden', await ov.evaluate(() => Math.floor(document.querySelector('.ov-graf').clientWidth) === window.__oversikt.sistBredde && document.querySelectorAll('.ov-graf .kart-g-tjeneste').length > 10));
      await ov.mouse.move(5, 5);   // pekeren skal ikke stå over en gruppe i sjekkene som kommer
      await ov.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
    }
    // flere pakker markert (en rolle): området med flest av pakkene, alle pakkene der markert, lenker til de andre områdene
    {
      const flere = () => ov.evaluate(() => {
        const o = window.__oversikt, D = o.K.D, mk = document.querySelector('.ov-markert:not([hidden])'), og = document.querySelector('.ov-ogsa');
        const trykket = [...document.querySelectorAll('.kart-g-gruppe[aria-pressed="true"]')];
        return { hash: adr(), mk: mk ? mk.textContent : '', ogsa: og ? og.querySelector('.ov-ogsa-t').textContent : '',
          lenker: og ? [...og.querySelectorAll('a')].map((a) => ({ t: a.textContent, href: adr(a.getAttribute('href')) })) : [],
          trykket: trykket.map((g) => o.F.gs[Number(g.dataset.j)].sel).map((k) => D.id.p[Number(k.slice(2))]),
          paa: trykket.every((g) => g.classList.contains('on')), dimG: document.querySelectorAll('.kart-g-gruppe.dim').length,
          tjOn: [...document.querySelectorAll('.kart-g-tjeneste.on')].every((e) => e.dataset.gj.split(' ').some((j) => trykket.some((g) => g.dataset.j === j))),
          nTjOn: document.querySelectorAll('.kart-g-tjeneste.on').length, liste: adr(document.querySelector('#vb-liste').getAttribute('href')),
          ramme: trykket.map((g) => { const cs = getComputedStyle(g); return parseFloat(cs.borderTopWidth) + Number((/(\d+(?:\.\d+)?)px\s*$/.exec(cs.boxShadow) || [0, 0])[1]); }) };
      });
      // fire pakker i tre områder: Skatt næring og Toll (Skatt, avgift, regnskap og toll), A-ordningen (Personale) og SFO-leder (Oppvekst og utdanning)
      const ROLLE = 'merk=pakke:a-ordning&merk=pakke:skatt-naering&merk=pakke:sfo-leder&merk=pakke:toll&fra=rolle';
      await tilOv('#/datakart?' + ROLLE);
      let f = await flere();
      sjekk('flere pakker: uten område åpnes området med flest av pakkene, og alle pakkene står i adressen', f.hash === '#/datakart?omrade=skatt-avgift-regnskap-og-toll&' + ROLLE, f.hash);
      sjekk('flere pakker: alle pakkene i området er markert (aria-pressed, fremhevet), resten tonet ned', f.trykket.sort().join() === 'skatt-naering,toll' && f.paa && f.dimG > 0 && f.nTjOn > 0 && f.tjOn, JSON.stringify(f.trykket));
      sjekk('flere pakker: markeringen er tydelig (ramme på minst 3 px i tekstfargen, ikke bare farge)', f.ramme.length === 2 && f.ramme.every((r) => r >= 3), f.ramme.join());
      sjekk('flere pakker: linjen «Markert: Tilgangspakker i området fra tilgangsprofilen (2 av 4): Skatt næring og Toll»', /^Markert:? Tilgangspakker i området fra tilgangsprofilen \(2 av 4\): Skatt næring og Toll/.test(f.mk), f.mk);
      sjekk('flere pakker: linjen «Tilgangspakkene fra tilgangsprofilen ligger også i:» med lenker til de andre områdene (med antall)', f.ogsa === 'Tilgangspakkene fra tilgangsprofilen ligger også i:' && f.lenker.map((l) => l.t).join(' | ') === 'Oppvekst og utdanning (1) | Personale (1)'
        && f.lenker.every((l) => l.href.startsWith('#/datakart?omrade=') && l.href.endsWith('&' + ROLLE)), JSON.stringify(f.lenker));
      sjekk('flere pakker: «Utforsk» går til fullmaktsområdet når flere av pakkene ligger der', f.liste === '#/omrade/skatt-avgift-regnskap-og-toll', f.liste);
      await bilde(ov, '50b-oversikt-rollens-pakker');
      await ov.click('.ov-ogsa a:has-text("Personale")');
      await ov.waitForFunction(() => /^#\/datakart\?omrade=personale&/.test(adr()) && /^Personale/.test(document.querySelector('#ov-kl-t').textContent)); await rolig(ov);
      f = await flere();
      sjekk('flere pakker: lenken i linjen åpner det andre området med de samme pakkene markert', f.hash === '#/datakart?omrade=personale&' + ROLLE && f.trykket.join() === 'a-ordning' && /\(1 av 4\): A-ordningen/.test(f.mk)
        && f.lenker.map((l) => l.t).join(' | ') === 'Skatt, avgift, regnskap og toll (2) | Oppvekst og utdanning (1)', JSON.stringify({ h: f.hash, l: f.lenker.map((l) => l.t) }));
      sjekk('flere pakker: «Utforsk» går til pakken når bare én av pakkene ligger i området', f.liste === '#/pakke/a-ordning', f.liste);
      await ov.goBack();
      await ov.waitForFunction(() => /^#\/datakart\?omrade=skatt-avgift-regnskap-og-toll&/.test(adr())); await rolig(ov);
      sjekk('flere pakker: Tilbake gir forrige område med markeringen', (await flere()).trykket.length === 2);
      // et område valgt i «Vis for» beholder markeringen (som den gamle områdevelgeren); et område uten pakkene sier det
      await visFor(ov, 'Integrasjoner', 'Område');
      await ov.waitForFunction(() => /^#\/datakart\?omrade=integrasjoner&merk=/.test(adr())); await rolig(ov);
      f = await flere();
      sjekk('flere pakker: område uten noen av pakkene: ingen markert, «Ingen av tilgangspakkene fra tilgangsprofilen ligger i dette området. De ligger i:» med lenkene', f.trykket.length === 0 && f.dimG === 0 && /\(0 av 4\)$/.test(f.mk.replace(/\s*Fjern markeringen$/, ''))
        && f.ogsa === 'Ingen av tilgangspakkene fra tilgangsprofilen ligger i dette området. De ligger i:' && f.lenker.length === 3, JSON.stringify({ mk: f.mk, o: f.ogsa, n: f.lenker.length }));
      // klikk på en gruppe markerer bare den (eget punkt i historikken), «Fjern markeringen» fjerner alle
      await tilOv('#/datakart?' + ROLLE);
      await ov.click('.kart-g-gruppe[aria-pressed="true"]');
      await ov.waitForFunction(() => /&merk=pakke:[a-z-]+$/.test(adr()) && document.querySelectorAll('.kart-g-gruppe[aria-pressed="true"]').length === 1); await rolig(ov);
      f = await flere();
      sjekk('flere pakker: klikk på en markert gruppe markerer bare den, og linjen med de andre områdene forsvinner', f.trykket.length === 1 && !f.ogsa && /^Markert:? Tilgangspakken/.test(f.mk), JSON.stringify({ h: f.hash, mk: f.mk }));
      await ov.goBack();
      await ov.waitForFunction(() => /fra=rolle$/.test(adr()) && document.querySelectorAll('.kart-g-gruppe[aria-pressed="true"]').length === 2);
      sjekk('flere pakker: Tilbake etter klikket markerer alle pakkene igjen', true);
      await ov.click('[data-ov-fjern]');
      await ov.mouse.move(5, 5);
      await ov.waitForFunction(() => adr() === '#/datakart?omrade=skatt-avgift-regnskap-og-toll' && !document.querySelector('.kart-g-gruppe[aria-pressed="true"]') && !document.querySelector('.ov-ogsa'));
      sjekk('flere pakker: «Fjern markeringen» fjerner alle pakkene og linjen', true);
      await tilOv('#/datakart?' + ROLLE);
      await velgUi(ov, 'e');
      await ov.waitForFunction(() => adr() === '#/datakart?omrade=skatt-avgift-regnskap-og-toll&u=e' && !document.querySelector('.ov-ogsa'));
      sjekk('flere pakker: annen underinndeling fjerner markeringen (som for én pakke)', true);
      // gamle lenker fra Egne roller (valgt= med x=), én pakke, en Altinn-rolle, ukjente pakker, «Data for»
      for (const [inn, ut, navn, n] of [
        ['valgt=pakke:a-ordning&x=pakke:skatt-naering,pakke:toll&fra=rolle', /^#\/datakart\?omrade=skatt-avgift-regnskap-og-toll&merk=pakke:a-ordning&merk=pakke:skatt-naering&merk=pakke:toll&fra=rolle$/, 'gammel lenke med x=', 2],
        ['merk=pakke:a-ordning&fra=rolle', /^#\/datakart\?omrade=personale&merk=pakke:a-ordning$/, 'én pakke (vanlig markering)', 1],
        ['merk=pakke:a-ordning&merk=pakke:finnes-ikke&fra=rolle', /^#\/datakart\?omrade=personale&merk=pakke:a-ordning$/, 'én kjent og én ukjent pakke', 1],
        ['merk=rolle:daglig-leder', /^#\/datakart\?omrade=forhold-ved-virksomheten&merk=rolle:daglig-leder&fra=rolle$/, 'Altinn-rolle', -1],
        ['merk=pakke:a-ordning&merk=rolle:regnskapsforer&fra=rolle', /^#\/datakart\?omrade=fullmakter-for-regnskapsforer&merk=pakke:a-ordning&merk=rolle:regnskapsforer&fra=rolle$/, 'pakke og Altinn-rolle', 3],
        ['omrade=personale&merk=pakke:a-ordning&merk=pakke:toll', /^#\/datakart\?omrade=personale&merk=pakke:a-ordning&merk=pakke:toll$/, 'område i adressen, uten rolle', 1]]) {
        await tilOv('#/datakart?' + inn); await ov.waitForTimeout(100);
        f = await flere();
        sjekk(`flere pakker: ${navn} → ${f.hash.replace('#/datakart?', '')}`, ut.test(f.hash) && (n < 0 ? f.trykket.length > 1 : f.trykket.length === n), JSON.stringify({ h: f.hash, t: f.trykket }));
        if (navn === 'Altinn-rolle') sjekk('flere pakker: en rolle markerer tilgangspakkene som følger av den, med «Åpne rollen» og «Tilgangspakkene fra rollen ligger også i:»', /^Markert:? Tilgangspakker i området som følger av rollen Daglig leder \(18 av 124\)/.test(f.mk) && /Åpne rollen/.test(f.mk) && f.ogsa === 'Tilgangspakkene fra rollen ligger også i:' && f.lenker.length >= 10 && f.liste === '#/rolle/daglig-leder', JSON.stringify({ mk: f.mk.slice(0, 120), l: f.lenker.length, liste: f.liste }));
        if (navn === 'område i adressen, uten rolle') sjekk('flere pakker uten rolle: «Markerte tilgangspakker i området» og «De markerte pakkene ligger også i:»', /^Markert:? Markerte tilgangspakker i området \(1 av 2\): A-ordningen/.test(f.mk) && f.ogsa === 'De markerte pakkene ligger også i:', f.mk + ' / ' + f.ogsa);
      }
      // en Altinn-rolle uten pakker: området med flest av tjenestene rollen gir, uten markering
      await tilOv('#/datakart?valgt=rolle:nestleder');
      const nl = await ov.evaluate(() => { const o = window.__oversikt, K = o.K, D = K.D, ri = K.IX.r.get('nestleder'), n = {}; K.rS[ri].forEach(([si]) => { const t = D.s.t[si]; if (t > 0 && K.valid('t:' + t)) n[t] = (n[t] || 0) + 1; });
        const best = Object.keys(n).map(Number).sort((a, b) => n[b] - n[a])[0]; return { hash: adr(), best: D.id.th[best], trykket: document.querySelectorAll('.kart-g-gruppe[aria-pressed="true"]').length, pakker: K.rPf[ri].length }; });
      sjekk('flere pakker: en Altinn-rolle uten pakker åpner området med flest av tjenestene den gir, uten markering', nl.pakker === 0 && nl.hash === '#/datakart?omrade=' + nl.best && nl.trykket === 0, JSON.stringify(nl));
      // brukertypen Selvregistrert bruker og rollen Skifteattest (Digitalt dødsbo) står i kartet: «Vis som figur» på rollesiden
      // åpner området med flest av tjenestene, med en notis om at ingen tilgangspakker følger av den (ikke «Finnes ikke»)
      for (const rid of ['selvregistrert', 'urn:domstolene:digitaltdodsbo:skifteattest']) {
        await tilOv('#/datakart?valgt=rolle:' + encodeURIComponent(rid));
        const sv = await ov.evaluate(() => ({ hash: adr(), notis: (document.querySelector('.ov-notis') || {}).textContent || '' }));
        sjekk(`flere pakker: «${rid}» finnes i Datakart (åpner et område, notis om at ingen tilgangspakker følger av den)`, /^#\/datakart\?omrade=/.test(sv.hash)
          && /Ingen tilgangspakker som vises, følger av rollen/.test(sv.notis) && !/Finnes ikke/.test(sv.notis), JSON.stringify(sv));
      }
      // to Altinn-roller: pakkene til begge regnes med
      await tilOv('#/datakart?merk=rolle:daglig-leder&merk=rolle:privatperson');
      f = await flere();
      const iAlle = f.lenker.length;
      sjekk('flere pakker: to Altinn-roller (virksomhet og privatperson) gir pakker i områder for begge', iAlle >= 20 && f.hash.endsWith('&merk=rolle:daglig-leder&merk=rolle:privatperson&fra=rolle'), String(iAlle));
      // «Data for» = Virksomhet: pakkene for privatpersoner regnes ikke med, men rollene står fortsatt i adressen
      await dataFor(ov, 'virksomhet');
      await ov.waitForFunction((n) => window.__oversikt.K.filtre.for === 'virksomhet' && document.querySelectorAll('.ov-ogsa a').length < n, iAlle); await rolig(ov);
      const fV = await flere();
      sjekk('flere pakker: «Data for» = Virksomhet fjerner områdene for privatpersoner fra linjen, rollene står i adressen', fV.lenker.length === 16 && fV.hash.endsWith('&merk=rolle:daglig-leder&merk=rolle:privatperson&fra=rolle'), fV.lenker.length + ' ' + fV.hash);
      await dataFor(ov, 'alle');
      await ov.waitForFunction((n) => window.__oversikt.K.filtre.for === 'alle' && document.querySelectorAll('.ov-ogsa a').length === n, iAlle);
    }
    sjekk('oversikt: tjenesten fra en gammel lenke vises og er fremhevet i grafen', await (async () => { await tilOv('#/datakart?valgt=tjeneste:ske-innrapportering-amelding'); return ov.evaluate(() => { const si = window.__oversikt.S.mk.slice(2); const e = document.querySelector('.kart-g-tjeneste[data-si="' + si + '"]'); return !!e && e.classList.contains('on'); }); })());
    // søket i toppen virker i Datakart (uten nettverkskartet)
    await ov.fill('#sok-felt', 'a-ordning');
    await ov.waitForSelector('#sok-panel:not([hidden]) .sok-treff');
    sjekk('oversikt: søket i toppen gir forslag uten feil', await ov.evaluate(() => document.querySelectorAll('#sok-panel .sok-treff').length > 0));
    await ov.keyboard.press('Escape');
    await ov.fill('#sok-felt', '');
    // «Hvem eier hva»
    await tilOv('#/datakart?omrade=skatt-avgift-regnskap-og-toll');
    await ov.click('[data-ov-visning="eiere"]');
    await ov.waitForFunction(() => adr() === '#/datakart?visning=eiere' && document.querySelector('.ov-rutenett'));
    await rolig(ov);
    const R = await ov.evaluate(() => {
      // regnet ut på nytt fra kartdataene, slik skissen (d3_rutenett.py) gjør det: tjenester som nås via minst én pakke
      const K = window.__oversikt.K, D = K.D, pk = new Map();
      const gi = (pi, si) => { if (!K.valid('p:' + pi)) return; if (!pk.has(si)) pk.set(si, new Set()); pk.get(si).add(pi); };
      D.p.forEach((p, pi) => p[4].forEach((si) => gi(pi, si)));
      const omS = new Map(), eS = new Map(); let nfl = 0;
      pk.forEach((ps, si) => { if (ps.size > 1) nfl++; ps.forEach((pi) => { const t = D.p[pi][6]; if (!omS.has(t)) omS.set(t, new Set()); omS.get(t).add(si); }); const e = D.s.e[si]; eS.set(e, (eS.get(e) || 0) + 1); });
      const navnE = (e) => (e >= 0 ? D.e[e][0] : 'Ukjent eier');
      const eiere = [...eS.keys()].sort((a, b) => eS.get(b) - eS.get(a) || navnE(a).localeCompare(navnE(b), 'nb'));
      const om = [...omS.keys()].sort((a, b) => omS.get(b).size - omS.get(a).size || D.th[a][0].localeCompare(D.th[b][0], 'nb'));
      const kolAv = (e) => Math.min(eiere.indexOf(e), 12);
      const rader = om.map((t) => [omS.get(t)]);
      const forventet = rader.map(([sv]) => { const c = new Array(eiere.length > 12 ? 13 : eiere.length).fill(0); sv.forEach((si) => c[kolAv(D.s.e[si])]++); return [sv.size, ...c].join(','); });
      const tabell = document.querySelector('.ov-rutenett');
      const vist = [...tabell.querySelectorAll('tbody tr')].map((tr) => [tr.querySelector('.ov-stolpe-tall').textContent.replace(/\s/g, ''), ...[...tr.querySelectorAll('td:not(.ov-stolpe)')].map((td) => (td.querySelector('.ov-celle') ? td.querySelector('.ov-celle').textContent : '0'))].join(','));
      const radNavn = [...tabell.querySelectorAll('tbody th.ov-rad')].map((t) => t.textContent.trim());
      const celler = [...tabell.querySelectorAll('.ov-celle')];
      const fl = (sv) => [...sv].filter((si) => pk.get(si).size > 1).length;
      const merket = celler.every((b) => { const v = window.__oversikt.finnCelle(b.dataset.celle), c = v.rad.celler[v.c]; return b.classList.contains('ov-flere') === (fl(c.sv) * 2 >= c.n); });
      const radLenker = [...tabell.querySelectorAll('tbody th.ov-rad a')].map((a) => adr(a.getAttribute('href'))), kolLenker = [...tabell.querySelectorAll('thead th.ov-kol a')].map((a) => adr(a.getAttribute('href')));
      return { tot: pk.size, nfl, sum: document.querySelector('.ov-eiere .ov-sum').textContent, rader: vist.length, kol: tabell.querySelectorAll('thead th.ov-kol').length, ulike: vist.filter((v, i) => v !== forventet[i]).slice(0, 3), forventet: forventet.length,
        forste: radNavn[0] + ' / ' + navnE(eiere[0]), siste: radNavn[radNavn.length - 1], andreKol: [...tabell.querySelectorAll('thead th.ov-kol')].pop().textContent,
        aria: celler.every((b) => /^.+, .+: \d+ tjenester?(, \d+ via flere pakker)?\. Vis tjenestene$/.test(b.getAttribute('aria-label') || '') && b.getAttribute('aria-pressed') === 'false'), knapper: celler.every((b) => b.tagName === 'BUTTON'),
        merket, radLenker: radLenker.length && radLenker.every((h) => /^#\/omrade\/[a-z0-9-]+$/.test(h)), kolLenker: kolLenker.length === 12 && kolLenker.every((h) => /^#\/eier\/[a-z0-9-]+$/.test(h)),
        forklaring: document.querySelectorAll('.ov-forklaring .ov-ft-celle').length, stolper: document.querySelectorAll('.ov-stolpe-fl').length, kstolper: document.querySelectorAll('.ov-kstolpe-s').length,
        liste: (document.querySelector('.ov-liste-hint') || {}).textContent || '' };
    });
    sjekk('Hvem eier hva: alle områdene har egen rad, 12 tjenesteeiere pluss «Andre»', R.rader === R.forventet && R.rader > 30 && R.kol === 13 && !/^Andre \d+ områder$/.test(R.siste) && /^Andre \(\d+\)$/.test(R.andreKol.trim()), JSON.stringify([R.rader, R.kol, R.siste, R.andreKol]));
    sjekk('Hvem eier hva: tallene stemmer med en ny utregning fra dataene (som i skissen D-3)', R.ulike.length === 0 && R.forventet === R.rader && new RegExp(R.tot.toLocaleString('nb').replace(/\s/g, '\\s') + ' tjenester nås via pakker, ' + R.nfl + ' av dem via flere pakker').test(R.sum), JSON.stringify(R.ulike) + ' ' + R.sum);
    sjekk('Hvem eier hva: 1 406 tjenester nås via pakker, 622 via flere (også dem pakken lister uten regel, som tjenestesidene og skissen)', R.tot === 1406 && R.nfl === 622 && /1\s406 tjenester nås via pakker, 622 av dem via flere pakker/.test(R.sum), R.tot + ' / ' + R.nfl + ' / ' + R.sum);
    sjekk('Hvem eier hva: cellene er knapper med aria-label (område, eier, antall) og aria-pressed', R.aria && R.knapper);
    // tastatur: rutenettet er én Tab-stopp, piltastene flytter mellom cellene
    const tast = await ov.evaluate(() => [...document.querySelectorAll('.ov-celle')].filter((x) => x.tabIndex >= 0).length);
    await ov.focus('.ov-celle[tabindex="0"]');
    const pos = () => ov.evaluate(() => document.activeElement.dataset.r + ',' + document.activeElement.dataset.c);
    const p0 = await pos(); await ov.keyboard.press('ArrowRight'); const p1 = await pos(); await ov.keyboard.press('ArrowDown'); const p2 = await pos();
    await ov.keyboard.press('ArrowLeft'); await ov.keyboard.press('Home'); const p3 = await pos(); await ov.keyboard.press('Control+End'); const p4 = await pos();
    const tast2 = await ov.evaluate(() => ({ n: [...document.querySelectorAll('.ov-celle')].filter((x) => x.tabIndex >= 0).length, siste: document.activeElement === [...document.querySelectorAll('.ov-celle')].pop() }));
    sjekk('Hvem eier hva: rutenettet er én Tab-stopp, og piltastene, Home og Ctrl+End flytter mellom cellene', tast === 1 && tast2.n === 1 && tast2.siste && p0 === '0,0' && p1 === '0,1' && p2.startsWith('1,') && p3 === '1,0' && p4.startsWith((R.rader - 1) + ','), [tast, p0, p1, p2, p3, p4].join(' '));
    // oransje hjørne med kant i flatens farge, så det synes også på de mørkeste trinnene
    const hj = await ov.evaluate(() => { const e = document.querySelector('.ov-celle.ov-flere.ov-k4') || document.querySelector('.ov-celle.ov-flere.ov-k3'); const a = getComputedStyle(e, '::after'), b = getComputedStyle(e, '::before');
      return { fl: a.backgroundColor, kant: b.backgroundColor, flate: getComputedStyle(document.querySelector('.ov-panel')).backgroundColor, stor: parseFloat(b.width) > parseFloat(a.width) }; });
    sjekk('Hvem eier hva: det oransje hjørnet har en kant i flatens farge', hj.kant === hj.flate && hj.stor && hj.fl !== hj.kant, JSON.stringify(hj));
    sjekk('Hvem eier hva: oransje hjørne når minst halvparten nås via flere pakker; søyler per område og per eier; forklaring', R.merket && R.stolper > 0 && R.kstolper === 13 && R.forklaring >= 6, JSON.stringify([R.stolper, R.kstolper, R.forklaring]));
    sjekk('Hvem eier hva: radnavnene lenker til området og kolonnenavnene til tjenesteeieren', R.radLenker && R.kolLenker);
    sjekk('Hvem eier hva: hint om å klikke på en celle', /Klikk på en celle/.test(R.liste));
    await bilde(ov, '51-hvem-eier-hva');
    const celle = await ov.evaluate(() => { const b = [...document.querySelectorAll('.ov-celle')].find((x) => /Skatteetaten/.test(x.getAttribute('aria-label')) && /^Forhold ved virksomheten/.test(x.getAttribute('aria-label'))); return b.dataset.celle; });
    await ov.click(`.ov-celle[data-celle="${celle}"]`);
    await ov.waitForFunction((c) => adr() === '#/datakart?visning=eiere&celle=' + c && document.querySelector('.ov-tj-liste'), celle);
    const L = await ov.evaluate(() => { const b = document.querySelector('.ov-celle[aria-pressed="true"]'), n = Number(b.textContent), li = [...document.querySelectorAll('.ov-tj-liste > li')];
      return { n, li: li.length, t: document.querySelector('#ov-liste-t').textContent, tj: li.every((x) => /^#\/tjeneste\/[^/]+$/.test(adr(x.querySelector('a.ov-tj').getAttribute('href')))),
        pk: li.every((x) => x.querySelectorAll('.ov-tj-pakker a[href^="/pakke/"]').length >= 1), flere: li.filter((x) => x.querySelectorAll('.ov-tj-pakker a').length > 1).every((x) => !!x.querySelector('.ov-merke-flere')),
        fokus: document.activeElement === b, region: document.querySelector('.ov-liste').getAttribute('role') }; });
    sjekk('Hvem eier hva: klikk på en celle lister tjenestene med lenker og pakkene som gir dem', L.t === 'Forhold ved virksomheten · Skatteetaten' && L.li === L.n && L.tj && L.pk && L.flere && L.region === 'region', JSON.stringify(L));
    await ov.click('.ov-tj-liste a.ov-tj >> nth=0');
    await ov.waitForFunction(() => /^#\/tjeneste\//.test(adr()) && document.querySelector('#innhold .h1'));
    await ov.goBack();
    await ov.waitForFunction((c) => adr() === '#/datakart?visning=eiere&celle=' + c && document.querySelector('.ov-tj-liste'), celle);
    sjekk('Hvem eier hva: lenken til tjenesten virker, og Tilbake gir samme celle', true);
    await ov.goBack();
    await ov.waitForFunction(() => adr() === '#/datakart?visning=eiere' && !document.querySelector('.ov-tj-liste') && document.querySelector('.ov-rutenett'));
    await ov.goForward();
    await ov.waitForFunction((c) => adr() === '#/datakart?visning=eiere&celle=' + c && document.querySelector('.ov-tj-liste'), celle);
    sjekk('Hvem eier hva: Tilbake fra en valgt celle gir rutenettet uten valgt celle (cellen er et eget punkt i historikken)', true);
    await ov.click('[data-ov-lukk]');
    await ov.waitForFunction(() => adr() === '#/datakart?visning=eiere' && !document.querySelector('.ov-tj-liste'));
    sjekk('Hvem eier hva: «Lukk listen»', true);
    await ov.keyboard.press('Shift+Tab');   // tastatur: cellene nås med Tab og åpnes med Enter
    await ov.focus('.ov-celle >> nth=0');
    await ov.keyboard.press('Enter');
    await ov.waitForFunction(() => /celle=/.test(adr()) && document.querySelector('.ov-tj-liste'));
    sjekk('Hvem eier hva: Enter på en celle åpner listen', true);
    await ov.click('[data-ov-visning="klynge"]');
    await ov.waitForFunction(() => adr() === '#/datakart?omrade=skatt-avgift-regnskap-og-toll' && document.querySelector('.ov-graf .kart-g-boks'));
    sjekk('oversikt: tilbake til klyngeoversikten gir området som sist ble vist', true);
    // «Data for»: Privatperson
    await dataFor(ov, 'person');
    await ov.waitForFunction(() => window.__oversikt.K.filtre.for === 'person' && document.querySelector('.ov-graf .kart-g-boks'));
    const pp = await ov.evaluate(() => { const o = window.__oversikt, K = o.K, om = o.sokTreff('').filter((x) => x.type === 'omrade'); return { alle: om.every((x) => K.valid('t:' + K.IX.th.get(x.id))), n: om.length, hash: adr() }; });
    sjekk('oversikt: «Data for» Privatperson gir bare områdene som gjelder, og et gyldig område i adressen', pp.alle && pp.n > 0 && /^#\/datakart\?omrade=[a-z-]+$/.test(pp.hash), JSON.stringify(pp));
    await dataFor(ov, 'virksomhet');
    await ov.waitForFunction(() => window.__oversikt.K.filtre.for === 'virksomhet');
    await ov.click('[data-ov-visning="eiere"]');
    await ov.waitForSelector('.ov-rutenett');
    await dataFor(ov, 'alle');
    await ov.waitForFunction(() => window.__oversikt.K.filtre.for === 'alle' && document.querySelector('.ov-rutenett'));
    // ---------- «Vis for» i «Hvem eier hva»: markerer kolonnen (en tjenesteeier) eller raden (et område) ----------
    {
      await tilOv('#/datakart?visning=eiere', '.ov-rutenett');
      const typer = await ov.evaluate(() => { const o = window.__oversikt; return [...new Set(o.sokKilde().map((x) => x.type))].join(','); });
      sjekk('Hvem eier hva: «Vis for» søker bare i fullmaktsområder og tjenesteeiere', typer === 'omrade,eier', typer);
      await visFor(ov, 'Skatteetaten', 'Tjenesteeier');
      await ov.waitForFunction(() => adr() === '#/datakart?visning=eiere&merk=eier:skatteetaten' && document.querySelector('.ov-rutenett th.ov-kol.ov-merket'));
      const em = await ov.evaluate(() => ({ kol: document.querySelector('.ov-rutenett th.ov-kol.ov-merket').textContent.trim(), celler: document.querySelectorAll('.ov-rutenett td.ov-merket').length, linje: document.querySelector('.ov-eiere .ov-markert').textContent, chip: document.querySelector('.ov-chip').textContent }));
      sjekk('Hvem eier hva: en tjenesteeier i «Vis for» markerer kolonnen, står i adressen (merk=eier:) og i brikken', em.kol === 'Skatteetaten' && em.celler >= 10 && /Tjenesteeieren Skatteetaten/.test(em.linje) && /Tjenesteeier\s*Skatteetaten/.test(em.chip), JSON.stringify(em));
      await visFor(ov, 'Personale', 'Område');
      await ov.waitForFunction(() => adr() === '#/datakart?visning=eiere&merk=omrade:personale' && document.querySelector('.ov-rutenett tr.ov-merket-rad'));
      sjekk('Hvem eier hva: et område markerer raden', await ov.evaluate(() => document.querySelector('tr.ov-merket-rad th.ov-rad').textContent.trim() === 'Personale'));
      await ov.click('[data-ov-chipx]');
      await ov.waitForFunction(() => adr() === '#/datakart?visning=eiere' && !document.querySelector('.ov-merket'));
      sjekk('Hvem eier hva: × i brikken fjerner markeringen, og fokus går til søkefeltet', await ov.evaluate(() => document.activeElement.id === 'ov-visfor'));
    }
    // ---------- ArchiMate (tredje visning): bryteren, «Vis for», fanene, Tilpass, Last ned, teksten og Open Exchange-fila ----------
    {
      const tilAm = async (hash) => { await ov.evaluate((h) => { location.hash = h; }, hash); await ov.waitForSelector('#ov-rot .am-svg'); await rolig(ov); await ov.waitForFunction(() => window.__oversikt.mal); };
      await tilOv('#/datakart?omrade=personale&merk=pakke:a-ordning');
      await ov.click('[data-ov-visning="archimate"]');
      await ov.waitForFunction(() => adr() === '#/datakart?visning=archimate&utsnitt=pakke:a-ordning' && document.querySelector('#ov-rot .am-svg'));
      await ov.waitForFunction(() => window.__oversikt.mal); await rolig(ov);
      const a1 = await ov.evaluate(() => {
        const o = window.__oversikt, M = o.amModell(o.S.ut), svg = document.querySelector('.am-svg'), fill = (s) => [...svg.querySelectorAll(s)].map((e) => e.getAttribute('fill'));
        return { h2: document.querySelector('#ov-am-t').textContent, chip: document.querySelector('.ov-chip').textContent, visning: [...document.querySelectorAll('[data-ov-visning]')].map((b) => b.textContent + '=' + b.getAttribute('aria-pressed')).join(','),
          faner: [...document.querySelectorAll('[role=tablist] [role=tab]')].map((t) => t.textContent + '=' + t.getAttribute('aria-selected') + '/' + t.tabIndex).join(','), panel: document.querySelector('[role=tabpanel]').getAttribute('aria-labelledby'),
          lag: fill('.am-lag').join(','), lagNavn: [...svg.querySelectorAll('.am-lagnavn')].map((t) => t.textContent).join(','), rolle: fill('a[data-am-k^="r:"] .am-boks')[0], tj: fill('a[data-am-k^="s:"] .am-boks')[0], node: (svg.querySelector('.am-ikon') && fill('.am-boks').includes('#c9e7b7')),
          nTj: svg.querySelectorAll('a[data-am-k^="s:"]').length, mangler: svg.querySelectorAll('.am-mangler').length, utenMal: [...M.tj.values()].filter((t) => !t.mal.length).length, mTj: M.tj.size,
          roller: svg.querySelectorAll('a[data-am-k^="r:"]').length, mRoller: M.roller.length, pakke: !!svg.querySelector('a[data-am-k="p:' + o.K.IX.p.get('a-ordning') + '"]'),
          tittel: svg.getAttribute('role') + ' ' + (svg.querySelector('title') || {}).textContent, lenker: [...svg.querySelectorAll('a')].every((a) => a.getAttribute('aria-label') && adr(a.getAttribute('href'))), skjult: [...svg.children].filter((e) => e.tagName === 'g').every((g) => g.getAttribute('aria-hidden') === 'true'),
          sideRull: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
      sjekk('ArchiMate: bryteren har tre visninger, og byttet fra klyngeoversikten tar med pakken (utsnitt=pakke:a-ordning i adressen og i brikken)', a1.visning === 'Klyngeoversikt=false,Hvem eier hva=false,ArchiMate=true' && /Pakke: A-ordningen/.test(a1.h2) && /Pakke\s*A-ordningen/.test(a1.chip), a1.visning + ' / ' + a1.h2);
      sjekk('ArchiMate: fanene Lagdelt · Bokser · Systemer (WAI-ARIA tabs, én Tab-stopp, tabpanel merket med fanen)', a1.faner === 'Lagdelt=true/0,Bokser=false/-1,Systemer=false/-1' && a1.panel === 'ov-fane-lagdelt', a1.faner);
      sjekk('ArchiMate (Lagdelt): tre lag med ArchiMate-fargene (forretning, applikasjon, teknologi)', a1.lag === '#fffbe0,#e6fbfb,#ecf6e4' && a1.lagNavn === 'FORRETNINGSLAG,APPLIKASJONSLAG,TEKNOLOGILAG', a1.lag);
      sjekk('ArchiMate (Lagdelt): rolle gul (#ffffb5), tjeneste blå (#b5ffff), plattformen grønn (#c9e7b7)', a1.rolle === '#ffffb5' && a1.tj === '#b5ffff' && a1.node, JSON.stringify([a1.rolle, a1.tj, a1.node]));
      sjekk('ArchiMate (Lagdelt): A-ordningen med alle tjenestene, «Målsystem ikke oppgitt» der målsystemet mangler, og rollene (de største, resten i «+ N roller»)', a1.pakke && a1.nTj === a1.mTj && a1.mangler === a1.utenMal && a1.roller === Math.min(a1.mRoller, 6) && a1.mRoller > 6, JSON.stringify({ tj: a1.nTj, m: a1.mangler, u: a1.utenMal, r: a1.roller, mr: a1.mRoller }));
      sjekk('ArchiMate: diagrammet er en gruppe med tittel, alle lenker har navn, det dekorative er skjult for skjermlesere', /^group ArchiMate · Pakke: A-ordningen/.test(a1.tittel) && a1.lenker && a1.skjult, a1.tittel);
      // etikett i navn (WCAG 2.5.3, axe label-content-name-mismatch uten unntak): en lang tekst er kuttet med «…» i et
      // aria-hidden tspan, og resten står gjennomsiktig og klippet bort, så tekstinnholdet er hele teksten. Navnet på hver boks
      // begynner med den, i samme rekkefølge
      const etikett = await ov.evaluate(() => {
        const n = (x) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
        const tekstUtenSkjult = (t) => [...t.childNodes].filter((c) => !(c.nodeType === 1 && c.getAttribute('aria-hidden') === 'true')).map((c) => c.textContent).join('');
        const lenker = [...document.querySelectorAll('.am-svg a.am-lenke')];
        const feil = lenker.filter((a) => {
          const deler = [...a.querySelectorAll('.am-tekst, .am-under, .am-rammetittel')].map(tekstUtenSkjult), navn = n(a.getAttribute('aria-label'));
          if (!deler.length || deler.some((d) => d.includes('…'))) return true;
          let i = 0; for (const d of deler) { const j = navn.indexOf(n(d), i); if (j < 0 || (i === 0 && j > 0) || j > i + 40) return true; i = j + n(d).length; }
          return false;
        }).map((a) => a.getAttribute('aria-label'));
        const kuttet = [...document.querySelectorAll('.am-svg text[clip-path]')].filter((t) => t.querySelector('tspan[aria-hidden="true"]') && t.querySelector('tspan[fill-opacity="0"]')).length;
        return { feil, kuttet };
      });
      sjekk('ArchiMate: navnet på hver boks begynner med hele den synlige teksten, i samme rekkefølge (lange navn kuttes med «…» skjult for skjermlesere)', etikett.feil.length === 0, etikett.feil.slice(0, 3).join(' | ') + ' kuttet=' + etikett.kuttet);
      sjekk('ArchiMate: siden ruller ikke sideveis på 1440 px', a1.sideRull <= 0, String(a1.sideRull));
      await bilde(ov, '80-archimate-lagdelt');
      // en rolle i diagrammet bytter utsnitt (tastatur: Tab og Enter), Tilbake gir pakken igjen
      await ov.evaluate(() => document.querySelector('.am-rull').focus());
      await ov.keyboard.press('Tab');   // området (rammen)
      // Den interne Hovedadministrator-rollen er ikke lenger i kartdataene: tilgangspakken Hovedadministrator er en pakke, og
      // ArchiMate viser bare roller i Enhetsregisteret (og Privatperson / vergemålsområder) som Business Role
      const hadm = await ov.evaluate(() => { const o = window.__oversikt, M = o.amModell(o.S.ut), D = o.K.D;
        return { hadm: M.roller.some((x) => x.id === 'hovedadministrator') || D.id.r.includes('hovedadministrator'), kilder: [...new Set(M.roller.map((x) => x.kilde))],
          rk: D.rk, samle: M.roller.some((x) => x.pakke), lenker: [...document.querySelectorAll('.am-svg a[aria-label^="Hovedadministrator"]')].length,
          sum: document.querySelector('.ov-am .ov-sum').textContent, tekst: o.amTekstHtml(M, o.amVisning().L, o.amVis, 'lagdelt') }; });
      sjekk('ArchiMate: A-ordningen har bare roller i Enhetsregisteret (10 roller), ingen Hovedadministrator som rolle eller tilgangspakke, i diagrammet, teksten og sammendraget',
        !hadm.hadm && hadm.kilder.length === 1 && hadm.kilder[0] === 'Enhetsregisteret' && !hadm.samle && hadm.lenker === 0 && !hadm.rk.includes('Altinn 3')
        && /^10 roller\b/.test(hadm.sum) && !/Hovedadministrator/.test(hadm.sum) && !/Hovedadministrator/.test(hadm.tekst), JSON.stringify(Object.assign({}, hadm, { tekst: '' })));
      // Vergemålspakkene: vergemålsområdet (slått sammen med pakken i dataene) er Business Role pakken følger av. Brukertypen
      // Selvregistrert bruker og rollene i Digitalt dødsbo står i kartet (Vis som figur virker), men tegnes ikke i ArchiMate.
      const vg = await ov.evaluate(() => { const o = window.__oversikt, D = o.K.D;
        const M = o.amModell('pakke:vergemal-bank-representasjon-dagligbank'), r = M.roller[0] || {};
        const rel = M.rel.filter((x) => x.fra === r.k && x.til.startsWith('p:'));
        const S = o.amModell('rolle:selvregistrert'), DB = o.amModell('rolle:urn:domstolene:digitaltdodsbo:skifteattest');
        const A = o.amModell('pakke:a-ordning');
        return { ok: M.ok, n: M.roller.length, vergemal: !!r.vergemal, navn: r.navn, type: (M.el.get(r.k) || {}).type, kilde: ((M.el.get(r.k) || {}).eg || {}).kilde,
          rel: rel.map((x) => x.navn), aRel: [...new Set(A.rel.filter((x) => x.fra.startsWith('r:') && x.til.startsWith('p:')).map((x) => x.navn))],
          selvIKart: D.id.r.includes('selvregistrert'), dodsboIKart: D.id.r.includes('urn:domstolene:digitaltdodsbo:skifteattest'), selvAm: S.ok, dbAm: DB.ok,
          sok: o.sokKilde().filter((x) => x.type === 'rolle' && /Selvregistrert|Skifteattest/.test(x.navn)).length };
      });
      sjekk('ArchiMate: vergemålspakken følger av vergemålsområdet som Business Role (Vergemålsregisteret), med relasjonen «får automatisk»',
        vg.ok && vg.n === 1 && vg.vergemal && vg.navn === 'Bank - Representasjon dagligbank' && vg.type === 'rolle' && vg.kilde === 'Vergemålsområde i Vergemålsregisteret'
        && vg.rel.join() === 'får automatisk' && vg.aRel.join() === 'får automatisk', JSON.stringify(vg));
      sjekk('ArchiMate: Selvregistrert bruker og Skifteattest står i kartdataene, men tegnes ikke som Business Role (og tilbys ikke i «Vis for» i ArchiMate)',
        vg.selvIKart && vg.dodsboIKart && !vg.selvAm && !vg.dbAm && vg.sok === 0, JSON.stringify(vg));
      await ov.keyboard.press('Tab');   // den første rollen (fra Enhetsregisteret)
      const rolle = await ov.evaluate(() => { const a = document.activeElement; return { href: adr(a.getAttribute('href')), fokus: a.matches('.am-svg a[data-am-k^="r:"]'), stroke: (() => { const r = a.querySelector('.am-boks'); return getComputedStyle(r).stroke + ' ' + getComputedStyle(r).strokeWidth; })() }; });
      sjekk('ArchiMate: boksene for roller er lenker som kan få fokus, med synlig fokus (tykk blå ramme)', rolle.fokus && /^#\/datakart\?visning=archimate&utsnitt=rolle:/.test(rolle.href) && /rgb\(11, 87, 208\) 3\.5px/.test(rolle.stroke), JSON.stringify(rolle));
      await ov.keyboard.press('Enter');
      await ov.waitForFunction((h) => adr() === h && /Rolle: /.test(document.querySelector('#ov-am-t').textContent), rolle.href);
      sjekk('ArchiMate: Enter på en rolle tegner rollen (utsnitt=rolle: i adressen, «Rolle» i brikken)', await ov.evaluate(() => /^Rolle/i.test(document.querySelector('.ov-chip-type').textContent)));
      await ov.goBack();
      await ov.waitForFunction(() => /utsnitt=pakke:a-ordning$/.test(adr()) && document.querySelector('.am-svg'));
      sjekk('ArchiMate: Tilbake gir pakken igjen', true);
      // fanene med piltastene
      await ov.focus('#ov-fane-lagdelt');
      await ov.keyboard.press('ArrowRight');
      await ov.waitForFunction(() => /&fane=bokser$/.test(adr()) && document.activeElement.id === 'ov-fane-bokser' && document.querySelector('#ov-fane-bokser').getAttribute('aria-selected') === 'true');
      const b1 = await ov.evaluate(() => ({ rammer: [...document.querySelectorAll('.am-svg .am-rammetittel')].map((t) => t.textContent), linjer: document.querySelectorAll('.am-svg .am-linje').length, panel: document.querySelector('[role=tabpanel]').getAttribute('aria-labelledby') }));
      sjekk('ArchiMate: pil høyre går til «Bokser» (fane=bokser), med nesting i rammer og ingen linjer', b1.linjer === 0 && b1.rammer.some((t) => /^Roller som pakken følger av \(10\)/.test(t)) && !b1.rammer.some((t) => /tilgangspakker som gir/.test(t)) && b1.rammer.includes('Fullmaktsområde: Personale') && b1.rammer.includes('Altinn 3 (systemer)') && b1.panel === 'ov-fane-bokser', JSON.stringify(b1));
      await bilde(ov, '81-archimate-bokser');
      await ov.keyboard.press('End');
      await ov.waitForFunction(() => /&fane=systemer$/.test(adr()) && document.activeElement.id === 'ov-fane-systemer');
      const s1 = await ov.evaluate(() => ({ eksempel: [...document.querySelectorAll('.am-svg .am-merke')].map((t) => t.textContent).join(), stiplet: document.querySelector('.am-svg .am-eksempel').getAttribute('stroke-dasharray'), tekst: document.querySelector('.am-svg').textContent }));
      sjekk('ArchiMate: End går til «Systemer»; sluttbrukersystemet er tydelig merket som eksempel (EKSEMPEL, stiplet)', s1.eksempel === 'EKSEMPEL' && !!s1.stiplet && /Lønnssystem \(eksempel\)/.test(s1.tekst) && /Systembruker/.test(s1.tekst) && /Maskinporten/.test(s1.tekst), JSON.stringify({ e: s1.eksempel, s: s1.stiplet }));
      await ov.keyboard.press('Home');
      await ov.waitForFunction(() => adr() === '#/datakart?visning=archimate&utsnitt=pakke:a-ordning' && document.activeElement.id === 'ov-fane-lagdelt');
      sjekk('ArchiMate: Home går til «Lagdelt» (uten fane= i adressen)', true);
      // «Vis for» med tastaturet: skriv, pil ned, Enter
      await ov.focus('#ov-visfor');
      await ov.keyboard.type('skatteeta');
      await ov.waitForSelector('#ov-visfor-liste:not([hidden]) .ov-vf-valg');
      // pil ned til tjenesteeieren (et område og en pakke kan også hete noe med Skatteetaten)
      const iE = await ov.evaluate(() => [...document.querySelectorAll('.ov-vf-valg')].findIndex((o) => o.querySelector('.ov-vf-type').textContent === 'Tjenesteeier' && o.querySelector('.ov-vf-navn').textContent === 'Skatteetaten'));
      for (let k = 0; k <= iE; k++) await ov.keyboard.press('ArrowDown');
      const cb = await ov.evaluate(() => { const i = document.querySelector('#ov-visfor'), a = i.getAttribute('aria-activedescendant'), o = a && document.getElementById(a);
        return { rolle: i.getAttribute('role'), apen: i.getAttribute('aria-expanded'), kontroll: i.getAttribute('aria-controls'), liste: document.querySelector('#ov-visfor-liste').getAttribute('role'), aktiv: o && o.getAttribute('aria-selected'), tekst: o && o.textContent, etikett: document.querySelector('label[for="ov-visfor"]').textContent, fokus: document.activeElement === i }; });
      sjekk('«Vis for»: combobox med listbox (aria-expanded, aria-controls, aria-activedescendant), etiketten «Vis for», fokus blir i feltet', cb.rolle === 'combobox' && cb.apen === 'true' && cb.kontroll === 'ov-visfor-liste' && cb.liste === 'listbox' && cb.aktiv === 'true' && cb.etikett === 'Vis for' && cb.fokus && /^TjenesteeierSkatteetaten/.test(cb.tekst), JSON.stringify(cb));
      await ov.keyboard.press('Enter');
      await ov.waitForFunction(() => adr() === '#/datakart?visning=archimate&utsnitt=eier:skatteetaten' && /Tjenesteeier: Skatteetaten/.test(document.querySelector('#ov-am-t').textContent));
      sjekk('«Vis for»: Enter velger treffet (utsnitt=eier:skatteetaten), listen lukkes og feltet tømmes', await ov.evaluate(() => document.querySelector('#ov-visfor-liste').hidden && document.querySelector('#ov-visfor').value === '' && document.querySelector('#ov-visfor').getAttribute('aria-expanded') === 'false'));
      await ov.keyboard.type('pers');
      await ov.waitForSelector('#ov-visfor-liste:not([hidden])');
      await ov.keyboard.press('Escape');
      const esc1 = await ov.evaluate(() => [document.querySelector('#ov-visfor-liste').hidden, document.querySelector('#ov-visfor').value]);
      await ov.keyboard.press('Escape');
      const esc2 = await ov.evaluate(() => document.querySelector('#ov-visfor').value);
      sjekk('«Vis for»: Esc lukker listen, og Esc igjen tømmer feltet', esc1[0] === true && esc1[1] === 'pers' && esc2 === '', JSON.stringify([esc1, esc2]));
      const ingenEgne = await ov.evaluate(() => !window.__oversikt.sokKilde().some((x) => x.type === 'egen') && window.__oversikt.sokKilde().some((x) => x.type === 'rolle') && window.__oversikt.sokKilde().some((x) => x.type === 'pakke'));
      sjekk('«Vis for»: søker i områder, pakker, tjenesteeiere og roller; egne roller bare når brukeren er logget inn', ingenEgne);
      // × går opp til fullmaktsområdet
      await ov.click('[data-ov-chipx]');
      await ov.waitForFunction(() => /utsnitt=omrade:/.test(adr()) && /Område: /.test(document.querySelector('#ov-am-t').textContent));
      sjekk('ArchiMate: × i brikken går opp til fullmaktsområdet (som ikke har ×)', await ov.evaluate(() => !document.querySelector('[data-ov-chipx]') && document.activeElement.id === 'ov-visfor'));
      // et stort utsnitt samles («+ N»), og målsystemene kommer fra GET /api/malsystemer
      await tilAm('#/datakart?visning=archimate&utsnitt=omrade:forhold-ved-virksomheten');
      const api = await (await ov.request.get(BASIS + '/api/malsystemer')).json();
      const st = await ov.evaluate((api) => {
        const o = window.__oversikt, M = o.amModell(o.S.ut), K = o.K, svg = document.querySelector('.am-svg');
        const feil = [...M.tj.values()].filter((t) => JSON.stringify(t.mal.map((m) => [m.type, m.ref])) !== JSON.stringify((api.tjenester[K.D.id.s[t.si]] || []).map((m) => [m.type, m.referanse]))).length;
        return { feil, med: [...M.tj.values()].filter((t) => t.mal.length).length, flere: [...svg.querySelectorAll('a .am-flere')].map((e) => e.parentNode.textContent.trim()).filter((t) => /^\+ \d+ (tjenester|pakker|roller|tjenesteeiere)/.test(t)).length, sum: document.querySelector('.ov-am .ov-sum').textContent, modus: o.amVisning().L.modus };
      }, api);
      sjekk('ArchiMate: målsystemene er de samme som i GET /api/malsystemer (resourceReferences)', st.feil === 0 && st.med > 50 && api.antall.app > 500, JSON.stringify({ f: st.feil, m: st.med, a: api.antall }));
      sjekk('ArchiMate (Lagdelt): et stort område samles med «+ N tjenester», «+ N pakker» og «+ N roller» (lenker til Utforsk)', st.modus === 'pakker' && st.flere >= 4 && /Diagrammet viser .*de første tjenestene i hver/.test(st.sum), JSON.stringify(st));
      await bilde(ov, '82-archimate-stort-omrade');
      await ov.click('#ov-fane-systemer');
      await ov.waitForFunction(() => /fane=systemer/.test(adr()) && document.querySelector('.am-svg'));
      const sy = await ov.evaluate(() => ({ app: [...document.querySelectorAll('.am-svg .am-tekst')].filter((t) => /^Altinn-app /.test(t.textContent)).length, real: document.querySelectorAll('.am-svg .am-linje-realisering').length, mangler: !!document.querySelector('.am-svg .am-mangler') }));
      sjekk('ArchiMate (Systemer): målsystemene fra dataene realiserer tjenestene, og «Målsystem ikke oppgitt» for resten', sy.app >= 5 && sy.real >= 5 && sy.mangler, JSON.stringify(sy));
      await bilde(ov, '83-archimate-systemer');
      // Tilpass: avkrysningsboksene, huskes i nettleseren; Esc lukker og gir fokus til knappen
      await tilAm('#/datakart?visning=archimate&utsnitt=pakke:a-ordning');
      await ov.click('#ov-tilpass');
      const tp = await ov.evaluate(() => ({ apen: document.querySelector('#ov-tilpass').getAttribute('aria-expanded'), synlig: document.querySelector('#ov-tilpass-panel').checkVisibility(), valg: [...document.querySelectorAll('#ov-tilpass-panel label')].map((l) => l.textContent + '=' + l.querySelector('input').checked).join(','), fokus: document.activeElement.dataset.ovVis }));
      sjekk('Tilpass: menyen åpnes (aria-expanded) med Roller, Tjenesteeiere, Handlinger på linjene, Manglende målsystem og Teknologilaget', tp.apen === 'true' && tp.synlig && tp.valg === 'Roller=true,Tjenesteeiere=true,Handlinger på linjene=true,Manglende målsystem=true,Teknologilaget=true' && tp.fokus === 'roller', JSON.stringify(tp));
      if (BILDER) await bilde(ov, '84-archimate-tilpass');
      await ov.uncheck('[data-ov-vis="mangler"]');
      await ov.uncheck('[data-ov-vis="teknologi"]');
      await ov.uncheck('[data-ov-vis="roller"]');
      const tp2 = await ov.evaluate(() => ({ mangler: document.querySelectorAll('.am-svg .am-mangler').length, lag: document.querySelectorAll('.am-svg .am-lag').length, roller: document.querySelectorAll('.am-svg a[data-am-k^="r:"]').length, lagret: JSON.parse(localStorage.getItem('navigator-archimate-tilpass') || '{}'), apen: !document.querySelector('#ov-tilpass-panel').hidden }));
      sjekk('Tilpass: uten manglende målsystem, teknologilaget og rollene; valgene lagres, og menyen står åpen', tp2.mangler === 0 && tp2.lag === 2 && tp2.roller === 0 && tp2.lagret.mangler === false && tp2.lagret.teknologi === false && tp2.apen, JSON.stringify(tp2));
      await ov.keyboard.press('Escape');
      sjekk('Tilpass: Esc lukker menyen og gir fokus til knappen', await ov.evaluate(() => document.querySelector('#ov-tilpass-panel').hidden && document.activeElement.id === 'ov-tilpass' && document.querySelector('#ov-tilpass').getAttribute('aria-expanded') === 'false'));
      await ov.evaluate(() => localStorage.removeItem('navigator-archimate-tilpass'));
      await ov.reload(); await ov.waitForSelector('#ov-rot .am-svg'); await ov.waitForFunction(() => window.__oversikt.mal); await rolig(ov);
      // Last ned: XML (Open Exchange), SVG, PNG og Rapport
      await ov.click('#ov-last-ned');
      const ln = await ov.evaluate(() => ({ apen: document.querySelector('#ov-last-ned').getAttribute('aria-expanded'), valg: [...document.querySelectorAll('#ov-last-panel button')].map((b) => b.id).join(','), fokus: document.activeElement.id }));
      sjekk('Last ned: menyen har ArchiMate-fil (.xml), SVG, PNG og Rapport, og fokus går til første valg', ln.apen === 'true' && ln.valg === 'ov-last-xml,ov-last-svg,ov-last-png,ov-rapport' && ln.fokus === 'ov-last-xml', JSON.stringify(ln));
      if (BILDER) await bilde(ov, '85-archimate-last-ned');
      await ov.keyboard.press('Escape');
      sjekk('Last ned: Esc lukker menyen og gir fokus til knappen', await ov.evaluate(() => document.querySelector('#ov-last-panel').hidden && document.activeElement.id === 'ov-last-ned'));
      const lastNed = async (id) => { await ov.click('#ov-last-ned'); const [dl] = await Promise.all([ov.waitForEvent('download'), ov.click('#' + id)]); return { navn: dl.suggestedFilename(), data: require('fs').readFileSync(await dl.path()) }; };
      const xf = await lastNed('ov-last-xml');
      const xml = xf.data.toString('utf8');
      sjekk('Last ned: ArchiMate-fila heter navigatoren-archimate-pakke-a-ordningen.xml, og fokus står på «Last ned»', xf.navn === 'navigatoren-archimate-pakke-a-ordningen.xml' && await ov.evaluate(() => document.activeElement.id === 'ov-last-ned' && document.querySelector('#ov-last-panel').hidden), xf.navn);
      const xv = await ov.evaluate((x) => {
        const NS = 'http://www.opengroup.org/xsd/archimate/3.0/', XSI = 'http://www.w3.org/2001/XMLSchema-instance';
        const d = new DOMParser().parseFromString(x, 'application/xml'), r = d.documentElement, alle = [...d.getElementsByTagNameNS(NS, '*')];
        const ider = alle.filter((e) => e.hasAttribute('identifier')).map((e) => e.getAttribute('identifier')), sett = new Set(ider);
        const ref = (a) => alle.filter((e) => e.hasAttribute(a)).map((e) => e.getAttribute(a));
        const el = [...d.getElementsByTagNameNS(NS, 'element')], rel = [...d.getElementsByTagNameNS(NS, 'relationship')], typ = new Map(el.map((e) => [e.getAttribute('identifier'), e.getAttributeNS(XSI, 'type')]));
        const noder = [...d.getElementsByTagNameNS(NS, 'node')], kob = [...d.getElementsByTagNameNS(NS, 'connection')];
        // lovlige relasjoner i ArchiMate 3.1 (Archis relationships.xml) for de kombinasjonene diagrammene bruker
        const LOV = { 'BusinessRole>Contract': 'ao', 'Contract>ApplicationService': 'o', 'Grouping>Contract': 'acgors', 'BusinessActor>ApplicationService': 'fotv', 'BusinessRole>ApplicationService': 'fotv', 'ApplicationComponent>ApplicationService': 'fiortv',
          'ApplicationInterface>ApplicationService': 'fiotv', 'Node>ApplicationComponent': 'fortv', 'ApplicationComponent>ApplicationComponent': 'cfgorstv', 'ApplicationComponent>ApplicationInterface': 'cfgortv', 'ApplicationInterface>ApplicationComponent': 'fotv',
          'BusinessActor>BusinessRole': 'fiotv', 'BusinessRole>ApplicationComponent': 'fotv', 'ApplicationComponent>BusinessActor': 'fotv', 'Contract>Contract': 'cgos' };
        const BOKST = { Association: 'o', Aggregation: 'g', Realization: 'r', Assignment: 'i', Serving: 'v', Flow: 'f' };
        const ulovlig = rel.filter((x) => !(LOV[typ.get(x.getAttribute('source')) + '>' + typ.get(x.getAttribute('target'))] || '').includes(BOKST[x.getAttributeNS(XSI, 'type')] || '?')).map((x) => typ.get(x.getAttribute('source')) + ' ' + x.getAttributeNS(XSI, 'type') + ' ' + typ.get(x.getAttribute('target')));
        const pakkeTj = rel.filter((x) => typ.get(x.getAttribute('source')) === 'Contract' && typ.get(x.getAttribute('target')) === 'ApplicationService');
        return { feil: d.getElementsByTagName('parsererror').length, rot: r.localName, ns: r.namespaceURI, unike: ider.length === sett.size, ider: ider.length,
          ref: [...ref('source'), ...ref('target'), ...ref('elementRef'), ...ref('relationshipRef'), ...ref('propertyDefinitionRef')].filter((v) => !sett.has(v)).length,
          typer: [...new Set(typ.values())].sort().join(','), rel: rel.length, ulovlig: [...new Set(ulovlig)], handlinger: pakkeTj.length > 0 && pakkeTj.every((x) => /Les/.test(x.textContent)),
          urn: el.some((e) => /urn:altinn:accesspackage:a-ordning/.test(e.textContent)), noder: noder.length, koord: noder.every((n) => ['x', 'y', 'w', 'h'].every((a) => /^-?\d+$/.test(n.getAttribute(a) || ''))), kob: kob.length,
          kobRef: kob.every((c) => sett.has(c.getAttribute('source')) && sett.has(c.getAttribute('target'))), navn: (d.getElementsByTagNameNS(NS, 'name')[0] || {}).textContent, lang: (d.getElementsByTagNameNS(NS, 'name')[0] || { getAttribute: () => '' }).getAttribute('xml:lang') };
      }, xml);
      sjekk('Open Exchange: gyldig XML i ArchiMate 3-navnerommet, unike id-er, og alle referanser (source, target, elementRef, relationshipRef, propertyDefinitionRef) peker på noe som finnes', xv.feil === 0 && xv.rot === 'model' && xv.ns === 'http://www.opengroup.org/xsd/archimate/3.0/' && xv.unike && xv.ref === 0 && xv.ider > 20, JSON.stringify({ f: xv.feil, u: xv.unike, r: xv.ref, n: xv.ider }));
      sjekk('Open Exchange: elementene (Business Role, Contract, Grouping, Application Service, Business Actor, Application Component, Node) og egenskapene (handlinger, URN)', xv.typer === 'ApplicationComponent,ApplicationService,BusinessActor,BusinessRole,Contract,Grouping,Node' && xv.handlinger && xv.urn && xv.lang === 'nb' && /^tilganger.no: Pakke: A-ordningen/.test(xv.navn), xv.typer + ' / ' + xv.navn);
      sjekk('Open Exchange: alle relasjonene er lovlige i ArchiMate 3.1 (pakke–tjeneste som assosiasjon)', xv.rel > 10 && xv.ulovlig.length === 0, xv.ulovlig.join(' | '));
      sjekk('Open Exchange: diagrammet har noder med koordinater og koblinger', xv.noder > 20 && xv.koord && xv.kob > 10 && xv.kobRef, JSON.stringify({ n: xv.noder, k: xv.kob }));
      {
        // xmllint: velformet; med ARCHIMATE_XSD (archimate3_Diagram.xsd fra The Open Group) også gyldig etter skjemaet
        const cp = require('child_process'), fil = path.join(require('os').tmpdir(), 'navigatoren-archimate-test.xml');
        require('fs').writeFileSync(fil, xml);
        const lint = cp.spawnSync('xmllint', ['--noout', ...(process.env.ARCHIMATE_XSD ? ['--schema', process.env.ARCHIMATE_XSD] : []), fil], { encoding: 'utf8' });
        if (lint.error) console.log('  (xmllint finnes ikke: hopper over)');
        else sjekk('Open Exchange: xmllint' + (process.env.ARCHIMATE_XSD ? ' godtar fila etter archimate3_Diagram.xsd' : ' godtar fila (velformet; sett ARCHIMATE_XSD for skjemasjekk)'), lint.status === 0, (lint.stderr || '').slice(0, 300));
        // alle tre diagrammene for et område, en tjenesteeier og en rolle gir også gyldige filer
        const andre = await ov.evaluate(() => {
          const o = window.__oversikt, ut = [];
          for (const u of ['omrade:forhold-ved-virksomheten', 'eier:skatteetaten', 'rolle:daglig-leder']) for (const f of ['lagdelt', 'bokser', 'systemer']) {
            o.gaa({ ut: u, fane: f }); const v = o.amVisning(); const x = o.amOef(v.M, v.L, f, v.tittel);
            const d = new DOMParser().parseFromString(x, 'application/xml'), alle = [...d.querySelectorAll('[identifier]')].map((e) => e.getAttribute('identifier'));
            const refs = [...d.querySelectorAll('[source],[target],[elementRef],[relationshipRef],[propertyDefinitionRef]')].flatMap((e) => ['source', 'target', 'elementRef', 'relationshipRef', 'propertyDefinitionRef'].map((a) => e.getAttribute(a)).filter(Boolean));
            ut.push({ u, f, x, ok: !d.querySelector('parsererror') && new Set(alle).size === alle.length && refs.every((r) => alle.includes(r)) });
          }
          o.gaa({ ut: 'pakke:a-ordning', fane: 'lagdelt' });
          return ut;
        });
        const lintAndre = andre.map((a) => { require('fs').writeFileSync(fil, a.x); const l = cp.spawnSync('xmllint', ['--noout', ...(process.env.ARCHIMATE_XSD ? ['--schema', process.env.ARCHIMATE_XSD] : []), fil], { encoding: 'utf8' }); return l.error ? true : l.status === 0; });
        sjekk('Open Exchange: alle tre diagrammene for et område, en tjenesteeier og en rolle gir gyldige filer', andre.every((a) => a.ok) && lintAndre.every(Boolean), andre.filter((a, i) => !a.ok || !lintAndre[i]).map((a) => a.u + '/' + a.f).join(', '));
        await rolig(ov);
      }
      // ---------- ArchiMate: innholdet i store utsnitt, notasjonen og at fila viser det samme som diagrammet ----------
      {
        const eierApi = await (await ov.request.get(BASIS + '/api/eier/skatteetaten')).json();
        const ns = await ov.evaluate(() => {
          const o = window.__oversikt, K = o.K, D = K.D, ut = {};
          const til = (u, f) => { o.gaa({ ut: u, fane: f }); return o.amVisning(); };
          const oef = (v, f) => new DOMParser().parseFromString(o.amOef(v.M, v.L, f, v.tittel), 'application/xml');
          // tjenesteeier: alle tjenestene, også dem utenfor tilgangspakker
          let v = til('eier:skatteetaten', 'lagdelt');
          const svgL = document.querySelector('.am-svg');
          ut.eier = { tj: v.M.tj.size, uten: v.M.utenPakke.length, utenEks: v.M.utenPakke.map((si) => D.id.s[si]).includes('ske-skattekort-a0282'), sum: document.querySelector('.ov-am .ov-sum').textContent,
            kol: [...svgL.querySelectorAll('.am-tekst')].some((t) => /^Ikke i noen/.test(t.textContent)), tekst: o.amTekstHtml(v.M, v.L, o.amVis, 'lagdelt').includes('Ikke i noen tilgangspakke'),
            xml: [...oef(v, 'lagdelt').getElementsByTagNameNS('http://www.opengroup.org/xsd/archimate/3.0/', 'property')].some((p) => p.textContent === 'ske-skattekort-a0282') };
          // de pakkene som vises, er dem med flest tjenester i utsnittet
          const vist = [...svgL.querySelectorAll('a[data-am-k^="p:"]')].map((a) => Number(a.dataset.amK.slice(2)));
          const n = (pi) => v.M.pakker.find((p) => p.pi === pi).tj.length, skjult = v.M.pakker.filter((p) => !vist.includes(p.pi)).map((p) => p.tj.length);
          ut.sort = { vist: vist.map(n), maksSkjult: Math.max(...skjult), pluss: [...svgL.querySelectorAll('.am-flere')].map((b) => b.parentNode.textContent).find((t) => /pakker/.test(t)) || '', sum: document.querySelector('.ov-am .ov-sum').textContent };
          // notasjonen: assosiasjoner er heltrukne med halv pilspiss (også eier–tjeneste), titlene ligger over linjene
          v = til('pakke:a-ordning', 'lagdelt');
          const svg = document.querySelector('.am-svg'), lin = [...svg.querySelectorAll('.am-linje')], alle = [...svg.querySelectorAll('*')], sist = alle.indexOf(lin[lin.length - 1]);
          ut.notasjon = { eier: [...svg.querySelectorAll('.am-linje-eier')].map((l) => (l.getAttribute('stroke-dasharray') || '') + '|' + l.getAttribute('marker-end')),
            ass: [...svg.querySelectorAll('.am-linje-assosiasjon')].every((l) => !l.getAttribute('stroke-dasharray') && l.getAttribute('marker-end') === 'url(#am-m-halv)'),
            over: [...svg.querySelectorAll('.am-rammetittel, .am-lagnavn, .am-etikett')].every((t) => alle.indexOf(t) > sist && t.getAttribute('paint-order') === 'stroke'),
            flere: [...svg.querySelectorAll('a.am-lenke')].map((a) => a.getAttribute('aria-label')).find((x) => /^\+ \d+ roller/.test(x)) };
          // fila: koblingene er de linjene diagrammet tegner; Altinn 3 betjener Autorisasjon og Ressursregisteret, ikke Maskinporten
          let d = oef(v, 'lagdelt');
          const NS = 'http://www.opengroup.org/xsd/archimate/3.0/', XSI = 'http://www.w3.org/2001/XMLSchema-instance';
          const relTyp = (d) => new Map([...d.getElementsByTagNameNS(NS, 'relationship')].map((r) => [r.getAttribute('identifier'), r.getAttributeNS(XSI, 'type')]));
          let rt = relTyp(d);
          ut.fil = { lagdeltServ: [...d.getElementsByTagNameNS(NS, 'connection')].filter((c) => rt.get(c.getAttribute('relationshipRef')) === 'Serving').length, svgServ: svg.querySelectorAll('.am-linje-betjening').length };
          v = til('pakke:a-ordning', 'bokser'); d = oef(v, 'bokser');
          ut.fil.bokserKob = d.getElementsByTagNameNS(NS, 'connection').length;
          ut.fil.bokserEl = [...v.M.el.keys()].filter((k) => /^k:(tilgangsstyring|systembrukere)$/.test(k));
          ut.fil.node = (v.L.bokser.find((b) => b.k === 'n:altinn3') || {}).u || '';
          const mp = [];
          for (const u of ['pakke:a-ordning', 'rolle:daglig-leder', 'eier:skatteetaten']) for (const f of ['lagdelt', 'bokser', 'systemer']) { const w = til(u, f); if (w.M.rel.some((r) => r.type === 'Serving' && r.til === 'k:maskinporten')) mp.push(u + '/' + f); if (w.L.bokser.some((b) => /Maskinporten.*kjører her|kjører Maskinporten/i.test(b.u || ''))) mp.push(u + '/' + f + ' (tekst)'); }
          ut.fil.maskinporten = mp;
          // Bokser med flere pakker: tjenestene står i en ramme per pakke, og pakkeboksen sier hvor mange roller som gir den
          v = til('omrade:fullmakter-for-regnskapsforer', 'bokser');
          ut.bokser = { rammer: v.L.rammer.map((f) => f.t).filter((t) => / gir tilgang til \(\d+ tjenester\)$/.test(t)).length, pakker: v.M.pakker.length, gis: v.L.bokser.filter((b) => /^p:/.test(b.k)).every((b) => / · følger av 1 rolle$/.test(b.u || '')) };
          // lange navn: områdene i Bokser for Skatteetaten kan leses (ingen titler kuttet)
          til('eier:skatteetaten', 'bokser');
          ut.kutt = [...document.querySelectorAll('.am-svg .am-rammetittel')].filter((t) => t.querySelector('tspan[aria-hidden="true"]')).map((t) => t.textContent);
          o.gaa({ ut: 'pakke:a-ordning', fane: 'lagdelt' });
          return ut;
        });
        sjekk('ArchiMate: en tjenesteeier tar med alle tjenestene, også dem som ikke ligger i noen tilgangspakke (som /api/eier og Utforsk), og sier det', ns.eier.tj === eierApi.eier.antallTjenester && ns.eier.uten > 0 && ns.eier.utenEks && /\(\d+ ikke i noen tilgangspakke\)/.test(ns.eier.sum) && ns.eier.kol && ns.eier.tekst && ns.eier.xml, JSON.stringify(Object.assign({ api: eierApi.eier.antallTjenester }, ns.eier, { sum: '' })));
        sjekk('ArchiMate: når pakkene må samles, vises de med flest tjenester i utsnittet, og sammendraget sier det', ns.sort.vist.length >= 3 && Math.min(...ns.sort.vist) >= ns.sort.maksSkjult && /med færre tjenester/.test(ns.sort.pluss) && /pakkene med flest tjenester/.test(ns.sort.sum), JSON.stringify(Object.assign({}, ns.sort, { sum: '' })));
        sjekk('ArchiMate: assosiasjonene er heltrukne med halv pilspiss (eier–tjeneste også), og titler og lagnavn ligger over linjene', ns.notasjon.eier.length > 0 && ns.notasjon.eier.every((x) => x === '|url(#am-m-halv-e)') && ns.notasjon.ass && ns.notasjon.over, JSON.stringify(ns.notasjon));
        sjekk('ArchiMate: «+ N roller» har ikke samme tekst to ganger i navnet', /^\+ \d+ roller, Se alle i Utforsk$/.test(ns.notasjon.flere || ''), ns.notasjon.flere);
        sjekk('Open Exchange: koblingene i visningen er linjene diagrammet tegner (Lagdelt: én betjener-linje per Altinn-komponent; Bokser: ingen)', ns.fil.lagdeltServ === 2 && ns.fil.svgServ === 2 && ns.fil.bokserKob === 0, JSON.stringify(ns.fil));
        sjekk('ArchiMate: Maskinporten kjører ikke på Altinn 3 (ingen betjener-relasjon fra plattformen), og Bokser har bare komponenter med relasjoner', ns.fil.maskinporten.length === 0 && ns.fil.bokserEl.length === 0 && !/Nesting/.test(ns.fil.node), JSON.stringify(ns.fil));
        sjekk('ArchiMate (Bokser): med flere pakker står tjenestene i én ramme per pakke, og pakkeboksen sier hvor mange roller som gir den', ns.bokser.rammer === ns.bokser.pakker && ns.bokser.pakker === 3 && ns.bokser.gis, JSON.stringify(ns.bokser));
        sjekk('ArchiMate (Bokser): navnene på fullmaktsområdene for Skatteetaten er ikke kuttet', ns.kutt.length === 0, ns.kutt.join(' | '));
        await rolig(ov);
      }
      // «Vis for»: treflisten står under hele feltet og går aldri ut over høyre kant (WCAG 1.4.10), også med brikken foran
      {
        const ut = [];
        for (const [w, hash] of [[1024, '#/datakart?visning=archimate&utsnitt=pakke:a-ordning'], [640, '#/datakart?visning=archimate&utsnitt=pakke:a-ordning'], [1024, '#/datakart?visning=eiere&merk=eier:skatteetaten'], [560, '#/datakart?visning=eiere&merk=eier:skatteetaten'], [480, '#/datakart?visning=archimate&utsnitt=pakke:a-ordning']]) {
          await ov.setViewportSize({ width: w, height: 900 });
          await ov.evaluate((h) => { location.hash = h; }, hash); await ov.waitForSelector('#ov-visfor'); await rolig(ov);
          await ov.fill('#ov-visfor', 'skatt'); await ov.waitForSelector('#ov-visfor-liste:not([hidden]) .ov-vf-valg');
          ut.push(await ov.evaluate((w) => { const r = document.querySelector('#ov-visfor-liste').getBoundingClientRect(), f = document.querySelector('.ov-visfor-felt').getBoundingClientRect(); return { w, h: adr().slice(11, 30), venstre: Math.round(r.left), hoyre: Math.round(r.right), vindu: document.documentElement.clientWidth, felt: Math.round(f.left), side: document.documentElement.scrollWidth - document.documentElement.clientWidth }; }, w));
          await ov.keyboard.press('Escape'); await ov.keyboard.press('Escape');
        }
        await ov.setViewportSize({ width: 1440, height: 1000 }); await rolig(ov);
        sjekk('«Vis for»: treflisten står under hele feltet og innenfor vinduet ved 1024, 640, 560 og 480 px (også i Hvem eier hva)', ut.every((x) => x.hoyre <= x.vindu && x.venstre >= 0 && Math.abs(x.venstre - x.felt) <= 2 && x.side <= 0), JSON.stringify(ut));
      }
      // byttet til «Hvem eier hva» tar med det som kan markeres der: en pakke gir området sitt (raden)
      await tilOv('#/datakart?omrade=personale&merk=pakke:a-ordning');
      await ov.click('[data-ov-visning="eiere"]');
      await ov.waitForFunction(() => /visning=eiere/.test(adr()) && document.querySelector('.ov-chip'));
      const bEm = await ov.evaluate(() => ({ h: adr(), chip: document.querySelector('.ov-chip').textContent }));
      sjekk('Hvem eier hva: byttet fra klyngeoversikten med en pakke markert markerer området pakken ligger i', bEm.h === '#/datakart?visning=eiere&merk=omrade:personale' && /Område\s*Personale/.test(bEm.chip), JSON.stringify(bEm));
      // «Data for» = Privatperson mens ArchiMate viser A-ordningen: forklaringen sier at innstillingen er årsaken, ikke lenken
      await tilAm('#/datakart?visning=archimate&utsnitt=pakke:a-ordning');
      await dataFor(ov, 'person');
      const harFor = await ov.evaluate(() => !!document.querySelector('#innst-panel input[name="for"][value="person"]'));
      if (harFor) {
        await ov.waitForFunction(() => !/utsnitt=pakke:a-ordning/.test(adr()) && document.querySelector('.ov-am .ov-notis'), null, { timeout: 15000 });
        const gf = await ov.evaluate(() => document.querySelector('.ov-am .ov-notis').textContent);
        sjekk('ArchiMate: når «Data for» skjuler utsnittet, sier forklaringen det (ikke «lenken»), og hva som vises i stedet', /^«A-ordningen» har ingen tilgangspakker eller tjenester som passer med «Data for»/.test(gf) && /Diagrammet viser .+ i stedet\.$/.test(gf) && !/lenken/.test(gf), gf);
        await dataFor(ov, 'alle');
        await ov.waitForFunction(() => window.__oversikt.K.filtre.for === 'alle');
      } else console.log('  («Data for» finnes ikke på denne siden: hopper over)');
      await tilAm('#/datakart?visning=archimate&utsnitt=pakke:a-ordning');
      const sf = await lastNed('ov-last-svg');
      const svgT = sf.data.toString('utf8');
      sjekk('Last ned: SVG av diagrammet (frittstående, med lagene og ArchiMate-fargene)', sf.navn === 'navigatoren-archimate-pakke-a-ordningen.svg' && /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(svgT) && /FORRETNINGSLAG/.test(svgT) && /#fffbe0/.test(svgT) && !/<a /.test(svgT), sf.navn);
      const pf = await lastNed('ov-last-png');
      sjekk('Last ned: PNG av diagrammet', pf.navn === 'navigatoren-archimate-pakke-a-ordningen.png' && pf.data.slice(1, 4).toString() === 'PNG' && pf.data.length > 20000, pf.navn + ' ' + pf.data.length);
      // Rapport (den felles utskriftsvisningen) med elementene og relasjonene
      await ov.click('#ov-last-ned'); await ov.click('#ov-rapport');
      await ov.waitForSelector('#rapport-visning');
      const rp = await ov.evaluate(() => ({ t: document.querySelector('#rapport-visning').textContent, bilde: !!document.querySelector('#rapport-bilde-png') }));
      sjekk('Last ned: Rapport åpner utskriftsvisningen med elementene, relasjonene og bilde av diagrammet', /ArchiMate/.test(rp.t) && /Elementer/.test(rp.t) && /Relasjoner/.test(rp.t) && /BusinessRole/.test(rp.t) && rp.bilde, rp.t.slice(0, 120));
      await ov.keyboard.press('Escape');
      await ov.waitForFunction(() => !document.querySelector('#rapport-visning'));
      sjekk('Last ned: Esc lukker rapporten, og fokus er tilbake på «Last ned»', await ov.evaluate(() => document.activeElement.id === 'ov-last-ned'));
      // teksten under diagrammet og forklaringen
      const tx = await ov.evaluate(() => {
        const o = window.__oversikt, M = o.amModell(o.S.ut), d = [...document.querySelectorAll('.am-detaljer')];
        d.forEach((x) => { x.open = true; });
        const t = d[0].textContent;
        return { sum: d.map((x) => x.querySelector('summary').textContent).join(' | '), alle: [...M.tj.values()].every((x) => t.includes(x.navn)), lag: /Forretningslaget/.test(t) && /Applikasjonslaget/.test(t) && /Teknologilaget/.test(t),
          typer: /Business Role/.test(t) && /Contract/.test(t) && /Application Service/.test(t), kobling: /Business Role/.test(d[1].textContent) && /aggregering fra Contract til Application Service/.test(d[1].textContent) && !!d[1].querySelector('table th[scope=col]') };
      });
      sjekk('ArchiMate: «Diagrammet som tekst» har alle tjenestene, lag for lag, med ArchiMate-typene', tx.alle && tx.lag && tx.typer && tx.sum === 'Diagrammet som tekst | Slik er Altinn koblet til ArchiMate', JSON.stringify(tx));
      sjekk('ArchiMate: forklaringen av koblingen (sammenleggbar) er en tabell, og sier hvorfor pakke–tjeneste er en assosiasjon', tx.kobling);
      await ov.waitForFunction(() => (window.__oversikt.amApne || {}).kobling === true);   // toggle kommer etter at open er satt
      await ov.evaluate(() => window.__oversikt.tegn());
      sjekk('ArchiMate: de åpne forklaringene står åpne når diagrammet tegnes på nytt', await ov.evaluate(() => [...document.querySelectorAll('.am-detaljer')].every((x) => x.open)));
      // bredden: én ikonknapp, samme lagrede valg
      await ov.click('[data-ov-bredde]');
      await ov.waitForFunction(() => !document.querySelector('#ov-rot').classList.contains('hel-bredde'));
      const br1 = await ov.evaluate(() => ({ p: document.querySelector('[data-ov-bredde]').getAttribute('aria-pressed'), l: localStorage.getItem('navigator-kart-bredde'), f: document.activeElement.hasAttribute('data-ov-bredde'), n: document.querySelector('[data-ov-bredde]').getAttribute('aria-label') }));
      await ov.click('[data-ov-bredde]');
      await ov.waitForFunction(() => document.querySelector('#ov-rot').classList.contains('hel-bredde'));
      sjekk('ArchiMate: bredden er én ikonknapp «Hele bredden» (aria-pressed) med samme lagrede valg (navigator-kart-bredde), og fokus blir på knappen', br1.p === 'false' && br1.l === '0' && br1.f && br1.n === 'Hele bredden', JSON.stringify(br1));
      // egne roller (når brukeren er logget inn) i «Vis for»: tegnes som egen rolle med pakkene og tjenestene
      const eg = await ov.evaluate(() => {
        const o = window.__oversikt; o.egne = { roller: [{ id: 'r1', navn: 'Lønn og personal', href: '#/roller', pakker: ['a-ordning'], roller: ['daglig-leder'], tjenester: [{ id: 'ske-innrapportering-amelding', handlinger: ['Les'] }] }] }; o.skMemo = null;
        const l = o.sokTreff('');
        return { forst: l[0] && l[0].type + ':' + l[0].navn };
      });
      await visFor(ov, 'Lønn og personal', 'Tilgangsprofil');
      await ov.waitForFunction(() => adr() === '#/datakart?visning=archimate&utsnitt=egen:r1' && document.querySelector('.am-svg'));
      const eg2 = await ov.evaluate(() => { const o = window.__oversikt, M = o.amModell(o.S.ut); return { h: document.querySelector('#ov-am-t').textContent, rolle: document.querySelector('.am-svg').textContent.includes('Lønn og personal'), pakke: M.pakker.some((p) => p.id === 'a-ordning'), direkte: M.direkte.length, roller: M.roller.map((r) => r.navn).slice(0, 2).join(', ') }; });
      sjekk('«Vis for»: egne roller står først når brukeren er logget inn, og en egen rolle tegnes med pakkene, Altinn-rollene og enkelttilgangene', eg.forst === 'egen:Lønn og personal' && /Tilgangsprofil: Lønn og personal/.test(eg2.h) && eg2.rolle && eg2.pakke && eg2.direkte === 1 && /^Lønn og personal, Daglig leder/.test(eg2.roller), JSON.stringify({ eg, eg2 }));
      await ov.click('[data-ov-visning="klynge"]');
      await ov.waitForFunction(() => /fra=rolle&egen=r1$/.test(adr()) && document.querySelector('.ov-graf .kart-g-boks'));
      sjekk('«Vis for»: byttet til klyngeoversikten tar med den egne rollen (pakkene markert, brikken «Tilgangsprofil»)', await ov.evaluate(() => /Tilgangsprofil\s*Lønn og personal/i.test(document.querySelector('.ov-chip').textContent)));
      await ov.evaluate(() => { window.__oversikt.egne = null; window.__oversikt.skMemo = null; });
      await tilOv('#/datakart?omrade=skatt-avgift-regnskap-og-toll');
      // forced-colors: diagrammet bruker systemfargene
      await ov.emulateMedia({ forcedColors: 'active' });
      await tilAm('#/datakart?visning=archimate&utsnitt=pakke:a-ordning');
      const fc = await ov.evaluate(() => { const r = document.querySelector('.am-svg a .am-boks'), t = document.querySelector('.am-svg .am-lag'); return [getComputedStyle(r).fill, getComputedStyle(t).fill, getComputedStyle(document.querySelector('.am-svg a .am-tekst')).fill]; });
      sjekk('ArchiMate (forced-colors): boksene og lagene får systemfarger (ikke de faste pastellfargene)', !fc.includes('rgb(255, 255, 181)') && !fc.includes('rgb(255, 251, 224)') && fc[0] === fc[1], JSON.stringify(fc));
      await ov.emulateMedia({ forcedColors: 'none' });
      await tilOv('#/datakart?visning=eiere', '.ov-rutenett');
    }
    // «Hele bredden» (ikonknapp med aria-pressed)
    await ov.click('[data-ov-bredde]');
    await ov.waitForFunction(() => !document.querySelector('#ov-rot').classList.contains('hel-bredde') && document.querySelector('[data-ov-bredde]').getAttribute('aria-pressed') === 'false');
    await ov.click('[data-ov-bredde]');
    await ov.waitForFunction(() => document.querySelector('#ov-rot').classList.contains('hel-bredde') && document.querySelector('[data-ov-bredde]').getAttribute('aria-pressed') === 'true');
    sjekk('oversikt: «Hele bredden» virker (av og på)', true);
    // kontrast i cellene og søylene, lyst og mørkt tema
    const kontrast = (side) => side.evaluate(() => {
      const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgb = (v) => { c.clearRect(0, 0, 1, 1); c.fillStyle = '#000'; c.fillStyle = v; c.fillRect(0, 0, 1, 1); const d = c.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]]; };
      const lum = ([r, g, b]) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const kf = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const ut = {};
      for (let k = 0; k < 5; k++) { const b = document.querySelector('.ov-rutenett .ov-celle.ov-k' + k); if (!b) continue; const cs = getComputedStyle(b); ut['k' + k] = Math.round(kf(rgb(cs.color), rgb(cs.backgroundColor)) * 10) / 10; }
      const bg = rgb(getComputedStyle(document.querySelector('.ov-panel')).backgroundColor);
      ut.flere = Math.round(kf(rgb(getComputedStyle(document.querySelector('.ov-stolpe-fl')).backgroundColor), bg) * 10) / 10;
      ut.en = Math.round(kf(rgb(getComputedStyle(document.querySelector('.ov-stolpe-en')).backgroundColor), bg) * 10) / 10;
      return ut;
    });
    const kLys = await kontrast(ov);
    await ov.evaluate(() => { localStorage.setItem('navigator-tema', 'kontrollrom'); });
    await ov.reload();
    await ov.waitForSelector('.ov-rutenett');
    const kMork = await kontrast(ov);
    const kOk = (k) => ['k0', 'k1', 'k2', 'k3', 'k4'].every((x) => k[x] >= 4.5) && k.flere >= 3 && k.en >= 3;
    sjekk('Hvem eier hva: tallene i cellene har minst 4,5:1 i kontrast og søylene minst 3:1, i lyst tema', kOk(kLys), JSON.stringify(kLys));
    sjekk('Hvem eier hva: det samme i mørkt tema (Kontrollrom)', kOk(kMork), JSON.stringify(kMork));
    await bilde(ov, '52-hvem-eier-hva-morkt');
    await ov.evaluate(() => { localStorage.setItem('navigator-tema', 'petrol'); });
    await ovk.close();
    // smal skjerm (iPhone 13): rutenettet ruller vannrett med fast første kolonne, siden ruller ikke sideveis
    const smk = await nettleser.newContext({ ...ENHETER['iPhone 13'] });
    const sm = await smk.newPage();
    sm.on('pageerror', (e) => konsoll.push('oversikt (mobil): ' + e.message));
    sm.on('console', (m) => { if (m.type() === 'error') konsoll.push('oversikt (mobil): ' + m.text()); });
    await sm.goto(BASIS + '/#/datakart?visning=eiere&celle=forhold-ved-virksomheten~skatteetaten');
    await sm.waitForSelector('.ov-tj-liste');
    await rolig(sm);
    const smR = await sm.evaluate(async () => {
      const r = document.querySelector('.ov-rull'), th = document.querySelector('tbody th.ov-rad'), x0 = th.getBoundingClientRect().left;
      r.scrollLeft = 300; await new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)));
      const x1 = th.getBoundingClientRect().left; r.scrollLeft = 0;
      const c = document.querySelector('.ov-celle').getBoundingClientRect();
      return { side: document.documentElement.scrollWidth - document.documentElement.clientWidth, rull: r.scrollWidth > r.clientWidth, loddrett: r.scrollHeight - r.clientHeight, fast: Math.abs(x1 - x0) <= 3,   /* border-spacing: 2 px før kolonnen fester seg */ w: c.width, h: c.height };
    });
    sjekk('Hvem eier hva (iPhone 13): siden ruller ikke sideveis; rutenettet ruller vannrett med fast første kolonne, uten egen loddrett rulling', smR.side <= 0 && smR.rull && smR.fast && smR.loddrett <= 1, JSON.stringify(smR));
    sjekk('Hvem eier hva (iPhone 13): cellene er minst 44 × 44 px', Math.min(smR.w, smR.h) > 43.99, smR.w + '×' + smR.h);
    const smH = await sm.evaluate(async () => { const r = document.querySelector('.ov-rull'), ramme = document.querySelector('.ov-rull-ramme'), hint = document.querySelector('.ov-rull-hint');
      await new Promise((f) => setTimeout(f, 300));   // rullingen tilbake i forrige sjekk og overgangen på skyggen
      const for0 = { h: ramme.classList.contains('mer-hoyre'), v: ramme.classList.contains('mer-venstre'), hint: !hint.hidden && hint.checkVisibility(), skygge: getComputedStyle(ramme, '::after').opacity };
      r.scrollLeft = r.scrollWidth; await new Promise((f) => setTimeout(f, 100)); const etter = { h: ramme.classList.contains('mer-hoyre'), v: ramme.classList.contains('mer-venstre') }; r.scrollLeft = 0; await new Promise((f) => setTimeout(f, 50)); return { for0, etter }; });
    sjekk('Hvem eier hva (iPhone 13): skygge i kanten og en linje om å rulle sideveis viser at det er flere kolonner', smH.for0.h && !smH.for0.v && smH.for0.hint && smH.for0.skygge === '1' && !smH.etter.h && smH.etter.v, JSON.stringify(smH));
    let ma = await mobilsjekk(sm);
    sjekk('Hvem eier hva (iPhone 13): mobilsjekken (ingen tekst oppå tekst, trykkflater, ingenting utenfor)', ma.length === 0, beskrivMobil(ma));
    await sm.evaluate(() => { location.hash = '#/datakart?omrade=skatt-avgift-regnskap-og-toll'; });
    await sm.waitForSelector(graf);
    await rolig(sm);
    const smG = await sm.evaluate(() => ({ side: document.documentElement.scrollWidth - document.documentElement.clientWidth, s: window.__oversikt.L.s, kol: window.__oversikt.L.kol, b: document.querySelector('.ov-graf-ramme').getBoundingClientRect().width, p: document.querySelector('.ov-graf').clientWidth }));
    sjekk('klyngeoversikten (iPhone 13): treet er ikke en smal søyle (minst to grupper side om side)', smG.kol >= 2, JSON.stringify(smG));
    sjekk('klyngeoversikten (iPhone 13): grafen er forminsket, men ikke under 60 %, og får plass i bredden', smG.side <= 0 && smG.s < 1 && smG.s >= 0.6 && smG.b <= smG.p + 1, JSON.stringify(smG));
    // trykkflatene i treet (WCAG 2.5.8): minst 24 px, eller så langt fra hverandre at sirkler på 24 px rundt dem ikke treffer
    // en annen boks eller en annen liten boks sin sirkel
    const smT = await sm.evaluate(() => {
      const R = [...document.querySelectorAll('.ov-graf .kart-g-gruppe, .ov-graf .kart-g-tjeneste, .ov-graf .kart-g-flere, .ov-graf .kart-g-omrade')].map((e) => e.getBoundingClientRect());
      const sm = R.filter((r) => r.width < 24 || r.height < 24), c = (r) => [r.x + r.width / 2, r.y + r.height / 2];
      const avst = (p, r) => Math.hypot(Math.max(r.left - p[0], 0, p[0] - r.right), Math.max(r.top - p[1], 0, p[1] - r.bottom));
      const brudd = [];
      sm.forEach((r) => { const p = c(r);
        R.forEach((q) => { if (q !== r && avst(p, q) < 12 - 0.01) brudd.push('boks ' + Math.round(q.y)); });
        sm.forEach((q) => { if (q !== r && Math.hypot(p[0] - c(q)[0], p[1] - c(q)[1]) < 24 - 0.01) brudd.push('sirkel ' + Math.round(q.y)); }); });
      return { bokser: R.length, sma: sm.length, minH: Math.min(...R.map((r) => r.height)).toFixed(1), brudd: brudd.slice(0, 5) };
    });
    sjekk('klyngeoversikten (iPhone 13): boksene i treet holder kravet til trykkflater (WCAG 2.5.8)', smT.bokser > 10 && smT.brudd.length === 0, JSON.stringify(smT));
    ma = await mobilsjekk(sm);
    await sm.evaluate(() => { location.hash = '#/datakart?omrade=forhold-ved-virksomheten&fold=uten:50'; });
    await sm.waitForSelector('.ov-graf .ov-g-topp'); await rolig(sm);
    const smF = await sm.evaluate(() => { const b = [...document.querySelectorAll('.ov-graf .kart-g-flere')].map((e) => e.getBoundingClientRect().height); return { n: b.length, h: Math.min(...b), side: document.documentElement.scrollWidth - document.documentElement.clientWidth, celler: document.querySelectorAll('.ov-g-celler .ov-g-topp').length }; });
    sjekk('klyngeoversikten (iPhone 13): «+ N flere», «+ 50 til», «Vis alle N i listen» og «Vis færre» er minst 44 px høye, uten at siden ruller sideveis', smF.n > 4 && smF.h >= 44 && smF.side <= 0 && smF.celler === 1, JSON.stringify(smF));
    sjekk('klyngeoversikten (iPhone 13): mobilsjekken', ma.length === 0, beskrivMobil(ma));
    // ArchiMate på 390 px: siden ruller ikke sideveis, diagrammet ruller i sin egen ramme, og menyene og «Vis for» får plass
    for (const fane of ['lagdelt', 'bokser', 'systemer']) {
      await sm.evaluate((f) => { location.hash = '#/datakart?visning=archimate&utsnitt=pakke:a-ordning' + (f === 'lagdelt' ? '' : '&fane=' + f); }, fane);
      await sm.waitForFunction((f) => document.querySelector('#ov-fane-' + f + '[aria-selected="true"]') && document.querySelector('.am-svg'), fane);
      await rolig(sm);
      const smA = await sm.evaluate(() => { const r = document.querySelector('.am-rull'), vf = document.querySelector('.ov-visfor').getBoundingClientRect();
        return { side: document.documentElement.scrollWidth - document.documentElement.clientWidth, rull: r.scrollWidth > r.clientWidth, vf: vf.right <= innerWidth + 0.5 && vf.left >= -0.5, faner: [...document.querySelectorAll('.ov-fane, .ov-meny-knapp, [data-ov-bredde]')].every((b) => { const x = b.getBoundingClientRect(); return x.right <= innerWidth + 0.5 && x.height >= 44; }) }; });
      sjekk(`ArchiMate ${fane} (iPhone 13): siden ruller ikke sideveis, diagrammet ruller i rammen, «Vis for», fanene og menyene får plass med 44 px trykkflate`, smA.side <= 0 && smA.rull && smA.vf && smA.faner, JSON.stringify(smA));
      ma = await mobilsjekk(sm);
      sjekk(`ArchiMate ${fane} (iPhone 13): mobilsjekken`, ma.length === 0, beskrivMobil(ma));
    }
    for (const [knapp, panel, navn] of [['#ov-last-ned', '#ov-last-panel', 'Last ned'], ['#ov-tilpass', '#ov-tilpass-panel', 'Tilpass']]) {
      await sm.click(knapp);
      ma = await mobilsjekk(sm, { unntak: '.ov-popover' });   // menyen legger seg over siden med vilje
      const inne = await sm.evaluate((p) => { const r = document.querySelector(p).getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }, panel);
      sjekk(`ArchiMate (iPhone 13): «${navn}» åpen: mobilsjekken, og menyen er innenfor skjermen`, ma.length === 0 && inne, beskrivMobil(ma));
      await sm.keyboard.press('Escape');
    }
    await sm.evaluate(() => { location.hash = '#/datakart?omrade=personale'; });
    await sm.waitForSelector('#ov-rot .ov-graf .kart-g-boks');
    await sm.click('#ov-tilpass');
    sjekk('klyngeoversikten (iPhone 13): «Tilpass» (underinndelingen) åpner innenfor skjermen', await sm.evaluate(() => { const r = document.querySelector('#ov-tilpass-panel').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width > 150; }));
    await sm.keyboard.press('Escape');
    await smk.close();
    sjekk('oversikt: ingen konsollfeil', konsoll.length === ok0, konsoll.slice(ok0, ok0 + 3).join(' | '));
  }

  // ---------- rapporter fra klyngeoversikten og «Hvem eier hva» (knappen «Skriv ut og last ned» i oversiktens topplinje) ----------
  console.log('Lenker til Datakart i Utforsk, på forsiden, i Om og i bryteren');
  {
    // Et utvalg av sidene som lenker til #/datakart (kartLenke og kartLenkeEl i app.js, «Åpne Datakart», Om, bryteren
    // «Utforsk | Datakart | Roller»): hver lenke klikkes eller følges, og må havne i oversikten med det den lenker til åpent
    // og markert, uten feil i konsollen. «Vis som figur» i Egne roller (roller.js) sjekkes i test-roller.js; rapport.js lenker ikke til Datakart.
    const lk = await nettleser.newContext({ viewport: { width: 1440, height: 1000 } });
    const ls = await lk.newPage();
    const lfeil = [];
    ls.on('pageerror', (e) => lfeil.push(e.message));
    ls.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') lfeil.push(m.text()); });
    await ls.goto(BASIS + '/#/datakart');
    await ls.waitForSelector('#ov-rot .ov-graf .kart-g-boks', { timeout: 15000 });
    // eksempler fra dataene: en tjeneste i A-ordningen, en tjeneste uten tema og den minste tjenesteeieren med tjenester i pakker
    const eks = await ls.evaluate(() => {
      const K = window.__oversikt.K, D = K.D, ia = K.IX.p.get('a-ordning');
      const utenTema = D.id.s[D.s.t.findIndex((t, si) => t === 0)];
      const eiere = D.e.map((e, i) => [i, K.eS[i].filter((si) => K.sPf[si].length).length]).filter(([, n]) => n > 0).sort((a, b) => a[1] - b[1]);
      return { tjAord: D.id.s[D.p[ia][4][0]], utenTema, liten: D.id.e[eiere[0][0]], storst: (() => { let b = -1, n = -1; for (let k = 1; k < D.th.length; k++) if (!K.niva[k] && K.valid('t:' + k) && K.areaN(k) > n) { n = K.areaN(k); b = k; } return D.id.th[b]; })() };
    });
    /** Hva siden viser etter lenken: adressen, visningen, det markerte og hva lenken ba om (valgt= i lenken). */
    const etterLenke = (href) => ls.evaluate((href) => {
      const o = window.__oversikt, K = o.K, D = K.D, S = o.S;
      const m = /[?&]valgt=([a-z]+):([^&]+)/.exec(href), type = m ? m[1] : '', id = m ? decodeURIComponent(m[2]) : '';
      const mt = /^#\/datakart\?omrade=([^&]+)&merk=tjeneste:([^&]+)$/.exec(href);   // tjenesten i en pakke: pakkens område
      const notis = (document.querySelector('.ov-notis') || {}).textContent || '';
      const trykket = [...document.querySelectorAll('.kart-g-gruppe[aria-pressed="true"]')].map((g) => o.F.gs[Number(g.dataset.j)].sel);
      const r = { hash: adr(), type: mt ? 'tjeneste i området' : type, id, notis, vis: S.vis, omr: D.id.th[S.ti], trykket: trykket.length, h1: (document.querySelector('#innhold .h1') || {}).textContent, graf: !!document.querySelector('#ov-rot .ov-graf .kart-g-boks'), nettverk: !!document.querySelector('.kart-flate'), forventet: true, hvorfor: '' };
      const nei = (h) => { r.forventet = false; r.hvorfor = h; };
      if (/valgt=|[?&]x=/.test(r.hash)) nei('adressen er ikke skrevet om');
      if (mt) { const si = K.IX.s.get(decodeURIComponent(mt[2])), e = document.querySelector('.kart-g-tjeneste[data-si="' + si + '"]'); if (r.hash !== href || !e || !e.classList.contains('on')) nei('tjenesten er ikke fremhevet i pakkens område'); }
      else if (type === 'pakke') { const pi = K.IX.p.get(id); if (r.omr !== D.id.th[D.p[pi][6]] || !r.hash.endsWith('&merk=pakke:' + id) || trykket.join() !== 'p:' + pi) nei('pakken er ikke markert i området sitt'); }
      else if (type === 'omrade') { if (r.hash !== '#/datakart?omrade=' + id || trykket.length) nei('ikke området'); }
      else if (type === 'tjeneste') { const si = K.IX.s.get(id), t = D.s.t[si];
        if (t > 0 && K.valid('t:' + t)) { const e = document.querySelector('.kart-g-tjeneste[data-si="' + si + '"]'); if (r.omr !== D.id.th[t] || !r.hash.endsWith('&merk=tjeneste:' + id) || !e || !e.classList.contains('on')) nei('tjenesten er ikke fremhevet i temaet sitt'); }
        else if (S.mk || trykket.length || !/står ikke i noe fullmaktsområde/.test(notis)) nei('tjeneste uten tema skal gi standardområdet uten markering, med en forklaring'); }
      else if (type === 'eier') { if (!/&u=e&merk=eier:/.test(r.hash) || !r.hash.endsWith(':' + id) || trykket.length !== 1) nei('tjenesteeieren er ikke markert'); }
      else if (type === 'rolle') { const ri = K.IX.r.get(id);
        if (K.rPf[ri].length) { if (!r.hash.endsWith('&merk=rolle:' + id + '&fra=rolle') || !trykket.length || !trykket.every((k) => K.rPf[ri].includes(Number(k.slice(2))))) nei('rollens pakker er ikke markert'); }
        else if (S.mk || S.mm.length || trykket.length || !/^[^:]+: Ingen tilgangspakker som vises, følger av rollen, så ingenting er markert\. Området er det med flest av tjenestene som følger direkte av rollen\.$/.test(notis)) nei('rolle uten pakker skal ikke markere noe, og forklare det'); }
      if (!type && !mt && notis) nei('uventet forklaring: ' + notis);
      if (!r.graf || r.h1 !== 'Figurer' || r.nettverk || r.vis !== 'klynge') nei('oversikten vises ikke');
      return r;
    }, href);
    const SIDER = [
      ['forsiden', '#/', '#innhold a[href="/figurer"]'],
      ['tilgangspakke', '#/pakke/a-ordning', '#innhold a.kart-lenke'],
      ['tjeneste i pakken', '#/pakke/a-ordning/' + eks.tjAord, '#hoyre a.kart-lenke'],
      ['tjeneste', '#/tjeneste/ske-innrapportering-amelding', '#innhold a.kart-lenke'],
      ['tjeneste uten tema', '#/tjeneste/' + eks.utenTema, '#innhold a.kart-lenke'],
      ['fullmaktsområde', '#/omrade/personale', '#innhold a.kart-lenke'],
      ['Altinn-rolle med pakker', '#/rolle/daglig-leder', '#innhold a.kart-lenke'],
      ['Altinn-rolle med få pakker', '#/rolle/regnskapsforer', '#innhold a.kart-lenke'],
      ['Altinn-rolle uten pakker', '#/rolle/nestleder', '#innhold a.kart-lenke'],
      ['tjenesteeier', '#/eier/skatteetaten', '#innhold a.kart-lenke'],
      ['liten tjenesteeier', '#/eier/' + eks.liten, '#innhold a.kart-lenke'],
    ];
    let antall = 0;
    for (const [navn, side, sel] of SIDER) {
      await ls.evaluate((h) => { location.hash = h; }, side);
      await ls.waitForSelector('#innhold:not([aria-busy]) .h1'); await ls.waitForTimeout(150);
      const hrefs = await ls.$$eval(sel, (l) => l.map((a) => adr(a.getAttribute('href'))).filter((h) => /^#\/datakart(\?|$)/.test(h)));
      const vb = adrN(await ls.getAttribute('#vb-kart', 'href'));
      sjekk(`lenker til Datakart: ${navn} har lenken (${hrefs.length})`, hrefs.length >= 1, side);
      // lenkene på siden (den første klikkes, resten følges), og «Datakart» i bryteren (som ikke vises på forsiden)
      for (const [i, href] of [...hrefs.map((h, i) => [i, h]), ...(side === '#/' ? [] : [[-1, vb]])]) {
        await ls.evaluate((h) => { location.hash = h; }, side);
        await ls.waitForSelector('#innhold:not([aria-busy]) .h1');
        const f0 = lfeil.length;
        if (i === 0) { await ls.click(`${sel}[href="${href.slice(1).replace('/datakart', '/figurer')}"]`); await ls.mouse.move(5, 5); /* pekeren over grafen ville fremhevet noe annet */ } else if (i < 0) await ls.click('#vb-kart'); else await ls.evaluate((h) => { location.hash = h; }, href);
        await ls.waitForFunction(() => /^#\/datakart\?/.test(adr()) && !/valgt=/.test(adr()) && document.querySelector('#ov-rot .ov-graf .kart-g-boks'), null, { timeout: 10000 }).catch(() => {});
        await rolig(ls); await ls.waitForTimeout(100);
        const r = await etterLenke(href);
        antall++;
        sjekk(`lenker til Datakart: ${navn}, ${i < 0 ? '«Datakart» i bryteren' : i === 0 ? 'klikk på ' + href : href} → ${r.hash.replace('#/datakart?', '')}`, r.forventet && lfeil.length === f0, r.hvorfor + (lfeil.length > f0 ? ' feil: ' + lfeil.slice(f0).join(' | ') : ''));
        if (navn === 'Altinn-rolle med pakker' && i === 0) await bilde(ls, '51-lenke-rolle-daglig-leder');
      }
    }
    // tjeneste uten tema og forsiden: standardområdet; søkesiden, enkelttilganger, Om og Egne roller: «Datakart» i bryteren går dit Datakart sist var
    await ls.evaluate((h) => { location.hash = h; }, '#/datakart?omrade=personale&merk=pakke:a-ordning');
    await ls.waitForSelector('#ov-rot .ov-graf .kart-g-boks'); await rolig(ls);
    for (const side of ['#/sok/l%C3%B8nn', '#/enkelttilganger', '#/om', '#/roller']) {
      await ls.evaluate((h) => { location.hash = h; }, side);
      await ls.waitForSelector('#innhold:not([aria-busy]) .h1');
      await ls.waitForTimeout(150);
      const vb = adrN(await ls.getAttribute('#vb-kart', 'href'));
      sjekk(`lenker til Datakart: «Datakart» i bryteren på ${side} går dit Datakart sist var`, vb === '#/datakart?omrade=personale&merk=pakke:a-ordning', vb);
    }
    // pekeren over en tjeneste i grafen, så en annen side uten at pekeren forlater tjenesten (grafen tas ut av siden uten
    // «mouseout»): en lenke tilbake til Datakart skal markere det lenken ber om, ikke det pekeren sto på sist
    {
      await ls.evaluate((h) => { location.hash = h; }, '#/datakart?omrade=personale');
      await ls.waitForSelector('#ov-rot .ov-graf .kart-g-tjeneste'); await rolig(ls);
      await ls.evaluate(() => { const K = window.__oversikt.K, mal = K.IX.s.get('ske-innrapportering-amelding');
        const b = [...document.querySelectorAll('#ov-rot .ov-graf .kart-g-tjeneste')].find((e) => Number(e.dataset.si) !== mal);
        b.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
      await ls.evaluate((h) => { location.hash = h; }, '#/tjeneste/ske-innrapportering-amelding');
      await ls.waitForSelector('#innhold:not([aria-busy]) .h1');
      const href = adrN(await ls.getAttribute('#innhold a.kart-lenke[href^="/figurer?"]', 'href'));
      await ls.evaluate((h) => { location.hash = h; }, href);
      await ls.waitForFunction(() => /^#\/datakart\?/.test(adr()) && !/valgt=/.test(adr()) && document.querySelector('#ov-rot .ov-graf .kart-g-boks'), null, { timeout: 10000 }).catch(() => {});
      await rolig(ls);
      const r = await etterLenke(href);
      sjekk('lenker til Datakart: pekeren fra et tidligere besøk i grafen skjuler ikke markeringen lenken ber om', r.forventet, (r.hvorfor || '') + ' ' + r.hash);
    }
    sjekk(`lenker til Datakart: ${antall} lenker fulgt, ingen konsollfeil`, antall >= 20 && lfeil.length === 0, lfeil.join(' | '));
    await lk.close();
  }
  console.log('Datakart: rapport for klyngeoversikten og «Hvem eier hva»');
  {
    const ok0 = konsoll.length;
    const RS = require('./rapport-sjekk.js');
    const ork = await nettleser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
    await ork.addInitScript(() => { if (!sessionStorage.getItem('or-init')) { localStorage.clear(); localStorage.setItem('navigator-tema', 'petrol'); sessionStorage.setItem('or-init', '1'); } });
    const os = await ork.newPage();
    os.on('pageerror', (e) => konsoll.push('rapport (oversikt): pageerror: ' + e.message));
    os.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') konsoll.push('rapport (oversikt): ' + m.type() + ': ' + m.text()); });
    const modell = () => os.evaluate(async () => (await import(new URL('assets/rapport.js', location.origin + '/').href)).aktivModell());
    const svgMaal = (t) => { const m = /<svg[^>]* width="(\d+)" height="(\d+)"/.exec(t); return m ? [Number(m[1]), Number(m[2])] : [0, 0]; };
    const pngMaal = (b) => [b.readUInt32BE(16), b.readUInt32BE(20)];
    const tilOv = async (hash, sel) => { await os.evaluate((h) => { location.hash = h; }, hash); await os.waitForFunction((h) => adr() === h, hash); await os.waitForSelector(sel); await rolig(os); await os.waitForTimeout(100); };
    const OMR = 'forhold-ved-virksomheten';
    await os.goto(BASIS + '/#/datakart?omrade=' + OMR);
    await os.waitForSelector('#ov-rot .ov-graf .kart-g-boks', { timeout: 15000 });
    await rolig(os);
    await os.click('#ov-last-ned');
    sjekk('rapport i klyngeoversikten: «Rapport» står i menyen «Last ned» i panelhodet (med SVG og PNG)', await os.isVisible('#ov-rot .ov-panel-hode #ov-last-panel #ov-rapport') && /^Rapport/.test(await os.textContent('#ov-rapport')) && await os.getAttribute('#ov-rapport', 'aria-haspopup') === 'dialog'
      && await os.isVisible('#ov-last-svg') && await os.isVisible('#ov-last-png') && !(await os.$('#ov-last-xml')));
    await os.keyboard.press('Escape');
    // forventet fra dataene i siden: gruppene og alle tjenestene i området (også dem grafen ikke har plass til)
    const fv = await os.evaluate(() => { const o = window.__oversikt, K = o.K, l = o.omrListe(o.S.ti), gs = K.klyngeGrupper(o.S.ti, o.S.ui, l);
      return { navn: K.D.th[o.S.ti][0], s: o.L.s, W: Math.ceil(o.L.PW), H: Math.ceil(o.F.h), ng: gs.length, nRad: gs.reduce((n, g) => n + g.sv.length, 0), alle: l.length, vist: o.F.ss.length, forste: gs[0].name,
        tjenester: l.map((si) => K.SF[si]), transform: document.querySelector('.ov-graf-skala').style.transform }; });
    await os.click('#ov-last-ned'); await os.click('#ov-rapport');
    await os.waitForSelector('#rapport-visning');
    let m = await modell();
    const fokus = await os.evaluate(() => document.activeElement && document.activeElement.id);
    const sek = (t) => m.seksjoner.find((s) => s.tittel === t) || {};
    sjekk('rapport i klyngeoversikten: modellen gjelder området, med fokus i dialogen', m.type === 'klyngeoversikt' && m.id === OMR && m.tittel === fv.navn && m.typeNavn === 'Klyngeoversikt' && fokus === 'rapport-dialog-t', JSON.stringify([m.type, m.id, m.tittel, fokus]));
    sjekk('rapport i klyngeoversikten: seksjonene Grupper, Tjenester i gruppene og Kilder', m.seksjoner.map((s) => s.tittel).join('|') === 'Grupper|Tjenester i gruppene|Kilder', m.seksjoner.map((s) => s.tittel).join(', '));
    sjekk('rapport i klyngeoversikten: tabellen har kolonnene gruppe, tjeneste, tjenesteeier og pakker', (sek('Tjenester i gruppene').kolonner || []).join('|') === 'Gruppe|Tjeneste|Tjenesteeier|Pakker', (sek('Tjenester i gruppene').kolonner || []).join(', '));
    const tjR = sek('Tjenester i gruppene').rader || [];
    sjekk(`rapport i klyngeoversikten: alle ${fv.alle} tjenestene står i tabellen (${tjR.length} rader, én per gruppe tjenesten hører til), ikke bare de ${fv.vist} i grafen`,
      tjR.length === fv.nRad && fv.tjenester.every((t) => tjR.some((r) => r[1] === t)) && fv.alle > fv.vist && tjR.every((r) => r.length === 4 && r[0] && r[1] && r[2] && r[3]), tjR.length + ' / ' + fv.nRad);
    sjekk('rapport i klyngeoversikten: gruppetabellen har alle gruppene, de største først, med antall', (sek('Grupper').rader || []).length === fv.ng && sek('Grupper').rader[0][0] === fv.forste && sek('Grupper').rader.every((r, i, a) => !i || Number(r[2]) <= Number(a[i - 1][2]) || r[1] === 'Uten pakke'), (sek('Grupper').rader || []).length + ' / ' + fv.ng);
    const felt = Object.fromEntries(m.felt);
    sjekk('rapport i klyngeoversikten: feltene område, underinndeling, antall og hvor mange som står i grafen', felt['Fullmaktsområde'] === fv.navn && felt['Underinndeling'] === 'Pakke (Altinn)' && felt['Tjenester'] === String(fv.alle) && felt['I grafen'] === `${fv.vist} av ${fv.alle} tjenester` && !!felt['Utvalg'], JSON.stringify(felt));
    let u = await RS.utskrift(os);
    sjekk('rapport i klyngeoversikten: utskriftsvisningen viser alle seksjonene og tabellradene, og bare rapporten skrives ut', u.length === 0, u.join('; '));
    sjekk('rapport i klyngeoversikten: knappene for PNG og SVG heter «Bilde av treet»', await os.isVisible('#rapport-bilde-png') && await os.isVisible('#rapport-bilde-svg') && /Bilde av treet/.test(await os.textContent('#rapport-bilde-t')));
    await bilde(os, '53-rapport-klyngeoversikt');
    let filer = await RS.lastNedAlle(os);
    for (const f of filer) {
      const avvik = RS.sjekkFil(f.format, f.buf, { navn: fv.navn, aeoa: 'Tjenesteeier' });
      sjekk(`rapport i klyngeoversikten ${f.format.toUpperCase()}: ${f.filnavn} har riktig signatur og innhold`, f.filnavn === `navigatoren-klyngeoversikt-${OMR}.${f.format}` && avvik.length === 0, avvik.join('; ') || f.filnavn);
    }
    const csvK = filer.find((f) => f.format === 'csv').buf.toString('utf8').split('\r\n');
    sjekk('rapport i klyngeoversikten CSV: tabellen «Tjenester i gruppene» med én linje per rad', csvK.includes('Gruppe;Tjeneste;Tjenesteeier;Pakker') && csvK.indexOf('Tjenester i gruppene') >= 0 && csvK.slice(csvK.indexOf('Gruppe;Tjeneste;Tjenesteeier;Pakker') + 1).findIndex((l) => l === '') === tjR.length, String(tjR.length));
    let bl = await RS.lastNedAlle(os, ['png', 'svg'], 'rapport-bilde-');
    const svgK = bl[1].buf.toString('utf8'), [sw, sh] = svgMaal(svgK), [pw, ph] = pngMaal(bl[0].buf);
    for (const f of bl) sjekk(`rapport i klyngeoversikten ${f.format.toUpperCase()}: ${f.filnavn} har riktig signatur`, f.filnavn === `navigatoren-klyngeoversikt-${OMR}.${f.format}` && RS.sjekkFil(f.format, f.buf, f.format === 'svg' ? { navn: fv.navn } : {}).length === 0, f.filnavn);
    sjekk(`rapport i klyngeoversikten: bildet er treet i full størrelse (${sw} × ${sh}), ikke forminsket som på skjermen (${Math.round(fv.s * 100)} %)`, fv.s < 1 && sw === fv.W && sh === fv.H && pw === 2 * sw && ph === 2 * sh, JSON.stringify({ sw, sh, W: fv.W, H: fv.H, pw, ph }));
    sjekk('rapport i klyngeoversikten SVG: området, gruppene, tjenestene og pilene er med, uten skript', svgK.includes(fv.forste.split(' ')[0]) && (svgK.match(/<path/g) || []).length >= fv.ng + fv.vist && (svgK.match(/<rect/g) || []).length > fv.ng + fv.vist && /stroke-dasharray/.test(svgK) && !/<script|\son[a-z]+=/i.test(svgK));
    sjekk('rapport i klyngeoversikten: forminskningen på skjermen er satt tilbake etter bildet', await os.evaluate((t) => document.querySelector('.ov-graf-skala').style.transform === t, fv.transform), fv.transform);
    if (BILDER) { require('fs').writeFileSync(path.join(BILDER, '53-rapport-klyngeoversikt.png'), bl[0].buf); require('fs').writeFileSync(path.join(BILDER, '53-rapport-klyngeoversikt.svg'), bl[1].buf); }
    sjekk('rapport i klyngeoversikten: statuslinjen melder nedlastingen', /er lastet ned/.test(await os.textContent('#rapport-status')));
    await os.keyboard.press('Escape');
    await os.waitForSelector('#rapport-visning', { state: 'detached' });
    sjekk('rapport i klyngeoversikten: Escape lukker visningen og gir fokus tilbake til «Last ned»', await os.evaluate(() => document.activeElement && document.activeElement.id === 'ov-last-ned'));
    // underinndelt etter leverandør: hver tjeneste står én gang
    await tilOv('#/datakart?omrade=' + OMR + '&u=e', '.kart-g-gruppe.kart-g-e');
    await os.click('#ov-last-ned'); await os.click('#ov-rapport');
    await os.waitForSelector('#rapport-visning');
    m = await modell();
    sjekk('rapport i klyngeoversikten (leverandør): egen id, underinndelingen i feltene, hver tjeneste én gang', m.id === OMR + '-leverandor' && Object.fromEntries(m.felt)['Underinndeling'] === 'Leverandør' && sek('Tjenester i gruppene').rader.length === fv.alle && sek('Grupper').rader.every((r) => r[1] === 'Leverandør'), m.id);
    await os.keyboard.press('Escape');

    // «Hvem eier hva»
    await tilOv('#/datakart?visning=eiere', '.ov-rutenett');
    sjekk('rapport i «Hvem eier hva»: «Last ned» står i panelhodet', await os.isVisible('#ov-rot .ov-panel-hode #ov-last-ned'));
    const fe = await os.evaluate(() => { const R = window.__oversikt.rutenett(); return { rad: R.rad.map((r) => [r.navn, ...r.celler.map((c) => String(c.n)), String(r.n), String(r.nf)]), kol: R.kol.map((c) => c.navn), vist: [...document.querySelectorAll('.ov-kol-navn')].map((n) => { const l = []; for (const x of n.childNodes) { if (x.nodeType !== 3) continue; for (const o of x.data.matchAll(/\S+/g)) { const r = document.createRange(); r.setStart(x, o.index); r.setEnd(x, o.index + o[0].length); const y = Math.round(r.getBoundingClientRect().top), f = l[l.length - 1]; if (f && f.y === y) f.t += (o.index ? ' ' : '') + o[0]; else { if (f && !o.index) f.t += '-'; l.push({ y, t: o[0] }); } } } return l.map((x) => x.t); }), kolN: R.kol.map((c) => String(c.n)), tot: R.tot, nfl: R.nfl,
      dom: [...document.querySelector('.ov-rutenett tbody tr').querySelectorAll('td')].slice(0, -1).map((td) => (td.textContent.trim() || '0')), flere: document.querySelectorAll('.ov-eiere .ov-flere').length, tabellB: (() => { const t = document.querySelector('.ov-rutenett'); t.style.width = '1px'; const b = Math.ceil(t.getBoundingClientRect().width); t.style.width = ''; return b; })() }; });
    await os.click('#ov-last-ned'); await os.click('#ov-rapport');
    await os.waitForSelector('#rapport-visning');
    m = await modell();
    const rn = sek('Rutenettet');
    sjekk('rapport i «Hvem eier hva»: modellen og seksjonene (rutenettet, via flere pakker, eierne i kolonnene, «Andre», kilder), uten celleliste', m.type === 'hvem-eier-hva' && m.id === 'rutenett' && m.tittel === 'Hvem eier hva'
      && ['Rutenettet', 'Tjenester via flere pakker', 'Tjenesteeierne i kolonnene', 'Andre tjenesteeiere', 'Kilder'].every((t) => m.seksjoner.some((s) => s.tittel === t)) && !m.seksjoner.some((s) => s.tittel === 'Tjenester i cellen'), m.seksjoner.map((s) => s.tittel).join(', '));
    sjekk('rapport i «Hvem eier hva»: rutenettet som tabell (område × eier med antall, totaler og via flere pakker), likt det som vises',
      rn.kolonner.join('|') === ['Fullmaktsområde', ...fe.kol, 'Tjenester i området', 'Via flere pakker'].join('|') && rn.rader.length === fe.rad.length + 2 && JSON.stringify(rn.rader.slice(0, fe.rad.length)) === JSON.stringify(fe.rad)
      && JSON.stringify(rn.rader[0].slice(1, 1 + fe.kol.length)) === JSON.stringify(fe.dom.slice(0, fe.kol.length)) && JSON.stringify(rn.rader[fe.rad.length]) === JSON.stringify(['Tjenester per eier', ...fe.kolN, String(fe.tot), String(fe.nfl)]) && rn.rader[fe.rad.length + 1][0] === 'Via flere pakker',
      JSON.stringify(rn.rader[0]).slice(0, 120));
    sjekk('rapport i «Hvem eier hva»: tallene er rene tall (regnearkvennlig, uten mellomrom)', rn.rader.every((r) => r.slice(1).every((c) => c === '' || /^\d+$/.test(c))));
    u = await RS.utskrift(os);
    sjekk('rapport i «Hvem eier hva»: utskriftsvisningen viser alle seksjonene og tabellradene', u.length === 0, u.join('; '));
    const bred = await os.evaluate(() => { const t = document.querySelector('#rapport-dok table.rp-bred'), a = document.querySelector('#rapport-dok'); return !!t && t.getBoundingClientRect().right <= a.getBoundingClientRect().right + 1; });
    sjekk('rapport i «Hvem eier hva»: det brede rutenettet får plass på arket i utskriftsvisningen', bred);
    await bilde(os, '54-rapport-hvem-eier-hva');
    filer = await RS.lastNedAlle(os);
    for (const f of filer) {
      const avvik = RS.sjekkFil(f.format, f.buf, { navn: 'Hvem eier hva', aeoa: 'Fullmaktsområde' });
      sjekk(`rapport i «Hvem eier hva» ${f.format.toUpperCase()}: ${f.filnavn} har riktig signatur og innhold`, f.filnavn === `navigatoren-hvem-eier-hva-rutenett.${f.format}` && avvik.length === 0, avvik.join('; ') || f.filnavn);
    }
    const csvE = filer.find((f) => f.format === 'csv').buf.toString('utf8').split('\r\n');
    const hode = ['Fullmaktsområde', ...fe.kol, 'Tjenester i området', 'Via flere pakker'].join(';');
    sjekk('rapport i «Hvem eier hva» CSV: rutenettet med overskriftsrad, én linje per område og totalene', csvE.includes(hode) && csvE[csvE.indexOf(hode) + 1] === fe.rad[0].map((c) => (/;/.test(c) ? '"' + c + '"' : c)).join(';') && csvE.includes(['Tjenester per eier', ...fe.kolN, fe.tot, fe.nfl].join(';')), csvE[csvE.indexOf(hode) + 1]);
    const ods = RS.lesZip(filer.find((f) => f.format === 'ods').buf).filer['content.xml'].toString('utf8');
    sjekk('rapport i «Hvem eier hva» ODS: eget ark for rutenettet, med tallene som tall', /table:name="Rutenettet"/.test(ods) && /table:name="Tjenester via flere pakker"/.test(ods) && (ods.match(/office:value-type="float"/g) || []).length > fe.rad.length * fe.kol.length);
    bl = await RS.lastNedAlle(os, ['png', 'svg'], 'rapport-bilde-');
    const svgE = bl[1].buf.toString('utf8');
    for (const f of bl) sjekk(`rapport i «Hvem eier hva» ${f.format.toUpperCase()}: ${f.filnavn} har riktig signatur`, f.filnavn === `navigatoren-hvem-eier-hva-rutenett.${f.format}` && RS.sjekkFil(f.format, f.buf, f.format === 'svg' ? { navn: 'Hvem eier hva i tilgangspakkene?' } : {}).length === 0, f.filnavn);
    sjekk('rapport i «Hvem eier hva» SVG: eiernavnene står vannrett (delt over to linjer med bindestrek der det trengs), de oransje hjørnene og forklaringen er med, ingen skjulte tekster', fe.vist.flat().every((k) => svgE.includes('>' + k.replace(/&/g, '&amp;') + '</text>')) && fe.vist.some((l) => l.length === 2 && l[0].endsWith('-')) && !/transform="rotate\(/.test(svgE)
      && (svgE.match(/<polygon /g) || []).length === 2 * fe.flere && svgE.includes('Minst halvparten nås via flere pakker') && !svgE.includes('Cellene er knapper') && !svgE.includes('Rutenettet er bredere enn skjermen'), (svgE.match(/<polygon /g) || []).length + ' / ' + 2 * fe.flere);
    sjekk('rapport i «Hvem eier hva» SVG: hele rutenettet er med', svgMaal(svgE)[0] >= fe.tabellB && pngMaal(bl[0].buf)[0] === 2 * svgMaal(svgE)[0], svgMaal(svgE).join('×') + ' / ' + fe.tabellB);
    if (BILDER) { require('fs').writeFileSync(path.join(BILDER, '54-rapport-hvem-eier-hva.png'), bl[0].buf); require('fs').writeFileSync(path.join(BILDER, '54-rapport-hvem-eier-hva.svg'), bl[1].buf); }
    await os.keyboard.press('Escape');
    await os.waitForSelector('#rapport-visning', { state: 'detached' });
    sjekk('rapport i «Hvem eier hva»: Escape gir fokus tilbake til «Last ned»', await os.evaluate(() => document.activeElement && document.activeElement.id === 'ov-last-ned'));
    // valgt celle, i et smalere vindu der rutenettet ruller sideveis: tjenestelisten i rapporten, og hele rutenettet i bildet
    await os.setViewportSize({ width: 600, height: 900 });
    const CELLE = 'forhold-ved-virksomheten~skatteetaten';
    await tilOv('#/datakart?visning=eiere&celle=' + CELLE, '.ov-tj-liste');
    const fc = await os.evaluate(() => { const r = document.querySelector('.ov-rull'); r.scrollLeft = 120; return { n: document.querySelectorAll('.ov-tj-liste > li').length, rull: r.scrollWidth > r.clientWidth, x: r.scrollLeft, tabellB: Math.ceil(document.querySelector('.ov-rutenett').getBoundingClientRect().width), panelB: Math.ceil(document.querySelector('.ov-eiere').getBoundingClientRect().width) }; });
    await os.click('#ov-last-ned'); await os.click('#ov-rapport');
    await os.waitForSelector('#rapport-visning');
    m = await modell();
    const tc = sek('Tjenester i cellen');
    sjekk('rapport i «Hvem eier hva» med valgt celle: tjenestelisten for cellen (tjeneste, eier, pakkene som gir den) og cellen i feltene', m.id === CELLE && (tc.rader || []).length === fc.n && tc.kolonner.join('|') === 'Tjeneste|Tjenesteeier|Gis av|Flere pakker'
      && tc.rader.every((r) => r[1] === 'Skatteetaten' && r[2]) && Object.fromEntries(m.felt)['Valgt celle'] === 'Forhold ved virksomheten · Skatteetaten', JSON.stringify({ id: m.id, n: (tc.rader || []).length, fc: fc.n }));
    const fc2 = await RS.lastNedAlle(os, ['csv']);
    sjekk('rapport i «Hvem eier hva» med valgt celle CSV: filnavnet har cellen, og tjenestelisten er med', fc2[0].filnavn === 'navigatoren-hvem-eier-hva-forhold-ved-virksomheten-skatteetaten.csv' && fc2[0].buf.toString('utf8').includes('Tjeneste;Tjenesteeier;Gis av;Flere pakker'), fc2[0].filnavn);
    const bc = await RS.lastNedAlle(os, ['svg'], 'rapport-bilde-');
    const etter = await os.evaluate(() => ({ x: document.querySelector('.ov-rull').scrollLeft, liste: document.querySelector('.ov-liste').checkVisibility(), w: document.querySelector('.ov-eiere').style.width }));
    sjekk('rapport i «Hvem eier hva» (smalt vindu, rutenettet ruller): bildet har hele rutenettet, uten tjenestelisten', fc.rull && svgMaal(bc[0].buf.toString('utf8'))[0] >= fc.tabellB && svgMaal(bc[0].buf.toString('utf8'))[0] > fc.panelB && !bc[0].buf.toString('utf8').includes('Lukk listen'), JSON.stringify({ svg: svgMaal(bc[0].buf.toString('utf8')), fc }));
    sjekk('rapport i «Hvem eier hva»: rullingen, listen og bredden er satt tilbake etter bildet', etter.x === fc.x && etter.liste && etter.w === '', JSON.stringify(etter));
    await os.keyboard.press('Escape');
    await ork.close();
    sjekk('rapport i klyngeoversikten og «Hvem eier hva»: ingen konsollfeil', konsoll.length === ok0, konsoll.slice(ok0, ok0 + 3).join(' | '));
  }

  // ---------- fullmaktsområdene: megamenyen (skissen F6) i stedet for venstremenyen ----------
  // Ingen venstrekolonne på noen bredde; knappen «Fullmaktsområder N» først i filterraden (disclosure: aria-expanded og
  // aria-controls, ikke role="menu"), panelet over innholdet med slør, kolonner per gruppe, forhåndsvisning med forsinkelse og
  // trekantsone, tastatur, «Data for», 1 440/1 280/1 024 px, dialog i fullskjerm på mobil, kontrast i alle temaene,
  // forced-colors og prefers-reduced-motion.
  console.log('Fullmaktsområdene: megamenyen');
  {
    const mk = await nettleser.newContext({ viewport: { width: 1280, height: 800 } });
    const ms = await mk.newPage();
    ms.on('pageerror', (e) => konsoll.push('megameny: ' + e.message));
    const ventSide = (hash) => ms.waitForFunction((h) => adr() === h && !document.querySelector('#innhold[aria-busy]') && document.querySelector('#innhold .h1'), hash, { timeout: 20000 });
    await ms.goto(BASIS + '/#/pakke/a-ordning/ske-arbeidsgiverkontroll');
    await ventSide('#/pakke/a-ordning/ske-arbeidsgiverkontroll');
    await ms.waitForSelector('#hoyre .panel-tittel');
    await rolig(ms);
    const r = (el) => { const b = el.getBoundingClientRect(); return { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; };
    const oppsett = () => ms.evaluate(() => {
      const r = (el) => { const b = el.getBoundingClientRect(); return { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; };
      const linje = document.querySelector('.filterlinje'), knapp = document.querySelector('#mm-knapp'), smuler = document.querySelector('#smuler');
      return { venstreKolonne: !!document.querySelector('#omrader, .omrader, #omrader-innhold, #omrader-bryter, .omrader-bryter'),
        forst: linje.firstElementChild.classList.contains('omradevelger') && linje.firstElementChild.contains(knapp) && linje.firstElementChild.nextElementSibling === smuler,
        strek: parseFloat(getComputedStyle(smuler).borderLeftWidth), knapp: r(knapp), smuler: r(smuler), vis: r(document.querySelector('.filterlinje .visning')), midt: r(document.querySelector('.midt')), hoyre: r(document.querySelector('.hoyre')), linje: r(linje),
        side: r(document.querySelector('.side')), vb: document.documentElement.clientWidth, rull: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
    const o = await oppsett();
    sjekk('megameny: ingen venstrekolonne (#omrader/.omrader finnes ikke)', !o.venstreKolonne);
    sjekk('megameny 1280: midtkolonnen og detaljkolonnen deler bredden side om side (detaljkolonnen minst 440 px, midten bredest)', o.midt.l === 40 && Math.abs(o.hoyre.r - 1240) <= 2 && Math.abs(o.midt.t - o.hoyre.t) <= 4 && o.hoyre.w >= 440 && o.midt.w > o.hoyre.w && o.rull <= 0, JSON.stringify([o.midt, o.hoyre]));
    sjekk('megameny: knappen står først i filterraden, foran brødsmulene, med en tynn skillestrek', o.forst && o.strek >= 1 && o.knapp.r < o.smuler.l && Math.abs((o.knapp.t + o.knapp.b) / 2 - (o.smuler.t + o.smuler.b) / 2) <= 6, JSON.stringify([o.forst, o.strek, o.knapp, o.smuler]));
    sjekk('megameny 1280: med en lang brødsmulesti (pakke med valgt tjeneste) står knappen, brødsmulene og visningsvalgene på samme rad (stien brytes inne i brødsmulene)', o.vis.t < o.knapp.b && o.vis.b > o.knapp.t && o.smuler.r <= o.vis.l, JSON.stringify([o.knapp, o.smuler, o.vis]));
    const k0 = await ms.evaluate(() => { const k = document.querySelector('#mm-knapp'); return { tag: k.tagName, type: k.type, tekst: k.textContent.replace(/\s+/g, ' ').trim(), utvidet: k.getAttribute('aria-expanded'), styrer: k.getAttribute('aria-controls'), popup: k.getAttribute('aria-haspopup'), h: k.getBoundingClientRect().height, rolle: k.getAttribute('role') }; });
    sjekk('megameny: knappen «Fullmaktsområder 46» er en disclosure-knapp (button, aria-expanded=false, aria-controls=mm-panel, ingen role=menu/haspopup på bred skjerm)', k0.tag === 'BUTTON' && k0.type === 'button' && /^Fullmaktsområder 46( områder)?$/.test(k0.tekst) && k0.utvidet === 'false' && k0.styrer === 'mm-panel' && !k0.popup && !k0.rolle && k0.h >= 24, JSON.stringify(k0));
    sjekk('brødsmuler: forsiden er et hjemikon med lenke, forklaring og teksten «Oversikt» for skjermlesere', await ms.evaluate(() => { const a = document.querySelector('#smuler li:first-child a.smule-hjem[href="/"]'); return !!a && !!a.querySelector('svg') && a.title === 'Oversikt' && a.textContent === 'Oversikt' && a.querySelector('.skjult').getBoundingClientRect().width <= 1 && a.getBoundingClientRect().height >= 24; }));
    sjekk('megameny: smulen for fullmaktsområdet er en lenke til området', await ms.evaluate(() => { const a = document.querySelector('#smuler a[href="/omrade/personale"]'); return !!a && a.textContent === 'Personale'; }));
    await ms.hover('#mm-knapp');
    await ms.waitForTimeout(400);
    sjekk('megameny: pekeren over knappen åpner ikke panelet (bare klikk, Enter og Mellomrom)', await ms.evaluate(() => document.querySelector('#mm-panel').hidden && document.querySelector('#mm-knapp').getAttribute('aria-expanded') === 'false'));
    const midtFor = o.midt;
    await ms.click('#mm-knapp');
    await ms.waitForSelector('#mm-panel:not([hidden]) .mm-omr');
    await rolig(ms);
    const p = await ms.evaluate(() => {
      const r = (el) => { const b = el.getBoundingClientRect(); return { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; };
      const panel = document.querySelector('#mm-panel'), slor = document.querySelector('#mm-slor'), linje = document.querySelector('.filterlinje');
      const kol = [...panel.querySelectorAll('.mm-kol')].map((k) => { const id = k.getAttribute('aria-labelledby'), h = document.getElementById(id); return { rolle: k.getAttribute('role'), tittel: h && h.querySelector('span').textContent, antall: h && h.querySelector('.tall').firstChild.textContent, synlig: !!h && h.checkVisibility(), under: [...k.querySelectorAll('.mm-under')].map((u) => u.textContent) }; });
      const her = [...panel.querySelectorAll('[aria-current="location"]')];
      const h0 = her[0], cs = h0 && getComputedStyle(h0), strek = h0 && getComputedStyle(h0, '::before');
      const samle = panel.querySelector('[data-samle]');
      const forh = panel.querySelector('#mm-forh');
      const pakker = [...forh.querySelectorAll('.mm-pakke')];
      const rader = [...panel.querySelectorAll('.mm-omr, .mm-pakke')].map((e) => e.getBoundingClientRect().height);
      return { panel: r(panel), linje: r(linje), slor: !slor.hidden && r(slor), slorFarge: getComputedStyle(slor).backgroundColor, vh: innerHeight, maks: parseFloat(panel.style.maxHeight),
        utvidet: document.querySelector('#mm-knapp').getAttribute('aria-expanded'), meny: !!document.querySelector('[role="menu"], [role="menuitem"]'), midt: r(document.querySelector('.midt')),
        kol, nOmr: panel.querySelectorAll('.mm-omr').length, her: her.length, herTekst: h0 && h0.textContent, herFet: cs && parseInt(cs.fontWeight, 10), herStrek: strek && strek.content !== 'none' && strek.backgroundColor !== 'rgba(0, 0, 0, 0)',
        herSkjult: h0 && (h0.querySelector('.skjult') || {}).textContent,
        samle: samle && [samle.tagName, samle.textContent.replace(/\s+/g, ' ').trim()],
        forhTittel: forh.querySelector('.mm-f-tittel').textContent, live: (forh.querySelector('[aria-live="polite"]') || {}).className || '',
        apne: adr(forh.querySelector('.mm-apne')?.getAttribute('href')), pakker: pakker.length, aktivPakke: (forh.querySelector('.mm-pakke[aria-current="page"]') || {}).textContent || '',
        fot: panel.querySelector('.mm-fot').textContent.replace(/\s+/g, ' ').trim(), dk: (panel.querySelector('.mm-fot a[href="/figurer"]') || {}).textContent, minRad: Math.min(...rader) };
    });
    sjekk('megameny: klikk åpner panelet (aria-expanded=true) rett under filterraden, like bredt som innholdet, innenfor vinduet', p.utvidet === 'true' && p.panel.t >= p.linje.b && p.panel.t <= p.linje.b + 16 && p.panel.l === p.linje.l && p.panel.r === p.linje.r && p.panel.b <= p.vh && p.maks <= p.vh - p.panel.t, JSON.stringify([p.panel, p.linje, p.vh, p.maks]));
    sjekk('megameny: panelet legger seg over innholdet (siden flytter seg ikke), med et slør bak fra filterraden og ned', p.midt.t === midtFor.t && p.midt.l === midtFor.l && !!p.slor && p.slor.t <= p.linje.b + 1 && p.slor.b >= p.vh && p.slorFarge !== 'rgba(0, 0, 0, 0)', JSON.stringify([p.midt, midtFor, p.slor]));
    sjekk('megameny: ingen role="menu" eller menuitem (disclosure-mønsteret)', !p.meny);
    sjekk('megameny: kolonnene Allment (7), Bransje (10), Særskilt (4) og Privatpersoner (25) som grupper med synlige overskrifter', p.kol.map((k) => `${k.tittel}:${k.antall}`).join('|') === 'Allment:7|Bransje:10|Særskilt:4|Privatpersoner:25' && p.kol.every((k) => k.rolle === 'group' && k.synlig), JSON.stringify(p.kol));
    sjekk('megameny: Privatpersoner har Innbygger og Vergemål, og Vergemål er samlet i én rad «Alle vergemålsområder (15)»', p.kol[3] && p.kol[3].under.join('|') === 'Innbygger|Vergemål|Digitalt dødsbo' && p.samle && p.samle[0] === 'BUTTON' && /^Alle vergemålsområder ?15/.test(p.samle[1]) && p.nOmr === 7 + 10 + 4 + 10 + 1, JSON.stringify([p.samle, p.nOmr]));
    sjekk('megameny: gjeldende område (Personale) har markørstrek, fet skrift, aria-current="location" og skjult «(du er her)»', p.her === 1 && /^Personale/.test(p.herTekst) && p.herFet >= 600 && p.herStrek && p.herSkjult === ' (du er her)', JSON.stringify([p.her, p.herTekst, p.herFet, p.herStrek]));
    sjekk('megameny: forhåndsvisningen viser gjeldende område med pakkene, gjeldende pakke (A-ordningen) med aria-current="page", «Åpne området» og en høflig live-region', p.forhTittel === 'Personale' && p.pakker === 9 && p.aktivPakke.startsWith('A-ordningen') && p.apne === '#/omrade/personale' && /mm-f-status/.test(p.live), JSON.stringify([p.forhTittel, p.pakker, p.aktivPakke, p.apne, p.live]));
    sjekk('megameny: bunnlinjen har tastaturhint, totaltallene og «Se alle i Figurer»', /Esc/.test(p.fot) && /46 områder · 223 pakker/.test(p.fot) && p.dk === 'Se alle i Figurer', p.fot);
    sjekk('megameny: radene i panelet er minst 24 px høye (WCAG 2.5.8)', p.minRad >= 24, String(p.minRad));
    if (BILDER) await bilde(ms, '70-megameny-1280');
    // Pekeren: forhåndsvisningen byttes etter en kort forsinkelse, ikke med en gang
    const forhTittel = () => ms.evaluate(() => document.querySelector('#mm-forh .mm-f-tittel').textContent);
    await ms.hover('.mm-omr[data-omrade="skatt-avgift-regnskap-og-toll"]');
    await ms.waitForTimeout(40);
    const straks = await forhTittel();
    await ms.waitForTimeout(400);
    const etter = await forhTittel();
    const status0 = await ms.evaluate(() => document.querySelector('#mm-forh .mm-f-status').textContent);
    await ms.waitForTimeout(700);
    const status = await ms.evaluate(() => document.querySelector('#mm-forh .mm-f-status').textContent);
    sjekk('megameny: pekeren over et område viser pakkene etter ca. 150 ms (ikke med en gang), og live-regionen sier hva som vises når brukeren har stoppet (ikke ved hvert steg)', straks === 'Personale' && etter === 'Skatt, avgift, regnskap og toll' && await ms.$$eval('#mm-forh .mm-pakke', (l) => l.length) === 13 && !/Skatt/.test(status0) && /Skatt, avgift, regnskap og toll, 13 pakker/.test(status), JSON.stringify([straks, etter, status0, status]));
    // Trekantsonen: en skrå bevegelse mot forhåndsvisningen over andre områder bytter ikke område underveis
    await ms.hover('.mm-omr[data-omrade="administrere-tilganger"]');
    await ms.waitForTimeout(400);
    const fra = await ms.evaluate(() => { const a = document.querySelector('.mm-omr[data-omrade="administrere-tilganger"]').getBoundingClientRect(), f = document.querySelector('#mm-forh').getBoundingClientRect(); return { x: a.left + a.width / 2, y: a.top + a.height / 2, fx: f.left + 30, fy: f.top + f.height * 0.55 }; });
    const steg = 30;
    for (let i = 1; i <= steg; i++) { await ms.mouse.move(fra.x + (fra.fx - fra.x) * i / steg, fra.y + (fra.fy - fra.y) * i / steg); await ms.waitForTimeout(45); }
    await ms.waitForTimeout(300);
    const trekant = await forhTittel();
    sjekk('megameny: trekantsonen – en skrå bevegelse mot forhåndsvisningen bytter ikke område underveis', trekant === 'Administrere tilganger', trekant);
    await ms.hover('.mm-omr[data-omrade="integrasjoner"]');
    await ms.waitForTimeout(400);
    sjekk('megameny: en bevegelse bort fra forhåndsvisningen (rett ned i kolonnen) bytter område etter forsinkelsen', await forhTittel() === 'Integrasjoner');
    await ms.click('[data-samle]');
    await ms.waitForTimeout(100);
    const verge = await ms.evaluate(() => ({ t: document.querySelector('#mm-forh .mm-f-tittel').textContent, n: document.querySelectorAll('#mm-forh .mm-pakke').length, lenker: [...document.querySelectorAll('#mm-forh .mm-pakke')].every((a) => /^#\/omrade\//.test(adr(a.getAttribute('href')))), fokus: document.activeElement.matches('#mm-forh .mm-pakke') }));
    await ms.hover('.mm-omr[data-omrade="integrasjoner"]');
    await ms.waitForTimeout(400);
    const vergeEtter = await forhTittel();
    sjekk('megameny: klikk på «Alle vergemålsområder» viser de 15 vergemålsområdene; fokus blir der, så pekeren over et annet område fortsatt bytter forhåndsvisningen', verge.t === 'Vergemål' && verge.n === 15 && verge.lenker && !verge.fokus && vergeEtter === 'Integrasjoner', JSON.stringify([verge, vergeEtter]));
    await ms.focus('[data-samle]');
    await ms.keyboard.press('Enter');
    await ms.waitForTimeout(50);
    const vergeTast = await ms.evaluate(() => [document.querySelector('#mm-forh .mm-f-tittel').textContent, document.activeElement.matches('#mm-forh .mm-pakke')]);
    sjekk('tastatur megameny: Enter på «Alle vergemålsområder» viser vergemålsområdene og gir fokus til det første', vergeTast[0] === 'Vergemål' && vergeTast[1], JSON.stringify(vergeTast));
    // Lukking: klikk utenfor
    await ms.mouse.click(1250, 790);
    await ms.waitForTimeout(100);
    sjekk('megameny: klikk utenfor (på sløret) lukker panelet', await ms.evaluate(() => document.querySelector('#mm-panel').hidden && document.querySelector('#mm-slor').hidden && document.querySelector('#mm-knapp').getAttribute('aria-expanded') === 'false'));
    // Tastatur: Enter åpner, fokus blir på knappen; Tab og piltaster mellom områdene, → inn i pakkene, ← tilbake, Esc lukker
    const aktiv = () => ms.evaluate(() => { const e = document.activeElement; return e ? (e.id === 'mm-knapp' ? 'knapp' : (e.textContent || '').replace(/\s+/g, ' ').trim()) : ''; });
    await ms.focus('#mm-knapp');
    await ms.keyboard.press('Enter');
    await ms.waitForSelector('#mm-panel:not([hidden])');
    const t0 = await aktiv();
    await ms.keyboard.press('Tab');
    const tn = await ms.evaluate(() => adr(document.activeElement.getAttribute('href')));
    await ms.keyboard.press('ArrowDown');
    const t1 = await aktiv();
    await ms.keyboard.press('ArrowDown');
    const t2 = await aktiv();
    await ms.keyboard.press('End');
    const t3 = await aktiv();
    await ms.keyboard.press('Home');
    const t4 = await aktiv();
    await ms.keyboard.press('ArrowUp');
    const t5 = await aktiv();
    sjekk('tastatur megameny: Enter åpner og fokus blir på knappen; Tab går til overskriften (lenke til nivået); pil ned/opp, Home og End flytter mellom områdene (rundt)', t0 === 'knapp' && tn === '#/omrader?gruppe=allment' && /^Administrere tilganger/.test(t1) && /^Forhold ved virksomheten/.test(t2) && /^Alle vergemålsområder/.test(t3) && /^Administrere tilganger/.test(t4) && /^Alle vergemålsområder/.test(t5), JSON.stringify([t0, t1, t2, t3, t4, t5]));
    await ms.keyboard.press('Home');
    await ms.keyboard.press('PageDown');
    const g1 = await aktiv();
    await ms.keyboard.press('PageDown');
    const g2 = await aktiv();
    await ms.keyboard.press('PageUp');
    const g3 = await aktiv();
    await ms.keyboard.type('tr');
    const b1 = await aktiv();
    await ms.waitForTimeout(800);
    await ms.keyboard.press('i');
    const b2 = await aktiv();
    await ms.keyboard.press('i');
    const b3 = await aktiv();
    sjekk('tastatur megameny: PageDown/PageUp hopper til første område i neste/forrige gruppe; bokstaver hopper til området som begynner med dem (samme bokstav blar videre)', /^Andre tjenesteytende/.test(g1) && /^Fullmakter for forretningsfører/.test(g2) && /^Andre tjenesteytende/.test(g3) && /^Transport og lagring/.test(b1) && /^Integrasjoner/.test(b2) && /^Industrier/.test(b3), JSON.stringify([g1, g2, g3, b1, b2, b3]));
    await ms.keyboard.press('Home');
    for (let i = 0; i < 4; i++) await ms.keyboard.press('ArrowDown');
    await ms.waitForTimeout(250);
    const f0 = await forhTittel();
    await ms.keyboard.press('ArrowRight');
    const t6 = await ms.evaluate(() => [document.activeElement.matches('#mm-forh .mm-pakke'), document.activeElement.textContent.trim()]);
    await ms.keyboard.press('ArrowDown');
    const t7 = await ms.evaluate(() => document.activeElement.matches('#mm-forh .mm-pakke'));
    await ms.keyboard.press('ArrowLeft');
    const t8 = await aktiv();
    sjekk('tastatur megameny: fokus på et område viser pakkene, → går inn i pakkelisten, pil ned flytter der, ← går tilbake til området', f0 === 'Personale' && t6[0] && /^Oppgi nærmeste leder/.test(t6[1]) && t7 && /^Personale/.test(t8), JSON.stringify([f0, t6, t7, t8]));
    const ringer = await ms.evaluate(() => { const cs = getComputedStyle(document.activeElement); return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2; });
    sjekk('tastatur megameny: synlig fokus (minst 2 px ramme) på områdene', ringer);
    await ms.keyboard.press('Escape');
    sjekk('tastatur megameny: Esc lukker og gir fokus til knappen', await ms.evaluate(() => document.querySelector('#mm-panel').hidden && document.activeElement === document.querySelector('#mm-knapp') && document.querySelector('#mm-knapp').getAttribute('aria-expanded') === 'false'));
    await ms.keyboard.press(' ');
    const mellomrom = await ms.evaluate(() => !document.querySelector('#mm-panel').hidden);
    await ms.keyboard.press(' ');
    sjekk('tastatur megameny: Mellomrom åpner og lukker', mellomrom && await ms.evaluate(() => document.querySelector('#mm-panel').hidden));
    await ms.keyboard.press('Enter');
    await ms.keyboard.press('Shift+Tab');
    await ms.waitForTimeout(50);
    sjekk('tastatur megameny: panelet lukkes når fokus forlater det (Shift+Tab fra knappen)', await ms.evaluate(() => document.querySelector('#mm-panel').hidden));
    await ms.focus('#mm-knapp');
    await ms.keyboard.press('Enter');
    await ms.focus('#mm-panel .mm-fot a[href="/figurer"]');
    await ms.keyboard.press('Tab');
    await ms.waitForTimeout(50);
    sjekk('tastatur megameny: Tab ut av panelet (fra «Se alle i Figurer» til brødsmulene) lukker det', await ms.evaluate(() => document.querySelector('#mm-panel').hidden && document.querySelector('#smuler').contains(document.activeElement)));
    // Navigasjon fra panelet lukker det, og fokus går til den nye overskriften
    await ms.click('#mm-knapp');
    await ms.click('#mm-panel .mm-omr[data-omrade="integrasjoner"]');
    await ventSide('#/omrade/integrasjoner');
    await ms.waitForFunction(() => document.activeElement && document.activeElement.matches('#innhold .h1') && /Integrasjoner/.test(document.activeElement.textContent), null, { timeout: 5000 }).catch(() => {});
    sjekk('megameny: et område åpner områdesiden, panelet lukkes og fokus står på overskriften', await ms.evaluate(() => document.querySelector('#mm-panel').hidden && document.activeElement.matches('#innhold .h1') && document.querySelector('#mm-knapp').getAttribute('aria-expanded') === 'false'));
    await ms.click('#mm-knapp');
    await ms.waitForSelector('#mm-panel:not([hidden])');
    const herOmr = await ms.evaluate(() => [document.querySelector('#mm-panel [aria-current="location"]').dataset.omrade, document.querySelector('#mm-forh .mm-f-tittel').textContent]);
    await ms.click('#mm-forh .mm-pakke');
    await ms.waitForFunction(() => adr().startsWith('#/pakke/') && document.querySelector('#mm-panel').hidden && !document.querySelector('#innhold[aria-busy]'), null, { timeout: 5000 }).catch(() => {});
    sjekk('megameny: på områdesiden er området markert og forhåndsvist, og en pakke i forhåndsvisningen åpner pakken', herOmr.join('|') === 'integrasjoner|Integrasjoner' && await ms.evaluate(() => document.querySelector('#mm-panel').hidden), JSON.stringify(herOmr));
    // «Data for»: Virksomhet skjuler Privatperson-kolonnen, Privatperson skjuler virksomhetskolonnene
    const gjelder = async (v) => {
      await dataFor(ms, v);
      await ms.waitForFunction(() => !document.querySelector('#innhold[aria-busy]'));
      await ms.waitForTimeout(150);
      const antall = (await ms.textContent('#mm-antall')).replace(/\D/g, '');
      await ms.click('#mm-knapp');
      await ms.waitForSelector('#mm-panel:not([hidden])');
      const k = await ms.$$eval('#mm-panel .mm-gtittel > a', (l) => l.map((x) => x.textContent).join('|'));
      const fot = (await ms.textContent('#mm-panel .mm-sum')).replace(/\s+/g, ' ');
      await ms.keyboard.press('Escape');
      return { antall, k, fot };
    };
    const gv = await gjelder('virksomhet');
    const gp = await gjelder('person');
    const ga = await gjelder('alle');
    sjekk('megameny: «Data for» Virksomhet gir 21 områder uten Privatpersoner-kolonnen; Privatpersoner gir 25 med Innbygger og Vergemål; Alle gir 46', gv.antall === '21' && gv.k === 'Allment|Bransje|Særskilt' && /^21 områder · 147 pakker/.test(gv.fot)
      && gp.antall === '25' && gp.k === 'Innbygger|Vergemål' && /^25 områder/.test(gp.fot) && ga.antall === '46' && ga.k === 'Allment|Bransje|Særskilt|Privatpersoner', JSON.stringify([gv, gp, ga]));
    // Synlig i Utforsk, skjult i Datakart, Om og Egne roller (der var venstremenyen også skjult)
    const synlig = {};
    for (const h of ['#/', '#/sok/lønn', '#/enkelttilganger', '#/rolle/daglig-leder', '#/datakart', '#/om', '#/roller']) {
      await ms.evaluate((x) => { location.hash = x; }, h);
      await ms.waitForFunction(() => !document.querySelector('#innhold[aria-busy]') && document.querySelector('#innhold h1, #innhold .h1'), null, { timeout: 20000 });
      await ms.waitForTimeout(150);
      synlig[h] = await ms.evaluate(() => document.querySelector('#mm-knapp').checkVisibility());
      if (h === '#/om' || h === '#/datakart') synlig[h + ' smuler'] = await ms.evaluate(() => { const s = document.querySelector('#smuler'), cs = getComputedStyle(s); return [Math.round(s.getBoundingClientRect().left - document.querySelector('.filterlinje').getBoundingClientRect().left), parseFloat(cs.borderLeftWidth)]; });
    }
    sjekk('megameny: i Datakart og Om (knappen skjult) står brødsmulene ved sidens marg, uten skillestrek', ['#/om smuler', '#/datakart smuler'].every((x) => synlig[x] && synlig[x][0] === 0 && synlig[x][1] === 0), JSON.stringify([synlig['#/om smuler'], synlig['#/datakart smuler']]));
    sjekk('megameny: knappen vises i søk, enkelttilganger og rolle, men ikke på forsiden, i Datakart, Om og Egne roller', !synlig['#/'] && synlig['#/sok/lønn'] && synlig['#/enkelttilganger'] && synlig['#/rolle/daglig-leder'] && !synlig['#/datakart'] && !synlig['#/om'] && !synlig['#/roller'], JSON.stringify(synlig));
    // Forsiden: «Fullmaktsområder» åpner menyen og flytter fokus inn i panelet; Esc gir fokus tilbake til snarveien
    await ms.evaluate(() => { location.hash = '#/'; });
    await ms.waitForSelector('#innhold .forside [data-apne-omrader]');
    await ms.click('.snarvei[data-apne-omrader]');
    await ms.waitForSelector('#mm-panel:not([hidden])');
    const intro = await ms.evaluate(() => { const a = document.querySelector('#mm-panel .mm-fot a').getBoundingClientRect(); return { t: document.querySelector('#mm-forh .mm-f-tittel').textContent, vist: document.querySelectorAll('#mm-panel .mm-omr.mm-vist').length, her: document.querySelectorAll('#mm-panel [aria-current]').length, dk: Math.round(a.height) }; });
    await ms.keyboard.press('Escape');
    sjekk('megameny: på forsiden (uten gjeldende område) viser forhåndsvisningen en veiledning, og ingen rad ser valgt ut', intro.t === 'Velg et område' && intro.vist === 0 && intro.her === 0, JSON.stringify(intro));
    sjekk('megameny: «Se alle i Figurer» har minst 24 px trykkflate', intro.dk >= 24, String(intro.dk));
    await ms.click('[data-apne-omrader]');
    await ms.waitForSelector('#mm-panel:not([hidden])');
    const fsx = await ms.evaluate(() => ({ fokus: document.activeElement.matches('#mm-panel .mm-omr'), utvidet: document.querySelector('[data-apne-omrader]').getAttribute('aria-expanded'), b: document.querySelector('#mm-panel').getBoundingClientRect().bottom <= innerHeight }));
    await ms.keyboard.press('Escape');
    sjekk('megameny: «Fullmaktsområder» på forsiden åpner menyen (fokus i panelet), og Esc gir fokus tilbake til snarveien', fsx.fokus && fsx.utvidet === 'true' && fsx.b && await ms.evaluate(() => document.activeElement.matches('[data-apne-omrader]') && document.querySelector('[data-apne-omrader]').getAttribute('aria-expanded') === 'false'), JSON.stringify(fsx));
    const delt = [];
    for (const width of [1110, 1090, 1070, 710]) {
      await ms.setViewportSize({ width, height: 900 });
      delt.push(...await ms.evaluate((w) => [...document.querySelectorAll('#innhold .snarvei-navn')].filter((x) => { const r = document.createRange(); r.selectNodeContents(x); return new Set([...r.getClientRects()].map((q) => Math.round(q.top))).size > 1; }).map((x) => `${w}: ${x.textContent}`), width));
    }
    sjekk('forsiden: navnene på snarveiene står på én linje ved 1110, 1090, 1070 og 710 px', !delt.length && await ms.evaluate(() => document.querySelectorAll('#innhold .snarvei-navn').length === 10), delt.join(' | '));
    // «Full bredde» på en bred skjerm: forsiden følger filterraden, lister stopper på 1840 px, og figurene bruker hele skjermen
    await ms.setViewportSize({ width: 2560, height: 1000 });
    await ms.evaluate(() => document.documentElement.classList.add('full-bredde'));
    const kol = () => ms.evaluate(() => { const b = (q) => document.querySelector(q).getBoundingClientRect(); return { bredde: Math.round(b('.kolonner').width) }; });
    const fbF = await kol();
    await ms.evaluate(() => { location.hash = '#/tjenester'; });
    await ms.waitForSelector('[data-liste="tjenester"]');
    const fbL = await kol();
    await ms.evaluate(() => { location.hash = '#/datakart'; });
    await ms.waitForSelector('.kart-modus .kolonner');
    const fbK = await kol();
    sjekk('full bredde på 2560 px: forsiden og figurene i hele bredden, lister til 1840 px', fbF.bredde > 2400 && fbL.bredde === 1840 && fbK.bredde > 2400, JSON.stringify({ fbF, fbL, fbK }));
    await ms.evaluate(() => { document.documentElement.classList.remove('full-bredde'); location.hash = '#/'; });
    // Bredder: 1 440 (60/40, panelet like bredt som innholdet) og 1 024 (Særskilt under Allment)
    await ms.setViewportSize({ width: 1440, height: 900 });
    await ms.evaluate(() => { location.hash = '#/pakke/a-ordning/ske-arbeidsgiverkontroll'; });
    await ventSide('#/pakke/a-ordning/ske-arbeidsgiverkontroll');
    await ms.waitForSelector('#hoyre .panel-tittel');
    const o14 = await oppsett();
    await ms.click('#mm-knapp');
    const p14 = await ms.evaluate(() => { const b = document.querySelector('#mm-panel').getBoundingClientRect(), l = document.querySelector('.filterlinje').getBoundingClientRect(); return { w: Math.round(b.width), lw: Math.round(l.width), bunn: b.bottom <= innerHeight, rull: document.querySelector('#mm-panel .mm-kolonner').scrollHeight <= document.querySelector('#mm-panel .mm-kolonner').clientHeight + 1 }; });
    await ms.keyboard.press('Escape');
    const andel = o14.midt.w / (o14.midt.w + o14.hoyre.w);
    sjekk('megameny 1440: midt og detalj deler bredden ca. 60/40, og panelet er like bredt som innholdet (1 360 px) med alle områdene uten rulling', andel > 0.55 && andel < 0.65 && Math.abs(o14.midt.t - o14.hoyre.t) <= 4 && p14.w === 1360 && p14.w === p14.lw && p14.bunn && p14.rull, JSON.stringify([andel, p14, { midtTopp: o14.midt.t, hoyreTopp: o14.hoyre.t }]));
    // En ny side starter øverst, også når forrige side bare var rullet litt (overskriften fortsatt synlig)
    const rulletFra = await ms.evaluate(async () => { location.hash = '#/'; await new Promise((r) => setTimeout(r, 600)); window.scrollTo(0, 120); return scrollY; });
    await ms.evaluate(() => { location.hash = '#/pakke/a-ordning/ske-arbeidsgiverkontroll'; });
    await ventSide('#/pakke/a-ordning/ske-arbeidsgiverkontroll');
    await ms.waitForSelector('#hoyre .panel-tittel');
    await rolig(ms);
    const rulletTil = await ms.evaluate(() => scrollY);
    sjekk('ny side starter øverst når forsiden var rullet litt ned', rulletFra === 120 && rulletTil === 0, JSON.stringify([rulletFra, rulletTil]));
    await ms.setViewportSize({ width: 1024, height: 800 });
    await ms.waitForTimeout(200);
    const o10 = await oppsett();
    await ms.click('#mm-knapp');
    const p10 = await ms.evaluate(() => {
      const k = [...document.querySelectorAll('#mm-panel .mm-kol')].map((x) => { const b = x.getBoundingClientRect(), h = x.querySelector('.mm-gtittel').getBoundingClientRect(); return { g: x.dataset.gruppe, l: Math.round(b.left), t: Math.round(b.top), hb: Math.round(h.bottom) }; });
      const b = document.querySelector('#mm-panel').getBoundingClientRect(), f = document.querySelector('#mm-panel .mm-kolonner').getBoundingClientRect();
      return { k, rekke: k.map((x) => x.g).join('|'), flate: Math.round(f.bottom), bunn: b.bottom <= innerHeight, rull: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
    await ms.keyboard.press('Escape');
    const g = Object.fromEntries(p10.k.map((x) => [x.g, x]));
    sjekk('megameny 1024: midt og detalj står side om side; i panelet stables Særskilt under Allment (tre kolonner, samme rekkefølge i HTML), med overskriften synlig, innenfor vinduet', Math.abs(o10.midt.t - o10.hoyre.t) <= 4 && o10.hoyre.l > o10.midt.r && g['Særskilt'].l === g.Allment.l && g['Særskilt'].t > g.Allment.t && g['Særskilt'].hb <= p10.flate && g.Allment.l < g.Bransje.l && g.Bransje.l < g.Privatpersoner.l
      && p10.rekke === 'Allment|Særskilt|Bransje|Privatpersoner' && p10.bunn && p10.rull <= 0 && o10.rull <= 0, JSON.stringify([o10.midt, o10.hoyre, p10]));
    // 1 024 × 768 (vanlig bærbar, iPad liggende): Særskilt-overskriften er synlig uten å rulle i panelet
    await ms.setViewportSize({ width: 1024, height: 768 });
    await ms.click('#mm-knapp');
    const p768 = await ms.evaluate(() => { const h = document.querySelector('#mm-panel .mm-kol[data-gruppe="Særskilt"] .mm-gtittel').getBoundingClientRect(), f = document.querySelector('#mm-panel .mm-kolonner').getBoundingClientRect(); return { hb: Math.round(h.bottom), flate: Math.round(f.bottom) }; });
    await ms.keyboard.press('Escape');
    sjekk('megameny 1024 × 768: overskriften Særskilt er synlig i panelet uten rulling', p768.hb <= p768.flate, JSON.stringify(p768));
    // Lavt vindu (960 × 540, som 1 920 × 1 080 ved 200 % zoom): panelet med bunnlinjen får plass i vinduet
    await ms.setViewportSize({ width: 960, height: 540 });
    await ms.click('#mm-knapp');
    await ms.waitForTimeout(100);
    const lav = await ms.evaluate(() => { const p = document.querySelector('#mm-panel').getBoundingClientRect(), f = document.querySelector('#mm-panel .mm-fot').getBoundingClientRect(), a = document.querySelector('#mm-panel .mm-fot a').getBoundingClientRect(); return { t: Math.round(p.top), b: Math.round(p.bottom), fot: Math.round(f.bottom), dk: Math.round(a.bottom), vh: innerHeight, knapp: Math.round(document.querySelector('#mm-knapp').getBoundingClientRect().top) }; });
    await ms.keyboard.press('Escape');
    sjekk('megameny 960 × 540: panelet og bunnlinjen («Se alle i Figurer») ligger innenfor vinduet, og knappen er synlig', lav.t >= 0 && lav.b <= lav.vh && lav.fot <= lav.vh && lav.dk <= lav.vh && lav.knapp >= 0, JSON.stringify(lav));
    // prefers-reduced-motion: ingen bevegelse i pilen; forced-colors: markeringene er synlige
    await ms.emulateMedia({ reducedMotion: 'reduce' });
    const rolig1 = await ms.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.mm-knapp-pil')).transitionDuration) < 0.001);
    sjekk('megameny: prefers-reduced-motion gir ingen overgang i knappen', rolig1);
    await ms.emulateMedia({ reducedMotion: 'no-preference', forcedColors: 'active' });
    await ms.setViewportSize({ width: 1280, height: 800 });
    await ms.click('#mm-knapp');
    await ms.waitForSelector('#mm-panel:not([hidden])');
    const fc = await ms.evaluate(() => {
      const her = document.querySelector('#mm-panel .mm-omr.mm-her'), vist = document.querySelector('#mm-panel .mm-omr.mm-vist'), k = document.querySelector('#mm-knapp');
      const b = getComputedStyle(her, '::before'), v = getComputedStyle(vist), p = getComputedStyle(document.querySelector('#mm-panel'));
      return { her: b.content !== 'none' && b.backgroundColor !== 'rgba(0, 0, 0, 0)', vist: v.outlineStyle !== 'none' && parseFloat(v.outlineWidth) >= 2, kant: parseFloat(p.borderTopWidth) >= 2, knapp: getComputedStyle(k).backgroundColor !== getComputedStyle(document.body).backgroundColor };
    });
    await ms.keyboard.press('Escape');
    await ms.emulateMedia({ forcedColors: 'none' });
    sjekk('megameny: forced-colors – gjeldende område har markørstreken, forhåndsvist område ramme, panelet kant og den åpne knappen egen farge', fc.her && fc.vist && fc.kant && fc.knapp, JSON.stringify(fc));
    // Grov peker over 900 px (berøringsskjerm i liggende format): radene er 44 px
    await mk.close();
    const gk = await nettleser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
    const gs = await gk.newPage();
    await gs.goto(BASIS + '/#/pakke/a-ordning');
    await gs.waitForSelector('#innhold:not([aria-busy]) .h1');
    if (await gs.evaluate(() => matchMedia('(pointer: coarse)').matches)) {
      await gs.tap('#mm-knapp');
      await gs.waitForSelector('#mm-panel:not([hidden])');
      const min = await gs.evaluate(() => Math.min(...[...document.querySelectorAll('#mm-panel .mm-omr, #mm-panel .mm-pakke, #mm-knapp')].map((e) => e.getBoundingClientRect().height)));
      sjekk('megameny: med grov peker er radene og knappen minst 44 px', min >= 44, String(min));
    }
    await gk.close();
  }
  {
    // Kontrast i alle fargetemaene: panelet med et område forhåndsvist (bred skjerm) og dialogen (mobil)
    const temaCss = require('fs').readFileSync(path.join(__dirname, '..', 'assets', 'temaer.css'), 'utf8');
    const temaer = [...new Set([...temaCss.matchAll(/\[data-tema="([a-z-]+)"\]/g)].map((m) => m[1]))];
    const brudd = [];
    for (const tema of temaer) {
      const tk = await nettleser.newContext({ viewport: { width: 1280, height: 800 } });
      await tk.addInitScript((t) => { try { localStorage.setItem('navigator-tema', t); } catch { /* */ } }, tema);
      const ts = await tk.newPage();
      await ts.goto(BASIS + '/#/pakke/a-ordning');
      await ts.waitForSelector('#innhold:not([aria-busy]) .h1');
      await ts.click('#mm-knapp');
      await ts.waitForSelector('#mm-panel:not([hidden])');
      await ts.hover('.mm-omr[data-omrade="skatt-avgift-regnskap-og-toll"]');
      await ts.waitForTimeout(350);
      const b = (await tilgjengelighet(ts)).filter((x) => /mm-|omradevelger/.test(x.mal || ''));
      if (b.length) brudd.push(`${tema}: ${beskrivBrudd(b)}`);
      await ts.setViewportSize({ width: 390, height: 844 });
      await ts.waitForTimeout(150);
      await ts.click('#mm-knapp');
      await ts.waitForSelector('#mm-dialog:not([hidden])');
      const bd = (await tilgjengelighet(ts)).filter((x) => /mm-|omradevelger/.test(x.mal || ''));
      if (bd.length) brudd.push(`${tema} (dialog): ${beskrivBrudd(bd)}`);
      await tk.close();
    }
    sjekk(`megameny: kontrast og tilgjengelighet i panelet og i dialogen i alle ${temaer.length} temaene`, temaer.length === 4 && brudd.length === 0, brudd.join(' || '));
  }
  {
    // Mens /api/omrader lastes: panelet sier at områdene hentes (ikke «ingen områder passer»)
    const lk = await nettleser.newContext({ viewport: { width: 1280, height: 800 } });
    const ls = await lk.newPage();
    await ls.route('**/api/omrader*', async (rt) => { await new Promise((x) => setTimeout(x, 2000)); await rt.continue(); });
    await ls.goto(BASIS + '/#/tjenester');
    await ls.waitForSelector('#mm-knapp');
    await ls.click('#mm-knapp');
    await ls.waitForSelector('#mm-panel:not([hidden])');
    const laster = await ls.evaluate(() => document.querySelector('#mm-panel').textContent.replace(/\s+/g, ' '));
    await ls.waitForSelector('#mm-panel .mm-omr', { timeout: 10000 }).catch(() => {});
    const lastet = await ls.evaluate(() => document.querySelectorAll('#mm-panel .mm-omr').length);
    sjekk('megameny: mens områdene lastes, sier panelet «Henter fullmaktsområder …» (ikke «Ingen fullmaktsområder passer»), og tegnes når dataene kommer', /Henter fullmaktsområder/.test(laster) && !/Ingen fullmaktsområder|0 områder/.test(laster) && lastet === 32, JSON.stringify([laster.slice(0, 80), lastet]));
    await lk.close();
    // 400 % zoom (320 × 256 og 320 × 180 CSS-px): hele dialogen ruller, så områdene kan nås (WCAG 1.4.10)
    const zk = await nettleser.newContext({ viewport: { width: 320, height: 256 } });
    const zs = await zk.newPage();
    await zs.goto(BASIS + '/#/omrade/personale');
    await zs.waitForSelector('#innhold:not([aria-busy]) .h1');
    const zoom = {};
    for (const hoyde of [256, 180]) {
      await zs.setViewportSize({ width: 320, height: hoyde });
      await zs.click('#mm-knapp');
      await zs.waitForSelector('#mm-dialog:not([hidden])');
      for (let i = 0; i < 6; i++) await zs.keyboard.press('Tab');
      const f = await zs.evaluate(() => { const a = document.activeElement.getBoundingClientRect(); return a.top >= 0 && a.bottom <= innerHeight + 1; });
      await zs.mouse.move(160, hoyde / 2);
      await zs.mouse.wheel(0, 400);
      await zs.waitForTimeout(150);
      zoom[hoyde] = await zs.evaluate((f) => { const d = document.querySelector('#mm-dialog'); return { fokusSynlig: f, ruller: d.scrollHeight > d.clientHeight && d.scrollTop > 0, synlige: [...d.querySelectorAll('.mm-d-knapp, .mm-d-pakke')].filter((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }).length, vannrett: document.documentElement.scrollWidth - document.documentElement.clientWidth }; }, f);
      await zs.keyboard.press('Escape');
    }
    sjekk('megameny mobil 400 % zoom: dialogen ruller som helhet, områdene kan nås, og fokus er synlig (320 × 256 og 320 × 180)', [256, 180].every((h) => zoom[h].fokusSynlig && zoom[h].ruller && zoom[h].synlige >= 2 && zoom[h].vannrett <= 0), JSON.stringify(zoom));
    await zk.close();
  }
  {
    // Mobil (iPhone 13): dialog i fullskjerm med fokusfelle, filterfelt, brikker og trekkspill
    const mk = await nettleser.newContext({ ...ENHETER['iPhone 13'] });
    const ms = await mk.newPage();
    ms.on('pageerror', (e) => konsoll.push('megameny mobil: ' + e.message));
    await ms.goto(BASIS + '/#/pakke/a-ordning');
    await ms.waitForSelector('#innhold:not([aria-busy]) .h1');
    const k = await ms.evaluate(() => { const k = document.querySelector('#mm-knapp').getBoundingClientRect(), l = document.querySelector('.filterlinje').getBoundingClientRect(), s = document.querySelector('#smuler').getBoundingClientRect(), b = document.querySelector('#mm-knapp');
      return { w: Math.round(k.width), lw: Math.round(l.width), over: k.bottom <= s.top, h: Math.round(k.height), popup: b.getAttribute('aria-haspopup'), styrer: b.getAttribute('aria-controls') }; });
    sjekk('megameny mobil: knappen er så bred som innholdet (ikke full bredde), over brødsmulene, 44 px høy, og styrer dialogen (aria-haspopup=dialog)', k.w < k.lw * 0.8 && k.over && k.h >= 44 && k.popup === 'dialog' && k.styrer === 'mm-dialog', JSON.stringify(k));
    const smulenavn = () => ms.evaluate(() => [...document.querySelectorAll('#smuler li')].filter((e) => e.offsetWidth).length);
    const [kort, hoyde] = [await smulenavn(), await ms.evaluate(() => document.querySelector('#smuler').offsetHeight)];
    await ms.tap('.smule-mer button');
    sjekk('brødsmuler mobil: hjem › … › siden på én linje, og «…» viser hele stien', kort === 2 && hoyde <= 48 && await smulenavn() > 2 && await ms.evaluate(() => document.activeElement.closest('.smule-midt') !== null), `${kort} ${hoyde}`);
    await ms.goto(BASIS + '/#/'); await ms.waitForSelector('.forside-modus #innhold:not([aria-busy]) .h1');
    sjekk('brødsmuler mobil: ingen på forsiden', await ms.isHidden('#smuler'));
    for (const w of [320, 390, 600, 700]) {
      await ms.setViewportSize({ width: w, height: 800 });
      sjekk(`forsiden ${w} px: velgeren står fritt under toppfeltet, uten å dekke logoen eller overskriften`, await ms.evaluate(() => { const r = (q) => { const e = document.querySelector(q), o = document.createRange(); o.selectNodeContents(e); return o.getBoundingClientRect(); }, v = document.querySelector('.topp-velg').getBoundingClientRect(), h = r('.h1'); return v.top >= r('.merke').bottom && (v.bottom <= h.top || v.left >= h.right || v.right <= h.left); }));
    }
    await ms.setViewportSize(ENHETER['iPhone 13'].viewport);
    await ms.goto(BASIS + '/#/pakke/a-ordning'); await ms.waitForSelector('body:not(.forside-modus) #innhold:not([aria-busy]) .h1');
    await ms.tap('#mm-knapp');
    await ms.waitForSelector('#mm-dialog:not([hidden])');
    await rolig(ms);
    const d = await ms.evaluate(() => {
      const d = document.querySelector('#mm-dialog'), b = d.getBoundingClientRect();
      const tittel = document.getElementById(d.getAttribute('aria-labelledby'));
      const her = d.querySelector('.mm-d-knapp[aria-current="location"]');
      const rader = [...d.querySelectorAll('.mm-d-knapp, .mm-d-pakke, .mm-brikke, .mm-lukk')].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect().height);
      return { rolle: d.getAttribute('role'), modal: d.getAttribute('aria-modal'), tittel: tittel && tittel.textContent, full: b.left === 0 && b.top === 0 && Math.round(b.width) === innerWidth && Math.round(b.height) === innerHeight,
        fokusInne: d.contains(document.activeElement), inert: document.querySelector('.side').inert && document.querySelector('.topp').inert, laas: getComputedStyle(document.documentElement).overflow === 'hidden',
        lukk: (d.querySelector('[data-mm-lukk]') || {}).textContent, felt: !!d.querySelector('label[for="mm-filter"]') && d.querySelector('#mm-filter').placeholder,
        brikker: [...d.querySelectorAll('.mm-brikke')].map((x) => x.textContent).join('|'), her: her && [her.textContent.replace(/\s+/g, ' ').trim(), her.getAttribute('aria-expanded')],
        pakke: (d.querySelector('.mm-d-pakke[aria-current="page"]') || {}).textContent || '', minRad: Math.min(...rader), rull: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
    sjekk('megameny mobil: dialog i fullskjerm (role=dialog, aria-modal, overskrift «Fullmaktsområder»), resten av siden inert og låst mot rulling, fokus i dialogen', d.rolle === 'dialog' && d.modal === 'true' && d.tittel === 'Fullmaktsområder' && d.full && d.fokusInne && d.inert && d.laas, JSON.stringify(d));
    sjekk('megameny mobil: «Lukk», filterfelt med etikett, brikkene Allment, Bransje, Særskilt og Privatpersoner', d.lukk === 'Lukk' && d.felt === 'Filtrer 46 områder' && d.brikker === 'Allment|Bransje|Særskilt|Privatpersoner', JSON.stringify([d.lukk, d.felt, d.brikker]));
    sjekk('megameny mobil: gjeldende område (Personale) er foldet ut og markert (aria-current=location), gjeldende pakke har aria-current=page', d.her && /^Personale/.test(d.her[0]) && d.her[1] === 'true' && d.pakke.startsWith('A-ordningen'), JSON.stringify([d.her, d.pakke]));
    sjekk('megameny mobil: radene, brikkene og «Lukk» er minst 44 px, og ingenting ruller vannrett', d.minRad >= 44 && d.rull <= 0, String(d.minRad));
    const avvik = await mobilsjekk(ms);
    sjekk('megameny mobil: ingen tekst utenfor skjermen eller oppå annen tekst, og 44 px trykkflate (mobil.js)', avvik.length === 0, beskrivMobil(avvik));
    if (BILDER) await bilde(ms, '71-megameny-mobil');
    // Trekkspill: et trykk folder ut og inn
    await ms.tap('#mm-dialog .mm-d-omr[data-omrade="integrasjoner"] .mm-d-knapp');
    const ut1 = await ms.evaluate(() => { const li = document.querySelector('#mm-dialog .mm-d-omr[data-omrade="integrasjoner"]'); return [li.querySelector('.mm-d-knapp').getAttribute('aria-expanded'), li.querySelector('.mm-d-pakker').hidden, li.querySelectorAll('.mm-d-pakke').length]; });
    await ms.tap('#mm-dialog .mm-d-omr[data-omrade="integrasjoner"] .mm-d-knapp');
    const inn1 = await ms.evaluate(() => document.querySelector('#mm-dialog .mm-d-omr[data-omrade="integrasjoner"] .mm-d-pakker').hidden);
    sjekk('megameny mobil: området folder ut pakkene («Åpne området» og pakkene) og inn igjen', ut1[0] === 'true' && !ut1[1] && ut1[2] === 4 && inn1, JSON.stringify([ut1, inn1]));
    // Filter: treff i pakkenavn folder ut området og viser bare pakkene som passer
    await ms.fill('#mm-filter', 'sykefravær');
    await ms.waitForTimeout(50);
    const fl = await ms.evaluate(() => ({ omr: [...document.querySelectorAll('#mm-dialog .mm-d-omr:not([hidden])')].map((x) => x.dataset.omrade), pakker: [...document.querySelectorAll('#mm-dialog .mm-d-omr[data-omrade="personale"] li[data-sok]:not([hidden]) .navn')].map((x) => x.textContent), status: document.querySelector('#mm-d-status').textContent }));
    sjekk('megameny mobil: filteret finner også pakker (Sykefravær i Personale), folder ut området og viser bare pakkene som passer', fl.omr.includes('personale') && fl.pakker.length === 2 && fl.pakker.every((x) => /Sykefravær/i.test(x)) && /passer/.test(fl.status), JSON.stringify(fl));
    await ms.fill('#mm-filter', 'qqqzzz');
    await ms.waitForTimeout(50);
    const tom = await ms.evaluate(() => ({ synlig: !document.querySelector('#mm-d-tom').hidden, tekst: document.querySelector('#mm-d-tom').textContent, grupper: document.querySelectorAll('#mm-dialog .mm-d-gruppe:not([hidden])').length }));
    sjekk('megameny mobil: uten treff vises en melding, og gruppene skjules', tom.synlig && /Ingen områder eller pakker passer med «qqqzzz»/.test(tom.tekst) && tom.grupper === 0, JSON.stringify(tom));
    await ms.fill('#mm-filter', '');
    await ms.waitForTimeout(50);
    // Brikkene hopper til gruppen og flytter fokus til overskriften
    await ms.tap('#mm-dialog .mm-brikke[data-hopp="mm-dg-3"]');
    await ms.waitForTimeout(150);
    const hopp = await ms.evaluate(() => { const h = document.querySelector('#mm-dg-3 .mm-d-gtittel'), rull = document.querySelector('#mm-d-rull').getBoundingClientRect(); return { fokus: document.activeElement === h, topp: Math.round(h.getBoundingClientRect().top - rull.top), aktiv: document.querySelector('#mm-dialog .mm-brikke.aktiv').textContent }; });
    sjekk('megameny mobil: brikken «Privatpersoner» hopper til gruppen og gir fokus til overskriften', hopp.fokus && hopp.topp < 40 && hopp.aktiv === 'Privatpersoner', JSON.stringify(hopp));
    // Fokusfelle: Tab fra siste og Shift+Tab fra første går rundt i dialogen
    const felle = await ms.evaluate(() => {
      const d = document.querySelector('#mm-dialog');
      const f = [...d.querySelectorAll('a[href], button, input')].filter((e) => e.getClientRects().length && !e.closest('[hidden]'));
      return f.length;
    });
    await ms.evaluate(() => { const d = document.querySelector('#mm-dialog'); const f = [...d.querySelectorAll('a[href], button, input')].filter((e) => e.getClientRects().length && !e.closest('[hidden]')); f[f.length - 1].focus(); });
    await ms.keyboard.press('Tab');
    const rundt1 = await ms.evaluate(() => document.activeElement.matches('#mm-dialog [data-mm-lukk]'));
    await ms.keyboard.press('Shift+Tab');
    const rundt2 = await ms.evaluate(() => document.querySelector('#mm-dialog').contains(document.activeElement) && !document.activeElement.matches('[data-mm-lukk]'));
    sjekk('megameny mobil: fokusfellen – Tab fra siste går til «Lukk», Shift+Tab fra «Lukk» til siste', felle > 10 && rundt1 && rundt2, JSON.stringify([felle, rundt1, rundt2]));
    await ms.keyboard.press('Escape');
    const lukket = await ms.evaluate(() => ({ skjult: document.querySelector('#mm-dialog').hidden, fokus: document.activeElement === document.querySelector('#mm-knapp'), inert: [...document.body.children].some((e) => e.inert), laas: document.documentElement.classList.contains('mm-laas') }));
    sjekk('megameny mobil: Esc lukker dialogen, fokus går til knappen, siden er ikke lenger inert eller låst', lukket.skjult && lukket.fokus && !lukket.inert && !lukket.laas, JSON.stringify(lukket));
    await ms.tap('#mm-knapp');
    await ms.waitForSelector('#mm-dialog:not([hidden])');
    await ms.tap('#mm-dialog .mm-d-pakke[href="/pakke/sykefravaer"]');
    await ms.waitForFunction(() => adr() === '#/pakke/sykefravaer' && document.querySelector('#mm-dialog').hidden && !document.querySelector('#innhold[aria-busy]'), null, { timeout: 5000 }).catch(() => {});
    sjekk('megameny mobil: en pakke i dialogen åpner pakken og lukker dialogen', await ms.evaluate(() => document.querySelector('#mm-dialog').hidden && !document.documentElement.classList.contains('mm-laas')));
    await ms.tap('#mm-knapp');
    await ms.waitForSelector('#mm-dialog:not([hidden])');
    await ms.tap('#mm-dialog [data-mm-lukk]');
    sjekk('megameny mobil: «Lukk» lukker dialogen og gir fokus til knappen', await ms.evaluate(() => document.querySelector('#mm-dialog').hidden && document.activeElement === document.querySelector('#mm-knapp')));
    await mk.close();
  }
  // ---------- detaljkortet for tjenesten: «Sentrale | Alle», ikoner med forklaringsboble, tett «Gis også av», «Ekstra tilgjengelig visning» ----------
  // Bryteren huskes og gjelder alle tjenester; «Sentrale» er standard og viser ikke org.nr., id eller «Hva tilgangen gir».
  // Ikonene for hvordan tilgangen gis står på faste plasser, rett på bakgrunnen; det som ikke gjelder, er grått med skråstrek.
  // Boblen (#boble, felles for hele siden) vises ved hover og fokus og lukkes med Esc (WCAG 1.4.13). «?» finnes bare i
  // «Ekstra tilgjengelig visning».
  console.log('Detaljkortet for tjenesten');
  {
    const KORT = '#/pakke/a-ordning/ske-arbeidsgiverkontroll';
    const kk = await nettleser.newContext({ viewport: { width: 1440, height: 1000 } });
    await kompakt(kk); // ikonrekken øverst i kortet vises i kompakt visning
    const ks = await kk.newPage();
    ks.on('pageerror', (e) => konsoll.push('detaljkort: ' + e.message));
    const ventKort = (hash) => ks.waitForFunction((h) => adr() === h && document.querySelector('#hoyre .k-inn .k-bryter') && !document.querySelector('#hoyre .k-inn[aria-busy]'), hash, { timeout: 20000 });
    await ks.goto(BASIS + '/' + KORT);
    await ventKort(KORT);
    await rolig(ks);
    const kortet = () => ks.evaluate(() => {
      const inn = document.querySelector('#hoyre .k-inn');
      const typ = (el) => ((el && el.className.match(/k-(er|privatperson|vergemal|delegeres|enkelt|ingen)\b/)) || [])[1] || null;
      const farge = (v) => { const e = document.createElement('i'); e.style.color = v; document.body.append(e); const x = getComputedStyle(e).color; e.remove(); return x; };
      const alle = [...inn.querySelectorAll('.k-gis-rekke > .k-merke')], merker = alle;
      const hl = inn.querySelector('.k-gir .k-hl');
      return {
        bryter: [...inn.querySelectorAll('.panel > .k-bryter button')].map((b) => b.textContent + ':' + b.getAttribute('aria-pressed')).join(','),
        gruppe: inn.querySelector('.k-bryter').getAttribute('role') + '|' + inn.querySelector('.k-bryter').getAttribute('aria-label'),
        hoyreIBoksen: (() => { const e = inn.querySelector('.panel').getBoundingClientRect(), b = inn.querySelector('.k-bryter').getBoundingClientRect(); return e.right - b.right > 0 && e.right - b.right <= 32 && b.top > e.top && b.top - e.top <= 32; })(),
        status: (inn.querySelector('.k-topp .k-status') || {}).textContent || '', statusOver: inn.querySelector('.k-topp').getBoundingClientRect().bottom <= inn.querySelector('.panel-tittel').getBoundingClientRect().top,
        plasser: alle.map(typ), ikoner: merker.map(typ), navn: merker.map((m) => [m.getAttribute('role'), m.getAttribute('aria-label'), m.dataset.boble]),
        ikke: /gjelder ikke/i.test(inn.textContent), hand: /M4 13\.5l2 1h5l3\.5/.test(inn.innerHTML), globus: !!inn.querySelector('svg:not(.kloss) ellipse'),
        eFarge: merker.filter((m) => m.querySelector('.e-svg')).every((m) => getComputedStyle(m.querySelector('.e-svg')).color === farge('var(--ok)')),
        farger: [...new Set(merker.map((m) => getComputedStyle(m).color + '/' + getComputedStyle(m).backgroundColor))], aksent: farge('var(--accentInk)') + '/' + 'rgba(0, 0, 0, 0)',
        tittel: (inn.querySelector('h2.panel-tittel') || {}).textContent, klamp: inn.querySelector('.panel-beskrivelse') ? getComputedStyle(inn.querySelector('.panel-beskrivelse')).webkitLineClamp : null,
        eier: inn.querySelector('.k-eier a') ? [inn.querySelector('.k-eier a').textContent, adr(inn.querySelector('.k-eier a').getAttribute('href'))] : null,
        gf: inn.querySelector('.k-eier .k-gf') ? [inn.querySelector('.k-gf').getAttribute('aria-label'), [...inn.querySelectorAll('.k-gf .k-gf-en')].map((e) => e.dataset.gf).join(','),
          inn.querySelector('.k-gf').getBoundingClientRect().top < inn.querySelector('.k-eier a').getBoundingClientRect().bottom] : null,
        panel: inn.querySelector('.panel').innerText,
        gir: inn.querySelector('.k-gir') ? inn.querySelector('.k-gir > span:last-child').textContent : null, girBoble: hl ? hl.dataset.boble : null, girHl: hl ? [...hl.querySelectorAll('.k-hl-en')].map((e) => e.dataset.hl) : [],
        girBoks: hl ? [hl, ...hl.querySelectorAll('*')].every((e) => { const c = getComputedStyle(e); return c.backgroundColor === 'rgba(0, 0, 0, 0)' && parseFloat(c.borderTopWidth) === 0; }) : false,
        kart: !!inn.querySelector('.panel .til-kart a.kart-lenke'), egenskaper: !!inn.querySelector('dl.egenskaper'), alleData: !!inn.querySelector('.alle-data'),
        enkLinje: !!inn.querySelector('.enkeltvis-linje'), avvik: inn.querySelector('.k-avvik') ? inn.querySelector('.k-avvik').textContent : null,
        rader: [...inn.querySelectorAll('.k-ogsa li.k-li')].map((li) => ({ skjult: li.hidden || !li.getClientRects().length, type: typ(li.querySelector(':scope > .k-merke')), navn: li.querySelector('.k-navn').textContent,
          hl: li.querySelector('.k-hl').getAttribute('aria-label'), hlTittel: li.querySelector('.k-hl').dataset.boble, hvor: li.querySelector('.hvor').textContent, h: Math.round(li.getBoundingClientRect().height),
          lenke: adr(li.querySelector('a').getAttribute('href')), hlBoks: [...li.querySelectorAll('.k-hl, .k-hl *')].every((e) => getComputedStyle(e).backgroundColor === 'rgba(0, 0, 0, 0)') })),
        overskrifter: [...inn.querySelectorAll('.k-ogsa h4')].map((x) => x.textContent),
        visAlle: inn.querySelector('.k-flere button') ? [inn.querySelector('.k-flere button').textContent, inn.querySelector('.k-flere button').getAttribute('aria-expanded')] : null,
        rest: inn.querySelector('.k-rest') ? inn.querySelector('.k-rest').textContent : null,
        lagret: localStorage.getItem('navigator-kort'),
      };
    });
    const s = await kortet();
    sjekk('detaljkort: bryteren «Sentrale | Alle» øverst til høyre i boksen (gruppe med aria-pressed), «Sentrale» som standard', s.bryter === 'Sentrale data:true,Alle data:false' && /^group\|/.test(s.gruppe) && s.hoyreIBoksen, JSON.stringify([s.bryter, s.gruppe, s.hoyreIBoksen]));
    sjekk('detaljkort: status i en pille over tittelen («Fullført», med «Status:» for skjermlesere), ingen avviksvarsel', s.status === 'Status: Fullført' && s.statusOver && s.avvik === null, JSON.stringify([s.status, s.avvik]));
    sjekk('detaljkort: ikonene for Arbeidsgiverkontroll er ID-kort, person og «E», i fast rekkefølge (ikke hånd)', s.ikoner.join(',') === 'er,privatperson,enkelt'
      && s.plasser.join(',') === 'er,privatperson,enkelt' && !s.hand && !s.globus, JSON.stringify([s.plasser, s.ikoner, s.hand, s.globus]));
    sjekk('detaljkort: det som ikke gjelder for tjenesten, står ikke i kortet', !s.ikke);
    sjekk('detaljkort: hvert ikon er et bilde med samme tekst som tilgjengelig navn og i boblen', s.navn.every(([r, a, t]) => r === 'img' && a && a === t), JSON.stringify(s.navn));
    sjekk('detaljkort: ikonene har samme farge (accentInk) rett på bakgrunnen, uten flate, og «E» har sin egen (--ok)', s.eFarge && s.farger.length === 1 && s.farger[0] === s.aksent, JSON.stringify([s.farger, s.aksent]));
    sjekk('detaljkort: tittel og beskrivelsen kortet til tre linjer', s.tittel === 'Arbeidsgiverkontroll' && s.klamp === '3', JSON.stringify([s.tittel, s.klamp]));
    sjekk('detaljkort: tjenesteeieren som lenke, med «Gjelder for» som ikoner til høyre på samme linje', s.eier && s.eier[0] === 'Skatteetaten' && s.eier[1] === '#/eier/skatteetaten'
      && s.gf && s.gf[0] === 'Gjelder for virksomhet og privatperson' && s.gf[1] === 'virksomhet,person' && s.gf[2], JSON.stringify([s.eier, s.gf]));
    sjekk('detaljkort: ingen org.nr., kode, id eller «Hva tilgangen gir» i «Sentrale»', !/974\s?761\s?076|Org\.nr|Kode skd|ske-arbeidsgiverkontroll|Hva tilgangen gir|Med rettighetene/.test(s.panel), s.panel.slice(0, 300));
    sjekk('detaljkort: én setning om hva pakken gir, med øye og blyant rett på bakgrunnen (ingen boks eller kant)', s.gir === 'A-ordningen gir deg rett til å lese og skrive.' && s.girBoble === 'Du kan lese og skrive.' && s.girHl.join(',') === 'read,write' && s.girBoks, JSON.stringify([s.gir, s.girBoble, s.girHl, s.girBoks]));
    sjekk('detaljkort: «Vis som figur», og ingen egenskapstabell, «Alle data» eller boksen «Kan delegeres enkeltvis» i «Sentrale»', s.kart && !s.egenskaper && !s.alleData && !s.enkLinje, JSON.stringify([s.kart, s.egenskaper, s.alleData, s.enkLinje]));
    const pk = s.rader.filter((r) => r.lenke.startsWith('#/pakke/')), rl = s.rader.filter((r) => r.lenke.startsWith('#/rolle/'));
    sjekk('detaljkort: «Gis også av» som tett liste: de tre første pakkene, så «Vis alle 6», roller under egen overskrift', pk.length === 6 && pk.slice(0, 3).every((r) => !r.skjult) && pk.slice(3).every((r) => r.skjult)
      && s.visAlle && s.visAlle[0] === 'Vis alle 6' && s.visAlle[1] === 'false' && s.overskrifter.join('|') === 'Tilgangspakker|Roller' && rl.length === 1 && !rl[0].skjult, JSON.stringify([pk.map((r) => r.skjult), s.visAlle, s.overskrifter]));
    const rev = pk.find((r) => r.navn === 'Ansvarlig revisor'), arb = pk.find((r) => r.navn === 'Arbeidsliv');
    sjekk('detaljkort: hver linje har typeikon, navn, handlingsikoner uten bakgrunn («X gir rett til å lese og skrive.») og fullmaktsområdet til høyre, høyst 44 px høy',
      rev && rev.type === 'er' && arb && arb.type === 'privatperson' && rev.hl === 'Ansvarlig revisor gir rett til å lese og skrive.' && rev.hlTittel === rev.hl && rev.hvor === 'Fullmakter for revisor'
      && s.rader.filter((r) => !r.skjult).every((r) => r.h <= 44 && r.hlBoks) && rl[0].type === 'er' && rl[0].hvor === 'Enhetsregisteret', JSON.stringify([rev, arb && arb.type, rl[0]]));
    const niva = await ks.evaluate(async () => {
      const les = (e) => ({ dt: [...e.querySelectorAll('dt')].map((x) => x.textContent), dd: [...e.querySelectorAll('dd')].map((x) => [...x.children].map((y) => y.textContent).join(' | ')) });
      const k = document.querySelector('#hoyre .k-niva'), q = k.querySelector('.k-sp');
      return { ...les(k), navn: q.getAttribute('aria-label'), synlig: q.checkVisibility(), hjelp: document.getElementById(q.getAttribute('aria-describedby')).children.length, eier: !!k.querySelector('.k-niva-eier') };
    });
    sjekk('sikkerhetsnivå: nivå 3 for personer, systembrukere kan brukes, «?» som forklarer nivåene, og tjenesteeierens nivå bare i «Alle data»', niva.dt.join() === 'Personer,Systembrukere'
      && niva.dd[0] === 'Nivå 3 | MinID, BankID, Buypass eller Commfides' && niva.dd[1] === 'Kan brukes med riktig tilgang' && niva.navn === 'Hva betyr sikkerhetsnivåene?' && niva.synlig && niva.hjelp === 6 && !niva.eier, JSON.stringify(niva));
    sjekk('detaljkort: nederst «N opplysninger til: versjon, datoer, kontaktpunkter …» med «Vis alle»', /^\d+ opplysninger til: versjon, datoer, kontaktpunkter, brukertyper.*Vis alle$/.test(s.rest || ''), s.rest);
    await ks.click('.k-flere button');
    const etterVisAlle = await ks.evaluate(() => ({ synlige: [...document.querySelectorAll('#hoyre .k-ogsa li.k-li')].filter((li) => !li.hidden).length, knapp: document.querySelector('.k-flere button').getAttribute('aria-expanded'),
      fokus: document.activeElement.closest('li') === [...document.querySelectorAll('#hoyre .k-ogsa li.k-li')][3] }));
    sjekk('detaljkort: «Vis alle 6» viser alle linjene (aria-expanded) og flytter fokus til den første nye', etterVisAlle.synlige === 7 && etterVisAlle.knapp === 'true' && etterVisAlle.fokus, JSON.stringify(etterVisAlle));
    // boblen: hvert ikon ved hover, hele rekken ved tastaturfokus (én linje per ikon), Esc lukker (WCAG 1.4.13); ingen «?» i vanlig visning
    const boble = () => ks.evaluate(() => { const b = document.querySelector('#boble'); if (!b || b.hidden) return null;
      const linjer = [...b.querySelectorAll('.boble-linje, .k-tr')];
      return { linjer: linjer.map((l) => (l.querySelector(':scope > span:last-child') || l).textContent.trim()), hoyder: linjer.map((l) => Math.round(l.getBoundingClientRect().height)), r: b.getBoundingClientRect().toJSON(),
        fokus: document.activeElement.className, aktiv: document.activeElement.getAttribute('aria-describedby') }; });
    const hoverBoble = async (sel) => { await ks.mouse.move(5, 5); await ks.waitForFunction(() => { const b = document.querySelector('#boble'); return !b || b.hidden; }); await ks.hover(sel); await ks.waitForTimeout(260); return boble(); };
    const b0 = await ks.evaluate(() => ({ sp: getComputedStyle(document.querySelector('#hoyre .k-sp')).display, antall: document.querySelectorAll('.boble').length, tips: document.querySelectorAll('[role="tooltip"]').length,
      rekke: (() => { const r = document.querySelector('#hoyre .k-gis-rekke'); return [r.getAttribute('role'), r.getAttribute('tabindex'), r.getAttribute('aria-label'), document.getElementById(r.getAttribute('aria-describedby')).textContent.trim()]; })() }));
    sjekk('detaljkort: ingen «?»-knapp i vanlig visning; ikonrekken er en fokuserbar gruppe med navn og forklaringen som beskrivelse', b0.sp === 'none' && b0.rekke[0] === 'group' && b0.rekke[1] === '0' && b0.rekke[2] === 'Slik gis tilgangen' && /Følger av roller i Enhetsregisteret\./.test(b0.rekke[3]), JSON.stringify(b0));
    const hv = {};
    for (const k of ['er', 'privatperson', 'enkelt']) hv[k] = (await hoverBoble(`#hoyre .k-gis-rekke .k-${k}`) || {}).linjer;
    sjekk('detaljkort: hover på hvert ikon gir én kort linje', JSON.stringify(hv) === JSON.stringify({ er: ['Følger av roller i Enhetsregisteret.'], privatperson: ['Følger av at du er privatperson.'], enkelt: ['Kan delegeres som enkelttilgang.'] }), JSON.stringify(hv));
    const t1 = await hoverBoble('#hoyre .k-status');
    sjekk('statuspillen: boblen har forklaringen, koden i Altinn og kilden, hver på én linje', t1 && JSON.stringify(t1.linjer) === JSON.stringify(['Tjenesteeier har oppgitt at tjenesten er ferdig utviklet.', 'Kode i Altinn: Completed', 'Kilde: Navn fra Altinn Studio; forklaring fra CPSV-AP-NO.'])
      && t1.hoyder.every((x) => x <= 24), JSON.stringify(t1));
    await ks.mouse.move(t1.r.left + 20, t1.r.top + 12, { steps: 6 });
    await ks.waitForTimeout(400);
    const t2 = await boble();
    await ks.keyboard.press('Escape');
    const t3 = await boble();
    sjekk('forklaringsboblen: blir stående når pekeren flyttes over den, og Esc lukker den', t2 && !t3, JSON.stringify([t2, t3]));
    await ks.mouse.move(5, 5);
    await ks.focus('#hoyre .k-bryter button[data-kort="alle"]');
    await ks.keyboard.press('Tab');
    const p1 = await boble();
    await ks.keyboard.press('Escape');
    const p2 = await boble(), p2f = await ks.evaluate(() => document.activeElement.className);
    await ks.keyboard.press('Enter');
    const p3 = await boble();
    await ks.keyboard.press('Enter');
    const p4 = await boble();
    sjekk('statuspillen: en knapp som viser boblen ved tastaturfokus; Esc lukker uten å flytte fokus, og hvert Enter slår den av og på', p1 && /k-status/.test(p1.fokus) && p1.aktiv && !p2 && /k-status/.test(p2f) && p3 && !p4, JSON.stringify([p1, p2, p2f, !!p3, !!p4]));
    await ks.keyboard.press('Tab');
    const t4 = await boble();
    sjekk('detaljkort: tastaturfokus på ikonrekken viser hele forklaringen: én linje per ikon og «Lese og skrive.», uten «Gis også av» eller råd om innstillinger',
      t4 && t4.linjer.join('|') === 'Følger av roller i Enhetsregisteret.|Følger av at du er privatperson.|Kan delegeres som enkelttilgang.|Lese og skrive.' && t4.hoyder.every((x) => x <= 34) && /k-gis-rekke/.test(t4.fokus), JSON.stringify(t4));
    await ks.keyboard.press('Escape');
    const t5 = await boble();
    await ks.keyboard.press('Tab');
    await ks.keyboard.press('Shift+Tab');
    const t6 = await boble();
    sjekk('detaljkort: Esc lukker forklaringen uten å flytte fokus, og den vises igjen ved nytt fokus', !t5 && t6 && /k-gis-rekke/.test(t6.fokus), JSON.stringify([!!t5, !!t6]));
    await ks.keyboard.press('Escape');
    // handlingsikonene: én boble for hele rekken, også mens pekeren går mellom ikonene
    await ks.mouse.move(5, 5);
    const rk = await ks.evaluate(() => { const r = document.querySelector('#hoyre .k-gir .k-hl'), en = [...r.querySelectorAll('.k-hl-en')].map((e) => e.getBoundingClientRect()); const b = r.getBoundingClientRect();
      return { y: b.top + b.height / 2, fra: en[0].left + 1, til: en.at(-1).right - 1, mellom: (en[0].right + en[1].left) / 2, dekker: b.left <= en[0].left && b.right >= en.at(-1).right }; });
    const sett = [];
    for (const x of [rk.fra, rk.mellom, rk.til]) { await ks.mouse.move(x, rk.y); await ks.waitForTimeout(350); sett.push(((await boble()) || {}).linjer); }
    sjekk('handlingsikonene i detaljkortet: boblen gjelder hele rekken og står mens pekeren går fra første til siste ikon', rk.dekker && sett.every((x) => x && x.join() === 'Du kan lese og skrive.'), JSON.stringify([rk, sett]));
    const og = await hoverBoble('#hoyre .k-ogsa li.k-li .k-hl');
    const ogType = await hoverBoble('#hoyre .k-ogsa li.k-li .k-merke');
    await ks.mouse.move(5, 5); await ks.waitForTimeout(350);
    await ks.focus('#hoyre .k-gir .k-hl'); await ks.keyboard.press('Tab'); await ks.keyboard.press('Tab');
    const ogF = await boble();
    sjekk('«Gis også av»: boblen sier hva pakken gir og hvordan den gis, ved hover og ved tastaturfokus på raden (ingen fokuserbare ikoner i lenkene)', og && og.linjer.join() === 'Ansvarlig revisor gir rett til å lese og skrive.' && ogType && ogType.linjer.join() === 'Følger av roller i Enhetsregisteret.'
      && ogF && ogF.linjer.join('|') === 'Følger av roller i Enhetsregisteret.|Ansvarlig revisor gir rett til å lese og skrive.' && await ks.evaluate(() => !document.querySelector('a [tabindex], button [tabindex]')), JSON.stringify([og, ogType, ogF]));
    await ks.keyboard.press('Escape');
    // bryteren: «Alle» viser alt (dagens innhold), huskes og gjelder alle tjenester, også etter omlasting
    await ks.focus('#hoyre .k-bryter button[data-kort="alle"]');
    await ks.keyboard.press('Enter');
    await ks.waitForSelector('#hoyre .k-inn.k-alle dl.egenskaper');
    await ks.waitForSelector('#hoyre .k-inn.k-alle .alle-data .tre');
    const a1 = await kortet();
    const a1fokus = await ks.evaluate(() => document.activeElement.matches('#hoyre .k-bryter button[data-kort="alle"][aria-pressed="true"]'));
    sjekk('detaljkort: Enter på «Alle» viser alle felt (id, org.nr., «Hva tilgangen gir», kontaktpunkter, datoer) og «Alle data», og fokus blir på knappen',
      a1.bryter === 'Sentrale data:false,Alle data:true' && a1.egenskaper && a1.alleData && !a1.enkLinje && /Org\.nr\. 974\u00a0761\u00a0076/.test(a1.panel) && /ske-arbeidsgiverkontroll/.test(a1.panel) && /Hva tilgangen gir/.test(a1.panel)
      && /Kontaktpunkter/.test(a1.panel) && /Opprettet/.test(a1.panel) && a1.rest === null && a1fokus && a1.lagret === 'alle', JSON.stringify([a1.bryter, a1.egenskaper, a1.alleData, a1.enkLinje, a1.lagret, a1fokus]));
    sjekk('detaljkort: «Alle» har de sentrale opplysningene øverst (status, ikoner, tittel, setningen) og hele «Gis også av»', a1.status === 'Status: Fullført' && a1.ikoner.join(',') === 'er,privatperson,enkelt'
      && a1.gir === 'A-ordningen gir deg rett til å lese og skrive.' && a1.rader.length === 7 && a1.rader.every((r) => !r.skjult) && !a1.visAlle, JSON.stringify([a1.status, a1.rader.length, a1.visAlle]));
    await ks.evaluate(() => { location.hash = '#/pakke/a-ordning/ske-innrapportering-amelding'; });
    await ventKort('#/pakke/a-ordning/ske-innrapportering-amelding');
    await ks.waitForSelector('#hoyre .k-inn.k-alle .alle-data .tre');
    const a2 = await kortet();
    await ks.reload();
    await ventKort('#/pakke/a-ordning/ske-innrapportering-amelding');
    await ks.waitForSelector('#hoyre .k-inn.k-alle .alle-data .tre');
    const a3 = await kortet();
    sjekk('detaljkort: valget «Alle» gjelder også neste tjeneste og huskes etter omlasting', a2.bryter === 'Sentrale data:false,Alle data:true' && a3.bryter === 'Sentrale data:false,Alle data:true' && a3.egenskaper, JSON.stringify([a2.bryter, a3.bryter]));
    await ks.click('#hoyre .k-bryter button[data-kort="sentrale"]');
    await ks.waitForSelector('#hoyre .k-inn.k-sentrale');
    const a4 = await kortet();
    sjekk('detaljkort: «Sentrale» igjen skjuler feltene og lagres', a4.bryter === 'Sentrale data:true,Alle data:false' && !a4.egenskaper && !a4.alleData && a4.lagret === 'sentrale', JSON.stringify([a4.bryter, a4.lagret]));
    await ks.click('#hoyre .k-rest button');
    await ks.waitForSelector('#hoyre .k-inn.k-alle dl.egenskaper');
    sjekk('detaljkort: «Vis alle» nederst bytter til «Alle»', await ks.evaluate(() => localStorage.getItem('navigator-kort') === 'alle' && document.activeElement.matches('#hoyre .k-bryter button[data-kort="alle"]')));
    await ks.click('#hoyre .k-bryter button[data-kort="sentrale"]');
    await ks.waitForSelector('#hoyre .k-inn.k-sentrale');
    // Innstillinger: «Ekstra tilgjengelig visning» (av som standard, huskes, på Om-siden); «Vis alle data» er borte
    await ks.evaluate((h) => { location.hash = h; }, KORT);
    await ventKort(KORT);
    await ks.click('#innst-knapp');
    await ks.waitForSelector('#innst-panel:not([hidden])');
    const inn0 = await ks.evaluate(() => ({ gammel: !!document.querySelector('#alle-data-bryter') || /Vis alle data/.test(document.querySelector('#innst-panel').textContent),
      ny: document.querySelector('#tilgjengelig-bryter') ? [document.querySelector('#tilgjengelig-bryter').checked, document.querySelector('#tilgjengelig-bryter').getAttribute('role'), document.querySelector('#tilgjengelig-bryter').closest('label').textContent] : null }));
    sjekk('Innstillinger: «Ekstra tilgjengelig visning» er en egen bryter, av som standard', !inn0.gammel && inn0.ny && inn0.ny[0] === false && inn0.ny[1] === 'switch' && /Ekstra tilgjengelig visning/.test(inn0.ny[2]), JSON.stringify(inn0));
    await ks.click('label:has(#tilgjengelig-bryter) .bryter-spor');
    await ks.keyboard.press('Escape');
    const tekstPaa = () => ks.evaluate(() => {
      const synlig = (e) => !!e && e.getBoundingClientRect().width > 2 && getComputedStyle(e).clipPath === 'none';
      const ovre = [...document.querySelectorAll('#hoyre .k-gis-rekke > .k-merke .k-tekst')], rad = document.querySelector('#hoyre .k-ogsa li.k-li .k-merke .k-tekst'), hl = document.querySelector('#hoyre .k-ogsa .k-hl .k-tekst');
      return { klasse: document.documentElement.classList.contains('ekstra-tilgj'), sp: getComputedStyle(document.querySelector('#hoyre .k-sp')).display !== 'none', ovre: ovre.map((e) => synlig(e) && e.textContent), rad: synlig(rad) && rad.textContent, hl: synlig(hl) && hl.textContent,
        navn: [...document.querySelectorAll('#hoyre .k-gis-rekke > .k-merke')].map((m) => m.getAttribute('aria-label')), lagret: localStorage.getItem('navigator-tilgjengelig'),
        rull: document.querySelector('#hoyre .k-inn').scrollWidth <= document.querySelector('#hoyre .k-inn').clientWidth + 1 };
    });
    const v1 = await tekstPaa();
    sjekk('«Ekstra tilgjengelig visning»: «?» og tekst ved ikonene øverst og i «Gis også av», med samme navn for skjermlesere, og valget lagres',
      v1.klasse && v1.sp && v1.ovre.join('|') === 'Enhetsregisteret|Privatperson|Enkelttilgang' && v1.rad === 'Enhetsregisteret' && v1.hl === 'Les'
      && v1.navn.join('|') === 'Følger av roller i Enhetsregisteret.|Følger av at du er privatperson.|Kan delegeres som enkelttilgang.' && v1.lagret === '1' && v1.rull, JSON.stringify(v1));
    const spH = await hoverBoble('#hoyre .k-sp');
    await ks.keyboard.press('Escape'); await ks.mouse.move(5, 5);
    await ks.focus('#hoyre .k-gis-rekke'); await ks.keyboard.press('Tab');
    const e0 = await boble();
    await ks.keyboard.press('Escape'); const e1 = await boble();
    await ks.keyboard.press('Enter'); const e2 = await boble();
    await ks.keyboard.press('Enter'); const e3 = await boble();
    sjekk('«Ekstra tilgjengelig visning»: «?» viser hele forklaringen ved hover og fokus, Esc skjuler, og Enter slår den av og på', spH && spH.linjer.length === 4 && e0 && /k-sp/.test(e0.fokus) && !e1 && e2 && !e3, JSON.stringify([spH, !!e0, !!e1, !!e2, !!e3]));
    await ks.reload();
    await ventKort(KORT);
    const v2 = await tekstPaa();
    sjekk('«Ekstra tilgjengelig visning»: huskes etter omlasting', v2.klasse && v2.rad === 'Enhetsregisteret', JSON.stringify(v2));
    await ks.evaluate(() => { location.hash = '#/om'; });
    await ks.waitForSelector('#om-personvern, #innhold .om');
    const omN = await ks.evaluate(() => document.querySelector('#innhold').textContent);
    sjekk('Om-siden: nøklene navigator-kort og navigator-tilgjengelig er på listen, navigator-alle-data og navigator-ikon-tekst er ikke', omN.includes('navigator-kort') && omN.includes('navigator-tilgjengelig') && !omN.includes('navigator-ikon-tekst') && !omN.includes('navigator-alle-data'));
    await ks.evaluate(() => { localStorage.removeItem('navigator-tilgjengelig'); });
    // avvik: status som ikke er Fullført, ikke synlig i Altinn og tilgangsliste på vises som varsel i «Alle data», ikke i «Sentrale data»
    for (const [hash, monster, navn] of [['#/pakke/jordbruk/aks-prod', /«Trukket tilbake», ikke «Fullført» eller «Aktiv».*ikke synlig i Altinn/, 'trukket tilbake og ikke synlig'],
      ['#/pakke/maskinporten-scopes-nuf/altinn-support-dashboard-tt02', /«Under utvikling».*Tilgangsliste er på/, 'under utvikling og tilgangsliste']]) {
      await ks.goto(BASIS + '/' + hash);
      await ventKort(hash);
      const sentralt = await kortet();
      await ks.click('#hoyre .k-bryter button[data-kort="alle"]');
      await ks.waitForSelector('#hoyre .k-alle .k-avvik');
      const av = await kortet();
      const pille = await ks.evaluate(() => document.querySelector('#hoyre .k-status').className);
      sjekk(`detaljkort: avvik som varsel bare i «Alle data» (${navn})`, !sentralt.avvik && sentralt.bryter === 'Sentrale data:true,Alle data:false' && av.avvik && monster.test(av.avvik) && /avvik/.test(pille), JSON.stringify([av.avvik, pille]));
      if (BILDER && hash.includes('aks-prod')) await (await ks.$('#hoyre')).screenshot({ path: path.join(BILDER, '70-detaljkort-avvik.png') });
      await ks.click('#hoyre .k-bryter button[data-kort="sentrale"]');
      await ks.waitForSelector('#hoyre .k-sentrale');
    }
    // tjenestesiden: høyrekolonnen har bryteren og ikonene, uten tittel og beskrivelse på nytt
    await ks.evaluate(() => { location.hash = '#/tjeneste/ske-arbeidsgiverkontroll'; });
    await ventKort('#/tjeneste/ske-arbeidsgiverkontroll');
    const tj = await kortet();
    sjekk('detaljkort på tjenestesiden: bryter, status, ikoner og tjenesteeier, uten beskrivelsen på nytt', tj.bryter === 'Sentrale data:true,Alle data:false' && tj.ikoner.join(',') === 'er,privatperson,enkelt' && tj.eier && !tj.panel.includes('kontrollerer innkomne'), JSON.stringify([tj.bryter, tj.ikoner]));
    // pakker som verken følger av en rolle eller kan delegeres (Eksplisitt tjenestedelegering), gir ikke esken; Privatperson har kilde Folkeregisteret
    await ks.evaluate(() => { location.hash = '#/pakke/eksplisitt/app_fhi_fhi-innsyn-daar-skjema'; });
    await ventKort('#/pakke/eksplisitt/app_fhi_fhi-innsyn-daar-skjema');
    const ek = await kortet();
    const ekTips = await ks.evaluate(() => document.querySelector('#hoyre [id^="k-tips-"]').textContent);
    sjekk('detaljkort: Eksplisitt tjenestedelegering (kan ikke delegeres, gis bare av Hovedadministrator) gir ikke «må delegeres»', ek.ikoner.join(',') === 'er,privatperson' && !/må delegeres/.test(ekTips), JSON.stringify([ek.ikoner, ekTips.slice(0, 120)]));
    const pp = ek.rader.find((r) => r.navn === 'Privatperson');
    sjekk('detaljkort: rollen Privatperson står med kilde Folkeregisteret i «Gis også av»', pp && pp.type === 'privatperson' && pp.hvor === 'Folkeregisteret', JSON.stringify(pp));
    // Vergemål (skjold med person) vises bare når det gjelder. Pakkene og rollene for NUF har ID-kortet, som andre roller i Enhetsregisteret.
    const VG = '#/pakke/vergemal-bank-representasjon-dagligbank/app_nb_utbetaling-forsikringsoppgjor';
    await ks.evaluate((h) => { location.hash = h; }, VG);
    await ventKort(VG);
    const vg = await kortet();
    const vgM = await ks.evaluate(() => {
      const m = (k) => document.querySelector(`#hoyre .k-gis-rekke > .k-merke.k-${k}`);
      const svg = (k) => (m(k) ? m(k).querySelector('svg').innerHTML : null);
      // trykkflaten er minst 24 × 24 px (bredere når teksten fra «Ekstra tilgjengelig visning» står ved ikonet)
      return { str: ['vergemal', 'er'].map((k) => (m(k) && m(k).getBoundingClientRect().width >= 24 && Math.round(m(k).getBoundingClientRect().height) === 24 ? '24x24' : m(k) ? m(k).getBoundingClientRect().width + 'x' + m(k).getBoundingClientRect().height : null)),
        ulike: new Set(['vergemal', 'privatperson', 'er'].map(svg)).size === 3, tips: document.querySelector('#hoyre [id^="k-tips-"]').textContent };
    });
    sjekk('detaljkort: tjeneste i en vergemålspakke har vergemål (og ID-kortet for Tjenester NUF), med navn og boble, 24 px, i samme farge',
      vg.plasser.indexOf('vergemal') > vg.plasser.indexOf('er') && vg.ikoner.includes('vergemal') && vg.ikoner.includes('er') && !vg.globus && vg.navn.some(([r, n, t]) => r === 'img' && n === 'Følger av vergemål.' && t === n)
      && vgM.str.every((x) => x === '24x24') && vg.farger.length === 1 && vg.farger[0] === vg.aksent && vgM.ulike, JSON.stringify([vg.plasser, vg.ikoner, vg.navn, vgM.str, vg.farger, vgM.ulike]));
    sjekk('detaljkort: forklaringen har «Følger av vergemål.» når det gjelder, og nevner ikke vergemål der det ikke gjelder', /Følger av vergemål\./.test(vgM.tips) && !/NUF/.test(vgM.tips) && !/verge/.test(b0.rekke[3]), JSON.stringify([vgM.tips, b0.rekke[3]]));
    const vgF = vg.rader.find((r) => r.navn === 'Forsikringsselskap - Forvalte forsikringsavtaler'), vgN = vg.rader.find((r) => r.navn === 'Tjenester NUF');
    sjekk('detaljkort: «Gis også av» har vergemål-ikonet for vergemålspakker og ID-kortet for Tjenester NUF', vgF && vgF.type === 'vergemal' && vgN && vgN.type === 'er', JSON.stringify([vgF, vgN]));
    if (BILDER) await (await ks.$('#hoyre')).screenshot({ path: path.join(BILDER, '71-detaljkort-vergemal.png') });
    await ks.evaluate(() => { localStorage.setItem('navigator-tilgjengelig', '1'); });
    await ks.reload();
    await ventKort(VG);
    if (await ks.$('#hoyre .k-flere button')) await ks.click('#hoyre .k-flere button'); // alle linjene i «Gis også av»
    const vgT = await ks.evaluate(() => {
      const synlig = (e) => !!e && e.getBoundingClientRect().width > 2 && getComputedStyle(e).clipPath === 'none';
      const rad = (navn) => [...document.querySelectorAll('#hoyre .k-ogsa li.k-li')].find((li) => li.querySelector('.k-navn').textContent === navn);
      const tekst = (e) => (e && synlig(e) ? e.textContent : null);
      return { ovre: [...document.querySelectorAll('#hoyre .k-gis-rekke > .k-merke .k-tekst')].map(tekst), vg: tekst(rad('Forsikringsselskap - Forvalte forsikringsavtaler')?.querySelector('.k-merke .k-tekst')),
        nuf: tekst(rad('Tjenester NUF')?.querySelector('.k-merke .k-tekst')) };
    });
    await ks.evaluate(() => { localStorage.removeItem('navigator-tilgjengelig'); });
    await ks.reload();
    await ventKort(VG);
    sjekk('«Ekstra tilgjengelig visning»: «Vergemål» og «Enhetsregisteret» som tekst øverst og i «Gis også av»', vgT.ovre.includes('Vergemål') && vgT.ovre.includes('Enhetsregisteret') && vgT.vg === 'Vergemål' && vgT.nuf === 'Enhetsregisteret', JSON.stringify(vgT));
    // NUF-pakkene uten roller i Altinns metadata som heller ikke kan delegeres: ID-kortet, ikke esken
    const NU = '#/pakke/maskinporten-scopes-nuf/svv-maskinportenschemaid-81';
    await ks.evaluate((h) => { location.hash = h; }, NU);
    await ventKort(NU);
    const nu = await kortet();
    sjekk('detaljkort: Delegerbare Maskinporten scopes - NUF gir ID-kortet (ikke «må delegeres»)', nu.ikoner.includes('er') && !nu.ikoner.includes('delegeres') && !nu.plasser.includes('vergemal') && !nu.globus, JSON.stringify([nu.plasser, nu.ikoner]));
    // Status «Aktiv» er normal, som «Fullført»: vanlig grønn pille og ingen avviksvarsel
    const AK = '#/pakke/maskinporten-scopes/dfo-maskinportenschemaid-155';
    await ks.evaluate((h) => { location.hash = h; }, AK);
    await ventKort(AK);
    const ak = await kortet();
    const akPille = await ks.evaluate(() => { const k = document.querySelector('#hoyre .k-status'), p = k.querySelector('.k-status-pille'); return { klasse: k.className, farge: getComputedStyle(p).color + '/' + getComputedStyle(p).backgroundColor }; });
    await ks.evaluate((h) => { location.hash = h; }, KORT);
    await ventKort(KORT);
    const ferdigPille = await ks.evaluate(() => { const p = document.querySelector('#hoyre .k-status-pille'); return getComputedStyle(p).color + '/' + getComputedStyle(p).backgroundColor; });
    sjekk('detaljkort: status «Aktiv» vises som vanlig pille («Status: Aktiv», samme farge som «Fullført») uten avviksvarsel', ak.status === 'Status: Aktiv' && ak.avvik === null && akPille.klasse === 'k-status'
      && akPille.farge === ferdigPille, JSON.stringify([ak.status, ak.avvik, akPille, ferdigPille]));
    // pakke som bare lister tjenesten uten regel, teller ikke i ikonene øverst (ingen slike i dataene nå, så regelen tas ut av svarene)
    const utenRegel = async (rt) => { const sv = await rt.fetch(), j = await sv.json();
      if (j.gisAv) { j.gisAv.pakker.forEach((x) => { x.handlinger = []; }); j.gisAv.roller = j.gisAv.roller.filter((x) => x.gruppe !== 'er'); }
      (j.tilganger || []).filter((x) => x.tjeneste.id === 'app_dsb_farligstoff').forEach((x) => { x.handlinger = []; });
      return rt.fulfill({ response: sv, json: j }); };
    const URF = /\/api\/(tjeneste\/app_dsb_farligstoff|pakke\/sikkerhet-og-internkontroll)/;
    await ks.route(URF, utenRegel);
    await ks.evaluate(() => { location.hash = '#/pakke/sikkerhet-og-internkontroll/app_dsb_farligstoff'; });
    await ventKort('#/pakke/sikkerhet-og-internkontroll/app_dsb_farligstoff');
    const ur = await kortet();
    await ks.unroute(URF, utenRegel);
    sjekk('detaljkort: en pakke uten regel med handlinger gir ikke noe ikon øverst (kortet motsier ikke seg selv)', !ur.ikoner.includes('er') && /lister tjenesten, men det finnes ingen regel/.test(ur.gir || ''), JSON.stringify([ur.ikoner, ur.gir]));
    // «Les hele beskrivelsen» kommer tilbake når kortet blir smalere (zoom, mindre vindu), og går bort igjen når teksten får plass
    await ks.evaluate((h) => { location.hash = h; }, KORT);
    await ventKort(KORT);
    const les = () => ks.evaluate(() => { const p = document.querySelector('#hoyre .panel-beskrivelse'), k = document.querySelector('#hoyre .k-les'); return { skjult: k.hidden, kuttet: p.scrollHeight > p.clientHeight + 1 }; });
    // målingen skjer i en senere tegning (ResizeObserver), så vent litt på at knappen stemmer med teksten
    const stemmer = () => ks.waitForFunction(() => { const p = document.querySelector('#hoyre .panel-beskrivelse'), k = document.querySelector('#hoyre .k-les'); return k.hidden === !(p.scrollHeight > p.clientHeight + 1); }, null, { timeout: 3000 }).catch(() => {});
    await stemmer();
    const l0 = await les();
    await ks.setViewportSize({ width: 1024, height: 1000 });
    await ks.waitForTimeout(300);
    const l1 = await les();
    await ks.setViewportSize({ width: 1440, height: 1000 });
    await ks.waitForTimeout(300);
    const l2 = await les();
    sjekk('detaljkort: «Les hele beskrivelsen» vises alltid når beskrivelsen er kuttet, også etter at vinduet er gjort smalere', l0.skjult === !l0.kuttet && l1.kuttet && !l1.skjult && l2.skjult === !l2.kuttet, JSON.stringify([l0, l1, l2]));
    // Egen tekstavstand kan gi en linje til uten at avsnittet endrer høyde: beskrivelsen lages slik at den akkurat får plass på tre linjer
    await ks.evaluate(() => { const p = document.querySelector('#hoyre .panel-beskrivelse'); p.textContent = 'Kort'; while (p.scrollHeight <= p.clientHeight + 1) p.append(' ord'); p.textContent = p.textContent.slice(0, -4); });
    await stemmer();
    const foerAvst = await les();
    const avst = await ks.addStyleTag({ content: '*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}' });
    await ks.waitForTimeout(300);
    const medAvst = await les();
    await avst.evaluate((e) => e.remove());
    sjekk('WCAG 1.4.12: «Les hele beskrivelsen» kommer når teksten kuttes av egen tekstavstand', foerAvst.skjult && !foerAvst.kuttet && medAvst.kuttet && !medAvst.skjult, JSON.stringify([foerAvst, medAvst]));
    // ingen lyttere blir liggende når kortet byttes mens pekeren står over ikonene
    const cdp = await kk.newCDPSession(ks);
    const keydown = async () => { const { result } = await cdp.send('Runtime.evaluate', { expression: 'document' }); const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId }); return listeners.filter((l) => l.type === 'keydown').length; };
    const k0 = await keydown();
    for (const tid of ['ske-innrapportering-amelding', 'ske-arbeidsgiverkontroll', 'ske-innrapportering-amelding', 'ske-arbeidsgiverkontroll']) {
      await ks.hover('#hoyre .k-gis-rekke .k-er');
      await ks.evaluate((h) => { location.hash = h; }, '#/pakke/a-ordning/' + tid);
      await ventKort('#/pakke/a-ordning/' + tid);
    }
    const k1 = await keydown();
    await ks.hover('#hoyre .k-gis-rekke .k-er');
    await ks.keyboard.press('Escape');
    const kEsc = !!(await boble());
    sjekk('detaljkort: ingen keydown-lyttere blir liggende når kortet byttes med pekeren over ikonene, og Esc lukker fortsatt', k1 === k0 && !kEsc, JSON.stringify([k0, k1, kEsc]));
    await ks.mouse.move(5, 5);
    // «Alle»: hele navn og fullmaktsområde og tekst ved handlingsikonene i «Gis også av», som i det tidligere kortet
    await ks.click('#hoyre .k-bryter button[data-kort="alle"]');
    await ks.waitForSelector('#hoyre .k-inn.k-alle .alle-data .tre');
    const al = await ks.evaluate(() => {
      const li = [...document.querySelectorAll('#hoyre .k-ogsa li.k-li')];
      const synlig = (e) => !!e && e.getBoundingClientRect().width > 2 && getComputedStyle(e).clipPath === 'none';
      return { kuttet: li.filter((x) => [x.querySelector('.k-navn'), x.querySelector('.hvor')].some((e) => e.scrollWidth > e.clientWidth + 1 || getComputedStyle(e).textOverflow === 'ellipsis')).length,
        hl: li.map((x) => [...x.querySelectorAll('.k-hl .k-tekst')].filter(synlig).map((e) => e.textContent).join('+'))[0], type: synlig(li[0].querySelector('.k-merke .k-tekst')),
        farge: getComputedStyle(li[0].querySelector('.k-hl svg')).stroke === getComputedStyle(document.querySelector('#hoyre .k-gir .k-hl svg')).stroke };
    });
    sjekk('detaljkort «Alle»: «Gis også av» med hele navn og område (ingen «…»), tekst ved handlingene og typen, og samme farge på handlingsikonene som i setningen',
      al.kuttet === 0 && al.hl === 'Les+Skriv' && al.type && al.farge, JSON.stringify(al));
    // «Alle»: feiler hentingen av hele posten, kommer en feilmelding med «Prøv igjen» (ikke «Henter …» for alltid)
    await ks.click('#hoyre .k-bryter button[data-kort="sentrale"]');
    await ks.waitForSelector('#hoyre .k-inn.k-sentrale');
    await ks.evaluate(() => { location.hash = '#/pakke/a-ordning/ske-innrapportering-amelding'; });
    await ventKort('#/pakke/a-ordning/ske-innrapportering-amelding');
    const blokker = (r) => (/alle=1/.test(r.request().url()) ? r.abort() : r.continue());
    await ks.route('**/api/tjeneste/**', blokker);
    await ks.click('#hoyre .k-bryter button[data-kort="alle"]');
    await ks.waitForSelector('#hoyre .k-inn.k-alle .alle-data');
    const f1 = await ks.evaluate(() => ({ feil: (document.querySelector('#hoyre .ad-feil[role="alert"]') || {}).textContent || null, prov: !!document.querySelector('#hoyre .ad-prov'),
      henter: /Henter hele posten/.test(document.querySelector('#hoyre .alle-data').textContent), opptatt: !!document.querySelector('#hoyre .k-inn[aria-busy]') }));
    await ks.unroute('**/api/tjeneste/**', blokker);
    await ks.click('#hoyre .ad-prov');
    await ks.waitForSelector('#hoyre .k-inn.k-alle .alle-data .tre');
    sjekk('detaljkort «Alle»: feilet henting gir feilmelding (role=alert) med «Prøv igjen», og «Prøv igjen» henter hele posten', f1.feil && f1.prov && !f1.henter && !f1.opptatt, JSON.stringify(f1));
    await ks.click('#hoyre .k-bryter button[data-kort="sentrale"]');
    await ks.waitForSelector('#hoyre .k-inn.k-sentrale');
    // utskrift: boblen finnes ikke på papir, så ikonene får tekst ved siden av
    await ks.evaluate((h) => { location.hash = h; }, KORT);
    await ventKort(KORT);
    await ks.emulateMedia({ media: 'print' });
    const ut = await ks.evaluate(() => [...document.querySelectorAll('#hoyre .k-gis-rekke > .k-merke .k-tekst, #hoyre .k-ogsa .k-hl .k-tekst')].slice(0, 4).map((e) => e.getBoundingClientRect().width > 2 && getComputedStyle(e).clipPath === 'none'));
    await ks.emulateMedia({ media: 'screen' });
    sjekk('detaljkort (utskrift): ikonene får tekst ved siden av, siden boblen ikke finnes på papir', ut.length === 4 && ut.every(Boolean), JSON.stringify(ut));
    await kk.close();
    // gammel innstilling «Vis alle data» på: start med «Alle», og den gamle nøkkelen ryddes bort
    const gk = await nettleser.newContext({ viewport: { width: 1440, height: 1000 } });
    await gk.addInitScript(() => { try { if (!sessionStorage.getItem('g')) { localStorage.setItem('navigator-alle-data', '1'); sessionStorage.setItem('g', '1'); } } catch { /* */ } });
    const gs = await gk.newPage();
    await gs.goto(BASIS + '/' + KORT);
    await gs.waitForSelector('#hoyre .k-inn .k-bryter');
    const gm = await gs.evaluate(() => ({ trykket: document.querySelector('#hoyre .k-bryter [aria-pressed="true"]').textContent, ny: localStorage.getItem('navigator-kort'), gammel: localStorage.getItem('navigator-alle-data') }));
    sjekk('detaljkort: den som hadde «Vis alle data» på, starter med «Alle», og den gamle nøkkelen fjernes', gm.trykket === 'Alle data' && gm.ny === 'alle' && gm.gammel === null, JSON.stringify(gm));
    await gk.close();
    // kontrast i alle temaene, med og uten tekst ved ikonene: ikonene og tekstene i kortet
    const temaer = ['petrol', 'kontrollrom', 'raster', 'kartotek'];
    const tk = await nettleser.newContext({ viewport: { width: 1440, height: 1000 } });
    for (const tema of temaer) {
      const ts = await tk.newPage();
      await ts.addInitScript((t) => { try { localStorage.setItem('navigator-tema', t); localStorage.setItem('navigator-tilgjengelig', '1'); } catch { /* */ } }, tema);
      await ts.goto(BASIS + '/' + KORT);
      await ts.waitForSelector('#hoyre .k-inn .k-bryter');
      const k = await ts.evaluate(() => {
        const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const rgb = (v) => { c.fillStyle = '#fff'; c.fillRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
        const lin = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
        const L = (v) => 0.2126 * lin(v[0]) + 0.7152 * lin(v[1]) + 0.0722 * lin(v[2]);
        const kf = (a, b) => { const x = L(rgb(a)), y = L(rgb(b)); return Math.round((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) * 100) / 100; };
        const bak = (e) => { for (let x = e; x; x = x.parentElement) { const b = getComputedStyle(x).backgroundColor; if (b !== 'rgba(0, 0, 0, 0)') return b; } return getComputedStyle(document.body).backgroundColor; };
        const par = (e) => kf(getComputedStyle(e).color, bak(e));
        const q = (s) => document.querySelector('#hoyre ' + s);
        return { merke: par(q('.k-gis-rekke > .k-merke')), radMerke: par(q('.k-li > .k-merke')), hl: par(q('.k-gir .k-hl')), radHl: par(q('.k-ogsa .k-hl')), status: par(q('.k-status-pille')), sp: par(q('.k-sp')),
          gf: par(q('.k-gf-en')), hvor: par(q('.k-ogsa .hvor')), mer: par(q('.k-flere button')), rest: par(q('.k-rest span')), bryter: par(q('.k-bryter button[aria-pressed="true"]')), bryterAv: par(q('.k-bryter button[aria-pressed="false"]')),
          spKant: kf(getComputedStyle(q('.k-sp')).borderTopColor, bak(q('.k-sp').parentElement)) };
      });
      const lav = Object.entries(k).filter(([n, v]) => v < (n === 'spKant' ? 3 : 4.5));
      sjekk(`detaljkort [${tema}]: ikoner og tekst i kortet har minst 4,5:1 kontrast (også med tekst ved ikonene), kanten rundt «?» minst 3:1`, lav.length === 0, JSON.stringify(lav));
      await ts.close();
    }
    await tk.close();
    // tilgjengelighet (axe og egne sjekker) i lyst og mørkt tema: «Sentrale» med boblen åpen, «Alle» og «Ekstra tilgjengelig visning»
    for (const tema of ['petrol', 'kontrollrom']) {
      const ak = await nettleser.newContext({ viewport: { width: 1440, height: 1000 } });
      await kompakt(ak); // ikonrekken øverst i kortet vises i kompakt visning
      await ak.addInitScript((t) => { try { if (!sessionStorage.getItem('a')) { localStorage.setItem('navigator-tema', t); sessionStorage.setItem('a', '1'); } } catch { /* */ } }, tema);
      const as = await ak.newPage();
      await as.goto(BASIS + '/' + KORT);
      await as.waitForSelector('#hoyre .k-inn .k-bryter');
      await rolig(as);
      let brudd = await tilgjengelighet(as);
      sjekk(`tilgjengelighet [${tema}]: detaljkortet «Sentrale»`, brudd.length === 0, beskrivBrudd(brudd));
      await as.focus('#hoyre .k-status'); await as.keyboard.press('Tab');
      brudd = await tilgjengelighet(as);
      sjekk(`tilgjengelighet [${tema}]: detaljkortet med forklaringsboblen åpen`, brudd.length === 0 && await as.isVisible('#boble'), beskrivBrudd(brudd));
      if (BILDER) await (await as.$('#hoyre')).screenshot({ path: path.join(BILDER, `71-detaljkort-tips-${tema}.png`) });
      await as.evaluate(() => { localStorage.setItem('navigator-tilgjengelig', '1'); document.documentElement.classList.add('ekstra-tilgj'); });
      brudd = await tilgjengelighet(as);
      sjekk(`tilgjengelighet [${tema}]: detaljkortet i «Ekstra tilgjengelig visning»`, brudd.length === 0, beskrivBrudd(brudd));
      await as.click('#hoyre .k-bryter button[data-kort="alle"]');
      await as.waitForSelector('#hoyre .k-inn.k-alle .alle-data .tre');
      brudd = await tilgjengelighet(as);
      sjekk(`tilgjengelighet [${tema}]: detaljkortet «Alle»`, brudd.length === 0, beskrivBrudd(brudd));
      await ak.close();
    }
    // forced-colors: ikonene i systemfarger, det som ikke gjelder i GrayText med strek, valgt knapp i bryteren er markert
    const fk = await nettleser.newContext({ viewport: { width: 1440, height: 1000 }, forcedColors: 'active' });
    await kompakt(fk); // ikonrekken øverst i kortet vises i kompakt visning
    const fs2 = await fk.newPage();
    await fs2.goto(BASIS + '/' + KORT);
    await fs2.waitForSelector('#hoyre .k-inn .k-bryter');
    await fs2.hover('#hoyre .k-status'); await fs2.waitForSelector('#boble:not([hidden])');
    const fc = await fs2.evaluate(() => { const farge = (v) => { const e = document.createElement('i'); e.style.color = v; document.body.append(e); const x = getComputedStyle(e).color; e.remove(); return x; };
      const f = (sel, e = 'color') => getComputedStyle(document.querySelector('#hoyre ' + sel))[e]; const tekst = farge('CanvasText');
      return { gjelder: f('.k-merke.k-er') === tekst, ramme: f('.k-enkelt .e-svg path', 'stroke') === tekst, hl: f('.k-gir .k-hl') === tekst,
        omriss: f('.k-bryter [aria-pressed="true"]', 'outlineStyle'), boble: getComputedStyle(document.querySelector('#boble')).borderTopWidth,
        prikk: getComputedStyle(document.querySelector('#hoyre .k-status-pille'), '::before').backgroundColor }; });
    sjekk('detaljkort (forced-colors): ikonene og rammen rundt «E» i CanvasText, boblen har kant, valgt knapp har omriss, statusprikken vises',
      fc.gjelder && fc.ramme && fc.hl && fc.boble === '2px' && fc.omriss === 'solid' && fc.prikk !== 'rgba(0, 0, 0, 0)', JSON.stringify(fc));
    await fk.close();
    // mobil 390 px: ingen vannrett rulling, bryteren og forklaringen innenfor skjermen
    const mk = await nettleser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await kompakt(mk);
    const ms = await mk.newPage();
    await ms.goto(BASIS + '/' + KORT);
    await ms.waitForSelector('#hoyre .k-inn .k-bryter');
    await ms.evaluate(() => document.querySelector('#hoyre .k-gis-rekke').scrollIntoView({ block: 'center' }));
    await ms.tap('#hoyre .k-gis-rekke');
    const mb = await ms.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const b = r('#hoyre .k-bryter'), t = r('#boble');
      return { rull: document.documentElement.scrollWidth - document.documentElement.clientWidth, bryter: b.left >= 0 && b.right <= 390, tips: !document.querySelector('#boble').hidden && t.left >= 0 && t.right <= 390, linjer: document.querySelectorAll('#boble .k-tr').length,
        trykk: [...document.querySelectorAll('#hoyre .k-bryter button, #hoyre .k-status, #hoyre .k-gis-rekke, #hoyre .k-flere button, #hoyre .k-rest button')].every((e) => e.getBoundingClientRect().height >= 44) }; });
    sjekk('detaljkort 390 px: ingen vannrett rulling, bryteren og forklaringen av ikonrekken (åpnet med trykk) innenfor skjermen, 44 px trykkflater', mb.rull <= 0 && mb.bryter && mb.tips && mb.linjer === 4 && mb.trykk, JSON.stringify(mb));
    if (BILDER) await ms.screenshot({ path: path.join(BILDER, '72-detaljkort-390.png'), fullPage: false });
    await ms.tap('#hoyre .panel-tittel');
    sjekk('detaljkort 390 px: trykk utenfor lukker forklaringen', await ms.evaluate(() => document.querySelector('#boble').hidden));
    // ikonene i en rad som er en lenke: første trykk viser boblen, det neste åpner lenken
    await ms.evaluate(() => document.querySelector('#hoyre .k-ogsa .k-hl').scrollIntoView({ block: 'center' }));
    await ms.tap('#hoyre .k-ogsa .k-hl');
    const tr1 = await ms.evaluate(() => [adr(), !document.querySelector('#boble').hidden && document.querySelector('#boble').textContent]);
    await ms.tap('#hoyre .k-ogsa .k-hl');
    await ms.waitForTimeout(300);
    const tr2 = await ms.evaluate(() => [adr(), document.querySelector('#boble').hidden]);
    sjekk('390 px: trykk på handlingsikonene i en lenkerad viser boblen, og neste trykk åpner lenken', tr1[0] === KORT && tr1[1] === 'Ansvarlig revisor gir rett til å lese og skrive.' && /^#\/pakke\/ansvarlig-revisor\//.test(tr2[0]) && tr2[1], JSON.stringify([tr1, tr2]));
    await mk.close();
    // smal skjerm med «Ekstra tilgjengelig visning»: «?»-forklaringen innenfor skjermen, og eierens navn brytes ikke midt i ordet
    for (const [bredde, beroring] of [[360, true], [320, true], [1100, false]]) {
      const nk = await nettleser.newContext({ viewport: { width: bredde, height: 844 }, hasTouch: beroring, isMobile: beroring });
      await nk.addInitScript(() => { try { localStorage.setItem('navigator-tilgjengelig', '1'); } catch { /* */ } });
      const ns = await nk.newPage();
      await ns.goto(BASIS + '/' + KORT);
      await ns.waitForSelector('#hoyre .k-inn .k-bryter');
      await ns.evaluate(() => document.querySelector('#hoyre .k-slik .k-sp').scrollIntoView({ block: 'center' }));
      if (beroring) await ns.tap('#hoyre .k-slik .k-sp'); else await ns.hover('#hoyre .k-slik .k-sp');
      await ns.waitForSelector('#boble:not([hidden])');
      const nb = await ns.evaluate((w) => {
        const t = document.querySelector('#boble').getBoundingClientRect(), a = document.querySelector('#hoyre .k-eier a');
        const r = document.createRange(); r.selectNodeContents(a);
        const linjer = new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size;
        return { vist: !document.querySelector('#boble').hidden, rull: document.documentElement.scrollWidth - document.documentElement.clientWidth, venstre: Math.round(t.left), hoyre: Math.round(t.right), w, eier: a.textContent, linjer };
      }, bredde);
      sjekk(`detaljkort ${bredde} px med tekst ved ikonene: «?»-forklaringen innenfor skjermen, og eieren på én linje`, nb.vist && nb.rull <= 0 && nb.venstre >= 0 && nb.hoyre <= bredde && nb.linjer === 1, JSON.stringify(nb));
      await nk.close();
    }
  }

  // ---------- tilgjengelighet (WCAG 2.1 AA): axe-core når AXE_CORE er satt, ellers de egne sjekkene i tilgjengelighet.js ----------
  console.log(`Tilgjengelighet (${axeKilde() ? 'axe-core og egne sjekker' : 'bare egne sjekker; sett AXE_CORE til axe.min.js for axe-core'})`);
  const TILGJ_RUTER = [
    ['forsiden', '#/'], ['fullmaktsområde', '#/omrade/personale'], ['tilgangspakke', '#/pakke/a-ordning'],
    ['tjeneste i pakken', '#/pakke/a-ordning/ske-innrapportering-amelding'], ['tjeneste', '#/tjeneste/ske-innrapportering-amelding'],
    ['tjenesteeier', '#/eier/skatteetaten'], ['Altinn-rolle', '#/rolle/daglig-leder'], ['søk', '#/sok/lønn'], ['enkelttilganger', '#/enkelttilganger?q=a-melding'], ['områdeliste', '#/omrader'], ['pakkeliste', '#/pakker?q=skatt'], ['tjenesteliste', '#/tjenester?eier=skatteetaten'], ['rolleliste', '#/rolleliste'],
    ['Datakart: klyngeoversikt', '#/datakart'], ['Datakart: klyngeoversikt (stort område, pakke markert)', '#/datakart?omrade=skatt-avgift-regnskap-og-toll&merk=pakke:skatt-naering'],
    ['Datakart: klyngeoversikt etter leverandør', '#/datakart?omrade=forhold-ved-virksomheten&u=e'], ['Datakart: Hvem eier hva (celle åpen)', '#/datakart?visning=eiere&celle=forhold-ved-virksomheten~skatteetaten'],
    ['Datakart: ArchiMate (Lagdelt)', '#/datakart?visning=archimate&utsnitt=pakke:a-ordning'], ['Datakart: ArchiMate (Bokser, stort område)', '#/datakart?visning=archimate&utsnitt=omrade:forhold-ved-virksomheten&fane=bokser'],
    ['Datakart: ArchiMate (Systemer)', '#/datakart?visning=archimate&utsnitt=eier:skatteetaten&fane=systemer'],
    ['Nettverkskart', '#/datakart?nettverk=1'], ['Nettverkskart: pakke', '#/datakart?valgt=pakke:a-ordning&nettverk=1'], ['Nettverkskart: klyngegraf', '#/datakart?valgt=omrade:skatt-avgift-regnskap-og-toll&nettverk=1'],
    ['Nettverkskart: tjenesteeier', '#/datakart?valgt=eier:skatteetaten&nettverk=1'], ['Nettverkskart: tjeneste', '#/datakart?valgt=tjeneste:ske-innrapportering-amelding&nettverk=1'],
    ['Nettverkskart: søk', '#/datakart?valgt=sok:lønn&nettverk=1'], ['Egne roller', '#/roller'], ['Om', '#/om'], ['Fant ikke', '#/finnesikke'],
  ];
  for (const tema of ['petrol', 'kontrollrom']) {
    const tk = await nettleser.newContext({ viewport: { width: 1440, height: 1000 } });
    await tk.addInitScript((t) => { try { if (!sessionStorage.getItem('tilgj')) { localStorage.setItem('navigator-tema', t); sessionStorage.setItem('tilgj', '1'); } } catch { /* */ } }, tema);
    const ts = await tk.newPage();
    ts.on('pageerror', (e) => konsoll.push('tilgjengelighet: ' + e.message));
    await ts.goto(BASIS + '/#/');
    await ts.waitForSelector('#innhold:not([aria-busy])');
    for (const [navn, hash] of TILGJ_RUTER) {
      await ts.evaluate((h) => { location.hash = h; }, hash);
      await ts.waitForFunction(() => !document.querySelector('#innhold[aria-busy]') && document.querySelector('#innhold .h1, #innhold h1'), null, { timeout: 20000 });
      if (hash.startsWith('#/datakart')) { await ventDatakart(ts, hash); await rolig(ts); }
      const brudd = await tilgjengelighet(ts);
      sjekk(`tilgjengelighet [${tema}]: ${navn}`, brudd.length === 0, beskrivBrudd(brudd));
    }
    // Åpne paneler og dialoger: Innstillinger, søkeforslag, rapport (utskriftsvisning), markert boks i klyngegrafen
    await ts.evaluate(() => { location.hash = '#/pakke/a-ordning'; });
    await ts.waitForSelector('#rapport-knapp');
    await ts.click('#innst-knapp');
    await ts.waitForSelector('#innst-panel:not([hidden])');
    let brudd = await tilgjengelighet(ts);
    sjekk(`tilgjengelighet [${tema}]: Innstillinger`, brudd.length === 0, beskrivBrudd(brudd));
    await ts.keyboard.press('Escape');
    sjekk(`tastatur [${tema}]: Escape lukker Innstillinger og fokus går tilbake til knappen`, await ts.evaluate(() => document.querySelector('#innst-panel').hidden && document.activeElement === document.querySelector('#innst-knapp')));
    await ts.fill('#sok-felt', 'lønn');
    await ts.waitForSelector('#sok-liste [role=option]');
    brudd = await tilgjengelighet(ts);
    sjekk(`tilgjengelighet [${tema}]: søkeforslag`, brudd.length === 0, beskrivBrudd(brudd));
    await ts.keyboard.press('Escape');
    await ts.click('#rapport-knapp');
    await ts.waitForSelector('#rapport-visning');
    brudd = await tilgjengelighet(ts);
    sjekk(`tilgjengelighet [${tema}]: utskriftsvisningen (rapport)`, brudd.length === 0, beskrivBrudd(brudd));
    sjekk(`tastatur [${tema}]: utskriftsvisningen er modal (resten av siden er inert, fokus i dialogen)`, await ts.evaluate(() => [...document.body.children].filter((e) => e.id !== 'rapport-visning' && !['SCRIPT', 'STYLE', 'LINK'].includes(e.tagName)).every((e) => e.inert)
      && document.querySelector('#rapport-visning').contains(document.activeElement)));
    await ts.keyboard.press('Escape');
    sjekk(`tastatur [${tema}]: Escape lukker utskriftsvisningen, siden er ikke lenger inert og fokus er tilbake på knappen`, await ts.evaluate(() => !document.querySelector('#rapport-visning') && ![...document.body.children].some((e) => e.inert) && document.activeElement === document.querySelector('#rapport-knapp')));
    await ts.evaluate(() => { location.hash = '#/datakart?valgt=omrade:skatt-avgift-regnskap-og-toll&nettverk=1'; });
    await ts.waitForSelector('.kart-g-gruppe');
    await rolig(ts);
    await ts.hover('.kart-g-gruppe');
    brudd = await tilgjengelighet(ts);
    sjekk(`tilgjengelighet [${tema}]: klyngegrafen med en boks markert (de andre tonet ned)`, brudd.length === 0, beskrivBrudd(brudd));
    await tk.close();
  }
  {
    // Kontrast i klyngeoversikten og «Hvem eier hva» i alle fargetemaene i temaer.css, lyse og mørke:
    //   tallene i cellene minst 4,5:1; det oransje hjørnet og søylene minst 3:1 mot flaten; kanten rundt cellene uten farge (1–2),
    //   kantene rundt boksene og pilene i treet minst 3:1; teksten i boksene minst 4,5:1 (også tonet ned); fokusmarkeringen minst 3:1.
    // Tonet ned (en annen boks er markert): pilene blekner med vilje (de markerte står i full kontrast), men boksene beholder kanten.
    // I tillegg tilgjengelighetssjekken (tilgjengelighet.js) på de samme sidene i hvert tema.
    const les = (fil) => require('fs').readFileSync(path.join(__dirname, '..', 'assets', fil), 'utf8');   // fs er skygget av en variabel lenger opp
    const temaCss = les('temaer.css');
    const ALLE_TEMAER = [...new Set([...temaCss.matchAll(/\[data-tema="([a-z-]+)"\]/g)].map((m) => m[1]))];
    const appTemaer = [...(/const TEMAER = \[([\s\S]*?)\];/.exec(les('app.js')) || ['', ''])[1].matchAll(/\['([a-z-]+)', '/g)].map((m) => m[1]);
    sjekk('kontrast i oversikten: alle temaene i temaer.css er med, og de samme som i temavalget', ALLE_TEMAER.length >= 4 && appTemaer.length === ALLE_TEMAER.length && appTemaer.every((t) => ALLE_TEMAER.includes(t)), ALLE_TEMAER.join(', '));
    /** Måler i siden. Gir en liste over funn ({ hva, r, krav }) med det svakeste tilfellet for hver ting som måles. */
    const maalKontrast = (side, del) => side.evaluate((del) => {
      for (const a of document.getAnimations()) { try { a.finish(); } catch { /* */ } }
      const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      /** Fargen v lagt oppå den ugjennomsiktige fargen under (eventuelt med ekstra gjennomsiktighet), som [r, g, b]. */
      const paa = (v, under = '#fff', alfa = 1) => { c.globalAlpha = 1; c.fillStyle = '#fff'; c.fillRect(0, 0, 1, 1); c.fillStyle = under; c.fillRect(0, 0, 1, 1); c.globalAlpha = alfa; c.fillStyle = '#000'; c.fillStyle = v; c.fillRect(0, 0, 1, 1); c.globalAlpha = 1; const d = c.getImageData(0, 0, 1, 1).data; return `rgb(${d[0]}, ${d[1]}, ${d[2]})`; };
      const tall = (s) => s.match(/\d+/g).slice(0, 3).map(Number);
      const lum = (s) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; const [r, g, b] = tall(s); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const kf = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      /** Bakgrunnen bak elementet: bakgrunnsfargene fra elementet og utover, lagt oppå hverandre. */
      const ugjennomsiktig = (v) => paa(v, '#000') === paa(v, '#fff'), usynlig = (v) => paa(v, '#000') === 'rgb(0, 0, 0)' && paa(v, '#fff') === 'rgb(255, 255, 255)';
      const bak = (el) => { const lag = []; for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (usynlig(b)) continue; lag.push(b); if (ugjennomsiktig(b)) break; }
        let f = 'rgb(255, 255, 255)'; for (let i = lag.length - 1; i >= 0; i--) f = paa(lag[i], f); return f; };
      const funn = new Map();
      const legg = (hva, r, krav, detalj) => { const f = funn.get(hva); if (!f || r < f.r) funn.set(hva, { hva, r: Math.round(r * 100) / 100, krav, detalj }); };
      const panel = document.querySelector('#ov-rot .ov-panel'); const flate = bak(panel);
      /** Fokusmarkeringen: omrisset mot det som ligger rundt (forelderens bakgrunn). */
      const fokus = (el, hva, skala = 1) => {
        el.focus(); const cs = getComputedStyle(el);
        const synlig = el.matches(':focus-visible') && cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) * skala >= 1.9;
        legg('fokusmarkering: ' + hva, synlig ? kf(paa(cs.outlineColor, bak(el.parentElement)), bak(el.parentElement)) : 0, 3, cs.outlineColor + ' ' + cs.outlineWidth);
      };
      if (del === 'eiere') {
        for (const b of document.querySelectorAll('.ov-rutenett .ov-celle')) {
          const k = [...b.classList].find((x) => /^ov-k\d$/.test(x)), cs = getComputedStyle(b), bg = bak(b);
          legg('tall i cellene (' + k + ')', kf(paa(cs.color, bg), bg), 4.5, cs.color + ' på ' + bg);
          if (b.classList.contains('ov-flere')) {
            const hj = paa(getComputedStyle(b, '::after').backgroundColor, flate), kant = paa(getComputedStyle(b, '::before').backgroundColor, bg);
            legg('oransje hjørne mot flaten', Math.min(kf(hj, flate), kf(hj, kant)), 3, hj + ' / ' + kant + ' / ' + flate);
          }
          if (k === 'ov-k0') {   // cellen er nesten i flatens farge: kanten viser hvor knappen er
            const m = /(rgba?\([^)]+\)|color\([^)]+\))[^,]*inset/.exec(cs.boxShadow), kant = m ? paa(m[1], bg) : bg;
            legg('kanten rundt cellene med 1–2 tjenester', Math.min(kf(kant, bg), kf(kant, flate)), 3, cs.boxShadow);
          }
        }
        for (const [sel, hva] of [['.ov-stolpe-fl', 'oransje søyle (via flere pakker)'], ['.ov-stolpe-en', 'søyle (via én pakke)'], ['.ov-kstolpe-s', 'søyle per eier'], ['.ov-forklaring .ov-ft-farge', 'fargene i forklaringen']]) {
          for (const e of document.querySelectorAll(sel)) { const f = paa(getComputedStyle(e).backgroundColor, flate); legg(hva + ' mot flaten', kf(f, flate), 3, f + ' på ' + flate); }
        }
        fokus(document.querySelector('.ov-celle[tabindex="0"]'), 'celle i rutenettet');
      } else if (del === 'klynge') {
        const graf = document.querySelector('.ov-graf'), s = Number(getComputedStyle(graf.querySelector('.ov-graf-skala')).getPropertyValue('--ov-s')) || 1;
        for (const b of graf.querySelectorAll('.kart-g-boks')) {
          const cs = getComputedStyle(b), slag = (b.className.match(/kart-g-(omrade|tjeneste|flere|[pexy])\b/) || [])[1] + (b.classList.contains('dim') ? ', tonet ned' : '');
          const bg = bak(b);
          if (cs.borderTopStyle !== 'none' && parseFloat(cs.borderTopWidth) > 0) { const k = paa(cs.borderTopColor, flate); legg('kant rundt boksene (' + slag + ')', kf(k, flate), 3, cs.borderTopColor + ' på ' + flate); }
          else legg('kant rundt boksene (' + slag + ')', 0, 3, 'ingen kant');
          for (const e of [b, ...b.querySelectorAll('*')]) {
            if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
            const ec = getComputedStyle(e), eb = bak(e);
            legg('tekst i boksene (' + slag + ')', kf(paa(ec.color, eb, Number(ec.opacity)), eb), 4.5, ec.color + ' på ' + eb);
          }
        }
        for (const p of graf.querySelectorAll('path.kart-g-pil')) {
          if (p.classList.contains('dim')) continue;
          const cs = getComputedStyle(p), slag = (p.getAttribute('class').match(/kart-g-pil-([a-z])/) || [, 'p'])[1];
          legg('piler (' + slag + ')', kf(paa(cs.stroke, flate, Number(cs.strokeOpacity)), flate), 3, cs.stroke + ' ' + cs.strokeOpacity);
        }
        for (const p of graf.querySelectorAll('marker path')) { const f = getComputedStyle(p).fill; legg('pilspisser', kf(paa(f, flate), flate), 3, f); }
        // markerte grupper (flere pakker): rammen i tekstfargen mot flaten og mot fyllet i boksen, og minst 3 px tykk (ikke bare farge)
        for (const b of graf.querySelectorAll('.kart-g-gruppe[aria-pressed="true"]')) {
          const cs = getComputedStyle(b), k = paa(cs.borderTopColor, flate), bredde = parseFloat(cs.borderTopWidth) + Number((/(\d+(?:\.\d+)?)px\s*$/.exec(cs.boxShadow) || [0, 0])[1]);
          legg('markert gruppe: rammen', bredde >= 3 ? Math.min(kf(k, flate), kf(k, bak(b))) : 0, 3, cs.borderTopColor + ' ' + bredde + ' px');
        }
        // «E» på hjørnet av boksene og i tegnforklaringen
        for (const e of document.querySelectorAll('.ov-enk')) { const eb = bak(e); legg('«E» (enkelttilgang) mot flaten', kf(paa(getComputedStyle(e).color, eb), eb), 4.5, getComputedStyle(e).color + ' på ' + eb); }
        // linjen over treet med lenker til de andre områdene (flere pakker markert)
        for (const e of document.querySelectorAll('.ov-ogsa-t, .ov-ogsa a, .ov-ogsa-n, .ov-markert-hva span')) { const ec = getComputedStyle(e), eb = bak(e); legg('tekst og lenker i linjene over treet', kf(paa(ec.color, eb), eb), 4.5, ec.color + ' på ' + eb); }
        fokus(graf.querySelector('.kart-g-gruppe'), 'boks i treet', s);
        fokus(graf.querySelector('.kart-g-tjeneste'), 'tjeneste i treet', s);
      }
      if (del === 'archimate') {
        // tekstene rundt diagrammet følger temaet; i diagrammet er fargene faste (ArchiMate-lagene), så teksten måles mot boksene
        const tekst = (sel, hva) => { for (const e of document.querySelectorAll(sel)) { if (!e.checkVisibility()) continue; const cs = getComputedStyle(e), bg = bak(e); legg(hva, kf(paa(cs.color, bg), bg), 4.5, cs.color + ' på ' + bg); } };
        tekst('.ov-am .ov-sum', 'ArchiMate: sammendraget'); tekst('.ov-chip-type, .ov-chip-navn', 'ArchiMate: brikken i «Vis for»'); tekst('.ov-fane', 'ArchiMate: fanene');
        tekst('.ov-meny-knapp', 'ArchiMate: menyknappene'); tekst('.ov-visfor .ov-etikett', 'ArchiMate: etiketten «Vis for»'); tekst('.am-detaljer summary', 'ArchiMate: forklaringene');
        for (const r of document.querySelectorAll('.am-svg .am-boks')) {
          const f = paa(getComputedStyle(r).fill);
          for (const t of r.parentNode.querySelectorAll('.am-tekst, .am-under')) legg('ArchiMate: tekst i boksene', kf(paa(getComputedStyle(t).fill, f), f), 4.5, getComputedStyle(t).fill + ' på ' + f);
        }
        for (const t of document.querySelectorAll('.am-svg .am-lagnavn, .am-svg .am-rammetittel, .am-svg .am-etikett')) { const f = paa(t.closest('svg').querySelector('.am-lag').getAttribute('fill')); legg('ArchiMate: lagnavn, rammetitler og etiketter', kf(paa(getComputedStyle(t).fill, f), f), 4.5, getComputedStyle(t).fill); }
        const a = document.querySelector('.am-svg a.am-lenke[data-am-k]'); a.focus();
        const r = a.querySelector('.am-boks'); legg('fokusmarkering: boks i ArchiMate', a.matches(':focus-visible') && parseFloat(getComputedStyle(r).strokeWidth) >= 3 ? kf(paa(getComputedStyle(r).stroke), paa(getComputedStyle(r).fill)) : 0, 3, getComputedStyle(r).stroke);
      }
      // de andre knappene, lenkene og feltene i oversikten (visning, underinndeling, område, bredde, rapport)
      const sett = new Set();
      for (const e of document.querySelectorAll('#ov-rot button, #ov-rot a[href], #ov-rot select, #ov-rot input, #ov-rot summary')) {
        if (!e.checkVisibility() || e.closest('.ov-graf, .ov-rutenett, .am-rull')) continue;
        const nokkel = e.tagName + '.' + [...e.classList].join('.') + (e.getAttribute('aria-pressed') || ''); if (sett.has(nokkel)) continue; sett.add(nokkel);
        fokus(e, 'knapper og felt i oversikten');
      }
      document.activeElement.blur();
      return [...funn.values()];
    }, del);
    const vurder = (funn) => funn.filter((f) => f.r + 0.005 < f.krav);
    const kontrastTekst = (funn) => funn.map((f) => `${f.hva} ${f.r}:1 < ${f.krav}:1 (${f.detalj})`).join(' | ');
    const KONTRAST_RUTER = [
      ['Hvem eier hva', '#/datakart?visning=eiere&celle=forhold-ved-virksomheten~skatteetaten', 'eiere'],
      ['klyngeoversikt etter pakke, rollens pakker markert', '#/datakart?omrade=skatt-avgift-regnskap-og-toll&merk=pakke:skatt-naering&merk=pakke:toll&merk=pakke:a-ordning&fra=rolle', 'klynge'],
      ['klyngeoversikt etter leverandør', '#/datakart?omrade=forhold-ved-virksomheten&u=e', 'klynge'],
      ['klyngeoversikt etter ressurstype', '#/datakart?omrade=forhold-ved-virksomheten&u=y', 'klynge'],
      ['ArchiMate', '#/datakart?visning=archimate&utsnitt=omrade:forhold-ved-virksomheten', 'archimate'],
    ];
    const tk = await nettleser.newContext({ viewport: { width: 1440, height: 1000 } });
    const maalt = {};
    for (const tema of ALLE_TEMAER) {
      const ts = await tk.newPage();
      ts.on('pageerror', (e) => konsoll.push('kontrast [' + tema + ']: ' + e.message));
      await ts.addInitScript((t) => { try { localStorage.setItem('navigator-tema', t); } catch { /* */ } }, tema);
      await ts.goto(BASIS + '/' + KONTRAST_RUTER[0][1]);
      await ts.waitForSelector('#innhold:not([aria-busy])');
      const satt = await ts.evaluate(() => document.documentElement.dataset.tema);
      for (const [navn, hash, del] of KONTRAST_RUTER) {
        await ts.evaluate((h) => { location.hash = h; }, hash);
        await ventDatakart(ts, hash); await rolig(ts);
        const funn = await maalKontrast(ts, del);
        for (const f of funn) (maalt[f.hva] = maalt[f.hva] || new Set()).add(tema);
        const brudd = vurder(funn);
        sjekk(`kontrast [${tema}]: ${navn} (${funn.length} ting målt)`, satt === tema && funn.length >= 6 && brudd.length === 0, satt !== tema ? 'temaet er ' + satt : kontrastTekst(brudd));
        if (del === 'eiere') {
          // de fem fargetrinnene i forklaringen skiller seg fra nabotrinnet (minst 1,3:1), så ingen to trinn har samme farge
          const trinn = await ts.evaluate(() => {
            const rgb = (v) => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
            const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
            const L = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
            const f = [0, 1, 2, 3, 4].map((k) => rgb(getComputedStyle(document.querySelector('.ov-forklaring .ov-ft-celle.ov-k' + k)).backgroundColor));
            return f.slice(1).map((c, i) => { const a = L(c), b = L(f[i]); return Math.round((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) * 100) / 100; });
          });
          sjekk(`kontrast [${tema}]: fargetrinnene i «Hvem eier hva» skiller seg fra nabotrinnet (minst 1,3:1)`, trinn.length === 4 && trinn.every((r) => r >= 1.3), trinn.join(' / '));
        }
        const tilgj = await tilgjengelighet(ts);
        sjekk(`tilgjengelighet [${tema}]: Datakart: ${navn}`, tilgj.length === 0, beskrivBrudd(tilgj));
        if (BILDER) await bilde(ts, `60-kontrast-${tema}-${del}${hash.includes('u=') ? '-' + /u=(\w)/.exec(hash)[1] : ''}`);
      }
      await ts.close();
    }
    await tk.close();
    // alt som skulle måles, ble målt i hvert tema (tomme lister gir ellers grønne sjekker uten innhold)
    const forventet = ['tall i cellene (ov-k0)', 'tall i cellene (ov-k2)', 'tall i cellene (ov-k4)', 'oransje hjørne mot flaten', 'kanten rundt cellene med 1–2 tjenester', 'oransje søyle (via flere pakker) mot flaten',
      'kant rundt boksene (p)', 'kant rundt boksene (e)', 'kant rundt boksene (y)', 'kant rundt boksene (tjeneste)', 'kant rundt boksene (tjeneste, tonet ned)', 'kant rundt boksene (p, tonet ned)',
      'tekst i boksene (omrade)', 'tekst i boksene (flere)', 'markert gruppe: rammen', '«E» (enkelttilgang) mot flaten', 'tekst og lenker i linjene over treet', 'piler (p)', 'piler (e)', 'piler (y)', 'pilspisser', 'fokusmarkering: celle i rutenettet', 'fokusmarkering: boks i treet', 'fokusmarkering: knapper og felt i oversikten'];
    const mangler = forventet.filter((h) => !maalt[h] || maalt[h].size !== ALLE_TEMAER.length);
    sjekk('kontrast i oversikten: cellene, hjørnet, søylene, kantene, pilene, teksten og fokusmarkeringen er målt i alle temaene', mangler.length === 0, mangler.join(', '));
  }
  {
    // Figuren på forsiden («Tre spørsmål») i alle fargetemaene: kobberfargen (--kobber minst 3:1 og --kobberInk minst 4,5:1
    // mot --surface og --bg), pilene, kantene, rutene og tjenestene minst 3:1 mot flaten, teksten minst 4,5:1. På 390 px
    // stables kolonnene loddrett, pilene skjules, og teksten de står for, vises.
    const temaCss = require('fs').readFileSync(path.join(__dirname, '..', 'assets', 'temaer.css'), 'utf8');
    const TEMAER = [...new Set([...temaCss.matchAll(/\[data-tema="([a-z-]+)"\]/g)].map((m) => m[1]))];
    const blokker = [...temaCss.matchAll(/\[data-tema="([a-z-]+)"\] \{([^}]*)\}/g)];
    // Kobber skal ikke kunne forveksles med --ok (leverandører i Datakart, skreddersydde pakker): ΔE76 i CIELAB minst 25.
    const lab = (hx) => {
      const l = [1, 3, 5].map((i) => parseInt(hx.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      const x = (0.4124 * l[0] + 0.3576 * l[1] + 0.1805 * l[2]) / 0.95047, y = 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2], z = (0.0193 * l[0] + 0.1192 * l[1] + 0.9505 * l[2]) / 1.08883;
      const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
      return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
    };
    const dE = (a, b) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]));
    const naer = blokker.map((m) => [m[1], (/--ok: (#[0-9a-f]{6});/.exec(m[2]) || [])[1], (/--kobber: (#[0-9a-f]{6});/.exec(m[2]) || [])[1]])
      .filter(([, o, k]) => !o || !k || dE(o, k) < 25).map(([t, o, k]) => `${t} (${o && k ? dE(o, k).toFixed(1) : '?'})`);
    sjekk('temaer.css: --kobber skiller seg tydelig fra --ok i alle temaene (ΔE76 minst 25)', naer.length === 0, naer.join(', '));
    sjekk('temaer.css: alle temaene har --kobber og --kobberInk', TEMAER.length === 4 && blokker.length === TEMAER.length && blokker.every((m) => /--kobber: #[0-9a-f]{6};/.test(m[2]) && /--kobberInk: #[0-9a-f]{6};/.test(m[2])), blokker.filter((m) => !/--kobber:/.test(m[2])).map((m) => m[1]).join(', '));
    const maalFigur = (pg) => pg.evaluate(() => {
      const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgb = (v, under = '#fff') => { c.fillStyle = under; c.fillRect(0, 0, 1, 1); c.fillStyle = '#000'; c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const lin = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
      const L = (v) => 0.2126 * lin(v[0]) + 0.7152 * lin(v[1]) + 0.0722 * lin(v[2]);
      const kf = (a, b) => { const x = L(a), y = L(b); return Math.round((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) * 100) / 100; };
      const rot = getComputedStyle(document.documentElement), v = (n) => rot.getPropertyValue(n).trim();
      const bak = (el) => { for (let e = el; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (b !== 'rgba(0, 0, 0, 0)' && b !== 'transparent') return b; } return '#fff'; };
      const f = document.querySelector('.tf-dialog .tf-rute'), flate = rgb(bak(f));
      const funn = [];
      const legg = (hva, r, krav) => funn.push({ hva, r, krav });
      legg('--kobber mot --surface', kf(rgb(v('--kobber')), rgb(v('--surface'))), 3);
      legg('--kobber mot --bg', kf(rgb(v('--kobber')), rgb(v('--bg'))), 3);
      legg('--kobberInk mot --surface', kf(rgb(v('--kobberInk')), rgb(v('--surface'))), 4.5);
      legg('--kobberInk mot --bg', kf(rgb(v('--kobberInk')), rgb(v('--bg'))), 4.5);
      for (const e of f.querySelectorAll('.tf-pil')) legg('pil ' + e.className, kf(rgb(getComputedStyle(e).borderTopColor), flate), 3);
      for (const e of f.querySelectorAll('.tf-ik')) legg('siden på klossen', kf(rgb(getComputedStyle(e.querySelector('.kl-v')).fill), flate), 3);
      for (const e of document.querySelectorAll('nav.forside-snarveier .kloss')) legg('kloss i snarveien', kf(rgb(getComputedStyle(e.querySelector('.kl-v, .kl-flate')).fill), rgb(bak(e))), 3);
      const e0 = f.querySelector('.tf-rute-k .e-svg'), ok = document.createElement('i'); ok.style.color = 'var(--ok)'; f.append(ok);
      legg('«E» i enkelttilgangen', getComputedStyle(e0).color === getComputedStyle(ok).color ? kf(rgb(getComputedStyle(e0).color), rgb(bak(e0))) : 0, 4.5); ok.remove();
      // Toppfeltet og snarveiene har egne, mørke farger i alle temaene.
      for (const e of document.querySelectorAll('.tf-dialog .tf-rute *, .topp .merke *, .topp .topp-velg *, nav.forside-snarveier *, .forside-sok > .knapp, body > .bunn *')) {
        if (!e.checkVisibility() || e.closest('.skjult') || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
        legg('tekst «' + e.textContent.trim().slice(0, 30) + '»', kf(rgb(getComputedStyle(e).color), rgb(bak(e))), 4.5);
      }
      return funn;
    });
    const fk = await nettleser.newContext({ viewport: { width: 1400, height: 900 } });
    for (const tema of TEMAER) {
      const ts = await fk.newPage();
      await ts.addInitScript((t) => { try { localStorage.setItem('navigator-tema', t); } catch { /* */ } }, tema);
      await ts.goto(BASIS + '/#/');
      await apneFigur(ts);
      const bg = await ts.evaluate(async () => { const c = getComputedStyle(document.body, '::before'), f = document.querySelector('body > .bunn').getBoundingClientRect();
        return { bilde: (/bakgrunn(-\w+)?\.svg/.exec(c.backgroundImage) || [''])[0], svg: new DOMParser().parseFromString(await (await fetch('/assets/bakgrunn.svg')).text(), 'image/svg+xml').documentElement.namespaceURI, bunn: Math.round(f.width) === document.documentElement.clientWidth }; });
      sjekk(`bakgrunnsbildet [${tema}]: med i alle temaene unntatt Høy kontrast, og bunnteksten går over hele bredden`, bg.bilde === ({ raster: '', petrol: 'bakgrunn.svg' }[tema] ?? `bakgrunn-${tema}.svg`) && bg.svg === 'http://www.w3.org/2000/svg' && bg.bunn, JSON.stringify(bg));
      const funn = await maalFigur(ts), brudd = funn.filter((x) => x.r + 0.005 < x.krav);
      sjekk(`figuren [${tema}]: kobber, piler, kanter og tekst har nok kontrast (${funn.length} ting målt)`, funn.length >= 30 && brudd.length === 0, brudd.map((x) => `${x.hva} ${x.r}:1 < ${x.krav}:1`).join(' | '));
      if (BILDER && ['petrol', 'kontrollrom', 'raster'].includes(tema)) { await ts.waitForTimeout(450); await (await ts.$('.tf-dialog')).screenshot({ path: path.join(BILDER, `62-figur-${tema}-1400.png`) }); }
      await ts.close();
    }
    // Ikonene i listene, i alle temaene: eske og dokument foran radene og handlingsikonene er i ikonfargen
    // (accentInk) og «E» (enkelttilgang) i --ok, rett på bakgrunnen, minst 3:1 (WCAG 1.4.11), også i den valgte raden. Rammen rundt «E» er --l3.
    const ikonMaal = (pg) => pg.evaluate(() => {
      const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgb = (v) => { c.fillStyle = '#fff'; c.fillRect(0, 0, 1, 1); c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const lin = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
      const L = (v) => 0.2126 * lin(v[0]) + 0.7152 * lin(v[1]) + 0.0722 * lin(v[2]);
      const kf = (a, b) => { const x = L(a), y = L(b); return Math.round((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) * 100) / 100; };
      const farge = (v) => { const e = document.createElement('i'); e.style.color = v; document.body.append(e); const x = getComputedStyle(e).color; e.remove(); return x; };
      const bak = (el) => { for (let e = el; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (b !== 'rgba(0, 0, 0, 0)' && b !== 'transparent') return b; } return '#fff'; };
      const ink = farge('var(--accentInk)'), ok = farge('var(--ok)'), l3 = farge('var(--l3)');
      const alle = [...document.querySelectorAll('#innhold .enk-ikon, #innhold .rad-ik, #innhold .rad .k-hl, #hoyre .k-hl, #hoyre .k-merke:not(.k-ingen)')].filter((e) => e.checkVisibility());
      const feil = alle.map((e) => { const s = e.querySelector('.e-svg'), f = getComputedStyle(s || e).color; return { hva: e.className, farge: f === (s ? ok : ink), flate: getComputedStyle(e).backgroundColor, k: kf(rgb(f), rgb(bak(e))) }; })
        .filter((x) => !x.farge || x.flate !== 'rgba(0, 0, 0, 0)' || x.k < 3);
      const rammer = [...document.querySelectorAll('.e-svg:not(.kloss) path')].filter((e) => e.checkVisibility());
      return { n: alle.length, typer: [...new Set(alle.map((e) => e.className.split(' ')[0]))].sort(), feil: feil.slice(0, 4), rammer: rammer.length, ramme: rammer.every((e) => getComputedStyle(e).stroke === getComputedStyle(e.ownerSVGElement).color && getComputedStyle(e.ownerSVGElement).backgroundColor === 'rgba(0, 0, 0, 0)') };
    });
    for (const tema of TEMAER) {
      const ts = await fk.newPage();
      await ts.addInitScript((t) => { try { localStorage.setItem('navigator-tema', t); localStorage.setItem('navigator-kort', 'alle'); } catch { /* */ } }, tema);
      const ut = [];
      for (const [hash, vent] of [['#/tjeneste/ske-innrapportering-amelding', '#hoyre .k-inn'], ['#/pakke/a-ordning/ske-arbeidsgiverkontroll', '#hoyre .k-inn'], ['#/enkelttilganger?eier=skatteetaten', '#enk-liste .rad-ik-e'], ['#/omrade/personale', '#innhold .rad-ik']]) {
        await ts.goto(BASIS + '/' + hash);
        await ts.waitForSelector(vent);
        ut.push([hash, await ikonMaal(ts)]);
      }
      sjekk(`ikonene [${tema}]: eske, vindu og handlingsikonene i ikonfargen og «E» i sin egen, rett på bakgrunnen, minst 3:1, og dokumentet rundt «E» i samme farge som «E»`,
        ut.every(([, m]) => m.n > 5 && !m.feil.length && m.ramme) && ut[1][1].typer.join() === 'enk-ikon,k-hl,k-merke,rad-ik' && ut[1][1].rammer > 5, JSON.stringify(ut));
      if (BILDER && tema === 'kartotek') await ts.screenshot({ path: path.join(BILDER, '63-omrade-kartotek.png') });
      await ts.close();
    }
    // Ikonet foran raden viser hva raden er: eske = tilgangspakke, vindu = tjeneste, dokument med «E» = enkelttilgang. Rader med flere
    // linjer har et stort ikon (32–36 px) midtstilt mot linjene, rader med én linje et lite. «E» står etter navnet på tjenester.
    const ls = await fk.newPage();
    const forste = (navn) => new RegExp(`\\n  ${navn}: '[^']*? d="([^"]+)"`).exec(require('fs').readFileSync(path.join(__dirname, '..', 'assets', 'app.js'), 'utf8'))[1]; // første flate i klossen
    const ESKE = forste('pakke'), DOK = forste('tjeneste');
    const rader = (sel) => ls.evaluate((x) => [...document.querySelectorAll(x)].filter((r) => r.checkVisibility()).slice(0, 40).map((r) => { const ik = r.querySelector(':scope > .rad-ik'), t = r.querySelector('.rad-tekst'), i = ik && ik.getBoundingClientRect(), tb = t.getBoundingClientRect();
      return { d: ik ? (ik.querySelector('.e-svg') ? 'E' : ik.querySelector('path').getAttribute('d')) : null, w: i ? i.width : 0, h: i ? i.height : 0, forst: r.firstElementChild === ik, foran: !!i && i.right <= tb.left, midt: i ? Math.abs((i.top + i.bottom) / 2 - (tb.top + tb.bottom) / 2) : 99, linjer: t.children.length,
        e: [...r.querySelectorAll('.enk-ikon')].map((e) => { const f = e.closest('.enk-fest'); return f.parentElement.className + (f.parentElement.lastElementChild === f ? ':sist' : ''); }) }; }), sel);
    const stort = (r) => r.forst && r.foran && r.w >= 32 && r.w <= 36 && r.h >= 32 && r.h <= 36 && r.midt <= 2 && r.linjer >= 2;
    for (const [hash, sel, ikonD, navn] of [['#/omrade/personale', '#innhold .rad', ESKE, 'pakkene i et fullmaktsområde'], ['#/pakke/a-ordning', '#innhold .rad', DOK, 'tjenestene i en pakke'],
      ['#/tjeneste/ske-innrapportering-amelding', '#innhold .kort:first-of-type .rad', ESKE, 'pakkene som gir en tjeneste'], ['#/rolle/daglig-leder', '#innhold [aria-labelledby="rp-t"] .rad', ESKE, 'pakkene som følger av en rolle'],
      ['#/eier/skatteetaten', '#innhold .rad', DOK, 'tjenestene til en tjenesteeier'], ['#/sok/skatt', '#innhold [aria-labelledby="s-pakke"] .rad', ESKE, 'pakkene i søket'], ['#/sok/skatt', '#innhold [aria-labelledby="s-tjeneste"] .rad', DOK, 'tjenestene i søket']]) {
      await ls.goto(BASIS + '/' + hash); await ls.waitForSelector(sel);
      const r = await rader(sel);
      sjekk(`listeikon: ${navn} har ${ikonD === ESKE ? 'eske' : 'vindu'} foran, stort og midtstilt mot linjene${ikonD === DOK ? ', og «E» etter navnet' : ''}`, r.length > 1 && r.every((x) => x.d.startsWith(ikonD) && stort(x) && x.e.every((e) => e === 'rad-tittel:sist')) && (ikonD === ESKE || r.some((x) => x.e.length)), JSON.stringify(r.find((x) => !x.d || !x.d.startsWith(ikonD) || !stort(x)) || r[0]));
    }
    await ls.goto(BASIS + '/#/pakker?q=revisor'); await ls.waitForSelector('#liste-innhold .rad');
    const enl = await rader('#liste-innhold .rad');
    sjekk('listeikon: rader med én linje (Tilgangspakker) har en liten eske', enl.length > 1 && enl.every((x) => x.d.startsWith(ESKE) && x.w <= 24 && x.midt <= 2 && x.linjer === 1), JSON.stringify(enl[0]));
    // Handlingene: ett ikon per handling, aldri en forbokstav, og én setning for hele rekken (boble og navn)
    await ls.goto(BASIS + '/#/pakke/a-ordning'); await ls.waitForSelector('#innhold .rad .handlinger');
    const hr = await ls.evaluate(async () => {
      const m = await (await fetch('/api/meta')).json();
      const r = [...document.querySelectorAll('#innhold .rad .handlinger')];
      return { n: r.length, navn: r.every((e) => e.getAttribute('role') === 'img' && e.getAttribute('aria-label') === e.dataset.boble && /^Du kan [^.]+\.$/.test(e.dataset.boble)), tekst: r[1].dataset.boble, hl: [...r[1].querySelectorAll('.k-hl-en')].map((e) => e.dataset.hl).join(),
        bokstav: r.some((e) => [...e.querySelectorAll('.k-hl-en')].some((x) => !x.querySelector('svg') || x.innerText.trim().length === 1)), gamle: document.querySelectorAll('.hl.les, .hl.skriv, .k-bokstav').length, meta: Object.keys(m.handlinger).length };
    });
    sjekk('tjenestelisten: handlingene er ikoner (ingen brikker eller enkeltbokstaver), med «Du kan lese, skrive og abonnere.» som navn og boble', hr.n === 8 && hr.navn && !hr.bokstav && !hr.gamle && hr.tekst === 'Du kan lese, skrive og abonnere.' && hr.hl === 'read,write,subscribe', JSON.stringify(hr));
    // Opprette har eget ikon (dokument med pluss), og «og»-listen har alle handlingene
    await ls.goto(BASIS + '/#/pakke/byggesoknad'); await ls.waitForSelector('#innhold .rad [data-hl="instantiate"]');
    const op = await ls.evaluate(() => { const e = document.querySelector('#innhold .rad [data-hl="instantiate"]'); const r = e.closest('.k-hl'); return { d: e.querySelector('svg').innerHTML, dok: r.closest('.rad').querySelector('.rad-ik svg').innerHTML, t: r.dataset.boble, n: r.querySelectorAll('.k-hl-en').length, ulike: new Set([...r.querySelectorAll('svg')].map((x) => x.innerHTML)).size }; });
    sjekk('handlingsikonene: opprette er et dokument med pluss (ulikt dokumentet for tjeneste), og hver handling har sitt eget ikon', op.d.includes('M11.4 9v5.4') && op.d !== op.dok && /opprette/.test(op.t) && op.n === op.ulike, JSON.stringify([op.t, op.n, op.ulike]));
    // Rad som lenke: tastaturfokus viser én boble med det ikonene sier, uten fokuserbare elementer inne i lenken
    await ls.goto(BASIS + '/#/pakke/a-ordning'); await ls.waitForSelector('#innhold .rad');
    await ls.evaluate(() => { const l = [...document.querySelectorAll('#innhold :is(a[href], button)')].filter((x) => x.checkVisibility()), i = l.indexOf(document.querySelector('#innhold a.rad')); l[i - 1].focus(); });
    await ls.keyboard.press('Tab');
    const rf = await ls.evaluate(() => ({ rad: document.activeElement.matches('a.rad'), b: [...document.querySelectorAll('#boble:not([hidden]) .boble-linje')].map((x) => x.textContent), inni: document.querySelectorAll('a[href] [tabindex], button [tabindex]').length, navn: document.activeElement.querySelector('.enk-ikon').getAttribute('aria-label') }));
    await ls.keyboard.press('Escape');
    sjekk('listerad: tastaturfokus viser boblen med «E» og handlingene, Esc lukker, og ikonene i lenken er ikke fokuserbare', rf.rad && rf.b.join('|') === 'Enkelttilgang: kan delegeres som enkelttilgang.|Du kan lese og skrive.' && rf.inni === 0 && await ls.evaluate(() => document.querySelector('#boble').hidden && document.activeElement.matches('a.rad')), JSON.stringify(rf));
    // SAMTLIGE «E»: hver har forklaringsboble og navn (selv, eller som synlig tekst ved siden av), på alle sidene de finnes.
    const enkeltvis = async (pg, hvor, minst = 1) => {
      const e = await pg.evaluate(() => [...document.querySelectorAll('.e-svg')].filter((x) => x.checkVisibility()).map((x) => {
        // pynt foran synlig tekst (etikettlinjen og listen «Slik gis tilgangen»): teksten rett etter ikonet er navnet og forklaringen
        const pynt = x.closest('.et-ik[aria-hidden="true"], .k-slik .k-ik[aria-hidden="true"]');
        if (pynt) return { ok: /enkelttilgang/i.test((pynt.nextElementSibling || {}).textContent || '') && pynt.nextElementSibling.checkVisibility(), html: pynt.parentElement.outerHTML.slice(0, 160) };
        const b = x.closest('[data-boble]'); const navn = b && (b.getAttribute('aria-label') || b.textContent.trim());
        return { ok: !!b && /enkelttilgang/i.test(b.dataset.boble) && !!navn && /enkelttilgang/i.test(navn) && !b.title && x.matches('svg') && !x.querySelector('text'), html: (x.parentElement.outerHTML || '').slice(0, 160) }; }));
      sjekk(`«E» på ${hvor}: alle (${e.length}) har forklaringsboble og tilgjengelig navn`, e.length >= minst && e.every((x) => x.ok), JSON.stringify(e.find((x) => !x.ok) || e.length));
    };
    await ls.evaluate(() => localStorage.setItem('navigator-kort', 'alle'));
    for (const [hash, hvor, vent, minst] of [['#/pakke/a-ordning/ske-arbeidsgiverkontroll', 'pakkesiden med detaljkortet («Alle»)', '#hoyre .k-slik .k-enkelt', 9], ['#/tjeneste/ske-arbeidsgiverkontroll', 'tjenestesiden', '#hoyre .k-slik .k-enkelt', 2],
      ['#/enkelttilganger?eier=skatteetaten', 'Enkelttilganger', '#enk-liste .rad', 100], ['#/tjenester?eier=skatteetaten', 'Tjenester', '#liste-innhold .rad', 100], ['#/eier/skatteetaten', 'tjenesteeieren', '#innhold .rad', 100], ['#/sok/skatt', 'søket', '#innhold .rad', 10], ['#/rolle/kontaktperson', 'rollesiden', '#innhold .rad', 1]]) {
      await ls.goto(BASIS + '/' + hash); await ls.reload();
      await ls.waitForSelector(vent); await enkeltvis(ls, hvor, minst);
    }
    // Statuspillen for hver kode fra tjenesteregisteret og en ukjent kode, med navn, forklaring og kilde fra tabellen API-et bruker
    // (statuser.php), og et svar med annen tekst: grensesnittet har ingen egen tabell
    const apiStatus = (kode) => { const x = JSON.parse(execFileSync('php', ['-r', 'require $argv[1]; echo json_encode(tjenestestatus($argv[2]));', path.join(__dirname, 'statuser.php'), kode], { encoding: 'utf8' }));
      return { tekst: x.navn, forklaring: x.forklaring, kilde: x.kilde }; };
    // Varselet vises bare i «Alle data»
    for (const [kode, navn, avvik, forklaring, fraApi] of [['Completed', 'Fullført', false, 'ferdig utviklet'], ['Active', 'Aktiv', false, 'aktiv'], ['UnderDevelopment', 'Under utvikling', true, 'under utvikling'], ['Deprecated', 'Avviklet', true, 'fraråder'],
      ['Withdrawn', 'Trukket tilbake', true, 'trukket'], ['Discontinued', 'Nedlagt', true, 'nedlagt'], ['Xyz', 'Ukjent status (Xyz)', true, 'Ukjent status.'],
      ['Deprecated', 'Avviklet', true, 'Forklaring fra API-et.', { tekst: 'Avviklet', forklaring: 'Forklaring fra API-et.', kilde: 'Kilden fra API-et.' }]]) {
      const status = fraApi ? null : apiStatus(kode);
      const mock = async (rt) => { const sv = await rt.fetch(), j = await sv.json(); if (!Array.isArray(j.detaljer)) return rt.fulfill({ response: sv });
        j.detaljer = j.detaljer.map((x) => (x.felt === 'status' ? { ...x, verdi: { kode, ...(fraApi || status) } } : x)); return rt.fulfill({ response: sv, json: j }); };
      await ls.route('**/api/tjeneste/**', mock);
      await ls.goto(BASIS + '/#/pakke/a-ordning/ske-arbeidsgiverkontroll'); await ls.reload(); await ls.waitForSelector('#hoyre .k-status');
      await ls.focus('#hoyre .k-bryter button[data-kort="alle"]'); await ls.keyboard.press('Tab');
      const m = await ls.evaluate(() => ({ pille: document.querySelector('#hoyre .k-status-pille').textContent, avvik: document.querySelector('#hoyre .k-status').classList.contains('avvik'), varsel: (document.querySelector('#hoyre .k-avvik') || { textContent: '' }).textContent,
        b: [...document.querySelectorAll('#boble:not([hidden]) .boble-linje')].map((x) => x.textContent.trim()), lenke: !!document.querySelector('#boble a') }));
      sjekk(`statuspillen: ${kode}${fraApi ? ' med annen forklaring fra API-et' : ''} heter «${navn}», med forklaring, kode og kilde i boblen${avvik ? ', og varsel med samme navn' : ', uten varsel'}`, m.pille === navn && m.avvik === avvik && m.varsel.includes(`«${navn}»`) === avvik
        && m.b.length === 3 && m.b[0].includes(forklaring) && m.b[1] === 'Kode i Altinn: ' + kode && m.b[2].startsWith('Kilde: ') && (!fraApi || m.b[2] === 'Kilde: Kilden fra API-et.') && !m.lenke, JSON.stringify(m));
      await ls.unroute('**/api/tjeneste/**', mock);
    }
    await ls.evaluate(() => localStorage.setItem('navigator-kort', 'sentrale'));
    // Den som hadde slått på «Vis forklaringer som tekst», får «Ekstra tilgjengelig visning» på (gammel nøkkel byttes ut)
    await ls.evaluate(() => { localStorage.removeItem('navigator-tilgjengelig'); localStorage.setItem('navigator-ikon-tekst', '1'); });
    await ls.reload(); await ls.waitForSelector('#hoyre .k-status');
    const mig = await ls.evaluate(() => [document.documentElement.classList.contains('ekstra-tilgj'), localStorage.getItem('navigator-tilgjengelig'), localStorage.getItem('navigator-ikon-tekst')]);
    sjekk('«Ekstra tilgjengelig visning»: arver valget fra «Vis forklaringer som tekst», og den gamle nøkkelen fjernes', mig[0] && mig[1] === '1' && mig[2] === null, JSON.stringify(mig));
    await ls.evaluate(() => localStorage.removeItem('navigator-tilgjengelig'));
    // 320 px: listene med ikoner ruller ikke vannrett, og boblen er innenfor skjermen
    await ls.setViewportSize({ width: 320, height: 700 });
    for (const hash of ['#/pakke/a-ordning/ske-arbeidsgiverkontroll', '#/enkelttilganger?eier=skatteetaten', '#/pakke/byggesoknad']) {
      await ls.goto(BASIS + '/' + hash); await ls.waitForSelector('#innhold .rad');
      await ls.hover('#innhold .rad [data-boble]'); await ls.waitForSelector('#boble:not([hidden])');
      const alene = await ls.evaluate(() => [...document.querySelectorAll('#innhold .enk-fest')].filter((f) => { const r = document.createRange(); r.selectNodeContents(f.previousSibling); return f.querySelector('.enk-ikon').getBoundingClientRect().top > [...r.getClientRects()].at(-1).bottom - 2; }).length);
      sjekk(`320 px: ${hash.split('?')[0]} har aldri «E» alene på en ny linje`, alene === 0, String(alene));
      const m = await ls.evaluate(() => { const b = document.querySelector('#boble').getBoundingClientRect(); return [document.documentElement.scrollWidth - document.documentElement.clientWidth, Math.round(b.left), Math.round(b.right)]; });
      sjekk(`320 px: ${hash.split('?')[0]} uten vannrett rulling, med boblen innenfor skjermen`, m[0] <= 0 && m[1] >= 0 && m[2] <= 320, m.join('/'));
    }
    await ls.close();
    await fk.close();
    const mk = await nettleser.newContext({ viewport: { width: 390, height: 844 } });
    let ms = null;
    {
      const raad = async (b) => { const c = await nettleser.newContext({ viewport: { width: b, height: 844 } }), q = await c.newPage(); await q.goto(BASIS + '/#/datakart'); await q.waitForSelector('.ov-smal-raad', { state: 'attached' }); const v = await q.isVisible('.ov-smal-raad'); await c.close(); return v; };
      sjekk('Datakart: anbefaler nettbrett eller PC på mobil (390 px), ikke på nettbrett (768 px)', await raad(390) && !(await raad(768)));
    }
    for (const tema of ['petrol', 'kontrollrom', 'raster']) {
      if (ms) await ms.close();
      ms = await mk.newPage();
      await ms.addInitScript((t) => { try { localStorage.setItem('navigator-tema', t); } catch { /* */ } }, tema);
      await ms.goto(BASIS + '/#/');
      await apneFigur(ms);
      const st = await ms.evaluate(() => {
        const f = document.querySelector('.tf-dialog'), r = (s) => f.querySelector(s).getBoundingClientRect();
        const syn = (s) => [...f.querySelectorAll(s)].filter((e) => e.checkVisibility()).length;
        return { venstre: ['.tf-sp1', '.tf-sp2', '.tf-sp3'].map((s) => Math.round(r(s).left)), piler: syn('.tf-pil'), tekst: syn('.tf-tekst, figcaption'), navn: syn('.tf-navn'),
          rull: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          tema: document.documentElement.dataset.tema };
      });
      sjekk(`figuren [${tema}, 390 px]: samme tegning som på bred skjerm (spørsmålene side om side, fem piler, forklarende tekst)`,
        st.tema === tema && st.venstre[0] < st.venstre[1] && st.venstre[1] < st.venstre[2] && st.piler === 5 && st.tekst > 0 && st.navn === 6 && st.rull <= 0, JSON.stringify(st));
      if (BILDER) { await ms.waitForTimeout(450); await (await ms.$('.tf-dialog')).screenshot({ path: path.join(BILDER, `62-figur-${tema}-390.png`) }); }
    }
    await lukkFigur(ms);
    const tilgj = await tilgjengelighet(ms);
    sjekk('tilgjengelighet: forsiden på 390 px', tilgj.length === 0, beskrivBrudd(tilgj));
    await ms.click('[data-slik]');
    await ms.waitForSelector('dialog.tf-dialog[open]');
    const stor = await ms.evaluate(() => { const d = document.querySelector('dialog.tf-dialog'), r = d.querySelector('.tf-dialog-rull'); return { lenker: [...d.querySelectorAll('.tf a')].filter((a) => a.checkVisibility()).length, rull: r.scrollWidth > r.clientWidth, side: document.documentElement.scrollWidth - document.documentElement.clientWidth, innenfor: d.getBoundingClientRect().right <= innerWidth }; });
    const tilgjStor = await tilgjengelighet(ms);
    await ms.keyboard.press('Escape');
    await ms.waitForSelector('dialog.tf-dialog', { state: 'detached' });
    const etterStor = await ms.evaluate(() => document.activeElement.matches('[data-slik]'));
    await ms.click('[data-slik]'); await ms.click('.tf-dialog .lukk'); await ms.waitForSelector('dialog.tf-dialog', { state: 'detached' });
    sjekk('figuren [390 px]: knappen åpner hele figuren med lenker, Esc og Lukk lukker, og fokus går tilbake', stor.lenker === 3 && stor.rull && stor.side <= 0 && stor.innenfor && etterStor && tilgjStor.length === 0, JSON.stringify(stor) + etterStor + beskrivBrudd(tilgjStor));
    await ms.goto(BASIS + '/#/pakker'); await ms.waitForSelector('.topp .sok'); await rolig(ms); // på forsiden står søkefeltet i innholdet
    const topp = {};
    for (const w of [1440, 1150, 1149, 1100, 1080, 1079, 900, 800, 756, 700, 390]) { await ms.setViewportSize({ width: w, height: 844 }); await ms.waitForTimeout(100);
      topp[w] = await ms.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(), midt = ['.merke', ...(innerWidth >= 800 ? ['.sok', '.topp-velg'] : []), '#konto-knapp', '#innst-knapp'].map((s) => r(s).top + r(s).height / 2);
        const linje = (e) => { const o = document.createRange(), sk = e.querySelector('.skjult'); o.selectNodeContents(e); const u = o.getBoundingClientRect(); if (!sk) return u; o.setEndBefore(sk); const v = o.getBoundingClientRect(), sl = e.lastChild.nodeType === 3 ? (o.selectNodeContents(e.lastChild), o.getBoundingClientRect().right) : v.right; return { top: v.top, height: v.height, left: v.left, right: Math.max(v.right, sl) }; }, l = [document.querySelector('.bunn-data span'), document.querySelector('.bunn-data a'), ...document.querySelectorAll('.bunn-privat p')].map(linje), m = (x) => x.top + x.height / 2;
        return { rad: Math.max(...midt) - Math.min(...midt) <= 4, likt: Math.abs(m(l[0]) - m(l[2])) <= 2 && Math.abs(m(l[1]) - m(l[3])) <= 2, sentrert: l.slice(2).every((x) => Math.abs(x.left + x.right - innerWidth) <= 2) }; }); }
    sjekk('toppfeltet: logo, søk, velger, Min side og tannhjul på én rad ned til 800 px, og logo og ikoner under', Object.values(topp).every((x) => x.rad), JSON.stringify(topp));
    sjekk('bunnteksten: de to linjene på hver side er på høyde med hverandre fra 1080 px, og sentrert under', Object.entries(topp).every(([w, x]) => (+w >= 1080 ? x.likt : x.sentrert)), JSON.stringify(topp));
    await mk.close();
  }
  {
    // Tastatur og fokus: hopp-lenken, fokus til overskriften etter rutebytte, synlig fokus på alle stopp i toppfeltet og menyen
    const fk = await nettleser.newContext({ viewport: { width: 1280, height: 900 } });
    const fs1 = await fk.newPage();
    await fs1.goto(BASIS + '/#/pakke/a-ordning');
    await fs1.waitForSelector('#innhold:not([aria-busy]) .h1');
    await fs1.keyboard.press('Tab');
    const hopp = await fs1.evaluate(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); return e.classList.contains('hopp') && r.top >= 0 && r.height > 0; });
    await fs1.keyboard.press('Enter');
    sjekk('tastatur: første Tab gir synlig «Hopp til innholdet», og Enter flytter fokus til hovedinnholdet', hopp && await fs1.evaluate(() => document.activeElement === document.querySelector('#innhold')));
    const utenRing = [];
    await fs1.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
    for (let i = 0; i < 60; i++) {
      await fs1.keyboard.press('Tab');
      const d = await fs1.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null; const cs = getComputedStyle(e);
        const ring = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== 'none';
        const nabo = e.nextElementSibling && getComputedStyle(e.nextElementSibling).outlineStyle !== 'none';
        return { ring: ring || nabo, navn: e.tagName + (e.id ? '#' + e.id : '') + ' ' + (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 30) }; });
      if (d && !d.ring) utenRing.push(d.navn);
    }
    sjekk('tastatur: synlig fokus på de 60 første tabulatorstoppene', utenRing.length === 0, utenRing.join(' | '));
    // Rutebytte fra megamenyen med tastaturet: Enter på knappen, Tab til første område, → til første pakke, Enter.
    await fs1.focus('#mm-knapp');
    await fs1.keyboard.press('Enter');
    await fs1.keyboard.press('Tab');
    await fs1.keyboard.press('ArrowRight');
    await fs1.evaluate(() => { const a = document.activeElement.matches('#mm-forh a.mm-pakke:not([aria-current])') ? document.activeElement : document.querySelector('#mm-forh a.mm-pakke:not([aria-current])'); a.focus(); });
    await fs1.keyboard.press('Enter');
    await fs1.waitForFunction(() => !document.querySelector('#innhold[aria-busy]') && document.activeElement && document.activeElement.matches('#innhold .h1'), null, { timeout: 10000 }).catch(() => {});
    sjekk('fokus: etter rutebytte står fokus på den nye overskriften, og sidetittelen er oppdatert', await fs1.evaluate(() => document.activeElement.matches('#innhold .h1') && document.title.startsWith(document.activeElement.textContent.trim())));
    // Merkelappen ved en lenke i kartet (vist ved fokus) lukkes med Escape uten å flytte fokus, og kommer igjen ved nytt fokus (WCAG 1.4.13)
    await fs1.evaluate(() => { location.hash = '#/datakart?valgt=pakke:a-ordning&nettverk=1'; });
    await fs1.waitForSelector('.kart-l');
    await rolig(fs1);
    await fs1.evaluate(() => document.querySelector('.kart-l').focus());
    await fs1.keyboard.press('Shift+Tab'); await fs1.keyboard.press('Tab');
    const tipVises = () => fs1.evaluate(() => [...document.querySelectorAll('.kart-tip')].some((t) => !t.hidden && t.getClientRects().length));
    const tip1 = await tipVises();
    await fs1.keyboard.press('Escape');
    const tip2 = await tipVises();
    const etter = await fs1.evaluate(() => ({ hash: adr(), l: document.activeElement.matches('.kart-l') }));
    await fs1.keyboard.press('Shift+Tab'); await fs1.keyboard.press('Tab');
    sjekk('tastatur: merkelappen ved en lenke i kartet lukkes med Escape (fokus og valg står), og kommer igjen ved nytt fokus', tip1 && !tip2 && etter.l && etter.hash === '#/datakart?valgt=pakke:a-ordning&nettverk=1' && await tipVises(), JSON.stringify({ tip1, tip2, etter }));
    await fk.close();
    // 320 px (tilsvarer 400 % zoom) og 640 px (200 % zoom): ingen sideveis rulling
    for (const [bredde, navn] of [[320, '320 px / 400 % zoom'], [640, '200 % zoom']]) {
      const rk2 = await nettleser.newContext({ viewport: { width: bredde, height: 800 } });
      const rs2 = await rk2.newPage();
      const over = [];
      for (const [rn, hash] of TILGJ_RUTER) {
        await rs2.goto(BASIS + '/' + hash);
        await rs2.waitForFunction(() => !document.querySelector('#innhold[aria-busy]') && document.querySelector('#innhold .h1, #innhold h1'), null, { timeout: 20000 });
        if (hash.startsWith('#/datakart')) { await ventDatakart(rs2, hash); await rolig(rs2); }
        const b = await rs2.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (b > 0) over.push(`${rn} (+${b} px)`);
      }
      sjekk(`reflow: ingen sideveis rulling på ${navn} (WCAG 1.4.10)`, over.length === 0, over.join(', '));
      await rk2.close();
    }
    // prefers-reduced-motion: ingen animasjon eller overgang med varighet
    const rm = await nettleser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const rms = await rm.newPage();
    await rms.goto(BASIS + '/#/pakke/a-ordning');
    await rms.waitForSelector('#innhold:not([aria-busy]) .h1');
    const bev = await rms.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => { const cs = getComputedStyle(e);
      const lang = (v) => v.split(',').some((x) => parseFloat(x) * (x.includes('ms') ? 1 : 1000) > 1);
      return lang(cs.transitionDuration) || (cs.animationName !== 'none' && lang(cs.animationDuration)); }).map((e) => e.tagName + '.' + e.className).slice(0, 5));
    sjekk('prefers-reduced-motion: ingen animasjoner eller overganger', bev.length === 0, bev.join(', '));
    await rm.close();
  }

  // ---------- mobil og nettbrett: iPhone 13 og iPad Mini i lyst og mørkt tema, og 360 px ----------
  // Alle sidene fra tilgjengelighetslisten, med Innstillinger, søkeforslag, utskriftsvisningen og områdemenyen åpne:
  // ingen vannrett rulling, ingenting utenfor skjermkanten (brede tabeller ligger i egen rullboks), ingen tekst oppå annen
  // tekst og minst 44 × 44 px trykkflate på knapper, brikker og faner (se mobil.js).
  console.log('Mobil og nettbrett (iPhone 13, iPad Mini, 360 px)');
  for (const [enhet, tema] of [['iPhone 13', 'petrol'], ['iPhone 13', 'kontrollrom'], ['iPad Mini', 'petrol'], ['iPad Mini', 'kontrollrom'], ['360 px', 'petrol']]) {
    const mk = await nettleser.newContext({ ...ENHETER[enhet] });
    await mk.addInitScript((t) => { try { if (!sessionStorage.getItem('mob')) { localStorage.setItem('navigator-tema', t); sessionStorage.setItem('mob', '1'); } } catch { /* */ } }, tema);
    const ms = await mk.newPage();
    ms.on('pageerror', (e) => konsoll.push('mobil: ' + e.message));
    await ms.goto(BASIS + '/#/');
    await ms.waitForSelector('#innhold:not([aria-busy])');
    const avvik = [];
    const mål = async (navn) => { const a = await mobilsjekk(ms); if (a.length) avvik.push(`${navn}: ${beskrivMobil(a)}`); };
    for (const [navn, hash] of TILGJ_RUTER) {
      await ms.evaluate((h) => { location.hash = h; }, hash);
      await ms.waitForFunction(() => !document.querySelector('#innhold[aria-busy]') && document.querySelector('#innhold .h1, #innhold h1'), null, { timeout: 20000 });
      if (hash.startsWith('#/datakart')) { await ventDatakart(ms, hash); await rolig(ms); }
      await mål(navn);
    }
    await ms.evaluate(() => { location.hash = '#/pakke/a-ordning'; });
    await ms.waitForSelector('#rapport-knapp');
    await ms.tap('#innst-knapp');
    await ms.waitForSelector('#innst-panel:not([hidden])');
    const ip = await ms.evaluate(() => { const r = document.querySelector('#innst-panel').getBoundingClientRect(); return { v: Math.round(r.left), h: Math.round(r.right), vb: document.documentElement.clientWidth }; });
    if (ip.v < 0 || ip.h > ip.vb) avvik.push(`Innstillinger: panelet går utenfor skjermen (${ip.v}–${ip.h} px av ${ip.vb})`);
    await mål('Innstillinger');
    await ms.keyboard.press('Escape');
    await ms.fill('#sok-felt', 'lønn');
    await ms.waitForSelector('#sok-liste [role=option]');
    await mål('søkeforslag');
    await ms.keyboard.press('Escape');
    // Megamenyen er en dialog i fullskjerm på smal skjerm (under 900 px).
    await ms.tap('#mm-knapp'); await ms.waitForSelector('#mm-dialog:not([hidden]) .mm-d-knapp'); await rolig(ms); await mål('fullmaktsområdene (dialog)'); await ms.tap('#mm-dialog [data-mm-lukk]');
    await ms.waitForSelector('#mm-dialog', { state: 'hidden' });
    await ms.tap('#rapport-knapp');
    await ms.waitForSelector('#rapport-visning');
    await mål('utskriftsvisningen (rapport)');
    await ms.keyboard.press('Escape');
    sjekk(`mobil ${enhet} [${tema}]: ingen vannrett rulling, kuttet eller overlappende tekst, og 44 px trykkflate på alle sidene`, avvik.length === 0, avvik.join(' || '));
    await mk.close();
  }
  {
    // Datakart med berøring (iPhone 13): verktøyknappene, punktene i kartet (trykk litt ved siden av et punkt) og skuffen
    const tk = await nettleser.newContext({ ...ENHETER['iPhone 13'] });
    const ts = await tk.newPage();
    ts.on('pageerror', (e) => konsoll.push('berøring: ' + e.message));
    await ts.goto(BASIS + '/#/datakart?valgt=pakke:a-ordning&nettverk=1');
    await ts.waitForSelector('.kart-skuff h2');
    await rolig(ts);
    const zoom0 = await ts.evaluate(() => document.querySelector('.kart-zoom-tall').textContent);
    await ts.tap('.kart-zoom button[aria-label="Zoom inn"]');
    await rolig(ts);
    const zoom1 = await ts.evaluate(() => document.querySelector('.kart-zoom-tall').textContent);
    await ts.tap('.kart-zoom button:text("Hele kartet")');
    await rolig(ts);
    sjekk('berøring: «Zoom inn» og «Hele kartet» virker med et trykk', zoom0 !== zoom1 && await ts.evaluate((z) => document.querySelector('.kart-zoom-tall').textContent === z, zoom0), JSON.stringify({ zoom0, zoom1 }));
    const zone = await ts.evaluate(() => {
      const vb = document.documentElement.clientWidth;
      const ut = { verktoy: [], punkt: null };
      for (const e of document.querySelectorAll('.kart-verktoy button, .kart-verktoy select, .kart-vis button, .kart-skuff button, .kart-skuff a[href]')) {
        if (!e.getClientRects().length) continue; const r = e.getBoundingClientRect();
        if (r.width < 43.5 || r.height < 43.5 || r.right > vb + 1) ut.verktoy.push(`${e.className || e.tagName} ${Math.round(r.width)}×${Math.round(r.height)}`);
      }
      return ut;
    });
    sjekk('berøring: verktøylinjen, bryterne og skuffen har minst 44 × 44 px trykkflate og får plass i bredden', zone.verktoy.length === 0, zone.verktoy.slice(0, 6).join(', '));
    // et punkt (tjeneste) i kartet: trykk 14 px til høyre for midten, utenfor selve tegningen (18 px), men innenfor 44 px.
    // Trykket skal gå til punktet nærmest (målt til kanten), ikke til et nabopunkt.
    await ts.evaluate(() => document.querySelector('.kart-flate').scrollIntoView({ block: 'center' }));
    await rolig(ts);
    const pt = await ts.evaluate(() => {
      const alle = [...document.querySelectorAll('.kart-flate .kart-s, .kart-flate .kart-n, .kart-flate .kart-pluss, .kart-flate a.kart-ext')].filter((e) => e.getClientRects().length);
      const naermest = (x, y) => { let b = null, bd = Infinity; for (const e of alle) { const r = e.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        if (Math.abs(x - cx) > Math.max(r.width, 44) / 2 || Math.abs(y - cy) > Math.max(r.height, 44) / 2) continue;
        const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom)); if (d < bd) { b = e; bd = d; } } return b; };
      for (const e of document.querySelectorAll('.kart-s[data-key^="S:"]')) {
        const r = e.getBoundingClientRect(), x = r.left + r.width / 2 + 14, y = r.top + r.height / 2;
        if (document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) !== e) continue;
        const t = document.elementFromPoint(x, y);
        if (!t || !t.closest('.kart-flate') || t.closest('button, a[href]')) continue;
        if (naermest(x, y) === e) return { x, y, key: e.dataset.key, navn: e.getAttribute('aria-label') };
      }
      return null;
    });
    const for1 = await tilstand(ts);
    if (pt) { await ts.touchscreen.tap(pt.x, pt.y); await rolig(ts); }
    const etter1 = await tilstand(ts);
    sjekk('berøring: et trykk like ved et tjenestepunkt i kartet (innenfor 44 px) velger nettopp den tjenesten og oppdaterer skuffen', !!pt && String(etter1.sel).toLowerCase() === pt.key.toLowerCase() && etter1.sel !== for1.sel && etter1.tittel !== for1.tittel && /valgt=tjeneste:/.test(etter1.hash), JSON.stringify({ pt, for: for1.sel, etter: etter1.sel, tittel: etter1.tittel }));
    // Tett kart: et trykk midt på et punkt som delvis ligger under et nabopunkt, velger punktet man traff midt på (ikke naboen øverst)
    await ts.goto(BASIS + '/#/datakart?valgt=pakke:regnskapsforer-lonn&nettverk=1');
    await ts.waitForSelector('.kart-skuff h2');
    await rolig(ts);
    await ts.evaluate(() => document.querySelector('.kart-flate').scrollIntoView({ block: 'center' }));
    await rolig(ts);
    const dekket = await ts.evaluate(() => {
      for (const e of document.querySelectorAll('.kart-flate .kart-s[data-key^="S:"]')) {
        const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        if (y < 0 || y > innerHeight) continue;
        const t = document.elementFromPoint(x, y), o = t && t.closest('.kart-s, .kart-n');
        if (o && o !== e) return { x, y, key: e.dataset.key, over: o.dataset.key };
      }
      return null;
    });
    if (dekket) { await ts.touchscreen.tap(dekket.x, dekket.y); await rolig(ts); }
    const etterD = await tilstand(ts);
    sjekk('berøring: i et tett kart velger et trykk midt på et punkt det punktet, selv om et nabopunkt ligger over', !!dekket && String(etterD.sel).toLowerCase() === dekket.key.toLowerCase(), JSON.stringify({ dekket, etter: etterD.sel }));
    // Et trykk midt på et synlig element (punkt i kartet, rad i skuffen, søketreff) skal treffe et element som faktisk dekker
    // det punktet – ikke en usynlig, forstørret trykkflate fra et naboelement (f.eks. en globuslenke til et eksternt nettsted).
    const feiltreff = (side, sel) => side.evaluate((sel) => {
      const ut = { n: 0, feil: [] };
      for (const e of document.querySelectorAll(sel)) {
        if (!e.getClientRects().length) continue; const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
        ut.n++;
        const t = document.elementFromPoint(x, y), k = t && t.closest('button, a[href]');
        if (!k || k === e || e.contains(k)) continue;
        // elementet (eller noe synlig inni det, f.eks. en rotert rute) må dekke punktet
        const dekker = [k, ...k.querySelectorAll('*')].some((d) => { const kr = d.getBoundingClientRect(); return x >= kr.left - 1 && x <= kr.right + 1 && y >= kr.top - 1 && y <= kr.bottom + 1; });   // 1 px slingringsmonn for avrunding
        if (!dekker) ut.feil.push((e.getAttribute('aria-label') || e.textContent).slice(0, 40) + ' → ' + k.className);
      }
      return ut;
    }, sel);
    const ftKart = await feiltreff(ts, '.kart-flate .kart-s, .kart-flate .kart-n');
    sjekk('berøring: et trykk midt på et punkt i kartet treffer ikke en usynlig trykkflate fra et nabopunkt', ftKart.n > 0 && ftKart.feil.length === 0, JSON.stringify({ n: ftKart.n, feil: ftKart.feil.slice(0, 4) }));
    await ts.tap('.kart-skuff .kart-skuff-hode button.kart-ikonknapp');
    await rolig(ts);
    const etter2 = await tilstand(ts);
    const skuffVises = await ts.evaluate(() => { const h = document.querySelector('.kart-skuff h2'); return !!h && h.checkVisibility(); });
    sjekk('berøring: «Lukk detaljpanelet» i skuffen virker med et trykk (skuffen skjules, valget står)', etter2.sel === etterD.sel && /[?&]d=0/.test(etter2.hash) && !skuffVises, JSON.stringify({ sel: etter2.sel, hash: etter2.hash, skuffVises }));
    // skuffen med tjenesterader som har nettsidelenke, og søketreff med globuslenke
    await ts.goto(BASIS + '/#/datakart?valgt=pakke:regnskapsforer-lonn&nettverk=1');
    await ts.waitForSelector('.kart-skuff h2');
    await rolig(ts);
    const forsteRad = await ts.$('.kart-skuff li:has(a.kart-ext-liten) > button.kart-rad');
    if (forsteRad) { await forsteRad.scrollIntoViewIfNeeded(); await rolig(ts); }
    const ftSkuff = await feiltreff(ts, '.kart-skuff li:has(a.kart-ext-liten) > button.kart-rad');
    const radTrykk = await ts.evaluate(() => { const b = [...document.querySelectorAll('.kart-skuff li:has(a.kart-ext-liten) > button.kart-rad')].find((e) => { const r = e.getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; });
      if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width * 0.3, y: r.top + r.height / 2, navn: b.querySelector('.kart-rad-navn').textContent }; });
    let faner = 0; const fane = () => faner++; tk.on('page', fane);
    if (radTrykk) { await ts.touchscreen.tap(radTrykk.x, radTrykk.y); await rolig(ts); await ts.waitForTimeout(150); }
    tk.off('page', fane);
    const etter3 = await tilstand(ts);
    sjekk('berøring: et trykk på en tjenesterad med nettsidelenke i skuffen velger tjenesten (åpner ikke nettsiden)', ftSkuff.n > 0 && ftSkuff.feil.length === 0 && !!radTrykk && faner === 0 && /valgt=tjeneste:/.test(etter3.hash) && etter3.tittel.includes(radTrykk.navn),
      JSON.stringify({ n: ftSkuff.n, feil: ftSkuff.feil.slice(0, 3), radTrykk, faner, hash: etter3.hash, tittel: etter3.tittel }));
    const sokFelt = await ts.$('#sok-felt');
    let ftSok = null;
    if (sokFelt && await sokFelt.isVisible()) {
      await sokFelt.fill('lønn');
      await ts.waitForSelector('.kart-treff-b', { state: 'visible' }).catch(() => {});
      await rolig(ts);
      ftSok = await feiltreff(ts, '.kart-treff-b');
    }
    sjekk('berøring: et trykk på et søketreff treffer treffknappen, ikke globuslenken ved siden av', !!ftSok && ftSok.n > 0 && ftSok.feil.length === 0, JSON.stringify(ftSok && { n: ftSok.n, feil: ftSok.feil.slice(0, 3) }));
    await bilde(ts, '40-mobil-datakart-beroring');
    await tk.close();
  }

  // ---------- toppfeltet, «Data for», «Detaljert visning» og «Vis alt innhold» ----------
  {
    const TEMAER = ['petrol', 'kontrollrom', 'raster', 'kartotek'];
    const vk = await nettleser.newContext({ viewport: { width: 1440, height: 1000 } });
    const vs = await vk.newPage();
    const vfeil = [];
    vs.on('pageerror', (e) => vfeil.push(e.message));
    const klar = (s) => s.waitForSelector('#innhold:not([aria-busy]) .h1');
    const meldt = (s, re) => s.waitForFunction((r) => new RegExp(r).test(document.querySelector('#melding').textContent), re, { timeout: 3000 }).then(() => true, () => false);
    await vs.goto(BASIS + '/#/pakker'); await klar(vs);
    const midt = await vs.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { sok: [r('.sok').left, r('.sok').right], merke: r('.merke').right, velg: r('.topp-velg').left }; });
    await vs.goto(BASIS + '/#/');
    await klar(vs); await vs.waitForSelector('[data-velg-for]');
    // toppfeltet: navn, søk og Innstillinger; søkefeltet fyller resten; ingen «Data for» eller «Om dataene» der
    const t0 = await vs.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect(), k = document.querySelector('#innst-knapp');
      return { merke: r('.merke').right, velg: [r('.topp-velg').left, r('.topp-velg').right], knapp: [r('#innst-knapp').left, r('#innst-knapp').right, r('#innst-knapp').height],
        topp: document.querySelector('.topp').innerText, navn: k.textContent.trim(), popup: k.getAttribute('aria-haspopup'), apen: k.getAttribute('aria-expanded'), boble: k.dataset.boble, besk: k.getAttribute('aria-describedby'), borte: !document.querySelector('#innst-prikk, #utvalg, #detaljert-topp'),
        omBunn: !!document.querySelector('#bunn-data a[href="/om"]') && /Versjon \d+\.\d+\.\d+/.test(document.querySelector('#bunn-data').textContent), omForside: !!document.querySelector('#innhold .forside-om a[href="/om"]'), ramme: getComputedStyle(k).borderTopWidth, flate: getComputedStyle(k).backgroundColor, ikon: (() => { const g = k.querySelector('svg'), c = getComputedStyle(g); return [g.getBoundingClientRect().width, c.stroke]; })(), tekst: k.querySelector('.innst-tekst').getBoundingClientRect().width, bredde: k.getBoundingClientRect().width };
    });
    sjekk('toppfeltet: søkefeltet fyller plassen mellom navnet og velgeren, og språket, Min side og Innstillinger står rett etter den', midt.sok[0] - midt.merke < 30 && midt.velg - midt.sok[1] < 30 && midt.sok[1] - midt.sok[0] > 440 && t0.knapp[0] - t0.velg[1] < 130 && t0.knapp[2] >= 44, JSON.stringify([midt, t0]));
    sjekk('Innstillinger-knappen: bare tannhjulet (3D), uten ramme og flate, og 44 × 44 px', t0.ramme === '0px' && t0.flate === 'rgba(0, 0, 0, 0)' && t0.ikon[0] === 28 && t0.tekst <= 1 && t0.bredde === 44, JSON.stringify([t0.ramme, t0.flate, t0.ikon, t0.tekst, t0.bredde]));
    sjekk('toppfeltet: verken «Data for» eller «Om dataene» (lenken står på forsiden og i bunnteksten)', !/Data for|Om dataene/.test(t0.topp) && t0.omBunn && t0.omForside, t0.topp.replace(/\s+/g, ' '));
    sjekk('Innstillinger-knappen: navn, aria-haspopup, aria-expanded og forklaringsboble; prikken, brikken «Data for» og bryteren i filterraden finnes ikke', t0.navn === 'Innstillinger' && t0.popup === 'dialog' && t0.apen === 'false' && !!t0.boble && !t0.besk && t0.borte, JSON.stringify(t0));
    // Innstillinger: «Data for» øverst, så «Detaljert visning» og «Ekstra tilgjengelig visning»; spor til venstre for etiketten
    await vs.hover('#innst-knapp'); await vs.waitForSelector('#boble:not([hidden])');
    await vs.click('#innst-knapp');
    await vs.waitForSelector('#innst-panel:not([hidden])');
    const panel = await vs.evaluate(() => ({
      overskrifter: [...document.querySelectorAll('#innst-panel > *')].map((e) => (e.querySelector('legend') || {}).textContent || [...e.querySelectorAll('.bryter .radio-tittel')].map((x) => x.textContent).join('+')).filter(Boolean),
      valg: [...document.querySelectorAll('#ig-for .radio')].map((l) => { const i = l.querySelector('input'); return [i.value, l.querySelector('.radio-tittel').textContent, i.checked, !!l.querySelector('svg[aria-hidden="true"]'), document.getElementById(i.getAttribute('aria-describedby')).textContent]; }),
      fokus: document.activeElement.value, apen: document.querySelector('#innst-knapp').getAttribute('aria-expanded'), boble: document.querySelector('#boble').checkVisibility(),
      detaljert: [document.querySelector('#detaljert-bryter').checked, document.querySelector('#detaljert-bryter').getAttribute('role')] }));
    sjekk('Innstillinger: «Data for» øverst, så «Detaljert visning» og «Ekstra tilgjengelig visning», så fargetema', panel.overskrifter.slice(0, 3).join('|') === 'Data for|Detaljert visning+Ekstra tilgjengelig visning|Fargetema', JSON.stringify(panel.overskrifter));
    sjekk('«Data for»: Virksomheter, Privatpersoner og Alle (standard), med ikon og én kort forklaring hver', panel.valg.map((x) => x[0] + ':' + x[1]).join('|') === 'virksomhet:Virksomheter|person:Privatpersoner|alle:Alle standard' && panel.valg[2][2] && panel.valg.every((x) => x[3] && x[4] && x[4].split('.').length === 2) && panel.fokus === 'alle', JSON.stringify(panel));
    sjekk('Innstillinger-knappen: et klikk åpner panelet (aria-expanded) og lukker boblen', panel.apen === 'true' && !panel.boble, JSON.stringify([panel.apen, panel.boble]));
    sjekk('«Detaljert visning» er på som standard, i Innstillinger (role="switch")', panel.detaljert.join() === 'true,switch', panel.detaljert.join());
    if (BILDER) await vs.screenshot({ path: path.join(BILDER, '80-innstillinger-data-for.png') });
    // velg Virksomheter med tastaturet: skjermlesermeldingen og fokus
    await vs.keyboard.press('ArrowUp'); await vs.keyboard.press('ArrowUp');
    const sagt = await meldt(vs, '^Viser bare innhold for virksomheter\\.$');
    await rolig(vs);
    const etterValg = await vs.evaluate(() => ({ fokus: document.activeElement.value, apen: !document.querySelector('#innst-panel').hidden }));
    await vs.keyboard.press('Escape');
    const b1 = await vs.evaluate(() => ({ fokus: document.activeElement.id, boble: document.querySelector('#boble').checkVisibility(), lagret: localStorage.getItem('navigator-for') }));
    sjekk('«Data for»: endringen meldes med aria-live, og fokus blir i panelet', sagt && etterValg.fokus === 'virksomhet' && etterValg.apen, JSON.stringify([sagt, etterValg]));
    sjekk('Esc lukker Innstillinger og gir fokus tilbake uten at boblen legger seg over, og valget er lagret', b1.fokus === 'innst-knapp' && !b1.boble && b1.lagret === 'virksomhet', JSON.stringify(b1));
    await dataFor(vs, 'person');
    // «Vis alt innhold»: pakken er skjult med «Data for», men åpnet direkte
    await vs.evaluate(() => { location.hash = '#/pakke/a-ordning'; });
    await vs.waitForSelector('#innhold .varsel [data-for-alle]');
    const s1 = await vs.evaluate(() => { const v = document.querySelector('#innhold .varsel'); return { varsel: v.textContent.replace(/\s+/g, ' '), knapp: v.querySelector('button').textContent, h1: document.querySelector('#innhold .h1').textContent, tilganger: document.querySelectorAll('#innhold [aria-labelledby="tilg-t"] .rad').length }; });
    sjekk('«Vis alt innhold»: en pakke som «Data for» skjuler, viser varselet med knappen', s1.h1 === 'A-ordningen' && s1.knapp === 'Vis alt innhold' && /skjult med innstillingene dine \(data for privatpersoner\)/.test(s1.varsel), JSON.stringify(s1));
    await vs.focus('#innhold .varsel [data-for-alle]'); await vs.keyboard.press('Enter');
    const sagtVis = await meldt(vs, '^Viser alt innhold\\.$');
    await vs.waitForFunction(() => !document.querySelector('#innhold .varsel [data-for-alle]') && document.querySelectorAll('#innhold [aria-labelledby="tilg-t"] .rad').length > 1);
    await rolig(vs);
    const s2 = await vs.evaluate(() => ({ hash: adr(), h1: document.querySelector('#innhold .h1').textContent, fokus: document.activeElement === document.querySelector('#innhold .h1'), lagret: localStorage.getItem('navigator-for'),
      omrader: Number(document.querySelector('#mm-antall').firstChild.textContent), tilganger: document.querySelectorAll('#innhold [aria-labelledby="tilg-t"] .rad').length }));
    sjekk('«Vis alt innhold»: samme side uten varsel, «Data for» er Alle (alle områdene i menyen), det meldes, og fokus går til overskriften', sagtVis && s2.hash === '#/pakke/a-ordning' && s2.h1 === 'A-ordningen' && s2.fokus && s2.lagret === 'alle' && s2.omrader === 46 && s2.tilganger === 8, JSON.stringify([sagtVis, s2]));
    await dataFor(vs, 'person');
    await vs.waitForSelector('#innhold .varsel [data-for-alle]');
    await vs.reload(); await klar(vs);
    sjekk('«Data for» huskes etter omlasting, og varselet med «Vis alt innhold» kommer igjen', await vs.evaluate(() => !!document.querySelector('#innhold .varsel [data-for-alle]') && document.querySelector('#innst-panel input[name="for"]:checked').value === 'person'));
    await vs.click('#innhold .varsel [data-for-alle]');
    await vs.waitForFunction(() => !document.querySelector('#innhold .varsel [data-for-alle]'));

    // «Detaljert visning» av og på i Innstillinger: ikonrekken eller listen i detaljkortet, «Flere opplysninger (N)» og tannhjulet
    await vs.waitForSelector('#hoyre .k-slik');
    const visning = () => vs.evaluate(() => {
      const v = (s) => { const e = document.querySelector(s); return !!e && e.checkVisibility(); }, k = document.querySelector('#innst-knapp'), it = document.querySelector('.innst-tekst').getBoundingClientRect();
      return { kompakt: document.documentElement.classList.contains('kompakt'), liste: v('#hoyre .k-slik'), rekke: v('#hoyre .k-gis-rekke'), knapp: v('#innhold .flere-knapp'), felter: v('#pakke-flere'), tekst: it.width > 20, navn: k.textContent.trim(), b: [k.getBoundingClientRect().width, k.getBoundingClientRect().height],
        to: String(document.querySelector('#detaljert-bryter').checked), lagret: localStorage.getItem('navigator-detaljert'), fokus: document.activeElement.id };
    });
    const v1 = await visning();
    const linjer = await vs.$$eval('#hoyre .k-slik li', (l) => l.map((x) => x.textContent + ''));
    sjekk('detaljert visning: «Slik gis tilgangen» som liste med én kort setning per linje, i stedet for ikonrekken', v1.liste && !v1.rekke && linjer.length >= 1 && linjer.length < 5 && linjer[0] === 'Følger av roller i Enhetsregisteret.' && !linjer.some((x) => /Gjelder ikke/.test(x)), JSON.stringify([v1, linjer]));
    sjekk('detaljert visning: feltene på pakkesiden står fremme uten knapp, og Innstillinger er bare tannhjulet', !v1.knapp && v1.felter && !v1.tekst && !v1.kompakt, JSON.stringify(v1));
    const rullFor = await vs.evaluate(() => { document.querySelector('#innhold .h1').dataset.merke = 'x'; return true; });
    await vs.click('#innst-knapp'); await vs.focus('#detaljert-bryter'); await vs.keyboard.press('Space');
    const sagtKompakt = await meldt(vs, '^Detaljert visning er av\\.');
    const v2 = await visning();
    sjekk('kompakt visning: bryteren i Innstillinger (Mellomrom) slår av, lagres og meldes, og fokus blir stående uten at siden tegnes på nytt', rullFor && sagtKompakt && v2.kompakt && v2.to === 'false' && v2.lagret === '0' && v2.fokus === 'detaljert-bryter' && await vs.evaluate(() => document.querySelector('#innhold .h1').dataset.merke === 'x'), JSON.stringify([sagtKompakt, v2]));
    await vs.keyboard.press('Escape');
    sjekk('kompakt visning: bare tannhjulet, med navnet «Innstillinger» for skjermlesere og minst 44 × 44 px', !v2.tekst && v2.navn === 'Innstillinger' && v2.b.every((x) => x >= 44), JSON.stringify(v2));
    await vs.mouse.move(5, 5); await vs.hover('#innst-knapp'); await vs.waitForSelector('#boble:not([hidden])');
    sjekk('kompakt visning: tannhjulet har forklaringsboble', /^Innstillinger/.test(await vs.textContent('#boble')), await vs.textContent('#boble'));
    await vs.mouse.move(5, 5);
    const fk1 = await vs.evaluate(() => { const k = document.querySelector('#innhold .flere-knapp'); return [k.textContent, k.getAttribute('aria-expanded'), document.getElementById(k.getAttribute('aria-controls')).checkVisibility()]; });
    await vs.focus('#innhold .flere-knapp'); await vs.keyboard.press('Enter');
    const fk2 = await vs.evaluate(() => { const k = document.querySelector('#innhold .flere-knapp'), i = document.getElementById(k.getAttribute('aria-controls')); return [k.getAttribute('aria-expanded'), i.checkVisibility(), i.textContent, document.activeElement === k]; });
    sjekk('kompakt visning: «Flere opplysninger (3)» på pakkesiden viser feltene (aria-expanded)', v2.rekke && !v2.liste && fk1.join() === 'Flere opplysninger (3),false,false' && fk2[0] === 'true' && fk2[1] && fk2[3] && /Kan delegeres · kan tildeles · urn:altinn:accesspackage:a-ordning/.test(fk2[2]), JSON.stringify([fk1, fk2]));
    if (BILDER) await vs.screenshot({ path: path.join(BILDER, '82-kompakt-pakke.png') });
    await vs.evaluate(() => { location.hash = '#/rolle/daglig-leder'; });
    await vs.waitForSelector('#rolle-flere', { state: 'attached' });
    const fr = await vs.evaluate(() => { const k = document.querySelector('#hoyre .flere-knapp'); return [k.textContent, document.querySelector('#rolle-flere').checkVisibility(), document.querySelectorAll('#rolle-flere .felt-rad').length]; });
    await vs.click('#hoyre .flere-knapp');
    sjekk('kompakt visning: «Flere opplysninger (2)» på rollesiden', fr.join() === 'Flere opplysninger (2),false,2' && await vs.isVisible('#rolle-flere'), JSON.stringify(fr));
    await vs.emulateMedia({ media: 'print' });
    sjekk('utskrift: feltene bak «Flere opplysninger» er med, uten knappen', await vs.evaluate(() => { document.querySelector('#hoyre .flere-knapp').setAttribute('aria-expanded', 'false'); return document.querySelector('#rolle-flere').checkVisibility() && !document.querySelector('#hoyre .flere-knapp').checkVisibility(); }));
    await vs.emulateMedia({ media: 'screen' });
    await vs.reload(); await klar(vs);
    sjekk('kompakt visning huskes etter omlasting', await vs.evaluate(() => document.documentElement.classList.contains('kompakt') && !document.querySelector('#detaljert-bryter').checked));
    // bryteren slår på igjen, og «Nullstill» gir standard tilbake
    await vs.click('#innst-knapp');
    await vs.click('label:has(#detaljert-bryter) .bryter-spor');
    const v3 = await vs.evaluate(() => [document.documentElement.classList.contains('kompakt'), document.querySelector('#detaljert-bryter').checked, localStorage.getItem('navigator-detaljert')].join());
    await vs.click('label:has(#detaljert-bryter) .bryter-spor');
    await vs.click('#nullstill'); await rolig(vs);
    const v4 = await vs.evaluate(() => [document.documentElement.classList.contains('kompakt'), document.querySelector('#detaljert-bryter').checked, localStorage.getItem('navigator-detaljert')].join());
    sjekk('«Detaljert visning» slås på igjen i Innstillinger, og «Nullstill innstillinger» slår den på', v3 === 'false,true,1' && v4 === 'false,true,', JSON.stringify([v3, v4]));
    // gamle og ugyldige lagrede valg og gamle lenker
    const gammel = await nettleser.newContext({ viewport: { width: 1440, height: 900 } });
    await gammel.addInitScript(() => { try { if (!sessionStorage.getItem('g')) { localStorage.setItem('navigator-ikon-tekst', '1'); localStorage.setItem('navigator-detaljert', 'tull'); localStorage.setItem('navigator-for', 'Virksomhet'); localStorage.setItem('navigator-sektor', 'privat'); sessionStorage.setItem('g', '1'); } } catch { /* */ } });
    const gs2 = await gammel.newPage();
    await gs2.goto(BASIS + '/?versjon=2&a2=1#/pakke/a-ordning?sektor=privat'); await klar(gs2);
    const gl = await gs2.evaluate(() => ({ ekstra: document.querySelector('#tilgjengelig-bryter').checked, detaljert: document.querySelector('#detaljert-bryter').checked, for: document.querySelector('#innst-panel input[name="for"]:checked').value, gamle: ['navigator-ikon-tekst', 'navigator-sektor'].filter((k) => localStorage.getItem(k) !== null), h1: document.querySelector('#innhold .h1').textContent, adr: location.search + adr() }));
    sjekk('gamle lagrede valg og lenker tåles: «Vis forklaringer som tekst» gir «Ekstra tilgjengelig visning», ukjente verdier gir standard', gl.ekstra && gl.detaljert && gl.for === 'alle' && !gl.gamle.length && gl.h1 === 'A-ordningen' && gl.adr === '#/pakke/a-ordning', JSON.stringify(gl));
    await gammel.close();

    // etikettlinjen: ett ikon foran hvert ledd (pynt), samme tekst som før
    for (const [hash, tekst, ikoner] of [['#/pakke/a-ordning', 'Tilgangspakke · Virksomhet', 2], ['#/pakke/innbygger-kultur', 'Tilgangspakke · Privatperson', 2], ['#/omrade/personale', 'Fullmaktsområde · Virksomhet · Allment', 2],
      ['#/tjeneste/ske-arbeidsgiverkontroll', 'Tjeneste · Skatteetaten', 2], ['#/rolle/daglig-leder', 'Rolle i Enhetsregisteret', 1], ['#/eier/skatteetaten', 'Tjenesteeier', 1], ['#/enkelttilganger', 'Enkelttilganger · data for alle', 2], ['#/pakker', 'Tilgangspakker · data for alle', 2]]) {
      await vs.evaluate((h) => { location.hash = h; }, hash);
      await vs.waitForFunction((t) => (document.querySelector('#innhold .etikett') || {}).textContent === t, tekst, { timeout: 5000 }).catch(() => {});
      const e = await vs.evaluate(() => { const p = document.querySelector('#innhold .etikett'), ik = [...p.querySelectorAll('.et-ik')]; return { tekst: p.textContent, n: ik.length, pynt: ik.every((x) => x.getAttribute('aria-hidden') === 'true' && getComputedStyle(x).backgroundColor === 'rgba(0, 0, 0, 0)' && !x.dataset.boble), str: ik.map((x) => Math.round(x.querySelector('svg').getBoundingClientRect().width)), ulike: new Set(ik.map((x) => x.innerHTML)).size }; });
      sjekk(`etikettlinjen på ${hash}: «${tekst}» med 3D-ikon foran leddene (20 px, uten bakgrunn, aria-hidden)`, e.tekst === tekst && e.n === ikoner && e.ulike === ikoner && e.pynt && e.str.every((x) => x === 20), JSON.stringify(e));
    }
    await vs.evaluate(() => { location.hash = '#/pakke/a-ordning'; });
    await vs.waitForSelector('#hoyre .k-etikett');
    sjekk('detaljkortets etikettrad har dokumentikonet foran «Tjeneste»', await vs.evaluate(() => document.querySelector('#hoyre .k-etikett-t .et-ik svg') && /^Tjeneste/.test(document.querySelector('#hoyre .k-etikett-t').textContent)));

    // tallmerkene: hvite (flatefargen) med kant i --l3, i menyen, overskriftene og «Gis også av», med kontrast i alle temaene
    await vs.click('#mm-knapp'); await vs.hover('.mm-omr[data-omrade="personale"]'); await vs.waitForSelector('.mm-f-under .tallmerke');
    for (const tema of TEMAER) {
      const tm = await vs.evaluate((t) => {
        document.documentElement.setAttribute('data-tema', t);
        const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const rgb = (v) => { c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
        const L = (v) => { const [r, g, b] = rgb(v).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const rot = getComputedStyle(document.documentElement), like = (a, b) => rgb(a).join() === rgb(b).join();
        const ut = {};
        for (const s of ['.mm-gtittel .tall', '.mm-omr .tall', '.mm-pakke .tall', '.mm-f-under .tallmerke', '.kort-hode .tallmerke', '.blokk-tittel .tallmerke', '#hoyre .ogsa-hode .tallmerke']) {
          const e = document.querySelector(s); if (!e) { ut[s] = 'mangler'; continue; }
          const k = getComputedStyle(e), a = L(k.color), b = L(k.backgroundColor);
          if (!like(k.backgroundColor, rot.getPropertyValue('--surface')) || !like(k.borderTopColor, rot.getPropertyValue('--l3')) || k.borderTopStyle !== 'solid' || (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 4.5) ut[s] = [k.backgroundColor, k.borderTopColor, k.color];
        }
        return ut;
      }, tema);
      sjekk(`tallmerker [${tema}]: flatefarge med kant, minst 4,5:1`, !Object.keys(tm).length, JSON.stringify(tm));
    }
    await vs.keyboard.press('Escape');
    sjekk('toppfelt og visning: ingen JavaScript-feil', vfeil.length === 0, vfeil.join(' | '));
    await vk.close();

    // bredder ned til 320 px: ingen vannrett rulling, tannhjulet får plass, og bryterne har sporet til venstre for etiketten
    for (const [bredde, touch] of [[1024, false], [768, true], [390, true], [320, true]]) {
      const bk2 = await nettleser.newContext({ viewport: { width: bredde, height: 844 }, hasTouch: touch, isMobile: touch });
      await bk2.addInitScript(() => { try { localStorage.setItem('navigator-for', 'virksomhet'); } catch { /* */ } });
      const bs = await bk2.newPage();
      for (const hash of ['#/', '#/pakke/a-ordning/ske-arbeidsgiverkontroll', '#/datakart']) {
        await bs.goto(BASIS + '/' + hash); await klar(bs); await rolig(bs);
        const m = await bs.evaluate(() => { const k = document.querySelector('#innst-knapp').getBoundingClientRect(); return { rull: document.documentElement.scrollWidth - document.documentElement.clientWidth, knapp: [k.width, k.height], inne: k.left >= 0 && k.right <= document.documentElement.clientWidth }; });
        sjekk(`${bredde} px, ${hash}: ingen vannrett rulling, og tannhjulet er 44 × 44 px og får plass`, m.rull <= 0 && m.inne && m.knapp.join() === '44,44', JSON.stringify(m));
      }
      await bs.click('#innst-knapp'); await bs.waitForSelector('#innst-panel:not([hidden])');
      const br = await bs.evaluate(() => ({ venstre: [...document.querySelectorAll('.bryter')].filter((b) => b.checkVisibility()).map((b) => b.querySelector('.bryter-spor').getBoundingClientRect().right <= b.querySelector('.bryter-spor').nextElementSibling.getBoundingClientRect().left),
        rull: document.documentElement.scrollWidth - document.documentElement.clientWidth, panel: (() => { const r = document.querySelector('#innst-panel').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })(), hoyde: Math.min(...[...document.querySelectorAll('#ig-for .radio, #innst-panel .bryter')].map((e) => e.getBoundingClientRect().height)) }));
      sjekk(`${bredde} px: bryterne har sporet til venstre for etiketten, også i Innstillinger, som får plass i vinduet`, br.venstre.length >= 2 && br.venstre.every(Boolean) && br.rull <= 0 && br.panel && br.hoyde >= 44, JSON.stringify(br));
      await rolig(bs);
      const brudd = await tilgjengelighet(bs);
      sjekk(`tilgjengelighet: Innstillinger med «Data for» ved ${bredde} px`, brudd.length === 0, beskrivBrudd(brudd));
      if (BILDER) await bs.screenshot({ path: path.join(BILDER, `83-innstillinger-${bredde}.png`) });
      await bk2.close();
    }
    // tilgjengelighet i kompakt visning, med «Data for», i lyst og mørkt tema, og forced-colors
    for (const tema of ['petrol', 'kontrollrom']) {
      const ak2 = await nettleser.newContext({ viewport: { width: 1440, height: 1000 } });
      await kompakt(ak2);
      await ak2.addInitScript((t) => { try { localStorage.setItem('navigator-tema', t); localStorage.setItem('navigator-for', 'virksomhet'); } catch { /* */ } }, tema);
      const as2 = await ak2.newPage();
      for (const hash of ['#/', '#/pakke/a-ordning', '#/rolle/daglig-leder', '#/datakart']) {
        await as2.goto(BASIS + '/' + hash); await klar(as2); await as2.waitForTimeout(600);
        const brudd = await tilgjengelighet(as2);
        sjekk(`tilgjengelighet [${tema}], kompakt visning med «Data for»: ${hash}`, brudd.length === 0, beskrivBrudd(brudd));
      }
      await ak2.close();
    }
    const fc2 = await nettleser.newContext({ viewport: { width: 1440, height: 900 }, forcedColors: 'active' });
    await fc2.addInitScript(() => { try { localStorage.setItem('navigator-for', 'virksomhet'); } catch { /* */ } });
    const fs3 = await fc2.newPage();
    await fs3.goto(BASIS + '/#/pakke/a-ordning'); await klar(fs3);
    const fcv = await fs3.evaluate(() => { const g = (s) => getComputedStyle(document.querySelector(s)); return [g('.tallmerke').borderTopStyle, g('label:has(#detaljert-bryter) .bryter-spor').borderTopStyle].join(); });
    sjekk('forced-colors: tallmerkene og bryteren er synlige', fcv === 'solid,solid', fcv);
    await fc2.close();
  }

  // ---------- «Data for» på alt innhold, ikoner og boble i søket, filterraden, forced-colors og utskrift ----------
  {
    const klarK = (s) => s.waitForSelector('#innhold:not([aria-busy]) .h1');
    const nySide = async (valg = {}, lagret = {}) => {
      const c = await nettleser.newContext({ viewport: { width: 1440, height: 900 }, ...valg });
      await c.addInitScript((l) => { try { if (sessionStorage.getItem('satt')) return; for (const [k, v] of Object.entries(l)) localStorage.setItem(k, v); sessionStorage.setItem('satt', '1'); } catch { /* */ } }, lagret);
      return c.newPage();
    };
    const gaaK = async (s, hash) => { await s.goto('about:blank'); await s.goto(BASIS + '/' + hash); await klarK(s); await rolig(s); };
    const kfeil = [];

    // rollelisten, siden til tjenesteeieren og rollesiden følger «Data for»
    const antEier = {}, antRolle = {};
    for (const [f, n, ord, uten] of [['alle', 41, /Enhetsregisteret, Privatperson fra Folkeregisteret, Konkursbo/, /^$/], ['virksomhet', 40, /Enhetsregisteret og Konkursbo/, /Privatperson|[Vv]ergemål|dødsbo/], ['person', 1, /^Privatperson fra Folkeregisteret/, /Enhetsregisteret|Konkursbo/]]) {
      const s = await nySide({}, { 'navigator-for': f });
      s.on('pageerror', (e) => kfeil.push(e.message));
      await gaaK(s, '#/rolleliste');
      const rl = await s.evaluate(() => ({ ingress: document.querySelector('#innhold .ingress').textContent, rader: [...document.querySelectorAll('#innhold a.rad')].filter((r) => !r.closest('[aria-labelledby=lr-vergemal], [aria-labelledby=lr-dodsbo]')).length, fakta: document.querySelector('#innhold .fakta').innerText.replace(/\s+/g, ' ') }));
      const nk = await s.evaluate(async (g) => (await (await fetch('/api/meta?for=' + g)).json()).utvalg.roller, f);
      sjekk(`«Data for» [${f}]: rollelisten viser ${n} ${n === 1 ? 'rolle' : 'roller'} som /api/meta, og teksten nevner bare dem`, rl.rader === n && nk === n && ord.test(rl.ingress) && (uten.source === '^$' || !uten.test(rl.ingress + rl.fakta)) && !/\b0 /.test(rl.fakta), JSON.stringify([rl, nk]));
      await gaaK(s, '#/eier/skatteetaten');
      antEier[f] = await s.evaluate(() => Number(document.querySelector('#innhold .fakta').textContent.match(/\d+/)[0]));
      await gaaK(s, '#/rolle/daglig-leder');
      antRolle[f] = await s.evaluate(() => { const v = document.querySelector('#innhold .varsel'); return { varsel: v ? v.textContent.replace(/\s+/g, ' ') : '', knapp: !!document.querySelector('#innhold .varsel [data-for-alle]') }; });
      await s.context().close();
    }
    sjekk('«Data for»: siden til en tjenesteeier viser bare tjenestene som gjelder', antEier.person > 0 && antEier.person < antEier.alle && antEier.virksomhet > 0 && antEier.virksomhet < antEier.alle, JSON.stringify(antEier));
    sjekk('«Data for»: en rolle som er skjult, viser varselet med «Vis alt innhold», ellers ikke', /Rollen er skjult med innstillingene dine/.test(antRolle.person.varsel) && antRolle.person.knapp && !antRolle.alle.knapp && !antRolle.virksomhet.knapp, JSON.stringify(antRolle));

    // søkeforslagene: ikon etter rolletype, og boblen for «E» når treffet er valgt med piltastene
    const ss = await nySide();
    ss.on('pageerror', (e) => kfeil.push(e.message));
    await gaaK(ss, '#/');
    await ss.fill('#sok-felt', 'arbeidsgiverkontroll');
    await ss.waitForSelector('#sok-liste [role="option"] .enk-ikon');
    const valgtE = () => ss.evaluate(() => { const v = document.querySelector('#sok-liste [role="option"][aria-selected="true"]'), b = document.querySelector('#boble'); return { e: !!v && !!v.querySelector('.enk-ikon'), boble: b && b.checkVisibility() ? b.textContent : '', fokus: document.activeElement.id, panel: !document.querySelector('#sok-panel').hidden }; });
    let e1 = null;
    for (let i = 0; i < 15 && !(e1 && e1.e); i++) { await ss.keyboard.press('ArrowDown'); e1 = await valgtE(); }
    if (BILDER) await ss.screenshot({ path: path.join(BILDER, '90-sok-boble.png') });
    sjekk('søkeforslag: «E» på treffet som er valgt med piltastene, viser forklaringen, og fokus blir i feltet', e1.e && e1.boble === 'Enkelttilgang: kan delegeres som enkelttilgang.' && e1.fokus === 'sok-felt', JSON.stringify(e1));
    await ss.keyboard.press('Escape');
    const e2 = await valgtE();
    sjekk('søkeforslag: Esc lukker forklaringen', e2.boble === '', JSON.stringify(e2));
    await ss.keyboard.press('Escape');
    const treffIkon = async (ord, navn) => { await gaaK(ss, '#/sok/' + encodeURIComponent(ord)); return ss.evaluate((n) => { const r = [...document.querySelectorAll('#innhold a.rad')].find((x) => x.textContent.includes(n) && /#\/rolle\//.test(adr(x.getAttribute('href')))); return r && r.querySelector('.rad-ik svg').innerHTML; }, navn); };
    const ikDl = await treffIkon('daglig leder', 'Daglig leder'), ikPp = await treffIkon('privatperson', 'Privatperson');
    await gaaK(ss, '#/rolleliste');
    const ikL = await ss.evaluate(() => ['daglig-leder', 'privatperson'].map((id) => document.querySelector(`#innhold a.rad[href="/rolle/${id}"] .rad-ik svg`).innerHTML));
    sjekk('søketreff for roller har samme ikon som i rollelisten: ID-kort for Enhetsregisteret og person for Privatperson', !!ikDl && !!ikPp && ikDl === ikL[0] && ikPp === ikL[1] && ikDl !== ikPp, JSON.stringify([ikDl, ikPp, ikL]).slice(0, 400));

    // ikonene i megamenyen, dokumentikonet i listene i Datakart, og «i» i «Om figurene»
    await gaaK(ss, '#/pakke/a-ordning');
    await ss.click('#mm-knapp'); await ss.hover('.mm-omr[data-omrade="personale"]'); await ss.waitForSelector('.mm-pakke .rad-ik svg');
    const mmI = await ss.evaluate(() => { const r = [...document.querySelectorAll('.mm-pakke')].filter((x) => x.checkVisibility()); return { n: r.length, med: r.filter((x) => { const i = x.querySelector('.rad-ik'); return i && i.getAttribute('aria-hidden') === 'true' && Math.round(i.querySelector('svg').getBoundingClientRect().width) === 17; }).length }; });
    sjekk('megamenyen: hver tilgangspakke har eskeikonet (pynt, 17 px)', mmI.n > 5 && mmI.med === mmI.n, JSON.stringify(mmI));
    await ss.keyboard.press('Escape');
    await gaaK(ss, '#/datakart?visning=eiere');
    await ss.waitForSelector('button.ov-celle');
    await ss.click('button.ov-celle'); await ss.waitForSelector('.ov-tj-navn');
    const tjI = await ss.evaluate(() => { const r = [...document.querySelectorAll('.ov-tj-navn')]; return { n: r.length, ok: r.every((x) => { const i = x.querySelector('.rad-ik svg'), a = x.querySelector('a').getBoundingClientRect(); return i && i.getBoundingClientRect().right <= a.left && !x.querySelector('a .rad-ik'); }), om: !!document.querySelector('.kart-om svg circle') }; });
    sjekk('Datakart: tjenestene i listen under «Hvem eier hva» har dokumentikonet foran navnet', tjI.n > 0 && tjI.ok, JSON.stringify(tjI));
    sjekk('Datakart: «Om figurene» har informasjonsikonet (sirkel med i)', tjI.om, JSON.stringify(tjI));
    if (BILDER) await ss.screenshot({ path: path.join(BILDER, '91-eiere-liste.png'), fullPage: true });
    const us = await ss.evaluate(() => [...document.querySelectorAll('.ov-tj .enk-fest')].map((e) => { const r = document.createRange(); r.selectNodeContents(e.firstChild); return r.getBoundingClientRect().width; }));
    sjekk('«E» etter en understreket lenke: understrekingen slutter ved navnet (mellomrommet har ingen bredde)', us.length > 0 && us.every((x) => x === 0), JSON.stringify(us.slice(0, 5)));
    await ss.context().close();

    // filterraden: brødsmulene og visningsvalgene overlapper ikke
    for (const bredde of [1440, 1200, 1024, 960]) {
      const s = await nySide({ viewport: { width: bredde, height: 900 } }, { 'navigator-for': 'virksomhet' });
      await gaaK(s, '#/pakke/a-ordning/ske-arbeidsgiverkontroll');
      const f = await s.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(), a = r('#smuler'), c = r('.visning'); return { over: a.right > c.left && a.bottom > c.top && a.top < c.bottom, rull: document.documentElement.scrollWidth - innerWidth }; });
      sjekk(`filterraden ved ${bredde} px: brødsmulene og visningsvalgene overlapper ikke`, !f.over && f.rull <= 0, JSON.stringify(f));
      await s.context().close();
    }
    // «‹ Tjeneste 1 av 8 ›» i detaljkortet: pilene blar i pakken, også med tastatur og på smal skjerm
    for (const [bredde, touch] of [[1280, false], [320, true]]) {
      const s = await nySide({ viewport: { width: bredde, height: 900 }, hasTouch: touch, isMobile: touch }, {});
      s.on('pageerror', (e) => kfeil.push(e.message));
      await gaaK(s, '#/pakke/a-ordning');
      const les = () => s.evaluate(() => { const n = document.querySelector('#hoyre .k-blaing'), r = n.getBoundingClientRect(), p = [...n.querySelectorAll('.k-bla')].map((x) => x.getBoundingClientRect());
        return { tekst: n.textContent.trim(), lenker: [...n.querySelectorAll('a')].map((a) => a.dataset.bla).join(), navn: [...n.querySelectorAll('a')].map((a) => a.getAttribute('aria-label')), hash: adr(), fokus: document.activeElement.dataset.bla || null, tittel: document.querySelector('#hoyre .panel-tittel').textContent,
          rad: (document.querySelector('#innhold .rad[aria-current]') || { getAttribute: () => null }).getAttribute('href'), str: p.map((x) => Math.min(x.width, x.height)), inne: r.left >= 0 && r.right <= document.documentElement.clientWidth, melding: document.querySelector('#melding').textContent }; });
      const vent = (t) => s.waitForFunction((x) => (document.querySelector('#hoyre .k-blaing') || {}).textContent === x && !document.querySelector('#innhold[aria-busy]'), t);
      const l0 = await les();
      sjekk(`pilknappene ved ${bredde} px: første tjeneste har bare «Neste tjeneste», og knappene er minst ${touch ? 44 : 32} px`, l0.tekst === 'Tjeneste 1 av 8' && l0.lenker === 'neste' && /^Neste tjeneste: ./.test(l0.navn[0]) && l0.str.every((x) => x >= (touch ? 44 : 32) - 0.5) && l0.inne, JSON.stringify(l0));
      await s.focus('#hoyre [data-bla="neste"]'); await s.keyboard.press('Enter'); await vent('Tjeneste 2 av 8');
      await s.waitForFunction(() => /^Tjeneste 2 av 8: /.test(document.querySelector('#melding').textContent), null, { timeout: 3000 }).catch(() => {});
      const l1 = await les();
      sjekk(`pilknappene ved ${bredde} px: neste tjeneste vises, merkes i listen og leses opp, og fokus blir på pilen`, l1.lenker === 'forrige,neste' && l1.fokus === 'neste' && adrN(l1.rad) === l1.hash && l1.navn[1] !== l0.navn[0] && l0.navn[0].endsWith(l1.tittel) && l1.melding.replace(/\s/g, ' ').includes(l1.tittel), JSON.stringify(l1));
      for (let i = 3; i <= 8; i++) { await s.keyboard.press('Enter'); await vent(`Tjeneste ${i} av 8`); }
      const l8 = await les();
      sjekk(`pilknappene ved ${bredde} px: siste tjeneste har bare «Forrige tjeneste», som får fokus`, l8.lenker === 'forrige' && l8.fokus === 'forrige', JSON.stringify(l8));
      const brudd = await tilgjengelighet(s);
      sjekk(`tilgjengelighet: pakkesiden med pilknapper ved ${bredde} px`, brudd.length === 0, beskrivBrudd(brudd));
      await s.context().close();
    }
    // Velgeren i toppfeltet på én linje (som liste under 800 px), og boksene side om side uten delte ord, også på små telefoner
    for (const f of ['alle', 'person', 'virksomhet']) for (const bredde of [1280, 1200, 1024, 901, 390, 360, 320]) {
      const s = await nySide({ viewport: { width: bredde, height: 900 } }, { 'navigator-for': f });
      await s.goto(BASIS + '/#/'); await s.waitForSelector('#innhold .boks'); await rolig(s);
      const m = await s.evaluate(() => {
        const r = (e) => e.getBoundingClientRect(), k = [...document.querySelectorAll('[data-velg-for]')], bk = [...document.querySelectorAll('#innhold .boks')];
        return { vises: k.every((e) => e.checkVisibility()), liste: document.querySelector('#velg-for-liste').checkVisibility() && document.querySelector('#velg-for-liste').value === localStorage.getItem('navigator-for') && new Set(['#konto-knapp', '#innst-knapp'].map((q) => Math.round(r(document.querySelector(q)).top))).size === 1, linjer: new Set(k.map((e) => Math.round(r(e).top))).size, kuttet: k.some((e) => e.scrollWidth > e.clientWidth), topp: new Set(bk.map((e) => Math.round(r(e).top))).size, antall: bk.length,
          delt: [...document.querySelectorAll('#innhold .boks h3 span:last-child')].some((e) => r(e).height > parseFloat(getComputedStyle(e).lineHeight) * 1.5), rull: document.documentElement.scrollWidth - innerWidth };
      });
      sjekk(`velgeren i toppfeltet ved ${bredde} px [${f}]: én linje, boksene i bredden, ingen delte ord og ingen vannrett rulling`, m.vises === (bredde >= 800) && m.liste === (bredde < 800) && m.linjer === 1 && !m.kuttet && m.topp === 1 && m.antall === 2 && !m.delt && m.rull <= 0, JSON.stringify(m));
      await s.context().close();
    }

    // «Ekstra tilgjengelig visning» sammen med «Detaljert visning»: én liste, med «?» ved overskriften
    const es = await nySide({}, { 'navigator-tilgjengelig': '1' });
    es.on('pageerror', (e) => kfeil.push(e.message));
    await gaaK(es, '#/pakke/a-ordning/ske-arbeidsgiverkontroll');
    await es.waitForSelector('#hoyre .k-slik');
    const ev = await es.evaluate(() => ({ rekke: document.querySelector('#hoyre .k-gis').checkVisibility(), liste: document.querySelector('#hoyre .k-slik').checkVisibility(), sp: [...document.querySelectorAll('#hoyre .k-sp')].filter((e) => e.checkVisibility()).map((e) => !!e.closest('.k-slik:not(.k-niva)')).join() }));
    await es.focus('#hoyre .k-slik .k-sp');
    const evB = await es.evaluate(() => { const b = document.querySelector('#boble'); return b && b.checkVisibility() ? b.querySelectorAll('.k-tr').length : 0; });
    sjekk('ekstra tilgjengelig og detaljert visning: bare listen «Slik gis tilgangen», med «?» som virker der og på sikkerhetsnivået', !ev.rekke && ev.liste && ev.sp === 'true,false' && evB === 4, JSON.stringify([ev, evB]));
    // navnene på bryterne og valgene er bare etiketten; forklaringen er beskrivelsen
    await es.keyboard.press('Escape');
    await es.click('#innst-knapp');
    const navnI = await es.evaluate(() => [...document.querySelectorAll('#ig-for input, #innst-panel .bryter input')].map((i) => [(i.getAttribute('aria-labelledby') || '').split(' ').map((x) => (document.getElementById(x) || {}).textContent).join(' ').trim(), !!document.getElementById(i.getAttribute('aria-describedby') || '-')]));
    sjekk('Innstillinger: navnet på valgene og bryterne er bare etiketten, og forklaringen er beskrivelsen', navnI.map((x) => x[0]).join('|') === 'Virksomheter|Privatpersoner|Alle standard|Detaljert visning|Ekstra tilgjengelig visning|Full sidebredde' && navnI.every((x) => x[1]), JSON.stringify(navnI));
    await es.context().close();

    // forced-colors, lyst og mørkt: bryterne viser av og på, og ikonene har samme farge som teksten
    for (const colorScheme of ['light', 'dark']) {
      const s = await nySide({ forcedColors: 'active', colorScheme });
      await gaaK(s, '#/pakke/a-ordning');
      await s.click('#innst-knapp');
      const fc = await s.evaluate(() => {
        const g = (e) => getComputedStyle(e), spor = (id) => { const e = document.querySelector(`label:has(${id}) .bryter-spor`); return [g(e).backgroundColor, g(e.firstElementChild).backgroundColor]; };
        const ik = ['.mm-knapp-pil', '#innst-panel .lukk svg'].filter((q) => { const e = document.querySelector(q); return !e || g(e).stroke !== g(e.parentElement.closest('button, a')).color; })
          .concat(['.mm-knapp .kloss', '#innst-knapp .kloss', '.spor-node .kloss', '.spor-maal .kloss', '.sok-ikon'].filter((q) => { const e = document.querySelector(q); return !e || g(e).getPropertyValue('--k').trim() !== 'CanvasText'; }));
        return { pa: spor('#detaljert-bryter'), av: spor('#tilgjengelig-bryter'), ik };
      });
      sjekk(`forced-colors (${colorScheme}): bryterne skiller av og på med sporet, og knotten synes mot sporet`, fc.pa[0] !== fc.av[0] && fc.pa[0] !== fc.pa[1] && fc.av[0] !== fc.av[1], JSON.stringify(fc));
      sjekk(`forced-colors (${colorScheme}): ikonene i knappene har samme farge som teksten`, !fc.ik.length, JSON.stringify(fc.ik));
      if (BILDER) await s.screenshot({ path: path.join(BILDER, `92-forced-colors-${colorScheme}.png`) });
      await s.context().close();
    }

    // Ditt arbeidsområde: alt på én linje, i samme rekkefølge som i dokumentet. Under 800 px er kontoen bare et ikon, og språket står før innstillingene.
    for (const bredde of [1024, 800, 600, 390, 320]) {
      const s = await nySide({ viewport: { width: bredde, height: 844 } });
      await s.goto(BASIS + '/#/roller'); await s.waitForSelector('.roller-modus #innhold .h1'); await rolig(s);
      const o = await s.evaluate((smal) => { const l = ['.merke', ...(smal ? ['#konto-knapp', '#sprak-velg'] : ['#roller-konto']), '#innst-knapp'].map((q) => document.querySelector(q)), r = l.map((e) => e.getBoundingClientRect());
        const ved = (a, b) => a.right <= b.left + 1 && a.top < b.bottom && b.top < a.bottom;
        return { dom: l.every((e, i) => !i || !!(l[i - 1].compareDocumentPosition(e) & 4)), linjer: r.every((x, i) => !i || ved(r[i - 1], x)), rull: document.documentElement.scrollWidth - innerWidth }; }, bredde < 800);
      sjekk(`Ditt arbeidsområde ved ${bredde} px: navn, konto, språk og innstillinger står på én linje i riktig rekkefølge, og ikke oppå hverandre`, o.dom && o.linjer && o.rull <= 0, JSON.stringify(o));
      await s.context().close();
    }

    // berøring: søkesiden og kortet med «Data for» på (trykkflater, tekst oppå tekst)
    for (const bredde of [390, 320]) {
      const s = await nySide({ viewport: { width: bredde, height: 844 }, hasTouch: true, isMobile: true }, { 'navigator-for': 'virksomhet' });
      for (const hash of ['#/sok/skatt', '#/pakke/a-ordning/ske-arbeidsgiverkontroll', '#/tjeneste/ske-arbeidsgiverkontroll', '#/']) {
        await gaaK(s, hash);
        const avvik = await mobilsjekk(s);
        sjekk(`mobilsjekk ${bredde} px med «Data for»: ${hash}`, avvik.length === 0, beskrivMobil(avvik));
      }
      await s.context().close();
    }

    // «Andre» i «Hvem eier hva» har forklaringen også med tastaturet, og navneraden på utskrift ligger ikke fast
    const as3 = await nySide();
    await gaaK(as3, '#/datakart?visning=eiere');
    await as3.waitForSelector('.ov-kol-boks[data-boble]', { state: 'attached' });
    const an = await as3.evaluate(() => { const e = document.querySelector('.ov-kol-boks[data-boble]'); return [e.getAttribute('tabindex'), e.getAttribute('role'), e.getAttribute('aria-label') || '']; });
    await as3.focus('.ov-kol-boks[data-boble]');
    const anB = await as3.evaluate(() => { const b = document.querySelector('#boble'); return !!b && b.checkVisibility() && b.textContent.length > 5; });
    sjekk('«Hvem eier hva»: kolonnen «Andre» kan få fokus og viser forklaringen', an[0] === '0' && an[1] === 'img' && /^Andre/.test(an[2]) && anB, JSON.stringify([an, anB]));
    await as3.context().close();
    sjekk('«Data for», ikoner og filterrad: ingen JavaScript-feil', kfeil.length === 0, kfeil.join(' | '));
  }

  // ---------- svar som kommer etter at brukeren har gått videre, og egne roller i Datakart (egen kontekst) ----------
  {
    const sk = await nettleser.newContext({ viewport: { width: 1280, height: 900 } });
    const sf = [];
    // arbeidsområdet er falskt: «innlogget» er nøkkelen i localStorage, og svaret kommer fra testen
    const AID = 'a'.repeat(20);
    const vent = (ms) => new Promise((r) => setTimeout(r, ms));
    await sk.route('**/api/arbeidsomrade/' + AID, async (r) => { await vent(500); await r.fulfill({ json: { id: AID, pakker: [], oppslag: { pakker: { 'a-ordning': {} }, roller: {}, tjenester: {} },
      roller: [{ id: 'r1', navn: 'Lønn og personal', pakker: ['a-ordning'], altinnRoller: [], enkelttilganger: [], skreddersydde: [] }] } }); });
    const ny = async (hash) => {
      const s = await sk.newPage();
      s.on('pageerror', (e) => sf.push(e.message));
      await s.route('**/api/kart*', async (r) => { await vent(800); await r.continue(); });
      await s.goto(BASIS + '/' + hash);
      return s;
    };
    const til = (s, hash) => s.evaluate((h) => { location.hash = h; }, hash);
    for (const fra of ['#/om', '#/datakart']) {
      const s = await ny('#/');
      await s.waitForSelector('#innhold .h1');
      await til(s, fra);
      await s.waitForTimeout(100);
      await til(s, '#/pakke/a-ordning');
      await s.waitForTimeout(1500);
      const v = await s.evaluate(() => [document.querySelector('#innhold .h1').textContent, document.title, [...document.querySelectorAll('[aria-current="page"]')].map((e) => e.textContent).join()]);
      sjekk(`sent svar: ${fra} som blir ferdig etter at brukeren har gått til en pakke, endrer ikke siden eller brødsmulene`, /A-ordningen/.test(v[0]) && !/Datakart|Om tjenesten/.test(v[1] + v[2]), JSON.stringify(v));
      await s.close();
    }
    const s = await ny('#/tjenester');
    await s.waitForSelector('#liste-q');
    await s.evaluate(() => { const q = document.querySelector('#liste-q'); q.value = 'skatt'; q.dispatchEvent(new Event('input', { bubbles: true })); location.hash = '#/'; });
    await s.waitForTimeout(500);
    sjekk('søkefeltet i listen rører ikke adressen etter at brukeren har gått videre', await s.evaluate(() => adr() === '#/') && !sf.length, s.url() + ' ' + sf.join(' | '));
    // egne roller: ikke logget inn, logget inn, F5 på ArchiMate for egen rolle, og logget ut
    const egne = () => s.evaluate(() => window.__oversikt.sokKilde().filter((x) => x.type === 'egen').map((x) => x.navn).join());
    const tilKart = async (hash) => { await til(s, '#/'); await s.waitForTimeout(100); await til(s, hash); await s.waitForSelector('#ov-rot .ov-graf .kart-g-boks, #ov-rot .am-svg'); await s.waitForTimeout(800); };
    await tilKart('#/datakart');
    const for0 = await egne();
    await s.evaluate((a) => { localStorage.setItem('navigator-roller-nokkel', 'x'); localStorage.setItem('navigator-roller-sist', a); }, AID);
    await tilKart('#/datakart');
    sjekk('egne roller: kommer i «Vis for» etter innlogging uten at siden lastes på nytt', for0 === '' && await egne() === 'Lønn og personal', JSON.stringify([for0, await egne()]));
    const AM = '#/datakart?visning=archimate&utsnitt=egen:r1';
    await tilKart(AM);
    await s.reload();
    await s.waitForSelector('#ov-rot .am-svg');
    const f5 = await s.evaluate(() => [adr(), document.querySelector('#ov-am-t').textContent]);
    sjekk('ArchiMate for en egen rolle tåler F5', f5[0] === AM && /Tilgangsprofil: Lønn og personal/.test(f5[1]), JSON.stringify(f5));
    await s.evaluate(() => localStorage.removeItem('navigator-roller-nokkel'));
    for (const hash of ['#/datakart?visning=archimate', '#/datakart?merk=pakke:a-ordning&fra=rolle&egen=r1']) {
      await tilKart(hash);
      const u = await s.evaluate(() => [adr(), window.__oversikt.S.ut, window.__oversikt.S.egen, document.querySelector('#ov-rot').textContent.includes('Lønn og personal')]);
      sjekk('egne roller: etter utlogging er navnene og valget av egen rolle borte (' + hash + ')', await egne() === '' && !/egen/.test(u[0] + u[1]) && !u[2] && !u[3], JSON.stringify(u));
    }
    sjekk('sene svar og egne roller: ingen JavaScript-feil', !sf.length, sf.join(' | '));
    await sk.close();
  }

  sjekk('ingen konsollfeil', konsoll.length === 0, konsoll.slice(0, 5).join(' | '));

  await nettleser.close();
  console.log(`\n${ok} ok, ${feil.length} feil`);
  if (feil.length) { console.log(feil.map((f) => ' - ' + f).join('\n')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(2); });
