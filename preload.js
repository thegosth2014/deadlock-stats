const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dl', {
  get: (path) => ipcRenderer.invoke('api:get', path),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  resetSettings: () => ipcRenderer.invoke('settings:reset'),
  clearCache: () => ipcRenderer.invoke('cache:clear'),
  hide: () => ipcRenderer.send('win:hide'),
  show: () => ipcRenderer.send('win:show'),
  toggle: () => ipcRenderer.send('win:toggle'),
  quit: () => ipcRenderer.send('win:quit'),
  onState: (cb) => ipcRenderer.on('win:state', (_e, s) => cb(s)),
  onAnim: (cb) => ipcRenderer.on('win:anim', (_e, a) => cb(a)),
  onNavTab: (cb) => ipcRenderer.on('nav:tab', (_e, t) => cb(t)),
  // Lecture de l'écran
  visionStatus: () => ipcRenderer.invoke('vision:status'),
  calibrate: (delay) => ipcRenderer.invoke('vision:calibrate', delay),
  scanNow: () => ipcRenderer.invoke('vision:scanNow'),
  visionRearm: (reason) => ipcRenderer.invoke('vision:rearm', reason),
  onRearmed: (cb) => ipcRenderer.on('vision:rearmed', (_e, r) => cb(r)),
  onVision: (cb) => ipcRenderer.on('vision:result', (_e, r) => cb(r)),
  onCountdown: (cb) => ipcRenderer.on('vision:countdown', (_e, s) => cb(s)),
  onSettingsChanged: (cb) => ipcRenderer.on('settings:changed', (_e, s) => cb(s)),
  // Connexion locale au jeu
  getGame: () => ipcRenderer.invoke('game:get'),
  onGameState: (cb) => ipcRenderer.on('game:state', (_e, s) => cb(s)),
  onGameStarted: (cb) => ipcRenderer.on('game:started', () => cb()),
  onGameStopped: (cb) => ipcRenderer.on('game:stopped', () => cb()),
  // Suivi des parties par le journal du jeu (-condebug)
  trackingStatus: () => ipcRenderer.invoke('tracking:status'),
  trackingSet: (on) => ipcRenderer.invoke('tracking:set', on),
  trackingMatches: () => ipcRenderer.invoke('tracking:matches'),
  livePlayers: (matchId) => ipcRenderer.invoke('live:players', matchId),
  onTrackingChanged: (cb) => ipcRenderer.on('tracking:changed', (_e, s) => cb(s)),
  onMatchLog: (cb) => ipcRenderer.on('match:log', (_e, ev) => cb(ev)),
  onMatchIngested: (cb) => ipcRenderer.on('match:ingested', (_e, ev) => cb(ev)),
  // Mises à jour
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  openUpdate: (url) => ipcRenderer.invoke('update:open', url),
  // Support : version de l'appli et ouverture de l'e-mail prérempli
  appInfo: () => ipcRenderer.invoke('app:info'),
  openSupport: (mailto) => ipcRenderer.invoke('support:open', mailto),
});
