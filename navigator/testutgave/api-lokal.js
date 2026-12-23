/* Navigatøren, testutgaven – lese-API-et uten PHP.
 * En ren JS-port av navigator/api/index.php (alle GET-rutene appen bruker): meta, omrader, pakke/{id}, tjeneste/{id},
 * rolle/{id}, eier/{id}, sok, enkelttilganger og kart, med Altinn 2-regelen, filtrene (versjon, a2, for, enkeltvis)
 * og de samme feilmeldingene (400/404/405). Svarene skal være lik JSON som PHP-API-et gir; det sjekkes av
 * verktoy/test-testutgave-api.js, som kjører begge side om side.
 *
 * Modulen har ingen avhengighet til nettleseren: lagApi({ hent }) får en funksjon som henter datafilene
 * (hent('pakker') → tolket JSON, hent('kart', true) → tekst, hent('detaljer/d-07') → én del av tjenestedetaljene).
 * I nettleseren kobles den inn av testutgave.js (fetch-omkobling for stier som begynner på api/).
 *
 * Forskjeller fra PHP som ikke påvirker svaret: ingen ETag/304 og ingen filcache (HEAD gir tom kropp, som i PHP).
 * Tjenestedetaljene (17 MB i PHP-utgaven) er delt i 64 filer etter FNV-1a-hash av tjeneste-id-en (se detaljdel()).
 * Tallene i meta for standardmodus som krever alle reglene (tjenester uten regler, antall tilganger) er regnet ut
 * på forhånd av bygg-testutgave.py i data/regelsammendrag.json, med samme definisjon som meta_altinn3() i PHP. */

export const DETALJDELER = 64;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,200}$/;
const STANDARDTEMA = 'petrol';
const TEMAER = [
  ['petrol', 'Petrol'], ['petrol-graa', 'Petrol grå'], ['skog', 'Skog'], ['fjord', 'Fjord'], ['kontrollrom', 'Kontrollrom'],
  ['avis', 'Avis'], ['raster', 'Raster'], ['terminal', 'Terminal'], ['lune', 'Lune'], ['bento', 'Bento'], ['kartotek', 'Kartotek'],
].map(([id, navn]) => ({ id, navn }));
const ROLLE_TILGANG_GRENSE = 500;
const A2_REFERANSEKILDE = 'Altinn2';
const A2_REFERANSETYPER = ['ServiceCode', 'ServiceEditionCode', 'ServiceEditionVersion'];
const A2_KILDEETIKETT = 'Altinn 2';
const A2_TYPEETIKETTER = ['Altinn 2 tjenestekode', 'Altinn 2 utgavekode', 'Altinn 2 utgaveversjon'];
export const HANDLINGSREKKEFOLGE = ['instantiate', 'read', 'write', 'complete', 'confirm', 'sign', 'delete', 'subscribe', 'access', 'scopeaccess'];

export class ApiFeil extends Error {
  constructor(melding, status, kode = null, ekstra = {}) {
    super(melding);
    this.status = status;
    this.kode = kode;
    this.ekstra = ekstra;
  }
}

/* ---------- PHP-like hjelpere ---------- */

/** FNV-1a (32 bit) over tegnkodene; id-ene er ASCII (ID_RE), så det er det samme som over bytene (som i Python-bygget). */
export function detaljdel(id) {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return 'd-' + String(h % DETALJDELER).padStart(2, '0');
}

/** PHPs trim(): bare " \t\n\r\0\x0B". */
export const phpTrim = (s) => String(s).replace(/^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g, '');
/** Antall tegn (kodepunkter), som mb_strlen. */
export const mbLen = (s) => [...String(s)].length;
/** mb_strtolower (ingen kontekstavhengig sluttsigma, slik PHP gjør det). */
export const mbLower = (s) => String(s).replace(/Σ/g, 'σ').toLowerCase();
/** strcmp: sammenligner UTF-8-bytene, det vil si kodepunktene. */
export function strcmp(a, b) {
  if (a === b) return 0;
  const x = [...a], y = [...b];
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const d = x[i].codePointAt(0) - y[i].codePointAt(0);
    if (d) return d < 0 ? -1 : 1;
  }
  return x.length === y.length ? 0 : x.length < y.length ? -1 : 1;
}
const NORSK_SORT = { æ: '{', ø: '|', å: '}' };
export const sammenlignNorsk = (a, b) => strcmp(mbLower(a).replace(/[æøå]/g, (c) => NORSK_SORT[c]), mbLower(b).replace(/[æøå]/g, (c) => NORSK_SORT[c]));
const NORM = {
  æ: 'ae', ø: 'o', å: 'a', é: 'e', è: 'e', ê: 'e', ü: 'u', ö: 'o', ä: 'a', á: 'a', à: 'a', ó: 'o', ò: 'o', ô: 'o', í: 'i', ú: 'u',
  č: 'c', š: 's', ž: 'z', đ: 'd', ŋ: 'n', ŧ: 't', '–': '-', '—': '-',
};
const NORM_RE = new RegExp('[' + Object.keys(NORM).join('') + ']', 'g');
// PCRE med /u (UCP): \s er tab, LF, VT, FF, CR, NEL, alle Zs og U+2028/2029 (ikke U+FEFF, som JS tar med).
const MELLOMROM_RE = /[\t\n\x0B\f\r\x85\u2028\u2029\p{Zs}]+/gu;
export const norm = (t) => mbLower(t).replace(NORM_RE, (c) => NORM[c]).replace(MELLOMROM_RE, ' ');
/** PHPs sannhetsverdi for en verdi fra JSON («0», '', null, 0, [] er usanne). */
const sann = (v) => !(v === null || v === undefined || v === false || v === 0 || v === '' || v === '0' || (Array.isArray(v) && v.length === 0));
/** Sortering av handlinger som r_handlingssort i roller.php. */
export function handlingssort(h) {
  const u = [...new Set(h)];
  const ix = (a) => { const i = HANDLINGSREKKEFOLGE.indexOf(a); return i < 0 ? 99 : i; };
  return u.sort((a, b) => ix(a) - ix(b) || strcmp(a, b));
}

/**
 * Gjør en verdi lik det PHP sender etter json_decode(…, true) og json_encode: tomme objekter blir [], og objekter med
 * nøklene "0", "1" … i rekkefølge blir lister. Brukes på dataene ved lasting og på svaret før utsending.
 */
export function somPhp(v) {
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) v[i] = somPhp(v[i]);
    return v;
  }
  if (v === null || typeof v !== 'object') return v;
  const k = Object.keys(v);
  if (!k.length) return [];
  for (const n of k) v[n] = somPhp(v[n]);
  if (k.every((n, i) => n === String(i))) return k.map((n) => v[n]);
  return v;
}

/**
 * Spørrestrengen tolket som PHPs $_GET: + og %XX dekodes, siste verdi vinner, «navn[…]» gir en liste
 * (som alltid er ugyldig for parametrene her), mellomrom og punktum i navnet blir _.
 */
export function phpQuery(qs) {
  const ut = new Map();
  const dekod = (s) => {
    const byte = [];
    const t = s.replace(/\+/g, ' ');
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (c === '%' && /^[0-9A-Fa-f]{2}$/.test(t.slice(i + 1, i + 3))) { byte.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2; } else {
        for (const b of new TextEncoder().encode(c)) byte.push(b);
      }
    }
    return new TextDecoder().decode(new Uint8Array(byte));
  };
  for (const del of String(qs || '').split('&')) {
    if (!del) continue;
    const i = del.indexOf('=');
    let navn = dekod(i < 0 ? del : del.slice(0, i));
    const verdi = dekod(i < 0 ? '' : del.slice(i + 1));
    navn = navn.replace(/^ +/, '');
    if (!navn) continue;
    const b = navn.indexOf('[');
    if (b > 0 && navn.indexOf(']', b) > 0) {
      const n = navn.slice(0, b).replace(/[ .]/g, '_');
      const liste = Array.isArray(ut.get(n)) ? ut.get(n) : [];
      liste.push(verdi);
      ut.set(n, liste);
      continue;
    }
    ut.set(navn.replace(/[ .[]/g, '_'), verdi);
  }
  return ut;
}

/* ---------- API-et ---------- */

export function lagApi({ hent }) {
  let dataLofte = null;
  const deler = new Map();

  async function bygg() {
    const navn = ['meta', 'omrader', 'pakker', 'roller', 'tjenester', 'eiere', 'tilganger', 'regelsammendrag'];
    const filer = await Promise.all(navn.map((n) => hent(n)));
    const d = Object.fromEntries(navn.map((n, i) => [n, somPhp(filer[i])]));
    const omr = new Map(d.omrader.map((o) => [o.id, o]));
    const pak = new Map(d.pakker.map((p) => [p.id, p]));
    const rol = new Map(d.roller.map((r) => [r.id, r]));
    const eie = new Map(d.eiere.map((e) => [e.id, e]));
    const tjenester = new Map(Object.entries(d.tjenester));
    const tilganger = new Map(Object.entries(d.tilganger).map(([tid, m]) => [tid, Object.entries(m)]));
    const perPakke = new Map();
    const perRolle = new Map();
    for (const [tid, m] of tilganger) {
      for (const [nokkel, h] of m) {
        const i = nokkel.indexOf(':');
        const typ = nokkel.slice(0, i), id = nokkel.slice(i + 1);
        const mal = typ === 'pakke' ? perPakke : typ === 'rolle' ? perRolle : null;
        if (!mal) continue;
        if (!mal.has(id)) mal.set(id, new Map());
        mal.get(id).set(tid, h);
      }
    }
    const a2roller = new Set(d.roller.filter((r) => r.altinn2).map((r) => r.id));
    const a2avledet = new Set();
    for (const r of d.roller) {
      const tids = [...(perRolle.get(r.id) || new Map()).keys()];
      const pakker = r.pakker ?? [];
      if (!r.altinn2 && r.kilde === 'Ukjent' && (!Array.isArray(pakker) || pakker.length === 0) && tids.length
        && tids.every((tid) => !!(tjenester.get(tid) || {}).altinn2)) a2avledet.add(r.id);
    }
    const D = { meta: d.meta, a2roller, a2avledet, omradeliste: d.omrader, omrader: omr, pakker: pak, roller: rol, tjenester, eiere: eie, tilganger, perPakke, perRolle };
    D.meta3 = metaAltinn3(D, d.regelsammendrag);
    return D;
  }
  const data = () => (dataLofte ||= bygg().catch((f) => { dataLofte = null; throw f; }));

  async function tjenestedetaljer(id) {
    const del = detaljdel(id);
    if (!deler.has(del)) {
      const l = hent('detaljer/' + del).then((x) => somPhp(x));
      deler.set(del, l);
      l.catch(() => deler.delete(del));
    }
    const x = (await deler.get(del))[id];
    return x && typeof x === 'object' && !Array.isArray(x) ? x : null;
  }

  /* ----- meta for standardmodus ----- */
  function metaAltinn3(D, sammendrag) {
    const m = structuredClone(D.meta);
    let tjenester = 0, utenRegler = 0, utenRegisterpost = 0, bareIPakkeApi = 0, utenEier = 0, par = 0;
    const brukteHandlinger = new Set();
    const brukteRoller = new Set();
    for (const [tid, t] of D.tjenester) {
      if (t.altinn2) continue;
      tjenester++;
      const x = sammendrag[tid] || null;
      const kilde = x ? x.k : 'ingen';
      utenRegisterpost += kilde !== 'tjenesteregisteret' ? 1 : 0;
      bareIPakkeApi += kilde === 'pakke-API' ? 1 : 0;
      utenEier += sann(t.eier) ? 0 : 1;
      if (!x || x.h === null) utenRegler++;
      else par += x.h;
      for (const [nokkel, akt] of D.tilganger.get(tid) || []) {
        const i = nokkel.indexOf(':');
        const typ = nokkel.slice(0, i), id = nokkel.slice(i + 1);
        if (typ === 'rolle' && D.a2roller.has(id)) continue;
        if (typ === 'rolle') brukteRoller.add(id);
        for (const a of akt) brukteHandlinger.add(a);
      }
    }
    let roller = 0;
    for (const r of D.roller.values()) roller += r.altinn2 || D.a2avledet.has(r.id) ? 0 : 1;
    let eiere = 0;
    for (const e of D.eiere.values()) if (e.tjenester.some((tid) => D.tjenester.has(tid) && !D.tjenester.get(tid).altinn2)) eiere++;
    let enkelt = 0;
    for (const t of D.tjenester.values()) enkelt += !t.altinn2 && sann(t.enkeltvis) ? 1 : 0;
    const antall = { ...m.antall };
    delete antall.altinn2Roller; delete antall.altinn2Tjenester; delete antall.altinn2Enkelttilganger;
    m.antall = { roller, tilganger: par, tjenester, eiere, enkelttilganger: enkelt };
    for (const [k, v] of Object.entries(antall)) if (!(k in m.antall)) m.antall[k] = v;
    const hl = {};
    for (const [k, v] of Object.entries(m.handlinger || {})) if (brukteHandlinger.has(k)) hl[k] = v;
    m.handlinger = hl;
    const km = Array.isArray(m.kjenteMangler) ? {} : { ...(m.kjenteMangler || {}) };
    km.tjenesterUtenRegler = utenRegler;
    km.tjenesterUtenRegisterpost = utenRegisterpost;
    km.tjenesterBareIPakkeApi = bareIPakkeApi;
    km.tjenesterUtenEier = utenEier;
    km.rollekoderUtenTreff = (km.rollekoderUtenTreff || []).filter((k) => brukteRoller.has(mbLower(String(k))));
    m.kjenteMangler = km;
    return m;
  }

  /* ----- parametre ----- */
  function lagParam(q) {
    const param = (navn, standard = '') => {
      const v = q.has(navn) ? q.get(navn) : standard;
      if (typeof v !== 'string') throw new ApiFeil(`Ugyldig verdi for «${navn}». Parameteren kan bare ha én verdi.`, 400);
      return phpTrim(v);
    };
    const bryter = (navn) => {
      const v = param(navn).toLowerCase();
      if (['', '0', 'false', 'nei'].includes(v)) return false;
      if (['1', 'true', 'ja'].includes(v)) return true;
      throw new ApiFeil(`Ugyldig verdi for «${navn}». Bruk 1 eller 0.`, 400);
    };
    const versjon = () => {
      const v = param('versjon').toLowerCase();
      if (v === '') return bryter('a2') ? 'begge' : '3';
      if (v === '3' || v === 'altinn3') return '3';
      if (v === '2' || v === 'altinn2') return '2';
      if (v === 'begge' || v === 'alle') return 'begge';
      throw new ApiFeil('Ugyldig verdi for «versjon». Bruk 3, 2 eller begge.', 400);
    };
    const gruppefilter = () => {
      const f = param('for').toLowerCase();
      if (f === '' || f === 'alle') return null;
      if (f === 'person') return 'Person';
      if (f === 'virksomhet' || f === 'organisasjon') return 'Organisasjon';
      throw new ApiFeil('Ugyldig verdi for «for». Bruk person eller virksomhet.', 400);
    };
    const enkeltvisfilter = (standard = null) => {
      let v = param('enkeltvis').toLowerCase();
      if (v === '' && standard !== null) v = standard;
      if (v === '' || v === 'alle') return null;
      if (['1', 'true', 'ja'].includes(v)) return true;
      if (['0', 'false', 'nei'].includes(v)) return false;
      throw new ApiFeil('Ugyldig verdi for «enkeltvis». Bruk 1, 0 eller alle.', 400);
    };
    const filtre = () => ({ versjon: versjon(), gruppe: gruppefilter(), enkeltvis: enkeltvisfilter() });
    return { param, bryter, versjon, gruppefilter, enkeltvisfilter, filtre };
  }

  /* ----- felles oppslag ----- */
  const versjonPasser = (a2, versjon) => versjon === 'begge' || (versjon === '2' ? a2 : !a2);
  const enkeltvisPasser = (t, ev) => ev === null || sann(t.enkeltvis) === ev;
  function tjenesteGjelder(t, gruppe) {
    const g = Array.isArray(t.gjelderFor) ? t.gjelderFor : [];
    if (gruppe === null || !g.length) return true;
    const pers = ['PrivatePerson', 'SelfRegisteredUser'];
    return gruppe === 'Person' ? g.some((x) => pers.includes(x)) : g.some((x) => !pers.includes(x));
  }
  function sjekkId(id) {
    if (!ID_RE.test(id)) throw new ApiFeil('Ugyldig id.', 400);
    return id;
  }
  const tjenesteSynlig = (D, tid, versjon) => D.tjenester.has(tid) && versjonPasser(!!D.tjenester.get(tid).altinn2, versjon);
  function rolleSynlig(D, r, versjon) {
    if (versjon === '3' && D.a2avledet.has(r.id)) return false;
    return versjonPasser(!!r.altinn2, versjon);
  }
  function pakkeTilganger(D, p, versjon) {
    const ut = new Map();
    const regler = D.perPakke.get(p.id) || new Map();
    for (const tid of p.tjenester) {
      if (tjenesteSynlig(D, String(tid), versjon)) ut.set(String(tid), regler.get(String(tid)) ?? []);
    }
    return ut;
  }
  function pakkeSynlig(D, p, f) {
    if (f.gruppe !== null && ((D.omrader.get(p.omrade) || {}).gruppetype ?? '') !== f.gruppe) return false;
    return f.versjon !== '2' || pakkeTilganger(D, p, '2').size > 0;
  }
  function tjenesteKort(D, tid) {
    const t = D.tjenester.get(tid);
    return { id: tid, tittel: t.tittel, eier: t.eier, eierId: t.eierId, altinn2: t.altinn2, enkeltvis: sann(t.enkeltvis) };
  }
  const erA2Rolle = (D, rid) => { const r = D.roller.get(rid); return !!r && !rolleSynlig(D, r, '3'); };
  /** Handlingene tjenesten kan velges med som enkelttilgang (r_enkelt_handlinger i roller.php). */
  function enkeltHandlinger(D, tid, versjon) {
    const h = [];
    for (const [k, l] of D.tilganger.get(tid) || []) {
      const i = k.indexOf(':');
      const typ = i < 0 ? k : k.slice(0, i), id = i < 0 ? '' : k.slice(i + 1);
      if (typ === 'rolle' && versjon === '3' && erA2Rolle(D, id)) continue;
      h.push(...l);
    }
    return handlingssort(h);
  }
  const eierTjenesterA3 = (D, e) => e.tjenester.filter((tid) => tjenesteSynlig(D, String(tid), '3'));
  const antallPakker = (D, tid) => (D.tilganger.get(tid) || []).filter(([k]) => k.startsWith('pakke:')).length;

  function a3Regler(regler, a2roller) {
    if (Array.isArray(regler)) return regler; // tom liste: ingen subjekter
    const ut = {};
    for (const [subj, akt] of Object.entries(regler)) {
      if (subj.startsWith('rolecode:') && a2roller.has(mbLower(subj.slice(9)))) continue;
      ut[subj] = akt;
    }
    return ut;
  }
  function a3Post(post) {
    if (post === null || typeof post !== 'object' || Array.isArray(post) || !Array.isArray(post.resourceReferences)) return post;
    const p = { ...post };
    p.resourceReferences = p.resourceReferences.filter((r) => r === null || typeof r !== 'object'
      || ((r.referenceSource ?? '') !== A2_REFERANSEKILDE && !A2_REFERANSETYPER.includes(r.referenceType ?? '')));
    if (!p.resourceReferences.length) delete p.resourceReferences;
    return p;
  }
  function a3Detaljer(detaljer) {
    const ut = [];
    for (const f0 of detaljer) {
      let f = f0;
      if ((f.felt ?? '') === 'resourceReferences' && f.verdi && typeof f.verdi === 'object' && !Array.isArray(f.verdi) && f.verdi.rader != null) {
        const rader = f.verdi.rader.filter((r) => (r[0] ?? '') !== A2_KILDEETIKETT && !A2_TYPEETIKETTER.includes(r[1] ?? ''));
        if (!rader.length) continue;
        f = { ...f, verdi: { ...f.verdi, rader } };
      }
      ut.push(f);
    }
    return ut;
  }
  function utenAltinn2Felt(v) {
    if (Array.isArray(v)) return v.map(utenAltinn2Felt);
    if (v === null || typeof v !== 'object') return v;
    const ut = {};
    for (const [k, x] of Object.entries(v)) if (k !== 'altinn2') ut[k] = utenAltinn2Felt(x);
    return ut;
  }

  /* ----- rutene ----- */
  function utvalg(D, f) {
    let omrader = 0, pakker = 0, tilganger = 0;
    const iPakker = new Set();
    for (const o of D.omradeliste) {
      if (f.gruppe !== null && o.gruppetype !== f.gruppe) continue;
      let n = 0;
      for (const pid of o.pakker) {
        const p = D.pakker.get(pid);
        if (!pakkeSynlig(D, p, f)) continue;
        n++;
        for (const [tid, h] of pakkeTilganger(D, p, f.versjon)) { iPakker.add(tid); tilganger += h.length; }
      }
      pakker += n;
      omrader += n > 0 ? 1 : 0;
    }
    let tjenester = 0, roller = 0, enkelt = 0;
    for (const t of D.tjenester.values()) tjenester += versjonPasser(!!t.altinn2, f.versjon) ? 1 : 0;
    for (const r of D.roller.values()) roller += rolleSynlig(D, r, f.versjon) ? 1 : 0;
    for (const t of D.tjenester.values()) enkelt += sann(t.enkeltvis) && versjonPasser(!!t.altinn2, f.versjon) && tjenesteGjelder(t, f.gruppe) ? 1 : 0;
    return {
      versjon: f.versjon, for: f.gruppe === 'Person' ? 'person' : f.gruppe === 'Organisasjon' ? 'virksomhet' : 'alle',
      omrader, pakker, tjenester, tjenesterIPakker: iPakker.size, pakketilganger: tilganger, roller, enkelttilganger: enkelt,
    };
  }
  function ruteMeta(D, P) {
    const f = P.filtre();
    const meta = f.versjon === '3' ? D.meta3 : D.meta;
    return { ...meta, temaer: TEMAER, standardTema: STANDARDTEMA, utvalg: utvalg(D, f) };
  }
  function ruteOmrader(D, P) {
    const f = P.filtre();
    const ut = [];
    for (const o of D.omradeliste) {
      if (f.gruppe !== null && o.gruppetype !== f.gruppe) continue;
      const pakker = [];
      for (const pid of o.pakker) {
        const p = D.pakker.get(pid);
        if (!pakkeSynlig(D, p, f)) continue;
        const t = pakkeTilganger(D, p, f.versjon);
        let n = 0;
        for (const h of t.values()) n += h.length;
        pakker.push({ id: pid, navn: p.navn, antallTjenester: t.size, antallTilganger: n });
      }
      if (!pakker.length && f.versjon === '2') continue;
      ut.push({ id: o.id, navn: o.navn, gruppe: o.gruppe, gruppetype: o.gruppetype, beskrivelse: o.beskrivelse, ikon: o.ikon, pakker });
    }
    return ut;
  }
  function rutePakke(D, P, id) {
    const p0 = D.pakker.get(sjekkId(id).toLowerCase());
    if (!p0) throw new ApiFeil('Fant ikke tilgangspakken.', 404);
    const f = P.filtre();
    const p = { ...p0 };
    const roller = [];
    for (const rid of p.roller) {
      const r = D.roller.get(rid);
      if (rolleSynlig(D, r, f.versjon)) roller.push({ id: rid, navn: r.navn, kilde: r.kilde, altinn2: r.altinn2 });
    }
    const tilganger = [];
    let antall = 0;
    for (const [tid, h] of pakkeTilganger(D, p, f.versjon)) {
      if (!enkeltvisPasser(D.tjenester.get(tid), f.enkeltvis)) continue;
      tilganger.push({ tjeneste: tjenesteKort(D, tid), handlinger: h });
      antall += h.length;
    }
    const o = D.omrader.get(p.omrade);
    if (f.versjon === '3') {
      p.tjenester = p.tjenester.filter((tid) => tjenesteSynlig(D, String(tid), '3'));
      p.roller = p.roller.filter((rid) => rolleSynlig(D, D.roller.get(rid), '3'));
    }
    return {
      pakke: p, omrade: { id: o.id, navn: o.navn, gruppetype: o.gruppetype }, roller, tilganger,
      antall: { tjenester: tilganger.length, tilganger: antall, roller: roller.length }, synligMedFiltre: pakkeSynlig(D, p, f),
    };
  }
  async function ruteTjeneste(D, P, id0) {
    let id = sjekkId(id0);
    let t = D.tjenester.get(id) ?? null;
    if (t === null) {
      const lav = id.toLowerCase();
      for (const [k, v] of D.tjenester) if (k.toLowerCase() === lav) { id = k; t = v; break; }
    }
    if (t === null) throw new ApiFeil('Fant ikke tjenesten.', 404);
    const f = P.filtre();
    if (f.versjon === '3' && t.altinn2) throw new ApiFeil('Fant ikke tjenesten.', 404);
    const alle = P.bryter('alle');
    const fp = { ...f, versjon: 'begge' };
    const pakker = [], roller = [];
    const sett = new Set();
    for (const [nokkel, h] of D.tilganger.get(id) || []) {
      const i = nokkel.indexOf(':');
      const typ = nokkel.slice(0, i), sid = nokkel.slice(i + 1);
      if (typ === 'pakke') {
        const p = D.pakker.get(sid);
        sett.add(sid);
        if (pakkeSynlig(D, p, fp)) pakker.push({ id: sid, navn: p.navn, omrade: p.omrade, handlinger: h });
      } else if (typ === 'rolle') {
        const r = D.roller.get(sid);
        if (rolleSynlig(D, r, f.versjon)) roller.push({ id: sid, navn: r.navn, kilde: r.kilde, altinn2: r.altinn2, handlinger: h });
      }
    }
    for (const [pid, p] of D.pakker) {
      if (!sett.has(pid) && p.tjenester.includes(id) && pakkeSynlig(D, p, fp)) pakker.push({ id: pid, navn: p.navn, omrade: p.omrade, handlinger: [] });
    }
    pakker.sort((a, b) => sammenlignNorsk(a.navn, b.navn));
    roller.sort((a, b) => sammenlignNorsk(a.navn, b.navn));
    const eier = t.eierId !== null && t.eierId !== undefined ? { id: t.eierId, navn: t.eier } : null;
    const det = await tjenestedetaljer(id);
    const a3 = f.versjon === '3';
    const ut = {
      tjeneste: { id, ...t }, eier, gisAv: { pakker, roller },
      enkeltHandlinger: sann(t.enkeltvis) ? enkeltHandlinger(D, id, f.versjon) : [],
      detaljer: a3 ? a3Detaljer((det && det.detaljer) ?? []) : ((det && det.detaljer) ?? []),
      detaljkilde: (det && det.kilde) ?? 'ingen',
    };
    if (alle) {
      const regler = (det && det.regler) ?? null;
      ut.raa = {
        kilde: (det && det.kilde) ?? 'ingen',
        post: a3 ? a3Post((det && det.raa) ?? null) : ((det && det.raa) ?? null),
        regler: a3 && regler !== null && typeof regler === 'object' ? a3Regler(regler, D.a2roller) : regler,
      };
    }
    return ut;
  }
  function ruteRolle(D, P, id) {
    const r = D.roller.get(sjekkId(id).toLowerCase());
    if (!r) throw new ApiFeil('Fant ikke rollen.', 404);
    const f = P.filtre();
    if (f.versjon === '3' && !rolleSynlig(D, r, '3')) throw new ApiFeil('Fant ikke rollen.', 404);
    const pakker = [];
    for (const pid of r.pakker) {
      const p = D.pakker.get(pid);
      if (pakkeSynlig(D, p, f)) pakker.push({ id: pid, navn: p.navn, omrade: p.omrade });
    }
    const direkte = [];
    for (const [tid, h] of D.perRolle.get(r.id) || []) {
      if (tjenesteSynlig(D, tid, f.versjon) && enkeltvisPasser(D.tjenester.get(tid), f.enkeltvis)) {
        const t = D.tjenester.get(tid);
        direkte.push({ tjeneste: { id: tid, tittel: t.tittel, eier: t.eier, enkeltvis: sann(t.enkeltvis) }, handlinger: h });
      }
    }
    direkte.sort((a, b) => sammenlignNorsk(a.tjeneste.tittel, b.tjeneste.tittel));
    return {
      rolle: r, pakker, direkteTilganger: direkte.slice(0, ROLLE_TILGANG_GRENSE),
      antall: { pakker: pakker.length, direkteTilganger: direkte.length, vist: Math.min(direkte.length, ROLLE_TILGANG_GRENSE) },
    };
  }
  function ruteEier(D, P, id) {
    const e = D.eiere.get(sjekkId(id).toLowerCase());
    if (!e) throw new ApiFeil('Fant ikke tjenesteeieren.', 404);
    const f = P.filtre();
    const a3 = f.versjon === '3';
    const egne = a3 ? eierTjenesterA3(D, e) : e.tjenester;
    if (a3 && !egne.length) throw new ApiFeil('Fant ikke tjenesteeieren.', 404);
    const tjenester = [];
    let skjult = 0, skjultA2 = 0;
    for (const tid of e.tjenester) {
      if (!tjenesteSynlig(D, tid, f.versjon)) {
        skjult++;
        skjultA2 += (D.tjenester.get(tid) || {}).altinn2 ? 1 : 0;
        continue;
      }
      const n = antallPakker(D, tid);
      const t = D.tjenester.get(tid);
      if (!enkeltvisPasser(t, f.enkeltvis)) continue;
      tjenester.push({ id: tid, tittel: t.tittel, altinn2: t.altinn2, enkeltvis: sann(t.enkeltvis), antallPakker: n });
    }
    tjenester.sort((a, b) => sammenlignNorsk(a.tittel, b.tittel));
    const eier = { ...e };
    delete eier.tjenester;
    eier.antallTjenester = egne.length;
    const antall = a3 ? { tjenester: tjenester.length } : { tjenester: tjenester.length, skjulte: skjult, skjulteAltinn2: skjultA2 };
    return { eier, tjenester, antall };
  }
  function ruteSok(D, P) {
    const q = P.param('q');
    if (mbLen(q) < 2) throw new ApiFeil('Søket må ha minst 2 tegn.', 400);
    if (mbLen(q) > 100) throw new ApiFeil('Søket er for langt.', 400);
    const type = P.param('type', 'alle');
    if (!['alle', 'pakke', 'tjeneste', 'rolle', 'eier'].includes(type)) throw new ApiFeil('Ugyldig type. Bruk alle, pakke, tjeneste, rolle eller eier.', 400);
    const gs = P.param('grense', '50');
    const gm = /^[ \t\n\r\0\x0B]*([+-]?(?:0|[1-9][0-9]*))[ \t\n\r\0\x0B]*$/.exec(gs);
    const grense = gm ? Number(gm[1]) : NaN;
    if (!Number.isSafeInteger(grense) || grense < 1 || grense > 200) throw new ApiFeil('Ugyldig grense. Bruk et heltall fra 1 til 200.', 400);
    const f = P.filtre();
    const nq = norm(q);
    const treff = [];
    const rang = (...tekster) => {
      let best = null;
      for (const t of tekster) {
        if (t === '') continue;
        const n = norm(t);
        const r = n === nq ? 0 : n.startsWith(nq) ? 1 : (n.includes(' ' + nq) || n.includes('-' + nq) || n.includes('(' + nq)) ? 2 : n.includes(nq) ? 3 : null;
        if (r !== null && (best === null || r < best)) best = r;
      }
      return best;
    };
    const typeOrden = { pakke: 0, rolle: 1, eier: 2, tjeneste: 3 };
    const legg = (typ, id, navn, under, r, ekstra = {}) => {
      if (r !== null) treff.push({ type: typ, id, navn, undertekst: under, ...ekstra, _r: r, _t: typeOrden[typ] });
    };
    if (type === 'alle' || type === 'pakke') {
      for (const p of D.pakker.values()) {
        if (pakkeSynlig(D, p, f)) {
          const o = D.omrader.get(p.omrade);
          legg('pakke', p.id, p.navn, o.navn + ' · ' + (o.gruppetype === 'Person' ? 'Privatperson' : 'Virksomhet'), rang(p.navn, p.id));
        }
      }
    }
    if (type === 'alle' || type === 'rolle') {
      for (const r of D.roller.values()) if (rolleSynlig(D, r, f.versjon)) legg('rolle', r.id, r.navn, sann(r.kilde) ? r.kilde : 'Rolle', rang(r.navn, r.id));
    }
    if (type === 'alle' || type === 'eier') {
      for (const e of D.eiere.values()) {
        const egne = f.versjon === '3' ? eierTjenesterA3(D, e) : e.tjenester;
        if (!egne.length) continue;
        legg('eier', e.id, e.navn, egne.length + ' tjenester' + (sann(e.orgnr) ? ' · org.nr. ' + e.orgnr : ''), rang(e.navn, e.orgnr === null || e.orgnr === undefined ? '' : String(e.orgnr)));
      }
    }
    if (type === 'alle' || type === 'tjeneste') {
      for (const [tid, t] of D.tjenester) {
        if (versjonPasser(!!t.altinn2, f.versjon) && enkeltvisPasser(t, f.enkeltvis)) {
          legg('tjeneste', tid, t.tittel, (sann(t.eier) ? t.eier : 'Ukjent eier') + ' · ' + tid, rang(t.tittel, tid), { enkeltvis: sann(t.enkeltvis) });
        }
      }
    }
    treff.sort((a, b) => (a._r - b._r) || (a._t - b._t) || (mbLen(a.navn) - mbLen(b.navn)) || sammenlignNorsk(a.navn, b.navn));
    return treff.slice(0, grense).map((x) => { const y = { ...x }; delete y._r; delete y._t; return y; });
  }
  function ruteEnkelttilganger(D, P) {
    const f = P.filtre();
    const ev = P.enkeltvisfilter('1');
    const q = P.param('q');
    if (q !== '' && mbLen(q) < 2) throw new ApiFeil('Søket må ha minst 2 tegn.', 400);
    if (mbLen(q) > 100) throw new ApiFeil('Søket er for langt.', 400);
    const nq = norm(q);
    let eier = P.param('eier');
    if (eier !== '') {
      eier = sjekkId(eier).toLowerCase();
      if (!D.eiere.has(eier)) throw new ApiFeil('Fant ikke tjenesteeieren.', 404);
    }
    const grupper = new Map();
    const antall = { tjenester: 0, enkeltvis: 0, ikkeEnkeltvis: 0 };
    for (const [tid, t] of D.tjenester) {
      if (!versjonPasser(!!t.altinn2, f.versjon) || !tjenesteGjelder(t, f.gruppe)) continue;
      if (eier !== '' && t.eierId !== eier) continue;
      if (nq !== '' && !norm(t.tittel).includes(nq) && !norm(tid).includes(nq)) continue;
      const e = sann(t.enkeltvis);
      antall[e ? 'enkeltvis' : 'ikkeEnkeltvis']++;
      if (ev !== null && e !== ev) continue;
      antall.tjenester++;
      const gid = t.eierId ?? '';
      if (!grupper.has(gid)) grupper.set(gid, { id: t.eierId ?? null, navn: sann(t.eier) ? t.eier : 'Ukjent eier', tjenester: [] });
      grupper.get(gid).tjenester.push({
        id: tid, tittel: t.tittel, type: t.type, altinn2: t.altinn2, enkeltvis: e, synlig: t.synlig ?? null,
        gjelderFor: t.gjelderFor ?? [], antallPakker: antallPakker(D, tid),
      });
    }
    const liste = [...grupper.values()];
    liste.sort((a, b) => (Number(a.id === null) - Number(b.id === null)) || sammenlignNorsk(a.navn, b.navn));
    for (const g of liste) g.tjenester.sort((a, b) => sammenlignNorsk(a.tittel, b.tittel));
    antall.eiere = liste.length;
    return {
      filter: {
        enkeltvis: ev === null ? 'alle' : ev ? '1' : '0', q, eier,
        for: f.gruppe === 'Person' ? 'person' : f.gruppe === 'Organisasjon' ? 'virksomhet' : 'alle', versjon: f.versjon,
      },
      antall, eiere: liste,
    };
  }

  /**
   * Svarer på ett kall. sti er delen etter «api/» (uten spørrestreng), qs er spørrestrengen uten «?».
   * Gir { status, json } der json er teksten som sendes (som i PHP: {feil, status} ved feil).
   */
  async function svar(sti, qs = '', metode = 'GET') {
    const s = await svarMedKropp(sti, qs, metode);
    // Som PHP: HEAD gir samme status, men tom kropp.
    return metode === 'HEAD' ? { status: s.status, json: '' } : s;
  }
  async function svarMedKropp(sti, qs, metode) {
    const q = phpQuery(qs);
    const P = lagParam(q);
    // Som router.php: dekod stien én gang og slå sammen doble skråstreker.
    let rute = typeof q.get('r') === 'string' && q.get('r') !== '' ? q.get('r') : dekodSti(sti).replace(/\/+/g, '/');
    rute = rute.replace(/^\/+|\/+$/g, '');
    if (rute.startsWith('api/')) rute = rute.slice(4);
    try {
      if (metode !== 'GET' && metode !== 'HEAD') throw new ApiFeil('Metoden er ikke tillatt. Bruk GET.', 405);
      const deler = rute.split('/');
      const navn = deler[0];
      const arg = deler.length > 1 ? dekodSti(deler.slice(1).join('/')) : null;
      if (['pakke', 'tjeneste', 'rolle', 'eier'].includes(navn) && (arg === null || arg === '')) throw new ApiFeil('Id mangler.', 400);
      if (['meta', 'omrader', 'sok', 'kart', 'enkelttilganger'].includes(navn) && arg !== null) throw new ApiFeil('Ukjent rute.', 404);
      if (navn === 'kart') {
        const v = P.filtre().versjon;
        const tekst = await hent(v === '3' ? 'kart' : 'kart-altinn2', true);
        if (!tekst) throw new ApiFeil('Kartdataene mangler. Kjør verktoy/bygg-data.py.', 503);
        return { status: 200, json: tekst };
      }
      const D = await data();
      let ut;
      switch (navn) {
        case 'meta': ut = ruteMeta(D, P); break;
        case 'omrader': ut = ruteOmrader(D, P); break;
        case 'pakke': ut = rutePakke(D, P, arg); break;
        case 'tjeneste': ut = await ruteTjeneste(D, P, arg); break;
        case 'rolle': ut = ruteRolle(D, P, arg); break;
        case 'eier': ut = ruteEier(D, P, arg); break;
        case 'sok': ut = ruteSok(D, P); break;
        case 'enkelttilganger': ut = ruteEnkelttilganger(D, P); break;
        default: throw new ApiFeil('Ukjent rute.', 404);
      }
      if (P.versjon() === '3') ut = utenAltinn2Felt(ut);
      return { status: 200, json: JSON.stringify(somPhp(structuredClone(ut))) };
    } catch (f) {
      if (f instanceof ApiFeil) return { status: f.status, json: JSON.stringify({ feil: f.message, status: f.status }) };
      console.error('Navigatøren-API (testutgaven):', f);
      return { status: 500, json: JSON.stringify({ feil: 'Intern feil.', status: 500 }) };
    }
  }

  return {
    svar, data, tjenestedetaljer,
    // Til Egne roller (roller-lokal.js): samme oppslag som roller.php bruker fra index.php.
    hjelp: { versjonPasser, tjenesteSynlig, rolleSynlig, pakkeTilganger, pakkeSynlig, erA2Rolle, enkeltHandlinger, sann, ID_RE },
    lagParam,
  };
}

/** rawurldecode: %XX (ikke +), ugyldige sekvenser står som de er. */
export function dekodSti(s) {
  const byte = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '%' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { byte.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; } else {
      for (const b of new TextEncoder().encode(c)) byte.push(b);
    }
  }
  return new TextDecoder().decode(new Uint8Array(byte));
}

/** API-et i nettleseren: én felles instans som henter datafilene fra ../data/ (relativt til denne fila). */
let nettleserInstans = null;
export function nettleserApi() {
  nettleserInstans ||= lagApi({
    hent: async (navn, tekst = false) => {
      const s = await (globalThis.__navigatorFetch || fetch)(new URL('../data/' + navn + '.json', import.meta.url));
      if (!s.ok) throw new Error(`Fikk ikke hentet data/${navn}.json (${s.status}).`);
      return tekst ? s.text() : s.json();
    },
  });
  return nettleserInstans;
}
