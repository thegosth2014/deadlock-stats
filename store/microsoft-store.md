# Publier Deadlock Stats sur le Microsoft Store

Le Store signe l'appli lui-même : les personnes qui l'installent depuis le Store n'ont plus
l'écran « Windows a protégé votre ordinateur ». Le compte développeur individuel est gratuit.

## 1. Créer le compte (à faire une seule fois)

1. Va sur https://storedeveloper.microsoft.com et choisis **Individuel**.
2. Connecte-toi avec ton **compte Microsoft personnel** (pas un compte pro / école).
3. Microsoft vérifie ton identité (pièce d'identité + selfie). Ça peut prendre quelques jours.

## 2. Réserver le nom et récupérer l'identité du paquet

1. Dans Partner Center : **Applications et jeux > Nouveau produit > Application MSIX ou PWA**.
2. Réserve le nom **Deadlock Stats**. S'il est refusé, essaie par exemple « Deadlock Stats Overlay ».
3. Ouvre **Gestion des produits > Identité du produit** et recopie ces trois valeurs dans
   `store/microsoft-store.json` (ou envoie-les-moi) :
   - `Package/Identity/Name` → `identityName`
   - `Package/Identity/Publisher` (commence par `CN=`) → `publisher`
   - `Package/Properties/PublisherDisplayName` → `publisherDisplayName`

Ces valeurs ne sont pas secrètes : elles sont visibles dans tout paquet publié.

## 3. Construire le paquet

Sur ce PC, Windows (build Insider 26300) refuse de lancer l'outil Microsoft `makeappx.exe`
(erreur « configuration côte-à-côte incorrecte »). Le paquet est donc construit par GitHub :

1. Pousse `store/microsoft-store.json` rempli sur `main`.
2. GitHub > **Actions > Microsoft Store > Run workflow** (il se lance aussi à chaque tag `vX.Y.Z`).
3. Télécharge l'artefact **microsoft-store** : il contient `Deadlock-Stats-<version>.appx`.

Sur un PC où `makeappx` fonctionne : `npm run store` → `dist/Deadlock-Stats-<version>.appx`.
Tant que `store/microsoft-store.json` est vide, ce paquet est un paquet de TEST (refusé par le Store).

## 4. Remplir la soumission

- **Tarification et disponibilité** : gratuit, tous les marchés.
- **Propriétés** : catégorie *Utilitaires et outils* (ou *Jeux > Outils*). URL de confidentialité :
  https://thegosth2014.github.io/deadlock-stats/confidentialite.html
- **Classification par âge** : remplis le questionnaire (pas de contenu choquant, pas d'achat, pas de chat).
- **Paquets** : envoie le `.appx`.
- **Fiche du Store** (français, anglais, allemand) : description, au moins une capture d'écran
  1366×768 ou plus. Mets dans la description : « Deadlock Stats n'est pas affilié à Valve. »
- **Options de soumission > Capacités restreintes** : le paquet déclare `runFullTrust` (appli de bureau
  Electron). Justification à coller :
  > Deadlock Stats is an Electron desktop app packaged as MSIX. It needs runFullTrust to show an
  > always-on-top overlay window, register a global hotkey and detect whether the game is running.
  > It never reads or modifies the game's memory or files.

La certification prend en général 1 à 3 jours ouvrés.

## 5. Mises à jour

Chaque nouvelle version : monter `version` dans `package.json`, pousser le tag `vX.Y.Z`, récupérer le
`.appx` de l'action **Microsoft Store**, puis créer une nouvelle soumission dans Partner Center avec ce
paquet. Les utilisateurs du Store reçoivent la mise à jour automatiquement (le bandeau « Nouvelle
version » de GitHub est désactivé dans la version Store).
