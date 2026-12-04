# Publier Deadlock Stats sur Google Play

Tout ce qu'il faut pour la fiche est prêt dans ce dépôt. Les étapes ci-dessous se font dans
la [Play Console](https://play.google.com/console), avec ton compte Google : personne ne peut
les faire à ta place (paiement, pièce d'identité, signature des conditions).

## 1. Créer le compte développeur (une seule fois)

1. Va sur https://play.google.com/console/signup et choisis **Compte personnel**.
2. Paie les frais d'inscription (25 $, une fois).
3. Vérifie ton identité (pièce d'identité) et ton numéro de téléphone. Google peut mettre
   quelques jours à valider.
4. Il faut aussi prouver que tu as un appareil Android : installe l'appli **Play Console**
   sur ton téléphone et connecte-toi avec le même compte.

## 2. Créer l'appli

Play Console → **Créer une application** :

| Champ | Valeur |
|---|---|
| Nom de l'application | Deadlock Stats |
| Langue par défaut | Français (France) – fr-FR |
| Application ou jeu | Application |
| Gratuite ou payante | Gratuite |

Coche les déclarations (règles du programme pour les développeurs, lois sur l'exportation).

## 3. Fiche du Play Store (Croissance → Fiche principale)

**Nom (30 caractères max)**

```
Deadlock Stats
```

**Description courte (80 caractères max)**

```
Profils joueurs, tier list des héros et meilleurs builds pour Deadlock.
```

**Description complète**

```
Deadlock Stats réunit toutes les stats de Deadlock dans ta poche.

PROFIL JOUEUR
• Cherche n'importe quel joueur par pseudo Steam, SteamID ou lien de profil.
• Rang, winrate et KDA sur les derniers matchs, héros les plus joués.
• Historique complet : touche un match pour voir les 12 joueurs, leurs K/D/A, leurs âmes et leurs items.
• Tes 12 derniers profils consultés restent à portée de main.

TIER LIST DES HÉROS
• Winrate, pickrate et KDA de chaque héros, classés de S à D.
• Filtre par rang minimum et sur 7, 14 ou 30 jours.

BUILDS ET CONSEILLER
• Les items les plus achetés et ceux qui gagnent le plus, pour chaque héros.
• Choisis les héros adverses : le conseiller propose les items qui marchent le mieux contre eux.
• Touche un item pour voir sa fiche : prix, tier, effet actif ou passif, statistiques.

LIVE
• Suis la partie en cours d'un joueur, avec le rang et le winrate de chacun.

Gratuit, sans publicité, sans compte. Les données viennent de l'API communautaire deadlock-api.com.
Deadlock Stats est un projet de fan, open source (MIT), et n'est pas affilié à Valve.
```

**Éléments graphiques** (dans `assets/mobile/`) :

| Élément | Fichier |
|---|---|
| Icône de l'application (512 × 512) | `play-icon-512.png` |
| Image de présentation (1024 × 500) | `play-feature-1024x500.png` |
| Captures d'écran du téléphone (2 à 8) | `store/1-tier-list.png`, `store/2-builds.png`, `store/3-fiche-item.png`, `store/4-joueur.png` |

Pour refaire les captures avec les données du jour : `npm run build:app` puis `node tools/store-shots.js`.

## 4. Contenu de l'appli (Règles → Contenu de l'application)

- **Règles de confidentialité** : `https://thegosth2014.github.io/deadlock-stats/confidentialite.html`
- **Accès à l'application** : toutes les fonctionnalités sont disponibles sans restriction (pas de compte).
- **Annonces** : non, l'appli ne contient pas d'annonces.
- **Classification du contenu** : remplis le questionnaire IARC, catégorie « Référence, actualités ou
  éducation » ou « Utilitaire ». Aucune violence, aucun contenu généré par les utilisateurs, pas d'achat.
- **Public cible** : 13 ans et plus (pas destinée aux enfants).
- **Appli d'actualités** : non.
- **Sécurité des données** (ma proposition, à vérifier avant d'envoyer, c'est ta déclaration) :
  - Le développeur ne collecte aucune donnée et l'appli n'a ni compte, ni publicité, ni outil de mesure.
  - Mais les recherches (pseudo ou SteamID tapés) sont envoyées à deadlock-api.com pour obtenir les stats.
    Au sens de Google, c'est une donnée « collectée » : déclare
    **Activité dans l'appli → Historique des recherches dans l'appli**, *collectée*, *non partagée*,
    *traitée de façon éphémère : non*, *obligatoire* (sans elle l'appli ne peut rien afficher),
    finalité **Fonctionnalité de l'appli**.
  - Données chiffrées en transit : **oui** (HTTPS uniquement).
  - Possibilité de demander la suppression : l'historique est seulement sur le téléphone ; indique que
    l'utilisateur peut l'effacer dans l'appli (« Tout effacer ») ou en désinstallant.

## 5. Signature

Choisis **Signature d'application Play** (proposée par défaut) : Google garde la clé finale.
Le fichier `.aab` est signé avec ta **clé d'envoi** :

- `%USERPROFILE%\.deadlock-stats\upload-keystore.jks` et son mot de passe dans
  `%USERPROFILE%\.deadlock-stats\keystore.properties`.
- **Sauvegarde ces deux fichiers** (clé USB, gestionnaire de mots de passe). Si tu les perds, Google
  peut réinitialiser la clé d'envoi, mais ça prend quelques jours.
- Ils ne sont jamais envoyés sur GitHub (`.gitignore`).
- Empreinte SHA-256 du certificat d'envoi :
  `04:64:22:F5:13:6D:0E:EC:59:06:BA:49:A8:1F:2A:FF:52:15:09:68:6E:B3:7A:65:27:A0:8A:6A:80:AC:BF:B4`

## 6. Test fermé obligatoire (nouveaux comptes personnels)

Pour un compte personnel créé récemment, Google exige un **test fermé avec au moins 12 testeurs
inscrits pendant 14 jours d'affilée** avant d'autoriser la publication pour tout le monde.

1. **Tests → Test fermé → Créer un canal**, ajoute une liste d'adresses Gmail (12 minimum : amis,
   joueurs de ton Discord…).
2. **Créer une release**, envoie `dist/Deadlock-Stats-X.Y.Z.aab`, note de version en français.
3. Envoie aux testeurs le lien d'inscription ; ils doivent accepter puis installer l'appli et la
   garder 14 jours.
4. Après 14 jours : **Tableau de bord → Demander l'accès à la production**, réponds au questionnaire
   sur le test, puis crée la release de **Production**.

Le premier examen par Google prend en général de quelques heures à quelques jours.

## 7. Une fois en ligne

Reconstruis le site avec le lien Google Play pour que le bouton « Disponible sur Google Play » apparaisse :

```
$env:DEADSTATS_PLAY_URL = 'https://play.google.com/store/apps/details?id=io.github.thegosth2014.deadlockstats'
npm run build:web
```

## Nouvelle version de l'appli Android

1. Change `version` dans `package.json` (le `versionCode` Android en découle : 0.2.1 → 201).
2. `npm run android` → `dist/Deadlock-Stats-X.Y.Z.aab` (Google Play) et `.apk` (téléchargement direct).
3. Play Console → Production (ou Test fermé) → **Créer une release** → envoie le `.aab`.

## Points d'attention

- Les portraits des héros et les icônes des items viennent du jeu (via deadlock-api.com). C'est courant
  pour les applis de stats, mais Google peut retirer une appli si Valve se plaint. La description dit
  clairement que l'appli n'est pas affiliée à Valve.
- Identifiant de l'appli : `io.github.thegosth2014.deadlockstats`. Il ne pourra plus changer après
  la première publication.
