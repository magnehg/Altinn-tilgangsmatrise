/* tilganger.no – besøksdrevet oppdatering, klientdelen (serveren: api/oppfrisk.php; se README, «Besøksdrevet
 * oppdatering»).
 *
 * Når siden er lastet og i ro, ser skriptet hvor gamle dataene er (meta.generert fra /api/meta, med samme adresse som
 * app.js alt har hentet, så svaret kommer fra nettleserens hurtigbuffer), og sender høyst én
 * navigator.sendBeacon('api/oppfrisk') per økt (sessionStorage) når de er eldre enn 12 timer. Serveren avgjør resten:
 * er besøksdrevet oppdatering av (standard), modus samlet, dataene ferske nok eller forrige trinn for nylig, svarer den
 * 204 uten å gjøre noe. sendBeacon venter ikke på svaret og holder ikke siden igjen, heller ikke når serveren
 * (CGI uten fastcgi_finish_request) først svarer når trinnet er ferdig.
 *
 * Ingenting vises, ingenting skrives i konsollen, og ingen feil slipper ut. Testutgaven (statisk, uten PHP) laster ikke
 * dette skriptet; skulle den gjøre det, stopper skriptet selv.
 */
(function () {
  'use strict';
  var NOKKEL = 'navigator-oppfrisk';
  // Mappen nettstedet ligger i: siden kan ha en adresse som /pakke/x, så «api/» alene ville pekt feil.
  var ROT = document.currentScript ? new URL('../', document.currentScript.src).pathname : '';
  // ms: yngre data gir ingen beacon. Et billig forfilter (en beacon kan ikke lese svaret). Pingen holder
  // dataene oppdatert hver time; besøkene er reserven når den har stoppet. Når en runde pågår, er dataene
  // fortsatt de gamle (byttet skjer først når runden er ferdig), så øktene fortsetter å sende til runden er ferdig.
  var MIN_ALDER = 12 * 3600 * 1000;

  function kanSende() {
    try {
      if (!navigator.sendBeacon || !window.fetch || sessionStorage.getItem(NOKKEL)) return false;
    } catch (e) {
      return false; // ingen sessionStorage (personvernmodus o.l.): heller ingen sending
    }
    if (!/^https?:$/.test(location.protocol)) return false;
    return !document.querySelector('script[src$="testutgave.js"]');
  }

  function metaAdresse() {
    // Samme adresse som app.js bruker for forsiden (api('meta') med filteret «Data for»), så svaret er bufret.
    var f = null;
    try { f = localStorage.getItem('navigator-for'); } catch (e) { /* */ }
    return ROT + 'api/meta' + (f === 'person' || f === 'virksomhet' ? '?for=' + f : '');
  }

  function sjekk() {
    if (!kanSende()) return;
    fetch(metaAdresse(), { headers: { Accept: 'application/json' }, cache: 'force-cache', credentials: 'same-origin' })
      .then(function (svar) { return svar.ok ? svar.json() : null; })
      .then(function (m) {
        var t = m ? Date.parse(m.generert || m.hentet || '') : NaN;
        if (!(t > 0) || Date.now() - t < MIN_ALDER || !kanSende()) return;
        try { sessionStorage.setItem(NOKKEL, String(Date.now())); } catch (e) { return; }
        try { navigator.sendBeacon(ROT + 'api/oppfrisk'); } catch (e) { /* */ }
      })
      .catch(function () { /* nettfeil: prøv ved neste økt */ });
  }

  function iRo() {
    if (window.requestIdleCallback) window.requestIdleCallback(sjekk, { timeout: 10000 });
    else window.setTimeout(sjekk, 3000);
  }

  if (!kanSende()) return;
  if (document.readyState === 'complete') iRo();
  else window.addEventListener('load', iRo, { once: true });
})();
