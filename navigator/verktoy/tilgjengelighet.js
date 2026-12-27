/* Automatisk tilgjengelighetssjekk (WCAG 2.1 A og AA) for testpakkene, uten nett.
 *
 *   const { tilgjengelighet, axeKilde } = require('./tilgjengelighet');
 *   const brudd = await tilgjengelighet(side);          // [] når alt er i orden
 *
 * Med axe-core: sett miljøvariabelen AXE_CORE til stien til axe.min.js (for eksempel fra `npm i axe-core` i en mappe
 * utenfor repoet), eller ha axe-core der Node finner den (NODE_PATH). axe-core ligger ikke i repoet (lisensen er MPL-2.0),
 * og hentes aldri fra nettet: skriptet leses fra disk og settes inn i siden.
 * Uten axe-core kjøres bare de egne sjekkene under. De kjøres alltid, også sammen med axe-core:
 *   – kontrast for all synlig tekst, også tekst utenfor vinduet og i rullefelt (axe-core måler bare det som vises):
 *     4,5:1, og 3:1 for stor tekst (minst 24 px, eller 18,66 px og fet)
 *   – navn på knapper, lenker og skjemafelt; etikett for hvert felt; synlig tekst først i navnet («etikett i navn»)
 *   – unike id-er, lang på <html>, sidetittel, nøyaktig én <h1> og ingen hopp i overskriftsnivåene i hovedinnholdet
 *   – bilder og role="img" har alternativtekst; aria-hidden skjuler ikke noe som kan få fokus
 *
 * Kjente unntak (vurdert som ikke-brudd, se README under «Tilgjengelighet»):
 *   – scrollable-region-focusable på søkeforslagene (#sok-panel): listen er en combobox-liste som betjenes med
 *     piltastene fra søkefeltet (aria-activedescendant), og det valgte forslaget rulles alltid inn i synet.
 *   – label-content-name-mismatch på tjeneste- og gruppeboksene i klyngegrafen (.kart-g-tjeneste, .kart-g-gruppe): lange navn er delt med
 *     bindestrek eller kuttet med «…» for å få plass, mens navnet har hele tjenestenavnet først.
 */
'use strict';
const fs = require('fs');
const path = require('path');

/** Stien til axe.min.js, eller null når axe-core ikke finnes lokalt. */
function axeKilde() {
  const kandidater = [];
  if (process.env.AXE_CORE) kandidater.push(process.env.AXE_CORE);
  try { kandidater.push(require.resolve('axe-core/axe.min.js')); } catch { /* ikke installert */ }
  for (const k of kandidater) {
    const fil = fs.existsSync(k) && fs.statSync(k).isDirectory() ? path.join(k, 'axe.min.js') : k;
    if (fs.existsSync(fil)) return fil;
  }
  return null;
}
let axeTekst;
function axeSkript() {
  if (axeTekst === undefined) { const f = axeKilde(); axeTekst = f ? fs.readFileSync(f, 'utf8') : null; }
  return axeTekst;
}

const UNNTAK = [
  { regel: 'scrollable-region-focusable', mal: '#sok-panel' },
  { regel: 'label-content-name-mismatch', mal: '.kart-g-tjeneste' },
  { regel: 'label-content-name-mismatch', mal: '.kart-g-gruppe' },
];

/** De egne sjekkene. Kjøres i siden. */
function egneSjekker() {
  const ut = [];
  const legg = (regel, el, tekst) => ut.push({ regel, mal: beskriv(el), tekst });
  function beskriv(e) {
    if (!e || !e.tagName) return '';
    const d = [];
    for (let x = e; x && x !== document.body && d.length < 3; x = x.parentElement) d.unshift(x.tagName.toLowerCase() + (x.id ? '#' + x.id : '') + (x.classList && x.classList.length ? '.' + [...x.classList].slice(0, 2).join('.') : ''));
    return d.join(' > ');
  }
  const vises = (e) => {
    if (!e.getClientRects().length) return false;
    for (let x = e; x; x = x.parentElement) { const cs = getComputedStyle(x); if (cs.visibility === 'hidden' || cs.display === 'none') return false; }
    return true;
  };
  const skjultForAT = (e) => !!e.closest('[aria-hidden="true"], [hidden], [inert]');
  const tekstAv = (e) => (e.textContent || '').replace(/\s+/g, ' ').trim();
  const navnAv = (e) => {
    const lb = e.getAttribute('aria-labelledby');
    if (lb) { const t = lb.split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map(tekstAv).join(' ').trim(); if (t) return t; }
    const al = (e.getAttribute('aria-label') || '').trim(); if (al) return al;
    if (e.labels && e.labels.length) { const t = [...e.labels].map(tekstAv).join(' ').trim(); if (t) return t; }
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.tagName)) return (e.getAttribute('title') || e.getAttribute('placeholder') || (['submit', 'button', 'reset'].includes(e.type) ? e.value : '') || '').trim();
    const kopi = e.cloneNode(true);
    kopi.querySelectorAll('[aria-hidden="true"], svg:not([aria-label]):not([aria-labelledby])').forEach((x) => x.remove());
    kopi.querySelectorAll('img[alt], [role="img"][aria-label]').forEach((x) => x.replaceWith(' ' + (x.getAttribute('alt') || x.getAttribute('aria-label')) + ' '));
    const t = tekstAv(kopi); if (t) return t;
    return (e.getAttribute('title') || '').trim();
  };
  const ord = (s) => s.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  // Grunnleggende for dokumentet
  if (!document.documentElement.getAttribute('lang')) legg('html-lang', document.documentElement, 'lang mangler på <html>');
  if (!document.title.trim()) legg('document-title', document.documentElement, 'tom sidetittel');
  const ider = new Map();
  for (const e of document.querySelectorAll('[id]')) { if (e.closest('svg defs')) continue; ider.set(e.id, (ider.get(e.id) || 0) + 1); }
  for (const [id, n] of ider) if (n > 1 && document.querySelector(`[aria-labelledby~="${CSS.escape(id)}"], [aria-describedby~="${CSS.escape(id)}"], [aria-controls~="${CSS.escape(id)}"], label[for="${CSS.escape(id)}"], [aria-activedescendant="${CSS.escape(id)}"]`)) legg('duplicate-id-aria', document.getElementById(id), `id «${id}» brukes ${n} ganger og pekes på`);

  // Overskrifter: én h1 (den i hovedinnholdet eller en åpen dialog), ingen hopp inne i hovedinnholdet
  const synligeH = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')].filter((h) => vises(h) && !skjultForAT(h));
  const h1 = synligeH.filter((h) => (h.getAttribute('aria-level') || h.tagName.slice(1)) === '1');
  if (!h1.length) legg('page-has-heading-one', document.body, 'ingen synlig <h1>');
  if (h1.length > 1) legg('en-h1', h1[1], `${h1.length} synlige <h1>`);
  const main = document.querySelector('main');
  if (!main) legg('landmark-one-main', document.body, 'ingen <main>');
  else {
    const iMain = synligeH.filter((h) => main.contains(h)).map((h) => ({ h, n: Number(h.getAttribute('aria-level') || h.tagName.slice(1)) }));
    for (let i = 1; i < iMain.length; i++) if (iMain[i].n > iMain[i - 1].n + 1) legg('heading-order', iMain[i].h, `h${iMain[i - 1].n} → h${iMain[i].n} «${tekstAv(iMain[i].h).slice(0, 40)}»`);
  }

  // Bilder
  for (const e of document.querySelectorAll('img')) if (!e.hasAttribute('alt') && !skjultForAT(e)) legg('image-alt', e, 'bilde uten alt');
  for (const e of document.querySelectorAll('[role="img"]')) if (!skjultForAT(e) && !navnAv(e)) legg('role-img-alt', e, 'role="img" uten navn');

  // Interaktive elementer: navn, etikett i navn, aria-hidden
  const fokuserbare = 'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"]), [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="tab"], [role="option"], [role="combobox"]';
  for (const e of document.querySelectorAll(fokuserbare)) {
    if (!vises(e) && !e.matches('input')) continue;
    if (e.disabled && e.matches('input, select, textarea')) continue;
    if (e.closest('[aria-hidden="true"]')) { if (e.matches('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])') && !e.closest('[inert]') && vises(e)) legg('aria-hidden-focus', e, 'kan få fokus inne i aria-hidden'); continue; }
    if (e.closest('[hidden], [inert]')) continue;
    if (e.matches('input[type="radio"], input[type="checkbox"]') && !vises(e)) {
      // skjulte avkrysningsbokser med egen tegning: etiketten må finnes
      if (!navnAv(e)) legg('label', e, 'avkrysning uten etikett');
      continue;
    }
    const navn = navnAv(e);
    if (!navn) { legg(e.matches('input, select, textarea') ? 'label' : 'name', e, 'mangler tilgjengelig navn'); continue; }
    if (e.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]), select, textarea') && !e.labels.length && !e.getAttribute('aria-label') && !e.getAttribute('aria-labelledby')) {
      legg('label', e, 'feltet har bare plassholder eller title som navn');
    }
    // Etikett i navn: når aria-label overstyrer synlig tekst, må den synlige teksten stå i navnet.
    const al = e.getAttribute('aria-label');
    if (al && e.matches('a, button, [role="button"], [role="link"]')) {
      const kopi = e.cloneNode(true); kopi.querySelectorAll('svg, .skjult').forEach((x) => x.remove()); // aria-hidden tekst er like fullt synlig
      // lenker i SVG (ArchiMate-diagrammet): hver <text> er en egen linje, og kuttemerket «…» (aria-hidden, foran resten av en
      // lang tekst, som er klippet bort) er ikke en del av teksten
      if (e instanceof SVGElement) { kopi.querySelectorAll('[aria-hidden="true"]').forEach((t) => { if (t.textContent.trim() === '…') t.remove(); }); kopi.querySelectorAll('text').forEach((t) => t.append(' ')); }
      const synlig = ord(tekstAv(kopi));
      if (synlig.length > 2 && !ord(al).includes(synlig)) legg('label-content-name-mismatch', e, `synlig «${tekstAv(kopi).slice(0, 50)}» står ikke i navnet «${al.slice(0, 60)}»`);
    }
  }

  // Kontrast for all synlig tekst (også utenfor vinduet)
  // rgb()/rgba(), og color(srgb …) som nettleseren gir for color-mix(in srgb, …)
  const parse = (c) => {
    const s = /color\(srgb ([^)]+)\)/.exec(c);
    if (s) { const p = s[1].split(/[\s/]+/).filter(Boolean).map(Number); return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 }; }
    const m = /rgba?\(([^)]+)\)/.exec(c); if (!m) return null; const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const bland = (o, u) => ({ r: o.r * o.a + u.r * (1 - o.a), g: o.g * o.a + u.g * (1 - o.a), b: o.b * o.a + u.b * (1 - o.a), a: 1 });
  const forhold = (x, y) => { const a = lum(x), b = lum(y); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
  const bakgrunn = (el) => {
    const lag = []; let bilde = false;
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') bilde = true;
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) { lag.push(c); if (c.a >= 1) break; }
    }
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = lag.length - 1; i >= 0; i--) bg = bland(lag[i], bg);
    return { bg, bilde };
  };
  const sett = new Set();
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('svg, script, style, noscript, .skjult, [hidden]')) continue;
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    if (!vises(el) || el.closest('[disabled], [aria-disabled="true"]')) continue;
    if (el.matches('.hopp') && document.activeElement !== el) continue;
    const cs = getComputedStyle(el);
    let op = 1; for (let e = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity);
    if (op === 0) continue;
    const fg0 = parse(cs.color); if (!fg0) continue;
    const { bg, bilde } = bakgrunn(el);
    if (bilde) continue; // gradient eller bilde bak teksten: måles ikke her
    const r = forhold(bland({ ...fg0, a: fg0.a * op }, bg), bg);
    const px = parseFloat(cs.fontSize), vekt = Number(cs.fontWeight) || 400;
    const krav = px >= 24 || (px >= 18.66 && vekt >= 700) ? 3 : 4.5;
    if (r + 0.005 < krav) {
      const k = beskriv(el) + r.toFixed(2);
      if (!sett.has(k)) { sett.add(k); legg('color-contrast', el, `${r.toFixed(2)}:1 < ${krav}:1 «${tekstAv(el).slice(0, 40)}» (${cs.color} på rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)}))`); }
    }
  }
  return ut;
}

/**
 * Kjører sjekkene i siden og gir en liste over brudd ({ regel, mal, tekst }). Tom liste = ingen brudd.
 * opt.utenAxe: bare de egne sjekkene. opt.unntak: flere unntak ({ regel, mal }).
 */
async function tilgjengelighet(side, opt = {}) {
  const unntak = UNNTAK.concat(opt.unntak || []);
  const brudd = [];
  // Rader med content-visibility: auto utenfor rullefeltet tegnes ikke, og da ser verken axe-core eller kontrastsjekken dem.
  const stil = await side.addStyleTag({ content: '* { content-visibility: visible !important; }' });
  // Innfading og andre overganger gjøres ferdige først, ellers måles kontrasten midt i animasjonen.
  await side.evaluate(() => { for (const a of document.getAnimations()) { try { a.finish(); } catch { /* uendelig animasjon */ } } });
  try {
    const axe = !opt.utenAxe && axeSkript();
    if (axe) {
      const harAxe = await side.evaluate(() => typeof window.axe !== 'undefined');
      // Ikke addScriptTag: CSP-en til siden stopper innebygde skript (bare temaskriptet med hashen er tillatt). evaluate
      // går utenom CSP, og «void 0» gjør at Playwright ikke prøver å sende tilbake resultatet av skriptet.
      if (!harAxe) await side.evaluate(axe + '\n;void 0');
      const v = await side.evaluate(async (unntak) => {
        // preload: false, ellers henter axe-core stilarkene på nytt med fetch, og CSP-en (connect-src 'self') stopper
        // stilarket fra fonts.googleapis.com med en feil i konsollen.
        const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] }, resultTypes: ['violations'], preload: false });
        const unntatt = (regel, mal) => { let el = null; try { el = document.querySelector(mal); } catch { /* sammensatt mål (iframe/shadow) */ }
          return unntak.some((u) => u.regel === regel && (mal.includes(u.mal) || (el && el.closest(u.mal)))); };
        return r.violations.flatMap((x) => x.nodes.filter((n) => !unntatt(x.id, n.target.join(' '))).map((n) => ({ regel: x.id, mal: n.target.join(' '), tekst: x.help + ': ' + (n.failureSummary || '').replace(/\s+/g, ' ').slice(0, 200) })));
      }, unntak);
      brudd.push(...v.map((x) => ({ ...x, kilde: 'axe' })));
    }
    brudd.push(...(await side.evaluate(egneSjekker)).map((x) => ({ ...x, kilde: 'egen' })));
  } finally {
    await stil.evaluate((e) => e.remove()).catch(() => {});
  }
  return brudd.filter((b) => !unntak.some((u) => u.regel === b.regel && b.mal.includes(u.mal)));
}

/** Kort tekst for en feilmelding i testene. */
const beskrivBrudd = (brudd) => brudd.slice(0, 6).map((b) => `[${b.kilde}] ${b.regel} ${b.mal}: ${b.tekst}`).join(' | ');

module.exports = { tilgjengelighet, axeKilde, beskrivBrudd, egneSjekker };
