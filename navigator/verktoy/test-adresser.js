/* Adressene i nettleseren: ekte adresser, gamle #-lenker, Tilbake og Fram, hemmelige lenker, og innholdet fra side.php.
 * Bruk: node test-adresser.js http://127.0.0.1:8765[/mappe]  (nettstedet må svare på adressen) */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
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

  // Figurer het Datakart: begge adressene virker, og alle havner på /figurer
  const gml = await fetch(BASIS + '/datakart?visning=eiere&celle=a~b', { redirect: 'manual' });
  sjekk('/datakart sendes videre til /figurer med det som er valgt', gml.status === 301 && gml.headers.get('location') === ROT + 'figurer?visning=eiere&celle=a~b', String(gml.headers.get('location')));
  for (const x of ['/datakart?visning=eiere', '/#/datakart?visning=eiere', '/#/figurer?visning=eiere', '/figurer?visning=eiere']) {
    await p.goto('about:blank'); await p.goto(BASIS + x); await p.waitForSelector('.ov-rutenett');
    sjekk(`${x} viser «Hvem eier hva» på /figurer`, await sti() === ROT + 'figurer?visning=eiere', await sti());
  }

  // Tilgjengelighetserklæringen: tallene stemmer med listen, filteret virker, og lenken flytter fokus til bruddet.
  await p.goto(BASIS + '/tilgjengelighet'); await p.waitForSelector('.uu .sjekk');
  const uu = await p.evaluate(() => [...document.querySelectorAll('.filt button')].map((k) => { k.click(); const vist = [...document.querySelectorAll('.uu-liste li')].filter((l) => l.checkVisibility()).length; return [+k.querySelector('strong').textContent, vist, document.querySelector('.antall').textContent]; }));
  sjekk('tilgjengelighet: 48 krav, og hvert filter viser så mange krav som tallet sier', uu.length === 5 && uu[0][0] === 48 && uu.slice(1).reduce((s, r) => s + r[0], 0) === 48 && uu.every(([n, v, t]) => n === v && t.includes(`Viser ${n} av 48`)), JSON.stringify(uu));
  await p.click('.filt button'); await p.click('[data-brudd="2.4.3"]');
  sjekk('tilgjengelighet: «Se hva som ble rettet» flytter fokus til bruddet', await p.evaluate(() => document.activeElement.id) === 'b-2.4.3');

  // Om, Nyheter og Endringer: serveren sender den samme teksten som app.js tegner.
  const ord = (velger) => p.evaluate((v) => { const k = document.querySelector('#innhold').cloneNode(true); k.querySelectorAll('.skjult, svg, .om-nr').forEach((e) => e.remove()); return [...k.querySelectorAll(v)].map((e) => e.textContent.replace(/\s+/g, ' ').trim()); }, velger);
  const ren = (t) => t.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  for (const [adresse, velger, minst] of [['/om', '.om-innhold p, .om-innhold > ul > li, .om-innhold h3, [data-om-tittel]', 40], ['/kontakt', '.kontakt h2, .kontakt h3, .kontakt p:not(.etikett):not(.ingress), .kontakt li', 15], ['/tips', 'article h2, article p:not(.tips-meta):not(.tips-valg)', 4], ['/endringer', '.endr-dag a', 20], ['/personvern', '.ark p, .ark li, .ark td, .ark th, .ark h2', 20], ['/vilkar', '.ark p, .ark li', 5], ['/tilgjengelighet', '.ark p:not(.antall), .ark dd, .ark h2, .ark h3, .ark figcaption', 50]]) {
    const r = await hent(adresse), fra = ren(del(r.t, /<main[^>]*>(.*?)<\/main>/s));
    await p.goto(BASIS + adresse); await p.waitForSelector('#innhold:not([aria-busy]) ' + velger.split(',')[0], { state: 'attached' });
    if (adresse === '/om') await p.waitForTimeout(1000); // tekstene som er endret på nettstedet, settes inn etterpå
    const t = await ord(velger), mangler = t.filter((x) => !fra.includes(x));
    sjekk(`uten JavaScript: ${adresse} har hele teksten`, r.status === 200 && t.length >= minst && !mangler.length && !r.t.includes('{rot}') && !/data-fast|\[\[/.test(r.t), JSON.stringify([t.length, mangler.slice(0, 3)]));
  }
  const prove = ':: Begrep [[pakke:a-ordning]]\nForklaring\n\n- punkt\n\n:: Begrep to\nTo\n\n::\n\n\\:: ikke et begrep\n\n:: Tre\nx\n\n## Etter\n\n' + 'Et **fett** og _kursivt_ ord, **_begge_**, `kode_x <b>` og \\*stjerne\\*\nny linje <script>x()</script> & "sitat"\n- punkt [[pakke:a-ordning]]\n- [[pakke:a-ordning|egen_tekst_her]] og [[side:tilbakemelding]] og [[side:finnes-ikke|borte]]\n\n## Overskrift [lenke](https://example.no/a?b=1&c=(2)\netter **[[rolle:daglig-leder]]**\n\n\n[[pakke:borte]] \\- [x](javascript:alert(1)) `**ikke fet**` 2_3';
  const objekter = { 'pakke:a-ordning': 'A-ordningen', 'rolle:daglig-leder': 'Daglig leder', 'pakke:borte': null };
  const fraPhp = execFileSync('php', ['-r', "define('DATANAVIGATOR_SIDE', true); require $argv[1]; echo str_replace('{rot}', $argv[4], i_adresser(i_innlegg($argv[2], json_decode($argv[3], true))));", path.join(__dirname, '../api/innhold.php'), prove, JSON.stringify(objekter), ROT], { encoding: 'utf8' });
  await p.route('**/api/innlegg', (r) => r.fulfill({ json: { kanSkrive: false, innlegg: [{ id: 'p', kategori: 'tips', tittel: 'Prøve', tekst: prove, objekter, forfatter: 'x', tid: '2026-01-01T00:00:00+00:00' }], tekster: {} } }));
  await p.goto(BASIS + '/tips'); await p.waitForSelector('#h-p');
  sjekk('innleggene viser dato uten klokkeslett', await p.locator('.tips-meta').innerText() === 'Tips og triks, 1. januar 2026, x', await p.locator('.tips-meta').innerText());
  const lik = await p.evaluate((php) => {
    const k = document.querySelector('article').cloneNode(true), m = document.createElement('div');
    k.querySelectorAll('h2, .tips-meta, .skjult').forEach((e) => e.remove());
    k.querySelectorAll('span, :scope > div[lang]').forEach((e) => e.replaceWith(...e.childNodes));
    m.innerHTML = php;
    for (const x of [k, m]) x.querySelectorAll('*').forEach((e) => [...e.attributes].forEach((a) => { if (a.name !== 'href') e.removeAttribute(a.name); }));
    const rett = (x) => x.innerHTML.replace(/>\s+</g, '><').trim();
    return [rett(k), rett(m)];
  }, fraPhp);
  {
    // Logoene: hver i logoer.js har en fil, og de vises i listen, på eiersiden og på tjenesten, uten å ligge oppå navnet på smal skjerm
    const ider = [...les('assets/logoer.js').matchAll(/^ '([^']+)': [01]/gm)].map((x) => x[1]), filer = fs.readdirSync(path.join(__dirname, '../assets/logo')).map((f) => f.replace('.png', ''));
    const vist = [], q = await p.context().browser().newPage();
    for (const [sti, bredde] of [['/tjenester', 1280], ['/tjenester', 320], ['/eier/tolletaten', 390], ['/tjeneste/ske-innrapportering-amelding', 1280]]) {
      await q.setViewportSize({ width: bredde, height: 800 });
      await q.goto(BASIS + sti); await q.waitForSelector('.logo img', { state: 'attached' });
      vist.push(await q.evaluate(async () => {
        const l = [...document.querySelectorAll('.logo img')];
        await Promise.all(l.map((i) => { i.loading = 'eager'; return i.decode(); }));
        const oppaa = [...document.querySelectorAll('summary:has(> .logo)')].filter((s) => { const a = s.querySelector('.logo').getBoundingClientRect(); return [...s.querySelectorAll('h2, .sum')].some((x) => { const r = document.createRange(); r.selectNodeContents(x); return [...r.getClientRects()].some((b) => b.right > a.left && b.top < a.bottom && b.bottom > a.top); }); });
        return [l.length, oppaa.map((s) => s.innerText), document.documentElement.scrollWidth <= innerWidth];
      }));
    }
    await q.close();
    sjekk('logoene til tjenesteeierne finnes og vises, også på smal skjerm', ider.length > 60 && ider.sort().join() === filer.sort().join() && vist[0][0] > 60 && vist.every((v) => v[0] && !v[1].length && v[2]), JSON.stringify(vist).slice(0, 600));
  }
  sjekk('innlegg får samme HTML fra serveren som i app.js', lik[0] === lik[1] && lik[0].includes('<strong>fett</strong>'), lik.join('\n'));
  await p.unroute('**/api/innlegg');
  const dl = await p.evaluate(async (u) => {
    const { tilTekst } = await import(u); const e = document.createElement('div');
    e.innerHTML = '<dl><dt>En</dt><dd><p>x</p><ul><li>y</li></ul></dd><h3>To</h3><dd>z</dd><div><dt>Tre</dt><dd>w</dd></div>løs</dl><p>:: ikke</p>';
    return tilTekst(e);
  }, ROT + 'assets/innlegg.js');
  sjekk('begrepsliste lagres uten at noe går tapt, også når et begrep er gjort om til overskrift', dl === ':: En\n\nx\n\n- y\n\n:: To\n\nz\n\n## Tre\n\nw\n\nløs\n\n::\n\n\\:: ikke', JSON.stringify(dl));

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
  // Teksten kan stå rett på bakgrunnsbildet. Bildet står stille når siden ruller, så teksten måles mot hele stripen den kan rulle over.
  const maal = async (q, tema) => {
    const tekster = await q.evaluate((t) => {
      if (!document.getElementById('uten-overgang')) { const o = document.createElement('style'); o.id = 'uten-overgang'; o.textContent = '*, ::before, ::after { transition: none !important; }'; document.head.append(o); }
      document.documentElement.dataset.tema = t;
      const alfa = (f) => { const m = /(?:rgba\(.*,|\/)\s*([\d.]+)\)$/.exec(f); return f === 'transparent' ? 0 : m ? +m[1] : 1; };
      const ut = [], g = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = g.nextNode(); n; n = g.nextNode()) {
        const e = n.parentElement;
        if (!n.textContent.trim() || e.closest('script, style, noscript, .skjult') || !e.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
        const o = document.createRange(); o.selectNodeContents(n); const r = o.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        let a = e;
        while (a !== document.body && a && alfa(getComputedStyle(a).backgroundColor) < 0.8 && getComputedStyle(a).backgroundImage === 'none' && getComputedStyle(a).borderImageSource === 'none') a = a.parentElement;
        if (a === document.body) ut.push({ tekst: n.textContent.trim().slice(0, 40), farge: getComputedStyle(e).color, v: r.left, h: r.right });
      }
      const stil = document.createElement('style'); stil.id = 'bare-bakgrunn'; stil.textContent = 'body > * { display: none !important; }'; document.head.append(stil);
      return ut;
    }, tema);
    // Bildet lastes først når temaet velges. Uten venting måles noen ganger en tom bakgrunn.
    await q.evaluate(async () => {
      const u = /url\("([^"]+)"\)/.exec(getComputedStyle(document.body, '::before').backgroundImage);
      if (u) { const b = new Image(); b.src = u[1]; await b.decode(); await new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f))); }
    });
    const png = (await q.screenshot()).toString('base64');
    return q.evaluate(async ([l, bilde]) => {
      document.getElementById('bare-bakgrunn').remove();
      const b = new Image(); b.src = 'data:image/png;base64,' + bilde; await b.decode();
      const c = new OffscreenCanvas(b.width, b.height).getContext('2d', { willReadFrequently: true }); c.drawImage(b, 0, 0);
      const d = c.getImageData(0, 0, b.width, b.height).data;
      const lys = (x, i) => [0.2126, 0.7152, 0.0722].reduce((n, v, k) => { const y = x[i + k] / 255; return n + v * (y <= 0.04045 ? y / 12.92 : ((y + 0.055) / 1.055) ** 2.4); }, 0);
      const min = new Float64Array(b.width).fill(1), maks = new Float64Array(b.width);
      for (let i = 0; i < d.length; i += 4) { const x = (i / 4) % b.width, v = lys(d, i); if (v < min[x]) min[x] = v; if (v > maks[x]) maks[x] = v; }
      const k = (p, q2) => (Math.max(p, q2) + 0.05) / (Math.min(p, q2) + 0.05);
      const brudd = [];
      for (const t of l) {
        c.fillStyle = t.farge; c.fillRect(0, 0, 1, 1); const f = lys(c.getImageData(0, 0, 1, 1).data, 0);
        let verst = 99;
        for (let x = Math.max(0, Math.floor(t.v)); x < Math.min(b.width, Math.ceil(t.h)); x++) verst = Math.min(verst, k(f, min[x]), k(f, maks[x]));
        if (verst < 4.5) brudd.push(`${t.tekst} ${verst.toFixed(2)}`);
      }
      return { antall: l.length, brudd, bilde: Math.max(...maks) - Math.min(...min) > 0.001 };
    }, [tekster, png]);
  };
  const nk = await nettleser.newContext({ reducedMotion: 'reduce' });
  await Promise.all([[1280], [1600], [1920], [1920, true], [390]].map(async ([bredde, full]) => {
    const q = await nk.newPage(), brudd = []; let antall = 0, bilde = false;
    await q.setViewportSize({ width: bredde, height: 900 });
    await q.addInitScript((f) => localStorage.setItem('navigator-full-bredde', f ? '1' : '0'), full);
    for (const side of ['', 'om', 'kontakt', 'personvern', 'tilgjengelighet', 'virksomhet', 'tips', 'endringer', 'omrader', 'pakker', 'enkelttilganger', 'figurer', 'finnes-ikke', 'pakke/a-ordning', 'tjeneste/ske-arbeidsgiverkontroll', 'rolle/daglig-leder', '#/roller']) {
      await q.goto(BASIS + '/' + side, { waitUntil: 'networkidle' });
      for (const tema of ['petrol', 'kontrollrom', 'kartotek']) { const r = await maal(q, tema); antall += r.antall; bilde ||= r.bilde; if (['', 'virksomhet'].includes(side) && r.bilde !== bredde > 900) brudd.push(`/${side} [${tema}]: bildet ${r.bilde ? 'er med' : 'mangler'}`); brudd.push(...r.brudd.map((x) => `/${side} [${tema}]: ${x}`)); }
    }
    sjekk(`bakgrunnsbildet (${bredde} px${full ? ', full sidebredde' : ''}): ${bredde > 900 ? 'teksten har nok kontrast overalt' : 'ikke med på smale skjermer'}`, antall > 100 && !brudd.length && bilde === bredde > 900, `${antall} tekster, bilde ${bilde}: ${brudd.slice(0, 12).join(' | ')}`);
    await q.close();
  }));
  await nettleser.close();
  const uventet = konsoll.filter((x) => !/hemmelig|\/api\//.test(x));
  sjekk('ingen JavaScript-feil eller manglende filer', uventet.length === 0, uventet.join(' | '));
  console.log(`\n${ok} ok, ${feil.length} feil`);
  feil.forEach((f) => console.log(' - ' + f));
  process.exitCode = feil.length ? 1 : 0;
})().catch((e) => { console.error(e); process.exit(2); });
