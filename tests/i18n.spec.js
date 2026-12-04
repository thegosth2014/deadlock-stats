// Tests des langues : traductions complètes, détection de la langue du navigateur, changement de langue.
// Le navigateur est en allemand (de-DE) : sans réglage, le site doit s'afficher en allemand.
'use strict';
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { respond } = require('./mock-api');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'test-results', 'i18n-site');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
let server, siteUrl;

// Dictionnaires chargés comme dans main.js
function loadDicts() {
  const dicts = {};
  for (const f of fs.readdirSync(path.join(ROOT, 'renderer', 'lang'))) {
    if (/^[a-z]{2}\.js$/.test(f)) dicts[f.slice(0, 2)] = require(path.join(ROOT, 'renderer', 'lang', f));
  }
  return dicts;
}

test.describe('Traductions', () => {
  test('chaque langue proposée traduit tous les textes, avec les mêmes {variables}', () => {
    const { allKeys, SAME } = require('../tools/i18n-keys');
    const keys = allKeys();
    expect(keys.length).toBeGreaterThan(250);
    const dicts = loadDicts();
    const offered = Object.keys(dicts).filter((c) => c !== 'fr' && Object.keys(dicts[c]).length > 0);
    expect(offered).toEqual(expect.arrayContaining(['en', 'de']));
    for (const code of offered) {
      const d = dicts[code];
      const missing = keys.filter((k) => !new Set(SAME).has(k) && typeof d[k] !== 'string');
      expect(missing, `textes manquants en ${code}`).toEqual([]);
      for (const [k, v] of Object.entries(d)) {
        const vars = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
        expect(vars(v), `${code} : « ${k} »`).toBe(vars(k));
        expect(v.trim(), `${code} : « ${k} » vide`).not.toBe('');
      }
    }
  });

  test('une langue sans traduction n\'est pas proposée et la détection retombe sur l\'anglais', () => {
    const dicts = loadDicts();
    const saved = globalThis.I18N_DICT;
    globalThis.I18N_DICT = dicts;
    const p = require.resolve('../renderer/i18n.js');
    delete require.cache[p];
    try {
      const i18n = require(p);
      for (const c of i18n.UI_LANGS) expect(c === 'fr' || Object.keys(dicts[c] || {}).length > 0).toBe(true);
      expect(i18n.UI_LANGS).toEqual(expect.arrayContaining(['fr', 'en', 'de']));
      expect(i18n.detectLang(['de-AT', 'en'])).toBe('de');
      expect(i18n.detectLang(['fr-BE'])).toBe('fr');
      expect(i18n.detectLang(['ja-JP'])).toBe('en');
      const untranslated = Object.keys(i18n.LANGS).find((c) => !i18n.UI_LANGS.includes(c));
      if (untranslated) expect(i18n.detectLang([untranslated, 'de'])).toBe('de');
      i18n.setLang('de');
      expect(i18n.t('{n} matchs', { n: 3 })).toBe('3 Matches');
      expect(i18n.t('Texte inconnu')).toBe('Texte inconnu');
    } finally {
      globalThis.I18N_DICT = saved;
      delete require.cache[p];
    }
  });
});

test.describe('Site en allemand', () => {
  test.beforeAll(async () => {
    execFileSync(process.execPath, ['build-web.js'], { cwd: ROOT, env: { ...process.env, DEADSTATS_WEB_OUT: OUT } });
    server = http.createServer((req, res) => {
      const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
      const file = path.join(OUT, rel);
      if (!file.startsWith(OUT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    siteUrl = `http://127.0.0.1:${server.address().port}/`;
  });
  test.afterAll(() => server?.close());

  let assetLangs;
  test.beforeEach(async ({ page }) => {
    assetLangs = [];
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === '127.0.0.1') return route.continue();
      if (url.hostname === 'api.deadlock-api.com') {
        if (url.pathname.startsWith('/v1/assets/')) assetLangs.push(url.searchParams.get('language'));
        const r = respond(url.pathname + url.search);
        return route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body), headers: { 'Access-Control-Allow-Origin': '*' } });
      }
      return route.abort();
    });
    await page.goto(siteUrl);
    await page.locator('#searchInput').waitFor();
  });

  test('sans réglage, la langue du navigateur est utilisée (textes, noms du jeu)', async ({ page }) => {
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.locator('.site-intro h1')).toHaveText('Deadlock-Stats, Tierlist und Builds');
    await expect(page.locator('.site-nav a[href="#appli"]:not(.site-cta)')).toHaveText('Windows-App');
    await expect(page.locator('.site-nav .site-cta')).toHaveText('Herunterladen');
    await expect(page.locator('#siteLang')).toHaveValue('de');
    await expect(page).toHaveTitle(/Builds für Deadlock/);
    await expect.poll(() => assetLangs.length).toBeGreaterThan(0);
    expect(new Set(assetLangs)).toEqual(new Set(['german']));
    // Aucun reste de français dans le menu et le bouton principal
    const nav = await page.locator('.site-nav').innerText();
    expect(nav).not.toMatch(/Outils|Télécharger|Sur téléphone/);
  });

  test('la liste des langues ne propose que les langues traduites', async ({ page }) => {
    const options = await page.locator('#siteLang option').evaluateAll((os) => os.map((o) => o.value));
    expect(options).toEqual(expect.arrayContaining(['fr', 'en', 'de']));
    const dicts = loadDicts();
    for (const c of options) expect(c === 'fr' || Object.keys(dicts[c] || {}).length > 0).toBe(true);
  });

  test('changer de langue recharge la page traduite et le choix est gardé', async ({ page }) => {
    await Promise.all([page.waitForEvent('load'), page.locator('#siteLang').selectOption('en')]);
    await page.locator('#searchInput').waitFor();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('.site-nav .site-cta')).toHaveText('Download');
    await page.reload();
    await page.locator('#searchInput').waitFor();
    await expect(page.locator('#siteLang')).toHaveValue('en');
    await expect.poll(() => assetLangs.includes('english')).toBe(true);

    await Promise.all([page.waitForEvent('load'), page.locator('#siteLang').selectOption('fr')]);
    await page.locator('#searchInput').waitFor();
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await expect(page.locator('.site-nav .site-cta')).toHaveText('Télécharger');
  });
});

