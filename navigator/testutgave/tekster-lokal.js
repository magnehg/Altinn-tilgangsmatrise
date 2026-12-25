/* Navigatøren, testutgaven – merket «Testutgave», «Rediger tekster» og Om testutgaven.
 *
 * Tekstene som kan redigeres, er de faste brukertekstene i tekstfilene: assets/roller-tekster.js (Egne roller) og
 * assets/navigator-tekster.js (resten av Navigatøren, laget av bygg-testutgave.py fra app.js, kart.js og index.html).
 * Data fra Altinn (titler, beskrivelser) står ikke i tekstfilene og kan ikke redigeres.
 *
 * En endret tekst lagres i db som tekster/<nøkkel> = { tekst, endret, av } og vises for alle: tekstnoder i siden som
 * er lik originalteksten, byttes ut (bare som tekst, aldri som HTML). Byttet skjer etter ordlyd, så tre regler hindrer
 * at feil tekst endres:
 *  - Hver tekst hører til én fil. I Egne roller (#/roller og dialogene der) brukes bare nøklene fra roller-tekster.js;
 *    ellers bare nøklene fra navigator-tekster.js. Samme ordlyd i to filer er to tekster.
 *  - Tekster som også står i dataene fra Altinn (UTELATT i navigator-tekster.js, laget av bygg-testutgave.py), kan
 *    ikke redigeres, for de kan ikke skilles fra Altinn-dataene i siden.
 *  - Tekst brukerne selv har skrevet i Egne roller (navn og beskrivelser i åpne arbeidsområder), byttes aldri. «Rediger tekster» vises for eieren av
 * nettstedet; kan ikke eierskapet avgjøres, vises bryteren for alle, men lagringen virker bare når db tillater det
 * (reglene: tekster kan leses av alle og skrives bare av eieren). Hovedsesjonen henter tekstene med db_list og
 * legger dem inn i koden. */
import { kobleTil } from './tilkobling.js';

const S = {
  katalog: new Map(),   // nøkkel → { fil, tekst, del }  (del: 'roller' eller 'nav')
  vedTekst: { roller: new Map(), nav: new Map() },  // normalisert originaltekst → nøkkel, per del
  endret: new Map(),    // nøkkel → { tekst, endret, av }
  vedNy: { roller: new Map(), nav: new Map() },     // normalisert ny tekst → nøkkel, per del
  utelatt: new Set(),   // tekster som også står i dataene fra Altinn
  rediger: false,
  db: null,
  id: null,
};
const norm = (t) => String(t).replace(/\s+/g, ' ').trim();
/** Som norm, men en tom linje (dobbelt linjeskift) beholdes som avsnittsskille. */
const normAvsnitt = (t) => String(t).split(/\n[ \t]*\n/).map(norm).filter(Boolean).join('\n\n');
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
  if (!m) { m = h('div', { id: 'tu-melding', class: 'tu-melding', role: 'status', 'aria-live': 'polite' }); document.body.append(m); }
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

/* ---------- tekstkatalogen ---------- */
async function byggKatalog() {
  const [{ TEKSTER, UTELATT }, { T }] = await Promise.all([import('./navigator-tekster.js'), import('./roller-tekster.js')]);
  S.utelatt = new Set((UTELATT || []).map(norm));
  const legg = (nokkel, fil, tekst) => {
    const n = norm(tekst);
    if (n.length < 3 || !/\p{L}/u.test(n) || S.utelatt.has(n)) return;
    const del = nokkel.startsWith('roller.') ? 'roller' : 'nav';
    S.katalog.set(nokkel, { fil, tekst: n, del });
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
}

/* ---------- bytte ut tekst i siden ---------- */
const HOPP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'NOSCRIPT']);
/** Hvilken tekstfil en tekstnode hører til: Egne roller (innholdet på #/roller, dialogene og kontofeltet) eller resten. */
function delFor(p) {
  if (p.closest('.r-dialog, #roller-konto')) return 'roller';
  if (/^#\/roller(\/|$)/.test(location.hash) && p.closest('#innhold')) return 'roller';
  return 'nav';
}
/** Tekst brukerne har skrevet i åpne arbeidsområder (roller-lokal.js fyller mengden); slike tekster byttes aldri. */
const brukertekst = (n) => { const b = globalThis.__tuBrukertekster; return !!(b && b.has(n)); };
function behandle(node) {
  const p = node.parentElement;
  // translate="no": navn fra Altinn som ikke skal oversettes eller redigeres (handlingene Les, Skriv, Signer i figuren).
  if (!p || HOPP.has(p.tagName) || p.closest('.tu-ui, [data-tu-delt], [data-tu-ekstra], [translate="no"]')) return;
  const t = node.nodeValue;
  const n = norm(t);
  if (!n || S.utelatt.has(n)) return;
  const del = delFor(p);
  const nokkel = S.vedTekst[del].get(n) || S.vedNy[del].get(n);
  if (!nokkel || brukertekst(n)) return;
  const e = S.endret.get(nokkel);
  const mal = e ? e.tekst : S.katalog.get(nokkel).tekst;
  const deler = mal.split('\n\n');
  const alene = [...p.childNodes].every((c) => c === node || (c.nodeType === Node.TEXT_NODE && !c.nodeValue.trim()));
  if (deler.length > 1 && p.tagName === 'P' && alene) {
    // Flere avsnitt: første avsnitt i det opprinnelige elementet, resten som nye avsnitt med samme klasse rett etter.
    node.nodeValue = deler[0];
    p.dataset.tuDelt = nokkel;
    let forrige = p;
    for (const d of deler.slice(1)) {
      const q = p.cloneNode(false);
      delete q.dataset.tuDelt; q.removeAttribute('id');
      q.dataset.tuEkstra = nokkel;
      if (S.rediger) { q.dataset.tuTekst = nokkel; q.classList.add('tu-redigerbar'); }
      q.textContent = d;
      forrige.after(q);
      forrige = q;
    }
  } else if (n !== mal || t.includes('\n') !== mal.includes('\n')) {
    const m = /^(\s*)[\s\S]*?(\s*)$/.exec(t);
    node.nodeValue = m[1] + mal + m[2];
    p.classList.toggle('tu-avsnitt', deler.length > 1);
  }
  if (S.rediger) { p.dataset.tuTekst = nokkel; p.classList.add('tu-redigerbar'); }
}
function gjennomga(rot) {
  if (rot.nodeType === Node.TEXT_NODE) { behandle(rot); return; }
  if (rot.nodeType !== Node.ELEMENT_NODE && rot.nodeType !== Node.DOCUMENT_NODE) return;
  const w = document.createTreeWalker(rot, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) behandle(n);
}
let ventende = new Set();
let planlagt = false;
function observer() {
  new MutationObserver((liste) => {
    for (const m of liste) {
      if (m.type === 'characterData') ventende.add(m.target);
      else if (m.type === 'attributes') {
        // Datakart tegner på nytt ved å flette inn ny HTML (morfInn i kart.js), som fjerner merkingen fra elementer som
        // står urørt: merk dem på nytt, så tekstene fortsatt kan redigeres.
        const e = m.target;
        if (!S.rediger || e.closest('.tu-ui')) continue;
        if (m.attributeName === 'data-tu-tekst' && !e.dataset.tuTekst) ventende.add(e);
        else if (m.attributeName === 'class' && e.dataset.tuTekst && !e.classList.contains('tu-redigerbar')) e.classList.add('tu-redigerbar');
      } else m.addedNodes.forEach((n) => ventende.add(n));
    }
    if (!planlagt && ventende.size) {
      planlagt = true;
      queueMicrotask(() => {
        planlagt = false;
        const l = ventende;
        ventende = new Set();
        if (S.endret.size || S.rediger) l.forEach((n) => { if (n.isConnected) gjennomga(n); });
        omTestutgaven();
      });
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-tu-tekst', 'class'] });
}
// Alle tekster som har vært vist i stedet for en original, så de kan settes tilbake etter «Tilbakestill».
const tidligere = new Map();
function oppdaterNy() {
  for (const [k, e] of S.endret) tidligere.set(S.katalog.get(k).del + '|' + norm(e.tekst), k);
  S.vedNy = { roller: new Map(), nav: new Map() };
  for (const [nk, k] of tidligere) { const i = nk.indexOf('|'); S.vedNy[nk.slice(0, i)].set(nk.slice(i + 1), k); }
}
/** Setter avsnitt som er delt opp, tilbake til originalteksten, så de kan tegnes på nytt med gjeldende tekst. */
function samleDelte() {
  for (const el of document.querySelectorAll('[data-tu-ekstra]')) el.remove();
  for (const el of document.querySelectorAll('[data-tu-delt]')) {
    const k = S.katalog.get(el.dataset.tuDelt);
    delete el.dataset.tuDelt;
    if (k) el.textContent = k.tekst;
  }
}
function settEndret(nokkel, data) {
  if (data) S.endret.set(nokkel, data); else S.endret.delete(nokkel);
  samleDelte();
  oppdaterNy();
  gjennomga(document.body);
  tegnBryter();
}

/* ---------- lagring ---------- */
async function lagre(nokkel, tekst) {
  if (!S.db) throw new Error('Lagring er ikke tilgjengelig her.');
  const data = { tekst, endret: new Date().toISOString(), av: S.id || null };
  try {
    await S.db.doc('tekster/' + nokkel).set(data);
  } catch (e) {
    throw new Error(e && e.code === 'invalid_argument' ? 'Bare eieren av nettstedet kan lagre tekster.' : 'Kunne ikke lagre teksten. Prøv igjen.');
  }
  settEndret(nokkel, data);
}
async function tilbakestill(nokkel) {
  if (!S.db) throw new Error('Lagring er ikke tilgjengelig her.');
  try { await S.db.doc('tekster/' + nokkel).delete(); } catch (e) {
    throw new Error(e && e.code === 'invalid_argument' ? 'Bare eieren av nettstedet kan tilbakestille tekster.' : 'Kunne ikke tilbakestille teksten.');
  }
  settEndret(nokkel, null);
}
function lytt(db) {
  try {
    db.collection('tekster').onSnapshot((s) => {
      const ny = new Map();
      for (const d of s.docs) {
        const x = d.data() || {};
        if (S.katalog.has(d.id) && typeof x.tekst === 'string' && x.tekst.trim()) ny.set(d.id, { tekst: normAvsnitt(x.tekst).slice(0, 2000), endret: String(x.endret || ''), av: String(x.av || '') });
      }
      // Tekster som er tilbakestilt, settes tilbake til originalen i siden.
      S.endret = ny;
      oppdaterNy();
      samleDelte();
      gjennomga(document.body);
      tegnBryter();
    }, () => { /* ikke tilgjengelig: originaltekstene står */ });
  } catch { /* */ }
}

/* ---------- grensesnittet ---------- */
function tegnBryter() {
  const b = document.getElementById('tu-rediger');
  const l = document.getElementById('tu-endrede');
  if (b) b.setAttribute('aria-pressed', String(S.rediger));
  if (l) { l.hidden = !S.rediger && !S.endret.size; l.textContent = `Endrede tekster (${S.endret.size})`; }
}
function settRediger(paa) {
  S.rediger = paa;
  document.body.classList.toggle('tu-rediger', paa);
  if (!paa) document.querySelectorAll('[data-tu-tekst]').forEach((e) => { delete e.dataset.tuTekst; e.classList.remove('tu-redigerbar'); });
  else { samleDelte(); gjennomga(document.body); }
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
function redigerDialog(nokkel) {
  const k = S.katalog.get(nokkel);
  const e = S.endret.get(nokkel);
  const felt = h('textarea', { id: 'tu-tekstfelt', class: 'felt', rows: '6', maxlength: '2000', 'aria-describedby': 'tu-tekstfelt-hjelp' });
  felt.value = e ? e.tekst : k.tekst;
  const feil = h('p', { class: 'tu-feil', role: 'alert', hidden: true });
  const vis = (f) => { feil.hidden = !f; feil.textContent = f || ''; };
  const dlg = dialog('Rediger tekst',
    h('p', { class: 'tu-liten' }, 'Fil: ', h('code', {}, k.fil), ' · nøkkel ', h('code', {}, nokkel)),
    h('p', { class: 'tu-liten' }, 'Original: ', h('span', { class: 'tu-original' }, k.tekst)),
    h('label', { for: 'tu-tekstfelt', class: 'tu-etikett' }, 'Ny tekst'), felt,
    h('p', { id: 'tu-tekstfelt-hjelp', class: 'tu-liten' }, 'En tom linje (to linjeskift) starter et nytt avsnitt.'), feil,
    h('div', { class: 'tu-knapper' },
      h('button', { type: 'button', class: 'knapp primar', id: 'tu-lagre-tekst', onclick: async () => {
        const t = normAvsnitt(felt.value);
        if (!t) { vis('Teksten kan ikke være tom. Bruk «Tilbakestill» for å gå tilbake til originalen.'); return; }
        try { if (t === k.tekst) await tilbakestill(nokkel); else await lagre(nokkel, t); meld('Teksten er lagret og vises for alle.'); dlg.close(); } catch (f) { vis(f.message); }
      } }, 'Lagre'),
      e ? h('button', { type: 'button', class: 'knapp sekundar', id: 'tu-tilbakestill-tekst', onclick: async () => {
        try { await tilbakestill(nokkel); meld('Teksten er tilbakestilt.'); dlg.close(); } catch (f) { vis(f.message); }
      } }, 'Tilbakestill') : null,
      h('button', { type: 'button', class: 'knapp sekundar', onclick: () => dlg.close() }, 'Avbryt')));
  felt.focus();
}
function endredeDialog() {
  const liste = h('ul', { class: 'tu-endrede-liste' });
  const alle = () => Object.fromEntries([...S.endret].map(([k, e]) => [k, { fil: S.katalog.get(k).fil, original: S.katalog.get(k).tekst, tekst: e.tekst, endret: e.endret }]));
  const tegn = () => {
    liste.replaceChildren(...[...S.endret].map(([k, e]) => h('li', {},
      h('div', {}, h('code', { class: 'tu-liten' }, S.katalog.get(k).fil + ' · ' + k)),
      h('div', { class: 'tu-liten' }, 'Original: ', h('s', {}, S.katalog.get(k).tekst)),
      h('div', {}, e.tekst),
      h('button', { type: 'button', class: 'knapp sekundar liten', onclick: async () => { try { await tilbakestill(k); tegn(); meld('Teksten er tilbakestilt.'); } catch (f) { meld(f.message); } } }, 'Tilbakestill'))));
    if (!S.endret.size) liste.append(h('li', { class: 'tu-liten' }, 'Ingen tekster er endret.'));
  };
  tegn();
  dialog('Endrede tekster',
    h('p', { class: 'tu-liten' }, 'Endringene vises for alle som åpner testutgaven. De legges inn i tekstfilene i koden senere.'),
    liste,
    h('div', { class: 'tu-knapper' }, h('button', { type: 'button', class: 'knapp primar', id: 'tu-kopier-tekster', onclick: async () => {
      meld(await kopierTekst(JSON.stringify(alle(), null, 2)) ? 'Alle endrede tekster er kopiert som JSON.' : 'Kunne ikke kopiere. Marker teksten og kopier selv.');
    } }, 'Kopier alle (JSON)')));
}
function klikk(e) {
  if (!S.rediger) return;
  const el = e.target.closest && e.target.closest('[data-tu-tekst]');
  if (!el || el.closest('.tu-ui')) return;
  e.preventDefault();
  e.stopPropagation();
  redigerDialog(el.dataset.tuTekst);
}

/* ---------- Om testutgaven (på #/om) ---------- */
function omTestutgaven() {
  if (!/^#\/om(\/|$)/.test(location.hash)) return;
  const midt = document.getElementById('innhold');
  if (!midt || document.getElementById('tu-om') || midt.getAttribute('aria-busy') === 'true') return;
  const mal = midt.querySelector('h1');
  if (!mal) return;
  const boks = h('section', { id: 'tu-om', class: 'tu-om tu-ui', 'aria-labelledby': 'tu-om-t' },
    h('h2', { id: 'tu-om-t' }, 'Om testutgaven'),
    h('p', {}, 'Dette er en testutgave av Navigatøren som kjører som en side i claude.ai, uten egen server. Dataene fra Altinn er de samme som i Navigatøren, og alt i Utforsk og Datakart virker som der.'),
    h('p', {}, 'Egne roller lagres i lagringen til siden i claude.ai, kryptert i nettleseren din (AES-GCM, 256 bit) før de sendes. Navn, roller, pakker, redaktørliste og endringslogg i et arbeidsområde står ikke i klartekst. Bare de som har delingskoden, kan lese et arbeidsområde. Mister alle koden, er dataene tapt – heller ikke vi kan hente dem fram igjen.'),
    h('p', {}, 'Dette kan likevel ses uten nøkkel av alle som har tilgang til nettstedet: at et arbeidsområde finnes (id-en), når det sist ble endret, et fingeravtrykk av nøkkelen, hvor mange loggdokumenter det har (omtrent hvor mye det er endret) og omtrent hvor stort det er. Tekster som eieren endrer med «Rediger tekster», lagres i klartekst sammen med eierens bruker-id, for de skal vises for alle.'),
    h('p', {}, 'Redigering: Redaktørlisten ligger kryptert i arbeidsområdet, og siden lar bare redaktører endre. I testutgaven er dette en regel i siden, ikke en tilgangskontroll på serveren. Den som har delingskoden og selv kan skrive i lagringen til nettstedet, kan med tekniske grep endre innholdet – også redaktørlisten. Den som ikke har koden, kan ikke lese innholdet, men kan overskrive eller slette det. Del derfor koden bare med dem du stoler på, forny den når noen ikke skal ha tilgang lenger, og ta sikkerhetskopi under Innstillinger i arbeidsområdet.'),
    h('p', {}, 'Tilgang til nettstedet: Bare den som har minst rollen «Contributor» på nettstedet i claude.ai, kan lagre. Den som bare kan se nettstedet («Viewer»), kan lese med delingskode, men ikke lagre – heller ikke om hen står i redaktørlisten. Gjester uten egen identitet i claude.ai kan ikke bli redaktører.'),
    h('p', { id: 'tu-om-lesetilgang' }, 'Eksemplet først: Testutgaven spør claude.ai om du kan lagre. Kan du ikke det, eller er du ikke innlogget, er «Prøv eksempelarbeidsområdet» hovedvalget under Ditt arbeidsområde, «Opprett arbeidsområde» vises ikke, og du får et varsel med en gang. Du kan fortsatt åpne delte arbeidsområder med delingskode og lese dem. Svarer ikke claude.ai, virker siden som før, men avvises en lagring, blir feltene skrivebeskyttet resten av besøket. Eieren av nettstedet kan gi deg tilgang som redaktør.'),
    h('p', { id: 'tu-om-eksempel' }, 'Eksempelarbeidsområdet: Under Egne roller kan alle velge «Prøv eksempelarbeidsområdet» og se hvordan Egne roller virker – også uten å være innlogget på claude.ai og uten å kunne lagre. Eksemplet har rollen «Rektorer» med tilgangspakken Skoleleder og enkelttilganger fra NAV for avtaler om arbeidstrening og stillingsannonser på arbeidsplassen.no. Du kan endre, legge til roller og skreddersydde pakker og se samlet tilgang, men eksemplet ligger bare i nettleserfanen din og sendes aldri til lagringen: endringene forsvinner når du laster siden på nytt eller velger «Tilbakestill eksemplet». Endringer lagres ikke i testutgaven nå, men vil være mulig i produksjonsversjonen.'),
    h('p', { id: 'tu-om-opprettet' }, 'Hvem som har opprettet arbeidsområder, lagres ikke i testutgaven nå: eieren står bare kryptert i redaktørlisten i hvert arbeidsområde og kan ikke ses uten delingskoden. En oversikt for eieren over hvem som har opprettet arbeidsområder vil være mulig i produksjonsversjonen.'),
    h('p', {}, 'Testutgaven sender ingen e-post og har ingen innlogging med e-post; den bruker claude.ai-innloggingen din. Eksport kopieres til utklippstavlen i stedet for å lastes ned. Tekster som er like en tekst fra Altinn (for eksempel «Privatperson» eller «Daglig leder»), kan ikke endres med «Rediger tekster».'));
  mal.after(boks);
}

export async function start() {
  if (start.kjort) return;
  start.kjort = true;
  document.addEventListener('click', klikk, true);
  observer();
  window.addEventListener('hashchange', () => setTimeout(omTestutgaven, 0));
  const katalog = byggKatalog().catch((f) => console.error('Navigatøren (testutgaven): tekstkatalogen', f));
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
