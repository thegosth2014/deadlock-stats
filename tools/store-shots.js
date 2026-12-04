// Captures d'écran pour la fiche Google Play (téléphone, 1080 × 1920), prises dans l'appli
// Android (mobile-www) avec les vraies données de deadlock-api.com.
//   npm run build:app && node tools/store-shots.js
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');

const ROOT = path.join(__dirname, '..');
const WWW = path.join(ROOT, 'mobile-www');
const OUT = path.join(ROOT, 'assets', 'mobile', 'store');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

(async () => {
  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.join(WWW, rel);
    if (!file.startsWith(WWW) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${server.address().port}/`;
  fs.mkdirSync(OUT, { recursive: true });

  const browser = await chromium.launch({ channel: 'msedge' });
  // 411 × 731 px à 2,625 = 1079 × 1919 : format 9:16 accepté par Google Play
  const ctx = await browser.newContext({ viewport: { width: 411, height: 731 }, deviceScaleFactor: 2.627, isMobile: true, hasTouch: true, locale: 'fr-FR' });
  const page = await ctx.newPage();
  const shot = async (name) => { await page.waitForTimeout(1200); await page.screenshot({ path: path.join(OUT, name) }); console.log(name); };
  const tab = async (t) => { await page.locator(`[data-tab="${t}"]`).tap(); await page.waitForLoadState('networkidle'); };

  await page.goto(url);
  await page.waitForLoadState('networkidle');
  await tab('heroes');
  await page.locator('#heroesView tr, #heroesView .hero-row').nth(3).waitFor({ timeout: 30000 }).catch(() => {});
  await shot('1-tier-list.png');

  await tab('builds');
  await shot('2-builds.png');

  const item = page.locator('.item[data-item]').first();
  if (await item.count()) {
    await item.tap();
    await page.locator('#itemPop').waitFor({ timeout: 10000 }).catch(() => {});
    await shot('3-fiche-item.png');
    await page.keyboard.press('Escape');
  }

  await tab('player');
  await shot('4-joueur.png');
  await browser.close();
  server.close();
})().catch((e) => { console.error(e); process.exit(1); });
