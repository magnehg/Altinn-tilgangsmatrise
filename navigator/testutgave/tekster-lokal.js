/* tilganger.no, testutgaven – merket «Testutgave», og «Rediger tekster».
 *
 * Tekstene som kan redigeres, er de faste tekstene i kildekoden: tekstfilene assets/roller-tekster.js (Egne roller) og
 * assets/navigator-tekster.js (resten av tilganger.no, laget av bygg-testutgave.py fra app.js, kart.js, index.html og
 * Egne roller-filene). Data fra Altinn (navn, titler, beskrivelser, tall) og tekst brukerne har skrevet, kan ikke redigeres.
 *
 * To slags tekster:
 *  - Tekster (TEKSTER i navigator-tekster.js og T i roller-tekster.js): en tekstnode i siden som er lik teksten. Nøkkelen er
 *    fil + hash av teksten (eller stien i T). En tekst som også står i dataene fra Altinn (UTELATT, f.eks. «Tjenesteeier»),
 *    brukes bare der en mal viser at den står fast i koden (eller i Egne roller); et navn på noe fra Altinn (NAVN) aldri.
 *  - Maler (MALER, se verktoy/tekstmaler.py): et element hvis innhold passer med en streng eller malstreng med HTML og
 *    ${…} i koden, f.eks. et avsnitt med lenker, utheving og tall. Den faste teksten i elementet redigeres som riktekst;
 *    plassholderne (tall, navn fra Altinn, ikoner, kode) vises som grå bokser i redigeringen og står fast. En fast tekst
 *    i en plassholder (f.eks. «Tilgang» i kjeden på Om-siden, som kommer fra en liste i koden) gir en egen variant av
 *    malen: nøkkel@id, der id er en hash av teksten. Nøkkelen til en mal for et element regnes av elementets eget innhold,
 *    klasser og elementet rundt i koden (ikke av resten av strengen). For at en mal ikke skal gjøre data fra Altinn
 *    redigerbar, avvises et treff når en plassholder deler et ord, når plassholderne har bokstaver og den faste teksten
 *    har færre enn fire, eller når en tekstnode som står i dataene (DATA: hash av alle tekstene fra Altinn) deles i fast
 *    tekst og plassholder (se vurder()).
 * Uten «Rediger tekster» prøves bare malene som er endret (raskt for alle som bare leser). En lagret tekst med en nøkkel
 * som ikke lenger finnes i koden, vises ikke i siden, men står i «Endrede tekster» og i JSON-en (merket «ukjent»).
 * Hver tekst hører til én del: i Egne roller (#/roller, dialogene og kontofeltet) brukes bare nøklene som begynner med
 * «roller.»; ellers bare de andre.
 *
 * Riktekst: fet, kursiv, lenker (https:, mailto: og #/), avsnitt og punktlister. En endret tekst lagres i db som
 * tekster/<nøkkel> = { tekst, format?, original?, endret, av } – format 'html' for riktekst (bare taggene p, strong, em,
 * a, ul, ol, li og br, renset med en hvitliste både når teksten lagres og når den vises), ellers ren tekst med \n\n
 * mellom avsnitt. {{n}} i teksten er plassholder n. Endringen vises for alle; originalinnholdet tas vare på og settes
 * tilbake ved «Tilbakestill». «Rediger tekster» vises for eieren av nettstedet (reglene: tekster kan leses av alle og
 * skrives bare av eieren). Hovedsesjonen henter tekstene med db_list (eller «Kopier alle (JSON)») og legger dem inn i koden. */
import { kobleTil } from './tilkobling.js';

const S = {
  katalog: new Map(),   // nøkkel → { fil, tekst, del, mal?, data? }  (del: 'roller' eller 'nav'; mal: nøkkelen er en mal;
                        //   data: teksten står også i dataene fra Altinn)
  vedTekst: { roller: new Map(), nav: new Map() },  // normalisert tekst → nøkkel, per del
  endret: new Map(),    // nøkkel → { tekst, format, original, endret, av }
  endretGrunn: new Set(), // nøklene i endret uten @variant
  ukjent: new Map(),    // lagrede tekster med en nøkkel som ikke (lenger) finnes i koden: nøkkel → endring
  utelatt: new Set(),   // tekster i katalogen som også står i dataene fra Altinn
  navn: new Set(),      // av dem: navn på områder, pakker, roller, eiere og tjenester
  data: new Set(),      // hash (fnv) av alle tekstene fra Altinn i dataene
  maler: { roller: new Map(), nav: new Map() },     // ord → [mal] (oppslag: et ord i malen som må stå i innholdet)
  alt: [],
  rediger: false,
  db: null,
  id: null,
};
const norm = (t) => String(t).replace(/\s+/g, ' ').trim();
/** Som norm, men en tom linje (dobbelt linjeskift) beholdes som avsnittsskille. */
const normAvsnitt = (t) => String(t).split(/\n[ \t]*\n/).map(norm).filter(Boolean).join('\n\n');
const grunnNokkel = (k) => String(k).split('@')[0];
const h = (tag, attr = {}, ...barn) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attr)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const b of barn.flat()) if (b !== null && b !== undefined && b !== false) el.append(b instanceof Node ? b : document.createTextNode(String(b)));
  return el;
};
function meld(tekst) {
  let m = document.getElementById('tu-melding');
  if (!m) { m = h('div', { id: 'tu-melding', class: 'tu-melding tu-ui', role: 'status', 'aria-live': 'polite' }); document.body.append(m); }
  m.textContent = tekst;
  m.classList.add('vis');
  clearTimeout(meld.t);
  meld.t = setTimeout(() => m.classList.remove('vis'), 4000);
}
export async function kopierTekst(tekst) {
  try { await navigator.clipboard.writeText(tekst); return true; } catch { /* ikke tillatt i rammen: prøv den gamle måten */ }
  const t = h('textarea', { class: 'tu-skjult-felt', 'aria-hidden': 'true' });
  t.value = tekst;
  document.body.append(t);
  t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  t.remove();
  return ok;
}

/* ---------- riktekst: hvitliste ---------- */
const TRYGG_HREF = /^(?:https:\/\/[^\s<>"']+|mailto:[^\s<>"']+|#\/[^\s<>"']*)$/i;
const FJERN_HELT = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'NOSCRIPT', 'TEXTAREA', 'SELECT', 'INPUT', 'BUTTON', 'IMG', 'VIDEO', 'AUDIO', 'CANVAS', 'LINK', 'META', 'HEAD', 'TITLE', 'FORM']);
const BLOKK_KILDE = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'SECTION', 'ARTICLE', 'PRE', 'TABLE', 'TR', 'DL', 'DT', 'DD', 'FIGURE', 'HEADER', 'FOOTER']);
const inert = document.implementation.createHTMLDocument('');
/** Lenkeadressen hvis den er tillatt (https:, mailto: eller en rute i appen), ellers null. */
export function tryggHref(v) { const t = String(v || '').trim(); return TRYGG_HREF.test(t) ? t : null; }
/**
 * Renser HTML til riktekst: bare p, strong, em, a (href https:/mailto:/#/, rel og target settes her), ul, ol, li og br.
 * Alt annet pakkes ut (teksten beholdes) eller fjernes helt (skript, stil, bilder, skjemaer …). Gir { blokker, html }:
 * blokker er elementer (p, ul, ol) i et inert dokument, html er den rensede teksten. Bruker DOMParser (kjører ingenting).
 */
export function rens(kilde) {
  const doc = new DOMParser().parseFromString(String(kilde || ''), 'text/html');
  const blokker = [];
  let p = null;
  const nyP = () => { p = inert.createElement('p'); blokker.push(p); return p; };
  const inline = (fra, til) => {
    for (const n of [...fra.childNodes]) {
      if (n.nodeType === Node.TEXT_NODE) { til.append(inert.createTextNode(n.nodeValue.replace(/[\s\u00a0]+/g, ' '))); continue; }
      if (n.nodeType !== Node.ELEMENT_NODE || FJERN_HELT.has(n.tagName)) continue;
      const t = n.tagName;
      if (t === 'BR') til.append(inert.createElement('br'));
      else if (t === 'STRONG' || t === 'B') { const e = inert.createElement('strong'); inline(n, e); til.append(e); }
      else if (t === 'EM' || t === 'I') { const e = inert.createElement('em'); inline(n, e); til.append(e); }
      else if (t === 'A') {
        const href = tryggHref(n.getAttribute('href'));
        if (!href) { inline(n, til); continue; }
        const e = inert.createElement('a');
        e.setAttribute('href', href);
        if (/^https:/i.test(href)) { e.setAttribute('rel', 'noopener noreferrer'); e.setAttribute('target', '_blank'); }
        inline(n, e);
        til.append(e);
      } else if (t === 'UL' || t === 'OL' || t === 'LI' || BLOKK_KILDE.has(t)) {
        // blokk inne i en linje (f.eks. et avsnitt i et listepunkt): linjeskift
        if (til.childNodes.length) til.append(inert.createElement('br'));
        inline(n, til);
      } else inline(n, til);
    }
  };
  const liste = (n) => {
    const l = inert.createElement(n.tagName === 'OL' ? 'ol' : 'ul');
    for (const c of [...n.childNodes]) {
      if (c.nodeType === Node.ELEMENT_NODE && c.tagName === 'LI') { const li = inert.createElement('li'); inline(c, li); l.append(li); }
      else if (c.nodeType === Node.ELEMENT_NODE && (c.tagName === 'UL' || c.tagName === 'OL')) { const li = inert.createElement('li'); inline(c, li); l.append(li); }
      else if (c.nodeType === Node.TEXT_NODE ? c.nodeValue.trim() : c.nodeType === Node.ELEMENT_NODE && !FJERN_HELT.has(c.tagName)) { const li = inert.createElement('li'); inline(c.nodeType === Node.TEXT_NODE ? { childNodes: [c] } : c, li); l.append(li); }
    }
    return l;
  };
  const topp = (fra) => {
    for (const n of [...fra.childNodes]) {
      if (n.nodeType === Node.ELEMENT_NODE && FJERN_HELT.has(n.tagName)) continue;
      if (n.nodeType === Node.ELEMENT_NODE && (n.tagName === 'UL' || n.tagName === 'OL')) { blokker.push(liste(n)); p = null; continue; }
      if (n.nodeType === Node.ELEMENT_NODE && (n.tagName === 'LI')) { blokker.push(liste({ tagName: 'UL', childNodes: [n] })); p = null; continue; }
      if (n.nodeType === Node.ELEMENT_NODE && (BLOKK_KILDE.has(n.tagName) || n.tagName === 'BODY')) {
        // et blokkelement som bare inneholder blokker/lister behandles som en beholder
        if ([...n.children].some((c) => c.tagName === 'UL' || c.tagName === 'OL' || BLOKK_KILDE.has(c.tagName))) { p = null; topp(n); p = null; continue; }
        p = null; inline(n, nyP()); p = null; continue;
      }
      if (n.nodeType === Node.TEXT_NODE) {
        // ren tekst: en tom linje er et avsnittsskille
        const deler = n.nodeValue.split(/\n[ \t\u00a0]*\n/);
        deler.forEach((d, i) => { if (i) p = null; if (d.trim() || p) (p || nyP()).append(inert.createTextNode(d.replace(/[\s\u00a0]+/g, ' '))); });
        continue;
      }
      if (n.nodeType === Node.ELEMENT_NODE) inline({ childNodes: [n] }, p || nyP());
    }
  };
  topp(doc.body);
  // Rydd: trim mellomrom i kantene, slå sammen to <br> til avsnittsskille, fjern tomme blokker.
  const ut = [];
  for (const b of blokker) {
    if (b.tagName === 'P') {
      const deler = [inert.createElement('p')];
      for (const c of [...b.childNodes]) {
        const siste = deler[deler.length - 1];
        if (c.nodeName === 'BR' && siste.lastChild && siste.lastChild.nodeName === 'BR') { siste.lastChild.remove(); deler.push(inert.createElement('p')); continue; }
        siste.append(c);
      }
      for (const d of deler) { trimKanter(d); if (d.textContent.trim() || d.querySelector('br')) ut.push(d); }
    } else {
      for (const li of [...b.children]) { trimKanter(li); if (!li.textContent.trim()) li.remove(); }
      if (b.children.length) ut.push(b);
    }
  }
  const boks = inert.createElement('div');
  boks.append(...ut);
  const html = boks.innerHTML;
  return { blokker: [...boks.children], html };
}
function trimKanter(el) {
  while (el.firstChild && el.firstChild.nodeName === 'BR') el.firstChild.remove();
  while (el.lastChild && el.lastChild.nodeName === 'BR') el.lastChild.remove();
  const forste = (n) => { while (n && n.nodeType === Node.ELEMENT_NODE) n = n.firstChild; return n; };
  const siste = (n) => { while (n && n.nodeType === Node.ELEMENT_NODE) n = n.lastChild; return n; };
  const f = forste(el.firstChild); if (f && f.nodeType === Node.TEXT_NODE) f.nodeValue = f.nodeValue.replace(/^\s+/, '');
  const s = siste(el.lastChild); if (s && s.nodeType === Node.TEXT_NODE) s.nodeValue = s.nodeValue.replace(/\s+$/, '');
}
/** Er riktekstblokkene bare avsnitt med ren tekst? Da lagres teksten som ren tekst (\n\n mellom avsnitt). */
function somRenTekst(blokker) {
  if (!blokker.every((b) => b.tagName === 'P' && [...b.childNodes].every((c) => c.nodeType === Node.TEXT_NODE))) return null;
  return blokker.map((b) => norm(b.textContent)).join('\n\n');
}
/** Riktekstblokkene for en lagret tekst: riktekst renses (hvitlisten), ren tekst deles i avsnitt. */
function blokkerFor(e) {
  if (e.format === 'html') return rens(e.tekst).blokker;
  return String(e.tekst).split('\n\n').map((d) => { const p = inert.createElement('p'); p.textContent = d; return p; });
}
/** Ren tekst for en lagret tekst (listen over endrede tekster og eksporten). */
function somTekst(e) { return e.format === 'html' ? blokkerFor(e).map((b) => (b.tagName === 'P' ? b.textContent : [...b.children].map((li) => '• ' + li.textContent).join('\n'))).join('\n\n') : String(e.tekst); }

/* ---------- tekstkatalogen og malene ---------- */
const MAL_FIL = { app: 'assets/app.js', kart: 'assets/kart.js', index: 'index.html', 'roller.rjs': 'assets/roller.js', 'roller.rt': 'assets/roller-tekster.js', 'roller.rl': 'testutgave/roller-lokal.js' };
/** FNV-1a (32 bit) over UTF-16-kodeenhetene; samme som fnv_utf16() i bygg-testutgave.py. */
function fnv(t) {
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
}
/** Er den normaliserte teksten en tekst fra Altinn i dataene (navn, beskrivelse, id, detaljer)? */
const erData = (n) => n.length >= 3 && S.data.has(fnv(n));
async function byggKatalog() {
  const [{ TEKSTER, UTELATT, NAVN, DATA, MALER, ALT }, { T }] = await Promise.all([import('./navigator-tekster.js'), import('./roller-tekster.js')]);
  S.utelatt = new Set((UTELATT || []).map(norm));
  S.navn = new Set((NAVN || []).map(norm));
  S.data = new Set(String(DATA || '').split(',').filter(Boolean).map((x) => parseInt(x, 36)));
  const legg = (nokkel, fil, tekst) => {
    const n = norm(tekst);
    if (n.length < 3 || !/\p{L}/u.test(n)) return;
    const del = nokkel.startsWith('roller.') ? 'roller' : 'nav';
    S.katalog.set(nokkel, { fil, tekst: n, del, data: S.utelatt.has(n) });
    if (!S.vedTekst[del].has(n)) S.vedTekst[del].set(n, nokkel);
  };
  // Tekster som testutgaven selv har byttet ut i roller.js (e-post → delingskode), er ikke repoets tekster.
  const overstyrt = globalThis.__tuRollerOriginal || {};
  const gaa = (v, sti) => {
    if (typeof v === 'string') {
      const orig = Object.prototype.hasOwnProperty.call(overstyrt, sti) ? null : v;
      if (orig === null) return;
      const deler = orig.split('\n');
      if (deler.length > 1) deler.forEach((d, i) => legg(`roller.${sti}~${i}`, 'assets/roller-tekster.js', d));
      else legg('roller.' + sti, 'assets/roller-tekster.js', orig);
    } else if (Array.isArray(v)) v.forEach((x, i) => gaa(x, `${sti}.${i}`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) gaa(x, sti ? `${sti}.${k}` : k);
  };
  gaa(T, '');
  for (const [k, x] of Object.entries(TEKSTER)) legg(k, x.fil, x.tekst);
  S.alt = ALT || [];
  for (const m of MALER || []) {
    const del = m.k.startsWith('roller.') ? 'roller' : 'nav';
    const pre = m.k.slice(0, m.k.indexOf('.mal.'));
    S.katalog.set(m.k, { fil: MAL_FIL[pre] || pre, tekst: null, del, mal: true });
    m.ankre = ankre(m);
    if (!m.ankre) continue; // uten faste ord kan malen ikke kjennes igjen
    // Et fragment som bare er plassholdere (f.eks. «${a} ${b}» eller «${a} · ${b}»), passer med nesten alt: det brukes bare
    // for et element uten andre elementer inni seg og med kort tekst (se kandidaterFor).
    m.ren = !m.r && !m.m.some((t) => (t[0] === 't' && harBokstav.test(t[1])) || t[0] === 'o');
    m.biter = biter(m);
    // Oppslag på ord: et ord som må stå i innholdet (det lengste av malens egne ord, eller ett ord per alternativ).
    const ord = m.ankre.alle ? [m.ankre.alle.reduce((a, b) => (b.length > a.length ? b : a))] : m.ankre.en.map((o) => (o.match(ORD_ALLE) || [o])[0]);
    for (const o of new Set(ord)) {
      const liste = S.maler[del].get(o) || [];
      liste.push(m);
      S.maler[del].set(o, liste);
    }
  }
}

/* ---------- serialisering av et elements innhold (for å sammenligne med malene) ---------- */
const MO = '\uE000', MS = '\uE001', MC = '\uE002', MK = '\uE003';
const TOMME = new Set(['br', 'wbr', 'img', 'input', 'hr', 'area', 'col', 'embed', 'source', 'track']);
const klasser = (el) => '.' + [...el.classList].filter((c) => !c.startsWith('tu-')).sort().join('.') + (el.classList.length ? '.' : '');
/** Innholdet i el som tekst med merker for elementene: «\uE000tag\uE003.klasser.\uE001» … «\uE002tag\uE001».
 *  Mellomrom slås sammen til ett (også inntil merkene, så mellomrommene rundt en lenke eller utheving er med når
 *  teksten redigeres) og fjernes i kantene. pos[i] = [tekstnode, offset] eller [element, 'o'|'c']. */
function serialiser(el) {
  const s = [];
  const pos = [];
  const merke = (str, p) => { for (const c of str) { s.push(c); pos.push(p); } };
  const gaa = (n) => {
    for (const c of n.childNodes) {
      if (c.nodeType === Node.TEXT_NODE) {
        const v = c.nodeValue;
        for (let i = 0; i < v.length; i++) {
          const ch = v[i];
          if (/\s/.test(ch)) {
            if (!s.length || s[s.length - 1] === ' ') continue;
            s.push(' '); pos.push([c, i]);
          } else { s.push(ch); pos.push([c, i]); }
        }
      } else if (c.nodeType === Node.ELEMENT_NODE) {
        if (c.hasAttribute('data-tu-ramme')) { gaa(c); continue; }
        const tag = c.tagName.toLowerCase();
        merke(MO + tag + MK + klasser(c) + MS, [c, 'o']);
        if (tag === 'svg' || TOMME.has(tag)) { if (tag === 'svg') merke(MC + tag + MS, [c, 'c']); continue; }
        gaa(c);
        merke(MC + tag + MS, [c, 'c']);
      }
    }
  };
  gaa(el);
  if (s.length && s[s.length - 1] === ' ') { s.pop(); pos.pop(); }
  return { s: s.join(''), pos };
}
const reEsc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Fast tekst: mellomrom inne i teksten må stå (ett); mellomrom i kantene tas av merkene eller plassholderne ved siden av. */
function tekstRe(t) { return reEsc(t.replace(/\s+/g, ' ').trim()); }
function apneRe(tag, kl) {
  let r = MO + reEsc(tag) + MK;
  if (!kl || !kl.length) return r + '[^' + MS + ']*' + MS;
  r += '[^' + MS + ']*?';
  kl.forEach((c, i) => { r += (i ? '(?:[^' + MS + ']*?\\.)?' : '\\.') + reEsc(c) + '\\.'; });
  return r + '[^' + MS + ']*' + MS;
}
/** Regulært uttrykk for en tokenliste; grupper får én oppføring per fangegruppe ({ type: 'alt'|'fri', id }).
 *  Et mellomrom inntil et merke er valgfritt; mellomrom inntil en plassholder hører til plassholderen (så den faste
 *  teksten er lik i alle forekomstene, med og uten innhold i plassholderen). */
function tilRe(toks, alt, grupper) {
  let r = '';
  let friSist = false; // forrige del var en fri plassholder (to frie plassholdere rett etter hverandre slås sammen)
  const harAlt = (t) => ((alt && alt[t[1]]) || []).length > 0;
  for (const t of toks) {
    if (t[0] === 't') {
      const x = tekstRe(t[1]);
      if (!x) continue;
      r += x;
      friSist = false;
    } else if (t[0] === 'o') {
      r += ' ?' + apneRe(t[1], t[2]) + (t[1] === 'svg' ? MC + 'svg' + MS : '') + ' ?';
      friSist = false;
    } else if (t[0] === 'c') {
      if (t[1] !== 'svg') { r += ' ?' + MC + reEsc(t[1]) + MS + ' ?'; friSist = false; }
    } else if (t[0] === 'p') {
      if (friSist && !harAlt(t)) continue;
      const deler = [];
      for (const ai of (alt && alt[t[1]]) || []) {
        const a = S.alt[ai];
        // en id fra Altinn i koden (f.eks. tjenestene i eksempelarbeidsområdet) er ikke en fast tekst i grensesnittet
        if (a.data === undefined) { const x = norm(a.t.map((y) => (y[0] === 't' ? y[1] : '')).join('')); a.data = a.t.every((y) => y[0] === 't') && erData(x) && /[_:/\d]/.test(x); }
        if (a.data) continue;
        if (!a.a && a.t.every((x) => x[0] === 't')) {
          // en fast tekst kan ha tall og tegn foran og bak seg i plassholderen (f.eks. «13 pakker» fra pl(n, 'pakke', 'pakker'))
          grupper.push({ type: 'fri', kant: true }, { type: 'alt', id: a.id }, { type: 'fri', kant: true });
          deler.push(KANT + '(' + tilRe(a.t, null, []) + ')' + KANT);
          continue;
        }
        grupper.push({ type: 'alt', id: a.id });
        deler.push('(' + tilRe(a.t, a.a, grupper) + ')');
      }
      grupper.push({ type: 'fri' });
      deler.push('([^]*?)');
      r += deler.length > 1 ? '(?:' + deler.join('|') + ')' : deler[0];
      friSist = !harAlt(t);
    }
  }
  return r;
}
const KANT = '([^\\p{L}' + MO + MS + MC + MK + ']*?)';
const ORD = /[\p{L}\p{N}]{4,}/gu;
const ORD_ALLE = /[\p{L}\p{N}]+/u;
const ORDSPLITT = /[\p{L}\p{N}]+/gu;
const ORDTEGN = /[\p{L}\p{N}]/u;
/** Ord som må stå i innholdet for at malen skal kunne passe (rask forhåndssjekk). */
function ankre(m) {
  const ord = (toks) => toks.filter((t) => t[0] === 't').flatMap((t) => t[1].match(ORD) || []);
  const egne = ord(m.m);
  if (egne.length) return { alle: egne };
  const en = [];
  for (const liste of Object.values(m.a || {})) {
    for (const ai of liste) {
      const o = ord(S.alt[ai].t).sort((a, b) => b.length - a.length);
      const hel = S.alt[ai].t.filter((x) => x[0] === 't').map((x) => x[1].replace(/\s+/g, ' ').trim()).sort((a, b) => b.length - a.length)[0];
      if (o.length) en.push(o[0]); else if (hel) en.push(hel); else return null;
    }
  }
  return en.length ? { en } : null;
}
/** Faste biter i malen (merkene og den faste teksten) i rekkefølge: de må stå i innholdet for at malen skal kunne passe. */
function biter(m) {
  const ut = [];
  for (const t of m.m) {
    if (t[0] === 't') { const x = t[1].replace(/\s+/g, ' ').trim(); if (x) ut.push(x); } else if (t[0] === 'o') ut.push(MO + t[1] + MK);
    else if (t[0] === 'c' && t[1] !== 'svg') ut.push(MC + t[1] + MS);
  }
  return ut;
}
let reCache = new Map(); // mal + innhold → treff (indices) eller null; mange elementer har samme innhold (f.eks. «Les»)
function treff(m, s) {
  const k = m.k + '\u0000' + s;
  if (reCache.has(k)) return reCache.get(k);
  if (reCache.size > 200000) reCache = new Map();
  // Først et skjelett uten alternativene i plassholderne (raskt); det fulle uttrykket kan ellers bruke lang tid på å avvise.
  if (!m.skjelett) { try { m.skjelett = new RegExp('^' + tilRe(m.m, null, []) + '$', 'u'); } catch { m.skjelett = /(?!)/; } }
  const tr = m.skjelett.test(s) ? reFor(m).exec(s) : null;
  const v = tr ? tr.indices : null;
  reCache.set(k, v);
  return v;
}
function reFor(m) {
  if (!m.re) {
    const grupper = [];
    const kilde = '^' + tilRe(m.m, m.a, grupper) + '$';
    try { m.re = new RegExp(kilde, 'du'); } catch { m.re = /(?!)/; }
    m.grupper = grupper;
  }
  return m.re;
}
const harBokstav = /\p{L}/u;
/* ---------- enheter: hva som kan redigeres ---------- */
const HOPP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'NOSCRIPT', 'TITLE']);
/** Elementer en tekst kan stå inne i når enheten er et element lenger opp (f.eks. <strong> i et avsnitt). */
const INNE = new Set(['STRONG', 'EM', 'B', 'I', 'A', 'U', 'SMALL', 'MARK', 'CODE', 'SPAN', 'ABBR', 'TIME', 'KBD', 'Q', 'S', 'SUB', 'SUP']);
/** Elementer som kan ha avsnitt og lister inni seg (redigerte avsnitt settes inn som <p> der). */
const FLYT = new Set(['LI', 'DD', 'TD', 'TH', 'DIV', 'FIGCAPTION', 'BLOCKQUOTE', 'SECTION', 'ARTICLE', 'ASIDE', 'MAIN', 'HEADER', 'FOOTER', 'NAV', 'DETAILS', 'FIELDSET']);
/** Hvilken tekstfil en tekstnode hører til: Egne roller (innholdet på #/roller, dialogene og kontofeltet) eller resten. */
function delFor(p) {
  if (p.closest('.r-dialog, #roller-konto')) return 'roller';
  if (/^#\/roller(\/|$)/.test(location.hash) && p.closest('#innhold')) return 'roller';
  return 'nav';
}
/** Tekst brukerne har skrevet i åpne arbeidsområder (roller-lokal.js fyller mengden); slike tekster byttes aldri. */
const brukertekst = (n) => { const b = globalThis.__tuBrukertekster; return !!(b && b.has(n)); };
// Radene i endringsloggen er lagrede hendelser fra arbeidsområdet (som teksten brukerne skriver), ikke tekster i grensesnittet.
const utenfor = (p) => !p || HOPP.has(p.tagName) || !!p.closest('.tu-ui, [data-tu-ekstra], [translate="no"], [contenteditable], .tu-dialog, #r-loggtabell tbody');

let modellCache = new Map();
/** Malene som kan passe for elementet C: de som har et oppslagsord i innholdet og samme rot (eller er et fragment). */
function kandidaterFor(C, ser, del) {
  const tag = C.tagName.toLowerCase();
  const sett = new Set();
  const idx = S.maler[del];
  const blad = !C.firstElementChild && ser.s.length < 300;
  for (const o of new Set(ser.s.match(ORDSPLITT) || [])) for (const m of idx.get(o) || []) if ((!m.r || m.r === tag) && (blad || !m.ren)) sett.add(m);
  return sett;
}
/** Klassene på roten og elementet rundt (når malen står inne i et element i koden) må stemme. */
function passerPlass(m, C) {
  if (m.r && m.rk && m.rk.length && !m.rk.every((c) => C.classList.contains(c))) return false;
  if (m.pr) {
    const f = C.parentElement;
    if (!f || f.tagName.toLowerCase() !== m.pr[0]) return false;
    if (m.pr[1] && !m.pr[1].every((c) => f.classList.contains(c))) return false;
  }
  return true;
}
const MIN_FAST = 4; // så mange bokstaver fast tekst må en mal ha når plassholderne har bokstaver (data)
/**
 * Passer malen m med innholdet i C? Gir { m, fri, variant, fast, egne } eller null. Avvises når
 *  - en plassholder begynner eller slutter midt i et ord (den faste teksten er da en del av et ord i dataene),
 *  - plassholderne har bokstaver og den faste teksten har færre enn MIN_FAST bokstaver (f.eks. bare «til» eller «og»),
 *  - en tekstnode som er en tekst fra Altinn (står i dataene), blir delt i fast tekst og plassholder.
 */
function vurder(m, C, ser) {
  if (!passerPlass(m, C)) return null;
  if (m.ankre.alle) {
    // alle ordene i malens faste tekst må stå i innholdet, i samme rekkefølge
    let i = 0;
    for (const o of m.ankre.alle) { const j = ser.s.indexOf(o, i); if (j < 0) return null; i = j + o.length; }
  }
  if (m.ankre.en && !m.ankre.en.some((o) => ser.s.includes(o))) return null;
  { let i = 0; for (const b of m.biter) { const j = ser.s.indexOf(b, i); if (j < 0) return null; i = j + b.length; } }
  const indices = treff(m, ser.s);
  if (!indices) return null;
  const tr = { indices };
  // fri = plassholdere som ikke traff en fast tekst (tom: bare mellomrom eller ingenting); variant = de faste tekstene som traff
  const fri = [];
  const variant = [];
  const alt = [];
  m.grupper.forEach((g, gi) => {
    const ix = tr.indices[gi + 1];
    if (!ix) return;
    if (g.type === 'fri') fri.push({ gi, a: ix[0], b: ix[1], tom: !/\S/.test(ser.s.slice(ix[0], ix[1])), kant: !!g.kant });
    else { variant.push(g.id); alt.push(ix); }
  });
  const iFri = (i) => fri.some((f) => !f.tom && i >= f.a && i < f.b);
  for (const f of fri) {
    if (f.tom) continue;
    if (f.a > 0 && ORDTEGN.test(ser.s[f.a - 1]) && ORDTEGN.test(ser.s[f.a])) return null;
    if (f.b < ser.s.length && ORDTEGN.test(ser.s[f.b - 1]) && ORDTEGN.test(ser.s[f.b])) return null;
  }
  let fast = 0;
  let egne = 0;
  let friB = 0;
  const noder = new Map(); // tekstnode → [har fast bokstav, har tegn i en plassholder]
  for (let i = 0; i < ser.s.length; i++) {
    const p = ser.pos[i];
    if (typeof p[1] !== 'number') continue;
    const ch = ser.s[i];
    const f = iFri(i);
    const b = harBokstav.test(ch);
    if (b) { if (f) friB++; else { fast++; if (!alt.some(([a, z]) => i >= a && i < z)) egne++; } }
    if (ch !== ' ') {
      let x = noder.get(p[0]);
      if (!x) noder.set(p[0], (x = [false, false]));
      if (f) x[1] = true; else if (b) x[0] = true;
    }
  }
  if (!fast || (friB && fast < MIN_FAST)) return null;
  // En mal uten egen fast tekst, klasser eller element rundt (f.eks. «<span>${x}</span>») passer med et hvilket som helst
  // element som bare har en av tekstene i alternativene (f.eks. en linje i et navn i Datakart): da må teksten også være en
  // tekst i katalogen (en kjent tekst i grensesnittet).
  if (!egne && !(m.r && m.rk && m.rk.length) && !m.pr && !fri.some((f) => !f.tom)) {
    const del = delFor(C);
    for (const [a, z] of alt) if (!S.vedTekst[del].has(norm(ser.s.slice(a, z).replace(/\uE000[^\uE001]*\uE001|\uE002[^\uE001]*\uE001/g, ' ')))) return null;
  }
  for (const [n, [a, b]] of noder) if (a && b && erData(norm(n.nodeValue))) return null;
  return { m, fri, variant, fast, egne };
}
function bedre(v, best) {
  if (!best) return true;
  if (v.fast !== best.fast) return v.fast > best.fast;
  if (v.egne !== best.egne) return v.egne > best.egne;
  if (!!v.m.pr !== !!best.m.pr) return !!v.m.pr;
  return !!v.m.r && !best.m.r;
}
/** Beste mal for innholdet i elementet C (eller null), med modellen for redigering. */
function modellFor(C, full = false) {
  const lagret = modellCache.get(C);
  if (lagret && (lagret.full || !full)) return lagret.svar;
  let svar = null;
  let helt = false;
  modellCache.set(C, { svar: null, full: true }); // (mot rekursjon)
  const ser = C.textContent.length < 6000 ? serialiser(C) : { s: '' };
  if (ser.s.length && ser.s.length < 6000) {
    const kand = kandidaterFor(C, ser, delFor(C));
    const vurdert = new Map();
    const v = (m) => { if (!vurdert.has(m)) vurdert.set(m, vurder(m, C, ser)); return vurdert.get(m); };
    // Uten «Rediger tekster» trengs bare elementer der en endret mal passer (raskt for alle som bare leser).
    helt = S.rediger || full || [...kand].some((m) => S.endretGrunn.has(m.k) && v(m));
    if (helt) {
      let best = null;
      for (const m of kand) { const x = v(m); if (x && bedre(x, best)) best = x; }
      if (best) svar = byggModell(C, ser, best);
    }
  }
  modellCache.set(C, { svar, full: helt });
  return svar;
}
const FORM = { STRONG: 'strong', B: 'strong', EM: 'em', I: 'em' };
const ANDRE = 1000; // plassholdere som ikke er en plassholder i malen (elementer med attributter, navn fra Altinn), nummereres herfra
/**
 * Redigeringsmodellen for et element som passer med en mal: riktekst (med {{n}} for plassholderne) og plassholderne.
 * En plassholder i malen har samme nummer i alle forekomster (nummeret på gruppen i malen); en tom plassholder får også
 * et merke i teksten, så innholdet den har andre steder, beholdes når teksten endres.
 * redigerbar er false når det ikke er noen fast tekst å redigere i elementet selv (men lit kan likevel vise at en tekst
 * inne i et element med attributter er fast tekst fra koden).
 */
function byggModell(C, ser, best) {
  const { m, fri } = best;
  const key = m.k + best.variant.map((v) => '@' + v).join('');
  const indeks = new Map();   // tekstnode → [[serieindeks, offset] …]; element → serieindeks for åpningsmerket
  const lukket = new Map();   // element → serieindeks for sluttmerket
  ser.pos.forEach((p, i) => {
    if (p[1] === 'o') { if (!indeks.has(p[0])) indeks.set(p[0], i); } else if (p[1] === 'c') { if (!lukket.has(p[0])) lukket.set(p[0], i); } else { if (!indeks.has(p[0])) indeks.set(p[0], []); indeks.get(p[0]).push([i, p[1]]); }
  });
  const friVed = (i) => { const f = fri.find((x) => !x.tom && i >= x.a && i < x.b); return f ? f.gi : -1; };
  // (tall og tegn foran og bak en fast tekst i en plassholder, f.eks. «13 » i «13 pakker», får ikke merke når de er tomme)
  const tomme = fri.filter((x) => x.tom && !x.kant).sort((a, b) => a.a - b.a);
  let ti = 0;
  const chips = [];          // n → [ { node } | { node, fra, til } ]
  let andre = ANDRE;
  const foreldre = [C];
  const bokst = new Set();
  const iChip = new Set();
  const lit = new Set();     // tekstnoder med bare fast tekst inne i et element som er en plassholder (f.eks. <span class="hvor">)
  const rik = inert.createElement('p');
  const tomTil = (i, ut) => { while (ti < tomme.length && tomme[ti].a <= i) { const g = tomme[ti++].gi; if (!chips[g]) chips[g] = []; if (ut) ut.append(plassMerke(g)); } };
  const fri_ = (g, ut) => { if (!chips[g]) { chips[g] = []; ut.append(plassMerke(g)); } return g; };
  const helChip = (n, ut) => {
    const c = andre++; chips[c] = [{ node: n }]; ut.append(plassMerke(c)); merkChip(n, iChip);
    for (const [t, tegn] of indeks) if (Array.isArray(tegn) && tegn.length && n.contains(t) && tegn.every(([i]) => friVed(i) < 0) && harBokstav.test(t.nodeValue)) lit.add(t);
  };
  const gaa = (fra, ut) => {
    for (const n of [...fra.childNodes]) {
      if (n.nodeType === Node.TEXT_NODE) {
        const tegn = indeks.get(n) || [];
        if (tegn.length && dataNavn(n)) {
          // navnet på en pakke, tjeneste, rolle … fra Altinn i en lenke til den: står fast (som en plassholder)
          tomTil(tegn[0][0], ut);
          const c = andre++; chips[c] = [{ node: n, fra: 0, til: n.nodeValue.length }]; ut.append(plassMerke(c)); iChip.add(n);
          continue;
        }
        let run = null;
        const lukk = () => {
          if (!run) return;
          if (run.g < 0) ut.append(inert.createTextNode(run.tekst));
          else chips[fri_(run.g, ut)].push({ node: n, fra: run.fra, til: run.til });
          run = null;
        };
        let litBokstav = false;
        for (const [i, off] of tegn) {
          if (ti < tomme.length && tomme[ti].a <= i) { lukk(); tomTil(i, ut); }
          const g = friVed(i);
          if (!run || run.g !== g) { lukk(); run = { g, tekst: '', fra: off, til: off + 1 }; }
          run.tekst += ser.s[i];
          run.til = off + 1;
          if (g < 0 && harBokstav.test(ser.s[i])) litBokstav = true;
        }
        lukk();
        if (litBokstav) bokst.add(n); else if (tegn.length) iChip.add(n);
        continue;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      if (n.hasAttribute('data-tu-ramme')) { gaa(n, ut); continue; }
      const i = indeks.get(n);
      const slutt = lukket.has(n) ? lukket.get(n) : i;
      if (i !== undefined) tomTil(i, ut);
      const g = i === undefined ? -1 : friVed(i);
      if (g >= 0) {
        chips[fri_(g, ut)].push({ node: n });
        merkChip(n, iChip);
        tomTil(slutt, null);
        continue;
      }
      const attrs = [...n.attributes].filter((a) => !a.name.startsWith('data-tu') && !(a.name === 'class' && ![...n.classList].some((c) => !c.startsWith('tu-'))));
      if (FORM[n.tagName] && !attrs.length) { const e = inert.createElement(FORM[n.tagName]); ut.append(e); foreldre.push(n); gaa(n, e); tomTil(slutt, e); continue; }
      if (n.tagName === 'A' && (m.h || []).includes(n.getAttribute('href')) && tryggHref(n.getAttribute('href'))) {
        const e = inert.createElement('a'); e.setAttribute('href', n.getAttribute('href')); ut.append(e); foreldre.push(n); gaa(n, e); tomTil(slutt, e); continue;
      }
      if (n.tagName === 'BR') { ut.append(inert.createElement('br')); continue; }
      helChip(n, ut);
      tomTil(slutt, null);
    }
  };
  gaa(C, rik);
  tomTil(Infinity, rik);
  // Står all den faste teksten i lenker (en rekke med lenker eller knapper), redigeres hver lenke for seg.
  const redigerbar = bokst.size > 0 && !(C.tagName !== 'A' && [...bokst].every((t) => { const a = t.parentElement.closest('a'); return a && C.contains(a) && a !== C; }));
  return { type: 'mal', C, key, m, rik, chips, foreldre, bokst, iChip, lit, redigerbar };
}
const DATALENKE = 'a[href^="#/pakke/"], a[href^="#/tjeneste/"], a[href^="#/rolle/"], a[href^="#/eier/"], a[href^="#/omrade/"]';
/** Teksten er navnet på noe fra Altinn (står i dataene) og står i en lenke til det. */
function dataNavn(T) { const n = norm(T.nodeValue); return (S.utelatt.has(n) || erData(n)) && !!(T.parentElement && T.parentElement.closest(DATALENKE)); }
function merkChip(el, sett) { sett.add(el); const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let t = w.nextNode(); t; t = w.nextNode()) sett.add(t); }
function plassMerke(n) { const s = inert.createElement('span'); s.setAttribute('data-plass', String(n)); return s; }
/** Forhåndsvisning av plassholder n (tekst, kort). */
function chipTekst(enhet, n) {
  const deler = (enhet.chips || [])[n] || [];
  const t = norm(deler.map((d) => (d.fra === undefined ? d.node.textContent : d.node.nodeValue.slice(d.fra, d.til))).join(''));
  return t ? (t.length > 40 ? t.slice(0, 38) + '…' : t) : '◆';
}

/** Enheten (det som redigeres) for en tekstnode, eller null. */
function finnEnhet(T) {
  const e = enhetFraKatalog(T);
  // Etikettlinjen over sidetitlene («Tilgangspakke · Virksomhet»): en tekst der er en egen variant (nøkkel@etikett), så en
  // endring av det samme ordet et annet sted (f.eks. et valg i Innstillinger) ikke endrer etikettene.
  if (e && e.type === 'tekst' && e.fra === undefined && e.P.closest('.et-ledd')) e.key += '@etikett';
  return e;
}
function enhetFraKatalog(T) {
  const P = T.parentElement;
  const n = norm(T.nodeValue);
  if (!n || !harBokstav.test(n) || brukertekst(n)) return null;
  const del = delFor(P);
  const kand = [];
  for (let e = P; e && kand.length < 6 && e !== document.body; e = e.parentElement) {
    kand.push(e);
    if (!INNE.has(e.tagName)) break;
  }
  const B = kand[kand.length - 1];
  let katalog = S.vedTekst[del].get(n) || null;
  // En tekst i katalogen som også står i dataene fra Altinn (f.eks. «Tilgang», «Tjenesteeier»), brukes bare der den ikke
  // kan være data: der en mal viser at den står fast i koden (da er malen enheten, så «Tjenesteeier» i kjeden på Om-siden
  // og etiketten på eiersiden er to tekster), eller i Egne roller (som bare viser navn fra Altinn, ikke beskrivelser og
  // detaljer). Et navn på noe fra Altinn (f.eks. «Daglig leder», «Tilgangsstyrer») er alltid data.
  if (katalog && S.katalog.get(katalog).data) {
    const md = !S.navn.has(n) && (S.rediger || S.endretMal || S.endret.has(katalog)) ? fastIMal(T, P) : null;
    if (md && md.redigerbar && md.bokst.has(T)) return md;
    if (S.navn.has(n) || !(md || del === 'roller')) katalog = null;
  }
  // 1. Teksten er hele teksten i elementet: en tekst fra katalogen (som før). Det gjelder også en tekst som er hele teksten
  //    i sitt eget element (span, knapp …) inne i et større element; lenker og fet/kursiv redigeres med elementet rundt.
  if (katalog && (norm(B.textContent) === n || (!RIK_INNE.has(P.tagName) && norm(P.textContent) === n))) return tekstEnhet(T, katalog);
  // 2. Et element (det ytterste først) som passer med en mal der teksten er fast tekst. (Uten «Rediger tekster» og uten
  //    endrede maler trengs ikke malene.)
  for (let i = kand.length - 1; i >= 0 && (S.rediger || S.endretMal); i--) {
    const md = modellFor(kand[i]);
    if (md && md.redigerbar && md.bokst.has(T)) return md;
  }
  // 3. En tekst fra katalogen i et element med annet innhold.
  if (katalog) return tekstEnhet(T, katalog);
  // 4. En lengre tekst fra katalogen som står inne i tekstnoden (f.eks. setninger satt sammen med join).
  return delEnhet(T, del);
}
const RIK_INNE = new Set(['A', 'STRONG', 'EM', 'B', 'I']);
/** Modellen for et element rundt tekstnoden der en mal viser at teksten står fast i koden (ikke er en plassholder), eller
 *  null. Helst en modell der teksten kan redigeres (bokst), ellers en der den står i et element med attributter (lit). */
function fastIMal(T, P) {
  let lit = null;
  for (let e = P, i = 0; e && e !== document.body && i < 5 && e.textContent.length < 1500; e = e.parentElement, i++) {
    const md = modellFor(e, true);
    if (md && md.redigerbar && md.bokst.has(T)) return md;
    if (md && !lit && (md.lit.has(T) || md.bokst.has(T))) lit = md;
  }
  return lit;
}
let delIndeks = null;
/** Lengre tekster i katalogen (minst 20 tegn) etter første ord, for å finne dem inne i en lengre tekstnode. */
function delKandidater(del) {
  if (!delIndeks) {
    delIndeks = { roller: new Map(), nav: new Map() };
    for (const d of ['roller', 'nav']) {
      for (const [n, k] of S.vedTekst[d]) {
        if (n.length < 6 || !n.includes(' ')) continue; // (kortere enn 20 tegn: bare som ledd i en liste, se delEnhet)
        const o = (n.match(/[\p{L}\p{N}]{3,}/u) || [])[0];
        if (!o) continue;
        if (!delIndeks[d].has(o)) delIndeks[d].set(o, []);
        delIndeks[d].get(o).push([n, k]);
      }
    }
  }
  return delIndeks[del];
}
function delEnhet(T, del) {
  const raa = T.nodeValue;
  if (raa.length < 8 || erData(norm(raa))) return null;
  // normalisert tekst med kart tilbake til posisjonene i tekstnoden
  let tekst = '';
  const kart = [];
  for (let i = 0; i < raa.length; i++) {
    if (/\s/.test(raa[i])) { if (tekst.endsWith(' ') || !tekst) continue; tekst += ' '; } else tekst += raa[i];
    kart.push(i);
  }
  const indeks = delKandidater(del);
  let best = null;
  for (const o of new Set(tekst.match(/[\p{L}\p{N}]{3,}/gu) || [])) {
    for (const [n, k] of indeks.get(o) || []) {
      if (n === tekst.trim() || S.katalog.get(k).data || (!S.rediger && !S.endret.has(k))) continue;
      let i = tekst.indexOf(n);
      while (i >= 0) {
        const for_ = tekst[i - 1];
        const etter = tekst[i + n.length];
        // En kort tekst (under 20 tegn) må være et helt ledd i en opplisting (skilt med « · », «, » eller i kanten).
        const ledd = n.length >= 20 || (/(?:^|[·,:])\s*$/.test(tekst.slice(0, i)) && /^\s*(?:[·,.]|$)/.test(tekst.slice(i + n.length)));
        if (ledd && (!for_ || !/[\p{L}\p{N}]/u.test(for_)) && (!etter || !/[\p{L}\p{N}]/u.test(etter))) break;
        i = tekst.indexOf(n, i + 1);
      }
      if (i >= 0 && (!best || n.length > best.n.length)) best = { n, k, i };
    }
  }
  if (!best || brukertekst(best.n)) return null;
  const e = tekstEnhet(T, best.k);
  e.fra = kart[best.i];
  e.til = kart[best.i + best.n.length - 1] + 1;
  e.ene = false;
  e.alene = false;
  return e;
}
function tekstEnhet(T, key) {
  const P = T.parentElement;
  const ene = [...P.childNodes].every((c) => c === T || (c.nodeType === Node.TEXT_NODE && !c.nodeValue.trim()) || (c.nodeType === Node.ELEMENT_NODE && !norm(c.textContent)));
  const alene = [...P.childNodes].every((c) => c === T || (c.nodeType === Node.TEXT_NODE && !c.nodeValue.trim()));
  return { type: 'tekst', T, key, P, ene, alene };
}

/* ---------- visning: bruke endringene og merke det som kan redigeres ---------- */
let tildelt = new WeakMap();   // element (mal-enhet) eller tekstnode (tekst-enhet) → enhet
let enhetFor = new WeakMap();  // element med data-tu-tekst → enhet
let vare = new WeakSet();      // noder vi har laget (vist tekst)
let brukt = [];                // enheter som er endret i siden (med angre())
function dekket(T) {
  if (vare.has(T) || tildelt.has(T)) return true;
  for (let e = T.parentElement; e && e !== document.body; e = e.parentElement) {
    if (vare.has(e)) return true;
    const x = tildelt.get(e);
    if (x && x.type === 'mal') return x.bokst.has(T) || (!x.iChip.has(T) && !!x.vist);
  }
  return false;
}
/** Bygger nodene for en riktekstblokk (inline-innhold), med plassholderne satt inn. */
function lagInline(fra, plass) {
  const ut = [];
  for (const n of fra.childNodes) {
    if (n.nodeType === Node.TEXT_NODE) {
      const deler = n.nodeValue.split(/\{\{(\d+)\}\}/);
      deler.forEach((d, i) => { if (i % 2) ut.push(...plass(Number(d))); else if (d) ut.push(document.createTextNode(d)); });
      continue;
    }
    const t = n.tagName;
    if (t === 'BR') { ut.push(document.createElement('br')); continue; }
    const e = document.createElement(t.toLowerCase());
    if (t === 'A') { e.setAttribute('href', n.getAttribute('href')); if (n.getAttribute('rel')) { e.setAttribute('rel', n.getAttribute('rel')); e.setAttribute('target', '_blank'); } }
    e.append(...lagInline(n, plass));
    ut.push(e);
  }
  return ut;
}
function lagListe(b, plass) {
  const l = document.createElement(b.tagName.toLowerCase());
  for (const li of b.children) { const x = document.createElement('li'); x.append(...lagInline(li, plass)); l.append(x); }
  return l;
}
/** Innholdet i et element (eller i stedet for en tekstnode) som inline-noder: blokkene skilt med linjeskift. */
function somInline(blokker, plass) {
  const ut = [];
  blokker.forEach((b, i) => {
    if (i) ut.push(document.createElement('br'));
    if (b.tagName === 'P') ut.push(...lagInline(b, plass));
    else [...b.children].forEach((li, j) => { if (j) ut.push(document.createElement('br')); ut.push(document.createTextNode('• '), ...lagInline(li, plass)); });
  });
  return ut;
}
/** Plassholderne i siden: hver plassholder settes inn én gang (de originale nodene flyttes; ingen kopier med samme id). */
function plassholdere(enhet) {
  const brukte = new Set();
  return (n) => {
    const deler = (enhet.chips || [])[n];
    if (!deler || brukte.has(n)) return [];
    brukte.add(n);
    return deler.map((d) => (d.fra === undefined ? d.node : document.createTextNode(d.node.nodeValue.slice(d.fra, d.til))));
  };
}
/** {{ i tekst som er skrevet (eller står i siden) skal ikke leses som en plassholder: et usynlig ordbindetegn settes inn. */
function vernKrøll(rot) {
  const w = (rot.ownerDocument || document).createTreeWalker(rot, NodeFilter.SHOW_TEXT);
  for (let t = w.nextNode(); t; t = w.nextNode()) if (t.nodeValue.includes('{{')) t.nodeValue = t.nodeValue.replace(/\{(?=\{)/g, '{\u2060');
}
function merkVare(nodes) {
  // Alt vi har laget, unntatt plassholderne (de flyttede originalnodene), som kan ha egne tekster inni seg.
  const filter = { acceptNode: (x) => (x.nodeType === Node.ELEMENT_NODE && x.hasAttribute('data-tu-plassnode') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) };
  for (const n of nodes) {
    if (n.nodeType === Node.ELEMENT_NODE && n.hasAttribute('data-tu-plassnode')) continue;
    vare.add(n);
    if (n.nodeType !== Node.ELEMENT_NODE) continue;
    const w = document.createTreeWalker(n, NodeFilter.SHOW_ALL, filter);
    for (let x = w.nextNode(); x; x = w.nextNode()) vare.add(x);
  }
}
/** Viser den endrede teksten e for enheten (originalinnholdet tas vare på i angre()). */
function vis(enhet, e) {
  const blokker = blokkerFor(e);
  const plass = plassholdere(enhet);
  if (enhet.type === 'mal' || (enhet.type === 'tekst' && enhet.alene)) {
    const C = enhet.type === 'mal' ? enhet.C : enhet.P;
    const lagret = (enhet.type === 'mal' ? enhet.foreldre : [C]).map((p) => [p, [...p.childNodes]]);
    const flyttet = new Set((enhet.chips || []).flat().filter((d) => d.fra === undefined).map((d) => d.node));
    const ekstra = [];
    let innhold;
    if (blokker.length === 1 && blokker[0].tagName === 'P') innhold = lagInline(blokker[0], plass);
    else if (C.tagName === 'P') {
      const [forste, ...resten] = blokker[0] && blokker[0].tagName === 'P' ? blokker : [null, ...blokker];
      innhold = forste ? lagInline(forste, plass) : [];
      let forrige = C;
      for (const b of resten) {
        let q;
        if (b.tagName === 'P') { q = C.cloneNode(false); q.removeAttribute('id'); delete q.dataset.tuTekst; q.classList.remove('tu-redigerbar'); q.append(...lagInline(b, plass)); } else q = lagListe(b, plass);
        q.dataset.tuEkstra = enhet.key;
        forrige.after(q);
        forrige = q;
        ekstra.push(q);
      }
      if (resten.length) C.dataset.tuDelt = enhet.key;
    } else if (FLYT.has(C.tagName)) {
      innhold = blokker.map((b) => { if (b.tagName !== 'P') return lagListe(b, plass); const p = document.createElement('p'); p.className = 'tu-avsnitt-blokk'; p.append(...lagInline(b, plass)); return p; });
    } else innhold = somInline(blokker, plass);
    C.replaceChildren(...innhold);
    for (const x of flyttet) if (x.nodeType === Node.ELEMENT_NODE) x.dataset.tuPlassnode = '';
    merkVare(innhold);
    merkVare(ekstra);
    enhet.vist = { angre() { for (const x of ekstra) x.remove(); for (const [p, barn] of lagret) p.replaceChildren(...barn); delete C.dataset.tuDelt; for (const x of flyttet) if (x.nodeType === Node.ELEMENT_NODE) delete x.dataset.tuPlassnode; }, ekstra };
  } else {
    // én tekstnode blant annet innhold: byttes ut der den står (avsnitt blir linjeskift)
    const T = enhet.T;
    const m = /^(\s*)[\s\S]*?(\s*)$/.exec(T.nodeValue);
    const nye = [m[1] ? document.createTextNode(m[1]) : null, ...somInline(blokker, plass), m[2] ? document.createTextNode(m[2]) : null].filter(Boolean);
    if (!nye.length) nye.push(document.createTextNode(''));
    T.replaceWith(...nye);
    merkVare(nye);
    enhet.nye = nye;
    enhet.vist = { angre() { nye[0].before(T); for (const x of nye) x.remove(); }, ekstra: [] };
  }
  brukt.push(enhet);
}
/** Merker enheten som redigerbar (bare når «Rediger tekster» er på). */
let utenKlasse = new WeakSet(); // elementer som ikke hadde class-attributt før de ble merket
function merk(enhet) {
  const merkEl = (el) => { if (!el.hasAttribute('class')) utenKlasse.add(el); el.dataset.tuTekst = enhet.key; el.classList.add('tu-redigerbar'); enhetFor.set(el, enhet); };
  if (enhet.type === 'mal') { merkEl(enhet.C); (enhet.vist ? enhet.vist.ekstra : []).forEach(merkEl); return; }
  if (enhet.ene) { merkEl(enhet.P); (enhet.vist ? enhet.vist.ekstra : []).forEach(merkEl); return; }
  // en tekst blant annet innhold: en ramme rundt den (bare mens «Rediger tekster» er på)
  const noder = enhet.nye || [enhet.T];
  const ramme = document.createElement('span');
  ramme.className = 'tu-ramme';
  ramme.dataset.tuRamme = '';
  noder[0].before(ramme);
  ramme.append(...noder);
  vare.add(ramme);
  merkEl(ramme);
  enhet.ramme = ramme;
}
function avmerk(enhet) {
  const ta = (el) => { delete el.dataset.tuTekst; el.classList.remove('tu-redigerbar'); if (!el.classList.length && utenKlasse.has(el)) el.removeAttribute('class'); };
  if (enhet.type === 'mal') { ta(enhet.C); (enhet.vist ? enhet.vist.ekstra : []).forEach(ta); }
  else if (enhet.ene) { ta(enhet.P); (enhet.vist ? enhet.vist.ekstra : []).forEach(ta); }
  if (enhet.ramme) { enhet.ramme.replaceWith(...enhet.ramme.childNodes); enhet.ramme = null; }
}
let ko = [];
function bruk(enhet) {
  const e0 = S.endret.get(enhet.key);
  if (enhet.fra !== undefined) {
    // en del av en tekstnode: del den opp, så delen blir en egen tekstnode (resten behandles videre)
    if (!e0 && !S.rediger) return;
    const T = enhet.T;
    const v = T.nodeValue;
    const midt = document.createTextNode(v.slice(enhet.fra, enhet.til));
    const deler = [v.slice(0, enhet.fra), midt, v.slice(enhet.til)].map((x) => (typeof x === 'string' ? (x ? document.createTextNode(x) : null) : x)).filter(Boolean);
    T.replaceWith(...deler);
    brukt.push({ vist: { angre() { deler[0].before(T); for (const x of deler) x.remove(); } } });
    for (const x of deler) if (x !== midt) ko.push(x);
    enhet.T = midt;
    enhet.fra = undefined;
  }
  const k = enhet.type === 'mal' ? enhet.C : enhet.T;
  tildelt.set(k, enhet);
  const e = S.endret.get(enhet.key);
  if (e) vis(enhet, e);
  if (S.rediger) { merk(enhet); merket.push(enhet); }
}
let merket = [];
function gjennomga(rot) {
  const tekster = [];
  if (rot.nodeType === Node.TEXT_NODE) tekster.push(rot);
  else if (rot.nodeType === Node.ELEMENT_NODE || rot.nodeType === Node.DOCUMENT_NODE) {
    const w = document.createTreeWalker(rot, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) tekster.push(n);
  }
  ko = [];
  const en = (T) => {
    if (!T.isConnected || !T.nodeValue.trim() || utenfor(T.parentElement) || dekket(T)) return;
    const enhet = finnEnhet(T);
    if (enhet) bruk(enhet);
  };
  for (const T of tekster) en(T);
  while (ko.length) en(ko.shift());
  navngi(rot);
}
/** Et ikon med forklaringsboble har boblens tekst også som navn for skjermlesere (aria-label). Er teksten endret, får navnet
 *  den nye teksten, så det skjermlesere sier, er det samme som boblen viser. */
function navngi(rot) {
  if (!S.endret.size || !rot.querySelectorAll) return;
  for (const el of [rot, ...rot.querySelectorAll('[data-boble][aria-label]')]) {
    const navn = el.dataset && el.dataset.boble && el.getAttribute('aria-label');
    if (!navn || norm(navn) !== norm(el.dataset.boble)) continue;
    const e = S.endret.get(S.vedTekst[delFor(el)].get(norm(navn)));
    if (!e) continue;
    el.setAttribute('aria-label', norm(somTekst(e)));
    brukt.push({ vist: { angre() { el.setAttribute('aria-label', navn); } } });
  }
}
/** Setter alt tilbake til originalen (fjerner merking og viste endringer). */
function angreAlt() {
  for (const e of merket) avmerk(e);
  merket = [];
  for (let i = brukt.length - 1; i >= 0; i--) { const e = brukt[i]; if (e.vist) { try { e.vist.angre(); } catch { /* fjernet fra siden */ } e.vist = null; } }
  brukt = [];
  tildelt = new WeakMap();
  enhetFor = new WeakMap();
  vare = new WeakSet();
  modellCache = new Map();
}
let mo = null;
/** Kjører fn uten at våre egne endringer i siden behandles som endringer fra appen. */
function medEgne(fn) {
  if (mo) behandle(mo.takeRecords());
  try { fn(); } finally { if (mo) mo.takeRecords(); }
}
function tegnPaaNytt() { medEgne(() => { angreAlt(); if (S.endret.size || S.rediger) gjennomga(document.body); }); }
function behandle(liste) {
  if (!liste.length || !(S.endret.size || S.rediger)) return;
  const rotter = new Set();
  const ugyldig = (start, helt) => {
    // en enhet der appen har endret innholdet: modellen gjelder ikke lenger
    for (let e = start; e && e !== document.body; e = e.parentElement) {
      const x = tildelt.get(e);
      if (x && x.type === 'mal') {
        if (x.vist && !(helt && e === x.C)) { try { x.vist.angre(); } catch { /* */ } }
        x.vist = null;
        avmerk(x);
        tildelt.delete(e);
        rotter.add(e);
        return;
      }
    }
  };
  for (const m of liste) {
    if (m.type === 'characterData') {
      const t = m.target;
      if (vare.has(t)) continue;
      const x = tildelt.get(t);
      if (x) { if (x.vist && x.type === 'tekst') x.vist = null; tildelt.delete(t); }
      ugyldig(t.parentElement, false);
      rotter.add(t);
    } else if (m.type === 'childList') {
      if (vare.has(m.target) && ![...m.addedNodes].some((n) => !vare.has(n))) continue;
      m.addedNodes.forEach((n) => { if (!vare.has(n)) rotter.add(n); });
      ugyldig(m.target, true);
    } else if (m.type === 'attributes') {
      // Datakart tegner på nytt ved å flette inn ny HTML (morfInn i kart.js), som fjerner merkingen fra elementer som
      // står urørt: merk dem på nytt, så tekstene fortsatt kan redigeres.
      const e = m.target;
      if (!S.rediger || e.closest('.tu-ui')) continue;
      const x = enhetFor.get(e);
      if (m.attributeName === 'data-tu-tekst' && !e.dataset.tuTekst) { if (x) { e.dataset.tuTekst = x.key; e.classList.add('tu-redigerbar'); } else rotter.add(e); }
      else if (m.attributeName === 'class' && e.dataset.tuTekst && !e.classList.contains('tu-redigerbar')) e.classList.add('tu-redigerbar');
    }
  }
  if (!rotter.size) return;
  modellCache = new Map();
  for (const r of rotter) if (r.isConnected) gjennomga(r);
}
function observer() {
  mo = new MutationObserver((liste) => {
    try { behandle(liste); } finally { mo.takeRecords(); }
  });
  mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-tu-tekst', 'class'] });
}
function oppdaterGrunn() { S.endretGrunn = new Set([...S.endret.keys()].map(grunnNokkel)); S.endretMal = [...S.endretGrunn].some((k) => k.includes('.mal.')); }
function settEndret(nokkel, data) {
  if (data) S.endret.set(nokkel, data); else S.endret.delete(nokkel);
  if (!data) S.ukjent.delete(nokkel);
  oppdaterGrunn();
  tegnPaaNytt();
  tegnBryter();
}
/** For testene og kartleggingen: hvem som eier en tekstnode (nøkkel, 'plass' for en plassholder, eller null). */
function eier(T) {
  if (tildelt.has(T)) return tildelt.get(T).key;
  for (let e = T.parentElement; e && e !== document.body; e = e.parentElement) {
    if (e.dataset && e.dataset.tuEkstra) return e.dataset.tuEkstra;
    if (e.dataset && e.dataset.tuRamme !== undefined && enhetFor.get(e)) return enhetFor.get(e).key;
    const x = tildelt.get(e);
    if (x && x.type === 'mal') { if (x.bokst.has(T) || (x.vist && !x.iChip.has(T) && vare.has(T))) return x.key; if (x.iChip.has(T)) return 'plass'; }
    if (x && x.type === 'tekst') return x.key;
  }
  return null;
}
globalThis.__tuTekster = { eier, rens, nokler: () => [...S.katalog.keys()], iKatalog: (t) => S.vedTekst.nav.has(norm(t)) || S.vedTekst.roller.has(norm(t)), modell: (el) => { const md = modellFor(el, true); return md && { key: md.key, redigerbar: md.redigerbar }; } };

/* ---------- lagring ---------- */
async function lagre(nokkel, data) {
  if (!S.db) throw new Error('Lagring er ikke tilgjengelig her.');
  const doc = { ...data, endret: new Date().toISOString(), av: S.id || null };
  try {
    await S.db.doc('tekster/' + nokkel).set(doc);
  } catch (e) {
    throw new Error(e && e.code === 'invalid_argument' ? 'Bare eieren av nettstedet kan lagre tekster.' : 'Kunne ikke lagre teksten. Prøv igjen.');
  }
  settEndret(nokkel, tolkDok(doc));
}
async function tilbakestill(nokkel) {
  if (!S.db) throw new Error('Lagring er ikke tilgjengelig her.');
  try { await S.db.doc('tekster/' + nokkel).delete(); } catch (e) {
    throw new Error(e && e.code === 'invalid_argument' ? 'Bare eieren av nettstedet kan tilbakestille tekster.' : 'Kunne ikke tilbakestille teksten.');
  }
  settEndret(nokkel, null);
}
/** Et lagret dokument som endring: riktekst renses (hvitlisten), ren tekst normaliseres. Ugyldige dokumenter gir null. */
function tolkDok(x) {
  if (!x || typeof x.tekst !== 'string' || !x.tekst.trim()) return null;
  const html = x.format === 'html';
  const tekst = html ? rens(x.tekst.slice(0, 8000)).html : normAvsnitt(x.tekst).slice(0, 4000);
  if (!tekst) return null;
  return { tekst, format: html ? 'html' : 'tekst', original: typeof x.original === 'string' ? rens(x.original.slice(0, 8000)).html : '', endret: String(x.endret || ''), av: String(x.av || '') };
}
function lytt(db) {
  try {
    db.collection('tekster').onSnapshot((s) => {
      const ny = new Map();
      const ukjent = new Map();
      for (const d of s.docs) {
        const e = tolkDok(d.data() || {});
        if (!e) continue;
        // En nøkkel som ikke finnes i koden lenger (teksten eller malen er endret siden): vises ikke i siden, men står i
        // «Endrede tekster» og i eksporten, så teksten ikke blir borte.
        if (S.katalog.has(grunnNokkel(d.id))) ny.set(d.id, e); else ukjent.set(d.id, e);
      }
      S.endret = ny;
      S.ukjent = ukjent;
      oppdaterGrunn();
      tegnPaaNytt();
      tegnBryter();
    }, () => { /* ikke tilgjengelig: originaltekstene står */ });
  } catch { /* */ }
}

/* ---------- grensesnittet ---------- */
function tegnBryter() {
  const b = document.getElementById('tu-rediger');
  const l = document.getElementById('tu-endrede');
  if (b) b.setAttribute('aria-pressed', String(S.rediger));
  const n = S.endret.size + S.ukjent.size;
  if (l) { l.hidden = !S.rediger && !n; l.textContent = `Endrede tekster (${n})`; }
}
function settRediger(paa) {
  S.rediger = paa;
  document.body.classList.toggle('tu-rediger', paa);
  tegnPaaNytt();
  tegnBryter();
  meld(paa ? 'Rediger tekster er på. Klikk på en tekst for å endre den.' : 'Rediger tekster er av.');
}
function dialog(tittel, ...innhold) {
  const dlg = h('dialog', { class: 'tu-dialog tu-ui', 'aria-labelledby': 'tu-d-t' },
    h('div', { class: 'tu-dialog-hode' }, h('h2', { id: 'tu-d-t' }, tittel), h('button', { type: 'button', class: 'tu-lukk', 'aria-label': 'Lukk', onclick: () => dlg.close() }, '×')),
    ...innhold);
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
  return dlg;
}
/** Riktekst (blokker fra rens) som noder i siden; plassholderne som grå bokser (redigerbar: kan flyttes og slettes). */
function somVisning(blokker, plassTekst, redigerbar) {
  const plass = (n) => {
    const t = plassTekst(n);
    const s = h('span', { class: 'tu-plass', 'data-plass': String(n), title: t === '◆' ? 'Plassholder som er tom her, men kan ha innhold andre steder – kan ikke endres' : 'Fra dataene – kan ikke endres' }, t);
    if (redigerbar) s.setAttribute('contenteditable', 'false');
    return [s];
  };
  return blokker.map((b) => {
    if (b.tagName !== 'P') return lagListe(b, plass);
    const p = document.createElement('p');
    p.append(...lagInline(b, plass));
    return p;
  });
}
/** Riktekst fra redigeringsfeltet: plassholderne blir {{n}}, og alt renses med hvitlisten. */
function fraFelt(felt) {
  const kopi = felt.cloneNode(true);
  vernKrøll(kopi);
  for (const s of kopi.querySelectorAll('[data-plass]')) s.replaceWith(document.createTextNode(`{{${s.dataset.plass}}}`));
  return rens(kopi.innerHTML);
}
/** Originalteksten for en enhet som riktekst (html med {{n}}). */
function originalFor(enhet) {
  if (enhet.type === 'mal') { const b = inert.createElement('div'); const p = enhet.rik.cloneNode(true); vernKrøll(p); for (const s of p.querySelectorAll('[data-plass]')) s.replaceWith(inert.createTextNode(`{{${s.dataset.plass}}}`)); b.append(p); return rens(b.innerHTML).html; }
  const k = S.katalog.get(grunnNokkel(enhet.key));
  const b = inert.createElement('p'); b.textContent = k ? k.tekst : norm(enhet.T.nodeValue); return b.outerHTML;
}
function redigerDialog(enhet) {
  const nokkel = enhet.key;
  const k = S.katalog.get(grunnNokkel(nokkel)) || { fil: '' };
  const e = S.endret.get(nokkel);
  const original = originalFor(enhet);
  const plassTekst = (n) => chipTekst(enhet, n);
  const felt = h('div', { id: 'tu-tekstfelt', class: 'felt tu-rikfelt', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-labelledby': 'tu-tekstfelt-etikett', 'aria-describedby': 'tu-tekstfelt-hjelp', spellcheck: 'true' });
  felt.append(...somVisning(e ? blokkerFor(e) : rens(original).blokker, plassTekst, true));
  felt.addEventListener('paste', (ev) => {
    // bare ren tekst limes inn (ingen HTML fra utklippstavlen)
    ev.preventDefault();
    const t = (ev.clipboardData && ev.clipboardData.getData('text/plain')) || '';
    document.execCommand('insertText', false, t);
  });
  felt.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && ['b', 'i'].includes(ev.key.toLowerCase())) { ev.preventDefault(); kommando(ev.key.toLowerCase() === 'b' ? 'bold' : 'italic'); }
  });
  const feil = h('p', { class: 'tu-feil', role: 'alert', hidden: true });
  const vis = (f) => { feil.hidden = !f; feil.textContent = f || ''; };
  let markering = null;
  const husk = () => { const s = getSelection(); if (s.rangeCount && felt.contains(s.anchorNode)) markering = s.getRangeAt(0).cloneRange(); };
  felt.addEventListener('keyup', husk); felt.addEventListener('mouseup', husk); felt.addEventListener('input', husk);
  const gjenopprett = () => { felt.focus(); if (markering) { const s = getSelection(); s.removeAllRanges(); s.addRange(markering); } };
  const kommando = (k, v) => { gjenopprett(); document.execCommand('styleWithCSS', false, false); document.execCommand(k, false, v); husk(); };
  const adresse = h('input', { id: 'tu-lenke-adresse', class: 'felt tu-lenkefelt', type: 'text', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', placeholder: 'https://… eller #/om' });
  const lenkerad = h('div', { class: 'tu-lenkerad', hidden: true },
    h('label', { for: 'tu-lenke-adresse', class: 'tu-etikett' }, 'Lenkeadresse (https:, mailto: eller en side på tilganger.no som #/om)'), adresse,
    h('div', { class: 'tu-knapper' },
      h('button', { type: 'button', class: 'knapp primar liten', id: 'tu-sett-lenke', onclick: () => {
        const href = tryggHref(adresse.value);
        if (!href) { vis('Lenken må begynne med https://, mailto: eller #/.'); return; }
        vis('');
        gjenopprett();
        const s = getSelection();
        if (!s.rangeCount || s.isCollapsed) { document.execCommand('insertHTML', false, '<a href="' + href.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]) + '">' + href.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]) + '</a>'); } else document.execCommand('createLink', false, href);
        lenkerad.hidden = true;
        husk();
      } }, 'Sett inn lenke'),
      h('button', { type: 'button', class: 'knapp sekundar liten', id: 'tu-fjern-lenke', onclick: () => { kommando('unlink'); lenkerad.hidden = true; } }, 'Fjern lenke'),
      h('button', { type: 'button', class: 'knapp sekundar liten', onclick: () => { lenkerad.hidden = true; gjenopprett(); } }, 'Avbryt')));
  const verktoy = h('div', { class: 'tu-verktoylinje', role: 'toolbar', 'aria-label': 'Formatering', 'aria-controls': 'tu-tekstfelt' },
    h('button', { type: 'button', class: 'tu-vk', id: 'tu-fet', title: 'Fet (Ctrl+B)', onmousedown: (ev) => ev.preventDefault(), onclick: () => kommando('bold') }, h('strong', {}, 'F'), h('span', { class: 'tu-vk-tekst' }, ' Fet')),
    h('button', { type: 'button', class: 'tu-vk', id: 'tu-kursiv', title: 'Kursiv (Ctrl+I)', onmousedown: (ev) => ev.preventDefault(), onclick: () => kommando('italic') }, h('em', {}, 'K'), h('span', { class: 'tu-vk-tekst' }, ' Kursiv')),
    h('button', { type: 'button', class: 'tu-vk', id: 'tu-lenke', title: 'Lenke', onmousedown: (ev) => ev.preventDefault(), onclick: () => {
      husk();
      const s = getSelection();
      const a = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement).closest('a');
      adresse.value = a && felt.contains(a) ? a.getAttribute('href') : '';
      lenkerad.hidden = false; adresse.focus();
    } }, 'Lenke'),
    h('button', { type: 'button', class: 'tu-vk', id: 'tu-punktliste', title: 'Punktliste', onmousedown: (ev) => ev.preventDefault(), onclick: () => kommando('insertUnorderedList') }, '• Punktliste'));
  const dlg = dialog('Rediger tekst',
    h('p', { class: 'tu-liten' }, 'Fil: ', h('code', {}, k.fil), ' · nøkkel ', h('code', {}, nokkel)),
    h('div', { class: 'tu-liten tu-original-boks' }, 'Original: ', h('div', { class: 'tu-original' }, ...somVisning(rens(original).blokker, plassTekst, false))),
    h('p', { id: 'tu-tekstfelt-etikett', class: 'tu-etikett' }, 'Ny tekst'), verktoy, felt, lenkerad,
    h('p', { id: 'tu-tekstfelt-hjelp', class: 'tu-liten' }, 'Enter (eller en tom linje) starter et nytt avsnitt. Grå bokser er tall, navn og ikoner fra dataene: de kan flyttes eller slettes, men ikke endres.'), feil,
    h('div', { class: 'tu-knapper' },
      h('button', { type: 'button', class: 'knapp primar', id: 'tu-lagre-tekst', onclick: async () => {
        const r = fraFelt(felt);
        if (!r.blokker.length) { vis('Teksten kan ikke være tom. Bruk «Tilbakestill» for å gå tilbake til originalen.'); return; }
        if (r.html.length > 8000) { vis('Teksten er for lang.'); return; }
        const ren = somRenTekst(r.blokker);
        const data = ren !== null ? { tekst: ren } : { tekst: r.html, format: 'html' };
        data.original = original;
        const lik = rens(original).html === r.html;
        try { if (lik) await tilbakestill(nokkel); else await lagre(nokkel, data); meld('Teksten er lagret og vises for alle.'); dlg.close(); } catch (f) { vis(f.message); }
      } }, 'Lagre'),
      e ? h('button', { type: 'button', class: 'knapp sekundar', id: 'tu-tilbakestill-tekst', onclick: async () => {
        try { await tilbakestill(nokkel); meld('Teksten er tilbakestilt.'); dlg.close(); } catch (f) { vis(f.message); }
      } }, 'Tilbakestill') : null,
      h('button', { type: 'button', class: 'knapp sekundar', onclick: () => dlg.close() }, 'Avbryt')));
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* */ }
  felt.focus();
  return dlg;
}
async function endredeDialog() {
  const liste = h('ul', { class: 'tu-endrede-liste' });
  let kilder = {};
  try { ({ KILDER: kilder } = await import('./navigator-tekstkilder.js')); } catch { kilder = {}; }
  const fil = (k) => (S.katalog.get(grunnNokkel(k)) || {}).fil || '';
  const orig = (k, e) => (e.original ? somTekst({ tekst: e.original, format: 'html' }) : ((S.katalog.get(grunnNokkel(k)) || {}).tekst || ''));
  const poster = () => [...[...S.endret].map(([k, e]) => [k, e, false]), ...[...S.ukjent].map(([k, e]) => [k, e, true])];
  const alle = () => Object.fromEntries(poster().map(([k, e, ukjent]) => {
    const x = { fil: fil(k), original: e.original || (S.katalog.get(grunnNokkel(k)) || {}).tekst || '', tekst: e.tekst, format: e.format === 'html' ? 'html' : 'tekst', endret: e.endret };
    const kd = kilder[grunnNokkel(k)];
    if (kd) x.mal = kd.kilde;
    if (k.includes('@')) x.variant = k.split('@').slice(1).join('@');
    if (ukjent) x.ukjent = true;
    return [k, x];
  }));
  const tegn = () => {
    liste.replaceChildren(...poster().map(([k, e, ukjent]) => h('li', {},
      h('div', {}, h('code', { class: 'tu-liten' }, (fil(k) ? fil(k) + ' · ' : '') + k)),
      ukjent ? h('div', { class: 'tu-liten tu-ukjent' }, 'Finnes ikke lenger i koden (teksten eller malen er endret siden). Vises ikke i siden, men er med i JSON-en.') : null,
      h('div', { class: 'tu-liten' }, 'Original: ', h('s', {}, orig(k, e))),
      h('div', { class: 'tu-endret-tekst' }, ...somVisning(blokkerFor(e), (n) => `{{${n}}}`, false)),
      h('button', { type: 'button', class: 'knapp sekundar liten', onclick: async () => { try { await tilbakestill(k); tegn(); meld('Teksten er tilbakestilt.'); } catch (f) { meld(f.message); } } }, 'Tilbakestill'))));
    if (!S.endret.size && !S.ukjent.size) liste.append(h('li', { class: 'tu-liten' }, 'Ingen tekster er endret.'));
  };
  tegn();
  dialog('Endrede tekster',
    h('p', { class: 'tu-liten' }, 'Endringene vises for alle som åpner testutgaven. De legges inn i tekstfilene i koden senere. I JSON-en er riktekst (format «html») HTML med bare p, strong, em, a, ul, ol, li og br, {{n}} er plassholder n i malen («mal»), og «original» er teksten slik den var da den ble endret.'),
    liste,
    h('div', { class: 'tu-knapper' }, h('button', { type: 'button', class: 'knapp primar', id: 'tu-kopier-tekster', onclick: async () => {
      meld(await kopierTekst(JSON.stringify(alle(), null, 2)) ? 'Alle endrede tekster er kopiert som JSON.' : 'Kunne ikke kopiere. Marker teksten og kopier selv.');
    } }, 'Kopier alle (JSON)')));
}
function klikk(e) {
  if (!S.rediger) return;
  const el = e.target.closest && e.target.closest('[data-tu-tekst]');
  if (!el || el.closest('.tu-ui')) return;
  const enhet = enhetFor.get(el);
  if (!enhet) return;
  e.preventDefault();
  e.stopPropagation();
  redigerDialog(enhet);
}

export async function start() {
  if (start.kjort) return;
  start.kjort = true;
  document.addEventListener('click', klikk, true);
  observer();
  const katalog = byggKatalog().catch((f) => console.error('tilganger.no (testutgaven): tekstkatalogen', f));
  const t = await kobleTil();
  await katalog;
  S.db = t.db;
  S.id = t.id;
  const b = document.getElementById('tu-rediger');
  const l = document.getElementById('tu-endrede');
  // Bare eieren av artefakten ser bryteren (andre kan heller ikke lagre: regelen for «tekster» er write: owner).
  if (b && t.db && t.eier === true) {
    b.hidden = false;
    b.addEventListener('click', () => settRediger(!S.rediger));
  }
  if (l) l.addEventListener('click', endredeDialog);
  if (t.db) lytt(t.db);
  tegnBryter();
}
