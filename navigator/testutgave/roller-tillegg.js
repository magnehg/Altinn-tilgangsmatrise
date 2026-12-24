/* ==========================================================================================================
 * Navigatøren, testutgaven – tillegg til roller.js (limes inn på slutten av roller.js av bygg-testutgave.py).
 * Koden kjører i samme modul som roller.js og bruker hjelperne der (h, knapp, felt, dialog, rapi, sett …).
 * Funksjonene under erstatter dem med samme navn i roller.js (de opprinnelige er omdøpt i patcher.py):
 * innlogging med e-post → delingskode og claude-bruker-id; nedlasting → «Kopier»; delingslenke → delingskode.
 * Lagringen og krypteringen er i roller-lokal.js (TU).
 * ========================================================================================================== */

/* ---------- tekster som er annerledes i testutgaven (originalene huskes, så de ikke regnes som repoets tekster) ---------- */
const TU_TEKSTER = {
  loggInnMedEpost: 'Opprett eller åpne arbeidsområde',
  apneDeltLenke: 'Åpne med delingskode',
  apneDeltHjelp: 'Har du fått en delingskode fra en kollega, limer du den inn under «Opprett eller åpne». Koden gir lesetilgang; redaktører kan også endre.',
  hvaDetErPunkter: [
    'En liste over tilgangspakker, Altinn-roller, skreddersydde pakker og enkelttilganger for en type ansatt.',
    'Et grunnlag for oppsett av integrasjoner eller manuell tilgangsstyring.',
    'Delbar: kolleger kan lese med en delingskode, redaktører kan endre.',
  ],
  steg: [
    ['Opprett eller åpne', 'Opprett et arbeidsområde, eller åpne et med delingskoden. Du bruker claude.ai-innloggingen din; ingen passord.'],
    ['Bygg en rolle', 'Velg Altinns tilgangspakker, Altinn-roller og enkelttilganger, eller lag en skreddersydd pakke for rollen.'],
    ['Se samlet tilgang', 'Alle tjenester og handlinger rollen gir, med hvor hver tilgang kommer fra og hva som overlapper.'],
    ['Del og kopier', 'Kolleger kan lese med delingskoden. Kopier samlet tilgang som tabell, CSV, JSON for integrasjonsoppsett eller ArchiMate for arkitekturverktøy.'],
  ],
  personvernPunkter: [
    'Alt i et arbeidsområde krypteres i nettleseren din før det lagres. Bare de som har delingskoden, kan lese det.',
    'Skriv ikke personnavn eller andre personopplysninger i roller og pakker. «Ansvarlig» er en funksjon, ikke en person.',
    'Delingskoden gir lesetilgang. Siden lar bare redaktører endre, og endringene føres i en kryptert endringslogg. Det er en regel i siden, ikke en tilgangskontroll på serveren: se Om testutgaven.',
  ],
  rosTekst: 'Risiko- og sårbarhetsanalysen (ROS) gjelder Navigatøren med egen server, ikke lagringen i denne testutgaven.',
  lesBanner: (ws) => `Du ser «${ws}» med delingskoden. Du kan se roller, pakker og samlet tilgang og kopiere dem, men ikke endre. Vil du endre, `,
  lesBannerLenke: 'be eieren legge deg til som redaktør',
  lesBannerSlutt: '. Eieren finner deg ved å søke på navnet ditt.',
  loggInnForAEndre: 'Slik blir du redaktør',
  delingFornyetTittel: 'Delingskoden virker ikke lenger',
  delingFornyetTekst: 'En redaktør har fornyet delingskoden til dette arbeidsområdet, så den gamle koden er stengt. Be den som delte koden med deg om den nye, og åpne arbeidsområdet med den.',
  delingUgyldigTittel: 'Arbeidsområdet er ikke åpnet',
  delingUgyldigTekst: 'Arbeidsområdet er ikke åpnet med delingskode i denne nettleseren, eller det er slettet. Åpne det med delingskoden du har fått.',
  ikkeInnloggetFeil: 'Du har ikke åpnet noe arbeidsområde i denne nettleseren. Opprett et nytt, eller åpne et med delingskoden.',
  innloggetSom: (m) => `Du er ${m}`,
  mineIngress: (n) => `${n === 1 ? 'Ett arbeidsområde' : `${fmt(n)} arbeidsområder`} er åpnet i denne nettleseren. Velg hvilket du vil åpne. Et arbeidsområde er virksomhetens samling av egne roller og skreddersydde pakker.`,
  mineIngen: 'Ingen arbeidsområder er åpnet i denne nettleseren. Opprett et nytt nedenfor, eller åpne et med delingskoden.',
  glemNettleser: 'Glem på denne enheten',
  loggUt: 'Glem på denne enheten',
  utlogget: 'Delingskodene er glemt på denne enheten.',
  nyttTekst: 'Et nytt arbeidsområde er tomt og krypteres med en ny nøkkel. Du blir eier og får en delingskode som du må ta godt vare på.',
  tommeSteg: [
    ['Gi rollen et navn på en stillingstype', 'For eksempel «Skoleleder». Ikke bruk navnet på en person.'],
    ['Velg det rollen trenger', 'Altinns tilgangspakker, Altinn-roller, enkelttilganger og skreddersydde pakker. Roller arver ikke fra hverandre.'],
    ['Lag skreddersydde pakker ved behov', 'Velg enkelttjenester og handlinger fra Altinns pakker, for eksempel en pakke for «Enhetsleder».'],
    ['Legg til redaktører og del lesetilgang', 'Delingskoden gir lesetilgang. Redaktører legges til ved å søke opp navnet deres under «Del arbeidsområdet».'],
  ],
  loggIngress: 'Alle endringer i arbeidsområdet, nyeste først. Loggen er kryptert som resten av arbeidsområdet, vises bare for redaktører, og redaktørene vises med navnet sitt fra claude.ai.',
  wsNavnHjelp: 'Vises for redaktører og for alle med delingskoden. Ikke skriv personnavn.',
  lagringstidPunkter: [
    'Arbeidsområdet lagres kryptert i lagringen til denne siden i claude.ai, til en redaktør sletter det.',
    'Endringsloggen beholdes i 12 måneder, kryptert med samme nøkkel.',
    'Delingskoden lagres bare i nettleseren din, og bare hvis du krysser av for «Husk på denne enheten».',
    'Mister alle delingskoden, er dataene tapt. Ta vare på koden, og ta sikkerhetskopi under «Delingskode og sikkerhet».',
  ],
  slettWsTekst: (r, p) => `Sletter alle ${r === 1 ? '1 rolle' : fmt(r) + ' roller'}, ${p === 1 ? '1 skreddersydd pakke' : fmt(p) + ' skreddersydde pakker'}, redaktørlisten og endringsloggen. Delingskoden slutter straks å virke. Kan ikke angres.`,
  bSlettWsTekst: (ws, r, p) => [`Alt i «${ws}» slettes: ${r === 1 ? '1 rolle' : fmt(r) + ' roller'}, ${p === 1 ? '1 skreddersydd pakke' : fmt(p) + ' skreddersydde pakker'}, redaktørlisten og endringsloggen. Kan ikke angres.`],
  delTekst: 'Alle med delingskoden kan se rollene og pakkene, men ikke endre dem. De kan også se samlet tilgang og kopiere den som tabell, CSV, JSON og ArchiMate.',
  delingslenke: 'Delingskode',
  kopierLenke: 'Kopier koden',
  fornyLenke: 'Forny koden',
  fornyHjelp: '«Forny koden» krypterer arbeidsområdet på nytt med en ny nøkkel. Den gamle koden slutter straks å virke, også for dem du har delt med.',
  delIkkeEpost: 'Redaktørlisten og endringsloggen vises ikke for dem som bare har koden.',
  sistFornyet: (d) => `Koden ble sist fornyet ${d}.`,
  fornyet: 'Delingskoden er fornyet. Den gamle virker ikke lenger.',
  kopiert: 'Kopiert til utklippstavlen.',
  kopierFeil: 'Kunne ikke kopiere. Merk teksten og kopier den selv.',
  redaktorerTekst: 'Siden lar redaktører endre roller og pakker. En redaktør trenger delingskoden, må stå i listen under og må kunne lagre på nettstedet i claude.ai (minst «Contributor»; den som bare kan se nettstedet, kan bare lese). Endringer føres i endringsloggen. Dette er en regel i siden: den som har koden og kan lagre på nettstedet, kan med tekniske grep endre uansett. Forny koden når noen ikke skal ha tilgang lenger.',
  leggTilRedaktor: 'Legg til redaktør (søk på navn)',
  inviterHjelp: 'Skriv navnet og velg personen i listen. Personen må være i organisasjonen din eller invitert til nettstedet og ha en identitet i claude.ai.',
  inviter: 'Legg til',
  invitasjonSendt: 'Redaktøren er lagt til.',
  deg: 'Deg',
  godtok: (d) => `Lagt til ${d}`,
  minstEn: 'Det må alltid være minst én redaktør. Bare eieren kan legge til og fjerne redaktører. Redaktørene vises med navnet sitt fra claude.ai.',
  bForny: 'Forny delingskoden?',
  bFornyTekst: ['Arbeidsområdet krypteres på nytt med en ny nøkkel. Den gamle koden slutter straks å virke, også for dem du har delt med og for redaktørene. Du må dele den nye koden på nytt.', 'Ta godt vare på den nye koden.'],
  bFornyKnapp: 'Forny koden',
  formatForklaring: [
    ['Tabell:', 'kopieres som en tabell du kan lime inn i Word eller e-post, til dokumentasjon og godkjenning.'],
    ['CSV:', 'én linje per tjeneste og handling, med tjeneste-id, handling og kilde.'],
    ['JSON:', 'til integrasjonsoppsett, med tjeneste-id-er og handlingsnøkler slik Altinn bruker dem.'],
  ],
  eksporter: 'Kopier',
};
globalThis.__tuRollerOriginal = globalThis.__tuRollerOriginal || {};
(function overstyr(mal, ny, sti) {
  for (const [k, v] of Object.entries(ny)) {
    const s = sti ? sti + '.' + k : k;
    if (!(k in mal)) { mal[k] = v; continue; }
    const merk = (x, p) => {
      if (typeof x === 'string') globalThis.__tuRollerOriginal[p] = x;
      else if (Array.isArray(x)) x.forEach((y, i) => merk(y, p + '.' + i));
    };
    merk(mal[k], s);
    mal[k] = v;
  }
})(T, TU_TEKSTER, '');


/* ---------- hjelpere ---------- */
async function kopierMedMelding(tekst, melding = T.kopiert) {
  const ok = await tuKopier(tekst);
  C.meld(ok ? melding : T.kopierFeil);
  return ok;
}
/** En enkel dialog med fritt innhold (samme utseende som dialogene i roller.js). */
function tuDialog(tittel, ...innhold) {
  const dlg = h('dialog', { class: 'r-dialog tu-rdialog', 'aria-labelledby': 'r-tu-t' },
    h('div', { class: 'r-dialog-hode' }, h('h2', { class: 'r-h2', id: 'r-tu-t' }, tittel),
      h('button', { type: 'button', class: 'r-ikonknapp', 'aria-label': T.lukk, html: ikon.kryss, onclick: () => dlg.close() })),
    ...innhold);
  const forrige = document.activeElement;
  document.body.append(dlg);
  dlg.addEventListener('close', () => { dlg.remove(); if (forrige && document.body.contains(forrige)) forrige.focus(); });
  dlg.showModal();
  return dlg;
}
function kodeFelt(id, verdi, etikett) {
  const f = h('input', { id, class: 'felt r-felt r-mono tu-kode', type: 'text', readonly: true, spellcheck: 'false', autocomplete: 'off' });
  f.value = verdi;
  return h('div', { class: 'r-feltgruppe' }, h('label', { for: id, class: 'r-etikett' }, etikett), f);
}
/** Hvordan man blir redaktør (erstatter «Din bruker-id»: bruker-id-en vises aldri). */
function visRedaktorHjelp() {
  const dlg = tuDialog('Slik blir du redaktør',
    S.tuId ? avsnitt(`Be eieren av arbeidsområdet legge deg til som redaktør under «Del arbeidsområdet». Eieren søker på navnet ditt slik det står i claude.ai${S.tuNavn && S.tuNavn !== 'deg' ? ` (${S.tuNavn})` : ''}.`, 'r-tekst')
      : avsnitt('Testutgaven får ikke vite hvem du er (du er ikke innlogget på claude.ai, er gjest uten identitet her, eller siden har ikke fått tilgang). Da kan du lese med delingskode, men ikke bli redaktør.', 'r-tekst'),
    avsnitt('For å lagre må du også ha minst rollen «Contributor» på nettstedet i claude.ai. Med bare «Viewer» kan du lese, men ikke lagre.', 'r-hjelp'),
    h('div', { class: 'r-knapperad r-hoyrestilt' }, knapp(T.lukk, { onclick: () => dlg.close() })));
}

/* ---------- eksempelarbeidsområdet (bare i minnet i fanen; se roller-lokal.js) ---------- */
const TU_EKS_KNAPP = 'Prøv eksempelarbeidsområdet';
const TU_EKS_VARSEL = 'Dette er et eksempel. Endringer lagres ikke i testutgaven nå, men vil være mulig i produksjonsversjonen.';
const TU_EKS_INNGANG = 'Se hvordan Egne roller virker, uten å logge inn og uten å lagre: eksemplet har rollen «Rektorer» med tilgangspakken Skoleleder og to enkelttilganger fra NAV. Du kan endre og legge til roller og pakker. Endringene lagres ikke i testutgaven nå, men vil være mulig i produksjonsversjonen.';
const TU_EKS_LOGG = 'Alle endringer i eksemplet, nyeste først. Loggen ligger bare i denne nettleserfanen, som resten av eksemplet, og forsvinner når du laster siden på nytt eller tilbakestiller eksemplet. I et ekte arbeidsområde er loggen kryptert, vises bare for redaktører, og redaktørene vises med navnet sitt fra claude.ai.';
const TU_EKS_INNST = 'Gjelder hele eksemplet. Navnet og visningen kan endres her, men bare i denne fanen. Deling, sikkerhetskopi, overføring av eierskap og sletting finnes bare i ekte arbeidsområder.';
const eksKnapp = (id, klasse = 'primar') => lenkeKnapp(TU_EKS_KNAPP, rlenke(TU.EKSEMPEL_ID), { klasse, ikon: 'mappe', id });
function eksKort(id) {
  return h('section', { class: 'r-kort r-smalt tu-eksempel-kort', 'aria-labelledby': id + '-t' },
    h('h2', { class: 'r-h2', id: id + '-t' }, 'Prøv uten å lagre'), avsnitt(TU_EKS_INNGANG, 'r-tekst'),
    h('div', { class: 'r-knapperad' }, eksKnapp(id)));
}
function tilbakestillEksempel() {
  TU.tilbakestillEksempel();
  S.rolle = null;
  S.pakke = null;
  C.meld('Eksemplet er tilbakestilt.');
  if (location.hash === rlenke(TU.EKSEMPEL_ID)) C.vis(); else location.hash = rlenke(TU.EKSEMPEL_ID);
}
/** Varselet øverst i eksemplet: lagres ikke nå, men i produksjonsversjonen. */
function eksVarsel() {
  return h('div', { class: 'tu-eksempel-varsel', id: 'tu-eksempel-varsel', role: 'note' },
    h('p', { id: 'tu-eksempel-tekst' }, h('strong', {}, 'Dette er et eksempel.'), ' Endringer lagres ikke i testutgaven nå, men vil være mulig i produksjonsversjonen.'),
    knapp('Tilbakestill eksemplet', { klasse: 'sekundar liten', ikon: 'klokke', id: 'tu-tilbakestill-eksempel', onclick: tilbakestillEksempel }));
}
/** Linjen med arbeidsområdets navn og faner, med eksempelvarselet over i eksemplet. */
function wsLinje(ws, aktiv, lesemodus = false) {
  const linje = wsLinje_original(ws, aktiv, lesemodus);
  if (!ws || !ws.eksempel) return linje;
  return h('div', { class: 'tu-eksempel-topp' }, eksVarsel(), linje);
}

/* ---------- hvem kan lagre (capability user: isOwner() og can('data.write'); se tilkobling.js) ---------- */
const TU_LES_FORKLARING = 'Du kan se Navigatøren og prøve eksemplet, men ikke opprette arbeidsområder i testutgaven. Det krever at eieren gir deg tilgang som redaktør.';
const TU_AVVIST_FORKLARING = 'Lagringen i claude.ai avviste skrivingen, så feltene er skrivebeskyttet resten av besøket. Du kan fortsatt lese, åpne med delingskode og prøve eksemplet. For å lagre må eieren gi deg tilgang som redaktør.';
/** 'ja' (eier eller kan lagre), 'nei' (kan ikke lagre, ikke innlogget, eller en lagring er avvist i besøket) eller
 *  'ukjent' (claude.ai svarte ikke på can(): som før, til en lagring eventuelt avvises). */
function kanLagre() {
  if (TU.skrivebeskyttet()) return 'nei';
  const st = S.tuStatus;
  if (!st || st.venter || !st.db) return 'ukjent';
  if (!st.id) return 'nei';
  if (st.eier === true) return 'ja';
  if (st.kanSkrive === false) return 'nei';
  return st.kanSkrive === true ? 'ja' : 'ukjent';
}
/** Forsiden for den som ikke kan lagre: knappen «Opprett eller åpne» finnes ikke der, så tekstene viser til det som finnes. */
const TU_APNE_DELT_HJELP_LES = 'Har du fått en delingskode fra en kollega, åpner du arbeidsområdet med «Åpne med delingskode». Koden gir lesetilgang.';
const TU_STEG1_LES = ['Prøv eller åpne', 'Prøv eksempelarbeidsområdet, eller åpne et arbeidsområde med delingskoden du har fått. Å opprette arbeidsområder krever at eieren gir deg tilgang som redaktør.'];
const opprettEllerApne = () => (kanLagre() === 'nei' ? T.apneDeltLenke : 'Opprett eller åpne arbeidsområde');
/** Varselet for den som ikke kan lagre. Vises med en gang (ikke først når en lagring feiler). */
function leseVarsel(id = 'tu-lesevarsel') {
  if (kanLagre() !== 'nei') return null;
  const avvist = TU.skrivebeskyttet();
  if (!S.tuVarslet) { S.tuVarslet = true; setTimeout(() => C && C.meld(avvist ? 'Du kan ikke lagre i testutgaven.' : 'Du kan se og prøve eksemplet, men ikke opprette arbeidsområder.'), 0); }
  return h('div', { class: 'tu-lesevarsel', id, role: 'note' },
    h('p', {}, h('strong', {}, avvist ? 'Du kan ikke lagre her. ' : 'Du har lesetilgang i testutgaven. '), avvist ? TU_AVVIST_FORKLARING : TU_LES_FORKLARING));
}
/** Knappene på forsiden: eksemplet er hovedvalget for den som ikke kan lagre (åpning med delingskode står ved siden av). */
function tuForsideKnapper() {
  if (kanLagre() === 'nei') return [eksKnapp('r-til-eksempel')];
  return [lenkeKnapp(T.loggInnMedEpost, rlenke('logg-inn'), { klasse: 'primar', ikon: 'laas', id: 'r-til-logg-inn' }),
    lenkeKnapp(TU_EKS_KNAPP, rlenke(TU.EKSEMPEL_ID), { ikon: 'mappe', id: 'r-til-eksempel' })];
}
/** Når en lagring er avvist og lagringen er stengt for besøket: feltene i ekte arbeidsområder blir skrivebeskyttet. */
function tuSkrivingAvvist() {
  if (!TU.skrivebeskyttet()) return;
  if (!S.tuAvvistMeldt) { S.tuAvvistMeldt = true; S.tuVarslet = true; setTimeout(() => C && C.meld('Lagringen avviste skrivingen. Feltene er skrivebeskyttet resten av besøket.'), 0); }
  tuLasFelt();
  if (!tuSkrivingAvvist.obs) {
    tuSkrivingAvvist.obs = new MutationObserver(() => tuLasFelt());
    // Også attributter: skjemaene slår på knappen igjen etter en feil.
    tuSkrivingAvvist.obs.observe(document.getElementById('innhold') || document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'readonly'] });
  }
}
function tuLasFelt() {
  const m = document.getElementById('innhold');
  if (!m || !TU.skrivebeskyttet() || !/^#\/roller(\/|$)/.test(location.hash)) return;
  if (location.hash.startsWith(rlenke(TU.EKSEMPEL_ID)) || location.hash.startsWith(rlenke('delt'))) return;
  if (!m.querySelector('#tu-avvist-varsel') && m.querySelector('form, input, textarea, select')) {
    const v = leseVarsel('tu-avvist-varsel');
    const r = m.querySelector('.r-side');
    if (v && r) r.prepend(v);
  }
  // På rolle- og pakkeredigeringen låses også søkefeltene (de legger til i rollen); ellers får filtrene virke.
  const redigering = !!m.querySelector('#r-lagre-rolle, #r-lagre-pakke');
  for (const f of m.querySelectorAll(`form input, form textarea, form select, form button[type=submit], .r-side input${redigering ? '' : ':not([type=search])'}, .r-side textarea`)) {
    if (f.closest('#r-apne-kode-skjema')) continue;
    if ((f.tagName === 'INPUT' && !['checkbox', 'radio', 'submit', 'button'].includes(f.type)) || f.tagName === 'TEXTAREA') { if (!f.readOnly) f.readOnly = true; }
    else if (!f.disabled) f.disabled = true;
  }
  // Knappene som endrer: i rolle- og pakkeredigeringen alle unntatt faner, deling og kopiering; ellers de kjente endringsknappene.
  const knapper = redigering ? m.querySelectorAll('.r-side button') : m.querySelectorAll(TU_ENDRINGSKNAPPER);
  for (const b of knapper) {
    if (b.disabled || b.closest('#r-apne-kode-skjema, .tu-lesevarsel')) continue;
    if (redigering && b.matches(TU_LESEKNAPPER)) continue;
    b.disabled = true;
  }
}
/** Knapper som skriver til lagringen utenfor redigeringssidene (innstillinger, deling, rolle- og pakkesletting). */
const TU_ENDRINGSKNAPPER = '#r-slett-ws, #r-slett-rolle, #r-slett-pakke, #r-overfor, #r-overfor-ok, #r-forny-lenke, #r-innst-forny, #r-gjenopprett, #r-gjenopprett-ok, #r-lagre-rolle, #r-lagre-pakke';
/** Knapper som bare viser eller kopierer, og som virker også når feltene er skrivebeskyttet. */
const TU_LESEKNAPPER = '[role=tab], #r-del, #r-bli-redaktor, #r-til-mine, [id^=r-eksport-], [id^=r-kopier-], [id^=r-rapport-]';

/** Banneret i lesevisningen. Den som står i redaktørlisten, men ikke kan lagre, får vite at hinderet er tilgangen i claude.ai. */
function tuLesBanner(ws, aid) {
  if (aid && S.tuRedaktorUtenLagring === aid) {
    return h('p', { class: 'r-banner', role: 'note', id: 'r-banner-uten-lagring' }, ik('laas'), h('span', {},
      `Du ser «${ws.arbeidsomrade.navn}» med delingskoden. Du står i redaktørlisten, men lagringen i claude.ai lar deg ikke lagre her, så du kan bare lese og kopiere. `,
      'For å endre må eieren av nettstedet i claude.ai gi deg tilgang som kan lagre (minst «Contributor»; «Viewer» kan bare se).'));
  }
  return h('p', { class: 'r-banner', role: 'note' }, ik('laas'), h('span', {}, T.lesBanner(ws.arbeidsomrade.navn), h('a', { href: rlenke('logg-inn') }, T.lesBannerLenke), T.lesBannerSlutt));
}

/* ---------- inngangen: lagring må være tilgjengelig ---------- */
export async function vis(deler, ctx) {
  C = ctx;
  // Eksemplet virker uten lagring og uten innlogging (men ikke forbi nøkkelskjermen til et nytt arbeidsområde).
  if (deler[0] === TU.EKSEMPEL_ID && !S.tuVentende && !TU.ventende()) return visOriginal(deler, ctx);
  let ferdig = false;
  setTimeout(() => { if (!ferdig && gyldig()) sett(h('p', { class: 'henter', id: 'r-kobler' }, 'Kobler til lagringen i claude.ai …')); }, 200);
  const st = await TU.status(12000);
  ferdig = true;
  if (!gyldig()) return;
  if (st.venter || !st.db) return visIngenLagring(st.venter);
  S.tuStatus = st;
  S.tuId = st.id;
  S.tuNavn = st.id ? await tuMittNavn() : null;
  if (!S.tuVentende) {
    const v = TU.ventende();
    if (v && v.aid && v.kode) S.tuVentende = { arbeidsomrade: { id: v.aid, navn: v.navn || '' }, delingskode: v.kode };
  }
  // Nøkkelskjermen etter opprettelse kan ikke forlates før nøkkelen er tatt vare på.
  if (S.tuVentende) return visNokkel(S.tuVentende);
  // Står du i redaktørlisten, men kan ikke lagre i claude.ai, sier lesebanneret det (ikke «be eieren legge deg til»).
  if (deler[0] === 'delt') S.tuRedaktorUtenLagring = /^[0-9a-f]{20}$/.test(deler[1] || '') && kanLagre() === 'nei' && await TU.bareLes(deler[1]) === false ? deler[1] : null;
  if (!gyldig()) return;
  // Har du bare koden (ikke redaktør), eller kan du ikke lagre i testutgaven, vises lesevisningen.
  if (/^[0-9a-f]{20}$/.test(deler[0] || '') && (kanLagre() === 'nei' || await TU.bareLes(deler[0]) === true)) {
    const [aid, b, c, d] = deler;
    const rest = b === 'rolle' && c && c !== 'ny' ? ['rolle', c, ...(d === 'samlet' ? ['samlet'] : [])] : [];
    location.replace(rlenke('delt', aid, ...rest));
    return;
  }
  return visOriginal(deler, ctx);
}
function visIngenLagring(venter) {
  const k = document.getElementById('roller-konto');
  if (k) k.hidden = true;
  C.tittel(T.forsideTittel);
  sett(h('div', { class: 'r-smal-side' }, h('div', { class: 'r-kort r-smalt', id: 'r-ingen-lagring' },
    overlinje(T.forsideOverlinje),
    h('h1', { class: 'h1 h1-liten', tabindex: '-1' }, 'Lagring er ikke tilgjengelig her'),
    avsnitt('Egne roller lagrer krypterte data i lagringen til denne siden i claude.ai. Det krever at du er innlogget på claude.ai og har tilgang til nettstedet. Resten av Navigatøren – Utforsk og Datakart – virker som vanlig.', 'r-tekst'),
    venter ? avsnitt('Lagringen har ikke svart ennå. Prøv igjen om litt.', 'r-hjelp') : null,
    h('div', { class: 'r-knapperad' }, knapp('Prøv igjen', { klasse: 'primar', id: 'r-prov-igjen', onclick: () => C.vis() }), lenkeKnapp('Til Utforsk', '#/'))),
    eksKort('r-prov-eksempel-uten')));
}

/* ---------- toppfeltet ---------- */
function settKonto(modus, ws = null) {
  const k = document.getElementById('roller-konto');
  if (!k) return;
  k.hidden = false;
  if (ws && ws.eksempel) {
    k.replaceChildren(h('span', { class: 'r-konto-navn' }, ik('mappe'), h('span', {}, 'Eksempel – lagres ikke')),
      nokkel() ? lenkeKnapp(T.byttArbeidsomrade, rlenke('mine'), { klasse: 'sekundar liten', id: 'r-til-mine' })
        : lenkeKnapp(kanLagre() === 'nei' ? T.apneDeltLenke : 'Opprett eller åpne', rlenke('logg-inn'), { klasse: 'sekundar liten', id: 'r-til-logg-inn-eks' }));
    return;
  }
  const idKnapp = knapp('Slik blir du redaktør', { klasse: 'sekundar liten', id: 'r-bli-redaktor', onclick: visRedaktorHjelp });
  if (modus === 'les') {
    k.replaceChildren(h('span', { class: 'r-lesemerke' }, ik('oye'), T.lesetilgang), idKnapp);
    return;
  }
  if (modus === 'inne') {
    const rolle = ws && ws.meg ? (ws.meg.rolle === 'eier' ? T.eier : T.redaktor) : null;
    k.replaceChildren(h('span', { class: 'r-konto-navn' }, ik('person'), h('span', {}, S.tuId ? S.tuNavn || 'deg' : 'Ikke innlogget'), rolle ? h('span', { class: 'r-konto-rolle' }, ' · ' + rolle) : null),
      lenkeKnapp(T.byttArbeidsomrade, rlenke('mine'), { klasse: 'sekundar liten', id: 'r-til-mine' }));
    return;
  }
  k.replaceChildren(h('span', { class: 'r-konto-navn r-dempet' }, 'Ingen arbeidsområder åpnet'),
    lenkeKnapp(kanLagre() === 'nei' ? T.apneDeltLenke : 'Opprett eller åpne', rlenke('logg-inn'), { klasse: 'sekundar liten' }));
}
async function loggUt() {
  if (!await dialog({ tittel: 'Glemme arbeidsområdene på denne enheten?', tekst: ['Delingskodene slettes fra denne nettleseren. Arbeidsområdene slettes ikke; du kan åpne dem igjen med kodene.', 'Har du ikke tatt vare på en kode, kommer du ikke inn igjen.'], knapp: 'Glem', farlig: true })) return;
  await TU.glemAlle();
  fjernLs(LS.sist);
  S.ws = null;
  C.meld(T.utlogget);
  if (location.hash === '#/roller') C.vis(); else location.hash = '#/roller';
}
function glemLokalt() { /* testutgaven: ingen innloggingsnøkkel å glemme */ }
async function visInn() { location.replace('#/roller'); }
async function apneDeltDialog() {
  S.tuFokusKode = true;
  if (location.hash === rlenke('logg-inn')) C.vis(); else location.hash = rlenke('logg-inn');
}

/* ---------- RS01 i testutgaven: opprett eller åpne ---------- */
function visLoggInn(melding = '') {
  settKonto(nokkel() ? 'inne' : 'ute');
  const les = kanLagre() === 'nei';
  const sidetittel = les ? 'Prøv eksemplet eller åpne med delingskode' : 'Opprett eller åpne arbeidsområde';
  C.tittel(sidetittel);
  const kodeFeil = feilboks('r-kode-feil');
  const husk = h('input', { type: 'checkbox', id: 'r-husk' });
  const apne = h('form', { class: 'r-kort r-smalt', id: 'r-apne-kode-skjema', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const btn = apne.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const r = await TU.apneMedKode(apne.querySelector('#r-kode').value, husk.checked);
      visFeil(kodeFeil, null);
      C.meld(`Åpnet «${r.navn}».`);
      location.hash = r.rediger && kanLagre() !== 'nei' ? rlenke(r.aid) : rlenke('delt', r.aid);
    } catch (f) {
      btn.disabled = false;
      visFeil(kodeFeil, f, apne.querySelector('#r-kode'));
    }
  } },
  h('h2', { class: 'r-h2' }, 'Åpne med delingskode'),
  avsnitt('Lim inn delingskoden du har fått. Den begynner med NAV1-. Koden gir lesetilgang; står du i redaktørlisten, kan du også endre.', 'r-tekst'),
  h('div', { class: 'r-feltgruppe' }, h('label', { for: 'r-kode', class: 'r-etikett' }, 'Delingskode'),
    h('input', { id: 'r-kode', class: 'felt r-felt r-mono', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: 'NAV1-…' })),
  h('div', { class: 'r-avkryssrad' }, husk, h('label', { for: 'r-husk' }, 'Husk på denne enheten')),
  avsnitt('Uten avkrysning glemmes koden når du lukker eller laster siden på nytt. Kryss bare av på en enhet bare du bruker.', 'r-hjelp'),
  kodeFeil,
  h('button', { type: 'submit', class: 'knapp r-knapp primar', id: 'r-apne-kode' }, ik('laas'), h('span', {}, 'Åpne')));

  const nyFeil = feilboks('r-nytt-feil');
  const nytt = h('form', { class: 'r-kort r-smalt', id: 'r-nytt', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const navn = nytt.querySelector('#r-nytt-navn').value.trim();
    if (!navn) { visFeil(nyFeil, 'Arbeidsområdet må ha et navn.', nytt.querySelector('#r-nytt-navn')); return; }
    const btn = nytt.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const ws = await rapi('POST', 'arbeidsomrade', { navn });
      visNokkel(ws);
    } catch (f) { visFeil(nyFeil, f); btn.disabled = false; }
  } },
  h('h2', { class: 'r-h2' }, T.nyttTittel), avsnitt(T.nyttTekst, 'r-tekst'),
  felt({ id: 'r-nytt-navn', etikett: T.nyttNavn, plass: T.nyttNavnEksempel, hjelp: T.nyttNavnHjelp }), nyFeil,
  S.tuId ? null : avsnitt('Du må være innlogget på claude.ai for å opprette et arbeidsområde.', 'r-merknad'),
  h('button', { type: 'submit', class: 'knapp r-knapp primar', id: 'r-opprett', disabled: !S.tuId }, ik('pluss'), h('span', {}, T.opprettArbeidsomrade)));
  // Den som ikke kan lagre, får ikke skjemaet, bare en kort forklaring.
  const last = h('section', { class: 'r-kort r-smalt tu-last-kort', id: 'r-nytt-last', 'aria-labelledby': 'r-nytt-last-t' },
    h('h2', { class: 'r-h2', id: 'r-nytt-last-t' }, ik('laas'), h('span', {}, T.nyttTittel)),
    avsnitt(TU_LES_FORKLARING, 'r-tekst'),
    h('div', { class: 'r-knapperad' }, knapp('Slik blir du redaktør', { klasse: 'sekundar liten', id: 'r-nytt-last-hjelp', onclick: visRedaktorHjelp })));

  sett(h('div', { class: 'r-smal-side tu-start' },
    h('div', {},
      h('h1', { class: 'h1 h1-liten', tabindex: '-1' }, sidetittel),
      melding ? h('p', { class: 'r-merknad', role: 'status' }, melding) : null,
      leseVarsel(), eksKort('r-prov-eksempel'), apne, les ? last : nytt),
    h('aside', { class: 'r-kort r-forklaring', 'aria-labelledby': 'r-hvorfor' },
      h('h2', { class: 'r-seksjon-tittel', id: 'r-hvorfor' }, 'Slik virker det i testutgaven'),
      punkter([
        'Du bruker claude.ai-innloggingen din. Det er ingen e-post og ingen passord.',
        'Alt i et arbeidsområde krypteres i nettleseren før det lagres. Delingskoden er nøkkelen: den som har den, kan lese.',
        'Siden lar bare redaktører endre. Eieren legger til redaktører ved å søke opp navnet deres. Det er en regel i siden, ikke en tilgangskontroll på serveren: den som har koden og kan lagre på nettstedet, kan med tekniske grep endre uansett (se Om testutgaven).',
        'Mister alle koden, er dataene tapt – heller ikke vi kan hente dem fram igjen.',
      ], 'r-punkter r-liten'),
      knapp('Slik blir du redaktør', { id: 'r-vis-bli-redaktor', onclick: visRedaktorHjelp }))));
  if (S.tuFokusKode) { S.tuFokusKode = false; setTimeout(() => { const f = document.getElementById('r-kode'); if (f) f.focus(); }, 30); }
}

/** Vises én gang når et arbeidsområde er opprettet: krypteringsnøkkelen (= delingskoden) må tas vare på.
 *  Til brukeren har krysset av, kommer hen tilbake hit uansett hvor hen navigerer (også etter omlasting i fanen). */
function visNokkel(ws) {
  const aid = ws.arbeidsomrade.id;
  const kode = ws.delingskode;
  S.tuVentende = { arbeidsomrade: { id: aid, navn: ws.arbeidsomrade.navn }, delingskode: kode };
  TU.settVentende({ aid, kode, navn: ws.arbeidsomrade.navn });
  vaktNokkel();
  settKonto('ute');
  C.tittel('Ta vare på krypteringsnøkkelen');
  const tatt = h('input', { type: 'checkbox', id: 'r-tatt-vare' });
  const husk = h('input', { type: 'checkbox', id: 'r-husk-ny' });
  const videre = knapp('Gå til arbeidsområdet', { klasse: 'primar', id: 'r-fortsett', disabled: true, onclick: async () => {
    if (!tatt.checked) return;
    await TU.settHusk(aid, husk.checked);
    S.tuVentende = null;
    TU.settVentende(null);
    location.hash = rlenke(aid);
  } });
  tatt.addEventListener('change', () => { videre.disabled = !tatt.checked; });
  // Last ned nøkkelen som en tekstfil (brukeren bekrefter nedlastingen i claude.ai).
  const filnavn = `krypteringsnokkel-${String(ws.arbeidsomrade.navn).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/å/g, 'a').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'arbeidsomrade'}.txt`;
  const filtekst = `Navigatøren (testutgaven) – krypteringsnøkkel\r\n\r\nArbeidsområde: ${ws.arbeidsomrade.navn}\r\nKrypteringsnøkkel: ${kode}\r\n\r\nNøkkelen er også delingskoden: den som har den, kan lese arbeidsområdet.\r\nUten nøkkelen kan dataene ikke hentes fram igjen. Oppbevar filen trygt, og del den bare med dem som skal se rollene.\r\n`;
  const lastNed = knapp('Last ned nøkkelen som tekstfil', { klasse: 'sekundar', id: 'r-last-ned-nokkel', onclick: async () => {
    lastNed.disabled = true;
    const r = await tuLastNedTekst(filnavn, filtekst);
    lastNed.disabled = false;
    if (C) C.meld({ lagret: `Nøkkelen er lastet ned som ${filnavn}.`, reserve: `Prøvde å laste ned nøkkelen som ${filnavn}. Kommer det ingen fil, kopier nøkkelen i stedet.`, avslatt: 'Nedlastingen ble avbrutt.', opptatt: 'Vent litt, og prøv igjen.', feil: 'Kunne ikke laste ned filen. Kopier nøkkelen i stedet.' }[r] || '');
  } });
  sett(h('div', { class: 'r-smal-side' }, h('div', { class: 'r-kort r-smalt tu-nokkelkort', id: 'r-nokkelside' },
    overlinje(`Arbeidsområdet «${ws.arbeidsomrade.navn}» er opprettet`),
    h('h1', { class: 'h1 h1-liten', tabindex: '-1' }, 'Ta vare på krypteringsnøkkelen'),
    h('p', { class: 'r-tekst tu-nokkeltekst', id: 'r-nokkeltekst' }, 'Krypteringsnøkkelen er ', h('code', { class: 'tu-kode', id: 'r-nokkel' }, kode), '.'),
    h('p', { class: 'r-tekst', id: 'r-nokkelvarsel' }, h('strong', {}, 'Ta godt vare på denne. Uten nøkkelen kan dataene ikke hentes fram igjen – heller ikke av oss.')),
    h('div', { class: 'r-knapperad' }, knapp('Kopier nøkkelen', { klasse: 'sekundar', id: 'r-kopier-nokkel', onclick: () => kopierMedMelding(`Krypteringsnøkkelen er ${kode}.`, 'Nøkkelen er kopiert.') }),
      lastNed),
    avsnitt('Nøkkelen er også delingskoden: den som har den, kan lese arbeidsområdet. Del den bare med dem som skal se rollene, og helst ikke i samme melding som lenken til nettstedet. Du finner den igjen under «Del arbeidsområdet» så lenge arbeidsområdet er åpnet her.', 'r-hjelp'),
    h('div', { class: 'r-avkryssrad' }, tatt, h('label', { for: 'r-tatt-vare' }, 'Jeg har tatt vare på nøkkelen')),
    h('div', { class: 'r-avkryssrad' }, husk, h('label', { for: 'r-husk-ny' }, 'Husk på denne enheten')),
    avsnitt('Du kommer tilbake hit til du har krysset av for at du har tatt vare på nøkkelen.', 'r-mini'),
    h('div', { class: 'r-knapperad' }, videre))));
  const k = midt().querySelector('#r-kopier-nokkel');
  if (k) k.focus();
}
/** Sender tilbake til nøkkelskjermen hvis noen navigerer bort før nøkkelen er tatt vare på. */
function vaktNokkel() {
  if (vaktNokkel.paa) return;
  vaktNokkel.paa = true;
  window.addEventListener('hashchange', () => {
    if (!S.tuVentende || /^#\/roller(\/|$)/.test(location.hash)) return;
    location.replace(rlenke('logg-inn'));
    if (C) C.meld('Kryss av for at du har tatt vare på krypteringsnøkkelen før du går videre.');
  });
}

/* ---------- RS06 mine arbeidsområder ---------- */
function visMineInnhold(k) {
  settKonto('inne');
  C.tittel(T.mineTittel);
  const rolleNavn = { eier: T.eier, redaktor: T.redaktor, les: T.lesetilgang };
  sett(h('div', { class: 'r-smal-side r-mine' },
    h('div', {},
      overlinje(T.innloggetSom(S.tuId ? S.tuNavn || 'deg' : 'ikke innlogget på claude.ai')),
      h('h1', { class: 'h1', tabindex: '-1' }, T.mineTittel),
      avsnitt(k.arbeidsomrader.length ? T.mineIngress(k.arbeidsomrader.length) : T.mineIngen, 'ingress r-ingress'),
      leseVarsel(), kanLagre() === 'nei' ? eksKort('r-mine-eksempel') : null,
      h('ul', { class: 'r-wsliste' }, k.arbeidsomrader.map((w) => h('li', { class: 'r-kort r-wskort' },
        h('div', {}, h('h2', { class: 'r-h3' }, w.navn), h('span', { class: 'r-status' }, rolleNavn[w.rolle] || w.rolle),
          h('p', { class: 'r-liten r-dempet' }, [T.roller(w.roller), T.antallSkreddersydde(w.pakker), T.sistEndret(dato(w.endret, false))].join(' · '))),
        lenkeKnapp(T.apne, w.rolle === 'les' ? rlenke('delt', w.id) : rlenke(w.id), { klasse: 'primar' })))),
      h('div', { class: 'r-knapperad' }, kanLagre() === 'nei'
        ? lenkeKnapp('Åpne et annet med delingskode', rlenke('logg-inn'), { klasse: 'sekundar', ikon: 'laas', id: 'r-opprett-annet' })
        : lenkeKnapp('Opprett eller åpne et annet', rlenke('logg-inn'), { klasse: 'primar', ikon: 'pluss', id: 'r-opprett-annet' }),
        knapp(T.glemNettleser, { id: 'r-glem-alle', onclick: loggUt })),
      kanLagre() === 'nei' ? null : eksKort('r-mine-eksempel'))));
}

/* ---------- eksport: kopier i stedet for nedlasting ---------- */
function visEksport(navn, tekst, forklaring = 'Nedlasting er ikke mulig i testutgaven. Kopier teksten og lim den inn i en fil eller et program.') {
  const felt = h('textarea', { id: 'r-eksport-tekst', class: 'felt r-felt r-mono tu-eksport', rows: '12', readonly: true, spellcheck: 'false' });
  felt.value = tekst;
  const dlg = tuDialog(navn, avsnitt(forklaring, 'r-hjelp'),
    h('label', { for: 'r-eksport-tekst', class: 'skjult' }, navn), felt,
    h('div', { class: 'r-knapperad r-hoyrestilt' }, knapp('Kopier', { klasse: 'primar', id: 'r-eksport-kopier', onclick: () => kopierMedMelding(tekst) }), knapp(T.lukk, { onclick: () => dlg.close() })));
  dlg.querySelector('#r-eksport-kopier').focus();
}
async function lastNedBlob(blob, navn) {
  visEksport(navn, (await blob.text()).replace(/^\uFEFF/, ''));
}
async function eksporter(format, ws, rid, deling) {
  const aid = ws.arbeidsomrade.id;
  try {
    const apiFormat = { csv: 'csv', json: 'integrasjon', archimate: 'archimate' }[format];
    if (apiFormat) {
      const svar = await rapi('GET', `arbeidsomrade/${aid}/roller/${rid}/samlet`, undefined, { ekstra: { format: apiFormat }, deling, raa: true });
      const navn = (/filename="([^"]+)"/.exec(svar.headers.get('Content-Disposition') || '') || [])[1] || `samlet-tilgang.${format === 'archimate' ? 'xml' : format}`;
      const tekst = (await svar.text()).replace(/^\uFEFF/, '');
      visEksport(navn, tekst, {
        csv: 'CSV med semikolon som skilletegn. Kopier og lim inn i et regneark, eller lagre som en .csv-fil.',
        json: 'Integrasjonsformatet datanavigator.egen-rolle.v1. Kopier og lim inn der integrasjonen settes opp.',
        archimate: 'ArchiMate-modell i Open Group-utvekslingsformatet. Lagre teksten som en .xml-fil og importer den i Archi (Fil, Importer, Open Exchange XML-modell) eller et annet arkitekturverktøy.',
      }[format]);
      return;
    }
    const sam = await rapi('GET', `arbeidsomrade/${aid}/roller/${rid}/samlet`, undefined, { deling });
    const html = dokHtml(sam, ws);
    const ramme = h('iframe', { class: 'tu-forhandsvisning', title: T.dokTittel(sam.rolle.navn), sandbox: '' });
    ramme.srcdoc = html;
    const tekst = sam.tilganger.map((t) => [t.tjeneste.tittel, t.tjeneste.id, t.tjeneste.eier || '', t.handlinger.map(hl).join(', '),
      t.kilder.map((k) => (k.type === 'enkelttilgang' ? T.enkelttilgangNavn : k.navn)).join(', ')].join('\t')).join('\n');
    const dlg = tuDialog(T.dokTittel(sam.rolle.navn),
      avsnitt('Utskrift og nedlasting er ikke mulig i testutgaven. «Kopier tabellen» legger tabellen på utklippstavlen, så du kan lime den inn i Word eller e-post og lagre som PDF derfra.', 'r-hjelp'),
      ramme,
      h('div', { class: 'r-knapperad r-hoyrestilt' }, knapp('Kopier tabellen', { klasse: 'primar', id: 'r-kopier-tabell', onclick: async () => {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([tekst], { type: 'text/plain' }) })]);
          C.meld('Tabellen er kopiert. Lim den inn i Word eller e-post.');
        } catch { await kopierMedMelding(tekst, 'Tabellen er kopiert som tekst (med tabulatorer).'); }
      } }), knapp(T.lukk, { onclick: () => dlg.close() })));
  } catch (f) { C.meld(`${T.eksportFeil} ${f.message}`); }
}
function eksportKnapper(ws, rid, deling) {
  return h('div', { class: 'r-eksport', role: 'group', 'aria-labelledby': 'r-eksport-t' }, h('span', { class: 'r-overlinje', id: 'r-eksport-t' }, T.eksporter),
    ...[['tabell', 'Tabell'], ['csv', T.csv], ['json', T.json], ['archimate', T.archimate]].map(([f, t]) => knapp(t, { ikon: 'liste', klasse: 'sekundar liten', id: 'r-eksport-' + f,
      aria: `${T.eksporter} ${t}`, onclick: () => eksporter(f, ws, rid, deling) })));
}

/* ---------- RS16 innstillinger ---------- */
function visInnst(ws) {
  if (ws.eksempel) return visInnstEksempel(ws);
  const aid = ws.arbeidsomrade.id;
  const eier = ws.meg.rolle === 'eier';
  C.tittel(T.innstTittel);
  const navnFeil = feilboks('r-wsnavn-feil');
  const navnSkjema = h('form', { class: 'r-kort r-seksjon', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const navn = navnSkjema.querySelector('#r-wsnavn').value.trim();
    try { await rapi('PUT', 'arbeidsomrade/' + aid, { navn }); C.meld(T.navnLagret); C.vis(); } catch (f) { visFeil(navnFeil, f); }
  } }, h('h2', { class: 'r-h2' }, T.navnPaaWs), felt({ id: 'r-wsnavn', etikett: T.navn, verdi: ws.arbeidsomrade.navn, hjelp: T.wsNavnHjelp }), navnFeil,
  h('button', { type: 'submit', class: 'knapp r-knapp primar', id: 'r-lagre-wsnavn' }, h('span', {}, T.lagreNavnet)));
  const a2 = h('input', { type: 'checkbox', id: 'r-vis-a2', 'aria-describedby': 'r-vis-a2-hjelp', onchange: () => C.endreFilter('versjon', a2.checked ? 'begge' : '3') });
  a2.checked = C.tilstand.versjon !== '3';

  const sikFeil = feilboks('r-sikkerhet-feil');
  const husk = h('input', { type: 'checkbox', id: 'r-innst-husk', onchange: async () => { await TU.settHusk(aid, husk.checked); C.meld(husk.checked ? 'Koden huskes på denne enheten.' : 'Koden huskes ikke lenger på denne enheten.'); } });
  TU.huskes(aid).then((x) => { husk.checked = x; });
  const forny = async () => {
    if (!await dialog({ tittel: T.bForny, tekst: T.bFornyTekst, knapp: T.bFornyKnapp })) return;
    try {
      const s = await rapi('POST', `arbeidsomrade/${aid}/del/forny`, {});
      ws.delingslenke = s.delingslenke;
      C.meld(T.fornyet);
      visInnst(ws);
      visEksport('Ny delingskode', `Krypteringsnøkkelen er ${s.delingslenke}.`, 'Den gamle koden virker ikke lenger. Ta godt vare på den nye. Uten nøkkelen kan dataene ikke hentes fram igjen – heller ikke av oss.');
    } catch (f) { visFeil(sikFeil, f); }
  };
  const kopi = async () => {
    try { visEksport(`sikkerhetskopi-${filnavn(ws.arbeidsomrade.navn)}.json`, await TU.sikkerhetskopi(aid), 'Sikkerhetskopien inneholder det krypterte arbeidsområdet, endringsloggen og delingskoden. Lagre teksten et trygt sted; den som har den, kan lese arbeidsområdet.'); } catch (f) { visFeil(sikFeil, f); }
  };
  const gjenopprett = () => {
    const felt2 = h('textarea', { id: 'r-gjenopprett-tekst', class: 'felt r-felt r-mono tu-eksport', rows: '8', spellcheck: 'false' });
    const feil = feilboks('r-gjenopprett-feil');
    const dlg = tuDialog('Gjenopprett fra sikkerhetskopi',
      avsnitt('Lim inn hele sikkerhetskopien (JSON). Arbeidsområdet skrives tilbake slik det var da kopien ble laget. Du må være redaktør i kopien.', 'r-hjelp'),
      h('label', { for: 'r-gjenopprett-tekst', class: 'r-etikett' }, 'Sikkerhetskopi'), felt2, feil,
      h('div', { class: 'r-knapperad r-hoyrestilt' }, knapp('Gjenopprett', { klasse: 'primar', id: 'r-gjenopprett-ok', onclick: async () => {
        try { const r = await TU.gjenopprett(felt2.value); dlg.close(); C.meld(`«${r.navn}» er gjenopprettet.`); location.hash = rlenke(r.aid); if (r.aid === aid) C.vis(); } catch (f) { visFeil(feil, f); }
      } }), knapp(T.avbryt, { onclick: () => dlg.close() })));
    felt2.focus();
  };
  const andre = ws.medlemmer.filter((m) => !m.deg);
  const epFeil = feilboks('r-epost-feil');
  const overfor = async () => {
    if (!andre.length) { visFeil(epFeil, 'Det finnes ingen andre redaktører å overføre til. Legg til en redaktør under «Del arbeidsområdet» først.'); return; }
    if (document.getElementById('r-ny-eier')) return;
    const vel = h('div', { class: 'r-feltgruppe', id: 'r-overfor-boks' }, h('label', { for: 'r-ny-eier', class: 'r-etikett' }, T.overforTil),
      h('div', { class: 'r-knapperad' }, h('select', { id: 'r-ny-eier', class: 'felt r-felt r-velger' }, ...andre.map((m) => h('option', { value: m.id }, m.maskert))),
        knapp(T.overforEierskap, { klasse: 'primar liten', id: 'r-overfor-ok', onclick: async () => {
          const m = andre.find((x) => x.id === document.getElementById('r-ny-eier').value);
          if (!await dialog({ tittel: T.bOverfor, tekst: T.bOverforTekst(m.maskert), knapp: T.bOverforKnapp, farlig: false })) return;
          try { await rapi('POST', `arbeidsomrade/${aid}/eier`, { medlem: m.id }); C.meld(T.overfort); C.vis(); } catch (f) { visFeil(epFeil, f); }
        } })));
    epFeil.before(vel);
    vel.querySelector('select').focus();
  };
  const glemHer = async () => {
    if (!await dialog({ tittel: 'Glemme arbeidsområdet på denne enheten?', tekst: ['Delingskoden slettes fra denne nettleseren. Arbeidsområdet slettes ikke.', 'Har du ikke tatt vare på koden, kommer du ikke inn igjen.'], knapp: 'Glem' })) return;
    await TU.glem(aid);
    fjernLs(LS.sist);
    C.meld('Arbeidsområdet er glemt på denne enheten.');
    location.hash = '#/roller';
  };
  const forlat = async () => {
    if (!await dialog({ tittel: T.bFjernMeg, tekst: T.bFjernMegTekst, knapp: T.bFjernMegKnapp })) return;
    try { await rapi('DELETE', `arbeidsomrade/${aid}/redaktorer/${ws.meg.id}`, {}); C.meld(T.redaktorFjernet); location.hash = rlenke('delt', aid); } catch (f) { visFeil(epFeil, f); }
  };
  const slettWs = async () => {
    const navn = await dialog({ tittel: T.bSlettWs, tekst: T.bSlettWsTekst(ws.arbeidsomrade.navn, ws.roller.length, ws.pakker.length), knapp: T.bSlettWsKnapp,
      skriv: { etikett: T.bSlettWsSkriv, kreves: ws.arbeidsomrade.navn } });
    if (!navn) return;
    try { await rapi('DELETE', 'arbeidsomrade/' + aid, { bekreft: navn }); fjernLs(LS.sist); C.meld(T.wsSlettet); location.hash = '#/roller'; } catch (f) { visFeil(epFeil, f); }
  };
  sett(wsLinje(ws, 'innstillinger'),
    h('h1', { class: 'h1', tabindex: '-1' }, T.innstTittel), avsnitt(T.innstIngress, 'r-tekst'),
    h('div', { class: 'r-innst' },
      navnSkjema,
      h('section', { class: 'r-kort r-seksjon', 'aria-labelledby': 'r-visning-t' }, h('h2', { class: 'r-h2', id: 'r-visning-t' }, T.visning),
        h('div', { class: 'r-avkryssrad' }, a2, h('label', { for: 'r-vis-a2' }, T.visA2)), h('p', { class: 'r-hjelp', id: 'r-vis-a2-hjelp' }, T.visA2Hjelp)),
      h('section', { class: 'r-kort r-seksjon', id: 'r-sikkerhet', 'aria-labelledby': 'r-sikkerhet-t' }, h('h2', { class: 'r-h2', id: 'r-sikkerhet-t' }, 'Delingskode og sikkerhet'),
        avsnitt('Arbeidsområdet er kryptert i nettleseren med delingskoden som nøkkel. Den som har koden, kan lese. Mister alle koden, er dataene tapt – heller ikke vi kan hente dem fram igjen. Ta derfor vare på koden, og ta sikkerhetskopi.', 'r-tekst'),
        kodeFelt('r-innst-kode', ws.delingslenke, T.delingslenke),
        h('div', { class: 'r-knapperad' }, knapp(T.kopierLenke, { klasse: 'primar liten', id: 'r-innst-kopier', onclick: () => kopierMedMelding(ws.delingslenke) }),
          knapp(T.fornyLenke, { klasse: 'sekundar liten', id: 'r-innst-forny', onclick: forny })),
        h('div', { class: 'r-avkryssrad' }, husk, h('label', { for: 'r-innst-husk' }, 'Husk koden på denne enheten')),
        h('div', { class: 'r-knapperad' }, knapp('Kopier sikkerhetskopi', { klasse: 'sekundar liten', id: 'r-kopier-kopi', onclick: kopi }),
          knapp('Gjenopprett fra sikkerhetskopi', { klasse: 'sekundar liten', id: 'r-gjenopprett', onclick: gjenopprett })),
        sikFeil,
        avsnitt('Redigering: redaktørlisten ligger kryptert i arbeidsområdet, og siden lar bare redaktører endre. I testutgaven er dette en regel i siden, ikke en tilgangskontroll på serveren. Den som har delingskoden og kan lagre på nettstedet, kan med tekniske grep endre innholdet, også redaktørlisten. Den som ikke har koden, kan ikke lese innholdet, men kan overskrive eller slette det. Forny koden når noen ikke skal ha tilgang lenger, og ta sikkerhetskopi.', 'r-mini')),
      h('section', { class: 'r-kort r-seksjon', 'aria-labelledby': 'r-minepost-t' }, h('h2', { class: 'r-h2', id: 'r-minepost-t' }, 'Deg og denne enheten'),
        avsnitt(`Du er ${S.tuId ? S.tuNavn || 'deg' : 'ikke innlogget'} og er ${eier ? 'eier av arbeidsområdet' : 'redaktør'}.`, 'r-tekst'),
        h('div', { class: 'r-knapperad' }, eier ? knapp(T.overforEierskap, { id: 'r-overfor', onclick: overfor }) : knapp(T.fjernMeg, { id: 'r-forlat', onclick: forlat }),
          knapp(T.glemNettleser, { id: 'r-glem', onclick: glemHer })),
        epFeil, avsnitt('«Glem på denne enheten» sletter delingskoden fra denne nettleseren. Arbeidsområdet finnes fortsatt, og du kan åpne det igjen med koden.', 'r-mini')),
      h('section', { class: 'r-kort r-seksjon', 'aria-labelledby': 'r-lagringstid-t' }, h('h2', { class: 'r-h2', id: 'r-lagringstid-t' }, T.lagringstid),
        punkter(T.lagringstidPunkter, 'r-punkter r-liten'), h('p', { class: 'r-liten' }, 'Les mer under ', h('a', { href: '#/om' }, 'Om testutgaven'), '.')),
      eier ? h('section', { class: 'r-kort r-seksjon r-fareseksjon', 'aria-labelledby': 'r-slettws-t' }, h('h2', { class: 'r-h2', id: 'r-slettws-t' }, T.slettWs),
        avsnitt(T.slettWsTekst(ws.roller.length, ws.pakker.length), 'r-tekst'), knapp(T.slettWs, { klasse: 'fare', ikon: 'soppel', id: 'r-slett-ws', onclick: slettWs })) : null));
}

/** Innstillinger i eksemplet: navn og visning virker (i minnet); deling, sikkerhetskopi og sletting finnes ikke. */
function visInnstEksempel(ws) {
  C.tittel(T.innstTittel);
  const navnFeil = feilboks('r-wsnavn-feil');
  const navnSkjema = h('form', { class: 'r-kort r-seksjon', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const navn = navnSkjema.querySelector('#r-wsnavn').value.trim();
    try { await rapi('PUT', 'arbeidsomrade/' + ws.arbeidsomrade.id, { navn }); C.meld(T.navnLagret); C.vis(); } catch (f) { visFeil(navnFeil, f); }
  } }, h('h2', { class: 'r-h2' }, T.navnPaaWs), felt({ id: 'r-wsnavn', etikett: T.navn, verdi: ws.arbeidsomrade.navn, hjelp: 'I eksemplet endres navnet bare i denne fanen.' }), navnFeil,
  h('button', { type: 'submit', class: 'knapp r-knapp primar', id: 'r-lagre-wsnavn' }, h('span', {}, T.lagreNavnet)));
  const a2 = h('input', { type: 'checkbox', id: 'r-vis-a2', 'aria-describedby': 'r-vis-a2-hjelp', onchange: () => C.endreFilter('versjon', a2.checked ? 'begge' : '3') });
  a2.checked = C.tilstand.versjon !== '3';
  sett(wsLinje(ws, 'innstillinger'),
    h('h1', { class: 'h1', tabindex: '-1' }, T.innstTittel), avsnitt(TU_EKS_INNST, 'r-tekst'),
    h('div', { class: 'r-innst' },
      navnSkjema,
      h('section', { class: 'r-kort r-seksjon', 'aria-labelledby': 'r-visning-t' }, h('h2', { class: 'r-h2', id: 'r-visning-t' }, T.visning),
        h('div', { class: 'r-avkryssrad' }, a2, h('label', { for: 'r-vis-a2' }, T.visA2)), h('p', { class: 'r-hjelp', id: 'r-vis-a2-hjelp' }, T.visA2Hjelp)),
      h('section', { class: 'r-kort r-seksjon', id: 'r-eksempel-innst', 'aria-labelledby': 'r-eksempel-innst-t' }, h('h2', { class: 'r-h2', id: 'r-eksempel-innst-t' }, 'Om eksemplet'),
        avsnitt(TU_EKS_VARSEL, 'r-tekst'),
        punkter([
          'Eksemplet ligger bare i denne nettleserfanen. Ingenting sendes til lagringen i claude.ai, og du trenger verken innlogging eller delingskode.',
          'Endringene forsvinner når du laster siden på nytt, lukker fanen eller velger «Tilbakestill eksemplet».',
          'Deling med delingskode, redaktører, sikkerhetskopi, ny delingskode og sletting finnes bare i ekte arbeidsområder. Opprett et eget arbeidsområde for å prøve dem.',
        ], 'r-punkter r-liten'),
        h('div', { class: 'r-knapperad' }, knapp('Tilbakestill eksemplet', { klasse: 'sekundar liten', id: 'r-innst-tilbakestill-eksempel', onclick: tilbakestillEksempel }),
          lenkeKnapp(opprettEllerApne(), rlenke('logg-inn'), { klasse: 'sekundar liten' })))));
}

/* ---------- RS13 del arbeidsområdet ---------- */
function delDialog(ws) {
  if (ws.eksempel) {
    const dlg = tuDialog(T.delTittel,
      avsnitt('Eksemplet kan ikke deles. I et ekte arbeidsområde får du en delingskode som gir kolleger lesetilgang, og eieren kan legge til redaktører ved å søke opp navnet deres.', 'r-tekst'),
      avsnitt(TU_EKS_VARSEL, 'r-hjelp'),
      h('div', { class: 'r-knapperad r-hoyrestilt' }, lenkeKnapp(opprettEllerApne(), rlenke('logg-inn'), { klasse: 'sekundar', onclick: () => dlg.close() }),
        knapp(T.lukk, { klasse: 'primar', id: 'r-eks-del-lukk', onclick: () => dlg.close() })));
    dlg.id = 'r-deldialog';
    dlg.querySelector('#r-eks-del-lukk').focus();
    return;
  }
  const aid = ws.arbeidsomrade.id;
  const eier = ws.meg.rolle === 'eier';
  const dlg = h('dialog', { class: 'r-dialog r-deldialog', 'aria-labelledby': 'r-del-t', id: 'r-deldialog' });
  const tegn = () => {
    const kodeInn = h('input', { id: 'r-delingslenke', class: 'felt r-felt r-mono', type: 'text', readonly: true, value: ws.delingslenke, 'aria-describedby': 'r-del-hjelp' });
    const feil = feilboks('r-del-feil');
    // Redaktører velges ved å søke på navn (capability user, search()); bare id-en lagres, kryptert, og vises aldri.
    const treff = h('ul', { class: 'tu-treff', id: 'r-redaktor-treff', role: 'listbox', 'aria-label': 'Treff' });
    const leggTil = async (p) => {
      try {
        const svar = await rapi('POST', `arbeidsomrade/${aid}/redaktorer`, { bruker: p.id });
        ws.medlemmer.push(svar.medlem);
        C.meld(T.invitasjonSendt);
        tegn(); const f = dlg.querySelector('#r-ny-redaktor'); if (f) f.focus();
      } catch (f) { visFeil(feil, f); }
    };
    const sok = async (q) => {
      const l = (await tuSokPersoner(q)).filter((p) => !p.meg);
      treff.replaceChildren(...l.map((p) => h('li', {}, h('button', { type: 'button', class: 'knapp sekundar liten tu-treff-knapp', role: 'option', onclick: () => leggTil(p) },
        p.navn + (p.gjest ? ' (gjest)' : '')))));
      if (!l.length && q.trim()) treff.append(h('li', { class: 'r-mini' }, 'Ingen treff. Personen må være i organisasjonen din eller invitert til nettstedet, og ha en identitet i claude.ai.'));
    };
    const ny = h('div', { class: 'r-inviter' },
      felt({ id: 'r-ny-redaktor', etikett: T.leggTilRedaktor, plass: 'Navn', hjelp: T.inviterHjelp, maks: 100, oninput: (e) => sok(e.target.value) }), treff);
    ny.querySelector('#r-ny-redaktor').addEventListener('focus', (e) => sok(e.target.value));
    const medlem = (m) => {
      const status = m.rolle === 'eier' ? 'eier' : 'redaktor';
      const fjern = async (tittel, tekst, kn, melding) => {
        if (!await dialog({ tittel, tekst, knapp: kn })) return;
        try {
          await rapi('DELETE', `arbeidsomrade/${aid}/redaktorer/${m.id}`, {});
          if (m.deg) { C.meld(melding); dlg.close(); location.hash = rlenke('delt', aid); return; }
          ws.medlemmer = ws.medlemmer.filter((x) => x.id !== m.id); C.meld(melding); tegn();
        } catch (f) { visFeil(feil, f); }
      };
      const knapper = [];
      if (eier && !m.deg && m.rolle !== 'eier') knapper.push(knapp(T.fjern, { klasse: 'sekundar liten', aria: `${T.fjern} ${m.maskert}`, onclick: () => fjern(T.bFjernRed, T.bFjernRedTekst(m.maskert), T.bFjernRedKnapp, T.redaktorFjernet) }));
      if (m.deg && m.rolle !== 'eier') knapper.push(knapp(T.fjernMeg, { klasse: 'sekundar liten', onclick: () => fjern(T.bFjernMeg, T.bFjernMegTekst, T.bFjernMegKnapp, T.redaktorFjernet) }));
      return h('li', { class: 'r-medlem', 'data-status': status }, h('div', {}, h('strong', {}, m.deg ? `${T.deg} (${m.maskert})` : m.maskert), h('span', { class: 'r-mini' }, T.godtok(dato(m.godtatt, false)))),
        h('span', { class: 'r-status r-status-' + status }, T.status[status]), h('div', { class: 'r-knapperad' }, ...knapper));
    };
    dlg.replaceChildren(
      h('div', { class: 'r-dialog-hode' }, h('h2', { class: 'r-h2', id: 'r-del-t' }, T.delTittel),
        h('button', { type: 'button', class: 'r-ikonknapp', 'aria-label': T.lukk, html: ikon.kryss, onclick: () => dlg.close() })),
      h('section', { class: 'r-del-seksjon' }, h('div', { class: 'r-kort-tittel' }, h('span', { class: 'r-lesemerke' }, ik('oye'), T.delLesetilgang), h('h3', { class: 'r-h3' }, T.delingslenke)),
        avsnitt(T.delTekst, 'r-tekst'),
        h('label', { for: 'r-delingslenke', class: 'r-etikett' }, T.delingslenke),
        h('div', { class: 'r-knapperad r-lenkerad' }, kodeInn,
          knapp(T.kopierLenke, { klasse: 'primar liten', ikon: 'lenke', id: 'r-kopier-lenke', onclick: () => kopierMedMelding(kodeInn.value) }),
          knapp(T.fornyLenke, { klasse: 'sekundar liten', id: 'r-forny-lenke', onclick: async () => {
            if (!await dialog({ tittel: T.bForny, tekst: T.bFornyTekst, knapp: T.bFornyKnapp })) return;
            try { const s = await rapi('POST', `arbeidsomrade/${aid}/del/forny`, {}); ws.delingslenke = s.delingslenke; ws.delingFornyet = s.delingFornyet; C.meld(T.fornyet); tegn(); dlg.querySelector('#r-forny-lenke').focus(); } catch (f) { visFeil(feil, f); }
          } })),
        h('p', { class: 'r-mini', id: 'r-del-hjelp' }, T.fornyHjelp), avsnitt('Mottakeren åpner Egne roller, velger «Opprett eller åpne» og limer inn koden. Koden står aldri i adressen.', 'r-mini'),
        avsnitt(T.delIkkeEpost, 'r-mini'), avsnitt(T.sistFornyet(dato(ws.delingFornyet, false)), 'r-mini')),
      h('section', { class: 'r-del-seksjon' }, h('h3', { class: 'r-h3' }, T.redaktorer(ws.medlemmer.length)), avsnitt(T.redaktorerTekst, 'r-liten'),
        h('ul', { class: 'r-medlemmer', id: 'r-medlemmer' }, ws.medlemmer.map(medlem)), feil,
        eier ? ny : avsnitt(T.bareEierInviterer, 'r-mini'), avsnitt(T.minstEn, 'r-mini')));
  };
  tegn();
  document.body.append(dlg);
  dlg.addEventListener('close', () => { dlg.remove(); const b = document.getElementById('r-del'); if (b) b.focus(); });
  dlg.showModal();
  dlg.querySelector('#r-kopier-lenke').focus();
}
