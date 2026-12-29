/** Finner synlig tekst som ligger rett på bakgrunnsbildet, altså uten et element med (nesten) tett bakgrunn rundt seg. Gir en liste med stier. */
const tekstUtenFlate = (side) => side.evaluate(() => {
  const alfa = (f) => { const m = /(?:rgba\(.*,|\/)\s*([\d.]+)\)$/.exec(f); return f === 'transparent' ? 0 : m ? +m[1] : 1; };
  const navn = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + [...e.classList].map((k) => '.' + k).join('');
  const ut = new Set(), g = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = g.nextNode(); n; n = g.nextNode()) {
    const e = n.parentElement;
    if (!n.textContent.trim() || e.closest('script, style, noscript, .skjult') || !e.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    let a = e; const sti = [];
    while (a !== document.body && a && alfa(getComputedStyle(a).backgroundColor) < 0.8 && getComputedStyle(a).backgroundImage === 'none' && getComputedStyle(a).borderImageSource === 'none') { sti.push(navn(a)); a = a.parentElement; }
    if (a === document.body) ut.add(sti.slice(0, 5).reverse().join(' > '));
  }
  return [...ut];
});
module.exports = { tekstUtenFlate };
