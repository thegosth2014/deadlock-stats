// Tests e2e « téléphone » (écran de Pixel 7) :
//  - le site installable (PWA) : manifeste, service worker, hors connexion, bouton Installer,
//    liens Google Play / APK ;
//  - l'appli Android (build --app, celle que Capacitor embarque) : interface seule, sans
//    pages de présentation, avec l'historique et les fiches d'items qui marchent au doigt.
'use strict';
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { respond } = require('./mock-api');
const { defineHistoryTests } = require('./history.cases');
const { defineItemTests } = require('./items.cases');

const ROOT = path.join(__dirname, '..');
const BASE = path.join(ROOT, 'test-results', 'mobile');
const APK = 'https://github.com/thegosth2014/deadlock-stats/releases/download/v9.9.9/Deadlock-Stats-9.9.9.apk';
const PLAY = 'https://play.google.com/store/apps/details?id=io.github.thegosth2014.deadlockstats';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

const build = (dir, env = {}, args = []) => execFileSync(process.execPath, ['build-web.js', ...args],
  { cwd: ROOT, stdio: 'pipe', env: { ...process.env, DEADSTATS_DOWNLOAD_URL: '', DEADSTATS_APK_URL: '', DEADSTATS_PLAY_URL: '', ...env, DEADSTATS_WEB_OUT: path.join(BASE, dir) } });

let server, origin;
test.beforeAll(async () => {
  fs.rmSync(BASE, { recursive: true, force: true });
  build('site', { DEADSTATS_APK_URL: APK, DEADSTATS_PLAY_URL: PLAY }); // site avec Google Play + APK
  build('plain');                                                    // site sans appli publiée
  build('app', {}, ['--app']);                                       // appli Android
  server = http.createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '');
    if (!rel || rel.endsWith('/')) rel += 'index.html';
    const file = path.join(BASE, rel);
    if (!file.startsWith(BASE) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  origin = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(() => server?.close());

// API simulée pour la page ET le service worker (context.route voit les deux)
test.beforeEach(async ({ context }) => {
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1') return route.continue();
    if (url.hostname === 'api.deadlock-api.com') {
      const r = respond(url.pathname + url.search);
      if (r.delay) await new Promise((ok) => setTimeout(ok, r.delay));
      return route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body), headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    return route.abort();
  });
});

async function open(page, dir) {
  await page.goto(`${origin}/${dir}/`);
  await page.locator('#searchInput').waitFor();
}
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
// Lu par Playwright et pas par la page : la CSP du site n'autorise fetch() que vers l'API
const pngSize = async (page, url) => {
  const r = await page.request.get(new URL(url, page.url()).href);
  const b = await r.body();
  return { ok: r.ok(), w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
};

test.describe('Site installable (PWA)', () => {
  test('manifeste valide : nom, plein écran, icônes 192, 512 et masquable aux bonnes tailles', async ({ page }) => {
    await open(page, 'site');
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    const m = await (await page.request.get(new URL(href, page.url()).href)).json();
    expect(m).toMatchObject({ name: 'Deadlock Stats', display: 'standalone', start_url: './?source=pwa', scope: './', lang: 'fr' });
    const purposes = m.icons.map((i) => i.purpose).sort();
    expect(purposes).toEqual(['any', 'any', 'maskable']);
    for (const icon of m.icons) {
      const s = await pngSize(page, icon.src);
      expect(s.ok).toBe(true);
      expect(`${s.w}x${s.h}`).toBe(icon.sizes);
    }
    expect(await page.locator('link[rel="apple-touch-icon"]').getAttribute('href')).toBe('icon-192.png');
  });

  test('service worker actif, un seul cache, et le site s\'ouvre hors connexion', async ({ page, context }) => {
    await open(page, 'site');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.locator('#searchInput').waitFor();
    expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    const caches = await page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('deadstats-')));
    expect(caches).toHaveLength(1);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('#searchInput')).toBeVisible();
    await expect(page.locator('.tabs [data-tab="heroes"]')).toBeVisible();
    await context.setOffline(false);
  });

  test('l\'appli Android n\'enregistre pas de service worker (fichiers déjà dans l\'appli)', async ({ page }) => {
    await open(page, 'app');
    await page.waitForTimeout(500);
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  });

  test('bouton Installer : caché tant que le navigateur ne propose rien', async ({ page }) => {
    await open(page, 'site');
    await expect(page.locator('#pwaInstall')).toBeHidden();
    await expect(page.locator('#phoneHint')).toContainText('Android');
  });

  test('bouton Installer : apparaît quand le navigateur le propose, ouvre la fenêtre une seule fois', async ({ page }) => {
    await open(page, 'site');
    await page.evaluate(() => {
      window.__prompts = 0;
      const e = new Event('beforeinstallprompt', { cancelable: true });
      e.prompt = () => { window.__prompts++; return Promise.resolve(); };
      e.userChoice = Promise.resolve({ outcome: 'accepted' });
      window.__defaultPrevented = () => e.defaultPrevented;
      window.dispatchEvent(e);
    });
    expect(await page.evaluate(() => window.__defaultPrevented())).toBe(true); // pas la mini-barre du navigateur
    const btn = page.locator('#pwaInstall');
    await expect(btn).toBeVisible();
    await btn.tap();
    await expect(btn).toBeHidden();
    await page.evaluate(() => document.getElementById('pwaInstall').click()); // 2e clic : rien
    expect(await page.evaluate(() => window.__prompts)).toBe(1);
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(page.locator('#phoneHint')).toContainText('Appli installée');
  });

  test('fenêtre d\'installation qui échoue : pas d\'erreur, le site reste utilisable', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await open(page, 'site');
    await page.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true });
      e.prompt = () => { throw new Error('déjà affichée'); };
      e.userChoice = new Promise(() => {});
      window.dispatchEvent(e);
    });
    await page.locator('#pwaInstall').tap();
    await expect(page.locator('#pwaInstall')).toBeHidden();
    await expect(page.locator('#searchInput')).toBeEditable();
    expect(errors).toEqual([]);
  });

  test('déjà installé (ouvert en appli) : la section « Sur ton téléphone » disparaît', async ({ page }) => {
    await page.addInitScript(() => {
      const mm = window.matchMedia.bind(window);
      window.matchMedia = (q) => (q.includes('display-mode: standalone') ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : mm(q));
    });
    await open(page, 'site');
    await expect(page.locator('#telephone')).toBeHidden();
    await expect(page.locator('.site-nav a[href="#telephone"]')).toBeHidden();
  });

  test('iPhone : explique « Partager > Sur l\'écran d\'accueil »', async ({ browser }) => {
    const ctx = await browser.newContext({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block',
    });
    await ctx.route('https://**', (r) => r.abort());
    const page = await ctx.newPage();
    await page.goto(`${origin}/site/`);
    await expect(page.locator('#phoneHint')).toContainText('Partager');
    await ctx.close();
  });

  test('liens Google Play puis APK quand l\'appli est publiée', async ({ page }) => {
    await open(page, 'site');
    const links = page.locator('#telephone .phone-actions a');
    await expect(links).toHaveCount(2);
    expect(await links.nth(0).getAttribute('href')).toBe(PLAY);
    expect(await links.nth(1).getAttribute('href')).toBe(APK);
    await expect(page.locator('#telephone')).toContainText('Android 7 ou plus récent');
    await page.locator('.site-nav a[href="#telephone"]').tap();
    await expect(page.locator('#telephone h2')).toBeInViewport();
  });

  test('sans appli publiée : ni lien Google Play ni APK, seulement l\'installation du site', async ({ page }) => {
    await open(page, 'plain');
    await expect(page.locator('#telephone .phone-actions a')).toHaveCount(0);
    await expect(page.locator('#telephone #pwaInstall')).toHaveCount(1);
    expect(await page.content()).not.toContain('{{');
    await expect(page.locator('#telephone')).not.toContainText('APK');
  });

  test('adresses Google Play ou APK invalides : la construction du site refuse', () => {
    expect(() => build('bad', { DEADSTATS_PLAY_URL: 'https://evil.example.test/app' })).toThrow();
    expect(() => build('bad', { DEADSTATS_APK_URL: 'http://example.test/app.apk' })).toThrow();
    expect(() => build('bad', { DEADSTATS_PLAY_URL: 'javascript:alert(1)' })).toThrow();
  });

  test('section Windows : bouton Microsoft Store (fiche Lockstats) à côté du téléchargement', async ({ page }) => {
    await open(page, 'site');
    const store = page.locator('#appli #storeLink');
    await expect(store).toHaveText('Obtenir sur le Microsoft Store');
    expect(await store.getAttribute('href')).toBe('https://apps.microsoft.com/detail/9NH2LC4JJFN2');
    expect(await store.getAttribute('rel')).toContain('noopener');
    await expect(page.locator('#appli')).toContainText("l'appli s'appelle Lockstats");
  });

  test('site sur téléphone : rien ne déborde sur le côté', async ({ page }) => {
    await open(page, 'site');
    expect(await noSideScroll(page)).toBe(true);
  });
});

test.describe('Appli Android — écran', () => {
  test('interface seule : ni en-tête du site, ni présentation, ni installation', async ({ page }) => {
    await open(page, 'app');
    await expect(page.locator('body')).toHaveClass(/\bapp\b/);
    for (const sel of ['.site-top', '.site-intro', '#telephone', '#appli', '.site-faq', 'link[rel="manifest"]', 'script[src="pwa.js"]']) {
      await expect(page.locator(sel)).toHaveCount(0);
    }
    await expect(page.locator('.app-foot')).toContainText(`v${require('../package.json').version}`);
    expect(await page.locator('meta[name="viewport"]').getAttribute('content')).toContain('viewport-fit=cover');
  });

  test('pas de bouton de mise à jour Windows ni de réglages de l\'overlay', async ({ page }) => {
    await open(page, 'app');
    await page.locator('[data-tab="settings"]').tap();
    await expect(page.locator('#updateBtn')).toBeHidden();
    await expect(page.locator('#updateBar')).toBeHidden();
  });

  test('« Contacter le support » : e-mail prérempli avec la version et « Android »', async ({ page }) => {
    await open(page, 'app');
    // Comme dans Capacitor ; l'ouverture de l'appli mail est remplacée par un relevé de l'adresse
    await page.evaluate(() => {
      window.Capacitor = { isNativePlatform: () => true };
      window.dl.openSupport = async (u) => { window.__mail = u; return true; };
    });
    await page.locator('[data-tab="settings"]').tap();
    await expect(page.locator('#supportBtn')).toBeVisible();
    await expect(page.locator('#supportAddr')).toHaveText('deadlockstatssupport@gmail.com');
    await page.locator('#supportBtn').tap();
    await expect.poll(() => page.evaluate(() => window.__mail || '')).toContain('mailto:deadlockstatssupport@gmail.com?');
    const body = decodeURIComponent(await page.evaluate(() => window.__mail));
    expect(body).toContain('Deadlock Stats ' + require('../package.json').version);
    expect(body).toContain('Plateforme : Android');
  });

  test('marge de la barre d\'état fournie par Capacitor (--safe-area-inset-top)', async ({ page }) => {
    await open(page, 'app');
    await page.evaluate(() => document.documentElement.style.setProperty('--safe-area-inset-top', '32px'));
    expect(await page.evaluate(() => getComputedStyle(document.body).paddingTop)).toBe('32px');
  });

  for (const tab of ['player', 'live', 'heroes', 'builds', 'settings']) {
    test(`onglet ${tab} : rien ne déborde sur le côté (412 px)`, async ({ page }) => {
      await open(page, 'app');
      await page.locator(`[data-tab="${tab}"]`).tap();
      await page.waitForTimeout(400);
      expect(await noSideScroll(page)).toBe(true);
    });
  }

  test('petit téléphone (360 px) : onglets visibles et rien ne déborde', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await open(page, 'app');
    for (const tab of ['player', 'live', 'heroes', 'builds', 'settings']) await expect(page.locator(`[data-tab="${tab}"]`)).toBeInViewport();
    expect(await noSideScroll(page)).toBe(true);
  });
});

// L'historique et les fiches d'items, rejoués dans l'appli Android
let state = {};
test.describe('Appli Android — historique de recherche', () => {
  test.beforeEach(async ({ page }) => {
    await open(page, 'app');
    state = { page, restart: async () => { await page.reload(); await page.locator('#searchInput').waitFor(); } };
  });
  defineHistoryTests(() => state);
});
test.describe('Appli Android — fiche des items', () => {
  test.beforeEach(async ({ page }) => {
    await open(page, 'app');
    state = { page, restart: async () => { await page.reload(); await page.locator('#searchInput').waitFor(); } };
  });
  defineItemTests(() => state);
});

test.describe('Mesure d\'audience (GoatCounter)', () => {
  // Exécute web/stats.js avec une fausse page, et renvoie l'adresse du pixel (ou null si rien n'est compté)
  const runStats = (page, { host = 'thegosth2014.github.io', dnt = null, app = false, referrer = '' } = {}) =>
    page.evaluate(({ code, host, dnt, app, referrer }) => {
      let sent = null;
      class FakeImage { set src(v) { sent = v; } }
      const fake = {
        location: { hostname: host, host, pathname: '/deadlock-stats/' },
        navigator: { doNotTrack: dnt },
        document: { referrer, title: 'Deadlock Stats', body: { classList: { contains: (c) => app && c === 'app' } } },
        screen: { width: 1920, height: 1080 },
        window: { devicePixelRatio: 1 },
      };
      new Function('location', 'navigator', 'document', 'screen', 'window', 'Image', code)(
        fake.location, fake.navigator, fake.document, fake.screen, fake.window, FakeImage);
      return sent;
    }, { code: fs.readFileSync(path.join(BASE, 'site', 'stats.js'), 'utf8'), host, dnt, app, referrer });

  test('site : un pixel par page vue, sans cookie, avec page, écran et site d\'origine', async ({ page }) => {
    await open(page, 'site');
    await expect(page.locator('script[src="stats.js"]')).toHaveCount(1);
    const url = new URL(await runStats(page, { referrer: 'https://www.google.com/' }));
    expect(url.origin + url.pathname).toBe('https://deadlock-stats.goatcounter.com/count');
    expect(url.searchParams.get('p')).toBe('/deadlock-stats/');
    expect(url.searchParams.get('s')).toBe('1920,1080,1');
    expect(url.searchParams.get('r')).toBe('https://www.google.com/');
  });

  test('rien n\'est compté : Do Not Track, hors du site publié (tests, aperçu), ou dans l\'appli', async ({ page }) => {
    await open(page, 'site');
    expect(await runStats(page, { dnt: '1' })).toBeNull();
    expect(await runStats(page, { host: '127.0.0.1' })).toBeNull();
    expect(await runStats(page, { app: true })).toBeNull();
  });

  test('appli Android : pas de mesure d\'audience du tout', async ({ page }) => {
    await open(page, 'app');
    await expect(page.locator('script[src="stats.js"]')).toHaveCount(0);
  });

  test('site en local : aucune requête vers GoatCounter', async ({ page }) => {
    const hits = [];
    page.on('request', (r) => { if (r.url().includes('goatcounter')) hits.push(r.url()); });
    await open(page, 'site');
    await page.waitForTimeout(500);
    expect(hits).toEqual([]);
  });
});
