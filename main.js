const { app, BrowserWindow, globalShortcut, ipcMain, screen, Tray, Menu, nativeImage, dialog, shell } = require('electron');
const { execFile } = require('child_process');
const os = require('os');
const vision = require('./vision');
const gamelog = require('./gamelog');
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
  uiLanguage: '',          // langue de l'interface, '' = celle du système
  assetLanguage: '',       // noms des héros / items, '' = comme l'interface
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
  lastSeenVersion: '',     // dernière version dont la notice des nouveautés a été montrée
  // Suivi des parties par le journal du jeu (-condebug)
  logTracking: false,
  condebugAdded: false,    // -condebug ajouté par Deadlock Stats (retiré si on désactive le suivi)
  condebugPending: '',     // 'add' | 'remove' : à faire dès que Steam est fermé
  pendingSalts: [],        // matchs terminés à faire récupérer par l'API { id, next, tries, at }
  myMatches: [],           // derniers matchs vus dans le journal { id, at }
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

// ---------- Langue (menu de l'icône, fenêtre de calibration) ----------
// Mêmes traductions que l'interface : renderer/lang/xx.js, puis renderer/i18n.js
globalThis.I18N_DICT = {};
for (const f of fs.readdirSync(path.join(__dirname, 'renderer', 'lang'))) {
  if (/^[a-z]{2}\.js$/.test(f)) globalThis.I18N_DICT[f.slice(0, 2)] = require(path.join(__dirname, 'renderer', 'lang', f));
}
const i18n = require('./renderer/i18n.js');
const mt = (key, vars) => {
  i18n.setLang(settings.uiLanguage || i18n.detectLang(app.getPreferredSystemLanguages?.() || [app.getLocale()]));
  return i18n.t(key, vars);
};

// ---------- Zone de notification (icône près de l'horloge) ----------
let tray = null;
function buildTrayMenu() {
  if (!tray) return;
  tray.setToolTip(game.running ? `Deadlock Stats — ${mt('jeu détecté')}` : 'Deadlock Stats');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: hidden || !win?.isVisible() ? mt('Afficher l\'overlay') : mt('Cacher l\'overlay'), click: () => (hidden || !win.isVisible() ? showWindow() : setHidden(true)) },
    { label: mt('Voir le live'), click: () => { showWindow(); win?.webContents.send('nav:tab', 'live'); } },
    { label: mt('Paramètres'), click: () => { showWindow(); win?.webContents.send('nav:tab', 'settings'); } },
    { label: settings.visionLocked ? mt('Adversaires retenus ({n})', { n: settings.visionLocked.enemy.length }) : mt('Adversaires : pas encore lus'), enabled: false },
    { label: mt('Relire l\'écran maintenant'), enabled: !!settings.visionRegions?.enemy, click: () => visionTick(true) },
    { type: 'separator' },
    { label: game.running ? mt('● Deadlock détecté') : mt('○ Deadlock non lancé'), enabled: false },
    { label: game.account ? mt('Compte Steam : {id}', { id: game.account }) : mt('Compte Steam non détecté'), enabled: false },
    { type: 'separator' },
    { label: mt('Quitter'), click: () => { app.isQuitting = true; app.quit(); } },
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
  if (process.env.DEADSTATS_STEAM_DIR) return accountFromLoginUsers(process.env.DEADSTATS_STEAM_DIR); // tests
  if (process.platform !== 'win32') return null;
  const active = await regQuery('HKCU\\Software\\Valve\\Steam\\ActiveProcess', 'ActiveUser');
  const id = active ? parseInt(active, 16) : 0;
  if (id > 0) return id;
  // Steam fermé : on prend le dernier compte utilisé
  const steamPath = await regQuery('HKCU\\Software\\Valve\\Steam', 'SteamPath');
  if (!steamPath) return null;
  return accountFromLoginUsers(steamPath);
}
function accountFromLoginUsers(steamPath) {
  try {
    const vdf = fs.readFileSync(path.join(steamPath, 'config', 'loginusers.vdf'), 'utf8');
    const blocks = [...vdf.matchAll(/"(\d{17})"\s*\{([^}]*)\}/g)];
    const recent = blocks.find((b) => /"MostRecent"\s*"1"/.test(b[2])) || blocks[0];
    if (recent) return Number(BigInt(recent[1]) - 76561197960265728n);
  } catch { /* pas de fichier */ }
  return null;
}

function isDeadlockRunning() {
  if (process.env.DEADSTATS_GAME_RUNNING) return Promise.resolve(process.env.DEADSTATS_GAME_RUNNING === '1'); // tests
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

// Le compte Steam change rarement : on relit le registre toutes les minutes, pas à chaque tour
let accountCheckedAt = 0;
async function steamAccountCached() {
  if (Date.now() - accountCheckedAt < 60e3) return game.account;
  accountCheckedAt = Date.now();
  return detectSteamAccount();
}

let firstPoll = true;
async function pollGame() {
  const [running, account] = await Promise.all([isDeadlockRunning(), steamAccountCached()]);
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
    else scheduleVision();
  }
  firstPoll = false;
  if (!running && changed) clearTimeout(vstate.timer);
  checkPendingCondebug();
}

ipcMain.handle('game:get', () => ({ ...game }));

// ---------- Suivi des parties par le journal du jeu (-condebug) ----------
// Avec l'option de lancement -condebug, Deadlock écrit un journal texte (console.log). On y lit
// le numéro du match et les phases de la partie : rien d'autre, et jamais la mémoire du jeu.
// Tests : DEADSTATS_STEAM_DIR (faux dossier Steam), DEADSTATS_STEAM_RUNNING (0/1).
const track = { tail: null, tracker: gamelog.createTracker(), timer: null, logPath: null, steamDir: null };

async function steamDir() {
  if (process.env.DEADSTATS_STEAM_DIR) return process.env.DEADSTATS_STEAM_DIR;
  if (track.steamDir) return track.steamDir;
  const p = process.platform === 'win32' ? await regQuery('HKCU\\Software\\Valve\\Steam', 'SteamPath') : null;
  track.steamDir = p ? path.normalize(p) : null;
  return track.steamDir;
}
function isSteamRunning() {
  if (process.env.DEADSTATS_STEAM_RUNNING) return Promise.resolve(process.env.DEADSTATS_STEAM_RUNNING === '1');
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(false);
    execFile('tasklist', ['/FI', 'IMAGENAME eq steam.exe', '/FO', 'CSV', '/NH'], { windowsHide: true },
      (err, out) => resolve(!err && /steam\.exe/i.test(out)));
  });
}

// État de -condebug dans les options de lancement de Deadlock pour le compte Steam de ce PC
async function trackingStatus() {
  const dir = await steamDir();
  const account = game.account || await detectSteamAccount();
  const st = { on: !!settings.logTracking, pending: settings.condebugPending, steamFound: !!dir, account: account || null };
  if (dir) {
    st.logPath = gamelog.consoleLogPath(dir);
    st.logExists = fs.existsSync(st.logPath);
  }
  if (dir && account) {
    try {
      const opts = gamelog.getLaunchOptions(fs.readFileSync(gamelog.localConfigPath(dir, account), 'utf8'));
      st.condebug = opts === null ? 'unknown' : gamelog.hasFlag(opts, gamelog.CONDEBUG);
    } catch { st.condebug = 'unknown'; }
  }
  st.match = track.tracker.match;
  return st;
}

// Ajoute ou retire -condebug. Steam réécrit ses réglages en se fermant : s'il est ouvert, on
// attend qu'il soit fermé (vérifié à chaque tour de détection du jeu).
async function applyCondebugNow(on) {
  const dir = await steamDir();
  const account = game.account || await detectSteamAccount();
  if (!dir || !account) return 'no-steam';
  if (await isSteamRunning()) { settings.condebugPending = on ? 'add' : 'remove'; saveSettings(); return 'pending'; }
  try {
    const r = gamelog.applyCondebug(gamelog.localConfigPath(dir, account), on);
    if (!r.ok) return 'error';
    settings.condebugPending = '';
    if (on && r.changed) settings.condebugAdded = true;
    if (!on) settings.condebugAdded = false;
    saveSettings();
    return r.changed ? (on ? 'added' : 'removed') : (on ? 'present' : 'absent');
  } catch { return 'error'; }
}

async function checkPendingCondebug() {
  if (!settings.condebugPending || await isSteamRunning()) return;
  const result = await applyCondebugNow(settings.condebugPending === 'add');
  if (win && (result === 'added' || result === 'removed')) win.webContents.send('tracking:changed', await trackingStatus());
}

ipcMain.handle('tracking:status', () => trackingStatus());
ipcMain.handle('tracking:set', async (_e, on) => {
  on = !!on;
  settings.logTracking = on;
  saveSettings();
  let result = 'unchanged';
  if (on) result = await applyCondebugNow(true);
  else if (settings.condebugAdded || settings.condebugPending === 'add') result = await applyCondebugNow(false);
  else if (settings.condebugPending) { settings.condebugPending = ''; saveSettings(); }
  startTracking();
  return { result, status: await trackingStatus() };
});

function sendMatch(ev) {
  if (win) win.webContents.send('match:log', { type: ev.type, state: ev.state || null, match: ev.match });
}

function rememberMatch(id) {
  if ((settings.myMatches || []).some((m) => m.id === id)) return;
  settings.myMatches = [{ id, at: Date.now() }, ...(settings.myMatches || [])].slice(0, 50);
  saveSettings();
}
// Partie terminée : premier essai 30 s après la fin (Steam met un peu de temps à préparer le match)
const SALTS_DELAY = process.env.DEADSTATS_SALTS_DELAY ? Number(process.env.DEADSTATS_SALTS_DELAY) : 30e3;
function queueSalts(id) {
  const mine = (settings.myMatches || []).find((m) => m.id === id);
  if (mine?.ingested || (settings.pendingSalts || []).some((p) => p.id === id)) return;
  settings.pendingSalts = [...(settings.pendingSalts || []), { id, at: Date.now(), next: Date.now() + SALTS_DELAY, tries: 0 }];
  saveSettings();
  saltsTick();
}

async function trackTick() {
  clearTimeout(track.timer);
  if (!settings.logTracking) return;
  const dir = await steamDir();
  const logPath = process.env.DEADSTATS_CONSOLE_LOG || (dir && gamelog.consoleLogPath(dir));
  if (logPath !== track.logPath) { track.logPath = logPath; track.tail = logPath ? gamelog.createTail(logPath) : null; }
  const lines = track.tail ? track.tail.read() : null;
  for (const line of lines || []) {
    const ev = track.tracker.feed(line);
    if (!ev) continue;
    if (ev.type === 'created') rememberMatch(ev.matchId);
    // Partie terminée : on fait récupérer le match par l'API pour qu'il arrive dans l'historique
    if (ev.match?.ended && ev.type !== 'created') { rememberMatch(ev.match.id); queueSalts(ev.match.id); }
    sendMatch(ev);
  }
  track.timer = setTimeout(trackTick, 2000);
}
function startTracking() {
  clearTimeout(track.timer);
  if (settings.logTracking) trackTick();
}

// ---------- Matchs terminés : récupération par l'API (pour l'historique) ----------
// deadlock-api n'ajoute un match que si quelqu'un lui en donne les « salts ». On les lui fait
// chercher auprès de Steam (3 demandes par heure et par adresse IP : on attend le délai demandé).
let saltsTimer = null, saltsBusy = false;
async function saltsTick() {
  clearTimeout(saltsTimer);
  if (saltsBusy) return;
  const now = Date.now();
  // Abandon au bout de 2 jours ou de 12 essais
  settings.pendingSalts = (settings.pendingSalts || []).filter((p) => now - p.at < 2 * 86400e3 && p.tries < 12);
  const due = settings.pendingSalts.filter((p) => p.next <= now).sort((a, b) => a.next - b.next)[0];
  if (due) {
    saltsBusy = true;
    try { await fetchSalts(due); } finally { saltsBusy = false; }
    saveSettings();
  }
  const next = Math.min(...(settings.pendingSalts || []).map((p) => p.next));
  if (Number.isFinite(next)) saltsTimer = setTimeout(saltsTick, Math.max(5e3, Math.min(next - Date.now(), 3600e3)));
}

async function fetchSalts(p) {
  p.tries++;
  const done = () => {
    settings.pendingSalts = settings.pendingSalts.filter((x) => x.id !== p.id);
    const mine = (settings.myMatches || []).find((m) => m.id === p.id);
    if (mine) mine.ingested = true;
    if (win) win.webContents.send('match:ingested', { matchId: p.id });
  };
  try {
    // L'API connaît peut-être déjà le match
    const known = await fetch(`${API}/v1/matches/${p.id}/salts?disable_steam=true`, { headers: { Accept: 'application/json' } });
    if (known.ok) return done();
    const res = await fetch(`${API}/v1/matches/${p.id}/salts`, { headers: { Accept: 'application/json', 'User-Agent': 'Deadlock-Stats' } });
    if (res.ok) {
      const salts = await res.json();
      // On les envoie aussi à l'API pour qu'elle les garde (c'est fait pour)
      await fetch(`${API}/v1/matches/salts`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Deadlock-Stats' },
        body: JSON.stringify((Array.isArray(salts) ? salts : [salts]).map((s) => ({
          match_id: s.match_id ?? p.id, cluster_id: s.cluster_id, metadata_salt: s.metadata_salt, replay_salt: s.replay_salt,
        }))),
      }).catch(() => {});
      return done();
    }
    const wait = Number(res.headers.get('retry-after')) * 1000;
    // Trop de demandes ou Steam occupé : on attend le délai donné ; sinon, 10 min
    p.next = Date.now() + (wait > 0 ? Math.min(wait, 3600e3) + 5e3 : 10 * 60e3);
  } catch {
    p.next = Date.now() + 10 * 60e3;
  }
}

// ---------- Joueurs de la partie en cours (l'API regarde le match en direct) ----------
// 6 parties « regardées » par heure et par IP : un seul essai réussi par match suffit.
const livePlayersCache = new Map(); // matchId -> { players, at } | Promise
const LIVE_QUERY = 'SELECT "m_steamID", "m_iTeamNum", "m_PlayerDataGlobal__m_nHeroID" FROM CCitadelPlayerController';

async function fetchLivePlayers(matchId) {
  const url = `${API}/v1/matches/demo/live/query?match_id=${matchId}&query=${encodeURIComponent(LIVE_QUERY)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 150e3); // la diffusion met parfois 1 à 2 min à démarrer
  const players = new Map();
  try {
    const res = await fetch(url, { headers: { Accept: 'text/event-stream' }, signal: ctrl.signal });
    if (res.status === 429) return { error: 'rate' };
    if (!res.ok || !res.body) return { error: 'api' };
    return await gamelog.readLivePlayers(res.body, players);
  } catch {
    return players.size ? { players: [...players.values()] } : { error: 'timeout' };
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
}

ipcMain.handle('live:players', async (_e, matchId) => {
  matchId = Number(matchId);
  if (!Number.isSafeInteger(matchId) || matchId <= 0) return { error: 'invalid' };
  const hit = livePlayersCache.get(matchId);
  if (hit instanceof Promise) return hit;
  // Liste complète (héros choisis) : gardée ; sinon on redemande au plus une fois par minute
  if (hit && (hit.complete || Date.now() - hit.at < 60e3)) return hit;
  const job = fetchLivePlayers(matchId).then((r) => {
    const v = { ...r, at: Date.now(), complete: !!r.players?.length && r.players.every((p) => p.hero_id > 0) };
    livePlayersCache.set(matchId, v);
    if (livePlayersCache.size > 20) livePlayersCache.delete(livePlayersCache.keys().next().value);
    return v;
  });
  livePlayersCache.set(matchId, job);
  return job;
});
ipcMain.handle('tracking:matches', () => (settings.myMatches || []).slice(0, 50));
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
  if ('uiLanguage' in patch) buildTrayMenu(); // menu de l'icône dans la nouvelle langue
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

// Version Microsoft Store : c'est le Store qui installe les mises à jour, on ne propose rien
const FROM_STORE = !!process.windowsStore || process.env.DEADSTATS_STORE === '1';

ipcMain.handle('update:check', async () => {
  if (FROM_STORE) return { store: true };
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
  if (FROM_STORE || !isRepoUrl(url)) return false;
  if (process.env.DEADSTATS_NO_EXTERNAL) global.__openedUrl = url; // tests : pas de navigateur
  else shell.openExternal(url);
  return true;
});

// Support : seul un e-mail vers l'adresse du support peut être ouvert
const SUPPORT_MAILTO = 'mailto:deadlockstatssupport@gmail.com?';
// Sur le Microsoft Store, l'appli s'appelle « Lockstats » (le Store refuse le nom d'un autre jeu dans le titre)
const STORE_NAME = 'Lockstats';
ipcMain.handle('app:info', () => ({ version: app.getVersion(), platform: FROM_STORE ? 'Windows (Microsoft Store)' : 'Windows', name: FROM_STORE ? STORE_NAME : 'Deadlock Stats' }));
ipcMain.handle('support:open', (_e, url) => {
  if (typeof url !== 'string' || !url.startsWith(SUPPORT_MAILTO) || url.length > 4000 || /[\s"'<>]/.test(url)) return false;
  if (process.env.DEADSTATS_NO_EXTERNAL) global.__openedUrl = url; // tests : pas de client mail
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
// Lecture de l'écran, réglée pour ne pas gêner le jeu :
//  - début de partie (4 premières minutes après le réarmement) : une capture toutes les 6 s ;
//  - ensuite (menus, file d'attente) : toutes les 15 s ;
//  - héros retenus : une vérification toutes les 90 s, pour voir si la partie a changé.
// (une capture coûte 0,3 à 0,7 s sous Windows : on en fait le moins possible pendant une partie)
const VISION_FAST = 6000;
const VISION_SLOW = 15000;
const VISION_FAST_FOR = 4 * 60e3;
const VISION_CHECK = 90e3;

function lowerPriority() {
  const low = os.constants.priority.PRIORITY_BELOW_NORMAL;
  for (const m of app.getAppMetrics()) { try { os.setPriority(m.pid, low); } catch { /* ignoré */ } }
}
const vstate = { timer: null, busy: false, last: null, prevSet: null, emittedKey: null, templatesReady: null, armedAt: Date.now(), misses: 0 };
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
  // On ne cache l'overlay que s'il recouvre les portraits : sinon Windows recompose l'écran pour rien
  const protect = winAlive() && win.isVisible() && overlayCoversPortraits();
  if (protect) { win.setContentProtection(true); await new Promise((r) => setTimeout(r, 60)); }
  try { return await vision.captureScreen(); }
  finally { if (protect && winAlive()) win.setContentProtection(false); }
}

function overlayCoversPortraits() {
  const regs = [settings.visionRegions?.enemy, settings.visionRegions?.ally].filter(Boolean);
  if (!regs.length) return true;
  const d = screen.getPrimaryDisplay().bounds, w = win.getBounds();
  return regs.some((r) => {
    const x = d.x + r.x * d.width, y = d.y + r.y * d.height, rw = r.w * d.width, rh = r.h * d.height;
    return w.x < x + rw && w.x + w.width > x && w.y < y + rh && w.y + w.height > y;
  });
}

// Héros retenus : la barre du haut montre-t-elle encore les mêmes adversaires ?
// Deux vérifications ratées de suite (menu, nouvelle partie) : on réarme pour la partie suivante.
async function visionCheckLocked() {
  vstate.timer = null;
  if (!settings.visionLocked || !settings.screenRead || !game.running || !settings.visionRegions?.enemy) return;
  if (!vstate.busy) {
    vstate.busy = true;
    let rearm = false;
    try {
      await ensureTemplates();
      const shot = await captureWithoutOverlay();
      const res = await vision.detect(shot, { enemy: settings.visionRegions.enemy });
      const seen = confidentIds(res.enemy);
      const kept = seen.filter((e) => settings.visionLocked.enemy.includes(e)).length;
      vstate.misses = kept >= 2 ? 0 : vstate.misses + 1;
      rearm = vstate.misses >= 2;
    } catch (e) {
      if (process.env.DEADSTATS_DEBUG) console.log('[vision] vérification', e);
    } finally { vstate.busy = false; }
    if (rearm) return rearmVision('portraits-changed');
  }
  vstate.timer = setTimeout(visionCheckLocked, VISION_CHECK);
}
function scheduleVision() {
  clearTimeout(vstate.timer);
  vstate.timer = null;
  if (!settings.screenRead || !game.running || !settings.visionRegions?.enemy) return;
  if (settings.visionLocked) { vstate.timer = setTimeout(visionCheckLocked, VISION_CHECK); return; }
  const fast = Date.now() - vstate.armedAt < VISION_FAST_FOR;
  vstate.timer = setTimeout(() => visionTick(), fast ? VISION_FAST : VISION_SLOW);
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
  vstate.armedAt = Date.now(); vstate.misses = 0;
  if (winAlive()) win.webContents.send('vision:rearmed', reason);
  buildTrayMenu();
  visionTick();
}

async function visionTick(force = false) {
  clearTimeout(vstate.timer);
  vstate.timer = null;
  // Héros déjà retenus pour cette partie : seulement la vérification lente (sauf demande manuelle)
  if (settings.visionLocked && !force) return scheduleVision();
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
        vstate.misses = 0;
        win?.webContents.send('vision:result', { enemy, ally, forced: force, locked: true });
        return scheduleVision();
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
  // Pas encore sûr : on réessaie (seulement si le jeu tourne), vite au début puis plus lentement
  scheduleVision();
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
  calibWin.loadFile(path.join(__dirname, 'renderer', 'calibrate.html'), { query: { lang: i18n.LANGS[settings.uiLanguage] ? settings.uiLanguage : i18n.detectLang(app.getPreferredSystemLanguages?.() || [app.getLocale()]) } });
  calibWin.on('closed', () => { calibWin = null; calibImage = null; });
}

ipcMain.handle('vision:calibrate', (_e, delay) => { openCalibration(Number(delay) || 5); return true; });
ipcMain.handle('calib:get', () => ({
  shot: calibImage ? calibImage.toDataURL() : null,
  regions: settings.visionRegions,
}));
ipcMain.handle('calib:open', async () => {
  const r = await dialog.showOpenDialog(calibWin, {
    title: mt('Ouvrir une capture d\'écran du jeu'),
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
  startTracking();
  saltsTick();
  if (!registerHotkey(settings.hotkey)) {
    console.warn(`Impossible d'enregistrer le raccourci ${settings.hotkey}`);
  }
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());