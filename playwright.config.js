// Tests e2e : npm test (overlay Electron + site dans Edge)
'use strict';
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.js',
  timeout: 45_000,
  expect: { timeout: 8_000 },
  workers: 1, // une seule fenêtre d'overlay à la fois
  reporter: [['list']],
  projects: [
    { name: 'overlay', testMatch: 'electron.spec.js' },
    // Suivi des parties par le journal du jeu (gamelog.js) : sans navigateur ni Electron
    { name: 'unit', testMatch: 'gamelog.spec.js' },
    // Edge est déjà installé sur Windows (et sur les machines Windows de GitHub Actions) : rien à télécharger
    // Service worker bloqué : sinon page.route ne voit plus les appels simulés à l'API
    { name: 'site', testMatch: 'web.spec.js', use: { channel: 'msedge', locale: 'fr-FR', serviceWorkers: 'block' } },
    // Langues : navigateur réglé en allemand
    { name: 'i18n', testMatch: 'i18n.spec.js', use: { channel: 'msedge', locale: 'de-DE', serviceWorkers: 'block' } },
    // Téléphone : site installable (service worker autorisé) et appli Android, écran de Pixel 7
    { name: 'mobile', testMatch: 'mobile.spec.js', use: { channel: 'msedge', locale: 'fr-FR', viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.625 } },
  ],
});
