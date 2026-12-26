#!/usr/bin/env node
/* Test av installasjonsveiledningen (docs/installasjon/index.html), uten nett.
 *
 *   node navigator/verktoy/test-installasjonsside.js [--bilder <mappe>]
 *
 * Sjekker:
 *   – ingen konsollfeil eller skriptfeil
 *   – at kommandoene på siden stemmer med installer-server.sh og INSTALL.md: hver kommandolinje finnes der (eller er
 *     en av de få linjene som bare står på siden), hvert valg etter «installer-server.sh» finnes i skriptets valgliste,
 *     hvert annet --valg finnes i skriptet, INSTALL.md eller README.md, og hver absolutt sti finnes i skriptet eller INSTALL.md
 *   – at domenefeltet og grenvalget oppdaterer kommandoene (og at et ugyldig domene gir feilmelding)
 *   – at Kopier legger teksten på utklippstavla og gir en melding i aria-live-feltet
 *   – at avkrysningene huskes etter omlasting, og at «Nullstill» fjerner dem
 *   – tilgjengelighet (navigator/verktoy/tilgjengelighet.js; med axe-core når AXE_CORE peker på axe.min.js) i lyst og mørkt tema
 *   – ingen vannrett rulling på 360 px, og at mørkt tema (prefers-color-scheme og data-theme) gir mørk bakgrunn
 * Med --bilder tas skjermbilder på 1440 og 390 px i lyst og mørkt tema.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');
const { tilgjengelighet, axeKilde, beskrivBrudd } = require('./tilgjengelighet');

const ROT = path.join(__dirname, '..');
const SIDE = path.join(ROT, '..', 'docs', 'installasjon', 'index.html');
const SKRIPT = fs.readFileSync(path.join(__dirname, 'installer-server.sh'), 'utf8');
const INSTALL = fs.readFileSync(path.join(ROT, 'INSTALL.md'), 'utf8');
const README = fs.readFileSync(path.join(ROT, '..', 'README.md'), 'utf8');
const ai = process.argv.indexOf('--bilder');
const BILDER = ai > 0 ? process.argv[ai + 1] : null;
const STD = 'navigator.eksempel.no';

let feil = 0;
const ok = (b, tekst, detalj) => { console.log(`${b ? '✔' : '✘'} ${tekst}${!b && detalj ? `\n    ${detalj}` : ''}`); if (!b) feil++; };

// Skriptets valg (fra while/case-løkka) og linjene slik skriptet skriver dem, med eksempeldomenet.
const VALG = new Set();
for (const m of SKRIPT.matchAll(/^\s*(--[a-z-]+(?:\|[-a-z|\\\s]+)?)\)/gm)) for (const v of m[1].split(/[|\\\s]+/)) if (v.startsWith('--')) VALG.add(v);
for (const m of SKRIPT.matchAll(/^\s+(--[a-z-]+)\) [A-Z_]+=\$2/gm)) VALG.add(m[1]);
const skriptTekst = SKRIPT.replace(/\$DOMENE/g, STD).replace(/\\\$HOME/g, '$HOME').replace(/\$LAGRING/g, '/var/lib/datanavigator')
  .replace(/\$TILSTAND/g, '/var/lib/navigator-utrulling').replace(/\$SAMMENDRAG/g, '/root/navigatoren-oppsett.txt')
  .replace(/\$ROT/g, '/var/www/navigator').replace(/\$SIKKERHETSKOPI/g, '/var/backups/navigatoren').replace(/\\\\n/g, '\\n').replace(/\\\$n/g, '$n');
const kilder = [INSTALL, skriptTekst].map((t) => t.split('\n').map((l) => l.replace(/\s+#.*$/, '').trim()));
// En linje må stå likt, stå til slutt etter et mellomrom (f.eks. etter en ledetekst), eller være lang nok til at et
// delstrengtreff ikke er tilfeldig (minst 30 tegn).
const finnesLinje = (l) => kilder.some((k) => k.some((x) => x === l || x.endsWith(' ' + l) || (l.length >= 30 && x.includes(l))));
// Linjer som bare står på siden, og hvorfor de er riktige.
const BARE_PA_SIDEN = [
  /^ssh -t brukeren-din@navigator\.eksempel\.no$/,            // INSTALL: «Kjør det i en terminal (over SSH: ssh -t)»
  /^sudo bash installer-server\.sh --domene navigator\.eksempel\.no( --gren [a-z/-]+)?$/, // valgene sjekkes under
  /^sudo bash installer-server\.sh --smtp-vert smtp\.eksempel\.no --smtp-port 587 --smtp-kryptering tls --smtp-bruker brukernavn$/,
  /^cd ~\/navigatoren-installasjon$/,
  /^curl -s https:\/\/navigator\.eksempel\.no\/api\/konto$/,     // INSTALL 5: «curl -s https://…/api/konto skal gi 401»
];

function serv() {
  return new Promise((r) => {
    const s = http.createServer((req, res) => {
      if (req.url === '/' || req.url.startsWith('/?')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(fs.readFileSync(SIDE)); return; }
      res.writeHead(404); res.end();
    });
    s.listen(0, '127.0.0.1', () => r(s));
  });
}

(async () => {
  const server = await serv();
  const url = `http://127.0.0.1:${server.address().port}/`;
  const nettleser = await chromium.launch();
  const kontekst = await nettleser.newContext({ viewport: { width: 1440, height: 1000 } });
  await kontekst.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url.replace(/\/$/, '') });
  const side = await kontekst.newPage();
  const konsoll = [];
  side.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') konsoll.push(m.text()); });
  side.on('pageerror', (e) => konsoll.push('pageerror: ' + e.message));
  side.on('request', (r) => { if (!r.url().startsWith(url)) konsoll.push('ekstern forespørsel: ' + r.url()); });
  await side.goto(url);
  await side.evaluate(() => localStorage.clear());
  await side.reload();

  // ---------- kommandoene mot skriptet og INSTALL.md ----------
  const blokker = await side.$$eval('.kodeblokk pre', (p) => p.map((e) => e.textContent));
  ok(blokker.length >= 10, `Siden har ${blokker.length} kodeblokker med Kopier`);
  const linjer = blokker.flatMap((b) => b.split('\n')).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const mangler = linjer.filter((l) => !finnesLinje(l) && !BARE_PA_SIDEN.some((r) => r.test(l)) && !/^curl -fsSLO https:\/\/raw\.githubusercontent\.com\//.test(l));
  ok(mangler.length === 0, `Hver kommandolinje (${linjer.length}) står i INSTALL.md eller installer-server.sh`, mangler.join('\n    '));
  const nedlasting = linjer.find((l) => l.startsWith('curl -fsSLO'));
  ok(nedlasting === 'curl -fsSLO https://raw.githubusercontent.com/magnehg/Altinn-tilgangsmatrise/main/navigator/verktoy/installer-server.sh' && INSTALL.includes(nedlasting),
    'Nedlastingen er den samme som i INSTALL.md (med main)', nedlasting);

  const heleTeksten = await side.evaluate(() => document.body.innerText);
  const skriptValg = [...heleTeksten.matchAll(/installer-server\.sh((?: --[a-z-]+(?: (?!--)\S+)?)+)/g)].flatMap((m) => m[1].match(/--[a-z-]+/g));
  const ukjente = skriptValg.filter((v) => !VALG.has(v));
  ok(VALG.size >= 15 && skriptValg.length >= 5 && ukjente.length === 0, `Valgene etter installer-server.sh (${[...new Set(skriptValg)].join(' ')}) finnes i skriptets valgliste`, ukjente.join(' '));
  const andreValg = [...new Set([...heleTeksten.matchAll(/(?<![\w-])--[a-z][a-z-]+/g)].map((m) => m[0]))];
  const ukjenteAndre = andreValg.filter((v) => !SKRIPT.includes(v) && !INSTALL.includes(v) && !README.includes(v));
  ok(ukjenteAndre.length === 0, `Alle --valg på siden (${andreValg.length}) finnes i skriptet, INSTALL.md eller README.md`, ukjenteAndre.join(' '));
  const stier = [...new Set([...heleTeksten.matchAll(/(?<![\w.~])\/(?:var|etc|root|home|usr)\/[A-Za-z0-9._/-]*[A-Za-z0-9_]/g)].map((m) => m[0]))];
  const ukjenteStier = stier.map((s) => s.replace('/' + STD, '/$DOMENE')).filter((s) => !SKRIPT.includes(s.replace('/$DOMENE', '')) && !INSTALL.includes(s.replace('/$DOMENE', '')) && !skriptTekst.includes(s));
  ok(ukjenteStier.length === 0, `Alle absolutte stier på siden (${stier.length}) finnes i skriptet eller INSTALL.md`, ukjenteStier.join(' '));
  for (const s of ['/root/navigatoren-oppsett.txt', '/var/www/navigator', '/var/log/navigatoren-installasjon.log', '/etc/cron.d/navigatoren-utrulling', '/etc/sudoers.d/navigatoren-utrulling', '/var/backups/navigatoren']) {
    ok(heleTeksten.includes(s) && SKRIPT.includes(s), `Stien ${s} står både på siden og i skriptet`);
  }
  // Spørsmålene på siden står slik skriptet stiller dem.
  for (const q of ['Har du allerede et sertifikat for', "E-post til Let's Encrypt (varsler om sertifikatet)", 'Sette opp SMTP nå (e-post med innloggingslenker; kan fylles inn senere)?',
    'Avsenderadresse på e-postene', 'Grenen serveren følger', 'GitHub-repoet (eier/navn)', 'E-post fra cron når utrulleren har noe å si', 'Trykk Enter når nøkkelen er lagt inn i GitHub',
    'Pingen fra GitHub kom fram og ble godtatt (200)', 'Hemmelighetene og innstillingene står i', 'Fant ingen terminal å spørre i', 'En annen tjener enn Apache lytter allerede på port 443']) {
    ok(heleTeksten.includes(q) && SKRIPT.includes(q), `Teksten «${q}» står på siden og i skriptet`);
  }
  // Stegene står i samme rekkefølge som i skriptet.
  const stegSkript = [...SKRIPT.matchAll(/^steg "(\d+)\. ([^"$]+)/gm)].map((m) => +m[1]);
  const stegSide = await side.$$eval('#installasjon h3 .nr', (n) => n.map((e) => e.textContent.replace('.', '')).filter((x) => /^\d+$/.test(x)).map(Number));
  ok(JSON.stringify(stegSkript) === JSON.stringify(stegSide), `Stegene 1–${stegSide.length} på siden følger skriptet`, `${stegSkript} / ${stegSide}`);

  // Visning og sletting av hemmelighetsfila står i hver sin blokk, så shred ikke kopieres sammen med cat.
  ok(!blokker.some((b) => b.includes('navigatoren-oppsett.txt') && b.includes('cat ') && b.includes('shred')), 'cat og shred av /root/navigatoren-oppsett.txt står i hver sin kodeblokk');
  const kopiNavn = await side.$$eval('.kopier', (k) => k.map((e) => e.getAttribute('aria-label') || ''));
  ok(kopiNavn.every((n) => n.startsWith('Kopier: ')) && new Set(kopiNavn).size === kopiNavn.length, 'Hver Kopier-knapp har et eget navn som begynner med «Kopier»', kopiNavn.filter((n, i) => !n.startsWith('Kopier: ') || kopiNavn.indexOf(n) !== i).join(' | '));
  ok(await side.$eval('#utenjs', (e) => getComputedStyle(e).display === 'none'), 'Merknaden om at skriptet ikke kjører, er skjult når skriptet kjører');

  // ---------- domenefeltet og grenen ----------
  await side.fill('#domene', 'https://Navigator.Kommune.Test/sti');
  const etter = await side.$$eval('[data-v=d]', (e) => [...new Set(e.map((x) => x.textContent))]);
  ok(etter.length === 1 && etter[0] === 'navigator.kommune.test', 'Domenefeltet fyller inn (og rydder) domenet i alle kommandoene', etter.join(','));
  const kjor = await side.$eval('#s-d pre', (e) => e.textContent);
  ok(kjor === 'sudo bash installer-server.sh --domene navigator.kommune.test', 'Startkommandoen får domenet', kjor);
  await side.fill('#domene', 'ikke gyldig');
  ok(await side.$eval('#domene-feil', (e) => !e.hidden) && (await side.getAttribute('#domene', 'aria-invalid')) === 'true', 'Ugyldig domene gir feilmelding og aria-invalid');
  ok((await side.$eval('#s-d pre', (e) => e.textContent)).includes(STD), 'Ugyldig domene gir eksempeldomenet i kommandoene');
  await side.fill('#domene', 'navigator.kommune.test');
  await side.check('#gren-annen');
  const kjor2 = await side.$eval('#s-d pre', (e) => e.textContent);
  const ned2 = await side.$eval('#s-c pre', (e) => e.textContent);
  ok(kjor2.endsWith(' --gren claude/altinn-oversikt') && VALG.has('--gren'), 'Grenvalget gir --gren i startkommandoen', kjor2);
  ok(ned2.includes('/Altinn-tilgangsmatrise/claude/altinn-oversikt/navigator/verktoy/installer-server.sh'), 'Grenvalget gir nedlasting fra grenen');

  // ---------- kopiering ----------
  await side.click('#s-d .kopier');
  await side.waitForFunction(() => document.querySelector('#melding').textContent.startsWith('Kopiert'), null, { timeout: 3000 }).catch(() => {});
  const melding = await side.$eval('#melding', (e) => [e.textContent, e.getAttribute('aria-live'), e.getAttribute('role')]);
  ok(melding[0].startsWith('Kopiert: sudo bash installer-server.sh') && melding[1] === 'polite' && melding[2] === 'status', 'Kopier gir melding i aria-live-feltet', melding.join(' | '));
  const utklipp = await side.evaluate(() => navigator.clipboard.readText());
  ok(utklipp === kjor2, 'Utklippstavla har kommandoen', utklipp);

  // ---------- avkrysning huskes ----------
  await side.check('#s-3-c');
  await side.check('#k-dns');
  const foer = await side.$eval('#tall', (e) => e.textContent);
  await side.reload();
  const husket = await side.evaluate(() => [document.querySelector('#s-3-c').checked, document.querySelector('#k-dns').checked, document.querySelector('#domene').value, document.querySelector('#gren-annen').checked, document.querySelector('#s-3').classList.contains('gjort')]);
  ok(husket.every((x) => x === true || x === 'navigator.kommune.test'), 'Avkrysning, domene og gren huskes etter omlasting', JSON.stringify(husket));
  ok(foer === (await side.$eval('#tall', (e) => e.textContent)) && foer.startsWith('2 av '), `Fremdriften står etter omlasting (${foer})`);
  await side.click('#nullstill');
  await side.reload();
  ok(await side.evaluate(() => [...document.querySelectorAll('main input[type=checkbox]')].every((c) => !c.checked)), '«Nullstill» fjerner alle avkrysningene, også etter omlasting');
  ok(!(await side.$('input[type=password]')) && (await side.$$('main input[type=text], header input[type=text]')).length === 1, 'Ingen felt for passord eller nøkler; bare domenefeltet');
  await side.evaluate(() => localStorage.clear());
  await side.reload();

  // ---------- tilgjengelighet, tema og bredde ----------
  ok(!!axeKilde() || true, axeKilde() ? `axe-core: ${axeKilde()}` : 'axe-core finnes ikke (AXE_CORE); bare de egne sjekkene kjøres');
  for (const tema of ['light', 'dark']) {
    await side.emulateMedia({ colorScheme: tema });
    const brudd = await tilgjengelighet(side);
    ok(brudd.length === 0, `Tilgjengelighet uten brudd i ${tema === 'light' ? 'lyst' : 'mørkt'} tema`, beskrivBrudd(brudd));
  }
  const lys = (s) => { const [r, g, b] = s.match(/\d+/g).map(Number); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
  await side.emulateMedia({ colorScheme: 'dark' });
  ok(lys(await side.evaluate(() => getComputedStyle(document.body).backgroundColor)) < 0.2, 'Mørk bakgrunn med prefers-color-scheme: dark');
  await side.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  ok(lys(await side.evaluate(() => getComputedStyle(document.body).backgroundColor)) > 0.8, 'data-theme="light" gir lys bakgrunn også når systemet er mørkt');
  await side.emulateMedia({ colorScheme: 'light' });
  await side.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  ok(lys(await side.evaluate(() => getComputedStyle(document.body).backgroundColor)) < 0.2, 'data-theme="dark" gir mørk bakgrunn');
  const bruddDT = await tilgjengelighet(side);
  ok(bruddDT.length === 0, 'Tilgjengelighet uten brudd med data-theme="dark"', beskrivBrudd(bruddDT));
  await side.evaluate(() => { delete document.documentElement.dataset.theme; });

  for (const b of [360, 390, 720]) {
    await side.setViewportSize({ width: b, height: 800 });
    const [sw, cw] = await side.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    ok(sw <= cw, `Ingen vannrett rulling på ${b} px (${sw} ≤ ${cw})`);
  }
  await side.setViewportSize({ width: 360, height: 800 });
  const smaa = await side.$$eval('button, .gjortvalg, .valg label, nav.toc a', (e) => e.filter((x) => x.getClientRects().length && x.getBoundingClientRect().height < 40).map((x) => x.textContent.trim().slice(0, 30)));
  ok(smaa.length === 0, 'Knapper og valg er minst 40 px høye på 360 px', smaa.join(', '));
  const fokus = await side.evaluate(() => { const k = document.querySelector('.kopier'); k.focus(); const cs = getComputedStyle(k); return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2; });
  ok(fokus, 'Synlig fokus på knappene');
  await side.emulateMedia({ media: 'print' });
  ok(await side.$eval('.kopier', (e) => getComputedStyle(e).display === 'none'), 'Utskrift: Kopier-knappene er skjult');
  await side.emulateMedia({ media: 'screen' });

  // ---------- uten JavaScript (f.eks. sperret av CSP) ----------
  {
    const k2 = await nettleser.newContext({ javaScriptEnabled: false, viewport: { width: 360, height: 800 } });
    const s2 = await k2.newPage();
    await s2.goto(url);
    const [vist, kopiSkjult, sw, cw] = await s2.evaluate(() => [getComputedStyle(document.querySelector('#utenjs')).display !== 'none',
      getComputedStyle(document.querySelector('.kopier')).display === 'none', document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    ok(vist && kopiSkjult && sw <= cw, 'Uten JavaScript: merknaden vises, Kopier-knappene er skjult, og ingen vannrett rulling på 360 px');
    await k2.close();
  }

  // ---------- skjermbilder ----------
  if (BILDER) {
    fs.mkdirSync(BILDER, { recursive: true });
    for (const [b, h] of [[1440, 1000], [390, 844]]) {
      for (const tema of ['light', 'dark']) {
        await side.setViewportSize({ width: b, height: h });
        await side.emulateMedia({ colorScheme: tema });
        await side.evaluate(() => scrollTo(0, 0));
        const navn = `installasjon-${b}-${tema === 'light' ? 'lyst' : 'morkt'}`;
        await side.screenshot({ path: path.join(BILDER, navn + '.png') });
        await side.screenshot({ path: path.join(BILDER, navn + '-hel.png'), fullPage: true });
      }
    }
    console.log(`  Skjermbilder i ${BILDER}`);
  }

  ok(konsoll.length === 0, 'Ingen konsollfeil, advarsler eller eksterne forespørsler', konsoll.join('\n    '));
  await nettleser.close();
  server.close();
  console.log(feil ? `\n${feil} feil` : '\nAlt i orden');
  process.exit(feil ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
