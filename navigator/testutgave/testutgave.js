/* tilganger.no, testutgaven – oppstart. Vanlig skript (ikke modul) som lastes før assets/app.js.
 *
 * Kobler om fetch for stier som begynner på api/ (relativt til siden): lese-API-et svares av api-lokal.js
 * (porten av api/index.php) og Egne roller av roller-lokal.js (lagring i claude.ai). Alt annet går
 * uendret til nettet. Starter deretter «Rediger tekster» (assets/tekster.js) med lagring i claude.ai. */
(function () {
  'use strict';
  var skript = document.currentScript;
  var assets = new URL('.', skript ? skript.src : document.baseURI + 'assets/');
  var basis = new URL('.', document.baseURI);
  var opprinnelig = window.fetch.bind(window);
  window.__navigatorFetch = opprinnelig;
  var moduler = {};
  function modul(navn) {
    if (!moduler[navn]) {
      moduler[navn] = import(new URL(navn, assets).href);
      moduler[navn].catch(function () { delete moduler[navn]; });
    }
    return moduler[navn];
  }
  window.__navigatorModul = modul;

  function apiSti(input) {
    var url;
    try { url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, document.baseURI); } catch (e) { return null; }
    if (url.origin !== basis.origin || url.pathname.indexOf(basis.pathname + 'api/') !== 0 && url.pathname !== basis.pathname + 'api') return null;
    return { sti: url.pathname.slice(basis.pathname.length + 3).replace(/^\//, ''), qs: url.search.replace(/^\?/, '') };
  }
  function hoderSomObjekt(h) {
    var ut = {};
    if (!h) return ut;
    if (typeof Headers !== 'undefined' && h instanceof Headers) { h.forEach(function (v, k) { ut[k] = v; }); return ut; }
    Object.keys(h).forEach(function (k) { ut[k] = h[k]; });
    return ut;
  }

  window.fetch = function (input, init) {
    var a = apiSti(input);
    if (!a) return opprinnelig(input, init);
    init = init || {};
    var metode = String(init.method || (input && input.method) || 'GET').toUpperCase();
    var forste = a.sti.split('/')[0];
    var rolle = ['konto', 'arbeidsomrade', 'delt', 'innlegg', 'tilbakemelding', 'eposter'].indexOf(forste) >= 0;
    var svar = rolle
      ? modul('roller-lokal.js').then(function (m) { return m.svar(a.sti, a.qs, metode, hoderSomObjekt(init.headers), init.body); })
        .then(function (s) { return new Response(metode === 'HEAD' ? null : s.tekst, { status: s.status, headers: s.hoder }); })
      : modul('api-lokal.js').then(function (m) { return m.nettleserApi().svar(a.sti, a.qs, metode); })
        .then(function (s) {
          return new Response(metode === 'HEAD' ? null : s.json, { status: s.status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
        });
    return svar.catch(function (e) {
      console.error('tilganger.no (testutgaven):', e);
      return new Response(JSON.stringify({ feil: 'Fikk ikke hentet dataene. Last siden på nytt.', status: 503 }), { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    });
  };

  // Bare eieren av artefakten kan skrive (regelen for «tekster» er write: owner).
  function lagring(t) {
    return {
      kanSkrive: !!t.db && t.eier === true,
      lagre: function (nokkel, doc) {
        var d = t.db.doc('tekster/' + nokkel);
        return (doc ? d.set(Object.assign({ av: t.id || null }, doc)) : d.delete()).catch(function (e) {
          throw new Error(e && e.code === 'invalid_argument' ? 'Bare eieren av nettstedet kan endre tekster.' : 'Kunne ikke lagre. Prøv igjen.');
        });
      },
      lytt: function (fn) {
        if (!t.db) return;
        try {
          t.db.collection('tekster').onSnapshot(function (s) {
            fn(Object.fromEntries(s.docs.map(function (d) { return [d.id, d.data()]; })));
          }, function () { /* ikke tilgjengelig: originaltekstene står */ });
        } catch (e) { /* */ }
      },
    };
  }
  function start() {
    Promise.all([modul('tekster.js'), modul('tilkobling.js')]).then(function (m) { return m[0].start(m[1].kobleTil().then(lagring)); })
      .catch(function (e) { console.error('tilganger.no (testutgaven):', e); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
