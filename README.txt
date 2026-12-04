DEADLOCK STATS
==============

Un overlay façon op.gg pour Deadlock : profil joueur, tier list des héros et builds.
Les données viennent de l'API communautaire deadlock-api.com (https://api.deadlock-api.com).


INSTALLATION
------------

Pour les joueurs : lance Deadlock-Stats-Setup-X.Y.Z.exe (dossier dist, ou téléchargement sur le site).

Pour développer :
  1. Installe Node.js LTS (https://nodejs.org).
  2. Dans ce dossier, lance :

       npm install
       npm start


UTILISATION
-----------

  - Ctrl+Shift+D : afficher ou masquer l'overlay.
  - Déplace la fenêtre en la tirant par la barre du haut. Le curseur règle l'opacité.
  - Le jeu doit être en plein écran fenêtré (borderless). En plein écran exclusif,
    Windows n'affiche aucune fenêtre par-dessus le jeu.

Onglets
  - Joueur : recherche par pseudo Steam, SteamID64, [U:1:xxx] ou lien de profil.
    Affiche le rang, le winrate et le KDA sur les 20 derniers matchs, les héros les
    plus joués et l'historique. Clic dans la barre de recherche vide : les 12 derniers
    profils consultés (× pour en retirer un, « Tout effacer »).
  - Clic sur l'icône d'un item (partout) : sa fiche, avec type, tier, prix, effet actif ou
    passif et statistiques. Échap ou clic à côté pour fermer.
  - Joueur, puis clic sur un match : les 12 joueurs du match, avec rang, K/D/A, âmes
    et items finaux. Clique sur un pseudo pour ouvrir son profil.
  - Live : la partie en cours d'un joueur, avec pour chacun son rang, son winrate global
    et ses stats sur le héros joué. L'API ne voit que les ~200 parties les plus suivies.
  - Héros : winrate, pickrate et KDA de chaque héros, filtrables par rang minimum et
    par période, avec un tier de S à D.
  - Builds : items les plus achetés et les plus performants pour un héros, et les builds
    les plus aimés de la semaine. L'ID de build se cherche en jeu.
  - Paramètres (roue dentée), enregistrés dans %APPDATA%\Deadlock Stats\settings.json :
      * ton compte ;
      * raccourci, opacité, premier plan ;
      * façon de cacher l'overlay : masquer, réduire à la barre, ou mode fantôme
        (transparent, les clics passent au jeu), avec masquage auto quand tu cliques
        dans le jeu ;
      * langue de l'interface (français, anglais, allemand ; automatique selon Windows),
      * langue des noms et des builds, période et rang par défaut, nombre de matchs,
        rafraîchissement du direct.

Connexion au jeu (locale)
  - Le compte Steam connecté sur ce PC est détecté tout seul (registre Steam, ou
    loginusers.vdf si Steam est fermé). Pas besoin de saisir ton ID.
  - L'app vérifie toutes les 5 s si deadlock.exe tourne. Au lancement du jeu, l'overlay
    s'affiche et cherche ta partie. À la fin, il ouvre le récap des 12 joueurs dès que
    le match arrive dans l'API, ce qui prend quelques minutes.
  - Limite : Deadlock n'expose aucune donnée de partie en local (pas de Game State
    Integration). La liste des joueurs vient donc toujours de deadlock-api.com, qui ne
    voit que les ~200 parties les plus suivies.

Lecture de l'écran (adversaires)
  - Deadlock Stats reconnaît les portraits des héros dans la barre du haut du jeu, à partir
    d'une capture d'écran comme celle d'OBS. Rien n'est lu dans la mémoire du jeu.
  - Calibration (une seule fois) : en pleine partie, Paramètres > « Calibrer », puis
    retourne dans le jeu. Au bout de 5 s, une capture s'ouvre : encadre les 6 portraits
    adverses, et les 6 alliés si tu veux, vérifie les noms reconnus, puis clique sur
    Enregistrer.
  - Au début de chaque partie : une capture toutes les 6 s jusqu'à reconnaître les
    adversaires (même résultat deux fois de suite). Les héros sont alors retenus et plus
    aucune capture n'est prise jusqu'à la partie suivante (fin de partie détectée, jeu
    relancé, ou bouton « Relire l'écran »). Une capture prend environ 0,1 s et la
    reconnaissance environ 20 ms. L'app tourne en priorité basse et l'overlay est exclu
    de la capture.
  - Au lancement du jeu, l'overlay passe sur l'onglet Live. Dès que les adversaires sont
    connus (lecture de l'écran ou API), le build conseillé de la partie s'affiche en haut
    de cet onglet. Ton héros est deviné parmi les alliés d'après ton historique, et tu
    peux le changer dans la liste.
  - Le jeu doit être en plein écran fenêtré.

Mises à jour
  - Au démarrage puis toutes les 6 h, l'appli regarde la dernière release GitHub. Si une
    version plus récente existe, un bandeau la propose : Télécharger (ouvre l'installateur
    dans le navigateur), Ignorer (ne plus proposer cette version) ou ✕ (jusqu'au prochain
    démarrage). Paramètres > « Vérifier les mises à jour » pour vérifier à la main.
  - Seules les versions 0.2.1 et suivantes le font : depuis 0.1.0 ou 0.2.0, télécharge une
    fois la nouvelle version sur le site.

Zone de notification
  - L'icône « D » près de l'horloge : un clic affiche ou cache l'overlay, un clic droit
    ouvre le menu (partie en cours, paramètres, quitter).
  - Dans les paramètres : le bouton X range l'overlay près de l'horloge au lieu de le
    fermer, bouton dans la barre des tâches ou non, démarrage réduit.


SITE WEB
--------

Le site reprend l'interface de l'overlay : Joueur, Live, Héros, Builds et conseiller, et
une partie des paramètres. Il n'a ni détection de partie ni lecture de l'écran. Il propose
aussi de télécharger l'appli Windows.

Pour l'essayer en local :

    npm run web

Cette commande construit le site dans le dossier docs puis l'ouvre sur
http://localhost:5178. GitHub Pages sert ce dossier docs (branche main).

  - Le site partage renderer/index.html, app.js et styles.css avec l'appli : toute
    amélioration de l'overlay arrive aussi sur le site au prochain « npm run build:web ».
  - web/dl-web.js remplace preload.js : les appels vont directement à deadlock-api.com
    et les paramètres restent dans le navigateur.
  - Les éléments marqués data-desktop dans renderer/index.html sont cachés sur le site.
  - L'installateur du dossier dist est copié dans docs/download s'il existe et que
    DEADSTATS_DOWNLOAD_URL n'est pas défini.

En ligne (GitHub Pages)
  - Site : https://thegosth2014.github.io/deadlock-stats/ (dépôt thegosth2014/deadlock-stats,
    dossier docs de la branche main).
  - Le bouton Télécharger pointe vers la dernière release GitHub du dépôt.
  - Pour mettre le site à jour, reconstruis-le avec l'adresse de la release, puis commit et push :

      $env:DEADSTATS_DOWNLOAD_URL = 'https://github.com/thegosth2014/deadlock-stats/releases/latest/download/Deadlock-Stats-Setup-0.3.0.exe'
      npm run build:web

  - Nouvelle version de l'appli (signée par SignPath) : change « version » dans
    package.json, commit, puis pousse un tag vX.Y.Z. GitHub Actions
    (.github/workflows/release.yml) construit l'installateur, le fait signer, et crée
    la release. Change aussi le nom du fichier dans DEADSTATS_DOWNLOAD_URL.


SUR TÉLÉPHONE
-------------

  - Le site est installable comme une appli (PWA) : sur Android, bouton « Installer
    l'appli » ou menu ⋮ > « Installer l'application » ; sur iPhone, Safari > Partager >
    « Sur l'écran d'accueil ». Il s'ouvre ensuite même sans réseau (web/sw.js).
  - Appli Android (dossier android, faite avec Capacitor) : la même interface que le site,
    en plein écran, sans les pages de présentation (npm run build:app la construit dans
    mobile-www). L'APK est en téléchargement sur le site, et le .aab va sur Google Play.
  - Construire l'appli Android : JDK 21 et Android SDK installés, puis

        npm run android

    ce qui donne dist\Deadlock-Stats-X.Y.Z.apk et dist\Deadlock-Stats-X.Y.Z.aab, signés avec la clé
    d'envoi de %USERPROFILE%\.deadlock-stats (jamais dans le dépôt : à sauvegarder).
  - Publication sur Google Play, textes de la fiche et captures : store\google-play.md.
  - Site avec les liens téléphone :

        $env:DEADSTATS_APK_URL = 'https://github.com/thegosth2014/deadlock-stats/releases/download/vX.Y.Z/Deadlock-Stats-X.Y.Z.apk'
        $env:DEADSTATS_PLAY_URL = 'https://play.google.com/store/apps/details?id=io.github.thegosth2014.deadlockstats'
        npm run build:web


STRUCTURE
---------

  main.js        fenêtre overlay (sans bordure, toujours au premier plan), raccourci
                 global, appels API avec cache et gestion du 429.
  preload.js     pont sécurisé entre l'interface et le processus principal.
  vision.js      lecture de l'écran (reconnaissance des portraits).
  renderer/      interface (HTML/CSS/JS), partagée avec le site.
  web/           habillage et pont du site web.
  build-web.js   construit le site dans docs/.
  docs/          site compilé, servi par GitHub Pages.
  serve-web.js   petit serveur local pour essayer le site.
  android/       appli Android (Capacitor), embarque mobile-www.
  store/         fiche Google Play et étapes de publication.
  tools/         icônes, captures de la fiche, build Android.
