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
    // Edge est déjà installé sur Windows (et sur les machines Windows de GitHub Actions) : rien à télécharger
    { name: 'site', testMatch: 'web.spec.js', use: { channel: 'msedge', locale: 'fr-FR' } },
  ],
});
