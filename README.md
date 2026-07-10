# TITANATURE — Gestion de stock

Application de gestion de stock (scanner de codes-barres, facturation/caisse,
inventaire) avec deux espaces : **Administrateur** (accès complet) et
**Utilisateur** (fonctions du quotidien uniquement). Le même code source sert
de base à trois cibles :

- **Web** (`web/`) — l'application elle-même, en HTML/CSS/JS, sans dépendance
  réseau (polices, jsbarcode, xlsx et le scanner caméra de secours sont tous
  embarqués localement).
- **Windows** (`electron/`) — l'app web empaquetée avec [Electron](https://www.electronjs.org/)
  en `.exe` installable.
- **Android** (`android/`) — l'app web empaquetée avec [Capacitor](https://capacitorjs.com/)
  en `.apk`.

## Espaces Administrateur / Utilisateur

Au premier lancement, un compte administrateur par défaut est créé :

- Identifiant : `admin`
- Mot de passe : `admin123` (changement obligatoire à la première connexion)

| Fonction | Administrateur | Utilisateur |
|---|---|---|
| Scanner — recherche d'article | ✅ | ✅ |
| Scanner — créer / modifier / supprimer un article, ajuster le stock | ✅ | ❌ |
| Facturation — vente, ticket de caisse, annulation de vente | ✅ | ✅ |
| Inventaire — consultation, recherche, filtres | ✅ | ✅ (lecture seule) |
| Inventaire — import/export Excel, sauvegarde automatique | ✅ | ❌ |
| Comptes — créer/supprimer des comptes, réinitialiser un mot de passe | ✅ | ❌ |

L'administrateur crée les comptes utilisateurs depuis l'onglet **Comptes**
(rôle *Administrateur* ou *Utilisateur* au choix). Chaque personne se
connecte avec son propre compte ; la session se termine à la fermeture de
l'application (redémarrage = nouvelle connexion).

Le ticket de caisse affiche désormais **« À bientôt »** (au lieu de « Merci
de votre visite »).

## Stockage des données

Les données (catalogue, ventes, comptes) sont stockées **localement sur
l'appareil** via IndexedDB — il n'y a pas de serveur ni de synchronisation
entre appareils. Sur PC, l'export Excel et la sauvegarde automatique
permettent de garder une copie externe des données.

---

## Obtenir le .exe et l'.apk sans rien installer (recommandé)

Le dépôt contient un workflow GitHub Actions (`.github/workflows/build.yml`)
qui compile automatiquement les deux applications sur les serveurs de
GitHub (qui ont un accès internet complet, contrairement à cet
environnement de développement).

1. Sur GitHub, ouvrir l'onglet **Actions** du dépôt.
2. Cliquer sur le workflow **« Build TITANATURE (Windows + Android) »**.
3. Cliquer sur **« Run workflow »** (bouton à droite), choisir la branche
   `claude/apk-windows-user-admin-9gjiin` (ou `main` une fois la branche
   fusionnée), puis **Run workflow**.
4. Attendre la fin (≈ 5-10 minutes). Deux jobs tournent en parallèle :
   *build-windows* et *build-android*.
5. Une fois le run terminé (coche verte), l'ouvrir : en bas de la page se
   trouvent les fichiers téléchargeables, sous **Artifacts** :
   - **TITANATURE-Windows** → contient l'installeur `.exe` et une version
     portable.
   - **TITANATURE-Android** → contient le fichier `.apk` à installer sur le
     téléphone (autoriser « Installer des applications inconnues » lors de
     la première installation).

Le workflow se relance aussi automatiquement à chaque nouveau commit sur la
branche. L'APK produit ainsi est un APK de test (« debug »), parfaitement
installable et fonctionnel pour un usage interne ; pour publier sur le
Play Store, il faudrait en plus signer l'app avec une clé de production
(étape non nécessaire pour un usage privé/entreprise).

## Construire soi-même (alternative, si vous avez déjà les outils)

### 1. Lancer l'app web (test rapide, tout OS)

```bash
cd web
python3 -m http.server 8080
# puis ouvrir http://localhost:8080 dans un navigateur
```

### 2. Construire l'application Windows (.exe)

> Nécessite Node.js 18+ et un accès internet (Electron télécharge son
> binaire depuis GitHub lors du premier `npm install`).

```bash
npm install
npm run dist:win
```

Le résultat (installeur NSIS + version portable) est généré dans
`dist-electron/`. Pour tester sans construire d'installeur :

```bash
npm start
```

### 3. Construire l'application Android (.apk)

> Nécessite [Android Studio](https://developer.android.com/studio) (ou le
> SDK en ligne de commande) avec le SDK Android installé, et un accès
> internet pour que Gradle télécharge les dépendances la première fois.

```bash
npm install
npx cap sync android
```

Puis, au choix :

- **Via Android Studio** : `npx cap open android`, puis *Build ▸ Generate
  Signed App Bundle / APK*.
- **En ligne de commande** :
  ```bash
  cd android
  ./gradlew assembleDebug      # APK de test (non signé)
  ./gradlew assembleRelease    # APK de production (à signer)
  ```

L'APK généré se trouve dans `android/app/build/outputs/apk/`.

### Limite connue sur mobile

L'export/import Excel et la sauvegarde automatique par dossier sont conçus
pour un usage bureautique (Chrome/Edge ou l'app Windows) et sont réservés à
l'administrateur ; sur Android, privilégiez le PC pour ces opérations. Le
scanner caméra et la facturation fonctionnent pleinement sur mobile.

---

## Pourquoi la compilation n'a pas été faite automatiquement ici

Cette session de développement s'exécute dans un environnement isolé dont
l'accès réseau est limité au dépôt Git du projet. Electron télécharge son
binaire depuis les *releases* GitHub du projet `electron/electron`, et le
SDK Android depuis les serveurs de Google — les deux sont hors du périmètre
réseau autorisé ici. Le code, la configuration de build (`package.json`,
`electron-builder`, `capacitor.config.json`, le projet Android natif complet
avec icônes) sont entièrement prêts : il suffit de lancer les commandes
ci-dessus sur une machine avec un accès internet normal, ou dans une CI
(GitHub Actions, par exemple) pour obtenir les binaires `.exe` et `.apk`.

## Structure du projet

```
web/                  Application (HTML/CSS/JS), source commune aux 3 cibles
  index.html
  css/style.css
  js/db.js             Stockage local (IndexedDB)
  js/auth.js           Comptes, rôles, mots de passe (PBKDF2)
  js/ui-auth.js         Écran de connexion, gestion des comptes
  js/app.js            Logique métier (scanner, facturation, inventaire)
  js/vendor/           jsbarcode, xlsx, quagga (copies locales)
  assets/              Icônes, polices locales
electron/main.js       Point d'entrée de l'app Windows
android/                Projet natif Android (généré par Capacitor)
capacitor.config.json  Configuration Capacitor
build/icon.ico          Icône Windows
scripts/                Scripts utilitaires (génération d'icônes, tests)
```
