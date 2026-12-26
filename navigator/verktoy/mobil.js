/* Mobilsjekk for testpakkene: kjøres i en side med en mobil- eller nettbrettenhet fra Playwright
 * (devices['iPhone 13'], devices['iPad Mini'] eller en egen bredde med hasTouch/isMobile).
 *
 *   const { mobilsjekk, beskrivMobil, ENHETER } = require('./mobil');
 *   const avvik = await mobilsjekk(side);        // [] når alt er i orden
 *
 * Sjekker:
 *   – rull: ingen vannrett rulling på siden (scrollWidth > clientWidth)
 *   – bred: ingen synlige elementer går ut over skjermkanten, med mindre de ligger i en egen rullboks
 *     (overflow-x: auto/scroll/hidden), for eksempel brede tabeller
 *   – tekst: ingen tekst ligger oppå annen tekst (rektanglene til tekstnodene overlapper). Paneler og dialoger som
 *     legger seg over siden med vilje (Innstillinger, søkeforslag, utskriftsvisningen, Del lenke, merkelapper i kartet),
 *     og selve kartflaten og klyngegrafen, er unntatt.
 *   – trykk: med grov peker (berøring) har knapper, faner, brikker, skjemafelt og lenker som står alene minst 44 × 44 px
 *     trykkflate. Unntatt: lenker i løpende tekst og i tabellceller (WCAG 2.5.8 gjør unntak for disse), punktene i kartet
 *     (tjenester, perler, noder, «+ flere», nettsidelenker), som har en usynlig trykkflate rundt seg (::after), og boksene
 *     i klyngegrafen, som er plassert av utregningen i kart.js. For nøkkeltallene i toppfeltet måles hele ruten, som er lenkens
 *     trykkflate. Ikoner med forklaringsboble som kan få fokus (tabindex="0"), er også med: der er trykkflaten en usynlig
 *     ::after rundt ikonet.
 */
'use strict';
const { devices } = require('playwright');

/** Enhetene som brukes i mobilsjekkene: iPhone 13 (390 px), iPad Mini (768 px) og en smal telefon (360 px). */
const ENHETER = {
  'iPhone 13': devices['iPhone 13'],
  'iPad Mini': devices['iPad Mini'],
  '360 px': { ...devices['iPhone 13'], viewport: { width: 360, height: 740 }, screen: { width: 360, height: 740 } },
};

function sjekkISiden(opt) {
  const ut = [];
  const de = document.documentElement, vb = de.clientWidth;
  const beskriv = (e) => {
    const d = [];
    for (let x = e; x && x !== document.body && d.length < 3; x = x.parentElement) d.unshift(x.tagName.toLowerCase() + (x.id ? '#' + x.id : '') + (x.classList && x.classList.length ? '.' + [...x.classList].slice(0, 2).join('.') : ''));
    return d.join(' > ');
  };
  const vises = (e) => {
    if (!e.getClientRects().length) return false;
    for (let x = e; x; x = x.parentElement) { const cs = getComputedStyle(x); if (cs.visibility === 'hidden' || cs.display === 'none') return false; }
    return true;
  };
  const iRullboks = (e) => { for (let x = e.parentElement; x && x !== document.body && x !== de; x = x.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(x).overflowX)) return true; return false; };
  const iFast = (e) => { for (let x = e; x && x !== document.body; x = x.parentElement) if (getComputedStyle(x).position === 'fixed') return true; return false; };

  // vannrett rulling
  const rull = de.scrollWidth - vb;
  if (rull > 0) ut.push({ regel: 'rull', mal: 'html', tekst: `siden ruller ${rull} px vannrett (scrollWidth ${de.scrollWidth} > ${vb})` });

  // elementer utenfor skjermkanten
  let brede = 0;
  for (const e of document.querySelectorAll('body *')) {
    if (brede >= 5) break;
    if (e.closest('svg, .skjult, .hopp, [hidden]') || !vises(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if ((r.right > vb + 1 || r.left < -1) && !iRullboks(e) && !iFast(e)) { brede++; ut.push({ regel: 'bred', mal: beskriv(e), tekst: `går utenfor skjermen (${Math.round(r.left)}–${Math.round(r.right)} px, skjermen er ${vb} px)` }); }
  }

  // tekst oppå tekst (innhold som er inert, ligger bak en modal dialog i fullskjerm og vises ikke)
  const unntatt = '[inert], .kart-flate, .kart-panel-innhold, #innst-panel, #sok-panel, #rapport-visning, .kart-del-panel, .kart-tip, .kart-oy-tip, dialog, .skjult, .hopp, [hidden], svg' + (opt.unntak ? ', ' + opt.unntak : '');
  const biter = [];
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (!n.textContent.trim()) continue;
    const el = n.parentElement;
    if (!el || el.closest(unntatt) || !vises(el)) continue;
    const rg = document.createRange(); rg.selectNodeContents(n);
    // tekst i en rullboks klippes til den synlige delen av boksen (det som er rullet bort, ligger ikke oppå noe)
    const klipp = []; for (let x = el; x && x !== document.body && x !== de; x = x.parentElement) { const cs = getComputedStyle(x); if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') klipp.push(x.getBoundingClientRect()); }
    for (const r0 of rg.getClientRects()) {
      let r = { left: r0.left, right: r0.right, top: r0.top, bottom: r0.bottom };
      for (const k of klipp) r = { left: Math.max(r.left, k.left), right: Math.min(r.right, k.right), top: Math.max(r.top, k.top), bottom: Math.min(r.bottom, k.bottom) };
      if (r.right - r.left > 2 && r.bottom - r.top > 2) biter.push({ r, el, t: n.textContent.trim().slice(0, 30) });
    }
  }
  let tekst = 0;
  for (let i = 0; i < biter.length && tekst < 5; i++) for (let j = i + 1; j < biter.length && tekst < 5; j++) {
    const a = biter[i], b = biter[j];
    if (a.el === b.el) continue;
    const p = a.r, q = b.r;
    if (p.left < q.right - 2 && p.right > q.left + 2 && p.top < q.bottom - 3 && p.bottom > q.top + 3) { tekst++; ut.push({ regel: 'tekst', mal: beskriv(a.el), tekst: `«${a.t}» ligger oppå «${b.t}» (${beskriv(b.el)})` }); }
  }

  // trykkflate med grov peker
  if (matchMedia('(pointer: coarse)').matches) {
    const sel = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"], [role="switch"], [role="option"], [tabindex="0"][data-boble], [tabindex="0"][data-boble-rekke]';
    const unntak = '.kart-s, .kart-n, .kart-pluss, .kart-ext:not(.kart-ext-liten), .kart-g-boks, .r-chip-x' + (opt.trykkUnntak ? ', ' + opt.trykkUnntak : '');
    for (const e of document.querySelectorAll(sel)) {
      if (e.closest('[hidden], [inert], .skjult, svg') || e.matches('.hopp, .skjult') || !vises(e)) continue;
      if (e.matches(unntak)) continue;
      if (e.matches('input[type="checkbox"], input[type="radio"]')) { const l = e.closest('label') || (e.id && document.querySelector(`label[for="${CSS.escape(e.id)}"]`)); if (l) continue; }
      const cs = getComputedStyle(e);
      if (e.matches('a') && cs.display === 'inline' && !e.closest('nav')) continue; // lenke i løpende tekst
      if (e.matches('a') && e.closest('td, th')) continue; // lenke i en tabellcelle
      // Nøkkeltallene i toppfeltet: hele ruten (tall og etikett) er trykkflaten (::after over ruten), så det er ruten som måles.
      let r = (e.matches('.nokkeltall dd a') ? e.closest('.nokkeltall > div') : e).getBoundingClientRect();
      // Ikonene med boble er små; trykkflaten er en usynlig ::after rundt dem.
      const etter = e.matches('[data-boble], [data-boble-rekke]') && getComputedStyle(e, '::after');
      if (etter && etter.content !== 'none' && etter.position === 'absolute' && parseFloat(etter.width) > r.width) r = { width: parseFloat(etter.width), height: parseFloat(etter.height) };
      if (r.width < 1 || r.height < 1) continue;
      if (r.width < 43.5 || r.height < 43.5) ut.push({ regel: 'trykk', mal: beskriv(e), tekst: `trykkflaten er ${Math.round(r.width)} × ${Math.round(r.height)} px «${(e.getAttribute('aria-label') || e.textContent || e.value || '').trim().slice(0, 30)}»` });
    }
  }
  return ut;
}

/**
 * Kjører mobilsjekkene i siden og gir en liste over avvik ({ regel, mal, tekst }). Tom liste = ingen avvik.
 * opt.unntak: flere velgere som unntas fra tekstoverlapp. opt.trykkUnntak: flere velgere som unntas fra trykkflaten.
 */
async function mobilsjekk(side, opt = {}) {
  // overganger og innfading gjøres ferdige først
  await side.evaluate(() => { for (const a of document.getAnimations()) { try { a.finish(); } catch { /* uendelig animasjon */ } } });
  return side.evaluate(sjekkISiden, { unntak: opt.unntak || '', trykkUnntak: opt.trykkUnntak || '' });
}

/** Kort tekst for en feilmelding i testene. */
const beskrivMobil = (avvik) => avvik.slice(0, 6).map((a) => `${a.regel} ${a.mal}: ${a.tekst}`).join(' | ');

module.exports = { mobilsjekk, beskrivMobil, ENHETER };
