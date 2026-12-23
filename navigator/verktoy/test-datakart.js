#!/usr/bin/env node
/* Røyktest for Datakart (#/datakart) i en ekte nettleser (Playwright + Chromium).
 *
 *   node navigator/verktoy/test-datakart.js [basis-URL] [mappe-for-skjermbilder]
 *
 * Start utviklingsserveren først (se README). Standard basis-URL er http://127.0.0.1:8765.
 * Dekker: tom start, søk, velg pakke, merkelapp ved pekeren over en lenke, klikk på lenken, bytte til
 * liste og tilbake, «Vis i datakart» og «Åpne i liste», fargetema, Altinn 2 på og av i Innstillinger
 * (ingen spor når det er av), «Gjelder for», at sektorvalget er borte (gammel lagret verdi og sektor= tåles), delbar lenke, ingen overlappende tekst,
 * enkelttilganger (Vis: Enkelttilganger markerer tjenester som kan delegeres enkeltvis, listen #/enkelttilganger med søk og
 * filter, tall i toppfeltet, på oversikten og Om-siden), «Privatperson» i «Gjelder for»,
 * navn «Navigatøren», kompasslogo, favicon, sidetittel og bunntekst på alle ruter (også «Fant ikke» og Egne roller), slagordet på
 * oversikten og Om-siden og i meta description, den gamle oversikten (index.html i roten, åpnet som fil),
 * ingen konsollfeil, og ytelse (første tegning < 500 ms etter at dataene er lastet, interaksjon < 100 ms).
 * Avslutter med kode 0 når alt er grønt. */
'use strict';
const { chromium } = require('playwright');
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
const bilde = async (side, navn) => { if (!BILDER) return; await side.waitForTimeout(450); /* innfadingen av nytt innhold er ferdig */ await side.screenshot({ path: path.join(BILDER, navn + '.png'), fullPage: false }); };

/** All tekst brukeren kan møte i siden: synlig tekst, aria-label, title, alt, placeholder og verdier. */
const allTekst = (side) => side.evaluate(() => {
  // #melding er den korte skjermlesermeldingen om brukerens eget valg («Altinn 2 er skjult.»), og tømmes etter 5 s.
  const m = document.querySelector('#melding'); const mt = m ? m.textContent : '';
  const deler = [mt ? document.body.innerText.split(mt).join('') : document.body.innerText, document.title];
  document.querySelectorAll('[aria-label],[title],[alt],[placeholder],input[value]').forEach((el) => {
    for (const a of ['aria-label', 'title', 'alt', 'placeholder', 'value']) if (el.getAttribute(a)) deler.push(el.getAttribute(a));
  });
  return deler.join('\n') + '\n' + location.href;
});
/** Navn, kompasslogo, favicon, sidetittel og bunntekst, og ingen gamle navn i det brukeren ser. Gir en liste med avvik. */
const BUNNTEKST = 'Navigatøren bruker åpne data fra Altinn, men er et privat initiativ uten tilknytning til Altinn eller Digitaliseringsdirektoratet.';
const SLAGORD = 'Skaper oversikt over virksomhetens Altinn-tilganger';
const merkevare = (side) => side.evaluate((bunn) => {
  const avvik = [];
  if ((document.querySelector('.topp .merke-navn') || {}).textContent !== 'Navigatøren') avvik.push('navn');
  if (!/^Navigatøren/.test((document.querySelector('.topp .merke') || { getAttribute: () => '' }).getAttribute('aria-label') || '')) avvik.push('aria-label på merket');
  if (!document.querySelector('.topp .merke svg[aria-hidden="true"] .merke-skive') || !document.querySelector('.topp .merke svg .merke-nord') || document.querySelector('.merke-fjell, .merke-sjo')) avvik.push('kompasslogo');
  if (!document.querySelector('link[rel="icon"][type="image/svg+xml"][href$="favicon.svg"]')) avvik.push('favicon');
  const b = document.querySelector('#bunn-privat');
  if (!b || b.textContent.trim() !== bunn || !b.checkVisibility()) avvik.push('bunntekst');
  if (!/ – Navigatøren$/.test(document.title)) avvik.push('tittel: ' + document.title);
  const sett = [document.body.innerText, document.title, ...[...document.querySelectorAll('[aria-label],[title],[placeholder]')]
    .flatMap((e) => ['aria-label', 'title', 'placeholder'].map((a) => e.getAttribute(a) || ''))].join('\n');
  if (/datanavigator/i.test(sett)) avvik.push('«Datanavigator» i teksten');
  if (/navigatoren/.test(sett)) avvik.push('«navigatoren» i teksten');
  return avvik;
}, BUNNTEKST);
/** Venter til kartet har tegnet ferdig (ingen planlagt tegning). */
const rolig = (side) => side.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const tilstand = (side) => side.evaluate(() => {
  const k = window.__datakart; const S = k.K.state;
  return { sel: S.sel, valgt: k.valgt(), a2: S.a2, svc: document.querySelectorAll('.kart-s[data-key^="S:"]').length, lenker: document.querySelectorAll('.kart-l').length,
    noder: document.querySelectorAll('.kart-n').length, hash: location.hash, tittel: (document.querySelector('#kart-skuff-tittel') || {}).textContent || '',
    status: (document.querySelector('.kart-status') || {}).textContent || '', maaling: k.maaling };
});
/** Velger en radioknapp i Innstillinger (panelet åpnes og lukkes; klikket gjøres i siden, så rulling ikke spiller inn). */
const velg = async (side, sel) => {
  await side.click('#innst-knapp');
  await side.evaluate((sel) => document.querySelector(sel).click(), sel);
  await side.keyboard.press('Escape');
  await rolig(side);
};
/** Tid fra en hendelse sendes til kartet er tegnet på nytt (ms), målt i siden. */
const tidFor = (side, kode) => side.evaluate(async (kode) => {
  const t0 = performance.now();
  (new Function(kode))();
  await new Promise((r) => requestAnimationFrame(r));
  return performance.now() - t0;
}, kode);
/** Overlappende tekst i kartet (navn, merkelapper, bobler, temanavn), fra kartets egen plasseringsliste. */
const overlapp = (side) => side.evaluate(() => {
  const v = window.__datakart.v; const b = v._lb || []; let n = 0; const eks = [];
  for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
    const p = b[i], q = b[j];
    if (p.x0 < q.x1 - 0.5 && p.x1 > q.x0 + 0.5 && p.y0 < q.y1 - 0.5 && p.y1 > q.y0 + 0.5) { n++; if (eks.length < 3) eks.push(p.t + ' / ' + q.t); }
  }
  return { n, eks, antall: b.length };
});

(async () => {
  const nettleser = await chromium.launch();
  const kontekst = await nettleser.newContext({ viewport: { width: 1440, height: 1100 } });
  await kontekst.addInitScript(() => {
    // Første besøk: en gammel lagret sektor (fra før sektorvalget ble fjernet) skal ignoreres og ryddes bort.
    if (!sessionStorage.getItem('test-init')) { localStorage.clear(); localStorage.setItem('navigator-sektor', 'offentlig'); localStorage.setItem('navigator-tema', 'petrol'); sessionStorage.setItem('test-init', '1'); }
  });
  const side = await kontekst.newPage();
  const konsoll = [];
  side.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') konsoll.push(m.type() + ': ' + m.text()); });
  side.on('pageerror', (e) => konsoll.push('pageerror: ' + e.message));
  side.on('requestfailed', (r) => konsoll.push('requestfailed: ' + r.url()));

  console.log('Datakart: ' + BASIS);
  // ---------- 1) tom start ----------
  // gammel lenke med sektor= i kartadressen: tåles, og parameteren fjernes fra adressen
  await side.goto(BASIS + '/#/datakart?sektor=offentlig');
  await side.waitForSelector('.kart-flate', { timeout: 15000 });
  await rolig(side);
  sjekk('ingen sektor: gammel lagret sektor er slettet og sektor= fjernet fra adressen', await side.evaluate(() => localStorage.getItem('navigator-sektor') === null && !/sektor/.test(location.href)),
    await side.evaluate(() => location.href));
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
  sjekk('kart.js og kart.css er lastet', await side.evaluate(() => !!document.querySelector('link[href="assets/kart.css"]')));
  const m0 = t.maaling;
  sjekk('ytelse: første tegning < 500 ms etter at dataene er lastet', m0.fraData < 500, m0.fraData.toFixed(1) + ' ms (dekoding ' + m0.prep.toFixed(1) + ' ms, tegning ' + m0.forste.toFixed(1) + ' ms)');
  await bilde(side, '01-tom-start');
  const t0 = await allTekst(side);
  sjekk('standard: ingen Altinn 2-spor i kartet', !/Altinn ?2|altinn2|migrert/i.test(t0), (t0.match(/.{0,40}(Altinn ?2|altinn2|migrert).{0,40}/i) || [''])[0]);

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
  sjekk('velg pakke: Åpne i liste peker til pakken', (await side.getAttribute('.kart-til-liste', 'href')) === '#/pakke/regnskapsforer-lonn');
  sjekk('velg pakke: bryteren Liste peker til pakken', (await side.getAttribute('#vb-liste', 'href')) === '#/pakke/regnskapsforer-lonn');
  await bilde(side, '04-regnskapsforer-lonn');
  const ov1 = await overlapp(side);
  sjekk('ingen overlappende tekst (Regnskapsfører lønn, 1×)', ov1.n === 0, ov1.n + ' av ' + ov1.antall + ': ' + ov1.eks.join(' | '));

  // ---------- 4) merkelapp når pekeren står på en lenke ----------
  const punkt = await side.evaluate(() => {
    const el = [...document.querySelectorAll('.kart-l')].find((p) => /^Leverandør: Skatteetaten/.test(p.getAttribute('aria-label')));
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const L = el.getTotalLength();
    // et punkt på lenken der ingen annen lenke, node eller perle ligger over
    for (let i = 1; i < 40; i++) {
      const f = i / 40, q = el.getPointAtLength(L * f), m = el.getScreenCTM(), x = m.a * q.x + m.c * q.y + m.e, y = m.b * q.x + m.d * q.y + m.f;
      if (document.elementFromPoint(x, y) === el) return { id: el.getAttribute('data-key'), f };
    }
    return { id: el.getAttribute('data-key'), f: 0.7 };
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
  await side.evaluate(() => { location.hash = '#/datakart?valgt=eier:skatteetaten'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'skatteetaten');
  await rolig(side);
  t = await tilstand(side);
  sjekk('Skatteetaten: store mengder samles i bobler', /samlet i \d+ bobler/.test(t.status) && (await side.$$('.kart-n[data-key^="NB:"]')).length > 5, t.status);
  await bilde(side, '06-skatteetaten-bobler');
  const tBoble = await tidFor(side, "document.querySelector('.kart-n[data-key^=\"NB:\"]').click()");
  sjekk('ytelse: folde ut en boble < 100 ms', tBoble < 100, tBoble.toFixed(1) + ' ms');
  await side.click('#vb-liste');
  await side.waitForFunction(() => location.hash === '#/eier/skatteetaten');
  await side.waitForSelector('#innhold .h1');
  sjekk('Liste: samme valg (tjenesteeier Skatteetaten)', (await side.textContent('#innhold .h1')).trim() === 'Skatteetaten' && !(await side.isVisible('.kart-flate')));
  sjekk('Liste: lenken «Vis i datakart» finnes', (await side.getAttribute('#innhold .kart-lenke', 'href') || '').startsWith('#/datakart?valgt=eier:skatteetaten'));
  await bilde(side, '07-liste-skatteetaten');
  await side.click('#vb-kart');
  await side.waitForSelector('.kart-flate');
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'skatteetaten');
  sjekk('Datakart igjen: samme valg', true);
  // fra en pakke i listen
  await side.evaluate(() => { location.hash = '#/pakke/a-ordning'; });
  await side.waitForFunction(() => document.querySelector('#innhold .h1') && document.querySelector('#innhold .h1').textContent.trim() === 'A-ordningen');
  await side.click('#innhold .kart-lenke >> nth=0');
  await side.waitForFunction(() => window.__datakart && window.__datakart.valgt() && window.__datakart.valgt().id === 'a-ordning');
  await rolig(side);
  t = await tilstand(side);
  sjekk('«Vis i datakart» fra pakken i listen', /valgt=pakke:a-ordning/.test(t.hash) && t.svc > 0, t.hash);
  await side.click('.kart-til-liste');
  await side.waitForFunction(() => location.hash === '#/pakke/a-ordning');
  sjekk('«Åpne i liste» fra skuffen', true);
  await side.evaluate(() => { location.hash = '#/omrade/personale'; });
  await side.waitForFunction(() => document.querySelector('#innhold .h1') && document.querySelector('#innhold .h1').textContent.trim() === 'Personale');
  await side.click('#innhold .kart-lenke');
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().type === 'omrade');
  await rolig(side);
  sjekk('«Vis i datakart» fra fullmaktsområdet: klyngen vises', await side.isVisible('.kart-kl'));
  await bilde(side, '08-klynge-personale');

  // ---------- 7) fargetema ----------
  await side.evaluate(() => { location.hash = '#/datakart?valgt=pakke:regnskapsforer-lonn'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'regnskapsforer-lonn');
  const farger = {};
  for (const [tema, navn] of [['petrol', 'Petrol'], ['petrol-graa', 'Petrol grå'], ['skog', 'Skog'], ['kontrollrom', 'Kontrollrom']]) {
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

  // ---------- 8) Altinn 2 på og av i Innstillinger ----------
  await side.click('#innst-knapp');
  await side.click('label.bryter:has(#a2-bryter)');
  await side.keyboard.press('Escape');
  sjekk('Innstillinger: Altinn 2 slås på med bryteren', await side.isChecked('#a2-bryter'));
  await side.waitForFunction(() => window.__datakart && window.__datakart.K.state.a2 === true, null, { timeout: 15000 });
  await rolig(side);
  t = await tilstand(side);
  sjekk('Altinn 2 på: kartfila med Altinn 2 er lastet, valget beholdes', t.a2 && t.valgt && t.valgt.id === 'regnskapsforer-lonn', JSON.stringify(t.valgt));
  sjekk('Altinn 2 på: kantsonen vises', await side.isVisible('.kart-band'));
  sjekk('Altinn 2 på: ingen egen avkrysning i kartet', (await side.$$('.kart input[type="checkbox"]')).length === 0);
  await bilde(side, '10-altinn2-pa');
  const delA2 = await side.evaluate(() => window.__datakart.K.shareUrl());
  sjekk('Altinn 2 på: delbar lenke tar med versjon=begge', /\?versjon=begge#\/datakart\?/.test(delA2), delA2);
  await side.click('#statuschips [data-a2-av]');
  await side.waitForFunction(() => window.__datakart && window.__datakart.K.state.a2 === false, null, { timeout: 15000 });
  await rolig(side);
  t = await tilstand(side);
  const ta = await allTekst(side);
  sjekk('Altinn 2 av: valget beholdes', t.valgt && t.valgt.id === 'regnskapsforer-lonn');
  sjekk('Altinn 2 av: ingen spor av Altinn 2 i siden', !/Altinn ?2|altinn2|migrert/i.test(ta) && !(await side.isVisible('.kart-band')), (ta.match(/.{0,40}(Altinn ?2|altinn2|migrert).{0,40}/i) || [''])[0]);

  // ---------- «Gjelder for» (Altinns eget skille; ingen sektor) ----------
  await side.evaluate(() => { location.hash = '#/datakart'; });
  await side.waitForFunction(() => window.__datakart && !window.__datakart.K.state.sel);
  await rolig(side);
  if (!(await side.isVisible('.kart-lp'))) await side.click('.kart-verktoy button:has-text("Pakker etter område")');
  // vent til kartet har tatt filteret i bruk (vis → api('kart') → settFiltre er asynkront) før pakkene telles
  const antallPakker = (f) => side.waitForFunction((f) => {
    const d = window.__datakart;
    return d && d.K.filtre.for === f && d.v && d.K.fv === d.vFv ? d.v.startGroups.reduce((a, g) => a + g.areas.reduce((b, x) => b + x.n, 0), 0) : false;
  }, f, { timeout: 15000 }).then((h) => h.jsonValue());
  await side.click('#gjelder-for button[data-for="person"]');
  await side.waitForFunction(() => [...document.querySelectorAll('.kart-lp-gruppe')].every((h) => /Innbygger|Vergemål/.test(h.textContent)));
  sjekk('Gjelder for = Privatperson: bare områder for privatpersoner i pakkelisten', true);
  sjekk('«Gjelder for» heter Privatperson (verdien er fortsatt person)', await side.evaluate(() => {
    const b = document.querySelector('#gjelder-for button[data-for="person"]');
    return b.textContent.trim() === 'Privatperson' && ![...document.querySelectorAll('#gjelder-for button, #innst-panel .radio-tittel')].some((x) => x.textContent.trim() === 'Person');
  }));
  const nPers = await antallPakker('person');
  await side.click('#gjelder-for button[data-for="virksomhet"]');
  const nVirk = await antallPakker('virksomhet');
  await side.click('#gjelder-for button[data-for="alle"]');
  const nAlle = await antallPakker('alle');
  sjekk('Gjelder for: person + virksomhet = alle (ingen pakker for virksomheter skjules)', nPers > 0 && nVirk > nPers && nPers + nVirk === nAlle, nPers + ' + ' + nVirk + ' = ' + nAlle);
  sjekk('kartdata uten sektorfelt (ps)', await side.evaluate(() => !('ps' in window.__datakart.K.D)));
  // valget som et filter skjuler, forklares med navn og kommer tilbake når filteret tillates igjen
  await side.evaluate(() => { location.hash = '#/datakart?valgt=pakke:innbygger-kultur&vis=stper'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'innbygger-kultur');
  await side.click('#gjelder-for button[data-for="virksomhet"]');
  await side.waitForFunction(() => window.__datakart.K.filtre.for === 'virksomhet' && !window.__datakart.valgt());
  const skjult = await side.evaluate(() => [document.querySelector('.kart-status').textContent, location.hash]);
  sjekk('filter skjuler valget: navnet i statuslinjen, ikke rå id', /«Kultur» er skjult med innstillingene dine/.test(skjult[0]) && !/pakke:innbygger-kultur/.test(skjult[0]) && !/sektor/i.test(skjult[0]), skjult.join(' | '));
  await side.click('#gjelder-for button[data-for="alle"]');
  await side.waitForFunction(() => window.__datakart.K.filtre.for === 'alle');
  const tilbake = await side.evaluate(() => [window.__datakart.valgt(), location.hash]);
  sjekk('filter tilbake: valget og visningen kommer tilbake', tilbake[0] && tilbake[0].id === 'innbygger-kultur' && tilbake[1] === '#/datakart?valgt=pakke:innbygger-kultur&vis=stper', JSON.stringify(tilbake));

  // ---------- 9) delbar lenke ----------
  await side.evaluate(() => { location.hash = '#/datakart?valgt=pakke:regnskapsforer-lonn&vis=stper&x=eier:skatteetaten'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'regnskapsforer-lonn');
  await rolig(side);
  await side.click('.kart-del > button');
  const delt = await side.inputValue('#kart-del-felt');
  sjekk('delbar lenke: inneholder valg, synlige typer og utvidelse', /#\/datakart\?valgt=pakke:regnskapsforer-lonn&vis=stper&x=eier:skatteetaten/.test(delt), delt);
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

  // ---------- zoom og navn uten overlapp ----------
  for (const z of [1, 2]) {
    await side.evaluate((z) => window.__datakart.K.setState({ z }), z);
    await rolig(side);
    const ov = await overlapp(side);
    sjekk(`ingen overlappende tekst ved zoom ${['1', '1,6', '2,5'][z]}×`, ov.n === 0, ov.n + ': ' + ov.eks.join(' | '));
  }
  await bilde(side, '12-zoom-2-5');

  // ---------- Om-siden ----------
  await side.evaluate(() => { location.hash = '#/om/datakart'; });
  await side.waitForSelector('#om-datakart');
  const om = await side.textContent('#om-datakart');
  sjekk('Om-siden har avsnittet Datakart (tema, bobler, perler)', /vår egen inndeling/.test(om) && /Bobler/.test(om) && /Perler/.test(om) && /\d+ temafelt/.test(om));
  const omAlt = await side.textContent('.om-tekst');
  sjekk('Om-siden: ingen sektor, «Alle virksomheter» forklart', !/sektor|offentlig og privat|forslagsliste|navigator-sektor/i.test(omAlt) && /Alle virksomheter/.test(omAlt),
    (omAlt.match(/.{0,40}(sektor|offentlig og privat|forslagsliste).{0,40}/i) || [''])[0]);

  // ---------- sektor= etter andre ruter (gamle lenker): ryddes, og id-en tolkes riktig ----------
  for (const [inn, ut, tittel] of [['#/pakke/skoleleder?sektor=privat', '#/pakke/skoleleder', 'Skoleleder'], ['#/rolle/daglig-leder?sektor=offentlig', '#/rolle/daglig-leder', 'Daglig leder']]) {
    await side.evaluate((h) => { location.hash = h; }, inn);
    await side.waitForFunction((ut) => location.hash === ut, ut, { timeout: 5000 }).catch(() => {});
    await side.waitForSelector('main h1', { timeout: 5000 }).catch(() => {});
    await rolig(side);
    const r = await side.evaluate(() => ({ hash: location.hash, h1: (document.querySelector('main h1') || {}).textContent || '', api: performance.getEntriesByType('resource').some((e) => /sektor/i.test(decodeURIComponent(e.name))) }));
    sjekk(`sektor= ryddes etter ${inn.split('?')[0]} (hashchange), siden vises`, r.hash === ut && !r.api && r.h1.startsWith(tittel), JSON.stringify(r));
  }
  await side.goto(BASIS + '/#/pakke/skoleleder?sektor=privat');
  await side.waitForSelector('main h1', { timeout: 15000 });
  await rolig(side);
  const rLast = await side.evaluate(() => ({ hash: location.hash, h1: document.querySelector('main h1').textContent, api: performance.getEntriesByType('resource').some((e) => /sektor/i.test(decodeURIComponent(e.name))) }));
  sjekk('sektor= ryddes etter #/pakke/… (ny lasting), pakken vises', rLast.hash === '#/pakke/skoleleder' && /Skoleleder/.test(rLast.h1) && !rLast.api, JSON.stringify(rLast));
  await side.goto(BASIS + '/#/datakart');
  await side.waitForSelector('.kart-flate', { timeout: 15000 });
  await rolig(side);

  // ---------- enkelttilganger i kartet (Vis: Enkelttilganger) ----------
  await side.evaluate(() => { location.hash = '#/datakart?valgt=pakke:a-ordning'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'a-ordning');
  await rolig(side);
  const ekB = () => side.evaluate(() => { const b = [...document.querySelectorAll('.kart-bryter')].find((x) => /Enkelttilganger/.test(x.textContent)); return b ? b.getAttribute('aria-pressed') : null; });
  const ringer = () => side.evaluate(() => [...document.querySelectorAll('.kart-svg path')].filter((p) => /--ok/.test(p.getAttribute('style') || '') && p.getAttribute('stroke-width') === '14')
    .reduce((n, p) => n + ((p.getAttribute('d') || '').match(/M/g) || []).length, 0));
  sjekk('Vis: «Enkelttilganger» finnes og er av som standard (ingen ringer)', (await ekB()) === 'false' && (await ringer()) === 0 && !/vis=[a-z]*i/.test(await side.evaluate(() => location.hash)));
  await side.evaluate(() => [...document.querySelectorAll('.kart-bryter')].find((x) => /Enkelttilganger/.test(x.textContent)).click());
  await rolig(side);
  const ek = await side.evaluate(() => {
    const K = window.__datakart.K, svc = [...document.querySelectorAll('.kart-svg path')].filter((p) => (p.getAttribute('style') || '').includes('var(--ink)') && p.getAttribute('stroke-width') === '7');
    const tegnet = svc.reduce((n, p) => n + ((p.getAttribute('d') || '').match(/M/g) || []).length, 0);
    return { hash: location.hash, note: document.querySelector('.kart-skuff-note').textContent, tegnet, enk: Array.from(K.EI).reduce((a, b) => a + b, 0) };
  });
  const nRing = await ringer();
  const m = /Enkelttilganger: (\d+) av (\d+) tegnede tjenester/.exec(ek.note) || [];
  sjekk('Vis: Enkelttilganger på gir ring rundt tjenester som kan delegeres enkeltvis, og antall i skuffen', (await ekB()) === 'true' && /vis=stp[a-z]*i/.test(ek.hash)
    && nRing > 0 && Number(m[1]) === nRing && Number(m[2]) === ek.tegnet && nRing <= ek.tegnet, `${nRing} ringer av ${ek.tegnet} tegnet; ${m[0] || ek.note.slice(0, 80)}`);
  sjekk('kartdata: 1 699 tjenester merket som enkelttilganger (s.i)', ek.enk === 1699, String(ek.enk));
  sjekk('tegnforklaringen har enkelttilgang', /Enkelttilgang: tjenesten kan delegeres enkeltvis/.test(await side.textContent('.kart-forklaring')));
  await bilde(side, '14-enkelttilganger-kart');
  await side.evaluate(() => { location.hash = '#/datakart?valgt=tjeneste:ske-innrapportering-amelding&vis=stpei'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'ske-innrapportering-amelding');
  await rolig(side);
  const fk = await side.$$eval('.kart-fakta > div', (d) => d.map((x) => x.textContent));
  sjekk('valgt tjeneste: «Kan delegeres enkeltvis: Ja» i skuffen, og delt lenke beholder Vis', fk.some((x) => /Kan delegeres enkeltvisJa/.test(x)) && await side.evaluate(() => window.__datakart.K.state.V.i === true), fk.join(' | '));

  // ---------- enkelttilganger i listen ----------
  await side.evaluate(() => { location.hash = '#/'; });
  await side.waitForSelector('#innhold .fakta');
  await rolig(side);
  const topp = await side.evaluate(() => [...document.querySelectorAll('#nokkeltall > div')].map((d) => [d.querySelector('dt').textContent, d.querySelector('dd').textContent, (d.querySelector('a') || {}).getAttribute ? d.querySelector('a').getAttribute('href') : null]));
  const tEnk = topp.find((x) => x[0] === 'Enkelttilganger');
  sjekk('toppfeltet: Enkelttilganger 1 699 med lenke til listen', !!tEnk && tEnk[1].startsWith('1\u00a0699') && tEnk[2] === '#/enkelttilganger', JSON.stringify(tEnk));
  const start = await side.$$eval('#innhold .fakta > div', (d) => d.map((x) => [x.querySelector('dt').textContent, x.querySelector('dd').textContent, x.querySelector('a') ? x.querySelector('a').getAttribute('href') : null]));
  sjekk('oversikten: fem nøkkeltall, det femte er Enkelttilganger (1 699) og klikkbart', start.length === 5 && start[4][0] === 'Enkelttilganger' && start[4][1] === '1\u00a0699' && start[4][2] === '#/enkelttilganger',
    start.map((x) => x[0] + ' ' + x[1]).join(' · '));
  sjekk('oversikten: boksen heter Privatperson', (await side.$$eval('#innhold .boks h2', (h) => h.map((x) => x.textContent))).join(',') === 'Virksomhet,Privatperson');
  await side.click('#innhold .fakta a[href="#/enkelttilganger"]');
  await side.waitForSelector('#enk-liste .enk-gruppe');
  await rolig(side);
  const el = await side.evaluate(() => ({ h1: document.querySelector('#innhold .h1').textContent, status: document.querySelector('#enk-status').textContent,
    grupper: document.querySelectorAll('#enk-liste .enk-gruppe').length, rader: document.querySelectorAll('#enk-liste .rad').length,
    ikke: document.querySelectorAll('#enk-liste .merkelapp.ikke-enkeltvis').length, altinn: /bestemmer hva den enkelte faktisk får se/.test(document.querySelector('#innhold').textContent),
    smule: document.querySelector('#smuler').textContent }));
  sjekk('#/enkelttilganger: 1 699 tjenester gruppert per tjenesteeier, bare enkeltvis', el.h1 === 'Enkelttilganger' && el.rader === 1699 && el.ikke === 0 && el.grupper > 50
    && el.status === '1\u00a0699 tjenester hos ' + el.grupper + ' tjenesteeiere', JSON.stringify(el));
  sjekk('#/enkelttilganger: forklarer at Altinn bestemmer hva den enkelte får', el.altinn && /Enkelttilganger/.test(el.smule));
  await bilde(side, '15-enkelttilganger-liste');
  await side.fill('#enk-q', 'a-melding');
  await side.waitForFunction(() => /a-melding|q=a-melding/i.test(location.hash) && document.querySelectorAll('#enk-liste .rad').length < 100);
  const sok = await side.evaluate(() => ({ hash: location.hash, rader: [...document.querySelectorAll('#enk-liste .rad')].map((r) => r.getAttribute('href')), apne: [...document.querySelectorAll('#enk-liste details')].every((d) => d.open) }));
  sjekk('#/enkelttilganger: søk filtrerer, åpner gruppene og står i adressen', sok.hash === '#/enkelttilganger?q=a-melding' && sok.rader.includes('#/tjeneste/ske-innrapportering-amelding') && sok.apne, JSON.stringify(sok).slice(0, 200));
  await side.fill('#enk-q', '');
  await side.selectOption('#enk-vis', '0');
  await side.waitForFunction(() => location.hash === '#/enkelttilganger?vis=0');
  const n0 = await side.evaluate(() => [document.querySelectorAll('#enk-liste .rad').length, document.querySelectorAll('#enk-liste .merkelapp.enkeltvis').length]);
  sjekk('#/enkelttilganger: filteret «Kan ikke delegeres enkeltvis» gir 287', n0[0] === 287 && n0[1] === 0, n0.join('/'));
  await side.selectOption('#enk-vis', '1');
  await side.selectOption('#enk-eier', 'skatteetaten');
  await side.waitForFunction(() => location.hash === '#/enkelttilganger?eier=skatteetaten');
  const nS = await side.evaluate(() => [document.querySelectorAll('#enk-liste .enk-gruppe').length, document.querySelector('#enk-liste .enk-gruppe h2').textContent]);
  sjekk('#/enkelttilganger: filter på tjenesteeier', nS[0] === 1 && nS[1] === 'Skatteetaten', nS.join(' '));
  await side.reload();
  await side.waitForSelector('#enk-liste .enk-gruppe');
  sjekk('#/enkelttilganger: filteret i adressen gjenopprettes ved omlasting', await side.evaluate(() => document.querySelector('#enk-eier').value === 'skatteetaten' && document.querySelectorAll('#enk-liste .enk-gruppe').length === 1));
  sjekk('#/enkelttilganger: «Datakart» i bryteren markerer enkelttilgangene', (await side.getAttribute('#vb-kart', 'href')) === '#/datakart?vis=stpei');
  const tE = await allTekst(side);
  sjekk('#/enkelttilganger: ingen Altinn 2-spor i standardtilstanden', !/Altinn ?2|altinn2|migrert/i.test(tE), (tE.match(/.{0,40}(Altinn ?2|altinn2|migrert).{0,40}/i) || [''])[0]);
  await side.evaluate(() => { location.hash = '#/tjeneste/ske-innrapportering-amelding'; });
  await side.waitForSelector('#hoyre .enkeltvis-linje');
  sjekk('tjenesten: «Kan delegeres enkeltvis» i panelet, merke i overskriften og nøkkeltall', await side.evaluate(() => /Kan delegeres enkeltvis/.test(document.querySelector('#hoyre .enkeltvis-linje').textContent)
    && !!document.querySelector('#innhold .h1 .merkelapp.enkeltvis') && [...document.querySelectorAll('#innhold .fakta dt')].some((d) => d.textContent === 'Kan delegeres enkeltvis')));
  await bilde(side, '16-tjeneste-enkeltvis');
  await side.evaluate(() => { location.hash = '#/pakke/a-ordning'; });
  await side.waitForSelector('#innhold .radliste');
  sjekk('pakkelisten: tjenester som kan delegeres enkeltvis er merket', (await side.$$('#innhold .rad .merkelapp.enkeltvis')).length > 0);
  await side.evaluate(() => { location.hash = '#/om/enkelttilganger'; });
  await side.waitForSelector('#om-enkelttilganger');
  const omE = await side.evaluate(() => ({ t: document.querySelector('#om-enkelttilganger').textContent, tall: [...document.querySelectorAll('.om-tall > div')].map((d) => d.textContent) }));
  sjekk('Om-siden: avsnittet Enkelttilganger (hva det er, at Altinn bestemmer, tallet)', /enkelttilgang/i.test(omE.t) && /Altinn bestemmer hva den enkelte faktisk får/.test(omE.t) && /1\u00a0699 av 1\u00a0986/.test(omE.t)
    && omE.tall.some((x) => /^Enkelttilganger1\u00a0699$/.test(x)), omE.tall.join(' | '));
  await side.goto(BASIS + '/#/datakart');
  await side.waitForSelector('.kart-flate', { timeout: 15000 });
  await rolig(side);

  // ---------- ytelse samlet og konsoll ----------
  await side.evaluate(() => { location.hash = '#/datakart?valgt=pakke:regnskapsforer-lonn'; });
  await side.waitForFunction(() => window.__datakart.valgt() && window.__datakart.valgt().id === 'regnskapsforer-lonn');
  const tVis = await tidFor(side, "[...document.querySelectorAll('.kart-bryter')].find((b) => /Roller/.test(b.textContent)).click()");
  const tSkuff = await tidFor(side, "document.querySelector('.kart-rad').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))");
  const tVelg = await tidFor(side, "document.querySelector('.kart-n[data-key^=\"Ne:\"]').click()");
  const maks = (await tilstand(side)).maaling.maks;
  sjekk('ytelse: interaksjon < 100 ms (Vis, pekeren i skuffen, velg node)', Math.max(tVis, tSkuff, tVelg) < 100, [tVis, tSkuff, tVelg].map((x) => x.toFixed(1)).join(' / ') + ' ms; tregeste tegning i økten ' + maks.toFixed(1) + ' ms');
  // tunge tilstander: rollen Daglig leder (rundt 700 tjenester, 30 bobler, 700 rader i skuffen) og et bredt søk.
  // Målt fra endringen til etter neste ramme (med stil og layout). Én oppvarmingsrunde som ikke telles, og medianen
  // av fem målinger, så en enkelt treg ramme (søppeltømming, annen last på maskinen) ikke avgjør utfallet.
  const tilRamme = (kode) => side.evaluate(async (kode) => {
    const d = window.__datakart; d.settHash(''); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    const t0 = performance.now(); (new Function(kode))(); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    return performance.now() - t0;
  }, kode);
  const median = async (kode) => { await tilRamme(kode); const r = []; for (let i = 0; i < 5; i++) r.push(await tilRamme(kode)); return r.sort((a, b) => a - b)[2]; };
  const tDL = await median("window.__datakart.settHash('valgt=rolle:daglig-leder')");
  const tSokEr = await median("window.__datakart.settHash('valgt=sok:er')");
  await side.evaluate(() => { location.hash = '#/datakart?valgt=rolle:daglig-leder&vis=stperoh'; });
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
  for (const [navn, h] of [['oversikt', '#/'], ['Om', '#/om'], ['Om (del)', '#/om/personvern'], ['Datakart', '#/datakart'], ['Datakart med valg', '#/datakart?valgt=pakke:regnskapsforer-lonn'],
    ['enkelttilganger', '#/enkelttilganger'], ['pakke', '#/pakke/regnskapsforer-lonn'], ['tjeneste', '#/tjeneste/ske-innrapportering-amelding'], ['rolle', '#/rolle/daglig-leder'],
    ['eier', '#/eier/skatteetaten'], ['område', '#/omrade/administrere-tilganger'], ['søk', '#/sok/lønn'], ['Fant ikke (pakke)', '#/pakke/finnes-ikke'], ['Fant ikke (tjeneste)', '#/tjeneste/finnes-ikke'],
    ['Egne roller', '#/roller']]) {
    const forKonsoll = konsoll.length;
    await side.evaluate((x) => { location.hash = x; }, h);
    await side.waitForFunction(() => !document.querySelector('#innhold[aria-busy]') && document.querySelector('#innhold .h1, #innhold .feil-tittel, #innhold .kart-rot, #kart-rot'));
    await side.waitForTimeout(150);
    // «Fant ikke»-rutene gir 404 fra API-et med vilje; nettleseren logger det som en ressursfeil.
    if (/^Fant ikke/.test(navn)) for (let i = konsoll.length - 1; i >= forKonsoll; i--) if (/status of 404/.test(konsoll[i])) konsoll.splice(i, 1);
    const avvik = await merkevare(side);
    sjekk(`${navn}: navn «Navigatøren», kompasslogo, favicon, sidetittel og bunntekst`, avvik.length === 0, avvik.join(', '));
  }
  await side.evaluate(() => { location.hash = '#/'; });
  await side.waitForFunction(() => document.querySelector('#innhold .h1') && /Hvem får gjøre hva/.test(document.querySelector('#innhold .h1').textContent));
  sjekk('oversikten har slagordet under overskriften', await side.evaluate((s) => { const h = document.querySelector('#innhold .h1'); const n = h.nextElementSibling; return !!n && n.classList.contains('slagord') && n.textContent === s; }, SLAGORD));
  sjekk('meta description begynner med slagordet og nevner Navigatøren', await side.evaluate((s) => { const c = document.querySelector('meta[name="description"]').content; return c.startsWith(s) && c.includes('Navigatøren'); }, SLAGORD));
  await bilde(side, '20-oversikt-merkevare');
  await side.evaluate(() => { location.hash = '#/om'; });
  await side.waitForFunction(() => document.querySelector('#innhold .om-tekst'));
  sjekk('Om-siden har slagordet, «Navigatøren» i ingressen og avsnittet om privat initiativ', await side.evaluate((s) => (document.querySelector('#innhold .slagord') || {}).textContent === s
    && /^Navigatøren viser/.test(document.querySelector('#innhold .ingress').textContent) && /Hva Navigatøren er/.test(document.querySelector('#innhold').innerText)
    && /privat initiativ uten tilknytning til Altinn eller Digitaliseringsdirektoratet/.test(document.querySelector('#innhold .om-tekst').innerText), SLAGORD));
  const fav = await side.evaluate(async () => { const r = await fetch('assets/favicon.svg'); return { status: r.status, type: r.headers.get('content-type') || '', tekst: await r.text() }; });
  sjekk('favicon.svg finnes og er et kompass i SVG', fav.status === 200 && /svg/.test(fav.type) && /<svg/.test(fav.tekst) && /circle/.test(fav.tekst), fav.status + ' ' + fav.type);
  // den gamle oversikten (index.html i roten) åpnes som fil
  const gammel = await kontekst.newPage();
  gammel.on('pageerror', (e) => konsoll.push('pageerror (gammel oversikt): ' + e.message));
  await gammel.goto('file://' + path.resolve(__dirname, '../../index.html') + '#pakker');
  await gammel.waitForSelector('.merke-navn');
  const go = await gammel.evaluate((bunn) => ({ navn: document.querySelector('.merke-navn').textContent, slagord: (document.querySelector('.merke-slagord') || {}).textContent,
    logo: !!document.querySelector('.merke svg[aria-hidden="true"] .merke-skive') && !!document.querySelector('.merke svg .merke-nord'),
    bunn: (document.querySelector('footer.bunn') || {}).textContent === bunn, fav: /^data:image\/svg\+xml,/.test((document.querySelector('link[rel="icon"]') || {}).href || ''),
    tittel: document.title, desc: (document.querySelector('meta[name="description"]') || {}).content || '',
    gammelt: /datanavigator/i.test(document.body.innerText + document.title) || /navigatoren/.test(document.body.innerText) }), BUNNTEKST);
  sjekk('gammel oversikt: navn, kompasslogo, slagord, favicon og bunntekst', go.navn === 'Navigatøren' && go.slagord === SLAGORD && go.logo && go.bunn && go.fav && /Navigatøren$/.test(go.tittel)
    && go.desc.startsWith(SLAGORD) && !go.gammelt, JSON.stringify(go));
  if (BILDER) await gammel.screenshot({ path: path.join(BILDER, '21-gammel-oversikt.png') });
  await gammel.close();

  // smal skjerm: kartet følger bredden, skuffen står under kartflaten, ingen vannrett rulling
  const smal = await kontekst.newPage();
  smal.on('pageerror', (e) => konsoll.push('pageerror (smal): ' + e.message));
  smal.on('console', (m) => { if (m.type() === 'error') konsoll.push('smal: ' + m.text()); });
  await smal.setViewportSize({ width: 390, height: 844 });
  await smal.goto(BASIS + '/#/datakart?valgt=pakke:regnskapsforer-lonn');
  await smal.waitForFunction(() => window.__datakart && window.__datakart.valgt());
  await rolig(smal);
  const sm = await smal.evaluate(() => { const r = document.querySelector('#kart-rot'), f = r.querySelector('.kart-flate'), sk = r.querySelector('.kart-skuff');
    return { mw: window.__datakart.K.MW, rot: r.clientWidth, flate: Math.round(f.getBoundingClientRect().right), vindu: innerWidth, under: !!sk && sk.parentElement === r && sk.getBoundingClientRect().top >= f.getBoundingClientRect().bottom, sw: document.documentElement.scrollWidth }; });
  sjekk('smal skjerm (390 px): hele kartflaten synlig og skuffen under kartet', sm.mw <= sm.rot && sm.flate <= sm.vindu && sm.under && sm.sw <= sm.vindu, JSON.stringify(sm));
  await bilde(smal, '13-smal');
  await smal.close();
  sjekk('ingen konsollfeil', konsoll.length === 0, konsoll.slice(0, 5).join(' | '));

  await nettleser.close();
  console.log(`\n${ok} ok, ${feil.length} feil`);
  if (feil.length) { console.log(feil.map((f) => ' - ' + f).join('\n')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(2); });
