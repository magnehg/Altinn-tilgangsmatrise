/* Adressene i nettleseren: ekte adresser, gamle #-lenker, Tilbake og Fram, hemmelige lenker, og innholdet fra side.php.
 * Bruk: node test-adresser.js http://127.0.0.1:8765[/mappe]  (nettstedet må svare på adressen) */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { SIDER } = require('./adresse-hjelp');

const BASIS = (process.argv[2] || 'http://127.0.0.1:8765').replace(/\/$/, '');
const ROT = new URL(BASIS + '/').pathname;
let ok = 0;
const feil = [];
const sjekk = (navn, b, info = '') => { if (b) ok++; else feil.push(navn); console.log(`  ${b ? 'ok  ' : 'FEIL'} ${navn}${b ? '' : ' – ' + info}`); };

(async () => {
  const les = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  for (const f of ['.htaccess', 'nginx.conf.eksempel', 'router.php']) sjekk(`${f} har de samme sidene som adresse.js`, les(f).includes(`(${SIDER.join('|')})`));
  sjekk('adresse.js har de samme sidene som testen', les('assets/adresse.js').includes(`SIDER = [${SIDER.map((s) => `'${s}'`).join(', ')}]`));

  const hent = async (sti) => { const r = await fetch(BASIS + sti); return { status: r.status, t: await r.text() }; };
  const del = (t, re) => (re.exec(t) || [])[1] || '';
  for (const [sti, h1, lenke] of [['/pakke/a-ordning', 'A-ordningen', 'tjeneste/ske-innrapportering-amelding'], ['/tjeneste/ske-innrapportering-amelding', '', 'pakke/a-ordning'],
    ['/rolle/daglig-leder', 'Daglig leder', 'pakke/a-ordning'], ['/eier/skatteetaten', 'Skatteetaten', 'tjeneste/ske-innrapportering-amelding'], ['/omrade/personale', 'Personale', 'pakke/a-ordning'], ['/', 'Få oversikt!', 'pakke/a-ordning']]) {
    const r = await hent(sti);
    const t = del(r.t, /<main[^>]*>.*?<h1[^>]*>([^<]*)/s);
    sjekk(`uten JavaScript: ${sti} har overskrift, tittel, beskrivelse, canonical og lenker`, r.status === 200 && t && (!h1 || t === h1) && (sti === '/' || r.t.includes(`<title>${t} – tilganger.no</title>`))
      && del(r.t, /<meta name="description" content="([^"]*)/).length > 30 && del(r.t, /rel="canonical" href="([^"]*)/).endsWith(sti) && r.t.includes(`href="${ROT}${lenke}"`), JSON.stringify([r.status, t]));
  }
  sjekk('tjeneste som ikke er synlig i Altinn, har boksen om det, også uten JavaScript', (await hent('/tjeneste/altinn_access_management')).t.includes('merket som «ikke synlig»') && !(await hent('/tjeneste/ske-innrapportering-amelding')).t.includes('merket som «ikke synlig»'));
  const borte = await hent('/pakke/finnes-ikke');
  sjekk('ukjent pakke gir 404 og noindex', borte.status === 404 && borte.t.includes('content="noindex"') && !borte.t.includes('canonical'));
  const xss = await hent('/sok?q=' + encodeURIComponent('"><script>x()</script>{rot}'));
  sjekk('søketeksten i siden er escapet, og søk er noindex', !xss.t.includes('<script>x()') && xss.t.includes('content="noindex"'));
  const kart = await hent('/sitemap.xml');
  const adresser = [...kart.t.matchAll(/<loc>([^<]*)/g)].map((m) => m[1]);
  sjekk('sitemap.xml har alle sidene, uten duplikater', kart.status === 200 && adresser.length > 2000 && new Set(adresser).size === adresser.length && adresser.some((a) => a.endsWith('/pakke/a-ordning')), String(adresser.length));
  const prov = adresser.filter((_, i) => i % 97 === 0);
  const svar = await Promise.all(prov.map((a) => hent('/' + a.split(ROT === '/' ? /^https?:\/\/[^/]*\// : ROT)[1])));
  sjekk(`et utvalg på ${prov.length} adresser i sitemap.xml svarer 200`, svar.every((r) => r.status === 200), prov.filter((_, i) => svar[i].status !== 200).join(' '));
  sjekk('robots.txt peker på sitemap.xml', /^Sitemap: .*\/sitemap\.xml$/m.test((await hent('/robots.txt')).t));

  const nettleser = await chromium.launch();
  const p = await nettleser.newPage({ viewport: { width: 1280, height: 900 } });
  const konsoll = [];
  p.on('pageerror', (e) => konsoll.push(e.message));
  p.on('response', (r) => { if (r.status() >= 400) konsoll.push(r.status() + ' ' + r.url()); });
  const sti = () => p.evaluate(() => location.pathname + location.search + location.hash);
  const h1 = (t) => p.waitForFunction((x) => document.querySelector('#innhold:not([aria-busy]) .h1')?.textContent.trim() === x, t);
  await p.goto(BASIS + '/#/pakke/a-ordning'); await h1('A-ordningen');
  sjekk('gammel #-lenke får den ekte adressen', await sti() === ROT + 'pakke/a-ordning', await sti());
  sjekk('ingen lenker i siden har #-adresse', await p.evaluate((r) => ![...document.querySelectorAll('a[href^="#/"]')].length && !!document.querySelector(`#innhold a[href^="${r}"]`), ROT));
  await p.evaluate(() => { window.sammeSide = true; window.antall = 0; window.addEventListener('hashchange', () => { window.antall++; }); });
  await p.evaluate(() => { location.hash = '#/rolle/daglig-leder'; }); await h1('Daglig leder');
  sjekk('#-adresse skrevet inn på en åpen side sendes også videre, og siden tegnes én gang', await sti() === ROT + 'rolle/daglig-leder' && await p.evaluate(() => window.antall === 1), await sti());
  await p.click(`#innhold a[href^="${ROT}pakke/"]`); await p.waitForFunction((r) => location.pathname.startsWith(r + 'pakke/'), ROT); await p.waitForSelector('#innhold:not([aria-busy]) .h1');
  const pakke = await sti();
  sjekk('klikk på en lenke laster ikke siden på nytt', await p.evaluate(() => window.sammeSide === true));
  await p.goBack(); await h1('Daglig leder');
  await p.goBack(); await h1('A-ordningen');
  await p.goForward(); await h1('Daglig leder');
  await p.goForward(); await p.waitForFunction((x) => location.pathname === x, pakke);
  sjekk('Tilbake og Fram går gjennom sidene uten å laste på nytt, og hver tegnes én gang', await p.evaluate(() => window.sammeSide === true && window.antall === 6), String(await p.evaluate(() => window.antall)));
  const [ny] = await Promise.all([p.context().waitForEvent('page'), p.click(`#innhold a[href^="${ROT}tjeneste/"], #innhold a.rad`, { modifiers: ['Control'] })]);
  await ny.waitForSelector('#innhold:not([aria-busy]) .h1');
  sjekk('Ctrl-klikk åpner den ekte adressen i ny fane', !ny.url().includes('#') && await sti() === pakke, ny.url());
  await ny.close();
  await p.evaluate(() => { location.hash = '#/'; }); await h1('Få oversikt!');
  sjekk('#/ på en underside gir forsidens adresse', await sti() === ROT, await sti());
  await p.goto(BASIS + '/tjeneste/altinn_access_management'); await p.waitForSelector('#innhold:not([aria-busy]) .til-kart');
  sjekk('boksen om «ikke synlig» står på siden for tjenesten', /merket som «ikke synlig»/.test(await p.textContent('#innhold .varsel')));
  await p.goto(BASIS + '/pakke/a-ordning?fbclid=1&utm_source=x'); await h1('A-ordningen');
  sjekk('parametre fra delte lenker fjernes', await sti() === ROT + 'pakke/a-ordning', await sti());

  // Hemmelige nøkler skal aldri i en sti: de ville havnet i serverloggen.
  const sendt = [];
  p.on('request', (r) => { if (r.isNavigationRequest()) sendt.push(r.url()); });
  for (const h of ['#/roller/delt/hemmelig123', '#/roller/inn/hemmelig123', '#/tilbakemelding/hemmelig123', '#/eposter']) {
    await p.goto(BASIS + '/pakke/a-ordning'); await h1('A-ordningen');
    await p.evaluate((x) => { location.hash = x; }, h);
    await p.waitForFunction((x) => location.pathname === x, ROT).catch(() => {});
    sjekk(`${h.replace(/\/hemmelig.*/, '/…')} beholder # og står i roten`, (await sti()).startsWith(ROT + '#/'), await sti());
  }
  sjekk('ingen nøkler er sendt til serveren i en adresse', !sendt.some((u) => u.split('#')[0].includes('hemmelig')));
  await nettleser.close();
  const uventet = konsoll.filter((x) => !/hemmelig|\/api\//.test(x));
  sjekk('ingen JavaScript-feil eller manglende filer', uventet.length === 0, uventet.join(' | '));
  console.log(`\n${ok} ok, ${feil.length} feil`);
  feil.forEach((f) => console.log(' - ' + f));
  process.exitCode = feil.length ? 1 : 0;
})().catch((e) => { console.error(e); process.exit(2); });
