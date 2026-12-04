// Tests e2e du site web : construit dans un dossier temporaire, servi en local,
// avec l'API deadlock-api.com simulée dans le navigateur.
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
const OUT = path.join(ROOT, 'test-results', 'web-site');
let server, siteUrl;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.xml': 'application/xml', '.txt': 'text/plain' };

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

let state = {};
test.beforeEach(async ({ page }) => {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === '127.0.0.1') return route.continue();
    if (url.hostname === 'api.deadlock-api.com') {
      const r = respond(url.pathname + url.search);
      if (r.delay) await new Promise((ok) => setTimeout(ok, r.delay));
      return route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body), headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    return route.abort(); // images, polices… : aucune requête vers Internet
  });
  await page.goto(siteUrl);
  await page.locator('#searchInput').waitFor();
  state = {
    page,
    restart: async () => { await page.reload(); await page.locator('#searchInput').waitFor(); },
  };
});

test.describe('Site — historique de recherche', () => {
  defineHistoryTests(() => state);
});

test.describe('Site — fiche des items', () => {
  defineItemTests(() => state);
});

test.describe('Site — mise à jour', () => {
  test('le site ne propose ni bandeau ni bouton de mise à jour', async () => {
    const { page } = state;
    await expect(page.locator('#updateBar')).toBeHidden();
    await expect(page.locator('#updateBtn')).toBeHidden();
    expect(await page.evaluate(() => typeof window.dl.checkUpdate)).toBe('undefined');
  });
});
