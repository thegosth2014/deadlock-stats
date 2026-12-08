// Tests du suivi des parties par le journal du jeu (gamelog.js), sans Electron
'use strict';
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const g = require('../gamelog');

test('lignes du journal : création du match, phases, fin', () => {
  expect(g.parseLine('12/08 18:43:36 Lobby 174254176923117753 for Match 150906386 created'))
    .toEqual({ type: 'created', lobbyId: '174254176923117753', matchId: 150906386 });
  expect(g.parseLine('12/08 18:45:12 OnGameStateChanged: GameInProgress (7)')).toMatchObject({ type: 'state', state: 'playing' });
  expect(g.parseLine('12/08 19:14:45 Lobby 1 for Match 150906386 destroyed')).toMatchObject({ type: 'destroyed', matchId: 150906386 });
  expect(g.parseLine('12/08 18:41:16 ChangeGameState: MatchIntro (4)')).toBeNull(); // repaire (Hideout), pas une partie
  expect(g.parseLine('Bullet Hit Mismatch: client hit entity#3069/npc_trooper')).toBeNull();
});

test('suivi : phases d\'un match, rien avant la création ni après la fin', () => {
  const tr = g.createTracker();
  expect(tr.feed('12/08 18:41:16 OnGameStateChanged: MatchIntro (4)')).toBeNull(); // repaire avant le match
  tr.feed('12/08 18:43:36 Lobby 9 for Match 42 created');
  expect(tr.match).toMatchObject({ id: 42, state: 'pick', ended: false });
  tr.feed('12/08 18:45:12 OnGameStateChanged: GameInProgress (7)');
  expect(tr.match.state).toBe('playing');
  expect(tr.match.playingSince).toBe(g.lineTime('12/08 18:45:12 x'));
  tr.feed('12/08 19:14:44 OnGameStateChanged: PostGame (8)');
  tr.feed('12/08 19:14:45 Lobby 9 for Match 42 destroyed');
  expect(tr.match).toMatchObject({ state: 'postgame', ended: true });
  expect(tr.feed('12/08 19:15:00 OnGameStateChanged: MatchIntro (4)')).toBeNull(); // retour au repaire
});

test('lecture du fichier : seulement les nouvelles lignes, et retour au début quand le jeu le réécrit', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'deadstats-log-')), 'console.log');
  const tail = g.createTail(f);
  expect(tail.read()).toBeNull(); // pas encore de fichier
  fs.writeFileSync(f, 'a\r\nb\r\nc');
  expect(tail.read()).toEqual(['a', 'b']); // « c » n'est pas fini
  fs.appendFileSync(f, 'd\r\n');
  expect(tail.read()).toEqual(['cd']);
  expect(tail.read()).toEqual([]);
  fs.writeFileSync(f, 'neuf\n'); // jeu relancé : fichier plus court
  expect(tail.read()).toEqual(['neuf']);
});

const CFG = (inner) => `"UserLocalConfigStore"\n{\n\t"Software"\n\t{\n\t\t"Valve"\n\t\t{\n\t\t\t"Steam"\n\t\t\t{\n\t\t\t\t"apps"\n\t\t\t\t{\n${inner}\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n}\n`;
const APP = (opts) => `\t\t\t\t\t"1422450"\n\t\t\t\t\t{\n\t\t\t\t\t\t"LastPlayed"\t\t"1"\n${opts === undefined ? '' : `\t\t\t\t\t\t"LaunchOptions"\t\t"${opts}"\n`}\t\t\t\t\t}\n`;

test('options de lancement : -condebug ajouté à la suite des autres, sans doublon, et retiré proprement', () => {
  const text = CFG(APP('-novid -high'));
  const on = g.setCondebug(text, true);
  expect(g.getLaunchOptions(on)).toBe('-novid -high -condebug');
  expect(g.setCondebug(on, true)).toBe(on); // déjà là : rien ne change
  expect(g.setCondebug(on, false)).toBe(text); // retiré : on retrouve exactement le fichier d'avant
  expect(g.setCondebug(CFG(APP('-CONDEBUG')), true)).toBe(CFG(APP('-CONDEBUG')));
});

test('options de lancement : guillemets gardés, pas encore d\'options, Deadlock absent du fichier, fins de ligne Windows', () => {
  const quoted = CFG(APP('+exec \\"my cfg\\"'));
  expect(g.getLaunchOptions(g.setCondebug(quoted, true))).toBe('+exec "my cfg" -condebug');
  expect(g.getLaunchOptions(g.setCondebug(CFG(APP(undefined)), true))).toBe('-condebug');
  const other = CFG('\t\t\t\t\t"730"\n\t\t\t\t\t{\n\t\t\t\t\t\t"LaunchOptions"\t\t"-novid"\n\t\t\t\t\t}\n');
  const added = g.setCondebug(other, true);
  expect(g.getLaunchOptions(added)).toBe('-condebug');
  expect(added).toContain('"730"'); // l'autre jeu n'est pas touché
  expect(added.match(/-novid/g)).toHaveLength(1);
  const crlf = CFG(APP('')).replace(/\n/g, '\r\n');
  const r = g.setCondebug(crlf, true);
  expect(g.getLaunchOptions(r)).toBe('-condebug');
  expect(r.replace(/\r\n/g, '')).not.toContain('\n');
  expect(g.setCondebug('"autre"\n{\n}\n', true)).toBeNull(); // forme inconnue : on ne touche à rien
});

test('écriture du fichier de Steam : copie de sécurité, puis -condebug', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'deadstats-cfg-')), 'localconfig.vdf');
  fs.writeFileSync(f, CFG(APP('-novid')));
  expect(g.applyCondebug(f, true)).toEqual({ ok: true, changed: true });
  expect(g.getLaunchOptions(fs.readFileSync(f, 'utf8'))).toBe('-novid -condebug');
  expect(fs.readFileSync(f + '.deadlockstats.bak', 'utf8')).toBe(CFG(APP('-novid')));
  expect(g.applyCondebug(f, true)).toEqual({ ok: true, changed: false });
});

test('journal du jeu : trouvé dans la bibliothèque Steam où Deadlock est installé', () => {
  const steam = fs.mkdtempSync(path.join(os.tmpdir(), 'deadstats-steamdir-'));
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'deadstats-lib-'));
  fs.mkdirSync(path.join(steam, 'steamapps'), { recursive: true });
  fs.mkdirSync(path.join(lib, 'steamapps'), { recursive: true });
  fs.writeFileSync(path.join(steam, 'steamapps', 'libraryfolders.vdf'),
    `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${steam.replace(/\\/g, '\\\\')}"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"${lib.replace(/\\/g, '\\\\')}"\n\t}\n}\n`);
  fs.writeFileSync(path.join(lib, 'steamapps', 'appmanifest_1422450.acf'), '"AppState"\n{\n\t"appid"\t\t"1422450"\n\t"installdir"\t\t"Deadlock"\n}\n');
  expect(g.consoleLogPath(steam)).toBe(path.join(lib, 'steamapps', 'common', 'Deadlock', 'game', 'citadel', 'console.log'));
});

test('flux en direct de l\'API : joueurs, équipes et héros ; SteamID à 17 chiffres lus sans arrondi', async () => {
  const ids = ['76561198000000001', '76561199999999999', '76561198123456789', '76561198987654321'];
  const row = (sid, team, hero) => `data: {"m_steamID":${sid},"m_iTeamNum":${team},"m_PlayerDataGlobal__m_nHeroID":${hero}}\n\n`;
  const frame = (heroes) => ids.map((s, k) => row(s, k % 2 ? 3 : 2, heroes[k])).join('') + row(0, 1, 0);
  const text = 'event: status\ndata: {"message":"Broadcast relay not ready yet"}\n\n'
    + frame([0, 0, 0, 0]) + frame([19, 15, 0, 7]) + frame([19, 15, 2, 7]) + 'event: end\ndata: {}\n\n';
  async function* chunks() { for (let i = 0; i < text.length; i += 37) yield Buffer.from(text.slice(i, i + 37)); }
  const r = await g.readLivePlayers(chunks());
  expect(r.players).toEqual(ids.map((s, k) => ({
    account_id: Number(BigInt(s) - 76561197960265728n), team: k % 2, hero_id: [19, 15, 2, 7][k],
  })));
  async function* errorOnly() { yield 'event: error\ndata: {"status":400}\n\n'; }
  expect(await g.readLivePlayers(errorOnly())).toEqual({ error: 'api' });
});
