// Captures d'écran pour la fiche Microsoft Store (1920 × 1080), en français, anglais et allemand.
// Sur le Store, l'appli s'appelle « Lockstats » : les captures montrent ce nom.
// L'overlay Windows est lancé avec les vraies données de deadlock-api.com, puis chaque capture est
// posée sur un fond aux couleurs de l'appli avec une phrase de présentation.
//   node tools/store-shots-desktop.js   → assets/store-windows/<langue>/*.png
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron, chromium } = require('@playwright/test');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'assets', 'store-windows');
const TEAL = '#39c5bb';

const TEXT = {
  fr: { tier: ['Tier list des héros', 'Winrate, pickrate et KDA, de S à D, par rang et par période.'],
        builds: ['Builds et conseiller', 'Les meilleurs items de ton héros, du début à la fin de partie.'],
        item: ['Fiche de chaque item', 'Un clic sur un item affiche sa description complète.'],
        player: ['Profil de n\'importe quel joueur', 'Rang, winrate, héros joués et historique de toutes ses parties.'] },
  en: { tier: ['Hero tier list', 'Winrate, pickrate and KDA, from S to D, by rank and period.'],
        builds: ['Builds and advisor', 'The best items for your hero, from early to late game.'],
        item: ['Every item explained', 'Click an item to see its full description.'],
        player: ['Any player\'s profile', 'Rank, winrate, heroes played and their full match history.'] },
  de: { tier: ['Helden-Tierlist', 'Winrate, Pickrate und KDA, von S bis D, nach Rang und Zeitraum.'],
        builds: ['Builds und Berater', 'Die besten Items für deinen Helden, vom Early bis zum Late Game.'],
        item: ['Jedes Item erklärt', 'Ein Klick auf ein Item zeigt seine komplette Beschreibung.'],
        player: ['Profil jedes Spielers', 'Rang, Winrate, gespielte Helden und die komplette Match-Historie.'] },
};

async function captureApp(lang, dir) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'deadstats-shots-'));
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({
    uiLanguage: lang, autoAccount: false, autoShowOnGame: false, autoRecap: false, startHidden: false,
    screenRead: false, animations: false, opacity: 1, bounds: { x: 40, y: 40, width: 520, height: 900 },
  }));
  const app = await _electron.launch({ args: [ROOT], env: { ...process.env, DEADSTATS_USER_DATA: userData, DEADSTATS_NO_EXTERNAL: '1', DEADSTATS_STORE: '1' } }); // version Store : nom « Lockstats »
  const page = await app.firstWindow();
  await page.locator('#searchInput').waitFor();
  const shots = {};
  const shot = async (name) => { await page.waitForTimeout(1500); shots[name] = path.join(dir, `raw-${name}.png`); await page.screenshot({ path: shots[name] }); };
  const tab = (t) => page.locator(`[data-tab="${t}"]`).click();

  await tab('heroes');
  await page.locator('#heroesView .hero-row, #heroesView tr').nth(5).waitFor({ timeout: 30000 }).catch(() => {});
  await shot('tier');

  await tab('builds');
  const sel = page.locator('#heroSelect');
  const opts = await sel.locator('option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean));
  if (opts.length) { await sel.selectOption(opts[Math.min(5, opts.length - 1)]); }
  await page.locator('#buildsView .item[data-item], #buildsView .build').first().waitFor({ timeout: 30000 }).catch(() => {});
  await shot('builds');

  const item = page.locator('.item[data-item]').first();
  if (await item.count()) {
    await item.click();
    await page.locator('#itemPop').waitFor({ timeout: 10000 }).catch(() => {});
    await shot('item');
    await page.keyboard.press('Escape');
  }
  await app.close();
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch { /* verrouillé */ }
  return shots;
}

async function compose(browser, lang, shots, dir) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const order = ['tier', 'builds', 'item'].filter((k) => shots[k]);
  for (const [i, k] of order.entries()) {
    const [title, sub] = TEXT[lang][k];
    const img = fs.readFileSync(shots[k]).toString('base64');
    await page.setContent(`<html><body style="margin:0">
      <div style="width:1920px;height:1080px;display:flex;align-items:center;gap:110px;padding:0 140px;box-sizing:border-box;
        font-family:Segoe UI,Arial,sans-serif;color:#e8f1f3;background:
        radial-gradient(900px 520px at 85% -80px, rgba(57,197,187,.30), transparent 70%),
        radial-gradient(700px 420px at -5% 110%, rgba(225,40,133,.20), transparent 70%), #091115">
        <div style="flex:1">
          <div style="font-size:30px;font-weight:800;letter-spacing:3px">LOCK<span style="color:${TEAL}">STATS</span></div>
          <div style="font-size:76px;font-weight:800;line-height:1.05;margin-top:36px">${title}</div>
          <div style="font-size:34px;color:#b9c4c8;margin-top:28px;line-height:1.35">${sub}</div>
        </div>
        <img src="data:image/png;base64,${img}" style="height:960px;border-radius:14px;box-shadow:0 30px 80px rgba(0,0,0,.6),0 0 0 1px rgba(57,197,187,.35)">
      </div></body></html>`);
    const file = path.join(dir, `${i + 1}-${k}.png`);
    await page.screenshot({ path: file });
    console.log(path.relative(ROOT, file));
  }
  await page.close();
  for (const f of Object.values(shots)) fs.rmSync(f, { force: true });
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge' });
  for (const lang of Object.keys(TEXT)) {
    const dir = path.join(OUT, lang);
    fs.mkdirSync(dir, { recursive: true });
    const shots = await captureApp(lang, dir);
    await compose(browser, lang, shots, dir);
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
