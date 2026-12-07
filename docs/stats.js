'use strict';
// Mesure d'audience du site (pas de l'appli Android ni de l'overlay) avec GoatCounter :
// un pixel invisible par page vue, sans cookie ni identifiant. GoatCounter ne garde pas l'adresse IP
// et ne fournit que des totaux (pages, sites d'origine, pays, navigateur, taille d'écran).
// Respecte « Ne pas suivre » (Do Not Track) et ne compte rien en local (tests, aperçu).
(() => {
  const ENDPOINT = 'https://deadlock-stats.goatcounter.com/count';
  if (navigator.doNotTrack === '1' || window.doNotTrack === '1') return;
  if (!/\.github\.io$/.test(location.hostname)) return;
  if (document.body.classList.contains('app')) return;
  let ref = '';
  try { if (document.referrer && new URL(document.referrer).host !== location.host) ref = document.referrer; } catch { /* adresse invalide */ }
  const q = new URLSearchParams({
    p: location.pathname,
    t: document.title,
    r: ref,
    s: `${screen.width},${screen.height},${window.devicePixelRatio || 1}`,
    rnd: Math.random().toString(36).slice(2),
  });
  const img = new Image(1, 1);
  img.referrerPolicy = 'no-referrer-when-downgrade';
  img.src = `${ENDPOINT}?${q}`;
})();
