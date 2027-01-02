/* Egne roller (#/roller…) – grensesnittet. Lastes dynamisk av app.js første gang en rolle-rute åpnes.
 * Serverdelen er api/roller.php. Alle brukertekster står i roller-tekster.js.
 *
 * Ruter:
 *   #/roller                          forside (RS00), eller arbeidsområdet når nettleseren er innlogget
 *   #/roller/logg-inn[/min-side]      logg inn (RS01, RS02). min-side: uten at det lages et arbeidsområde
 *   #/roller/min-side                 favoritter, nytt i det du følger, arbeidsområder og innlogging
 *   #/roller/min-side/varsler         alle varslene (90 dager), også invitasjoner som venter på svar
 *   #/roller/min-side/varselvalg      hva du varsles om, på e-post og i nettleseren
 *   #/roller/retur/{state}/{kode}     tilbake fra Google, Microsoft eller Facebook
 *   #/roller/inn/{token}              engangslenke fra e-post (POST /api/konto/inn); feil gir RS03
 *   #/roller/mine                     mine arbeidsområder (RS06)
 *   #/roller/favoritter               favoritter og e-postvarsler
 *   #/roller/varsler-av/{token}       slå av alle varsler (lenke i e-posten, uten innlogging)
 *   #/roller/palogging                nøklene til Google, Microsoft og Facebook (bare den som driver nettstedet)
 *   #/roller/kall                     kall mot Altinn og treff per kjøring (bare den som driver nettstedet)
 *   #/eposter                         tekstene i e-postene løsningen sender
 *   #/tilbakemelding[/{token}]        tilbakemelding til driftsansvarlig, og bekreftelsen av e-postadressen
 *   #/roller/{aid}                    rolleoversikt (RS07, tom: RS08)
 *   #/roller/{aid}/rolle/ny           ny rolle (RS09)
 *   #/roller/{aid}/rolle/{rid}        rediger rolle (RS09)
 *   #/roller/{aid}/rolle/{rid}/samlet samlet tilgang og eksport (RS12)
 *   #/roller/{aid}/rolle/{rid}/ny-pakke          ny skreddersydd pakke for rollen (RS11)
 *   #/roller/{aid}/rolle/{rid}/pakke/{pid}       rediger skreddersydd pakke (RS10), og #/roller/{aid}/pakke/{pid}
 *   #/roller/{aid}/pakke/ny           ny skreddersydd pakke uten rolle (felles for arbeidsområdet, kan legges til alle roller)
 *   #/roller/{aid}/logg               endringslogg (RS15)
 *   #/roller/{aid}/innstillinger      innstillinger (RS16)
 *   #/roller/delt/{token}[/rolle/{rid}[/samlet]]  lesevisning via delingslenke (RS14), bare lesetilgang
 * «Del arbeidsområdet» (RS13) og bekreftelsene (RS17) er dialoger.
 *
 * Innloggingen lagres som en nøkkel i localStorage (navigator-roller-nokkel) og sendes i X-Nokkel.
 * Delingslenken står bare i adressen (etter #, sendes aldri til serveren som del av adressen) og sendes i X-Delingslenke. */
import * as adr from './adresse.js';
import { T } from './roller-tekster.js';
import * as R from './rapport.js';

let C = null; // hjelpere fra app.js (h, api, tilstand, meld, kartHref …)
const LS = { nokkel: 'navigator-roller-nokkel', epost: 'navigator-roller-maskert', sist: 'navigator-roller-sist', visning: 'navigator-roller-visning' };
const S = {
  brukt: new Map(),   // engangslenker som er brukt i denne økten: token → løfte (hindrer dobbel innløsning)
  sendt: null,        // { epost, kanSendes } etter «Send meg en innloggingslenke»
  ws: null,           // siste arbeidsområde (svar fra GET /api/arbeidsomrade/{aid})
  rolle: null,        // utkast i rolleredigeringen
  pakke: null,        // utkast i pakkeredigeringen
  pakkeData: new Map(),   // pakke-id → GET /api/pakke/{id}
  tjData: new Map(), tjListe: new Map(),      // tjeneste-id → GET /api/tjeneste/{id}
  rolleData: new Map(),   // rolle-id (eldre valg) → GET /api/rolle/{id}
  omrader: null,          // løfte: GET /api/omrader
  loggFilter: 'alle',
  delt: null,         // delingslenken i lesevisningen
  maater: null,       // hvilke innlogginger som er slått på (GET /api/konto/innlogging)
  avvist: new Map(),  // «Ikke nå» på overlappvarsler resten av økten: «aid/rid» → Set med pakke-id-er
};

/* ---------- små hjelpere ---------- */
const h = (...a) => C.h(...a);
/** «E» etter navnet på en tjeneste som kan gis enkeltvis (samme merke og forklaringsboble som i Utforsk). Fokus på lenken eller
 *  avkryssingen i raden (data-boble-rad) gir også boblen. */
const enkIkon = () => h('span', { class: 'enk-fest' }, '\u00a0', h('span', { class: 'enk-ikon', role: 'img', 'aria-label': T.enkeltvisTittel, 'data-boble': T.enkeltvisTittel, html: TYPEIKON.enkelt }));
/** Handlingene som ikoner med én boble («Du kan lese og skrive.»), eller teksten når tjenesten ikke har kjente handlinger. */
const hlRekke = (liste) => (liste.length ? C.hlRekkeEl(liste) : h('span', { class: 'hl ingen', 'data-boble': T.utenHandlingerHjelp }, T.utenHandlinger));
const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
const les = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const skriv = (k, v) => { try { localStorage.setItem(k, v); } catch { /* privat modus */ } };
const fjernLs = (k) => { try { localStorage.removeItem(k); } catch { /* privat modus */ } };
const nokkel = () => les(LS.nokkel) || '';
const norm = (s) => String(s || '').toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/å/g, 'a').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const enc = encodeURIComponent;
const rlenke = (...deler) => '#/roller' + deler.map((d) => '/' + enc(d)).join('');
/** «23.12.2026 kl. 10.41» fra ISO-tid (serveren svarer i norsk tid). */
function dato(iso, medTid = true) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(String(iso || ''));
  if (!m) return '';
  return `${Number(m[3])}.${Number(m[2])}.${m[1]}` + (medTid && m[4] ? ` kl. ${m[4]}.${m[5]}` : '');
}
const hl = (x) => C.hlNavn(x);
const HL_ORDEN = ['instantiate', 'read', 'write', 'complete', 'confirm', 'sign', 'delete', 'subscribe', 'access', 'scopeaccess'];
const sorterHl = (l) => [...l].sort((a, b) => {
  const ia = HL_ORDEN.indexOf(a), ib = HL_ORDEN.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
});
const sammenlign = (a, b) => String(a).localeCompare(String(b), 'nb');
const ikon = {
  lenke: '<svg aria-hidden="true" class="kloss " width="22" height="22" viewBox="0 0 64 64"><g class="kl-side"><g transform="rotate(-38 34 33)"><path class="" d="M14 23h13a10 10 0 0 1 0 20h-13a10 10 0 0 1 0-20ZM14 29h13a4 4 0 0 1 0 8h-13a4 4 0 0 1 0-8Z"></path><path class="" d="M34 23h13a10 10 0 0 1 0 20h-13a10 10 0 0 1 0-20ZM34 29h13a4 4 0 0 1 0 8h-13a4 4 0 0 1 0-8Z"></path></g><g transform="rotate(-38 32.5 32)"><path class="" d="M12.5 22h13a10 10 0 0 1 0 20h-13a10 10 0 0 1 0-20ZM12.5 28h13a4 4 0 0 1 0 8h-13a4 4 0 0 1 0-8Z"></path><path class="" d="M32.5 22h13a10 10 0 0 1 0 20h-13a10 10 0 0 1 0-20ZM32.5 28h13a4 4 0 0 1 0 8h-13a4 4 0 0 1 0-8Z"></path></g><g transform="rotate(-38 31 31)"><path class="" d="M11 21h13a10 10 0 0 1 0 20h-13a10 10 0 0 1 0-20ZM11 27h13a4 4 0 0 1 0 8h-13a4 4 0 0 1 0-8Z"></path><path class="" d="M31 21h13a10 10 0 0 1 0 20h-13a10 10 0 0 1 0-20ZM31 27h13a4 4 0 0 1 0 8h-13a4 4 0 0 1 0-8Z"></path></g><g transform="rotate(-38 29.5 30)"><path class="" d="M9.5 20h13a10 10 0 0 1 0 20h-13a10 10 0 0 1 0-20ZM9.5 26h13a4 4 0 0 1 0 8h-13a4 4 0 0 1 0-8Z"></path><path class="" d="M29.5 20h13a10 10 0 0 1 0 20h-13a10 10 0 0 1 0-20ZM29.5 26h13a4 4 0 0 1 0 8h-13a4 4 0 0 1 0-8Z"></path></g></g><g class="kl-flate"><g transform="rotate(-38 28 29)"><path class="" d="M8 19h13a10 10 0 0 1 0 20h-13a10 10 0 0 1 0-20ZM8 25h13a4 4 0 0 1 0 8h-13a4 4 0 0 1 0-8Z"></path><path class="" d="M28 19h13a10 10 0 0 1 0 20h-13a10 10 0 0 1 0-20ZM28 25h13a4 4 0 0 1 0 8h-13a4 4 0 0 1 0-8Z"></path></g></g></svg>',
  pluss: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  kryss: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  hake: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  ned: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  liste: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round"><path d="M9 6h11M9 12h11M9 18h11M4 6h.5M4 12h.5M4 18h.5"/></svg>',
  blyant: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l4-1 11-11-3-3L5 16z"/></svg>',
  soppel: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  tilbake: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 6l-6 6 6 6"/></svg>',
  pilned: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
  kart: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 3.5H15.5V9H8.5ZM3.5 15H9.5V20.5H3.5ZM14.5 15H20.5V20.5H14.5ZM12 9V12M6.5 15V12H17.5V15"></path></svg>',
  epost: '<svg aria-hidden="true" class="kloss " width="22" height="22" viewBox="0 0 64 64"><g class="kl-side"><path class="" d="M10.5 17h50v36h-50Z"></path><path class="" d="M9 16h50v36h-50Z"></path><path class="" d="M7.5 15h50v36h-50Z"></path><path class="" d="M6 14h50v36h-50Z"></path><path class="" d="M4.5 13h50v36h-50Z"></path></g><path class="kl-flate" d="M3 12h50v36h-50Z"></path><path class="kl-brett" d="M4 13L28 33L52 13"></path></svg>',
  person: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.5-6 8-6s7 2 8 6"/></svg>',
  oye: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  konto: '<svg class="kloss" width="22" height="22" viewBox="0 0 64 64"><circle class="kl-side" r="23" transform="matrix(.866 .5 0 1 35.5 29.67)"/><circle class="kl-side" r="23" transform="matrix(.866 .5 0 1 34.75 30.1)"/><circle class="kl-side" r="23" transform="matrix(.866 .5 0 1 34 30.54)"/><circle class="kl-side" r="23" transform="matrix(.866 .5 0 1 33.25 30.97)"/><circle class="kl-side" r="23" transform="matrix(.866 .5 0 1 32.5 31.4)"/><circle class="kl-side" r="23" transform="matrix(.866 .5 0 1 31.75 31.84)"/><circle class="kl-side" r="23" transform="matrix(.866 .5 0 1 31 32.27)"/><circle class="kl-side" r="23" transform="matrix(.866 .5 0 1 30.25 32.7)"/><circle class="kl-flate kl-kant" r="23" transform="matrix(.866 .5 0 1 29.5 33.13)"/><g transform="matrix(.866 .5 0 1 29.5 33.13)"><circle class="kl-hull" cy="-7" r="6.8"/><path class="kl-hull" d="M-13.4 12.6C-13 5.8-7.5 2.6 0 2.6S13 5.8 13.4 12.6A18.4 18.4 0 0 1-13.4 12.6Z"/></g></svg>',
  laas: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  info: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
  varsel: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5M12 17.2v.3"/></svg>',
  skjold: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>',
  klokke: '<svg aria-hidden="true" class="kloss" width="24" height="24" viewBox="0 1 64 64"><g class="kl-side"><path d="M11.5 35a24.5 24.5 0 1 0 49 0a24.5 24.5 0 1 0 -49 0Z"/><path d="M10 34a24.5 24.5 0 1 0 49 0a24.5 24.5 0 1 0 -49 0Z"/><path d="M8.5 33a24.5 24.5 0 1 0 49 0a24.5 24.5 0 1 0 -49 0Z"/><path d="M7 32a24.5 24.5 0 1 0 49 0a24.5 24.5 0 1 0 -49 0Z"/><path d="M5.5 31a24.5 24.5 0 1 0 49 0a24.5 24.5 0 1 0 -49 0Z"/></g><path class="kl-flate" d="M4 30a24.5 24.5 0 1 0 49 0a24.5 24.5 0 1 0 -49 0Z"/><path class="kl-hull" d="M26.3 14.5H30.7V28.6L40.4 36.2L37.6 39.8L26.3 31Z"/></svg>',
  stjerne: '<svg aria-hidden="true" class="kloss" width="24" height="24" viewBox="0 1 64 64"><g class="kl-side"><path d="M36 9L43.2 26.1 61.7 27.7 47.6 39.8 51.9 57.8 36 48.2 20.1 57.8 24.4 39.8 10.3 27.7 28.8 26.1Z"/><path d="M34.5 8L41.7 25.1 60.2 26.7 46.1 38.8 50.4 56.8 34.5 47.2 18.6 56.8 22.9 38.8 8.8 26.7 27.3 25.1Z"/><path d="M33 7L40.2 24.1 58.7 25.7 44.6 37.8 48.9 55.8 33 46.2 17.1 55.8 21.4 37.8 7.3 25.7 25.8 24.1Z"/><path d="M31.5 6L38.7 23.1 57.2 24.7 43.1 36.8 47.4 54.8 31.5 45.2 15.6 54.8 19.9 36.8 5.8 24.7 24.3 23.1Z"/><path d="M30 5L37.2 22.1 55.7 23.7 41.6 35.8 45.9 53.8 30 44.2 14.1 53.8 18.4 35.8 4.3 23.7 22.8 22.1Z"/></g><path class="kl-flate" d="M28.5 4L35.7 21.1 54.2 22.7 40.1 34.8 44.4 52.8 28.5 43.2 12.6 52.8 16.9 34.8 2.8 22.7 21.3 21.1Z"/></svg>',
  tannhjul: document.querySelector('#innst-knapp svg')?.outerHTML || '', // samme tannhjul og bjelle som i toppen
  bjelle: document.querySelector('#varsel-knapp svg')?.outerHTML || '',
};
const ik = (navn) => h('span', { class: 'r-ik', 'aria-hidden': 'true', html: ikon[navn] || C.kloss(navn, 'kl-lys') });
function knapp(tekst, { klasse = 'sekundar', ikon: i = null, onclick = null, id = null, type = 'button', disabled = false, aria = null, ...rest } = {}) {
  return h('button', { type, class: 'knapp r-knapp ' + klasse, id, onclick, disabled, 'aria-label': aria, ...rest }, i ? ik(i) : null, h('span', {}, tekst));
}
const lenkeKnapp = (tekst, href, { klasse = 'sekundar', ikon: i = null, id = null, onclick = null } = {}) =>
  h('a', { class: 'knapp r-knapp ' + klasse, href, id, onclick }, i ? ik(i) : null, h('span', {}, tekst));
const obs = () => h('span', { class: 'r-obs' }, T.obs);
const avsnitt = (tekst, klasse = '') => h('p', { class: klasse }, tekst);
const punkter = (liste, klasse = 'r-punkter') => h('ul', { class: klasse }, liste.map((p) => h('li', {}, p)));
/** Etikettlinjen over en tittel, ev. med typeikonet foran (pynt; teksten sier det samme). */
const overlinje = (tekst, klasse = '', type = null) => h('div', { class: 'r-overlinje ' + klasse },
  type ? h('span', { class: 'et-ledd' }, h('span', { class: 'et-ik', 'aria-hidden': 'true', html: C.kloss({ egenrolle: 'arbeid', skr: 'pakke' }[type] || type, 'kl-lys') }), h('span', {}, tekst)) : tekst);
/** Typen står som skjult tekst: ellers skiller bare kanten en tilgangspakke fra en skreddersydd pakke (WCAG 1.3.1). */
function chip(type, tekst, ekstra = {}) {
  return h('span', { class: `r-chip r-${type}`, title: ekstra.title || null },
    type === 'pakke' || type === 'skr' ? h('span', { class: 'r-ik', 'aria-hidden': 'true', html: C.kloss('pakke', 'kl-lys') }) : null,
    type === 'enkelt' ? null : h('span', { class: 'skjult' }, TYPETEKST()[type === 'arolle' ? 'rolle' : type] + ': '), tekst,
    ekstra.finnesIkke ? h('span', { class: 'r-chip-note' }, ` (${T.finnesIkke})`) : null);
}
function felt({ id, etikett, verdi = '', hjelp = '', plass = '', type = 'text', flerlinje = false, maks = 80, oninput = null, autocomplete = 'off' }) {
  const hjId = hjelp ? id + '-hjelp' : null;
  const inn = flerlinje
    ? h('textarea', { id, class: 'felt r-felt', rows: '3', maxlength: String(maks), placeholder: plass || null, 'aria-describedby': hjId, oninput })
    : h('input', { id, class: 'felt r-felt', type, maxlength: String(maks), placeholder: plass || null, 'aria-describedby': hjId, oninput, autocomplete, spellcheck: type === 'email' ? 'false' : null });
  inn.value = verdi;
  return h('div', { class: 'r-feltgruppe' }, h('label', { for: id, class: 'r-etikett' }, etikett), inn, hjelp ? h('p', { class: 'r-hjelp', id: hjId }, hjelp) : null);
}
const midt = () => document.getElementById('innhold');
function sett(...barn) {
  const m = midt();
  m.replaceChildren(h('div', { class: 'inn r-side' }, ...barn));
}
const gyldig = () => C.gyldig();

/* ---------- API ---------- */
/** Starter et søk som skal skrive treff inn i utkastet u. Telleren ligger på u (ikke i tegningen), så et sent svar fra
 * før siden ble tegnet på nytt ikke slipper gjennom. Gir en sjekk som er sann bare hvis dette fortsatt er det siste søket
 * i feltet. */
function nyttSok(u, felt) {
  const nr = (u[felt] || 0) + 1;
  u[felt] = nr;
  return () => u[felt] === nr;
}
/** Tjenestetitlene i en skreddersydd pakke som pakkesøket kan treffe på. */
/** Navnet på en tjeneste som mangler på språket som vises, er merket som norsk. */
const tjLang = (id) => ({ lang: C.paaNorsk(id) ? 'no' : null });
const skrTjTitler = (p, opp) => p.tilganger.map((t) => (opp.tjenester[t.tjeneste] || {}).tittel || t.tjeneste);
/** Offentlige data (pakker, tjenester, roller), uten «Data for». */
const data = (sti, ekstra = {}) => C.api(sti, { filtre: false, ekstra });
async function rapi(metode, sti, kropp, { ekstra = {}, deling = null, raa = false } = {}) {
  const hoder = { Accept: 'application/json' };
  if (deling) hoder['X-Delingslenke'] = deling;
  else if (nokkel()) hoder['X-Nokkel'] = nokkel();
  const p = new URLSearchParams(ekstra);
  if (adr.SPRAK !== 'nb') p.set('sprak', adr.SPRAK);
  const opt = { method: metode, headers: hoder, cache: 'no-store' };
  if (metode !== 'GET') { hoder['Content-Type'] = 'application/json'; opt.body = JSON.stringify(kropp || {}); }
  let svar;
  try {
    svar = await fetch(adr.ROT + 'api/' + sti + (p.toString() ? '?' + p : ''), opt);
  } catch {
    const f = new Error('Fikk ikke kontakt med serveren. Sjekk nettforbindelsen og prøv igjen.');
    f.status = 0;
    throw f;
  }
  if (raa && svar.ok) return svar;
  let d = null;
  try { d = await svar.json(); } catch { /* ikke JSON */ }
  if (!svar.ok) {
    const f = new Error((d && d.feil) || T.ukjentFeil);
    f.status = svar.status;
    f.kode = d && d.kode;
    f.data = d;
    if (svar.status === 401 && !deling && f.kode !== 'passord') glemLokalt();
    throw f;
  }
  huskBrukertekster(d);
  return d;
}
/** Navn og tekster brukerne har skrevet: «Rediger tekster» (tekster.js) bytter dem aldri, også når de er like en fast tekst. */
const brukertekster = (globalThis.__tuBrukertekster ||= new Set());
function huskBrukertekster(d) {
  const legg = (...t) => t.filter((x) => typeof x === 'string').flatMap((x) => [x, ...x.split('\n')]).forEach((x) => brukertekster.add(x.replace(/\s+/g, ' ').trim()));
  for (const a of [d && d.arbeidsomrade, ...((d && d.arbeidsomrader) || [])]) legg(a && a.navn);
  for (const r of (d && d.roller) || []) legg(r.navn, r.behov, r.ansvarlig);
  for (const p of (d && d.pakker) || []) legg(p.navn, p.beskrivelse);
}
function glemLokalt() { fjernLs(LS.nokkel); fjernLs(LS.epost); }
/** Feilmelding i et skjema (role=alert), eller fjern den. felt: feltet feilen gjelder; det merkes med aria-invalid, peker på
 *  meldingen med aria-describedby og får fokus (WCAG 3.3.1). Merkingen fjernes igjen når meldingen fjernes eller byttes. */
function visFeil(boks, f, felt = null) {
  boks.replaceChildren();
  const forrige = boks.feltMedFeil;
  if (forrige && forrige !== felt) {
    forrige.removeAttribute('aria-invalid');
    const rest = (forrige.getAttribute('aria-describedby') || '').split(/\s+/).filter((x) => x && x !== boks.id).join(' ');
    if (rest) forrige.setAttribute('aria-describedby', rest); else forrige.removeAttribute('aria-describedby');
    boks.feltMedFeil = null;
  }
  if (!f) { boks.hidden = true; return; }
  boks.hidden = false;
  boks.append(h('p', {}, typeof f === 'string' ? f : f.message || T.ukjentFeil));
  if (felt) {
    felt.setAttribute('aria-invalid', 'true');
    const ider = (felt.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    if (boks.id && !ider.includes(boks.id)) felt.setAttribute('aria-describedby', ider.concat(boks.id).join(' '));
    boks.feltMedFeil = felt;
    felt.focus();
  }
}
const feilboks = (id) => h('div', { class: 'r-feil', id, role: 'alert', hidden: true });

/* ---------- toppfeltet: konto ---------- */
function settKonto(modus, ws = null) {
  const k = document.getElementById('roller-konto');
  if (!k) return;
  k.hidden = false;
  k.classList.toggle('r-konto-bred', modus !== 'les'); // på smal skjerm står kontoen bare som ikon
  if (modus === 'les') {
    k.replaceChildren(h('span', { class: 'r-lesemerke' }, ik('oye'), T.lesetilgang),
      lenkeKnapp(T.loggInnForAEndre, rlenke('logg-inn'), { ikon: 'epost', klasse: 'sekundar liten' }));
    return;
  }
  const m = les(LS.epost) || (ws && ws.meg && ws.meg.epost); // kallenavnet, eller adressen
  if (modus === 'inne' && m) {
    const rolle = ws && ws.meg ? (ws.meg.rolle === 'eier' ? T.eier : T.redaktor) : null;
    k.replaceChildren(h('a', { class: 'r-konto-navn', href: rlenke('min-side') }, ik('konto'), h('span', { class: 'skjult' }, T.msTittel + ': '), h('span', {}, m), rolle ? h('span', { class: 'r-konto-rolle' }, ' · ' + rolle) : null),
      h('button', { type: 'button', class: 'r-lenkeknapp', id: 'r-logg-ut', onclick: loggUt }, T.loggUt));
    return;
  }
  k.replaceChildren(h('span', { class: 'r-konto-navn r-dempet' }, T.ikkeInnlogget),
    lenkeKnapp(T.loggInn, rlenke('logg-inn', 'min-side'), { ikon: 'konto', klasse: 'sekundar liten' }));
}
async function loggUt() {
  try { await rapi('POST', 'konto/ut', {}); } catch { /* utløpt e.l.: glem lokalt uansett */ }
  glemLokalt();
 
  fjernLs(LS.sist);
  S.ws = null;
  S.sendt = null;
  C.meld(T.utlogget);
  const til = adr.naa().startsWith(rlenke('min-side')) ? '#/' : '#/roller';
  if (adr.naa() === til) C.vis(); else adr.gaa(til);
}

/* ---------- arbeidsområdet: linjen med navn, faner og deling ---------- */
function wsLinje(ws, aktiv, lesemodus = false) {
  const fane = (id, tekst, href, i) => h('a', { href, class: 'r-fane', 'aria-current': aktiv === id ? 'page' : null }, ik(i), h('span', {}, tekst));
  const faner = lesemodus
    ? [fane('roller', T.fane.roller, rlenke('delt', S.delt), 'arbeid')]
    : [fane('roller', T.fane.roller, rlenke(ws.arbeidsomrade.id), 'arbeid'), fane('logg', T.fane.logg, rlenke(ws.arbeidsomrade.id, 'logg'), 'klokke'),
      fane('favoritter', T.fane.favoritter, rlenke('favoritter'), 'stjerne'),
      fane('innstillinger', T.fane.innstillinger, rlenke(ws.arbeidsomrade.id, 'innstillinger'), 'tannhjul')];
  return h('div', { class: 'r-wslinje' },
    h('div', { class: 'r-ws' }, ik('mappe'), h('div', {}, overlinje(T.arbeidsomrade), h('div', { class: 'r-wsnavn' }, ws.arbeidsomrade.navn))),
    h('nav', { class: 'r-faner', 'aria-label': T.arbeidsomradeNav }, ...faner),
    lesemodus ? null : h('div', { class: 'r-wsverktoy' },
      knapp(T.delArbeidsomradet, { ikon: 'lenke', id: 'r-del', onclick: () => delDialog(ws) })));
}
function smuler(liste) {
  return h('nav', { class: 'r-smuler', 'aria-label': 'Brødsmuler' }, h('ol', {}, liste.map((s, i) => h('li', {},
    s.href && i < liste.length - 1 ? h('a', { href: s.href }, s.tekst) : h('span', { 'aria-current': i === liste.length - 1 ? 'page' : null }, s.tekst)))));
}
function feilSide(f, tilbake = true) {
  sett(h('div', { class: 'feil r-feilside' }, h('h1', { class: 'feil-tittel h1-liten', tabindex: '-1' }, f.status === 404 ? 'Fant ikke siden' : 'Noe gikk galt'),
    h('p', {}, f.message || T.ukjentFeil),
    tilbake ? h('p', {}, h('a', { href: '#/roller' }, T.tilForsiden)) : null));
}

/* ---------- hovedinngang ---------- */
export async function vis(deler, ctx) {
  C = ctx;
  const [a, b, c, d, e] = deler;
  const nyNokkel = (S.rolle && S.rolle.rute !== adr.naa()) || false;
  if (nyNokkel) S.rolle = null;
  if (S.pakke && S.pakke.rute !== adr.naa()) S.pakke = null;
  if (a !== 'delt') S.delt = null;
  try {
    if (!a) return await visStart();
    if (a === 'logg-inn') return await visLoggInn(folgVenter() ? T.folgLoggInn : '', b === 'min-side');
    if (a === 'min-side') return b === 'varsler' ? await visVarsler() : b === 'varselvalg' ? await visVarselvalg() : await visMinSide();
    if (a === 'retur') return await visRetur(b, c);
    if (a === 'favoritter') return await visFavoritter();
    if (a === 'kall') return await visKall();
    if (a === 'palogging') return await visPalogging();
    if (a === 'varsler-av') return visVarslerAv(b);
    if (a === 'tilbakemelding') return await visTilbakemelding(b);
    if (a === 'eposter') return await visEposter();
    if (a === 'inn') return await visInn(b);
    if (a === 'mine') return await visMine();
    if (a === 'delt') return await visDelt(b, c === 'rolle' ? d : null, e === 'samlet');
    if (!/^[0-9a-f]{20}$/.test(a)) throw Object.assign(new Error('Fant ikke arbeidsområdet.'), { status: 404 });
    if (!nokkel()) { settKonto('ute'); return visLoggInn(T.ikkeInnloggetFeil); }
    const ws = await hentWs(a);
    if (!gyldig()) return;
    settKonto('inne', ws);
    if (!b) return visOversikt(ws);
    if (b === 'rolle' && c === 'ny' && !d) return visRolle(ws, null);
    if (b === 'rolle' && c && !d) return visRolle(ws, c);
    if (b === 'rolle' && c && d === 'samlet') return await visSamlet(ws, c, null);
    if (b === 'rolle' && c && d === 'ny-pakke') return await visPakke(ws, null, c);
    if (b === 'rolle' && c && d === 'pakke' && e) return await visPakke(ws, e, c);
    if (b === 'pakke' && c === 'ny' && !d) return await visPakke(ws, null, null);
    if (b === 'pakke' && c && !d) return await visPakke(ws, c, null);
    if (b === 'logg') return await visLogg(ws);
    if (b === 'innstillinger') return visInnst(ws);
    throw Object.assign(new Error('Fant ikke siden.'), { status: 404 });
  } catch (f) {
    if (!gyldig()) return;
    if (f.status === 401) { settKonto('ute'); return visLoggInn(T.ikkeInnloggetFeil); }
    feilSide(f);
  }
}
async function hentWs(aid) {
  const ws = await rapi('GET', 'arbeidsomrade/' + aid);
  S.ws = ws;
  skriv(LS.sist, aid);
  return ws;
}

/* ---------- RS00 forside ---------- */
async function visStart() {
  if (nokkel()) {
    let k;
    try { k = await rapi('GET', 'konto'); } catch (f) { if (f.status !== 401) throw f; }
    if (!gyldig()) return;
    if (k) {
      skriv(LS.epost, k.kallenavn || k.epost);
      const sist = les(LS.sist);
      const mal = k.arbeidsomrader.find((w) => w.id === sist) || (k.arbeidsomrader.length === 1 ? k.arbeidsomrader[0] : null);
      if (mal) { adr.erstatt(rlenke(mal.id)); return; }
      return await visMineInnhold(k);
    }
  }
  settKonto('ute');
  C.tittel(T.forsideTittel);
  const eksempel = (e) => h('div', { class: 'r-kort r-eksempel' },
    h('div', { class: 'r-kort-tittel' }, h('h3', { class: 'r-h3' }, e.navn), obs()),
    avsnitt(e.behov, 'r-tekst'),
    h('div', { class: 'r-chips' }, ...e.pakker.map((p) => chip('pakke', p)), ...e.skr.map((p) => chip('skr', p))),
    h('p', { class: 'r-tall-linje' }, e.tall),
    e.note ? avsnitt(e.note, 'r-liten r-dempet') : null);
  sett(h('div', { class: 'r-forside' },
    h('div', { class: 'r-forside-hoved' },
      h('h1', { class: 'h1', tabindex: '-1' }, T.forsideTittel),
      avsnitt(T.slagord, 'slagord'),
      avsnitt(T.forsideIngress, 'ingress r-ingress'),
      avsnitt(T.forsideSkreddersydd, 'ingress r-ingress'),
      h('div', { class: 'r-knapperad' },
        lenkeKnapp(T.loggInnMedEpost, rlenke('logg-inn'), { klasse: 'primar', ikon: 'epost', id: 'r-til-logg-inn' }),
        knapp(T.apneDeltLenke, { ikon: 'lenke', id: 'r-apne-delt', onclick: apneDeltDialog })),
      avsnitt(T.apneDeltHjelp, 'r-hjelp'),
      h('div', { class: 'r-todelt' },
        h('section', { class: 'r-kort r-hva', 'aria-labelledby': 'r-hva-t' }, h('h2', { class: 'r-seksjon-tittel', id: 'r-hva-t' }, T.hvaDetEr), punkter(T.hvaDetErPunkter)),
        h('section', { class: 'r-kort r-hva-ikke', 'aria-labelledby': 'r-hvaikke-t' }, h('h2', { class: 'r-seksjon-tittel', id: 'r-hvaikke-t' }, T.hvaDetIkkeEr, ' ', obs()), punkter(T.hvaDetIkkeErPunkter)))),
    h('aside', { class: 'r-forside-side', 'aria-labelledby': 'r-eks-t' }, h('h2', { class: 'r-seksjon-tittel', id: 'r-eks-t' }, T.eksempler), ...T.eksempelRoller.map(eksempel))),
  h('section', { class: 'r-slik', 'aria-labelledby': 'r-slik-t' }, h('h2', { class: 'r-h2', id: 'r-slik-t' }, T.slikFungererDet),
    h('ol', { class: 'r-steg' }, T.steg.map(([t, x], i) => h('li', {}, h('span', { class: 'r-stegnr', 'aria-hidden': 'true' }, String(i + 1)), h('div', {}, h('strong', {}, t), avsnitt(x, 'r-liten')))))),
  h('section', { class: 'r-kort r-personvern', 'aria-labelledby': 'r-pv-t' }, ik('skjold'),
    h('div', {}, h('h2', { class: 'r-h2', id: 'r-pv-t' }, T.personvernTittel),
      punkter(T.personvernPunkter))));
}
/** «Åpne delt lenke»: lim inn lenken, så åpnes lesevisningen. */
async function apneDeltDialog() {
  const svar = await dialog({ tittel: T.apneDeltLenke, tekst: [T.apneDeltHjelp], knapp: T.apneDeltApne, skriv: { etikett: T.apneDeltSporsmal, kreves: null }, farlig: false });
  if (svar === false || svar === null) return;
  const m = /([0-9a-f]{20}\.[A-Za-z0-9_-]{32})/.exec(String(svar));
  if (!m) { C.meld(T.apneDeltUgyldig); await dialog({ tittel: T.delingUgyldigTittel, tekst: [T.apneDeltUgyldig], bareOk: true }); return; }
  adr.gaa(rlenke('delt', m[1]));
}

/* ---------- RS01/RS02 logg inn ---------- */
const epostOk = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
async function hentMaater() {
  try { return (S.maater ||= await rapi('GET', 'konto/innlogging')); } catch { return { leverandorer: [] }; }
}
const LEVERANDOR = {
  google: ['Google', '<svg width="20" height="20" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>'],
  microsoft: ['Microsoft', '<svg width="20" height="20" viewBox="0 0 21 21"><path fill="#f25022" d="M1 1h9v9H1z"/><path fill="#7fba00" d="M11 1h9v9h-9z"/><path fill="#00a4ef" d="M1 11h9v9H1z"/><path fill="#ffb900" d="M11 11h9v9h-9z"/></svg>'],
  facebook: ['Facebook', '<svg width="20" height="20" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#fff"/><path fill="#1877f2" d="M24 12a12 12 0 1 0-13.88 11.85v-8.38H7.08V12h3.04V9.36c0-3.01 1.8-4.67 4.54-4.67 1.31 0 2.68.24 2.68.24v2.95h-1.5c-1.5 0-1.96.93-1.96 1.87V12h3.33l-.53 3.47h-2.8v8.38A12 12 0 0 0 24 12z"/></svg>'],
};
const levLogo = (l) => h('span', { class: 'r-lev-logo', 'aria-hidden': 'true', html: LEVERANDOR[l][1] });
const BIND = 'navigator-innlogging';
/** Verdien som binder innloggingen til denne nettleseren (se api/innlogging.php). */
const husket = () => { try { return JSON.parse(les(BIND)) || {}; } catch { return {}; } };
const bind = () => husket().bind || '';
/** Sender brukeren til Google, Microsoft eller Facebook. koble: legg til på kontoen som er innlogget. arb: innloggingen startet i Ditt arbeidsområde, og går tilbake dit. */
async function startEkstern(leverandor, koble = false, arb = false, prov = false) {
  const b = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  skriv(BIND, JSON.stringify({ bind: b, arb, prov }));
  const { url } = await rapi('POST', 'konto/ekstern', { leverandor, bind: b, koble, prov });
  location.assign(url);
}
/** Tilbake fra leverandøren. Nøkkelen i adressen brukes én gang og fjernes. */
async function visRetur(state, kode) {
  settKonto(nokkel() ? 'inne' : 'ute');
  const { prov } = husket(), side = rlenke(prov ? 'palogging' : 'min-side');
  if (state === 'avbrutt') { fjernLs(BIND); C.meld(T.eksternAvbrutt); adr.erstatt(nokkel() ? side : rlenke('logg-inn', 'min-side')); return; }
  sett(h('p', { class: 'henter' }, T.innlogger));
  adr.skriv(rlenke('logg-inn', 'min-side')); // koden blir ikke stående i adressen
  if (!S.brukt.has(state)) S.brukt.set(state, rapi('POST', 'konto/ekstern/inn', { state, kode: kode || '', bind: bind() }));
  let svar;
  try { svar = await S.brukt.get(state); } catch (f) {
    fjernLs(BIND);
    if (gyldig()) { if (nokkel()) { S.beskjed = f.message; adr.erstatt(side); } else await visLoggInn(f.message, true); }
    return;
  }
  if (!gyldig()) return;
  if (svar.provd) { fjernLs(BIND); C.meld(T.plProvd(LEVERANDOR[svar.provd][0])); adr.erstatt(side); return; }
  if (svar.koblet) { fjernLs(BIND); C.meld(T.koblet(LEVERANDOR[svar.koblet][0])); adr.erstatt(rlenke('min-side')); return; }
  if (svar.bekreft) { S.sendt = { epost: svar.bekreft, minSide: true, state: svar.state, ventTil: Date.now() + (svar.ventSekunder || 60) * 1000 }; visSendt(true); return; }
  if (svar.trengerEpost) { visTrengerEpost(svar); return; }
  const { arb } = husket();
  fjernLs(BIND);
  await fullfor(svar, arb);
}
/** Leverandøren ga ingen e-postadresse. */
function visTrengerEpost({ trengerEpost: state, leverandor }) {
  C.tittel(T.trengerEpostTittel);
  const feil = feilboks('r-trenger-feil');
  const skjema = h('form', { class: 'r-kort r-smalt', id: 'r-trenger', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const f = skjema.querySelector('#r-epost'), epost = f.value.trim();
    if (!epostOk(epost)) { visFeil(feil, T.ugyldigEpost, f); return; }
    try {
      const svar = await rapi('POST', 'konto/ekstern/epost', { state, bind: bind(), epost });
      S.sendt = { epost, minSide: true, state, ventTil: Date.now() + (svar.ventSekunder || 60) * 1000 };
      if (gyldig()) visSendt(true);
    } catch (x) { visFeil(feil, x); }
  } }, h('h1', { class: 'h1 h1-liten', tabindex: '-1' }, T.trengerEpostTittel), avsnitt(T.trengerEpostTekst(LEVERANDOR[leverandor][0]), 'r-tekst'),
  felt({ id: 'r-epost', etikett: T.epostadresse, type: 'email', plass: T.epostEksempel, maks: 254, autocomplete: 'email' }), feil,
  h('button', { type: 'submit', class: 'knapp r-knapp primar' }, ik('epost'), h('span', {}, T.sendLenke)));
  sett(h('div', { class: 'r-smal-side' }, skjema));
  skjema.querySelector('h1').focus();
}
/** Innloggingen er gjort: husk nøkkelen og gå videre. */
async function fullfor(svar, arb = false) {
  skriv(LS.nokkel, svar.nokkel);
  skriv(LS.epost, svar.kallenavn || svar.epost);
  S.sendt = null;
  C.meld(T.innlogget);
 
  const venter = folgVenter();
  fjernLs(FOLG_VENTER);
  if (venter) {
    try { await C.folgApi('PUT', venter); } catch (f) { C.meld(f.message); }
    adr.erstatt(rlenke('favoritter'));
    return;
  }
  // Fjern lenken fra adressen og historikken (den er brukt).
  const til = svar.minSide && !arb ? rlenke('min-side') : svar.arbeidsomrade ? rlenke(svar.arbeidsomrade) : '#/roller';
  if (adr.naa() === til) C.vis(); else adr.erstatt(til); // Min side viser innloggingen på sin egen adresse
}
async function visLoggInn(melding = '', minSide = false) {
  const maater = await hentMaater();
  if (!gyldig()) return;
  const { leverandorer } = maater;
  minSide = minSide || folgVenter() !== null;
  settKonto(nokkel() ? 'inne' : 'ute');
  C.tittel(T.loggInnTittel);
  if (S.sendt) return visSendt();
  const feil = feilboks('r-logginn-feil');
  const skjema = h('form', { class: 'r-kort r-smalt', id: 'r-logginn', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const epost = skjema.querySelector('#r-epost').value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(epost)) { visFeil(feil, T.ugyldigEpost, skjema.querySelector('#r-epost')); return; }
    if (e.submitter?.id === 'r-send-lenke') { await sendLenke(epost, feil, skjema.querySelector('#r-send-lenke'), minSide); return; }
    const pw = skjema.querySelector('#r-passord');
    if (!pw.value) { visFeil(feil, T.passordMangler, pw); return; }
    const btn = skjema.querySelector('#r-passord-inn');
    btn.disabled = true;
    try { await fullfor(await rapi('POST', 'konto/passord/inn', { epost, passord: pw.value }), !minSide); } catch (f) { visFeil(feil, f, f.kode === 'passord' ? pw : null); btn.disabled = false; }
  } },
  h('h1', { class: 'h1 h1-liten', tabindex: '-1' }, minSide ? T.loggInn : T.loggInnTittel),
  avsnitt(minSide ? T.loggInnMinSide : T.loggInnIngressFlere, 'r-tekst'),
  melding ? h('p', { class: 'r-merknad', role: 'status' }, melding) : null,
  leverandorer.length ? h('div', { class: 'r-lev' }, leverandorer.map((l) => h('button', { type: 'button', class: `knapp r-knapp sekundar r-lev-knapp r-lev-${l}`, onclick: async () => {
    try { await startEkstern(l, false, !minSide); } catch (f) { visFeil(feil, f); }
  } }, levLogo(l), h('span', {}, T.fortsettMed(LEVERANDOR[l][0]))))) : null,
  leverandorer.length ? h('p', { class: 'r-eller' }, h('span', {}, T.eller)) : null,
  felt({ id: 'r-epost', etikett: T.epostadresse, type: 'email', plass: T.epostEksempel, maks: 254, autocomplete: 'username' }),
  felt({ id: 'r-passord', etikett: T.passord, type: 'password', maks: 200, autocomplete: 'current-password' }),
  feil,
  h('button', { type: 'submit', class: 'knapp r-knapp primar', id: 'r-passord-inn' }, ik('laas'), h('span', {}, T.loggInn)),
  h('button', { type: 'submit', class: 'knapp r-knapp sekundar', id: 'r-send-lenke' }, ik('epost'), h('span', {}, T.nyEllerGlemt)),
  avsnitt(T.nyEllerGlemtHjelp, 'r-hjelp'),
  h('p', { class: 'r-hjelp', id: 'r-godtar' }, T.godtarForan, h('a', { href: '#/vilkar' }, T.godtarVilkar), T.godtarMidt, h('a', { href: '#/personvern' }, T.godtarPersonvern), '.'));
  sett(h('div', { class: 'r-smal-side' }, skjema,
    h('aside', { class: 'r-kort r-forklaring', 'aria-labelledby': 'r-hvorfor' }, h('h2', { class: 'r-seksjon-tittel', id: 'r-hvorfor' }, T.hvorforEpost), avsnitt(T.hvorforEpostTekst, 'r-liten'),
      leverandorer.length ? avsnitt(T.hvaLeverandorenGir(new Intl.ListFormat('nb', { type: 'disjunction' }).format(leverandorer.map((l) => LEVERANDOR[l][0]))), 'r-liten') : null)));
}
async function sendLenke(epost, feil, btn, minSide = false) {
  if (btn) btn.disabled = true;
  try {
    const svar = await rapi('POST', 'konto/lenke', { epost, ...(minSide ? { til: 'min-side' } : {}) });
    S.sendt = { epost, minSide, ventTil: Date.now() + (svar.ventSekunder || 60) * 1000 };
    if (!gyldig()) return;
    visSendt(true);
  } catch (f) {
    visFeil(feil, f);
    if (btn) btn.disabled = false;
  }
}
let sendtTimer = 0;
function visSendt(nytt = false) {
  const s = S.sendt;
  const feil = feilboks('r-sendt-feil');
  const paaNytt = knapp(T.sendPaaNytt, { id: 'r-send-igjen', onclick: async () => {
    paaNytt.disabled = true;
    try {
      const svar = s.state ? await rapi('POST', 'konto/ekstern/epost', { state: s.state, bind: bind(), epost: s.epost })
        : await rapi('POST', 'konto/lenke', { epost: s.epost, ...(s.minSide ? { til: 'min-side' } : {}) });
      s.ventTil = Date.now() + (svar.ventSekunder || 60) * 1000;
      C.meld(T.sendtPaaNytt);
      visFeil(feil, null);
    } catch (f) { visFeil(feil, f); }
    tikk();
  } });
  const tikk = () => {
    clearTimeout(sendtTimer);
    const rest = Math.ceil((s.ventTil - Date.now()) / 1000);
    paaNytt.disabled = rest > 0;
    paaNytt.lastChild.textContent = rest > 0 ? T.sendPaaNyttOm(rest) : T.sendPaaNytt;
    if (rest > 0 && document.body.contains(paaNytt)) sendtTimer = setTimeout(tikk, 1000);
  };
  sett(h('div', { class: 'r-smal-side' },
    h('div', { class: 'r-kort r-smalt', id: 'r-sendt' },
      h('h1', { class: 'h1 h1-liten', tabindex: '-1' }, T.sendtTittel),
      h('p', { class: 'r-epost-vist' }, s.epost),
      avsnitt(s.state ? T.bekreftTekst : T.sendtTekst, 'r-tekst'),
      s.state ? null : avsnitt(T.sendtLikt, 'r-hjelp'),
      feil,
      h('div', { class: 'r-knapperad' }, paaNytt, knapp(T.brukAnnenEpost, { id: 'r-annen-epost', onclick: async () => { S.sendt = null; await visLoggInn('', s.minSide); midt().querySelector('#r-epost')?.focus(); } }))),
    h('aside', { class: 'r-kort r-forklaring', 'aria-labelledby': 'r-ikkefaatt' }, h('h2', { class: 'r-seksjon-tittel', id: 'r-ikkefaatt' }, T.ikkeFaattTittel), punkter(T.ikkeFaattPunkter, 'r-punkter r-liten'))));
  tikk();
  if (nytt) { const hd = midt().querySelector('.h1'); if (hd) hd.focus(); }
}

/* ---------- engangslenke ---------- */
async function visInn(token) {
  settKonto('ute');
  sett(h('p', { class: 'henter' }, T.innlogger));
  if (!S.brukt.has(token)) S.brukt.set(token, rapi('POST', 'konto/inn', { token: token || '', ...(bind() ? { bind: bind() } : {}) }));
  let svar;
  try {
    svar = await S.brukt.get(token);
  } catch (f) {
    if (!gyldig()) return;
    return visLenkeFeil(f);
  }
  if (!gyldig()) return;
  if (svar.velgPassord) { S.brukt.delete(token); return visVelgPassord(token, svar.velgPassord, svar.kallenavn); }
  const { arb } = husket();
  fjernLs(BIND);
  await fullfor(svar, arb);
}
const kallenavnFelt = (verdi) => felt({ id: 'r-kallenavn', etikett: T.kallenavn, verdi, maks: 40, autocomplete: 'nickname', hjelp: T.kallenavnHjelp });
/** Ny bruker eller glemt passord: lenken brukes først når passordet er valgt. */
function visVelgPassord(token, epost, kallenavn) {
  C.tittel(T.velgPassordTittel);
  const feil = feilboks('r-velg-feil');
  const skjema = h('form', { class: 'r-kort r-smalt', id: 'r-velg', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const pw = skjema.querySelector('#r-nytt-passord'), btn = skjema.querySelector('button[type=submit]');
    if ([...pw.value].length < 12) { visFeil(feil, T.passordKort, pw); return; }
    btn.disabled = true;
    try { await fullfor(await rapi('POST', 'konto/inn', { token, passord: pw.value, kallenavn: skjema.querySelector('#r-kallenavn').value })); } catch (f) {
      if (!gyldig()) return;
      if (['brukt', 'utlopt', 'ugyldig'].includes(f.kode)) { visLenkeFeil(f); midt().querySelector('h1').focus(); return; }
      visFeil(feil, f, f.kode === 'passord' ? pw : null); btn.disabled = false;
    }
  } }, h('h1', { class: 'h1 h1-liten', tabindex: '-1' }, T.velgPassordTittel), h('p', { class: 'r-epost-vist' }, epost), avsnitt(T.velgPassordTekst, 'r-tekst'),
  h('input', { type: 'text', autocomplete: 'username', value: epost, hidden: true, 'aria-hidden': 'true' }),
  felt({ id: 'r-nytt-passord', etikett: T.passordNytt, type: 'password', maks: 200, autocomplete: 'new-password', hjelp: T.passordHjelp }), kallenavnFelt(kallenavn), feil,
  h('button', { type: 'submit', class: 'knapp r-knapp primar' }, ik('laas'), h('span', {}, T.velgPassordKnapp)));
  sett(h('div', { class: 'r-smal-side' }, skjema));
  skjema.querySelector('h1').focus();
}
function visLenkeFeil(f) {
  const v = f.kode === 'utlopt' ? [T.lenkeUtloptTittel, T.lenkeUtloptTekst] : f.kode === 'brukt' ? [T.lenkeBruktTittel, T.lenkeBruktTekst] : [T.lenkeUgyldigTittel, f.status === 404 ? T.lenkeUgyldigTekst : f.message];
  C.tittel(v[0]);
  const feil = feilboks('r-nylenke-feil');
  const skjema = h('form', { class: 'r-kort r-smalt r-lenkefeil', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const epost = skjema.querySelector('#r-epost').value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(epost)) { visFeil(feil, T.ugyldigEpost, skjema.querySelector('#r-epost')); return; }
    await sendLenke(epost, feil, skjema.querySelector('button[type=submit]'), f.data?.minSide === true);
  } },
  h('h1', { class: 'h1 h1-liten feil-tittel', tabindex: '-1' }, v[0]), avsnitt(v[1], 'r-tekst'),
  felt({ id: 'r-epost', etikett: T.epostadresse, type: 'email', plass: T.epostEksempel, maks: 254, autocomplete: 'email' }), feil,
  h('div', { class: 'r-knapperad' }, h('button', { type: 'submit', class: 'knapp r-knapp primar' }, ik('epost'), h('span', {}, T.sendNyLenke)),
    lenkeKnapp(T.tilForsiden, '#/roller')));
  sett(h('div', { class: 'r-smal-side' }, skjema));
}

/* ---------- favoritter og varsler ---------- */
const FOLG_VENTER = 'navigator-folg-venter';
/** Favoritten eller varselet som ble valgt før innloggingen (settes i app.js). Gjelder i én time. */
function folgVenter() {
  try { const { tid, ...v } = JSON.parse(les(FOLG_VENTER)); return Date.now() - tid < 3600000 ? v : null; } catch { return null; }
}
async function visFavoritter() {
  C.tittel(T.folgTittel);
  let d;
  let varsler = [];
  try { [d, varsler] = await Promise.all([C.hentFolger(), C.hentVarsler().catch(() => [])]); } catch (f) { if (f.status !== 401) throw f; glemLokalt(); }
  if (!gyldig()) return;
  if (!d || !d.hyppighet) { settKonto('ute'); return visLoggInn(T.ikkeInnloggetFeil, true); }
  settKonto('inne');
  const rad = (p) => h('li', { class: 'r-kort r-folg' },
    h('div', {}, overlinje(C.typeNavn[p.type], '', TYPEIKON[p.type] ? p.type : null), p.navn ? h('a', { href: C.lenke(p.type, p.id), ...(p.type === 'tjeneste' && tjLang(p.id)) }, p.navn) : h('span', {}, `${p.id} (${T.finnesIkke})`)),
    h('div', { class: 'til-kart', html: C.folgKnapper(p.type, p.id, p.navn || p.id) }));
  sett(...msTopp('favoritter', antallUleste(varsler)), h('h2', { class: 'skjult' }, T.folgTittel), avsnitt(T.folgIngress, 'r-tekst'),
    d.punkter.length ? h('ul', { class: 'r-wsliste', id: 'r-folger' }, d.punkter.map(rad)) : avsnitt(T.folgTom, 'r-tekst'),
    h('p', {}, h('a', { href: rlenke('min-side', 'varselvalg') }, T.folgValg)));
}
function visVarslerAv(token) {
  settKonto(nokkel() ? 'inne' : 'ute');
  C.tittel(T.avmeldTittel);
  const feil = feilboks('r-avmeld-feil');
  const btn = knapp(T.avmeldKnapp, { klasse: 'primar', id: 'r-avmeld', onclick: async () => {
    try { await rapi('POST', 'konto/varsler-av', { token: token || '' }); } catch (f) { visFeil(feil, f); return; }
    kvittering(T.avmeldTittel, T.avmeldt);
  } });
  sett(h('div', { class: 'r-smal-side' }, h('div', { class: 'r-kort r-smalt' }, h('h1', { class: 'h1 h1-liten', tabindex: '-1' }, T.avmeldTittel), avsnitt(T.avmeldTekst, 'r-tekst'), feil, btn)));
}
function kvittering(tittel, tekst) {
  sett(h('div', { class: 'r-smal-side' }, h('div', { class: 'r-kort r-smalt', id: 'r-kvittering' }, h('h1', { class: 'h1 h1-liten', tabindex: '-1' }, tittel), avsnitt(tekst, 'r-tekst'), lenkeKnapp(T.tilUtforsk, '#/'))));
  midt().querySelector('.h1').focus();
}

/* ---------- tilbakemelding ---------- */
async function visTilbakemelding(token) {
  settKonto(nokkel() ? 'inne' : 'ute');
  C.tittel(T.tmTittel);
  const feil = feilboks('r-tm-feil');
  if (token) {
    sett(h('p', { class: 'henter' }, T.tmSender));
    if (!S.brukt.has(token)) S.brukt.set(token, rapi('POST', 'tilbakemelding/bekreft', { token }));
    try { await S.brukt.get(token); } catch (f) {
      if (f.status === 0 || f.status >= 500) S.brukt.delete(token); // kan prøves igjen
      if (gyldig()) feilSide(f);
      return;
    }
    if (gyldig()) kvittering(T.tmTakk, T.tmSendt);
    return;
  }
  const inne = nokkel() !== '';
  const skjema = h('form', { class: 'r-kort r-smalt', id: 'r-tm', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const [tekst, epost] = [skjema.querySelector('#r-tm-tekst'), skjema.querySelector('#r-epost')];
    if (!tekst.value.trim()) { visFeil(feil, T.tmTom, tekst); return; }
    if (epost && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(epost.value.trim())) { visFeil(feil, T.ugyldigEpost, epost); return; }
    const btn = skjema.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const svar = await rapi('POST', 'tilbakemelding', { tekst: tekst.value, ...(epost ? { epost: epost.value.trim() } : {}) });
      if (gyldig()) kvittering(svar.bekreft ? T.sendtTittel : T.tmTakk, svar.bekreft ? T.tmBekreft : T.tmSendt);
    } catch (f) { visFeil(feil, f); btn.disabled = false; }
  } },
  h('h1', { class: 'h1 h1-liten', tabindex: '-1' }, T.tmTittel), avsnitt(T.tmIngress, 'r-tekst'),
  felt({ id: 'r-tm-tekst', etikett: T.tmFelt, flerlinje: true, maks: 5000 }),
  inne ? null : felt({ id: 'r-epost', etikett: T.epostadresse, type: 'email', plass: T.epostEksempel, maks: 254, autocomplete: 'email', hjelp: T.tmEpostHjelp }),
  feil, h('button', { type: 'submit', class: 'knapp r-knapp primar', id: 'r-tm-send' }, ik('epost'), h('span', {}, T.tmSend)));
  skjema.querySelector('textarea').rows = 8;
  sett(h('div', { class: 'r-smal-side' }, skjema,
    h('aside', { class: 'r-kort r-forklaring', 'aria-labelledby': 'r-tm-om' }, h('h2', { class: 'r-seksjon-tittel', id: 'r-tm-om' }, T.tmOmTittel), avsnitt(T.tmOm, 'r-liten'))));
}

/* ---------- e-postene løsningen sender ---------- */
async function visEposter() {
  settKonto(nokkel() ? 'inne' : 'ute');
  C.tittel(T.epTittel);
  const { eposter } = await rapi('GET', 'eposter');
  if (!gyldig()) return;
  sett(h('h1', { class: 'h1', tabindex: '-1' }, T.epTittel), avsnitt(T.epIngress, 'ingress r-ingress'),
    h('div', { class: 'r-eposter', id: 'r-eposter' }, eposter.map((e) => h('details', { class: 'r-kort' }, h('summary', { lang: 'no' }, e.tittel), h('p', { class: 'r-tekst' }, h('strong', {}, `${T.epEmne}: `), h('span', { lang: 'no' }, e.emne)), h('pre', { lang: 'no' }, e.tekst)))));
}

/* ---------- Min side ---------- */
/** Overskriften og fanene på Min side. */
function msTopp(aktiv, antall) {
  const fane = (id, href, i, ...tekst) => h('a', { href, class: 'r-fane', 'aria-current': aktiv === id ? 'page' : null }, ik(i), h('span', {}, tekst));
  return [h('div', { class: 'r-ms-topp' }, h('h1', { class: 'h1 r-ms-tittel', tabindex: '-1' }, T.msTittel), knapp(T.loggUt, { klasse: 'sekundar r-ms-ut', onclick: loggUt })),
    h('nav', { class: 'r-faner r-ms-faner', 'aria-label': T.msTittel }, fane('oversikt', rlenke('min-side'), 'hjem', T.msOversikt),
      fane('mine', rlenke('mine'), 'mappe', T.msArbeidsomrader), fane('favoritter', rlenke('favoritter'), 'stjerne', T.msFavoritter),
      fane('varsler', rlenke('min-side', 'varsler'), 'bjelle', T.vaTittel, antall ? h('span', { class: 'r-ms-antall' }, String(antall)) : null), fane('varselvalg', rlenke('min-side', 'varselvalg'), 'tannhjul', T.vvTittel))];
}
const antallUleste = (liste) => liste.filter((x) => !x.lest).length;
/** Kjører hent() for en side som krever innlogging. null: siden er byttet, eller innloggingen vises i stedet. */
async function msHent(hent) {
  C.tittel(T.msTittel);
  if (!nokkel()) { settKonto('ute'); await visLoggInn('', true); return null; }
  let d;
  try { d = await hent(); } catch (f) { if (f.status !== 401) throw f; glemLokalt(); if (gyldig()) await visLoggInn(T.ikkeInnloggetFeil, true); return null; }
  if (!gyldig()) return null;
  settKonto('inne');
  return d;
}
async function visVarsler() {
  const liste = await msHent(() => C.hentVarsler(true));
  if (!liste) return;
  const svar = (x, godta) => async () => {
    try { await rapi('POST', 'konto/invitasjon', { arbeidsomrade: x.krever.arbeidsomrade, godta }); } catch (f) { C.meld(f.message); }
    if (!gyldig()) return;
    C.meld(godta ? T.vaGodtatt : T.vaAvslatt);
    await visVarsler();
    if (gyldig() && document.activeElement === document.body) (document.querySelector('#r-krever-t, .r-va-dag') ?? document.querySelector('#innhold h1'))?.focus(); // knappen er borte: videre til neste invitasjon eller varslene
  };
  const rad = (x) => h('li', { class: x.lest ? 'varsel-lest' : null, html: C.varselRad(x) });
  const kort = (...barn) => h('section', { class: 'r-kort r-ms-smal' }, ...barn);
  const krever = liste.filter((x) => x.krever), resten = liste.filter((x) => !x.krever);
  const dager = [...new Set(resten.map((x) => C.varselDag(x.tid)))];
  sett(...msTopp('varsler', antallUleste(liste)),
    krever.length ? h('section', { class: 'r-kort r-ms-smal r-krever', 'aria-labelledby': 'r-krever-t' }, h('h2', { class: 'r-h2', id: 'r-krever-t', tabindex: '-1' }, T.vaKrever), h('ul', { class: 'varsel-liste' }, krever.map((x) => {
      const li = rad(x);
      li.querySelector('a').replaceWith(h('strong', {}, x.tittel));
      li.querySelector('div').append(h('div', { class: 'r-knapperad' }, knapp(T.vaGodta, { klasse: 'primar', aria: `${T.vaGodta}: ${x.tittel}`, onclick: svar(x, true) }), knapp(T.vaAvslaa, { aria: `${T.vaAvslaa}: ${x.tittel}`, onclick: svar(x, false) })));
      return li;
    }))) : null,
    h('div', { class: 'r-ms-smal r-va-linje' }, h('p', { class: 'r-mini' }, T.vaSlettes), resten.some((x) => !x.lest) ? h('button', { type: 'button', class: 'knapp r-knapp sekundar liten', 'data-les-alle': '' }, T.vaLesAlle) : null),
    resten.length ? kort(...dager.flatMap((d) => [h('h2', { class: 'r-va-dag', tabindex: '-1' }, d), h('ul', { class: 'varsel-liste' }, resten.filter((x) => C.varselDag(x.tid) === d).map(rad))])) : krever.length ? null : kort(avsnitt(T.vaTom, 'r-tekst')));
}
const varselNokkel = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
/** Slår på varsler i denne nettleseren. Kalles bare fra knappen, så spørsmålet fra nettleseren aldri kommer av seg selv. */
async function nettleserPaa(n) {
  if (await Notification.requestPermission() !== 'granted') return;
  await navigator.serviceWorker.register(adr.ROT + 'sw.js');
  const reg = await navigator.serviceWorker.ready;
  await (await reg.pushManager.getSubscription())?.unsubscribe(); // kan høre til en eldre innlogging eller nøkkel
  const a = (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: varselNokkel(n) })).toJSON();
  await rapi('POST', 'konto/nettleser', { endepunkt: a.endpoint, p256dh: a.keys.p256dh, auth: a.keys.auth });
}
async function nettleserAv() {
  await rapi('DELETE', 'konto/nettleser', {});
  const reg = await navigator.serviceWorker.getRegistration(adr.ROT);
  await (await reg?.pushManager.getSubscription())?.unsubscribe();
}
async function visVarselvalg() {
  const d = await msHent(() => Promise.all([rapi('GET', 'konto/varselvalg'), C.hentVarsler()]));
  if (!d) return;
  const [v, liste] = d;
  const lagret = async (f) => { try { await f(); C.meld(T.folgLagret); return true; } catch (e) { C.meld(e.message); return false; } };
  const celle = (type, kanal, tittel) => h('td', {}, h('span', { class: 'r-vv-kanal', 'aria-hidden': 'true' }, T.vvKanal[kanal]), v.valg[type][kanal] === null || kanal === 'side' ? T.vvAlltid
    : h('input', { type: 'checkbox', checked: v.valg[type][kanal], 'aria-label': `${tittel}: ${T.vvKanal[kanal]}`, onchange: async (e) => {
      const b = e.target;
      if (!await lagret(() => rapi('PUT', 'konto/varselvalg', { type, kanal, paa: b.checked }))) b.checked = !b.checked;
    } }));
  const frekvens = (verdi, tekst) => h('label', { class: 'radio' }, h('input', { type: 'radio', name: 'r-hyppighet', value: verdi, checked: v.hyppighet === verdi, onchange: () => lagret(() => C.folgApi('PUT', { hyppighet: verdi })) }), h('span', { class: 'radio-tittel' }, tekst));
  const stottes = v.nokkel && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const paa = stottes && v.her && Notification.permission === 'granted';
  const status = paa ? T.vvPaa : stottes ? Notification.permission === 'denied' ? T.vvBlokkert : T.vvAv : /iPhone|iPad/.test(navigator.userAgent) ? T.vvIphone : T.vvStottesIkke;
  const bryter = async (e) => {
    e.currentTarget.disabled = true;
    await (paa ? nettleserAv() : nettleserPaa(v.nokkel)).catch((f) => C.meld(f.status ? f.message : T.vvFeilet));
    if (gyldig()) await visVarselvalg();
  };
  const proveFeil = feilboks('r-prove-feil'), proveOk = h('p', { class: 'r-tekst', role: 'status' });
  const prove = async (e) => {
    e.preventDefault();
    proveOk.textContent = '';
    const felt = e.target.querySelector('input');
    try {
      const { tid } = await rapi('POST', 'konto/provevarsel', { minutter: felt.value === '' ? null : Number(felt.value) });
      visFeil(proveFeil, null);
      proveOk.textContent = Number(felt.value) ? T.vvProveKl(tid.slice(11, 16).replace(':', '.')) : T.vvProveSendt;
    } catch (f) { visFeil(proveFeil, f, f.kode === 'felt' ? felt : null); }
  };
  const kort = (id, tittel, ...barn) => h('section', { class: 'r-kort r-ms-smal', 'aria-labelledby': id }, h('h2', { class: 'r-h2', id }, tittel), ...barn);
  sett(...msTopp('varselvalg', antallUleste(liste)),
    kort('r-vv-t', T.vvHva, h('table', { class: 'r-vv' }, h('thead', {}, h('tr', {}, h('td', {}), ['side', 'epost', 'nettleser'].map((k) => h('th', { scope: 'col' }, T.vvKanal[k])))),
      h('tbody', {}, Object.entries(T.vvTyper).filter(([type]) => v.valg[type]).map(([type, tittel]) => h('tr', {}, h('th', { scope: 'row' }, tittel), celle(type, 'side'), celle(type, 'epost', tittel), celle(type, 'nettleser', tittel)))))),
    kort('r-vv-e', T.vvKanal.epost, h('div', { class: 'radio-rad', role: 'radiogroup', 'aria-labelledby': 'r-vv-e' }, frekvens('daglig', T.folgDaglig), frekvens('ukentlig', T.folgUkentlig))),
    kort('r-vv-n', T.vvNettleser, avsnitt(status, 'r-tekst'), stottes && Notification.permission !== 'denied' ? knapp(paa ? T.vvSlaaAv : T.vvSlaaPaa, { klasse: paa ? 'sekundar' : 'primar', id: 'r-vv-bryter', onclick: bryter }) : null,
      v.noen ? h('form', { class: 'r-prove', novalidate: true, onsubmit: prove }, h('label', { for: 'r-prove-min' }, T.vvProveVent),
        h('input', { type: 'number', id: 'r-prove-min', class: 'r-felt', min: '0', max: '15', step: '1', value: '0', inputmode: 'numeric' }), h('button', { type: 'submit', class: 'knapp r-knapp sekundar' }, T.vvProve), proveFeil, proveOk) : null));
}
async function visMinSide() {
  const d = await msHent(() => Promise.all([rapi('GET', 'konto'), C.hentFolger(), rapi('GET', 'konto/nytt'), C.hentInnlegg().then((i) => i.innlegg).catch(() => []), C.hentVarsler().catch(() => [])]));
  if (!d) return;
  const [k, folger, nytt, innlegg, varsler] = d;
  skriv(LS.epost, k.kallenavn || k.epost);
  S.sendt = null;
  settKonto('inne');
  const feil = feilboks('r-ms-feil');
  const kort = (id, tittel, ...barn) => h('section', { class: 'r-kort r-seksjon', id, 'aria-labelledby': id + '-t' }, h('h2', { class: 'r-h2', id: id + '-t' }, tittel), ...barn);
  const favoritter = folger.punkter.map((p) => h('li', {}, h('span', { class: 'r-ik', 'aria-hidden': 'true', html: C.kloss(p.type, 'kl-lys') }),
    h('div', {}, p.navn ? h('a', { href: C.lenke(p.type, p.id), ...(p.type === 'tjeneste' && tjLang(p.id)) }, p.navn) : p.id, h('span', { class: 'r-mini' }, [C.typeNavn[p.type], p.varsel ? T.msVarsel : null].filter(Boolean).join(' · ')))));
  const fjernKonto = async () => {
    if (!await dialog({ tittel: T.bFjernEpost, tekst: T.bFjernEpostTekst, knapp: T.bFjernEpostKnapp })) return;
    try { await rapi('DELETE', 'konto', {}); glemLokalt(); fjernLs(LS.sist); C.meld(T.epostFjernet); adr.gaa('#/'); } catch (f) { visFeil(feil, f); }
  };
  const beskjed = S.beskjed;
  S.beskjed = null;
  sett(...msTopp('oversikt', antallUleste(varsler)),
    beskjed ? h('p', { class: 'r-merknad', role: 'status' }, beskjed) : null,
    h('div', { class: 'r-ms' },
      h('div', {},
        kort('r-ms-nytt', T.msNytt, h('div', { html: C.nyttForDeg(nytt.linjer, innlegg) }), nytt.folger ? null : avsnitt(T.msFolgNoe, 'r-hjelp'),
          h('p', {}, h('a', { href: '#/endringer' }, T.msAlleEndringer)))),
      h('div', {},
        kort('r-ms-folger', T.folgTittel, favoritter.length ? h('ul', { class: 'r-ms-liste' }, favoritter.slice(0, 8)) : avsnitt(T.msIngenFavoritter, 'r-tekst'),
          favoritter.length ? h('p', {}, h('a', { href: rlenke('favoritter') }, favoritter.length > 8 ? T.msAlleFavoritter(favoritter.length) : T.msEndreFavoritter)) : null),
        kort('r-ms-arb', T.arbeidsomrade, k.arbeidsomrader.length ? h('ul', { class: 'r-ms-liste' }, k.arbeidsomrader.map((w) => h('li', {}, ik('mappe'), h('div', {}, h('a', { href: rlenke(w.id) }, w.navn), h('span', { class: 'r-mini' }, `${w.rolle === 'eier' ? T.eier : T.redaktor} · ${T.roller(w.roller)}`))))) : avsnitt(T.msIngenArb, 'r-tekst'),
          h('p', {}, h('a', { href: rlenke('mine') }, T.nyttTittel))),
        k.bruk ? kort('r-ms-bruk', T.msBruk, h('dl', { class: 'r-ms-tall' }, Object.entries(T.msBrukTall).map(([n, t]) => h('div', {}, h('dt', {}, t), h('dd', {}, String(k.bruk[n]))))),
          k.bruk.eiere.length ? h('ul', { class: 'r-ms-liste' }, k.bruk.eiere.map((e) => h('li', {}, ik('konto'), h('div', {}, [e.kallenavn, e.epost || T.msBrukUkjent].filter(Boolean).join(' · '),
            h('span', { class: 'r-mini' }, T.msBrukEier(e.profiler, new Date(e.endret).toLocaleDateString('nb-NO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Oslo' }))))))) : null, avsnitt(T.msBrukHjelp, 'r-mini')) : null,
        k.bruk ? kort('r-ms-drift', T.msDrift, h('p', {}, h('a', { href: rlenke('kall') }, T.klTittel)), h('p', {}, h('a', { href: rlenke('palogging') }, T.plTittel))) : null,
        k.innlogging ? innloggingKort(k, kort) : null,
        kort('r-ms-konto', T.msKonto, avsnitt(T.innloggetSom(k.epost), 'r-tekst'),
          h('form', { class: 'r-ms-kallenavn', novalidate: true, onsubmit: async (e) => {
            e.preventDefault();
            try {
              k.kallenavn = (await rapi('PUT', 'konto/kallenavn', { kallenavn: e.target.querySelector('#r-kallenavn').value })).kallenavn;
              skriv(LS.epost, k.kallenavn || k.epost);
              if (gyldig()) settKonto('inne');
              visFeil(feil, null);
              C.meld(T.kallenavnLagret);
            } catch (f) { visFeil(feil, f); }
          } }, kallenavnFelt(k.kallenavn), h('button', { type: 'submit', class: 'knapp r-knapp sekundar' }, h('span', {}, T.kallenavnLagre))), feil, h('div', { class: 'r-knapperad' }, knapp(T.loggUt, { onclick: loggUt }), knapp(T.fjernMinEpost, { klasse: 'fare', id: 'r-fjern-epost', onclick: fjernKonto })), avsnitt(T.fjernEpostHjelp, 'r-mini')))));
}
/* ---------- kall mot Altinn (bare den som driver nettstedet) ---------- */
async function visKall() {
  C.tittel(T.klTittel);
  if (!nokkel()) return visLoggInn(T.ikkeInnloggetFeil, true);
  let alle;
  try { alle = (await rapi('GET', 'konto/kall')).kjoringer; } catch (f) { if (f.status !== 401) throw f; glemLokalt(); if (gyldig()) return visLoggInn(T.ikkeInnloggetFeil, true); return; }
  if (!gyldig()) return;
  settKonto('inne');
  const kat = Object.keys(T.klKat);
  const sum = (o) => kat.reduce((s, x) => s + (o[x] || 0), 0);
  const celle = (n, t) => h('td', {}, n.toLocaleString('nb-NO'), h('span', { class: 'r-mini' + (t ? ' r-kl-treff' : '') }, t === null ? '–' : T.klTreff(t)));
  const rad = (navn, under, { kall, treff }) => h('tr', {}, h('th', { scope: 'row' }, navn, h('span', { class: 'r-mini' }, under)),
    celle(sum(kall), treff && sum(treff)), kat.map((x) => celle(kall[x] || 0, treff && treff[x])));
  const tabell = (id, tittel, rader) => h('div', { class: 'r-tabellramme', tabindex: '0', role: 'region', 'aria-label': tittel }, h('table', { class: 'r-loggtabell r-kl', id }, h('caption', { class: 'skjult' }, tittel),
    h('thead', {}, h('tr', {}, h('td', {}), [T.klSum, ...Object.values(T.klKat)].map((x) => h('th', { scope: 'col' }, x)))), h('tbody', {}, rader)));
  const uke = alle.filter((x) => Date.now() - Date.parse(x.slutt) < 7 * 864e5);
  /** Summen av kall eller treff for flere kjøringer, eller null når ingen av dem har tall. */
  const samlet = (l, felt) => { const m = l.filter((x) => x[felt]); return m.length ? Object.fromEntries(kat.map((x) => [x, m.reduce((s, y) => s + (y[felt][x] || 0), 0)])) : null; };
  const typer = Object.keys(T.klType).map((t) => [t, uke.filter((x) => x.type === t)]).filter(([, l]) => l.length);
  const kjoring = (x) => rad(new Date(x.slutt).toLocaleString('nb-NO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Oslo' }),
    T.klType[x.type] + (x.lyktes ? '' : ` · ${T.klFeilet}`), x);
  const flere = alle.length > 50 ? knapp(T.klVisAlle(alle.length), { klasse: 'sekundar', id: 'r-kl-alle', onclick: () => {
    const nye = alle.slice(50).map(kjoring);
    document.querySelector('#r-kl-logg tbody').append(...nye);
    flere.remove();
    nye[0].tabIndex = -1;
    nye[0].focus();
  } }) : null;
  sett(smuler([{ tekst: T.msTittel, href: rlenke('min-side') }, { tekst: T.klTittel }]),
    h('h1', { class: 'h1', tabindex: '-1' }, T.klTittel), avsnitt(T.klIngress, 'ingress r-ingress'),
    alle.length ? [typer.length ? [h('h2', { class: 'r-h2' }, T.klUke), tabell('r-kl-uke', T.klUke, typer.map(([t, l]) => rad(T.klType[t], T.klGanger(l.length), { kall: samlet(l, 'kall'), treff: samlet(l, 'treff') })))] : null,
      h('h2', { class: 'r-h2' }, T.klKjoringer), tabell('r-kl-logg', T.klKjoringer, alle.slice(0, 50).map(kjoring)), flere] : avsnitt(T.klTom, 'r-tekst'),
    avsnitt(T.klHjelp, 'r-mini'));
}

/* ---------- nøklene til Google, Microsoft og Facebook (bare den som driver nettstedet) ---------- */
async function visPalogging() {
  C.tittel(T.plTittel);
  const d = await msHent(() => rapi('GET', 'konto/leverandorer'));
  if (!d) return;
  C.tittel(T.plTittel);
  const beskjed = S.beskjed;
  S.beskjed = null;
  const bekreftFeil = feilboks('r-pl-bekreft-feil');
  const ulagret = (rot) => [...rot.querySelectorAll('.r-passord-skjema input')].some((x) => x.value !== x.defaultValue);
  const kort = (l) => {
    const [navn] = LEVERANDOR[l.id], id = 'r-pl-' + l.id, feil = feilboks(id + '-feil');
    /** Gjør endringen og tegner kortet på nytt. De andre kortene kan ha noe som ikke er lagret. felt: feltene serveren kan klage på. */
    const endre = async (metode, kropp, melding, felt = {}) => {
      let n;
      try { n = await rapi(metode, 'konto/leverandorer/' + l.id, kropp); } catch (f) {
        visFeil(feil, f.kode === 'fersk' ? T.plBekreft : f, felt[f.kode]);
        if (f.kode === 'fersk') feil.append(knapp(T.sendLenke, { ikon: 'epost', onclick: (e) => sendLenke(d.epost, feil, e.currentTarget, true) }));
        return;
      }
      C.meld(melding);
      if (!gyldig()) return;
      boks.replaceWith(kort(n.leverandorer.find((x) => x.id === l.id)));
      document.getElementById(id).focus();
    };
    const retur = h('input', { id: id + '-retur', class: 'felt r-felt', readonly: true, value: l.retur, 'aria-describedby': id + '-retur-hjelp' });
    const skjema = h('form', { class: 'r-passord-skjema', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const f = Object.fromEntries([...skjema.querySelectorAll('input:not([readonly])')].map((x) => [x.id.split('-').pop(), x]));
      if (f.utloper?.validity.badInput) { visFeil(feil, T.plDatoUgyldig, f.utloper); return; }
      await endre('PUT', Object.fromEntries(Object.entries(f).map(([n, x]) => [n, x.value])), T.plLagret, f);
    } },
    h('div', { class: 'r-feltgruppe' }, h('label', { for: retur.id, class: 'r-etikett' }, T.plRetur), h('div', { class: 'r-pl-retur' }, retur,
      knapp(T.plKopier, { aria: `${T.plKopier} ${navn}`, onclick: async () => { try { await navigator.clipboard.writeText(l.retur); C.meld(T.plKopiert); } catch { retur.select(); C.meld(T.kopierFeil); } } })),
      h('p', { class: 'r-hjelp', id: id + '-retur-hjelp' }, T.plReturHjelp(navn))),
    felt({ id: id + '-klientId', etikett: T.plKlient[l.id], verdi: l.klientId, maks: 500 }),
    felt({ id: id + '-hemmelighet', etikett: T.plHemmelig[l.id], type: 'password', maks: 500, autocomplete: 'new-password',
      hjelp: [l.id === 'microsoft' ? T.plHemmeligMs : '', l.satt ? T.plSatt(dato(l.satt, false)) : ''].filter(Boolean).join(' ') }),
    l.id === 'microsoft' ? felt({ id: id + '-utloper', etikett: T.plUtloper, type: 'date', verdi: l.utloper, hjelp: T.plUtloperHjelp }) : null, feil,
    h('div', { class: 'r-knapperad' }, h('button', { type: 'submit', class: 'knapp r-knapp primar', 'aria-label': `${T.plLagre} ${navn}` }, h('span', {}, T.plLagre)),
      l.klar ? knapp(T.plProv, { aria: `${T.plProv} ${navn}`, onclick: () => (ulagret(document) ? visFeil(feil, T.plUlagret) : startEkstern(l.id, false, false, true).catch((f) => visFeil(feil, f))) }) : null,
      l.satt ? knapp(l.paa ? T.plSlaaAv : T.plSlaaPaa, { aria: `${l.paa ? T.plSlaaAv : T.plSlaaPaa} ${navn}`, onclick: () => (ulagret(skjema) ? visFeil(feil, T.plUlagret) : endre('PUT', { paa: !l.paa }, (l.paa ? T.plSlaattAv : T.plSlaattPaa)(navn))) }) : null,
      l.satt ? knapp(T.fjern, { klasse: 'fare', aria: `${T.fjern} ${navn}`, onclick: async () => {
        if (await dialog({ tittel: T.plBFjern(navn), tekst: l.konfig ? T.plBFjernKonfig : T.plBFjernTekst, knapp: T.fjern })) await endre('DELETE', {}, T.plFjernet(navn));
      } }) : null));
    for (const x of skjema.querySelectorAll('input')) x.defaultValue = x.value;
    const boks = h('section', { class: 'r-kort r-ms-smal', 'aria-labelledby': id }, h('h2', { class: 'r-h2 r-pl-tittel', id, tabindex: '-1' }, levLogo(l.id), navn),
      avsnitt([l.paa ? T.erPaa : T.erAv, !l.satt ? l.konfig && l.klar ? T.plKonfig : T.plIkkeSatt : l.provd ? T.plProvdDato(dato(l.provd, false)) : T.plIkkeProvd].join(' · '), 'r-tekst'), skjema);
    return boks;
  };
  sett(smuler([{ tekst: T.msTittel, href: rlenke('min-side') }, { tekst: T.plTittel }]),
    h('h1', { class: 'h1', tabindex: '-1' }, T.plTittel), avsnitt(T.plIngress, 'ingress r-ingress'),
    beskjed ? h('p', { class: 'r-merknad r-ms-smal', role: 'status' }, beskjed) : null,
    d.fersk ? null : h('div', { class: 'r-kort r-ms-smal', id: 'r-pl-bekreft' }, avsnitt(T.plBekreft, 'r-tekst'), bekreftFeil,
      knapp(T.sendLenke, { ikon: 'epost', onclick: (e) => sendLenke(d.epost, bekreftFeil, e.currentTarget, true) })),
    ...d.leverandorer.map(kort), avsnitt(T.plHjelp, 'r-mini'));
}

/** Kortet «Innlogging»: passord og koblingene. Tegnes på nytt etter hver endring. */
function innloggingKort(k, kort) {
  const boks = h('div', {});
  /** fokus: id-en til knappen som skal ha fokus etterpå. Den som ble brukt, finnes ikke lenger. */
  const tegn = (inn, fokus = null) => {
    const feil = feilboks('r-inn-feil');
    /** Nye innlogginger krever at man nettopp har logget inn. Da sendes en lenke til adressen. */
    const prov = async (f, felt = null) => {
      try { await f(); } catch (x) {
        if (x.kode !== 'fersk') { visFeil(feil, x, x.kode === 'gammelt' ? boks.querySelector('#r-gammelt') : x.kode === 'passord' ? felt : null); return; }
        visFeil(feil, T.ferskTekst);
        feil.append(knapp(T.sendLenke, { ikon: 'epost', id: 'r-fersk', onclick: (e) => sendLenke(k.epost, feil, e.currentTarget, true) }));
      }
    };
    const endre = (metode, sti, kropp, melding, fokus, felt) => prov(async () => { const n = await rapi(metode, sti, kropp); C.meld(melding); if (gyldig()) tegn(n, fokus); }, felt);
    const rad = (ikonEl, navn, status, ...knapper) => h('li', {}, ikonEl, h('div', {}, h('strong', {}, navn), h('span', { class: 'r-mini' }, status)), h('div', { class: 'r-knapperad' }, ...knapper));
    const passordSkjema = () => {
      const s = h('form', { class: 'r-passord-skjema', novalidate: true, onsubmit: async (e) => {
        e.preventDefault();
        const nytt = s.querySelector('#r-nytt-passord'), gammelt = s.querySelector('#r-gammelt');
        if ([...nytt.value].length < 12) { visFeil(feil, T.passordKort, nytt); return; }
        await endre('PUT', 'konto/passord', { passord: nytt.value, ...(gammelt && gammelt.value ? { gammelt: gammelt.value } : {}) }, T.passordLagret, 'r-velg-passord', nytt);
      } }, h('input', { type: 'text', autocomplete: 'username', value: k.epost, hidden: true, 'aria-hidden': 'true' }),
      inn.passord ? felt({ id: 'r-gammelt', etikett: T.passordGammelt, type: 'password', maks: 200, autocomplete: 'current-password', hjelp: T.passordGlemt }) : null,
      felt({ id: 'r-nytt-passord', etikett: T.passordNytt, type: 'password', maks: 200, autocomplete: 'new-password', hjelp: T.passordHjelp }),
      h('div', { class: 'r-knapperad' }, h('button', { type: 'submit', class: 'knapp r-knapp primar' }, h('span', {}, T.passordLagre)), knapp(T.avbryt, { onclick: () => tegn(inn, 'r-velg-passord') })));
      return s;
    };
    boks.replaceChildren(h('ul', { class: 'r-ms-liste r-maater' },
      rad(ik('laas'), T.passord, inn.passord ? T.erPaa : T.erAv,
        knapp(inn.passord ? T.passordEndre : T.passordVelg, { klasse: 'sekundar liten', id: 'r-velg-passord', onclick: (e) => { const s = passordSkjema(); e.currentTarget.closest('li').after(h('li', {}, s)); e.currentTarget.disabled = true; s.querySelector('.felt').focus(); } }),
        inn.passord && inn.koblinger.length ? knapp(T.fjern, { klasse: 'sekundar liten', aria: T.passordFjern, onclick: () => endre('DELETE', 'konto/passord', {}, T.passordFjernet, 'r-velg-passord') }) : null),
      ...inn.mulig.leverandorer.map((l) => { const [navn] = LEVERANDOR[l], paa = inn.koblinger.includes(l); return rad(levLogo(l), navn, paa ? T.erPaa : T.erAv,
        paa ? knapp(T.kobleFra, { klasse: 'sekundar liten', aria: `${T.kobleFra} ${navn}`, onclick: () => endre('DELETE', 'konto/ekstern/' + l, {}, T.kobletFra(navn), 'r-koble-' + l) })
          : knapp(T.kobleTil, { klasse: 'sekundar liten', id: 'r-koble-' + l, aria: `${T.kobleTil} ${navn}`, onclick: () => prov(() => startEkstern(l, true)) })); })), feil);
    if (fokus) boks.querySelector('#' + fokus)?.focus();
  };
  tegn(k.innlogging);
  return kort('r-ms-inn', T.msInnlogging, boks);
}

/* ---------- RS06 mine arbeidsområder ---------- */
async function visMine() {
  if (!nokkel()) { settKonto('ute'); return visLoggInn(T.ikkeInnloggetFeil); }
  const k = await rapi('GET', 'konto');
  if (!gyldig()) return;
  skriv(LS.epost, k.kallenavn || k.epost);
  await visMineInnhold(k);
}
async function visMineInnhold(k) {
  const varsler = await C.hentVarsler().catch(() => []);
  if (!gyldig()) return;
  settKonto('inne');
  C.tittel(T.mineTittel);
  const feil = feilboks('r-nytt-feil');
  const skjema = h('form', { class: 'r-kort', id: 'r-nytt', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const navn = skjema.querySelector('#r-nytt-navn').value.trim();
    if (!navn) { visFeil(feil, T.wsNavnPaakrevd, skjema.querySelector('#r-nytt-navn')); return; }
    try {
      const ws = await rapi('POST', 'arbeidsomrade', { navn });
      adr.gaa(rlenke(ws.arbeidsomrade.id));
    } catch (f) { visFeil(feil, f); }
  } },
  h('h2', { class: 'r-h2' }, T.nyttTittel), avsnitt(T.nyttTekst, 'r-tekst'),
  felt({ id: 'r-nytt-navn', etikett: T.nyttNavn, plass: T.nyttNavnEksempel, hjelp: T.nyttNavnHjelp }), feil,
  h('button', { type: 'submit', class: 'knapp r-knapp primar' }, ik('pluss'), h('span', {}, T.opprettArbeidsomrade)));
  sett(...msTopp('mine', antallUleste(varsler)), h('div', { class: 'r-smal-side r-mine' },
    h('div', {},
      h('h2', { class: 'skjult' }, T.mineTittel),
      avsnitt(k.arbeidsomrader.length ? T.mineIngress : T.msIngenArb, 'r-tekst'),
      h('ul', { class: 'r-wsliste' }, k.arbeidsomrader.map((w) => h('li', { class: 'r-kort r-wskort' },
        h('div', {}, h('h3', { class: 'r-h3' }, w.navn), h('span', { class: 'r-status' }, w.rolle === 'eier' ? T.eier : T.redaktor),
          h('p', { class: 'r-liten r-dempet' }, [T.roller(w.roller), T.antallSkreddersydde(w.pakker), T.sistEndret(dato(w.endret, false))].join(' · '))),
        lenkeKnapp(T.apne, rlenke(w.id), { klasse: 'primar' }))))),
    skjema));
}

/* ---------- RS07/RS08 rolleoversikt ---------- */
function rolleChips(r, opp, skrNavn) {
  const roller = r.altinnRoller;
  const enkelt = r.enkelttilganger;
  return h('div', { class: 'r-chips' },
    ...r.pakker.map((id) => chip('pakke', (opp.pakker[id] || {}).navn || id, opp.pakker[id] || {})),
    ...r.skreddersydde.map((id) => chip('skr', skrNavn[id] || id)),
    ...(enkelt.length ? [chip('enkelt', T.antallEnkelt(enkelt.length), { title: enkelt.map((e) => (opp.tjenester[e.tjeneste] || {}).tittel || e.tjeneste).join(', ') })] : []),
    ...roller.map((id) => { const x = opp.roller[id] || {}; return chip('arolle', x.navn || id, { ...x, title: T.rolleTittel(x) }); }),
    r.pakker.length + roller.length + r.skreddersydde.length + enkelt.length ? null : h('span', { class: 'r-dempet r-liten' }, T.ingenValgt));
}
const tallPar = (n, etikett) => h('span', { class: 'r-tallpar' }, h('strong', {}, fmt(n)), ' ', etikett);
/** Tegnforklaringen. Linjen for roller (eldre valg) vises bare når arbeidsområdet har slike valg. */
const harEldreRoller = (ws) => ws.roller.some((r) => r.altinnRoller.length);
function tegnforklaring(medRoller = false) {
  return h('section', { class: 'r-kort r-tf', 'aria-labelledby': 'r-tf-t' }, h('h2', { class: 'r-seksjon-tittel', id: 'r-tf-t' }, T.tegnforklaring),
    h('dl', {},
      h('div', {}, h('dt', {}, chip('pakke', T.tfEksPakke)), h('dd', {}, T.tfPakke)),
      h('div', {}, h('dt', {}, chip('skr', T.tfEksSkr)), h('dd', {}, T.tfSkr)),
      h('div', {}, h('dt', {}, chip('enkelt', T.tfEksEnkelt)), h('dd', {}, T.tfEnkelt)),
      medRoller ? h('div', {}, h('dt', {}, chip('arolle', T.tfEksRolle)), h('dd', {}, T.tfRolle)) : null,
      h('div', {}, h('dt', {}, obs()), h('dd', {}, T.tfEgen))));
}
function visOversikt(ws) {
  const aid = ws.arbeidsomrade.id;
  const opp = ws.oppslag;
  const skrNavn = Object.fromEntries(ws.pakker.map((p) => [p.id, p.navn]));
  const rolleNavn = Object.fromEntries(ws.roller.map((r) => [r.id, r.navn]));
  C.tittel(ws.roller.length ? T.rollerTittel : T.ingenRollerTittel);
  // Skreddersydde pakker er felles for arbeidsområdet: de kan lages her (uten rolle) og søkes opp på tvers av roller.
  const kanEndre = ws.tilgang === 'rediger';
  const skrSok = h('input', { id: 'r-skrsok', class: 'felt r-felt r-sokfelt', type: 'search', placeholder: T.sokSkrPlass, autocomplete: 'off', 'aria-controls': 'r-skrliste', 'aria-describedby': 'r-skrsok-status' });
  const skrStatus = h('p', { class: 'r-mini r-dempet', id: 'r-skrsok-status', role: 'status', 'aria-live': 'polite' });
  const skrUl = h('ul', { class: 'r-skrliste', id: 'r-skrliste' });
  const skrOrd = (p) => [p.navn, p.beskrivelse, ...skrTjTitler(p, opp), ...p.brukesI.map((id) => rolleNavn[id])];
  const tegnSkrListe = () => {
    const q = norm(skrSok.value.trim());
    const alle = [...ws.pakker].sort((a, b) => sammenlign(a.navn, b.navn));
    const vis = q ? alle.filter((p) => skrOrd(p).some((x) => norm(x).includes(q))) : alle;
    skrUl.replaceChildren(...vis.map((p) => h('li', { 'data-pakke': p.id },
      h('div', { class: 'r-skrhode' }, h('a', { href: rlenke(aid, 'pakke', p.id), class: 'r-chip r-skr r-chiplenke' }, p.navn),
        h('span', { class: 'r-liten r-dempet' }, p.brukesI.length ? T.brukesI(p.brukesI.length) : T.brukesIIngen)),
      p.beskrivelse ? avsnitt(p.beskrivelse, 'r-liten') : null,
      h('p', { class: 'r-mini' }, [T.tjenester(p.antall.tjenester), T.tilganger(p.antall.tilganger), ...p.brukesI.map((id) => rolleNavn[id] || id)].join(' · ')))));
    if (!vis.length) skrUl.append(h('li', { class: 'r-tom' }, T.ingenSkrTreff));
    skrStatus.textContent = T.sokSkrStatus(vis.length, alle.length);
  };
  skrSok.addEventListener('input', tegnSkrListe);
  if (ws.pakker.length) tegnSkrListe();
  const skrListe = h('section', { class: 'r-kort r-sidekort', 'aria-labelledby': 'r-skr-t' },
    h('h2', { class: 'r-seksjon-tittel', id: 'r-skr-t' }, `${T.skreddersyddePakker} (${ws.pakker.length})`),
    avsnitt(ws.pakker.length ? T.skreddersyddeHjelp : T.ingenSkr, 'r-liten r-dempet'),
    kanEndre ? h('div', { class: 'r-knapperad' }, lenkeKnapp(T.nySkrFelles, rlenke(aid, 'pakke', 'ny'), { klasse: 'kobber liten', ikon: 'pluss', id: 'r-ny-skr-felles' })) : null,
    ws.pakker.length ? h('div', { class: 'r-skrsok' }, h('label', { for: 'r-skrsok', class: 'r-etikett' }, T.sokSkr), skrSok, skrStatus) : null,
    ws.pakker.length ? skrUl : null);
  const side = h('aside', { class: 'r-sidekolonne' }, skrListe,
    ws.roller.length ? tegnforklaring(harEldreRoller(ws)) : h('section', { class: 'r-kort r-sidekort' }, h('h2', { class: 'r-seksjon-tittel' }, T.redaktorerAntall(ws.medlemmer.length)),
      avsnitt(ws.medlemmer.length === 1 ? T.bareDeg(ws.meg.epost) : ws.medlemmer.map((m) => m.epost).join(', '), 'r-liten')),
    h('p', { class: 'r-merknad' }, ik('info'), h('span', {}, T.merknad)));
  let innhold;
  if (!ws.roller.length) {
    innhold = h('div', { class: 'r-hovedkolonne' },
      h('h1', { class: 'h1', tabindex: '-1' }, T.ingenRollerTittel),
      avsnitt(T.ingenRollerTekst(ws.arbeidsomrade.navn), 'ingress r-ingress'),
      h('div', { class: 'r-knapperad' }, lenkeKnapp(T.nyRolle, rlenke(aid, 'rolle', 'ny'), { klasse: 'primar', ikon: 'pluss', id: 'r-ny-rolle' }),
        lenkeKnapp(T.lesHvordan, '#/om/egne-roller')),
      h('ol', { class: 'r-tomsteg' }, T.tommeSteg.map(([t, x], i) => h('li', { class: 'r-kort' }, overlinje(T.stegNr(i + 1)), h('strong', {}, t), avsnitt(x, 'r-liten')))));
  } else {
    const sokFelt = h('input', { id: 'r-rollesok', class: 'felt r-felt', type: 'search', placeholder: T.sokRollerPlass, autocomplete: 'off' });
    const listeEl = h('ul', { class: 'r-rolleliste', id: 'r-rolleliste' });
    const treff = (r) => {
      const q = norm(sokFelt.value.trim());
      if (!q) return true;
      const ord = [r.navn, r.behov, r.ansvarlig, ...r.pakker.map((id) => (opp.pakker[id] || {}).navn),
        ...r.altinnRoller.map((id) => (opp.roller[id] || {}).navn),
        ...r.skreddersydde.map((id) => skrNavn[id]), ...r.enkelttilganger.map((e) => (opp.tjenester[e.tjeneste] || {}).tittel)];
      return ord.some((x) => norm(x).includes(q));
    };
    const tegnListe = () => {
      const roller = [...ws.roller].sort((a, b) => sammenlign(a.navn, b.navn)).filter(treff);
      listeEl.replaceChildren(...roller.map((r) => h('li', { class: 'r-kort r-rollekort', 'data-rolle': r.id },
        h('div', { class: 'r-rolle-hoved' },
          h('div', { class: 'r-kort-tittel' }, h('h2', { class: 'r-h3' }, h('a', { href: rlenke(aid, 'rolle', r.id), class: 'r-tittellenke' }, r.navn)), obs()),
          r.behov ? avsnitt(r.behov, 'r-tekst') : null,
          r.ansvarlig ? avsnitt(T.ansvarlig(r.ansvarlig), 'r-liten r-dempet') : null,
          h('div', { class: 'r-knapperad' }, lenkeKnapp(T.samletTilgang, rlenke(aid, 'rolle', r.id, 'samlet'), { ikon: 'liste' }),
            lenkeKnapp(T.rediger, rlenke(aid, 'rolle', r.id), { klasse: 'primar', ikon: 'blyant' }))),
        h('div', { class: 'r-rolle-innhold' }, rolleChips(r, opp, skrNavn),
          h('p', { class: 'r-mini' }, [T.antallAltinnPakker(r.pakker.length), ...(r.altinnRoller.length ? [T.antallAltinnRoller(r.altinnRoller.length)] : []), T.antallSkr(r.skreddersydde.length),
            ...(r.enkelttilganger.length ? [T.antallEnkelt(r.enkelttilganger.length)] : [])].join('   '))),
        h('div', { class: 'r-rolle-tall' }, tallPar(r.antall.tjenester, T.tall.tjenester), tallPar(r.antall.tilganger, T.tall.tilganger)))));
      if (!roller.length) listeEl.append(h('li', { class: 'r-tom' }, T.ingenTreff));
    };
    sokFelt.addEventListener('input', tegnListe);
    tegnListe();
    const sist = ws.roller.reduce((m, r) => (r.endret > m ? r.endret : m), '');
    innhold = h('div', { class: 'r-hovedkolonne' },
      h('div', { class: 'r-tittelrad' }, h('div', {}, h('h1', { class: 'h1', tabindex: '-1' }, T.rollerTittel, h('span', { class: 'r-antall' }, ` (${ws.roller.length})`)),
        avsnitt(T.rollerIngress, 'r-tekst')),
      h('div', { class: 'r-knapperad r-hoyrestilt' }, rapportKnappR('ws', ws), lenkeKnapp(T.nyRolle, rlenke(aid, 'rolle', 'ny'), { klasse: 'primar', ikon: 'pluss', id: 'r-ny-rolle' }))),
      h('div', { class: 'r-sokrad' }, h('label', { for: 'r-rollesok', class: 'skjult' }, T.sokRoller), sokFelt, h('span', { class: 'r-liten r-dempet' }, T.sortertEtter(dato(sist)))),
      listeEl);
  }
  sett(wsLinje(ws, 'roller'), h('div', { class: 'r-tokol' }, innhold, side));
}

/* ---------- RS09 rolle ---------- */
function nyttRolleUtkast(ws, rid) {
  const r = rid ? ws.roller.find((x) => x.id === rid) : null;
  return {
    rute: adr.naa(), aid: ws.arbeidsomrade.id, rid: r ? r.id : null, endret: false,
    lest: r ? r.endret : null, // sendes ved lagring: serveren svarer 409 hvis rollen er endret siden
    navn: r ? r.navn : '', ansvarlig: r ? r.ansvarlig : '', behov: r ? r.behov : '',
    pakker: r ? [...r.pakker] : [], altinnRoller: r ? [...r.altinnRoller] : [], skreddersydde: r ? [...r.skreddersydde] : [],
    enkelttilganger: r ? r.enkelttilganger.map((e) => ({ tjeneste: e.tjeneste, handlinger: [...e.handlinger] })) : [],
    info: { pakker: { ...ws.oppslag.pakker }, roller: { ...ws.oppslag.roller }, tjenester: { ...ws.oppslag.tjenester } },
    pakkeSok: '', sok: {}, skrSok: '', velger: null,
    // «Ikke nå» huskes for en lagret rolle resten av økten (også når rollen åpnes på nytt), men ikke etter omlasting.
    avvist: r ? avvistFor(ws.arbeidsomrade.id + '/' + r.id) : new Set(),
  };
}
function avvistFor(nokkel) {
  if (!S.avvist.has(nokkel)) S.avvist.set(nokkel, new Set());
  return S.avvist.get(nokkel);
}
async function alleOmrader() {
  return data('omrader');
}
function visRolle(ws, rid) {
  const aid = ws.arbeidsomrade.id;
  const lagret = rid ? ws.roller.find((x) => x.id === rid) : null;
  if (rid && !lagret) throw Object.assign(new Error(T.ukjentRolle), { status: 404 });
  if (!S.rolle || S.rolle.rute !== adr.naa()) S.rolle = nyttRolleUtkast(ws, rid);
  const u = S.rolle;
  C.tittel(lagret ? lagret.navn : T.nyRolleTittel);
  const endre = () => { if (!u.endret) { u.endret = true; tegnStatus(); seksjon.oppfrisk(); } };
  const statusEl = h('p', { class: 'r-mini', id: 'r-rolle-status' });
  const tegnStatus = () => {
    statusEl.textContent = u.endret ? T.ulagret : lagret ? T.sistLagret(dato(lagret.endret), lagret.endretAv) : T.ikkeLagret;
    statusEl.classList.toggle('r-ulagret', u.endret);
    // Tallene i «Samlet tilgang» regnes ut av serveren ved lagring: merk dem som utdaterte så lenge det finnes ulagrede endringer.
    const linje = midt().querySelector('.r-samletlinje');
    if (linje) { linje.classList.toggle('r-utdatert', !!u.endret); const n = linje.querySelector('.r-ulagret-tall'); if (n) n.hidden = !u.endret; }
  };
  tegnStatus();
  const feil = feilboks('r-rolle-feil');
  const lagre = async () => {
    visFeil(feil, null);
    if (!u.navn.trim()) { visFeil(feil, T.navnPaakrevd, midt().querySelector('#r-rolle-navn')); return; }
    const kropp = { navn: u.navn.trim(), ansvarlig: u.ansvarlig.trim(), behov: u.behov.trim(), pakker: u.pakker,
      altinnRoller: u.altinnRoller, skreddersydde: u.skreddersydde,
      enkelttilganger: u.enkelttilganger };
    const btn = midt().querySelector('#r-lagre-rolle');
    btn.disabled = true;
    try {
      const svar = u.rid ? await rapi('PUT', `arbeidsomrade/${aid}/roller/${u.rid}`, { ...kropp, endret: u.lest }) : await rapi('POST', `arbeidsomrade/${aid}/roller`, kropp);
      S.ws = { ...ws, ...svar };
      S.rolle = null;
      C.meld(T.rolleLagret);
      const mal = rlenke(aid, 'rolle', u.rid || svar.rolle);
      if (adr.naa() === mal) C.vis(); else adr.gaa(mal);
    } catch (f) { visFeil(feil, f); btn.disabled = false; feil.scrollIntoView({ block: 'nearest' }); }
  };
  const slett = async () => {
    const skrNavn = lagret.skreddersydde.map((id) => (ws.pakker.find((p) => p.id === id) || {}).navn || id);
    const ubrukte = lagret.skreddersydde.filter((id) => { const p = ws.pakker.find((x) => x.id === id); return p && p.brukesI.length === 1; })
      .map((id) => ws.pakker.find((p) => p.id === id).navn);
    if (!await dialog({ tittel: T.bSlettRolle(lagret.navn), tekst: T.bSlettRolleTekst(skrNavn, ubrukte), knapp: T.bSlettRolleKnapp })) return;
    try {
      await rapi('DELETE', `arbeidsomrade/${aid}/roller/${lagret.id}`, {});
      S.rolle = null;
      C.meld(T.rolleSlettet(lagret.navn));
      adr.gaa(rlenke(aid));
    } catch (f) { visFeil(feil, f); }
  };
  // Navigasjon bort fra rollen med ulagrede endringer krever bekreftelse.
  const forlat = async (e, href) => {
    if (!u.endret) return;
    e.preventDefault();
    if (await dialog({ tittel: T.bForlat, tekst: T.bForlatTekst, knapp: T.bForlatKnapp })) { S.rolle = null; adr.gaa(href); }
  };
  const hode = h('section', { class: 'r-kort r-redhode' },
    h('div', { class: 'r-redhode-topp' },
      h('div', {}, overlinje(T.tfEgen, '', 'egenrolle'), h('div', { class: 'r-kort-tittel' }, h('h1', { class: 'h1', tabindex: '-1' }, lagret ? lagret.navn : T.nyRolleTittel), obs()), statusEl),
      h('div', { class: 'r-knapperad r-hoyrestilt' },
        lagret ? knapp(T.slettRolle, { klasse: 'fare', ikon: 'soppel', id: 'r-slett-rolle', onclick: slett }) : null,
        lagret ? lenkeKnapp(T.samletTilgang, rlenke(aid, 'rolle', lagret.id, 'samlet'), { ikon: 'liste', onclick: (e) => forlat(e, rlenke(aid, 'rolle', lagret.id, 'samlet')) }) : null,
        lagret ? rapportKnappR('rolle', ws, { rid: lagret.id }) : null,
        knapp(T.lagre, { klasse: 'primar', ikon: 'hake', id: 'r-lagre-rolle', onclick: lagre }))),
    feil,
    h('div', { class: 'r-feltrad' },
      felt({ id: 'r-rolle-navn', etikett: T.navn, verdi: u.navn, hjelp: T.rolleNavnHjelp, plass: T.rolleNavnEksempel, oninput: (e) => { u.navn = e.target.value; endre(); } }),
      felt({ id: 'r-rolle-ansvarlig', etikett: T.ansvarligFelt, verdi: u.ansvarlig, hjelp: T.ansvarligHjelp, oninput: (e) => { u.ansvarlig = e.target.value; endre(); } }),
      felt({ id: 'r-rolle-behov', etikett: T.behov, verdi: u.behov, hjelp: T.behovHjelp, flerlinje: true, maks: 1000, oninput: (e) => { u.behov = e.target.value; endre(); } })));

  /* ---------- Tilganger i rollen: én liste, gruppert i fast rekkefølge (offisielle pakker → skreddersydde → enkelttilganger,
   * og roller (eldre valg) sist når rollen har dem fra før). «Legg til» er en menyknapp med tre valg; hvert valg åpner velgeren for
   * typen under knappen. Varsel om stor overlapp med en offisiell pakke og merket «Overflødig» regnes ut etter hver endring. */
  u.velger ??= null;
  u.avvist ??= new Set();
  u.skrSok ??= '';
  const skrPakke = (id) => ws.pakker.find((x) => x.id === id) || { id, navn: id, beskrivelse: '', tilganger: [], antall: { tjenester: 0, tilganger: 0 }, brukesI: [], lagetFor: null };
  let omrader = null;
  const omraderKlar = hentOmrader().then((o) => { omrader = o; return o; }).catch(() => { omrader = []; return []; });
  const seksjon = tilgangSeksjon(u, { hjelp: T.tilgangerHjelp, velgerTittel: T.velgerTittel,
    valg: [
      { id: 'r-lt-pakke', type: 'pakke', tekst: T.ltPakke, hjelp: T.ltPakkeHjelp },
      { id: 'r-lt-skr', type: 'skr', tekst: T.ltSkr, hjelp: T.ltSkrHjelp },
      { id: 'r-lt-enkelt', type: 'enkelt', tekst: T.ltEnkelt, hjelp: T.ltEnkeltHjelp }],
    velgere: { pakke: () => pakkeVelger(), skr: () => skrVelger(), enkelt: () => enkeltVelger() } });
  const { tittelEl, varselEl, listeEl, meld, fokuser } = seksjon;
  // Roller lagret fra før (eldre valg): bidraget hentes fra serverens samlede tilgang (GET /api/rolle/{id} er kuttet ved 500 tjenester).
  const serverSam = lagret && lagret.altinnRoller.length ? hentSamlet(ws, lagret.id).catch(() => null) : null;
  const alle = alleSeksjon({ hent: () => samletUtkast(u, ws, u.info, serverSam), ws, rolle: () => u, merknad: T.alleUlagret, lenke: forlat });

  /* velger: offisielle tilgangspakker */
  const pakkeVelger = () => {
    const sok = h('input', { id: 'r-pakkesok', class: 'felt r-felt r-sokfelt', type: 'search', placeholder: T.sokPakkerPlass, autocomplete: 'off', 'aria-describedby': 'r-pakkesok-tips' });
    sok.value = u.pakkeSok;
    const treffEl = h('ul', { class: 'r-treffliste', id: 'r-pakketreff', 'aria-live': 'polite' });
    const tegnTreff = () => {
      const q = norm(u.pakkeSok.trim());
      treffEl.replaceChildren();
      if (q.length < 2 || !omrader) return;
      const treff = [];
      for (const o of omrader) for (const p of o.pakker) if (norm(p.navn).includes(q) || norm(o.navn).includes(q)) treff.push({ ...p, omradeNavn: o.navn, omrade: o.id });
      treff.sort((a, b) => (norm(b.navn).startsWith(q) - norm(a.navn).startsWith(q)) || sammenlign(a.navn, b.navn));
      for (const p of treff.slice(0, 12)) {
        const er = u.pakker.includes(p.id);
        treffEl.append(h('li', { class: 'r-treff' },
          h('span', {}, h('strong', {}, p.navn), ` · ${p.omradeNavn} · ${T.tjenester(p.antallTjenester)} · ${T.tilganger(p.antallTilganger)}`),
          er ? h('span', { class: 'r-valgt-tekst' }, T.valgt) : knapp(T.leggTil, { ikon: 'pluss', klasse: 'sekundar liten', aria: `${T.leggTil} ${p.navn}`, onclick: () => {
            if (u.pakker.includes(p.id)) { tegnTreff(); sok.focus(); return; }
            u.pakker.push(p.id);
            u.info.pakker[p.id] = { navn: p.navn, omrade: p.omrade, omradeNavn: p.omradeNavn, tjenester: p.antallTjenester };
            endre(); oppdater(); meld(T.lagtTil(p.navn)); tegnTreff(); sok.focus();
          } })));
      }
      if (!treff.length) treffEl.append(h('li', { class: 'r-tom' }, T.ingenSokTreff));
      else if (treff.length > 12) treffEl.append(h('li', { class: 'r-tom' }, T.flereTreff(12)));
    };
    sok.addEventListener('input', () => { u.pakkeSok = sok.value; tegnTreff(); });
    if (omrader) tegnTreff(); else omraderKlar.then(() => { if (sok.isConnected) tegnTreff(); });
    seksjon.oppfrisk = tegnTreff;
    return h('div', { class: 'r-sokboks' }, h('label', { for: 'r-pakkesok', class: 'r-etikett' }, T.sokPakker), sok, h('p', { class: 'r-hjelp', id: 'r-pakkesok-tips' }, T.sokPakkerTips), treffEl);
  };

  /* velger: skreddersydde tilgangspakker (lag ny for rollen, eller søk i arbeidsområdets eksisterende) */
  const skrVelger = () => {
    const rolleNavn = Object.fromEntries(ws.roller.map((r) => [r.id, r.navn]));
    const andre = () => ws.pakker.filter((p) => !u.skreddersydde.includes(p.id));
    // Ny pakke krever en lagret rolle uten ulagrede endringer. Knappen er da aria-disabled (kan fortsatt få fokus), og
    // hjelpeteksten under sier hvorfor med en gang, ikke først når man trykker.
    const nyHjelp = h('p', { class: 'r-hjelp', id: 'r-ny-skr-hjelp' });
    const ny = knapp(T.nySkrForRolle, { klasse: 'kobber', ikon: 'pluss', id: 'r-ny-skr', 'aria-describedby': 'r-ny-skr-hjelp', onclick: () => {
      if (!u.rid || u.endret) { tegnNy(); meld(nyHjelp.textContent); return; }
      adr.gaa(rlenke(aid, 'rolle', u.rid, 'ny-pakke'));
    } });
    const tegnNy = () => {
      const hindring = !u.rid ? T.lagreForstForPakke : u.endret ? T.lagreForstEndringer : null;
      if (hindring) ny.setAttribute('aria-disabled', 'true'); else ny.removeAttribute('aria-disabled');
      nyHjelp.textContent = hindring || T.nySkrHjelp;
      nyHjelp.classList.toggle('r-hjelp-hindring', !!hindring);
    };
    tegnNy();
    const eksStatus = h('p', { class: 'r-mini r-dempet', id: 'r-eks-status', role: 'status', 'aria-live': 'polite' });
    const eksSok = h('input', { id: 'r-eks-sok', class: 'felt r-felt r-sokfelt', type: 'search', placeholder: T.velgEksisterendePlass, autocomplete: 'off',
      'aria-describedby': 'r-eks-hjelp r-eks-status', 'aria-controls': 'r-eks-treff' });
    eksSok.value = u.skrSok;
    const eksTreff = h('ul', { class: 'r-treffliste r-ekstreff', id: 'r-eks-treff', 'aria-label': T.eksTreffListe });
    const tegnEks = () => {
      const q = norm(u.skrSok.trim());
      const treff = andre().filter((p) => !q || [p.navn, p.beskrivelse, ...skrTjTitler(p, ws.oppslag), ...p.brukesI.map((x) => rolleNavn[x])]
        .some((x) => norm(x).includes(q)))
        .sort((a, b) => (q ? norm(b.navn).startsWith(q) - norm(a.navn).startsWith(q) : 0) || sammenlign(a.navn, b.navn));
      eksTreff.replaceChildren(...treff.map((p) => h('li', { class: 'r-treff r-ekstreff-rad', 'data-pakke': p.id },
        h('div', { class: 'r-ekstreff-info' },
          h('strong', {}, p.navn),
          p.beskrivelse ? h('span', { class: 'r-mini' }, p.beskrivelse) : null,
          h('span', { class: 'r-mini r-kobber' }, [T.tjenester(p.antall.tjenester), T.tilganger(p.antall.tilganger),
            p.brukesI.length ? `${T.brukesI(p.brukesI.length)} (${p.brukesI.map((x) => rolleNavn[x] || x).join(', ')})` : T.brukesIIngen,
            p.lagetFor && rolleNavn[p.lagetFor] ? T.lagetForRollen(rolleNavn[p.lagetFor]) : !p.lagetFor ? T.fellesPakke : null].filter(Boolean).join(' · '))),
        knapp(T.leggTil, { ikon: 'pluss', klasse: 'sekundar liten', aria: T.leggTilPakken(p.navn), onclick: () => {
          // Søket tømmes, så feltets beskrivelse viser pakkene som er igjen, ikke «ingen passer med søket».
          if (u.skreddersydde.includes(p.id)) { tegnEks(); return; }
          u.skreddersydde.push(p.id); u.skrSok = ''; eksSok.value = ''; endre(); oppdater(); tegnEks();
          meld(T.pakkeLagtTil(p.navn));
          fokuser(andre().length ? eksSok : ny);
        } }))));
      if (!treff.length) eksTreff.append(h('li', { class: 'r-tom' }, T.ingenSokTreff));
      eksStatus.textContent = T.eksTreffStatus(treff.length);
      // Er alle arbeidsområdets pakker alt i rollen, vises en forklaring i stedet for søket.
      eksBoks.hidden = !andre().length;
      ingenAndre.hidden = !!andre().length;
    };
    eksSok.addEventListener('input', () => { u.skrSok = eksSok.value; tegnEks(); });
    seksjon.oppfrisk = () => { tegnNy(); tegnEks(); };
    // Pil ned fra søkefeltet går til første «Legg til»; piltastene flytter mellom knappene, Escape tilbake til feltet.
    const eksKnapper = () => [...eksTreff.querySelectorAll('button')];
    eksSok.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { const b = eksKnapper()[0]; if (b) { e.preventDefault(); b.focus(); } } });
    eksTreff.addEventListener('keydown', (e) => {
      const kn = eksKnapper(); const i = kn.indexOf(document.activeElement);
      if (i < 0) return;
      if (e.key === 'ArrowDown' && kn[i + 1]) { e.preventDefault(); kn[i + 1].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); (kn[i - 1] || eksSok).focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); eksSok.focus(); }
    });
    const eksBoks = h('div', { class: 'r-eksisterende', id: 'r-eksisterende' },
      h('label', { for: 'r-eks-sok', class: 'r-etikett' }, T.velgEksisterende), eksSok,
      h('p', { class: 'r-hjelp', id: 'r-eks-hjelp' }, T.velgEksisterendeHjelp), eksStatus, eksTreff);
    const ingenAndre = h('p', { class: 'r-liten r-dempet', id: 'r-ingen-andre-skr' }, T.ingenAndreSkr);
    tegnEks();
    return h('div', { class: 'r-skrvelger' },
      h('div', { class: 'r-velger-ny' }, ny, nyHjelp), eksBoks, ingenAndre);
  };

  /* velger: enkelttilganger (bare tjenester som kan delegeres enkeltvis) */
  const enkeltVelger = () => tjenesteSok(u, seksjon, { id: 'enkelt', hjelp: T.enkeltHjelp, kontroll: (t, tegn, sok) => {
    if (u.enkelttilganger.some((x) => x.tjeneste === t.id)) return h('span', { class: 'r-valgt-tekst' }, T.valgt);
    return leggTilKnapp(t.tittel, async () => {
      const d = await hentTj(t.id);
      if (!d) { C.meld(T.ikkeHentet); return; }
      const mulige = d.enkeltHandlinger || [];
      u.info.tjenester[t.id] = { tittel: d.tjeneste.tittel, eier: d.tjeneste.eier, eierId: d.tjeneste.eierId, enkeltvis: d.tjeneste.enkeltvis, enkeltHandlinger: mulige };
      if (u.enkelttilganger.some((x) => x.tjeneste === t.id)) return;
      u.enkelttilganger.push({ tjeneste: t.id, handlinger: [...mulige] });
      endre(); oppdater(); meld(T.lagtTil(d.tjeneste.tittel)); tegn();
      if (sok.isConnected) sok.focus();
    });
  } });

  /* listen */
  const fjern = (endring, navn, knappEl) => seksjon.fjern(() => { endring(); endre(); oppdater(); }, knappEl, T.fjernet(navn));
  const tegnListe = () => {
    const n = u.pakker.length + u.skreddersydde.length + u.enkelttilganger.length + u.altinnRoller.length;
    tittelEl.textContent = `${T.tilgangerIRollen} (${n})`;
    listeEl.replaceChildren(...tilgangListe(u, {
      opp: u.info, ws, aid, rid: u.rid, lenke: forlat,
      fjern: (type, id, navn, b) => fjern(() => {
        if (type === 'pakke') u.pakker = u.pakker.filter((x) => x !== id);
        else if (type === 'skr') u.skreddersydde = u.skreddersydde.filter((x) => x !== id);
        else if (type === 'rolle') u.altinnRoller = u.altinnRoller.filter((x) => x !== id);
        else u.enkelttilganger = u.enkelttilganger.filter((x) => x.tjeneste !== id);
      }, navn, b),
      handlinger: (e, t) => {
        const mulige = t.enkeltHandlinger || [];
        return handlingValg({ tittel: t.tittel, valgte: e.handlinger, mulige: mulige.length ? [...mulige, ...e.handlinger] : [], id: `r-e-${e.tjeneste}`, sett: (ny, id) => {
          e.handlinger = ny; endre(); oppdater(); fokuser('#' + CSS.escape(id));
        } });
      },
    }));
    if (!n) listeEl.append(avsnitt(T.ingenTilgangerIRollen, 'r-liten r-dempet r-tilg-tom'));
    if (u.sisteOverlapp) tegnMerker(listeEl, u.sisteOverlapp);
  };

  /* varsel om stor overlapp med en offisiell pakke (ikke modalt, role=status) */
  let varselNokkel = '';
  const tegnVarsler = (tving = false) => {
    const res = u.sisteOverlapp;
    const synlige = res ? res.varsler.filter((v) => !u.avvist.has(v.id) && !u.pakker.includes(v.id)) : [];
    const nokkelNa = synlige.map((v) => `${v.id}:${v.n}:${v.m}`).join('|');
    // Bare tegn på nytt når varslene faktisk er endret, så de ikke leses opp igjen etter hver endring i rollen.
    if (!tving && nokkelNa === varselNokkel) return;
    varselNokkel = nokkelNa;
    varselEl.replaceChildren(...synlige.map((v) => h('div', { class: 'r-overlappvarsel', role: 'status', 'data-pakke': v.id },
      h('span', { class: 'r-ik r-varsel-ik', 'aria-hidden': 'true', html: ikon.varsel }),
      h('div', { class: 'r-varsel-tekst' }, h('strong', {}, T.overlappTittel), h('p', {}, T.overlappVarsel(v.n, v.m, v.navn, v.pst))),
      h('div', { class: 'r-knapperad r-varsel-knapper' },
        knapp(T.brukPakken, { klasse: 'primar liten', id: 'r-bruk-' + v.id, aria: T.brukPakkenNavn(v.navn), onclick: () => brukPakken(v) }),
        knapp(T.ikkeNaa, { klasse: 'sekundar liten', id: 'r-ikke-naa-' + v.id, aria: T.ikkeNaaNavn(v.navn), onclick: () => {
          u.avvist.add(v.id); tegnVarsler();
          fokuser(varselEl.querySelector('.r-overlappvarsel button') || tittelEl);
        } })))));
  };
  /** «Bruk pakken i stedet»: legger til pakken og fjerner enkelttilgangene den dekker (samme eller flere handlinger).
   *  Skreddersydde pakker endres ikke (de kan brukes i flere roller), men dialogen nevner dem pakken dekker helt; de får
   *  merket «Overflødig» etterpå. */
  const brukPakken = async (v) => {
    const res = u.sisteOverlapp;
    const gir = (tid) => (((res.tj.get(tid) || {}).gisAv || {}).pakker || []).find((p) => p.id === v.id);
    const tittelFor = (tid) => (u.info.tjenester[tid] || {}).tittel || tid;
    const fjernes = u.enkelttilganger.filter((e) => { const p = gir(e.tjeneste); return p && dekker(p.handlinger, e.handlinger); });
    const beholdes = u.enkelttilganger.filter((e) => gir(e.tjeneste) && !fjernes.includes(e));
    const pd = await hentPakkeD(v.id);
    const skrNavn = pd ? u.skreddersydde.map(skrPakke).filter((s) => dekketAv(s, [pd])).map((s) => s.navn) : [];
    if (!await dialog({ tittel: T.bBrukPakken(v.navn), tekst: T.bBrukPakkenTekst(v.navn, fjernes.map((e) => tittelFor(e.tjeneste)), beholdes.map((e) => tittelFor(e.tjeneste)), skrNavn),
      knapp: T.bBrukPakkenKnapp, farlig: false })) return;
    if (!u.pakker.includes(v.id)) u.pakker.push(v.id);
    u.info.pakker[v.id] = { ...(u.info.pakker[v.id] || {}), navn: v.navn, omrade: v.omrade, omradeNavn: v.omradeNavn, tjenester: v.m };
    u.enkelttilganger = u.enkelttilganger.filter((e) => !fjernes.includes(e));
    endre(); oppdater();
    // «Angre» tar bare bort pakken og henter tilbake enkelttilgangene som ble fjernet (andre endringer i mellomtiden beholdes).
    meld(T.pakkenBrukt(v.navn, fjernes.length), { aria: T.angreNavn(v.navn, fjernes.length), gjor: () => {
      u.pakker = u.pakker.filter((x) => x !== v.id);
      for (const e of fjernes) if (!u.enkelttilganger.some((x) => x.tjeneste === e.tjeneste)) u.enkelttilganger.push(e);
      endre(); oppdater(); meld(T.angret); fokuser(tittelEl);
    } });
    fokuser(listeEl.querySelector(`[data-pakke="${CSS.escape(v.id)}"] .r-tnavn`));
  };
  const kjorOverlapp = async () => {
    const gjeldende = nyttSok(u, 'overlappNr');
    let res;
    try { res = await beregnOverlapp(u, ws); } catch { return; }
    if (!gjeldende() || !listeEl.isConnected) return;
    u.sisteOverlapp = res;
    tegnMerker(listeEl, res);
    tegnVarsler();
  };
  const oppdater = () => { tegnListe(); tegnVarsler(); kjorOverlapp(); alle.oppdater(); seksjon.oppfrisk(); };

  seksjon.el.append(avsnitt(T.ingenArv(u.navn || lagret?.navn || T.nyRolleTittel), 'r-mini r-ingenarv'));

  const samlet = lagret ? h('section', { class: 'r-samletlinje', 'aria-label': T.samletTilgang },
    h('strong', {}, T.samletLinje), tallPar(lagret.antall.tjenester, T.tall.tjenester), tallPar(lagret.antall.tilganger, T.tall.tilganger),
    tallPar(lagret.antall.tjenesteeiere, T.tall.tjenesteeiere), tallPar(lagret.antall.overlapp, T.tall.overlapp),
    h('span', { class: 'r-mini r-ulagret-tall', hidden: !u.endret }, T.samletUtdatert),
    lenkeKnapp(T.visSamlet, rlenke(aid, 'rolle', lagret.id, 'samlet'), { klasse: 'primar', ikon: 'liste', onclick: (e) => forlat(e, rlenke(aid, 'rolle', lagret.id, 'samlet')) })) : null;
  const sm = [{ tekst: T.smuleRoller, href: rlenke(aid) }, { tekst: lagret ? lagret.navn : T.nyRolleTittel }];
  sett(wsLinje(ws, 'roller'), smuler(sm), hode, seksjon.el, alle.el, samlet);
  tegnStatus();
  for (const a of midt().querySelectorAll('.r-smuler a, .r-faner a')) a.addEventListener('click', (e) => forlat(e, adr.lagret(a)));
  seksjon.tegnVelger();
  oppdater();
}
function hlKnapp(x, paa, id, onclick, disabled = false) {
  return h('button', { type: 'button', class: 'r-hl' + (paa ? ' paa' : ''), id, 'aria-pressed': paa ? 'true' : 'false', onclick, disabled },
    paa ? h('span', { class: 'r-ik', 'aria-hidden': 'true', html: ikon.hake }) : null, hl(x));
}
window.addEventListener('beforeunload', (e) => { if ((S.rolle && S.rolle.endret) || (S.pakke && S.pakke.endret)) { e.preventDefault(); e.returnValue = ''; } });

/* ---------- «Legg til», velger og liste: felles for tilgangsprofiler og skreddersydde pakker ---------- */
/** Seksjonen med tittel, «Legg til»-meny, velger, meldinger og liste. Den åpne velgeren setter oppfrisk, så treffene tegnes på nytt
 *  når utkastet endres et annet sted (så «Legg til» / «Valgt» stemmer). Velgeren står åpen til den lukkes. */
function tilgangSeksjon(u, { hjelp = null, valg, velgerTittel, velgere }) {
  const tittelEl = h('h2', { class: 'r-seksjon-tittel r-tilg-tittel', id: 'r-tilganger-t', tabindex: '-1' });
  // Meldingen lages én gang, så skjermlesere følger den samme live-regionen når listen tegnes på nytt. Teksten settes litt
  // etter at regionen er tømt, ellers blir den ofte ikke lest opp.
  const melding = h('p', { class: 'r-tilg-melding', id: 'r-tilg-melding', role: 'status' });
  const angreEl = h('div', { class: 'r-angre', hidden: true });
  let meldNr = 0;
  const meld = (tekst, angre = null) => {
    const nr = ++meldNr;
    melding.textContent = '';
    angreEl.replaceChildren();
    angreEl.hidden = !angre;
    if (angre) angreEl.append(knapp(T.angre, { klasse: 'sekundar liten', id: 'r-angre', aria: angre.aria, onclick: angre.gjor }));
    setTimeout(() => { if (nr === meldNr) melding.textContent = tekst; }, 60);
  };
  const varselEl = h('div', { class: 'r-overlappvarsler', id: 'r-overlapp' });
  const listeEl = h('div', { class: 'r-tilgliste', id: 'r-tilgliste' });
  const velgerEl = h('div', { class: 'r-velger', id: 'r-velger', role: 'region', 'aria-labelledby': 'r-velger-t', hidden: true });
  const fokuser = (sel) => { const f = typeof sel === 'string' ? midt().querySelector(sel) : sel; if (f) f.focus(); return !!f; };
  const ingen = () => {};
  const tegnVelger = () => {
    seksjon.oppfrisk = ingen;
    velgerEl.hidden = !u.velger;
    if (!u.velger) { velgerEl.replaceChildren(); return; }
    velgerEl.className = 'r-velger r-velger-' + u.velger;
    velgerEl.replaceChildren(
      h('div', { class: 'r-velger-hode' }, typeEtikett(u.velger), h('h3', { class: 'r-velger-t', id: 'r-velger-t' }, velgerTittel[u.velger]),
        knapp(T.ferdig, { klasse: 'sekundar liten r-velger-lukk', ikon: 'hake', id: 'r-lukk-velger', onclick: () => lukkVelger() })),
      velgere[u.velger]());
  };
  const lukkVelger = () => { u.velger = null; tegnVelger(); fokuser('#r-legg-til'); };
  const apneVelger = (type) => {
    u.velger = type;
    tegnVelger();
    fokuser(velgerEl.querySelector('.r-sokboks input, #r-eksisterende:not([hidden]) #r-eks-sok') || velgerEl.querySelector('#r-ny-skr'));
  };
  velgerEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    // Escape i et søkefelt med tekst tømmer feltet (nettleserens egen oppførsel); ellers lukkes velgeren.
    if (e.target.matches('input[type=search]') && e.target.value) return;
    e.preventDefault();
    lukkVelger();
  });
  const el = h('section', { class: 'r-kort r-tilganger', id: 'r-tilganger', 'aria-labelledby': 'r-tilganger-t' },
    h('div', { class: 'r-tilg-hode' }, h('div', { class: 'r-tilg-hode-tekst' }, tittelEl, hjelp ? avsnitt(hjelp, 'r-mini') : null),
      menyKnapp({ id: 'r-legg-til', tekst: T.leggTilMeny, onvelg: (v) => apneVelger(v.type), valg })),
    velgerEl, h('div', { class: 'r-tilg-meldinger' }, melding, angreEl), varselEl, listeEl);
  /** Fjerner en rad. Fokus går til neste rads fjern-knapp, ellers forrige, ellers «Legg til». */
  const fjern = (endring, knappEl, tekst) => {
    const i = [...listeEl.querySelectorAll('.r-fjern')].indexOf(knappEl);
    endring();
    meld(tekst);
    const etter = [...listeEl.querySelectorAll('.r-fjern')];
    fokuser(etter[i] || etter[i - 1] || '#r-legg-til');
  };
  const seksjon = { el, tittelEl, varselEl, listeEl, meld, fokuser, fjern, tegnVelger, oppfrisk: ingen };
  return seksjon;
}
const leggTilKnapp = (navn, onclick) => knapp(T.leggTil, { ikon: 'pluss', klasse: 'sekundar liten', aria: `${T.leggTil} ${navn}`, onclick });
/** Handlingene på en rad, av og på. mulige er tom når tjenesten ikke har egne handlinger. */
function handlingValg({ tittel, valgte, mulige, id, sett }) {
  return h('div', { class: 'r-hlvalg', role: 'group', 'aria-label': T.handlingerFor(tittel) },
    mulige.length ? sorterHl([...new Set(mulige)]).map((x) => hlKnapp(x, valgte.includes(x), `${id}-${x}`, () => {
      sett(valgte.includes(x) ? valgte.filter((y) => y !== x) : sorterHl([...valgte, x]), `${id}-${x}`);
    })) : h('span', { class: 'hl ingen', 'data-boble': T.utenHandlingerHjelp }, T.utenHandlinger),
    !valgte.length && mulige.length ? h('span', { class: 'r-advarsel' }, T.velgMinstEn) : null);
}

/** Så mange treff vises om gangen i velgerne. */
const TREFF_SIDE = 20;
/** «Viser 20 av 44» og «Vis 20 til», eller null når alt får plass. */
const visFlere = (vist, antall, onclick) => (antall > TREFF_SIDE ? h('div', { class: 'r-flere' },
  h('span', { class: 'r-liten' }, T.viserAv(Math.min(vist, antall), antall)),
  vist < antall ? knapp(T.visTil(Math.min(TREFF_SIDE, antall - vist)), { klasse: 'sekundar liten', ikon: 'pilned', onclick }) : null) : null);

/** Tjenestene per tjenesteeier: bare de som kan delegeres enkeltvis, eller alle. Hentes én gang, så søket går lokalt. */
function hentTjListe(alle) {
  if (!S.tjListe.has(alle)) {
    S.tjListe.set(alle, data('enkelttilganger', { beskrivelse: 1, ...(alle ? { enkeltvis: 'alle' } : {}) }).then((d) => d.eiere.map((e) => {
      const tjenester = e.tjenester.filter((t) => alle || t.synlig !== false).map((t) => ({ ...t, eier: e.navn, s: norm(t.tittel + ' ' + t.id) }));
      // Kortnavnet («udir») står først i id-ene og er ikke et eget felt i dataene. Det må gjelde minst halvparten av tjenestene.
      const koder = new Map();
      for (const t of tjenester) { const k = t.id.replace(/^app_/, '').split(/[_-]/)[0].toLowerCase(); koder.set(k, (koder.get(k) || 0) + 1); }
      const [kode, n] = [...koder].sort((a, b) => b[1] - a[1])[0] || ['', 0];
      return { navn: e.navn, s: norm(e.navn), kode: n * 2 >= tjenester.length ? kode : '', tjenester };
    }).filter((e) => e.tjenester.length)).catch((f) => { S.tjListe.delete(alle); throw f; }));
  }
  return S.tjListe.get(alle);
}
/** Teksten i forklaringsboblen for en tjeneste: beskrivelsen (når den sier mer enn navnet) og hvem tjenesten gjelder for. */
const omTjeneste = (t) => {
  const b = (t.beskrivelse || '').trim();
  return [norm(b) === norm(t.tittel) ? '' : b.length > 300 ? b.slice(0, 300).replace(/\s+\S*$/, '') + ' …' : b, T.gjelderFor(C.gjelderFor(t.gjelderFor || [], t.grupper || []))].filter(Boolean).join('\n');
};
/** Søk etter tjenester, med tjenesteeierne som egne treff: «Vis tjenester» viser alle tjenestene til eieren, og søket går da
 *  bare blant dem. kontroll(t, tegn, sok) er knappen på raden, og under(t) det som ev. vises under den. */
function tjenesteSok(u, seksjon, { id, alle = false, hjelp, kontroll, under = () => null }) {
  const st = (u.sok[id] ??= { q: '', forrige: '', eier: null, vis: TREFF_SIDE });
  const pre = `r-${id}`;
  const sok = h('input', { id: pre + 'sok', class: 'felt r-felt r-sokfelt', type: 'search', autocomplete: 'off', 'aria-describedby': pre + 'sok-hjelp' });
  sok.value = st.q;
  const etikett = h('label', { for: pre + 'sok', class: 'r-etikett' });
  const status = h('p', { class: 'r-mini r-dempet', role: 'status', id: pre + 'status' });
  const eierhode = h('div', { class: 'r-eierhode' });
  const eierliste = h('div', { class: 'r-treffgruppe', id: pre + 'eiere' });
  const treffEl = h('ul', { class: 'r-treffliste', id: pre + 'treff', 'aria-label': T.treffTjenester });
  const flere = h('div', {});
  let eiere = null;
  let feil = null;
  const velgEier = (e) => {
    if (e) { st.forrige = st.q; st.q = ''; } else st.q = st.forrige;
    st.eier = e ? e.navn : null; st.vis = TREFF_SIDE; sok.value = st.q;
    tegn(); sok.focus();
  };
  const tegn = () => {
    const q = norm(st.q.trim());
    const valgt = st.eier !== null && eiere ? eiere.find((e) => e.navn === st.eier) : null;
    etikett.textContent = valgt ? T.sokHos(valgt.navn) : T.sokTjenesteEier;
    eierhode.replaceChildren(...(valgt ? [knapp(T.alleTreff, { klasse: 'sekundar liten', ikon: 'tilbake', onclick: () => velgEier(null) }),
      h('strong', {}, valgt.navn)] : []));
    sok.placeholder = valgt ? '' : T.sokEnkeltPlass;
    eierliste.replaceChildren(); treffEl.replaceChildren(); flere.replaceChildren();
    if (!valgt && q.length < 2) { status.textContent = ''; return; }
    if (!eiere) { status.textContent = feil || T.henter; return; }
    const eierTreff = valgt ? [] : eiere.filter((e) => e.s.includes(q) || e.kode === q);
    // Treff i navnet på tjenesten først, så resten av tjenestene til eierne som passer med søket.
    const rang = (t) => (norm(t.tittel).startsWith(q) ? 0 : t.s.includes(q) ? 1 : 2);
    const treff = valgt ? valgt.tjenester.filter((t) => t.s.includes(q))
      : eiere.flatMap((e) => (eierTreff.includes(e) ? e.tjenester : e.tjenester.filter((t) => t.s.includes(q)))).map((t) => [rang(t), t]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    status.textContent = treff.length || eierTreff.length ? T.antallTreff(eierTreff.length, treff.length) : T.ingenSokTreff;
    if (eierTreff.length) {
      eierliste.append(h('ul', { class: 'r-treffliste', 'aria-label': T.treffEiere }, eierTreff.map((e) => h('li', { class: 'r-treff' },
        h('span', {}, h('strong', {}, e.navn), ` · ${T.tjenester(e.tjenester.length)}`),
        knapp(T.visTjenester, { klasse: 'sekundar liten', aria: T.visTjenesterFra(e.navn), onclick: () => velgEier(e) })))));
    }
    treffEl.append(...treff.slice(0, st.vis).map((t, i) => {
      const om = omTjeneste(t), omId = `${pre}om-${i}`, k = kontroll(t, tegn, sok);
      if (k.matches('button')) k.setAttribute('aria-describedby', omId);
      return h('li', { class: 'r-treff', 'data-treff': t.id, 'data-boble-rad': '' },
        h('span', { 'data-boble': om }, h('strong', tjLang(t.id), t.tittel), valgt ? null : ` · ${t.eier}`, h('span', { id: omId, hidden: true }, om)), k, under(t));
    }));
    const f = visFlere(st.vis, treff.length, () => {
      const forste = st.vis;
      st.vis += TREFF_SIDE; tegn();
      const b = treffEl.children[forste]; if (b) { const k = b.querySelector('button, input'); if (k) k.focus(); else { b.tabIndex = -1; b.focus(); } }
    });
    if (f) flere.append(f);
  };
  const hent = () => { feil = null; hentTjListe(alle).then((l) => { eiere = l; }, () => { feil = T.ikkeHentet; }).then(() => { if (sok.isConnected) tegn(); }); };
  sok.addEventListener('input', () => { st.q = sok.value; st.vis = TREFF_SIDE; if (feil) hent(); tegn(); });
  hent();
  seksjon.oppfrisk = tegn;
  tegn();
  return h('div', { class: 'r-sokboks' }, etikett, sok, h('p', { class: 'r-hjelp', id: pre + 'sok-hjelp' }, hjelp), eierhode, status, eierliste, treffEl, flere);
}

/* ---------- tilgangslisten i en rolle (redigering og lesevisning) ---------- */
/** Ikonene for de fire typene tilganger (pappeske = tilgangspakke, dokument med «E» = enkelttilgang) og for tjenester (vindu), med de
 *  samme formene som i Utforsk (TYPE_IKON og GIS_IKON i app.js). Formen skiller typene i tillegg til fargen og teksten (WCAG 1.4.1). */
const TYPEIKON = {
  pakke: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 1.5l6 3v7l-6 3-6-3v-7zM2 4.5l6 3 6-3M8 7.5v7"/><path d="M5 3l6 3v2.7"/></svg>',
  tjeneste: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.8" y="2.6" width="12.4" height="10.8" rx="1.4"/><path d="M1.8 5.8h12.4M4.6 8.4h4.2M4.6 10.8h6.4"/></svg>',
  skr: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round"><rect x="3.5" y="3.5" width="17" height="17" rx="3" stroke-dasharray="3.2 2.6"/><path d="M8.5 12h7M12 8.5v7"/></svg>',
  enkelt: '<svg class="e-svg" aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M3 1.2h6.6l3.4 3.4v10.2H3zM9.6 1.2v3.4H13"/><path d="M9.8 7H6.4v5.2h3.4M6.4 9.6h2.9" stroke-width="1.6" stroke-linejoin="miter"/></svg>',
  rolle: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="3" width="13" height="10" rx="1.5"/><circle cx="5.5" cy="7.3" r="1.6"/><path d="M3.3 11c.4-1.3 1.2-1.9 2.2-1.9s1.8.6 2.2 1.9M9.5 6.5h3M9.5 9h3"/></svg>',
  egenrolle: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="5" r="2.4"/><path d="M1.8 13.5c.6-2.6 2.2-3.8 4.2-3.8s3.6 1.2 4.2 3.8"/><path d="M11 7.5h3.5M11 10h3.5M12 5h2.5"/></svg>',
};
const TYPETEKST = () => ({ pakke: T.typePakke, skr: T.typeSkr, enkelt: T.typeEnkelt, rolle: T.typeRolle, tjeneste: T.typeTjeneste });
/** Typeetiketten på hver rad: ikon og tekst («Offisiell pakke», «Skreddersydd pakke», «Enkelttilgang», «Rolle (eldre valg)»). */
const typeEtikett = (type, tekst = null) => h('span', { class: 'r-typeetikett r-te-' + type, 'data-boble': type === 'enkelt' ? T.enkeltvisTittel : null },
  h('span', { class: 'r-ik', 'aria-hidden': 'true', html: TYPEIKON[type] }), h('span', {}, tekst || TYPETEKST()[type]));
/** Kildetypene i samlet tilgang (pakke, skreddersydd, enkelttilgang, rolle) → typene i listen. */
const KILDETYPE = { pakke: 'pakke', skreddersydd: 'skr', enkelttilgang: 'enkelt', rolle: 'rolle' };
/** Brikke for en kilde: ikon og farge etter typen, og typen som tekst for skjermlesere (WCAG 1.3.1 og 1.4.1). Brikken for
 *  enkelttilganger heter «Enkelttilgang», så der er navnet selv typen. */
const kildeChip = (k) => {
  const t = KILDETYPE[k.type] || 'skr';
  return h('span', { class: `r-chip r-${t === 'rolle' ? 'arolle' : t} r-kildechip`, 'data-kildetype': t, 'data-boble': t === 'enkelt' ? T.enkeltvisTittel : null },
    h('span', { class: 'r-ik', 'aria-hidden': 'true', html: TYPEIKON[t] }),
    ...(k.type === 'enkelttilgang' ? [T.enkelttilgangNavn] : [h('span', { class: 'skjult' }, TYPETEKST()[t] + ': '), k.navn]));
};

/** Menyknapp etter WAI-ARIA APG («menu button»): Enter, mellomrom og pil ned åpner menyen med fokus på første valg, pil opp
 *  på siste. I menyen: piltastene går rundt, Home og End, en bokstav hopper til neste valg som starter med den, Enter og
 *  mellomrom velger, Escape lukker med fokus tilbake på knappen, Tab og klikk utenfor lukker. */
function menyKnapp({ id, tekst, valg, onvelg }) {
  const mid = id + '-meny';
  const btn = h('button', { type: 'button', class: 'knapp r-knapp primar r-menyknapp', id, 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': mid },
    ik('pluss'), h('span', {}, tekst), h('span', { class: 'r-ik r-menypil', 'aria-hidden': 'true', html: ikon.pilned }));
  const punkter = valg.map((v) => h('li', { role: 'menuitem', id: v.id, tabindex: '-1', class: 'r-menyvalg', 'data-type': v.type, 'aria-labelledby': v.id + '-n', 'aria-describedby': v.hjelp ? v.id + '-h' : null },
    h('span', { class: 'r-menyvalg-ik r-te-' + v.type, 'aria-hidden': 'true', 'data-boble': v.type === 'enkelt' ? T.enkeltvisTittel : null, html: TYPEIKON[v.type] }),
    h('span', { class: 'r-menyvalg-tekst' }, h('span', { class: 'r-menyvalg-navn', id: v.id + '-n' }, v.tekst), v.hjelp ? h('span', { class: 'r-menyvalg-hjelp', id: v.id + '-h' }, v.hjelp) : null)));
  const meny = h('ul', { class: 'r-meny', id: mid, role: 'menu', 'aria-labelledby': id, hidden: true }, punkter);
  const boks = h('div', { class: 'r-menyboks' }, btn, meny);
  const utenfor = (e) => { if (!boks.contains(e.target)) lukk(false); };
  function lukk(fokus) {
    if (!meny.hidden) { meny.hidden = true; btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('pointerdown', utenfor, true); }
    if (fokus) btn.focus();
  }
  const apne = (i) => {
    if (btn.disabled) return;
    if (meny.hidden) { meny.hidden = false; btn.setAttribute('aria-expanded', 'true'); document.addEventListener('pointerdown', utenfor, true); }
    punkter[(i + punkter.length) % punkter.length].focus();
  };
  const velg = (li) => { const v = valg[punkter.indexOf(li)]; if (!v) return; lukk(false); onvelg(v); };
  btn.addEventListener('click', () => { if (meny.hidden) apne(0); else lukk(true); });
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); apne(0); } else if (e.key === 'ArrowUp') { e.preventDefault(); apne(-1); }
  });
  meny.addEventListener('keydown', (e) => {
    const n = punkter.length;
    const i = punkter.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); punkter[(i + 1) % n].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); punkter[(i - 1 + n) % n].focus(); }
    else if (e.key === 'Home' || e.key === 'PageUp') { e.preventDefault(); punkter[0].focus(); }
    else if (e.key === 'End' || e.key === 'PageDown') { e.preventDefault(); punkter[n - 1].focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); lukk(true); }
    else if (e.key === 'Tab') lukk(false);
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (i >= 0) velg(punkter[i]); }
    else if (e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const c = norm(e.key);
      for (let k = 1; k <= n; k++) { const j = (i + k) % n; if (norm(punkter[j].querySelector('.r-menyvalg-navn').textContent).startsWith(c)) { punkter[j].focus(); break; } }
    }
  });
  meny.addEventListener('click', (e) => { const li = e.target.closest('[role=menuitem]'); if (li) velg(li); });
  meny.addEventListener('focusout', (e) => { if (!meny.hidden && !boks.contains(e.relatedTarget) && e.relatedTarget) lukk(false); });
  return boks;
}

/* Offentlige data med hurtiglager (løfter, null ved feil). */
const hurtig = (kart, sti) => (id) => { if (!kart.has(id)) kart.set(id, data(sti + enc(id)).catch(() => { kart.delete(id); return null; })); return Promise.resolve(kart.get(id)); };
const hentTj = (id) => hurtig(S.tjData, 'tjeneste/')(id);
const hentPakkeD = (id) => hurtig(S.pakkeData, 'pakke/')(id);
const hentRolleD = (id) => hurtig(S.rolleData, 'rolle/')(id);
function hentOmrader() {
  if (!S.omrader) S.omrader = alleOmrader().catch((f) => { S.omrader = null; throw f; });
  return S.omrader;
}
/** Pakke-id → { navn, omrade, omradeNavn, gruppe, gruppetype, antallTjenester } fra listen over fullmaktsområder.
 *  gruppetype er «Organisasjon» (pakker for virksomheter) eller «Person» (Privatperson og Vergemål). */
function pakkeOppslag(omrader) {
  const ut = {};
  for (const o of omrader || []) for (const p of o.pakker) ut[p.id] = { ...p, omrade: o.id, omradeNavn: o.navn, gruppe: o.gruppe, gruppetype: o.gruppetype };
  return ut;
}
/** Gir handlingene gir minst handlingene vil? En tilgang uten handlinger dekkes bare av en kilde uten handlinger. */
const dekker = (gir, vil) => (vil.length ? vil.every((x) => gir.includes(x)) : !gir.length);

/** Dekker de offisielle pakkene (svar fra GET /api/pakke/{id}) hele den skreddersydde pakken s, med minst de samme
 *  handlingene for hver tilgang? Gir navnene på pakkene som trengs, eller null. */
function dekketAv(s, pakker) {
  if (!s.tilganger.length) return null;
  const brukt = new Set();
  for (const t of s.tilganger) {
    const p = pakker.find((d) => d && d.tilganger.some((x) => x.tjeneste.id === t.tjeneste && dekker(x.handlinger, t.handlinger)));
    if (!p) return null;
    brukt.add(p.pakke.navn);
  }
  return [...brukt];
}

/** Varsel om stor overlapp: en offisiell pakke for virksomheter som ikke er i rollen, der minst 3 og minst halvparten av
 *  pakkens tjenester allerede er med som enkelttilganger. M er alle tjenestene pakken gir (det er det rollen får ved å
 *  bruke pakken), ikke bare dem som kan delegeres enkeltvis. Skreddersydde pakker teller ikke: de er en bevisst avgrensning,
 *  og «Bruk pakken i stedet» bytter bare ut enkelttilganger. Pakker for privatpersoner (gruppetype Person) er utelatt, for
 *  egne roller gjelder ansatte i en virksomhet. */
const OVERLAPP = { minst: 3, andel: 0.5 };
async function beregnOverlapp(r, ws) {
  const info = pakkeOppslag(await hentOmrader());
  const skr = r.skreddersydde.map((id) => ws.pakker.find((p) => p.id === id)).filter(Boolean);
  const ider = [...new Set(r.enkelttilganger.map((e) => e.tjeneste))];
  const [tjListe, valgte] = await Promise.all([
    Promise.all(ider.map(async (id) => [id, await hentTj(id)])),
    Promise.all(r.pakker.map(hentPakkeD)),
  ]);
  const tj = new Map(tjListe);
  const gisAv = (id) => ((tj.get(id) || {}).gisAv || {}).pakker || [];
  const per = new Map();
  for (const e of r.enkelttilganger) for (const p of gisAv(e.tjeneste)) {
    if (!per.has(p.id)) per.set(p.id, new Set());
    per.get(p.id).add(e.tjeneste);
  }
  const varsler = [];
  for (const [pid, x] of per) {
    const p = info[pid];
    if (r.pakker.includes(pid) || !p || !p.antallTjenester || p.gruppetype === 'Person') continue;
    const n = x.size;
    const m = Math.max(p.antallTjenester, n);
    if (n < OVERLAPP.minst || n / m < OVERLAPP.andel) continue;
    varsler.push({ id: pid, navn: p.navn, omrade: p.omrade, omradeNavn: p.omradeNavn, n, m, pst: Math.round((100 * n) / m) });
  }
  varsler.sort((a, b) => b.pst - a.pst || b.n - a.n || sammenlign(a.navn, b.navn));
  // Overflødig: en enkelttilgang som en valgt pakke eller skreddersydd pakke allerede gir med minst de samme handlingene, og
  // en skreddersydd pakke som de valgte offisielle pakkene dekker helt (nøkkel «skr:{id}»).
  const overflodig = new Map();
  for (const e of r.enkelttilganger) {
    const navn = [];
    for (const p of gisAv(e.tjeneste)) if (r.pakker.includes(p.id) && dekker(p.handlinger, e.handlinger)) navn.push(p.navn);
    for (const s of skr) if (s.tilganger.some((t) => t.tjeneste === e.tjeneste && dekker(t.handlinger, e.handlinger))) navn.push(s.navn);
    if (navn.length) overflodig.set(e.tjeneste, navn);
  }
  for (const s of skr) { const navn = dekketAv(s, valgte); if (navn) overflodig.set('skr:' + s.id, navn); }
  return { varsler, overflodig, tj };
}
/** Fyller merket «Overflødig: gis allerede av …» på enkelttilgangene (plassen står klar i hver rad). */
function tegnMerker(rot, res) {
  for (const plass of rot.querySelectorAll('.r-merke-plass[data-merke]')) {
    const navn = res.overflodig.get(plass.dataset.merke);
    const tekst = navn ? T.overflodig(navn) : '';
    if (plass.textContent === tekst) continue;
    plass.replaceChildren(...(navn ? [h('span', { class: 'r-merke-overflodig' }, h('span', { class: 'r-ik', 'aria-hidden': 'true', html: ikon.info }), h('span', {}, tekst))] : []));
  }
}

/** Den samlede listen over tilgangene i en rolle, gruppert i fast rekkefølge. Gir en liste med grupper (tomme grupper vises
 *  ikke). o: { opp (pakker, roller, tjenester), ws, aid, rid, les, lenke(e, href), fjern(type, id, navn, knapp), handlinger(e, t) }. */
const lenkeAttr = (o, href) => (o.lenke ? { href, onclick: (e) => o.lenke(e, href) } : { href });
/** En rad i listen: typeetikett, navn, handlinger og «Fjern». */
const tilgangRad = (o, { type, etikett = null, id, navn, attr, href, info, beskrivelse, merknad, ekstra, data: d }) => h('li', { class: `r-trad r-trad-${type}`, 'data-boble-rad': '', ...d },
  typeEtikett(type, etikett),
  h('div', { class: 'r-trad-tekst' },
    href ? h('a', { class: 'r-tnavn', ...attr, ...lenkeAttr(o, href) }, navn) : h('span', { class: 'r-tnavn' }, navn),
    info ? h('span', { class: 'r-tinfo' }, info) : null,
    beskrivelse ? h('span', { class: 'r-tbeskr' }, beskrivelse) : null,
    ...(merknad || [])),
  ekstra ? h('div', { class: 'r-trad-ekstra' }, ekstra) : null,
  o.fjern ? h('button', { type: 'button', class: 'r-fjern', 'aria-label': (o.fjernAria || T.fjernFraRollen)(navn), onclick: (e) => o.fjern(type, id, navn, e.currentTarget) },
    h('span', { class: 'r-ik', 'aria-hidden': 'true', html: ikon.kryss }), h('span', { class: 'r-fjern-tekst' }, T.fjernKort)) : null);
const tilgangGruppe = (type, id, tittel, rader, forklaring = null) => (rader.length ? h('div', { class: 'r-tgruppe r-tgruppe-' + type, 'data-gruppe': type, id },
  h('h3', { class: 'r-tgruppe-t', id: id + '-t' }, tittel), forklaring,
  h('ul', { class: 'r-tliste', id: type === 'enkelt' ? 'r-enkeltliste' : null, 'aria-labelledby': id + '-t' }, rader)) : null);
function tilgangListe(r, o) {
  const { opp, ws } = o;
  const rolleNavn = Object.fromEntries(ws.roller.map((x) => [x.id, x.navn]));
  const rad = (x) => tilgangRad(o, x);
  const gruppe = tilgangGruppe;
  const pakker = r.pakker.map((id) => {
    const p = opp.pakker[id] || { navn: id };
    return rad({ type: 'pakke', id, navn: p.navn, href: '#/pakke/' + enc(id), data: { 'data-pakke': id },
      info: T.pakkeInfo(p.omradeNavn, p.tjenester != null ? T.tjenester(p.tjenester) : null),
      merknad: p.finnesIkke ? [h('span', { class: 'r-chip-note' }, T.finnesIkke)] : null });
  });
  const skr = r.skreddersydde.map((id) => {
    const p = ws.pakker.find((x) => x.id === id) || { id, navn: id, beskrivelse: '', antall: { tjenester: 0, tilganger: 0 }, brukesI: [] };
    const href = o.les ? null : o.rid ? rlenke(o.aid, 'rolle', o.rid, 'pakke', p.id) : rlenke(o.aid, 'pakke', p.id);
    return rad({ type: 'skr', id, navn: p.navn, href, data: { 'data-pakke': id }, beskrivelse: p.beskrivelse,
      info: [T.tjenester(p.antall.tjenester), T.tilganger(p.antall.tilganger),
        p.brukesI.length ? `${T.brukesI(p.brukesI.length)} (${p.brukesI.map((x) => rolleNavn[x] || x).join(', ')})` : T.brukesIIngen].join(' · '),
      merknad: [!o.les && o.rid && p.lagetFor === o.rid ? h('span', { class: 'r-tmerk r-kobber' }, T.lagetForDenne) : null,
        h('span', { class: 'r-merke-plass', 'data-merke': 'skr:' + id })].filter(Boolean) });
  });
  const enkelt = r.enkelttilganger.map((e) => {
    const t = opp.tjenester[e.tjeneste] || { tittel: e.tjeneste };
    return rad({ type: 'enkelt', id: e.tjeneste, navn: t.tittel, attr: tjLang(e.tjeneste), href: '#/tjeneste/' + enc(e.tjeneste), data: { 'data-tjeneste': e.tjeneste },
      info: [t.eier, e.tjeneste].filter(Boolean).join(' · '),
      merknad: [t.finnesIkke ? h('span', { class: 'r-chip-note' }, T.finnesIkke) : null, h('span', { class: 'r-merke-plass', 'data-merke': e.tjeneste })].filter(Boolean),
      ekstra: o.handlinger ? o.handlinger(e, t) : h('span', { class: 'r-thl' }, hlRekke(e.handlinger)) });
  });
  const roller = r.altinnRoller.map((id) => {
    const x = opp.roller[id] || { navn: id };
    // Eldre rollevalg: vis registeret rollen er fra (visningskilde, f.eks. Enhetsregisteret), ikke rå kilde fra Altinn.
    return rad({ type: 'rolle', id, navn: x.navn, info: x.visningskilde || x.kilde || '', data: { 'data-rolle': id, title: T.rolleTittel(x) } });
  });
  return [
    gruppe('pakke', 'r-gr-pakker', T.gruppePakker(pakker.length), pakker),
    gruppe('skr', 'r-gr-skr', T.gruppeSkr(skr.length), skr),
    gruppe('enkelt', 'r-gr-enkelt', T.gruppeEnkelt(enkelt.length), enkelt),
    gruppe('rolle', 'r-gr-roller', T.gruppeRoller(roller.length), roller, o.les ? null : avsnitt(T.rolleUtfases, 'r-mini r-utfases-merknad')),
  ].filter(Boolean);
}

/** Handlingene en kilde gir for tjenesten i dag (svar fra GET /api/tjeneste/{id}), eller null om den ikke gir den.
 *  Tilsvarer r_kilde_gir i api/roller.php. */
function kildeGir(d, kilde) {
  if (kilde === 'enkelttilgang') return d.tjeneste.enkeltvis ? (d.enkeltHandlinger || []) : null;
  const i = String(kilde).indexOf(':');
  const typ = String(kilde).slice(0, i), id = String(kilde).slice(i + 1);
  const x = ((d.gisAv || {})[typ === 'pakke' ? 'pakker' : typ === 'rolle' ? 'roller' : ''] || []).find((p) => p.id === id);
  return x ? x.handlinger : null;
}
/** Hva en lagret tilgang gir i dag: snittet med det kilden gir; tom liste når kilden ikke har handlinger; null = ingenting.
 *  Tilsvarer r_gir_na i api/roller.php. */
function girNa(gir, hs) {
  if (gir == null) return null;
  if (!gir.length || !hs.length) return !gir.length && !hs.length ? [] : null;
  const x = hs.filter((a) => gir.includes(a));
  return x.length ? x : null;
}

/** Samlet tilgang for en rolle regnet ut i nettleseren, med samme form som GET …/roller/{rid}/samlet (r_samlet i
 *  api/roller.php). Brukes i redigeringen, så listen også viser endringer som ikke er lagret. Skreddersydde tilganger og
 *  enkelttilganger snittes med det kilden gir i dag, som på serveren. Roller (kan bare være lagret fra før) tas fra
 *  serverens samlede tilgang (serverSam: løfte eller null), for GET /api/rolle/{id} gir høyst 500 direkte tilganger. */
async function samletUtkast(r, ws, info, serverSam = null) {
  const u = new Map();
  const kilder = [];
  const legg = (tj, hs, k) => {
    if (!tj) return;
    if (!u.has(tj.id)) u.set(tj.id, { tjeneste: tj, h: new Set(), k: new Map() });
    const x = u.get(tj.id);
    for (const a of hs) x.h.add(a);
    const nk = k.type + ':' + k.id;
    if (!x.k.has(nk)) x.k.set(nk, { ...k, handlinger: new Set() });
    for (const a of hs) x.k.get(nk).handlinger.add(a);
  };
  const kort = (id) => {
    const t = info.tjenester[id] || ws.oppslag.tjenester[id];
    return t && !t.finnesIkke ? { id, tittel: t.tittel, eier: t.eier, eierId: t.eierId, enkeltvis: !!t.enkeltvis } : null;
  };
  const skr = r.skreddersydde.map((sid) => ws.pakker.find((p) => p.id === sid)).filter(Boolean);
  const tjIder = [...new Set([...skr.flatMap((s) => s.tilganger.map((t) => t.tjeneste)), ...r.enkelttilganger.map((e) => e.tjeneste)])];
  const [pd, tjd, sam] = await Promise.all([
    Promise.all(r.pakker.map(hentPakkeD)),
    Promise.all(tjIder.map(async (id) => [id, await hentTj(id)])).then((l) => new Map(l)),
    r.altinnRoller.length && serverSam ? serverSam : null,
  ]);
  /** Det tilgangen gir i dag; uten svar for tjenesten (nettfeil) brukes de lagrede handlingene. */
  const naa = (tid, kilde, hs) => { const d = tjd.get(tid); return d ? girNa(kildeGir(d, kilde), hs) : hs; };
  r.pakker.forEach((id, i) => {
    const d = pd[i];
    if (!d) return;
    const k = { type: 'pakke', id, navn: d.pakke.navn };
    kilder.push(k);
    for (const t of d.tilganger) legg(t.tjeneste, t.handlinger, k);
  });
  for (const id of r.altinnRoller) {
    const sk = sam && sam.kilder.find((x) => x.type === 'rolle' && x.id === id);
    if (sk) {
      const k = { type: 'rolle', id, navn: sk.navn };
      kilder.push(k);
      for (const t of sam.tilganger) for (const x of t.kilder) if (x.type === 'rolle' && x.id === id) legg(t.tjeneste, x.handlinger, k);
      continue;
    }
    // Uten serverens svar: GET /api/rolle/{id} (direkte tilganger kan være kuttet ved 500).
    const d = await hentRolleD(id);
    if (!d) continue;
    const k = { type: 'rolle', id, navn: d.rolle.navn };
    kilder.push(k);
    for (const t of d.direkteTilganger) legg(kort(t.tjeneste.id) || t.tjeneste, t.handlinger, k);
    for (const p of await Promise.all(d.pakker.map((x) => hentPakkeD(x.id)))) for (const t of p ? p.tilganger : []) legg(t.tjeneste, t.handlinger, k);
  }
  for (const s of skr) {
    const k = { type: 'skreddersydd', id: s.id, navn: s.navn };
    kilder.push(k);
    for (const t of s.tilganger) { const hs = naa(t.tjeneste, t.kilde, t.handlinger); if (hs) legg(kort(t.tjeneste), hs, k); }
  }
  if (r.enkelttilganger.length) {
    const k = { type: 'enkelttilgang', id: 'enkelttilgang', navn: T.enkelttilgangNavn };
    kilder.push(k);
    for (const e of r.enkelttilganger) { const hs = naa(e.tjeneste, 'enkelttilgang', e.handlinger); if (hs) legg(kort(e.tjeneste), hs, k); }
  }
  const tilganger = [...u.values()].map((x) => ({ tjeneste: x.tjeneste, handlinger: sorterHl([...x.h]),
    kilder: [...x.k.values()].map((k) => ({ ...k, handlinger: sorterHl([...k.handlinger]) })), overlapp: x.k.size > 1 }));
  return { tilganger, kilder, antall: { tjenester: tilganger.length, overlapp: tilganger.filter((t) => t.overlapp).length } };
}

/** Grupperer samlet tilgang tematisk: fullmaktsområde → kilde → tjenester. Hver tjeneste står én gang, under første kilde i
 *  rekkefølgen pakke → skreddersydd → enkelttilgang → rolle (eldre valg); de andre kildene vises ved tjenesten. Området er pakkens;
 *  for skreddersydde pakker området til pakken tilgangen er hentet fra. For enkelttilganger (og skreddersydde tilganger uten
 *  pakke) velges blant pakkene som gir tjenesten: først en pakke i rollen, så pakker for virksomheter framfor privatpersoner,
 *  vanlige områder framfor særskilte fullmakter (revisor, regnskapsfører, konkursbo), så pakken som gir flest av rollens
 *  tjenester (da havner tjenestene i en pakke det varsles om, samlet), og til slutt den minste pakken (mest avgrenset). */
const TYPE_ORDEN = ['pakke', 'skreddersydd', 'enkelttilgang', 'rolle'];
async function temaGrupper(sam, ws, rolle = null) {
  let omr = {};
  try { omr = pakkeOppslag(await hentOmrader()); } catch { /* uten områder: alt under «Utenfor fullmaktsområdene» */ }
  const iRollen = new Set(rolle ? rolle.pakker : []);
  const rader = sam.tilganger.map((t) => {
    const kilder = [...t.kilder].sort((a, b) => TYPE_ORDEN.indexOf(a.type) - TYPE_ORDEN.indexOf(b.type) || sammenlign(a.navn, b.navn));
    const k = kilder[0];
    let o = null;
    if (k.type === 'pakke') o = omr[k.id];
    else if (k.type === 'skreddersydd') {
      const s = ws.pakker.find((p) => p.id === k.id);
      const x = s && s.tilganger.find((y) => y.tjeneste === t.tjeneste.id && String(y.kilde).startsWith('pakke:'));
      if (x) o = omr[x.kilde.slice(6)];
    }
    return { t, k, andre: kilder.slice(1), o };
  });
  // Kandidatpakker for radene uten område, og hvor mange av disse tjenestene hver pakke gir.
  const mangler = rader.filter((x) => !x.o && x.k.type !== 'rolle');
  const kand = new Map(await Promise.all(mangler.map(async (x) => {
    const d = await hentTj(x.t.tjeneste.id);
    return [x.t.tjeneste.id, d ? [...new Set(d.gisAv.pakker.map((p) => p.id))].filter((id) => omr[id]) : []];
  })));
  const antall = new Map();
  for (const l of kand.values()) for (const id of l) antall.set(id, (antall.get(id) || 0) + 1);
  const rang = (id) => [iRollen.has(id) ? 0 : 1, omr[id].gruppetype === 'Person' ? 1 : 0, omr[id].gruppe === 'Særskilt' ? 1 : 0, -(antall.get(id) || 0), omr[id].antallTjenester || 0];
  const forst = (a, b) => { const x = rang(a), y = rang(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return sammenlign(omr[a].navn, omr[b].navn); };
  for (const x of mangler) { const l = [...(kand.get(x.t.tjeneste.id) || [])].sort(forst); if (l.length) x.o = omr[l[0]]; }
  for (const x of rader) x.omrade = x.k.type === 'rolle' ? T.rollerOmrade : x.o ? x.o.omradeNavn : T.utenOmrade;
  const omrader = new Map();
  for (const x of rader) {
    if (!omrader.has(x.omrade)) omrader.set(x.omrade, new Map());
    const g = omrader.get(x.omrade);
    const nk = x.k.type + ':' + x.k.id;
    if (!g.has(nk)) g.set(nk, { kilde: x.k, rader: [] });
    g.get(nk).rader.push(x);
  }
  const sist = [T.utenOmrade, T.rollerOmrade];
  return [...omrader.entries()].sort(([a], [b]) => (sist.indexOf(a) - sist.indexOf(b)) || sammenlign(a, b)).map(([navn, g]) => ({
    navn,
    kilder: [...g.values()].sort((a, b) => TYPE_ORDEN.indexOf(a.kilde.type) - TYPE_ORDEN.indexOf(b.kilde.type) || sammenlign(a.kilde.navn, b.kilde.navn))
      .map((x) => ({ ...x, rader: x.rader.sort((a, b) => sammenlign(a.t.tjeneste.tittel, b.t.tjeneste.tittel)) })),
  }));
}

/** «Alle tjenester rollen gir» (brukerens «samtlige enkelttilganger kombinasjonen gir»): alle tjenestene kombinasjonen gir, alfabetisk eller tematisk (valget huskes i
 *  nettleseren). hent: async () → samlet tilgang (form som /samlet). kort: eget kort (redigering) eller seksjon i lesevisningen. */
function alleSeksjon({ hent, ws, rolle = null, merknad = null, lenke = null, kort = true }) {
  let modus = les(LS.visning) === 'tematisk' ? 'tematisk' : 'alfabetisk';
  let apen = false;
  let sam = null;
  let nr = 0;
  let tegnNr = 0;
  const antallEl = h('span', { class: 'r-antall-tall' });
  const visTekst = h('span', {}, T.visAlle);
  const vis = h('button', { type: 'button', class: 'knapp r-knapp sekundar liten', id: 'r-vis-alle', 'aria-expanded': 'false', 'aria-controls': 'r-alle-innhold' },
    h('span', { class: 'r-ik r-menypil', 'aria-hidden': 'true', html: ikon.pilned }), visTekst);
  const valgKnapp = (m, id, tekst) => h('button', { type: 'button', id, 'aria-pressed': String(modus === m), onclick: () => settModus(m) }, tekst);
  const alfa = valgKnapp('alfabetisk', 'r-alle-alfa', T.alfabetisk);
  const tema = valgKnapp('tematisk', 'r-alle-tema', T.tematisk);
  const statusEl = h('p', { class: 'r-mini', id: 'r-alle-status', role: 'status' });
  const liste = h('div', { class: 'r-alle-liste', id: 'r-alle-liste' });
  const innhold = h('div', { class: 'r-alle-innhold', id: 'r-alle-innhold', hidden: true },
    avsnitt(T.alleHjelp, 'r-liten r-dempet'), merknad ? avsnitt(merknad, 'r-mini') : null,
    h('div', { class: 'r-alle-verktoy' }, h('span', { class: 'r-etikett-inline', id: 'r-alle-rekkefolge' }, T.rekkefolge),
      h('div', { class: 'segment r-visningsvalg', role: 'group', 'aria-labelledby': 'r-alle-rekkefolge' }, alfa, tema), statusEl),
    liste);
  const el = h('section', { class: (kort ? 'r-kort ' : 'r-lesseksjon ') + 'r-alle', id: 'r-alle', 'aria-labelledby': 'r-alle-t' },
    h('div', { class: 'r-alle-hode' }, h('h2', { class: 'r-seksjon-tittel', id: 'r-alle-t' }, T.alleTittel, antallEl), vis), innhold);
  const lenkeAttr = (href) => (lenke ? { href, onclick: (e) => lenke(e, href) } : { href });
  const tjRad = (t, kilder, merk) => h('li', { class: 'r-alle-rad' + (t.overlapp ? ' r-alle-overlapp' : ''), 'data-tjeneste': t.tjeneste.id, 'data-boble-rad': '' },
    h('div', { class: 'r-alle-tj' }, h('span', { class: 'rad-ik r-ik', 'aria-hidden': 'true', html: TYPEIKON.tjeneste }),
      h('div', { class: 'r-alle-tekst' },
        h('a', { class: 'r-tnavn', ...lenkeAttr('#/tjeneste/' + enc(t.tjeneste.id)) }, h('span', tjLang(t.tjeneste.id), t.tjeneste.tittel, t.tjeneste.enkeltvis ? enkIkon() : null)),
        h('span', { class: 'r-tinfo r-med-hl' }, t.tjeneste.eier ? h('span', {}, t.tjeneste.eier) : null, hlRekke(t.handlinger)))),
    kilder.length ? h('div', { class: 'r-chips r-alle-kilder', role: 'group', 'aria-label': T.kilderTil(t.tjeneste.tittel) },
      merk ? h('span', { class: 'r-mini' }, merk) : null, ...kilder.map(kildeChip)) : null,
    t.overlapp ? h('span', { class: 'r-overlappmerke' }, T.flereKilder(t.kilder.length)) : null);
  const tegn = async () => {
    const g = ++tegnNr;
    if (!sam) { liste.replaceChildren(avsnitt(T.alleHenter, 'r-liten r-dempet')); return; }
    if (!sam.tilganger.length) { liste.replaceChildren(avsnitt(T.alleTom, 'r-liten r-dempet')); statusEl.textContent = ''; return; }
    if (modus === 'alfabetisk') {
      const rader = [...sam.tilganger].sort((a, b) => sammenlign(a.tjeneste.tittel, b.tjeneste.tittel));
      liste.replaceChildren(h('ul', { class: 'r-alleliste', 'data-modus': 'alfabetisk' }, rader.map((t) => tjRad(t, t.kilder, null))));
      statusEl.textContent = T.tjenester(rader.length) + '.';
      return;
    }
    const grupper = await temaGrupper(sam, ws, typeof rolle === 'function' ? rolle() : rolle);
    if (g !== tegnNr || modus !== 'tematisk') return;
    liste.replaceChildren(...grupper.map((o, i) => h('section', { class: 'r-tema', 'data-omrade': o.navn, 'aria-labelledby': 'r-tema-' + i },
      h('h3', { class: 'r-tema-t', id: 'r-tema-' + i }, o.navn, h('span', { class: 'r-antall-tall' }, ` (${o.kilder.reduce((s, k) => s + k.rader.length, 0)})`)),
      ...o.kilder.map((k, j) => h('div', { class: 'r-tema-kilde', 'data-kilde': k.kilde.type },
        // For enkelttilganger er typen selv overskriften («Enkelttilganger (3)»), ellers typen og navnet på kilden.
        h('h4', { class: 'r-tema-kilde-t', id: `r-tema-${i}-${j}` }, k.kilde.type === 'enkelttilgang'
          ? typeEtikett('enkelt', T.gruppeEnkelt(k.rader.length))
          : [typeEtikett(KILDETYPE[k.kilde.type]), h('span', {}, `${k.kilde.navn} (${k.rader.length})`)]),
        h('ul', { class: 'r-alleliste', 'data-modus': 'tematisk', 'aria-labelledby': `r-tema-${i}-${j}` }, k.rader.map((x) => tjRad(x.t, x.andre, x.andre.length ? T.ogsaFra : null))))))));
    statusEl.textContent = T.alleTall(sam.tilganger.length, grupper.length);
  };
  function settModus(m) {
    modus = m;
    skriv(LS.visning, m);
    alfa.setAttribute('aria-pressed', String(m === 'alfabetisk'));
    tema.setAttribute('aria-pressed', String(m === 'tematisk'));
    tegn();
  }
  vis.addEventListener('click', () => {
    apen = !apen;
    innhold.hidden = !apen;
    vis.setAttribute('aria-expanded', String(apen));
    vis.classList.toggle('apen', apen);
    visTekst.textContent = apen ? T.skjulAlle : T.visAlle;
    if (apen) tegn();
  });
  const oppdater = async () => {
    const g = ++nr;
    let s = null;
    try { s = await hent(); } catch { s = null; }
    if (g !== nr) return;
    sam = s;
    antallEl.textContent = T.alleAntall(s ? s.tilganger.length : null);
    if (apen) tegn();
  };
  return { el, oppdater };
}

/* ---------- RS10/RS11 skreddersydd pakke ---------- */
async function visPakke(ws, pid, rid) {
  const aid = ws.arbeidsomrade.id;
  const lagret = pid ? ws.pakker.find((p) => p.id === pid) : null;
  if (pid && !lagret) throw Object.assign(new Error(T.ukjentPakke), { status: 404 });
  const rolle = rid ? ws.roller.find((r) => r.id === rid) : null;
  if (rid && !rolle) throw Object.assign(new Error(T.ukjentRolle), { status: 404 });
  const omrader = await alleOmrader();
  if (!gyldig()) return;
  const pakkeInfo = {};
  for (const o of omrader) for (const p of o.pakker) pakkeInfo[p.id] = { ...p, omrade: o.id, omradeNavn: o.navn };
  if (!S.pakke || S.pakke.rute !== adr.naa()) {
    const t = new Map();
    for (const x of lagret ? lagret.tilganger : []) t.set(x.tjeneste + '|' + x.kilde, { tjeneste: x.tjeneste, kilde: x.kilde, handlinger: new Set(x.handlinger), lagret: x.handlinger, tomOk: !x.handlinger.length });
    S.pakke = {
      rute: adr.naa(), endret: false, lest: lagret ? lagret.endret : null, navn: lagret ? lagret.navn : '', beskrivelse: lagret ? lagret.beskrivelse : '', tilganger: t,
      velger: null, pakkeSok: '', pakkeVis: TREFF_SIDE, sok: {}, apne: new Set(), mulige: new Map(),
      tjInfo: { ...ws.oppslag.tjenester }, rolleInfo: { ...ws.oppslag.roller },
    };
  }
  const u = S.pakke;
  const erRolleKilde = (k) => String(k).startsWith('rolle:');
  const tittel = lagret ? lagret.navn : T.nyPakkeTittel;
  C.tittel(tittel);
  const endre = () => { u.endret = true; };
  const feil = feilboks('r-pakke-feil');
  const tilbake = rolle ? rlenke(aid, 'rolle', rolle.id) : rlenke(aid);
  const forlat = async (e, href) => {
    if (!u.endret) return;
    e.preventDefault();
    if (await dialog({ tittel: T.bForlat, tekst: T.bForlatTekst, knapp: T.bForlatKnapp })) { S.pakke = null; adr.gaa(href); }
  };
  const lagre = async () => {
    visFeil(feil, null);
    if (!u.navn.trim()) { visFeil(feil, T.pakkeTrengerNavn, midt().querySelector('#r-pakke-navn')); return; }
    const uten = [...u.tilganger.values()].find((x) => !x.handlinger.size && !x.tomOk);
    if (uten) { visFeil(feil, T.handlingMangler((u.tjInfo[uten.tjeneste] || {}).tittel || uten.tjeneste)); return; }
    const tilganger = [...u.tilganger.values()].map((x) => ({ tjeneste: x.tjeneste, kilde: x.kilde, handlinger: sorterHl([...x.handlinger]) }));
    if (!tilganger.length) { visFeil(feil, T.pakkeTrengerTilgang); return; }
    const btn = midt().querySelector('#r-lagre-pakke');
    btn.disabled = true;
    try {
      const kropp = { navn: u.navn.trim(), beskrivelse: u.beskrivelse.trim(), tilganger };
      if (lagret) await rapi('PUT', `arbeidsomrade/${aid}/pakker/${lagret.id}`, { ...kropp, endret: u.lest });
      else await rapi('POST', `arbeidsomrade/${aid}/pakker`, rolle ? { ...kropp, forRolle: rolle.id } : kropp);
      S.pakke = null;
      // Ny pakke uten rolle: tilbake til oversikten, der den står i listen over skreddersydde pakker.
      C.meld(!lagret && !rolle ? T.pakkeLagretFelles(kropp.navn) : T.pakkeLagret);
      adr.gaa(tilbake);
    } catch (f) { visFeil(feil, f); btn.disabled = false; feil.scrollIntoView({ block: 'nearest' }); }
  };
  const slett = async () => {
    const roller = lagret.brukesI.map((id) => (ws.roller.find((r) => r.id === id) || {}).navn || id);
    if (!await dialog({ tittel: T.bSlettPakke(lagret.navn), tekst: T.bSlettPakkeTekst(roller, lagret.antall.tjenester, lagret.antall.tilganger),
      knapp: T.bSlettPakkeKnapp, avkryss: roller.length > 1 ? T.bSlettPakkeAvkryss(roller.length) : null })) return;
    try {
      await rapi('DELETE', `arbeidsomrade/${aid}/pakker/${lagret.id}`, {});
      S.pakke = null;
      C.meld(T.pakkeSlettet(lagret.navn));
      adr.gaa(tilbake);
    } catch (f) { visFeil(feil, f); }
  };
  const kildeNavn = (kilde) => {
    if (kilde === 'enkelttilgang') return T.enkelttilgangNavn;
    const [t, id] = [kilde.slice(0, kilde.indexOf(':')), kilde.slice(kilde.indexOf(':') + 1)];
    return t === 'pakke' ? (pakkeInfo[id] || ws.oppslag.pakker[id] || { navn: id }).navn : (u.rolleInfo[id] || { navn: id }).navn;
  };

  const kopiMerknad = h('p', { class: 'r-hjelp r-utfases-merknad', id: 'r-kopi-merknad', role: 'status', hidden: true });
  const hode = h('section', { class: 'r-kort r-redhode' },
    h('div', { class: 'r-redhode-topp' },
      h('div', {}, rolle && !lagret ? overlinje(T.forRollen(rolle.navn), '', 'egenrolle') : overlinje(T.typeSkr, '', 'skr'),
        h('div', { class: 'r-kort-tittel' }, h('h1', { class: 'h1', tabindex: '-1' }, tittel), h('span', { class: 'r-obs' }, T.finnesIkkeIAltinn))),
      h('div', { class: 'r-knapperad r-hoyrestilt' },
        lagret ? knapp(T.slettPakken, { klasse: 'fare', ikon: 'soppel', id: 'r-slett-pakke', onclick: slett }) : null,
        lagret ? rapportKnappR('pakke', ws, { pid: lagret.id }) : null,
        knapp(T.lagre, { klasse: 'primar', ikon: 'hake', id: 'r-lagre-pakke', onclick: lagre }))),
    !lagret ? avsnitt(rolle ? T.nyPakkeIngress : T.nyPakkeIngressFelles, 'r-tekst') : null,
    feil,
    h('div', { class: 'r-feltrad r-feltrad-2' },
      felt({ id: 'r-pakke-navn', etikett: T.navn, verdi: u.navn, plass: T.pakkeNavnEksempel, hjelp: T.ikkePersonopplysninger, oninput: (e) => { u.navn = e.target.value; endre(); } }),
      felt({ id: 'r-pakke-beskrivelse', etikett: T.beskrivelse, verdi: u.beskrivelse, plass: T.beskrivelseEksempel, hjelp: T.beskrivelseHjelp, maks: 1000, oninput: (e) => { u.beskrivelse = e.target.value; endre(); } })),
    !lagret && ws.pakker.length ? h('div', { class: 'r-feltgruppe r-kopi' }, h('label', { for: 'r-kopi-av', class: 'r-etikett' }, T.kopiAv),
      h('select', { id: 'r-kopi-av', class: 'felt r-felt r-velger', 'aria-describedby': 'r-kopi-hjelp', onchange: (e) => {
        const p = ws.pakker.find((x) => x.id === e.target.value);
        u.tilganger = new Map();
        // En rolle kan ikke være kilde i en skreddersydd pakke: tilganger fra roller kopieres ikke.
        const utenRolle = (p ? p.tilganger : []).filter((x) => erRolleKilde(x.kilde)).length;
        kopiMerknad.textContent = utenRolle ? T.kopiUtenRoller(utenRolle) : '';
        kopiMerknad.hidden = !utenRolle;
        for (const x of p ? p.tilganger.filter((y) => !erRolleKilde(y.kilde)) : []) u.tilganger.set(x.tjeneste + '|' + x.kilde, { tjeneste: x.tjeneste, kilde: x.kilde, handlinger: new Set(x.handlinger), lagret: x.handlinger, tomOk: !x.handlinger.length });
        oppdater(); hentMulige();
      } }, h('option', { value: '' }, T.kopiIngen), ...ws.pakker.map((p) => h('option', { value: p.id }, p.navn))),
      h('p', { class: 'r-hjelp', id: 'r-kopi-hjelp' }, T.kopiHjelp), kopiMerknad) : null);

  const nokkelFor = (tid, kilde) => tid + '|' + kilde;
  const idFor = (tid, kilde) => (tid + '-' + kilde).replace(/[^A-Za-z0-9_-]/g, '_');
  const settTilgang = (info, kilde, handlinger) => {
    u.tjInfo[info.id] = { ...(u.tjInfo[info.id] || {}), ...info };
    u.tilganger.set(nokkelFor(info.id, kilde), { tjeneste: info.id, kilde, handlinger: new Set(handlinger), tomOk: !handlinger.length });
    u.mulige.set(nokkelFor(info.id, kilde), handlinger);
  };
  const seksjon = tilgangSeksjon(u, { velgerTittel: T.pakkeVelgerTittel,
    valg: [
      { id: 'r-lt-pakke', type: 'pakke', tekst: T.ltFraPakke, hjelp: T.ltFraPakkeHjelp },
      { id: 'r-lt-tjeneste', type: 'tjeneste', tekst: T.ltFraTjeneste, hjelp: T.ltFraTjenesteHjelp },
      { id: 'r-lt-enkelt', type: 'enkelt', tekst: T.ltEnkelt, hjelp: T.ltEnkeltHjelp }],
    velgere: { pakke: () => pakkeVelger(), tjeneste: () => tjenesteVelger(), enkelt: () => enkeltVelger() } });
  const { tittelEl, listeEl, meld, fokuser } = seksjon;
  const oppdater = () => { endre(); tegnListe(); seksjon.oppfrisk(); };
  /** Avkryssing for en tjeneste fra én kilde. Handlingene velges etterpå, på raden i listen. */
  const tjRad = (info, kilde, mulige, merkelapp = null) => {
    const id = 'r-tj-' + idFor(info.id, kilde);
    const kanIkke = !mulige.length && kilde !== 'enkelttilgang';
    const boks = h('input', { type: 'checkbox', id, class: 'r-avkryss', disabled: kanIkke, onchange: () => {
      if (boks.checked) settTilgang(info, kilde, mulige); else u.tilganger.delete(nokkelFor(info.id, kilde));
      oppdater(); fokuser('#' + id);
      meld(boks.checked ? T.lagtTilPakken(info.tittel) : T.fjernetPakken(info.tittel));
    } });
    boks.checked = u.tilganger.has(nokkelFor(info.id, kilde));
    return h('li', { class: 'r-tjrad' + (boks.checked ? ' valgt' : ''), 'data-tjeneste': info.id, 'data-kilde': kilde, 'data-boble-rad': '' }, boks,
      h('label', { for: id, class: 'r-tjrad-tekst' }, h('span', { class: 'r-tjnavn', ...(merkelapp ? {} : tjLang(info.id)) }, merkelapp || info.tittel, info.enkeltvis && !merkelapp ? enkIkon() : null),
        merkelapp ? null : h('span', { class: 'r-mini' }, info.eier || '')),
      kanIkke ? h('span', { class: 'hl ingen', 'data-boble': T.utenRegelHjelp }, T.utenRegel) : h('span', { class: 'r-mini' }, mulige.length ? sorterHl(mulige).map(hl).join(', ') : T.utenHandlinger));
  };
  /** Innholdet hentes når noe åpnes, og velgeren tegnes på nytt når det er kommet. */
  const utvidet = (kart, hentEn, id, innhold) => {
    const d = kart.get(id);
    if (d) return innhold(d);
    hentEn(id).then((x) => { if (x) kart.set(id, x); else { u.apne.delete(id); C.meld(T.ikkeHentet); }
      // Treffene tegnes på nytt: fokus skal stå på den samme knappen.
      const f = document.activeElement, med = f && f.id && seksjon.el.contains(f);
      seksjon.oppfrisk(); if (med && !f.isConnected) fokuser('#' + CSS.escape(f.id)); });
    return avsnitt(T.henter, 'r-liten r-dempet');
  };
  const veksle = (id, sel) => { if (!u.apne.delete(id)) u.apne.add(id); seksjon.oppfrisk(); fokuser(document.querySelector(sel) ? sel : '.r-velger .r-sokfelt'); };

  /* velger: tjenester fra en offisiell tilgangspakke, alle eller noen */
  const pakkeVelger = () => {
    const sok = h('input', { id: 'r-pakkesok', class: 'felt r-felt r-sokfelt', type: 'search', placeholder: T.sokPakkerPlass, autocomplete: 'off', 'aria-describedby': 'r-pakkesok-tips' });
    sok.value = u.pakkeSok;
    const status = h('p', { class: 'r-mini r-dempet', role: 'status', id: 'r-pakkestatus' });
    const grupper = h('div', { class: 'r-grupper', id: 'r-pakketreff' });
    const gruppe = (p) => {
      const kilde = 'pakke:' + p.id;
      const apen = u.apne.has(kilde);
      const innhold = apen ? utvidet(pakkeD, (k) => hentPakkeD(k.slice(6)), kilde, (d) => h('ul', { class: 'r-tjliste' }, d.tilganger.map((t) => tjRad(t.tjeneste, kilde, t.handlinger)))) : null;
      const kan = apen && pakkeD.has(kilde) ? pakkeD.get(kilde).tilganger.filter((t) => t.handlinger.length) : [];
      const alle = kan.length > 0 && kan.every((t) => u.tilganger.has(nokkelFor(t.tjeneste.id, kilde)));
      const n = [...u.tilganger.values()].filter((x) => x.kilde === kilde).length;
      return h('div', { class: 'r-gruppe', 'data-pakke': p.id },
        h('div', { class: 'r-gruppe-hode' }, chip('pakke', p.navn), h('span', { class: 'r-liten' }, `${p.omradeNavn} · ${T.valgtAv(n, p.antallTjenester)}`),
          h('div', { class: 'r-knapperad r-gruppe-knapper' },
            kan.length ? knapp(alle ? T.fjernAlle : T.velgAlle, { klasse: 'sekundar liten', ikon: alle ? 'kryss' : 'hake', id: 'r-alle-' + p.id, aria: `${alle ? T.fjernAlle : T.velgAlle}: ${p.navn}`, onclick: () => {
              for (const t of kan) {
                const k = nokkelFor(t.tjeneste.id, kilde);
                if (alle) u.tilganger.delete(k); else if (!u.tilganger.has(k)) settTilgang(t.tjeneste, kilde, t.handlinger);
              }
              oppdater(); fokuser('#' + CSS.escape('r-alle-' + p.id));
              meld(alle ? T.fjernetPakken(p.navn) : T.lagtTilPakken(p.navn));
            } }) : null,
            knapp(apen ? T.skjulTjenester : T.velgTjenester, { klasse: 'sekundar liten', id: 'r-apne-' + p.id, 'aria-expanded': apen ? 'true' : 'false', aria: `${apen ? T.skjulTjenester : T.velgTjenester}: ${p.navn}`,
              onclick: () => veksle(kilde, '#' + CSS.escape('r-apne-' + p.id)) }))),
        innhold);
    };
    const tegn = () => {
      const q = norm(u.pakkeSok.trim());
      // Uten søk vises pakkene tilgangene alt er hentet fra, og pakkene i tilgangsprofilen den skreddersydde pakken lages for.
      const brukt = new Set([...[...u.tilganger.values()].filter((x) => x.kilde.startsWith('pakke:')).map((x) => x.kilde.slice(6)), ...[...u.apne].filter((k) => k.startsWith('pakke:')).map((k) => k.slice(6)), ...(rolle ? rolle.pakker : [])]);
      const treff = Object.values(pakkeInfo).filter((p) => p.antallTjenester && (q.length < 2 ? brukt.has(p.id) : norm(p.navn).includes(q) || norm(p.omradeNavn).includes(q)))
        .sort((x, y) => (q.length < 2 ? 0 : norm(y.navn).startsWith(q) - norm(x.navn).startsWith(q)) || sammenlign(x.navn, y.navn));
      status.textContent = q.length < 2 ? '' : treff.length ? T.tilgangspakker(treff.length) : T.ingenSokTreff;
      const f = visFlere(u.pakkeVis, treff.length, () => { const n = u.pakkeVis; u.pakkeVis += TREFF_SIDE; tegn(); fokuser('#' + CSS.escape('r-apne-' + treff[n].id)); });
      grupper.replaceChildren(...treff.slice(0, u.pakkeVis).map(gruppe), ...(f ? [f] : []));
    };
    sok.addEventListener('input', () => { u.pakkeSok = sok.value; u.pakkeVis = TREFF_SIDE; tegn(); });
    seksjon.oppfrisk = tegn;
    tegn();
    return h('div', { class: 'r-sokboks' }, h('label', { for: 'r-pakkesok', class: 'r-etikett' }, T.sokPakker), sok, h('p', { class: 'r-hjelp', id: 'r-pakkesok-tips' }, T.sokPakkerTips), status, grupper);
  };
  const pakkeD = new Map();
  const tjenesteD = new Map();

  /* velger: finn tjenesten først, og velg så hvilken pakke den hentes fra (eller enkelttilgang) */
  const tjenesteVelger = () => tjenesteSok(u, seksjon, { id: 'tjeneste', alle: true, hjelp: T.fraTjenesteHjelp,
    kontroll: (t) => {
      const k = 'tj:' + t.id, id = 'r-velg-' + t.id.replace(/[^A-Za-z0-9_-]/g, '_');
      return knapp(u.apne.has(k) ? T.skjulKilder : T.velgKilde, { klasse: 'sekundar liten', id, 'aria-expanded': u.apne.has(k) ? 'true' : 'false', aria: `${u.apne.has(k) ? T.skjulKilder : T.velgKilde}: ${t.tittel}`, onclick: () => veksle(k, '#' + id) });
    },
    under: (t) => (u.apne.has('tj:' + t.id) ? utvidet(tjenesteD, (k) => hentTj(k.slice(3)), 'tj:' + t.id, (d) => {
      const info = { id: d.tjeneste.id, tittel: d.tjeneste.tittel, eier: d.tjeneste.eier, eierId: d.tjeneste.eierId, enkeltvis: d.tjeneste.enkeltvis };
      const rader = d.gisAv.pakker.map((p) => tjRad(info, 'pakke:' + p.id, p.handlinger, `${T.kildeType.pakke} ${p.navn}`));
      if (info.enkeltvis) rader.unshift(tjRad(info, 'enkelttilgang', d.enkeltHandlinger || [], T.enkelttilgangNavn));
      // Roller kan ikke være kilde i en skreddersydd pakke og tilbys ikke som valg. Tekniske koblinger og koder
      // ingen kan ha (skjult) teller ikke som «gis bare direkte».
      if (!rader.length) rader.push(h('li', { class: 'r-tom r-kunrolle', 'data-tjeneste': t.id }, d.gisAv.roller.some((x) => !x.skjult) ? T.kunRolleKilde : T.ingenPakkeKilde));
      return h('ul', { class: 'r-tjliste' }, rader);
    }) : null) });

  /* velger: enkelttilganger, som i en tilgangsprofil */
  const enkeltVelger = () => tjenesteSok(u, seksjon, { id: 'enkelt', hjelp: T.enkeltHjelp, kontroll: (t, tegn, sok) => {
    const k = nokkelFor(t.id, 'enkelttilgang');
    if (u.tilganger.has(k)) return h('span', { class: 'r-valgt-tekst' }, T.valgt);
    return leggTilKnapp(t.tittel, async () => {
      const d = await hentTj(t.id);
      if (!d) { C.meld(T.ikkeHentet); return; }
      if (u.tilganger.has(k)) return;
      settTilgang({ id: t.id, tittel: d.tjeneste.tittel, eier: d.tjeneste.eier, eierId: d.tjeneste.eierId, enkeltvis: true }, 'enkelttilgang', d.enkeltHandlinger || []);
      oppdater(); meld(T.lagtTilPakken(d.tjeneste.tittel));
      if (sok.isConnected) sok.focus();
    });
  } });

  /* listen, gruppert etter hvor tilgangen er hentet fra */
  const samletEl = h('section', { class: 'r-samletlinje', 'aria-label': T.pakkenGir });
  const tegnListe = () => {
    const alle = [...u.tilganger.values()].sort((x, y) => sammenlign((u.tjInfo[x.tjeneste] || {}).tittel || x.tjeneste, (u.tjInfo[y.tjeneste] || {}).tittel || y.tjeneste));
    const o = { lenke: forlat, fjernAria: T.fjernTilgang, fjern: (type, k, navn, b) => seksjon.fjern(() => { u.tilganger.delete(k); oppdater(); }, b, T.fjernetPakken(navn)) };
    const rad = (x) => {
      const i = u.tjInfo[x.tjeneste] || { tittel: x.tjeneste };
      const k = nokkelFor(x.tjeneste, x.kilde);
      const type = x.kilde === 'enkelttilgang' ? 'enkelt' : erRolleKilde(x.kilde) ? 'rolle' : 'pakke';
      const valgte = sorterHl([...x.handlinger]);
      return tilgangRad(o, { type, etikett: type === 'pakke' ? T.typeFraPakke : type === 'rolle' ? T.rolleKildeUtfasesMerke : null, id: k, navn: i.tittel, attr: tjLang(x.tjeneste),
        href: '#/tjeneste/' + enc(x.tjeneste), info: type === 'rolle' ? [i.eier, kildeNavn(x.kilde)].filter(Boolean).join(' · ') : i.eier, data: { 'data-tjeneste': x.tjeneste, 'data-kilde': x.kilde },
        ekstra: type === 'rolle' ? hlRekke(valgte) : handlingValg({ tittel: `${i.tittel} (${kildeNavn(x.kilde)})`, valgte, mulige: [...(u.mulige.get(k) || []), ...(x.lagret || []), ...valgte], id: 'r-h-' + idFor(x.tjeneste, x.kilde), sett: (ny, id) => {
          x.handlinger = new Set(ny); endre(); tegnListe(); fokuser('#' + CSS.escape(id));
        } }) });
    };
    const fra = (test) => alle.filter((x) => test(x.kilde)).map(rad);
    const kilder = [...new Set(alle.map((x) => x.kilde).filter((k) => k.startsWith('pakke:')))].sort((x, y) => sammenlign(kildeNavn(x), kildeNavn(y)));
    const enkelt = fra((k) => k === 'enkelttilgang');
    const roller = fra(erRolleKilde);
    tittelEl.textContent = `${T.tjenesterIPakken} (${alle.length})`;
    listeEl.replaceChildren(...[
      ...kilder.map((k) => { const rader = fra((y) => y === k); return tilgangGruppe('pakke', 'r-gr-' + k.slice(6), T.gruppeFraPakke(kildeNavn(k), rader.length), rader); }),
      tilgangGruppe('enkelt', 'r-gr-enkelt', T.gruppeEnkelt(enkelt.length), enkelt),
      tilgangGruppe('rolle', 'r-gr-roller', T.gruppeRoller(roller.length), roller, h('p', { class: 'r-mini r-utfases-merknad', id: 'r-rolle-utfases' }, T.rolleKildeUtfaset)),
    ].filter(Boolean));
    if (!alle.length) listeEl.append(avsnitt(T.ingenTilgangerHjelp, 'r-liten r-dempet r-tilg-tom'));
    const tj = new Map();
    for (const x of alle) tj.set(x.tjeneste, new Set([...(tj.get(x.tjeneste) || []), ...x.handlinger]));
    const eiere = new Set([...tj.keys()].map((t) => { const i = u.tjInfo[t] || {}; return i.eierId || i.eier || ''; }));
    const brukesI = lagret ? lagret.brukesI.map((id) => (ws.roller.find((x) => x.id === id) || {}).navn || id) : [];
    samletEl.replaceChildren(h('strong', {}, T.pakkenGir), tallPar(tj.size, T.tall.tjenester), tallPar([...tj.values()].reduce((n, x) => n + x.size, 0), T.tall.tilganger), tallPar(eiere.size, T.tall.tjenesteeiere),
      lagret ? h('span', { class: 'r-brukesi' }, brukesI.length ? T.pakkenBrukesI(brukesI) : T.ingenRollerBruker) : '');
  };
  /** Handlingene kildene gir, så de som ikke er valgt, også vises på radene. Hentes én gang, og feiler noe, vises bare de valgte. */
  const hentMulige = async () => {
    const mangler = [...u.tilganger.values()].filter((x) => !erRolleKilde(x.kilde) && !u.mulige.has(nokkelFor(x.tjeneste, x.kilde)));
    if (!mangler.length) return;
    await Promise.all(mangler.map(async (x) => {
      const d = x.kilde === 'enkelttilgang' ? await hentTj(x.tjeneste) : await hentPakkeD(x.kilde.slice(6));
      if (!d) return;
      const mulige = x.kilde === 'enkelttilgang' ? d.enkeltHandlinger || [] : (d.tilganger.find((t) => t.tjeneste.id === x.tjeneste) || { handlinger: [] }).handlinger;
      u.mulige.set(nokkelFor(x.tjeneste, x.kilde), mulige);
    }));
    if (!listeEl.isConnected) return;
    // Listen tegnes på nytt: fokus skal stå på det samme elementet.
    const f = document.activeElement, rad = listeEl.contains(f) && f.closest('.r-trad');
    const samme = (x) => x.dataset.tjeneste === rad.dataset.tjeneste && x.dataset.kilde === rad.dataset.kilde;
    const hva = rad && (f.id ? '#' + CSS.escape(f.id) : f.matches('.r-fjern') ? '.r-fjern' : 'a');
    tegnListe();
    if (rad) { const ny = [...listeEl.querySelectorAll('.r-trad')].find(samme); if (ny) fokuser(ny.querySelector(hva)); }
  };
  if (lagret && lagret.brukesI.length) seksjon.el.append(avsnitt(T.gjelderAlleProfiler, 'r-mini'));
  const sm = [{ tekst: T.smuleRoller, href: rlenke(aid) }];
  if (rolle) sm.push({ tekst: rolle.navn, href: rlenke(aid, 'rolle', rolle.id) });
  sm.push({ tekst: tittel });
  sett(wsLinje(ws, 'roller'), smuler(sm), hode, seksjon.el, samletEl);
  for (const a of midt().querySelectorAll('.r-smuler a, .r-faner a')) a.addEventListener('click', (e) => forlat(e, adr.lagret(a)));
  tegnListe();
  seksjon.tegnVelger();
  hentMulige();
}

/* ---------- rapporter: én rolle, én skreddersydd pakke eller hele arbeidsområdet (rapport.js) ---------- */
function rapportX() {
  const m = C.tilstand.meta;
  return { hl, omradeNavn: (id) => id || '', hentet: R.hentetTekst(m && m.hentet), utvalg: '', kilder: (m && m.kilder) || [] };
}
const hentSamlet = (ws, rid, deling) => rapi('GET', `arbeidsomrade/${ws.arbeidsomrade.id}/roller/${rid}/samlet`, undefined, { deling });
/** Knappen «Skriv ut og last ned» i Egne roller. hva: 'rolle' (rid), 'pakke' (pid) eller 'ws'. */
function rapportKnappR(hva, ws, { rid = null, pid = null, deling = null, tekst = null } = {}) {
  const t = tekst || { rolle: T.rapportRolle, pakke: T.rapportPakke, ws: T.rapportWs }[hva];
  return R.rapportKnapp(async () => {
    try {
      if (hva === 'rolle') R.apneRapport(R.modellEgenRolle(await hentSamlet(ws, rid, deling), ws, rapportX()));
      else if (hva === 'pakke') {
        const p = ws.pakker.find((x) => x.id === pid);
        if (p) R.apneRapport(R.modellSkreddersydd(p, ws, rapportX()));
      } else {
        const samlet = {};
        for (const r of ws.roller) samlet[r.id] = await hentSamlet(ws, r.id, deling);
        R.apneRapport(R.modellArbeidsomrade(ws, samlet, rapportX()));
      }
    } catch (f) { C.meld(`${T.eksportFeil} ${f.message}`); }
  }, { id: 'r-rapport-' + hva, klasse: 'knapp r-knapp sekundar liten', tekst: t });
}

/* ---------- RS12 samlet tilgang ---------- */
/** «Vis i datakart» for en egen rolle: alle Altinn-pakkene rollen bygger på (også dem de skreddersydde pakkene henter fra) og
 *  rollene (eldre valg, som står for tilgangspakkene som følger av dem) markeres i klyngeoversikten. Den åpner området med flest av pakkene og lenker
 *  til de andre områdene (fra=rolle). En tilgang i en skreddersydd pakke som er hentet fra en rolle (eldre pakker),
 *  gjelder bare den ene tjenesten, ikke alt rollen gir. Uten pakker og roller: den første tjenesten rollen gir. */
function kartForRolle(r, ws) {
  const opp = ws.oppslag;
  const ok = (x) => x && !x.finnesIkke;
  const pakker = new Set(r.pakker.filter((id) => ok(opp.pakker[id])));
  const roller = new Set(r.altinnRoller.filter((id) => ok(opp.roller[id])));
  const tjenester = new Set(r.enkelttilganger.map((e) => e.tjeneste).filter((id) => ok(opp.tjenester[id])));
  for (const sid of r.skreddersydde) {
    const p = ws.pakker.find((x) => x.id === sid);
    for (const t of p ? p.tilganger : []) {
      if (t.kilde.startsWith('pakke:') && ok(opp.pakker[t.kilde.slice(6)])) pakker.add(t.kilde.slice(6));
      else if ((t.kilde === 'enkelttilgang' || t.kilde.startsWith('rolle:')) && ok(opp.tjenester[t.tjeneste])) tjenester.add(t.tjeneste);
    }
  }
  const valg = [...[...pakker].map((id) => 'pakke:' + id), ...[...roller].map((id) => 'rolle:' + id)];
  if (!valg.length && tjenester.size) return C.kartHref('tjeneste', [...tjenester][0]);
  if (!valg.length) return '#/datakart';
  return '#/datakart?' + valg.map((v) => 'merk=' + enc(v).replace(/%3A/gi, ':')).join('&') + '&fra=rolle';
}
/** De egne rollene i arbeidsområdet som sist var åpent, til «Vis for» i Datakart (bare når brukeren er logget inn):
 *  { roller: [{ id, navn, href, pakker: [pakke-id], roller: [rolle-id], tjenester: [{ id, handlinger: [navn] }] }] }
 *  eller null. Pakkene og tjenestene regnes som for «Vis i datakart» (kartForRolle), med de skreddersydde pakkene. */
export async function egneRollerForKart(hlNavn) {
  if (!nokkel()) return null;
  const aid = les(LS.sist);
  if (!aid || !/^[0-9a-f]{20}$/.test(aid)) return null;
  let ws = S.ws && S.ws.id === aid ? S.ws : null;
  if (!ws) { try { ws = await rapi('GET', 'arbeidsomrade/' + aid); } catch { return null; } }
  if (!ws || !Array.isArray(ws.roller)) return null;
  const opp = ws.oppslag || { pakker: {}, roller: {}, tjenester: {} };
  const ok = (x) => x && !x.finnesIkke;
  const navnHl = (x) => (typeof hlNavn === 'function' ? hlNavn(x) : x);
  return {
    roller: ws.roller.map((r) => {
      const pakker = new Set(r.pakker.filter((id) => ok(opp.pakker[id])));
      const roller = new Set(r.altinnRoller.filter((id) => ok(opp.roller[id])));
      const tj = new Map();
      const leggTj = (id, hl) => { if (!ok(opp.tjenester[id])) return; const s = tj.get(id) || new Set(); (hl || []).forEach((x) => s.add(x)); tj.set(id, s); };
      r.enkelttilganger.forEach((e) => leggTj(e.tjeneste, e.handlinger));
      for (const sid of r.skreddersydde) {
        const p = (ws.pakker || []).find((x) => x.id === sid);
        for (const t of p ? p.tilganger : []) {
          if (t.kilde.startsWith('pakke:') && ok(opp.pakker[t.kilde.slice(6)])) pakker.add(t.kilde.slice(6));
          else if (t.kilde === 'enkelttilgang' || t.kilde.startsWith('rolle:')) leggTj(t.tjeneste, t.handlinger);
        }
      }
      return { id: r.id, navn: r.navn, href: rlenke(aid, 'rolle', r.id), pakker: [...pakker], roller: [...roller],
        tjenester: [...tj].map(([id, s]) => ({ id, handlinger: [...s].map(navnHl) })) };
    }),
  };
}
function filnavn(navn) {
  const f = String(navn).toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/å/g, 'a').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return f || 'rolle';
}
function lastNedBlob(blob, navn) {
  const a = h('a', { href: URL.createObjectURL(blob), download: navn, hidden: true });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  C.meld(T.eksportLastet(navn));
}
/** Dokument (HTML) for PDF og Word. Faste farger, ikke tema, så utskriften blir lik uansett. */
function dokHtml(sam, ws) {
  const e = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r = sam.rolle;
  const a = sam.antall;
  const rader = sam.tilganger.map((t) => `<tr><td><strong>${e(t.tjeneste.tittel)}</strong><br><code>${e(t.tjeneste.id)}</code>${t.tjeneste.enkeltvis ? ' · ' + e(T.enkeltvisMerke) : ''}</td><td>${e(t.tjeneste.eier || '')}</td><td>${t.handlinger.length ? t.handlinger.map((x) => e(hl(x))).join(', ') : e(T.utenHandlinger)}</td><td>${t.kilder.map((k) => e(k.type === 'enkelttilgang' ? T.enkelttilgangNavn : `${k.navn} (${T.kildeType[k.type]})`)).join('<br>')}</td><td>${t.overlapp ? 'Ja' : ''}</td></tr>`).join('');
  return `<!doctype html><html lang="nb"><head><meta charset="utf-8"><title>${e(T.dokTittel(r.navn))}</title><style>
body{font-family:'IBM Plex Sans',Calibri,Arial,sans-serif;color:#0d2b27;font-size:11pt;margin:24px}h1{font-family:Georgia,serif;font-weight:400;font-size:22pt;margin:0 0 4px}
.obs{display:inline-block;border:1px dashed #8a5410;color:#6e430c;font-size:8pt;font-weight:700;text-transform:uppercase;letter-spacing:.06em;padding:1px 6px}
table{border-collapse:collapse;width:100%;margin-top:12px}th,td{border:1px solid #bfd0cb;padding:4px 6px;text-align:left;vertical-align:top;font-size:9.5pt}th{background:#e2eee8}
code{font-family:'IBM Plex Mono',Consolas,monospace;font-size:8.5pt;color:#4a605d}dl{margin:8px 0}dt{font-weight:700;margin-top:4px}dd{margin:0}.liten{font-size:9pt;color:#4a605d}
</style></head><body>
<h1>${e(T.samletTittel(r.navn))}</h1><p><span class="obs">${e(T.obs)}</span></p><p>${e(sam.merknad)}</p>
<dl>${r.behov ? `<dt>${e(T.dokFelt.behov)}</dt><dd>${e(r.behov)}</dd>` : ''}${r.ansvarlig ? `<dt>${e(T.dokFelt.ansvarlig)}</dt><dd>${e(r.ansvarlig)}</dd>` : ''}<dt>${e(T.dokFelt.kilder)}</dt><dd>${sam.kilder.map((k) => e(k.type === 'enkelttilgang' ? T.enkelttilgangNavn : `${k.navn} (${T.kildeType[k.type]})`)).join(', ') || '–'}</dd></dl>
<p>${fmt(a.tjenester)} ${e(T.tall.tjenester)} · ${fmt(a.tilganger)} ${e(T.tall.tilganger)} · ${fmt(a.tjenesteeiere)} ${e(T.tall.tjenesteeiere)} · ${fmt(a.kilder)} ${e(T.tall.kilder)} · ${fmt(a.overlapp)} ${e(T.tall.overlapp)}</p>
<table><thead><tr><th>${e(T.kol.tjeneste)}</th><th>Tjenesteeier</th><th>${e(T.kol.handlinger)}</th><th>${e(T.kol.kilde)}</th><th>${e(T.kol.overlapp)}</th></tr></thead><tbody>${rader}</tbody></table>
<p class="liten">${e(T.dokGenerert(dato(new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString()), ws.arbeidsomrade.navn))} ${e(T.dokKilde)}</p><p class="liten">${R.bunntekstLenke(e(T.bunntekst))}</p></body></html>`;
}
async function eksporter(format, ws, rid, deling) {
  const aid = ws.arbeidsomrade.id;
  try {
    const apiFormat = { csv: 'csv', json: 'integrasjon', archimate: 'archimate' }[format];
    if (apiFormat) {
      const svar = await rapi('GET', `arbeidsomrade/${aid}/roller/${rid}/samlet`, undefined, { ekstra: { format: apiFormat }, deling, raa: true });
      const navn = (/filename="([^"]+)"/.exec(svar.headers.get('Content-Disposition') || '') || [])[1] || `samlet-tilgang.${format === 'archimate' ? 'xml' : format}`;
      lastNedBlob(await svar.blob(), navn);
      return;
    }
    const sam = await rapi('GET', `arbeidsomrade/${aid}/roller/${rid}/samlet`, undefined, { deling });
    const html = dokHtml(sam, ws);
    if (format === 'word') { lastNedBlob(new Blob(['\ufeff' + html], { type: 'application/msword' }), `samlet-tilgang-${filnavn(sam.rolle.navn)}.doc`); return; }
    // PDF: skriv ut et eget dokument i en skjult ramme («Lagre som PDF» i utskriftsdialogen).
    const ramme = h('iframe', { class: 'r-utskrift', title: T.dokTittel(sam.rolle.navn), 'aria-hidden': 'true', tabindex: '-1' });
    document.body.append(ramme);
    ramme.contentDocument.open(); ramme.contentDocument.write(html); ramme.contentDocument.close();
    C.meld(T.utskriftTips);
    setTimeout(() => { try { ramme.contentWindow.focus(); ramme.contentWindow.print(); } finally { setTimeout(() => ramme.remove(), 60000); } }, 50);
  } catch (f) { C.meld(`${T.eksportFeil} ${f.message}`); }
}
function eksportKnapper(ws, rid, deling) {
  return h('div', { class: 'r-eksport', role: 'group', 'aria-labelledby': 'r-eksport-t' }, h('span', { class: 'r-overlinje', id: 'r-eksport-t' }, T.eksporter),
    ...[['pdf', T.pdf], ['word', T.word], ['csv', T.csv], ['json', T.json], ['archimate', T.archimate]].map(([f, t]) => knapp(t, { ikon: 'ned', klasse: 'sekundar liten', id: 'r-eksport-' + f,
      aria: `${T.eksporter} ${t}`, title: T.formatTittel[f], onclick: () => eksporter(f, ws, rid, deling) })));
}
async function visSamlet(ws, rid, deling) {
  const aid = ws.arbeidsomrade.id;
  const r = ws.roller.find((x) => x.id === rid);
  if (!r) throw Object.assign(new Error(T.ukjentRolle), { status: 404 });
  const sam = await rapi('GET', `arbeidsomrade/${aid}/roller/${rid}/samlet`, undefined, { deling });
  if (!gyldig()) return;
  C.tittel(T.samletTittel(r.navn));
  const a = sam.antall;
  const typer = { pakke: 0, rolle: 0, skreddersydd: 0, enkelttilgang: 0 };
  for (const k of sam.kilder) typer[k.type]++;
  const grupper = new Map();
  for (const t of sam.tilganger) {
    const g = t.tjeneste.eier || 'Ukjent eier';
    if (!grupper.has(g)) grupper.set(g, []);
    grupper.get(g).push(t);
  }
  const tabell = h('table', { class: 'r-samlet-tabell', id: 'r-samlet-tabell' },
    h('caption', { class: 'skjult' }, T.samletTittel(r.navn)),
    h('thead', {}, h('tr', {}, h('th', { scope: 'col', class: 'r-kol-tj' }, T.kol.tjeneste), h('th', { scope: 'col' }, T.kol.handlinger), h('th', { scope: 'col' }, T.kol.kilde), h('th', { scope: 'col' }, T.kol.overlapp))),
    ...[...grupper.entries()].map(([eier, liste]) => h('tbody', {},
      h('tr', { class: 'r-eierrad' }, h('th', { scope: 'colgroup', colspan: '4' }, h('span', { class: 'r-eiernavn' }, eier), h('span', { class: 'r-mini' }, ' ' + T.tjenester(liste.length)))),
      ...liste.map((t) => {
        const bare = [];
        // Handlinger bare én av flere kilder gir, står i merknaden i siste kolonne.
        for (const x of t.overlapp ? t.handlinger : []) {
          const gir = t.kilder.filter((k) => k.handlinger.includes(x));
          if (gir.length === 1) bare.push(T.bareFraNote(hl(x), gir[0].type === 'enkelttilgang' ? T.enkelttilgangNavn : gir[0].navn));
        }
        return h('tr', { class: t.overlapp ? 'r-overlapp' : null, 'data-tjeneste': t.tjeneste.id, 'data-boble-rad': '' },
          h('th', { scope: 'row', class: 'r-kol-tj' }, h('span', { class: 'rad-ik liten r-ik', 'aria-hidden': 'true', html: TYPEIKON.tjeneste }), h('a', { href: '#/tjeneste/' + enc(t.tjeneste.id), class: 'r-tjnavn' }, t.tjeneste.tittel), t.tjeneste.enkeltvis ? enkIkon() : null,
            h('code', { class: 'r-tjid' }, t.tjeneste.id)),
          h('td', {}, hlRekke(t.handlinger)),
          h('td', {}, h('div', { class: 'r-chips' }, ...t.kilder.map(kildeChip))),
          h('td', { class: 'r-overlapp-note' }, t.overlapp ? T.gisAvFlere(t.kilder.length, bare) : ''));
      }))));
  const basis = deling ? ['delt', deling] : [aid];
  const sm = [{ tekst: T.smuleRoller, href: rlenke(...basis) }, { tekst: r.navn, href: deling ? rlenke('delt', deling, 'rolle', rid) : rlenke(aid, 'rolle', rid) }, { tekst: T.samletTilgang }];
  sett(wsLinje(ws, 'roller', !!deling), smuler(sm),
    h('div', { class: 'r-samlet-hode' },
      h('div', {}, overlinje(T.tfEgen, '', 'egenrolle'), h('div', { class: 'r-kort-tittel' }, h('h1', { class: 'h1 h1-mellom', tabindex: '-1' }, T.samletTittel(r.navn)), obs())),
      h('div', { class: 'r-knapperad r-hoyrestilt' }, rapportKnappR('rolle', ws, { rid, deling }), eksportKnapper(ws, rid, deling),
        h('a', { class: 'knapp r-knapp primar liten', href: kartForRolle(r, ws), id: 'r-vis-kart', title: T.datakartTittel }, ik('kart'), h('span', {}, T.visIDatakart)))),
    h('p', { class: 'r-mini r-formater' }, ...T.formatForklaring.flatMap(([b, t]) => [h('strong', {}, b), ' ' + t + '  '])),
    avsnitt(T.union(T.unionDeler(typer.pakke, typer.rolle, typer.skreddersydd, typer.enkelttilgang)), 'r-tekst'),
    h('div', { class: 'r-statrad' },
      h('dl', { class: 'r-stat' }, ...[['tjenester', a.tjenester], ['tilganger', a.tilganger], ['tjenesteeiere', a.tjenesteeiere], ['kilder', a.kilder], ['overlapp', a.overlapp]]
        .map(([k, v]) => h('div', { 'data-tall': k }, h('dt', {}, T.tall[k]), h('dd', {}, fmt(v))))),
      h('div', { class: 'r-kilderad' }, h('strong', {}, T.kilder), h('div', { class: 'r-chips' }, ...sam.kilder.map(kildeChip)))),
    sam.tilganger.length ? h('div', { class: 'r-tabellramme' }, tabell) : avsnitt(T.tomSamlet, 'r-tom'));
}

/* ---------- RS14 lesevisning via delingslenke ---------- */
async function visDelt(token, rid, samlet) {
  S.delt = token;
  settKonto('les');
  let ws;
  try {
    ws = await rapi('GET', 'delt', undefined, { deling: token });
  } catch (f) {
    if (!gyldig()) return;
    const v = f.kode === 'fornyet' ? [T.delingFornyetTittel, T.delingFornyetTekst] : f.status === 404 ? [T.delingUgyldigTittel, T.delingUgyldigTekst] : ['Noe gikk galt', f.message];
    C.tittel(v[0]);
    sett(h('div', { class: 'r-smal-side' }, h('div', { class: 'r-kort r-smalt r-lenkefeil' }, h('h1', { class: 'h1 h1-liten feil-tittel', tabindex: '-1' }, v[0]), avsnitt(v[1], 'r-tekst'),
      lenkeKnapp(T.tilForsiden, '#/roller'))));
    return;
  }
  if (!gyldig()) return;
  if (samlet && rid) return visSamlet(ws, rid, token);
  const opp = ws.oppslag;
  const skrNavn = Object.fromEntries(ws.pakker.map((p) => [p.id, p.navn]));
  const roller = [...ws.roller].sort((a, b) => sammenlign(a.navn, b.navn));
  const valgt = roller.find((r) => r.id === rid) || roller[0] || null;
  C.tittel(valgt ? valgt.navn : T.rollerTittel);
  const liste = h('ul', { class: 'r-lesliste' }, roller.map((r) => h('li', {}, h('a', { href: rlenke('delt', token, 'rolle', r.id), class: 'r-kort r-leskort', 'aria-current': valgt && r.id === valgt.id ? 'true' : null },
    h('span', { class: 'r-h3' }, r.navn), r.behov ? h('span', { class: 'r-tekst' }, r.behov) : null, rolleChips(r, opp, skrNavn),
    h('span', { class: 'r-mini' }, `${T.tjenester(r.antall.tjenester)} · ${T.tilganger(r.antall.tilganger)}`)))));
  let detalj = null;
  let alle = null;
  let lesListe = null;
  if (valgt) {
    const r = valgt;
    // Samme samlede liste som i redigeringen (pakker → skreddersydde → enkelttilganger), uten fjern-knapper og meny.
    const antall = r.pakker.length + r.skreddersydde.length + r.enkelttilganger.length + r.altinnRoller.length;
    const listeEl = h('div', { class: 'r-tilgliste', id: 'r-tilgliste' }, ...tilgangListe(r, { opp, ws, les: true }));
    if (!antall) listeEl.append(avsnitt(T.ingenTilgangerLes, 'r-liten r-dempet'));
    alle = alleSeksjon({ hent: () => hentSamlet(ws, r.id, token), ws, rolle: r, kort: false });
    lesListe = listeEl;
    detalj = h('article', { class: 'r-kort r-lesdetalj', 'aria-labelledby': 'r-les-h1' },
      overlinje(T.tfEgen, '', 'egenrolle'),
      h('div', { class: 'r-kort-tittel' }, h('h1', { class: 'h1 h1-mellom', id: 'r-les-h1', tabindex: '-1' }, r.navn), obs()),
      r.behov ? avsnitt(r.behov, 'r-tekst') : null, r.ansvarlig ? avsnitt(T.ansvarlig(r.ansvarlig), 'r-liten r-dempet') : null,
      h('section', { class: 'r-lesseksjon r-tilganger r-tilganger-les', id: 'r-tilganger', 'aria-labelledby': 'r-tilganger-t' },
        h('h2', { class: 'r-seksjon-tittel', id: 'r-tilganger-t' }, `${T.tilgangerIRollen} (${antall})`), listeEl),
      alle.el,
      h('div', { class: 'r-samletlinje' }, h('strong', {}, T.samletLinje), tallPar(r.antall.tjenester, T.tall.tjenester), tallPar(r.antall.tilganger, T.tall.tilganger), tallPar(r.antall.tjenesteeiere, T.tall.tjenesteeiere), tallPar(r.antall.overlapp, T.tall.overlapp)),
      h('div', { class: 'r-knapperad' }, lenkeKnapp(T.seSamlet, rlenke('delt', token, 'rolle', r.id, 'samlet'), { klasse: 'primar', ikon: 'liste', id: 'r-se-samlet' }),
        h('a', { class: 'knapp r-knapp sekundar', href: kartForRolle(r, ws), id: 'r-vis-kart', title: T.datakartTittel }, ik('kart'), h('span', {}, T.visIDatakart)),
        rapportKnappR('rolle', ws, { rid: r.id, deling: token })),
      eksportKnapper(ws, r.id, token));
  }
  sett(wsLinje(ws, 'roller', true),
    h('p', { class: 'r-banner', role: 'note' }, ik('laas'), h('span', {}, T.lesBanner(ws.arbeidsomrade.navn), h('a', { href: rlenke('logg-inn') }, T.lesBannerLenke), T.lesBannerSlutt)),
    roller.length || ws.pakker.length ? h('div', { class: 'rapport-rad' }, rapportKnappR('ws', ws, { deling: token })) : null,
    roller.length ? h('div', { class: 'r-lesrutenett' }, h('div', {}, h('h2', { class: 'r-h2' }, T.rollerTittel, h('span', { class: 'r-antall' }, ` (${roller.length})`)), liste), detalj)
      : h('div', {}, h('h1', { class: 'h1', tabindex: '-1' }, T.rollerTittel), avsnitt(T.ingenRollerLes, 'r-tekst')),
    tegnforklaring(harEldreRoller(ws)));
  if (alle) {
    alle.oppdater();
    // Merket «Overflødig» på enkelttilganger som en pakke i rollen allerede gir (varselet om overlapp vises bare i redigeringen).
    beregnOverlapp(valgt, ws).then((res) => { if (lesListe && lesListe.isConnected) tegnMerker(lesListe, res); }).catch(() => {});
  }
}

/* ---------- RS15 endringslogg ---------- */
async function visLogg(ws) {
  const aid = ws.arbeidsomrade.id;
  const d = await rapi('GET', `arbeidsomrade/${aid}/logg`);
  if (!gyldig()) return;
  C.tittel(T.loggTittel);
  const tell = { alle: d.logg.length, roller: 0, pakker: 0, deling: 0 };
  for (const x of d.logg) if (tell[x.kategori] != null) tell[x.kategori]++;
  const tbody = h('tbody', {});
  const filterEl = h('div', { class: 'r-filterknapper', role: 'group', 'aria-label': 'Filter' });
  const tegn = () => {
    filterEl.replaceChildren(...Object.keys(T.loggFilter).map((k) => h('button', { type: 'button', class: 'r-filterknapp', id: 'r-loggfilter-' + k, 'aria-pressed': S.loggFilter === k ? 'true' : 'false',
      onclick: () => { S.loggFilter = k; tegn(); document.getElementById('r-loggfilter-' + k).focus(); } }, `${T.loggFilter[k]} (${tell[k]})`)));
    const rader = d.logg.filter((x) => S.loggFilter === 'alle' || x.kategori === S.loggFilter);
    tbody.replaceChildren(...rader.map((x) => h('tr', { 'data-type': x.type },
      h('td', { class: 'r-nowrap' }, dato(x.tid, false), h('br'), h('span', { class: 'r-mini' }, dato(x.tid).split(' ').slice(1).join(' '))),
      h('td', {}, x.av), h('td', {}, h('strong', { lang: 'no' }, x.handling), x.objekt ? ' ' + (x.type.startsWith('redaktor') || x.type === 'eier.overfort' ? x.objekt : `«${x.objekt}»`) : ''), h('td', { lang: 'no' }, x.detaljer))));
    if (!rader.length) tbody.append(h('tr', {}, h('td', { colspan: '4', class: 'r-tom' }, T.loggTom)));
  };
  tegn();
  sett(wsLinje(ws, 'logg'),
    h('div', { class: 'r-tittelrad' }, h('div', {}, h('h1', { class: 'h1', tabindex: '-1' }, T.loggTittel), avsnitt(T.loggIngress, 'r-tekst')),
      knapp(T.eksporterLogg, { ikon: 'ned', id: 'r-logg-csv', onclick: async () => {
        try {
          const svar = await rapi('GET', `arbeidsomrade/${aid}/logg`, undefined, { ekstra: { format: 'csv' }, raa: true });
          lastNedBlob(await svar.blob(), (/filename="([^"]+)"/.exec(svar.headers.get('Content-Disposition') || '') || [])[1] || 'endringslogg.csv');
        } catch (f) { C.meld(`${T.eksportFeil} ${f.message}`); }
      } })),
    filterEl,
    h('div', { class: 'r-tabellramme' }, h('table', { class: 'r-loggtabell', id: 'r-loggtabell' }, h('caption', { class: 'skjult' }, T.loggTittel),
      h('thead', {}, h('tr', {}, ...['tid', 'av', 'endring', 'detaljer'].map((k) => h('th', { scope: 'col' }, T.loggKol[k])))), tbody)),
    avsnitt(T.loggBeholdes(d.beholdesManeder || 12), 'r-mini'));
}

/* ---------- RS16 innstillinger ---------- */
function visInnst(ws) {
  const aid = ws.arbeidsomrade.id;
  const eier = ws.meg.rolle === 'eier';
  C.tittel(T.innstTittel);
  const navnFeil = feilboks('r-wsnavn-feil');
  const navnSkjema = h('form', { class: 'r-kort r-seksjon', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const navn = navnSkjema.querySelector('#r-wsnavn').value.trim();
    try { await rapi('PUT', 'arbeidsomrade/' + aid, { navn }); C.meld(T.navnLagret); C.vis(); } catch (f) { visFeil(navnFeil, f); }
  } }, h('h2', { class: 'r-h2' }, T.navnPaaWs), felt({ id: 'r-wsnavn', etikett: T.navn, verdi: ws.arbeidsomrade.navn, hjelp: T.wsNavnHjelp }), navnFeil,
  h('button', { type: 'submit', class: 'knapp r-knapp primar', id: 'r-lagre-wsnavn' }, h('span', {}, T.lagreNavnet)));
  const andre = ws.medlemmer.filter((m) => m.status === 'aktiv' && !m.deg);
  const epFeil = feilboks('r-epost-feil');
  const overfor = async () => {
    if (!andre.length) { visFeil(epFeil, T.overforIngen); return; }
    const sel = document.getElementById('r-ny-eier');
    if (!sel) {
      const vel = h('div', { class: 'r-feltgruppe', id: 'r-overfor-boks' }, h('label', { for: 'r-ny-eier', class: 'r-etikett' }, T.overforTil),
        h('div', { class: 'r-knapperad' }, h('select', { id: 'r-ny-eier', class: 'felt r-felt r-velger' }, ...andre.map((m) => h('option', { value: m.id }, m.epost))),
          knapp(T.overforEierskap, { klasse: 'primar liten', id: 'r-overfor-ok', onclick: async () => {
            const m = andre.find((x) => x.id === document.getElementById('r-ny-eier').value);
            if (!await dialog({ tittel: T.bOverfor, tekst: T.bOverforTekst(m.epost), knapp: T.bOverforKnapp, farlig: false })) return;
            try { await rapi('POST', `arbeidsomrade/${aid}/eier`, { medlem: m.id }); C.meld(T.overfort); C.vis(); } catch (f) { visFeil(epFeil, f); }
          } })));
      epFeil.before(vel);
      vel.querySelector('select').focus();
    }
  };
  const fjernEpost = async () => {
    if (!await dialog({ tittel: T.bFjernEpost, tekst: T.bFjernEpostTekst, knapp: T.bFjernEpostKnapp })) return;
    try { await rapi('DELETE', 'konto', {}); glemLokalt(); fjernLs(LS.sist); C.meld(T.epostFjernet); adr.gaa('#/roller'); } catch (f) { visFeil(epFeil, f); }
  };
  const slettWs = async () => {
    const navn = await dialog({ tittel: T.bSlettWs, tekst: T.bSlettWsTekst(ws.arbeidsomrade.navn, ws.roller.length, ws.pakker.length), knapp: T.bSlettWsKnapp,
      skriv: { etikett: T.bSlettWsSkriv, kreves: ws.arbeidsomrade.navn } });
    if (!navn) return;
    try { await rapi('DELETE', 'arbeidsomrade/' + aid, { bekreft: navn }); fjernLs(LS.sist); C.meld(T.wsSlettet); adr.gaa('#/roller'); } catch (f) { visFeil(epFeil, f); }
  };
  sett(wsLinje(ws, 'innstillinger'),
    h('h1', { class: 'h1', tabindex: '-1' }, T.innstTittel), avsnitt(T.innstIngress, 'r-tekst'),
    h('div', { class: 'r-innst' },
      navnSkjema,
      h('section', { class: 'r-kort r-seksjon', 'aria-labelledby': 'r-minepost-t' }, h('h2', { class: 'r-h2', id: 'r-minepost-t' }, T.minEpost),
        avsnitt(T.minEpostTekst(ws.meg.epost, eier), 'r-tekst'),
        h('div', { class: 'r-knapperad' }, eier ? knapp(T.overforEierskap, { id: 'r-overfor', onclick: overfor }) : null, knapp(T.glemNettleser, { id: 'r-glem', onclick: loggUt }),
          knapp(T.fjernMinEpost, { klasse: 'fare', id: 'r-fjern-epost', onclick: fjernEpost })),
        epFeil, avsnitt(T.glemHjelp, 'r-mini'), avsnitt(T.fjernEpostHjelp, 'r-mini')),
      h('section', { class: 'r-kort r-seksjon', 'aria-labelledby': 'r-lagringstid-t' }, h('h2', { class: 'r-h2', id: 'r-lagringstid-t' }, T.lagringstid),
        punkter(T.lagringstidPunkter, 'r-punkter r-liten'),
        h('p', { class: 'r-liten' }, T.lesMerOm, h('a', { href: '#/om/personvern' }, T.omSidenKort), '.')),
      eier ? h('section', { class: 'r-kort r-seksjon r-fareseksjon', 'aria-labelledby': 'r-slettws-t' }, h('h2', { class: 'r-h2', id: 'r-slettws-t' }, T.slettWs),
        avsnitt(T.slettWsTekst(ws.roller.length, ws.pakker.length), 'r-tekst'), knapp(T.slettWs, { klasse: 'fare', ikon: 'soppel', id: 'r-slett-ws', onclick: slettWs })) : null));
}

/* ---------- RS13 del arbeidsområdet ---------- */
function delingsUrl(token) {
  return adr.hel(rlenke('delt', token));
}
function delDialog(ws) {
  const aid = ws.arbeidsomrade.id;
  const eier = ws.meg.rolle === 'eier';
  const dlg = h('dialog', { class: 'r-dialog r-deldialog', 'aria-labelledby': 'r-del-t', id: 'r-deldialog' });
  const tegn = () => {
    const lenkeFelt = h('input', { id: 'r-delingslenke', class: 'felt r-felt r-mono', type: 'text', readonly: true, value: delingsUrl(ws.delingslenke), 'aria-describedby': 'r-del-hjelp' });
    const feil = feilboks('r-del-feil');
    const inv = h('form', { class: 'r-inviter', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const epost = inv.querySelector('#r-ny-redaktor').value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(epost)) { visFeil(feil, T.ugyldigEpost, inv.querySelector('#r-ny-redaktor')); return; }
      try {
        const svar = await rapi('POST', `arbeidsomrade/${aid}/redaktorer`, { epost });
        ws.medlemmer.push(svar.medlem);
        tegn();
        // Invitasjonen er lagret, men e-posten kom ikke fram: si det i feilboksen (role=alert), ikke «sendt».
        if (svar.epostFeilet) visFeil(dlg.querySelector('#r-del-feil'), svar.melding || T.invitasjonIkkeSendt);
        else { C.meld(T.invitasjonSendt); dlg.querySelector('#r-ny-redaktor').focus(); }
      } catch (f) { visFeil(feil, f); }
    } }, felt({ id: 'r-ny-redaktor', etikett: T.leggTilRedaktor, type: 'email', plass: T.epostEksempel, hjelp: T.inviterHjelp, maks: 254 }),
    h('button', { type: 'submit', class: 'knapp r-knapp primar', id: 'r-inviter' }, h('span', {}, T.inviter)));
    const medlem = (m) => {
      const status = m.rolle === 'eier' ? 'eier' : m.status === 'aktiv' ? 'redaktor' : m.status === 'utlopt' ? 'utlopt' : 'invitert';
      const under = m.deg ? T.deg : m.status === 'aktiv' ? T.godtok(dato(m.godtatt, false)) : m.status === 'utlopt' ? T.utlopt(dato(m.invitasjonUtloper, false)) : T.invitert(dato(m.lagtTil, false), dato(m.invitasjonUtloper, false));
      const fjern = async (tittel, tekst, kn, melding) => {
        if (!await dialog({ tittel, tekst, knapp: kn })) return;
        try {
          await rapi('DELETE', `arbeidsomrade/${aid}/redaktorer/${m.id}`, {});
          if (m.deg) { C.meld(melding); dlg.close(); adr.gaa('#/roller'); return; }
          ws.medlemmer = ws.medlemmer.filter((x) => x.id !== m.id); C.meld(melding); tegn();
        } catch (f) { visFeil(feil, f); }
      };
      const knapper = [];
      if (eier && !m.deg && m.rolle !== 'eier') {
        if (m.status === 'aktiv') knapper.push(knapp(T.fjern, { klasse: 'sekundar liten', aria: `${T.fjern} ${m.epost}`, onclick: () => fjern(T.bFjernRed, T.bFjernRedTekst(m.epost), T.bFjernRedKnapp, T.redaktorFjernet) }));
        else {
          knapper.push(knapp(T.sendPaaNyttInv, { klasse: 'sekundar liten', aria: `${T.sendPaaNyttInv} ${m.epost}`, onclick: async () => {
            try {
              const s = await rapi('POST', `arbeidsomrade/${aid}/redaktorer/${m.id}/send`, {}); Object.assign(m, s.medlem); tegn();
              if (s.epostFeilet) visFeil(dlg.querySelector('#r-del-feil'), s.melding || T.invitasjonIkkeSendt); else C.meld(T.invitasjonSendt);
            } catch (f) { visFeil(feil, f); }
          } }));
          knapper.push(knapp(T.trekkTilbake, { klasse: 'sekundar liten', aria: `${T.trekkTilbake} ${m.epost}`, onclick: () => fjern(T.bTrekk, T.bTrekkTekst(m.epost), T.bTrekkKnapp, T.invTrukket) }));
        }
      }
      // Eieren har ingen «Fjern» på sin egen rad (som i skissen RS13): eierskap overføres i Innstillinger.
      if (m.deg && m.rolle !== 'eier') knapper.push(knapp(T.fjernMeg, { klasse: 'sekundar liten', onclick: () => fjern(T.bFjernMeg, T.bFjernMegTekst, T.bFjernMegKnapp, T.redaktorFjernet) }));
      return h('li', { class: 'r-medlem', 'data-status': status }, h('div', {}, h('strong', {}, m.epost), h('span', { class: 'r-mini' }, under)),
        h('span', { class: 'r-status r-status-' + status }, T.status[status]), h('div', { class: 'r-knapperad' }, ...knapper));
    };
    dlg.replaceChildren(
      h('div', { class: 'r-dialog-hode' }, h('h2', { class: 'r-h2', id: 'r-del-t' }, T.delTittel),
        h('button', { type: 'button', class: 'r-ikonknapp', 'aria-label': T.lukk, html: ikon.kryss, onclick: () => dlg.close() })),
      h('section', { class: 'r-del-seksjon' }, h('div', { class: 'r-kort-tittel' }, h('span', { class: 'r-lesemerke' }, ik('oye'), T.delLesetilgang), h('h3', { class: 'r-h3' }, T.delingslenke)),
        avsnitt(T.delTekst, 'r-tekst'),
        h('label', { for: 'r-delingslenke', class: 'r-etikett' }, T.delingslenke),
        h('div', { class: 'r-knapperad r-lenkerad' }, lenkeFelt,
          knapp(T.kopierLenke, { klasse: 'primar liten', ikon: 'lenke', id: 'r-kopier-lenke', onclick: async () => {
            try { await navigator.clipboard.writeText(lenkeFelt.value); C.meld(T.kopiert); } catch { lenkeFelt.select(); C.meld(T.kopierFeil); }
          } }),
          knapp(T.fornyLenke, { klasse: 'sekundar liten', id: 'r-forny-lenke', onclick: async () => {
            if (!await dialog({ tittel: T.bForny, tekst: T.bFornyTekst, knapp: T.bFornyKnapp })) return;
            try { const s = await rapi('POST', `arbeidsomrade/${aid}/del/forny`, {}); ws.delingslenke = s.delingslenke; ws.delingFornyet = s.delingFornyet; C.meld(T.fornyet); tegn(); dlg.querySelector('#r-forny-lenke').focus(); } catch (f) { visFeil(feil, f); }
          } })),
        h('p', { class: 'r-mini', id: 'r-del-hjelp' }, T.fornyHjelp), avsnitt(T.delIkkeEpost, 'r-mini'), avsnitt(T.sistFornyet(dato(ws.delingFornyet, false)), 'r-mini')),
      h('section', { class: 'r-del-seksjon' }, h('h3', { class: 'r-h3' }, T.redaktorer(ws.medlemmer.length)), avsnitt(T.redaktorerTekst, 'r-liten'),
        h('ul', { class: 'r-medlemmer', id: 'r-medlemmer' }, ws.medlemmer.map(medlem)), feil,
        eier ? inv : avsnitt(T.bareEierInviterer, 'r-mini'), avsnitt(T.minstEn, 'r-mini')));
  };
  tegn();
  document.body.append(dlg);
  dlg.addEventListener('close', () => { dlg.remove(); const b = document.getElementById('r-del'); if (b) b.focus(); });
  dlg.showModal();
  dlg.querySelector('#r-kopier-lenke').focus();
}

/* ---------- RS17 bekreftelser ---------- */
/** Bekreftelsesdialog. «Avbryt» har fokus. Svarer true/false, eller teksten når skriv er satt. */
function dialog({ tittel, tekst = [], knapp: kn = T.ok, farlig = true, avkryss = null, skriv: sk = null, bareOk = false }) {
  return new Promise((ferdig) => {
    let svar = false;
    const dlg = h('dialog', { class: 'r-dialog r-bekreft', role: 'alertdialog', 'aria-labelledby': 'r-b-t', 'aria-describedby': 'r-b-tekst' });
    const boks = avkryss ? h('input', { type: 'checkbox', id: 'r-b-avkryss' }) : null;
    const inn = sk ? h('input', { type: 'text', id: 'r-b-skriv', class: 'felt r-felt', autocomplete: 'off' }) : null;
    const ok = h('button', { type: 'button', class: 'knapp r-knapp ' + (farlig ? 'fare' : 'primar'), id: 'r-b-ok' }, h('span', {}, kn));
    const avb = h('button', { type: 'button', class: 'knapp r-knapp sekundar', id: 'r-b-avbryt' }, h('span', {}, T.avbryt));
    const oppdater = () => { ok.disabled = (boks && !boks.checked) || (inn && (sk.kreves ? inn.value.trim() !== sk.kreves : !inn.value.trim())); };
    if (boks) boks.addEventListener('change', oppdater);
    if (inn) { inn.addEventListener('input', oppdater); inn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !ok.disabled) { e.preventDefault(); ok.click(); } }); }
    ok.addEventListener('click', () => { svar = inn ? inn.value.trim() : true; dlg.close(); });
    avb.addEventListener('click', () => dlg.close());
    // Element.append() gjør null om til teksten «null», så valgfrie deler filtreres bort først.
    dlg.append(...[h('h2', { class: 'r-h2', id: 'r-b-t' }, tittel), h('div', { id: 'r-b-tekst' }, ...tekst.map((t) => avsnitt(t, 'r-tekst'))),
      boks ? h('div', { class: 'r-avkryssrad' }, boks, h('label', { for: 'r-b-avkryss' }, avkryss)) : null,
      inn ? h('div', { class: 'r-feltgruppe' }, h('label', { for: 'r-b-skriv', class: 'r-etikett' }, sk.etikett), inn) : null,
      h('div', { class: 'r-knapperad r-hoyrestilt' }, bareOk ? null : avb, bareOk ? h('button', { type: 'button', class: 'knapp r-knapp primar', id: 'r-b-ok', onclick: () => dlg.close() }, h('span', {}, T.ok)) : ok)].filter(Boolean));
    oppdater();
    const forrige = document.activeElement;
    document.body.append(dlg);
    dlg.addEventListener('close', () => { dlg.remove(); if (forrige && document.body.contains(forrige)) forrige.focus(); ferdig(bareOk ? true : svar); });
    dlg.showModal();
    (bareOk ? dlg.querySelector('#r-b-ok') : inn || avb).focus();
  });
}
