// Construit l'appli Android : interface (mobile-www) -> projet Capacitor -> APK + AAB signés dans dist/.
//   npm run android
// Besoin : JDK 21 (JAVA_HOME) et Android SDK (ANDROID_HOME, ou %LOCALAPPDATA%\Android\Sdk),
// et la clé d'envoi dans %USERPROFILE%\.deadlock-stats\keystore.properties (voir android/app/build.gradle).
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { version } = require('../package.json');
const win = process.platform === 'win32';

const env = { ...process.env };
if (!env.ANDROID_HOME) {
  const guess = win ? path.join(env.LOCALAPPDATA || '', 'Android', 'Sdk') : path.join(os.homedir(), 'Android', 'Sdk');
  if (fs.existsSync(guess)) env.ANDROID_HOME = guess;
}
if (!env.JAVA_HOME && win) {
  const base = 'C:\\Program Files\\Microsoft';
  const jdk = fs.existsSync(base) && fs.readdirSync(base).filter((n) => /^jdk-21/.test(n)).sort().pop();
  if (jdk) env.JAVA_HOME = path.join(base, jdk);
}
if (!env.ANDROID_HOME) throw new Error('Android SDK introuvable : définis ANDROID_HOME');
if (!env.JAVA_HOME) throw new Error('JDK 21 introuvable : définis JAVA_HOME');

// shell seulement pour les .cmd/.bat (obligatoire sous Windows) ; node.exe est lancé directement (chemin avec espaces)
const run = (cmd, args, cwd = ROOT) => execFileSync(cmd, args, { cwd, env, stdio: 'inherit', shell: win && /\.(cmd|bat)$/.test(cmd) });
run(process.execPath, ['build-web.js', '--app']);
run(win ? 'npx.cmd' : 'npx', ['cap', 'sync', 'android']);
const ANDROID = path.join(ROOT, 'android');
run(path.join(ANDROID, win ? 'gradlew.bat' : 'gradlew'), ['--no-daemon', 'assembleRelease', 'bundleRelease'], ANDROID);

const outs = path.join(ROOT, 'android', 'app', 'build', 'outputs');
const apk = path.join(outs, 'apk', 'release', 'app-release.apk');
const aab = path.join(outs, 'bundle', 'release', 'app-release.aab');
if (!fs.existsSync(apk)) throw new Error('APK non signé : clé d\'envoi introuvable (keystore.properties)');
fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
fs.copyFileSync(apk, path.join(ROOT, 'dist', `Deadlock-Stats-${version}.apk`));
fs.copyFileSync(aab, path.join(ROOT, 'dist', `Deadlock-Stats-${version}.aab`));
console.log(`\nAppli Android ${version} : dist/Deadlock-Stats-${version}.apk (installation directe) et .aab (Google Play)`);
