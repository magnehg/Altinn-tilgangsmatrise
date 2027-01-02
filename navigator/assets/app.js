/* tilganger.no – grensesnitt. Vanilla ES-modul uten byggesteg.
 * Henter alt fra API-et i api/ (relativt, så siden virker i en undermappe) og tegner tre kolonner:
 * fullmaktsområder/pakker, valgt pakke (eller rolle/eier/tjeneste/søk) og valgt tjeneste.
 * Forsiden (#/) har samme toppfelt som de andre sidene, og «Velg hva du vil se» i høyremenyen.
 * #/om er en egen dokumentasjonsside som bygges fra /api/meta.
 * #/datakart viser klyngeoversikten og «Hvem eier hva»; koden ligger i kart.js og kart.css og lastes først når Datakart åpnes.
 * Nettverkskartet er skjult inntil videre og vises bare med #/datakart?nettverk=1.
 * #/enkelttilganger lister tjenestene som kan delegeres enkeltvis, gruppert per tjenesteeier, med søk og filter.
 * #/omrader, #/pakker, #/tjenester og #/rolleliste er listene over områder, pakker, tjenester og roller, med søk og filter.
 * #/sammenlign?a=…&b=… viser forskjellene mellom to tilgangspakker.
 * #/endringer er endringsloggen med kategorifilter, og #/tips er innleggene (api/innlegg), skrevet på #/tips/ny og #/tips/rediger/{id} (innlegg.js).
 * #/roller… er Ditt arbeidsområde (egne roller og skreddersydde tilgangspakker); koden ligger i roller.js, roller.css og roller-tekster.js
 * og lastes først når en rolle-rute åpnes. */

// Rekkefølgen er den samme som i temavelgeren. Hold listen i takt med index.html og temaer.css.
import * as adr from './adresse.js';
import { LOGOER } from './logoer.js';
const TEMAER = [
  ['petrol', 'Petrol'], ['kontrollrom', 'Kontrollrom'], ['raster', 'Høy kontrast'], ['kartotek', 'Kartotek'],
];
const STANDARDTEMA = 'petrol';
const MORKT_TEMA = 'kontrollrom';
const NOKLER = {
  tema: 'navigator-tema', for: 'navigator-for',
  kort: 'navigator-kort', tilgjengelig: 'navigator-tilgjengelig', temaFor: 'navigator-tema-for', bredde: 'navigator-full-bredde', detaljert: 'navigator-detaljert', // detaljert: «Detaljert visning» (0 = kompakt), kort: «Sentrale | Alle» i detaljkortet for tjenesten, tilgjengelig: «Ekstra tilgjengelig visning»
  kartBredde: 'navigator-kart-bredde', // «Standard bredde | Hele bredden» ved Datakart
};
/** Versjonsnummeret i bunnteksten. Står bare her; reglene for når det økes, står i README («Versjonsnummer»). */
const APPVERSJON = '0.12.0';
// Nøkler fra eldre utgaver som ikke brukes lenger; de ryddes bort stille.
const UTGATTE_NOKLER = ['navigator-versjon', 'navigator-a2', 'navigator-sektor', 'navigator-alle-data', 'navigator-ikon-tekst', 'navigator-figur-bredde', 'navigator-figur-vist', 'navigator-innloggingsboks'];
// «Privatperson» er Altinns gruppetype Person. Verdien i adresser, API og lagrede valg er fortsatt «person».
// Valgene i «Data for». Etikettene på sidene (gruppeNavn) og feltet «Gjelder for» er i entall: de sier hva pakken er for.
const GJELDER = { alle: 'Alle', person: 'Privatpersoner', virksomhet: 'Virksomheter' };
const gruppeNavn = (gt) => (gt === 'Person' ? 'Privatperson' : 'Virksomhet');
const GJELDER_FOR = {
  PrivatePerson: 'Privatperson', LegalEntityEnterprise: 'Virksomhet', Company: 'Selskap (underenhet)',
  BankruptcyEstate: 'Konkursbo', SelfRegisteredUser: 'Selvregistrert bruker',
};
const TYPENAVN = { samling: 'Samlinger', pakke: 'Tilgangspakker', tjeneste: 'Tjenester', rolle: 'Roller', eier: 'Tjenesteeiere' };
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
  const d = `${Number(m[3])}${adr.SPRAK === 'en' ? '' : '.'} ${MANEDER[Number(m[2]) - 1]} ${m[1]}`;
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

/* 3D-klossene i snarveiene og figuren på forsiden (viewBox 0 0 64 64). Fargene kommer fra .kloss i app.css. */
const KLOSS = {
  mappe: '<g class="kl-side"><path d="M11.5 19L29.5 19 34.5 25 59.5 25 59.5 57 11.5 57Z"/><path d="M10 18L28 18 33 24 58 24 58 56 10 56Z"/><path d="M8.5 17L26.5 17 31.5 23 56.5 23 56.5 55 8.5 55Z"/><path d="M7 16L25 16 30 22 55 22 55 54 7 54Z"/><path d="M5.5 15L23.5 15 28.5 21 53.5 21 53.5 53 5.5 53Z"/></g><path class="kl-flate" d="M4 14L22 14 27 20 52 20 52 52 4 52Z"/><path class="kl-hull" d="M4 26.5H52V29.5H4Z"/>',
  omrader: '<path class="kl-v" d="M19 35.52L32 43.02L32 18.53L19 11.03Z"></path><path class="kl-h" d="M45 35.52L32 43.02L32 18.53L45 11.03Z"></path><path class="kl-t" d="M32 3.52L45 11.03L32 18.53L19 11.03Z"></path><path class="kl-v" d="M2.58 45L15.58 52.51L15.58 36.7L2.58 29.2Z"></path><path class="kl-h" d="M28.58 45L15.58 52.51L15.58 36.7L28.58 29.2Z"></path><path class="kl-t" d="M15.58 21.69L28.58 29.2L15.58 36.7L2.58 29.2Z"></path><path class="kl-v" d="M35.42 45L48.42 52.51L48.42 42.23L35.42 34.73Z"></path><path class="kl-h" d="M61.42 45L48.42 52.51L48.42 42.23L61.42 34.73Z"></path><path class="kl-t" d="M48.42 27.22L61.42 34.73L48.42 42.23L35.42 34.73Z"></path><path class="kl-v" d="M19 54.48L32 61.98L32 56.45L19 48.95Z"></path><path class="kl-h" d="M45 54.48L32 61.98L32 56.45L45 48.95Z"></path><path class="kl-t" d="M32 41.45L45 48.95L32 56.45L19 48.95Z"></path>',
  datakart: '<path class="kl-arm" d="M32 18.8L32 36.4"></path><path class="kl-arm" d="M13.5 48.8L13.5 36.4L50.5 36.4L50.5 48.8"></path><path class="kl-arm" d="M32 36.4L32 48.8"></path><g class="kl-nal"><path class="kl-v" d="M19 24.5L32 32L32 17L19 9.5Z"></path><path class="kl-h" d="M45 24.5L32 32L32 17L45 9.5Z"></path><path class="kl-t" d="M32 2L45 9.5L32 17L19 9.5Z"></path></g><path class="kl-v" d="M3.5 56.3L13.5 62L13.5 50.5L3.5 44.8Z"></path><path class="kl-h" d="M23.4 56.3L13.5 62L13.5 50.5L23.4 44.8Z"></path><path class="kl-t" d="M13.5 39.1L23.4 44.8L13.5 50.5L3.5 44.8Z"></path><path class="kl-v" d="M22.1 56.3L32 62L32 50.5L22.1 44.8Z"></path><path class="kl-h" d="M41.9 56.3L32 62L32 50.5L41.9 44.8Z"></path><path class="kl-t" d="M32 39.1L41.9 44.8L32 50.5L22.1 44.8Z"></path><path class="kl-v" d="M40.6 56.3L50.5 62L50.5 50.5L40.6 44.8Z"></path><path class="kl-h" d="M60.5 56.3L50.5 62L50.5 50.5L60.5 44.8Z"></path><path class="kl-t" d="M50.5 39.1L60.5 44.8L50.5 50.5L40.6 44.8Z"></path>',
  enkelt: '<path class="kl-v" d="M10.28 43.49L41.35 61.43L41.35 16.35L10.28 -1.59Z"></path><path class="kl-h" d="M47.32 57.98L41.35 61.43L41.35 16.35L47.32 12.9Z"></path><path class="kl-t" d="M16.25 -5.04L47.32 12.9L41.35 16.35L10.28 -1.59Z"></path><g transform="matrix(7.97 4.6 0 9.2 25.41 52.23)"><path class="kl-strek" d="M2.75-3.55H1.05V-1.05H2.75M1.05-2.3H2.4" transform="translate(-1.85 -.15)"></path></g>',
  arbeid: '<path class="kl-v" d="M6.1 33.44L47.53 57.36L47.53 20.56L6.1 -3.36Z"></path><path class="kl-h" d="M53.1 54.14L47.53 57.36L47.53 20.56L53.1 17.34Z"></path><path class="kl-t" d="M11.68 -6.58L53.1 17.34L47.53 20.56L6.1 -3.36Z"></path><g transform="matrix(7.97 4.6 0 9.2 26.81 45.4)"><g transform="translate(-2.6 0)"><circle class="kl-hull" cx="1.45" cy="-2.65" r=".62"></circle><path class="kl-hull" d="M.4-.75V-.95A1.05 1.05 0 0 1 2.5-.95V-.75Z"></path><path class="kl-strek" d="M3.05-2.95H4.65M3.05-2H4.65M3.05-1.05H4.1"></path></g></g>',
  register: '<g transform=""><path class="kl-arm" d="M14 45L6.5 48.5L5.8 40"></path><path class="kl-arm kl-klo" d="M.9 31V35A4.9 4.9 0 0 0 10.7 35V31"></path><circle class="kl-ledd" cx="6.50" cy="48.50" r="3.2"></circle></g><g transform="matrix(-1 0 0 1 64 0)"><path class="kl-arm" d="M14 45L6.5 48.5L5.8 40"></path><path class="kl-arm kl-klo" d="M.9 31V35A4.9 4.9 0 0 0 10.7 35V31"></path><circle class="kl-ledd" cx="6.50" cy="48.50" r="3.2"></circle></g><path class="kl-v" d="M12.08 51.00L32.00 62.50L32.00 40.50L12.08 29.00Z"></path><path class="kl-h" d="M51.92 51.00L32.00 62.50L32.00 40.50L51.92 29.00Z"></path><path class="kl-t" d="M32.00 40.50L51.92 29.00L32.00 17.50L12.08 29.00Z"></path><g transform="matrix(.866 .5 0 1 22.04 56.75)"><rect class="kl-hull" x="-8.6" y="-18" width="4" height="4.8" rx=".5"></rect><rect class="kl-hull" x="-2.0" y="-18" width="4" height="4.8" rx=".5"></rect><rect class="kl-hull" x="4.6" y="-18" width="4" height="4.8" rx=".5"></rect><rect class="kl-hull" x="-8.6" y="-10" width="4" height="4.8" rx=".5"></rect><rect class="kl-hull" x="-2.0" y="-10" width="4" height="4.8" rx=".5"></rect><rect class="kl-hull" x="4.6" y="-10" width="4" height="4.8" rx=".5"></rect></g><g transform="matrix(.866 -.5 0 1 41.96 56.75)"><rect class="kl-hull" x="-8.6" y="-18" width="4" height="4.8" rx=".5"></rect><rect class="kl-hull" x="-2.0" y="-18" width="4" height="4.8" rx=".5"></rect><rect class="kl-hull" x="4.6" y="-18" width="4" height="4.8" rx=".5"></rect><rect class="kl-hull" x="-8.6" y="-10" width="4" height="4.8" rx=".5"></rect><rect class="kl-hull" x="-2.0" y="-10" width="4" height="4.8" rx=".5"></rect><rect class="kl-hull" x="4.6" y="-10" width="4" height="4.8" rx=".5"></rect></g><path class="kl-v" d="M17.28 28.00L32.00 36.50L32.00 22.50L17.28 14.00Z"></path><path class="kl-h" d="M46.72 28.00L32.00 36.50L32.00 22.50L46.72 14.00Z"></path><path class="kl-t" d="M32.00 22.50L46.72 14.00L32.00 5.50L17.28 14.00Z"></path><g transform="matrix(.866 .5 0 1 24.64 32.25)"><circle class="kl-hull" cx="0" cy="-7" r="4"></circle></g><g transform="matrix(.866 -.5 0 1 39.36 32.25)"><circle class="kl-hull" cx="0" cy="-7" r="4"></circle></g><path class="kl-arm kl-klo" d="M32.00 15.00V10.00"></path><circle class="kl-ledd" cx="32.00" cy="8.50" r="3.2"></circle>',
  pakke: '<path class="kl-v" d="M5.02 41L32 56.58L32 30.34L5.02 14.76Z"></path><path class="kl-h" d="M58.98 41L32 56.58L32 30.34L58.98 14.76Z"></path><path class="kl-t" d="M32 -0.82L58.98 14.76L32 30.34L5.02 14.76Z"></path><path class="kl-v" d="M42.3 5.13L48.69 8.82L21.7 24.39L15.31 20.71Z"></path><path class="kl-v" d="M15.31 20.71L21.7 24.39L21.7 32.59L15.31 28.91Z"></path>',
  tjenester: '<path class="kl-v" d="M26.83 23.78L56.31 40.8L56.31 11.95L26.83 -5.08Z"></path><path class="kl-h" d="M59.2 39.14L56.31 40.8L56.31 11.95L59.2 10.28Z"></path><path class="kl-t" d="M29.72 -6.74L59.2 10.28L56.31 11.95L26.83 -5.08Z"></path><g transform="matrix(6.41 3.7 0 7.4 41.57 32.3)"><path class="kl-hull" d="M-2.05-3.65H2.05V-2.95H-2.05Z"></path><path class="kl-strek" d="M-1.75-2.15H1.6M-1.75-1.4H1.75M-1.75-.65H.6"></path></g><path class="kl-v" d="M18.18 32.48L47.66 49.5L47.66 20.64L18.18 3.62Z"></path><path class="kl-h" d="M50.55 47.84L47.66 49.5L47.66 20.64L50.55 18.97Z"></path><path class="kl-t" d="M21.07 1.95L50.55 18.97L47.66 20.64L18.18 3.62Z"></path><g transform="matrix(6.41 3.7 0 7.4 32.92 40.99)"><path class="kl-hull" d="M-2.05-3.65H2.05V-2.95H-2.05Z"></path><path class="kl-strek" d="M-1.75-2.15H1.6M-1.75-1.4H1.75M-1.75-.65H.6"></path></g><path class="kl-v" d="M9.53 41.17L39.01 58.19L39.01 29.33L9.53 12.31Z"></path><path class="kl-h" d="M41.89 56.53L39.01 58.19L39.01 29.33L41.89 27.67Z"></path><path class="kl-t" d="M12.42 10.65L41.89 27.67L39.01 29.33L9.53 12.31Z"></path><g transform="matrix(6.41 3.7 0 7.4 24.27 49.69)"><path class="kl-hull" d="M-2.05-3.65H2.05V-2.95H-2.05Z"></path><path class="kl-strek" d="M-1.75-2.15H1.6M-1.75-1.4H1.75M-1.75-.65H.6"></path></g>',
  // en tjeneste uten beskrivelse: tittelen står der, resten av kortet er tomt
  tom: '<path class="kl-v" d="M9.68 37.05L46.33 58.21L46.33 22.33L9.68 1.17Z"></path><path class="kl-h" d="M49.92 56.14L46.33 58.21L46.33 22.33L49.92 20.26Z"></path><path class="kl-t" d="M13.27 -0.9L49.92 20.26L46.33 22.33L9.68 1.17Z"></path><g transform="matrix(7.97 4.6 0 9.2 28.01 47.63)"><path class="kl-hull" d="M-1.06 -2.52A1.06 1.06 0 1 1 0.55 -1.61Q0.33 -1.46 0.33 -1.27V-1.16H-0.33V-1.36Q-0.33 -1.83 0.18 -2.12A0.44 0.44 0 1 0 -0.42 -2.52ZM-0.35 -0.89H0.35V-0.32H-0.35Z"></path></g>',
  tjeneste: '<path class="kl-v" d="M9.68 37.05L46.33 58.21L46.33 22.33L9.68 1.17Z"></path><path class="kl-h" d="M49.92 56.14L46.33 58.21L46.33 22.33L49.92 20.26Z"></path><path class="kl-t" d="M13.27 -0.9L49.92 20.26L46.33 22.33L9.68 1.17Z"></path><g transform="matrix(7.97 4.6 0 9.2 28.01 47.63)"><path class="kl-hull" d="M-2.05-3.65H2.05V-2.95H-2.05Z"></path><path class="kl-strek" d="M-1.75-2.15H1.6M-1.75-1.4H1.75M-1.75-.65H.6"></path></g>',
  styrer: '<path class="kl-v" d="M6.1 33.44L47.53 57.36L47.53 20.56L6.1 -3.36Z"></path><path class="kl-h" d="M53.1 54.14L47.53 57.36L47.53 20.56L53.1 17.34Z"></path><path class="kl-t" d="M11.68 -6.58L53.1 17.34L47.53 20.56L6.1 -3.36Z"></path><g transform="matrix(7.97 4.6 0 9.2 26.81 45.4)"><circle class="kl-hull" cx="-1.15" cy="-2.65" r=".62"></circle><path class="kl-hull" d="M-2.2-.75V-.95A1.05 1.05 0 0 1-.1-.95V-.75Z"></path></g><g transform="matrix(7.97 4.6 0 9.2 25.62 46.09)"><path class="kl-hull" fill-rule="evenodd" d="M1.35-3.55A.85.85 0 1 1 1.349-3.55ZM1.35-3A.3.3 0 1 0 1.351-3ZM1.08-2.05H1.62V-1.65H2.1V-1.2H1.62V-.9H2.1V-.45H1.08Z"></path></g>',
  virksomhet: '<path class="kl-v" d="M11.15 50L32 62.04L32 26.78L11.15 14.74Z"></path><path class="kl-h" d="M52.85 50L32 62.04L32 26.78L52.85 14.74Z"></path><path class="kl-t" d="M32 2.7L52.85 14.74L32 26.78L11.15 14.74Z"></path><g transform="matrix(7.45 4.3 0 8.6 21.57 47.85)"><rect class="kl-hull" x="-0.95" y="-0.62" width="0.7" height="0.62" rx=".08"></rect><rect class="kl-hull" x="0.25" y="-0.62" width="0.7" height="0.62" rx=".08"></rect></g><g transform="matrix(7.45 -4.3 0 8.6 42.43 47.85)"><rect class="kl-hull" x="-0.95" y="-0.62" width="0.7" height="0.62" rx=".08"></rect><rect class="kl-hull" x="0.25" y="-0.62" width="0.7" height="0.62" rx=".08"></rect></g><g transform="matrix(7.45 4.3 0 8.6 21.57 38.39)"><rect class="kl-hull" x="-0.95" y="-0.62" width="0.7" height="0.62" rx=".08"></rect><rect class="kl-hull" x="0.25" y="-0.62" width="0.7" height="0.62" rx=".08"></rect></g><g transform="matrix(7.45 -4.3 0 8.6 42.43 38.39)"><rect class="kl-hull" x="-0.95" y="-0.62" width="0.7" height="0.62" rx=".08"></rect><rect class="kl-hull" x="0.25" y="-0.62" width="0.7" height="0.62" rx=".08"></rect></g><g transform="matrix(7.45 4.3 0 8.6 21.57 29.36)"><rect class="kl-hull" x="-0.95" y="-0.62" width="0.7" height="0.62" rx=".08"></rect><rect class="kl-hull" x="0.25" y="-0.62" width="0.7" height="0.62" rx=".08"></rect></g><g transform="matrix(7.45 -4.3 0 8.6 42.43 29.36)"><rect class="kl-hull" x="-0.95" y="-0.62" width="0.7" height="0.62" rx=".08"></rect><rect class="kl-hull" x="0.25" y="-0.62" width="0.7" height="0.62" rx=".08"></rect></g>',
  person: '<path class="kl-v" d="M20.4 53.4L27.4 57.4L27.4 41.1L20.4 37Z"></path><path class="kl-h" d="M35.7 52.6L27.4 57.4L27.4 41.1L35.7 36.3Z"></path><path class="kl-t" d="M28.7 32.2L35.7 36.3L27.4 41.1L20.4 37Z"></path><path class="kl-v" d="M28.3 57.9L35.3 62L35.3 45.7L28.3 41.6Z"></path><path class="kl-h" d="M43.6 57.2L35.3 62L35.3 45.7L43.6 40.9Z"></path><path class="kl-t" d="M36.6 36.8L43.6 40.9L35.3 45.7L28.3 41.6Z"></path><path class="kl-v" d="M15.4 34.2L19.5 36.6L19.5 20.2L15.4 17.8Z"></path><path class="kl-h" d="M27.8 31.8L19.5 36.6L19.5 20.2L27.8 15.4Z"></path><path class="kl-t" d="M23.7 13L27.8 15.4L19.5 20.2L15.4 17.8Z"></path><path class="kl-v" d="M19.5 36.6L36.2 46.2L36.2 29.8L19.5 20.2Z"></path><path class="kl-h" d="M44.5 41.4L36.2 46.2L36.2 29.8L44.5 25Z"></path><path class="kl-t" d="M27.8 15.4L44.5 25L36.2 29.8L19.5 20.2Z"></path><path class="kl-v" d="M36.2 46.2L40.3 48.6L40.3 32.2L36.2 29.8Z"></path><path class="kl-h" d="M48.6 43.8L40.3 48.6L40.3 32.2L48.6 27.4Z"></path><path class="kl-t" d="M44.5 25L48.6 27.4L40.3 32.2L36.2 29.8Z"></path><path class="kl-v" d="M21.2 20.7L32 27L32 14.5L21.2 8.2Z"></path><path class="kl-h" d="M42.8 20.7L32 27L32 14.5L42.8 8.2Z"></path><path class="kl-t" d="M32 2L42.8 8.2L32 14.5L21.2 8.2Z"></path>',
  rolle: '<path class="kl-v" d="M6.1 33.44L47.53 57.36L47.53 20.56L6.1 -3.36Z"></path><path class="kl-h" d="M53.1 54.14L47.53 57.36L47.53 20.56L53.1 17.34Z"></path><path class="kl-t" d="M11.68 -6.58L53.1 17.34L47.53 20.56L6.1 -3.36Z"></path><g transform="matrix(7.97 4.6 0 9.2 26.81 45.4)"><circle class="kl-hull" cx="0" cy="-2.7" r=".75"></circle><path class="kl-hull" d="M-1.4-.5V-.75A1.4 1.35 0 0 1 1.4-.75V-.5Z"></path></g>',
  eier: '<path class="kl-v" d="M4.36 44.48L34.63 61.96L34.63 57.78L4.36 40.3Z"></path><path class="kl-h" d="M59.64 47.52L34.63 61.96L34.63 57.78L59.64 43.34Z"></path><path class="kl-t" d="M29.37 25.86L59.64 43.34L34.63 57.78L4.36 40.3Z"></path><path class="kl-v" d="M26.73 31.94L31.34 34.6L31.34 19.4L26.73 16.74Z"></path><path class="kl-h" d="M35.29 32.32L31.34 34.6L31.34 19.4L35.29 17.12Z"></path><path class="kl-t" d="M30.68 14.46L35.29 17.12L31.34 19.4L26.73 16.74Z"></path><path class="kl-v" d="M44.51 42.2L49.11 44.86L49.11 29.66L44.51 27Z"></path><path class="kl-h" d="M53.06 42.58L49.11 44.86L49.11 29.66L53.06 27.38Z"></path><path class="kl-t" d="M48.45 24.72L53.06 27.38L49.11 29.66L44.51 27Z"></path><path class="kl-v" d="M36.61 46.76L41.21 49.42L41.21 34.22L36.61 31.56Z"></path><path class="kl-h" d="M45.16 47.14L41.21 49.42L41.21 34.22L45.16 31.94Z"></path><path class="kl-t" d="M40.56 29.28L45.16 31.94L41.21 34.22L36.61 31.56Z"></path><path class="kl-v" d="M10.94 41.06L15.55 43.72L15.55 28.52L10.94 25.86Z"></path><path class="kl-h" d="M19.49 41.44L15.55 43.72L15.55 28.52L19.49 26.24Z"></path><path class="kl-t" d="M14.89 23.58L19.49 26.24L15.55 28.52L10.94 25.86Z"></path><path class="kl-v" d="M19.82 46.19L24.43 48.85L24.43 33.65L19.82 30.99Z"></path><path class="kl-h" d="M28.38 46.57L24.43 48.85L24.43 33.65L28.38 31.37Z"></path><path class="kl-t" d="M23.77 28.71L28.38 31.37L24.43 33.65L19.82 30.99Z"></path><path class="kl-v" d="M28.71 51.32L33.32 53.98L33.32 38.78L28.71 36.12Z"></path><path class="kl-h" d="M37.27 51.7L33.32 53.98L33.32 38.78L37.27 36.5Z"></path><path class="kl-t" d="M32.66 33.84L37.27 36.5L33.32 38.78L28.71 36.12Z"></path><path class="kl-v" d="M4.36 25.1L34.63 42.58L34.63 38.4L4.36 20.92Z"></path><path class="kl-h" d="M59.64 28.14L34.63 42.58L34.63 38.4L59.64 23.96Z"></path><path class="kl-t" d="M29.37 6.48L59.64 23.96L34.63 38.4L4.36 20.92Z"></path><path class="kl-v" d="M4.36 20.92L34.63 38.4L19.49 17.5Z"></path><path class="kl-h" d="M34.63 38.4L59.64 23.96L44.51 3.06L19.49 17.5Z"></path>',
  nyhet: '<path class="kl-v" d="M8.49 36.82L48.32 59.82L48.32 19.34L8.49 -3.66Z"></path><path class="kl-h" d="M52.31 57.52L48.32 59.82L48.32 19.34L52.31 17.04Z"></path><path class="kl-t" d="M12.47 -5.96L52.31 17.04L48.32 19.34L8.49 -3.66Z"></path><g transform="matrix(7.97 4.6 0 9.2 28.41 48.32)"><path class="kl-hull" d="M-2.05-3.9H2.05V-3.2H-2.05Z"></path><rect class="kl-hull" x="-2.05" y="-2.65" width="1.8" height="1.45" rx=".08"></rect><path class="kl-strek" d="M.25-2.45H2M.25-1.55H2M-1.9-.6H2"></path></g>',
  tips: '<path class="kl-straale" d="M32 2.5V8M12.5 10.5L16.5 14.5M51.5 10.5L47.5 14.5M4 30H9.5M60 30H54.5"></path><g transform="translate(6.4 12.8) scale(.8)"><g class="kl-lyser"><path class="kl-v" d="M32 3C19 3 11 12 11 23C11 34 21 37 21 47H32Z"></path><path class="kl-h" d="M32 3C45 3 53 12 53 23C53 34 43 37 43 47H32Z"></path><ellipse class="kl-topp" cx="25" cy="14" rx="7" ry="5"></ellipse></g><path class="kl-v" d="M22 49H32V61H27L22 57Z"></path><path class="kl-h" d="M42 49H32V61H37L42 57Z"></path></g>',
  hjem: '<path class="kl-v" d="M10 45 L32 58 L32 40 L21 17 L10 27Z"></path><path class="kl-h" d="M32 58 L54 45 L54 27 L32 40Z"></path><path class="kl-t" d="M34 43 L56 30 L43 4 L21 17Z"></path><path class="kl-hull" d="M17.5 49.5 L24.5 53.6 L24.5 39.6 L17.5 35.5Z"></path>',
  alle: '<g transform="translate(-8 -3.5)"><path class="kl-v" d="M11.15 50L32 62.04L32 26.78L11.15 14.74Z"></path><path class="kl-h" d="M52.85 50L32 62.04L32 26.78L52.85 14.74Z"></path><path class="kl-t" d="M32 2.7L52.85 14.74L32 26.78L11.15 14.74Z"></path><g transform="matrix(7.45 4.3 0 8.6 21.57 47.85)"><rect class="kl-hull" x="-0.95" y="-0.62" width="0.7" height="0.62" rx=".08"></rect><rect class="kl-hull" x="0.25" y="-0.62" width="0.7" height="0.62" rx=".08"></rect></g><g transform="matrix(7.45 -4.3 0 8.6 42.43 47.85)"><rect class="kl-hull" x="-0.95" y="-0.62" width="0.7" height="0.62" rx=".08"></rect><rect class="kl-hull" x="0.25" y="-0.62" width="0.7" height="0.62" rx=".08"></rect></g><g transform="matrix(7.45 4.3 0 8.6 21.57 38.39)"><rect class="kl-hull" x="-0.95" y="-0.62" width="0.7" height="0.62" rx=".08"></rect><rect class="kl-hull" x="0.25" y="-0.62" width="0.7" height="0.62" rx=".08"></rect></g><g transform="matrix(7.45 -4.3 0 8.6 42.43 38.39)"><rect class="kl-hull" x="-0.95" y="-0.62" width="0.7" height="0.62" rx=".08"></rect><rect class="kl-hull" x="0.25" y="-0.62" width="0.7" height="0.62" rx=".08"></rect></g><g transform="matrix(7.45 4.3 0 8.6 21.57 29.36)"><rect class="kl-hull" x="-0.95" y="-0.62" width="0.7" height="0.62" rx=".08"></rect><rect class="kl-hull" x="0.25" y="-0.62" width="0.7" height="0.62" rx=".08"></rect></g><g transform="matrix(7.45 -4.3 0 8.6 42.43 29.36)"><rect class="kl-hull" x="-0.95" y="-0.62" width="0.7" height="0.62" rx=".08"></rect><rect class="kl-hull" x="0.25" y="-0.62" width="0.7" height="0.62" rx=".08"></rect></g></g><g transform="translate(27 23.5) scale(.63)"><path class="kl-v" d="M20.4 53.4L27.4 57.4L27.4 41.1L20.4 37Z"></path><path class="kl-h" d="M35.7 52.6L27.4 57.4L27.4 41.1L35.7 36.3Z"></path><path class="kl-t" d="M28.7 32.2L35.7 36.3L27.4 41.1L20.4 37Z"></path><path class="kl-v" d="M28.3 57.9L35.3 62L35.3 45.7L28.3 41.6Z"></path><path class="kl-h" d="M43.6 57.2L35.3 62L35.3 45.7L43.6 40.9Z"></path><path class="kl-t" d="M36.6 36.8L43.6 40.9L35.3 45.7L28.3 41.6Z"></path><path class="kl-v" d="M15.4 34.2L19.5 36.6L19.5 20.2L15.4 17.8Z"></path><path class="kl-h" d="M27.8 31.8L19.5 36.6L19.5 20.2L27.8 15.4Z"></path><path class="kl-t" d="M23.7 13L27.8 15.4L19.5 20.2L15.4 17.8Z"></path><path class="kl-v" d="M19.5 36.6L36.2 46.2L36.2 29.8L19.5 20.2Z"></path><path class="kl-h" d="M44.5 41.4L36.2 46.2L36.2 29.8L44.5 25Z"></path><path class="kl-t" d="M27.8 15.4L44.5 25L36.2 29.8L19.5 20.2Z"></path><path class="kl-v" d="M36.2 46.2L40.3 48.6L40.3 32.2L36.2 29.8Z"></path><path class="kl-h" d="M48.6 43.8L40.3 48.6L40.3 32.2L48.6 27.4Z"></path><path class="kl-t" d="M44.5 25L48.6 27.4L40.3 32.2L36.2 29.8Z"></path><path class="kl-v" d="M21.2 20.7L32 27L32 14.5L21.2 8.2Z"></path><path class="kl-h" d="M42.8 20.7L32 27L32 14.5L42.8 8.2Z"></path><path class="kl-t" d="M32 2L42.8 8.2L32 14.5L21.2 8.2Z"></path></g>',
};
const kloss = (navn, kl = '') => `<svg class="kloss${navn === 'enkelt' ? ' kl-enkelt' : ''}${kl && ' ' + kl}" viewBox="0 0 64 64" aria-hidden="true" focusable="false">${KLOSS[navn]}</svg>`;
const ikon = {
  omrader: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.6l3.9 2.25v4.5l-3.9 2.25l-3.9-2.25v-4.5zM8.1 5.85l3.9 2.25l3.9-2.25M12 8.1v4.5M7.9 10.5l3.9 2.25v4.5l-3.9 2.25l-3.9-2.25v-4.5zM4.0 12.75l3.9 2.25l3.9-2.25M7.9 15.0v4.5M16.1 10.5l3.9 2.25v4.5l-3.9 2.25l-3.9-2.25v-4.5zM12.2 12.75l3.9 2.25l3.9-2.25M16.1 15.0v4.5"></path></svg>',
  apne: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9 L12 15 L18 9"></path></svg>',
  filter: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5 H20 L14 12.5 V18 L10 20.5 V12.5 Z"></path></svg>',
  pil: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round"><path d="M9 5 L16 12 L9 19"></path></svg>',
  ned: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round"><path d="M9 5 L16 12 L9 19"></path></svg>',
  person: '<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"></circle><path d="M4 21 C5 16 19 16 20 21"></path></svg>',
  bygg: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linejoin="round"><path d="M3 21 H21 M5 21 V10 M19 21 V10 M9 21 V10 M15 21 V10 M2.5 10 H21.5 L12 3.5 Z"></path></svg>',
  hoyre: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round"><path d="M5 12 H19 M13 6 L19 12 L13 18"></path></svg>',
  ut: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4 H20 V10 M20 4 L11 13 M18 14 V20 H4 V6 H10"></path></svg>',
  hake: '<svg aria-hidden="true" class="hake" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12 L10 17 L19 7"></path></svg>',
  kopier: '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"></rect><path d="M16 8 V5.5 A1.5 1.5 0 0 0 14.5 4 H5.5 A1.5 1.5 0 0 0 4 5.5 V14.5 A1.5 1.5 0 0 0 5.5 16 H8"></path></svg>',
  last: '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4 V15 M7 10 L12 15 L17 10 M5 20 H19"></path></svg>',
  info: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="9"></circle><path d="M12 11 V16.5 M12 7.5 V7.6"></path></svg>',
  omkart: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="9"></circle><path d="M12 11 V16.5 M12 7.5 V7.6"></path></svg>',
  arbeidsomrade: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 3.5L20 8V20.5L4 16z"></path><circle cx="8.4" cy="9" r="1.7"></circle><path d="M5.8 14c.3-1.8 1.3-2.6 2.7-2.2s2.4 1.7 2.7 3.7M14 11l3 .85M14 14.4l3 .85"></path></svg>',
  kart: '<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 3.5H15.5V9H8.5ZM3.5 15H9.5V20.5H3.5ZM14.5 15H20.5V20.5H14.5ZM12 9V12M6.5 15V12H17.5V15"></path></svg>',
  tilbake: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12 H5 M11 6 L5 12 L11 18"></path></svg>',
  favoritt: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linejoin="round"><path d="M12 3.6 L14.6 9 L20.5 9.8 L16.2 13.9 L17.3 19.8 L12 16.9 L6.7 19.8 L7.8 13.9 L3.5 9.8 L9.4 9 Z"></path></svg>',
  varsel: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 16.5 V11 a6 6 0 0 1 12 0 V16.5 L19.5 18.5 H4.5 Z"></path><path d="M10 21 h4"></path></svg>',
  sammenlign: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8 H19 M15 4 L19 8 L15 12 M20 16 H5 M9 12 L5 16 L9 20"></path></svg>',
  stolper: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.5 3.5h11M2.5 8h7.5M2.5 12.5h4"/></svg>',
  skriv: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linejoin="round"><path d="M7 9 V3 H17 V9 M7 17 H4 V9 H20 V17 H17 M7 14 H17 V21 H7 Z"></path></svg>',
};

/* ---------- tilstand ---------- */
/** Parametre fra eldre lenker (versjon=, a2=, sektor=) brukes ikke lenger; de fjernes stille fra adressen. */
function ryddGamleParametre() {
  UTGATTE_NOKLER.forEach(slett);
  const q = new URLSearchParams(location.search);
  if (!q.has('versjon') && !q.has('a2') && !q.has('sektor')) return;
  q.delete('versjon');
  q.delete('a2');
  q.delete('sektor');
  const rest = q.toString();
  try { history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash); } catch (e) { /* ignorer */ }
}
// «Vis alle data» i Innstillinger er erstattet av bryteren «Sentrale | Alle» i detaljkortet: den som hadde det på, starter med «Alle».
if (les(NOKLER.kort, null) === null && les('navigator-alle-data', '0') === '1') lagre(NOKLER.kort, 'alle');
// Den som hadde slått på «Vis forklaringer som tekst», får «Ekstra tilgjengelig visning» på.
if (les(NOKLER.tilgjengelig, null) === null && les('navigator-ikon-tekst', '0') === '1') lagre(NOKLER.tilgjengelig, '1');
ryddGamleParametre();
/** Sektorfilteret (offentlig/privat) er fjernet: alle virksomheter ser alle tilgangspakker, slik Altinn gjør.
 * Gammel lagret verdi og sektor= etter en hvilken som helst rute (#/datakart?…, #/pakke/…?…) ignoreres og ryddes bort stille,
 * og det samme gjelder de gamle parametrene versjon= og a2=. */
function ryddSektor() {
  const m = /^(#[^?]*\?)(.*)$/s.exec(adr.naa());
  if (!m) return;
  const q = new URLSearchParams(m[2]);
  const gamle = ['sektor', 'versjon', 'a2'].filter((k) => q.has(k));
  if (!gamle.length) return;
  gamle.forEach((k) => q.delete(k));
  const rest = q.toString().replace(/%3A/gi, ':');
  adr.skriv(rest ? m[1] + rest : m[1].slice(0, -1));
}
ryddSektor();
const tilstand = {
  for: ['alle', 'person', 'virksomhet'].includes(les(NOKLER.for, 'alle')) ? les(NOKLER.for, 'alle') : 'alle',
  kort: les(NOKLER.kort, 'sentrale') === 'alle' ? 'alle' : 'sentrale', // detaljkortet for tjenesten: «Sentrale» (standard) eller «Alle»
  // «Ekstra tilgjengelig visning»: tekst ved ikonene, og «?» i detaljkortet.
  tilgjengelig: les(NOKLER.tilgjengelig, '0') === '1',
  // «Detaljert visning» (standard): forklaringer som tekst. Av gir kompakt visning (html.kompakt) med ikoner og bobler.
  detaljert: les(NOKLER.detaljert, '1') !== '0',
  meta: null,
  omrader: [],
  omradeNavn: {},       // område-id → navn
  pakkeOmrade: {},      // pakke-id → område-id
  visAlle: false,       // vis alle rader i lange lister
  forrige: null,        // forrige rute (for fokusstyring)
  forsteVisning: true,
  teller: 0,            // hindrer at gamle svar tegnes over nye
};
document.documentElement.classList.toggle('ekstra-tilgj', tilstand.tilgjengelig);
document.documentElement.classList.toggle('kompakt', !tilstand.detaljert);

/* ---------- API med minnebuffer ---------- */
const buffer = new Map();
function apiUrl(sti, { filtre = true, ekstra = {} } = {}) {
  const p = new URLSearchParams();
  if (filtre && tilstand.for !== 'alle') p.set('for', tilstand.for);
  for (const [k, v] of Object.entries(ekstra)) p.set(k, v);
  if (adr.SPRAK !== 'nb') p.set('sprak', adr.SPRAK);
  const qs = p.toString();
  return adr.ROT + 'api/' + sti + (qs ? '?' + qs : '');
}
async function api(sti, valg) {
  const url = apiUrl(sti, valg);
  if (valg?.fersk) buffer.delete(url);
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
  // Tøm etter en stund, så gamle meldinger ikke blir liggende i siden.
  meldTimer = setTimeout(() => { m.textContent = ''; }, 5000);
}

/* ---------- forklaringsboblen (felles for alle ikoner) ----------
 * Én boble for hele siden. Elementer med data-boble="tekst" (én linje per linjeskift) eller data-boble-fra="id" (innholdet
 * i et skjult element) får den ved hover, tastaturfokus og klikk eller trykk. En rad som er en lenke, har ikke fokuserbare
 * elementer inni seg: når raden (a.rad, .k-li eller [data-boble-rad]) får tastaturfokus, viser boblen alt fra ikonene i
 * raden. data-boble-rekke="id" er en gruppe der hvert ikon har sin boble ved hover, og fokus og trykk viser innholdet i id.
 * WCAG 1.4.13: Esc lukker, pekeren kan flyttes over boblen, og den står til hover eller fokus er borte. Boblen er for øyet;
 * skjermlesere får det samme som navn (aria-label) eller beskrivelse (aria-describedby) på elementet. */
const BOBLE = '[data-boble], [data-boble-fra]';
const BOBLE_RAD = 'a.rad, .k-li, [data-boble-rad]';
const boble = { el: null, mal: null, rad: null, kilde: '', tid: 0, lukket: null, peker: 'mouse' };
const bobleLinjer = (tekst) => tekst.split('\n').map((l) => h('span', { class: 'boble-linje' }, l));
function bobleInnhold(mal, rad) {
  if (rad) return [...new Set([...rad.querySelectorAll('[data-boble]')].map((e) => e.dataset.boble))].flatMap(bobleLinjer);
  if (mal.dataset.boble) return bobleLinjer(mal.dataset.boble);
  const fra = document.getElementById(mal.dataset.bobleFra || mal.dataset.bobleRekke);
  return fra ? [...fra.cloneNode(true).childNodes] : [];
}
function plasserBoble() {
  const { el, mal } = boble;
  if (!mal) return;
  const r = mal.getBoundingClientRect(), b = document.documentElement.clientWidth, hoyde = window.innerHeight, kant = 8;
  if (!mal.isConnected || !r.width || r.bottom < 0 || r.top > hoyde) { lukkBoble(); return; }
  el.style.left = '0px'; // full bredde tilgjengelig når boblen måles
  const w = el.offsetWidth, hh = el.offsetHeight;
  // Vises boblen for en rad med fokus, står den under (eller over) hele raden når det er plass, så den ikke dekker teksten.
  const u = [boble.rad && boble.rad.getBoundingClientRect(), r].find((x) => x && (x.bottom + 6 + hh <= hoyde - kant || x.top - 6 - hh >= kant)) || r;
  const under = u.bottom + 6 + hh <= hoyde - kant || u.top - 6 - hh < kant;
  el.style.left = Math.round(Math.max(kant, Math.min(r.left + r.width / 2 - w / 2, b - kant - w))) + 'px';
  el.style.top = Math.round(under ? u.bottom + 6 : u.top - 6 - hh) + 'px';
}
function visBoble(mal, kilde, rad = null) {
  clearTimeout(boble.tid);
  const innhold = bobleInnhold(mal, rad);
  if (!innhold.length) return;
  if (!boble.el) document.body.append(boble.el = h('div', { id: 'boble', class: 'boble', 'aria-hidden': 'true', hidden: true }));
  Object.assign(boble, { mal, rad, kilde, lukket: null });
  boble.el.replaceChildren(...innhold);
  boble.el.hidden = false;
  plasserBoble();
}
function lukkBoble() {
  clearTimeout(boble.tid);
  if (boble.el) boble.el.hidden = true;
  Object.assign(boble, { mal: null, rad: null, kilde: '' });
}
function initBoble() {
  const om = (ms, gjor) => { clearTimeout(boble.tid); boble.tid = setTimeout(gjor, ms); };
  const iBoblen = (e) => boble.el && boble.el.contains(e.target);
  const finn = (e, sel = BOBLE) => (e.target instanceof Element ? e.target.closest(sel) : null);
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    if (iBoblen(e)) { clearTimeout(boble.tid); return; }
    const mal = finn(e);
    if (boble.lukket && mal !== boble.lukket) boble.lukket = null; // lukket med Esc: vises igjen når pekeren har vært et annet sted
    if (mal && mal === boble.mal) clearTimeout(boble.tid);
    else if (boble.kilde === 'klikk') return; // festet: lukkes med Esc eller klikk utenfor
    else if (mal && mal !== boble.lukket) om(boble.mal ? 80 : 150, () => { if (mal.isConnected) visBoble(mal, 'hover'); });
    else if (boble.kilde === 'hover') om(250, lukkBoble);
    else if (!boble.mal) clearTimeout(boble.tid);
  });
  document.documentElement.addEventListener('pointerleave', () => { if (boble.kilde !== 'klikk' && boble.kilde !== 'fokus') om(250, lukkBoble); });
  document.addEventListener('focusin', (e) => {
    if (!(e.target instanceof Element) || !e.target.matches(':focus-visible')) return;
    const mal = e.target.matches(BOBLE + ', [data-boble-rekke]') ? e.target : null;
    if (mal) { visBoble(mal, 'fokus'); return; }
    // Bare den første lenken eller knappen i raden viser boblen, så den ikke kommer igjen for hver knapp.
    const rad = e.target.closest(BOBLE_RAD);
    const ikoner = rad && (rad === e.target || rad.querySelector('a[href], button, input') === e.target) ? rad.querySelectorAll('[data-boble]') : [];
    if (ikoner.length) visBoble(ikoner[ikoner.length - 1], 'fokus', rad);
  });
  document.addEventListener('focusout', () => {
    if (boble.kilde !== 'fokus') return;
    if (boble.el.matches(':hover')) boble.kilde = 'hover'; // et trykk i boblen (f.eks. for å merke teksten) lukker den ikke
    else lukkBoble();
  });
  document.addEventListener('pointerdown', (e) => { boble.peker = e.pointerType || 'mouse'; }, true);
  // Klikk og trykk fester boblen; nytt klikk på det samme, eller et klikk utenfor, lukker den. I en lenke navigerer museklikk
  // som vanlig, mens det første trykket med finger på ikonene viser boblen (det neste åpner lenken).
  document.addEventListener('click', (e) => {
    if (iBoblen(e)) return;
    const tastatur = e.detail === 0, finger = !tastatur && boble.peker === 'touch';
    const mal = (finger && finn(e, '[data-boble-rekke]')) || finn(e);
    // En lenke eller en knapp som gjør noe annet enn å vise boblen (data-boble-knapp): klikket gjør jobben, og boblen lukkes.
    if (mal && mal.matches('a[href], [data-boble-knapp]')) { lukkBoble(); boble.lukket = mal; return; }
    const iLenke = mal && mal.parentElement.closest('a[href], button, label, [role="option"], [role="menuitem"]');
    const apen = mal && mal === boble.mal && (boble.kilde === 'klikk' || tastatur);
    if (!mal || (iLenke && (!finger || apen))) { lukkBoble(); return; }
    if (iLenke) { e.preventDefault(); e.stopPropagation(); }
    if (apen) { lukkBoble(); boble.lukket = mal; } else visBoble(mal, 'klikk');
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !boble.mal) { if (e.key === 'Escape') clearTimeout(boble.tid); return; }
    if (boble.kilde !== 'hover') { e.preventDefault(); e.stopPropagation(); } // ellers lukker Esc også det brukeren holder på med
    const mal = boble.mal;
    lukkBoble();
    boble.lukket = mal;
  }, true);
  window.addEventListener('hashchange', lukkBoble);
  window.addEventListener('resize', plasserBoble);
  document.addEventListener('scroll', () => { if (boble.mal) requestAnimationFrame(plasserBoble); }, { capture: true, passive: true });
}

/* ---------- handlinger ---------- */
function hlNavn(hl) {
  return (tilstand.meta && tilstand.meta.handlinger && tilstand.meta.handlinger[hl]) || hl;
}
/** Handlingene i en listerad: ett ikon per handling og én boble for hele rekken (se hlRekke). uten: grunnen når det ikke
 *  finnes noen regel; da står «Uten regel» som tekst. */
const hlBrikker = (liste, setning = null) => hlRekke(liste, { setning, klasse: 'handlinger' });
/* Tegnforklaringen (Les, Skriv, Øvrige) i korthodene er fjernet etter ønske. */
const forklaring = '';
/** Linjen i søket når «Data for» er på: «Viser bare treff for virksomheter · Vis alle». Tom når alt vises. */
const UTVALG_FLERTALL = { person: 'privatpersoner', virksomhet: 'virksomheter' };
const sokUtvalgHtml = () => (tilstand.for === 'alle' ? ''
  : `<p class="sok-utvalg">Viser bare treff for ${UTVALG_FLERTALL[tilstand.for]} · <button type="button" class="tf-lenkeknapp" data-for-alle>Vis alle</button></p>`);
const tipsFiltre = () => 'Endre «Data for» i Innstillinger, øverst på siden, for å se flere.';
/** Tipset om «Data for» ved null treff i et filter, bare når «Data for» faktisk skjuler noe. */
const tipsGjelderFor = () => (tilstand.for === 'alle' ? '' : ' ' + esc(tipsFiltre()));

/* ---------- ruting ---------- */
function lesRute() {
  const hs = adr.naa().replace(/^#\/?/, '');
  const km = /^datakart(?:\?(.*))?$/s.exec(hs);
  if (km) return { type: 'datakart', q: km[1] || '' };
  const em = /^enkelttilganger(?:\?(.*))?$/s.exec(hs);
  if (em) return { type: 'enkelttilganger', q: em[1] || '' };
  const lm = /^(omrader|pakker|tjenester|rolleliste)(?:\?(.*))?$/s.exec(hs);
  if (lm) return { type: 'liste', side: lm[1], q: lm[2] || '' };
  const nm = /^endringer(?:\?(.*))?$/s.exec(hs);
  if (nm) return { type: 'endringer', q: nm[1] || '' };
  const sm = /^sammenlign(?:\?(.*))?$/s.exec(hs);
  if (sm) return { type: 'sammenlign', q: sm[1] || '' };
  const pm = /^pakkestatus(?:\?(.*))?$/s.exec(hs);
  if (pm) return { type: 'pakkestatus', q: pm[1] || '' };
  const deler = hs.split('/').map((d) => { try { return decodeURIComponent(d); } catch { return d; } });
  const [type, a, b] = deler;
  if (type === 'pakke' && a) return { type, id: a, tj: b || null };
  if (['tjeneste', 'rolle', 'eier', 'omrade'].includes(type) && a) return { type, id: a };
  if (type === 'sok' && a) return { type, q: deler.slice(1).join('/') };
  if (type === 'tips') return ['ny', 'rediger'].includes(a) ? { type, skriv: b || 'ny' } : { type, del: a || null };
  if (type === 'om') return { type, del: a || null };
  if (['kontakt', 'personvern', 'vilkar', 'tilgjengelighet'].includes(hs)) return { type };
  if (type === 'virksomhet') return { type, id: a || null };
  if (type === 'tilbakemelding' || type === 'eposter') return { type: 'roller', deler: a ? [type, a] : [type] };
  if (type === 'roller') return { type, deler: deler.slice(1).filter((d, i, l) => d !== '' || i < l.length - 1) };
  // En sti som ikke finnes (f.eks. #/finnesikke), gir «Fant ikke», ikke oversikten. Tom sti og bare spørrestreng gir oversikten.
  if (/^[\p{L}\d_-]+$/u.test(type || '')) return { type: 'ukjent' };
  return { type: 'start' };
}

/* ---------- Utforsk | Datakart | Ditt arbeidsområde ---------- */
// inst = nettverkskartet (Datakart, skjult bak nettverk=1), ov = klyngeoversikten og «Hvem eier hva» (Oversikt)
const kart = { mod: null, inst: null, nokkel: null, filtre: null, seksjon: null, ov: null, oFiltre: null, oSeksjon: null };
/** Nettverkskartet vises bare med nettverk=1 i adressen (#/datakart?…&nettverk=1); ellers viser #/datakart oversikten. */
const erNettverk = (q) => /(?:^|&)nettverk=1(?:&|$)/.test(q || '');
const iNettverk = (rute = lesRute()) => rute.type === 'datakart' && erNettverk(rute.q);
// Søkefeltet søker i kartets egne data bare når nettverkskartet vises; i oversikten er søket det vanlige.
const kartAktiv = () => !!kart.inst && iNettverk();
/** Adressen til Datakart med et valgt objekt (type: pakke, tjeneste, eier, rolle, omrade, sok). Oversikten åpner området
 *  det valgte hører til (pakkens område, tjenestens tema, området der tjenesteeieren har flest tjenester, området med flest
 *  av pakkene rollen gir, med alle rollens pakker markert), ellers standardvisningen. */
function kartHref(type, id) {
  return '#/datakart?valgt=' + encodeURIComponent(type + ':' + id).replace(/%3A/gi, ':');
}
/** Adressen til Datakart slik det sist ble vist (oversikten). */
/** Visningene i Figurer og sammenligningen lenker til hverandre med det som sist var valgt. */
let sistSammenlignet = '#/sammenlign';
const visningsadresse = (vis) => { const o = kart.ov, q = o && o.S ? o.hashFor({ ...o.S, vis }) : vis === 'klynge' ? '' : 'visning=' + vis; return '#/datakart' + (q ? '?' + q : ''); };
const kartAdresse = () => '#/datakart' + (kart.ov && kart.ov.hash() ? '?' + kart.ov.hash() : '');
const kartLenke = (type, id, tekst = 'Vis som figur') => `<a class="kart-lenke" href="${esc(kartHref(type, id))}">${ikon.kart}<span>${esc(tekst)}</span></a>`;
const kartLenkeEl = (type, id, tekst = 'Vis som figur') => h('a', { class: 'kart-lenke', href: kartHref(type, id) }, ikonEl('kart'), h('span', {}, tekst));
/** Oppdaterer bryteren «Utforsk | Datakart | Ditt arbeidsområde» slik at Utforsk og Datakart beholder det valgte. */
function oppdaterBryter() {
  const rute = lesRute();
  const iKart = rute.type === 'datakart';
  const liste = $('#vb-liste');
  const kartV = $('#vb-kart');
  const roller = $('#vb-roller');
  const slaaOpp = $('#vb-virksomhet');
  slaaOpp.removeAttribute('aria-current');
  slaaOpp.hidden = tilstand.for === 'person' && rute.type !== 'virksomhet'; // gjelder bare virksomheter
  roller.removeAttribute('aria-current');
  if (rute.type === 'roller') {
    liste.href = '#/';
    kartV.href = kartAdresse();
    liste.removeAttribute('aria-current');
    kartV.removeAttribute('aria-current');
    if (!['tilbakemelding', 'eposter', 'min-side', 'mine', 'favoritter', 'kall', 'palogging', 'retur'].includes(rute.deler[0]) && rute.deler[1] !== 'min-side') roller.setAttribute('aria-current', 'page');
    return;
  }
  if (iKart) {
    const k = iNettverk(rute) ? kart.inst : kart.ov;
    liste.href = k ? k.listeHref() : '#/';
    kartV.href = adr.naa() || '#/datakart';
  } else {
    // I Utforsk fører knappen alltid tilbake til forsiden (fra kartet beholder den det valgte, se over).
    liste.href = '#/';
    // (søket har ingen egen visning i oversikten: fra søkesiden går knappen dit Datakart sist var)
    const valg = rute.type === 'pakke' ? (rute.tj ? ['tjeneste', rute.tj] : ['pakke', rute.id])
      : ['tjeneste', 'rolle', 'eier', 'omrade'].includes(rute.type) ? [rute.type, rute.id] : null;
    kartV.href = valg ? kartHref(valg[0], valg[1]) : kartAdresse();
  }
  liste.removeAttribute('aria-current');
  kartV.removeAttribute('aria-current');
  // «page» bare når lenken peker på siden som vises; ellers markerer «true» at man står i denne delen.
  const iOppslag = rute.type === 'virksomhet';
  (iOppslag ? slaaOpp : iKart || rute.type === 'sammenlign' ? kartV : liste).setAttribute('aria-current', iKart || rute.type === 'start' || iOppslag && !rute.id ? 'page' : 'true');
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
// Valgene i «Data for», med ikon og én kort forklaring. Rekkefølgen er den samme overalt.
const DATA_FOR = [
  ['virksomhet', 'Pakker for å handle på vegne av en virksomhet.'],
  ['person', 'Pakker for å handle på vegne av en privatperson.'],
  ['alle', 'Viser både virksomheter og privatpersoner.'],
];
const dataForValg = () => DATA_FOR.map(([v, hjelp]) => `<label class="radio data-valg"><input type="radio" name="for" value="${v}" aria-labelledby="ig-for-${v}-t" aria-describedby="ig-for-${v}"><span class="data-ik">${GF_SVG[v]}</span><span class="radio-tekst"><span class="radio-tittel" id="ig-for-${v}-t">${GJELDER[v]}${v === 'alle' ? ' <span class="std">standard</span>' : ''}</span><span class="radio-hjelp" id="ig-for-${v}">${esc(hjelp)}</span></span></label>`).join('');
const bryterValg = (id, tittel, hjelp) => `<label class="bryter"><input type="checkbox" role="switch" id="${id}" aria-labelledby="${id}-t" aria-describedby="${id}-hjelp"><span class="bryter-spor" aria-hidden="true"><span></span></span>
<span class="radio-tekst"><span class="radio-tittel" id="${id}-t">${tittel}</span><span class="radio-hjelp" id="${id}-hjelp">${hjelp}</span></span></label>`;
/* ---------- språk ---------- */
const SPRAKVALG = adr.SPRAK === 'nb' ? '' : '?sprak=' + adr.SPRAK;
const SPRAKENE = [['nb', 'NO', 'Bokmål'], ['nn', 'NN', 'Nynorsk'], ['en', 'EN', 'English']];
/** Språket velges med en informasjonskapsel, så serveren kan sende siden på riktig språk. Bare der side.php svarer. */
function byttSprak(l) {
  if (l === adr.SPRAK) return;
  document.cookie = `sprak=${l}; path=${adr.ROT}; max-age=${l === 'nb' ? 0 : 31536000}; samesite=lax`;
  location.reload();
}
/** Rekkefølgen er språk, konto, innstillinger på alle sidene (kontoen står i #roller-konto i Ditt arbeidsområde). På smal skjerm
 *  er den konto, språk, innstillinger overalt, og bare ikonene vises. */
const SMAL_TOPP = window.matchMedia('(max-width: 799px)');
function plasserSprak() {
  const velger = $('#sprak-velg');
  if (!velger) return;
  const etter = $(SMAL_TOPP.matches ? '.verktoy > .innst' : lesRute().type === 'roller' ? '#topp-velg' : '#konto-knapp');
  if (velger.nextElementSibling !== etter) etter.before(velger);
}
SMAL_TOPP.addEventListener('change', plasserSprak);
const sprakLenker = () => (adr.ROT ? `<span class="sprak-valg" role="group" aria-label="Språk">${SPRAKENE.map(([l, , navn]) => `<button type="button" lang="${l}" data-sprak="${l}" aria-pressed="${l === adr.SPRAK}">${navn}</button>`).join('')}</span>` : '');
function byggInnstillinger() {
  if (adr.ROT) {
    $('#konto-knapp').insertAdjacentHTML('beforebegin', `<details class="sprak-velg" id="sprak-velg"><summary class="innst-knapp" data-boble="Språk" data-boble-knapp><svg aria-hidden="true" class="kloss innst-ikon" width="28" height="28" viewBox="0 0 64 64"><circle class="kl-side" cx="32" cy="32" r="26"/><path class="kl-flate" d="M32 6A26 26 0 0 0 20 55C36 52 50 40 53 17A26 26 0 0 0 32 6Z"/><path class="kl-strek kl-tynn" style="stroke-width:1.5" d="M58 32L57.9 33.31L57.61 34.61L57.11 35.89L56.43 37.13L55.56 38.34L54.52 39.51L53.3 40.61L51.92 41.65L50.38 42.61L48.71 43.5L46.91 44.3L45 45L42.99 45.6L40.89 46.11L38.73 46.5L36.51 46.78L34.27 46.95L32 47.01L29.73 46.95L27.49 46.78L25.27 46.5L23.11 46.11L21.01 45.6L19 45L17.09 44.3L15.29 43.5L13.62 42.61L12.08 41.65L10.7 40.61L9.48 39.51L8.44 38.34L7.57 37.13L6.89 35.89L6.39 34.61L6.1 33.31L6 32M48.32 11.76L49.25 12.6L50.05 13.49L50.72 14.42L51.24 15.38L51.61 16.36L51.84 17.35L51.92 18.35L51.84 19.36L51.61 20.35L51.24 21.33L50.72 22.29L50.05 23.21L49.25 24.1L48.32 24.95L47.26 25.75L46.08 26.49L44.8 27.16L43.42 27.77L41.96 28.31L40.42 28.78L38.81 29.16L37.15 29.46L35.46 29.68L33.74 29.81L32 29.85L30.26 29.81L28.54 29.68L26.85 29.46L25.19 29.16L23.58 28.78L22.04 28.31L20.58 27.77L19.2 27.16L17.92 26.49L16.74 25.75L15.68 24.95L14.75 24.1L13.95 23.21L13.28 22.29L12.76 21.33L12.39 20.35L12.16 19.36L12.08 18.35L12.16 17.35L12.39 16.36L12.76 15.38L13.28 14.42L13.95 13.49L14.75 12.6L15.68 11.76M52.41 48.11L51.5 49.11L50.44 50.07L49.25 50.97L47.92 51.81L46.47 52.57L44.92 53.26L43.26 53.87L41.52 54.4L39.7 54.83L37.83 55.17L35.91 55.42L33.96 55.56L32 55.61L30.04 55.56L28.09 55.42L26.17 55.17L24.3 54.83L22.48 54.4L20.74 53.87L19.08 53.26L17.53 52.57L16.08 51.81L14.75 50.97L13.56 50.07L12.5 49.11L11.59 48.11M32 57.98L32 57.91L32 57.79L32 57.63L32 57.41L32 57.14L32 56.83L32 56.47L32 56.07L32 55.61L32 55.12L32 54.58L32 53.99L32 53.37L32 52.7L32 51.99L32 51.25L32 50.47L32 49.65L32 48.8L32 47.92L32 47.01L32 46.07L32 45.1L32 44.11L32 43.1L32 42.06L32 41.01L32 39.93L32 38.85L32 37.74L32 36.63L32 35.51L32 34.39L32 33.25L32 32.12L32 30.99L32 29.85L32 28.73L32 27.6L32 26.49L32 25.39L32 24.3L32 23.22L32 22.16L32 21.12L32 20.1L32 19.1L32 18.13L32 17.19L32 16.27L32 15.38L32 14.52L32 13.7L32 12.91L32 12.16L32 11.45L32 10.77M45 54.52L45.55 54.17L46.08 53.78L46.59 53.34L47.06 52.87L47.51 52.36L47.92 51.81L48.31 51.22L48.66 50.59L48.99 49.93L49.28 49.24L49.53 48.51L49.76 47.75L49.95 46.96L50.11 46.14L50.23 45.29L50.31 44.42L50.37 43.53L50.38 42.61L50.37 41.68L50.31 40.72L50.23 39.75L50.11 38.77L49.95 37.77L49.76 36.76L49.53 35.74L49.28 34.71L48.99 33.68L48.66 32.65L48.31 31.61L47.92 30.58L47.51 29.55L47.06 28.52L46.59 27.5L46.08 26.49L45.55 25.48L45 24.49L44.42 23.52L43.82 22.56L43.19 21.62L42.55 20.7L41.88 19.8L41.19 18.92L40.49 18.07L39.77 17.25L39.04 16.45L38.29 15.68L37.53 14.95L36.76 14.24L35.98 13.57L35.19 12.94L34.4 12.34L33.6 11.78L32.8 11.25L32 10.77M19 54.52L18.45 54.17L17.92 53.78L17.41 53.34L16.94 52.87L16.49 52.36L16.08 51.81L15.69 51.22L15.34 50.59L15.01 49.93L14.72 49.24L14.47 48.51L14.24 47.75L14.05 46.96L13.89 46.14L13.77 45.29L13.69 44.42L13.63 43.53L13.62 42.61L13.63 41.68L13.69 40.72L13.77 39.75L13.89 38.77L14.05 37.77L14.24 36.76L14.47 35.74L14.72 34.71L15.01 33.68L15.34 32.65L15.69 31.61L16.08 30.58L16.49 29.55L16.94 28.52L17.41 27.5L17.92 26.49L18.45 25.48L19 24.49L19.58 23.52L20.18 22.56L20.81 21.62L21.45 20.7L22.12 19.8L22.81 18.92L23.51 18.07L24.23 17.25L24.96 16.45L25.71 15.68L26.47 14.95L27.24 14.24L28.02 13.57L28.81 12.94L29.6 12.34L30.4 11.78L31.2 11.25L32 10.77M58 32L57.98 31.07L57.9 30.15L57.78 29.23L57.61 28.31L57.38 27.41L57.11 26.51L56.8 25.62L56.43 24.74L56.02 23.88L55.56 23.03L55.06 22.2L54.52 21.39L53.93 20.59L53.3 19.82L52.63 19.08L51.92 18.35L51.17 17.66L50.38 16.99L49.57 16.35L48.71 15.74L47.83 15.16L46.91 14.61L45.97 14.1L45 13.62L44.01 13.17L42.99 12.76L41.95 12.39L40.89 12.05L39.82 11.75L38.73 11.49L37.63 11.27L36.51 11.09L35.39 10.95L34.27 10.85L33.13 10.79L32 10.77M6 32L6.02 31.07L6.1 30.15L6.22 29.23L6.39 28.31L6.62 27.41L6.89 26.51L7.2 25.62L7.57 24.74L7.98 23.88L8.44 23.03L8.94 22.2L9.48 21.39L10.07 20.59L10.7 19.82L11.37 19.08L12.08 18.35L12.83 17.66L13.62 16.99L14.43 16.35L15.29 15.74L16.17 15.16L17.09 14.61L18.03 14.1L19 13.62L19.99 13.17L21.01 12.76L22.05 12.39L23.11 12.05L24.18 11.75L25.27 11.49L26.37 11.27L27.49 11.09L28.61 10.95L29.73 10.85L30.87 10.79L32 10.77"/></svg><span class="skjult">Språk: </span><span class="sprak-kode">${SPRAKENE.find(([l]) => l === adr.SPRAK)[1]}</span></summary><div class="sprak-meny">${sprakLenker()}</div></details>`);
    const velger = $('#sprak-velg');
    document.addEventListener('click', (e) => { const k = e.target.closest('[data-sprak]'); if (!e.target.closest('#sprak-velg > summary')) velger.open = false; if (k) byttSprak(k.dataset.sprak); });
    velger.addEventListener('keydown', (e) => { if (e.key === 'Escape' && velger.open) { velger.open = false; velger.firstElementChild.focus(); } });
    velger.addEventListener('focusout', (e) => { if (e.relatedTarget && !velger.contains(e.relatedTarget)) velger.open = false; });
  }
  $('#topp-velg').innerHTML = velgFor() + velgForListe();
  $('#hoyre').addEventListener('click', () => { if (kortPlass) kortPlass = $('#hoyre').getBoundingClientRect().top - $('.kolonner').getBoundingClientRect().top; }, true);
  new ResizeObserver(holdKort).observe($('#hoyre'));
  $('#velg-for-liste').addEventListener('change', (e) => endreFilter('for', e.target.value));
  innstPanel.innerHTML = `<div class="innst-hode"><h2 id="innst-tittel">Innstillinger</h2>
<button type="button" class="lukk" data-lukk-innst aria-label="Lukk innstillingene"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round"><path d="M6 6 L18 18 M18 6 L6 18"></path></svg></button></div>
<p class="innst-ingress">Endringer gjelder straks og lagres i denne nettleseren.</p>
${adr.ROT ? `<div class="innst-gruppe innst-sprak">${sprakLenker()}</div>` : ''}
<fieldset class="innst-gruppe" id="ig-for"><legend>Data for</legend>
<div class="data-rad">${dataForValg()}</div>
<p class="radio-hjelp data-merknad">Gjelder fullmaktsområder, pakker, søk og Figurer.</p></fieldset>
<div class="innst-gruppe bryter-gruppe" role="group" aria-label="Visning">
${bryterValg('detaljert-bryter', 'Detaljert visning', 'Viser forklaringene som tekst, ikke bare ikoner.')}
${bryterValg('tilgjengelig-bryter', 'Ekstra tilgjengelig visning', 'Viser tekst ved ikonene, og velger temaet Høy kontrast.')}
</div>
<fieldset class="innst-gruppe" id="ig-tema"><legend>Fargetema</legend>
<div class="tema-rutenett">${TEMAER.map(([id, navn]) => `<label class="tema-valg"><input type="radio" name="tema" value="${id}">${prove(id)}<span class="tema-valg-navn">${esc(navn)}${id === STANDARDTEMA ? ' <span class="std">standard</span>' : ''}</span></label>`).join('')}</div>
</fieldset>
<div class="innst-gruppe bryter-gruppe">
${bryterValg('bredde-bryter', 'Full sidebredde', 'Bruker hele bredden i vinduet i stedet for å begrense siden til 1440 piksler.')}
</div>
<div class="innst-fot"><a href="#/om" data-lukk-innst>Om tjenesten</a>
<button type="button" class="knapp sekundar" id="nullstill">Nullstill innstillinger</button></div>`;
}
function tegnInnstillinger() {
  const sett = (navn, verdi) => innstPanel.querySelectorAll(`input[name="${navn}"]`).forEach((r) => { r.checked = r.value === verdi; });
  sett('for', tilstand.for);
  const liste = $('#velg-for-liste');
  if (liste) { liste.value = tilstand.for; $('#velg-for-ikon').innerHTML = kloss(tilstand.for); }
  document.querySelectorAll('[data-velg-for]').forEach((k) => k.setAttribute('aria-pressed', String(k.dataset.velgFor === tilstand.for)));
  sett('tema', gjeldendeTema());
  const b = $('#tilgjengelig-bryter');
  if (b) b.checked = tilstand.tilgjengelig;
  const db = $('#detaljert-bryter');
  if (db) db.checked = tilstand.detaljert;
  const fb = $('#bredde-bryter');
  if (fb) fb.checked = document.documentElement.classList.contains('full-bredde');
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
  if (fokus) { innstKnapp.focus(); lukkBoble(); } // boblen kommer når brukeren selv går til knappen, ikke når panelet lukkes
}
function endreFilter(nokkel, verdi) {
  if (tilstand[nokkel] === verdi) return Promise.resolve();
  tilstand[nokkel] = verdi;
  lagre(NOKLER[nokkel], verdi);
  const ferdig = vis({ filterEndring: true });
  if (nokkel === 'for') meld(verdi === 'alle' ? 'Viser alt innhold.' : `Viser bare innhold for ${UTVALG_FLERTALL[verdi]}.`);
  return ferdig;
}
/** «Detaljert visning» av og på (bryteren i Innstillinger). Siden tegnes ikke på nytt
 *  (visningen styres av html.kompakt), så fokus og rulling blir stående. */
function settDetaljert(paa) {
  tilstand.detaljert = paa;
  lagre(NOKLER.detaljert, paa ? '1' : '0');
  document.documentElement.classList.toggle('kompakt', !paa);
  tegnInnstillinger();
  meld(paa ? 'Detaljert visning er på. Forklaringene vises som tekst.' : 'Detaljert visning er av. Siden er kompakt, med ikoner.');
}
function nullstill() {
  if (kart.inst) kart.inst.settBredde(false, true); // før nøklene slettes, for kartet lagrer valget sitt
  if (kart.ov) kart.ov.settBredde(true, true); // oversikten tilbake til standard (hele bredden)
  for (const k of Object.values(NOKLER)) slett(k);
  tilstand.for = 'alle';
  tilstand.kort = 'sentrale';
  tilstand.tilgjengelig = false;
  tilstand.detaljert = true;
  document.documentElement.classList.remove('kompakt');
  document.documentElement.classList.remove('ekstra-tilgj');
  document.documentElement.classList.remove('full-bredde');
  settTema(startTema(), false);
  lukkInnstillinger(true);
  vis({ filterEndring: true });
  meld('Innstillingene er nullstilt.');
}
/* ---------- varslene: bjellen, panelet og radene (api/varsler.php) ---------- */
const varsler = { nokkel: null, tid: 0, lofte: null, liste: [] };
const varselApi = (metode = 'GET', kropp = undefined, rute = 'varsler') => innleggApi(metode, rute, kropp, 'konto');
/** Varslene til den som er innlogget. Hentes på nytt når de er over ett minutt gamle, eller når $tving er satt. */
async function hentVarsler(tving = false) {
  const n = innloggingsnokkel();
  if (!n) { varsler.liste = []; varsler.nokkel = null; tegnBjelle(); return []; }
  if (tving || varsler.nokkel !== n || Date.now() - varsler.tid > 60000) {
    const lofte = varselApi().then((d) => d.varsler);
    Object.assign(varsler, { nokkel: n, tid: Date.now(), lofte });
    const liste = await lofte.catch(() => []); // uten svar vises ingen bjelle
    if (varsler.lofte === lofte) { varsler.liste = liste; tegnBjelle(); }
  }
  return varsler.lofte;
}
const uleste = () => varsler.liste.filter((x) => !x.lest).sort((a, b) => !!b.krever - !!a.krever);
/** Bjellen vises bare når noe er ulest. */
function tegnBjelle() {
  const n = uleste().length;
  $('#varsel').hidden = !n;
  $('#varsel-teller').textContent = n > 99 ? '99+' : n;
  $('#varsel-tekst').textContent = `Varsler (${n})`;
  if (!n) lukkVarsler(false); else if (!$('#varsel-panel').hidden) tegnVarselpanel();
}
/** Varselet er lest når siden det gjelder, er åpnet: fra lenken, fra nettleservarselet eller på egen hånd. */
function lesSidensVarsler() {
  const her = decodeURIComponent(adr.naa());
  for (const x of uleste()) if (x.lenke && !x.krever && decodeURIComponent(x.lenke) === her) lesVarsel(x.id);
}
async function lesVarsel(id) {
  for (const x of varsler.liste) if (id === true || x.id === id) x.lest = !x.krever;
  tegnBjelle();
  try { await varselApi('PUT', { lest: id }); return true; } catch (f) { meld(f.message); return false; }
}
/** «Merk alle som lest». Knappen forsvinner, så fokus flyttes videre: i panelet til neste varsel eller knappen etter bjellen, på varselsiden til varslene. */
async function lesAlle(iPanelet) {
  const lagret = lesVarsel(true); // tegner bjellen med en gang
  if (iPanelet) { ($('#varsel').hidden ? innstKnapp : $('#varsel-panel a') ?? $('#varsel-knapp')).focus(); lukkBoble(); }
  const ok = await lagret;
  if (lesRute().type === 'roller') await vis({ filterEndring: true });
  if (!iPanelet && document.activeElement === document.body) ($('#r-krever-t, .r-va-dag') ?? $('#innhold h1'))?.focus();
  if (ok) meld('Varslene er merket som lest.');
}
const VARSEL_KLOSS = { profil: 'arbeid' };
const KANALER = { epost: 'E-post', nettleser: 'Nettleser' };
/** «I dag», «I går» eller datoen. */
function varselDag(tid) {
  const dag = osloDag.format(new Date(tid));
  return dag === osloDag.format(new Date()) ? 'I dag' : dag === osloDag.format(new Date(Date.now() - 86400000)) ? 'I går' : norskDato(dag);
}
/** Innholdet i raden til et varsel. dag: vis dagen også (i panelet). */
function varselRad(x, dag = false) {
  const under = x.krever ? [`Utløper ${norskDato(x.krever.utloper)}`] : [dag && varselDag(x.tid) !== 'I dag' && varselDag(x.tid), x.tid.slice(11, 16).replace(':', '.'), ...x.kanaler.map((k) => KANALER[k])];
  const lenke = x.krever ? '#/roller/min-side/varsler' : x.lenke;
  return `<span class="r-ik" aria-hidden="true">${kloss(VARSEL_KLOSS[x.ikon] || x.ikon, 'kl-lys')}</span><div>${lenke ? `<a href="${esc(lenke)}">${esc(x.tittel)}</a>` : `<strong>${esc(x.tittel)}</strong>`}
<span class="varsel-mer">${esc(x.detalj)}</span><span class="varsel-mer">${under.filter(Boolean).map(esc).join(' · ')}</span></div>${x.lest ? '' : '<span class="varsel-ulest"><span class="skjult">Ulest</span></span>'}`;
}
function tegnVarselpanel() {
  $('#varsel-panel').innerHTML = `<div class="innst-hode"><h2 id="varsel-tittel">Varsler</h2><button type="button" class="tf-lenkeknapp" data-les-alle>Merk alle som lest</button></div>
<ul class="varsel-liste">${uleste().slice(0, 5).map((x) => `<li>${varselRad(x, true)}</li>`).join('')}</ul>
<a class="varsel-alle" href="#/roller/min-side/varsler">Alle varsler</a>`;
}
function lukkVarsler(fokus = true) {
  if ($('#varsel-panel').hidden) return;
  $('#varsel-panel').hidden = true;
  $('#varsel-knapp').setAttribute('aria-expanded', 'false');
  if (fokus) { $('#varsel-knapp').focus(); lukkBoble(); }
}
function initVarsler() {
  const [knapp, panel] = [$('#varsel-knapp'), $('#varsel-panel')];
  knapp.addEventListener('click', () => {
    if (SMAL_TOPP.matches) { adr.gaa('#/roller/min-side/varsler'); return; }
    if (!panel.hidden) { lukkVarsler(); return; }
    tegnVarselpanel();
    panel.hidden = false;
    knapp.setAttribute('aria-expanded', 'true');
    panel.querySelector('a, button').focus();
  });
  $('#varsel').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); lukkVarsler(); } });
  $('#varsel').addEventListener('focusout', (e) => { if (e.relatedTarget && !e.relatedTarget.closest('#varsel')) lukkVarsler(false); });
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-les-alle]')) lesAlle(!!e.target.closest('#varsel-panel'));
    if (e.target.closest('#varsel-panel a') || !e.target.closest('#varsel') && e.target.isConnected) lukkVarsler(false);
  });
}

function initInnstillinger() {
  innstKnapp.dataset.boble = 'Innstillinger for data, visning og fargetema.';
  byggInnstillinger();
  settTema(startTema(), false);
  innstKnapp.addEventListener('click', () => (innstPanel.hidden ? apneInnstillinger() : lukkInnstillinger()));
  innstPanel.addEventListener('change', (e) => {
    const el = e.target;
    if (el.name === 'for') endreFilter(el.name, el.value);
    else if (el.name === 'tema') { settTema(el.value); meld(`Fargetema: ${temaNavn(el.value)}.`); }
    else if (el.id === 'detaljert-bryter') settDetaljert(el.checked);
    else if (el.id === 'tilgjengelig-bryter') {
      tilstand.tilgjengelig = el.checked;
      lagre(NOKLER.tilgjengelig, el.checked ? '1' : '0');
      document.documentElement.classList.toggle('ekstra-tilgj', el.checked);
      // Høy kontrast følger med. Av igjen: temaet fra før, hvis brukeren ikke har valgt et annet imens.
      if (el.checked) { lagre(NOKLER.temaFor, gjeldendeTema()); settTema('raster'); }
      else if (gjeldendeTema() === 'raster') settTema(les(NOKLER.temaFor, STANDARDTEMA));
      meld(el.checked ? 'Forklaringene vises som tekst ved ikonene, med høy kontrast.' : 'Ikonene vises uten tekst.');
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

/* ---------- fullmaktsområdene: megamenyen (skissen F6 «Megameny for områdene») ----------
 * Det er ingen venstrekolonne. Knappen «Fullmaktsområder N» står først i filterraden, foran brødsmulene (N følger
 * «Data for»). Den åpner et bredt panel rett under filterraden, over innholdet, med et slør bak, så siden ikke flytter
 * seg. Panelet åpnes bare ved klikk, Enter eller Mellomrom, aldri ved hover. Mønsteret er «disclosure navigation» i
 * WAI-ARIA APG: en knapp med aria-expanded og aria-controls, ikke role="menu". Kolonnene er gruppene fra Altinn (Allment,
 * Bransje, Særskilt og Privatperson med Innbygger og Vergemål), og «Data for» skjuler kolonnene som ikke gjelder. Til
 * høyre står en forhåndsvisning av pakkene i området som har fokus eller pekeren (ca. 150 ms forsinkelse og en trekantsone
 * mot forhåndsvisningen, så en skrå musebevegelse ikke bytter område). Tastatur: Tab og piltastene mellom områdene,
 * PageDown/PageUp mellom gruppene, bokstaver hopper til et område, → inn i pakkene, ← tilbake, Esc lukker og gir fokus
 * til knappen. Panelet lukkes også ved klikk utenfor, når fokus
 * forlater det, og ved navigasjon.
 * Under 900 px er menyen en dialog i fullskjerm (role="dialog", aria-modal, fokusfelle) med filterfelt, brikker som
 * hopper til en gruppe og et trekkspill der området folder ut pakkene. */
const MM_SMAL = window.matchMedia('(max-width: 900px)');
/** 901–1099 px: tre kolonner i panelet, og Særskilt står under Allment (den korteste kolonnen), se byggPanel(). */
const MM_TRE = window.matchMedia('(max-width: 1099px)');
const VERGEMAL = 'Vergemål';
const DODSBO = 'Digitalt dødsbo'; // ikke et fullmaktsområde i Altinn: fire roller fra domstolene, uten tilgangspakker
const mm = {
  apen: false, dialog: false, forh: null, kilde: null,
  timer: 0, fokusTimer: 0, over: null, pos: null, forrigePos: null, sistFlytt: 0,
  apneD: new Set(), inert: [], lydTimer: 0, sokTekst: '', sokTid: 0,
};
const mmKnapp = $('#mm-knapp');
const mmPanel = $('#mm-panel');
const mmLukkIkon = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round"><path d="M6 6 L18 18 M18 6 L6 18"></path></svg>';
const mmPilNed = '<svg aria-hidden="true" class="mm-d-pil" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9 L12 15 L18 9"></path></svg>';

function filterTekst() {
  return 'data for ' + GJELDER[tilstand.for].toLowerCase();
}
/** Området og pakken siden står i, for markeringen «du er her» i menyen. */
function mmGjeldende() {
  const r = lesRute();
  if (r.type === 'pakke') return { omrade: tilstand.pakkeOmrade[r.id] || null, pakke: r.id };
  if (r.type === 'omrade') return { omrade: r.id, pakke: null };
  return { omrade: null, pakke: null };
}
/** Kolonnene: én per gruppe for virksomheter (Allment, Bransje, Særskilt, som i Altinn) og én for Privatpersoner med
 *  Innbygger og Vergemål. Vergemål samles i én rad («Alle vergemålsområder») når virksomhetene også vises, så panelet
 *  får plass i høyden. Med bare Privatperson får Innbygger og Vergemål hver sin kolonne, med alle områdene. */
function mmKolonner({ samle = true } = {}) {
  const omr = tilstand.omrader;
  const grupper = (gt) => [...new Set(omr.filter((o) => o.gruppetype === gt).map((o) => o.gruppe))]
    .sort((a, b) => a.localeCompare(b, 'nb'))
    .map((g) => ({ navn: g, omrader: omr.filter((o) => o.gruppetype === gt && o.gruppe === g) }));
  const org = grupper('Organisasjon');
  const per = grupper('Person');
  const kol = org.map((g) => ({ tittel: g.navn, antall: g.omrader.length, under: [{ navn: null, omrader: g.omrader }] }));
  const dodsbo = { navn: DODSBO, omrader: [] };
  if (per.length && !org.length) {
    per.forEach((g) => kol.push({ tittel: g.navn, antall: g.omrader.length, under: [{ navn: null, omrader: g.omrader }] }));
    kol[0].under.push(dodsbo);
  } else if (per.length) {
    kol.push({ tittel: 'Privatpersoner', antall: per.reduce((n, g) => n + g.omrader.length, 0),
      under: [...per.map((g) => ({ navn: g.navn, omrader: g.omrader, samle: samle && g.navn === VERGEMAL && g.omrader.length > 1 })), dodsbo] });
  }
  return kol;
}
const mmSamleTekst = (g) => (g === VERGEMAL ? 'Alle vergemålsområder' : 'Alle områdene i ' + g);
const mmFold = (s) => String(s).toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/å/g, 'a');
/** Siden for et nivå over områdene: Privatperson, Virksomheter eller en av gruppene i Altinn. */
const nivaId = (navn) => mmFold(navn).replace(/^privatpersoner$/, 'privatperson'); // adressen har entall
const nivaLenke = (navn) => (navn === DODSBO ? '#/rolleliste?gruppe=dodsbo' : '#/omrader?gruppe=' + encodeURIComponent(nivaId(navn)));
const mmTall = (n, en, flere) => `<span class="tall">${fmt(n)}<span class="skjult"> ${n === 1 ? en : flere}</span></span>`;

/** Knappen i filterraden: antallet følger «Data for». Panelet tegnes på nytt hvis det står åpent. */
function tegnOmrader() {
  tilstand.omraderLastet = true;
  const a = $('#mm-antall');
  a.innerHTML = `${fmt(tilstand.omrader.length)}<span class="skjult"> områder</span>`;
  a.hidden = false;
  oppdaterMMKnapper();
  if (mm.apen) { if (mm.dialog) byggDialog(); else byggPanel(); }
}
/** Knappen og andre knapper som åpner menyen (snarveien på forsiden), styrer panelet på bred skjerm og dialogen på smal. */
function oppdaterMMKnapper() {
  document.querySelectorAll('#mm-knapp, [data-apne-omrader]').forEach((k) => {
    k.setAttribute('aria-controls', MM_SMAL.matches ? 'mm-dialog' : 'mm-panel');
    k.setAttribute('aria-expanded', String(mm.apen));
    if (MM_SMAL.matches) k.setAttribute('aria-haspopup', 'dialog'); else k.removeAttribute('aria-haspopup');
  });
}

/* --- bred skjerm: panelet --- */
function mmForhNokkel(omradeId) {
  const o = tilstand.omrader.find((x) => x.id === omradeId);
  if (!o) return null;
  return o.gruppetype === 'Person' && o.gruppe === VERGEMAL && $('#mm-panel [data-samle]') ? 'samle:' + VERGEMAL : o.id;
}
function byggPanel() {
  const g = mmGjeldende();
  const kol = mmKolonner();
  // Med tre kolonner står Særskilt (kolonne 3) under Allment. Rekkefølgen i HTML blir da Allment, Særskilt, Bransje,
  // Privatperson, så tastaturet og skjermleseren følger den synlige rekkefølgen (ned i kolonnen, så til høyre).
  const tre = kol.length >= 4 && MM_TRE.matches;
  if (tre) kol.splice(1, 0, kol.splice(2, 1)[0]);
  const vergemalHer = g.omrade && (tilstand.omrader.find((o) => o.id === g.omrade) || {}).gruppe === VERGEMAL;
  const rad = (o) => {
    const her = o.id === g.omrade;
    return `<li><a class="mm-omr${her ? ' mm-her' : ''}" href="${lenke('omrade', o.id)}" data-omrade="${esc(o.id)}"${her ? ' aria-current="location"' : ''}><span class="navn">${esc(o.navn)}${her ? '<span class="skjult"> (du er her)</span>' : ''}</span>${mmTall(o.pakker.length, 'pakke', 'pakker')}</a></li>`;
  };
  const kolonner = kol.map((k, i) => {
    const deler = k.under.map((u) => {
      const tittel = u.navn ? `<h3 class="mm-under"><a href="${nivaLenke(u.navn)}">${esc(u.navn)}</a></h3>` : '';
      if (u.samle) {
        const her = vergemalHer && u.navn === VERGEMAL;
        return `${tittel}<ul class="mm-liste"><li><button type="button" class="mm-omr mm-samle${her ? ' mm-her' : ''}" data-samle="${esc(u.navn)}" aria-controls="mm-forh"${her ? ' aria-current="location"' : ''}><span class="navn">${esc(mmSamleTekst(u.navn))}${her ? '<span class="skjult"> (du er her)</span>' : ''}</span>${mmTall(u.omrader.length, 'område', 'områder')}</button></li></ul>`;
      }
      return u.omrader.length ? `${tittel}<ul class="mm-liste">${u.omrader.map(rad).join('')}</ul>` : tittel;
    }).join('');
    return `<div class="mm-kol" role="group" aria-labelledby="mm-g-${i}" data-gruppe="${esc(k.tittel)}"><h2 class="mm-gtittel" id="mm-g-${i}"><a href="${nivaLenke(k.tittel)}"><span>${esc(k.tittel)}</span></a>${mmTall(k.antall, 'område', 'områder')}</h2>${deler}</div>`;
  }).join('');
  const nPakker = tilstand.omrader.reduce((n, o) => n + o.pakker.length, 0);
  const tom = tilstand.omrader.length ? '' : (tilstand.omraderLastet
    ? `<p class="tomt mm-tom">Ingen fullmaktsområder passer med innstillingene. ${esc(tipsFiltre())}</p>`
    : '<p class="henter mm-tom" role="status">Henter fullmaktsområder …</p>');
  mmPanel.className = 'mm-panel' + (kol.length >= 4 ? ' mm-fire' : '') + (tre ? ' mm-tre' : '');
  mmPanel.innerHTML = `<div class="mm-hoved"><div class="mm-kolonner" style="--mm-kol:${kol.length || 1}">${kolonner}${tom}</div>
<div class="mm-forh" id="mm-forh"></div></div>
<div class="mm-fot"><p class="mm-hint"><span aria-hidden="true"><kbd>↑</kbd><kbd>↓</kbd></span><span class="skjult">Piltastene opp og ned</span> flytter · <kbd>A–Å</kbd> hopper · <span aria-hidden="true"><kbd>→</kbd></span><span class="skjult">høyre pil</span> til pakkene · <kbd>Esc</kbd> lukker</p>
<p class="mm-sum">${tilstand.omraderLastet ? `${pl(tilstand.omrader.length, 'område', 'områder')} · ${pl(nPakker, 'pakke', 'pakker')} (${esc(filterTekst())}) · ` : ''}<a href="#/datakart">Se alle i Figurer</a></p></div>`;
  // Uten gjeldende område (forsiden, søk) viser forhåndsvisningen en kort veiledning, og ingen rad ser valgt ut.
  if (!mm.forh || !forhFinnes(mm.forh)) mm.forh = (g.omrade && mmForhNokkel(g.omrade)) || null;
  tegnForh(mm.forh, true);
}
function forhFinnes(n) {
  if (n.startsWith('samle:')) return !!mmPanel.querySelector(`[data-samle="${CSS.escape(n.slice(6))}"]`);
  return tilstand.omrader.some((o) => o.id === n);
}
/** Forhåndsvisningen: pakkene i området (antall tjenester, lenke til pakken) og «Åpne området →», eller områdene i en
 *  samlet gruppe (Vergemål). Live-regionen (høflig) leser bare navnet og tallene, ikke hele listen. */
function tegnForh(nokkel, tvang = false) {
  const f = $('#mm-forh');
  if (!f) return;
  if (!tvang && f.dataset.nokkel === (nokkel || '')) return;
  const g = mmGjeldende();
  let tittel, under, liste, apne = '';
  if (!nokkel) {
    // Veiledningen: ingen område er valgt ennå. Tallene står i bunnlinjen, så her står bare hva brukeren kan gjøre.
    tittel = tilstand.omrader.length ? 'Velg et område' : '';
    under = tilstand.omrader.length ? 'Pek på et område, eller gå til det med Tab eller piltastene, for å se pakkene i det her.' : '';
    liste = '';
  } else if (nokkel.startsWith('samle:')) {
    const gr = nokkel.slice(6);
    const omr = tilstand.omrader.filter((o) => o.gruppetype === 'Person' && o.gruppe === gr);
    tittel = gr;
    under = `${pl(omr.length, 'område', 'områder')} · ${pl(omr.reduce((n, o) => n + o.pakker.length, 0), 'pakke', 'pakker')}`;
    apne = `<a class="mm-apne" href="${nivaLenke(gr)}"><span>Åpne samlingen <span aria-hidden="true">→</span></span></a>`;
    liste = omr.map((o) => {
      const her = o.id === g.omrade;
      return `<li><a class="mm-pakke${her ? ' mm-her' : ''}" href="${lenke('omrade', o.id)}"${her ? ' aria-current="location"' : ''}><span class="prikk" aria-hidden="true"></span><span class="navn">${esc(o.navn)}${her ? '<span class="skjult"> (du er her)</span>' : ''}</span>${mmTall(o.pakker.length, 'pakke', 'pakker')}</a></li>`;
    }).join('');
  } else {
    const o = tilstand.omrader.find((x) => x.id === nokkel);
    if (!o) { mm.forh = null; tegnForh(null, true); return; }
    const nTj = o.pakker.reduce((n, p) => n + p.antallTjenester, 0);
    tittel = o.navn;
    under = `${pl(o.pakker.length, 'pakke', 'pakker')} · ${pl(nTj, 'tjeneste', 'tjenester')}`;
    apne = `<a class="mm-apne" href="${lenke('omrade', o.id)}"><span>Åpne området<span class="skjult"> ${esc(o.navn)}</span> <span aria-hidden="true">→</span></span></a>`;
    liste = o.pakker.map((p) => {
      const her = p.id === g.pakke;
      return `<li><a class="mm-pakke${p.antallTjenester ? '' : ' tom'}${her ? ' mm-her' : ''}" href="${lenke('pakke', p.id)}"${her ? ' aria-current="page"' : ''}>${radIkon('pakke', true)}<span class="navn">${esc(p.navn)}</span>${mmTall(p.antallTjenester, 'tjeneste', 'tjenester')}</a></li>`;
    }).join('');
  }
  const forste = !('nokkel' in f.dataset);
  f.dataset.nokkel = nokkel || '';
  // Live-regionen står fast i forhåndsvisningen; bare teksten byttes, så endringen blir lest opp. Første gang panelet
  // åpnes, er den tom (ingen opplesning før brukeren flytter seg).
  if (!f.querySelector('.mm-f-status')) {
    f.innerHTML = '<p class="skjult mm-f-status" aria-live="polite" aria-atomic="true"></p><h2 class="mm-f-tittel" id="mm-f-tittel"></h2><p class="mm-f-linje"></p><ul class="mm-pakker" aria-labelledby="mm-f-tittel"></ul>';
  }
  f.querySelector('.mm-f-tittel').textContent = tittel;
  f.querySelector('.mm-f-linje').innerHTML = `<span class="mm-f-under">${nokkel ? tallmerker(under) : esc(under)}</span>${apne ? ' ' + apne : ''}`;
  f.querySelector('.mm-pakker').innerHTML = liste;
  f.classList.toggle('mm-f-intro', !nokkel);
  // Opplesningen venter til brukeren har stoppet (ca. 0,7 s uten nytt område), så rask piling ikke gir en strøm av
  // opplesninger. Navnet og antall pakker står allerede i lenken som har fokus.
  clearTimeout(mm.lydTimer);
  const st = f.querySelector('.mm-f-status');
  if (!forste && nokkel) mm.lydTimer = setTimeout(() => { if (st.isConnected) st.textContent = `Forhåndsvisning: ${tittel}, ${under.replace(' · ', ', ')}.`; }, 700);
  mm.forh = nokkel;
  mmPanel.querySelectorAll('.mm-omr').forEach((el) => el.classList.toggle('mm-vist', nokkelFor(el) === nokkel));
}
const nokkelFor = (el) => (el.dataset.samle ? 'samle:' + el.dataset.samle : el.dataset.omrade);
/** Trekantsonen (Amazon-mønsteret): beveger pekeren seg mot forhåndsvisningen, byttes ikke området underveis. */
function motForh() {
  const f = $('#mm-forh');
  if (!f || !mm.pos || !mm.forrigePos) return false;
  const r = f.getBoundingClientRect();
  if (mm.pos.x >= r.left) return false;
  const a = mm.forrigePos, b = { x: r.left, y: r.top - 24 }, c = { x: r.left, y: r.bottom + 24 }, p = mm.pos;
  const s = (p1, p2, p3) => (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
  const d1 = s(p, a, b), d2 = s(p, b, c), d3 = s(p, c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}
function planleggForh(el) {
  clearTimeout(mm.timer);
  const sjekk = () => {
    if (!mm.apen || mm.over !== el || !el.isConnected) return;
    // Står fokus i forhåndsvisningen, byttes den ikke av pekeren (fokus ville da forsvinne).
    if ($('#mm-forh') && $('#mm-forh').contains(document.activeElement)) return;
    if (motForh() && Date.now() - mm.sistFlytt < 120) { mm.timer = setTimeout(sjekk, 100); return; }
    tegnForh(nokkelFor(el));
  };
  mm.timer = setTimeout(sjekk, 150);
}
function lukkPanelVedFokusUt(e) {
  const til = e.relatedTarget;
  if (mm.apen && !mm.dialog && til && !til.closest('#omradevelger') && !til.closest('[data-apne-omrader]')) lukkMM(false);
}
function plasserPanel() {
  if (!mm.apen || mm.dialog) return;
  const linje = $('.filterlinje');
  let r = linje.getBoundingClientRect();
  // Står filterraden utenfor vinduet (åpnet fra snarveien lenger ned på forsiden), eller er det lite plass under den
  // (lavt vindu, zoom), rulles filterraden opp mot toppen først, så panelet får mest mulig av høyden.
  if (r.bottom < 0 || r.bottom > innerHeight * 0.6 || innerHeight - r.bottom - 24 < 360) {
    window.scrollTo({ top: Math.max(0, scrollY + r.top - 8), behavior: 'instant' });
    r = linje.getBoundingClientRect();
  }
  // Panelet er aldri høyere enn vinduet under filterraden; innholdet ruller inne i panelet.
  const topp = r.bottom + 8;
  mmPanel.style.maxHeight = Math.max(120, Math.floor(innerHeight - topp - 12)) + 'px';
  const slor = $('#mm-slor');
  const y = r.bottom + scrollY;
  slor.style.top = y + 'px';
  slor.style.height = Math.max(0, document.documentElement.scrollHeight - y) + 'px';
}

/* --- smal skjerm: dialogen i fullskjerm --- */
function byggDialog() {
  const d = $('#mm-dialog');
  const g = mmGjeldende();
  const kol = mmKolonner({ samle: false });
  let n = 0;
  const omrRad = (o) => {
    const i = n++;
    const her = o.id === g.omrade;
    const apen = mm.apneD.has(o.id);
    const sok = mmFold([o.navn, ...o.pakker.map((p) => p.navn)].join(' '));
    const pakker = o.pakker.map((p) => {
      const ph = p.id === g.pakke;
      return `<li data-sok="${esc(mmFold(p.navn))}"><a class="mm-d-pakke${p.antallTjenester ? '' : ' tom'}${ph ? ' mm-her' : ''}" href="${lenke('pakke', p.id)}"${ph ? ' aria-current="page"' : ''}>${radIkon('pakke', true)}<span class="navn">${esc(p.navn)}</span>${mmTall(p.antallTjenester, 'tjeneste', 'tjenester')}</a></li>`;
    }).join('');
    return `<li class="mm-d-omr" data-omrade="${esc(o.id)}" data-navn="${esc(mmFold(o.navn))}" data-sok="${esc(sok)}">
<button type="button" class="mm-d-knapp${her ? ' mm-her' : ''}" aria-expanded="${apen}" aria-controls="mm-dp-${i}"${her ? ' aria-current="location"' : ''}><span class="navn">${esc(o.navn)}${her ? '<span class="skjult"> (du er her)</span>' : ''}</span>${mmTall(o.pakker.length, 'pakke', 'pakker')}${mmPilNed}</button>
<ul class="mm-d-pakker" id="mm-dp-${i}"${apen ? '' : ' hidden'}><li class="mm-d-apne-rad"><a class="mm-d-pakke mm-d-apne" href="${lenke('omrade', o.id)}"><span class="navn">Åpne området<span class="skjult"> ${esc(o.navn)}</span> <span aria-hidden="true">→</span></span></a></li>${pakker}</ul></li>`;
  };
  const grupper = kol.map((k, i) => `<section class="mm-d-gruppe" id="mm-dg-${i}" aria-labelledby="mm-dgt-${i}"><h3 class="mm-d-gtittel" id="mm-dgt-${i}" tabindex="-1"><a href="${nivaLenke(k.tittel)}"><span>${esc(k.tittel)}</span></a>${mmTall(k.antall, 'område', 'områder')}</h3>
${k.under.map((u) => `<div class="mm-d-under">${u.navn ? `<h4 class="mm-under"><a href="${nivaLenke(u.navn)}">${esc(u.navn)}</a></h4>` : ''}${u.omrader.length ? `<ul class="mm-d-liste">${u.omrader.map(omrRad).join('')}</ul>` : ''}</div>`).join('')}</section>`).join('');
  const antall = tilstand.omrader.length;
  d.innerHTML = `<div class="mm-d-hode"><h2 class="mm-d-tittel" id="mm-d-tittel" tabindex="-1">Fullmaktsområder</h2><button type="button" class="knapp sekundar mm-lukk" data-mm-lukk>${mmLukkIkon}Lukk</button></div>
<div class="mm-d-verktoy"><div class="mm-d-sok"><label class="skjult" for="mm-filter">Filtrer fullmaktsområdene og pakkene</label><svg aria-hidden="true" class="sok-ikon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"></circle><path d="M16 16 L20.5 20.5"></path></svg><input id="mm-filter" class="felt" type="search" autocomplete="off" spellcheck="false" placeholder="Filtrer ${fmt(antall)} områder"></div>
${kol.length > 1 ? `<div class="mm-brikker" role="group" aria-label="Hopp til gruppe">${kol.map((k, i) => `<button type="button" class="mm-brikke" data-hopp="mm-dg-${i}">${esc(k.tittel)}</button>`).join('')}</div>` : ''}</div>
<div class="mm-d-rull" id="mm-d-rull">${grupper || `<p class="tomt mm-tom">Ingen fullmaktsområder passer med innstillingene. ${esc(tipsFiltre())}</p>`}<p class="mm-d-tom" id="mm-d-tom" hidden></p></div>
<p class="skjult" role="status" id="mm-d-status"></p>`;
  if (!d.hidden) markerBrikke();
}
function filtrerDialog(q) {
  const d = $('#mm-dialog');
  const f = mmFold(q.trim());
  let n = 0;
  d.querySelectorAll('.mm-d-omr').forEach((li) => {
    const iNavn = !f || li.dataset.navn.includes(f);
    const iPakke = !!f && !iNavn && li.dataset.sok.includes(f);
    li.hidden = !(iNavn || iPakke);
    if (!li.hidden) n++;
    const knapp = li.querySelector('.mm-d-knapp'), liste = li.querySelector('.mm-d-pakker');
    // Treff bare i en pakke: området foldes ut og viser bare de pakkene som passer.
    const apen = iPakke || mm.apneD.has(li.dataset.omrade);
    knapp.setAttribute('aria-expanded', String(apen));
    liste.hidden = !apen;
    liste.querySelectorAll('li[data-sok]').forEach((p) => { p.hidden = iPakke && !p.dataset.sok.includes(f); });
  });
  d.querySelectorAll('.mm-d-under').forEach((u) => { u.hidden = !u.querySelector('.mm-d-omr:not([hidden])'); });
  d.querySelectorAll('.mm-d-gruppe').forEach((s) => { s.hidden = !s.querySelector('.mm-d-omr:not([hidden])'); });
  const tom = $('#mm-d-tom');
  tom.hidden = n > 0;
  tom.textContent = n ? '' : `Ingen områder eller pakker passer med «${q.trim()}».`;
  $('#mm-d-status').textContent = f ? (n ? `${pl(n, 'område', 'områder')} passer.` : 'Ingen treff.') : '';
  markerBrikke();
}
/** Brikken for gruppen øverst i listen er markert (bare som utseende; brikkene er hoppknapper, ikke faner). */
function markerBrikke() {
  const rull = $('#mm-d-rull');
  if (!rull) return;
  // Ved lav høyde (zoom) ruller hele dialogen, ikke bare listen: da gjelder dialogens øvre kant.
  const topp = Math.max(rull.getBoundingClientRect().top, $('#mm-dialog').getBoundingClientRect().top) + 8;
  let aktiv = null;
  rull.querySelectorAll('.mm-d-gruppe:not([hidden])').forEach((s) => { if (!aktiv || s.getBoundingClientRect().top <= topp) aktiv = s.id; });
  document.querySelectorAll('#mm-dialog .mm-brikke').forEach((b) => b.classList.toggle('aktiv', b.dataset.hopp === aktiv));
}
function fokuserbare(el) {
  return [...el.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), [tabindex="0"]')].filter((e) => e.getClientRects().length && !e.closest('[hidden]'));
}

/* --- åpne og lukke --- */
function apneMM(kilde = mmKnapp) {
  if (mm.apen) return;
  if (!innstPanel.hidden) lukkInnstillinger(false);
  lukkSok();
  mm.apen = true;
  mm.kilde = kilde;
  mm.dialog = MM_SMAL.matches;
  const g = mmGjeldende();
  if (mm.dialog) {
    const d = $('#mm-dialog');
    if (g.omrade) mm.apneD.add(g.omrade);
    byggDialog();
    d.hidden = false;
    // Resten av siden er inaktiv (inert) og ruller ikke mens dialogen er åpen.
    mm.inert = [...document.body.children].filter((el) => el !== d && !el.inert && !['SCRIPT', 'STYLE'].includes(el.tagName));
    mm.inert.forEach((el) => { el.inert = true; });
    document.documentElement.classList.add('mm-laas');
    const her = d.querySelector('.mm-d-knapp.mm-her');
    if (her) her.scrollIntoView({ block: 'center' });
    markerBrikke();
    $('#mm-d-tittel').focus({ preventScroll: true });
  } else {
    mm.forh = null;
    byggPanel();
    mmPanel.hidden = false;
    $('#mm-slor').hidden = false;
    document.body.classList.add('mm-apen');
    plasserPanel();
    // Som i disclosure-mønsteret blir fokus stående på knappen; Tab eller pil ned går inn i panelet. Er menyen åpnet
    // fra en annen knapp (snarveien på forsiden, som står etter panelet i tabulatorrekkefølgen), flyttes fokus inn i
    // panelet, til området du står i eller det første.
    if (kilde !== mmKnapp) mmFokusInn();
  }
  oppdaterMMKnapper();
}
function mmFokusInn() {
  const start = mmPanel.querySelector('.mm-omr.mm-her') || mmPanel.querySelector('.mm-omr');
  if (start) start.focus({ preventScroll: true });
}
function lukkMM(fokus = false) {
  if (!mm.apen) return;
  mm.apen = false;
  clearTimeout(mm.timer);
  clearTimeout(mm.fokusTimer);
  const kilde = mm.kilde;
  if (mm.dialog) {
    const d = $('#mm-dialog');
    d.hidden = true;
    d.innerHTML = '';
    mm.inert.forEach((el) => { el.inert = false; });
    mm.inert = [];
    document.documentElement.classList.remove('mm-laas');
  } else {
    mmPanel.hidden = true;
    mmPanel.innerHTML = '';
    $('#mm-slor').hidden = true;
    document.body.classList.remove('mm-apen');
  }
  mm.kilde = null;
  oppdaterMMKnapper();
  if (fokus) ((kilde && kilde.isConnected && kilde.checkVisibility()) ? kilde : mmKnapp).focus();
}

function initOmrader() {
  document.body.append(h('div', { class: 'mm-slor', id: 'mm-slor', hidden: true, 'aria-hidden': 'true' }));
  document.body.append(h('div', { class: 'mm-dialog', id: 'mm-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'mm-d-tittel', hidden: true }));
  oppdaterMMKnapper();
  mmKnapp.addEventListener('click', () => (mm.apen ? lukkMM(true) : apneMM(mmKnapp)));
  mmKnapp.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && mm.apen) { e.preventDefault(); lukkMM(true); }
    else if (e.key === 'ArrowDown' && mm.apen && !mm.dialog) { e.preventDefault(); mmFokusInn(); }
  });
  // Andre knapper som åpner menyen (snarveien «Fullmaktsområder» på forsiden).
  document.addEventListener('click', (e) => {
    const k = e.target.closest('[data-apne-omrader]');
    if (k) { if (mm.apen) lukkMM(true); else apneMM(k); return; }
    if (!mm.apen) return;
    if (e.target.closest('#omradevelger') || e.target.closest('#mm-dialog')) return;
    lukkMM(false);
  });
  MM_SMAL.addEventListener('change', () => { if (mm.apen) lukkMM(false); oppdaterMMKnapper(); });
  // Over eller under 1 100 px: panelet tegnes på nytt med fire eller tre kolonner, og fokus blir på samme område.
  MM_TRE.addEventListener('change', () => {
    if (!mm.apen || mm.dialog) return;
    const a = document.activeElement, n = a && mmPanel.contains(a) && a.matches('.mm-omr') ? nokkelFor(a) : null;
    byggPanel();
    if (n) { const ny = [...mmPanel.querySelectorAll('.mm-omr')].find((x) => nokkelFor(x) === n); if (ny) ny.focus({ preventScroll: true }); }
  });
  window.addEventListener('resize', plasserPanel);

  // Panelet (bred skjerm): pekeren og fokus styrer forhåndsvisningen.
  mmPanel.addEventListener('pointermove', (e) => {
    const p = { x: e.clientX, y: e.clientY };
    if (!mm.pos || Math.abs(p.x - mm.pos.x) + Math.abs(p.y - mm.pos.y) > 2) { mm.forrigePos = mm.pos; mm.pos = p; mm.sistFlytt = Date.now(); }
  });
  mmPanel.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const el = e.target.closest('.mm-omr');
    if (el && el !== mm.over) { mm.over = el; planleggForh(el); }
    else if (!el && e.target.closest('.mm-forh')) { mm.over = null; clearTimeout(mm.timer); }
  });
  mmPanel.addEventListener('pointerleave', () => { mm.over = null; clearTimeout(mm.timer); });
  mmPanel.addEventListener('focusin', (e) => {
    const el = e.target.closest('.mm-omr');
    if (!el) return;
    clearTimeout(mm.fokusTimer);
    mm.fokusTimer = setTimeout(() => { if (mm.apen && document.activeElement === el) tegnForh(nokkelFor(el)); }, 150);
  });
  mmPanel.addEventListener('focusout', lukkPanelVedFokusUt);
  mmKnapp.addEventListener('focusout', lukkPanelVedFokusUt);
  mmPanel.addEventListener('click', (e) => {
    const s = e.target.closest('[data-samle]');
    if (s) {
      clearTimeout(mm.timer);
      tegnForh(nokkelFor(s));
      // Med tastaturet (Enter/Mellomrom, e.detail === 0) går fokus til det første området i listen. Med musen blir fokus
      // stående, så pekeren fortsatt styrer forhåndsvisningen.
      if (e.detail === 0) { const forste = $('#mm-forh .mm-pakke'); if (forste) forste.focus(); }
      return;
    }
    const a = e.target.closest('a[href]');
    // Lenken går til siden som allerede vises: ingen navigasjon, så panelet lukkes her og fokus går tilbake til knappen.
    if (a && adr.lagret(a) === adr.naa()) { e.preventDefault(); lukkMM(true); }
  });
  mmPanel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); lukkMM(true); return; }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const omr = [...mmPanel.querySelectorAll('.mm-omr')];
    const i = omr.indexOf(document.activeElement);
    const forh = $('#mm-forh');
    const flytt = (liste, j) => { if (liste.length) { e.preventDefault(); liste[(j + liste.length) % liste.length].focus(); } };
    if (i >= 0) {
      const gruppe = (el) => el.closest('.mm-kol');
      if (e.key === 'ArrowDown') flytt(omr, i + 1);
      else if (e.key === 'ArrowUp') flytt(omr, i - 1);
      else if (e.key === 'Home') flytt(omr, 0);
      else if (e.key === 'End') flytt(omr, omr.length - 1);
      else if (e.key === 'PageDown' || e.key === 'PageUp') {
        // Første område i neste eller forrige gruppe (kolonne).
        const forste = omr.filter((x, j) => j === 0 || gruppe(omr[j - 1]) !== gruppe(x));
        const g0 = forste.findIndex((x) => gruppe(x) === gruppe(omr[i]));
        flytt(forste, g0 + (e.key === 'PageDown' ? 1 : -1));
      } else if (e.key.length === 1 && /\S/.test(e.key)) {
        // Bokstavsøk: hopper til neste område som begynner med bokstavene som er skrevet (innen 0,7 s).
        const naa = Date.now();
        mm.sokTekst = (naa - mm.sokTid < 700 ? mm.sokTekst : '') + e.key.toLowerCase();
        mm.sokTid = naa;
        const navn = (x) => x.querySelector('.navn').textContent.trim().toLowerCase();
        // Samme bokstav flere ganger blar gjennom områdene som begynner på den (som i lister og trær).
        const lik = [...mm.sokTekst].every((c) => c === mm.sokTekst[0]);
        const sok = lik ? mm.sokTekst[0] : mm.sokTekst;
        const start = sok.length > 1 ? i : i + 1;
        const rekke = [...omr.slice(start), ...omr.slice(0, start)];
        const treff = rekke.find((x) => navn(x).startsWith(sok));
        if (treff) { e.preventDefault(); treff.focus(); }
      }
      else if (e.key === 'ArrowRight') {
        clearTimeout(mm.fokusTimer);
        tegnForh(nokkelFor(omr[i]));
        const mal = forh.querySelector('.mm-pakke') || forh.querySelector('.mm-apne');
        if (mal) { e.preventDefault(); mal.focus(); }
      }
    } else if (document.activeElement.closest('.mm-gtittel, .mm-under')) {
      // Overskriftene er lenker til nivået. Pil ned og opp går til området etter og før.
      const etter = omr.findIndex((x) => document.activeElement.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (e.key === 'ArrowDown') flytt(omr, etter);
      else if (e.key === 'ArrowUp') flytt(omr, etter - 1);
    } else if (forh && forh.contains(document.activeElement)) {
      const lenker = fokuserbare(forh);
      const j = lenker.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') flytt(lenker, j + 1);
      else if (e.key === 'ArrowUp') flytt(lenker, j - 1);
      else if (e.key === 'Home') flytt(lenker, 0);
      else if (e.key === 'End') flytt(lenker, lenker.length - 1);
      else if (e.key === 'ArrowLeft') {
        const til = omr.find((x) => nokkelFor(x) === mm.forh);
        if (til) { e.preventDefault(); til.focus(); }
      }
    }
  });

  // Dialogen (smal skjerm).
  const d = $('#mm-dialog');
  d.addEventListener('click', (e) => {
    if (e.target.closest('[data-mm-lukk]')) { lukkMM(true); return; }
    const k = e.target.closest('.mm-d-knapp');
    if (k) {
      const li = k.closest('.mm-d-omr'), apen = k.getAttribute('aria-expanded') !== 'true';
      k.setAttribute('aria-expanded', String(apen));
      li.querySelector('.mm-d-pakker').hidden = !apen;
      if (apen) mm.apneD.add(li.dataset.omrade); else mm.apneD.delete(li.dataset.omrade);
      return;
    }
    const b = e.target.closest('[data-hopp]');
    if (b) {
      const s = document.getElementById(b.dataset.hopp);
      if (s && !s.hidden) { s.scrollIntoView({ block: 'start' }); s.querySelector('.mm-d-gtittel').focus({ preventScroll: true }); markerBrikke(); }
      return;
    }
    const a = e.target.closest('a[href]');
    if (a && adr.lagret(a) === adr.naa()) { e.preventDefault(); lukkMM(true); }
  });
  d.addEventListener('input', (e) => { if (e.target.id === 'mm-filter') filtrerDialog(e.target.value); });
  d.addEventListener('scroll', markerBrikke, true);
  d.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      // Esc i et filterfelt med tekst tømmer feltet først (som ellers i søkefelt).
      if (e.target.id === 'mm-filter' && e.target.value) { e.preventDefault(); e.target.value = ''; filtrerDialog(''); return; }
      e.preventDefault();
      lukkMM(true);
      return;
    }
    if (e.key !== 'Tab') return;
    // Fokusfelle: Tab og Shift+Tab går rundt inne i dialogen.
    const f = fokuserbare(d);
    if (!f.length) return;
    const forste = f[0], siste = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === forste || document.activeElement === $('#mm-d-tittel'))) { e.preventDefault(); siste.focus(); }
    else if (!e.shiftKey && document.activeElement === siste) { e.preventDefault(); forste.focus(); }
  });
}

/* ---------- brødsmuler ---------- */
function tegnSmuler(sti) {
  // Alle stier begynner med forsiden, så hjemikonet står på samme sted på hver side.
  const smuler = !sti.length || sti[0].tekst === 'Oversikt' ? sti : [{ tekst: 'Oversikt', href: '#/' }, ...sti];
  const deler = smuler.map((s, i) => {
    const sep = i > 0 ? `<span aria-hidden="true">${ikon.pil}</span>` : '';
    // Forsiden («Oversikt») er et hjemikon; teksten står igjen for skjermlesere.
    const hjem = i === 0 && s.tekst === 'Oversikt';
    const tekst = hjem ? `${kloss('hjem', 'kl-lys')}<span class="skjult">${esc(s.tekst)}</span>` : s.no ? `<span lang="no">${esc(s.tekst)}</span>` : esc(s.tekst);
    const kl = hjem ? ' class="smule-hjem" title="Oversikt"' : '';
    let inn;
    if (i === smuler.length - 1) inn = `<span${kl} aria-current="page">${tekst}</span>`;
    else if (s.href) inn = `<a${kl} href="${s.href}">${tekst}</a>`;
    else inn = `<span>${esc(s.tekst)}</span>`;
    // Smal skjerm: nivåene mellom forsiden og siden er samlet i «…» (app.css), som viser hele stien når du trykker.
    const midt = i > 0 && i < smuler.length - 1;
    const mer = hjem && smuler.length > 2 ? `<span class="smule-mer"><span aria-hidden="true">${ikon.pil}</span><button type="button" aria-label="Vis hele stien">…</button></span>` : '';
    return `<li${midt ? ' class="smule-midt"' : ''}>${sep}${inn}${mer}</li>`;
  });
  $('#smuler').innerHTML = `<ol>${deler.join('')}</ol>`;
  $('#smuler').classList.remove('hele');
  $('#smuler .smule-mer button')?.addEventListener('click', () => {
    $('#smuler').classList.add('hele');
    ($('#smuler .smule-midt a') || $('#smuler .smule-hjem')).focus();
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
/** Etikettlinjen over sidetittelen: leddene med ikonet sitt foran, skilt med «·». Ikonene er pynt (aria-hidden): teksten
 *  sier det samme. deler: [[nøkkel i IK_KLOSS eller null, tekst, lenke (valgfri)], …]. */
const etikettIkon = (k) => (k ? `<span class="et-ik" aria-hidden="true">${typeKloss(k)}</span>` : '');
const etikettLedd = (deler) => deler.map(([k, tekst, href]) => `<span class="et-ledd">${etikettIkon(k)}${href ? `<a href="${href}">${esc(tekst)}</a>` : `<span>${esc(tekst)}</span>`}</span>`).join(' · ');
const etikettLinje = (...deler) => `<p class="etikett"><span>${etikettLedd(deler)}</span></p>`;
/** Leddene for gruppen (Virksomhet eller Privatperson) og for valget i «Data for». */
const gruppeLedd = (gt) => [gt === 'Person' ? 'person' : 'virksomhet', gruppeNavn(gt)];
const filterLedd = () => [tilstand.for, filterTekst()];
/** Antall i en overskrift som hvite merker med kant, ett per ledd («8 tjenester · 21 tilganger» gir to). */
const tallmerker = (tekst) => String(tekst).split(' · ').map((x) => `<span class="tallmerke">${esc(x)}</span>`).join('<span class="skjult"> · </span>');
/** Felter som er skjult bak «Flere opplysninger (N)» i kompakt visning og alltid synlige i detaljert visning. */
const flereOpplysninger = (id, antall, innhold) => `<button type="button" class="k-mer flere-knapp" aria-expanded="false" aria-controls="${id}">Flere opplysninger (${antall})${ikon.apne}</button>
<div class="flere-innhold" id="${id}">${innhold}</div>`;
function fakta(liste) {
  return `<dl class="fakta">${liste.map(([v, l, tekst, href]) => {
    const verdi = tekst ? esc(v) : fmt(v);
    return `<div><dt>${esc(l)}</dt><dd${tekst ? ' class="tekst"' : ''}>${href ? `<a class="fakta-lenke" href="${href}">${verdi}</a>` : verdi}</dd></div>`;
  }).join('')}</dl>`;
}
/** «E»: merket på tjenester som kan delegeres enkeltvis (enkelttilganger). Står etter navnet i oversikter over tjenester og
 *  foran navnet i lister over tilganger. Egen farge (--ok) med grå ramme. Merket har
 *  forklaringsboble. I en lenke er det ikke fokuserbart: fokus på raden gir boblen. fokus: utenfor lenker og knapper. */
const ENK_TEKST = 'Enkelttilgang: kan delegeres som enkelttilgang.';
const enkMerke = (x, { fokus = false } = {}) => (x ? `<span class="enk-fest">\u00a0<span class="enk-ikon" role="img" aria-label="${ENK_TEKST}" data-boble="${ENK_TEKST}"${fokus ? ' tabindex="0"' : ''}>${GIS_IKON.enkelt}</span></span>` : '');
/** Ikonet foran en listerad viser hva raden er: eske = tilgangspakke, dokument = tjeneste, «E» = enkelttilgang. Stort når
 *  raden har flere linjer. type kan også være hvordan en rolle gis (GIS_IKON). */
function radIkon(type, liten = false) {
  const kl = `rad-ik${liten ? ' liten' : ''}`;
  if (type === 'enkelt') return `<span class="${kl} rad-ik-e" role="img" aria-label="${ENK_TEKST}" data-boble="${ENK_TEKST}">${typeKloss(type)}</span>`;
  if (GIS_FORKLARING[type]) return `<span class="${kl}" role="img" aria-label="${GIS_FORKLARING[type]}" data-boble="${GIS_FORKLARING[type]}">${typeKloss(type)}</span>`;
  return `<span class="${kl}" aria-hidden="true">${typeKloss(type)}</span>`;
}
/** Innholdet i en listerad: ikonet i egen kolonne, teksten og det til høyre i den andre. */
const radInn = (type, innhold, liten = false) => `${radIkon(type, liten)}<span class="rad-hoved">${innhold}</span>`;
/** Som radInn, men uten ikon når typen er ukjent (null), f.eks. en rolle som ikke er av en av typene med ikon. */
const medRadIkon = (type, innhold, liten = false) => (TYPE_IKON[type] || GIS_IKON[type] ? radInn(type, innhold, liten) : innhold);
/** Ikonet for et søketreff: rollene etter hva de er (API-et gir gruppen), ellers etter typen. */
const treffType = (t) => (t.type === 'rolle' ? rolleType(t) : t.type === 'samling' ? (t.navn === DODSBO ? 'er' : 'omrade') : t.type);
/** Navnet på en tjeneste (med «E» etter når den kan gis enkeltvis) og tjenesteeieren under. */
/** Tittelen på en tjeneste. Mangler den på språket, står den på bokmål og merkes med det («no»: sprak.py bytter «nb»). */
/** Logoen til en tjenesteeier på hvit flate, eller ingenting. Navnet står alltid ved siden av, så bildet er pynt. */
const logo = (id, klasse = '') => (id in LOGOER ? `<span class="logo${LOGOER[id] ? ' logo-bred' : ''}${klasse}"><img src="${adr.ROT}assets/logo/${esc(id)}.png" alt="" loading="lazy"></span>` : '');
const paaNorsk = (id) => tilstand.meta?.nbTitler?.includes(id);
const tjTittel = (t, html = esc(t.tittel)) => (paaNorsk(t.id) ? `<span lang="no">${html}</span>` : html);
const tjTekst = (t) => `<span class="rad-tekst"><span class="rad-tittel">${tjTittel(t)}${enkMerke(t.enkeltvis)}</span><span class="rad-under">${esc(t.eier || 'Ukjent eier')}</span></span>`;
function begrens(liste) {
  if (tilstand.visAlle || liste.length <= RADGRENSE) return { rader: liste, rest: 0 };
  return { rader: liste.slice(0, RADGRENSE), rest: liste.length - RADGRENSE };
}
const visFlere = (rest, totalt) => (rest ? `<p class="mer">Viser ${fmt(totalt - rest)} av ${fmt(totalt)}. <button type="button" class="knapp sekundar" data-vis-alle>Vis alle ${fmt(totalt)}</button></p>` : '');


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

/** Figuren «Slik fungerer tilgangsstyringen i Altinn», som åpnes i et vindu fra forsiden: Hvem gir? Hva gis? Hva gir det? Den som er oppført med en
 *  rolle i Enhetsregisteret, får tilgangspakker automatisk; en tilgangsstyrer gir manuelt en hel pakke eller én enkelttilgang.
 *  Figuren er HTML og CSS (app.css, «.tf-»), så tekstene kan leses av skjermlesere og redigeres i testutgaven. Pilene er pynt
 *  (aria-hidden); det de sier, står i «.tf-flyt» (bare for skjermlesere). */
function tilgangsfigur() {
  const pil = (kl, innhold = '') => `<span class="tf-pil ${kl}" aria-hidden="true">${innhold}</span>`;
  // Teksten følger «Data for».
  const forPerson = tilstand.for === 'person';
  const del = (kl, ik, navn, tekst = '', flyt = []) => `<div class="${kl}">${ik}<div><p class="tf-navn">${navn}</p>${tekst && `<p class="tf-tekst">${tekst}</p>`}${flyt.length ? `<ul class="tf-flyt">${flyt.map((x) => `<li>${x}</li>`).join('')}</ul>` : ''}</div></div>`;
  return `<figure class="tilgangsfigur">
<div class="tf"><div class="tf-rute">
<h3 class="tf-sp tf-sp1">Hvem gir?</h3>
${del('tf-giver tf-rolle', kloss('register', 'tf-ik'), forPerson ? 'Folkeregisteret' : 'Enhetsregisteret', forPerson ? 'Rolle knyttet til en privatperson' : 'Rolle knyttet til en virksomhet', ['Tilgangspakker følger automatisk'])}
${del('tf-giver tf-styrer', kloss('styrer', 'tf-ik'), forPerson ? `<a href="${lenke('pakke', 'innbygger-tilgangsstyring-privatperson')}">Tilgangsstyring for privatperson</a>` : `<a href="${lenke('pakke', 'tilgangsstyrer')}">Tilgangsstyrer</a>`, 'Gir tilgang til andre', ['Gir en hel tilgangspakke', 'Gir én enkelttilgang direkte'])}
${pil('tf-p-auto', '<span class="tf-pil-tekst">Automatisk</span>')}${pil('tf-p-man', '<span class="tf-pil-tekst">Manuelt</span>')}${pil('tf-p-opp')}
<h3 class="tf-sp tf-sp2">Hva gis?</h3>
${del('tf-hva tf-hva-p', kloss('pakke', 'tf-ik'), '<a href="#/pakker">Tilgangspakke</a>', 'Samler tjenester som hører sammen')}
${del('tf-hva tf-hva-e', `<span class="tf-rute-k" role="img" aria-label="${ENK_TEKST}">${kloss('enkelt', 'tf-ik e-svg')}</span>`, '<a href="#/enkelttilganger">Enkelttilgang</a>', 'Gjelder bare én tjeneste')}
${pil('tf-p-res')}${pil('tf-p-ett')}
<h3 class="tf-sp tf-sp3">Hva gir det?</h3>
${del('tf-res', kloss('tjenester', 'tf-ik'), 'Flere tjenester')}
${del('tf-res tf-res-ett', kloss('tjeneste', 'tf-ik'), 'Én tjeneste')}
</div></div>
<figcaption>Tilgangsstyringen i Altinn kan også styre tilgang til eksterne tjenester.</figcaption>
</figure>`;
}
/** Et vindu over siden med overskrift og lukkeknapp. Når det lukkes, går fokus tilbake til knappen. */
function apneDialog(tittel, navn, innhold, knapp, klasse = '') {
  // Boblen ligger i body og havner bak dialogen: ikonet har aria-label og trenger ikke fokus her.
  for (const e of innhold.querySelectorAll('[data-boble]')) { e.removeAttribute('data-boble'); e.removeAttribute('tabindex'); }
  const lukk = h('button', { type: 'button', class: 'lukk', 'aria-label': 'Lukk', html: mmLukkIkon });
  const dlg = h('dialog', { class: 'tf-dialog' + klasse, 'aria-labelledby': 'tf-dialog-t' },
    h('div', { class: 'tf-dialog-hode' }, h('h2', { id: 'tf-dialog-t' }, tittel), lukk),
    h('div', { class: 'tf-dialog-rull', tabindex: '0', role: 'region', 'aria-label': navn }, innhold));
  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('a, .lukk')) dlg.close(); });
  dlg.addEventListener('close', () => { dlg.remove(); knapp.focus({ preventScroll: true }); lukkBoble(); });
  document.body.append(dlg);
  dlg.showModal();
}
function visFigur(knapp) {
  apneDialog('Slik fungerer tilgangsstyringen i Altinn', 'Figuren', h('div', { html: tilgangsfigur() }).firstElementChild, knapp, ' tf-dialog-stor');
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

/* Forsiden: overskrift og søk øverst, seks ruter, og boksen med siste endringer
 * og nyhetene (to tredeler) ved siden av tallene. Teksten og figuren er forskjellige for virksomheter og privatpersoner; Alle bruker dem for virksomheter. */
/** Søkefeltet finnes ett sted: på forsiden står det under overskriften, ellers i toppfeltet. */
function plasserSok(paaForsiden) {
  const sok = $('.sok');
  if (paaForsiden) $('.forside-sok').prepend(sok); else if (!sok.matches('.topp *')) $('.merke').after(sok);
}
const forsideTekst = () => (tilstand.for === 'person'
  ? 'Se hvilke tilganger en privatperson har i Altinn, og hvilke som kan gis videre til andre. Bli varslet om endringer.'
  : 'Se alle tilganger og tjenester i Altinn. Slå opp en virksomhet, bygg egne tilgangsprofiler og bli varslet om endringer.');
const objektIkon = (type, id) => radIkon(type === 'rolle' ? (id === 'privatperson' ? id : 'er') : type, true);
/** Velgeren i toppfeltet: de samme tre valgene som «Data for» i Innstillinger. */
/** På smal skjerm: ett ikon som åpner nettleserens egen nedtrekksliste. */
const velgForListe = () => `<div class="velg-liste"><span id="velg-for-ikon"></span>${ikon.apne}<select id="velg-for-liste" aria-label="Velg hva du vil se">${DATA_FOR.map(([v]) => `<option value="${v}">${GJELDER[v]}</option>`).join('')}</select></div>`;
const velgFor = () => `<div class="segment velg-for" role="group" aria-label="Velg hva du vil se">${DATA_FOR.map(([v, hjelp]) => `<button type="button" data-velg-for="${v}" data-boble="${hjelp}" data-boble-knapp>${kloss(v === 'virksomhet' || v === 'person' ? v : 'alle')}<span>${GJELDER[v]}</span></button>`).join('')}</div>`;
async function visStart(nr) {
  // Loggen er et tillegg: feiler den, vises forsiden likevel.
  // Boksene viser alltid tallene for begge gruppene, uansett «Data for».
  const [logg, alle] = await Promise.all([hentEndringer().catch(() => []), api('omrader', { filtre: false })]);
  if (nr !== tilstand.teller) return;
  const meta = tilstand.meta;
  const u = meta.utvalg;
  const del = (gt) => {
    const o = alle.filter((x) => x.gruppetype === gt);
    return { omrader: o.length, pakker: o.reduce((n, x) => n + x.pakker.length, 0), enkelt: u.enkelttilgangerPer?.[gt] };
  };
  const v = del('Organisasjon');
  const p = del('Person');
  const boks = (ik, tittel, d, tekst) => `<div class="boks"><h3>${kloss(ik)}<a href="${nivaLenke(tittel)}" data-gruppe="${ik}"><span>${tittel}</span></a></h3><p>${tekst}</p>
<dl class="smaa-tall"><div><dt>Områder</dt><dd>${fmt(d.omrader)}</dd></div><div><dt>Pakker</dt><dd>${fmt(d.pakker)}</dd></div>${d.enkelt === undefined ? '' : `<div><dt>Enkelttilganger</dt><dd>${fmt(d.enkelt)}</dd></div>`}</dl></div>`;
  const tallboks = (g, ik, tittel, tekst) => `<a class="uten-boks" href="#/tjenester?vis=1&gjelder=${g}">${kloss(ik)}<span class="snarvei-navn">${tittel}</span><span class="uten-tall"><b>${fmt(u[g].enkelttilganger)}</b> <span>Enkelttilganger</span></span><span class="snarvei-om">${tekst}</span></a>`;
  // «Fullmaktsområder» åpner menyen over fullmaktsområdene (panelet under filterraden, dialogen på smal skjerm).
  $('#hoyre').innerHTML = '';
  if ($('.forside-topp')) $('.forside-topp p').outerHTML = `<p>${forsideTekst()}</p>`; // søkefeltet blir stående: «Data for» kan endres mens man søker
  else {
    $('#innhold').innerHTML = `<div class="inn forside">
<div class="forside-topp"><h1 class="h1" tabindex="-1">Få oversikt!</h1>
<p>${forsideTekst()}</p>
<div class="forside-sok"><button type="button" class="knapp" data-sok>Søk</button></div></div>
<div id="forside-rest"></div>
</div>`;
    plasserSok(true);
  }
  $('#forside-rest').innerHTML = `
<nav class="forside-snarveier" aria-label="Snarveier">
<button type="button" class="snarvei" data-apne-omrader aria-controls="${MM_SMAL.matches ? 'mm-dialog' : 'mm-panel'}" aria-expanded="false"${MM_SMAL.matches ? ' aria-haspopup="dialog"' : ''}>${kloss('omrader')}<span class="snarvei-navn">Fullmaktsområder</span>${ikon.apne}<span class="snarvei-om">Finn pakkene etter fagområde eller livsområde.</span></button>
<a class="snarvei" href="#/datakart">${kloss('datakart')}<span class="snarvei-navn">Figurer</span>${ikon.hoyre}<span class="snarvei-om">Se hvordan pakker, tjenester og eiere henger sammen, og sammenlign pakker.</span></a>
<a class="snarvei" href="#/enkelttilganger">${kloss('enkelt')}<span class="snarvei-navn">Enkelttilganger</span>${ikon.hoyre}<span class="snarvei-om">Finn tjenester som kan gis én og én.</span></a>
<a class="snarvei" href="#/rolleliste">${kloss('rolle')}<span class="snarvei-navn">Roller</span>${ikon.hoyre}<span class="snarvei-om">Se hvilke pakker hver rolle gir.</span></a>${tilstand.for === 'person' ? '' : `
<a class="snarvei" href="#/virksomhet">${kloss('virksomhet')}<span class="snarvei-navn">Finn virksomhet</span>${ikon.hoyre}<span class="snarvei-om">Se hva rollene i Enhetsregisteret gir tilgang til, person for person.</span></a>`}
<a class="snarvei" href="#/roller/min-side">${$('#konto-knapp > svg').outerHTML}<span class="snarvei-navn">Din side</span>${ikon.hoyre}<span class="snarvei-om">Lagre favoritter, bygg tilgangsprofiler og bli varslet om endringer.</span></a>
</nav>
<div class="forside-kol"><div>
${forsideNytt(logg)}
</div><div class="forside-hoyre">
<section class="velg" aria-label="Virksomheter og privatpersoner"><div class="todelt">
${boks('virksomhet', 'Virksomheter', v, 'Pakker for å handle på vegne av en virksomhet. Delt etter fagområde og bransje.')}
${boks('person', 'Privatpersoner', p, 'Pakker for å handle på vegne av en annen privatperson, også som verge. Delt etter livsområde og etat.')}
</div>
${tallboks('begge', 'alle', 'Gjelder begge', 'Er med i tallet for både virksomheter og privatpersoner.')}
${tallboks('ingen', 'tom', 'Mangler opplysninger', 'Har verken målgruppe eller tilgangspakke, og er ikke med i tallene over.')}</section>
<div class="forside-snarveier forside-om"><button type="button" class="snarvei" data-slik aria-haspopup="dialog">${kloss('pakke')}<span class="snarvei-navn">Slik fungerer tilgangsstyringen</span>${ikon.hoyre}<span class="snarvei-om">Hvem gir, hva gis, og hva gir det?</span></button>
<a class="snarvei" href="#/om">${ikon.info}<span class="snarvei-navn">Om tjenesten</span>${ikon.hoyre}<span class="snarvei-om">Kontaktpunkter, tilgjengelighet og personvern.</span></a></div>
</div></div>`;
  tegnSmuler([{ tekst: 'Oversikt' }]);
}

/** «Kan deles ut av den som har tilgangspakken Hovedadministrator» (delegerbarAvHovedadministrator), med det Altinn sier om
 *  pakken: en pakke som ikke kan tildeles (Eksplisitt tjenestedelegering), gis som enkelttilganger; en pakke Altinn merker som
 *  ikke delegerbar, kan bare Hovedadministrator gi. HTML. */
function hovedadminTekst(pk, d) {
  if (!(pk.delegerbarAvHovedadministrator || d.delegerbarAvHovedadministrator)) return '';
  const ha = `tilgangspakken <a href="${lenke('pakke', 'hovedadministrator')}">Hovedadministrator</a>`;
  const t = pk.kanTildeles === false
    ? `Den som har ${ha}, kan gi tjenestene i den som enkelttilganger.`
    : `Kan deles ut av den som har ${ha}.${pk.kanDelegeres === false ? ' Altinn merker den som ikke delegerbar, så den kan ikke gis videre av andre.' : ''}`;
  return `<p class="tomt" style="margin-top:10px">${t}</p>`;
}
/** Teksten på pakkesiden når ingen roller gir pakken automatisk (og den ikke er en vergemålspakke). HTML. */
function pakkeTomTekst(pk, d) {
  const hadm = pk.delegerbarAvHovedadministrator || d.delegerbarAvHovedadministrator;
  const ingen = 'Tilgangspakken følger ikke automatisk av noen oppføring i Enhetsregisteret eller Folkeregisteret';
  const mangler = ' Dataene kan være ufullstendige her, se <a href="#/om/mangler">Kjente mangler</a>.';
  if (pk.kanTildeles === false) return esc(ingen + ', og den kan ikke tildeles.') + (hadm ? '' : mangler);
  if (hadm) return esc(ingen + '. Den må deles ut.');
  return esc(ingen + ', og den står ikke blant tilgangspakkene den som har Hovedadministrator, kan gi videre.') + mangler;
}

async function visPakke(rute, nr) {
  const d = await api('pakke/' + encodeURIComponent(rute.id));
  if (nr !== tilstand.teller) return;
  const pk = d.pakke;
  tilstand.omradeNavn[d.omrade.id] = d.omrade.navn;
  const tjId = rute.tj || (d.tilganger[0] && d.tilganger[0].tjeneste.id) || null;
  const { rader, rest } = begrens(d.tilganger);
  // Rollene som gir pakken automatisk (API-et sender aldri tekniske koblinger eller den interne Hovedadministrator-rollen her).
  const roller = d.roller.map((r) => `<li><a class="brikke" href="${lenke('rolle', r.id)}" title="${esc(rolleEtikett(r))}">${rolleIkon(r)}${esc(r.navn)}</a></li>`).join('');
  const spor = sporPakke(d); // viser rollene som lenker, så brikkene trengs bare uten den
  const egenskaper = [pk.kanDelegeres ? 'Kan delegeres' : 'Kan ikke delegeres', pk.kanTildeles ? 'kan tildeles' : 'kan ikke tildeles'].join(' · ');
  const vo = d.vergemalsomrade;
  const hadm = hovedadminTekst(pk, d);
  // Konkursbo administrator får pakken for hvert konkursbo (Hovedadministrator, Konkursbo lesetilgang og skrivetilgang).
  const perBo = (d.perKonkursbo || []).map((r) => `<p class="tomt" style="margin-top:10px">Den som har fått rollen <a href="${lenke('rolle', r.id)}">${esc(r.navn)}</a> av bostyreren, får også tilgangspakken for hvert konkursbo bostyreren har.</p>`).join('');
  const giVidere = d.kanGiVidere && d.kanGiVidere.length
    ? `<section class="kort" aria-labelledby="gv-t"><div class="kort-hode"><h2 id="gv-t">Den som har denne tilgangspakken, kan gi videre disse tilgangspakkene</h2><span class="sum">${tallmerker(pl(d.kanGiVidere.length, 'pakke', 'pakker'))}</span></div>
<ul class="radliste">${d.kanGiVidere.map((p) => `<li><a class="rad" href="${lenke('pakke', p.id)}"><span class="rad-tekst"><span class="rad-tittel">${esc(p.navn)}</span><span class="rad-under">${esc(tilstand.omradeNavn[p.omrade] || p.omrade)}${p.kanTildeles === false ? ' · bare tjenestene, som enkelttilganger' : ''}</span></span></a></li>`).join('')}</ul></section>` : '';
  const skjult = d.synligMedFiltre === false
    ? `<p class="varsel">${ikon.info}<span>Pakken er skjult med innstillingene dine (${esc(filterTekst())}), men vises fordi du åpnet den direkte. <button type="button" class="tf-lenkeknapp" data-for-alle>Vis alt innhold</button></span></p>` : '';
  $('#innhold').innerHTML = `<div class="inn">
${etikettLinje(['pakke', 'Tilgangspakke'], gruppeLedd(d.omrade.gruppetype))}
<h1 class="h1" tabindex="-1">${esc(pk.navn)}</h1>
${skjult}
<p class="ingress">${esc(pk.beskrivelse || 'Ingen beskrivelse i kilden.')}</p>
<p class="til-kart">${kartLenke('pakke', pk.id)}${kartLenke('omrade', d.omrade.id, 'Vis fullmaktsområdet som figur')}${sammenlignLenke(pk.id, 'Sammenlign med en annen pakke')}${folgKnapper('pakke', pk.id)}${rapportKnapp('pakke', pk.id)}</p>
${fakta([[d.antall.tjenester, d.antall.tjenester === 1 ? 'Tjeneste' : 'Tjenester'], [d.antall.tilganger, d.antall.tilganger === 1 ? 'Tilgang' : 'Tilganger'], vo ? [1, 'Vergemålsområde'] : [d.antall.roller, d.antall.roller === 1 ? 'Rolle' : 'Roller']])}
<div id="nytt"></div>
<div class="blokk"><h2 class="blokk-tittel">${vo ? 'Vergemålsområde' : 'Følger automatisk av roller'} <span class="tallmerke">${fmt(vo ? 1 : d.roller.length)}</span></h2>
${vo ? `<p class="tomt" style="margin:0 0 10px">Den som er oppnevnt som verge for vergemålsområdet «${esc(vo.navn)}» i Vergemålsregisteret, får tilgangspakken automatisk. Den kan ikke deles ut.</p>`
    : roller ? `<p class="tomt" style="margin:0 0 10px">${esc(pakkeRolleTekst(d.roller))}</p>${spor ? '' : `<ul class="brikker">${roller}</ul>`}`
      : `<p class="tomt">${pakkeTomTekst(pk, d)}</p>`}
${hadm}${perBo}
${flereOpplysninger('pakke-flere', vo ? 4 : 3, `<p class="tomt" style="margin-top:10px;font-size:13px">${esc(egenskaper)} · <span class="mono">${esc(pk.urn)}</span>${vo ? ` · vergemålsområde <span class="mono">${esc(vo.urn)}</span>` : ''}</p>`)}</div>
<div id="spor"></div>
<section class="kort" aria-labelledby="tilg-t"><div class="kort-hode"><h2 id="tilg-t">Tilganger</h2><span class="sum"><span class="tallmerke">${pl(d.antall.tjenester, 'tjeneste', 'tjenester')}</span><span class="skjult"> · </span><span class="tallmerke">${pl(d.antall.tilganger, 'tilgang', 'tilganger')}</span></span>${forklaring}</div>
${rader.length ? `<ul class="radliste">${rader.map((t) => `<li><a class="rad" href="${lenke('pakke', pk.id, t.tjeneste.id)}"${t.tjeneste.id === tjId ? ' aria-current="true"' : ''}>
${radInn('tjeneste', `${tjTekst(t.tjeneste)}${hlBrikker(t.handlinger)}`)}</a></li>`).join('')}</ul>${visFlere(rest, d.tilganger.length)}`
    : `<p class="mer">Ingen tjenester med innstillingene du har valgt. ${esc(tipsFiltre())}</p>`}
</section>
${giVidere}</div>`;
  if (spor) $('#spor').replaceWith(spor);
  fyllNytt(nr, 'pakke', pk.id);
  const smuler = (tjTittel) => tegnSmuler([{ tekst: d.omrade.navn, href: lenke('omrade', d.omrade.id) }, { tekst: pk.navn, href: lenke('pakke', pk.id) }, ...(tjTittel ? [{ tekst: tjTittel, no: paaNorsk(tjId) }] : [])]);
  const pos = tjId ? d.tilganger.findIndex((t) => t.tjeneste.id === tjId) : -1;
  smuler(pos >= 0 ? d.tilganger[pos].tjeneste.tittel : tjId ? 'Tjeneste' : null);
  if (!tjId) {
    $('#hoyre').innerHTML = '';
    return;
  }
  $('#hoyre').innerHTML = `${etikettLinje(['tjeneste', 'Tjeneste'])}${skjelett(2)}`;
  try {
    const t = await hentTjeneste(tjId);
    if (nr !== tilstand.teller) return;
    if (pos < 0) smuler(t.tjeneste.tittel);
    // Tjenesten i adressen er ikke blant tilgangene som vises: enten skjult av innstillingene, eller ikke i pakken.
    const utenfor = pos >= 0 ? null : (pk.tjenester || []).includes(tjId)
      ? `Tjenesten er med i ${pk.navn}, men er skjult med innstillingene du har valgt.`
      : `Tjenesten er ikke med i tilgangspakken ${pk.navn}.`;
    $('#hoyre').replaceChildren(tjenestePanel(t, { pakke: pk, omrade: d.omrade.id, handlinger: pos >= 0 ? d.tilganger[pos].handlinger : null, pos, antall: d.tilganger.length, utenfor,
      forrige: pos > 0 ? d.tilganger[pos - 1].tjeneste : null, neste: pos >= 0 && pos < d.tilganger.length - 1 ? d.tilganger[pos + 1].tjeneste : null }));
  } catch (f) {
    if (nr === tilstand.teller) $('#hoyre').innerHTML = feilBoks(f);
  }
}
const hentTjeneste = (id) => api('tjeneste/' + encodeURIComponent(id), tilstand.kort === 'alle' ? { ekstra: { alle: '1' } } : undefined);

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
/** Lenke som åpnes i nytt vindu, som HTML (url og tekst er faste strenger i koden). */
const nyttVinduLenke = (url, tekst) => `<a class="ekstern" href="${url}" target="_blank" rel="noopener">${tekst}<span class="ikon-boks" aria-hidden="true">${ikon.ut}</span><span class="skjult"> (åpnes i nytt vindu)</span></a>`;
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
      const under = [v.orgnr ? ['Org.nr.', h('a', { href: lenke('virksomhet', v.orgnr) }, adr.orgnr(v.orgnr))] : null, v.kode ? ['Kode', v.kode] : null].filter(Boolean);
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

/* ---------- detaljkortet for tjenesten: «Sentrale | Alle» ---------- */
// «Sentrale» (standard) viser status, hvordan tilgangen gis, tittel, kort beskrivelse, tjenesteeier, hva pakken gir og
// hvem som også gir tilgangen. «Alle» viser i tillegg alle feltene fra tjenesteregisteret, reglene og hele posten.
// Valget huskes (NOKLER.kort) og gjelder alle tjenester.
const GIS_SVG = (innhold, strek = 1.5) => `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${strek}" stroke-linecap="round" stroke-linejoin="round">${innhold}</svg>`;
// Pappeske = tilgangspakke og vindu = tjeneste, overalt på tilganger.no (roller.js har de samme formene i TYPEIKON).
const TYPE_IKON = {
  pakke: GIS_SVG('<path d="M8 1.5l6 3v7l-6 3-6-3v-7zM2 4.5l6 3 6-3M8 7.5v7"/><path d="M5 3l6 3v2.7"/>'),
  tjeneste: GIS_SVG('<rect x="1.8" y="2.6" width="12.4" height="10.8" rx="1.4"/><path d="M1.8 5.8h12.4M4.6 8.4h4.2M4.6 10.8h6.4"/>'),
  omrade: GIS_SVG('<rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/>'),
  nyhet: GIS_SVG('<path d="M1.7 3h9.6v8.7a1.5 1.5 0 0 0 3 0V6h-3M12.8 13.2H3.2a1.5 1.5 0 0 1-1.5-1.5V3M4.2 5.8h4.6M4.2 8.2h4.6M4.2 10.6h4.6"/>'),
  tips: GIS_SVG('<path d="M5.7 11.6v-1.2a4.4 4.4 0 1 1 4.6 0v1.2zM6.4 14.2h3.2"/>'),
  eier: GIS_SVG('<path d="M2 6.2L8 2l6 4.2zM3.8 6.2v6M6.6 6.2v6M9.4 6.2v6M12.2 6.2v6M1.8 14.2h12.4"/>'),
};
// Hvordan tilgangen gis: ID-kort = rolle i Enhetsregisteret (også rollene for NUF), person = rollen Privatperson
// (Folkeregisteret), skjold med person = vergemål (Sivilrettsforvaltningen), eske = tilgangspakke som må delegeres,
// dokument med «E» = enkelttilgang. Alle i samme farge, rett på bakgrunnen.
const GIS_TYPER = ['er', 'privatperson', 'vergemal', 'delegeres', 'enkelt'];
const GIS_IKON = {
  er: GIS_SVG('<rect x="1.5" y="3" width="13" height="10" rx="1.5"/><circle cx="5.5" cy="7.3" r="1.6"/><path d="M3.3 11c.4-1.3 1.2-1.9 2.2-1.9s1.8.6 2.2 1.9M9.5 6.5h3M9.5 9h3"/>'),
  privatperson: GIS_SVG('<circle cx="8" cy="5.5" r="2.5"/><path d="M3 14c.6-3 2.6-4.5 5-4.5s4.4 1.5 5 4.5"/>'),
  vergemal: GIS_SVG('<path d="M8 1.3l5.7 2.1v4.3c0 3.4-2.4 6-5.7 7-3.3-1-5.7-3.6-5.7-7V3.4z"/><circle cx="8" cy="6.4" r="1.6"/><path d="M5.3 11.2c.5-1.4 1.5-2.1 2.7-2.1s2.2.7 2.7 2.1"/>', 1.4),
  delegeres: TYPE_IKON.pakke,
  enkelt: '<svg class="e-svg" aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M3 1.2h6.6l3.4 3.4v10.2H3zM9.6 1.2v3.4H13"/><path d="M9.8 7H6.4v5.2h3.4M6.4 9.6h2.9" stroke-width="1.6" stroke-linejoin="miter"/></svg>',
};
// 3D-klossen for hver type, brukt i lister og brikker. Vergemål har samme kort som de andre rollene; teksten sier hva det er.
const IK_KLOSS = { tom: 'tom', pakke: 'pakke', delegeres: 'pakke', tjeneste: 'tjeneste', omrade: 'omrader', eier: 'eier', nyhet: 'nyhet', tips: 'tips', er: 'rolle', rolle: 'rolle', vergemal: 'rolle', privatperson: 'person', enkelt: 'enkelt', virksomhet: 'virksomhet', person: 'person', alle: 'alle' };
const typeKloss = (type) => (IK_KLOSS[type] ? kloss(IK_KLOSS[type], type === 'enkelt' ? 'kl-lys e-svg' : 'kl-lys') : '');
const GIS_KORT = { er: 'Enhetsregisteret', privatperson: 'Privatperson', vergemal: 'Vergemål', delegeres: 'Må delegeres', enkelt: 'Enkelttilgang' };
const GIS_FORKLARING = {
  tom: 'Mangler beskrivelse i Altinn.',
  er: 'Følger av roller i Enhetsregisteret.',
  privatperson: 'Følger av at du er privatperson.',
  vergemal: 'Følger av vergemål.',
  delegeres: 'Tilgangspakke som må delegeres.',
  enkelt: 'Kan delegeres som enkelttilgang.',
};
/** Typen for en pakke ut fra via fra API-et ('er', 'privatperson', 'vergemal' eller tom = må delegeres); null når API-et
 *  ikke sier det. En pakke uten noen av disse som heller ikke kan delegeres (tekniske pakker som Eksplisitt
 *  tjenestedelegering), får ikke noe ikon. 'nuf' i eldre svar er roller i Enhetsregisteret. */
const pakkeType = (p) => (!Array.isArray(p.via) ? null : p.via.includes('nuf') ? 'er' : ['er', 'privatperson', 'vergemal'].find((k) => p.via.includes(k))
  || (p.kanDelegeres === false ? null : 'delegeres'));
/** Typen for en rolle med direkte tilgang, etter gruppen fra API-et: roller i Enhetsregisteret, Privatperson
 *  (Folkeregisteret) eller vergemålsområder. Andre grupper (dødsbo, brukertype, tekniske koblinger og koder) har ingen type.
 *  Uten gruppe (eldre svar) brukes kilden. */
const rolleType = (r) => (r.skjult ? null
  : (r.gruppe ? r.gruppe === 'er' : r.kilde === 'Enhetsregisteret') ? 'er'
    : (r.gruppe ? r.gruppe === 'folkeregisteret' : r.id === 'privatperson') ? 'privatperson'
      : (r.gruppe ? r.gruppe === 'vergemal' : r.kilde === 'Sivilrettsforvaltningen') ? 'vergemal' : null);

/* ---------- «roller»: gruppe, etikett og ordlyd ----------
 * API-et merker hver «rolle» med gruppe og visningskilde (se marker_roller() i verktoy/bygg-data-lib.php). Det som kan
 * tildeles, er tilgangspakker og enkelttilganger; en rolle i Enhetsregisteret følger av registeret, og den som er oppført med
 * den, får tilgangspakkene automatisk. Tekniske koblinger, interne koder og koder ingen kan ha (skjult) er ikke noe man
 * tildeles eller har: de står ikke i rollelister, tall eller «Gis av», bare under «Alle» i detaljkortet. */
const ROLLEGRUPPE_ETIKETT = {
  er: 'Rolle i Enhetsregisteret', folkeregisteret: 'Rolle fra Folkeregisteret', konkursbo: 'Rolle for konkursbo (tildeles av bostyrer)',
  vergemal: 'Vergemålsområde', brukertype: 'Brukertype i Altinn', dodsbo: 'Rolle i Digitalt dødsbo (domstolene)',
  'er-relasjon': 'Registrering i Enhetsregisteret (gir ingen tilganger)', teknisk: 'Teknisk kobling i Altinn (tildeles ikke)',
  'intern-kode': 'Intern kode i tjenestens regler', ukjent: 'Ukjent rollekode i tjenestens regler', pakkekode: 'Tilgangspakke oppgitt som rollekode',
};
const rolleEtikett = (r) => ROLLEGRUPPE_ETIKETT[r.gruppe] || (r.visningskilde || r.kilde ? `Rolle · ${r.visningskilde || r.kilde}` : 'Rolle');
/** Rollene som vises som roller (uten tekniske koblinger og koder ingen kan ha). */
const synligeRoller = (l) => (l || []).filter((r) => !r.skjult);
/** Liten forbokstav, men ikke i forkortelser («Kontaktperson NUF» → «kontaktperson NUF», «NUF» uendret). */
const smaa = (s) => (!s || /^\p{Lu}{2}/u.test(s) ? s || '' : s.charAt(0).toLocaleLowerCase('nb') + s.slice(1));
/** «Den som er oppført som daglig leder i Enhetsregisteret» o.l., eller null for grupper som ikke er noe man er eller har. */
function denSom(r) {
  switch (r.gruppe || (r.kilde === 'Enhetsregisteret' ? 'er' : '')) {
    case 'er': return `Den som er oppført som ${smaa(r.navn)} i Enhetsregisteret`;
    case 'folkeregisteret': return 'Den som er registrert i Folkeregisteret (privatperson)';
    case 'konkursbo': return 'Den som har fått rollen Konkursbo administrator av bostyreren';
    case 'vergemal': return `Den som er oppnevnt som verge for vergemålsområdet «${r.navn}»`;
    case 'dodsbo': return `Den som har ${smaa(r.navn)} i Digitalt dødsbo`;
    case 'brukertype': return 'Den som er selvregistrert bruker i Altinn';
    default: return null;
  }
}
/** Hva «rollen» kalles i løpende tekst: «rollen», «brukertypen», «vergemålsområdet», «registreringen», «koblingen» eller «koden». */
function rolleOrd(r) {
  switch (r.gruppe) {
    case 'brukertype': return 'brukertypen';
    case 'vergemal': return 'vergemålsområdet';
    case 'er-relasjon': return 'registreringen';
    case 'teknisk': return 'koblingen';
    case 'intern-kode': case 'ukjent': case 'pakkekode': return 'koden';
    default: return 'rollen';
  }
}
/** Brødsmula og etiketten i høyrepanelet for en «rolle» som ikke er en rolle (skjult): ER-registreringer, tekniske koblinger
 *  og koder i tjenestenes regler. */
const SKJULT_SMULE = { 'er-relasjon': 'Registreringer i Enhetsregisteret', teknisk: 'Tekniske koblinger i Altinn' };
const SKJULT_OM = { 'er-relasjon': 'Om registreringen', teknisk: 'Om koblingen' };
/** Teksten over rollebrikkene på pakkesiden: hvem som får pakken automatisk. */
function pakkeRolleTekst(roller) {
  const er = roller.filter((r) => r.gruppe === 'er' || (!r.gruppe && r.kilde === 'Enhetsregisteret'));
  const andre = roller.length - er.length;
  if (roller.length === 1 && denSom(roller[0])) return `${denSom(roller[0])}, får tilgangspakken automatisk i Altinn.`;
  if (!andre) return 'Den som er oppført med en av disse rollene i Enhetsregisteret, får tilgangspakken automatisk i Altinn.';
  return 'Den som er oppført med en av disse rollene, for eksempel i Enhetsregisteret eller Folkeregisteret, får tilgangspakken automatisk i Altinn.';
}

// Handlingene: øye = lese, blyant = skrive, signatur = signere, dokument med pluss = opprette, søppelbøtte = slette,
// bjelle = abonnere, og egne ikoner for de andre faste handlingene. Handlinger tjenesteeierne har laget selv, får HL_ANNEN.
const HL_IKON = {
  read: GIS_SVG('<path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/>'),
  write: GIS_SVG('<path d="M10.5 2.5l3 3-8 8H2.5v-3z"/><path d="M9 4l3 3"/>'),
  sign: GIS_SVG('<path d="M2 12c2-1 3-6 5-6s0 5 2 5 2-3 3-3 1 2 2 2"/><path d="M2 14.5h12"/>'),
  delete: GIS_SVG('<path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.7 9h6.6l.7-9M6.8 7v4.5M9.2 7v4.5"/>'),
  subscribe: GIS_SVG('<path d="M4 11.5V7.5a4 4 0 0 1 8 0v4l1.5 1.5h-11zM6.5 14a1.5 1.5 0 0 0 3 0"/>'),
  archiveread: GIS_SVG('<rect x="1.5" y="2.5" width="13" height="3" rx="0.8"/><path d="M2.5 5.5v8h11v-8M6.5 8.5h3"/>'),
  archivedelete: GIS_SVG('<rect x="1.5" y="2.5" width="13" height="3" rx="0.8"/><path d="M2.5 5.5v8h11v-8M6.5 8l3 3M9.5 8l-3 3"/>'),
  instantiate: GIS_SVG('<path d="M13 6.8V4.8L9.8 1.6H3.6v12.8h3.6"/><path d="M9.6 1.6V5H13M11.4 9v5.4M8.7 11.7h5.4"/>'),
  access: GIS_SVG('<circle cx="4.8" cy="8" r="3"/><path d="M7.8 8h6.7M14.5 8v2.6M11.5 8v2"/>'),
  confirm: GIS_SVG('<circle cx="8" cy="8" r="6.3"/><path d="M5.1 8.2l2.1 2.1 3.8-4.2"/>'),
  reject: GIS_SVG('<circle cx="8" cy="8" r="6.3"/><path d="M5.7 5.7l4.6 4.6M10.3 5.7l-4.6 4.6"/>'),
  scopeaccess: GIS_SVG('<path d="M6 2.5c-2 0-2.1 1-2.1 2.6S3.6 8 2 8c1.6 0 1.9 1.4 1.9 2.9s.1 2.6 2.1 2.6M10 2.5c2 0 2.1 1 2.1 2.6S12.4 8 14 8c-1.6 0-1.9 1.4-1.9 2.9s-.1 2.6-2.1 2.6"/>'),
  pay: GIS_SVG('<rect x="1.5" y="3.5" width="13" height="9" rx="1.2"/><path d="M1.5 6.6h13M4 10h3"/>'),
  complete: GIS_SVG('<path d="M3.5 14.5V1.8M3.5 2.7h9l-2.2 3 2.2 3h-9"/>'),
  submit: GIS_SVG('<path d="M14.5 1.5l-13 5 5.2 2.8 2.8 5.2zM14.5 1.5L6.7 9.3"/>'),
  consent: GIS_SVG('<path d="M2 2.5h12v8.5H7.5L4.5 14v-3H2z"/><path d="M5.4 6.7l1.9 1.9 3.3-3.6"/>'),
  publish: GIS_SVG('<path d="M8 10.5V2M4.8 5.1L8 1.9l3.2 3.2M2.5 10v3.9h11V10"/>'),
  download: GIS_SVG('<path d="M8 1.9v8.5M4.8 7.3L8 10.5l3.2-3.2M2.5 10v3.9h11V10"/>'),
  update: GIS_SVG('<path d="M13.3 9.3A5.5 5.5 0 1 1 12 4"/><path d="M12.5 1.3V4.4H9.4"/>'),
  usersign: GIS_SVG('<circle cx="4.2" cy="3.8" r="2"/><path d="M1.2 9.3C1.5 7.5 2.6 6.8 4.2 6.8s2.5.6 2.9 1.7M5.5 12.3c1.6-.8 2-4.2 3.6-4.2s0 3.6 1.6 3.6 1.5-2 2.2-2 .7 1.2 1.6 1.4M5.5 14.5h9"/>'),
};
HL_IKON.ScopeAccess = HL_IKON.scopeaccess;
const HL_ANNEN = GIS_SVG('<rect x="2" y="2" width="12" height="12" rx="2"/><path d="M6.4 5.2v5.6L10.8 8z"/>');
// Rekkefølgen i kortet: de vanligste først (lese, skrive, signere), så resten i fast rekkefølge, ukjente til slutt.
const K_HL_ORDEN = ['read', 'write', 'sign', 'instantiate', 'delete', 'subscribe', 'access', 'archiveread', 'archivedelete', 'confirm', 'reject', 'scopeaccess', 'ScopeAccess', 'pay', 'complete', 'submit'];
const kSorterHl = (liste) => [...(liste || [])].sort((a, b) => ((K_HL_ORDEN.indexOf(a) + 1) || 99) - ((K_HL_ORDEN.indexOf(b) + 1) || 99));
const HL_VERB = {
  read: 'lese', write: 'skrive', sign: 'signere', instantiate: 'opprette', delete: 'slette', access: 'få tilgang', subscribe: 'abonnere',
  archiveread: 'lese i arkivet', archivedelete: 'slette i arkivet', confirm: 'bekrefte', reject: 'avvise', scopeaccess: 'bruke API-et (scope)',
  ScopeAccess: 'bruke API-et (scope)', pay: 'betale', complete: 'fullføre', consent: 'samtykke', publish: 'publisere', update: 'oppdatere',
  submit: 'sende inn', usersign: 'signere som bruker', download: 'laste ned',
};
const hlVerb = (x) => HL_VERB[x] || `utføre «${hlNavn(x)}»`;
/** «lese, skrive og signere»: handlingene som en grammatisk liste. */
function hlSetning(liste) {
  const v = [...new Set(kSorterHl(liste).map(hlVerb))];
  return v.length > 1 ? v.slice(0, -1).join(', ') + ' og ' + v[v.length - 1] : v[0] || '';
}
const girTekst = (navn, liste, deg = false) => (liste && liste.length
  ? `${navn} gir ${deg ? 'deg ' : ''}rett til å ${hlSetning(liste)}.`
  : `${navn} lister tjenesten, men det finnes ingen regel med handlinger for den.`);
/** Handlingene som én ikonrekke med én forklaringsboble («Du kan lese og skrive.»); boblen gjelder hele rekken, også
 *  mellomrommene. setning: annen tekst enn «Du kan …». fokus: rekken står utenfor lenker og kan få tastaturfokus selv.
 *  Navnene står ved ikonene med «Ekstra tilgjengelig visning» og på papir (.k-tekst). */
function hlRekke(liste, { setning = null, klasse = '', fokus = false } = {}) {
  const l = kSorterHl(liste);
  const tekst = setning || (l.length ? `Du kan ${hlSetning(l)}.` : 'Det finnes ingen regel med handlinger for tjenesten.');
  const attr = `role="img" aria-label="${esc(tekst)}" data-boble="${esc(tekst)}"${fokus ? ' tabindex="0"' : ''}`;
  if (!l.length) return `<span class="${klasse} k-hl-ingen" ${attr}>Uten regel</span>`;
  return `<span class="k-hl ${klasse}" ${attr}>${hlIkoner(l)}</span>`;
}
const hlIkoner = (liste) => kSorterHl(liste).map((x) => `<span class="k-hl-en" data-hl="${esc(x)}" translate="no"><span class="k-ik">${HL_IKON[x] || HL_ANNEN}</span><span class="k-tekst">${esc(hlNavn(x))}</span></span>`).join('');
const hlRekkeEl = (...a) => { const e = h('span'); e.innerHTML = hlRekke(...a); return e.firstChild; };
/** Merket for hvordan tilgangen gis: ikon med boble og navn. */
function gisMerke(k, svg = GIS_IKON[k]) {
  return h('span', { class: `k-merke k-${k}`, role: 'img', 'aria-label': GIS_FORKLARING[k], 'data-boble': GIS_FORKLARING[k] },
    h('span', { class: 'k-ik', html: svg }), h('span', { class: 'k-tekst' }, GIS_KORT[k]));
}
// «Gjelder for» med de samme ikonene som «Data for» i Innstillinger.
const GF_SVG = {
  virksomhet: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"><path d="M2.5 14.5V2.5h7v12M9.5 6.5h4v8M1.5 14.5h13M4.5 5h2.5M4.5 7.5h2.5M4.5 10h2.5M11.5 9h0.5M11.5 11.5h0.5"/></svg>',
  person: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"><circle cx="8" cy="5" r="2.6"/><path d="M2.8 14.5c0-3 2.3-5 5.2-5s5.2 2 5.2 5z"/></svg>',
  system: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"><rect x="1.5" y="2.5" width="13" height="8.5" rx="1.2"/><path d="M5 14h6M8 11v3"/></svg>',
  alle: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"><path d="M1.5 14.5V3.5h5.5v11M3.5 6h1.5M3.5 8.5h1.5M3.5 11h1.5M0.8 14.5h7"/><circle cx="11.8" cy="6.5" r="1.9"/><path d="M8.8 14.5c0-2.2 1.3-3.8 3-3.8s3 1.6 3 3.8z"/></svg>',
};
const GF_GRUPPE = { PrivatePerson: 'person', SelfRegisteredUser: 'person', LegalEntityEnterprise: 'virksomhet', Company: 'virksomhet', BankruptcyEstate: 'virksomhet' };
function gjelderForEl(koder) {
  const grupper = {};
  for (const k of koder || []) {
    const g = GF_GRUPPE[k];
    if (g) (grupper[g] = grupper[g] || []).push(GJELDER_FOR[k] || k);
  }
  const bruk = ['virksomhet', 'person'].filter((g) => grupper[g]);
  if (!bruk.length) return null;
  const alle = bruk.flatMap((g) => grupper[g]);
  const liste = alle.length > 1 ? alle.slice(0, -1).join(', ') + ' og ' + alle[alle.length - 1] : alle[0];
  return h('span', { class: 'k-gf', role: 'img', tabindex: '0', 'aria-label': 'Gjelder for ' + liste.toLowerCase(), 'data-boble': 'Gjelder for: ' + alle.join(', ') + '.' },
    bruk.map((g) => h('span', { class: 'k-gf-en', 'data-gf': g }, h('span', { class: 'k-ik', html: GF_SVG[g] }), h('span', { class: 'k-tekst' }, grupper[g].join(', ')))));
}
/** Sikkerhetsnivået tjenesten krever av personer og systembrukere, og med «Alle data» også av tjenesteeierens egne systemer.
 *  Systembrukere har alltid nivå 3 i Altinn, så nivå 4 stopper dem når tjenesteeieren ikke har gjort unntak (niva.system).
 *  Nivået alene gir ikke tilgang. Ruten for systembrukere er ikke med for Maskinporten-tjenester og samtykker (gis på andre
 *  måter), og heller ikke når tjenesten bare gjelder privatpersoner. */
function nivaEl(t, gjelderFor, alle, nr) {
  const n = t.niva && t.niva.bruker;
  if (n === undefined || n === null) return null;
  const rute = (svg, navn, verdi, under) => h('div', {}, h('dt', {}, h('span', { class: 'k-ik', html: svg }), h('span', {}, navn)),
    h('dd', {}, h('b', {}, verdi), under ? h('span', { class: 'k-niva-under' }, under) : null));
  const person = n === 4 ? 'BankID, Buypass eller Commfides' : n > 0 ? 'MinID, BankID, Buypass eller Commfides' : 'Alle innloggingsmåter';
  const stoppet = n > 3 && !(t.niva.system <= 3);
  const barePersoner = gjelderFor && gjelderFor.length > 0 && gjelderFor.every((k) => GF_GRUPPE[k] === 'person');
  const medSystem = !['MaskinportenSchema', 'Consent'].includes(t.type) && !barePersoner;
  const id = 'k-niva-' + nr;
  return h('div', { class: 'k-slik k-niva' },
    h('div', { class: 'k-slik-hode' }, h('h3', { class: 'k-lbl' }, 'Sikkerhetsnivå'),
      h('button', { type: 'button', class: 'k-sp', 'aria-label': 'Hva betyr sikkerhetsnivåene?', 'aria-describedby': id, 'data-boble-fra': id }, '?'),
      h('span', { id, hidden: true }, [
        'Nivået sier hvor sikker innloggingen må være.',
        'Nivå 4: BankID, Buypass eller Commfides.',
        'Nivå 3: MinID holder.',
        'Nivå 1 og 2: lavere krav. Også her holder MinID.',
        'Nivå 0: også innlogging uten fødselsnummer.',
        'Systembrukere er fagsystemer som logger inn selv. De har alltid nivå 3.',
      ].map((l) => h('span', { class: 'boble-linje' }, l + ' ')))),
    h('dl', { class: 'k-niva-ruter' },
      rute(GF_SVG.person, 'Personer', `Nivå ${n}`, person),
      medSystem ? rute(GF_SVG.system, 'Systembrukere', stoppet ? 'Stoppes av nivå 4' : 'Kan brukes med riktig tilgang',
        n < 4 ? null : stoppet ? 'De har alltid nivå 3' : 'Tjenesteeieren har gjort unntak') : null),
    alle && t.niva.eier !== undefined ? h('p', { class: 'k-niva-eier' }, `Tjenesteeierens egne systemer: nivå ${t.niva.eier}`) : null);
}
// Kategoriene som nevnes i linjen «N opplysninger til: …» nederst i «Sentrale», i denne rekkefølgen.
const REST_KATEGORI = [
  [['version', 'versionId'], 'versjon'], [['createdAt', 'updatedAt'], 'datoer'], [['contactPoints'], 'kontaktpunkter'],
  [['selfIdentifiedUserEnabled', 'enterpriseUserEnabled'], 'brukertyper'], [['regler'], 'regler'], [['identifier'], 'id'],
  [['rightDescription'], 'hva tilgangen gir'], [['resourceType'], 'type'],
];
// Feltene som «Sentrale» viser selv (status som pille, Gjelder for og enkeltvis som ikoner). Avviksvarselet vises bare i «Alle data».
const SENTRALE_FELT = new Set(['title', 'description', 'status', 'hasCompetentAuthority', 'availableForType', 'delegable']);
let kortTeller = 0;

/** Statusene som regnes som normale (grønn pille, ingen varsel): Fullført og Aktiv. Navn, forklaring og kilde for hver kode
 *  kommer fra API-et (feltet status i detaljene: verdi.tekst, verdi.forklaring og verdi.kilde; se verktoy/statuser.php). */
const NORMAL_STATUS = new Set(['Completed', 'Active']);
/** Statuspillen: knapp med boble (forklaringen, koden i Altinn og kilden). */
function statusPille(verdi, nr) {
  const id = 'k-status-' + nr;
  return [h('button', { type: 'button', class: 'k-status' + (NORMAL_STATUS.has(verdi.kode) ? '' : ' avvik'), 'aria-describedby': id, 'data-boble-fra': id },
    h('span', { class: 'skjult' }, 'Status: '), h('span', { class: 'k-status-pille' }, verdi.tekst)),
  h('span', { id, hidden: true }, [verdi.forklaring, `Kode i Altinn: ${verdi.kode}`, verdi.kilde && `Kilde: ${verdi.kilde}`].filter(Boolean).map((l) => h('span', { class: 'boble-linje' }, l + ' ')))];
}
/** Avvik som vises som varsel: status som ikke er Fullført eller Aktiv, ikke synlig i Altinn, tilgangsliste på. */
function kortAvvik(t, finn) {
  const ut = [];
  const st = finn('status');
  if (st && st.verdi && st.verdi.kode && !NORMAL_STATUS.has(st.verdi.kode)) ut.push(`Status i tjenesteregisteret er «${st.verdi.tekst || st.verdi.kode}», ikke «Fullført» eller «Aktiv».`);
  const synlig = finn('visible');
  if ((synlig && synlig.verdi === false) || (!synlig && t.synlig === false)) ut.push('Tjenesten er ikke synlig i Altinn.');
  const al = finn('accessListMode');
  if (al && al.verdi && al.verdi.kode && al.verdi.kode !== 'Disabled') ut.push('Tilgangsliste er på: bare de som står på tjenesteeierens tilgangsliste, kan få tilgang.');
  return ut;
}

/** Forklaringen av hele ikonrekken i detaljkortet: én linje per ikon, og handlingene tjenesten kan gi. Vises av boblen når
 *  rekken får tastaturfokus eller trykkes på, og av «?» i «Ekstra tilgjengelig visning». */
function ikonForklaring(id, typer, hlListe) {
  return h('span', { id, hidden: true },
    typer.map((k) => h('span', { class: 'k-tr' }, h('span', { class: `k-ik k-${k}`, html: GIS_IKON[k] }), h('span', {}, GIS_FORKLARING[k] + ' '))),
    hlListe.length ? h('span', { class: 'k-tr k-tr-hl' }, h('span', { class: 'k-hl', 'aria-hidden': 'true', html: hlIkoner(hlListe) }), h('span', {}, storForbokstav(hlSetning(hlListe)) + '.')) : null);
}
const storForbokstav = (t) => t.charAt(0).toUpperCase() + t.slice(1);

/** Tett liste i «Gis også av»: én linje per pakke eller rolle, de tre første, så «Vis alle N». */
function tettListe(rader, id, apen) {
  const GRENSE = 3;
  const ul = h('ul', { class: 'k-liste', id }, rader);
  if (rader.length <= GRENSE + 1 || apen) return [ul]; // én skjult linje er ikke verdt en knapp
  rader.slice(GRENSE).forEach((li) => { li.hidden = true; });
  const knapp = h('button', { type: 'button', class: 'k-mer', 'aria-expanded': 'false', 'aria-controls': id }, `Vis alle ${fmt(rader.length)}`);
  knapp.addEventListener('click', () => {
    const vis = knapp.getAttribute('aria-expanded') !== 'true';
    rader.slice(GRENSE).forEach((li) => { li.hidden = !vis; });
    knapp.setAttribute('aria-expanded', String(vis));
    knapp.textContent = vis ? 'Vis færre' : `Vis alle ${fmt(rader.length)}`;
    if (vis) { const a = rader[GRENSE].querySelector('a'); if (a) a.focus(); }
  });
  return [ul, h('p', { class: 'k-flere' }, knapp)];
}
function ogsaRad(href, type, navn, hl, hvor, hvorTittel = null) {
  // Typeikonet står foran lenken (ikke i den), så lenkens navn begynner med den synlige teksten.
  return h('li', { class: 'k-li' },
    type ? gisMerke(type, typeKloss(type)) : h('span', { class: 'k-merke k-ingen', 'aria-hidden': 'true' }),
    h('a', { class: 'ogsa-lenke k-rad', href },
    h('span', { class: 'k-navn', title: navn }, navn),
    hlRekkeEl(hl, { setning: girTekst(navn, hl) }),
    h('span', { class: 'hvor', title: hvorTittel || hvor }, hvor), ikonEl('hoyre')));
}

function tjenestePanel(d, ktx) {
  const t = d.tjeneste;
  const alle = tilstand.kort === 'alle';
  const detaljer = d.detaljer && d.detaljer.length ? d.detaljer : reserveDetaljer(d);
  const finn = (felt) => detaljer.find((x) => x.felt === felt);
  const tittel = (finn('title') || {}).verdi || t.tittel;
  const beskr = (finn('description') || {}).verdi;
  const regler = finn('regler');
  const vist = new Set(['title', 'description', 'regler']);
  const rader = detaljer.filter((x) => !vist.has(x.felt));
  const nr = ++kortTeller;

  // Hvordan tilgangen gis: typene til pakkene og rollene som faktisk gir tjenesten (har en regel med handlinger), pluss
  // enkelttilgang. En pakke som bare lister tjenesten uten regel, gir ingen tilgang og teller ikke.
  const medRegel = (x) => x.handlinger && x.handlinger.length;
  const sRoller = synligeRoller(d.gisAv.roller);
  const aktive = new Set([...d.gisAv.pakker.filter(medRegel).map(pakkeType), ...sRoller.filter(medRegel).map(rolleType)].filter(Boolean));
  if (t.enkeltvis) aktive.add('enkelt');
  const typer = GIS_TYPER.filter((k) => aktive.has(k)); // bare det som gjelder for tjenesten
  const alleHl = [...new Set([...d.gisAv.pakker, ...sRoller].flatMap((x) => x.handlinger || []))];
  const st = finn('status');
  const avvik = kortAvvik(t, finn);
  const tipsId = 'k-tips-' + nr;
  const hjelpKnapp = () => h('button', { type: 'button', class: 'k-sp', 'aria-label': 'Hva betyr ikonene?', 'aria-describedby': tipsId, 'data-boble-fra': tipsId }, '?');
  const topplinje = h('div', { class: 'k-topp' },
    st && st.verdi && st.verdi.kode ? statusPille(st.verdi, nr) : null,
    typer.length ? h('span', { class: 'k-gis' },
      h('span', { class: 'k-gis-rekke', role: 'group', tabindex: '0', 'aria-label': 'Slik gis tilgangen', 'aria-describedby': tipsId, 'data-boble-rekke': tipsId }, typer.map((k) => gisMerke(k))),
      hjelpKnapp(),
      ikonForklaring(tipsId, typer, alleHl)) : null);

  // «Detaljert visning»: de samme forklaringene som en liste med tekst i stedet for ikonrekken (html.kompakt viser
  // ikonrekken). «?» står ved overskriften i «Ekstra tilgjengelig visning».
  const slikEl = typer.length ? h('div', { class: 'k-slik' }, h('div', { class: 'k-slik-hode' }, h('h3', { class: 'k-lbl', id: 'k-slik-' + nr }, 'Slik gis tilgangen'), hjelpKnapp()),
    h('ul', { 'aria-labelledby': 'k-slik-' + nr }, typer.map((k) => h('li', {}, h('span', { class: `k-ik k-${k}`, 'aria-hidden': 'true', html: GIS_IKON[k] }), h('span', {}, GIS_FORKLARING[k]))))) : null;

  // «‹ Tjeneste 1 av 61 ›»: pilene går til forrige og neste tjeneste i pakken. Ved endene er pilen grå og ikke en lenke.
  const bla = (retning, tj) => {
    const navn = retning === 'forrige' ? 'Forrige tjeneste' : 'Neste tjeneste';
    return tj
      ? h('a', { class: `k-bla k-bla-${retning}`, href: lenke('pakke', ktx.pakke.id, tj.id), 'aria-label': `${navn}: ${tj.tittel}`, 'data-boble': `${navn}.`, 'data-boble-knapp': '', 'data-bla': retning, html: ikon.pil, onclick: () => { tilstand.bla = retning; } })
      : h('span', { class: `k-bla k-bla-${retning}`, 'aria-hidden': 'true', html: ikon.pil });
  };
  const posTekst = ktx.pakke && ktx.pos >= 0 ? h('span', { class: 'tall' }, `Tjeneste ${fmt(ktx.pos + 1)} av ${fmt(ktx.antall)}`) : null;
  const pos = posTekst && ktx.antall > 1 ? h('span', { class: 'k-blaing' }, bla('forrige', ktx.forrige), posTekst, bla('neste', ktx.neste)) : posTekst;
  const kilde = d.detaljkilde === 'pakke-API'
    ? h('p', { class: 'kilde-merknad' }, 'Tjenesten finnes ikke i tjenesteregisterets ressursliste. Feltene under kommer fra pakke-API-et.')
    : d.detaljkilde === 'ingen' ? h('p', { class: 'kilde-merknad' }, 'Ingen detaljer i kildene for denne tjenesten.') : null;

  // Beskrivelsen: kortet til tre linjer i «Sentrale», med «Les hele beskrivelsen».
  let beskrEl = null;
  if (beskr && !ktx.utenTittel) {
    const bid = 'k-beskr-' + nr;
    const p = h('p', { class: 'panel-beskrivelse tekstverdi' + (alle ? '' : ' k-kortet'), id: bid }, beskr);
    beskrEl = [p];
    if (!alle) {
      const knapp = h('button', { type: 'button', class: 'k-mer k-les', 'aria-expanded': 'false', 'aria-controls': bid }, 'Les hele beskrivelsen');
      knapp.addEventListener('click', () => {
        const apen = knapp.getAttribute('aria-expanded') !== 'true';
        p.classList.toggle('k-kortet', !apen);
        knapp.setAttribute('aria-expanded', String(apen));
        knapp.textContent = apen ? 'Vis kortere beskrivelse' : 'Les hele beskrivelsen';
      });
      // Knappen trengs bare når teksten faktisk er kortet. Måles på nytt hver gang avsnittet endrer størrelse
      // (smalere vindu, zoom, snudd telefon), så knappen kommer tilbake når teksten ikke lenger får plass.
      // Egen tekstavstand (WCAG 1.4.12) kan gi flere linjer uten at avsnittet endrer høyde. Det fanges av et usynlig mål som da blir bredere.
      const maalestokk = h('span', { class: 'k-maalestokk', 'aria-hidden': 'true' }, '0 0');
      const mal = () => {
        if (!p.isConnected || knapp.getAttribute('aria-expanded') !== 'false') return;
        knapp.hidden = p.scrollHeight <= p.clientHeight + 1;
      };
      if (typeof ResizeObserver === 'function') { const ro = new ResizeObserver(mal); ro.observe(p); ro.observe(maalestokk); }
      else requestAnimationFrame(() => requestAnimationFrame(mal));
      if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(mal); // ny skrift kan bryte teksten annerledes
      beskrEl.push(knapp, maalestokk);
    }
  }

  // Tjenesteeieren som lenke (uten org.nr. og kode), med «Gjelder for» som ikoner til høyre.
  const eierFelt = finn('hasCompetentAuthority');
  const eier = eierFelt && eierFelt.verdi ? eierFelt.verdi : d.eier;
  const gfFelt = finn('availableForType');
  const gfKoder = gfFelt && Array.isArray(gfFelt.verdi) ? gfFelt.verdi.map((k) => k.kode) : t.gjelderFor;
  const eierEl = !alle && (eier || (gfKoder && gfKoder.length)) ? h('div', { class: 'k-eier' },
    eier && logo(eier.id) ? h('span', { class: 'k-logo', html: logo(eier.id) }) : null,
    h('div', { class: 'k-eier-t' }, h('h3', { class: 'k-lbl' }, 'Tjenesteeier'),
      eier ? (eier.id ? h('a', { href: lenke('eier', eier.id) }, eier.navn || eier.id) : h('span', {}, eier.navn || 'Ukjent')) : h('span', {}, 'Ukjent')),
    gjelderForEl(gfKoder)) : null;

  // Én setning om hva pakken gir, med handlingsikonene foran.
  const gir = ktx.pakke && !ktx.utenfor
    ? h('p', { class: 'k-gir' }, ktx.handlinger && ktx.handlinger.length ? hlRekkeEl(ktx.handlinger, { fokus: true }) : null, h('span', {}, girTekst(ktx.pakke.navn, ktx.handlinger, true))) : null;

  const kartEl = ktx.utenTittel ? null : h('p', { class: 'til-kart' }, ktx.omrade && !ktx.utenfor
    ? h('a', { class: 'kart-lenke', href: '#/datakart?omrade=' + encodeURIComponent(ktx.omrade) + '&merk=' + encodeURIComponent('tjeneste:' + t.id).replace(/%3A/gi, ':') }, ikonEl('kart'), h('span', {}, 'Vis som figur'))
    : kartLenkeEl('tjeneste', t.id));

  const panel = h('div', { class: 'panel k-kort' },
    topplinje,
    ktx.utenTittel
      ? h('h2', { class: 'panel-tittel panel-tittel-liten', lang: 'nb' }, 'Detaljer')
      : h('h2', { class: 'panel-tittel', tabindex: '-1', lang: paaNorsk(t.id) ? 'no' : null }, tittel),
    beskrEl,
    slikEl,
    nivaEl(t, gfKoder, alle, nr),
    eierEl,
    gir,
    alle && avvik.length ? h('div', { class: 'varsel k-avvik' }, ikonEl('info'), h('span', {}, avvik.join(' '))) : null,
    kartEl,
    ktx.pakke && ktx.utenfor ? h('p', { class: 'varsel' }, ikonEl('info'), h('span', {}, ktx.utenfor)) : null,
    kilde,
    alle ? h('dl', { class: 'egenskaper' }, rader.map(feltRad)) : null);

  let ogsa = null;
  if (ktx.pakke) {
    const pakker = d.gisAv.pakker.filter((p) => p.id !== ktx.pakke.id);
    const roller = sRoller;
    const ogsaAntall = pl(pakker.length, 'tilgangspakke', 'tilgangspakker') + (roller.length ? ' · ' + pl(roller.length, 'rolle', 'roller') : '');
    const pRader = pakker.map((p) => { const k = pakkeType(p); return ogsaRad(lenke('pakke', p.id, t.id), k, p.navn, p.handlinger, tilstand.omradeNavn[p.omrade] || ''); });
    // Registeret rollen er fra (visningskilde): Privatperson står med kilde «Altinn 3» i rollelisten, men følger av Folkeregisteret.
    const rRader = roller.map((r) => { const k = rolleType(r); const kilde = r.visningskilde || (k === 'privatperson' ? 'Folkeregisteret' : r.kilde || '');
      return ogsaRad(lenke('rolle', r.id), k, r.navn, r.handlinger, kilde, rolleEtikett(r)); });
    ogsa = h('section', { class: 'ogsa k-ogsa', 'aria-labelledby': 'ogsa-t' },
      h('div', { class: 'ogsa-hode' }, h('h3', { id: 'ogsa-t' }, 'Gis også av'), h('span', { class: 'tall', html: tallmerker(ogsaAntall) })),
      pakker.length
        ? [h('h4', {}, 'Tilgangspakker'), tettListe(pRader, 'k-ogsa-p-' + nr, alle)]
        : h('p', {}, 'Ingen andre tilgangspakker gir denne tjenesten med innstillingene du har valgt.'),
      roller.length ? [h('h4', {}, 'Roller'), tettListe(rRader, 'k-ogsa-r-' + nr, alle)] : null);
  }

  const andre = alle && regler && regler.verdi && regler.verdi.rader && regler.verdi.rader.length
    ? h('section', { class: 'andre', 'aria-labelledby': 'andre-t' },
      h('div', { class: 'ogsa-hode' }, h('h3', { id: 'andre-t' }, regler.etikett || 'Andre subjekter i reglene'), h('span', { class: 'tall', html: tallmerker(fmt(regler.verdi.rader.length)) })),
      h('p', { class: 'andre-forklaring' }, 'Subjekter i policy-reglene som verken er tilgangspakker eller rollekoder, for eksempel organisasjon, partstype eller tilgangsliste.'),
      tabellEl(regler.etikett || 'Andre subjekter i reglene', regler.verdi, ['Verdi']))
    : null;
  // Rollekoder i reglene som ikke er noe man tildeles eller har (tekniske koblinger, interne koder og koder som ikke finnes i
  // Altinn). De står ikke i «Gis også av», men vises her under «Alle», med hva de er.
  const skjulteR = d.gisAv.roller.filter((r) => r.skjult);
  const andreKoder = alle && skjulteR.length
    ? h('section', { class: 'andre', 'aria-labelledby': 'andre-r-t' },
      h('div', { class: 'ogsa-hode' }, h('h3', { id: 'andre-r-t' }, 'Andre rollekoder i reglene'), h('span', { class: 'tall', html: tallmerker(fmt(skjulteR.length)) })),
      h('p', { class: 'andre-forklaring' }, 'Koder i tjenestens regler som ikke er noe man tildeles eller har: tekniske koblinger i Altinn, interne koder og koder som ikke finnes i Altinn. De gir ingen tilgang du kan be om eller dele ut.'),
      tabellEl('Andre rollekoder i reglene', { kolonner: ['Kode', 'Hva det er', 'Merknad'], rader: skjulteR.map((r) => [r.id, rolleEtikett(r),
        r.troligFeil ? (r.tilsvarendePakke ? `Trolig feil i tjenestens regel: id-en til tilgangspakken «${r.tilsvarendePakke}» er brukt som rollekode` : 'Trolig feil i tjenestens regel: koden finnes ikke i Altinn') : '']) }, ['Kode']))
    : null;

  // «N opplysninger til: versjon, datoer, …» med «Vis alle» nederst i «Sentrale».
  let rest = null;
  if (!alle) {
    const skjulte = rader.filter((x) => !SENTRALE_FELT.has(x.felt));
    const n = skjulte.length + (regler && regler.verdi && regler.verdi.rader && regler.verdi.rader.length ? 1 : 0);
    const har = new Set([...skjulte.map((x) => x.felt), ...(regler ? ['regler'] : [])]);
    const kat = REST_KATEGORI.filter(([felt]) => felt.some((f) => har.has(f))).map(([, navn]) => navn);
    const visteFelt = new Set(REST_KATEGORI.flatMap(([felt]) => felt));
    const flere = kat.length > 5 || [...har].some((f) => !visteFelt.has(f));
    rest = h('p', { class: 'k-rest' },
      h('span', {}, n ? `${pl(n, 'opplysning', 'opplysninger')} til${kat.length ? ': ' + kat.slice(0, 5).join(', ') + (flere ? ' …' : '') : ''}` : 'Alle opplysninger, også hele posten fra kilden'),
      h('button', { type: 'button', class: 'k-mer', 'data-kort': 'alle' }, 'Vis alle'));
  }

  const rot = h('div', { class: 'inn k-inn' + (alle ? ' k-alle' : ' k-sentrale'), lang: 'nb' });
  // Henter hele posten (?alle=1). Feiler det, får «Alle data» en feilmelding med «Prøv igjen» i stedet for «Henter …».
  const medRaa = async () => {
    rot.setAttribute('aria-busy', 'true');
    let ny;
    try { ny = await hentTjeneste(t.id); } catch { ny = null; }
    rot.removeAttribute('aria-busy');
    return ny && ny.raa ? ny : { ...d, raaFeil: true };
  };
  const tegnPaNytt = (ny, fokusSel) => {
    if (!rot.isConnected) return null;
    const nytt = tjenestePanel(ny, ktx);
    rot.replaceWith(nytt);
    const mal = fokusSel && nytt.querySelector(fokusSel);
    holdKort();
    if (mal) { // vanlig focus() hopper til toppen av siden når kortet er sticky
      mal.focus({ preventScroll: true });
      const m = mal.getBoundingClientRect();
      if (m.top < 0 || m.bottom > innerHeight) window.scrollBy(0, m.top - 16);
    }
    return nytt;
  };
  const bytt = async (verdi, fokus) => {
    if (tilstand.kort === verdi) return;
    tilstand.kort = verdi;
    lagre(NOKLER.kort, verdi);
    const ny = verdi === 'alle' && !d.raa ? await medRaa() : d;
    if (!tegnPaNytt(ny, `.k-bryter button[data-kort="${fokus || verdi}"]`)) return;
    meld(verdi === 'alle'
      ? (ny.raaFeil ? 'Viser alle opplysninger om tjenesten, men hele posten fra kilden kunne ikke hentes.' : 'Viser alle opplysninger om tjenesten.')
      : 'Viser de sentrale opplysningene om tjenesten.');
  };
  const provIgjen = async () => {
    const ny = await medRaa();
    if (tegnPaNytt(ny, ny.raaFeil ? '.alle-data .ad-prov' : '.alle-data .ad-knapper button')) meld(ny.raaFeil ? 'Hele posten kunne fortsatt ikke hentes.' : 'Hentet hele posten.');
  };
  const bryter = h('span', { class: 'segment k-bryter', role: 'group', 'aria-label': 'Opplysninger om tjenesten' },
    [['sentrale', 'Sentrale data'], ['alle', 'Alle data']].map(([v, navn]) => h('button', { type: 'button', 'data-kort': v, 'aria-pressed': String(tilstand.kort === v), onclick: () => bytt(v) }, navn)));
  if (rest) rest.querySelector('button').addEventListener('click', () => bytt('alle', 'alle'));
  panel.prepend(bryter);
  rot.append(...[
    ktx.utenTittel ? null : h('div', { class: 'etikett k-etikett' }, h('span', { class: 'k-etikett-t' }, h('span', { html: etikettLedd([['tjeneste', 'Tjeneste']]) }), pos)), // tjenestesiden har etiketten øverst
    panel, ogsa, andre, andreKoder, rest,
    alle ? alleDataEl(d, provIgjen) : null].filter(Boolean));
  return rot;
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
function alleDataEl(d, provIgjen = null) {
  const raa = d.raa;
  if (!raa) {
    return h('section', { class: 'alle-data', 'aria-labelledby': 'ad-t' }, h('div', { class: 'ad-hode' }, h('h3', { id: 'ad-t' }, 'Alle data'),
      d.raaFeil
        ? [h('p', { class: 'varsel ad-feil', role: 'alert' }, ikonEl('info'), h('span', {}, 'Hele posten fra kilden kunne ikke hentes. Sjekk nettforbindelsen og prøv igjen.')),
          provIgjen ? h('p', { class: 'ad-knapper' }, h('button', { type: 'button', class: 'knapp sekundar liten ad-prov', onclick: provIgjen }, 'Prøv igjen')) : null]
        : h('p', { class: 'ad-tekst' }, 'Henter hele posten …')));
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
/** Det rapportene trenger fra tilganger.no: handlingsnavn, områdenavn, «Data hentet …» og kildene. */
function rapportKontekst() {
  return { hl: hlNavn, omradeNavn: (id) => tilstand.omradeNavn[id] || id || '', hentet: hentetTekst(tilstand.meta && tilstand.meta.hentet),
    utvalg: filterTekst().replace(/^./, (c) => c.toUpperCase()), kilder: (tilstand.meta && tilstand.meta.kilder) || [] };
}
/** Bygger rapportmodellen for et objekt i listevisningen (pakke, tjeneste, rolle, eier eller fullmaktsområde), eller null. */
async function rapportModell(R, type, id) {
  const x = rapportKontekst();
  if (type === 'pakke') return R.modellPakke(await api('pakke/' + encodeURIComponent(id)), x);
  if (type === 'tjeneste') return R.modellTjeneste(await hentTjeneste(id), x);
  if (type === 'rolle') return R.modellRolle(await api('rolle/' + encodeURIComponent(id)), x);
  if (type === 'eier') return R.modellEier(await api('eier/' + encodeURIComponent(id)), x);
  if (type === 'sammenligning') {
    const [a, b] = await Promise.all(id.split('~').map(hentHelPakke));
    return R.modellSammenligning(a, b, sammenlignPakker(a, b), x);
  }
  if (type === 'omrade') {
    const o = (tilstand.omrader || []).find((y) => y.id === id);
    return o ? R.modellOmrade(o, x) : null;
  }
  return null;
}
async function apneRapportFor(knapp) {
  const nr = tilstand.teller;
  knapp.setAttribute('aria-busy', 'true');
  try {
    const R = await lastRapport();
    const m = await rapportModell(R, knapp.dataset.rapport, knapp.dataset.rapportId);
    if (m && nr === tilstand.teller && knapp.isConnected) R.apneRapport(m);
  } catch (f) {
    meld('Kunne ikke lage rapporten. ' + (f && f.message ? f.message : ''));
  } finally { knapp.removeAttribute('aria-busy'); }
}
/** Rapport fra Datakart: for det valgte objektet når det er en pakke, tjeneste, rolle, eier eller et fullmaktsområde, ellers for utsnittet;
 *  i begge tilfeller med PNG og SVG av kartet (eller av grafen i «Velg klynge» når den er åpen). */
async function apneKartRapport(knapp) {
  if (!kart.inst) return;
  const nr = tilstand.teller;
  knapp.setAttribute('aria-busy', 'true');
  try {
    const R = await lastRapport();
    const v = kart.inst.valgt();
    const rot = $('#kart-rot');
    const tekstAv = (sel) => ((rot.querySelector(sel) || {}).textContent || '').trim();
    let m = v ? await rapportModell(R, v.type, v.id) : null;
    if (!m) {
      const vis = [...rot.querySelectorAll('.kart-vis .kart-bryter[aria-pressed="true"]')].map((b) => b.textContent.trim()).join(', ');
      m = R.modellKart({ id: v ? v.type + '-' + v.id : 'utsnitt', tittel: tekstAv('.kart-sti-valgt') ? 'Figurer: ' + tekstAv('.kart-sti-valgt') : 'Figurer', valgt: tekstAv('.kart-sti-valgt'), status: tekstAv('.kart-status'), vis }, rapportKontekst());
    }
    const graf = () => rot.querySelector('.kart-kl .kart-panel-innhold > div');
    if (nr !== tilstand.teller) return;
    R.apneRapport(m, {
      bilde: () => graf() || rot.querySelector('.kart-flate'),
      utelat: '.kart-skuff, .kart-tip, .kart-lp, .kart-oy-tip',
      bildeNavn: 'Figurer – ' + (tekstAv('.kart-sti-valgt') || 'utsnitt'),
      bildeEtikett: graf() ? 'Bilde av grafen' : 'Bilde av kartet',
    });
  } catch (f) {
    meld('Kunne ikke lage rapporten. ' + (f && f.message ? f.message : ''));
  } finally { knapp.removeAttribute('aria-busy'); }
}
/** Rapport fra klyngeoversikten eller «Hvem eier hva» (knappen i oversiktens topplinje): tabellene for visningen som vises,
 *  og PNG og SVG av treet (i full størrelse) eller av rutenettet. Innholdet lages av Oversikt.rapport() i kart.js. */
async function apneOversiktRapport(knapp) {
  if (!kart.ov) return;
  const nr = tilstand.teller;
  knapp.setAttribute('aria-busy', 'true');
  try {
    const R = await lastRapport();
    const r = kart.ov.rapport();
    if (!r) { meld('Det er ingenting å lage rapport av med innstillingene dine.'); return; }
    if (nr !== tilstand.teller) return;
    R.apneRapport(R.modellOversikt(r.info, rapportKontekst()), { bilde: r.bilde, bildeOppsett: r.oppsett, utelat: r.utelat, pseudo: r.pseudo, bildeNavn: r.bildeNavn, bildeEtikett: r.bildeEtikett });
  } catch (f) {
    meld('Kunne ikke lage rapporten. ' + (f && f.message ? f.message : ''));
  } finally { knapp.removeAttribute('aria-busy'); }
}

/** #/omrade/{id}: fullmaktsområdet med pakkene (med innstillingene), og lenke til datakartet. */
async function visOmrade(rute, nr) {
  const o = tilstand.omrader.find((x) => x.id === rute.id);
  if (!o) {
    const f = new Error('Fullmaktsområdet finnes ikke, eller er skjult med innstillingene dine.');
    f.status = 404;
    throw f;
  }
  const nTj = o.pakker.reduce((n, p) => n + p.antallTjenester, 0);
  $('#innhold').innerHTML = `<div class="inn">
${etikettLinje(['omrade', 'Fullmaktsområde'], gruppeLedd(o.gruppetype), [null, o.gruppe])}
<h1 class="h1" tabindex="-1">${esc(o.navn)}</h1>
<p class="til-kart">${kartLenke('omrade', o.id)}${folgKnapper('omrade', o.id)}${rapportKnapp('omrade', o.id)}</p>
${fakta([[o.pakker.length, o.pakker.length === 1 ? 'Tilgangspakke' : 'Tilgangspakker'], [nTj, 'Tjenester i pakkene (med gjentak)']])}
<div id="nytt"></div>
<section class="kort" aria-labelledby="op-t"><div class="kort-hode"><h2 id="op-t">Tilgangspakker</h2><span class="sum">${tallmerker(pl(o.pakker.length, 'pakke', 'pakker'))}</span></div>
${o.pakker.length ? `<ul class="radliste">${o.pakker.map((p) => `<li><a class="rad" href="${lenke('pakke', p.id)}">${radInn('pakke', `<span class="rad-tekst"><span class="rad-tittel">${esc(p.navn)}</span><span class="rad-under">${pl(p.antallTjenester, 'tjeneste', 'tjenester')}</span></span>`)}</a></li>`).join('')}</ul>` : `<p class="mer">Ingen pakker med innstillingene du har valgt. ${esc(tipsFiltre())}</p>`}
</section></div>`;
  $('#hoyre').innerHTML = '';
  tegnSmuler([{ tekst: 'Fullmaktsområder', href: '#/omrader' }, ...[Object.fromEntries(OMRADE_HOVED)[o.gruppetype], o.gruppe].filter(Boolean).map((n) => ({ tekst: n, href: nivaLenke(n) })), { tekst: o.navn }]);
  fyllNytt(nr, 'omrade', o.id, o.pakker.map((p) => p.id));
}

async function visTjeneste(rute, nr) {
  const d = await hentTjeneste(rute.id);
  if (nr !== tilstand.teller) return;
  const t = d.tjeneste;
  const roller = synligeRoller(d.gisAv.roller);
  const handlinger = new Set([...d.gisAv.pakker, ...roller].flatMap((x) => x.handlinger));
  $('#innhold').innerHTML = `<div class="inn">
${etikettLinje(['tjeneste', 'Tjeneste'], ...(d.eier ? [['eier', d.eier.navn, d.eier.id && lenke('eier', d.eier.id)]] : []))}
<h1 class="h1" tabindex="-1">${tjTittel(t)}${enkMerke(t.enkeltvis, { fokus: true })}</h1>
${t.beskrivelse ? `<p class="ingress"${d.paaBokmaal ? ' lang="no"' : ''}>${esc(t.beskrivelse)}</p>` : ''}
${d.paaBokmaal ? `<p class="sprak-info">${ikon.info}<span>Teksten vises på bokmål fordi tjenesteeieren ikke har lagt den inn på nynorsk.</span></p>` : ''}
${t.synlig === false ? `<p class="varsel">${ikon.info}<span>Tjenesten er merket som «ikke synlig» i Altinns tjenesteregister.</span></p>` : ''}
<p class="til-kart">${kartLenke('tjeneste', t.id)}${folgKnapper('tjeneste', t.id)}${rapportKnapp('tjeneste', t.id)}</p>
${fakta([[d.gisAv.pakker.length, 'Tilgangspakker'], [roller.length, 'Roller med direkte tilgang'], [handlinger.size, 'Ulike handlinger'], [t.enkeltvis ? 'Ja' : 'Nei', 'Kan delegeres enkeltvis', true, t.enkeltvis ? '#/enkelttilganger' : null]])}
<section class="kort" aria-labelledby="gp-t"><div class="kort-hode"><h2 id="gp-t">Gis av tilgangspakker</h2><span class="sum">${tallmerker(pl(d.gisAv.pakker.length, 'pakke', 'pakker'))}</span>${forklaring}</div>
${d.gisAv.pakker.length ? `<ul class="radliste">${d.gisAv.pakker.map((p) => `<li><a class="rad" href="${lenke('pakke', p.id, t.id)}">${radInn('pakke', `<span class="rad-tekst"><span class="rad-tittel">${esc(p.navn)}</span><span class="rad-under">${esc(tilstand.omradeNavn[p.omrade] || p.omrade)}</span></span>${hlBrikker(p.handlinger, girTekst(p.navn, p.handlinger))}`)}</a></li>`).join('')}</ul>` : `<p class="mer">Ingen tilgangspakker gir denne tjenesten med innstillingene du har valgt.</p>`}
</section>
${roller.length ? `<section class="kort" aria-labelledby="gr-t"><div class="kort-hode"><h2 id="gr-t">Roller med direkte tilgang</h2><span class="sum">${tallmerker(pl(roller.length, 'rolle', 'roller'))}</span></div>
<ul class="radliste">${roller.map((r) => `<li><a class="rad" href="${lenke('rolle', r.id)}">${radInn(rolleType(r), `<span class="rad-tekst" title="${esc(rolleEtikett(r))}"><span class="rad-tittel">${esc(r.navn)}</span><span class="rad-under">${esc(r.visningskilde || r.kilde)}</span></span>${hlBrikker(r.handlinger, girTekst(r.navn, r.handlinger))}`)}</a></li>`).join('')}</ul></section>` : ''}
<div id="nytt"></div>
</div>`;
  const spor = sporing(d.gisAv.pakker, roller);
  if (spor) $('#innhold .inn').append(spor);
  $('#hoyre').replaceChildren(tjenestePanel(d, { utenTittel: true }));
  tegnSmuler([d.eier ? { tekst: d.eier.navn, href: lenke('eier', d.eier.id) } : { tekst: 'Tjenester', href: '#/tjenester' }, { tekst: t.tittel, no: paaNorsk(t.id) }]);
  fyllNytt(nr, 'tjeneste', t.id, [], d.detaljer);
}

/* ---------- sporing: rolle → tilgangspakke → tjeneste, på siden for en tjeneste ---------- */
const SPOR_MAKS = 8;
/** En oppreist telefon (stiplet) som snus til liggende. */
const SNU_TELEFON = '<svg aria-hidden="true" width="72" height="52" viewBox="0 0 72 52" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="23" height="42" rx="4" stroke-dasharray="3 4"></rect><rect x="29" y="26" width="40" height="23" rx="4" fill="var(--surface)"></rect><path d="M64 34v7M31 5c11-2 19 3 21 13M47 14l5 5 5-5"></path></svg>';
const sporIk = (type) => h('span', { class: 'spor-ik', 'aria-hidden': 'true', html: typeKloss(type) });
function sporSvg() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}
/** Tegner linjene i en figur. `par` er [fra, til, gjelder, stiplet]; de som gjelder, og de stiplede, tegnes øverst.
 *  Linjer fra eller til samme boks får hvert sitt feste, så de ikke ligger oppå hverandre. */
function sporStreker(svg, figur, par) {
  if (!svg.checkVisibility()) return;
  const b = figur.getBoundingClientRect(), midt = (el) => { const q = el.getBoundingClientRect(); return q.top + q.height / 2; };
  const synlige = par.filter((x) => x[0].checkVisibility() && x[1].checkVisibility());
  const pkt = (linje, ende) => {
    const q = linje[ende].getBoundingClientRect(), felles = synlige.filter((x) => x[ende] === linje[ende]).sort((x, y) => midt(x[1 - ende]) - midt(y[1 - ende]));
    const avstand = Math.min(7, (q.height - 20) / Math.max(1, felles.length - 1));
    return [q[ende ? 'left' : 'right'] - b.left, midt(linje[ende]) - b.top + (felles.indexOf(linje) - (felles.length - 1) / 2) * avstand];
  };
  svg.innerHTML = [...synlige].sort((x, y) => x[2] - y[2] || !!x[3] - !!y[3]).map((linje) => {
    const [x1, y1] = pkt(linje, 0), [x2, y2] = pkt(linje, 1), m = (x1 + x2) / 2, [, , paa, stiplet] = linje;
    return `<path class="${paa ? 'paa' : ''}${stiplet ? ' direkte' : ''}" d="M${x1} ${y1}C${m} ${y1} ${m} ${y2} ${x2} ${y2}"/>`;
  }).join('');
}
/** Flytter en kolonne ned, så den midterste av boksene står rett ved siden av den som er valgt (anker). Uten anker: vanlig plass. */
function sporVedSiden(svg, kol, anker, bokser) {
  Object.assign(kol.style, { marginTop: '', justifyContent: '' });
  if (!anker || !bokser.length || !svg.checkVisibility()) return;
  kol.style.justifyContent = 'flex-start';
  const midt = (el) => { const q = el.getBoundingClientRect(); return q.top + q.height / 2; };
  kol.style.marginTop = `${Math.max(0, midt(anker) - midt(bokser[(bokser.length - 1) >> 1]))}px`;
}
/** Kortet rundt en figur, likt på sidene for tjenester, tilgangspakker og roller. tegn(true) gjør figuren klar til nedlasting,
 *  og tegn(false) setter den tilbake. */
function sporKort(tittel, ingress, smal, tegn, ...inn) {
  const last = (format, navn) => h('button', { type: 'button', class: 'kart-lenke', onclick: (e) => lastNedSpor(kort, tegn, format, e.currentTarget) }, h('span', { class: 'ikon-boks', html: ikon.last }), h('span', {}, navn));
  const kort = h('section', { class: 'kort spor', 'aria-labelledby': 'spor-t' }, h('div', { class: 'kort-hode' }, h('h2', { id: 'spor-t' }, tittel)),
    h('p', { class: 'spor-ingress' }, ingress),
    smal ? h('p', { class: 'spor-ingress spor-smal' }, smal) : null,
    h('p', { class: 'spor-snu', html: `${SNU_TELEFON}<span>Snu telefonen for å se figuren.</span>` }), inn,
    h('p', { class: 'til-kart spor-last' }, last('png', 'Last ned bilde'), last('pdf', 'Last ned PDF')));
  return kort;
}
/** Laster ned figuren slik den er valgt nå: bare boksene og linjene som gjelder, i full bredde også på mobil. */
async function lastNedSpor(kort, tegn, format, knapp) {
  if (knapp.getAttribute('aria-busy') === 'true') return;
  knapp.setAttribute('aria-busy', 'true');
  try {
    const R = await lastRapport();
    if (!kort.isConnected) return;
    const side = $('#innhold .h1').firstChild.textContent.trim(), svar = kort.querySelector('.spor-svar').textContent, y = scrollY;
    const valg = [...kort.querySelectorAll('[aria-pressed="true"]:not([data-hl=""])')].map((e) => (e.querySelector('.spor-navn') || e).textContent);
    const ekstra = [h('p', { class: 'spor-fil-tittel' }, side), h('p', { class: 'spor-fil-kilde' }, ['tilganger.no', hentetTekst(tilstand.meta && tilstand.meta.hentet)].filter(Boolean).join(' · '))];
    let svg;
    kort.classList.add('spor-eksport'); // alt til og med finally skjer i samme oppgave, så ingenting av dette vises på skjermen
    kort.querySelector('.kort-hode').after(ekstra[0]);
    kort.append(ekstra[1]);
    try {
      tegn(true);
      for (const b of kort.querySelectorAll('[data-til]')) { ekstra.push(h('p', { class: 'spor-til' }, b.dataset.til)); b.after(ekstra[ekstra.length - 1]); }
      svg = R.svgFraElement(kort, { tittel: `${side}. ${svar}` });
    } finally {
      for (const e of ekstra) e.remove();
      kort.classList.remove('spor-eksport');
      tegn(false);
      window.scrollTo({ top: y, behavior: 'instant' });
    }
    const navn = R.filnavnFor({ type: 'figur', id: [side, ...valg].join(' ') }, format);
    const r = await R.lastNedFil(navn, format === 'pdf' ? await R.pdfFraSvg(svg, side) : await R.pngFraSvg(svg), format === 'pdf' ? 'application/pdf' : 'image/png');
    meld(r === 'lagret' ? `${navn} er lastet ned.` : r === 'avslatt' ? 'Nedlastingen ble avbrutt.' : 'Kunne ikke laste ned filen.');
  } catch { meld('Kunne ikke laste ned filen.'); } finally { knapp.removeAttribute('aria-busy'); }
}
/** Knapp som går til hele listen lenger ned på siden. */
const sporTilListe = (id, tekst) => h('button', { type: 'button', class: 'knapp liten', onclick: () => { const t = $('#' + id); t.tabIndex = -1; t.focus({ preventScroll: true }); t.scrollIntoView(); } }, tekst);

/** Figuren på siden for en tilgangspakke: hvem som får den, pakken og tjenestene. Boksene er lenker. Null når ingen får pakken,
 *  eller innstillingene skjuler alle tjenestene. På smal plass vises bare hvem; tjenestene står i listen under. */
function sporPakke(d) {
  const pk = d.pakke, tj = d.tilganger, vo = d.vergemalsomrade;
  const boks = (href, type, navn) => h('a', { class: 'spor-node', href }, sporIk(type), h('span', {}, navn));
  const deles = !vo && !d.roller.length;
  const hvem = vo ? [h('div', { class: 'spor-node spor-fast' }, sporIk('vergemal'), h('span', {}, vo.navn))]
    : d.roller.length ? d.roller.map((r) => boks(lenke('rolle', r.id), rolleType(r) || 'rolle', r.navn))
      : (pk.delegerbarAvHovedadministrator || d.delegerbarAvHovedadministrator) && pk.kanTildeles !== false ? [boks(lenke('pakke', 'hovedadministrator'), 'pakke', 'Hovedadministrator')] : [];
  if (!hvem.length || !tj.length) return null;
  if (deles) hvem[0].classList.add('spor-direkte');
  const handlinger = kSorterHl([...new Set(tj.flatMap((t) => t.handlinger))]);
  let hl = '';
  const har = (t) => !hl || t.handlinger.includes(hl);
  const segment = h('div', { class: 'segment', role: 'group', 'aria-label': 'Handling' },
    ['', ...handlinger].map((x) => h('button', { type: 'button', 'data-hl': x, onclick: () => { hl = x; tegn(); } }, x ? hlNavn(x) : 'Alle')));
  const svar = h('p', { class: 'spor-svar', 'aria-live': 'polite' });
  const maal = h('div', { class: 'spor-maal' }, sporIk('pakke'), 'Pakken');
  const el = new Map();
  const tjListe = h('div', { class: 'spor-kol' });
  const svg = sporSvg();
  const figur = h('div', { class: 'spor-figur spor-pakke' }, svg,
    h('div', { class: 'spor-kol spor-kol-roller' }, h('h3', {}, vo ? 'Vergemålsområde' : deles ? 'Kan deles ut av' : hvem.length === 1 ? 'Rolle' : 'Roller'), hvem),
    h('div', { class: 'spor-kol spor-kol-maal' }, maal), tjListe);
  const linjer = () => sporStreker(svg, figur, [...hvem.map((x) => [x, maal, true, deles]), ...[...el].map(([t, x]) => [maal, x, har(t)])]);
  function tegn() {
    const vis = [...tj.filter(har), ...tj.filter((t) => !har(t))].slice(0, tj.length <= SPOR_MAKS + 1 ? undefined : SPOR_MAKS); // de som gjelder, først
    el.clear();
    for (const t of vis) {
      const x = h('a', { class: 'spor-node', href: lenke('pakke', pk.id, t.tjeneste.id) }, h('span', { class: 'spor-navn' }, sporIk('tjeneste'), h('span', { lang: paaNorsk(t.tjeneste.id) ? 'no' : null }, t.tjeneste.tittel)), h('span', { class: 'spor-hl', html: hlBrikker(t.handlinger) }));
      x.classList.toggle('av', !har(t));
      el.set(t, x);
    }
    tjListe.replaceChildren(h('h3', {}, 'Tjenester'), ...el.values(), ...(vis.length < tj.length ? [sporTilListe('tilg-t', `Se alle ${fmt(tj.length)} tjenester`)] : []));
    const rest = tj.filter(har).length - vis.filter(har).length;
    if (rest) tjListe.lastChild.dataset.til = `og ${fmt(rest)} til`;
    for (const b of segment.children) b.setAttribute('aria-pressed', String(b.dataset.hl === hl));
    const alle = pl(tj.length, 'tjeneste', 'tjenester');
    svar.textContent = hl ? `Pakken gir lov til å ${hlSetning([hl])} i ${fmt(tj.filter(har).length)} av ${alle}.`
      : vo ? `Vergen får pakken automatisk. Den gir tilgang til ${alle}.`
        : deles ? `Ingen får pakken automatisk. Den må deles ut, og gir tilgang til ${alle}.`
          : `${pl(hvem.length, 'rolle', 'roller')} får pakken automatisk. Den gir tilgang til ${alle}.`;
    linjer();
  }
  tegn();
  new ResizeObserver(linjer).observe(figur);
  return sporKort('Slik får noen tilgangspakken', handlinger.length > 1 ? 'Velg en handling for å se hvilke tjenester den gjelder.' : 'Fra den som får pakken, til tjenestene den gir tilgang til.', '', linjer,
    handlinger.length > 1 ? h('div', { class: 'spor-valg' }, segment) : null, svar, figur);
}

/** Figuren på siden for en rolle: rollen, fullmaktsområdene (og direkte tilgang) og innholdet i det som er valgt. Null når rollen ikke gir noe. */
function sporRolle(d) {
  const r = d.rolle, nt = d.antall.direkteTilganger;
  const omr = new Map();
  for (const p of d.pakker) omr.set(p.omrade, [...(omr.get(p.omrade) || []), p]);
  const veier = [...omr].map(([id, l]) => ({ navn: tilstand.omradeNavn[id] || id, antall: l.length, type: 'pakke', inn: l.map((p) => [lenke('pakke', p.id), p.navn]) })).sort((a, b) => b.antall - a.antall);
  const antallOmr = veier.length;
  if (nt) veier.push({ navn: 'Direkte fra rollen', antall: nt, type: 'tjeneste', direkte: true, inn: d.direkteTilganger.map((t) => [lenke('tjeneste', t.tjeneste.id), t.tjeneste.tittel, paaNorsk(t.tjeneste.id)]) });
  if (!veier.length) return null;
  let valgt = veier[0], alle = antallOmr <= SPOR_MAKS + 1;
  const tell = (v) => (v.direkte ? pl(v.antall, 'tjeneste', 'tjenester') : pl(v.antall, 'tilgangspakke', 'tilgangspakker'));
  const svar = h('p', { class: 'spor-svar', 'aria-live': 'polite' });
  const maal = h('div', { class: 'spor-maal' }, sporIk(rolleType(r) || 'rolle'), 'Rollen');
  const el = new Map(veier.map((v) => [v, h('button', { type: 'button', class: `spor-node${v.direkte ? ' spor-direkte' : ''}`, onclick: () => { valgt = v; tegn(); } },
    h('span', { class: 'spor-navn' }, v.direkte ? null : sporIk('omrade'), h('span', {}, v.navn)), h('span', { class: 'spor-roller' }, tell(v)))]));
  const visAlle = h('button', { type: 'button', class: 'knapp liten', onclick: () => { alle = true; tegn(); el.get(veier[SPOR_MAKS]).focus(); } }, `Vis alle ${fmt(antallOmr)} fullmaktsområder`);
  const innhold = h('div', { class: 'spor-kol spor-kol-inn' });
  const svg = sporSvg();
  const figur = h('div', { class: 'spor-figur spor-rolle' }, svg, h('div', { class: 'spor-kol spor-kol-maal' }, maal),
    h('div', { class: 'spor-kol' }, h('h3', {}, antallOmr ? 'Fullmaktsområder' : 'Tilgang'), [...el.values()], visAlle), innhold);
  let bokser = [];
  const linjer = () => {
    sporVedSiden(svg, innhold, el.get(valgt), bokser);
    sporVedSiden(svg, maal.parentElement, el.get(valgt), [maal]);
    sporStreker(svg, figur, [...[...el].filter(([, x]) => !x.hidden).map(([v, x]) => [maal, x, v === valgt, v.direkte]), ...bokser.map((x) => [el.get(valgt), x, true, valgt.direkte])]);
  };
  function tegn() {
    visAlle.hidden = alle;
    veier.forEach((v, i) => {
      const x = el.get(v);
      x.hidden = !alle && !v.direkte && i >= SPOR_MAKS;
      x.classList.toggle('av', v !== valgt);
      x.setAttribute('aria-pressed', String(v === valgt));
    });
    const vis = valgt.direkte ? valgt.inn.slice(0, SPOR_MAKS) : valgt.inn; // et område har høyst rundt 20 pakker, direkte tilgang kan være flere hundre tjenester
    bokser = vis.map(([href, navn, no]) => h('a', { class: 'spor-node', href }, h('span', { class: 'spor-navn' }, sporIk(valgt.type), h('span', { lang: no ? 'no' : null }, navn))));
    innhold.replaceChildren(h('h3', {}, valgt.direkte ? 'Tjenester' : 'Tilgangspakker'), ...bokser, ...(vis.length < valgt.antall ? [sporTilListe('rd-t', `Se alle ${tell(valgt)}`)] : []));
    if (vis.length < valgt.antall) innhold.lastChild.dataset.til = `og ${fmt(valgt.antall - vis.length)} til`;
    svar.textContent = valgt.direkte ? `${r.navn} får ${tell(valgt)} direkte, uten tilgangspakke.` : `${r.navn} får ${tell(valgt)} i området ${valgt.navn}.`;
    linjer();
  }
  tegn();
  new ResizeObserver(linjer).observe(figur);
  return sporKort('Dette får rollen automatisk', antallOmr ? 'Velg et fullmaktsområde for å se tilgangspakkene.' : 'Tjenestene rollen gir tilgang til.', '', linjer, svar, figur);
}

/** Figuren «Slik får noen tilgangen», eller null når verken pakker eller roller gir tjenesten. Rollene er knapper til venstre, og
 *  pakkene står i midten. Roller med direkte tilgang samles i én boks per sett med handlinger. På smal plass faller linjene og rollekolonnen
 *  bort (container query i app.css), og boksene viser rollene som tekst. */
function sporing(pakker, direkte) {
  if (!pakker.length && !direkte.length) return null;
  const grupper = new Map();
  for (const r of direkte) {
    const k = kSorterHl(r.handlinger).join();
    if (!grupper.has(k)) grupper.set(k, { navn: 'Direkte fra rollen', handlinger: r.handlinger, roller: [], direkte: true });
    grupper.get(k).roller.push({ id: r.id, navn: r.navn });
  }
  const veier = [...pakker.map((p) => ({ ...p, roller: p.roller || [] })).sort((a, b) => b.roller.length - a.roller.length), ...grupper.values()];
  const roller = [...new Map(veier.flatMap((v) => v.roller).map((r) => [r.id, r])).values()]; // rekkefølgen følger veiene, så linjene krysser minst mulig
  const handlinger = kSorterHl([...new Set(veier.flatMap((v) => v.handlinger))]);
  let hl = '', valgt = null, alle = pakker.length <= SPOR_MAKS + 1, apen0 = alle;
  const har = (v, r) => v.roller.some((x) => x.id === r.id);

  const segment = h('div', { class: 'segment', role: 'group', 'aria-label': 'Handling' },
    ['', ...handlinger].map((x) => h('button', { type: 'button', 'data-hl': x, onclick: () => { hl = x; tegn(); } }, x ? hlNavn(x) : 'Alle')));
  const nullstill = h('button', { type: 'button', class: 'knapp liten', onclick: () => {
    const forrige = rolleEl.get(valgt) || veiEl.get(valgt);
    valgt = null;
    ordne();
    tegn();
    [segment.querySelector('[aria-pressed="true"]'), forrige, visAlle].find((e) => e.isConnected && !e.hidden).focus(); // segmentet er ikke på siden når det bare er én handling
  } }, 'Nullstill');
  const svar = h('p', { class: 'spor-svar', 'aria-live': 'polite' });
  const node = (x, ...inn) => h('button', { type: 'button', class: 'spor-node', onclick: () => { valgt = valgt === x ? null : x; if (rolleEl.has(x)) ordne(); tegn(); } }, inn);
  const rolleEl = new Map(roller.map((r) => [r, node(r, sporIk(r.id === 'privatperson' ? 'privatperson' : 'rolle'), h('span', {}, r.navn))]));
  const utenRolle = (v) => (v.via || []).includes('vergemal') ? 'Følger av vergemålsområdet' : 'Følger ikke av noen rolle';
  const veiEl = new Map(veier.map((v) => {
    const el = node(v, h('span', { class: 'spor-navn' }, v.direkte ? null : sporIk('pakke'), h('span', {}, v.navn)), h('span', { class: 'spor-hl', html: hlBrikker(v.handlinger) }),
      h('span', { class: `spor-roller${v.roller.length ? ' spor-smal' : ''}` }, v.roller.length ? (v.direkte ? '' : 'Følger av: ') + v.roller.map((r) => r.navn).join(', ') : utenRolle(v)));
    if (v.direkte) el.classList.add('spor-direkte');
    return [v, el];
  }));
  const maal = h('div', { class: 'spor-maal' }, sporIk('tjeneste'), 'Tjenesten');
  const visAlle = h('button', { type: 'button', class: 'knapp liten', onclick: () => { alle = true; tegn(); veiEl.get(veier[SPOR_MAKS]).focus(); } }, `Vis alle ${fmt(pakker.length)} tilgangspakker`);
  const svg = sporSvg();
  const figur = h('div', { class: 'spor-figur' }, svg,
    roller.length ? h('div', { class: 'spor-kol spor-kol-roller' }, h('h3', {}, 'Roller'), [...rolleEl.values()]) : null,
    h('div', { class: 'spor-kol' }, h('h3', {}, 'Tilgangspakker'), [...veiEl.values()], visAlle),
    h('div', { class: 'spor-kol spor-kol-maal' }, maal));

  /** Med en rolle valgt står veiene den gir, øverst i kolonnen, så de kan flyttes ned til rollen (sporVedSiden). */
  const ordne = () => {
    const forst = rolleEl.has(valgt) ? veier.filter((v) => har(v, valgt)) : [];
    for (const v of [...forst, ...veier.filter((x) => !forst.includes(x))]) visAlle.before(veiEl.get(v));
  };
  /** Veiene og rollene som gjelder med handlingen og boksen som er valgt. */
  const treff = () => {
    const v = veier.filter((x) => (!hl || x.handlinger.includes(hl)) && (!valgt || x === valgt || (rolleEl.has(valgt) && har(x, valgt))));
    return { v, r: roller.filter((r) => (!rolleEl.has(valgt) || r === valgt) && v.some((x) => har(x, r))) };
  };
  const setning = ({ v, r }) => {
    const gjor = hl ? hlSetning([hl]) : 'bruke tjenesten';
    const p = v.filter((x) => !x.direkte), dir = v.length > p.length;
    if (rolleEl.has(valgt)) {
      if (!v.length) return `${valgt.navn} kan ikke ${gjor}.`;
      return `${valgt.navn} kan ${gjor} ${[p.length ? `via ${p.length > 3 ? `${fmt(p.length)} tilgangspakker` : p.map((x) => x.navn).join(' og ')}` : '', dir ? 'direkte fra rollen' : ''].filter(Boolean).join(', og ')}.`;
    }
    if (valgt) {
      if (!v.length) return `${valgt.navn} gir ikke lov til å ${gjor}.`;
      return `${valgt.navn} gir lov til å ${gjor}. ${valgt.direkte ? `Gjelder ${pl(r.length, 'rolle', 'roller')}.` : r.length ? `${pl(r.length, 'rolle', 'roller')} får pakken automatisk.` : `${utenRolle(valgt)}.`}`;
    }
    const a = r.length ? `${fmt(r.length)} av ${pl(roller.length, 'rolle', 'roller')} kan ${gjor} automatisk.` : `Ingen roller kan ${gjor} automatisk.`;
    return a + (pakker.length ? ` ${fmt(p.length)} av ${pl(pakker.length, 'tilgangspakke', 'tilgangspakker')} gir lov til det.` : '');
  };
  function linjer(t = treff()) {
    const anker = rolleEl.get(valgt) || veiEl.get(valgt);
    if (!veiEl.has(valgt)) sporVedSiden(svg, visAlle.parentElement, rolleEl.get(valgt), veier.filter((v) => rolleEl.has(valgt) && har(v, valgt)).map((v) => veiEl.get(v))); // en valgt pakke blir stående der den er
    sporVedSiden(svg, maal.parentElement, anker, [maal]);
    const ut = [];
    for (const [v, el] of veiEl) {
      if (el.hidden) continue;
      const paa = t.v.includes(v);
      for (const r of roller) if (har(v, r)) ut.push([rolleEl.get(r), el, paa && t.r.includes(r), v.direkte]);
      ut.push([el, maal, paa, v.direkte]);
    }
    sporStreker(svg, figur, ut);
  }
  function tegn() {
    const t = treff();
    const apen = alle || rolleEl.has(valgt); // med en rolle valgt vises alle veiene, så svaret ikke viser til en skjult pakke
    visAlle.hidden = apen;
    veier.forEach((v, i) => { veiEl.get(v).hidden = !apen && v !== valgt && !v.direkte && i >= SPOR_MAKS; });
    for (const [liste, el] of [[t.r, rolleEl], [t.v, veiEl]]) {
      for (const [x, e] of el) { e.classList.toggle('av', !liste.includes(x)); e.setAttribute('aria-pressed', String(x === valgt)); }
    }
    for (const b of segment.children) b.setAttribute('aria-pressed', String(b.dataset.hl === hl));
    nullstill.hidden = !valgt;
    svar.textContent = setning(t);
    linjer(t);
  }
  tegn();
  new ResizeObserver(() => linjer()).observe(figur);
  return sporKort('Slik får noen tilgangen', 'Velg en handling, en rolle eller en tilgangspakke for å følge veien.', 'Figuren trenger en bredere skjerm. Her vises veiene som en liste.', (fil) => { if (fil) { apen0 = alle; alle = true; } else alle = apen0; tegn(); },
    h('div', { class: 'spor-valg' }, handlinger.length > 1 ? segment : null, nullstill), svar, figur);
}

/** Ikonet i en rollebrikke: ID-kort, person eller skjold etter hva rollen er (ingen for andre roller). */
const rolleIkon = (r) => typeKloss(rolleType(r));
const ETIKETT_ROLLE = { er: 'rolle', privatperson: 'privatperson', vergemal: 'vergemal' };
async function visRolle(rute, nr) {
  const d = await api('rolle/' + encodeURIComponent(rute.id));
  if (nr !== tilstand.teller) return;
  // «Rollen» er egentlig en tilgangspakke (den interne Hovedadministrator-rollen, vergemålsområder): vis pakken i stedet.
  if (d.omdiriger && d.omdiriger.type === 'pakke') { adr.erstatt(lenke('pakke', d.omdiriger.id)); return; }
  const r = d.rolle;
  const { rader, rest } = begrens(d.direkteTilganger);
  const etikett = rolleEtikett(r);
  const kilde = r.visningskilde || r.kilde || 'Ukjent';
  const hvem = denSom(r);
  // Pakkene en konkursbo-administrator får for hvert konkursbo (ikke koblet til rollen i Altinns rolleliste).
  const perBo = r.pakkerPerKonkursbo && r.pakkerPerKonkursbo.length
    ? await Promise.all(r.pakkerPerKonkursbo.map((id) => api('pakke/' + encodeURIComponent(id), { filtre: false }).then((x) => x.pakke).catch(() => ({ id, navn: id }))))
    : [];
  if (nr !== tilstand.teller) return;
  const pakkeLenker = (l) => l.map((p) => `<a href="${lenke('pakke', p.id)}">${esc(p.navn)}</a>`);
  const liste = (l) => (l.length <= 1 ? l.join('') : `${l.slice(0, -1).join(', ')} og ${l[l.length - 1]}`);
  const skjult = d.synligMedFiltre === false && !r.skjult
    ? `<p class="varsel">${ikon.info}<span>Rollen er skjult med innstillingene dine (${esc(filterTekst())}), men vises fordi du åpnet den direkte. <button type="button" class="tf-lenkeknapp" data-for-alle>Vis alt innhold</button></span></p>` : '';
  // Hva rollen betyr i Altinn, med ordlyden «Den som er oppført som …, får automatisk …».
  let hva = '';
  if (r.teknisk || (r.skjult && !hvem)) {
    hva = r.gruppe === 'pakkekode' && r.tilsvarendePakke
      ? `Dette er ikke en rolle noen kan ha. Tjenestens regel bruker id-en til tilgangspakken <a href="${lenke('pakke', r.tilsvarendePakke)}">${esc(r.tilsvarendePakke)}</a> som rollekode, så tilgangspakken gir ikke tjenesten (trolig feil i tjenestens regel).`
      : r.gruppe === 'er-relasjon' ? 'Dette er en registrering i Enhetsregisteret som beskriver forholdet mellom to enheter. Den gir ingen tilganger i Altinn.'
        : r.gruppe === 'teknisk' ? 'Dette er en teknisk kobling i Altinn, ikke noe man tildeles eller har. Se <a href="#/om/roller">Om › Roller og tilgangspakker</a>.'
        : `Dette er ikke noe man tildeles eller har.${r.troligFeil ? ' Koden finnes ikke i Altinn (trolig feil i tjenestens regel).' : ' Koden står i rollelisten eller i tjenestenes regler i Altinn.'} Se <a href="#/om/roller">Om › Roller og tilgangspakker</a>.`;
  } else if (perBo.length) {
    hva = `Bostyreren gir rollen til en medhjelper. ${esc(hvem)}, får automatisk tilgangspakkene ${liste(pakkeLenker(perBo))} for hvert konkursbo bostyreren har.`;
  } else if (hvem) {
    const np = d.pakker.length, nt = d.antall.direkteTilganger;
    const deler = [np ? (np === 1 ? 'tilgangspakken ' + pakkeLenker(d.pakker)[0] : `${fmt(np)} tilgangspakker`) : '', nt ? `direkte tilgang til ${pl(nt, 'tjeneste', 'tjenester')}` : ''].filter(Boolean);
    hva = deler.length ? `${esc(hvem)}, får automatisk ${deler.join(' og ')} i Altinn.`
      : r.gruppe === 'er' && tilstand.for === 'alle' ? `Rollen finnes i Enhetsregisteret, men den som er oppført med den, får ingen tilgangspakker eller tilganger i Altinn.`
        : `${esc(hvem)}, får ingen tilgangspakker eller direkte tilganger i Altinn med innstillingene du har valgt.`;
  }
  $('#innhold').innerHTML = `<div class="inn">
${etikettLinje([ETIKETT_ROLLE[rolleType(r)] || null, etikett])}
<h1 class="h1" tabindex="-1">${esc(r.navn)}</h1>
${skjult}
<p class="ingress">${esc(r.beskrivelse || 'Ingen beskrivelse i kilden.')}</p>
${hva ? `<p class="varsel">${ikon.info}<span>${hva}</span></p>` : ''}
${r.skjult ? '' : `<p class="til-kart">${d.pakker.length || d.antall.direkteTilganger || tilstand.for !== 'alle' ? kartLenke('rolle', r.id) : ''}${folgKnapper('rolle', r.id)}${rapportKnapp('rolle', r.id)}</p>`}
${fakta([[d.antall.pakker, 'Tilgangspakker'], [d.antall.direkteTilganger, 'Direkte tilganger'], [kilde, 'Kilde', true]])}
<div id="nytt"></div>
<div id="spor"></div>
<section class="kort" aria-labelledby="rp-t"><div class="kort-hode"><h2 id="rp-t">Tilgangspakker som følger automatisk</h2><span class="sum">${tallmerker(pl(d.pakker.length, 'pakke', 'pakker'))}</span></div>
${d.pakker.length ? `<ul class="radliste">${d.pakker.map((p) => `<li><a class="rad" href="${lenke('pakke', p.id)}">${radInn('pakke', `<span class="rad-tekst"><span class="rad-tittel">${esc(p.navn)}</span><span class="rad-under">${esc(tilstand.omradeNavn[p.omrade] || p.omrade)}</span></span>`)}</a></li>`).join('')}</ul>`
    : `<p class="mer">${perBo.length ? 'Tilgangspakkene gis for hvert konkursbo, se over.' : r.skjult ? 'Ingen. Dette er ikke noe man tildeles eller har.' : `Ingen tilgangspakker følger av ${rolleOrd(r)} med innstillingene du har valgt.`}</p>`}
</section>
<section class="kort" aria-labelledby="rd-t"><div class="kort-hode"><h2 id="rd-t">Direkte tilganger</h2><span class="sum">${tallmerker(pl(d.antall.direkteTilganger, 'tjeneste', 'tjenester'))}</span>${forklaring}</div>
${rader.length ? `<ul class="radliste">${rader.map((t) => `<li><a class="rad" href="${lenke('tjeneste', t.tjeneste.id)}">${radInn('tjeneste', `${tjTekst(t.tjeneste)}${hlBrikker(t.handlinger)}`)}</a></li>`).join('')}</ul>${visFlere(rest, d.direkteTilganger.length)}${d.antall.direkteTilganger > d.antall.vist ? `<p class="mer">Viser de første ${fmt(d.antall.vist)} av ${fmt(d.antall.direkteTilganger)}.</p>` : ''}`
    : `<p class="mer">Ingen tjenester følger direkte av ${rolleOrd(r)} med innstillingene du har valgt.</p>`}
</section></div>`;
  $('#hoyre').innerHTML = `<div class="inn"><p class="etikett"><span>${r.skjult ? SKJULT_OM[r.gruppe] || 'Om koden' : r.gruppe === 'brukertype' ? 'Om brukertypen' : 'Om rollen'}</span></p><div class="panel">
<h2 class="panel-tittel panel-tittel-liten">${esc(r.navn)}</h2><div class="panel-id mono">${esc(r.urn || r.id)}</div>
${flereOpplysninger('rolle-flere', r.troligFeil ? 3 : 2, `<dl class="egenskaper"><div class="felt-rad"><dt>Hva det er</dt><dd>${esc(etikett)}</dd></div><div class="felt-rad"><dt>Kilde</dt><dd>${esc(kilde)}</dd></div>${r.troligFeil ? '<div class="felt-rad"><dt>Merknad</dt><dd>Trolig feil i tjenestens regel</dd></div>' : ''}</dl>`)}</div></div>`;
  tegnSmuler([r.skjult ? { tekst: SKJULT_SMULE[r.gruppe] || 'Koder i reglene' } : { tekst: 'Roller', href: '#/rolleliste' }, { tekst: r.navn }]);
  const spor = r.skjult ? null : sporRolle(d);
  if (spor) $('#spor').replaceWith(spor);
  fyllNytt(nr, 'rolle', r.id);
}

async function visEier(rute, nr) {
  const d = await api('eier/' + encodeURIComponent(rute.id));
  if (nr !== tilstand.teller) return;
  const e = d.eier;
  const { rader, rest } = begrens(d.tjenester);
  $('#innhold').innerHTML = `<div class="inn">
<p class="etikett"><span class="et-ledd">${etikettIkon('eier')}<span>Tjenesteeier</span></span></p>
<div class="logo-tittel">${logo(e.id, ' logo-stor')}<h1 class="h1" tabindex="-1">${esc(e.navn)}</h1></div>
${e.orgnr ? `<p class="ingress">Organisasjonsnummer <a class="mono" href="${lenke('virksomhet', e.orgnr)}">${esc(adr.orgnr(e.orgnr))}</a></p>` : ''}
<p class="til-kart">${kartLenke('eier', e.id)}${folgKnapper('eier', e.id)}${rapportKnapp('eier', e.id)}</p>
${fakta([[d.antall.tjenester, 'Tjenester'],
    [d.tjenester.filter((t) => t.enkeltvis).length, 'Kan delegeres enkeltvis', false, '#/enkelttilganger?eier=' + encodeURIComponent(e.id)]])}
<div id="nytt"></div>
<section class="kort" aria-labelledby="et-t"><div class="kort-hode"><h2 id="et-t">Tjenester</h2><span class="sum">${tallmerker(pl(d.antall.tjenester, 'tjeneste', 'tjenester'))}</span></div>
${rader.length ? `<ul class="radliste">${rader.map((t) => `<li><a class="rad" href="${lenke('tjeneste', t.id)}">${radInn('tjeneste', `<span class="rad-tekst"><span class="rad-tittel">${tjTittel(t)}${enkMerke(t.enkeltvis)}</span><span class="rad-under mono">${esc(t.id)}</span></span><span class="rad-under">${t.antallPakker ? pl(t.antallPakker, 'pakke', 'pakker') : 'Ingen pakker'}</span>`)}</a></li>`).join('')}</ul>${visFlere(rest, d.tjenester.length)}`
    : `<p class="mer">Ingen tjenester med innstillingene du har valgt. ${esc(tipsFiltre())}</p>`}
</section></div>`;
  $('#hoyre').innerHTML = '';
  tegnSmuler([{ tekst: 'Tjenesteeiere' }, { tekst: e.navn }]);
  fyllNytt(nr, 'eier', e.id);
}

async function visSok(rute, nr) {
  const q = rute.q.trim();
  if (q.length < 2) {
    $('#innhold').innerHTML = '<div class="inn"><h1 class="h1" tabindex="-1">Søk</h1><p class="ingress">Skriv minst to tegn.</p></div>';
    $('#hoyre').innerHTML = '';
    tegnSmuler([{ tekst: 'Søk' }]);
    return;
  }
  const treff = [...samlinger(q), ...await api('sok', { ekstra: { q, grense: '200' } })];
  if (nr !== tilstand.teller) return;
  const grupper = grupperTreff(treff);
  $('#innhold').innerHTML = `<div class="inn">${etikettLinje([null, 'Søk'], filterLedd())}
<h1 class="h1" tabindex="-1">«${esc(q)}»</h1>
<p class="ingress">${treff.length ? pl(treff.length, 'treff', 'treff') + (treff.length >= 200 ? ' (viser de 200 beste)' : '') : 'Ingen treff. Prøv et annet ord.'}</p>
${sokUtvalgHtml()}
${grupper.map(([type, liste]) => `<section class="kort" aria-labelledby="s-${type}"><div class="kort-hode"><h2 id="s-${type}">${TYPENAVN[type]}</h2><span class="sum">${tallmerker(fmt(liste.length))}</span></div>
<ul class="radliste">${liste.map((x) => `<li><a class="rad" href="${treffLenke(x)}">${medRadIkon(treffType(x), `<span class="rad-tekst"><span class="rad-tittel">${treffNavn(x, q)}${enkMerke(x.enkeltvis)}</span><span class="rad-under">${esc(x.undertekst)}</span></span>`)}</a></li>`).join('')}</ul></section>`).join('')}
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
const GF_KORT = (g, grupper) => (g && g.length ? g.map((k) => GJELDER_FOR[k] || k).join(', ')
  : !grupper.length ? 'Ikke oppgitt' : grupper.length > 1 ? 'Virksomhet, Privatperson (fra pakkene)' : grupper[0] === 'Person' ? 'Privatperson (fra pakkene)' : 'Virksomhet (fra pakkene)');
/** Folding for søk i listene: små bokstaver, æ/ø/å som a/o/a. */
const fold = (x) => String(x).toLowerCase().replace(/æ/g, 'a').replace(/ø/g, 'o').replace(/å/g, 'a');
/** Tjenestene i grupper etter tilgangspakke (en tjeneste står under hver pakke som gir den) eller forbokstav. */
function ordnet(tj, etter, pakkenavn) {
  const norsk = new Intl.Collator('nb').compare;
  const m = new Map();
  for (const t of [...tj].sort((a, b) => norsk(a.tittel, b.tittel))) {
    const nokler = etter === 'pakke' ? (t.pakker.length ? t.pakker : ['']) : [/^\p{L}/u.test(t.tittel) ? t.tittel[0].toUpperCase() : ''];
    for (const k of nokler) m.set(k, [...(m.get(k) || []), t]);
  }
  return [...m].map(([k, l]) => ({ id: etter === 'pakke' ? k : '', navn: !k ? (etter === 'pakke' ? 'Ingen tilgangspakke' : 'Tall og tegn') : etter === 'pakke' ? pakkenavn[k] : k, sist: !k, tj: l }))
    .sort((a, b) => a.sist - b.sist || norsk(a.navn, b.navn));
}
/** tilganger: listen er over enkelttilganger («E» foran navnet), ellers over tjenester (dokument foran, «E» etter navnet). */
function enkListe(d, f, tilganger = false) {
  const nq = fold(f.q.trim());
  const sok = nq.length >= 2 ? nq : '';
  const passer = (t) => passerGjelder(t.grupper, f.gjelder) && (!f.mangler || t.mangler.includes(f.mangler)) && (f.vis === 'alle' || (f.vis === '1') === t.enkeltvis)
    && (!sok || fold(t.tittel).includes(sok) || fold(t.id).includes(sok));
  const eiere = d.eiere.filter((e) => !f.eier || e.id === f.eier)
    .map((e) => ({ id: e.id, navn: e.navn, tj: e.tjenester.filter(passer) })).filter((g) => g.tj.length);
  const n = eiere.reduce((s, g) => s + g.tj.length, 0);
  const eierTil = new Map(eiere.flatMap((g) => g.tj.map((t) => [t, g.navn])));
  const grupper = f.ordne ? ordnet([...eierTil.keys()], f.ordne, d.pakker) : eiere;
  const apen = !!sok || !!f.eier || grupper.length <= 3;
  const rad = (t) => `<li><a class="rad" href="${lenke('tjeneste', t.id)}">${radInn(tilganger && t.enkeltvis ? 'enkelt' : t.mangler?.includes('beskrivelse') ? 'tom' : 'tjeneste', `<span class="rad-tekst"><span class="rad-tittel">${tjTittel(t, sok ? uthev(t.tittel, f.q.trim()) : undefined)}${enkMerke(t.enkeltvis && !tilganger)}</span>
<span class="rad-under mono">${esc(t.id)}</span>${f.ordne ? `<span class="rad-under">Tjenesteeier: ${esc(eierTil.get(t))}</span>` : ''}<span class="rad-under">Gjelder for: ${esc(GF_KORT(t.gjelderFor, t.grupper))}${t.synlig === false ? ' · merket som ikke synlig i tjenesteregisteret' : ''}</span></span>
<span class="enk-status">${t.enkeltvis ? '' : '<span class="merkelapp ikke-enkeltvis">Ikke enkeltvis</span>'}<span class="rad-under">${t.antallPakker ? pl(t.antallPakker, 'pakke', 'pakker') : 'Ingen pakker'}</span></span>`)}</a></li>`;
  const html = grupper.map((g) => `<details class="kort enk-gruppe"${apen ? ' open' : ''}><summary class="kort-hode"><h2>${esc(g.navn)}</h2><span class="sum">${tallmerker(pl(g.tj.length, 'tjeneste', 'tjenester'))}</span>${f.ordne ? '' : logo(g.id)}</summary>
<ul class="radliste">${g.tj.map(rad).join('')}</ul>${!g.id ? '' : f.ordne ? `<p class="mer"><a href="${lenke('pakke', g.id)}">Tilgangspakken ${esc(g.navn)}</a></p>` : `<p class="mer"><a href="${lenke('eier', g.id)}">Alle tjenester fra ${esc(g.navn)}</a></p>`}</details>`).join('');
  const status = n ? `${pl(n, 'tjeneste', 'tjenester')} hos ${pl(eiere.length, 'tjenesteeier', 'tjenesteeiere')}` : 'Ingen tjenester passer med filteret.';
  return { html: html || `<p class="mer">Ingen tjenester passer med filteret. Prøv et annet søk${f.eier ? ' eller alle tjenesteeiere' : ''}.${tipsGjelderFor()}</p>`, status, n };
}
async function visEnkelttilganger(rute, nr) {
  const d = await api('enkelttilganger', { ekstra: { enkeltvis: 'alle' } });
  if (nr !== tilstand.teller) return;
  const f = enkFilter(rute.q);
  if (f.eier && !d.eiere.some((e) => e.id === f.eier)) {
    f.eier = '';
    // adressen skal vise det samme som skjermen
    adr.skriv(enkHash(f));
  }
  const eiere = d.eiere.filter((e) => e.id);
  $('#innhold').innerHTML = `<div class="inn">
${etikettLinje(['enkelt', 'Enkelttilganger'], filterLedd())}
<h1 class="h1" tabindex="-1">Enkelttilganger</h1>
<p class="ingress">En enkelttilgang er tilgang til én bestemt tjeneste, gitt enkeltvis i stedet for gjennom en hel tilgangspakke. Tjenester som tjenesteeieren har merket som delegerbare, kan velges og delegeres hver for seg. De kan i tillegg inngå i tilgangspakker.</p>
${fakta([[d.antall.enkeltvis, 'Kan delegeres enkeltvis'], [d.antall.ikkeEnkeltvis, 'Kan ikke delegeres enkeltvis'], [eiere.filter((e) => e.tjenester.some((t) => t.enkeltvis)).length, 'Tjenesteeiere med enkelttilganger']])}
${tilstand.for === 'alle' || !tilstand.meta.utvalg.ingen.enkelttilganger ? '' : `<p class="mer mangler">${pl(tilstand.meta.utvalg.ingen.enkelttilganger, 'enkelttilgang', 'enkelttilganger')} mangler både målgruppe og tilgangspakke, og er ikke med her. <a href="#/tjenester?vis=1&gjelder=ingen">Vis dem</a></p>`}
<form class="enk-filter" role="search" aria-label="Filtrer enkelttilganger" data-enk-filter>
<div class="enk-felt"><label for="enk-q">Søk i tjenestene</label><input id="enk-q" class="felt" type="search" autocomplete="off" spellcheck="false" placeholder="Tittel eller id" value="${esc(f.q)}"></div>
<div class="enk-felt"><label for="enk-eier">Tjenesteeier</label><select id="enk-eier" class="felt"><option value="">Alle tjenesteeiere</option>${eiere.map((e) => `<option value="${esc(e.id)}"${e.id === f.eier ? ' selected' : ''}>${esc(e.navn)}</option>`).join('')}</select></div>
<div class="enk-felt"><label for="enk-vis">Vis</label><select id="enk-vis" class="felt">${Object.entries(ENK_VIS).map(([v, t]) => `<option value="${v}"${v === f.vis ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
</form>
<p class="enk-status-linje" id="enk-status" role="status" aria-live="polite"></p>
<div id="enk-liste"></div>
</div>`;
  const tegn = () => {
    const r = enkListe(d, f, true);
    $('#enk-liste').innerHTML = r.html;
    $('#enk-status').textContent = r.status;
  };
  tegn();
  let t = 0;
  const oppdater = () => {
    if (nr !== tilstand.teller) return; // brukeren har gått videre før søket ventet ferdig
    f.q = $('#enk-q').value;
    f.eier = $('#enk-eier').value;
    f.vis = $('#enk-vis').value;
    adr.skriv(enkHash(f));
    oppdaterBryter();
    tegn();
  };
  const skjema = $('[data-enk-filter]');
  skjema.addEventListener('submit', (e) => { e.preventDefault(); oppdater(); });
  skjema.addEventListener('change', oppdater);
  $('#enk-q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(oppdater, 150); });
  $('#hoyre').innerHTML = `<div class="inn"><p class="etikett"><span>Om enkelttilganger</span></p><div class="panel">
<h2 class="panel-tittel panel-tittel-liten">Hva er en enkelttilgang?</h2>
<p>En tilgangspakke gir tilgang til mange tjenester på én gang. En enkelttilgang (enkeltrettighet) gir tilgang til én tjeneste, og kan velges enkeltvis når du gir noen fullmakt i Altinn.</p>
<p>Om en tjeneste kan delegeres enkeltvis, står i feltet <code class="mono">delegable</code> i tjenesteregisteret. Tjenesten kan likevel være med i tilgangspakker, eller følge direkte av en rolle, for eksempel i Enhetsregisteret.</p>
<p>Altinn bestemmer hva hver enkelt får se og kan delegere. tilganger.no viser alle tjenestene, også dem du selv kanskje ikke har tilgang til.</p>
<p><a href="#/om/enkelttilganger">Mer om enkelttilganger og dataene</a></p></div></div>`;
  tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, { tekst: 'Enkelttilganger' }]);
}

/* ---------- listene: #/omrader, #/pakker, #/tjenester og #/rolleliste ----------
 * Samme mønster som #/enkelttilganger: etikett, h1, ingress, fakta, filterskjema, statuslinje (aria-live), liste og et
 * høyrepanel «Om …». Filteret står i adressen (#/pakker?q=…&omrade=…), så adressen kan deles. Tallet på siden er det
 * det samme som /api/meta teller med samme «Data for». */
const GJELDER_VALG = [['', 'Alle'], ['virksomhet', 'Virksomheter'], ['person', 'Privatpersoner'], ['begge', 'Både virksomheter og privatpersoner'], ['ingen', 'Kan ikke knyttes til noen av dem']];
const ORDNE_VALG = [['', 'Tjenesteeier'], ['pakke', 'Tilgangspakke'], ['alfabetisk', 'Alfabetisk']];
const MANGLER_VALG = [['', 'Vis alle'], ['malgruppe', 'Målgruppe'], ['beskrivelse', 'Beskrivelse'], ['regler', 'Regler'], ['tittel', 'Tittel']];
/** Valgene som er egne lister, med egne tall, uansett «Data for». */
const EGNE_LISTER = ['begge', 'ingen'];
const PLASSERING = `<ul class="plassering"><li><strong>Målgruppen er oppgitt:</strong> tjenesten står under virksomheter, privatpersoner eller begge.</li>
<li><strong>Bare tilgangspakken er oppgitt:</strong> tjenesten står der pakken hører hjemme, merket «fra pakkene».</li>
<li><strong>Ingen av delene er oppgitt:</strong> tjenesten står under <a href="#/tjenester?gjelder=ingen">Mangler opplysninger</a>, og ikke i listene for virksomheter eller privatpersoner.</li>
<li><strong>Bare beskrivelsen mangler:</strong> tjenesten står på vanlig plass, med et spørsmålstegn som ikon.</li></ul>`;
/** Filteret «Gjelder for»: oppgitt målgruppe eller gruppen til tilgangspakkene tjenesten er i. */
const passerGjelder = (g, valg) => !valg || (valg === 'ingen' ? !g.length : valg === 'begge' ? g.length > 1 : g.includes(valg === 'person' ? 'Person' : 'Organisasjon'));
const LISTE_FELT = { omrader: ['q', 'gruppe'], pakker: ['q', 'omrade'], tjenester: ['q', 'eier', 'vis', 'gjelder', 'mangler', 'ordne'], rolleliste: ['q', 'gruppe'] };
function listeFilter(side, q) {
  const p = new URLSearchParams(q || '');
  const f = {};
  for (const k of LISTE_FELT[side]) f[k] = (p.get(k) || '').slice(0, 100);
  if (f.gjelder && !GJELDER_VALG.some(([v]) => v === f.gjelder)) f.gjelder = '';
  if (f.mangler && !MANGLER_VALG.some(([v]) => v === f.mangler)) f.mangler = '';
  if ('vis' in f && !['1', '0'].includes(f.vis)) f.vis = 'alle';
  return f;
}
function listeHash(side, f) {
  const p = new URLSearchParams();
  for (const k of LISTE_FELT[side]) if (f[k] && !(k === 'vis' && f[k] === 'alle')) p.set(k, f[k]);
  const qs = p.toString();
  return '#/' + side + (qs ? '?' + qs : '');
}
const sokTekst = (f) => { const q = fold(f.q.trim()); return q.length >= 2 ? q : ''; };
const listeFelt = (id, etikett, inn) => `<div class="enk-felt"><label for="${id}">${esc(etikett)}</label>${inn}</div>`;
const sokFeltHtml = (id, etikett, plass, verdi) => listeFelt(id, etikett, `<input id="${id}" class="felt" type="search" autocomplete="off" spellcheck="false" placeholder="${esc(plass)}" value="${esc(verdi)}">`);
const valgHtml = (valg, verdi) => valg.map(([v, t]) => `<option value="${esc(v)}"${v === verdi ? ' selected' : ''}>${esc(t)}</option>`).join('');
const velgHtml = (id, etikett, valg, verdi) => listeFelt(id, etikett, `<select id="${id}" class="felt">${valgHtml(valg, verdi)}</select>`);
/** Nedtrekksliste med grupper: grupper er [[gruppenavn, [[verdi, tekst], …]], …], foran står valgene uten gruppe. */
const velgGruppertHtml = (id, etikett, forst, grupper, verdi) => listeFelt(id, etikett, `<select id="${id}" class="felt">${valgHtml(forst, verdi)}${grupper
  .filter(([, v]) => v.length).map(([g, v]) => `<optgroup label="${esc(g)}">${valgHtml(v, verdi)}</optgroup>`).join('')}</select>`);
const kortGruppe = (tittel, sum, rader, id, fot = '', h = 'h2') => `<section class="kort liste-gruppe" aria-labelledby="${id}"><div class="kort-hode"><${h} id="${id}">${tittel}</${h}><span class="sum">${tallmerker(sum)}</span></div>
<ul class="radliste">${rader}</ul>${fot}</section>`;
const radHtml = (href, tittel, under, hoyre = '', type = null) => `<li><a class="rad" href="${href}">${medRadIkon(type, `<span class="rad-tekst"><span class="rad-tittel">${tittel}</span>${under.map((u) => `<span class="rad-under">${u}</span>`).join('')}</span>${hoyre}`, !under.length)}</a></li>`;
const ingenTreff = (hva) => `<p class="mer">Ingen ${hva} passer med filteret. Prøv et annet søk.${tipsGjelderFor()}</p>`;

/** Områdene som telles i /api/meta: de som har minst én pakke med valgt «Data for». */
const omraderMedPakker = () => tilstand.omrader.filter((o) => o.pakker.length);
const OMRADE_HOVED = [['Organisasjon', 'Virksomheter'], ['Person', 'Privatpersoner']];

/** Områdene delt i gruppene i Altinn (Allment, Bransje, Innbygger …): [[gruppe, områder], …]. */
const omradeGrupper = (omr) => [...new Set(omr.map((o) => o.gruppe))].sort((a, b) => a.localeCompare(b, 'nb')).map((g) => [g, omr.filter((o) => o.gruppe === g)]);
/** Nivået i #/omrader?gruppe=: { navn, over, omr }, eller null når det ikke finnes med valgt «Data for». */
function omradeNiva(id) {
  for (const [gt, navn] of OMRADE_HOVED) {
    const omr = omraderMedPakker().filter((o) => o.gruppetype === gt);
    if (omr.length && nivaId(navn) === id) return { navn, over: null, omr };
    const g = omradeGrupper(omr).find(([n]) => mmFold(n) === id);
    if (g) return { navn: g[0], over: navn, omr: g[1] };
  }
  return null;
}
const nivaTittel = (navn) => `<a href="${nivaLenke(navn)}">${esc(navn)}</a>`;
function listeOmrader(f) {
  const sok = sokTekst(f);
  const passer = (o) => !sok || fold(o.navn).includes(sok) || fold(o.gruppe || '').includes(sok);
  const grupper = OMRADE_HOVED.map(([gt, navn]) => ({ gt, navn, o: omraderMedPakker().filter((o) => o.gruppetype === gt && passer(o)) })).filter((g) => g.o.length);
  const n = grupper.reduce((s, g) => s + g.o.length, 0);
  const html = grupper.map((g) => kortGruppe(nivaTittel(g.navn), pl(g.o.length, 'område', 'områder'), omradeGrupper(g.o).map(([navn, omr]) => `<li><h3 class="liste-under">${nivaTittel(navn)}</h3><ul class="radliste">${omr.map((o) => radHtml(lenke('omrade', o.id),
    sok ? uthev(o.navn, f.q.trim()) : esc(o.navn), [], `<span class="liste-tall">${pl(o.pakker.length, 'pakke', 'pakker')}</span>`)).join('')}</ul></li>`).join(''), 'lo-' + g.gt.toLowerCase())).join('');
  return { html: html || ingenTreff('områder'), n, status: n ? pl(n, 'fullmaktsområde', 'fullmaktsområder') : 'Ingen fullmaktsområder passer med filteret.' };
}
/** Alt under ett nivå: områdene med alle tilgangspakkene. Under Privatperson og Virksomheter er områdene delt i gruppene. */
function listeNiva(niva, f) {
  const sok = sokTekst(f);
  const treff = niva.omr.map((o) => ({ ...o, p: !sok || fold(o.navn).includes(sok) ? o.pakker : o.pakker.filter((p) => fold(p.navn).includes(sok)) })).filter((o) => o.p.length);
  const n = treff.reduce((s, o) => s + o.p.length, 0);
  const merk = (t) => (sok ? uthev(t, f.q.trim()) : esc(t));
  const kort = (omr, h) => omr.map((o) => kortGruppe(`<a href="${lenke('omrade', o.id)}">${merk(o.navn)}</a>`, pl(o.p.length, 'pakke', 'pakker'), o.p.map((p) => radHtml(lenke('pakke', p.id),
    merk(p.navn), [], `<span class="liste-tall">${pl(p.antallTjenester, 'tjeneste', 'tjenester')}</span>`, 'pakke')).join(''), 'ln-' + o.id, '', h)).join('');
  const html = niva.over ? kort(treff, 'h2') : omradeGrupper(treff).map(([navn, omr]) => `<h2 class="liste-niva">${nivaTittel(navn)}</h2>${kort(omr, 'h3')}`).join('');
  return { html: html || ingenTreff('områder eller pakker'), n, status: n ? `${pl(n, 'tilgangspakke', 'tilgangspakker')} i ${pl(treff.length, 'fullmaktsområde', 'fullmaktsområder')}` : 'Ingen områder eller pakker passer med filteret.' };
}
function listePakker(f) {
  const sok = sokTekst(f);
  const niva = f.omrade && omradeNiva(f.omrade);
  const grupper = (niva ? niva.omr : omraderMedPakker().filter((o) => !f.omrade || o.id === f.omrade))
    .map((o) => ({ o, p: o.pakker.filter((p) => !sok || fold(p.navn).includes(sok)) })).filter((g) => g.p.length);
  const n = grupper.reduce((s, g) => s + g.p.length, 0);
  const html = grupper.map((g) => kortGruppe(`<a href="${lenke('omrade', g.o.id)}">${esc(g.o.navn)}</a>`, pl(g.p.length, 'pakke', 'pakker'), g.p.map((p) => radHtml(lenke('pakke', p.id),
    sok ? uthev(p.navn, f.q.trim()) : esc(p.navn), [], `<span class="liste-tall">${pl(p.antallTjenester, 'tjeneste', 'tjenester')}</span>`, 'pakke')).join(''), 'lp-' + g.o.id)).join('');
  return { html: html || ingenTreff('tilgangspakker'), n, status: n ? `${pl(n, 'tilgangspakke', 'tilgangspakker')} i ${pl(grupper.length, 'fullmaktsområde', 'fullmaktsområder')}` : 'Ingen tilgangspakker passer med filteret.' };
}
const ROLLELISTE_GRUPPER = [['er', 'Roller i Enhetsregisteret'], ['folkeregisteret', 'Privatperson'], ['konkursbo', 'Konkursbo']];
function rollePakkeTekst(r) {
  if (r.antallPerKonkursbo) return pl(r.antallPerKonkursbo, 'tilgangspakke', 'tilgangspakker') + ' per konkursbo';
  return r.antallPakker ? pl(r.antallPakker, 'tilgangspakke', 'tilgangspakker') : 'Ingen tilgangspakker';
}
function listeRoller(d, f) {
  const sok = sokTekst(f);
  const passer = (r) => !sok || fold(r.navn).includes(sok);
  const kjente = new Set(ROLLELISTE_GRUPPER.map(([g]) => g));
  const grupper = [...ROLLELISTE_GRUPPER, ['annen', 'Andre roller']]
    .map(([g, navn]) => ({ g, navn, r: d.roller.filter((r) => (g === 'annen' ? !kjente.has(r.gruppe) : r.gruppe === g) && passer(r)) })).filter((x) => x.r.length);
  // Vergemålsområdene og rollene i Digitalt dødsbo telles ikke i nøkkeltallet Roller. De fleste områdene er det samme som en tilgangspakke.
  const andre = [['vergemal', 'Vergemålsområder', 'område', 'områder'], ['dodsbo', 'Digitalt dødsbo', 'rolle', 'roller']]
    .map(([g, navn, en, fl]) => ({ g, navn, en, fl, r: d.andre.filter((r) => r.gruppe === g && passer(r)) })).filter((x) => x.r.length);
  const n = [...grupper, ...andre].reduce((s, g) => s + g.r.length, 0);
  const html = grupper.map((g) => kortGruppe(esc(g.navn), pl(g.r.length, 'rolle', 'roller'), g.r.map((r) => radHtml(lenke('rolle', r.id),
    sok ? uthev(r.navn, f.q.trim()) : esc(r.navn), g.g === 'er' || !r.visningskilde ? [] : [esc(r.visningskilde)], `<span class="liste-tall">${esc(rollePakkeTekst(r))}</span>`, rolleType(r))).join(''), 'lr-' + g.g)).join('')
    + andre.map((g) => kortGruppe(esc(g.navn), pl(g.r.length, g.en, g.fl), g.r.map((r) => radHtml(r.pakke ? lenke('pakke', r.pakke) : lenke('rolle', r.id),
      sok ? uthev(r.navn, f.q.trim()) : esc(r.navn), r.beskrivelse ? [esc(r.beskrivelse)] : [], `<span class="liste-tall">${r.antallTjenester ? pl(r.antallTjenester, 'tjeneste', 'tjenester') : 'Ingen tjenester'}</span>`, g.g === 'vergemal' ? 'vergemal' : null)).join(''), 'lr-' + g.g)).join('');
  return { html: html || ingenTreff('roller'), n, status: n ? (andre.length ? `${fmt(n)} roller og områder` : pl(n, 'rolle', 'roller')) : 'Ingen roller passer med filteret.' };
}

/** #/rolleliste?gruppe=dodsbo: rollene i Digitalt dødsbo samlet, med tjenestene som følger av dem. */
function sideDodsbo(d, f) {
  const roller = d.andre.filter((r) => r.gruppe === 'dodsbo');
  const tj = new Map();
  for (const x of d.dodsbo) for (const { tjeneste: t } of x.direkteTilganger) { const y = tj.get(t.id) || { ...t, roller: [] }; y.roller.push(x.rolle.navn); tj.set(t.id, y); }
  return {
    etikett: 'Roller', h1: DODSBO, smule: DODSBO, sti: [{ tekst: 'Roller', href: '#/rolleliste' }], sokNavn: 'Søk i Digitalt dødsbo',
    ingress: 'Rollene arvinger kan ha i et dødsbo, og tjenestene som følger av dem. Rollene gis av tingretten eller av arvingene selv, og gir ingen tilgangspakker.',
    fakta: [[roller.length, 'Roller'], [tj.size, 'Tjenester']],
    felt: [sokFeltHtml('liste-q', 'Søk i rollene og tjenestene', 'Navn på rolle eller tjeneste', f.q)],
    tegn: () => {
      const sok = sokTekst(f), passer = (t) => !sok || fold(t).includes(sok), merk = (t) => (sok ? uthev(t, f.q.trim()) : esc(t));
      const r = roller.filter((x) => passer(x.navn)), t = [...tj.values()].filter((x) => passer(x.tittel)).sort((a, b) => a.tittel.localeCompare(b.tittel, 'nb'));
      const html = (r.length ? kortGruppe('Roller', pl(r.length, 'rolle', 'roller'), r.map((x) => radHtml(lenke('rolle', x.id), merk(x.navn), [esc(x.beskrivelse)], `<span class="liste-tall">${pl(x.antallTjenester, 'tjeneste', 'tjenester')}</span>`)).join(''), 'ld-roller') : '')
        + (t.length ? kortGruppe('Tjenester', pl(t.length, 'tjeneste', 'tjenester'), t.map((x) => radHtml(lenke('tjeneste', x.id), tjTittel(x, merk(x.tittel)) + enkMerke(x.enkeltvis), [esc(x.roller.length === roller.length ? 'Følger av alle rollene' : 'Følger av ' + x.roller.join(', '))], '', 'tjeneste')).join(''), 'ld-tjenester') : '');
      return { html: html || ingenTreff('roller eller tjenester'), n: r.length + t.length, status: r.length + t.length ? `${pl(r.length, 'rolle', 'roller')} og ${pl(t.length, 'tjeneste', 'tjenester')}` : 'Ingen roller eller tjenester passer med filteret.' };
    },
    om: ['Om Digitalt dødsbo', 'Hva er Digitalt dødsbo?', `<p>Digitalt dødsbo er en løsning for oppgjøret etter et dødsfall.</p>
<p>Det er ikke et fullmaktsområde i Altinn. Her er rollene og tjenestene samlet på ett sted.</p>`],
  };
}

/** Sidene: tekstene og hvordan listen tegnes. data er svaret fra API-et (tjenester og rolleliste) eller null. */
function listeSide(side, d, f) {
  const u = tilstand.meta.utvalg;
  const alle = tilstand.for === 'alle';
  switch (side) {
    case 'omrader': {
      const niva = f.gruppe ? omradeNiva(f.gruppe) : null;
      if (!niva) f.gruppe = '';
      const om = niva ? niva.omr : omraderMedPakker();
      return {
        etikett: 'Fullmaktsområder', h1: niva ? niva.navn : 'Fullmaktsområder', smule: niva ? niva.navn : 'Fullmaktsområder', sokNavn: 'Søk i fullmaktsområdene',
        sti: niva ? [{ tekst: 'Fullmaktsområder', href: '#/omrader' }, ...(niva.over ? [{ tekst: niva.over, href: nivaLenke(niva.over) }] : [])] : [],
        ingress: niva ? `Alle fullmaktsområdene og tilgangspakkene under ${niva.navn}.` : 'Et fullmaktsområde samler tilgangspakker om samme tema. Områdene er delt i områder for virksomheter og for privatpersoner.',
        lenker: niva ? kartLenke('omrade', f.gruppe) : '',
        fakta: niva ? [[om.length, om.length === 1 ? 'Fullmaktsområde' : 'Fullmaktsområder'], [om.reduce((s, o) => s + o.pakker.length, 0), 'Tilgangspakker']] : [[om.length, 'Fullmaktsområder'], [om.reduce((s, o) => s + o.pakker.length, 0), 'Tilgangspakker'],
          ...OMRADE_HOVED.filter(([gt]) => om.some((o) => o.gruppetype === gt)).map(([gt, navn]) => [om.filter((o) => o.gruppetype === gt).length, navn, false, nivaLenke(navn)])],
        felt: [niva ? sokFeltHtml('liste-q', 'Søk i områdene og pakkene', 'Navn på område eller pakke', f.q) : sokFeltHtml('liste-q', 'Søk i områdene', 'Navn eller gruppe', f.q)],
        tegn: () => (niva ? listeNiva(niva, f) : listeOmrader(f)),
        om: ['Om fullmaktsområder', 'Hva er et fullmaktsområde?', `<p>Altinn deler tilgangspakkene inn i fullmaktsområder. Et område samler pakker om samme tema, for eksempel skatt eller personale.</p>
<p>Områdene for virksomheter er gruppert i Allment, Bransje og Særskilt. Områdene for privatpersoner er gruppert i Innbygger og Vergemål.</p>
<p>Gruppene er Altinns egne.</p>
<p>Listen viser områdene som har tilgangspakker med innstillingene dine.</p>`],
      };
    }
    case 'pakker': {
      const om = omraderMedPakker();
      if (f.omrade && !om.some((o) => o.id === f.omrade) && !omradeNiva(f.omrade)) f.omrade = '';
      const samling = OMRADE_HOVED.flatMap(([gt, navn]) => { const o = om.filter((x) => x.gruppetype === gt); return o.length ? [navn, ...omradeGrupper(o).map(([g]) => g)] : []; });
      return {
        etikett: 'Tilgangspakker', h1: 'Tilgangspakker', smule: 'Tilgangspakker', sokNavn: 'Søk i tilgangspakkene',
        ingress: 'En tilgangspakke gir tilgang til en samling tjenester. Tilgangspakker i Altinn kan deles ut, eller følge automatisk av en rolle.',
        lenker: `<a class="kart-lenke" href="#/datakart">${ikon.kart}<span>Vis som figur</span></a>${sammenlignLenke('', 'Sammenlign to tilgangspakker')}${PAKKESTATUS_LENKE}`,
        fakta: [[om.reduce((s, o) => s + o.pakker.length, 0), 'Tilgangspakker'], [om.length, 'Fullmaktsområder'], [u.tjenesterIPakker, 'Tjenester i pakkene']],
        felt: [sokFeltHtml('liste-q', 'Søk i pakkene', 'Navn på pakken', f.q),
          velgGruppertHtml('liste-omrade', 'Fullmaktsområde', [['', 'Alle fullmaktsområder']],
            [['Samlinger', samling.map((navn) => [nivaId(navn), navn])], ...OMRADE_HOVED.map(([gt, navn]) => [navn, om.filter((o) => o.gruppetype === gt).map((o) => [o.id, o.navn])])], f.omrade)],
        tegn: () => listePakker(f),
        om: ['Om tilgangspakker', 'Hva er en tilgangspakke?', `<p>En tilgangspakke gir tilgang til mange tjenester på én gang. Tjenesteeieren bestemmer hvilke pakker tjenesten er med i.</p>
<p>Noen pakker følger automatisk av en rolle, for eksempel daglig leder i Enhetsregisteret. Andre må deles ut av den som har tilgang til å gi dem videre.</p>
<p>Tallet ved hver pakke er antall tjenester pakken gir.</p>`],
      };
    }
    case 'tjenester': {
      const eiere = d.eiere.filter((e) => e.id);
      if (f.eier && !eiere.some((e) => e.id === f.eier)) f.eier = '';
      const tittel = alle ? 'Tjenester' : 'Tjenester i pakkene';
      const felt = [sokFeltHtml('liste-q', 'Søk i tjenestene', 'Tittel eller id', f.q),
        velgHtml('liste-eier', 'Tjenesteeier', [['', 'Alle tjenesteeiere'], ...eiere.map((e) => [e.id, e.navn])], f.eier),
        velgHtml('liste-vis', 'Vis', [['alle', 'Alle tjenester'], ['1', 'Kan delegeres enkeltvis'], ['0', 'Kan ikke delegeres enkeltvis']], f.vis),
        velgHtml('liste-gjelder', 'Gjelder for', GJELDER_VALG, f.gjelder),
        velgHtml('liste-mangler', 'Mangler', MANGLER_VALG, f.mangler),
        velgHtml('liste-ordne', 'Ordne etter', ORDNE_VALG, f.ordne)];
      if (EGNE_LISTER.includes(f.gjelder)) {
        const [h1, ingress] = f.gjelder === 'ingen' ? ['Mangler opplysninger', 'Tjenester som verken har oppgitt målgruppe eller tilgangspakke i Altinn.']
          : ['Gjelder begge', 'Tjenester som gjelder både virksomheter og privatpersoner. De er med i listene for begge.'];
        return {
          etikett: 'Tjenester', h1, smule: h1, sti: [{ tekst: 'Tjenester', href: '#/tjenester' }], sokNavn: 'Søk i tjenestene', ingress,
          fakta: [[d.antall.tjenester, 'Tjenester'], [d.antall.enkeltvis, 'Kan delegeres enkeltvis'], [d.antall.eiere, 'Tjenesteeiere']],
          felt, tegn: () => enkListe(d, f), om: ['Om listen', 'Slik plasserer vi tjenestene', PLASSERING], lenker: PAKKESTATUS_LENKE,
        };
      }
      return {
        etikett: tittel, h1: tittel, smule: tittel, sokNavn: 'Søk i tjenestene',
        ingress: alle ? 'Alle tjenestene i tjenesteregisteret. Tjenester som kan delegeres enkeltvis, er merket.'
          : 'Tjenestene som gis av tilgangspakkene som vises med innstillingene dine. Tjenester som kan delegeres enkeltvis, er merket.',
        fakta: [[d.antall.tjenester, tittel], [d.antall.enkeltvis, alle ? 'Kan delegeres enkeltvis' : 'Av disse kan delegeres enkeltvis'], [d.antall.eiere, 'Tjenesteeiere']],
        felt, tegn: () => enkListe(d, f), lenker: PAKKESTATUS_LENKE,
        om: ['Om tjenestene', 'Hva er en tjeneste?', `<p>En tjeneste er et skjema, en løsning eller et API som en tjenesteeier har registrert i Altinn.</p>
<p>Tilgang til en tjeneste gis med tilgangspakker, som enkelttilgang eller direkte av en rolle. Tallet ved hver tjeneste er antall pakker som gir den${alle ? '' : ' med innstillingene dine'}.</p>
${alle ? '' : '<p>Med «Data for» viser listen tjenestene i pakkene som vises.</p>'}
<p><a href="#/enkelttilganger">Se tjenestene som kan delegeres enkeltvis</a></p>
<h3 class="panel-tittel-liten plassering-t">Slik plasserer vi tjenestene</h3>${PLASSERING}`],
      };
    }
    default: {
      if (f.gruppe === 'dodsbo' && d.dodsbo.length) return sideDodsbo(d, f);
      f.gruppe = '';
      // Med «Data for» viser listen bare rollene som gjelder; tekstene nevner bare dem.
      const er = d.roller.filter((r) => r.gruppe === 'er').length;
      const iGruppe = (g) => d.andre.filter((r) => r.gruppe === g).length;
      return {
        etikett: 'Roller', h1: 'Roller', smule: 'Roller', sokNavn: 'Søk i rollene',
        ingress: tilstand.for === 'person' ? 'Privatperson fra Folkeregisteret, vergemålsområder og roller i Digitalt dødsbo. Den som har rollen, får tilgangspakkene som følger av den automatisk.'
          : alle ? 'Roller i Enhetsregisteret, Privatperson fra Folkeregisteret, Konkursbo administrator, vergemålsområder og roller i Digitalt dødsbo. Den som har en rolle, får tilgangspakkene som følger av den automatisk.'
            : 'Roller i Enhetsregisteret og Konkursbo administrator. Den som har en rolle, får tilgangspakkene som følger av den automatisk.',
        fakta: [[d.antall.roller, d.antall.roller === 1 ? 'Rolle' : 'Roller'], ...(er ? [[er, 'Roller i Enhetsregisteret']] : []), [d.roller.filter((r) => r.antallPakker || r.antallPerKonkursbo).length, 'Gir tilgangspakker'],
          ...[[iGruppe('vergemal'), 'Vergemålsområder'], [iGruppe('dodsbo'), 'Digitalt dødsbo']].filter(([x]) => x)],
        felt: [sokFeltHtml('liste-q', 'Søk i rollene', 'Navn på rollen', f.q)],
        tegn: () => listeRoller(d, f),
        om: ['Om rollene', 'Hva er en rolle?', `<p>En rolle i Enhetsregisteret følger av registeret. Den som er oppført med rollen, får tilgangspakkene automatisk.</p>
<p>Privatperson kommer fra Folkeregisteret. Konkursbo administrator gis av bostyreren.</p>
<p>Vergemålsområder kommer fra Vergemålsregisteret. De fleste er det samme som en tilgangspakke, og lenken går dit. Roller i Digitalt dødsbo kommer fra domstolene.</p>
<p>Disse to telles ikke i antall roller. Tekniske koblinger og koder i reglene er ikke med.</p>
<p><a href="#/om/roller">Mer om roller og tilgangspakker</a></p>`],
      };
    }
  }
}

/* ---------- Status på pakkene: #/pakkestatus ----------
 * Fem mål på tjenestene i pakkene som vises med «Data for». Mål og rekkefølge står i adressen, så den kan deles. */
const PAKKESTATUS_LENKE = `<a class="kart-lenke" href="#/pakkestatus">${ikon.stolper}<span>Status på pakkene</span></a>`;
/** [verdi i adressen, teksten på knappen, teksten i overskriften] */
const STATUSMAL = [['tomme', 'har ingen tjenester', 'har ingen tjenester ennå'], ['beskrivelse', 'har tjenester uten beskrivelse', 'har tjenester uten beskrivelse'],
  ['ut', 'har tjenester på vei ut', 'har tjenester som er avviklet, trukket tilbake eller nedlagt'], ['utvikling', 'har tjenester under utvikling', 'har tjenester under utvikling'],
  ['skjulte', 'har skjulte tjenester', 'har tjenester som ikke er synlige i Altinn']];
const STATUSORDNE = [['', 'Flest tjenester det gjelder'], ['andel', 'Størst andel'], ['alfabetisk', 'Alfabetisk']];
const STATUS_FORST = 10;
async function visPakkestatus(rute, nr) {
  // med=status: egen adresse, så nettleseren ikke gjenbruker et svar fra før statusen kom med
  const [d, m] = await Promise.all([api('tjenester'), api('malsystemer', { filtre: false, ekstra: { med: 'status' } })]);
  if (nr !== tilstand.teller) return;
  const p = new URLSearchParams(rute.q || '');
  const gyldig = (valg, v, ellers) => (valg.some(([x]) => x === v) ? v : ellers);
  let mal = gyldig(STATUSMAL, p.get('vis'), 'beskrivelse');
  let ordne = gyldig(STATUSORDNE, p.get('ordne'), '');
  const pakker = new Map(omraderMedPakker().flatMap((o) => o.pakker.map((x) => [x.id, { id: x.id, navn: x.navn, omrade: o.navn, antall: x.antallTjenester, beskrivelse: 0, ut: 0, utvikling: 0, skjulte: 0 }])));
  for (const t of d.eiere.flatMap((e) => e.tjenester)) {
    for (const x of t.pakker.map((id) => pakker.get(id)).filter(Boolean)) {
      if (t.mangler.includes('beskrivelse')) x.beskrivelse++;
      if (t.synlig === false) x.skjulte++;
      if (m.status[t.id]) x[m.status[t.id]]++;
    }
  }
  const rader = [...pakker.values()];
  const gjelder = (v) => rader.filter((x) => (v === 'tomme' ? !x.antall : x[v]));
  $('#innhold').innerHTML = `<div class="inn liste-side">
${etikettLinje(['pakke', 'Status på pakkene'], filterLedd())}
<h1 class="h1" tabindex="-1">Status på pakkene</h1>
<p class="ingress">Velg et mål for å se hvilke pakker det gjelder.</p>
<div class="ps-mal" role="group" aria-label="Velg mål">${STATUSMAL.map(([v, tekst]) => `<button type="button" data-ps="${v}"><b>${fmt(gjelder(v).length)}</b> <span>${tekst}</span></button>`).join('')}</div>
<div class="ps-valg"><h2 id="ps-tittel" tabindex="-1"><span aria-live="polite"></span></h2>${velgHtml('ps-ordne', 'Ordne etter', STATUSORDNE, ordne)}</div>
<div id="ps-liste"></div>
<button type="button" class="knapp ps-flere" id="ps-flere" aria-controls="ps-liste"></button>
</div>`;
  const tegn = () => {
    const tomme = mal === 'tomme';
    const vis = gjelder(mal).sort((a, b) => (tomme || ordne === 'alfabetisk' ? 0 : ordne === 'andel' ? b[mal] / b.antall - a[mal] / a.antall : b[mal] - a[mal]) || a.navn.localeCompare(b.navn, 'nb'));
    document.querySelectorAll('[data-ps]').forEach((k) => k.setAttribute('aria-pressed', String(k.dataset.ps === mal)));
    $('#ps-tittel span').textContent = `${fmt(vis.length)} av ${pl(rader.length, 'pakke', 'pakker')} ${STATUSMAL.find(([v]) => v === mal)[2]}`;
    $('#ps-ordne').parentElement.hidden = tomme; // uten tjenester er det bare navnene å ordne etter
    $('#ps-liste').innerHTML = vis.length ? `<div class="kort ps-liste"><ul class="radliste">${vis.slice(0, tilstand.visAlle ? vis.length : STATUS_FORST).map((x) => `<li><a class="rad" href="${lenke('pakke', x.id)}">${radInn('pakke', `<span class="rad-tekst"><span class="rad-tittel">${esc(x.navn)}</span><span class="rad-under">${esc(x.omrade)}</span></span>${
      tomme ? '' : `<span class="ps-stolpe" aria-hidden="true"><i style="width:${(x[mal] / x.antall) * 100}%"></i></span>`}<span class="liste-tall">${tomme ? '0 tjenester' : `<b>${fmt(x[mal])}</b> av ${pl(x.antall, 'tjeneste', 'tjenester')}`}</span>`)}</a></li>`).join('')}</ul></div>` : '';
    $('#ps-flere').hidden = vis.length <= STATUS_FORST;
    $('#ps-flere').setAttribute('aria-expanded', String(tilstand.visAlle));
    $('#ps-flere').textContent = tilstand.visAlle ? 'Vis færre' : `Vis alle ${fmt(vis.length)}`;
  };
  tegn();
  const endre = () => {
    const q = new URLSearchParams({ ...(mal === 'beskrivelse' ? {} : { vis: mal }), ...(ordne ? { ordne } : {}) }).toString();
    adr.skriv('#/pakkestatus' + (q ? '?' + q : ''));
    tegn();
  };
  $('.ps-mal').addEventListener('click', (e) => { const k = e.target.closest('[data-ps]'); if (k) { mal = k.dataset.ps; tilstand.visAlle = false; endre(); } });
  $('#ps-ordne').addEventListener('change', (e) => { ordne = e.target.value; endre(); });
  $('#ps-flere').addEventListener('click', () => {
    tilstand.visAlle = !tilstand.visAlle;
    tegn();
    (tilstand.visAlle ? document.querySelectorAll('#ps-liste a')[STATUS_FORST] : $('#ps-tittel')).focus(); // til den første nye raden, eller tilbake til toppen av listen
  });
  $('#hoyre').innerHTML = `<div class="inn"><p class="etikett"><span>Om målene</span></p><div class="panel">
<h2 class="panel-tittel panel-tittel-liten">Hva betyr målene?</h2>
<p>Tallene er regnet ut fra tjenesteregisteret i Altinn, og følger «Data for».</p>
<p><strong>På vei ut:</strong> tjenesteeieren har oppgitt at tjenesten er avviklet, trukket tilbake eller nedlagt.</p>
<p><strong>Under utvikling:</strong> tjenesteeieren har oppgitt at tjenesten ikke er ferdig.</p>
<p><strong>Skjulte:</strong> tjenesten er merket som «ikke synlig» i tjenesteregisteret.</p>
<p>Mange tjenester har ikke oppgitt noen status. De telles ikke som avvik.</p>
<p><a href="#/tjenester?mangler=beskrivelse">Se tjenestene som mangler beskrivelse</a></p></div></div>`;
  tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, { tekst: 'Tilgangspakker', href: '#/pakker' }, { tekst: 'Status på pakkene' }]);
}

const LISTE_IKON = { omrader: 'omrade', pakker: 'pakke', tjenester: 'tjeneste', rolleliste: 'rolle' };
async function visListe(rute, nr) {
  const side = rute.side;
  const d = side === 'tjenester' ? await api('tjenester', EGNE_LISTER.includes(listeFilter(side, rute.q).gjelder) ? { filtre: false, ekstra: { gruppe: listeFilter(side, rute.q).gjelder } } : undefined) : side === 'rolleliste' ? await api('rolleliste') : null;
  const f = listeFilter(side, rute.q);
  if (d && f.gruppe === 'dodsbo') d.dodsbo = await Promise.all(d.andre.filter((r) => r.gruppe === 'dodsbo').map((r) => api('rolle/' + encodeURIComponent(r.id))));
  if (nr !== tilstand.teller) return;
  const fra = { ...f };
  const s = listeSide(side, d, f);
  // listeSide nullstiller filterverdier som ikke finnes med valgt «Data for» (eller er ugyldige). Da skal adressen vise det samme som skjermen.
  if (fra.omrade !== f.omrade || fra.eier !== f.eier || fra.gruppe !== f.gruppe) {
    adr.skriv(listeHash(side, f));
  }
  $('#innhold').innerHTML = `<div class="inn liste-side" data-liste="${side}">
${etikettLinje([LISTE_IKON[side], s.etikett], ...(EGNE_LISTER.includes(f.gjelder) ? [] : [filterLedd()]))}
<h1 class="h1" tabindex="-1">${esc(s.h1)}</h1>
<p class="ingress">${esc(s.ingress)}</p>
${s.lenker ? `<p class="til-kart">${s.lenker}</p>\n` : ''}${fakta(s.fakta)}
<form class="enk-filter" role="search" aria-label="${esc(s.sokNavn)}" data-liste-filter>
${s.felt.join('\n')}
</form>
<p class="enk-status-linje" id="liste-status" role="status" aria-live="polite"></p>
<div id="liste-innhold"></div>
</div>`;
  const tegn = () => {
    const r = s.tegn();
    $('#liste-innhold').innerHTML = r.html;
    $('#liste-status').textContent = r.status;
  };
  tegn();
  let t = 0;
  const oppdater = () => {
    if (nr !== tilstand.teller) return; // brukeren har gått videre før søket ventet ferdig
    const forGjelder = f.gjelder;
    for (const k of LISTE_FELT[side]) { const el = $('#liste-' + k); if (el) f[k] = el.value; }
    if (f.gjelder !== forGjelder && [f.gjelder, forGjelder].some((x) => EGNE_LISTER.includes(x))) { adr.gaa(listeHash(side, f)); return; } // egen liste, med egne tall
    adr.skriv(listeHash(side, f));
    oppdaterBryter();
    tegn();
  };
  const skjema = $('[data-liste-filter]');
  skjema.addEventListener('submit', (e) => { e.preventDefault(); oppdater(); });
  skjema.addEventListener('change', oppdater);
  $('#liste-q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(oppdater, 150); });
  const [omEtikett, omTittel, omTekst] = s.om;
  $('#hoyre').innerHTML = `<div class="inn"><p class="etikett"><span>${esc(omEtikett)}</span></p><div class="panel">
<h2 class="panel-tittel panel-tittel-liten">${esc(omTittel)}</h2>
${omTekst}</div></div>`;
  tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, ...(s.sti || []), { tekst: s.smule }]);
}

/* ---------- #/sammenlign: to tilgangspakker mot hverandre ----------
 * Valget står i adressen (#/sammenlign?a=…&b=…&vis=…&q=…). Pakkene vises alltid hele, uavhengig av «Data for». */
const sammenlignLenke = (a, tekst) => `<a class="kart-lenke" href="#/sammenlign${a ? '?a=' + encodeURIComponent(a) : ''}">${ikon.sammenlign}<span>${esc(tekst)}</span></a>`;
const hentHelPakke = (id) => api('pakke/' + encodeURIComponent(id), { filtre: false });
/** Tjenestene i pakke a og b: bare i a, bare i b, i begge med ulike handlinger, og helt like. */
function sammenlignPakker(a, b) {
  const iB = new Map(b.tilganger.map((t) => [t.tjeneste.id, t.handlinger]));
  const iA = new Set(a.tilganger.map((t) => t.tjeneste.id));
  const r = { ulik: [], a: [], b: b.tilganger.filter((t) => !iA.has(t.tjeneste.id)), lik: [] };
  for (const t of a.tilganger) {
    const hb = iB.get(t.tjeneste.id);
    if (!hb) { r.a.push(t); continue; }
    const bareA = t.handlinger.filter((x) => !hb.includes(x)), bareB = hb.filter((x) => !t.handlinger.includes(x));
    if (bareA.length || bareB.length) r.ulik.push({ tjeneste: t.tjeneste, felles: t.handlinger.filter((x) => hb.includes(x)), bareA, bareB });
    else r.lik.push(t);
  }
  return r;
}
// Visningene av listen: alle forskjellene, eller én av boksene i figuren. Så: tekst i boksen og hvilke pakker som har pil til den.
const SAML_VIS = [['forskjeller', ['ulik', 'a', 'b']], ['a', ['a'], 'Bare i A', 'a'], ['ulike', ['ulik'], 'I begge, ulike handlinger', 'ab'], ['like', ['lik'], 'Helt like', 'ab'], ['b', ['b'], 'Bare i B', 'b']];
const SAML_HL = 6; // så mange handlinger vises i figuren før «Vis … til»
const SAML_BOBLE = 8; // så mange tjenester vises i boblen ved en boks
let samlAlle = null; // åpner hele listen for en boks; settes når pakkene er hentet. Knappen står i boblen, som ligger utenfor siden.
document.addEventListener('click', (e) => { const b = e.target.closest?.('[data-saml-alle]'); if (b && samlAlle) { lukkBoble(); samlAlle(b.dataset.samlAlle); } });
/** Pilene i en figur: fra pakkene til boksene. data-a og data-b på boksen er tykkelsen. På smal skjerm står pakkene øverst, og pilene går ned langs kantene. */
function samlPiler(fig) {
  const r = fig.getBoundingClientRect(), ut = [];
  for (const m of ['a', 'b']) {
    const v = m === 'a' ? 1 : -1, pakke = fig.querySelector('.saml-p' + m), pr = pakke.getBoundingClientRect(), ir = pakke.querySelector('svg').getBoundingClientRect();
    const kant = (m === 'a' ? pr.right : pr.left) - r.left; // forbi pakkenavnet, som er bredere enn ikonet
    const smal = fig.querySelector('.saml-midt').getBoundingClientRect().top >= pr.bottom;
    const bokser = [...fig.querySelectorAll('.saml-boks:not(:disabled, [hidden])')].filter((b) => b.dataset.fra.includes(m)).map((b) => [b.getBoundingClientRect(), Number(b.dataset[m]) || 0]);
    bokser.forEach(([br, w], i) => {
      const t = w ? w / (smal ? 2 : 1) : 3, h = Math.max(5, t / 2 + 4);
      const y = br.top + br.height / 2 - r.top, x = (m === 'a' ? br.left : br.right) - r.left - v * 2, xe = x - v * (h + 2);
      const x0 = smal ? (m === 'a' ? 8 : r.width - 8) : (m === 'a' ? ir.right : ir.left) - r.left + v * 8, y0 = smal ? pr.bottom - r.top + 4 : ir.top + ir.height / 2 - r.top + (i - (bokser.length - 1) / 2) * Math.min(9, 80 / bokser.length);
      ut.push(`<path class="saml-${m}" stroke-width="${t}" d="${smal ? `M${x0} ${y0}V${y}H${xe}` : `M${x0} ${y0}C${kant + v * 34} ${y0} ${xe - v * 34} ${y} ${xe} ${y}`}"></path><polygon class="saml-${m}" points="${x},${y} ${xe - v},${y - h} ${xe - v},${y + h}"></polygon>`);
    });
  }
  fig.querySelector('.saml-piler').innerHTML = ut.join('');
}
/** Søkbart felt for én tilgangspakke (WAI-ARIA combobox med listbox). Navn og område søkes; ved utgang uten valg står det forrige igjen. */
const pakkeFeltHtml = (id, etikett) => listeFelt(id, etikett, `<div class="pv"><input id="${id}" class="felt" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}-liste" autocomplete="off" spellcheck="false" placeholder="Søk etter tilgangspakke">${ikon.apne}<div id="${id}-liste" class="pv-liste" role="listbox" aria-label="Tilgangspakker" hidden></div><span class="skjult" role="status"></span></div>`);
function koblePakkeFelt(id, omr, verdi, valgt) {
  const inp = $('#' + id), liste = $('#' + id + '-liste'), status = inp.parentElement.querySelector('[role="status"]');
  const navn = () => { for (const o of omr) for (const p of o.pakker) if (p.id === verdi) return p.navn; return ''; };
  let aktiv = -1;
  const valg = () => [...liste.querySelectorAll('[role="option"]')];
  const settAktivt = (i) => {
    const l = valg();
    aktiv = l.length ? (i + l.length) % l.length : -1;
    l.forEach((el, j) => el.setAttribute('aria-selected', String(j === aktiv)));
    if (aktiv < 0) { inp.removeAttribute('aria-activedescendant'); return; }
    inp.setAttribute('aria-activedescendant', l[aktiv].id);
    // bare listen rulles, ikke siden
    const r = l[aktiv].getBoundingClientRect(), b = liste.getBoundingClientRect();
    if (r.top < b.top + 32) liste.scrollTop -= b.top + 32 - r.top; else if (r.bottom > b.bottom) liste.scrollTop += r.bottom - b.bottom;
  };
  const lukk = () => { liste.hidden = true; inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant'); aktiv = -1; };
  const apne = (q = '') => {
    const ord = fold(q).split(/\s+/).filter(Boolean);
    let n = 0;
    liste.innerHTML = omr.map((o, i) => {
      const l = o.pakker.filter((p) => { const t = fold(p.navn + ' ' + o.navn); return ord.every((x) => t.includes(x)); });
      return l.length ? `<div role="group" aria-labelledby="${id}-g${i}"><div class="pv-gruppe" id="${id}-g${i}" role="presentation">${esc(o.navn)}</div>${l.map((p) => `<div class="pv-valg" role="option" aria-selected="false" id="${id}-o${n++}" data-id="${esc(p.id)}">${q.trim() ? uthev(p.navn, q.trim()) : esc(p.navn)}</div>`).join('')}</div>` : '';
    }).join('') || '<p class="pv-tom">Ingen treff.</p>';
    status.textContent = ord.length ? (n ? pl(n, 'tilgangspakke', 'tilgangspakker') + '.' : 'Ingen treff.') : '';
    liste.hidden = false;
    inp.setAttribute('aria-expanded', 'true');
    liste.scrollTop = 0;
    const naa = valg().findIndex((el) => el.dataset.id === verdi);
    aktiv = -1;
    inp.removeAttribute('aria-activedescendant');
    if (ord.length || naa >= 0) settAktivt(ord.length ? 0 : naa);
    if (matchMedia('(pointer: coarse)').matches) inp.scrollIntoView({ block: 'start' }); // plass til listen over skjermtastaturet
  };
  const velg = (v) => { const ny = v !== verdi; verdi = v; inp.value = navn(); lukk(); if (ny) valgt(v); };
  inp.value = navn();
  inp.addEventListener('click', () => { if (liste.hidden) { inp.select(); apne(); } });
  inp.addEventListener('input', () => apne(inp.value));
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (liste.hidden) apne(); else settAktivt(aktiv < 0 && e.key === 'ArrowUp' ? -1 : aktiv + (e.key === 'ArrowDown' ? 1 : -1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (liste.hidden) return; const el = valg()[aktiv]; if (!inp.value.trim()) velg(''); else if (el) velg(el.dataset.id); }
    else if (e.key === 'Escape' && !liste.hidden) { e.preventDefault(); inp.value = navn(); lukk(); }
  });
  inp.addEventListener('blur', () => { if (!inp.value.trim()) velg(''); else { inp.value = navn(); lukk(); } });
  liste.addEventListener('mousedown', (e) => e.preventDefault()); // fokus blir i feltet
  liste.addEventListener('click', (e) => { const el = e.target.closest('[role="option"]'); if (el) { velg(el.dataset.id); if (e.pointerType === 'touch') inp.blur(); } }); // skjermtastaturet skal ikke dekke figuren
}
async function visSammenlign(rute, nr) {
  const omr = await api('omrader', { filtre: false });
  if (nr !== tilstand.teller) return;
  const p = new URLSearchParams(rute.q);
  const finnes = new Set(omr.flatMap((o) => o.pakker.map((x) => x.id)));
  const f = { a: p.get('a') || '', b: p.get('b') || '', vis: p.get('vis') || '', q: (p.get('q') || '').slice(0, 100) };
  for (const k of ['a', 'b']) if (!finnes.has(f[k])) f[k] = '';
  if (!f.vis) f.vis = 'forskjeller';
  sistSammenlignet = '#/sammenlign' + (rute.q ? '?' + rute.q : '');
  const adresse = () => {
    const u = new URLSearchParams(Object.entries(f).filter(([k, v]) => v && !(k === 'vis' && v === 'forskjeller'))).toString();
    adr.skriv(sistSammenlignet = '#/sammenlign' + (u ? '?' + u : ''));
  };
  $('#innhold').innerHTML = `<div class="inn saml">
<nav class="segment ov-visning" aria-label="Visning i Figurer">${[['klynge', 'Klyngeoversikt'], ['eiere', 'Hvem eier hva'], ['archimate', 'ArchiMate']].map(([v, t]) => `<a href="${esc(visningsadresse(v))}">${t}</a>`).join('')}<a href="#/sammenlign" aria-current="page">Sammenlign pakker</a></nav>
${etikettLinje(['pakke', 'Tilgangspakker'])}
<h1 class="h1" tabindex="-1">Sammenlign tilgangspakker</h1>
<p class="ingress">Se hvilke tjenester og handlinger som skiller to tilgangspakker.</p>
<form class="enk-filter" aria-label="Velg tilgangspakker" data-saml>${pakkeFeltHtml('saml-a', 'Pakke A')}${pakkeFeltHtml('saml-b', 'Pakke B')}</form>
<div id="saml-valg"></div>
<p class="enk-status-linje" id="saml-status" role="status" aria-live="polite"></p>
<div id="saml-liste"></div>
</div>`;
  $('#hoyre').innerHTML = `<div class="inn"><p class="etikett"><span>Om sammenligningen</span></p><div class="panel">
<h2 class="panel-tittel panel-tittel-liten">Hva sammenlignes?</h2>
<p>Alle tjenestene i de to pakkene, og hva hver pakke gir rett til å gjøre i dem.</p>
<p>«Bare A» betyr at handlingen følger med pakke A, men ikke med pakke B.</p>
<p>Trykk på en boks i figurene for å se tjenestene i den.</p></div></div>`;
  tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, { tekst: 'Figurer', href: '#/datakart' }, { tekst: 'Sammenlign' }]);
  let r = null, d = null, hls = [], runde = 0, t = 0;
  const merke = (hvem, hl) => (hl.length ? `<span class="saml-ulik">Bare ${hvem}: ${esc(kSorterHl(hl).map(hlNavn).join(', '))}</span>` : '');
  const rad = (x) => `<li><a class="rad" href="${lenke('tjeneste', x.tjeneste.id)}">${radInn('tjeneste', tjTekst(x.tjeneste) + (x.handlinger ? hlBrikker(x.handlinger)
    : `<span class="saml-hl">${x.felles.length ? hlBrikker(x.felles, `Begge gir rett til å ${hlSetning(x.felles)}.`) : ''}${merke('A', x.bareA)}${merke('B', x.bareB)}</span>`))}</a></li>`;
  // Handlingene pakkene gir, med tjenestene: bare A gir handlingen, bare B, eller begge. Størst forskjell først.
  const handlinger = () => {
    const ut = new Map(), legg = (hl, k, x) => { if (!ut.has(hl)) ut.set(hl, { a: [], b: [], ab: [] }); ut.get(hl)[k].push(x); };
    for (const x of r.ulik) { x.bareA.forEach((hl) => legg(hl, 'a', x)); x.bareB.forEach((hl) => legg(hl, 'b', x)); x.felles.forEach((hl) => legg(hl, 'ab', x)); }
    for (const [k, til] of [['a', 'a'], ['b', 'b'], ['lik', 'ab']]) for (const x of r[k]) x.handlinger.forEach((hl) => legg(hl, til, x));
    return [...ut].map(([hl, g]) => ({ hl, g, a: g.a.length + g.ab.length, b: g.b.length + g.ab.length })).sort((x, y) => Math.abs(y.a - y.b) - Math.abs(x.a - x.b) || y.a + y.b - x.a - x.b);
  };
  /** Gruppene [nøkkel, tittel, tjenester] i en visning: en av SAML_VIS, eller hl-<handling>. */
  const grupperI = (v) => {
    const x = hls.find((h) => 'hl-' + h.hl === v);
    if (x) return [['a', `Bare A gir ${hlNavn(x.hl)}`, x.g.a], ['b', `Bare B gir ${hlNavn(x.hl)}`, x.g.b], ['ab', `Begge gir ${hlNavn(x.hl)}`, x.g.ab]].filter(([, , l]) => l.length);
    return SAML_VIS.find(([k]) => k === v)[1].map((k) => [k, titler()[k], r[k]]);
  };
  const titler = () => ({ ulik: 'I begge, men med ulike handlinger', a: `Bare i A: ${d[0].pakke.navn}`, b: `Bare i B: ${d[1].pakke.navn}`, lik: 'Like i begge' });
  const tegnListe = () => {
    if (!r) return;
    const sok = sokTekst(f);
    const grupper = grupperI(f.vis)
      .map(([k, tittel, l]) => [k, tittel, l.filter((x) => !sok || fold([x.tjeneste.tittel, x.tjeneste.id, x.tjeneste.eier || ''].join(' ')).includes(sok))]).filter(([, , l]) => l.length);
    $('#saml-liste').innerHTML = grupper.map(([k, tittel, l]) => { const { rader, rest } = begrens(l); return kortGruppe(esc(tittel), pl(l.length, 'tjeneste', 'tjenester'), rader.map(rad).join(''), 'saml-t-' + k, visFlere(rest, l.length)); }).join('');
    const n = grupper.reduce((s, [, , l]) => s + l.length, 0);
    $('#saml-status').textContent = n ? `Viser ${pl(n, 'tjeneste', 'tjenester')}.` : sok ? 'Ingen tjenester passer med søket.'
      : !d[0].tilganger.length && !d[1].tilganger.length ? 'Ingen av pakkene har tjenester.'
      : f.vis === 'forskjeller' ? 'Pakkene gir de samme handlingene i de samme tjenestene.' : 'Ingen tjenester her.';
    for (const b of document.querySelectorAll('[data-saml-vis]')) b.setAttribute('aria-pressed', String(b.dataset.samlVis === f.vis));
  };
  const hent = async () => {
    const min = ++runde;
    r = null;
    $('#saml-valg').innerHTML = $('#saml-liste').innerHTML = '';
    if (!f.a || !f.b || f.a === f.b) { $('#saml-status').textContent = f.a && f.a === f.b ? 'Velg to ulike tilgangspakker.' : 'Velg to tilgangspakker for å se forskjellene.'; return; }
    $('#saml-status').textContent = 'Henter pakkene …';
    let svar;
    try { svar = await Promise.all([f.a, f.b].map(hentHelPakke)); } catch (e) {
      if (nr === tilstand.teller && min === runde) { $('#saml-status').textContent = ''; $('#saml-liste').innerHTML = feilBoks(e); }
      return;
    }
    if (nr !== tilstand.teller || min !== runde) return;
    // To skrivemåter av samme handling (scopeaccess og ScopeAccess) er én.
    const enHl = (hl) => (hl === 'ScopeAccess' ? 'scopeaccess' : hl);
    d = svar.map((x) => ({ ...x, tilganger: x.tilganger.map((y) => ({ ...y, handlinger: [...new Set(y.handlinger.map(enHl))] })) }));
    r = sammenlignPakker(...d);
    hls = handlinger();
    if (!SAML_VIS.some(([v]) => v === f.vis) && !hls.some((x) => 'hl-' + x.hl === f.vis)) { f.vis = 'forskjeller'; adresse(); }
    // Handlingene som skiller tjenestene i begge pakkene, med antall tjenester. Den vanligste først.
    const sifre = (tall) => Math.max(...tall.map((k) => fmt(k).length)); // like brede tall, så teksten starter på samme sted
    const skiller = (hvem, felt) => {
      const n = {};
      for (const x of r.ulik) for (const hl of x[felt]) n[hl] = (n[hl] || 0) + 1;
      const l = Object.entries(n).sort((x, y) => y[1] - x[1]);
      return l.map(([hl, k]) => { const d = [`<b style="--sifre:${sifre(l.map((x) => x[1]))}">${fmt(k)}</b>`, `<span>Bare ${hvem}: ${esc(hlNavn(hl))}</span>`]; // tallet ytterst, som i figuren under
        return `<span class="saml-ulik saml-kun-${hvem.toLowerCase()}">${(hvem === 'A' ? d : d.reverse()).join(' ')}</span>`; }).join('');
    };
    const antall = (k) => k.reduce((s, x) => s + r[x].length, 0);
    const [alle, ...bokser] = SAML_VIS;
    const pakke = (under) => (x, i) => `<div class="saml-p${'ab'[i]}">${kloss('pakke')}${under(x, `<span class="tallmerke">${'AB'[i]}</span> `)}</div>`;
    const figur = (id, tittel, tekst, pakker, midt) => `<section class="kort saml-kort" aria-labelledby="${id}"><h2 id="${id}">${tittel}</h2><p>${tekst}</p><div class="saml-ramme"><div class="saml-figur"><svg class="saml-piler" aria-hidden="true" focusable="false"></svg>
${pakker}
<div class="saml-midt" role="group" aria-label="Vis tjenester">${midt}</div></div></div></section>`;
    // Boblen: de første tjenestene i boksen, med det som skiller, og en knapp til hele listen.
    const bobleFor = (v) => {
      const x = hls.find((h) => 'hl-' + h.hl === v), l = grupperI(v).flatMap(([k, , t]) => t.map((y) => [k, y]));
      const skille = (k, y) => (x ? (k === 'ab' ? '' : merke(k.toUpperCase(), [x.hl])) : y.bareA ? merke('A', y.bareA) + merke('B', y.bareB) : '');
      return `<div id="saml-boble-${esc(v)}">${l.slice(0, SAML_BOBLE).map(([k, y]) => `<span class="boble-linje saml-linje"><span>${tjTittel(y.tjeneste)}</span>${skille(k, y)}</span>`).join('')}${l.length > SAML_BOBLE ? `<button type="button" class="tf-lenkeknapp" tabindex="-1" data-saml-alle="${esc(v)}">og ${fmt(l.length - SAML_BOBLE)} til</button>` : ''}</div>`;
    };
    const boks = (v, klasse, fra, innhold, ekstra = '') => `<button type="button" class="saml-boks ${klasse}" data-saml-vis="${esc(v)}" data-fra="${fra}"${ekstra} aria-pressed="false" data-boble-knapp data-boble-fra="saml-boble-${esc(v)}">${innhold}</button>`;
    const skjul = hls.length > SAML_HL + 1 && tilstand.samlFlere !== f.a + '~' + f.b && !hls.slice(SAML_HL).some((x) => 'hl-' + x.hl === f.vis);
    const mest = Math.max(1, ...hls.flatMap((x) => [x.a, x.b])), tykk = (n) => (1.5 + n / mest * 13).toFixed(1);
    $('#saml-valg').innerHTML = `${figur('saml-f-tj', 'Hva pakkene gir', 'To piler betyr at tjenestene ligger i begge pakkene.',
      d.map(pakke((x, m) => `<dl class="saml-pakker"><dt>${m}<a href="${lenke('pakke', x.pakke.id)}">${esc(x.pakke.navn)}</a></dt><dd>${d[0].pakke.navn === d[1].pakke.navn ? `${esc(x.omrade.navn)}, ${x.omrade.gruppetype === 'Person' ? 'privatperson' : 'virksomhet'} ` : ''}<b>${pl(x.tilganger.length, 'tjeneste', 'tjenester')}</b></dd></dl>`)).join('\n'),
      bokser.map(([v, k, navn, fra]) => boks(v, 'saml-b-' + v, fra, `<span class="saml-tittel"><b class="saml-n" style="--sifre:${sifre(bokser.map((b) => antall(b[1])))}">${fmt(antall(k))}</b> <span>${navn}</span></span>${v === 'ulike' ? `<span class="saml-skiller">${skiller('A', 'bareA')}${skiller('B', 'bareB')}</span>` : ''}`, antall(k) ? '' : ' disabled')).join(''))}
${hls.length ? figur('saml-f-hl', 'Hvilke handlinger pakkene gir', 'Jo tykkere pil, jo flere tjenester. Størst forskjell står øverst.',
      d.map(pakke((x, m) => `<p class="saml-navn">${m}${esc(x.pakke.navn)}</p>`)).join('\n'),
      hls.map((x, i) => boks('hl-' + x.hl, 'saml-hb', (x.a ? 'a' : '') + (x.b ? 'b' : ''), `<b class="saml-ta"><span class="skjult">A: </span>${fmt(x.a)}</b><span>${esc(hlNavn(x.hl))}</span><b class="saml-tb"><span class="skjult">B: </span>${fmt(x.b)}</b>`, ` data-a="${tykk(x.a)}" data-b="${tykk(x.b)}"${skjul && i >= SAML_HL ? ' hidden' : ''}`)).join('') + (skjul ? `<button type="button" class="tf-lenkeknapp saml-flere">Vis ${hls.length - SAML_HL} handlinger til</button>` : '')) : ''}
<div hidden>${[...bokser.filter(([, k]) => antall(k)).map(([v]) => v), ...hls.map((x) => 'hl-' + x.hl)].map(bobleFor).join('')}</div>
<p class="til-kart"><button type="button" class="knapp sekundar liten" data-saml-vis="${alle[0]}" aria-pressed="false"><span>Vis alle forskjeller (<span class="saml-n">${fmt(antall(alle[1]))}</span>)</span></button>${rapportKnapp('sammenligning', f.a + '~' + f.b)}</p>
<div class="enk-filter" role="search" aria-label="Søk i tjenestene">${sokFeltHtml('saml-q', 'Søk i tjenestene', 'Tittel, id eller tjenesteeier', f.q)}</div>`;
    samlAlle = (v) => {
      const g = grupperI(v), knapp = $(`[data-saml-vis="${CSS.escape(v)}"]`);
      const innhold = h('div', { html: g.map(([, tittel, l]) => `${g.length > 1 ? `<h3>${esc(tittel)} (${fmt(l.length)})</h3>` : ''}<ul class="radliste">${l.map(rad).join('')}</ul>`).join('') });
      apneDialog(g.length > 1 ? hlNavn(v.slice(3)) : `${g[0][1]} (${fmt(g[0][2].length)})`, 'Tjenestene', innhold, knapp, ' saml-dialog');
    };
    for (const fig of document.querySelectorAll('.saml-figur')) {
      samlPiler(fig);
      if (window.ResizeObserver) new ResizeObserver(() => samlPiler(fig)).observe(fig);
    }
    tegnListe();
  };
  $('[data-saml]').addEventListener('submit', (e) => e.preventDefault());
  for (const k of ['a', 'b']) koblePakkeFelt('saml-' + k, omr, f[k], (v) => { f[k] = v; tilstand.visAlle = false; adresse(); hent(); });
  $('#saml-valg').addEventListener('click', (e) => {
    const flere = e.target.closest('.saml-flere'), b = e.target.closest('[data-saml-vis]');
    if (flere) { // figuren blir høyere, så ResizeObserver tegner pilene på nytt
      const skjulte = [...flere.parentElement.querySelectorAll('.saml-boks[hidden]')];
      skjulte.forEach((x) => { x.hidden = false; });
      flere.remove();
      skjulte[0].focus({ preventScroll: true });
      lukkBoble(); // ellers dekker den radene som nettopp kom frem
      tilstand.samlFlere = f.a + '~' + f.b; // «Vis alle» i listen tegner siden på nytt
    }
    if (!b) return;
    f.vis = b.dataset.samlVis; tilstand.visAlle = false; adresse(); tegnListe();
    // Listen står ofte under skjermkanten: rull til den ved klikk og trykk, ikke fra tastaturet.
    if (e.detail && $('#saml-status').getBoundingClientRect().bottom > innerHeight - 120) $('#saml-status').scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
  $('#saml-valg').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { if (nr === tilstand.teller) { f.q = e.target.value; adresse(); tegnListe(); } }, 150); });
  adresse();
  const forste = hent();
  if (tilstand.visAlle) await forste; // «Vis alle»: vis() er ferdig når listen er tegnet, så fokus kan settes. Ellers ventes det ikke: feltene kan brukes med en gang.
}

/* ---------- #/endringer og #/tips: endringsloggen (api/endringer) og innleggene (api/innlegg) ---------- */
// Nedtrekksmenyen med filterboksene lukkes ved trykk utenfor.
document.addEventListener('pointerdown', (e) => { const d = $('#innhold [data-endr-filter][open]'); if (d && !d.contains(e.target)) d.open = false; });
/** Kategoriene i loggen i gruppene i filteret: [nøkkel, navn, vises fra start]. Nøklene settes av endringslogg() i verktoy/bygg-data-lib.php. */
const ENDR_GRUPPER = [
  ['Tjenester', [['ny', 'Nye tjenester', true], ['borte', 'Fjernede tjenester', true], ['status', 'Satt i produksjon og ny status', true], ['utvikling', 'Satt under utvikling', false]]],
  ['Tilganger', [['pakker', 'Tilgangspakker', true], ['tilgang', 'Hvem som får tilgang', true], ['enkelt', 'Enkelttilgang og synlighet', true], ['roller', 'Roller', true]]],
  ['Annet', [['navn', 'Nytt navn', false], ['tekst', 'Beskrivelse og opplysninger', false], ['eiere', 'Tjenesteeiere', false]]],
];
const ENDRINGER = ENDR_GRUPPER.flatMap(([, valg]) => valg);
const ENDR_NAVN = Object.fromEntries(ENDRINGER);
const ENDR_STANDARD = ENDRINGER.filter(([, , paa]) => paa).map(([k]) => k);
const OBJEKTTYPE = { pakke: 'Tilgangspakke', tjeneste: 'Tjeneste', rolle: 'Rolle', eier: 'Tjenesteeier', omrade: 'Fullmaktsområde' };
const osloDag = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit' });
const hentEndringer = (valg) => api('endringer', valg);
/* Innleggene på Nyheter, tips og triks (api/innlegg). Skribenten sender nøkkelen fra Ditt arbeidsområde og får også utkastene. */
const innloggingsnokkel = () => les('navigator-roller-nokkel', '');
async function innleggApi(metode = 'GET', id = '', kropp = undefined, rute = 'innlegg') {
  const n = innloggingsnokkel();
  const svar = await fetch(adr.ROT + 'api/' + rute + (id ? '/' + encodeURIComponent(id) : '') + SPRAKVALG, {
    method: metode, headers: { Accept: 'application/json', ...(n ? { 'X-Nokkel': n } : {}), ...(kropp ? { 'Content-Type': 'application/json' } : {}) }, body: kropp && JSON.stringify(kropp),
  });
  const d = await svar.json().catch(() => null);
  if (!svar.ok || !d) throw Object.assign(new Error((d && d.feil) || `Serveren svarte ${svar.status}.`), { status: svar.status });
  if (metode !== 'GET') innleggBuffer.lofte = null;
  return d;
}
/* Favoritter (stjernen) og varsler (bjellen), se r_folger_* i roller.php. Krever innlogging i Ditt arbeidsområde. */
const FOLG = { favoritt: ['Favoritt', 'Lagt til i favorittene.', 'Fjernet fra favorittene.'], varsel: ['Varsle meg om endringer', 'Du varsles når dette endres.', 'Varselet er slått av.'] };
const folgInnlogget = () => innloggingsnokkel() !== '';
const folgBuffer = { lofte: null, nokkel: null };
async function folgApi(metode, kropp) {
  const svar = await fetch(adr.ROT + 'api/konto/folger' + SPRAKVALG, { method: metode, headers: { Accept: 'application/json', 'X-Nokkel': innloggingsnokkel(), ...(kropp ? { 'Content-Type': 'application/json' } : {}) }, body: kropp && JSON.stringify(kropp) });
  const d = await svar.json().catch(() => null);
  if (!svar.ok || !d) throw Object.assign(new Error((d && d.feil) || `Serveren svarte ${svar.status}.`), { status: svar.status });
  if (metode !== 'GET') folgBuffer.lofte = Promise.resolve(d);
  return d;
}
function hentFolger() {
  if (!folgInnlogget()) return Promise.resolve({ punkter: [] });
  const n = innloggingsnokkel();
  if (!folgBuffer.lofte || folgBuffer.nokkel !== n) {
    folgBuffer.nokkel = n;
    folgBuffer.lofte = folgApi('GET');
    folgBuffer.lofte.catch(() => { folgBuffer.lofte = null; });
  }
  return folgBuffer.lofte;
}
/** Knappene på siden til en pakke, tjeneste, rolle, tjenesteeier eller et fullmaktsområde. navn: bare i lister med flere. */
const folgKnapper = (type, id, navn = '') => Object.entries(FOLG).map(([felt, [tekst]]) => `<button type="button" class="kart-lenke rapport-knapp folg-knapp" data-folg="${felt}" data-folg-type="${esc(type)}" data-folg-id="${esc(id)}" aria-pressed="false">${ikon[felt]}<span>${tekst}${navn ? `<span class="skjult">: ${esc(navn)}</span>` : ''}</span></button>`).join('');
/** Viser hvilke knapper som er på. Uten svar fra serveren står de som av. */
async function tegnFolg() {
  if (!$('[data-folg]')) return;
  const d = await hentFolger().catch(() => ({ punkter: [] }));
  document.querySelectorAll('[data-folg]').forEach((k) => {
    const p = d.punkter.find((x) => x.type === k.dataset.folgType && x.id === k.dataset.folgId);
    k.setAttribute('aria-pressed', String(!!(p && p[k.dataset.folg])));
  });
}
async function endreFolg(k) {
  const { folg, folgType: type, folgId: id } = k.dataset;
  const paa = k.getAttribute('aria-pressed') !== 'true';
  const loggInn = () => {
    // Lagres når innloggingen er gjort (visInn i roller.js), også når lenken i e-posten åpnes i en ny fane.
    lagre('navigator-folg-venter', JSON.stringify({ tid: Date.now(), type, id, [folg]: true }));
    adr.gaa('#/roller/logg-inn');
  };
  if (!folgInnlogget()) { loggInn(); return; }
  try {
    await folgApi('PUT', { type, id, [folg]: paa });
    meld(FOLG[folg][paa ? 1 : 2]);
  } catch (f) {
    if (f.status === 401) { loggInn(); return; }
    meld(f.message);
  }
  tegnFolg();
}
/** Kategoriene for innlegg (R_INNLEGG_KATEGORIER i roller.php). Ikonene står i TYPE_IKON. */
const KATEGORIER = { nyhet: 'Nyhet', tips: 'Tips og triks' };
const innleggBuffer = { lofte: null, nokkel: null };
function hentInnlegg() {
  const n = innloggingsnokkel();
  if (!innleggBuffer.lofte || innleggBuffer.nokkel !== n) {
    const lofte = innleggApi();
    Object.assign(innleggBuffer, { lofte, nokkel: n });
    lofte.catch(() => { if (innleggBuffer.lofte === lofte) innleggBuffer.lofte = null; });
  }
  return innleggBuffer.lofte;
}
/** Sidene et innlegg kan lenke til med [[side:<nøkkel>]]: [adresse, navn]. Flyttes en side, endres bare adressen her. */
const SIDER = {
  endringer: ['#/endringer', 'Endringer'], enkelttilganger: ['#/enkelttilganger', 'Enkelttilganger'], omrader: ['#/omrader', 'Fullmaktsområder'], pakker: ['#/pakker', 'Tilgangspakker'],
  tjenester: ['#/tjenester', 'Tjenester'], rolleliste: ['#/rolleliste', 'Roller'], datakart: ['#/datakart', 'Figurer'], arbeidsomrade: ['#/roller', 'Ditt arbeidsområde'], 'min-side': ['#/roller/min-side', 'Min side'], om: ['#/om', 'Om tjenesten'], tilbakemelding: ['#/tilbakemelding', 'Gi tilbakemelding'], eposter: ['#/eposter', 'E-postene vi sender'], 'om-arbeidsomrade': ['#/om/egne-roller', 'Om Ditt arbeidsområde'], kontakt: ['#/kontakt', 'Kontakt'], virksomhet: ['#/virksomhet', 'Finn virksomhet'], pakkestatus: ['#/pakkestatus', 'Status på pakkene'], tilgjengelighet: ['#/tilgjengelighet', 'Tilgjengelighetserklæring'], mangler: ['#/tjenester?gjelder=ingen', 'Mangler opplysninger'],
};
/**
 * Teksten i et innlegg som HTML. Lagret form: avsnitt skilt med tom linje, «## » overskrift, «- » punkt, «:: » begrep med
 * forklaringen under (til neste begrep, en overskrift eller «::» alene på en linje), **fet**, _kursiv_,
 * [tekst](https://…) og [[type:id]] eller [[type:id|tekst]] for objekter og sider. objekter er navnene fra api/innlegg.
 * [[fast:navn]] er et tall, en tabell eller en figur fra dataene (bare på Om-siden, se settInnFast) og `kode` er kode. Omvendt
 * skråstrek foran et tegn gjør det til vanlig tekst. Adressen
 * til et objekt lages her, av lenke(), så lenkene følger med når sidene flyttes. Et objekt som ikke finnes, står uten lenke.
 */
function innleggHtml(tekst, objekter = {}) {
  const lenker = [];
  const gjem = (html) => `\u0001${lenker.push(html) - 1}\u0001`;
  const tilbake = (alt, n) => lenker[n].replace(/\u0001(\d+)\u0001/g, tilbake); // kode kan stå inni en lenke
  const linje = (t) => esc(t.replace(/\\([\\*_`[\]#:-])/g, (alt, tegn) => gjem(esc(tegn)))
    .replace(/\[\[([a-z]+):([^\]|]+)(?:\|([^\]]*))?\]\]/g, (alt, type, id, egen) => {
      if (type === 'fast') return gjem(`<span data-fast="${esc(id)}"></span>`);
      const [href, navn] = type === 'side' ? SIDER[id] || [] : [lenke(type, id), objekter[`${type}:${id}`]];
      const data = `data-obj="${esc(`${type}:${id}`)}" data-navn="${esc(navn)}"`;
      return gjem(navn ? `<a href="${esc(href)}" ${data}>${esc(egen || navn)}</a>` : `<span ${data}>${esc(egen || id)}</span>`);
    })
    .replace(/`([^`]+)`/g, (alt, k) => gjem(`<code class="mono kodeord">${esc(k)}</code>`))
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (alt, navn, url) => gjem(`<a class="ekstern" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(navn)}<span class="skjult" lang="nb"> (åpnes i nytt vindu)</span></a>`)))
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/_(.+?)_/g, '<em>$1</em>')
    .replace(/\u0001(\d+)\u0001/g, tilbake);
  let dl = false;
  const lukk = () => { const ut = dl ? '</dd></dl>' : ''; dl = false; return ut; };
  return String(tekst || '').split(/\n{2,}/).map((blokk) => {
    let html = '', liste = [], avsnitt = [];
    const tom = () => {
      if (avsnitt.length) html += `<p>${avsnitt.join('<br>')}</p>`;
      if (liste.length) html += `<ul>${liste.map((x) => `<li>${x}</li>`).join('')}</ul>`;
      liste = []; avsnitt = [];
    };
    for (const l of blokk.split('\n')) {
      if (l.startsWith('## ')) { tom(); html += `${lukk()}<h3>${linje(l.slice(3))}</h3>`; }
      else if (l.startsWith(':: ')) { tom(); html += `${dl ? '</dd>' : '<dl>'}<dt>${linje(l.slice(3))}</dt><dd>`; dl = true; }
      else if (l.trimEnd() === '::') { tom(); html += lukk(); }
      else if (l.startsWith('- ')) { if (avsnitt.length) tom(); liste.push(linje(l.slice(2))); }
      else if (l.trim()) { if (liste.length) tom(); avsnitt.push(linje(l)); }
    }
    tom();
    return html;
  }).join('') + lukk();
}
/** Like endringer fra samme eier samme dag samles i én post: [{dag, kat, eier, tekst, linjer}], i loggens rekkefølge. */
function samleEndringer(logg) {
  const poster = new Map();
  for (const x of logg) {
    const dag = osloDag.format(new Date(x.tid));
    const nokkel = JSON.stringify([dag, x.kat, x.eier, x.tekst, x.type === 'tjeneste' ? '' : x.navn, x.kat === 'ny' ? null : x.ref, x.endr]);
    if (!poster.has(nokkel)) poster.set(nokkel, { dag, kat: x.kat, eier: x.eier, tekst: x.tekst, linjer: [] });
    poster.get(nokkel).linjer.push(x);
  }
  return [...poster.values()];
}
/** Navnet på det som er endret. En tjeneste som er borte (uten id), har bare navnet på bokmål. */
const endrObjekt = (type, id, navn) => {
  const no = type === 'tjeneste' && (id === null ? tilstand.meta?.nbTitler : paaNorsk(id)) ? ' lang="no"' : '';
  return id === null ? (no ? `<span${no}>${esc(navn)}</span>` : esc(navn)) : `<a href="${lenke(type, id)}"${no}>${esc(navn)}</a>`;
};
const endrNavn = (x) => endrObjekt(x.type, x.id, x.navn);
const postTittel = (p) => (p.linjer.length > 1 ? `${pl(p.linjer.length, 'tjeneste', 'tjenester')} fra ${p.eier}` : p.linjer[0].navn);
const endrEier = (x) => (x.eierId ? `<a href="${lenke('eier', x.eierId)}">${esc(x.eier)}</a>` : esc(x.eier));
/** Teksten i en linje, med lenker på objektene den nevner (ref), og de som ikke fikk plass i teksten, i en liste under. */
function endrTekst(x) {
  const tekst = x.tekst || '';
  // For en ny tjeneste sier ref hva som gir den. Det står på tjenestens egen side, ikke her.
  const ref = x.kat === 'ny' ? [] : x.ref || [];
  const objekt = (r) => endrObjekt(...r);
  let html = '', pos = 0;
  const rest = [];
  for (const r of ref) {
    const i = tekst.indexOf(r[2], pos);
    if (i < 0) { rest.push(r); continue; }
    html += esc(tekst.slice(pos, i)) + objekt(r);
    pos = i + r[2].length;
  }
  const flere = rest.length ? `<details><summary>Vis ${pl(rest.length, 'til', 'til')}</summary><ul>${rest.map((r) => `<li>${objekt(r)}</li>`).join('')}</ul></details>` : '';
  return [html + esc(tekst.slice(pos)), flere + forOgNaa((x.endr || []).filter((e) => e.length > 1))];
}
/** Det som sto før, og det som står nå: endr = [[hva, før, nå, står på bokmål], …]. */
function forOgNaa(endr) {
  if (!endr.length) return '';
  const del = (navn, t, no) => `<dt>${navn}</dt><dd${no && t ? ' lang="no"' : ''}>${t ? esc(t) : '<i>Ikke oppgitt</i>'}</dd>`;
  return `<details class="for-naa"><summary>Vis før og nå</summary>${endr.map(([hva, for_, naa, no]) => `<p><strong>${esc(hva)}</strong></p><dl translate="no" data-tu-ekstra>${del('Før', for_, no)}${del('Nå', naa, no)}</dl>`).join('')}</details>`;
}
/** Linjen under navnet. Delene er HTML. */
const endrUnder = (...deler) => { const t = deler.filter(Boolean).join(' · '); return t && `<span class="endr-under" translate="no" data-tu-ekstra>${t}</span>`; };
const endrDetaljer = (x, ...foran) => { const [tekst, rest] = endrTekst(x); return endrUnder(...foran, tekst) + rest; };
const kortDato = (dag) => norskDato(dag).replace(/ \d{4}$/, '');
/** Én dag i loggen, sammenfattet: hva som skjedde, og hos hvilke tjenesteeiere. Det som er endret flere ganger, telles én gang. */
function dagensEndringer(linjer) {
  const liste = new Intl.ListFormat(adr.SPRAK === 'en' ? 'en-GB' : 'no'); // «no», for sprak.py bytter «nb» med «nn», og uten nynorsk i nettleseren blir det «and»
  const antall = (test) => new Set(linjer.filter(test).map((x) => x.id ?? x.navn)).size;
  const [nye, borte, enkelt, pakker, tilgang, roller] = ['ny', 'borte', 'enkelt', 'pakker', 'tilgang', 'roller'].map((kat) => antall((x) => x.kat === kat));
  const statuser = [...new Set(linjer.filter((x) => x.kat === 'status').map((x) => x.tekst))].map((s) => [s, antall((x) => x.kat === 'status' && x.tekst === s)]); // «Ny status: Fullført»
  const hva = liste.format([
    nye && pl(nye, 'ny tjeneste', 'nye tjenester'),
    borte && `${pl(borte, 'tjeneste', 'tjenester')} fjernet`,
    pakker && `endringer i ${pl(pakker, 'pakke', 'pakker')}`,
    tilgang && `endret tilgang til ${pl(tilgang, 'tjeneste', 'tjenester')}`,
    ...statuser.map(([s, n]) => `${pl(n, 'tjeneste', 'tjenester')} satt til «${s.replace(/^.*?: /, '')}»`),
    enkelt && `endret enkelttilgang eller synlighet for ${pl(enkelt, 'tjeneste', 'tjenester')}`,
    roller && `endringer i ${pl(roller, 'rolle', 'roller')}`,
  ].filter(Boolean));
  const per = new Map();
  for (const { eier } of linjer) if (eier) per.set(eier, (per.get(eier) || 0) + 1);
  const hvem = [...per].sort((a, b) => b[1] - a[1]).map(([navn]) => navn);
  return [hva[0].toUpperCase() + hva.slice(1), liste.format(hvem.length > 3 ? [...hvem.slice(0, 2), `${fmt(hvem.length - 2)} andre`] : hvem)];
}
/** De første avsnittene i et innlegg som ren tekst, frem til en liste eller overskrift. */
function innleggIngress(t) {
  const mal = document.createElement('template');
  mal.innerHTML = innleggHtml(t.tekst, t.objekter).replace(/<br>/g, ' ');
  mal.content.querySelectorAll('.skjult').forEach((e) => e.remove());
  const deler = [...mal.content.children], fra = deler.findIndex((e) => e.tagName === 'P'), til = deler.findIndex((e, i) => i > fra && e.tagName !== 'P');
  return fra < 0 ? '' : deler.slice(fra, til < 0 ? undefined : til).map((e) => e.textContent).join(' ');
}
/** Forsiden: siste endringer dag for dag, og de tre siste innleggene (de to nyeste med lengre ingress), i samme boks. */
function forsideNytt(logg) {
  const boks = (id, tittel, rader, href, alle) => `<section class="ogsa forside-nytt" aria-labelledby="${id}"><div class="ogsa-hode"><h2 id="${id}">${tittel}</h2></div>
${rader.length ? `<ul>${rader.join('')}</ul>` : '<p>Ingenting her ennå.</p>'}
<p><a href="${href}">${alle}</a></p></section>`;
  const dager = new Map();
  for (const x of logg) if (ENDR_STANDARD.includes(x.kat)) { const dag = osloDag.format(new Date(x.tid)); dager.set(dag, [...(dager.get(dag) || []), x]); }
  const tips = (liste) => boks('forside-tips-t', 'Nyheter, tips og triks', liste.filter((t) => !t.utkast).slice(0, 3).map((t, i) => `<li class="endr-dagen forside-tips${i < 2 ? ' lang' : ''}">${radIkon(t.kategori, true)}<strong>${kortDato(t.tid)}</strong><div><a href="${lenke('tips', t.id)}"><span class="skjult">${KATEGORIER[t.kategori]}: </span><span lang="no">${esc(t.tittel)}</span></a></div><div lang="no">${endrUnder(esc(innleggIngress(t)))}</div></li>`), '#/tips', 'Alle tips');
  // Innleggene ligger et annet sted enn dataene: resten av forsiden venter ikke på dem.
  hentInnlegg().then((d) => { const b = $('#forside-tips'); if (b) b.innerHTML = tips(d.innlegg); }).catch(() => {});
  return `<div class="nytt-boks">${boks('forside-endr-t', 'Siste endringer', [...dager].slice(0, 4).map(([dag, l]) => `<li class="endr-dagen">${radIkon(l.some((x) => x.kat === 'pakker') ? 'pakke' : l.some((x) => x.kat === 'roller') ? 'rolle' : 'tjeneste', true)}<strong>${kortDato(dag)}</strong>${dagensEndringer(l).map((t) => endrUnder(esc(t))).join('')}</li>`), '#/endringer', 'Alle endringer')}<div id="forside-tips"></div></div>`;
}
/** Én post på tidslinjen: datoen, punktet på linjen (ikon eller antall) og innholdet. dato er HTML fra tlDato(). */
const UKEDAGER = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag']; // nettleserne mangler nynorsk
const ukedag = (iso) => UKEDAGER[new Date(iso.slice(0, 10)).getUTCDay()];
/** «onsdag 30 des 2026» som et kalenderblad, og hele måneden for skjermlesere. */
const tlDato = (iso) => `<span class="tl-ukedag">${ukedag(iso)}</span> ${norskDato(iso).replace(/^(\d+)\.? (...)(\S*) (.*)$/, '<b>$1</b> <span aria-hidden="true">$2 $4</span><span class="skjult">$2$3 $4</span>')}`;
const tlPost = (tag, attr, dato, punkt, innhold) => `<${tag} class="tl-post"${attr}>${dato}<span class="tl-punkt" aria-hidden="true">${punkt}</span>${innhold}</${tag}>`;
function endringslisteHtml(logg, valgt) {
  const dager = new Map();
  for (const p of samleEndringer(logg.filter((x) => valgt.has(x.kat)))) dager.set(p.dag, [...(dager.get(p.dag) || []), p]);
  const alfa = (l) => [...l].sort((a, b) => a.navn.localeCompare(b.navn, 'nb'));
  const pille = (t) => (t ? `<span class="endr-pille">${esc(t)}</span>` : '');
  // Flere tjenester i én innførsel: hele raden åpner listen. Lenkene står i listen, for summary kan ikke ha lenker i seg.
  const fold = (tittel, under, merke, innhold) => `<li class="endr-fold"><details><summary>${radIkon('tjeneste', true)}<span><strong>${tittel}</strong>${endrUnder(...under)}</span>${pille(merke)}${ikon.apne}</summary><div class="endr-fold-inn">${innhold}</div></details></li>`;
  const rad = (x, status, merke) => `<li>${objektIkon(x.type, x.id)}<div>${endrNavn(x)}${endrDetaljer(status ? { ...x, tekst: '', ref: [] } : x, OBJEKTTYPE[x.type], endrEier(x))}</div>${pille(status || merke)}</li>`;
  const post = (p) => {
    const [x] = p.linjer;
    const [, status] = /^Ny status: ([^.]+)$/.exec(p.tekst || '') || [];
    if (p.linjer.length === 1) return rad(x, status, ENDR_NAVN[p.kat]);
    return fold(esc(postTittel(p)), [OBJEKTTYPE[x.type], status ? '' : esc(p.tekst)], status || ENDR_NAVN[p.kat],
      `${endrDetaljer(x, endrEier(x))}<ul class="endr-nye">${alfa(p.linjer).map((y) => `<li>${endrNavn(y)}</li>`).join('')}</ul>`);
  };
  const nye = (l) => {
    if (l.length < 2) return l.map((x) => rad(x, '', 'Ny tjeneste')).join('');
    const eiere = [...new Set(l.map((x) => x.eier))];
    return fold(pl(l.length, 'ny tjeneste', 'nye tjenester'), [esc(eiere.length > 3 ? `${eiere.slice(0, 2).join(', ')} og ${eiere.length - 2} til` : eiere.join(', '))], '',
      `<ul class="endr-nye">${l.map((x) => `<li>${endrNavn(x)}${endrDetaljer(x, endrEier(x))}</li>`).join('')}</ul>`);
  };
  // Innførslene med flere tjenester først, etter tjenesteeier, så enkeltradene etter navn.
  const nokkel = (p) => (p.linjer.length > 1 ? p.linjer[0].eier || '' : p.linjer[0].navn);
  const sorter = (l) => [...l].sort((a, b) => (a.linjer.length === 1) - (b.linjer.length === 1) || nokkel(a).localeCompare(nokkel(b), 'nb'));
  return [...dager].map(([dag, poster]) => tlPost('section', ` aria-labelledby="d-${dag}"`, `<h2 class="tl-dato" id="d-${dag}" tabindex="-1">${tlDato(dag)}</h2>`, fmt(poster.reduce((n, p) => n + p.linjer.length, 0)),
    `<div class="kort endr-dag"><ul>${nye(alfa(poster.filter((p) => p.kat === 'ny').flatMap((p) => p.linjer)))}${sorter(poster.filter((p) => p.kat !== 'ny')).map(post).join('')}</ul></div>`)).join('')
    || '<p class="mer">Ingen endringer i kategoriene du har valgt.</p>';
}
/** Linjegrafen over endringer per dag, fra den første til den siste dagen i loggen. Dager uten endringer er 0. Glideren ligger
 *  usynlig over grafen, så dagene kan leses med mus, finger, piltaster og skjermleser. Klikk eller Enter går til dagen i listen. */
function tegnEndringsgraf(el, logg, valgt) {
  const antall = new Map();
  for (const x of logg) { const d = osloDag.format(new Date(x.tid)); antall.set(d, (antall.get(d) || 0) + (valgt.has(x.kat) ? 1 : 0)); }
  const kjente = [...antall.keys()].sort();
  const dager = [];
  for (let t = Date.parse(kjente[0]); t <= Date.parse(kjente.at(-1)); t += 864e5) dager.push(new Date(t).toISOString().slice(0, 10));
  const tall = dager.map((d) => antall.get(d) || 0);
  const topp = Math.max(...tall);
  el.hidden = dager.length < 2 || !topp;
  if (el.hidden) return;
  const siste = dager.length - 1;
  const x = (i) => (i / siste) * 100, y = (n) => 100 - (n / topp) * 100;
  const linje = tall.map((n, i) => `${i ? 'L' : 'M'}${x(i).toFixed(2)} ${y(n).toFixed(2)}`).join('');
  const kort = (d) => norskDato(d).replace(/ \d{4}$/, '');
  el.innerHTML = `<div class="graf-hode"><h2>Endringer per dag</h2><output for="endr-dag"></output></div>
<div class="graf-flate"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="graf-fyll" d="${linje}L100 100L0 100Z"/><path class="graf-linje" d="${linje}"/></svg>
<span class="graf-topp" aria-hidden="true">${fmt(topp)}</span><i class="graf-sikte"></i><i class="graf-prikk"></i><input type="range" id="endr-dag" min="0" max="${siste}" value="${siste}" aria-label="Dag"></div>
<div class="graf-akse"><span>${kort(dager[0])}</span><span>${kort(dager[siste])}</span></div>`;
  const glider = $('input', el), flate = $('.graf-flate', el);
  const vis = () => {
    const i = Number(glider.value);
    const tekst = `${ukedag(dager[i])} ${kort(dager[i])}: ${pl(tall[i], 'endring', 'endringer')}`;
    flate.style.setProperty('--x', `${x(i)}%`);
    flate.style.setProperty('--y', `${y(tall[i])}%`);
    $('output', el).textContent = tekst;
    glider.setAttribute('aria-valuetext', tekst);
  };
  glider.addEventListener('input', vis);
  const pek = (e) => { const r = flate.getBoundingClientRect(); glider.value = Math.round(((e.clientX - r.left) / r.width) * siste); vis(); };
  // Til dagen i listen, eller den nærmeste med endringer.
  const gaTil = () => {
    const i = Number(glider.value);
    const j = tall.reduce((best, n, k) => (n && (best < 0 || Math.abs(k - i) <= Math.abs(best - i)) ? k : best), -1);
    const dag = $(`#d-${dager[j]}`);
    dag.focus({ preventScroll: true });
    dag.scrollIntoView({ block: 'start' });
  };
  flate.addEventListener('pointermove', pek);
  flate.addEventListener('click', (e) => { pek(e); gaTil(); });
  glider.addEventListener('keydown', (e) => { if (e.key === 'Enter') gaTil(); });
  vis();
}
/** «Historikk» på siden til et objekt: innleggene som lenker til det, og linjene i loggen som gjelder eller nevner det.
 *  Fylles inn i #nytt etter at siden er tegnet. pakker: for et fullmaktsområde, id-ene til pakkene i området.
 *  detaljer: for en tjeneste, feltene med datoene fra Altinn, så historikken også dekker tiden før loggen. */
async function fyllNytt(nr, type, id, pakker = [], detaljer = []) {
  const [logg, innlegg] = await Promise.all([hentEndringer({ filtre: false, ekstra: { objekt: `${type}:${id}` } }).catch(() => []), hentInnlegg().then((d) => d.innlegg).catch(() => [])]);
  const boks = $('#nytt');
  if (nr !== tilstand.teller || !boks) return;
  const selv = (t, i) => t === type && i === id;
  const gjelder = (t, i) => selv(t, i) || (t === 'pakke' && pakker.includes(i));
  const rader = innlegg.filter((t) => !t.utkast && Object.keys(t.objekter).some((k) => gjelder(k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1))))
    .map((t) => [t.tid, `<a href="${lenke('tips', t.id)}" lang="no">${esc(t.tittel)}</a>${endrUnder('Nyheter, tips og triks')}`, radIkon(t.kategori, true)]);
  for (const x of logg) {
    const hva = { ny: 'Ny tjeneste', borte: 'Tjenesten er fjernet' }[x.kat] || '';
    if (selv(x.type, x.id)) {
      const [tekst, rest] = endrTekst(x.kat === 'ny' ? { ...x, ref: [] } : x); // hva som gir tjenesten nå, står lenger ned på siden
      rader.push([x.tid, `<span>${[hva, tekst].filter(Boolean).join('. ')}</span>${rest}`, objektIkon(x.type, x.id)]);
    } else if (gjelder(x.type, x.id) || (type === 'eier' && x.eierId === id) || (x.ref || []).some((r) => gjelder(r[0], r[1]))) {
      // Pakken fikk tjenesten: på siden til tjenesten står det «Lagt til i tilgangspakken Lønn».
      const r = (x.ref || []).find((y) => selv(y[0], y[1])), retning = r && r[3];
      const lagt = retning && { pakke: { '+': 'Lagt til i tilgangspakken', '-': 'Tatt ut av tilgangspakken' }, rolle: { '+': 'Gis nå av rollen', '-': 'Gis ikke lenger av rollen' } }[x.type];
      rader.push([x.tid, lagt ? `<span>${lagt[retning]} ${endrNavn(x)}</span>` : endrNavn(x) + endrDetaljer(x, hva), objektIkon(x.type, x.id)]);
    }
  }
  // Datoene fra Altinn, når loggen ikke har noe eget om tjenesten den dagen.
  const dager = new Set(logg.filter((x) => selv(x.type, x.id)).map((x) => osloDag.format(new Date(x.tid))));
  for (const [felt, tekst] of [['createdAt', 'Registrert i Altinn'], ['updatedAt', 'Sist oppdatert i Altinn. Altinn oppgir ikke hva som ble endret.']]) {
    const tid = detaljer.find((d) => d.felt === felt)?.verdi, dag = tid && osloDag.format(new Date(tid));
    if (!tid || dager.has(dag)) continue;
    dager.add(dag);
    rader.push([tid, tekst, objektIkon(type, id)]);
  }
  if (!rader.length) return;
  rader.sort((a, b) => new Date(b[0]) - new Date(a[0]));
  const liste = (l) => `<ul>${l.map(([tid, html, ik]) => `<li><time class="endr-kat" datetime="${esc(tid)}">${norskDato(osloDag.format(new Date(tid)))}</time><div class="nytt-rad">${ik}<div>${html}</div></div></li>`).join('')}</ul>`;
  const vist = rader.length > 4 ? 3 : 4; // aldri «Vis 1 til»
  boks.innerHTML = `<section class="kort endr-dag" aria-labelledby="nytt-t"><div class="kort-hode"><h2 id="nytt-t">Historikk</h2><span class="sum">${tallmerker(fmt(rader.length))}</span></div>
${liste(rader.slice(0, vist))}${rader.length > vist ? `<details class="nytt-flere"><summary>Vis ${fmt(rader.length - vist)} til</summary>${liste(rader.slice(vist))}</details>` : ''}</section>`;
}
/** «Nytt for deg» på Min side: endringene i det brukeren følger (GET /api/konto/nytt), og de siste innleggene. */
function nyttForDeg(linjer, innlegg) {
  const rader = [
    ...innlegg.filter((t) => !t.utkast).slice(0, 3).map((t) => [t.tid, `<a href="${lenke('tips', t.id)}" lang="no">${esc(t.tittel)}</a>${endrUnder(KATEGORIER[t.kategori])}`, radIkon(t.kategori, true)]),
    ...linjer.map((x) => [x.tid, endrNavn(x) + endrUnder([{ ny: 'Ny tjeneste', borte: 'Tjenesten er fjernet' }[x.kat], x.tekst && esc(x.tekst)].filter(Boolean).join('. ')), objektIkon(x.type, x.id)]),
  ].sort((a, b) => new Date(b[0]) - new Date(a[0]));
  if (!rader.length) return '<p class="mer">Ingen nyheter ennå.</p>';
  const liste = (l) => `<ul>${l.map(([tid, html, ik]) => `<li><time class="endr-kat" datetime="${esc(tid)}">${norskDato(osloDag.format(new Date(tid)))}</time><div class="nytt-rad">${ik}<div>${html}</div></div></li>`).join('')}</ul>`;
  const vist = rader.length > 11 ? 10 : 11;
  return `<div class="endr-dag">${liste(rader.slice(0, vist))}${rader.length > vist ? `<details class="nytt-flere"><summary>Vis ${fmt(rader.length - vist)} til</summary>${liste(rader.slice(vist))}</details>` : ''}</div>`;
}
async function visEndringer(rute, nr) {
  const logg = await hentEndringer();
  if (nr !== tilstand.teller) return;
  const vis = new URLSearchParams(rute.q).get('vis');
  const valgt = new Set(vis === null ? ENDR_STANDARD : vis.split(',').filter((k) => k in ENDR_NAVN));
  $('#innhold').innerHTML = `<div class="inn">
<h1 class="h1" tabindex="-1">Endringer</h1>
<p class="ingress">Endringer i Altinn, sortert på dato.</p>
<div class="endr-linje"><details class="endr-filter" data-endr-filter><summary>${ikon.filter}<span>Filter</span>${ikon.apne}</summary><div class="endr-panel"><h2>Filter</h2>${ENDR_GRUPPER.map(([gruppe, valg]) => `<fieldset><legend>${esc(gruppe)}</legend>${valg.map(([k, navn]) => `<label><input type="checkbox" value="${k}"${valgt.has(k) ? ' checked' : ''}><span>${esc(navn)}</span> <span class="tall">${fmt(logg.filter((x) => x.kat === k).length)}</span></label>`).join('')}</fieldset>`).join('')}
<p class="endr-valg"><button type="button" class="tf-lenkeknapp" data-endr-alle>Vis alle</button> <button type="button" class="tf-lenkeknapp" data-endr-ingen>Skjul alle</button></p></div></details><span id="endr-status" role="status" aria-live="polite"></span></div>
<section class="kort graf" id="endr-graf" aria-label="Endringer per dag" hidden></section>
<div class="endr-kolonner"><aside id="endr-filter-plass" aria-label="Filter"></aside><div id="endr-liste" class="tl"></div></div>
</div>`;
  const bokser = [...document.querySelectorAll('[data-endr-filter] input')];
  const tegn = () => {
    tegnEndringsgraf($('#endr-graf'), logg, valgt);
    $('#endr-liste').innerHTML = endringslisteHtml(logg, valgt);
    $('#endr-status').textContent = `Viser ${fmt(logg.filter((x) => valgt.has(x.kat)).length)} av ${fmt(logg.length)} endringer`;
  };
  const oppdater = () => {
    valgt.clear();
    for (const b of bokser) if (b.checked) valgt.add(b.value);
    const standard = [...valgt].join() === ENDR_STANDARD.join();
    adr.skriv(`#/endringer${standard ? '' : '?vis=' + [...valgt].join()}`);
    tegn();
  };
  tegn();
  const boks = $('[data-endr-filter]');
  boks.addEventListener('change', oppdater);
  boks.addEventListener('keydown', (e) => { if (e.key === 'Escape' && boks.open && !FILTER_HOYRE.matches) { boks.open = false; $('summary', boks).focus(); } });
  for (const [knapp, paa] of [['alle', true], ['ingen', false]]) $(`[data-endr-${knapp}]`).addEventListener('click', () => { for (const b of bokser) b.checked = paa; oppdater(); });
  $('#hoyre').innerHTML = '';
  plasserEndringsfilter();
  tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, { tekst: 'Endringer' }]);
}
/** Filteret på Endringer står åpent til høyre for listen når det er plass, og ellers som en knapp over listen. */
const FILTER_HOYRE = window.matchMedia('(min-width: 901px)');
function plasserEndringsfilter() {
  const boks = $('[data-endr-filter]');
  if (!boks) return;
  boks.open = FILTER_HOYRE.matches;
  if (FILTER_HOYRE.matches) $('#endr-filter-plass').append(boks); else $('.endr-linje').prepend(boks);
}
FILTER_HOYRE.addEventListener('change', plasserEndringsfilter);
async function visTips(rute, nr) {
  if (rute.skriv) innleggBuffer.lofte = null; // det som redigeres, må være det siste
  const d = await hentInnlegg();
  if (nr !== tilstand.teller) return;
  $('#hoyre').innerHTML = '';
  const smuler = [{ tekst: 'Oversikt', href: '#/' }, { tekst: 'Nyheter, tips og triks', ...(rute.skriv ? { href: '#/tips' } : {}) }];
  if (rute.skriv) {
    const x = d.innlegg.find((t) => t.id === rute.skriv) || null;
    if (!d.kanSkrive || (!x && rute.skriv !== 'ny')) throw Object.assign(new Error(d.kanSkrive ? 'Innlegget finnes ikke.' : 'Du må være logget inn som skribent for å skrive innlegg.'), { status: 404 });
    const m = await import('./innlegg.js');
    if (nr !== tilstand.teller) return;
    m.visSkriv($('#innhold'), x, { h, api, meld, lenke, innleggApi, innleggHtml, sider: SIDER, omrader: tilstand.omrader, kategorier: KATEGORIER });
    tegnSmuler([...smuler, { tekst: x ? 'Rediger innlegg' : 'Nytt innlegg' }]);
    return;
  }
  // Innlegget lenken gjelder, står først, så siden kan åpnes øverst
  const valgt = d.innlegg.find((t) => t.id === rute.del);
  const resten = d.innlegg.filter((t) => t !== valgt);
  const linje = (liste) => `<div class="tl">${liste.map((t) => tlPost('div', t.kategori === 'tips' ? ' data-tips' : '', `<p class="tl-dato" aria-hidden="true">${tlDato(t.tid)}</p>`, TYPE_IKON[t.kategori], `<article class="kort tips" data-tu-ekstra><h2 id="h-${esc(t.id)}" lang="no" tabindex="-1">${esc(t.tittel)}</h2>
<p class="tips-meta">${t.utkast ? '<strong>Utkast</strong>, ' : ''}${KATEGORIER[t.kategori]}, <time datetime="${esc(t.tid.slice(0, 10))}">${norskDato(t.tid)}</time>, ${esc(t.forfatter)}</p>
<div lang="no">${innleggHtml(t.tekst, t.objekter)}</div>${d.kanSkrive ? `<p class="tips-valg"><a class="knapp sekundar liten" href="${lenke('tips', 'rediger', t.id)}">Rediger<span class="skjult"> ${esc(t.tittel)}</span></a></p>` : ''}</article>`)).join('')}</div>`;
  $('#innhold').innerHTML = `<div class="inn">
<h1 class="h1" tabindex="-1">Nyheter, tips og triks</h1>
${d.kanSkrive ? '<p class="tips-valg"><a class="knapp" href="#/tips/ny">Nytt innlegg</a></p>' : ''}
${valgt ? linje([valgt]) : ''}${valgt && resten.length ? '<h2 class="tips-flere">Flere innlegg</h2>' : ''}${resten.length ? linje(resten) : ''}${d.innlegg.length ? '' : '<p class="mer">Ingen innlegg ennå.</p>'}
</div>`;
  tegnSmuler(smuler);
}

/* ---------- #/datakart: oversikten og nettverkskartet (kart.js lastes første gang) ---------- */
/** Laster en stilfil i assets/. Klar også når den ikke finnes, så siden vises uten den. */
const lastStil = (fil) => new Promise((ok) => {
  const l = h('link', { rel: 'stylesheet', href: adr.ROT + 'assets/' + fil });
  l.addEventListener('load', ok);
  l.addEventListener('error', ok);
  document.head.append(l);
});
function lastKart() {
  if (!kart.mod) {
    kart.mod = Promise.all([import('./kart.js'), lastStil('kart.css')]).then(([m]) => m);
    kart.mod.catch(() => { kart.mod = null; });
  }
  return kart.mod;
}
/** Overskriften i Datakart, med forklaringen bak «Om kartet» (den felles boblen). Felles for oversikten og nettverkskartet. */
function kartHode(om, ...ekstra) {
  return h('div', { class: 'kart-hode' },
    h('h1', { class: 'h1 kart-h1', tabindex: '-1' }, 'Figurer'),
    h('button', { type: 'button', class: 'kart-knapp liten kart-om', 'data-boble-fra': 'kart-om-t', 'aria-describedby': 'kart-om-t' }, ikonEl('omkart'), h('span', {}, 'Om figurene')),
    ...ekstra,
    h('span', { id: 'kart-om-t', hidden: true }, om));
}
async function visDatakart(rute, nr) {
  if (erNettverk(rute.q)) await visNettverk(rute, nr);
  else await visOversikt(rute, nr);
  if (nr !== tilstand.teller) return;
  tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, { tekst: 'Figurer' }]);
}
/** #/datakart: klyngeoversikten (standard) og «Hvem eier hva», med visningsbryteren. Tilstanden står i adressen (se Oversikt i kart.js). */
async function visOversikt(rute, nr) {
  const [mod, data] = await Promise.all([lastKart(), api('kart', { filtre: false })]);
  if (nr !== tilstand.teller) return;
  const midt = $('#innhold');
  if (!kart.ov) {
    const rot = h('div', { class: 'kart ov', id: 'ov-rot' });
    kart.oSeksjon = h('div', { class: 'inn kart-side ov-side' },
      kartHode('Klyngeoversikten viser ett fullmaktsområde som et tre: området øverst, pakkene (eller leverandørene eller ressurstypene) under, og tjenestene under gruppen sin. «Hvem eier hva» viser hvor mange tjenester hver tjenesteeier har i hvert fullmaktsområde. ArchiMate tegner et område, en pakke, en tjenesteeier eller en rolle med ArchiMate-notasjon, med målsystemene og Altinn-plattformen, og kan lastes ned for Archi. Visningen står i adressen, så lenken kan deles.'),
      rot);
    midt.replaceChildren(kart.oSeksjon);
    kart.ov = new mod.Oversikt(rot, structuredClone(data), { for: tilstand.for, meld, endret: oppdaterBryter, sammenlign: () => sistSammenlignet, rapport: apneOversiktRapport, lukkBoble, typeIkon: { p: typeKloss('pakke'), o: typeKloss('omrade'), e: typeKloss('eier') }, enk: { tekst: ENK_TEKST, svg: GIS_IKON.enkelt, merke: enkMerke(true) }, tjIkon: radIkon('tjeneste', true), paaNorsk,
      // målsystemene (resourceReferences) til ArchiMate, og de egne rollene til «Vis for» når brukeren er logget inn
      malsystemer: () => api('malsystemer', { filtre: false }),
      egneRoller: async () => { try { if (!localStorage.getItem('navigator-roller-nokkel')) return null; } catch { return null; } const m = await lastRoller(); return m.egneRollerForKart(hlNavn); } });
    kart.oFiltre = tilstand.for;
    if (navigator.webdriver) window.__oversikt = kart.ov; // bare for testene (verktoy/test-datakart.js, Playwright)
  } else kart.ov.hentEgne(); // ut- og innlogging og endrede roller siden sist
  // En egen rolle i adressen (F5, lagret lenke) finnes først når de egne rollene er hentet.
  if (/utsnitt=egen(:|%3A)/i.test(rute.q)) { await kart.ov.egneLov; if (nr !== tilstand.teller) return; }
  if (!midt.contains(kart.oSeksjon)) midt.replaceChildren(kart.oSeksjon);
  $('#hoyre').innerHTML = '';
  if (kart.oFiltre !== tilstand.for) { kart.oFiltre = tilstand.for; kart.ov.settFiltre({ for: tilstand.for }); }
  kart.ov.settHash(rute.q);
}
/** #/datakart?nettverk=1: det fortløpende nettverkskartet (skjult inntil videre, men urørt). */
async function visNettverk(rute, nr) {
  // «Data for» filtreres i kartet.
  const [mod, data] = await Promise.all([lastKart(), api('kart', { filtre: false })]);
  if (nr !== tilstand.teller) return;
  const tData = performance.now();
  const midt = $('#innhold');
  let ny = false;
  let q = rute.q;
  if (!kart.inst) {
    const rot = h('div', { class: 'kart', id: 'kart-rot' });
    kart.seksjon = h('div', { class: 'inn kart-side' },
      kartHode('Velg en tilgangspakke, et søketreff eller en klynge, så tegnes det valgte: tjenestene på faste plasser etter tema, med lenker til pakker, tjenesteeiere og roller. Tilgangene er perler på lenkene. Alt står også i detaljskuffen, og visningen står i adressen.',
        h('p', { class: 'til-kart kart-rapport' }, h('button', { type: 'button', class: 'kart-lenke rapport-knapp', id: 'kart-rapport', 'aria-haspopup': 'dialog',
          onclick: (e) => apneKartRapport(e.currentTarget) }, ikonEl('skriv'), h('span', {}, 'Skriv ut og last ned (rapport, PNG, SVG)')))),
      rot);
    midt.replaceChildren(kart.seksjon);
    kart.inst = new mod.Datakart(rot, structuredClone(data), {
      for: tilstand.for, sokFelt, sokBoks: $('#kart-sok'), sokUtvalg: sokUtvalgHtml, apneSok, lukkSok, meld, endret: oppdaterBryter, flagg: 'nettverk=1',
    });
    kart.filtre = tilstand.for;
    if (navigator.webdriver) window.__datakart = kart.inst; // bare for røyktesten (verktoy/test-datakart.js, Playwright)
    ny = true;
  } else if (!midt.contains(kart.seksjon)) {
    midt.replaceChildren(kart.seksjon);
  }
  $('#hoyre').innerHTML = '';
  const f = tilstand.for;
  // Ved endret «Data for» mens adressen er kartets egen, er kartets tilstand fasit: valget som filteret skjuler,
  // huskes i kartet og kommer tilbake når filteret tillater det igjen (adressen er da skrevet om uten valget).
  const egen = rute.q === kart.inst.hash();
  if (kart.filtre !== f) { kart.filtre = f; kart.inst.settFiltre({ for: tilstand.for }); if (!egen) kart.inst.settHash(q); } else kart.inst.settHash(q);
  if (ny) kart.inst.maaling.fraData = performance.now() - tData;
}

/* ---------- #/roller: Ditt arbeidsområde (roller.js) ---------- */
const roller = { mod: null };
function lastRoller() {
  if (!roller.mod) {
    const css = new Promise((ok, feil) => {
      if ($('link[data-roller]')) { ok(); return; }
      const l = h('link', { rel: 'stylesheet', href: adr.ROT + 'assets/roller.css', 'data-roller': '1' });
      l.addEventListener('load', ok);
      l.addEventListener('error', () => { l.remove(); feil(new Error('Kunne ikke laste stilarket for Ditt arbeidsområde.')); });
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
    h, api, tilstand, gjelderFor: GF_KORT, meld, paaNorsk, hlNavn, hlRekkeEl, kartHref, endreFilter, kloss, vis: () => vis({ filterEndring: true }),
    gyldig: () => nr === tilstand.teller, tittel: () => {}, hentFolger, folgApi, hentInnlegg, nyttForDeg, folgKnapper, lenke, typeNavn: OBJEKTTYPE, hentVarsler, varselApi, varselRad, varselDag,
  });
}

/* ---------- #/om: Om tjenesten ---------- */
const OM_DELER = {
  hva: 'Hva tilganger.no er', bak: 'Hvem som står bak', sammenheng: 'Slik henger dataene sammen', dataflyt: 'Slik kommer dataene hit', enkelttilganger: 'Enkelttilganger', roller: 'Roller og tilgangspakker', mangler: 'Kjente mangler',
  'egne-roller': 'Ditt arbeidsområde', tilgjengelighet: 'Tilgjengelighet', personvern: 'Personvern', lisenser: 'Lisenser',
};
/** Lenkene med merkeikon i «Hvem som står bak». */
const OM_SOSIALE = {
  LinkedIn: ['https://www.linkedin.com/in/magnehg', 'M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z'],
  Facebook: ['https://www.facebook.com/profile.php?id=61596835476092', 'M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z'],
};
/** Figuren i «Slik henger dataene sammen»: liggende i full bredde, og stående på smal plass (app.css viser den ene). */
function omSammenheng(a) {
  const tegn = (klasse, bredde, hoyde, w, bokser, linjer) => `<svg class="${klasse}" viewBox="-2 -2 ${bredde + 4} ${hoyde + 4}" role="img" aria-label="Fullmaktsområder inneholder tilgangspakker, som gir handlinger på tjenester. Roller får tilgangspakker automatisk og kan gi tjenester direkte. Enkelttilgang gis for én tjeneste. Tjenesteeiere eier tjenestene.">
<defs><marker id="om-pil-${klasse}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z"/></marker></defs>
${linjer.map(([d, t, x, y, anker]) => `<path class="linje" d="${d}" marker-end="url(#om-pil-${klasse})"/><text x="${x}" y="${y}" font-size="14"${anker ? ` text-anchor="${anker}"` : ''}>${t}</text>`).join('')}
${bokser.map(([t, n, x, y, hoved]) => `<g transform="translate(${x} ${y})"><rect${hoved ? ' class="hoved"' : ''} width="${w}" height="66" rx="9"/><text x="${w / 2}" y="29" text-anchor="middle" font-size="17" font-weight="600">${t}</text><text x="${w / 2}" y="51" text-anchor="middle" font-size="15">${fmt(n)}</text></g>`).join('')}</svg>`;
  return `<div class="om-figur" data-fast="sammenheng">${tegn('bred', 880, 326, 200,
    [['Fullmaktsområde', a.omrader, 0, 0], ['Tilgangspakke', a.pakker, 340, 0, 1], ['Tjenesteeier', a.eiere, 680, 0], ['Rolle', a.roller, 0, 130], ['Tjeneste', a.tjenester, 680, 130, 1], ['Enkelttilgang', a.enkelttilganger, 340, 260]],
    [['M200 22H336', 'inneholder', 267, 14, 'middle'], ['M200 152H262V46H336', 'får automatisk', 272, 108], ['M540 33H616V150H676', 'gir handlinger på', 606, 108, 'end'], ['M200 176H676', 'gir direkte', 440, 168, 'middle'], ['M780 66V126', 'eier', 790, 101], ['M540 293H780V200', 'gis enkeltvis', 770, 250, 'end']])}${tegn('smal', 360, 456, 160,
    [['Fullmaktsområde', a.omrader, 0, 0], ['Rolle', a.roller, 200, 0], ['Tilgangspakke', a.pakker, 0, 130, 1], ['Tjeneste', a.tjenester, 0, 260, 1], ['Tjenesteeier', a.eiere, 0, 390], ['Enkelttilgang', a.enkelttilganger, 200, 390]],
    [['M80 66V126', 'inneholder', 88, 102], ['M220 66V163H164', 'får automatisk', 228, 128], ['M340 66V280H164', 'gir direkte', 332, 226, 'end'], ['M80 196V256', 'gir handlinger på', 88, 232], ['M80 390V330', 'eier', 88, 366], ['M225 390V306H164', 'gis enkeltvis', 233, 354]])}</div>`;
}
/** Figuren i «Slik kommer dataene hit»: kallene til Altinn, det serveren gjør, og det nettstedet viser. */
/** Avsenderen API-ene ser (User-Agent). Holdes i takt med USER_AGENT i verktoy/bygg-data-lib.php (test-api.php sjekker det). */
const BRUKERAGENT = 'tilganger.no/1.0 (+https://tilganger.no/kontakt)';
/** Kallene serveren gjør til Altinn, i «Slik kommer dataene hit» og på kontaktsiden. */
const ALTINN_KALL = `<h3>Hver time: ca. 10–20 kall</h3><p>Lister over pakker, roller, tjenester og endringer, og det som er endret siden sist.</p>
<h3>Annenhver time fra 07 til 17: ca. 170 kall</h3><p>Da sjekker vi også hvilke pakker hver rolle gir. Pakkene sjekker vi hver time, med ett samlet kall.</p>
<h3>Hver natt klokken 04: flere tusen kall</h3><p>Da henter vi alt på nytt.</p>
<h3>Høyst 10 kall samtidig</h3><p>Det er ingen fast pause mellom kallene. Ber API-et oss om å vente (429), halverer vi antallet samtidige kall og venter så lenge det ber om, i høyst ett minutt.</p>`;
function omDataflyt(varsler) {
  const punkter = (l) => `<ul>${l.map((x) => `<li>${x}</li>`).join('')}</ul>`;
  return `<ol class="om-flyt" data-fast="dataflyt">
<li>${ALTINN_KALL}</li>
<li class="hoved"><h3>Serveren vår</h3>${punkter(['Setter dataene sammen', varsler ? 'Stopper og varsler om avvik hvis noe feiler eller tallene faller uventet mye' : 'Stopper hvis noe feiler eller tallene faller uventet mye', 'Bytter ut alt på én gang og noterer hva som er endret'])}</li>
<li><h3>tilganger.no</h3>${punkter(['Utforsk, søk og Figurer', 'Oppdateringer og varsler', 'Ditt arbeidsområde'])}</li></ol>`;
}
async function visOm(rute, nr) {
  // Om-siden bruker tall for hele datasettet, uten filtre.
  const [m, innlegg] = await Promise.all([
    api('meta', { filtre: false }),
    Promise.race([hentInnlegg().catch(() => null), new Promise((r) => { setTimeout(r, 1500); })]), // siden venter ikke lenge på dem
  ]);
  if (nr !== tilstand.teller) return;
  const a = m.antall;
  const km = m.kjenteMangler || {};
  const ukjente = km.rollekoderUtenTreff || [];
  // Rollelisten delt opp etter hva «rollene» er (meta.rollegrupper), med navnene på det som ikke står i søket (meta.rolleoversikt).
  const rg = m.rollegrupper || {};
  const ro = m.rolleoversikt || [];
  const kode = (k) => `<code class="mono">${esc(k).replace(/:/g, ":<wbr>")}</code>`;
  const navnI = (...g) => ro.filter((r) => g.includes(r.gruppe));
  const pakkekoder = km.pakkeIderSomRollekode || navnI('pakkekode').map((r) => r.id);
  const andreKoder = navnI('intern-kode', 'ukjent').map((r) => r.id);
  // rollenavnene fra dataene (som «Organisasjonsledd i offentlig sektor») står i et eget span, så testene kan skille dem fra teksten
  // data-fast er felt som følger dataene. I redigeringen kan de fjernes, men ikke skrives i.
  const felt = (id, html, klasse = '') => `<span${klasse && ` class="${klasse}"`} data-fast="${id}">${html}</span>`;
  const antall = (id, n) => felt(id, fmt(n));
  const punktliste = (l) => `<ul>${l.map((x) => `<li>${x}</li>`).join('')}</ul>`;
  const fastListe = (id, l, klasse = '') => punktliste(l).replace('<ul', `<ul${klasse && ` class="${klasse}"`} data-fast="${id}"`);
  const navneliste = (g) => fastListe(`navn-${g}`, navnI(g).sort((x, y) => x.navn.localeCompare(y.navn, 'nb')).map((r) => `<a href="${lenke('rolle', r.id)}">${esc(r.navn)}</a>`), 'om-rollenavn');
  const TEKNISK = {
    hovedadministrator: ['Hovedadministrator (intern mal)', 'Altinns liste over tilgangspakkene den som har tilgangspakken Hovedadministrator, kan gi videre. Den vises på tilgangspakken <a href="#/pakke/hovedadministrator">Hovedadministrator</a>.'],
    rettighetshaver: ['Rettighetshaver', 'Koblingen som lagres når noen får delegert tilgangspakker eller enkelttilganger.'],
    'appstyrt-rettighetshaver': ['Appstyrt rettighetshaver', 'Delegering som en app styrer, for eksempel for én instans.'],
    agent: ['Agent', 'Koblingen ved klientdelegering, når et regnskaps- eller revisorfirma gir en ansatt tilgang til en kunde.'],
    supplier: ['Supplier', 'Koblingen for leverandører i Maskinporten.'],
  };
  const vergeUten = navnI('vergemal');
  const rolleRader = [
    ['<a href="#/rolleliste">Roller i Enhetsregisteret</a>', rg.er, `<p>Den som er oppført med rollen, får tilgangspakkene som hører til, automatisk. Noen roller, som <a href="#/rolle/prokurist">prokura</a> og <a href="#/rolle/signerer">signatur</a>, gir ingen tilganger i Altinn. Regnskapsfører- og revisorrollen ligger vanligvis på firmaet; de ansatte får tilgang gjennom klientdelegering. Noen av rollene:</p><ul><li><a href="#/rolle/daglig-leder">Daglig leder</a></li><li><a href="#/rolle/styreleder">Styrets leder</a></li><li><a href="#/rolle/innehaver">Innehaver</a></li><li><a href="#/rolle/regnskapsforer">Regnskapsfører</a></li><li><a href="#/rolle/revisor">Revisor</a></li></ul>`],
    ['<a href="#/rolle/privatperson">Privatperson</a>', rg.folkeregisteret, '<p>Fra Folkeregisteret. Den som er registrert, får tilgangspakkene for privatpersoner automatisk.</p>'],
    ['<a href="#/rolle/innbygger-konkursbo-administrator">Konkursbo administrator</a>', rg.konkursbo, `<p>Bostyreren gir rollen til en medhjelper, som da automatisk får disse tilgangspakkene for hvert konkursbo:</p><ul><li><a href="#/pakke/hovedadministrator">Hovedadministrator</a></li><li><a href="#/pakke/konkursbo-lesetilgang">Konkursbo lesetilgang</a></li><li><a href="#/pakke/konkursbo-skrivetilgang">Konkursbo skrivetilgang</a></li></ul>`],
    ['Vergemålsområder', rg.vergemal, `<p>Fra Vergemålsregisteret (Sivilrettsforvaltningen). Den som er oppnevnt som verge for et område, får tilgangspakken for området automatisk. ${fmt((rg.vergemal || 0) - vergeUten.length)} områder er det samme som en tilgangspakke og vises bare som tilgangspakken.</p>${vergeUten.length ? `<p>${fmt(vergeUten.length)} av områdene gir ingen tilganger i Altinn i dag:</p>${navneliste('vergemal')}` : ''}`],
    ['Roller i Digitalt dødsbo', rg.dodsbo, `<p>Fra domstolene. Tildeles av tingretten eller gis mellom arvinger.</p>${navneliste('dodsbo')}`],
    ['Brukertype', rg.brukertype, '<p><a href="#/rolle/selvregistrert">Selvregistrert bruker</a>. Opprettes automatisk og kan ikke tildeles.</p>'],
    ['Andre registreringer i Enhetsregisteret (gir ingen tilganger)', rg['er-relasjon'], `<p>Beskriver forholdet mellom to enheter, ikke noe en person har:</p>${navneliste('er-relasjon')}`],
    ['Tekniske koblinger i Altinn', rg.teknisk, `<p>Står i rollelisten i Altinn, men er ikke noe man tildeles eller har:</p><dl data-fast="tekniske-koblinger">${navnI('teknisk').map((r) => TEKNISK[r.id] || [esc(r.navn), esc(r.beskrivelse || '')]).map(([t, x]) => `<dt>${t}</dt><dd>${x}</dd>`).join('')}</dl>`],
    ['Koder i tjenestenes regler', (rg['intern-kode'] || 0) + (rg.ukjent || 0) + (rg.pakkekode || 0), `<p>Koder som står i reglene til enkelte tjenester, men som ingen kan ha. Id-ene for tilgangspakker brukt som rollekode er trolig feil i tjenestens regel.</p>${fastListe('koder', [...andreKoder, ...pakkekoder].map(kode))}`],
  ].filter(([, n]) => n);
  const seksjon = (id, innhold) => `<section id="om-${id}" class="om-seksjon" aria-labelledby="h-${id}"><h2 id="h-${id}" tabindex="-1"><span class="om-nr"></span><span data-om-tittel>${OM_DELER[id]}</span></h2><div class="om-innhold">${innhold}</div></section>`;
  const kjede = [['omrader', 'Fullmaktsområde'], ['pakke', 'Tilgangspakke'], ['enkelt', 'Tilgang'], ['tjeneste', 'Tjeneste'], ['eier', 'Tjenesteeier']];
  // Ikonene i kjeden: rutenett = område, eske = tilgangspakke, nøkkel = tilgang, dokument = tjeneste, bygning = tjenesteeier.
  const mangler = [
    km.tjenesterUtenRegler != null ? `${antall('uten-regler', km.tjenesterUtenRegler)} av ${antall('antall-tjenester', a.tjenester)} tjenester har ingen policy-regler i kildene. For dem vet vi ikke hvilke pakker og roller som gir hvilke handlinger.` : null,
    ukjente.length ? `${felt('ukjente-koder', pl(ukjente.length, 'rollekode', 'rollekoder'))} i tjenestenes regler finnes ikke i rollelisten i Altinn.${rg.dodsbo ? ` ${fmt(rg.dodsbo)} av dem er roller i Digitalt dødsbo og vises med lesbart navn.` : ''}`
      + (pakkekoder.length ? ` ${antall('pakkekoder', pakkekoder.length)} er id-er for tilgangspakker brukt som rollekode (${felt('liste-pakkekoder', pakkekoder.map(kode).join(', '))}), trolig feil i tjenestens regel.` : '')
      + (andreKoder.length ? ` Resten er interne koder eller koder ingen kan ha (${felt('liste-koder', andreKoder.map(kode).join(', '))}).` : '')
      + ' Disse vises ikke som roller, bare under «Alle» i detaljkortet for tjenesten.' : null,
    km.tjenesterUtenRegisterpost ? `${antall('uten-registerpost', km.tjenesterUtenRegisterpost)} tjenester finnes bare i pakke-API-et og ikke i tjenesteregisterets ressursliste. For dem viser vi bare feltene pakke-API-et har.` : null,
    km.ukjentePakkerIRegler && km.ukjentePakkerIRegler.length ? `${felt('ukjente-pakker', pl(km.ukjentePakkerIRegler.length, 'pakke', 'pakker'))} i reglene finnes ikke i pakkeeksporten: ${felt('liste-ukjente-pakker', km.ukjentePakkerIRegler.map(kode).join(', '))}.` : null,
    m.utvalg.ingen.tjenester ? `${antall('uten-gruppe', m.utvalg.ingen.tjenester)} tjenester har verken målgruppe eller tilgangspakke. De står i en egen liste: <a href="#/tjenester?gjelder=ingen">Mangler opplysninger</a>.` : null,
    km.tjenesterUtenEier ? `${antall('uten-eier', km.tjenesterUtenEier)} tjenester mangler tjenesteeier.` : null,
    'Tilgangspakker per rolle er hentet for én organisasjonsform (variant KOMM). For noen roller gir andre organisasjonsformer andre pakker; for eksempel står tilgangspakken Forretningsforer eiendom ikke på rollen Forretningsfører, og to tilgangspakker for norskregistrerte utenlandske foretak (NUF) står ikke på noen rolle.',
  ].filter(Boolean);
  const nokler = [
    [NOKLER.tema, 'Valgt fargetema'], [NOKLER.temaFor, 'Fargetemaet du hadde før Ekstra tilgjengelig visning valgte Høy kontrast'],
    [NOKLER.for, 'Data for: virksomheter (verdien virksomhet), privatpersoner (verdien person) eller alle (standard)'],
    ['navigator-innlegg', 'Nyheter, tips og triks: et innlegg du skriver på, til det er lagret (bare for skribenter)'],
    ['navigator-folg-venter', 'Favoritten eller varselet du valgte før du logget inn (til du har logget inn)'],
    ['navigator-roller-nokkel', 'Ditt arbeidsområde: innloggingen i denne nettleseren (bare når du har logget inn)'],
    ['navigator-roller-maskert', 'Ditt arbeidsområde: kallenavnet eller e-postadressen din'], ['navigator-roller-sist', 'Ditt arbeidsområde: sist åpnede arbeidsområde'],
    ['navigator-innlogging', 'Innlogging med Google, Microsoft eller Facebook: en tilfeldig verdi til innloggingen er fullført'],
    ['navigator-roller-visning', 'Ditt arbeidsområde: om «Alle tjenester tilgangsprofilen gir» vises alfabetisk eller tematisk'],
    [NOKLER.kort, 'Detaljkortet for tjenesten: sentrale opplysninger (standard) eller alle'], [NOKLER.detaljert, 'Detaljert visning: på (1, standard) eller av (0, kompakt visning)'], [NOKLER.tilgjengelig, 'Ekstra tilgjengelig visning: tekst ved ikonene og «?» i detaljkortet'],
    [NOKLER.bredde, 'Full sidebredde'], ['navigator-statistikk', 'Svaret ditt på om vi kan telle besøket (ja eller nei)'],
    [NOKLER.kartBredde, 'Figurer: standard bredde (0) eller hele bredden (1, standard)'],
  ];
  $('#innhold').innerHTML = `<div class="inn om">
<nav class="om-toc" aria-label="Innhold på siden"><p class="etikett"><span>Innhold</span></p>
<ol></ol></nav>
<article class="om-tekst">
<p class="etikett"><span>Brukerveiledning</span></p>
<section id="om-ingress"><h1 class="h1" tabindex="-1"><span data-om-tittel>Om tjenesten</span></h1>
<div class="om-innhold ingress"><p>tilganger.no viser hvordan tilganger henger sammen, fra fullmaktsområdet en tilgangspakke hører til, og helt fram til tjenesten og tjenesteeieren. Her står hva de ulike tilgangene er, og hva dataene ikke dekker.</p></div></section>
<p class="varsel om-dato">${ikon.info}<span>Nettstedet ble sist generert ${esc(hentetTekst(m.generert).replace(/^\D+(?=\d)/, ''))}, basert på data hentet fra Altinn ${esc(hentetTekst(m.hentet).replace(/^\D+(?=\d)/, ''))}.</span></p>
${seksjon('hva', `<p>Tilganger deles inn i tilgangspakker. En pakke hører til ett fullmaktsområde og gir handlinger (for eksempel Les eller Skriv) i en rekke tjenester. Hver tjeneste eies av en tjenesteeier. tilganger.no følger denne kjeden:</p>
<ol class="kjede" data-fast="kjede" aria-label="Kjeden">${kjede.map(([ik, k], i) => `<li>${i ? '<svg class="kjede-pil" aria-hidden="true" width="30" height="24" viewBox="0 0 30 24"><path d="M1 8.5h15V1.5L29 12 16 22.5v-7H1z"/></svg>' : ''}<span class="kjede-boks">${kloss(ik, 'kl-lys')}<span>${k}</span></span></li>`).join('')}</ol>
<p>Kjeden kan leses begge veier. Fra en tilgangspakke ser du tjenestene den gir tilgang til. Fra en tjeneste ser du alle tilgangspakkene som gir tilgang til den, og rollene tilgangen følger direkte av («Gis også av»).</p>
<p>Tilgangsstyringen i Altinn kan også styre tilgang til eksterne tjenester, for eksempel fagsystemer og andre løsninger utenfor Altinn.</p>`)}
${seksjon('bak', `<p>tilganger.no er utviklet som et privat initiativ fra Magne Haagen Grøtting.</p>
<p>Les mer på ${nyttVinduLenke('https://magnehg.no', 'magnehg.no')} eller legg meg til på LinkedIn. Har du lyst til å følge med på andre ting jeg lager, kan du legge til Facebook-siden Grøtting fikser saken.</p>
<p class="til-kart" data-fast="profiler">${Object.entries(OM_SOSIALE).map(([navn, [url, d]]) => `<a class="kart-lenke" href="${url}" target="_blank" rel="noopener"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="${d}"/></svg><span>${navn}</span><span class="skjult"> (åpnes i nytt vindu)</span></a>`).join('')}</p>
<p>Tjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.</p>`)}
${seksjon('sammenheng', `<p>En tjeneste kan nås via en tilgangspakke, direkte fra en rolle eller som enkelttilgang.</p>
${omSammenheng(a)}`)}
${seksjon('dataflyt', `<p>Serveren henter alt fra de åpne API-ene til Altinn. Nettleseren din henter dem bare fra tilganger.no. Alt hentes på nytt hver natt klokken 04, og ellers ser serveren etter endringer hver time.</p>
${omDataflyt(innlegg && innlegg.varslerDrift)}
<p>Går noe galt, viser siden de forrige dataene. tilganger.no henter ingen opplysninger om hvem som har tilganger.</p>
<p>Eier du et API vi henter fra? <a href="#/kontakt">Se hvordan vi bruker det, og hvordan du når oss</a>.</p>`)}
${seksjon('enkelttilganger', `<p>En <strong>enkelttilgang</strong> (enkeltrettighet) er tilgang til én bestemt tjeneste, gitt enkeltvis i stedet for gjennom en hel tilgangspakke. Når du gir noen fullmakt i Altinn, kan du velge slike tjenester hver for seg. De samme tjenestene kan i tillegg være med i tilgangspakker eller følge direkte av roller, for eksempel i Enhetsregisteret.</p>
<p>Om en tjeneste kan delegeres enkeltvis, bestemmer tjenesteeieren (feltet <code class="mono kodeord">delegable</code> i tjenesteregisteret). <span data-fast="antall-enkelt">${fmt(a.enkelttilganger)}</span> av <span data-fast="antall-tjenester">${fmt(a.tjenester)}</span> tjenester kan delegeres enkeltvis, og <span data-fast="antall-ikke-enkelt">${fmt(a.tjenester - a.enkelttilganger)}</span> kan ikke det. Listen <a href="#/enkelttilganger">Enkelttilganger</a> viser dem gruppert per tjenesteeier, med søk og filter. På hver tjeneste står det «Kan delegeres enkeltvis» eller ikke.</p>
<p><strong>Altinn bestemmer hva den enkelte faktisk får.</strong> tilganger.no viser hva som er registrert, for alle tjenester og pakker, også dem du selv ikke har tilgang til. Hva du kan se og delegere i Altinn, avhenger av rollene du har i Enhetsregisteret, tilgangspakkene og enkelttilgangene du har fått, og av reglene til tjenesteeieren.</p>`)}
${seksjon('roller', `<p>Det som kan deles ut i Altinn, er <strong>tilgangspakker</strong> og <strong>enkelttilganger</strong>. Noe kommer også automatisk, fordi du er oppført i et register. Den som er oppført som for eksempel daglig leder eller styreleder i Enhetsregisteret, får automatisk en rekke tilgangspakker, også tilgangspakken <a href="#/pakke/hovedadministrator">Hovedadministrator</a>. Den som er oppført som revisor, får automatisk tilgangspakkene <a href="#/pakke/ansvarlig-revisor">Ansvarlig revisor</a> og <a href="#/pakke/revisormedarbeider">Revisormedarbeider</a>. På hver tilgangspakke står det hvilke roller den følger automatisk av.</p>
<p>Tallet «Roller» (<span data-fast="antall-roller">${fmt(a.roller)}</span>) teller rollene i Enhetsregisteret, Privatperson og Konkursbo administrator. Rollelisten i Altinn inneholder mer enn roller; slik er den delt opp:</p>
<dl>${rolleRader.map(([t, n, x], i) => `<dt>${t} (${antall(`gruppe-${i + 1}`, n)})</dt><dd>${x}</dd>`).join('\n')}</dl>
<p>Tekniske koblinger og koder i reglene er ikke noe man tildeles eller har. De står ikke i søket, rollelistene eller tallene, bare under «Alle» i detaljkortet for tjenesten.</p>`)}
${seksjon('mangler', `<ul>${mangler.map((x) => `<li>${x}</li>`).join('')}</ul>`)}
${seksjon('egne-roller', `<p><a href="#/roller">Ditt arbeidsområde</a> lar en virksomhet bygge tilgangsprofiler og skreddersydde tilgangspakker for en type ansatt sitt tjenestelige behov, for eksempel Personalleder og Skoleleder. En tilgangsprofil er et utvalg av Altinns tilgangspakker, skreddersydde tilgangspakker og enkelttilganger (tjenester valgt enkeltvis). Tilgangsprofilen finnes ikke i Altinn, men er en liste for den enkelte bruker, som for eksempel kan benyttes ved oppsett av integrasjoner eller manuell tilgangsstyring. Ingen tilganger gis eller endres i Altinn.</p>
<h3>Innlogging</h3>
<p>Du logger inn med e-postadressen og et passord du velger selv. Er du ny, eller har du glemt passordet, får du en lenke på e-post der du velger passord. Den virker i 30 minutter. Innloggingen lagres i nettleseren (nøkkelen <code class="mono kodeord">navigator-roller-nokkel</code>) til du logger ut.</p>
<p>Logger du inn på Min side, kan du ha favoritter og varsler uten å lage et arbeidsområde.</p>
<h3>Deling</h3>
<p>Et arbeidsområde har en delingslenke som bare gir lesetilgang. Endringer krever at du er redaktør og logger inn med din egen e-post. Eieren inviterer redaktører.</p>
<h3>Endringslogg</h3>
<p>Hver endring føres med tidspunkt og e-postadresse, og vises bare for redaktører. Loggen beholdes i 12 måneder.</p>
<h3>Lagringstid</h3>
<p>Arbeidsområdet lagres som en fil på serveren så lenge det er i bruk. Er det ikke åpnet på 12 måneder, varsles redaktørene, og det slettes 30 dager etter. Innloggingslenker slettes etter 24 timer, invitasjoner virker i 7 dager.</p>`)}
${seksjon('tilgjengelighet', `<p>Vi har som mål å oppfylle alle krav til tilgjengelighet som stilles til offentlige nettsteder, selv om tilganger.no drives av en privatperson. I <a href="#/tilgjengelighet">tilgjengelighetserklæringen</a> ser du hvilke krav som er oppfylt, og hva som ikke er ferdig prøvd.</p>`)}
${seksjon('personvern', `<p>Utforsk og Figurer bruker kun offentlige metadata om tilganger og tjenester, inneholder ingen personopplysninger og krever ingen innlogging.</p>
<h3>Finn virksomhet</h3>
<p>Viser navnene på dem som har en rolle i virksomheten. De er offentlige og hentes fra Enhetsregisteret når du slår opp. Vi lagrer dem ikke, og Google Analytics får ikke vite hvem du slår opp.</p>
<h3>Ditt arbeidsområde</h3>
<p>I <a href="#/om/egne-roller">Ditt arbeidsområde</a> lagres e-postadressen til hver redaktør i en egen kontofil på serveren. Logger du inn på Min side, lagres adressen, favorittene og varslene dine i en slik fil. Den slettes etter 12 måneder uten innlogging, hvis du ikke har varsler på eller er med i et arbeidsområde.</p>
<p>Når innlogging med passord, Google, Microsoft eller Facebook er slått på, lagres passordet bare som en kode som ikke kan leses tilbake. Fra Google, Microsoft og Facebook får vi e-postadressen din og en id. Id-en lagres også bare som en kode, og slettes når du kobler fra.</p>
<p>E-postadressen brukes bare til innloggingslenker, invitasjoner og varsler du selv slår på. Den vises bare for redaktørene i arbeidsområdene dine, og slettes når du velger «Slett konto». Du kan lese <a href="#/eposter">e-postene vi sender</a>.</p>
<p>Skriv ikke personnavn eller andre personopplysninger i tilgangsprofiler og pakker.</p>
<h3>Slik sletter du dataene dine</h3>
<ol>
<li>Logg inn på <a href="#/roller/min-side">Min side</a>.</li>
<li>Er du eier av et arbeidsområde, må du først slette det eller overføre det til en annen redaktør. Det gjør du under «Innstillinger» i arbeidsområdet.</li>
<li>Velg «Slett konto» under «Kontoen din», og bekreft.</li>
</ol>
<p>Da slettes e-postadressen, passordet, favorittene og varslene dine med en gang. Det kan ikke angres. Det du har endret i andres arbeidsområder, blir stående i loggen med skjult e-postadresse.</p>
<p>Vil du beholde kontoen, kan du fjerne favoritter og varsler én og én under «Favoritter».</p>
<h3>Tilbakemeldinger</h3>
<p>Sender du en <a href="#/tilbakemelding">tilbakemelding</a>, får du først en e-post der du bekrefter tilbakemeldingen og e-postadressen din. Når du har bekreftet, sendes teksten og e-postadressen til driftsansvarlig på e-post. Bekrefter du ikke innen 24 timer, slettes tilbakemeldingen. Er du logget inn, er adressen alt bekreftet, og tilbakemeldingen sendes med en gang.</p>
<h3>Besøksstatistikk</h3>
<p>Sier du ja til å telle besøket ditt, bruker vi Google Analytics gjennom Google Tag Manager. Da lagrer Google informasjonskapsler i nettleseren din og får vite hvilke sider du åpner, hva du søker etter og IP-adressen din.</p>
<p>Sier du nei, lastes ingenting av dette. Ditt arbeidsområde er aldri med. Du kan endre valget med «Informasjonskapsler» nederst på siden.</p>
<h3>Skrifter</h3>
<p>Skriftene lastes fra Google Fonts, som dermed ser IP-adressen til nettleseren din.</p>
<h3>Innstillinger i nettleseren</h3>
<p>Innstillingene dine lagres bare i nettleseren (localStorage), under disse nøklene:</p>
<dl>${nokler.map(([k, x]) => `<dt><code class="mono kodeord">${k}</code></dt><dd>${x}</dd>`).join('')}</dl>`)}
${seksjon('lisenser', '<p>Skriftene IBM Plex Sans, IBM Plex Serif og IBM Plex Mono er under SIL Open Font License.</p><p>Logoene og våpnene tilhører tjenesteeierne og er hentet fra Altinns register. De viser hvem som eier tjenestene, ikke at tjenesteeierne står bak tilganger.no.</p>')}
<p class="om-tilbake"><a href="#/">${ikon.tilbake}Tilbake til tilganger.no</a></p>
</article></div>`;
  $('#hoyre').innerHTML = '';
  tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, { tekst: 'Om tjenesten' }]);
  tegnOmInnhold();
  settOmIkoner();
  if (innlegg) fyllOm(innlegg);
  else hentInnlegg().then((d) => { if (nr === tilstand.teller) fyllOm(d); }).catch(() => {});
}
/** #/kontakt: siden User-Agent viser til, for dem som eier API-ene vi henter fra. */
function visKontakt() {
  $('#innhold').innerHTML = `<div class="inn kontakt"><article class="om-tekst">
<p class="etikett"><span>For deg som eier et API</span></p>
<h1 class="h1" tabindex="-1">Slik bruker vi API-et ditt</h1>
<p class="ingress">Ser du «tilganger.no» i loggen, er det serveren vår som henter åpne data fra Altinn og Enhetsregisteret. Vi vil gjerne høre fra deg hvis vi bør gjøre det annerledes.</p>
<h2>Kontakt</h2>
<p>Finnes det en bedre måte å hente dataene på enn mange enkeltkall, for eksempel en samlet fil, bruker vi gjerne den. Si også fra om du ønsker færre kall eller andre tidspunkter.</p>
<p class="til-kart"><a class="kart-lenke" href="#/tilbakemelding">Skriv til oss</a></p>
<p>tilganger.no drives av Magne Haagen Grøtting. Les mer på ${nyttVinduLenke('https://magnehg.no', 'magnehg.no')}.</p>
<h2>Hva vi henter</h2>
<p><strong>Fra Altinn:</strong> bare åpne opplysninger om tilgangspakker, roller og tjenester. Vi logger ikke inn, henter ingen personopplysninger og endrer ingenting.</p>
<p><strong>Fra Enhetsregisteret:</strong> opplysningene om en virksomhet når noen slår den opp, med navnene på dem som har en rolle. Vi lagrer dem ikke. Et søk gir 2 kall, og et oppslag gir opptil 14.</p>
<h2>Hvor ofte vi spør Altinn</h2>
<div class="kontakt-kall">${ALTINN_KALL}</div>
<p>Antall besøk på tilganger.no påvirker ikke antall kall til Altinn.</p>
<h2>Slik kjenner du oss igjen</h2>
<p>Alle kallene har denne avsenderen i User-Agent:</p>
<p><code>${BRUKERAGENT}</code></p>
</article></div>`;
  $('#hoyre').innerHTML = '';
  tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, { tekst: 'Om tjenesten', href: '#/om' }, { tekst: 'Kontakt' }]);
}
/** #/personvern og #/vilkar: innloggingen hos Google, Microsoft og Facebook krever at de står på egne adresser. */
const ARK = {
  personvern: () => ['Personvern', `<p>Ansvarlig er Magne Haagen Grøtting, som privatperson. <a href="#/tilbakemelding">Ta kontakt</a>.</p>
<p>Du kan bruke tilganger.no uten å logge inn eller oppgi noe om deg selv.</p>
<h2>Når du logger inn</h2>
<table class="ark-tabell"><thead><tr><th scope="col">Dette lagrer vi</th><th scope="col">Hvorfor</th><th scope="col">Hvor lenge</th></tr></thead><tbody>
${[
    ['E-post, passord og kallenavn', 'Logge deg inn', 'Til du sletter kontoen, eller 12 måneder uten bruk'],
    ['Id fra Google, Microsoft eller Facebook', 'Logge deg inn, hvis du velger det', 'Til du kobler fra'],
    ['Favoritter og varselvalg', 'Vise og varsle om det du følger', 'Til du endrer dem'],
    ['Varsler', 'Vise hva som har skjedd', '90 dager'],
    ['Nettleserens varseladresse', 'Sende nettleservarsler, hvis du slår dem på', 'Til du slår dem av'],
    ['Arbeidsområder og endringslogg', 'Lage og dele tilgangsprofiler', '12 måneder uten bruk'],
    ['Tilbakemeldinger', 'Svare deg', 'Til de er besvart'],
  ].map(([hva, hvorfor, tid]) => `<tr><th scope="row">${hva}</th><td>${hvorfor}</td><td>${tid}</td></tr>`).join('')}
</tbody></table>
<p>Vi trenger opplysningene for å gi deg tjenesten du ber om. Passord og id lagres som koder som ikke kan leses tilbake. E-postadressen vises bare for redaktørene i arbeidsområdene dine og for den som driver siden.</p>
<h2>Andre som er involvert</h2>
<ul>
<li>one.com lagrer dataene og sender e-post for oss.</li>
<li>Google leverer skriftene og ser IP-adressen din.</li>
<li>Google Analytics brukes bare hvis du sier ja. Du kan endre valget med «Informasjonskapsler» nederst på siden.</li>
<li>Nettleservarsler sendes kryptert gjennom Google, Apple, Mozilla eller Microsoft.</li>
<li><a href="#/virksomhet">Finn virksomhet</a> viser offentlige navn fra Enhetsregisteret. Vi lagrer dem ikke.</li>
</ul>
<h2>Dine rettigheter</h2>
<p>Du kan slette kontoen på <a href="#/roller/min-side">Min side</a>. Det du har endret i et arbeidsområde, blir stående i loggen med skjult e-postadresse. Vil du se eller rette noe, <a href="#/tilbakemelding">ta kontakt</a>. Du kan klage til ${nyttVinduLenke('https://www.datatilsynet.no', 'Datatilsynet')}.</p>
<p>Les <a href="#/om/personvern">mer om personvern</a> på Om-siden.</p>`],
  vilkar: () => ['Vilkår', `<p>tilganger.no er gratis og drives av Magne Haagen Grøtting som et privat initiativ. Siden har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.</p>
<ul>
<li>Opplysningene hentes fra åpne kilder og kan ha feil. Det er Altinn som gjelder.</li>
<li>Du er ansvarlig for det du lagrer. Ikke skriv personopplysninger i profiler og pakker.</li>
<li>Kontoer som misbrukes, kan stenges.</li>
<li>Tjenesten kan endres eller legges ned. Da får du beskjed på e-post, så du rekker å hente ut det du har lagret.</li>
</ul>
<p>Se også <a href="#/personvern">Personvern</a>.</p>`],
};
function visArk(type) {
  const [tittel, html] = ARK[type]();
  $('#innhold').innerHTML = `<div class="inn kontakt ark"><article class="om-tekst"><h1 class="h1" tabindex="-1">${tittel}</h1>
${html}
<p class="ark-dato">Oppdatert 31. desember 2026</p></article></div>`;
  $('#hoyre').innerHTML = '';
  tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, { tekst: tittel }]);
}
/** #/tilgjengelighet: tilgjengelighetserklæringen (tilgjengelighet.js lastes første gang). */
let erklaeringMod = null;
async function visErklaering(nr) {
  if (!erklaeringMod) {
    erklaeringMod = Promise.all([import('./tilgjengelighet.js'), lastStil('tilgjengelighet.css')]).then(([m]) => m);
    erklaeringMod.catch(() => { erklaeringMod = null; });
  }
  const m = await erklaeringMod;
  if (nr !== tilstand.teller) return;
  const [tittel, html] = m.erklaering({ rot: adr.ROT, nyttVinduLenke });
  $('#innhold').innerHTML = `<div class="inn kontakt ark uu"><article class="om-tekst"><h1 class="h1" tabindex="-1">${tittel.replace(/erklæring$/, '&shy;$&')}</h1>
${html}</article></div>`;
  $('#hoyre').innerHTML = '';
  tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, { tekst: tittel }]);
  m.kobleErklaering($('#innhold .uu'));
}
/** #/virksomhet: oppslag i Enhetsregisteret (virksomhet.js lastes første gang). */
let virksomhetMod = null;
async function visVirksomhet(rute, nr) {
  if (!virksomhetMod) {
    virksomhetMod = Promise.all([import('./virksomhet.js'), lastStil('virksomhet.css')]).then(([m]) => m);
    virksomhetMod.catch(() => { virksomhetMod = null; });
  }
  const m = await virksomhetMod;
  if (nr !== tilstand.teller) return;
  $('#hoyre').innerHTML = '';
  tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, { tekst: 'Finn virksomhet' }]);
  await m.vis($('#innhold'), rute.id, { esc, fmt, pl, kloss, lenke, api, tjTittel, feilBoks, gjelder: () => nr === tilstand.teller });
}
/** Punkter i ordlistene som er en lenke til en pakke eller rolle, får ikonet for det i stedet for prikk. «Andre registreringer»
 *  (navn-er-relasjon) er forhold mellom virksomheter, ikke roller. */
function settOmIkoner() {
  fjernOmIkoner();
  for (const a of document.querySelectorAll('#innhold .om-tekst dd li > a:only-child')) {
    const type = a.closest('[data-fast="navn-er-relasjon"]') ? 'virksomhet' : (/^#\/(pakke|rolle)\//.exec(adr.lagret(a)) || [])[1];
    if (type) a.before(h('span', { class: 'om-ik', html: typeKloss(type) }));
  }
}
const fjernOmIkoner = () => document.querySelectorAll('#innhold .om-ik').forEach((e) => e.remove());
/** Innholdslisten og kapittelnumrene, etter kapitlene som står på siden. */
function tegnOmInnhold() {
  const { del } = lesRute();
  $('.om-toc ol').innerHTML = [...document.querySelectorAll('#innhold .om-seksjon')].map((s, i) => {
    $('.om-nr', s).textContent = `${i + 1}. `;
    const id = s.id.slice(3);
    return `<li><a href="#/om/${id}"${del === id ? ' aria-current="location"' : ''}><span class="nr">${i + 1}</span><span>${esc($('[data-om-tittel]', s).textContent)}</span></a></li>`;
  }).join('');
}
/** Delene av Om-siden som er skrevet på nettstedet (tekster i api/innlegg, id «om-<del>»), i stedet for tekstene i visOm.
 *  Nye kapitler har id «om-ny-<bokstaver>» og står sist. Et slettet kapittel fra visOm er en tekst med skjult: true. */
function fyllOm(d) {
  if (adr.SPRAK !== 'nb') return; // kapitlene som er skrevet på nettstedet, er på bokmål
  const tekster = d.tekster || {};
  for (const x of Object.values(tekster).filter((t) => t.id.startsWith('om-ny-')).sort((a, b) => new Date(a.tid) - new Date(b.tid))) {
    $('#innhold .om-tilbake').before(h('section', { id: x.id, class: 'om-seksjon', 'aria-labelledby': `h-${x.id.slice(3)}` },
      h('h2', { id: `h-${x.id.slice(3)}`, tabindex: '-1' }, h('span', { class: 'om-nr' }), h('span', { 'data-om-tittel': '' })), h('div', { class: 'om-innhold' })));
  }
  const rediger = async (x, fra) => {
    const nr = tilstand.teller;
    innleggBuffer.lofte = null;
    const [m, siste] = await Promise.all([import('./innlegg.js'), hentInnlegg().catch(() => null)]);
    if (nr !== tilstand.teller) return;
    if (siste && ((siste.tekster || {})[x.id] || {}).endret !== fra) { await vis(); meld('Teksten er endret et annet sted. Nå vises den siste.'); return; }
    m.visSkriv($('#innhold'), x, { h, api, meld, lenke, innleggApi, innleggHtml, settInnFast, sider: SIDER, omrader: tilstand.omrader,
      ferdig: async () => { await vis(); const s = document.getElementById(x.id); if (s) s.scrollIntoView(); } });
    $('#innhold .h1').focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  };
  const lagre = async (metode, id, kropp, melding) => {
    try { await innleggApi(metode, id, kropp); meld(melding); } catch (f) { meld(f.message); }
    innleggBuffer.lofte = null;
    await vis();
  };
  const knapp = (tekst, om, onclick) => h('button', { type: 'button', class: 'knapp sekundar liten', onclick }, tekst, om ? h('span', { class: 'skjult' }, ' ' + om) : null);
  const slettede = [];
  for (const del of document.querySelectorAll('#innhold .om section')) {
    const x = tekster[del.id];
    const [tittel, innhold] = [del.querySelector('[data-om-tittel]'), del.querySelector('.om-innhold')];
    const fast = Object.fromEntries([...innhold.querySelectorAll('[data-fast]')].map((e) => [e.dataset.fast, e]));
    if (x) { tittel.textContent = x.tittel; tittel.lang = innhold.lang = 'no'; del.dataset.tuEkstra = ''; }
    if (x && x.skjult) { slettede.push(x); del.remove(); continue; }
    // En lagret tekst som bare er et felt som ikke finnes lenger, gir teksten fra visOm.
    const [, bare] = /^\[\[fast:([a-z-]+)\]\]$/.exec(x ? x.tekst : '') || [];
    if (x && !(bare && !fast[bare])) {
      innhold.innerHTML = innleggHtml(x.tekst, x.objekter);
      settInnFast(innhold, fast);
    }
    if (!d.kanSkrive) continue;
    const { endret } = x || {};
    const navn = tittel.textContent;
    del.append(h('p', { class: 'tips-valg' },
      knapp('Rediger', navn, () => { fjernOmIkoner(); rediger({ objekter: {}, ...x, id: del.id, tittel: navn, html: innhold.innerHTML, fast }, endret); }),
      del.id === 'om-ingress' ? null : knapp('Slett', navn, () => {
        if (del.id.startsWith('om-ny-')) { if (confirm(`Slette kapittelet «${navn}»? Det kan ikke angres.`)) lagre('DELETE', del.id, { endret }, 'Kapittelet er slettet.'); return; }
        if (confirm(`Slette kapittelet «${navn}»? Du kan hente det tilbake nederst på siden.`)) lagre('PUT', del.id, { tittel: navn, tekst: x ? x.tekst : '', skjult: true, endret }, 'Kapittelet er slettet.');
      })));
  }
  tegnOmInnhold();
  settOmIkoner();
  if (!d.kanSkrive) return;
  $('#innhold .om-tilbake').before(h('p', { class: 'tips-valg om-nytt' },
    knapp('Nytt kapittel', '', () => {
      // Et kapittel som er påbegynt, men ikke lagret, fortsetter der det var.
      let utkast = {};
      try { utkast = JSON.parse(localStorage.getItem('navigator-innlegg')) || {}; } catch { /* privat modus */ }
      const id = Object.keys(utkast).find((k) => k.startsWith('om-ny-') && !tekster[k])
        || 'om-ny-' + [...crypto.getRandomValues(new Uint8Array(10))].map((n) => String.fromCharCode(97 + (n % 26))).join('');
      rediger({ objekter: {}, id, tittel: '', html: '', fast: {} });
    }),
    // Var kapittelet uendret da det ble slettet, er det ingen egen tekst å ta vare på.
    ...slettede.map((x) => knapp(`Hent tilbake «${x.tittel}»`, '', () => (x.tekst ? lagre('PUT', x.id, { tittel: x.tittel, tekst: x.tekst, endret: x.endret }, 'Kapittelet er tilbake.')
      : lagre('DELETE', x.id, { endret: x.endret }, 'Kapittelet er tilbake.'))))));
}
/** Bytter [[fast:<navn>]] i en tekst med tallet, tabellen eller figuren fra dataene. */
function settInnFast(rot, fast) {
  for (const e of rot.querySelectorAll('span[data-fast]')) {
    const inn = fast[e.dataset.fast];
    if (!inn) { e.remove(); continue; }
    (inn.tagName !== 'SPAN' && e.parentElement.tagName === 'P' && e.parentElement.childNodes.length === 1 ? e.parentElement : e).replaceWith(inn.cloneNode(true));
  }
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
  if (!filterEndring) $('dialog.tf-dialog')?.remove(); // Tilbake og Frem i nettleseren: vinduet hører til forrige side
  document.body.classList.toggle('om-modus', ['om', 'kontakt', 'virksomhet', 'tilgjengelighet', ...Object.keys(ARK)].includes(rute.type));
  document.body.classList.toggle('kart-modus', rute.type === 'datakart');
  document.body.classList.toggle('kart-nettverk', iNettverk(rute));
  document.body.classList.toggle('roller-modus', rute.type === 'roller');
  document.body.classList.toggle('forside-modus', rute.type === 'start');
  if (rute.type !== 'start') plasserSok(false);
  if (rute.type !== 'roller') { const k = $('#roller-konto'); if (k) k.hidden = true; }
  plasserSprak();
  const konto = folgInnlogget() ? 'Min side' : 'Logg inn';
  $('#konto-knapp').dataset.boble = konto;
  $('#konto-tekst').textContent = konto;
  settPlassholder(rute.type === 'datakart' && !iNettverk(rute) ? 'oversikt' : rute.type);
  if (!iNettverk(rute) && $('#kart-sok').childNodes.length) { lukkSok(); }
  oppdaterBryter();
  tegnInnstillinger();
  hentVarsler().then(lesSidensVarsler, () => {});
  const midt = $('#innhold');
  midt.setAttribute('aria-busy', 'true');
  try {
    const [meta, omr] = await Promise.all([api('meta'), api('omrader')]);
    if (nr !== tilstand.teller) return;
    tilstand.meta = meta;
    tilstand.omrader = omr;
    for (const o of omr) {
      tilstand.omradeNavn[o.id] = o.navn;
      for (const p of o.pakker) tilstand.pakkeOmrade[p.id] = o.id;
    }
    tegnOmrader();
    $('#bunn-data').innerHTML = `<span>${esc(hentetTekst(tilstand.meta.hentet))}</span> <span>Versjon ${APPVERSJON}</span> <a href="#/om">Om tjenesten</a> <a href="#/tips">Nyheter, tips og triks</a> <a href="#/endringer">Endringer</a> <a href="#/tilbakemelding">Gi tilbakemelding</a>${GTM ? ' <button type="button" data-samtykke>Informasjonskapsler</button>' : ''}${sprakLenker()}`;
  } catch (f) {
    if (nr !== tilstand.teller) return;
    plasserSok(false);
    midt.innerHTML = feilBoks(f, true);
    midt.removeAttribute('aria-busy');
    return;
  }
  if (!sammePakke && !filterEndring && !sammeOm && !sammeKart && !(rute.type === 'datakart' && (iNettverk(rute) ? kart.inst : kart.ov))) {
    // innholdet fra side.php står til siden er klar
    if (!(tilstand.forsteVisning && midt.querySelector('.inn'))) { plasserSok(false); midt.innerHTML = skjelett(3); }
    // side.php har satt disse for siden som ble lastet; de gjelder ikke den neste
    if (!tilstand.forsteVisning) document.querySelectorAll('link[rel="canonical"], meta[name="robots"]').forEach((e) => e.remove());
    $('#hoyre').innerHTML = '';
  }
  try {
    if (rute.type === 'pakke') await visPakke(rute, nr);
    else if (rute.type === 'tjeneste') await visTjeneste(rute, nr);
    else if (rute.type === 'rolle') await visRolle(rute, nr);
    else if (rute.type === 'eier') await visEier(rute, nr);
    else if (rute.type === 'sok') await visSok(rute, nr);
    else if (rute.type === 'om') await visOm(rute, nr);
    else if (rute.type === 'kontakt') visKontakt();
    else if (ARK[rute.type]) visArk(rute.type);
    else if (rute.type === 'tilgjengelighet') await visErklaering(nr);
    else if (rute.type === 'virksomhet') await visVirksomhet(rute, nr);
    else if (rute.type === 'datakart') await visDatakart(rute, nr);
    else if (rute.type === 'omrade') await visOmrade(rute, nr);
    else if (rute.type === 'enkelttilganger') await visEnkelttilganger(rute, nr);
    else if (rute.type === 'liste') await visListe(rute, nr);
    else if (rute.type === 'pakkestatus') await visPakkestatus(rute, nr);
    else if (rute.type === 'sammenlign') await visSammenlign(rute, nr);
    else if (rute.type === 'endringer') await visEndringer(rute, nr);
    else if (rute.type === 'tips') await visTips(rute, nr);
    else if (rute.type === 'roller') await visRoller(rute, nr);
    else if (rute.type === 'ukjent') throw Object.assign(new Error('Siden finnes ikke.'), { status: 404 });
    else await visStart(nr);
  } catch (f) {
    if (nr !== tilstand.teller) return;
    plasserSok(false);
    midt.innerHTML = feilBoks(f, true);
    $('#hoyre').innerHTML = '';
    tegnSmuler([{ tekst: 'Oversikt', href: '#/' }, { tekst: f.status === 404 || f.status === 400 ? 'Ikke funnet' : 'Feil' }]);
  }
  if (nr !== tilstand.teller) return;
  midt.removeAttribute('aria-busy');
  tegnFolg();
  const under = rute.type === 'tips' && rute.del ? $('#h-' + CSS.escape(rute.del)) : rute.type === 'pakke' && rute.tj ? $('#hoyre .panel-tittel') : null;
  document.title = [under, $('#innhold .h1, #innhold .feil h1')].map((e) => e && e.textContent.trim().replace(/\u00ad/g, '')).filter(Boolean).concat('tilganger.no').join(' – ');
  $('title').lang = !under && $('#innhold .h1 [lang="no"], #innhold .h1[lang="no"]') ? 'no' : ''; // et tjenestenavn på bokmål på en annen språkversjon
  const bla = tilstand.bla;
  tilstand.bla = null;
  // Fokus: flytt til ny overskrift ved navigasjon (ikke ved første visning eller filterendring).
  const smal = matchMedia('(max-width: 900px)').matches;
  kortPlass = sammePakke && rute.tj ? Math.max(0, 16 - $('.kolonner').getBoundingClientRect().top) : 0;
  holdKort();
  if ((rute.type === 'om' || rute.type === 'tips') && rute.del) {
    const hd = $('#h-' + CSS.escape(rute.del));
    if (hd && rute.type === 'om') hd.scrollIntoView({ block: 'start' }); else window.scrollTo({ top: 0 });
    if (hd) hd.focus({ preventScroll: true });
  } else if (!tilstand.forsteVisning && !filterEndring && !sammeKart && !$('.sok').contains(document.activeElement)) {
    if (sammePakke && rute.tj !== forrige.tj) {
      const pt = $('#hoyre .panel-tittel');
      // Pilknappene: fokus blir på samme pil (eller på den andre ved enden), så det går an å bla videre.
      const pil = bla && ($(`#hoyre [data-bla="${bla}"]`) || $('#hoyre [data-bla]'));
      if (pil) {
        pil.focus({ preventScroll: true });
        lukkBoble();
        meld(`${$('#hoyre .k-blaing .tall').textContent}: ${pt.textContent}`);
      } else if (pt) pt.focus({ preventScroll: true });
      if (pt && smal && !pil) $('#hoyre').scrollIntoView({ block: 'start' }); // hele kolonnen, så «Tjeneste N av M» over tittelen synes
    } else {
      const hd = $('#v-navn') || $('#innhold .h1, #innhold .feil-tittel');
      if (hd && document.activeElement?.id !== 'v-felt') { // et nytt søk kan være begynt mens oppslaget pågikk
        hd.focus({ preventScroll: true }); window.scrollTo({ top: 0 }); } // en ny side starter alltid øverst
    }
  }
  tilstand.forsteVisning = false;
  tilstand.forrige = rute;
  oppdaterBryter();
  if (GTM) statistikk();
}

/* ---------- besøksstatistikk: Google Analytics gjennom Google Tag Manager, bare etter ja ---------- */
const GTM = { 'tilganger.no': 'GTM-NDFTV2QN' }[location.hostname]; // andre steder (testing og egne installasjoner) er det av
let statistikkValg = ''; // svaret når det ikke kan lagres
const lesValg = () => les('navigator-statistikk', '') || statistikkValg; // leses hver gang: det kan være endret i en annen fane
/** Laster Tag Manager når svaret er ja, og spør når det ikke er svart. Aldri der det er vist nøkler eller egne data. */
function statistikk() {
  if (adr.harVistPrivat()) return;
  if (lesValg() === 'ja' && !globalThis.statistikkLastet) {
    globalThis.statistikkLastet = true; // se adresse.js
    window.dataLayer = window.dataLayer || [];
    const gtag = function () { window.dataLayer.push(arguments); }; // Tag Manager krever arguments, ikke en liste
    gtag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    document.head.append(h('script', { async: true, src: `https://www.googletagmanager.com/gtm.js?id=${GTM}` }));
  }
  if (!lesValg()) visSamtykke();
}
// Et nei i en annen fane gjelder her også, og når siden hentes fram igjen med Tilbake.
if (GTM) for (const t of ['storage', 'pageshow']) window.addEventListener(t, () => { if (globalThis.statistikkLastet && lesValg() !== 'ja') location.reload(); });
function visSamtykke(fraBunn) {
  if ($('#samtykke')) return;
  const svar = (v) => () => {
    statistikkValg = v;
    lagre('navigator-statistikk', v);
    $('#samtykke').remove();
    (fraBunn ? $('[data-samtykke]') : $('#innhold')).focus({ preventScroll: true });
    if (v === 'ja') { statistikk(); return; }
    // Et ja som trekkes tilbake: fjern kapslene og last siden uten Tag Manager.
    for (const k of document.cookie.split('; ').map((c) => c.split('=')[0]).filter((k) => /^_g(a|id|at)/.test(k))) for (const d of ['', `; domain=${location.hostname}`]) document.cookie = `${k}=; max-age=0; path=/${d}`;
    if (globalThis.statistikkLastet) location.reload();
  };
  document.body.append(h('section', { id: 'samtykke', class: 'samtykke', 'aria-labelledby': 'samtykke-t' },
    h('p', {}, h('strong', { id: 'samtykke-t' }, 'Kan vi telle besøket ditt?'), h('span', {}, ' Da bruker vi Google Analytics, som lagrer informasjonskapsler hos deg. '), h('a', { href: '#/personvern' }, 'Les mer')),
    h('div', {}, h('button', { type: 'button', class: 'knapp sekundar', onclick: svar('nei') }, 'Nei takk'), h('button', { type: 'button', class: 'knapp sekundar', onclick: svar('ja') }, 'Ja, det er greit'))));
}

function initHandlinger() {
  // Boksen for den andre gruppen på forsiden: «Data for» følger med, ellers ville siden den åpner vært tom. Før lenken følges.
  document.addEventListener('click', (e) => {
    const g = e.target.closest('a[data-gruppe]')?.dataset.gruppe;
    if (g && tilstand.for !== 'alle' && tilstand.for !== g) { tilstand.for = g; lagre(NOKLER.for, g); }
  }, true);
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-samtykke]')) { visSamtykke(true); $('#samtykke button').focus(); }
    if (e.target.closest('[data-prov-igjen]')) { buffer.clear(); tilstand.meta = null; vis(); }
    if (e.target.closest('[data-sok]')) { if (!sokAlle()) sokFelt.focus(); return; }
    const va = e.target.closest('[data-vis-alle]');
    if (va) {
      // siden tegnes på nytt og knappen forsvinner: fokus går til den første raden som kom til
      const alleKort = () => [...document.querySelectorAll('#innhold .kort')];
      const kort = va.closest('.kort'), nr = alleKort().indexOf(kort), n = kort ? kort.querySelectorAll('.rad').length : 0;
      tilstand.visAlle = true;
      vis({ filterEndring: true }).then(() => {
        const ny = nr >= 0 && document.activeElement === document.body && alleKort()[nr]?.querySelectorAll('.rad')[n];
        if (ny) ny.focus({ preventScroll: true });
      });
    }
    if (e.target.closest('[data-for-alle]')) {
      const iSoket = !!e.target.closest('#sok-panel');
      const ferdig = endreFilter('for', 'alle');
      if (iSoket) sokIgjen(); // søkelisten blir stående, med alle treffene
      // «Vis alt innhold» og «Vis alle» forsvinner når alt vises: fokus går til overskriften i stedet for å bli borte
      else ferdig.then(() => { const o = $('#innhold .h1'); if (o && document.activeElement === document.body) o.focus({ preventScroll: true }); });
    }
    const fl = e.target.closest('.flere-knapp');
    if (fl) fl.setAttribute('aria-expanded', String(fl.getAttribute('aria-expanded') !== 'true'));
    const rk = e.target.closest('button[data-rapport]');
    if (rk) apneRapportFor(rk);
    const fk = e.target.closest('button[data-folg]');
    if (fk) endreFolg(fk);
    const vf = e.target.closest('[data-velg-for]');
    if (vf) endreFilter('for', vf.dataset.velgFor);
    const ts = e.target.closest('[data-slik]');
    if (ts) visFigur(ts);
  });
}

/* ---------- søk ---------- */
const sokFelt = $('#sok-felt');
const SMAL = matchMedia('(max-width: 700px)');
/* Plassholderen i søkefeltet. */
function settPlassholder(type) {
  sokFelt.placeholder = type === 'datakart' ? 'Søk i kartet: pakker, tjenester, eiere, roller og områder'
    : type === 'start' && SMAL.matches ? 'Søk i Altinn-tilganger' : 'Søk i pakker, tjenester, roller og eiere';
}
/** Siden med alle treff. Søket må ha minst to tegn. */
function sokAlle() {
  const q = sokFelt.value.trim();
  if (q.length < 2) return false;
  clearTimeout(sokTimer);
  gaTil(lenke('sok', q));
  return true;
}
const sokPanel = $('#sok-panel');
const sokListe = $('#sok-liste');
let sokTimer = 0;
let sokNr = 0;
let sokFor = 'alle'; // «Data for» i det siste søket
let aktiv = -1;

/** Kortet til høyre følger siden (sticky). Velges en tjeneste langt nede i listen, gjøres siden høy nok til at kortet kan
 *  starte øverst i vinduet, og det blir stående der når det får flere felt. kortPlass: avstanden fra toppen av kolonnene. */
let kortPlass = 0;
const holdKort = () => $('.kolonner').style.setProperty('--kort-bunn', kortPlass ? `${kortPlass + Math.ceil($('#hoyre').getBoundingClientRect().height)}px` : '0');
/** Samlingene over fullmaktsområdene (Vergemål, Bransje …) og Digitalt dødsbo som passer med søket. Står først i treffene. */
function samlinger(q) {
  const l = OMRADE_HOVED.flatMap(([gt, navn]) => {
    const omr = omraderMedPakker().filter((o) => o.gruppetype === gt);
    return omr.length ? [[navn, omr], ...omradeGrupper(omr)] : [];
  }).map(([navn, omr]) => ({ type: 'samling', navn, undertekst: `${pl(omr.length, 'fullmaktsområde', 'fullmaktsområder')} · ${pl(omr.reduce((n, o) => n + o.pakker.length, 0), 'tilgangspakke', 'tilgangspakker')}` }));
  if (tilstand.for !== 'virksomhet') l.push({ type: 'samling', navn: DODSBO, undertekst: 'Roller fra domstolene' });
  return l.filter((x) => fold(x.navn).includes(fold(q)));
}
function grupperTreff(treff) {
  const g = new Map();
  for (const t of treff) { if (!g.has(t.type)) g.set(t.type, []); g.get(t.type).push(t); }
  return [...g.entries()];
}
function treffLenke(t) {
  if (t.type === 'samling') return nivaLenke(t.navn);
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
const treffNavn = (t, q) => (t.type === 'tjeneste' ? tjTittel(t, uthev(t.navn, q)) : uthev(t.navn, q));
function sokValg() { return [...sokListe.querySelectorAll('[role="option"]')]; }
function settAktiv(i) {
  const valg = sokValg();
  valg.forEach((el) => el.setAttribute('aria-selected', 'false'));
  aktiv = valg.length ? (i + valg.length) % valg.length : -1;
  if (aktiv >= 0) {
    valg[aktiv].setAttribute('aria-selected', 'true');
    sokFelt.setAttribute('aria-activedescendant', valg[aktiv].id);
    valg[aktiv].scrollIntoView({ block: 'nearest' });
    // «E» i treffet: fokus blir i søkefeltet, så boblen vises for treffet som er valgt med piltastene
    const e = valg[aktiv].querySelector('[data-boble]');
    if (e) visBoble(e, 'fokus', valg[aktiv]); else lukkBoble();
  } else {
    sokFelt.removeAttribute('aria-activedescendant');
  }
}
function lukkSok() {
  if (boble.mal && sokPanel.contains(boble.mal)) lukkBoble();
  sokPanel.hidden = true;
  sokFelt.setAttribute('aria-expanded', 'false');
  sokFelt.removeAttribute('aria-activedescendant');
  aktiv = -1;
}
function apneSok() {
  sokPanel.hidden = false;
  sokFelt.setAttribute('aria-expanded', 'true');
}
async function kjorSok() {
  const q = sokFelt.value.trim();
  const nr = ++sokNr;
  if (q.length < 2) { lukkSok(); return; }
  sokFor = tilstand.for;
  let treff;
  try {
    treff = [...samlinger(q), ...await api('sok', { ekstra: { q, grense: '40' } })];
  } catch (f) {
    if (nr !== sokNr) return;
    sokListe.innerHTML = `<div class="sok-tom">Søket feilet. ${esc(f.message)}</div>`;
    $('#sok-utvalg').innerHTML = '';
    $('#sok-fot').textContent = '';
    apneSok();
    return;
  }
  if (nr !== sokNr || sokFelt.value.trim() !== q) return;
  let n = 0;
  const html = grupperTreff(treff).map(([type, liste]) => {
    const utvalg = liste.slice(0, 6);
    return `<div role="group" aria-labelledby="sg-${type}"><div class="sok-gruppe-tittel" id="sg-${type}" role="presentation">${TYPENAVN[type]}</div>${utvalg.map((t) =>
      `<div class="sok-treff" role="option" aria-selected="false" id="st-${n++}" data-href="${esc(treffLenke(t))}">${medRadIkon(treffType(t), `<span class="rad-tekst"><span class="sok-navn">${treffNavn(t, q)}${enkMerke(t.enkeltvis)}</span><span class="sok-under">${esc(t.undertekst)}</span></span>`)}</div>`).join('')}</div>`;
  }).join('');
  if (boble.mal && sokListe.contains(boble.mal)) lukkBoble();
  sokListe.innerHTML = (html || '<div class="sok-tom">Ingen treff.</div>')
    + `<div role="group" aria-label="Alle treff"><div class="sok-treff" role="option" aria-selected="false" id="st-${n++}" data-href="${esc(lenke('sok', q))}"><span class="sok-navn">Vis alle treff for «${esc(q)}»</span></div></div>`;
  $('#sok-utvalg').innerHTML = sokUtvalgHtml();
  $('#sok-fot').textContent = 'Piltaster for å velge, Enter for å åpne, Esc for å lukke.';
  $('#sok-status').textContent = (treff.length ? `${pl(treff.length >= 40 ? 40 : treff.length, 'treff', 'treff')}${treff.length >= 40 ? ' eller flere' : ''}.` : 'Ingen treff.')
    + (tilstand.for === 'alle' ? '' : ` Viser bare treff for ${UTVALG_FLERTALL[tilstand.for]}.`);
  apneSok();
  aktiv = -1;
  sokFelt.removeAttribute('aria-activedescendant');
}
/** Søker på nytt med det som står i feltet, og gir feltet fokus (etter «Vis alle» i søkelisten). */
function sokIgjen() {
  sokFelt.focus();
  if (kartAktiv()) { kart.inst.settFiltre({ for: tilstand.for }); kart.inst.sok(sokFelt.value); return; }
  clearTimeout(sokTimer);
  kjorSok();
}
function gaTil(href) {
  lukkSok();
  if (adr.naa() === href) vis(); else adr.gaa(href);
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
      if (!sokPanel.hidden && aktiv >= 0) gaTil(sokValg()[aktiv].dataset.href);
      else sokAlle();
    } else if (e.key === 'Escape') {
      if (!sokPanel.hidden) { e.preventDefault(); lukkSok(); } else if (sokFelt.value) { e.preventDefault(); sokFelt.value = ''; }
    }
  });
  sokFelt.addEventListener('focus', () => {
    if (kartAktiv()) { if (sokFelt.value.trim().length >= 2) kart.inst.sok(sokFelt.value); return; }
    // «Data for» kan være endret siden forrige søk: da søkes det på nytt, så listen og linjen om utvalget stemmer
    if (sokFelt.value.trim().length >= 2 && sokListe.innerHTML) { if (sokFor !== tilstand.for) kjorSok(); else apneSok(); }
  });
  // I listen blir fokus alltid i feltet (valgene nås med piltaster), så panelet lukkes når feltet mister fokus.
  // I datakartet er treffene knapper som kan få fokus; da lukkes panelet når fokus forlater søket.
  sokFelt.addEventListener('blur', () => setTimeout(() => { if (!$('.sok').contains(document.activeElement)) lukkSok(); }, 120));
  for (const id of ['#kart-sok', '#sok-utvalg']) $(id).addEventListener('focusout', () => setTimeout(() => { if (!$('.sok').contains(document.activeElement)) lukkSok(); }, 120));
  $('#sok-utvalg').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); sokFelt.focus(); lukkSok(); } });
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
initVarsler();
initOmrader();
initSok();
initHandlinger();
initBoble();
// «Hopp til innholdet»: adressen brukes til ruting, så lenken flytter fokus selv i stedet for å endre adressen til #innhold
// (som ellers ville gitt «Fant ikke»).
$('.hopp').addEventListener('click', (e) => {
  e.preventDefault();
  const m = $('#innhold');
  m.focus({ preventScroll: true });
  m.scrollIntoView({ block: 'start' });
});
// Navigasjon lukker menyen over fullmaktsområdene (fokus flyttes til den nye overskriften av vis()).
window.addEventListener('hashchange', () => { lukkMM(false); ryddSektor(); vis(); });
vis();

/* «Rediger tekster» (tekster.js) lastes bare når en tekst er endret, eller for skribenter. Prøves igjen etter inn- og utlogging. */
let teksterFor = null;
async function visTekster() {
  if (adr.SPRAK !== 'nb') return; // de endrede tekstene er på bokmål
  const n = innloggingsnokkel();
  if (teksterFor === n) return;
  const forste = teksterFor === null;
  teksterFor = n;
  try {
    const d = await innleggApi('GET', '', undefined, 'tekster');
    if (teksterFor !== n || (forste && !d.kanSkrive && !Object.keys(d.tekster).length)) return;
    if (!$('#tu-stil')) document.head.append(h('link', { id: 'tu-stil', rel: 'stylesheet', href: adr.ROT + 'assets/tekster.css' }));
    const m = await import('./tekster.js');
    await m.start({ kanSkrive: d.kanSkrive, lagre: (nokkel, dok) => innleggApi('PUT', '', { nokkel, ...(dok || { tekst: '' }) }, 'tekster'), lytt: (fn) => fn(d.tekster) });
  } catch (e) { console.error('Rediger tekster:', e); }
}
visTekster();
window.addEventListener('hashchange', visTekster);
