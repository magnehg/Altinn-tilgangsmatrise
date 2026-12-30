#!/usr/bin/env node
/**
 * Henter logoene til tjenesteeierne fra Altinns register og lager assets/logo/<eier>.png og assets/logoer.js.
 *   node verktoy/hent-logoer.js
 * Kobles på organisasjonsnummer. Tom luft rundt logoen skjæres bort. Har eieren både symbol (emblem) og logo, brukes
 * symbolet når det er omtrent kvadratisk, ellers den av de to som er minst bred.
 * shortcut: kjøres for hånd, så nye tjenesteeiere vises uten logo til neste kjøring; legg den i datahentingen hvis det blir mange.
 */
'use strict';
const fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const NAV = path.join(__dirname, '..'), UT = path.join(NAV, 'assets', 'logo'), BRED = 1.7;
const hent = (url) => { try { return execFileSync('curl', ['-sSf', '--max-time', '30', url], { maxBuffer: 2e7, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } };

(async () => {
  const orgs = Object.values(JSON.parse(hent('https://altinncdn.no/orgs/altinn-orgs.json')).orgs);
  const eiere = JSON.parse(fs.readFileSync(path.join(NAV, 'data', 'eiere.json'), 'utf8'));
  const b = await chromium.launch(), p = await b.newPage(), logoer = {}, bilder = {};
  const tegn = async (url) => {
    const fil = url && url.startsWith('https://altinncdn.no/') && hent(url);
    if (!fil) return null;
    return p.evaluate(async (src) => {
      const i = new Image(); i.src = src; await i.decode();
      const lerret = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.imageSmoothingQuality = 'high'; return [c, x]; };
      const f = Math.min(1600 / i.width, 800 / i.height), W = Math.round(i.width * f), H = Math.round(i.height * f), [c, x] = lerret(W, H);
      x.drawImage(i, 0, 0, W, H);
      const d = x.getImageData(0, 0, W, H).data;
      let x0 = W, y0 = H, x1 = -1, y1 = -1;
      for (let k = 0; k < d.length; k += 4) if (Math.min(d[k], d[k + 1], d[k + 2]) < 243) { const u = (k / 4) % W, v = Math.floor(k / 4 / W); x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); }
      if (x1 < 0) return null;
      const w = x1 - x0 + 1, h = y1 - y0 + 1, g = Math.min(1, 360 / w, 128 / h), [n, y] = lerret(Math.round(w * g), Math.round(h * g)); // dobbelt av største visning
      y.drawImage(c, x0, y0, w, h, 0, 0, n.width, n.height);
      return [w / h, n.toDataURL('image/png').split(',')[1]];
    }, `data:${url.endsWith('.svg') ? 'image/svg+xml' : 'image/png'};base64,${fil.toString('base64')}`);
  };
  const uten = [];
  for (const e of eiere) {
    const treff = orgs.filter((o) => o.orgnr && o.orgnr === e.orgnr && (o.emblem || o.logo))[0];
    const [symbol, logo] = treff ? [await tegn(treff.emblem), await tegn(treff.logo)] : [];
    const valgt = symbol && (!logo || symbol[0] <= BRED || symbol[0] <= logo[0]) ? symbol : logo;
    if (!valgt) { uten.push(e.navn); continue; }
    logoer[e.id] = valgt[0] > BRED ? 1 : 0;
    bilder[e.id] = Buffer.from(valgt[1], 'base64');
  }
  await b.close();
  fs.rmSync(UT, { recursive: true, force: true }); fs.mkdirSync(UT);
  for (const [id, fil] of Object.entries(bilder)) fs.writeFileSync(path.join(UT, id + '.png'), fil);
  fs.writeFileSync(path.join(NAV, 'assets', 'logoer.js'), `/** Tjenesteeierne som har logo i assets/logo/, og om den er bred (1). Lages av verktoy/hent-logoer.js. */\nexport const LOGOER = ${JSON.stringify(logoer, null, 1).replace(/"/g, "'")};\n`);
  console.log(`${Object.keys(logoer).length} logoer. Uten: ${uten.join(', ')}`);
})();
