// Suivi des parties par le journal du jeu (option de lancement -condebug), sans lire l'écran
// ni la mémoire du jeu. Deadlock écrit lui-même ce fichier texte : on n'y lit que le numéro
// du match et les phases de la partie.
//
// Ce module ne dépend pas d'Electron : il est testé directement (tests/gamelog.spec.js).
'use strict';
const fs = require('fs');
const path = require('path');

const DEADLOCK_APP_ID = '1422450';
const CONDEBUG = '-condebug';

// ---------- Lecture du journal ----------
// Phases de jeu écrites par Deadlock (OnGameStateChanged: <nom> (<code>))
const STATES = {
  2: 'pick',      // WaitingForPlayersToJoin : choix des héros
  4: 'intro',     // MatchIntro
  5: 'loading',   // WaitForMapToLoad
  6: 'pregame',   // PreGameWait
  7: 'playing',   // GameInProgress
  8: 'postgame',  // PostGame
  11: 'end',      // End
};

function parseLine(line) {
  let m = /Lobby (\d+) for Match (\d+) created/.exec(line);
  if (m) return { type: 'created', lobbyId: m[1], matchId: Number(m[2]) };
  m = /Lobby (\d+) for Match (\d+) destroyed/.exec(line);
  if (m) return { type: 'destroyed', lobbyId: m[1], matchId: Number(m[2]) };
  m = /OnGameStateChanged: (\w+) \((\d+)\)/.exec(line);
  if (m) return { type: 'state', name: m[1], code: Number(m[2]), state: STATES[m[2]] || 'other' };
  return null;
}

// Heure en début de ligne (« 12/08 18:43:36 ») : sert à dater le début de la partie
function lineTime(line, now = new Date()) {
  const m = /^(\d\d)\/(\d\d) (\d\d):(\d\d):(\d\d)/.exec(line);
  if (!m) return null;
  const d = new Date(now.getFullYear(), Number(m[1]) - 1, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]));
  if (d - now > 86400e3) d.setFullYear(d.getFullYear() - 1); // journal du 31/12 lu le 1er janvier
  return d.getTime();
}

// État de la partie d'après les lignes lues. match = null hors partie.
function createTracker() {
  const st = { match: null };
  st.feed = (line) => {
    const ev = parseLine(line);
    if (!ev) return null;
    const at = lineTime(line);
    if (ev.type === 'created') {
      st.match = { id: ev.matchId, state: 'pick', createdAt: at, playingSince: null, ended: false };
    } else if (ev.type === 'state' && st.match && !st.match.ended) {
      if (ev.state === 'other') return null;
      st.match.state = ev.state;
      if (ev.state === 'playing' && !st.match.playingSince) st.match.playingSince = at;
      if (ev.state === 'end') st.match.ended = true;
    } else if (ev.type === 'destroyed' && st.match && st.match.id === ev.matchId) {
      st.match.ended = true;
      if (st.match.state !== 'end') st.match.state = 'postgame';
    } else return null;
    return { ...ev, match: st.match && { ...st.match } };
  };
  return st;
}

// Lit les nouvelles lignes du fichier à chaque appel. Le jeu réécrit le fichier à chaque lancement :
// s'il raccourcit, on repart du début.
function createTail(file) {
  let offset = 0, rest = '';
  return {
    read() {
      let size;
      try { size = fs.statSync(file).size; } catch { return null; }
      if (size < offset) { offset = 0; rest = ''; }
      if (size === offset) return [];
      const len = Math.min(size - offset, 8 * 1024 * 1024);
      const buf = Buffer.alloc(len);
      const fd = fs.openSync(file, 'r');
      try { fs.readSync(fd, buf, 0, len, offset); } finally { fs.closeSync(fd); }
      offset += len;
      const lines = (rest + buf.toString('utf8')).split(/\r?\n/);
      rest = lines.pop();
      return lines;
    },
  };
}

// ---------- Emplacements Steam ----------
// Petite lecture du format texte de Steam (VDF) : clés et valeurs entre guillemets, blocs { }.
function tokenize(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '{' || c === '}') out.push({ t: c, start: i, end: i + 1 });
    else if (c === '"') {
      let j = i + 1, v = '';
      for (; j < text.length && text[j] !== '"'; j++) {
        if (text[j] === '\\' && j + 1 < text.length) { v += text[j + 1]; j++; } else v += text[j];
      }
      out.push({ t: 's', v, start: i, end: j + 1 });
      i = j;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    }
  }
  return out;
}

// Arbre { clé (minuscules) : { key, value | children, start, end, open, close } }
function parseVdf(text) {
  const toks = tokenize(text);
  let k = 0;
  function block() {
    const children = [];
    while (k < toks.length && toks[k].t !== '}') {
      const key = toks[k++];
      if (!key || key.t !== 's') break;
      const next = toks[k];
      if (!next) break;
      if (next.t === 's') { k++; children.push({ key: key.v, value: next.v, keyTok: key, valTok: next }); }
      else if (next.t === '{') {
        k++;
        const kids = block();
        const close = toks[k++];
        children.push({ key: key.v, children: kids, keyTok: key, open: next, close });
      } else break;
    }
    return children;
  }
  return block();
}
const child = (list, key) => (list || []).find((c) => c.key.toLowerCase() === key.toLowerCase());

function steamLibraries(steamDir) {
  const libs = [steamDir];
  try {
    const tree = parseVdf(fs.readFileSync(path.join(steamDir, 'steamapps', 'libraryfolders.vdf'), 'utf8'));
    for (const lib of child(tree, 'libraryfolders')?.children || []) {
      const p = child(lib.children, 'path')?.value;
      if (p && !libs.some((l) => path.resolve(l).toLowerCase() === path.resolve(p).toLowerCase())) libs.push(p);
    }
  } catch { /* pas de fichier : seulement le dossier de Steam */ }
  return libs;
}

// console.log de Deadlock (là où le jeu est installé), même s'il n'existe pas encore
function consoleLogPath(steamDir) {
  if (!steamDir) return null;
  for (const lib of steamLibraries(steamDir)) {
    try {
      const acf = parseVdf(fs.readFileSync(path.join(lib, 'steamapps', `appmanifest_${DEADLOCK_APP_ID}.acf`), 'utf8'));
      const dir = child(child(acf, 'AppState')?.children, 'installdir')?.value || 'Deadlock';
      return path.join(lib, 'steamapps', 'common', dir, 'game', 'citadel', 'console.log');
    } catch { /* pas installé dans cette bibliothèque */ }
  }
  return path.join(steamDir, 'steamapps', 'common', 'Deadlock', 'game', 'citadel', 'console.log');
}

const localConfigPath = (steamDir, accountId) => path.join(steamDir, 'userdata', String(accountId), 'config', 'localconfig.vdf');

// ---------- Options de lancement de Deadlock ----------
const vdfEscape = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
const hasFlag = (opts, flag) => String(opts || '').split(/\s+/).some((o) => o.toLowerCase() === flag);

function readLaunchOptions(text) {
  const tree = parseVdf(text);
  const apps = child(child(child(child(child(tree, 'UserLocalConfigStore')?.children, 'Software')?.children, 'Valve')?.children, 'Steam')?.children, 'apps');
  const appBlock = child(apps?.children, DEADLOCK_APP_ID);
  return { apps, appBlock, opt: child(appBlock?.children, 'LaunchOptions') };
}

function getLaunchOptions(text) {
  const { apps, opt } = readLaunchOptions(text);
  if (!apps) return null;
  return opt ? opt.value : '';
}

// Ajoute (on = true) ou retire -condebug. Renvoie le nouveau texte, ou null si le fichier n'a pas
// la forme attendue (on ne touche alors à rien).
function setCondebug(text, on) {
  const { apps, appBlock, opt } = readLaunchOptions(text);
  if (!apps || !apps.open) return null;
  const current = opt ? opt.value : '';
  if (hasFlag(current, CONDEBUG) === on) return text;
  const next = on
    ? (current.trim() ? `${current.trim()} ${CONDEBUG}` : CONDEBUG)
    : current.split(/\s+/).filter((o) => o && o.toLowerCase() !== CONDEBUG).join(' ');
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  if (opt) return text.slice(0, opt.valTok.start) + `"${vdfEscape(next)}"` + text.slice(opt.valTok.end);
  // Pas encore d'options : on les ajoute en tête du bloc de Deadlock (ou on crée le bloc)
  const indentOf = (tok) => { const ls = text.lastIndexOf('\n', tok.start) + 1; return text.slice(ls, tok.start).replace(/\S.*/, ''); };
  if (appBlock) {
    const ind = indentOf(appBlock.keyTok) + '\t';
    return text.slice(0, appBlock.open.end) + `${nl}${ind}"LaunchOptions"\t\t"${vdfEscape(next)}"` + text.slice(appBlock.open.end);
  }
  const ind = indentOf(apps.keyTok) + '\t';
  return text.slice(0, apps.open.end)
    + `${nl}${ind}"${DEADLOCK_APP_ID}"${nl}${ind}{${nl}${ind}\t"LaunchOptions"\t\t"${vdfEscape(next)}"${nl}${ind}}`
    + text.slice(apps.open.end);
}

// Applique le changement au fichier de Steam (copie de sécurité d'abord, écriture atomique)
function applyCondebug(file, on) {
  const text = fs.readFileSync(file, 'utf8');
  const next = setCondebug(text, on);
  if (next === null) return { ok: false, error: 'format' };
  if (next === text) return { ok: true, changed: false };
  fs.copyFileSync(file, file + '.deadlockstats.bak');
  fs.writeFileSync(file + '.tmp', next);
  fs.renameSync(file + '.tmp', file);
  return { ok: true, changed: true };
}

// ---------- Joueurs d'une partie en direct (flux SSE de l'API) ----------
// Lit les lignes SQL de CCitadelPlayerController et rend { players: [{ account_id, team (0/1), hero_id }] }
// dès que tous les joueurs sont vus avec leur héros. `players` (Map) garde ce qui a été lu si le flux coupe.
async function readLivePlayers(stream, players = new Map()) {
  const decoder = new TextDecoder();
  const done = (fallback) => (players.size ? { players: [...players.values()] } : { error: fallback });
  let buf = '', event = 'message';
  for await (const chunk of stream) {
    buf += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (line === '') { event = 'message'; continue; } // fin d'un message SSE : le type repart à zéro
      if (line.startsWith('event:')) { event = line.slice(6).trim(); continue; }
      if (!line.startsWith('data:')) continue;
      if (event === 'error' || event === 'end') return done(event === 'error' ? 'api' : 'empty');
      if (event !== 'message') continue;
      let row;
      try { row = JSON.parse(line.slice(5)); } catch { continue; }
      // SteamID64 sur 17 chiffres : trop grand pour un nombre JavaScript exact, on le lit dans le texte
      const sid = BigInt(/"m_steamID"\s*:\s*"?(\d+)/.exec(line)?.[1] || 0);
      const team = Number(row.m_iTeamNum);
      if (sid <= STEAM64_BASE || (team !== 2 && team !== 3)) continue; // spectateurs, emplacements vides
      const id = Number(sid - STEAM64_BASE);
      const seenBefore = players.has(id);
      players.set(id, { account_id: id, team: team - 2, hero_id: Number(row.m_PlayerDataGlobal__m_nHeroID) || 0 });
      // Chaque joueur revient à chaque image : au premier retour d'un joueur déjà vu, la liste est complète
      if (seenBefore && players.size >= 2 && [...players.values()].every((p) => p.hero_id > 0)) return done('empty');
    }
  }
  return done('empty');
}
const STEAM64_BASE = 76561197960265728n;

module.exports = {
  readLivePlayers,
  DEADLOCK_APP_ID, CONDEBUG, STATES, parseLine, lineTime, createTracker, createTail,
  parseVdf, consoleLogPath, localConfigPath, getLaunchOptions, setCondebug, applyCondebug, hasFlag,
};
