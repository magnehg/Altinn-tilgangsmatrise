/* tilganger.no – adressene. Resten av koden bruker adresser på formen «#/pakke/a-ordning» (også i href). Her blir de til
 * ekte adresser («/pakke/a-ordning») når side.php har satt <meta name="adresser" content="sti">. Uten den (testutgaven, eller
 * en server som sender index.html direkte) brukes #-adressene som de er.
 * Sider med hemmelige nøkler eller egne data (roller, tilbakemelding, eposter) beholder alltid #: det som står etter #, sendes
 * ikke til serveren og havner ikke i logger. Gamle #-lenker til de andre sidene sendes videre i nettleseren. */
const STI = typeof document !== 'undefined' && !!document.querySelector('meta[name="adresser"][content="sti"]');
/** Språket siden vises på: side.php velger det etter informasjonskapselen «sprak». */
/** 921806027 → 921 806 027, med harde mellomrom så nummeret ikke deles over to linjer. */
export const orgnr = (n) => String(n).replace(/^(\d{3})(\d{3})(\d{3})$/, '$1\u00a0$2\u00a0$3');
export const SPRAK = (typeof document !== 'undefined' && ['nn', 'en'].find((l) => l === document.documentElement.lang)) || 'nb';
/** Mappen nettstedet ligger i («/» eller «/mappe/»), eller '' med #-adresser. Settes foran api/ og assets/. */
export const ROT = STI ? new URL('../', import.meta.url).pathname : '';
// Holdes i takt med .htaccess, nginx.conf.eksempel og router.php (test-adresser.js sjekker det).
export const SIDER = ['pakke', 'tjeneste', 'rolle', 'eier', 'omrade', 'omrader', 'pakker', 'tjenester', 'rolleliste', 'enkelttilganger', 'sammenlign', 'figurer', 'datakart', 'endringer', 'sok', 'tips', 'om', 'virksomhet', 'pakkestatus', 'kontakt', 'personvern', 'vilkar', 'tilgjengelighet'];
const MED_SPORRING = ['omrader', 'pakker', 'tjenester', 'rolleliste', 'enkelttilganger', 'sammenlign', 'figurer', 'datakart', 'endringer', 'pakkestatus'];
// Siden Figurer het Datakart til 0.21.0: koden bruker fortsatt #/datakart, nettleseren viser /figurer, og begge adressene virker.
const RUTE = new RegExp(`^#/(${SIDER.join('|')})(?=[/?]|$)`);

/** «#/pakke/x» → adressen som står i nettleseren. */
export function ut(h) {
  if (!STI) return h;
  h = h.replace(/^#\/datakart(?=\?|$)/, '#/figurer');
  if (/^#\/?$/.test(h)) return ROT;
  const side = (RUTE.exec(h) || [])[1];
  if (!side) return ROT + h;
  // søketeksten kan ha «/» og «%», som webservere stopper i en sti
  if (h.startsWith('#/sok/')) { let q = h.slice(6); try { q = decodeURIComponent(q); } catch { /* som den er */ } return ROT + 'sok?q=' + encodeURIComponent(q); }
  return ROT + (MED_SPORRING.includes(side) ? h : h.split('?')[0]).slice(2); // andre sider har ingen parametre (sektor= fra eldre lenker, utm_ og fbclid)
}
/** En adresse på nettstedet → «#/pakke/x», eller null når den ikke er en av sidene (en fil, API-et eller et annet nettsted). */
export function inn(href) {
  if (/^#\/figurer(?=\?|$)/.test(href)) return String(href).replace('figurer', 'datakart');
  if (!STI || String(href).startsWith('#/')) return href;
  if (/^(#|$)/.test(href)) return null;
  let u;
  try { u = new URL(href, location.href); } catch { return null; }
  if (u.origin !== location.origin || !u.pathname.startsWith(ROT)) return null;
  if (u.hash.startsWith('#/')) return inn(u.hash);
  const sti = u.pathname.slice(ROT.length).replace(/\/+$/, '');
  if (sti === '' || sti === 'index.html') return '#/';
  const side = sti.split('/')[0];
  if (sti === 'sok') return '#/sok/' + encodeURIComponent(u.searchParams.get('q') || '');
  if (!SIDER.includes(side)) return null;
  return '#/' + sti.replace(/^figurer$/, 'datakart') + (MED_SPORRING.includes(side) ? u.search : ''); // andre sider har ingen parametre (utm_ og fbclid fra delte lenker)
}
/** Adressen i en lenke slik den lagres og sammenlignes: «#/…» for sidene her, ellers som den står. */
export const lagret = (a) => { const h = a.getAttribute('href'); return (h && inn(h)) || h; };
/** Adressen siden står på nå, på formen «#/pakke/x». */
export const naa = () => (STI ? inn(location.href) || '#/finnes-ikke' : inn(location.hash));
/** Hel adresse til å dele. */
export const hel = (h) => location.origin + (STI ? ut(h) : location.pathname + h);

/** Sider med nøkler eller egne data, og hvem noen har slått opp, også når lenken er skrevet feil eller limt inn i søket. Google Analytics leser adressen og skal aldri se dem. */
const privat = (h) => !(/^#\/?$/.test(h) || RUTE.test(h)) || /^#\/virksomhet\/./.test(h) || /roller(\/|%2F)/i.test(h + location.hash);
let privatSett = false;
/** Om denne innlastingen har vist en slik side. Da lastes ikke Google Analytics i den: utkast ligger i minnet, og nettleseren husker adressen. */
export const harVistPrivat = () => privatSett;
let sist = '';
const merk = () => {
  sist = naa(); privatSett ||= privat(sist);
  // en lenke åpnet i ny fane har med adressen til denne siden, og der kan Google Analytics være lastet
  document.querySelector('meta[name="referrer"]')?.setAttribute('content', privat(sist) ? 'strict-origin' : 'same-origin');
};
const meldFra = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
/** Skriver adressen uten å tegne siden på nytt. */
export function skriv(h, { nytt = false, tilstand = history.state } = {}) {
  const mal = STI ? ut(h) : location.pathname + location.search + h;
  try { history[nytt ? 'pushState' : 'replaceState'](tilstand, '', mal); merk(); } catch { /* ignorer */ }
}
/* Når Google Analytics er lastet, åpnes private sider i en ny innlasting uten det. */
const utenStatistikk = (h) => STI && !!globalThis.statistikkLastet && privat(h);
function flytt(h, nytt) {
  if (naa() === h) return;
  if (utenStatistikk(h)) { location[nytt ? 'assign' : 'replace'](`${ROT}?ny${h}`); return; } // «?ny» gir en ny innlasting; rett() fjerner det
  skriv(h, { nytt, tilstand: null });
  setTimeout(meldFra, 0); // som hendelsen fra nettleseren: etter at koden som flyttet siden, er ferdig
}
/** Går til en side (nytt punkt i historikken). */
export function gaa(h) { if (STI) flytt(h, true); else location.hash = h; }
/** Går til en side i stedet for den som vises. */
export function erstatt(h) { if (STI) flytt(h, false); else location.replace(h); }

if (STI) {
  /** Gamle #-lenker får den ekte adressen, og parametre siden ikke bruker, tas bort. */
  const rett = () => { const h = naa(), mal = ut(h); if ((h !== '#/' || location.hash.startsWith('#/')) && location.pathname + location.search + location.hash !== mal) history.replaceState(history.state, '', mal); };
  const sjekk = (e) => {
    const h = naa();
    // adressen tas bort før den nye innlastingen, for Google Analytics kan lese den til siden er lukket
    if (utenStatistikk(h)) { e.stopImmediatePropagation(); history.replaceState(null, '', ROT); location.replace(`${ROT}?ny${h}`); return; }
    rett(); if (naa() !== sist) { merk(); meldFra(); }
  };
  // en gammel #-lenke åpner forsiden først: innholdet derfra skal ikke vises mens den rette siden hentes
  if (location.hash.startsWith('#/')) document.querySelector('#innhold .inn')?.remove();
  privatSett = privat(naa()); // før rett(), som kan ta bort en feilskrevet nøkkel
  rett();
  merk();
  // Resten av koden lytter på hashchange. Den kommer herfra, én gang per ny side, også for Tilbake og Fram.
  window.addEventListener('hashchange', (e) => { if (e.isTrusted) { e.stopImmediatePropagation(); sjekk(e); } }, true);
  window.addEventListener('popstate', sjekk);
  window.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target instanceof Element && e.target.closest('a[href]');
    if (!a || a.hasAttribute('download') || (a.getAttribute('target') || '_self') !== '_self' || /^#(?!\/)/.test(a.getAttribute('href'))) return;
    const h = inn(a.getAttribute('href'));
    if (h) { e.preventDefault(); gaa(h); }
  });
  // Lenkene i siden får den ekte adressen, så de kan kopieres, åpnes i ny fane og følges av søkemotorer. Felt som
  // redigeres, står i fred: der skal lenken lagres på formen «#/…».
  const lenker = (e) => {
    if (e.nodeType !== 1) return;
    for (const a of [...(e.matches('a[href^="#/"]') ? [e] : []), ...e.querySelectorAll('a[href^="#/"]')]) if (!a.isContentEditable) a.setAttribute('href', ut(a.getAttribute('href')));
  };
  lenker(document.documentElement);
  new MutationObserver((l) => { for (const m of l) { if (m.type === 'attributes') lenker(m.target); else m.addedNodes.forEach(lenker); } })
    .observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['href'] });
}
