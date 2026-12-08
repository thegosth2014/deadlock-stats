// Liste tous les textes à traduire (en français, la langue source) :
//  - les t('…') / mt('…') du code, et les tableaux de libellés traduits à l'affichage ;
//  - les textes fixes des pages (overlay, site construit, fenêtre de calibration).
// Utilisé par les tests (chaque langue doit tout traduire) et pour préparer une nouvelle langue :
//   node tools/i18n-keys.js            → liste
//   node tools/i18n-keys.js --missing de → ce qui manque en allemand
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const unq = (s) => s.replace(/\\(['"\\`])/g, '$1');

function codeKeys() {
  const keys = new Set();
  for (const f of ['renderer/app.js', 'renderer/calibrate.js', 'renderer/i18n.js', 'main.js', 'web/pwa.js']) {
    const src = read(f);
    for (const m of src.matchAll(/\bm?t\('((?:[^'\\]|\\.)+)'/g)) keys.add(unq(m[1]));
    // Libellés rangés dans un objet puis traduits à l'affichage : t(ITEM_SLOTS[x])…
    for (const name of ['ITEM_SLOTS', 'ITEM_SECTIONS', 'HIDE_MODE_INFO', 'LOG_PHASES', 'TRACKING_INFO']) {
      const block = src.match(new RegExp(`const ${name} = \\{([\\s\\S]*?)\\};`));
      if (block) for (const m of block[1].matchAll(/:\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(unq(m[1]));
    }
    const errs = src.match(/const ERROR_KEYS = \[([\s\S]*?)\];/);
    if (errs) for (const m of errs[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)) keys.add(unq(m[1]));
  }
  keys.delete('Load failed'); keys.delete('NetworkError when attempting to fetch resource.'); // ramenés à « Failed to fetch »
  return keys;
}

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENT[m]).replace(/\s+/g, ' ');
// Textes et attributs traduits par translateDom() (même découpage : un nœud texte = un texte)
function htmlKeys(html) {
  const keys = new Set();
  html = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');
  const title = html.match(/<title>([\s\S]*?)<\/title>/);
  if (title) keys.add(decode(title[1].trim()));
  const desc = html.match(/<meta name="description" content="([^"]*)"/);
  if (desc) keys.add(decode(desc[1]));
  const body = html.slice(html.search(/<body\b/));
  for (const m of body.matchAll(/>([^<]+)</g)) {
    const s = decode(m[1]).trim();
    if (s && /\p{L}{2}/u.test(s)) keys.add(s);
  }
  for (const m of body.matchAll(/\s(?:title|placeholder|aria-label|alt)="([^"]*)"/g)) {
    const s = decode(m[1]).trim();
    if (s && /\p{L}{2}/u.test(s)) keys.add(s);
  }
  return keys;
}

// Mots qui restent identiques dans toutes les langues (noms propres, sigles, chiffres)
const SAME = new Set(['Deadlock Stats', 'DEADLOCK', 'STATS', 'KDA', 'Winrate', 'Pickrate', 'Win', 'Pick', 'Overlay',
  'Zoom', 'Calibration', 'deadlock-api.com', 'Ctrl+Shift+D', 'Code signing policy', 'SignPath.io', 'SignPath Foundation',
  'Free code signing provided by', '· Free code signing provided by', ', certificate by', 'Live', 'Builds', 'ex. 76561198…', 'Maj', 'Entrée', 'Échap']);

function allKeys() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'deadstats-i18n-'));
  try {
    execFileSync(process.execPath, ['build-web.js'], { cwd: ROOT, stdio: 'pipe',
      env: { ...process.env, DEADSTATS_WEB_OUT: out, DEADSTATS_APK_URL: 'https://example.test/a.apk', DEADSTATS_PLAY_URL: 'https://play.google.com/store/apps/details?id=x', DEADSTATS_DOWNLOAD_URL: 'https://example.test/s.exe' } });
    const keys = new Set([...codeKeys(), ...htmlKeys(fs.readFileSync(path.join(out, 'index.html'), 'utf8')),
      ...htmlKeys(read('renderer/index.html')), ...htmlKeys(read('renderer/calibrate.html'))]);
    // Version et taille de l'installateur : changent à chaque version, jamais traduites telles quelles
    for (const k of [...keys]) if (/^Version \d/.test(k)) keys.delete(k);
    return [...keys].filter((k) => !SAME.has(k)).sort((a, b) => a.localeCompare(b, 'fr'));
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}

module.exports = { allKeys, SAME };

if (require.main === module) {
  const keys = allKeys();
  const i = process.argv.indexOf('--missing');
  if (i > 0) {
    const lang = process.argv[i + 1];
    const dict = require(path.join(ROOT, 'renderer', 'lang', `${lang}.js`));
    const miss = keys.filter((k) => typeof dict[k] !== 'string');
    console.log(JSON.stringify(miss, null, 2));
    console.error(`${miss.length} manquants sur ${keys.length}`);
  } else {
    console.log(JSON.stringify(keys, null, 2));
    console.error(`${keys.length} textes`);
  }
}
