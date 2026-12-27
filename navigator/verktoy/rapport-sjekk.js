/* Felles sjekker for rapportene (assets/rapport.js), brukt av test-datakart.js, test-roller.js og test-testutgave.js.
 *
 * - lesZip: en enkel zip-leser (sentralkatalogen, STORE og DEFLATE) som også kontrollerer CRC32 for hver fil.
 * - pdfTekst: teksten i PDF-ene fra rapport.js (strengene i Tj-operatorene, WinAnsi tilbake til Unicode).
 * - sjekkFil: signatur og innhold for hvert format (PK-zip med mimetype først for ODT/ODS, [Content_Types].xml for DOCX,
 *   %PDF- og %%EOF, PNG-signatur, <svg), at objektets navn og æøå står riktig, og (for zip) at python3 zipfile godtar filen og at
 *   alle XML-filene i den er velformet (xml.dom.minidom).
 * - lastNedAlle: klikker hver formatknapp i rapportvisningen og samler nedlastingene (Playwright-hendelsen «download»).
 * - utskrift: at utskriftsvisningen viser alle seksjonene i modellen, bunnteksten og «Data hentet …», og at bare rapporten
 *   skrives ut (print-media: toppfelt, meny og knapper er skjult). */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const BUNNTEKST = 'tilganger.no er et privat initiativ fra Magne Haagen Grøtting. Tjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.';
const FORMATER = ['pdf', 'docx', 'odt', 'html', 'md', 'csv', 'ods'];

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** Gir { navn: [...], filer: { navn: Buffer }, avvik: [...] }. */
function lesZip(buf) {
  const avvik = [];
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) return { navn: [], filer: {}, avvik: ['fant ikke slutten av sentralkatalogen'] };
  const antall = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const navn = [];
  const filer = {};
  for (let i = 0; i < antall; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) { avvik.push('ødelagt sentralkatalog'); break; }
    const metode = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const kLengde = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28); const xl = buf.readUInt16LE(p + 30); const cl = buf.readUInt16LE(p + 32);
    const lokal = buf.readUInt32LE(p + 42);
    const n = buf.slice(p + 46, p + 46 + nl).toString('utf8');
    if (buf.readUInt32LE(lokal) !== 0x04034b50) avvik.push('mangler lokalt hode for ' + n);
    const start = lokal + 30 + buf.readUInt16LE(lokal + 26) + buf.readUInt16LE(lokal + 28);
    let data = buf.slice(start, start + kLengde);
    if (metode === 8) data = zlib.inflateRawSync(data); else if (metode !== 0) avvik.push('ukjent metode for ' + n);
    if (crc32(data) !== crc) avvik.push('feil CRC32 for ' + n);
    navn.push(n); filer[n] = data;
    p += 46 + nl + xl + cl;
  }
  return { navn, filer, avvik, foersteMetode: buf.readUInt16LE(8), foersteEkstra: buf.readUInt16LE(28) };
}

const CP1252 = { 0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d,
  0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc, 0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178 };
/** Teksten i en PDF fra rapport.js: hver Tj-streng på en egen linje. */
function pdfTekst(buf) {
  const s = buf.toString('latin1');
  const ut = [];
  for (const m of s.matchAll(/\(((?:\\[0-7]{1,3}|\\.|[^\\)])*)\)\s*Tj/g)) {
    const b = m[1].replace(/\\([0-7]{1,3})|\\(.)/g, (_, o, c) => (o ? String.fromCharCode(parseInt(o, 8)) : c));
    ut.push([...b].map((c) => String.fromCodePoint(CP1252[c.charCodeAt(0)] || c.charCodeAt(0))).join(''));
  }
  return ut.join('\n');
}

/** python3 zipfile: testzip() og listen over filer. Gir null hvis python3 ikke finnes. */
function pythonZip(buf) {
  const f = path.join(os.tmpdir(), `navigatoren-rapport-${process.pid}-${Math.random().toString(36).slice(2)}.zip`);
  fs.writeFileSync(f, buf);
  try {
    const py = 'import json,sys,zipfile,xml.dom.minidom\nz=zipfile.ZipFile(sys.argv[1])\nf=z.testzip()\n'
      + 'for n in z.namelist():\n  if f is None and (n.endswith(".xml") or n.endswith(".rels")):\n    try: xml.dom.minidom.parseString(z.read(n))\n    except Exception as e: f=n+": "+str(e)\n'
      + 'print(json.dumps({"feil":f,"navn":z.namelist()}))';
    return JSON.parse(execFileSync('python3', ['-I', '-c', py, f], { encoding: 'utf8' }));
  } catch (e) { return { feil: String(e.message || e).slice(0, 200), navn: [] }; } finally { fs.rmSync(f, { force: true }); }
}

const normaliser = (s) => String(s).replace(/\s+/g, " ");
/**
 * Sjekker én fil. forvent: { navn (objektets navn), aeoa (tekst med æøå som skal stå i filen, valgfri) }. Gir liste med avvik.
 */
function sjekkFil(format, buf, forvent = {}) {
  const avvik = [];
  let tekst = '';
  const zipSjekk = (mime, forsteFil, krav) => {
    if (buf.slice(0, 4).toString('latin1') !== 'PK\u0003\u0004') { avvik.push('ikke PK-zip'); return; }
    const z = lesZip(buf);
    avvik.push(...z.avvik);
    if (z.navn[0] !== forsteFil) avvik.push(`første fil er ${z.navn[0]}, ikke ${forsteFil}`);
    for (const k of krav) if (!z.filer[k]) avvik.push('mangler ' + k);
    if (mime) {
      if (!z.filer.mimetype || z.filer.mimetype.toString('utf8') !== mime) avvik.push('feil mimetype-fil');
      if (z.foersteMetode !== 0 || z.foersteEkstra !== 0) avvik.push('mimetype er komprimert eller har ekstrafelt');
      if (buf.slice(30, 38).toString('latin1') !== 'mimetype' || buf.slice(38, 38 + mime.length).toString('latin1') !== mime) avvik.push('mimetype står ikke først i filen');
    }
    const py = pythonZip(buf);
    if (py && (py.feil || py.navn.join('|') !== z.navn.join('|'))) avvik.push('python zipfile: ' + JSON.stringify(py).slice(0, 200));
    for (const [n, d] of Object.entries(z.filer)) {
      if (!/\.(xml|rels)$/.test(n)) continue;
      const x = d.toString('utf8');
      if (!/^<\?xml version="1.0" encoding="UTF-8"/.test(x)) avvik.push('XML-hode mangler i ' + n);
      tekst += '\n' + x.replace(/<\/?(w:hyperlink|w:r|w:t|text:a)( [^>]*)?>|<w:rPr>.*?<\/w:rPr>/g, '').replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    }
  };
  switch (format) {
    case 'pdf':
      if (buf.slice(0, 5).toString('latin1') !== '%PDF-') avvik.push('starter ikke med %PDF-');
      if (!/%%EOF\s*$/.test(buf.slice(-16).toString('latin1'))) avvik.push('slutter ikke med %%EOF');
      if (!/startxref\s+\d+/.test(buf.slice(-64).toString('latin1'))) avvik.push('mangler startxref');
      { const sx = Number(/startxref\s+(\d+)/.exec(buf.slice(-64).toString('latin1'))[1]); if (buf.slice(sx, sx + 4).toString('latin1') !== 'xref') avvik.push('startxref peker ikke på xref'); }
      if (!/\/BaseFont \/Helvetica \/Encoding \/WinAnsiEncoding/.test(buf.toString('latin1'))) avvik.push('ikke Helvetica med WinAnsi');
      tekst = pdfTekst(buf);
      break;
    case 'docx': zipSjekk(null, '[Content_Types].xml', ['_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/footer1.xml']); break;
    case 'odt': zipSjekk('application/vnd.oasis.opendocument.text', 'mimetype', ['META-INF/manifest.xml', 'content.xml', 'styles.xml']); break;
    case 'ods': zipSjekk('application/vnd.oasis.opendocument.spreadsheet', 'mimetype', ['META-INF/manifest.xml', 'content.xml', 'styles.xml']); break;
    case 'csv':
      if (buf[0] !== 0xef || buf[1] !== 0xbb || buf[2] !== 0xbf) avvik.push('mangler BOM');
      tekst = buf.toString('utf8');
      if (!tekst.includes(';')) avvik.push('ingen semikolon');
      break;
    case 'html':
      tekst = buf.toString('utf8');
      if (!/^<!doctype html>/i.test(tekst) || !/<meta charset="utf-8">/.test(tekst) || !/<\/html>\s*$/.test(tekst)) avvik.push('ikke et helt HTML-dokument');
      tekst = tekst.replace(/<\/?a\b[^>]*>/g, '').replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
      break;
    case 'md':
      tekst = buf.toString('utf8');
      if (!/^\*.+\*\n\n# /.test(tekst)) avvik.push('ikke Markdown med overskrift');
      tekst = tekst.replace(/(?<!\\)\[([^\]\\]+)\]\(https:[^)]+\)/g, '$1').replace(/\\([\\`*_[\]#<>|])/g, '$1');
      break;
    case 'png':
      if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') avvik.push('ikke PNG-signatur');
      if (buf.length < 2000) avvik.push('PNG er nesten tom (' + buf.length + ' byte)');
      return avvik;
    case 'svg':
      tekst = buf.toString('utf8');
      if (!/<svg[\s>]/.test(tekst) || !/<\/svg>\s*$/.test(tekst)) avvik.push('ikke SVG');
      break;
    default: avvik.push('ukjent format ' + format);
  }
  // navnet i bunnteksten er en lenke der formatet kan ha det (CSV og ODS har ren tekst)
  const del = (navn) => { const d = lesZip(buf).filer[navn]; return d ? d.toString('utf8') : ''; };
  const lenke = {
    pdf: () => { const r = buf.toString('latin1'); return /\/Subtype \/Link .*\/URI \(https:\/\/magnehg\.no\)/.test(r) && (r.match(/\/Type \/Page /g) || []).length === (r.match(/\/Annots \[/g) || []).length; },
    docx: () => /<w:hyperlink r:id="rIdLenke">.*?Magne Haagen Grøtting.*?<\/w:hyperlink>/.test(del('word/footer1.xml')) && /Id="rIdLenke"[^>]*Target="https:\/\/magnehg\.no" TargetMode="External"/.test(del('word/_rels/footer1.xml.rels')),
    odt: () => /<text:a xlink:type="simple" xlink:href="https:\/\/magnehg\.no">Magne Haagen Grøtting<\/text:a>/.test(del('styles.xml')),
    html: () => /<a href="https:\/\/magnehg\.no" target="_blank" rel="noopener"[^>]*>Magne Haagen Grøtting<\/a>/.test(buf.toString('utf8')),
    md: () => buf.toString('utf8').includes('[Magne Haagen Grøtting](https://magnehg.no)'),
  }[format];
  if (lenke && !lenke()) avvik.push('lenken i bunnteksten mangler');
  const n = normaliser(tekst);
  if (forvent.navn && !n.includes(normaliser(forvent.navn))) avvik.push(`navnet «${forvent.navn}» står ikke i filen`);
  if (forvent.aeoa && !n.includes(normaliser(forvent.aeoa))) avvik.push(`«${forvent.aeoa}» står ikke riktig i filen`);
  if (format !== 'svg') {
    if (!n.includes(BUNNTEKST)) avvik.push('bunnteksten mangler');
    if (!/Data hentet|Data fra Altinns åpne API-er/.test(n)) avvik.push('«Data hentet …» mangler');
  }
  if (/Ã[¦¸¥†˜…]/.test(n)) avvik.push('æøå er feilkodet (UTF-8 lest som Latin-1)');
  return avvik;
}

/** Klikker formatknappene i rapportvisningen og gir [{ format, filnavn, buf }]. Venter til knappen kan brukes, og prøver
 *  klikket én gang til hvis nedlastingen ikke kommer: under full last hender det at nettleseren ikke starter den andre av
 *  to raske nedlastinger (sett i Playwright, også på koden før rolleoppryddingen). Filen sjekkes like strengt. */
async function lastNedAlle(side, formater = FORMATER, prefiks = 'rapport-fil-') {
  const ut = [];
  for (const f of formater) {
    const knapp = '#' + prefiks + f;
    let d = null;
    for (let forsok = 1; !d; forsok++) {
      await side.waitForSelector(knapp + ':not([disabled])', { timeout: 15000 });
      try {
        [d] = await Promise.all([side.waitForEvent('download', { timeout: 20000 }), side.click(knapp)]);
      } catch (e) {
        if (forsok >= 2 || e.name !== 'TimeoutError') throw e;
        await side.waitForTimeout(500);
      }
    }
    const fil = await d.path();
    ut.push({ format: f, filnavn: d.suggestedFilename(), buf: fs.readFileSync(fil) });
  }
  return ut;
}

/** Sjekker utskriftsvisningen mot modellen. Gir liste med avvik. Setter print-media en kort stund og tilbake. */
async function utskrift(side) {
  const avvik = await side.evaluate(async () => {
    const R = await import(new URL('assets/rapport.js', document.querySelector('script[src$="assets/app.js"]').src.replace(/assets\/app\.js$/, '')).href);
    const m = R.aktivModell();
    const a = [];
    if (!m) return ['ingen aktiv rapport'];
    const v = document.querySelector('#rapport-visning');
    if (!v || !v.checkVisibility()) a.push('utskriftsvisningen vises ikke');
    const titler = [...document.querySelectorAll('#rapport-dok h2, #rapport-dok h3')].map((x) => x.textContent);
    for (const s of m.seksjoner) if (!titler.includes(s.tittel)) a.push('mangler seksjonen ' + s.tittel);
    const dok = document.querySelector('#rapport-dok');
    if ((dok.querySelector('h1') || {}).textContent !== m.tittel) a.push('tittel');
    if (!dok.textContent.includes('tilganger.no er et privat initiativ fra Magne Haagen Grøtting. Tjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.')) a.push('bunntekst');
    if (!dok.querySelector('.rp-bunntekst a[href="https://magnehg.no"][target="_blank"][rel="noopener"]')) a.push('lenken i bunnteksten');
    if (!/Data hentet|Data fra Altinns/.test(dok.textContent)) a.push('Data hentet');
    const rader = m.seksjoner.reduce((s, x) => s + (x.rader ? x.rader.length : 0), 0);
    if (dok.querySelectorAll('tbody tr').length !== rader) a.push(`tabellrader ${dok.querySelectorAll('tbody tr').length} ≠ ${rader}`);
    if (!['#rapport-skriv-ut', '#rapport-fil-pdf', '#rapport-fil-docx', '#rapport-fil-odt', '#rapport-fil-html', '#rapport-fil-md', '#rapport-fil-csv', '#rapport-fil-ods', '#rapport-lukk'].every((s) => document.querySelector(s))) a.push('knapper mangler');
    return a;
  });
  await side.emulateMedia({ media: 'print' });
  const trykk = await side.evaluate(() => ({
    topp: !!document.querySelector('.topp') && document.querySelector('.topp').checkVisibility(),
    verktoy: document.querySelector('.rapport-verktoy').checkVisibility(),
    dok: document.querySelector('#rapport-dok').checkVisibility(),
    thead: getComputedStyle(document.querySelector('#rapport-dok thead') || document.body).display,
  }));
  await side.emulateMedia({ media: 'screen' });
  if (trykk.topp) avvik.push('toppfeltet skrives ut');
  if (trykk.verktoy) avvik.push('knappene skrives ut');
  if (!trykk.dok) avvik.push('rapporten skrives ikke ut');
  return avvik;
}

module.exports = { BUNNTEKST, FORMATER, lesZip, pdfTekst, pythonZip, sjekkFil, lastNedAlle, utskrift, crc32 };
