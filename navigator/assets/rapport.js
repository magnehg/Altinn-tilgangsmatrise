/* tilganger.no – rapporter for utskrift og nedlasting.
 *
 * Én felles rapportmodell for alle visninger (tilgangspakke, tjeneste/enkelttilgang, tjenesteeier, rolle, egne
 * roller, skreddersydde pakker, hele arbeidsområdet og Datakart: nettverkskartet, klyngeoversikten og «Hvem eier hva»), og skrivere for alle formatene, generert i nettleseren
 * uten server og uten eksterne biblioteker:
 *   PDF (egen liten PDF-skriver, standardfonten Helvetica med WinAnsi så æøå virker), Word (.docx), ODT, ODS (zip uten
 *   komprimering med minimale gyldige XML-dokumenter), HTML, Markdown og CSV (UTF-8 med BOM), og for kart og grafer
 *   PNG og SVG. I tillegg en utskriftsvisning med egen utskrifts-CSS («Skriv ut / lagre som PDF»).
 *
 * Modellen:
 *   { type, id, typeNavn, tittel, ingress, felt: [[navn, verdi]], seksjoner: [{ tittel, niva, tekst, kolonner, rader,
 *     tom, merknad }], hentet: 'Data hentet …', laget: ISO-tid }
 * Alle verdier er ren tekst. Skriverne escaper selv for sitt format.
 *
 * Testutgaven (claude.ai) bytter nedlastingen (TESTUTGAVE_NEDLASTER) med lastNedFil fra tilkobling.js; se
 * testutgave/patcher.py. */

import { orgnr } from './adresse.js';

const TESTUTGAVE_NEDLASTER = null;
/** Merknad under nedlastingsknappene (testutgaven setter en, se testutgave/patcher.py). */
const NEDLASTING_MERKNAD = null;

/** Bunnteksten: navnet er en lenke i PDF, Word, ODT, HTML og Markdown. CSV, ODS og SVG har ren tekst. */
const BUNN = { foran: 'tilganger.no er et privat initiativ fra ', navn: 'Magne Haagen Grøtting', url: 'https://magnehg.no',
  etter: '. Tjenesten har ingen tilknytning til Altinn eller Digitaliseringsdirektoratet.' };
export const BUNNTEKST = BUNN.foran + BUNN.navn + BUNN.etter;
/** Gjør navnet i en ferdig escapet bunntekst om til en lenke (som åpnes i nytt vindu). */
export const bunntekstLenke = (html) => html.replace(BUNN.navn, `<a href="${BUNN.url}" target="_blank" rel="noopener" aria-label="${BUNN.navn} (åpnes i nytt vindu)">${BUNN.navn}</a>`);
export const FORMATER = [
  { id: 'pdf', navn: 'PDF', ext: 'pdf', mime: 'application/pdf', tittel: 'Ferdig PDF-fil' },
  { id: 'docx', navn: 'Word', ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', tittel: 'Word-dokument (.docx)' },
  { id: 'odt', navn: 'ODT', ext: 'odt', mime: 'application/vnd.oasis.opendocument.text', tittel: 'OpenDocument-tekst (.odt), for LibreOffice og andre' },
  { id: 'html', navn: 'HTML', ext: 'html', mime: 'text/html;charset=utf-8', tittel: 'Nettside (.html) som kan åpnes i alle nettlesere' },
  { id: 'md', navn: 'Markdown', ext: 'md', mime: 'text/markdown;charset=utf-8', tittel: 'Markdown (.md), ren tekst med tabeller' },
  { id: 'csv', navn: 'CSV', ext: 'csv', mime: 'text/csv;charset=utf-8', tittel: 'CSV med semikolon, for regneark' },
  { id: 'ods', navn: 'ODS', ext: 'ods', mime: 'application/vnd.oasis.opendocument.spreadsheet', tittel: 'OpenDocument-regneark (.ods), ett ark per tabell' },
];
export const BILDEFORMATER = [
  { id: 'png', navn: 'PNG', ext: 'png', mime: 'image/png', tittel: 'Bilde (.png)' },
  { id: 'svg', navn: 'SVG', ext: 'svg', mime: 'image/svg+xml', tittel: 'Vektorbilde (.svg)' },
];

/* ---------- felles hjelpere ---------- */
const MANEDER = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'];
const tekst = (v) => (v === null || v === undefined ? '' : String(v));
const escHtml = (v) => tekst(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// XML 1.0 tåler ikke kontrolltegn (unntatt tab og linjeskift).
const escXml = (v) => escHtml(tekst(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ''));
const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
const jaNei = (x) => (x ? 'Ja' : 'Nei');

/** «Data hentet 22.12.2026 klokken 14.05» (norsk tid), eller «Data hentet 22.12.2026» når klokkeslettet mangler. */
export function hentetTekst(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(T.*)?$/.exec(tekst(v));
  if (!m) return 'Data fra Altinns åpne API-er';
  if (!m[4]) return `Data hentet ${m[3]}.${m[2]}.${m[1]}`;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return `Data hentet ${m[3]}.${m[2]}.${m[1]}`;
  return 'Data hentet ' + osloTid(d);
}
function osloTid(d) {
  const del = Object.fromEntries(new Intl.DateTimeFormat('nb-NO', { timeZone: 'Europe/Oslo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${del.day}.${del.month}.${del.year} klokken ${del.hour}.${del.minute}`;
}
const lagetTekst = (m) => 'Rapporten er laget ' + osloTid(new Date(m.laget || Date.now()));
function norskDato(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(tekst(iso));
  return m ? `${Number(m[3])}${globalThis.document?.documentElement.lang === 'en' ? '' : '.'} ${MANEDER[Number(m[2]) - 1]} ${m[1]}` : tekst(iso);
}

/** Filnavn som navigatoren-<type>-<id>.<ext>, bare små bokstaver, tall og bindestrek. */
export function slug(v, maks = 80) {
  const s = tekst(v).toLowerCase().replace(/æ/g, 'ae').replace(/[øö]/g, 'o').replace(/[åä]/g, 'a')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s.slice(0, maks).replace(/-+$/, '') || 'rapport';
}
export const filnavnFor = (m, ext) => `navigatoren-${slug(m.type, 30)}-${slug(m.id)}.${ext}`;

/** Den fullstendige topplinjen: «Tilgangspakke: A-ordningen». */
const overlinje = (m) => `${m.typeNavn}: ${m.tittel}`;

/* ---------- kilder ---------- */
const KILDETITLER = [
  [/accesspackages\/export/, 'Tilgangspakker og fullmaktsområder', ['omrade', 'pakke', 'rolle', 'egen-rolle', 'skreddersydd', 'arbeidsomrade', 'kart']],
  [/accesspackages\/package\//, 'Tjenester per tilgangspakke', ['omrade', 'pakke', 'tjeneste', 'egen-rolle', 'skreddersydd', 'arbeidsomrade', 'kart']],
  [/roles\/\{id\}\/packages/, 'Tilgangspakker per rolle', ['pakke', 'rolle', 'egen-rolle', 'arbeidsomrade', 'kart']],
  [/meta\/info\/roles$/, 'Roller', ['rolle', 'pakke', 'egen-rolle', 'arbeidsomrade', 'kart']],
  [/resourcelist/, 'Tjenesteregisterets ressursliste', ['tjeneste', 'eier', 'pakke', 'rolle', 'egen-rolle', 'skreddersydd', 'arbeidsomrade', 'kart']],
  [/\/policy(\/rules)?$/, 'Policy-regler per tjeneste', ['tjeneste', 'pakke', 'rolle', 'egen-rolle', 'skreddersydd', 'arbeidsomrade', 'kart']],
];
/** Seksjonen «Kilder»: Altinns åpne API-er som opplysningene i rapporten bygger på. */
export function kildeSeksjon(type, urler, hentet) {
  const rader = [];
  for (const url of urler || []) {
    const k = KILDETITLER.find(([re]) => re.test(url));
    if (k && !k[2].includes(type)) continue;
    rader.push([k ? k[1] : 'Altinn', url]);
  }
  return { tittel: 'Kilder', tekst: `Alt hentes fra Altinns åpne API-er og vises slik det står i kildene. ${hentet}.`, kolonner: ['Kilde', 'Adresse'], rader, tom: 'Ingen kilder oppgitt.' };
}

/* ---------- modeller for hver visning ---------- */
/* x (kontekst fra app.js): { hl(navn) → norsk handlingsnavn, omradeNavn(id), hentet: tekst,
 *   utvalg: «Alle» o.l., kilder: [url] } */
const hlListe = (x, liste) => (liste && liste.length ? [...liste].sort((a, b) => (({ read: 0, write: 1 })[a] ?? 9) - (({ read: 0, write: 1 })[b] ?? 9)).map((h) => x.hl(h)).join(', ') : 'Uten regel');
const grunn = (type, x, rest) => ({ type, laget: new Date().toISOString(), hentet: x.hentet, ...rest });
/* «Roller» etter gruppen fra API-et (som rolleEtikett i app.js). Tekniske koblinger, interne koder og koder ingen kan ha
 * (skjult) er ikke noe man tildeles eller har: de står ikke blant rollene, men i en egen seksjon om rollekoder i reglene. */
const ROLLEGRUPPE = {
  er: 'Rolle i Enhetsregisteret', folkeregisteret: 'Rolle fra Folkeregisteret', konkursbo: 'Rolle for konkursbo (tildeles av bostyrer)',
  vergemal: 'Vergemålsområde', brukertype: 'Brukertype i Altinn', dodsbo: 'Rolle i Digitalt dødsbo (domstolene)',
  'er-relasjon': 'Registrering i Enhetsregisteret (gir ingen tilganger)', teknisk: 'Teknisk kobling i Altinn (tildeles ikke)',
  'intern-kode': 'Intern kode i tjenestens regler', ukjent: 'Ukjent rollekode i tjenestens regler', pakkekode: 'Tilgangspakke oppgitt som rollekode',
};
const rolleType = (r) => ROLLEGRUPPE[r.gruppe] || 'Rolle';
const rolleKilde = (r) => r.visningskilde || r.kilde || '';
/** «Den som er oppført som daglig leder i Enhetsregisteret» o.l. (som denSom i app.js), eller '' for det som ikke er noe man har. */
const denSom = (r) => ({
  er: `Den som er oppført som ${r.navn ? r.navn.charAt(0).toLocaleLowerCase('nb') + r.navn.slice(1) : 'rollen'} i Enhetsregisteret`,
  folkeregisteret: 'Den som er registrert i Folkeregisteret (privatperson)', konkursbo: 'Den som har fått rollen Konkursbo administrator av bostyreren',
  vergemal: `Den som er oppnevnt som verge for vergemålsområdet «${r.navn}»`, dodsbo: `Den som har ${r.navn} i Digitalt dødsbo`,
  brukertype: 'Den som er selvregistrert bruker i Altinn',
})[r.gruppe] || '';
/** «Kan deles ut av den som har tilgangspakken Hovedadministrator» (som hovedadminTekst i app.js). */
const hovedadminFelt = (pk, d) => (!(pk.delegerbarAvHovedadministrator ?? d.delegerbarAvHovedadministrator) ? 'Nei'
  : pk.kanTildeles === false ? 'Bare tjenestene, som enkelttilganger (selve tilgangspakken kan ikke tildeles)'
    : pk.kanDelegeres === false ? 'Ja (Altinn merker den som ikke delegerbar, så den kan ikke gis videre av andre)' : 'Ja');
/** Tomteksten i «Følger automatisk av roller» (som pakkeTomTekst i app.js). */
function pakkeTom(pk, d) {
  if (d.vergemalsomrade) return `Tilgangspakken gis til den som er oppnevnt som verge for vergemålsområdet «${d.vergemalsomrade.navn}». Den kan ikke deles ut.`;
  const hadm = pk.delegerbarAvHovedadministrator ?? d.delegerbarAvHovedadministrator;
  const ingen = 'Tilgangspakken følger ikke automatisk av noen oppføring i Enhetsregisteret eller Folkeregisteret';
  const mangler = ' Dataene kan være ufullstendige her (se Kjente mangler på Om-siden på tilganger.no).';
  if (pk.kanTildeles === false) return ingen + ', og den kan ikke tildeles.' + (hadm ? ' Den som har tilgangspakken Hovedadministrator, kan gi tjenestene i den som enkelttilganger.' : mangler);
  if (hadm) return ingen + '. Den må deles ut, for eksempel av den som har tilgangspakken Hovedadministrator.';
  return ingen + ', og den står ikke blant tilgangspakkene den som har Hovedadministrator, kan gi videre.' + mangler;
}
const kodeMerknad = (r) => (!r.troligFeil ? '' : r.tilsvarendePakke ? `Trolig feil i tjenestens regel: id-en til tilgangspakken «${r.tilsvarendePakke}» er brukt som rollekode` : 'Trolig feil i tjenestens regel: koden finnes ikke i Altinn');

export function modellPakke(d, x) {
  const pk = d.pakke;
  return grunn('pakke', x, {
    id: pk.id, typeNavn: 'Tilgangspakke', tittel: pk.navn, ingress: pk.beskrivelse || 'Ingen beskrivelse i kilden.',
    felt: [
      ['Fullmaktsområde', d.omrade.navn], ['Gjelder for', d.omrade.gruppetype === 'Person' ? 'Privatperson' : 'Virksomhet'],
      ['Tjenester', fmt(d.antall.tjenester)], ['Tilganger', fmt(d.antall.tilganger)], ...(d.vergemalsomrade ? [] : [['Følger automatisk av roller', fmt(d.antall.roller)]]),
      ...(d.vergemalsomrade ? [['Vergemålsområde', `${d.vergemalsomrade.navn} (${d.vergemalsomrade.visningskilde || 'Vergemålsregisteret'})`]] : []),
      ['Kan delegeres', jaNei(pk.kanDelegeres)], ['Kan tildeles', jaNei(pk.kanTildeles)],
      ['Kan deles ut av den som har tilgangspakken Hovedadministrator', hovedadminFelt(pk, d)],
      ...((d.perKonkursbo || []).map((r) => [`Følger også av ${r.navn}`, 'For hvert konkursbo, til den som har fått rollen av bostyreren'])),
      ['URN', pk.urn], ['Utvalg', x.utvalg],
    ],
    seksjoner: [
      { tittel: 'Tjenester og handlinger', tekst: 'Tjenestene pakken gir tilgang til, og handlingene (les, skriv, signer …) tilgangen gir i hver tjeneste.',
        kolonner: ['Tjeneste', 'Tjeneste-id', 'Tjenesteeier', 'Handlinger', 'Enkelttilgang'],
        rader: d.tilganger.map((t) => [t.tjeneste.tittel, t.tjeneste.id, t.tjeneste.eier || 'Ukjent eier', hlListe(x, t.handlinger), t.tjeneste.enkeltvis ? 'Ja' : '']),
        tom: 'Ingen tjenester med innstillingene som er valgt.' },
      { tittel: 'Følger automatisk av roller', tekst: 'Den som er oppført med en av disse rollene, for eksempel i Enhetsregisteret, får tilgangspakken automatisk i Altinn.', kolonner: ['Rolle', 'Register'],
        rader: d.roller.map((r) => [r.navn, rolleKilde(r)]),
        tom: pakkeTom(pk, d) },
      ...(d.kanGiVidere && d.kanGiVidere.length ? [{ tittel: 'Kan gi videre', tekst: 'Den som har denne tilgangspakken, kan gi videre disse tilgangspakkene.',
        kolonner: ['Tilgangspakke', 'Fullmaktsområde', 'Merknad'], rader: d.kanGiVidere.map((p) => [p.navn, x.omradeNavn(p.omrade), p.kanTildeles === false ? 'Bare tjenestene, som enkelttilganger' : '']) }] : []),
      kildeSeksjon('pakke', x.kilder, x.hentet),
    ],
  });
}

/** To tilgangspakker mot hverandre (a og b fra /api/pakke, r fra sammenlignPakker i app.js). */
export function modellSammenligning(a, b, r, x) {
  const navn = [a.pakke.navn, b.pakke.navn];
  const om = (d) => `${d.pakke.navn} (${d.omrade.navn}, ${d.omrade.gruppetype === 'Person' ? 'privatperson' : 'virksomhet'}, ${fmt(d.tilganger.length)} tjenester)`;
  const tj = (t) => [t.tjeneste.tittel, t.tjeneste.id, t.tjeneste.eier || 'Ukjent eier'];
  const liste = (tittel, rader) => ({ tittel, kolonner: ['Tjeneste', 'Tjeneste-id', 'Tjenesteeier', 'Handlinger'], rader: rader.map((t) => [...tj(t), hlListe(x, t.handlinger)]), tom: 'Ingen tjenester.' });
  const hl = (l) => (l.length ? hlListe(x, l) : '');
  return grunn('sammenligning', x, {
    id: `${a.pakke.id}-${b.pakke.id}`, typeNavn: 'Sammenligning', tittel: navn.join(' og '), ingress: 'Tjenestene og handlingene som skiller de to tilgangspakkene.',
    felt: [['Pakke A', om(a)], ['Pakke B', om(b)],
      ['I begge, med ulike handlinger', fmt(r.ulik.length)], ['Bare i A', fmt(r.a.length)], ['Bare i B', fmt(r.b.length)], ['Like i begge', fmt(r.lik.length)]],
    seksjoner: [
      { tittel: 'I begge, men med ulike handlinger', kolonner: ['Tjeneste', 'Tjeneste-id', 'Tjenesteeier', 'Begge', 'Bare A', 'Bare B'],
        rader: r.ulik.map((t) => [...tj(t), hl(t.felles), hl(t.bareA), hl(t.bareB)]), tom: 'Ingen tjenester.' },
      liste(`Bare i A: ${navn[0]}`, r.a), liste(`Bare i B: ${navn[1]}`, r.b), liste('Like i begge', r.lik),
      kildeSeksjon('pakke', x.kilder, x.hentet),
    ],
  });
}

/** Fullmaktsområde (o fra /api/omrader, med innstillingene): pakkene i området med antall tjenester og tilganger. */
export function modellOmrade(o, x) {
  const pakker = o.pakker || [];
  const nTj = pakker.reduce((n, p) => n + (p.antallTjenester || 0), 0);
  return grunn('omrade', x, {
    id: o.id, typeNavn: 'Fullmaktsområde', tittel: o.navn, ingress: o.beskrivelse || 'Ingen beskrivelse i kilden.',
    felt: [
      ['Gjelder for', o.gruppetype === 'Person' ? 'Privatperson' : 'Virksomhet'], ['Gruppe', o.gruppe || ''],
      ['Tilgangspakker', fmt(pakker.length)], ['Tjenester i pakkene (med gjentak)', fmt(nTj)], ['Utvalg', x.utvalg],
    ].filter(([, v]) => v),
    seksjoner: [
      { tittel: 'Tilgangspakker', tekst: 'Tilgangspakkene i fullmaktsområdet, med antall tjenester og tilganger (tjeneste og handling) hver pakke gir.',
        kolonner: ['Tilgangspakke', 'Pakke-id', 'Tjenester', 'Tilganger'],
        rader: pakker.map((p) => [p.navn, p.id, fmt(p.antallTjenester || 0), fmt(p.antallTilganger || 0)]),
        tom: 'Ingen pakker med innstillingene som er valgt.' },
      kildeSeksjon('omrade', x.kilder, x.hentet),
    ],
  });
}

/** Tekst for ett felt i tjenestedetaljene (samme felttyper som feltVerdi i app.js). */
export function feltTekst(f) {
  const v = f.verdi;
  switch (f.type) {
    case 'eier': return [v.navn || v.id || 'Ukjent', v.orgnr ? 'org.nr. ' + orgnr(v.orgnr) : '', v.kode ? 'kode ' + v.kode : ''].filter(Boolean).join(', ');
    case 'kode': return f.tekst || (v && (v.tekst || v.kode)) || '';
    case 'kodeliste': return (v || []).map((k) => k.tekst || k.kode).join(', ');
    case 'ja-nei': return f.tekst || jaNei(v);
    case 'chips': return (v || []).map(String).join(', ');
    case 'dato': return f.tekst || norskDato(v);
    case 'tabell': return (v && v.rader ? v.rader : []).map((r) => r.map((c, i) => (c === '' || c === null || c === undefined ? '' : (v.kolonner[i] ? v.kolonner[i] + ': ' : '') + c)).filter(Boolean).join(', ')).join('; ');
    default: return v !== null && typeof v === 'object' ? JSON.stringify(v) : (f.tekst ?? tekst(v));
  }
}

export function modellTjeneste(d, x) {
  const t = d.tjeneste;
  const detaljer = (d.detaljer || []).filter((f) => !['title', 'description', 'regler'].includes(f.felt));
  const regler = (d.detaljer || []).find((f) => f.felt === 'regler');
  const roller = d.gisAv.roller.filter((r) => !r.skjult);
  const koder = d.gisAv.roller.filter((r) => r.skjult);
  const handlinger = new Set([...d.gisAv.pakker, ...roller].flatMap((p) => p.handlinger || []));
  const s = [
    { tittel: 'Gis av tilgangspakker', kolonner: ['Tilgangspakke', 'Fullmaktsområde', 'Handlinger'],
      rader: d.gisAv.pakker.map((p) => [p.navn, x.omradeNavn(p.omrade), hlListe(x, p.handlinger)]),
      tom: 'Ingen tilgangspakker gir denne tjenesten med innstillingene som er valgt.' },
    { tittel: 'Roller med direkte tilgang', kolonner: ['Rolle', 'Register', 'Handlinger'],
      rader: roller.map((r) => [r.navn, rolleKilde(r), hlListe(x, r.handlinger)]), tom: 'Tilgangen følger ikke direkte av noen rolle.' },
  ];
  if (koder.length) {
    s.push({ tittel: 'Andre rollekoder i reglene', tekst: 'Koder i tjenestens regler som ikke er noe man tildeles eller har: tekniske koblinger i Altinn, interne koder og koder som ikke finnes i Altinn.',
      kolonner: ['Kode', 'Hva det er', 'Merknad', 'Handlinger'], rader: koder.map((r) => [r.id, rolleType(r), kodeMerknad(r), hlListe(x, r.handlinger)]) });
  }
  if (t.enkeltvis) {
    s.push({ tittel: 'Enkelttilgang', tekst: 'Tjenesten kan delegeres enkeltvis, uten en tilgangspakke. Handlingene en enkelttilgang kan gi:',
      kolonner: ['Handling', 'Nøkkel'], rader: (d.enkeltHandlinger || []).map((h) => [x.hl(h), h]), tom: 'Ingen handlinger er oppgitt i reglene.' });
  }
  s.push({ tittel: 'Detaljer fra tjenesteregisteret', tekst: d.detaljkilde === 'pakke-API' ? 'Tjenesten finnes ikke i tjenesteregisterets ressursliste. Feltene kommer fra pakke-API-et.' : '',
    kolonner: ['Felt', 'Verdi'], rader: detaljer.map((f) => [f.etikett, feltTekst(f)]), tom: 'Ingen detaljer i kildene for denne tjenesten.' });
  if (regler && regler.verdi && regler.verdi.rader && regler.verdi.rader.length) {
    s.push({ tittel: regler.etikett || 'Andre subjekter i reglene', tekst: 'Subjekter i policy-reglene som verken er tilgangspakker eller rollekoder, for eksempel organisasjon, partstype eller tilgangsliste.', kolonner: regler.verdi.kolonner, rader: regler.verdi.rader.map((r) => r.map(tekst)) });
  }
  s.push(kildeSeksjon('tjeneste', x.kilder, x.hentet));
  const felt = [['Tjeneste-id', t.id], ['Tjenesteeier', d.eier ? d.eier.navn : (t.eier || 'Ukjent')],
    ['Kan delegeres enkeltvis (enkelttilgang)', t.enkeltvis ? 'Ja' : 'Nei'], ['Tilgangspakker', fmt(d.gisAv.pakker.length)],
    ['Roller med direkte tilgang', fmt(roller.length)], ['Ulike handlinger', fmt(handlinger.size)]];
  if (t.lenke) felt.push(['Nettside', t.lenke]);
  felt.push(['Utvalg', x.utvalg]);
  return grunn('tjeneste', x, { id: t.id, typeNavn: t.enkeltvis ? 'Tjeneste (enkelttilgang)' : 'Tjeneste', tittel: t.tittel, ingress: t.beskrivelse || 'Ingen beskrivelse i kilden.', felt, seksjoner: s });
}

export function modellEier(d, x) {
  const e = d.eier;
  const felt = [['Organisasjonsnummer', e.orgnr ? orgnr(e.orgnr) : 'Ikke oppgitt'], ['Tjenester', fmt(d.antall.tjenester)]];
  felt.push(['Kan delegeres enkeltvis', fmt(d.tjenester.filter((t) => t.enkeltvis).length)], ['Utvalg', x.utvalg]);
  return grunn('eier', x, {
    id: e.id, typeNavn: 'Tjenesteeier', tittel: e.navn, ingress: `Tjenestene ${e.navn} eier i Altinn, med antall tilgangspakker som gir hver tjeneste og om tjenesten kan delegeres enkeltvis.`,
    felt,
    seksjoner: [
      { tittel: 'Tjenester', kolonner: ['Tjeneste', 'Tjeneste-id', 'Tilgangspakker', 'Enkelttilgang'],
        rader: d.tjenester.map((t) => [t.tittel, t.id, t.antallPakker ? fmt(t.antallPakker) : 'Ingen', t.enkeltvis ? 'Ja' : '']),
        tom: 'Ingen tjenester med innstillingene som er valgt.' },
      kildeSeksjon('eier', x.kilder, x.hentet),
    ],
  });
}

export function modellRolle(d, x) {
  const r = d.rolle;
  // Rapporten tilbys ikke for skjulte koder (tekniske koblinger, ER-registreringer, koder i reglene); åpnes den likevel,
  // beskrives de ikke som noe man har.
  const hvem = r.skjult ? '' : denSom(r) || 'Den som har rollen';
  const ord = r.gruppe === 'brukertype' ? 'brukertypen' : r.skjult ? 'koden' : 'rollen';
  const felt = [['Hva det er', rolleType(r)], ['Kilde', rolleKilde(r) || 'Ukjent'], ['URN', r.urn || r.id], ['Tilgangspakker', fmt(d.antall.pakker)], ['Direkte tilganger', fmt(d.antall.direkteTilganger)]];
  if (r.troligFeil) felt.push(['Merknad', kodeMerknad(r)]);
  felt.push(['Utvalg', x.utvalg]);
  return grunn('rolle', x, {
    id: r.id, typeNavn: rolleType(r), tittel: r.navn, ingress: r.beskrivelse || 'Ingen beskrivelse i kilden.', felt,
    seksjoner: [
      { tittel: 'Tilgangspakker som følger automatisk', tekst: hvem ? `${hvem}, får disse tilgangspakkene automatisk i Altinn.` : 'Dette er ikke noe man tildeles eller har.', kolonner: ['Tilgangspakke', 'Fullmaktsområde'], rader: d.pakker.map((p) => [p.navn, x.omradeNavn(p.omrade)]),
        tom: r.skjult ? 'Ingen. Dette er ikke noe man tildeles eller har.' : `Ingen tilgangspakker følger av ${ord} med innstillingene som er valgt.` },
      { tittel: r.skjult ? 'Tjenester med koden i reglene' : 'Direkte tilganger', tekst: hvem ? `${hvem}, får direkte tilgang til disse tjenestene i reglene, uten en tilgangspakke.` : 'Tjenester der koden står i reglene.',
        merknad: d.antall.direkteTilganger > d.antall.vist ? `Viser de første ${fmt(d.antall.vist)} av ${fmt(d.antall.direkteTilganger)}.` : '',
        kolonner: ['Tjeneste', 'Tjeneste-id', 'Tjenesteeier', 'Handlinger', 'Enkelttilgang'],
        rader: d.direkteTilganger.map((t) => [t.tjeneste.tittel, t.tjeneste.id, t.tjeneste.eier || 'Ukjent eier', hlListe(x, t.handlinger), t.tjeneste.enkeltvis ? 'Ja' : '']),
        tom: `Ingen tjenester følger direkte av ${ord} med innstillingene som er valgt.` },
      kildeSeksjon('rolle', x.kilder, x.hentet),
    ],
  });
}

/* Ditt arbeidsområde: egne roller og skreddersydde pakker (data fra api/roller.php eller roller-lokal.js i testutgaven). */
const kildeNavnSam = (k) => (k.type === 'enkelttilgang' ? 'Enkelttilgang' : k.navn);
const KILDETYPE = { pakke: 'Tilgangspakke', rolle: 'Rolle (eldre valg)', skreddersydd: 'Skreddersydd pakke', enkelttilgang: 'Enkelttilgang' };
function rolleTjenester(x, sam) {
  return { tittel: 'Tjenester og handlinger', tekst: 'Samlet tilgang: alle tjenester og handlinger tilgangsprofilen gir, med kilden for hver.',
    kolonner: ['Tjeneste', 'Tjeneste-id', 'Tjenesteeier', 'Handlinger', 'Kilder', 'Gis av flere'],
    rader: sam.tilganger.map((t) => [t.tjeneste.tittel, t.tjeneste.id, t.tjeneste.eier || 'Ukjent eier', hlListe(x, t.handlinger), t.kilder.map(kildeNavnSam).join(', '), t.overlapp ? 'Ja' : '']),
    tom: 'Tilgangsprofilen gir ingen tjenester ennå.' };
}
const rolleKilder = (sam) => ({ tittel: 'Kilder til tilgangen', kolonner: ['Kilde', 'Type'], rader: sam.kilder.map((k) => [kildeNavnSam(k), KILDETYPE[k.type] || k.type]), tom: 'Tilgangsprofilen har ingen kilder ennå.' });
const samTall = (a) => [['Tjenester', fmt(a.tjenester)], ['Tilganger', fmt(a.tilganger)], ['Tjenesteeiere', fmt(a.tjenesteeiere)], ['Kilder', fmt(a.kilder)], ['Gis av flere kilder', fmt(a.overlapp)]];

export function modellEgenRolle(sam, ws, x) {
  const r = sam.rolle;
  return grunn('egen-rolle', x, {
    id: r.id, typeNavn: 'Tilgangsprofil', tittel: r.navn, ingress: sam.merknad,
    felt: [['Arbeidsområde', ws.arbeidsomrade.navn], ...(r.behov ? [['Behov', r.behov]] : []), ...(r.ansvarlig ? [['Ansvarlig', r.ansvarlig]] : []), ...samTall(sam.antall)],
    seksjoner: [rolleKilder(sam), rolleTjenester(x, sam), kildeSeksjon('egen-rolle', x.kilder, x.hentet)],
  });
}

/** Tilgangene i en skreddersydd pakke som rader (tjenester og roller som ikke finnes i dataene lenger, er utelatt). */
function skrRader(p, ws, x) {
  const opp = ws.oppslag;
  const ok = (o) => o && !o.finnesIkke;
  return p.tilganger.filter((t) => ok(opp.tjenester[t.tjeneste]) && (!t.kilde.startsWith('rolle:') || ok(opp.roller[t.kilde.slice(6)]))).map((t) => {
    const tj = opp.tjenester[t.tjeneste] || { tittel: t.tjeneste };
    const [kt, kid] = [t.kilde.split(':')[0], t.kilde.slice(t.kilde.indexOf(':') + 1)];
    const kilde = kt === 'enkelttilgang' ? 'Enkelttilgang' : `${((kt === 'pakke' ? opp.pakker : opp.roller)[kid] || { navn: kid }).navn} (${kt === 'pakke' ? 'tilgangspakke' : 'rolle, eldre valg'})`;
    return [tj.tittel, t.tjeneste, tj.eier || 'Ukjent eier', hlListe(x, t.handlinger), kilde];
  });
}
const SKR_KOL = ['Tjeneste', 'Tjeneste-id', 'Tjenesteeier', 'Handlinger', 'Hentet fra'];

export function modellSkreddersydd(p, ws, x) {
  const rolleNavn = Object.fromEntries(ws.roller.map((r) => [r.id, r.navn]));
  return grunn('skreddersydd', x, {
    id: p.id, typeNavn: 'Skreddersydd tilgangspakke', tittel: p.navn,
    ingress: p.beskrivelse || 'En skreddersydd tilgangspakke er en egen samling tilganger i arbeidsområdet. Ikke en funksjon i Altinn.',
    felt: [['Arbeidsområde', ws.arbeidsomrade.navn], ['Brukes i tilgangsprofiler', p.brukesI.length ? p.brukesI.map((id) => rolleNavn[id] || id).join(', ') : 'Ingen'],
      ['Tjenester', fmt(p.antall.tjenester)], ['Tilganger', fmt(p.antall.tilganger)], ['Tjenesteeiere', fmt(p.antall.tjenesteeiere)]],
    seksjoner: [{ tittel: 'Tilganger i pakken', kolonner: SKR_KOL, rader: skrRader(p, ws, x), tom: 'Pakken har ingen tilganger ennå.' },
      kildeSeksjon('skreddersydd', x.kilder, x.hentet)],
  });
}

/** Hele arbeidsområdet: oversikt, så hver rolle (samlet tilgang) og hver skreddersydde pakke. samlet: { rolle-id: svar }. */
export function modellArbeidsomrade(ws, samlet, x) {
  const roller = [...ws.roller].sort((a, b) => a.navn.localeCompare(b.navn, 'nb'));
  const pakker = [...ws.pakker].sort((a, b) => a.navn.localeCompare(b.navn, 'nb'));
  const s = [
    { tittel: 'Tilgangsprofiler', kolonner: ['Tilgangsprofil', 'Behov', 'Ansvarlig', 'Tjenester', 'Tilganger'], rader: roller.map((r) => [r.navn, r.behov || '', r.ansvarlig || '', fmt(r.antall.tjenester), fmt(r.antall.tilganger)]), tom: 'Ingen tilgangsprofiler ennå.' },
    { tittel: 'Skreddersydde tilgangspakker', kolonner: ['Pakke', 'Beskrivelse', 'Tjenester', 'Tilganger'], rader: pakker.map((p) => [p.navn, p.beskrivelse || '', fmt(p.antall.tjenester), fmt(p.antall.tilganger)]), tom: 'Ingen skreddersydde pakker ennå.' },
  ];
  for (const r of roller) {
    const sam = samlet[r.id];
    if (!sam) continue;
    s.push({ tittel: 'Tilgangsprofil: ' + r.navn, niva: 2, tekst: [r.behov, r.ansvarlig ? 'Ansvarlig: ' + r.ansvarlig : ''].filter(Boolean).join(' '), kolonner: ['Kilde', 'Type'],
      rader: sam.kilder.map((k) => [kildeNavnSam(k), KILDETYPE[k.type] || k.type]), tom: 'Tilgangsprofilen har ingen kilder ennå.' });
    s.push({ ...rolleTjenester(x, sam), tittel: 'Tjenester og handlinger: ' + r.navn, niva: 3 });
  }
  for (const p of pakker) s.push({ tittel: 'Skreddersydd pakke: ' + p.navn, niva: 2, tekst: p.beskrivelse || '', kolonner: SKR_KOL, rader: skrRader(p, ws, x), tom: 'Pakken har ingen tilganger ennå.' });
  s.push(kildeSeksjon('arbeidsomrade', x.kilder, x.hentet));
  return grunn('arbeidsomrade', x, {
    id: ws.arbeidsomrade.id, typeNavn: 'Arbeidsområde', tittel: ws.arbeidsomrade.navn,
    ingress: 'Tilgangsprofiler og skreddersydde tilgangspakker i arbeidsområdet. Tilgangsprofilene finnes ikke i Altinn, men er lister som for eksempel kan brukes ved oppsett av integrasjoner eller manuell tilgangsstyring. Ikke en funksjon i Altinn.',
    felt: [['Tilgangsprofiler', fmt(roller.length)], ['Skreddersydde pakker', fmt(pakker.length)], ...(ws.arbeidsomrade.endret ? [['Sist endret', norskDato(ws.arbeidsomrade.endret)]] : [])],
    seksjoner: s,
  });
}

/** Datakart uten et valgt objekt som har egen rapport: det som vises (statuslinjen og stien), og kildene. */
export function modellKart(info, x) {
  return grunn('datakart', x, {
    id: info.id || 'utsnitt', typeNavn: 'Figurer', tittel: info.tittel || 'Figurer',
    ingress: 'Utsnitt av Figurer: tjenestene på faste plasser etter tema, med lenker til tilgangspakker, tjenesteeiere og roller. Last ned kartet som PNG eller SVG for selve bildet.',
    felt: [['Valgt', info.valgt || 'Ingenting valgt'], ['Status', info.status || ''], ['Vis i kartet', info.vis || ''], ['Utvalg', x.utvalg]].filter(([, v]) => v),
    seksjoner: [kildeSeksjon('kart', x.kilder, x.hentet)],
  });
}

/** Klyngeoversikten og «Hvem eier hva» i Datakart. info kommer fra Oversikt.rapport() i kart.js (tekstene står der, så de
 *  kan redigeres i testutgaven): { type, id, typeNavn, tittel, ingress, felt, seksjoner }. Her legges utvalget og kildene til. */
export function modellOversikt(info, x) {
  return grunn(info.type, x, {
    id: info.id, typeNavn: info.typeNavn, tittel: info.tittel, ingress: info.ingress,
    felt: [...(info.felt || []), ['Utvalg', x.utvalg]].filter(([, v]) => v),
    seksjoner: [...(info.seksjoner || []), kildeSeksjon('kart', x.kilder, x.hentet)],
  });
}

/* ---------- HTML (nedlasting og utskriftsvisning) ---------- */
export const RAPPORT_CSS = `.rapport-dok{font-family:'IBM Plex Sans',Calibri,Arial,sans-serif;color:#0d2b27;background:#fff;font-size:10.5pt;line-height:1.4}
.rapport-dok .rp-over{font-size:8.5pt;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#1f5f5b;margin:0 0 4px}
.rapport-dok h1{font-family:'IBM Plex Serif',Georgia,'Times New Roman',serif;font-weight:400;font-size:22pt;line-height:1.15;margin:0 0 8px}
.rapport-dok h2{font-size:13.5pt;margin:22px 0 6px;padding-bottom:3px;border-bottom:2px solid #1f5f5b;break-after:avoid;page-break-after:avoid}
.rapport-dok h3{font-size:11.5pt;margin:16px 0 4px;break-after:avoid;page-break-after:avoid}
.rapport-dok .rp-ingress{font-size:11.5pt;margin:0 0 12px;max-width:52em}
.rapport-dok dl.rp-felt{display:grid;grid-template-columns:minmax(9em,auto) 1fr;gap:3px 14px;margin:8px 0 6px;padding:8px 10px;border:1px solid #bfd0cb;background:#f3f8f6}
.rapport-dok dl.rp-felt dt{font-weight:700}.rapport-dok dl.rp-felt dd{margin:0;overflow-wrap:break-word}
.rapport-dok table{border-collapse:collapse;width:100%;margin:6px 0 4px}
.rapport-dok thead{display:table-header-group}.rapport-dok tr{break-inside:avoid;page-break-inside:avoid}
.rapport-dok th,.rapport-dok td{border:1px solid #bfd0cb;padding:3px 6px;text-align:left;vertical-align:top;font-size:9pt;overflow-wrap:break-word}
.rapport-dok th{background:#e2eee8}
.rapport-dok table.rp-bred th,.rapport-dok table.rp-bred td{padding:2px 3px;font-size:7.5pt}.rapport-dok table.rp-bred th{overflow-wrap:break-word;hyphens:auto;hyphenate-limit-chars:7 3 3}
.rapport-dok .rp-tom,.rapport-dok .rp-merknad{color:#4a605d;font-size:9.5pt}
.rapport-dok footer{margin-top:24px;padding-top:6px;border-top:1px solid #bfd0cb;color:#4a605d;font-size:8.5pt}
.rapport-dok footer p{margin:2px 0}.rapport-dok a{color:inherit;text-decoration:underline}
@page{size:A4;margin:16mm 14mm 18mm}`;

/** Nettadressene i en tekst: [{ fra, tekst, href }]. Maler som «…/roles/{id}/packages» kan ikke åpnes og blir ikke lenker. */
export function nettadresser(v) {
  return [...tekst(v).matchAll(/(?:https?:\/\/|www\.)[^\s<>"«»]*[^\s<>"«».,;:!?)\]]/gi)].flatMap((t) => {
    const href = (/^www/i.test(t[0]) ? 'https://' : '') + t[0];
    return t[0].includes('{') || !URL.canParse(href) ? [] : [{ fra: t.index, tekst: t[0], href: new URL(href).href }];
  });
}
/** Escapet tekst der nettadressene er lenker. */
function htmlMedLenker(v) {
  let ut = ''; let n = 0;
  for (const l of nettadresser(v)) {
    ut += `${escHtml(tekst(v).slice(n, l.fra))}<a href="${escHtml(l.href)}" target="_blank" rel="noopener">${escHtml(l.tekst)}</a>`;
    n = l.fra + l.tekst.length;
  }
  return ut + escHtml(tekst(v).slice(n));
}
/** Selve rapporten som HTML (innholdet i <article class="rapport-dok">). Alt er escapet. */
export function htmlArtikkel(m) {
  const d = [];
  d.push(`<p class="rp-over">${escHtml(m.typeNavn)}</p><h1>${escHtml(m.tittel)}</h1>`);
  if (m.ingress) d.push(`<p class="rp-ingress">${htmlMedLenker(m.ingress)}</p>`);
  if (m.felt && m.felt.length) d.push(`<dl class="rp-felt">${m.felt.map(([k, v]) => `<dt>${escHtml(k)}</dt><dd>${htmlMedLenker(v)}</dd>`).join('')}</dl>`);
  m.seksjoner.forEach((s, i) => {
    const n = s.niva === 3 ? 'h3' : 'h2';
    d.push(`<section class="rp-seksjon" data-seksjon="${i}"><${n}>${escHtml(s.tittel)}</${n}>`);
    if (s.tekst) d.push(`<p>${htmlMedLenker(s.tekst)}</p>`);
    if (s.merknad) d.push(`<p class="rp-merknad">${escHtml(s.merknad)}</p>`);
    if (s.kolonner && s.rader && s.rader.length) {
      // mange kolonner (rutenettet i «Hvem eier hva»): mindre tekst, og ord i overskriftene kan deles, så tabellen får plass på arket
      d.push(`<table${s.kolonner.length > 8 ? ' class="rp-bred"' : ''}><thead><tr>${s.kolonner.map((k) => `<th scope="col">${escHtml(k)}</th>`).join('')}</tr></thead><tbody>`
        + s.rader.map((r) => `<tr>${r.map((c) => `<td>${htmlMedLenker(c)}</td>`).join('')}</tr>`).join('') + '</tbody></table>');
    } else if (s.kolonner) d.push(`<p class="rp-tom">${escHtml(s.tom || 'Ingen.')}</p>`);
    d.push('</section>');
  });
  d.push(`<footer><p class="rp-bunntekst">${bunntekstLenke(escHtml(BUNNTEKST))}</p><p>${escHtml(m.hentet)} · ${escHtml(lagetTekst(m))} · tilganger.no</p></footer>`);
  return d.join('\n');
}
export function tilHtml(m) {
  return `<!doctype html>\n<html lang="nb">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escHtml(overlinje(m))} – tilganger.no</title>\n`
    + `<style>body{margin:24px auto;max-width:60em;padding:0 16px;background:#fff}${RAPPORT_CSS}@media print{body{margin:0;max-width:none;padding:0}}</style>\n</head>\n<body>\n<article class="rapport-dok">\n${htmlArtikkel(m)}\n</article>\n</body>\n</html>\n`;
}

/* ---------- Markdown ---------- */
const mdCelle = (v) => tekst(v).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
const mdTekst = (v) => tekst(v).replace(/([\\`*_[\]#<>])/g, '\\$1');
export function tilMarkdown(m) {
  const u = [`*${mdTekst(m.typeNavn)}*`, '', `# ${mdTekst(m.tittel)}`, ''];
  if (m.ingress) u.push(mdTekst(m.ingress), '');
  for (const [k, v] of m.felt || []) u.push(`- **${mdTekst(k)}:** ${mdTekst(v)}`);
  if ((m.felt || []).length) u.push('');
  for (const s of m.seksjoner) {
    u.push(`${s.niva === 3 ? '###' : '##'} ${mdTekst(s.tittel)}`, '');
    if (s.tekst) u.push(mdTekst(s.tekst), '');
    if (s.merknad) u.push(`*${mdTekst(s.merknad)}*`, '');
    if (s.kolonner && s.rader && s.rader.length) {
      u.push(`| ${s.kolonner.map(mdCelle).join(' | ')} |`, `|${s.kolonner.map(() => ' --- ').join('|')}|`);
      for (const r of s.rader) u.push(`| ${r.map(mdCelle).join(' | ')} |`);
      u.push('');
    } else if (s.kolonner) u.push(`*${mdTekst(s.tom || 'Ingen.')}*`, '');
  }
  u.push('---', '', `${mdTekst(BUNN.foran)}[${mdTekst(BUNN.navn)}](${BUNN.url})${mdTekst(BUNN.etter)}`, '', `${mdTekst(m.hentet)} · ${mdTekst(lagetTekst(m))}`, '');
  return u.join('\n');
}

/* ---------- CSV (semikolon, UTF-8 med BOM så Excel leser æøå) ---------- */
// En celle som begynner med =, +, - eller @ (også etter mellomrom eller tab) tolkes som en formel i Excel. Slike celler
// får en apostrof foran (vanlig vern mot formelinjeksjon); tall som -12 eller +47 22 00 00 00 skrives som før.
const csvVern = (s) => (/^[\s]*[=+\-@\t\r]/.test(s) && !/^[+-]?[\d\s.,\u00a0]+$/.test(s) ? "'" + s : s);
const csvCelle = (v) => { const s = csvVern(tekst(v)); return /[;"\r\n]/.test(s) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export function tilCsv(m) {
  const rader = [[m.typeNavn, m.tittel], ...(m.ingress ? [['Ingress', m.ingress]] : []), ...(m.felt || []), []];
  for (const s of m.seksjoner) {
    if (!s.kolonner) continue;
    rader.push([s.tittel]);
    if (s.rader && s.rader.length) rader.push(s.kolonner, ...s.rader); else rader.push([s.tom || 'Ingen.']);
    rader.push([]);
  }
  rader.push([BUNNTEKST], [m.hentet], [lagetTekst(m)]);
  return '\ufeff' + rader.map((r) => r.map(csvCelle).join(';')).join('\r\n') + '\r\n';
}

/* ---------- zip (STORE, uten komprimering) ---------- */
const CRC_TABELL = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(b) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABELL[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const utf8 = (s) => new TextEncoder().encode(s);
/** Lager en zip-fil av [[navn, innhold (tekst eller bytes)]] i den gitte rekkefølgen, uten komprimering. */
export function zip(filer, dato = new Date()) {
  const tid = ((dato.getHours() << 11) | (dato.getMinutes() << 5) | Math.floor(dato.getSeconds() / 2)) & 0xffff;
  const dag = (((dato.getFullYear() - 1980) << 9) | ((dato.getMonth() + 1) << 5) | dato.getDate()) & 0xffff;
  const deler = [];
  const sentral = [];
  let pos = 0;
  for (const [navn, innhold] of filer) {
    const n = utf8(navn);
    const data = typeof innhold === 'string' ? utf8(innhold) : innhold;
    const crc = crc32(data);
    const lokal = new DataView(new ArrayBuffer(30));
    lokal.setUint32(0, 0x04034b50, true); lokal.setUint16(4, 20, true); lokal.setUint16(6, 0x0800, true); lokal.setUint16(8, 0, true);
    lokal.setUint16(10, tid, true); lokal.setUint16(12, dag, true); lokal.setUint32(14, crc, true);
    lokal.setUint32(18, data.length, true); lokal.setUint32(22, data.length, true); lokal.setUint16(26, n.length, true); lokal.setUint16(28, 0, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, tid, true); c.setUint16(14, dag, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, n.length, true); c.setUint32(42, pos, true);
    deler.push(new Uint8Array(lokal.buffer), n, data);
    sentral.push(new Uint8Array(c.buffer), n);
    pos += 30 + n.length + data.length;
  }
  const sStart = pos;
  const sLengde = sentral.reduce((s, x) => s + x.length, 0);
  const slutt = new DataView(new ArrayBuffer(22));
  slutt.setUint32(0, 0x06054b50, true); slutt.setUint16(8, filer.length, true); slutt.setUint16(10, filer.length, true);
  slutt.setUint32(12, sLengde, true); slutt.setUint32(16, sStart, true);
  return samle([...deler, ...sentral, new Uint8Array(slutt.buffer)]);
}
function samle(biter) {
  const ut = new Uint8Array(biter.reduce((s, x) => s + x.length, 0));
  let p = 0;
  for (const b of biter) { ut.set(b, p); p += b.length; }
  return ut;
}

/* ---------- kolonnebredder (felles for PDF, Word og ODT) ---------- */
// Helvetica og Helvetica-Bold (Adobe-metrikk, 1/1000 em) for WinAnsi-tegn 32–255.
const BREDDE_N = '278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,761,556,0,222,556,333,1000,556,556,333,1000,667,333,1000,0,611,0,0,222,222,333,333,350,556,1000,333,1000,500,333,944,0,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500'.split(',').map(Number);
const BREDDE_F = '278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,761,556,0,278,556,500,1000,556,556,333,1000,667,333,1000,0,611,0,0,278,278,500,500,350,556,1000,333,1000,556,333,944,0,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556'.split(',').map(Number);
// Unicode → WinAnsi (cp1252) for området 0x80–0x9F; resten av Latin-1 er lik.
const CP1252 = { 0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e,
  0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f };
const ERSTATT = { '\u2192': '->', '\u2190': '<-', '\u2713': 'v', '\u2715': 'x', '\u2212': '-', '\u2011': '-', '\u2010': '-', '\u200b': '', '\u00ad': '', '\u2009': ' ', '\u202f': ' ', '\u2264': '<=', '\u2265': '>=', '\u2248': '~' };
/** Tekst som WinAnsi-bytes (tegn som ikke finnes der, blir «?»). */
export function winAnsi(s) {
  const ut = [];
  for (const ch of tekst(s).normalize('NFC')) {
    if (ERSTATT[ch] !== undefined) { for (const c of ERSTATT[ch]) ut.push(c.charCodeAt(0)); continue; }
    const k = ch.codePointAt(0);
    if (k === 9 || k === 10 || k === 13) ut.push(32);
    else if ((k >= 32 && k < 127) || (k >= 160 && k <= 255)) ut.push(k);
    else if (CP1252[k]) ut.push(CP1252[k]);
    else ut.push(63);
  }
  return ut;
}
const bytesBredde = (b, fet) => { const t = fet ? BREDDE_F : BREDDE_N; let s = 0; for (const x of b) s += t[x - 32] || 556; return s / 1000; };
export const tekstBredde = (s, fet = false, str = 10) => bytesBredde(winAnsi(s), fet) * str;

/** Bryter tekst i linjer som får plass i bredden (lange ord, som id-er, deles der det trengs). */
function brytLinjer(s, bredde, fet, str) {
  const linjer = [];
  for (const avsnitt of tekst(s).split(/\r?\n/)) {
    let linje = '';
    for (const ord of avsnitt.split(/ +/)) {
      const forsok = linje ? linje + ' ' + ord : ord;
      if (tekstBredde(forsok, fet, str) <= bredde) { linje = forsok; continue; }
      if (linje) linjer.push(linje);
      linje = '';
      let rest = ord;
      while (tekstBredde(rest, fet, str) > bredde) {
        let n = rest.length - 1;
        while (n > 1 && tekstBredde(rest.slice(0, n), fet, str) > bredde) n--;
        // del helst etter _ / - . : når det er et slikt tegn i siste del av biten
        const m = Math.max(...['_', '/', '-', '.', ':'].map((c) => rest.lastIndexOf(c, n - 1)));
        if (m > n * 0.5) n = m + 1;
        linjer.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      linje = rest;
    }
    linjer.push(linje);
  }
  return linjer;
}

/** Kolonnebredder som summerer til total: naturlig bredde (lengste celle, med tak) og minst lengste ord. */
export function kolonnebredder(kolonner, rader, total, str = 8.5, pol = 8) {
  const n = kolonner.length;
  const naturlig = new Array(n).fill(0);
  const minst = new Array(n).fill(0);
  const minstData = new Array(n).fill(0);   // uten overskriftene (de kan deles midt i et ord)
  const ta = (c, i, fet) => {
    const s = tekst(c);
    naturlig[i] = Math.max(naturlig[i], Math.min(tekstBredde(s, fet, str) + pol, total * 0.55));
    const lengsteOrd = s.split(/\s+/).reduce((m, o) => Math.max(m, tekstBredde(o, fet, str)), 0);
    const m = Math.min(lengsteOrd + pol, total * 0.28, 120 * (str / 8.5));
    minst[i] = Math.max(minst[i], m);
    if (!fet) minstData[i] = Math.max(minstData[i], m);
  };
  kolonner.forEach((k, i) => ta(k, i, true));
  for (const r of rader.slice(0, 400)) r.forEach((c, i) => { if (i < n) ta(c, i, false); });
  for (let i = 0; i < n; i++) naturlig[i] = Math.max(naturlig[i], minst[i], 24);
  const sumN = naturlig.reduce((a, b) => a + b, 0);
  if (sumN <= total) return naturlig.map((w) => (w * total) / sumN);
  const sumM = minst.reduce((a, b) => a + Math.max(b, 24), 0);
  if (sumM >= total) {
    // mange kolonner (for eksempel rutenettet i «Hvem eier hva»): ord og tall i cellene deles ikke; overskriftene får resten
    const md = minstData.map((w) => Math.max(w, 24)), sumD = md.reduce((a, b) => a + b, 0);
    if (sumD < total) {
      const ekstra = minst.map((w, i) => Math.max(w, 24) - md[i]), sumE = ekstra.reduce((a, b) => a + b, 0) || 1;
      return md.map((w, i) => w + (ekstra[i] * (total - sumD)) / sumE);
    }
    return minst.map((w) => (Math.max(w, 24) * total) / sumM);
  }
  const ekstra = naturlig.map((w, i) => w - Math.max(minst[i], 24));
  const sumE = ekstra.reduce((a, b) => a + b, 0) || 1;
  return naturlig.map((w, i) => Math.max(minst[i], 24) + (ekstra[i] * (total - sumM)) / sumE);
}

/* ---------- PDF ---------- */
const PDF = { b: 595.28, h: 841.89, marg: 46, topp: 64, bunn: 62 };
const FARGE = { tekst: '0.051 0.169 0.153', dempet: '0.29 0.376 0.365', aksent: '0.122 0.373 0.357', linje: '0.749 0.816 0.796', hode: '0.886 0.933 0.910', felt: '0.953 0.973 0.965' };
const pdfStreng = (s) => '(' + winAnsi(s).map((b) => (b === 40 || b === 41 || b === 92 ? '\\' + String.fromCharCode(b) : b < 32 || b > 126 ? '\\' + b.toString(8).padStart(3, '0') : String.fromCharCode(b))).join('') + ')';
const tall = (v) => (Math.round(v * 100) / 100).toString();
const pdfDato = (d) => { const p = (x) => String(x).padStart(2, '0'); return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`; };
const utf16Hex = (s) => '<FEFF' + [...tekst(s)].map((c) => { const k = c.codePointAt(0); if (k < 0x10000) return k.toString(16).padStart(4, '0'); const v = k - 0x10000; return ((0xd800 + (v >> 10)).toString(16) + (0xdc00 + (v & 0x3ff)).toString(16)); }).join('').toUpperCase() + '>';

/** Ferdig PDF-fil (bytes): tekst og tabeller, sideskift, topptekst og bunntekst med «Side x av y». */
/** Hvor nettadressene i en tekst havnet etter linjebrytingen: [{ linje, fra, til, href }]. En adresse kan gå over flere linjer. */
function lenkerILinjer(v, linjer) {
  const plass = linjer.flatMap((l, i) => [...l.matchAll(/\S/g)].map((t) => [i, t.index]));
  const samlet = linjer.join('').replace(/\s/g, '');
  const ut = []; let n = 0;
  for (const l of nettadresser(v)) {
    const start = samlet.indexOf(l.tekst, n);
    if (start < 0) break; // raden er kortet av med «…»
    n = start + l.tekst.length;
    for (const [linje, j] of plass.slice(start, n)) {
      const siste = ut.at(-1);
      if (siste && siste.linje === linje && siste.til === j && siste.start === start) siste.til = j + 1;
      else ut.push({ linje, fra: j, til: j + 1, href: l.href, start });
    }
  }
  return ut;
}
export function tilPdf(m) {
  const sider = [];
  let ops = null;
  let y = 0;
  const venstre = PDF.marg;
  const bredde = PDF.b - 2 * PDF.marg;
  const nySide = () => { ops = Object.assign([], { lenker: [] }); sider.push(ops); y = PDF.h - PDF.topp; };
  const plass = (h) => y - h >= PDF.bunn;
  const sikre = (h) => { if (!plass(h)) nySide(); };
  const skriv = (x, yy, s, { fet = false, str = 10, farge = FARGE.tekst } = {}) => {
    ops.push(`BT /${fet ? 'F2' : 'F1'} ${tall(str)} Tf ${farge} rg ${tall(x)} ${tall(yy)} Td ${pdfStreng(s)} Tj ET`);
  };
  /** Understreking og klikkflate for lenkene på én skrevet linje. */
  const lenkerPa = (lenker, i, l, x, yy, { fet = false, str = 10, farge = FARGE.tekst } = {}) => {
    for (const k of lenker) {
      if (k.linje !== i) continue;
      const x1 = x + tekstBredde(l.slice(0, k.fra), fet, str);
      const x2 = x1 + tekstBredde(l.slice(k.fra, k.til), fet, str);
      ops.push(`${farge} RG 0.5 w ${tall(x1)} ${tall(yy - 1.4)} m ${tall(x2)} ${tall(yy - 1.4)} l S`);
      ops.lenker.push({ rute: [x1, yy - 2.5, x2, yy + str * 0.85], href: k.href });
    }
  };
  const avsnitt = (s, { fet = false, str = 10, farge = FARGE.tekst, linjeh = str * 1.32, etter = 6, x = venstre, b = bredde } = {}) => {
    const linjer = brytLinjer(s, b, fet, str);
    const lenker = lenkerILinjer(s, linjer);
    linjer.forEach((l, i) => {
      sikre(linjeh);
      y -= linjeh;
      skriv(x, y + linjeh * 0.24, l, { fet, str, farge });
      lenkerPa(lenker, i, l, x, y + linjeh * 0.24, { fet, str, farge });
    });
    y -= etter;
  };
  const rute = (x, yy, w, h, fyll, strek) => {
    if (fyll) ops.push(`${fyll} rg ${tall(x)} ${tall(yy)} ${tall(w)} ${tall(h)} re f`);
    if (strek) ops.push(`${strek} RG 0.6 w ${tall(x)} ${tall(yy)} ${tall(w)} ${tall(h)} re S`);
  };
  const STR = 8.5; const LH = 10.6; const POL = 4;
  /** Tabell med gjentatt overskriftsrad ved sideskift. Rader som er høyere enn en hel side, kortes av med «…». */
  const tabell = (kolonner, rader, { utenHode = false, fetForste = false, bredder = null } = {}) => {
    const w = bredder || kolonnebredder(kolonner, rader, bredde, STR, 2 * POL);
    const celler = (rad, fet) => rad.map((c, i) => brytLinjer(c, w[i] - 2 * POL, fet || (fetForste && i === 0), STR));
    const radH = (cl) => Math.max(1, ...cl.map((l) => l.length)) * LH + 2 * POL - 2;
    const tegnRad = (cl, h, hode, rad) => {
      let x = venstre;
      cl.forEach((linjer, i) => {
        rute(x, y - h, w[i], h, hode ? FARGE.hode : null, FARGE.linje);
        const stil = { fet: hode || (fetForste && i === 0), str: STR };
        const lenker = lenkerILinjer(rad[i], linjer);
        linjer.forEach((l, j) => {
          const yy = y - POL - (j + 1) * LH + 2.6;
          skriv(x + POL, yy, l, stil);
          lenkerPa(lenker, j, l, x + POL, yy, stil);
        });
        x += w[i];
      });
      y -= h;
    };
    const hodeCl = utenHode ? null : celler(kolonner, true);
    const hodeH = hodeCl ? radH(hodeCl) : 0;
    const maksH = PDF.h - PDF.topp - PDF.bunn - hodeH - 4;
    let forste = true;
    for (const rad of rader) {
      let cl = celler(rad, false);
      let h = radH(cl);
      if (h > maksH) {
        const n = Math.max(1, Math.floor((maksH - 2 * POL) / LH));
        cl = cl.map((l) => (l.length > n ? [...l.slice(0, n - 1), l[n - 1] + ' …'] : l));
        h = radH(cl);
      }
      if (forste || !plass(h)) {
        if (!plass(h + hodeH)) nySide();
        if (hodeCl) tegnRad(hodeCl, hodeH, true, kolonner);
        forste = false;
      }
      tegnRad(cl, h, false, rad);
    }
    y -= 8;
  };

  nySide();
  avsnitt(m.typeNavn.toUpperCase(), { fet: true, str: 8.5, farge: FARGE.aksent, etter: 2 });
  avsnitt(m.tittel, { fet: true, str: 20, linjeh: 24, etter: 8 });
  if (m.ingress) avsnitt(m.ingress, { str: 10.5, etter: 10 });
  if (m.felt && m.felt.length) {
    const kb = Math.min(170, Math.max(...m.felt.map(([k]) => tekstBredde(k, true, STR))) + 2 * POL + 4);
    tabell(['Felt', 'Verdi'], m.felt.map(([k, v]) => [k, v]), { utenHode: true, fetForste: true, bredder: [kb, bredde - kb] });
    y -= 4;
  }
  for (const s of m.seksjoner) {
    const str = s.niva === 3 ? 11.5 : 13.5;
    // overskriften står aldri alene nederst på en side
    sikre(str * 1.4 + 14 + (s.kolonner ? 3 * LH + 12 : 2 * LH));
    y -= s.niva === 3 ? 6 : 12;
    avsnitt(s.tittel, { fet: true, str, linjeh: str * 1.3, etter: 2, farge: s.niva === 3 ? FARGE.tekst : FARGE.aksent });
    if (s.niva !== 3) { ops.push(`${FARGE.aksent} RG 1.2 w ${tall(venstre)} ${tall(y + 1)} m ${tall(venstre + bredde)} ${tall(y + 1)} l S`); y -= 5; }
    if (s.tekst) avsnitt(s.tekst, { str: 9.5, etter: 4 });
    if (s.merknad) avsnitt(s.merknad, { str: 8.5, farge: FARGE.dempet, etter: 4 });
    if (s.kolonner && s.rader && s.rader.length) tabell(s.kolonner, s.rader);
    else if (s.kolonner) avsnitt(s.tom || 'Ingen.', { str: 9, farge: FARGE.dempet, etter: 6 });
  }

  // topptekst og bunntekst på alle sider
  const antall = sider.length;
  const topp = overlinje(m);
  const lenkeX = venstre + tekstBredde(BUNN.foran, false, 7.5);
  const lenkeB = tekstBredde(BUNN.navn, false, 7.5);
  sider.forEach((o, i) => {
    const t = [];
    t.push(`BT /F2 8 Tf ${FARGE.aksent} rg ${tall(venstre)} ${tall(PDF.h - 30)} Td ${pdfStreng('tilganger.no')} Tj ET`);
    let tt = topp;
    while (tekstBredde(tt, false, 8) > bredde - 80 && tt.length > 4) tt = tt.slice(0, -2);
    if (tt !== topp) tt = tt.replace(/\s*\S?$/, '') + ' …';
    t.push(`BT /F1 8 Tf ${FARGE.dempet} rg ${tall(venstre + bredde - tekstBredde(tt, false, 8))} ${tall(PDF.h - 30)} Td ${pdfStreng(tt)} Tj ET`);
    t.push(`${FARGE.linje} RG 0.6 w ${tall(venstre)} ${tall(PDF.h - 36)} m ${tall(venstre + bredde)} ${tall(PDF.h - 36)} l S`);
    t.push(`${FARGE.linje} RG 0.6 w ${tall(venstre)} 46 m ${tall(venstre + bredde)} 46 l S`);
    t.push(`BT /F1 7.5 Tf ${FARGE.dempet} rg ${tall(venstre)} 35 Td ${pdfStreng(BUNNTEKST)} Tj ET`);
    t.push(`${FARGE.dempet} RG 0.5 w ${tall(lenkeX)} 33.6 m ${tall(lenkeX + lenkeB)} 33.6 l S`); // understreking av navnet, som er en lenke
    t.push(`BT /F1 7.5 Tf ${FARGE.dempet} rg ${tall(venstre)} 25 Td ${pdfStreng(`${m.hentet} · ${lagetTekst(m)}`)} Tj ET`);
    const st = `Side ${i + 1} av ${antall}`;
    t.push(`BT /F1 7.5 Tf ${FARGE.dempet} rg ${tall(venstre + bredde - tekstBredde(st, false, 7.5))} 25 Td ${pdfStreng(st)} Tj ET`);
    o.push(...t);
  });

  // objektene
  const obj = [];
  const legg = (s) => { obj.push(s); return obj.length; };
  legg('<< /Type /Catalog /Pages 2 0 R /Lang (nb-NO) >>');
  legg('PAGES');
  legg('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  legg('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  legg(`<< /Title ${utf16Hex(overlinje(m))} /Producer ${utf16Hex('tilganger.no')} /Creator ${utf16Hex('tilganger.no')} /CreationDate (${pdfDato(new Date(m.laget || Date.now()))}) >>`);
  // lenken på navnet i bunnteksten (samme plass på alle sider)
  const lenkeObj = (rute, navn, href) => legg(`<< /Type /Annot /Subtype /Link /Rect [${rute.map(tall).join(' ')}] /Border [0 0 0] /Contents ${utf16Hex(navn)} /A << /Type /Action /S /URI /URI (${href.replace(/[\\()]/g, '\\$&')}) >> >>`);
  const lenke = lenkeObj([lenkeX, 32.5, lenkeX + lenkeB, 42], BUNN.navn, BUNN.url);
  const kids = [];
  for (const o of sider) {
    const strom = o.join('\n');
    const c = legg(`<< /Length ${strom.length} >>\nstream\n${strom}\nendstream`);
    const lenker = [lenke, ...o.lenker.map((l) => lenkeObj(l.rute, l.href, l.href))];
    kids.push(legg(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF.b} ${PDF.h}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${c} 0 R /Annots [${lenker.map((n) => `${n} 0 R`).join(' ')}] >>`));
  }
  obj[1] = `<< /Type /Pages /Kids [${kids.map((k) => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
  let ut = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n';
  const pos = [];
  obj.forEach((o, i) => { pos.push(ut.length); ut += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = ut.length;
  ut += `xref\n0 ${obj.length + 1}\n0000000000 65535 f \n${pos.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('')}`;
  ut += `trailer\n<< /Size ${obj.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const b = new Uint8Array(ut.length);
  for (let i = 0; i < ut.length; i++) b[i] = ut.charCodeAt(i) & 0xff;
  return b;
}

/* ---------- Word (.docx) ---------- */
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const wRun = (s, { fet = false, farge = null, str = null } = {}) => {
  const rpr = (fet ? '<w:b/>' : '') + (farge ? `<w:color w:val="${farge}"/>` : '') + (str ? `<w:sz w:val="${str}"/>` : '');
  return tekst(s).split(/\r?\n/).map((del, i) => `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${escXml(del)}</w:t></w:r>`).join('');
};
const wP = (s, stil = null, run = {}, ppr = '') => `<w:p>${stil || ppr ? `<w:pPr>${stil ? `<w:pStyle w:val="${stil}"/>` : ''}${ppr}</w:pPr>` : ''}${wRun(s, run)}</w:p>`;
function wTabell(kolonner, rader, { utenHode = false, fetForste = false, bredder = null } = {}) {
  const TOTAL = 9638;
  const w = (bredder || kolonnebredder(kolonner, rader, 500, 8.5, 8)).map((x) => Math.round((x / (bredder ? bredder.reduce((a, b) => a + b, 0) : 500)) * TOTAL));
  const kant = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((k) => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="BFD0CB"/>`).join('');
  const celle = (c, i, hode) => `<w:tc><w:tcPr><w:tcW w:w="${w[i]}" w:type="dxa"/>${hode ? '<w:shd w:val="clear" w:color="auto" w:fill="E2EEE8"/>' : ''}</w:tcPr>${wP(c, 'Tabelltekst', { fet: hode || (fetForste && i === 0) })}</w:tc>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="${TOTAL}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders>${kant}</w:tblBorders><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr>`
    + `<w:tblGrid>${w.map((x) => `<w:gridCol w:w="${x}"/>`).join('')}</w:tblGrid>`
    + (utenHode ? '' : `<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>${kolonner.map((k, i) => celle(k, i, true)).join('')}</w:tr>`)
    + rader.map((r) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${kolonner.map((_, i) => celle(r[i], i, false)).join('')}</w:tr>`).join('')
    + '</w:tbl>' + wP('', 'Mellomrom');
}
const DOCX_STILER = `${XML}<w:styles ${W_NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:color w:val="0D2B27"/><w:lang w:val="nb-NO"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Overlinje"><w:name w:val="Overlinje"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:caps/><w:color w:val="1F5F5B"/><w:spacing w:val="20"/><w:sz w:val="17"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="160"/></w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="44"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="100"/><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="2" w:color="1F5F5B"/></w:pBdr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="1F5F5B"/><w:sz w:val="27"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="23"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Ingress"><w:name w:val="Ingress"/><w:basedOn w:val="Normal"/><w:rPr><w:sz w:val="23"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Liten"><w:name w:val="Liten"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="20"/></w:pPr><w:rPr><w:color w:val="4A605D"/><w:sz w:val="16"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Tabelltekst"><w:name w:val="Tabelltekst"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="17"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Mellomrom"><w:name w:val="Mellomrom"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="60"/></w:pPr><w:rPr><w:sz w:val="8"/></w:rPr></w:style>
</w:styles>`;
export function tilDocx(m) {
  const k = [wP(m.typeNavn, 'Overlinje'), wP(m.tittel, 'Title')];
  if (m.ingress) k.push(wP(m.ingress, 'Ingress'));
  if (m.felt && m.felt.length) k.push(wTabell(['Felt', 'Verdi'], m.felt, { utenHode: true, fetForste: true, bredder: [30, 70] }));
  for (const s of m.seksjoner) {
    k.push(wP(s.tittel, s.niva === 3 ? 'Heading2' : 'Heading1'));
    if (s.tekst) k.push(wP(s.tekst));
    if (s.merknad) k.push(wP(s.merknad, 'Liten'));
    if (s.kolonner && s.rader && s.rader.length) k.push(wTabell(s.kolonner, s.rader));
    else if (s.kolonner) k.push(wP(s.tom || 'Ingen.', null, { farge: '4A605D' }));
  }
  const sekt = '<w:sectPr><w:headerReference w:type="default" r:id="rIdTopp"/><w:footerReference w:type="default" r:id="rIdBunn"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:right="1134" w:bottom="1300" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>';
  const dok = `${XML}<w:document ${W_NS}><w:body>${k.join('')}${sekt}</w:body></w:document>`;
  const topp = `${XML}<w:hdr ${W_NS}>${wP('tilganger.no · ' + overlinje(m), 'Liten')}</w:hdr>`;
  const sidetall = '<w:r><w:rPr><w:color w:val="4A605D"/><w:sz w:val="16"/></w:rPr><w:t xml:space="preserve"> · Side </w:t></w:r><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:t>1</w:t></w:r><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>';
  const bunn = `${XML}<w:ftr ${W_NS}><w:p><w:pPr><w:pStyle w:val="Liten"/></w:pPr>${wRun(BUNN.foran)}<w:hyperlink r:id="rIdLenke"><w:r><w:rPr><w:color w:val="1F5F5B"/><w:u w:val="single"/></w:rPr><w:t>${escXml(BUNN.navn)}</w:t></w:r></w:hyperlink>${wRun(BUNN.etter)}</w:p><w:p><w:pPr><w:pStyle w:val="Liten"/></w:pPr>${wRun(`${m.hentet} · ${lagetTekst(m)}`, { farge: '4A605D', str: 16 })}${sidetall}</w:p></w:ftr>`;
  const kjerne = `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escXml(overlinje(m))}</dc:title><dc:creator>tilganger.no</dc:creator><dc:language>nb-NO</dc:language><dcterms:created xsi:type="dcterms:W3CDTF">${escXml(new Date(m.laget || Date.now()).toISOString().replace(/\.\d+Z$/, 'Z'))}</dcterms:created></cp:coreProperties>`;
  return zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
    ['_rels/.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
    ['word/_rels/document.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStiler" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdTopp" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rIdBunn" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>`],
    ['word/document.xml', dok],
    ['word/styles.xml', DOCX_STILER],
    ['word/header1.xml', topp],
    ['word/footer1.xml', bunn],
    ['word/_rels/footer1.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdLenke" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${BUNN.url}" TargetMode="External"/></Relationships>`],
    ['docProps/core.xml', kjerne],
  ], new Date(m.laget || Date.now()));
}

/* ---------- OpenDocument (.odt og .ods) ---------- */
const ODF_NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"';
const odfManifest = (mime) => `<?xml version="1.0" encoding="UTF-8"?>\n<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="${mime}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/></manifest:manifest>`;
const odfMeta = (m) => `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-meta ${ODF_NS} office:version="1.3"><office:meta><dc:title>${escXml(overlinje(m))}</dc:title><meta:generator>tilganger.no</meta:generator><dc:language>nb-NO</dc:language><meta:creation-date>${new Date(m.laget || Date.now()).toISOString().replace(/\.\d+Z$/, '')}</meta:creation-date></office:meta></office:document-meta>`;
const odfTekst = (s) => tekst(s).split(/\r?\n/).map(escXml).join('<text:line-break/>');
const odP = (s, stil = 'Standard') => `<text:p text:style-name="${stil}">${odfTekst(s)}</text:p>`;
const ODT_MIME = 'application/vnd.oasis.opendocument.text';
const ODS_MIME = 'application/vnd.oasis.opendocument.spreadsheet';

export function tilOdt(m) {
  const kolStiler = [];
  let tabNr = 0;
  const tabell = (kolonner, rader, { utenHode = false, fetForste = false, bredder = null } = {}) => {
    tabNr++;
    const w = bredder ? bredder.map((b) => (b / bredder.reduce((a, c) => a + c, 0)) * 17) : kolonnebredder(kolonner, rader, 17 * 28.35, 8.5, 8).map((x) => x / 28.35);
    w.forEach((b, i) => kolStiler.push(`<style:style style:name="T${tabNr}K${i + 1}" style:family="table-column"><style:table-column-properties style:column-width="${b.toFixed(2)}cm"/></style:style>`));
    const celle = (c, i, hode) => `<table:table-cell table:style-name="${hode ? 'Hodecelle' : 'Celle'}" office:value-type="string">${odP(c, hode || (fetForste && i === 0) ? 'TabellFet' : 'Tabell')}</table:table-cell>`;
    return `<table:table table:name="Tabell${tabNr}" table:style-name="Tab">${w.map((_, i) => `<table:table-column table:style-name="T${tabNr}K${i + 1}"/>`).join('')}`
      + (utenHode ? '' : `<table:table-header-rows><table:table-row>${kolonner.map((k, i) => celle(k, i, true)).join('')}</table:table-row></table:table-header-rows>`)
      + rader.map((r) => `<table:table-row table:style-name="Rad">${kolonner.map((_, i) => celle(r[i], i, false)).join('')}</table:table-row>`).join('') + '</table:table>';
  };
  const k = [odP(m.typeNavn, 'Overlinje'), `<text:h text:style-name="Tittel" text:outline-level="1">${odfTekst(m.tittel)}</text:h>`];
  if (m.ingress) k.push(odP(m.ingress, 'Ingress'));
  if (m.felt && m.felt.length) k.push(tabell(['Felt', 'Verdi'], m.felt, { utenHode: true, fetForste: true, bredder: [30, 70] }));
  for (const s of m.seksjoner) {
    k.push(`<text:h text:style-name="${s.niva === 3 ? 'Overskrift3' : 'Overskrift2'}" text:outline-level="${s.niva === 3 ? 3 : 2}">${odfTekst(s.tittel)}</text:h>`);
    if (s.tekst) k.push(odP(s.tekst));
    if (s.merknad) k.push(odP(s.merknad, 'Liten'));
    if (s.kolonner && s.rader && s.rader.length) k.push(tabell(s.kolonner, s.rader));
    else if (s.kolonner) k.push(odP(s.tom || 'Ingen.', 'Liten'));
  }
  const innhold = `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-content ${ODF_NS} office:version="1.3"><office:automatic-styles>`
    + '<style:style style:name="Tab" style:family="table"><style:table-properties style:width="17cm" table:align="margins" fo:margin-bottom="0.25cm"/></style:style>'
    + '<style:style style:name="Rad" style:family="table-row"><style:table-row-properties fo:keep-together="always"/></style:style>'
    + '<style:style style:name="Celle" style:family="table-cell"><style:table-cell-properties fo:padding="0.06cm" fo:border="0.5pt solid #bfd0cb"/></style:style>'
    + '<style:style style:name="Hodecelle" style:family="table-cell"><style:table-cell-properties fo:padding="0.06cm" fo:border="0.5pt solid #bfd0cb" fo:background-color="#e2eee8"/></style:style>'
    + kolStiler.join('') + `</office:automatic-styles><office:body><office:text>${k.join('')}</office:text></office:body></office:document-content>`;
  const pstil = (navn, tp, pp = '') => `<style:style style:name="${navn}" style:display-name="${navn}" style:family="paragraph" style:parent-style-name="Standard">${pp ? `<style:paragraph-properties ${pp}/>` : ''}<style:text-properties ${tp}/></style:style>`;
  const stiler = `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-styles ${ODF_NS} office:version="1.3"><office:styles>`
    + '<style:default-style style:family="paragraph"><style:paragraph-properties fo:margin-bottom="0.18cm"/><style:text-properties fo:font-family="\'Liberation Sans\', Arial, sans-serif" fo:font-size="10.5pt" fo:color="#0d2b27" fo:language="nb" fo:country="NO"/></style:default-style>'
    + '<style:style style:name="Standard" style:family="paragraph"/>'
    + pstil('Overlinje', 'fo:font-size="8.5pt" fo:font-weight="bold" fo:color="#1f5f5b" fo:text-transform="uppercase" fo:letter-spacing="0.05em"')
    + pstil('Tittel', 'fo:font-family="Georgia, serif" fo:font-size="22pt"', 'fo:margin-bottom="0.3cm" fo:keep-with-next="always"')
    + pstil('Overskrift2', 'fo:font-size="13.5pt" fo:font-weight="bold" fo:color="#1f5f5b"', 'fo:margin-top="0.6cm" fo:margin-bottom="0.15cm" fo:keep-with-next="always" fo:border-bottom="1.2pt solid #1f5f5b" fo:padding-bottom="0.05cm"')
    + pstil('Overskrift3', 'fo:font-size="11.5pt" fo:font-weight="bold"', 'fo:margin-top="0.4cm" fo:margin-bottom="0.1cm" fo:keep-with-next="always"')
    + pstil('Ingress', 'fo:font-size="11.5pt"')
    + pstil('Liten', 'fo:font-size="8pt" fo:color="#4a605d"', 'fo:margin-bottom="0.05cm"')
    + pstil('Tabell', 'fo:font-size="8.5pt"', 'fo:margin-bottom="0cm"')
    + pstil('TabellFet', 'fo:font-size="8.5pt" fo:font-weight="bold"', 'fo:margin-bottom="0cm"')
    + '</office:styles><office:automatic-styles><style:page-layout style:name="Side"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm" fo:margin-top="1.4cm" fo:margin-bottom="1.4cm" fo:margin-left="2cm" fo:margin-right="2cm"/>'
    + '<style:header-style><style:header-footer-properties fo:min-height="0cm" fo:margin-bottom="0.3cm"/></style:header-style><style:footer-style><style:header-footer-properties fo:min-height="0cm" fo:margin-top="0.3cm"/></style:footer-style></style:page-layout></office:automatic-styles>'
    + `<office:master-styles><style:master-page style:name="Standard" style:page-layout-name="Side"><style:header>${odP('tilganger.no · ' + overlinje(m), 'Liten')}</style:header>`
    + `<style:footer><text:p text:style-name="Liten">${odfTekst(BUNN.foran)}<text:a xlink:type="simple" xlink:href="${BUNN.url}">${odfTekst(BUNN.navn)}</text:a>${odfTekst(BUNN.etter)}</text:p><text:p text:style-name="Liten">${odfTekst(`${m.hentet} · ${lagetTekst(m)} · Side `)}<text:page-number text:select-page="current">1</text:page-number></text:p></style:footer></style:master-page></office:master-styles></office:document-styles>`;
  return zip([['mimetype', ODT_MIME], ['META-INF/manifest.xml', odfManifest(ODT_MIME)], ['content.xml', innhold], ['styles.xml', stiler], ['meta.xml', odfMeta(m)]], new Date(m.laget || Date.now()));
}

/** Regneark: arket «Rapport» med tittel, felt og bunntekst, og ett ark per tabell. */
export function tilOds(m) {
  const brukt = new Set();
  const arknavn = (s) => {
    let n = tekst(s).replace(/[[\]*?/\\:']/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Ark';
    let i = 2;
    const rot = n;
    while (brukt.has(n.toLowerCase())) n = rot.slice(0, 27) + ' (' + i++ + ')';
    brukt.add(n.toLowerCase());
    return n;
  };
  const celle = (v, stil = null) => {
    const s = tekst(v);
    const erTall = /^\d{1,3}(?:[\u00a0 ]?\d{3})*$|^\d+$/.test(s) && s.length < 16;
    const st = stil ? ` table:style-name="${stil}"` : '';
    return erTall ? `<table:table-cell${st} office:value-type="float" office:value="${s.replace(/[\u00a0 ]/g, '')}"><text:p>${escXml(s)}</text:p></table:table-cell>`
      : `<table:table-cell${st} office:value-type="string"><text:p>${escXml(s)}</text:p></table:table-cell>`;
  };
  const rad = (celler, stil = null) => `<table:table-row>${celler.map((c) => celle(c, stil)).join('')}</table:table-row>`;
  const kolStiler = [];
  let kNr = 0;
  const kolonner = (bredder) => bredder.map((b) => { kNr++; kolStiler.push(`<style:style style:name="K${kNr}" style:family="table-column"><style:table-column-properties style:column-width="${b.toFixed(2)}cm"/></style:style>`); return `<table:table-column table:style-name="K${kNr}"/>`; }).join('');
  const ark = [];
  const over = [rad([m.tittel], 'Tittel'), rad([m.typeNavn]), ...(m.ingress ? [rad([m.ingress])] : []), rad([]), ...(m.felt || []).map(([k, v]) => `<table:table-row>${celle(k, 'Fet')}${celle(v)}</table:table-row>`)];
  const utenTabell = m.seksjoner.filter((s) => !s.kolonner || !s.rader || !s.rader.length);
  for (const s of utenTabell) over.push(rad([]), rad([s.tittel], 'Fet'), ...(s.tekst ? [rad([s.tekst])] : []), ...(s.kolonner ? [rad([s.tom || 'Ingen.'])] : []));
  over.push(rad([]), rad([BUNNTEKST]), rad([m.hentet]), rad([lagetTekst(m)]));
  ark.push(`<table:table table:name="${escXml(arknavn('Rapport'))}">${kolonner([6, 16])}${over.join('')}</table:table>`);
  for (const s of m.seksjoner) {
    if (!s.kolonner || !s.rader || !s.rader.length) continue;
    const b = kolonnebredder(s.kolonner, s.rader, 1e9, 8.5, 8).map((x) => Math.min(14, Math.max(2.2, x / 28.35 * 1.15)));
    ark.push(`<table:table table:name="${escXml(arknavn(s.tittel))}">${kolonner(b)}<table:table-header-rows>${rad(s.kolonner, 'Hode')}</table:table-header-rows>${s.rader.map((r) => rad(r)).join('')}</table:table>`);
  }
  const innhold = `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-content ${ODF_NS} office:version="1.3"><office:automatic-styles>${kolStiler.join('')}`
    + '<style:style style:name="Hode" style:family="table-cell"><style:table-cell-properties fo:background-color="#e2eee8"/><style:text-properties fo:font-weight="bold"/></style:style>'
    + '<style:style style:name="Fet" style:family="table-cell"><style:text-properties fo:font-weight="bold"/></style:style>'
    + '<style:style style:name="Tittel" style:family="table-cell"><style:text-properties fo:font-weight="bold" fo:font-size="14pt"/></style:style>'
    + `</office:automatic-styles><office:body><office:spreadsheet>${ark.join('')}</office:spreadsheet></office:body></office:document-content>`;
  const stiler = `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-styles ${ODF_NS} office:version="1.3"><office:styles><style:default-style style:family="table-cell"><style:text-properties fo:language="nb" fo:country="NO"/></style:default-style></office:styles></office:document-styles>`;
  return zip([['mimetype', ODS_MIME], ['META-INF/manifest.xml', odfManifest(ODS_MIME)], ['content.xml', innhold], ['styles.xml', stiler], ['meta.xml', odfMeta(m)]], new Date(m.laget || Date.now()));
}

/** Lager filen for et format: { filnavn, data (bytes eller tekst), mime }. */
export function lagFil(m, format) {
  const f = FORMATER.find((x) => x.id === format);
  if (!f) throw new Error('Ukjent format: ' + format);
  const data = { pdf: tilPdf, docx: tilDocx, odt: tilOdt, ods: tilOds, html: tilHtml, md: tilMarkdown, csv: tilCsv }[format](m);
  return { filnavn: filnavnFor(m, f.ext), data, mime: f.mime };
}

/* ---------- bilder av kart og grafer ---------- */
const STILER_SVG = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'visibility', 'paint-order'];
const synligFarge = (c) => c && c !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(c);
/** Et SVG-bilde av det som vises i elementet: SVG-lagene kopieres med stilene lagt inn (CSS-variabler løst opp), og
 *  HTML-elementene (noder, merkelapper, temanavn) tegnes som rektangler og tekst på samme plass. Stiplede kanter blir
 *  stiplede, loddrett tekst (writing-mode) blir rotert tekst, og for elementene som passer med pseudo, tegnes også
 *  ::before og ::after (fylte rektangler, eller trekanter o.l. med clip-path: polygon(…)). */
export function svgFraElement(rot, { utelat = '', tittel = '', pseudo = '' } = {}) {
  const r0 = rot.getBoundingClientRect();
  const W = Math.max(1, Math.round(r0.width));
  const H = Math.max(1, Math.round(r0.height));
  const ut = [];
  const cs0 = getComputedStyle(rot);
  let bak = cs0.backgroundColor;
  for (let e = rot; !synligFarge(bak) && e; e = e.parentElement) bak = getComputedStyle(e).backgroundColor;
  ut.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="${synligFarge(bak) ? bak : '#ffffff'}"/>`);
  const rel = (r) => ({ x: r.left - r0.left, y: r.top - r0.top, w: r.width, h: r.height });
  const inlineSvg = (kilde) => {
    const kopi = kilde.cloneNode(true);
    const a = [kilde, ...kilde.querySelectorAll('*')];
    const b = [kopi, ...kopi.querySelectorAll('*')];
    a.forEach((el, i) => {
      const k = b[i];
      const cs = getComputedStyle(el);
      const stil = STILER_SVG.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(';');
      k.setAttribute('style', stil);
      for (const at of [...k.attributes]) if (/^(on|aria-|data-|role$|tabindex$|class$)/.test(at.name)) k.removeAttribute(at.name);
    });
    const r = rel(kilde.getBoundingClientRect());
    kopi.setAttribute('x', tall(r.x)); kopi.setAttribute('y', tall(r.y)); kopi.setAttribute('width', tall(r.w)); kopi.setAttribute('height', tall(r.h));
    kopi.setAttribute('overflow', 'visible');
    return new XMLSerializer().serializeToString(kopi).replace(/ xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, '');
  };
  const tekstNode = (node, cs) => {
    const s = node.textContent.replace(/\s+/g, ' ');
    if (!s.trim()) return;
    if (/^vertical/.test(cs.writingMode)) {
      // loddrett tekst: én rotert tekst midt i boksen, nedenfra og opp når den også er snudd (rotate(180deg)), ellers ovenfra
      const rng = document.createRange();
      rng.selectNodeContents(node);
      const r = rel(rng.getBoundingClientRect());
      if (!r.w || !r.h) return;
      const fs = parseFloat(cs.fontSize) || 12, snudd = /^matrix\(-1/.test(cs.transform);
      const x = r.x + r.w / 2 + (snudd ? fs * 0.35 : -fs * 0.35), y = snudd ? r.y + r.h : r.y;
      ut.push(`<text x="${tall(x)}" y="${tall(y)}" textLength="${tall(r.h)}" lengthAdjust="spacingAndGlyphs" transform="rotate(${snudd ? -90 : 90} ${tall(x)} ${tall(y)})" font-family="${escXml(cs.fontFamily)}" font-size="${tall(fs)}" font-weight="${cs.fontWeight}" font-style="${cs.fontStyle}" fill="${cs.color}">${escXml(s.trim())}</text>`);
      return;
    }
    const ord = [];
    const re = /\S+/g;
    let m;
    const rng = document.createRange();
    while ((m = re.exec(node.textContent))) {
      rng.setStart(node, m.index); rng.setEnd(node, m.index + m[0].length);
      const r = rng.getBoundingClientRect();
      if (!r.width) continue;
      if (rng.getClientRects().length < 2) { ord.push({ t: m[0], r: rel(r) }); continue; }
      // ordet er delt på to linjer (for eksempel etter en bindestrek): ett stykke per linje
      for (let i = m.index, fra = i, topp = null; i <= m.index + m[0].length; i++) {
        let y = null;
        if (i < m.index + m[0].length) { rng.setStart(node, i); rng.setEnd(node, i + 1); y = rng.getBoundingClientRect().top; }
        if (topp !== null && (y === null || Math.abs(y - topp) > 2)) { rng.setStart(node, fra); rng.setEnd(node, i); ord.push({ t: rng.toString(), r: rel(rng.getBoundingClientRect()) }); fra = i; }
        topp = y;
      }
    }
    const linjer = [];
    for (const o of ord) {
      const l = linjer.find((x) => Math.abs(x.y - o.r.y) < 2);
      if (l) l.ord.push(o); else linjer.push({ y: o.r.y, h: o.r.h, x: o.r.x, ord: [o] });
    }
    const fs = parseFloat(cs.fontSize) || 12;
    for (const l of linjer) {
      const tx = l.ord.map((o) => o.t).join(' ');
      // textLength: linjen blir like bred som i siden, også når bildet tegnes med en annen skrift (sidens nettskrift er ikke
      // med i bildet), så teksten ikke flyter inn i naboene
      const sist = l.ord[l.ord.length - 1].r, bredde = sist.x + sist.w - l.ord[0].r.x;
      const lengde = bredde > 0 ? ` textLength="${tall(bredde)}" lengthAdjust="spacingAndGlyphs"` : '';
      ut.push(`<text x="${tall(l.ord[0].r.x)}" y="${tall(l.y + l.h / 2 + fs * 0.35)}"${lengde} font-family="${escXml(cs.fontFamily)}" font-size="${tall(fs)}" font-weight="${cs.fontWeight}" font-style="${cs.fontStyle}" fill="${cs.color}"${cs.opacity !== '1' ? ` opacity="${cs.opacity}"` : ''}>${escXml(tx)}</text>`);
    }
  };
  const gaa = (el) => {
    if (utelat && el.matches(utelat)) return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return;
    if (el.tagName.toLowerCase() === 'svg') { ut.push(inlineSvg(el)); return; }
    const r = rel(el.getBoundingClientRect());
    if (r.w > 0 && r.h > 0 && el !== rot) {
      const fyll = synligFarge(cs.backgroundColor) ? cs.backgroundColor : null;
      const side = (s) => { const b = parseFloat(cs[`border${s}Width`]) || 0, st = cs[`border${s}Style`], f = cs[`border${s}Color`]; return b > 0 && st !== 'none' && st !== 'hidden' && synligFarge(f) ? b + ' ' + st + ' ' + f : ''; };
      const sider = ['Top', 'Right', 'Bottom', 'Left'].map(side), lik = sider.every((x) => x === sider[0]);
      let kb = parseFloat(cs.borderTopWidth) || 0;
      let kant = lik && sider[0] ? cs.borderTopColor : null;
      // kant som innvendig skygge (box-shadow: inset 0 0 0 1px …) uten egen kant: tegnes som kant
      const skygge = !kant && !sider.some(Boolean) ? /^(rgba?\([^)]*\)|#\w+)\s+0px\s+0px\s+0px\s+([\d.]+)px\s+inset$/.exec(cs.boxShadow || '') : null;
      if (skygge && synligFarge(skygge[1])) { kant = skygge[1]; kb = parseFloat(skygge[2]); }
      if (fyll || kant) {
        const rx = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, r.w / 2, r.h / 2);
        const strek = kant && cs.borderTopStyle === 'dashed' ? ` stroke-dasharray="${tall(kb * 3)} ${tall(kb * 2)}"` : kant && cs.borderTopStyle === 'dotted' ? ` stroke-dasharray="${tall(kb)} ${tall(kb)}"` : '';
        ut.push(`<rect x="${tall(r.x + kb / 2)}" y="${tall(r.y + kb / 2)}" width="${tall(Math.max(0, r.w - kb))}" height="${tall(Math.max(0, r.h - kb))}" rx="${tall(rx)}" fill="${fyll || 'none'}"${kant ? ` stroke="${kant}" stroke-width="${tall(kb)}"${strek}` : ''}${cs.opacity !== '1' ? ` opacity="${cs.opacity}"` : ''}/>`);
      }
      // omriss (for eksempel en valgt celle): rektangel utenfor kanten, med avstanden fra outline-offset
      const ob = parseFloat(cs.outlineWidth) || 0;
      if (ob > 0 && cs.outlineStyle !== 'none' && synligFarge(cs.outlineColor)) {
        const a = (parseFloat(cs.outlineOffset) || 0) + ob / 2;
        ut.push(`<rect x="${tall(r.x - a)}" y="${tall(r.y - a)}" width="${tall(r.w + 2 * a)}" height="${tall(r.h + 2 * a)}" rx="${tall(Math.min(parseFloat(cs.borderTopLeftRadius) || 0, r.w / 2) + a)}" fill="none" stroke="${cs.outlineColor}" stroke-width="${tall(ob)}"/>`);
      }
      // ulike kanter (for eksempel bare en linje øverst): én linje per side
      if (!lik) {
        ['Top', 'Right', 'Bottom', 'Left'].forEach((s, i) => {
          if (!sider[i]) return;
          const b = parseFloat(cs[`border${s}Width`]), h = b / 2;
          const [x1, y1, x2, y2] = [[r.x, r.y + h, r.x + r.w, r.y + h], [r.x + r.w - h, r.y, r.x + r.w - h, r.y + r.h], [r.x, r.y + r.h - h, r.x + r.w, r.y + r.h - h], [r.x + h, r.y, r.x + h, r.y + r.h]][i];
          ut.push(`<line x1="${tall(x1)}" y1="${tall(y1)}" x2="${tall(x2)}" y2="${tall(y2)}" stroke="${cs[`border${s}Color`]}" stroke-width="${tall(b)}"${cs[`border${s}Style`] === 'dashed' ? ` stroke-dasharray="${tall(b * 3)} ${tall(b * 2)}"` : ''}/>`);
        });
      }
    }
    for (const b of el.childNodes) {
      if (b.nodeType === 3) tekstNode(b, cs);
      else if (b.nodeType === 1) gaa(b);
    }
    if (pseudo && el !== rot && el.matches(pseudo)) for (const p of ['::before', '::after']) pseudoEl(el, cs, r, p);
  };
  // ::before og ::after (absolutt plassert, med bakgrunnsfarge): rektangel, eller mangekant når clip-path er polygon(…)
  const pseudoEl = (el, cs, r, hvilken) => {
    const p = getComputedStyle(el, hvilken);
    if (!p || p.content === 'none' || p.content === 'normal' || p.display === 'none' || !synligFarge(p.backgroundColor)) return;
    const w = parseFloat(p.width) || 0, h = parseFloat(p.height) || 0;
    if (!w || !h) return;
    const tall0 = (v) => (v === 'auto' || v === '' ? null : parseFloat(v));
    const bl = parseFloat(cs.borderLeftWidth) || 0, bt = parseFloat(cs.borderTopWidth) || 0, br = parseFloat(cs.borderRightWidth) || 0, bb = parseFloat(cs.borderBottomWidth) || 0;
    const L = tall0(p.left), Rt = tall0(p.right), T = tall0(p.top), B = tall0(p.bottom);
    const x = r.x + bl + (L != null ? L : Rt != null ? r.w - bl - br - Rt - w : 0);
    const y = r.y + bt + (T != null ? T : B != null ? r.h - bt - bb - B - h : 0);
    const m = /^polygon\((.*)\)$/.exec(p.clipPath || '');
    if (m) {
      const pk = m[1].replace(/^\s*(nonzero|evenodd)\s*,/, '').split(',').map((pt) => pt.trim().split(/\s+/).map((v, i) => (/%$/.test(v) ? parseFloat(v) / 100 * (i ? h : w) : parseFloat(v) || 0)));
      ut.push(`<polygon points="${pk.map(([a, b]) => tall(x + a) + ',' + tall(y + (b || 0))).join(' ')}" fill="${p.backgroundColor}"/>`);
    } else ut.push(`<rect x="${tall(x)}" y="${tall(y)}" width="${tall(w)}" height="${tall(h)}" fill="${p.backgroundColor}"/>`);
  };
  gaa(rot);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img">`
    + `<title>${escXml(tittel || 'tilganger.no')}</title><desc>${escXml(BUNNTEKST)}</desc><defs><clipPath id="ramme"><rect x="0" y="0" width="${W}" height="${H}"/></clipPath></defs><g clip-path="url(#ramme)">${ut.join('')}</g></svg>\n`;
}
/** PNG (bytes) av et SVG-bilde, tegnet på et lerret med dobbel oppløsning. */
export const pngFraSvg = async (svg, skala = 2) => (await bildeFraSvg(svg, skala, 'image/png')).bytes;
/** PDF (bytes) med et SVG-bilde på én A4-side, eller en lengre side når bildet er høyere. Teksten i bildet står som tittel. */
export async function pdfFraSvg(svg, tittel) {
  const { bytes, b, h } = await bildeFraSvg(svg, 3, 'image/jpeg');
  const marg = 36, bredde = PDF.b - 2 * marg, hoyde = bredde * h / b, side = Math.max(PDF.h, hoyde + 2 * marg);
  const strom = `q ${tall(bredde)} 0 0 ${tall(hoyde)} ${marg} ${tall(side - marg - hoyde)} cm /B Do Q`;
  const del = [], pos = [];
  let lengde = 0;
  const legg = (x) => { const d = typeof x === 'string' ? Uint8Array.from(x, (c) => c.charCodeAt(0) & 0xff) : x; del.push(d); lengde += d.length; };
  const objekt = (...inn) => { pos.push(lengde); legg(`${pos.length} 0 obj\n`); inn.forEach(legg); legg('\nendobj\n'); };
  legg('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  objekt(`<< /Type /Catalog /Pages 2 0 R /Lang (${document.documentElement.lang}) /ViewerPreferences << /DisplayDocTitle true >> >>`);
  objekt('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  objekt(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF.b} ${tall(side)}] /Resources << /XObject << /B 5 0 R >> >> /Contents 4 0 R >>`);
  objekt(`<< /Length ${strom.length} >>\nstream\n${strom}\nendstream`);
  objekt(`<< /Type /XObject /Subtype /Image /Width ${b} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`, bytes, '\nendstream');
  objekt(`<< /Title ${utf16Hex(tittel)} /Producer ${utf16Hex('tilganger.no')} /CreationDate (${pdfDato(new Date())}) >>`);
  const xref = lengde;
  legg(`xref\n0 ${pos.length + 1}\n0000000000 65535 f \n${pos.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${pos.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Uint8Array(await new Blob(del).arrayBuffer());
}
async function bildeFraSvg(svg, skala, mime) {
  const m = /width="(\d+)" height="(\d+)"/.exec(svg);
  const w = m ? Number(m[1]) : 1200;
  const h = m ? Number(m[2]) : 800;
  // svært store bilder (et stort tre i full størrelse): lavere oppløsning enn dobbel, så lerretet ikke blir for stort for nettleseren
  skala = Math.max(0.5, Math.min(skala, 16000 / Math.max(w, h), Math.sqrt(1.2e8 / Math.max(1, w * h))));
  const bilde = new Image();
  bilde.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await bilde.decode();
  const c = document.createElement('canvas');
  c.width = Math.round(w * skala); c.height = Math.round(h * skala);
  const g = c.getContext('2d');
  g.scale(skala, skala);
  g.drawImage(bilde, 0, 0, w, h);
  const blob = await new Promise((ok, feil) => c.toBlob((b) => (b ? ok(b) : feil(new Error('Kunne ikke lage PNG.'))), mime, 0.93));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), b: c.width, h: c.height };
}

/* ---------- nedlasting ---------- */
/** Laster ned en fil. Gir 'lagret', 'avslatt', 'opptatt' eller 'feil'. I testutgaven går det via tilkobling.js. */
export async function lastNedFil(filnavn, data, mime) {
  if (TESTUTGAVE_NEDLASTER) return TESTUTGAVE_NEDLASTER(filnavn, data, mime);
  try {
    const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: mime }));
    const a = Object.assign(document.createElement('a'), { href: url, download: filnavn, hidden: true });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return 'lagret';
  } catch { return 'feil'; }
}

/* ---------- utskriftsvisningen ---------- */
let aktiv = null;
/** Rapporten som vises nå (for testene). */
export const aktivModell = () => (aktiv ? aktiv.m : null);

function el(tag, attr = {}, ...barn) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attr)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
  }
  for (const b of barn.flat()) if (b !== null && b !== undefined && b !== false) e.append(b instanceof Node ? b : document.createTextNode(String(b)));
  return e;
}
const NED = '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4 V15 M7 10 L12 15 L17 10 M5 20 H19"></path></svg>';
const SKRIV = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M7 9 V3 H17 V9 M7 17 H4 V9 H20 V17 H17 M7 14 H17 V21 H7 Z"></path></svg>';
const MELD = { lagret: (f) => `${f} er lastet ned.`,
  reserve: (f) => `Prøvde å laste ned ${f} med en vanlig nedlastingslenke, som kan være blokkert her. Kommer det ingen fil, velg et annet format, for eksempel PDF eller Word.`, avslatt: () => 'Nedlastingen ble avbrutt.', opptatt: () => 'En nedlasting venter allerede på svar. Prøv igjen om litt.', feil: () => 'Kunne ikke laste ned filen.' };

export function lukkRapport() {
  if (!aktiv) return;
  const { rot, tilbake, vedTast, vedAdresse, inerte } = aktiv;
  aktiv = null;
  for (const e of inerte || []) e.inert = false;
  document.removeEventListener('keydown', vedTast, true);
  window.removeEventListener('hashchange', vedAdresse);
  window.removeEventListener('popstate', vedAdresse);
  rot.remove();
  document.documentElement.classList.remove('rapport-aapen');
  if (tilbake && tilbake.isConnected) tilbake.focus();
}

/**
 * Åpner utskriftsvisningen med knappene «Skriv ut / lagre som PDF» og nedlasting i alle formatene.
 * opt.bilde: () => element som PNG og SVG lages av (kart og grafer); opt.bildeNavn: tittel i bildet; opt.utelat og
 * opt.pseudo: se svgFraElement; opt.bildeOppsett: () => tilbakestill, gjør elementet klart (for eksempel full størrelse)
 * rett før bildet lages, og tilbakestill() setter det tilbake rett etterpå (i samme oppgave, så ingenting tegnes imellom).
 */
export function apneRapport(m, opt = {}) {
  lukkRapport();
  const tilbake = document.activeElement;
  const status = el('p', { class: 'rapport-status', id: 'rapport-status', role: 'status', 'aria-live': 'polite' });
  const sett = (t) => { status.textContent = t; };
  const knapp = (id, navn, tittel, onclick, ikon = NED, klasse = 'knapp sekundar liten') => {
    const b = el('button', { type: 'button', class: klasse, id, title: tittel, 'aria-label': tittel ? `${navn}: ${tittel}` : null, onclick });
    b.innerHTML = ikon; b.append(navn);
    return b;
  };
  const lastNed = async (filnavn, lag, mime, navn) => {
    sett(`Lager ${navn} …`);
    try {
      const data = await lag();
      const r = await lastNedFil(filnavn, data, mime);
      sett((MELD[r] || MELD.feil)(filnavn));
      if (aktiv) aktiv.sist = { filnavn, resultat: r };
    } catch (f) { sett('Kunne ikke lage filen. ' + (f && f.message ? f.message : '')); }
  };
  const filKnapper = FORMATER.map((f) => knapp('rapport-fil-' + f.id, f.navn, f.tittel, () => lastNed(filnavnFor(m, f.ext), () => lagFil(m, f.id).data, f.mime, f.navn)));
  const bildeKnapper = opt.bilde ? BILDEFORMATER.map((f) => knapp('rapport-bilde-' + f.id, f.navn, f.tittel, () => lastNed(filnavnFor(m, f.ext), async () => {
    const angre = opt.bildeOppsett ? opt.bildeOppsett() : null;
    let svg;
    try { svg = svgFraElement(opt.bilde(), { utelat: opt.utelat || '', pseudo: opt.pseudo || '', tittel: opt.bildeNavn || overlinje(m) }); } finally { if (typeof angre === 'function') angre(); }
    return f.id === 'svg' ? svg : pngFraSvg(svg);
  }, f.mime, f.navn))) : [];
  const skrivUt = knapp('rapport-skriv-ut', 'Skriv ut / lagre som PDF', '', () => {
    sett('Velg «Lagre som PDF» som skriver i utskriftsdialogen for å få en PDF-fil.');
    try { window.print(); } catch { sett('Utskrift er ikke tilgjengelig her. Last ned PDF-filen i stedet.'); }
  }, SKRIV, 'knapp liten');
  const lukk = el('button', { type: 'button', class: 'knapp sekundar liten rapport-lukk', id: 'rapport-lukk', onclick: lukkRapport }, 'Lukk');
  const verktoy = el('div', { class: 'rapport-verktoy' },
    el('div', { class: 'rapport-verktoy-topp' },
      el('div', {}, el('h2', { class: 'rapport-dialog-tittel', id: 'rapport-dialog-t', tabindex: '-1' }, 'Skriv ut og last ned'),
        el('p', { class: 'rapport-hjelp' }, `Rapport for ${m.typeNavn.toLowerCase()} «${m.tittel}». Under ser du utskriftsvisningen. Skriv den ut, lagre den som PDF fra utskriftsdialogen, eller last den ned i et av formatene.`)),
      lukk),
    el('div', { class: 'rapport-knapper' },
      el('div', { class: 'rapport-gruppe', role: 'group', 'aria-label': 'Utskrift' }, skrivUt),
      el('div', { class: 'rapport-gruppe', role: 'group', 'aria-labelledby': 'rapport-ned-t' }, el('span', { class: 'rapport-etikett', id: 'rapport-ned-t' }, 'Last ned'), ...filKnapper),
      bildeKnapper.length ? el('div', { class: 'rapport-gruppe', role: 'group', 'aria-labelledby': 'rapport-bilde-t' }, el('span', { class: 'rapport-etikett', id: 'rapport-bilde-t' }, opt.bildeEtikett || 'Bilde av kartet'), ...bildeKnapper) : null),
    NEDLASTING_MERKNAD ? el('p', { class: 'rapport-hjelp rapport-merknad', id: 'rapport-merknad' }, NEDLASTING_MERKNAD) : null,
    status);
  const art = el('article', { class: 'rapport-dok', id: 'rapport-dok', lang: 'nb', 'aria-label': overlinje(m) });
  art.innerHTML = htmlArtikkel(m); // alt i htmlArtikkel er escapet
  const rot = el('div', { class: 'rapport-visning', id: 'rapport-visning', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'rapport-dialog-t' },
    verktoy, el('div', { class: 'rapport-ark' }, art));
  const vedTast = (e) => {
    if (!aktiv) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); lukkRapport(); return; }
    if (e.key === 'Tab') {
      const f = [...rot.querySelectorAll('button:not([disabled]), [tabindex="-1"]#rapport-dialog-t')].filter((x) => x.tagName === 'BUTTON');
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (e.shiftKey && (i <= 0)) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  };
  // Tilbake i nettleseren (eller tilbake-gesten på mobil) og annen navigering lukker visningen, så den ikke blir stående
  // over en ny side. Fokus flyttes da ikke tilbake: siden under er byttet, og knappen som åpnet rapporten finnes ikke lenger.
  const vedAdresse = () => { if (aktiv && aktiv.rot === rot) { aktiv.tilbake = null; lukkRapport(); } };
  document.addEventListener('keydown', vedTast, true);
  window.addEventListener('hashchange', vedAdresse);
  window.addEventListener('popstate', vedAdresse);
  document.documentElement.classList.add('rapport-aapen');
  document.body.append(rot);
  // Resten av siden er utilgjengelig mens visningen er åpen (også for skjermlesere og Tab), som i en modal dialog.
  const inerte = [...document.body.children].filter((e) => e !== rot && !e.inert && !['SCRIPT', 'STYLE', 'LINK'].includes(e.tagName));
  for (const e of inerte) e.inert = true;
  aktiv = { m, rot, tilbake, vedTast, vedAdresse, inerte, sist: null };
  rot.querySelector('#rapport-dialog-t').focus();
  return rot;
}

/** Knappen «Skriv ut og last ned» (samme utseende overalt). lag: async () => åpner rapporten. */
export function rapportKnapp(lag, { id = 'rapport-knapp', klasse = 'knapp sekundar liten', tekst: t = 'Skriv ut og last ned' } = {}) {
  const b = el('button', { type: 'button', class: klasse + ' rapport-knapp', id, 'aria-haspopup': 'dialog' });
  b.innerHTML = SKRIV;
  b.append(t);
  b.addEventListener('click', async () => {
    b.disabled = true;
    b.setAttribute('aria-busy', 'true');
    try { await lag(); } finally { b.disabled = false; b.removeAttribute('aria-busy'); }
  });
  return b;
}
