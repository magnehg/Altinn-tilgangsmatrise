#!/usr/bin/env node
/* Røyktest for Datakart (#/datakart) i en ekte nettleser (Playwright + Chromium).
 *
 *   node navigator/verktoy/test-datakart.js [basis-URL] [mappe-for-skjermbilder]
 *
 * Start utviklingsserveren først (se README). Standard basis-URL er http://127.0.0.1:8765.
 * Dekker: tom start, søk, velg pakke, grafen i «Velg klynge» (område, pakker, tjenester, piler, «+ N flere», tastatur, tema, smal skjerm), merkelapp ved pekeren over en lenke, klikk på lenken, bytte til
 * liste og tilbake, «Vis i datakart» og «Åpne i liste», fargetema, at Altinn 2 er fjernet (ingen bryter i Innstillinger, ingen spor i siden,
 * gamle lenker med versjon=/a2= og gamle lagrede valg tåles og ryddes bort), «Gjelder for», at sektorvalget er borte (gammel lagret verdi og sektor= tåles), delbar lenke, ingen overlappende tekst,
 * enkelttilganger (Vis: Enkelttilganger markerer tjenester som kan delegeres enkeltvis, listen #/enkelttilganger med søk og
 * filter, tall i toppfeltet, på oversikten og Om-siden), «Privatperson» i «Gjelder for», forsiden etter skissen F01 (uten områdeliste og
 * detaljkolonne, søkefeltet i innholdet, snarveier, figuren, eksempler og «Gjelder for» med én boks i full bredde),
 * navn «Navigatøren», logo, favicon, sidetittel og bunntekst på alle ruter (også «Fant ikke» og Egne roller), slagordet på
 * oversikten og Om-siden og i meta description, den gamle oversikten (index.html i roten, åpnet som fil),
 * temaøyene (klikk på et tema i tomt kart åpner temaet; pekeren, dra, øy uten tjenester, valg står, smal skjerm),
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
  // #melding er den korte skjermlesermeldingen om brukerens eget valg, og tømmes etter 5 s.
  const m = document.querySelector('#melding'); const mt = m ? m.textContent : '';
  const deler = [mt ? document.body.innerText.split(mt).join('') : document.body.innerText, document.title];
  document.querySelectorAll('[aria-label],[title],[alt],[placeholder],input[value]').forEach((el) => {
    for (const a of ['aria-label', 'title', 'alt', 'placeholder', 'value']) if (el.getAttribute(a)) deler.push(el.getAttribute(a));
  });
  return deler.join('\n') + '\n' + location.href;
});
/** Navn, logo («Grønn rute»: bunn, startstrek og startpunkt, rute, mål og målpunkt), favicon, sidetittel og bunntekst, og ingen gamle navn i det brukeren ser. Gir en liste med avvik. */
const BUNNTEKST = 'Navigatøren er et privat initiativ uten tilknytning til Altinn eller Digitaliseringsdirektoratet.';
const SLAGORD = 'Skaper oversikt over virksomhetens Altinn-tilganger';
const merkevare = (side) => side.evaluate((bunn) => {
  const avvik = [];
  if ((document.querySelector('.topp .merke-navn') || {}).textContent !== 'Navigatøren') avvik.push('navn');
  if (!/^Navigatøren/.test((document.querySelector('.topp .merke') || { getAttribute: () => '' }).getAttribute('aria-label') || '')) avvik.push('aria-label på merket');
  if (!document.querySelector('.topp .merke svg[aria-hidden="true"]') || ['bunn', 'start', 'startpunkt', 'rute', 'mal', 'malpunkt'].some((d) => !document.querySelector('.topp .merke svg .merke-' + d)) || document.querySelector('.merke-fjell, .merke-sjo, .merke-skive, .merke-nord, .merke-sor, .merke-strek, .merke-ramme, .merke-nav')) avvik.push('logo');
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
  return { sel: S.sel, valgt: k.valgt(), svc: document.querySelectorAll('.kart-s[data-key^="S:"]').length, lenker: document.querySelectorAll('.kart-l').length,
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
  const nettleser = await chromium.launch();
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
  await side.goto(BASIS + '/?versjon=begge&a2=1#/datakart?sektor=offentlig');
  await side.waitForSelector('.kart-flate', { timeout: 15000 });
  await rolig(side);
  sjekk('ingen sektor: gammel lagret sektor er slettet og sektor= fjernet fra adressen', await side.evaluate(() => localStorage.getItem('navigator-sektor') === null && !/sektor/.test(location.href)),
    await side.evaluate(() => location.href));
  sjekk('ingen Altinn 2: gamle lagrede valg er slettet og versjon=/a2= fjernet fra adressen', await side.evaluate(() => localStorage.getItem('navigator-versjon') === null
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
  sjekk('kart.js og kart.css er lastet', await side.evaluate(() => !!document.querySelector('link[href="assets/kart.css"]')));
  const m0 = t.maaling;
  sjekk('ytelse: første tegning < 500 ms etter at dataene er lastet', m0.fraData < 500, m0.fraData.toFixed(1) + ' ms (dekoding ' + m0.prep.toFixed(1) + ' ms, tegning ' + m0.forste.toFixed(1) + ' ms)');
  await bilde(side, '01-tom-start');
  const t0 = await allTekst(side);
  sjekk('ingen Altinn 2-spor i kartet', !/Altinn ?2|altinn2|migrert/i.test(t0), (t0.match(/.{0,40}(Altinn ?2|altinn2|migrert).{0,40}/i) || [''])[0]);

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
  await side.waitForSelector('#innhold .h1:not(.kart-h1)');   // ikke kartets egen overskrift, som står til listen er tegnet
  sjekk('Liste: samme valg (tjenesteeier Skatteetaten)', (await side.textContent('#innhold .h1')).trim() === 'Skatteetaten' && !(await side.isVisible('.kart-flate')), (await side.textContent('#innhold .h1')).trim());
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
  // Velg klynge: forenklet graf (området, pakkene, tjenestene) i stedet for de overlappende rammene
  let g = await grafen(side);
  sjekk('klyngen er en graf: området, pakkene og tjenestene, ingen rammer med prikker', g && g.omrade === 1 && g.grupper >= 9 && g.tjenester > 0 && g.rammer === 0, JSON.stringify(g && { o: g.omrade, gr: g.grupper, tj: g.tjenester, r: g.rammer }));
  sjekk('graf (Personale): høyst rundt 30 tjenester, hver én gang, og «+ N flere» for resten', g.tjenester <= 32 && g.unike === g.tjenester && g.flere.length > 0 && g.flere.every((t) => /^\+ \d+ flere$/.test(t)) && g.tellerOk, g.tjenester + ' / ' + g.flere.join(', '));
  sjekk('graf (Personale): én pil fra området til hver gruppe og én fra hver gruppe til hver tjeneste den har', g.pilerOmr === g.grupper && g.pilerTj === g.medlemskap && g.svgPiler === g.pilerOmr + g.pilerTj, g.pilerOmr + ' + ' + g.pilerTj);
  sjekk('graf (Personale): ingen bokser over hverandre, ingen kuttet tekst, ingen vannrett rulling, alle knapper har aria-label', g.over === 0 && !g.kuttet.length && g.rull <= 0 && g.utenNavn === 0, JSON.stringify({ over: g.over, kuttet: g.kuttet.slice(0, 3), rull: g.rull }));
  // administrere-tilganger: 5 pakker og 8 tjenester, alt vises
  await side.evaluate(() => { location.hash = '#/datakart?valgt=omrade:administrere-tilganger'; });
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
  sjekk('graf: klikk på en pakke velger pakken', /valgt=pakke:/.test(await side.evaluate(() => location.hash)));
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
  await side.evaluate(() => { location.hash = '#/datakart?valgt=omrade:skatt-avgift-regnskap-og-toll'; });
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

  // ---------- 8) Altinn 2 er fjernet: ingen bryter i Innstillinger, ingen kantsone, ingen versjon i delbar lenke ----------
  await side.click('#innst-knapp');
  const innst = await side.evaluate(() => document.querySelector('#innst-panel').textContent);
  sjekk('Innstillinger: ingen bryter eller tekst om Altinn 2', !(await side.$('#a2-bryter')) && !(await side.$('#a2-valg')) && !/Altinn ?2|Altinn-versjon/i.test(innst));
  await side.keyboard.press('Escape');
  t = await tilstand(side);
  const ta = await allTekst(side);
  sjekk('ingen statuschips, ingen kantsone og ingen egen avkrysning i kartet', !(await side.$('#statuschips')) && !(await side.$('.kart-band'))
    && (await side.$$('.kart input[type="checkbox"]')).length === 0);
  sjekk('valget står, og ingen spor av Altinn 2 i siden', t.valgt && t.valgt.id === 'regnskapsforer-lonn' && !/Altinn ?2|altinn2|migrert/i.test(ta),
    (ta.match(/.{0,40}(Altinn ?2|altinn2|migrert).{0,40}/i) || [''])[0]);
  const delUten = await side.evaluate(() => window.__datakart.K.shareUrl());
  sjekk('delbar lenke uten versjon= og a2=', !/versjon=|a2=/.test(delUten) && /#\/datakart\?/.test(delUten), delUten);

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

  // ---------- å bla i skuffen: et klikk bytter visning, «+» legger til, Tilbake og nettleserens tilbake går til forrige ----------
  {
    const s3 = await kontekst.newPage();
    s3.on('pageerror', (e) => konsoll.push('pageerror (bla): ' + e.message));
    await s3.goto(BASIS + '/#/datakart?valgt=eier:skatteetaten');
    await s3.waitForFunction(() => window.__datakart && window.__datakart.valgt() && window.__datakart.valgt().id === 'skatteetaten');
    await rolig(s3);
    const st = () => s3.evaluate(() => { const S = window.__datakart.K.state; return { sel: S.sel, fo: S.fo.slice(), xp: S.xp.slice(), hash: location.hash, n: S.hist.length }; });
    const temaRad = (i) => s3.evaluate((i) => { const g = [...document.querySelectorAll('.kart-skuff h3')].find((h) => /^Temaer \(bobler\)/.test(h.textContent)); const r = g.parentElement.querySelectorAll('.kart-rad'); r[i].click(); return r[i].querySelector('.kart-rad-navn').textContent; }, i);
    const venteHash = (h) => s3.waitForFunction((h) => location.hash !== h, h, { timeout: 3000 }).catch(() => null);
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
  sjekk('toppfeltet (skjult på forsiden): Enkelttilganger 1 699 med lenke til listen', !!tEnk && tEnk[1].startsWith('1\u00a0699') && tEnk[2] === '#/enkelttilganger', JSON.stringify(tEnk));
  const start = await side.$$eval('#innhold .fakta > div', (d) => d.map((x) => [x.querySelector('dt').textContent, x.querySelector('dd').textContent, x.querySelector('a') ? x.querySelector('a').getAttribute('href') : null]));
  sjekk('oversikten: fem nøkkeltall, det femte er Enkelttilganger (1 699) og klikkbart', start.length === 5 && start[4][0] === 'Enkelttilganger' && start[4][1] === '1\u00a0699' && start[4][2] === '#/enkelttilganger',
    start.map((x) => x[0] + ' ' + x[1]).join(' · '));
  sjekk('oversikten: boksen heter Privatperson', (await side.$$eval('#innhold .boks h2', (h) => h.map((x) => x.textContent))).join(',') === 'Virksomhet,Privatperson');
  // ---------- forsiden etter skissen F01: uten områdeliste og detaljkolonne, søk i innholdet, figuren og eksemplene ----------
  const fs = await side.evaluate(() => {
    const synlig = (sel) => { const e = document.querySelector(sel); return !!e && e.checkVisibility(); };
    const sok = document.querySelector('.sok');
    const midt = document.querySelector('#innhold .forside').getBoundingClientRect();
    return {
      venstre: synlig('#omrader'), hoyre: synlig('#hoyre'), toppTall: synlig('#nokkeltall'), modus: document.body.classList.contains('forside-modus'),
      sokIForside: !!sok && !!sok.closest('#innhold .forside-sokrad') && !!document.querySelector('#innhold #sok-felt'), knapp: (document.querySelector('#forside-sokknapp') || {}).textContent,
      plass: document.querySelector('#sok-felt').placeholder, bredde: Math.round(midt.width),
      etikett: document.querySelector('#innhold .etikett').textContent, ingress: document.querySelector('#innhold .ingress').textContent,
      snarveier: [...document.querySelectorAll('.forside-snarveier a')].map((x) => [x.textContent, x.getAttribute('href')]),
      rekkefolge: [...document.querySelector('#innhold .forside').children].map((x) => x.className.split(' ')[0] || x.tagName.toLowerCase()).join(','),
      figur: !!document.querySelector('.forside-figur .tilgangsfigur svg #tf-tittel') && document.querySelector('.forside-figur .kort-hode h2').textContent,
      eksempler: document.querySelectorAll('.forside-eksempler .ogsa-lenke').length, om: !!document.querySelector('#innhold .side-merknad a[href="#/om"]'),
    };
  });
  sjekk('forsiden: ingen områdeliste til venstre, ingen detaljkolonne til høyre og ingen nøkkeltall i toppfeltet', fs.modus && !fs.venstre && !fs.hoyre && !fs.toppTall, JSON.stringify([fs.venstre, fs.hoyre, fs.toppTall]));
  sjekk('forsiden: innholdet er sentrert og høyst 1000 piksler bredt', fs.bredde <= 1000 && fs.bredde > 900, String(fs.bredde));
  sjekk('forsiden: etikett, ingress og rekkefølge som i F01 (søk, snarveier, nøkkeltall, boksene, figuren, eksempler)', fs.etikett === 'Oversikt · gjelder for alle' && /eller utforsk fullmaktsområdene\.$/.test(fs.ingress)
    && /^etikett,h1,slagord,ingress,forside-sokrad,forside-snarveier,fakta,todelt,kort,ogsa,side-merknad$/.test(fs.rekkefolge), fs.rekkefolge);
  sjekk('forsiden: søkefeltet står i innholdet med «Søk»-knapp og teksten fra F01', fs.sokIForside && fs.knapp === 'Søk' && fs.plass === 'Søk etter pakke, tjeneste, rolle eller tjenesteeier', JSON.stringify([fs.sokIForside, fs.knapp, fs.plass]));
  sjekk('forsiden: snarveiene Utforsk fullmaktsområdene, Åpne Datakart og Enkelttilganger', fs.snarveier.length === 3 && fs.snarveier[0][0] === 'Utforsk fullmaktsområdene' && /^#\/omrade\//.test(fs.snarveier[0][1])
    && fs.snarveier[1].join(' ') === 'Åpne Datakart #/datakart' && fs.snarveier[2].join(' ') === 'Enkelttilganger #/enkelttilganger', JSON.stringify(fs.snarveier));
  sjekk('forsiden: figuren «Slik gis tilgang», fem eksempler og lenke til Om', fs.figur === 'Slik gis tilgang' && fs.eksempler === 5 && fs.om, JSON.stringify([fs.figur, fs.eksempler, fs.om]));
  await side.fill('#sok-felt', 'lønn');
  await side.waitForSelector('#sok-panel:not([hidden]) .sok-treff');
  sjekk('forsiden: søkefeltet i innholdet gir forslag under feltet', await side.evaluate(() => !!document.querySelector('#sok-panel').closest('#innhold .forside-sokrad')));
  await side.click('#forside-sokknapp');
  // Vent til forsiden faktisk er byttet ut: rett etter adresseendringen står forsidens overskrift ennå i innholdet.
  await side.waitForFunction(() => decodeURIComponent(location.hash) === '#/sok/lønn' && document.querySelector('#innhold .h1') && !document.querySelector('#innhold .forside') && !document.querySelector('#innhold[aria-busy]'));
  const etterSok = await side.evaluate(() => ({ topp: !!document.querySelector('.topp-indre > .sok #sok-felt'), venstre: document.querySelector('#omrader').checkVisibility(), tall: document.querySelector('#nokkeltall').checkVisibility(), modus: document.body.classList.contains('forside-modus') }));
  sjekk('forsiden: «Søk» viser alle treff, og søkefeltet, områdelisten og nøkkeltallene er tilbake i vanlig oppsett', etterSok.topp && etterSok.venstre && etterSok.tall && !etterSok.modus, JSON.stringify(etterSok));
  await side.fill('#sok-felt', '');
  await side.evaluate(() => { location.hash = '#/'; });
  await side.waitForSelector('#innhold .forside-sokrad .sok');
  await side.click('#gjelder-for button[data-for="virksomhet"]');
  await side.waitForFunction(() => document.querySelectorAll('#innhold .boks').length === 1 && document.querySelector('#innhold .forside-sokrad .sok'));
  const enBoks = await side.evaluate(() => { const b = document.querySelector('#innhold .boks'), t = document.querySelector('#innhold .todelt'); return { navn: b.querySelector('h2').textContent, full: Math.abs(b.getBoundingClientRect().width - t.getBoundingClientRect().width) < 2, etikett: document.querySelector('#innhold .etikett').textContent }; });
  sjekk('forsiden: «Gjelder for» Virksomhet viser bare den boksen, i full bredde, og søkefeltet blir stående', enBoks.navn === 'Virksomhet' && enBoks.full && enBoks.etikett === 'Oversikt · gjelder for virksomhet', JSON.stringify(enBoks));
  await side.click('#gjelder-for button[data-for="alle"]');
  await side.waitForFunction(() => document.querySelectorAll('#innhold .boks').length === 2);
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
    && !!document.querySelector('#innhold .h1 .enk-ikon') && [...document.querySelectorAll('#innhold .fakta dt')].some((d) => d.textContent === 'Kan delegeres enkeltvis')));
  await bilde(side, '16-tjeneste-enkeltvis');
  await side.evaluate(() => { location.hash = '#/pakke/a-ordning'; });
  await side.waitForSelector('#innhold .radliste');
  sjekk('pakkelisten: tjenester som kan delegeres enkeltvis er merket', (await side.$$('#innhold .rad .enk-ikon')).length > 0);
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
    sjekk(`${navn}: navn «Navigatøren», logo, favicon, sidetittel og bunntekst`, avvik.length === 0, avvik.join(', '));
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
  sjekk('favicon.svg finnes og er logoen «Grønn rute» i SVG (grønn rute, kobberfarget mål)', fav.status === 200 && /svg/.test(fav.type) && /<svg/.test(fav.tekst) && /M18 17L46 47/.test(fav.tekst) && /#5fb0a3/.test(fav.tekst) && /#c9822f/.test(fav.tekst), fav.status + ' ' + fav.type);
  // den gamle oversikten (index.html i roten) åpnes som fil
  const gammel = await kontekst.newPage();
  gammel.on('pageerror', (e) => konsoll.push('pageerror (gammel oversikt): ' + e.message));
  await gammel.goto('file://' + path.resolve(__dirname, '../../index.html') + '#pakker');
  await gammel.waitForSelector('.merke-navn');
  const go = await gammel.evaluate((bunn) => ({ navn: document.querySelector('.merke-navn').textContent, slagord: (document.querySelector('.merke-slagord') || {}).textContent,
    logo: !!document.querySelector('.merke svg[aria-hidden="true"]') && ['bunn', 'start', 'startpunkt', 'rute', 'mal', 'malpunkt'].every((d) => !!document.querySelector('.merke svg .merke-' + d)) && !document.querySelector('.merke-fjell, .merke-sjo, .merke-skive, .merke-nord, .merke-sor, .merke-strek, .merke-ramme, .merke-nav'),
    bunn: (document.querySelector('footer.bunn') || {}).textContent === bunn, fav: /^data:image\/svg\+xml,/.test((document.querySelector('link[rel="icon"]') || {}).href || '') && decodeURIComponent((document.querySelector('link[rel="icon"]') || {}).href || '').includes('M18 17L46 47'),
    tittel: document.title, desc: (document.querySelector('meta[name="description"]') || {}).content || '',
    gammelt: /datanavigator/i.test(document.body.innerText + document.title) || /navigatoren/.test(document.body.innerText) }), BUNNTEKST);
  sjekk('gammel oversikt: navn, logo, slagord, favicon og bunntekst', go.navn === 'Navigatøren' && go.slagord === SLAGORD && go.logo && go.bunn && go.fav && /Navigatøren$/.test(go.tittel)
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
  await smal.evaluate(() => { location.hash = '#/datakart?valgt=omrade:personale'; });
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
  await mxs.goto(BASIS + '/#/datakart?valgt=pakke:regnskapsforer-lonn');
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
  await oy.goto(BASIS + '/#/datakart');
  await oy.waitForFunction(() => window.__datakart && document.querySelector('.kart-flate'));
  await oy.click('#gjelder-for button[data-for="alle"]');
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
  await oy.evaluate(() => { location.hash = '#/datakart?valgt=pakke:regnskapsforer-lonn'; });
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
  await oy.click('#gjelder-for button[data-for="person"]');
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
  await oy.click('#gjelder-for button[data-for="alle"]');
  await oy.close();
  // smal skjerm og berøring: et trykk på en øy fungerer likt
  const oyM = await nettleser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const mob = await oyM.newPage();
  mob.on('pageerror', (e) => konsoll.push('pageerror (øy mobil): ' + e.message));
  mob.on('console', (m) => { if (m.type() === 'error') konsoll.push('øy mobil: ' + m.text()); });
  await mob.goto(BASIS + '/#/datakart');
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
  sjekk('ingen konsollfeil', konsoll.length === 0, konsoll.slice(0, 5).join(' | '));

  await nettleser.close();
  console.log(`\n${ok} ok, ${feil.length} feil`);
  if (feil.length) { console.log(feil.map((f) => ' - ' + f).join('\n')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(2); });
