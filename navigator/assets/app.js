/* Navigatøren – grensesnitt. Vanilla ES-modul uten byggesteg.
 * Henter alt fra API-et i api/ (relativt, så siden virker i en undermappe) og tegner tre kolonner:
 * fullmaktsområder/pakker, valgt pakke (eller rolle/eier/tjeneste/søk) og valgt tjeneste.
 * Forsiden (#/, skissen F01) har bare midtkolonnen, med søkefeltet fra toppfeltet flyttet inn i innholdet.
 * #/om er en egen dokumentasjonsside som bygges fra /api/meta.
 * #/datakart er nettverkskartet; koden ligger i kart.js og kart.css og lastes først når kartet åpnes.
 * #/enkelttilganger lister tjenestene som kan delegeres enkeltvis, gruppert per tjenesteeier, med søk og filter.
 * #/roller… er Egne roller og skreddersydde tilgangspakker; koden ligger i roller.js, roller.css og roller-tekster.js
 * og lastes først når en rolle-rute åpnes. */

// Rekkefølgen er den samme som i temavelgeren. Hold listen i takt med index.html og temaer.css.
const TEMAER = [
  ['petrol', 'Petrol'], ['petrol-graa', 'Petrol grå'], ['skog', 'Skog'], ['fjord', 'Fjord'],
  ['kontrollrom', 'Kontrollrom'], ['avis', 'Avis'], ['raster', 'Raster'], ['terminal', 'Terminal'],
  ['lune', 'Lune'], ['bento', 'Bento'], ['kartotek', 'Kartotek'],
];
const STANDARDTEMA = 'petrol';
const MORKT_TEMA = 'kontrollrom';
const NOKLER = {
  tema: 'navigator-tema', for: 'navigator-for', versjon: 'navigator-versjon',
  alleData: 'navigator-alle-data', bredde: 'navigator-full-bredde', a2: 'navigator-a2', // a2 er den gamle nøkkelen; leses bare for å flytte valget
  kartBredde: 'navigator-kart-bredde', figurBredde: 'navigator-figur-bredde', // «Standard bredde | Hele bredden» ved Datakart og figuren på forsiden
};
// Altinn 2 vises bare når brukeren eksplisitt ber om det (Innstillinger, eller versjon=2|begge / a2=1 i lenken).
// I standardtilstanden (versjon 3) skal ingenting i grensesnittet nevne Altinn 2 eller Altinn-versjoner.
const VERSJONER = { 3: 'Altinn 3', 2: 'Bare Altinn 2', begge: 'Altinn 2 og 3' };
const A2_CHIP = { 2: 'Bare Altinn 2 vises', begge: 'Altinn 2 vises' };
// «Privatperson» er Altinns gruppetype Person. Verdien i adresser, API og lagrede valg er fortsatt «person».
const GJELDER = { alle: 'Alle', person: 'Privatperson', virksomhet: 'Virksomhet' };
const gruppeNavn = (gt) => (gt === 'Person' ? 'Privatperson' : 'Virksomhet');
const GJELDER_FOR = {
  PrivatePerson: 'Privatperson', LegalEntityEnterprise: 'Virksomhet', Company: 'Selskap (underenhet)',
  BankruptcyEstate: 'Konkursbo', SelfRegisteredUser: 'Selvregistrert bruker',
};
const TYPENAVN = { pakke: 'Tilgangspakker', tjeneste: 'Tjenester', rolle: 'Roller', eier: 'Tjenesteeiere' };
const RADGRENSE = 200;
const MANEDER = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'];

/* ---------- små hjelpere ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
const pl = (n, en, flere) => fmt(n) + ' ' + (n === 1 ? en : flere);
const lenke = (...deler) => '#/' + deler.map((d) => encodeURIComponent(d)).join('/');
const les = (k, std) => { try { return localStorage.getItem(k) ?? std; } catch { return std; } };
const lagre = (k, v) => { try { localStorage.setItem(k, v); } catch { /* privat modus o.l. */ } };
const slett = (k) => { try { localStorage.removeItem(k); } catch { /* privat modus o.l. */ } };

/** Norsk dato fra ISO-tid eller ÅÅÅÅ-MM-DD, f.eks. «22. desember 2026». Med klokkeslett om ønsket. */
function norskDato(iso, medTid = false) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  const d = `${Number(m[3])}. ${MANEDER[Number(m[2]) - 1]} ${m[1]}`;
  return medTid && m[4] ? `${d} kl. ${m[4]}.${m[5]} (UTC)` : d;
}

/** Lager et DOM-element. Barn som er tekst, settes inn som tekstnoder (aldri som HTML). */
function h(tag, attr = {}, ...barn) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attr || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v; // bare for faste, egne SVG-ikoner
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const b of barn.flat(Infinity)) {
    if (b === null || b === undefined || b === false) continue;
    el.append(b instanceof Node ? b : document.createTextNode(String(b)));
  }
  return el;
}
/** Tekst med mulige linjeskift etter _ / ? & = (og : . når det ikke følger et siffer) i lange id-er og adresser (<wbr>, ikke brudd midt i ord). */
function brytbar(tekst) {
  const deler = String(tekst ?? '').split(/(?<=[_/?&=])|(?<=[:.])(?=\D)/);
  const f = document.createDocumentFragment();
  deler.forEach((d, i) => { if (i) f.append(document.createElement('wbr')); f.append(d); });
  return f;
}
const ikonEl = (navn) => { const s = document.createElement('span'); s.className = 'ikon-boks'; s.setAttribute('aria-hidden', 'true'); s.innerHTML = ikon[navn]; return s; };

const ikon = {
  pil: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round"><path d="M9 5 L16 12 L9 19"></path></svg>',
  ned: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round"><path d="M9 5 L16 12 L9 19"></path></svg>',
  person: '<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"></circle><path d="M4 21 C5 16 19 16 20 21"></path></svg>',
  bygg: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linejoin="round"><path d="M3 21 H21 M5 21 V10 M19 21 V10 M9 21 V10 M15 21 V10 M2.5 10 H21.5 L12 3.5 Z"></path></svg>',
  hoyre: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round"><path d="M5 12 H19 M13 6 L19 12 L13 18"></path></svg>',
  ut: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4 H20 V10 M20 4 L11 13 M18 14 V20 H4 V6 H10"></path></svg>',
  hake: '<svg aria-hidden="true" class="hake" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12 L10 17 L19 7"></path></svg>',
  kopier: '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"></rect><path d="M16 8 V5.5 A1.5 1.5 0 0 0 14.5 4 H5.5 A1.5 1.5 0 0 0 4 5.5 V14.5 A1.5 1.5 0 0 0 5.5 16 H8"></path></svg>',
  last: '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4 V15 M7 10 L12 15 L17 10 M5 20 H19"></path></svg>',
  info: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="9"></circle><path d="M12 7.5 V13 M12 16.5 V16.6"></path></svg>',
  kart: '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke-width="1.5" stroke-linecap="round"><circle cx="3.5" cy="4" r="1.8"></circle><circle cx="12.5" cy="5" r="1.8"></circle><circle cx="7" cy="12.5" r="1.8"></circle><path d="M5.2 4.3 L10.7 4.8 M4.4 5.6 L6.2 10.9 M11.4 6.5 L8.2 11.2"></path></svg>',
  tilbake: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12 H5 M11 6 L5 12 L11 18"></path></svg>',
  skriv: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linejoin="round"><path d="M7 9 V3 H17 V9 M7 17 H4 V9 H20 V17 H17 M7 14 H17 V21 H7 Z"></path></svg>',
};

/* ---------- tilstand ---------- */
/** versjon=2|begge (eller a2=1) i lenken er et eksplisitt valg og lagres som om det var gjort i Innstillinger. */
function versjonFraLenke() {
  const q = new URLSearchParams(location.search);
  const v = String(q.get('versjon') || '').toLowerCase();
  const tolket = { 2: '2', altinn2: '2', begge: 'begge', alle: 'begge', 3: '3', altinn3: '3' }[v]
    || (['1', 'true', 'ja'].includes(String(q.get('a2') || '').toLowerCase()) ? 'begge' : null);
  if (tolket) lagre(NOKLER.versjon, tolket);
  // Fjern parameterne fra adressen når valget er lagret, så det kan slås av igjen og ikke kommer tilbake ved omlasting.
  if (q.has('versjon') || q.has('a2') || q.has('sektor')) {
    q.delete('versjon');
    q.delete('a2');
    q.delete('sektor'); // sektorfilteret er fjernet; gamle lenker tåles og ryddes
    const rest = q.toString();
    try { history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash); } catch (e) { /* ignorer */ }
  }
  return tolket;
}
function startVersjon() {
  const fraLenke = versjonFraLenke();
  if (fraLenke) return fraLenke;
  const v = les(NOKLER.versjon, null);
  if (['3', '2', 'begge'].includes(v)) return v;
  return les(NOKLER.a2, '0') === '1' ? 'begge' : '3'; // flytt det gamle «Vis Altinn 2»-valget
}
/** Sektorfilteret (offentlig/privat) er fjernet: alle virksomheter ser alle tilgangspakker, slik Altinn gjør.
 * Gammel lagret verdi og sektor= etter en hvilken som helst rute (#/datakart?…, #/pakke/…?…) ignoreres og ryddes bort stille. */
function ryddSektor() {
  slett('navigator-sektor');
  const m = /^(#[^?]*\?)(.*)$/s.exec(location.hash);
  if (!m) return;
  const q = new URLSearchParams(m[2]);
  if (!q.has('sektor')) return;
  q.delete('sektor');
  const rest = q.toString().replace(/%3A/gi, ':');
  try { history.replaceState(history.state, '', location.pathname + location.search + (rest ? m[1] + rest : m[1].slice(0, -1))); } catch (e) { /* ignorer */ }
}
ryddSektor();
const tilstand = {
  for: ['alle', 'person', 'virksomhet'].includes(les(NOKLER.for, 'alle')) ? les(NOKLER.for, 'alle') : 'alle',
  versjon: startVersjon(),
  alleData: les(NOKLER.alleData, '0') === '1',
  meta: null,
  omrader: [],
  omradeNavn: {},       // område-id → navn
  pakkeOmrade: {},      // pakke-id → område-id
  apne: new Set(),      // åpne områder i venstre kolonne
  visAlle: false,       // vis alle rader i lange lister
  forrige: null,        // forrige rute (for fokusstyring)
  forsteVisning: true,
  teller: 0,            // hindrer at gamle svar tegnes over nye
};
const visA2 = () => tilstand.versjon !== '3';

/* ---------- API med minnebuffer ---------- */
const buffer = new Map();
function apiUrl(sti, { filtre = true, ekstra = {} } = {}) {
  const p = new URLSearchParams();
  if (filtre && tilstand.versjon !== '3') p.set('versjon', tilstand.versjon);
  if (filtre && tilstand.for !== 'alle') p.set('for', tilstand.for);
  for (const [k, v] of Object.entries(ekstra)) p.set(k, v);
  const qs = p.toString();
  return 'api/' + sti + (qs ? '?' + qs : '');
}
async function api(sti, valg) {
  const url = apiUrl(sti, valg);
  if (!buffer.has(url)) {
    const lov = fetch(url, { headers: { Accept: 'application/json' } }).then(async (svar) => {
      let data = null;
      try { data = await svar.json(); } catch { /* ikke JSON */ }
      if (!svar.ok) {
        const f = new Error((data && data.feil) || `Serveren svarte ${svar.status}.`);
        f.status = svar.status;
        throw f;
      }
      return data;
    });
    buffer.set(url, lov);
    lov.catch(() => buffer.delete(url));
  }
  return buffer.get(url);
}

/* ---------- melding til skjermlesere ---------- */
let meldTimer = 0;
function meld(tekst) {
  const m = $('#melding');
  m.textContent = '';
  clearTimeout(meldTimer);
  setTimeout(() => { m.textContent = tekst; }, 30);
  // Tøm etter en stund, så gamle meldinger (f.eks. om Altinn 2) ikke blir liggende i siden.
  meldTimer = setTimeout(() => { m.textContent = ''; }, 5000);
}

/* ---------- handlinger ---------- */
function hlNavn(hl) {
  return (tilstand.meta && tilstand.meta.handlinger && tilstand.meta.handlinger[hl]) || hl;
}
const HL_ORDEN = { read: 0, write: 1 };
const sorterHl = (liste) => [...liste].sort((a, b) => (HL_ORDEN[a] ?? 9) - (HL_ORDEN[b] ?? 9));
function hlBrikker(liste) {
  if (!liste || !liste.length) {
    return '<span class="hl ingen" title="Pakken lister tjenesten, men det finnes ingen regel med handlinger for den">Uten regel</span>';
  }
  return sorterHl(liste).map((x) => `<span class="hl${x === 'read' ? ' les' : x === 'write' ? ' skriv' : ''}">${esc(hlNavn(x))}</span>`).join('');
}
function hlBrikkerEl(liste, liten = false) {
  const boks = h('span', { class: 'handlinger' + (liten ? ' smaa' : '') });
  boks.innerHTML = hlBrikker(liste);
  return boks;
}
/* Tegnforklaringen (Les, Skriv, Øvrige) i korthodene er fjernet etter ønske. */
const forklaring = '';
const a2Merke = (x) => (x && visA2() ? ' <span class="merkelapp" title="Altinn 2">Altinn 2</span>' : '');
const a2MerkeEl = (x) => (x && visA2() ? h('span', { class: 'merkelapp', title: 'Altinn 2' }, 'Altinn 2') : null);
const tipsFiltre = () => (visA2() ? 'Endre Altinn 2-valget eller «Gjelder for» under Innstillinger for å se flere.'
  : 'Endre «Gjelder for» under Innstillinger for å se flere.');
/** « (Bare Altinn 2)» o.l. når Altinn 2 er slått på, ellers ingenting. */
const versjonParentes = () => (visA2() ? ` (${VERSJONER[tilstand.versjon]})` : '');

/* ---------- ruting ---------- */
function lesRute() {
  const hs = location.hash.replace(/^#\/?/, '');
  const km = /^datakart(?:\?(.*))?$/s.exec(hs);
  if (km) return { type: 'datakart', q: km[1] || '' };
  const em = /^enkelttilganger(?:\?(.*))?$/s.exec(hs);
  if (em) return { type: 'enkelttilganger', q: em[1] || '' };
  const deler = hs.split('/').map((d) => { try { return decodeURIComponent(d); } catch { return d; } });
  const [type, a, b] = deler;
  if (type === 'pakke' && a) return { type, id: a, tj: b || null };
  if (['tjeneste', 'rolle', 'eier', 'omrade'].includes(type) && a) return { type, id: a };
  if (type === 'sok' && a) return { type, q: deler.slice(1).join('/') };
  if (type === 'om') return { type, del: a || null };
  if (type === 'roller') return { type, deler: deler.slice(1).filter((d, i, l) => d !== '' || i < l.length - 1) };
  // En sti som ikke finnes (f.eks. #/finnesikke), gir «Fant ikke», ikke oversikten. Tom sti og bare spørrestreng gir oversikten.
  if (/^[\p{L}\d_-]+$/u.test(type || '')) return { type: 'ukjent' };
  return { type: 'start' };
}

/* ---------- Utforsk | Datakart | Roller ---------- */
const kart = { mod: null, inst: null, nokkel: null, filtre: null, seksjon: null };
const kartAktiv = () => !!kart.inst && lesRute().type === 'datakart';
/** Adressen til datakartet med et valgt objekt (type: pakke, tjeneste, eier, rolle, omrade, sok). Synlige typer følger med. */
function kartHref(type, id) {
  const v = encodeURIComponent(type + ':' + id).replace(/%3A/gi, ':');
  const vis = kart.inst ? (/(?:^|&)(vis=[^&]*)/.exec(kart.inst.hash()) || [])[1] : null;
  return '#/datakart?valgt=' + v + (vis ? '&' + vis : '');
}
const kartLenke = (type, id, tekst = 'Vis i datakart') => `<a class="kart-lenke" href="${esc(kartHref(type, id))}">${ikon.kart}<span>${esc(tekst)}</span></a>`;
const kartLenkeEl = (type, id, tekst = 'Vis i datakart') => h('a', { class: 'kart-lenke', href: kartHref(type, id) }, ikonEl('kart'), h('span', {}, tekst));
/** Oppdaterer bryteren «Utforsk | Datakart | Roller» slik at Utforsk og Datakart beholder det valgte. */
function oppdaterBryter() {
  const rute = lesRute();
  const iKart = rute.type === 'datakart';
  const liste = $('#vb-liste');
  const kartV = $('#vb-kart');
  const roller = $('#vb-roller');
  roller.removeAttribute('aria-current');
  if (rute.type === 'roller') {
    liste.href = '#/';
    kartV.href = '#/datakart' + (kart.inst && kart.inst.hash() ? '?' + kart.inst.hash() : '');
    liste.removeAttribute('aria-current');
    kartV.removeAttribute('aria-current');
    roller.setAttribute('aria-current', 'page');
    return;
  }
  if (iKart) {
    liste.href = kart.inst ? kart.inst.listeHref() : '#/';
    kartV.href = location.hash || '#/datakart';
  } else {
    // I Utforsk fører knappen alltid tilbake til forsiden (fra kartet beholder den det valgte, se over).
    liste.href = '#/';
    const valg = rute.type === 'pakke' ? (rute.tj ? ['tjeneste', rute.tj] : ['pakke', rute.id])
      : ['tjeneste', 'rolle', 'eier', 'omrade'].includes(rute.type) ? [rute.type, rute.id]
        : rute.type === 'sok' && rute.q.trim().length >= 2 ? ['sok', rute.q.trim()] : null;
    kartV.href = valg ? kartHref(valg[0], valg[1]) : rute.type === 'enkelttilganger' ? '#/datakart?vis=stpei'
      : '#/datakart' + (kart.inst && kart.inst.hash() ? '?' + kart.inst.hash() : '');
  }
  liste.removeAttribute('aria-current');
  kartV.removeAttribute('aria-current');
  // «page» bare når lenken peker på siden som vises; ellers markerer «true» at man står i denne delen.
  (iKart ? kartV : liste).setAttribute('aria-current', iKart || rute.type === 'start' ? 'page' : 'true');
}

/* ---------- tema ---------- */
const temaNavn = (id) => (TEMAER.find(([t]) => t === id) || [id, id])[1];
function gjeldendeTema() { return document.documentElement.getAttribute('data-tema'); }
function settTema(id, lagreValg = true) {
  if (!TEMAER.some(([t]) => t === id)) id = STANDARDTEMA;
  document.documentElement.setAttribute('data-tema', id);
  if (lagreValg) lagre(NOKLER.tema, id);
  tegnInnstillinger();
}
function startTema() {
  const lagret = les(NOKLER.tema, null);
  if (TEMAER.some(([t]) => t === lagret)) return lagret;
  return matchMedia('(prefers-color-scheme: dark)').matches ? MORKT_TEMA : STANDARDTEMA;
}
/** Fargeprøve: med data-tema får prøven temaets egne variabler. */
function prove(id) {
  return `<span class="tema-prove" aria-hidden="true" data-tema="${id}"><span style="background:var(--bg)"></span><span style="background:var(--surface)"></span><span style="background:var(--accent)"></span><span style="background:var(--ok)"></span></span>`;
}

/* ---------- innstillinger ---------- */
const innstKnapp = $('#innst-knapp');
const innstPanel = $('#innst-panel');
function radioer(navn, valg, hjelp = {}) {
  return valg.map(([v, tekst]) => `<label class="radio"><input type="radio" name="${navn}" value="${v}"><span class="radio-tekst"><span class="radio-tittel">${esc(tekst)}</span>${hjelp[v] ? `<span class="radio-hjelp">${esc(hjelp[v])}</span>` : ''}</span></label>`).join('');
}
function byggInnstillinger() {
  innstPanel.innerHTML = `<div class="innst-hode"><h2 id="innst-tittel">Innstillinger</h2>
<button type="button" class="lukk" data-lukk-innst aria-label="Lukk innstillingene"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round"><path d="M6 6 L18 18 M18 6 L6 18"></path></svg></button></div>
<p class="innst-ingress">Endringer gjelder straks og lagres i denne nettleseren.</p>
<div class="innst-gruppe bryter-gruppe" id="ig-versjon">
<label class="bryter"><input type="checkbox" role="switch" id="a2-bryter"><span class="bryter-spor" aria-hidden="true"><span></span></span>
<span class="radio-tekst"><span class="radio-tittel">Vis Altinn 2 (utfases)</span><span class="radio-hjelp">Tar med migrerte Altinn 2-tjenester og Altinn 2-roller, merket «Altinn 2».</span></span></label>
<fieldset class="innst-under" id="a2-valg" hidden><legend class="skjult">Hva som vises</legend>
<div class="radio-rad">${radioer('versjon', [['begge', 'Sammen med resten'], ['2', 'Bare Altinn 2']])}</div></fieldset>
</div>
<fieldset class="innst-gruppe" id="ig-for"><legend>Gjelder for</legend>
<div class="radio-rad">${radioer('for', [['alle', 'Alle'], ['person', 'Privatperson'], ['virksomhet', 'Virksomhet']])}</div></fieldset>
<fieldset class="innst-gruppe" id="ig-tema"><legend>Fargetema</legend>
<div class="tema-rutenett">${TEMAER.map(([id, navn]) => `<label class="tema-valg"><input type="radio" name="tema" value="${id}">${prove(id)}<span class="tema-valg-navn">${esc(navn)}${id === STANDARDTEMA ? ' <span class="std">standard</span>' : ''}</span></label>`).join('')}</div>
<fieldset class="innst-under" id="ig-bakgrunn"><legend>Bakgrunn</legend>
<div class="radio-rad">${radioer('bakgrunn', [['petrol', 'Tonet'], ['petrol-graa', 'Grå']])}</div></fieldset>
</fieldset>
<div class="innst-gruppe bryter-gruppe">
<label class="bryter"><input type="checkbox" role="switch" id="alle-data-bryter"><span class="bryter-spor" aria-hidden="true"><span></span></span>
<span class="radio-tekst"><span class="radio-tittel">Vis alle data</span><span class="radio-hjelp">Viser hele posten fra tjenesteregisteret og reglene nederst i tjenestepanelet.</span></span></label>
</div>
<div class="innst-gruppe bryter-gruppe">
<label class="bryter"><input type="checkbox" role="switch" id="bredde-bryter"><span class="bryter-spor" aria-hidden="true"><span></span></span>
<span class="radio-tekst"><span class="radio-tittel">Full sidebredde</span><span class="radio-hjelp">Bruker hele bredden i vinduet i stedet for å begrense siden til 1440 piksler.</span></span></label>
</div>
<div class="innst-fot"><a href="#/om" data-lukk-innst>Om tjenesten og dataene</a>
<button type="button" class="knapp sekundar" id="nullstill">Nullstill innstillinger</button></div>`;
}
function tegnInnstillinger() {
  const sett = (navn, verdi) => innstPanel.querySelectorAll(`input[name="${navn}"]`).forEach((r) => { r.checked = r.value === verdi; });
  sett('versjon', tilstand.versjon);
  sett('for', tilstand.for);
  const tema = gjeldendeTema();
  sett('tema', tema);
  sett('bakgrunn', tema);
  const bg = $('#ig-bakgrunn');
  if (bg) bg.hidden = !tema.startsWith('petrol');
  const b = $('#alle-data-bryter');
  if (b) b.checked = tilstand.alleData;
  const fb = $('#bredde-bryter');
  if (fb) fb.checked = document.documentElement.classList.contains('full-bredde');
  const a2 = $('#a2-bryter');
  if (a2) a2.checked = visA2();
  const a2v = $('#a2-valg');
  if (a2v) a2v.hidden = !visA2();
}
function apneInnstillinger(fokusGruppe = null) {
  innstPanel.hidden = false;
  innstKnapp.setAttribute('aria-expanded', 'true');
  tegnInnstillinger();
  const gruppe = fokusGruppe ? $('#' + fokusGruppe) : null;
  const mal = (gruppe && (gruppe.querySelector('input:checked') || gruppe.querySelector('input'))) || innstPanel.querySelector('input:checked');
  if (mal) mal.focus();
}
function lukkInnstillinger(fokus = true) {
  if (innstPanel.hidden) return;
  innstPanel.hidden = true;
  innstKnapp.setAttribute('aria-expanded', 'false');
  if (fokus) innstKnapp.focus();
}
function endreFilter(nokkel, verdi) {
  if (tilstand[nokkel] === verdi) return;
  tilstand[nokkel] = verdi;
  lagre(NOKLER[nokkel], verdi);
  if (nokkel === 'versjon') slett(NOKLER.a2);
  vis({ filterEndring: true });
}
function nullstill() {
  if (kart.inst) kart.inst.settBredde(false, true); // før nøklene slettes, for kartet lagrer valget sitt
  for (const k of Object.values(NOKLER)) slett(k);
  tilstand.for = 'alle';
  tilstand.versjon = '3';
  tilstand.alleData = false;
  document.documentElement.classList.remove('full-bredde');
  settTema(startTema(), false);
  lukkInnstillinger(true);
  vis({ filterEndring: true });
  meld('Innstillingene er nullstilt.');
}
function initInnstillinger() {
  byggInnstillinger();
  settTema(startTema(), false);
  innstKnapp.addEventListener('click', () => (innstPanel.hidden ? apneInnstillinger() : lukkInnstillinger()));
  innstPanel.addEventListener('change', (e) => {
    const el = e.target;
    if (el.name === 'versjon' || el.name === 'for') endreFilter(el.name, el.value);
    else if (el.name === 'tema' || el.name === 'bakgrunn') { settTema(el.value); meld(`Fargetema: ${temaNavn(el.value)}.`); }
    else if (el.id === 'a2-bryter') {
      endreFilter('versjon', el.checked ? 'begge' : '3');
      meld(el.checked ? 'Altinn 2 vises.' : 'Altinn 2 er skjult.');
    } else if (el.id === 'alle-data-bryter') {
      tilstand.alleData = el.checked;
      lagre(NOKLER.alleData, el.checked ? '1' : '0');
      vis({ filterEndring: true });
    } else if (el.id === 'bredde-bryter') {
      document.documentElement.classList.toggle('full-bredde', el.checked);
      lagre(NOKLER.bredde, el.checked ? '1' : '0');
      window.dispatchEvent(new Event('resize')); // Datakart tegner seg på nytt i den nye bredden
      meld(el.checked ? 'Siden bruker hele bredden.' : 'Sidebredden er begrenset til 1440 piksler.');
    }
  });
  innstPanel.addEventListener('click', (e) => {
    if (e.target.closest('[data-lukk-innst]')) lukkInnstillinger(!e.target.closest('a'));
    if (e.target.closest('#nullstill')) nullstill();
  });
  innstPanel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); lukkInnstillinger(); }
  });
  innstKnapp.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') lukkInnstillinger();
  });
  document.addEventListener('click', (e) => {
    if (!innstPanel.hidden && !e.target.closest('.innst') && !e.target.closest('[data-apne-innst]')) lukkInnstillinger(false);
  });
  // Lukk når fokus forlater panelet med tastaturet (Tab ut).
  innstPanel.addEventListener('focusout', (e) => {
    if (e.relatedTarget && !e.relatedTarget.closest('.innst')) lukkInnstillinger(false);
  });
}

/* ---------- filtre og statuschips ---------- */
function tegnFiltre() {
  document.querySelectorAll('#gjelder-for button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.for === tilstand.for)));
  // Ingen versjonschip i standardtilstanden: den skulle antyde at det finnes noe mer.
  const a2chip = visA2()
    ? `<button type="button" class="statuschip a2-chip" data-a2-av title="Slå av Altinn 2">${esc(A2_CHIP[tilstand.versjon])}<span class="skjult">. Slå av</span><span class="chip-x" aria-hidden="true">×</span></button>` : '';
  $('#statuschips').innerHTML = a2chip;
  $('#statuschips').hidden = !a2chip;
  tegnInnstillinger();
}
function initFiltre() {
  $('#gjelder-for').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-for]');
    if (b) endreFilter('for', b.dataset.for);
  });
  $('#statuschips').addEventListener('click', (e) => {
    if (e.target.closest('[data-a2-av]')) {
      endreFilter('versjon', '3');
      meld('Altinn 2 er skjult.');
      const s = $('#statuschips .statuschip');
      if (s) s.focus();
      return;
    }
    const b = e.target.closest('[data-apne-innst]');
    if (b) apneInnstillinger(b.dataset.apneInnst);
  });
}

/* ---------- toppfelt: nøkkeltall ---------- */
function tegnNokkeltall() {
  const u = tilstand.meta && tilstand.meta.utvalg;
  if (!u) return;
  // Tjenester har ingen gruppe i kildene. Med «Gjelder for»-filter teller vi derfor
  // tjenestene i pakkene som vises; ellers alle tjenester med valgt Altinn-versjon.
  const iPakker = tilstand.for !== 'alle';
  const tall = [['Områder', u.omrader], ['Pakker', u.pakker],
    iPakker ? ['Tjenester i pakkene', u.tjenesterIPakker, 'Tjenester som gis av pakkene som vises med innstillingene dine'] : ['Tjenester', u.tjenester, visA2() ? 'Alle tjenester med Altinn 2-valget ditt' : 'Alle tjenester'],
    ['Roller', u.roller],
    ['Enkelttilganger', u.enkelttilganger, 'Tjenester som kan delegeres enkeltvis, i tillegg til via tilgangspakker', '#/enkelttilganger']];
  $('#nokkeltall').innerHTML = tall.map(([l, v, forkl, href]) => `<div${forkl ? ` title="${esc(forkl)}"` : ''}><dt>${l}</dt><dd>${href ? `<a href="${href}">${fmt(v)}<span class="skjult"> ${esc(l.toLowerCase())}: vis listen</span></a>` : fmt(v)}</dd></div>`).join('');
}

/* ---------- venstre: områder ---------- */
function filterTekst() {
  const deler = [...(visA2() ? [VERSJONER[tilstand.versjon]] : []), 'gjelder for ' + GJELDER[tilstand.for].toLowerCase()];
  return deler.join(', ');
}
function tegnOmrader(valgtPakke) {
  const grupper = [['Organisasjon', 'Virksomhet'], ['Person', 'Privatperson']];
  const ut = [];
  for (const [gt, tittel] of grupper) {
    const omr = tilstand.omrader.filter((o) => o.gruppetype === gt);
    if (!omr.length) continue;
    const nPakker = omr.reduce((n, o) => n + o.pakker.length, 0);
    const under = [...new Set(omr.map((o) => o.gruppe))].sort((a, b) => a.localeCompare(b, 'nb'));
    ut.push(`<section class="gruppe" aria-labelledby="gr-${gt}"><h2 class="gruppe-tittel" id="gr-${gt}"><span>${tittel}</span><span class="tall">${pl(omr.length, 'område', 'områder')} · ${pl(nPakker, 'pakke', 'pakker')}</span></h2>`);
    for (const g of under) {
      ut.push(`<h3 class="undergruppe">${esc(g)}</h3><ul class="omradeliste">`);
      for (const o of omr.filter((x) => x.gruppe === g)) {
        const apen = tilstand.apne.has(o.id);
        const idL = 'pl-' + o.id;
        ut.push(`<li class="omrade${apen ? ' apen' : ''}" data-omrade="${esc(o.id)}">
<button type="button" class="omrade-knapp" aria-expanded="${apen}" aria-controls="${esc(idL)}">${ikon.ned}<span class="navn">${esc(o.navn)}</span><span class="tall">${apen ? pl(o.pakker.length, 'pakke', 'pakker') : fmt(o.pakker.length)}</span></button>`);
        ut.push(`<ul class="pakkeliste" id="${esc(idL)}"${apen ? '' : ' hidden'}>`);
        if (apen) {
          for (const p of o.pakker) {
            const valgt = p.id === valgtPakke;
            ut.push(`<li><a class="pakke-rad${p.antallTjenester ? '' : ' tom'}" href="${lenke('pakke', p.id)}"${valgt ? ' aria-current="page"' : ''}><span class="prikk" aria-hidden="true"></span><span class="navn">${esc(p.navn)}</span><span class="tall" title="Tjenester">${fmt(p.antallTjenester)}<span class="skjult"> tjenester</span></span></a></li>`);
          }
        }
        ut.push('</ul></li>');
      }
      ut.push('</ul>');
    }
    ut.push('</section>');
  }
  if (!tilstand.omrader.length) ut.push(`<p class="tomt">Ingen fullmaktsområder passer med innstillingene. ${esc(tipsFiltre())}</p>`);
  const totalt = tilstand.meta ? tilstand.meta.antall.omrader : tilstand.omrader.length;
  ut.push(`<p class="omrader-fot">Viser ${fmt(tilstand.omrader.length)} av ${fmt(totalt)} fullmaktsområder (${esc(filterTekst())}).</p>`);
  const boks = $('#omrader-innhold');
  boks.innerHTML = ut.join('');
  boks.removeAttribute('aria-busy');
}
function initOmrader() {
  $('#omrader-innhold').addEventListener('click', (e) => {
    const b = e.target.closest('.omrade-knapp');
    if (!b) return;
    const id = b.closest('.omrade').dataset.omrade;
    if (tilstand.apne.has(id)) tilstand.apne.delete(id); else tilstand.apne.add(id);
    tegnOmrader(lesRute().type === 'pakke' ? lesRute().id : null);
    const ny = $(`.omrade[data-omrade="${CSS.escape(id)}"] .omrade-knapp`);
    if (ny) ny.focus();
  });
  const bryter = $('#omrader-bryter');
  bryter.addEventListener('click', () => bryter.setAttribute('aria-expanded', String(bryter.getAttribute('aria-expanded') !== 'true')));
}

/* ---------- brødsmuler ---------- */
function tegnSmuler(smuler) {
  const deler = smuler.map((s, i) => {
    const sep = i > 0 ? `<span aria-hidden="true">${ikon.pil}</span>` : '';
    let inn;
    if (i === smuler.length - 1) inn = `<span aria-current="page">${esc(s.tekst)}</span>`;
    else if (s.href) inn = `<a href="${s.href}">${esc(s.tekst)}</a>`;
    else if (s.omrade) inn = `<button type="button" class="smule-knapp" data-vis-omrade="${esc(s.omrade)}">${esc(s.tekst)}</button>`;
    else inn = `<span>${esc(s.tekst)}</span>`;
    return `<li>${sep}${inn}</li>`;
  });
  $('#smuler').innerHTML = `<ol>${deler.join('')}</ol>`;
}
function initSmuler() {
  $('#smuler').addEventListener('click', (e) => {
    const b = e.target.closest('[data-vis-omrade]');
    if (!b) return;
    const id = b.dataset.visOmrade;
    tilstand.apne.add(id);
    $('#omrader-bryter').setAttribute('aria-expanded', 'true');
    tegnOmrader(lesRute().type === 'pakke' ? lesRute().id : null);
    const k = $(`.omrade[data-omrade="${CSS.escape(id)}"] .omrade-knapp`);
    if (k) { k.scrollIntoView({ block: 'nearest' }); k.focus(); }
  });
}

/* ---------- lasting og feil ---------- */
const skjelett = (n = 3) => `<div class="skjelett" aria-hidden="true"><i class="kort-l"></i><i class="stor"></i><i></i><i class="kort-l"></i>${'<i class="blokk-l"></i>'.repeat(n > 2 ? 1 : 0)}</div><p class="henter">Henter …</p>`;
function feilBoks(f, hoved = false) {
  // 400 (ugyldig id i adressen) behandles som «ikke funnet»: et nytt forsøk kan aldri lykkes.
  const ikkeFunnet = f && (f.status === 404 || f.status === 400);
  // I midtkolonnen er feilmeldingen sidens hovedoverskrift (h1); i høyre kolonne er den en h2.
  const n = hoved ? 'h1' : 'h2';
  return `<div class="feil" role="alert"><${n}${hoved ? ' class="feil-tittel" tabindex="-1"' : ''}>${ikkeFunnet ? 'Fant ikke det du lette etter' : 'Noe gikk galt'}</${n}>
<p>${esc(ikkeFunnet ? (f.message || 'Siden finnes ikke.') : 'Vi fikk ikke hentet data akkurat nå. ' + (f && f.message ? f.message : ''))}</p>
${ikkeFunnet ? '<a class="knapp sekundar" href="#/">Til forsiden</a>' : '<button type="button" class="knapp" data-prov-igjen>Prøv igjen</button>'}</div>`;
}

/* ---------- visninger: midten ---------- */
function fakta(liste) {
  return `<dl class="fakta">${liste.map(([v, l, tekst, href]) => {
    const verdi = tekst ? esc(v) : fmt(v);
    return `<div><dt>${esc(l)}</dt><dd${tekst ? ' class="tekst"' : ''}>${href ? `<a class="fakta-lenke" href="${href}">${verdi}</a>` : verdi}</dd></div>`;
  }).join('')}</dl>`;
}
/** Merke på tjenester som kan delegeres enkeltvis (enkelttilganger). */
/** Ikonet for enkelttilgang (sirkel med punkt, som enkelttilgangene i Datakart): står etter tjenesteeieren i lister. */
const ENK_SVG = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.6"></circle><circle cx="8" cy="8" r="2.6" fill="currentColor"></circle></svg>';
const enkMerke = (x) => (x ? ' <span class="enk-ikon" role="img" aria-label="Kan delegeres enkeltvis" title="Kan delegeres enkeltvis">' + ENK_SVG + '</span>' : '');
const enkMerkeEl = (x) => { if (!x) return null; const e = h('span', { class: 'enk-ikon', role: 'img', 'aria-label': 'Kan delegeres enkeltvis', title: 'Kan delegeres enkeltvis' }); e.innerHTML = ENK_SVG; return e; };
function begrens(liste) {
  if (tilstand.visAlle || liste.length <= RADGRENSE) return { rader: liste, rest: 0 };
  return { rader: liste.slice(0, RADGRENSE), rest: liste.length - RADGRENSE };
}
const visFlere = (rest, totalt) => (rest ? `<p class="mer">Viser ${fmt(totalt - rest)} av ${fmt(totalt)}. <button type="button" class="knapp sekundar" data-vis-alle>Vis alle ${fmt(totalt)}</button></p>` : '');


/** Bryteren «Standard bredde | Hele bredden» ved grafer og figurer (Datakart har sin egen i kart.js, med samme utseende).
 *  Valget er uavhengig av innstillingen «Full sidebredde»: med «Hele bredden» går bare grafen ut over sidens største bredde
 *  (klassen hel-bredde i app.css), mens resten av siden står som før. På smal skjerm er grafen allerede full, og bryteren skjules. */
function breddeValg(etikett, hel, id) {
  return `<div class="bredde-valg" role="group" aria-label="${esc(etikett)}" id="${id}">`
    + [['standard', 'Standard bredde', false], ['hel', 'Hele bredden', true]].map(([k, t, x]) => `<button type="button" data-bredde="${k}" aria-pressed="${hel === x}">${t}</button>`).join('')
    + '</div>';
}
const figurHel = () => les(NOKLER.figurBredde, '0') === '1';
/** Klikk i bryteren ved figuren på forsiden: bytter bredde uten å tegne siden på nytt. */
function velgFigurBredde(knapp) {
  const hel = knapp.dataset.bredde === 'hel', fig = $('#forside-figur');
  if (!fig || hel === figurHel()) return;
  lagre(NOKLER.figurBredde, hel ? '1' : '0');
  fig.classList.toggle('hel-bredde', hel);
  fig.querySelectorAll('#figur-bredde [data-bredde]').forEach((b) => b.setAttribute('aria-pressed', String(b === knapp)));
  meld(hel ? 'Figuren bruker hele bredden i vinduet.' : 'Figuren bruker standard bredde.');
}
/** Vindusbredden uten rullefelt, som CSS-variabelen --vb: grafer med «Hele bredden» bruker den (100vw tar med rullefeltet).
 *  Rullefeltet kan komme og gå uten at vinduet endrer størrelse, så html-elementet følges med ResizeObserver der den finnes. */
function initVindusbredde() {
  const rot = document.documentElement;
  let sist = 0;
  const sett = () => {
    const b = rot.clientWidth;
    if (b === sist) return;
    sist = b;
    rot.style.setProperty('--vb', b + 'px');
    if (kart.inst && kart.inst.hel && kart.inst.vedResize) kart.inst.vedResize(); // kartet med hele bredden tegnes i den nye bredden
  };
  sett();
  if (window.ResizeObserver) new ResizeObserver(sett).observe(rot);
  window.addEventListener('resize', sett);
}

/** Figuren «Slik gis tilgang» på forsiden (skissen G01, tegnet stående så den får plass i midtkolonnen).
 *  Rolle i Enhetsregisteret gir pakken automatisk; manuell tildeling (krever tilgangsstyring) gir pakken eller én
 *  enkelttilgang direkte. Pakken er en samling enkelttilganger, og hver enkelttilgang gir tilgang til én tjeneste. */
function tilgangsfigur(u) {
  const boks = (x, y, w, h, kl) => `<rect class="tf-boks${kl ? ' ' + kl : ''}" x="${x}" y="${y}" width="${w}" height="${h}" rx="9"></rect>`;
  const pil = (d, kl) => `<path class="tf-pil${kl ? ' ' + kl : ''}" d="${d}" marker-end="url(#tf-${kl === 'tf-enk' ? 'b' : 'a'})"></path>`;
  const E = [['A', 'Les, skriv'], ['B', 'Les'], ['C', 'Les, skriv, signer'], ['D', 'Les, skriv, signer']];
  const X = [0, 145, 290, 435];
  let rad = '';
  E.forEach(([b, h], i) => {
    const x = X[i], m = x + 62.5;
    rad += boks(x, 340, 125, 52) + `<text class="tf-t2" x="${x + 12}" y="${361}">Enkelttilgang ${b}</text><text class="tf-l" x="${x + 12}" y="${380}">${h}</text>`;
    rad += boks(x, 420, 125, 42) + `<text class="tf-l tf-mork" x="${m}" y="${446}" text-anchor="middle">Tjeneste ${b}</text>`;
    const v = m < 265 ? -8 : 8;
    rad += pil(`M265 286 L265 305 Q265 313 ${265 + v} 313 L${m - v} 313 Q${m} 313 ${m} 321 L${m} 337`) + pil(`M${m} 392 L${m} 417`);
  });
  return `<figure class="tilgangsfigur">
<div class="tf-rull"><svg viewBox="-2 -2 564 474" role="img" aria-labelledby="tf-tittel tf-besk">
<title id="tf-tittel">Slik gis tilgang til tjenester i Altinn 3</title>
<desc id="tf-besk">En rolle i Enhetsregisteret gir en tilgangspakke automatisk. En som har rettighet til tilgangsstyring kan tildele en tilgangspakke manuelt, eller tildele én enkelttilgang direkte. Tilgangspakken er en samling enkelttilganger, og hver enkelttilgang gir tilgang til én tjeneste.</desc>
<defs><marker id="tf-a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" class="tf-hode"></path></marker><marker id="tf-b" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" class="tf-hode tf-enk"></path></marker></defs>
${boks(0, 0, 265, 112)}<text class="tf-t" x="14" y="26">Rolle i Enhetsregisteret</text><text class="tf-l" x="14" y="48">For eksempel daglig leder,</text><text class="tf-l" x="14" y="66">styreleder eller regnskapsfører</text><text class="tf-l tf-kursiv" x="14" y="92">Følger rollen, uten at noen gjør noe</text>
${boks(285, 0, 265, 112)}<text class="tf-t" x="299" y="26">Manuell tildeling</text><text class="tf-l" x="299" y="48">Gis av en som har rettighet til</text><text class="tf-l tf-uth" x="299" y="66">tilgangsstyring</text><text class="tf-l tf-kursiv" x="299" y="92">En hel pakke, eller én enkelttilgang</text>
${boks(110, 166, 310, 120, 'tf-pakke')}<text class="tf-t" x="126" y="192">Tilgangspakke</text><text class="tf-l" x="126" y="213">For eksempel «Ansettelsesforhold»</text><text class="tf-l" x="126" y="233">En samling enkelttilganger, ordnet i et</text><text class="tf-l" x="126" y="251">fullmaktsområde, for eksempel «Personale»</text><text class="tf-l tf-uth" x="126" y="273">${fmt(u.pakker)} pakker i ${fmt(u.omrader)} områder</text>
${pil('M140 112 L140 131 Q140 139 148 139 L207 139 Q215 139 215 147 L215 163')}<text class="tf-etikett" x="132" y="134" text-anchor="end">AUTOMATISK</text>
${pil('M395 112 L395 131 Q395 139 387 139 L338 139 Q330 139 330 147 L330 163')}<text class="tf-etikett" x="403" y="134">MANUELT</text>
${pil('M545 112 L545 337', 'tf-enk')}${pil('M545 282 L545 290 Q545 298 537 298 L400 298 Q392 298 392 306 L392 337', 'tf-enk')}
<text class="tf-etikett tf-enk" x="536" y="196" text-anchor="end">MANUELT TILDELT</text><text class="tf-etikett tf-enk" x="536" y="211" text-anchor="end">ENKELTTILGANG</text>
${rad}
</svg></div>
<ol class="steg tf-liste">
<li><span>En <b>rolle i Enhetsregisteret</b>, for eksempel daglig leder, gir tilgangspakker automatisk.</span></li>
<li><span>En som har rettighet til <b>tilgangsstyring</b> kan gi en hel pakke, eller én enkelttilgang direkte.</span></li>
<li><span>En <b>tilgangspakke</b> er en samling enkelttilganger, ordnet i ${fmt(u.omrader)} fullmaktsområder (${fmt(u.pakker)} pakker).</span></li>
<li><span>Hver <b>enkelttilgang</b> gir tilgang til én tjeneste.</span></li>
</ol>
<figcaption>Tjenesteeieren bestemmer hvilke handlinger (les, skriv, signer …) en enkelttilgang gir i tjenesten. Tilgangsstyringen i Altinn kan også styre tilgang til eksterne tjenester, for eksempel fagsystemer og andre løsninger utenfor Altinn. <a href="#/enkelttilganger">Se tjenestene som kan gis som enkelttilgang</a>.</figcaption>
</figure>`;
}

/** «Data hentet 22.12.2026 klokken 14.05» (norsk tid). Uten klokkeslett i dataene (eldre hentinger lagret bare datoen)
 *  blir det «Data hentet 22.12.2026». */
function hentetTekst(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(T.*)?$/.exec(String(v || ''));
  if (!m) return 'Data fra Altinns åpne API-er';
  if (!m[4]) return `Data hentet ${m[3]}.${m[2]}.${m[1]}`;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return `Data hentet ${m[3]}.${m[2]}.${m[1]}`;
  const del = Object.fromEntries(new Intl.DateTimeFormat('nb-NO', { timeZone: 'Europe/Oslo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `Data hentet ${del.day}.${del.month}.${del.year} klokken ${del.hour}.${del.minute}`;
}

/* Forsiden (skissen F01) har verken områdelisten til venstre eller detaljkolonnen til høyre. Søkefeltet fra
 * toppfeltet flyttes inn i forsidens innhold mens forsiden vises (samme felt med forslag og tastatur), og settes
 * tilbake i toppfeltet før hver ny visning, slik at det aldri blir borte når #innhold tegnes på nytt. */
function sokTilTopp() {
  const sok = $('.sok');
  const topp = $('.topp-indre');
  if (sok && topp && sok.parentNode !== topp) topp.insertBefore(sok, $('.topp-indre > .visning'));
}
function sokTilForside() {
  const plass = $('#forside-sokplass');
  if (plass) plass.replaceWith($('.sok'));
}

async function visStart() {
  const meta = tilstand.meta;
  const u = meta.utvalg;
  const alle = tilstand.omrader;
  const del = (gt) => {
    const o = alle.filter((x) => x.gruppetype === gt);
    return { omrader: o.length, pakker: o.reduce((n, x) => n + x.pakker.length, 0), grupper: [...new Set(o.map((x) => x.gruppe))].sort((a, b) => a.localeCompare(b, 'nb')) };
  };
  const v = del('Organisasjon');
  const p = del('Person');
  const boks = (tittel, d, tekst) => `<div class="kort boks"><h2>${tittel}</h2><p>${tekst}</p>
<dl class="smaa-tall"><div><dt>Områder</dt><dd>${fmt(d.omrader)}</dd></div><div><dt>Pakker</dt><dd>${fmt(d.pakker)}</dd></div></dl>
<p>${d.grupper.length ? d.grupper.map(esc).join(' · ') : 'Ingen med innstillingene du har valgt.'}</p></div>`;
  // «Utforsk fullmaktsområdene» åpner det første området med innstillingene som er valgt; da vises områdelisten igjen.
  const utforsk = alle[0] ? lenke('omrade', alle[0].id) : '#/om';
  sokTilTopp();
  $('#innhold').innerHTML = `<div class="inn forside">
<p class="etikett"><span>Oversikt · ${esc(filterTekst())}</span></p>
<h1 class="h1" tabindex="-1">Hvem får gjøre hva</h1>
<p class="slagord">Skaper oversikt over virksomhetens Altinn-tilganger</p>
<p class="ingress">En tilgangspakke gir tilgang til tjenester. Pakken består av en samling enkelttilganger, og hver enkelttilgang gir tilgang til én tjeneste. Pakkene gis automatisk ut fra roller i Enhetsregisteret, eller manuelt av en som har rettighet til tilgangsstyring. En enkelttilgang kan også gis alene. Søk etter en pakke, tjeneste, rolle eller tjenesteeier, eller utforsk fullmaktsområdene.</p>
<div class="forside-sokrad"><div id="forside-sokplass"></div><button type="button" class="knapp forside-sokknapp" id="forside-sokknapp">Søk</button></div>
<nav class="forside-snarveier" aria-label="Snarveier">
<a class="knapp sekundar" href="${utforsk}">Utforsk fullmaktsområdene</a>
<a class="knapp sekundar" href="#/datakart">Åpne Datakart</a>
<a class="knapp sekundar" href="#/enkelttilganger">Enkelttilganger</a>
</nav>
${fakta([[u.omrader, 'Fullmaktsområder'], [u.pakker, 'Tilgangspakker'], [u.roller, 'Roller'], [u.tjenester, 'Tjenester'], [u.enkelttilganger, 'Enkelttilganger', false, '#/enkelttilganger']])}
<div class="todelt">
${tilstand.for === 'person' ? '' : boks('Virksomhet', v, 'Pakker for å handle på vegne av en virksomhet. Delt etter fagområde og bransje.')}
${tilstand.for === 'virksomhet' ? '' : boks('Privatperson', p, 'Pakker for å handle på vegne av en annen privatperson, også som verge. Delt etter livsområde og etat.')}
</div>
<div class="kort forside-figur${figurHel() ? ' hel-bredde' : ''}" id="forside-figur"><div class="kort-hode"><h2>Slik gis tilgang</h2>${breddeValg('Bredde på figuren', figurHel(), 'figur-bredde')}</div>
${tilgangsfigur(u)}</div>
<section class="ogsa forside-eksempler" aria-labelledby="forside-eks-t"><div class="ogsa-hode"><h2 id="forside-eks-t">Eksempler</h2></div>
<ul>
<li><a class="ogsa-lenke" href="${lenke('pakke', 'a-ordning', 'ske-innrapportering-amelding')}"><span class="navn">A-meldingen i pakken A-ordningen</span><span class="hvor">Tjeneste</span>${ikon.hoyre}</a></li>
<li><a class="ogsa-lenke" href="${lenke('pakke', 'sykefravaer', 'nav_forebygge-og-redusere-sykefravar_sykefravarsstatistikk')}"><span class="navn">Sykefraværsstatistikk i pakken Sykefravær</span><span class="hvor">Tjeneste</span>${ikon.hoyre}</a></li>
<li><a class="ogsa-lenke" href="${lenke('rolle', 'daglig-leder')}"><span class="navn">Daglig leder</span><span class="hvor">Rolle</span>${ikon.hoyre}</a></li>
<li><a class="ogsa-lenke" href="${lenke('eier', 'skatteetaten')}"><span class="navn">Skatteetaten</span><span class="hvor">Tjenesteeier</span>${ikon.hoyre}</a></li>
<li><a class="ogsa-lenke" href="#/enkelttilganger"><span class="navn">Tjenester som kan delegeres enkeltvis</span><span class="hvor">Enkelttilganger</span>${ikon.hoyre}</a></li>
</ul></section>
<p class="side-merknad"><a href="#/om">Om tjenesten og dataene</a>: kilder, behandling og kjente mangler.</p>
</div>`;
  $('#hoyre').innerHTML = '';
  sokTilForside();
  tegnSmuler([{ tekst: 'Oversikt' }]);
}

async function visPakke(rute, nr) {
  const d = await api('pakke/' + encodeURIComponent(rute.id));
  if (nr !== tilstand.teller) return;
  const pk = d.pakke;
  tilstand.omradeNavn[d.omrade.id] = d.omrade.navn;
  const tjId = rute.tj || (d.tilganger[0] && d.tilganger[0].tjeneste.id) || null;
  if (!tilstand.apne.has(d.omrade.id) && tilstand.forrige?.id !== rute.id) {
    tilstand.apne.add(d.omrade.id);
    tegnOmrader(pk.id);
  }
  const { rader, rest } = begrens(d.tilganger);
  const sum = pl(d.antall.tjenester, 'tjeneste', 'tjenester') + ' · ' + pl(d.antall.tilganger, 'tilgang', 'tilganger');
  const roller = d.roller.map((r) => `<li><a class="brikke" href="${lenke('rolle', r.id)}">${ikon.person}${esc(r.navn)}${a2Merke(r.altinn2)}</a></li>`).join('');
  const egenskaper = [pk.kanDelegeres ? 'Kan delegeres' : 'Kan ikke delegeres', pk.kanTildeles ? 'kan tildeles' : 'kan ikke tildeles'].join(' · ');
  const skjult = d.synligMedFiltre === false
    ? `<p class="varsel">${ikon.info}<span>Pakken er skjult med innstillingene dine (${esc(filterTekst())}), men vises fordi du åpnet den direkte.</span></p>` : '';
  $('#innhold').innerHTML = `<div class="inn">
<p class="etikett"><span>Tilgangspakke · ${esc(gruppeNavn(d.omrade.gruppetype))}</span></p>
<h1 class="h1" tabindex="-1">${esc(pk.navn)}</h1>
${skjult}
<p class="ingress">${esc(pk.beskrivelse || 'Ingen beskrivelse i kilden.')}</p>
<p class="til-kart">${kartLenke('pakke', pk.id)}${kartLenke('omrade', d.omrade.id, 'Vis fullmaktsområdet i datakart')}${rapportKnapp('pakke', pk.id)}</p>
${fakta([[d.antall.tjenester, d.antall.tjenester === 1 ? 'Tjeneste' : 'Tjenester'], [d.antall.tilganger, d.antall.tilganger === 1 ? 'Tilgang' : 'Tilganger'], [d.antall.roller, d.antall.roller === 1 ? 'Rolle' : 'Roller']])}
<div class="blokk"><h2 class="blokk-tittel">Gis av roller <span class="tall">· ${fmt(d.roller.length)}</span></h2>
${roller ? `<ul class="brikker">${roller}</ul>` : '<p class="tomt">Ingen roller gir denne pakken automatisk. Den må deles ut av en administrator.</p>'}
<p class="tomt" style="margin-top:10px;font-size:13px">${esc(egenskaper)} · <span class="mono">${esc(pk.urn)}</span></p></div>
<section class="kort" aria-labelledby="tilg-t"><div class="kort-hode"><h2 id="tilg-t">Tilganger</h2><span class="sum">${sum}</span>${forklaring}</div>
${rader.length ? `<ul class="radliste">${rader.map((t) => `<li><a class="rad" href="${lenke('pakke', pk.id, t.tjeneste.id)}"${t.tjeneste.id === tjId ? ' aria-current="true"' : ''}>
<span class="rad-tekst"><span class="rad-tittel">${esc(t.tjeneste.tittel)}${a2Merke(t.tjeneste.altinn2)}</span><span class="rad-under">${esc(t.tjeneste.eier || 'Ukjent eier')}${enkMerke(t.tjeneste.enkeltvis)}</span></span>
<span class="handlinger">${hlBrikker(t.handlinger)}</span></a></li>`).join('')}</ul>${visFlere(rest, d.tilganger.length)}`
    : `<p class="mer">Ingen tjenester med innstillingene du har valgt${esc(versjonParentes())}. ${esc(tipsFiltre())}</p>`}
</section></div>`;
  const smuler = (tjTittel) => tegnSmuler([{ tekst: d.omrade.navn, omrade: d.omrade.id }, { tekst: pk.navn, href: lenke('pakke', pk.id) }, ...(tjTittel ? [{ tekst: tjTittel }] : [])]);
  const pos = tjId ? d.tilganger.findIndex((t) => t.tjeneste.id === tjId) : -1;
  smuler(pos >= 0 ? d.tilganger[pos].tjeneste.tittel : tjId ? 'Tjeneste' : null);
  if (!tjId) {
    $('#hoyre').innerHTML = '';
    return;
  }
  $('#hoyre').innerHTML = `<p class="etikett"><span>Tjeneste</span></p>${skjelett(2)}`;
  try {
    const t = await hentTjeneste(tjId);
    if (nr !== tilstand.teller) return;
    if (pos < 0) smuler(t.tjeneste.tittel);
    // Tjenesten i adressen er ikke blant tilgangene som vises: enten skjult av Altinn-versjonen, eller ikke i pakken.
    const utenfor = pos >= 0 ? null : (pk.tjenester || []).includes(tjId)
      ? `Tjenesten er med i ${pk.navn}, men er skjult med innstillingene du har valgt${versjonParentes()}.`
      : `Tjenesten er ikke med i tilgangspakken ${pk.navn}.`;
    $('#hoyre').replaceChildren(tjenestePanel(t, { pakke: pk, handlinger: pos >= 0 ? d.tilganger[pos].handlinger : null, pos, antall: d.tilganger.length, utenfor }));
  } catch (f) {
    if (nr === tilstand.teller) $('#hoyre').innerHTML = feilBoks(f);
  }
}
const hentTjeneste = (id) => api('tjeneste/' + encodeURIComponent(id), tilstand.alleData ? { ekstra: { alle: '1' } } : undefined);

/* ---------- høyre: tjenestepanelet ---------- */
async function kopier(tekst, knapp, ferdig = 'Kopiert') {
  let ok = false;
  try { await navigator.clipboard.writeText(tekst); ok = true; } catch {
    const ta = h('textarea', { class: 'skjult', 'aria-hidden': 'true' }, tekst);
    document.body.append(ta);
    ta.select();
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
  }
  meld(ok ? `${ferdig}.` : 'Kunne ikke kopiere. Merk og kopier teksten selv.');
  if (knapp && ok) {
    knapp.classList.add('kopiert');
    setTimeout(() => knapp.classList.remove('kopiert'), 1600);
  }
}
const kopierKnapp = (tekst, etikett) => h('button', {
  type: 'button', class: 'ikonknapp', 'aria-label': etikett, title: etikett, html: ikon.kopier,
  onclick: (e) => kopier(tekst, e.currentTarget, 'Kopiert til utklippstavlen'),
});
const eksternLenke = (url, tekst) => h('a', { class: 'ekstern', href: url, target: '_blank', rel: 'noopener noreferrer' },
  tekst || url, h('span', { html: ikon.ut, 'aria-hidden': 'true', class: 'ikon-boks' }), h('span', { class: 'skjult' }, ' (åpnes i ny fane)'));
const trygtUrl = (u) => /^https?:\/\//i.test(String(u || ''));

function tabellEl(navn, verdi, monoKol = []) {
  const kol = verdi.kolonner || [];
  // Kolonner der ingen rad har verdi, utelates.
  const bruk = kol.map((_, i) => verdi.rader.some((r) => r[i] !== '' && r[i] !== null && r[i] !== undefined));
  return h('div', { class: 'tabell-boks' }, h('table', { class: 'tabell' },
    h('caption', { class: 'skjult' }, navn),
    h('thead', {}, h('tr', {}, kol.map((k, i) => (bruk[i] ? h('th', { scope: 'col' }, k) : null)))),
    h('tbody', {}, verdi.rader.map((r) => h('tr', {}, r.map((c, i) => {
      if (!bruk[i]) return null;
      const mono = monoKol.includes(kol[i]);
      const innhold = trygtUrl(c) ? eksternLenke(c, brytbar(c)) : brytbar(c);
      return h('td', { class: mono ? 'mono' : null }, innhold);
    }))))));
}
function kontaktEl(verdi) {
  const kol = verdi.kolonner;
  const i = (navn) => kol.indexOf(navn);
  return h('ul', { class: 'kontakter' }, verdi.rader.map((r) => {
    const linjer = [];
    const epost = r[i('E-post')]; const tlf = r[i('Telefon')]; const side = r[i('Kontaktside')];
    if (epost) linjer.push(['E-post', h('a', { href: 'mailto:' + epost }, epost)]);
    if (tlf) linjer.push(['Telefon', h('a', { href: 'tel:' + String(tlf).replace(/[^\d+]/g, '') }, tlf)]);
    if (side) linjer.push(['Kontaktside', trygtUrl(side) ? eksternLenke(side, brytbar(side)) : brytbar(side)]);
    return h('li', {}, h('div', { class: 'kontakt-kat' }, r[i('Kategori')] || 'Kontakt'),
      linjer.map(([l, v]) => h('div', { class: 'kontakt-linje' }, h('span', { class: 'kontakt-etikett' }, l), h('span', {}, v))));
  }));
}
const brikkerEl = (liste, klasse = 'brikke liten') => h('ul', { class: 'brikker' }, liste.map((x) => h('li', { class: klasse }, x)));

/** Gjør ett felt i `detaljer` om til innhold for <dd>. All tekst settes inn som tekst, aldri som HTML. */
function feltVerdi(x) {
  const v = x.verdi;
  switch (x.type) {
    case 'id': return h('span', { class: 'id-rad' }, h('code', { class: 'mono' }, brytbar(v)), kopierKnapp(String(v), 'Kopier id'));
    case 'eier': {
      const navn = v.id ? h('a', { href: lenke('eier', v.id) }, v.navn || v.id) : h('span', {}, v.navn || 'Ukjent');
      const under = [v.orgnr ? ['Org.nr.', v.orgnr] : null, v.kode ? ['Kode', v.kode] : null].filter(Boolean);
      return h('div', { class: 'eier-verdi' }, h('span', { class: 'med-ikon' }, ikonEl('bygg'), navn),
        under.length ? h('span', { class: 'eier-under' }, under.map(([l, t], n) => [n ? ' · ' : '', l + ' ', h('span', { class: 'mono' }, t)])) : null);
    }
    case 'kode': return h('span', {}, v.tekst || v.kode, v.tekst && v.kode && v.tekst !== v.kode ? h('span', { class: 'kode' }, v.kode) : null);
    case 'kodeliste': return brikkerEl((v || []).map((k) => k.tekst || k.kode));
    case 'ja-nei': return h('span', {}, x.tekst || (v ? 'Ja' : 'Nei'));
    case 'lenke': return trygtUrl(v) ? eksternLenke(v, brytbar(v)) : h('span', {}, brytbar(v));
    case 'tabell':
      if (x.felt === 'contactPoints') return kontaktEl(v);
      return tabellEl(x.etikett, v, ['Verdi']);
    case 'chips': return brikkerEl((v || []).map(String), 'nokkelord');
    case 'dato': return h('time', { datetime: v }, x.tekst || norskDato(v));
    case 'data': return treEl(v, x.etikett, 1);
    case 'tekst':
    default:
      if (v !== null && typeof v === 'object') return treEl(v, x.etikett, 1);
      return h('span', { class: 'tekstverdi' }, x.tekst ?? String(v));
  }
}
const BREDE = new Set(['id', 'tabell', 'chips', 'kodeliste', 'data', 'eier']);
function feltRad(x) {
  const lang = x.type === 'tekst' && String(x.verdi).length > 60;
  return h('div', { class: 'felt-rad' + (BREDE.has(x.type) || lang || x.felt === 'rightDescription' ? ' bred' : '') + ' felt-' + x.type, 'data-felt': x.felt },
    h('dt', {}, x.etikett), h('dd', {}, feltVerdi(x)));
}

/** Detaljer som API-et ikke har (detaljkilde «ingen»): bygg dem fra tjenesteposten. */
function reserveDetaljer(d) {
  const t = d.tjeneste;
  const ut = [
    { felt: 'title', etikett: 'Tittel', type: 'tekst', verdi: t.tittel },
    { felt: 'identifier', etikett: 'Id', type: 'id', verdi: t.id },
  ];
  if (t.beskrivelse) ut.push({ felt: 'description', etikett: 'Beskrivelse', type: 'tekst', verdi: t.beskrivelse });
  if (d.eier) ut.push({ felt: 'hasCompetentAuthority', etikett: 'Tjenesteeier', type: 'eier', verdi: { navn: d.eier.navn, id: d.eier.id } });
  if (t.type) ut.push({ felt: 'resourceType', etikett: 'Type', type: 'kode', verdi: { kode: t.type, tekst: t.type } });
  if (t.gjelderFor && t.gjelderFor.length) ut.push({ felt: 'availableForType', etikett: 'Gjelder for', type: 'kodeliste', verdi: t.gjelderFor.map((k) => ({ kode: k, tekst: GJELDER_FOR[k] || k })) });
  if (t.lenke) ut.push({ felt: 'homepage', etikett: 'Nettside', type: 'lenke', verdi: t.lenke });
  return ut;
}

/** «Kan delegeres enkeltvis» (eller ikke) for en tjeneste, med lenke til listen over enkelttilganger. */
function enkeltvisEl(t) {
  if (t.enkeltvis === undefined) return null;
  return h('p', { class: 'enkeltvis-linje' + (t.enkeltvis ? ' ja' : '') },
    h('span', { class: 'enkeltvis-tegn', 'aria-hidden': 'true' }, t.enkeltvis ? '✓' : '–'),
    h('span', {}, t.enkeltvis
      ? [h('strong', {}, 'Kan delegeres enkeltvis'), ' (', h('a', { href: '#/enkelttilganger' }, 'enkelttilgang'), ')',
        t.synlig === false ? ' Tjenesten er merket som ikke synlig i tjenesteregisteret.' : '']
      : [h('strong', {}, 'Kan ikke delegeres enkeltvis.'), ' Tilgang gis bare via tilgangspakker og roller.']));
}
function tjenestePanel(d, ktx) {
  const t = d.tjeneste;
  const detaljer = d.detaljer && d.detaljer.length ? d.detaljer : reserveDetaljer(d);
  const finn = (felt) => detaljer.find((x) => x.felt === felt);
  const tittel = (finn('title') || {}).verdi || t.tittel;
  const beskr = (finn('description') || {}).verdi;
  const regler = finn('regler');
  const vist = new Set(['title', 'description', 'regler']);
  const rader = detaljer.filter((x) => !vist.has(x.felt));

  const pos = ktx.pakke && ktx.pos >= 0 ? h('span', { class: 'tall' }, `Tjeneste ${fmt(ktx.pos + 1)} av ${fmt(ktx.antall)}`) : null;
  const kilde = d.detaljkilde === 'pakke-API'
    ? h('p', { class: 'kilde-merknad' }, 'Tjenesten finnes ikke i tjenesteregisterets ressursliste. Feltene under kommer fra pakke-API-et.')
    : d.detaljkilde === 'ingen' ? h('p', { class: 'kilde-merknad' }, 'Ingen detaljer i kildene for denne tjenesten.') : null;

  const panel = h('div', { class: 'panel' },
    ktx.utenTittel
      ? h('p', { class: 'panel-tittel panel-tittel-liten', lang: 'nb' }, 'Detaljer')
      : h('h2', { class: 'panel-tittel', tabindex: '-1' }, tittel, t.altinn2 ? ' ' : null, a2MerkeEl(t.altinn2)),
    beskr ? h('p', { class: 'panel-beskrivelse tekstverdi' }, beskr) : null,
    enkeltvisEl(t),
    ktx.utenTittel ? null : h('p', { class: 'til-kart' }, kartLenkeEl('tjeneste', t.id)),
    kilde,
    h('dl', { class: 'egenskaper' }, rader.map(feltRad)),
    ktx.pakke && ktx.utenfor ? h('p', { class: 'varsel' }, ikonEl('info'), h('span', {}, ktx.utenfor)) : null,
    ktx.pakke && !ktx.utenfor ? h('div', { class: 'hl-i-pakke' }, h('div', { class: 'hl-etikett' }, `Handlinger i ${ktx.pakke.navn}`), hlBrikkerEl(ktx.handlinger)) : null);

  let ogsa = null;
  if (ktx.pakke) {
    const pakker = d.gisAv.pakker.filter((p) => p.id !== ktx.pakke.id);
    const roller = d.gisAv.roller;
    const ogsaAntall = pl(pakker.length, 'tilgangspakke', 'tilgangspakker') + (roller.length ? ' · ' + pl(roller.length, 'rolle', 'roller') : '');
    const rad = (href, navn, hvor, hl, merke) => h('li', {}, h('a', { class: 'ogsa-lenke', href },
      h('span', { class: 'navn' }, h('span', { class: 'ogsa-navn' }, navn, merke ? ' ' : null, merke), hl && hl.length ? hlBrikkerEl(hl, true) : null),
      h('span', { class: 'hvor' }, hvor), ikonEl('hoyre')));
    ogsa = h('section', { class: 'ogsa', 'aria-labelledby': 'ogsa-t' },
      h('div', { class: 'ogsa-hode' }, h('h3', { id: 'ogsa-t' }, 'Gis også av'), h('span', { class: 'tall' }, ogsaAntall)),
      pakker.length
        ? [h('h4', {}, 'Tilgangspakker'), h('ul', {}, pakker.map((p) => rad(lenke('pakke', p.id, t.id), p.navn, tilstand.omradeNavn[p.omrade] || '', p.handlinger)))]
        : h('p', {}, 'Ingen andre tilgangspakker gir denne tjenesten med innstillingene du har valgt.'),
      roller.length ? [h('h4', {}, 'Roller'), h('ul', {}, roller.map((r) => rad(lenke('rolle', r.id), r.navn, r.kilde || '', r.handlinger, a2MerkeEl(r.altinn2))))] : null);
  }

  const andre = regler && regler.verdi && regler.verdi.rader && regler.verdi.rader.length
    ? h('section', { class: 'andre', 'aria-labelledby': 'andre-t' },
      h('div', { class: 'ogsa-hode' }, h('h3', { id: 'andre-t' }, regler.etikett || 'Andre subjekter i reglene'), h('span', { class: 'tall' }, fmt(regler.verdi.rader.length))),
      h('p', { class: 'andre-forklaring' }, 'Subjekter i policy-reglene som ikke er tilgangspakker eller kjente roller, for eksempel organisasjoner, partstyper og tilgangslister.'),
      tabellEl(regler.etikett || 'Andre subjekter i reglene', regler.verdi, ['Verdi']))
    : null;

  return h('div', { class: 'inn', lang: 'nb' },
    h('p', { class: 'etikett' }, h('span', {}, 'Tjeneste'), pos),
    panel, ogsa, andre,
    tilstand.alleData ? alleDataEl(d) : null);
}

/* ---------- «Alle data»: sammenleggbart nøkkel/verdi-tre ---------- */
function oppsummer(v) {
  if (Array.isArray(v)) return pl(v.length, 'element', 'elementer');
  return pl(Object.keys(v).length, 'felt', 'felt');
}
function bladVerdi(v) {
  if (v === null) return h('span', { class: 'tre-v tre-null' }, 'null');
  if (typeof v === 'boolean') return h('span', { class: 'tre-v tre-bool' }, v ? 'true' : 'false');
  if (typeof v === 'number') return h('span', { class: 'tre-v tre-tall' }, String(v));
  if (v === '') return h('span', { class: 'tre-v tre-null' }, '(tom tekst)');
  return h('span', { class: 'tre-v tre-tekst' }, brytbar(v));
}
let treTeller = 0;
function treNode(nokkel, v, dybde, apneTil) {
  const erGren = v !== null && typeof v === 'object';
  const tom = erGren && !Object.keys(v).length;
  if (!erGren || tom) {
    return h('li', { class: 'tre-blad' }, h('span', { class: 'tre-k' }, nokkel), tom ? h('span', { class: 'tre-v tre-null' }, Array.isArray(v) ? '[ ] tom liste' : '{ } tomt') : bladVerdi(v));
  }
  const apen = dybde < apneTil;
  const id = 'tre-' + (++treTeller);
  const barn = Array.isArray(v) ? v.map((x, i) => [String(i), x]) : Object.entries(v);
  return h('li', { class: 'tre-gren' },
    h('button', { type: 'button', class: 'tre-knapp', 'aria-expanded': String(apen), 'aria-controls': id },
      h('span', { class: 'tre-pil', html: ikon.pil, 'aria-hidden': 'true' }), h('span', { class: 'tre-k' }, nokkel), h('span', { class: 'tre-meta' }, oppsummer(v))),
    h('ul', { id, class: 'tre-liste', hidden: !apen }, barn.map(([k, x]) => treNode(k, x, dybde + 1, apneTil))));
}
function treEl(v, navn, apneTil = 2) {
  const rot = v !== null && typeof v === 'object' ? (Array.isArray(v) ? v.map((x, i) => [String(i), x]) : Object.entries(v)) : [[navn, v]];
  return h('ul', { class: 'tre', 'aria-label': navn }, rot.map(([k, x]) => treNode(k, x, 0, apneTil)));
}
function alleDataEl(d) {
  const raa = d.raa;
  if (!raa) {
    return h('section', { class: 'alle-data', 'aria-labelledby': 'ad-t' }, h('div', { class: 'ad-hode' }, h('h3', { id: 'ad-t' }, 'Alle data'),
      h('p', { class: 'ad-tekst' }, 'Henter hele posten …')));
  }
  const data = { kilde: raa.kilde, post: raa.post, regler: raa.regler };
  const json = JSON.stringify(data, null, 2);
  const nPost = raa.post ? Object.keys(raa.post).length : 0;
  const nRegler = raa.regler ? Object.keys(raa.regler).length : 0;
  const tre = treEl(data, 'Registerpost og regler', 2);
  const foldKnapp = h('button', { type: 'button', class: 'lenkeknapp', 'data-fold': 'apne' }, 'Vis alt');
  foldKnapp.addEventListener('click', () => {
    const apne = foldKnapp.dataset.fold === 'apne';
    tre.querySelectorAll('.tre-knapp').forEach((b) => {
      b.setAttribute('aria-expanded', String(apne));
      document.getElementById(b.getAttribute('aria-controls')).hidden = !apne;
    });
    foldKnapp.dataset.fold = apne ? 'lukk' : 'apne';
    foldKnapp.textContent = apne ? 'Legg sammen alt' : 'Vis alt';
  });
  tre.addEventListener('click', (e) => {
    const b = e.target.closest('.tre-knapp');
    if (!b) return;
    const apen = b.getAttribute('aria-expanded') === 'true';
    b.setAttribute('aria-expanded', String(!apen));
    document.getElementById(b.getAttribute('aria-controls')).hidden = apen;
  });
  const lastNed = () => {
    const blob = new Blob([json + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `${d.tjeneste.id}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    meld(`Lastet ned ${d.tjeneste.id}.json.`);
  };
  const kildeTekst = { tjenesteregisteret: 'tjenesteregisteret', 'pakke-API': 'pakke-API-et', ingen: 'ingen kilde' }[raa.kilde] || raa.kilde;
  return h('section', { class: 'alle-data', 'aria-labelledby': 'ad-t' },
    h('div', { class: 'ad-hode' },
      h('div', { class: 'ad-tittelrad' }, h('h3', { id: 'ad-t' }, 'Alle data'), h('span', { class: 'tall' }, `${pl(nPost, 'felt', 'felt')} fra ${kildeTekst} · ${pl(nRegler, 'subjekt', 'subjekter')} i reglene`)),
      h('p', { class: 'ad-tekst' }, 'Hele posten og reglene slik de står i kilden, uten bearbeiding. Språkfelt har alle språk.'),
      h('div', { class: 'ad-knapper' },
        h('button', { type: 'button', class: 'knapp sekundar liten', onclick: (e) => kopier(json, e.currentTarget, 'JSON kopiert til utklippstavlen') }, h('span', { class: 'ikon-boks', html: ikon.kopier, 'aria-hidden': 'true' }), 'Kopier som JSON'),
        h('button', { type: 'button', class: 'knapp sekundar liten', onclick: lastNed }, h('span', { class: 'ikon-boks', html: ikon.last, 'aria-hidden': 'true' }), 'Last ned JSON'),
        foldKnapp)),
    h('div', { class: 'ad-tre' }, tre));
}

/* ---------- rapporter (rapport.js lastes første gang en rapport åpnes) ---------- */
/** Knappen «Skriv ut og last ned» på tilgangspakke-, tjeneste-, rolle- og eiersidene (klikket håndteres i initHandlinger). */
const rapportKnapp = (type, id) => `<button type="button" class="kart-lenke rapport-knapp" id="rapport-knapp" data-rapport="${esc(type)}" data-rapport-id="${esc(id)}" aria-haspopup="dialog">${ikon.skriv}<span>Skriv ut og last ned</span></button>`;
let rapportMod = null;
function lastRapport() {
  if (!rapportMod) { rapportMod = import('./rapport.js'); rapportMod.catch(() => { rapportMod = null; }); }
  return rapportMod;
}
/** Det rapportene trenger fra Navigatøren: handlingsnavn, Altinn 2 på eller av, områdenavn, «Data hentet …» og kildene. */
function rapportKontekst() {
  return { hl: hlNavn, a2: visA2(), omradeNavn: (id) => tilstand.omradeNavn[id] || id || '', hentet: hentetTekst(tilstand.meta && tilstand.meta.hentet),
    utvalg: filterTekst().replace(/^./, (c) => c.toUpperCase()), kilder: (tilstand.meta && tilstand.meta.kilder) || [] };
}
/** Bygger rapportmodellen for et objekt i listevisningen (pakke, tjeneste, rolle, eier eller fullmaktsområde), eller null. */
async function rapportModell(R, type, id) {
  const x = rapportKontekst();
  if (type === 'pakke') return R.modellPakke(await api('pakke/' + encodeURIComponent(id)), x);
  if (type === 'tjeneste') return R.modellTjeneste(await hentTjeneste(id), x);
  if (type === 'rolle') return R.modellRolle(await api('rolle/' + encodeURIComponent(id)), x);
  if (type === 'eier') return R.modellEier(await api('eier/' + encodeURIComponent(id)), x);
  if (type === 'omrade') {
    const o = (tilstand.omrader || []).find((y) => y.id === id);
    return o ? R.modellOmrade(o, x) : null;
  }
  return null;
}
async function apneRapportFor(knapp) {
  knapp.setAttribute('aria-busy', 'true');
  try {
    const R = await lastRapport();
    const m = await rapportModell(R, knapp.dataset.rapport, knapp.dataset.rapportId);
    if (m) R.apneRapport(m);
  } catch (f) {
    meld('Kunne ikke lage rapporten. ' + (f && f.message ? f.message : ''));
  } finally { knapp.removeAttribute('aria-busy'); }
}
/** Rapport fra Datakart: for det valgte objektet når det er en pakke, tjeneste, rolle, eier eller et fullmaktsområde, ellers for utsnittet;
 *  i begge tilfeller med PNG og SVG av kartet (eller av grafen i «Velg klynge» når den er åpen). */
async function apneKartRapport(knapp) {
  if (!kart.inst) return;
  knapp.setAttribute('aria-busy', 'true');
  try {
    const R = await lastRapport();
    const v = kart.inst.valgt();
    const rot = $('#kart-rot');
    const tekstAv = (sel) => ((rot.querySelector(sel) || {}).textContent || '').trim();
    let m = v ? await rapportModell(R, v.type, v.id) : null;
    if (!m) {
      const vis = [...rot.querySelectorAll('.kart-vis .kart-bryter[aria-pressed="true"]')].map((b) => b.textContent.trim()).join(', ');
      m = R.modellKart({ id: v ? v.type + '-' + v.id : 'utsnitt', tittel: tekstAv('.kart-sti-valgt') ? 'Datakart: ' + tekstAv('.kart-sti-valgt') : 'Datakart', valgt: tekstAv('.kart-sti-valgt'), status: tekstAv('.kart-status'), vis }, rapportKontekst());
    }
    const graf = () => rot.querySelector('.kart-kl .kart-panel-innhold > div');
    R.apneRapport(m, {
      bilde: () => graf() || rot.querySelector('.kart-flate'),
      utelat: '.kart-skuff, .kart-tip, .kart-lp, .kart-oy-tip',
      bildeNavn: 'Datakart – ' + (tekstAv('.kart-sti-valgt') || 'utsnitt'),
      bildeEtikett: graf() ? 'Bilde av grafen' : 'Bilde av kartet',
    });
  } catch (f) {
    meld('Kunne ikke lage rapporten. ' + (f && f.message ? f.message : ''));
  } finally { knapp.removeAttribute('aria-busy'); }
}

/** #/omrade/{id}: fullmaktsområdet med pakkene (med innstillingene), og lenke til datakartet. */
async function visOmrade(rute) {
  const o = tilstand.omrader.find((x) => x.id === rute.id);
  if (!o) {
    const f = new Error('Fullmaktsområdet finnes ikke, eller er skjult med innstillingene dine.');
    f.status = 404;
    throw f;
  }
  tilstand.apne.add(o.id);
  tegnOmrader(null);
  const nTj = o.pakker.reduce((n, p) => n + p.antallTjenester, 0);
  $('#innhold').innerHTML = `<div class="inn">
<p class="etikett"><span>Fullmaktsområde · ${esc(gruppeNavn(o.gruppetype))} · ${esc(o.gruppe)}</span></p>
<h1 class="h1" tabindex="-1">${esc(o.navn)}</h1>
<p class="til-kart">${kartLenke('omrade', o.id)}${rapportKnapp('omrade', o.id)}</p>
${fakta([[o.pakker.length, o.pakker.length === 1 ? 'Tilgangspakke' : 'Tilgangspakker'], [nTj, 'Tjenester i pakkene (med gjentak)']])}
<section class="kort" aria-labelledby="op-t"><div class="kort-hode"><h2 id="op-t">Tilgangspakker</h2><span class="sum">${pl(o.pakker.length, 'pakke', 'pakker')}</span></div>
${o.pakker.length ? `<ul class="radliste">${o.pakker.map((p) => `<li><a class="rad" href="${lenke('pakke', p.id)}"><span class="rad-tekst"><span class="rad-tittel">${esc(p.navn)}</span><span class="rad-under">${pl(p.antallTjenester, 'tjeneste', 'tjenester')}</span></span></a></li>`).join('')}</ul>` : `<p class="mer">Ingen pakker med innstillingene du har valgt. ${esc(tipsFiltre())}</p>`}
</section></div>`;
  $('#hoyre').innerHTML = '';
  tegnSmuler([{ tekst: 'Fullmaktsområder' }, { tekst: o.navn }]);
}

async function visTjeneste(rute, nr) {
  const d = await hentTjeneste(rute.id);
  if (nr !== tilstand.teller) return;
  const t = d.tjeneste;
  const handlinger = new Set([...d.gisAv.pakker, ...d.gisAv.roller].flatMap((x) => x.handlinger));
  $('#innhold').innerHTML = `<div class="inn">
<p class="etikett"><span>Tjeneste${d.eier ? ' · ' + esc(d.eier.navn) : ''}</span></p>
<h1 class="h1" tabindex="-1">${esc(t.tittel)}${a2Merke(t.altinn2)}${enkMerke(t.enkeltvis)}</h1>
${t.beskrivelse ? `<p class="ingress">${esc(t.beskrivelse)}</p>` : ''}
<p class="til-kart">${kartLenke('tjeneste', t.id)}${rapportKnapp('tjeneste', t.id)}</p>
${fakta([[d.gisAv.pakker.length, 'Tilgangspakker'], [d.gisAv.roller.length, 'Roller med direkte tilgang'], [handlinger.size, 'Ulike handlinger'], [t.enkeltvis ? 'Ja' : 'Nei', 'Kan delegeres enkeltvis', true, t.enkeltvis ? '#/enkelttilganger' : null]])}
<section class="kort" aria-labelledby="gp-t"><div class="kort-hode"><h2 id="gp-t">Gis av tilgangspakker</h2><span class="sum">${pl(d.gisAv.pakker.length, 'pakke', 'pakker')}</span>${forklaring}</div>
${d.gisAv.pakker.length ? `<ul class="radliste">${d.gisAv.pakker.map((p) => `<li><a class="rad" href="${lenke('pakke', p.id, t.id)}"><span class="rad-tekst"><span class="rad-tittel">${esc(p.navn)}</span><span class="rad-under">${esc(tilstand.omradeNavn[p.omrade] || p.omrade)}</span></span><span class="handlinger">${hlBrikker(p.handlinger)}</span></a></li>`).join('')}</ul>` : `<p class="mer">Ingen tilgangspakker gir denne tjenesten med innstillingene du har valgt.</p>`}
</section>
${d.gisAv.roller.length ? `<section class="kort" aria-labelledby="gr-t"><div class="kort-hode"><h2 id="gr-t">Roller med direkte tilgang</h2><span class="sum">${pl(d.gisAv.roller.length, 'rolle', 'roller')}</span></div>
<ul class="radliste">${d.gisAv.roller.map((r) => `<li><a class="rad" href="${lenke('rolle', r.id)}"><span class="rad-tekst"><span class="rad-tittel">${esc(r.navn)}${a2Merke(r.altinn2)}</span><span class="rad-under">${esc(r.kilde)}</span></span><span class="handlinger">${hlBrikker(r.handlinger)}</span></a></li>`).join('')}</ul></section>` : ''}
</div>`;
  $('#hoyre').replaceChildren(tjenestePanel(d, { utenTittel: true }));
  tegnSmuler([d.eier ? { tekst: d.eier.navn, href: lenke('eier', d.eier.id) } : { tekst: 'Tjenester' }, { tekst: t.tittel }]);
}

async function visRolle(rute, nr) {
  const d = await api('rolle/' + encodeURIComponent(rute.id));
  if (nr !== tilstand.teller) return;
  const r = d.rolle;
  const { rader, rest } = begrens(d.direkteTilganger);
  $('#innhold').innerHTML = `<div class="inn">
<p class="etikett"><span>Rolle · ${esc(r.kilde || 'Ukjent kilde')}</span></p>
<h1 class="h1" tabindex="-1">${esc(r.navn)}${a2Merke(r.altinn2)}</h1>
<p class="ingress">${esc(r.beskrivelse || 'Ingen beskrivelse i kilden.')}</p>
<p class="til-kart">${kartLenke('rolle', r.id)}${rapportKnapp('rolle', r.id)}</p>
${fakta([[d.antall.pakker, 'Tilgangspakker'], [d.antall.direkteTilganger, 'Direkte tilganger'], [r.kilde || 'Ukjent', 'Kilde', true]])}
<section class="kort" aria-labelledby="rp-t"><div class="kort-hode"><h2 id="rp-t">Gir tilgangspakker</h2><span class="sum">${pl(d.pakker.length, 'pakke', 'pakker')}</span></div>
${d.pakker.length ? `<ul class="radliste">${d.pakker.map((p) => `<li><a class="rad" href="${lenke('pakke', p.id)}"><span class="rad-tekst"><span class="rad-tittel">${esc(p.navn)}</span><span class="rad-under">${esc(tilstand.omradeNavn[p.omrade] || p.omrade)}</span></span></a></li>`).join('')}</ul>` : `<p class="mer">Rollen gir ingen tilgangspakker med innstillingene du har valgt.</p>`}
</section>
<section class="kort" aria-labelledby="rd-t"><div class="kort-hode"><h2 id="rd-t">Direkte tilganger</h2><span class="sum">${pl(d.antall.direkteTilganger, 'tjeneste', 'tjenester')}</span>${forklaring}</div>
${rader.length ? `<ul class="radliste">${rader.map((t) => `<li><a class="rad" href="${lenke('tjeneste', t.tjeneste.id)}"><span class="rad-tekst"><span class="rad-tittel">${esc(t.tjeneste.tittel)}</span><span class="rad-under">${esc(t.tjeneste.eier || 'Ukjent eier')}${enkMerke(t.tjeneste.enkeltvis)}</span></span><span class="handlinger">${hlBrikker(t.handlinger)}</span></a></li>`).join('')}</ul>${visFlere(rest, d.direkteTilganger.length)}${d.antall.direkteTilganger > d.antall.vist ? `<p class="mer">Viser de første ${fmt(d.antall.vist)} av ${fmt(d.antall.direkteTilganger)}.</p>` : ''}`
    : `<p class="mer">Rollen gir ingen tjenester direkte med innstillingene du har valgt${esc(versjonParentes())}.</p>`}
</section></div>`;
  $('#hoyre').innerHTML = `<div class="inn"><p class="etikett"><span>Om rollen</span></p><div class="panel">
<p class="panel-tittel panel-tittel-liten">${esc(r.navn)}</p><div class="panel-id mono">${esc(r.urn || r.id)}</div>
<dl class="egenskaper"><div class="felt-rad"><dt>Kilde</dt><dd>${esc(r.kilde || 'Ukjent')}</dd></div>
${visA2() ? `<div class="felt-rad"><dt>Altinn-versjon</dt><dd>${r.altinn2 ? 'Altinn 2' : 'Altinn 3'}</dd></div>` : ''}</dl></div></div>`;
  tegnSmuler([{ tekst: 'Roller' }, { tekst: r.navn }]);
}

async function visEier(rute, nr) {
  const d = await api('eier/' + encodeURIComponent(rute.id));
  if (nr !== tilstand.teller) return;
  const e = d.eier;
  const { rader, rest } = begrens(d.tjenester);
  // Tellere av skjulte tjenester finnes bare når Altinn 2 er slått på.
  const medSkjulte = visA2() && d.antall.skjulte !== undefined;
  const skjulte = medSkjulte ? d.antall.skjulte : 0;
  $('#innhold').innerHTML = `<div class="inn">
<p class="etikett"><span>Tjenesteeier</span></p>
<h1 class="h1" tabindex="-1">${esc(e.navn)}</h1>
${e.orgnr ? `<p class="ingress">Organisasjonsnummer <span class="mono">${esc(e.orgnr)}</span></p>` : ''}
<p class="til-kart">${kartLenke('eier', e.id)}${rapportKnapp('eier', e.id)}</p>
${fakta([...(medSkjulte ? [[d.antall.tjenester, 'Tjenester vist'], [e.antallTjenester, 'Tjenester i alt'], [skjulte, 'Skjult av innstillingene']] : [[d.antall.tjenester, 'Tjenester']]),
    [d.tjenester.filter((t) => t.enkeltvis).length, 'Kan delegeres enkeltvis', false, '#/enkelttilganger?eier=' + encodeURIComponent(e.id)]])}
<section class="kort" aria-labelledby="et-t"><div class="kort-hode"><h2 id="et-t">Tjenester</h2><span class="sum">${pl(d.antall.tjenester, 'tjeneste', 'tjenester')}${skjulte ? ` · ${fmt(skjulte)} skjult` : ''}</span></div>
${rader.length ? `<ul class="radliste">${rader.map((t) => `<li><a class="rad" href="${lenke('tjeneste', t.id)}"><span class="rad-tekst"><span class="rad-tittel">${esc(t.tittel)}${a2Merke(t.altinn2)}</span><span class="rad-under mono">${esc(t.id)}${enkMerke(t.enkeltvis)}</span></span><span class="rad-under">${t.antallPakker ? pl(t.antallPakker, 'pakke', 'pakker') : 'Ingen pakker'}</span></a></li>`).join('')}</ul>${visFlere(rest, d.tjenester.length)}`
    : `<p class="mer">Ingen tjenester med innstillingene du har valgt. ${esc(tipsFiltre())}</p>`}
</section></div>`;
  $('#hoyre').innerHTML = '';
  tegnSmuler([{ tekst: 'Tjenesteeiere' }, { tekst: e.navn }]);
}

async function visSok(rute, nr) {
  const q = rute.q.trim();
  if (q.length < 2) {
    $('#innhold').innerHTML = '<div class="inn"><h1 class="h1" tabindex="-1">Søk</h1><p class="ingress">Skriv minst to tegn.</p></div>';
    $('#hoyre').innerHTML = '';
    tegnSmuler([{ tekst: 'Søk' }]);
    return;
  }
  const treff = await api('sok', { ekstra: { q, grense: '200' } });
  if (nr !== tilstand.teller) return;
  const grupper = grupperTreff(treff);
  $('#innhold').innerHTML = `<div class="inn"><p class="etikett"><span>Søk · ${esc(filterTekst())}</span></p>
<h1 class="h1" tabindex="-1">«${esc(q)}»</h1>
<p class="ingress">${treff.length ? pl(treff.length, 'treff', 'treff') + (treff.length >= 200 ? ' (viser de 200 beste)' : '') : 'Ingen treff. Prøv et annet ord. ' + esc(tipsFiltre())}</p>
${grupper.map(([type, liste]) => `<section class="kort" aria-labelledby="s-${type}"><div class="kort-hode"><h2 id="s-${type}">${TYPENAVN[type]}</h2><span class="sum">${fmt(liste.length)}</span></div>
<ul class="radliste">${liste.map((x) => `<li><a class="rad" href="${treffLenke(x)}"><span class="rad-tekst"><span class="rad-tittel">${uthev(x.navn, q)}</span><span class="rad-under">${esc(x.undertekst)}${enkMerke(x.enkeltvis)}</span></span></a></li>`).join('')}</ul></section>`).join('')}
</div>`;
  $('#hoyre').innerHTML = '';
  tegnSmuler([{ tekst: 'Søk' }, { tekst: q }]);
}

/* ---------- #/enkelttilganger: tjenester som kan delegeres enkeltvis, per tjenesteeier ---------- */
const ENK_VIS = { 1: 'Kan delegeres enkeltvis', 0: 'Kan ikke delegeres enkeltvis', alle: 'Alle tjenester' };
/** Filteret står i adressen: #/enkelttilganger?q=…&eier=…&vis=1|0|alle (standard vis=1). */
function enkFilter(q) {
  const p = new URLSearchParams(q || '');
  const vis = ['1', '0', 'alle'].includes(p.get('vis')) ? p.get('vis') : '1';
  return { q: (p.get('q') || '').slice(0, 100), eier: p.get('eier') || '', vis };
}
function enkHash(f) {
  const p = new URLSearchParams();
  if (f.q) p.set('q', f.q);
  if (f.eier) p.set('eier', f.eier);
  if (f.vis !== '1') p.set('vis', f.vis);
  const qs = p.toString();
  return '#/enkelttilganger' + (qs ? '?' + qs : '');
}
const GF_KORT = (g) => (g && g.length ? g.map((k) => GJELDER_FOR[k] || k).join(', ') : 'Ikke oppgitt');
function enkListe(d, f) {
  const fold = (x) => String(x).toLowerCase().replace(/æ/g, 'a').replace(/ø/g, 'o').replace(/å/g, 'a');
  const nq = fold(f.q.trim());
  const sok = nq.length >= 2 ? nq : '';
  const passer = (t) => (f.vis === 'alle' || (f.vis === '1') === t.enkeltvis)
    && (!sok || fold(t.tittel).includes(sok) || fold(t.id).includes(sok));
  const grupper = d.eiere.filter((e) => !f.eier || e.id === f.eier)
    .map((e) => ({ e, tj: e.tjenester.filter(passer) })).filter((g) => g.tj.length);
  const n = grupper.reduce((s, g) => s + g.tj.length, 0);
  const apen = !!sok || !!f.eier || grupper.length <= 3;
  const rad = (t) => `<li><a class="rad" href="${lenke('tjeneste', t.id)}"><span class="rad-tekst"><span class="rad-tittel">${sok ? uthev(t.tittel, f.q.trim()) : esc(t.tittel)}${a2Merke(t.altinn2)}</span>
<span class="rad-under mono">${esc(t.id)}</span><span class="rad-under">Gjelder for: ${esc(GF_KORT(t.gjelderFor))}${t.synlig === false ? ' · merket som ikke synlig i tjenesteregisteret' : ''}</span></span>
<span class="enk-status">${t.enkeltvis ? '<span class="merkelapp enkeltvis">Enkeltvis</span>' : '<span class="merkelapp ikke-enkeltvis">Ikke enkeltvis</span>'}<span class="rad-under">${t.antallPakker ? pl(t.antallPakker, 'pakke', 'pakker') : 'Ingen pakker'}</span></span></a></li>`;
  const html = grupper.map((g) => `<details class="kort enk-gruppe"${apen ? ' open' : ''}><summary class="kort-hode"><h2>${esc(g.e.navn)}</h2><span class="sum">${pl(g.tj.length, 'tjeneste', 'tjenester')}</span></summary>
<ul class="radliste">${g.tj.map(rad).join('')}</ul>${g.e.id ? `<p class="mer"><a href="${lenke('eier', g.e.id)}">Alle tjenester fra ${esc(g.e.navn)}</a></p>` : ''}</details>`).join('');
  const status = n ? `${pl(n, 'tjeneste', 'tjenester')} hos ${pl(grupper.length, 'tjenesteeier', 'tjenesteeiere')}` : 'Ingen tjenester passer med filteret.';
  return { html: html || `<p class="mer">Ingen tjenester passer med filteret. Prøv et annet søk${f.eier ? ' eller alle tjenesteeiere' : ''}. ${esc(tipsFiltre())}</p>`, status, n };
}
async function visEnkelttilganger(rute, nr) {
  const d = await api('enkelttilganger', { ekstra: { enkeltvis: 'alle' } });
  if (nr !== tilstand.teller) return;
  const f = enkFilter(rute.q);
  if (f.eier && !d.eiere.some((e) => e.id === f.eier)) f.eier = '';
  const eiere = d.eiere.filter((e) => e.id);
  const forTekst = tilstand.for !== 'alle'
    ? ` «Gjelder for» følger feltet availableForType i tjenesteregisteret. Tjenester der feltet ikke er oppgitt, vises for både privatperson og virksomhet.` : '';
  $('#innhold').innerHTML = `<div class="inn">
<p class="etikett"><span>Enkelttilganger · ${esc(filterTekst())}</span></p>
<h1 class="h1" tabindex="-1">Enkelttilganger</h1>
<p class="ingress">En enkelttilgang er tilgang til én bestemt tjeneste, gitt enkeltvis i stedet for gjennom en hel tilgangspakke. Tjenester som tjenesteeieren har merket som delegerbare, kan velges og delegeres hver for seg. De kan i tillegg inngå i tilgangspakker.</p>
${fakta([[d.antall.enkeltvis, 'Kan delegeres enkeltvis'], [d.antall.ikkeEnkeltvis, 'Kan ikke delegeres enkeltvis'], [eiere.filter((e) => e.tjenester.some((t) => t.enkeltvis)).length, 'Tjenesteeiere med enkelttilganger']])}
<p class="varsel">${ikon.info}<span>Oversikten viser hva tjenesteeierne har registrert. Det er Altinn som bestemmer hva den enkelte faktisk får se og kan delegere, for eksempel ut fra egne roller og tilganger.${esc(forTekst)}</span></p>
<form class="enk-filter" role="search" aria-label="Filtrer enkelttilganger" data-enk-filter>
<div class="enk-felt"><label for="enk-q">Søk i tjenestene</label><input id="enk-q" class="felt" type="search" autocomplete="off" spellcheck="false" placeholder="Tittel eller id" value="${esc(f.q)}"></div>
<div class="enk-felt"><label for="enk-eier">Tjenesteeier</label><select id="enk-eier" class="felt"><option value="">Alle tjenesteeiere</option>${eiere.map((e) => `<option value="${esc(e.id)}"${e.id === f.eier ? ' selected' : ''}>${esc(e.navn)}</option>`).join('')}</select></div>
<div class="enk-felt"><label for="enk-vis">Vis</label><select id="enk-vis" class="felt">${Object.entries(ENK_VIS).map(([v, t]) => `<option value="${v}"${v === f.vis ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
</form>
<p class="enk-status-linje" id="enk-status" role="status" aria-live="polite"></p>
<div id="enk-liste"></div>
</div>`;
  const tegn = (kungjor) => {
    const r = enkListe(d, f);
    $('#enk-liste').innerHTML = r.html;
    $('#enk-status').textContent = r.status;
    if (kungjor) meld(r.status);
  };
  tegn(false);
  let t = 0;
  const oppdater = () => {
    f.q = $('#enk-q').value;
    f.eier = $('#enk-eier').value;
    f.vis = $('#enk-vis').value;
    try { history.replaceState(history.state, '', location.pathname + location.search + enkHash(f)); } catch (e) { /* ignorer */ }
    oppdaterBryter();
    tegn(true);
  };
  const skjema = $('[data-enk-filter]');
  skjema.addEventListener('submit', (e) => { e.preventDefault(); oppdater(); });
  skjema.addEventListener('change', oppdater);
  $('#enk-q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(oppdater, 150); });
  $('#hoyre').innerHTML = `<div class="inn"><p class="etikett"><span>Om enkelttilganger</span></p><div class="panel">
<p class="panel-tittel panel-tittel-liten">Hva er en enkelttilgang?</p>
<p>En tilgangspakke gir tilgang til mange tjenester på én gang. En enkelttilgang (enkeltrettighet) gir tilgang til én tjeneste, og kan velges enkeltvis når du gir noen fullmakt i Altinn.</p>
<p>Om en tjeneste kan delegeres enkeltvis, står i feltet <code class="mono">delegable</code> i tjenesteregisteret. Tjenesten kan likevel være med i tilgangspakker og gis av roller.</p>
<p>Altinn bestemmer hva hver enkelt får se og kan delegere. Navigatøren viser alle tjenestene, også dem du selv kanskje ikke har tilgang til.</p>
<p class="til-kart"><a class="kart-lenke" href="#/datakart?vis=stpei">${ikon.kart}<span>Marker enkelttilganger i datakart</span></a></p>
<p><a href="#/om/enkelttilganger">Mer om enkelttilganger og dataene</a></p></div></div>`;
  tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, { tekst: 'Enkelttilganger' }]);
}

/* ---------- #/datakart: nettverkskartet (kart.js lastes første gang) ---------- */
function lastKart() {
  if (!kart.mod) {
    const css = new Promise((ok) => {
      const l = h('link', { rel: 'stylesheet', href: 'assets/kart.css' });
      l.addEventListener('load', ok);
      l.addEventListener('error', ok);
      document.head.append(l);
    });
    kart.mod = Promise.all([import('./kart.js'), css]).then(([m]) => m);
    kart.mod.catch(() => { kart.mod = null; });
  }
  return kart.mod;
}
async function visDatakart(rute, nr) {
  // Kartfila med Altinn 2 hentes bare når Altinn 2 er slått på; «Gjelder for» filtreres i kartet.
  const nokkel = visA2() ? 'begge' : '3';
  const [mod, data] = await Promise.all([lastKart(), api('kart', { filtre: false, ekstra: nokkel === '3' ? {} : { versjon: 'begge' } })]);
  if (nr !== tilstand.teller) return;
  const tData = performance.now();
  const midt = $('#innhold');
  let ny = false;
  let q = rute.q;
  if (!kart.inst || kart.nokkel !== nokkel) {
    // Et valg som den forrige kartfila ikke kunne vise (f.eks. en delt lenke før Altinn 2 ble slått på), prøves på nytt i den nye.
    const vent = kart.inst && kart.inst.K.ventende;
    if (vent && rute.q === kart.inst.hash()) q = vent.hash;
    if (kart.inst) kart.inst.fjern();
    const rot = h('div', { class: 'kart', id: 'kart-rot' });
    kart.seksjon = h('div', { class: 'inn kart-side' },
      h('div', { class: 'kart-hode' },
        h('h1', { class: 'h1 kart-h1', tabindex: '-1' }, 'Datakart'),
        h('p', { class: 'kart-tidlig', role: 'note' }, h('strong', {}, 'Tidlig versjon.'), ' Datakart er under utvikling, og funksjonaliteten vil forbedres fortløpende.'),
        h('p', { class: 'kart-ingress' }, 'Velg en tilgangspakke, et søketreff eller en klynge, så tegnes det valgte: tjenestene på faste plasser etter tema, med lenker til pakker, tjenesteeiere og roller. Tilgangene er perler på lenkene. Alt står også i detaljskuffen, og visningen står i adressen.'),
        h('p', { class: 'kart-merknad', id: 'kart-merknad' }),
        h('p', { class: 'til-kart kart-rapport' }, h('button', { type: 'button', class: 'kart-lenke rapport-knapp', id: 'kart-rapport', 'aria-haspopup': 'dialog',
          onclick: (e) => apneKartRapport(e.currentTarget) }, ikonEl('skriv'), h('span', {}, 'Skriv ut og last ned (rapport, PNG, SVG)')))),
      rot);
    midt.replaceChildren(kart.seksjon);
    kart.inst = new mod.Datakart(rot, structuredClone(data), {
      for: tilstand.for, sokFelt, sokBoks: $('#kart-sok'), apneSok, lukkSok, meld, endret: oppdaterBryter,
    });
    kart.nokkel = nokkel;
    kart.filtre = tilstand.for;
    if (navigator.webdriver) window.__datakart = kart.inst; // bare for røyktesten (verktoy/test-datakart.js, Playwright)
    ny = true;
  } else if (!midt.contains(kart.seksjon)) {
    midt.replaceChildren(kart.seksjon);
  }
  $('#hoyre').innerHTML = '';
  // «Bare Altinn 2» gjelder listene; kartet er bygd rundt tilgangspakkene (Altinn 3) og viser da alt, med Altinn 2 i kantsonen.
  const merknad = $('#kart-merknad');
  if (merknad) {
    merknad.textContent = tilstand.versjon === '2' ? 'Innstillingen «Bare Altinn 2» gjelder listene. Kartet er bygd rundt tilgangspakkene og viser derfor alt, med Altinn 2 i en egen kantsone nederst.' : '';
    merknad.hidden = tilstand.versjon !== '2';
  }
  const f = tilstand.for;
  // Ved endret «Gjelder for» mens adressen er kartets egen, er kartets tilstand fasit: valget som filteret skjuler,
  // huskes i kartet og kommer tilbake når filteret tillater det igjen (adressen er da skrevet om uten valget).
  const egen = rute.q === kart.inst.hash();
  if (kart.filtre !== f) { kart.filtre = f; kart.inst.settFiltre({ for: tilstand.for }); if (!egen) kart.inst.settHash(q); } else kart.inst.settHash(q);
  if (ny) kart.inst.maaling.fraData = performance.now() - tData;
  tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, { tekst: 'Datakart' }]);
}

/* ---------- #/roller: Egne roller (roller.js) ---------- */
const roller = { mod: null };
function lastRoller() {
  if (!roller.mod) {
    const css = new Promise((ok, feil) => {
      if ($('link[data-roller]')) { ok(); return; }
      const l = h('link', { rel: 'stylesheet', href: 'assets/roller.css', 'data-roller': '1' });
      l.addEventListener('load', ok);
      l.addEventListener('error', () => { l.remove(); feil(new Error('Kunne ikke laste stilarket for Egne roller.')); });
      document.head.append(l);
    });
    roller.mod = Promise.all([import('./roller.js'), css]).then(([m]) => m);
    roller.mod.catch(() => { roller.mod = null; });
  }
  return roller.mod;
}
async function visRoller(rute, nr) {
  const mod = await lastRoller();
  if (nr !== tilstand.teller) return;
  $('#hoyre').innerHTML = '';
  tegnSmuler([]);
  await mod.vis(rute.deler, {
    h, api, tilstand, meld, hlNavn, kartHref, endreFilter, vis: () => vis({ filterEndring: true }),
    gyldig: () => nr === tilstand.teller, tittel: () => {},
  });
}

/* ---------- #/om: Om tjenesten og dataene ---------- */
const KILDETITLER = [
  [/accesspackages\/export/, 'Tilgangspakker og fullmaktsområder'],
  [/accesspackages\/package\//, 'Tjenester per tilgangspakke'],
  [/roles\/\{id\}\/packages/, 'Tilgangspakker per rolle'],
  [/meta\/info\/roles$/, 'Roller'],
  [/resourcelist/, 'Tjenesteregisterets ressursliste'],
  [/policy\/rules/, 'Policy-regler per tjeneste'],
];
const OM_DELER = [
  ['hva', 'Hva Navigatøren er'], ['enkelttilganger', 'Enkelttilganger'], ['kilder', 'Kilder'], ['behandling', 'Behandling'], ['datakart', 'Datakart'], ['mangler', 'Kjente mangler'],
  ['egne-roller', 'Egne roller'], ['personvern', 'Personvern'], ['oppdatering', 'Oppdatering'], ['teknisk', 'Teknisk'], ['lisenser', 'Lisenser'],
];
async function visOm(rute) {
  // Om-siden bruker tall for hele datasettet, uten filtre.
  // Altinn 2-tallene og -avsnittene kommer bare med når Altinn 2 er slått på.
  const [m, kartData] = await Promise.all([
    api('meta', { filtre: false, ekstra: visA2() ? { versjon: 'begge' } : {} }),
    api('kart', { filtre: false, ekstra: visA2() ? { versjon: 'begge' } : {} }).catch(() => null),
  ]);
  const kt = (kartData && kartData.tema) || {};
  const a = m.antall;
  const km = m.kjenteMangler || {};
  const kilder = (m.kildebeskrivelser && m.kildebeskrivelser.length ? m.kildebeskrivelser : (m.kilder || []).map((url) => ({ url, beskrivelse: '' })));
  const ukjente = km.rollekoderUtenTreff || [];
  const tall = [
    [a.omrader, 'Fullmaktsområder'], [a.pakker, 'Tilgangspakker'],
    visA2() ? [a.roller, `Roller (${fmt(a.altinn2Roller)} Altinn 2${ukjente.length ? `, ${fmt(ukjente.length)} ukjente koder` : ''})`]
      : [a.roller, `Roller${ukjente.length ? ` (${fmt(ukjente.length)} ukjente koder)` : ''}`],
    visA2() ? [a.tjenester, `Tjenester (${fmt(a.altinn2Tjenester)} Altinn 2)`] : [a.tjenester, 'Tjenester'],
    visA2() ? [a.enkelttilganger, `Enkelttilganger (${fmt(a.altinn2Enkelttilganger)} Altinn 2)`] : [a.enkelttilganger, 'Enkelttilganger'],
    [a.eiere, 'Tjenesteeiere'], [a.tilganger, 'Tilganger (tjeneste og handling)'],
  ];
  const seksjon = (id, nr, tittel, innhold) => `<section id="om-${id}" class="om-seksjon" aria-labelledby="h-${id}"><h2 id="h-${id}" tabindex="-1">${nr}. ${tittel}</h2>${innhold}</section>`;
  const kjede = ['Fullmaktsområde', 'Tilgangspakke', 'Tilgang', 'Tjeneste', 'Tjenesteeier'];
  const mangler = [
    km.tjenesterUtenRegler != null ? `${fmt(km.tjenesterUtenRegler)} av ${fmt(a.tjenester)} tjenester har ingen policy-regler i kildene. For dem vet vi ikke hvilke pakker og roller som gir hvilke handlinger.` : null,
    ukjente.length ? `${pl(ukjente.length, 'rollekode', 'rollekoder')} i reglene har ingen kjent rolle i rollelisten. De vises som roller med kilde «Ukjent»: ${ukjente.map((k) => `<code class="mono">${esc(k)}</code>`).join(', ')}.` : null,
    km.tjenesterUtenRegisterpost ? `${fmt(km.tjenesterUtenRegisterpost)} tjenester finnes bare i pakke-API-et og ikke i tjenesteregisterets ressursliste. For dem viser vi bare feltene pakke-API-et har.` : null,
    km.ukjentePakkerIRegler && km.ukjentePakkerIRegler.length ? `${pl(km.ukjentePakkerIRegler.length, 'pakke', 'pakker')} i reglene finnes ikke i pakkeeksporten: ${km.ukjentePakkerIRegler.map((k) => `<code class="mono">${esc(k)}</code>`).join(', ')}.` : null,
    km.tjenesterUtenEier ? `${fmt(km.tjenesterUtenEier)} tjenester mangler tjenesteeier.` : null,
    visA2() ? 'Altinn 2-tjenester som ikke er migrert til Altinn 3, finnes ikke i kildene og vises ikke.' : null,
    'Tilgangspakker per rolle er hentet med én variant. Svaret var likt for alle varianter vi har testet.',
  ].filter(Boolean);
  const nokler = [
    [NOKLER.tema, 'Valgt fargetema'],
    ...(visA2() ? [[NOKLER.versjon, 'Vis Altinn 2: av (3), sammen med resten (begge) eller bare Altinn 2 (2)']] : []), [NOKLER.for, 'Gjelder for: alle, privatperson (verdien person) eller virksomhet'],
    ['navigator-roller-nokkel', 'Egne roller: innloggingen i denne nettleseren (bare når du har logget inn)'],
    ['navigator-roller-maskert', 'Egne roller: din e-postadresse, maskert'], ['navigator-roller-sist', 'Egne roller: sist åpnede arbeidsområde'],
    [NOKLER.alleData, 'Vis alle data om tjenesten'], [NOKLER.bredde, 'Full sidebredde'],
    [NOKLER.kartBredde, 'Datakart: standard bredde (0) eller hele bredden (1)'], [NOKLER.figurBredde, 'Figuren på forsiden: standard bredde (0) eller hele bredden (1)'],
  ];
  const ruter = [
    ['/api/meta', 'Når dataene ble hentet, antall, kilder, kjente mangler, temaliste og tall for valgte filtre'],
    ['/api/omrader', 'Fullmaktsområder med tilgangspakker'],
    ['/api/pakke/{id}', 'Tilgangspakke med roller og tilganger'],
    ['/api/tjeneste/{id}', 'Tjeneste med alle felt, eier og hvem som gir den (med ?alle=1 også hele posten og reglene)'],
    ['/api/rolle/{id}', 'Rolle med pakker og direkte tilganger'],
    ['/api/eier/{id}', 'Tjenesteeier med tjenester'],
    ['/api/sok?q=…', 'Søk i pakker, tjenester, roller og eiere'],
    ['/api/enkelttilganger', 'Tjenestene gruppert per tjenesteeier, med om de kan delegeres enkeltvis (?q=…, ?eier=…, ?enkeltvis=1|0|alle)'],
    ['/api/kart', 'Plasseringer og koblinger for Datakart (tema, koordinater og temafelt, i kompakt koding)'],
    ['/api/konto, /api/arbeidsomrade/…, /api/delt', 'Egne roller: innlogging med e-post, arbeidsområder, roller, skreddersydde pakker, samlet tilgang og eksport (også POST, PUT og DELETE; se api/roller.php)'],
  ];
  const tittelFor = (url) => (KILDETITLER.find(([re]) => re.test(url)) || [null, 'Kilde'])[1];
  const behandling = [
    ['Sammenslåing', 'Pakkene kobles til fullmaktsområder, roller og tjenester. Handlingene per tjeneste (Les, Skriv, Signer …) kommer fra policy-reglene. Alle felt fra tjenesteregisteret tas med, med bokmålsverdien der feltet finnes på flere språk.'],
    ...(visA2() ? [
      ['Altinn 2-roller', 'Gjenkjennes på feltet provider i rollelisten. Dette er den offisielle merkingen i kilden.'],
      ['Altinn 2-tjenester', 'Dette er vår tolkning: tjenester av typen MigratedApp, tjenester med «migratedcorrespondence» i id-en, og tjenester med «migrert fra Altinn 2» i tittelen.'],
      ['Altinn 2-referanser', 'Referanser fra Altinn 2 i tjenesteregisteret (tjenestekode, utgavekode o.l.) og regler for Altinn 2-roller vises bare når Altinn 2 er slått på.'],
    ] : []),
    ['Enkelttilganger', 'En tjeneste kan delegeres enkeltvis når feltet delegable er sann i tjenesteregisteret. For tjenester som bare finnes i pakke-API-et, brukes det samme feltet derfra. Feltet visible (synlig) tas med og vises når en delegerbar tjeneste er merket som ikke synlig.'],
    ['Rollekoder i regler', 'Rollekodene i policy-reglene kobles mot rollelisten på kode eller eldre kode, uten å skille mellom store og små bokstaver. Koder uten treff tas med som roller med kilde «Ukjent».'],
    ['Alle virksomheter', 'Alle tilgangspakker for virksomheter vises for alle virksomheter, slik Altinn gjør. Altinn skiller bare mellom pakker for privatpersoner og for virksomheter, ikke mellom typer virksomheter.'],
    ['Gjelder for', 'Privatperson eller virksomhet kommer fra gruppen fullmaktsområdet tilhører i kilden (Organisasjon eller Person; Person vises som Privatperson). For enkelttilganger brukes feltet availableForType i tjenesteregisteret. Tjenester der feltet ikke er oppgitt, vises for begge.'],
  ];
  $('#innhold').innerHTML = `<div class="inn om">
<nav class="om-toc" aria-label="Innhold på siden"><p class="etikett"><span>Innhold</span></p>
<ol>${OM_DELER.map(([id, t], i) => `<li><a href="#/om/${id}"${rute.del === id ? ' aria-current="location"' : ''}><span class="nr">${i + 1}</span><span>${t}</span></a></li>`).join('')}</ol></nav>
<article class="om-tekst">
<p class="etikett"><span>Dokumentasjon</span></p>
<h1 class="h1" tabindex="-1">Om tjenesten og dataene</h1>
<p class="slagord">Skaper oversikt over virksomhetens Altinn-tilganger</p>
<p class="ingress">Navigatøren viser hvordan tilganger henger sammen, fra fullmaktsområdet en tilgangspakke hører til, og helt fram til tjenesten og tjenesteeieren. Her står hvor dataene kommer fra, hva vi gjør med dem, og hva de ikke dekker.</p>
<p class="om-dato">Data hentet ${esc(norskDato(m.hentet))} · generert ${esc(norskDato(m.generert, true))}</p>
<dl class="om-tall">${tall.map(([v, l]) => `<div><dt>${l}</dt><dd>${fmt(v)}</dd></div>`).join('')}</dl>
${seksjon('hva', 1, 'Hva Navigatøren er', `<p>Tilganger deles inn i tilgangspakker. En pakke hører til ett fullmaktsområde og gir handlinger (for eksempel Les eller Skriv) i en rekke tjenester. Hver tjeneste eies av en tjenesteeier. Navigatøren følger denne kjeden:</p>
<ol class="kjede" aria-label="Kjeden">${kjede.map((k, i) => `<li>${i ? ikon.hoyre : ''}<span>${k}</span></li>`).join('')}</ol>
<p>Kjeden kan leses begge veier. Fra en tilgangspakke ser du tjenestene den gir tilgang til. Fra en tjeneste ser du alle tilgangspakkene og rollene som gir tilgang til den («Gis også av»).</p>
<p>Tilgangsstyringen i Altinn kan også styre tilgang til eksterne tjenester, for eksempel fagsystemer og andre løsninger utenfor Altinn.</p>
<p>Navigatøren bruker åpne data fra Altinn, men er et privat initiativ uten tilknytning til Altinn eller Digitaliseringsdirektoratet.</p>
${visA2() ? `<h3 class="om-under">Altinn 2</h3><p>Du har slått på Altinn 2 under Innstillinger. Altinn 2 utfases: migrerte Altinn 2-tjenester og Altinn 2-roller er merket «Altinn 2», og tallene over tar dem med (${fmt(a.altinn2Tjenester)} tjenester og ${fmt(a.altinn2Roller)} roller). Slå det av med valget «Vis Altinn 2» i Innstillinger eller knappen «${esc(A2_CHIP[tilstand.versjon])}» i filterlinjen.</p>` : ''}`)}
${seksjon('enkelttilganger', 2, 'Enkelttilganger', `<p>En <strong>enkelttilgang</strong> (enkeltrettighet) er tilgang til én bestemt tjeneste, gitt enkeltvis i stedet for gjennom en hel tilgangspakke. Når du gir noen fullmakt i Altinn, kan du velge slike tjenester hver for seg. De samme tjenestene kan i tillegg være med i tilgangspakker og gis av roller.</p>
<p>Om en tjeneste kan delegeres enkeltvis, bestemmer tjenesteeieren (feltet <code class="mono kodeord">delegable</code> i tjenesteregisteret). ${fmt(a.enkelttilganger)} av ${fmt(a.tjenester)} tjenester kan delegeres enkeltvis, og ${fmt(a.tjenester - a.enkelttilganger)} kan ikke det. Listen <a href="#/enkelttilganger">Enkelttilganger</a> viser dem gruppert per tjenesteeier, med søk og filter. På hver tjeneste står det «Kan delegeres enkeltvis» eller ikke, og i Datakart kan du slå på «Enkelttilganger» i Vis for å markere dem.</p>
<p><strong>Altinn bestemmer hva den enkelte faktisk får.</strong> Navigatøren viser hva som er registrert, for alle tjenester og pakker, også dem du selv ikke har tilgang til. Hva du kan se og delegere i Altinn, avhenger av dine egne roller og tilganger og av reglene til tjenesteeieren.</p>`)}
${seksjon('kilder', 3, 'Kilder', `<p>Alt hentes fra Altinns åpne API-er under <code class="mono">https://platform.altinn.no</code>. Dataene ble hentet ${esc(norskDato(m.hentet))}.</p>
<div class="om-kilder">${kilder.map((k) => `<div><div class="om-kilde-tittel">${esc(tittelFor(k.url))}</div><code class="mono om-url">${esc(k.url)}</code>${k.beskrivelse ? `<div class="om-kilde-tekst">${esc(k.beskrivelse)}</div>` : ''}</div>`).join('')}</div>`)}
${seksjon('behandling', 4, 'Behandling', `<p>Skriptet <code class="mono kodeord">verktoy/bygg-data.py</code> slår sammen kildene til flate JSON-filer i <code class="mono kodeord">data/</code>.</p>
<dl class="om-dl">${behandling.map(([t, x]) => `<div><dt>${t}</dt><dd>${x}</dd></div>`).join('')}</dl>`)}
${seksjon('datakart', 5, 'Datakart', `<p>Datakart (<a href="#/datakart">åpne kartet</a>) viser de samme dataene som et nettverk. Kartet starter tomt. Når du velger en tilgangspakke, en tjeneste, en tjenesteeier, en rolle, et fullmaktsområde eller et søk, tegnes bare det som hører til valget. Bryteren «Utforsk | Datakart | Roller» øverst bytter visning; Utforsk og Datakart beholder det du har valgt.</p>
<dl class="om-dl">
<div><dt>Faste plasser</dt><dd>Hver tjeneste har en fast plass i kartet, så kartet flytter seg aldri: det er lenkene og markeringene som endres. Plassene regnes ut én gang av byggeskriptet (<code class="mono kodeord">verktoy/kartlayout.py</code>), og de er de samme uansett hva du velger.</dd></div>
<div><dt>Tema</dt><dd>Tema er <strong>vår egen inndeling</strong>, ikke Altinns. En tjeneste får temaet til fullmaktsområdet der den har flest tilgangspakker. Områdene for regnskapsfører, revisor, forretningsfører og konkursbo speiler andre områder og teller bare når tjenesten ikke har andre pakker. Ved likt vinner området med den mest spesifikke pakken.${kt.antall ? ` ${fmt(kt.pakke)} tjenester får tema fra pakkene sine. ${fmt(kt.tekst)} tjenester uten pakke får tema fra en enkel ordmatch av tittel, beskrivelse og nøkkelord mot områdenes navn og pakkenavn, og ${fmt(kt.uten)} står i «Uten tema». Kartet har ${fmt(kt.antall)} temafelt.` : ''} Like temaer (som deler pakker og tjenesteeiere) ligger inntil hverandre.</dd></div>
<div><dt>Noder og lenker</dt><dd>Tjenester er prikker. Tilgangspakker er ruter, tjenesteeiere er sirkler, og roller er sekskanter. De plasseres i tyngdepunktet av tjenestene sine. En lenke fra en pakke eller rolle til en tjeneste er tykkere jo flere handlinger den gir. Rolle til tjeneste (regel uten pakke) er stiplet.</dd></div>
<div><dt>Perler</dt><dd>En tilgang er én handling på én tjeneste. Den vises som en perle midt på lenken fra pakken eller rollen til tjenesten. Klikk på perlen for å velge tilgangen og se alle pakker og roller som gir den samme tilgangen.</dd></div>
<div><dt>Bobler</dt><dd>Kommer det over 80 tjenester fra én kilde (for eksempel en stor tjenesteeier eller rollen Daglig leder), samles de i bobler med antall per tema. Klikk på en boble for å folde den ut, og på minusknappen for å ta tjenestene bort igjen. Plussknappen ved en node henter flere tjenester til kartet, og tallet ved den sier hvor mange. I detaljskuffen blar et klikk på et tema til det temaet; pluss ved raden folder ut flere samtidig. Lupen i verktøylinjen zoomer til det valgte.</dd></div>
<div><dt>Uten mus</dt><dd>Alle noder, lenker og perler kan nås med Tab og velges med Enter. Detaljskuffen til høyre lister alt som er tegnet, med lenker videre, så kartet kan brukes som en liste. Statuslinjen over kartet sier hva som er tegnet.</dd></div>
<div><dt>Enkelttilganger</dt><dd>Slår du på «Enkelttilganger» i Vis, får tjenester som kan delegeres enkeltvis en ring rundt prikken, og skuffen viser hvor mange av de tegnede tjenestene det gjelder. Plassene i kartet endres ikke.</dd></div>
<div><dt>Innstillinger</dt><dd>«Gjelder for» gjelder også i kartet: pakker som er filtrert bort, tegnes ikke.${visA2() ? ' Altinn 2 følger valget «Vis Altinn 2» og ligger i en egen kantsone under kartet. Med «Bare Altinn 2» viser kartet likevel alt, fordi det er bygd rundt tilgangspakkene.' : ''} Synlige typer, zoom og utvidelser står i adressen, så en lenke til kartet viser det samme for den du deler den med.</dd></div>
</dl>`)}
${seksjon('mangler', 6, 'Kjente mangler', `<ul class="om-mangler">${mangler.map((x) => `<li>${ikon.info}<span>${x}</span></li>`).join('')}</ul>`)}
${seksjon('egne-roller', 7, 'Egne roller', `<p><a href="#/roller">Egne roller</a> lar en virksomhet bygge egne roller og skreddersydde tilgangspakker for en type ansatt sitt tjenestelige behov, for eksempel Personalleder og Skoleleder. En rolle er et utvalg av Altinns tilgangspakker, Altinn-roller, skreddersydde pakker og enkelttilganger (tjenester valgt enkeltvis). Rollen er ikke en teknisk rolle i Altinn, men en liste for den enkelte bruker, som for eksempel kan benyttes ved oppsett av integrasjoner eller manuell tilgangsstyring. Ingen tilganger gis eller endres i Altinn.</p>
<p>Skreddersydde tilgangspakker finnes ikke i Altinn i dag. En skreddersydd pakke lages én gang for arbeidsområdet og kan søkes opp og legges til i alle roller; endres den, gjelder det alle roller som bruker den. Tilgangene i en skreddersydd pakke hentes fra Altinns tilgangspakker eller velges som enkelttilganger. Altinn-roller kan ikke velges som kilde, fordi de er utfaset før Navigatøren kommer i drift; eldre pakker med tilganger fra Altinn-roller vises merket «Altinn-rolle (utfases)», og tilgangene kan fjernes eller byttes ut. Den kan aldri gi mer enn Altinn-kilden den henter fra, og en enkelttilgang kan bare velges for tjenester som kan delegeres enkeltvis, med handlingene Altinn gir for tjenesten. Roller arver ikke fra hverandre. «Samlet tilgang» viser alt en rolle gir, med kilde og overlapp, og kan eksporteres til PDF, Word, CSV, JSON (for integrasjonsoppsett) og ArchiMate (for arkitekturverktøy).</p>
<dl class="om-dl">
<div><dt>Innlogging</dt><dd>Ingen passord. Du skriver e-postadressen din og får en engangslenke som virker i 30 minutter. Innloggingen lagres i nettleseren (nøkkelen <code class="mono kodeord">navigator-roller-nokkel</code>) til du logger ut.</dd></div>
<div><dt>Deling</dt><dd>Et arbeidsområde har en delingslenke som bare gir lesetilgang. Endringer krever at du er redaktør og logger inn med din egen e-post. Eieren inviterer redaktører.</dd></div>
<div><dt>Endringslogg</dt><dd>Hver endring føres med tidspunkt og maskert e-postadresse (for eksempel k***@kommune.no), og vises bare for redaktører. Loggen beholdes i 12 måneder.</dd></div>
<div><dt>Lagringstid</dt><dd>Arbeidsområdet lagres som en fil på serveren så lenge det er i bruk. Er det ikke åpnet på 24 måneder, varsles redaktørene, og det slettes 30 dager etter. Innloggingslenker slettes etter 24 timer, invitasjoner virker i 7 dager.</dd></div>
</dl>`)}
${seksjon('personvern', 8, 'Personvern', `<p>Utforsk og Datakart bruker kun offentlige metadata om tilganger og tjenester, inneholder ingen personopplysninger og krever ingen innlogging. Unntaket er <a href="#/om/egne-roller">Egne roller</a>: der lagres e-postadressen til hver redaktør i en egen kontofil på serveren. Den brukes bare til innloggingslenker og invitasjoner, vises ikke for andre (redaktører ser den maskert), og slettes når du velger «Fjern min e-postadresse». Skriv ikke personnavn eller andre personopplysninger i roller og pakker. Innstillingene dine lagres bare i nettleseren (localStorage), under disse nøklene. Skriftene lastes fra Google Fonts, som dermed ser IP-adressen til nettleseren din.</p>
<table class="tabell om-tabell"><caption class="skjult">Lagrede innstillinger</caption><thead><tr><th scope="col">Nøkkel</th><th scope="col">Innstilling</th></tr></thead>
<tbody>${nokler.map(([k, x]) => `<tr><td class="mono">${k}</td><td>${x}</td></tr>`).join('')}</tbody></table>`)}
${seksjon('oppdatering', 9, 'Oppdatering', `<p>Dataene hentes på nytt ved å kjøre byggeskriptet, som skriver nye filer til <code class="mono kodeord">data/</code>:</p>
<pre class="kommando mono">python3 verktoy/bygg-data.py</pre>
<p>Fra lagrede filer i stedet for direkte fra kilden:</p>
<pre class="kommando mono">python3 verktoy/bygg-data.py --fra-mappe &lt;mappe&gt; --altinn-data &lt;fil&gt;</pre>
<p>API-et henter aldri noe fra kilden selv. Det leser bare de ferdige filene.</p>`)}
${seksjon('teknisk', 10, 'Teknisk', `<p>Løsningen kjører på LAP (Linux, Apache og PHP) uten database: dataene ligger i flate JSON-filer, og et lite PHP-API svarer på disse rutene (GET, unntatt Egne roller):</p>
<ul class="om-ruter">${ruter.map(([p, x]) => `<li><code class="mono">${esc(p)}</code><span>${esc(x)}</span></li>`).join('')}</ul>
<p>Alle ruter tar parametrene ${visA2() ? '<code class="mono kodeord">versjon=3|2|begge</code> (Altinn 2 tas bare med når det bes om), ' : ''}<code class="mono kodeord">for=person|virksomhet</code> (person er privatperson). Lister med tjenester tar også <code class="mono kodeord">enkeltvis=1</code> for bare tjenester som kan delegeres enkeltvis. Hver tjeneste har feltet <code class="mono kodeord">enkeltvis</code>.</p>`)}
${seksjon('lisenser', 11, 'Lisenser', '<p>Skriftene Fraunces, Source Sans 3 og Source Code Pro er under SIL Open Font License.</p>')}
<p class="om-tilbake"><a href="#/">${ikon.tilbake}Tilbake til Navigatøren</a></p>
</article></div>`;
  $('#hoyre').innerHTML = '';
  tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, { tekst: 'Om tjenesten og dataene' }]);
}

/* ---------- hovedtegning ---------- */
async function vis({ filterEndring = false } = {}) {
  const nr = ++tilstand.teller;
  const rute = lesRute();
  const forrige = tilstand.forrige;
  const sammePakke = forrige && forrige.type === 'pakke' && rute.type === 'pakke' && forrige.id === rute.id;
  const sammeOm = forrige && forrige.type === 'om' && rute.type === 'om';
  const sammeKart = forrige && forrige.type === 'datakart' && rute.type === 'datakart';
  if (!sammePakke && !filterEndring) tilstand.visAlle = false;
  document.body.classList.toggle('om-modus', rute.type === 'om');
  document.body.classList.toggle('kart-modus', rute.type === 'datakart');
  document.body.classList.toggle('roller-modus', rute.type === 'roller');
  document.body.classList.toggle('forside-modus', rute.type === 'start');
  // Ved filterendring på forsiden blir feltet stående til forsiden tegnes på nytt (visStart flytter det selv).
  if (!(rute.type === 'start' && filterEndring)) sokTilTopp();
  if (rute.type !== 'roller') { const k = $('#roller-konto'); if (k) k.hidden = true; }
  settPlassholder(rute.type);
  if (rute.type !== 'datakart' && $('#kart-sok').childNodes.length) { lukkSok(); }
  oppdaterBryter();
  tegnFiltre();
  const midt = $('#innhold');
  try {
    const [meta, omr] = await Promise.all([api('meta'), api('omrader')]);
    if (nr !== tilstand.teller) return;
    tilstand.meta = meta;
    tilstand.omrader = omr;
    for (const o of omr) {
      tilstand.omradeNavn[o.id] = o.navn;
      for (const p of o.pakker) tilstand.pakkeOmrade[p.id] = o.id;
    }
    if (tilstand.forsteVisning && rute.type !== 'pakke' && omr[0]) tilstand.apne.add(omr[0].id);
    if (rute.type === 'pakke' && tilstand.pakkeOmrade[rute.id] && !sammePakke) tilstand.apne.add(tilstand.pakkeOmrade[rute.id]);
    tegnNokkeltall();
    tegnOmrader(rute.type === 'pakke' ? rute.id : null);
    $('#bunn-data').innerHTML = `<span>${esc(hentetTekst(tilstand.meta.hentet))}</span> <a href="#/om">Om tjenesten og dataene</a>`;
  } catch (f) {
    sokTilTopp();
    midt.innerHTML = feilBoks(f, true);
    midt.removeAttribute('aria-busy');
    $('#omrader-innhold').innerHTML = '';
    return;
  }
  // På smale skjermer står områdelisten øverst (samme rekkefølge som for tastaturet), lukket ved hver navigasjon.
  if (!filterEndring && matchMedia('(max-width: 900px)').matches) {
    $('#omrader-bryter').setAttribute('aria-expanded', 'false');
  }
  if (!sammePakke && !filterEndring && !sammeOm && !sammeKart && !(rute.type === 'datakart' && kart.inst && kart.nokkel === (visA2() ? 'begge' : '3'))) {
    midt.innerHTML = skjelett(3);
    $('#hoyre').innerHTML = '';
  }
  midt.setAttribute('aria-busy', 'true');
  try {
    if (rute.type === 'pakke') await visPakke(rute, nr);
    else if (rute.type === 'tjeneste') await visTjeneste(rute, nr);
    else if (rute.type === 'rolle') await visRolle(rute, nr);
    else if (rute.type === 'eier') await visEier(rute, nr);
    else if (rute.type === 'sok') await visSok(rute, nr);
    else if (rute.type === 'om') await visOm(rute, nr);
    else if (rute.type === 'datakart') await visDatakart(rute, nr);
    else if (rute.type === 'omrade') await visOmrade(rute, nr);
    else if (rute.type === 'enkelttilganger') await visEnkelttilganger(rute, nr);
    else if (rute.type === 'roller') await visRoller(rute, nr);
    else if (rute.type === 'ukjent') throw Object.assign(new Error('Siden finnes ikke.'), { status: 404 });
    else await visStart();
  } catch (f) {
    if (nr !== tilstand.teller) return;
    sokTilTopp();
    midt.innerHTML = feilBoks(f, true);
    $('#hoyre').innerHTML = '';
    tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, { tekst: f.status === 404 || f.status === 400 ? 'Ikke funnet' : 'Feil' }]);
  }
  if (nr !== tilstand.teller) return;
  midt.removeAttribute('aria-busy');
  document.title = (($('#innhold .h1, #innhold .feil h1') || {}).textContent || 'Oversikt').trim() + ' – Navigatøren';
  // Fokus: flytt til ny overskrift ved navigasjon (ikke ved første visning eller filterendring).
  const smal = matchMedia('(max-width: 900px)').matches;
  if (rute.type === 'om' && rute.del) {
    const hd = $('#h-' + CSS.escape(rute.del));
    if (hd) { hd.scrollIntoView({ block: 'start' }); if (!tilstand.forsteVisning) hd.focus({ preventScroll: true }); }
  } else if (!tilstand.forsteVisning && !filterEndring && !sammeKart && !$('.sok').contains(document.activeElement)) {
    if (sammePakke && rute.tj !== forrige.tj) {
      const pt = $('#hoyre .panel-tittel');
      if (pt) pt.focus({ preventScroll: !smal });
      if (pt && smal) pt.scrollIntoView({ block: 'start' });
    } else {
      const hd = $('#innhold .h1, #innhold .feil-tittel');
      if (hd) { hd.focus({ preventScroll: true }); if (hd.getBoundingClientRect().top < 0 || smal || rute.type === 'om') window.scrollTo({ top: 0 }); }
    }
  }
  tilstand.forsteVisning = false;
  tilstand.forrige = rute;
  oppdaterBryter();
}

function initHandlinger() {
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-prov-igjen]')) { buffer.clear(); tilstand.meta = null; vis(); }
    if (e.target.closest('[data-vis-alle]')) { tilstand.visAlle = true; vis({ filterEndring: true }); }
    const rk = e.target.closest('button[data-rapport]');
    if (rk) apneRapportFor(rk);
    const fb = e.target.closest('#figur-bredde [data-bredde]');
    if (fb) velgFigurBredde(fb);
    if (e.target.closest('#forside-sokknapp')) {
      // «Søk» på forsiden gir alle treff; med under to tegn flyttes fokus bare til feltet.
      const q = sokFelt.value.trim();
      if (q.length >= 2) { clearTimeout(sokTimer); gaTil(lenke('sok', q)); } else sokFelt.focus();
    }
  });
}

/* ---------- søk ---------- */
const sokFelt = $('#sok-felt');
/* Plassholderen i søkefeltet. På smal skjerm får forsiden en kortere tekst, så den ikke kuttes midt i et ord. */
const smalSkjerm = window.matchMedia('(max-width: 520px)');
function settPlassholder(type) {
  sokFelt.placeholder = type === 'datakart' ? 'Søk i kartet: pakker, tjenester, eiere, roller og områder'
    : type === 'start' ? (smalSkjerm.matches ? 'Pakke, tjeneste, rolle eller eier' : 'Søk etter pakke, tjeneste, rolle eller tjenesteeier')
      : 'Søk i pakker, tjenester, roller og eiere';
}
smalSkjerm.addEventListener('change', () => settPlassholder(lesRute().type));
const sokPanel = $('#sok-panel');
const sokListe = $('#sok-liste');
let sokTimer = 0;
let sokNr = 0;
let aktiv = -1;

function grupperTreff(treff) {
  const g = new Map();
  for (const t of treff) { if (!g.has(t.type)) g.set(t.type, []); g.get(t.type).push(t); }
  return [...g.entries()];
}
function treffLenke(t) {
  return lenke(t.type, t.id);
}
function uthev(tekst, q) {
  const fold = (s) => s.toLowerCase().replace(/æ/g, 'a').replace(/ø/g, 'o').replace(/å/g, 'a');
  // Uthev bare når teksten og søket har samme lengde etter folding (ellers blir posisjonene feil).
  const f = fold(tekst);
  const i = f.indexOf(fold(q));
  if (i < 0 || f.length !== tekst.length) return esc(tekst);
  return esc(tekst.slice(0, i)) + '<mark>' + esc(tekst.slice(i, i + q.length)) + '</mark>' + esc(tekst.slice(i + q.length));
}
function sokValg() { return [...sokListe.querySelectorAll('[role="option"]')]; }
function settAktiv(i) {
  const valg = sokValg();
  valg.forEach((el) => el.setAttribute('aria-selected', 'false'));
  aktiv = valg.length ? (i + valg.length) % valg.length : -1;
  if (aktiv >= 0) {
    valg[aktiv].setAttribute('aria-selected', 'true');
    sokFelt.setAttribute('aria-activedescendant', valg[aktiv].id);
    valg[aktiv].scrollIntoView({ block: 'nearest' });
  } else {
    sokFelt.removeAttribute('aria-activedescendant');
  }
}
function lukkSok() {
  sokPanel.hidden = true;
  sokFelt.setAttribute('aria-expanded', 'false');
  sokFelt.removeAttribute('aria-activedescendant');
  aktiv = -1;
}
function apneSok() {
  sokPanel.hidden = false;
  sokFelt.setAttribute('aria-expanded', 'true');
  // På forsiden står søkefeltet langt nede: rull så mye at forslagslisten får plass i vinduet, men aldri så langt
  // at selve feltet forsvinner over kanten.
  if (document.body.classList.contains('forside-modus')) {
    const over = sokPanel.getBoundingClientRect().bottom - window.innerHeight + 12;
    const rom = sokFelt.getBoundingClientRect().top - 12;
    if (over > 0 && rom > 0) window.scrollBy(0, Math.min(over, rom));
  }
}
async function kjorSok() {
  const q = sokFelt.value.trim();
  const nr = ++sokNr;
  if (q.length < 2) { lukkSok(); return; }
  let treff;
  try {
    treff = await api('sok', { ekstra: { q, grense: '40' } });
  } catch (f) {
    if (nr !== sokNr) return;
    sokListe.innerHTML = `<div class="sok-tom">Søket feilet. ${esc(f.message)}</div>`;
    $('#sok-fot').textContent = '';
    apneSok();
    return;
  }
  if (nr !== sokNr || sokFelt.value.trim() !== q) return;
  let n = 0;
  const html = grupperTreff(treff).map(([type, liste]) => {
    const utvalg = liste.slice(0, 6);
    return `<div role="group" aria-labelledby="sg-${type}"><div class="sok-gruppe-tittel" id="sg-${type}" role="presentation">${TYPENAVN[type]}</div>${utvalg.map((t) =>
      `<div class="sok-treff" role="option" aria-selected="false" id="st-${n++}" data-href="${esc(treffLenke(t))}"><span class="sok-navn">${uthev(t.navn, q)}</span><span class="sok-under">${esc(t.undertekst)}</span></div>`).join('')}</div>`;
  }).join('');
  sokListe.innerHTML = (html || '<div class="sok-tom">Ingen treff med innstillingene du har valgt.</div>')
    + `<div role="group" aria-label="Alle treff"><div class="sok-treff" role="option" aria-selected="false" id="st-${n++}" data-href="${esc(lenke('sok', q))}"><span class="sok-navn">Vis alle treff for «${esc(q)}»</span></div></div>`;
  $('#sok-fot').textContent = 'Piltaster for å velge, Enter for å åpne, Esc for å lukke.';
  $('#sok-status').textContent = treff.length ? `${pl(treff.length >= 40 ? 40 : treff.length, 'treff', 'treff')}${treff.length >= 40 ? ' eller flere' : ''}.` : 'Ingen treff.';
  apneSok();
  aktiv = -1;
  sokFelt.removeAttribute('aria-activedescendant');
}
function gaTil(href) {
  lukkSok();
  if (location.hash === href) vis(); else location.hash = href;
  // Flytt fokus til innholdet etter søk.
  setTimeout(() => { const hd = $('#innhold .h1, #innhold .feil-tittel'); if (hd) hd.focus({ preventScroll: true }); }, 0);
  sokFelt.blur();
}
function initSok() {
  sokFelt.addEventListener('input', () => {
    clearTimeout(sokTimer);
    // I datakartet søker feltet i kartets egne data (treff per type, «Vis alle treff i kartet»).
    if (kartAktiv()) { kart.inst.sok(sokFelt.value); return; }
    sokTimer = setTimeout(kjorSok, 200);
  });
  sokFelt.addEventListener('keydown', (e) => {
    if (kartAktiv()) {
      if (kart.inst.sokTast(e)) return;
      if (e.key === 'Escape') {
        if (!sokPanel.hidden) { e.preventDefault(); lukkSok(); } else if (sokFelt.value) { e.preventDefault(); sokFelt.value = ''; kart.inst.sok(''); }
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (sokPanel.hidden) { if (sokFelt.value.trim().length >= 2) kjorSok(); return; }
      settAktiv(aktiv + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!sokPanel.hidden) settAktiv(aktiv < 0 ? -1 : aktiv - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const q = sokFelt.value.trim();
      if (!sokPanel.hidden && aktiv >= 0) gaTil(sokValg()[aktiv].dataset.href);
      else if (q.length >= 2) { clearTimeout(sokTimer); gaTil(lenke('sok', q)); }
    } else if (e.key === 'Escape') {
      if (!sokPanel.hidden) { e.preventDefault(); lukkSok(); } else if (sokFelt.value) { e.preventDefault(); sokFelt.value = ''; }
    }
  });
  sokFelt.addEventListener('focus', () => {
    if (kartAktiv()) { if (sokFelt.value.trim().length >= 2) kart.inst.sok(sokFelt.value); return; }
    if (sokFelt.value.trim().length >= 2 && sokListe.innerHTML) apneSok();
  });
  // I listen blir fokus alltid i feltet (valgene nås med piltaster), så panelet lukkes når feltet mister fokus.
  // I datakartet er treffene knapper som kan få fokus; da lukkes panelet når fokus forlater søket.
  sokFelt.addEventListener('blur', () => setTimeout(() => { if (!$('.sok').contains(document.activeElement)) lukkSok(); }, 120));
  $('#kart-sok').addEventListener('focusout', () => setTimeout(() => { if (!$('.sok').contains(document.activeElement)) lukkSok(); }, 120));
  // Panelet kan rulles; uten tabindex=-1 gjør Chromium det til et eget tabulatorstopp uten navn.
  sokPanel.tabIndex = -1;
  sokPanel.addEventListener('mousedown', (e) => e.preventDefault());
  sokListe.addEventListener('click', (e) => {
    const o = e.target.closest('[role="option"]');
    if (o) gaTil(o.dataset.href);
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.sok')) lukkSok(); });
}

/* ---------- oppstart ---------- */
document.body.append(h('div', { id: 'melding', class: 'skjult', role: 'status', 'aria-live': 'polite' }));
initVindusbredde();
initInnstillinger();
initFiltre();
initOmrader();
initSmuler();
initSok();
initHandlinger();
// «Hopp til innholdet»: adressen brukes til ruting, så lenken flytter fokus selv i stedet for å endre adressen til #innhold
// (som ellers ville gitt «Fant ikke»).
$('.hopp').addEventListener('click', (e) => {
  e.preventDefault();
  const m = $('#innhold');
  m.focus({ preventScroll: true });
  m.scrollIntoView({ block: 'start' });
});
window.addEventListener('hashchange', () => { ryddSektor(); vis(); });
vis();
