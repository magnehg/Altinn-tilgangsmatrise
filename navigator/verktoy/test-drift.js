#!/usr/bin/env node
/* Sjekk av en utrullet tilganger.no (Apache eller nginx) utenfra, over HTTP(S). Kjøres etter hver utrulling
 * (README, driftssjekklista punkt 4 og 5), fra en maskin som når serveren:
 *
 *   node navigator/verktoy/test-drift.js <basis-URL> [valg]
 *     --ca <fil>            CA-sertifikat for et selvsignert testsertifikat (ellers brukes systemets rotsertifikater)
 *     --bilder <mappe>      skjermbilder av sidene i røyktesten
 *     --uten-nettleser      bare HTTP-sjekkene (uten Playwright)
 *     --smtp-mappe <mappe>  mappa til SMTP-tjeneren for test (verktoy/test-smtp.php tjener): be om en innloggingslenke
 *                           til en adresse på .invalid (et reservert domene som aldri får e-post), logg inn med lenken
 *                           fra e-posten, og slett arbeidsområdet og kontoen etterpå. Uten valget sendes ingen e-post,
 *                           og testen sjekker bare at innloggingsskjemaet vises.
 *     --oppdater            kjør en henting med oppdateringssiden (nøkkelen i miljøvariabelen OPPDATER_NOKKEL; starter
 *                           en full henting fra Altinn med tving=1 og venter til den er ferdig, inntil 15 minutter)
 *
 * Sjekker: sikkerhetshodene (CSP lik den i navigator/.htaccess og med hashen av det innebygde skriptet i siden som
 * serveres, HSTS på HTTPS, nosniff, X-Frame-Options, Referrer-Policy, Permissions-Policy, Cross-Origin-Opener-Policy,
 * hvert hode bare én gang, ingen versjon i Server-hodet), at http:// sender videre til https://, at verktoy/, data/
 * (også versjonsmappene, .aktiv og .cache), konfig/, lagring/, skjulte filer, eksempelfiler, dokumentasjon og andre
 * PHP-filer enn api/index.php ikke kan hentes (403 eller 404, også med kodede og doble skråstreker og ../), at
 * oppdateringssiden avviser manglende og feil nøkkel, at webhooken (/api/github) avviser GET og kall uten signatur og
 * statussiden for utrullingen (/api/utrulling) manglende og feil nøkkel (med OPPDATER_NOKKEL i miljøet også at
 * utrullingen er i orden og at serveren kjører utgaven som ble rullet ut), og en røyktest i Chromium: forsiden, et fullmaktsområde, en pakke,
 * en tjeneste, Datakart i begge visningene og Egne roller (innlogging), uten konsollfeil og uten brudd på CSP.
 * Avslutter med kode 0 når alt er grønt, ellers 1.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const https = require('https');

const arg = process.argv.slice(2);
const valg = (navn) => { const i = arg.indexOf(navn); return i >= 0 ? arg[i + 1] : null; };
const BASIS = (arg[0] || '').replace(/\/$/, '');
if (!/^https?:\/\//.test(BASIS)) { console.error('Bruk: node test-drift.js <basis-URL> [--ca fil] [--bilder mappe] [--smtp-mappe mappe] [--oppdater] [--uten-nettleser]'); process.exit(2); }
const CA = valg('--ca') ? fs.readFileSync(valg('--ca')) : undefined;
const BILDER = valg('--bilder');
const SMTP = valg('--smtp-mappe');
const NAV = path.join(__dirname, '..');
if (BILDER) fs.mkdirSync(BILDER, { recursive: true });

let ok = 0;
const feil = [];
const sjekk = (navn, betingelse, detalj = '') => {
  if (betingelse) { ok++; console.log('  ok   ' + navn); } else { feil.push(navn); console.log('  FEIL ' + navn + (detalj ? ' – ' + String(detalj).slice(0, 400) : '')); }
};

/** Én forespørsel med stien nøyaktig som gitt (ikke normalisert, så ../ og %2F når serveren). */
function hent(sti, { metode = 'GET', hoder = {}, basis = BASIS } = {}) {
  const u = new URL(basis);
  const mod = u.protocol === 'https:' ? https : http;
  return new Promise((ok, feil) => {
    const t0 = Date.now();
    const r = mod.request({ host: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), method: metode, path: (u.pathname.replace(/\/$/, '') + sti) || '/',
      headers: { 'User-Agent': 'navigator-test-drift', ...hoder }, ca: CA, servername: u.hostname, agent: false, timeout: 30000 }, (res) => {
      const biter = [];
      res.on('data', (b) => biter.push(b));
      res.on('end', () => {
        const kropp = Buffer.concat(biter).toString('utf8');
        const antall = {};
        for (let i = 0; i < res.rawHeaders.length; i += 2) { const n = res.rawHeaders[i].toLowerCase(); antall[n] = (antall[n] || 0) + 1; }
        let json = null; try { json = JSON.parse(kropp); } catch { /* ikke JSON */ }
        ok({ status: res.statusCode, hoder: res.headers, antall, kropp, json, ms: Date.now() - t0 });
      });
    });
    r.on('timeout', () => r.destroy(new Error('tidsavbrudd')));
    r.on('error', feil);
    r.end();
  });
}

/** CSP slik den står i navigator/.htaccess (fasit for alle oppsettene). */
function cspFraHtaccess() {
  const m = /Header always set Content-Security-Policy "([^"]+)"/.exec(fs.readFileSync(path.join(NAV, '.htaccess'), 'utf8'));
  return m ? m[1] : '';
}

(async () => {
  console.log('tilganger.no i drift: ' + BASIS);
  const https_ = BASIS.startsWith('https:');

  // ---------- sikkerhetshoder ----------
  console.log('sikkerhetshoder');
  const forside = await hent('/');
  sjekk('forsiden: 200 og HTML', forside.status === 200 && /text\/html/.test(forside.hoder['content-type'] || ''), forside.status);
  const csp = forside.hoder['content-security-policy'] || '';
  sjekk('CSP er lik den i navigator/.htaccess', csp === cspFraHtaccess(), csp);
  const skript = [...forside.kropp.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => "'sha256-" + crypto.createHash('sha256').update(m[1], 'utf8').digest('base64') + "'");
  sjekk('CSP tillater det innebygde skriptet i siden (hashen stemmer)', skript.length > 0 && skript.every((h) => csp.includes(h)), skript.join(' '));
  sjekk("CSP: ingen 'unsafe-inline' eller 'unsafe-eval' for skript", !/script-src[^;]*'unsafe-(inline|eval)'/.test(csp));
  sjekk("CSP: frame-ancestors 'none', object-src 'none', base-uri 'self'", /frame-ancestors 'none'/.test(csp) && /object-src 'none'/.test(csp) && /base-uri 'self'/.test(csp));
  const meta = await hent('/api/meta');
  const sperret = await hent('/data/meta.json');
  for (const [navn, r] of [['forsiden', forside], ['/api/meta', meta], ['en sperret adresse', sperret]]) {
    const h = r.hoder;
    if (https_) sjekk(`${navn}: HSTS i minst ett år`, Number((/max-age=(\d+)/.exec(h['strict-transport-security'] || '') || [])[1]) >= 31536000, h['strict-transport-security']);
    sjekk(`${navn}: X-Content-Type-Options: nosniff`, h['x-content-type-options'] === 'nosniff', h['x-content-type-options']);
    sjekk(`${navn}: X-Frame-Options: DENY`, h['x-frame-options'] === 'DENY', h['x-frame-options']);
    sjekk(`${navn}: Content-Security-Policy`, (h['content-security-policy'] || '') === cspFraHtaccess());
    const doble = Object.entries(r.antall).filter(([k, n]) => n > 1 && k !== 'set-cookie').map(([k]) => k);
    sjekk(`${navn}: hvert hode står bare én gang`, doble.length === 0, doble.join(', '));
    sjekk(`${navn}: Server-hodet har ikke versjonen`, !/\d/.test(h.server || ''), h.server);
  }
  sjekk('forsiden: Referrer-Policy: same-origin', forside.hoder['referrer-policy'] === 'same-origin', forside.hoder['referrer-policy']);
  sjekk('forsiden: Permissions-Policy', /camera=\(\)/.test(forside.hoder['permissions-policy'] || ''), forside.hoder['permissions-policy']);
  sjekk('forsiden: Cross-Origin-Opener-Policy: same-origin', forside.hoder['cross-origin-opener-policy'] === 'same-origin');
  if (https_) {
    const u = new URL(BASIS);
    try {
      const r = await hent('/api/meta?x=1', { basis: 'http://' + u.hostname + u.pathname });
      sjekk('http:// sender videre til https:// (301) med samme sti', r.status === 301 && r.hoder.location === BASIS + '/api/meta?x=1', r.status + ' ' + r.hoder.location);
      sjekk('http:// gir ikke innholdet', !r.kropp.includes('"generert"'));
    } catch (e) { sjekk('http:// svarer (og sender videre til https://)', false, e.message); }
  }

  // ---------- sperrer ----------
  console.log('sperrer (skal gi 403 eller 404 uten innhold)');
  const sperrer = ['/verktoy/', '/verktoy/test-api.php', '/verktoy/bygg-data.php', '/verktoy/test-smtp.php',
    '/verktoy/bygg-data-lib.php', '/verktoy/.htaccess', '/data/', '/data/meta.json', '/data/tjenester-detaljer.json', '/data/.aktiv',
    '/data/.cache/', '/data/.bygg.laas', '/konfig/', '/konfig/roller.php', '/konfig/roller.php.eksempel', '/lagring/', '/lagring/.hemmelighet',
    '/lagring/epost.logg', '/api/oppdater.php', '/api/roller.php', '/api/.htaccess', '/.htaccess', '/.gitignore', '/.git/config',
    '/apache-vhost.conf.eksempel', '/nginx.conf.eksempel', '/INSTALL.md', '/router.php', '/testutgave/patcher.py',
    '//data/meta.json', '/./data/meta.json', '/%64ata/meta.json', '/data%2Fmeta.json', '/DATA/meta.json', '/api/../data/meta.json',
    '/api/%2e%2e/data/meta.json', '/assets/../konfig/roller.php', '/verktoy%2Ftest-api.php', '/data/meta.json%00', '/konfig/roller.php~',
    '/oppdatering-status.json', '/logg/oppdatering.logg', '/api/github.php', '/api/utrulling.php', '/konfig/utrulling.php',
    '/konfig/utrulling.php.eksempel', '/verktoy/utrull.php', '/verktoy/utrulling-felles.php', '/verktoy/test-utrulling.php',
    '/verktoy/utrulling/navigatoren-utrulling.service.eksempel', '/.utgave.json', '/ko/', '/status.json'];
  // Versjonsmappa som data/.aktiv peker på, kan ikke gjettes utenfra; prøv en som ligner.
  sperrer.push('/data/.v-20261225T000000Z-abcdef/meta.json');
  for (const sti of sperrer) {
    let r;
    try { r = await hent(sti); } catch (e) { sjekk(`${sti} kan ikke hentes`, false, e.message); continue; }
    const lekker = /"generert"|<\?php|'nokkel'|'hemmelighet'|"tjenester"\s*:|DATANAVIGATOR_API|"utgave"\s*:|\[remote/.test(r.kropp);
    sjekk(`${sti}: ${r.status}`, (r.status === 403 || r.status === 404 || (r.status === 400 && sti.includes('%00'))) && !lekker, r.status + ' ' + r.kropp.slice(0, 120));
  }
  for (const [sti, type] of [['/', 'text/html'], ['/assets/app.js', 'javascript'], ['/assets/app.css', 'text/css'], ['/assets/favicon.svg', 'image/svg+xml'], ['/api/meta', 'application/json']]) {
    const r = await hent(sti);
    sjekk(`${sti} kan hentes (200, ${type})`, r.status === 200 && (r.hoder['content-type'] || '').includes(type), r.status + ' ' + r.hoder['content-type']);
  }

  // ---------- API ----------
  console.log('API');
  sjekk('/api/meta gir dataene', meta.status === 200 && !!(meta.json && meta.json.generert), meta.status);
  const konto = await hent('/api/konto');
  sjekk('/api/konto uten innlogging: 401 som JSON (Egne roller er satt opp; 503 betyr feil i konfig)', konto.status === 401 && konto.json && konto.json.kode === 'ikke-innlogget', konto.status + ' ' + konto.kropp.slice(0, 300));
  sjekk('/api/konto: Cache-Control: no-store', /no-store/.test(konto.hoder['cache-control'] || ''));
  for (const [hva, sti, hoder] of [['uten nøkkel', '/api/oppdater', {}], ['feil nøkkel i hodet', '/api/oppdater', { 'X-Oppdater-Nokkel': 'feil-' + 'x'.repeat(60) }],
    ['feil nøkkel i adressen', '/api/oppdater?nokkel=feil', {}], ['feil Bearer-nøkkel', '/api/oppdater?status=1', { Authorization: 'Bearer feil' }]]) {
    const r = await hent(sti, { hoder });
    sjekk(`oppdateringssiden ${hva}: 403 {"feil":"Ingen tilgang."}`, r.status === 403 && r.json && r.json.feil === 'Ingen tilgang.', r.status + ' ' + r.kropp.slice(0, 200));
  }

  // Automatisk oppdatering fra GitHub: webhooken tar bare signerte POST, og statussiden krever nøkkel.
  const ghGet = await hent('/api/github');
  sjekk('/api/github med GET: 405', ghGet.status === 405 && ghGet.json && !!ghGet.json.feil, ghGet.status + ' ' + ghGet.kropp.slice(0, 200));
  const ghPost = await hent('/api/github', { metode: 'POST', hoder: { 'Content-Type': 'application/json', 'X-GitHub-Event': 'push', 'X-GitHub-Delivery': 'test-drift' } });
  sjekk('/api/github uten signatur: 401 (eller 503 når automatisk oppdatering ikke er satt opp)', (ghPost.status === 401 || ghPost.status === 503) && ghPost.json && !!ghPost.json.feil,
    ghPost.status + ' ' + ghPost.kropp.slice(0, 200));
  for (const [hva, hoder] of [['uten nøkkel', {}], ['feil nøkkel', { 'X-Oppdater-Nokkel': 'feil-' + 'x'.repeat(60) }]]) {
    const r = await hent('/api/utrulling', { hoder });
    sjekk(`/api/utrulling ${hva}: 403`, r.status === 403 && r.json && r.json.feil === 'Ingen tilgang.', r.status + ' ' + r.kropp.slice(0, 200));
  }
  if (process.env.OPPDATER_NOKKEL) {
    const r = await hent('/api/utrulling', { hoder: { 'X-Oppdater-Nokkel': process.env.OPPDATER_NOKKEL } });
    if (r.status === 404) console.log('  info automatisk oppdatering fra GitHub er ikke satt opp (/api/utrulling: 404)');
    else sjekk('/api/utrulling med nøkkel: 200, iOrden og kjørende utgave lik gjeldende', r.status === 200 && r.json && r.json.iOrden === true
      && r.json.kjorende && r.json.gjeldende && r.json.kjorende.sha === r.json.gjeldende.sha, r.status + ' ' + r.kropp.slice(0, 400));
  }

  // ---------- oppdatering med riktig nøkkel ----------
  if (arg.includes('--oppdater')) {
    console.log('oppdatering (ekstern ping med nøkkel)');
    const N = process.env.OPPDATER_NOKKEL || '';
    sjekk('OPPDATER_NOKKEL er satt', N.length >= 32);
    const foer = meta.json && meta.json.generert;
    const s0 = await hent('/api/oppdater?status=1', { hoder: { Authorization: 'Bearer ' + N } });
    sjekk('status med Bearer-nøkkel: 200', s0.status === 200 && s0.json && 'lyktes' in s0.json, s0.status + ' ' + s0.kropp.slice(0, 200));
    const start = await hent('/api/oppdater?tving=1', { metode: 'POST', hoder: { 'X-Oppdater-Nokkel': N } });
    sjekk('tving=1 med nøkkel i hodet: 202 «startet»', start.status === 202 && start.json && start.json.status === 'startet', start.status + ' ' + start.kropp);
    sjekk('svaret kommer på under ett sekund (hentingen fortsetter i bakgrunnen)', start.ms < 1000, start.ms + ' ms');
    const igjen = await hent('/api/oppdater', { hoder: { 'X-Oppdater-Nokkel': N } });
    sjekk('nytt kall mens hentingen går: «kjører allerede»', igjen.status === 200 && igjen.json && igjen.json.status === 'kjører allerede', igjen.kropp);
    let s = null;
    for (let i = 0; i < 900; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      s = (await hent('/api/oppdater?status=1', { hoder: { 'X-Oppdater-Nokkel': N } })).json;
      if (s && s.kjorer === false) break;
    }
    sjekk('hentingen er ferdig og lyktes', s && s.kjorer === false && s.lyktes === true, JSON.stringify(s));
    const etter = (await hent('/api/meta')).json;
    sjekk('API-et gir de nye dataene (meta.generert er endret)', etter && etter.generert && etter.generert !== foer, foer + ' → ' + (etter && etter.generert));
    const ikke = await hent('/api/oppdater', { hoder: { 'X-Oppdater-Nokkel': N } });
    sjekk('vanlig kall rett etter: «ikke nødvendig ennå» med nesteTidligst', ikke.status === 200 && ikke.json && ikke.json.status === 'ikke nødvendig ennå' && !!ikke.json.nesteTidligst, ikke.kropp);
  }

  // ---------- røyktest i nettleseren ----------
  if (!arg.includes('--uten-nettleser')) {
    console.log('røyktest i Chromium');
    const { chromium } = require('playwright');
    const nettleser = await chromium.launch();
    const kontekst = await nettleser.newContext({ viewport: { width: 1400, height: 1000 }, ignoreHTTPSErrors: !!CA });
    // Brudd på CSP samles i siden (hendelsen securitypolicyviolation), i tillegg til konsollen.
    await kontekst.addInitScript(() => {
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
    });
    const side = await kontekst.newPage();
    const konsoll = [];
    side.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of 401/.test(m.text())) konsoll.push(m.text()); });
    side.on('pageerror', (e) => konsoll.push('pageerror: ' + e.message));
    const omr = (await hent('/api/omrader')).json || [];
    const o = omr.find((x) => (x.pakker || []).length) || omr[0] || {};
    const pk = ((o.pakker || [])[0] || {}).id;
    const pakke = pk ? (await hent('/api/pakke/' + encodeURIComponent(pk))).json : null;
    const tj = pakke && (pakke.tilganger || [])[0] ? pakke.tilganger[0].tjeneste.id : null;
    const ruter = [
      ['forsiden', '/#/', '#innhold .h1', /./],
      ['fullmaktsområde', '/#/omrade/' + o.id, '#innhold .h1', new RegExp(String(o.navn || '').slice(0, 12))],
      ['tilgangspakke', '/#/pakke/' + pk, '#innhold .h1', /./],
      ['tjeneste', '/#/tjeneste/' + tj, '#innhold .h1', /./],
      ['Datakart: klyngeoversikt', '/#/datakart', '#ov-rot .ov-graf .kart-g-boks', /./],
      ['Datakart: Hvem eier hva', '/#/datakart?visning=eiere', '#ov-rot .ov-rutenett', /./],
      ['Egne roller', '/#/roller', '#r-til-logg-inn', /./],
    ];
    for (const [navn, sti, vent, tekst] of ruter) {
      const forFeil = konsoll.length;
      await side.goto(BASIS + sti);
      let funnet = true;
      try { await side.waitForSelector(vent, { timeout: 20000 }); } catch { funnet = false; }
      const t = funnet ? await side.textContent(vent).catch(() => '') : '';
      sjekk(`${navn}: vises (${vent})`, funnet && (vent.startsWith('#r-') || tekst.test(t || '')), t);
      sjekk(`${navn}: bunnteksten står`, /privat initiativ fra Magne Haagen Grøtting/.test(await side.textContent('body')));
      if (BILDER) { await side.waitForTimeout(600); /* innfadingen er ferdig */ await side.screenshot({ path: path.join(BILDER, 'drift-' + navn.replace(/[^a-zæøå]+/gi, '-').toLowerCase() + '.png') }); }
      sjekk(`${navn}: ingen konsollfeil`, konsoll.length === forFeil, konsoll.slice(forFeil).join(' | '));
    }
    // Egne roller: uten SMTP-tjeneren for test sendes ingen e-post (en ekte e-post ville gått ut med drift-SMTP-en).
    // Med den: be om lenke til en adresse på .invalid, logg inn med lenken fra e-posten, og rydd opp etterpå.
    await side.click('#r-til-logg-inn');
    let skjema = true;
    try { await side.waitForSelector('#r-epost', { timeout: 20000 }); } catch { skjema = false; }
    sjekk('Egne roller: «Logg inn med e-post» viser skjemaet', skjema);
    if (!SMTP) console.log('  (uten --smtp-mappe: sender ingen innloggingslenke, så det lages ingen konto)');
    if (SMTP) {
      const adr = 'drift-' + Date.now() + '@navigator-test.invalid';
      const postFoer = fs.existsSync(path.join(SMTP, 'post.jsonl')) ? fs.readFileSync(path.join(SMTP, 'post.jsonl'), 'utf8').length : 0;
      await side.fill('#r-epost', adr);
      await side.click('#r-send-lenke');
      let sendt = true;
      try { await side.waitForSelector('#r-sendt', { timeout: 30000 }); } catch { sendt = false; }
      sjekk('Egne roller: «Send lenke» gir bekreftelsen (e-posten er sendt)', sendt, sendt ? '' : await side.textContent('#innhold'));
      const ny = sendt ? fs.readFileSync(path.join(SMTP, 'post.jsonl'), 'utf8').slice(postFoer).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
      const e = ny.find((x) => x.til.includes(adr));
      const tekst = e ? e.data.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => '%' + h) : '';
      const m = /https:\/\/[^\s]+#\/roller\/inn\/([A-Za-z0-9_-]{43})/.exec(tekst);
      sjekk('Egne roller: e-posten med lenken kom fram, over TLS', !!m && e.tls === true, e ? e.data.slice(0, 200) : 'ingen e-post');
      if (m) {
        sjekk('Egne roller: lenken i e-posten peker til denne serveren', m[0].startsWith(BASIS + '/#/roller/inn/'), m[0]);
        await side.goto(BASIS + '/#/roller/inn/' + m[1]);
        let inne = true;
        try {
          await side.waitForSelector('#r-velg', { timeout: 20000 });
          await side.fill('#r-nytt-passord', 'fire blå hester løper');
          await side.click('#r-velg button[type=submit]');
          await side.waitForFunction(() => /^#\/roller\/[0-9a-f]{20}$/.test(location.hash), null, { timeout: 20000 });
        } catch { inne = false; }
        sjekk('Egne roller: lenken og et valgt passord logger inn og åpner arbeidsområdet', inne, await side.evaluate(() => location.hash));
        await side.waitForTimeout(500);
        if (BILDER) await side.screenshot({ path: path.join(BILDER, 'drift-egne-roller-innlogget.png') });
        // Rydd opp: slett det tomme arbeidsområdet testen fikk (da slettes også kontoen, som ikke har flere arbeidsområder),
        // og for sikkerhets skyld kontoen, så ingenting blir liggende.
        const rydd = await side.evaluate(async () => {
          const hoder = { 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel') || '', 'Content-Type': 'application/json' };
          const k = await fetch('api/konto', { headers: hoder });
          const konto = await k.json().catch(() => ({}));
          const ut = { konto: k.status, slettet: [] };
          for (const w of konto.arbeidsomrader || []) {
            const r = await fetch('api/arbeidsomrade/' + w.id, { method: 'DELETE', headers: hoder, body: JSON.stringify({ bekreft: w.navn }) });
            ut.slettet.push(r.status);
          }
          ut.kontoSlettet = (await fetch('api/konto', { method: 'DELETE', headers: hoder, body: '{}' })).status;
          ut.etter = (await fetch('api/konto', { headers: hoder })).status;
          return ut;
        });
        sjekk('Egne roller: /api/konto med nøkkelen gir 200', rydd.konto === 200, JSON.stringify(rydd));
        sjekk('Egne roller: arbeidsområdet og kontoen fra testen er slettet igjen', rydd.slettet.length === 1 && rydd.slettet.every((x) => x === 200)
          && [200, 401].includes(rydd.kontoSlettet) && rydd.etter === 401, JSON.stringify(rydd)); // kontoen uten arbeidsområder slettes alt med arbeidsområdet
      }
    }
    const csp = await side.evaluate(() => window.__csp);
    sjekk('ingen brudd på CSP i røyktesten', csp.length === 0, csp.join(' | '));
    sjekk('ingen konsollfeil i røyktesten', konsoll.length === 0, konsoll.join(' | '));
    await nettleser.close();
  }

  console.log(`\n${ok} ok, ${feil.length} feil`);
  process.exit(feil.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
