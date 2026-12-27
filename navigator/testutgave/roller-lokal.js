/* tilganger.no, testutgaven – Egne roller uten PHP, lagret i claude.ai-lagringen.
 *
 * Svarer på de samme kallene som api/roller.php (arbeidsomrade…, delt, konto) slik at roller.js virker nesten uendret,
 * men lagrer i claude.ai-lagringen (capability db) og bruker claude-bruker-id (capability user) i stedet for e-post.
 * Logikken for roller, skreddersydde pakker, fjerning av utfasede valg, samlet tilgang, eksport og endringslogg er portert fra
 * roller.php (samme grenser: navn 80 tegn, tekst 1000, 500 tilganger per pakke, bare delegable enkelttilganger,
 * CSV med ; og formelvern, integrasjonsformatet datanavigator.egen-rolle.v1, ArchiMate-modell i XML).
 *
 * Lagringsformat: hvert arbeidsområde har en tilfeldig nøkkel, som er delen etter punktumet i delingskoden. Dokumentet
 * arbeidsomrader/<id> er { v: 1, kid, z, iv, ct, endret } der ct er hele arbeidsområdet (navn, roller, pakker,
 * redaktørliste), pakket med pakkInn() nedenfor (ny tilfeldig iv for hver lagring, id-en som tilleggsdata, gzip når
 * nettleseren kan). Endringsloggen pakkes på samme måte i arbeidsomrader/<id>/logg/<nnnnnn> (100 hendelser per dokument).
 * kid er en kort id avledet av nøkkelen. «gamle» er id-ene til nøkler som er fornyet bort, så en fornyet
 * kode («virker ikke lenger») kan skilles fra en feil kode («passer ikke»). Uten nøkkelen ses bare id, endret-tidspunkt,
 * kid og «gamle», antall loggdokumenter og omtrentlig størrelse (står i Om testutgaven).
 *
 * Samtidige endringer: før hver lagring leses dokumentet på nytt. Er det endret siden denne fanen leste det (en annen
 * fane, en annen redaktør, eller koden er fornyet), avvises lagringen med 409/410 i stedet for å skrive over. Slik kan
 * en lagring med den gamle nøkkelen ikke angre «Forny koden». (db har ingen transaksjoner, så et lite vindu mellom
 * kontrollen og skrivingen gjenstår; se Om testutgaven.)
 *
 * Hvem som endret noe, lagres som claude-bruker-id (inne i ct) med merket ⟦b:…⟧ og byttes mot navnet fra claude.ai
 * (user.profiles) når svaret lages. Id-en vises aldri.
 *
 * Delingskoden «NAV1-<id>.<nøkkel i base64url>» er det eneste som gir lesetilgang. Den står aldri i adressen; den
 * holdes i minnet, og lagres i localStorage bare når brukeren krysser av for «Husk på denne enheten».
 * Redigering: redaktørlisten (claude-bruker-id-er) ligger i arbeidsområdet, og siden lar bare redaktører
 * endre. Det er en regel i siden, ikke tilgangskontroll på serveren (se Om testutgaven).
 *
 * Eksempelarbeidsområdet (id «eksempel») ligger bare i minnet i denne fanen: det leses og skrives aldri i claude.ai-
 * lagringen, har ingen nøkkel og krever ingen innlogging. Alle kan endre det; endringene forsvinner ved omlasting eller
 * «Tilbakestill eksemplet». Kall som ikke gir mening i eksemplet (dele, slette, forny koden), avvises med en forklaring. */
import { nettleserApi, phpQuery, mbLen, mbLower, handlingssort, sammenlignNorsk } from './api-lokal.js';
import { kobleTil, navnFor } from './tilkobling.js';

const LS_KODER = 'navigator-tu-koder';
const R_LOGG_BEHOLD = 365 * 86400;
const R_LOGG_PER_DOK = 100;
const R_LOGG_MAKS_DOK = 50;
const R_MAKS_ROLLER = 200;
const R_MAKS_PAKKER = 200;
const R_MAKS_TILGANGER_I_PAKKE = 500;
const R_MAKS_PAKKER_I_ROLLE = 250;
const R_MAKS_ALTINNROLLER_I_ROLLE = 50;
const R_MAKS_SKR_I_ROLLE = 50;
const R_MAKS_ENKELT_I_ROLLE = 500;
const R_MAKS_MEDLEMMER = 50;
const R_KILDE_ENKELT = 'enkelttilgang';
const R_NAVN_MAKS = 80;
const R_TEKST_MAKS = 1000;
const R_MAKS_DOK = 250 * 1024; // db-dokumenter kan være 256 KiB
export const R_MERKNAD = 'Tilgangsprofilen finnes ikke i Altinn, men er en liste for den enkelte bruker, som for eksempel kan benyttes ved oppsett av integrasjoner eller manuell tilgangsstyring. obs: Ikke en funksjon i Altinn.';
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,200}$/;
export const KODE_RE = /NAV1-([0-9a-f]{20})\.([A-Za-z0-9_-]{43})/;

export class RFeil extends Error {
  constructor(melding, status, kode = '', ekstra = {}) {
    super(melding);
    this.status = status;
    this.kode = kode;
    this.ekstra = ekstra;
  }
}

/* ---------- små hjelpere ---------- */
const enc = new TextEncoder();
const dec = new TextDecoder();
const na = () => Math.floor(Date.now() / 1000);
const tilfeldigHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
function b64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
const fraB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (u8) => b64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fraB64url = (s) => fraB64(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
/** Tid som i roller.php (date(DATE_ATOM)), i norsk tid. */
export function iso(t) {
  if (t === null || t === undefined) return null;
  const d = new Date(t * 1000);
  const del = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((p) => [p.type, p.value]));
  const lokal = Date.UTC(+del.year, +del.month - 1, +del.day, +del.hour, +del.minute, +del.second);
  const min = Math.round((lokal - d.getTime()) / 60000);
  const off = (min < 0 ? '-' : '+') + String(Math.floor(Math.abs(min) / 60)).padStart(2, '0') + ':' + String(Math.abs(min) % 60).padStart(2, '0');
  return `${del.year}-${del.month}-${del.day}T${del.hour}:${del.minute}:${del.second}${off}`;
}
const datoKort = (t) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso(t)); return `${Number(m[3])}.${Number(m[2])}.${m[1]}`; };
const sitat = (navn) => {
  const s = navn.map((n) => `«${n}»`);
  return s.length <= 1 ? s.join('') : s.slice(0, -1).join(', ') + ' og ' + s[s.length - 1];
};
const forste = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const finn = (liste, id) => { const i = liste.findIndex((x) => x.id === id); return i < 0 ? null : i; };
const lsLes = () => { try { return JSON.parse(localStorage.getItem(LS_KODER) || '{}') || {}; } catch { return {}; } };
const lsSkriv = (v) => { try { if (Object.keys(v).length) localStorage.setItem(LS_KODER, JSON.stringify(v)); else localStorage.removeItem(LS_KODER); } catch { /* privat modus */ } };

const MELDING_FORNYET = 'Delingskoden virker ikke lenger. En redaktør har fornyet den, så den gamle er stengt. Be om den nye koden.';
const MELDING_FEIL_KODE = 'Delingskoden passer ikke til arbeidsområdet. Sjekk at du har kopiert hele koden, uten tegn som mangler eller er byttet ut.';
const MERKE_BRUKER = (id) => '⟦b:' + id + '⟧';

/* ---------- tekst brukerne har skrevet (tekster.js bytter aldri slike tekster) ---------- */
const brukertekster = (globalThis.__tuBrukertekster ||= new Set());
function huskBrukertekster(ws) {
  const legg = (t) => {
    if (typeof t !== 'string') return;
    for (const d of [t, ...t.split('\n')]) { const n = d.replace(/\s+/g, ' ').trim(); if (n) brukertekster.add(n); }
  };
  legg(ws.navn);
  for (const r of ws.roller || []) { legg(r.navn); legg(r.behov); legg(r.ansvarlig); }
  for (const p of ws.pakker || []) { legg(p.navn); legg(p.beskrivelse); }
}

/* ---------- pakking av dokumentene ---------- */
async function gzip(u8, inn) {
  const s = new Blob([u8]).stream().pipeThrough(inn ? new CompressionStream('gzip') : new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
const kanGzip = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
async function nokkelId(raa) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('navigator-testutgave|kid|' + b64url(raa))));
  return b64url(h.subarray(0, 12));
}
async function lagNokkel(aid, raa) {
  const key = await crypto.subtle.importKey('raw', raa, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { aid, raa, key, kid: await nokkelId(raa), kode: 'NAV1-' + aid + '.' + b64url(raa) };
}
async function pakkInn(verdi, n, tillegg) {
  let data = enc.encode(JSON.stringify(verdi));
  const z = kanGzip() ? 1 : 0;
  if (z) data = await gzip(data, true);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(tillegg) }, n.key, data));
  const dok = { v: 1, kid: n.kid, z, iv: b64(iv), ct: b64(ct), endret: iso(na()) };
  if (JSON.stringify(dok).length > R_MAKS_DOK) throw new RFeil('Arbeidsområdet er blitt for stort til å lagres i testutgaven. Fjern noen tilgangsprofiler eller pakker.', 413, 'for-stort');
  return dok;
}
async function pakkUt(dok, n, tillegg) {
  if (!dok || dok.v !== 1 || typeof dok.ct !== 'string' || typeof dok.iv !== 'string') throw new RFeil('Dataene er ødelagt.', 500, 'odelagt');
  if (dok.kid !== n.kid) {
    if (Array.isArray(dok.gamle) && dok.gamle.includes(n.kid)) throw new RFeil(MELDING_FORNYET, 410, 'fornyet');
    throw new RFeil(MELDING_FEIL_KODE, 400, 'feil-kode');
  }
  let data;
  try {
    data = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fraB64(dok.iv), additionalData: enc.encode(tillegg) }, n.key, fraB64(dok.ct)));
  } catch {
    throw new RFeil('Dataene kunne ikke leses, selv om delingskoden er riktig. De kan være skadet; gjenopprett fra sikkerhetskopi under Innstillinger.', 500, 'odelagt');
  }
  if (dok.z) data = await gzip(data, false);
  return JSON.parse(dec.decode(data));
}

/* ---------- nøkkelringen (delingskoder i denne nettleseren) ---------- */
const ring = new Map(); // aid → nøkkel
let ringLastet = false;
const SS_VENTENDE = 'navigator-tu-ventende-nokkel';
/** Nøkkelen til et nytt arbeidsområde mens nøkkelskjermen vises (til brukeren har krysset av for at den er tatt vare
 *  på). Ligger i sessionStorage (bare denne fanen), så en omlasting ikke gjør det nye arbeidsområdet utilgjengelig. */
export function ventende() { try { return JSON.parse(sessionStorage.getItem(SS_VENTENDE) || 'null'); } catch { return null; } }
export function settVentende(v) { try { if (v) sessionStorage.setItem(SS_VENTENDE, JSON.stringify(v)); else sessionStorage.removeItem(SS_VENTENDE); } catch { /* */ } }
async function lastRing() {
  if (ringLastet) return;
  ringLastet = true;
  const v = ventende();
  const mv = v && KODE_RE.exec(String(v.kode || ''));
  if (mv && mv[1] === v.aid) { try { ring.set(v.aid, { ...(await lagNokkel(v.aid, fraB64url(mv[2]))), husk: false }); } catch { /* */ } }
  for (const [aid, kode] of Object.entries(lsLes())) {
    const m = KODE_RE.exec(String(kode));
    if (m && m[1] === aid) {
      try { ring.set(aid, { ...(await lagNokkel(aid, fraB64url(m[2]))), husk: true }); } catch { /* ødelagt kode: hopp over */ }
    }
  }
}
function huskKode(aid, husk) {
  const n = ring.get(aid);
  const l = lsLes();
  if (husk && n) l[aid] = n.kode; else delete l[aid];
  lsSkriv(l);
  if (n) n.husk = !!husk;
}
export function harNokler() { return ring.size > 0 || Object.keys(lsLes()).length > 0; }
export async function kode(aid) { await lastRing(); return ring.has(aid) ? ring.get(aid).kode : null; }
export async function huskes(aid) { await lastRing(); return !!(ring.get(aid) || {}).husk; }
export async function settHusk(aid, husk) { await lastRing(); huskKode(aid, husk); }
export async function glem(aid) { await lastRing(); huskKode(aid, false); ring.delete(aid); }
export async function glemAlle() { await lastRing(); ring.clear(); lsSkriv({}); }
export async function kjente() { await lastRing(); return [...ring.keys()]; }

/* ---------- lagring ---------- */
async function tilk() {
  const t = await kobleTil();
  if (!t.db) throw new RFeil('Lagring er ikke tilgjengelig her. Ditt arbeidsområde krever at du er innlogget på claude.ai og har tilgang til nettstedet.', 503, 'ingen-lagring');
  return t;
}
const kø = new Map(); // aid → siste skriving (én skriving om gangen per arbeidsområde)
function iKø(aid, f) {
  const forrige = kø.get(aid) || Promise.resolve();
  const neste = forrige.catch(() => {}).then(f);
  kø.set(aid, neste.catch(() => {}));
  return neste;
}
async function lesDok(sti) {
  const { db } = await tilk();
  const s = await db.doc(sti).get();
  return s.exists ? s.data() : null;
}
/* Skrivebeskyttet: settes når claude.ai sier at besøkende ikke kan lagre (user.can('data.write') === false), eller når en
 * lagring er avvist i dette besøket (can() svarte ikke). Da avvises videre lagring med en gang, uten å prøve. */
let avvistIBesoket = false;
const AVVIST_MELDING = 'Du kan ikke lagre i testutgaven: lagringen i claude.ai avviste skrivingen. Du kan se og prøve eksemplet, men ikke opprette eller endre arbeidsområder. Det krever at eieren gir deg tilgang som redaktør.';
/** Om lagring er stengt for resten av besøket (avvist én gang, eller claude.ai sier nei). */
export function skrivebeskyttet() { return avvistIBesoket; }
async function skrivDok(sti, data) {
  const t = await tilk();
  if (avvistIBesoket || t.kanSkrive === false) throw new RFeil(AVVIST_MELDING, 403, 'avvist');
  try {
    await t.db.doc(sti).set(data);
  } catch (e) {
    if (e && e.code === 'quota_exceeded') throw new RFeil('Lagringen er full. Slett noe og prøv igjen.', 507, 'full');
    if (e && (e.code === 'invalid_argument' || e.code === 'permission_denied')) {
      // Har claude.ai sagt at du kan lagre, gjelder avvisningen bare denne lagringen; ellers stenges lagringen resten av besøket.
      if (t.kanSkrive === true || t.eier === true) throw new RFeil('Du har ikke lov til å lagre her (lagringen avviste skrivingen).', 403, 'avvist');
      avvistIBesoket = true;
      throw new RFeil(AVVIST_MELDING, 403, 'avvist');
    }
    throw new RFeil('Kunne ikke lagre. Prøv igjen.', 503, 'lagring');
  }
}
async function slettDok(sti) { const { db } = await tilk(); await db.doc(sti).delete(); }
const wsSti = (aid) => 'arbeidsomrader/' + aid;
const loggSti = (aid) => 'arbeidsomrader/' + aid + '/logg';

/** Arbeidsområdet, pakket ut. Kaster 404 (finnes ikke / ikke åpnet), 410 (koden er fornyet). */
async function lesWs(aid, fraDeling = false) {
  if (erEks(aid)) return eksWs();
  await lastRing();
  const n = ring.get(aid);
  if (!n) {
    throw new RFeil(fraDeling ? 'Arbeidsområdet er ikke åpnet med delingskode i denne nettleseren. Åpne det med delingskoden du har fått.'
      : 'Fant ikke arbeidsområdet, eller du har ikke delingskoden til det i denne nettleseren.', 404, fraDeling ? 'ugyldig' : 'ikke-funnet');
  }
  const dok = await lesDok(wsSti(aid));
  if (!dok) throw new RFeil('Fant ikke arbeidsområdet. Det kan være slettet.', 404, fraDeling ? 'ugyldig' : 'ikke-funnet');
  const ws = await pakkUt(dok, n, 'navigator:' + aid);
  if (ws.id !== aid) throw new RFeil('Dataene er ødelagt.', 500, 'odelagt');
  sistLest.set(aid, dok.iv);
  huskBrukertekster(ws);
  return ws;
}
const sistLest = new Map(); // aid → iv i dokumentet slik denne fanen sist leste (eller skrev) det
/** Lagrer arbeidsområdet. Leser dokumentet på nytt først og avviser lagringen hvis det er endret et annet sted siden
 *  det ble lest, eller hvis koden er fornyet (så en lagring med gammel nøkkel aldri angrer en fornyelse).
 *  fornyFra = kid til nøkkelen som byttes ut (bare fra «Forny koden»). */
async function lagreWs(ws, fornyFra = null) {
  ws.endret = na();
  if (erEks(ws.id)) { (await eksempel()).ws = klon(ws); huskBrukertekster(ws); return; }
  const n = ring.get(ws.id);
  const naa = await lesDok(wsSti(ws.id));
  if (naa) {
    if (naa.kid !== (fornyFra || n.kid)) {
      if (Array.isArray(naa.gamle) && naa.gamle.includes(n.kid)) throw new RFeil(MELDING_FORNYET, 410, 'fornyet');
      throw new RFeil('Arbeidsområdet er lagret med en annen delingskode enn den du har. Åpne det på nytt med den gjeldende delingskoden.', 409, 'annen-nokkel');
    }
    if (sistLest.has(ws.id) && naa.iv !== sistLest.get(ws.id)) {
      throw new RFeil('Arbeidsområdet er endret et annet sted (i en annen fane eller av en annen redaktør) etter at du åpnet det. Endringen din er ikke lagret. Last siden på nytt og gjør den igjen.', 409, 'endret-annet-sted');
    }
  }
  const dok = await pakkInn(ws, n, 'navigator:' + ws.id);
  const gamle = [...(naa && Array.isArray(naa.gamle) ? naa.gamle : []), ...(fornyFra ? [fornyFra] : [])].slice(-20);
  if (gamle.length) dok.gamle = gamle;
  await skrivDok(wsSti(ws.id), dok);
  sistLest.set(ws.id, dok.iv);
  huskBrukertekster(ws);
}

/* ---------- endringslogg ---------- */
const LOGGTYPER = {
  'arbeidsomrade.opprettet': ['Opprettet arbeidsområdet', 'deling'],
  'arbeidsomrade.endret': ['Endret navn på arbeidsområdet', 'deling'],
  'rolle.opprettet': ['Opprettet tilgangsprofil', 'roller'],
  'rolle.endret': ['Endret tilgangsprofil', 'roller'],
  'rolle.slettet': ['Slettet tilgangsprofil', 'roller'],
  'pakke.opprettet': ['Opprettet skreddersydd pakke', 'pakker'],
  'pakke.endret': ['Endret skreddersydd pakke', 'pakker'],
  'pakke.slettet': ['Slettet skreddersydd pakke', 'pakker'],
  'deling.fornyet': ['Delingskoden fornyet', 'deling'],
  'redaktor.lagtTil': ['Redaktør lagt til', 'deling'],
  'redaktor.fjernet': ['Redaktør fjernet', 'deling'],
  'redaktor.forlot': ['Fjernet seg selv som redaktør', 'deling'],
  'eier.overfort': ['Eierskap overført', 'deling'],
  'arbeidsomrade.gjenopprettet': ['Gjenopprettet fra sikkerhetskopi', 'deling'],
};
async function loggDokumenter(aid) {
  const { db } = await tilk();
  const s = await db.collection(loggSti(aid)).get();
  return s.docs.filter((d) => /^\d{6}$/.test(d.id)).map((d) => ({ id: d.id, data: d.data() })).sort((a, b) => (a.id < b.id ? -1 : 1));
}
async function logg(ws, av, type, objekt, detaljer) {
  if (erEks(ws.id)) {
    (await eksempel()).logg.push({ tid: na(), av, type, objekt, detaljer });
    return;
  }
  const n = ring.get(ws.id);
  const docs = await loggDokumenter(ws.id);
  let sist = docs[docs.length - 1];
  let liste = [];
  let id = '000001';
  if (sist) {
    try { liste = await pakkUt(sist.data, n, `navigator:${ws.id}:logg:${sist.id}`); id = sist.id; } catch { liste = []; id = String(Number(sist.id) + 1).padStart(6, '0'); }
    if (liste.length >= R_LOGG_PER_DOK) { liste = []; id = String(Number(sist.id) + 1).padStart(6, '0'); }
  }
  liste.push({ tid: na(), av, type, objekt, detaljer });
  await skrivDok(`${loggSti(ws.id)}/${id}`, await pakkInn(liste, n, `navigator:${ws.id}:logg:${id}`));
  const alle = docs.map((d) => d.id).concat(docs.some((d) => d.id === id) ? [] : [id]);
  for (const gammel of alle.slice(0, Math.max(0, alle.length - R_LOGG_MAKS_DOK))) await slettDok(`${loggSti(ws.id)}/${gammel}`);
}
async function lesLogg(aid) {
  if (erEks(aid)) return klon((await eksempel()).logg);
  const n = ring.get(aid);
  const ut = [];
  for (const d of await loggDokumenter(aid)) {
    try { ut.push(...await pakkUt(d.data, n, `navigator:${aid}:logg:${d.id}`)); } catch { /* fra før en fornyelse som ikke ble fullført: hoppes over */ }
  }
  return ut;
}
/* Detaljene når et arbeidsområde opprettes. Eldre oppføringer med en tidligere ordlyd vises med den gjeldende. */
const LOGG_OPPRETTET = 'Bare de som har delingskoden, kan lese.';
const LOGG_OPPRETTET_TIDLIGERE = ['Kryptert med en ny nøkkel. Bare de som har delingskoden, kan lese.'];
function loggvisning(liste) {
  const grense = na() - R_LOGG_BEHOLD;
  return liste.filter((x) => Number(x.tid) >= grense).reverse().map((x) => {
    const [navn, kat] = LOGGTYPER[x.type] || [x.type, 'annet'];
    const detaljer = x.type === 'arbeidsomrade.opprettet' && LOGG_OPPRETTET_TIDLIGERE.includes(x.detaljer) ? LOGG_OPPRETTET : x.detaljer;
    return { tid: iso(Number(x.tid)), av: x.av, type: x.type, handling: navn, kategori: kat, objekt: x.objekt, detaljer };
  });
}

/* ---------- tekst og lister (som r_tekst og r_liste) ---------- */
function rTekst(v, felt, maks, paakrevd = false, linjer = false) {
  if (v === null || v === undefined) v = '';
  if (typeof v !== 'string') throw new RFeil(`«${felt}» må være tekst.`, 400, 'felt', { felt });
  if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(v)) throw new RFeil(`«${felt}» har ugyldige tegn.`, 400, 'felt', { felt });
  v = v.normalize('NFC').replace(/\r\n|\r/g, '\n');
  const ulovlig = linjer ? /[\x00-\x09\x0B-\x1F\x7F\u202A-\u202E\u2066-\u2069]/ : /[\x00-\x1F\x7F\u202A-\u202E\u2066-\u2069]/;
  if (ulovlig.test(v)) throw new RFeil(`«${felt}» har ugyldige tegn.`, 400, 'felt', { felt });
  v = linjer ? v.replace(/\n{3,}/g, '\n\n').replace(/^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g, '')
    : v.replace(/[\t\n\x0B\f\r\x85\u2028\u2029\p{Zs}]+/gu, ' ').replace(/^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g, '');
  if (paakrevd && v === '') throw new RFeil(`«${felt}» må fylles ut.`, 400, 'felt', { felt });
  if (mbLen(v) > maks) throw new RFeil(`«${felt}» kan ha høyst ${maks} tegn.`, 400, 'felt', { felt });
  return v;
}
function rListe(v, felt, maks) {
  if (v === null || v === undefined) return [];
  if (!Array.isArray(v)) throw new RFeil(`«${felt}» må være en liste.`, 400, 'felt', { felt });
  if (v.length > maks) throw new RFeil(`«${felt}» kan ha høyst ${maks} elementer.`, 400, 'felt', { felt });
  return v;
}
const diff = (a, b) => a.filter((x) => !b.includes(x));

/* ---------- Altinn-oppslag og fjerning av utfasede valg (som roller.php) ---------- */
function lagLogikk(D, H) {
  const tj = (tid) => D.tjenester.get(tid);
  const kildeDel = (k) => { const i = String(k).indexOf(':'); return i < 0 ? [String(k), ''] : [k.slice(0, i), k.slice(i + 1)]; };
  // Utfasede roller og tjenester som er tatt ut av dataene (data/fjernede.json, som r_fjernede i roller.php).
  const utgattRolle = (rid) => D.fjernede.roller.has(mbLower(String(rid)));
  const utgattTjeneste = (tid) => D.fjernede.tjenester.has(String(tid));
  const utgattTilgang = (t) => { const [kt, kid] = kildeDel(t.kilde ?? ''); return utgattTjeneste(t.tjeneste ?? '') || (kt === 'rolle' && utgattRolle(kid)); };
  // Tekniske koblinger og koder ingen kan ha (feltet teknisk i roller.json): fjernes stille, som de utfasede (r_teknisk_rolle).
  const tekniskRolle = (rid) => !!(D.roller.get(mbLower(String(rid))) || {}).teknisk;
  /** Pakken et lagret rollevalg egentlig er (rolle_omdiriger i index.php): den interne Hovedadministrator-rollen og
   *  vergemålsområdene som er slått sammen med pakken sin. null ellers. */
  const pakkeForRolle = (rid) => {
    const x = D.roller.get(mbLower(String(rid)));
    const pid = x ? x.tilsvarendePakke : null;
    return typeof pid === 'string' && D.pakker.has(pid) && ['teknisk', 'vergemal'].includes(x.gruppe || '') ? pid : null;
  };
  /** Flytter lagrede rollevalg som egentlig er tilgangspakker, til tilgangspakkene (r_flytt_til_pakker). Endrer ikke ws;
   *  gir { ws, logg: [[rollenavn, linje i endringsloggen], …] }. */
  function flyttTilPakker(ws0) {
    const logg = [];
    const roller = (ws0.roller || []).map((r) => {
      const flyttet = [], behold = [];
      let pakker = [...(r.pakker || [])];
      for (const rid of r.altinnRoller || []) {
        const pid = pakkeForRolle(rid);
        if (pid === null) { behold.push(rid); continue; }
        if (!pakker.includes(pid)) pakker.push(pid);
        flyttet.push(D.pakker.get(pid).navn);
      }
      if (!flyttet.length) return r;
      logg.push([String(r.navn ?? ''), sitat(flyttet) + (flyttet.length > 1 ? ' er tilgangspakker' : ' er en tilgangspakke')
        + ' i Altinn 3 og er flyttet fra roller til tilgangspakker. Samlet tilgang er regnet ut på nytt.']);
      return { ...r, pakker, altinnRoller: behold };
    });
    return { ws: logg.length ? { ...ws0, roller } : ws0, logg };
  }
  const rolleUtenUtgatte = (r) => ({ ...r, altinnRoller: (r.altinnRoller || []).filter((id) => !utgattRolle(id) && !tekniskRolle(id)),
    enkelttilganger: (r.enkelttilganger || []).filter((e) => !utgattTjeneste(e.tjeneste)) });
  /**
   * Fjerner utfasede valg i rollene og de skreddersydde pakkene («fjern stille», som r_fjern_utgatte). En pakke der
   * alle tilgangene var utfasede, blir tom og fjernes også stille, fra pakkene og fra rollene som brukte den. Endrer ws.
   */
  function fjernUtgatte(ws) {
    ws.roller = flyttTilPakker(ws).ws.roller; // Hovedadministrator og vergemålsområder er tilgangspakker
    const tomme = new Set();
    ws.pakker = (ws.pakker || []).map((s) => {
      const tilganger = (s.tilganger || []).filter((t) => !utgattTilgang(t));
      if ((s.tilganger || []).length && !tilganger.length) tomme.add(s.id);
      return { ...s, tilganger };
    }).filter((s) => !tomme.has(s.id));
    ws.roller = (ws.roller || []).map((r) => {
      const r2 = rolleUtenUtgatte(r);
      return tomme.size && Array.isArray(r2.skreddersydde) ? { ...r2, skreddersydde: r2.skreddersydde.filter((id) => !tomme.has(id)) } : r2;
    });
    return ws;
  }
  const enkeltHandlinger = (tid) => H.enkeltHandlinger(D, tid);
  function kildeGir(tid, kilde) {
    if (kilde === R_KILDE_ENKELT) return D.tjenester.has(tid) && H.sann((tj(tid) || {}).enkeltvis) ? enkeltHandlinger(tid) : null;
    const m = D.tilganger.get(tid);
    const x = m ? m.find(([k]) => k === kilde) : null;
    return x ? x[1] : null;
  }
  function girNa(tid, kilde, h) {
    const gir = kildeGir(tid, kilde);
    if (gir === null) return null;
    if (!gir.length || !h.length) return !gir.length && !h.length ? [] : null;
    const x = h.filter((a) => gir.includes(a));
    return x.length ? x : null;
  }
  function sjekkEnkelt(tid, h0, gammel, felt) {
    const h = [...new Set(h0)];
    const nye = gammel === null ? h : diff(h, gammel);
    const t = tj(tid);
    if (!t) {
      if (gammel === null || nye.length) throw new RFeil(`Fant ikke tjenesten «${tid}».`, 400, 'felt', { felt });
      return handlingssort(h);
    }
    if (gammel === null && !H.sann(t.enkeltvis)) throw new RFeil(`Tjenesten «${t.tittel}» kan ikke delegeres enkeltvis.`, 400, 'felt', { felt });
    const tillatt = enkeltHandlinger(tid);
    if (!tillatt.length) {
      if (nye.length) throw new RFeil(`Tjenesten «${t.tittel}» har ingen kjente handlinger og lagres uten handlinger.`, 400, 'felt', { felt });
    } else {
      if (!h.length) throw new RFeil('Velg minst én handling for hver tjeneste.', 400, 'felt', { felt });
      const ekstra = diff(nye, tillatt);
      if (ekstra.length) throw new RFeil(`En enkelttilgang kan ikke gi mer enn Altinn gir for tjenesten: «${tid}» har ikke ${ekstra.join(', ')}.`, 400, 'felt', { felt });
    }
    return handlingssort(h);
  }
  function validerEnkelttilganger(v, gamle) {
    const gm = new Map(gamle.map((g) => [g.tjeneste, g.handlinger]));
    const ut = new Map();
    for (const x of rListe(v, 'enkelttilganger', R_MAKS_ENKELT_I_ROLLE)) {
      if (!x || typeof x !== 'object' || Array.isArray(x) || typeof x.tjeneste !== 'string' || !Array.isArray(x.handlinger) || !ID_RE.test(x.tjeneste)) {
        throw new RFeil('Hver enkelttilgang må ha tjeneste og handlinger.', 400, 'felt', { felt: 'enkelttilganger' });
      }
      const h = rListe(x.handlinger, 'handlinger', 50);
      if (h.some((a) => typeof a !== 'string')) throw new RFeil('Ugyldig handling i «enkelttilganger».', 400, 'felt', { felt: 'enkelttilganger' });
      const tid = x.tjeneste;
      if (utgattTjeneste(tid)) continue; // utfaset tjeneste: fjernes stille
      const alle = [...((ut.get(tid) || {}).handlinger || []), ...h];
      ut.set(tid, { tjeneste: tid, handlinger: sjekkEnkelt(tid, alle, gm.has(tid) ? gm.get(tid) : null, 'enkelttilganger') });
    }
    return [...ut.values()];
  }
  /** Id-er som allerede var lagret, beholdes selv om de nå er borte. Utfasede roller og tekniske koblinger fjernes stille.
   *  Nye roller (altinnRoller) avvises. */
  function validerIder(v, felt, maks, type, gamle) {
    const ut = new Set();
    for (let id of rListe(v, felt, maks)) {
      if (typeof id !== 'string' || !ID_RE.test(id)) throw new RFeil(`Ugyldig id i «${felt}».`, 400, 'felt', { felt });
      id = id.toLowerCase();
      if (type === 'rolle' && (utgattRolle(id) || tekniskRolle(id))) continue;
      if (!gamle.includes(id)) {
        if (type === 'pakke' && !D.pakker.has(id)) throw new RFeil(`Fant ikke tilgangspakken «${id}».`, 400, 'felt', { felt });
        // Roller kan ikke legges til: tilgang deles ut som tilgangspakker og enkelttilganger. Lagrede valg beholdes.
        if (type === 'rolle') throw new RFeil(`Roller kan ikke legges til. I Altinn 3 deles tilgang ut som tilgangspakker og enkelttilganger. Velg en tilgangspakke i stedet for «${id}».`, 400, 'felt', { felt });
      }
      ut.add(id);
    }
    return [...ut];
  }
  function validerTilganger(v, gamle) {
    const gamleN = new Map(gamle.map((g) => [g.tjeneste + '|' + g.kilde, g.handlinger]));
    const ut = new Map();
    for (const x of rListe(v, 'tilganger', R_MAKS_TILGANGER_I_PAKKE)) {
      if (!x || typeof x !== 'object' || Array.isArray(x) || typeof x.tjeneste !== 'string' || typeof x.kilde !== 'string' || !Array.isArray(x.handlinger)) {
        throw new RFeil('Hver tilgang må ha tjeneste, kilde og handlinger.', 400, 'felt', { felt: 'tilganger' });
      }
      const tid = x.tjeneste;
      const kilde = x.kilde.toLowerCase();
      const km = /^(pakke|rolle):([A-Za-z0-9][A-Za-z0-9_.:-]{0,200})$/.exec(kilde);
      if (!ID_RE.test(tid) || (kilde !== R_KILDE_ENKELT && !km)) throw new RFeil('Ugyldig tjeneste eller kilde i «tilganger».', 400, 'felt', { felt: 'tilganger' });
      if (utgattTilgang({ tjeneste: tid, kilde })) continue; // utfaset tjeneste eller rolle: fjernes stille
      const nokkel = tid + '|' + kilde;
      if (kilde === R_KILDE_ENKELT) {
        const h = rListe(x.handlinger, 'handlinger', 50);
        if (h.some((a) => typeof a !== 'string')) throw new RFeil('Ugyldig handling i «tilganger».', 400, 'felt', { felt: 'tilganger' });
        const alle = [...((ut.get(nokkel) || {}).handlinger || []), ...h];
        ut.set(nokkel, { tjeneste: tid, handlinger: sjekkEnkelt(tid, alle, gamleN.has(nokkel) ? gamleN.get(nokkel) : null, 'tilganger'), kilde });
        continue;
      }
      let h = rListe(x.handlinger, 'handlinger', 50);
      if (!h.length || h.some((a) => typeof a !== 'string')) throw new RFeil('Velg minst én handling for hver tjeneste.', 400, 'felt', { felt: 'tilganger' });
      h = [...new Set(h)];
      if (km[1] === 'rolle') {
        // En rolle kan ikke være kilde i en skreddersydd pakke (som i roller.php): bare det som alt står i den lagrede pakken beholdes.
        const lagretH = gamleN.has(nokkel) ? gamleN.get(nokkel) : null;
        if (lagretH === null) throw new RFeil(`En rolle kan ikke være kilde i en skreddersydd pakke. I Altinn 3 delegeres tilganger som tilgangspakker eller enkelttilganger. Velg en tilgangspakke eller enkelttilgang for «${tid}».`, 400, 'felt', { felt: 'tilganger' });
        if (diff(h, lagretH).length) throw new RFeil(`En rolle kan ikke være kilde i en skreddersydd pakke: «${tid}» kan ikke få nye handlinger fra ${kilde}.`, 400, 'felt', { felt: 'tilganger' });
      }
      const m = D.tilganger.get(tid);
      const tf = m ? m.find(([k]) => k === kilde) : null;
      const tillatt = tf ? tf[1] : null;
      const gammel = gamleN.has(nokkel) ? gamleN.get(nokkel) : null;
      if (tillatt === null) {
        if (gammel === null || diff(h, gammel).length) throw new RFeil(`Kilden gir ikke tjenesten «${tid}».`, 400, 'felt', { felt: 'tilganger' });
      } else {
        const nye = gammel === null ? h : diff(h, gammel);
        const ekstra = diff(nye, tillatt);
        if (ekstra.length) throw new RFeil(`En skreddersydd pakke kan ikke gi mer enn Altinn-kilden: «${tid}» får ikke ${ekstra.join(', ')} fra ${kilde}.`, 400, 'felt', { felt: 'tilganger' });
        if ((km[1] === 'pakke' && !D.pakker.has(km[2])) || (km[1] === 'rolle' && !D.roller.has(km[2]))) throw new RFeil(`Ukjent kilde «${kilde}».`, 400, 'felt', { felt: 'tilganger' });
      }
      if (ut.has(nokkel)) ut.get(nokkel).handlinger = handlingssort([...ut.get(nokkel).handlinger, ...h]);
      else ut.set(nokkel, { tjeneste: tid, handlinger: handlingssort(h), kilde });
    }
    return [...ut.values()];
  }

  function samlet(ws, rolle) {
    const u = new Map();
    const kilder = [];
    const legg = (tid, h, k) => {
      if (!D.tjenester.has(tid)) return;
      const nokkel = k.type + ':' + k.id;
      if (!u.has(tid)) u.set(tid, { h: [], k: new Map() });
      const x = u.get(tid);
      x.h.push(...h);
      const f = x.k.get(nokkel);
      x.k.set(nokkel, { type: k.type, id: k.id, navn: k.navn, handlinger: [...(f ? f.handlinger : []), ...h] });
    };
    for (const pid of rolle.pakker) {
      const p = D.pakker.get(pid);
      if (!p) continue;
      const k = { type: 'pakke', id: pid, navn: p.navn };
      kilder.push(k);
      for (const [tid, h] of H.pakkeTilganger(D, p)) legg(tid, h, k);
    }
    for (const rid of rolle.altinnRoller) {
      const r = D.roller.get(rid);
      if (!r || r.teknisk) continue; // en teknisk kobling (som den interne Hovedadministrator-rollen) utvides aldri
      const k = { type: 'rolle', id: rid, navn: r.navn };
      kilder.push(k);
      for (const [tid, h] of D.perRolle.get(rid) || []) legg(tid, h, k);
      for (const pid of r.pakker || []) if (D.pakker.has(pid)) for (const [tid, h] of H.pakkeTilganger(D, D.pakker.get(pid))) legg(tid, h, k);
    }
    const skr = new Map(ws.pakker.map((p) => [p.id, p]));
    for (const sid of rolle.skreddersydde) {
      const s = skr.get(sid);
      if (!s) continue;
      const k = { type: 'skreddersydd', id: sid, navn: s.navn };
      kilder.push(k);
      for (const t of s.tilganger) {
        if (!D.tjenester.has(t.tjeneste)) continue;
        const h = girNa(t.tjeneste, t.kilde, t.handlinger);
        if (h !== null) legg(t.tjeneste, h, k);
      }
    }
    const synlige = rolle.enkelttilganger || [];
    if (synlige.length) {
      const k = { type: R_KILDE_ENKELT, id: R_KILDE_ENKELT, navn: 'Enkelttilgang' };
      kilder.push(k);
      for (const e of synlige) {
        const h = girNa(e.tjeneste, R_KILDE_ENKELT, e.handlinger);
        if (h !== null) legg(e.tjeneste, h, k);
      }
    }
    const liste = [];
    let antTilganger = 0, overlapp = 0;
    const eiere = new Set();
    for (const [tid, x] of u) {
      const t = tj(tid);
      const h = handlingssort(x.h);
      const ks = [...x.k.values()].map((k) => ({ handlinger: handlingssort(k.handlinger), type: k.type, id: k.id, navn: k.navn }));
      liste.push({ tjeneste: { id: tid, tittel: t.tittel, eier: t.eier, eierId: t.eierId, enkeltvis: H.sann(t.enkeltvis) }, handlinger: h, kilder: ks, overlapp: ks.length > 1 });
      antTilganger += h.length;
      eiere.add(String(t.eierId ?? t.eier ?? ''));
      overlapp += ks.length > 1 ? 1 : 0;
    }
    liste.sort((a, b) => sammenlignNorsk(String(a.tjeneste.eier ?? ''), String(b.tjeneste.eier ?? '')) || sammenlignNorsk(a.tjeneste.tittel, b.tjeneste.tittel));
    return { tilganger: liste, kilder, antall: { tjenester: liste.length, tilganger: antTilganger, tjenesteeiere: eiere.size, kilder: kilder.length, overlapp } };
  }
  function pakkeAntall(s) {
    const t = new Map();
    const eiere = new Set();
    for (const x of s.tilganger) {
      if (!D.tjenester.has(x.tjeneste)) continue;
      const h = girNa(x.tjeneste, x.kilde, x.handlinger);
      if (h === null) continue;
      t.set(x.tjeneste, [...new Set([...(t.get(x.tjeneste) || []), ...h])]);
      eiere.add(String((tj(x.tjeneste) || {}).eierId ?? ''));
    }
    let n = 0;
    for (const h of t.values()) n += h.length;
    return { tjenester: t.size, tilganger: n, tjenesteeiere: eiere.size };
  }
  function visning(ws0, meg, megId) {
    const ws = fjernUtgatte(ws0); // utfasede valg i eldre lagrede roller og pakker fjernes stille
    const rediger = meg !== null;
    const opp = { pakker: {}, roller: {}, tjenester: {} };
    const finnesIkke = { finnesIkke: true };
    const tjOpp = (tid) => {
      const t = tj(tid);
      return !t ? { tittel: tid, ...finnesIkke } : { tittel: t.tittel, eier: t.eier, eierId: t.eierId, enkeltvis: H.sann(t.enkeltvis), enkeltHandlinger: enkeltHandlinger(tid) };
    };
    const pakkeOpp = (pid) => { const p = D.pakker.get(pid); return !p ? { navn: pid, ...finnesIkke } : { navn: p.navn, omrade: p.omrade, omradeNavn: (D.omrader.get(p.omrade) || {}).navn ?? '', tjenester: H.pakkeTilganger(D, p).size }; };
    const rolleOpp = (rid) => { const x = D.roller.get(rid); return !x ? { navn: rid, ...finnesIkke } : { navn: x.navn, kilde: x.kilde, gruppe: x.gruppe ?? null, visningskilde: x.visningskilde ?? (x.kilde || null) }; };
    const brukesI = {};
    for (const r of ws.roller) {
      for (const sid of r.skreddersydde) (brukesI[sid] ||= []).push(r.id);
      for (const pid of r.pakker) opp.pakker[pid] = pakkeOpp(pid);
      for (const rid of r.altinnRoller) opp.roller[rid] = rolleOpp(rid);
      for (const e of r.enkelttilganger || []) opp.tjenester[e.tjeneste] = tjOpp(e.tjeneste);
    }
    const pakker = ws.pakker.map((s) => {
      for (const t of s.tilganger) {
        const [kt, kid] = kildeDel(t.kilde);
        opp.tjenester[t.tjeneste] = tjOpp(t.tjeneste);
        if (kt === R_KILDE_ENKELT) continue;
        if (kt === 'pakke') opp.pakker[kid] ??= pakkeOpp(kid);
        else opp.roller[kid] ??= rolleOpp(kid);
      }
      const p = { id: s.id, navn: s.navn, beskrivelse: s.beskrivelse, lagetFor: s.lagetFor, tilganger: s.tilganger, brukesI: brukesI[s.id] || [],
        antall: pakkeAntall(s), opprettet: iso(s.opprettet), endret: iso(s.endret) };
      if (rediger) p.endretAv = s.endretAv ?? null;
      return p;
    });
    const roller = ws.roller.map((r) => {
      const x = { id: r.id, navn: r.navn, behov: r.behov, ansvarlig: r.ansvarlig, pakker: r.pakker, altinnRoller: r.altinnRoller, skreddersydde: r.skreddersydde,
        enkelttilganger: r.enkelttilganger || [], antall: samlet(ws, r).antall, opprettet: iso(r.opprettet), endret: iso(r.endret) };
      if (rediger) x.endretAv = r.endretAv ?? null;
      return x;
    });
    const ut = {
      tilgang: rediger ? 'rediger' : 'les', merknad: R_MERKNAD,
      arbeidsomrade: { id: ws.id, navn: ws.navn, opprettet: iso(ws.opprettet), endret: iso(ws.endret) },
      roller, pakker, oppslag: opp,
    };
    if (rediger) {
      ut.meg = { id: meg.id, rolle: meg.rolle, maskert: MERKE_BRUKER(meg.bruker) };
      ut.delingslenke = ring.has(ws.id) ? ring.get(ws.id).kode : '';
      ut.delingFornyet = iso(ws.deling.fornyet);
      ut.medlemmer = ws.medlemmer.map((m) => medlemsvisning(m, meg, megId));
    }
    if (erEks(ws.id)) ut.eksempel = true;
    return ut;
  }
  function rolleFra(ws, b, gammel) {
    const r = { ...(gammel ?? { navn: '', behov: '', ansvarlig: '', pakker: [], altinnRoller: [], skreddersydde: [] }) };
    if (!('enkelttilganger' in r)) r.enkelttilganger = [];
    if (gammel === null || 'navn' in b) r.navn = rTekst(b.navn ?? '', 'navn', R_NAVN_MAKS, true);
    if ('behov' in b) r.behov = rTekst(b.behov, 'behov', R_TEKST_MAKS, false, true);
    if ('ansvarlig' in b) r.ansvarlig = rTekst(b.ansvarlig, 'ansvarlig', R_NAVN_MAKS);
    if ('pakker' in b) r.pakker = validerIder(b.pakker, 'pakker', R_MAKS_PAKKER_I_ROLLE, 'pakke', (gammel || {}).pakker || []);
    if ('altinnRoller' in b) r.altinnRoller = validerIder(b.altinnRoller, 'altinnRoller', R_MAKS_ALTINNROLLER_I_ROLLE, 'rolle', (gammel || {}).altinnRoller || []);
    if ('skreddersydde' in b) {
      const ider = new Set();
      for (const sid of rListe(b.skreddersydde, 'skreddersydde', R_MAKS_SKR_I_ROLLE)) {
        if (typeof sid !== 'string' || finn(ws.pakker, sid) === null) throw new RFeil('Fant ikke den skreddersydde pakken.', 400, 'felt', { felt: 'skreddersydde' });
        ider.add(sid);
      }
      r.skreddersydde = [...ider];
    }
    if ('enkelttilganger' in b) r.enkelttilganger = validerEnkelttilganger(b.enkelttilganger, (gammel || {}).enkelttilganger || []);
    return r;
  }
  function rolleEndringer(ws, f, t) {
    const deler = [];
    const navnP = (id) => (D.pakker.get(id) || {}).navn ?? id;
    const navnR = (id) => (D.roller.get(id) || {}).navn ?? id;
    const skr = Object.fromEntries(ws.pakker.map((p) => [p.id, p.navn]));
    const navnS = (id) => skr[id] ?? id;
    for (const [felt, en, flere, nf] of [['pakker', 'tilgangspakken', 'tilgangspakkene', navnP], ['altinnRoller', 'rollen', 'rollene', navnR],
      ['skreddersydde', 'den skreddersydde pakken', 'de skreddersydde pakkene', navnS]]) {
      const lagt = diff(t[felt], f[felt]);
      const fjernet = diff(f[felt], t[felt]);
      if (lagt.length) deler.push('La til ' + (lagt.length > 1 ? flere : en) + ' ' + sitat(lagt.map(nf)));
      if (fjernet.length) deler.push('Fjernet ' + (fjernet.length > 1 ? flere : en) + ' ' + sitat(fjernet.map(nf)));
    }
    const navnT = (id) => (tj(id) || {}).tittel ?? id;
    const fe = new Map((f.enkelttilganger || []).map((e) => [e.tjeneste, e.handlinger]));
    const te = new Map((t.enkelttilganger || []).map((e) => [e.tjeneste, e.handlinger]));
    const lagt = [...te.keys()].filter((k) => !fe.has(k));
    const fjernet = [...fe.keys()].filter((k) => !te.has(k));
    if (lagt.length) deler.push('La til ' + (lagt.length > 1 ? 'enkelttilgangene ' : 'enkelttilgangen ') + sitat(lagt.map(navnT)));
    if (fjernet.length) deler.push('Fjernet ' + (fjernet.length > 1 ? 'enkelttilgangene ' : 'enkelttilgangen ') + sitat(fjernet.map(navnT)));
    const endretH = [...te.keys()].filter((k) => fe.has(k) && JSON.stringify(te.get(k)) !== JSON.stringify(fe.get(k)));
    if (endretH.length) deler.push('Endret handlinger for ' + sitat(endretH.map(navnT)));
    if (f.navn !== t.navn) deler.push(`Nytt navn (var «${f.navn}»)`);
    if (f.behov !== t.behov) deler.push('Endret tjenestelig behov');
    if (f.ansvarlig !== t.ansvarlig) deler.push('Endret ansvarlig');
    return deler.length ? deler.join('. ') + '.' : 'Ingen endringer i innholdet.';
  }
  function rolleInnhold(ws, r) {
    const deler = [];
    if (r.pakker.length) deler.push((r.pakker.length > 1 ? 'tilgangspakkene ' : 'tilgangspakken ') + sitat(r.pakker.map((id) => (D.pakker.get(id) || {}).navn ?? id)));
    if (r.altinnRoller.length) deler.push((r.altinnRoller.length > 1 ? 'rollene ' : 'rollen ') + sitat(r.altinnRoller.map((id) => (D.roller.get(id) || {}).navn ?? id)));
    if (r.skreddersydde.length) {
      const skr = Object.fromEntries(ws.pakker.map((p) => [p.id, p.navn]));
      deler.push((r.skreddersydde.length > 1 ? 'de skreddersydde pakkene ' : 'den skreddersydde pakken ') + sitat(r.skreddersydde.map((id) => skr[id] ?? id)));
    }
    if ((r.enkelttilganger || []).length) deler.push((r.enkelttilganger.length > 1 ? 'enkelttilgangene ' : 'enkelttilgangen ') + sitat(r.enkelttilganger.map((e) => (tj(e.tjeneste) || {}).tittel ?? e.tjeneste)));
    return deler.length ? forste(deler.join(' og ')) + '.' : 'Tom tilgangsprofil.';
  }
  function pakkeEndringer(gammel, s, antRoller) {
    const slutt = ' Gjelder ' + antRoller + (antRoller === 1 ? ' tilgangsprofil.' : ' tilgangsprofiler.');
    const deler = [];
    const fn = (l) => JSON.stringify(l.map((t) => t.tjeneste + '|' + t.kilde + '|' + t.handlinger.join(',')));
    const tittel = (tid) => (tj(tid) || {}).tittel ?? tid;
    const ny = s.tilganger.map((t) => t.tjeneste), gml = gammel.tilganger.map((t) => t.tjeneste);
    const lagt = [...new Set(diff(ny, gml))], fjernet = [...new Set(diff(gml, ny))];
    if (lagt.length) deler.push('La til ' + sitat(lagt.map(tittel)));
    if (fjernet.length) deler.push('Fjernet ' + sitat(fjernet.map(tittel)));
    if (!lagt.length && !fjernet.length && fn(s.tilganger) !== fn(gammel.tilganger)) deler.push('Endret handlinger');
    if (s.navn !== gammel.navn) deler.push(`Nytt navn (var «${gammel.navn}»)`);
    if (s.beskrivelse !== gammel.beskrivelse) deler.push('Endret beskrivelse');
    return (deler.length ? deler.join('. ') + '.' : 'Ingen endringer i innholdet.') + slutt;
  }
  return { samlet, pakkeAntall, visning, rolleFra, rolleEndringer, rolleInnhold, pakkeEndringer, validerTilganger, fjernUtgatte, flyttTilPakker };
}

function medlemsvisning(m, meg, megId) {
  return { id: m.id, maskert: MERKE_BRUKER(m.bruker), rolle: m.rolle, status: 'aktiv', lagtTil: iso(m.lagtTil), godtatt: iso(m.godtatt), invitasjonUtloper: null,
    deg: !!meg && m.id === meg.id };
}

/* ---------- eksport ---------- */
function csvCelle(v) {
  v = String(v);
  if (v !== '' && '=+-@\t\r'.includes(v[0])) v = "'" + v;
  return '"' + v.replace(/"/g, '""') + '"';
}
export function filnavn(navn) {
  const f = String(navn).replace(/[æÆ]/g, 'ae').replace(/[øØ]/g, 'o').replace(/[åÅ]/g, 'a').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return f === '' ? 'rolle' : f.slice(0, 60);
}
/** Tekst til XML som r_xml i roller.php: escapet, uten tegn XML 1.0 ikke tillater. */
const xmlTekst = (v) => String(v).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
  .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
/** Gyldig xs:ID som r_xml_id i roller.php: «id-» + nøkkelen, der alt utenom A–Z, a–z, 0–9, . og - blir _ og byteverdien i heks. */
const xmlId = (nokkel) => 'id-' + [...enc.encode(String(nokkel))].map((b) => (/[A-Za-z0-9.-]/.test(String.fromCharCode(b)) && b < 128 ? String.fromCharCode(b) : '_' + b.toString(16).padStart(2, '0'))).join('');
/** Samlet tilgang som ArchiMate-modell (Open Group Model Exchange File Format), likt r_archimate i roller.php. */
function archimate(D, ws, rolle, sam) {
  const hl = D.meta.handlinger || {};
  const hn = (h) => h.map((x) => String(hl[x] ?? x)).join(', ');
  const el = new Map(); // id → { type, navn, dok, eg, kol }
  const rel = new Map(); // id → { type, fra, til, navn, eg, rettet }
  const nyEl = (id, type, navn, kol, eg = {}, dok = '') => { if (!el.has(id)) el.set(id, { type, navn, dok, eg, kol }); return id; };
  const nyRel = (type, fra, til, eg = {}, navn = '', rettet = false) => {
    // «_til_» kan ikke stå i en kodet nøkkel (etter _ kommer alltid to heks-sifre), så id-en er entydig.
    const id = 'id-rel-' + fra.slice(3) + '_til_' + til.slice(3);
    if (!rel.has(id)) rel.set(id, { type, fra, til, navn, eg, rettet });
  };
  const utenTomme = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== null && v !== undefined));
  const aktor = nyEl(xmlId('arbeidsomrade.' + ws.id), 'BusinessActor', ws.navn, 0, { kildetype: 'Arbeidsområde' });
  const egen = nyEl(xmlId('egenrolle.' + rolle.id), 'BusinessRole', rolle.navn, 1,
    utenTomme({ kildetype: 'Tilgangsprofil', ansvarlig: rolle.ansvarlig }), rolle.behov || '');
  nyRel('Assignment', aktor, egen);
  const kildeId = {};
  for (const k of sam.kilder) {
    if (k.type === R_KILDE_ENKELT) { kildeId[`${R_KILDE_ENKELT}:${R_KILDE_ENKELT}`] = egen; continue; }
    const [type, kt, urn] = k.type === 'pakke' ? ['Grouping', 'Tilgangspakke', (D.pakker.get(k.id) || {}).urn]
      : k.type === 'rolle' ? ['BusinessRole', 'Rolle (eldre valg)', (D.roller.get(k.id) || {}).urn] : ['Grouping', 'Skreddersydd pakke', ''];
    const id = nyEl(xmlId(k.type + '.' + k.id), type, k.navn, 2, utenTomme({ kildetype: kt, urn: urn ?? '' }));
    kildeId[`${k.type}:${k.id}`] = id;
    nyRel('Aggregation', egen, id);
  }
  for (const t of sam.tilganger) {
    const tj = t.tjeneste;
    const tid = nyEl(xmlId('tjeneste.' + tj.id), 'ApplicationService', tj.tittel, 3,
      { tjenesteid: tj.id, handlinger: hn(t.handlinger), handlingsnokler: t.handlinger.join(', '), enkeltvis: tj.enkeltvis ? 'ja' : 'nei' });
    for (const k of t.kilder) {
      const fra = kildeId[`${k.type}:${k.id}`];
      if (!fra) continue;
      const eg = { handlinger: hn(k.handlinger), handlingsnokler: k.handlinger.join(', ') };
      if (el.get(fra).type === 'Grouping') nyRel('Aggregation', fra, tid, eg);
      else nyRel('Serving', tid, fra, eg);
    }
    const eier = String(tj.eier ?? '');
    if (eier !== '') nyRel('Association', nyEl(xmlId('eier.' + (tj.eierId ?? eier)), 'BusinessActor', eier, 4, { kildetype: 'Tjenesteeier' }), tid, {}, 'Tjenesteeier', true);
  }
  const defs = { kildetype: 'Type', ansvarlig: 'Ansvarlig', urn: 'URN', tjenesteid: 'Tjeneste-id', handlinger: 'Handlinger',
    handlingsnokler: 'Handlingsnøkler', enkeltvis: 'Kan delegeres enkeltvis', generert: 'Generert' };
  const navn = (v, tag = 'name') => `<${tag} xml:lang="nb">${xmlTekst(v)}</${tag}>`;
  const egenskaper = (eg, inn) => {
    const par = Object.entries(eg).filter(([, v]) => v !== '');
    if (!par.length) return '';
    return `${inn}<properties>\n` + par.map(([k, v]) => `${inn}  <property propertyDefinitionRef="${xmlId('egenskap.' + k)}">${navn(String(v), 'value')}</property>\n`).join('') + `${inn}</properties>\n`;
  };
  const elementer = [...el.entries()].sort((a, b) => a[1].kol - b[1].kol); // kolonnevis: aktør, rolle, kilder, tjenester, tjenesteeiere
  let x = '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<model xmlns="http://www.opengroup.org/xsd/archimate/3.0/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"'
    + ' xsi:schemaLocation="http://www.opengroup.org/xsd/archimate/3.0/ http://www.opengroup.org/xsd/archimate/3.1/archimate3_Diagram.xsd"'
    + ` identifier="${xmlId('modell.' + ws.id + '.' + rolle.id)}">\n`
    + `  ${navn('Samlet tilgang for ' + rolle.navn)}\n  ${navn(R_MERKNAD, 'documentation')}\n`
    + egenskaper({ generert: iso(na()) }, '  ')
    + '  <elements>\n';
  for (const [id, e] of elementer) {
    x += `    <element identifier="${id}" xsi:type="${e.type}">\n      ${navn(e.navn)}\n` + (e.dok !== '' ? `      ${navn(e.dok, 'documentation')}\n` : '') + egenskaper(e.eg, '      ') + '    </element>\n';
  }
  x += '  </elements>\n  <relationships>\n';
  for (const [id, r] of rel) {
    x += `    <relationship identifier="${id}" source="${r.fra}" target="${r.til}" xsi:type="${r.type}"${r.rettet ? ' isDirected="true"' : ''}>\n`
      + (r.navn !== '' ? `      ${navn(r.navn)}\n` : '') + egenskaper(r.eg, '      ') + '    </relationship>\n';
  }
  x += '  </relationships>\n  <propertyDefinitions>\n';
  for (const [k, n] of Object.entries(defs)) x += `    <propertyDefinition identifier="${xmlId('egenskap.' + k)}" type="string">${navn(n)}</propertyDefinition>\n`;
  // Visningen: én kolonne per nivå (aktør, rolle, kilder, tjenester, tjenesteeiere), midtstilt i høyden.
  const kol = [[], [], [], [], []];
  for (const [id, e] of el) kol[e.kol].push(id);
  const maks = Math.max(...kol.map((k) => k.length));
  x += `  </propertyDefinitions>\n  <views>\n    <diagrams>\n      <view identifier="${xmlId('visning.' + rolle.id)}" xsi:type="Diagram">\n        ${navn('Samlet tilgang for ' + rolle.navn)}\n`;
  kol.forEach((ids, i) => ids.forEach((id, j) => {
    x += `        <node identifier="id-v-${id.slice(3)}" elementRef="${id}" xsi:type="Element" x="${24 + i * 300}" y="${24 + (maks - ids.length) * 40 + j * 80}" w="240" h="60"/>\n`;
  }));
  for (const [id, r] of rel) x += `        <connection identifier="id-v-${id.slice(3)}" relationshipRef="${id}" xsi:type="Relationship" source="id-v-${r.fra.slice(3)}" target="id-v-${r.til.slice(3)}"/>\n`;
  return x + '      </view>\n    </diagrams>\n  </views>\n</model>\n';
}
function eksport(D, ws, rolle, sam, format) {
  const hl = D.meta.handlinger || {};
  const navn = filnavn(rolle.navn);
  if (format === 'archimate') return { tekst: archimate(D, ws, rolle, sam), type: 'application/xml; charset=utf-8', fil: `samlet-tilgang-${navn}.xml` };
  if (format === 'csv') {
    const linjer = [['tjeneste_id', 'tjeneste', 'tjenesteeier', 'handling', 'handlingsnavn', 'kilder', 'overlapp', 'kan_delegeres_enkeltvis'].map(csvCelle).join(';')];
    const typeNavn = { pakke: 'Tilgangspakke', rolle: 'Rolle (eldre valg)', skreddersydd: 'Skreddersydd pakke' };
    for (const t of sam.tilganger) {
      for (const h of t.handlinger.length ? t.handlinger : ['']) {
        const k = t.kilder.filter((x) => (h === '' ? !x.handlinger.length : x.handlinger.includes(h)));
        const kt = k.map((x) => (x.type === R_KILDE_ENKELT ? 'Enkelttilgang' : `${typeNavn[x.type]} ${x.navn} (${x.id})`)).join(' | ');
        linjer.push([t.tjeneste.id, t.tjeneste.tittel, String(t.tjeneste.eier ?? ''), h, h === '' ? '' : String(hl[h] ?? h), kt, k.length > 1 ? 'ja' : 'nei', t.tjeneste.enkeltvis ? 'ja' : 'nei'].map(csvCelle).join(';'));
      }
    }
    return { tekst: '\uFEFF' + linjer.join('\r\n') + '\r\n', type: 'text/csv; charset=utf-8', fil: `samlet-tilgang-${navn}.csv` };
  }
  if (format === 'integrasjon') {
    const ut = {
      format: 'datanavigator.egen-rolle.v1', generert: iso(na()), merknad: R_MERKNAD,
      rolle: { navn: rolle.navn, tjenesteligBehov: rolle.behov, ansvarlig: rolle.ansvarlig,
        enkelttilganger: (rolle.enkelttilganger || []).map((e) => ({ tjenesteId: e.tjeneste, urn: 'urn:altinn:resource:' + e.tjeneste, handlinger: e.handlinger })) },
      kilder: sam.kilder.map((k) => ({ type: k.type, id: k.id, navn: k.navn,
        ...(k.type === 'pakke' ? { urn: (D.pakker.get(k.id) || {}).urn ?? null } : {}), ...(k.type === 'rolle' ? { urn: (D.roller.get(k.id) || {}).urn ?? null } : {}) })),
      antall: sam.antall,
      tilganger: sam.tilganger.map((t) => ({ tjenesteId: t.tjeneste.id, tjeneste: t.tjeneste.tittel, tjenesteeier: t.tjeneste.eier, kanDelegeresEnkeltvis: t.tjeneste.enkeltvis,
        handlinger: t.handlinger, kilder: t.kilder.map((k) => ({ type: k.type, id: k.id, navn: k.navn, handlinger: k.handlinger })) })),
    };
    return { tekst: JSON.stringify(ut, null, 4) + '\n', type: 'application/json; charset=utf-8', fil: `samlet-tilgang-${navn}.json` };
  }
  return null;
}

/* ---------- eksempelarbeidsområdet (bare i minnet, aldri i claude.ai-lagringen) ---------- */
export const EKSEMPEL_ID = 'eksempel';
export const EKSEMPEL_NAVN = 'Eksempel: Skole i Eksempel kommune';
const EKS_BRUKER = 'eksempel-bruker';
const EKS_AV = 'Eksempeldata';
const EKS_IKKE = 'Dette kan ikke gjøres i eksempelarbeidsområdet. Eksemplet lagres ikke, og kan ikke deles eller slettes. I et ekte arbeidsområde er dette mulig.';
const erEks = (aid) => aid === EKSEMPEL_ID;
const klon = (v) => JSON.parse(JSON.stringify(v));
let eks = null; // { ws, logg } i minnet til fanen lukkes, lastes på nytt eller eksemplet tilbakestilles
async function eksempel() {
  if (eks) return eks;
  const { api, D, L } = await grunnlag();
  const H = api.hjelp;
  const t = na();
  // Enkelttilgangene får alle handlingene Altinn gir for tjenesten enkeltvis (for begge tjenestene er det i dag bare
  // «access»; finnes «sign», er den med). Bare tjenester som finnes og kan delegeres enkeltvis, tas med.
  const enkelt = (tid) => {
    const tj = D.tjenester.get(tid);
    if (!tj || !H.sann(tj.enkeltvis)) return null;
    return { tjeneste: tid, handlinger: handlingssort(H.enkeltHandlinger(D, tid)) };
  };
  const rolle = {
    id: 'rrektorer', navn: 'Rektorer',
    behov: 'Eksempelrolle for rektorer i grunnskolen: tilgangspakken Skoleleder, og enkelttilganger så rektor kan inngå (signere) avtaler om arbeidstrening med NAV og legge ut stillingsannonser på arbeidsplassen.no.',
    ansvarlig: 'Kommunalsjef oppvekst',
    pakker: D.pakker.has('skoleleder') ? ['skoleleder'] : [], altinnRoller: [], skreddersydde: [],
    enkelttilganger: ['nav_tiltak_arbeidstrening', 'nav_rekruttering_stillingsannonser'].map(enkelt).filter(Boolean),
    opprettet: t, endret: t, endretAv: EKS_AV,
  };
  const ws = { format: 1, id: EKSEMPEL_ID, navn: EKSEMPEL_NAVN, opprettet: t, endret: t, deling: { fornyet: t },
    medlemmer: [{ id: 'meksempel', bruker: EKS_BRUKER, rolle: 'eier', lagtTil: t, godtatt: t }], roller: [rolle], pakker: [] };
  eks = {
    ws,
    logg: [
      { tid: t, av: EKS_AV, type: 'arbeidsomrade.opprettet', objekt: EKSEMPEL_NAVN, detaljer: 'Eksempelarbeidsområde i testutgaven. Endringer lagres ikke.' },
      { tid: t, av: EKS_AV, type: 'rolle.opprettet', objekt: rolle.navn, detaljer: L.rolleInnhold(ws, rolle) },
    ],
  };
  huskBrukertekster(ws);
  return eks;
}
async function eksWs() { return klon((await eksempel()).ws); }
/** Setter eksemplet tilbake til originalen (endringene i minnet forkastes). */
export function tilbakestillEksempel() { eks = null; }
/** Bare for verktoy/test-testutgave.js: legger en eldre skreddersydd pakke rett inn i eksemplet i minnet, som om den var
 * lagret før roller ble tatt ut som kilde (API-et godtar ikke nye slike tilganger). Eksemplet lagres aldri,
 * og «Tilbakestill eksemplet» eller omlasting fjerner pakken. */
export async function testLeggEldrePakkeIEksempel(pakke, rid = null) {
  const e = await eksempel();
  const t = na();
  const p = { id: 'p' + tilfeldigHex(6), beskrivelse: '', lagetFor: rid, opprettet: t, endret: t, endretAv: EKS_AV, ...klon(pakke) };
  e.ws.pakker.push(p);
  const r = rid ? e.ws.roller.find((x) => x.id === rid) : null;
  if (r) r.skreddersydde.push(p.id);
  return p.id;
}

/** Bare for verktoy/test-testutgave.js: legger utfasede valg (roller og tjenester som er tatt ut av dataene) rett inn i
 * en rolle i eksemplet i minnet, som om rollen var lagret før de ble tatt ut. Gir rollen slik den ligger i minnet (uten å vise den
 * gjennom API-et, som fjerner utfasede valg stille). «Tilbakestill eksemplet» eller omlasting fjerner dem. */
export async function testLeggUtfasedeValgIEksempel(rid, altinnRoller = [], enkelttilganger = []) {
  const r = (await eksempel()).ws.roller.find((x) => x.id === rid);
  if (!r) return null;
  r.altinnRoller.push(...altinnRoller);
  r.enkelttilganger.push(...klon(enkelttilganger));
  return klon(r);
}
/** Bare for verktoy/test-testutgave.js: eksemplets skreddersydde pakker slik de ligger i minnet. */
export async function testEksempelPakker() { return klon((await eksempel()).ws.pakker); }

/* ---------- ruting (samme kall som api/roller.php) ---------- */

async function grunnlag() {
  const api = nettleserApi();
  const D = await api.data();
  return { api, D, L: lagLogikk(D, api.hjelp) };
}
function metode(m, tillatt) {
  if (!tillatt.includes(m)) throw new RFeil('Metoden er ikke tillatt.', 405, 'metode', { allow: tillatt.join(', ') });
}
function kroppen(kropp) {
  if (kropp === undefined || kropp === null || kropp === '') return {};
  let b;
  try { b = typeof kropp === 'string' ? JSON.parse(kropp) : kropp; } catch { throw new RFeil('Ugyldig JSON i forespørselen.', 400, 'json'); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new RFeil('Forespørselen må være et JSON-objekt.', 400, 'json');
  return b;
}
/** Innlogget claude-bruker (påkrevd for å opprette og endre). */
async function bruker() {
  const t = await tilk();
  if (!t.id) throw new RFeil('Du må være innlogget på claude.ai for å endre. Uten innlogging kan du bare lese.', 401, 'ikke-innlogget');
  return t.id;
}
function medlemFor(ws, id) { return ws.medlemmer.find((m) => m.bruker === id) || null; }
async function wsRedaktor(aid, eier = false) {
  if (erEks(aid)) {
    // Eksemplet: alle er eier, uten innlogging og uten lagring.
    const ws = await eksWs();
    return { ws, meg: ws.medlemmer[0], id: EKS_BRUKER };
  }
  const id = await bruker();
  const ws = await lesWs(aid);
  const meg = medlemFor(ws, id);
  if (!meg) throw new RFeil('Du er ikke redaktør for dette arbeidsområdet. Med delingskoden kan du lese, men ikke endre.', 403, 'ikke-redaktor');
  if (eier && meg.rolle !== 'eier') throw new RFeil('Bare eieren kan gjøre dette.', 403, 'ikke-eier');
  return { ws, meg, id };
}

/** Om denne brukeren bare kan lese arbeidsområdet (har koden, men er ikke redaktør). null = ukjent/ikke åpnet. */
export async function bareLes(aid) {
  await lastRing();
  if (!ring.has(aid)) return null;
  try {
    const t = await kobleTil();
    const ws = await lesWs(aid);
    return !t.id || !medlemFor(ws, t.id);
  } catch { return null; }
}

/** Åpner et arbeidsområde med en delingskode. Gir { aid, rediger } eller kaster RFeil med en forklaring. */
export async function apneMedKode(tekst, husk = false) {
  await lastRing();
  const s = String(tekst || '').replace(/\s+/g, '');
  const m = KODE_RE.exec(s);
  if (!m) throw new RFeil('Delingskoden er ufullstendig. Den begynner med NAV1- og er 68 tegn lang. Kopier hele koden du har fått.', 400, 'ugyldig');
  const n = await lagNokkel(m[1], fraB64url(m[2]));
  const t = await tilk();
  const dok = await lesDok(wsSti(n.aid));
  if (!dok) throw new RFeil('Fant ikke noe arbeidsområde for denne delingskoden. Det kan være slettet, eller koden er feil.', 404, 'ikke-funnet');
  let ws;
  try {
    ws = await pakkUt(dok, n, 'navigator:' + n.aid);
  } catch (f) {
    if (f instanceof RFeil) throw f;
    throw new RFeil(MELDING_FEIL_KODE, 400, 'feil-kode');
  }
  sistLest.set(n.aid, dok.iv);
  huskBrukertekster(ws);
  const gammel = ring.get(n.aid);
  ring.set(n.aid, { ...n, husk: !!(gammel && gammel.husk) });
  if (husk) huskKode(n.aid, true);
  else if (gammel && gammel.husk) huskKode(n.aid, true); // oppdater lagret kode
  return { aid: n.aid, navn: ws.navn, rediger: !!(t.id && medlemFor(ws, t.id)) };
}

/** Sikkerhetskopi: dokumentene slik de ligger i lagringen, og koden, som JSON. */
export async function sikkerhetskopi(aid) {
  await lastRing();
  const n = ring.get(aid);
  if (!n) throw new RFeil('Arbeidsområdet er ikke åpnet med delingskode her.', 404, 'ikke-funnet');
  const ws = await lesDok(wsSti(aid));
  if (!ws) throw new RFeil('Fant ikke arbeidsområdet.', 404, 'ikke-funnet');
  const logg = await loggDokumenter(aid);
  return JSON.stringify({
    format: 'navigator.testutgave.sikkerhetskopi.v1', laget: iso(na()), delingskode: n.kode,
    merknad: 'Innholdet kan bare leses med delingskoden. Ta vare på fila, og del den bare med dem som skal kunne lese.',
    arbeidsomrade: ws, logg: Object.fromEntries(logg.map((d) => [d.id, d.data])),
  }, null, 1);
}
/** Gjenoppretter fra sikkerhetskopi. Krever at du er redaktør i kopien. */
export async function gjenopprett(tekst) {
  let k;
  try { k = JSON.parse(String(tekst)); } catch { throw new RFeil('Sikkerhetskopien er ikke gyldig JSON. Lim inn hele teksten.', 400, 'ugyldig'); }
  if (!k || k.format !== 'navigator.testutgave.sikkerhetskopi.v1' || typeof k.delingskode !== 'string' || !k.arbeidsomrade) throw new RFeil('Dette er ikke en sikkerhetskopi fra tilganger.no.', 400, 'ugyldig');
  const m = KODE_RE.exec(k.delingskode);
  if (!m) throw new RFeil('Delingskoden i sikkerhetskopien er ugyldig.', 400, 'ugyldig');
  const n = await lagNokkel(m[1], fraB64url(m[2]));
  let ws;
  try { ws = await pakkUt(k.arbeidsomrade, n, 'navigator:' + n.aid); } catch { throw new RFeil('Delingskoden passer ikke til innholdet i sikkerhetskopien.', 400, 'ugyldig'); }
  const id = await bruker();
  const meg = medlemFor(ws, id);
  if (!meg) throw new RFeil('Du er ikke redaktør i denne sikkerhetskopien, så du kan ikke gjenopprette den.', 403, 'ikke-redaktor');
  return iKø(n.aid, async () => {
    const naa = await lesDok(wsSti(n.aid));
    if (naa && naa.kid !== n.kid) throw new RFeil('Arbeidsområdet finnes med en nyere delingskode. Åpne det med den nye koden i stedet.', 409, 'nyere');
    await skrivDok(wsSti(n.aid), k.arbeidsomrade);
    sistLest.set(n.aid, k.arbeidsomrade.iv);
    for (const [lid, d] of Object.entries(k.logg || {})) if (/^\d{6}$/.test(lid)) await skrivDok(`${loggSti(n.aid)}/${lid}`, d);
    ring.set(n.aid, { ...n, husk: !!(ring.get(n.aid) || {}).husk });
    await logg(ws, MERKE_BRUKER(id), 'arbeidsomrade.gjenopprettet', ws.navn, 'Fra sikkerhetskopi laget ' + String(k.laget || '').slice(0, 10) + '.');
    return { aid: n.aid, navn: ws.navn };
  });
}

/* ---------- innlegg (Nyheter, tips og triks), som r_innlegg_rute i roller.php ----------
 * Hvert innlegg er dokumentet innlegg/<id>. De faste innleggene ligger i data/innlegg-start.json; et dokument med samme id
 * erstatter dem, og {slettet: true} skjuler dem. Utkast ligger i utkast/<id>. Bare eieren av siden kan skrive (reglene i claude.ai-lagringen). */
let startinnlegg = null;
async function innleggRute(D, api, rest, m, kropp) {
  if (rest.length > 1) throw new RFeil('Ukjent rute.', 404, 'rute');
  metode(m, rest.length ? ['PUT', 'DELETE'] : ['GET', 'POST']);
  const t = await kobleTil(12000);
  startinnlegg ||= (await globalThis.__navigatorFetch('data/innlegg-start.json').then((s) => s.json())).innlegg;
  const alle = new Map(startinnlegg.map((x) => [x.id, x]));
  // Uten lagring vises de faste innleggene, som når innloggingen ikke er satt opp i roller.php.
  const kanSkrive = t.eier === true;
  const lagtUt = new Set();
  // Utkastene ligger for seg selv, der bare eieren kan lese (reglene i claude.ai-lagringen).
  if (t.db) {
    try {
      for (const d of (await t.db.collection('innlegg').get()).docs) { alle.set(d.id, d.data()); lagtUt.add(d.id); }
      if (kanSkrive) for (const d of (await t.db.collection('utkast').get()).docs) if (!d.data().slettet) alle.set(d.id, d.data());
    } catch (e) { if (m !== 'GET') throw e; }
  }
  const liste = [...alle.values()].filter((x) => !x.slettet);
  const visning = (x) => {
    huskBrukertekster({ navn: x.tittel, roller: [], pakker: [] });
    const objekter = {};
    for (const [, type, id] of x.tekst.matchAll(/\[\[(pakke|tjeneste|rolle|eier|omrade):([^\]|]+)/g)) objekter[`${type}:${id}`] = api.hjelp.objektnavn(D, type, id);
    return { kategori: 'nyhet', ...x, tid: iso(x.tid), endret: iso(x.endret), objekter };
  };
  if (m === 'GET') {
    const erOm = (x) => x.id.startsWith('om-');
    return [200, { kanSkrive, innlegg: liste.filter((x) => !erOm(x) && (kanSkrive || !x.utkast)).sort((a, b) => b.tid - a.tid).map(visning),
      tekster: Object.fromEntries(liste.filter(erOm).map((x) => [x.id, visning(x)])) }];
  }
  if (!kanSkrive) throw new RFeil('Du har ikke tilgang til å skrive innlegg.', 403, 'ikke-skribent');
  const om = /^om-[a-z-]{2,30}$/.test(rest[0] || '');
  const gammel = rest.length ? liste.find((x) => x.id === rest[0]) : null;
  if (rest.length && !gammel && !(om && m === 'PUT')) throw new RFeil('Innlegget finnes ikke.', 404, 'innlegg');
  const b = kroppen(kropp);
  if (rest.length && (b.endret ?? null) !== iso(gammel ? gammel.endret : null)) throw new RFeil('Innlegget er endret et annet sted etter at du åpnet det. Endringen din er ikke lagret. Kopier teksten din, last siden på nytt og gjør den igjen.', 409, 'endret-annet-sted');
  if (m === 'DELETE') { for (const s of ['innlegg/', 'utkast/']) await skrivDok(s + gammel.id, { slettet: true }); return [200, { slettet: true }]; }
  if (!gammel && liste.length >= 500) throw new RFeil('Du kan ha høyst 500 innlegg.', 409, 'for-mange');
  const utkast = !om && b.utkast === true;
  const skjult = om && b.skjult === true;
  const kategori = b.kategori ?? (gammel && gammel.kategori) ?? 'nyhet';
  if (!['nyhet', 'tips'].includes(kategori)) throw new RFeil('Ugyldig kategori.', 400, 'felt', { felt: 'kategori' });
  const x = {
    id: rest[0] ?? tilfeldigHex(5), kategori, tittel: rTekst(b.tittel ?? '', 'tittel', 120, true), tekst: rTekst(b.tekst ?? '', 'tekst', 20000, !utkast && !skjult, true),
    forfatter: gammel ? gammel.forfatter : MERKE_BRUKER(t.id), tid: gammel && gammel.publisert ? gammel.tid : na(),
    endret: gammel ? Math.max(na(), gammel.endret + 1) : na(), utkast, publisert: !utkast || !!(gammel && gammel.publisert), ...(skjult && { skjult }),
  };
  await skrivDok((utkast ? 'utkast/' : 'innlegg/') + x.id, x);
  // Den andre utgaven skjules: et utkast av noe som er lagt ut, eller utkastet til det som nå legges ut.
  if (!utkast || lagtUt.has(x.id) || startinnlegg.some((s) => s.id === x.id)) await skrivDok((utkast ? 'innlegg/' : 'utkast/') + x.id, { slettet: true });
  return [gammel ? 200 : 201, visning(x)];
}

/** Favoritter og varsler, som r_folger_vis og r_folger_endre i roller.php. Lagres i nettleseren; ingen e-post sendes. */
const FOLGER = 'navigator-folger';
function folger(D, api, m, kropp) {
  let f = { hyppighet: 'daglig', punkter: [] };
  try { f = { ...f, ...JSON.parse(localStorage.getItem(FOLGER)) }; } catch { /* ingen lagret, eller privat modus */ }
  if (m === 'PUT') {
    const { hyppighet, type, id, favoritt, varsel } = kroppen(kropp);
    if (hyppighet) f.hyppighet = hyppighet;
    if (type) {
      const p = { favoritt: false, varsel: false, ...f.punkter.find((x) => x.type === type && x.id === id), type, id };
      if (favoritt !== undefined) p.favoritt = favoritt;
      if (varsel !== undefined) p.varsel = varsel;
      f.punkter = [...f.punkter.filter((x) => x.type !== type || x.id !== id), ...(p.favoritt || p.varsel ? [p] : [])];
    }
    localStorage.setItem(FOLGER, JSON.stringify(f));
  }
  const punkter = f.punkter.map((p) => ({ ...p, navn: api.hjelp.objektnavn(D, p.type, p.id) }));
  return { ...f, punkter: punkter.sort((a, b) => sammenlignNorsk(a.navn ?? a.id, b.navn ?? b.id)) };
}

/** Status for skjermen: om lagring og innlogging finnes. */
export async function status(ms = 12000) {
  const t = await kobleTil(ms);
  if (t.venter) return { venter: true, db: false, id: null };
  return { venter: false, db: !!t.db, id: t.id, eier: t.eier, kanSkrive: t.kanSkrive };
}

/**
 * Svarer på ett kall til Egne roller. sti er delen etter «api/», qs spørrestrengen, hoder et objekt med
 * X-Nokkel / X-Delingslenke (Delingslenke er her arbeidsområdets id: koden står i nøkkelringen, ikke i kallet).
 * Gir { status, tekst, hoder }.
 */
export async function svar(sti, qs, m, hoder = {}, kropp = undefined) {
  const r = await svarUtenNavn(sti, qs, m, hoder, kropp);
  return medNavn(r);
}
/** Bytter ⟦b:id⟧ i svaret mot navnet fra claude.ai (JSON-escapet i JSON, XML-escapet i XML, med doble anførselstegn i CSV). */
async function medNavn(r0) {
  const re = /⟦b:([A-Za-z0-9_.:@+~-]{1,200})⟧/g;
  // Den som prøver eksemplet, er «deg» (ingen oppslag i claude.ai).
  const r = r0.tekst.includes(MERKE_BRUKER(EKS_BRUKER)) ? { ...r0, tekst: r0.tekst.split(MERKE_BRUKER(EKS_BRUKER)).join('deg') } : r0;
  const ids = [...r.tekst.matchAll(re)].map((x) => x[1]);
  if (!ids.length) return r;
  const navn = await navnFor(ids);
  const json = /json/.test(r.hoder['Content-Type'] || '');
  const xml = /xml/.test(r.hoder['Content-Type'] || '');
  const tekst = r.tekst.replace(re, (_, id) => { const n = navn[id] || 'Ukjent person'; return json ? JSON.stringify(n).slice(1, -1) : xml ? xmlTekst(n) : n.replace(/"/g, '""'); });
  return { ...r, tekst };
}
async function svarUtenNavn(sti, qs, m, hoder = {}, kropp = undefined) {
  const q = phpQuery(qs);
  const hode = (n) => { const k = Object.keys(hoder).find((x) => x.toLowerCase() === n.toLowerCase()); return k ? String(hoder[k]).trim() : ''; };
  try {
    const d = sti.replace(/^\/+|\/+$/g, '').split('/');
    for (const x of d) if (x === '' || x.length > 100) throw new RFeil('Ukjent rute.', 404, 'rute');
    const { api, D, L } = await grunnlag();
    const P = api.lagParam(q);
    if (m === 'HEAD') m = 'GET';
    const ok = (status, data) => ({ status, tekst: JSON.stringify(data), hoder: { 'Content-Type': 'application/json; charset=utf-8' } });
    const fil = (e) => ({ status: 200, tekst: e.tekst, hoder: { 'Content-Type': e.type, 'Content-Disposition': `attachment; filename="${e.fil}"` } });
    const n = d.length;

    if (d[0] === 'konto') {
      if (n === 1) {
        metode(m, ['GET', 'DELETE']);
        if (m === 'DELETE') { await glemAlle(); return ok(200, { slettet: true }); }
        const t = await tilk();
        const liste = [];
        for (const aid of await kjente()) {
          try {
            const ws = await lesWs(aid);
            const meg = t.id ? medlemFor(ws, t.id) : null;
            liste.push({ id: aid, navn: ws.navn, rolle: meg ? meg.rolle : 'les', roller: ws.roller.length, pakker: ws.pakker.length, endret: iso(ws.endret) });
          } catch { /* slettet eller fornyet: vises ikke */ }
        }
        liste.sort((a, b) => sammenlignNorsk(a.navn, b.navn));
        return ok(200, { maskert: t.id ? MERKE_BRUKER(t.id) : 'Ikke innlogget på claude.ai', arbeidsomrader: liste });
      }
      if (n === 2 && d[1] === 'folger') { metode(m, ['GET', 'PUT']); return ok(200, folger(D, api, m, kropp)); }
      if (n === 2 && d[1] === 'ut') { metode(m, ['POST']); await glemAlle(); return ok(200, { utlogget: true }); }
      throw new RFeil('Ukjent rute.', 404, 'rute');
    }
    if (d[0] === 'innlegg') return ok(...(await innleggRute(D, api, d.slice(1), m, kropp)));
    if (d[0] === 'tilbakemelding') { metode(m, ['POST']); throw new RFeil('Testutgaven sender ikke e-post. Skjemaet virker på tilganger.no.', 403, 'testutgave'); }
    if (d[0] === 'eposter') { metode(m, ['GET']); throw new RFeil('Testutgaven sender ikke e-post. Tekstene står på tilganger.no.', 403, 'testutgave'); }
    if (d[0] === 'delt') {
      if (n !== 1) throw new RFeil('Ukjent rute.', 404, 'rute');
      metode(m, ['GET']);
      const aid = hode('X-Delingslenke');
      if (!/^[0-9a-f]{20}$/.test(aid)) throw new RFeil('Delingskoden er ufullstendig eller ugyldig.', 404, 'ugyldig');
      const ws = await lesWs(aid, true);
      return ok(200, L.visning(ws, null, null));
    }
    // arbeidsomrade
    if (n === 1) {
      metode(m, ['POST']);
      const id = await bruker();
      const b = kroppen(kropp);
      const navn = rTekst(b.navn ?? '', 'navn', R_NAVN_MAKS, true);
      const aid = tilfeldigHex(10);
      const nk = await lagNokkel(aid, crypto.getRandomValues(new Uint8Array(32)));
      ring.set(aid, { ...nk, husk: false });
      const t = na();
      const ws = { format: 1, id: aid, navn, opprettet: t, endret: t, deling: { fornyet: t },
        medlemmer: [{ id: 'm' + tilfeldigHex(6), bruker: id, rolle: 'eier', lagtTil: t, godtatt: t }], roller: [], pakker: [] };
      try {
        await lagreWs(ws);
      } catch (e) { ring.delete(aid); throw e; }
      await logg(ws, MERKE_BRUKER(id), 'arbeidsomrade.opprettet', navn, LOGG_OPPRETTET);
      return ok(201, { ...L.visning(ws, ws.medlemmer[0], id), delingskode: nk.kode });
    }
    const aid = d[1];
    if (!/^[0-9a-f]{20}$/.test(aid) && !erEks(aid)) throw new RFeil('Fant ikke arbeidsområdet.', 404, 'ikke-funnet');
    if (erEks(aid)) {
      // Det som ikke gir mening i eksemplet, avvises med en forklaring (grensesnittet viser ikke disse valgene).
      const ikke = (n === 2 && m === 'DELETE') || d[2] === 'del' || d[2] === 'eier' || (d[2] === 'redaktorer' && m !== 'GET' && m !== 'HEAD');
      if (ikke) throw new RFeil(EKS_IKKE, 403, 'eksempel');
    }
    if (n === 2) {
      metode(m, ['GET', 'PUT', 'DELETE']);
      if (m === 'GET') {
        if (hode('X-Nokkel') !== '' || erEks(aid)) {
          return iKø(aid, async () => {
            const { ws, meg, id } = await wsRedaktor(aid);
            return ok(200, L.visning(await flyttOgLagre(L, ws), meg, id));
          });
        }
        if (hode('X-Delingslenke') !== '') return ok(200, L.visning(await lesWs(aid, true), null, null));
        throw new RFeil('Åpne arbeidsområdet med delingskoden.', 401, 'ikke-innlogget');
      }
      return await iKø(aid, async () => {
        const { ws, meg, id } = await wsRedaktor(aid, m === 'DELETE');
        const b = kroppen(kropp);
        if (m === 'PUT') {
          const navn = rTekst(b.navn ?? '', 'navn', R_NAVN_MAKS, true);
          if (navn !== ws.navn) {
            const gammelt = ws.navn;
            ws.navn = navn;
            await lagreWs(ws);
            await logg(ws, MERKE_BRUKER(id), 'arbeidsomrade.endret', navn, `Fra «${gammelt}».`);
          }
          return ok(200, L.visning(ws, meg, id));
        }
        if (typeof b.bekreft !== 'string' || b.bekreft.trim() !== ws.navn) throw new RFeil('Skriv navnet på arbeidsområdet for å bekrefte.', 400, 'bekreft');
        for (const x of await loggDokumenter(aid)) await slettDok(`${loggSti(aid)}/${x.id}`);
        await slettDok(wsSti(aid));
        await glem(aid);
        return ok(200, { slettet: true, kontoSlettet: false });
      });
    }
    const del = d[2];
    if (del === 'logg' && n === 3) {
      metode(m, ['GET']);
      const { ws } = await wsRedaktor(aid);
      const liste = loggvisning(await lesLogg(aid));
      const format = P.param('format');
      if (format === 'csv') {
        const linjer = [['tidspunkt', 'redaktor', 'endring', 'objekt', 'detaljer'].map(csvCelle).join(';')];
        for (const x of liste) linjer.push([x.tid, x.av, x.handling, x.objekt, x.detaljer].map(csvCelle).join(';'));
        return fil({ tekst: '\uFEFF' + linjer.join('\r\n') + '\r\n', type: 'text/csv; charset=utf-8', fil: 'endringslogg-' + filnavn(ws.navn) + '.csv' });
      }
      if (!['', 'json'].includes(format)) throw new RFeil('Ugyldig format. Bruk json eller csv.', 400, 'format');
      return ok(200, { logg: liste, beholdesManeder: 12 });
    }
    if (del === 'del' && n === 4 && d[3] === 'forny') {
      metode(m, ['POST']);
      return await iKø(aid, async () => {
        const { ws, id } = await wsRedaktor(aid);
        const gammel = ring.get(aid);
        const loggliste = await lesLogg(aid);
        const gamleDok = await loggDokumenter(aid);
        const ny = await lagNokkel(aid, crypto.getRandomValues(new Uint8Array(32)));
        ring.set(aid, { ...ny, husk: gammel.husk });
        try {
          ws.deling.fornyet = na();
          await lagreWs(ws, gammel.kid);
        } catch (e) { ring.set(aid, gammel); throw e; }
        if (gammel.husk) huskKode(aid, true);
        // Endringsloggen pakkes på nytt med den nye nøkkelen.
        const bitar = [];
        for (let i = 0; i < loggliste.length; i += R_LOGG_PER_DOK) bitar.push(loggliste.slice(i, i + R_LOGG_PER_DOK));
        for (let i = 0; i < bitar.length; i++) {
          const lid = String(i + 1).padStart(6, '0');
          await skrivDok(`${loggSti(aid)}/${lid}`, await pakkInn(bitar[i], ny, `navigator:${aid}:logg:${lid}`));
        }
        for (const x of gamleDok.slice(bitar.length)) await slettDok(`${loggSti(aid)}/${x.id}`);
        await logg(ws, MERKE_BRUKER(id), 'deling.fornyet', '', 'Den gamle delingskoden virker ikke lenger.');
        return ok(200, { delingslenke: ny.kode, delingFornyet: iso(ws.deling.fornyet) });
      });
    }
    if (del === 'redaktorer') {
      const rest = d.slice(3);
      if (!rest.length) {
        metode(m, ['GET', 'POST']);
        if (m === 'GET') {
          const { ws, meg, id } = await wsRedaktor(aid);
          return ok(200, { medlemmer: ws.medlemmer.map((x) => medlemsvisning(x, meg, id)) });
        }
        return await iKø(aid, async () => {
          const { ws, meg, id } = await wsRedaktor(aid, true);
          const b = kroppen(kropp);
          const ny = typeof b.bruker === 'string' ? b.bruker.trim() : '';
          if (!/^[A-Za-z0-9_.:@+~-]{4,200}$/.test(ny)) throw new RFeil('Velg personen i søket. Bare personer med en identitet i claude.ai kan bli redaktører.', 400, 'bruker');
          if (medlemFor(ws, ny)) throw new RFeil('Personen er allerede redaktør.', 409, 'finnes');
          if (ws.medlemmer.length >= R_MAKS_MEDLEMMER) throw new RFeil(`Et arbeidsområde kan ha høyst ${R_MAKS_MEDLEMMER} redaktører.`, 409, 'grense');
          const x = { id: 'm' + tilfeldigHex(6), bruker: ny, rolle: 'redaktor', lagtTil: na(), godtatt: na() };
          ws.medlemmer.push(x);
          await lagreWs(ws);
          await logg(ws, MERKE_BRUKER(id), 'redaktor.lagtTil', MERKE_BRUKER(ny), 'Kan endre tilgangsprofiler og pakker når hen har delingskoden og kan lagre på nettstedet (minst «Contributor»).');
          return ok(201, { medlem: medlemsvisning(x, meg, id) });
        });
      }
      if (rest.length !== 1) throw new RFeil('Ukjent rute.', 404, 'rute');
      metode(m, ['DELETE']);
      return await iKø(aid, async () => {
        const { ws, meg, id } = await wsRedaktor(aid);
        const i = finn(ws.medlemmer, rest[0]);
        if (i === null) throw new RFeil('Fant ikke redaktøren.', 404, 'ikke-funnet');
        const mal = ws.medlemmer[i];
        const selv = mal.id === meg.id;
        if (!selv && meg.rolle !== 'eier') throw new RFeil('Bare eieren kan legge til og fjerne redaktører.', 403, 'ikke-eier');
        if (mal.rolle === 'eier') throw new RFeil('Et arbeidsområde må alltid ha minst én redaktør og en eier. Overfør eierskapet først, eller slett hele arbeidsområdet under Innstillinger.', 409, 'siste-redaktor');
        ws.medlemmer.splice(i, 1);
        await lagreWs(ws);
        if (selv) await logg(ws, MERKE_BRUKER(id), 'redaktor.forlot', MERKE_BRUKER(mal.bruker), 'Endringer personen har gjort, står fortsatt i loggen.');
        else await logg(ws, MERKE_BRUKER(id), 'redaktor.fjernet', MERKE_BRUKER(mal.bruker), 'Siden lar ikke lenger personen endre. Har personen delingskoden, kan hen fortsatt lese, og med tekniske grep også endre. Forny koden for å stenge personen helt ute.');
        return ok(200, { fjernet: true });
      });
    }
    if (del === 'eier' && n === 3) {
      metode(m, ['POST']);
      return await iKø(aid, async () => {
        const { ws, meg, id } = await wsRedaktor(aid, true);
        const b = kroppen(kropp);
        const ny = ws.medlemmer.find((x) => x.id === b.medlem && x.id !== meg.id);
        if (!ny) throw new RFeil('Velg en av de andre redaktørene.', 400, 'medlem');
        for (const x of ws.medlemmer) x.rolle = x.id === ny.id ? 'eier' : x.id === meg.id ? 'redaktor' : x.rolle;
        await lagreWs(ws);
        await logg(ws, MERKE_BRUKER(id), 'eier.overfort', MERKE_BRUKER(ny.bruker), 'Ny eier av arbeidsområdet.');
        return ok(200, { medlemmer: ws.medlemmer.map((x) => medlemsvisning(x, { ...meg, rolle: 'redaktor' }, id)) });
      });
    }
    if (del === 'roller') return await rollerRute(aid, d.slice(3), m, { D, L, P, ok, fil, hode, kropp });
    if (del === 'pakker') return await pakkerRute(aid, d.slice(3), m, { D, L, ok, kropp });
    throw new RFeil('Ukjent rute.', 404, 'rute');
  } catch (f) {
    if (f instanceof RFeil) {
      const ekstra = { ...f.ekstra };
      const h = { 'Content-Type': 'application/json; charset=utf-8' };
      if (f.status === 405) { h.Allow = ekstra.allow; delete ekstra.allow; }
      return { status: f.status, tekst: JSON.stringify({ feil: f.message, status: f.status, kode: f.kode, ...ekstra }), hoder: h };
    }
    if (f && f.status && f.message) return { status: f.status, tekst: JSON.stringify({ feil: f.message, status: f.status }), hoder: { 'Content-Type': 'application/json; charset=utf-8' } };
    console.error('Egne roller (testutgaven):', f);
    return { status: 500, tekst: JSON.stringify({ feil: 'Intern feil.', status: 500 }), hoder: { 'Content-Type': 'application/json; charset=utf-8' } };
  }
}

/** Avsenderen i endringsloggen for endringer tilganger.no gjør selv (R_SYSTEM_AV i roller.php). */
const R_SYSTEM_AV = 'tilganger.no';
/** Lagrer flyttingen i flyttTilPakker (Hovedadministrator og vergemålsområder til tilgangspakker) med én linje per rolle
 *  i endringsloggen, første gang en redaktør åpner eller endrer arbeidsområdet (r_flytt_og_lagre). Kjøres i køen. */
async function flyttOgLagre(L, ws) {
  const { ws: ny, logg: linjer } = L.flyttTilPakker(ws);
  if (!linjer.length) return ws;
  await lagreWs(ny);
  for (const [navn, linje] of linjer) await logg(ny, R_SYSTEM_AV, 'rolle.endret', navn, linje);
  return ny;
}
async function rollerRute(aid, rest, m, { D, L, P, ok, fil, hode, kropp }) {
  const n = rest.length;
  if (n === 2 && rest[1] === 'samlet') {
    metode(m, ['GET']);
    let ws;
    if (hode('X-Nokkel') !== '' && !hode('X-Delingslenke')) ws = (await wsRedaktor(aid)).ws;
    else ws = await lesWs(aid, true);
    const i = finn(ws.roller, rest[0]);
    if (i === null) throw new RFeil('Fant ikke tilgangsprofilen.', 404, 'ikke-funnet');
    ws = L.fjernUtgatte(ws);
    const r = ws.roller[i];
    const sam = L.samlet(ws, r);
    const format = P.param('format');
    if (!['', 'json', 'integrasjon', 'csv', 'archimate'].includes(format)) throw new RFeil('Ugyldig format. Bruk json, integrasjon, csv eller archimate.', 400, 'format');
    const e = eksport(D, ws, r, sam, format);
    if (e) return fil(e);
    const brukte = new Set(sam.tilganger.flatMap((t) => t.handlinger));
    const hn = {};
    for (const [k, x] of Object.entries(D.meta.handlinger || {})) if (brukte.has(k)) hn[k] = x;
    return ok(200, { rolle: { id: r.id, navn: r.navn, behov: r.behov, ansvarlig: r.ansvarlig, enkelttilganger: r.enkelttilganger || [] }, merknad: R_MERKNAD, handlingsnavn: hn, ...sam });
  }
  return iKø(aid, async () => {
    const red = await wsRedaktor(aid);
    const { meg, id } = red;
    const ws = L.fjernUtgatte(await flyttOgLagre(L, red.ws)); // flyttet til pakker (med logglinje); utfasede valg lagres ikke igjen
    const av = MERKE_BRUKER(id);
    if (n === 0) {
      metode(m, ['POST']);
      if (ws.roller.length >= R_MAKS_ROLLER) throw new RFeil(`Et arbeidsområde kan ha høyst ${R_MAKS_ROLLER} tilgangsprofiler.`, 409, 'grense');
      const r0 = L.rolleFra(ws, kroppen(kropp), null);
      unikt(ws.roller, r0.navn, null, 'en tilgangsprofil');
      const r = { id: 'r' + tilfeldigHex(6), ...r0, opprettet: na(), endret: na(), endretAv: av };
      ws.roller.push(r);
      await lagreWs(ws);
      await logg(ws, av, 'rolle.opprettet', r.navn, L.rolleInnhold(ws, r));
      return ok(201, { rolle: r.id, ...L.visning(ws, meg, id) });
    }
    if (n !== 1) throw new RFeil('Ukjent rute.', 404, 'rute');
    metode(m, ['PUT', 'DELETE']);
    const i = finn(ws.roller, rest[0]);
    if (i === null) throw new RFeil('Fant ikke tilgangsprofilen.', 404, 'ikke-funnet');
    const gammel = ws.roller[i];
    if (m === 'DELETE') {
      ws.roller.splice(i, 1);
      await lagreWs(ws);
      const skr = Object.fromEntries(ws.pakker.map((p) => [p.id, p.navn]));
      const beholdt = gammel.skreddersydde.map((x) => skr[x] ?? x);
      await logg(ws, av, 'rolle.slettet', gammel.navn, beholdt.length ? 'De skreddersydde pakkene ' + sitat(beholdt) + ' er beholdt.' : 'Tilgangsprofilen er fjernet.');
      return ok(200, L.visning(ws, meg, id));
    }
    const r = L.rolleFra(ws, kroppen(kropp), gammel);
    unikt(ws.roller, r.navn, gammel.id, 'en tilgangsprofil');
    r.endret = na();
    r.endretAv = av;
    ws.roller[i] = r;
    await lagreWs(ws);
    await logg(ws, av, 'rolle.endret', r.navn, L.rolleEndringer(ws, gammel, r));
    return ok(200, L.visning(ws, meg, id));
  });
}
function unikt(liste, navn, unntak, hva) {
  for (const x of liste) if (x.id !== unntak && mbLower(x.navn) === mbLower(navn)) throw new RFeil(`Det finnes allerede ${hva} med navnet «${navn}».`, 409, 'navn');
}
async function pakkerRute(aid, rest, m, { L, ok, kropp }) {
  const n = rest.length;
  return iKø(aid, async () => {
    const red = await wsRedaktor(aid);
    const { meg, id } = red;
    const ws = L.fjernUtgatte(await flyttOgLagre(L, red.ws)); // flyttet til pakker (med logglinje); utfasede valg lagres ikke igjen
    const av = MERKE_BRUKER(id);
    if (n === 0) {
      metode(m, ['POST']);
      const b = kroppen(kropp);
      if (ws.pakker.length >= R_MAKS_PAKKER) throw new RFeil(`Et arbeidsområde kan ha høyst ${R_MAKS_PAKKER} skreddersydde pakker.`, 409, 'grense');
      // En skreddersydd pakke lages én gang for arbeidsområdet og kan brukes i alle roller. Med forRolle
      // («Ny skreddersydd pakke for denne rollen») legges den samtidig til den rollen.
      const fr = b.forRolle ?? null;
      if (fr !== null && fr !== '' && typeof fr !== 'string') throw new RFeil('forRolle må være id-en til en tilgangsprofil.', 400, 'felt', { felt: 'forRolle' });
      let ri = null;
      if (typeof fr === 'string' && fr !== '') {
        ri = finn(ws.roller, fr);
        if (ri === null) throw new RFeil('Fant ikke tilgangsprofilen pakken skulle legges til (forRolle).', 400, 'felt', { felt: 'forRolle' });
        if (ws.roller[ri].skreddersydde.length >= R_MAKS_SKR_I_ROLLE) throw new RFeil('Tilgangsprofilen har allerede så mange skreddersydde pakker som er tillatt.', 409, 'grense');
      }
      const navn = rTekst(b.navn ?? '', 'navn', R_NAVN_MAKS, true);
      unikt(ws.pakker, navn, null, 'en skreddersydd pakke');
      const t = L.validerTilganger(b.tilganger ?? null, []);
      if (!t.length) throw new RFeil('Pakken må ha minst én tilgang.', 400, 'felt', { felt: 'tilganger' });
      const s = { id: 'p' + tilfeldigHex(6), navn, beskrivelse: rTekst(b.beskrivelse ?? '', 'beskrivelse', R_TEKST_MAKS, false, true),
        lagetFor: ri === null ? null : ws.roller[ri].id, tilganger: t, opprettet: na(), endret: na(), endretAv: av };
      ws.pakker.push(s);
      if (ri !== null) {
        ws.roller[ri].skreddersydde.push(s.id);
        ws.roller[ri].endret = na();
        ws.roller[ri].endretAv = av;
      }
      await lagreWs(ws);
      const a = L.pakkeAntall(s);
      const hvor = ri === null ? 'Felles for arbeidsområdet, ikke lagt til noen tilgangsprofil ennå.' : `Laget for tilgangsprofilen ${ws.roller[ri].navn}.`;
      await logg(ws, av, 'pakke.opprettet', navn, `${hvor} ${a.tjenester} tjenester, ${a.tilganger} tilganger.`);
      if (ri !== null) await logg(ws, av, 'rolle.endret', ws.roller[ri].navn, `La til den skreddersydde pakken «${navn}».`);
      return ok(201, { pakke: s.id, ...L.visning(ws, meg, id) });
    }
    if (n !== 1) throw new RFeil('Ukjent rute.', 404, 'rute');
    metode(m, ['PUT', 'DELETE']);
    const i = finn(ws.pakker, rest[0]);
    if (i === null) throw new RFeil('Fant ikke den skreddersydde pakken.', 404, 'ikke-funnet');
    const gammel = ws.pakker[i];
    const brukes = ws.roller.filter((r) => r.skreddersydde.includes(gammel.id));
    if (m === 'DELETE') {
      ws.pakker.splice(i, 1);
      for (const r of ws.roller) r.skreddersydde = r.skreddersydde.filter((x) => x !== gammel.id);
      await lagreWs(ws);
      await logg(ws, av, 'pakke.slettet', gammel.navn, brukes.length ? 'Fjernet fra ' + (brukes.length > 1 ? 'tilgangsprofilene ' : 'tilgangsprofilen ') + sitat(brukes.map((r) => r.navn)) + '.' : 'Pakken var ikke i bruk.');
      return ok(200, L.visning(ws, meg, id));
    }
    const b = kroppen(kropp);
    const s = { ...gammel };
    if ('navn' in b) { s.navn = rTekst(b.navn, 'navn', R_NAVN_MAKS, true); unikt(ws.pakker, s.navn, s.id, 'en skreddersydd pakke'); }
    if ('beskrivelse' in b) s.beskrivelse = rTekst(b.beskrivelse, 'beskrivelse', R_TEKST_MAKS, false, true);
    if ('tilganger' in b) {
      s.tilganger = L.validerTilganger(b.tilganger, gammel.tilganger);
      if (!s.tilganger.length) throw new RFeil('Pakken må ha minst én tilgang.', 400, 'felt', { felt: 'tilganger' });
    }
    s.endret = na();
    s.endretAv = av;
    ws.pakker[i] = s;
    await lagreWs(ws);
    await logg(ws, av, 'pakke.endret', s.navn, L.pakkeEndringer(gammel, s, brukes.length));
    return ok(200, L.visning(ws, meg, id));
  });
}

// Til bruk i grensesnittet (roller-tillegg.js).
export { datoKort };
