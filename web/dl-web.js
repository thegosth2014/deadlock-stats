'use strict';
// Pont « web » : remplace preload.js quand l'interface tourne dans un navigateur.
// Même API window.dl que l'overlay, mais :
//  - les appels vont directement à deadlock-api.com (CORS ouvert), avec cache ;
//  - les paramètres sont gardés dans le navigateur (localStorage) ;
//  - tout ce qui touche au jeu (détection de partie, lecture de l'écran, fenêtre) est désactivé.
(() => {
  const API = 'https://api.deadlock-api.com';
  const DEFAULTS = {
    myAccountId: null, myAccountName: '', hotkey: 'CommandOrControl+Shift+D', opacity: 1,
    alwaysOnTop: true, uiLanguage: '', assetLanguage: '', buildLanguage: '', defaultPeriod: 7, defaultRank: '',
    matchCount: 20, liveRefresh: 30, hideMode: 'hide', ghostOpacity: 0.35, autoHideOnBlur: false,
    animations: true, screenRead: false, visionRegions: null, visionLocked: null,
    autoAccount: false, autoShowOnGame: false, autoRecap: false,
    showInTaskbar: false, closeToTray: true, startHidden: false,
  };
  // Fonctions réservées à l'appli : toujours coupées sur le site
  const WEB_FORCED = { autoAccount: false, autoShowOnGame: false, autoRecap: false, screenRead: false };

  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch { /* stockage indisponible */ } },
    keys() { try { return Object.keys(localStorage); } catch { return []; } },
  };
  const SETTINGS_KEY = 'deadstats:settings';
  const API_KEY = 'deadstats:api:';

  let settings = { ...DEFAULTS, ...(store.get(SETTINGS_KEY) || {}), ...WEB_FORCED };
  const saveSettings = () => store.set(SETTINGS_KEY, settings);

  // ---------- API avec cache (mêmes durées que l'appli) ----------
  function ttlFor(p) {
    if (p.startsWith('/v1/assets')) return 24 * 3600e3;
    if (p.startsWith('/v1/analytics') || p.startsWith('/v1/builds')) return 3600e3;
    if (p.startsWith('/v1/matches/active')) return 15e3;
    if (/^\/v1\/matches\/\d+\/metadata/.test(p)) return 24 * 3600e3;
    return 60e3;
  }
  // Données du jeu gardées dans le navigateur : la page suivante s'affiche tout de suite
  const PERSIST = (p) => p.startsWith('/v1/assets') || p.startsWith('/v1/analytics') || p.startsWith('/v1/builds');

  const cache = new Map();
  const inflight = new Map();

  async function get(p) {
    if (typeof p !== 'string' || !p.startsWith('/v1/')) throw new Error('Chemin invalide');
    let hit = cache.get(p);
    if (!hit && PERSIST(p)) { hit = store.get(API_KEY + p); if (hit) cache.set(p, hit); }
    if (hit && Date.now() - hit.t < ttlFor(p)) return hit.data;
    if (hit && PERSIST(p)) { fetchApi(p).catch(() => {}); return hit.data; }
    return fetchApi(p);
  }
  function fetchApi(p) {
    if (!inflight.has(p)) inflight.set(p, fetchNow(p).finally(() => inflight.delete(p)));
    return inflight.get(p);
  }
  async function fetchNow(p) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch(API + p, { headers: { Accept: 'application/json' } });
      if (res.status === 429 || res.status === 503) {
        const wait = Number(res.headers.get('retry-after') || 1) * 1000;
        await new Promise((r) => setTimeout(r, Math.min(wait, 5000)));
        continue;
      }
      if (res.status === 404) throw new Error('Introuvable (404)');
      if (!res.ok) throw new Error(`API ${res.status} sur ${p.split('?')[0]}`);
      const data = await res.json();
      const entry = { t: Date.now(), data };
      cache.set(p, entry);
      if (cache.size > 500) cache.delete(cache.keys().next().value);
      if (PERSIST(p)) store.set(API_KEY + p, entry); // ignoré si le navigateur est plein
      return data;
    }
    throw new Error('API surchargée, réessaie dans quelques secondes');
  }

  const noop = () => {};
  window.dl = {
    web: true,
    get,
    getSettings: async () => settings,
    setSettings: async (patch) => {
      if (patch && typeof patch === 'object') {
        for (const k of Object.keys(patch)) if (k in DEFAULTS) settings[k] = patch[k];
        Object.assign(settings, WEB_FORCED);
        saveSettings();
      }
      return { ok: true, settings };
    },
    resetSettings: async () => { settings = { ...DEFAULTS }; store.del(SETTINGS_KEY); return settings; },
    clearCache: async () => {
      cache.clear();
      store.keys().filter((k) => k.startsWith(API_KEY)).forEach((k) => store.del(k));
      return true;
    },
    // Fenêtre de l'overlay : sans objet dans un navigateur
    hide: noop, show: noop, toggle: noop, quit: noop, onState: noop, onAnim: noop, onNavTab: noop,
    // Lecture de l'écran : réservée à l'appli
    visionStatus: async () => ({ enabled: false, calibrated: false, templates: 0, locked: null, scanning: false }),
    calibrate: noop, scanNow: noop, visionRearm: async () => true,
    onRearmed: noop, onVision: noop, onCountdown: noop, onSettingsChanged: noop,
    // Détection de la partie : réservée à l'appli
    getGame: async () => ({ running: false, account: null }),
    onGameState: noop, onGameStarted: noop, onGameStopped: noop,
    // Support : l'e-mail prérempli s'ouvre dans l'appli de messagerie
    appInfo: async () => ({ version: document.body?.dataset.version || '', platform: self.Capacitor?.isNativePlatform?.() ? 'Android' : 'Site web' }),
    openSupport: async (url) => {
      if (typeof url !== 'string' || !url.startsWith('mailto:deadlockstatssupport@gmail.com?')) return false;
      location.href = url;
      return true;
    },
  };
})();
