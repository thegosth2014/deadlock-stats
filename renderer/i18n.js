'use strict';
// Langues de l'interface (appli Windows, site, appli Android).
// Le texte source est le français : t('Chercher') renvoie la traduction de la langue choisie, ou le
// texte français s'il n'y en a pas. Les traductions sont dans renderer/lang/xx.js (une langue par
// fichier), chargées avant ce fichier. Les textes fixes de la page (index.html) sont traduits au
// démarrage par translateDom(), sans toucher au HTML.

// asset : langue des noms de héros / items (deadlock-api.com), build : langue des builds du jeu
const LANGS = {
  fr: { name: 'Français', locale: 'fr-FR', asset: 'french', build: 'French' },
  en: { name: 'English', locale: 'en-GB', asset: 'english', build: 'English' },
  de: { name: 'Deutsch', locale: 'de-DE', asset: 'german', build: 'German' },
  es: { name: 'Español', locale: 'es-ES', asset: 'spanish', build: 'SpanishSpain' },
  it: { name: 'Italiano', locale: 'it-IT', asset: 'italian', build: 'Italian' },
  pt: { name: 'Português', locale: 'pt-PT', asset: 'brazilian', build: 'PortuguesePortugal' },
  pl: { name: 'Polski', locale: 'pl-PL', asset: 'polish', build: 'Polish' },
  cs: { name: 'Čeština', locale: 'cs-CZ', asset: 'czech', build: 'Czech' },
  ru: { name: 'Русский', locale: 'ru-RU', asset: 'russian', build: 'Russian' },
  uk: { name: 'Українська', locale: 'uk-UA', asset: 'ukrainian', build: 'Ukrainian' },
  tr: { name: 'Türkçe', locale: 'tr-TR', asset: 'turkish', build: 'Turkish' },
};
const I18N_DICT = (typeof self !== 'undefined' ? self : globalThis).I18N_DICT || {};
// Langues d'interface proposées : le français (texte source) et celles dont la traduction existe
const UI_LANGS = Object.keys(LANGS).filter((c) => c === 'fr' || Object.keys(I18N_DICT[c] || {}).length > 0);

let LANG = 'fr';
const LOCALE = () => LANGS[LANG].locale;
const assetLangFor = (code) => (LANGS[code] || LANGS.en).asset;

// Langue du navigateur / du système (« de-AT » → de), sinon anglais
function detectLang(list = (typeof navigator !== 'undefined' && (navigator.languages?.length ? navigator.languages : [navigator.language])) || []) {
  for (const l of list) {
    const code = String(l || '').toLowerCase().split(/[-_]/)[0];
    if (UI_LANGS.includes(code)) return code;
  }
  return 'en';
}

function t(key, vars) {
  const d = I18N_DICT[LANG];
  let s = d && typeof d[key] === 'string' ? d[key] : key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}

// Nom d'une langue de builds (« German ») dans la langue de l'interface
function buildLangName(code) {
  const l = Object.values(LANGS).find((x) => x.build === code);
  return l ? l.name : code;
}

// Messages d'erreur venus de l'API ou du processus principal : on retire l'enrobage d'Electron
// et on traduit les messages connus.
const ERROR_KEYS = ['Introuvable (404)', 'API surchargée, réessaie dans quelques secondes', 'Chemin invalide',
  'pas encore calibrée (⚙ → Calibrer)', 'Portraits des héros pas encore chargés', 'Capture d\'écran impossible',
  'Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.'];
function errText(e) {
  let m = String(e?.message ?? e ?? '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  for (const k of ERROR_KEYS) if (m.includes(k)) m = m.replace(k, t(k === 'Load failed' || k.startsWith('NetworkError') ? 'Failed to fetch' : k));
  return m;
}

// Traduit les textes fixes d'un bloc HTML : nœuds texte et attributs title / placeholder / aria-label.
// Seuls les textes connus du dictionnaire changent (un pseudo ou un nombre reste tel quel).
function translateDom(root = document.body) {
  if (LANG === 'fr' && !I18N_DICT.fr) return;
  // Espaces et retours à la ligne du HTML ramenés à un seul espace : la clé est le texte tel qu'on le lit
  const swap = (s) => {
    const k = s.trim().replace(/\s+/g, ' ');
    if (!k) return s;
    const v = t(k);
    return v === k ? s : s.match(/^\s*/)[0] + v + s.match(/\s*$/)[0];
  };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('script, style, [data-no-i18n]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) n.nodeValue = swap(n.nodeValue);
  root.querySelectorAll('[title], [placeholder], [aria-label], [alt]').forEach((el) => {
    for (const a of ['title', 'placeholder', 'aria-label', 'alt']) if (el.hasAttribute(a)) el.setAttribute(a, swap(el.getAttribute(a)));
  });
}

// Choisit la langue ('' = automatique) et traduit la page
function applyLanguage(pref) {
  const ok = UI_LANGS.includes(pref);
  LANG = ok ? pref : detectLang();
  if (typeof document === 'undefined') return LANG;
  document.documentElement.lang = LANG;
  translateDom(document.body);
  if (document.title) document.title = t(document.title);
  const desc = document.querySelector('meta[name="description"]');
  if (desc && LANG !== 'fr') desc.content = t(desc.content);
  // Listes de choix de langue (paramètres, en-tête du site)
  document.querySelectorAll('select[data-lang-select]').forEach((sel) => {
    const auto = sel.dataset.langSelect === 'auto';
    sel.innerHTML = (auto ? `<option value="">${t('Automatique')} (${LANGS[detectLang()].name})</option>` : '')
      + UI_LANGS.map((c) => `<option value="${c}" lang="${c}">${LANGS[c].name}</option>`).join('');
    sel.value = auto ? (ok ? pref : '') : LANG;
  });
  // Langue des noms (héros, items) et des builds : toutes les langues du jeu
  const assetSel = document.getElementById('setLang');
  if (assetSel) assetSel.innerHTML = `<option value="">${t('Comme l\'interface')}</option>`
    + Object.values(LANGS).map((l) => `<option value="${l.asset}">${l.name}</option>`).join('');
  const buildSel = document.getElementById('setBuildLang');
  if (buildSel) buildSel.innerHTML = `<option value="">${t('Toutes')}</option>`
    + Object.values(LANGS).map((l) => `<option value="${l.build}">${l.name}</option>`).join('');
  return LANG;
}

if (typeof module === 'object' && module.exports) module.exports = { LANGS, UI_LANGS, detectLang, t, setLang: (c) => (LANG = LANGS[c] ? c : 'fr') };
