// Tests e2e de l'overlay (appli Electron), avec l'API simulée sur un serveur local
// et des réglages isolés : l'overlay que tu utilises au quotidien n'est pas touché.
'use strict';
const { test, expect, _electron } = require('@playwright/test');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { respond } = require('./mock-api');
const { defineHistoryTests } = require('./history.cases');
const { defineItemTests } = require('./items.cases');
const { defineUpdateTests } = require('./update.cases');

const ROOT = path.join(__dirname, '..');
let server, apiUrl;
let seen = []; // requêtes reçues par l'API simulée (méthode + adresse)
// « Dernière release GitHub » simulée (sur /gh/latest) : 404 par défaut, aucun bandeau de mise à jour
const NO_RELEASE = { status: 404, body: { message: 'Not Found' } };
let ghRelease = NO_RELEASE;
let override = null; // (adresse) → réponse à la place de l'API simulée, pour un test

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    const r = req.url === '/gh/latest' ? { delay: 0, ...ghRelease } : (override?.(req.url) || respond(req.url));
    setTimeout(() => {
      res.writeHead(r.status, { 'Content-Type': 'application/json' });
      res.end(r.raw !== undefined ? r.raw : JSON.stringify(r.body));
    }, r.delay);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  apiUrl = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(() => server?.close());

// Ferme l'appli tout de suite (app.exit), sans attendre la détection du jeu ni l'icône
// près de l'horloge ; tue le processus s'il traîne, pour ne laisser aucune fenêtre ouverte.
async function quit(app) {
  if (!app) return;
  const proc = app.process();
  const exited = new Promise((ok) => (proc.exitCode !== null ? ok() : proc.once('exit', ok)));
  app.evaluate(({ app: a }) => a.exit(0)).catch(() => {});
  await Promise.race([exited, new Promise((ok) => setTimeout(ok, 5000))]);
  if (proc.exitCode === null) proc.kill();
}

let state = {};
async function launch(userData, extraEnv = {}) {
  const app = await _electron.launch({
    args: [ROOT],
    env: {
      ...process.env, DEADSTATS_API_URL: apiUrl, DEADSTATS_USER_DATA: userData,
      DEADSTATS_UPDATE_URL: apiUrl + '/gh/latest', DEADSTATS_NO_EXTERNAL: '1', ...extraEnv,
    },
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  // Présent, pas forcément visible : l'appli peut déjà avoir ouvert un autre onglet (Live quand une partie est en cours)
  await page.locator('#searchInput').waitFor({ state: 'attached' });
  return { app, page };
}

test.beforeEach(async () => {
  ghRelease = NO_RELEASE;
  override = null;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'deadstats-e2e-'));
  // Pas de compte Steam détecté ni de détection du jeu : l'appli ne dépend que de l'API simulée
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({
    uiLanguage: 'fr', autoAccount: false, autoShowOnGame: false, autoRecap: false, startHidden: false, screenRead: false,
  }));
  state = { userData, ...(await launch(userData)) };
  state.restart = async (extraEnv) => {
    await quit(state.app);
    state.app = null; // déjà fermée : afterEach ne doit pas la refermer si le relancement échoue
    Object.assign(state, await launch(userData, extraEnv));
  };
});
test.afterEach(async () => {
  await quit(state.app);
  // Dossier temporaire : parfois encore verrouillé par Windows juste après la fermeture, on n'insiste pas
  try { fs.rmSync(state.userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* sera nettoyé par Windows */ }
});

test.describe('Overlay — historique de recherche', () => {
  defineHistoryTests(() => state);
});

test.describe('Overlay — fiche des items', () => {
  defineItemTests(() => state);
});

test.describe('Overlay — mise à jour', () => {
  defineUpdateTests(() => state, (r) => { ghRelease = r; });
});

test.describe('Overlay — version Microsoft Store', () => {
  test('le Store gère les mises à jour : ni bandeau ni bouton, même si GitHub a une version plus récente', async () => {
    const next = require('../package.json').version.split('.').map((n, i) => Number(n) + (i === 2 ? 1 : 0)).join('.');
    ghRelease = { status: 200, body: { tag_name: 'v' + next, draft: false, prerelease: false,
      html_url: 'https://github.com/thegosth2014/deadlock-stats/releases/tag/v' + next, assets: [] } };
    await state.restart({ DEADSTATS_STORE: '1' });
    const { page } = state;
    expect(await page.evaluate(() => window.dl.checkUpdate())).toEqual({ store: true });
    await page.locator('[data-tab="settings"]').click();
    await expect(page.locator('#updateBtn')).toHaveCount(0);
    await expect(page.locator('#updateBar')).toBeHidden();
    expect(await page.evaluate(() => window.dl.openUpdate('https://github.com/thegosth2014/deadlock-stats/releases/latest'))).toBe(false);
  });

  test('sur le Store, l\'appli s\'appelle « Lockstats » (Microsoft refuse « Deadlock » dans le nom)', async () => {
    await state.restart({ DEADSTATS_STORE: '1' });
    const { page } = state;
    await expect(page.locator('.titlebar .logo')).toHaveText('LOCKSTATS');
    await expect(page).toHaveTitle('Lockstats');
  });

  test('hors Store, le nom reste « Deadlock Stats »', async () => {
    await expect(state.page.locator('.titlebar .logo')).toHaveText('DEADLOCKSTATS');
  });
});

test.describe('Overlay — onglet Live', () => {
  test('partie en cours : mode Street Brawl, région en clair, temps de jeu calculé (l\'API ne donne plus la durée)', async () => {
    const { page } = state;
    await page.locator('[data-tab="live"]').click();
    await page.locator('#liveInput').fill('1007');
    await page.locator('#liveInput').press('Enter');
    const head = page.locator('#liveView > .muted.small').first();
    await expect(head).toContainText('Street Brawl · Non classé');
    await expect(head).toContainText('Asie du Sud-Est');
    await expect(head).toContainText(/7:[3-5]\d de jeu/);
    await expect(head).not.toContainText('se_asia');
    await expect(page.locator('#liveView .pl')).toHaveCount(8);
  });
});

test.describe('Overlay — support', () => {
  test('« Contacter le support » ouvre un e-mail prérempli vers l\'adresse du support, et rien d\'autre', async () => {
    const { app, page } = state;
    await page.locator('[data-tab="settings"]').click();
    await expect(page.locator('#supportAddr')).toHaveText('deadlockstatssupport@gmail.com');
    await page.locator('#supportBtn').click();
    await expect.poll(() => app.evaluate(() => global.__openedUrl || '')).toContain('mailto:deadlockstatssupport@gmail.com?');
    const url = decodeURIComponent(await app.evaluate(() => global.__openedUrl));
    expect(url).toContain('Deadlock Stats ' + require('../package.json').version);
    expect(url).toContain('Plateforme : Windows');
    expect(await page.evaluate(() => window.dl.openSupport('mailto:autre@example.com?subject=x'))).toBe(false);
    expect(await page.evaluate(() => window.dl.openSupport('https://example.com/'))).toBe(false);
  });
});

// Faux dossier Steam : compte 1001 (le dernier connecté), options de lancement de Deadlock « -novid »
const STEAM64 = (id) => String(76561197960265728n + BigInt(id));
function fakeSteam(launch = '-novid') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deadstats-steam-'));
  fs.mkdirSync(path.join(dir, 'config'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'config', 'loginusers.vdf'),
    `"users"\n{\n\t"${STEAM64(1001)}"\n\t{\n\t\t"AccountName"\t\t"test"\n\t\t"MostRecent"\t\t"1"\n\t}\n}\n`);
  const cfg = path.join(dir, 'userdata', '1001', 'config');
  fs.mkdirSync(cfg, { recursive: true });
  fs.writeFileSync(path.join(cfg, 'localconfig.vdf'), [
    '"UserLocalConfigStore"', '{', '\t"Software"', '\t{', '\t\t"Valve"', '\t\t{', '\t\t\t"Steam"', '\t\t\t{',
    '\t\t\t\t"apps"', '\t\t\t\t{', '\t\t\t\t\t"1422450"', '\t\t\t\t\t{', `\t\t\t\t\t\t"LaunchOptions"\t\t"${launch}"`, '\t\t\t\t\t}',
    '\t\t\t\t}', '\t\t\t}', '\t\t}', '\t}', '}', ''].join('\n'));
  const logDir = path.join(dir, 'steamapps', 'common', 'Deadlock', 'game', 'citadel');
  fs.mkdirSync(logDir, { recursive: true });
  return { dir, config: path.join(cfg, 'localconfig.vdf'), log: path.join(logDir, 'console.log') };
}
const launchOptions = (file) => /"LaunchOptions"\s+"([^"]*)"/.exec(fs.readFileSync(file, 'utf8'))[1];
const writeSettings = (patch) => {
  const f = path.join(state.userData, 'settings.json');
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), ...patch }));
};

test.describe('Overlay — suivi des parties par le journal du jeu (-condebug)', () => {
  test('activer le suivi, Steam fermé : -condebug ajouté aux options de Deadlock, message d\'information ; désactiver le retire', async () => {
    const steam = fakeSteam('-novid');
    await state.restart({ DEADSTATS_STEAM_DIR: steam.dir, DEADSTATS_STEAM_RUNNING: '0' });
    const { page } = state;
    await page.locator('[data-tab="settings"]').click();
    await expect(page.locator('#trackingStatus')).toContainText('n\'est pas dans les options de lancement');
    await page.locator('#setLogTracking').check();
    const info = page.locator('#infoPop');
    await expect(info).toContainText('C\'est fait : -condebug a été ajouté');
    await expect(info).toContainText('Rien n\'est lu dans la mémoire du jeu');
    expect(launchOptions(steam.config)).toBe('-novid -condebug');
    expect(fs.existsSync(steam.config + '.deadlockstats.bak')).toBe(true); // copie de sécurité
    await expect(page.locator('#trackingStatus')).toContainText('-condebug est dans les options de lancement');
    await info.locator('.info-ok').click();
    await expect(info).toHaveCount(0);
    // Décoché : on retire ce qu'on a ajouté, le reste des options ne bouge pas
    await page.locator('#setLogTracking').uncheck();
    await expect.poll(() => launchOptions(steam.config)).toBe('-novid');
  });

  test('Steam ouvert : rien n\'est modifié tout de suite, le message explique de fermer Steam', async () => {
    const steam = fakeSteam('');
    await state.restart({ DEADSTATS_STEAM_DIR: steam.dir, DEADSTATS_STEAM_RUNNING: '1' });
    const { page } = state;
    await page.locator('[data-tab="settings"]').click();
    await page.locator('#setLogTracking').check();
    await expect(page.locator('#infoPop')).toContainText('Ferme complètement Steam');
    expect(launchOptions(steam.config)).toBe('');
    await expect(page.locator('#trackingStatus')).toContainText('sera ajouté dès que Steam sera fermé');
  });

  test('partie lue dans le journal : les 12 joueurs dans Live, puis le match est envoyé à l\'API et son récap s\'ouvre', async () => {
    const steam = fakeSteam('-condebug');
    fs.writeFileSync(steam.log, [
      '12/08 18:41:14 Loading map "dl_hideout"',
      '12/08 18:43:36 Lobby 174254176923117753 for Match 888 created',
      '12/08 18:43:42 OnGameStateChanged: WaitingForPlayersToJoin (2)',
      '12/08 18:44:36 OnGameStateChanged: MatchIntro (4)',
      '12/08 18:45:12 OnGameStateChanged: GameInProgress (7)', ''].join('\r\n'));
    writeSettings({ logTracking: true, myAccountId: 1001, autoRecap: true, autoShowOnGame: true });
    seen = [];
    await state.restart({ DEADSTATS_STEAM_DIR: steam.dir, DEADSTATS_STEAM_RUNNING: '0', DEADSTATS_GAME_RUNNING: '1', DEADSTATS_SALTS_DELAY: '0' });
    const { page } = state;
    const view = page.locator('#liveView');
    await expect(view).toContainText('Match 888', { timeout: 15000 });
    await expect(view).toContainText('partie en cours');
    await expect(view.locator('.pl')).toHaveCount(12);
    await expect(page.locator('#matchAdvice')).toContainText('Trouvée via le journal du jeu · match 888');
    expect(seen.some((r) => r.startsWith('GET /v1/matches/demo/live/query?match_id=888'))).toBe(true);
    // Fin de partie : salts demandés à l'API (Steam), renvoyés à l'API, puis récap du match
    fs.appendFileSync(steam.log, '12/08 19:14:44 OnGameStateChanged: PostGame (8)\r\n12/08 19:14:45 Lobby 174254176923117753 for Match 888 destroyed\r\n');
    await expect(page.locator('#playerView')).toContainText('Match 888', { timeout: 15000 });
    expect(seen).toContain('GET /v1/matches/888/salts?disable_steam=true');
    expect(seen).toContain('GET /v1/matches/888/salts');
    expect(seen).toContain('POST /v1/matches/salts');
    const saved = JSON.parse(fs.readFileSync(path.join(state.userData, 'settings.json'), 'utf8'));
    expect(saved.pendingSalts).toEqual([]);
    expect(saved.myMatches[0]).toMatchObject({ id: 888, ingested: true });
  });
});

test.describe('Overlay — mise à jour automatique des stats', () => {
  // Le minuteur passe toutes les 30 s ; ici on fait « vieillir » l'affichage et on appelle le même contrôle
  const tick = (page) => page.evaluate(async () => { await dl.clearCache(); Object.keys(refreshedAt).forEach((k) => (refreshedAt[k] = 0)); autoRefresh(); });

  test('profil ouvert : une nouvelle partie apparaît toute seule, filtres et page gardés', async () => {
    const { page } = state;
    await page.locator('#searchInput').fill('1001');
    await page.locator('#searchForm button[type="submit"], #searchForm button').first().click();
    const view = page.locator('#playerView');
    await expect(view.locator('.name')).toContainText('Alpha');
    const count = Number(await view.locator('.stats-grid .stat .v').first().textContent());
    await view.locator('#fResult').selectOption('w');
    const rows = await view.locator('#matchList [data-match]').count();

    // Rien de neuf : l'écran n'est pas redessiné (le filtre ne bouge pas, pas de « Chargement… »)
    seen = [];
    await tick(page);
    await expect.poll(() => seen.some((r) => r.startsWith('GET /v1/players/1001/match-history'))).toBe(true);
    await expect(view.locator('#fResult')).toHaveValue('w');

    // Une partie gagnée de plus
    override = (url) => {
      if (!url.startsWith('/v1/players/1001/match-history')) return null;
      const r = respond(url);
      const last = [...r.body].sort((a, b) => b.start_time - a.start_time)[0];
      return { ...r, body: [{ ...last, match_id: 990001, start_time: Math.floor(Date.now() / 1000) - 60, player_team: 0, match_result: 0, player_match_outcome: 1 }, ...r.body] };
    };
    await tick(page);
    await expect(view.locator('.stats-grid .stat .v').first()).toHaveText(String(count + 1));
    await expect(view.locator('#fResult')).toHaveValue('w');
    await expect(view.locator('#matchList [data-match]').first()).toHaveAttribute('data-match', '990001');
    await expect(view.locator('#matchList [data-match]')).toHaveCount(rows + 1); // gagnée : visible avec le filtre « Victoires »
  });

  test('fenêtre cachée : rien n\'est rechargé ; détail d\'un match : rien non plus', async () => {
    const { page } = state;
    await page.locator('#searchInput').fill('1001');
    await page.locator('#searchForm button').first().click();
    await expect(page.locator('#playerView .name')).toContainText('Alpha');
    await page.evaluate(() => { overlayHidden = true; });
    seen = [];
    await tick(page);
    await page.waitForTimeout(800);
    expect(seen.filter((r) => r.includes('match-history'))).toEqual([]);
    await page.evaluate(() => { overlayHidden = false; });
    await page.locator('#matchList [data-match]').first().click();
    await expect(page.locator('#playerView')).toContainText('Match');
    seen = [];
    await tick(page);
    await page.waitForTimeout(800);
    expect(seen.filter((r) => r.includes('match-history'))).toEqual([]);
  });

  test('tier list : rechargée en arrière-plan sans repasser par « Chargement… »', async () => {
    const { page } = state;
    let wins = 55;
    override = (url) => (url.startsWith('/v1/analytics/hero-stats')
      ? { status: 200, delay: 0, body: [{ hero_id: 1, matches: 100, wins, total_kills: 500, total_deaths: 400, total_assists: 600 }] } : null);
    await page.locator('[data-tab="heroes"]').click(); // tier list chargée au lancement (avant ces chiffres)
    await tick(page);
    await expect(page.locator('#heroesView .line.clickable .num').first()).toHaveText(/55/);
    wins = 61;
    await page.evaluate(() => { window.__flash = false; new MutationObserver(() => { if (/Chargement/.test(document.querySelector('#heroesView').textContent)) window.__flash = true; }).observe(document.querySelector('#heroesView'), { childList: true, subtree: true }); });
    await tick(page);
    await expect(page.locator('#heroesView .line.clickable .num').first()).toHaveText(/61/);
    expect(await page.evaluate(() => window.__flash)).toBe(false);
  });
});

test.describe('Overlay — notice des nouveautés', () => {
  test('après une mise à jour : les nouveautés de la version s\'affichent une seule fois', async () => {
    const version = require('../package.json').version;
    writeSettings({ lastSeenVersion: '0.3.1' });
    await state.restart();
    const info = state.page.locator('#infoPop');
    await expect(info).toContainText(`Nouveautés de la version ${version}`);
    await expect(info).toContainText('Détail d\'un match');
    await info.locator('.ipop-close').click();
    await expect(info).toHaveCount(0);
    await state.restart();
    await state.page.waitForTimeout(1500);
    await expect(state.page.locator('#infoPop')).toHaveCount(0);
  });

  test('première installation : pas de notice, la version est retenue', async () => {
    await state.page.waitForTimeout(1500);
    await expect(state.page.locator('#infoPop')).toHaveCount(0);
    const saved = JSON.parse(fs.readFileSync(path.join(state.userData, 'settings.json'), 'utf8'));
    expect(saved.lastSeenVersion).toBe(require('../package.json').version);
  });
});

test.describe('Overlay — fermeture', () => {
  // Bug corrigé : fenêtre fermée pendant une animation → « Object has been destroyed » en boucle
  test('fenêtre détruite pendant le fondu : aucune erreur, ni de l\'animation ni de la détection du jeu', async () => {
    await state.app.evaluate(({ app }) => {
      global.__errors = [];
      process.on('uncaughtException', (e) => global.__errors.push(String(e && e.message)));
      app.on('before-quit', (e) => e.preventDefault()); // garde le processus en vie pour observer
    });
    await state.page.evaluate(() => window.dl.toggle()); // lance l'animation de masquage
    await state.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy()));
    await new Promise((ok) => setTimeout(ok, 6500)); // > 1 tour de détection du jeu (5 s)
    const errors = await state.app.evaluate(() => global.__errors);
    test.expect(errors).toEqual([]);
  });
});
