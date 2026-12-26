/* tilganger.no, testutgaven – tilkobling til lagring (capability db) og identitet (capability user) i claude.ai.
 * `claude.use(navn)` gir null når siden ikke kan bruke kapabiliteten (ikke innlogget, ikke tildelt osv.).
 * Svaret kan ta tid (opptil et minutt når ingen svarer), så kobleTil() gir et løfte som deles av alle, og
 * kobleTil(ms) gir { venter: true } hvis det ikke har kommet svar innen ms millisekunder. */

let lofte = null;
const vent = (ms) => new Promise((r) => setTimeout(r, ms));

async function finnClaude() {
  // window.claude kan komme litt etter at siden har startet.
  for (let i = 0; i < 100; i++) {
    if (globalThis.claude && typeof globalThis.claude.use === 'function') return globalThis.claude;
    await vent(100);
  }
  return null;
}

async function koble() {
  const claude = await finnClaude();
  if (!claude) return { db: null, user: null, id: null, eier: null, kanSkrive: null };
  const [db, user] = await Promise.all([
    claude.use('db').catch(() => null),
    claude.use('user').catch(() => null),
  ]);
  let id = null;
  let eier = null;
  let kanSkrive = null;
  if (user) {
    try { id = (await user.id()) || null; } catch { id = null; }
    try { eier = await user.isOwner(); } catch { eier = null; }
    try { kanSkrive = await user.can('data.write'); } catch { kanSkrive = null; }
  }
  return { db, user, id, eier: eier === undefined ? null : eier, kanSkrive: kanSkrive === undefined ? null : kanSkrive };
}

/** Tilkoblingen. Med ms: gir { venter: true } hvis svaret ikke har kommet innen ms (løftet fortsetter i bakgrunnen). */
export function kobleTil(ms = 0) {
  lofte ||= koble();
  if (!ms) return lofte;
  return Promise.race([lofte, vent(ms).then(() => ({ venter: true }))]);
}

/** Navnene til claude-brukere slik denne leseren ser dem (capability user, profiles()). Id-ene vises aldri, heller ikke
 * forkortet: et navn som ikke kan slås opp, vises som «Ukjent person», og den som ser siden, som navnet sitt eller «deg».
 * Gir et objekt id → visningsnavn. */
export async function navnFor(ids) {
  const t = await kobleTil();
  const unike = [...new Set(ids.filter((x) => typeof x === 'string' && x))];
  let ps = {};
  if (t.user && unike.length) { try { ps = (await t.user.profiles(unike)) || {}; } catch { ps = {}; } }
  const ut = {};
  for (const id of unike) {
    const navn = ps[id] && typeof ps[id].name === 'string' ? ps[id].name.trim() : '';
    ut[id] = navn || (id === t.id ? 'deg' : 'Ukjent person');
  }
  return ut;
}
/** Navnet til den som ser siden («deg» hvis det ikke kan slås opp), eller null uten innlogging. */
export async function mittNavn() {
  const t = await kobleTil();
  if (!t.id) return null;
  return (await navnFor([t.id]))[t.id];
}
/** Laster ned en fil (capability downloads i claude.ai: brukeren bekrefter nedlastingen). data er tekst, bytes
 *  (Uint8Array/ArrayBuffer) eller en Blob. Utenfor claude.ai, når kapabiliteten ikke er tilgjengelig, eller når claude.ai
 *  ikke tar imot filtypen (for eksempel .odt og .ods, som ikke står på listen over tillatte filendelser), brukes en vanlig
 *  nedlastingslenke (Blob); den kan være blokkert i rammen i claude.ai. Gir 'lagret', 'avslatt', 'opptatt' eller 'feil', og
 *  'reserve' når nedlastingslenken ble brukt i claude.ai: da vet vi ikke om filen faktisk ble lastet ned, og brukeren skal
 *  ikke få beskjed om at den ble det. */
let nedlast = null;
export async function lastNedFil(filnavn, data, mime = 'application/octet-stream') {
  const claude = globalThis.claude && typeof globalThis.claude.use === 'function' ? globalThis.claude : null;
  if (claude) {
    nedlast ||= claude.use('downloads').catch(() => null);
    const d = await nedlast;
    if (d) {
      try { await d.save({ filename: filnavn, data }); return 'lagret'; } catch (e) {
        const k = e && e.code;
        if (k === 'declined') return 'avslatt';
        if (k === 'rate_limited') return 'opptatt';
        if (!['unavailable', 'not_granted', 'capability_disabled', 'capability_removed', 'host_unavailable', 'rejected_extension', 'extension_not_enabled'].includes(k)) return 'feil';
      }
    }
  }
  try {
    const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: mime }));
    const a = Object.assign(document.createElement('a'), { href: url, download: filnavn });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return claude ? 'reserve' : 'lagret';
  } catch { return 'feil'; }
}
/** Laster ned en tekstfil (se lastNedFil). */
export function lastNedTekst(filnavn, tekst) {
  return lastNedFil(filnavn, tekst, 'text/plain;charset=utf-8');
}
/** Søk etter personer i organisasjonen (capability user, search()), til å velge en redaktør. Gir [{ id, navn }]. */
export async function sokPersoner(q) {
  const t = await kobleTil();
  if (!t.user || typeof t.user.search !== 'function') return [];
  try {
    const l = (await t.user.search(String(q || ''))) || [];
    return l.filter((p) => p && typeof p.id === 'string' && p.id && p.name).map((p) => ({ id: p.id, navn: String(p.name), gjest: !!p.guest, meg: p.id === t.id }));
  } catch { return []; }
}
