/* tilganger.no: skriv og rediger innlegg (#/tips/ny og #/tips/rediger/{id}). Lastes av app.js, bare for skribenter.
 * Brukes også til tekstene på Om-siden (id «om-<del>»).
 * Teksten skrives i et formatert felt og lagres som ren tekst (se innleggHtml i app.js for formen). Lenker til objekter lagres
 * som type og id, aldri som adresse. */

import * as adr from './adresse.js';
const UTKAST = 'navigator-innlegg';
/** Det som ikke er lagret ennå, for hvert innlegg for seg (id → det som er skrevet). */
const alleUtkast = () => { try { return JSON.parse(localStorage.getItem(UTKAST)) || {}; } catch { return {}; } };
function huskUtkast(id, v) {
  const alle = alleUtkast();
  if (v) alle[id] = v; else delete alle[id];
  try { if (Object.keys(alle).length) localStorage.setItem(UTKAST, JSON.stringify(alle)); else localStorage.removeItem(UTKAST); } catch { /* privat modus */ }
}
const TYPER = { pakke: 'Tilgangspakke', tjeneste: 'Tjeneste', rolle: 'Rolle', eier: 'Tjenesteeier', omrade: 'Fullmaktsområde', side: 'Side' };

/** Det formaterte feltet som teksten som lagres. Omvendt av innleggHtml() i app.js. */
export function tilTekst(felt) {
  const rundt = (t, m) => t.split('\n').map((l) => l.replace(/^(\s*)(.*?)(\s*)$/, (alt, a, b, c) => (b ? a + m + b + m + c : l))).join('\n');
  // Format på en del av en lenke gjelder hele lenken når den lagres.
  const lenkeform = (n, t) => { const k = n.querySelector('i, em') ? `_${t}_` : t; return n.querySelector('b, strong') ? `**${k}**` : k; };
  const linjer = (el) => [...el.childNodes].map((n) => {
    if (n.nodeType === 3) return n.data.replace(/\s+/g, ' ').replace(/[\\*_`[\]]/g, '\\$&'); // tegn som ellers er formatering
    if (n.nodeType !== 1) return '';
    if (n.tagName === 'BR') return '\n';
    if (n.dataset.fast) return `[[fast:${n.dataset.fast}]]`;
    const t = n.textContent.replace(/\s+/g, ' ').trim();
    if (n.tagName === 'CODE') return t && '`' + t.replace(/[`\\]/g, '') + '`';
    if (n.dataset.obj) return t && lenkeform(n, `[[${n.dataset.obj}${t === n.dataset.navn ? '' : '|' + t.replace(/[[\]|\\`]/g, '')}]]`);
    if (n.tagName === 'A') return t && lenkeform(n, `[${t.replace(/ \(åpnes i nytt vindu\)$/, '').replace(/[[\]\\`]/g, '')}](${adr.lagret(n).replace(/[)\\`]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())})`);
    const inni = linjer(n);
    return /^(B|STRONG)$/.test(n.tagName) ? rundt(inni, '**') : /^(I|EM)$/.test(n.tagName) ? rundt(inni, '_') : inni;
  }).join('');
  const blokker = [];
  let lost = []; // tekst som ligger rett i feltet, uten avsnitt rundt
  const tom = () => { if (lost.length) { const p = document.createElement('p'); p.append(...lost.map((n) => n.cloneNode(true))); lost = []; blokker.push(linjer(p).replace(/^(\s*)(- |## |::)/gm, '$1\\$2')); } };
  const gaa = (el) => {
    for (const n of el.childNodes) {
      if (n.dataset && n.dataset.fast && n.tagName !== 'SPAN') { tom(); blokker.push(`[[fast:${n.dataset.fast}]]`); continue; }
      if (!/^(P|DIV|H[1-6]|UL|OL|DL|DT|DD|BLOCKQUOTE)$/.test(n.nodeName)) { lost.push(n); continue; }
      tom();
      if (n.nodeName === 'DL') {
        for (const d of n.childNodes) { // et begrep som er gjort om til overskrift («Overskrift»-knappen), er fortsatt et begrep
          const t = /^(DT|H[1-6])$/.test(d.nodeName) && linjer(d).replace(/\s*\n\s*/g, ' ').trim();
          if (t) blokker.push(':: ' + t); else if (d.nodeName === 'DD') gaa(d); else gaa({ childNodes: [d] });
        }
        blokker.push('::');
        continue;
      }
      if (/^[UO]L$/.test(n.nodeName)) blokker.push([...n.querySelectorAll('li')].map((li) => '- ' + linjer(li).replace(/\s*\n\s*/g, ' ').trim()).filter((l) => l !== '- ').join('\n'));
      else if (/^(H|DT)/.test(n.nodeName) && !n.querySelector('ul, ol, p, div')) { const t = linjer(n).replace(/\s*\n\s*/g, ' ').trim(); if (t) blokker.push('## ' + t); } else gaa(n);
    }
    tom();
  };
  gaa(felt);
  return blokker.map((b) => b.replace(/ *\n */g, '\n').trim()).filter(Boolean).join('\n\n');
}

export function visSkriv(sted, x, ctx) {
  const { h, meld, innleggApi, innleggHtml } = ctx;
  const om = !!(x && x.fast); // en del av Om-siden
  const id = x ? x.id : 'ny';
  const hentet = alleUtkast()[id] || null;
  const start = hentet || x || { tittel: '', tekst: '' };
  const endret = (hentet || x || {}).endret ?? null;
  let ferdig = false;

  const tittel = h('input', { id: 'skriv-tittel', class: 'felt skriv-tittel', type: 'text', maxlength: '120', value: start.tittel, autocomplete: 'off' });
  const kategori = om ? null : h('select', { id: 'skriv-kategori', class: 'felt' }, ...Object.entries(ctx.kategorier).map(([v, navn]) => h('option', { value: v }, navn)));
  if (kategori && start.kategori) kategori.value = start.kategori;
  const felt = h('div', { id: 'skriv-tekst', class: 'felt skriv-tekst', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-labelledby': 'skriv-tekst-t', translate: 'no',
    html: (om && !hentet ? x.html : innleggHtml(start.tekst, { ...(x && x.objekter), ...(hentet && hentet.objekter) })) || '<p><br></p>' });
  // «(åpnes i nytt vindu)» i lenkene er til skjermlesere og skal ikke lagres som lenketekst.
  felt.querySelectorAll('a .skjult').forEach((e) => e.remove());
  if (om) {
    if (hentet) ctx.settInnFast(felt, x.fast);
    felt.querySelectorAll('[data-fast]').forEach((e) => {
      e.contentEditable = 'false';
      (e.querySelector('li:last-child, dd:last-child') || e).append(h('button', { type: 'button', class: 'skriv-fjern', 'aria-label': 'Fjern feltet', title: 'Fjern feltet', onclick: () => { e.remove(); felt.focus(); husk(); } }, '×'));
    });
    felt.querySelectorAll('a[href]').forEach((a) => a.setAttribute('href', adr.lagret(a))); // «#/…», som i lagret tekst
    // Lenkene i den faste teksten har adresser; de gjøres om til objekter og sider.
    felt.querySelectorAll('a[href^="#/"]:not([data-obj])').forEach((a) => {
      if (a.closest('[data-fast]')) return;
      const href = a.getAttribute('href');
      const side = Object.keys(ctx.sider).find((k) => ctx.sider[k][0] === href);
      const o = /^#\/(pakke|tjeneste|rolle|eier|omrade)\/([^/?]+)$/.exec(href);
      if (side) a.dataset.obj = 'side:' + side; else if (o) a.dataset.obj = `${o[1]}:${decodeURIComponent(o[2])}`; else return;
      // Navnene har stor forbokstav. «daglig leder» i en setning er da egen tekst, som beholdes når delen lagres.
      a.dataset.navn = side ? ctx.sider[side][1] : a.textContent.trim().replace(/^./, (c) => c.toUpperCase());
    });
  }
  const feil = h('p', { class: 'skriv-feil', role: 'alert' });

  /* Navnene på objektene følger med det som huskes, så lenkene ser like ut når innlegget åpnes igjen. */
  const husk = () => {
    if (ferdig) return;
    huskUtkast(id, { endret, kategori: kategori?.value, tittel: tittel.value, tekst: tilTekst(felt), objekter: Object.fromEntries([...felt.querySelectorAll('[data-obj]')].map((a) => [a.dataset.obj, a.dataset.navn])) });
  };
  tittel.addEventListener('input', husk);
  kategori?.addEventListener('change', husk);
  tittel.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); felt.focus(); } }); // Enter skal ikke legge ut
  felt.addEventListener('input', husk);
  felt.addEventListener('click', (e) => { if (e.target.closest('a')) e.preventDefault(); });
  felt.addEventListener('paste', (e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });
  felt.addEventListener('drop', (e) => e.preventDefault());
  felt.addEventListener('focus', () => document.execCommand('defaultParagraphSeparator', false, 'p'));

  /* Markeringen i feltet huskes mens dialogen for lenker er åpen. */
  const markering = () => { const s = getSelection(); return s.rangeCount && felt.contains(s.anchorNode) && felt.contains(s.focusNode) ? s.getRangeAt(0).cloneRange() : null; };
  const settMarkering = (r) => {
    felt.focus();
    const s = getSelection();
    s.removeAllRanges();
    if (!r) { r = document.createRange(); r.selectNodeContents(felt.lastElementChild || felt); r.collapse(false); }
    s.addRange(r);
  };
  const kommando = (navn, verdi) => { if (markering()) felt.focus(); else settMarkering(null); document.execCommand(navn, false, verdi); husk(); };
  const iOverskrift = () => { const r = markering(); const n = r && (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement); return !!(n && n.closest('.skriv-tekst h3')); };
  const verktoy = (navn, gjor) => h('button', { type: 'button', class: 'knapp sekundar liten', onmousedown: (e) => e.preventDefault(), onclick: gjor }, navn);

  function lenkeDialog() {
    const r = markering();
    // Står markøren i en lenke, byttes hele lenken.
    const lenken = r && (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement).closest('.skriv-tekst :is(a, [data-obj])');
    if (lenken) r.selectNode(lenken);
    const valgt = r ? r.toString().replace(/\s+/g, ' ').trim() : '';
    const sok = h('input', { id: 'skriv-sok', class: 'felt skriv-tittel', type: 'search', autocomplete: 'off', value: valgt });
    const status = h('p', { class: 'mer', role: 'status' });
    const liste = h('ul', {});
    const dlg = h('dialog', { class: 'skriv-lenke', 'aria-labelledby': 'skriv-lenke-t' }, h('h2', { id: 'skriv-lenke-t' }, 'Sett inn lenke'),
      h('label', { for: 'skriv-sok' }, 'Søk etter et objekt eller en side, eller lim inn en nettadresse'), sok, status, liste,
      h('button', { type: 'button', class: 'knapp sekundar', onclick: () => dlg.close() }, 'Avbryt'));
    const settInn = (attr, navn) => {
      dlg.close();
      settMarkering(r);
      const a = h('a', attr, valgt || navn);
      document.execCommand('insertHTML', false, a.outerHTML + (valgt ? '' : '&nbsp;'));
      husk();
    };
    const rad = (navn, under, attr) => h('li', {}, h('button', { type: 'button', class: 'skriv-treff', onclick: () => settInn(attr, navn) }, navn, h('span', { class: 'endr-under' }, under)));
    const objekt = (type, oid, navn, under, href) => rad(navn, [TYPER[type], under].filter(Boolean).join(' · '), { href, 'data-obj': `${type}:${oid}`, 'data-navn': navn });
    let nr = 0;
    const let_ = async () => {
      const q = sok.value.trim();
      const denne = ++nr;
      if (/^https?:\/\/[^\s]+$/.test(q)) {
        status.textContent = '';
        liste.replaceChildren(rad(q, 'Nettadresse', { href: q }));
        return;
      }
      const passer = (navn) => navn.toLowerCase().includes(q.toLowerCase());
      const treff = Object.entries(ctx.sider).filter(([, s]) => passer(s[1])).map(([k, s]) => objekt('side', k, s[1], '', s[0]));
      if (q.length > 1) {
        treff.push(...ctx.omrader.filter((o) => passer(o.navn)).map((o) => objekt('omrade', o.id, o.navn, o.gruppe, ctx.lenke('omrade', o.id))));
        try {
          const svar = await ctx.api('sok', { filtre: false, ekstra: { q, grense: 30 } });
          if (denne !== nr) return;
          treff.push(...svar.map((t) => objekt(t.type, t.id, t.navn, t.undertekst, ctx.lenke(t.type, t.id))));
        } catch (f) {
          if (denne !== nr) return;
          status.textContent = f.message;
          liste.replaceChildren(...treff);
          return;
        }
      }
      status.textContent = treff.length ? '' : 'Ingen treff.';
      liste.replaceChildren(...treff);
    };
    let vent;
    sok.addEventListener('input', () => { clearTimeout(vent); vent = setTimeout(let_, 200); });
    dlg.addEventListener('close', () => { dlg.remove(); felt.focus(); });
    document.body.append(dlg);
    dlg.showModal();
    sok.select();
    let_();
  }

  const opptatt = (paa) => {
    skjema.querySelectorAll('button').forEach((b) => { b.disabled = paa; });
    felt.contentEditable = String(!paa);
    tittel.readOnly = paa;
  };
  /* Etter lagring: videre bare når brukeren fortsatt står på siden. */
  const lagret = (melding, videre) => {
    ferdig = true;
    huskUtkast(id, null);
    meld(melding);
    if (!skjema.isConnected) return;
    if (om) ctx.ferdig(); else adr.gaa(videre);
  };
  async function send(utkast) {
    feil.textContent = '';
    opptatt(true);
    try {
      const svar = await innleggApi(x ? 'PUT' : 'POST', x ? x.id : '', { kategori: kategori?.value, tittel: tittel.value, tekst: tilTekst(felt), utkast, endret });
      lagret(om ? 'Teksten er lagret.' : utkast ? 'Utkastet er lagret.' : 'Innlegget er lagt ut.', ctx.lenke('tips', svar.id));
    } catch (f) { feil.textContent = f.message; opptatt(false); }
  }
  async function slett() {
    if (!confirm(om ? 'Gå tilbake til den opprinnelige teksten? Din tekst slettes.' : `Slette innlegget «${x.tittel}»? Det kan ikke angres.`)) return;
    opptatt(true);
    try {
      await innleggApi('DELETE', x.id, { endret: x.endret });
      lagret(om ? 'Den opprinnelige teksten er tilbake.' : 'Innlegget er slettet.', '#/tips');
    } catch (f) { feil.textContent = f.message; opptatt(false); }
  }

  const skjema = h('form', { class: 'skriv', onsubmit: (e) => { e.preventDefault(); send(false); } },
    hentet ? h('p', { class: 'mer', role: 'status' }, endret !== ((x && x.endret) || null) ? 'Teksten er endret et annet sted siden du skrev dette. Forkast din for å hente den nye. ' : 'Du fortsetter på tekst som ikke er lagret. ',
      h('button', { type: 'button', class: 'tf-lenkeknapp', onclick: () => { huskUtkast(id, null); visSkriv(sted, x, ctx); } }, 'Forkast den')) : null,
    kategori ? h('div', {}, h('label', { for: 'skriv-kategori' }, 'Kategori'), kategori) : null,
    h('div', {}, h('label', { for: 'skriv-tittel' }, 'Tittel'), tittel),
    h('div', {}, h('span', { class: 'skriv-etikett', id: 'skriv-tekst-t' }, 'Tekst'),
      h('div', { class: 'skriv-linje', role: 'group', 'aria-label': 'Formatering' },
        verktoy('Fet', () => kommando('bold')), verktoy('Kursiv', () => kommando('italic')),
        verktoy('Overskrift', () => kommando('formatBlock', iOverskrift() ? 'p' : 'h3')),
        verktoy('Punktliste', () => kommando('insertUnorderedList')), verktoy('Lenke', lenkeDialog)),
      felt),
    feil,
    h('div', { class: 'skriv-linje skriv-lagre' }, h('button', { type: 'submit', class: 'knapp' }, x && !x.utkast ? 'Lagre' : 'Legg ut'),
      om ? null : h('button', { type: 'button', class: 'knapp sekundar', onclick: () => send(true) }, x && !x.utkast ? 'Gjør om til utkast' : 'Lagre utkast'),
      h('a', { class: 'knapp sekundar', href: om ? adr.naa() : '#/tips', onclick: () => { ferdig = true; huskUtkast(id, null); if (om) ctx.ferdig(); } }, 'Avbryt'),
      x && (!om || (x.endret && !x.id.startsWith('om-ny-'))) ? h('button', { type: 'button', class: 'knapp sekundar', onclick: slett }, om ? 'Opprinnelig tekst' : 'Slett') : null));
  sted.replaceChildren(h('div', { class: 'inn' }, h('h1', { class: 'h1', tabindex: '-1' }, om ? (x.tittel ? 'Rediger tekst' : 'Nytt kapittel') : x ? 'Rediger innlegg' : 'Nytt innlegg'), skjema));
}
