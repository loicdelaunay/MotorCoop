# Installer MotorCoop sur le serveur

Résultat : le jeu répond sur https://loicdelaunay.com/moto-coop, derrière le nginx et le certificat déjà en place. Rien d'autre ne change sur le site.

Il faut : Linux, Node 20 ou plus récent (`node -v`), nginx avec HTTPS. HTTPS est obligatoire pour la webcam.

## 1. Fabriquer l'archive (sur ta machine)

```sh
npm ci
sh deploy/pack.sh
scp dist/motorcoop.tar.gz loicdelaunay.com:/tmp/
```

L'archive contient le jeu construit, le serveur et `ws`, sa seule dépendance. Pas de `npm install` à faire sur le serveur.

## 2. Vérifier que le port est libre (sur le serveur)

```sh
ss -ltn | grep 8787
```

Aucune ligne : c'est bon. Sinon, choisis un autre port et remplace 8787 partout ci-dessous : dans le fichier pm2 ou systemd (`PORT`) et dans le fichier nginx (deux lignes `proxy_pass`).

## 3. Lancer le jeu

Choisis **une** des deux méthodes.

### Avec systemd (conseillé : utilisateur dédié, droits réduits)

```sh
sudo useradd --system --no-create-home --shell /usr/sbin/nologin motorcoop
sudo tar xzf /tmp/motorcoop.tar.gz --no-same-owner -C /opt
sudo cp /opt/motorcoop/deploy/motorcoop.service /etc/systemd/system/
command -v node    # si ce n'est pas /usr/bin/node, corrige la ligne ExecStart
sudo systemctl daemon-reload
sudo systemctl enable --now motorcoop
systemctl status motorcoop
```

Un Node installé avec nvm se trouve dans `/home`, que le service ne voit pas. Installe Node pour tout le système, ou utilise pm2.

Les classements sont dans `/var/lib/motorcoop`. Le journal : `journalctl -u motorcoop -f`.

### Avec pm2

```sh
mkdir -p ~/apps && tar xzf /tmp/motorcoop.tar.gz -C ~/apps
cd ~/apps/motorcoop
pm2 start deploy/ecosystem.config.cjs
pm2 save
```

Si pm2 ne redémarre pas encore avec la machine, lance `pm2 startup` et suis ce qu'il affiche.

Les classements sont dans `~/apps/motorcoop-data`. Le journal : `pm2 logs motorcoop`. Garde une seule instance : les salons vivent en mémoire.

### Contrôle

```sh
curl http://127.0.0.1:8787/moto-coop/api/health
```

La réponse commence par `{"ok":true`.

## 4. Brancher nginx

```sh
sudo mkdir -p /etc/nginx/snippets
sudo cp /opt/motorcoop/deploy/nginx-moto-coop.conf /etc/nginx/snippets/moto-coop.conf
```

(Avec pm2, le fichier est dans `~/apps/motorcoop/deploy/`.)

Ouvre le fichier du site, souvent dans `/etc/nginx/sites-available/`, et ajoute une ligne dans le bloc `server` qui écoute en 443 :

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

`nginx -t` contrôle tout avant de recharger : en cas d'erreur, le site en place continue de tourner.

Ouvre https://loicdelaunay.com/moto-coop, crée un salon et rejoins-le depuis un autre appareil.

## Mettre à jour

Refais l'archive et copie-la, puis :

```sh
# systemd
sudo rm -rf /opt/motorcoop/dist
sudo tar xzf /tmp/motorcoop.tar.gz --no-same-owner -C /opt
sudo systemctl restart motorcoop

# pm2
rm -rf ~/apps/motorcoop/dist
tar xzf /tmp/motorcoop.tar.gz -C ~/apps
pm2 restart motorcoop
```

Le redémarrage ferme les salons ouverts. Les classements sont conservés. Un niveau dont la piste a changé repart avec un classement vide : l'ancien fichier reste dans `scores/`.

## Réglages

Dans `deploy/ecosystem.config.cjs` pour pm2. Pour systemd, une variable par ligne dans `/etc/motorcoop.env`, puis `sudo systemctl restart motorcoop`.

| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `8787` | port d'écoute |
| `HOST` | `127.0.0.1` | adresse d'écoute ; `0.0.0.0` ouvre le jeu au réseau sans passer par nginx |
| `BASE_PATH` | `/moto-coop` | préfixe public ; vide pour servir le jeu à la racine d'un domaine |
| `DATA_DIR` | `data` dans le dossier du jeu | classements et fantômes |
| `TRUST_PROXY` | `loopback` | nombre de proxys à croire pour lire l'adresse du joueur. Par défaut : un seul, s'il est sur la même machine. `2` si un autre proxy (Cloudflare…) est devant nginx, `0` pour aucun |
| `ALLOWED_ORIGINS` | vide | origines acceptées en plus du domaine qui sert le jeu, séparées par des virgules |
| `STUN_URLS` | `stun:stun.l.google.com:19302` | serveurs STUN annoncés aux joueurs, séparés par des virgules ; `none` pour aucun |
| `MAX_ROOMS` | `200` | nombre de salons ouverts en même temps |

## Sauvegarder

Tout est dans le dossier `DATA_DIR` : des fichiers JSON, copiables pendant que le jeu tourne.

## En cas de problème

| Ce que tu vois | Cause et remède |
|---|---|
| « 502 Bad Gateway » | Le jeu ne tourne pas ou le port diffère. Regarde le journal, compare `PORT` et `proxy_pass`. |
| Page sans style, fichiers en 404 | Le fichier nginx du jeu n'est pas inclus dans le bon bloc `server`, celui du port 443. |
| Le salon ne s'ouvre pas, le reste marche | La partie WebSocket manque : il faut la `location = /moto-coop/ws` du fichier fourni. Un proxy devant nginx doit aussi laisser passer les WebSockets. |
| « le port 8787 est déjà pris » | Une autre application l'utilise : change `PORT`. |
| La webcam ne marche pas | La page est ouverte en `http://`. Les navigateurs ne donnent accès à la caméra qu'en HTTPS. |
| La caméra est refusée malgré HTTPS | Un `add_header Permissions-Policy` ou `Content-Security-Policy` est ajouté par le site. Garde la ligne `add_header` du fichier fourni : elle évite cet héritage. |

## Désinstaller

Retire la ligne `include` et recharge nginx, puis :

```sh
# systemd
sudo systemctl disable --now motorcoop
sudo rm -r /etc/systemd/system/motorcoop.service /opt/motorcoop /etc/nginx/snippets/moto-coop.conf
sudo rm -r /var/lib/motorcoop    # efface aussi les classements

# pm2
pm2 delete motorcoop && pm2 save
```
