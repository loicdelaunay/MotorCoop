# MotorCoop

Jeu de moto en 2D pour deux pilotes, dans le navigateur : trois mondes industriels à traverser ensemble, tantôt en s'entraidant, tantôt en se tirant la bourre. On joue en ligne avec un code à 4 lettres, à deux sur le même écran, ou seul contre un fantôme sur les courses.

Le jeu vit sur https://loicdelaunay.com/moto-coop.

## Essayer en développement

Il faut Node 22 (20 au minimum).

```sh
npm ci
npm run dev
```

Ouvre http://localhost:5173. Le serveur et la page se rechargent à chaque modification.

Pour jouer avec un téléphone du même réseau : `npm run dev -- --host`, puis l'adresse « Network » affichée. La webcam demande HTTPS, elle ne marche donc que sur `localhost` ou sur le site.

| Commande | Effet |
|---|---|
| `npm run dev` | serveur et client, rechargés à chaque modification |
| `npm run build` | vérifie les types, construit `dist/client` et `dist/server`, compresse les fichiers |
| `npm start` | lance le jeu construit sur http://127.0.0.1:8787/moto-coop/ |
| `npm test` | tests : physique, réseau, serveur, niveaux |
| `npm run typecheck` | vérifie les types |
| `npm run solve docks-1` | le bot prouve qu'un niveau est faisable et enregistre la preuve |
| `npm run solve -- --check` | rejoue toutes les preuves et dit lesquelles ne tiennent plus |
| `npm run difficulty docks-1` | un joueur moyen simulé joue le niveau dix fois : chutes et temps par section |
| `npm run preview:levels docks-1` | dessine un niveau dans `tools/out/levels/` |

## Mettre en ligne

Sur le serveur, en root, pour installer comme pour mettre à jour :

```sh
curl -fsSL https://raw.githubusercontent.com/loicdelaunay/MotorCoop/claude/dreamy-ride-df2ua7/deploy/setup.sh | bash
```

Un seul processus Node tourne derrière le nginx déjà en place, sans Docker. Le script construit le jeu, ajoute une ligne à la configuration du site, vérifie que tout répond, et revient en arrière si la nouvelle version ne démarre pas.

[deploy/install.md](deploy/install.md) dit ce qu'il écrit et où, donne les réglages, les pannes courantes, la désinstallation, et la voie manuelle avec `deploy/pack.sh` et pm2.

## Commandes de jeu

| Action | Joueur 1 | Joueur 2 | Manette |
|---|---|---|---|
| Gaz | ↑ | W (Z en AZERTY) | RT ou A |
| Frein, puis marche arrière | ↓ | S | LT |
| Se pencher en arrière, en avant | ← → | A D (Q D en AZERTY) | stick gauche ou croix ← → |
| Réapparaître | Entrée | R | B ou X |
| Klaxon | Effacer | F | Y |
| Émotes | 1 à 6 du pavé numérique | 1 à 6 | croix ↑ ↓, seule ou avec LB / RB |
| Menu | Échap | Échap | Start |

- Seul ou en ligne, les deux jeux de touches pilotent ta moto. Ils se changent dans les réglages.
- Avec une seule manette, elle va au joueur 2 et le clavier au joueur 1. Le menu pause permet d'échanger.
- Sur téléphone et tablette, les boutons s'affichent à l'écran, en paysage.
- Réapparaître ramène au dernier checkpoint et compte une faute. Dans un niveau à deux, garder la touche appuyée 1,2 s remet toute la section en place.

## Structure

```
src/shared/     simulation, niveaux, contrats : le même code dans le navigateur et sur le serveur
src/client/     écrans (Preact), rendu (PixiJS), son, entrées, réseau, visage
src/server/     fichiers statiques, salons WebSocket, classement vérifié
tools/          bot, mesure de difficulté, aperçus de niveaux, génération des images et musiques, scripts de build
tests/          tests vitest ; tests/proofs contient les parties du bot
deploy/         installation en une commande, nginx, systemd, pm2, archive, guide
public/         polices, images, musiques, modèles de reconnaissance
```

[docs/DESIGN.md](docs/DESIGN.md) décrit les décisions, l'identité visuelle et les contrats entre modules.

Trois idées suffisent pour s'y retrouver :

- **La simulation est déterministe.** Mêmes entrées, même partie au bit près, sur toutes les machines. Le réseau n'échange donc que les entrées des joueurs, et chaque navigateur calcule tout.
- **Le serveur ne croit pas les temps annoncés.** Il reçoit les entrées, rejoue la partie et chronomètre lui-même. Une course de plus de dix minutes, ou une partie à deux de plus de trente, n'entre pas au classement.
- **Un chrono vaut pour une version exacte du niveau.** Retoucher une piste change son empreinte et ouvre un classement neuf.

## Ajouter ou retoucher un niveau

1. Écris le niveau dans `src/shared/levels/docks.ts`, `foundry.ts` ou `skyline.ts`. `Builder` (dans `builder.ts`) sert de crayon : `pen(x, y, matière).flat(12).kicker(5, 16)…`. Les limites de saut et de marche mesurées sont dans `docs/DESIGN.md`.
2. Ajoute-le à la liste exportée en bas du fichier. L'ordre de la liste est l'ordre de la campagne.
3. Regarde-le : `npm run preview:levels docks-1`.
4. Prouve qu'il est faisable : `npm run solve docks-1`. Un niveau à deux a besoin d'un plan dans `tools/plans-docks.ts` (ou `-foundry`, `-skyline`) : qui fait quoi, dans quel ordre.
5. Mesure sa difficulté : `npm run difficulty docks-1`. Une section où le joueur moyen tombe bien plus souvent qu'ailleurs mérite d'être adoucie.
6. Lance `npm test`.

La preuve est une partie enregistrée dans `tests/proofs/`, que les tests rejouent. La recherche prend en général une à deux minutes par moto, parfois dix sur une course difficile. À deux, elle retient chaque étape du plan réussie : si elle échoue ou si tu l'arrêtes, corrige le niveau ou le plan et relance la même commande, elle reprend à la dernière étape qui tient encore.

| Option | Effet |
|---|---|
| `npm run solve docks-1 -- --bike puce` | une seule moto ; les preuves des autres restent si elles tiennent toujours |
| `npm run solve docks-1 -- --beam 40` | cherche plus large (14 par défaut), donc plus lentement |
| `npm run solve docks-1 -- --resign` | après une retouche sans effet sur la course (texte, décor solide hors du passage) : met l'empreinte à jour si la preuve se rejoue au tick près |

Le `--` est nécessaire : sans lui, npm garde les options pour lui.

Une modification de la physique (`src/shared/sim`, `bikes.ts`) demande d'augmenter `SIM_VERSION` dans `src/shared/api.ts` et de relancer `npm run solve`, qui refait alors tous les niveaux.

## Régénérer les images et les musiques

Le jeu fonctionne sans elles : tout a un repli dessiné ou synthétisé par le code. Les fichiers livrés sont dans `public/assets/`, il n'y a rien à faire pour jouer.

`tools/assets/vertex.mjs` les génère sur Vertex AI. **C'est payant** : le script tient un registre des dépenses estimées et s'arrête à un plafond.

```sh
export GCP_PROJECT=mon-projet GCS_BUCKET=mon-bucket GCP_TOKEN=$(gcloud auth print-access-token)
node tools/assets/vertex.mjs test      # une image, pour vérifier l'accès
node tools/assets/vertex.mjs submit    # lance les images ; puis status, puis fetch
node tools/assets/vertex.mjs music
node tools/assets/process.mjs sheet    # planches pour comparer les variantes
node tools/assets/process.mjs          # recadre et écrit public/assets et son manifeste
```

La dernière étape utilise `ffmpeg` pour les musiques. Les descriptions sont dans `tools/assets/catalog.mjs`, le choix des variantes dans `tools/assets/picks.json`.

## Vie privée

- **Webcam** : la photo est traitée dans le navigateur, par des modèles servis par le jeu lui-même. Elle reste dans le navigateur et n'est envoyée qu'au coéquipier, pendant la partie. Si la connexion directe échoue, elle traverse le serveur sans y être enregistrée.
- **Classement** : le serveur garde le pseudo, la moto, le temps, les fautes, la date et les entrées de la partie. Tout cela est public. Un pseudo n'a pas besoin d'être un vrai nom.
- **Adresses IP** : utilisées en mémoire pour limiter les abus, jamais écrites par le jeu. nginx a son propre journal d'accès, réglé par l'hébergeur.
- **Partie en ligne** : la connexion directe révèle ton adresse IP au coéquipier, comme tout appel vidéo. Pour l'établir, le navigateur interroge un serveur STUN, celui de Google par défaut (variable `STUN_URLS`).
- **Aucun cookie, aucune mesure d'audience.** Progression et réglages restent dans le navigateur.

## Licences

Les polices Big Shoulders Stencil et Sofia Sans Semi Condensed sont sous licence SIL OFL.
