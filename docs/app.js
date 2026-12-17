'use strict';

const STEAM64_BASE = 76561197960265728n;
const $ = (s) => document.querySelector(s);
let S = {}; // paramètres courants

// ---------- Utilitaires ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (x) => (x * 100).toFixed(1) + '%';
const kda = (k, d, a) => ((k + a) / Math.max(1, d)).toFixed(2);
const dur = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const souls = (n) => (n / 1000).toFixed(1) + 'k';
const ago = (unix) => {
  const m = Math.floor((Date.now() / 1000 - unix) / 60);
  if (m < 60) return t('il y a {n} min', { n: m });
  if (m < 1440) return t('il y a {n} h', { n: Math.floor(m / 60) });
  return t('il y a {n} j', { n: Math.floor(m / 1440) });
};
const sinceDays = (d) => Math.floor((Date.now() / 1000 - d * 86400) / 3600) * 3600;
const loading = (el, txt = t('Chargement…')) => (el.innerHTML = `<div class="msg">${txt}</div>`);
const fail = (el, e) => (el.innerHTML = `<div class="msg err">${esc(errText(e))}</div>`);
const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);

function parseAccountId(q) {
  q = String(q || '').trim();
  const url = q.match(/steamcommunity\.com\/profiles\/(\d{17})/);
  if (url) q = url[1];
  if (/^\d{17}$/.test(q)) return Number(BigInt(q) - STEAM64_BASE);
  if (/^\d{1,10}$/.test(q)) return Number(q);
  const id3 = q.match(/^\[?U:1:(\d+)\]?$/);
  if (id3) return Number(id3[1]);
  return null;
}

// ---------- Assets ----------
const assets = { heroes: new Map(), items: new Map(), ranks: new Map() };

async function loadAssets() {
  const lang = `language=${encodeURIComponent(S.assetLanguage || assetLangFor(LANG))}`;
  const [heroes, items, ranks] = await Promise.all([
    dl.get(`/v1/assets/heroes?only_active=true&${lang}`),
    dl.get(`/v1/assets/items/by-type/upgrade?${lang}`),
    dl.get(`/v1/assets/ranks?${lang}`),
  ]);
  assets.heroes.clear(); assets.items.clear(); assets.ranks.clear();
  heroes.filter((h) => h.player_selectable !== false && !h.disabled)
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach((h) => assets.heroes.set(h.id, h));
  items.forEach((i) => assets.items.set(i.id, i));
  ranks.forEach((r) => assets.ranks.set(r.tier, r));
}

const hero = (id) => assets.heroes.get(id) || { name: t('Héros #{id}', { id }), images: {} };
const heroIcon = (id) => {
  const im = hero(id).images || {};
  return im.icon_image_small_webp || im.icon_image_small || im.icon_hero_card || '';
};
function rankInfo(badge) {
  if (!badge) return { name: t('Non classé'), img: '' };
  const tier = Math.floor(badge / 10), sub = badge % 10;
  const r = assets.ranks.get(tier);
  if (!r) return { name: `Badge ${badge}`, img: '' };
  const im = r.images || {};
  return {
    name: `${r.name} ${sub || ''}`.trim(),
    img: im[`small_subrank${sub}_webp`] || im[`small_subrank${sub}`] || im.small_webp || im.small || '',
  };
}
function itemTile(id, extraTitle = '') {
  const it = assets.items.get(id);
  if (!it) return '';
  const img = it.shop_image_small || it.shop_image_webp || it.shop_image || it.image_webp || it.image || '';
  const title = `${it.name}${it.cost ? ` (${t('{n} âmes', { n: it.cost })})` : ''}${extraTitle} — ${t('clique pour la description')}`;
  return `<div class="item ${esc(it.item_slot_type)}" data-item="${Number(id)}" role="button" tabindex="0" title="${esc(title)}"><img src="${esc(img)}" alt="${esc(it.name)}"></div>`;
}

// ---------- Fiche d'un item (clic sur son icône, où qu'elle soit) ----------
const ITEM_SLOTS = { weapon: 'Arme', vitality: 'Vitalité', spirit: 'Esprit' };
const ITEM_SECTIONS = { innate: 'Bonus', passive: 'Passif', active: 'Actif' };

// Le texte de l'API contient du HTML : on n'en garde que le texte et les passages mis en valeur,
// pour qu'aucune balise (image, script, lien…) venue de l'extérieur ne soit insérée telle quelle.
function safeItemText(html) {
  const doc = new DOMParser().parseFromString(`<div>${String(html ?? '')}</div>`, 'text/html'); // document inerte
  const walk = (node) => [...node.childNodes].map((c) => {
    if (c.nodeType === Node.TEXT_NODE) return esc(c.textContent);
    if (c.nodeType !== Node.ELEMENT_NODE) return '';
    if (c.nodeName === 'BR') return '<br>';
    const strong = c.classList.contains('highlight') || /^(B|STRONG)$/.test(c.nodeName);
    return strong ? `<b class="hl">${walk(c)}</b>` : walk(c);
  }).join('');
  return doc.body.firstChild ? walk(doc.body.firstChild) : '';
}

// Une statistique de l'item (« Temps de récupération 270 s »), ou null si elle ne s'applique pas
function itemStat(it, key) {
  const p = it.properties?.[key];
  if (!p || !p.label) return null;
  const v = String(p.value ?? '').trim();
  const n = parseFloat(v);
  if (!v || v === String(p.disable_value ?? '') || n === 0 || n === -1) return null;
  const post = String(p.postfix ?? '').trim();
  const value = post && !v.endsWith(post) ? `${v} ${post}` : v;
  return `<div class="istat"><span>${esc(p.label)}</span><b>${esc(value)}</b></div>`;
}

function itemSheet(it) {
  const head = [ITEM_SLOTS[it.item_slot_type] && t(ITEM_SLOTS[it.item_slot_type]), it.item_tier ? t('Tier {n}', { n: it.item_tier }) : '',
    it.cost ? t('{n} âmes', { n: Number(it.cost).toLocaleString(LOCALE()) }) : ''].filter(Boolean).join(' · ');
  const sections = (Array.isArray(it.tooltip_sections) ? it.tooltip_sections : []).map((s) => {
    const body = (s.section_attributes || []).map((a) => {
      const keys = [...new Set([...(a.important_properties || []), ...(a.properties || []), ...(a.elevated_properties || [])])];
      const stats = keys.map((k) => itemStat(it, k)).filter(Boolean).join('');
      const text = a.loc_string ? `<p class="idesc">${safeItemText(a.loc_string)}</p>` : '';
      return text + (stats ? `<div class="istats">${stats}</div>` : '');
    }).join('');
    return body ? `<div class="isec"><div class="isec-name ${esc(s.section_type)}">${esc(ITEM_SECTIONS[s.section_type] ? t(ITEM_SECTIONS[s.section_type]) : s.section_type || '')}</div>${body}</div>` : '';
  }).join('');
  // Pas de sections détaillées : on se rabat sur la description simple
  const fallback = it.description?.desc ? `<p class="idesc">${safeItemText(it.description.desc)}</p>` : '';
  const img = it.shop_image_small || it.shop_image_webp || it.shop_image || it.image_webp || it.image || '';
  return `<div class="ipop-card" role="dialog" aria-modal="true" aria-label="${esc(it.name)}" tabindex="-1">
      <button class="ipop-close" type="button" aria-label="${esc(t('Fermer'))}">×</button>
      <div class="ipop-head">
        <div class="item ${esc(it.item_slot_type)}"><img src="${esc(img)}" alt=""></div>
        <div><div class="ipop-name">${esc(it.name)}</div><div class="muted small">${esc(head)}</div></div>
      </div>
      ${sections || fallback || `<p class="muted">${t('Pas de description pour cet item.')}</p>`}
    </div>`;
}

let itemOpener = null; // l'icône cliquée, pour lui rendre le focus à la fermeture
function closeItem() {
  const pop = $('#itemPop');
  if (!pop) return;
  pop.remove();
  itemOpener?.focus?.();
  itemOpener = null;
}
function openItem(id, opener) {
  const it = assets.items.get(id);
  if (!it) return;
  closeItem();
  itemOpener = opener || null;
  const pop = document.createElement('div');
  pop.id = 'itemPop';
  pop.className = 'ipop';
  pop.innerHTML = itemSheet(it);
  pop.addEventListener('click', (e) => { if (e.target === pop || e.target.closest('.ipop-close')) closeItem(); });
  ($('.shell') || document.body).appendChild(pop);
  pop.querySelector('.ipop-card').focus();
}
// Écoute en phase de capture : le clic sur un item ne déclenche pas aussi la ligne qui le contient
// (joueur, match…), et ça marche pour les items affichés plus tard sans rien rebrancher.
document.addEventListener('click', (e) => {
  const tile = e.target.closest?.('.item[data-item]');
  if (!tile || tile.closest('#itemPop')) return;
  e.preventDefault();
  e.stopPropagation();
  openItem(Number(tile.dataset.item), tile);
}, true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#itemPop')) { e.preventDefault(); closeItem(); return; }
  const tile = e.target.closest?.('.item[data-item]');
  if (tile && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openItem(Number(tile.dataset.item), tile); }
});

// Noms Steam + rangs d'une liste de joueurs, en 2 requêtes groupées
async function playersInfo(ids) {
  const list = [...new Set(ids)].filter(Boolean).join(',');
  const names = new Map(), ranks = new Map();
  if (!list) return { names, ranks };
  const [profiles, rankList] = await Promise.all([
    dl.get(`/v1/players/steam?account_ids=${list}`).catch(() => []),
    dl.get(`/v1/players/rank?account_ids=${list}`).catch(() => []),
  ]);
  profiles.forEach((p) => names.set(p.account_id, p));
  rankList.forEach((r) => ranks.set(r.account_id, r.badge));
  return { names, ranks };
}

// ---------- Mise à jour automatique des stats affichées ----------
// Tant que la fenêtre est visible, l'onglet ouvert se remet à jour tout seul :
// profil (nouvelle partie, rang) toutes les 2 min, tier list et builds toutes les 15 min.
// L'onglet Live a son propre rythme (réglage « Rafraîchissement du Live »).
const AUTO_REFRESH = { player: 120e3, heroes: 15 * 60e3, builds: 15 * 60e3 };
const refreshedAt = {}; // onglet → heure du dernier chargement
let playerShown = null; // profil affiché dans l'onglet Joueur : { id, sig, ui }
let overlayHidden = false;
function autoRefresh() {
  if (document.hidden || overlayHidden) return;
  const tab = document.querySelector('.tabs button.active')?.dataset.tab;
  if (!AUTO_REFRESH[tab] || Date.now() - (refreshedAt[tab] || 0) < AUTO_REFRESH[tab]) return;
  if (tab === 'player') {
    if (playerShown) renderPlayer(playerShown.id, { silent: true });
  } else if (tab === 'heroes') {
    if ($('#heroesView').innerHTML) loadHeroStats(true);
  } else if (tab === 'builds') {
    if ($('#buildsView').innerHTML && Number($('#heroSelect').value)) loadBuilds(true);
  }
}
setInterval(autoRefresh, 30e3);
document.addEventListener('visibilitychange', autoRefresh);

// ---------- Onglets & fenêtre ----------
const tabHandlers = {};
function openTab(name) {
  document.querySelectorAll('.tabs button, .tab').forEach((x) => x.classList.remove('active'));
  document.querySelector(`.tabs button[data-tab="${name}"]`).classList.add('active');
  $(`#tab-${name}`).classList.add('active');
  tabHandlers[name]?.();
}
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => openTab(b.dataset.tab)));
$('#hideBtn').addEventListener('click', () => dl.toggle());
dl.onAnim((a) => {
  const sh = $('.shell');
  sh.classList.remove('anim-in', 'anim-out');
  void sh.offsetWidth; // relance l'animation
  sh.classList.add(a === 'in' ? 'anim-in' : 'anim-out');
});
dl.onState(({ hidden, mode }) => {
  const wasHidden = overlayHidden;
  overlayHidden = !!hidden;
  if (wasHidden && !hidden) autoRefresh(); // de retour à l'écran : stats remises à jour si elles ont vieilli
  // En mode réduit, le bouton — sert à redéplier l'overlay
  $('#hideBtn').textContent = hidden && mode === 'mini' ? '▢' : '—';
  $('#hideBtn').title = hidden && mode === 'mini' ? t('Déplier') : t('Cacher');
});
$('#quitBtn').addEventListener('click', () => dl.quit());
$('#opacity').addEventListener('input', (e) => saveSetting({ opacity: Number(e.target.value) }));

// Lien cliquable vers un profil joueur
function bindPlayerLinks(root) {
  root.querySelectorAll('[data-player]').forEach((el) =>
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      openTab('player');
      showPlayer(Number(el.dataset.player));
    }));
}

// =====================================================================
// 1) PROFIL JOUEUR + DÉTAIL DE MATCH
// =====================================================================
const navStack = []; // pile de navigation de l'onglet Joueur
function navigate(fn) { navStack.push(fn); fn(); }
function backButton() {
  return navStack.length > 1 ? `<button class="back" id="backBtn">${t('← Retour')}</button>` : '';
}
function bindBack(view) {
  view.querySelector('#backBtn')?.addEventListener('click', () => { navStack.pop(); navStack[navStack.length - 1](); });
}

$('#searchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('#searchInput').value;
  if (!q.trim()) return;
  const results = $('#searchResults');
  $('#playerView').innerHTML = '';
  playerShown = null;

  const id = parseAccountId(q);
  if (id !== null) { results.innerHTML = ''; return showPlayer(id, true); }

  loading(results, t('Recherche…'));
  try {
    const list = await dl.get(`/v1/players/steam-search?search_query=${encodeURIComponent(q.trim())}&limit=10`);
    if (!list.length) return (results.innerHTML = `<div class="msg">${t('Aucun joueur trouvé (il faut avoir joué récemment).')}</div>`);
    results.innerHTML = `<div class="card">${list.map((p) => `
      <div class="result" data-id="${p.account_id}">
        <img src="${esc(p.avatarmedium || p.avatar)}" alt="">
        <div class="grow"><div>${esc(p.personaname)}</div>
        <div class="muted small">${t('{n} matchs / 30 j', { n: p.matches_played_last_30d })}${p.countrycode ? ' · ' + esc(p.countrycode) : ''}</div></div>
      </div>`).join('')}</div>`;
    results.querySelectorAll('.result').forEach((r) =>
      r.addEventListener('click', () => { results.innerHTML = ''; showPlayer(Number(r.dataset.id), true); }));
  } catch (err) { fail(results, err); }
});

// ---------- Historique de recherche (gardé sur ce PC / dans ce navigateur) ----------
const RECENT_KEY = 'deadlockstats:recentPlayers';
const RECENT_MAX = 12;
// Relit l'historique en écartant tout ce qui n'est pas une entrée valide
// (valeur corrompue, ancienne version, modification à la main) : il ne doit jamais casser la recherche.
function loadRecent() {
  let raw;
  try { raw = JSON.parse(localStorage.getItem(RECENT_KEY)); } catch { return []; }
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  return raw.filter((x) => x && Number.isSafeInteger(x.id) && x.id > 0 && !seen.has(x.id) && seen.add(x.id))
    .map((x) => ({
      id: x.id,
      name: typeof x.name === 'string' && x.name.trim() ? x.name : t('Joueur {id}', { id: x.id }),
      avatar: typeof x.avatar === 'string' && /^https:\/\//.test(x.avatar) ? x.avatar : '',
      t: Number(x.t) || 0,
    }))
    .slice(0, RECENT_MAX);
}
function saveRecent(list) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX))); } catch { /* stockage indisponible */ }
}
// Ajoute un profil consulté en tête de l'historique (sauf le tien)
function rememberPlayer(id, p) {
  if (!id || id === myId()) return;
  const list = loadRecent().filter((x) => x.id !== id);
  list.unshift({ id, name: p.personaname || t('Joueur {id}', { id }), avatar: p.avatarmedium || p.avatar || '', t: Date.now() });
  saveRecent(list);
}
function drawRecent() {
  const box = $('#recentSearches');
  const list = loadRecent().filter((x) => x.id !== myId()); // ton compte a pu être défini après coup
  if (!list.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="card recent">
    <div class="recent-head"><h3>${t('Recherches récentes')}</h3><button class="link-btn" id="recentClear" type="button">${t('Tout effacer')}</button></div>
    <div class="recent-list">${list.map((x) => `
      <div class="recent-item" data-id="${x.id}" role="button" tabindex="0" title="${esc(t('Ouvrir le profil de {name}', { name: x.name }))}">
        ${x.avatar ? `<img src="${esc(x.avatar)}" alt="">` : '<span class="recent-noimg"></span>'}
        <span class="recent-name">${esc(x.name)}</span>
        <button class="recent-del" type="button" data-del="${x.id}" title="${esc(t('Retirer de l\'historique'))}" aria-label="${esc(t('Retirer {name}', { name: x.name }))}">×</button>
      </div>`).join('')}</div>
  </div>`;
  box.querySelector('#recentClear').addEventListener('click', () => { saveRecent([]); drawRecent(); });
  box.querySelectorAll('.recent-item').forEach((el) => {
    const open = () => { $('#searchResults').innerHTML = ''; box.innerHTML = ''; showPlayer(Number(el.dataset.id), true); };
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
  });
  box.querySelectorAll('.recent-del').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    saveRecent(loadRecent().filter((x) => x.id !== Number(b.dataset.del)));
    drawRecent();
    $('#searchInput').focus(); // garde la liste ouverte
  }));
}
// L'historique s'affiche quand on clique dans la barre de recherche, et disparaît quand on en sort
$('#searchInput').addEventListener('focus', drawRecent);
$('#searchInput').addEventListener('click', (e) => { if (!e.target.value.trim()) drawRecent(); });
$('#searchInput').addEventListener('input', (e) => { if (e.target.value.trim()) $('#recentSearches').innerHTML = ''; else drawRecent(); });
$('#tab-player').addEventListener('focusout', () => setTimeout(() => {
  if (!$('#tab-player').contains(document.activeElement) && $('#playerView').innerHTML) $('#recentSearches').innerHTML = '';
}, 150));
$('#searchForm').addEventListener('submit', () => { $('#recentSearches').innerHTML = ''; });

const isWin =(m) => (m.player_match_outcome ? m.player_match_outcome === 1 : m.match_result === m.player_team);

function showPlayer(id, fresh = false) {
  if (fresh) navStack.length = 0;
  navigate(() => renderPlayer(id));
}

// Numéro du dernier affichage demandé dans l'onglet Joueur : une réponse lente
// d'un profil ou d'un match qu'on a déjà quitté ne doit pas écraser l'écran actuel.
let viewSeq = 0;

// silent : mise à jour automatique en arrière-plan. Rien ne clignote, l'écran n'est redessiné
// que si l'historique ou le rang a changé, et les filtres, la page et le défilement sont gardés.
async function renderPlayer(id, { silent = false } = {}) {
  const view = $('#playerView');
  const seq = ++viewSeq;
  if (!silent) loading(view);
  refreshedAt.player = Date.now();
  try {
    const [profiles, rank, hist] = await Promise.all([
      dl.get(`/v1/players/steam?account_ids=${id}`).catch(() => []),
      dl.get(`/v1/players/${id}/rank`).catch(() => null),
      dl.get(`/v1/players/${id}/match-history`),
    ]);
    if (seq !== viewSeq) return; // un autre profil a été demandé entre-temps
    const p = profiles[0] || { personaname: t('Joueur {id}', { id }), avatarfull: '' };
    rememberPlayer(id, p);
    const matches = [...hist].sort((a, b) => b.start_time - a.start_time);
    const sig = `${matches.length}:${matches[0]?.match_id}:${rank?.badge}:${p.personaname}`;
    if (silent && playerShown?.id === id && playerShown.sig === sig) return;
    const keep = silent && playerShown?.id === id ? {
      fHero: view.querySelector('#fHero')?.value, fResult: view.querySelector('#fResult')?.value,
      fMode: view.querySelector('#fMode')?.value, ...playerShown.ui, scroll: $('main').scrollTop,
    } : null;
    playerShown = { id, sig, ui: { shown: 30, showAllHeroes: false } };
    if (!matches.length) {
      view.innerHTML = backButton() + `<div class="msg">${t('Aucun match trouvé pour ce joueur (profil privé ?).')}</div>`;
      return bindBack(view);
    }

    const r = rankInfo(rank?.badge);
    const isMe = myId() === id;

    // --- Stats de carrière (toute la vie du compte) ---
    const agg = (list) => {
      const n = list.length, w = sum(list, (m) => (isWin(m) ? 1 : 0));
      const k = sum(list, (m) => m.player_kills), d = sum(list, (m) => m.player_deaths), a = sum(list, (m) => m.player_assists);
      return { n, w, k, d, a, wr: n ? w / n : 0, souls: n ? sum(list, (m) => m.net_worth) / n : 0, time: sum(list, (m) => m.match_duration_s || 0) };
    };
    const career = agg(matches);
    const recentN = Number(S.matchCount) || 20;
    const form = agg(matches.slice(0, recentN));
    const first = matches[matches.length - 1];

    const byHero = new Map();
    for (const m of matches) {
      if (!byHero.has(m.hero_id)) byHero.set(m.hero_id, []);
      byHero.get(m.hero_id).push(m);
    }
    const heroRows = [...byHero.entries()].map(([hid, list]) => ({ hid, ...agg(list), last: list[0].start_time }))
      .sort((a, b) => b.n - a.n);

    view.innerHTML = `${backButton()}
      <div class="card">
        <div class="profile">
          ${p.avatarfull ? `<img class="avatar" src="${esc(p.avatarfull)}" alt="">` : ''}
          <div class="grow">
            <div class="name">${esc(p.personaname)} ${isMe ? `<span class="tag">${t('Moi')}</span>` : ''}</div>
            <div class="rank">${r.img ? `<img src="${esc(r.img)}" alt="">` : ''}<span>${esc(r.name)}</span></div>
            <div class="muted small">ID ${id} · ${t('{n} matchs depuis le {date}', { n: career.n, date: dateFr(first.start_time) })}</div>
          </div>
        </div>
        <h3 style="margin-top:10px">${t('Carrière')}</h3>
        <div class="stats-grid">
          <div class="stat"><div class="v">${career.n}</div><div class="l">${t('Matchs')}</div></div>
          <div class="stat"><div class="v ${career.wr >= 0.5 ? 'w' : 'l'}">${pct(career.wr)}</div><div class="l">${t('{w}V {l}D', { w: career.w, l: career.n - career.w })}</div></div>
          <div class="stat"><div class="v">${kda(career.k, career.d, career.a)}</div><div class="l">KDA</div></div>
          <div class="stat"><div class="v">${Math.round(career.time / 3600)} h</div><div class="l">${t('Temps de jeu')}</div></div>
        </div>
        <div class="form-line small">
          <span class="muted">${t('Forme ({n} derniers) :', { n: form.n })}</span>
          <b class="${form.wr >= 0.5 ? 'w' : 'l'}">${pct(form.wr)}</b> · KDA ${kda(form.k, form.d, form.a)} · ${t('{n} âmes', { n: souls(form.souls) })}
          <div class="dots">${matches.slice(0, recentN).map((m) => `<i class="${isWin(m) ? 'w' : 'l'}"></i>`).join('')}</div>
        </div>
        <div class="row" style="margin:10px 0 0">
          ${isMe ? '' : `<button class="btn" id="setMeBtn">${t('Définir comme mon compte')}</button>`}
          <button class="btn" id="syncBtn" title="${esc(t('Redemande l\'historique complet à Steam (1 fois par heure max)'))}">${t('↻ Synchroniser l\'historique')}</button>
        </div>
      </div>

      <div class="card"><h3>${t('Héros joués ({n})', { n: heroRows.length })} <span class="muted small">${t('— clique pour filtrer')}</span></h3>
        <div id="heroRows"></div>
        ${heroRows.length > 6 ? `<button class="back" id="moreHeroes">${t('Voir tous les héros ▾')}</button>` : ''}
      </div>

      <div class="card">
        <h3>${t('Historique complet')}</h3>
        <div class="row">
          <select id="fHero"><option value="">${t('Tous les héros')}</option>
            ${heroRows.map((h) => `<option value="${h.hid}">${esc(hero(h.hid).name)} (${h.n})</option>`).join('')}</select>
          <select id="fResult"><option value="">${t('Tous')}</option><option value="w">${t('Victoires')}</option><option value="l">${t('Défaites')}</option></select>
          <select id="fMode"><option value="">${t('Tous modes')}</option><option value="ranked">${t('Classé')}</option><option value="unranked">${t('Non classé')}</option></select>
        </div>
        <div id="fSummary" class="muted small" style="margin-bottom:6px"></div>
        <div id="matchList"></div>
        <div class="row" id="moreRow" style="margin:8px 0 0">
          <button class="btn" id="moreBtn">${t('Afficher {n} de plus', { n: 50 })}</button>
          <button class="btn" id="allBtn">${t('Tout afficher')}</button>
        </div>
      </div>`;

    // --- Liste des héros ---
    const ui = playerShown.ui; // retenu pour la prochaine mise à jour automatique
    if (keep) {
      for (const k of ['fHero', 'fResult', 'fMode']) {
        const sel = view.querySelector('#' + k);
        if (keep[k] && [...sel.options].some((o) => o.value === keep[k])) sel.value = keep[k];
      }
    }
    let showAllHeroes = ui.showAllHeroes = !!keep?.showAllHeroes;
    const drawHeroes = () => {
      view.querySelector('#heroRows').innerHTML = (showAllHeroes ? heroRows : heroRows.slice(0, 6)).map((h) => `
        <div class="line clickable" data-hero="${h.hid}">
          <img class="hero-ico" src="${esc(heroIcon(h.hid))}" alt="">
          <div class="grow">${esc(hero(h.hid).name)}<div class="muted small">${t('{n} matchs · {h} h · dernier {ago}', { n: h.n, h: Math.round(h.time / 3600), ago: ago(h.last) })}</div></div>
          <div class="num ${h.wr >= 0.5 ? 'w' : 'l'}">${pct(h.wr)}</div>
          <div class="num">${kda(h.k, h.d, h.a)}</div>
        </div>`).join('');
      view.querySelectorAll('[data-hero]').forEach((el) => el.addEventListener('click', () => {
        view.querySelector('#fHero').value = el.dataset.hero;
        shown = PAGE; drawMatches();
        view.querySelector('#matchList').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }));
    };
    view.querySelector('#moreHeroes')?.addEventListener('click', (e) => {
      ui.showAllHeroes = showAllHeroes = !showAllHeroes;
      e.target.textContent = showAllHeroes ? t('Réduire ▴') : t('Voir tous les héros ▾');
      drawHeroes();
    });
    if (showAllHeroes && view.querySelector('#moreHeroes')) view.querySelector('#moreHeroes').textContent = t('Réduire ▴');
    drawHeroes();

    // --- Historique filtrable, regroupé par mois, chargé par pages ---
    const PAGE = 30;
    let shown = keep?.shown || PAGE;
    const isRanked = (m) => m.match_mode === 4; // 1 = non classé, 4 = classé
    const drawMatches = () => {
      ui.shown = shown;
      const fh = Number(view.querySelector('#fHero').value) || null;
      const fr = view.querySelector('#fResult').value;
      const fm = view.querySelector('#fMode').value;
      const list = matches.filter((m) =>
        (!fh || m.hero_id === fh) &&
        (!fr || (fr === 'w') === isWin(m)) &&
        (!fm || (fm === 'ranked') === isRanked(m)));
      const a = agg(list);
      view.querySelector('#fSummary').textContent = list.length
        ? t('{n} matchs · {wr} de victoires · KDA {kda}', { n: list.length, wr: pct(a.wr), kda: kda(a.k, a.d, a.a) })
        : t('Aucun match pour ces filtres.');

      // Totaux par mois (sur toute la liste filtrée, pas seulement la page affichée)
      const monthKey = (t) => { const d = new Date(t * 1000); return `${d.getFullYear()}-${d.getMonth()}`; };
      const months = new Map();
      for (const m of list) {
        const k = monthKey(m.start_time);
        const mo = months.get(k) || { n: 0, w: 0 };
        mo.n++; mo.w += isWin(m) ? 1 : 0; months.set(k, mo);
      }

      let html = '', cur = null;
      for (const m of list.slice(0, shown)) {
        const k = monthKey(m.start_time);
        if (k !== cur) {
          cur = k;
          const mo = months.get(k);
          html += `<div class="month-head"><span>${monthFr(m.start_time)}</span>
            <span class="muted">${t('{n} matchs', { n: mo.n })} · <span class="${mo.w / mo.n >= 0.5 ? 'w' : 'l'}">${pct(mo.w / mo.n)}</span></span></div>`;
        }
        html += `<div class="line clickable ${isWin(m) ? 'win' : 'loss'}" data-match="${m.match_id}">
          <img class="hero-ico" src="${esc(heroIcon(m.hero_id))}" alt="">
          <div class="grow">${esc(hero(m.hero_id).name)}
            <div class="muted small">${dateFr(m.start_time)} · ${dur(m.match_duration_s)}${isRanked(m) ? ' · ' + t('classé') : ''}${m.ranked_delta ? ` · ${m.ranked_delta > 0 ? '+' : ''}${m.ranked_delta}` : ''}</div></div>
          <div class="num">${m.player_kills}/${m.player_deaths}/${m.player_assists}</div>
          <div class="num muted">${souls(m.net_worth)}</div>
        </div>`;
      }
      const ml = view.querySelector('#matchList');
      ml.innerHTML = html;
      ml.querySelectorAll('[data-match]').forEach((el) =>
        el.addEventListener('click', () => navigate(() => renderMatch(Number(el.dataset.match), id))));
      view.querySelector('#moreRow').style.display = list.length > shown ? '' : 'none';
      view.querySelector('#moreBtn').textContent = t('Afficher {n} de plus', { n: Math.min(50, list.length - shown) });
      view.querySelector('#allBtn').textContent = t('Tout afficher ({n})', { n: list.length });
    };
    ['#fHero', '#fResult', '#fMode'].forEach((s) =>
      view.querySelector(s).addEventListener('change', () => { shown = PAGE; drawMatches(); }));
    view.querySelector('#moreBtn').addEventListener('click', () => { shown += 50; drawMatches(); });
    view.querySelector('#allBtn').addEventListener('click', () => { shown = Infinity; drawMatches(); });
    drawMatches();
    if (keep) $('main').scrollTop = keep.scroll;

    bindBack(view);
    view.querySelector('#setMeBtn')?.addEventListener('click', async () => {
      await saveSetting({ myAccountId: id, myAccountName: p.personaname });
      renderPlayer(id);
    });
    view.querySelector('#syncBtn').addEventListener('click', async (e) => {
      e.target.disabled = true;
      e.target.textContent = t('Synchronisation…');
      try {
        await dl.clearCache();
        await dl.get(`/v1/players/${id}/match-history?force_refetch=true`);
        renderPlayer(id);
      } catch {
        e.target.textContent = t('Synchro impossible pour l\'instant (1 fois par heure max)');
      }
    });
  } catch (err) { if (seq === viewSeq && !silent) fail(view, err); }
}

// Dates dans la langue de l'interface
const dateFr = (ts) => new Date(ts * 1000).toLocaleDateString(LOCALE(), { day: 'numeric', month: 'short', year: 'numeric' });
const monthFr = (ts) => {
  const s = new Date(ts * 1000).toLocaleDateString(LOCALE(), { month: 'long', year: 'numeric' });
  return s.charAt(0).toLocaleUpperCase(LOCALE()) + s.slice(1);
};

// Détail d'un match terminé : les 12 joueurs, leurs stats et leurs items
async function renderMatch(matchId, focusId) {
  const view = $('#playerView');
  const seq = ++viewSeq;
  playerShown = null; // un match terminé ne change plus : rien à rafraîchir
  loading(view, t('Chargement du match…'));
  try {
    const md = await dl.get(`/v1/matches/${matchId}/metadata`);
    const mi = md.match_info || md;
    const players = mi.players || [];
    const { names, ranks } = await playersInfo(players.map((p) => p.account_id));
    if (seq !== viewSeq) return; // on a quitté ce match entre-temps
    const focus = players.find((p) => p.account_id === focusId);
    const won = focus ? focus.team === mi.winning_team : null;

    const teamBlock = (team) => {
      const list = players.filter((p) => p.team === team).sort((a, b) => b.net_worth - a.net_worth);
      const teamSouls = sum(list, (p) => p.net_worth);
      const avgBadge = mi[`average_badge_team${team}`];
      return `<div class="card team-${team}">
        <div class="team-head"><span class="t">${team === 0 ? t('Ambre') : t('Saphir')} ${mi.winning_team === team ? '🏆' : ''}</span>
          <span class="muted small">${t('{n} âmes', { n: souls(teamSouls) })}${avgBadge ? ' · ' + esc(t('moy. {rank}', { rank: rankInfo(avgBadge).name })) : ''}</span></div>
        ${list.map((p) => {
          const prof = names.get(p.account_id);
          const r = rankInfo(ranks.get(p.account_id));
          const items = (p.items || [])
            .filter((it) => assets.items.has(it.item_id) && !it.sold_time_s)
            .map((it) => itemTile(it.item_id)).join('');
          return `<div class="pl ${p.account_id === focusId ? 'me' : ''}" data-build-of="${p.account_id}">
            <div class="top" role="button" tabindex="0" aria-expanded="false" title="${esc(t('Clique pour voir son build'))}">
              <img class="hero-ico" src="${esc(heroIcon(p.hero_id))}" alt="" title="${esc(hero(p.hero_id).name)}">
              <div class="grow">
                <span class="link" data-player="${p.account_id}">${esc(prof?.personaname || t('Joueur {id}', { id: p.account_id }))}</span>
                <div class="muted small">${esc(hero(p.hero_id).name)} · ${t('niv. {n}', { n: p.level ?? '?' })} · ${p.last_hits ?? 0} LH</div>
              </div>
              ${r.img ? `<img class="rank-ico" src="${esc(r.img)}" title="${esc(r.name)}" alt="">` : ''}
              <div class="num">${p.kills}/${p.deaths}/${p.assists}</div>
              <div class="num muted">${souls(p.net_worth)}</div>
              <span class="build-caret" aria-hidden="true">▾</span>
            </div>
            <div class="items">${items}</div>
            <div class="pl-build" hidden></div>
          </div>`;
        }).join('')}
      </div>`;
    };

    view.innerHTML = `${backButton()}
      ${won === null ? '' : `<div class="result-banner ${won ? 'w' : 'l'}">${won ? t('Victoire') : t('Défaite')}</div>`}
      <div class="muted small" style="margin-bottom:8px">Match ${matchId} · ${dur(mi.duration_s || 0)} · ${mi.start_time ? ago(mi.start_time) : ''}</div>
      ${focus ? `<div class="row"><button class="btn" id="adviceBtn">${t('🛠 Build conseillé contre cette équipe')}</button></div>` : ''}
      ${teamBlock(0)}${teamBlock(1)}`;
    bindBack(view);
    bindPlayerLinks(view);
    bindBuildToggles(view, players);
    view.querySelector('#adviceBtn')?.addEventListener('click', () =>
      openAdvisor(focus.hero_id, players.filter((p) => p.team !== focus.team).map((p) => p.hero_id)));
  } catch (err) {
    if (seq !== viewSeq) return;
    view.innerHTML = backButton() + `<div class="msg err">${esc(t('Détail du match indisponible : {err}', { err: errText(err) }))}</div>`;
    bindBack(view);
  }
}

// Build complet d'un joueur dans un match : tous ses achats dans l'ordre, avec la minute,
// regroupés par phase de jeu ; les items revendus restent visibles, grisés.
const BUILD_PHASES = [[0, () => t('Début de partie (0–10 min)')], [600, () => t('Milieu de partie (10–25 min)')], [1500, () => t('Fin de partie (25 min et +)')]];
function buildHtml(p) {
  const buys = (p.items || [])
    .filter((it) => assets.items.has(it.item_id))
    .sort((a, b) => (a.game_time_s || 0) - (b.game_time_s || 0));
  if (!buys.length) return `<div class="muted small">${t('Aucun achat enregistré pour ce joueur.')}</div>`;
  const spent = sum(buys, (it) => assets.items.get(it.item_id).cost || 0);
  const phases = BUILD_PHASES.map(([from, label], k) => {
    const to = BUILD_PHASES[k + 1]?.[0] ?? Infinity;
    const list = buys.filter((it) => (it.game_time_s || 0) >= from && (it.game_time_s || 0) < to);
    if (!list.length) return '';
    return `<div class="build-phase"><div class="muted small">${label()}</div><div class="build-buys">${list.map((it) => {
      const sold = it.sold_time_s > 0;
      const extra = ` — ${t('acheté à {t}', { t: dur(it.game_time_s || 0) })}${sold ? ', ' + t('vendu à {t}', { t: dur(it.sold_time_s) }) : ''}`;
      return `<div class="build-buy ${sold ? 'sold' : ''}">${itemTile(it.item_id, extra)}<span class="when">${dur(it.game_time_s || 0)}</span></div>`;
    }).join('')}</div></div>`;
  }).join('');
  const sold = buys.filter((it) => it.sold_time_s > 0).length;
  return `<div class="muted small build-sum">${t('{n} achats · {souls} âmes dépensées', { n: buys.length, souls: souls(spent) })}${sold ? ' · ' + t('{n} revendus (grisés)', { n: sold }) : ''}</div>${phases}`;
}

function bindBuildToggles(root, players) {
  root.querySelectorAll('.pl[data-build-of]').forEach((row) => {
    const top = row.querySelector('.top');
    const box = row.querySelector('.pl-build');
    const toggle = () => {
      const open = box.hidden;
      if (open && !box.innerHTML) box.innerHTML = buildHtml(players.find((p) => p.account_id === Number(row.dataset.buildOf)) || {});
      box.hidden = !open;
      row.classList.toggle('open', open);
      top.setAttribute('aria-expanded', String(open));
    };
    top.addEventListener('click', (e) => { if (!e.target.closest('[data-player], [data-item]')) toggle(); });
    top.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target === top) { e.preventDefault(); toggle(); }
    });
  });
}

// =====================================================================
// 2) PARTIE EN DIRECT
// =====================================================================
let liveTimer = null;
let liveAdviceCache = { key: null, html: '' };
let liveAccount = null;

tabHandlers.live = () => {
  const me = myId();
  if (!$('#liveInput').value && me) $('#liveInput').value = me;
  if (!liveAccount && me) { liveAccount = me; loadLive(); }
};

$('#liveForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = parseAccountId($('#liveInput').value);
  if (id === null) return fail($('#liveView'), t('SteamID invalide (le pseudo ne marche pas ici, utilise l\'ID ou le lien de profil).'));
  liveAccount = id;
  loadLive();
});

function scheduleLive() {
  clearTimeout(liveTimer);
  const s = Number(S.liveRefresh);
  if (s > 0 && liveAccount) liveTimer = setTimeout(() => {
    if ($('#tab-live').classList.contains('active')) loadLive(true); else scheduleLive();
  }, s * 1000);
}

// En-tête d'une partie en cours. L'API ne remplit plus duration_s : le temps de jeu se calcule
// depuis start_time. Street Brawl (4 contre 4) est un mode à part, en plus de Classé / Non classé.
function liveModeLabel(m) {
  const mode = /ranked/i.test(m.match_mode_parsed || '') && !/unranked/i.test(m.match_mode_parsed || '') ? t('Classé') : t('Non classé');
  return /streetbrawl/i.test(m.game_mode_parsed || '') ? `Street Brawl · ${mode}` : mode;
}
function liveRegionLabel(r) {
  const names = { europe: t('Europe'), row: t('Reste du monde'), n_america: t('Amérique du Nord'), s_america: t('Amérique du Sud'),
    se_asia: t('Asie du Sud-Est'), russia: t('Russie'), oceania: t('Océanie') };
  return names[String(r || '').toLowerCase()] || String(r || '');
}
function liveElapsed(m) {
  const s = m.duration_s ?? (m.start_time ? Date.now() / 1000 - m.start_time : null);
  return s != null && s >= 0 && s < 4 * 3600 ? t('{t} de jeu', { t: dur(s) }) : t('en cours');
}

async function loadLive(silent = false) {
  const view = $('#liveView');
  if (!silent) loading(view, t('Recherche de la partie en cours…'));
  try {
    const active = await dl.get(`/v1/matches/active?account_id=${liveAccount}`);
    const match = active[0];
    // Pas visible dans l'API : la partie de ce PC est peut-être connue par le journal du jeu
    if (!match && logMatchActive() && liveAccount === myId()) return await loadLogLive(view, silent);
    if (!match) {
      view.innerHTML = `<div class="card">
        <div class="msg">${game.running && liveAccount === myId()
          ? t('🎮 Deadlock est lancé, mais ta partie n\'est pas visible dans l\'API pour l\'instant.')
          : t('Aucune partie en cours trouvée.')}</div>
        <div class="muted small">${t('L\'API ne voit que les ~200 parties les plus suivies (onglet « Regarder » du jeu), donc souvent celles de haut niveau. Ta partie peut ne pas y figurer.')}</div>
        <div class="row" style="margin:10px 0 0"><button class="btn" id="lastMatchBtn">${t('Voir ma dernière partie')}</button></div>
      </div>`;
      view.querySelector('#lastMatchBtn').addEventListener('click', showLastMatch);
      return scheduleLive();
    }
    await renderLiveMatch(view, match, t('Trouvée via l\'API · match {id}', { id: match.match_id }),
      `${esc(liveModeLabel(match))} · ${esc(liveRegionLabel(match.region_mode_parsed))} · ${liveElapsed(match)}`);
  } catch (err) { if (!silent) fail(view, err); }
  scheduleLive();
}

// Partie trouvée dans le journal du jeu (-condebug) : l'API regarde le match en direct pour
// donner les joueurs et leurs héros (la diffusion démarre 1 à 2 min après le début).
let logMatch = null; // { id, state, playingSince, ended }
const logMatchActive = () => !!logMatch && !logMatch.ended && game.running;
const LOG_PHASES = {
  pick: 'choix des héros', intro: 'présentation des équipes', loading: 'chargement de la carte',
  pregame: 'avant le début', playing: 'partie en cours', postgame: 'fin de partie', end: 'fin de partie',
};
function logMatchHead(m) {
  const parts = [t('Match {id}', { id: m.id })];
  if (LOG_PHASES[m.state]) parts.push(t(LOG_PHASES[m.state]));
  if (m.playingSince) parts.push(t('{t} de jeu', { t: dur(Math.max(0, (Date.now() - m.playingSince) / 1000)) }));
  return esc(parts.join(' · '));
}
async function loadLogLive(view, silent) {
  const m = logMatch;
  if (!silent || !view.querySelector('.pl')) {
    view.innerHTML = `<div class="card"><div class="msg">${t('🎮 Partie trouvée dans le journal du jeu.')}</div>
      <div class="muted small">${logMatchHead(m)}</div>
      <div class="muted small">${t('Chargement des joueurs : l\'API regarde ta partie en direct, ça peut prendre 1 à 2 minutes.')}</div></div>`;
  }
  const r = await dl.livePlayers(m.id);
  if (logMatch?.id !== m.id) return;
  const ready = (r.players || []).filter((p) => p.hero_id > 0);
  if (!ready.length) {
    view.innerHTML = `<div class="card"><div class="msg">${t('🎮 Partie trouvée dans le journal du jeu.')}</div>
      <div class="muted small">${logMatchHead(m)}</div>
      <div class="muted small">${r.error === 'rate'
        ? t('L\'API a atteint sa limite (6 parties regardées par heure). Nouvel essai dans une minute.')
        : t('Les joueurs ne sont pas encore visibles (choix des héros ou diffusion pas encore lancée). Nouvel essai dans une minute.')}</div></div>`;
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => loadLive(true), 60e3);
    return;
  }
  await renderLiveMatch(view, { match_id: m.id, players: r.players.filter((p) => p.hero_id > 0) },
    t('Trouvée via le journal du jeu · match {id}', { id: m.id }), logMatchHead(m));
  // Héros connus pour de bon : la lecture de l'écran ne les remplace plus
  if (r.players.some((p) => p.account_id === liveAccount)) detectedMatch = m.id;
  scheduleLive();
}

// Les 2 équipes d'une partie en cours, avec les stats de chaque joueur, et le build conseillé
async function renderLiveMatch(view, match, source, headHtml) {
  {
    const players = match.players || [];
    const ids = players.map((p) => p.account_id);
    const [{ names, ranks }, heroStats] = await Promise.all([
      playersInfo(ids),
      dl.get(`/v1/players/hero-stats?account_ids=${ids.join(',')}`).catch(() => []),
    ]);

    // Stats globales + sur le héros joué, par joueur
    const statsOf = (p) => {
      const all = heroStats.filter((h) => h.account_id === p.account_id);
      const onHero = all.find((h) => h.hero_id === p.hero_id);
      const total = sum(all, (h) => h.matches_played), wins = sum(all, (h) => h.wins);
      return { total, wr: total ? wins / total : null, onHero };
    };

    const teamBlock = (team) => {
      const list = players.filter((p) => p.team === team);
      return `<div class="card team-${team}">
        <div class="team-head"><span class="t">${team === 0 ? t('Ambre') : t('Saphir')}</span>
          ${match[`net_worth_team_${team}`] != null ? `<span class="muted small">${t('{n} âmes', { n: souls(match[`net_worth_team_${team}`] || 0) })}</span>` : ''}</div>
        ${list.map((p) => {
          const prof = names.get(p.account_id);
          const r = rankInfo(ranks.get(p.account_id));
          const st = statsOf(p);
          const h = st.onHero;
          const heroLine = h
            ? `${esc(t('{n} matchs sur {hero}', { n: h.matches_played, hero: hero(p.hero_id).name }))} · <span class="${h.wins / h.matches_played >= 0.5 ? 'w' : 'l'}">${pct(h.wins / h.matches_played)}</span> · KDA ${kda(h.kills, h.deaths, h.assists)}`
            : esc(t('Premier match sur {hero} ?', { hero: hero(p.hero_id).name }));
          return `<div class="pl ${p.account_id === liveAccount ? 'me' : ''}">
            <div class="top">
              <img class="hero-ico" src="${esc(heroIcon(p.hero_id))}" alt="">
              <div class="grow">
                <span class="link" data-player="${p.account_id}">${esc(prof?.personaname || t('Joueur {id}', { id: p.account_id }))}</span>
                <div class="muted small">${heroLine}</div>
              </div>
              ${r.img ? `<img class="rank-ico" src="${esc(r.img)}" title="${esc(r.name)}" alt="">` : ''}
              <div class="num ${st.wr === null ? 'muted' : st.wr >= 0.5 ? 'w' : 'l'}" title="${esc(t('Winrate global ({n} matchs)', { n: st.total }))}">${st.wr === null ? '—' : pct(st.wr)}</div>
            </div>
          </div>`;
        }).join('')}
      </div>`;
    };

    view.innerHTML = `
      <div class="muted small" style="margin-bottom:8px">
        ${headHtml}
        · ${t('mis à jour {time}', { time: new Date().toLocaleTimeString(LOCALE()) })}
      </div>
      ${teamBlock(0)}${teamBlock(1)}
      <div class="muted small">${t('Colonne de droite : winrate global du joueur. Clique sur un pseudo pour ouvrir son profil.')}</div>`;
    bindPlayerLinks(view);

    // Build conseillé de la partie, en haut de l'onglet (même carte que la lecture d'écran)
    const me = players.find((p) => p.account_id === liveAccount);
    if (me) {
      const foes = players.filter((p) => p.team !== me.team).map((p) => p.hero_id);
      const key = `${match.match_id}:${me.hero_id}`;
      if (liveAdviceCache.key !== key) {
        liveAdviceCache.key = key;
        $('#heroSelect').value = me.hero_id;
        enemies.clear();
        foes.forEach((e) => enemies.add(e));
        drawPicker();
        $('#autoTag').textContent = t('✔ Détecté automatiquement (match {id})', { id: match.match_id });
      }
      showMatchAdvice(me.hero_id, foes, source);
    }
  }
}

async function showLastMatch() {
  try {
    const hist = await dl.get(`/v1/players/${liveAccount}/match-history`);
    const last = [...hist].sort((a, b) => b.start_time - a.start_time)[0];
    if (!last) return fail($('#liveView'), t('Aucun match trouvé.'));
    openTab('player');
    navStack.length = 0;
    navigate(() => renderPlayer(liveAccount));
    navigate(() => renderMatch(last.match_id, liveAccount));
  } catch (err) { fail($('#liveView'), err); }
}

// =====================================================================
// 3) TIER LIST DES HÉROS
// =====================================================================
function rankOptions(firstLabel) {
  return `<option value="">${firstLabel}</option>` +
    [...assets.ranks.values()].filter((r) => r.tier > 0)
      .map((r) => `<option value="${r.tier}">${esc(t('{rank} et +', { rank: r.name }))}</option>`).join('');
}

async function loadHeroStats(silent = false) {
  const view = $('#heroesView');
  if (silent !== true) loading(view);
  refreshedAt.heroes = Date.now();
  const tier = $('#rankFilter').value;
  const days = Number($('#periodFilter').value);
  let q = `/v1/analytics/hero-stats?min_unix_timestamp=${sinceDays(days)}`;
  if (tier) q += `&min_average_badge=${Number(tier) * 10 + 1}`;
  try {
    const data = (await dl.get(q)).filter((h) => assets.heroes.has(h.hero_id) && h.matches > 0);
    const games = sum(data, (h) => h.matches) / 12;
    const rows = data.map((h) => ({
      id: h.hero_id,
      wr: h.wins / h.matches,
      pr: h.matches / games,
      kda: (h.total_kills + h.total_assists) / Math.max(1, h.total_deaths),
    }));
    const sortKey = { winrate: 'wr', pickrate: 'pr', kda: 'kda' }[$('#sortFilter').value];
    rows.sort((a, b) => b[sortKey] - a[sortKey]);

    const tierOf = (r) => {
      const s = (r.wr - 0.5) * 100 + Math.log2(Math.max(r.pr, 0.01) / 0.15) * 0.8;
      return s > 2 ? 'S' : s > 0.5 ? 'A' : s > -1 ? 'B' : s > -2.5 ? 'C' : 'D';
    };

    view.innerHTML = `<div class="card">
      <div class="line muted small"><div class="tier"></div><div style="width:34px"></div>
        <div class="grow">${t('{n} parties', { n: Math.round(games).toLocaleString(LOCALE()) })}</div>
        <div class="num">Win</div><div class="num">Pick</div><div class="num">KDA</div></div>
      ${rows.map((r) => {
        const tl = tierOf(r);
        return `<div class="line clickable" data-id="${r.id}">
          <div class="tier tier-${tl}">${tl}</div>
          <img class="hero-ico" src="${esc(heroIcon(r.id))}" alt="">
          <div class="grow">${esc(hero(r.id).name)}</div>
          <div class="num ${r.wr >= 0.5 ? 'w' : 'l'}">${pct(r.wr)}</div>
          <div class="num">${pct(r.pr)}</div>
          <div class="num">${r.kda.toFixed(2)}</div>
        </div>`;
      }).join('')}</div>
      <div class="muted small">${t('Clique sur un héros pour voir ses builds.')}</div>`;
    view.querySelectorAll('.line.clickable').forEach((l) =>
      l.addEventListener('click', () => {
        $('#heroSelect').value = l.dataset.id;
        openTab('builds');
        loadBuilds();
      }));
  } catch (err) { if (silent !== true) fail(view, err); }
}
['#rankFilter', '#periodFilter', '#sortFilter'].forEach((s) => $(s).addEventListener('change', loadHeroStats));

// =====================================================================
// 4) BUILDS & ITEMS PAR HÉROS
// =====================================================================
function fillHeroSelect() {
  const cur = $('#heroSelect').value;
  $('#heroSelect').innerHTML = [...assets.heroes.values()]
    .map((h) => `<option value="${h.id}">${esc(h.name)}</option>`).join('');
  if (cur) $('#heroSelect').value = cur;
}

async function loadBuilds(silent = false) {
  const view = $('#buildsView');
  const hid = Number($('#heroSelect').value);
  if (!hid) return;
  if (silent !== true) loading(view);
  refreshedAt.builds = Date.now();
  const langQ = S.buildLanguage ? `&build_language=${encodeURIComponent(S.buildLanguage)}` : '';
  try {
    const [itemStats, builds] = await Promise.all([
      dl.get(`/v1/analytics/item-stats?hero_ids=${hid}&min_unix_timestamp=${sinceDays(14)}&min_matches=200`).catch(() => []),
      dl.get(`/v1/builds?hero_id=${hid}&sort_by=weekly_favorites&only_latest=true&limit=5${langQ}`).catch(() => []),
    ]);

    const its = itemStats.filter((s) => assets.items.has(s.item_id) && s.matches > 0)
      .map((s) => ({ ...s, wr: s.wins / s.matches }));
    const popular = [...its].sort((a, b) => b.matches - a.matches).slice(0, 12);
    const best = [...its].filter((s) => s.matches >= 1000).sort((a, b) => b.wr - a.wr).slice(0, 8);

    const itemLine = (s) => {
      const it = assets.items.get(s.item_id);
      const buy = s.avg_buy_time_s ? ' · ' + t('acheté ~{n} min', { n: Math.round(s.avg_buy_time_s / 60) }) : '';
      return `<div class="item-row">${itemTile(s.item_id)}
        <div class="grow">${esc(it.name)}<div class="muted small">${t('{n} matchs', { n: s.matches.toLocaleString(LOCALE()) })}${buy}</div></div>
        <div class="num ${s.wr >= 0.5 ? 'w' : 'l'}">${pct(s.wr)}</div></div>`;
    };

    view.innerHTML = `
      <div class="card"><h3>${t('Items les plus achetés (14 j)')}</h3>
        <div class="items">${popular.map((s) => itemTile(s.item_id, ` — ${pct(s.wr)} win`)).join('') || `<span class="muted">${t('Pas de données')}</span>`}</div>
      </div>
      <div class="card"><h3>${t('Meilleurs items (winrate)')}</h3>
        ${best.map(itemLine).join('') || `<span class="muted">${t('Pas assez de données')}</span>`}
      </div>
      <h3>${t('Builds populaires de la semaine')}${S.buildLanguage ? ` (${esc(buildLangName(S.buildLanguage))})` : ''}</h3>
      ${builds.map((b) => {
        const hb = b.hero_build;
        const cats = (hb.details?.mod_categories || []).filter((c) => c.mods?.length);
        return `<div class="card">
          <div class="build-head"><span class="bname">${esc(hb.name)}</span>
            <span class="muted small">${t('★ {w} cette sem. · {n} total', { w: b.num_weekly_favorites, n: b.num_favorites })}</span></div>
          ${cats.map((c) => `<div class="cat-name">${esc(c.name)}</div>
            <div class="items">${c.mods.map((m) => itemTile(m.ability_id)).join('')}</div>`).join('')}
          <div class="muted small" style="margin-top:6px">${t('Build ID {id} (recherchable en jeu)', { id: hb.hero_build_id })}</div>
        </div>`;
      }).join('') || `<div class="msg">${t('Aucun build trouvé dans cette langue.')}</div>`}`;
  } catch (err) { if (silent !== true) fail(view, err); }
}
$('#heroSelect').addEventListener('change', () => { drawPicker(); $('#adviceView').innerHTML = ''; loadBuilds(); });

// =====================================================================
// 4b) CONSEILLER DE BUILD selon les héros de la partie
// =====================================================================
// Principe : pour ton héros, on compare le winrate de chaque item
//   - en général (tous les matchs du héros, 14 jours)
//   - dans les matchs contre chacun des héros adverses
// Un item qui gagne plus souvent contre cette équipe qu'en moyenne est conseillé.
const enemies = new Set();

function drawPicker() {
  const mine = Number($('#heroSelect').value);
  enemies.delete(mine);
  $('#enemyPicker').innerHTML = [...assets.heroes.values()].map((h) =>
    `<img src="${esc(heroIcon(h.id))}" data-h="${h.id}" title="${esc(h.name)}"
      class="${h.id === mine ? 'mine' : enemies.has(h.id) ? 'on' : ''}" alt="">`).join('');
  $('#enemyPicker').querySelectorAll('img').forEach((img) => img.addEventListener('click', () => {
    const id = Number(img.dataset.h);
    if (id === mine) return;
    if (enemies.has(id)) enemies.delete(id);
    else if (enemies.size < 6) enemies.add(id);
    drawPicker();
  }));
  $('#adviseBtn').textContent = enemies.size
    ? t('Conseiller un build contre {n} héros', { n: enemies.size }) : t('Conseiller un build (sans adversaires)');
}
$('#adviseBtn').addEventListener('click', () =>
  renderAdvice($('#adviceView'), Number($('#heroSelect').value), [...enemies]));
$('#clearEnemiesBtn').addEventListener('click', () => {
  enemies.clear(); drawPicker(); $('#adviceView').innerHTML = ''; $('#autoTag').textContent = '';
});

// Ouvre l'onglet Builds pré-rempli (depuis Live ou un récap de match)
function openAdvisor(myHero, enemyIds) {
  $('#heroSelect').value = myHero;
  enemies.clear();
  enemyIds.slice(0, 6).forEach((e) => enemies.add(e));
  openTab('builds');
  drawPicker();
  loadBuilds();
  renderAdvice($('#adviceView'), myHero, [...enemies]);
}

async function computeAdvice(myHero, enemyIds) {
  const since = sinceDays(14);
  const base = await dl.get(`/v1/analytics/item-stats?hero_ids=${myHero}&min_unix_timestamp=${since}&min_matches=100`);
  const vs = await Promise.all(enemyIds.map((e) =>
    dl.get(`/v1/analytics/item-stats?hero_ids=${myHero}&enemy_hero_ids=${e}&min_unix_timestamp=${since}&min_matches=40`)
      .then((list) => ({ e, map: new Map(list.map((s) => [s.item_id, s])) }))
      .catch(() => ({ e, map: new Map() }))));

  const total = Math.max(1, ...base.map((s) => s.matches));

  // Décalage commun contre chaque adversaire (ton héros gagne peut-être plus ou moins
  // souvent contre lui, quels que soient les items) : on le retire pour ne garder que
  // l'effet propre à chaque item.
  const baseMap = new Map(base.map((s) => [s.item_id, s]));
  for (const v of vs) {
    let num = 0, den = 0;
    for (const [itemId, x] of v.map) {
      const b = baseMap.get(itemId);
      if (!b || x.matches < 40) continue;
      num += (x.wins / x.matches - b.wins / b.matches) * x.matches;
      den += x.matches;
    }
    v.shift = den ? num / den : 0;
  }

  const rows = base
    .filter((s) => assets.items.get(s.item_id)?.item_tier)
    .map((s) => {
      const item = assets.items.get(s.item_id);
      const wr = s.wins / s.matches;
      // Écart de winrate contre chaque adversaire, pondéré par le nombre de matchs
      let wsum = 0, dsum = 0;
      const per = [];
      for (const { e, map, shift } of vs) {
        const x = map.get(s.item_id);
        if (!x || x.matches < 40) continue;
        const d = x.wins / x.matches - wr - shift, w = Math.sqrt(x.matches);
        wsum += w; dsum += d * w;
        per.push({ e, d });
      }
      return { id: s.item_id, item, tier: item.item_tier, wr, pick: s.matches / total, n: s.matches,
        delta: wsum ? dsum / wsum : 0, per: per.sort((a, b) => b.d - a.d) };
    });

  // Winrate moyen par palier (les petits items sont souvent revendus → winrate plus bas)
  const tierWr = new Map();
  for (const t of [1, 2, 3, 4]) {
    const r = rows.filter((x) => x.tier === t);
    tierWr.set(t, r.length ? sum(r, (x) => x.wr * x.n) / sum(r, (x) => x.n) : 0.5);
  }
  for (const r of rows) {
    r.score = (r.wr - tierWr.get(r.tier)) + 3 * r.delta + 0.01 * Math.log2(Math.max(r.pick, 0.01) / 0.05);
  }

  const pickTop = (tiers, n) => rows.filter((r) => tiers.includes(r.tier) && r.pick >= 0.04)
    .sort((a, b) => b.score - a.score).slice(0, n);
  const phases = [
    { name: t('Début de partie (800 – 1 600 âmes)'), items: pickTop([1, 2], 4) },
    { name: t('Milieu de partie (3 200 âmes)'), items: pickTop([3], 4) },
    { name: t('Fin de partie (6 400 âmes)'), items: pickTop([4], 4) },
  ];
  const counters = enemyIds.length
    ? rows.filter((r) => r.delta > 0.01 && r.n >= 300).sort((a, b) => b.delta - a.delta).slice(0, 5)
    : [];
  return { phases, counters, total };
}

async function renderAdvice(el, myHero, enemyIds) {
  if (!myHero) return fail(el, t('Choisis d\'abord ton héros.'));
  loading(el, esc(enemyIds.length
    ? t('Analyse des items de {hero} contre {n} héros…', { hero: hero(myHero).name, n: enemyIds.length })
    : t('Analyse des items de {hero}…', { hero: hero(myHero).name })));
  try {
    const { phases, counters, total } = await computeAdvice(myHero, enemyIds);
    const signed = (d) => `${d >= 0 ? '+' : ''}${(d * 100).toFixed(1)}%`;
    el.innerHTML = `<div class="card">
      <div class="build-head">
        <span class="bname">${esc(t('Build conseillé : {hero}', { hero: hero(myHero).name }))}</span>
        <span class="muted small">${t('{n} matchs analysés', { n: total.toLocaleString(LOCALE()) })}</span>
      </div>
      ${enemyIds.length ? `<div class="picker" style="margin:6px 0 0">${enemyIds.map((e) =>
        `<img class="on" src="${esc(heroIcon(e))}" title="${esc(hero(e).name)}" alt="">`).join('')}</div>` : ''}
      ${phases.map((ph) => `<div class="phase"><div class="phase-name">${ph.name}</div>
        <div class="items">${ph.items.map((r) => `<div class="adv-item">
          ${itemTile(r.id, ` — ${pct(r.wr)} win${enemyIds.length ? `, ${t('{d} contre cette équipe', { d: signed(r.delta) })}` : ''}`)}
          ${enemyIds.length && Math.abs(r.delta) >= 0.005
            ? `<span class="delta ${r.delta >= 0 ? 'w' : 'l'}" title="${esc(t('Écart contre cette équipe'))}">${signed(r.delta)}</span>`
            : `<span class="delta muted" title="${esc(t('Winrate général'))}">${pct(r.wr)}</span>`}
        </div>`).join('') || `<span class="muted small">${t('Pas assez de données')}</span>`}</div></div>`).join('')}
      ${counters.length ? `<div class="phase"><div class="phase-name">${t('Items qui contrent le mieux cette équipe')}</div>
        ${counters.map((r) => `<div class="item-row counter-row">${itemTile(r.id)}
          <div class="grow">${esc(r.item.name)}
            <div class="why">${r.per.slice(0, 3).filter((p) => p.d > 0).map((p) => `${esc(hero(p.e).name)} ${signed(p.d)}`).join(' · ')}</div></div>
          <div class="num w">${signed(r.delta)}</div></div>`).join('')}</div>` : ''}
      <div class="muted small" style="margin-top:8px">${t('Statistiques des 14 derniers jours, tous rangs. Les % indiquent l\'écart de winrate de l\'item contre ces adversaires par rapport à d\'habitude.')}</div>
    </div>`;
  } catch (err) { fail(el, err); }
}

// =====================================================================
// 5) PARAMÈTRES
// =====================================================================
async function saveSetting(patch) {
  const res = await dl.setSettings(patch);
  S = res.settings;
  updateFooter();
  return res;
}
function flash(msg, ok = true) {
  const el = $('#settingsMsg');
  el.className = 'small ' + (ok ? 'ok' : 'err');
  el.textContent = msg;
  clearTimeout(flash.t);
  flash.t = setTimeout(() => (el.textContent = ''), 3500);
}
const hotkeyLabel = (a) => String(a || '').replace('CommandOrControl', 'Ctrl');
function updateFooter() {
  $('#footer').textContent = t('Données : deadlock-api.com · {key} pour afficher/masquer', { key: hotkeyLabel(S.hotkey) });
}

function fillSettingsForm() {
  $('#setAccount').value = S.myAccountId ?? '';
  $('#setAccountInfo').textContent = S.myAccountId ? t('Compte actuel : {name}', { name: S.myAccountName || S.myAccountId }) : t('Aucun compte défini');
  $('#setHotkey').value = hotkeyLabel(S.hotkey);
  $('#setOpacity').value = S.opacity;
  $('#opacityVal').textContent = Math.round(S.opacity * 100) + '%';
  $('#opacity').value = S.opacity;
  $('#setOnTop').checked = !!S.alwaysOnTop;
  $('#setUiLang').value = S.uiLanguage || '';
  $('#setLang').value = S.assetLanguage || '';
  $('#setBuildLang').value = S.buildLanguage;
  $('#setPeriod').value = String(S.defaultPeriod);
  $('#setRank').value = S.defaultRank;
  $('#setMatchCount').value = String(S.matchCount);
  $('#setLiveRefresh').value = String(S.liveRefresh);
  $('#setAutoAccount').checked = !!S.autoAccount;
  $('#setAutoShow').checked = !!S.autoShowOnGame;
  $('#setAutoRecap').checked = !!S.autoRecap;
  $('#setTaskbar').checked = !!S.showInTaskbar;
  $('#setCloseToTray').checked = !!S.closeToTray;
  $('#setStartHidden').checked = !!S.startHidden;
  $('#setAnimations').checked = !!S.animations;
  $('#setScreenRead').checked = !!S.screenRead;
  $('#setLogTracking').checked = !!S.logTracking;
  updateVisionStatus();
  updateTrackingStatus();
  updateGameBadge();
  $('#setHideMode').value = S.hideMode;
  $('#setGhostOpacity').value = S.ghostOpacity;
  $('#ghostVal').textContent = Math.round(S.ghostOpacity * 100) + '%';
  $('#setAutoHide').checked = !!S.autoHideOnBlur;
  updateHideModeInfo();
}

const HIDE_MODE_INFO = {
  hide: 'La fenêtre disparaît. Le raccourci la fait réapparaître.',
  mini: 'Seule la barre du haut reste visible. Clique sur ▢ ou utilise le raccourci pour la déplier.',
  ghost: 'L\'overlay reste visible mais transparent, et tes clics passent au jeu. Seul le raccourci le réactive.',
};
function updateHideModeInfo() {
  $('#hideModeInfo').textContent = HIDE_MODE_INFO[S.hideMode] ? t(HIDE_MODE_INFO[S.hideMode]) : '';
  $('#ghostField').style.display = S.hideMode === 'ghost' ? '' : 'none';
}
tabHandlers.settings = fillSettingsForm;

// Mon compte
$('#setAccountBtn').addEventListener('click', async () => {
  const raw = $('#setAccount').value;
  if (!raw.trim()) {
    await saveSetting({ myAccountId: null, myAccountName: '' });
    fillSettingsForm();
    return flash(t('Compte retiré'));
  }
  const id = parseAccountId(raw);
  if (id === null) return flash(t('SteamID invalide. Colle ton SteamID64 ou le lien de ton profil Steam.'), false);
  const prof = (await dl.get(`/v1/players/steam?account_ids=${id}`).catch(() => []))[0];
  await saveSetting({ myAccountId: id, myAccountName: prof?.personaname || '' });
  liveAccount = null;
  fillSettingsForm();
  flash(prof ? t('Compte enregistré : {name}', { name: prof.personaname }) : t('Compte enregistré'));
});

// Raccourci : on enregistre la prochaine combinaison de touches
const hk = $('#setHotkey');
hk.addEventListener('focus', () => { hk.classList.add('recording'); hk.value = t('Appuie sur une combinaison…'); });
hk.addEventListener('blur', () => { hk.classList.remove('recording'); hk.value = hotkeyLabel(S.hotkey); });
hk.addEventListener('keydown', async (e) => {
  e.preventDefault();
  if (e.key === 'Escape') return hk.blur();
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
  let key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  if (e.code.startsWith('Digit')) key = e.code.slice(5);
  if (e.code.startsWith('Key')) key = e.code.slice(3);
  const map = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' };
  key = map[key] || key;
  const mods = [];
  if (e.ctrlKey) mods.push('CommandOrControl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (!mods.length && !/^F\d{1,2}$/.test(key)) {
    $('#hotkeyInfo').textContent = t('Ajoute Ctrl, Alt ou Shift (ou utilise une touche F1–F12).');
    return;
  }
  const res = await saveSetting({ hotkey: [...mods, key].join('+') });
  $('#hotkeyInfo').textContent = res.ok ? '' : t('Le raccourci « {key} » est invalide ou déjà utilisé par une autre application.', { key: hotkeyLabel([...mods, key].join('+')) });
  if (res.ok) flash(t('Raccourci : {key}', { key: hotkeyLabel(S.hotkey) }));
  hk.blur();
});

$('#setOpacity').addEventListener('input', (e) => {
  $('#opacityVal').textContent = Math.round(e.target.value * 100) + '%';
  $('#opacity').value = e.target.value;
  saveSetting({ opacity: Number(e.target.value) });
});
$('#setOnTop').addEventListener('change', (e) => saveSetting({ alwaysOnTop: e.target.checked }));
$('#setHideMode').addEventListener('change', async (e) => {
  await saveSetting({ hideMode: e.target.value });
  updateHideModeInfo();
  flash(t('Mode de masquage enregistré'));
});
$('#setGhostOpacity').addEventListener('input', (e) => {
  $('#ghostVal').textContent = Math.round(e.target.value * 100) + '%';
  saveSetting({ ghostOpacity: Number(e.target.value) });
});
$('#setAutoHide').addEventListener('change', (e) => saveSetting({ autoHideOnBlur: e.target.checked }));

// Connexion au jeu + zone de notification : simples cases à cocher
[
  ['#setAutoAccount', 'autoAccount'], ['#setAutoShow', 'autoShowOnGame'], ['#setAutoRecap', 'autoRecap'],
  ['#setTaskbar', 'showInTaskbar'], ['#setCloseToTray', 'closeToTray'], ['#setStartHidden', 'startHidden'],
  ['#setAnimations', 'animations'],
].forEach(([sel, key]) => $(sel).addEventListener('change', async (e) => {
  await saveSetting({ [key]: e.target.checked });
  if (key === 'animations') document.body.classList.toggle('no-anim', !e.target.checked);
  if (key === 'autoAccount') { liveAccount = null; lastSeenMatch = null; }
  if (key === 'autoRecap' && e.target.checked) checkRecap();
  flash(t('Enregistré'));
}));

// Langue de l'interface : enregistrée puis page rechargée (tous les textes, dates et noms changent).
// Si les noms des héros suivaient l'ancienne langue, ils suivent la nouvelle.
async function setUiLanguage(code) {
  const patch = { uiLanguage: code };
  if (S.assetLanguage && S.assetLanguage === assetLangFor(LANG)) patch.assetLanguage = '';
  await saveSetting(patch);
  location.reload();
}
$('#setUiLang').addEventListener('change', (e) => setUiLanguage(e.target.value));
$('#siteLang')?.addEventListener('change', (e) => setUiLanguage(e.target.value)); // en-tête du site
$('#setLang').addEventListener('change', async (e) => {
  await saveSetting({ assetLanguage: e.target.value });
  await reloadAssets();
  flash(t('Langue mise à jour'));
});
$('#setBuildLang').addEventListener('change', async (e) => {
  await saveSetting({ buildLanguage: e.target.value });
  loadBuilds();
  flash(t('Langue des builds mise à jour'));
});
$('#setPeriod').addEventListener('change', async (e) => {
  await saveSetting({ defaultPeriod: Number(e.target.value) });
  $('#periodFilter').value = e.target.value; loadHeroStats(); flash(t('Enregistré'));
});
$('#setRank').addEventListener('change', async (e) => {
  await saveSetting({ defaultRank: e.target.value });
  $('#rankFilter').value = e.target.value; loadHeroStats(); flash(t('Enregistré'));
});
$('#setMatchCount').addEventListener('change', async (e) => {
  await saveSetting({ matchCount: Number(e.target.value) }); flash(t('Enregistré'));
});
$('#setLiveRefresh').addEventListener('change', async (e) => {
  await saveSetting({ liveRefresh: Number(e.target.value) }); scheduleLive(); flash(t('Enregistré'));
});
// ---------- Mises à jour ----------
// L'appli demande la dernière release GitHub au démarrage puis toutes les 6 h.
// Le site n'a pas dl.checkUpdate : rien ne s'affiche.
let updateInfo = null;
let updateClosed = false; // ✕ : caché jusqu'au prochain démarrage

function drawUpdate() {
  const bar = $('#updateBar');
  if (!bar) return;
  const u = updateInfo;
  if (!u || !u.available || updateClosed || S.skippedUpdate === u.latest) { bar.hidden = true; bar.innerHTML = ''; return; }
  bar.innerHTML = `<span class="upd-text">${t('Nouvelle version {v} disponible', { v: `<b>${esc(u.latest)}</b>` })} <span class="muted">${esc(t('(tu as {v})', { v: u.current }))}</span></span>
    <button class="btn upd-get" data-upd="get">${t('Télécharger')}</button>
    <button class="btn upd-skip" data-upd="skip" title="${esc(t('Ne plus proposer cette version'))}">${t('Ignorer')}</button>
    <button class="upd-close" data-upd="close" title="${esc(t('Fermer'))}" aria-label="${esc(t('Fermer'))}">✕</button>`;
  bar.hidden = false;
}

async function checkUpdate(manual = false) {
  if (!dl.checkUpdate) return null;
  let u = null;
  try { u = await dl.checkUpdate(); } catch { u = null; }
  // Installée depuis le Microsoft Store : mises à jour automatiques, pas de bandeau ni de bouton
  if (u?.store) { $('#updateBtn')?.remove(); updateInfo = null; drawUpdate(); return u; }
  if (u) updateInfo = u;
  if (manual) {
    if (!u) flash(t('Impossible de vérifier les mises à jour'));
    else if (!u.available) flash(t('Tu as la dernière version ({v})', { v: u.current }));
    else { updateClosed = false; if (S.skippedUpdate === u.latest) await saveSetting({ skippedUpdate: '' }); }
  }
  drawUpdate();
  return u;
}

$('#updateBar')?.addEventListener('click', async (e) => {
  const act = e.target.closest('[data-upd]')?.dataset.upd;
  if (!act || !updateInfo) return;
  if (act === 'get') await dl.openUpdate(updateInfo.download);
  else if (act === 'skip') await saveSetting({ skippedUpdate: updateInfo.latest });
  else updateClosed = true;
  drawUpdate();
});
$('#updateBtn')?.addEventListener('click', () => checkUpdate(true));

// ---------- Nom de l'appli : « Lockstats » dans la version Microsoft Store ----------
(async () => {
  const info = (await dl.appInfo?.().catch(() => null)) || {};
  if (info.name === 'Lockstats') {
    const logo = document.querySelector('.titlebar .logo');
    if (logo) logo.innerHTML = 'LOCK<b>STATS</b>';
    document.title = 'Lockstats';
  }
})();

// ---------- Support : e-mail prérempli (version, plateforme, langue) ----------
const SUPPORT_EMAIL = 'deadlockstatssupport@gmail.com';
$('#supportAddr').textContent = SUPPORT_EMAIL;
function supportMailto(info = {}) {
  const lines = [t('Décris ton problème ou ta question ici :'), '', '', '', '---',
    `${info.name || 'Deadlock Stats'} ${info.version || ''}`.trim(), `${t('Plateforme')} : ${info.platform || '?'}`, `${t('Langue')} : ${LANG}`];
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(t('Support Deadlock Stats'))}&body=${encodeURIComponent(lines.join('\n'))}`;
}
$('#supportBtn').addEventListener('click', async () => {
  const info = (await dl.appInfo?.().catch(() => null)) || {};
  const ok = await dl.openSupport(supportMailto(info));
  if (!ok) flash(t('Écris-nous à {mail}', { mail: SUPPORT_EMAIL }));
});

$('#clearCacheBtn').addEventListener('click', async () => { await dl.clearCache(); flash(t('Cache vidé')); });
$('#resetBtn').addEventListener('click', async () => {
  S = await dl.resetSettings();
  await reloadAssets();
  fillSettingsForm();
  updateFooter();
  flash(t('Paramètres réinitialisés'));
});

async function reloadAssets() {
  await loadAssets();
  $('#rankFilter').innerHTML = rankOptions(t('Tous les rangs'));
  $('#setRank').innerHTML = rankOptions(t('Tous les rangs'));
  $('#rankFilter').value = S.defaultRank;
  $('#setRank').value = S.defaultRank;
  fillHeroSelect();
  drawPicker();
  loadHeroStats();
  loadBuilds();
}

// =====================================================================
// 6) CONNEXION LOCALE AU JEU
// =====================================================================
let game = { running: false, account: null };

// Compte utilisé : celui détecté sur ce PC (si activé), sinon celui saisi à la main
function myId() {
  if (S.autoAccount && game.account) return game.account;
  return S.myAccountId ?? null;
}

function updateGameBadge() {
  const el = $('#gameBadge');
  el.className = 'game-badge ' + (game.running ? 'on' : '');
  el.textContent = game.running ? t('● En jeu') : t('○ Hors jeu');
  el.title = game.running ? t('Deadlock détecté sur ce PC') : t('Deadlock n\'est pas lancé');
  const st = $('#gameStatus');
  if (st) {
    st.innerHTML = `
      <div>${game.running ? `<span class="w">●</span> ${t('Deadlock est lancé')}` : `<span class="muted">○</span> ${t('Deadlock n\'est pas lancé')}`}</div>
      <div>${game.account ? `<span class="w">●</span> ${t('Compte Steam détecté :')} <b id="detName">${game.account}</b>` : `<span class="muted">○</span> ${t('Aucun compte Steam détecté (Steam est-il ouvert ?)')}`}</div>`;
    if (game.account) dl.get(`/v1/players/steam?account_ids=${game.account}`)
      .then((p) => { if (p[0] && $('#detName')) $('#detName').textContent = p[0].personaname; }).catch(() => {});
  }
}

// Récap automatique : on surveille l'historique pendant et juste après une partie
let recapTimer = null, lastSeenMatch = null, recapUntil = 0;

async function latestMatchId() {
  const me = myId();
  if (!me) return null;
  const hist = await dl.get(`/v1/players/${me}/match-history`).catch(() => []);
  return hist.reduce((best, m) => (!best || m.start_time > best.start_time ? m : best), null);
}

async function checkRecap() {
  clearTimeout(recapTimer);
  if ((!S.autoRecap && !S.screenRead) || !myId()) return;
  const last = await latestMatchId();
  if (last) {
    if (lastSeenMatch === null) lastSeenMatch = last.match_id;
    else if (last.match_id !== lastSeenMatch) {
      lastSeenMatch = last.match_id;
      // Une partie vient de se terminer : la lecture de l'écran se réarme pour la suivante
      if (S.screenRead) dl.visionRearm('match-ended');
      // Ton profil est ouvert : la nouvelle partie y apparaît tout de suite
      if (playerShown?.id === myId()) renderPlayer(playerShown.id, { silent: true });
      if (!S.autoRecap) return scheduleRecap();
      dl.show();
      openTab('player');
      navStack.length = 0;
      const me = myId();
      navigate(() => renderPlayer(me));
      navigate(() => renderMatch(last.match_id, me));
    }
  }
  scheduleRecap();
}
// Pendant le jeu et 15 min après : vérification toutes les minutes
function scheduleRecap() {
  clearTimeout(recapTimer);
  if (game.running || Date.now() < recapUntil) recapTimer = setTimeout(checkRecap, 60e3);
}

dl.onGameState((g) => {
  const accountChanged = g.account !== game.account;
  game = g;
  updateGameBadge();
  if (accountChanged && S.autoAccount && g.account) { liveAccount = null; lastSeenMatch = null; }
});
// Détection automatique des héros adverses : pendant que Deadlock tourne, on cherche
// ta partie en arrière-plan toutes les 20 s. Dès qu'elle apparaît, ton héros et les
// 6 adversaires sont remplis dans le conseiller de build.
let watchTimer = null, detectedMatch = null;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 6000);
}

function applyDetectedEnemies(myHero, foes, matchId, label) {
  if (myHero) $('#heroSelect').value = myHero;
  myHero = Number($('#heroSelect').value);
  enemies.clear();
  foes.filter((e) => e !== myHero).slice(0, 6).forEach((e) => enemies.add(e));
  drawPicker();
  $('#autoTag').textContent = label || t('✔ Détecté automatiquement (match {id})', { id: matchId });
  loadBuilds();
  renderAdvice($('#adviceView'), myHero, [...enemies]);
}

async function watchMatch() {
  clearTimeout(watchTimer);
  const me = myId();
  if (!game.running || !me) return;
  try {
    const match = (await dl.get(`/v1/matches/active?account_id=${me}`))[0];
    const mine = match?.players?.find((p) => p.account_id === me);
    if (mine && match.match_id !== detectedMatch) {
      detectedMatch = match.match_id;
      const foes = match.players.filter((p) => p.team !== mine.team).map((p) => p.hero_id);
      applyDetectedEnemies(mine.hero_id, foes, match.match_id);
      showMatchAdvice(mine.hero_id, foes, t('Trouvée via l\'API · match {id}', { id: match.match_id }));
      toast(t('Partie détectée : {hero} contre {list}', { hero: hero(mine.hero_id).name, list: foes.map((f) => hero(f).name).join(', ') }));
      liveAccount = me;
      $('#liveInput').value = me;
      goLive();
      loadLive(true);
    }
  } catch { /* on réessaie au prochain tour */ }
  watchTimer = setTimeout(watchMatch, 20e3);
}

// ---------- Lecture de l'écran ----------
// Ton héros parmi les alliés reconnus : celui que tu as le plus joué
async function guessMyHero(allies) {
  if (!allies?.length || !myId()) return null;
  const hist = await dl.get(`/v1/players/${myId()}/match-history`).catch(() => []);
  const count = new Map();
  hist.forEach((m) => count.set(m.hero_id, (count.get(m.hero_id) || 0) + 1));
  const best = [...allies].sort((a, b) => (count.get(b) || 0) - (count.get(a) || 0))[0];
  return best && count.get(best) ? best : null; // pas d'historique sur ces héros : on ne devine pas
}

// ---------- Build conseillé de la partie (en haut de l'onglet Live) ----------
// Alimenté par la lecture de l'écran ou par l'API, selon ce qui trouve la partie.
let matchCtx = null; // { myHero, foes, source }
let matchAdviceKey = null, matchAdviceAt = 0;

function showMatchAdvice(myHero, foes, source) {
  matchCtx = { myHero: myHero || Number($('#heroSelect').value) || null, foes, source };
  drawMatchAdvice();
}

function drawMatchAdvice() {
  const box = $('#matchAdvice');
  if (!matchCtx) { box.innerHTML = ''; return; }
  const { myHero, foes, source } = matchCtx;
  const heroOptions = [...assets.heroes.values()]
    .map((h) => `<option value="${h.id}" ${h.id === myHero ? 'selected' : ''}>${esc(h.name)}</option>`).join('');
  const key = `${myHero}:${[...foes].sort((a, b) => a - b).join(',')}`;
  // Déjà affiché (ou en cours de calcul) pour ces héros : on ne recommence pas à chaque
  // rafraîchissement du Live. Après un échec, on retente au plus une fois par minute.
  if (key === matchAdviceKey && (box.querySelector('.phase') || Date.now() - matchAdviceAt < 60e3)) return;
  matchAdviceKey = key;
  matchAdviceAt = Date.now();
  box.innerHTML = `<div class="card match-card">
    <div class="build-head"><span class="bname">${t('🎮 Partie en cours')}</span><span class="muted small">${esc(source)}</span></div>
    <div class="row tight" style="margin-top:6px">
      <select id="matchHero" title="${esc(t('Ton héros'))}">${myHero ? '' : `<option value="">${t('— Choisis ton héros —')}</option>`}${heroOptions}</select>
    </div>
    <div class="muted small">${t('Adversaires :')}</div>
    <div class="picker" style="margin:4px 0 0">${foes.map((e) =>
      `<img class="on" src="${esc(heroIcon(e))}" title="${esc(hero(e).name)}" alt="">`).join('')}</div>
  </div>
  <div id="matchAdviceBody">${myHero ? '' : `<div class="msg">${t('Choisis ton héros pour voir le build conseillé.')}</div>`}</div>`;
  box.querySelector('#matchHero').addEventListener('change', (e) => {
    matchCtx.myHero = Number(e.target.value) || null;
    matchAdviceKey = null;
    drawMatchAdvice();
  });
  if (myHero) renderAdvice(box.querySelector('#matchAdviceBody'), myHero, foes);
}

function showMatchWaiting(text) {
  matchCtx = null; matchAdviceKey = null;
  $('#matchAdvice').innerHTML = `<div class="card"><div class="msg">${esc(text)}</div></div>`;
}

// Passe sur l'onglet Live (et affiche l'overlay) au lancement / à la détection
function goLive() {
  if (!S.autoShowOnGame) return;
  dl.show();
  openTab('live');
}

dl.onVision(async (r) => {
  if (r.error) { toast(t('Lecture de l\'écran : {err}', { err: errText(r.error) })); return updateVisionStatus(); }
  if (r.weak && r.enemy.length < 4) {
    toast(t('Lecture de l\'écran : seulement {n}/6 adversaires reconnus. Recalibre si besoin.', { n: r.enemy.length }));
    return updateVisionStatus();
  }
  // Une partie déjà trouvée par l'API est plus fiable : on ne l'écrase pas
  if (detectedMatch) return;
  const mine = (await guessMyHero(r.ally)) || null;
  applyDetectedEnemies(mine, r.enemy, null,
    mine ? t('✔ Lu à l\'écran (ton héros deviné : {hero})', { hero: hero(mine).name }) : t('✔ Lu à l\'écran'));
  showMatchAdvice(mine, r.enemy, mine ? t('Lu à l\'écran · ton héros deviné · héros retenus') : t('Lu à l\'écran · héros retenus'));
  goLive();
  toast(t('Adversaires lus à l\'écran : {list}', { list: r.enemy.map((e) => hero(e).name).join(', ') }));
  updateVisionStatus();
});

dl.onRearmed(() => {
  // Partie suivante : la partie trouvée par l'API est terminée, la lecture de l'écran reprend la main
  detectedMatch = null;
  liveAdviceCache.key = null;
  showMatchWaiting(t('Nouvelle partie : lecture des adversaires en cours…'));
  updateVisionStatus();
});

dl.onCountdown((s) => {
  $('#calibBtn').textContent = s > 0 ? t('Retourne dans le jeu… capture dans {n} s', { n: s }) : t('Calibrer (capture dans 5 s)');
  $('#calibBtn').disabled = s > 0;
});

async function updateVisionStatus() {
  const st = await dl.visionStatus();
  const el = $('#visionStatus');
  if (!st.calibrated) {
    el.innerHTML = `<span class="l">●</span> ${t('Pas encore calibrée : lance une partie, puis clique sur « Calibrer ».')}`;
  } else {
    const state = st.locked
      ? t('héros retenus à {time} : plus aucune capture jusqu\'à la prochaine partie', { time: new Date(st.locked.at).toLocaleTimeString(LOCALE()) })
      : st.scanning ? t('lecture du début de partie en cours…') : t('en attente d\'une partie');
    el.innerHTML = `<span class="${st.enabled ? 'w' : 'muted'}">●</span> ${st.enabled ? t('Active') : t('Désactivée')} · ${esc(state)}`
      + (st.locked ? `<div class="picker" style="margin:6px 0 0">${st.locked.enemy.map((e) =>
        `<img class="on" src="${esc(heroIcon(e))}" title="${esc(hero(e).name)}" alt="">`).join('')}</div>` : '');
  }
  $('#scanBtn').disabled = !st.calibrated;
}

$('#setScreenRead').addEventListener('change', async (e) => {
  await saveSetting({ screenRead: e.target.checked });
  updateVisionStatus();
});
$('#calibBtn').addEventListener('click', () => dl.calibrate(5));
$('#scanBtn').addEventListener('click', () => { dl.scanNow(); toast(t('Relecture de l\'écran en cours…')); });
dl.onSettingsChanged((s) => { S = s; if ($('#tab-settings').classList.contains('active')) fillSettingsForm(); updateVisionStatus(); });

dl.onGameStarted(() => {
  // Partie lancée : on passe sur Live et on attend les adversaires (écran ou API)
  detectedMatch = null;
  showMatchWaiting(S.screenRead
    ? t('Partie lancée : lecture des adversaires à l\'écran…')
    : t('Partie lancée : recherche de ta partie via l\'API…'));
  goLive();
  if (myId()) {
    liveAccount = myId();
    $('#liveInput').value = liveAccount;
    loadLive(true);
  }
  watchMatch();
  checkRecap();
});
dl.onGameStopped(() => {
  clearTimeout(watchTimer);
  detectedMatch = null;
  recapUntil = Date.now() + 15 * 60e3; // le match met quelques minutes à apparaître dans l'API
  checkRecap();
});
dl.onNavTab((t) => openTab(t));

// ---------- Fenêtre d'information (même habillage que la fiche d'un item) ----------
let infoOpener = null;
function closeInfo() {
  const pop = $('#infoPop');
  if (!pop) return;
  pop.remove();
  infoOpener?.focus?.();
  infoOpener = null;
}
function openInfo(title, bodyHtml) {
  closeInfo();
  infoOpener = document.activeElement;
  const pop = document.createElement('div');
  pop.id = 'infoPop';
  pop.className = 'ipop';
  pop.innerHTML = `<div class="ipop-card info-card" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1">
      <button class="ipop-close" type="button" aria-label="${esc(t('Fermer'))}">×</button>
      <div class="ipop-head"><div class="ipop-name">${esc(title)}</div></div>
      <div class="info-body">${bodyHtml}</div>
      <div class="row tight" style="margin:12px 0 0"><button class="btn info-ok" type="button">${t('Compris')}</button></div>
    </div>`;
  pop.addEventListener('click', (e) => { if (e.target === pop || e.target.closest('.ipop-close, .info-ok')) closeInfo(); });
  ($('.shell') || document.body).appendChild(pop);
  pop.querySelector('.ipop-card').focus();
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#infoPop')) { e.preventDefault(); closeInfo(); } });

// ---------- Suivi des parties par le journal du jeu (-condebug) ----------
function drawTrackingStatus(st) {
  const el = $('#trackingStatus');
  if (!el || !st) return;
  $('#setLogTracking').checked = !!st.on;
  const lines = [];
  if (!st.steamFound) lines.push(`<span class="l">●</span> ${t('Steam introuvable sur ce PC.')}`);
  else if (!st.account) lines.push(`<span class="l">●</span> ${t('Aucun compte Steam détecté (Steam est-il ouvert ?)')}`);
  else if (st.pending === 'add') lines.push(`<span class="l">●</span> ${t('-condebug sera ajouté dès que Steam sera fermé.')}`);
  else if (st.pending === 'remove') lines.push(`<span class="muted">●</span> ${t('-condebug sera retiré dès que Steam sera fermé.')}`);
  else if (st.condebug === true) lines.push(`<span class="w">●</span> ${t('-condebug est dans les options de lancement de Deadlock.')}`);
  else if (st.condebug === false) lines.push(`<span class="muted">○</span> ${t('-condebug n\'est pas dans les options de lancement de Deadlock.')}`);
  if (st.on) {
    if (st.match && !st.match.ended) lines.push(`<span class="w">●</span> ${t('Partie suivie : match {id}', { id: st.match.id })}`);
    else if (st.logExists) lines.push(`<span class="w">●</span> ${t('Journal du jeu trouvé : en attente d\'une partie.')}`);
    else lines.push(`<span class="muted">○</span> ${t('Journal du jeu pas encore créé : lance (ou relance) Deadlock.')}`);
  }
  el.innerHTML = lines.map((l) => `<div>${l}</div>`).join('');
}
async function updateTrackingStatus() {
  if (dl.trackingStatus) drawTrackingStatus(await dl.trackingStatus().catch(() => null));
}

const TRACKING_INFO = {
  added: 'C\'est fait : -condebug a été ajouté aux options de lancement de Deadlock dans Steam.',
  present: '-condebug était déjà dans les options de lancement de Deadlock.',
  pending: 'Steam est ouvert, et il réécrit ses réglages en se fermant. Ferme complètement Steam (clic droit sur son icône près de l\'horloge, puis Quitter) : Deadlock Stats ajoutera -condebug tout seul, puis tu pourras relancer Steam.',
  'no-steam': 'Steam ou ton compte Steam est introuvable. Tu peux ajouter -condebug à la main : Steam, clic droit sur Deadlock, Propriétés, Options de lancement.',
  error: 'Les réglages de Steam n\'ont pas pu être modifiés. Tu peux ajouter -condebug à la main : Steam, clic droit sur Deadlock, Propriétés, Options de lancement.',
};
$('#setLogTracking').addEventListener('change', async (e) => {
  if (!dl.trackingSet) return;
  const on = e.target.checked;
  e.target.disabled = true;
  try {
    const { result, status } = await dl.trackingSet(on);
    S.logTracking = on;
    drawTrackingStatus(status);
    if (on) {
      openInfo(t('Suivi des parties en direct'), `
        <p class="idesc">${t(TRACKING_INFO[result] || TRACKING_INFO.present)}</p>
        <p class="idesc">${t('Avec -condebug, Deadlock écrit un journal texte (console.log) dans son dossier. Deadlock Stats n\'y lit que le numéro de ta partie et ses phases (choix des héros, début, fin). Rien n\'est lu dans la mémoire du jeu ni à l\'écran, et l\'option est prévue par le jeu : aucun risque pour ton compte.')}</p>
        <p class="idesc">${t('Ce que ça change : pendant la partie, les 12 joueurs et leurs héros s\'affichent dans l\'onglet Live (1 à 2 minutes après le début). À la fin, la partie est ajoutée à ton historique, même si personne d\'autre ne l\'a envoyée à l\'API.')}</p>
        <p class="idesc muted">${t('Le changement compte au prochain lancement de Deadlock. Pour l\'enlever : décoche cette case, ou retire -condebug dans Steam, clic droit sur Deadlock, Propriétés, Options de lancement.')}</p>`);
    } else if (result === 'removed') flash(t('-condebug retiré des options de lancement de Deadlock'));
    else if (result === 'pending') flash(t('-condebug sera retiré dès que Steam sera fermé.'));
  } catch (err) { flash(errText(err), false); }
  e.target.disabled = false;
});
dl.onTrackingChanged?.((st) => {
  drawTrackingStatus(st);
  if (st.condebug === true && st.on) toast(t('Steam fermé : -condebug a été ajouté aux options de lancement de Deadlock.'));
});

dl.onMatchLog?.((ev) => {
  const prev = logMatch;
  logMatch = ev.match || null;
  if ($('#tab-settings').classList.contains('active')) updateTrackingStatus();
  if (!logMatch || logMatch.ended || !game.running) return;
  const me = myId();
  // Nouvelle partie : on passe sur Live ; ensuite, on recharge quand les héros sont choisis
  if (!prev || prev.id !== logMatch.id) {
    detectedMatch = null;
    showMatchWaiting(t('Partie trouvée dans le journal du jeu : chargement des joueurs…'));
    goLive();
  }
  if (me && ['intro', 'pregame', 'playing'].includes(logMatch.state) && (!prev || prev.state !== logMatch.state)) {
    liveAccount = me;
    $('#liveInput').value = me;
    loadLive(true);
  }
});

// Partie terminée et récupérée par l'API : elle est dans l'historique, on ouvre son récap
dl.onMatchIngested?.(({ matchId }) => {
  const me = myId();
  if (!me || !S.autoRecap || lastSeenMatch === matchId) return;
  lastSeenMatch = matchId;
  dl.show();
  openTab('player');
  navStack.length = 0;
  navigate(() => renderPlayer(me));
  navigate(() => renderMatch(matchId, me));
});

// ---------- Notice des nouveautés après une mise à jour ----------
// Une entrée par version : textes en français, anglais et allemand (les autres langues prennent l'anglais).
const CHANGELOG = [
  { v: '0.3.4', items: [
    { fr: 'Les stats se mettent à jour toutes seules tant que la fenêtre est affichée : ton profil toutes les 2 minutes (une nouvelle partie apparaît sans rien toucher, tes filtres restent en place), la tier list et les builds toutes les 15 minutes.',
      en: 'Stats now update on their own while the window is shown: your profile every 2 minutes (a new match shows up without touching anything, and your filters stay in place), the tier list and builds every 15 minutes.',
      de: 'Die Statistiken aktualisieren sich jetzt von selbst, solange das Fenster angezeigt wird: dein Profil alle 2 Minuten (ein neues Match erscheint ohne Zutun, deine Filter bleiben erhalten), die Tier-Liste und die Builds alle 15 Minuten.' },
  ] },
  { v: '0.3.3', items: [
    { fr: 'Suivi des parties en direct (Paramètres) : avec l\'option -condebug, ajoutée pour toi dans Steam, ta partie est trouvée sans lire l\'écran. Les 12 joueurs s\'affichent dans l\'onglet Live et chaque partie terminée arrive dans ton historique.',
      en: 'Live match tracking (Settings): with the -condebug option, added to Steam for you, your match is found without reading the screen. All 12 players show up in the Live tab and every finished match lands in your history.',
      de: 'Live-Match-Verfolgung (Einstellungen): Mit der Startoption -condebug, die für dich in Steam eingetragen wird, wird dein Match ohne Bildschirmlesen gefunden. Alle 12 Spieler erscheinen im Live-Tab und jedes beendete Match landet in deiner Historie.' },
    { fr: 'Après chaque mise à jour, cette notice résume les nouveautés.',
      en: 'After each update, this notice sums up what\'s new.',
      de: 'Nach jedem Update fasst dieser Hinweis die Neuerungen zusammen.' },
  ] },
  { v: '0.3.2', items: [
    { fr: 'Détail d\'un match : clique sur un joueur pour voir tout son build, phase par phase.',
      en: 'Match details: click a player to see their whole build, phase by phase.',
      de: 'Match-Details: Klicke auf einen Spieler, um seinen kompletten Build Phase für Phase zu sehen.' },
    { fr: 'Onglet Live : temps de jeu, mode Street Brawl et régions en clair.',
      en: 'Live tab: play time, Street Brawl mode and readable regions.',
      de: 'Live-Tab: Spielzeit, Street-Brawl-Modus und lesbare Regionen.' },
  ] },
];
const cmpVersion = (a, b) => {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
};
async function showWhatsNew() {
  if (!dl.appInfo || !dl.trackingStatus) return; // appli Windows seulement
  const info = (await dl.appInfo().catch(() => null)) || {};
  const current = info.version;
  if (!current) return;
  const seen = S.lastSeenVersion;
  if (seen !== current) await saveSetting({ lastSeenVersion: current });
  // Première installation : pas de notice ; ensuite, les nouveautés de chaque version manquée
  if (!seen || cmpVersion(current, seen) <= 0) return;
  const lang = ['fr', 'en', 'de'].includes(LANG) ? LANG : 'en';
  const missed = CHANGELOG.filter((c) => cmpVersion(c.v, seen) > 0 && cmpVersion(c.v, current) <= 0);
  if (!missed.length) return;
  openInfo(t('Nouveautés de la version {v}', { v: current }), missed.map((c) => `
    <div class="isec"><div class="isec-name">${esc(t('Version {v}', { v: c.v }))}</div>
      <ul class="changes">${c.items.map((it) => `<li>${esc(it[lang] || it.en)}</li>`).join('')}</ul></div>`).join(''));
}

// ---------- Démarrage ----------
(async function init() {
  S = await dl.getSettings();
  applyLanguage(S.uiLanguage);
  document.body.classList.toggle('no-anim', !S.animations);
  game = await dl.getGame();
  updateFooter();
  updateGameBadge();
  $('#opacity').value = S.opacity;
  $('#periodFilter').value = String(S.defaultPeriod);
  if (dl.checkUpdate) { checkUpdate(); setInterval(checkUpdate, 6 * 3600 * 1000); }
  loading($('#heroesView'), t('Chargement des données du jeu…'));
  try {
    await reloadAssets();
    if (myId()) showPlayer(myId(), true);
    if (game.running) {
      // Héros déjà retenus pour la partie en cours (app relancée) : on les réaffiche sans capture
      const st = await dl.visionStatus();
      if (st.locked?.enemy?.length) {
        const mine = (await guessMyHero(st.locked.ally)) || null;
        applyDetectedEnemies(mine, st.locked.enemy, null, t('✔ Héros retenus (lus à l\'écran)'));
        showMatchAdvice(mine, st.locked.enemy, t('Héros retenus · lus à l\'écran'));
      }
      checkRecap(); watchMatch();
    }
    updateVisionStatus();
  } catch (err) {
    fail($('#heroesView'), err);
  }
  // Partie déjà suivie par le journal (appli relancée en pleine partie), puis notice des nouveautés
  if (dl.trackingStatus) {
    const st = await dl.trackingStatus().catch(() => null);
    if (st?.match && !st.match.ended) logMatch = st.match;
    if (logMatchActive() && myId()) { liveAccount = myId(); $('#liveInput').value = liveAccount; goLive(); loadLive(true); }
  }
  showWhatsNew();
})();
