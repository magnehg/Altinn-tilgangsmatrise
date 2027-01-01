/* Til nettlesertestene: adr() gir adressen (eller en href) på formen «#/pakke/x», uansett om siden bruker ekte adresser.
 * Regnet ut her, uavhengig av assets/adresse.js, så testene også ser feil i den. */
const SIDER = ['pakke', 'tjeneste', 'rolle', 'eier', 'omrade', 'omrader', 'pakker', 'tjenester', 'rolleliste', 'enkelttilganger', 'sammenlign', 'figurer', 'datakart', 'endringer', 'sok', 'tips', 'om', 'virksomhet', 'pakkestatus', 'kontakt', 'personvern', 'vilkar', 'tilgjengelighet'];
function adr(h = location.href) {
  if (h == null || h.startsWith('#')) return h;
  const u = new URL(h, location.href);
  if (u.origin !== location.origin) return h;
  if (u.hash.startsWith('#/')) return u.hash;
  if (u.pathname === '/') return '#/';
  if (u.pathname === '/sok') return '#/sok/' + encodeURIComponent(u.searchParams.get('q') || '');
  return globalThis.adrSider.includes(u.pathname.split('/')[1]) ? '#' + u.pathname.replace(/^\/figurer$/, '/datakart') + u.search : h; // siden Figurer heter #/datakart i koden
}
const skript = `globalThis.adrSider = ${JSON.stringify(SIDER)}; globalThis.adr = ${adr};`;
/** Gir alle sidene i nettleseren adr(). */
function medAdr(nettleser) {
  const ny = nettleser.newContext.bind(nettleser);
  nettleser.newContext = async (o) => { const k = await ny(o); await k.addInitScript(skript); return k; };
  nettleser.newPage = async (o) => (await nettleser.newContext(o)).newPage();
  return nettleser;
}
/** Det samme for en href lest med Playwright (nettstedet ligger i roten når testene kjører). */
const adrN = (h) => (h && h.startsWith('/#/') ? h.slice(1) : h && new RegExp(`^/(${SIDER.join('|')})?(?=[/?]|$)`).test(h) ? '#' + h.replace(/^\/figurer(?=\?|$)/, '/datakart') : h);
module.exports = { medAdr, adrN, SIDER };
