// Construit le site web Deadlock Stats dans docs/ (servi par GitHub Pages) à partir de l'interface de l'overlay.
// L'interface (renderer/index.html, app.js, styles.css) est partagée : le site reste
// toujours à jour avec l'appli. Seuls changent le pont (web/dl-web.js au lieu de preload.js)
// et l'habillage de page (web/top.html, web/bottom.html, web/web.css).
'use strict';
const fs = require('fs');
const path = require('path');

const root = __dirname;
// DEADSTATS_WEB_OUT : dossier de sortie (les tests e2e construisent ailleurs que docs/)
const out = path.resolve(root, process.env.DEADSTATS_WEB_OUT || 'docs');
const pkg = require('./package.json');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

function replaceOnce(html, find, by) {
  if (!html.includes(find)) throw new Error(`build-web : « ${find} » introuvable dans renderer/index.html`);
  return html.replace(find, by);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'download'), { recursive: true });

// Installateur Windows (s'il a été construit avec npm run dist)
const exeName = `Deadlock-Stats-Setup-${pkg.version}.exe`;
const exe = path.join(root, 'dist', exeName);
const hasExe = fs.existsSync(exe);
// En ligne (GitHub Pages), l'installateur est servi par une release GitHub :
// DEADSTATS_DOWNLOAD_URL donne son adresse et il n'est pas copié dans le site.
const remoteUrl = process.env.DEADSTATS_DOWNLOAD_URL || '';
if (hasExe && !remoteUrl) fs.copyFileSync(exe, path.join(out, 'download', exeName));
else fs.rmSync(path.join(out, 'download'), { recursive: true, force: true });
const fill = (s) => s
  .replaceAll('{{download}}', remoteUrl || (hasExe ? `download/${exeName}` : '#appli'))
  .replaceAll('{{version}}', pkg.version)
  .replaceAll('{{size}}', hasExe ? ` · ${Math.round(fs.statSync(exe).size / 1048576)} Mo` : ' · bientôt disponible');

let html = read('renderer/index.html');
html = replaceOnce(html, "style-src 'self' 'unsafe-inline';",
  "style-src 'self' 'unsafe-inline'; connect-src https://api.deadlock-api.com;");
// ---------- Référencement Google ----------
// Adresse publique du site (GitHub Pages), utilisée pour l'URL canonique, le sitemap et les aperçus
const SITE_URL = (process.env.DEADSTATS_SITE_URL || 'https://thegosth2014.github.io/deadlock-stats/').replace(/\/?$/, '/');
const TITLE = 'Deadlock Stats : stats, tier list des héros et builds Deadlock';
const DESC = 'Deadlock Stats : profil et historique complet de n\'importe quel joueur Deadlock, '
  + 'tier list des héros (winrate, pickrate, KDA), meilleurs builds et conseiller de build contre l\'équipe adverse. '
  + 'Gratuit, sur le web et en overlay Windows.';
const attr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const jsonLd = JSON.stringify({
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'WebSite', name: 'Deadlock Stats', url: SITE_URL, inLanguage: 'fr', description: DESC },
    {
      '@type': 'SoftwareApplication', name: 'Deadlock Stats', operatingSystem: 'Windows 10, Windows 11',
      applicationCategory: 'GameApplication', softwareVersion: pkg.version, url: SITE_URL,
      downloadUrl: remoteUrl || undefined, offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
      description: 'Overlay de stats pour le jeu Deadlock : profils, tier list des héros, builds et build conseillé selon les adversaires.',
    },
  ],
}).replace(/</g, '\\u003c');
const seo = [
  '<meta name="viewport" content="width=device-width, initial-scale=1" />',
  `<meta name="description" content="${attr(DESC)}" />`,
  '<meta name="keywords" content="Deadlock, Deadlock stats, tier list Deadlock, build Deadlock, Deadlock overlay, op.gg Deadlock, statistiques Deadlock" />',
  '<meta name="robots" content="index, follow" />',
  `<link rel="canonical" href="${SITE_URL}" />`,
  '<meta property="og:type" content="website" />',
  '<meta property="og:locale" content="fr_FR" />',
  '<meta property="og:site_name" content="Deadlock Stats" />',
  `<meta property="og:title" content="${attr(TITLE)}" />`,
  `<meta property="og:description" content="${attr(DESC)}" />`,
  `<meta property="og:url" content="${SITE_URL}" />`,
  `<meta property="og:image" content="${SITE_URL}overlay.png" />`,
  '<meta name="twitter:card" content="summary_large_image" />',
  '<meta name="theme-color" content="#39c5bb" />',
  // Fichier de validation Google Search Console, si fourni (DEADSTATS_GOOGLE_VERIFY=code)
  process.env.DEADSTATS_GOOGLE_VERIFY ? `<meta name="google-site-verification" content="${attr(process.env.DEADSTATS_GOOGLE_VERIFY)}" />` : '',
  `<script type="application/ld+json">${jsonLd}</script>`,
].filter(Boolean).map((l) => '  ' + l).join('\n');
html = replaceOnce(html, '<meta charset="UTF-8" />', '<meta charset="UTF-8" />\n' + seo);
html = replaceOnce(html, '<title>Deadlock Stats</title>',
  `<title>${attr(TITLE)}</title>\n  <link rel="icon" href="icon-64.png" />\n  <link rel="apple-touch-icon" href="icon-256.png" />`);
html = replaceOnce(html, '<link rel="stylesheet" href="styles.css" />',
  '<link rel="stylesheet" href="styles.css" />\n  <link rel="stylesheet" href="web.css" />');
html = replaceOnce(html, '<body>', '<body class="web">\n' + fill(read('web/top.html')));
html = replaceOnce(html, '<script src="app.js"></script>',
  fill(read('web/bottom.html')) + '\n  <script src="dl-web.js"></script>\n  <script src="app.js"></script>');
fs.writeFileSync(path.join(out, 'index.html'), html);

for (const [from, to] of [
  ['renderer/app.js', 'app.js'], ['renderer/styles.css', 'styles.css'],
  ['web/dl-web.js', 'dl-web.js'], ['web/web.css', 'web.css'], ['web/overlay.png', 'overlay.png'],
  ['assets/icon-64.png', 'icon-64.png'], ['assets/icon-256.png', 'icon-256.png'],
]) fs.copyFileSync(path.join(root, from), path.join(out, to));

// Fichier de validation Google Search Console (à garder : il prouve que le site est à toi)
for (const f of fs.readdirSync(path.join(root, 'web')).filter((n) => /^google[0-9a-f]+\.html$/.test(n))) {
  fs.copyFileSync(path.join(root, 'web', f), path.join(out, f));
}

// robots.txt + sitemap.xml pour que Google trouve et indexe la page
fs.writeFileSync(path.join(out, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}sitemap.xml\n`);
fs.writeFileSync(path.join(out, 'sitemap.xml'),
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
  + `  <url><loc>${SITE_URL}</loc><lastmod>${new Date().toLocaleDateString('sv-SE')}</lastmod><changefreq>weekly</changefreq><priority>1.0</priority></url>\n`
  + '</urlset>\n');
fs.writeFileSync(path.join(out, '.nojekyll'), '');

console.log(`Site construit dans ${path.relative(root, out) || out} (${hasExe ? 'avec' : 'sans'} l'installateur ${exeName})`);
