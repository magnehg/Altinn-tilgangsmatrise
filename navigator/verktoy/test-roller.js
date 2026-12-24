#!/usr/bin/env node
/* Test av Egne roller (#/roller…) i en ekte nettleser (Playwright + Chromium), hele flyten.
 *
 *   node navigator/verktoy/test-roller.js [port] [mappe-for-skjermbilder]
 *
 * Skriptet starter selv en egen utviklingsserver (php -S på porten, standard 8796) med en midlertidig lagringsmappe
 * og e-post i logg-modus, og stopper den og sletter mappa etterpå. Den virkelige lagringsmappa berøres ikke.
 * Dekker: forside, innlogging med e-post (engangslenke fra e-postloggen, brukt lenke, ugyldig adresse),
 * tomt arbeidsområde, ny rolle med tilgangspakke, eldre pakke med Altinn-rolle-kilde (vises merket, «Start med en kopi av» kopierer
 * ikke rolle-tilgangene, viser merknaden og kan lagres), enkelttilganger (bare tjenester som kan delegeres enkeltvis, handlinger
 * av og på), ny skreddersydd pakke for rollen (fra offisielle pakker og som enkelttilgang), ny skreddersydd pakke uten rolle fra
 * oversikten, søk i pakkene i oversikten og på tvers av roller i «Legg til eksisterende», rolleoversikt, samlet tilgang
 * (tall, overlapp, kilde «Enkelttilgang»), eksport (CSV, JSON, ArchiMate, Word og PDF-utskrift) med innhold, rapporter for én rolle,
 * én skreddersydd pakke og hele arbeidsområdet (utskriftsvisning, PDF, Word, ODT, HTML, Markdown, CSV, ODS, også i lesevisningen), «Vis i datakart»,
 * deling (lesetilgang i en annen nettleserkontekst, ingen endringsknapper, skriving avvises), redaktør via invitasjon,
 * endringslogg med filter, innstillinger (Altinn 2 av og på: lagrede og ulagrede Altinn 2-valg vises ikke i noen form når det er av,
 * og serveren beholder dem; søkene i oversikten, «Legg til eksisterende», Altinn-roller, enkelttilganger og pakkens tjenester treffer
 * ikke Altinn 2 når det er av, heller ikke med treff og pakkedata hentet før Altinn 2 ble slått av i samme utkast), navn «Navigatøren», logo, sidetittel og bunntekst på alle rolle-ruter (også lesevisning og feilside), bekreftelser (fokus på Avbryt,
 * Escape), fornyet delingslenke, fargetema, tastatur (Tab, mellomrom, piltaster, Escape), toppfeltet
 * Utforsk / Datakart / Roller, tilgjengelighet (axe-core når AXE_CORE er satt, og egne sjekker) på hvert skjermbildepunkt,
 * mobil og nettbrett (iPhone 13, iPad Mini og 360 px i lyst og mørkt tema: ingen vannrett rulling, ingen tekst oppå annen tekst,
 * 44 px trykkflate, se mobil.js), ingen konsollfeil.
 * Avslutter med kode 0 når alt er grønt. */
'use strict';
const { chromium } = require('playwright');
const { tilgjengelighet, axeKilde, beskrivBrudd } = require('./tilgjengelighet');
const { mobilsjekk, beskrivMobil, ENHETER } = require('./mobil');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const net = require('net');

const PORT = Number(process.argv[2] || 8796);
const BILDER = process.argv[3] || '';
if (BILDER) fs.mkdirSync(BILDER, { recursive: true });
const NAV = path.dirname(__dirname);
const BASIS = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'datanavigator-test-roller-js-'));
const LAGRING = path.join(TMP, 'lagring');
fs.writeFileSync(path.join(TMP, 'konfig.php'), `<?php return ['lagring' => ${JSON.stringify(LAGRING)}, 'epost' => ['metode' => 'logg'],
  'grenser' => ['epostMellomrom' => 1, 'epostPerTime' => 20, 'ipPerTime' => 200, 'invitasjonerPerTime' => 20]];\n`);

const EIER = 'per.eier@eksempel.kommune.no';
const RED = 'kari.redaktor@eksempel.kommune.no';

let ok = 0;
const feil = [];
const sjekk = (navn, betingelse, detalj = '') => {
  if (betingelse) { ok++; console.log('  ok   ' + navn); } else { feil.push(navn + (detalj ? ' – ' + detalj : '')); console.log('  FEIL ' + navn + (detalj ? ' – ' + String(detalj).slice(0, 400) : '')); }
};
/* Tilgjengelighet (WCAG 2.1 AA): på hvert skjermbildepunkt kjøres axe-core (når AXE_CORE peker på axe.min.js, se
   tilgjengelighet.js) og de egne sjekkene (kontrast for all tekst, navn og etiketter, overskrifter, alternativtekst). */
let tilgjSjekket = 0;
const bilde = async (side, navn, helside = true) => {
  const brudd = await tilgjengelighet(side);
  tilgjSjekket++;
  sjekk(`tilgjengelighet: ${navn}`, brudd.length === 0, beskrivBrudd(brudd));
  if (!BILDER) return;
  await side.waitForTimeout(500); // innfadingen er ferdig
  await side.screenshot({ path: path.join(BILDER, navn + '.png'), fullPage: helside });
};
/** Siste innloggings- eller invitasjonslenke i e-postloggen til adressen. */
function lenkeTil(epost) {
  const logg = fs.existsSync(path.join(LAGRING, 'epost.logg')) ? fs.readFileSync(path.join(LAGRING, 'epost.logg'), 'utf8') : '';
  let t = null;
  for (const d of logg.split(/^---- /m)) {
    const m = /#\/roller\/inn\/([A-Za-z0-9_-]{43})/.exec(d);
    if (d.includes(`Til: ${epost}\n`) && m) t = m[1];
  }
  return t;
}
const vent = (ms) => new Promise((r) => setTimeout(r, ms));
async function ventPaaPort() {
  for (let i = 0; i < 60; i++) {
    const oppe = await new Promise((r) => { const s = net.connect(PORT, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); });
    if (oppe) return;
    await vent(100);
  }
  throw new Error('Serveren startet ikke');
}
/** Venter til en rolle-rute er tegnet (ingen aria-busy, overskrift finnes). */
async function klar(side) {
  await side.waitForTimeout(60); // hashchange er behandlet
  await side.waitForFunction(() => !document.querySelector('#innhold[aria-busy]') && document.querySelector('#innhold .h1, #innhold .feil-tittel, #innhold .r-side'));
  await side.waitForTimeout(80);
}
async function gaa(side, hash) {
  await side.evaluate((h) => { location.hash = h; }, hash);
  await side.waitForFunction((h) => location.hash === h || location.hash.startsWith(h), hash);
  await klar(side);
}
const tekst = (side, sel) => side.evaluate((s) => (document.querySelector(s) || {}).textContent || '', sel);
const finnes = (side, sel) => side.evaluate((s) => !!document.querySelector(s), sel);
/** Navn, logo («Grønn rute»), favicon, sidetittel og bunntekst, og ingen gamle navn i det brukeren ser. Gir en liste med avvik. */
const BUNNTEKST = 'Navigatøren er et privat initiativ uten tilknytning til Altinn eller Digitaliseringsdirektoratet.';
const merkevare = (side) => side.evaluate((bunn) => {
  const avvik = [];
  if ((document.querySelector('.topp .merke-navn') || {}).textContent !== 'Navigatøren') avvik.push('navn');
  if (['bunn', 'start', 'startpunkt', 'rute', 'mal', 'malpunkt'].some((d) => !document.querySelector('.topp .merke svg .merke-' + d)) || document.querySelector('.merke-fjell, .merke-sjo, .merke-skive, .merke-nord, .merke-sor, .merke-strek, .merke-ramme, .merke-nav')) avvik.push('logo');
  if (!document.querySelector('link[rel="icon"][href$="favicon.svg"]')) avvik.push('favicon');
  const b = document.querySelector('#bunn-privat');
  if (!b || b.textContent.trim() !== bunn || !b.checkVisibility()) avvik.push('bunntekst');
  if (!/ – Navigatøren$/.test(document.title)) avvik.push('tittel: ' + document.title);
  const sett = [document.body.innerText, document.title, ...[...document.querySelectorAll('[aria-label],[title],[placeholder]')]
    .flatMap((e) => ['aria-label', 'title', 'placeholder'].map((a) => e.getAttribute(a) || ''))].join('\n');
  if (/datanavigator/i.test(sett)) avvik.push('«Datanavigator» i teksten');
  if (/navigatoren/.test(sett)) avvik.push('«navigatoren» i teksten');
  return avvik;
}, BUNNTEKST);
/** Last ned via knappen og returner innhold og filnavn. */
async function lastNed(side, sel) {
  const [d] = await Promise.all([side.waitForEvent('download', { timeout: 10000 }), side.click(sel)]);
  const fil = await d.path();
  return { navn: d.suggestedFilename(), innhold: fs.readFileSync(fil, 'utf8') };
}

let server;
(async () => {
  server = spawn('php', ['-S', `127.0.0.1:${PORT}`, '-t', NAV, path.join(NAV, 'router.php')], {
    env: { ...process.env, DATANAVIGATOR_KONFIG: path.join(TMP, 'konfig.php') }, stdio: ['ignore', 'ignore', 'ignore'],
  });
  await ventPaaPort();
  const nettleser = await chromium.launch();
  const konsoll = [];
  const nyKontekst = async () => {
    const k = await nettleser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
    await k.addInitScript(() => {
      if (!sessionStorage.getItem('test-init')) { localStorage.clear(); localStorage.setItem('navigator-tema', 'petrol'); sessionStorage.setItem('test-init', '1'); }
    });
    return k;
  };
  const lytt = (side, navn) => {
    side.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of (401|404|410)/.test(m.text())) konsoll.push(`${navn}: ${m.text()}`); });
    side.on('pageerror', (e) => konsoll.push(`${navn}: ${e.message}`));
  };
  const k1 = await nyKontekst();
  const side = await k1.newPage();
  lytt(side, 'eier');

  // ---------- RS00 forside ----------
  console.log('Forside og toppfelt');
  await side.goto(BASIS + '/#/roller');
  await klar(side);
  sjekk('forsiden har tittel og «Logg inn med e-post»', /Egne roller/.test(await tekst(side, '#innhold .h1')) && await finnes(side, '#r-til-logg-inn'));
  sjekk('forsiden har «obs: Ikke en funksjon i Altinn»', /Ikke en funksjon i Altinn/i.test(await tekst(side, '#innhold')));
  sjekk('forsiden har slagordet «Skaper oversikt over virksomhetens Altinn-tilganger»', (await tekst(side, '#innhold .slagord')) === 'Skaper oversikt over virksomhetens Altinn-tilganger');
  sjekk('forsiden: navn, logo, tittel og bunntekst', (await merkevare(side)).length === 0, (await merkevare(side)).join(', '));
  sjekk('forsiden lenker til ROS-vurderingen', await side.evaluate(() => [...document.querySelectorAll('#innhold a')].some((a) => a.href.includes('claude.ai/artifact/'))));
  const topp = await side.evaluate(() => [...document.querySelectorAll('.visning-valg')].map((a) => a.textContent.trim() + (a.getAttribute('aria-current') ? '*' : '')));
  sjekk('toppfeltet: Utforsk / Datakart / Ditt arbeidsområde, Ditt arbeidsområde valgt', topp.join('|') === 'Utforsk|Datakart|Ditt arbeidsområde*', topp.join('|'));
  sjekk('søk, nøkkeltall og områder er skjult i Roller', await side.evaluate(() => ['.sok', '.nokkeltall', '.omrader'].every((s) => getComputedStyle(document.querySelector(s)).display === 'none')));
  sjekk('toppfeltet sier «Ikke innlogget»', /Ikke innlogget/.test(await tekst(side, '#roller-konto')));
  sjekk('tittel i fanen', (await side.title()).startsWith('Egne roller'), await side.title());
  await bilde(side, 'RS00-forside');

  // ---------- RS01/RS02 logg inn ----------
  console.log('Innlogging');
  await side.click('#r-til-logg-inn');
  await klar(side);
  sjekk('logg inn: navn, logo, tittel og bunntekst', (await merkevare(side)).length === 0, (await merkevare(side)).join(', '));
  await side.fill('#r-epost', 'ikke-en-adresse');
  await side.click('#r-send-lenke');
  sjekk('ugyldig adresse gir feilmelding (role=alert)', /gyldig e-postadresse/i.test(await tekst(side, '#r-logginn-feil')), await tekst(side, '#r-logginn-feil'));
  await bilde(side, 'RS01-logg-inn', false);
  await side.fill('#r-epost', EIER);
  await side.keyboard.press('Enter');
  await side.waitForSelector('#r-sendt');
  sjekk('«Sjekk e-posten din» med adressen', (await tekst(side, '#r-sendt')).includes(EIER));
  sjekk('«Send på nytt» venter', await side.isDisabled('#r-send-igjen'));
  sjekk('teksten sier at lenken virker i 30 minutter', /30 minutter/.test(await tekst(side, '#r-sendt')));
  await bilde(side, 'RS02-sendt', false);
  const t1 = lenkeTil(EIER);
  sjekk('e-postloggen har lenken', !!t1);

  // ---------- engangslenken ----------
  await side.goto(BASIS + '/#/roller/inn/' + t1);
  await side.waitForFunction(() => /^#\/roller\/[0-9a-f]{20}$/.test(location.hash));
  await klar(side);
  const aid = (await side.evaluate(() => location.hash)).split('/')[2];
  sjekk('lenken logger inn og åpner arbeidsområdet (lenken er fjernet fra adressen)', !!aid && !(await side.evaluate(() => location.href)).includes(t1));
  sjekk('tomt arbeidsområde (RS08)', /Ingen roller ennå/.test(await tekst(side, '#innhold .h1')), await tekst(side, '#innhold .h1'));
  sjekk('toppfeltet viser maskert adresse og Eier', /p\*\*\*@eksempel\.kommune\.no/.test(await tekst(side, '#roller-konto')) && /Eier/.test(await tekst(side, '#roller-konto')), await tekst(side, '#roller-konto'));
  sjekk('nøkkelen lagres i localStorage, ikke adressen', await side.evaluate((e) => !!localStorage.getItem('navigator-roller-nokkel') && !JSON.stringify(localStorage).includes(e), EIER));
  await bilde(side, 'RS08-tom');
  const k3 = await nyKontekst();
  const sideX = await k3.newPage();
  lytt(sideX, 'brukt');
  await sideX.goto(BASIS + '/#/roller/inn/' + t1);
  await klar(sideX);
  sjekk('brukt lenke (RS03): forklaring og ny lenke', /allerede brukt/i.test(await tekst(sideX, '#innhold .h1')) && await finnes(sideX, '.r-lenkefeil #r-epost'), await tekst(sideX, '#innhold .h1'));
  await bilde(sideX, 'RS03-lenke-brukt', false);
  await sideX.goto(BASIS + '/#/roller/inn/kort');
  await klar(sideX);
  sjekk('ugyldig lenke gir egen melding', /ugyldig|ufullstendig/i.test(await tekst(sideX, '#innhold')));
  await k3.close();

  // ---------- innstillinger: navn ----------
  await gaa(side, `#/roller/${aid}/innstillinger`);
  await side.fill('#r-wsnavn', 'Eksempel kommune – oppvekst');
  await side.click('#r-lagre-wsnavn');
  await side.waitForFunction(() => /oppvekst/.test(document.querySelector('.r-wsnavn').textContent));
  sjekk('arbeidsområdet har fått nytt navn', true);

  // ---------- RS09 ny rolle ----------
  console.log('Rolle med pakke, Altinn-rolle og enkelttilganger');
  await gaa(side, `#/roller/${aid}`);
  await side.click('#r-ny-rolle');
  await klar(side);
  sjekk('ny rolle: «Ikke lagret ennå»', /ikke lagret ennå/i.test(await tekst(side, '#r-rolle-status')));
  await side.click('#r-lagre-rolle');
  sjekk('lagre uten navn gir feil', /navn/i.test(await tekst(side, '#r-rolle-feil')));
  await side.fill('#r-rolle-navn', 'Skoleleder');
  await side.fill('#r-rolle-ansvarlig', 'Kommunalsjef oppvekst');
  await side.fill('#r-rolle-behov', 'Rektor i grunnskolen med personalansvar og ansvar for SFO.');
  sjekk('hjelpetekstene sier ikke personnavn / personopplysninger', /personnavn/i.test(await tekst(side, '#r-rolle-ansvarlig-hjelp')) && /personopplysninger/i.test(await tekst(side, '#r-rolle-behov-hjelp')));
  await side.fill('#r-pakkesok', 'sfo');
  await side.waitForSelector('#r-pakketreff .r-treff');
  await side.click('#r-pakketreff button[aria-label="Legg til SFO-leder"]');
  await side.waitForSelector('#r-sek-pakker .r-valgt-chip');
  sjekk('pakken SFO-leder er valgt', /SFO-leder/.test(await tekst(side, '#r-sek-pakker .r-valgte')));
  sjekk('fokus tilbake i søkefeltet etter «Legg til»', await side.evaluate(() => document.activeElement.id === 'r-pakkesok'));
  // Enkelttilgang som ikke kan delegeres enkeltvis finnes ikke i søket.
  await side.fill('#r-enkeltsok', 'MinID-i-skolen');
  await side.waitForTimeout(400);
  sjekk('tjeneste som ikke kan delegeres enkeltvis kan ikke velges', !(await tekst(side, '#r-enkelttreff')).includes('MinID-i-skolen'), await tekst(side, '#r-enkelttreff'));
  await side.fill('#r-enkeltsok', 'sykefraværsoppfølging til arbeidsgiver');
  await side.waitForSelector('#r-enkelttreff button');
  await side.click('#r-enkelttreff button[aria-label^="Legg til Meldinger om sykefraværsoppfølging"]');
  await side.waitForSelector('#r-enkeltliste [data-tjeneste="nav_syfo_dialog"]');
  const hl1 = await side.$$eval('#r-enkeltliste [data-tjeneste="nav_syfo_dialog"] .r-hl', (b) => b.map((x) => x.getAttribute('aria-pressed')));
  sjekk('enkelttilgangen får alle handlingene Altinn gir (4, på)', hl1.length === 4 && hl1.every((x) => x === 'true'), hl1.join(','));
  // Tastatur: Tab til handlingsknapp og slå av med mellomrom.
  await side.focus('#r-e-nav_syfo_dialog-read');
  await side.keyboard.press('Tab');
  const fokusId = await side.evaluate(() => document.activeElement.id);
  await side.keyboard.press(' ');
  await side.waitForTimeout(100);
  sjekk('tastatur: Tab til neste handling og mellomrom slår den av', fokusId === 'r-e-nav_syfo_dialog-write' && await side.getAttribute('#r-e-nav_syfo_dialog-write', 'aria-pressed') === 'false'
    && await side.evaluate(() => document.activeElement.id) === 'r-e-nav_syfo_dialog-write', fokusId);
  sjekk('status sier at endringene ikke er lagret', /endringer som ikke er lagret/.test(await tekst(side, '#r-rolle-status')));
  await side.click('#r-lagre-rolle');
  await side.waitForFunction(() => /^#\/roller\/[0-9a-f]{20}\/rolle\/r[0-9a-f]+$/.test(location.hash));
  await klar(side);
  const rid = (await side.evaluate(() => location.hash)).split('/').pop();
  sjekk('rollen er lagret («Sist lagret … av p***»)', /Sist lagret .* av p\*\*\*/.test(await tekst(side, '#r-rolle-status')), await tekst(side, '#r-rolle-status'));
  const lagret = await side.evaluate(async ([a, r]) => {
    const s = await fetch(`api/arbeidsomrade/${a}`, { headers: { 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel') } });
    return (await s.json()).roller.find((x) => x.id === r);
  }, [aid, rid]);
  sjekk('enkelttilgangen er lagret uten Skriv', JSON.stringify(lagret.enkelttilganger) === JSON.stringify([{ tjeneste: 'nav_syfo_dialog', handlinger: ['read', 'subscribe', 'access'] }]), JSON.stringify(lagret.enkelttilganger));
  sjekk('samlet-linjen på rollen viser tall', /Samlet tilgang:/.test(await tekst(side, '.r-samletlinje')) && /\d+\s*tjenester/.test(await tekst(side, '.r-samletlinje')));
  sjekk('samlet-linjen: ingen merknad om utdaterte tall når alt er lagret', await side.isHidden('.r-samletlinje .r-ulagret-tall'));
  await side.click('#r-e-nav_syfo_dialog-write');
  sjekk('samlet-linjen: «Lagre for å oppdatere tallene» så snart noe er endret', await side.isVisible('.r-samletlinje .r-ulagret-tall')
    && /Lagre for å oppdatere tallene/.test(await tekst(side, '.r-samletlinje')), await tekst(side, '.r-samletlinje'));
  await side.click('#r-e-nav_syfo_dialog-write');
  await side.click('#r-lagre-rolle');
  await side.waitForFunction(() => /Sist lagret/.test(document.querySelector('#r-rolle-status').textContent));
  sjekk('samlet-linjen: merknaden forsvinner etter lagring', await side.isHidden('.r-samletlinje .r-ulagret-tall'));

  // ---------- RS11 ny skreddersydd pakke ----------
  console.log('Skreddersydd pakke');
  await side.click('#r-ny-skr');
  await side.waitForFunction(() => location.hash.endsWith('/ny-pakke'));
  await klar(side);
  sjekk('ny pakke: «for rollen Skoleleder»', /Skoleleder/.test(await tekst(side, '.r-redhode .r-overlinje')));
  sjekk('ny pakke: fanene Fra offisielle pakker / Fra tjenester / Enkelttilganger', (await side.$$eval('[role=tab]', (t) => t.map((x) => x.textContent))).join('|') === 'Fra offisielle pakker|Fra tjenester|Enkelttilganger');
  await side.fill('#r-pakke-navn', 'Skoleleder standard');
  await side.fill('#r-pakke-beskrivelse', 'Daglig drift av grunnskole.');
  await side.selectOption('#r-velg-omrade', 'oppvekst-og-utdanning');
  await side.waitForSelector('#r-apne-skoleleder');
  await side.click('#r-apne-skoleleder');
  await side.waitForSelector('.r-gruppe [data-kilde="pakke:skoleleder"]');
  const forste = await side.$$eval('.r-gruppe [data-kilde="pakke:skoleleder"] .r-avkryss:not([disabled])', (x) => x.slice(0, 3).map((b) => b.id));
  for (const id of forste) await side.check('#' + id);
  await side.waitForTimeout(150);
  const iPakken = await side.$$eval('#r-ipakken-liste li', (l) => l.length);
  sjekk('tre tjenester fra pakken Skoleleder er i pakken', iPakken === 3, String(iPakken));
  // Én tjeneste fra SFO-leder, som rollen også har som Altinn-pakke (gir overlapp i samlet tilgang).
  await side.click('#r-apne-sfo-leder');
  await side.waitForSelector('.r-gruppe [data-kilde="pakke:sfo-leder"]');
  await side.check((await side.$$eval('.r-gruppe [data-kilde="pakke:sfo-leder"] .r-avkryss:not([disabled])', (x) => '#' + x[0].id)));
  await side.waitForTimeout(150);
  // Handlingene kan slås av én og én (en pakke gir aldri mer enn kilden).
  const hlKnapp = await side.$$eval('.r-gruppe [data-kilde="pakke:sfo-leder"] .r-hl[aria-pressed="true"]', (x) => x.map((b) => '#' + b.id));
  if (hlKnapp.length > 1) { await side.click(hlKnapp[hlKnapp.length - 1]); await side.waitForTimeout(100); }
  sjekk('handlingen er slått av i raden', hlKnapp.length < 2 || await side.getAttribute(hlKnapp[hlKnapp.length - 1], 'aria-pressed') === 'false');
  // Tastatur: piltast mellom fanene.
  await side.focus('#r-fane-pakker');
  await side.keyboard.press('ArrowRight');
  await side.waitForSelector('#r-velg-tjsok');
  sjekk('tastatur: pil til høyre åpner fanen «Fra tjenester»', await side.getAttribute('#r-fane-tjenester', 'aria-selected') === 'true' && await side.evaluate(() => document.activeElement.id) === 'r-fane-tjenester');
  // Altinn-roller er utfaset som kilde: bare Altinn-pakker og enkelttilgang tilbys.
  sjekk('«Fra tjenester»: teksten sier at Altinn-roller ikke kan velges', /Altinn-pakke eller enkelttilgang/.test(await tekst(side, '#r-velg-innhold')) && /Altinn-roller kan ikke velges/.test(await tekst(side, '#r-velg-innhold')), await tekst(side, '#r-velg-innhold .r-mini'));
  await side.fill('#r-velg-tjsok', 'varslingsadresser for virksomheter');
  await side.waitForSelector('#r-velg-altinn-profil-api-varslingsdaresser-for-virksomheter');
  await side.click('#r-velg-altinn-profil-api-varslingsdaresser-for-virksomheter');
  await side.waitForSelector('.r-gruppe [data-tjeneste="altinn-profil-api-varslingsdaresser-for-virksomheter"][data-kilde^="pakke:"]');
  const rkilder = await side.$$eval('.r-gruppe [data-tjeneste="altinn-profil-api-varslingsdaresser-for-virksomheter"]', (l) => l.map((x) => x.dataset.kilde));
  sjekk('pakkeeditoren: tjeneste som gis av både Altinn-pakker og Altinn-roller tilbyr bare pakkene', rkilder.length >= 1 && rkilder.every((k) => k.startsWith('pakke:')), rkilder.join());
  sjekk('pakkeeditoren: ingen kilde fra Altinn-roller i velgeren', !(await finnes(side, '#r-velg-innhold [data-kilde^="rolle:"]')));
  await side.fill('#r-velg-tjsok', 'lovregulerte yrker');
  await side.waitForSelector('#r-velg-app_brg_lovregulerte-yrker');
  await side.click('#r-velg-app_brg_lovregulerte-yrker');
  await side.waitForSelector('.r-kunrolle[data-tjeneste="app_brg_lovregulerte-yrker"]');
  sjekk('pakkeeditoren: tjeneste som bare gis av Altinn-roller kan ikke velges, med forklaring', /bare gjennom Altinn-roller/.test(await tekst(side, '.r-kunrolle[data-tjeneste="app_brg_lovregulerte-yrker"]'))
    && !(await finnes(side, '.r-gruppe [data-tjeneste="app_brg_lovregulerte-yrker"] .r-avkryss')), await tekst(side, '.r-kunrolle'));
  await side.focus('#r-fane-tjenester');
  await side.keyboard.press('ArrowRight');
  await side.waitForSelector('#r-fane-enkelt[aria-selected="true"]');
  await side.fill('#r-velg-tjsok', 'Tilsyn – Lesetilgang');
  await side.waitForSelector('#r-velg-treff button');
  await side.click('#r-velg-treff button');
  await side.waitForSelector('.r-gruppe [data-kilde="enkelttilgang"][data-tjeneste="udir-tilsyn-les"]');
  sjekk('enkelttilgang-fanen viser bare kilden «Enkelttilgang»', (await side.$$eval('.r-gruppe [data-tjeneste="udir-tilsyn-les"]', (l) => l.map((x) => x.dataset.kilde))).join() === 'enkelttilgang');
  await side.check('.r-gruppe [data-kilde="enkelttilgang"][data-tjeneste="udir-tilsyn-les"] .r-avkryss');
  await side.waitForTimeout(150);
  sjekk('«I pakken» viser enkelttilgangen med kilden', /Enkelttilgang/.test(await tekst(side, '#r-ipakken-liste [data-tjeneste="udir-tilsyn-les"]')));
  sjekk('«I pakken» teller 5 tjenester', /5 tjenester/.test(await tekst(side, '#r-ipakken-tall')), await tekst(side, '#r-ipakken-tall'));
  await bilde(side, 'RS11-ny-pakke');
  await side.click('#r-lagre-pakke');
  await side.waitForFunction((r) => location.hash.endsWith('/rolle/' + r), rid);
  await klar(side);
  sjekk('pakken er lagt til rollen (seksjon C)', /Skoleleder standard/.test(await tekst(side, '#r-sek-skr')) && /Laget for denne rollen/.test(await tekst(side, '#r-sek-skr')));
  await bilde(side, 'RS09-rolle-rediger');
  // Rediger pakken (RS10)
  await side.click('#r-sek-skr a[href*="/pakke/"]');
  await side.waitForFunction(() => /\/pakke\/p[0-9a-f]+$/.test(location.hash));
  await klar(side);
  const pakkeHash = await side.evaluate(() => location.hash);
  sjekk('rediger pakke: «Brukes i roller (1)»', /Brukes i roller \(1\)/.test(await tekst(side, '.r-ipakken')), await tekst(side, '.r-ipakken'));
  sjekk('rediger pakke: pakken Skoleleder er åpen med valgte rader', (await side.$$eval('.r-tjrad.valgt', (l) => l.length)) >= 3);
  await bilde(side, 'RS10-pakke-rediger');
  await side.click('#r-avbryt-pakke');
  await side.waitForFunction((r) => location.hash.endsWith('/rolle/' + r), rid);
  await klar(side);

  // Eldre pakke med tilgang fra en Altinn-rolle (lagret før rollene ble utfaset som kilde): vises merket, kan lagres og fjernes.
  console.log('Eldre pakke med Altinn-rolle-kilde');
  const wsFil = path.join(LAGRING, 'arbeidsomrader', aid + '.json');
  const PID = pakkeHash.split('/').pop();
  const RTJ = 'altinn-profil-api-varslingsdaresser-for-virksomheter';
  const harRolleKilde = () => JSON.parse(fs.readFileSync(wsFil, 'utf8')).pakker.find((p) => p.id === PID).tilganger.some((t) => t.kilde === 'rolle:daglig-leder');
  { const w = JSON.parse(fs.readFileSync(wsFil, 'utf8')); w.pakker.find((p) => p.id === PID).tilganger.push({ tjeneste: RTJ, handlinger: ['read'], kilde: 'rolle:daglig-leder' }); fs.writeFileSync(wsFil, JSON.stringify(w)); }
  await gaa(side, pakkeHash);
  const utf = '#r-ipakken-liste [data-kilde="rolle:daglig-leder"]';
  sjekk('eldre pakke: tilgangen fra Altinn-rollen vises i «I pakken», merket «Altinn-rolle (utfases)»', await finnes(side, utf) && /Altinn-rolle \(utfases\)/.test(await tekst(side, utf)) && /Daglig leder/.test(await tekst(side, utf)), await tekst(side, utf));
  sjekk('eldre pakke: forklaring om at Altinn-roller er utfaset som kilde', /utfaset som kilde/.test(await tekst(side, '#r-rolle-utfases')), await tekst(side, '.r-ipakken'));
  sjekk('eldre pakke: velgeren tilbyr fortsatt ingen Altinn-rolle', !(await finnes(side, '#r-velg-innhold [data-kilde^="rolle:"]')));
  await side.click('#r-lagre-pakke');
  await side.waitForFunction((r) => location.hash.endsWith('/rolle/' + r), rid);
  await klar(side);
  sjekk('eldre pakke kan lagres uendret, og Altinn-rolle-kilden beholdes', harRolleKilde());
  await gaa(side, `#/roller/${aid}/rolle/${rid}/samlet`);
  sjekk('samlet tilgang virker med eldre Altinn-rolle-kilde', await finnes(side, `#r-samlet-tabell tr[data-tjeneste="${RTJ}"]`));
  // «Start med en kopi av» en eldre pakke: tilganger fra Altinn-roller kopieres ikke, merknaden sier det, og kopien kan lagres.
  await gaa(side, `#/roller/${aid}/pakke/ny`);
  sjekk('kopi: merknaden er skjult før noe er valgt', await side.evaluate(() => document.querySelector('#r-kopi-merknad').hidden));
  await side.selectOption('#r-kopi-av', PID);
  await side.waitForTimeout(150);
  sjekk('kopi av eldre pakke: merknad om at 1 tilgang fra Altinn-roller ikke ble kopiert',
    await side.evaluate(() => !document.querySelector('#r-kopi-merknad').hidden) && /1 tilgang fra Altinn-roller ble ikke kopiert/.test(await tekst(side, '#r-kopi-merknad')), await tekst(side, '#r-kopi-merknad'));
  sjekk('kopi av eldre pakke: Altinn-rolle-kilden er ikke med i «I pakken», de andre tilgangene er det',
    !(await finnes(side, '#r-ipakken-liste [data-kilde^="rolle:"]')) && await finnes(side, '#r-ipakken-liste [data-kilde="pakke:skoleleder"]'));
  await side.fill('#r-pakke-navn', 'Kopi uten Altinn-rolle');
  const [kopiSvar] = await Promise.all([
    side.waitForResponse((r) => r.request().method() === 'POST' && /\/pakker$/.test(new URL(r.url()).pathname)),
    side.click('#r-lagre-pakke'),
  ]);
  sjekk('kopi av eldre pakke kan lagres (201, ikke 400)', kopiSvar.status() === 201, String(kopiSvar.status()));
  // Ved feil blir editoren stående; da venter vi ikke på at adressen skifter, men går videre.
  if (kopiSvar.status() === 201) { await side.waitForFunction((a) => location.hash === '#/roller/' + a, aid); await klar(side); }
  const kopi = JSON.parse(fs.readFileSync(wsFil, 'utf8')).pakker.find((p) => p.navn === 'Kopi uten Altinn-rolle');
  sjekk('den lagrede kopien har ingen tilgang fra Altinn-roller, men har resten', !!kopi && kopi.tilganger.length > 0 && !kopi.tilganger.some((t) => String(t.kilde).startsWith('rolle:')), JSON.stringify(kopi && kopi.tilganger.map((t) => t.kilde)));
  sjekk('originalen beholder Altinn-rolle-kilden etter kopieringen', harRolleKilde());
  // Rydd bort kopien, så tellingene lenger ned i testen stemmer.
  const slettet = await side.evaluate(async ([a, id]) => (await fetch(`api/arbeidsomrade/${a}/pakker/${id}`, { method: 'DELETE', headers: { 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel'), 'Content-Type': 'application/json' }, body: '{}' })).status, [aid, kopi ? kopi.id : 'mangler']);
  sjekk('kopien slettes igjen', slettet === 200 || slettet === 204, String(slettet));
  await gaa(side, pakkeHash);
  await side.click(utf + ' button');
  await side.waitForTimeout(100);
  sjekk('eldre pakke: tilgangen fra Altinn-rollen kan fjernes, og forklaringen forsvinner', !(await finnes(side, utf)) && !(await finnes(side, '#r-rolle-utfases')));
  await side.click('#r-lagre-pakke');
  await side.waitForFunction((r) => location.hash.endsWith('/rolle/' + r), rid);
  await klar(side);
  sjekk('eldre pakke: fjerningen er lagret', !harRolleKilde());

  // ---------- RS07 oversikt ----------
  await gaa(side, `#/roller/${aid}`);
  const kortTekst = await tekst(side, '[data-rolle] .r-rolle-innhold');
  sjekk('rolleoversikt: pakke, skreddersydd og enkelttilganger på kortet', /SFO-leder/.test(kortTekst) && /Skoleleder standard/.test(kortTekst) && /1 enkelttilgang/.test(kortTekst), kortTekst);
  sjekk('rolleoversikt: «obs: Ikke en funksjon i Altinn» og merknaden', /Ikke en funksjon i Altinn/i.test(await tekst(side, '[data-rolle]')) && /ikke en teknisk rolle i Altinn/.test(await tekst(side, '.r-sidekolonne')));
  sjekk('rolleoversikt: tegnforklaringen har enkelttilgang', /Enkelttilgang/.test(await tekst(side, '.r-tf')));
  await side.fill('#r-rollesok', 'sykefravær');
  sjekk('søk i roller finner rollen via enkelttilgangen', (await side.$$eval('[data-rolle]', (l) => l.length)) === 1);
  await side.fill('#r-rollesok', 'finnes-ikke-xyz');
  sjekk('søk uten treff', (await side.$$eval('[data-rolle]', (l) => l.length)) === 0);
  await side.fill('#r-rollesok', '');
  await bilde(side, 'RS07-rolleoversikt');

  // ---------- RS12 samlet tilgang ----------
  console.log('Samlet tilgang og eksport');
  await gaa(side, `#/roller/${aid}/rolle/${rid}/samlet`);
  sjekk('samlet: tittel', /Samlet tilgang.*Skoleleder/.test(await tekst(side, '#innhold .h1')), await tekst(side, '#innhold .h1'));
  const rad = await tekst(side, '#r-samlet-tabell tr[data-tjeneste="nav_syfo_dialog"]');
  sjekk('samlet: enkelttilgangen med kilde «Enkelttilgang» og uten Skriv', /Enkelttilgang/.test(rad) && !/Skriv/.test(rad) && /Les/.test(rad), rad);
  sjekk('samlet: overlapp er markert (pakke + skreddersydd gir samme tjeneste)', (await side.$$eval('tr.r-overlapp', (l) => l.length)) >= 1 && String(await side.$$eval('tr.r-overlapp', (l) => l.length)) === (await tekst(side, '[data-tall="overlapp"] dd')).trim());
  sjekk('samlet: tall for tjenester og kilder', /^\d+$/.test((await tekst(side, '[data-tall="tjenester"] dd')).replace(/\s/g, '')) && (await tekst(side, '[data-tall="kilder"] dd')).trim() === '3', await tekst(side, '.r-stat'));
  sjekk('samlet: bred tjenestekolonne', await side.evaluate(() => document.querySelector('th.r-kol-tj').getBoundingClientRect().width >= 300));
  const kartHref = await side.getAttribute('#r-vis-kart', 'href');
  sjekk('«Vis i datakart» velger pakken og tar med resten (x=)', /^#\/datakart\?valgt=pakke:sfo-leder/.test(kartHref) && /x=.*pakke:skoleleder/.test(kartHref), kartHref);
  await bilde(side, 'RS12-samlet-tilgang');
  const csv = await lastNed(side, '#r-eksport-csv');
  sjekk('CSV: filnavn og kolonner', /\.csv$/.test(csv.navn) && /kan_delegeres_enkeltvis/.test(csv.innhold.split('\n')[0]), csv.navn + ' ' + csv.innhold.split('\n')[0]);
  sjekk('CSV: enkelttilgangen med kilden «Enkelttilgang»', csv.innhold.split('\n').some((l) => l.includes('nav_syfo_dialog') && l.includes('Enkelttilgang')));
  sjekk('CSV: ingen Skriv for nav_syfo_dialog fra enkelttilgangen', !csv.innhold.split('\n').some((l) => l.includes('nav_syfo_dialog') && l.includes('Enkelttilgang') && /write|Skriv/.test(l)));
  const json = await lastNed(side, '#r-eksport-json');
  const j = JSON.parse(json.innhold);
  sjekk('JSON: integrasjonsformat med urn for enkelttilgangen', /\.json$/.test(json.navn) && j.rolle && j.rolle.enkelttilganger.some((e) => e.urn === 'urn:altinn:resource:nav_syfo_dialog' && !e.handlinger.includes('write')), JSON.stringify(j.rolle || j).slice(0, 300));
  sjekk('JSON: tilgangene har kanDelegeresEnkeltvis', j.tilganger.every((t) => typeof t.kanDelegeresEnkeltvis === 'boolean'));
  const archi = await lastNed(side, '#r-eksport-archimate');
  const am = await side.evaluate((xml) => {
    const d = new DOMParser().parseFromString(xml, 'application/xml');
    if (d.querySelector('parsererror')) return { feil: 'ikke velformet' };
    const NS = 'http://www.opengroup.org/xsd/archimate/3.0/';
    const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
    const m = d.documentElement;
    const barn = (e, navn) => [...e.getElementsByTagNameNS(NS, navn)];
    const navnPa = (e) => (barn(e, 'name')[0] || {}).textContent || '';
    const el = Object.fromEntries(barn(m, 'element').map((e) => [e.getAttribute('identifier'), { type: e.getAttributeNS(XSI, 'type'), navn: navnPa(e), tekst: e.textContent }]));
    const rel = barn(m, 'relationship').map((e) => ({ type: e.getAttributeNS(XSI, 'type'), fra: e.getAttribute('source'), til: e.getAttribute('target'), tekst: e.textContent }));
    const ider = [...d.querySelectorAll('[identifier]')].map((e) => e.getAttribute('identifier'));
    const noder = new Set(barn(m, 'node').map((e) => e.getAttribute('identifier')));
    return { rot: m.localName, ns: m.namespaceURI, modell: navnPa(m), el, rel,
      iderOk: ider.every((i) => /^[A-Za-z_][A-Za-z0-9._-]*$/.test(i)) && new Set(ider).size === ider.length,
      refOk: rel.every((r) => el[r.fra] && el[r.til]) && barn(m, 'node').every((e) => el[e.getAttribute('elementRef')])
        && barn(m, 'connection').every((e) => noder.has(e.getAttribute('source')) && noder.has(e.getAttribute('target'))) };
  }, archi.innhold);
  sjekk('ArchiMate: .xml, velformet, model i ArchiMate-navnerommet, gyldige ID-er og referanser', /\.xml$/.test(archi.navn) && !am.feil && am.rot === 'model'
    && am.ns === 'http://www.opengroup.org/xsd/archimate/3.0/' && /^Samlet tilgang for Skoleleder/.test(am.modell) && am.iderOk && am.refOk, archi.navn + ' ' + JSON.stringify(am).slice(0, 300));
  const amTyper = am.el ? Object.values(am.el).map((e) => e.type) : [];
  sjekk('ArchiMate: aktør, rolle, pakker som Grouping, tjenester som ApplicationService', ['BusinessActor', 'BusinessRole', 'Grouping', 'ApplicationService'].every((t) => amTyper.includes(t))
    && amTyper.filter((t) => t === 'ApplicationService').length === Number((await tekst(side, '[data-tall="tjenester"] dd')).replace(/\s/g, '')), amTyper.join(','));
  const amSyfo = am.el ? Object.keys(am.el).find((id) => am.el[id].type === 'ApplicationService' && am.el[id].tekst.includes('nav_syfo_dialog')) : null;
  const amServ = (am.rel || []).filter((r) => r.type === 'Serving' && r.fra === amSyfo && am.el[r.til].type === 'BusinessRole' && /^Skoleleder/.test(am.el[r.til].navn));
  sjekk('ArchiMate: enkelttilgangen er Serving til rollen med handlingen Les og uten Skriv', amServ.length === 1 && /Les/.test(amServ[0].tekst) && !/Skriv|write/.test(amServ[0].tekst), JSON.stringify(amServ));
  sjekk('ArchiMate-knappen har aria-label og title, og formatet er forklart', (await side.getAttribute('#r-eksport-archimate', 'aria-label')) === 'Eksporter ArchiMate'
    && /ArchiMate/.test(await side.getAttribute('#r-eksport-archimate', 'title') || '') && /ArchiMate:/.test(await tekst(side, '.r-formater')));
  const word = await lastNed(side, '#r-eksport-word');
  sjekk('Word: .doc med tittel, obs-merket og tabellen', /\.doc$/.test(word.navn) && /Samlet tilgang/.test(word.innhold) && /Ikke en funksjon i Altinn/i.test(word.innhold) && word.innhold.includes('nav_syfo_dialog') && /Enkelttilgang/.test(word.innhold), word.navn);
  await side.click('#r-eksport-pdf');
  await side.waitForSelector('iframe.r-utskrift', { state: 'attached' });
  const pdf = await side.evaluate(() => document.querySelector('iframe.r-utskrift').contentDocument.body.innerText);
  sjekk('PDF: utskriftsdokument med rollen og tjenestene', /Samlet tilgang/.test(pdf) && /Skoleleder/.test(pdf) && /nav_syfo_dialog/.test(pdf));
  await side.click('#r-vis-kart');
  await side.waitForSelector('.kart-flate', { timeout: 15000 });
  await side.waitForTimeout(300);
  sjekk('«Vis i datakart» åpner kartet med valget', /valgt=pakke:sfo-leder/.test(await side.evaluate(() => location.hash)) && await side.getAttribute('#vb-kart', 'aria-current') === 'page');
  await side.goBack();
  await klar(side);
  sjekk('tilbake til samlet tilgang', /Samlet tilgang/.test(await tekst(side, '#innhold .h1')));

  // ---------- rapporter: én rolle, én skreddersydd pakke og hele arbeidsområdet ----------
  console.log('Rapporter (skriv ut og last ned)');
  const RS = require('./rapport-sjekk.js');
  const rapportModell = () => side.evaluate(async () => { const m = (await import(new URL('assets/rapport.js', document.baseURI).href)).aktivModell(); return { type: m.type, id: m.id, tittel: m.tittel, seksjoner: m.seksjoner.map((x) => x.tittel), rader: m.seksjoner.map((x) => (x.rader || []).length) }; });
  const rapportAlle = async (navn, type, id, aeoa, bildenavn, maa = '') => {
    await side.waitForSelector('#rapport-visning');
    const m = await rapportModell();
    if (maa) sjekk(`rapport ${type}: «${maa}» står i utskriftsvisningen`, (await tekst(side, '#rapport-dok')).includes(maa));
    sjekk(`rapport ${type}: modellen gjelder «${navn}» (${m.seksjoner.join(', ')})`, m.type === type && m.id === id && m.tittel === navn, JSON.stringify(m));
    const u = await RS.utskrift(side);
    sjekk(`rapport ${type}: utskriftsvisningen viser alle seksjonene, bunnteksten og «Data hentet …»`, u.length === 0, u.join('; '));
    if (bildenavn) await bilde(side, bildenavn, false);
    for (const f of await RS.lastNedAlle(side)) {
      const avvik = RS.sjekkFil(f.format, f.buf, { navn, aeoa });
      sjekk(`rapport ${type} ${f.format.toUpperCase()}: ${f.filnavn} har riktig signatur, navnet og æøå`, f.filnavn === `navigatoren-${type}-${id}.${f.format}` && avvik.length === 0, avvik.join('; ') || f.filnavn);
    }
    await side.keyboard.press('Escape');
    await side.waitForSelector('#rapport-visning', { state: 'detached' });
    return m;
  };
  sjekk('samlet: knappen «Skriv ut og last ned» står ved eksporten, og de gamle eksportknappene er beholdt', await side.isVisible('#r-rapport-rolle') && await side.isVisible('#r-eksport-pdf') && await side.isVisible('#r-eksport-word') && await side.isVisible('#r-eksport-archimate'));
  await side.click('#r-rapport-rolle');
  const mr = await rapportAlle('Skoleleder', 'egen-rolle', rid, 'Arbeidsområde', 'RS17-rapport-rolle', 'nav_syfo_dialog');
  sjekk('rapport egen rolle: kildene og tjenestene er med (også enkelttilgangen)', mr.seksjoner.includes('Kilder til tilgangen') && mr.seksjoner.includes('Tjenester og handlinger') && mr.rader[0] === 3);
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  sjekk('rollesiden: «Skriv ut og last ned» for den lagrede rollen', await side.isVisible('#r-rapport-rolle'));
  await gaa(side, `#/roller/${aid}`);
  const skrHref = await side.getAttribute('.r-skrliste a', 'href');
  const skrPid = skrHref.split('/').pop();
  await gaa(side, skrHref);
  await side.click('#r-rapport-pakke');
  const mp = await rapportAlle('Skoleleder standard', 'skreddersydd', skrPid, 'Arbeidsområde');
  sjekk('rapport skreddersydd pakke: tilgangene i pakken er med', mp.seksjoner[0] === 'Tilganger i pakken' && mp.rader[0] > 0, JSON.stringify(mp));
  await gaa(side, `#/roller/${aid}`);
  await side.click('#r-rapport-ws');
  const mw = await rapportAlle('Eksempel kommune – oppvekst', 'arbeidsomrade', aid, 'Skreddersydde', 'RS17-rapport-arbeidsomrade');
  sjekk('rapport hele arbeidsområdet: hver rolle og hver skreddersydde pakke har egen seksjon', mw.seksjoner.includes('Rolle: Skoleleder') && mw.seksjoner.includes('Tjenester og handlinger: Skoleleder')
    && mw.seksjoner.includes('Skreddersydd pakke: Skoleleder standard') && mw.seksjoner.includes('Roller'), mw.seksjoner.join(' | '));

  // ---------- RS13 deling ----------
  console.log('Deling, lesetilgang og redaktør');
  await gaa(side, `#/roller/${aid}`);
  await side.click('#r-del');
  await side.waitForSelector('#r-deldialog[open]');
  sjekk('deling: fokus på «Kopier lenke»', await side.evaluate(() => document.activeElement.id) === 'r-kopier-lenke');
  sjekk('deling: lenken gir bare lesetilgang', /lesetilgang/i.test(await tekst(side, '#r-deldialog')));
  const delt = await side.inputValue('#r-delingslenke');
  sjekk('deling: lenken har #/roller/delt/', /#\/roller\/delt\/[0-9a-f]{20}\.[A-Za-z0-9_-]{32}$/.test(delt), delt);
  await side.fill('#r-ny-redaktor', RED);
  await side.click('#r-inviter');
  await side.waitForFunction(() => document.querySelectorAll('#r-medlemmer li').length === 2);
  sjekk('deling: invitert redaktør er listet som Invitert', /Invitert/.test(await tekst(side, '#r-medlemmer li[data-status="invitert"]')) && /k\*\*\*@/.test(await tekst(side, '#r-medlemmer')));
  sjekk('deling: adressen vises maskert, ikke i klartekst', !(await tekst(side, '#r-deldialog')).includes(RED));
  sjekk('deling: eierens egen rad har ingen «Fjern» (som i skissen RS13)', /Eier/.test(await tekst(side, '#r-medlemmer li[data-status="eier"], #r-medlemmer li:first-child'))
    && (await side.$$eval('#r-medlemmer li:first-child button', (b) => b.length)) === 0, await tekst(side, '#r-medlemmer li:first-child'));
  await bilde(side, 'RS13-deling', false);
  await side.keyboard.press('Escape');
  await side.waitForSelector('#r-deldialog', { state: 'detached' });
  sjekk('Escape lukker dialogen og fokus går tilbake til «Del arbeidsområdet»', await side.evaluate(() => document.activeElement.id) === 'r-del');

  // ---------- RS14 lesevisning i en annen kontekst ----------
  const k2 = await nyKontekst();
  const les = await k2.newPage();
  lytt(les, 'les');
  await les.goto(delt);
  await klar(les);
  sjekk('lesevisning: banner om delingslenken (kan ikke endre)', /delingslenke/.test(await tekst(les, '.r-banner')) && /ikke endre/.test(await tekst(les, '.r-banner')));
  sjekk('lesevisning: toppfeltet sier «Lesetilgang»', /Lesetilgang/.test(await tekst(les, '#roller-konto')));
  sjekk('lesevisning: ingen endringsknapper', !(await finnes(les, '#r-ny-rolle, #r-lagre-rolle, #r-del, #r-slett-rolle, a[href$="/innstillinger"], a[href$="/logg"], .r-fane[href$="/logg"]')));
  sjekk('lesevisning: rollen med seksjonen Enkelttilganger', /Skoleleder/.test(await tekst(les, '#r-les-h1')) && /Enkelttilganger \(1\)/.test(await tekst(les, '.r-lesdetalj')) && /Meldinger om sykefraværsoppfølging/.test(await tekst(les, '.r-lesdetalj')));
  sjekk('lesevisning: ingen nøkkel lagret i nettleseren', await les.evaluate(() => !localStorage.getItem('navigator-roller-nokkel')));
  sjekk('lesevisning: navn, logo, tittel og bunntekst', (await merkevare(les)).length === 0, (await merkevare(les)).join(', '));
  await bilde(les, 'RS14-lesevisning');
  const skriv = await les.evaluate(async ([a, tok]) => (await fetch(`api/arbeidsomrade/${a}/roller`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Delingslenke': tok }, body: '{"navn":"x"}' })).status,
    [aid, delt.split('/delt/')[1]]);
  sjekk('lesevisning: skriving med delingslenken avvises', skriv === 401 || skriv === 403, String(skriv));
  await les.click('#r-se-samlet');
  await les.waitForFunction(() => location.hash.endsWith('/samlet'));
  await klar(les);
  sjekk('lesevisning: samlet tilgang virker', /Samlet tilgang/.test(await tekst(les, '#innhold .h1')) && await finnes(les, 'tr[data-tjeneste="nav_syfo_dialog"]'));
  const csvLes = await lastNed(les, '#r-eksport-csv');
  sjekk('lesevisning: CSV-eksport virker', csvLes.innhold.includes('nav_syfo_dialog'));
  const archiLes = await lastNed(les, '#r-eksport-archimate');
  sjekk('lesevisning: ArchiMate-eksport virker', /\.xml$/.test(archiLes.navn) && archiLes.innhold.includes('nav_syfo_dialog') && archiLes.innhold.includes('xsi:type="ApplicationService"'));
  await les.click('#r-rapport-rolle');
  await les.waitForSelector('#rapport-visning');
  const lesPdf = (await RS.lastNedAlle(les, ['pdf']))[0];
  sjekk('lesevisning: rapporten for rollen kan lastes ned som PDF', RS.sjekkFil('pdf', lesPdf.buf, { navn: 'Skoleleder' }).length === 0 && /^navigatoren-egen-rolle-/.test(lesPdf.filnavn), lesPdf.filnavn);
  await les.keyboard.press('Escape');
  await les.goBack();
  await klar(les);
  await les.click('#r-rapport-ws');
  await les.waitForSelector('#rapport-visning');
  const lesOdt = (await RS.lastNedAlle(les, ['odt']))[0];
  sjekk('lesevisning: rapporten for hele arbeidsområdet kan lastes ned (ODT)', RS.sjekkFil('odt', lesOdt.buf, { navn: 'Skoleleder' }).length === 0, lesOdt.filnavn);
  await les.keyboard.press('Escape');

  // ---------- redaktør via invitasjon ----------
  const k4 = await nyKontekst();
  const red = await k4.newPage();
  lytt(red, 'redaktør');
  const tInv = lenkeTil(RED);
  sjekk('invitasjonen er sendt på e-post', !!tInv);
  await red.goto(BASIS + '/#/roller/inn/' + tInv);
  await red.waitForFunction((a) => location.hash === '#/roller/' + a, aid);
  await klar(red);
  sjekk('redaktøren åpner arbeidsområdet og er Redaktør', /Redaktør/.test(await tekst(red, '#roller-konto')) && /k\*\*\*@/.test(await tekst(red, '#roller-konto')));
  await gaa(red, `#/roller/${aid}/rolle/${rid}`);
  await red.fill('#r-rolle-behov', 'Rektor i grunnskolen med personalansvar, SFO og tilsyn.');
  await red.click('#r-lagre-rolle');
  await red.waitForFunction(() => /Sist lagret/.test(document.querySelector('#r-rolle-status').textContent));
  sjekk('redaktøren kan endre rollen', /k\*\*\*@/.test(await tekst(red, '#r-rolle-status')));

  // ---------- RS15 endringslogg ----------
  console.log('Endringslogg, innstillinger og Altinn 2');
  await gaa(side, `#/roller/${aid}/logg`);
  const logg = await tekst(side, '#r-loggtabell tbody');
  sjekk('loggen: endringer med maskert adresse og enkelttilgang', /k\*\*\*@/.test(logg) && /p\*\*\*@/.test(logg) && /enkelttilgang/i.test(logg) && !logg.includes(EIER), logg.slice(0, 300));
  await side.click('#r-loggfilter-deling');
  const dl = await side.$$eval('#r-loggtabell tbody tr', (l) => l.map((x) => x.dataset.type));
  sjekk('loggfilter «Deling og redaktører»', dl.length > 0 && dl.every((t) => /^(redaktor|deling|eier|arbeidsomrade)/.test(t)), dl.join(','));
  await side.click('#r-loggfilter-alle');
  await bilde(side, 'RS15-endringslogg');
  const lcsv = await lastNed(side, '#r-logg-csv');
  sjekk('loggen kan eksporteres som CSV', /\.csv$/.test(lcsv.navn) && lcsv.innhold.split('\n').length > 3);

  // ---------- RS16 innstillinger og Altinn 2 ----------
  await gaa(side, `#/roller/${aid}/innstillinger`);
  sjekk('innstillinger: Altinn 2 er av', !(await side.isChecked('#r-vis-a2')));
  await bilde(side, 'RS16-innstillinger');
  await side.check('#r-vis-a2');
  await side.waitForFunction(() => localStorage.getItem('navigator-versjon') === 'begge');
  await klar(side);
  sjekk('Altinn 2 på: lagres som «begge»', await side.isChecked('#r-vis-a2'));
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  await side.click('#r-legg-til-rolle');
  await side.fill('#r-rollesok-felt', 'Taushetsbelagt post - oppvekst');
  await side.waitForSelector('#r-sek-roller .r-treff button');
  await side.click('#r-sek-roller .r-treff button');
  await side.fill('#r-enkeltsok', 'Correspondence Sanity PROD');
  await side.waitForSelector('#r-enkelttreff button');
  await side.click('#r-enkelttreff button');
  await side.waitForSelector('#r-enkeltliste [data-tjeneste="acn-migratedcorrespondence-3008-102"]');
  await side.click('#r-lagre-rolle');
  await side.waitForFunction(() => /Sist lagret/.test(document.querySelector('#r-rolle-status').textContent));
  await klar(side);
  sjekk('Altinn 2 på: Altinn 2-rolle og migrert tjeneste lagret', /Taushetsbelagt post/.test(await tekst(side, '#r-sek-roller')) && await finnes(side, '#r-enkeltliste [data-tjeneste="acn-migratedcorrespondence-3008-102"]'));
  await gaa(side, `#/roller/${aid}/rolle/${rid}/samlet`);
  sjekk('Altinn 2 på: samlet tilgang tar med den migrerte tjenesten', await finnes(side, 'tr[data-tjeneste="acn-migratedcorrespondence-3008-102"]'));
  // En felles skreddersydd pakke med bare den migrerte Altinn 2-tjenesten (lagret med Altinn 2 på), til søkene under.
  const a2pakke = await side.evaluate(async ([a, r]) => {
    const hoder = { 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel'), Accept: 'application/json', 'Content-Type': 'application/json' };
    const ws = await (await fetch(`api/arbeidsomrade/${a}?versjon=begge`, { headers: hoder })).json();
    const e = ws.roller.find((x) => x.id === r).enkelttilganger.find((x) => x.tjeneste === 'acn-migratedcorrespondence-3008-102');
    const svar = await fetch(`api/arbeidsomrade/${a}/pakker?versjon=begge`, { method: 'POST', headers: hoder,
      body: JSON.stringify({ navn: 'Fellespakke for gammel post', beskrivelse: 'Brukes i testen av søk.', tilganger: [{ tjeneste: e.tjeneste, handlinger: e.handlinger, kilde: 'enkelttilgang' }] }) });
    return svar.status === 201 ? (await svar.json()).pakke : 'status ' + svar.status;
  }, [aid, rid]);
  sjekk('Altinn 2 på: skreddersydd pakke med Altinn 2-tjeneste lagret', /^[A-Za-z0-9_-]+$/.test(a2pakke) && !/^status/.test(a2pakke), a2pakke);
  /** Antall roller og skreddersydde pakker i oversikten som søkene treffer. */
  const oversiktSok = async (q) => {
    await side.fill('#r-rollesok', q);
    await side.fill('#r-skrsok', q);
    return { roller: await side.$$eval('#r-rolleliste [data-rolle]', (l) => l.length), pakker: await side.$$eval('#r-skrliste [data-pakke]', (l) => l.length) };
  };
  await gaa(side, `#/roller/${aid}`);
  for (const q of ['Taushetsbelagt', 'Correspondence Sanity']) {
    const n = await oversiktSok(q);
    sjekk(`Altinn 2 på: søket i oversikten finner rollen på «${q}»`, n.roller === 1, JSON.stringify(n));
  }
  const nSkrA2 = await oversiktSok('Correspondence Sanity');
  sjekk('Altinn 2 på: søket i de skreddersydde pakkene finner pakken på Altinn 2-tjenesten', nSkrA2.pakker === 1, JSON.stringify(nSkrA2));
  await gaa(side, `#/roller/${aid}/innstillinger`);
  await side.uncheck('#r-vis-a2');
  await side.waitForFunction(() => localStorage.getItem('navigator-versjon') === '3');
  await gaa(side, `#/roller/${aid}/rolle/${rid}/samlet`);
  sjekk('Altinn 2 av: samlet tilgang uten den migrerte tjenesten', !(await finnes(side, 'tr[data-tjeneste="acn-migratedcorrespondence-3008-102"]')) && !/Altinn 2|Taushetsbelagt/.test(await tekst(side, '#innhold')));
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  const a2spor = /Taushetsbelagt|Correspondence Sanity|acn-migratedcorrespondence|Post\/arkiv|skjult|migrert fra Altinn 2/;
  sjekk('Altinn 2 av: lagrede Altinn 2-valg vises ikke i noen form i rolleredigeringen', !a2spor.test(await side.evaluate(() => document.querySelector('#innhold').innerText))
    && !(await finnes(side, '#r-enkeltliste [data-tjeneste="acn-migratedcorrespondence-3008-102"]')), await tekst(side, '#r-sek-roller'));
  await side.fill('#r-rolle-behov', 'Rektor i grunnskolen med personalansvar og ansvar for SFO. Endret med Altinn 2 av.');
  await side.click('#r-lagre-rolle');
  await side.waitForFunction(() => /Sist lagret/.test(document.querySelector('#r-rolle-status').textContent));
  await klar(side);
  sjekk('Altinn 2 av: lagring virker og viser fortsatt ingen Altinn 2-valg', !a2spor.test(await side.evaluate(() => document.querySelector('#innhold').innerText)));
  await gaa(side, `#/roller/${aid}`);
  sjekk('Altinn 2 av: ingen Altinn 2-spor i oversikten over roller', !a2spor.test(await side.evaluate(() => document.querySelector('#innhold').innerText)));
  // Søkene skal ikke treffe på Altinn 2-titler når Altinn 2 er av, selv om valgene er lagret i rollen og pakken.
  for (const q of ['Taushetsbelagt', 'Correspondence Sanity', 'acn-migratedcorrespondence']) {
    const n = await oversiktSok(q);
    sjekk(`Altinn 2 av: søket i oversikten treffer ikke Altinn 2 («${q}»)`, n.roller === 0 && n.pakker === 0, JSON.stringify(n));
  }
  const nVanlig = await oversiktSok('gammel post');
  sjekk('Altinn 2 av: søket finner fortsatt den skreddersydde pakken på navnet', nVanlig.pakker === 1, JSON.stringify(nVanlig));
  await side.fill('#r-rollesok', '');
  await side.fill('#r-skrsok', '');
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  await side.click('#r-vis-eksisterende');
  await side.fill('#r-eks-sok', 'Correspondence Sanity');
  sjekk('Altinn 2 av: «Legg til eksisterende» treffer ikke pakken på Altinn 2-tjenesten', !(await finnes(side, `#r-eks-treff [data-pakke="${a2pakke}"]`)));
  await side.fill('#r-eks-sok', 'gammel post');
  sjekk('Altinn 2 av: «Legg til eksisterende» finner pakken på navnet', await finnes(side, `#r-eks-treff [data-pakke="${a2pakke}"]`));
  await side.fill('#r-eks-sok', '');
  await side.click('#r-legg-til-rolle');
  await side.fill('#r-rollesok-felt', 'Taushetsbelagt post');
  await side.waitForSelector('#r-sek-roller .r-treffliste li');
  sjekk('Altinn 2 av: «Legg til Altinn-rolle» finner ikke Altinn 2-roller', !/Taushetsbelagt/.test(await tekst(side, '#r-sek-roller .r-treffliste')), await tekst(side, '#r-sek-roller .r-treffliste'));
  await side.press('#r-rollesok-felt', 'Escape');
  await side.fill('#r-enkeltsok', 'Correspondence Sanity');
  await side.waitForSelector('#r-enkelttreff li');
  sjekk('Altinn 2 av: søket etter enkelttilganger finner ikke migrerte Altinn 2-tjenester', !(await finnes(side, '#r-enkelttreff button')) && !/Correspondence Sanity/.test(await tekst(side, '#r-enkelttreff')), await tekst(side, '#r-enkelttreff'));
  await side.fill('#r-enkeltsok', '');
  await gaa(side, `#/roller/${aid}`);
  await gaa(side, `#/roller/${aid}/logg`);
  sjekk('Altinn 2 av: endringsloggen nevner ikke Altinn 2-valgene', !a2spor.test(await side.evaluate(() => document.querySelector('#innhold').innerText)));
  await gaa(side, `#/roller/${aid}/innstillinger`);
  await side.check('#r-vis-a2');
  await side.waitForFunction(() => localStorage.getItem('navigator-versjon') === 'begge');
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  sjekk('Altinn 2 på igjen: serveren har beholdt valgene, også etter lagring med Altinn 2 av', /Taushetsbelagt post/.test(await tekst(side, '#r-sek-roller'))
    && await finnes(side, '#r-enkeltliste [data-tjeneste="acn-migratedcorrespondence-3008-102"]'));
  sjekk('testpakken for søk er slettet igjen', await side.evaluate(async ([a, p]) => (await fetch(`api/arbeidsomrade/${a}/pakker/${p}?versjon=begge`,
    { method: 'DELETE', headers: { 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel'), Accept: 'application/json' } })).ok, [aid, a2pakke]));
  // Ulagret utkast med et Altinn 2-valg: når Altinn 2 slås av i Innstillinger i toppfeltet, vises det ikke og sendes ikke.
  await side.click('#r-legg-til-rolle');
  await side.fill('#r-rollesok-felt', 'Post/arkiv');
  await side.waitForSelector('#r-sek-roller .r-treff button');
  await side.click('#r-sek-roller .r-treff button');
  sjekk('Altinn 2 på: ulagret Altinn 2-rolle i utkastet', /Post\/arkiv/.test(await tekst(side, '#r-sek-roller')));
  await side.click('#innst-knapp');
  await side.evaluate(() => { const b = document.querySelector('#a2-bryter'); if (b && b.checked) b.click(); else document.querySelector('#innst-panel input[name="versjon"][value="3"]').click(); });
  await side.keyboard.press('Escape');
  await side.waitForFunction(() => localStorage.getItem('navigator-versjon') === '3');
  await klar(side);
  sjekk('Altinn 2 av: ulagret Altinn 2-valg i utkastet vises ikke', !a2spor.test(await side.evaluate(() => document.querySelector('#innhold').innerText)) && !/Post\/arkiv/.test(await tekst(side, '#r-sek-roller')), await tekst(side, '#r-sek-roller'));
  await side.click('#r-lagre-rolle');
  await side.waitForFunction(() => /Sist lagret/.test(document.querySelector('#r-rolle-status').textContent));
  const lagretRoller = await side.evaluate(async ([a, r]) => (await (await fetch(`api/arbeidsomrade/${a}?versjon=begge`, { headers: { 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel') } })).json()).roller.find((x) => x.id === r).altinnRoller, [aid, rid]);
  sjekk('Altinn 2 av: lagring sender ikke det skjulte utkastvalget, men beholder det lagrede', !lagretRoller.includes('a0236') && lagretRoller.length >= 1, JSON.stringify(lagretRoller));
  // Søketreff og pakkedata som ble hentet mens Altinn 2 var på, skal ikke bli stående når Altinn 2 slås av i samme utkast.
  const a2Panel = async (paa) => {
    await side.click('#innst-knapp');
    await side.evaluate((p) => { const b = document.querySelector('#a2-bryter'); if (b) { if (b.checked !== p) b.click(); } else document.querySelector(`#innst-panel input[name="versjon"][value="${p ? 'begge' : '3'}"]`).click(); }, paa);
    await side.keyboard.press('Escape');
    await side.waitForFunction((v) => localStorage.getItem('navigator-versjon') === v, paa ? 'begge' : '3');
    await klar(side);
  };
  const A2TJ = 'acn-migratedcorrespondence-3008-102';
  await a2Panel(true);
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  await side.fill('#r-enkeltsok', 'Correspondence Sanity');
  await side.waitForFunction(() => /Correspondence Sanity/.test(document.querySelector('#r-enkelttreff').textContent));
  sjekk('Altinn 2 på: søket etter enkelttilganger finner den migrerte tjenesten', true);
  await a2Panel(false);
  await side.waitForFunction(() => document.querySelector('#r-enkelttreff li'));
  sjekk('Altinn 2 slått av i utkastet: søket etter enkelttilganger kjøres på nytt uten Altinn 2', (await side.inputValue('#r-enkeltsok')) === 'Correspondence Sanity'
    && !/Correspondence Sanity/.test(await tekst(side, '#r-enkelttreff')), await tekst(side, '#r-enkelttreff'));
  // Et sent svar på et søk som ble sendt mens Altinn 2 var på, skal ikke skrive Altinn 2-treff inn i utkastet etter at
  // Altinn 2 er slått av – heller ikke når siden tegnes på nytt (her: «Gjelder for» endres) etter at svaret kom.
  const gjelderFor = async (v) => {
    await side.click('#innst-knapp');
    await side.click(`#innst-panel input[name="for"][value="${v}"]`);
    await side.keyboard.press('Escape');
    await klar(side);
  };
  const forsink = async (rute) => { await new Promise((ok) => setTimeout(ok, 1500)); await rute.continue(); };
  const sentSok = async (feltId, treffId, q) => {
    await side.fill(feltId, '');
    await a2Panel(true);
    await side.route(/api\/(enkelttilganger|sok)\?.*versjon=begge/, forsink);
    await side.fill(feltId, q);
    await a2Panel(false);
    await side.waitForTimeout(2200);
    await side.unroute(/api\/(enkelttilganger|sok)\?.*versjon=begge/, forsink);
    const rett = await tekst(side, treffId);
    await gjelderFor('virksomhet');
    const etter = await tekst(side, treffId);
    await gjelderFor('alle');
    return [rett, etter];
  };
  const [sentEnk1, sentEnk2] = await sentSok('#r-enkeltsok', '#r-enkelttreff', 'Sanity PROD');
  sjekk('Altinn 2 slått av mens søket etter enkelttilganger ventet: sent svar gir ikke Altinn 2-treff', !/Correspondence Sanity/.test(sentEnk1 + sentEnk2), sentEnk1 + ' | ' + sentEnk2);
  await side.fill('#r-enkeltsok', '');
  await a2Panel(true);
  await gaa(side, `#/roller/${aid}/pakke/ny`);
  await side.selectOption('#r-velg-omrade', 'forhold-ved-virksomheten');
  await klar(side);
  await side.click('#r-apne-aksjer-og-eierforhold');
  await side.waitForSelector('.r-grupper [data-tjeneste="brg-migratedcorrespondence-5640-2021"]');
  await side.fill('#r-velg-sok', 'Tidligere melding');
  await side.waitForTimeout(200);
  sjekk('Altinn 2 på: søket i pakkens tjenester finner Altinn 2-tjenesten', await finnes(side, '.r-grupper [data-tjeneste="brg-migratedcorrespondence-5640-2021"]'));
  const hodeA2 = await tekst(side, '.r-gruppe-hode');
  await side.click('#r-fane-tjenester');
  await side.fill('#r-velg-tjsok', 'Correspondence Sanity');
  await side.waitForFunction(() => /Correspondence Sanity/.test(document.querySelector('#r-velg-treff').textContent));
  sjekk('Altinn 2 på: tjenestesøket i pakken finner den migrerte tjenesten', true);
  await a2Panel(false);
  await side.waitForFunction(() => document.querySelector('#r-velg-treff li'));
  sjekk('Altinn 2 slått av i pakkeutkastet: tjenestesøket kjøres på nytt uten Altinn 2', (await side.inputValue('#r-velg-tjsok')) === 'Correspondence Sanity'
    && !/Correspondence Sanity/.test(await tekst(side, '#r-velg-treff')), await tekst(side, '#r-velg-treff'));
  const [sentTj1, sentTj2] = await sentSok('#r-velg-tjsok', '#r-velg-treff', 'Correspondence Sanity');
  sjekk('Altinn 2 slått av mens tjenestesøket i pakken ventet: sent svar gir ikke Altinn 2-treff', !/Correspondence Sanity/.test(sentTj1 + sentTj2), sentTj1 + ' | ' + sentTj2);
  await side.fill('#r-velg-tjsok', '');
  await a2Panel(false);
  await side.click('#r-fane-pakker');
  await side.waitForSelector('.r-gruppe-hode');
  await side.waitForTimeout(200);
  sjekk('Altinn 2 slått av i pakkeutkastet: søket i pakkens tjenester treffer ikke Altinn 2-tjenesten', !(await finnes(side, `.r-grupper [data-tjeneste="brg-migratedcorrespondence-5640-2021"]`))
    && !/Tidligere melding/.test(await tekst(side, '.r-grupper')), await tekst(side, '.r-grupper'));
  await side.fill('#r-velg-sok', '');
  await side.waitForTimeout(200);
  const hodeA3 = await tekst(side, '.r-gruppe-hode');
  sjekk('Altinn 2 slått av i pakkeutkastet: pakken teller bare tjenester uten Altinn 2', /\b2 tjenester\b/.test(hodeA3) && !/\b3 tjenester\b/.test(hodeA3) && (await side.$$eval('.r-grupper .r-tjrad', (l) => l.length)) === 2, hodeA3 + ' | ' + hodeA2);
  await gaa(side, `#/roller/${aid}`);
  for (const [navn, h] of [['arbeidsområdet', `#/roller/${aid}`], ['rolle', `#/roller/${aid}/rolle/${rid}`], ['samlet tilgang', `#/roller/${aid}/rolle/${rid}/samlet`],
    ['endringslogg', `#/roller/${aid}/logg`], ['innstillinger', `#/roller/${aid}/innstillinger`], ['ukjent rolle (feilside)', `#/roller/${aid}/rolle/rfinnesikke`]]) {
    await gaa(side, h);
    const avvik = await merkevare(side);
    sjekk(`${navn}: navn, logo, tittel og bunntekst`, avvik.length === 0, avvik.join(', '));
  }

  // ---------- RS17 bekreftelser ----------
  console.log('Bekreftelser, fornyet lenke, tema og tastatur');
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  await side.click('#r-slett-rolle');
  await side.waitForSelector('dialog.r-bekreft[open]');
  sjekk('slett rolle: dialog med fokus på Avbryt', await side.evaluate(() => document.activeElement.id) === 'r-b-avbryt' && /Slette rollen Skoleleder/.test(await tekst(side, 'dialog.r-bekreft h2')));
  sjekk('slett rolle: sier at den skreddersydde pakken ikke slettes', /Skoleleder standard/.test(await tekst(side, 'dialog.r-bekreft')));
  sjekk('slett rolle: ingen «null» i dialogteksten', !/null/.test(await tekst(side, 'dialog.r-bekreft')), await tekst(side, 'dialog.r-bekreft'));
  await bilde(side, 'RS17-bekreftelse', false);
  await side.keyboard.press('Escape');
  await side.waitForSelector('dialog.r-bekreft', { state: 'detached' });
  sjekk('Escape avbryter, rollen finnes fortsatt, fokus tilbake på knappen', /\/rolle\/r/.test(await side.evaluate(() => location.hash)) && await side.evaluate(() => document.activeElement.id) === 'r-slett-rolle');
  // Ulagrede endringer → bekreftelse ved navigering bort.
  await side.fill('#r-rolle-navn', 'Skoleleder 2');
  await side.click('.r-smuler a');
  await side.waitForSelector('dialog.r-bekreft[open]');
  sjekk('ulagrede endringer: bekreftelse før du forlater rollen', /Forkaste endringene/.test(await tekst(side, 'dialog.r-bekreft')));
  sjekk('ulagrede endringer: ingen «null» i dialogteksten', !/null/.test(await tekst(side, 'dialog.r-bekreft')), await tekst(side, 'dialog.r-bekreft'));
  await side.click('#r-b-avbryt');
  sjekk('ulagrede endringer: Avbryt blir på siden', /\/rolle\/r/.test(await side.evaluate(() => location.hash)) && await side.inputValue('#r-rolle-navn') === 'Skoleleder 2');
  await side.click('.r-smuler a');
  await side.click('#r-b-ok');
  await side.waitForFunction((a) => location.hash === '#/roller/' + a, aid);
  await klar(side);
  sjekk('ulagrede endringer forkastes ved «Forlat siden»', /Skoleleder/.test(await tekst(side, '[data-rolle] h2')) && !/Skoleleder 2/.test(await tekst(side, '#innhold')));
  // Forny delingslenken
  await side.click('#r-del');
  await side.waitForSelector('#r-deldialog[open]');
  await side.click('#r-forny-lenke');
  await side.waitForSelector('dialog.r-bekreft[open]');
  await side.click('#r-b-ok');
  await side.waitForFunction((g) => document.querySelector('#r-delingslenke') && document.querySelector('#r-delingslenke').value !== g, delt);
  const ny = await side.inputValue('#r-delingslenke');
  sjekk('ny delingslenke etter fornying', ny !== delt);
  await side.keyboard.press('Escape');
  await les.goto(delt.replace('#/roller', '#/roller') + '/rolle/' + rid);
  await les.reload();
  await klar(les);
  sjekk('gammel delingslenke: forklaring om at den er fornyet', /fornyet/i.test(await tekst(les, '#innhold')), await tekst(les, '#innhold .h1'));
  await les.goto(ny);
  await klar(les);
  sjekk('ny delingslenke virker', /Skoleleder/.test(await tekst(les, '#innhold')));
  sjekk('lesevisning med Altinn 2 av: ingen Altinn 2-valg', !/Taushetsbelagt|Correspondence Sanity|Post\/arkiv|skjult/.test(await les.evaluate(() => document.querySelector('#innhold').innerText)));
  await k2.close();

  // ---------- tema ----------
  for (const tema of ['skog', 'kontrollrom', 'petrol']) {
    await side.click('#innst-knapp');
    await side.evaluate((t) => document.querySelector(`#innst-panel input[name="tema"][value="${t}"]`).click(), tema);
    await side.keyboard.press('Escape');
    await side.waitForTimeout(100);
    const farge = await side.evaluate(() => {
      const c = document.querySelector('.r-chip.r-pakke');
      const v = getComputedStyle(document.documentElement).getPropertyValue('--accentSoft').trim();
      const tmp = document.createElement('i'); tmp.style.color = v; document.body.append(tmp); const fasit = getComputedStyle(tmp).color; tmp.remove();
      return { bg: getComputedStyle(c).backgroundColor, fasit, tema: document.documentElement.dataset.tema || 'petrol' };
    });
    sjekk(`tema ${tema}: pakkebrikkene følger temaet`, farge.bg === farge.fasit && farge.tema === tema, JSON.stringify(farge));
    if (tema === 'kontrollrom') await bilde(side, 'RS07-tema-kontrollrom', false);
  }

  // ---------- tastatur i oversikten ----------
  await side.focus('#r-ny-rolle');
  await side.keyboard.press('Enter');
  await side.waitForFunction(() => location.hash.endsWith('/rolle/ny'));
  await klar(side);
  sjekk('tastatur: Enter på «Ny rolle» åpner skjemaet med fokus på overskriften', await side.evaluate(() => document.activeElement.classList.contains('h1')));
  await side.goBack();
  await klar(side);

  // ---------- skreddersydde pakker felles for arbeidsområdet ----------
  console.log('Skreddersydd pakke uten rolle, søk på tvers av roller');
  await gaa(side, `#/roller/${aid}`);
  sjekk('oversikt: hjelpeteksten sier at pakkene kan brukes i alle roller', /kan brukes i alle roller/.test(await tekst(side, '.r-sidekolonne')), await tekst(side, '.r-sidekolonne'));
  await side.click('#r-ny-skr-felles');
  await side.waitForFunction((a) => location.hash === `#/roller/${a}/pakke/ny`, aid);
  await klar(side);
  sjekk('ny pakke uten rolle: ingen «For rollen …», felles ingress', !(await finnes(side, '.r-redhode .r-overlinje')) && /én gang for arbeidsområdet/.test(await tekst(side, '.r-redhode')), await tekst(side, '.r-redhode'));
  sjekk('ny pakke uten rolle: «Når du lagrer» sier at den ikke legges til noen rolle', /uten å legges til noen rolle/.test(await tekst(side, '.r-ipakken')), await tekst(side, '.r-ipakken'));
  await side.fill('#r-pakke-navn', 'Felles lederstøtte');
  await side.fill('#r-pakke-beskrivelse', 'Laget fra oversikten, uten rolle.');
  await side.selectOption('#r-velg-omrade', 'oppvekst-og-utdanning');
  await side.waitForSelector('#r-apne-skoleleder');
  await side.click('#r-apne-skoleleder');
  await side.waitForSelector('.r-gruppe [data-kilde="pakke:skoleleder"]');
  for (const id of await side.$$eval('.r-gruppe [data-kilde="pakke:skoleleder"] .r-avkryss:not([disabled])', (x) => x.slice(0, 2).map((b) => b.id))) await side.check('#' + id);
  await side.waitForTimeout(150);
  await side.click('#r-lagre-pakke');
  await side.waitForFunction((a) => location.hash === '#/roller/' + a, aid);
  await klar(side);
  const skrSide = await tekst(side, '#r-skrliste');
  sjekk('pakken uten rolle står i oversikten og brukes ikke i noen rolle', /Felles lederstøtte/.test(skrSide) && /brukes ikke i noen rolle/.test(await tekst(side, '#r-skrliste li:first-child')), skrSide);
  sjekk('oversikten: «Skreddersydde pakker (2)»', /\(2\)/.test(await tekst(side, '#r-skr-t')));
  await side.fill('#r-skrsok', 'lederstøtte');
  sjekk('søk i oversikten filtrerer på navn', (await side.$$eval('#r-skrliste > li[data-pakke]', (l) => l.length)) === 1 && /Felles lederstøtte/.test(await tekst(side, '#r-skrliste')));
  sjekk('søk i oversikten: statusmelding med antall', /1 pakke av 2/.test(await tekst(side, '#r-skrsok-status')), await tekst(side, '#r-skrsok-status'));
  // Søk på en tjenestetittel som bare står i pakkens tilganger (ikke i navnet eller beskrivelsen).
  const fellesTjTittel = await side.evaluate(async (a) => {
    const w = await (await fetch(`api/arbeidsomrade/${a}`, { headers: { 'X-Nokkel': localStorage.getItem('navigator-roller-nokkel') } })).json();
    const p = w.pakker.find((x) => x.navn === 'Felles lederstøtte');
    return w.oppslag.tjenester[p.tilganger[0].tjeneste].tittel;
  }, aid);
  sjekk('tjenestetittelen står ikke i pakkenavnet', !/lederstøtte|laget fra oversikten/i.test(fellesTjTittel), fellesTjTittel);
  await side.fill('#r-skrsok', fellesTjTittel);
  sjekk('søk i oversikten finner på tjenestetittel', /Felles lederstøtte/.test(await tekst(side, '#r-skrliste')), `${fellesTjTittel}: ${await tekst(side, '#r-skrliste')}`);
  await side.fill('#r-skrsok', 'finnesikkexyz');
  sjekk('søk i oversikten uten treff', /Ingen skreddersydde pakker passer/.test(await tekst(side, '#r-skrliste')));
  await side.fill('#r-skrsok', '');
  // Ny rolle: finn pakken laget i en annen rolle og pakken uten rolle med søket i «Legg til eksisterende».
  await side.click('#r-ny-rolle');
  await klar(side);
  await side.fill('#r-rolle-navn', 'Assistent');
  sjekk('rolleredigeringen har ingen <select> for eksisterende pakker', !(await finnes(side, '#r-velg-eksisterende')) && !(await finnes(side, '#r-sek-skr select')));
  await side.click('#r-vis-eksisterende');
  sjekk('«Legg til eksisterende» åpner søket med fokus i feltet', await side.evaluate(() => document.activeElement.id === 'r-eks-sok') && await side.getAttribute('#r-vis-eksisterende', 'aria-expanded') === 'true');
  sjekk('søkefeltet har etikett, listen har navn', /Søk i arbeidsområdets skreddersydde pakker/.test(await tekst(side, 'label[for="r-eks-sok"]')) && !!(await side.getAttribute('#r-eks-treff', 'aria-label')));
  sjekk('uten søk vises alle pakkene i arbeidsområdet (2)', (await side.$$eval('#r-eks-treff li[data-pakke]', (l) => l.length)) === 2 && /2 pakker kan legges til/.test(await tekst(side, '#r-eks-status')), await tekst(side, '#r-eks-status'));
  await side.fill('#r-eks-sok', 'skoleleder standard');
  sjekk('søket finner pakken laget i en annen rolle, med hvilke roller som bruker den', /Skoleleder standard/.test(await tekst(side, '#r-eks-treff')) && /brukes i 1 rolle \(Skoleleder\)/.test(await tekst(side, '#r-eks-treff')), await tekst(side, '#r-eks-treff'));
  await side.fill('#r-eks-sok', fellesTjTittel);
  sjekk('«Legg til eksisterende» finner på tjenestetittel', /Felles lederstøtte/.test(await tekst(side, '#r-eks-treff')), await tekst(side, '#r-eks-treff'));
  await side.fill('#r-eks-sok', 'lederstøtte');
  sjekk('søket finner pakken uten rolle (felles)', (await side.$$eval('#r-eks-treff li[data-pakke]', (l) => l.length)) === 1 && /Felles for arbeidsområdet/.test(await tekst(side, '#r-eks-treff')), await tekst(side, '#r-eks-treff'));
  sjekk('statusmelding (aria-live) med antall treff', /1 pakke kan legges til/.test(await tekst(side, '#r-eks-status')) && await side.getAttribute('#r-eks-status', 'aria-live') === 'polite');
  await side.focus('#r-eks-sok');
  await side.keyboard.press('ArrowDown');
  await side.evaluate(() => { window.__skrMelding = document.querySelector('#r-skr-melding'); });
  sjekk('tastatur: pil ned går til «Legg til»', await side.evaluate(() => document.activeElement.getAttribute('aria-label')) === 'Legg til Felles lederstøtte i rollen');
  await side.keyboard.press('Enter');
  await side.waitForFunction(() => /Felles lederstøtte/.test(document.querySelector('#r-sek-skr .r-skrkort-rad')?.textContent || ''));
  await side.waitForFunction(() => /er lagt til i rollen/.test(document.querySelector('#r-skr-melding')?.textContent || ''));
  sjekk('pakken er lagt til rollen, med melding', /er lagt til i rollen/.test(await tekst(side, '#r-skr-melding')) && /\(1\)/.test(await tekst(side, '#r-sek-skr-t')));
  sjekk('meldingen står i den samme live-regionen som før (lages ikke på nytt)', await side.evaluate(() => window.__skrMelding === document.querySelector('#r-skr-melding')));
  sjekk('søket er tømt etter «Legg til», statusen viser pakkene som er igjen', await side.inputValue('#r-eks-sok') === '' && /1 pakke kan legges til/.test(await tekst(side, '#r-eks-status')), await tekst(side, '#r-eks-status'));
  sjekk('pakken står ikke lenger blant treffene', !/Felles lederstøtte/.test(await tekst(side, '#r-eks-treff')));
  await side.click('#r-lagre-rolle');
  await side.waitForFunction(() => /\/rolle\/r[0-9a-f]+$/.test(location.hash));
  await klar(side);
  const assistent = await side.evaluate(() => location.hash.split('/').pop());
  sjekk('rollen Assistent er lagret med den felles pakken', /Felles lederstøtte/.test(await tekst(side, '#r-sek-skr')) && /brukes i 1 rolle/.test(await tekst(side, '#r-sek-skr')), await tekst(side, '#r-sek-skr'));
  // Pakkens side uten rolle: «Brukes i roller (1)» og at den er felles.
  await gaa(side, `#/roller/${aid}`);
  // Søk på rollenavnet (står verken i pakkenavnet eller beskrivelsen): bare pakken som brukes i rollen Assistent.
  await side.fill('#r-skrsok', 'assistent');
  sjekk('søk i oversikten finner på rollenavn', (await side.$$eval('#r-skrliste > li[data-pakke]', (l) => l.length)) === 1 && /Felles lederstøtte/.test(await tekst(side, '#r-skrliste')), await tekst(side, '#r-skrliste'));
  await side.fill('#r-skrsok', '');
  await side.click('#r-skrliste a:text("Felles lederstøtte")');
  await side.waitForFunction(() => /\/pakke\/p[0-9a-f]+$/.test(location.hash));
  await klar(side);
  sjekk('pakkens side: brukes i 1 rolle, felles for arbeidsområdet', /Brukes i roller \(1\)/.test(await tekst(side, '.r-ipakken')) && /felles for arbeidsområdet/.test(await tekst(side, '.r-ipakken')), await tekst(side, '.r-ipakken'));
  // Rydd opp: slett rollen Assistent og pakken.
  await gaa(side, `#/roller/${aid}/rolle/${assistent}`);
  await side.click('#r-slett-rolle');
  await side.click('#r-b-ok');
  await side.waitForFunction((a) => location.hash === '#/roller/' + a, aid);
  await klar(side);
  await side.click('#r-skrliste a:text("Felles lederstøtte")');
  await klar(side);
  await side.click('#r-slett-pakke');
  await side.waitForSelector('dialog.r-bekreft[open]');
  await side.click('#r-b-ok');
  await side.waitForFunction((a) => location.hash === '#/roller/' + a, aid);
  await klar(side);
  sjekk('den felles pakken er slettet', /\(1\)/.test(await tekst(side, '#r-skr-t')) && !/Felles lederstøtte/.test(await tekst(side, '#r-skrliste')));

  // ---------- mobil og nettbrett (iPhone 13, iPad Mini, 360 px; lyst og mørkt tema) ----------
  // Innlogget med samme nøkkel som eieren. Ingen vannrett rulling, ingenting utenfor skjermkanten, ingen tekst oppå
  // annen tekst, og minst 44 × 44 px trykkflate på knapper og faner (se mobil.js).
  console.log('Mobil og nettbrett');
  {
    const nokkel = await side.evaluate(() => localStorage.getItem('navigator-roller-nokkel'));
    const skrHref = await side.evaluate((a) => { const x = [...document.querySelectorAll('a[href]')].map((e) => e.getAttribute('href')).find((h) => h.startsWith(`#/roller/${a}/`) && h.includes('/pakke/') && !h.endsWith('/ny')); return x || null; }, aid);
    const ruter = [['arbeidsområdet', `#/roller/${aid}`], ['rollen', `#/roller/${aid}/rolle/${rid}`], ['samlet tilgang', `#/roller/${aid}/rolle/${rid}/samlet`],
      ['ny skreddersydd pakke', `#/roller/${aid}/pakke/ny`], ['endringsloggen', `#/roller/${aid}/logg`], ['innstillinger', `#/roller/${aid}/innstillinger`], ['mine arbeidsområder', '#/roller/mine']];
    if (skrHref) ruter.splice(3, 0, ['skreddersydd pakke', skrHref]);
    for (const [enhet, tema] of [['iPhone 13', 'petrol'], ['iPhone 13', 'kontrollrom'], ['iPad Mini', 'petrol'], ['iPad Mini', 'kontrollrom'], ['360 px', 'petrol']]) {
      const km = await nettleser.newContext({ ...ENHETER[enhet] });
      await km.addInitScript(([t, n]) => { if (!sessionStorage.getItem('mob-init')) { localStorage.clear(); localStorage.setItem('navigator-tema', t); if (n) localStorage.setItem('navigator-roller-nokkel', n); sessionStorage.setItem('mob-init', '1'); } }, [tema, nokkel]);
      const ms = await km.newPage();
      lytt(ms, 'mobil ' + enhet);
      await ms.goto(BASIS + '/#/roller/' + aid);
      await klar(ms);
      const avvik = [];
      for (const [navn, hash] of ruter) {
        await gaa(ms, hash);
        const a = await mobilsjekk(ms);
        if (a.length) avvik.push(`${navn}: ${beskrivMobil(a)}`);
      }
      // rapporten for rollen (utskriftsvisningen) og bekreftelsesdialogen
      await gaa(ms, `#/roller/${aid}/rolle/${rid}`);
      await ms.tap('#r-rapport-rolle');
      await ms.waitForSelector('#rapport-visning');
      let a = await mobilsjekk(ms);
      if (a.length) avvik.push(`rapport: ${beskrivMobil(a)}`);
      await ms.keyboard.press('Escape');
      await ms.tap('#r-slett-rolle');
      await ms.waitForSelector('dialog.r-bekreft[open]');
      a = await mobilsjekk(ms);
      const dlg = await ms.evaluate(() => { const r = document.querySelector('dialog.r-bekreft[open]').getBoundingClientRect(); return r.left >= 0 && r.right <= document.documentElement.clientWidth; });
      if (a.length || !dlg) avvik.push(`bekreftelse: ${beskrivMobil(a)}${dlg ? '' : ' dialogen går utenfor skjermen'}`);
      await ms.tap('#r-b-avbryt');
      sjekk(`mobil ${enhet} [${tema}]: Egne roller uten vannrett rulling, kuttet eller overlappende tekst, og med 44 px trykkflate`, avvik.length === 0, avvik.join(' || '));
      await km.close();
    }
    // forsiden og innloggingen uten nøkkel (kontolinjen «Ikke innlogget» / «Logg inn» ligger ikke oppå navnet)
    for (const enhet of ['iPhone 13', '360 px']) {
      const km = await nettleser.newContext({ ...ENHETER[enhet] });
      const ms = await km.newPage();
      lytt(ms, 'mobil uten nøkkel');
      const avvik = [];
      for (const hash of ['#/roller', '#/roller/logg-inn']) { await ms.goto(BASIS + '/' + hash); await klar(ms); const a = await mobilsjekk(ms); if (a.length) avvik.push(`${hash}: ${beskrivMobil(a)}`); }
      sjekk(`mobil ${enhet}: forsiden og innloggingen i Egne roller (kontolinjen ligger under visningsvalgene)`, avvik.length === 0, avvik.join(' || '));
      if (enhet === 'iPhone 13') await bilde(ms, 'RS40-mobil-forside', false);
      await km.close();
    }
  }

  // ---------- slett rollen og pakken ----------
  await gaa(side, `#/roller/${aid}/rolle/${rid}`);
  await side.click('#r-slett-rolle');
  await side.click('#r-b-ok');
  await side.waitForFunction((a) => location.hash === '#/roller/' + a, aid);
  await klar(side);
  sjekk('rollen er slettet, pakken er beholdt', /Ingen roller ennå/.test(await tekst(side, '#innhold .h1')) && /Skoleleder standard/.test(await tekst(side, '.r-sidekolonne')));
  await side.click('.r-skrliste a');
  await klar(side);
  await side.click('#r-slett-pakke');
  await side.waitForSelector('dialog.r-bekreft[open]');
  await side.click('#r-b-ok');
  await side.waitForFunction((a) => location.hash === '#/roller/' + a, aid);
  await klar(side);
  sjekk('pakken er slettet', /\(0\)/.test(await tekst(side, '#r-skr-t')));

  // ---------- Utforsk fortsatt i orden, og logg ut ----------
  await side.click('#vb-liste');
  await side.waitForFunction(() => location.hash === '#/' && !document.querySelector('#innhold[aria-busy]'));
  await klar(side);
  // Forsiden (skissen F01) har søkefeltet i innholdet og ingen områdeliste; områdelisten kommer tilbake på områdesidene.
  sjekk('Utforsk: forsiden med søkefeltet vises igjen, uten arbeidsområdets konto', await side.isVisible('#innhold .forside-sokrad .sok') && !(await side.isVisible('.omrader')) && !(await side.isVisible('#roller-konto')));
  await side.click('.forside-snarveier a[href^="#/omrade/"]');
  await side.waitForFunction(() => /^#\/omrade\//.test(location.hash) && !document.querySelector('#innhold[aria-busy]'));
  await klar(side);
  sjekk('Utforsk: søk i toppfeltet og områdelisten vises igjen på områdesiden', await side.isVisible('.topp-indre > .sok') && await side.isVisible('.omrader') && !(await side.isVisible('#roller-konto')));
  await gaa(side, '#/roller/mine');
  sjekk('mine arbeidsområder (RS06)', /Mine arbeidsområder/.test(await tekst(side, '#innhold .h1')) && /oppvekst/.test(await tekst(side, '.r-wsliste')));
  await bilde(side, 'RS06-mine', false);
  await side.click('#r-logg-ut');
  await side.waitForFunction(() => !localStorage.getItem('navigator-roller-nokkel'));
  await klar(side);
  sjekk('logg ut glemmer nettleseren og viser forsiden', /Ikke innlogget/.test(await tekst(side, '#roller-konto')) && /Egne roller/.test(await tekst(side, '#innhold .h1')));
  await k4.close();

  sjekk('ingen konsollfeil', konsoll.length === 0, konsoll.join(' | '));
  console.log(`  (tilgjengelighet sjekket på ${tilgjSjekket} skjermer, ${axeKilde() ? 'med axe-core' : 'uten axe-core (sett AXE_CORE for full sjekk); bare de egne sjekkene'})`);
  await nettleser.close();
})().catch((e) => { feil.push('Unntak: ' + (e && e.stack || e)); console.log('  FEIL ' + (e && e.stack || e)); }).finally(() => {
  if (server) server.kill();
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\n${ok} ok, ${feil.length} feil`);
  if (feil.length) { console.log(feil.map((f) => ' - ' + f).join('\n')); process.exitCode = 1; }
});
