# Deadlock Stats

Overlay Windows et site web de stats pour Deadlock : profil joueur, tier list des héros,
builds et build conseillé contre l'équipe adverse. Les données viennent de l'API
communautaire [deadlock-api.com](https://deadlock-api.com).

- Site : https://thegosth2014.github.io/deadlock-stats/
- Téléchargement : [dernière release](https://github.com/thegosth2014/deadlock-stats/releases/latest)
- Android : APK dans les releases, Google Play bientôt ([publication](store/google-play.md))
- Mode d'emploi complet : [README.txt](README.txt)
- Langues : français, anglais, allemand (une langue = un fichier `renderer/lang/xx.js` ;
  `node tools/i18n-keys.js --missing xx` liste les textes à traduire)

Deadlock Stats n'est pas affilié à Valve.

## Développer

```
npm install
npm start          # lance l'overlay
npm run web        # construit le site dans docs/ et l'ouvre sur http://localhost:5178
npm run dist       # construit l'installateur (non signé) dans dist/
npm run android    # appli Android : APK + AAB signés dans dist/ (JDK 21 + Android SDK)
npm test           # tests e2e : overlay (Electron), site (Edge) et téléphone, avec une API simulée
```

## Publier une version

1. Change `version` dans `package.json`, puis commit.
2. Crée et pousse un tag `vX.Y.Z` (le même numéro).
3. GitHub Actions construit l'installateur, l'envoie à SignPath pour signature
   (approbation manuelle dans SignPath), puis crée la release avec l'installateur signé.

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

Only the Windows installer built by GitHub Actions from this repository's source code is signed.
Every signing request is approved manually.

Team roles:

- Committers and reviewers: [thegosth2014](https://github.com/thegosth2014)
- Approvers: [thegosth2014](https://github.com/thegosth2014)

## Privacy policy

This program will not transfer any information to other networked systems unless specifically
requested by the user or the person installing or operating it.

When you use it, Deadlock Stats sends the searches you make (player names, Steam IDs, match IDs,
heroes) to the public API [deadlock-api.com](https://deadlock-api.com) to display statistics.
Screen reading (hero portraits) happens entirely on your computer: no screenshot is sent anywhere.
Settings are stored locally in `%APPDATA%\Deadlock Stats\settings.json` (Windows) or in the app's storage (Android, web).
Full policy (French): https://thegosth2014.github.io/deadlock-stats/confidentialite.html

## Du même auteur

[Deadlock Mod Manager](https://github.com/thegosth2014/deadlock-mod-manager) : gestionnaire de mods Deadlock, installe les mods GameBanana en un clic ([site](https://thegosth2014.github.io/deadlock-mod-manager/)).

## Licence

[MIT](LICENSE)
