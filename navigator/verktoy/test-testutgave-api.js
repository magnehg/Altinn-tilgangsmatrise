#!/usr/bin/env node
/* Sammenligningstest: PHP-API-et (api/index.php via php -S) mot JS-porten i testutgaven (testutgave/api-lokal.js).
 *
 *   node navigator/verktoy/test-testutgave-api.js [port] [testutgave-mappe]
 *
 * Uten testutgave-mappe bygges testutgaven først i en midlertidig mappe (verktoy/bygg-testutgave.py), og JS-porten
 * leser datafilene derfra, slik den gjør på nettstedet (med detaljene delt i 64 filer). Skriptet starter selv php -S
 * på porten (standard 8797) og stopper den etterpå.
 * Kjører et representativt utvalg kall (alle ruter, gamle parametre versjon= og a2= som skal ignoreres, utfasede roller og
 * tjenester fra data/fjernede.json som skal gi 404, «Gjelder for», enkeltvis, søk, ugyldige verdier,
 * feil metode, ukjente ruter, HEAD) og krever samme statuskode og samme JSON (objektnøklenes rekkefølge teller ikke). Unntak:
 * personlige e-postadresser i kontaktpunktene, som testutgaven maskerer (maskerEpost brukes på PHP-svaret).
 * Avslutter med kode 0 når alt er likt. */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { pathToFileURL } = require('url');

const PORT = Number(process.argv[2] || 8797);
const NAV = path.dirname(__dirname);
let UT = process.argv[3] || '';
let tmp = null;
if (!UT) {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'navigator-testutgave-api-'));
  UT = path.join(tmp, 'ut');
  execFileSync('python3', [path.join(__dirname, 'bygg-testutgave.py'), UT], { stdio: 'inherit' });
}

const vent = (ms) => new Promise((r) => setTimeout(r, ms));
// Testutgaven tar ikke med personlige e-postadresser fra kontaktpunktene (se personlig_epost i bygg-testutgave.py).
// Samme regel brukes her på PHP-svaret før sammenligningen; alt annet må være likt.
const FUNKSJONSLEDD = new Set(['nav', 'post', 'postmottak', 'mottak', 'team', 'prosjektet', 'digitalisering', 'export', 'security', 'jirasw',
  'varslingsombudet', 'osk', 'kommune', 'it', 'support', 'api']);
const PERSONNAVN_UTEN_PUNKTUM = new Set(['rune', 'dan', 'agloppestad']);
function personligEpost(adr) {
  const lokal = adr.split('@')[0].toLowerCase();
  if (PERSONNAVN_UTEN_PUNKTUM.has(lokal)) return true;
  const ledd = lokal.replace(/\d+$/, '').split('.').filter(Boolean);
  if (ledd.length < 2 || !ledd.every((x) => /^[a-zæøå]+(?:-[a-zæøå]+)*$/.test(x))) return false;
  return !ledd.some((x) => x.split('-').some((y) => FUNKSJONSLEDD.has(y)));
}
function maskerEpost(v) {
  if (typeof v === 'string') return v.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (a) => (personligEpost(a) ? '(personlig e-postadresse er fjernet i testutgaven)' : a));
  if (Array.isArray(v)) return v.map(maskerEpost);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, maskerEpost(x)]));
  return v;
}
function kanonisk(v) {
  if (Array.isArray(v)) return v.map(kanonisk);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, kanonisk(v[k])]));
  return v;
}
function forskjell(a, b, sti = '') {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || a === null || b === null || typeof a !== 'object') return `${sti || '/'}: PHP ${JSON.stringify(a)?.slice(0, 160)} ≠ JS ${JSON.stringify(b)?.slice(0, 160)}`;
  if (Array.isArray(a) && a.length !== b.length) return `${sti}: lengde PHP ${a.length} ≠ JS ${b.length}`;
  const nokler = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  for (const k of nokler) {
    const f = forskjell(a[k], b[k], sti + '/' + k);
    if (f) return f;
  }
  return null;
}

(async () => {
  const php = spawn('php', ['-S', `127.0.0.1:${PORT}`, '-t', NAV, path.join(NAV, 'router.php')], { stdio: ['ignore', 'ignore', 'pipe'] });
  let phpFeil = '';
  php.stderr.on('data', (d) => { phpFeil += d; });
  const stopp = () => { try { php.kill(); } catch { /* */ } if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); };
  process.on('exit', stopp);
  for (let i = 0; i < 60; i++) {
    try { await fetch(`http://127.0.0.1:${PORT}/api/meta`); break; } catch { await vent(200); }
  }

  const { lagApi, medStatus } = await import(pathToFileURL(path.join(UT, 'assets', 'api-lokal.js')).href);
  const api = lagApi({
    hent: async (navn, tekst = false) => {
      const t = fs.readFileSync(path.join(UT, 'data', navn + '.json'), 'utf8');
      return tekst ? t : JSON.parse(t);
    },
  });

  // Utvalg fra dataene.
  const data = (f) => JSON.parse(fs.readFileSync(path.join(NAV, 'data', f + '.json'), 'utf8'));
  const pakker = data('pakker');
  const roller = data('roller');
  const tjenester = data('tjenester');
  const eiere = data('eiere');
  const tids = Object.keys(tjenester);
  // Utfasede id-er som er tatt ut av dataene: begge skal gi 404 for dem.
  const fjernede = data('fjernede');
  const utfasede = fjernede.tjenester.map(String);
  const aktive = tids;
  const hvert = (liste, n) => liste.filter((_, i) => i % Math.max(1, Math.floor(liste.length / n)) === 0).slice(0, n);
  const V = ['', 'versjon=begge', 'versjon=2', 'a2=1'];

  const kall = [];
  const legg = (sti, qs = '', metode = 'GET') => kall.push([sti, qs, metode]);
  for (const v of V) for (const f of ['', 'for=person', 'for=virksomhet']) legg('meta', [v, f].filter(Boolean).join('&'));
  legg('meta', 'versjon=altinn3&for=organisasjon'); legg('meta', 'versjon=ALLE&for=Alle');
  for (const v of V) for (const f of ['', 'for=person', 'for=virksomhet']) legg('omrader', [v, f].filter(Boolean).join('&'));
  for (const p of hvert(pakker, 40)) for (const v of ['', 'versjon=2', 'versjon=begge&for=person&enkeltvis=1']) legg('pakke/' + p.id, v);
  legg('pakke/' + pakker[0].id.toUpperCase()); legg('pakke/' + pakker[3].id, 'enkeltvis=0&for=virksomhet');
  // Rolleoppryddingen: Hovedadministrator (kanGiVidere), vergemålspakke (vergemalsomrade), pakke med delegerbarAvHovedadministrator,
  // tjenester med pakke-id som rollekode og med dødsbo-koder (merkingen i gisAv.roller), og søk som ikke gir skjulte roller.
  for (const p of ['hovedadministrator', 'vergemal-nav-pensjon', 'a-ordning', 'konkursbo-lesetilgang', 'konkursbo-skrivetilgang', 'eksplisitt', 'maskinporten-scopes-nuf', 'forretningsforer-eiendom']) for (const v of ['', 'for=person']) legg('pakke/' + p, v);
  for (const t of ['app_krt_krt-1015a-1', 'app_digdir_oed-declaration', 'app_dsb_uhell-med-fyrverkeri', 'app_nb_utbetaling-forsikringsoppgjor']) legg('tjeneste/' + t, 'alle=1');
  for (const q of ['hovedadm', 'selvregistrert', 'konsern', 'agent', 'skifteattest', 'nav - pensjon', '974761076', '974 761 076', '974\u00a0761\u00a0076', 'dsb', 'privatperson']) for (const extra of ['', '&type=rolle', '&for=person', '&for=virksomhet']) legg('sok', 'q=' + encodeURIComponent(q) + extra);
  for (const t of [...hvert(aktive, 40), ...hvert(utfasede, 12)]) for (const v of ['', 'versjon=begge&alle=1']) legg('tjeneste/' + encodeURIComponent(t), v);
  for (const t of hvert(aktive, 10)) legg('tjeneste/' + encodeURIComponent(t), 'alle=1&for=person');
  // Tjenester med personlige e-postadresser i kontaktpunktene (maskeres i testutgaven).
  const detaljer = data('tjenester-detaljer');
  const medPersonlig = Object.keys(detaljer).filter((t) => (JSON.stringify(detaljer[t].felt || {}).match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []).some(personligEpost));
  for (const t of medPersonlig.slice(0, 15)) legg('tjeneste/' + encodeURIComponent(t), 'versjon=begge&alle=1');
  legg('tjeneste/' + aktive[5].toUpperCase()); legg('tjeneste/' + utfasede[0], 'versjon=2&alle=ja');
  for (const r of roller) legg('rolle/' + encodeURIComponent(r.id), r.kilde === 'Ukjent' ? (kall.length % 2 ? '' : 'versjon=begge') : (kall.length % 3 ? '' : 'enkeltvis=1'));
  for (const rid of fjernede.roller) legg('rolle/' + encodeURIComponent(rid), kall.length % 2 ? '' : 'versjon=begge');
  for (const r of hvert(roller, 15)) legg('rolle/' + encodeURIComponent(r.id), 'versjon=2&for=person');
  for (const e of eiere) legg('eier/' + e.id, kall.length % 2 ? '' : 'versjon=begge');
  for (const e of hvert(eiere, 12)) legg('eier/' + e.id, 'versjon=2&enkeltvis=1');
  // «Data for» gjelder også tjenestene til eieren og de direkte tilgangene til rollen
  for (const g of ['person', 'virksomhet']) {
    for (const e of hvert(eiere, 20)) legg('eier/' + e.id, 'for=' + g);
    for (const r of hvert(roller, 20)) legg('rolle/' + encodeURIComponent(r.id), 'for=' + g);
    legg('rolle/daglig-leder', 'for=' + g); legg('rolle/privatperson', 'for=' + g);
  }
  const ord = ['skatt', 'a-melding', 'Arbeidsgiver', 'lønn', 'Daglig leder', 'regnskap', 'nav', 'Skatteetaten', 'tolletaten', 'brønnøysund', 'ff', 'helse', 'kommune', 'bygg', 'barnehage', 'mva', 'rapportering', 'reelle', 'sjø', 'politi', '974760673'];
  for (const q of ord) legg('sok', 'q=' + encodeURIComponent(q));
  for (const q of ord.slice(0, 8)) for (const extra of ['type=tjeneste&grense=10', 'type=pakke', 'type=rolle&versjon=begge', 'type=eier&versjon=2', 'enkeltvis=1&for=person', 'for=person&grense=200', 'for=virksomhet&grense=200', 'grense=200&a2=1']) legg('sok', 'q=' + encodeURIComponent(q) + '&' + extra);
  legg('sok', 'q=%20%20skatt%20%20'); legg('sok', 'q=a+melding'); legg('sok', 'q=L%C3%98NN&grense=+5'); legg('sok', 'q=skatt&grense=5%0A');
  for (const v of ['', 'enkeltvis=alle', 'enkeltvis=0', 'q=skatt', 'q=a-melding&enkeltvis=alle', 'eier=skatteetaten', 'eier=SKATTEETATEN&versjon=begge', 'for=person', 'for=virksomhet&versjon=2', 'versjon=begge&enkeltvis=nei'])
    legg('enkelttilganger', v);
  for (const v of ['', 'for=person', 'for=virksomhet', 'for=alle', 'for=organisasjon&versjon=begge', 'enkeltvis=1']) { legg('tjenester', v); legg('rolleliste', v); }
  for (const v of ['', 'versjon=begge', 'versjon=2', 'a2=1', 'for=person']) legg('kart', v);
  for (const v of ['', 'for=virksomhet', 'sektor=privat']) legg('malsystemer', v);
  legg('endringer', ''); legg('endringer', 'for=barn'); legg('endringer', 'for=person'); legg('endringer', 'for=virksomhet'); legg('endringer/x', '');
  for (const o of ['tjeneste:ske-innrapportering-amelding', 'pakke:a-ordning', 'rolle:daglig-leder', 'eier:skatteetaten', 'eier:digitale-helgeland', 'omrade:skatt-avgift-regnskap-og-toll', 'pakke:finnes-ikke', 'x', 'x:y', 'pakke:']) legg('endringer', 'objekt=' + encodeURIComponent(o));
  // Feil og ugyldige verdier
  for (const [s, q] of [
    ['meta', 'versjon=4'], ['meta', 'versjon[]=2'], ['meta', 'a2=kanskje'], ['meta', 'for=barn'], ['meta', 'enkeltvis=kanskje'], ['omrader', 'versjon=x&for=y'],
    ['pakke/', ''], ['pakke', ''], ['pakke/finnes-ikke', ''], ['pakke/finnes-ikke', 'versjon=x'], ['pakke/' + pakker[0].id, 'versjon=x'], ['pakke/ugyldig%20id', ''],
    ['pakke/' + pakker[0].id, 'for%5B%5D=person'], ['tjeneste/finnes-ikke', ''], ['tjeneste/' + utfasede[1], ''], ['tjeneste/' + utfasede[1], 'versjon=3'], ['tjeneste/' + aktive[1], 'alle=kanskje'],
    ['tjeneste/' + aktive[1] + '%0A', ''], ['tjeneste/-start', ''], ['rolle/finnes-ikke', ''], ['eier/finnes-ikke', ''], ['eier/' + eiere[0].id, 'enkeltvis=x'],
    ['sok', ''], ['sok', 'q=a'], ['sok', 'q=' + 'x'.repeat(101)], ['sok', 'q=skatt&type=bok'], ['sok', 'q=skatt&type='], ['sok', 'q=skatt&grense=0'], ['sok', 'q=skatt&grense=201'],
    ['sok', 'q=skatt&grense=05'], ['sok', 'q=skatt&grense=abc'], ['sok', 'q=skatt&grense=1e2'], ['sok', 'q=skatt&versjon=9'], ['sok', 'q[]=skatt'],
    ['enkelttilganger', 'q=a'], ['enkelttilganger', 'eier=finnes-ikke'], ['enkelttilganger', 'eier=%25%25'], ['enkelttilganger', 'enkeltvis=2'],
    ['tjenester', 'for=barn'], ['tjenester/x', ''], ['rolleliste', 'for=barn'], ['rolleliste/x', ''], ['rolleliste', 'enkeltvis=2'],
    ['kart', 'versjon=x'], ['kart', 'for=barn'], ['meta/x', ''], ['kart/x', ''], ['malsystemer/x', ''], ['malsystemer', 'for=barn'], ['ukjent', ''], ['', ''], ['sok/x', 'q=skatt'],
  ]) legg(s, q);
  legg('meta', '', 'HEAD'); legg('sok', 'q=skatt', 'HEAD'); legg('pakke/finnes-ikke', '', 'HEAD');
  legg('meta', '', 'POST'); legg('pakke/' + pakker[0].id, '', 'DELETE');
  legg('', 'r=meta'); legg('', 'r=pakke/' + pakker[1].id + '&versjon=begge');

  let ok = 0;
  const feil = [];
  for (const [sti, qs, metode] of kall) {
    const url = `http://127.0.0.1:${PORT}/api/${sti}${qs ? '?' + qs : ''}`;
    const s = await fetch(url, { method: metode });
    const tp = await s.text();
    const j = await api.svar(sti, qs, metode);
    let likt = s.status === j.status;
    let hvorfor = likt ? '' : `status PHP ${s.status} ≠ JS ${j.status}`;
    if (likt) {
      let a, b;
      try { a = kanonisk(maskerEpost(JSON.parse(tp))); } catch { a = tp; }
      try { b = kanonisk(JSON.parse(j.json)); } catch { b = j.json; }
      hvorfor = forskjell(a, b) || '';
      likt = !hvorfor;
    }
    if (likt) ok++; else { feil.push(`${metode} /api/${sti}?${qs}: ${hvorfor}`); }
  }
  console.log(`Sammenligning PHP mot JS-port: ${kall.length} kall, ${ok} like, ${feil.length} ulike.`);
  const iDeler = fs.readdirSync(path.join(UT, 'data', 'detaljer')).map((f) => fs.readFileSync(path.join(UT, 'data', 'detaljer', f), 'utf8')).join('\n');
  const igjen = (iDeler.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []).filter(personligEpost);
  console.log(`Personlige e-postadresser i testutgavens detaljfiler: ${igjen.length} (tjenester med slike i kildedataene: ${medPersonlig.length}).`);
  if (igjen.length || !medPersonlig.length) feil.push('personlige e-postadresser: ' + igjen.slice(0, 3).join(', '));
  // statusene: gamle data (uten forklaring og kilde) og ukjente koder gir det samme som tjenestestatus() i statuser.php
  const koder = ['Completed', 'UnderDevelopment', 'Deprecated', 'Withdrawn', 'Active', 'Discontinued', 'Nytt'];
  const fraPhp = JSON.parse(execFileSync('php', ['-r', 'require $argv[1]; echo json_encode(array_map("tjenestestatus", array_slice($argv, 2)));', path.join(__dirname, 'statuser.php'), ...koder], { encoding: 'utf8' }));
  medStatus(koder.map((kode) => ({ felt: 'status', tekst: 'gammelt', verdi: { kode, tekst: 'gammelt' } }))).forEach((f, i) => {
    const p = fraPhp[i];
    if (f.tekst !== p.navn || f.verdi.tekst !== p.navn || f.verdi.forklaring !== p.forklaring || f.verdi.kilde !== p.kilde) feil.push(`status ${koder[i]}: ${JSON.stringify(f)} ≠ ${JSON.stringify(p)}`);
  });
  // grensene for Ditt arbeidsområde: de som finnes i begge utgavene, skal være like
  const grenser = (f) => Object.fromEntries([...fs.readFileSync(path.join(NAV, f), 'utf8').matchAll(/^const (R_MAKS_\w+) = ([^;]+);/gm)].map((m) => [m[1], m[2]]));
  const [gPhp, gJs] = [grenser('api/roller.php'), grenser('testutgave/roller-lokal.js')];
  const felles = Object.keys(gPhp).filter((k) => k in gJs);
  console.log(`Grenser (R_MAKS_…) i både roller.php og roller-lokal.js: ${felles.length}.`);
  if (felles.length < 8) feil.push(`bare ${felles.length} felles grenser funnet`);
  for (const k of felles) if (gPhp[k] !== gJs[k]) feil.push(`${k}: PHP ${gPhp[k]} ≠ JS ${gJs[k]}`);
  for (const f of feil.slice(0, 40)) console.log('  ULIK ' + f);
  if (phpFeil.match(/Fatal|Warning|Deprecated/)) console.log('PHP-meldinger:\n' + phpFeil.split('\n').filter((l) => /Fatal|Warning|Deprecated/.test(l)).slice(0, 10).join('\n'));
  stopp();
  process.exit(feil.length || kall.length < 200 ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
