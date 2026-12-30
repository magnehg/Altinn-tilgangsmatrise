/* Datakart på tilganger.no (#/datakart). Lastes dynamisk av app.js første gang visningen åpnes. Vanilla ES-modul uten avhengigheter.
 *
 * #/datakart viser to visninger (Oversikt nederst i fila): klyngeoversikten (et fullmaktsområde som et tre: området øverst,
 * pakkene, leverandørene eller ressurstypene under, og tjenestene under gruppen sin) og «Hvem eier hva» (rutenett
 * fullmaktsområde × tjenesteeier). Det fortløpende nettverkskartet (Datakart-klassen) er skjult inntil videre, men står
 * urørt bak #/datakart?nettverk=1, så det kan tas fram igjen og testes.
 *
 * Dataene kommer fra GET /api/kart (data/kart.json). Plasseringene (tema, koordinater, temafelt) regnes ut i verktoy/kartlayout.php.
 * Kart-klassen under er logikken fra designforslag 6 («Fortløpende nettverk»): den regner ut hva som skal
 * tegnes (renderVals), og Datakart nederst gjør det om til DOM. Alle farger er nettstedets CSS-variabler,
 * så kartet følger fargetemaet.
 *
 * Nøkler i tilstanden (state): sel = valgt ('p:3' pakke, 's:12' tjeneste, 'e:' leverandør, 'r:' rolle,
 * 't:' fullmaktsområde, 'a:<tjeneste>.<handling>' tilgang, 'q:<tekst>' søk), xp = utvidet med «+»,
 * fo = temaer foldet ut av bobler, V = synlige typer, z/cx/cy = zoom og midtpunkt, dr = detaljskuffen,
 * lp = pakkelisten, ui = underinndeling i klyngen. I adressen står id-er, ikke indekser.
 */
/** Kildene (D.rk) til rollene som hører til privatpersoner; alle andre roller hører til virksomheter. */
import * as adr from './adresse.js';
const PERSONKILDE = ['Folkeregisteret', 'Brukertype i Altinn', 'Domstolene / Digitalt dødsbo', 'Vergemålsregisteret (Sivilrettsforvaltningen)'];
/** Antall tjenester «+ N flere» folder ut om gangen under en gruppe i klyngegrafen. */
const FOLD_N = 50;
export class Kart {
  constructor(D, valg) {
    this.D = D;
    this.prep();
    this.MW = 1380;
    this.state = { sel: '', hist: [], q: '', V: this.defV(), z: 0, cx: D.W / 2, cy: D.H / 2, hv: '', hx: -1, hy: -1, dr: true, lp: true, ao: [this.PERS], sh: false, cp: 0, xp: [], fo: [], ui: 'p', kg: '' };
    this.etterSett = null;
    // flagg: fast del av adressen (nettverkskartet står bak #/datakart?…&nettverk=1 mens det er skjult)
    this.flagg = (valg && valg.flagg) || '';
    this.settFiltre(valg || {}, true);
  }
  setState(p) {
    this.state = Object.assign({}, this.state, typeof p === 'function' ? p(this.state) : p);
    if (this.etterSett) this.etterSett();
  }
  prep(){
    const D = this.D, s = D.s, n = s.n.length;
    this.N = n;
    // kompakt koding: varint, 5 bit per tegn i base64-alfabet; mengder som deltaer ('d') eller løp ('r')
    const AL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', CV = {};
    for (let k = 0; k < 64; k++) CV[AL[k]] = k;
    const dec = (str) => { const o = []; let v = 0, sh = 0; for (let k = 0; k < str.length; k++) { const c = CV[str[k]]; v += (c & 31) * Math.pow(2, sh); if (c & 32) sh += 5; else { o.push(v); v = 0; sh = 0; } } return o; };
    const decSet = (str) => { const a = dec(str.slice(1)), o = []; let prev = -1;
      if (str[0] === 'd') a.forEach(d => { prev += d + 1; o.push(prev); });
      else for (let k = 0; k < a.length; k += 2) { prev += a[k] + 1; for (let j = 0; j < a[k + 1]; j++) o.push(prev + j); prev += a[k + 1] - 1; }
      return o; };
    this.SF = s.n; s.n = s.n.map(t => this.cut(t, 78)); this.SL = this.SF.map(t => t.toLowerCase());
    s.t = dec(s.t); s.e = dec(s.e).map(x => x - 1); const ty = dec(s.ty); s.ty = ty.map(v => Math.floor(v / 3)); s.src = ty.map(v => v % 3);
    const xy = dec(s.xy);
    // enkelttilganger: tjenester som kan delegeres enkeltvis (Vis: Enkelttilganger markerer dem med en ring)
    this.EI = new Uint8Array(n); if (s.i) decSet(s.i).forEach(si => { if (si < n) this.EI[si] = 1; });
    D.p.forEach(p => { p[4] = decSet(p[4]); p[5] = dec(p[5]); });
    // roller: regler rolle -> tjeneste (uten pakke) med handlinger, og pakkene rollen gir
    const rd = dec(D.rd);
    this.sR = []; for (let i = 0; i < n; i++) this.sR.push([]);
    this.rS = []; this.rP = []; this.pR = D.p.map(() => []);
    D.r.forEach((r, ri) => {
      const ss = decSet(r[6]), ex = dec(r[7]), cs = ss.map(si => D.rca[rd[si] - 1]);
      let k = -1; for (let j = 0; j < ex.length; j += 2) { k += ex[j] + 1; cs[k] = D.rca[ex[j + 1]]; }
      this.rS.push(ss.map((si, j) => [si, cs[j]])); ss.forEach((si, j) => this.sR[si].push([ri, cs[j]]));
      const ps = decSet(r[5]); this.rP.push(ps); ps.forEach(pi => this.pR[pi].push(ri));
    });
    this.X = new Float64Array(n); this.Y = new Float64Array(n);
    for (let i = 0; i < n; i++) { this.X[i] = xy[2 * i] / 10; this.Y[i] = xy[2 * i + 1] / 10; }
    this.sP = []; for (let i = 0; i < n; i++) this.sP.push([]);
    D.p.forEach((p, pi) => p[4].forEach((si, k) => this.sP[si].push([pi, p[5][k]])));
    this.eS = D.e.map(() => []); for (let i = 0; i < n; i++) if (s.e[i] >= 0) this.eS[s.e[i]].push(i);
    this.tS = D.th.map(() => []); for (let i = 0; i < n; i++) this.tS[s.t[i]].push(i);
    // fullmaktsområder: pakkene i området, og tjenester uten pakke som har området som tema (fra tekst)
    this.aP = D.th.map(() => []); D.p.forEach((p, i) => this.aP[p[6]].push(i));
    this.aTx = this.tS.map(l => l.filter(si => !this.sP[si].length));
    this.niva = {};   // nivåene over fullmaktsområdene: indeks i D.th → områdene under (leggTilNivaaer)
    // eksterne adresser
    this.WU = {}; this.AU = {};
    const unfc = str => { const o = []; let prev = ''; str.split('\n').forEach(x => { prev = prev.slice(0, CV[x[0]]) + x.slice(1); o.push(prev); }); return o; };
    const W = unfc(D.x.w), A = unfc(D.x.a), wu = dec(D.x.wu), au = dec(D.x.au);
    decSet(D.x.wi).forEach((si, k) => { this.WU[si] = W[wu[k]]; });
    decSet(D.x.ai).forEach((si, k) => { this.AU[si] = A[au[k]]; });
    this.RL = D.id.p.indexOf('regnskapsforer-lonn');
    this.SKE = D.id.e.indexOf('skatteetaten');
    this.AO = D.id.p.indexOf('a-ordning');
    this.PERS = D.id.th.indexOf('personale');
    const pc = {}; D.p.forEach(p => { pc[p[0]] = (pc[p[0]] || 0) + 1; });
    this.pn = D.p.map(p => pc[p[0]] > 1 ? p[0] + ' (' + p[3] + ')' : p[0]);
    const rc = {}; D.r.forEach(r => { rc[r[0]] = (rc[r[0]] || 0) + 1; });
    this.rn = D.r.map(r => rc[r[0]] > 1 ? r[0] + ' (' + D.rk[r[4]] + ')' : r[0]);
    this.VK = ['s', 't', 'p', 'e', 'r', 'o', 'h', 'i'];
    this.VL = { s: 'Tjenester', t: 'Tilganger (perler)', p: 'Tilgangspakker', e: 'Leverandører', r: 'Roller', o: 'Fullmaktsområder', h: 'Handlinger', i: 'Enkelttilganger' };
    // handlinger: hver kombinasjon som liste av enkelthandlinger (indeks i AN) — en tilgang er én handling på én tjeneste.
    // «Uten regel» (0 handlinger) er koblingen til en tjeneste som pakken bare lister i pakke-API-et: ingen handlinger, ingen perle.
    this.AN = []; const ai = {};
    this.cA = D.acts.map(a => !a[1] ? [] : a[0].split(' · ').map(nm => { if (ai[nm] == null) { ai[nm] = this.AN.length; this.AN.push(nm); } return ai[nm]; }));
    this.BIG = 80;   // over så mange tjenester fra én kilde samles de i bobler per tema
    this.memo = {};
    // id-er (delbare lenker bruker id-er, så de tåler at dataene bygges på nytt)
    this.IX = {}; ['s', 'p', 'e', 'r', 'th'].forEach(t => { const m = new Map(); D.id[t].forEach((x, i) => m.set(String(x), i)); this.IX[t] = m; });
    this.sP0 = this.sP; this.aP0 = this.aP; this.rP0 = this.rP;
  }
  // «Data for» fra nettstedets innstillinger: pakker som er filtrert bort, finnes ikke i kartet
  settFiltre(f, stille) {
    const D = this.D;
    this.filtre = Object.assign({ for: 'alle' }, this.filtre || {}, f || {});
    const gt = { person: 'Person', virksomhet: 'Organisasjon' }[this.filtre.for] || null;
    this.thOk = D.th.map((t, k) => !gt || !D.thg[k] || D.thg[k] === gt);
    this.pOk = D.p.map(p => !!this.thOk[p[6]]);
    this.sPf = this.sP0.map(l => l.filter(x => this.pOk[x[0]]));
    this.aPf = this.aP0.map(l => l.filter(pi => this.pOk[pi]));
    this.rPf = this.rP0.map(l => l.filter(pi => this.pOk[pi]));
    // Til søket: rollene som hører til utvalget (som rolle_gjelder i api/index.php), og tjenestene som enten gis av en pakke i
    // utvalget eller ikke er med i noen pakke (kartdataene har ikke availableForType).
    this.rOk = D.r.map(r => !gt || PERSONKILDE.includes(D.rk[r[4]]) === (gt === 'Person'));
    this.sOk = this.sP0.map((l, si) => !gt || !l.length || this.sPf[si].length > 0);
    this.fv = (this.fv || 0) + 1; this.memo = {}; this.fmemo = null;
    if (stille) return;
    const S = this.state, ok = k => this.valid(k);
    // Valget som innstillingene skjuler, huskes (med hele visningen) og kommer tilbake når innstillingene tillater det igjen,
    // så lenge ingenting annet er valgt i mellomtiden.
    if (S.sel && !ok(S.sel)) this.husk(this.tilId(S.sel), this.hashStr());
    else if (!S.sel && this.ventende) {
      const v = this.ventende, sel = this.fraId(v.id);
      if (sel && ok(sel)) { this.ventende = null; this.ugyldig = ''; this.settHash(v.hash); return; }
      this.husk(v.id, v.hash);
    }
    this.setState({ sel: ok(S.sel) ? S.sel : '', xp: S.xp.filter(ok), hist: S.hist.filter(h => ok(h.sel)), hv: '', lp: ok(S.sel) ? S.lp : (S.lp || !!S.sel) });
  }
  // et valg som ikke kan vises med innstillingene: huskes og forklares i statuslinjen med navn (ikke rå id)
  husk(id, hash){
    this.ventende = id ? { id: id, hash: hash } : null;
    const sel = this.fraId(id), typ = String(id || '').split(':')[0];
    if (sel && sel[0] !== 'q' && sel[0] !== 'a') this.ugyldig = this.kind(sel) + ' «' + this.label(sel) + '» er skjult av «Data for» i Innstillinger.';
    else this.ugyldig = ({ pakke: 'Tilgangspakken', tjeneste: 'Tjenesten', eier: 'Tjenesteeieren', rolle: 'Rollen', omrade: 'Fullmaktsområdet', tilgang: 'Tilgangen', sok: 'Søket' }[typ] || 'Det valgte') + (sel ? ' finnes ikke i kartet med innstillingene dine.' : ' finnes ikke i dataene. Lenken kan være gammel, eller det valgte kan være tatt ut.');
  }
  glem(){ this.ventende = null; this.ugyldig = ''; }
  // naboene til en node: [tjeneste, handlinger, lenketype]
  members(k){
    const t = k[0], i = Number(k.slice(2)), D = this.D, o = [];
    if (t === 'p') { if (this.pOk[i]) D.p[i][4].forEach((si, j) => o.push([si, D.p[i][5][j], 'ps'])); }
    else if (t === 'e') this.eS[i].forEach(si => o.push([si, -1, 'se']));
    else if (t === 'r') this.rS[i].forEach(x => o.push([x[0], x[1], 'rs']));
    return o;
  }
  // tilgang: 'a:<tjeneste>.<handling>-<handling>'
  aParse(sel){ const m = /^a:(\d+)\.(\d+(?:-\d+)*)$/.exec(sel || ''); if (!m) return null; return { si: Number(m[1]), w: m[2].split('-').map(Number) }; }
  aHas(c, w){ const s = this.cA[c]; return w.every(j => s.indexOf(j) >= 0); }
  aProv(si, w){
    return { p: this.sPf[si].filter(x => this.aHas(x[1], w)), r: this.sR[si].filter(x => this.aHas(x[1], w)) }; }
  tw(s, fs){ let w = 0; for (let k = 0; k < s.length; k++) { const ch = s[k]; w += ch === ' ' ? 0.26 : /[il.,:;'|!()\[\]ftjrI1·]/.test(ch) ? 0.32 : /[mwMWÆ]/.test(ch) ? 0.86 : /[A-ZÆØÅ0-9«»]/.test(ch) ? 0.64 : 0.54; } return w * fs; }
  defV(){ return { s: true, t: true, p: true, e: true, r: false, o: false, h: false, i: false }; }
  cut(t, n){ return t.length <= n ? t : t.slice(0, n - 1).trimEnd() + '…'; }
  tj(n){ return n + (n === 1 ? ' tjeneste' : ' tjenester'); }
  /** Tekstbredde i px for grafen i «Velg klynge»: målt med sidens skrift når den finnes, ellers anslått med tw(). */
  mtx(s, fs, b){
    if (!this.mc && typeof document !== 'undefined') { try { this.mc = document.createElement('canvas').getContext('2d'); } catch (e) { this.mc = null; } }
    if (!this.mc) return this.tw(s, fs) * (b ? 1.07 : 1);
    const ff = this.mff || (this.mff = (typeof getComputedStyle === 'function' && document.body ? getComputedStyle(document.body).fontFamily : '') || 'sans-serif'), font = (b ? '700 ' : '400 ') + fs + 'px ' + ff;
    if (this.mc.font !== font) this.mc.font = font;
    return this.mc.measureText(s).width;
  }
  fmt(x){ return String(x).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0'); }
  label(sel){
    if (!sel) return '';
    const t = sel[0], D = this.D;
    if (t === 'q') return 'Søk «' + sel.slice(2) + '»';
    if (t === 'a') { const a = this.aParse(sel); return a ? a.w.map(j => this.AN[j]).join(' · ') + ' på ' + D.s.n[a.si] : ''; }
    const i = Number(sel.slice(2));
    if (t === 'B') return D.th[i][0];
    if (t === 'p') return this.pn[i];
    if (t === 'e') return D.e[i][0];
    if (t === 'r') return this.rn[i];
    if (t === 't') return D.th[i][0];
    return D.s.n[i];
  }
  kind(sel){ return { p: 'Tilgangspakke', e: 'Leverandør', r: 'Rolle', t: 'Fullmaktsområde', s: 'Tjeneste', q: 'Søk', a: 'Tilgang', B: 'Tema (samlet)' }[sel[0]] || ''; }
  acts(c){ return this.D.acts[c][0].split(' · ').join(', '); }
  // eksterne adresser for en tjeneste: nettside og/eller skjema i Altinn
  ext(si){
    const o = [], nm = this.SF[si];
    const host = u => u.replace(/^\w+:\/\//, '').replace(/^www\./, '').split('/')[0];
    const w = this.WU[si];
    // bare http(s): andre skjema (javascript:, data: …) gir ingen lenke, også om byggesperren skulle svikte
    const w1 = w ? w.split(/\s+/)[0] : '', url0 = /^https?:\/\//i.test(w1) ? w1 : (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(w1) ? '' : 'https://' + w1);
    if (w && url0) { const url = url0; o.push({ url: url, text: 'Nettside', host: host(url), aria: 'Åpne nettsiden til ' + nm + ' (ekstern, ny fane)' }); }
    const a = this.AU[si];
    if (a) { const url = 'https://' + a.split('/')[0] + '.apps.altinn.no/' + a; o.push({ url: url, text: 'Skjema i Altinn', host: host(url), aria: 'Åpne skjemaet til ' + nm + ' i Altinn (ekstern, ny fane)' }); }
    return o;
  }
  extT(ex){ return ex.map(x => ({ url: x.url, aria: x.aria, t: ex.length > 1 ? (x.text === 'Nettside' ? 'Nettside' : 'Skjema') : '' })); }
  areaN(k){ let n = this.aTx[k].length; const seen = {}; this.aPf[k].forEach(pi => this.D.p[pi][4].forEach(si => { if (!seen[si]) { seen[si] = 1; n++; } })); return n; }
  valid(sel){
    if (!sel) return true;
    const t = sel[0], D = this.D;
    if (t === 'q') return sel[1] === ':' && sel.slice(2).trim().length >= 2;
    if (t === 'a') { const a = this.aParse(sel); if (!a || !(a.si < this.N) || !a.w.every(j => j < this.AN.length)) return false; const pr = this.aProv(a.si, a.w); return pr.p.length + pr.r.length > 0; }
    const i = Number(sel.slice(2)); if (!(i >= 0) || Math.floor(i) !== i || sel[1] !== ':') return false;
    if (t === 's') return i < this.N;
    if (t === 'e') return i < D.e.length;
    if (t === 'r') return i < D.r.length;
    if (t === 'p') return i < D.p.length && this.pOk[i] && D.p[i][4].length > 0;
    if (t === 't') return i < D.th.length && this.thOk[i] && this.areaN(i) > 0;
    return false;
  }
  // ---------- delbar lenke: tilstanden står i adressen (#/datakart?valgt=pakke:<id>&…), med id-er ----------
  // Lenken bruker id-er fra D.id (indeksene kan endres når dataene bygges på nytt).
  tilId(sel){
    if (!sel) return '';
    const t = sel[0], D = this.D;
    if (t === 'q') return 'sok:' + sel.slice(2);
    if (t === 'a') { const a = this.aParse(sel); return a && D.id.s[a.si] != null ? 'tilgang:' + D.id.s[a.si] + '~' + a.w.map(j => this.AN[j]).join('~') : ''; }
    const i = Number(sel.slice(2)), m = { p: ['pakke', 'p'], e: ['eier', 'e'], r: ['rolle', 'r'], s: ['tjeneste', 's'], t: ['omrade', 'th'] }[t];
    return m && D.id[m[1]][i] != null ? m[0] + ':' + D.id[m[1]][i] : '';
  }
  fraId(x){
    x = String(x || ''); const j = x.indexOf(':'); if (j < 0) return '';
    const typ = x.slice(0, j), v = x.slice(j + 1);
    if (typ === 'sok') return v.trim().length >= 2 ? 'q:' + v.trim().toLowerCase() : '';
    if (typ === 'tilgang') { const d = v.split('~'), si = this.IX.s.get(d[0]), w = d.slice(1).map(n => this.AN.indexOf(n));
      if (si == null || !w.length || w.some(k => k < 0)) return ''; return 'a:' + si + '.' + w.join('-'); }
    const m = { pakke: ['p', 'p'], eier: ['e', 'e'], rolle: ['r', 'r'], tjeneste: ['s', 's'], omrade: ['t', 'th'] }[typ];
    if (!m) return ''; const i = this.IX[m[1]].get(v); return i == null ? '' : m[0] + ':' + i;
  }
  // foldet ut tema: tema-id
  foTilId(k){ const t = this.D.id.th[k]; return t == null ? '' : t; }
  foFraId(x){ const i = this.IX.th.get(x); return i == null ? -1 : i; }
  hashStr(S){
    S = S || this.state;
    const e = v => encodeURIComponent(v).replace(/%3A/gi, ':').replace(/%7E/gi, '~'), p = [], sel = this.tilId(S.sel);
    if (sel) p.push('valgt=' + e(sel));
    const v = this.VK.filter(k => S.V[k]).join(''); if (v !== 'stpe') p.push('vis=' + (v || '-'));
    if (S.z) { const c = this.view(S); p.push('z=' + S.z, 'c=' + Math.round(c.cx) + ',' + Math.round(c.cy)); }   // midtpunktet slik det vises (klemt inn i kartet)
    if (!S.dr) p.push('d=0');
    if (sel && S.xp && S.xp.length) p.push('x=' + S.xp.map(k => e(this.tilId(k))).filter(Boolean).join(','));
    if (sel && S.fo && S.fo.length) p.push('f=' + S.fo.map(k => e(this.foTilId(k))).filter(Boolean).join(','));
    if (S.ui && S.ui !== 'p') p.push('u=' + S.ui);
    if (this.flagg) p.push(this.flagg);
    return p.join('&');
  }
  readHash(h){
    h = String(h || '').replace(/^[#?]/, ''); if (!h) return {};
    const kv = {}; h.split('&').forEach(x => { const j = x.indexOf('='); if (j > 0) { try { kv[x.slice(0, j)] = decodeURIComponent(x.slice(j + 1)); } catch (e) {} } });
    const o = {};
    if (kv.vis != null && (kv.vis === '-' || /^[stperohi]+$/.test(kv.vis))) { const V = {}; this.VK.forEach(k => { V[k] = kv.vis.indexOf(k) >= 0; }); o.V = V; }
    if (kv.z) { const z = Number(kv.z); if (z >= 0 && z <= 3) { o.z = Math.floor(z); const c = (kv.c || '').split(',').map(Number); if (c.length === 2 && isFinite(c[0]) && isFinite(c[1])) { o.cx = c[0]; o.cy = c[1]; } } }
    if (kv.d === '0') o.dr = false;
    const sel = this.fraId(kv.valgt);
    if (sel && this.valid(sel)) { o.sel = sel; o.lp = false;
      const xs = (kv.x || '').split(',').map(x => this.fraId(x)).filter(k => /^[per]:\d+$/.test(k) && k !== sel && this.valid(k)); if (xs.length) o.xp = xs.filter((k, j) => xs.indexOf(k) === j).slice(0, 12);
      const fs = (kv.f || '').split(',').map(x => this.foFraId(x)).filter(k => k >= 0); if (fs.length) o.fo = fs.filter((k, j) => fs.indexOf(k) === j); }
    else if (kv.valgt) o.ugyldig = kv.valgt;
    if (/^[pey0]$/.test(kv.u || '')) o.ui = kv.u;
    return o;
  }
  // ny tilstand fra adressen (lenke fra listen, delt lenke, tilbake i nettleseren); valget legges i «Tilbake»
  settHash(h){
    const S = this.state, o = this.readHash(h), D = this.D;
    const ny = { sel: '', xp: [], fo: [], V: this.defV(), z: 0, cx: D.W / 2, cy: D.H / 2, dr: true, ui: 'p', kg: '', hv: '', hx: -1, hy: -1, sh: false };
    Object.assign(ny, o); delete ny.ugyldig;
    if (!ny.sel) ny.lp = S.lp || !!S.sel;
    // nettleserens tilbake (eller Tilbake-knappen, som bruker den) til forrige visning: steget tas av, ikke legges til
    const hn = String(h || '').replace(/^[#?]/, ''), sist = S.hist[S.hist.length - 1];
    if (sist && sist.h === hn) { ny.hist = S.hist.slice(0, -1); ny.lp = !ny.sel && !sist.sel; }
    else if (S.sel && (ny.sel !== S.sel || String(ny.xp) !== String(S.xp) || String(ny.fo) !== String(S.fo))) ny.hist = this.step();
    this.nyttSteg = false;
    if (o.ugyldig) this.husk(o.ugyldig, String(h || '').replace(/^[#?]/, '')); else this.glem();
    this.setState(ny);
  }
  shareUrl(){ const h = this.hashStr(); return adr.hel('#/datakart' + (h ? '?' + h : '')); }
  // ---------- søk: treff per type ----------
  search(q){
    q = (q || '').trim().toLowerCase(); const D = this.D, r = { p: [], s: [], e: [], r: [], t: [] };
    if (q.length < 2) return r;
    D.p.forEach((p, i) => { if (this.pOk[i] && p[0].toLowerCase().indexOf(q) >= 0 && p[4].length) r.p.push(i); });
    for (let i = 0; i < this.N; i++) if (this.sOk[i] && this.SL[i].indexOf(q) >= 0) r.s.push(i);   // i hele tittelen, ikke den forkortede
    D.e.forEach((e, i) => { if (e[0].toLowerCase().indexOf(q) >= 0 && this.eS[i].some(si => this.sOk[si])) r.e.push(i); });
    D.r.forEach((x, i) => { if (this.rOk[i] && x[0].toLowerCase().indexOf(q) >= 0) r.r.push(i); });
    D.th.forEach((t, i) => { if (this.thOk[i] && t[0].toLowerCase().indexOf(q) >= 0 && this.areaN(i) > 0) r.t.push(i); });
    return r;
  }
  // nytt valg = ny visning (som en ny side): det som var utvidet eller foldet ut for det forrige valget, følger ikke med,
  // men kommer tilbake med Tilbake. nyttSteg ber Datakart legge visningen i nettleserens historikk.
  go(patch){
    const S = this.state; this.glem();
    const h = this.step(); this.nyttSteg = true;
    const nx = Object.assign({ hist: h, q: '', hv: '', hx: -1, hy: -1, dr: true, sh: false, xp: [], fo: [], kg: '' }, patch);
    if (nx.sel) nx.lp = false;
    // velger man en pakke, leverandør eller rolle mens typen er av i Vis, slås typen på (ellers ville det valgte vært usynlig)
    const t = (nx.sel || '')[0]; if (t && 'per'.indexOf(t) >= 0 && !S.V[t]) { nx.V = Object.assign({}, S.V); nx.V[t] = true; }
    this.setState(nx);
  }
  pick(sel){ if (sel === this.state.sel) { this.setState({ q: '', dr: true }); return; } if (!this.valid(sel)) return; this.go({ sel: sel }); }
  back(){
    const S = this.state; if (!S.hist.length) return;
    if (this.nettleserTilbake && this.nettleserTilbake()) return;   // forrige visning står i nettleserens historikk: gå dit
    this.glem();
    const h = S.hist.slice(); const last = h.pop();
    const ok = this.valid(last.sel), t = ok ? (last.sel || '')[0] : '', V = t && 'per'.indexOf(t) >= 0 && !S.V[t] ? Object.assign({}, S.V, { [t]: true }) : S.V;
    this.setState({ V: V, hist: h, sel: ok ? last.sel : '', xp: ok ? (last.xp || []).filter(k => this.valid(k)) : [], fo: ok ? (last.fo || []) : [], q: '', hv: '', hx: -1, hy: -1, dr: true, lp: !last.sel });
  }
  // pluss henter naboene til en node, minus fjerner dem; bobler foldes ut/sammen per tema
  // hver utvidelse og utfolding er et eget steg i Tilbake (og i nettleserens historikk); h = adressen til visningen
  step(){ const S = this.state; return S.hist.concat([{ sel: S.sel, xp: S.xp, fo: S.fo, h: this.hashStr(S) }]).slice(-30); }
  expand(k){ const a = this.state.xp.slice(), j = a.indexOf(k); if (j >= 0) a.splice(j, 1); else if (this.valid(k)) a.push(k); else return; this.nyttSteg = true; this.setState({ xp: a, hv: '', hist: this.step() }); }
  fold(t){ const a = this.state.fo.slice(), j = a.indexOf(t); if (j >= 0) a.splice(j, 1); else a.push(t); this.nyttSteg = true; this.setState({ fo: a, hv: '', hist: this.step() }); }
  // temaraden i skuffen blar: viser bare dette temaet foldet ut (de andre foldes sammen); er det alt det eneste, foldes det sammen.
  // Å folde ut flere samtidig gjøres med «+» ved raden (fold).
  visTema(t){ const fo = this.state.fo; this.nyttSteg = true; this.setState({ fo: fo.length === 1 && fo[0] === t ? [] : [t], hv: '', hist: this.step() }); }
  // perle: lenken kan gi flere handlinger; klikk velger den mest spesifikke (den færrest pakker og roller gir på tjenesten)
  one(si, c){ let bj = this.cA[c][0], bn = 1e9; this.cA[c].forEach(j => { const p = this.aProv(si, [j]), n = p.p.length + p.r.length; if (n < bn) { bn = n; bj = j; } }); return bj; }
  view(S){
    S = S || this.state; const D = this.D;
    const Z = [1, 1.6, 2.5, 4][S.z] || 1;
    const HF = D.H;
    const vw = D.W / Z, vh = HF / Z;
    const cx = Math.min(Math.max(S.cx, vw / 2), D.W - vw / 2);
    const cy = Math.min(Math.max(S.cy, vh / 2), HF - vh / 2);
    return { Z, HF, vw, vh, vx: cx - vw / 2, vy: cy - vh / 2, cx, cy };
  }
  pos(key){
    const t = key[0], i = Number(key.slice(2)), D = this.D;
    if (t === 's') return [this.X[i], this.Y[i]];
    if (t === 'p') return [D.p[i][1], D.p[i][2]];
    if (t === 'e') return [D.e[i][1], D.e[i][2]];
    if (t === 'r') return [D.r[i][1], D.r[i][2]];
    if ((t === 'B' || t === 'F') && this.bpos && this.bpos[i]) return this.bpos[i];
    if (t === 't' && i < D.reg.length) return (this.tpos && this.tpos[i]) || [D.reg[i][0], D.reg[i][1]];
    if (t === 'a') { const a = this.aParse(key); return a ? [this.X[a.si], this.Y[a.si]] : null; }
    return null;
  }
  // ---------- innholdet for det valgte: noder (nivå 0 valgt, 1 utgangspunkt, 2 kontekst), tegnede tjenester, bobler og lenker ----------
  derive(){
    const S = this.state, D = this.D, xp = S.xp || [], fo = S.fo || [], key = [S.sel, xp.join(','), fo.join(','), this.fv].join('|');
    if (this.memo.k === key) return this.memo.v;
    const N = {}, svc = [], sv = new Set(), all = new Set(), L = [], LK = {};
    const addN = (k, lvl) => { const o = N[k]; if (!o) N[k] = { k: k, lvl: lvl }; else if (lvl < o.lvl) o.lvl = lvl; };
    const got = new Set(), addS = (si, lvl, xo) => { if (!xo) all.add(si); got.add(si); if (!sv.has(si)) { sv.add(si); svc.push(si); } addN('s:' + si, lvl); };
    const addL = (a, b, acts, kind) => { const id = a + '>' + b; if (LK[id]) return; LK[id] = 1; L.push({ id: id, a: a, b: b, acts: acts, kind: kind }); };
    const linkM = (k, m) => { if (m[2] === 'qs') return; if (m[2] === 'se') addL('s:' + m[0], k, -1, 'se'); else addL(k, 's:' + m[0], m[1], m[2]); };
    const pHas = pi => D.p[pi][4].length > 0;
    const srcs = [];   // kilder: [nodenøkkel, nivå, aldri bobler]
    const sel = S.sel, t0 = sel[0], i0 = Number(sel.slice(2));
    let qInfo = null, qM = null;
    if (sel) {
      if (t0 === 'p' || t0 === 'e' || t0 === 'r') srcs.push([sel, 0, false]);
      if (t0 === 's') { addS(i0, 0);
        this.sPf[i0].forEach(x => { addN('p:' + x[0], 2); addL('p:' + x[0], sel, x[1], 'ps'); });
        this.sR[i0].forEach(x => { { addN('r:' + x[0], 2); addL('r:' + x[0], sel, x[1], 'rs'); } });
        const e = D.s.e[i0]; if (e >= 0) { addN('e:' + e, 2); addL(sel, 'e:' + e, -1, 'se'); }
        addN('t:' + D.s.t[i0], 2); addL(sel, 't:' + D.s.t[i0], -1, 'st'); }
      if (t0 === 't') { addN(sel, 0); this.aPf[i0].forEach(pi => { if (pHas(pi)) { srcs.push(['p:' + pi, 1, true]); addL('p:' + pi, sel, -1, 'pt'); } }); this.aTx[i0].forEach(si => addS(si, 1)); }
      if (t0 === 'a') { const a = this.aParse(sel), sk = 's:' + a.si, pr = this.aProv(a.si, a.w); addS(a.si, 0);
        pr.p.forEach(x => { N['p:' + x[0]] = { k: 'p:' + x[0], lvl: 1, f: 1 }; addL('p:' + x[0], sk, x[1], 'ps'); });
        pr.r.forEach(x => { N['r:' + x[0]] = { k: 'r:' + x[0], lvl: 1, f: 1 }; addL('r:' + x[0], sk, x[1], 'rs'); });
        const e = D.s.e[a.si]; if (e >= 0) { addN('e:' + e, 2); addL(sk, 'e:' + e, -1, 'se'); } }
      if (t0 === 'q') { const h = this.search(sel.slice(2)), qs = new Set(); let cut = 0;
        // svært brede søk: når over 600 tjenester er hentet, legges resten av treffene inn som noder uten å foldes ut
        [].concat(h.p.map(i => 'p:' + i), h.e.map(i => 'e:' + i), h.r.map(i => 'r:' + i)).forEach(k => { if (qs.size > 600) { addN(k, 1); cut++; } else { srcs.push([k, 1, false]); this.members(k).forEach(m => qs.add(m[0])); } });
        // mange tjenestetreff (over 300) samles i bobler per tema i stedet for å kuttes
        if (h.s.length > 300) { qM = h.s.map(si => [si, -1, 'qs']); srcs.push([sel, 1, false]); } else h.s.forEach(si => addS(si, 1));
        h.t.forEach(ti => addN('t:' + ti, 1));
        qInfo = { k: sel, lvl: 0, hits: h, cut: cut }; }
    }
    xp.forEach(k => { if (k !== sel && !srcs.some(x => x[0] === k)) srcs.push([k, 1, false, true]); });   // utvidelser teller ikke i det valgte
    // små kilder tegnes helt; store (over BIG) samles i bobler per tema, unntatt tjenester som alt er tegnet og temaer som er foldet ut
    const M = srcs.map(x => x[0] === sel && qM ? qM : this.members(x[0]));
    srcs.forEach((x, j) => { addN(x[0], x[1]); if (x[0][0] === 'r') this.rPf[Number(x[0].slice(2))].forEach(pi => { if (pHas(pi)) { addN('p:' + pi, 2); addL(x[0], 'p:' + pi, -1, 'rp'); } });
      if (x[2] || M[j].length <= this.BIG) M[j].forEach(m => { addS(m[0], 1, x[3]); linkM(x[0], m); }); });
    const B = {}, FO = {}, big = [];
    srcs.forEach((x, j) => { if (x[2] || M[j].length <= this.BIG) return; big.push(x[0]);
      M[j].forEach(m => { const si = m[0], bk = D.s.t[si]; if (!x[3]) all.add(si); got.add(si);
        if (fo.indexOf(bk) >= 0) { FO[bk] = FO[bk] || { k: bk, n: 0, set: {} }; if (!FO[bk].set[si]) { FO[bk].set[si] = 1; FO[bk].n++; } }
        if (sv.has(si) || fo.indexOf(bk) >= 0) { addS(si, 1, x[3]); linkM(x[0], m); return; }
        const b = B[bk] || (B[bk] = { k: bk, n: 0, set: {}, src: {}, xs: 0, ys: 0 });
        if (!b.set[si]) { b.set[si] = 1; b.n++; b.xs += this.X[si]; b.ys += this.Y[si]; } b.src[x[0]] = (b.src[x[0]] || 0) + 1; }); });
    const bp = {};
    const bl = Object.keys(B).map(k => B[k]).sort((p, q) => q.n - p.n);
    bl.forEach(b => { const t = b.k; bp[b.k] = t < D.reg.length ? [D.reg[t][0], D.reg[t][1]] : [b.xs / b.n, b.ys / b.n]; });
    const fol = Object.keys(FO).map(k => FO[k]);
    fol.forEach(f => { if (!bp[f.k]) { const t = f.k; if (t < D.reg.length) bp[f.k] = [D.reg[t][0], D.reg[t][1]]; else { let x = 0, y = 0, n = 0; Object.keys(f.set).forEach(si => { x += this.X[si]; y += this.Y[si]; n++; }); bp[f.k] = [x / n, y / n - 14]; } } });
    if (qInfo) N[sel] = qInfo;
    // kontekst: leverandører for tjenestene, roller (til pakker og direkte til tjenester), fullmaktsområder for pakkene
    svc.forEach(si => { const e = D.s.e[si]; if (e >= 0) { addN('e:' + e, 2); addL('s:' + si, 'e:' + e, -1, 'se'); }
      if (svc.length <= 300) this.sR[si].forEach(x => { { addN('r:' + x[0], 2); addL('r:' + x[0], 's:' + si, x[1], 'rs'); } }); });
    Object.keys(N).forEach(k => { if (k[0] !== 'p') return; const pi = Number(k.slice(2));
      if (N[k].lvl <= 1 && t0 !== 'a') this.pR[pi].forEach(ri => { { addN('r:' + ri, 2); addL('r:' + ri, k, -1, 'rp'); } });
      addN('t:' + D.p[pi][6], 2); addL(k, 't:' + D.p[pi][6], -1, 'pt'); });
    // tellinger over hele utvalget (også det som ligger i bobler)
    const E = {}, P = {}, T = {}, Rr = {}, al = [...all];
    al.forEach(si => { const e = D.s.e[si]; if (e >= 0) E[e] = (E[e] || 0) + 1; T[D.s.t[si]] = (T[D.s.t[si]] || 0) + 1;
      this.sPf[si].forEach(x => { P[x[0]] = (P[x[0]] || 0) + 1; }); this.sR[si].forEach(x => { Rr[x[0]] = (Rr[x[0]] || 0) + 1; }); });
    const r = { N: N, svc: svc, sv: sv, all: al, allS: all, got: got, L: L, E: E, P: P, T: T, Rr: Rr, B: bl, FO: fol, big: big, bp: bp, srcs: srcs.map(x => x[0]) };
    this.memo = { k: key, v: r };
    return r;
  }
  /** Gruppene i klyngen (i grafen og i rapporten): navn, tjenestene, type, hva et klikk velger og nokkel (gruppen i liste= i
   *  klyngeoversikten: pakkens og tjenesteeierens id, «uten», ressurstypen), de største først. */
  /** Nivåene over fullmaktsområdene (Privatperson, Virksomheter og gruppene i Altinn) som egne «områder» bakerst i D.th, med
   *  pakkene og tjenestene til alle områdene under. Bare i Oversikt. Id-ene er de samme som i #/omrader?gruppe=. */
  leggTilNivaaer(){
    const D = this.D, omr = D.th.map((t, k) => k).filter(k => D.th[k][3] >= 0);
    const id = t => t.toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/å/g, 'a').replace(/^privatpersoner$/, 'privatperson'); // id-en har entall
    const legg = (navn, gt, ks) => { if (!ks.length) return; const k = D.th.push([navn, [navn], 0, -1]) - 1;
      this.niva[k] = ks; D.thg[k] = gt; D.id.th[k] = id(navn); this.IX.th.set(id(navn), k);
      this.aP0[k] = ks.flatMap(j => this.aP0[j]); this.aTx[k] = ks.flatMap(j => this.aTx[j]); };
    [['Virksomheter', 'Organisasjon'], ['Privatpersoner', 'Person']].forEach(([navn, gt]) => {
      const her = omr.filter(k => D.thg[k] === gt);
      legg(navn, gt, her);
      D.gr.forEach((g, gi) => legg(g, gt, her.filter(k => D.th[k][3] === gi)));
    });
    this.settFiltre({}, true);
  }
  klyngeGrupper(ti, mode, list){
    const D = this.D, gs = [];
    if (mode === 'p' && this.niva[ti]) {
      // et nivå over områdene deles inn i fullmaktsområdene
      this.niva[ti].forEach(k => { const l = new Set(this.aTx[k]); this.aPf[k].forEach(pi => D.p[pi][4].forEach(si => l.add(si)));
        if (l.size) gs.push({ name: D.th[k][0], sv: [...l], kind: 'o', sel: 't:' + k, nokkel: String(D.id.th[k]) }); });
      gs.sort((a, b) => b.sv.length - a.sv.length || a.name.localeCompare(b.name, 'nb'));
    } else if (mode === 'p') {
      this.aPf[ti].map(pi => [pi, D.p[pi][4].slice()]).filter(x => x[1].length).sort((a, b) => b[1].length - a[1].length || a[0] - b[0])
        .forEach(([pi, l]) => gs.push({ name: this.pn[pi], sv: l, kind: 'p', sel: 'p:' + pi, nokkel: String(D.id.p[pi]) }));
      const tx = this.aTx[ti].slice(); if (tx.length) gs.push({ name: 'Uten pakke (tema fra tekst)', sv: tx, kind: 'x', sel: '', nokkel: 'uten' });
    } else {
      const g = {}; list.forEach(si => { const k = mode === 'e' ? D.s.e[si] : D.s.ty[si]; (g[k] || (g[k] = [])).push(si); });
      Object.keys(g).sort((a, b) => g[b].length - g[a].length || a - b).forEach(k => gs.push(mode === 'e'
        ? { name: k >= 0 ? D.e[k][0] : 'Ukjent leverandør', sv: g[k], kind: 'e', sel: k >= 0 ? 'e:' + k : '', nokkel: k >= 0 ? String(D.id.e[k]) : 'ukjent' } : { name: D.ty[k] || 'Ukjent ressurstype', sv: g[k], kind: 'y', sel: '', nokkel: String(D.ty[k] || 'ukjent').toLowerCase().replace(/\s+/g, '-') }));
    }
    return gs;
  }
  // ---------- Velg klynge: forenklet graf. Fullmaktsområdet øverst, gruppene (pakker, leverandører eller ressurstyper) i en rad under
  // (flere rader når de ikke får plass), og tjenestene under gruppen sin. En tjeneste i flere grupper står én gang, med en pil fra hver gruppe ----------
  // opt (klyngeoversikten): maks = høyst så mange tjenester i grafen (standard 30), med = en tjeneste som skal være med blant dem,
  // kol = fast antall kolonner (ellers så mange som får plass i PW), cw = fast kolonnebredde
  graf(ti, mode, list, PW, opt){
    opt = opt || {};
    PW = Math.max(240, PW || this.klW || 970); const D = this.D, key = ti + mode + list.length + ',' + PW + ',' + this.fv + ',' + (opt.maks || '') + ',' + (opt.med == null ? '' : opt.med) + ',' + (opt.kol || '') + ',' + (opt.cw || '') + ',' + (opt.fold || []).join('~') + ',' + (opt.kh || '') + (typeof document !== 'undefined' && document.fonts ? document.fonts.status : ''); if (this.gmemo && this.gmemo.k === key) return this.gmemo.v;
    const MAXS = opt.maks || 30, GAP = 28, LH = 17, IN = 18, KH = opt.kh || 32;   // KH: høyden på knappene («+ N flere» o.l.)
    const gs = this.klyngeGrupper(ti, mode, list);
    const of = {}; gs.forEach((g, j) => { g.n = g.sv.length; g.sv.forEach(si => { (of[si] || (of[si] = [])).push(j); }); });
    const all = Object.keys(of).map(Number);
    // høyst rundt 30 tjenester: én fra hver gruppe etter tur, så alle gruppene får med noe
    let vis = all;
    if (all.length > MAXS + 2) { const tatt = {}, pos = gs.map(() => 0); vis = [];
      while (vis.length < MAXS) { let ny = false;
        for (let j = 0; j < gs.length && vis.length < MAXS; j++) { const l = gs[j].sv; while (pos[j] < l.length && tatt[l[pos[j]]]) pos[j]++; if (pos[j] < l.length) { tatt[l[pos[j]]] = 1; vis.push(l[pos[j]]); ny = true; } }
        if (!ny) break; }
      if (opt.med != null && of[opt.med] && !tatt[opt.med]) vis[vis.length - 1] = opt.med; }
    // tekst brytes over linjer (høyst tre for grupper, fire for tjenester; et navn som likevel er for langt, får … på siste linje og står helt i aria-label)
    const wrap = (t, fs, b, w, max) => { const fits = x => this.mtx(x, fs, b) <= w - 4, L = []; let cur = '';
      String(t).split(/\s+/).forEach(x => { const n = cur ? cur + ' ' + x : x; if (!cur || fits(n)) { cur = n; } else { L.push(cur); cur = x; }
        // et ord som er for langt for én linje, deles med bindestrek
        while (!fits(cur) && cur.length > 6) { let k = cur.length - 3; while (k > 3 && !fits(cur.slice(0, k) + '-')) k--; L.push(cur.slice(0, k) + '-'); cur = cur.slice(k); } });
      if (cur) L.push(cur);
      if (L.length > max) { const r = L.slice(0, max); let z = r[max - 1]; while (z.length > 1 && !fits(z + '…')) z = z.slice(0, -1); r[max - 1] = z.replace(/[\s,.-]+$/, '') + '…'; return r; } return L; };
    // kolonnene: samme rutenett i alle radene, så mellomrommene (der pilene går) står over hverandre
    const minW = PW < 520 ? 140 : 160, room = PW - 12;
    let c = opt.kol ? Math.max(1, Math.min(gs.length, opt.kol)) : Math.max(1, Math.min(gs.length, Math.floor((room + GAP) / (minW + GAP))));
    const CW = opt.cw ? Math.min(opt.cw, room - 24) : Math.floor(Math.min(250, c === 1 ? room - 24 : (room - (c - 1) * GAP) / c)), x0 = c === 1 ? 24 : Math.max(0, Math.round((room - (c * CW + (c - 1) * GAP)) / 2));
    const colX = k => x0 + k * (CW + GAP), rowOf = j => Math.floor(j / c);
    // hjemmet til hver tjeneste: gruppen den står under. Tjenester i flere grupper står under den som har færrest fra før
    const stack = gs.map(() => []), ord = vis.slice().sort((a, b) => of[a].length - of[b].length || a - b);
    // (helst i den nederste raden blant gruppene sine, så pilene fra de andre gruppene går nedover)
    ord.forEach(si => { const l = of[si], r0 = rowOf(l[l.length - 1]); let h = l[l.length - 1]; l.forEach(j => { if (rowOf(j) === r0 && stack[j].length < stack[h].length) h = j; }); stack[h].push(si); });
    stack.forEach(l => l.sort((a, b) => (of[b].length > 1) - (of[a].length > 1) || (D.s.n[a] < D.s.n[b] ? -1 : 1)));
    const shown = {}; vis.forEach(si => { shown[si] = 1; });
    // utfoldede grupper (opt.fold: [gruppens nokkel, antall]): tjenestene som alt vises, blir stående øverst (de som sto under
    // andre grupper flyttes hit), og resten følger alfabetisk til antallet er nådd. En tjeneste står fortsatt bare én gang.
    const foldet = {};
    (opt.fold || []).forEach(([nk, antall]) => { const j = gs.findIndex(g => g.nokkel === nk); if (j < 0 || foldet[j]) return;
      const g = gs[j]; let nv = g.sv.filter(si => shown[si]).length; foldet[j] = { mal: antall };
      stack.forEach((l, k) => { if (k !== j && !foldet[k]) stack[k] = l.filter(si => { if (of[si].indexOf(j) < 0) return true; stack[j].push(si); return false; }); });
      g.sv.filter(si => !shown[si]).sort((a, b) => this.SF[a].localeCompare(this.SF[b], 'nb') || a - b).forEach(si => { if (nv < antall) { stack[j].push(si); shown[si] = 1; nv++; } }); });
    // fl: knappene i en utfoldet kolonne («Vis færre» øverst og nederst, «Vis alle N i listen»)
    const o = { gs: [], ss: [], ar: [], ed: [], more: [], fl: [], rest: all.filter(si => !shown[si]).length, n: all.length, ng: gs.length };
    // området
    const aw = Math.min(PW - 8, 340), aL = wrap(D.th[ti][0], 16, true, aw - 28, 2), ah = 16 + aL.length * 20 + 22;
    const np = gs.filter(g => g.kind !== 'x').length, ordn = { p: this.niva[ti] ? ['fullmaktsområde', 'fullmaktsområder'] : ['pakke', 'pakker'], e: ['leverandør', 'leverandører'], y: ['ressurstype', 'ressurstyper'] }[mode];
    o.area = { x: Math.round((PW - aw) / 2), y: 0, w: aw, h: ah, lines: aL, sub: this.tj(all.length) + ' i ' + (mode === 'p' ? np : gs.length) + ' ' + ordn[(mode === 'p' ? np : gs.length) === 1 ? 0 : 1] };
    // radene: gruppene øverst, tjenestene under gruppen sin, og «+ N flere» nederst i kolonnen når ikke alle står i grafen
    const rows = []; let y = ah + 44;
    for (let r = 0; r * c < gs.length; r++) {
      const js = []; for (let j = r * c; j < Math.min(gs.length, r * c + c); j++) js.push(j);
      const L = js.map(j => wrap(gs[j].name, 13.5, true, CW - 22, 3)), gh = Math.max.apply(null, L.map(l => 12 + l.length * LH + 22));
      let bot = y + gh;
      js.forEach((j, k) => { const g = gs[j], x = colX(k); o.gs.push({ j: j, nk: g.nokkel, name: g.name, n: g.n, kind: g.kind, sel: g.sel, lines: L[k], x: x, y: y, w: CW, h: gh });
        let sy = y + gh + 34; const fo = foldet[j], knapp = (h, x2) => { const r = Object.assign({ j: j, nk: g.nokkel, x: x + IN, y: sy, w: CW - IN, h: KH }, x2); sy += KH + 10; h.push(r); };
        if (fo) knapp(o.fl, { hva: 'topp', text: 'Vis færre' });
        stack[j].forEach(si => { const sl = wrap(D.s.n[si], 13, false, CW - IN - 20, 4), h = 14 + sl.length * LH; o.ss.push({ si: si, lines: sl, x: x + IN, y: sy, w: CW - IN, h: h, gj: of[si], home: j }); sy += h + 10; });
        const left = g.sv.filter(si => !shown[si]).length;
        if (fo) { const b0 = o.gs[o.gs.length - 1]; b0.fold = true; b0.vist = g.n - left; b0.bunn = sy - 10;
          // «+ 50 til» går til neste hele porsjon; over én porsjon kan hele gruppen også åpnes i listen
          if (left) { const mal = (Math.floor((g.n - left) / FOLD_N) + 1) * FOLD_N, til = Math.min(mal, g.n) - (g.n - left); knapp(o.more, { n: left, mal: mal, sel: g.sel, kind: g.kind, text: '+ ' + this.fmt(til) + ' til' }); }
          if (g.n > FOLD_N) knapp(o.fl, { hva: 'liste', n: g.n, text: 'Vis alle ' + this.fmt(g.n) + ' i listen' });
          knapp(o.fl, { hva: 'bunn', text: 'Vis færre' });
        } else if (left) { o.more.push({ j: j, n: left, text: left === 1 ? '+ 1 til' : '+ ' + this.fmt(left) + ' flere', x: x + IN, y: sy, w: CW - IN, h: KH, sel: g.sel, kind: g.kind, nk: g.nokkel || '' }); sy += KH + 10; }
        bot = Math.max(bot, sy - 10); });
      rows.push({ y: y, h: gh, bot: bot }); y = bot + 46; }
    o.h = y - 46 + 6;
    // linjestykker med avrundede hjørner (samme stil som «Slik gis tilgang»)
    const f = v => Math.round(v * 10) / 10;
    const ortho = P0 => { const P = P0.filter((p, k) => !k || p[0] !== P0[k - 1][0] || p[1] !== P0[k - 1][1]); let d = 'M' + f(P[0][0]) + ' ' + f(P[0][1]);
      for (let k = 1; k < P.length - 1; k++) { const [ax, ay] = P[k - 1], [bx, by] = P[k], [cx, cy] = P[k + 1], r = Math.min(8, Math.hypot(bx - ax, by - ay) / 2, Math.hypot(cx - bx, cy - by) / 2);
        const ux = Math.sign(bx - ax), uy = Math.sign(by - ay), vx = Math.sign(cx - bx), vy = Math.sign(cy - by);
        d += ' L' + f(bx - ux * r) + ' ' + f(by - uy * r) + ' Q' + f(bx) + ' ' + f(by) + ' ' + f(bx + vx * r) + ' ' + f(by + vy * r); }
      const z = P[P.length - 1]; return d + ' L' + f(z[0]) + ' ' + f(z[1]); };
    // området -> gruppene: stamme ned og en tverrlinje over hver rad; til radene lenger ned går stammen i mellomrommet nærmest midten
    const cx = o.area.x + aw / 2;
    let trunk = c === 1 ? x0 - 12 : null; if (trunk == null) for (let k = 0; k < c - 1; k++) { const gx = colX(k) + CW + 19; if (trunk == null || Math.abs(gx - cx) < Math.abs(trunk - cx)) trunk = gx; }
    o.gs.forEach(b => { const r = rowOf(b.j), bus = rows[r].y - 18, b0 = rows[0].y - 18, gx = b.x + b.w / 2;
      o.ar.push({ j: b.j, d: ortho(r === 0 ? [[cx, ah], [cx, bus], [gx, bus], [gx, b.y - 1]] : [[cx, ah], [cx, b0], [trunk, b0], [trunk, bus], [gx, bus], [gx, b.y - 1]]) }); });
    // gruppene -> tjenestene. Under egen gruppe: en stamme langs venstre kant med en gren inn til hver tjeneste.
    // Fra en annen gruppe: ned under gruppenes rad, bort til mellomrommet til høyre for kolonnen og inn fra høyre.
    const gB = {}; o.gs.forEach(b => { gB[b.j] = b; });
    o.ss.forEach(s => { const my = s.y + Math.min(s.h / 2, 18);
      s.gj.forEach(j => { const b = gB[j];
        if (j === s.home) { o.ed.push({ j: j, si: s.si, d: ortho([[b.x + 9, b.y + b.h], [b.x + 9, my], [s.x - 1, my]]) }); return; }
        const rs = rowOf(j), rt = rowOf(s.home), lane = s.x + s.w + 9, ax = b.x + b.w - 14 - 4 * (j % 3);
        const P = rs <= rt ? [[ax, b.y + b.h], [ax, rows[rs].y + rows[rs].h + 11 + 5 * (j % 4)], [lane, rows[rs].y + rows[rs].h + 11 + 5 * (j % 4)], [lane, my], [s.x + s.w + 1, my]]
          : [[ax, b.y], [ax, b.y - 7], [lane, b.y - 7], [lane, my], [s.x + s.w + 1, my]];
        o.ed.push({ j: j, si: s.si, d: ortho(P) }); }); });
    this.gmemo = { k: key, v: o }; return o;
  }
  cubic(a, b, c, d, bend){
    const dx = c - a, dy = d - b, L = Math.sqrt(dx * dx + dy * dy) || 1;
    const nx = -dy / L, ny = dx / L, k = bend * L;
    const f = v => Math.round(v * 10) / 10;
    return 'M' + f(a) + ' ' + f(b) + 'C' + f(a + dx * 0.3 + nx * k) + ' ' + f(b + dy * 0.3 + ny * k) + ' ' + f(a + dx * 0.7 + nx * k * 0.55) + ' ' + f(b + dy * 0.7 + ny * k * 0.55) + ' ' + f(c) + ' ' + f(d);
  }
  renderVals(){
    const S = this.state, D = this.D, self = this, V = S.V;
    const VW = this.view();
    const R = this.derive();
    const sel = S.sel, st = sel ? sel[0] : '', aSel = st === 'a' ? this.aParse(sel) : null, si0 = aSel ? aSel.si : (sel && st !== 'q' ? Number(sel.slice(2)) : -1), selK = aSel ? 's:' + si0 : sel;
    const MW = this.MW, MH = Math.round(MW * VW.HF / D.W);
    const px = x => (x - VW.vx) / VW.vw * MW, py = y => (y - VW.vy) / VW.vh * MH, mx_ = x => VW.vx + x / MW * VW.vw, my_ = y => VW.vy + y / MH * VW.vh;
    const pc = (x, y) => 'left: ' + ((x - VW.vx) / VW.vw * 100).toFixed(3) + '%; top: ' + ((y - VW.vy) / VW.vh * 100).toFixed(3) + '%';
    const pp = (x, y) => 'left: ' + (x / MW * 100).toFixed(3) + '%; top: ' + (y / MH * 100).toFixed(3) + '%';
    const inView = (x, y, m) => x >= VW.vx - m && x <= VW.vx + VW.vw + m && y >= VW.vy - m && y <= VW.vy + VW.vh + m;
    const f1 = v => Math.round(v * 10) / 10;
    const hasSel = !!sel, hv = S.hv, nop = () => {};
    const typeOn = t => t === 's' ? V.s : t === 'p' ? V.p : t === 'e' ? V.e : t === 'r' ? V.r : t === 't' ? V.o : false;
    const lvl = k => R.N[k] ? R.N[k].lvl : 3;
    const klOn = st === 't' && !S.lp, klOpen = klOn && S.ui !== '0', drawMap = !klOpen, drOpen = hasSel && S.dr && !this.smal;   // smal skjerm: skuffen står under kartet, ikke over det
    // valgt pakke/leverandør/rolle av en type som er slått av i Vis: noden og lenkene til den skjules, innholdet står
    const selOff = hasSel && 'per'.indexOf(st) >= 0 && !typeOn(st);
    const shown0 = k => k === selK ? !selOff : (typeOn(k[0]) || !!(R.N[k] && R.N[k].f) || S.xp.indexOf(k) >= 0);
    const hid = {};   // noder i utsnittet som ikke fikk plass til navnet sitt: tegnes ikke (de står i skuffen)
    const nOn = k => !hid[k] && shown0(k) && !!this.pos(k);
    const svcOn = si => V.s || ('s:' + si) === selK;
    this.bpos = Object.assign({}, R.bp); this.tpos = {};

    // ---------- plassering før lenkene: noder, bobler, områdebrikker og navn. Ingen tekst over tekst eller over en node ----------
    const grid = () => { const c = {}, Q = 48, cells = (b, f) => { for (let gx = Math.floor(b.x0 / Q); gx <= Math.floor(b.x1 / Q); gx++) for (let gy = Math.floor(b.y0 / Q); gy <= Math.floor(b.y1 / Q); gy++) if (f(gx + ',' + gy) === false) return false; return true; };
      return { add: b => { cells(b, key => { (c[key] || (c[key] = [])).push(b); }); }, free: (b, ex) => cells(b, key => { const l = c[key]; if (l) for (const o of l) if (o !== ex && b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0) return false; }) }; };
    const G = grid(), GN = grid(), LB = [], pnl = [], inMap = b => b.x0 >= 2 && b.x1 <= MW - 2 && b.y0 >= 2 && b.y1 <= MH - 2;
    const ovl = (a, o) => a.x0 < o.x1 && a.x1 > o.x0 && a.y0 < o.y1 && a.y1 > o.y0;
    const take = b => { G.add(b); const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; if (b.t && cx > 0 && cx < MW && cy > 0 && cy < MH && !pnl.some(o => ovl(b, o))) LB.push(b); };
    const free = (b, own) => inMap(b) && G.free(b) && GN.free(b, own);
    const DX = MW - 384;
    if (drOpen) pnl.push({ x0: DX, y0: 0, x1: MW, y1: MH, big: 1 });   // detaljskuffen (knappene «Vis detaljer» og «Vis underinndeling» står over kartet)
    if (S.lp) pnl.push({ x0: 0, y0: 0, x1: 344, y1: MH, big: 1 });
    if (!hasSel) { const c = ((S.lp ? 344 : 0) + MW) / 2; pnl.push({ x0: c - 186, y0: MH * 0.38 - 6, x1: c + 186, y1: MH * 0.38 + 124 }); }   // kortet «Ingen tjenester tegnet ennå»
    const underP = (x, y) => pnl.find(o => x > o.x0 && x < o.x1 && y > o.y0 && y < o.y1), underN = (x, y) => pnl.some(o => o.big && x > o.x0 + 12 && x < o.x1 - 12 && y > o.y0 + 12 && y < o.y1 - 12);
    // geometri for pakker, roller og leverandører i utsnittet
    const nk = drawMap ? Object.keys(R.N).filter(k => 'pert'.indexOf(k[0]) >= 0 && shown0(k) && this.pos(k)) : [];
    const ND = {}, nbx = [];
    nk.forEach(k => { const t = k[0], i = Number(k.slice(2)), P = this.pos(k); if (t === 't' || !inView(P[0], P[1], 40)) return;
      let sz, h, n, text, np = 0;
      if (t === 'p') { n = D.p[i][4].length; sz = Math.round((5 + 0.75 * Math.sqrt(n)) * 1.5); h = sz * 0.71; text = this.pn[i]; }
      if (t === 'r') { n = this.rS[i].length; np = this.rPf[i].length; sz = Math.max(16, Math.round((5 + 0.75 * Math.sqrt(n || np)) * 1.8)); h = sz / 2; text = this.rn[i]; }
      if (t === 'e') { n = this.eS[i].length; sz = Math.round(Math.min(5 + 1.5 * Math.sqrt(n), 44) * 2); h = sz / 2 + 4; text = D.e[i][0] + ' · ' + (R.E[i] || n); }
      const x = px(P[0]), y = py(P[1]), box = { x0: x - h - 2, y0: y - h - 2, x1: x + h + 2, y1: y + h + 2 };
      ND[k] = { k: k, t: t, i: i, P: P, x: x, y: y, sz: sz, n: n, np: np, text: text, box: box, under: underN(x, y), off: h + 4 }; nbx.push(box); });
    // det som ligger under detaljskuffen, sies fra om (skuffen kan skjules)
    let under1 = null;
    if (drOpen && drawMap) { let nU = 0; R.svc.forEach(si => { if (svcOn(si) && inView(this.X[si], this.Y[si], 0) && px(this.X[si]) > MW - 372) nU++; });
      const nN = Object.keys(ND).filter(k => ND[k].under && ND[k].x > DX).length;
      if (nU + nN) { const tx = (nU ? this.tj(nU) : '') + (nU && nN ? ' og ' : '') + (nN ? nN + (nN === 1 ? ' node' : ' noder') : '') + ' under skuffen', w = Math.round(this.tw(tx + ' · Skjul skuffen', 14) * 1.08 + 46);
        under1 = { text: tx + ' · Skjul skuffen', aria: tx + '. Skjul skuffen for å se dem', pick: () => self.setState({ dr: false, hv: '' }) }; } }
    pnl.forEach(b => G.add(b)); nbx.forEach(b => GN.add(b));
    if ((st === 's' || st === 'a') && drawMap) { const x = px(this.X[si0]), y = py(this.Y[si0]); GN.add({ x0: x - 11, y0: y - 11, x1: x + 11, y1: y + 11 }); }
    // etiketter: grådig plassering, 8 retninger i økende avstand
    const ring = (w, h, offs) => { const o = []; offs.forEach(d => { const e = d * 0.72; o.push([d, -h / 2], [-d - w, -h / 2], [-w / 2, d - 2], [-w / 2, -d - h + 2], [e, e - 2], [e, -e - h + 2], [-e - w, e - 2], [-e - w, -e - h + 2]); }); return o; };
    const dim = (text, kind, strong) => { const fs = strong ? 14 : (kind === 's' ? 11.5 : 12.5); return { w: this.tw(text, fs) * (strong || kind !== 's' ? 1.1 : 1.12) + (kind === 's' ? 5 : 9), h: strong ? 19 : (kind === 's' ? 16 : 17) }; };
    const lab = (l, os) => { for (const o of os) { const b = { x0: l.x + o[0], y0: l.y + o[1], x1: l.x + o[0] + l.w, y1: l.y + o[1] + l.h, t: l.text, kind: l.strong ? 'v' : l.kind }; if (free(b, l.nb)) { take(b); return b; } } return null; };
    const nodeLabs = [];
    const mk = (l, b) => nodeLabs.push({ text: l.text, style: 'position: absolute; ' + pp(b.x0, b.y0) + '; width: ' + Math.round(b.x1 - b.x0 - (l.gx || 0)) + 'px; box-sizing: border-box; white-space: nowrap; pointer-events: none; ' + (l.kind === 's' && !l.strong
      ? 'line-height: 16px; font-size: 11.5px; font-weight: 600; z-index: 5; color: var(--ink); text-shadow: 0 0 2px var(--surface), 0 0 2px var(--surface), 0 0 3px var(--surface), 0 0 5px var(--surface)'
      : 'padding: 0 4px; border-radius: 3px; line-height: ' + (l.strong ? 19 : 17) + 'px; font-size: ' + (l.strong ? 14 : 12.5) + 'px; font-weight: ' + (l.strong ? 700 : 600) + '; z-index: 7; color: ' + (l.kind === 'e' ? 'var(--okInk)' : (l.kind === 'p' ? 'var(--accentInk)' : (l.kind === 'r' || l.kind === 'B' ? 'var(--text2)' : 'var(--ink)'))) + '; background: color-mix(in srgb, var(--surface) ' + (l.strong ? 94 : 85) + '%, transparent)' + (l.strong ? '; box-shadow: 0 0 0 1px ' + (l.kind === 'e' ? 'var(--okB)' : (l.kind === 'r' ? 'var(--l6)' : 'var(--ab2)')) : '')) });
    // fullt navn nær noden; ellers forkortet navn (fullt navn i merkelappen), litt lenger ut
    // viktige noder (valgt, nivå 1, utvidet, nabo til det valgte) kan få navnet lenger unna, med en tynn strek til noden
    let lead = '';
    const nodeLab = (k, strong, far) => { const d = ND[k]; if (!d || d.under) return null;
      for (const [n, offs] of [[99, [0, 8, 18, 30]], [22, [0, 8, 18, 30, 44, 60]], [14, [44, 60, 80]], [22, far ? [100, 130, 165, 205] : []]]) { if ((n < 99 && d.text.length <= n && n !== 22) || !offs.length) continue;
        const text = n < 99 ? this.cut(d.text, n) : d.text, m = dim(text, d.t, strong), l = { x: d.x, y: d.y, text: text, kind: d.t, strong: strong, nb: d.box, w: m.w, h: m.h };
        const b = lab(l, ring(m.w, m.h, offs.map(o => o + d.off))); if (b) { mk(l, b);
          if (offs[0] >= 100) { const cx = Math.min(Math.max(d.x, b.x0), b.x1), cy = Math.min(Math.max(d.y, b.y0), b.y1), L = Math.hypot(cx - d.x, cy - d.y) || 1, sx = d.x + (cx - d.x) / L * d.off * 0.8, sy = d.y + (cy - d.y) / L * d.off * 0.8;
            lead += 'M' + f1(mx_(sx)) + ' ' + f1(my_(sy)) + 'L' + f1(mx_(cx)) + ' ' + f1(my_(cy)); }
          return b; } }
      return null; };
    // søk etter et fritt sted for en enhet (boble, brikke) rundt et punkt; under en skuff flyttes startpunktet til kanten av skuffen
    const spot = (x, y, half, fits) => { const pn = underP(x, y); if (pn) { if (pn.x1 >= MW - 1 && pn.x0 > MW / 2) x = pn.x0 - half - 8; else if (pn.x0 <= 1) x = pn.x1 + half + 8; else y = pn.y1 + 24; }
      for (const d of [0, 12, 24, 38, 54, 72, 94, 120, 150, 190, 240, 300]) for (let a = 0; a < (d ? 12 : 1); a++) { const r = fits(x + d * Math.cos(a * Math.PI / 6 + (d % 24 ? 0.26 : 0)), y + d * Math.sin(a * Math.PI / 6 + (d % 24 ? 0.26 : 0))); if (r) return r; }
      return null; };
    const extAt = [];
    // 1) det valgte: navn (tjeneste med globus inntil navnet)
    if (drawMap && (st === 's' || st === 'a') && inView(this.X[si0], this.Y[si0], 0)) { const ex = this.ext(si0), gx = ex.length * 42, m = dim(D.s.n[si0], 's', true);
      const l = { x: px(this.X[si0]), y: py(this.Y[si0]), text: D.s.n[si0], kind: 's', strong: true, w: m.w + gx, h: 24, gx: gx };
      const b = lab(l, ring(l.w, l.h, [13, 22, 34, 48, 66])) || lab(Object.assign({}, l, { text: this.cut(D.s.n[si0], 40), w: dim(this.cut(D.s.n[si0], 40), 's', true).w + gx }), ring(dim(this.cut(D.s.n[si0], 40), 's', true).w + gx, 24, [13, 22, 34, 48, 66]));
      if (b) { l.text = b.t; mk(l, { x0: b.x0, y0: b.y0 + 2.5, x1: b.x1, y1: b.y1 });
        ex.forEach((x, j) => extAt.push({ url: x.url, aria: x.aria, style: 'position: absolute; ' + pp(b.x1 - gx + j * 42 + 2, b.y0) + '; display: inline-flex; align-items: center; gap: 2px; width: 38px; height: 24px; padding: 0 5px; box-sizing: border-box; border: 1.5px solid var(--accent); border-radius: 12px; background: var(--surface); color: var(--accentInk); text-decoration: none; z-index: 11' })); } }
    if (selK && ND[selK]) nodeLab(selK, true, true);
    // 2) bobler per tema, hver med navn; plassert nær temafeltet der de ikke dekker noe
    const BP = {};
    if (drawMap) R.B.forEach(b => { const k = 'B:' + b.k, P0 = this.pos(k); if (!P0 || !inView(P0[0], P0[1], 30)) return;
      const r = Math.round(Math.min(11 + 2.1 * Math.sqrt(b.n), 44)), t = this.label(k), dd = [30, 20, 13].filter((n, j) => !j || t.length > n), lh = 17;
      let got = null;
      for (const n of dd) { const text = this.cut(t, n), lw = dim(text, 'B').w;
        got = spot(px(P0[0]), py(P0[1]), r + lw / 2, (cx, cy) => { const cb = { x0: cx - r - 2, y0: cy - r - 2, x1: cx + r + 2, y1: cy + r + 2, t: this.fmt(b.n), kind: 'B' }; if (!free(cb)) return null;
          for (const o of [[-lw / 2, r + 3], [-lw / 2, -r - 3 - lh], [r + 5, -lh / 2], [-r - 5 - lw, -lh / 2]]) { const lb = { x0: cx + o[0], y0: cy + o[1], x1: cx + o[0] + lw, y1: cy + o[1] + lh, t: text, kind: 'B' }; if (free(lb) && !ovl(lb, cb)) return [cx, cy, cb, lb, text]; }
          return null; });
        if (got) break; }
      if (!got) { const x = px(P0[0]), y = py(P0[1]); got = spot(x, y, r, (cx, cy) => { const cb = { x0: cx - r - 2, y0: cy - r - 2, x1: cx + r + 2, y1: cy + r + 2, t: this.fmt(b.n), kind: 'B' }; return free(cb) ? [cx, cy, cb, null, ''] : null; }); }
      if (!got) return;
      take(got[2]); GN.add(got[2]); if (got[3]) { take(got[3]); mk({ text: got[4], kind: 'B' }, got[3]); }
      this.bpos[b.k] = [mx_(got[0]), my_(got[1])]; BP[k] = { b: b, r: r, x: got[0], y: got[1] }; });
    // 3) fullmaktsområder som brikker (Vis: Fullmaktsområder): ved temafeltet, uten å dekke noder eller tekst
    const TC = {};
    nk.filter(k => k[0] === 't').sort((a, b) => (b === selK) - (a === selK) || lvl(a) - lvl(b) || Number(a.slice(2)) - Number(b.slice(2))).forEach(k => { const i = Number(k.slice(2)), g = D.reg[i]; if (!g || !inView(g[0], g[1], 0)) return;
      const tx = D.th[i][0], w = Math.round(this.tw(tx.toUpperCase(), 12) * 1.12 + tx.length * 0.6 + 28), h = 30;
      const got = spot(px(g[0]), py(g[1]), w / 2, (cx, cy) => { const b = { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2, t: tx, kind: 't' }; return free(b) ? b : null; });
      if (!got) { hid[k] = 1; return; }
      take(got); GN.add(got); const cx = (got.x0 + got.x1) / 2, cy = (got.y0 + got.y1) / 2; this.tpos[i] = [mx_(cx), my_(cy)]; TC[k] = { i: i, x: cx, y: cy, w: w }; });
    // 4) temaer som er foldet ut: pille med navn, antall og minusikon (fold sammen) ved tjenestene
    const FC = {};
    if (drawMap) R.FO.forEach(f => { const k = 'F:' + f.k, P = this.pos(k); if (!P || !inView(P[0], P[1], 0)) return;
      const text = this.cut(this.label('B:' + f.k), 26) + ' · ' + f.n + ' foldet ut', w = Math.round(this.tw(text, 12.5) * 1.08 + 16 + 6 + 24), h = 30;   // tekst + ikon 16 + mellomrom 6 + polstring og kant
      const got = spot(px(P[0]), py(P[1]), w / 2, (cx, cy) => { const b = { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2, t: text, kind: 'F' }; return free(b) ? b : null; });
      if (!got) return;
      take(got); GN.add(got); const cx = (got.x0 + got.x1) / 2, cy = (got.y0 + got.y1) / 2; this.bpos[f.k] = [mx_(cx), my_(cy)]; FC[k] = { f: f, x: cx, y: cy, w: w, text: text }; });
    // 5) navn på pakker, leverandører og roller: utvidede og nivå 1 først; en node som ikke får navn, tegnes ikke (den står i skuffen)
    const xtra = {}, extra = k => { if (xtra[k] == null) xtra[k] = this.members(k).filter(m => !R.got.has(m[0])).length; return xtra[k]; };
    const plusFor = k => { const on = S.xp.indexOf(k) >= 0, n = on ? 0 : extra(k), nm = this.kind(k).toLowerCase() + ' ' + this.label(k);
      return on ? { t: '', ikon: 'mindre', aria: 'Fold sammen: fjern tjenestene som ble hentet fra ' + nm, pick: () => self.expand(k), on: true } : (n > 0 ? { t: this.fmt(n), ikon: 'mer', aria: 'Hent ' + this.tj(n) + ' til fra ' + nm, pick: () => self.expand(k), on: false, n: n } : null); };
    const plusK = {};
    Object.keys(ND).filter(k => 'per'.indexOf(k[0]) >= 0 && k !== selK && !ND[k].under && (S.xp.indexOf(k) >= 0 || lvl(k) >= 2)).map(k => [k, plusFor(k)]).filter(x => x[1])
      .sort((a, b) => (b[1].on - a[1].on) || ((b[1].n || 0) - (a[1].n || 0))).slice(0, 4 + S.xp.length).forEach(x => { plusK[x[0]] = x[1]; });
    const nbr = {}; R.L.forEach(l => { if (l.a === selK) nbr[l.b] = 1; if (l.b === selK) nbr[l.a] = 1; });
    const prOf = k => { const d = ND[k], lv = lvl(k); if (S.xp.indexOf(k) >= 0) return 2000; if (plusK[k]) return 1700 + Math.min(plusK[k].n || 0, 199); if (lv <= 1) return 1000 + Math.min(d.n, 499); if (nbr[k]) return 900;
      return (d.t === 'e' ? 300 + (R.E[d.i] || 0) : 200 + ((d.t === 'p' ? R.P[d.i] : R.Rr[d.i]) || 0)); };
    const plus = [];
    Object.keys(ND).filter(k => k !== selK).sort((a, b) => prOf(b) - prOf(a)).forEach(k => { if (ND[k].under) return; const b = nodeLab(k, false, prOf(k) >= 900 || !!(R.N[k] && R.N[k].f)); if (!b) { hid[k] = 1; return; }
      // ikonknapp: pluss med antall (eller bare minus), helst rett etter navnet, ellers under, over eller foran
      const pl = plusK[k]; if (!pl) return; const pw = pl.t ? Math.round(16 + 3 + this.tw(pl.t, 12.5) * 1.1 + 16) : 28, ph = 26, cy = (b.y0 + b.y1) / 2 - ph / 2;
      for (const o of [[b.x1 + 4, cy], [b.x0, b.y1 + 2], [b.x0, b.y0 - 2 - ph], [b.x0 - pw - 4, cy], [b.x1 - pw, b.y1 + 2], [b.x1 - pw, b.y0 - 2 - ph]]) { const q = { x0: o[0], y0: o[1], x1: o[0] + pw, y1: o[1] + ph, t: pl.t || '−', kind: 'X' };
        if (!free(q)) continue; take(q);
        plus.push({ text: pl.t, ikon: pl.ikon, aria: pl.aria, pick: pl.pick, style: 'position: absolute; ' + pp(q.x0, q.y0) + '; width: ' + pw + 'px; height: ' + ph + 'px; padding: 0; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 3px; border: 1.5px ' + (pl.on ? 'dashed' : 'solid') + ' var(--accent); border-radius: 13px; background: ' + (pl.on ? 'var(--accentSoft)' : 'var(--surface)') + '; font: inherit; font-size: 12.5px; font-weight: 600; color: var(--accentInk); white-space: nowrap; cursor: pointer; z-index: 10' });
        break; } });
    const nHid = Object.keys(hid).length;
    // 6) tjenestenavn: 1× bare når høyst 25 tjenester er synlige; fra 1,6× der det er plass (valgt > pekeren/fokus > flest knytninger); fra 2,5× forsøk alle
    const zi = S.z, lim = [22, 28, 40, 52][zi], hvS = {}, hvId = hv.slice(0, 2) === 'A:' ? hv.slice(2) : hv;
    if (hv[0] === 'S') hvS[hv.slice(2)] = 1; else if (hv) R.L.forEach(l => { if (l.id === hvId || (hv.indexOf('>') < 0 && (l.a === hv || l.b === hv))) [l.a, l.b].forEach(k => { if (k[0] === 's') hvS[k.slice(2)] = 1; }); });
    const sIn = drawMap ? R.svc.filter(si => svcOn(si) && ('s:' + si) !== selK && inView(this.X[si], this.Y[si], 0)) : [];
    const sCand = zi === 0 && sIn.length > 25 ? [] : sIn;
    const deg = si => this.sPf[si].length + this.sR[si].length + (D.s.e[si] >= 0 ? 1 : 0);
    // like forkortelser forlenges til de skiller seg
    const sTx = {}; sCand.forEach(si => { sTx[si] = this.cut(D.s.n[si], lim); });
    for (let pass = 1; pass <= 3; pass++) { const seen = {}; sCand.forEach(si => { (seen[sTx[si]] = seen[sTx[si]] || []).push(si); }); let any = false;
      Object.keys(seen).forEach(t => { if (seen[t].length > 1 && t.slice(-1) === '…') { any = true; seen[t].forEach(si => { sTx[si] = this.cut(D.s.n[si], lim + 14 * pass); }); } }); if (!any) break; }
    sCand.map(si => [si, hvS[si] ? 1e4 : deg(si)]).sort((a, b) => b[1] - a[1] || a[0] - b[0]).forEach(([si]) => {
      const text = sTx[si], m = dim(text, 's'), l = { x: px(this.X[si]), y: py(this.Y[si]), text: text, kind: 's', w: m.w, h: m.h };
      const b = lab(l, zi === 1 ? ring(m.w, m.h, [6]).slice(0, 2) : ring(m.w, m.h, zi === 0 ? [6, 12] : [6])); if (b) mk(l, b); });
    // 7) temanavn i bakgrunnen der det er plass
    const themeLabs = [];
    const bth = {}; R.B.concat(R.FO).forEach(b => { bth[b.k] = 1; });
    const tcand = [];
    if (drawMap) D.reg.forEach((g, k) => { const th = D.th[k]; if (!th[2] || TC['t:' + k] || bth[k]) return;
      const lines = th[1], fs = th[2] >= 60 ? 12.5 : 11.5;
      const w = Math.max.apply(null, lines.map(l => this.tw(l.toUpperCase(), fs) * 1.1 + l.length * fs * 0.06)) + 6, h = lines.length * fs * 1.25 + 2;
      if ((g[4] - g[3] + 26) * MW / VW.vw < w * 0.8 && th[2] < 30) return;
      tcand.push({ k: k, x: px(g[0]), y: py(g[1]), w: w, h: h, lines: lines, fs: fs, pr: th[2] + (R.T[k] ? 5000 : 0) }); });
    tcand.sort((a, b) => b.pr - a.pr).forEach(t => {
      const b = { x0: t.x - t.w / 2, y0: t.y - t.h / 2, x1: t.x + t.w / 2, y1: t.y + t.h / 2, t: t.lines.join(' '), kind: 'T' };
      if (!free(b)) return;
      take(b);
      themeLabs.push({ l1: t.lines[0], l2: t.lines[1] || '', l3: t.lines[2] || '', has2: !!t.lines[1], has3: !!t.lines[2],
        style: 'position: absolute; ' + pp(t.x, t.y) + '; transform: translate(-50%, -50%); text-align: center; pointer-events: none; white-space: nowrap; font-size: ' + t.fs + 'px; line-height: 1.25; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: ' + (R.T[t.k] || !hasSel ? 'var(--text2)' : 'var(--muted)') + '; text-shadow: 0 0 3px var(--surface), 0 0 3px var(--surface), 0 0 6px var(--surface); z-index: 3' });
    });

    // ---------- lenker: synlige når begge ender er synlige; skjult mellomledd gir direkte lenke ----------
    const vl = [], br = {};
    // en rolle med svært mange pakker (Daglig leder: 124): pakkene står som noder og i skuffen, uten hver sin strek
    const manyRp = R.L.filter(l => l.kind === 'rp' && l.a === selK).length > 30;
    if (drawMap) R.L.forEach(l => { if (manyRp && l.kind === 'rp' && l.a === selK) return;
      const ao = nOn(l.a), bo = nOn(l.b);
      if (ao && bo) { vl.push(l); return; }
      // bro over skjult tjeneste (pakke/rolle -> leverandør) eller skjult pakke (område -> tjeneste)
      if (l.kind === 'se' && !ao && bo) { br[l.a] = br[l.a] || { up: [], dn: [] }; br[l.a].dn.push(l.b); }
      if ((l.kind === 'ps' || l.kind === 'rs') && ao && !bo && l.b[0] === 's') { br[l.b] = br[l.b] || { up: [], dn: [] }; br[l.b].up.push(l.a); }
      if (l.kind === 'pt' && !ao && bo) { br[l.a] = br[l.a] || { up: [], dn: [] }; br[l.a].dn.push(l.b); }
      if (l.kind === 'ps' && !ao && bo) { br[l.a] = br[l.a] || { up: [], dn: [] }; br[l.a].up.push(l.b); }
    });
    const bagg = {};
    Object.keys(br).forEach(m => { const b = br[m]; b.up.forEach(u => b.dn.forEach(d => { if (u[0] === d[0]) return; const id = u + '>' + d; if (!bagg[id]) bagg[id] = { id: id, a: u, b: d, acts: -1, kind: 'b', n: 0 }; bagg[id].n++; })); });
    Object.keys(bagg).forEach(id => vl.push(bagg[id]));
    // bobler: én lenke fra hver stor kilde til temaboblen, tykkelse etter antall
    if (drawMap) R.B.forEach(b => Object.keys(b.src).forEach(k => { if (nOn(k)) vl.push({ id: k + '>B:' + b.k, a: k, b: 'B:' + b.k, acts: -1, kind: 'bu', n: b.src[k] }); }));

    // ---------- lenkegeometri, mål og merkelapp ----------
    const PK = 'var(--accent)', EK = 'var(--ok)', RK = 'var(--text2)';
    const bendOf = { ps: 0.12, se: 0.16, rs: -0.1, rp: -0.08, pt: 0.06, st: 0.06, b: 0.1, bu: 0.08 };
    const tgtOf = l => { if (l.kind === 'bu') return l.b; if (l.a === selK) return l.b; if (l.b === selK) return l.a; const la = lvl(l.a), lb = lvl(l.b); if (la !== lb) return la > lb ? l.a : l.b; return l.a[0] === 's' ? l.a : l.b; };
    const kindWord = k => ({ p: 'pakken', r: 'rollen', e: 'leverandøren', t: 'området', s: 'tjenesten', B: 'temaet' })[k[0]];
    const lk = [];
    vl.forEach(l => { const A = this.pos(l.a), B = this.pos(l.b); if (!A || !B) return;
      const bend = bendOf[l.kind] || 0.1, d = this.cubic(A[0], A[1], B[0], B[1], bend);
      const dx = B[0] - A[0], dy = B[1] - A[1], LL = Math.sqrt(dx * dx + dy * dy) || 1, nx = -dy / LL, ny = dx / LL, k = bend * LL;
      const mx = (A[0] + 3 * (A[0] + dx * 0.3 + nx * k) + 3 * (A[0] + dx * 0.7 + nx * k * 0.55) + B[0]) / 8, my = (A[1] + 3 * (A[1] + dy * 0.3 + ny * k) + 3 * (A[1] + dy * 0.7 + ny * k * 0.55) + B[1]) / 8;
      const tg = tgtOf(l), an = tg === l.a ? l.b : l.a, T = this.pos(tg);
      lk.push({ id: l.id, a: l.a, b: l.b, k: tg, an: an, kind: l.kind, acts: l.acts, actTxt: l.acts >= 0 ? this.acts(l.acts) : '', n: l.n || 0, d: d, mx: mx, my: my, ex: T[0], ey: T[1], len: LL,
        root: an === selK || (lvl(an) <= 1 && lvl(tg) <= 1) }); });
    const lkLabel = l => l.kind === 'bu' ? 'Tema (samlet): ' + this.label(l.k) + ' · ' + this.tj(l.n) + ' fra ' + this.label(l.an) : this.kind(l.k) + ': ' + this.label(l.k) + (l.actTxt ? ' · ' + l.actTxt : '') + (l.kind === 'b' ? ' (' + this.tj(l.n) + ')' : '');
    const colOf = l => l.kind === 'se' || ((l.kind === 'b' || l.kind === 'bu') && (l.b[0] === 'e' || l.a[0] === 'e')) ? EK : (l.kind === 'rs' || l.kind === 'rp' || l.a[0] === 'r' ? RK : PK);

    // tegnes i klasser etter farge og tykkelse
    const cls = {};
    const addC = (key, d, stroke, w, op, dash) => { const c = cls[key] || (cls[key] = { d: '', stroke: stroke, w: w, op: op, dash: dash || 'none' }); c.d += d; };
    const big = R.svc.length > 120;
    lk.forEach(l => { const n = l.acts >= 0 ? D.acts[l.acts][1] : 1, w = [1, 1.7, 2.5, 3.4][Math.max(1, Math.min(n, 4)) - 1], col = colOf(l);
      const op = l.root ? (big ? 0.5 : 0.75) : (big ? 0.3 : 0.5);
      const dash = (l.kind === 'rs' || l.kind === 'rp') ? '5 3' : ((l.kind === 'pt' || l.kind === 'st') ? '2 3' : 'none');
      const ww = l.kind === 'bu' ? Math.min(1 + Math.sqrt(l.n) * 0.45, 7) : l.kind === 'b' ? Math.min(1 + Math.sqrt(l.n) * 0.5, 4) : (l.kind === 'se' ? (st === 's' ? 2.2 : 1) : (l.kind === 'pt' || l.kind === 'st' ? 1.2 : w));
      addC(col + ww + op + dash, l.d, col, ww, op, dash); });
    const edges = Object.keys(cls).map(k => cls[k]);
    if (lead) edges.push({ d: lead, stroke: 'var(--muted)', w: 1, op: 0.9, dash: '2 2' });
    const E = (d, stroke, w, op, dash) => { if (d) edges.push({ d: d, stroke: stroke, w: w, op: op, dash: dash || 'none' }); };
    // knytningen pekeren (eller fokus) står på
    const hvA = hv.slice(0, 2) === 'A:', hvL = hv ? (lk.find(l => l.id === (hvA ? hv.slice(2) : hv)) || lk.find(l => l.k === hv && (l.an === selK || l.root)) || null) : null;
    const hvSet = hv && hv.indexOf('>') < 0 && hv[0] !== 'S' ? lk.filter(l => l.k === hv) : (hvL ? [hvL] : []);
    hvSet.slice(0, 60).forEach(l => { E(l.d, 'var(--surface)', 8, 1); E(l.d, colOf(l) === PK ? 'var(--accentInk)' : colOf(l), 4, 1); });

    // ---------- tjenesteprikker og perler ----------
    let dS = '', dRing = '', dPerl = '', dPerlH = '';
    if (drawMap) R.svc.forEach(si => { if (svcOn(si)) dS += 'M' + this.X[si] + ' ' + this.Y[si] + 'h0'; });
    let dEnk = ''; if (drawMap && V.i) R.svc.forEach(si => { if (svcOn(si) && this.EI[si]) dEnk += 'M' + this.X[si] + ' ' + this.Y[si] + 'h0'; });
    if (drawMap && (st === 's' || st === 'a')) dRing = 'M' + this.X[si0] + ' ' + this.Y[si0] + 'h0';
    let dHv = ''; if (drawMap && hv[0] === 'S' && R.sv.has(Number(hv.slice(2)))) { const si = Number(hv.slice(2)); dHv = 'M' + this.X[si] + ' ' + this.Y[si] + 'h0'; }
    const perls = [];
    if (V.t) lk.forEach(l => { if (l.acts < 0 || !this.cA[l.acts].length || l.k === l.an) return; const seg = 'M' + f1(l.mx) + ' ' + f1(l.my) + 'h0'; if (st === 'a' || hvSet.indexOf(l) >= 0) dPerlH += seg; else dPerl += seg; perls.push(l); });
    const dots = [
      { d: dEnk, stroke: 'var(--kobber)', w: 14 }, { d: dEnk, stroke: 'var(--surface)', w: 10 },   // ring rundt enkelttilganger: kobber som i figuren på forsiden
      { d: dS, stroke: 'var(--ink)', w: st === 's' ? 6.5 : 7 },
      { d: dPerl, stroke: 'var(--surface)', w: 8.5 }, { d: dPerl, stroke: 'var(--accent)', w: 5 },
      { d: dPerlH, stroke: 'var(--surface)', w: 11 }, { d: dPerlH, stroke: 'var(--accentInk)', w: 7.5 },
      { d: dRing, stroke: 'var(--surface)', w: 22 }, { d: dRing, stroke: 'var(--accent)', w: 16 }, { d: dRing, stroke: 'var(--surface)', w: 6 },
      { d: dHv, stroke: 'var(--accent)', w: 15 }, { d: dHv, stroke: 'var(--surface)', w: 10 }, { d: dHv, stroke: 'var(--ink)', w: 6 }
    ].filter(x => x.d);

    // ---------- treffsoner for lenkene (innenfor utsnittet, høyst 500; korteste øverst) ----------
    const lkIn = lk.filter(l => inView(l.ex, l.ey, 0) || inView(l.mx, l.my, 0)).sort((p, q) => (q.an === selK) - (p.an === selK) || q.len - p.len).slice(0, 500).sort((p, q) => q.len - p.len);
    const goL = l => { if (l.kind === 'bu') self.fold(Number(l.k.slice(2))); else self.pick(l.k); };
    const hoverAt = (e, id) => { let hx = -1, hy = -1; try { const sv = e.currentTarget.ownerSVGElement, rc = sv.getBoundingClientRect(); const v = self.view(); hx = v.vx + (e.clientX - rc.left) / rc.width * v.vw; hy = v.vy + (e.clientY - rc.top) / rc.height * v.vh; if (!isFinite(hx) || !isFinite(hy)) { hx = -1; hy = -1; } } catch (er) { hx = -1; hy = -1; } if (self.state.hv !== id || self.state.hx !== hx) self.setState({ hv: id, hx: hx, hy: hy }); };
    const links = lkIn.map(l => ({ k: l.k, id: l.id, d: l.d, label: lkLabel(l) + (l.kind === 'bu' ? '. Fold ut temaet' : '. Gå til ' + kindWord(l.k)),
      pick: () => goL(l), key: (e) => { if (e && (e.key === 'Enter' || e.key === ' ')) { if (e.preventDefault) e.preventDefault(); goL(l); } },
      enter: (e) => hoverAt(e, l.id),
      leave: () => { if (self.state.hv === l.id) self.setState({ hv: '', hx: -1, hy: -1 }); },
      focus: () => { if (self.state.hv !== l.id) self.setState({ hv: l.id, hx: -1, hy: -1 }); },
      blur: () => { if (self.state.hv === l.id) self.setState({ hv: '', hx: -1, hy: -1 }); } }));

    // ---------- perler som knapper: en tilgang er én handling på én tjeneste; klikk velger den mest spesifikke handlingen på lenken ----------
    const pIn = perls.filter(l => inView(l.mx, l.my, 0));
    const perlBtns = pIn.length <= 300 ? pIn.map(l => { const sk = l.a[0] === 's' ? l.a : l.b, si = Number(sk.slice(2)), pk = l.a[0] === 's' ? l.b : l.a, id = 'A:' + l.id, j = this.one(si, l.acts), a = 'a:' + si + '.' + j;
      return { k: id, label: 'Tilgang: ' + this.AN[j] + ' på ' + D.s.n[si] + ', fra ' + this.kind(pk).toLowerCase() + ' ' + this.label(pk) + (this.cA[l.acts].length > 1 ? ' (lenken gir ' + l.actTxt + ')' : '') + '. Velg tilgangen og se alle som gir den', pick: () => self.pick(a),
        enter: () => { if (self.state.hv !== id) self.setState({ hv: id, hx: -1, hy: -1 }); }, leave: () => { if (self.state.hv === id) self.setState({ hv: '' }); },
        style: 'position: absolute; ' + pc(l.mx, l.my) + '; width: 18px; height: 18px; margin: -9px 0 0 -9px; padding: 0; border: 0; border-radius: 50%; background: none; cursor: pointer; z-index: 4' }; }) : [];

    // ---------- merkelapp (lenke eller tjeneste under pekeren) ----------
    let tip = null;
    const tipBox = (tx, ty, border, extra) => { const fx = (tx - VW.vx) / VW.vw, fy = (ty - VW.vy) / VW.vh;
      const tX = fx > 0.5 ? 'calc(-100% - 14px)' : '16px', up = extra.up != null ? extra.up : fy > 0.55, tY = up ? 'calc(-100% - 12px)' : '16px';
      return 'position: absolute; ' + pc(Math.min(Math.max(tx, VW.vx), VW.vx + VW.vw), Math.min(Math.max(ty, VW.vy), VW.vy + VW.vh)) + '; transform: translate(' + tX + ', ' + tY + '); z-index: 20; pointer-events: none; width: max-content; max-width: min(420px, calc(50% - 28px)); padding: 7px 11px 8px; box-sizing: border-box; background: var(--surface); border: 1.5px solid ' + border + '; border-radius: 8px; box-shadow: 0 4px 14px color-mix(in srgb, var(--ink) 18%, transparent); font-size: 14px; line-height: 1.3; color: var(--ink)'; };
    if (hvL) {
      const tx = S.hx >= 0 ? S.hx : hvL.mx, ty = S.hy >= 0 ? S.hy : hvL.my;
      const fy = (ty - VW.vy) / VW.vh, sk = hvL.k[0] === 's' ? hvL.k : hvL.an, j1 = hvA ? this.one(Number(sk.slice(2)), hvL.acts) : -1;
      const hint = hvA ? 'Klikk perlen for å velge «' + this.AN[j1] + '» og se alle pakker og roller som gir samme tilgang' : (S.hx >= 0 ? 'Klikk på lenken' : 'Klikk eller trykk Enter') + (hvL.kind === 'bu' ? ' for å folde ut temaet' : ' for å gå til ' + kindWord(hvL.k)) + (hvL.an !== selK ? '. Knytning til ' + this.kind(hvL.an).toLowerCase() + ' ' + this.label(hvL.an) : '');
      tip = { text: hvA ? 'Tilgang: ' + this.AN[j1] : (hvL.kind === 'bu' ? lkLabel(hvL) : this.kind(hvL.k) + ': ' + this.label(hvL.k)), acts: hvA ? 'på ' + this.label(sk) + (this.cA[hvL.acts].length > 1 ? ' · lenken gir ' + hvL.actTxt : '') : hvL.actTxt, hasActs: hvA || !!hvL.actTxt, hint: hint, ext: [], hasExt: false,
        style: tipBox(tx, ty, colOf(hvL) === EK ? 'var(--ok)' : (colOf(hvL) === RK ? 'var(--text2)' : 'var(--accent)'), { up: S.hx >= 0 ? null : (fy > 0.85 || (fy >= 0.15 && hvL.ey < hvL.my)) }) };
    } else if (hv && hv[0] === 'S' && drawMap) {
      const si = Number(hv.slice(2)), ex = this.ext(si), e = D.s.e[si];
      tip = { text: 'Tjeneste: ' + D.s.n[si], acts: '', hasActs: false, hint: (e >= 0 ? D.e[e][0] + ' · ' : '') + D.th[D.s.t[si]][0] + (V.i && this.EI[si] ? ' · kan delegeres enkeltvis' : '') + '. Klikk for å velge tjenesten',
        ext: ex.map(x => ({ text: x.text + ' ↗ · ' + x.host })), hasExt: ex.length > 0, style: tipBox(this.X[si], this.Y[si], 'var(--ink)', {}) };
    }

    // ---------- noder (knapper) ----------
    const nodes = [];
    const isRel = k => hvSet.some(l => l.k === k);
    const hov = k => ({ enter: () => { if (self.state.hv !== k) self.setState({ hv: k, hx: -1, hy: -1 }); }, leave: () => { if (self.state.hv === k) self.setState({ hv: '' }); } });
    Object.keys(ND).forEach(k => { if (hid[k]) return; const d = ND[k], t = d.t, i = d.i, isSel = k === selK, root = lvl(k) <= 1, z = isSel ? 9 : (isRel(k) ? 8 : (root ? 6 : 5)), sz = d.sz, P = d.P;
      const base = (hit, zz) => 'position: absolute; ' + pc(P[0], P[1]) + '; width: ' + hit + 'px; height: ' + hit + 'px; margin: ' + (-hit / 2) + 'px 0 0 ' + (-hit / 2) + 'px; padding: 0; border: 0; background: none; cursor: pointer; display: flex; align-items: center; justify-content: center; z-index: ' + zz;
      const o = Object.assign({ k: k, pick: () => self.pick(k), pressed: isSel }, hov(k));
      if (t === 'p') nodes.push(Object.assign(o, { label: 'Tilgangspakke: ' + this.pn[i] + ', ' + this.tj(d.n), style: base(Math.max(sz + 8, 24), z),
        shape: 'display: block; width: ' + sz + 'px; height: ' + sz + 'px; transform: rotate(45deg); box-sizing: border-box; background: ' + (isSel ? 'var(--accent)' : (root ? 'var(--ab2)' : 'var(--accentSoft)')) + '; border: 1.5px solid ' + (isSel ? 'var(--accentInk)' : 'var(--accent)') + '; box-shadow: 0 0 0 2px var(--surface)', inner: 'display: none' }));
      if (t === 'r') nodes.push(Object.assign(o, { label: 'Rolle: ' + this.rn[i] + ', ' + this.tj(d.n) + (d.np ? ', ' + d.np + (d.np === 1 ? ' tilgangspakke' : ' tilgangspakker') : ''), style: base(Math.max(sz + 6, 24), z),
        shape: 'display: flex; align-items: center; justify-content: center; width: ' + sz + 'px; height: ' + Math.round(sz * 0.88) + 'px; background: ' + (isSel ? 'var(--ink)' : 'var(--text2)') + '; clip-path: polygon(25% 3%, 75% 3%, 100% 50%, 75% 97%, 25% 97%, 0% 50%)',
        inner: 'display: block; width: ' + (sz - 5) + 'px; height: ' + Math.round(sz * 0.88 - 4.4) + 'px; background: ' + (isSel ? 'var(--text2)' : (root ? 'var(--l6)' : 'var(--surface)')) + '; clip-path: polygon(25% 3%, 75% 3%, 100% 50%, 75% 97%, 25% 97%, 0% 50%)' }));
      if (t === 'e') nodes.push(Object.assign(o, { label: 'Leverandør: ' + D.e[i][0] + ', ' + this.tj(d.n), style: base(Math.max(sz, 24), z - 2),
        shape: 'display: block; width: ' + sz + 'px; height: ' + sz + 'px; border-radius: 50%; box-sizing: border-box; background: ' + (isSel ? 'var(--ok)' : (root ? 'var(--okB)' : 'var(--okSoft)')) + '; border: 2px solid var(--ok); box-shadow: 0 0 0 3px var(--surface), 0 0 0 4.5px ' + (isSel ? 'var(--okInk)' : 'var(--okB)') + '; opacity: 0.92', inner: 'display: none' })); });
    Object.keys(TC).forEach(k => { const c = TC[k], i = c.i, isSel = k === selK;
      nodes.push(Object.assign({ k: k, label: 'Fullmaktsområde: ' + D.th[i][0] + ', ' + this.tj(this.areaN(i)), pick: () => self.pick(k), pressed: isSel,
        style: 'position: absolute; ' + pp(c.x, c.y) + '; transform: translate(-50%, -50%); width: ' + c.w + 'px; min-height: 28px; padding: 2px 10px; box-sizing: border-box; border: 0; border-radius: 14px; background: none; color: ' + (isSel ? 'var(--ink)' : 'var(--text2)') + '; font: inherit; font-size: 12px; font-weight: ' + (isSel ? 700 : 600) + '; letter-spacing: 0.06em; text-transform: uppercase; text-shadow: 0 0 3px var(--surface), 0 0 3px var(--surface), 0 0 6px var(--surface); white-space: nowrap; cursor: pointer; z-index: ' + (isSel ? 9 : (isRel(k) ? 8 : 6)),
        shape: 'display: none', inner: 'display: none', text: D.th[i][0] }, hov(k))); });
    Object.keys(BP).forEach(k => { const c = BP[k], b = c.b, r = c.r, s0 = Object.keys(b.src)[0][0], col = s0 === 'e' ? 'var(--ok)' : (s0 === 'r' ? 'var(--text2)' : 'var(--accent)'), hot = isRel(k);
      nodes.push(Object.assign({ k: k, label: 'Tema ' + this.label(k) + ': ' + this.tj(b.n) + ' samlet i en boble. Fold ut', pick: () => self.fold(b.k), pressed: false,
        style: 'position: absolute; ' + pp(c.x, c.y) + '; width: ' + 2 * r + 'px; height: ' + 2 * r + 'px; margin: ' + (-r) + 'px 0 0 ' + (-r) + 'px; padding: 0; box-sizing: border-box; border: ' + (hot ? 3 : 2) + 'px solid ' + col + '; border-radius: 50%; background: var(--surface); box-shadow: 0 0 0 3px var(--surface); font: inherit; font-size: ' + (r >= 20 ? 15 : 12.5) + 'px; font-weight: 700; color: var(--ink); cursor: pointer; display: flex; align-items: center; justify-content: center; z-index: ' + (hot ? 8 : 6),
        shape: 'display: none', inner: 'display: none', text: this.fmt(b.n) }, hov(k))); });
    Object.keys(FC).forEach(k => { const c = FC[k], f = c.f;
      nodes.push({ k: k, label: 'Fold sammen temaet ' + this.label('B:' + f.k) + ' (' + this.tj(f.n) + ')', pick: () => self.fold(f.k), pressed: true, enter: nop, leave: nop,
        style: 'position: absolute; ' + pp(c.x, c.y) + '; transform: translate(-50%, -50%); display: inline-flex; align-items: center; gap: 6px; width: ' + c.w + 'px; min-height: 28px; padding: 1px 10px; box-sizing: border-box; border: 1.5px dashed var(--accent); border-radius: 14px; background: var(--surface); font: inherit; font-size: 12.5px; font-weight: 600; color: var(--accentInk); white-space: nowrap; cursor: pointer; z-index: 9',
        shape: 'display: none', inner: 'display: none', text: c.text, ikon: 'mindre', title: 'Fold sammen ' + this.label('B:' + f.k) }); });
    nodes.forEach(n => { n.hasText = !!n.text; if (!n.text) n.text = ''; });

    // ---------- tjenesteknapper (når få nok er synlige) ----------
    const cand = drawMap ? R.svc.filter(si => svcOn(si) && inView(this.X[si], this.Y[si], 0)) : [];
    const svcBtns = cand.length <= 360 ? cand.map(si => { const hk = 'S:' + si, ex = this.ext(si);
      return { k: 'S:' + si, label: 'Tjeneste: ' + this.SF[si] + (V.i && this.EI[si] ? ', kan delegeres enkeltvis' : '') + (ex.length ? ' (har ' + ex.map(x => x.text.toLowerCase()).join(' og ') + ')' : ''), pick: () => self.pick('s:' + si),
        enter: () => { if (self.state.hv !== hk) self.setState({ hv: hk, hx: -1, hy: -1 }); }, leave: () => { if (self.state.hv === hk) self.setState({ hv: '' }); },
        style: 'position: absolute; ' + pc(this.X[si], this.Y[si]) + '; width: 18px; height: 18px; margin: -9px 0 0 -9px; padding: 0; border: 0; border-radius: 50%; background: none; cursor: pointer; z-index: 2' }; }) : [];

    // ---------- Velg klynge: en forenklet graf i kartflaten (over kartet): området, gruppene (pakke, leverandør eller ressurstype) og tjenestene ----------
    let klG = null, klInner = 'display: none', klSum = '', uiBtns = [];
    const KW = (drOpen ? MW - 384 - 12 : MW - 24) - 26;
    this.klW = KW;
    if (klOpen) { const F = this.graf(si0, S.ui, R.all, KW), px2 = v => Math.round(v) + 'px';
      const box = b => 'left: ' + px2(b.x) + '; top: ' + px2(b.y) + '; width: ' + px2(b.w) + '; height: ' + px2(b.h);
      // det som er pekt på eller markert: en gruppe (G:j) eller en tjeneste (S:si); resten tones ned
      const gA = hv.slice(0, 2) === 'G:' ? Number(hv.slice(2)) : (!hv && S.kg !== '' ? Number(S.kg) : -1), sA = hv.slice(0, 2) === 'S:' ? Number(hv.slice(2)) : -1;
      const sOf = {}; F.ss.forEach(s => { sOf[s.si] = s; });
      const act = gA >= 0 || (sA >= 0 && !!sOf[sA]);
      const gOn = j => gA === j || (sA >= 0 && !!sOf[sA] && sOf[sA].gj.indexOf(j) >= 0), sOn = s => sA === s.si || (gA >= 0 && s.gj.indexOf(gA) >= 0);
      const hovK = k => ({ enter: () => { if (self.state.hv !== k) self.setState({ hv: k, hx: -1, hy: -1 }); }, leave: () => { if (self.state.hv === k) self.setState({ hv: '' }); } });
      const KN = { p: 'Tilgangspakke', e: 'Leverandør', y: 'Ressurstype', x: 'Uten pakke' }, gName = j => F.gs[j] ? F.gs[j].name : '';
      klG = {
        style: 'position: relative; height: ' + Math.ceil(F.h) + 'px; width: ' + KW + 'px',
        vb: '0 0 ' + KW + ' ' + Math.ceil(F.h), w: KW, h: Math.ceil(F.h),
        area: { style: box(F.area), lines: F.area.lines, sub: F.area.sub },
        ar: F.ar.map(a => ({ d: a.d, cls: 'kart-g-pil' + (act ? (gOn(a.j) ? ' on' : ' dim') : '') })),
        ed: F.ed.map(e => { const k = F.gs[e.j].kind, on = act && (sA >= 0 ? sA === e.si : gA === e.j);
          return { d: e.d, cls: 'kart-g-pil kart-g-pil-' + k + (act ? (on ? ' on' : ' dim') : ''), m: 'url(#kart-g-' + (k === 'e' ? 'e' : k === 'p' ? 'p' : 'n') + ')' }; }),
        gs: F.gs.map(g => { const ent = !!g.sel, k = 'G:' + g.j, valgt = !ent && S.kg === String(g.j);
          return Object.assign({ key: k, lines: g.lines, n: this.tj(g.n), style: box(g), cls: 'kart-g-boks kart-g-gruppe kart-g-' + g.kind + (act ? (gOn(g.j) ? ' on' : ' dim') : ''),
            label: KN[g.kind] + ': ' + g.name + ', ' + this.tj(g.n) + (ent ? '. Velg ' + (g.kind === 'p' ? 'pakken' : 'leverandøren') : '. Marker tjenestene i grafen'),
            pressed: ent ? '' : String(valgt),
            pick: ent ? () => self.pick(g.sel) : () => self.setState({ kg: valgt ? '' : String(g.j) }) }, hovK(k)); }),
        ss: F.ss.map(s => { const k = 'S:' + s.si;
          return Object.assign({ key: k, si: s.si, lines: s.lines, style: box(s), cls: 'kart-g-boks kart-g-tjeneste' + (act ? (sOn(s) ? ' on' : ' dim') : ''),
            label: this.SF[s.si] + '. Tjeneste i ' + s.gj.map(gName).join(', ') + '. Velg tjenesten', pick: () => self.pick('s:' + s.si) }, hovK(k)); }),
        more: F.more.map(m => { const g = F.gs.find(x => x.j === m.j), hva = m.kind === 'p' ? 'pakken' : 'leverandøren';
          return { key: 'M:' + m.j, text: m.text, style: box(m), cls: 'kart-g-boks kart-g-flere' + (act ? (gOn(m.j) ? ' on' : ' dim') : ''), pick: m.sel ? () => self.pick(m.sel) : null,
            label: m.text + ' i ' + (g ? g.name : 'gruppen') + ' (' + this.tj(m.n) + ')' + (m.sel ? '. Velg ' + hva + ' for å se alle' : '. Åpne hele lista') }; })
      };
      klInner = klG.style;
      const ord = { p: 'pakker', e: 'leverandører', y: 'ressurstyper' }[S.ui] || 'grupper';
      klSum = (S.ui === 'p' ? F.area.sub : this.tj(F.n) + ' i ' + F.ng + ' ' + ord + ' (fra dataene)') + '. En tjeneste i flere ' + (S.ui === 'p' ? 'pakker' : ord) + ' står én gang, med en pil fra hver.'
        + (F.rest ? ' Grafen viser ' + F.ss.length + ' av ' + this.fmt(F.n) + '; «+ N flere» viser resten.' : ''); }
    if (klOn) uiBtns = [['p', 'Pakke (Altinn)'], ['e', 'Leverandør'], ['y', 'Ressurstype']].map(u => ({ text: u[1], on: S.ui === u[0], pick: () => self.setState({ ui: u[0], kg: '', hv: '' }),
      style: 'min-height: 36px; padding: 0 12px; border: 1px solid var(--accentInk); border-radius: 6px; background: ' + (S.ui === u[0] ? 'var(--accentInk)' : 'var(--surface)') + '; font: inherit; font-size: 14px; font-weight: 600; color: ' + (S.ui === u[0] ? 'var(--surface)' : 'var(--accentInk)') + '; cursor: pointer' }));

    // handlinger som merker ved perlene (Vis: Handlinger)
    const actLabs = [];
    if (V.h) lk.forEach(l => { if (actLabs.length >= 30 || l.acts < 0 || !this.cA[l.acts].length || l.k === l.an) return; if (!inView(l.mx, l.my, 0)) return;
      const text = D.acts[l.acts][0], x = px(l.mx), y = py(l.my) + (V.t ? 13 : 0), w = text.length * 11 * 0.62 + 14, b = { x0: x - w / 2, y0: y - 8, x1: x + w / 2, y1: y + 8, t: text, kind: 'h' };
      if (!free(b)) return; take(b);
      actLabs.push({ text: text, style: 'position: absolute; ' + pp(b.x0, b.y0) + '; width: ' + Math.round(w) + 'px; box-sizing: border-box; overflow: hidden; text-align: center; white-space: nowrap; pointer-events: none; font-family: IBM Plex Mono, monospace; font-size: 11px; line-height: 14px; padding: 0 4px; border-radius: 8px; background: var(--accentSoft); color: var(--accentInk); border: 1px solid var(--ab2); z-index: 6' }); });
    // ---------- kontroller ----------
    const small = 'display: inline-flex; align-items: center; justify-content: center; min-width: 40px; height: 40px; padding: 0 10px; border: 0; background: var(--surface); font: inherit; font-size: 15px; color: var(--ink); cursor: pointer';
    const pan = (dx, dy) => () => { const v = self.view(); self.setState({ cx: v.cx + dx * v.vw * 0.3, cy: v.cy + dy * v.vh * 0.3 }); };
    const zoomTo = (nz, x, y) => { const v = self.view(); self.setState({ z: Math.max(0, Math.min(3, nz)), cx: x == null ? v.cx : x, cy: y == null ? v.cy : y }); };
    let fit = null;
    if (sel) { const xs = [], ys = [];
      R.svc.forEach(si => { if (svcOn(si)) { xs.push(this.X[si]); ys.push(this.Y[si]); } });
      nk.concat(R.B.map(b => 'B:' + b.k)).forEach(k => { const P = this.pos(k); if (P) { xs.push(P[0]); ys.push(P[1]); } });
      if (xs.length) { const x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
        const fw = S.dr ? DX / MW : 1; let z = 0; [1, 1.6, 2.5, 4].forEach((Z, k) => { if ((x1 - x0 + 80) <= D.W / Z * fw && (y1 - y0 + 80) <= VW.HF / Z) z = k; });
        fit = { z: z, x: (x0 + x1) / 2 + (S.dr ? 0.14 * D.W / [1, 1.6, 2.5, 4][z] : 0), y: (y0 + y1) / 2, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 }; } }
    // «Zoom inn» går mot det valgte (midten av det som er tegnet), ellers mot midten av utsnittet
    const zoomIn = () => { const nz = Math.min(3, S.z + 1); if (fit) zoomTo(nz, fit.cx + (S.dr ? 0.14 * D.W / [1, 1.6, 2.5, 4][nz] : 0), fit.cy); else zoomTo(nz); };
    const visBtns = this.VK.map(k => { const on = !!V[k];
      return { text: this.VL[k], on: on, pick: () => { const nv = Object.assign({}, self.state.V); nv[k] = !nv[k]; self.setState({ V: nv, hv: '' }); },
        style: 'display: inline-flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 10px 0 6px; border: 0; border-radius: 20px; background: none; font: inherit; font-size: 15px; color: ' + (on ? 'var(--ink)' : 'var(--muted)') + '; cursor: pointer',
        track: 'position: relative; display: inline-block; width: 34px; height: 20px; border-radius: 10px; box-sizing: border-box; flex: none; background: ' + (on ? 'var(--accent)' : 'var(--surface)') + '; border: 1.5px solid ' + (on ? 'var(--accent)' : 'var(--i2)'),
        knob: 'position: absolute; top: 2.5px; left: ' + (on ? 16.5 : 2.5) + 'px; width: 12px; height: 12px; border-radius: 50%; background: ' + (on ? 'var(--surface)' : 'var(--i2)') }; });

    // ---------- søk: treff gruppert per type ----------
    const q = S.q.trim();
    const H = this.search(q);
    const sw = { p: 'display: inline-block; flex: none; width: 9px; height: 9px; margin: 0 3px; transform: rotate(45deg); background: var(--ab2); border: 1.5px solid var(--accentInk)',
      s: 'display: inline-block; flex: none; width: 8px; height: 8px; margin: 0 4px; border-radius: 50%; background: var(--ink)',
      e: 'display: inline-block; flex: none; width: 12px; height: 12px; margin: 0 2px; border-radius: 50%; box-sizing: border-box; background: var(--okSoft); border: 2px solid var(--ok)',
      r: 'display: inline-block; flex: none; width: 13px; height: 11px; margin: 0 2px; background: var(--text2); clip-path: polygon(25% 3%, 75% 3%, 100% 50%, 75% 97%, 25% 97%, 0% 50%)',
      t: 'display: inline-block; flex: none; width: 14px; height: 9px; margin: 0 1px; border-radius: 4px; box-sizing: border-box; border: 1.5px dashed var(--text2)' };
    const hitItem = (t, i) => { const k = t + ':' + i, ex = t === 's' ? this.ext(i) : [];
      let sub = '';
      if (t === 'p') sub = this.tj(D.p[i][4].length);
      if (t === 's') sub = D.s.e[i] >= 0 ? D.e[D.s.e[i]][0] : '';
      if (t === 'e') sub = this.tj(this.eS[i].length);
      if (t === 'r') sub = this.tj(this.rS[i].length);
      if (t === 't') sub = this.tj(this.areaN(i));
      return { text: t === 'p' ? this.pn[i] : (t === 'r' ? this.rn[i] : (t === 'e' ? D.e[i][0] : (t === 't' ? D.th[i][0] : D.s.n[i]))), sub: sub, sw: sw[t], pick: () => self.pick(k), k: k,
        ext: this.extT(ex), hasExt: ex.length > 0 }; };
    const hitGroups = [['p', 'Tilgangspakker'], ['s', 'Tjenester'], ['e', 'Leverandører'], ['r', 'Roller'], ['t', 'Fullmaktsområder']].map(g => { const l = H[g[0]];
      return { label: g[1] + ' (' + this.fmt(l.length) + ')', n: l.length, items: l.slice(0, 6).map(i => hitItem(g[0], i)), more: l.length > 6 ? '+ ' + (l.length - 6) + ' til' : '', hasMore: l.length > 6 }; }).filter(g => g.n);
    const hitEmpty = [['p', 'Tilgangspakker'], ['s', 'Tjenester'], ['e', 'Leverandører'], ['r', 'Roller'], ['t', 'Områder']].filter(g => !H[g[0]].length).map(g => g[1] + ' (0)').join(' · ');
    const nHits = H.p.length + H.s.length + H.e.length + H.r.length + H.t.length;
    const showAll = () => self.go({ sel: 'q:' + q.toLowerCase() });

    // ---------- start: pakker gruppert etter fullmaktsområde, og «Velg klynge» ----------
    const areaOk = D.th.map((t, k) => t[3] >= 0 && this.aPf[k].some(pi => D.p[pi][4].length > 0));
    const startGroups = D.gr.map((g, gi) => ({ label: g, areas: D.th.map((t, k) => k).filter(k => D.th[k][3] === gi && areaOk[k]).sort((a, b) => D.th[a][0].localeCompare(D.th[b][0], 'nb')).map(k => {
      const open = S.ao.indexOf(k) >= 0, ps = this.aPf[k].filter(pi => D.p[pi][4].length > 0);
      return { text: D.th[k][0], n: ps.length, open: open, exp: open ? 'true' : 'false',
        toggle: () => { const a = self.state.ao.slice(), j = a.indexOf(k); if (j >= 0) a.splice(j, 1); else a.push(k); self.setState({ ao: a }); },
        chev: 'display: inline-block; flex: none; width: 7px; height: 7px; border-right: 1.6px solid var(--text2); border-bottom: 1.6px solid var(--text2); transform: rotate(' + (open ? 45 : -45) + 'deg); margin: 0 4px ' + (open ? 3 : 0) + 'px 2px',
        pk: open ? ps.map(pi => ({ k: 'p:' + pi, text: this.pn[pi], n: D.p[pi][4].length, pick: () => self.pick('p:' + pi), cur: sel === 'p:' + pi,
          style: 'display: flex; align-items: center; gap: 9px; width: 100%; min-height: 36px; padding: 4px 8px 4px 26px; box-sizing: border-box; border: 0; border-radius: 6px; background: ' + (sel === 'p:' + pi ? 'var(--accentSoft)' : 'none') + '; font: inherit; font-size: 15px; color: var(--ink); text-align: left; cursor: pointer' })) : [] }; }) })).filter(g => g.areas.length);
    const klGroups = startGroups.map(g => ({ label: g.label, opts: g.areas.map(a => { const k = D.th.findIndex(t => t[0] === a.text); return { v: 't:' + k, text: a.text + ' (' + this.areaN(k) + ')' }; }) }));

    // ---------- detaljskuff ----------
    const row = (text, sub, k, n, aria) => ({ text: text, sub: sub || '', n: n == null ? '' : self.fmt(n), pick: () => self.pick(k), cur: k === sel, k: k, aria: aria || (text + (sub ? ', ' + sub : '')) });
    const lkBy = {}; lk.forEach(l => { if (l.an === selK && !lkBy[l.k]) lkBy[l.k] = l; });
    const allSel = R.L.filter(l => l.a === selK || l.b === selK);   // alle knytninger fra det valgte, også typer som er skjult i kartet
    const selL = {}; allSel.forEach(l => { const o = l.a === selK ? l.b : l.a; if (!selL[o]) selL[o] = l; });
    const lkK = new Set(lk.map(l => l.k)), inL = new Set(links.map(l => l.k));
    const relLabel = (k, acts) => this.kind(k) + ': ' + this.label(k) + (acts >= 0 ? ' · ' + this.acts(acts) : '');
    const lkRow = (text, sub, k, n) => { const l = lkBy[k]; const a = selL[k]; return row(text, sub, k, n, l ? lkLabel(l) : (a ? relLabel(k, a.acts) : null)); };
    const groups = [];
    const byCount = (obj) => Object.keys(obj).map(Number).sort((a, b) => obj[b] - obj[a]);
    const eName = e => e >= 0 ? D.e[e][0] : 'Ukjent leverandør';
    const thName = k => D.th[k][0];
    let title = '', kind = '', facts = [], note = '';
    const svcRow = (si, sub) => lkRow(D.s.n[si], sub, 's:' + si);
    if (sel) {
      title = this.label(sel); kind = this.kind(sel);
      const mem = 'per'.indexOf(st) >= 0 ? this.members(sel) : [];
      if (st === 'p') { const p = D.p[si0], sl = R.all;
        const nT = mem.reduce((a, m) => a + D.acts[m[1]][1], 0);
        facts = [{ k: 'Fullmaktsområde', v: p[3] }, { k: 'Tjenester', v: this.fmt(sl.length) }, { k: 'Tilganger', v: this.fmt(nT) }, { k: 'Leverandører', v: String(Object.keys(R.E).length) }];
        groups.push({ title: 'Tjenester i pakken', n: mem.length, items: mem.map(m => svcRow(m[0], D.acts[m[1]][0] + ' · ' + eName(D.s.e[m[0]]))) });
        groups.push({ title: 'Leverandører', n: Object.keys(R.E).length, items: byCount(R.E).map(e => row(D.e[e][0], 'tjenester i pakken', 'e:' + e, R.E[e])) });
        const prs = this.pR[si0];
        if (prs.length) groups.push({ title: 'Følger automatisk av roller', n: prs.length, items: prs.map(r => lkRow(this.rn[r], D.rk[D.r[r][4]], 'r:' + r)) });
        groups.push({ title: 'Fullmaktsområde', n: 1, items: [lkRow(p[3], '', 't:' + p[6], this.areaN(p[6]))] });
        note = 'Pakkens tjenester er tegnet på sine faste plasser; perlene på lenkene er tilgangene.'; }
      if (st === 'e') { const nup = R.all.filter(si => !this.sP[si].length).length;
        facts = [{ k: 'Tjenester', v: this.fmt(R.all.length) }, { k: 'Uten pakke', v: this.fmt(nup) }, { k: 'Tilgangspakker', v: String(Object.keys(R.P).length) }, { k: 'Temaer', v: String(Object.keys(R.T).length) }];
        groups.push({ title: 'Tjenester', n: R.all.length, items: R.all.map(si => svcRow(si, thName(D.s.t[si]) + (this.sPf[si].length ? ' · ' + this.sPf[si].length + ' pakker' : (this.sP[si].length ? ' · ingen pakke med innstillingene' : ' · ingen pakke')))) });
        groups.push({ title: 'Tilgangspakker som gir tjenestene', n: Object.keys(R.P).length, items: byCount(R.P).map(p => row(this.pn[p], 'av leverandørens tjenester', 'p:' + p, R.P[p])) });
        groups.push({ title: 'Temaer', n: Object.keys(R.T).length, items: byCount(R.T).map(k => row(thName(k), '', 't:' + k, R.T[k])) });
        note = 'Leverandørens tjenester står på sine faste plasser.'; }
      if (st === 's') { const ps = this.sPf[si0], rs = this.sR[si0];
        facts = [{ k: 'Leverandør', v: eName(D.s.e[si0]) }, { k: 'Tema', v: thName(D.s.t[si0]) + ['', ' (fra tekst)', ''][D.s.src[si0]] }, { k: 'Ressurstype', v: D.ty[D.s.ty[si0]] }, { k: 'Tilgangspakker', v: String(ps.length) }, { k: 'Roller direkte', v: String(rs.length) }, { k: 'Kan delegeres enkeltvis', v: this.EI[si0] ? 'Ja' : 'Nei' }];
        const kn = allSel.filter(l => l.kind !== 'st').map(l => { const k = l.a === selK ? l.b : l.a; const r = row(relLabel(k, l.acts), typeOn(k[0]) ? '' : 'skjult i kartet (Vis: ' + this.VL[{ p: 'p', r: 'r', e: 'e' }[k[0]]] + ')', k, null, relLabel(k, l.acts)); return r; });
        groups.push({ title: 'Lenker – klikk for å gå dit', n: kn.length, items: kn });
        groups.push({ title: 'Fullmaktsområde (tema)', n: 1, items: [row(thName(D.s.t[si0]), '', 't:' + D.s.t[si0], this.areaN(D.s.t[si0]))] });
        note = (kn.length ? 'Hold pekeren over en lenke i kartet for å se hva den er, og klikk for å gå dit.' : 'Tjenesten har ingen knytninger.'); }
      if (st === 'r') { const r = D.r[si0], rp = this.rPf[si0].filter(pi => D.p[pi][4].length > 0);
        facts = [{ k: 'Kilde', v: D.rk[r[4]] }, { k: 'Tjenester direkte', v: this.fmt(mem.length) }, { k: 'Tilgangspakker', v: String(rp.length) }, { k: 'Leverandører', v: String(Object.keys(R.E).length) }];
        groups.push({ title: 'Tjenester som følger direkte av rollen', n: mem.length, items: mem.map(m => svcRow(m[0], D.acts[m[1]][0] + ' · ' + eName(D.s.e[m[0]]))) });
        groups.push({ title: 'Tilgangspakker som følger automatisk av rollen', n: rp.length, items: rp.map(pi => lkRow(this.pn[pi], D.p[pi][3], 'p:' + pi, D.p[pi][4].length)) });
        groups.push({ title: 'Leverandører', n: Object.keys(R.E).length, items: byCount(R.E).map(e => row(D.e[e][0], 'tjenester fra rollen', 'e:' + e, R.E[e])) });
        note = 'Tjenestene følger direkte av rollen (regel uten pakke), og pakkene i listen følger automatisk av den.'; }
      if (st === 't') { const ps = this.aPf[si0].filter(pi => D.p[pi][4].length > 0);
        facts = [{ k: 'Gruppe', v: D.gr[D.th[si0][3]] || '–' }, { k: 'Tilgangspakker', v: String(ps.length) }, { k: 'Tjenester', v: this.fmt(R.all.length) }, { k: 'Leverandører', v: String(Object.keys(R.E).length) }];
        groups.push({ title: 'Tilgangspakker i området', n: ps.length, items: ps.map(pi => lkRow(this.pn[pi], '', 'p:' + pi, D.p[pi][4].length)) });
        groups.push({ title: 'Tjenester', n: R.all.length, items: R.all.map(si => row(D.s.n[si], eName(D.s.e[si]) + (this.sP[si].length ? '' : ' · uten pakke, tema fra tekst'), 's:' + si)) });
        groups.push({ title: 'Leverandører', n: Object.keys(R.E).length, items: byCount(R.E).map(e => row(D.e[e][0], '', 'e:' + e, R.E[e])) });
        note = 'Tjenestene i pakkene i fullmaktsområdet, og tjenester uten pakke som har området som tema. En tjeneste i flere pakker står én gang, med én lenke per pakke.' + (klOpen ? ' Grafen i kartflaten viser underinndelingen; «Vis på kartet» viser tjenestene på de faste plassene.' : ''); }
      if (st === 'a') { const pr = this.aProv(si0, aSel.w), nm = aSel.w.map(j => this.AN[j]).join(' · '); title = nm;
        facts = [{ k: 'Handling', v: nm }, { k: 'Tjeneste', v: D.s.n[si0] }, { k: 'Pakker', v: String(pr.p.length) }, { k: 'Roller', v: String(pr.r.length) }];
        groups.push({ title: 'Samme tilgang (' + nm + ') gis av ' + pr.p.length + (pr.p.length === 1 ? ' pakke' : ' pakker') + ' og ' + pr.r.length + (pr.r.length === 1 ? ' rolle' : ' roller'), n: pr.p.length + pr.r.length,
          items: pr.p.map(x => row(relLabel('p:' + x[0], x[1]), '', 'p:' + x[0])).concat(pr.r.map(x => row(relLabel('r:' + x[0], x[1]), typeOn('r') ? '' : 'vises i kartet selv om Roller er av', 'r:' + x[0]))) });
        // de andre handlingene på tjenesten, hver for seg (lenkene kan gi flere)
        if (aSel.w.length === 1) { const all = {}; this.sPf[si0].concat(this.sR[si0]).forEach(x => this.cA[x[1]].forEach(j => { all[j] = 1; }));
          const oth = Object.keys(all).map(Number).filter(j => j !== aSel.w[0]).sort((a, b) => a - b);
          if (oth.length) groups.push({ title: 'Andre handlinger på tjenesten', n: oth.length, items: oth.map(j => { const q = this.aProv(si0, [j]); return row('«' + this.AN[j] + '»', q.p.length + ' pakker og ' + q.r.length + ' roller', 'a:' + si0 + '.' + j); }) }); }
        if (aSel.w.length > 1) groups.push({ title: 'Én handling om gangen', n: aSel.w.length, items: aSel.w.map(j => { const q = this.aProv(si0, [j]), it = row('Bare «' + this.AN[j] + '»', q.p.length + ' pakker og ' + q.r.length + ' roller', 'a:' + si0 + '.' + j); return it; }) });
        groups.push({ title: 'Tjenesten', n: 1, items: [row(D.s.n[si0], eName(D.s.e[si0]), 's:' + si0)] });
        note = 'En tilgang er én handling på én tjeneste. Her er alle pakker og roller som gir den, tegnet med lenker og perler til tjenesten.'; }
      // store utvalg: bobler per tema; og noder som er utvidet med «+»
      // klikk på en temarad blar til temaet (bare det foldet ut); «+» ved raden folder ut i tillegg, «−» folder sammen
      if (R.B.length || R.FO.length) { const ene = R.FO.length === 1;
        const it = R.B.map(b => { const nm = this.label('B:' + b.k), r = row(nm, 'samlet – klikk for å vise temaet', 'B:' + b.k, b.n, nm + ', ' + this.tj(b.n) + ' samlet. Vis bare dette temaet foldet ut');
            r.antall = b.n; r.pick = () => self.visTema(b.k); r.plus = [{ ikon: 'mer', aria: 'Fold ut ' + nm + ' i tillegg (' + this.tj(b.n) + ')', pick: () => self.fold(b.k) }]; return r; })
          .concat(R.FO.map(f => { const nm = this.label('B:' + f.k), r = row(nm, ene ? 'vises' : 'foldet ut – klikk for å vise bare dette', 'F:' + f.k, f.n, nm + ', ' + this.tj(f.n) + ' foldet ut. ' + (ene ? 'Fold sammen' : 'Vis bare dette temaet'));
            r.antall = f.n; r.pick = () => self.visTema(f.k); r.cur = true; r.plus = [{ ikon: 'mindre', aria: 'Fold sammen ' + nm, pick: () => self.fold(f.k) }]; return r; }))
          .sort((x, y) => y.antall - x.antall || (x.text < y.text ? -1 : 1));   // fast rekkefølge (størst først), så radene står stille når man blar
        groups.unshift({ title: 'Temaer (bobler)', n: it.length, items: it });
        note = 'Over ' + this.BIG + ' tjenester fra samme kilde samles i bobler per tema; klikk et tema i listen for å vise det, eller pluss for å folde ut flere. ' + note; }
      if (S.xp.length) groups.unshift({ title: 'Utvidet med pluss', n: S.xp.length, items: S.xp.map(k => row(this.kind(k) + ': ' + this.label(k), '', k)) });
      if (st === 'q') { const h = R.N[sel].hits;
        facts = [{ k: 'Treff', v: this.fmt(h.p.length + h.s.length + h.e.length + h.r.length + h.t.length) }, { k: 'Tjenester tegnet', v: this.fmt(R.svc.length) }];
        [['p', 'Tilgangspakker'], ['s', 'Tjenester'], ['e', 'Leverandører'], ['r', 'Roller'], ['t', 'Fullmaktsområder']].forEach(g => { const l = h[g[0]]; if (l.length) groups.push({ title: 'Treff: ' + g[1], n: l.length, items: l.map(i => { const it = hitItem(g[0], i); return row(it.text, it.sub, it.k); }) }); });
        note = (h.s.length > 300 ? 'Alle ' + this.fmt(h.s.length) + ' tjenestetreff er med, samlet i bobler per tema; klikk en boble for å folde den ut. ' : 'Alle treffene er lagt i kartet. ') + 'En tjeneste som er med i flere av pakkene står én gang, med lenke fra hver pakke.' + (R.N[sel].cut ? ' ' + R.N[sel].cut + ' av treffene er så store at de bare står som noder; velg dem for å se tjenestene.' : ''); }
    }
    if (selOff) note = this.VL[st] + ' er slått av i Vis: den valgte noden og lenkene til den er skjult i kartet. ' + note;
    if (V.i && sel && st !== 's') { const ds = R.svc.filter(svcOn), ne = ds.filter(si => this.EI[si]).length;
      note += ' Enkelttilganger: ' + this.fmt(ne) + ' av ' + this.fmt(ds.length) + ' tegnede tjenester kan delegeres enkeltvis (ring rundt prikken).'; }
    if (nHid) note += ' ' + nHid + (nHid === 1 ? ' node' : ' noder') + ' uten plass til navnet står bare her i skuffen (zoom inn for å se dem i kartet).';
    groups.forEach(g => { if (g.items.length > 400) g.items = g.items.filter(it => inL.has(it.k)).concat(g.items.filter(it => !inL.has(it.k))); g.items = g.items.slice(0, 500); g.items.forEach(it => { const on = it.k === S.hv;
      it.style = 'display: flex; align-items: center; gap: 10px; flex: 1 1 auto; min-width: 0; min-height: 44px; padding: 5px 10px; box-sizing: border-box; border: 0; background: ' + (it.cur || on ? 'var(--accentSoft)' : 'none') + (on ? '; box-shadow: inset 0 0 0 2px var(--accent)' : '') + '; font: inherit; color: inherit; text-align: left; cursor: pointer'; it.hasSub = !!it.sub;
      const k = it.k, isS = k[0] === 's', ex = isS ? this.ext(Number(k.slice(2))) : [];
      it.ext = this.extT(ex); it.hasExt = ex.length > 0;
      if (!it.plus) { const pl = 'per'.indexOf(k[0]) >= 0 && k !== selK && st !== 'a' ? plusFor(k) : null; it.plus = pl ? [{ ikon: pl.ikon, aria: pl.aria, pick: pl.pick }] : []; }
      const drawn = lkK.has(k);
      it.enter = drawn ? () => { if (self.state.hv !== k) self.setState({ hv: k, hx: -1, hy: -1 }); } : nop;
      it.leave = drawn ? () => { if (self.state.hv === k) self.setState({ hv: '', hx: -1, hy: -1 }); } : nop; }); g.label = g.title + ' (' + self.fmt(g.n) + ')'; });
    const selExt = st === 's' ? this.ext(si0) : [];

    // ---------- sti ----------
    const trail = [];
    S.hist.forEach(h => { if (h.sel && (!trail.length || trail[trail.length - 1] !== h.sel)) trail.push(h.sel); });
    const crumbs = trail.filter(x => x !== sel).slice(-4).map(x => ({ text: self.kind(x) === 'Søk' ? self.label(x) : self.kind(x) + ': ' + self.label(x), pick: () => self.pick(x) }));
    // ---------- eksempler ----------
    const pers = this.PERS;
    const ex = [
      { label: 'Søk «lønn»', go: () => self.sokFra('lønn') },
      { label: 'Regnskapsfører lønn', go: () => self.pick('p:' + self.RL) },
      { label: 'Alle treff for «lønn»', go: () => self.pick('q:lønn') },
      { label: 'Klynge: Personale', go: () => self.pick('t:' + pers) },
      { label: 'Skatteetaten', go: () => self.pick('e:' + self.SKE) }
    ];

    const nDrawn = R.svc.filter(svcOn).length;
    const selText = sel ? (st === 'q' ? this.label(sel) : this.kind(sel) + ': ' + this.label(sel)) : 'Ingenting valgt';
    const shareUrl = this.shareUrl();
    return {
      vb: f1(VW.vx) + ' ' + f1(VW.vy) + ' ' + f1(VW.vw) + ' ' + f1(VW.vh),
      mapStyle: 'height: ' + (klOpen && this.smal ? Math.max(MH, 640) : MH) + 'px',   // smal skjerm: grafen trenger mer høyde enn kartet
      regOp: hasSel ? 0.8 : 1,
      MW: MW, MH: MH, selK: selK, st: st,
      perlBtns: perlBtns, plus: plus, _lb: LB,
      klOpen: klOpen, klClosed: klOn && !klOpen, klG: klG, klInner: klInner, klSum: klSum, uiBtns: uiBtns, under1: under1 ? [under1] : [], klTitle: st === 't' ? D.th[si0][0] + ' · underinndelt etter ' + ({ p: 'pakke', e: 'leverandør', y: 'ressurstype' }[S.ui] || 'pakke') : '',
      klPanel: 'position: absolute; left: 12px; right: ' + (drOpen ? 384 : 12) + 'px; top: 12px; bottom: 12px; z-index: 16; display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--l6); border-radius: 10px; box-shadow: 0 6px 22px color-mix(in srgb, var(--ink) 14%, transparent)',
      klClose: () => self.setState({ ui: '0' }), klShow: () => self.setState({ ui: 'p', lp: false }),
      dots: dots, edges: edges, nodes: nodes, nodeLabs: nodeLabs, themeLabs: themeLabs, actLabs: actLabs, svcBtns: svcBtns, extAt: extAt, perls: perls.length,
      // temaøyene kan klikkes når ingenting er valgt: én per tema med tjenester (med gjeldende «Data for»)
      oyer: !sel && drawMap ? D.reg.map((g, k) => this.valid('t:' + k)) : null,
      empty: !sel, emptyStyle: 'position: absolute; top: 38%; left: ' + (S.lp ? 344 : 0) + 'px; right: 0; display: flex; justify-content: center; pointer-events: none; z-index: 4',
      zoomHint: svcBtns.length || !nDrawn ? '' : 'Zoom inn for å klikke enkelttjenester i kartet.', hasZoomHint: !svcBtns.length && nDrawn > 0,
      visBtns: visBtns,
      links: links, hasTip: !!tip, tipStyle: tip ? tip.style : 'display: none', tipText: tip ? tip.text : '', tipActs: tip ? tip.acts : '', tipHasActs: tip ? tip.hasActs : false, tipHint: tip ? tip.hint : '', tipExt: tip ? tip.ext : [], tipHasExt: tip ? tip.hasExt : false,
      zoomIn: zoomIn, zoomOut: () => zoomTo(S.z - 1), zoomAll: () => self.setState({ z: 0, cx: D.W / 2, cy: VW.HF / 2 }),
      zoomSel: () => { if (fit) zoomTo(fit.z, fit.x, fit.y); }, zoomSelOff: !fit, zoomInOff: S.z >= 3, zoomOutOff: S.z <= 0,
      zoomTxt: 'Zoom ' + ['1', '1,6', '2,5', '4'][S.z] + '×',
      panL: pan(-1, 0), panR: pan(1, 0), panU: pan(0, -1), panD: pan(0, 1), small: small,
      back: () => self.back(), backOff: !S.hist.length,
      clear: () => self.go({ sel: '', lp: true }), clearOff: !sel,
      q: S.q, setQ: (e) => self.setState({ q: e && e.target && e.target.value != null ? e.target.value : '' }),
      qKey: (e) => { if (e && e.key === 'ArrowDown') { try { const b = e.target.parentNode.querySelector('[role="region"] button'); if (b) { if (e.preventDefault) e.preventDefault(); b.focus(); } } catch (er) {} } if (e && e.key === 'Escape') self.setState({ q: '' }); if (e && e.key === 'Enter' && self.state.q.trim().length >= 2) { if (e.preventDefault) e.preventDefault(); self.go({ sel: 'q:' + self.state.q.trim().toLowerCase() }); } },
      hitKey: (e) => { if (!e || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return; try { const rg = e.target.closest('[role="region"]'), bs = [].slice.call(rg.querySelectorAll('button')), n = bs.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1); if (e.preventDefault) e.preventDefault(); if (n < 0) rg.parentNode.querySelector('input').focus(); else if (bs[n]) bs[n].focus(); } catch (er) {} },
      hitGroups: hitGroups, hitEmpty: hitEmpty, hasHitEmpty: !!hitEmpty, hasResults: nHits > 0, noResults: q.length >= 2 && !nHits, showAll: showAll, showAllTxt: 'Vis alle ' + this.fmt(nHits) + ' treff i kartet' + (H.s.length > 300 ? ' (tjenestene samlet i bobler)' : ''),
      startGroups: startGroups, lp: S.lp, lpToggle: () => self.setState({ lp: !self.state.lp }), lpClose: () => self.setState({ lp: false }), lpOn: S.lp,
      klGroups: klGroups, klVal: st === 't' ? sel : '', klPick: (e) => { const v = e && e.target ? e.target.value : ''; if (v) self.pick(v); },
      drOpen: !!sel && S.dr, drClosed: !!sel && !S.dr, drClose: () => self.setState({ dr: false, hv: '' }), drShow: () => self.setState({ dr: true }),
      title: title, kind: kind, facts: facts, groups: groups, note: note, selText: selText, selExt: selExt.map(x => ({ url: x.url, aria: x.aria, text: x.text, host: x.host })), hasSelExt: selExt.length > 0,
      crumbs: crumbs, ex: ex,
      sh: S.sh, shareToggle: () => self.setState({ sh: !self.state.sh, cp: 0 }), shareUrl: shareUrl, shareHash: '#' + this.hashStr(),
      shareCopy: () => { let ok = false; try { if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(self.shareUrl()); ok = true; } } catch (e) { ok = false; } self.setState({ cp: ok ? 1 : 2 }); },
      cpTxt: S.cp === 1 ? 'Kopiert.' : (S.cp === 2 ? 'Kunne ikke kopiere automatisk; merk lenken og kopier den.' : 'Lenken gjenoppretter valget, synlige typer og zoom.'),
      status: (sel ? selText + '. ' : '') + (sel ? this.tj(nDrawn).replace(/^\d+/, this.fmt(nDrawn)) + ' tegnet på faste plasser' + (R.B.length ? ', ' + this.fmt(R.B.reduce((a, b) => a + b.n, 0)) + ' samlet i ' + R.B.length + ' bobler per tema' : '') + ', resten av kartet er tomt.' + (selOff ? ' ' + this.VL[st] + ' er slått av i Vis.' : '') + (nHid ? ' ' + nHid + (nHid === 1 ? ' node' : ' noder') + ' uten plass til navn står bare i skuffen.' : '') + (under1 ? ' ' + under1.aria + '.' : '') : 'Ingen tjenester tegnet ennå. Klikk på et tema i kartet, eller bruk «Velg klynge» eller pakkelisten.')
    };
  }
}

/* ======================================================================
 * Tegning: verdiene fra renderVals() blir HTML, som flettes inn i den
 * eksisterende DOM-en (elementer med data-key beholdes, så fokus, rulling
 * og pekerens plass overlever en ny tegning). Hendelser delegeres fra roten.
 * ====================================================================== */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const IKON = {
  maks: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 6 V2 H6 M10 2 H14 V6 M14 10 V14 H10 M6 14 H2 V10"></path></svg>',
  gjenopprett: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2 V6 H2 M14 6 H10 V2 M10 14 V10 H14 M2 10 H6 V14"></path></svg>',
  globus: '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="6"></circle><ellipse cx="8" cy="8" rx="2.6" ry="6"></ellipse><path d="M2 8 H14"></path></svg>',
  ut: '<svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2 8 L8 2 M4 2 H8 V6"></path></svg>',
  lenke: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6.5 9.5 L9.5 6.5"></path><path d="M7.5 4.5 L9 3 A2.8 2.8 0 0 1 13 7 L11.5 8.5"></path><path d="M8.5 11.5 L7 13 A2.8 2.8 0 0 1 3 9 L4.5 7.5"></path></svg>',
  venstre: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2 L4 7 L9 12"></path></svg>',
  hoyre: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 2 L10 7 L5 12"></path></svg>',
  opp: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 9 L7 4 L12 9"></path></svg>',
  ned: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5 L7 10 L12 5"></path></svg>',
  minus: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 7 H12"></path></svg>',
  pluss: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 7 H12 M7 2 V12"></path></svg>',
  // ikonknapper i kartet og skuffen (16 px): lupe = se nærmere / zoom til, mer = hent flere til kartet, mindre = fold sammen / fjern
  lupe: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="6.8" cy="6.8" r="4.6"></circle><path d="M10.3 10.3 L14 14"></path></svg>',
  mer: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 8 H13 M8 3 V13"></path></svg>',
  mindre: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 8 H13"></path></svg>',
  lukk: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 2 L12 12 M12 2 L2 12"></path></svg>',
  pil: '<svg aria-hidden="true" class="kart-pil" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 7 H12 M8 3 L12 7 L8 11"></path></svg>',
  skriv: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M7 9 V3 H17 V9 M7 17 H4 V9 H20 V17 H17 M7 14 H17 V21 H7 Z"></path></svg>',
  liste: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4.5 3.5 H12.5 M4.5 7 H12.5 M4.5 10.5 H12.5"></path><path d="M1.5 3.5 h0.5 M1.5 7 h0.5 M1.5 10.5 h0.5"></path></svg>',
};
/** Bryteren «Standard bredde | Hele bredden» ved kartet. Valget lagres i nettleseren, uavhengig av «Full sidebredde». */
const BREDDE_NOKKEL = 'navigator-kart-bredde';
// Datakart åpnes med «Hele bredden» som standard; «Standard bredde» huskes når den er valgt.
const lesHelBredde = () => { try { return localStorage.getItem(BREDDE_NOKKEL) !== '0'; } catch { return true; } };
const LISTERUTE = { p: 'pakke', s: 'tjeneste', e: 'eier', r: 'rolle', t: 'omrade' };

/* ---------- fletting av ny HTML inn i eksisterende DOM ---------- */
function morfInn(el, html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  morfBarn(el, tpl.content);
}
function morfBarn(g, n) {
  const nye = Array.from(n.childNodes);
  const nokler = new Map();
  for (let c = g.firstChild; c; c = c.nextSibling) { if (c.nodeType === 1) { const k = c.getAttribute('data-key'); if (k) nokler.set(k, c); } }
  let ref = g.firstChild;
  for (const c of nye) {
    let m = null;
    if (c.nodeType === 1 && c.hasAttribute('data-key')) {
      m = nokler.get(c.getAttribute('data-key')) || null;
      if (m && m.tagName !== c.tagName) m = null;
      if (m) nokler.delete(c.getAttribute('data-key'));
    } else if (ref && ref.nodeType === c.nodeType && (c.nodeType !== 1 || (ref.tagName === c.tagName && !ref.hasAttribute('data-key')))) m = ref;
    if (m) {
      if (m === ref) ref = ref.nextSibling; else g.insertBefore(m, ref);
      if (c.nodeType !== 1 || !c.hasAttribute('data-behold')) oppdater(m, c);   // data-behold: står urørt
    } else g.insertBefore(c, ref);
  }
  while (ref) { const nx = ref.nextSibling; g.removeChild(ref); ref = nx; }
}
function oppdater(g, n) {
  if (g.nodeType !== 1) { if (g.nodeValue !== n.nodeValue) g.nodeValue = n.nodeValue; return; }
  const ga = g.attributes, na = n.attributes;
  for (let i = ga.length - 1; i >= 0; i--) { const a = ga[i]; if (!n.hasAttribute(a.name)) g.removeAttribute(a.name); }
  for (let i = 0; i < na.length; i++) { const a = na[i]; if (g.getAttribute(a.name) !== a.value) g.setAttribute(a.name, a.value); }
  morfBarn(g, n);
}

/* ---------- Datakart: kobler Kart-klassen til tilganger.no ---------- */
export class Datakart {
  /**
   * rot: elementet kartet tegnes i. sokBoks: der søketreffene tegnes (i nettstedets søkepanel).
   * opt: { for; sokFelt; apneSok(); lukkSok(); meld(tekst); endret() }
   */
  constructor(rot, data, opt) {
    const t0 = performance.now();
    this.rot = rot;
    this.opt = opt || {};
    // Hele bredden: kartet går ut over sidens største bredde og bruker hele vinduet (se .hel-bredde i app.css)
    this.hel = lesHelBredde();
    this.rot.classList.toggle('hel-bredde', this.hel);
    this.K = new Kart(data, { for: this.opt.for, flagg: this.opt.flagg });
    this.K.sokFra = (q) => this.sokFra(q);
    // Tilbake-knappen går tilbake i nettleseren når forrige visning er et punkt vi la der (se skrivHash), så de to holdes i takt
    this.K.nettleserTilbake = () => {
      const hs = history.state, sist = this.K.state.hist[this.K.state.hist.length - 1];
      if (!hs || !(hs.kart > 0) || !sist || sist.h == null || !/^#\/datakart(\?|$)/.test(adr.naa())) return false;
      history.back(); return true;
    };
    this.sokBoks = this.opt.sokBoks || null;
    this.H = [];
    this.maaling = { prep: performance.now() - t0, forste: 0, siste: 0, maks: 0, antall: 0 };
    this.regd = data.regd; this.regt = data.regt;
    this.oyPek = null;   // temaøya under pekeren når ingenting er valgt: { k, x, y } (x, y i px i kartflaten)
    this.K.etterSett = () => this.planlegg();
    // grafen i «Velg klynge» måler tekst med sidens skrift: tegn på nytt når skriften er lastet
    if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(() => { if (this.rot.isConnected) this.planlegg(); });
    this.lyttere();
  }
  // ---------- offentlige metoder for app.js ----------
  hash() { return this.K.hashStr(); }
  settHash(qs) { if (String(qs || '') === this.K.hashStr()) { this.tegn(); return; } this.K.settHash(qs); this.tegnNa(); }
  settFiltre(f) { this.K.settFiltre(f); this.tegnNa(); }
  /** Det valgte som { type, id } i listens begreper, eller null. */
  valgt() {
    const sel = this.K.state.sel; if (!sel) return null;
    const x = this.K.tilId(sel), j = x.indexOf(':'); if (j < 0) return null;
    return { type: x.slice(0, j), id: x.slice(j + 1) };
  }
  /** Adressen i listevisningen for det valgte (eller forsiden). */
  listeHref(sel) {
    const K = this.K, D = K.D; sel = sel == null ? K.state.sel : sel; if (!sel) return '#/';
    const t = sel[0], enc = encodeURIComponent;
    if (t === 'q') return '#/sok/' + enc(sel.slice(2));
    if (t === 'a') { const a = K.aParse(sel); return a ? '#/tjeneste/' + enc(D.id.s[a.si]) : '#/'; }
    const i = Number(sel.slice(2)), ids = D.id[t === 't' ? 'th' : t];
    return LISTERUTE[t] && ids && ids[i] != null ? '#/' + LISTERUTE[t] + '/' + enc(ids[i]) : '#/';
  }
  sok(q) {
    this.K.setState({ q: String(q || '') });
    this.tegnNa();
    if (String(q || '').trim().length >= 2) { if (this.opt.apneSok) this.opt.apneSok(); } else if (this.opt.lukkSok) this.opt.lukkSok();
  }
  sokFra(q) {
    const f = this.opt.sokFelt; if (f) { f.value = q; f.focus(); }
    this.sok(q);
  }
  /** Taster i nettstedets søkefelt når Datakart er åpent. Gir true når tasten er brukt. */
  sokTast(e) {
    const q = String(this.K.state.q || '').trim();
    if (e.key === 'ArrowDown') { const b = this.sokBoks && (this.sokBoks.querySelector('.kart-treff-b') || this.sokBoks.querySelector('button')); if (b) { e.preventDefault(); b.focus(); } else if (q.length >= 2) this.sok(q); return true; }
    if (e.key === 'Enter') { e.preventDefault(); if (q.length >= 2) { this.fokusEtter = 'skuff'; this.K.go({ sel: 'q:' + q.toLowerCase() }); } return true; }
    return false;
  }
  fjern() { this.veksleMaks(false); window.removeEventListener('resize', this.vedResize); document.removeEventListener('keydown', this.vedTipEsc, true); clearTimeout(this.rTimer); }

  // ---------- tegning ----------
  planlegg() { if (this.planlagt) return; this.planlagt = true; queueMicrotask(() => { if (this.planlagt) this.tegnNa(); }); }
  tegnNa() { this.planlagt = false; this.tegn(); }
  tegn() {
    this.planlagt = false;
    if (!this.rot.isConnected) return;
    const t0 = performance.now(), K = this.K;
    // kartflaten har 1 px ramme; på smal skjerm (under 640 px) følger kartet bredden, og skuffen legges under kartet
    // i maksimert visning har roten polstring; den regnes bort så kartet ikke blir bredere enn plassen
    const pol = this.maks ? (() => { const cs = getComputedStyle(this.rot); return (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) + (this.rot.offsetWidth - this.rot.clientWidth); })() : 0;
    const bredde = Math.floor((this.rot.clientWidth || 1382) - 2 - pol);
    K.smal = bredde < 638;
    K.MW = K.smal ? Math.max(280, bredde) : Math.max(560, bredde);
    const v = K.renderVals();
    this.v = v; this.vFv = K.fv;   // filterversjonen v er tegnet med
    this.H = [];
    // Skuffen kan ha hundrevis av rader. Er HTML-en dens uendret (typisk ved pekeren over kartet, zoom og
    // panorering), beholdes DOM-en og hendelsene dens; bare markeringen av raden under pekeren flyttes.
    this.HDny = [];
    const skuff = v.drOpen ? this.skuffHtml(v) : '', skuffEl = this.rot.querySelector('.kart-skuff');
    const behold = !!skuff && skuff === this.sistSkuff && !!skuffEl && this.sistSmal === K.smal;
    if (!behold) { this.HD = this.HDny; this.sistSkuff = skuff; this.sistSmal = K.smal; }
    this.HDny = null;
    this.skuffInn = behold ? '<aside class="kart-panel kart-skuff" data-key="skuff" data-behold></aside>' : skuff;
    morfInn(this.rot, this.html(v));
    this.markerRad();
    this.oyVis();
    if (this.sokBoks) morfInn(this.sokBoks, this.treffHtml(v));
    const sel = this.rot.querySelector('#kart-klynge'); if (sel && sel.value !== (v.klVal || '')) sel.value = v.klVal || '';
    const f = this.opt.sokFelt;
    if (f && this.sistQ !== K.state.q) { if (!K.state.q && f.value) { f.value = ''; if (this.opt.lukkSok) this.opt.lukkSok(); } this.sistQ = K.state.q; }
    if (this.fokusEtter) {
      const mal = this.fokusEtter === 'skuff' ? this.rot.querySelector('#kart-skuff-tittel') : null;
      this.fokusEtter = null;
      (mal || this.rot.querySelector('.kart-status')).focus({ preventScroll: !!mal });
    }
    this.skrivHash();
    const dt = performance.now() - t0, m = this.maaling;
    if (!m.antall) m.forste = dt;
    m.siste = dt; m.antall++; if (m.antall > 1 && dt > m.maks) m.maks = dt;
    if (this.opt.endret) this.opt.endret();
  }
  skrivHash() {
    const h = this.K.hashStr(), mal = '#/datakart' + (h ? '?' + h : '');
    const steg = this.K.nyttSteg; this.K.nyttSteg = false;
    if (!/^#\/datakart(\?|$)/.test(adr.naa()) || adr.naa() === mal) return;
    // et nytt valg (eller utvidelse/utfolding) blir et eget punkt i nettleserens historikk, så tilbake i nettleseren går til forrige visning;
    // zoom, panorering og annet småtteri skriver bare om adressen. kart = antall kartvisninger bak denne.
    const hs = history.state && typeof history.state === 'object' ? history.state : {};
    if (steg) adr.skriv(mal, { nytt: true, tilstand: Object.assign({}, hs, { kart: (hs.kart || 0) + 1 }) }); else adr.skriv(mal);
  }
  lyttere() {
    const kall = (el, attr, e) => { const f = this.handler(el.getAttribute(attr)); if (f) f({ currentTarget: el, target: e.target, clientX: e.clientX, clientY: e.clientY, key: e.key, preventDefault: () => e.preventDefault() }); };
    const deleger = (rot) => {
      rot.addEventListener('click', (e) => { const el = e.target.closest('[data-klikk]'); if (el && rot.contains(el)) kall(el, 'data-klikk', e); });
      rot.addEventListener('mouseover', (e) => { const el = e.target.closest('[data-inn]'); if (el && rot.contains(el) && !el.contains(e.relatedTarget)) kall(el, 'data-inn', e); });
      rot.addEventListener('mouseout', (e) => { const el = e.target.closest('[data-ut]'); if (el && rot.contains(el) && !el.contains(e.relatedTarget)) kall(el, 'data-ut', e); });
      rot.addEventListener('focusin', (e) => { const el = e.target.closest('[data-fokus]'); if (el && el === e.target) kall(el, 'data-fokus', e); });
      rot.addEventListener('focusout', (e) => { const el = e.target.closest('[data-blur]'); if (el && el === e.target) kall(el, 'data-blur', e); });
      rot.addEventListener('keydown', (e) => { const el = e.target.closest('[data-tast]'); if (el && rot.contains(el)) kall(el, 'data-tast', e); });
      rot.addEventListener('change', (e) => { const el = e.target.closest('[data-endre]'); if (el) { const f = this.handler(el.getAttribute('data-endre')); if (f) f({ target: el }); } });
    };
    deleger(this.rot);
    // temaøyene: klikk (eller trykk) på en øy når ingenting er valgt åpner temaet som i «Velg klynge».
    // Et klikk der pekeren har flyttet seg mer enn noen få px siden den ble trykket ned, regnes som dra og gjør ingenting.
    const oyAv = (e) => { const el = e.target && e.target.closest ? e.target.closest('path[data-oy]') : null; return el && this.rot.contains(el) && !this.K.state.sel ? el : null; };
    this.rot.addEventListener('pointerdown', (e) => { this.trykk = { x: e.clientX, y: e.clientY }; });
    // Berøring: punktene i kartet er små (18–24 px) og ligger ofte tett, og på berøringsskjerm er det ingen pekerhover
    // som viser hvilket punkt som ligger øverst. Et trykk på eller like ved punktene (innenfor 44 × 44 px rundt et punkt)
    // går derfor til punktet som er nærmest der man trykket: først avstanden til punktets kant, så avstanden til midten.
    // Dette gjøres her og ikke med usynlige, forstørrede trykkflater i CSS, fordi slike flater overlapper nabopunktene
    // (og lenker i lister) og stjeler trykk som treffer midt på et synlig punkt.
    const PUNKT = '.kart-s, .kart-n, .kart-pluss, a.kart-ext';
    const grov = window.matchMedia ? window.matchMedia('(pointer: coarse)') : null;
    this.rot.addEventListener('click', (e) => {
      if (e.detail === 0) return;   // tastatur og programmatiske klikk (også best.click() under) går rett til målet
      if (!(e.pointerType === 'touch' || e.pointerType === 'pen' || (grov && grov.matches && !e.pointerType))) return;
      const mal = e.target && e.target.closest ? e.target : null, fl = mal && mal.closest('.kart-flate');
      if (!fl || !this.rot.contains(fl)) return;
      const traff = mal.closest(PUNKT);
      if (!traff && mal.closest('button, a[href], input, select, textarea, label, [role="dialog"]')) return;   // andre knapper: som vanlig
      const t = this.trykk;
      if (t && Math.hypot(e.clientX - t.x, e.clientY - t.y) > 6) return;   // dra, ikke trykk
      const x = e.clientX, y = e.clientY;
      let best = null, bestD = Infinity, bestM = Infinity;
      for (const el of fl.querySelectorAll(PUNKT)) {
        const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        if (Math.abs(x - cx) > Math.max(r.width, 44) / 2 || Math.abs(y - cy) > Math.max(r.height, 44) / 2) continue;
        const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom)), m = Math.hypot(x - cx, y - cy);
        if (d > bestD || (d === bestD && m >= bestM)) continue;
        // punktet må ikke være dekket av noe annet enn andre punkter (skuffen, pakkelisten e.l.)
        const synlig = document.elementFromPoint(cx, cy), over = synlig && synlig.closest(PUNKT);
        if (!over || !fl.contains(over)) continue;
        best = el; bestD = d; bestM = m;
      }
      if (!best || best === traff) return;
      e.preventDefault(); e.stopImmediatePropagation();
      this.trykk = null;
      best.click();
    }, true);
    const pek = (e) => {
      const el = oyAv(e), fl = el && el.closest('.kart-flate');
      if (!el || !fl) { if (this.oyPek) { this.oyPek = null; this.oyVis(); } return; }
      const r = fl.getBoundingClientRect();
      this.oyPek = { k: Number(el.getAttribute('data-oy')), x: e.clientX - r.left - fl.clientLeft, y: e.clientY - r.top - fl.clientTop };
      this.oyVis();
    };
    this.rot.addEventListener('pointermove', pek);
    this.rot.addEventListener('pointerover', pek);
    this.rot.addEventListener('pointerleave', () => { if (this.oyPek) { this.oyPek = null; this.oyVis(); } });
    this.rot.addEventListener('click', (e) => {
      const el = oyAv(e); if (!el) return;
      const t = this.trykk; this.trykk = null;
      if (t && Math.hypot(e.clientX - t.x, e.clientY - t.y) > 6) return;   // dra, ikke klikk
      const k = Number(el.getAttribute('data-oy'));
      if (!this.K.valid('t:' + k)) return;
      this.oyPek = null;
      this.K.pick('t:' + k);
    });
    if (this.sokBoks) {
      deleger(this.sokBoks);
      // piltaster mellom treffene; pil opp fra det første går tilbake til søkefeltet
      this.sokBoks.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        const bs = [...this.sokBoks.querySelectorAll('button')], n = bs.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1);
        e.preventDefault();
        if (n < 0 && this.opt.sokFelt) this.opt.sokFelt.focus(); else if (bs[n]) bs[n].focus();
      });
      this.sokBoks.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.opt.sokFelt) { e.preventDefault(); this.opt.sokFelt.focus(); if (this.opt.lukkSok) this.opt.lukkSok(); } });
    }
    this.vedResize = () => { clearTimeout(this.rTimer); this.rTimer = setTimeout(() => this.tegn(), 120); };
    window.addEventListener('resize', this.vedResize);
    // Merkelappene ved pekeren og fokus kan lukkes med Escape uten å flytte pekeren eller fokus (WCAG 1.4.13). De kommer
    // tilbake ved neste bevegelse med pekeren eller nytt fokus. Første Escape lukker bare merkelappen (ikke maksimert visning e.l.).
    this.vedTipEsc = (e) => {
      if (e.key !== 'Escape' || this.rot.classList.contains('kart-tip-av')) return;
      if (![...this.rot.querySelectorAll('.kart-tip')].some((t) => !t.hidden && t.getClientRects().length)) return;
      this.rot.classList.add('kart-tip-av');
      e.preventDefault(); e.stopPropagation();
    };
    document.addEventListener('keydown', this.vedTipEsc, true);
    const tipPaa = (e) => { if (e.type === 'focusin' || e.movementX || e.movementY) this.rot.classList.remove('kart-tip-av'); };
    this.rot.addEventListener('pointermove', tipPaa);
    this.rot.addEventListener('focusin', tipPaa);
  }
  /** Registrerer hendelser og gir data-attributtene som peker på dem. Skuffen har eget register (prefiks «d»),
   *  så en uendret skuff kan stå urørt i DOM-en med hendelsene sine når resten av kartet tegnes på nytt. */
  on(o, skuff) {
    const H = skuff ? (this.HDny || (this.HDny = [])) : this.H, pre = skuff ? 'd' : '';
    let s = '';
    for (const k in o) { const f = o[k]; if (typeof f !== 'function') continue; H.push(f); s += ` data-${k}="${pre}${H.length - 1}"`; }
    return s;
  }
  /** Temafeltene i bakgrunnen. oyer (bare når ingenting er valgt): hvilke øyer som kan klikkes. */
  regSvg(oyer) {
    return '<g style="stroke: var(--surface)" stroke-width="3" stroke-linejoin="round">' + this.regd.map((d, k) => `<path d="${d}" class="kart-tone-${this.regt[k] || 0}${oyer && oyer[k] ? ' kart-oy' : ''}"${oyer && oyer[k] ? ` data-oy="${k}"` : ''}></path>`).join('') + '</g>';
  }
  /** Viser (eller skjuler) omrisset og merkelappen for temaøya under pekeren. Kalles også etter hver tegning. */
  oyVis() {
    const lag = this.rot.querySelector('.kart-oy-lag'), tip = this.rot.querySelector('.kart-oy-tip'), p = this.oyPek, K = this.K;
    if (!lag || !tip) { this.oyPek = null; return; }
    const omr = lag.querySelector('path'), oy = p && this.rot.querySelector('.kart-svg path[data-oy="' + p.k + '"]');
    if (!p || !oy || K.state.sel) { omr.setAttribute('d', ''); tip.hidden = true; return; }
    omr.setAttribute('d', this.regd[p.k]);
    const fl = this.rot.querySelector('.kart-flate'), W = fl.clientWidth, H = fl.clientHeight;
    tip.querySelector('.kart-tip-tittel').textContent = K.D.th[p.k][0] + ' · ' + K.tj(K.areaN(p.k)).replace(/^\d+/, (n) => K.fmt(Number(n)));
    tip.querySelector('.kart-tip-hint').textContent = 'Klikk for å vise alle tjenestene i temaet';
    tip.hidden = false;
    tip.style.left = p.x + 'px'; tip.style.top = p.y + 'px';
    tip.style.transform = 'translate(' + (p.x > W / 2 ? 'calc(-100% - 14px)' : '16px') + ', ' + (p.y > H * 0.55 ? 'calc(-100% - 12px)' : '16px') + ')';
  }
  handler(a) { a = String(a || ''); return a[0] === 'd' ? this.HD[Number(a.slice(1))] : this.H[Number(a)]; }

  // ---------- søketreff (i nettstedets søkepanel) ----------
  treffHtml(v) {
    if (!v.hasResults && !v.noResults) return '';
    const utvalg = this.opt.sokUtvalg ? this.opt.sokUtvalg() : '';   // «Viser bare treff for virksomheter · Vis alle»
    if (v.noResults) return utvalg + '<p class="kart-treff-tom">Ingen treff i kartet.</p>';
    const ut = ['<div class="kart-treff">', utvalg];
    for (const g of v.hitGroups) {
      ut.push(`<h3 class="kart-treff-gruppe">${esc(g.label)}</h3><ul class="kart-treff-liste">`);
      for (const r of g.items) {
        const velg = () => { this.fokusEtter = 'skuff'; r.pick(); };
        ut.push(`<li data-key="T${esc(r.k)}"><button type="button" class="kart-treff-b"${this.on({ klikk: velg })}><span aria-hidden="true" style="${esc(r.sw)}"></span><span class="kart-treff-navn">${esc(r.text)}</span><span class="kart-treff-under">${esc(r.sub)}</span></button>${r.ext.map((x) => `<a class="kart-ext kart-ext-liten" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(x.t ? x.t + ': ' + x.aria : x.aria)}" title="${esc(x.aria)}">${IKON.globus}${IKON.ut}${x.t ? `<span>${esc(x.t)}</span>` : ''}</a>`).join('')}</li>`);
      }
      ut.push('</ul>');
      if (g.hasMore) ut.push(`<p class="kart-treff-mer">${esc(g.more)}</p>`);
    }
    if (v.hasHitEmpty) ut.push(`<p class="kart-treff-null">${esc(v.hitEmpty)}</p>`);
    ut.push(`<button type="button" class="kart-knapp kart-knapp-aksent kart-treff-alle"${this.on({ klikk: () => { this.fokusEtter = 'skuff'; v.showAll(); } })}>${esc(v.showAllTxt)}</button>`);
    ut.push('<p class="kart-treff-fot">Pil ned for treffene, Enter for å legge alle i kartet, Esc for å lukke.</p></div>');
    return ut.join('');
  }

  /** Maksimerer kartet (kartflaten med skuffen) til hele nettleservinduet, eller går tilbake. Esc går ut.
   *  Tilstanden huskes ikke i adressen. */
  veksleMaks(paa) {
    const ny = paa === undefined ? !this.maks : !!paa;
    if (ny === !!this.maks) return;
    this.maks = ny;
    this.rot.classList.toggle('kart-maks', ny);
    document.documentElement.classList.toggle('kart-maks-aktiv', ny);
    if (ny) {
      this.vedEsc = (e) => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target.closest && e.target.closest('input, select, textarea, [role="dialog"]'))) { e.preventDefault(); this.veksleMaks(false); } };
      document.addEventListener('keydown', this.vedEsc);
    } else if (this.vedEsc) { document.removeEventListener('keydown', this.vedEsc); this.vedEsc = null; }
    this.tegn();
    const b = this.rot.querySelector('.kart-maks-knapp'); if (b) b.focus();
  }

  /** «Standard bredde» (false) eller «Hele bredden» (true) for kartet. Lagres i nettleseren, og kartet tegnes om i den nye bredden.
   *  stille: ingen melding og ingen flytting av fokus (brukes når innstillingene nullstilles). */
  settBredde(hel, stille) {
    hel = !!hel;
    if (hel === this.hel) return;
    this.hel = hel;
    try { localStorage.setItem(BREDDE_NOKKEL, hel ? '1' : '0'); } catch { /* privat modus o.l. */ }
    this.rot.classList.toggle('hel-bredde', hel);
    this.tegn();
    if (stille) return;
    const b = this.rot.querySelector(`.kart-bredde [data-bredde="${hel ? 'hel' : 'standard'}"]`); if (b) b.focus();
    if (this.opt.meld) this.opt.meld(hel ? 'Kartet bruker hele bredden i vinduet.' : 'Kartet bruker standard bredde.');
  }

  // ---------- hele visningen ----------
  html(v) {
    const K = this.K, S = K.state, D = K.D, o = (x) => this.on(x);
    const ut = [];
    // Vis: av/på per objekttype
    ut.push(`<div class="kart-vis" role="group" aria-label="Vis i kartet"><span class="kart-vis-tittel" aria-hidden="true">Vis</span>`);
    for (const b of v.visBtns) ut.push(`<button type="button" class="kart-bryter" aria-pressed="${b.on}"${o({ klikk: b.pick })}><span aria-hidden="true" class="kart-bryter-spor"><span></span></span>${esc(b.text)}</button>`);
    // «Standard bredde | Hele bredden» står ved «Del lenke»: linjen har plass der, så kartet ikke flyttes ned
    ut.push(`<span class="kart-fyll"></span><div class="bredde-valg kart-bredde" data-key="bredde" role="group" aria-label="Bredde på kartet">${[['standard', 'Standard bredde', false], ['hel', 'Hele bredden', true]].map(([k, t, hel]) => `<button type="button" data-bredde="${k}" aria-pressed="${this.hel === hel}"${o({ klikk: () => this.settBredde(hel) })}>${t}</button>`).join('')}</div><div class="kart-del"><button type="button" class="kart-knapp kart-knapp-aksent" aria-expanded="${!!v.sh}"${o({ klikk: v.shareToggle })}>${IKON.lenke}Del lenke</button>`);
    if (v.sh) {
      ut.push(`<div class="kart-del-panel"><label for="kart-del-felt">Delbar lenke til denne visningen</label><div class="kart-del-rad"><input id="kart-del-felt" class="kart-felt mono" type="text" readonly value="${esc(K.shareUrl())}">
<button type="button" class="kart-knapp kart-knapp-fylt"${o({ klikk: v.shareCopy })}>Kopier</button></div><p aria-live="polite" class="kart-del-tekst">${esc(v.cpTxt)}</p></div>`);
    }
    ut.push('</div></div>');
    // verktøylinje: klynge, pakkeliste, tilbake, fjern valg, zoom
    ut.push(`<div class="kart-verktoy"><div class="kart-klynge"><label for="kart-klynge">Velg klynge</label><select id="kart-klynge" class="kart-felt"${o({ endre: v.klPick })}><option value="">Gruppe → fullmaktsområde …</option>`);
    for (const g of v.klGroups) ut.push(`<optgroup label="${esc(g.label)}">${g.opts.map((x) => `<option value="${esc(x.v)}"${x.v === v.klVal ? ' selected' : ''}>${esc(x.text)}</option>`).join('')}</optgroup>`);
    ut.push(`</select></div>
<button type="button" class="kart-knapp" aria-pressed="${!!v.lpOn}"${o({ klikk: v.lpToggle })}><span aria-hidden="true" class="kart-tegn-pakke"></span>Pakker etter område</button>
<button type="button" class="kart-knapp"${v.backOff ? ' disabled' : ''}${o({ klikk: v.back })}>${IKON.venstre} Tilbake</button>
<button type="button" class="kart-knapp"${v.clearOff ? ' disabled' : ''}${o({ klikk: v.clear })}>Fjern valg</button>
<div class="kart-zoom" role="group" aria-label="Zoom og panorering">
<button type="button" aria-label="Zoom ut" title="Zoom ut"${v.zoomOutOff ? ' disabled' : ''}${o({ klikk: v.zoomOut })}>${IKON.minus}</button>
<span class="kart-zoom-tall" aria-live="polite">${esc(v.zoomTxt)}</span>
<button type="button" aria-label="Zoom inn" title="Zoom inn"${v.zoomInOff ? ' disabled' : ''}${o({ klikk: v.zoomIn })}>${IKON.pluss}</button>
<button type="button" aria-label="Flytt utsnittet mot venstre" title="Flytt mot venstre"${o({ klikk: v.panL })}>${IKON.venstre}</button>
<button type="button" aria-label="Flytt utsnittet opp" title="Flytt opp"${o({ klikk: v.panU })}>${IKON.opp}</button>
<button type="button" aria-label="Flytt utsnittet ned" title="Flytt ned"${o({ klikk: v.panD })}>${IKON.ned}</button>
<button type="button" aria-label="Flytt utsnittet mot høyre" title="Flytt mot høyre"${o({ klikk: v.panR })}>${IKON.hoyre}</button>
<button type="button"${o({ klikk: v.zoomAll })}>Hele kartet</button>
<button type="button" aria-label="Zoom til valgt" title="Zoom til valgt"${v.zoomSelOff ? ' disabled' : ''}${o({ klikk: v.zoomSel })}>${IKON.lupe}</button></div>
<button type="button" class="kart-knapp kart-maks-knapp" data-key="maks" aria-pressed="${!!this.maks}" aria-label="${this.maks ? 'Gå ut av maksimert visning' : 'Maksimer kartet'}" title="${this.maks ? 'Gå ut av maksimert visning (Esc)' : 'Maksimer kartet'}"${o({ klikk: () => this.veksleMaks() })}>${this.maks ? IKON.gjenopprett : IKON.maks}</button></div>`);
    // sti og status (tekstalternativ for kartet)
    ut.push('<nav class="kart-sti" aria-label="Sti i kartet"><span class="kart-sti-tittel">Sti:</span>');
    v.crumbs.forEach((c, i) => ut.push(`<button type="button" class="kart-smule" data-key="C${i}"${o({ klikk: c.pick })}>${esc(c.text)}</button><span aria-hidden="true">›</span>`));
    const ugyldig = K.ugyldig ? ' ' + K.ugyldig : '';
    ut.push(`<span class="kart-sti-valgt">${esc(v.selText)}</span><span class="kart-status" tabindex="-1" aria-live="polite">${esc(v.status + ugyldig)}${v.hasZoomHint ? ' ' + esc(v.zoomHint) : ''}</span></nav>`);
    // knapper over kartet
    ut.push('<div class="kart-over">');
    if (v.klClosed) ut.push(`<button type="button" class="kart-knapp kart-knapp-aksent" data-key="klv"${o({ klikk: v.klShow })}>Vis underinndeling</button>`);
    for (const u of v.under1) ut.push(`<button type="button" class="kart-knapp kart-knapp-aksent" data-key="u1" aria-label="${esc(u.aria)}"${o({ klikk: u.pick })}>${esc(u.text)}${IKON.hoyre}</button>`);
    if (v.drClosed) ut.push(`<button type="button" class="kart-knapp kart-knapp-aksent" data-key="drv"${o({ klikk: v.drShow })}>${IKON.venstre}Vis detaljer</button>`);
    ut.push('</div>');
    // kartflaten
    ut.push(`<div class="kart-flate" style="${esc(v.mapStyle)}">`);
    ut.push(`<svg class="kart-svg" viewBox="${v.vb}" preserveAspectRatio="none" aria-hidden="true"><g style="opacity: ${v.regOp}">${this.regSvg(v.oyer)}</g>`);
    for (const e of v.edges) ut.push(`<path d="${e.d}" fill="none" style="stroke: ${e.stroke}" stroke-width="${e.w}" stroke-opacity="${e.op}" stroke-dasharray="${e.dash}" stroke-linecap="round" vector-effect="non-scaling-stroke"></path>`);
    for (const d of v.dots) ut.push(`<path d="${d.d}" fill="none" style="stroke: ${d.stroke}" stroke-width="${d.w}" stroke-linecap="round" vector-effect="non-scaling-stroke"></path>`);
    ut.push(`</svg><svg class="kart-svg kart-svg-lenker" viewBox="${v.vb}" preserveAspectRatio="none">`);
    for (const l of v.links) ut.push(`<path class="kart-l" data-key="L${esc(l.id)}" d="${l.d}" role="button" tabindex="0" aria-label="${esc(l.label)}"${o({ klikk: l.pick, tast: l.key, inn: l.enter, ut: l.leave, fokus: l.focus, blur: l.blur })} fill="none" stroke-opacity="0" stroke-width="16" vector-effect="non-scaling-stroke" pointer-events="stroke"></path>`);
    ut.push('</svg>');
    // omriss og merkelapp for temaøya under pekeren (fylles i oyVis, så pekeren ikke tegner hele kartet på nytt)
    if (v.oyer) ut.push(`<svg class="kart-svg kart-oy-lag" data-key="oylag" viewBox="${v.vb}" preserveAspectRatio="none" aria-hidden="true"><path class="kart-oy-omriss" d="" vector-effect="non-scaling-stroke"></path></svg><div class="kart-tip kart-oy-tip" data-key="oytip" aria-hidden="true" hidden><span class="kart-tip-tittel"></span><span class="kart-tip-hint"></span></div>`);
    for (const t of v.themeLabs) ut.push(`<div aria-hidden="true" class="kart-tema" style="${esc(t.style)}">${esc(t.l1)}${t.has2 ? '<br>' + esc(t.l2) : ''}${t.has3 ? '<br>' + esc(t.l3) : ''}</div>`);
    for (const b of v.svcBtns) ut.push(`<button type="button" class="kart-s" data-key="${esc(b.k)}"${o({ klikk: b.pick, inn: b.enter, ut: b.leave, fokus: b.enter, blur: b.leave })} aria-label="${esc(b.label)}" style="${esc(b.style)}"></button>`);
    for (const b of v.perlBtns) ut.push(`<button type="button" class="kart-s" data-key="P${esc(b.k)}"${o({ klikk: b.pick, inn: b.enter, ut: b.leave, fokus: b.enter, blur: b.leave })} aria-label="${esc(b.label)}" style="${esc(b.style)}"></button>`);
    for (const n of v.nodes) ut.push(`<button type="button" class="kart-n" data-key="N${esc(n.k)}"${o({ klikk: n.pick, inn: n.enter, ut: n.leave })} aria-pressed="${!!n.pressed}" aria-label="${esc(n.label)}"${n.title ? ` title="${esc(n.title)}"` : ''} style="${esc(n.style)}"><span style="${esc(n.shape)}"><span style="${esc(n.inner)}"></span></span>${n.hasText ? esc(n.text) : ''}${n.ikon ? IKON[n.ikon] : ''}</button>`);
    for (const x of v.plus) ut.push(`<button type="button" class="kart-pluss" data-key="X${esc(x.aria)}"${o({ klikk: x.pick })} aria-label="${esc(x.aria)}" title="${esc(x.aria)}" style="${esc(x.style)}">${IKON[x.ikon]}${x.text ? `<span>${esc(x.text)}</span>` : ''}</button>`);
    for (const a of v.actLabs) ut.push(`<span aria-hidden="true" class="kart-hl" style="${esc(a.style)}">${esc(a.text)}</span>`);
    for (const l of v.nodeLabs) ut.push(`<span aria-hidden="true" class="kart-navn" style="${esc(l.style)}">${esc(l.text)}</span>`);
    for (const x of v.extAt) ut.push(`<a class="kart-ext" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(x.aria)}" title="${esc(x.aria)}" style="${esc(x.style)}">${IKON.globus}${IKON.ut}</a>`);
    if (v.hasTip) {
      ut.push(`<div aria-hidden="true" class="kart-tip" style="${esc(v.tipStyle)}"><span class="kart-tip-tittel">${esc(v.tipText)}</span>${v.tipHasActs ? `<span class="kart-tip-hl">${esc(v.tipActs)}</span>` : ''}${v.tipExt.map((x) => `<span class="kart-tip-ext">${IKON.globus}${esc(x.text)}</span>`).join('')}<span class="kart-tip-hint">${esc(v.tipHint)}</span></div>`);
    }
    if (v.empty) ut.push(`<div class="kart-tom" style="${esc(v.emptyStyle)}"><div><p class="kart-tom-tittel">Ingen tjenester tegnet ennå</p><p>Klikk på et tema i kartet for å se alle tjenestene i det, eller velg en pakke i pakkelisten, et søketreff i søket eller en klynge i «Velg klynge».</p></div></div>`);
    if (v.lp) ut.push(this.pakkelisteHtml(v));
    if (v.klOpen) ut.push(this.klyngeHtml(v));
    if (v.drOpen && !K.smal) ut.push(this.skuffInn);
    ut.push('</div>');
    if (v.drOpen && K.smal) ut.push(this.skuffInn);   // smal skjerm: skuffen under kartflaten
    // eksempler
    ut.push(`<div class="kart-prov"><span class="kart-prov-tittel">Prøv</span>${v.ex.map((x, i) => `<button type="button" class="kart-knapp" data-key="E${i}"${o({ klikk: x.go })}>${esc(x.label)}</button>`).join('')}</div>`);
    ut.push(this.forklaring());
    return ut.join('');
  }
  pakkelisteHtml(v) {
    const o = (x) => this.on(x), ut = [];
    ut.push(`<section class="kart-panel kart-lp" aria-labelledby="kart-lp-t" data-key="lp"><div class="kart-panel-hode"><h2 id="kart-lp-t">Tilgangspakker etter fullmaktsområde</h2>
<button type="button" class="kart-ikonknapp" aria-label="Lukk pakkelisten"${o({ klikk: v.lpClose })}>${IKON.lukk}</button></div><div class="kart-panel-innhold">`);
    for (const g of v.startGroups) {
      ut.push(`<h3 class="kart-lp-gruppe">${esc(g.label)}</h3><ul class="kart-lp-liste">`);
      for (const a of g.areas) {
        ut.push(`<li data-key="A${esc(a.text)}"><button type="button" class="kart-lp-omrade" aria-expanded="${a.exp}"${o({ klikk: a.toggle })}><span aria-hidden="true" class="kart-chevron${a.open ? ' apen' : ''}"></span><span class="kart-lp-navn">${esc(a.text)}</span><span class="kart-lp-tall">${a.n}</span></button>`);
        if (a.open) ut.push(`<ul class="kart-lp-liste">${a.pk.map((p) => `<li data-key="${esc(p.k)}"><button type="button" class="kart-lp-pakke"${p.cur ? ' aria-current="true"' : ''}${o({ klikk: p.pick })}><span aria-hidden="true" class="kart-tegn-pakke"></span><span class="kart-lp-navn">${esc(p.text)}</span><span class="kart-lp-tall mono">${p.n}</span></button></li>`).join('')}</ul>`);
        ut.push('</li>');
      }
      ut.push('</ul>');
    }
    if (!v.startGroups.length) ut.push('<p class="kart-lp-tom">Ingen tilgangspakker passer med innstillingene dine.</p>');
    ut.push('</div></section>');
    return ut.join('');
  }
  klyngeHtml(v) {
    const o = (x) => this.on(x), ut = [];
    ut.push(`<section class="kart-panel kart-kl" aria-labelledby="kart-kl-t" data-key="kl" style="${esc(v.klPanel)}"><div class="kart-panel-hode kart-kl-hode"><h2 id="kart-kl-t">${esc(v.klTitle)}</h2>
<span id="kart-ui" class="kart-kl-etikett">Underinndeling</span><div role="group" aria-labelledby="kart-ui" class="kart-kl-valg">${v.uiBtns.map((u) => `<button type="button" class="kart-kl-knapp" aria-pressed="${u.on}"${o({ klikk: u.pick })}>${esc(u.text)}</button>`).join('')}</div>
<span class="kart-fyll"></span><button type="button" class="kart-knapp liten"${o({ klikk: v.klClose })}>Vis på kartet (faste plasser)</button><p class="kart-kl-sum">${esc(v.klSum)}</p></div>
<div class="kart-panel-innhold"><div style="${esc(v.klInner)}">`);
    const g = v.klG;
    if (g) {
      const lin = (l) => l.map((x) => `<span class="kart-g-linje">${esc(x)}</span>`).join(' ');
      const hode = (id) => `<marker id="kart-g-${id}" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto"><path d="M0 0L10 5L0 10z" class="kart-g-hode kart-g-hode-${id}"></path></marker>`;
      ut.push(`<svg class="kart-g-svg" width="${g.w}" height="${g.h}" viewBox="${g.vb}" aria-hidden="true"><defs>${hode('p')}${hode('e')}${hode('n')}</defs>`);
      for (const a of g.ar) ut.push(`<path class="${a.cls}" d="${a.d}" marker-end="url(#kart-g-p)"></path>`);
      for (const e of g.ed) ut.push(`<path class="${e.cls}" d="${e.d}" marker-end="${e.m}"></path>`);
      ut.push('</svg>');
      ut.push(`<div class="kart-g-boks kart-g-omrade" style="${esc(g.area.style)}"><span class="kart-g-navn">${lin(g.area.lines)}</span><span class="kart-g-tall">${esc(g.area.sub)}</span></div>`);
      for (const b of g.gs) ut.push(`<button type="button" class="${b.cls}" data-key="${esc(b.key)}"${o({ klikk: b.pick, inn: b.enter, ut: b.leave, fokus: b.enter, blur: b.leave })} aria-label="${esc(b.label)}"${b.pressed ? ` aria-pressed="${b.pressed}"` : ''} style="${esc(b.style)}"><span class="kart-g-navn">${lin(b.lines)}</span> <span class="kart-g-tall">${esc(b.n)}</span></button>`);
      for (const b of g.ss) ut.push(`<button type="button" class="${b.cls}" data-key="${esc(b.key)}"${o({ klikk: b.pick, inn: b.enter, ut: b.leave, fokus: b.enter, blur: b.leave })} aria-label="${esc(b.label)}" style="${esc(b.style)}"><span class="kart-g-navn">${lin(b.lines)}</span></button>`);
      for (const m of g.more) ut.push(m.pick ? `<button type="button" class="${m.cls}" data-key="${esc(m.key)}"${o({ klikk: m.pick })} aria-label="${esc(m.label)}" style="${esc(m.style)}">${esc(m.text)}</button>`
        : `<a class="${m.cls}" data-key="${esc(m.key)}" href="${esc(this.listeHref())}" aria-label="${esc(m.label)}" style="${esc(m.style)}">${esc(m.text)}</a>`);
    }
    ut.push('</div></div></section>');
    return ut.join('');
  }
  /** Raden for det pekeren eller fokus står på (state.hv) markeres i skuffen uten å tegne skuffen på nytt. */
  markerRad() {
    const sk = this.rot.querySelector('.kart-skuff'); if (!sk) return;
    const hv = this.K.state.hv, mal = hv ? sk.querySelector(`li[data-key="${CSS.escape('I' + hv)}"] > .kart-rad`) : null;
    sk.querySelectorAll('.kart-rad.over').forEach((b) => { if (b !== mal) b.classList.remove('over'); });
    if (mal) mal.classList.add('over');
  }
  skuffHtml(v) {
    const o = (x) => this.on(x, true), ut = [];
    /* Tilgjengelig navn på en rad i skuffen: den synlige teksten først og i samme rekkefølge (WCAG 2.5.3, «etikett i navn»,
       så talestyring treffer), deretter det som bare skjermlesere trenger (type, handlinger, hva et klikk gjør). */
    const radNavn = (it) => {
      const synlig = [it.text, it.sub, it.n].filter(Boolean).join(', ');
      let ekstra = it.aria || '';
      if (ekstra === it.text + (it.sub ? ', ' + it.sub : '')) ekstra = '';
      else if (ekstra.startsWith(it.text)) ekstra = ekstra.slice(it.text.length);
      else { const m = /^([^:]{1,40}): (.*)$/s.exec(ekstra); if (m && m[2].startsWith(it.text)) ekstra = m[1] + m[2].slice(it.text.length); }
      ekstra = ekstra.replace(/^[\s,.·]+/, '').replace(/\s·\s/g, ', ');
      return synlig + (ekstra ? '. ' + ekstra : '');
    };
    ut.push(`<aside class="kart-panel kart-skuff" aria-labelledby="kart-skuff-tittel" data-key="skuff"><div class="kart-panel-hode kart-skuff-hode"><div class="kart-skuff-topp">
<div class="kart-skuff-type">${esc(v.kind)}</div><h2 id="kart-skuff-tittel" tabindex="-1">${esc(v.title)}</h2>`);
    if (v.hasSelExt) ut.push(`<div class="kart-skuff-ext">${v.selExt.map((x) => `<a class="kart-ext-knapp" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(x.text + ' ' + x.host + '. ' + x.aria)}">${IKON.globus}${esc(x.text)}${IKON.ut} <span class="kart-ext-vert">${esc(x.host)}</span></a>`).join('')}</div>`);
    ut.push(`<a class="kart-til-liste" href="${esc(this.listeHref())}">${IKON.liste}Åpne i liste</a></div>
<button type="button" class="kart-ikonknapp kart-ikonknapp-ramme" aria-label="Lukk detaljpanelet"${o({ klikk: v.drClose })}>${IKON.lukk}</button></div><div class="kart-panel-innhold">`);
    ut.push(`<dl class="kart-fakta">${v.facts.map((f) => `<div><dt>${esc(f.k)}</dt><dd>${esc(f.v)}</dd></div>`).join('')}</dl><p class="kart-skuff-note">${esc(v.note)}</p>`);
    v.groups.forEach((g, gi) => {
      ut.push(`<section class="kart-gruppe" data-key="G${gi}${esc(g.title)}"><h3>${esc(g.label)}</h3><ul>`);
      for (const it of g.items) {
        ut.push(`<li data-key="I${esc(it.k)}"><button type="button" class="kart-rad${it.cur ? ' valgt' : ''}"${it.cur ? ' aria-current="true"' : ''}${o({ klikk: it.pick, inn: it.enter, ut: it.leave, fokus: it.enter, blur: it.leave })} aria-label="${esc(radNavn(it))}"><span class="kart-rad-tekst"><span class="kart-rad-navn">${esc(it.text)}</span>${it.hasSub ? ` <span class="kart-rad-under">${esc(it.sub)}</span>` : ''}</span> <span class="kart-rad-tall mono">${esc(it.n)}</span><span aria-hidden="true" class="kart-ik kart-ik-pil"></span></button>`);
        for (const pl of it.plus) ut.push(`<button type="button" class="kart-rad-pluss" aria-label="${esc(pl.aria)}" title="${esc(pl.aria)}"${o({ klikk: pl.pick })}><span aria-hidden="true" class="kart-ik kart-ik-${pl.ikon}"></span></button>`);
        for (const x of it.ext) ut.push(`<a class="kart-ext kart-ext-liten" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(x.t ? x.t + ': ' + x.aria : x.aria)}" title="${esc(x.aria)}"><span aria-hidden="true" class="kart-ik kart-ik-globus"></span><span aria-hidden="true" class="kart-ik kart-ik-ut"></span>${x.t ? `<span>${esc(x.t)}</span>` : ''}</a>`);
        ut.push('</li>');
      }
      ut.push('</ul></section>');
    });
    ut.push('</div></aside>');
    return ut.join('');
  }
  forklaring() {
    if (this.forklaringHtml) return this.forklaringHtml;
    const t = this.K.D.tema || {}, f = (n) => String(n ?? '').replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
    const rad = (tegn, tekst) => `<li><span aria-hidden="true" class="kart-ft-tegn">${tegn}</span><span>${tekst}</span></li>`;
    this.forklaringHtml = `<section class="kart-forklaring" aria-labelledby="kart-ft-t" data-key="ft"><h2 id="kart-ft-t">Tegnforklaring</h2><ul>
${rad('<svg width="34" height="16" viewBox="0 0 34 16"><path d="M5 8h0M15 8h0M25 8h0" style="stroke: var(--i2)" stroke-width="6.5" stroke-linecap="round"></path></svg>', 'Tjeneste, fast plass i sitt tema')}
${rad('<svg width="34" height="16" viewBox="0 0 34 16"><path d="M1 8 H33" style="stroke: var(--accent)" stroke-width="1.4"></path><path d="M17 8h0" style="stroke: var(--surface)" stroke-width="8.5" stroke-linecap="round"></path><path d="M17 8h0" style="stroke: var(--accent)" stroke-width="5" stroke-linecap="round"></path></svg>', 'Tilgang = én handling på én tjeneste: perle midt på lenken pakke/rolle → tjeneste. Klikk perlen for å velge handlingen og se alle pakker og roller som gir den')}
${rad('<span class="kart-ft-boble">26</span>', 'Boble: over 80 tjenester fra én kilde samles per tema. Klikk folder ut, minus folder sammen igjen')}
${rad('<span class="kart-ft-pluss">' + IKON.mer + '<span>12</span></span>', 'Pluss henter naboene til en node ett steg (tallet er tjenestene som kommer til), også fra skuffen')}
${rad('<span class="kart-ft-pluss">' + IKON.mindre + '</span>', 'Minus folder sammen: fjerner det som ble hentet eller foldet ut')}
${rad('<span class="kart-ft-lupe">' + IKON.lupe + '</span>', 'Lupe: zoom til det valgte')}
${rad('<span class="kart-ft-ramme"></span>', 'Velg klynge: en graf med området øverst, pakkene (Altinns inndeling), leverandørene eller ressurstypene under, og tjenestene under gruppen sin. En tjeneste i flere pakker står én gang, med en pil fra hver')}
${rad('<svg width="34" height="16" viewBox="0 0 34 16"><rect x="1" y="1" width="32" height="14" class="kart-tone-0"></rect><rect x="17" y="1" width="16" height="14" class="kart-tone-2"></rect><path d="M17 1V15" style="stroke: var(--surface)" stroke-width="2"></path></svg>', 'Temafelt (fullmaktsområde), skilt med en renne')}
${rad('<span class="kart-tegn-pakke stor"></span>', 'Tilgangspakke, plassert i tyngdepunktet av tjenestene sine')}
${rad('<span class="kart-ft-lev"></span>', 'Leverandør (tjenesteeier); størrelse = antall tjenester')}
${rad('<svg width="34" height="16" viewBox="0 0 34 16"><path d="M1 12 C10 2 22 2 33 6" fill="none" style="stroke: var(--accent)" stroke-width="1"></path><path d="M1 15 C10 7 22 7 33 12" fill="none" style="stroke: var(--accent)" stroke-width="3"></path></svg>', 'Pakke til tjeneste: lenken bærer tilgangene, tykkelse = antall handlinger')}
${rad('<svg width="34" height="16" viewBox="0 0 34 16"><path d="M1 8 C12 0 22 16 33 8" fill="none" style="stroke: var(--ok)" stroke-width="1.4"></path></svg>', 'Tjeneste til leverandør')}
${rad('<span class="kart-ft-rolle"><span></span></span>', 'Rolle (sekskant), plassert i tyngdepunktet av tjenestene som følger direkte av den')}
${rad('<svg width="34" height="16" viewBox="0 0 34 16"><path d="M1 12 C10 2 22 2 33 8" fill="none" style="stroke: var(--text2)" stroke-width="1.6" stroke-dasharray="5 3"></path></svg>', 'Rolle til tjeneste (regel uten pakke), stiplet')}
${rad('<span class="kart-ft-merke">Rolle</span>', 'Merkelapp når pekeren eller fokus står på en lenke; klikk eller Enter går dit')}
${rad('<span class="kart-ft-ext">' + IKON.globus + IKON.ut + '</span>', 'Ekstern adresse (nettside eller skjema i Altinn), åpnes i ny fane. Lenkene i kartet navigerer internt')}
${rad('<span class="kart-ft-hl mono">Les</span>', 'Handlinger som merker ved perlene (Vis: Handlinger)')}
${rad('<svg width="34" height="16" viewBox="0 0 34 16"><path d="M17 8h0" style="stroke: var(--kobber)" stroke-width="14" stroke-linecap="round"></path><path d="M17 8h0" style="stroke: var(--surface)" stroke-width="10" stroke-linecap="round"></path><path d="M17 8h0" style="stroke: var(--ink)" stroke-width="7" stroke-linecap="round"></path></svg>', 'Enkelttilgang: tjenesten kan delegeres enkeltvis, i tillegg til via pakker (Vis: Enkelttilganger)')}
</ul>
<p class="kart-ft-tema"><strong>Tema</strong> er vår egen inndeling: fullmaktsområdet tjenesten hører til via pakkene sine, altså området med flest av tjenestens pakker. Områdene for regnskapsfører, revisor, forretningsfører og konkursbo speiler andre områder og teller bare når tjenesten ikke har andre pakker. ${f(t.pakke)} tjenester får tema fra pakkene, ${f(t.tekst)} uten pakke får det fra enkel ordmatch av tittel, beskrivelse og nøkkelord, og ${f(t.uten)} står i «Uten tema». ${f(t.antall)} temafelt; like temaer ligger inntil hverandre. Mer om dette under <a href="#/om/datakart">Om tjenesten og dataene</a>.</p></section>`;
    return this.forklaringHtml;
  }
}

/* ---------- Oversikt: klyngeoversikten og «Hvem eier hva» (#/datakart; nettverkskartet over er skjult inntil videre) ----------
 * Klyngeoversikten er grafen fra «Velg klynge» (Kart.graf): et fullmaktsområde øverst, gruppene (pakker, leverandører eller
 * ressurstyper) side om side under, og tjenestene under gruppen sin. Grafen legges ut i sin naturlige, brede tre-form og
 * forminskes (zoom ut) så den får plass i bredden; under den nedre grensen brytes gruppene i flere rader. Den har ingen egen
 * rulling eller fast høyde: siden ruller som vanlig.
 * «Hvem eier hva» er skissen D-3: et rutenett med fullmaktsområdene som rader (det største først) og de 12
 * største tjenesteeierne pluss «andre» som kolonner. Hver celle er antall tjenester eieren har i området (nådd via minst én
 * tilgangspakke), og søylene viser omfanget per område og per eier. Oransje: tjenester som nås via flere pakker.
 * Tilstanden står i adressen: #/datakart?omrade=<id>[&u=e|y][&merk=pakke:<id>] og #/datakart?visning=eiere[&eiere=alle][&alfabetisk=eiere,omrader][&celle=<område>~<eier>].
 * Flere pakker kan markeres på én gang (en rolle: «Vis i datakart» i Ditt arbeidsområde og på en rolle i Enhetsregisteret):
 * #/datakart?[omrade=<id>&]merk=pakke:<a>&merk=pakke:<b>&merk=rolle:<c>[&fra=rolle]. merk=rolle:<id> står for alle
 * tilgangspakkene som følger av rollen. Gamle lenker med merk=rolle:hovedadministrator (den interne Altinn-rollen) eller et
 * vergemålsområde markerer tilgangspakken med samme navn. Uten omrade= åpnes området med flest av pakkene; pakkene i området markeres, og en linje over treet
 * lenker til de andre områdene pakkene ligger i (fra=rolle: «Tilgangspakkene fra rollen ligger også i: …»).
 * Gamle lenker med valgt=omrade:/pakke:/tjeneste:/eier:/rolle: (og x= med flere pakker og roller) åpner riktig område;
 * andre valgt= gir standardvisningen. */
const OV_EIERE = 12;
/** Hva en rolle i kartet er, ut fra registeret (visningskilde i kartdataene): «Rolle i Enhetsregisteret», «Rolle fra
 *  Folkeregisteret», brukertypen Selvregistrert bruker og rollene i Digitalt dødsbo. */
const rolleKildeTekst = (k) => (k === 'Enhetsregisteret' ? 'Rolle i Enhetsregisteret' : k === 'Folkeregisteret' ? 'Rolle fra Folkeregisteret'
  : k === 'Brukertype i Altinn' ? 'Brukertype i Altinn' : k === 'Domstolene / Digitalt dødsbo' ? 'Rolle i Digitalt dødsbo (domstolene)'
    : k === 'Vergemålsområde' ? 'Vergemålsområde i Vergemålsregisteret' : k && k !== 'Ukjent' ? 'Rolle · ' + k : 'Rolle');
/** Roller ArchiMate tegner som Business Role: roller i Enhetsregisteret og Privatperson (Folkeregisteret). Brukertypen
 *  Selvregistrert bruker og rollene i Digitalt dødsbo står i kartet, men ikke i ArchiMate. Vergemålsområdene til
 *  vergemålspakkene tegnes også som Business Role (kartdataene 'pv', se amModell). */
const AM_ROLLEKILDER = new Set(['Enhetsregisteret', 'Folkeregisteret']);
// fargetrinnene i rutenettet (antall tjenester i cellen)
const OV_GRENSER = [[1, 2], [3, 9], [10, 29], [30, 69], [70, Infinity]];
// korte navn på kolonnene, etter id-en til eieren (det fulle navnet står i forklaringsboblen og aria-label)
const OV_KORT = {
  'statistisk-sentralbyra': 'SSB', 'direktoratet-for-forvaltning-og-okonomistyring': 'DFØ', digitaliseringsdirektoratet: 'Digdir', 'arbeids-og-velferdsetaten-nav': 'NAV', utdanningsdirektoratet: 'Udir', 'statsforvalterens-fellestjenester': 'Statsforvalteren', 'direktoratet-for-byggkvalitet': 'DiBK', 'direktoratet-for-samfunnssikkerhet-og-beredskap': 'DSB',
};
// kortnavn som bare brukes når kolonnene er for smale til navnet, også med orddeling
const OV_TRANG = { bronnoysundregistrene: 'Brreg.' };
/* Orddeling i kolonnenavnene: myk bindestrek (U+00AD) ved sammensetningsgrensene. ENDELSER deles fra ordet foran, og
   inni (ved |) bare når kolonnen er for smal til hele endelsen (| først: endelsen deles bare fra ordet da); MIDTLEDD deles på begge sider inni et ord. */
const SHY = '\u00AD';
const ENDELSER = ['direk|toratet', 'direk|torat', 'til|synet', 'etaten', 'forval|teren', 'forval|terens', 'forvalt|ningen', 'regis|trene', 'regis|teret', 'veg|vesenet', 'vesenet', '|vesen', 'verket',
  'departe|mentet', 'kontoret', 'insti|tuttet', 'sentralen', 'banken', 'kassen', 'nemnda', 'rådet', 'kommune', 'tje|nester', 'byrået'].map((e) => [new RegExp('(?<=[\\p{L}\u00AD]{3})' + e.replace('|', '') + '(?!\\p{L})', 'giu'), e.indexOf('|')]);
const MIDTLEDD = /(?<=\p{L}{3})(bruks|sund|fylkes)(?=\p{L}{3})/giu;
const mykDel = (navn, inni) => ENDELSER.reduce((s, [re, k]) => s.replace(re, (m) => (k === 0 && !inni ? '' : SHY) + (inni && k > 0 ? m.slice(0, k) + SHY + m.slice(k) : m)), String(navn).replace(MIDTLEDD, (m) => (inni ? SHY : '') + m + SHY)).replace(/\u00AD{2,}/g, SHY);
/** Navnet som HTML: den myke bindestreken er et tomt element (tegnet settes inn av CSS), så teksten er ren for skjermlesere, søk i siden, kopiering og bilder. */
const mykHtml = (t) => t.split(SHY).map(esc).join('<span class="ov-myk"></span>');
// grafen: kolonnebredde og mellomrom som i Kart.graf. Grafen forminskes helst ikke mer enn til OV_GOD_SKALA (teksten er
// fortsatt lett å lese); trengs det mer, brytes gruppene i rader. Treet blir helst ikke smalere enn OV_MIN_KOL grupper
// side om side: på smal skjerm forminskes det heller ned mot OV_MIN_SKALA. Under OV_MIN_SKALA blir boksene for små å
// treffe (en tjeneste på én linje er 31 px høy med 10 px mellomrom: 0,6 gir 18,6 px og 6 px, så sirkler på 24 px rundt
// boksene ikke overlapper, WCAG 2.5.8); da står heller to grupper side om side, og er det for smalt for det også, ruller
// grafen vannrett.
const OV_KLISTRE = 8;   // avstanden fra toppen av vinduet til en klistret gruppe
const OV_KOL = 200, OV_GAP = 28, OV_GOD_SKALA = 0.7, OV_MIN_SKALA = 0.6, OV_MIN_KOL = 3;
const ovEnc = (v) => encodeURIComponent(v).replace(/%3A/gi, ':').replace(/%7E/gi, '~');
const ovSti = (rute, id) => '#/' + rute + '/' + encodeURIComponent(id);
const ovSammenlign = (a, b) => (a < b ? -1 : a > b ? 1 : 0);   // som Pythons sortering i skissen (tegn for tegn)

/* ---------- ArchiMate i Datakart (#/datakart?visning=archimate&utsnitt=<type>:<id>[&fane=bokser|systemer]) ----------
 * Et utsnitt (et fullmaktsområde, en tilgangspakke, en tjenesteeier, en rolle eller en tilgangsprofil) tegnes med
 * ArchiMate-notasjon i tre visninger: «Lagdelt» (forretning, applikasjon og teknologi med linjer), «Bokser» (nesting i stedet
 * for linjer) og «Systemer» (applikasjonssamarbeid: hvordan et sluttbrukersystem bruker tilgangen via en systembruker).
 * Koblingen til ArchiMate:
 *   rolle → Business Role, tilgangspakke → Contract, fullmaktsområde → Grouping, tjeneste → Application Service,
 *   tjenesteeier → Business Actor, målsystem fra tjenesteregisteret (resourceReferences, se GET /api/malsystemer):
 *   app-id → Application Component («Altinn-app org/app»), Maskinporten-scope → Application Interface; uten målsystem en grå
 *   stiplet boks «Målsystem ikke oppgitt» (ikke et element, skjules med Tilpass). Altinn Autorisasjon, Ressursregisteret og
 *   Maskinporten → Application Component, Altinn 3-plattformen → Node, systembrukeren → Business Role.
 * Bare roller i Enhetsregisteret og Privatperson (Folkeregisteret) er Business Role; Hovedadministrator er en tilgangspakke
 * (Contract) som alle andre, og den interne Altinn-rollen med samme navn er ikke i kartdataene.
 * Relasjonene: rolle–pakke assosiasjon, pakke–tjeneste assosiasjon med handlingene som
 * etikett (ArchiMate tillater ikke aggregering fra Contract til Application Service, og Archi avviser slike filer), eier–tjeneste
 * assosiasjon, app-id realiserer tjenesten, API-scope er tilordnet tjenesten, Altinn 3-plattformen (Node) betjener Autorisasjon
 * og Ressursregisteret (ikke Maskinporten, som er Digdirs egen tjeneste), området (Grouping) aggregerer pakkene.
 * Diagrammene er SVG regnet ut her fra kartdataene; den samme utregningen gir visningen (koordinatene) i Open Exchange-fila, med
 * de linjene diagrammet tegner som koblinger (Bokser har ingen). En tjenesteeier tar med alle tjenestene sine, også dem som ikke
 * ligger i noen tilgangspakke. */
const AM_W = 1360;
const AM_F = { fo: '#ffffb5', ap: '#b5ffff', te: '#c9e7b7', bgF: '#fffbe0', bgA: '#e6fbfb', bgT: '#ecf6e4', strek: '#333333', mangler: '#f4f4f4', eier: '#8a6d3b' };
// ArchiMate-ikonene øverst til høyre i boksene (16–18 px), som i skissen
const AM_IKON = {
  rolle: '<path d="M3 0h10a3 4 0 0 1 0 8H3"/><ellipse cx="3" cy="4" rx="3" ry="4"/>',
  aktor: '<circle cx="5" cy="2.5" r="2.5"/><path d="M5 5v5M1 7h8M5 10l-4 4M5 10l4 4"/>',
  kontrakt: '<rect width="16" height="11"/><path d="M0 3.5h16M0 7h16"/>',
  tjeneste: '<rect width="18" height="8" rx="4"/>',
  node: '<path d="M0 4h12v10H0zM0 4l4-4h12v10l-4 4M12 4l4-4"/>',
  komp: '<rect x="3" width="13" height="13"/><rect y="2.5" width="6" height="3"/><rect y="7.5" width="6" height="3"/>',
  grensesnitt: '<circle cx="11" cy="6" r="4.5"/><path d="M0 6h6.5"/>',
  gruppe: '<path d="M0 3h7v-3h-7zM0 3h16v9H0z"/>',
};
const AM_FANER = [['lagdelt', 'Lagdelt'], ['bokser', 'Bokser'], ['systemer', 'Systemer']];
const AM_TILPASS = [['roller', 'Roller'], ['eiere', 'Tjenesteeiere'], ['handlinger', 'Handlinger på linjene'], ['mangler', 'Manglende målsystem'], ['teknologi', 'Teknologilaget']];
const AM_TYPE = { omrade: 'Område', pakke: 'Pakke', eier: 'Tjenesteeier', rolle: 'Rolle', egen: 'Tilgangsprofil' };
// ArchiMate-typen til hvert slags element (Open Exchange Format), og navnet på norsk i tekstene
const AM_XT = { rolle: 'BusinessRole', egen: 'BusinessRole', pakke: 'Contract', omrade: 'Grouping', tjeneste: 'ApplicationService', eier: 'BusinessActor',
  app: 'ApplicationComponent', scope: 'ApplicationInterface', komp: 'ApplicationComponent', node: 'Node', aktor: 'BusinessActor', sysrolle: 'BusinessRole', eksempel: 'ApplicationComponent' };
const AM_VIS_NOKKEL = 'navigator-archimate-tilpass';
const lesAmVis = () => {
  const v = { roller: true, eiere: true, handlinger: true, mangler: true, teknologi: true };
  try { const x = JSON.parse(localStorage.getItem(AM_VIS_NOKKEL) || '{}'); for (const k of Object.keys(v)) if (typeof x[k] === 'boolean') v[k] = x[k]; } catch { /* privat modus o.l. */ }
  return v;
};
// plattformkomponentene (faste, ikke fra dataene)
const AM_PLATTFORM = {
  'k:autorisasjon': ['Altinn Autorisasjon', 'Sjekker roller, pakker og systembrukere'],
  'k:ressursregister': ['Ressursregisteret', 'Beskriver tjenestene og målsystemene'],
  'k:maskinporten': ['Maskinporten', 'Utsteder token til systemer'],
};
/** XML-id (xs:ID) for en nøkkel: «id-» og nøkkelen med alt utenom A–Z, a–z, 0–9, punktum og bindestrek kodet som _hex. */
const amXmlId = (k) => 'id-' + String(k).replace(/[^A-Za-z0-9.-]/g, (c) => '_' + [...new TextEncoder().encode(c)].map((b) => b.toString(16).padStart(2, '0')).join(''));
const amXml = (v) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
/** Omtrentlig tekstbredde (som Kart.tw) og avkorting med … så teksten får plass i boksen. */
const amBredde = (s, fs) => { let w = 0; for (const ch of s) w += ch === ' ' ? 0.26 : /[il.,:;'|!()[\]ftjrI1·]/.test(ch) ? 0.3 : /[mwMWÆ]/.test(ch) ? 0.84 : /[A-ZÆØÅ0-9«»]/.test(ch) ? 0.62 : 0.52; return w * fs * 1.1; };
const amKutt = (s, fs, maks) => { s = String(s || ''); if (amBredde(s, fs) <= maks) return s; let t = s; while (t.length > 1 && amBredde(t + '…', fs) > maks) t = t.slice(0, -1); return t.trimEnd() + '…'; };
/** Teksten delt på to linjer (ord for ord); den andre linjen avkortes med … når den ikke får plass. */
const amDel = (s, fs, maks) => {
  const ord = String(s || '').split(' '); let l1 = '';
  while (ord.length && amBredde((l1 ? l1 + ' ' : '') + ord[0], fs) <= maks) l1 = (l1 ? l1 + ' ' : '') + ord.shift();
  if (!l1) return [amKutt(s, fs, maks), ''];
  return [l1, amKutt(ord.join(' '), fs, maks)];
};
const amListe = (a) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' og ' + a[a.length - 1] : a.join(''));
const amTall = (n, en, flere) => n + ' ' + (n === 1 ? en : flere);
/** Linjene i et diagram: stien, med en etikett (x, y, tekst) og typen (strek og pilhode). */
function amSti(x1, y1, x2, y2, kurve = true) {
  if (!kurve || Math.abs(x1 - x2) < 1) return `M${r1(x1)} ${r1(y1)} L${r1(x2)} ${r1(y2)}`;
  const my = (y1 + y2) / 2;
  return `M${r1(x1)} ${r1(y1)} C${r1(x1)} ${r1(my)} ${r1(x2)} ${r1(my)} ${r1(x2)} ${r1(y2)}`;
}
const r1 = (v) => Math.round(v * 10) / 10;

/** Tomt diagram: lagene, rammene, boksene, linjene og løse tekster, i rekkefølgen de tegnes. */
function amNy() { return { W: AM_W, H: 0, lag: [], rammer: [], bokser: [], linjer: [], tekster: [], forklaring: '' }; }

export class Oversikt {
  /** rot: elementet visningene tegnes i. opt: { for; meld(tekst); endret(); rapport(knapp): «Skriv ut og last ned» (app.js);
   *  enk: { tekst, svg, merke } for «E» i treet og etter navnene i listene; lukkBoble() } */
  constructor(rot, data, opt) {
    this.rot = rot;
    this.opt = opt || {};
    this.K = new Kart(data, { for: this.opt.for });
    this.K.leggTilNivaaer();
    this.hel = lesHelBredde();
    this.rot.classList.toggle('hel-bredde', this.hel);
    // mk: én markering ('p:', 'e:', 's:' eller 'g:<gruppe>'); mm: flere pakker ('p:' og 'r:', en rolle står for pakkene sine);
    // fra: 'rolle' når mm er pakkene til en rolle
    // fold: gruppene som er foldet ut i treet, [nokkel fra klyngeGrupper, antall tjenester] («+ N flere»)
    // liste: gruppen (nokkel) som er listet ved siden av treet («Vis alle N i listen»)
    // ArchiMate: ut = utsnittet ('pakke:<id>', 'omrade:<id>', 'eier:<id>', 'rolle:<id>' eller 'egen:<id>'), fane = diagrammet;
    // em = markeringen i «Hvem eier hva» ('omrade:<id>' eller 'eier:<id>'); egen = den egne rollen mm står for (klyngeoversikten)
    this.S = { vis: 'klynge', ti: -1, ui: 'p', mk: '', mm: [], fra: '', celle: '', liste: '', fold: [], ut: '', fane: 'lagdelt', em: '', egen: '' };
    this.amVis = lesAmVis();   // Tilpass-valgene i ArchiMate (huskes i nettleseren)
    this.apen = '';            // menyen som er åpen i panelhodet: 'tilpass', 'last' eller ''
    this.egne = null;          // de egne rollene (når brukeren er logget inn)
    this.mal = null;           // målsystemene (GET /api/malsystemer)
    this.gl = { q: '', s: 'navn' };   // søket og sorteringen i listen
    this.hv = null;   // det pekeren eller fokus står på i grafen: { g } eller { s }
    this.lyttere();
    this.hentEgne();
    if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(() => { if (this.rot.isConnected) this.tegnGraf(); });
  }
  // ---------- offentlige metoder for app.js ----------
  hash() { return this.hashFor(this.S); }
  /** Ny tilstand fra adressen (lenke, Tilbake, delt lenke). Adressen skrives om til sin faste form. */
  settHash(q) {
    this.S = this.lesHash(q);
    // Pekeren fra et tidligere besøk gjelder ikke lenger: grafen ble tatt ut av siden uten «mouseout», og ellers
    // ville den gamle fremhevingen skjule det lenken ba om å markere.
    this.hv = null;
    this.tegn();
    this.skrivHash(false);
  }
  settFiltre(f) {
    this.K.settFiltre(f, true);
    this.rmemo = null;
    const ut0 = this.S.ut, navn0 = (this.utInfo(ut0) || {}).navn;
    this.S = this.gyldig(Object.assign({}, this.S, { notis: null }));
    // ArchiMate: utsnittet passer ikke med «Data for» lenger. Forklaringen sier det (ikke «lenken»), også når adressen leses
    // på nytt etterpå (settHash i app.js)
    this.filtNotis = null;
    if (ut0 && this.S.ut !== ut0) {
      const ny = this.utInfo(this.S.ut);
      this.filtNotis = { ut: ut0, notis: { navn: '', tekst: `«${navn0 || ut0}» har ingen tilgangspakker eller tjenester som passer med «Data for» i Innstillinger. Diagrammet viser ${ny ? (ny.typeNavn || AM_TYPE[ny.type] || '').toLowerCase() + ' ' + ny.navn : 'standardutsnittet'} i stedet.` } };
      if (this.S.vis === 'archimate') this.S.notis = this.filtNotis.notis;
    }
    this.tegn();
    this.skrivHash(false);
  }
  /** Siden for et fullmaktsområde, eller for et nivå over områdene (Privatperson, Innbygger …). */
  omrSti(ti) { const id = this.K.D.id.th[ti]; return this.K.niva[ti] ? '#/omrader?gruppe=' + ovEnc(id) : ovSti('omrade', id); }
  /** Hva klyngeoversikten er delt inn etter: et nivå over områdene deles i fullmaktsområder der et område deles i pakker. */
  inndeling() { const S = this.S; return S.ui === 'e' ? 'leverandør' : S.ui === 'y' ? 'ressurstype' : this.K.niva[S.ti] ? 'fullmaktsområde' : 'pakke'; }
  /** Adressen i listevisningen for det som vises: den markerte pakken, tjenesteeieren eller tjenesten, ellers området. */
  listeHref() {
    const S = this.S, D = this.K.D;
    if (S.vis === 'archimate') { const M = this.amModell(S.ut); return M.ok ? M.utforsk : '#/'; }
    if (S.vis !== 'klynge' || S.ti < 0) return '#/';
    if (S.mm.length) {
      // én rolle: rollen; ellers pakken når bare én av pakkene ligger i området, og ellers området
      if (S.mm.length === 1 && S.mm[0][0] === 'r') return ovSti('rolle', D.id.r[Number(S.mm[0].slice(2))]);
      const her = this.pakkerHer();
      return her.length === 1 ? ovSti('pakke', D.id.p[her[0]]) : ovSti('omrade', D.id.th[S.ti]);
    }
    const t = S.mk[0], i = Number(S.mk.slice(2));
    if (t === 'p') return ovSti('pakke', D.id.p[i]);
    if (t === 'e') return ovSti('eier', D.id.e[i]);
    if (t === 's') return ovSti('tjeneste', D.id.s[i]);
    return this.omrSti(t === 't' ? i : S.ti);
  }
  /** «Standard bredde» (false) eller «Hele bredden» (true). Samme valg som for nettverkskartet. */
  settBredde(hel, stille) {
    hel = !!hel;
    if (hel === this.hel) return;
    this.hel = hel;
    try { localStorage.setItem(BREDDE_NOKKEL, hel ? '1' : '0'); } catch { /* privat modus o.l. */ }
    this.rot.classList.toggle('hel-bredde', hel);
    this.tegn();
    if (stille) return;
    const b = this.rot.querySelector('[data-ov-bredde]'); if (b) b.focus();
    this.meld(hel ? 'Figurene bruker hele bredden i vinduet.' : 'Figurene bruker standard bredde.');
  }
  fjern() { window.removeEventListener('scroll', this.vedRull); if (this.ro) this.ro.disconnect(); window.removeEventListener('resize', this.vedResize); document.removeEventListener('pointerdown', this.vedPeker); clearTimeout(this.rTimer); }
  /** Bytter visning. «Vis for» følger med der det gir mening: ArchiMate tegner det klyngeoversikten viser (og omvendt), og en
   *  tjenesteeier eller et område markeres i «Hvem eier hva». */
  byttVisning(ny) {
    const S = this.S;
    this.apen = ''; this.vf = null;
    if (ny === 'archimate') this.gaa({ vis: ny, ut: (S.vis === 'eiere' ? S.em : this.utFraKlynge(S)) || S.ut, celle: '', liste: '' }, true);
    else if (ny === 'eiere') this.gaa({ vis: ny, em: this.emFra(S.vis === 'archimate' ? S.ut : this.utFraKlynge(S), S.vis === 'archimate'), liste: '' }, true);
    else {
      const f = S.vis === 'archimate' ? S.ut : S.em;
      if (!(f && f !== this.utFraKlynge(S) && this.visKlynge(f))) this.gaa({ vis: 'klynge', celle: '' }, true);
    }
    this.meld(ny === 'eiere' ? 'Viser Hvem eier hva.' : ny === 'archimate' ? 'Viser ArchiMate.' : 'Viser klyngeoversikten.');
  }
  /** Merker navnet på en tjeneste som norsk når det mangler på språket som vises. */
  no(si) { return this.opt.paaNorsk(this.K.D.id.s[si]) ? ' lang="no"' : ''; }
  meld(t) { if (this.opt.meld) this.opt.meld(t); }
  /** Det «Hvem eier hva» kan markere for et utsnitt: en tjenesteeier (kolonnen) eller et område (raden). En pakke gir området
   *  sitt, en rolle eller egen rolle området når alle pakkene ligger i ett område. Fra klyngeoversikten markeres ikke området
   *  alene (det er alltid valgt der). */
  emFra(ut, medOmrade) {
    const K = this.K, D = K.D, j = String(ut || '').indexOf(':'); if (j < 1) return '';
    const type = ut.slice(0, j), id = ut.slice(j + 1);
    if (type === 'eier') return ut;
    if (type === 'omrade') return medOmrade ? ut : '';
    let pis = [];
    if (type === 'pakke') { const pi = K.IX.p.get(id); if (pi != null) pis = [pi]; }
    else if (type === 'rolle' || type === 'egen') { const M = this.amModell(ut); if (M.ok) pis = M.pakker.map((p) => p.pi); }
    const om = [...new Set(pis.map((pi) => D.p[pi][6]))];
    return om.length === 1 && K.valid('t:' + om[0]) ? 'omrade:' + D.id.th[om[0]] : '';
  }

  // ---------- adressen ----------
  lesHash(q) {
    const K = this.K, D = K.D, kv = {}, alle = {};
    String(q || '').replace(/^[#?]/, '').split('&').forEach((x) => { const j = x.indexOf('='); if (j > 0) { try { const k = x.slice(0, j), v = decodeURIComponent(x.slice(j + 1)); kv[k] = v; (alle[k] = alle[k] || []).push(v); } catch { /* ugyldig koding */ } } });
    const vis = kv.visning === 'eiere' || kv.visning === 'archimate' ? kv.visning : 'klynge', S0 = this.S || {};
    const S = { vis, ti: -1, ui: /^[pey]$/.test(kv.u || '') ? kv.u : 'p', mk: '', mm: [], fra: kv.fra === 'rolle' ? 'rolle' : '', celle: kv.celle || '', liste: kv.liste || '',
      fold: (alle.fold || []).map((x) => { const j = x.lastIndexOf(':'); return j > 0 ? [x.slice(0, j), Number(x.slice(j + 1))] : [x, FOLD_N]; }),
      // utsnittet i ArchiMate huskes når en annen visning vises; fanen står i adressen (Lagdelt uten fane=)
      ut: vis === 'archimate' ? kv.utsnitt || S0.ut || '' : S0.ut || '', fane: AM_FANER.some((f) => f[0] === kv.fane) ? kv.fane : 'lagdelt',
      em: vis === 'eiere' ? (alle.merk || []).find((x) => /^(omrade|eier):/.test(x)) || '' : '', egen: kv.egen || '', alle: vis === 'eiere' ? kv.eiere === 'alle' : !!S0.alle,
      az: vis === 'eiere' ? ['eiere', 'omrader'].filter((x) => String(kv.alfabetisk || '').split(',').includes(x)).join() : S0.az || '' };
    if (vis !== 'klynge') {
      // «Hvem eier hva» og ArchiMate: klyngeoversiktens tilstand står urørt (merk= gjelder visningen som vises)
      Object.assign(S, { ti: S0.ti >= 0 ? S0.ti : -1, ui: S0.ui || 'p', mk: S0.mk || '', mm: S0.mm || [], fra: S0.fra || '', egen: S0.egen || '', liste: '', fold: S0.fold || [] });
      const G = this.gyldig(S);
      G.notis = vis === 'archimate' && kv.utsnitt && G.ut !== kv.utsnitt
        ? (this.filtNotis && this.filtNotis.ut === kv.utsnitt ? this.filtNotis.notis : this.amIkkeRolleNotis(kv.utsnitt)
          || { navn: '', tekst: 'Utsnittet i lenken finnes ikke i dataene eller vises ikke med innstillingene dine. Diagrammet viser standardutsnittet.' }) : null;
      return G;
    }
    // en ukjent omrade= gir standardområdet (det markerte vises bare om det hører til der)
    if (kv.omrade != null) { const i = K.IX.th.get(kv.omrade); S.ti = i != null ? i : this.standardOmrade(); }
    // uten omrade= i adressen: området det markerte hører til
    const utenOmr = kv.omrade == null;
    // gamle lenker til «roller» som er tilgangspakker (den interne Hovedadministrator-rollen, vergemålsområdene): pakken
    const omd = (x) => { const m = /^rolle:(.+)$/.exec(x || ''); if (!m || K.IX.r.has(m[1])) return x;
      return K.IX.p.has(m[1]) ? 'pakke:' + m[1] : K.IX.p.has('vergemal-' + m[1]) ? 'pakke:vergemal-' + m[1] : x; };
    const valgt = K.fraId(omd(kv.valgt)), merk = (alle.merk || []).map((x) => K.fraId(omd(x))).filter(Boolean);
    // det lenken peker på, men som ikke finnes i kartdataene (gammel lenke, feil id, eller en rolle uten pakker og tjenester)
    const ukjent = [kv.valgt, ...(alle.merk || [])].filter((x) => x && !K.fraId(omd(x)));
    // gamle lenker (og «Vis i datakart» andre steder): valgt=pakke:/rolle: med x= (flere pakker og roller) markerer dem alle
    if (/^[pr]:/.test(valgt)) merk.unshift(valgt, ...String(kv.x || '').split(',').map((x) => K.fraId(x)).filter(Boolean));
    const pr = merk.filter((k, j) => /^[pr]:/.test(k) && merk.indexOf(k) === j);
    // pakker kan bare markeres når området er delt inn etter pakke: merk=pakke:/rolle: vinner over u=e|y i adressen
    if (pr.length && this.flerePakker(pr).length) S.ui = 'p';
    if (pr.length) {
      // pakker og roller: alle markeres (én pakke uten rolle blir en vanlig markering i gyldig)
      S.mm = pr;
      if (pr.some((k) => k[0] === 'r')) S.fra = 'rolle';
      if (utenOmr) S.ti = this.omradeFor(pr);
    } else {
      const m = merk.find((k) => /^[est]:/.test(k)) || '', v = m || (/^[tse]:/.test(valgt) ? valgt : '');
      if (m) S.mk = m;
      if (utenOmr && v) {
        const t = v[0], i = Number(v.slice(2));
        // flest i området: tjenestene telles én gang hver, i temaet sitt (området med flest av tjenestens pakker, der områdene
        // som speiler andre bare teller når tjenesten ikke har andre pakker); er temaet skjult, teller områdene til pakkene
        const pk = (si) => K.sPf[si].map((x) => x[0]);
        const flest = (sv) => { const n = {}; sv.forEach((si) => { const a = D.s.t[si], ps = pk(si); if (a > 0 && K.valid('t:' + a)) n[a] = (n[a] || 0) + 1; else ps.forEach((pi) => { const b = D.p[pi][6]; if (K.valid('t:' + b)) n[b] = (n[b] || 0) + 1 / ps.length; }); });
          const best = Object.keys(n).map(Number).sort((a, b) => n[b] - n[a] || a - b)[0]; return best == null ? -1 : best; };
        if (t === 't') S.ti = i;
        else if (t === 's') { S.ti = flest([i]); S.mk = v; }
        else if (t === 'e') {
          // tjenesteeieren: området der den har flest tjenester i pakker, underinndelt etter leverandør
          const best = flest(K.eS[i].filter((si) => pk(si).length));
          if (best >= 0) { S.ti = best; if (!kv.u) S.ui = 'e'; S.mk = v; }
        }
      }
    }
    const onsket = S.mm.length ? S.mm.slice() : S.mk;
    // uten område i adressen: det som sist ble vist (byttet fra «Hvem eier hva»), ellers standard
    if (S.ti < 0 && utenOmr && this.S && this.S.ti >= 0 && kv.valgt == null && !merk.length) { S.ti = this.S.ti; if (kv.u == null) S.ui = this.S.ui; }
    const G = this.gyldig(S);
    G.notis = this.notisFor(onsket, G) || this.ukjentNotis(ukjent);
    return G;
  }
  /** Det lenken ba om, men som ikke kan markeres i klyngeoversikten (tjeneste uten fullmaktsområde, rolle uten pakker …):
   *  { navn, tekst } til linjen over treet, ellers null. Linjen står til neste valg i oversikten. */
  notisFor(onsket, S) {
    const K = this.K, D = K.D;
    if (Array.isArray(onsket) && onsket.length === 1 && onsket[0][0] === 'p') onsket = onsket[0];
    if (Array.isArray(onsket)) {
      if (S.mm.length || S.mk) return null;
      const r = onsket.filter((k) => k[0] === 'r'), navn = r.length === 1 && onsket.length === 1 ? K.rn[Number(r[0].slice(2))] : '';
      if (r.length) return { navn, tekst: S.ti >= 0 && this.flerePakker(r).length === 0 && r.some((k) => (K.rS[Number(k.slice(2))] || []).some(([si]) => D.s.t[si] === S.ti))
        ? 'Ingen tilgangspakker som vises, følger av rollen, så ingenting er markert. Området er det med flest av tjenestene som følger direkte av rollen.'
        : 'Ingen tilgangspakker som vises, følger av rollen, så ingenting er markert.' };
      return { navn: '', tekst: 'Tilgangspakkene vises ikke med innstillingene dine, så ingenting er markert.' };
    }
    if (!onsket || onsket === S.mk) return null;
    const t = onsket[0], i = Number(onsket.slice(2));
    if (t === 's') return { navn: K.SF[i], tekst: 'Tjenesten står ikke i noe fullmaktsområde som vises, og kan ikke markeres i klyngeoversikten.' };
    if (t === 'e') return { navn: D.e[i][0], tekst: 'Tjenesteeieren har ingen tjenester i tilgangspakker som vises, og kan ikke markeres i klyngeoversikten.' };
    if (t === 'p') return { navn: K.pn[i], tekst: 'Tilgangspakken ligger ikke i dette fullmaktsområdet eller vises ikke med innstillingene dine, så den er ikke markert.' };
    return null;
  }
  /** Linjen over treet når lenken peker på noe som ikke finnes i kartdataene (valgt=/merk= med ukjent id), ellers null. */
  ukjentNotis(ukjent) {
    if (!ukjent.length) return null;
    const TYPE = { pakke: 'Tilgangspakken', rolle: 'Rollen', tjeneste: 'Tjenesten', eier: 'Tjenesteeieren', omrade: 'Fullmaktsområdet' };
    const navn = ukjent.map((x) => { const j = x.indexOf(':'), t = j > 0 ? TYPE[x.slice(0, j)] : ''; return t ? t + ' «' + x.slice(j + 1) + '»' : '«' + x + '»'; }).join(', ');
    return { navn, tekst: 'Finnes ikke i dataene for Figurer, eller gir verken tilgangspakker eller tjenester der, og er derfor ikke markert. Lenken kan være gammel.' };
  }
  /** Pakkene (indekser) som en markering med flere pakker står for (mm: 'p:<i>' og 'r:<i>'; en rolle står for pakkene
   *  den gir), i rekkefølgen i adressen. Bare pakker med tjenester som «Data for» viser. */
  flerePakker(mm) {
    const K = this.K, D = K.D, ut = [], sett = new Set();
    const legg = (pi) => { if (!sett.has(pi) && K.valid('p:' + pi) && K.valid('t:' + D.p[pi][6])) { sett.add(pi); ut.push(pi); } };
    (mm || []).forEach((k) => { const i = Number(k.slice(2)); if (k[0] === 'p') legg(i); else if (k[0] === 'r') (K.rPf[i] || []).forEach(legg); });
    return ut;
  }
  /** De markerte pakkene som ligger i området som vises. */
  pakkerHer() { const D = this.K.D; return this.flerePakker(this.S.mm).filter((pi) => D.p[pi][6] === this.S.ti); }
  /** Området med flest av pakkene (likt: flest av pakkene som er nevnt direkte, så den først nevnte). En rolle uten pakker:
   *  området med flest av tjenestene rollen gir. -1 når ingenting passer. */
  omradeFor(mm) {
    const K = this.K, D = K.D, ps = this.flerePakker(mm), n = new Map(), dir = new Map(), forst = new Map();
    const direkte = new Set(mm.filter((k) => k[0] === 'p').map((k) => Number(k.slice(2))));
    ps.forEach((pi, j) => { const t = D.p[pi][6]; n.set(t, (n.get(t) || 0) + 1); if (direkte.has(pi)) dir.set(t, (dir.get(t) || 0) + 1); if (!forst.has(t)) forst.set(t, j); });
    if (!n.size) mm.filter((k) => k[0] === 'r').forEach((k) => (K.rS[Number(k.slice(2))] || []).forEach(([si]) => { const t = D.s.t[si]; if (t > 0 && K.valid('t:' + t)) { n.set(t, (n.get(t) || 0) + 1); if (!forst.has(t)) forst.set(t, si); } }));
    const best = [...n.keys()].sort((a, b) => n.get(b) - n.get(a) || (dir.get(b) || 0) - (dir.get(a) || 0) || forst.get(a) - forst.get(b))[0];
    return best == null ? -1 : best;
  }
  /** Retter tilstanden etter dataene og «Data for»: ukjent eller skjult område gir standardområdet, ugyldig markering fjernes. */
  gyldig(S0) {
    const K = this.K, D = K.D, S = Object.assign({ mm: [], fra: '' }, S0);
    // flere pakker: bare med underinndeling etter pakke, og bare når noen av dem vises; én pakke uten rolle er en vanlig markering
    if (S.mm.length && (S.ui !== 'p' || !this.flerePakker(S.mm).length)) S.mm = [];
    if (!(S.ti > 0) || !K.valid('t:' + S.ti)) {
      const t = S.mm.length ? this.omradeFor(S.mm) : -1;
      S.ti = t > 0 && K.valid('t:' + t) ? t : this.standardOmrade(); if (S0.ti !== S.ti) S.mk = '';
    }
    if (K.niva[S.ti]) S.mm = [];   // et nivå er delt i områder, ikke pakker
    if (S.mm.length === 1 && S.mm[0][0] === 'p') { S.mk = S.mm[0]; S.mm = []; }
    if (S.mm.length) S.mk = ''; else S.fra = '';
    if (S.mk) {
      const t = S.mk[0], i = Number(S.mk.slice(2)), liste = S.ti >= 0 ? this.omrListe(S.ti) : [];
      const ok = t === 'p' ? S.ui === 'p' && !K.niva[S.ti] && K.aPf[S.ti].indexOf(i) >= 0 && D.p[i][4].length > 0
        : t === 't' ? S.ui === 'p' && !!K.niva[S.ti] && K.niva[S.ti].includes(i) && K.valid(S.mk)
        : t === 'e' ? S.ui === 'e' && liste.some((si) => D.s.e[si] === i)
          : t === 's' ? liste.indexOf(i) >= 0 : t === 'g';
      if (!ok) S.mk = '';
    }
    if (S.celle && !this.finnCelle(S.celle, S.alle)) S.celle = '';
    if (S.liste && (S.vis !== 'klynge' || !this.listeGruppe(S))) S.liste = '';
    // utfoldede grupper: bare grupper i området, hver gruppe én gang, i hele porsjoner og ikke mer enn gruppen har
    if (S.fold && S.fold.length) {
      const gs = S.ti >= 0 ? K.klyngeGrupper(S.ti, S.ui, this.omrListe(S.ti)) : [], sett = new Set();
      S.fold = S.fold.map(([nk, n]) => { const g = gs.find((x) => x.nokkel === nk); if (!g || sett.has(nk)) return null; sett.add(nk);
        return [nk, FOLD_N * Math.max(1, Math.min(Math.ceil(g.sv.length / FOLD_N), Math.ceil(n / FOLD_N) || 1))]; }).filter(Boolean);
    } else S.fold = [];
    if (!S.mm.length) S.egen = '';
    if (S.em && (!this.utInfo(S.em) || K.niva[K.IX.th.get(S.em.replace(/^omrade:/, ''))])) S.em = '';
    if (!AM_FANER.some((f) => f[0] === S.fane)) S.fane = 'lagdelt';
    if (S.vis === 'archimate' && !this.amModell(S.ut).ok) S.ut = this.standardUt(S);
    return S;
  }
  standardOmrade() {
    const K = this.K, D = K.D; let best = -1, bn = -1;
    for (let k = 1; k < D.th.length; k++) { if (K.niva[k] || !K.valid('t:' + k)) continue; const n = this.omrN(k); if (n > bn) { bn = n; best = k; } }
    return best;
  }
  hashFor(S) {
    const K = this.K, D = K.D, p = [];
    if (S.vis === 'eiere') { p.push('visning=eiere'); if (S.alle) p.push('eiere=alle'); if (S.az) p.push('alfabetisk=' + S.az); if (S.em) p.push('merk=' + ovEnc(S.em)); if (S.celle) p.push('celle=' + ovEnc(S.celle)); return p.join('&'); }
    if (S.vis === 'archimate') { p.push('visning=archimate'); if (S.ut) p.push('utsnitt=' + ovEnc(S.ut)); if (S.fane && S.fane !== 'lagdelt') p.push('fane=' + S.fane); return p.join('&'); }
    if (S.ti >= 0) p.push('omrade=' + ovEnc(D.id.th[S.ti]));
    if (S.ui !== 'p') p.push('u=' + S.ui);
    if (S.mm && S.mm.length) { S.mm.forEach((k) => { const id = K.tilId(k); if (id) p.push('merk=' + ovEnc(id)); }); if (S.fra) p.push('fra=' + S.fra); if (S.egen) p.push('egen=' + ovEnc(S.egen)); }
    else if (S.mk && S.mk[0] !== 'g') { const id = K.tilId(S.mk); if (id) p.push('merk=' + ovEnc(id)); }
    (S.fold || []).forEach(([nk, n]) => p.push('fold=' + ovEnc(nk) + ':' + n));
    if (S.liste) p.push('liste=' + ovEnc(S.liste));
    return p.join('&');
  }
  skrivHash(push) {
    const mal = '#/datakart' + (this.hash() ? '?' + this.hash() : '');
    if (!/^#\/datakart(\?|$)/.test(adr.naa()) || adr.naa() === mal) return;
    adr.skriv(mal, { nytt: !!push });
    if (this.opt.endret) this.opt.endret();
  }
  /** Nytt valg. ny = egen visning (nytt punkt i nettleserens historikk, så Tilbake virker); ellers skrives adressen bare om. */
  gaa(patch, ny) {
    // et annet område eller en annen underinndeling har andre grupper: ingen er foldet ut
    const annet = ['ti', 'ui'].some((k) => k in patch && patch[k] !== this.S[k]);
    this.S = this.gyldig(Object.assign({}, this.S, { notis: null }, annet ? { fold: [] } : null, patch));
    this.hv = null;
    this.tegn();
    this.skrivHash(!!ny);
  }

  // ---------- data ----------
  /** Tjenestene i fullmaktsområdet: i pakkene i området (også dem pakken bare lister uten regel, som er koblet til pakken
   *  i kartdataene), og uten pakke med området som tema (K.aTx). Samme utvalg som pakkesidene teller. */
  omrListe(ti) {
    const K = this.K, D = K.D, l = new Set(K.aTx[ti]);
    K.aPf[ti].forEach((pi) => D.p[pi][4].forEach((si) => l.add(si)));
    return [...l];
  }
  /** Antall tjenester i fullmaktsområdet (som omrListe), til velgeren og standardområdet. */
  omrN(ti) {
    const K = this.K;
    if (!this.nmemo || this.nmemo.fv !== K.fv) this.nmemo = { fv: K.fv, n: new Map() };
    if (!this.nmemo.n.has(ti)) this.nmemo.n.set(ti, this.omrListe(ti).length);
    return this.nmemo.n.get(ti);
  }
  /** Rutenettet i «Hvem eier hva», regnet ut som i skissen (d3_rutenett.py) fra kartdataene, med «Data for».
   *  En tjeneste regnes med når en pakke gir den: med en regel eller fordi pakken lister den («Uten regel»); begge er
   *  koblinger mellom pakken og tjenesten i kartdataene (verktoy/kartlayout.php, pakkekoblinger()).
   *  alle: hver eier har sin egen kolonne; ellers de 12 største og «Andre». az: 'eiere' og/eller 'omrader' står alfabetisk. */
  rutenett(alle = !!(this.S && this.S.alle), az = (this.S && this.S.az) || '') {
    const K = this.K, D = K.D;
    if (this.rmemo && this.rmemo.fv === K.fv && this.rmemo.alle === alle && this.rmemo.az === az) return this.rmemo.v;
    const pk = new Array(K.N), flere = new Uint8Array(K.N), omS = new Map(), eS = new Map();
    let tot = 0, nfl = 0;
    for (let si = 0; si < K.N; si++) {
      const ps = [...new Set(K.sPf[si].map((x) => x[0]))]; if (!ps.length) continue;
      pk[si] = ps; tot++; if (ps.length > 1) { flere[si] = 1; nfl++; }
      ps.forEach((pi) => { const t = D.p[pi][6]; if (!omS.has(t)) omS.set(t, new Set()); omS.get(t).add(si); });
      const e = D.s.e[si]; if (!eS.has(e)) eS.set(e, []); eS.get(e).push(si);
    }
    const eNavn = (e) => (e >= 0 ? D.e[e][0] : 'Ukjent eier');
    const eiere = [...eS.keys()].sort((a, b) => eS.get(b).length - eS.get(a).length || ovSammenlign(eNavn(a), eNavn(b)));
    const maks = alle ? eiere.length : OV_EIERE, topp = eiere.slice(0, maks), andre = eiere.slice(maks);
    const kol = topp.map((e) => ({ navn: OV_KORT[D.id.e[e]] || K.cut(eNavn(e).replace(/^(?:The )?(?:Norwegian )?(?=\p{Lu})/u, ''), 34), trang: OV_TRANG[D.id.e[e]] || '', full: eNavn(e), id: e >= 0 ? D.id.e[e] : null, nokkel: e >= 0 ? D.id.e[e] : 'ukjent', eiere: [e] }));
    if (az.includes('eiere')) kol.sort((a, b) => a.navn.localeCompare(b.navn, 'nb'));   // etter navnet i kolonnen; «Andre» står sist
    if (andre.length) kol.push({ navn: 'Andre (' + andre.length + ')', full: 'Andre tjenesteeiere (' + andre.length + ')', id: null, nokkel: 'andre', eiere: andre, andre: true });
    const kolAv = new Map(); kol.forEach((c, j) => c.eiere.forEach((e) => kolAv.set(e, j)));
    const om = [...omS.keys()].sort((a, b) => (az.includes('omrader') ? D.th[a][0].localeCompare(D.th[b][0], 'nb') : 0) || omS.get(b).size - omS.get(a).size || ovSammenlign(D.th[a][0], D.th[b][0]));
    const rad = om.map((t) => ({ navn: D.th[t][0], id: D.id.th[t], nokkel: D.id.th[t], omr: [t], sv: omS.get(t) }));
    rad.forEach((r) => {
      r.n = r.sv.size; r.nf = 0; r.celler = kol.map(() => ({ n: 0, nf: 0, sv: [] }));
      r.sv.forEach((si) => { const c = r.celler[kolAv.get(D.s.e[si])]; c.n++; c.sv.push(si); if (flere[si]) { c.nf++; r.nf++; } });
    });
    kol.forEach((c) => { c.n = 0; c.nf = 0; c.eiere.forEach((e) => eS.get(e).forEach((si) => { c.n++; if (flere[si]) c.nf++; })); });
    const v = { tot, nfl, kol, rad, pk, flere, eiere: eiere.length, omrader: om.length, eN: (e) => eS.get(e).length, eNavn, radMaks: Math.max(1, ...rad.map((r) => r.n)), kolMaks: Math.max(1, ...kol.map((c) => c.n)) };
    this.rmemo = { fv: K.fv, alle, az, v };
    return v;
  }
  /** celle = '<område-id|andre>~<eier-id|ukjent|andre>' → { r, c, rad, kol } eller null */
  finnCelle(celle, alle) {
    const j = String(celle || '').lastIndexOf('~'); if (j < 0) return null;
    const R = this.rutenett(alle), a = celle.slice(0, j), b = celle.slice(j + 1);
    const r = R.rad.findIndex((x) => x.nokkel === a), c = R.kol.findIndex((x) => x.nokkel === b);
    return r >= 0 && c >= 0 && R.rad[r].celler[c].n > 0 ? { r, c, rad: R.rad[r], kol: R.kol[c] } : null;
  }

  // ---------- tegning ----------
  tegn() {
    if (!this.rot.isConnected) return;
    if (this.S.vis === 'archimate') this.hentMal();
    if (this.opt.lukkBoble) this.opt.lukkBoble();
    const iNode = this.rot.contains(document.activeElement) && document.activeElement.closest('.am-lenke');
    if (this.glNk !== this.S.liste) { this.glNk = this.S.liste; this.gl = { q: '', s: 'navn' }; }
    morfInn(this.rot, this.html());
    const gq = this.rot.querySelector('#ov-gl-sok'), gs = this.rot.querySelector('#ov-gl-sort');
    if (gq && gq.value !== this.gl.q) gq.value = this.gl.q;
    if (gs && gs.value !== this.gl.s) gs.value = this.gl.s;
    this.tegnGraf();
    this.rullTegn();
    // en eier markert med «Vis for» rulles inn i synet, én gang per markering
    const nk = this.S.vis === 'eiere' && this.S.alle ? this.S.em : '';
    if (nk && nk !== this.emRullet) { const b = this.eierBredde(), th = this.rot.querySelector('th.ov-kol.ov-merket'); if (b && th) b.r.scrollLeft = th.offsetLeft - b.v - (b.syn - th.offsetWidth) / 2; }
    this.emRullet = nk;
    // noden med fokus er borte i det nye utsnittet: overskriften tar over, ellers starter Tab på nytt øverst (WCAG 2.4.3)
    if (iNode && !this.rot.contains(document.activeElement)) { const t = this.rot.querySelector('#ov-am-t'); if (t) t.focus({ preventScroll: true }); }
  }
  /** Kolonnenavnene i «Hvem eier hva» etter bredden på kolonnene: 11,5 px, så 11 px, så kortnavn (OV_TRANG) eller tettere
   *  orddeling, og til slutt … på ord som likevel ikke får plass. Boblen med det fulle navnet er på kolonnene der det ikke står helt. */
  tilpassTitler() {
    const tab = this.rot.querySelector('.ov-rutenett'); if (!tab) return;
    tab.classList.toggle('ov-smal', tab.parentElement.clientWidth < 1120);
    const navn = [...tab.querySelectorAll('.ov-kol-navn')], over = (n) => n.scrollWidth > n.clientWidth;
    const sett = (n, t) => { const h = mykHtml(t); if (n.innerHTML !== h) n.innerHTML = h; };
    navn.forEach((n) => sett(n, n.dataset.navn));
    tab.classList.remove('ov-liten');
    if (navn.some(over)) tab.classList.add('ov-liten');
    for (const n of navn) {
      if (over(n)) sett(n, n.dataset.trang);
      const u = n.parentElement, full = u.dataset.full;
      if (n.textContent !== full || over(n)) u.dataset.boble = full; else delete u.dataset.boble;
      // «Andre» er ikke en lenke: uten eget tabulatorstopp ville boblen bare vært for mus
      if (u.matches('.ov-kol-boks')) { if (u.dataset.boble) { u.tabIndex = 0; u.setAttribute('role', 'img'); u.setAttribute('aria-label', full); } else ['tabindex', 'role', 'aria-label'].forEach((a) => u.removeAttribute(a)); }
    }
  }
  /** Rullefeltet i «Hvem eier hva»: r (elementet), v og h (bredden på de faste kolonnene) og syn (bredden eierne vises i). */
  eierBredde() {
    const r = this.rot.querySelector('.ov-rull:has(> .ov-rutenett)'), th = r && r.querySelector('tbody th.ov-rad'), sum = r && r.querySelector('.ov-kol-sum'); if (!th) return null;
    const v = th.offsetWidth + 2, h = getComputedStyle(sum).position === 'sticky' ? sum.offsetWidth + 2 : 0;
    return { r, v, h, syn: r.clientWidth - v - h };
  }
  /** Knappene ‹ og › blar så mange hele kolonner som får plass. */
  blaEiere(d) {
    const b = this.eierBredde(), k = b && b.r.querySelector('th.ov-kol'); if (!k) return;
    const w = k.offsetWidth + 2, steg = Math.max(1, Math.floor(b.syn / w)) * w;
    b.r.scrollTo({ left: Math.round((b.r.scrollLeft + d * steg) / w) * w, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  /** Rutenettet bredere enn plassen: skygge i kanten der det er mer å se, og en linje om å rulle sideveis. */
  rullTegn() {
    const r = this.rot.querySelector('.ov-rull'), ramme = this.rot.querySelector('.ov-rull-ramme'), hint = this.rot.querySelector('.ov-rull-hint');
    if (!r || !ramme) return;
    this.tilpassTitler();
    const maks = r.scrollWidth - r.clientWidth, bred = maks > 1;
    ramme.classList.toggle('mer-hoyre', bred && r.scrollLeft < maks - 1);
    ramme.classList.toggle('mer-venstre', bred && r.scrollLeft > 1);
    const th = r.querySelector('tbody th.ov-rad'); if (th) ramme.style.setProperty('--ov-rad-b', th.offsetWidth + 2 + 'px');   // venstre skygge: til høyre for den faste kolonnen
    if (hint && hint.hidden === bred) hint.hidden = !bred;
    const b = this.eierBredde(), bla = this.rot.querySelector('.ov-bla'); if (!b) return;
    ramme.style.setProperty('--ov-sum-b', b.h + 'px');
    if (!bla) return;
    const synlige = [...r.querySelectorAll('th.ov-kol')].map((x, i) => [i + 1, x.offsetLeft + x.offsetWidth / 2 - r.scrollLeft]).filter(([, x]) => x > b.v && x < b.v + b.syn).map(([i]) => i);
    bla.querySelector('.ov-bla-tall').textContent = synlige.length ? `${synlige[0]}–${synlige[synlige.length - 1]} av ${r.querySelectorAll('th.ov-kol').length}` : '';
    // aria-disabled, ikke disabled: knappen beholder fokus når den når enden
    bla.querySelector('[data-ov-bla="-1"]').setAttribute('aria-disabled', r.scrollLeft <= 1);
    bla.querySelector('[data-ov-bla="1"]').setAttribute('aria-disabled', r.scrollLeft >= maks - 1);
  }
  html() {
    const S = this.S, ut = [];
    // visningsbryteren og «Vis for» (det som vises: et område, en pakke, en tjenesteeier eller en rolle)
    ut.push(`<div class="ov-topp" data-key="topp"><div class="segment ov-visning" role="group" aria-label="Visning i Figurer">${[['klynge', 'Klyngeoversikt'], ['eiere', 'Hvem eier hva'], ['archimate', 'ArchiMate']].map(([k, t]) => `<button type="button" data-ov-visning="${k}" aria-pressed="${S.vis === k}">${t}</button>`).join('')}<a href="${esc(this.opt.sammenlign())}">Sammenlign pakker</a></div>
${S.vis === 'klynge' && S.ti < 0 ? '' : this.visForHtml()}</div>`);
    ut.push('<p class="ov-smal-raad" data-key="raad">Figurene er lettest å lese på nettbrett eller PC.</p>');
    ut.push(S.vis === 'eiere' ? this.eiereHtml() : S.vis === 'archimate' ? this.archimateHtml() : this.klyngeHtml());
    return ut.join('');
  }
  /** «E» for enkelttilgang: tegningen og teksten er appens egne (opt.enk), og boblen er den felles (initBoble i app.js). */
  enkHtml() { const e = this.opt.enk; return `<span class="ov-enk" aria-hidden="true" data-boble="${esc(e.tekst)}">${e.svg}</span>`; }
  // ---------- klyngeoversikten ----------
  klyngeHtml() {
    const K = this.K, D = K.D, S = this.S, ut = [];
    if (S.ti < 0) return '<p class="ov-tom" data-key="tom">Ingen fullmaktsområder passer med innstillingene dine.</p>';
    // fullmaktsområdet velges i «Vis for» over panelet; underinndelingen under «Tilpass»
    const hva = this.inndeling();
    ut.push(`<section class="ov-panel ov-klynge" aria-labelledby="ov-kl-t" data-key="kl"><div class="ov-panel-hode"><div class="ov-hode-rad"><h2 id="ov-kl-t" tabindex="-1">${esc(D.th[S.ti][0] + ' · underinndelt etter ' + hva)}</h2>${this.handlingerHtml()}</div><p class="ov-sum" data-key="sum"></p></div>`);
    if (S.notis) ut.push(`<p class="ov-notis" data-key="notis" role="status">${S.notis.navn ? `<span class="ov-notis-navn">${esc(S.notis.navn)}</span>: ` : ''}<span>${esc(S.notis.tekst)}</span></p>`);
    ut.push(this.markertHtml());
    ut.push(`<p class="ov-enk-ft" data-key="enk">${this.enkHtml()} <span>Kan delegeres som enkelttilgang</span> <span class="ov-enk-n"></span></p>`);
    ut.push(`<div class="ov-kropp${S.liste ? ' med-liste' : ''}" data-key="kropp"><div class="ov-graf" data-key="graf" data-behold></div>`);
    ut.push(this.glisteHtml() + '</div>');
    ut.push(`<p class="ov-hint">Pek på eller gå med Tab til en gruppe for å fremheve tjenestene dens. Klikk på en gruppe for å markere den, og på en tjeneste for å åpne den.</p></section>`);
    return ut.join('');
  }
  /** Gruppen som er listet under treet (S.liste er gruppens nokkel), eller null. */
  listeGruppe(S) {
    S = S || this.S; if (!S.liste || S.ti < 0) return null;
    return this.K.klyngeGrupper(S.ti, S.ui, this.omrListe(S.ti)).find((g) => g.nokkel === S.liste) || null;
  }
  /** Alle tjenestene i én gruppe, listet ved siden av treet (under det på smal skjerm) med «Vis alle N i listen», med søk og
   *  sortering. Har gruppen en egen side (en tilgangspakke eller en tjenesteeier), lenker listehodet dit. Tjenesteeieren står
   *  ved hver tjeneste, unntatt når gruppen er en leverandør (da er den den samme for alle). */
  glisteHtml() {
    const K = this.K, D = K.D, S = this.S, g = this.listeGruppe();
    if (!g) return '<div class="ov-liste ov-gliste" id="ov-gliste" data-key="gliste" hidden></div>';
    const i = g.sel ? Number(g.sel.slice(2)) : -1;
    const side = g.kind === 'p' && i >= 0 ? [ovSti('pakke', D.id.p[i]), 'Åpne pakken'] : g.kind === 'e' && i >= 0 ? [ovSti('eier', D.id.e[i]), 'Åpne tjenesteeieren'] : g.kind === 'o' ? [this.omrSti(i), 'Åpne området'] : null;
    return `<div class="ov-liste ov-gliste" id="ov-gliste" data-key="gliste" role="region" aria-labelledby="ov-gliste-t"><div class="ov-liste-hode"><h3 id="ov-gliste-t" tabindex="-1">${esc(g.name + ' · ' + D.th[S.ti][0])}</h3>
${side ? `<a class="kart-lenke" data-ov-gside href="${esc(side[0])}">${IKON.liste}<span>${esc(side[1])}</span></a>` : ''}<button type="button" class="kart-knapp liten" data-ov-glukk>Lukk listen</button></div>
<div class="ov-gl-valg"><div class="ov-felt"><label for="ov-gl-sok">Søk i listen</label><input type="search" id="ov-gl-sok" class="ov-gl-felt" autocomplete="off" spellcheck="false"></div>
<div class="ov-felt"><label for="ov-gl-sort">Sorter etter</label><select id="ov-gl-sort" class="ov-gl-felt"><option value="navn">Navn, A til Å</option><option value="navn-ned">Navn, Å til A</option>${g.kind === 'e' ? '' : '<option value="eier">Tjenesteeier</option>'}</select></div></div>
<div class="ov-gl-treff">${this.glisteTreff(g)}</div></div>`;
  }
  /** Tjenestene i listen etter søket (alle ordene må stå i navnet eller tjenesteeieren) og sorteringen. */
  glisteTreff(g) {
    const K = this.K, D = K.D, eier = (si) => (D.s.e[si] >= 0 ? D.e[D.s.e[si]][0] : 'Ukjent eier'), nb = (a, b) => a.localeCompare(b, 'nb');
    const ord = this.gl.q.toLowerCase().split(/\s+/).filter(Boolean), s = this.gl.s, medEier = g.kind !== 'e';
    const sv = g.sv.filter((si) => { const t = (K.SF[si] + (medEier ? ' ' + eier(si) : '')).toLowerCase(); return ord.every((o) => t.includes(o)); })
      .sort((a, b) => (s === 'eier' ? nb(eier(a), eier(b)) : 0) || (s === 'navn-ned' ? -1 : 1) * nb(K.SF[a], K.SF[b]));
    this.glN = sv.length;
    return `<p class="ov-liste-sum">${esc(ord.length ? K.fmt(sv.length) + ' av ' + K.tj(g.sv.length) + ' passer med søket.' : K.tj(g.sv.length) + ' i gruppen.')}</p><ul class="ov-tj-liste">${sv.map((si) =>
      `<li data-boble-rad><span class="ov-tj-navn">${this.opt.tjIkon || ''}<a class="ov-tj" href="${esc(ovSti('tjeneste', D.id.s[si]))}"${this.no(si)}>${esc(K.SF[si])}${K.EI[si] ? this.opt.enk.merke : ''}</a></span>${medEier ? `<span class="ov-tj-eier">${esc(eier(si))}</span>` : ''}</li>`).join('')}</ul>`;
  }
  /** Søket eller sorteringen i listen er endret: bare treffene tegnes på nytt, og antallet leses opp når skrivingen stopper. */
  glisteEndret() {
    const g = this.listeGruppe(), el = this.rot.querySelector('.ov-gl-treff'); if (!g || !el) return;
    morfInn(el, this.glisteTreff(g));
    clearTimeout(this.glTid);
    this.glTid = setTimeout(() => this.meld('Listen viser ' + this.K.fmt(this.glN) + ' av ' + this.K.tj(g.sv.length) + '.'), 500);
  }
  /** Linjen om det som er markert i grafen, med lenke videre og knapp som fjerner markeringen. Med flere pakker (en rolle)
   *  også en linje med lenker til de andre fullmaktsområdene pakkene ligger i. */
  markertHtml() {
    const K = this.K, D = K.D, S = this.S;
    if (S.mm.length) return this.flereHtml();
    if (!S.mk) return '<p class="ov-markert" data-key="mk" hidden></p>';
    const t = S.mk[0], i = Number(S.mk.slice(2));
    let tekst = '', navn = '', lenke = '', lt = '', ned = '';
    if (t === 'p') { tekst = 'Tilgangspakken ' + K.pn[i] + ', ' + K.tj(D.p[i][4].length); lenke = ovSti('pakke', D.id.p[i]); lt = 'Åpne pakken'; }
    else if (t === 'e') { const n = this.omrListe(S.ti).filter((si) => D.s.e[si] === i).length; tekst = 'Tjenesteeieren ' + D.e[i][0] + ', ' + K.tj(n) + ' i området'; lenke = ovSti('eier', D.id.e[i]); lt = 'Åpne tjenesteeieren'; }
    else if (t === 's') { tekst = 'Tjenesten '; navn = `<span${this.no(i)}>${esc(K.SF[i])}</span>`; lenke = ovSti('tjeneste', D.id.s[i]); lt = 'Åpne tjenesten'; }
    else if (t === 't') {
      tekst = 'Fullmaktsområdet ' + D.th[i][0] + ', ' + K.tj(this.omrN(i)); lenke = this.omrSti(i); lt = 'Åpne området';
      ned = ` <a class="kart-lenke" href="#/datakart?omrade=${ovEnc(D.id.th[i])}">${IKON.ned}<span>Vis pakkene i området</span></a>`;
    } else { const F = this.F, g = F && F.gs.find((x) => x.j === i); tekst = g ? g.name + ', ' + K.tj(g.n) : ''; }
    return `<p class="ov-markert" data-key="mk"><span class="ov-markert-t">Markert</span> <span>${esc(tekst)}${navn}</span>${lenke ? ` <a class="kart-lenke" href="${esc(lenke)}">${IKON.liste}<span>${esc(lt)}</span></a>` : ''}${ned} <button type="button" class="kart-knapp liten" data-ov-fjern>Fjern markeringen</button></p>`;
  }
  /** Flere pakker markert: hva som er markert (hvor mange av pakkene som ligger i området, og navnene), og lenker til de
   *  andre områdene pakkene ligger i, med antall pakker i hvert. De faste tekstene står hele, så de kan redigeres. */
  flereHtml() {
    const K = this.K, D = K.D, S = this.S, v = this.flereInfo();
    const rolle = S.mm.length === 1 && S.mm[0][0] === 'r' ? Number(S.mm[0].slice(2)) : -1;
    const hva = rolle >= 0 ? 'Tilgangspakker i området som følger av rollen' : S.fra ? (S.mm.some((k) => k[0] === 'r') ? 'Tilgangspakker i området som følger av rollene' : 'Tilgangspakker i området fra tilgangsprofilen') : 'Markerte tilgangspakker i området';
    const lenke = rolle >= 0 ? `<a class="kart-lenke" href="${esc(ovSti('rolle', D.id.r[rolle]))}">${IKON.liste}<span>Åpne rollen</span></a> ` : '';
    const ut = [`<p class="ov-markert" data-key="mk"><span class="ov-markert-t">Markert</span> <span class="ov-markert-hva"><span>${esc(hva)}</span>${rolle >= 0 ? ` <span class="ov-markert-rolle">${esc(K.rn[rolle])}</span>` : ''} <span class="ov-markert-navn">${esc(v.tekst)}</span></span> ${lenke}<button type="button" class="kart-knapp liten" data-ov-fjern>Fjern markeringen</button></p>`];
    if (v.andre.length) {
      const egen = S.fra && !S.mm.some((k) => k[0] === 'r'); // fra en tilgangsprofil i Ditt arbeidsområde
      const t = v.her.length ? (egen ? 'Tilgangspakkene fra tilgangsprofilen ligger også i:' : S.fra ? 'Tilgangspakkene fra rollen ligger også i:' : 'De markerte pakkene ligger også i:')
        : (egen ? 'Ingen av tilgangspakkene fra tilgangsprofilen ligger i dette området. De ligger i:' : S.fra ? 'Ingen av tilgangspakkene fra rollen ligger i dette området. De ligger i:' : 'Ingen av de markerte pakkene ligger i dette området. De ligger i:');
      ut.push(`<div class="ov-ogsa" data-key="ogsa"><span class="ov-ogsa-t" id="ov-ogsa-t">${esc(t)}</span> <ul class="ov-ogsa-liste" aria-labelledby="ov-ogsa-t">${v.andre.map((a) => `<li><a href="${esc('#/datakart?' + this.hashFor(Object.assign({}, S, { ti: a.t, mk: '', liste: '', fold: [] })))}" aria-label="${esc(D.th[a.t][0] + ': ' + K.fmt(a.n) + (a.n === 1 ? ' pakke' : ' pakker'))}">${esc(D.th[a.t][0])} <span class="ov-ogsa-n">(${K.fmt(a.n)})</span></a></li>`).join('')}</ul></div>`);
    }
    return ut.join('');
  }
  /** Flere pakker markert: pakkene i området (her), teksten om dem og de andre områdene ({ t, n }), flest pakker først. */
  flereInfo() {
    const K = this.K, D = K.D, S = this.S, alle = this.flerePakker(S.mm), her = alle.filter((pi) => D.p[pi][6] === S.ti);
    const n = new Map(); alle.forEach((pi) => { const t = D.p[pi][6]; if (t !== S.ti) n.set(t, (n.get(t) || 0) + 1); });
    const andre = [...n.keys()].map((t) => ({ t, n: n.get(t) })).sort((a, b) => b.n - a.n || D.th[a.t][0].localeCompare(D.th[b.t][0], 'nb'));
    const navn = her.map((pi) => K.pn[pi]).sort((a, b) => a.localeCompare(b, 'nb'));
    const kort = navn.length > 6 ? navn.slice(0, 5).concat([(navn.length - 5) + ' til']) : navn;
    const liste = kort.length > 1 ? kort.slice(0, -1).join(', ') + ' og ' + kort[kort.length - 1] : kort.join('');
    const tall = '(' + K.fmt(her.length) + (her.length === alle.length ? '' : ' av ' + K.fmt(alle.length)) + ')';
    return { alle, her, andre, navn, tekst: tall + (her.length ? ': ' + liste : '') };
  }
  /** Plassen grafen har, og hvordan den legges ut: alle gruppene side om side i full størrelse når de får plass. Ellers
   *  så få jevne rader som mulig der forminskningen ikke går under OV_GOD_SKALA, men helst ikke færre enn OV_MIN_KOL grupper
   *  side om side. På smal skjerm forminskes treet ned mot OV_MIN_SKALA; ville tre grupper side om side gi mindre enn det,
   *  står to side om side (under OV_MIN_SKALA ruller grafen vannrett). Bredere plass gir derfor aldri mindre tekst enn
   *  OV_GOD_SKALA. Flest mulig grupper per rad går foran størst mulig tekst (et bredt tre, ikke en smal stabel), så
   *  forminskningen kan variere litt over OV_GOD_SKALA når vinduet endres. */
  oppsett(plass, ng) {
    const nat = (c) => c * (OV_KOL + OV_GAP) - OV_GAP + 36;
    if (nat(ng) <= plass) return { PW: Math.max(240, plass), s: 1, kol: ng, rader: 1, cw: Math.min(250, Math.floor((plass - 36 - (ng - 1) * OV_GAP) / ng)) };
    const kGod = Math.floor((plass / OV_GOD_SKALA - 36 + OV_GAP) / (OV_KOL + OV_GAP));
    let kMin = OV_MIN_KOL; while (kMin > 2 && plass / nat(kMin) < OV_MIN_SKALA) kMin--;
    const kMaks = Math.min(ng, Math.max(1, kMin, kGod)), rader = Math.ceil(ng / kMaks), kol = Math.ceil(ng / rader);
    const PW = nat(kol);
    return { PW, s: Math.max(OV_MIN_SKALA, Math.min(1, plass / PW)), kol, rader, cw: OV_KOL };
  }
  tegnGraf() {
    // ikke i siden (en annen rute vises): tegnes når Datakart åpnes igjen (settHash → tegn)
    if (!this.rot.isConnected) return;
    const el = this.rot.querySelector('.ov-graf'); if (!el || this.S.vis !== 'klynge' || this.S.ti < 0) { this.F = null; return; }
    const K = this.K, S = this.S, liste = this.omrListe(S.ti), ng = K.klyngeGrupper(S.ti, S.ui, liste).length;
    const plass = Math.floor(el.clientWidth) || 960;
    this.sistBredde = plass;
    const L = this.oppsett(plass, ng), med = S.mk[0] === 's' ? Number(S.mk.slice(2)) : null;
    const F = K.graf(S.ti, S.ui, liste, L.PW, { maks: Math.min(60, Math.max(30, ng * 4)), med, kol: L.kol, cw: L.cw, fold: S.fold,
      kh: matchMedia('(pointer: coarse)').matches ? Math.ceil(44 / L.s) : 32 });   // grov peker: knappene er minst 44 px etter forminskningen
    this.F = F; this.L = L;
    morfInn(el, this.grafHtml(F, L));
    el.classList.toggle('ov-rull', Math.ceil(L.PW * L.s) > plass + 1);
    const ord = { p: ['pakke', 'pakker'], e: ['leverandør', 'leverandører'], y: ['ressurstype', 'ressurstyper'] }[S.ui];
    const sum = (S.ui === 'p' ? F.area.sub : K.tj(F.n) + ' i ' + F.ng + ' ' + ord[F.ng === 1 ? 0 : 1]) + '.' + (S.ui === 'p' ? ' En tjeneste i flere ' + (K.niva[S.ti] ? 'områder' : 'pakker') + ' står én gang, med en pil fra hver.' : '')
      + (F.rest ? ' Grafen viser ' + F.ss.length + ' av ' + K.fmt(F.n) + '; «+ N flere» folder ut gruppen.' : '')
      + (L.s < 0.995 ? ' Grafen er forminsket til ' + Math.round(L.s * 100) + ' %' + (Math.ceil(L.PW * L.s) > plass + 1 ? ' og er bredere enn plassen: rull sideveis for å se hele treet' : ' så hele treet får plass')
        + (L.rader > 1 ? ', i ' + L.rader + ' rader.' : '.') : (L.rader > 1 ? ' Gruppene står i ' + L.rader + ' rader.' : ''));
    const p = this.rot.querySelector('.ov-sum'); if (p && p.textContent !== sum) p.textContent = sum;
    // tegnforklaringen til «E»: hvor mange av tjenestene i treet som kan delegeres enkeltvis
    const enk = this.rot.querySelector('.ov-enk-ft'), nEnk = F.ss.filter((x) => K.EI[x.si]).length;
    if (enk) { enk.hidden = !nEnk; enk.querySelector('.ov-enk-n').textContent = '(' + K.fmt(nEnk) + ' av ' + K.fmt(F.ss.length) + (F.ss.length === 1 ? ' vist tjeneste)' : ' viste tjenester)'); }
    this.fremhev();
    this.klistre();
  }
  /** Boksen til en utfoldet gruppe følger med øverst i vinduet mens man ruller nedover kolonnen. Treet er forminsket med transform,
   *  og da regner position: sticky feil, så forskyvningen regnes ut her. */
  klistre() {
    const F = this.F, sk = this.rot.querySelector('.ov-graf-skala'); if (!F || !sk || !F.gs.some((g) => g.fold)) return;
    const s = this.L.s, y0 = sk.getBoundingClientRect().top;
    for (const g of F.gs) {
      if (!g.fold) continue;
      const el = sk.querySelector(`.kart-g-gruppe[data-j="${g.j}"]`); if (!el) continue;
      const d = Math.max(0, Math.min((OV_KLISTRE - y0) / s - g.y, g.bunn - g.y - g.h));
      el.style.transform = d ? `translateY(${Math.round(d * 10) / 10}px)` : '';
      el.classList.toggle('klistret', d > 0);
    }
  }
  /** Fokus på en tjeneste i en utfoldet kolonne skal ikke havne under gruppens klistrede boks (WCAG 2.4.11). */
  fokusFri(b) {
    const h = b.closest('.ov-g-celler'), g = h && this.rot.querySelector(`.kart-g-gruppe.klistret[data-j="${h.dataset.j}"]`); if (!g) return;
    const d = b.getBoundingClientRect().top - g.getBoundingClientRect().bottom - 8;
    if (d < 0) window.scrollBy(0, d);
  }
  /** Folder ut gruppen til n tjenester, eller sammen (n = 0). Fokus går til den første nye tjenesten, eller tilbake til «+ N flere». */
  foldUt(nk, n, tastatur) {
    const rot = this.rot, F0 = this.F, g0 = F0.gs.find((g) => g.nk === nk); if (!g0) return;
    const for0 = new Set(F0.ss.filter((x) => x.home === g0.j).map((x) => x.si)), fold = this.S.fold.filter((x) => x[0] !== nk || n);
    const i = fold.findIndex((x) => x[0] === nk); if (n) { if (i < 0) fold.push([nk, n]); else fold[i] = [nk, n]; }
    this.gaa({ fold }, true);
    const g = this.F.gs.find((x) => x.nk === nk); if (!g) return;
    let mal;
    if (n) { const ny = this.F.ss.find((x) => x.home === g.j && !for0.has(x.si)); mal = ny && rot.querySelector(`.kart-g-tjeneste[data-si="${ny.si}"]`); }
    mal = mal || rot.querySelector(`.kart-g-flere[data-j="${g.j}"]`) || rot.querySelector(`.kart-g-gruppe[data-j="${g.j}"]`);
    if (mal) { mal.focus(); this.fokusFri(mal); }
    // med musen: ingen fremheving av tjenesten som fikk fokus, så hele kolonnen leses likt
    if (!tastatur) { this.hv = null; this.fremhev(); }
    this.meld(n ? 'Viser ' + this.K.fmt(g.vist) + ' av ' + this.K.tj(g.n) + ' i ' + g.name + '.' : 'Viser færre tjenester i ' + g.name + '.');
  }
  grafHtml(F, L) {
    const K = this.K, D = K.D, S = this.S, ut = [];
    const lin = (l) => l.map((x) => `<span class="kart-g-linje">${esc(x)}</span>`).join(' ');
    const px = (v) => Math.round(v) + 'px', box = (b) => `left: ${px(b.x)}; top: ${px(b.y)}; width: ${px(b.w)}; height: ${px(b.h)}`;
    const W = Math.ceil(L.PW), H = Math.ceil(F.h), s = L.s;
    const KN = { p: 'Tilgangspakke', e: 'Leverandør', y: 'Ressurstype', x: 'Uten pakke', o: 'Fullmaktsområde' }, gNavn = (j) => (F.gs[j] ? F.gs[j].name : '');
    const merket = this.merkede();
    const hode = (id) => `<marker id="ov-g-${id}" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto"><path d="M0 0L10 5L0 10z" class="kart-g-hode kart-g-hode-${id}"></path></marker>`;
    const opp = (v) => Math.ceil(v - 1e-6);   // avrundingsfeil skal ikke gi én piksel for mye (og vannrett rulling)
    ut.push(`<div class="ov-graf-ramme" data-key="ramme" style="width: ${opp(Math.min(W, L.PW) * s)}px; height: ${opp(H * s)}px"><div class="ov-graf-skala" style="width: ${W}px; height: ${H}px; transform: scale(${s}); --ov-s: ${s}">`);
    ut.push(`<svg class="kart-g-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><defs>${hode('p')}${hode('e')}${hode('n')}</defs>`);
    for (const a of F.ar) ut.push(`<path class="kart-g-pil" data-j="${a.j}" d="${a.d}" marker-end="url(#ov-g-p)"></path>`);
    for (const e of F.ed) { const k = F.gs[e.j].kind; ut.push(`<path class="kart-g-pil kart-g-pil-${k}" data-j="${e.j}" data-si="${e.si}" d="${e.d}" marker-end="url(#ov-g-${k === 'e' ? 'e' : k === 'p' || k === 'o' ? 'p' : 'n'})"></path>`); }
    ut.push('</svg>');
    ut.push(`<a class="kart-g-boks kart-g-omrade" data-boble-rad data-key="A" href="${esc(this.omrSti(S.ti))}" aria-label="${esc((K.niva[S.ti] ? '' : 'Fullmaktsområdet ') + D.th[S.ti][0] + ': ' + F.area.sub + '. Åpne ' + (K.niva[S.ti] ? 'listen over områdene' : 'fullmaktsområdet'))}" style="${box(F.area)}"><span class="kart-g-navn" data-full="${esc(D.th[S.ti][0])}">${lin(F.area.lines)}</span> <span class="kart-g-tall">${esc(F.area.sub)}</span></a>`);
    // Rekkefølgen i siden (og for Tab) følger treet: hver gruppe, så tjenestene under den og «+ N flere», gruppe for gruppe
    // og rad for rad (boksene står med absolutt plassering, så rekkefølgen endrer ikke tegningen).
    for (const g of F.gs) {
      ut.push(`<button type="button" class="kart-g-boks kart-g-gruppe kart-g-${g.kind}${g.fold ? ' ov-foldet' : ''}" data-boble-rad data-key="G:${g.j}" data-j="${g.j}" aria-pressed="${merket.has(g.j)}" aria-label="${esc(KN[g.kind] + ': ' + g.name + ', ' + K.tj(g.n) + '. Marker tjenestene i grafen')}" style="${box(g)}"><span class="kart-g-navn" data-full="${esc(g.name)}">${lin(g.lines)}</span> <span class="kart-g-tall">${esc(K.tj(g.n))}</span>${this.opt.typeIkon?.[g.kind] ? `<span class="ov-g-ik" aria-hidden="true">${this.opt.typeIkon[g.kind]}</span>` : ''}</button>`);
      ut.push(`<div class="ov-g-celler" id="ov-g-celler-${g.j}" data-key="C:${g.j}" data-j="${g.j}">`);
      const knapp = (m, attr, al) => ut.push(`<button type="button" class="kart-g-boks kart-g-flere${m.hva ? ' ov-g-' + m.hva : ''}" data-key="${m.hva || 'M'}:${m.j}" data-j="${m.j}" ${attr} aria-label="${esc(al)}" style="${box(m)}">${esc(m.text)}</button>`);
      const styrer = `aria-controls="ov-g-celler-${g.j}"`, fl = F.fl.filter((m) => m.j === g.j);
      const faerre = (m) => knapp(m, `data-ov-fold="${esc(m.nk)}" data-n="0" aria-expanded="true" ${styrer}`, m.text + ' tjenester i ' + g.name);
      fl.filter((m) => m.hva === 'topp').forEach(faerre);
      for (const t of F.ss) {
        if (t.home !== g.j) continue;
        const enk = K.EI[t.si], om = '. Tjeneste i ' + t.gj.map(gNavn).join(', ') + (enk ? '. Kan delegeres som enkelttilgang' : '') + '. Åpne tjenesten';
        const no = this.no(t.si); // et norsk navn på en annen språkversjon: navnet på lenken tas fra innholdet, for en aria-label kan ikke ha to språk
        ut.push(`<a class="kart-g-boks kart-g-tjeneste" data-boble-rad data-key="S:${t.si}" data-si="${t.si}" data-gj="${t.gj.join(' ')}" href="${esc(ovSti('tjeneste', D.id.s[t.si]))}" ${no ? '' : `aria-label="${esc(K.SF[t.si] + om)}" `}style="${box(t)}"><span class="kart-g-navn"${no}${no && ' aria-hidden="true"'} data-full="${esc(K.SF[t.si])}">${lin(t.lines)}</span>${no && `<span class="skjult"><span${no}>${esc(K.SF[t.si])}</span>${esc(om)}</span>`}${enk ? this.enkHtml() : ''}</a>`);
      }
      for (const m of F.more) {
        if (m.j !== g.j) continue;
        // «+ N flere» folder ut kolonnen; er den alt foldet ut, henter «+ 50 til» neste porsjon
        knapp(m, `data-ov-fold="${esc(m.nk)}" data-n="${m.mal || FOLD_N}" ${m.mal ? '' : 'aria-expanded="false" '}${styrer}`,
          m.mal ? m.text + ' i ' + g.name + '. Viser ' + K.fmt(g.vist) + ' av ' + K.tj(g.n) : m.text + ' i ' + g.name + ' (' + K.tj(m.n) + '). Fold ut tjenestene i treet');
      }
      fl.filter((m) => m.hva === 'liste').forEach((m) => knapp(m, `data-ov-liste="${esc(m.nk)}" aria-expanded="${S.liste === m.nk}" aria-controls="ov-gliste"`, m.text + ', ' + g.name));
      fl.filter((m) => m.hva === 'bunn').forEach(faerre);
      ut.push('</div>');
    }
    ut.push('</div></div>');
    return ut.join('');
  }
  /** Gruppene (j) som er markert: én, eller alle de markerte pakkene i området. */
  merkede() {
    const S = this.S, F = this.F, ut = new Set(); if (!F) return ut;
    if (S.mm.length) { const ps = new Set(this.pakkerHer().map((pi) => 'p:' + pi)); F.gs.forEach((g) => { if (ps.has(g.sel)) ut.add(g.j); }); return ut; }
    const j = this.merketGruppe(); if (j >= 0) ut.add(j);
    return ut;
  }
  /** Gruppen (j) som er markert, eller -1 (også når flere pakker er markert). */
  merketGruppe() {
    const S = this.S, F = this.F; if (!S.mk || S.mm.length || !F) return -1;
    if (S.mk[0] === 'g') return Number(S.mk.slice(2));
    if (S.mk[0] === 's') return -1;
    const g = F.gs.find((x) => x.sel === S.mk); return g ? g.j : -1;
  }
  /** Fremhever det pekeren eller fokus står på (ellers det som er markert) og toner ned resten, uten å tegne grafen på nytt. */
  fremhev() {
    const el = this.rot.querySelector('.ov-graf'), F = this.F; if (!el || !F) return;
    const S = this.S, hv = this.hv;
    // gA: gruppene som fremheves (én ved pekeren, ellers de markerte: én eller flere pakker), sA: tjenesten
    let gA = new Set(), sA = -1;
    if (hv) { if (hv.g != null) gA = new Set([hv.g]); else sA = hv.s; } else if (S.mk[0] === 's') sA = Number(S.mk.slice(2)); else gA = this.merkede();
    const sOf = {}; F.ss.forEach((x) => { sOf[x.si] = x; });
    if (sA >= 0 && !sOf[sA]) sA = -1;
    const act = gA.size > 0 || sA >= 0;
    const gOn = (j) => gA.has(j) || (sA >= 0 && sOf[sA].gj.indexOf(j) >= 0);
    const sett = (e, on) => { e.classList.toggle('on', act && on); e.classList.toggle('dim', act && !on); };
    el.querySelectorAll('.kart-g-gruppe, .kart-g-flere').forEach((e) => sett(e, gOn(Number(e.dataset.j))));
    el.querySelectorAll('.kart-g-tjeneste').forEach((e) => { const si = Number(e.dataset.si); sett(e, sA === si || (gA.size > 0 && sOf[si] && sOf[si].gj.some((j) => gA.has(j)))); });
    el.querySelectorAll('path.kart-g-pil').forEach((e) => { const j = Number(e.dataset.j); sett(e, e.dataset.si == null ? gOn(j) : (sA >= 0 ? sA === Number(e.dataset.si) : gA.has(j))); });
  }
  // ---------- «Hvem eier hva» ----------
  klasse(n) { return OV_GRENSER.findIndex(([a, b]) => n >= a && n <= b); }
  eiereHtml() {
    const K = this.K, R = this.rutenett(), S = this.S, f = (n) => K.fmt(n), ut = [];
    const valgt = this.finnCelle(S.celle);
    ut.push(`<section class="ov-panel ov-eiere" aria-labelledby="ov-ei-t" data-key="ei"><div class="ov-panel-hode"><div class="ov-hode-rad"><h2 id="ov-ei-t">Hvem eier hva i tilgangspakkene?</h2>${this.handlingerHtml()}</div>
<p class="ov-sum"><span>Antall tjenester per fullmaktsområde og tjenesteeier</span> · <span>${f(R.tot)} tjenester nås via pakker, ${f(R.nfl)} av dem via flere pakker</span></p></div>`);
    // «Vis for» markerer raden (et område) eller kolonnen (en tjenesteeier)
    const em = this.eiereMerk(R);
    if (em) ut.push(`<p class="ov-markert" data-key="emk"><span class="ov-markert-t">Markert</span> <span>${esc(em.tekst)}</span></p>`);
    if (!R.rad.length) { ut.push('<p class="ov-tom">Ingen tilgangspakker passer med innstillingene dine.</p></section>'); return ut.join(''); }
    // cellen som nås med Tab (resten med piltastene): den valgte, den som sist hadde fokus, ellers den første
    const forste = R.rad.reduce((k, r) => k || (r.celler.findIndex((c) => c.n) >= 0 ? r.nokkel + '~' + R.kol[r.celler.findIndex((c) => c.n)].nokkel : ''), '');
    const tabK = valgt ? S.celle : this.finnCelle(this.rFokus) ? this.rFokus : forste;
    ut.push('<div class="ov-eiervalg" data-key="ev">');
    if (R.eiere > OV_EIERE) ut.push(`<div class="segment" role="group" aria-label="Tjenesteeiere i kolonnene"><button type="button" data-ov-alle="0" aria-pressed="${!S.alle}">De ${OV_EIERE} største</button><button type="button" data-ov-alle="1" aria-pressed="${!!S.alle}">Alle ${f(R.eiere)}</button></div>`);
    for (const [k, t] of [['eiere', 'Tjenesteeiere'], ['omrader', 'Fullmaktsområder']]) ut.push(`<div class="ov-sorter" role="group" aria-labelledby="ov-az-${k}"><span id="ov-az-${k}">${t}</span><div class="segment">${[[0, 'Flest tjenester'], [1, 'A–Å']].map(([v, n]) => `<button type="button" data-ov-az="${k}" data-paa="${v}" aria-pressed="${S.az.includes(k) === !!v}">${n}</button>`).join('')}</div></div>`);
    if (R.eiere > OV_EIERE && S.alle) {
      const pil = (d, t, sti) => `<button type="button" class="kart-knapp liten" data-ov-bla="${d}" aria-label="${t}"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${sti}"></path></svg></button>`;
      ut.push(`<div class="ov-bla" role="group" aria-label="Bla i tjenesteeierne">${pil(-1, 'Forrige eiere', 'M15 6 L9 12 L15 18')}<span class="ov-bla-tall"></span>${pil(1, 'Neste eiere', 'M9 6 L15 12 L9 18')}</div>`);
    }
    ut.push('</div>');
    ut.push(`<div class="ov-rull-ramme${S.alle ? ' ov-alle' : ''}" data-key="rr"><div class="ov-rull" data-key="rull"><table class="ov-rutenett"><caption class="skjult">Antall tjenester per fullmaktsområde (rader) og tjenesteeier (kolonner). Søylen til høyre er tjenestene i området, raden nederst tjenestene per eier. Cellene er knapper. Gå med Tab til rutenettet og med piltastene mellom cellene.</caption>`);
    ut.push('<thead><tr><td class="ov-hjorne"></td>');
    for (const c of R.kol) {
      // Navnet til skjermlesere: det fulle navnet og forkortelsen som vises, etter komma og ikke i parentes, fordi
      // talestyring og axe-core (label-content-name-mismatch) ser bort fra det som står i parentes.
      const ord = (t) => ' ' + t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ') + ' ';
      const fullt = c.full.split(' (' + c.navn + ')').join(''), al = [c.navn, c.trang].filter((x) => x && !ord(fullt).includes(ord(x))).reduce((a, x) => a + ', ' + x, fullt);
      const navn = `<span class="ov-kol-navn" data-navn="${esc(mykDel(c.navn))}" data-trang="${esc(c.trang || mykDel(c.navn, true))}">${mykHtml(mykDel(c.navn))}</span>`;
      ut.push(`<th scope="col" class="ov-kol${c.andre ? ' ov-andre' : ''}${em && em.c === R.kol.indexOf(c) ? ' ov-merket' : ''}"${S.alle ? '' : ` style="width: ${(90 / R.kol.length).toFixed(2)}%"`}>${c.id ? `<a href="${esc(ovSti('eier', c.id))}" data-full="${esc(c.full)}" aria-label="${esc(al)}">${navn}</a>` : `<span class="ov-kol-boks" data-full="${esc(c.full)}">${navn}</span>`}</th>`);
    }
    ut.push('<th scope="col" class="ov-kol-sum"><span>Tjenester i området</span></th></tr></thead><tbody>');
    for (const [ri, r] of R.rad.entries()) {
      ut.push(`<tr class="${em && em.r === ri ? 'ov-merket-rad' : ''}"><th scope="row" class="ov-rad${em && em.r === ri ? ' ov-merket' : ''}"><a href="${esc(ovSti('omrade', r.id))}">${esc(r.navn)}</a></th>`);
      for (const [ci, c] of r.celler.entries()) {
        const mk = em && (em.r === ri || em.c === ci) ? ' class="ov-merket"' : '';
        if (!c.n) { ut.push(`<td class="ov-tom-celle${mk ? ' ov-merket' : ''}"></td>`); continue; }
        const k = this.klasse(c.n), fl = c.nf * 2 >= c.n, er = valgt && valgt.r === ri && valgt.c === ci;
        const al = r.navn + ', ' + R.kol[ci].full + ': ' + K.tj(c.n) + (c.nf ? ', ' + f(c.nf) + ' via flere pakker' : '') + '. Vis tjenestene';
        const ck = r.nokkel + '~' + R.kol[ci].nokkel;
        ut.push(`<td${mk}><button type="button" class="ov-celle ov-k${k}${fl ? ' ov-flere' : ''}" data-celle="${esc(ck)}" data-r="${ri}" data-c="${ci}" tabindex="${ck === tabK ? 0 : -1}" aria-pressed="${!!er}" aria-label="${esc(al)}">${f(c.n)}</button></td>`);
      }
      // søylene er andeler av --ov-sb (kart.css): kortere når rutenettet er smalt
      const sb = (n) => `calc(var(--ov-sb) * ${(n / R.radMaks).toFixed(4)})`;
      ut.push(`<td class="ov-stolpe"><span class="ov-stolpe-en" style="width: ${sb(r.n - r.nf)}"></span><span class="ov-stolpe-fl" style="width: ${sb(r.nf)}"></span><span class="ov-stolpe-tall" aria-hidden="true">${f(r.n)}</span>${r.nf ? `<span class="ov-stolpe-del" aria-hidden="true"> (${f(r.nf)})</span>` : ''}<span class="skjult">${esc(K.tj(r.n) + ', ' + f(r.nf) + ' via flere pakker')}</span></td></tr>`);
    }
    ut.push('</tbody><tfoot><tr><th scope="row" class="ov-rad ov-rad-sum"><span>Tjenester per eier</span></th>');
    for (const c of R.kol) ut.push(`<td class="ov-kstolpe"><span class="ov-kstolpe-s" style="height: ${(34 * c.n / R.kolMaks).toFixed(1)}px"></span><span class="ov-kstolpe-tall" aria-hidden="true">${f(c.n)}</span><span class="skjult">${esc(K.tj(c.n))}</span></td>`);
    ut.push('<td></td></tr></tfoot></table></div></div>');
    ut.push('<p class="ov-rull-hint" data-key="rh" hidden>Rutenettet er bredere enn skjermen. Rull sideveis for å se alle kolonnene.</p>');
    // forklaring
    ut.push(`<div class="ov-forklaring" data-key="ft"><div class="ov-ft-gruppe"><span class="ov-ft-t">Tjenester i cellen</span>${OV_GRENSER.map(([a, b], i) => `<span class="ov-ft-del"><span class="ov-ft-celle ov-k${i}" aria-hidden="true"></span>${b === Infinity ? a + '+' : a + '–' + b}</span>`).join('')}
<span class="ov-ft-del"><span class="ov-ft-celle ov-k1 ov-flere" aria-hidden="true"></span><span>Minst halvparten nås via flere pakker</span></span></div>
<div class="ov-ft-gruppe"><span class="ov-ft-t">Tjenester i området</span><span class="ov-ft-del"><span class="ov-ft-farge ov-stolpe-en" aria-hidden="true"></span><span>Via én pakke</span></span><span class="ov-ft-del"><span class="ov-ft-farge ov-stolpe-fl" aria-hidden="true"></span><span>Via flere pakker (tallet i parentes)</span></span></div></div>`);
    ut.push(this.celleHtml(valgt, R));
    ut.push('</section>');
    return ut.join('');
  }
  /** Markeringen fra «Vis for» i rutenettet: { r (rad) eller c (kolonne), tekst } eller null. */
  eiereMerk(R) {
    const i = this.utInfo(this.S.em); if (!i) return null;
    if (i.type === 'omrade') {
      const ti = this.K.IX.th.get(i.id), r = R.rad.findIndex((x) => x.omr.includes(ti)); if (r < 0) return null;
      return { r, c: -1, tekst: 'Fullmaktsområdet ' + i.navn + ', raden i rutenettet' };
    }
    const e = this.K.IX.e.get(i.id), c = R.kol.findIndex((x) => x.eiere.includes(e)); if (c < 0) return null;
    return { r: -1, c, tekst: 'Tjenesteeieren ' + i.navn + (R.kol[c].andre ? ', i kolonnen «' + R.kol[c].navn + '»' : ', kolonnen i rutenettet') };
  }
  /** Tjenestene i den valgte cellen, med lenker til tjenestene og pakkene som gir dem. */
  celleHtml(v, R) {
    const K = this.K, D = K.D;
    if (!v) return '<p class="ov-liste ov-liste-hint" data-key="liste">Klikk på en celle for å se tjenestene og pakkene som gir dem. Med tastaturet går du med Tab til rutenettet og med piltastene mellom cellene.</p>';
    const c = v.rad.celler[v.c], sv = c.sv.slice().sort((a, b) => K.SF[a].localeCompare(K.SF[b], 'nb'));
    const ut = [`<div class="ov-liste" data-key="liste" role="region" aria-labelledby="ov-liste-t"><div class="ov-liste-hode"><h3 id="ov-liste-t" tabindex="-1">${esc(v.rad.navn + ' · ' + v.kol.full)}</h3>
<button type="button" class="kart-knapp liten" data-ov-lukk>Lukk listen</button></div><p class="ov-liste-sum">${esc(K.tj(c.n) + (c.nf ? ', ' + K.fmt(c.nf) + ' av dem via flere pakker.' : '.'))}</p><ul class="ov-tj-liste">`];
    for (const si of sv) {
      const pk = R.pk[si].slice().sort((a, b) => (v.rad.omr.indexOf(D.p[b][6]) >= 0) - (v.rad.omr.indexOf(D.p[a][6]) >= 0) || K.pn[a].localeCompare(K.pn[b], 'nb'));
      const e = D.s.e[si];
      ut.push(`<li data-boble-rad><span class="ov-tj-navn">${this.opt.tjIkon || ''}<a class="ov-tj" href="${esc(ovSti('tjeneste', D.id.s[si]))}"${this.no(si)}>${esc(K.SF[si])}${K.EI[si] ? this.opt.enk.merke : ''}</a></span>${v.kol.andre ? `<span class="ov-tj-eier">${esc(e >= 0 ? D.e[e][0] : 'Ukjent eier')}</span>` : ''}<span class="ov-tj-pakker"><span class="ov-tj-gis">Gis av</span> ${pk.map((pi) => `<a href="${esc(ovSti('pakke', D.id.p[pi]))}">${esc(K.pn[pi])}</a>`).join(', ')}${R.flere[si] ? ' <span class="ov-merke-flere">Flere pakker</span>' : ''}</span></li>`);
    }
    ut.push('</ul></div>');
    return ut.join('');
  }

  // ---------- rapporten («Skriv ut og last ned», rapport.js) ----------
  /** Det rapporten trenger for visningen som vises: tekstene og tabellene (rapport.js gjør dem til en rapportmodell med
   *  modellOversikt, som modellKart), og bildet som PNG og SVG lages av. Tekstene står her, så de kan redigeres i testutgaven.
   *  { info: { type, id, typeNavn, tittel, ingress, felt, seksjoner }, bilde() → element, oppsett() → tilbakestill(),
   *    utelat, pseudo, bildeNavn, bildeEtikett } eller null. */
  rapport() {
    if (this.S.vis === 'eiere') return this.rapportEiere();
    if (this.S.vis === 'archimate') return this.rapportArchimate();
    return this.S.ti >= 0 ? this.rapportKlynge() : null;
  }
  /** Klyngeoversikten: området, underinndelingen, gruppene og alle tjenestene (også dem grafen ikke har plass til),
   *  og treet slik det vises, men i full størrelse (uten forminskningen på skjermen). */
  rapportKlynge() {
    const K = this.K, D = K.D, S = this.S, F = this.F, nb = (a, b) => a.localeCompare(b, 'nb');
    const liste = this.omrListe(S.ti), gs = K.klyngeGrupper(S.ti, S.ui, liste), alle = new Set();
    gs.forEach((g) => g.sv.forEach((si) => alle.add(si)));
    const vist = new Set(F ? F.ss.map((x) => x.si) : []);
    const KN = { p: 'Tilgangspakke', e: 'Leverandør', y: 'Ressurstype', x: 'Uten pakke', o: 'Fullmaktsområde' };
    const eier = (si) => (D.s.e[si] >= 0 ? D.e[D.s.e[si]][0] : 'Ukjent eier');
    const pakker = (si) => [...new Set(K.sPf[si].map((x) => K.pn[x[0]]))].sort(nb).join(', ') || 'Uten pakke';
    const tjRader = [];
    gs.forEach((g) => g.sv.slice().sort((a, b) => nb(K.SF[a], K.SF[b])).forEach((si) => tjRader.push([g.name, K.SF[si], eier(si), pakker(si)])));
    // det som er markert, som i linjen over treet (uten «Markert:», lenken og knappen)
    const mkEl = this.rot.querySelector('.ov-markert:not([hidden])');
    const mk = mkEl ? [...mkEl.children].filter((e) => e.tagName === 'SPAN' && !e.classList.contains('ov-markert-t')).map((e) => e.textContent).join(' ') : '';
    const fi = S.mm.length ? this.flereInfo() : null;
    const ogsa = fi && fi.andre.length ? fi.andre.map((a) => D.th[a.t][0] + ' (' + K.fmt(a.n) + ')').join(', ') : '';
    // gruppen som er listet ved treet («Vis alle N i listen»); tjenestene står i tabellen «Tjenester i gruppene»
    const lg = this.listeGruppe();
    const felt = [[K.niva[S.ti] ? 'Nivå' : 'Fullmaktsområde', D.th[S.ti][0]], ['Områdegruppe', D.gr[D.th[S.ti][3]] || ''],
      ['Underinndeling', { p: K.niva[S.ti] ? 'Fullmaktsområde' : 'Pakke (Altinn)', e: 'Leverandør', y: 'Ressurstype' }[S.ui]], ['Tjenester', K.fmt(alle.size)], ['Grupper', K.fmt(gs.length)],
      ['I grafen', F ? K.fmt(F.ss.length) + ' av ' + K.fmt(F.n) + ' tjenester' : ''], ['Markert', mk], ['Foldet ut i treet', F ? F.gs.filter((g) => g.fold).map((g) => g.name + ' (' + K.fmt(g.vist) + ' av ' + K.tj(g.n) + ')').join(', ') : ''], ['Listet ved treet', lg ? lg.name + ' (' + K.tj(lg.sv.length) + ')' : ''],
      [S.fra ? 'Rollens pakker i andre områder' : 'Markerte pakker i andre områder', ogsa]];
    const hva = { p: 'pakke', e: 'leverandor', y: 'ressurstype' }[S.ui];
    return {
      info: {
        type: 'klyngeoversikt', id: D.id.th[S.ti] + (S.ui !== 'p' ? '-' + hva : ''), typeNavn: 'Klyngeoversikt', tittel: D.th[S.ti][0],
        ingress: 'Klyngeoversikten i Figurer viser ett fullmaktsområde som et tre: området øverst, gruppene (pakkene, leverandørene eller ressurstypene) under, og tjenestene under gruppen sin. Tabellene har alle tjenestene i området, også dem grafen ikke har plass til. Last ned treet som PNG eller SVG for selve bildet.',
        felt: felt.filter(([, v]) => v),
        seksjoner: [
          { tittel: 'Grupper', tekst: 'Gruppene i treet, de største først. En tjeneste kan høre til flere grupper (for eksempel flere tilgangspakker).',
            kolonner: ['Gruppe', 'Type', 'Tjenester', 'I grafen'], rader: gs.map((g) => [g.name, KN[g.kind], String(g.sv.length), String(g.sv.filter((si) => vist.has(si)).length)]),
            tom: 'Ingen grupper med innstillingene som er valgt.' },
          { tittel: 'Tjenester i gruppene', tekst: 'Én rad for hver tjeneste i hver gruppe. «Pakker» er alle tilgangspakkene som gir tjenesten, også pakker i andre fullmaktsområder.',
            kolonner: ['Gruppe', 'Tjeneste', 'Tjenesteeier', 'Pakker'], rader: tjRader, tom: 'Ingen tjenester med innstillingene som er valgt.' },
        ],
      },
      bilde: () => this.rot.querySelector('.ov-graf-skala'),
      // full størrelse: forminskningen (transform) tas bort mens bildet lages, og settes tilbake rett etterpå
      oppsett: () => {
        const sk = this.rot.querySelector('.ov-graf-skala'); if (!sk) return () => {};
        const t = sk.style.transform; sk.style.transform = 'none';
        const kl = [...sk.querySelectorAll('.klistret')].map((e) => [e, e.style.transform]); kl.forEach(([e]) => { e.style.transform = ''; });   // klistrede grupper på plassen sin
        return () => { sk.style.transform = t; kl.forEach(([e, x]) => { e.style.transform = x; }); };
      },
      bildeNavn: 'Klyngeoversikt – ' + D.th[S.ti][0], bildeEtikett: 'Bilde av treet',
    };
  }
  /** «Hvem eier hva»: rutenettet som tabeller (antall, totaler og antall via flere pakker, regnearkvennlig med rene tall),
   *  eierne i kolonnene, det som er samlet i «Andre», og tjenestene i den valgte cellen; bildet er rutenettet med forklaringen. */
  rapportEiere() {
    // shortcut: tabellene har alltid de 12 største og «Andre», også når alle vises; 65 kolonner får ikke plass i PDF og Word
    const K = this.K, D = K.D, v = this.finnCelle(this.S.celle), R = this.rutenett(false), nb = (a, b) => a.localeCompare(b, 'nb'), n = (x) => String(x);
    const andreK = R.kol.find((c) => c.andre);
    const seksjoner = [
      { tittel: 'Rutenettet', tekst: 'Antall tjenester per fullmaktsområde (rader) og tjenesteeier (kolonner). En tjeneste regnes med i et område når minst én tilgangspakke i området gir den. «Tjenester i området» og «Tjenester per eier» teller hver tjeneste én gang.',
        kolonner: ['Fullmaktsområde', ...R.kol.map((c) => c.navn), 'Tjenester i området', 'Via flere pakker'],
        rader: [...R.rad.map((r) => [r.navn, ...r.celler.map((c) => n(c.n)), n(r.n), n(r.nf)]),
          ['Tjenester per eier', ...R.kol.map((c) => n(c.n)), n(R.tot), n(R.nfl)], ['Via flere pakker', ...R.kol.map((c) => n(c.nf)), n(R.nfl), '']],
        tom: 'Ingen tilgangspakker passer med innstillingene dine.' },
      { tittel: 'Tjenester via flere pakker', tekst: 'Samme rutenett, men bare tjenestene som nås via mer enn én tilgangspakke. I Figurer har cellen et oransje hjørne når minst halvparten av tjenestene nås via flere pakker.',
        kolonner: ['Fullmaktsområde', ...R.kol.map((c) => c.navn), 'Via flere pakker'], rader: R.rad.map((r) => [r.navn, ...r.celler.map((c) => n(c.nf)), n(r.nf)]),
        tom: 'Ingen tilgangspakker passer med innstillingene dine.' },
      { tittel: 'Tjenesteeierne i kolonnene', tekst: 'De største tjenesteeierne har egen kolonne; resten er samlet i «Andre».',
        kolonner: ['Kolonne', 'Tjenesteeier', 'Tjenester', 'Via flere pakker'], rader: R.kol.map((c) => [c.navn, c.full, n(c.n), n(c.nf)]), tom: 'Ingen tjenesteeiere.' },
    ];
    if (andreK) seksjoner.push({ tittel: 'Andre tjenesteeiere', kolonner: ['Tjenesteeier', 'Tjenester'],
      rader: andreK.eiere.map((e) => [R.eNavn(e), R.eN(e)]).sort((a, b) => b[1] - a[1] || nb(a[0], b[0])).map(([a, b]) => [a, n(b)]) });
    if (v) {
      const c = v.rad.celler[v.c];
      seksjoner.push({ tittel: 'Tjenester i cellen', tekst: 'Tjenestene i den valgte cellen, med tilgangspakkene som gir dem.',
        kolonner: ['Tjeneste', 'Tjenesteeier', 'Gis av', 'Flere pakker'],
        rader: c.sv.slice().sort((a, b) => nb(K.SF[a], K.SF[b])).map((si) => [K.SF[si], R.eNavn(D.s.e[si]), R.pk[si].map((pi) => K.pn[pi]).sort(nb).join(', '), R.flere[si] ? 'Ja' : '']),
        tom: 'Ingen tjenester i cellen.' });
    }
    const felt = [['Tjenester via pakker', K.fmt(R.tot)], ['Via flere pakker', K.fmt(R.nfl)], ['Tjenesteeiere', K.fmt(R.eiere)], ['Fullmaktsområder', K.fmt(R.omrader)],
      ...(v ? [['Valgt celle', v.rad.navn + ' · ' + v.kol.full], ['Tjenester i cellen', K.fmt(v.rad.celler[v.c].n)]] : [])];
    return {
      info: {
        type: 'hvem-eier-hva', id: v ? this.S.celle : 'rutenett', typeNavn: 'Figurer', tittel: 'Hvem eier hva',
        ingress: 'Hvem eier hva i tilgangspakkene: hvor mange tjenester hver tjenesteeier har i hvert fullmaktsområde, nådd via minst én tilgangspakke. Tabellene har rene tall, så de kan brukes i regneark. Last ned rutenettet som PNG eller SVG for selve bildet.',
        felt, seksjoner,
      },
      bilde: () => this.rot.querySelector('.ov-eiere'),
      // hele rutenettet: er tabellen bredere enn plassen (mobil), gjøres panelet så bredt som den mens bildet lages; listen under er ikke med
      oppsett: () => {
        const sek = this.rot.querySelector('.ov-eiere'); if (!sek) return () => {};
        const rull = sek.querySelector('.ov-rull'), skjul = [...sek.querySelectorAll('.ov-liste, .ov-rull-hint')];
        const for0 = { w: sek.style.width, o: rull ? rull.style.overflow : '', x: rull ? rull.scrollLeft : 0, d: skjul.map((e) => e.style.display) };
        if (rull && rull.scrollWidth > rull.clientWidth + 1) sek.style.width = sek.offsetWidth + rull.scrollWidth - rull.clientWidth + 'px'; if (rull) rull.style.overflow = 'visible'; skjul.forEach((e) => { e.style.display = 'none'; });
        // kolonnenavn delt over to linjer: bindestreken og linjeskiftet skrives ut, for bildet tegner bare det som er tekst i siden
        const delt = [...sek.querySelectorAll('.ov-kol-navn')].filter((n) => n.querySelector('.ov-myk')).map((n) => {
          const html = n.innerHTML, topp = (t) => { const g = document.createRange(); g.selectNodeContents(t); const r = g.getClientRects(); return r.length ? [r[0].top, r[r.length - 1].top] : [0, 0]; };
          const ny = [...n.childNodes].map((x) => (x.nodeType === 3 ? esc(x.data) : Math.abs(topp(x.previousSibling)[1] - topp(x.nextSibling)[0]) > 2 ? '-<br>' : '')).join('');
          return [n, html, ny];
        });
        delt.forEach(([n, , ny]) => { n.innerHTML = ny; });
        return () => { delt.forEach(([n, html]) => { n.innerHTML = html; }); sek.style.width = for0.w; skjul.forEach((e, i) => { e.style.display = for0.d[i]; }); if (rull) { rull.style.overflow = for0.o; rull.scrollLeft = for0.x; } };
      },
      utelat: '.skjult, .ov-liste, .ov-rull-hint', pseudo: '.ov-flere',   // det oransje hjørnet er ::before og ::after
      bildeNavn: 'Figurer – Hvem eier hva', bildeEtikett: 'Bilde av rutenettet',
    };
  }

  // ---------- hendelser ----------
  lyttere() {
    const rot = this.rot;
    rot.addEventListener('click', (e) => {
      // et treff i «Vis for»
      const o = e.target.closest && e.target.closest('.ov-vf-valg');
      if (o && rot.contains(o)) { const x = this.vf && this.vf.treff[Number(o.dataset.i)]; if (x) this.velgUtsnitt(x.type, x.id); return; }
      if (e.target.id === 'ov-visfor' && !this.vf) { this.vfTegn(true); return; }
      const b = e.target.closest('button'); if (!b || !rot.contains(b)) return;
      if (b.dataset.ovVisning) { if (b.dataset.ovVisning !== this.S.vis) this.byttVisning(b.dataset.ovVisning); return; }
      if (b.dataset.ovMeny) { this.settMeny(this.apen === b.dataset.ovMeny ? '' : b.dataset.ovMeny); return; }
      if (b.dataset.ovLast) { this.lastNed(b.dataset.ovLast); return; }
      if (b.hasAttribute('data-ov-chipx')) { this.fjernValg(); return; }
      if (b.dataset.ovFane) { if (b.dataset.ovFane !== this.S.fane) { this.gaa({ fane: b.dataset.ovFane }, true); const t = rot.querySelector('#ov-fane-' + this.S.fane); if (t) t.focus(); this.meld('Viser diagrammet ' + t.textContent + '.'); } return; }
      if (b.hasAttribute('data-ov-bredde')) { this.settBredde(!this.hel); return; }
      if (b.dataset.ovFold != null) { this.foldUt(b.dataset.ovFold, Number(b.dataset.n), e.detail === 0); return; }
      if (b.dataset.ovListe != null) {
        // «Vis alle N i listen»: alle tjenestene i gruppen i listen ved siden av treet, som et eget punkt i historikken
        const nk = b.dataset.ovListe, av = this.S.liste === nk;
        this.gaa({ liste: av ? '' : nk }, true);
        const g = this.listeGruppe();
        if (g) { const h = rot.querySelector('#ov-gliste-t'); if (h) h.focus(); this.meld(this.K.tj(g.sv.length) + ' i ' + g.name + ' vises i listen.'); }
        else this.meld('Listen er lukket.');
        return;
      }
      if (b.hasAttribute('data-ov-glukk')) {
        const nk = this.S.liste, g = this.F && this.F.gs.find((x) => x.nk === nk); this.gaa({ liste: '' }, true);
        // fokus tilbake til «Vis alle N i listen», ellers «+ N flere» i gruppen; har den ingen (adressen åpnet listen, og alle tjenestene står i treet), til overskriften
        const fb = rot.querySelector(`.kart-g-flere[data-ov-liste="${CSS.escape(nk)}"]`) || (g && rot.querySelector(`.kart-g-flere[data-j="${g.j}"]`)) || rot.querySelector('#ov-kl-t'); if (fb) fb.focus();
        this.meld('Listen er lukket.');
        return;
      }
      if (b.hasAttribute('data-ov-rapport')) {
        // menyen lukkes, og fokus står på «Last ned» når rapporten lukkes igjen
        this.settMeny('', true);
        const lb = rot.querySelector('#ov-last-ned') || b;
        if (this.opt.rapport) this.opt.rapport(lb);
        return;
      }
      if (b.hasAttribute('data-ov-fjern')) { this.gaa({ mk: '', mm: [], fra: '' }); const h = rot.querySelector('#ov-kl-t'); if (h) h.focus(); /* overskriften: fokus på en gruppe ville fremheve den igjen */ this.meld('Markeringen er fjernet.'); return; }
      if (b.classList.contains('kart-g-gruppe')) {
        const F = this.F, g = F && F.gs[Number(b.dataset.j)]; if (!g) return;
        const mk = g.sel || 'g:' + g.j;
        if (this.S.mm.length) {
          // flere pakker markert (en rolle): klikket markerer bare denne gruppen, som et eget punkt i historikken (Tilbake gir dem igjen)
          this.gaa({ mk, mm: [], fra: '' }, true);
          this.meld(g.name + ' er markert: ' + this.K.tj(g.n) + '. Tilbake i nettleseren markerer alle pakkene igjen.');
          return;
        }
        const av = this.S.mk === mk || this.merketGruppe() === g.j;
        this.gaa({ mk: av ? '' : mk });
        this.meld(av ? 'Markeringen er fjernet.' : g.name + ' er markert: ' + this.K.tj(g.n) + '.');
        return;
      }
      if (b.dataset.ovAlle) {
        const alle = b.dataset.ovAlle === '1'; if (alle === !!this.S.alle) return;
        this.emRullet = ''; this.gaa({ alle }, true);
        const r = rot.querySelector('.ov-rull'); if (r && !this.S.em) r.scrollLeft = 0;
        this.meld(alle ? 'Viser alle tjenesteeierne.' : 'Viser de største tjenesteeierne.');
        return;
      }
      if (b.dataset.ovAz) {
        const k = b.dataset.ovAz, paa = b.dataset.paa === '1'; if (paa === this.S.az.includes(k)) return;
        this.emRullet = ''; this.gaa({ az: ['eiere', 'omrader'].filter((x) => (x === k ? paa : this.S.az.includes(x))).join() }, true);
        const r = rot.querySelector('.ov-rull'); if (r && !this.S.em) r.scrollLeft = 0;
        this.meld((k === 'eiere' ? 'Tjenesteeierne' : 'Fullmaktsområdene') + (paa ? ' står alfabetisk.' : ' er sortert etter antall tjenester.'));
        return;
      }
      if (b.dataset.ovBla) { if (b.getAttribute('aria-disabled') !== 'true') this.blaEiere(Number(b.dataset.ovBla)); return; }
      if (b.dataset.celle) {
        const av = this.S.celle === b.dataset.celle;
        this.rFokus = b.dataset.celle;
        this.gaa({ celle: av ? '' : b.dataset.celle }, true);   // eget punkt i historikken: Tilbake gir rutenettet slik det var
        const v = this.finnCelle(this.S.celle);
        this.meld(av ? 'Listen er lukket.' : v ? this.K.tj(v.rad.celler[v.c].n) + ' er listet under rutenettet.' : '');
        return;
      }
      if (b.hasAttribute('data-ov-lukk')) {
        const c = this.S.celle; this.rFokus = c; this.gaa({ celle: '' }, true);
        const cb = rot.querySelector(`.ov-celle[data-celle="${CSS.escape(c)}"]`); if (cb) cb.focus();
        this.meld('Listen er lukket.');
      }
    });
    // rutenettet: én Tab-stopp, piltastene flytter mellom cellene som har tjenester (Home/End: første/siste i raden,
    // Ctrl+Home/Ctrl+End: første/siste i rutenettet)
    rot.addEventListener('keydown', (e) => {
      const b = e.target.closest && e.target.closest('.ov-celle'); if (!b || e.altKey || e.metaKey) return;
      const alle = [...rot.querySelectorAll('.ov-celle')], r0 = Number(b.dataset.r), c0 = Number(b.dataset.c);
      const i = (x) => ({ r: Number(x.dataset.r), c: Number(x.dataset.c), x });
      const L = alle.map(i), rad = (r) => L.filter((x) => x.r === r), kol = (c) => L.filter((x) => x.c === c);
      // nærmest i retningen; mangler kolonnen en celle i neste rad, brukes den nærmeste cellen i raden
      const loddrett = (d) => { const rr = [...new Set(L.map((x) => x.r))].filter((r) => (d > 0 ? r > r0 : r < r0)).sort((a, b2) => (a - b2) * d);
        for (const r of rr) { const k = rad(r); if (k.length) return k.reduce((m, x) => (Math.abs(x.c - c0) < Math.abs(m.c - c0) ? x : m)).x; } return null; };
      let ny = null;
      if (e.key === 'ArrowRight') ny = (rad(r0).find((x) => x.c > c0) || {}).x;
      else if (e.key === 'ArrowLeft') ny = (rad(r0).filter((x) => x.c < c0).pop() || {}).x;
      else if (e.key === 'ArrowDown') ny = (kol(c0).find((x) => x.r > r0) || {}).x || loddrett(1);
      else if (e.key === 'ArrowUp') ny = (kol(c0).filter((x) => x.r < r0).pop() || {}).x || loddrett(-1);
      else if (e.key === 'Home') ny = e.ctrlKey ? alle[0] : rad(r0)[0].x;
      else if (e.key === 'End') ny = e.ctrlKey ? alle[alle.length - 1] : rad(r0)[rad(r0).length - 1].x;
      else return;
      e.preventDefault();
      if (!ny || ny === b) return;
      alle.forEach((x) => { x.tabIndex = x === ny ? 0 : -1; });
      this.rFokus = ny.dataset.celle;
      ny.focus();
    });
    rot.addEventListener('scroll', (e) => { if (e.target.classList && e.target.classList.contains('ov-rull')) this.rullTegn(); }, true);
    rot.addEventListener('change', (e) => {
      const t = e.target;
      if (t.id === 'ov-gl-sort') { this.gl.s = t.value; this.glisteEndret(); return; }
      if (t.dataset && t.dataset.ovVis) {
        // Tilpass i ArchiMate: huskes i nettleseren, og diagrammet tegnes på nytt (menyen står åpen)
        this.amVis = Object.assign({}, this.amVis, { [t.dataset.ovVis]: t.checked });
        try { localStorage.setItem(AM_VIS_NOKKEL, JSON.stringify(this.amVis)); } catch { /* privat modus o.l. */ }
        this.tegn();
        this.meld((AM_TILPASS.find((x) => x[0] === t.dataset.ovVis) || ['', ''])[1] + (t.checked ? ' vises.' : ' er skjult.'));
        return;
      }
      if (t.dataset && t.dataset.ovUi && t.checked && t.dataset.ovUi !== this.S.ui) {
        this.gaa({ ui: t.dataset.ovUi, mk: this.S.mk[0] === 's' ? this.S.mk : '', mm: [], fra: '', egen: '', liste: '' }, true);
        this.meld('Underinndelt etter ' + this.inndeling() + '.');
      }
    });
    // «Vis for»: søket, piltastene, Enter og Esc (WAI-ARIA combobox); fanene; Esc lukker menyene
    rot.addEventListener('input', (e) => { if (e.target.id === 'ov-visfor') { this.vfTegn(true, -1); const n = this.vf ? this.vf.treff.length : 0; this.meld(n ? n + ' forslag' : 'Ingen treff'); } else if (e.target.id === 'ov-gl-sok') { this.gl.q = e.target.value; this.glisteEndret(); } });
    rot.addEventListener('keydown', (e) => {
      const t = e.target;
      if (t.id === 'ov-visfor') {
        const vf = this.vf, n = vf ? vf.treff.length : 0;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (!vf) { this.vfTegn(true, e.altKey ? -1 : e.key === 'ArrowDown' ? 0 : 1e9); return; }
          if (!n) return;
          const a = vf.aktiv < 0 ? (e.key === 'ArrowDown' ? 0 : n - 1) : (vf.aktiv + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
          this.vfTegn(true, a);
        } else if (e.key === 'Enter') {
          if (!vf) return;
          e.preventDefault();
          const x = vf.treff[vf.aktiv >= 0 ? vf.aktiv : 0]; if (x) this.velgUtsnitt(x.type, x.id);
        } else if (e.key === 'Escape') {
          if (vf) { e.preventDefault(); this.vfTegn(false); } else if (t.value) { e.preventDefault(); t.value = ''; }
        } else if (e.key === 'Tab') this.vfTegn(false);
        return;
      }
      if (t.getAttribute && t.getAttribute('role') === 'tab' && t.dataset.ovFane) {
        const k = AM_FANER.map((f) => f[0]), i = k.indexOf(t.dataset.ovFane);
        const ny = e.key === 'ArrowRight' ? k[(i + 1) % k.length] : e.key === 'ArrowLeft' ? k[(i - 1 + k.length) % k.length] : e.key === 'Home' ? k[0] : e.key === 'End' ? k[k.length - 1] : null;
        if (!ny) return;
        e.preventDefault();
        this.gaa({ fane: ny }, true);
        const nt = rot.querySelector('#ov-fane-' + ny); if (nt) nt.focus();
        this.meld('Viser diagrammet ' + (nt ? nt.textContent : ny) + '.');
        return;
      }
      if (e.key === 'Escape' && this.apen && t.closest && t.closest('.ov-meny')) { e.preventDefault(); this.settMeny('', true); }
    });
    // treffene: et klikk skal ikke ta fokus fra søkefeltet; fokus ut av «Vis for» lukker listen, og ut av en meny lukker menyen
    rot.addEventListener('mousedown', (e) => { if (e.target.closest && e.target.closest('#ov-visfor-liste')) e.preventDefault(); });
    rot.addEventListener('focusout', (e) => {
      const r = e.relatedTarget;
      if (e.target.id === 'ov-visfor' && this.vf && !(r && r.closest && r.closest('.ov-cb'))) this.vfTegn(false);
      const m = e.target.closest && e.target.closest('.ov-meny');
      // et klikk på en etikett (og på knapper i Safari) flytter fokus til <main> rundt menyen: da skal den stå åpen til klikket er tatt imot
      if (m && this.apen && r && !m.contains(r) && !r.contains(m)) this.settMeny('');
    });
    // «Diagrammet som tekst» og forklaringen står åpne når diagrammet tegnes på nytt
    rot.addEventListener('toggle', (e) => { const d = e.target; if (d.dataset && d.dataset.amDet) this.amApne = Object.assign({}, this.amApne, { [d.dataset.amDet]: d.open }); }, true);
    this.vedPeker = (e) => {
      if (!this.rot.isConnected) return;
      if (this.apen && !(e.target.closest && e.target.closest('.ov-meny'))) this.settMeny('');
      if (this.vf && !(e.target.closest && e.target.closest('.ov-cb'))) this.vfTegn(false);
    };
    document.addEventListener('pointerdown', this.vedPeker);
    // pekeren og fokus i grafen fremhever gruppen eller tjenesten og pilene dens
    const pa = (e) => {
      const b = e.target.closest && e.target.closest('.kart-g-gruppe, .kart-g-tjeneste, .kart-g-flere'); if (!b || !rot.contains(b)) return;
      const hv = b.classList.contains('kart-g-tjeneste') ? { s: Number(b.dataset.si) } : { g: Number(b.dataset.j) };
      if (this.hv && this.hv.g === hv.g && this.hv.s === hv.s) return;
      this.hv = hv; this.fremhev();
    };
    const av = (e) => {
      const b = e.target.closest && e.target.closest('.kart-g-gruppe, .kart-g-tjeneste, .kart-g-flere'); if (!b) return;
      if (e.relatedTarget && b.contains(e.relatedTarget)) return;
      this.hv = null; this.fremhev();
    };
    // Navn som ikke får plass i boksen (lange, eller med større tekstavstand, WCAG 1.4.12), vises helt i boblen. Måles når
    // pekeren eller fokus kommer dit; boblen i app.js lytter på document og ser det derfor etterpå.
    const helt = (e) => { const n = e.target.closest('.kart-g-boks')?.querySelector('[data-full]'); if (!n) return;
      if ([...n.children].some((l) => l.scrollWidth > l.clientWidth || l.textContent.includes('…'))) n.dataset.boble = n.dataset.full; else delete n.dataset.boble; };
    rot.addEventListener('pointerover', helt); rot.addEventListener('focusin', helt);
    rot.addEventListener('mouseover', pa); rot.addEventListener('focusin', pa);
    rot.addEventListener('focusin', (e) => this.fokusFri(e.target));
    this.vedRull = () => { if (this.rot.isConnected && this.S.vis === 'klynge') this.klistre(); };
    window.addEventListener('scroll', this.vedRull, { passive: true });
    rot.addEventListener('mouseout', av); rot.addEventListener('focusout', av);
    // ny bredde: grafen legges ut på nytt (vindu, «Hele bredden», rullefelt som kommer og går)
    // Oversikt lever videre når en annen rute vises (app.js setter den inn igjen), så lytterne blir stående; uten siden gjøres ingenting.
    this.vedResize = () => { clearTimeout(this.rTimer); if (!this.rot.isConnected) return; this.rTimer = setTimeout(() => { if (!this.rot.isConnected) return; const el = this.rot.querySelector('.ov-graf'); if (el && Math.floor(el.clientWidth) !== this.sistBredde) this.tegnGraf(); this.rullTegn(); }, 80); };
    if (window.ResizeObserver) { this.ro = new ResizeObserver(this.vedResize); this.ro.observe(rot); }
    window.addEventListener('resize', this.vedResize);
  }
}

/* ---------- ArchiMate: modellen, diagrammene, teksten og Open Exchange-fila (metoder på Oversikt) ---------- */
const AM_METODER = {
  /** Utsnittet som modell: { ok, type, id, navn, roller, pakker, omrader, tj (Map si → tjeneste), eiere, direkte, el (Map nøkkel →
   *  element), rel (relasjoner) }. Alt i utsnittet er med (også det diagrammet samler i «+ N»), så eksporten er fullstendig. */
  amModell(ut) {
    const K = this.K, D = K.D, j = String(ut || '').indexOf(':'), type = j > 0 ? ut.slice(0, j) : '', id = j > 0 ? ut.slice(j + 1) : '';
    const M = { ut, type, id, ok: false, navn: '', roller: [], pakker: [], omrader: [], tj: new Map(), eiere: [], direkte: [], el: new Map(), rel: [], egen: null, utforsk: '#/' };
    let pis = [], eier = -1, utenPakke = [];
    const direkte = [];   // [si, handlingstekst, fra-nøkkel]
    const at = (c) => (c >= 0 && D.acts[c] ? (D.acts[c][1] ? D.acts[c][0] : '') : '');
    if (type === 'pakke') {
      const pi = K.IX.p.get(id); if (pi == null || !K.valid('p:' + pi)) return M;
      pis = [pi]; M.navn = K.pn[pi]; M.utforsk = ovSti('pakke', id);
    } else if (type === 'omrade') {
      const ti = K.IX.th.get(id); if (ti == null || !K.valid('t:' + ti)) return M;
      pis = K.aPf[ti].filter((pi) => D.p[pi][4].length); M.navn = D.th[ti][0]; M.utforsk = this.omrSti(ti);
      if (!pis.length) return M;
    } else if (type === 'eier') {
      eier = K.IX.e.get(id); if (eier == null) return M;
      M.navn = D.e[eier][0]; M.utforsk = ovSti('eier', id);
      const ps = new Set(); K.eS[eier].forEach((si) => K.sPf[si].forEach(([pi]) => ps.add(pi)));
      pis = [...ps];
      // tjenestene som ikke ligger i noen tilgangspakke, er også med (som på eiersiden i Utforsk); tjenester der alle pakkene
      // er skjult med «Data for», er utelatt
      utenPakke = K.eS[eier].filter((si) => !K.sP0[si].length);
      if (!pis.length && !utenPakke.length) return M;
    } else if (type === 'rolle') {
      const ri = K.IX.r.get(id); if (ri == null || !this.amRolleOk(ri)) return M;
      pis = (K.rPf[ri] || []).filter((pi) => D.p[pi][4].length); M.navn = K.rn[ri]; M.utforsk = ovSti('rolle', id);
      (K.rS[ri] || []).forEach(([si, c]) => direkte.push([si, at(c), 'r:' + ri]));
      if (!pis.length && !direkte.length) return M;
    } else if (type === 'egen') {
      const r = this.egne && this.egne.roller.find((x) => x.id === id); if (!r) return M;
      M.navn = r.navn; M.egen = r; M.utforsk = r.href || '#/roller';
      const ps = new Set(r.pakker.map((x) => K.IX.p.get(x)).filter((pi) => pi != null && K.pOk[pi] && D.p[pi][4].length));
      r.roller.forEach((x) => { const ri = K.IX.r.get(x); if (ri != null) (K.rPf[ri] || []).forEach((pi) => { if (D.p[pi][4].length) ps.add(pi); }); });
      pis = [...ps];
      r.tjenester.forEach((t) => { const si = K.IX.s.get(t.id); if (si != null) direkte.push([si, (t.handlinger || []).join(' · '), 'g:' + id]); });
      if (!pis.length && !direkte.length) return M;
    } else return M;
    M.ok = true;
    const nb = (a, b) => a.localeCompare(b, 'nb');
    pis = [...new Set(pis)].filter((pi) => K.pOk[pi]).sort((a, b) => nb(K.pn[a], K.pn[b]));
    const leggTj = (si) => {
      if (!M.tj.has(si)) M.tj.set(si, { si, navn: K.SF[si], e: D.s.e[si], via: [], mal: this.amMal(si) });
      return M.tj.get(si);
    };
    for (const pi of pis) {
      const tj = [];
      D.p[pi][4].forEach((si, k) => { if (eier >= 0 && D.s.e[si] !== eier) return; tj.push([si, at(D.p[pi][5][k])]); });
      if (!tj.length) continue;
      tj.sort((a, b) => nb(K.SF[a[0]], K.SF[b[0]]));
      M.pakker.push({ pi, navn: K.pn[pi], id: D.id.p[pi], ti: D.p[pi][6], tj });
      tj.forEach(([si, h]) => leggTj(si).via.push({ fra: 'p:' + pi, h }));
    }
    // pakkene med flest tjenester i utsnittet først: diagrammene samler resten i «+ N», så de viktigste skal vises
    M.pakker.sort((a, b) => b.tj.length - a.tj.length || nb(a.navn, b.navn));
    direkte.sort((a, b) => nb(K.SF[a[0]], K.SF[b[0]]));
    for (const [si, h, fra] of direkte) { const t = leggTj(si); if (!t.via.some((v) => v.fra === fra)) { t.via.push({ fra, h }); M.direkte.push(si); } }
    // tjenesteeier: tjenestene som ikke ligger i noen tilgangspakke
    M.utenPakke = utenPakke.slice().sort((a, b) => nb(K.SF[a], K.SF[b]));
    M.utenPakke.forEach((si) => leggTj(si));
    // fullmaktsområdene, det med flest tjenester i utsnittet først
    const omN = new Map(); M.pakker.forEach((p) => omN.set(p.ti, (omN.get(p.ti) || 0) + p.tj.length));
    M.omrader = [...omN.keys()].sort((a, b) => omN.get(b) - omN.get(a) || nb(D.th[a][0], D.th[b][0]));
    // rollene pakkene følger av (for en rolle: rollen selv; for en egen rolle: den egne rollen og eldre rollevalg i den).
    // Bare roller i Enhetsregisteret og Privatperson (Folkeregisteret) og vergemålsområdene er Business Role (amRolleOk).
    const rm = new Map(), rolle = (ri, pakker, rid) => ({ k: 'r:' + ri, ri, navn: K.rn[ri], kilde: D.rk[D.r[ri][4]] || '', pakker, id: rid });
    if (type === 'rolle') { const ri = K.IX.r.get(id); rm.set('r:' + ri, rolle(ri, M.pakker.map((p) => p.pi), id)); }
    else if (type === 'egen') {
      rm.set('g:' + id, { k: 'g:' + id, egen: true, navn: M.navn, kilde: 'Tilgangsprofil', pakker: M.pakker.filter((p) => M.egen.pakker.includes(p.id)).map((p) => p.pi), id });
      M.egen.roller.forEach((x) => { const ri = K.IX.r.get(x); if (ri != null && this.amRolleOk(ri)) rm.set('r:' + ri, rolle(ri, M.pakker.filter((p) => (K.rPf[ri] || []).includes(p.pi)).map((p) => p.pi), D.id.r[ri])); });
    } else {
      M.pakker.forEach((p) => (K.pR[p.pi] || []).forEach((ri) => {
        if (!this.amRolleOk(ri)) return;
        if (!rm.has('r:' + ri)) rm.set('r:' + ri, rolle(ri, [], D.id.r[ri]));
        rm.get('r:' + ri).pakker.push(p.pi);
      }));
      // vergemålspakkene følger av vergemålsområdet med samme navn (slått sammen med pakken i dataene)
      const pv = new Map((D.pv || []).map(([pi, vid]) => [pi, vid]));
      M.pakker.forEach((p) => { if (pv.has(p.pi)) rm.set('v:' + p.pi, { k: 'v:' + p.pi, vergemal: true, navn: p.navn, kilde: 'Vergemålsområde', pakker: [p.pi], id: pv.get(p.pi), pakkeId: p.id }); });
    }
    const kildeRang = (r) => (r.egen ? 0 : 1);
    M.roller = [...rm.values()].sort((a, b) => kildeRang(a) - kildeRang(b) || b.pakker.length - a.pakker.length || nb(a.navn, b.navn));
    // tjenesteeierne, flest tjenester først
    const em = new Map();
    for (const t of M.tj.values()) { if (!em.has(t.e)) em.set(t.e, []); em.get(t.e).push(t.si); }
    M.eiere = [...em.keys()].map((e) => ({ e, k: 'e:' + e, navn: e >= 0 ? D.e[e][0] : 'Ukjent eier', id: e >= 0 ? D.id.e[e] : '', tj: em.get(e) }))
      .sort((a, b) => b.tj.length - a.tj.length || nb(a.navn, b.navn));
    this.amElementer(M);
    return M;
  },
  /** Notisen når lenken ber om ArchiMate for en «rolle» som ikke tegnes (brukertypen, rollene i Digitalt dødsbo), ellers null. */
  amIkkeRolleNotis(ut) {
    const m = /^rolle:(.+)$/.exec(String(ut || '')), ri = m ? this.K.IX.r.get(m[1]) : null;
    if (ri == null || this.amRolleOk(ri)) return null;
    return { navn: '', tekst: `«${this.K.rn[ri]}» (${((t) => t.charAt(0).toLowerCase() + t.slice(1))(rolleKildeTekst(this.K.D.rk[this.K.D.r[ri][4]]))}) er ikke en rolle i Enhetsregisteret eller Folkeregisteret og tegnes ikke i ArchiMate. Diagrammet viser standardutsnittet.` };
  },
  /** Om rollen tegnes som Business Role i ArchiMate (se AM_ROLLEKILDER). */
  amRolleOk(ri) { const D = this.K.D; return AM_ROLLEKILDER.has(D.rk[D.r[ri][4]]); },
  /** Målsystemene til en tjeneste: fra GET /api/malsystemer når svaret er hentet, ellers app-id-en i kartdataene. */
  amMal(si) {
    const K = this.K, tid = K.D.id.s[si];
    if (this.mal && this.mal.tjenester) return (this.mal.tjenester[tid] || []).map((x) => ({ type: x.type, ref: x.referanse }));
    return K.AU[si] ? [{ type: 'ApplicationId', ref: K.AU[si] }] : [];
  },
  /** Elementene og relasjonene i modellen (alle, også dem diagrammet samler). */
  amElementer(M) {
    const K = this.K, D = K.D, el = M.el, rel = M.rel, sett = new Set();
    const nyEl = (k, type, navn, eg = {}, dok = '') => { if (!el.has(k)) el.set(k, { k, type, navn, eg, dok }); return k; };
    const nyRel = (type, fra, til, navn = '', eg = {}, rettet = false) => { const k = type + ':' + fra + '>' + til; if (!sett.has(k)) { sett.add(k); rel.push({ k, type, fra, til, navn, eg, rettet }); } };
    for (const ti of M.omrader) nyEl('t:' + ti, 'omrade', D.th[ti][0], { kilde: 'Fullmaktsområde i Altinn', id: D.id.th[ti] });
    for (const r of M.roller) nyEl(r.k, r.egen ? 'egen' : 'rolle', r.navn, r.egen ? { kilde: 'Tilgangsprofil på tilganger.no' } : { kilde: rolleKildeTekst(r.kilde), id: r.vergemal ? 'urn:altinn:external-role:cra:' + r.id : r.id });
    for (const p of M.pakker) {
      nyEl('p:' + p.pi, 'pakke', p.navn, { kilde: 'Tilgangspakke i Altinn', urn: 'urn:altinn:accesspackage:' + p.id, id: p.id, tjenester: String(p.tj.length) });
      nyRel('Aggregation', 't:' + p.ti, 'p:' + p.pi);
    }
    for (const r of M.roller) for (const pi of r.pakker) nyRel('Association', r.k, 'p:' + pi, 'får automatisk', {}, true);
    for (const e of M.eiere) nyEl(e.k, 'eier', e.navn, { kilde: 'Tjenesteeier i ressursregisteret', id: e.id });
    for (const t of M.tj.values()) {
      const tid = D.id.s[t.si];
      nyEl('s:' + t.si, 'tjeneste', t.navn, { kilde: 'Tjeneste i ressursregisteret', id: tid, urn: 'urn:altinn:resource:' + tid, malsystem: t.mal.length ? t.mal.map((m) => m.ref).join(', ') : 'ikke oppgitt' });
      for (const v of t.via) {
        if (v.fra[0] === 'p') nyRel('Association', v.fra, 's:' + t.si, 'gir tilgang til', v.h ? { handlinger: v.h } : { handlinger: 'Uten regel' }, true);
        else nyRel('Association', v.fra, 's:' + t.si, 'får direkte tilgang til', v.h ? { handlinger: v.h } : {}, true);
      }
      nyRel('Association', 'e:' + t.e, 's:' + t.si, 'eier', {}, true);
      for (const m of t.mal) {
        if (m.type === 'ApplicationId') { const k = 'ma:' + m.ref; nyEl(k, 'app', 'Altinn-app ' + m.ref, { kilde: 'App-id i tjenesteregisteret (ApplicationId)', referanse: m.ref }); nyRel('Realization', k, 's:' + t.si); }
        else { const k = 'mi:' + m.ref; nyEl(k, 'scope', 'API ' + m.ref, { kilde: 'Maskinporten-scope i tjenesteregisteret (MaskinportenScope)', referanse: m.ref }); nyRel('Assignment', k, 's:' + t.si, 'eksponerer'); }
      }
    }
    // plattformen
    nyEl('k:autorisasjon', 'komp', AM_PLATTFORM['k:autorisasjon'][0], { kilde: 'Altinn 3' }, AM_PLATTFORM['k:autorisasjon'][1]);
    nyEl('k:ressursregister', 'komp', AM_PLATTFORM['k:ressursregister'][0], { kilde: 'Altinn 3' }, AM_PLATTFORM['k:ressursregister'][1]);
    if ([...M.tj.values()].some((t) => t.mal.some((m) => m.type === 'MaskinportenScope'))) nyEl('k:maskinporten', 'komp', AM_PLATTFORM['k:maskinporten'][0], { kilde: 'Digdir' }, AM_PLATTFORM['k:maskinporten'][1]);
    nyEl('n:altinn3', 'node', 'Altinn 3-plattformen', { kilde: 'Altinn 3' }, 'Kjører autorisasjonen, ressursregisteret og Altinn-appene');
    for (const k of ['k:autorisasjon', 'k:ressursregister']) nyRel('Serving', 'n:altinn3', k, 'betjener');
    M.nyEl = nyEl; M.nyRel = nyRel;
  },
  /** Elementene bare «Systemer» viser (systembrukeren, virksomheten og sluttbrukersystemet, som er et eksempel). */
  amSystemElementer(M) {
    const { nyEl, nyRel } = M;
    nyEl('b:virksomhet', 'aktor', 'Virksomheten', { kilde: 'Eksempel' }, 'Virksomheten som har gitt systembrukeren tilgang');
    nyEl('b:systembruker', 'sysrolle', 'Systembruker', { kilde: 'Systembruker i Altinn' }, 'Har fått tilgangspakkene i utsnittet');
    nyEl('k:sluttbruker', 'eksempel', 'Sluttbrukersystem (eksempel)', { kilde: 'Eksempel, ikke fra dataene' }, 'For eksempel et lønnssystem. Tegnet som eksempel.');
    nyEl('k:maskinporten', 'komp', AM_PLATTFORM['k:maskinporten'][0], { kilde: 'Digdir' }, AM_PLATTFORM['k:maskinporten'][1]);
    nyRel('Assignment', 'b:virksomhet', 'b:systembruker', 'har');
    nyRel('Serving', 'k:sluttbruker', 'b:virksomhet', 'betjener');
    nyRel('Association', 'b:systembruker', 'k:autorisasjon', 'registrert i', {}, true);
    nyRel('Flow', 'k:sluttbruker', 'k:maskinporten', 'ber om token');
    nyRel('Flow', 'k:maskinporten', 'k:autorisasjon', 'sjekker systembrukeren');
    for (const p of M.pakker) nyRel('Association', 'b:systembruker', 'p:' + p.pi, 'har fått', {}, true);
    for (const k of M.el.keys()) {
      if (k.startsWith('ma:') || k.startsWith('mi:')) { nyRel('Flow', 'k:sluttbruker', k, 'kaller med token'); nyRel('Flow', k, 'k:autorisasjon', 'spør om tilgang'); }
    }
  },

  /* ---------- diagrammene ---------- */
  /** Boks i et diagram. b: { k, el, ikon, x, y, w, h, t, u, fyll, stipl, href, aria, rx, eksempel } */
  amBoks(L, b) { L.bokser.push(Object.assign({ rx: 0, fyll: AM_F.ap }, b)); return L.bokser[L.bokser.length - 1]; },
  amLag(L, navn, y, h, bg) { L.lag.push({ navn, y, h, bg }); },
  amHref(ut) { return '#/datakart?' + this.hashFor(Object.assign({}, this.S, { vis: 'archimate', ut })); },
  /** Lenken og navnet til en boks som bytter utsnitt (rolle, pakke, eier, område). */
  amLenke(type, id) {
    const tn = { rolle: 'rollen', pakke: 'tilgangspakken', eier: 'tjenesteeieren', omrade: 'fullmaktsområdet', egen: 'tilgangsprofilen' }[type];
    return { href: this.amHref(type + ':' + id), aria: `${AM_TYPE[type]}. Vis ArchiMate for ${tn}` };
  },
  /** Undertittelen til en rolle i diagrammet: registeret rollen er fra (Enhetsregisteret, Folkeregisteret). */
  amRolleU(r) { return r.egen ? 'Tilgangsprofil' : r.vergemal ? 'Vergemålsområde' : r.kilde && r.kilde !== 'Ukjent' ? r.kilde : 'Rolle'; },
  /** Linjen (assosiasjon) fra en rolle til en pakke som følger av den. */
  amRolleRel(r, pi) { return 'Association:' + r.k + '>p:' + pi; },
  amMalTekst(t) {
    const a = t.mal.find((m) => m.type === 'ApplicationId'), s = t.mal.find((m) => m.type === 'MaskinportenScope');
    return a ? 'Altinn-app ' + a.ref : s ? 'API ' + s.ref : '';
  },
  /** Målsystemboksen under en tjeneste (Lagdelt): Altinn-app, API-scope eller «Målsystem ikke oppgitt». */
  amMalBoks(L, t, x, y, w, V) {
    const a = t.mal.find((m) => m.type === 'ApplicationId'), s = t.mal.find((m) => m.type === 'MaskinportenScope');
    if (a || s) {
      const m = a || s, k = (a ? 'ma:' : 'mi:') + m.ref;
      this.amBoks(L, { k: 'm' + t.si + ':' + k, el: k, ikon: a ? 'komp' : 'grensesnitt', x, y, w, h: 28, t: (a ? 'Altinn-app ' : 'API ') + m.ref, fyll: AM_F.ap, liten: true });
      L.linjer.push({ type: a ? 'realisering' : 'tilordning', rel: [(a ? 'Realization:' : 'Assignment:') + k + '>s:' + t.si], d: amSti(x + w / 2, y, x + w / 2, y - 14, false) });
      return true;
    }
    if (!V.mangler) return false;
    this.amBoks(L, { k: 'x' + t.si, el: null, ikon: 'komp', x, y, w, h: 28, t: 'Målsystem ikke oppgitt', fyll: AM_F.mangler, stipl: true, mangler: true, liten: true });
    return true;
  },
  /** Lagdelt: rollene, pakkene (i fullmaktsområdene) og eierne i forretningslaget, tjenestene med målsystem og plattformen i
   *  applikasjonslaget og Altinn 3-plattformen i teknologilaget. Få tjenester (høyst 16 fra høyst 3 eiere og 3 pakker): én boks
   *  per tjeneste, gruppert per eier. Ellers én kolonne per pakke med de første tjenestene og «+ N tjenester». */
  amLagdelt(M, V) {
    const L = amNy(), W = AM_W, K = this.K, D = K.D;
    const tjMode = M.tj.size <= 16 && M.pakker.length <= 3 && M.eiere.length <= 3 && !M.direkte.length;
    L.modus = tjMode ? 'tjenester' : 'pakker';
    let y = 36;
    // roller
    const rb = new Map(), rolleY = y;
    if (V.roller && M.roller.length) {
      // pakkemodus: rollene står over pakkene (høyre kolonne er til eierne og plattformen)
      const bredR = tjMode ? W - 80 : W - 80 - 270, maks = Math.max(3, Math.floor((bredR + 16) / (168 + 16))), vis = M.roller.length > maks ? M.roller.slice(0, maks - 1) : M.roller, n = vis.length + (vis.length < M.roller.length ? 1 : 0), rw = 168, g = 16;
      let x = 40 + (bredR - (n * rw + (n - 1) * g)) / 2;
      for (const r of vis) {
        const l = r.egen ? { href: '', aria: '' } : r.vergemal ? this.amLenke('pakke', r.pakkeId) : this.amLenke('rolle', r.id);
        rb.set(r.k, this.amBoks(L, { k: r.k, el: r.k, ikon: 'rolle', x, y, w: rw, h: 42, rx: 10, t: r.navn, u: this.amRolleU(r), fyll: AM_F.fo, href: r.egen ? '' : l.href, aria: l.aria }));
        x += rw + g;
      }
      if (vis.length < M.roller.length) this.amBoks(L, { k: 'r+', el: null, ikon: '', x, y, w: rw, h: 42, rx: 10, t: '+ ' + amTall(M.roller.length - vis.length, 'rolle', 'roller'), u: 'Se alle i Utforsk', fyll: AM_F.fo, stipl: true, flere: true, href: M.utforsk, aria: '' });
      y += 42 + 80;
    }
    // pakkene: kolonnene (pakkemodus) eller midtstilt (tjenestemodus)
    const pakkeY = y, ph = 56;
    // de pakkene som har flest tjenester i utsnittet (M.pakker er sortert slik), gruppert etter fullmaktsområde så rammene
    // rundt områdene ikke overlapper
    const ekstra = (M.direkte.length ? 1 : 0) + (M.utenPakke.length ? 1 : 0), maksP = 5 - (ekstra > 1 ? 1 : 0);
    const visP = (M.pakker.length > maksP ? M.pakker.slice(0, maksP - 1) : M.pakker.slice()).sort((a, b) => M.omrader.indexOf(a.ti) - M.omrader.indexOf(b.ti) || b.tj.length - a.tj.length);
    const flereP = M.pakker.length - visP.length;
    L.visP = visP.length; L.flereP = flereP;
    const kol = [...visP.map((p) => ({ p })), ...(flereP ? [{ flere: flereP }] : []), ...(M.direkte.length ? [{ direkte: true }] : []), ...(M.utenPakke.length && !tjMode ? [{ uten: true }] : [])];
    const hoyreB = tjMode ? 0 : 270;   // pakkemodus: høyre kolonne til eierne og plattformen
    const bred = W - 80 - hoyreB, n = Math.max(1, kol.length);
    const kw = tjMode ? (n === 1 ? 300 : 260) : Math.min(230, (bred - (n - 1) * 16) / n), kg = tjMode ? 20 : 16;
    let x0 = 40 + (bred - (n * kw + (n - 1) * kg)) / 2;
    const pb = new Map();
    kol.forEach((c, i) => {
      c.x = x0 + i * (kw + kg); c.w = kw;
      if (c.p) {
        const l = this.amLenke('pakke', c.p.id, c.p.navn);
        pb.set(c.p.pi, this.amBoks(L, { k: 'p:' + c.p.pi, el: 'p:' + c.p.pi, ikon: 'kontrakt', x: c.x, y: pakkeY, w: kw, h: ph, t: c.p.navn, u: (tjMode ? 'Tilgangspakke · ' : '') + K.tj(c.p.tj.length), fyll: AM_F.fo, href: l.href, aria: l.aria, wrap: !tjMode }));
      } else if (c.flere) {
        this.amBoks(L, { k: 'p+', el: null, ikon: '', x: c.x, y: pakkeY, w: kw, h: ph, t: '+ ' + amTall(c.flere, 'pakke', 'pakker'), u: 'med færre tjenester', fyll: AM_F.fo, stipl: true, flere: true, href: M.utforsk, aria: 'Se alle ' + M.pakker.length + ' pakkene i Utforsk' });
      }
    });
    // fullmaktsområdene rundt pakkene sine (Grouping). En smal ramme får navnet på to linjer (uten «Fullmaktsområde:», ikonet
    // øverst til høyre viser at det er en gruppering), så navnet kan leses
    const omrR = [];
    for (const ti of M.omrader) {
      const bx = [...pb.entries()].filter(([pi]) => D.p[pi][6] === ti).map(([, b]) => b); if (!bx.length) continue;
      // (rammene til områder side om side skal ikke overlappe: margen er under halve mellomrommet mellom kolonnene)
      const m = Math.min(12, kg / 2 - 2), x1 = Math.min(...bx.map((b) => b.x)) - m, x2 = Math.max(...bx.map((b) => b.x + b.w)) + m;
      omrR.push({ ti, x1, x2, to: amBredde('Fullmaktsområde: ' + D.th[ti][0], 12) > x2 - x1 - 40 });
    }
    // er én tittel for lang, står alle uten «Fullmaktsområde:» (likt), og smale rammer får navnet på to linjer
    const kortO = omrR.some((r) => r.to), fTopp = omrR.some((r) => amBredde(D.th[r.ti][0], 12) > r.x2 - r.x1 - 40) ? 42 : 28;
    for (const r of omrR) {
      const ti = r.ti, l = this.amLenke('omrade', D.id.th[ti], D.th[ti][0]);
      L.rammer.push({ k: 't:' + ti, el: 't:' + ti, x: r.x1, y: pakkeY - fTopp, w: r.x2 - r.x1, h: ph + fTopp + 12, t: 'Fullmaktsområde: ' + D.th[ti][0], kort: kortO ? D.th[ti][0] : '', toLinjer: fTopp > 28, stipl: true, ikon: 'gruppe', href: l.href, aria: l.aria });
    }
    // der linjen fra en rolle går inn i rammen: midt på pakken, eller til høyre for tittelen når tittelen er så bred at linjen
    // ellers ville krysset den
    const innX = (p) => {
      const f = L.rammer.find((x) => x.k === 't:' + D.p[p.pi][6]), t0 = f ? f.kort || f.t : '', mx = f ? f.w - 40 : 0;
      const tw = !f ? 0 : f.toLinjer && amBredde(t0, 12) > mx ? Math.min(mx, Math.max(...(() => { const l1 = amDel(t0, 12, mx)[0]; return [amBredde(l1, 12), amBredde(t0.slice(l1.length + 1), 12)]; })())) : Math.min(mx, amBredde(t0, 12));
      const midt = p.x + p.w / 2;
      return !f || f.x + 10 + tw + 6 < midt ? midt : p.x + p.w - 14;
    };
    // rolle–pakke: én linje per rolle og pakke; med mange (over 28) én linje per rolle til fullmaktsområdet
    const par = [];
    for (const r of M.roller) { const b = rb.get(r.k); if (!b) continue; for (const pi of r.pakker) if (pb.has(pi)) par.push([r, b, pi]); }
    if (par.length <= 12) {
      for (const [r, b, pi] of par) { const p = pb.get(pi), ix = innX(Object.assign({ pi }, p)); L.linjer.push({ type: 'assosiasjon', rel: [this.amRolleRel(r, pi)], d: amSti(b.x + b.w / 2, b.y + b.h, ix, pakkeY - fTopp) + ` L${r1(ix)} ${pakkeY}` }); }
    } else {
      const sett = new Set();
      for (const [r, b, pi] of par) {
        const ti = D.p[pi][6], f = L.rammer.find((x) => x.k === 't:' + ti), k = r.k + '>' + ti; if (!f || sett.has(k)) continue; sett.add(k);
        L.linjer.push({ type: 'assosiasjon', rel: r.pakker.filter((p) => D.p[p][6] === ti).map((p) => this.amRolleRel(r, p)), d: amSti(b.x + b.w / 2, b.y + b.h, f.x + f.w - 30, f.y) });
      }
    }
    y = pakkeY + ph + 22;
    const appTopp = (yy) => yy;
    let yA, bunnF;
    const rammeTj = [];
    if (tjMode) {
      // tjenestemodus: rammer per eier side om side, med tjenestene i et rutenett og målsystemet under hver tjeneste
      const grupper = V.eiere ? M.eiere : [{ k: '', navn: '', tj: [...M.tj.keys()] }];
      const ng = grupper.length, gap = 24, fw = (W - 80 - (ng - 1) * gap) / ng, kolTj = ng === 1 ? 4 : ng === 2 ? 2 : 1;
      // eierne står på høyde med pakkene når de får plass til høyre for fullmaktsområdet, ellers under
      const fx1 = Math.max(40, ...L.rammer.map((f) => f.x + f.w), ...[...pb.values()].map((b) => b.x + b.w));
      const eierHoyre = grupper.every((g, gi) => 40 + gi * (fw + gap) + fw - Math.min(220, fw - 120) - 10 > fx1 + 24);
      const eierY = eierHoyre ? pakkeY + 5 : y + 18, eh = 46;
      bunnF = (V.eiere && !eierHoyre ? eierY + eh : y) + 28;
      yA = bunnF;
      const radH = 44 + 16 + 28 + 18;
      let maksH = 0;
      grupper.forEach((g, gi) => {
        const fx = 40 + gi * (fw + gap), fy = yA + 34, rader = Math.ceil(g.tj.length / kolTj), fh = 34 + rader * radH + 4;
        const tittel = g.navn ? 'Tjenester fra ' + g.navn : 'Tjenester i utsnittet';
        rammeTj.push({ g, fx, fy, fw, fh });
        L.rammer.push({ k: 'f:' + gi, el: null, x: fx, y: fy, w: fw, h: fh, t: tittel, stipl: true });
        const cw = (fw - 32 - (kolTj - 1) * 14) / kolTj;
        g.tj.slice().sort((a, b) => K.SF[a].localeCompare(K.SF[b], 'nb')).forEach((si, i) => {
          const t = M.tj.get(si), r = Math.floor(i / kolTj), c = i % kolTj, x = fx + 16 + c * (cw + 14), yy = fy + 34 + r * radH;
          const hl = [...new Set(t.via.map((v) => v.h).filter(Boolean))].join(' / ');
          this.amBoks(L, { k: 's:' + si, el: 's:' + si, ikon: 'tjeneste', x, y: yy, w: cw, h: 44, rx: 10, t: t.navn, u: V.handlinger ? hl || 'Uten regel' : '', fyll: AM_F.ap, href: ovSti('tjeneste', D.id.s[si]), aria: 'Tjeneste. Åpne tjenesten i Utforsk' });
          this.amMalBoks(L, t, x + 18, yy + 60, cw - 36, V);
        });
        maksH = Math.max(maksH, fh);
        if (V.eiere && g.k) {
          const ew = Math.min(220, fw - 120), ex = fx + fw - ew - 10, l = this.amLenke('eier', g.id, g.navn);
          this.amBoks(L, { k: g.k, el: g.k, ikon: 'aktor', x: ex, y: eierY, w: ew, h: eh, t: g.navn, u: 'Tjenesteeier · ' + K.tj(g.tj.length), fyll: AM_F.fo, href: l.href, aria: l.aria });
          L.linjer.push({ type: 'eier', rel: g.tj.map((si) => 'Association:' + g.k + '>s:' + si), d: amSti(ex + ew / 2, eierY + eh, ex + ew / 2, fy, false), lbl: { x: ex + ew / 2 + 6, y: fy - 8, t: 'eier' } });
        }
      });
      // pakke → rammene med tjenestene: ned fra pakken, bort til rammen, ned til rammen
      const busY = pakkeY + ph + 12 + (V.eiere ? 0 : 6);
      for (const p of M.pakker) {
        const b = pb.get(p.pi); if (!b) continue;
        rammeTj.forEach((f, fi) => {
          const mine = p.tj.filter(([si]) => f.g.tj.includes(si)); if (!mine.length) return;
          const dx = ng === 1 ? b.x + b.w / 2 : f.fx + 40 + fi * 0;
          const sx = b.x + b.w / 2 + (M.pakker.length > 1 ? 0 : 0);
          const d = Math.abs(sx - dx) < 1 ? amSti(sx, b.y + b.h, dx, f.fy, false) : `M${r1(sx)} ${r1(b.y + b.h)} L${r1(sx)} ${r1(busY)} L${r1(dx)} ${r1(busY)} L${r1(dx)} ${r1(f.fy)}`;
          const hl = [...new Set(mine.map(([, h]) => h).filter(Boolean))];
          L.linjer.push({ type: 'assosiasjon', rel: mine.map(([si]) => 'Association:p:' + p.pi + '>s:' + si), d, lbl: { x: dx + 8, y: f.fy - 10, t: 'gir tilgang til ' + K.tj(mine.length) + (V.handlinger && hl.length === 1 ? ' (' + hl[0] + ')' : '') } });
        });
      }
      y = yA + 34 + maksH + 22;
    } else {
      // pakkemodus: én kolonne per pakke med de første tjenestene, «+ N tjenester» og målsystemene oppsummert
      bunnF = y + 10;
      yA = bunnF;
      let maksY = yA + 40;
      const yS = yA + 40, sh = 50;
      kol.forEach((c) => {
        let tjs = [], fra = '', tittelHref = M.utforsk;
        if (c.p) { tjs = c.p.tj; fra = 'p:' + c.p.pi; tittelHref = ovSti('pakke', c.p.id); }
        else if (c.direkte) {
          tjs = M.direkte.map((si) => [si, (M.tj.get(si).via.find((v) => v.fra[0] !== 'p') || {}).h || '']);
          fra = M.type === 'egen' ? 'g:' + M.id : 'r:' + K.IX.r.get(M.id);
          L.rammer.push({ k: 'dk', el: null, x: c.x - 8, y: pakkeY - 8, w: c.w + 16, h: ph + 16, t: '', stipl: true });
          this.amBoks(L, { k: 'dk-t', el: null, ikon: '', x: c.x, y: pakkeY, w: c.w, h: ph, t: M.type === 'egen' ? 'Enkelttilganger' : 'Direkte fra rollen', u: K.tj(tjs.length), fyll: AM_F.fo, stipl: true, notat: true });
          const b = rb.get(fra);
          if (b) L.linjer.push({ type: 'assosiasjon', rel: tjs.map(([si]) => 'Association:' + fra + '>s:' + si), d: amSti(b.x + b.w / 2, b.y + b.h, c.x + c.w / 2, pakkeY - 8) });
        } else if (c.uten) {
          // tjenesteeier: tjenestene som ikke ligger i noen tilgangspakke (bare eier–tjeneste)
          tjs = M.utenPakke.map((si) => [si, '']); fra = 'u'; tittelHref = M.utforsk;
          this.amBoks(L, { k: 'up-t', el: null, ikon: '', x: c.x, y: pakkeY, w: c.w, h: ph, t: 'Ikke i noen tilgangspakke', u: K.tj(tjs.length), fyll: AM_F.fo, stipl: true, notat: true, wrap: true });
        } else return;
        const vis = tjs.length > 4 ? tjs.slice(0, 3) : tjs;
        let yy = yS;
        vis.forEach(([si, h]) => {
          const t = M.tj.get(si);
          this.amBoks(L, { k: 's:' + si + '@' + fra, el: 's:' + si, ikon: 'tjeneste', x: c.x, y: yy, w: c.w, h: sh, rx: 10, wrap: true, liten: true, t: t.navn, u: V.handlinger && h ? h : t.e >= 0 ? D.e[t.e][0] : '', fyll: AM_F.ap, href: ovSti('tjeneste', D.id.s[si]), aria: 'Tjeneste. Åpne tjenesten i Utforsk' });
          yy += sh + 10;
        });
        if (tjs.length > vis.length) {
          this.amBoks(L, { k: 's+' + fra, el: null, ikon: '', x: c.x, y: yy, w: c.w, h: 30, rx: 10, t: '+ ' + K.tj(tjs.length - vis.length), fyll: AM_F.ap, stipl: true, flere: true, href: tittelHref, aria: `Se alle ${K.tj(tjs.length)} i Utforsk` });
          yy += 40;
        }
        // målsystemene i kolonnen, oppsummert
        const ms = tjs.map(([si]) => M.tj.get(si)), na = ms.filter((t) => t.mal.some((m) => m.type === 'ApplicationId')).length, nsc = ms.filter((t) => !t.mal.some((m) => m.type === 'ApplicationId') && t.mal.some((m) => m.type === 'MaskinportenScope')).length, nu = ms.length - na - nsc;
        const deler = [na ? amTall(na, 'Altinn-app', 'Altinn-apper') : '', nsc ? nsc + ' API' : '', V.mangler && nu ? nu + ' ikke oppgitt' : ''].filter(Boolean);
        if (deler.length) { const nh = 28 + deler.length * 16; this.amBoks(L, { k: 'mn' + fra, el: null, ikon: '', x: c.x, y: yy + 4, w: c.w, h: nh, t: 'Målsystem', linjer: deler, fyll: AM_F.mangler, notat: true, liten: true }); yy += nh + 10; }
        if (c.p) { const b = pb.get(c.p.pi); L.linjer.push({ type: 'assosiasjon', rel: tjs.map(([si]) => 'Association:p:' + c.p.pi + '>s:' + si), d: amSti(b.x + b.w / 2, b.y + b.h, c.x + c.w / 2, yS, false), lbl: { x: c.x + c.w / 2 + 6, y: b.y + b.h + 27, t: K.tj(tjs.length) } }); }
        maksY = Math.max(maksY, yy);
      });
      // eierne til høyre i forretningslaget
      if (V.eiere && M.eiere.length) {
        const ex = W - 40 - 230, maksE = 4, visE = M.eiere.length > maksE ? M.eiere.slice(0, maksE - 1) : M.eiere;
        let ey = Math.min(rolleY, pakkeY) + 18;
        const tot = (visE.length + (visE.length < M.eiere.length ? 1 : 0));
        const eh = Math.max(30, Math.min(46, (pakkeY + ph - ey - (tot - 1) * 6) / tot));
        L.tekster.push({ x: ex, y: ey - 6, t: 'Tjenesteeiere', fet: true });
        visE.forEach((e) => { const l = this.amLenke('eier', e.id, e.navn); this.amBoks(L, { k: e.k, el: e.k, ikon: 'aktor', x: ex, y: ey, w: 230, h: eh, t: e.navn, u: eh >= 40 ? K.tj(e.tj.length) : '', fyll: AM_F.fo, href: l.href, aria: l.aria }); ey += eh + 6; });
        if (visE.length < M.eiere.length) this.amBoks(L, { k: 'e+', el: null, ikon: '', x: ex, y: ey, w: 230, h: eh, t: '+ ' + amTall(M.eiere.length - visE.length, 'tjenesteeier', 'tjenesteeiere'), fyll: AM_F.fo, stipl: true, flere: true, href: M.utforsk, aria: 'Se alle tjenesteeierne i Utforsk' });
      }
      y = maksY + 10;
    }
    // plattformen i applikasjonslaget
    const kk = ['k:autorisasjon', 'k:ressursregister', ...(M.el.has('k:maskinporten') ? ['k:maskinporten'] : [])];
    let plattform;
    if (tjMode) {
      const pw = 250, g = 20, px = (W - (kk.length * pw + (kk.length - 1) * g)) / 2;
      plattform = kk.map((k, i) => this.amBoks(L, { k, el: k, ikon: 'komp', x: px + i * (pw + g), y: y + 4, w: pw, h: 42, t: AM_PLATTFORM[k][0], u: AM_PLATTFORM[k][1], fyll: AM_F.ap }));
      y += 4 + 42 + 24;
    } else {
      const px = W - 40 - 230; let py = yA + 40;
      L.rammer.push({ k: 'pl', el: null, x: px - 10, y: py - 30, w: 250, h: kk.length * 50 + 36, t: kk.includes('k:maskinporten') ? 'Altinn 3 og Maskinporten' : 'Altinn 3 (systemer)', stipl: false, fyll: '#d9f6f6' });
      plattform = kk.map((k) => { const b = this.amBoks(L, { k, el: k, ikon: 'komp', x: px, y: py, w: 230, h: 42, t: AM_PLATTFORM[k][0], u: AM_PLATTFORM[k][1], fyll: AM_F.ap }); py += 50; return b; });
      y = Math.max(y, py + 16);
    }
    const yT = y;
    this.amLag(L, 'Forretningslag', 0, bunnF, AM_F.bgF);
    this.amLag(L, 'Applikasjonslag', bunnF, yT - bunnF, AM_F.bgA);
    if (V.teknologi) {
      const nw = 420, nx = tjMode ? (W - nw) / 2 : W - 40 - 230 - 95 - 60, ny = yT + 34;
      const nxx = tjMode ? nx : Math.min(W - 40 - nw, nx);
      this.amBoks(L, { k: 'n:altinn3', el: 'n:altinn3', ikon: 'node', x: nxx, y: ny, w: nw, h: 52, t: 'Altinn 3-plattformen', u: 'Kjører autorisasjonen, ressursregisteret og Altinn-appene', fyll: AM_F.te });
      // én betjener-linje til hver Altinn-komponent (Maskinporten er Digdirs egen tjeneste og kjører ikke på Altinn 3)
      const alt = plattform.filter((b) => b.k !== 'k:maskinporten');
      if (tjMode) {
        alt.forEach((b, i) => { const sx = nxx + nw * (i + 1) / (alt.length + 1); L.linjer.push({ type: 'betjening', rel: ['Serving:n:altinn3>' + b.k], d: amSti(sx, ny, b.x + b.w / 2, b.y + b.h), lbl: i === 0 ? { x: sx + 8, y: ny - 8, t: 'betjener' } : null }); });
      } else {
        // pakkemodus: komponentene står under hverandre til høyre; linjene går opp langs høyre kant og inn til hver komponent
        const kx = W - 14;
        alt.forEach((b, i) => L.linjer.push({ type: 'betjening', rel: ['Serving:n:altinn3>' + b.k], d: `M${r1(nxx + nw)} ${r1(ny + 26)} H${kx} V${r1(b.y + b.h / 2)} H${r1(b.x + b.w)}`, lbl: i === 0 ? { x: kx - 58, y: ny - 12, t: 'betjener' } : null }));
      }
      L.H = ny + 52 + 26;
      this.amLag(L, 'Teknologilag', yT, L.H - yT, AM_F.bgT);
    } else L.H = yT;
    L.forklaring = tjMode
      ? 'Lagdelt visning: rollene, pakken og tjenesteeierne i forretningslaget (gult), tjenestene med målsystemet under og Altinn-komponentene i applikasjonslaget (blått)' + (V.teknologi ? ', og plattformen i teknologilaget (grønt).' : '.')
      : 'Lagdelt visning med én kolonne per tilgangspakke: de første tjenestene i pakken, «+ N tjenester» med lenke til Utforsk og målsystemene oppsummert. Utsnittet har for mange tjenester til at alle kan tegnes'
        + (flereP ? `, så de ${visP.length} pakkene med flest tjenester er tegnet, og de andre ${flereP} er samlet i «+ ${flereP} pakker»` : '')
        + (M.utenPakke.length ? `. ${K.tj(M.utenPakke.length)} ligger ikke i noen tilgangspakke og står i en egen kolonne` : '') + '.';
    return L;
  },
  /** Bokser: rammer (nesting) i stedet for linjer. Fullmaktsområdet (Grouping) samler tilgangspakkene sine. I applikasjonslaget
   *  står tjenestene i én ramme per tilgangspakke (det pakken gir tilgang til) når utsnittet har flere pakker, ellers per
   *  tjenesteeier; de rammene er grupperinger for oversikt, ikke egne ArchiMate-elementer. */
  amBokser(M, V) {
    const L = amNy(), W = AM_W, K = this.K, D = K.D;
    let y = 36, x = 30, hF = 0;
    const flereOmr = M.omrader.length > 1;
    // rollene (bare roller i Enhetsregisteret og Privatperson, og vergemålsområdet til en vergemålspakke)
    if (V.roller && M.roller.length) {
      const kolR = Math.max(1, Math.min(flereOmr ? 2 : 3, M.roller.length)), maks = kolR * 5, vis = M.roller.length > maks ? M.roller.slice(0, maks - 1) : M.roller, n = vis.length + (vis.length < M.roller.length ? 1 : 0), rader = Math.ceil(n / kolR);
      const hva = M.pakker.length === 1 ? 'pakken' : 'pakkene';
      const tittel = (M.type === 'rolle' ? 'Rollen' : M.type === 'egen' ? 'Tilgangsprofilen og eldre rollevalg i den'
        : M.roller.every((r) => r.vergemal) ? (M.roller.length === 1 ? 'Vergemålsområdet som ' : 'Vergemålsområdene som ') + hva + ' følger av'
          : 'Roller som ' + hva + ' følger av') + ' (' + M.roller.length + ')';
      const fw = Math.max(28 + kolR * 180 - 10, Math.min(560, amBredde(tittel, 12) + 40)), fh = 30 + rader * 36 + 8;
      L.rammer.push({ k: 'fr', el: null, x, y, w: fw, h: fh, t: tittel, stipl: true });
      vis.forEach((r, i) => {
        const l = r.egen ? { href: '', aria: '' } : r.vergemal ? this.amLenke('pakke', r.pakkeId) : this.amLenke('rolle', r.id);
        this.amBoks(L, { k: r.k, el: r.k, ikon: 'rolle', x: x + 14 + (i % kolR) * 180, y: y + 28 + Math.floor(i / kolR) * 36, w: 170, h: 30, rx: 8, t: r.navn, fyll: AM_F.fo, href: l.href, aria: l.aria, liten: true });
      });
      if (vis.length < M.roller.length) { const i = vis.length; this.amBoks(L, { k: 'r+', el: null, ikon: '', x: x + 14 + (i % kolR) * 180, y: y + 28 + Math.floor(i / kolR) * 36, w: 170, h: 30, rx: 8, t: '+ ' + (M.roller.length - vis.length) + ' til', fyll: AM_F.fo, stipl: true, flere: true, href: M.utforsk, aria: 'Se alle i Utforsk', liten: true }); }
      hF = Math.max(hF, fh); x += fw + 30;
    }
    // fullmaktsområdene med pakkene (de med flest tjenester i utsnittet; høyst to rader)
    const eierB = V.eiere && M.eiere.length ? 250 : 0, igjen = W - 30 - eierB - x;
    const kolO = Math.max(1, Math.min(M.omrader.length, Math.floor((igjen + 16) / 236))), omr = M.omrader.slice(0, kolO * 2);
    const ow = (igjen - (kolO - 1) * 16) / kolO;
    // «følger av 10 roller»: rollene pakken følger automatisk av
    const gisAv = (p) => { const l = M.roller.filter((x) => x.pakker.includes(p.pi)), n = l.length; return !n ? '' : l.every((x) => x.vergemal) ? 'vergemålsområdet' : amTall(n, 'rolle', 'roller'); };
    const pu = (p) => K.tj(p.tj.length) + (V.roller && M.type !== 'rolle' && M.type !== 'egen' && gisAv(p) ? ' · følger av ' + gisAv(p) : '');
    const kortB = omr.some((ti) => amBredde('Fullmaktsområde: ' + D.th[ti][0], 12) > ow - 40);
    let oy = y, radH = 0;
    omr.forEach((ti, oi) => {
      if (oi && oi % kolO === 0) { oy += radH + 16; radH = 0; }
      const ps = M.pakker.filter((p) => p.ti === ti), ox = x + (oi % kolO) * (ow + 16), l = this.amLenke('omrade', D.id.th[ti], D.th[ti][0]);
      const t = 'Fullmaktsområde: ' + D.th[ti][0], kort = kortB ? D.th[ti][0] : '';
      if (ps.length === 1 && omr.length === 1) {
        const p = ps[0], hl = [...new Set(p.tj.map(([, h]) => h).filter(Boolean).flatMap((h) => h.split(' · ')))];
        L.rammer.push({ k: 't:' + ti, el: 't:' + ti, x: ox, y: oy, w: ow, h: 132, t, kort, stipl: true, ikon: 'gruppe', href: l.href, aria: l.aria });
        const lp = this.amLenke('pakke', p.id, p.navn);
        this.amBoks(L, { k: 'p:' + p.pi, el: 'p:' + p.pi, ikon: 'kontrakt', x: ox + 20, y: oy + 30, w: ow - 40, h: 86, t: 'Tilgangspakken ' + p.navn, linjer: [pu(p), hl.length ? 'Handlinger: ' + amListe(hl) : ''], fyll: AM_F.fo, href: lp.href, aria: lp.aria, stor: true });
        radH = Math.max(radH, 132);
        return;
      }
      const kolP = ow > 440 ? 2 : 1, pw = (ow - 28 - (kolP - 1) * 10) / kolP, maks = omr.length > 1 ? kolP * 3 : 8, vis = ps.length > maks ? ps.slice(0, maks - 1) : ps, n = vis.length + (vis.length < ps.length ? 1 : 0), rader = Math.ceil(n / kolP);
      const fh = 30 + rader * 60 + 6;
      L.rammer.push({ k: 't:' + ti, el: 't:' + ti, x: ox, y: oy, w: ow, h: fh, t, kort, stipl: true, ikon: 'gruppe', href: l.href, aria: l.aria });
      vis.forEach((p, i) => { const lp = this.amLenke('pakke', p.id, p.navn); this.amBoks(L, { k: 'p:' + p.pi, el: 'p:' + p.pi, ikon: 'kontrakt', x: ox + 14 + (i % kolP) * (pw + 10), y: oy + 28 + Math.floor(i / kolP) * 60, w: pw, h: 54, t: p.navn, u: pu(p), wrap: true, fyll: AM_F.fo, href: lp.href, aria: lp.aria }); });
      if (vis.length < ps.length) { const i = vis.length; this.amBoks(L, { k: 'p+' + ti, el: null, ikon: '', x: ox + 14 + (i % kolP) * (pw + 10), y: oy + 28 + Math.floor(i / kolP) * 60, w: pw, h: 54, t: '+ ' + amTall(ps.length - vis.length, 'pakke', 'pakker'), fyll: AM_F.fo, stipl: true, flere: true, href: ovSti('omrade', D.id.th[ti]), aria: 'Se alle pakkene i ' + D.th[ti][0] + ' i Utforsk' }); }
      radH = Math.max(radH, fh);
    });
    hF = Math.max(hF, oy - y + radH);
    const flereO = M.omrader.length - omr.length;
    if (flereO) L.tekster.push({ x, y: y + hF + 18, t: '+ ' + amTall(flereO, 'fullmaktsområde', 'fullmaktsområder') + ' til med ' + amTall(M.omrader.slice(omr.length).reduce((s, ti) => s + M.pakker.filter((p) => p.ti === ti).length, 0), 'pakke', 'pakker') + ' (se teksten under diagrammet)' });
    // eierne
    if (eierB) {
      const ex = W - 30 - 220, maks = 4, vis = M.eiere.length > maks ? M.eiere.slice(0, maks - 1) : M.eiere;
      vis.forEach((e, i) => { const l = this.amLenke('eier', e.id, e.navn); this.amBoks(L, { k: e.k, el: e.k, ikon: 'aktor', x: ex, y: y + 4 + i * 58, w: 220, h: 50, t: e.navn, u: 'Tjenesteeier, ' + K.tj(e.tj.length), fyll: AM_F.fo, href: l.href, aria: l.aria }); });
      if (vis.length < M.eiere.length) this.amBoks(L, { k: 'e+', el: null, ikon: '', x: ex, y: y + 4 + vis.length * 58, w: 220, h: 50, t: '+ ' + amTall(M.eiere.length - vis.length, 'tjenesteeier', 'tjenesteeiere'), fyll: AM_F.fo, stipl: true, flere: true, href: M.utforsk, aria: 'Se alle tjenesteeierne i Utforsk' });
      hF = Math.max(hF, (vis.length + (vis.length < M.eiere.length ? 1 : 0)) * 58);
    }
    const bunnF = y + hF + (flereO ? 30 : 16);
    // applikasjonslaget: tjenestene per tilgangspakke (flere pakker) eller per tjenesteeier, og Altinn-systemene
    const yA = bunnF + 36;
    const sk = ['k:autorisasjon', 'k:ressursregister', ...(M.el.has('k:maskinporten') ? ['k:maskinporten'] : [])];
    const sysB = 300, tjB = W - 60 - sysB - 30;
    let grupper, perPakke = M.pakker.length > 1;
    if (perPakke) {
      const vp = M.pakker.slice(0, 4);
      grupper = vp.map((p) => ({ k: 'p:' + p.pi, t: p.navn + ' gir tilgang til', tj: p.tj.map(([si]) => si), href: ovSti('pakke', p.id) }));
      if (M.direkte.length) grupper.push({ k: 'dk', t: M.type === 'egen' ? 'Enkelttilganger' : 'Direkte fra rollen', tj: M.direkte.slice(), href: M.utforsk });
      if (M.utenPakke.length) grupper.push({ k: 'u', t: 'Ikke i noen tilgangspakke', tj: M.utenPakke.slice(), href: M.utforsk });
      if (M.pakker.length > vp.length) L.tekster.push({ x: 30, y: 0, t: '+ ' + amTall(M.pakker.length - vp.length, 'tilgangspakke', 'tilgangspakker') + ' til med færre tjenester (se teksten under diagrammet)', etter: true });
    } else {
      const eg = V.eiere ? M.eiere : [{ k: '', navn: '', tj: [...M.tj.keys()] }];
      grupper = eg.slice(0, 2).map((g, gi) => ({ k: 'fa' + gi, t: (g.navn ? g.navn + ': tjenestene' : 'Tjenestene') + (M.type === 'pakke' ? ' i ' + M.navn : ''), tj: g.tj.slice().sort((a, b) => K.SF[a].localeCompare(K.SF[b], 'nb')), href: g.id ? ovSti('eier', g.id) : M.utforsk }));
      if (eg.length > 2) L.tekster.push({ x: 30, y: 0, t: '+ ' + amTall(eg.length - 2, 'tjenesteeier', 'tjenesteeiere') + ' til med ' + K.tj(eg.slice(2).reduce((s, g) => s + g.tj.length, 0)) + ' (se teksten under diagrammet)', etter: true });
    }
    const ng = grupper.length, kolG = ng > 1 ? 2 : 1, gw = (tjB - (kolG - 1) * 16) / kolG, kolT = gw > 600 ? 2 : 1;
    const maksT = perPakke ? 4 : kolT === 2 ? 12 : 8;
    let gy = yA, gH = 0, hA = 0;
    grupper.forEach((g, gi) => {
      if (gi && gi % kolG === 0) { gy += gH + 16; gH = 0; }
      const gx = 30 + (gi % kolG) * (gw + 16), tjs = g.tj;
      const vis = tjs.length > maksT ? tjs.slice(0, maksT - 1) : tjs, n = vis.length + (vis.length < tjs.length ? 1 : 0), rader = Math.ceil(n / kolT), tw = (gw - 28 - (kolT - 1) * 10) / kolT;
      const fh = 30 + rader * 46 + 6;
      L.rammer.push({ k: 'fa:' + g.k, el: null, x: gx, y: gy, w: gw, h: fh, t: g.t + ' (' + K.tj(tjs.length) + ')', stipl: false, fyll: '#d9f6f6' });
      vis.forEach((si, i) => {
        const t = M.tj.get(si), mt = this.amMalTekst(t);
        this.amBoks(L, { k: 's:' + si + '@' + g.k, el: 's:' + si, ikon: 'tjeneste', x: gx + 14 + (i % kolT) * (tw + 10), y: gy + 28 + Math.floor(i / kolT) * 46, w: tw, h: 38, rx: 10, t: t.navn, u: mt || (V.mangler ? 'Målsystem ikke oppgitt' : ''), fyll: AM_F.ap, href: ovSti('tjeneste', D.id.s[si]), aria: 'Tjeneste. Åpne tjenesten i Utforsk' });
      });
      if (vis.length < tjs.length) { const i = vis.length; this.amBoks(L, { k: 's+' + g.k, el: null, ikon: '', x: gx + 14 + (i % kolT) * (tw + 10), y: gy + 28 + Math.floor(i / kolT) * 46, w: tw, h: 38, rx: 10, t: '+ ' + K.tj(tjs.length - vis.length), fyll: AM_F.ap, stipl: true, flere: true, href: g.href, aria: 'Se alle tjenestene i Utforsk' }); }
      gH = Math.max(gH, fh); hA = gy - yA + gH;
    });
    const sx = W - 30 - sysB;
    sk.forEach((k) => M.nyEl(k, 'komp', AM_PLATTFORM[k][0], { kilde: k === 'k:maskinporten' ? 'Digdir' : 'Altinn 3' }, AM_PLATTFORM[k][1]));
    const sh = 30 + sk.length * 46 + 6;
    L.rammer.push({ k: 'sys', el: null, x: sx, y: yA, w: sysB, h: sh, t: sk.includes('k:maskinporten') ? 'Altinn 3 og Maskinporten' : 'Altinn 3 (systemer)', stipl: false, fyll: '#d9f6f6' });
    sk.forEach((k, i) => this.amBoks(L, { k, el: k, ikon: 'komp', x: sx + 14, y: yA + 28 + i * 46, w: sysB - 28, h: 40, t: AM_PLATTFORM[k][0], u: AM_PLATTFORM[k][1], fyll: AM_F.ap }));
    hA = Math.max(hA, sh);
    const etter = L.tekster.filter((t) => t.etter);
    etter.forEach((t, i) => { t.y = yA + hA + 18 + i * 18; });
    hA += etter.length * 18 + (etter.length ? 8 : 0);
    const yT = yA + hA + 20;
    this.amLag(L, 'Forretningslag', 0, bunnF, AM_F.bgF);
    this.amLag(L, 'Applikasjonslag', bunnF, yT - bunnF, AM_F.bgA);
    if (V.teknologi) {
      this.amBoks(L, { k: 'n:altinn3', el: 'n:altinn3', ikon: 'node', x: 30, y: yT + 34, w: W - 60, h: 52, t: 'Altinn 3-plattformen', u: 'Kjører Altinn Autorisasjon, Ressursregisteret og Altinn-appene', fyll: AM_F.te });
      L.H = yT + 34 + 52 + 22;
      this.amLag(L, 'Teknologilag', yT, L.H - yT, AM_F.bgT);
    } else L.H = yT;
    L.forklaring = 'Boksvisning: rammer i stedet for linjer. Fullmaktsområdet (Grouping) samler tilgangspakkene sine. '
      + (perPakke ? 'I applikasjonslaget står tjenestene i én ramme per tilgangspakke (det pakken gir tilgang til), de pakkene med flest tjenester først. ' : 'I applikasjonslaget står tjenestene i én ramme per tjenesteeier. ')
      + 'De rammene, og rammen rundt rollene, er bare grupperinger for oversikt. '
      + (V.roller && M.type !== 'rolle' && M.type !== 'egen' ? 'Hvor mange roller som gir hver pakke, står i pakkeboksen; hvilke roller det er, står i teksten under diagrammet og i Lagdelt.' : 'Linjene står i Lagdelt.');
    return L;
  },
  /** Systemer: applikasjonssamarbeid. Sluttbrukersystemet er et eksempel; målsystemene er fra dataene. */
  amSystemer(M, V) {
    this.amSystemElementer(M);
    const L = amNy(), W = AM_W, K = this.K, D = K.D;
    const pakkeTekst = M.pakker.length === 1 ? 'pakken ' + M.pakker[0].navn : M.pakker.length ? amTall(M.pakker.length, 'pakke', 'pakker') + ' i utsnittet' : 'tilgangene i utsnittet';
    this.amBoks(L, { k: 'b:virksomhet', el: 'b:virksomhet', ikon: 'aktor', x: 60, y: 40, w: 240, h: 56, t: 'Virksomheten', u: 'Bruker sluttbrukersystemet', fyll: AM_F.fo });
    this.amBoks(L, { k: 'b:systembruker', el: 'b:systembruker', ikon: 'rolle', x: 540, y: 40, w: 280, h: 56, rx: 10, t: 'Systembruker', u: 'Har fått ' + pakkeTekst, fyll: AM_F.fo });
    const e0 = M.eiere[0];
    if (V.eiere && e0) { const l = this.amLenke('eier', e0.id, e0.navn); this.amBoks(L, { k: e0.k, el: e0.k, ikon: 'aktor', x: 1040, y: 40, w: 280, h: 56, t: e0.navn, u: 'Tjenesteeier' + (M.eiere.length > 1 ? ' (og ' + amTall(M.eiere.length - 1, 'annen', 'andre') + ')' : ''), fyll: AM_F.fo, href: l.href, aria: l.aria }); }
    const yA = 128, y1 = yA + 44;
    this.amBoks(L, { k: 'k:sluttbruker', el: 'k:sluttbruker', ikon: 'komp', x: 60, y: y1, w: 260, h: 56, t: 'Lønnssystem (eksempel)', u: 'Sluttbrukersystem, ikke fra dataene', fyll: '#ffffff', stipl: true, eksempel: true });
    this.amBoks(L, { k: 'k:maskinporten', el: 'k:maskinporten', ikon: 'komp', x: 400, y: y1, w: 230, h: 56, t: 'Maskinporten', u: 'Utsteder token', fyll: AM_F.ap });
    this.amBoks(L, { k: 'k:autorisasjon', el: 'k:autorisasjon', ikon: 'komp', x: 710, y: y1, w: 270, h: 56, t: 'Altinn Autorisasjon', u: 'Sjekker systembrukerens pakker', fyll: AM_F.ap });
    const fl = (k, rel, d, lbl) => L.linjer.push({ type: k, rel, d, lbl });
    fl('flyt', ['Flow:k:sluttbruker>k:maskinporten'], amSti(320, y1 + 28, 400, y1 + 28, false), { x: 326, y: y1 + 20, t: 'ber om token' });
    fl('flyt', ['Flow:k:maskinporten>k:autorisasjon'], amSti(630, y1 + 28, 710, y1 + 28, false), { x: 634, y: y1 + 20, t: 'sjekker' });
    fl('betjening', ['Serving:k:sluttbruker>b:virksomhet'], amSti(180, y1, 180, 96, false), { x: 186, y: y1 - 14, t: 'betjener' });
    fl('assosiasjon', ['Association:b:systembruker>k:autorisasjon'], amSti(680, 96, 845, y1), { x: 770, y: 130, t: 'registrert i' });
    // målsystemene fra dataene
    const yM = y1 + 112;
    const tjs = [...M.tj.values()].sort((a, b) => (b.mal.length > 0) - (a.mal.length > 0) || a.navn.localeCompare(b.navn, 'nb'));
    const med = tjs.filter((t) => t.mal.length), uten = tjs.filter((t) => !t.mal.length);
    const maks = 6, vis = med.length > maks ? med.slice(0, maks - 1) : med;
    const rader = vis.length + (vis.length < med.length ? 1 : 0);
    const fh = 34 + Math.max(1, rader) * 56 + (V.mangler && uten.length && !med.length ? 70 : 0);
    L.rammer.push({ k: 'ms', el: null, x: 40, y: yM, w: W - 80, h: fh, t: 'Målsystemer fra tjenesteregisteret (' + amTall(med.length, 'tjeneste', 'tjenester') + ' med målsystem av ' + M.tj.size + ')', stipl: true });
    vis.forEach((t, i) => {
      const yy = yM + 34 + i * 56, a = t.mal.find((m) => m.type === 'ApplicationId'), s = t.mal.find((m) => m.type === 'MaskinportenScope'), m = a || s, k = (a ? 'ma:' : 'mi:') + m.ref;
      this.amBoks(L, { k, el: k, ikon: a ? 'komp' : 'grensesnitt', x: 60, y: yy, w: 430, h: 46, t: (a ? 'Altinn-app ' : 'API ') + m.ref, u: a ? 'Målsystem fra app-id (ApplicationId)' : 'Målsystem fra Maskinporten-scope (Application Interface)', fyll: AM_F.ap });
      this.amBoks(L, { k: 's:' + t.si, el: 's:' + t.si, ikon: 'tjeneste', x: 620, y: yy, w: 400, h: 46, rx: 10, t: t.navn, u: 'Tjeneste' + (t.e >= 0 ? ' · ' + D.e[t.e][0] : ''), fyll: AM_F.ap, href: ovSti('tjeneste', D.id.s[t.si]), aria: 'Tjeneste. Åpne tjenesten i Utforsk' });
      L.linjer.push({ type: a ? 'realisering' : 'tilordning', rel: [(a ? 'Realization:' : 'Assignment:') + k + '>s:' + t.si], d: amSti(490, yy + 23, 620, yy + 23, false), lbl: { x: 500, y: yy + 15, t: a ? 'realiserer' : 'eksponerer' } });
    });
    if (vis.length < med.length) this.amBoks(L, { k: 'ms+', el: null, ikon: '', x: 60, y: yM + 34 + vis.length * 56, w: 430, h: 40, t: '+ ' + amTall(med.length - vis.length, 'målsystem', 'målsystemer') + ' til', fyll: AM_F.ap, stipl: true, flere: true, href: M.utforsk, aria: 'Se alle tjenestene i Utforsk' });
    if (V.mangler && uten.length) {
      const ux = med.length ? 1060 : 60, uy = med.length ? yM + 34 : yM + 34;
      this.amBoks(L, { k: 'x-sys', el: null, ikon: 'komp', x: ux, y: uy, w: med.length ? 240 : 520, h: 96, t: 'Målsystem ikke oppgitt', linjer: [amTall(uten.length, 'tjeneste', 'tjenester') + ' uten app-id eller API-scope', 'i tjenesteregisteret, f.eks.', amKutt(uten[0].navn, 10.5, med.length ? 210 : 490)], fyll: AM_F.mangler, stipl: true, mangler: true });
    }
    if (!med.length && !(V.mangler && uten.length)) L.tekster.push({ x: 60, y: yM + 60, t: 'Ingen av tjenestene har oppgitt målsystem.' });
    fl('flyt', med.slice(0, 1).map((t) => { const m = t.mal[0]; return 'Flow:' + (m.type === 'ApplicationId' ? 'ma:' : 'mi:') + m.ref + '>k:autorisasjon'; }), amSti(845, yM, 845, y1 + 56, false), { x: 852, y: yM - 14, t: 'spør om tilgang (ja/nei)' });
    fl('flyt', med.map((t) => { const m = t.mal[0]; return 'Flow:k:sluttbruker>' + (m.type === 'ApplicationId' ? 'ma:' : 'mi:') + m.ref; }), amSti(190, y1 + 56, 275, yM), { x: 206, y: yM - 14, t: 'kaller med token (dataflyt)' });
    if (V.eiere && e0) L.linjer.push({ type: 'eier', rel: e0.tj.map((si) => 'Association:' + e0.k + '>s:' + si), d: amSti(1180, 96, 1180, yM, false), lbl: { x: 1186, y: yM - 14, t: 'eier' } });
    const yT = yM + fh + 24;
    this.amLag(L, 'Forretningslag', 0, yA, AM_F.bgF);
    this.amLag(L, 'Applikasjonslag', yA, yT - yA, AM_F.bgA);
    if (V.teknologi) {
      this.amBoks(L, { k: 'n:altinn3', el: 'n:altinn3', ikon: 'node', x: 470, y: yT + 34, w: 420, h: 50, t: 'Altinn 3-plattformen', u: 'Kjører Altinn Autorisasjon (Maskinporten er Digdirs egen)', fyll: AM_F.te });
      // rundt målsystemene på høyre side, til Autorisasjon. Maskinporten kjører ikke på Altinn 3, så den har ingen slik linje
      L.linjer.push({ type: 'betjening', rel: ['Serving:n:altinn3>k:autorisasjon'], d: `M890 ${yT + 59} H${W - 22} V${y1 + 28} H980`, lbl: { x: W - 92, y: yT + 50, t: 'betjener' } });
      L.H = yT + 34 + 50 + 24;
      this.amLag(L, 'Teknologilag', yT, L.H - yT, AM_F.bgT);
    } else L.H = yT;
    L.forklaring = 'Systemvisning (applikasjonssamarbeid): hvordan et sluttbrukersystem (eksempel) bruker ' + pakkeTekst + ' via en systembruker, og målsystemene tjenesteregisteret oppgir for tjenestene.';
    return L;
  },
  /** Diagrammet som SVG. iSiden: med lenker (fokus og klikk) og klasser for temaene; ellers en frittstående fil med faste farger. */
  amSvg(L, tittel, iSiden) {
    const W = L.W, H = L.H, ut = [], s = AM_F.strek, e = esc;
    const ff = iSiden ? '' : ' font-family="\'IBM Plex Sans\', Arial, Helvetica, sans-serif"';
    ut.push(`<svg xmlns="http://www.w3.org/2000/svg" class="am-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"${ff}${iSiden ? ' role="group" aria-labelledby="am-svg-t am-svg-d"' : ' role="img"'}>`);
    ut.push(`<title${iSiden ? ' id="am-svg-t"' : ''}>${e(tittel)}</title><desc${iSiden ? ' id="am-svg-d"' : ''}>${e(L.forklaring)}${iSiden ? ' Diagrammet står også som tekst under.' : ''}</desc>`);
    // pilspissene: halv pil (rettet assosiasjon), åpen pil (tilordning, betjening), fylt pil (flyt), hul trekant (realisering),
    // prikk (starten av tilordning) og hul rombe (starten av aggregering)
    ut.push(`<defs><marker id="am-m-pil" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path class="am-m-strek" d="M0 0L10 5L0 10" fill="none" stroke="${s}"/></marker><marker id="am-m-halv" viewBox="0 0 10 10" refX="9.5" refY="5" markerWidth="9" markerHeight="9" orient="auto"><path class="am-m-strek" d="M1 0.5L9.5 5" fill="none" stroke="${s}" stroke-width="1.3"/></marker><marker id="am-m-halv-e" viewBox="0 0 10 10" refX="9.5" refY="5" markerWidth="9" markerHeight="9" orient="auto"><path class="am-m-strek" d="M1 0.5L9.5 5" fill="none" stroke="${AM_F.eier}" stroke-width="1.3"/></marker><marker id="am-m-flyt" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path class="am-m-fyll" d="M0 0L10 5L0 10z" fill="${s}"/></marker><marker id="am-m-real" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" orient="auto"><path class="am-m-hul" d="M0 0L10 5L0 10z" fill="#ffffff" stroke="${s}"/></marker><marker id="am-m-prikk" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7"><circle class="am-m-fyll" cx="5" cy="5" r="4" fill="${s}"/></marker><marker id="am-m-rombe" viewBox="0 0 16 10" refX="1" refY="5" markerWidth="14" markerHeight="9" orient="auto"><path class="am-m-hul" d="M1 5L8 1L15 5L8 9z" fill="#ffffff" stroke="${s}"/></marker></defs>`);
    // bakgrunnen der en tekst står (til «glorien» rundt tekst som kan ligge over linjer)
    const fylte = L.rammer.filter((f) => f.fyll && f.fyll !== 'none');
    const bgVed = (x, y) => { const f = fylte.filter((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h).sort((a, b) => a.w * a.h - b.w * b.h)[0]; if (f) return f.fyll; const l = L.lag.find((g) => y >= g.y && y < g.y + g.h); return l ? l.bg : '#ffffff'; };
    const halo = (bg) => ` paint-order="stroke" stroke="${bg}" stroke-width="4" stroke-linejoin="round"`;
    // tekst som kan være for lang: den synlige delen, «…» (skjult for skjermlesere) og resten gjennomsiktig og klippet bort,
    // så hele teksten er tekstinnholdet (navnet på lenken begynner med den, WCAG 2.5.3) og bare det som får plass, vises
    let nk = 0;
    const tekst = (kls, x, y, t, fs, maks, attr = '') => {
      t = String(t || '');
      if (amBredde(t, fs) <= maks) return `<text class="${kls}" x="${r1(x)}" y="${r1(y)}" font-size="${fs}"${attr}>${e(t)}</text>`;
      // (litt romslig: bredden er anslått, og «…» skal alltid synes helt)
      // kuttet mellom to ord: skjermlesere og axe setter mellomrom mellom delene, så et ord delt i to ville ikke stått i navnet
      let vis = amKutt(t, fs, maks - 8).slice(0, -1); const sp = vis.lastIndexOf(' '), id = 'am-k' + (iSiden ? '' : 'f') + (++nk);
      if (sp <= 0 && t[vis.length] !== ' ') {
        // ett langt ord: hele teksten i én tekstnode, klippet der «…» begynner
        const cw = amBredde(vis, fs);
        return `<clipPath id="${id}"><rect x="${r1(x - 2)}" y="${r1(y - fs * 1.2)}" width="${r1(cw + 2)}" height="${r1(fs * 1.7)}"/></clipPath><text class="${kls}" x="${r1(x)}" y="${r1(y)}" font-size="${fs}"${attr} clip-path="url(#${id})">${e(t)}</text><text class="am-kuttmerke" aria-hidden="true" x="${r1(x + cw)}" y="${r1(y)}" font-size="${fs}"${attr}>…</text>`;
      }
      if (sp > 0 && t[vis.length] !== ' ') vis = vis.slice(0, sp);
      vis = vis.replace(/[\s,;:·–-]+$/, '');
      const rest = t.slice(vis.length);
      return `<clipPath id="${id}"><rect x="${r1(x - 2)}" y="${r1(y - fs * 1.2)}" width="${r1(maks + 6)}" height="${r1(fs * 1.7)}"/></clipPath><text class="${kls}" x="${r1(x)}" y="${r1(y)}" font-size="${fs}"${attr} clip-path="url(#${id})">${e(vis)}<tspan aria-hidden="true">…</tspan><tspan fill-opacity="0" stroke-opacity="0">${e(rest)}</tspan></text>`;
    };
    ut.push('<g aria-hidden="true">');
    for (const l of L.lag) ut.push(`<rect class="am-lag" x="0" y="${r1(l.y)}" width="${W}" height="${r1(l.h)}" fill="${l.bg}"/><line class="am-lagkant" x1="0" x2="${W}" y1="${r1(l.y)}" y2="${r1(l.y)}" stroke="#bbbbbb"/>`);
    ut.push('</g>');
    const ikon = (k, x, y) => (k && AM_IKON[k] ? `<g class="am-ikon" transform="translate(${r1(x)},${r1(y)})" fill="none" stroke="${s}" stroke-width="1.1">${AM_IKON[k]}</g>` : '');
    // rammene: de fylte (grupperinger av systemer og tjenester) under linjene; de stiplede (fullmaktsområder o.l.) over linjene,
    // med tittelen på bakgrunnsfargen, så en linje aldri går gjennom tittelen
    const ramme = (f) => {
      const t0 = f.kort || f.t, bg = f.fyll && f.fyll !== 'none' ? f.fyll : bgVed(f.x + 12, f.y + 14), at = ` font-weight="600" fill="#111111"${halo(bg)}`, mx = f.w - 40;
      let tt = '';
      const l1 = t0 && f.toLinjer && amBredde(t0, 12) > mx ? amDel(t0, 12, mx)[0] : '';
      if (l1 && !l1.endsWith('…')) tt = tekst('am-rammetittel am-halo', f.x + 10, f.y + 16, l1, 12, mx, at) + ' ' + tekst('am-rammetittel am-halo', f.x + 10, f.y + 30, t0.slice(l1.length + 1), 12, mx, at);
      else if (t0) tt = tekst('am-rammetittel am-halo', f.x + 10, f.y + 18, t0, 12, mx, at);
      const g = `<rect class="am-ramme" x="${r1(f.x)}" y="${r1(f.y)}" width="${r1(f.w)}" height="${r1(f.h)}" fill="${f.fyll || 'none'}" stroke="${s}"${f.stipl ? ' stroke-dasharray="6 4"' : ''}/>${ikon(f.ikon, f.x + f.w - 22, f.y + 6)}${tt}`;
      // navnet begynner med den synlige teksten (WCAG 2.5.3), og forteller så hva lenken gjør
      if (iSiden && f.href) ut.push(`<a class="am-lenke am-rammelenke" href="${e(f.href)}" aria-label="${e(f.t + '. ' + f.aria)}">${g}</a>`); else ut.push(`<g aria-hidden="true">${g}</g>`);
    };
    L.rammer.filter((f) => f.fyll && f.fyll !== 'none').forEach(ramme);
    ut.push('<g aria-hidden="true">');
    const ST = { assosiasjon: [s, '', 'am-m-halv'], eier: [AM_F.eier, '', 'am-m-halv-e'], aggregering: [s, '', ''], realisering: [s, '5 3', 'am-m-real'], tilordning: [s, '', 'am-m-pil'], betjening: ['#3d6b2c', '', 'am-m-pil'], flyt: [s, '5 3', 'am-m-flyt'] };
    for (const l of L.linjer) {
      const st = ST[l.type] || [s, '', ''];
      const start = l.type === 'tilordning' ? ' marker-start="url(#am-m-prikk)"' : l.type === 'aggregering' ? ' marker-start="url(#am-m-rombe)"' : '';
      ut.push(`<path class="am-linje am-linje-${l.type}" d="${l.d}" fill="none" stroke="${st[0]}"${st[1] ? ` stroke-dasharray="${st[1]}"` : ''}${st[2] ? ` marker-end="url(#${st[2]})"` : ''}${start}/>`);
    }
    ut.push('</g>');
    L.rammer.filter((f) => !(f.fyll && f.fyll !== 'none')).forEach(ramme);
    ut.push('<g aria-hidden="true">');
    for (const l of L.lag) ut.push(`<text class="am-lagnavn am-halo" x="14" y="${r1(l.y + 20)}" font-size="12" font-weight="700" letter-spacing="1" fill="#4d4d38"${halo(l.bg)}>${e(l.navn.toUpperCase())}</text>`);
    for (const l of L.linjer) if (l.lbl && l.lbl.t) ut.push(`<text class="am-etikett am-halo" x="${r1(l.lbl.x)}" y="${r1(l.lbl.y)}" font-size="10.5" fill="${l.type === 'eier' ? '#5c4620' : '#3d3d3d'}"${halo(bgVed(l.lbl.x, l.lbl.y))}>${e(l.lbl.t)}</text>`);
    for (const t of L.tekster) ut.push(`<text class="am-fritekst" x="${r1(t.x)}" y="${r1(t.y)}" font-size="${t.liten ? 10.5 : 11.5}"${t.fet ? ' font-weight="700"' : ''} fill="#3d3d3d">${e(t.t)}</text>`);
    ut.push('</g>');
    for (const b of L.bokser) {
      const fs = b.liten ? 11.5 : b.stor ? 13 : 12.5, ik = b.ikon ? 30 : 8, maksT = b.w - 10 - ik;
      const g = [];
      const kls = 'am-boks' + (b.mangler ? ' am-mangler' : '') + (b.flere ? ' am-flere' : '') + (b.eksempel ? ' am-eksempel' : '') + (b.notat ? ' am-notat' : '');
      if (b.notat) g.push(`<path class="${kls}" d="M${r1(b.x)} ${r1(b.y)} H${r1(b.x + b.w - 10)} L${r1(b.x + b.w)} ${r1(b.y + 10)} V${r1(b.y + b.h)} H${r1(b.x)} Z" fill="${b.fyll}" stroke="#777777"${b.stipl ? ' stroke-dasharray="5 3"' : ''}/>`);
      else g.push(`<rect class="${kls}" x="${r1(b.x)}" y="${r1(b.y)}" width="${r1(b.w)}" height="${r1(b.h)}" rx="${b.rx}" fill="${b.fyll}" stroke="${b.mangler ? '#777777' : s}"${b.stipl ? ' stroke-dasharray="5 3"' : ''}/>`);
      g.push(ikon(b.ikon, b.x + b.w - 22, b.y + 6));
      const no = /^s:/.test(b.el) ? this.no(Number(b.el.slice(2))) : '';
      const tx = b.x + 10, fT = ` fill="${b.mangler ? '#333333' : '#111111'}"${no}`, fU = ' fill="#3d3d3d"';
      const l1 = b.wrap && amBredde(b.t, fs) > maksT ? amDel(b.t, fs, maksT)[0] : '';
      if (l1 && !l1.endsWith('…')) {
        // (mellomrommet mellom linjene er med i tekstinnholdet, så ordene ikke smelter sammen i navnet)
        g.push(tekst('am-tekst', tx, b.y + 16, l1, fs, maksT, fT) + ' ' + tekst('am-tekst', tx, b.y + 30, b.t.slice(l1.length + 1), fs, maksT, fT));
        if (b.u) g.push(tekst('am-under', tx, b.y + b.h - 6, b.u, 10, b.w - 20, fU));
      } else if (b.linjer) {
        g.push(tekst('am-tekst', tx, b.y + 20, b.t, fs, maksT, ` font-weight="${b.stor ? 600 : 400}"` + fT));
        b.linjer.filter(Boolean).forEach((l, i) => g.push(tekst('am-under', tx, b.y + (b.stor ? 40 : 36) + i * (b.stor ? 18 : 16), l, 11, b.w - 20, fU)));
      } else if (b.u) {
        g.push(tekst('am-tekst', tx, b.y + b.h / 2 - 2, b.t, fs, maksT, fT));
        g.push(tekst('am-under', tx, b.y + b.h / 2 + 12, b.u, 10.5, b.w - 20, fU));
      } else g.push(tekst('am-tekst', tx, b.y + b.h / 2 + 4, b.t, fs, maksT, fT));
      if (b.eksempel) g.push(`<text class="am-merke" x="${r1(b.x + b.w - 92)}" y="${r1(b.y - 5)}" font-size="10.5" font-weight="700" letter-spacing="1" fill="#8a3b12">EKSEMPEL</text>`);
      const synlig = [b.t, b.u, ...(b.linjer || [])].filter(Boolean).join(', ');
      // navnet: den synlige teksten (hel), og så hva lenken gjør (ikke to ganger når undertittelen sier det samme)
      const aria = b.aria && !synlig.includes(b.aria) ? '. ' + b.aria : '';
      // et norsk navn på en annen språkversjon: navnet på lenken tas fra tekstene, som er merket med språk
      if (iSiden && b.href) ut.push(`<a class="am-lenke" href="${e(b.href)}"${no ? '' : ` aria-label="${e(synlig + aria)}"`} data-am-k="${e(b.k)}">${g.join(' ')}${no && aria ? `<text x="${r1(tx)}" y="${r1(b.y + 12)}" font-size="1" fill-opacity="0">${e(aria)}</text>` : ''}</a>`);
      else ut.push(`<g aria-hidden="true">${g.join(' ')}</g>`);
    }
    ut.push('</svg>');
    return ut.join('');
  },
  /** Teksten under diagrammet (for skjermlesere og andre): det diagrammet viser, lag for lag, med relasjonene. */
  amTekstHtml(M, L, V, fane) {
    const K = this.K, D = K.D, e = esc, ut = [];
    const li = (t) => `<li>${e(t).replace(/\u0001(.*?)\u0002/g, '<span lang="no">$1</span>')}</li>`; // \u0001 og \u0002 står rundt navn på norsk
    const maks = 60;
    ut.push(`<p>${e(L.forklaring)}</p>`);
    const fo = [];
    const pliste = (r) => (r.pakker.length === 1 ? 'tilgangspakken ' + K.pn[r.pakker[0]] : amTall(r.pakker.length, 'tilgangspakke', 'tilgangspakker') + ': ' + amListe(r.pakker.slice(0, 12).map((pi) => K.pn[pi])) + (r.pakker.length > 12 ? ' med flere' : ''));
    if (V.roller) for (const r of M.roller) {
      fo.push(r.egen ? `Tilgangsprofil (Business Role) ${r.navn}${r.pakker.length ? ': den som har tilgangsprofilen, får ' + pliste(r) : ''}.`
        : r.vergemal ? `Vergemålsområde (Business Role) ${r.navn} (Vergemålsregisteret): den som er oppnevnt som verge for området, får automatisk ${pliste(r)}.`
          : `Rolle (Business Role) ${r.navn} (${this.amRolleU(r)})${r.pakker.length ? ': den som er oppført med rollen, får automatisk ' + pliste(r) : ''}.`);
    }
    for (const ti of M.omrader) { const ps = M.pakker.filter((p) => p.ti === ti); fo.push(`Fullmaktsområde (Grouping) ${D.th[ti][0]} samler ${ps.length === 1 ? 'tilgangspakken' : amTall(ps.length, 'tilgangspakke', 'tilgangspakker') + ':'} ${amListe(ps.map((p) => p.navn))}.`); }
    for (const p of M.pakker) fo.push(`Tilgangspakke (Contract) ${p.navn} gir tilgang til ${K.tj(p.tj.length)}.`);
    if (V.eiere) for (const x of M.eiere) fo.push(`Tjenesteeier (Business Actor) ${x.navn} eier ${K.tj(x.tj.length)} i utsnittet${M.utenPakke.length && M.type === 'eier' ? `, ${K.fmt(M.utenPakke.length)} av dem ligger ikke i noen tilgangspakke` : ''}.`);
    if (fane === 'systemer') fo.push('Virksomheten (Business Actor) har en systembruker (Business Role) som har fått tilgangene i utsnittet. Systembrukeren er registrert i Altinn Autorisasjon.');
    ut.push(`<h3 class="am-tekst-h">Forretningslaget</h3><ul>${fo.map(li).join('')}</ul>`);
    const ap = [], tjs = [...M.tj.values()].sort((a, b) => a.navn.localeCompare(b.navn, 'nb'));
    for (const t of tjs.slice(0, maks)) {
      const via = t.via.map((v) => (v.fra[0] === 'p' ? K.pn[Number(v.fra.slice(2))] : 'direkte') + (V.handlinger && v.h ? ' (' + v.h + ')' : '')).join('; ');
      const mt = this.amMalTekst(t);
      ap.push(`Tjeneste (Application Service) ${this.no(t.si) ? `\u0001${t.navn}\u0002` : t.navn}${t.e >= 0 ? ', eid av ' + D.e[t.e][0] : ''}. ${via ? 'Via ' + via : 'Ikke i noen tilgangspakke'}. Målsystem: ${mt ? mt + (mt.startsWith('API') ? ' (Application Interface)' : ' (Application Component)') : 'ikke oppgitt'}.`);
    }
    if (tjs.length > maks) ap.push(`Og ${K.tj(tjs.length - maks)} til. Se alle i Utforsk.`);
    if (fane === 'systemer') ap.push('Sluttbrukersystemet (eksempel, ikke fra dataene) ber Maskinporten om token, Maskinporten sjekker systembrukeren i Altinn Autorisasjon, og sluttbrukersystemet kaller målsystemet med tokenet. Målsystemet spør Altinn Autorisasjon om tilgang (ja/nei).');
    for (const k of ['k:autorisasjon', 'k:ressursregister', 'k:maskinporten']) if (L.bokser.some((b) => b.k === k)) ap.push(`${k === 'k:maskinporten' ? 'Digdir-komponent' : 'Altinn-komponent'} (Application Component) ${AM_PLATTFORM[k][0]}: ${AM_PLATTFORM[k][1].toLowerCase()}.`);
    ut.push(`<h3 class="am-tekst-h">Applikasjonslaget</h3><ul>${ap.map(li).join('')}</ul>`);
    if (V.teknologi) ut.push(`<h3 class="am-tekst-h">Teknologilaget</h3><ul>${li('Altinn 3-plattformen (Node) betjener Altinn Autorisasjon og Ressursregisteret, og kjører Altinn-appene.' + (M.el.has('k:maskinporten') ? ' Maskinporten er Digdirs egen tjeneste og kjører ikke på Altinn 3.' : ''))}</ul>`);
    return ut.join('');
  },
  /** Open Exchange Format (ArchiMate 3.1): elementene og relasjonene i utsnittet, egenskapene og diagrammet som vises. */
  amOef(M, L, fane, tittel) {
    const K = this.K, ut = [], nb = (t, tag = 'name') => `<${tag} xml:lang="nb">${amXml(t)}</${tag}>`;
    const defs = [['kilde', 'Kilde'], ['id', 'Id i Altinn'], ['urn', 'URN'], ['tjenester', 'Tjenester'], ['malsystem', 'Målsystem'], ['referanse', 'Referanse i tjenesteregisteret'], ['handlinger', 'Handlinger'], ['utsnitt', 'Utsnitt på tilganger.no'], ['generert', 'Laget']];
    const eg = (o, inn) => {
      const x = Object.entries(o || {}).filter(([, v]) => v !== '' && v != null);
      if (!x.length) return '';
      return `${inn}<properties>\n${x.map(([k, v]) => `${inn}  <property propertyDefinitionRef="${amXmlId('egenskap.' + k)}">${nb(v, 'value')}</property>\n`).join('')}${inn}</properties>\n`;
    };
    // bare relasjoner mellom elementer som finnes
    const rel = M.rel.filter((r) => M.el.has(r.fra) && M.el.has(r.til));
    ut.push('<?xml version="1.0" encoding="UTF-8"?>\n');
    ut.push('<model xmlns="http://www.opengroup.org/xsd/archimate/3.0/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.opengroup.org/xsd/archimate/3.0/ http://www.opengroup.org/xsd/archimate/3.1/archimate3_Diagram.xsd" identifier="' + amXmlId('modell.' + M.ut) + '">\n');
    ut.push('  ' + nb('tilganger.no: ' + tittel) + '\n');
    ut.push('  ' + nb('ArchiMate-utsnitt fra Figurer på tilganger.no, laget fra Altinns åpne data (tilgangspakker, roller og ressursregisteret). tilganger.no er et privat initiativ fra Magne Haagen Grøtting. Tjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.', 'documentation') + '\n');
    ut.push(eg({ utsnitt: AM_TYPE[M.type] + ': ' + M.navn, generert: new Date().toISOString().slice(0, 19) + 'Z' }, '  '));
    ut.push('  <elements>\n');
    for (const x of M.el.values()) ut.push(`    <element identifier="${amXmlId(x.k)}" xsi:type="${AM_XT[x.type]}">\n      ${nb(x.navn)}\n${x.dok ? '      ' + nb(x.dok, 'documentation') + '\n' : ''}${eg(x.eg, '      ')}    </element>\n`);
    ut.push('  </elements>\n  <relationships>\n');
    for (const r of rel) ut.push(`    <relationship identifier="${amXmlId('rel.' + r.k)}" source="${amXmlId(r.fra)}" target="${amXmlId(r.til)}" xsi:type="${r.type}"${r.type === 'Association' && r.rettet ? ' isDirected="true"' : ''}>\n${r.navn ? '      ' + nb(r.navn) + '\n' : ''}${eg(r.eg, '      ')}    </relationship>\n`);
    ut.push('  </relationships>\n  <propertyDefinitions>\n');
    for (const [k, n] of defs) ut.push(`    <propertyDefinition identifier="${amXmlId('egenskap.' + k)}" type="string">${nb(n)}</propertyDefinition>\n`);
    ut.push('  </propertyDefinitions>\n  <views>\n    <diagrams>\n');
    ut.push(`      <view identifier="${amXmlId('visning.' + fane + '.' + M.ut)}" xsi:type="Diagram">\n        ${nb(tittel + ' – ' + (AM_FANER.find((f) => f[0] === fane) || ['', ''])[1])}\n`);
    // nodene: rammene (Grouping som element, ellers Container) med boksene som ligger inni som barn; resten på øverste nivå
    const rgb = (h) => { const n = parseInt(h.slice(1), 16); return `r="${(n >> 16) & 255}" g="${(n >> 8) & 255}" b="${n & 255}"`; };
    const stil = (fyll, linje = '#333333') => `<style><fillColor ${rgb(fyll)}/><lineColor ${rgb(linje)}/></style>`;
    const nodeId = new Map(); let nr = 0;
    const inni = (b, f) => b.x >= f.x - 0.5 && b.y >= f.y - 0.5 && b.x + b.w <= f.x + f.w + 0.5 && b.y + b.h <= f.y + f.h + 0.5;
    const rammer = L.rammer.slice().sort((a, b) => b.w * b.h - a.w * a.h);
    const forelder = new Map();
    const alle = [...rammer.map((f) => ({ f })), ...L.bokser.map((b) => ({ b }))];
    for (const x of alle) { const r = x.f || x.b; const p = rammer.filter((f) => f !== x.f && inni(r, f) && f.w * f.h > r.w * r.h).sort((a, b) => a.w * a.h - b.w * b.h)[0]; forelder.set(x, p || null); }
    const barn = (p) => alle.filter((x) => forelder.get(x) === p);
    const V = (v) => Math.round(v);
    const skriv = (x, inn) => {
      const id = 'id-n' + (++nr); nodeId.set(x.f || x.b, id);
      if (x.f) {
        const f = x.f, tag = f.el && M.el.has(f.el) ? `elementRef="${amXmlId(f.el)}" xsi:type="Element"` : 'xsi:type="Container"';
        ut.push(`${inn}<node identifier="${id}" ${tag} x="${V(f.x)}" y="${V(f.y)}" w="${V(f.w)}" h="${V(f.h)}">\n${tag.includes('Container') ? `${inn}  ${nb(f.t || ' ', 'label')}\n` : ''}${inn}  ${stil(f.fyll && f.fyll !== 'none' ? f.fyll : '#ffffff')}\n`);
        for (const c of barn(f)) skriv(c, inn + '  ');
        ut.push(`${inn}</node>\n`);
      } else {
        const b = x.b;
        if (b.el && M.el.has(b.el)) ut.push(`${inn}<node identifier="${id}" elementRef="${amXmlId(b.el)}" xsi:type="Element" x="${V(b.x)}" y="${V(b.y)}" w="${V(b.w)}" h="${V(b.h)}">\n${inn}  ${stil(b.fyll)}\n${inn}</node>\n`);
        else ut.push(`${inn}<node identifier="${id}" xsi:type="Label" x="${V(b.x)}" y="${V(b.y)}" w="${V(b.w)}" h="${V(b.h)}">\n${inn}  ${nb([b.t, b.u, ...(b.linjer || [])].filter(Boolean).join(' – '), 'label')}\n${inn}  ${stil(b.fyll, '#777777')}\n${inn}</node>\n`);
      }
    };
    for (const x of barn(null)) skriv(x, '        ');
    // koblingene: de relasjonene diagrammet tegner som linjer (så Archi viser det samme som tilganger.no), der begge elementene
    // har en node (første forekomst). «Bokser» har ingen linjer: der viser rammene sammenhengen
    const tegnet = new Set(L.linjer.flatMap((l) => l.rel || []));
    const forsteNode = new Map();
    for (const b of L.bokser) if (b.el && !forsteNode.has(b.el)) forsteNode.set(b.el, nodeId.get(b));
    for (const f of L.rammer) if (f.el && !forsteNode.has(f.el)) forsteNode.set(f.el, nodeId.get(f));
    let c = 0;
    for (const r of rel) {
      if (!tegnet.has(r.k)) continue;
      const a = forsteNode.get(r.fra), b = forsteNode.get(r.til); if (!a || !b || a === b) continue;
      ut.push(`        <connection identifier="id-c${++c}" relationshipRef="${amXmlId('rel.' + r.k)}" xsi:type="Relationship" source="${a}" target="${b}"/>\n`);
    }
    ut.push('      </view>\n    </diagrams>\n  </views>\n</model>\n');
    return ut.join('');
  },
};

/* ---------- Oversikt: «Vis for», menyene i panelhodet, ArchiMate-panelet og nedlastingene (metoder på Oversikt) ---------- */
const OV_UI = {
  /** Navnet på et utsnitt ('pakke:<id>' …): { type, id, navn } eller null. */
  utInfo(ut) {
    const K = this.K, D = K.D, j = String(ut || '').indexOf(':'); if (j < 1) return null;
    const type = ut.slice(0, j), id = ut.slice(j + 1); let navn = '';
    if (type === 'omrade') { const i = K.IX.th.get(id); if (i != null) navn = D.th[i][0]; }
    else if (type === 'pakke') { const i = K.IX.p.get(id); if (i != null) navn = K.pn[i]; }
    else if (type === 'eier') { const i = K.IX.e.get(id); if (i != null) navn = D.e[i][0]; }
    else if (type === 'rolle') { const i = K.IX.r.get(id); if (i != null) navn = K.rn[i]; }
    else if (type === 'egen') { const r = this.egne && this.egne.roller.find((x) => x.id === id); navn = r ? r.navn : 'Tilgangsprofil'; }
    return navn ? { type, id, navn } : null;
  },
  /** Utsnittet som svarer til det klyngeoversikten viser: den egne rollen, rollen, pakken, eieren eller området. */
  utFraKlynge(S) {
    const K = this.K, D = K.D;
    if (S.egen && S.mm.length) return 'egen:' + S.egen;
    if (S.mm.length === 1 && S.mm[0][0] === 'r') return 'rolle:' + D.id.r[Number(S.mm[0].slice(2))];
    if (!S.mm.length && S.mk[0] === 'p') return 'pakke:' + D.id.p[Number(S.mk.slice(2))];
    if (!S.mm.length && S.mk[0] === 't') return 'omrade:' + D.id.th[Number(S.mk.slice(2))];
    if (!S.mm.length && S.mk[0] === 'e') return 'eier:' + D.id.e[Number(S.mk.slice(2))];
    return S.ti >= 0 ? 'omrade:' + D.id.th[S.ti] : '';
  },
  /** Standardutsnittet i ArchiMate (lenke uten utsnitt=): tilgangspakken A-ordningen, ellers det største området. Bytte fra
   *  klyngeoversikten tar med det den viser (byttVisning). */
  standardUt() {
    const K = this.K, D = K.D;
    const a = K.pn.findIndex((n, pi) => /^A-ordningen$/i.test(n) && K.valid('p:' + pi));
    if (a >= 0) return 'pakke:' + D.id.p[a];
    const t = this.standardOmrade(); return t >= 0 ? 'omrade:' + D.id.th[t] : '';
  },
  /** Spørringen (som i adressen) som viser et utsnitt i klyngeoversikten. */
  klyngeQ(ut) {
    const i = this.utInfo(ut); if (!i) return '';
    const enc = (t, v) => 'merk=' + t + ':' + ovEnc(v);
    if (i.type === 'omrade') return 'omrade=' + ovEnc(i.id);
    if (i.type === 'pakke') return enc('pakke', i.id);
    if (i.type === 'eier') return 'valgt=eier:' + ovEnc(i.id);
    if (i.type === 'rolle') return enc('rolle', i.id);
    const r = this.egne && this.egne.roller.find((x) => x.id === i.id); if (!r) return '';
    const valg = [...r.pakker.map((x) => enc('pakke', x)), ...r.roller.map((x) => enc('rolle', x))];
    if (!valg.length) return r.tjenester.length ? 'valgt=tjeneste:' + ovEnc(r.tjenester[0].id) : '';
    return valg.join('&') + '&fra=rolle&egen=' + ovEnc(r.id);
  },
  /** Valget som står i «Vis for» (brikken): { type, navn, x (kan fjernes) }. */
  visForValg() {
    const K = this.K, D = K.D, S = this.S;
    if (S.vis === 'archimate') { const i = this.utInfo(S.ut); return i ? { type: i.type, typeNavn: i.typeNavn, navn: i.navn, x: i.type !== 'omrade' } : null; }
    if (S.vis === 'eiere') { const i = this.utInfo(S.em); return i ? { type: i.type, navn: i.navn, x: true } : null; }
    if (S.ti < 0) return null;
    if (S.egen && S.mm.length) { const i = this.utInfo('egen:' + S.egen); return { type: 'egen', navn: i ? i.navn : 'Tilgangsprofil', x: true }; }
    if (S.mm.length === 1 && S.mm[0][0] === 'r') { const ri = Number(S.mm[0].slice(2)); return { type: 'rolle', typeNavn: '', navn: K.rn[ri], x: true }; }
    if (S.mm.length) return { type: 'pakker', navn: amTall(this.flerePakker(S.mm).length, 'tilgangspakke', 'tilgangspakker'), x: true };
    const t = S.mk[0], i = Number(S.mk.slice(2));
    if (t === 'p') return { type: 'pakke', navn: K.pn[i], x: true };
    if (t === 'e') return { type: 'eier', navn: D.e[i][0], x: true };
    if (t === 's') return { type: 'tjeneste', navn: K.SF[i], x: true, no: this.no(i) };
    return { type: 'omrade', navn: D.th[S.ti][0], x: false };
  },
  /** Det «Vis for» kan søke i: fullmaktsområdene, pakkene, tjenesteeierne, rollene og de egne rollene (bare når
   *  brukeren er logget inn). I «Hvem eier hva» bare områdene og eierne. */
  sokKilde() {
    const K = this.K, D = K.D, vis = this.S.vis, nk = vis + '|' + K.fv + '|' + (this.egne ? this.egne.roller.length : -1);
    if (this.skMemo && this.skMemo.nk === nk) return this.skMemo.l;
    const l = [], nb = (a, b) => a.navn.localeCompare(b.navn, 'nb');
    if (vis !== 'eiere' && this.egne) for (const r of this.egne.roller.slice().sort((a, b) => a.navn.localeCompare(b.navn, 'nb'))) l.push({ type: 'egen', id: r.id, navn: r.navn, under: 'I arbeidsområdet ditt' });
    // nivåene over områdene står først (ikke i «Hvem eier hva», der radene er områder)
    const om = []; for (let k = 1; k < D.th.length; k++) if (K.valid('t:' + k) && (vis !== 'eiere' || (!K.niva[k] && K.aPf[k].some((pi) => D.p[pi][4].length)))) (K.niva[k] ? l : om).push({ type: 'omrade', id: D.id.th[k], navn: D.th[k][0], under: K.tj(this.omrN(k)) });
    l.push(...om.sort(nb));
    if (vis !== 'eiere') { const p = []; for (let pi = 0; pi < D.p.length; pi++) if (K.valid('p:' + pi) && K.valid('t:' + D.p[pi][6])) p.push({ type: 'pakke', id: D.id.p[pi], navn: K.pn[pi], under: D.th[D.p[pi][6]][0] }); l.push(...p.sort(nb)); }
    const e = []; for (let i = 0; i < D.e.length; i++) { const n = K.eS[i].filter((si) => K.sPf[si].length).length; if (n) e.push({ type: 'eier', id: D.id.e[i], navn: D.e[i][0], under: vis === 'eiere' ? K.tj(n) + ' i pakker' : K.tj(K.eS[i].filter((si) => K.sPf[si].length || !K.sP0[si].length).length) }); }
    l.push(...e.sort(nb));
    if (vis !== 'eiere') { const r = []; for (let ri = 0; ri < D.r.length; ri++) if (K.rOk[ri] && (vis !== 'archimate' || this.amRolleOk(ri)) && ((K.rPf[ri] || []).some((pi) => K.valid('p:' + pi)) || (K.rS[ri] || []).length)) r.push({ type: 'rolle', id: D.id.r[ri], navn: K.rn[ri], under: rolleKildeTekst(D.rk[D.r[ri][4]]) }); l.push(...r.sort(nb)); }
    const norm = (s) => s.toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/å/g, 'a').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    l.forEach((x) => { x.n = norm(x.navn); });
    this.skNorm = norm;
    this.skMemo = { nk, l };
    return l;
  },
  /** Treffene for en søketekst: tomt søk gir de egne rollene og områdene; ellers navn som begynner med teksten først. */
  sokTreff(q) {
    const l = this.sokKilde(), n = this.skNorm(String(q || '').trim());
    if (!n) return l.filter((x) => x.type === 'egen' || x.type === 'omrade');
    const rang = (x) => (x.n.startsWith(n) ? 0 : x.n.split(/[\s(«/-]+/).some((w) => w.startsWith(n)) ? 1 : x.n.includes(n) ? 2 : 9);
    return l.map((x) => [rang(x), x]).filter(([r]) => r < 9).sort((a, b) => a[0] - b[0]).slice(0, 40).map(([, x]) => x);
  },
  visForHtml() {
    const S = this.S, v = this.visForValg();
    const ph = S.vis === 'eiere' ? 'Søk etter område eller tjenesteeier' : 'Søk etter område, pakke, eier eller rolle';
    const typeNavn = v ? (v.typeNavn || AM_TYPE[v.type] || { pakker: 'Pakker', tjeneste: 'Tjeneste' }[v.type] || '') : '';
    const chip = v ? `<span class="ov-chip" data-key="chip"><span class="ov-chip-type">${esc(typeNavn)}</span> <span class="ov-chip-navn" id="ov-visfor-valgt"${v.no || ''}>${esc(v.navn)}</span>${v.x ? `<button type="button" class="ov-chip-x" data-ov-chipx aria-label="${esc('Fjern valget ' + v.navn)}">${IKON.lukk}</button>` : ''}</span>`
      : `<span class="ov-chip ov-chip-tom" data-key="chip"><span class="ov-chip-navn" id="ov-visfor-valgt">${S.vis === 'eiere' ? 'Ingenting markert' : 'Ingenting valgt'}</span></span>`;
    return `<div class="ov-visfor" data-key="vf-${S.vis}"><label class="ov-etikett" for="ov-visfor">Vis for</label><div class="ov-visfor-felt">${chip}<div class="ov-cb" data-key="cb" data-behold><input id="ov-visfor" class="kart-felt" type="text" role="combobox" aria-expanded="false" aria-controls="ov-visfor-liste" aria-autocomplete="list" aria-describedby="ov-visfor-valgt" autocomplete="off" spellcheck="false" placeholder="${esc(ph)}"><ul id="ov-visfor-liste" class="ov-vf-liste" role="listbox" aria-label="Treff" hidden></ul></div></div></div>`;
  },
  /** Listen under «Vis for» (WAI-ARIA combobox med listbox). aktiv: indeksen som er valgt med piltastene, eller -1. */
  vfTegn(apen, aktiv = -1) {
    const inp = this.rot.querySelector('#ov-visfor'), ul = this.rot.querySelector('#ov-visfor-liste'); if (!inp || !ul) return;
    if (!apen) { ul.hidden = true; inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant'); this.vf = null; return; }
    const treff = this.sokTreff(inp.value);
    this.vf = { treff, aktiv: Math.min(aktiv, treff.length - 1) };
    const navn = { pakker: 'Pakker', tjeneste: 'Tjeneste' };
    ul.innerHTML = treff.length ? treff.map((x, i) => `<li role="option" id="ov-vf-o${i}" class="ov-vf-valg" data-i="${i}" aria-selected="${i === this.vf.aktiv}"><span class="ov-vf-type">${esc(x.typeNavn || AM_TYPE[x.type] || navn[x.type])}</span><span class="ov-vf-navn">${esc(x.navn)}</span><span class="ov-vf-under">${esc(x.under)}</span></li>`).join('')
      : '<li class="ov-vf-ingen" role="option" aria-disabled="true" aria-selected="false" id="ov-vf-ingen">Ingen treff</li>';
    ul.hidden = false; inp.setAttribute('aria-expanded', 'true');
    if (this.vf.aktiv >= 0) { inp.setAttribute('aria-activedescendant', 'ov-vf-o' + this.vf.aktiv); const o = ul.querySelector('#ov-vf-o' + this.vf.aktiv); if (o && o.scrollIntoView) o.scrollIntoView({ block: 'nearest' }); }
    else inp.removeAttribute('aria-activedescendant');
  },
  /** Velger et utsnitt fra «Vis for» (eller en boks i ArchiMate-diagrammet). */
  velgUtsnitt(type, id) {
    const S = this.S, ut = type + ':' + id, i = this.utInfo(ut); if (!i) return;
    const inp = this.rot.querySelector('#ov-visfor'); if (inp) inp.value = '';
    this.vfTegn(false);
    const tn = (i.typeNavn || AM_TYPE[type] || '').toLowerCase();
    if (S.vis === 'archimate') { this.gaa({ ut }, true); this.meld('ArchiMate viser ' + tn + ' ' + i.navn + '.'); return; }
    if (S.vis === 'eiere') { this.gaa({ em: ut, celle: '' }, true); this.meld(AM_TYPE[type] + ' ' + i.navn + ' er markert i rutenettet.'); return; }
    if (!this.visKlynge(ut)) return;
    this.meld('Klyngeoversikten viser ' + tn + ' ' + i.navn + '.');
  },
  /** Viser et utsnitt i klyngeoversikten (ny historikk). Et område vises som med den gamle områdevelgeren: underinndelingen
   *  og markerte pakker eller roller beholdes. De andre utsnittene går via adressen (klyngeQ), der en pakke eller rolle
   *  krever inndeling etter pakke og en tjenesteeier inndeling etter leverandør. */
  visKlynge(ut) {
    const i = this.utInfo(ut); if (!i) return false;
    if (i.type === 'omrade') { const ti = this.K.IX.th.get(i.id); if (ti == null) return false; this.gaa({ vis: 'klynge', ti, mk: '', liste: '', celle: '' }, true); return true; }
    const q = this.klyngeQ(ut); if (!q) return false;
    this.S = this.lesHash(q); this.hv = null; this.tegn(); this.skrivHash(true);
    return true;
  },
  /** × på brikken: fjerner markeringen (klyngeoversikten og «Hvem eier hva») eller går opp til fullmaktsområdet (ArchiMate). */
  fjernValg() {
    const S = this.S, K = this.K, D = K.D;
    if (S.vis === 'eiere') { this.gaa({ em: '' }, true); this.meld('Markeringen er fjernet.'); }
    else if (S.vis === 'archimate') {
      const M = this.amModell(S.ut), ti = M.pakker.length ? M.pakker[0].ti : this.standardOmrade();
      if (ti >= 0) { this.gaa({ ut: 'omrade:' + D.id.th[ti] }, true); this.meld('ArchiMate viser fullmaktsområdet ' + D.th[ti][0] + '.'); }
    } else { this.gaa({ mk: '', mm: [], fra: '', egen: '' }); this.meld('Markeringen er fjernet.'); }
    const inp = this.rot.querySelector('#ov-visfor'); if (inp) inp.focus();
  },
  /** De egne rollene (opt.egneRoller i app.js), hentet på nytt hver gang Datakart vises; tegner «Vis for» og brikken på
   *  nytt når de kommer. De gamle tømmes først, så de ikke tegnes etter utlogging. */
  hentEgne() {
    if (!this.opt.egneRoller) return;
    this.egne = null; this.skMemo = null; this.amC = null;
    const lov = this.egneLov = Promise.resolve().then(() => this.opt.egneRoller()).then((e) => {
      if (lov !== this.egneLov) return; // et eldre svar
      if (e && Array.isArray(e.roller)) { this.egne = e; this.hadde = true; this.skMemo = null; this.amC = null; }
      else if (this.hadde) {
        // de egne rollene er borte (utlogget): valget av en egen rolle skal ikke bli stående
        this.hadde = false;
        const S = this.S;
        if (S.egen) Object.assign(S, { egen: '', mm: [], mk: '', fra: '' });
        if (S.ut.startsWith('egen:')) S.ut = '';
        this.S = this.gyldig(S);
        this.skrivHash(false);
      } else return;
      if (this.rot.isConnected) this.tegn();
    }).catch(() => {});
  },
  /** Målsystemene (opt.malsystemer i app.js), hentet første gang ArchiMate vises. */
  hentMal() {
    if (this.malLov || !this.opt.malsystemer) return;
    this.malLov = Promise.resolve().then(() => this.opt.malsystemer()).then((m) => {
      if (m && m.tjenester) { this.mal = m; this.amC = null; if (this.S.vis === 'archimate' && this.rot.isConnected) this.tegn(); }
    }).catch(() => { this.malFeil = true; if (this.S.vis === 'archimate' && this.rot.isConnected) this.tegn(); });
  },
  // ---------- menyene i panelhodet: Tilpass, Last ned og bredden ----------
  handlingerHtml() {
    const S = this.S, apen = this.apen || '', ut = [];
    if (S.vis !== 'eiere') {
      let innhold = '';
      if (S.vis === 'archimate') innhold = `<fieldset class="ov-pop-gruppe"><legend>Vis i diagrammet</legend>${AM_TILPASS.map(([k, t]) => `<label class="ov-pop-valg"><input type="checkbox" data-ov-vis="${k}"${this.amVis[k] ? ' checked' : ''}><span>${t}</span></label>`).join('')}</fieldset>`;
      else innhold = `<fieldset class="ov-pop-gruppe"><legend>Underinndeling</legend>${[['p', this.K.niva[S.ti] ? 'Fullmaktsområde' : 'Pakke (Altinn)'], ['e', 'Leverandør'], ['y', 'Ressurstype']].map(([k, t]) => `<label class="ov-pop-valg"><input type="radio" name="ov-ui" value="${k}" data-ov-ui="${k}"${S.ui === k ? ' checked' : ''}><span>${t}</span></label>`).join('')}</fieldset>`;
      ut.push(`<div class="ov-meny" data-key="m-tilpass-${S.vis}"><button type="button" class="kart-knapp ov-meny-knapp" id="ov-tilpass" data-ov-meny="tilpass" aria-expanded="${apen === 'tilpass'}" aria-controls="ov-tilpass-panel"><span>Tilpass</span>${IKON.ned}</button><div class="ov-popover ov-pop-hoyre" id="ov-tilpass-panel"${apen === 'tilpass' ? '' : ' hidden'}>${innhold}</div></div>`);
    }
    const valg = [...(S.vis === 'archimate' ? [['xml', 'ArchiMate-fil (.xml)', 'Open Exchange Format, åpnes i Archi']] : []), ['svg', 'Bilde (SVG)', 'Vektorbilde'], ['png', 'Bilde (PNG)', 'Punktbilde']];
    ut.push(`<div class="ov-meny" data-key="m-last-${S.vis}"><button type="button" class="kart-knapp ov-meny-knapp" id="ov-last-ned" data-ov-meny="last" aria-expanded="${apen === 'last'}" aria-controls="ov-last-panel"><span>Last ned</span>${IKON.ned}</button><div class="ov-popover ov-pop-hoyre" id="ov-last-panel"${apen === 'last' ? '' : ' hidden'}><ul class="ov-pop-liste">${valg.map(([k, t, u]) => `<li><button type="button" class="ov-pop-knapp" id="ov-last-${k}" data-ov-last="${k}"><span class="ov-pop-t">${t}</span><span class="ov-pop-u">${u}</span></button></li>`).join('')}<li><button type="button" class="ov-pop-knapp" id="ov-rapport" data-ov-rapport aria-haspopup="dialog"><span class="ov-pop-t">Rapport</span><span class="ov-pop-u">Skriv ut, PDF, Word, regneark …</span></button></li></ul></div></div>`);
    ut.push(`<button type="button" class="kart-knapp ov-ikonknapp" data-key="bredde" data-ov-bredde aria-pressed="${this.hel}" aria-label="Hele bredden" title="Hele bredden">${this.hel ? IKON.gjenopprett : IKON.maks}</button>`);
    return `<div class="ov-handlinger" data-key="hand">${ut.join('')}</div>`;
  },
  /** Åpner eller lukker en meny (uten å tegne alt på nytt). fokus: knappen får fokus igjen når menyen lukkes. */
  settMeny(navn, fokus) {
    const for0 = this.apen; this.apen = navn || '';
    for (const [k, id] of [['tilpass', 'ov-tilpass'], ['last', 'ov-last-ned']]) {
      const b = this.rot.querySelector('#' + id), p = b && this.rot.querySelector('#' + b.getAttribute('aria-controls')); if (!b || !p) continue;
      b.setAttribute('aria-expanded', String(this.apen === k)); p.hidden = this.apen !== k;
      // menyen holdes innenfor skjermen (på smale skjermer kan knappen stå langt til venstre)
      p.style.transform = '';
      if (!p.hidden) { const r = p.getBoundingClientRect(), vb = document.documentElement.clientWidth, d = r.left < 8 ? 8 - r.left : r.right > vb - 8 ? Math.max(8 - r.left, vb - 8 - r.right) : 0; if (d) p.style.transform = `translateX(${Math.round(d)}px)`; }
    }
    if (this.apen) { const p = this.rot.querySelector(this.apen === 'tilpass' ? '#ov-tilpass-panel' : '#ov-last-panel'); const f = p && p.querySelector('input, button'); if (f && fokus !== false) f.focus(); }
    else if (for0 && fokus) { const b = this.rot.querySelector(for0 === 'tilpass' ? '#ov-tilpass' : '#ov-last-ned'); if (b) b.focus(); }
  },
  /** «Last ned»: ArchiMate-fila (Open Exchange), SVG eller PNG av det som vises. */
  async lastNed(hva) {
    const S = this.S, knapp = this.rot.querySelector('#ov-last-ned');
    this.settMeny('', true);
    if (knapp) knapp.setAttribute('aria-busy', 'true');
    try {
      const R = await import('./rapport.js');
      let navn, data, mime;
      if (S.vis === 'archimate') {
        const v = this.amVisning(); if (!v.M.ok) return;
        const base = R.filnavnFor({ type: 'archimate', id: v.M.type + '-' + R.slug(v.M.navn, 60) + (S.fane !== 'lagdelt' ? '-' + S.fane : '') }, '').slice(0, -1);
        if (hva === 'xml') { navn = base + '.xml'; data = this.amOef(v.M, v.L, S.fane, v.tittel); mime = 'application/xml'; }
        else { const svg = this.amSvg(v.L, 'tilganger.no · ArchiMate · ' + v.tittel, false); navn = base + '.' + hva; data = hva === 'svg' ? svg : await R.pngFraSvg(svg); mime = hva === 'svg' ? 'image/svg+xml' : 'image/png'; }
      } else {
        const r = this.rapport(); if (!r) { this.meld('Det er ingenting å laste ned med innstillingene dine.'); return; }
        const angre = r.oppsett ? r.oppsett() : null; let svg;
        try { svg = R.svgFraElement(r.bilde(), { utelat: r.utelat || '', pseudo: r.pseudo || '', tittel: r.bildeNavn }); } finally { if (typeof angre === 'function') angre(); }
        navn = R.filnavnFor(r.info, hva); data = hva === 'svg' ? svg : await R.pngFraSvg(svg); mime = hva === 'svg' ? 'image/svg+xml' : 'image/png';
      }
      const svar = await R.lastNedFil(navn, data, mime);
      this.meld(svar === 'lagret' ? 'Lastet ned ' + navn + '.' : svar === 'avslatt' ? 'Nedlastingen ble avbrutt.' : 'Kunne ikke laste ned fila.');
    } catch (f) {
      this.meld('Kunne ikke laste ned fila. ' + (f && f.message ? f.message : ''));
    } finally { if (knapp) knapp.removeAttribute('aria-busy'); }
  },
  // ---------- ArchiMate-panelet ----------
  /** Modellen og diagrammet for utsnittet, fanen og Tilpass-valgene (huskes til noe av det endres). */
  amVisning() {
    const S = this.S, V = this.amVis, nk = [S.ut, S.fane, JSON.stringify(V), this.K.fv, !!this.mal, this.egne ? this.egne.roller.length : -1].join('|');
    if (this.amC && this.amC.nk === nk) return this.amC;
    const M = this.amModell(S.ut);
    let L = null;
    if (M.ok) L = S.fane === 'bokser' ? this.amBokser(M, V) : S.fane === 'systemer' ? this.amSystemer(M, V) : this.amLagdelt(M, V);
    this.amC = { nk, M, L, tittel: M.ok ? (M.typeNavn || AM_TYPE[M.type]) + ': ' + M.navn : '' };
    return this.amC;
  },
  archimateHtml() {
    const S = this.S, K = this.K, v = this.amVisning(), M = v.M, ut = [];
    if (!M.ok) return '<p class="ov-tom" data-key="tom">Ingen tilgangspakker eller tjenester passer med innstillingene dine.</p>';
    const fn = (AM_FANER.find((f) => f[0] === S.fane) || AM_FANER[0])[1];
    ut.push(`<section class="ov-panel ov-am" aria-labelledby="ov-am-t" data-key="am"><div class="ov-panel-hode"><div class="ov-hode-rad"><h2 id="ov-am-t" tabindex="-1">${esc('ArchiMate · ' + v.tittel)}</h2>`);
    ut.push(`<div class="ov-faner" role="tablist" aria-label="Diagram" data-key="faner">${AM_FANER.map(([k, t]) => `<button type="button" role="tab" class="ov-fane" id="ov-fane-${k}" data-ov-fane="${k}" aria-selected="${S.fane === k}" aria-controls="ov-am-panel" tabindex="${S.fane === k ? 0 : -1}">${t}</button>`).join('')}</div>`);
    ut.push(this.handlingerHtml() + '</div>');
    const tj = [...M.tj.values()], med = tj.filter((t) => t.mal.length).length, app = tj.filter((t) => t.mal.some((m) => m.type === 'ApplicationId')).length, sc = tj.filter((t) => t.mal.some((m) => m.type === 'MaskinportenScope')).length;
    const nV = M.roller.filter((r) => r.vergemal).length, nR = M.roller.length - nV;
    const deler = [nR ? amTall(nR, 'rolle', 'roller') : '', nV ? amTall(nV, 'vergemålsområde', 'vergemålsområder') : '', M.pakker.length ? amTall(M.pakker.length, 'tilgangspakke', 'tilgangspakker') : '',
      K.tj(tj.length) + ' fra ' + amTall(M.eiere.length, 'tjenesteeier', 'tjenesteeiere') + (M.utenPakke.length ? ' (' + K.fmt(M.utenPakke.length) + ' ikke i noen tilgangspakke)' : '')].filter(Boolean);
    const malT = this.mal ? `${K.fmt(med)} av ${K.tj(tj.length)} har oppgitt målsystem (${app} med app-id, ${sc} med Maskinporten-scope).` : this.malFeil ? 'Målsystemene kunne ikke hentes; bare app-id-ene i kartdataene vises.' : 'Henter målsystemene …';
    ut.push(`<p class="ov-sum" data-key="sum">${esc(deler.join(' · ') + '. ' + malT + (v.L.modus === 'pakker' && S.fane === 'lagdelt' ? (v.L.flereP ? ` Diagrammet viser de ${v.L.visP} pakkene med flest tjenester og de første tjenestene i hver; resten er samlet i «+ N».` : ' Diagrammet viser de første tjenestene i hver pakke; resten er samlet i «+ N».') : ''))}</p></div>`);
    if (S.notis) ut.push(`<p class="ov-notis" data-key="notis" role="status"><span>${esc(S.notis.tekst)}</span></p>`);
    const dk = 'd-' + S.fane + '-' + v.nk.length + '-' + (this.amNr = (this.amNr || 0) + (this.amSistNk === v.nk ? 0 : 1)); this.amSistNk = v.nk;
    ut.push(`<div id="ov-am-panel" class="ov-am-panel" role="tabpanel" aria-labelledby="ov-fane-${S.fane}" data-key="ampanel"><div class="am-rull" data-key="${dk}" tabindex="0" role="region" aria-label="${esc('Diagram: ' + fn + '. Rull sideveis om det ikke får plass')}">${this.amSvg(v.L, 'ArchiMate · ' + v.tittel + ' · ' + fn, true)}</div>`);
    // på smale skjermer (diagrammet er minst 980 px bredt): en kort forklaring under rammen, som i «Hvem eier hva»
    ut.push('<p class="am-rull-hint" data-key="amrh">Diagrammet er bredere enn skjermen. Rull sideveis, eller last ned SVG eller PNG.</p>');
    const apen = this.amApne || {};
    ut.push(`<details class="am-detaljer" data-key="amtekst" data-am-det="tekst"${apen.tekst ? ' open' : ''}><summary>Diagrammet som tekst</summary><div class="am-tekst">${this.amTekstHtml(M, v.L, this.amVis, S.fane)}</div></details>`);
    ut.push(`<details class="am-detaljer" data-key="amkobling" data-am-det="kobling"${apen.kobling ? ' open' : ''}><summary>Slik er Altinn koblet til ArchiMate</summary>${this.amKoblingHtml()}</details>`);
    ut.push(`<p class="ov-hint">Klikk på en rolle, pakke, tjenesteeier eller et fullmaktsområde for å tegne det i stedet. En tjeneste åpnes i Utforsk. «Last ned» gir en ArchiMate-fil som kan åpnes i Archi.</p></div></section>`);
    return ut.join('');
  },
  amKoblingHtml() {
    const rad = (a, b, c) => `<tr><th scope="row">${esc(a)}</th><td>${esc(b)}</td><td>${esc(c)}</td></tr>`;
    return `<div class="am-kobling-rull"><table class="am-kobling-tabell"><caption class="skjult">Hvordan Altinn-begrepene er tegnet i ArchiMate</caption><thead><tr><th scope="col">I Altinn</th><th scope="col">I ArchiMate</th><th scope="col">Merknad</th></tr></thead><tbody>
${rad('Rolle (for eksempel daglig leder i Enhetsregisteret, Privatperson, et vergemålsområde eller en tilgangsprofil)', 'Business Role', 'Gul, avrundet boks. Den som er oppført med rollen, får tilgangspakkene automatisk. Brukertypen Selvregistrert bruker og rollene i Digitalt dødsbo tegnes ikke')}
${rad('Tilgangspakke', 'Contract', 'Gul boks med to linjer')}
${rad('Fullmaktsområde', 'Grouping', 'Stiplet ramme rundt pakkene')}
${rad('Tjeneste', 'Application Service', 'Blå, avrundet boks')}
${rad('Tjenesteeier', 'Business Actor', 'Gul boks med figur')}
${rad('App-id i tjenesteregisteret', 'Application Component «Altinn-app org/app»', 'Målsystem fra resourceReferences (ApplicationId); realiserer tjenesten')}
${rad('Maskinporten-scope i tjenesteregisteret', 'Application Interface', 'Målsystem fra resourceReferences (MaskinportenScope); tilordnet tjenesten')}
${rad('Uten oppgitt målsystem', 'Ingen (grå stiplet boks)', 'Ikke et ArchiMate-element; kan skjules under Tilpass')}
${rad('Altinn Autorisasjon, Ressursregisteret, Maskinporten', 'Application Component', 'Plattformen, ikke fra dataene')}
${rad('Altinn 3-plattformen', 'Node', 'Teknologilaget; betjener Altinn Autorisasjon og Ressursregisteret. Maskinporten er Digdirs egen tjeneste og kjører ikke på Altinn 3')}
${rad('Systembruker', 'Business Role', 'Bare i «Systemer»')}
</tbody></table></div><p class="am-kobling-linjer">Linjene: rolle–pakke, pakke–tjeneste og eier–tjeneste er rettede assosiasjoner (heltrukken linje med halv pilspiss; eier–tjeneste i brunt). Pakke–tjeneste er en assosiasjon med handlingene som etikett, fordi ArchiMate ikke tillater aggregering fra Contract til Application Service. Heltrukken linje med hul rombe: aggregering (fullmaktsområdet samler pakkene). Stiplet linje med hul pil: realiserer. Linje med prikk og pil: tilordnet. Grønn pil: betjener. Stiplet linje med fylt pil: flyt (i «Systemer»). Fargene følger ArchiMate-standarden: gult for forretningslaget, blått for applikasjonslaget og grønt for teknologilaget.</p>`;
  },
  /** Rapporten for ArchiMate: elementene og relasjonene i utsnittet, og diagrammet som bilde. */
  rapportArchimate() {
    const S = this.S, v = this.amVisning(), M = v.M; if (!M.ok) return null;
    const fn = (AM_FANER.find((f) => f[0] === S.fane) || AM_FANER[0])[1];
    const rel = M.rel.filter((r) => M.el.has(r.fra) && M.el.has(r.til));
    return {
      info: {
        type: 'archimate', id: M.type + '-' + M.id + (S.fane !== 'lagdelt' ? '-' + S.fane : ''), typeNavn: 'ArchiMate', tittel: v.tittel,
        ingress: 'ArchiMate-utsnitt fra Figurer: rollene, tilgangspakkene, tjenestene, tjenesteeierne og målsystemene, med Altinn-plattformen. Tabellene har alle elementene og relasjonene i utsnittet, også dem diagrammet samler i «+ N». Last ned ArchiMate-fila fra Figurer for å åpne modellen i Archi.',
        felt: [['Utsnitt', v.tittel], ['Diagram', fn], ['Elementer', String(M.el.size)], ['Relasjoner', String(rel.length)]],
        seksjoner: [
          { tittel: 'Elementer', kolonner: ['Navn', 'ArchiMate-type', 'Kilde'], rader: [...M.el.values()].map((x) => [x.navn, AM_XT[x.type], x.eg.kilde || '']), tom: 'Ingen elementer.' },
          { tittel: 'Relasjoner', kolonner: ['Fra', 'Relasjon', 'Til', 'Handlinger'], rader: rel.map((r) => [M.el.get(r.fra).navn, r.type + (r.navn ? ' (' + r.navn + ')' : ''), M.el.get(r.til).navn, r.eg.handlinger || '']), tom: 'Ingen relasjoner.' },
        ],
      },
      bilde: () => this.rot.querySelector('.am-rull'),
      oppsett: () => {
        const r = this.rot.querySelector('.am-rull'); if (!r) return () => {};
        const f = { o: r.style.overflow, w: r.style.width }; r.style.overflow = 'visible'; r.style.width = 'max-content';
        return () => { r.style.overflow = f.o; r.style.width = f.w; };
      },
      bildeNavn: 'ArchiMate – ' + v.tittel, bildeEtikett: 'Bilde av diagrammet',
    };
  },
};
Object.assign(Oversikt.prototype, AM_METODER, OV_UI);
