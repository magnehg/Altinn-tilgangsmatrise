/* #/pakkestatus i nettleseren: tallene regnes ut på nytt fra datafilene og sammenlignes.
 * Bruk: node test-pakkestatus.js [port] */
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const port = Number(process.argv[2] || 8845), rot = path.join(__dirname, '..');
const B = `http://127.0.0.1:${port}`;
const data = (n) => require(path.join(rot, 'data', n + '.json'));
let ok = 0, feil = 0;
const sjekk = (navn, b, info = '') => { if (b) ok++; else feil++; console.log(`  ${b ? 'ok  ' : 'FEIL'} ${navn}${b ? '' : ' – ' + JSON.stringify(info)}`); };
(async () => {
  const php = spawn('php', ['-d', 'memory_limit=512M', '-S', `127.0.0.1:${port}`, '-t', rot, path.join(rot, 'router.php')], { stdio: 'ignore', env: { ...process.env, PHP_CLI_SERVER_WORKERS: '4' } });
  const nettleser = await chromium.launch({ args: ['--no-proxy-server'] });
  try {
    for (let i = 0; i < 50 && !(await fetch(B + '/api/meta').then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 200));
    const p = await (await nettleser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    const konsoll = [];
    p.on('pageerror', (e) => konsoll.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') konsoll.push(m.text()); });
    const tall = () => p.$$eval('[data-ps] b', (l) => l.map((x) => Number(x.textContent.replace(/\D/g, ''))));
    const rader = () => p.$$eval('.ps-liste li', (l) => l.map((x) => [x.querySelector('.rad-tittel').textContent, ...x.querySelector('.liste-tall').textContent.replace(/[^\d ]/g, '').trim().split(/ +/).map(Number)]));
    const klar = () => p.waitForSelector('#innhold:not([aria-busy]) .ps-liste li');

    await p.goto(B + '/pakker'); await p.click('.til-kart a[href="/pakkestatus"]'); await klar();
    sjekk('listen over pakker lenker til siden, og «uten beskrivelse» er valgt', await p.getAttribute('[data-ps="beskrivelse"]', 'aria-pressed') === 'true' && await p.locator('[data-ps][aria-pressed="true"]').count() === 1);
    // fasiten: hver pakkes tjenester fra API-et, status fra detaljene
    const detaljer = data('tjenester-detaljer');
    const pakker = await p.evaluate(async () => { const t = await (await fetch('/api/tjenester')).json(), o = await (await fetch('/api/omrader')).json(); return { tj: t.eiere.flatMap((e) => e.tjenester), pk: (o.omrader || o).flatMap((x) => x.pakker.map((q) => [q.id, q.antallTjenester])) }; });
    const fasit = pakker.pk.map(([id, n]) => { const l = pakker.tj.filter((t) => t.pakker.includes(id)), s = l.map((t) => detaljer[t.id]?.felt?.status);
      return { n, sum: l.length, v: [n ? 0 : 1, l.filter((t) => t.mangler.includes('beskrivelse')).length, s.filter((x) => ['Deprecated', 'Withdrawn', 'Discontinued'].includes(x)).length, s.filter((x) => x === 'UnderDevelopment').length, l.filter((t) => t.synlig === false).length] }; });
    const ventet = [0, 1, 2, 3, 4].map((i) => fasit.filter((x) => x.v[i]).length);
    sjekk('de fem tallene stemmer med datafilene', JSON.stringify(await tall()) === JSON.stringify(ventet) && ventet.every(Boolean) && fasit.every((x) => x.n === x.sum), [await tall(), ventet]);
    let r = await rader();
    sjekk('de ti første, flest først, og med riktig antall', r.length === 10 && r.every((x, i) => x[1] <= x[2] && (!i || r[i - 1][1] >= x[1])) && r[0][1] === Math.max(...fasit.map((x) => x.v[1])), r);
    await p.click('#ps-flere'); r = await rader();
    sjekk('«Vis alle» viser alle, og kan slås av igjen', r.length === ventet[1] && await p.textContent('#ps-flere') === 'Vis færre' && await p.getAttribute('#ps-flere', 'aria-expanded') === 'true', r.length);
    sjekk('… og fokus går til den første nye raden', await p.evaluate(() => [...document.querySelectorAll('.ps-liste a')].indexOf(document.activeElement)) === 10);
    sjekk('overskriften over listen er en overskrift for skjermlesere', await p.getByRole('heading', { level: 2, name: /^\d+ av \d+ pakker/ }).count() === 1);
    await p.selectOption('#ps-ordne', 'andel'); r = await rader();
    sjekk('størst andel først, og valget står i adressen', r.every((x, i) => !i || r[i - 1][1] / r[i - 1][2] >= x[1] / x[2]) && p.url().endsWith('/pakkestatus?ordne=andel'), p.url());
    await p.selectOption('#ps-ordne', 'alfabetisk'); r = await rader();
    sjekk('alfabetisk', JSON.stringify(r.map((x) => x[0])) === JSON.stringify(r.map((x) => x[0]).sort((a, b) => a.localeCompare(b, 'nb'))));
    await p.click('[data-ps="ut"]');
    sjekk('et annet mål: overskrift, adresse og fokus', (await p.textContent('#ps-tittel')).startsWith(`${ventet[2]} av `) && p.url().includes('vis=ut') && await p.evaluate(() => document.activeElement.dataset.ps === 'ut'));
    await p.reload(); await klar();
    sjekk('adressen gir samme visning etter omlasting', await p.getAttribute('[data-ps="ut"]', 'aria-pressed') === 'true' && await p.inputValue('#ps-ordne') === 'alfabetisk');
    await p.click('.ps-liste a >> nth=0'); await p.waitForURL(/\/pakke\//);
    await p.goBack(); await klar();
    sjekk('raden åpner pakken, og Tilbake gir samme visning', p.url().includes('vis=ut') && await p.getAttribute('[data-ps="ut"]', 'aria-pressed') === 'true', p.url());
    await p.click('[data-ps="tomme"]');
    sjekk('pakker uten tjenester: ingen stolpe, og bare navnene å ordne etter', !(await p.locator('.ps-stolpe').count()) && !(await p.isVisible('#ps-ordne')));
    await p.goto(B + '/pakkestatus?vis=tull&ordne=tull'); await klar();
    sjekk('ugyldige verdier i adressen gir standardvisningen', await p.getAttribute('[data-ps="beskrivelse"]', 'aria-pressed') === 'true' && await p.inputValue('#ps-ordne') === '');
    const alle = await tall(), sum = [0, 0, 0, 0, 0];
    for (const g of ['person', 'virksomhet']) {
      await p.click(`.topp-velg [data-velg-for="${g}"]`);
      await p.waitForFunction((n) => !document.querySelector('#innhold[aria-busy]') && document.querySelector('#ps-tittel')?.textContent.replace(/\D+/g, ' ').trim().split(' ')[1] !== String(n), pakker.pk.length);
      await p.waitForTimeout(300); (await tall()).forEach((x, i) => { sum[i] += x; });
    }
    sjekk('«Data for»: privatpersoner og virksomheter blir til sammen alle', JSON.stringify(sum) === JSON.stringify(alle), [sum, alle]);
    await p.click('.topp-velg [data-velg-for="alle"]');
    for (const w of [320, 390, 641, 768, 1024]) {
      await p.setViewportSize({ width: w, height: 800 }); await p.goto(B + '/pakkestatus'); await klar();
      const m = await p.evaluate(() => [document.documentElement.scrollWidth - innerWidth, [...document.querySelectorAll('.ps-mal button')].filter((k) => k.scrollWidth > k.clientWidth).length]);
      sjekk(`${w} px: ingenting stikker ut`, m[0] <= 0 && !m[1], m);
      await p.addStyleTag({ content: '*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}' });
      const kuttet = await p.evaluate(() => [...document.querySelectorAll('.ps-liste .liste-tall')].filter((e) => e.scrollWidth > e.clientWidth || e.getBoundingClientRect().right > e.closest('.ps-liste').getBoundingClientRect().right).length);
      sjekk(`${w} px: «N av N tjenester» får plass med økt tekstavstand (WCAG 1.4.12)`, !kuttet, kuttet);
    }
    sjekk('ingen feil i konsollen', !konsoll.length, konsoll);
  } catch (e) { sjekk('testen kjørte ferdig', false, e.message); } finally { await nettleser.close(); php.kill(); }
  console.log(`\n${ok} ok, ${feil} feil`);
  process.exit(feil ? 1 : 0);
})();
