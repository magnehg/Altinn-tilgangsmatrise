/* Nynorsk og engelsk: velgeren, sidene, API-et og eksporten. Lager språkutgavene først (sprak.py).
 * Bruk: node test-sprak.js http://127.0.0.1:8765 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const NAV = path.join(__dirname, '..');
const BASIS = (process.argv[2] || 'http://127.0.0.1:8765').replace(/\/$/, '');
let ok = 0;
const feil = [];
const sjekk = (navn, b, info = '') => { if (b) ok++; else feil.push(navn); console.log(`  ${b ? 'ok  ' : 'FEIL'} ${navn}${b ? '' : ' – ' + info}`); };

/** Id-er, koder og antall i et svar, uavhengig av rekkefølgen og navnene. */
const form = (x, k = '', ut = []) => {
  if (Array.isArray(x)) { ut.push(`${k}#${x.length}`); x.forEach((y) => form(y, k, ut)); }
  else if (x && typeof x === 'object') for (const [a, y] of Object.entries(x)) form(y, a, ut);
  else ut.push(typeof x !== 'string' || ['id', 'type', 'gruppetype', 'status', 'kat', 'eierId', 'urn', 'kode'].includes(k) ? `${k}=${x}` : k);
  return ut;
};
const lik = (a, b) => JSON.stringify(form(a).sort()) === JSON.stringify(form(b).sort());

(async () => {
  execFileSync('python3', [path.join(__dirname, 'sprak.py')]);
  for (const l of ['nn', 'en']) {
    for (const f of fs.readdirSync(path.join(NAV, 'assets', l))) execFileSync('node', ['--input-type=module', '--check'], { input: fs.readFileSync(path.join(NAV, 'assets', l, f)) });
  }
  sjekk('kodekopiene er gyldig JavaScript', true);

  // API-et
  const hent = async (sti, l) => { const r = await fetch(`${BASIS}/api/${sti}${l ? (sti.includes('?') ? '&' : '?') + 'sprak=' + l : ''}`); return { s: r.status, j: await r.json() }; };
  for (const sti of ['omrader', 'endringer', 'tjenester', 'rolleliste', 'enkelttilganger', 'pakke/a-ordning', 'tjeneste/ske-innrapportering-amelding', 'rolle/kontaktperson', 'eier/skatteetaten']) {
    const [nb, nn, en] = await Promise.all([hent(sti), hent(sti, 'nn'), hent(sti, 'en')]);
    sjekk(`api/${sti}: samme innhold på alle språk`, nb.s === 200 && lik(nb.j, nn.j) && lik(nb.j, en.j));
  }
  const navn = async (l) => (await hent('rolle/daglig-leder', l)).j.rolle.navn;
  sjekk('navnene fra Altinn er på språket', [await navn(), await navn('nn'), await navn('en')].join() === 'Daglig leder,Dagleg leiar,Managing Director', [await navn(), await navn('nn'), await navn('en')].join());
  sjekk('ukjent språk gir bokmål', await navn('de') === 'Daglig leder');
  const borte = await hent('tjeneste/finnes-ikke', 'en');
  sjekk('feilmeldingene er på språket', borte.s === 404 && borte.j.feil === 'Could not find the service.', JSON.stringify(borte));

  // Sidene
  const b = await chromium.launch();
  const c = await b.newContext({ viewport: { width: 1300, height: 900 }, acceptDownloads: true });
  const p = await c.newPage();
  const jsfeil = [];
  p.on('pageerror', (e) => jsfeil.push(p.url() + ' ' + e.message));
  const lang = () => p.evaluate(() => document.documentElement.lang);
  await p.goto(BASIS + '/rolle/daglig-leder');
  await p.waitForSelector('#sprak-velg');
  sjekk('uten valg er siden på bokmål, også med engelsk nettleser', await lang() === 'nb' && await /Språk:\s*NO$/.test(await p.locator('#sprak-velg > summary').innerText()));
  await p.focus('#sprak-velg > summary'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter');
  sjekk('språkvelgeren åpnes med tastaturet uten å bytte språk', await lang() === 'nb' && await p.locator('.sprak-meny [data-sprak="en"]').isVisible());
  await Promise.all([p.waitForEvent('load'), p.click('.sprak-meny [data-sprak="en"]')]);
  await p.waitForSelector('#innhold h1:has-text("Managing Director")');
  sjekk('engelsk valgt øverst: samme side på engelsk', await lang() === 'en' && new URL(p.url()).pathname.endsWith('/rolle/daglig-leder') && await /Language:\s*EN$/.test(await p.locator('#sprak-velg > summary').innerText()));
  sjekk('navnet i logoen er ikke oversatt', (await p.locator('.merke-navn').innerText()).trim() === 'tilganger.no');
  const varsel = await p.locator('#innhold .varsel').first().innerText();
  sjekk('setningen med tall er hel', /^Anyone listed as Managing Director in the business register automatically gets \d+ access packages and direct access to \d+ services in Altinn\.$/.test(varsel.trim()), varsel);

  for (const sti of ['/', '/om', '/omrader', '/pakke/a-ordning', '/eier/skatteetaten', '/figurer', '/figurer?visning=eiere', '/figurer?visning=archimate', '/sammenlign?a=lonn&b=a-ordning', '/endringer', '/roller']) {
    await p.goto(BASIS + (sti === '/roller' ? '/#/roller' : sti));
    await p.waitForSelector('#innhold :is(h1, h2)');
    await p.waitForTimeout(250);
    sjekk(`${sti} på engelsk uten å bli for bred`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  const dagene = (l) => p.context().addCookies([{ name: 'sprak', value: l, url: BASIS }]).then(() => p.goto(BASIS + '/')).then(() => p.waitForSelector('.endr-dagen')).then(() => p.locator('.endr-dagen:not(.forside-tips)').allInnerTexts()).then((t) => t.join(' '));
  {
    // Rettet nynorsk i beskrivelsene (api/rettet-nn.json) legges over teksten fra Altinn; navnet er som i Altinn.
    const fra = require('../data/sprak-nn.json').pakker, rettet = require('../api/rettet-nn.json');
    const [id, [navn, om]] = Object.entries(fra).find(([, t]) => t[0] && rettet[t[1]]);
    const { j } = await hent('pakke/' + id, 'nn');
    const x = j.pakke || j;
    sjekk('nynorsk: beskrivelsen er den rettede, og navnet er som i Altinn', x.beskrivelse === rettet[om] && x.navn === navn, JSON.stringify([id, x.navn, x.beskrivelse]));
  }
  {
    // Mangler beskrivelsen på språket, står det en linje om det; ellers ikke, og aldri på bokmål.
    const t = require('../data/tjenester.json'), nn = require('../data/sprak-nn.json').tjenester, en = require('../data/sprak-en.json').tjenester;
    const mangler = Object.keys(t).find((id) => t[id].synlig !== false && /\bvirksomhet/.test(t[id].beskrivelse) && !(nn[id] || [])[1] && !(en[id] || [])[1] && !/\b(the|this|and|of|to)\b/i.test(t[id].beskrivelse));
    const har = Object.keys(t).find((id) => (nn[id] || [])[1] && (en[id] || [])[1]);
    const linje = async (id, l) => { await p.context().addCookies([{ name: 'sprak', value: l, url: BASIS }]); await p.goto(BASIS + '/tjeneste/' + id); await p.waitForSelector('#innhold .til-kart'); return p.locator('.sprak-info').count().then((n) => n ? p.locator('.sprak-info').innerText() : ''); };
    const l = [await linje(mangler, 'nn'), await linje(mangler, 'en'), await linje(har, 'nn'), await linje(mangler, 'nb'), await linje(har, 'en')];
    sjekk('beskrivelse som mangler på språket: en linje sier hvilket språk den vises på, og hvorfor', /bokmål.*nynorsk/.test(l[0]) && /Norwegian.*English/.test(l[1]) && !l[2] && !l[3] && !l[4], JSON.stringify([mangler, har, l]));
  }
  {
    // Bokmål på en side på et annet språk er merket med det, også i innleggene, og ukedagene er på språket
    const t = require('../data/tjenester.json'), en = require('../data/sprak-en.json').tjenester;
    const id = Object.keys(t).find((x) => t[x].synlig !== false && /\bvirksomhet/.test(t[x].tittel) && !(en[x] || [])[0]);
    await p.context().addCookies([{ name: 'sprak', value: 'en', url: BASIS }]);
    await p.goto(BASIS + '/tjeneste/' + id); await p.waitForSelector('#innhold .til-kart');
    const tittel = await p.locator('#innhold h1 [lang="no"]').count();
    await p.goto(BASIS + '/tips'); await p.waitForSelector('#innhold article');
    const innlegg = await p.evaluate(() => [...document.querySelectorAll('#innhold article')].every((a) => a.querySelector('h2').lang === 'no' && a.querySelector(':scope > div').lang === 'no'));
    await p.context().addCookies([{ name: 'sprak', value: 'nn', url: BASIS }]);
    await p.goto(BASIS + '/endringer'); await p.waitForSelector('.tl-dato');
    const dager = await p.locator('.tl-dato').allInnerTexts();
    sjekk('tekst på bokmål er merket som norsk, og ukedagene er på nynorsk', tittel === 1 && innlegg && dager.every((d) => /^(måndag|tysdag|onsdag|torsdag|fredag|laurdag|sundag)/i.test(d)), JSON.stringify([id, tittel, innlegg, dager.slice(0, 3)]));
    // Hvert synlige tjenestenavn på bokmål er merket, også i figurene, stien, søket og loggen (navn som finnes på språket også, er ikke med)
    await p.context().addCookies([{ name: 'sprak', value: 'en', url: BASIS }]);
    const vises = Object.keys(t).filter((x) => t[x].synlig !== false), bokmaal = vises.filter((x) => !(en[x] || [])[0] && /[æøå]/i.test(t[x].tittel) && t[x].tittel !== t[x].eier);
    const andre = new Set(vises.filter((x) => (en[x] || [])[0]).map((x) => en[x][0])), navn = bokmaal.map((x) => t[x].tittel).filter((x) => !andre.has(x));
    const steder = [['/tjeneste/' + bokmaal[0], '#innhold .til-kart'], ['/pakke/a-ordning', '.rad-tittel'], ['/sok?q=søknad', '.rad-tittel'], ['/endringer', '.tl-dato'], ['/rolle/daglig-leder', '.rad-tittel'],
      ['/figurer?omrade=forhold-ved-virksomheten', '.kart-g-tjeneste'], ['/figurer?visning=eiere&celle=forhold-ved-virksomheten~skatteetaten', '.ov-tj'], ['/figurer?visning=archimate&utsnitt=omrade:forhold-ved-virksomheten', '.am-boks'], ['/figurer?visning=archimate&utsnitt=eier:statistisk-sentralbyra', '.am-boks']];
    const umerket = [];
    let merket = 0;
    for (const [sti, klar] of steder) {
      await p.goto(BASIS + sti); await p.waitForSelector(klar, { state: 'attached' });
      const r = await p.evaluate((l) => {
        const er = new Set(l), alle = [...document.querySelectorAll('main *')].filter((e) => er.has(e.textContent.trim()) && ![...e.children].some((b) => b.textContent.trim() === e.textContent.trim()));
        // … og ikke i et navn på lenken (aria-label), eller inni en setning uten merking («Diagrammet som tekst»)
        const inni = [...document.querySelectorAll('main [aria-label]')].filter((e) => l.some((n) => e.getAttribute('aria-label').startsWith(n))).concat([...document.querySelectorAll('.am-tekst li')].filter((e) => !e.querySelector('[lang="no"]') && l.some((n) => e.textContent.includes(') ' + n + ', '))));
        return [alle.length + document.querySelectorAll('.am-tekst li [lang="no"]').length, inni.map((e) => e.outerHTML.slice(0, 200)).concat(alle.filter((e) => e.closest('[lang]').getAttribute('lang') !== 'no').map((e) => e.outerHTML.slice(0, 150)))];
      }, navn);
      merket += r[0]; umerket.push(...r[1].map((x) => sti + ' ' + x));
    }
    sjekk('tjenestenavn på bokmål er merket som norsk overalt på engelsk', merket > 100 && !umerket.length, merket + ' ' + JSON.stringify(umerket.slice(0, 5)));
    await p.context().addCookies([{ name: 'sprak', value: 'nn', url: BASIS }]);
    const borte = await p.goto(BASIS + '/Finnes-ikke'); await p.waitForSelector('#innhold h1');
    sjekk('ukjent adresse: feilsiden vår med status 404', borte.status() === 404 && await lang() === 'nn' && /^Fann ikkje/.test(await p.locator('#innhold h1').innerText()));
    await p.context().addCookies([{ name: 'sprak', value: 'en', url: BASIS }]);
  }
  {
    // WCAG 3.1.2: ledeteksten er oversatt, og eksemplene på e-poster er merket som norske
    await p.goto('about:blank'); await p.goto(BASIS + '/#/tilbakemelding'); await p.waitForSelector('#r-epost');
    const felt = await p.locator('label[for="r-epost"]').innerText();
    await p.goto('about:blank'); await p.goto(BASIS + '/#/eposter'); await p.waitForSelector('#r-eposter pre', { state: 'attached' });
    const umerket = await p.evaluate(() => [...document.querySelectorAll('#r-eposter :is(summary, pre, p > span)')].filter((e) => e.closest('[lang]').lang !== 'no').length);
    sjekk('WCAG 3.1.2: «Email address» på engelsk, og e-posteksemplene er merket som norske', /^Email address/.test(felt) && !umerket, JSON.stringify([felt, umerket]));
    // Kontaktpunktene leses etter kolonnenavn, som er oversatt i svaret
    const kontakt = Object.entries(require('../data/tjenester-detaljer.json')).find(([x, d]) => JSON.stringify(d).includes('contactPoints') && /"kolonner":\["Kategori","E-post","Telefon","Kontaktside"\],"rader":\[\["[^"]*","[^"]+@/.test(JSON.stringify(d)));
    if (kontakt) {
      const { j } = await hent('tjeneste/' + kontakt[0], 'en');
      sjekk('kontaktpunktene har kolonnenavn på engelsk, som koden leser', JSON.stringify(j).includes('["Category","Email","Phone","Contact page"]'), kontakt[0]);
    }
    // WCAG 2.5.8: lenker under 24 px høye må ha 24 px mellom midtpunktene
    const tett = [];
    for (const l of ['en', 'nn', 'nb']) {
      await p.context().addCookies([{ name: 'sprak', value: l, url: BASIS }]);
      await p.goto(BASIS + '/endringer'); await p.waitForSelector('.tl li > div > .endr-under a');
      tett.push(...await p.evaluate((s) => [...document.querySelectorAll('.tl li > div > a')].flatMap((a) => {
        const [x, y] = [a, a.parentElement.querySelector('.endr-under a')].map((e) => e && e.getBoundingClientRect());
        if (!x || !y || !x.height || x.height >= 24 || y.height >= 24) return [];
        return y.top + y.height / 2 - x.top - x.height / 2 < 24 ? [s + ' ' + a.textContent] : [];
      }), l));
    }
    sjekk('WCAG 2.5.8: lenkene i Endringer står ikke for tett', !tett.length, tett.slice(0, 3).join(' | '));
    await p.context().addCookies([{ name: 'sprak', value: 'en', url: BASIS }]);
  }
  await p.goto(BASIS + '/'); await p.waitForSelector('.endr-dagen');
  const [paaEn, paaNn] = [await p.locator('.endr-dagen:not(.forside-tips)').allInnerTexts().then((t) => t.join(' ')), await dagene('nn')];
  sjekk('siste endringer på forsiden er oversatt, også «og» i oppramsinger', /services?/.test(paaEn) && !/ tjenester? | og /.test(paaEn) && /tenester?/.test(paaNn) && !/ tjenester? | and /.test(paaNn), [paaEn, paaNn].join(' | '));
  await dagene('en');
  sjekk('ingen JavaScript-feil', !jsfeil.length, jsfeil.join(' | '));

  // Eksport: stilnavnene i ODF og Word må finnes i fila
  await p.goto(BASIS + '/pakke/a-ordning');
  const stiler = await p.evaluate(async (rot) => {
    const R = await import(rot + '/assets/en/rapport.js');
    const m = { type: 'pakke', id: 'x', typeNavn: 'T', tittel: 'X', ingress: 'I', felt: [['a', 'b']], kilder: [], seksjoner: [{ tittel: 'S', tekst: 't', merknad: 'm', kolonner: ['k'], rader: [['r']] }, { tittel: 'S2' }] };
    const ut = {};
    for (const [n, f] of [['ods', R.tilOds], ['odt', R.tilOdt]]) {
      const t = new TextDecoder().decode(new Uint8Array(await new Blob([await f(m)]).arrayBuffer()));
      const def = new Set([...t.matchAll(/style:name="([^"]*)"/g)].map((x) => x[1]));
      ut[n] = [def.size, [...t.matchAll(/(?:table|text):style-name="([^"]*)"/g)].map((x) => x[1]).filter((x) => !def.has(x))];
    }
    return ut;
  }, BASIS);
  sjekk('ODS og ODT på engelsk bruker bare stiler som finnes', stiler.ods[0] > 2 && stiler.odt[0] > 5 && !stiler.ods[1].length && !stiler.odt[1].length, JSON.stringify(stiler));

  // Bunnteksten, og mobil
  await Promise.all([p.waitForEvent('load'), p.click('#bunn-data [data-sprak="nn"]')]);
  await p.waitForSelector('#sprak-velg');
  sjekk('nynorsk valgt i bunnteksten', await lang() === 'nn' && await p.locator('#bunn-data [data-sprak="nn"]').getAttribute('aria-pressed') === 'true');
  await p.setViewportSize({ width: 390, height: 844 });
  const midt = async (v) => { const r = await p.locator(v).boundingBox(); return r.y + r.height / 2; };
  {
    const plass = [];
    for (const u of ['/tjenester', '/#/roller', '/']) {
      await p.goto('about:blank'); await p.goto(BASIS + u); await p.waitForSelector('#innhold:not([aria-busy]) .h1');
      plass.push(await p.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(), g = r('#sprak-velg'), i = r('#innst-knapp'); return [Math.round(g.left), Math.round(i.left), Math.round(i.top), g.right <= i.left + 1 && Math.abs(g.top - i.top) <= 2].join(); }));
    }
    sjekk('mobil: språket står rett før innstillingene, på samme sted på alle sidene', new Set(plass).size === 1 && plass[0].endsWith('true'), plass.join(' | '));
    await p.goto(BASIS + '/sok?q=l%C3%B8nn'); await p.waitForSelector('.rad-under');
    sjekk('søket: målgruppen for pakkene er på nynorsk', await p.evaluate(() => { const l = [...document.querySelectorAll('.rad-under')].map((e) => e.textContent); return l.some((x) => x.endsWith(' · Verksemd')) && !l.some((x) => x.endsWith(' · Virksomhet')); }));
  }
  sjekk('mobil: velgeren står på linje med søkefeltet', await p.locator('.topp .sprak-velg').isVisible() && Math.abs(await midt('.topp-velg') - await midt('.sok-boks')) <= 2);
  await p.click('#innst-knapp');
  await Promise.all([p.waitForEvent('load'), p.click('.innst-sprak [data-sprak="nb"]')]);
  await p.waitForSelector('#sprak-velg', { state: 'attached' });
  sjekk('mobil: tilbake til bokmål i Innstillinger, uten informasjonskapsel', await lang() === 'nb' && !(await c.cookies()).some((x) => x.name === 'sprak'));

  // «Snu telefonen» på siden for en tjeneste: oppreist telefon får figuren av en telefon og teksten om det samme, liggende får selve figuren
  const t = await (await b.newContext({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })).newPage();
  const synlig = () => t.evaluate(() => ['.spor-snu', '.spor-smal', '.spor-figur > svg'].map((v) => document.querySelector(v).checkVisibility()).join());
  await t.goto(`${BASIS}/tjeneste/ske-arbeidsgiverkontroll`); await t.waitForSelector('.spor');
  const oppreist = await synlig();
  const snudd = [];
  for (const width of [667, 844]) { await t.setViewportSize({ width, height: 375 }); await t.waitForFunction(() => document.querySelector('.spor-figur > svg path')); snudd.push(await synlig()); }
  sjekk('mobil: «Snu telefonen» når den er oppreist, og figuren når den ligger', oppreist === 'true,true,false' && snudd.every((x) => x === 'false,false,true'), JSON.stringify([oppreist, snudd]));
  await b.close();
  console.log(`${ok} ok, ${feil.length} feil`);
  process.exit(feil.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
