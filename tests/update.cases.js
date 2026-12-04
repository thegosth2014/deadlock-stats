// Cas limites de la proposition de mise à jour (overlay). La « dernière release GitHub »
// est simulée par le serveur local : chaque test choisit la réponse puis relance l'appli.
'use strict';
const { test, expect } = require('@playwright/test');
const { version: CURRENT } = require('../package.json');

const REPO = 'https://github.com/thegosth2014/deadlock-stats/';
const bump = (d) => CURRENT.split('.').map((n, i) => Number(n) + (d[i] || 0)).join('.');
const release = (tag, extra = {}) => ({
  tag_name: tag, draft: false, prerelease: false,
  html_url: `${REPO}releases/tag/${tag}`,
  assets: [
    { name: 'latest.yml', browser_download_url: `${REPO}releases/download/${tag}/latest.yml` },
    { name: `Deadlock-Stats-Setup-${tag.replace(/^v/, '')}.exe`, browser_download_url: `${REPO}releases/download/${tag}/Deadlock-Stats-Setup-${tag.replace(/^v/, '')}.exe` },
  ],
  ...extra,
});

function defineUpdateTests(getState, setRelease) {
  const bar = () => getState().page.locator('#updateBar');
  // Relance l'appli avec la release simulée, puis attend la fin de la vérification
  async function start(reply) {
    setRelease(reply);
    await getState().restart();
    await getState().page.evaluate(() => window.dl.checkUpdate()); // même requête : la 1re est finie
    await getState().page.waitForTimeout(150);
  }
  const openSettings = async () => {
    await getState().page.locator('[data-tab="settings"]').click();
  };
  const opened = () => getState().app.evaluate(() => global.__openedUrl || null);

  test('version plus récente : bandeau avec les deux numéros, Télécharger ouvre l\'installateur', async () => {
    const next = bump([0, 0, 1]);
    await start({ status: 200, body: release(`v${next}`) });
    await expect(bar()).toBeVisible();
    await expect(bar()).toContainText(`Nouvelle version ${next} disponible`);
    await expect(bar()).toContainText(`tu as ${CURRENT}`);
    await bar().locator('[data-upd="get"]').click();
    await expect.poll(opened).toBe(`${REPO}releases/download/v${next}/Deadlock-Stats-Setup-${next}.exe`);
  });

  test('comparaison numérique : 0.10.0 est plus récent que 0.9.0 (pas un tri de texte)', async () => {
    const r = await getState().page.evaluate(() => window.dl.checkUpdate());
    // Le serveur répond 404 par défaut : rien à proposer
    expect(r).toBeNull();
    const [maj, min] = CURRENT.split('.').map(Number);
    await start({ status: 200, body: release(`v${maj}.${min + 10}.0`) });
    await expect(bar()).toBeVisible();
  });

  for (const [name, tag] of [['même version', `v${CURRENT}`], ['version plus ancienne', '0.0.1'], ['version sans « v »', CURRENT]]) {
    test(`${name} : pas de bandeau`, async () => {
      await start({ status: 200, body: release(tag) });
      await expect(bar()).toBeHidden();
    });
  }

  for (const [name, reply] of [
    ['erreur 500', { status: 500, body: { message: 'boom' } }],
    ['limite GitHub (403)', { status: 403, body: { message: 'API rate limit exceeded' } }],
    ['réponse qui n\'est pas du JSON', { status: 200, raw: '<html>oups' }],
    ['tag illisible', { status: 200, body: release('latest') }],
    ['tag incomplet', { status: 200, body: release('v9.9') }],
    ['tag piégé', { status: 200, body: release('v9.9.9<img src=x onerror=window.__xss=1>') }],
    ['brouillon', { status: 200, body: release('v99.0.0', { draft: true }) }],
    ['préversion', { status: 200, body: release('v99.0.0', { prerelease: true }) }],
    ['corps vide', { status: 200, body: null }],
  ]) {
    test(`${name} : pas de bandeau, l'appli reste utilisable`, async () => {
      await start(reply);
      await expect(bar()).toBeHidden();
      await expect(getState().page.locator('#searchInput')).toBeEditable();
      expect(await getState().page.evaluate(() => window.__xss)).toBeUndefined();
    });
  }

  test('vérification manuelle sans réseau : message d\'erreur', async () => {
    await start({ status: 500, body: {} });
    await openSettings();
    await getState().page.locator('#updateBtn').click();
    await expect(getState().page.locator('#settingsMsg')).toHaveText('Impossible de vérifier les mises à jour');
  });

  test('vérification manuelle à jour : « Tu as la dernière version »', async () => {
    await start({ status: 200, body: release(`v${CURRENT}`) });
    await openSettings();
    await getState().page.locator('#updateBtn').click();
    await expect(getState().page.locator('#settingsMsg')).toHaveText(`Tu as la dernière version (${CURRENT})`);
  });

  test('Ignorer : plus proposé, même après redémarrage, mais la version suivante l\'est', async () => {
    const next = bump([0, 0, 1]);
    await start({ status: 200, body: release(`v${next}`) });
    await bar().locator('[data-upd="skip"]').click();
    await expect(bar()).toBeHidden();
    await start({ status: 200, body: release(`v${next}`) });
    await expect(bar()).toBeHidden();
    await start({ status: 200, body: release(`v${bump([0, 0, 2])}`) });
    await expect(bar()).toBeVisible();
  });

  test('version ignorée puis « Vérifier les mises à jour » : le bandeau revient', async () => {
    const next = bump([0, 0, 1]);
    await start({ status: 200, body: release(`v${next}`) });
    await bar().locator('[data-upd="skip"]').click();
    await openSettings();
    await getState().page.locator('#updateBtn').click();
    await expect(bar()).toBeVisible();
  });

  test('✕ : caché pour cette session seulement', async () => {
    await start({ status: 200, body: release(`v${bump([0, 1, 0])}`) });
    await bar().locator('[data-upd="close"]').click();
    await expect(bar()).toBeHidden();
    await start({ status: 200, body: release(`v${bump([0, 1, 0])}`) });
    await expect(bar()).toBeVisible();
  });

  test('installateur hors du dépôt : Télécharger ouvre la page de la release à la place', async () => {
    const next = bump([1, 0, 0]);
    const body = release(`v${next}`, { assets: [{ name: 'Setup.exe', browser_download_url: 'https://evil.example.test/Setup.exe' }] });
    await start({ status: 200, body });
    await bar().locator('[data-upd="get"]').click();
    await expect.poll(opened).toBe(`${REPO}releases/tag/v${next}`);
  });

  test('openUpdate refuse toute adresse hors du dépôt', async () => {
    const { page } = getState();
    for (const url of ['https://evil.example.test/', 'file:///C:/Windows/System32/calc.exe', 'https://github.com/autre/depot/',
      `${REPO}" onclick=x`, 'javascript:alert(1)', 42, null]) {
      expect(await page.evaluate((u) => window.dl.openUpdate(u), url)).toBe(false);
    }
    expect(await opened()).toBeNull();
  });
}

module.exports = { defineUpdateTests };
