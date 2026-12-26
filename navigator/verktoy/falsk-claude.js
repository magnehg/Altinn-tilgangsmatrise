/* Falsk claude.ai-kjøretid for testene av testutgaven (test-testutgave.js og kartlegg-tekster.js).
 *
 * lagDb() gir en falsk lagring i Node (deles av alle nettleserkontekster) med de samme reglene som deklareres for
 * nettstedet: arbeidsomrader kan skrives av alle, tekster og innlegg bare av eieren, og utkast kan bare leses og skrives av eieren; dokumenter over 256 KiB avvises.
 * falskClaude(cfg) kjøres i siden (addInitScript) før sidens egne skript og setter window.claude. */
'use strict';
const MAKS = 256 * 1024;
function lagDb() {
  const lager = new Map();
  const dbLogg = []; // alle kall til den falske lagringen: [op, sti]
  return { lager, dbLogg, dbKall: (json) => dbKall(json, lager, dbLogg) };
}
function dbKall(json, lager, dbLogg) {
  const { op, sti, data, eier, kanSkrive, dbAvviser } = JSON.parse(json);
  dbLogg.push([op, String(sti)]);
  const svar = (v) => JSON.stringify({ svar: v === undefined ? null : v });
  const avvis = (m, kode = 'invalid_argument') => JSON.stringify({ feil: m, kode });
  const deler = String(sti).split('/');
  if (!['arbeidsomrader', 'tekster', 'innlegg', 'utkast'].includes(deler[0])) return avvis('Ingen regel for stien.');
  if (deler[0] === 'utkast' && eier !== true) return avvis('Avvist av reglene (utkast: read owner, write owner).', 'permission_denied');
  if (op === 'get') return svar(lager.has(sti) ? lager.get(sti) : null);
  if (op === 'list') {
    const ut = [];
    for (const [k, v] of lager) if (k.startsWith(sti + '/') && !k.slice(sti.length + 1).includes('/')) ut.push([k.slice(sti.length + 1), v]);
    return svar(ut.sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  }
  // Som i claude.ai: uten skrivetilgang på nettstedet («Viewer») avvises all skriving.
  if ((op === 'set' || op === 'delete') && (kanSkrive === false || dbAvviser)) return avvis('Skriving avvist: ingen skrivetilgang.', 'permission_denied');
  if (deler.length % 2 !== 0) return avvis('Et dokument må ha et partall antall ledd.');
  if (['tekster', 'innlegg'].includes(deler[0]) && eier !== true) return avvis('Skriving avvist av reglene (write owner).');
  if (op === 'set') {
    if (JSON.stringify(data).length > MAKS) return avvis('Dokumentet er for stort.');
    lager.set(sti, data);
    return svar(true);
  }
  if (op === 'delete') { lager.delete(sti); return svar(true); }
  return avvis('Ukjent operasjon.');
}
/** Den falske claude-kjøretiden. Kjøres i siden før sidens egne skript. */
function falskClaude(cfg) {
  if (cfg.ingen) { window.claude = { use: async () => null }; return; }
  const kall = (op, sti, data) => window.tuTestDb(JSON.stringify({ op, sti, data, eier: cfg.eier, kanSkrive: cfg.kanSkrive, dbAvviser: !!cfg.dbAvviser })).then((s) => {
    const r = JSON.parse(s);
    if (r.feil) { const e = new Error(r.feil); e.code = r.kode; throw e; }
    return r.svar;
  });
  const dyp = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(dyp); Object.freeze(o); } return o; };
  const snapDok = (id, d) => ({ id, exists: d !== null && d !== undefined, data: () => (d === null || d === undefined ? undefined : dyp(d)) });
  const doc = (sti) => ({
    id: sti.split('/').pop(), path: sti,
    get: async () => snapDok(sti.split('/').pop(), await kall('get', sti)),
    set: (d) => kall('set', sti, JSON.parse(JSON.stringify(d))).then(() => undefined),
    delete: () => kall('delete', sti).then(() => undefined),
  });
  const collection = (sti) => ({
    doc: (id) => doc(sti + '/' + id),
    get: async () => { const l = await kall('list', sti); return { docs: l.map(([id, d]) => snapDok(id, d)), size: l.length, empty: !l.length }; },
    onSnapshot(cb, err) {
      let sist = null;
      let stopp = false;
      const tikk = async () => {
        if (stopp) return;
        try {
          const l = await kall('list', sti);
          const j = JSON.stringify(l);
          if (j !== sist) { sist = j; cb({ docs: l.map(([id, d]) => snapDok(id, d)), size: l.length, empty: !l.length }); }
        } catch (e) { if (err) err(e); }
        setTimeout(tikk, 250);
      };
      tikk();
      return () => { stopp = true; };
    },
  });
  const db = { doc, collection };
  // Katalogen over personer i «organisasjonen» (navn slås opp med profiles(), søk med search()).
  const KATALOG = { user_eier_7f3a9c01: 'Eva Eier', user_les_2b8d4e02: 'Lars Leser', user_tredje_00c3: 'Tora Tredje', user_mobil_00d4: 'Mona Mobil' };
  const profil = (id) => ({ id, name: KATALOG[id] || '', avatarUrl: 'data:,', color: '#000', email: null, isMe: id === cfg.id, guest: false, roles: null });
  // kanSkrive: false = «Viewer» (skriving avvises), null = claude.ai svarer ikke på can() (ukjent), ellers kan skrive.
  const kan = async () => (cfg.kanSkrive === null ? null : cfg.kanSkrive !== false);
  const user = { id: async () => cfg.id, isOwner: async () => cfg.eier, canEdit: kan, can: kan,
    profiles: async (ids) => Object.fromEntries([].concat(ids).map((id) => [id, profil(id)])),
    search: async (q) => Object.keys(KATALOG).filter((id) => KATALOG[id].toLowerCase().includes(String(q).toLowerCase())).slice(0, 8).map(profil) };
  // Nedlasting (capability downloads) bare når testen ber om det: lagrer filene i window.__tuNedlastinger og avviser filendelser
  // som claude.ai ikke tar imot (samme liste som i claude.ai, så .odt og .ods går til reserven med en vanlig nedlastingslenke).
  const TILLATT = 'gif png jpg jpeg webp mp4 webm mov txt json md docx pptx epub csv ttf html svg pdf xlsx zip fig ics mp3 m4a tif tiff otf woff2 psd ai sketch step stp stl 3mf'.split(' ');
  const downloads = cfg.nedlasting ? { save: async ({ filename, data }) => {
    const ext = ((/\.([A-Za-z0-9]+)$/.exec(String(filename)) || [])[1] || '').toLowerCase();
    if (!TILLATT.includes(ext)) { const e = new Error('Filtypen er ikke tillatt.'); e.code = 'rejected_extension'; throw e; }
    let b;
    if (typeof data === 'string') b = new TextEncoder().encode(data);
    else if (data instanceof Blob) b = new Uint8Array(await data.arrayBuffer());
    else if (data instanceof ArrayBuffer) b = new Uint8Array(data);
    else if (ArrayBuffer.isView(data)) b = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    else { const e = new Error('Ugyldige data.'); e.code = 'bad_request'; throw e; }
    if (!b.length) { const e = new Error('Tom fil.'); e.code = 'bad_request'; throw e; }
    let bin = '';
    for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    (window.__tuNedlastinger ||= []).push({ filename, b64: btoa(bin) });
    return { status: 'saved' };
  } } : null;
  window.claude = { use: async (navn) => (navn === 'db' ? db : navn === 'user' ? user : navn === 'downloads' ? downloads : null) };
}

module.exports = { lagDb, falskClaude };
