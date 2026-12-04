// Site installable : enregistre le service worker et gère le bouton « Installer l'appli ».
//  - Android / Chrome / Edge : le navigateur propose l'installation (beforeinstallprompt) ;
//  - iPhone / iPad : pas d'installation automatique, on explique « Partager > Sur l'écran d'accueil » ;
//  - déjà installé (ouvert en appli) : la section « Sur ton téléphone » est cachée.
'use strict';
(() => {
  const btn = document.getElementById('pwaInstall');
  const hint = document.getElementById('phoneHint');
  const section = document.getElementById('telephone');
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  if (standalone) {
    if (section) section.hidden = true;
    document.querySelectorAll('a[href="#telephone"]').forEach((a) => (a.hidden = true));
    return;
  }
  if (hint) {
    hint.textContent = ios
      ? t('Sur iPhone : dans Safari, touche Partager puis « Sur l\'écran d\'accueil ».')
      : t('Sur Android : menu ⋮ du navigateur puis « Installer l\'application » ou « Ajouter à l\'écran d\'accueil ».');
  }

  let deferred = null;
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    if (btn) btn.hidden = false;
    if (hint && !ios) hint.textContent = t('Ou installe le site comme une appli, sans passer par un store.');
  });
  btn?.addEventListener('click', async () => {
    if (!deferred) return;
    const ev = deferred;
    deferred = null;
    btn.hidden = true;
    try {
      ev.prompt();
      await ev.userChoice;
    } catch { /* fenêtre refusée ou déjà ouverte */ }
  });
  addEventListener('appinstalled', () => {
    deferred = null;
    if (btn) btn.hidden = true;
    if (hint) hint.textContent = t('Appli installée : retrouve Deadlock Stats sur ton écran d\'accueil.');
  });
})();
