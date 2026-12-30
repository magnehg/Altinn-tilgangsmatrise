/* Besøksstatistikken: ingenting fra Google før ja, aldri på sider med nøkler, og et ja kan trekkes tilbake.
 * Bruk: node test-statistikk.js http://127.0.0.1:8765  (Tag Manager byttes med en tom fil; ingenting sendes til Google) */
const { chromium } = require('playwright');
const port = new URL(process.argv[2] || 'http://127.0.0.1:8765').port;
const B = `http://tilganger.no:${port}`;
let ok = 0, feil = 0;
const sjekk = (navn, b, info = '') => { if (b) ok++; else feil++; console.log(`  ${b ? 'ok  ' : 'FEIL'} ${navn}${b ? '' : ' – ' + info}`); };
(async () => {
  const nettleser = await chromium.launch({ args: ['--host-resolver-rules=MAP tilganger.no 127.0.0.1', '--no-proxy-server'] });
  const k = await nettleser.newContext({ viewport: { width: 390, height: 800 } });
  const p = await k.newPage();
  const google = [], konsoll = [];
  p.on('console', (m) => { if (/Content Security|Refused/.test(m.text())) konsoll.push(m.text()); });
  await k.route(/googletagmanager\.com/, (r) => { google.push(p.url()); r.fulfill({ contentType: 'text/javascript', body: 'window.gtmKjorte = true; for (const t of ["popstate", "hashchange", "beforeunload", "pagehide", "visibilitychange"]) addEventListener(t, () => { sessionStorage.sett = (sessionStorage.sett || "") + location.href; }); for (const f of ["pushState", "replaceState"]) { const o = history[f]; history[f] = function (...a) { o.apply(this, a); sessionStorage.sett = (sessionStorage.sett || "") + location.href; }; }' }); });
  const klar = () => p.waitForSelector('#innhold:not([aria-busy]) :is(.h1, .feil-tittel, h1)');
  const lastet = () => p.evaluate(() => !!window.gtmKjorte);
  await p.goto(B + '/pakke/a-ordning'); await klar(); await p.waitForSelector('#samtykke');
  sjekk('spørsmålet vises, og ingenting hentes fra Google før svaret', !google.length);
  sjekk('siden ruller ikke sidelengs med spørsmålet oppe', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.click('#samtykke button:has-text("Nei takk")'); await p.reload(); await klar(); await p.waitForTimeout(200);
  sjekk('nei huskes: ikke spurt igjen, og ingenting hentes', !google.length && !(await p.$('#samtykke')));
  await p.click('[data-samtykke]'); await p.click('#samtykke button:has-text("Ja")'); await p.waitForFunction(() => window.gtmKjorte);
  const lag = await p.evaluate(() => dataLayer.map((x) => (x.event || [...x].slice(0, 2).join(' '))));
  sjekk('ja laster Tag Manager én gang, uten annonsesamtykke og uten CSP-feil', google.length === 1 && lag.join() === 'consent default,gtm.js' && await p.evaluate(() => dataLayer[0][2].ad_storage === 'denied') && !konsoll.length, JSON.stringify([google, lag, konsoll]));
  await p.evaluate(() => { location.hash = '#/roller'; }); await p.waitForFunction(() => location.hash.startsWith('#/roller')); await klar(); await p.waitForTimeout(200);
  sjekk('Ditt arbeidsområde åpnes uten Tag Manager', !(await lastet()) && await p.evaluate(() => location.pathname + location.search) === '/', p.url());
  await p.goto(B + '/'); await klar(); await p.waitForFunction(() => window.gtmKjorte);
  await p.evaluate(() => { location.hash = '#/roller/delt/hemmelig123'; }); await p.waitForTimeout(1500); await klar();
  sjekk('en delingslenke limt inn på en åpen side: Tag Manager ser aldri nøkkelen', !(await lastet()) && p.url().endsWith('#/roller/delt/hemmelig123') && !(await p.evaluate(() => sessionStorage.sett || '')).includes('hemmelig'), p.url());
  await p.goBack(); await klar(); await p.waitForFunction(() => window.gtmKjorte); await p.goForward(); await p.waitForTimeout(1500); await klar();
  sjekk('det samme med Fram', !(await lastet()) && !(await p.evaluate(() => sessionStorage.sett || '')).includes('hemmelig'));
  sjekk('ingen forespørsel til Google fra en side med nøkkel', !google.some((u) => /roller|hemmelig/.test(u)), google.join());
  await p.click('.merke'); await klar(); await p.waitForTimeout(300);
  sjekk('etter en privat side lastes ikke Tag Manager i samme innlasting (utkast og adresser ligger i minnet)', !(await lastet()));
  for (const a of ['/#//roller/delt/hemmelig123', '/#roller/delt/hemmelig123', '/#/Roller/delt/hemmelig123', '/#/pakke/../roller/delt/hemmelig123', '/sok?q=' + encodeURIComponent(B + '/#/roller/delt/hemmelig123')]) {
    await p.goto('about:blank'); await p.goto(B + a); await klar(); await p.waitForTimeout(200);
    sjekk(`feilskrevet eller limt inn i søket: ${a.slice(0, 22)}`, !(await lastet()), p.url());
  }
  await p.goto('about:blank'); await p.goto(B + '/virksomhet/999999999'); await klar(); await p.waitForTimeout(200);
  sjekk('oppslag på én virksomhet: Google får ikke vite hvem', !(await lastet()) && !google.some((u) => u.includes('999999999')), google.join());
  { const [ny] = await Promise.all([k.waitForEvent('page'), p.click('.smuler a', { modifiers: ['Control'] })]);
    await ny.waitForFunction(() => window.gtmKjorte);
    sjekk('… heller ikke fra en lenke åpnet i ny fane', !(await ny.evaluate(() => document.referrer)).includes('999999999'), await ny.evaluate(() => document.referrer)); await ny.close(); }
  await p.goto(B + '/#/roller'); await klar(); const fane = await k.newPage(); await fane.goto(B + '/om'); await fane.waitForFunction(() => window.gtmKjorte);
  await p.goto(B + '/pakke/a-ordning'); await p.waitForFunction(() => window.gtmKjorte);
  await fane.click('[data-samtykke]'); await Promise.all([p.waitForEvent('load'), fane.click('#samtykke button:has-text("Nei takk")')]); await klar(); await p.waitForTimeout(200);
  sjekk('et nei i én fane gjelder også i de andre', !(await lastet()));
  await p.click('[data-samtykke]'); await p.emulateMedia({ media: 'print' });
  sjekk('spørsmålet er ikke med på utskrift', !(await p.isVisible('#samtykke'))); await p.emulateMedia({ media: 'screen' });
  await p.click('#samtykke button:has-text("Ja")');
  sjekk('fokus går tilbake til knappen i bunnen', await p.evaluate(() => document.activeElement.matches('[data-samtykke]')));
  await fane.close();
  await p.goto(B + '/om'); await klar(); await p.waitForFunction(() => window.gtmKjorte);
  await p.evaluate(() => { document.cookie = '_ga=GA1; path=/'; document.cookie = '_ga_X=1; path=/; domain=tilganger.no'; });
  await p.click('[data-samtykke]'); await Promise.all([p.waitForEvent('load'), p.click('#samtykke button:has-text("Nei takk")')]); await klar();
  sjekk('ja kan trekkes tilbake: kapslene er borte og siden er lastet uten Tag Manager', !(await lastet()) && !(await p.evaluate(() => document.cookie)).includes('_ga'), await p.evaluate(() => document.cookie));
  await nettleser.close();
  console.log(`\n${ok} ok, ${feil} feil`);
  process.exitCode = feil ? 1 : 0;
})().catch((e) => { console.error(e); process.exit(2); });
