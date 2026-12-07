// Génère les icônes du site installable (PWA), de l'appli Android et de la fiche Google Play
// à partir du logo « D » (même dessin que assets/icon-256.png). Rendu par Edge via Playwright.
//   node tools/make-icons.js
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');

const ROOT = path.join(__dirname, '..');
const TEAL = '#39c5bb';
const NIGHT = '#0d1a20';
const PINK = '#e12885';

// Logo rond : anneau turquoise, fond nuit, « D » turquoise
const round = (s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 256 256">
  <circle cx="128" cy="128" r="128" fill="${TEAL}"/><circle cx="128" cy="128" r="112" fill="${NIGHT}"/>
  <text x="128" y="129" text-anchor="middle" dominant-baseline="central" font-family="Segoe UI, Arial, sans-serif"
    font-weight="800" font-size="118" fill="${TEAL}">D</text></svg>`;
// Icône « maskable » / adaptative : fond plein, logo dans la zone sûre (80 % au centre)
const full = (s, scale = 0.62) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 256 256">
  <rect width="256" height="256" fill="${NIGHT}"/>
  <g transform="translate(128 128) scale(${scale}) translate(-128 -128)">
    <circle cx="128" cy="128" r="128" fill="${TEAL}"/><circle cx="128" cy="128" r="112" fill="${NIGHT}"/>
    <text x="128" y="129" text-anchor="middle" dominant-baseline="central" font-family="Segoe UI, Arial, sans-serif"
      font-weight="800" font-size="118" fill="${TEAL}">D</text></g></svg>`;
// Avant-plan seul de l'icône adaptative Android (fond transparent, logo dans les 66 dp centraux)
const fore = (s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 256 256">
  <g transform="translate(128 128) scale(0.5) translate(-128 -128)">
    <circle cx="128" cy="128" r="128" fill="${TEAL}"/><circle cx="128" cy="128" r="112" fill="${NIGHT}"/>
    <text x="128" y="129" text-anchor="middle" dominant-baseline="central" font-family="Segoe UI, Arial, sans-serif"
      font-weight="800" font-size="118" fill="${TEAL}">D</text></g></svg>`;
// Image de présentation Google Play (1024 × 500)
const feature = () => `<div style="width:1024px;height:500px;display:flex;align-items:center;gap:56px;padding:0 80px;box-sizing:border-box;
  font-family:Segoe UI,Arial,sans-serif;color:#e8f1f3;background:
  radial-gradient(700px 380px at 90% -60px, rgba(57,197,187,.35), transparent 70%),
  radial-gradient(520px 300px at -10% 110%, rgba(225,40,133,.22), transparent 70%), #091115">
  ${round(220)}
  <div><div style="font-size:64px;font-weight:800;letter-spacing:3px">DEADLOCK<span style="color:${TEAL}">STATS</span></div>
  <div style="font-size:30px;margin-top:14px;color:#b9c4c8">Profils joueurs · Tier list · Builds</div>
  <div style="font-size:22px;margin-top:22px;color:${PINK};font-weight:700">Stats Deadlock dans ta poche</div></div></div>`;

async function main() {
  const browser = await chromium.launch({ channel: 'msedge' });
  const page = await browser.newPage();
  async function shot(html, w, h, file, transparent = true) {
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(`<html><body style="margin:0;background:transparent">${html}</body></html>`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.locator('body > *').first().screenshot({ path: file, omitBackground: transparent });
  }
  const out = (f) => path.join(ROOT, f);
  // Site installable
  await shot(round(192), 192, 192, out('assets/mobile/icon-192.png'));
  await shot(round(512), 512, 512, out('assets/mobile/icon-512.png'));
  await shot(full(512), 512, 512, out('assets/mobile/icon-maskable-512.png'), false);
  // Google Play : icône 512 (sans transparence) et image de présentation
  await shot(full(512, 0.86), 512, 512, out('assets/mobile/play-icon-512.png'), false);
  await shot(feature(), 1024, 500, out('assets/mobile/play-feature-1024x500.png'), false);

  // Microsoft Store (paquet MSIX d'electron-builder : build/appx/). Fond transparent, la couleur
  // de la tuile vient de « backgroundColor » dans package.json.
  const tile = (w, h, k) => `<div style="width:${w}px;height:${h}px;display:flex;align-items:center;justify-content:center">${round(Math.round(Math.min(w, h) * k))}</div>`;
  for (const [name, w, h, k] of [
    ['StoreLogo', 50, 50, 1], ['Square44x44Logo', 44, 44, 1], ['SmallTile', 71, 71, 0.8],
    ['Square150x150Logo', 150, 150, 0.66], ['LargeTile', 310, 310, 0.66], ['Wide310x150Logo', 310, 150, 0.66],
  ]) {
    await shot(tile(w, h, k), w, h, out(`build/appx/${name}.png`));
    await shot(tile(w * 2, h * 2, k), w * 2, h * 2, out(`build/appx/${name}.scale-200.png`));
  }

  // Icônes Android (si le projet android/ existe)
  const res = out('android/app/src/main/res');
  if (fs.existsSync(res)) {
    const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
    for (const [d, k] of Object.entries(dens)) {
      const dir = path.join(res, `mipmap-${d}`);
      await shot(round(48 * k), 48 * k, 48 * k, path.join(dir, 'ic_launcher_round.png'));
      await shot(full(48 * k, 0.86), 48 * k, 48 * k, path.join(dir, 'ic_launcher.png'), false);
      await shot(fore(108 * k), 108 * k, 108 * k, path.join(dir, 'ic_launcher_foreground.png'));
    }
    // Fond de l'icône adaptative et de l'écran de démarrage
    const bg = path.join(res, 'values', 'ic_launcher_background.xml');
    fs.writeFileSync(bg, `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${NIGHT}</color>\n</resources>\n`);
    // Écrans de démarrage : logo centré sur fond nuit
    for (const dir of fs.readdirSync(res).filter((n) => n.startsWith('drawable'))) {
      const f = path.join(res, dir, 'splash.png');
      if (!fs.existsSync(f)) continue;
      const { w, h } = pngSize(f);
      const s = Math.round(Math.min(w, h) * 0.3);
      await shot(`<div style="width:${w}px;height:${h}px;background:${NIGHT};display:flex;align-items:center;justify-content:center">${round(s)}</div>`, w, h, f, false);
    }
  }
  await browser.close();
  console.log('Icônes générées');
}
function pngSize(f) {
  const b = fs.readFileSync(f);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}
main().catch((e) => { console.error(e); process.exit(1); });
