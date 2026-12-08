// Paquet Microsoft Store (MSIX) : npm run store → dist/Deadlock-Stats-<version>.appx
// L'identité vient de store/microsoft-store.json (copiée depuis Partner Center). Tant qu'elle est vide,
// on construit un paquet de test avec une identité locale : il ne peut pas être envoyé au Store.
// Le Store re-signe lui-même le paquet : pas de certificat à fournir.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const id = JSON.parse(fs.readFileSync(path.join(ROOT, 'store', 'microsoft-store.json'), 'utf8'));
const ready = id.identityName && /^CN=/.test(id.publisher || '') && id.publisherDisplayName;
if (!ready) console.warn('⚠ store/microsoft-store.json est vide : paquet de TEST (identité locale), pas pour le Store.\n');

const identity = ready ? id : { identityName: 'Test.DeadlockStats', publisher: 'CN=DeadlockStatsTest', publisherDisplayName: 'thegosth2014' };
// Sans shell : le nom d'éditeur peut contenir des espaces
const cli = require.resolve('electron-builder/cli.js', { paths: [ROOT] });
const args = [cli, '--win', 'appx', '--publish', 'never',
  `-c.appx.identityName=${identity.identityName}`,
  `-c.appx.publisher=${identity.publisher}`,
  `-c.appx.publisherDisplayName=${identity.publisherDisplayName}`,
  // Nom affiché par Windows et le Store : doit être un nom réservé dans Partner Center
  ...(ready && id.displayName ? [`-c.appx.displayName=${id.displayName}`] : [])];
const r = spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' });
if (r.status !== 0) process.exit(r.status || 1);
const version = require(path.join(ROOT, 'package.json')).version;
console.log(`\nPaquet ${ready ? 'Microsoft Store' : 'de TEST'} : dist/Deadlock-Stats-${version}.appx`);
