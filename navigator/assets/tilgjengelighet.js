/* tilganger.no – #/tilgjengelighet: tilgjengelighetserklæringen. Lastes av app.js første gang siden åpnes.
 * Mønsteret er uustatus.no. Endres en status etter en ny test, endres den her, sammen med versjonen og datoen nederst. */

const svg = (d, strek = 2) => `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strek}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const INFO = svg('<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M12 11.5v4.5M12 8v.01"/>', 1.8);
const STATUS = {
  ok: ['Bestått', svg('<circle cx="12" cy="12" r="9"/><path d="M8 12.2 L11 15.2 L16.2 9"/>')],
  nei: ['Ikke bestått', svg('<path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z"/><path d="M9 9l6 6M15 9l-6 6"/>')],
  ip: ['Ikke prøvd', svg('<circle cx="12" cy="12" r="9" stroke-dasharray="3.6 3.47"/><path d="M12 7.5V12.5L15 14.5"/>')],
  ir: ['Ikke relevant', svg('<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>')],
};
const INGEN_LYD = 'Nettstedet har ikke lyd eller video.';
/** [nummer, navn, nivå, status (uten = bestått), merknad]. Nummeret i RETTET gir lenken til bruddet. */
const KRAV = [
  ['Prinsipp 1. Mulig å oppfatte', [
    ['1.1.1', 'Ikke-tekstlig innhold', 'A'],
    ['1.2.1', 'Bare lyd og bare video (forhåndsinnspilt)', 'A', 'ir', INGEN_LYD],
    ['1.2.2', 'Teksting (forhåndsinnspilt)', 'A', 'ir', INGEN_LYD],
    ['1.2.5', 'Synstolking (forhåndsinnspilt)', 'AA', 'ir', INGEN_LYD],
    ['1.3.1', 'Informasjon og relasjoner', 'A'],
    ['1.3.2', 'Meningsfylt rekkefølge', 'A'],
    ['1.3.3', 'Sensoriske egenskaper', 'A'],
    ['1.3.4', 'Visningsretning', 'AA'],
    ['1.3.5', 'Identifiser formål med inndata', 'AA'],
    ['1.4.1', 'Bruk av farge', 'A'],
    ['1.4.2', 'Styring av lyd', 'A', 'ir', INGEN_LYD],
    ['1.4.3', 'Kontrast (minimum)', 'AA'],
    ['1.4.4', 'Endring av tekststørrelse', 'AA'],
    ['1.4.5', 'Bilder av tekst', 'AA'],
    ['1.4.10', 'Dynamisk tilpasning (Reflow)', 'AA'],
    ['1.4.11', 'Kontrast for ikke-tekstlig innhold', 'AA'],
    ['1.4.12', 'Tekstavstand', 'AA'],
    ['1.4.13', 'Pekerfølsomt innhold eller innhold ved tastaturfokus', 'AA'],
  ]],
  ['Prinsipp 2. Mulig å betjene', [
    ['2.1.1', 'Tastatur', 'A', 'ip', 'Mangler prøving i Safari. På smal skjerm må tabellen i endringsloggen rulles sidelengs, og det er usikkert om Safari lar deg gjøre det med tastatur. I Chromium virker det.'],
    ['2.1.2', 'Ingen tastaturfelle', 'A'],
    ['2.1.4', 'Hurtigtaster som består av ett tegn', 'A', 'ir', 'Nettstedet har ingen slike hurtigtaster.'],
    ['2.2.1', 'Justerbar hastighet', 'A'],
    ['2.2.2', 'Pause, stopp, skjul', 'A'],
    ['2.3.1', 'Terskelverdi på maksimalt tre glimt', 'A'],
    ['2.4.1', 'Hoppe over blokker', 'A'],
    ['2.4.2', 'Sidetitler', 'A'],
    ['2.4.3', 'Fokusrekkefølge', 'A'],
    ['2.4.4', 'Formål med lenke (i kontekst)', 'A'],
    ['2.4.5', 'Flere måter', 'AA'],
    ['2.4.6', 'Overskrifter og ledetekster', 'AA'],
    ['2.4.7', 'Synlig fokus', 'AA'],
    ['2.5.1', 'Pekerbevegelser', 'A'],
    ['2.5.2', 'Pekeravbrytelse', 'A'],
    ['2.5.3', 'Ledetekst i navn', 'A'],
    ['2.5.4', 'Bevegelsesaktivering', 'A', 'ir', 'Ingenting styres ved å riste eller vippe enheten.'],
  ]],
  ['Prinsipp 3. Forståelig', [
    ['3.1.1', 'Språk på siden', 'A'],
    ['3.1.2', 'Språk på deler av innhold', 'AA'],
    ['3.2.1', 'Fokus', 'A'],
    ['3.2.2', 'Inndata', 'A'],
    ['3.2.3', 'Konsekvent navigering', 'AA'],
    ['3.2.4', 'Konsekvent identifikasjon', 'AA'],
    ['3.3.1', 'Identifikasjon av feil', 'A'],
    ['3.3.2', 'Ledetekster eller instruksjoner', 'A'],
    ['3.3.3', 'Forslag ved feil', 'AA'],
    ['3.3.4', 'Forhindring av feil (juridiske feil, økonomiske feil, datafeil)', 'AA'],
  ]],
  ['Prinsipp 4. Robust', [
    ['4.1.1', 'Parsing (oppdeling)', 'A'],
    ['4.1.2', 'Navn, rolle, verdi', 'A'],
    ['4.1.3', 'Statusbeskjeder', 'AA', 'ip', 'Mangler prøving med skjermleser. Meldingene er kodet slik at de skal leses opp, men vi har ikke hørt at de blir det.'],
  ]],
];
const NYE = [
  ['2.4.11', 'Fokus ikke skjult (minimum)', 'AA'],
  ['2.5.7', 'Dra-bevegelser', 'AA'],
  ['2.5.8', 'Størrelse på trykkflate (minimum)', 'AA'],
  ['3.2.6', 'Konsekvent hjelp', 'A'],
  ['3.3.7', 'Overflødig inntasting', 'A'],
  ['3.3.8', 'Tilgjengelig autentisering (minimum)', 'AA'],
];
/** Bruddene som er rettet: [hva som skjedde, hvor, hvem det rammet, hva som er rettet, bildene: [fil, høyde før, høyde etter, bredde, alt før, alt etter]] */
const RETTET = {
  '1.4.12': ['Noe tekst ble kuttet når leseren økte avstanden mellom bokstaver og ord.',
    ['Antall tjenester på siden «Status på pakkene», på pc.', 'Navnet på fullmaktsområdet under «Gis også av» på pakkesidene.', 'Beskrivelsen av en tjeneste i detaljkortet. Der manglet knappen «Les hele beskrivelsen» når det var avstanden som gjorde teksten for lang.'],
    'Deg som øker tekstavstanden for å lese lettere, for eksempel ved nedsatt syn eller dysleksi. Med vanlig avstand var det ikke noe problem.',
    'Tallene og områdenavnene får den plassen de trenger, og knappen kommer når teksten blir kuttet.',
    ['1412', 182, 230, 1060, '«Status på pakkene» med økt tekstavstand. Teksten «76 av 279 tjenester» er kuttet på slutten.', 'Samme rad etter rettingen. Hele teksten «76 av 279 tjenester» vises.']],
  '2.4.3': ['Knappen du nettopp hadde brukt, forsvant, og tastaturet mistet plassen sin på siden.',
    ['«Merk alle som lest», både under bjellen og på siden Varsler.', '«Godta» og «Avslå» på en invitasjon.', 'Det gjaldt bare deg som er innlogget.'],
    'Deg som bruker tastatur eller skjermleser. Du måtte begynne øverst på siden igjen.',
    'Fokus flyttes til varslene, eller til neste knapp i toppfeltet når bjellen forsvinner. «Merk alle som lest» gir også beskjed om at varslene er lest.'],
  '3.1.2': ['Noe tekst sto på bokmål uten å være oversatt eller merket som norsk.',
    ['Feltet «E-postadresse» ved innlogging og tilbakemelding på engelsk.', 'Eksemplene på e-poster vi sender, på engelsk og nynorsk.', 'Handlinger og detaljer i endringsloggen i arbeidsområdet, på engelsk og nynorsk.'],
    'Deg som bruker skjermleser. Norsk tekst kunne bli lest opp med engelsk uttale.',
    'Feltet er oversatt. E-posteksemplene og endringsloggen er fortsatt på bokmål, men er merket som norsk.',
    ['312', 220, 220, 840, 'Skjemaet på engelsk med den norske ledeteksten «E-postadresse».', 'Samme felt etter rettingen, med ledeteksten «Email address».']],
  '2.5.8': ['To lenker sto for tett: 22 piksler fra midten av den ene til midten av den andre. Kravet er 24.',
    ['Tjenesten og tjenesteeieren i listen på siden Endringer, målt på engelsk på pc.'],
    'Deg som skjelver på hånden eller har vansker med å treffe små mål. Du kunne åpne feil lenke.',
    'Det er litt mer luft mellom lenkene, på alle språk.'],
};

const merke = (s, tekst = STATUS[s][0]) => `<span class="st st-${s}">${STATUS[s][1]}${tekst}</span>`;
const liste = (krav) => `<ul class="sjekk">${krav.map(([nr, navn, niva, s = 'ok', merknad]) => `<li data-s="${s}"><span class="nr">${nr}</span><span class="hva">${navn} <span class="niv">(Nivå ${niva})</span>${
  merknad ? `<small>${merknad}</small>` : ''}${RETTET[nr] ? `<small>Hadde brudd til og med versjon 0.34.3. <button type="button" class="k-mer" data-brudd="${nr}">Se hva som ble rettet<span class="skjult"> på krav ${nr}</span></button></small>` : ''}</span>${merke(s)}</li>`).join('')}</ul>`;
const ALLE = KRAV.flatMap(([, l]) => l);
const viser = (n) => `Viser ${n} av ${ALLE.length} krav.`;
const navnPaa = (nr) => [...ALLE, ...NYE].find((k) => k[0] === nr);

/** @returns {[string, string]} Tittelen og innholdet. x: hjelperne fra app.js. */
export function erklaering({ rot, nyttVinduLenke }) {
  const antall = (s) => ALLE.filter((k) => (k[3] || 'ok') === s).length;
  const brudd = (nr) => {
    const [hva, hvor, hvem, rettet, bilder] = RETTET[nr];
    const bilde = (tekst, fil, hoyde, alt) => `<figure><figcaption>${tekst}</figcaption><img src="${rot}assets/uu/${fil}-${bilder[0]}.png" width="${bilder[3]}" height="${hoyde}" alt="${alt}"></figure>`;
    return `<section class="uu-boks brudd" id="b-${nr}" tabindex="-1" aria-labelledby="bt-${nr}"><h3 id="bt-${nr}"><span class="nr">${nr}</span> <span>${navnPaa(nr)[1]} (Nivå ${navnPaa(nr)[2]})</span> ${merke('ok', 'Rettet i 0.34.4')}</h3>
<dl><dt>Hva som skjedde</dt><dd>${hva}</dd><dt>Hvor</dt><dd><ul>${hvor.map((t) => `<li>${t}</li>`).join('')}</ul></dd><dt>Hvem det rammet</dt><dd>${hvem}</dd><dt>Hva som er rettet</dt><dd>${rettet}</dd></dl>${
  bilder ? `<div class="par">${bilde('Før', 'for', bilder[1], bilder[4])}${bilde('Etter', 'etter', bilder[2], bilder[5])}</div>` : ''}</section>`;
  };
  return ['Tilgjengelighetserklæring', `<div class="uu-boks uu-fakta"><dl>
<div><dt>Denne erklæringen gjelder nettstedet:</dt> <dd>tilganger.no</dd></div>
<div><dt>Ansvarlig for nettstedet:</dt> <dd>Magne Haagen Grøtting, som privatperson</dd></div>
</dl>
<div class="uu-merk">${INFO}<p>Erklæringen er laget frivillig av et privat nettsted. Den er ikke registrert hos eller kontrollert av Tilsynet for universell utforming av ikt.</p></div>
<p>Selv om nettstedet drives av en privatperson, har vi som mål å oppfylle alle krav til tilgjengelighet som stilles til offentlige nettsteder.</p></div>
<h2 class="stor">I hvilken grad er nettstedet i samsvar med kravene til universell utforming?</h2>
<div class="uu-status">${STATUS.ip[1]}<div><p>Vi kjenner <strong>ingen brudd</strong> på de 48 kravene i regelverket for offentlige nettsteder.</p>
<p><strong>To</strong> av kravene er ikke ferdig prøvd. Vi kan derfor ikke si at nettstedet er helt i samsvar.</p>
<p>Vurderingen gjelder versjon 0.34.4.</p></div></div>
<h2 class="stor">Sjekkliste for de 48 kravene</h2>
<p>Kravene er hentet fra ${nyttVinduLenke('https://www.uutilsynet.no/fremtidig-regelverk/wcag-21-standarden/140', 'WCAG 2.1, nivå A og AA')}.</p>
<div class="filt" role="group" aria-label="Vis krav etter status"><button type="button" data-v="" aria-pressed="true"><strong>${ALLE.length}</strong><span>Alle krav</span></button>${
  Object.entries(STATUS).map(([s, [navn, ikon]]) => `<button type="button" data-v="${s}" aria-pressed="false" class="st-${s}">${ikon}<strong>${antall(s)}</strong><span>${navn}</span></button>`).join('')}</div>
<p class="antall" role="status">${viser(ALLE.length)}</p>
<div class="uu-liste">${KRAV.map(([p, l]) => `<div><h3 class="pr">${p}</h3>${liste(l)}</div>`).join('')}</div>
<h2 class="stor">Brudd vi har rettet</h2>
<p>Målingen av versjon 0.34.2 fant brudd på tre av de 48 kravene. De er rettet i versjon 0.34.4 og målt på nytt.</p>
${['1.4.12', '2.4.3', '3.1.2'].map(brudd).join('\n')}
<h2 class="stor">Nye krav i WCAG 2.2</h2>
<p>Disse seks kravene er ikke en del av de 48. Vi har prøvd dem i tillegg, og fant og rettet ett brudd.</p>
${liste(NYE)}
${brudd('2.5.8')}
<section class="uu-boks"><h2>Meld gjerne fra om brudd på kravene</h2>
<p>Vi ønsker tilbakemelding fra brukerne.</p>
<ul><li>Har du oppdaget feil og mangler knyttet til universell utforming av nettstedet?</li><li>Trenger du alternativ til innhold som ikke er universelt utformet?</li><li>Har du innspill til forbedringer av nettstedet?</li></ul>
<p>Skriv til oss i skjemaet <a href="#/tilbakemelding">Gi tilbakemelding</a>.</p></section>
<section class="uu-boks"><h2>Klage</h2>
<p>Diskrimineringsnemnda behandler klager om brudd på regelverket. Nemnda forklarer ${nyttVinduLenke('https://diskrimineringsnemnda.no/for-klager', 'hvordan du klager')} på nettstedet sitt.</p>
<p>Det er ikke avklart om regelverket gjelder for tilganger.no, som drives av en privatperson.</p></section>
<h2 class="stor">Test og vurdering av nettstedet</h2>
<p>Vi har selv testet og vurdert nettstedet. Testen ble gjort 1. januar 2027 på en kopi av versjon 0.34.4, i nettleseren Chromium.</p>
<ul>
<li><strong>Målt med verktøy:</strong> 64 adresser som dekker sidetypene, på pc og mobil, i fire fargetemaer og tre språk. Ikke alle kombinasjoner er målt.</li>
<li><strong>Undersøkt i tillegg:</strong> tastatur, synlig fokus, dialoger, skjemaer, feilmeldinger, forstørret tekst, tekstavstand og smal skjerm. Dette er stikkprøver, ikke en fullstendig manuell kontroll.</li>
<li><strong>Ikke prøvd:</strong> skjermlesere, ekte telefoner, Firefox, Safari, innlogging med Google, Microsoft og Facebook, og filer du laster ned.</li>
</ul>
<p>«Bestått» betyr at vi ikke fant brudd i det vi undersøkte. Det kan finnes brudd vi ikke har oppdaget.</p>
<h2 class="stor">Arbeid med universell utforming av ikt</h2>
<p>Nettstedet testes regelmessig for tilgjengelighet under utviklingen, med automatiske tester ved hver endring. En fullstendig manuell kontroll vil bli foretatt.</p>
<p>Under Innstillinger kan du slå på «Ekstra tilgjengelig visning». Den viser tekst ved ikonene og velger temaet Høy kontrast.</p>
<h2 class="stor">Om erklæringen</h2>
<p>Erklæringen ble opprettet 1. januar 2027 og er sist oppdatert samme dag.</p>`];
}

/** Filteret over sjekklisten og lenkene til bruddene. */
export function kobleErklaering(rot) {
  const status = rot.querySelector('.antall');
  rot.addEventListener('click', (e) => {
    const hopp = e.target.closest('[data-brudd]');
    if (hopp) {
      const b = document.getElementById(`b-${hopp.dataset.brudd}`);
      b.focus({ preventScroll: true });
      b.scrollIntoView();
    }
    const knapp = e.target.closest('.filt button');
    if (!knapp) return;
    const s = knapp.dataset.v;
    for (const k of knapp.parentElement.children) k.setAttribute('aria-pressed', k === knapp);
    let n = 0;
    for (const del of rot.querySelectorAll('.uu-liste > div')) {
      const rader = [...del.querySelectorAll('li')];
      for (const r of rader) r.hidden = !!s && r.dataset.s !== s;
      const vist = rader.filter((r) => !r.hidden).length;
      del.hidden = !vist;
      n += vist;
    }
    status.textContent = viser(n);
  });
}
