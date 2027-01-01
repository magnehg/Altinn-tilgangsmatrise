/* #/virksomhet i nettleseren, mot det falske Enhetsregisteret i test-virksomhet.php.
 * Bruk: node test-virksomhet.js [port] [mappe til skjermbilder] */
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const port = Number(process.argv[2] || 8843), mappe = process.argv[3];
const B = `http://127.0.0.1:${port}`;
let ok = 0, feil = 0;
const sjekk = (navn, b, info = '') => { if (b) ok++; else feil++; console.log(`  ${b ? 'ok  ' : 'FEIL'} ${navn}${b ? '' : ' – ' + JSON.stringify(info)}`); };
(async () => {
  const php = spawn('php', [__dirname + '/test-virksomhet.php', String(port), 'vent'], { stdio: ['pipe', 'pipe', 'inherit'] });
  await new Promise((r) => php.stdout.once('data', r));
  const nettleser = await chromium.launch({ args: ['--no-proxy-server'] });
  try {
    const p = await (await nettleser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    const konsoll = [];
    p.on('pageerror', (e) => konsoll.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/status of (404|503)/.test(m.text())) konsoll.push(m.text()); });
    const navn = () => p.textContent('#v-navn');
    const tekst = (v) => p.locator(v).innerText();
    await p.goto(B + '/');
    await p.click('nav.forside-snarveier a:has-text("Finn virksomhet")');
    await p.waitForSelector('#v-felt');
    sjekk('menyen: «Finn virksomhet» er fjerde valg, og valgt', await p.evaluate(() => { const l = [...document.querySelectorAll('.visning-valg')]; return l.length === 4 && l[3].id === 'vb-virksomhet' && l[3].textContent === 'Finn virksomhet' && l.filter((a) => a.hasAttribute('aria-current')).length === 1 && l[3].getAttribute('aria-current') === 'page'; }));
    await p.fill('#v-felt', 'eksempel');
    await p.waitForSelector('.v-treff a');
    sjekk('søket viser treff mens man skriver', await p.locator('.v-treff a').count() === 2 && (await tekst('.v-treff')).includes('Eksempel Handel AS'));
    await p.selectOption('#v-form', 'KF');
    sjekk('organisasjonsform: ingen treff sier at det er formen', await p.waitForSelector('#v-treff:has-text("med denne organisasjonsformen")').then(() => true, () => false));
    await p.selectOption('#v-form', 'AS');
    sjekk('organisasjonsform: et nytt valg søker på nytt', await p.waitForSelector('.v-treff a').then(() => true, () => false) && await p.locator('.v-treff a').count() === 2);
    await p.fill('#v-felt', '999999999');
    sjekk('organisasjonsform: et ukjent nummer skylder ikke på formen', await p.waitForSelector('#v-treff p').then(() => true, () => false) && await tekst('#v-treff') === 'Fant ingen virksomheter.', await tekst('#v-treff'));
    await p.selectOption('#v-form', '');
    await p.fill('#v-felt', '911 11');
    sjekk('et ufullstendig nummer: si hva som mangler', await p.waitForSelector('#v-treff:has-text("9 sifre")').then(() => true, () => false));
    await p.fill('#v-felt', 'nede');
    sjekk('registeret er nede: meldingen står under søket', await p.waitForSelector('#v-treff:has-text("svarer ikke")').then(() => true, () => false));
    await p.fill('#v-felt', '922222222'); await p.press('#v-felt', 'Enter');
    await p.waitForSelector('.v-kort');
    sjekk('Enter åpner det eneste treffet, og fokus står på navnet', p.url().endsWith('/virksomhet/922222222') && await navn() === 'Eksempel Handel AS' && await p.waitForFunction(() => document.activeElement.id === 'v-navn').then(() => true, () => false), p.url());
    sjekk('kortet: rollene med virksomhet og nummer, og hvem som kan signere', (await tekst('.v-kort >> nth=0')).replace(/\u00a0/g, ' ').includes('Styrets leder og daglig leder for Eksempel Handel AS (922 222 222)') && (await tekst('.v-kort >> nth=0')).includes('Kan signere alene'), await tekst('.v-kort >> nth=0'));
    sjekk('varamedlem gir ingen tilgang og har ikke kort', (await tekst('.v-rolleliste')).includes('Rollen gir ingen tilgang.') && !(await p.locator('.v-kort:has-text("Per Skisse")').count()));
    await p.click('.v-rolleliste button:has-text("Kari Prøve") >> nth=0');
    sjekk('et navn i rollelisten åpner kortet', await p.evaluate(() => document.querySelector('.v-kort[open]') === document.activeElement.parentElement));
    await p.click('.v-kort[open] .v-fold summary >> nth=0'); await p.locator('.v-kort[open] .v-inni .v-fold summary').first().click();
    sjekk('kortet er delt i områder og pakker med lenker', await p.locator('.v-inni a[href^="/pakke/"], .v-inni a[href^="#/pakke/"]').first().isVisible());
    const tall = await p.evaluate(() => { const k = document.querySelector('.v-kort[open]'); return [k.querySelector('.v-tall span:last-child b').textContent.replace(/\D/g, ''), String(new Set([...k.querySelectorAll('.v-tj a')].map((a) => a.getAttribute('href'))).size)]; });
    sjekk('tallet på kortet er de forskjellige tjenestene i det', tall[0] === tall[1], tall);

    await p.goto(B + '/virksomhet/911111111'); await p.waitForSelector('.v-kart');
    sjekk('kartet: foretak ved siden av daglig leder, underenheter samlet etter område, revisor utenfor', await p.locator('.v-grener .v-fold').count() === 2 && (await tekst('.v-utenfor')).includes('Eksempel Revisjon AS') && (await tekst('.v-grener > :first-child')).includes('Prøvevik Havn KF') && await p.locator('.v-grener > :first-child > .v-boks').count() === 1);
    await p.click('[data-visning="liste"]');
    sjekk('listen: samme enheter, og fokus blir på valget', await p.locator('.v-tre .v-enheter a').count() === 12 && await p.evaluate(() => document.activeElement.dataset.visning === 'liste'));
    await p.click('.v-tre .v-fold summary >> nth=0'); await p.locator('.v-enheter a').first().click();
    await p.waitForFunction(() => /skole/.test(document.querySelector('#v-navn')?.textContent || ''));
    sjekk('underenhet: tilgangen er arvet, og visningen huskes', (await tekst('.v-kort >> nth=0')).includes('Tilgang arvet fra overordnet enhet') && (await tekst('#v-side')).includes('Tilgangene er arvet fra overordnet enhet, Prøvevik kommune.') && await p.locator('.v-tre .v-her').isVisible());
    await p.goBack(); await p.waitForFunction(() => document.querySelector('#v-navn')?.textContent === 'Prøvevik kommune');
    await p.goto(B + '/'); await p.click('.topp-velg [data-velg-for="person"]');
    sjekk('Privatpersoner valgt: ikke i menyen eller på forsiden', await p.waitForFunction(() => document.querySelector('#vb-virksomhet').hidden && !document.querySelector('nav.forside-snarveier a[href$="virksomhet"]')).then(() => true, () => false) && !(await p.isVisible('#vb-virksomhet')));
    await p.goto(B + '/virksomhet'); await p.waitForSelector('#v-felt');
    sjekk('… men den vises når man står på siden', await p.isVisible('#vb-virksomhet'));
    await p.click('.topp-velg [data-velg-for="alle"]'); await p.waitForTimeout(300);
    await p.goto(B + '/eier/skatteetaten'); await p.click('#innhold .ingress a'); await p.waitForSelector('.v-fakta');
    sjekk('nummeret på siden for tjenesteeieren åpner oppslaget, som sier at den er tjenesteeier og lenker tilbake', p.url().endsWith('/virksomhet/974761076') && /Tjenesteeier i Altinn\s*Skatteetaten \(\d+ tjenester\)/.test(await tekst('.v-fakta')) && (await p.getAttribute('.v-fakta a', 'href')).endsWith('/eier/skatteetaten'), await tekst('.v-fakta'));
    await p.goto(B + '/virksomhet/944444444'); await p.waitForSelector('.v-kort');
    sjekk('konkurs: varsel, og HTML i et navn vises som tekst', (await tekst('#v-side')).includes('Konkurs. Tilgangene kan være endret.') && (await tekst('.v-kort')).includes('Berit <b>Bo</b>'));
    await p.goto(B + '/virksomhet/977777777'); await p.waitForSelector('#v-side [data-prov-igjen], #v-side button');
    sjekk('oppslaget feiler: søket står, med «Prøv igjen»', await p.isVisible('#v-felt') && (await tekst('#v-side')).includes('svarer ikke'), await tekst('#v-side'));
    await p.fill('#v-felt', 'eks'); await p.waitForSelector('.v-treff');
    sjekk('nytt søk fjerner det gamle', !(await p.isVisible('#v-side')));
    await p.goto(B + '/virksomhet'); await p.waitForSelector('#v-felt'); await p.fill('#v-felt', 'eksempel'); await p.locator('.v-treff a').first().click(); await p.waitForSelector('.v-kort');
    const der = await navn();
    await p.fill('#v-felt', der); await p.locator(`.v-treff a:has-text("${der}")`).click();
    sjekk('samme virksomhet kan velges igjen etter et nytt søk', await p.isVisible('#v-navn') && !(await p.locator('.v-treff').count()));
    await p.goBack(); 
    sjekk('Tilbake viser søket og treffene', await p.waitForSelector('.v-treff a').then(() => true, () => false) && await p.inputValue('#v-felt') === der, await p.inputValue('#v-felt'));
    await p.route('**/api/virksomhet/922222222*', async (r) => { await new Promise((k) => setTimeout(k, 700)); await r.continue(); });
    await p.goto(B + '/virksomhet/922222222'); await p.waitForSelector('#v-felt'); await p.fill('#v-felt', ''); await p.type('#v-felt', 'eksempel rev', { delay: 100 }); await p.waitForTimeout(400);
    sjekk('et nytt søk mens oppslaget pågår: ingenting går tapt', await p.inputValue('#v-felt') === 'eksempel rev' && !(await p.isVisible('#v-side')) && await p.evaluate(() => document.activeElement.id === 'v-felt'), await p.inputValue('#v-felt'));
    sjekk('ingen feil i konsollen', !konsoll.length, konsoll);

    // Bredder og temaer: ingen sideveis rulling, store nok trykkflater på mobil.
    const avvik = [];
    await Promise.all(['petrol', 'kontrollrom', 'raster', 'kartotek'].map(async (tema) => {
      const k = await nettleser.newContext({ hasTouch: true });
      await k.addInitScript((t) => localStorage.setItem('navigator-tema', t), tema);
      const s = await k.newPage();
      for (const nr of ['911111111', '922222222']) {
        await s.goto(`${B}/virksomhet/${nr}`); await s.waitForSelector('.v-kort');
        for (const w of [320, 390, 768, 1280]) {
          await s.setViewportSize({ width: w, height: 900 }); await s.waitForTimeout(80);
          const a = await s.evaluate(() => [document.documentElement.scrollWidth > innerWidth && 'ruller', ...[...document.querySelectorAll('.virk :is(a, button, summary, input)')].filter((e) => e.checkVisibility() && innerWidth <= 640 && e.getBoundingClientRect().height < 43.5 && !e.closest('.varsel')).map((e) => e.textContent)].filter(Boolean));
          if (a.length) avvik.push([tema, nr, w, a.slice(0, 3)]);
          if (mappe && (w === 390 || w === 1280)) await s.screenshot({ path: `${mappe}/virk-${tema}-${nr}-${w}.png`, fullPage: true });
        }
      }
      await k.close();
    }));
    sjekk('320–1280 px i alle temaer: ingen sideveis rulling, trykkflater på minst 44 px på mobil', !avvik.length, avvik);
  } finally { await nettleser.close(); php.stdin.end(); }
  console.log(`\n${ok} ok, ${feil} feil`);
  process.exitCode = feil ? 1 : 0;
})().catch((e) => { console.error(e); process.exit(2); });
