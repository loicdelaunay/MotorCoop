# Installer MotorCoop sur le serveur

Résultat : le jeu répond sur https://loicdelaunay.com/moto-coop, derrière le nginx et le certificat déjà en place. Rien d'autre ne change sur le site.

## En une commande

Dans un terminal du serveur, en root (`sudo -i` si besoin) :

```sh
curl -fsSL https://raw.githubusercontent.com/loicdelaunay/MotorCoop/claude/dreamy-ride-df2ua7/deploy/setup.sh | bash
```

Il faut Linux avec systemd (x86_64 ou arm64), 1,5 Go de disque, 500 Mo de mémoire libre le temps de la construction, et nginx déjà en HTTPS : les navigateurs ne donnent accès à la webcam qu'en HTTPS.

Le script télécharge le jeu et son propre Node, construit le jeu, le lance, ajoute **une ligne** à la configuration nginx du site, puis vérifie la page, l'API et les WebSockets sur l'adresse publique.

| Ce qu'il écrit | Où |
|---|---|
| le jeu, son Node, les deux versions précédentes, une copie du fichier nginx d'origine | `/opt/motorcoop` |
| les classements | `/var/lib/motorcoop` |
| le service | `/etc/systemd/system/motorcoop.service` |
| les règles nginx du jeu | `/etc/nginx/snippets/moto-coop.conf` |
| une ligne `include` | le bloc `server` du domaine |
| deux utilisateurs système sans droits, l'un pour le jeu, l'autre pour la construction | `motorcoop`, `motorcoop-build` |

Il n'installe aucun paquet, ne touche ni au pare-feu, ni à un Node existant, ni aux autres sites. S'il échoue en route, il remet le service et nginx comme avant et dit quoi faire.

Quand il ne reconnaît pas la configuration web, il ne la modifie pas : il lance le jeu et affiche la ligne à coller et l'endroit. C'est le cas si aucun bloc nginx ne porte le nom du domaine, si plusieurs conviennent, ou si le site est géré par Docker, Caddy, Plesk, ISPConfig, CloudPanel ou un panneau du même genre. Une fois la ligne collée, relance la commande pour vérifier.

### Mettre à jour

La même commande. Les classements sont conservés, les salons ouverts sont fermés. Les pages déjà ouvertes chez les joueurs continuent de marcher : les fichiers des versions précédentes restent servis. Si la nouvelle version ne répond pas, la précédente est remise en service toute seule.

Un niveau dont la piste a changé repart avec un classement vide : l'ancien fichier reste dans `scores/`.

### Désinstaller

```sh
bash /opt/motorcoop/current/deploy/uninstall.sh           # garde les classements et les réglages
bash /opt/motorcoop/current/deploy/uninstall.sh --purge   # efface tout
```

### Autre branche, autre domaine

À placer juste avant `bash`, par exemple `… | MOTORCOOP_DOMAIN=exemple.fr bash`.

| Variable | Rôle |
|---|---|
| `MOTORCOOP_REF` | branche, étiquette ou commit à installer |
| `MOTORCOOP_DOMAIN` | domaine du site, retenu pour les mises à jour |

## Réglages

Une variable par ligne dans `/etc/motorcoop.env`, puis `systemctl restart motorcoop`. Avec pm2 : dans `~/apps/motorcoop-data/motorcoop.env`, puis `pm2 restart ~/apps/motorcoop/deploy/ecosystem.config.cjs --update-env`. Après un changement de `PORT`, relance la commande d'installation : elle accorde nginx.

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `8787`, ou le premier libre au-dessus | port d'écoute |
| `HOST` | `127.0.0.1` | adresse d'écoute |
| `BASE_PATH` | `/moto-coop` | préfixe public ; vide pour servir le jeu à la racine d'un domaine (installation à la main seulement) |
| `DATA_DIR` | `/var/lib/motorcoop` | classements et fantômes (à changer dans une installation à la main seulement) |
| `TRUST_PROXY` | `loopback` | nombre de proxys à croire pour lire l'adresse du joueur. Par défaut : un seul, s'il est sur la même machine. `2` si un autre proxy est devant nginx (Cloudflare est reconnu par le script), `0` pour aucun |
| `ALLOWED_ORIGINS` | le domaine du site | origines acceptées en plus du domaine qui sert le jeu, séparées par des virgules |
| `STUN_URLS` | `stun:stun.l.google.com:19302` | serveurs STUN annoncés aux joueurs, séparés par des virgules ; `none` pour aucun |
| `MAX_ROOMS` | `200` | nombre de salons ouverts en même temps |

## Sauvegarder

Tout est dans le dossier `DATA_DIR` : des fichiers JSON, copiables pendant que le jeu tourne.

## Retirer un pseudo ou un tricheur du classement

Pas besoin d'arrêter le jeu, il relit le fichier dès qu'il change. Remplace `Insulte` par le pseudo à retirer :

```sh
cd /var/lib/motorcoop            # ~/apps/motorcoop-data avec pm2
grep -n -B 4 -A 10 '"Insulte"' scores/*.json
```

1. Note l'`id` de la ligne, puis ouvre le fichier indiqué et retire le bloc entier, de `{` à `},`. S'il est le dernier de la liste, retire aussi la virgule qui le précède.
2. Efface son fantôme : `rm ghosts/<id>.json`.
3. Rouvre le classement dans le jeu. Si rien n'a changé, il manque ou il reste une virgule : le jeu garde alors l'ancien classement et le dit dans son journal.

Les 50 premiers temps sont affichés, 300 sont gardés : quand tu retires des lignes, les suivantes remontent toutes seules. Un même visiteur ne peut ajouter que douze lignes par jour à un niveau.

## En cas de problème

Le journal du jeu : `journalctl -u motorcoop -f`.

| Ce que tu vois | Cause et remède |
|---|---|
| « 502 Bad Gateway » | Le jeu ne tourne pas ou le port diffère. Regarde le journal, puis relance la commande d'installation. |
| Page sans style, fichiers en 404 | Les règles du jeu ne sont pas dans le bon bloc `server`, celui du port 443. |
| Le salon ne s'ouvre pas, le reste marche | La partie WebSocket manque : il faut la `location = /moto-coop/ws` du fichier fourni. Un proxy devant nginx doit aussi laisser passer les WebSockets. |
| La webcam ne marche pas | La page est ouverte en `http://`. |
| La caméra est refusée malgré HTTPS | Un `add_header Permissions-Policy` ou `Content-Security-Policy` est ajouté par le site. Garde la ligne `add_header` du fichier fourni : elle évite cet héritage. |
| La construction s'arrête sur « Killed » | La mémoire a manqué. Ajoute un fichier d'échange, ou construis le jeu sur ta machine (ci-dessous). |

## À la main

Pour un serveur sans systemd, trop petit pour construire le jeu, ou qui utilise déjà pm2. Il faut Node 20 ou plus récent sur le serveur (`node -v`).

### 1. Fabriquer l'archive, sur ta machine

```sh
npm ci
sh deploy/pack.sh
scp dist/motorcoop.tar.gz loicdelaunay.com:/tmp/
```

Elle contient le jeu construit, le serveur et `ws`, sa seule dépendance : pas de `npm install` à faire sur le serveur.

### 2. Lancer le jeu

Vérifie d'abord que le port est libre : `ss -ltn | grep 8787` ne doit rien afficher. Sinon, choisis-en un autre : `PORT` dans les [réglages](#réglages), avant de lancer le jeu, et 8787 à remplacer dans le fichier nginx.

**Avec pm2 :**

```sh
mkdir -p ~/apps && tar xzf /tmp/motorcoop.tar.gz -C ~/apps
cd ~/apps/motorcoop
pm2 start deploy/ecosystem.config.cjs && pm2 save
```

Si pm2 ne redémarre pas encore avec la machine, lance `pm2 startup` et suis ce qu'il affiche. Les classements sont dans `~/apps/motorcoop-data`, le journal dans `pm2 logs motorcoop`. Garde une seule instance : les salons vivent en mémoire.

**Avec systemd :**

```sh
sudo useradd --system --no-create-home --shell /usr/sbin/nologin motorcoop
sudo tar xzf /tmp/motorcoop.tar.gz --no-same-owner -C /opt
sudo cp /opt/motorcoop/deploy/motorcoop.service /etc/systemd/system/
command -v node    # si ce n'est pas /usr/bin/node, corrige la ligne ExecStart
sudo systemctl daemon-reload && sudo systemctl enable --now motorcoop
```

Contrôle : `curl http://127.0.0.1:8787/moto-coop/api/health` répond `{"ok":true`…

### 3. Brancher nginx

```sh
sudo mkdir -p /etc/nginx/snippets
sudo cp ~/apps/motorcoop/deploy/nginx-moto-coop.conf /etc/nginx/snippets/moto-coop.conf    # /opt/motorcoop avec systemd
```

Dans le fichier du site, souvent dans `/etc/nginx/sites-available/`, ajoute une ligne au bloc `server` qui écoute en 443 :

```nginx
server {
    listen 443 ssl;
    server_name loicdelaunay.com;
    # … ce qui existe déjà …

    include snippets/moto-coop.conf;
}
```

```sh
sudo nginx -t && sudo systemctl reload nginx
```

### Mettre à jour, désinstaller

Pour mettre à jour, refais l'archive et copie-la, puis, avec pm2 :

```sh
cd ~/apps                                                  # /opt avec systemd, et « sudo » devant chaque commande
rm -rf motorcoop/dist.old && mv motorcoop/dist motorcoop/dist.old
tar xzf /tmp/motorcoop.tar.gz                              # ajoute --no-same-owner avec systemd
cp -n motorcoop/dist.old/client/assets/*-????????.* motorcoop/dist/client/assets/
pm2 restart motorcoop/deploy/ecosystem.config.cjs --update-env    # sudo systemctl restart motorcoop avec systemd
```

L'avant-dernière ligne garde les fichiers de la version précédente pour les pages déjà ouvertes chez les joueurs. Tes réglages ne sont pas dans l'archive, la mise à jour n'y touche pas.

Pour désinstaller, retire la ligne `include` et recharge nginx, puis `pm2 delete motorcoop && pm2 save` ou `sudo systemctl disable --now motorcoop`, et efface le dossier du jeu.
