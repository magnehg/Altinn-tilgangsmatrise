#!/usr/bin/env node
/**
 * Lager assets/delingsbilde.png (1200 × 630, vises når noen deler lenken på LinkedIn, Facebook o.l.) av forsiden.
 *   node verktoy/lag-delingsbilde.js http://127.0.0.1:9638
 * Øk ?v= i og:image i index.html etterpå: tjenestene husker det gamle bildet på adressen.
 */
'use strict';
const path = require('path'), { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1300, height: 683 }, deviceScaleFactor: 2 });
  await p.goto(process.argv[2] + '/'); await p.waitForSelector('nav.forside-snarveier');
  // mindre luft rundt søkefeltet, så begge radene med ruter får plass, og ingenting halvt under dem
  await p.addStyleTag({ content: '.forside-topp { padding: 30px 0 40px !important; } #samtykke, #forside-rest > :not(nav) { display: none !important; }' });
  await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(1000);
  const stort = (await p.screenshot()).toString('base64');
  await p.setViewportSize({ width: 1200, height: 630 });
  const ut = await p.evaluate(async (src) => {
    const i = new Image(); i.src = 'data:image/png;base64,' + src; await i.decode();
    const c = document.createElement('canvas'); c.width = 1200; c.height = 630;
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(i, 0, 0, 1200, 630);
    return c.toDataURL('image/png').split(',')[1];
  }, stort);
  require('fs').writeFileSync(path.join(__dirname, '../assets/delingsbilde.png'), Buffer.from(ut, 'base64'));
  await b.close();
})();
