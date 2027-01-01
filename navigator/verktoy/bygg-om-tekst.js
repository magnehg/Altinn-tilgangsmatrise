/* Lager api/om-tekst.json: grunnteksten på Om-siden slik app.js (visOm) tegner den, til side.php.
 * Bruk: node bygg-om-tekst.js http://127.0.0.1:8765 [--sjekk]   (--sjekk skriver ikke, men feiler når filen er utdatert)
 * Tallene fra dataene settes inn av serveren (i_tall i api/innhold.php), så --sjekk ser bort fra tall. */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const FIL = path.join(__dirname, '..', 'api', 'om-tekst.json');
(async () => {
  const nettleser = await chromium.launch();
  const p = await nettleser.newPage();
  await p.route(/\/api\/(innlegg|tekster)$/, (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{}' })); // bare det som står i koden
  await p.goto(process.argv[2].replace(/\/$/, '') + '/om');
  await p.waitForSelector('#innhold:not([aria-busy]) .om-toc li');
  const ut = await p.evaluate(async () => {
    const adr = await import(document.querySelector('script[type=module]').src.replace('app.js', 'adresse.js'));
    const rot = document.querySelector('#innhold .om-tekst').cloneNode(true);
    rot.querySelectorAll('.om-figur').forEach((e) => { const t = e.querySelector('svg').getAttribute('aria-label'); e.innerHTML = '<p></p>'; e.firstChild.textContent = t; });
    rot.querySelectorAll('svg, .skjult, .om-ik').forEach((e) => e.remove());
    rot.querySelectorAll('a[href]').forEach((a) => { a.setAttribute('href', adr.lagret(a)); a.removeAttribute('target'); });
    rot.querySelectorAll('[style]').forEach((e) => e.removeAttribute('style'));
    const fast = {};
    rot.querySelectorAll('[data-fast]').forEach((e) => {
      const id = e.dataset.fast, s = document.createElement('span');
      s.dataset.fast = id;
      e.replaceWith(s);
      e.removeAttribute('data-fast');
      fast[id] = e.outerHTML;
    });
    return { fast, kapitler: [...rot.querySelectorAll('section')].map((s) => ({ id: s.id, tittel: s.querySelector('[data-om-tittel]').textContent, html: s.querySelector('.om-innhold').innerHTML.trim() })) };
  });
  for (const side of ['kontakt', 'personvern', 'vilkar', 'tilgjengelighet']) {
  await p.goto(`${process.argv[2].replace(/\/$/, '')}/${side}`);
  await p.waitForSelector('#innhold:not([aria-busy]) .kontakt h1');
  ut[side] = await p.evaluate(async () => {
    const adr = await import(document.querySelector('script[type=module]').src.replace('app.js', 'adresse.js'));
    const rot = document.querySelector('#innhold .om-tekst').cloneNode(true);
    rot.querySelectorAll('svg, .skjult, .etikett, .ingress, h1, .filt, .antall, [data-brudd]').forEach((e) => e.remove());
    rot.querySelectorAll('a[href]').forEach((a) => { a.setAttribute('href', adr.lagret(a)); a.removeAttribute('target'); });
    rot.querySelectorAll('img').forEach((e) => e.setAttribute('src', '{rot}' + e.getAttribute('src').replace(/^.*(?=assets\/)/, '')));
    return rot.innerHTML.trim();
  });
  }
  await nettleser.close();
  const ny = JSON.stringify(ut, null, 1) + '\n';
  if (process.argv.includes('--sjekk')) {
    const uten = (t) => t.replace(/\d+(?:[\s\u00a0]\d{3})*/g, '0');
    if (uten(ny) !== uten(fs.readFileSync(FIL, 'utf8'))) { console.error('api/om-tekst.json er utdatert. Kjør: node navigator/verktoy/bygg-om-tekst.js <adresse>'); process.exit(1); }
    console.log('api/om-tekst.json stemmer med app.js.');
  } else fs.writeFileSync(FIL, ny);
})().catch((e) => { console.error(e); process.exit(2); });
