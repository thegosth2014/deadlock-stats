const { app, BrowserWindow, globalShortcut, ipcMain, screen, Tray, Menu, nativeImage, dialog, shell } = require('electron');
const { execFile } = require('child_process');
const os = require('os');
const vision = require('./vision');
const fs = require('fs');
const path = require('path');

const ICON = path.join(__dirname, 'assets', 'icon-256.png');
const TRAY_ICON = path.join(__dirname, 'assets', 'icon-32.png');

// Les tests e2e remplacent l'API par un serveur local et isolent les réglages
// (DEADSTATS_API_URL, DEADSTATS_USER_DATA). En usage normal, ces variables sont absentes.
const API = process.env.DEADSTATS_API_URL || 'https://api.deadlock-api.com';
if (process.env.DEADSTATS_USER_DATA) app.setPath('userData', process.env.DEADSTATS_USER_DATA);
const REPO_URL = 'https://github.com/thegosth2014/deadlock-stats/';
const UPDATE_URL = process.env.DEADSTATS_UPDATE_URL || 'https://api.github.com/repos/thegosth2014/deadlock-stats/releases/latest';

// ---------- Paramètres (sauvegardés dans %APPDATA%/Deadlock Stats/settings.json) ----------
const DEFAULTS = {
  myAccountId: null,       // SteamID3 du joueur principal
  myAccountName: '',
  hotkey: 'CommandOrControl+Shift+D',
  opacity: 1,
  alwaysOnTop: true,
  assetLanguage: 'french', // noms des héros / items
  buildLanguage: '',       // '' = toutes les langues
  defaultPeriod: 7,
  defaultRank: '',
  matchCount: 20,
  liveRefresh: 30,         // secondes, 0 = désactivé
  hideMode: 'hide',        // 'hide' = masquer | 'mini' = réduire à la barre | 'ghost' = transparent et non cliquable
  ghostOpacity: 0.35,
  autoHideOnBlur: false,   // cacher quand on clique ailleurs (dans le jeu)
  animations: true,        // fondu / dépliage progressif
  // Lecture de l'écran (reconnaissance des portraits)
  screenRead: false,
  visionRegions: null,     // { enemy: {x,y,w,h}, ally: {x,y,w,h}|null } en fractions de l'écran
  visionLocked: null,      // héros retenus pour la partie en cours { enemy, ally, at }
  // Connexion au jeu (détection locale)
  autoAccount: true,       // utiliser le compte Steam connecté sur ce PC
  autoShowOnGame: true,    // afficher l'overlay + chercher la partie quand Deadlock démarre
  autoRecap: true,         // ouvrir le récap à la fin de chaque partie
  // Zone de notification (barre des tâches)
  showInTaskbar: false,    // false = seulement l'icône près de l'horloge
  closeToTray: true,       // ✕ range dans la zone de notification au lieu de quitter
  startHidden: false,      // démarrer directement dans la zone de notification
  bounds: null,            // position/taille de la fenêtre
  skippedUpdate: '',       // version proposée que l'utilisateur a choisi d'ignorer
};
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
let settings = { ...DEFAULTS };

// Reprend les paramètres des anciennes versions (avant le nom Deadlock Stats)
function migrateOldSettings() {
  const dir = app.getPath('userData');
  if (fs.existsSync(path.join(dir, 'settings.json'))) return;
  for (const old of ['DeadStats', 'Deadlock Overlay', 'deadlock-overlay']) {
    const oldDir = path.join(app.getPath('appData'), old);
    for (const f of ['settings.json', 'api-cache.json']) {
      try {
        if (fs.existsSync(path.join(oldDir, f))) {
          fs.mkdirSync(dir, { recursive: true });
          if (!fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(oldDir, f), path.join(dir, f));
        }
      } catch { /* on ignore */ }
    }
    if (fs.existsSync(path.join(dir, 'settings.json'))) return;
  }
}

function loadSettings() {
  migrateOldSettings();
  try {
    settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) };
  } catch { settings = { ...DEFAULTS }; }
}
function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch (e) { console.error('Sauvegarde des paramètres impossible :', e); }
}

let win;

// ---------- API avec cache ----------
const cache = new Map();
function ttlFor(p) {
  if (p.startsWith('/v1/assets')) return 24 * 3600e3;
  if (p.startsWith('/v1/analytics') || p.startsWith('/v1/builds')) return 3600e3;
  if (p.startsWith('/v1/matches/active')) return 15e3;
  if (/^\/v1\/matches\/\d+\/metadata/.test(p)) return 24 * 3600e3; // un match terminé ne change plus
  return 60e3;
}

// Cache disque des données du jeu (héros, items, rangs, tier list, builds) :
// au lancement suivant, l'overlay s'affiche tout de suite avec ces données,
// puis les rafraîchit en arrière-plan.
const PERSIST = (p) => p.startsWith('/v1/assets') || p.startsWith('/v1/analytics') || p.startsWith('/v1/builds');
const diskCacheFile = () => path.join(app.getPath('userData'), 'api-cache.json');
let diskTimer = null;

function loadDiskCache() {
  try {
    const entries = JSON.parse(fs.readFileSync(diskCacheFile(), 'utf8'));
    for (const [k, v] of entries) cache.set(k, v);
  } catch { /* premier lancement */ }
}
function saveDiskCacheSoon() {
  clearTimeout(diskTimer);
  diskTimer = setTimeout(() => {
    const entries = [...cache.entries()].filter(([k, v]) => PERSIST(k) && Date.now() - v.t < 7 * 86400e3);
    fs.promises.writeFile(diskCacheFile(), JSON.stringify(entries)).catch(() => {});
  }, 2000);
}

const inflight = new Map();
async function apiGet(p) {
  const hit = cache.get(p);
  if (hit && Date.now() - hit.t < ttlFor(p)) return hit.data;
  // Donnée persistée mais périmée : on la renvoie tout de suite et on rafraîchit en fond
  if (hit && PERSIST(p)) { fetchApi(p).catch(() => {}); return hit.data; }
  return fetchApi(p);
}

// Une seule requête à la fois par adresse
function fetchApi(p) {
  if (!inflight.has(p)) inflight.set(p, fetchApiNow(p).finally(() => inflight.delete(p)));
  return inflight.get(p);
}

async function fetchApiNow(p) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(API + p, { headers: { Accept: 'application/json' } });
    if (res.status === 429 || res.status === 503) {
      const wait = Number(res.headers.get('retry-after') || 1) * 1000;
      await new Promise(r => setTimeout(r, Math.min(wait, 5000)));
      continue;
    }
    if (res.status === 404) throw new Error('Introuvable (404)');
    if (!res.ok) throw new Error(`API ${res.status} sur ${p.split('?')[0]}`);
    const data = await res.json();
    cache.set(p, { t: Date.now(), data });
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    if (PERSIST(p)) saveDiskCacheSoon();
    return data;
  }
  throw new Error('API surchargée, réessaie dans quelques secondes');
}

ipcMain.handle('api:get', async (_e, p) => {
  if (typeof p !== 'string' || !p.startsWith('/v1/')) throw new Error('Chemin invalide');
  return apiGet(p);
});

// ---------- Masquer / afficher selon le mode choisi ----------
const MINI_HEIGHT = 38;
let hidden = false;
let hiddenAs = null;       // mode utilisé pour le masquage en cours
let fullHeight = null;     // hauteur avant réduction

// ---------- Animations (fondu + dépliage progressif) ----------
const ANIM_MS = 160;
let animTimer = null;
const targetOpacity = () => Math.max(0.3, Math.min(1, Number(settings.opacity) || 1));
const easeOut = (t) => 1 - Math.pow(1 - t, 3);

// La fenêtre existe encore (elle peut être détruite pendant une animation ou à la fermeture)
const winAlive = () => !!win && !win.isDestroyed();

// Anime l'opacité et/ou la hauteur de la fenêtre, puis appelle done()
function animate({ opacity, height }, done) {
  clearInterval(animTimer);
  if (!winAlive()) return;
  if (!settings.animations) {
    if (opacity) win.setOpacity(opacity[1]);
    if (height) win.setBounds({ ...win.getBounds(), height: height[1] });
    return done?.();
  }
  const start = Date.now();
  animTimer = setInterval(() => {
    // Fenêtre fermée en pleine animation : on arrête, sinon l'erreur se répète à chaque image
    if (!winAlive()) { clearInterval(animTimer); return; }
    const t = Math.min(1, (Date.now() - start) / ANIM_MS), e = easeOut(t);
    if (opacity) win.setOpacity(opacity[0] + (opacity[1] - opacity[0]) * e);
    if (height) win.setBounds({ ...win.getBounds(), height: Math.round(height[0] + (height[1] - height[0]) * e) });
    if (t >= 1) { clearInterval(animTimer); done?.(); }
  }, 1000 / 120);
}

function setHidden(h) {
  if (!win || h === hidden) return;
  hidden = h;
  if (h) {
    hiddenAs = settings.hideMode;
    if (hiddenAs === 'mini') {
      const b = win.getBounds();
      fullHeight = b.height;
      win.setMinimumSize(200, MINI_HEIGHT);
      animate({ height: [b.height, MINI_HEIGHT] });
    } else if (hiddenAs === 'ghost') {
      win.setIgnoreMouseEvents(true, { forward: true });
      animate({ opacity: [win.getOpacity(), Math.max(0.1, Number(settings.ghostOpacity) || 0.35)] });
      win.blur();
    } else {
      win.webContents.send('win:anim', 'out');
      animate({ opacity: [win.getOpacity(), 0] }, () => { if (hidden && winAlive()) win.hide(); });
    }
  } else {
    const was = hiddenAs;
    hiddenAs = null;
    if (was === 'mini') {
      win.setMinimumSize(380, 400);
      animate({ height: [win.getBounds().height, fullHeight || 800] });
    } else if (was === 'ghost') {
      win.setIgnoreMouseEvents(false);
      animate({ opacity: [win.getOpacity(), targetOpacity()] });
    } else {
      fadeIn();
    }
    applyWindowSettings(true);
    win.focus();
  }
  win.webContents.send('win:state', { hidden, mode: hiddenAs });
  buildTrayMenu();
}

// Apparition : fondu + petite glissade du contenu (côté interface)
function fadeIn() {
  if (!winAlive()) return;
  win.setOpacity(settings.animations ? 0 : targetOpacity());
  if (!win.isVisible()) win.showInactive();
  win.show();
  win.webContents.send('win:anim', 'in');
  animate({ opacity: [0, targetOpacity()] });
}

function toggle() { setHidden(!hidden); }
function showWindow() {
  if (!win) return;
  if (hidden) return setHidden(false);
  if (!win.isVisible()) fadeIn();
  win.focus();
}

// ---------- Zone de notification (icône près de l'horloge) ----------
let tray = null;
function buildTrayMenu() {
  if (!tray) return;
  tray.setToolTip(game.running ? 'Deadlock Stats — jeu détecté' : 'Deadlock Stats');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: hidden || !win?.isVisible() ? 'Afficher l\'overlay' : 'Cacher l\'overlay', click: () => (hidden || !win.isVisible() ? showWindow() : setHidden(true)) },
    { label: 'Voir le live', click: () => { showWindow(); win?.webContents.send('nav:tab', 'live'); } },
    { label: 'Paramètres', click: () => { showWindow(); win?.webContents.send('nav:tab', 'settings'); } },
    { label: settings.visionLocked ? `Adversaires retenus (${settings.visionLocked.enemy.length})` : 'Adversaires : pas encore lus', enabled: false },
    { label: 'Relire l\'écran maintenant', enabled: !!settings.visionRegions?.enemy, click: () => visionTick(true) },
    { type: 'separator' },
    { label: game.running ? '● Deadlock détecté' : '○ Deadlock non lancé', enabled: false },
    { label: game.account ? `Compte Steam : ${game.account}` : 'Compte Steam non détecté', enabled: false },
    { type: 'separator' },
    { label: 'Quitter', click: () => { app.isQuitting = true; app.quit(); } },
  ]));
}
function createTray() {
  tray = new Tray(nativeImage.createFromPath(TRAY_ICON));
  tray.on('click', () => (hidden || !win.isVisible() ? showWindow() : setHidden(true)));
  buildTrayMenu();
}

// ---------- Connexion locale au jeu ----------
// 1) Compte Steam connecté sur ce PC (registre Steam, ou loginusers.vdf en secours)
// 2) Détection du processus deadlock.exe
const game = { running: false, account: null };

function regQuery(key, value) {
  return new Promise((resolve) => {
    execFile('reg', ['query', key, '/v', value], { windowsHide: true }, (err, out) => {
      if (err) return resolve(null);
      const m = out.match(new RegExp(`${value}\\s+REG_\\w+\\s+(.+)`));
      resolve(m ? m[1].trim() : null);
    });
  });
}

async function detectSteamAccount() {
  if (process.platform !== 'win32') return null;
  const active = await regQuery('HKCU\\Software\\Valve\\Steam\\ActiveProcess', 'ActiveUser');
  const id = active ? parseInt(active, 16) : 0;
  if (id > 0) return id;
  // Steam fermé : on prend le dernier compte utilisé
  const steamPath = await regQuery('HKCU\\Software\\Valve\\Steam', 'SteamPath');
  if (!steamPath) return null;
  try {
    const vdf = fs.readFileSync(path.join(steamPath, 'config', 'loginusers.vdf'), 'utf8');
    const blocks = [...vdf.matchAll(/"(\d{17})"\s*\{([^}]*)\}/g)];
    const recent = blocks.find((b) => /"MostRecent"\s*"1"/.test(b[2])) || blocks[0];
    if (recent) return Number(BigInt(recent[1]) - 76561197960265728n);
  } catch { /* pas de fichier */ }
  return null;
}

function isDeadlockRunning() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(false);
    execFile('tasklist', ['/FI', 'IMAGENAME eq deadlock.exe', '/FO', 'CSV', '/NH'], { windowsHide: true },
      (err, out) => resolve(!err && /deadlock\.exe/i.test(out)));
  });
}

function sendGameState() {
  if (win) win.webContents.send('game:state', { ...game });
  buildTrayMenu();
}

let firstPoll = true;
async function pollGame() {
  const [running, account] = await Promise.all([isDeadlockRunning(), detectSteamAccount()]);
  const started = running && !game.running;
  const changed = running !== game.running || account !== game.account;
  game.running = running;
  game.account = account;
  if (started && settings.autoShowOnGame) showWindow();
  if (changed) sendGameState();
  if (started && win) win.webContents.send('game:started');
  if (!running && changed && win) win.webContents.send('game:stopped');
  if (started) {
    lowerPriority();
    // Deadlock Stats relancé en pleine partie : on garde les héros retenus il y a moins d'1 h
    const keep = firstPoll && settings.visionLocked && Date.now() - settings.visionLocked.at < 3600e3;
    if (!keep) rearmVision('jeu lancé');
  }
  firstPoll = false;
  if (!running && changed) clearTimeout(vstate.timer);
}

ipcMain.handle('game:get', () => ({ ...game }));
ipcMain.on('win:show', () => showWindow());
function registerHotkey(accel) {
  globalShortcut.unregisterAll();
  try {
    return globalShortcut.register(accel, toggle);
  } catch { return false; }
}

// ---------- Application des paramètres ----------
function applyWindowSettings(keepOpacity = false) {
  if (!win) return;
  if (hidden && hiddenAs === 'ghost') return; // garde l'opacité fantôme
  if (!keepOpacity && !hidden) win.setOpacity(targetOpacity());
  if (settings.alwaysOnTop) win.setAlwaysOnTop(true, 'screen-saver');
  else win.setAlwaysOnTop(false);
  win.setSkipTaskbar(!settings.showInTaskbar);
}

ipcMain.handle('settings:get', () => settings);

ipcMain.handle('settings:set', (_e, patch) => {
  if (!patch || typeof patch !== 'object') return { settings };
  const result = { ok: true };
  if ('hotkey' in patch && patch.hotkey !== settings.hotkey) {
    if (registerHotkey(patch.hotkey)) settings.hotkey = patch.hotkey;
    else {
      registerHotkey(settings.hotkey); // on remet l'ancien
      result.ok = false;
      result.error = `Le raccourci « ${patch.hotkey} » est invalide ou déjà utilisé par une autre application.`;
    }
    delete patch.hotkey;
  }
  const visionChanged = 'screenRead' in patch && patch.screenRead !== settings.screenRead;
  for (const k of Object.keys(patch)) if (k in DEFAULTS) settings[k] = patch[k];
  if (visionChanged) { if (settings.screenRead) visionTick(); else clearTimeout(vstate.timer); }
  applyWindowSettings();
  saveSettings();
  return { ...result, settings };
});

ipcMain.handle('settings:reset', () => {
  settings = { ...DEFAULTS, bounds: settings.bounds };
  registerHotkey(settings.hotkey);
  applyWindowSettings();
  saveSettings();
  return settings;
});

// ---------- Mises à jour (dernière release GitHub) ----------
const parseVersion = (v) => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '').trim());
  return m ? m.slice(1).map(Number) : null;
};
function newerThan(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
const isRepoUrl = (u) => typeof u === 'string' && u.startsWith(REPO_URL) && !/[\s"'<>]/.test(u);

ipcMain.handle('update:check', async () => {
  try {
    const res = await fetch(UPDATE_URL, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Deadlock-Stats' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const rel = await res.json();
    if (!rel || rel.draft || rel.prerelease) return null;
    const current = app.getVersion();
    const latest = parseVersion(rel.tag_name);
    const mine = parseVersion(current);
    if (!latest || !mine) return null;
    const exe = (Array.isArray(rel.assets) ? rel.assets : [])
      .find((a) => a && /\.exe$/i.test(a.name || '') && isRepoUrl(a.browser_download_url));
    const page = isRepoUrl(rel.html_url) ? rel.html_url : REPO_URL + 'releases/latest';
    return {
      current,
      latest: latest.join('.'),
      available: newerThan(latest, mine),
      page,
      download: exe ? exe.browser_download_url : page,
    };
  } catch {
    return null;
  }
});

ipcMain.handle('update:open', (_e, url) => {
  if (!isRepoUrl(url)) return false;
  if (process.env.DEADSTATS_NO_EXTERNAL) global.__openedUrl = url; // tests : pas de navigateur
  else shell.openExternal(url);
  return true;
});

ipcMain.handle('cache:clear', () => {
  cache.clear();
  fs.promises.unlink(diskCacheFile()).catch(() => {});
  return true;
});
ipcMain.on('win:hide', () => setHidden(true));
ipcMain.on('win:toggle', () => toggle());
// ✕ : ranger dans la zone de notification ou quitter, selon les paramètres
ipcMain.on('win:quit', () => {
  if (settings.closeToTray && tray) {
    if (hidden) setHidden(false); // sort du mode réduit / fantôme
    const mode = settings.hideMode;
    settings.hideMode = 'hide';   // ✕ range toujours complètement
    setHidden(true);
    settings.hideMode = mode;
  }
  else { app.isQuitting = true; app.quit(); }
});

// =====================================================================
// LECTURE DE L'ÉCRAN
// =====================================================================
// Pour peu impacter le jeu :
//  - l'app tourne en priorité « inférieure à la normale »
//  - on ne lit l'écran qu'au DÉBUT de la partie : une capture toutes les 6 s
//    jusqu'à reconnaître les adversaires avec certitude (2 lectures identiques)
//  - ensuite les héros sont RETENUS et plus aucune capture n'est prise
//  - la lecture se réarme seulement pour la partie suivante : relance du jeu,
//    fin de partie repérée dans l'historique, ou bouton « Relire l'écran »
const VISION_FAST = 6000;

function lowerPriority() {
  const low = os.constants.priority.PRIORITY_BELOW_NORMAL;
  for (const m of app.getAppMetrics()) { try { os.setPriority(m.pid, low); } catch { /* ignoré */ } }
}
const vstate = { timer: null, busy: false, last: null, prevSet: null, emittedKey: null, templatesReady: null };
const portraitsDir = () => path.join(app.getPath('userData'), 'portraits');

function heroesList() {
  return apiGet(`/v1/assets/heroes?only_active=true&language=${encodeURIComponent(settings.assetLanguage || 'english')}`);
}
function ensureTemplates() {
  if (!vstate.templatesReady) {
    vstate.templatesReady = heroesList()
      .then((h) => vision.loadTemplates(h.filter((x) => x.player_selectable !== false && !x.disabled), portraitsDir()))
      .catch((e) => { vstate.templatesReady = null; throw e; });
  }
  return vstate.templatesReady;
}

// Capture sans l'overlay : on l'exclut brièvement de la capture
async function captureWithoutOverlay() {
  // Pour les tests : image imposée par variable d'environnement
  if (process.env.DEADSTATS_TEST_IMAGE) return nativeImage.createFromPath(process.env.DEADSTATS_TEST_IMAGE);
  const protect = win && win.isVisible();
  if (protect) { win.setContentProtection(true); await new Promise((r) => setTimeout(r, 60)); }
  try { return await vision.captureScreen(); }
  finally { if (protect) win.setContentProtection(false); }
}

const confidentIds = (slots) => slots.filter((s) => s && s.score >= 0.45).map((s) => s.heroId);

// Héros retenus pour la partie en cours (gardés aussi si Deadlock Stats redémarre)
function lockHeroes(enemy, ally) {
  settings.visionLocked = { enemy, ally, at: Date.now() };
  saveSettings();
  buildTrayMenu();
}
function rearmVision(reason) {
  if (process.env.DEADSTATS_DEBUG) console.log('[vision] réarmée :', reason);
  settings.visionLocked = null;
  saveSettings();
  vstate.prevSet = null; vstate.emittedKey = null;
  win?.webContents.send('vision:rearmed', reason);
  buildTrayMenu();
  visionTick();
}

async function visionTick(force = false) {
  clearTimeout(vstate.timer);
  vstate.timer = null;
  // Héros déjà retenus pour cette partie : plus aucune capture (sauf demande manuelle)
  if (settings.visionLocked && !force) return;
  // « Relire l'écran » marche dès que c'est calibré ; la lecture auto, seulement en jeu
  const active = !!settings.visionRegions?.enemy && (force || (settings.screenRead && game.running));
  if (active && !vstate.busy) {
    vstate.busy = true;
    try {
      await ensureTemplates();
      const shot = await captureWithoutOverlay();
      const res = await vision.detect(shot, settings.visionRegions);
      const enemy = confidentIds(res.enemy);
      const ally = confidentIds(res.ally || []);
      vstate.last = { at: Date.now(), res };
      // Stable = même groupe d'adversaires (au moins 5 sur 6) sur 2 captures de suite
      const same = vstate.prevSet && enemy.filter((e) => vstate.prevSet.includes(e)).length >= Math.min(5, enemy.length);
      vstate.prevSet = enemy;
      if (enemy.length >= 4 && (same || force)) {
        // Détection faite : on retient les héros et on arrête les captures
        lockHeroes(enemy, ally);
        win?.webContents.send('vision:result', { enemy, ally, forced: force, locked: true });
        return;
      } else if (force) {
        win?.webContents.send('vision:result', { enemy, ally, forced: true, weak: true });
      }
    } catch (e) {
      if (process.env.DEADSTATS_DEBUG) console.log('[vision] erreur', e);
      if (force) win?.webContents.send('vision:result', { error: e.message });
    } finally { vstate.busy = false; }
  } else if (force && !settings.visionRegions?.enemy) {
    win?.webContents.send('vision:result', { error: 'pas encore calibrée (⚙ → Calibrer)' });
  }
  // Pas encore sûr : on réessaie au début de partie (seulement si le jeu tourne)
  if (settings.screenRead && !settings.visionLocked && game.running) vstate.timer = setTimeout(() => visionTick(), VISION_FAST);
}

ipcMain.handle('vision:scanNow', () => { visionTick(true); return true; });
ipcMain.handle('vision:rearm', (_e, reason) => { rearmVision(reason || 'partie suivante'); return true; });
ipcMain.handle('vision:status', () => ({
  enabled: settings.screenRead, calibrated: !!settings.visionRegions?.enemy, templates: vision.templatesCount(),
  locked: settings.visionLocked, scanning: !!vstate.timer && !settings.visionLocked && game.running,
}));

// ---------- Fenêtre de calibration ----------
let calibWin = null, calibImage = null;

async function openCalibration(delaySec = 5) {
  // Compte à rebours : le temps de revenir dans le jeu
  for (let s = delaySec; s > 0; s--) {
    win?.webContents.send('vision:countdown', s);
    await new Promise((r) => setTimeout(r, 1000));
  }
  win?.webContents.send('vision:countdown', 0);
  try { calibImage = await captureWithoutOverlay(); } catch { calibImage = null; }
  ensureTemplates().catch(() => {});

  const d = screen.getPrimaryDisplay();
  if (calibWin) calibWin.close();
  calibWin = new BrowserWindow({
    x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
    frame: false, fullscreen: true, alwaysOnTop: true, backgroundColor: '#000000', icon: ICON,
    title: 'Deadlock Stats — calibration',
    webPreferences: { preload: path.join(__dirname, 'calibrate-preload.js'), contextIsolation: true, sandbox: true },
  });
  calibWin.setAlwaysOnTop(true, 'screen-saver');
  calibWin.loadFile(path.join(__dirname, 'renderer', 'calibrate.html'));
  calibWin.on('closed', () => { calibWin = null; calibImage = null; });
}

ipcMain.handle('vision:calibrate', (_e, delay) => { openCalibration(Number(delay) || 5); return true; });
ipcMain.handle('calib:get', () => ({
  shot: calibImage ? calibImage.toDataURL() : null,
  regions: settings.visionRegions,
}));
ipcMain.handle('calib:open', async () => {
  const r = await dialog.showOpenDialog(calibWin, {
    title: 'Ouvrir une capture d\'écran du jeu',
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }], properties: ['openFile'],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  calibImage = nativeImage.createFromPath(r.filePaths[0]);
  return calibImage.isEmpty() ? null : calibImage.toDataURL();
});
ipcMain.handle('calib:detect', async (_e, regions) => {
  if (!calibImage) throw new Error('Aucune capture');
  await ensureTemplates();
  const res = await vision.detect(calibImage, regions);
  const heroes = await heroesList();
  const name = (id) => heroes.find((h) => h.id === id)?.name || `#${id}`;
  const fmt = (arr) => (arr || []).map((s) => (s ? { heroId: s.heroId, name: name(s.heroId), score: s.score } : null));
  return { enemy: fmt(res.enemy), ally: fmt(res.ally) };
});
ipcMain.handle('calib:save', (_e, regions) => {
  settings.visionRegions = regions;
  settings.screenRead = true;
  saveSettings();
  settings.visionLocked = null;
  vstate.prevSet = null; vstate.emittedKey = null;
  calibWin?.close();
  win?.webContents.send('settings:changed', settings);
  visionTick(true);
  return true;
});
ipcMain.on('calib:cancel', () => calibWin?.close());

// ---------- Fenêtre ----------
function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const width = 500;
  const b = settings.bounds || {
    width,
    height: Math.min(880, workArea.height - 40),
    x: workArea.x + workArea.width - width - 20,
    y: workArea.y + 20,
  };
  win = new BrowserWindow({
    ...b,
    minWidth: 380,
    minHeight: 400,
    icon: ICON,
    title: 'Deadlock Stats',
    show: false, // affichée en fondu une fois prête (évite le flash vide)
    skipTaskbar: !settings.showInTaskbar,
    frame: false,
    transparent: true,
    resizable: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  applyWindowSettings();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => { if (!settings.startHidden) fadeIn(); });

  // Cacher automatiquement quand on clique dans le jeu
  win.on('blur', () => {
    if (settings.autoHideOnBlur && !hidden) setTimeout(() => winAlive() && !win.isFocused() && setHidden(true), 150);
  });

  // Mémorise la position et la taille (sauf en mode réduit)
  let t;
  const remember = () => {
    if (hidden && hiddenAs === 'mini') return;
    clearTimeout(t);
    t = setTimeout(() => { if (!winAlive()) return; settings.bounds = win.getBounds(); saveSettings(); }, 500);
  };
  win.on('move', remember);
  win.on('resize', remember);

  // Fenêtre détruite : on arrête ce qui la touche encore (animation, détection du jeu, lecture de l'écran)
  win.on('closed', () => {
    clearInterval(animTimer);
    clearTimeout(t);
    win = null;
  });
}

// Une seule instance : relancer l'app ré-affiche l'overlay existant
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else app.on('second-instance', () => showWindow());

app.whenReady().then(() => {
  if (!gotLock) return;
  loadSettings();
  loadDiskCache();
  createWindow();
  if (settings.startHidden) { hidden = true; hiddenAs = 'hide'; }
  createTray();
  pollGame();
  setInterval(pollGame, 5000);
  // Priorité basse pour tous les processus de Deadlock Stats : le jeu passe toujours avant
  lowerPriority();
  setTimeout(lowerPriority, 3000); // les sous-processus (affichage, GPU) démarrent un peu après
  if (settings.screenRead) visionTick();
  if (!registerHotkey(settings.hotkey)) {
    console.warn(`Impossible d'enregistrer le raccourci ${settings.hotkey}`);
  }
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());