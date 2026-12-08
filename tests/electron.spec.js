// Tests e2e de l'overlay (appli Electron), avec l'API simulée sur un serveur local
// et des réglages isolés : l'overlay que tu utilises au quotidien n'est pas touché.
'use strict';
const { test, expect, _electron } = require('@playwright/test');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { respond } = require('./mock-api');
const { defineHistoryTests } = require('./history.cases');
const { defineItemTests } = require('./items.cases');
const { defineUpdateTests } = require('./update.cases');

const ROOT = path.join(__dirname, '..');
let server, apiUrl;
// « Dernière release GitHub » simulée (sur /gh/latest) : 404 par défaut, aucun bandeau de mise à jour
const NO_RELEASE = { status: 404, body: { message: 'Not Found' } };
let ghRelease = NO_RELEASE;

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const r = req.url === '/gh/latest' ? { delay: 0, ...ghRelease } : respond(req.url);
    setTimeout(() => {
      res.writeHead(r.status, { 'Content-Type': 'application/json' });
      res.end(r.raw !== undefined ? r.raw : JSON.stringify(r.body));
    }, r.delay);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  apiUrl = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(() => server?.close());

// Ferme l'appli tout de suite (app.exit), sans attendre la détection du jeu ni l'icône
// près de l'horloge ; tue le processus s'il traîne, pour ne laisser aucune fenêtre ouverte.
async function quit(app) {
  if (!app) return;
  const proc = app.process();
  const exited = new Promise((ok) => (proc.exitCode !== null ? ok() : proc.once('exit', ok)));
  app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
  await Promise.race([exited, new Promise((ok) => setTimeout(ok, 5000))]);
  if (proc.exitCode === null) proc.kill();
}

let state = {};
async function launch(userData, extraEnv = {}) {
  const app = await _electron.launch({
    args: [ROOT],
    env: {
      ...process.env, DEADSTATS_API_URL: apiUrl, DEADSTATS_USER_DATA: userData,
      DEADSTATS_UPDATE_URL: apiUrl + '/gh/latest', DEADSTATS_NO_EXTERNAL: '1', ...extraEnv,
    },
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.locator('#searchInput').waitFor();
  return { app, page };
}

test.beforeEach(async () => {
  ghRelease = NO_RELEASE;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'deadstats-e2e-'));
  // Pas de compte Steam détecté ni de détection du jeu : l'appli ne dépend que de l'API simulée
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({
    uiLanguage: 'fr', autoAccount: false, autoShowOnGame: false, autoRecap: false, startHidden: false, screenRead: false,
  }));
  state = { userData, ...(await launch(userData)) };
  state.restart = async (extraEnv) => {
    await quit(state.app);
    Object.assign(state, await launch(userData, extraEnv));
  };
});
test.afterEach(async () => {
  await quit(state.app);
  // Dossier temporaire : parfois encore verrouillé par Windows juste après la fermeture, on n'insiste pas
  try { fs.rmSync(state.userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* sera nettoyé par Windows */ }
});

test.describe('Overlay — historique de recherche', () => {
  defineHistoryTests(() => state);
});

test.describe('Overlay — fiche des items', () => {
  defineItemTests(() => state);
});

test.describe('Overlay — mise à jour', () => {
  defineUpdateTests(() => state, (r) => { ghRelease = r; });
});

test.describe('Overlay — version Microsoft Store', () => {
  test('le Store gère les mises à jour : ni bandeau ni bouton, même si GitHub a une version plus récente', async () => {
    const next = require('../package.json').version.split('.').map((n, i) => Number(n) + (i === 2 ? 1 : 0)).join('.');
    ghRelease = { status: 200, body: { tag_name: 'v' + next, draft: false, prerelease: false,
      html_url: 'https://github.com/thegosth2014/deadlock-stats/releases/tag/v' + next, assets: [] } };
    await state.restart({ DEADSTATS_STORE: '1' });
    const { page } = state;
    expect(await page.evaluate(() => window.dl.checkUpdate())).toEqual({ store: true });
    await page.locator('[data-tab="settings"]').click();
    await expect(page.locator('#updateBtn')).toHaveCount(0);
    await expect(page.locator('#updateBar')).toBeHidden();
    expect(await page.evaluate(() => window.dl.openUpdate('https://github.com/thegosth2014/deadlock-stats/releases/latest'))).toBe(false);
  });

  test('sur le Store, l\'appli s\'appelle « Lockstats » (Microsoft refuse « Deadlock » dans le nom)', async () => {
    await state.restart({ DEADSTATS_STORE: '1' });
    const { page } = state;
    await expect(page.locator('.titlebar .logo')).toHaveText('LOCKSTATS');
    await expect(page).toHaveTitle('Lockstats');
  });

  test('hors Store, le nom reste « Deadlock Stats »', async () => {
    await expect(state.page.locator('.titlebar .logo')).toHaveText('DEADLOCKSTATS');
  });
});

test.describe('Overlay — onglet Live', () => {
  test('partie en cours : mode Street Brawl, région en clair, temps de jeu calculé (l\'API ne donne plus la durée)', async () => {
    const { page } = state;
    await page.locator('[data-tab="live"]').click();
    await page.locator('#liveInput').fill('1007');
    await page.locator('#liveInput').press('Enter');
    const head = page.locator('#liveView > .muted.small').first();
    await expect(head).toContainText('Street Brawl · Non classé');
    await expect(head).toContainText('Asie du Sud-Est');
    await expect(head).toContainText(/7:[3-5]\d de jeu/);
    await expect(head).not.toContainText('se_asia');
    await expect(page.locator('#liveView .pl')).toHaveCount(8);
  });
});

test.describe('Overlay — support', () => {
  test('« Contacter le support » ouvre un e-mail prérempli vers l\'adresse du support, et rien d\'autre', async () => {
    const { app, page } = state;
    await page.locator('[data-tab="settings"]').click();
    await expect(page.locator('#supportAddr')).toHaveText('deadlockstatssupport@gmail.com');
    await page.locator('#supportBtn').click();
    await expect.poll(() => app.evaluate(() => global.__openedUrl || '')).toContain('mailto:deadlockstatssupport@gmail.com?');
    const url = decodeURIComponent(await app.evaluate(() => global.__openedUrl));
    expect(url).toContain('Deadlock Stats ' + require('../package.json').version);
    expect(url).toContain('Plateforme : Windows');
    expect(await page.evaluate(() => window.dl.openSupport('mailto:autre@example.com?subject=x'))).toBe(false);
    expect(await page.evaluate(() => window.dl.openSupport('https://example.com/'))).toBe(false);
  });
});

test.describe('Overlay — fermeture', () => {
  // Bug corrigé : fenêtre fermée pendant une animation → « Object has been destroyed » en boucle
  test('fenêtre détruite pendant le fondu : aucune erreur, ni de l\'animation ni de la détection du jeu', async () => {
    await state.app.evaluate(({ app }) => {
      global.__errors = [];
      process.on('uncaughtException', (e) => global.__errors.push(String(e && e.message)));
      app.on('before-quit', (e) => e.preventDefault()); // garde le processus en vie pour observer
    });
    await state.page.evaluate(() => window.dl.toggle()); // lance l'animation de masquage
    await state.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy()));
    await new Promise((ok) => setTimeout(ok, 6500)); // > 1 tour de détection du jeu (5 s)
    const errors = await state.app.evaluate(() => global.__errors);
    test.expect(errors).toEqual([]);
  });
});
