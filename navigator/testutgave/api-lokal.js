/* tilganger.no, testutgaven – lese-API-et uten PHP.
 * En ren JS-port av navigator/api/index.php (alle GET-rutene appen bruker): meta, omrader, pakke/{id}, tjeneste/{id},
 * rolle/{id}, eier/{id}, sok, enkelttilganger, tjenester, rolleliste, kart og malsystemer, med filtrene (for, enkeltvis; versjon, a2 og sektor ignoreres)
 * og de samme feilmeldingene (400/404/405). Svarene skal være lik JSON som PHP-API-et gir; det sjekkes av
 * verktoy/test-testutgave-api.js, som kjører begge side om side.
 *
 * Modulen har ingen avhengighet til nettleseren: lagApi({ hent }) får en funksjon som henter datafilene
 * (hent('pakker') → tolket JSON, hent('kart', true) → tekst, hent('detaljer/d-07') → én del av tjenestedetaljene).
 * I nettleseren kobles den inn av testutgave.js (fetch-omkobling for stier som begynner på api/).
 *
 * Forskjeller fra PHP som ikke påvirker svaret: ingen ETag/304 og ingen filcache (HEAD gir tom kropp, som i PHP).
 * Tjenestedetaljene (17 MB i PHP-utgaven) er delt i 64 filer etter FNV-1a-hash av tjeneste-id-en (se detaljdel()). */

export const DETALJDELER = 64;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,200}$/;
const STANDARDTEMA = 'petrol';
const TEMAER = [
  ['petrol', 'Petrol'], ['kontrollrom', 'Kontrollrom'], ['raster', 'Høy kontrast'], ['kartotek', 'Kartotek'],
].map(([id, navn]) => ({ id, navn }));
const ROLLE_TILGANG_GRENSE = 500;
/** Statusene i tjenesteregisteret: samme tabell som verktoy/statuser.php. */
const TJENESTESTATUSER = {
  Completed: ['Fullført', 'Tjenesteeier har oppgitt at tjenesten er ferdig utviklet.', 'Navn fra Altinn Studio; forklaring fra CPSV-AP-NO.'],
  UnderDevelopment: ['Under utvikling', 'Tjenesteeier har oppgitt at tjenesten er under utvikling.', 'Altinn Studio.'],
  Deprecated: ['Avviklet', 'Tjenesteeier fraråder bruk av tjenesten.', 'Altinn Studio; forklaring fra EU-vokabularet (Felles datakatalog: «Frarådet»).'],
  Withdrawn: ['Trukket tilbake', 'Tjenesteeier har trukket tjenesten tilbake.', 'Altinn Studio.'],
  Active: ['Aktiv', 'Tjenesteeier har oppgitt at tjenesten er aktiv.', 'Ikke en av Altinns faste verdier.'],
  Discontinued: ['Nedlagt', 'Tjenesteeier har oppgitt at tjenesten er nedlagt.', 'Ikke en av Altinns faste verdier.'],
};
/** Detaljene med navn, forklaring og kilde for statusen (med_status i index.php). */
export const medStatus = (detaljer) => detaljer.map((f) => {
  const kode = f.felt === 'status' && f.verdi ? f.verdi.kode : null;
  if (typeof kode !== 'string' || kode === '') return f;
  const [tekst, forklaring, kilde] = Object.hasOwn(TJENESTESTATUSER, kode) ? TJENESTESTATUSER[kode]
    : [`Ukjent status (${kode})`, 'Ukjent status.', 'Ikke en av Altinns faste verdier.'];
  return { ...f, verdi: { kode, tekst, forklaring, kilde }, tekst };
});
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
    const navn = ['meta', 'omrader', 'pakker', 'roller', 'tjenester', 'eiere', 'tilganger', 'fjernede'];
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
    // Utfasede roller og tjenester som er tatt ut av dataene; brukes av Egne roller til å fjerne dem stille fra eldre lagrede valg.
    const fj = d.fjernede && typeof d.fjernede === 'object' && !Array.isArray(d.fjernede) ? d.fjernede : {};
    const fjernede = { roller: new Set((fj.roller || []).map((x) => mbLower(String(x)))), tjenester: new Set((fj.tjenester || []).map(String)) };
    // t.grupper: som bygg_indekser i index.php (oppgitt målgruppe og gruppen til tilgangspakkene)
    const grupper = new Map([...tjenester.keys()].map((tid) => [tid, new Set()]));
    for (const o of d.omrader) for (const pid of o.pakker) for (const tid of pak.get(pid).tjenester) grupper.get(String(tid))?.add(o.gruppetype);
    for (const [tid, t] of tjenester) {
      for (const x of t.gjelderFor || []) grupper.get(tid).add(['PrivatePerson', 'SelfRegisteredUser'].includes(x) ? 'Person' : 'Organisasjon');
      t.grupper = [...grupper.get(tid)];
      t.mangler = tjenesteMangler(tid, t, tilganger.get(tid) || []);
    }
    const D = { meta: d.meta, fjernede, omradeliste: d.omrader, omrader: omr, pakker: pak, roller: rol, tjenester, eiere: eie, tilganger, perPakke, perRolle };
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
    const filtre = () => ({ gruppe: gruppefilter(), enkeltvis: enkeltvisfilter() });
    return { param, bryter, gruppefilter, enkeltvisfilter, filtre };
  }

  /* ----- felles oppslag ----- */
  const enkeltvisPasser = (t, ev) => ev === null || sann(t.enkeltvis) === ev;
  /** tjeneste_mangler i index.php. */
  function tjenesteMangler(tid, t, regler) {
    const n = (s) => String(s ?? '').trim().toLowerCase();
    return Object.entries({ malgruppe: !(t.gjelderFor || []).length, beskrivelse: ['', n(t.tittel), n(tid)].includes(n(t.beskrivelse)),
      regler: !regler.length, tittel: n(t.tittel) === n(tid) }).filter(([, v]) => v).map(([k]) => k);
  }
  const manglerGruppe = (t) => !(t.grupper || []).length;
  const gjelderBegge = (t) => t.grupper.length > 1;
  const tjenesteGjelder = (t, gruppe) => gruppe === null || manglerGruppe(t) || t.grupper.includes(gruppe);
  /** rolle_gjelder i index.php: om rollen hører til valgt gruppe (for=). */
  const PERSONROLLER = ['folkeregisteret', 'vergemal', 'brukertype', 'dodsbo'];
  function rolleGjelder(r, gruppe) {
    const person = r.gruppe !== undefined && r.gruppe !== null ? PERSONROLLER.includes(r.gruppe) : r.id === 'privatperson' || r.kilde === 'Sivilrettsforvaltningen';
    return gruppe === null || person === (gruppe === 'Person');
  }
  function sjekkId(id) {
    if (!ID_RE.test(id)) throw new ApiFeil('Ugyldig id.', 400);
    return id;
  }
  function pakkeTilganger(D, p) {
    const ut = new Map();
    const regler = D.perPakke.get(p.id) || new Map();
    for (const tid of p.tjenester) {
      if (D.tjenester.has(String(tid))) ut.set(String(tid), regler.get(String(tid)) ?? []);
    }
    return ut;
  }
  function pakkeSynlig(D, p, f) {
    return f.gruppe === null || ((D.omrader.get(p.omrade) || {}).gruppetype ?? '') === f.gruppe;
  }
  function tjenesteKort(D, tid) {
    const t = D.tjenester.get(tid);
    return { id: tid, tittel: t.tittel, eier: t.eier, eierId: t.eierId, enkeltvis: sann(t.enkeltvis) };
  }
  /** Handlingene tjenesten kan velges med som enkelttilgang (r_enkelt_handlinger i roller.php). */
  function enkeltHandlinger(D, tid) {
    const h = [];
    for (const [, l] of D.tilganger.get(tid) || []) h.push(...l);
    return handlingssort(h);
  }
  const antallPakker = (D, tid) => (D.tilganger.get(tid) || []).filter(([k]) => k.startsWith('pakke:')).length;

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
        for (const [tid, h] of pakkeTilganger(D, p)) { iPakker.add(tid); tilganger += h.length; }
      }
      pakker += n;
      omrader += n > 0 ? 1 : 0;
    }
    const tjenester = D.tjenester.size, roller = antallRoller(D, f.gruppe);
    const delegerbare = [...D.tjenester.values()].filter((t) => sann(t.enkeltvis));
    const enkelt = (g) => delegerbare.filter((t) => g === null || t.grupper.includes(g)).length;
    return {
      for: f.gruppe === 'Person' ? 'person' : f.gruppe === 'Organisasjon' ? 'virksomhet' : 'alle',
      omrader, pakker, tjenester, tjenesterIPakker: iPakker.size, pakketilganger: tilganger, roller, enkelttilganger: enkelt(f.gruppe),
      enkelttilgangerPer: { Organisasjon: enkelt('Organisasjon'), Person: enkelt('Person') },
      begge: { tjenester: [...D.tjenester.values()].filter(gjelderBegge).length, enkelttilganger: delegerbare.filter(gjelderBegge).length },
      ingen: { tjenester: [...D.tjenester.values()].filter(manglerGruppe).length, enkelttilganger: delegerbare.filter(manglerGruppe).length },
    };
  }
  function ruteMeta(D, P) {
    const f = P.filtre();
    return { ...D.meta, temaer: TEMAER, standardTema: STANDARDTEMA, utvalg: utvalg(D, f), rolleoversikt: rolleoversikt(D) };
  }
  /** Som rolleoversikt() i index.php: det i rollelisten som ikke er en rolle i Enhetsregisteret eller Privatperson, og som
   *  ikke er slått sammen med en tilgangspakke. Til Om-siden. */
  function rolleoversikt(D) {
    const ut = [];
    for (const r of D.roller.values()) {
      const g = r.gruppe || 'annen';
      if (g === 'er' || g === 'folkeregisteret' || (g === 'vergemal' && r.tilsvarendePakke)) continue;
      ut.push({ id: r.id, navn: r.navn, gruppe: g });
    }
    return ut;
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
        const t = pakkeTilganger(D, p);
        let n = 0;
        for (const h of t.values()) n += h.length;
        pakker.push({ id: pid, navn: p.navn, antallTjenester: t.size, antallTilganger: n });
      }
      ut.push({ id: o.id, navn: o.navn, gruppe: o.gruppe, gruppetype: o.gruppetype, beskrivelse: o.beskrivelse, ikon: o.ikon, pakker });
    }
    return ut;
  }
  /* Rollene er merket i byggingen (marker_roller() i verktoy/bygg-data-lib.php), som i index.php: rolle_skjult,
   * rolle_telles, rolle_merking og rolle_omdiriger. Data uten feltene regnes som roller. */
  const rolleSkjult = (r) => sann(r.skjult);
  const rolleTelles = (r) => (r.telles === undefined ? true : !!r.telles);
  const rolleMerking = (r) => ({ gruppe: r.gruppe ?? null, visningskilde: r.visningskilde ?? (sann(r.kilde) ? r.kilde : null),
    teknisk: sann(r.teknisk), skjult: rolleSkjult(r), tilsvarendePakke: r.tilsvarendePakke ?? null, troligFeil: sann(r.troligFeil) });
  function rolleOmdiriger(D, r) {
    const pid = r.tilsvarendePakke;
    if (typeof pid !== 'string' || !D.pakker.has(pid) || !['teknisk', 'vergemal'].includes(r.gruppe || '')) return null;
    return { type: 'pakke', id: pid };
  }
  function antallRoller(D, gruppe) { let n = 0; for (const r of D.roller.values()) n += rolleTelles(r) && rolleGjelder(r, gruppe) ? 1 : 0; return n; }
  function rutePakke(D, P, id) {
    const p0 = D.pakker.get(sjekkId(id).toLowerCase());
    if (!p0) throw new ApiFeil('Fant ikke tilgangspakken.', 404);
    const f = P.filtre();
    const p = { ...p0 };
    const roller = [];
    for (const rid of p.roller) {
      const r = D.roller.get(rid);
      if (rolleSkjult(r)) continue;
      roller.push({ id: rid, navn: r.navn, kilde: r.kilde, gruppe: r.gruppe ?? null, visningskilde: r.visningskilde ?? r.kilde });
    }
    const giVidere = [];
    for (const pid of p.kanGiVidere || []) {
      const q = D.pakker.get(pid);
      if (q) giVidere.push({ id: pid, navn: q.navn, omrade: q.omrade, kanTildeles: sann(q.kanTildeles) });
    }
    giVidere.sort((a, b) => sammenlignNorsk(a.navn, b.navn));
    // roller som får pakken for hvert konkursbo (Konkursbo administrator), som perBo i index.php
    const perBo = [];
    for (const [rid, r] of D.roller) if ((r.pakkerPerKonkursbo || []).includes(p.id)) perBo.push({ id: String(rid), navn: r.navn, gruppe: r.gruppe ?? null, visningskilde: r.visningskilde ?? r.kilde });
    let vm = null;
    const vr = typeof p.vergemalsomrade === 'string' ? D.roller.get(p.vergemalsomrade) : null;
    if (vr) vm = { id: p.vergemalsomrade, navn: vr.navn, urn: vr.urn, visningskilde: vr.visningskilde ?? vr.kilde };
    const tilganger = [];
    let antall = 0;
    for (const [tid, h] of pakkeTilganger(D, p)) {
      if (!enkeltvisPasser(D.tjenester.get(tid), f.enkeltvis)) continue;
      tilganger.push({ tjeneste: tjenesteKort(D, tid), handlinger: h });
      antall += h.length;
    }
    const o = D.omrader.get(p.omrade);
    return {
      pakke: p, omrade: { id: o.id, navn: o.navn, gruppetype: o.gruppetype }, roller,
      delegerbarAvHovedadministrator: sann(p.delegerbarAvHovedadministrator), kanGiVidere: giVidere, vergemalsomrade: vm, perKonkursbo: perBo, tilganger,
      antall: { tjenester: tilganger.length, tilganger: antall, roller: roller.length }, synligMedFiltre: pakkeSynlig(D, p, f),
    };
  }
  /** Hvordan en pakke gis (pakke_via i index.php): 'er' (rolle i Enhetsregisteret, også alle NUF-pakkene, id som slutter på
   *  -nuf), 'privatperson' og/eller 'vergemal' (vergemålsrolle fra Sivilrettsforvaltningen), i den rekkefølgen; tom liste =
   *  må delegeres (eller gis på annen måte når kanDelegeres er false). */
  function pakkeVia(D, p) {
    const via = new Set();
    if (sann(p.vergemalsomrade)) via.add('vergemal'); // vergemålsområdet er slått sammen med pakken
    for (const rid of p.roller) {
      const r = D.roller.get(rid) || {};
      const kilde = r.kilde || '';
      if (kilde === 'Enhetsregisteret') via.add('er');
      else if (rid === 'privatperson') via.add('privatperson');
      else if (kilde === 'Sivilrettsforvaltningen' || String(r.urn || '').startsWith('urn:altinn:external-role:cra:')) via.add('vergemal');
    }
    if (String(p.id).endsWith('-nuf')) via.add('er');
    return ['er', 'privatperson', 'vergemal'].filter((k) => via.has(k));
  }
  const pakkeRollenavn = (D, p) => p.roller.map((id) => [id, D.roller.get(id)]).filter(([, r]) => r && !rolleMerking(r).skjult)
    .map(([id, r]) => ({ id, navn: r.navn })).sort((a, b) => sammenlignNorsk(a.navn, b.navn));
  async function ruteTjeneste(D, P, id0) {
    let id = sjekkId(id0);
    let t = D.tjenester.get(id) ?? null;
    if (t === null) {
      const lav = id.toLowerCase();
      for (const [k, v] of D.tjenester) if (k.toLowerCase() === lav) { id = k; t = v; break; }
    }
    if (t === null) throw new ApiFeil('Fant ikke tjenesten.', 404);
    const f = P.filtre();
    const alle = P.bryter('alle');
    const pakker = [], roller = [];
    const sett = new Set();
    for (const [nokkel, h] of D.tilganger.get(id) || []) {
      const i = nokkel.indexOf(':');
      const typ = nokkel.slice(0, i), sid = nokkel.slice(i + 1);
      if (typ === 'pakke') {
        const p = D.pakker.get(sid);
        sett.add(sid);
        if (pakkeSynlig(D, p, f)) pakker.push({ id: sid, navn: p.navn, omrade: p.omrade, handlinger: h, via: pakkeVia(D, p), roller: pakkeRollenavn(D, p), kanDelegeres: !!p.kanDelegeres });
      } else if (typ === 'rolle') {
        const r = D.roller.get(sid);
        roller.push({ id: sid, navn: r.navn, kilde: r.kilde, handlinger: h, ...rolleMerking(r) });
      }
    }
    for (const [pid, p] of D.pakker) {
      if (!sett.has(pid) && p.tjenester.includes(id) && pakkeSynlig(D, p, f)) pakker.push({ id: pid, navn: p.navn, omrade: p.omrade, handlinger: [], via: pakkeVia(D, p), roller: pakkeRollenavn(D, p), kanDelegeres: !!p.kanDelegeres });
    }
    pakker.sort((a, b) => sammenlignNorsk(a.navn, b.navn));
    roller.sort((a, b) => sammenlignNorsk(a.navn, b.navn));
    const eier = t.eierId !== null && t.eierId !== undefined ? { id: t.eierId, navn: t.eier } : null;
    const det = await tjenestedetaljer(id);
    const ut = {
      tjeneste: { id, ...t, grupper: undefined, mangler: undefined }, eier, gisAv: { pakker, roller },
      enkeltHandlinger: sann(t.enkeltvis) ? enkeltHandlinger(D, id) : [],
      detaljer: medStatus((det && det.detaljer) ?? []),
      detaljkilde: (det && det.kilde) ?? 'ingen',
    };
    if (alle) {
      ut.raa = { kilde: (det && det.kilde) ?? 'ingen', post: (det && det.raa) ?? null, regler: (det && det.regler) ?? null };
    }
    return ut;
  }
  function ruteRolle(D, P, id) {
    const r = D.roller.get(sjekkId(id).toLowerCase());
    if (!r) throw new ApiFeil('Fant ikke rollen.', 404);
    const f = P.filtre();
    const pakker = [];
    for (const pid of r.pakker) {
      const p = D.pakker.get(pid);
      if (pakkeSynlig(D, p, f)) pakker.push({ id: pid, navn: p.navn, omrade: p.omrade });
    }
    const direkte = [];
    for (const [tid, h] of D.perRolle.get(r.id) || []) {
      const t = D.tjenester.get(tid);
      if (t && enkeltvisPasser(t, f.enkeltvis) && tjenesteGjelder(t, f.gruppe)) {
        direkte.push({ tjeneste: { id: tid, tittel: t.tittel, eier: t.eier, enkeltvis: sann(t.enkeltvis) }, handlinger: h });
      }
    }
    direkte.sort((a, b) => sammenlignNorsk(a.tjeneste.tittel, b.tjeneste.tittel));
    return {
      rolle: r, omdiriger: rolleOmdiriger(D, r), synligMedFiltre: rolleGjelder(r, f.gruppe), pakker, direkteTilganger: direkte.slice(0, ROLLE_TILGANG_GRENSE),
      antall: { pakker: pakker.length, direkteTilganger: direkte.length, vist: Math.min(direkte.length, ROLLE_TILGANG_GRENSE) },
    };
  }
  function ruteEier(D, P, id) {
    const e = D.eiere.get(sjekkId(id).toLowerCase());
    if (!e) throw new ApiFeil('Fant ikke tjenesteeieren.', 404);
    const f = P.filtre();
    const tjenester = [];
    for (const tid of e.tjenester) {
      const n = antallPakker(D, tid);
      const t = D.tjenester.get(tid);
      if (!enkeltvisPasser(t, f.enkeltvis) || !tjenesteGjelder(t, f.gruppe)) continue;
      tjenester.push({ id: tid, tittel: t.tittel, enkeltvis: sann(t.enkeltvis), antallPakker: n });
    }
    tjenester.sort((a, b) => sammenlignNorsk(a.tittel, b.tittel));
    const eier = { ...e };
    delete eier.tjenester;
    eier.antallTjenester = e.tjenester.length;
    return { eier, tjenester, antall: { tjenester: tjenester.length } };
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
      for (const r of D.roller.values()) {
        if (rolleSkjult(r) || !rolleGjelder(r, f.gruppe)) continue; // skjult: tekniske koblinger, koder i reglene, ER-relasjoner og vergemålsområder som er pakker
        legg('rolle', r.id, r.navn, sann(r.visningskilde) ? r.visningskilde : sann(r.kilde) ? r.kilde : 'Rolle', rang(r.navn, r.id), { gruppe: r.gruppe ?? null });
      }
    }
    if (type === 'alle' || type === 'eier') {
      for (const e of D.eiere.values()) {
        // med for= teller bare tjenestene i utvalget, og eiere uten slike vises ikke
        const n = f.gruppe === null ? e.tjenester.length : e.tjenester.filter((tid) => tjenesteGjelder(D.tjenester.get(String(tid)) || {}, f.gruppe)).length;
        if (n === 0 && f.gruppe !== null) continue;
        const nr = sann(e.orgnr) ? String(e.orgnr).replace(/^(\d{3})(\d{3})(\d{3})$/, '$1\u00a0$2\u00a0$3') : '';
        legg('eier', e.id, e.navn, n + (n === 1 ? ' tjeneste' : ' tjenester') + (sann(e.orgnr) ? ' · org.nr. ' + nr : ''), rang(e.navn, e.orgnr === null || e.orgnr === undefined ? '' : String(e.orgnr), nr));
      }
    }
    if (type === 'alle' || type === 'tjeneste') {
      for (const [tid, t] of D.tjenester) {
        if (enkeltvisPasser(t, f.enkeltvis) && tjenesteGjelder(t, f.gruppe)) {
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
    const om = P.param('beskrivelse') === '1';
    const antall = { tjenester: 0, enkeltvis: 0, ikkeEnkeltvis: 0 };
    for (const [tid, t] of D.tjenester) {
      if (f.gruppe !== null && !t.grupper.includes(f.gruppe)) continue;
      if (eier !== '' && t.eierId !== eier) continue;
      if (nq !== '' && !norm(t.tittel).includes(nq) && !norm(tid).includes(nq)) continue;
      const e = sann(t.enkeltvis);
      antall[e ? 'enkeltvis' : 'ikkeEnkeltvis']++;
      if (ev !== null && e !== ev) continue;
      antall.tjenester++;
      const gid = t.eierId ?? '';
      if (!grupper.has(gid)) grupper.set(gid, { id: t.eierId ?? null, navn: sann(t.eier) ? t.eier : 'Ukjent eier', tjenester: [] });
      grupper.get(gid).tjenester.push({
        id: tid, tittel: t.tittel, type: t.type, enkeltvis: e, synlig: t.synlig ?? null,
        gjelderFor: t.gjelderFor ?? [], grupper: t.grupper, antallPakker: antallPakker(D, tid),
        ...(om ? { beskrivelse: t.beskrivelse ?? '' } : {}),
      });
    }
    const liste = [...grupper.values()];
    liste.sort((a, b) => (Number(a.id === null) - Number(b.id === null)) || sammenlignNorsk(a.navn, b.navn));
    for (const g of liste) g.tjenester.sort((a, b) => sammenlignNorsk(a.tittel, b.tittel));
    antall.eiere = liste.length;
    return {
      filter: {
        enkeltvis: ev === null ? 'alle' : ev ? '1' : '0', q, eier,
        for: f.gruppe === 'Person' ? 'person' : f.gruppe === 'Organisasjon' ? 'virksomhet' : 'alle',
      },
      antall, eiere: liste,
    };
  }

  /** Som rute_tjenester i index.php: uten for= alle tjenester, med for= tjenestene i pakkene som vises, med gruppe=begge|ingen dem som gjelder begge eller ingen. */
  function ruteTjenester(D, P) {
    const f = P.filtre();
    const gruppe = P.param('gruppe');
    if (!['', 'begge', 'ingen'].includes(gruppe)) throw new ApiFeil('Ugyldig verdi for «gruppe». Bruk begge eller ingen.', 400);
    if (gruppe) f.gruppe = null;
    const navn = {};
    const iPakker = new Map();
    for (const o of D.omradeliste) {
      if (f.gruppe !== null && o.gruppetype !== f.gruppe) continue;
      for (const pid of o.pakker) {
        const p = D.pakker.get(pid);
        if (!pakkeSynlig(D, p, f)) continue;
        for (const tid of pakkeTilganger(D, p).keys()) { iPakker.set(tid, [...(iPakker.get(tid) || []), pid]); navn[pid] = p.navn; }
      }
    }
    const grupper = new Map();
    const antall = { tjenester: 0, enkeltvis: 0 };
    for (const [tid, t] of D.tjenester) {
      if ((gruppe === 'ingen' && !manglerGruppe(t)) || (gruppe === 'begge' && !gjelderBegge(t)) || (f.gruppe !== null && !iPakker.has(tid))) continue;
      const e = sann(t.enkeltvis);
      antall.tjenester++;
      antall.enkeltvis += e ? 1 : 0;
      const gid = t.eierId ?? '';
      if (!grupper.has(gid)) grupper.set(gid, { id: t.eierId ?? null, navn: sann(t.eier) ? t.eier : 'Ukjent eier', tjenester: [] });
      grupper.get(gid).tjenester.push({
        id: tid, tittel: t.tittel, enkeltvis: e, synlig: t.synlig ?? null, gjelderFor: t.gjelderFor ?? [], grupper: t.grupper, mangler: t.mangler, antallPakker: (iPakker.get(tid) || []).length, pakker: iPakker.get(tid) || [],
      });
    }
    const liste = [...grupper.values()];
    liste.sort((a, b) => (Number(a.id === null) - Number(b.id === null)) || sammenlignNorsk(a.navn, b.navn));
    for (const g of liste) g.tjenester.sort((a, b) => sammenlignNorsk(a.tittel, b.tittel));
    antall.eiere = liste.length;
    return { filter: { for: f.gruppe === 'Person' ? 'person' : f.gruppe === 'Organisasjon' ? 'virksomhet' : 'alle' }, antall, pakker: navn, eiere: liste };
  }
  /** Som rute_endringer i index.php: det som bare gjelder den andre gruppen, er tatt bort. */
  function ruteEndringer(D, P, logg) {
    const g = P.filtre().gruppe;
    const objekt = P.param('objekt');
    if (objekt !== '') return endringerFor(D, logg, objekt);
    if (g === null) return endringerMedLenker(D, logg.slice(0, 1000));
    const grupper = { pakke: new Map(), tjeneste: new Map() };
    const legg = (type, id, gruppe) => grupper[type].set(id, (grupper[type].get(id) || new Set()).add(gruppe));
    for (const o of D.omradeliste) for (const pid of o.pakker) {
      legg('pakke', pid, o.gruppetype);
      for (const tid of D.pakker.get(pid).tjenester) legg('tjeneste', String(tid), o.gruppetype);
    }
    return endringerMedLenker(D, logg.filter((x) => {
      if (x.type === 'rolle') { const r = D.roller.get(x.id); return !r || rolleGjelder(r, g); }
      const i = (grupper[x.type] && grupper[x.type].get(x.id)) || new Set();
      const t = (x.type === 'tjeneste' && D.tjenester.get(x.id)) || {};
      return i.has(g) || (t.gjelderFor && t.gjelderFor.length ? tjenesteGjelder(t, g) : !i.size);
    }).slice(0, 1000));
  }
  /** Som endringer_for() i index.php. */
  function endringerFor(D, logg, objekt) {
    const k = objekt.indexOf(':'), type = k < 0 ? objekt : objekt.slice(0, k), id = k < 0 ? '' : objekt.slice(k + 1);
    if (!['tjeneste', 'pakke', 'rolle', 'eier', 'omrade'].includes(type) || id === '') throw new ApiFeil('Ugyldig verdi for «objekt». Bruk for eksempel pakke:lonn.', 400);
    const med = new Set([objekt, ...(type === 'omrade' ? (D.omrader.get(id)?.pakker ?? []).map((p) => 'pakke:' + p) : [])]);
    return endringerMedLenker(D, logg).filter((x) => [[x.type, x.id], ...x.ref].some((r) => med.has(r[0] + ':' + r[1])) || (type === 'eier' && x.eierId === id));
  }
  /** Som objektnavn() i index.php. */
  function objektnavn(D, type, id) {
    const x = { pakke: D.pakker, tjeneste: D.tjenester, rolle: D.roller, eier: D.eiere, omrade: D.omrader }[type]?.get(id);
    return x?.tittel ?? x?.navn ?? null;
  }
  /** Som endringer_med_lenker() i index.php. */
  function endringerMedLenker(D, logg) {
    const eiere = new Map([...D.eiere.values()].map((e) => [e.navn, e.id]));
    const finnes = (type, id) => (id !== null && objektnavn(D, type, id) !== null ? id : null);
    return logg.map((x) => {
      const id = finnes(x.type, x.id);
      const m = [...x.tekst.matchAll(/(?:^|\. )(Lagt til:|Gis nå av|Tatt ut:|Gis ikke lenger av|Endrede handlinger for) /gu)];
      const retning = (m.length === 1 && { 'Lagt til:': '+', 'Gis nå av': '+', 'Tatt ut:': '-', 'Gis ikke lenger av': '-' }[m[0][1]]) || '';
      const ref = x.kat !== 'ny' ? (x.ref ?? []).map(([t, i, n, r]) => [t, finnes(t, i), n, r ?? retning])
        : (D.tilganger.get(id) ?? []).map(([n]) => { const i = n.indexOf(':'); return [n.slice(0, i), n.slice(i + 1)]; })
          .filter(([t, i]) => objektnavn(D, t, i) !== null && (t !== 'rolle' || !rolleSkjult(D.roller.get(i)))).map(([t, i]) => [t, i, objektnavn(D, t, i)]);
      const kat = x.kat === 'status' && x.tekst === 'Ny status: Under utvikling' ? 'utvikling' : x.kat === 'tekst' && x.tekst.startsWith('Nytt navn') ? 'navn' : x.kat; // endringskategori() i statuser.php
      return { ...x, kat, id, eierId: eiere.get(x.eier) ?? null, ref };
    });
  }
  const ROLLELISTE_ORDEN = { er: 0, folkeregisteret: 1, konkursbo: 2 };
  /** Som rute_rolleliste i index.php: rollene som telles, sortert etter gruppe og navn, og andre (vergemål og dødsbo). */
  function ruteRolleliste(D, P) {
    const f = P.filtre();
    const ut = [], andre = [];
    for (const r of D.roller.values()) {
      if (!rolleGjelder(r, f.gruppe)) continue;
      if (['vergemal', 'dodsbo'].includes(r.gruppe)) {
        const pakke = rolleOmdiriger(D, r)?.id ?? null;
        andre.push({ id: r.id, navn: r.navn, beskrivelse: r.beskrivelse ?? '', gruppe: r.gruppe, pakke,
          antallTjenester: pakke !== null ? pakkeTilganger(D, D.pakker.get(pakke)).size
            : [...(D.perRolle.get(r.id) || [])].filter(([tid]) => D.tjenester.has(tid) && tjenesteGjelder(D.tjenester.get(tid), f.gruppe)).length });
        continue;
      }
      if (!rolleTelles(r)) continue;
      let n = 0;
      for (const pid of r.pakker || []) n += D.pakker.has(pid) && pakkeSynlig(D, D.pakker.get(pid), f) ? 1 : 0;
      ut.push({
        id: r.id, navn: r.navn, beskrivelse: r.beskrivelse ?? '', gruppe: r.gruppe ?? null,
        visningskilde: r.visningskilde ?? ((r.kilde ?? '') !== '' ? r.kilde : null), antallPakker: n,
        antallPerKonkursbo: (r.pakkerPerKonkursbo || []).length,
      });
    }
    const orden = (g) => ROLLELISTE_ORDEN[g ?? ''] ?? 9;
    ut.sort((a, b) => (orden(a.gruppe) - orden(b.gruppe)) || sammenlignNorsk(a.navn, b.navn));
    andre.sort((a, b) => sammenlignNorsk(a.navn, b.navn));
    return { filter: { for: f.gruppe === 'Person' ? 'person' : f.gruppe === 'Organisasjon' ? 'virksomhet' : 'alle' }, antall: { roller: ut.length }, roller: ut, andre };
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
      if (['meta', 'omrader', 'sok', 'kart', 'enkelttilganger', 'tjenester', 'rolleliste', 'malsystemer', 'endringer'].includes(navn) && arg !== null) throw new ApiFeil('Ukjent rute.', 404);
      if (navn === 'kart') {
        P.filtre(); // for= valideres som på de andre rutene
        const tekst = await hent('kart', true);
        if (!tekst) throw new ApiFeil('Kartdataene mangler. Kjør verktoy/bygg-data.php.', 503);
        return { status: 200, json: tekst };
      }
      if (navn === 'malsystemer') {
        // regnet ut av bygg-testutgave.py fra tjenestedetaljene (som malsystemer() i index.php), så detaljene ikke må lastes
        P.filtre();
        const tekst = await hent('malsystemer', true);
        if (!tekst) throw new ApiFeil('Datafilen tjenester-detaljer.json mangler. Kjør verktoy/bygg-data.php.', 503);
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
        case 'tjenester': ut = ruteTjenester(D, P); break;
        case 'rolleliste': ut = ruteRolleliste(D, P); break;
        case 'endringer': ut = ruteEndringer(D, P, (await hent('endringer')).logg); break;
        case 'virksomhet': throw new ApiFeil('Oppslag i Enhetsregisteret virker bare på tilganger.no.', 503); // trenger en server
        default: throw new ApiFeil('Ukjent rute.', 404);
      }
      return { status: 200, json: JSON.stringify(somPhp(structuredClone(ut))) };
    } catch (f) {
      if (f instanceof ApiFeil) return { status: f.status, json: JSON.stringify({ feil: f.message, status: f.status }) };
      console.error('tilganger.no-API (testutgaven):', f);
      return { status: 500, json: JSON.stringify({ feil: 'Intern feil.', status: 500 }) };
    }
  }

  return {
    svar, data, tjenestedetaljer,
    // Til Egne roller (roller-lokal.js): samme oppslag som roller.php bruker fra index.php.
    hjelp: { objektnavn, pakkeTilganger, pakkeSynlig, enkeltHandlinger, sann, ID_RE },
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
