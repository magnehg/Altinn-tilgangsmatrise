/* tilganger.no – #/virksomhet: slå opp en virksomhet i Enhetsregisteret og se hva rollene der gir i Altinn, person for person.
 * Lastes av app.js første gang siden åpnes. Dataene kommer fra api/virksomhet.php, som henter dem for hvert oppslag. */

import { orgnr } from './adresse.js';

const VISNINGER = [['kart', 'Samlet'], ['liste', 'Liste']];
/** Organisasjonsformene det kan søkes i: kodene i Enhetsregisteret. De sjeldne er ikke med, og finnes med «Alle». */
const FORMER = { AS: 'Aksjeselskap', ASA: 'Allmennaksjeselskap', DA: 'Ansvarlig selskap (DA)', ANS: 'Ansvarlig selskap (ANS)', BRL: 'Borettslag', ESEK: 'Eierseksjonssameie', ENK: 'Enkeltpersonforetak', FLI: 'Forening, lag eller innretning', FYLK: 'Fylkeskommune', IKS: 'Interkommunalt selskap', KOMM: 'Kommune', KF: 'Kommunalt foretak', NUF: 'Norskregistrert utenlandsk foretak', ORGL: 'Organisasjonsledd', SA: 'Samvirkeforetak', SF: 'Statsforetak', STI: 'Stiftelse' };
const MANGE = 10; // flere underenheter enn dette samles etter område
let visning = 'kart';
let sistSok = '', sistForm = ''; // så Tilbake fra en virksomhet viser treffene igjen

/** Tegner siden. x er hjelperne fra app.js, nr er organisasjonsnummeret i adressen (eller ingenting: bare søket). */
export async function vis(rot, nr, x) {
  const { esc, fmt, pl, kloss, lenke, api, tjTittel, feilBoks, gjelder } = x;
  const $ = (v) => rot.querySelector(v);
  const spraak = document.documentElement.lang || 'nb';
  const liste = new Intl.ListFormat([spraak, 'no']);
  const sorter = new Intl.Collator(spraak).compare;
  const adresse = (n) => lenke('virksomhet', n);
  const til = (e, attr = '') => `<a class="v-lenke" href="${adresse(e.nr)}"${attr}>${esc(e.navn)}</a>`;
  const punkter = (...l) => l.filter(Boolean).map(esc).join(' · ');
  const omrade = (o) => `<span class="v-omrade">${o.ikon ? `<i style="--i:url('${esc(o.ikon)}')"></i>` : ''}<span>${esc(o.navn)}</span></span>`;

  rot.innerHTML = `<article class="inn virk"><h1 class="h1" tabindex="-1">Finn virksomhet</h1>
<p class="ingress">Se hva rollene i Enhetsregisteret gir tilgang til i Altinn, person for person.</p>
<form class="v-sok" role="search" aria-label="Virksomheter"><div><label for="v-felt">Navn eller organisasjonsnummer</label><input id="v-felt" class="felt" type="search" autocomplete="off" spellcheck="false" maxlength="100"></div><div><label for="v-form">Organisasjonsform</label><select id="v-form" class="felt"><option value="">Alle</option>${Object.entries(FORMER).sort((a, b) => sorter(a[1], b[1])).map(([kode, navn]) => `<option value="${kode}">${navn}</option>`).join('')}<option value="UNDER">Underenhet</option></select></div><div id="v-treff" role="status"></div></form>
<div id="v-side"></div></article>`;
  const felt = $('#v-felt');
  const treff = $('#v-treff');
  $('#v-form').value = sistForm;

  let runde = 0, venter = 0, aapne = false;
  const tegnTreff = ({ treff: l, flere }) => {
    const tall = felt.value.replace(/[\s.]/g, '');
    if (l.length) {
      treff.innerHTML = `<ul class="v-treff">${l.map((e) => `<li><a href="${adresse(e.nr)}"><b>${esc(e.navn)}</b><small>${punkter(e.underenhet ? 'Underenhet' : e.form, e.sted)}</small><small class="v-nr">${orgnr(e.nr)}</small></a></li>`).join('')}</ul>${flere ? `<p class="v-dus">Viser ${fmt(l.length)} treff. Skriv mer for å avgrense.</p>` : ''}`;
    } else treff.innerHTML = `<p>${/^\d+$/.test(tall) && tall.length !== 9 ? 'Et organisasjonsnummer har 9 sifre.' : sistForm && !/^\d+$/.test(tall) ? 'Fant ingen virksomheter med denne organisasjonsformen.' : 'Fant ingen virksomheter.'}</p>`;
    const a = treff.querySelectorAll('a');
    if (aapne && a.length) { if (a.length === 1) a[0].click(); else a[0].focus(); }
    aapne = false;
  };
  const sok = async () => {
    const min = ++runde;
    const q = felt.value.trim();
    if (q.length < 2) { treff.innerHTML = ''; return; }
    try {
      const d = await api('virksomhet', { filtre: false, ekstra: { q, form: sistForm } });
      if (min === runde && gjelder()) tegnTreff(d);
    } catch (f) {
      if (min === runde && gjelder()) treff.innerHTML = `<p>${esc(f.message)}</p>`;
    }
  };
  // Et nytt søk gjelder en annen virksomhet: den forrige skal ikke stå igjen under treffene.
  const nytt = (pause) => { sistSok = felt.value; runde++; aapne = false; $('#v-side').hidden = true; treff.innerHTML = ''; clearTimeout(venter); venter = setTimeout(sok, pause); };
  felt.addEventListener('input', () => nytt(300));
  $('#v-form').addEventListener('change', (e) => { sistForm = e.target.value; if (felt.value.trim()) nytt(0); });
  // Treffet er virksomheten siden alt står på: adressen endres ikke, så den vises igjen her.
  treff.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!nr || !a || !a.pathname.endsWith('/' + nr) && !a.hash.endsWith('/' + nr) || e.ctrlKey || e.metaKey || e.shiftKey) return;
    treff.innerHTML = '';
    $('#v-side').hidden = false;
    $('#v-navn')?.focus();
  });
  $('.v-sok').addEventListener('submit', (e) => {
    e.preventDefault();
    const a = treff.querySelectorAll('a');
    if (a.length === 1) a[0].click();
    else if (a.length) a[0].focus();
    else { aapne = true; clearTimeout(venter); sok(); }
  });
  if (!nr) { felt.value = sistSok; sok(); return; }

  const side = $('#v-side');
  side.innerHTML = '<p class="henter">Henter fra Enhetsregisteret …</p>';
  let d;
  try { d = await api('virksomhet/' + encodeURIComponent(nr), { filtre: false, fersk: true }); } catch (f) {
    if (gjelder() && side.isConnected) side.innerHTML = feilBoks(f);
    return;
  }
  if (!gjelder()) return;
  const { tilgang: T, valgt } = d;
  const denne = valgt || d;
  if (!side.hidden) felt.value = denne.navn; // ellers er et nytt søk begynt

  /** Alt rollene gir til sammen: pakkene, tjenestene i alt, og dem som bare følger direkte av rollen. */
  const sum = (roller) => {
    const pakker = [...new Set(roller.flatMap((r) => T.roller[r].pakker))];
    const via = new Set(pakker.flatMap((p) => T.pakker[p].tjenester));
    const bare = [...new Set(roller.flatMap((r) => T.roller[r].direkte))].filter((t) => !via.has(t));
    return { pakker, bare, alle: via.size + bare.length };
  };
  const gir = d.hvem.map((p) => sum(p.roller));
  const harKort = (i) => gir[i].pakker.length + gir[i].alle > 0;

  const tjenester = (l) => `<ul class="v-tj">${l.map((id) => [id, ...T.tjenester[id]]).sort((a, b) => sorter(a[1], b[1])).map(([id, tittel, eier]) => `<li><a href="${lenke('tjeneste', id)}">${tjTittel({ id, tittel })}</a><small>${esc(eier || 'Ukjent eier')}</small></li>`).join('')}</ul>`;
  const boks = (tittel, antall, innhold, attr = '') => `<details class="v-fold"${attr}><summary>${tittel}<small>${antall}</small></summary>${innhold}</details>`;
  const grupper = (l, nokkel) => { const g = new Map(); for (const y of l) { const k = nokkel(y); if (!g.has(k)) g.set(k, []); g.get(k).push(y); } return [...g]; };
  const innhold = ({ pakker, bare }) => {
    const omrader = grupper(pakker, (p) => T.pakker[p].omrade).sort((a, b) => sorter(T.omrader[a[0]].navn, T.omrader[b[0]].navn));
    const eiere = grupper(bare, (t) => T.tjenester[t][1] || 'Ukjent eier').sort((a, b) => sorter(a[0], b[0]));
    return (pakker.length ? `<h4>${kloss('pakke')}${pl(pakker.length, 'tilgangspakke', 'tilgangspakker')}</h4>${omrader.map(([o, l]) => boks(omrade(T.omrader[o]), fmt(l.length), `<div class="v-inni">${l.map((p) => [p, T.pakker[p]]).sort((a, b) => sorter(a[1].navn, b[1].navn))
      .map(([id, p]) => boks(`<span>${esc(p.navn)}</span>`, p.tjenester.length ? pl(p.tjenester.length, 'tjeneste', 'tjenester') : 'Ingen tjenester', `<p class="v-om"><a href="${lenke('pakke', id)}">Les om pakken</a></p>${tjenester(p.tjenester)}`)).join('')}</div>`)).join('')}` : '')
      + (bare.length ? `<h4>${kloss('enkelt')}${pakker.length ? `${pl(bare.length, 'tjeneste', 'tjenester')} utenom pakkene` : pl(bare.length, 'tjeneste', 'tjenester')}</h4>${eiere.map(([e, l]) => boks(`<span>${esc(e)}</span>`, fmt(l.length), tjenester(l))).join('')}` : '');
  };
  /** «Daglig leder og styremedlem for Ørland kommune (921 806 027)» */
  const rolletekst = (roller) => `${liste.format(roller.map((r, i) => (i ? T.roller[r].navn.toLowerCase() : T.roller[r].navn)))} for ${d.navn} (${orgnr(d.nr)})`;
  const kort = (p, i) => {
    const s = gir[i];
    const merker = [valgt && 'Tilgang arvet fra overordnet enhet', p.signerer === 'alene' && 'Kan signere alene', p.signerer === 'sammen' && 'Kan signere sammen med andre'].filter(Boolean);
    return `<details class="v-kort" data-kort="${i}"><summary><span><span class="v-navn">${esc(p.navn)}</span><span class="v-roller"><span>${kloss('rolle')}<span>${esc(rolletekst(p.roller))}</span></span>${merker.map((m) => `<span class="v-merke">${m}</span>`).join('')}</span></span>
<span class="v-tall">${s.pakker.length ? `<span><b>${fmt(s.pakker.length)}</b> ${s.pakker.length === 1 ? 'pakke' : 'pakker'}</span>` : ''}<span><b>${fmt(s.alle)}</b> ${s.alle === 1 ? 'tjeneste' : 'tjenester'}</span></span></summary><div class="v-inn"></div></details>`;
  };
  const kortene = (virksomhet) => d.hvem.map((p, i) => [p, i]).filter(([p, i]) => !!p.nr === virksomhet && harKort(i)).sort((a, b) => gir[b[1]].alle - gir[a[1]].alle || sorter(a[0].navn, b[0].navn)).map(([p, i]) => kort(p, i)).join('');

  const fakta = () => `<dl class="v-fakta"><div><dt>Organisasjonsform</dt><dd>${esc(valgt ? 'Underenhet' : d.form)}</dd></div><div><dt>Bransje</dt><dd>${denne.naring.map((n) => `<span>${esc(n.navn)} <small>(${esc(n.kode)})</small></span>`).join('') || 'Ikke registrert'}</dd></div>${denne.ansatte ? `<div><dt>Ansatte</dt><dd>${fmt(denne.ansatte)}</dd></div>` : ''}${d.eier.length ? `<div><dt>Tjenesteeier i Altinn</dt><dd>${d.eier.map((e) => `<span><a href="${lenke('eier', e.id)}">${esc(e.navn)}</a> <small>(${pl(e.tjenester, 'tjeneste', 'tjenester')})</small></span>`).join('')}</dd></div>` : ''}</dl>`;
  const rolleliste = () => `<h3>Roller</h3>${d.roller.length ? `<dl class="v-rolleliste">${d.roller.map((r) => `<div><dt>${kloss('rolle')}<span>${esc(r.navn)}</span></dt><dd>${r.hvem.map((i) => {
    const p = d.hvem[i];
    return `<span>${harKort(i) ? `<button type="button" class="v-lenke" data-til="${i}">${esc(p.navn)}</button>` : p.nr ? til(p) : esc(p.navn)}</span>`;
  }).join('')}${r.id && !T.roller[r.id].pakker.length && !T.roller[r.id].direkte.length ? '<small>Rollen gir ingen tilgang.</small>' : ''}</dd></div>`).join('')}</dl>` : '<p>Ingen roller er registrert.</p>'}`;

  const regel = (tittel, l) => `<div class="v-regel"><b>${tittel}</b><div>${l.length ? l.map((s) => `<p>${esc(s.tekst)}${s.hvem.length ? `<small>${esc(s.hvem.map((n) => liste.format(n)).join(', eller '))}${s.flere ? ` og ${pl(s.flere, 'kombinasjon', 'kombinasjoner')} til` : ''}</small>` : ''}</p>`).join('') : '<p>Ikke registrert</p>'}</div></div>`;
  const signatur = () => `<h3>Signatur og prokura</h3>${d.signatur === false || d.prokura === false ? '<p>Vi fikk ikke hentet signatur og prokura akkurat nå.</p>'
    : d.signatur ? `<div class="v-flate">${regel('Signatur', d.signatur)}${regel('Prokura', d.prokura || [])}</div>` : '<p>Registeret oppgir ikke signatur for denne virksomheten.</p>'}`;

  const her = (e) => (valgt && e.nr === valgt.nr);
  const enheter = (l) => `<ul class="v-enheter">${[...l].sort((a, b) => sorter(a.navn, b.navn)).map((u) => `<li${her(u) ? ' class="v-her"' : ''}>${til(u, her(u) ? ' aria-current="page"' : '')}<small>${punkter(orgnr(u.nr), u.sted)}</small></li>`).join('')}</ul>`;
  const annet = 'andre-tjenesteytende-naeringer';
  const underenheter = () => (d.under.length > MANGE ? grupper(d.under, (u) => u.omrade).sort((a, b) => (a[0] === annet) - (b[0] === annet) || b[1].length - a[1].length)
    .map(([o, l]) => boks(omrade(o === annet ? { navn: 'Annet', ikon: T.omrader[o].ikon } : T.omrader[o]), fmt(l.length), enheter(l), l.some(her) ? ' open' : '')).join('') : enheter(d.under));
  const antallUnder = () => pl(d.antallUnder, 'underenhet', 'underenheter');
  const kuttet = () => (d.antallUnder > d.under.length ? `<p class="v-dus">Viser ${fmt(d.under.length)} av ${fmt(d.antallUnder)}.</p>` : '');
  const selv = () => (valgt ? til(d) : `<b>${esc(d.navn)}</b>`);

  /** Kartet: enheten over, virksomheten, styret, daglig leder og det som ligger under. Revisor og regnskapsfører står utenfor linjen. */
  const kart = () => {
    const hvem = (id) => (d.roller.find((r) => r.id === id) || { hvem: [] }).hvem.map((i) => esc(d.hvem[i].navn));
    const styre = [['Leder', hvem('styreleder')], ['Nestleder', hvem('nestleder')], [hvem('styremedlem').length === 1 ? 'Medlem' : 'Medlemmer', hvem('styremedlem')]].filter(([, l]) => l.length);
    const rute = (inn, kl = '') => `<div class="v-boks ${kl}">${inn}</div>`;
    const egen = [
      styre.length ? rute(`<b>Styret</b>${styre.map(([t, l]) => `<p><small>${t}</small>${l.join(', ')}</p>`).join('')}`) : '',
      ...[['Daglig leder', 'daglig-leder'], ['Innehaver', 'innehaver'], ['Bostyrer', 'bostyrer']].map(([t, id]) => (hvem(id).length ? rute(`<b>${t}</b><p>${hvem(id).join(', ')}</p>`) : '')),
      d.under.length ? rute(`<b>${antallUnder()}</b>${underenheter()}${kuttet()}`, 'v-bred') : '',
    ].join('');
    const foretak = [...d.barn].sort((a, b) => sorter(a.navn, b.navn)).map((b) => `${til(b)}<small>${punkter(b.form, b.sted)}</small>`);
    const barn = foretak.length > 1 ? rute(`<span class="skjult">Underordnet: </span><b>${pl(foretak.length, 'virksomhet', 'virksomheter')}</b><ul class="v-enheter">${foretak.map((f) => `<li>${f}</li>`).join('')}</ul>`, 'v-bred') : foretak.map((f) => rute(`<span class="skjult">Underordnet: </span>${f}`)).join('');
    const utenfor = ['revisor', 'regnskapsforer'].flatMap((id) => hvem(id).map((n) => rute(`<small>${esc(T.roller[id].navn)}</small><b>${n}</b>`, 'v-stiplet'))).join('');
    return `<div class="v-kart"><div class="v-ledd">${d.over ? rute(`<span class="skjult">Overordnet: </span>${til(d.over)}<small>${esc(d.over.form)}</small>`) : ''}${rute(`${selv()}<small>${esc(d.form)}</small>`, 'v-hoved')}</div>
${barn && egen ? `<div class="v-grener"><div class="v-ledd">${barn}</div><div class="v-ledd">${egen}</div></div>` : barn || egen ? `<div class="v-ledd v-neste">${barn}${egen}</div>` : ''}${utenfor ? `<div class="v-utenfor"><small>Utenfor virksomheten</small>${utenfor}</div>` : ''}</div>`;
  };
  const tre = () => {
    const node = (inn, om, kl = '') => `<div class="v-node ${kl}">${kloss('virksomhet')}<span>${inn}<small>${om}</small></span></div>`;
    const inni = [...d.barn].sort((a, b) => sorter(a.navn, b.navn)).map((b) => `<li>${node(til(b), punkter(b.form, b.sted))}</li>`).join('')
      + (d.under.length ? `<li><p class="v-gruppe"><b>${antallUnder()}</b><small>${esc(`Rollene i ${d.navn} gjelder også her.`)}</small></p>${underenheter()}${kuttet()}</li>` : '');
    const denneNoden = node(selv(), esc(d.form), 'v-selv') + (inni ? `<ul class="v-gren">${inni}</ul>` : '');
    return `<ul class="v-flate v-tre"><li>${d.over ? `${node(til(d.over), esc(d.over.form))}<ul class="v-gren"><li>${denneNoden}</li></ul>` : denneNoden}</li></ul>`;
  };
  const organisasjon = () => `<div class="segment" role="group" aria-label="Visning">${VISNINGER.map(([v, t]) => `<button type="button" data-visning="${v}" aria-pressed="${v === visning}">${t}</button>`).join('')}</div>${visning === 'kart' ? kart() : tre()}`;

  const varsler = [denne.slettet && 'Slettet i Enhetsregisteret.', d.konkurs && 'Konkurs. Tilgangene kan være endret.', !d.konkurs && d.avvikles && 'Under avvikling. Tilgangene kan være endret.'].filter(Boolean);
  const [personer, virksomheter] = [kortene(false), kortene(true)];
  side.innerHTML = `<div class="v-hode">${kloss('virksomhet')}<div><h2 id="v-navn" tabindex="-1">${esc(denne.navn)}</h2><p class="v-dus">${punkter(orgnr(denne.nr), denne.sted)}</p></div></div>
${varsler.map((v) => `<p class="varsel">${v}</p>`).join('')}${fakta()}${rolleliste()}
<p class="varsel"><span><strong>Dette er ikke alt.</strong> Tilganger som er tildelt i Altinn, er ikke med.</span></p>
${valgt ? `<p class="varsel"><span>Tilgangene er arvet fra overordnet enhet, ${til(d)}.</span></p>` : ''}
${personer ? `<h3>Tilgang per person</h3><p class="v-dus">En pakke samler flere tjenester i Altinn. Skjulte tjenester og testtjenester er ikke med.</p>${personer}` : ''}
${signatur()}<h3>Organisasjon</h3><div id="v-org">${organisasjon()}</div>
${virksomheter ? `<h3>Tilgang for virksomheter med en rolle</h3><p class="v-dus">De kan gi tilgangen videre til sine ansatte.</p>${virksomheter}` : ''}
<p class="v-dus v-kilde">Hentet fra Enhetsregisteret nå. Vi lagrer ikke navnene.</p>`;

  side.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.til) {
      const k = side.querySelector(`[data-kort="${b.dataset.til}"]`);
      k.open = true;
      k.firstElementChild.focus({ preventScroll: true });
      k.scrollIntoView({ block: 'start' });
    } else if (b.dataset.visning) {
      visning = b.dataset.visning;
      $('#v-org').innerHTML = organisasjon();
      $('#v-org [aria-pressed="true"]').focus();
    }
  });
  // Innholdet i et kort kan være over tusen linjer: det tegnes når kortet åpnes.
  side.addEventListener('toggle', (e) => {
    const k = e.target, inn = k.dataset.kort && k.open && k.lastElementChild;
    if (inn && !inn.innerHTML) inn.innerHTML = innhold(gir[k.dataset.kort]);
  }, true);
}
