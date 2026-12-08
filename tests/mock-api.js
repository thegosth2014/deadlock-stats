// API deadlock-api.com simulée pour les tests e2e : réponses fixes, et un délai réglable
// par joueur pour reproduire une réponse lente.
'use strict';

const NOW = Math.floor(Date.UTC(2026, 10, 20) / 1000);
const AV = (n) => `https://avatars.example.test/${n}.png`;

// Joueurs connus de l'API simulée
const PLAYERS = {
  1001: { personaname: 'Alpha', avatar: AV(1) },
  1002: { personaname: 'Bravo', avatar: AV(2) },
  1003: { personaname: '<img src=x onerror="window.__xss=1">Pirate', avatar: AV(3) },
  1004: { personaname: 'SansAvatar', avatar: '' },
  1005: { personaname: 'Prive', avatar: AV(5), noMatches: true },
  1006: { personaname: 'Lent', avatar: AV(6), delay: 2500 },
  1007: { personaname: 'Rapide', avatar: AV(7) },
  // 9999 : inconnu de Steam et de l'API (match-history renvoie 404)
};
for (let i = 0; i < 14; i++) PLAYERS[2000 + i] = { personaname: `Joueur-${String(i).padStart(2, '0')}`, avatar: AV(2000 + i) };
// 3000 : pas de profil Steam, mais des matchs (le nom affiché doit être « Joueur 3000 »)
const STEAMLESS = 3000;

const profile = (id) => {
  const p = PLAYERS[id];
  return p && { account_id: id, personaname: p.personaname, avatar: p.avatar, avatarmedium: p.avatar, avatarfull: p.avatar, countrycode: 'FR' };
};
const matches = (id) => [0, 1, 2].map((k) => ({
  match_id: id * 10 + k, hero_id: 1, start_time: NOW - k * 86400, match_duration_s: 1800,
  player_kills: 5, player_deaths: 3, player_assists: 7, net_worth: 30000,
  player_team: 0, match_result: k % 2, match_mode: 4,
}));

// Items : un complet (sections + stats + HTML piégé), un avec seulement une description, un sans rien
const prop = (label, value, postfix = '', extra = {}) => ({ label, value, postfix, disable_value: '0', ...extra });
const ITEMS = [
  {
    id: 501, name: 'Sacrifice rituel', item_slot_type: 'weapon', item_tier: 3, cost: 3200, shop_image: 'https://img.example.test/501.png',
    properties: {
      AbilityCooldown: prop('Temps de récupération', '270', ' s'),
      AbilityDuration: prop('Durée', '160', 's'),
      AbilityCastRange: prop("Portée d'incantation", '7m', 'm'),
      AbilityCooldownBetweenCharge: prop('Délai entre les charges', '-1.0', 's'),
      BonusHealth: prop('Santé bonus', '0'),
      NonPlayerBonusWeaponPower: prop('Dégâts des armes contre les PNJ', '30', '%'),
      Hidden: { value: '99' }, // pas de libellé : jamais affiché
    },
    tooltip_sections: [
      { section_type: 'innate', section_attributes: [{ properties: ['NonPlayerBonusWeaponPower', 'Hidden'] }] },
      { section_type: 'active', section_attributes: [{
        loc_string: 'Vous drainez un PNJ pour <span class="highlight">170 % d\'âmes bonus</span>.<br><img src="x" onerror="window.__xss=1"><script>window.__xss=2</script><a href="https://evil.test">lien</a>',
        properties: ['AbilityCooldown', 'AbilityDuration', 'AbilityCastRange', 'AbilityCooldownBetweenCharge'],
        important_properties: ['BonusHealth'],
      }] },
    ],
  },
  { id: 502, name: 'Chargeur étendu', item_slot_type: 'weapon', item_tier: 1, cost: 800, description: { desc: 'Augmente la <b>taille du chargeur</b>.' } },
  { id: 503, name: 'Item mystère', item_slot_type: 'spirit', item_tier: 2, cost: 1600 },
];

// Renvoie { status, body, delay } pour un chemin /v1/...
function respond(urlPath) {
  const u = new URL(urlPath, 'http://x');
  const p = u.pathname;
  const ok = (body, delay = 0) => ({ status: 200, body, delay });
  if (p === '/v1/assets/heroes') return ok([{ id: 1, name: 'Abrams', images: {} }]);
  if (p === '/v1/assets/items/by-type/upgrade') return ok(ITEMS);
  if (p.startsWith('/v1/assets/')) return ok([]);
  if (p === '/v1/analytics/item-stats' && !u.searchParams.get('enemy_hero_ids')) {
    return ok(ITEMS.map((it, k) => ({ item_id: it.id, matches: 5000 - k * 100, wins: 2600 - k * 100 })));
  }
  let mm = p.match(/^\/v1\/matches\/(\d+)\/metadata$/);
  if (mm) {
    const pl = (account_id, team, items) => ({ account_id, team, hero_id: 1, net_worth: 30000, kills: 5, deaths: 3, assists: 7, level: 30, last_hits: 200, items: items.map((x) => (Array.isArray(x) ? { item_id: x[0], game_time_s: x[1], sold_time_s: x[2] || 0 } : { item_id: x })) });
    return ok({ match_info: { match_id: Number(mm[1]), winning_team: 0, players: [pl(1001, 0, [[503, 1700], [501, 120], [502, 900, 1600]]), pl(1002, 1, [502])] } });
  }
  if (p === '/v1/players/steam-search') {
    const q = (u.searchParams.get('search_query') || '').toLowerCase();
    return ok(Object.keys(PLAYERS).map(Number).map(profile)
      .filter((x) => x.personaname.toLowerCase().includes(q))
      .map((x) => ({ ...x, matches_played_last_30d: 10 })));
  }
  if (p === '/v1/players/steam') {
    const ids = (u.searchParams.get('account_ids') || '').split(',').map(Number);
    const delay = Math.max(0, ...ids.map((id) => PLAYERS[id]?.delay || 0));
    return ok(ids.map(profile).filter(Boolean), delay);
  }
  let m = p.match(/^\/v1\/players\/(\d+)\/rank$/);
  if (m) return ok({ account_id: Number(m[1]), badge: 0 });
  m = p.match(/^\/v1\/players\/(\d+)\/match-history$/);
  if (m) {
    const id = Number(m[1]);
    if (!PLAYERS[id] && id !== STEAMLESS) return { status: 404, body: { error: 'not found' }, delay: 0 };
    return ok(PLAYERS[id]?.noMatches ? [] : matches(id), PLAYERS[id]?.delay || 0);
  }
  // Partie en cours (Street Brawl, 4 contre 4) pour 1007 ; l'API ne remplit plus duration_s
  if (p === '/v1/matches/active' && u.searchParams.get('account_id') === '1007') {
    const pl = (account_id, team) => ({ account_id, team, hero_id: 1, abandoned: null });
    return ok([{ match_id: 777, start_time: Math.floor(Date.now() / 1000) - 450, duration_s: null, match_mode_parsed: 'Unranked',
      game_mode_parsed: 'KECitadelGameModeStreetBrawl', region_mode_parsed: 'se_asia', net_worth_team_0: 52000, net_worth_team_1: 48000,
      players: [pl(1007, 0), pl(1001, 0), pl(2000, 0), pl(2001, 0), pl(1002, 1), pl(2002, 1), pl(2003, 1), pl(2004, 1)] }]);
  }
  // Partie 888 suivie par le journal du jeu : l'API la « regarde » en direct (flux SSE de lignes SQL).
  // 1001 contre 1002 et 10 autres ; chaque joueur revient à chaque image (on envoie 2 images).
  if (p === '/v1/matches/demo/live/query' && u.searchParams.get('match_id') === '888') {
    const ids = [1001, 2000, 2001, 2002, 2003, 2004, 1002, 2005, 2006, 2007, 2008, 2009];
    const rows = ids.map((id, k) => ({ m_steamID: String(76561197960265728n + BigInt(id)), m_iTeamNum: k < 6 ? 2 : 3, m_PlayerDataGlobal__m_nHeroID: 1 }));
    rows.push({ m_steamID: 0, m_iTeamNum: 1, m_PlayerDataGlobal__m_nHeroID: 0 }); // spectateur : ignoré
    const sse = (ev, d) => `event: ${ev}\ndata: ${typeof d === 'string' ? d : JSON.stringify(d)}\n\n`;
    const frame = rows.map((r) => `data: ${JSON.stringify(r).replace(/"m_steamID":"(\d+)"/, '"m_steamID":$1')}\n\n`).join('');
    return { status: 200, raw: sse('status', { message: 'Broadcast relay not ready yet' }) + frame + frame + sse('end', {}), delay: 0 };
  }
  // Salts du match 888 : inconnus de la base de l'API, trouvés auprès de Steam
  if (p === '/v1/matches/888/salts') {
    if (u.searchParams.get('disable_steam') === 'true') return { status: 404, body: { error: 'not found' }, delay: 0 };
    return ok({ match_id: 888, cluster_id: 123, metadata_salt: 456, replay_salt: 789 });
  }
  return ok([]); // matches/active, analytics, builds… : rien
}

module.exports = { respond, PLAYERS };
