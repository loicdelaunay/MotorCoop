#!/usr/bin/env bash
# Installe ou met à jour MotorCoop sur un serveur Linux (systemd, nginx déjà en HTTPS). En root :
#
#   curl -fsSL https://raw.githubusercontent.com/loicdelaunay/MotorCoop/claude/dreamy-ride-df2ua7/deploy/setup.sh | bash
#
# Relancer la même commande met à jour. Le script n'écrit que là :
#   /opt/motorcoop                             le jeu, son propre Node, les 2 versions précédentes
#   /var/lib/motorcoop                         les classements, jamais effacés
#   /etc/systemd/system/motorcoop.service      le service
#   /etc/nginx/snippets/moto-coop.conf         les règles nginx du jeu
#   le bloc server du domaine                  UNE ligne « include », après sauvegarde du fichier
#   les utilisateurs système motorcoop (le jeu) et motorcoop-build (la construction)
#
# Réglages, à placer devant « bash » (… | MOTORCOOP_DOMAIN=exemple.fr bash) :
#   MOTORCOOP_REF      branche, étiquette ou commit à installer
#   MOTORCOOP_DOMAIN   domaine du site, retenu pour les fois suivantes
#
# Désinstaller : bash /opt/motorcoop/current/deploy/uninstall.sh [--purge]
#
# Réservé aux tests (tests/setup-sh.test.ts), à ne pas utiliser sur un serveur :
#   MOTORCOOP_TEST_ROOT        préfixe de tous les chemins ci-dessus
#   MOTORCOOP_TEST_MIRROR      serveur http qui remplace codeload.github.com et nodejs.org
#   MOTORCOOP_TEST_USER        utilisateur existant qui remplace les deux utilisateurs système
#   MOTORCOOP_TEST_HTTPS_PORT  port qui remplace 443
#
# Sortie : 0 tout marche ; 1 échec, l'état précédent est rétabli ; 3 le jeu tourne, il reste un geste à faire à la main.

if [ -z "${BASH_VERSION:-}" ]; then
  echo "Ce script a besoin de bash : termine la commande par « | bash »." >&2
  exit 1
fi
set -euo pipefail
export LC_ALL=C

DEFAULT_REF=claude/dreamy-ride-df2ua7
DEFAULT_DOMAIN=loicdelaunay.com
NODE_MAJOR=24
REPO=loicdelaunay/MotorCoop

ROOT=${MOTORCOOP_TEST_ROOT:-}
MIRROR=${MOTORCOOP_TEST_MIRROR:-}
RUN_USER=${MOTORCOOP_TEST_USER:-motorcoop}
BUILD_USER=${MOTORCOOP_TEST_USER:-motorcoop-build}
HTTPS_PORT=${MOTORCOOP_TEST_HTTPS_PORT:-443}

PREFIX=$ROOT/opt/motorcoop
DATA=$ROOT/var/lib/motorcoop
UNIT=$ROOT/etc/systemd/system/motorcoop.service
ENV_FILE=$ROOT/etc/motorcoop.env

# État partagé entre les étapes
WORK=            # dossier temporaire, effacé à la sortie
SWITCHING=       # non vide tant que la nouvelle version n'a pas fait ses preuves
PREVIOUS=        # version à remettre si elle échoue
RELEASE=         # version à mettre en service
NGINX_PENDING=   # non vide tant qu'une modification de nginx n'est pas validée
NGINX_RELOADED=
NGINX=()         # commande nginx, avec le fichier de configuration du nginx en marche
NGINX_PID=
SITE_FILE=       # fichier nginx modifié
SITE_BACKUP=
SNIPPET=
SNIPPET_SUM=     # empreinte des règles nginx écrites la dernière fois
MANUAL=          # ce qu'il reste à faire à la main

say() { printf '%s\n' "$*"; }
step() { printf '\n== %s\n' "$*"; }
warn() { printf 'Attention : %s\n' "$*" >&2; }
die() {
  local line
  printf '\nErreur : %s\n' "$1" >&2
  shift
  for line in "$@"; do printf '  %s\n' "$line" >&2; done
  exit 1
}

# ───────────────────────── sortie ─────────────────────────
# Seul endroit qui annule : échec, Ctrl-C ou connexion coupée passent tous par ici.
cleanup() {
  local code=$?
  trap - EXIT
  trap '' HUP INT TERM
  set +e
  [ -z "$NGINX_PENDING" ] || nginx_restore
  [ -z "$SWITCHING" ] || rollback
  # la construction n'a rien laissé tourner derrière elle ; jamais avec un utilisateur de test
  [ "$BUILD_USER" != motorcoop-build ] || pkill -KILL -u motorcoop-build 2>/dev/null
  [ -z "$WORK" ] || rm -rf -- "$WORK"
  exit "$code"
}

# ───────────────────────── outils ─────────────────────────
fetch() { # adresse, fichier
  local proto='=https'
  [ -z "$MIRROR" ] || proto='=http'
  curl -fsSL --proto "$proto" --tlsv1.2 --connect-timeout 20 --retry 3 -o "$2" "$1"
}

as_user() { # utilisateur, commande… : sans aucun privilège
  local user=$1
  shift
  if [ "$(id -un)" = "$user" ]; then "$@"; else
    setpriv --reuid="$(id -u "$user")" --regid="$(id -g "$user")" --clear-groups --no-new-privs -- "$@"
  fi
}

# Lit « CLÉ=valeur » dans un fichier, sans jamais l'exécuter.
value_of() { # clé, fichier
  [ -f "$2" ] || return 0
  sed -n "s/^[[:space:]]*$1=//p" "$2" | tail -n 1 | tr -d "\"'[:space:]"
}

save_state() {
  printf '# Retenu par setup.sh pour la prochaine fois.\nDOMAIN=%s\nPORT=%s\nTRUST_PROXY=%s\nSNIPPET=%s\nSNIPPET_SUM=%s\n' \
    "$DOMAIN" "$PORT" "$TRUST" "$SNIPPET" "$SNIPPET_SUM" >"$PREFIX/install.conf.new"
  mv -f -- "$PREFIX/install.conf.new" "$PREFIX/install.conf"
}

# Mémoire réellement disponible, échange compris, en Mo.
free_memory() { awk '/^(MemAvailable|SwapFree):/ {s += $2} END {print int(s / 1024)}' /proc/meminfo; }

# ───────────────────────── 1. le serveur convient-il ? ─────────────────────────
check_system() {
  step "Vérification du serveur"
  [ -n "$ROOT" ] || [ "$(id -u)" = 0 ] || die "il faut être root." "Tape « sudo -i », puis relance la commande."
  [[ $DOMAIN =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || die "MOTORCOOP_DOMAIN invalide : $DOMAIN" "Attendu : un nom comme loicdelaunay.com, sans https:// ni barre."
  [[ $REF =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ && $REF != *..* ]] || die "MOTORCOOP_REF invalide : $REF" "Attendu : une branche, une étiquette ou un commit."

  case "$(uname -s)/$(uname -m)" in
    Linux/x86_64) ARCH=x64 ;;
    Linux/aarch64 | Linux/arm64) ARCH=arm64 ;;
    *) die "processeur ou système non pris en charge ($(uname -sm))." "Il faut Linux sur x86_64 ou arm64." ;;
  esac
  [ -d "$ROOT/run/systemd/system" ] || die "systemd ne tourne pas sur cette machine." "Suis la voie pm2 de deploy/install.md : https://github.com/$REPO/blob/$REF/deploy/install.md"

  local tool missing=() packages=()
  for tool in curl:curl tar:tar gzip:gzip awk:gawk sed:sed grep:grep find:findutils sha256sum:coreutils flock:util-linux setpriv:util-linux useradd:passwd systemctl:systemd; do
    command -v "${tool%%:*}" >/dev/null && continue
    missing+=("${tool%%:*}")
    packages+=("${tool##*:}")
  done
  if ((${#missing[@]})); then
    local install='apt-get install -y'
    if command -v dnf >/dev/null; then install='dnf install -y'; elif command -v zypper >/dev/null; then install='zypper install'; fi
    die "il manque : ${missing[*]}." "Installe-les, puis relance la commande :" "  $install ${packages[*]}"
  fi
  say "Linux $ARCH, systemd, $(free_memory) Mo de mémoire disponible."
}

prepare() {
  if [ -e "$PREFIX" ] && [ ! -f "$PREFIX/install.conf" ] && [ -n "$(ls -A -- "$PREFIX")" ]; then
    die "$PREFIX existe déjà et ne vient pas de ce script." "Si c'est une installation faite à la main, arrête-la et renomme le dossier :" "  systemctl disable --now motorcoop; mv $PREFIX $PREFIX.ancien" "Puis relance la commande."
  fi
  if [ -e "$UNIT" ] && ! grep -q '^# Écrit par deploy/setup.sh' "$UNIT"; then
    die "le service motorcoop existe déjà et ne vient pas de ce script." "Mets-le de côté, puis relance la commande :" "  systemctl disable --now motorcoop; mv $UNIT $UNIT.ancien"
  fi
  mkdir -p -- "$PREFIX/releases" "$PREFIX/node"
  chmod 755 -- "$PREFIX" "$PREFIX/releases" "$PREFIX/node"
  [ -f "$PREFIX/install.conf" ] || : >"$PREFIX/install.conf"

  exec 9>"$PREFIX/.lock"
  flock -n 9 || die "une autre installation est en cours." "Attends qu'elle finisse, puis relance la commande."
  rm -rf -- "$PREFIX"/tmp.*
  WORK=$(mktemp -d -- "$PREFIX/tmp.XXXXXXXX")
  chmod 711 -- "$WORK"

  local user shell
  shell=$(command -v nologin || echo /bin/false)
  for user in "$RUN_USER" "$BUILD_USER"; do
    id -u "$user" >/dev/null 2>&1 && continue
    useradd --system --user-group --no-create-home --home-dir /nonexistent --shell "$shell" "$user"
    say "Utilisateur système créé : $user"
  done
}

# ───────────────────────── 2. Node, à part de celui du système ─────────────────────────
install_node() {
  local ext=gz line sum file found
  command -v xz >/dev/null && ext=xz
  if ! fetch "$NODE_URL/SHASUMS256.txt" "$WORK/node.sums"; then
    # une panne de nodejs.org n'empêche pas de mettre à jour le jeu
    found=$(basename -- "$(readlink -- "$PREFIX/current/node" || true)")
    [ -n "$found" ] && [ -x "$PREFIX/node/$found/bin/node" ] || die "nodejs.org ne répond pas." "Vérifie la connexion du serveur (curl -I https://nodejs.org), puis relance la commande."
    warn "nodejs.org ne répond pas, le jeu garde Node $found."
    NODE_VERSION=$found
    return
  fi
  line=$(grep -E "^[0-9a-f]{64}  node-v$NODE_MAJOR\.[0-9]+\.[0-9]+-linux-$ARCH\.tar\.$ext\$" "$WORK/node.sums" || true)
  [ -n "$line" ] || die "nodejs.org ne propose pas Node $NODE_MAJOR pour linux-$ARCH." "Préviens l'auteur du jeu : NODE_MAJOR est à changer dans deploy/setup.sh."
  sum=${line%% *}
  file=${line##* }
  NODE_VERSION=${file#node-}
  NODE_VERSION=${NODE_VERSION%%-*}
  [ ! -x "$PREFIX/node/$NODE_VERSION/bin/node" ] || return 0

  say "Téléchargement de Node $NODE_VERSION, réservé au jeu…"
  fetch "$NODE_URL/$file" "$WORK/$file" || die "le téléchargement de Node a échoué." "Relance la commande."
  printf '%s  %s\n' "$sum" "$WORK/$file" | sha256sum -c --status - || die "le fichier Node reçu est abîmé (somme SHA-256 différente)." "Relance la commande. Si cela se répète, quelque chose modifie les téléchargements : ne force pas."
  mkdir -- "$WORK/node"
  tar -xf "$WORK/$file" --strip-components=1 --no-same-owner --no-same-permissions -C "$WORK/node"
  rm -f -- "$WORK/$file"
  "$WORK/node/bin/node" --version >/dev/null 2>"$WORK/node.err" || die "Node $NODE_VERSION ne démarre pas ici : $(head -n 1 "$WORK/node.err")" "Le système est sans doute trop ancien (il faut glibc 2.28 : Debian 10, Ubuntu 20.04 ou plus récent)."
  mv -- "$WORK/node" "$PREFIX/node/$NODE_VERSION"
}

# ───────────────────────── 3. sources et construction ─────────────────────────
fetch_sources() {
  say "Téléchargement du jeu ($REF)…"
  fetch "$SOURCES_URL/$REF" "$WORK/src.tar.gz" || die "impossible de télécharger les sources (« $REF »)." "Vérifie que cette branche existe et que le dépôt est public : https://github.com/$REPO" "Pour une autre branche : … | MOTORCOOP_REF=nom-de-la-branche bash"
  # GitHub inscrit le commit dans l'en-tête de l'archive
  COMMIT=$(gzip -dc "$WORK/src.tar.gz" 2>/dev/null | head -c 2048 | tr -d '\0' | grep -a -o 'comment=[0-9a-f]\{40\}' | head -n 1 | cut -d= -f2 || true)
  [ -n "$COMMIT" ] || COMMIT=$(sha256sum "$WORK/src.tar.gz" | cut -c1-40)
  # Cette copie reste à root. La construction travaille sur une autre et ne peut pas la modifier.
  mkdir -- "$WORK/src"
  tar -xzf "$WORK/src.tar.gz" --strip-components=1 --no-same-owner --no-same-permissions -C "$WORK/src" || die "l'archive des sources est abîmée." "Relance la commande."
  rm -f -- "$WORK/src.tar.gz"
  local f
  for f in package-lock.json tools/build-server.mjs deploy/pack.sh deploy/motorcoop.service deploy/nginx-moto-coop.conf deploy/nginx-site.mjs deploy/uninstall.sh; do
    [ -f "$WORK/src/$f" ] || die "« $REF » est trop ancien pour ce script : il manque $f." "Choisis une version plus récente avec MOTORCOOP_REF."
  done
}

check_resources() {
  local disk memory
  disk=$(df -Pm -- "$PREFIX" | awk 'NR == 2 {print $4}')
  ((disk >= 1500)) || die "il reste $disk Mo sur le disque de $PREFIX, il en faut 1500 pour construire le jeu." "Libère de la place, puis relance la commande."
  memory=$(free_memory)
  if ((memory < 500)); then
    die "il reste $memory Mo de mémoire, il en faut 500 pour construire le jeu." \
      "Ajoute un fichier d'échange, puis relance la commande :" \
      "  fallocate -l 1G /swap-motorcoop && chmod 600 /swap-motorcoop && mkswap /swap-motorcoop && swapon /swap-motorcoop" \
      "Il disparaît au redémarrage du serveur ; pour l'effacer avant : swapoff /swap-motorcoop && rm /swap-motorcoop" \
      "Autre solution : construire le jeu sur ta machine, voir « À la main » dans deploy/install.md."
  fi
  if ((memory < 1000)); then
    HEAP=256
    say "Peu de mémoire ($memory Mo) : la construction ira plus lentement."
  fi
}

# Lance une étape de la construction : sans privilèges, environnement neuf, et première à céder si la
# machine manque de mémoire ou de processeur. Les autres sites passent avant.
build() { # nom affiché, commande…
  local label=$1 v pass=()
  shift
  for v in http_proxy https_proxy no_proxy HTTP_PROXY HTTPS_PROXY NO_PROXY NODE_EXTRA_CA_CERTS; do [ -z "${!v:-}" ] || pass+=("$v=${!v}"); done
  say "  $label…"
  if ! (
    cd -- "$WORK/site"
    echo 1000 >/proc/self/oom_score_adj || true
    as_user "$BUILD_USER" nice -n 10 env -i "PATH=$PREFIX/node/$NODE_VERSION/bin:/usr/local/bin:/usr/bin:/bin" \
      "HOME=$WORK/home" "TMPDIR=$WORK/tmp" "npm_config_cache=$WORK/home/.npm" npm_config_update_notifier=false \
      CI=1 "NODE_OPTIONS=${HEAP:+--max-old-space-size=$HEAP}" ${pass[@]+"${pass[@]}"} "$@"
  ) >>"$PREFIX/build.log" 2>&1; then
    tail -n 20 -- "$PREFIX/build.log" >&2
    die "la construction a échoué (étape : $label). Rien n'a changé sur le serveur." "Le détail est dans $PREFIX/build.log." "Si la dernière ligne dit « Killed », la mémoire a manqué : ferme des programmes ou ajoute un fichier d'échange, puis relance."
  fi
}

# Une page ouverte avant la mise à jour demande encore les fichiers de sa version, au nom marqué d'une
# empreinte. Sans eux, le jeu ne se lance plus chez ce joueur et accuse son navigateur ou sa connexion.
keep_old_assets() {
  local new=$WORK/release old f name
  for old in "$PREFIX"/releases/*; do
    for f in "$old"/dist/client/assets/*-????????.*; do
      name=${f##*/}
      [ -f "$f" ] && [ ! -e "$new/dist/client/assets/$name" ] || continue
      # ce que cette version tenait déjà d'une autre s'arrête là : la pile ne grossit pas sans fin
      ! grep -qxFs -- "$name" "$old/OLD_ASSETS" || continue
      mkdir -p -- "$new/dist/client/assets"
      cp -p -- "$f" "$new/dist/client/assets/$name"
      printf '%s\n' "$name" >>"$new/OLD_ASSETS"
    done
  done
}

build_release() {
  check_resources
  say "Construction (1 à 10 minutes selon le serveur) :"
  mkdir -- "$WORK/home" "$WORK/tmp"
  cp -R -- "$WORK/src" "$WORK/site"
  chown -R -- "$BUILD_USER" "$WORK/home" "$WORK/tmp" "$WORK/site"
  : >"$PREFIX/build.log"
  # --ignore-scripts : aucun paquet npm n'exécute son propre code à l'installation
  build "dépendances" npm ci --ignore-scripts --no-audit --no-fund --maxsockets=4
  build "jeu" node node_modules/vite/bin/vite.js build
  build "serveur et compression" node tools/build-server.mjs
  build "archive" sh deploy/pack.sh --no-build

  local pack=$WORK/site/dist/motorcoop.tar.gz odd
  [ -f "$pack" ] && [ ! -L "$pack" ] || die "la construction n'a pas produit d'archive." "Le détail est dans $PREFIX/build.log."
  mkdir -- "$WORK/release"
  tar -xzf "$pack" --strip-components=1 --no-same-owner --no-same-permissions -C "$WORK/release"
  odd=$(find "$WORK/release" ! -type f ! -type d -print -quit)
  [ -z "$odd" ] || die "l'archive construite contient un fichier inattendu : ${odd##*/}" "Rien n'a changé sur le serveur."
  # ces fichiers-là servent à root : ils viennent des sources, pas de la construction
  rm -rf -- "$WORK/release/deploy"
  cp -R -- "$WORK/src/deploy" "$WORK/release/deploy"
  # chaque version garde son Node : revenir en arrière remet les deux
  ln -s -- "../../node/$NODE_VERSION" "$WORK/release/node"
  printf '%s %s\n' "$COMMIT" "$NODE_VERSION" >"$WORK/release/REVISION"
  keep_old_assets
  chmod -R u=rwX,go=rX -- "$WORK/release"
  RELEASE=$(date -u +%Y%m%d-%H%M%S)-${COMMIT:0:7}
  mv -- "$WORK/release" "$PREFIX/releases/$RELEASE"
}

# ───────────────────────── 4. service ─────────────────────────
port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
service_active() { [ "$(systemctl is-active motorcoop 2>/dev/null || true)" = active ]; }

choose_port() {
  LISTEN=$(value_of HOST "$ENV_FILE")
  case "$LISTEN" in '' | 0.0.0.0) LISTEN=127.0.0.1 ;; esac
  PORT=$(value_of PORT "$ENV_FILE")
  if [ -n "$PORT" ]; then
    [[ $PORT =~ ^[0-9]{1,5}$ ]] || die "PORT est invalide dans $ENV_FILE : $PORT" "Corrige ou retire cette ligne, puis relance la commande."
    return
  fi
  PORT=$(value_of PORT "$PREFIX/install.conf")
  if [[ $PORT =~ ^[0-9]{1,5}$ ]] && { service_active || ! port_busy "$PORT"; }; then return; fi
  for ((PORT = 8787; PORT < 8887; PORT++)); do port_busy "$PORT" || break; done
  ((PORT < 8887)) || die "aucun port libre entre 8787 et 8886." "Écris « PORT=un-port-libre » dans $ENV_FILE, puis relance la commande."
  ((PORT == 8787)) || say "Le port 8787 est pris par un autre programme : le jeu utilisera $PORT."
}

render_unit() {
  local line
  { echo "# Écrit par deploy/setup.sh et remplacé à chaque mise à jour : les réglages vont dans $ENV_FILE."
    sed -n '/^\[Unit\]/,$p' "$WORK/src/deploy/motorcoop.service"; } >"$WORK/unit"
  for line in "User=$RUN_USER" "Group=$(id -gn "$RUN_USER")" "WorkingDirectory=$PREFIX/current" \
    "ExecStart=$PREFIX/current/node/bin/node dist/server/index.js" "EnvironmentFile=-$ENV_FILE" "Environment=PORT=$PORT" \
    "Environment=ALLOWED_ORIGINS=https://$DOMAIN" "Environment=DATA_DIR=$DATA" "Environment=TRUST_PROXY=$TRUST"; do
    awk -v key="${line%=*}=" -v line="$line" 'index($0, key) == 1 {print line; n++; next} {print} END {exit n != 1}' "$WORK/unit" >"$WORK/unit.new" ||
      die "deploy/motorcoop.service n'a pas la forme attendue (${line%=*})." "Préviens l'auteur du jeu. Rien n'a changé sur le serveur."
    mv -f -- "$WORK/unit.new" "$WORK/unit"
  done
}

healthy() {
  local answer
  service_active || return 1
  answer=$(curl -fsS --noproxy '*' -m 5 "http://$LISTEN:$PORT/moto-coop/api/health" 2>/dev/null) && [[ $answer == *'"ok":true'* ]] || return 1
  curl -fsS --noproxy '*' -m 5 -o /dev/null "http://$LISTEN:$PORT/moto-coop/" 2>/dev/null
}

# Redémarre et attend deux réponses de suite : un service qui tombe et repart en boucle ne passe pas pour bon.
restart_game() {
  local i restarts
  systemctl reset-failed motorcoop 2>/dev/null || true # remet le compteur à zéro
  systemctl restart motorcoop || return 1
  for ((i = 0; i < 30; i++)); do
    if healthy && sleep 1 && healthy; then return 0; fi
    restarts=$(systemctl show -p NRestarts --value motorcoop 2>/dev/null || true)
    ((${restarts:-0} < 3)) || return 1 # il ne tiendra pas : inutile de prolonger la coupure
    sleep 1
  done
  return 1
}

point_current() { # dossier relatif à $PREFIX
  rm -f -- "$PREFIX/.current"
  ln -s -- "$1" "$PREFIX/.current"
  mv -fT -- "$PREFIX/.current" "$PREFIX/current"
}

activate() {
  local same=''
  PREVIOUS=$(readlink -- "$PREFIX/current" || true)
  render_unit
  if [ "$PREVIOUS" = "releases/$RELEASE" ] && cmp -s -- "$WORK/unit" "$UNIT" && healthy; then
    say "Le jeu est déjà à jour et en marche, il n'est pas redémarré."
    return
  fi
  [ "$PREVIOUS" != "releases/$RELEASE" ] || same=1
  say "Mise en service${same:+ (redémarrage)}…"
  [ ! -f "$UNIT" ] || cp -- "$UNIT" "$WORK/unit.previous"
  SWITCHING=1
  point_current "releases/$RELEASE"
  if ! cmp -s -- "$WORK/unit" "$UNIT"; then
    cat -- "$WORK/unit" >"$UNIT"
    chmod 644 -- "$UNIT"
    systemctl daemon-reload
  fi
  systemctl enable motorcoop >/dev/null 2>&1 || warn "le service ne démarrera pas tout seul avec la machine (systemctl enable motorcoop a échoué)."
  if ! restart_game; then
    say "Dernières lignes du journal :" >&2
    { journalctl -u motorcoop -n 15 --no-pager -o cat || true; } >&2
    die "le jeu ne répond pas sur le port $PORT." "Si le journal parle de NAMESPACE ou de CAPABILITIES, ce serveur est un conteneur qui refuse l'isolation de systemd : suis la voie pm2 de deploy/install.md."
  fi
  SWITCHING=
}

rollback() {
  local failed=$RELEASE
  SWITCHING=
  if [ -n "$PREVIOUS" ] && [ -f "$WORK/unit.previous" ]; then
    say "Retour à la version précédente…" >&2
    point_current "$PREVIOUS"
    cat -- "$WORK/unit.previous" >"$UNIT"
    systemctl daemon-reload
    [ -n "$(value_of PORT "$ENV_FILE")" ] || PORT=$(value_of PORT "$PREFIX/install.conf")
    if restart_game; then say "La version précédente tourne de nouveau, rien d'autre n'a changé." >&2; else warn "la version précédente ne répond pas non plus : journalctl -u motorcoop -n 50"; fi
  else
    systemctl disable --now motorcoop >/dev/null 2>&1
    rm -f -- "$UNIT" "$PREFIX/current"
    systemctl daemon-reload
    say "Le service a été retiré. nginx n'a pas été touché." >&2
  fi
  [ -z "$failed" ] || [ "releases/$failed" = "$PREVIOUS" ] || rm -rf -- "$PREFIX/releases/$failed"
}

# Garde la version en service et les deux d'avant, avec les Node dont elles se servent.
prune() {
  local all=("$PREFIX"/releases/*) i keep=2 current node
  current=$(readlink -- "$PREFIX/current")
  for ((i = ${#all[@]} - 1; i >= 0; i--)); do
    [ "releases/${all[i]##*/}" != "$current" ] || continue
    if ((keep > 0)); then keep=$((keep - 1)); else rm -rf -- "${all[i]}"; fi
  done
  for node in "$PREFIX"/node/*; do
    for i in "$PREFIX"/releases/*; do [ "$(readlink -- "$i/node")" != "../../node/${node##*/}" ] || continue 2; done
    rm -rf -- "$node"
  done
}

# ───────────────────────── 5. le site public ─────────────────────────
ORIGIN_PORT=
ROUTE=(--connect-timeout 10)

public() { # chemin, options curl… : affiche le code HTTP (000 si rien ne répond), corps dans $WORK/body
  local path=$1
  shift
  : >"$WORK/body"
  curl -sS -o "$WORK/body" -w '%{http_code}' -m 20 "${ROUTE[@]}" "$@" "https://$DOMAIN$ORIGIN_PORT$path" 2>"$WORK/curl.err" || true
}

# Certains hébergeurs empêchent un serveur de joindre sa propre adresse publique : on passe alors par la boucle locale.
choose_route() {
  [ "$HTTPS_PORT" = 443 ] || ORIGIN_PORT=:$HTTPS_PORT
  [ "$(public /)" = 000 ] || return 0
  ROUTE+=(--noproxy '*' --resolve "$DOMAIN:$HTTPS_PORT:127.0.0.1")
  [ "$(public /)" = 000 ] || LOCAL_ROUTE=1
}

# Derrière Cloudflare, il y a deux intermédiaires à croire au lieu d'un pour connaître l'adresse d'un joueur.
choose_trust() {
  TRUST=$(value_of TRUST_PROXY "$PREFIX/install.conf")
  [ "$(public / -D "$WORK/headers")" = 000 ] || if grep -qi '^cf-ray:' "$WORK/headers"; then TRUST=2; else TRUST=loopback; fi
  TRUST=${TRUST:-loopback}
}

game_online() {
  PAGE=$(public /moto-coop/)
  HEALTH=$(public /moto-coop/api/health)
  # un site qui répond 200 à toute adresse ne doit pas passer pour le jeu
  grep -q '"ok":true' "$WORK/body" || HEALTH="$HEALTH, mais ce n'est pas le jeu qui répond"
  SOCKET=$(public /moto-coop/ws --http1.1 -m 4 -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H "Sec-WebSocket-Key: $(head -c 16 /dev/urandom | base64)")
  [ "$PAGE" = 200 ] && [ "$HEALTH" = 200 ] && [ "$SOCKET" = 101 ]
}

wait_online() { # nombre d'essais
  local i
  for ((i = 0; i < $1; i++)); do
    game_online && return 0
    sleep 1
  done
  return 1
}

# ───────────────────────── 6. nginx ─────────────────────────
# Qui écoute sur 443 ? WEB vaut : nginx, docker, caddy, other (nom dans WEB_NAME) ou none.
find_web_server() {
  local inode pid name conf args
  WEB=none
  while read -r inode; do
    for pid in $(find /proc/[0-9]*/fd -lname "socket:\[$inode\]" 2>/dev/null | cut -d/ -f3 | sort -un); do
      name=$(readlink -- "/proc/$pid/exe" | sed 's/ (deleted)$//; s#.*/##' || true)
      case "$name" in
        nginx)
          args=$(tr '\0' ' ' <"/proc/$pid/cmdline" 2>/dev/null || true)
          [[ $args == *'master process'* ]] || continue
          NGINX=("$(readlink -- "/proc/$pid/exe" | sed 's/ (deleted)$//')")
          if [[ $args =~ \ -p\ ?([^ ]+) ]]; then NGINX+=(-p "${BASH_REMATCH[1]}"); fi
          if [[ $args =~ \ -c\ ?([^ ]+) ]]; then
            conf=${BASH_REMATCH[1]}
            NGINX+=(-c "$conf")
          else
            conf=$("${NGINX[0]}" -V 2>&1 | sed -n 's/.*--conf-path=\([^ ]*\).*/\1/p' || true)
          fi
          # vu d'un conteneur, le même chemin désigne un autre fichier
          if [ -n "$conf" ] && [ -x "${NGINX[0]}" ] && [ "/proc/$pid/root$conf" -ef "$conf" ]; then
            WEB=nginx
            NGINX_PID=$pid
            SNIPPET=$(dirname -- "$conf")/snippets/moto-coop.conf
            return
          fi
          NGINX=()
          WEB=docker
          ;;
        docker-proxy | conmon | rootlessport) WEB=docker ;;
        caddy) [ "$WEB" = docker ] || WEB=caddy ;;
        '') ;;
        *) [ "$WEB" != none ] || { WEB=other; WEB_NAME=$name; } ;;
      esac
    done
  done < <(awk -v port=":$(printf '%04X' "$HTTPS_PORT")\$" '$4 == "0A" && $2 ~ port {print $10}' /proc/net/tcp /proc/net/tcp6 2>/dev/null | sort -u)
  # Docker peut publier un port sans qu'aucun programme n'écoute
  if [ "$WEB" = none ] && [ -S /var/run/docker.sock ]; then WEB=docker; fi
}

# Panneaux d'hébergement : ils réécrivent les fichiers nginx, une ligne ajoutée à la main y serait perdue.
find_panel() {
  local p
  for p in 'usr/local/psa|Plesk|« Sites web et domaines », le domaine, « Paramètres Apache et nginx », champ « Directives nginx supplémentaires »' \
    'usr/local/ispconfig|ISPConfig|« Sites », le domaine, onglet « Options », champ « Directives nginx »' \
    'home/clp|CloudPanel|« Sites », le domaine, onglet « Vhost », juste avant la dernière accolade du bloc qui écoute en 443' \
    'usr/local/hestia|HestiaCP|fichier /home/UTILISATEUR/conf/web/DOMAINE/nginx.ssl.conf_motocoop, à créer' \
    'www/server/panel|aaPanel|« Website », le domaine, « Config », juste avant la dernière accolade' \
    'usr/local/directadmin|DirectAdmin|« Custom HTTPD Configurations », le domaine, partie nginx' \
    'usr/local/cpanel|cPanel|la configuration nginx personnalisée du domaine'; do
    if [ -d "$ROOT/${p%%|*}" ]; then
      p=${p#*|}
      PANEL=${p%%|*}
      PANEL_WHERE=${p#*|}
      return 0
    fi
  done
  return 1
}

nginx_test() { "${NGINX[@]}" -t >"$WORK/nginx.err" 2>&1; }

nginx_restore() {
  NGINX_PENDING=
  if [ -n "$SITE_BACKUP" ]; then cat -- "$SITE_BACKUP" >"$SITE_FILE"; fi
  if [ -f "$WORK/snippet.previous" ]; then cat -- "$WORK/snippet.previous" >"$SNIPPET"; else rm -f -- "$SNIPPET"; fi
  [ -z "$NGINX_RELOADED" ] || kill -HUP "$NGINX_PID"
  say "La configuration nginx d'avant est rétablie." >&2
}

# Teste, recharge, puis s'assure que le reste du site répond comme avant.
nginx_apply() { # code HTTP de l'accueil avant la modification
  local before=$1 after i
  nginx_test || return 1
  NGINX_RELOADED=1
  kill -HUP "$NGINX_PID" || return 1
  sleep 1
  [[ $before == [234]* ]] || return 0
  for ((i = 0; i < 10; i++)); do
    after=$(public /)
    [[ $after != [234]* ]] || return 0
    sleep 1
  done
  echo "Après rechargement, https://$DOMAIN/ répond $after au lieu de $before." >"$WORK/nginx.err"
  return 1
}

write_rules() { # adresse du jeu, fichier
  { echo "# Écrit par deploy/setup.sh. Si tu modifies ce fichier, les mises à jour le laisseront tel quel."
    sed -n '/^# Sans la barre/,$p' "$WORK/src/deploy/nginx-moto-coop.conf" | sed "s#http://127\.0\.0\.1:8787;#http://$1;#"; } >"$2"
  [ "$(grep -c "proxy_pass http://$1;" "$2")" = 2 ] || die "deploy/nginx-moto-coop.conf n'a pas la forme attendue." "Préviens l'auteur du jeu. nginx n'a pas été touché, le jeu tourne sur le port $PORT."
}

# Écrit les règles du jeu, sauf si quelqu'un les a retouchées depuis la dernière fois.
update_snippet() {
  local sum
  write_rules "$LISTEN:$PORT" "$WORK/snippet"
  sum=$(sha256sum "$WORK/snippet" | cut -d' ' -f1)
  if [ -f "$SNIPPET" ]; then
    # copie prise dans tous les cas : une annulation remet le fichier au lieu de l'effacer
    cp -- "$SNIPPET" "$WORK/snippet.previous"
    if cmp -s -- "$WORK/snippet" "$SNIPPET"; then
      SNIPPET_SUM=$sum
      return 1
    fi
    if [ "$(sha256sum "$SNIPPET" | cut -d' ' -f1)" != "$SNIPPET_SUM" ]; then
      warn "$SNIPPET a été modifié à la main, il reste tel quel."
      grep -q "proxy_pass http://$LISTEN:$PORT" "$SNIPPET" || warn "ses lignes proxy_pass doivent viser http://$LISTEN:$PORT."
      return 1
    fi
  fi
  NGINX_PENDING=1
  { mkdir -p -- "$(dirname -- "$SNIPPET")" && cat -- "$WORK/snippet" >"$SNIPPET" && chmod 644 -- "$SNIPPET"; } || die "impossible d'écrire $SNIPPET." "Le jeu tourne déjà sur le port $PORT ; règle ce problème de droits ou de place, puis relance la commande."
  SNIPPET_SUM=$sum
}

manual() { MANUAL=$(printf '%s\n' "$@"); }

manual_nginx() { # raison, blocs possibles
  manual "$1" ${2:+"$2"} "" \
    "Dans le bloc server de $DOMAIN qui contient « listen 443 », juste avant son accolade fermante, ajoute cette ligne :" "" \
    "    include $SNIPPET;" "" \
    "Puis : nginx -t && systemctl reload nginx"
}

nginx_refused() { # empreinte des règles d'avant
  nginx_restore
  SNIPPET_SUM=$1
  write_rules "$LISTEN:$PORT" "$PREFIX/nginx-moto-coop.conf"
  manual "nginx refuse la modification :" "$(tail -n 3 "$WORK/nginx.err")" "" \
    "Si le message parle de « duplicate location », le site contient déjà des règles pour /moto-coop : retire-les, puis relance la commande." \
    "Sinon, le bloc à placer dans le bloc server de $DOMAIN est prêt : $PREFIX/nginx-moto-coop.conf"
}

nginx_step() {
  local changed='' verdict blocks before other old_sum=$SNIPPET_SUM
  step "nginx"
  find_web_server
  case "$WEB" in
    nginx) ;;
    docker) manual_docker; return ;;
    caddy)
      manual "Le site est servi par Caddy, que ce script ne modifie pas." "" \
        "Dans le Caddyfile (souvent /etc/caddy/Caddyfile), dans le bloc « $DOMAIN { … } », ajoute :" "" \
        "    redir /moto-coop /moto-coop/" "    handle /moto-coop/* {" "        reverse_proxy $LISTEN:$PORT" "    }" "" \
        "Puis : systemctl reload caddy"
      return
      ;;
    *)
      write_rules "$LISTEN:$PORT" "$PREFIX/nginx-moto-coop.conf"
      if [ "$WEB" = none ]; then manual "Aucun serveur web n'écoute sur le port $HTTPS_PORT de cette machine."; else manual "Le port $HTTPS_PORT est tenu par « $WEB_NAME », que ce script ne modifie pas."; fi
      manual "$MANUAL" "" \
        "Ton serveur web doit transmettre https://$DOMAIN/moto-coop/ à http://$LISTEN:$PORT/moto-coop/, WebSocket compris, en gardant l'en-tête Host." \
        "Pour nginx, le bloc à coller est prêt : $PREFIX/nginx-moto-coop.conf"
      return
      ;;
  esac

  if ! nginx_test; then
    write_rules "$LISTEN:$PORT" "$PREFIX/nginx-moto-coop.conf"
    manual "La configuration nginx de ce serveur contient déjà une erreur, sans rapport avec le jeu :" "$(tail -n 3 "$WORK/nginx.err")" "" "Corrige-la (« nginx -t » doit passer), puis relance la commande."
    return
  fi
  before=$(public /)
  if update_snippet; then changed=1; fi
  # la configuration complète peut contenir des secrets
  if ! (umask 077 && "${NGINX[@]}" -T >"$WORK/nginx.dump" 2>"$WORK/nginx.err"); then
    nginx_refused "$old_sum"
    return
  fi
  "$PREFIX/node/$NODE_VERSION/bin/node" "$WORK/src/deploy/nginx-site.mjs" --domain "$DOMAIN" --port "$HTTPS_PORT" --snippet "$SNIPPET" --out "$WORK/site.conf" <"$WORK/nginx.dump" >"$WORK/verdict" || echo unreadable >"$WORK/verdict"
  rm -f -- "$WORK/nginx.dump"
  verdict=$(head -n 1 "$WORK/verdict")
  blocks=$(tail -n +2 "$WORK/verdict" | awk -F '\t' '{printf "    %s, ligne %s : %s\n", $1, $2, $3}')

  if [ "$verdict" = present ]; then
    say "Le site inclut déjà les règles du jeu."
    if [ -n "$changed" ] && ! nginx_apply "$before"; then
      nginx_restore
      SNIPPET_SUM=$old_sum
      warn "nginx refuse les nouvelles règles du jeu, les anciennes restent en place : $(tail -n 2 "$WORK/nginx.err")"
    fi
    NGINX_PENDING=
    return
  fi
  if [ "$verdict" = ok ] && ! find_panel; then
    SITE_FILE=$(realpath -- "$(sed -n 2p "$WORK/verdict" | cut -f1)")
    mkdir -p -- "$PREFIX/backups"
    chmod 700 -- "$PREFIX/backups"
    # hors de /etc/nginx : une copie dans sites-enabled serait chargée par nginx
    SITE_BACKUP=$PREFIX/backups/$(date -u +%Y%m%d-%H%M%S)-$(basename -- "$SITE_FILE")
    cp -p -- "$SITE_FILE" "$SITE_BACKUP"
    NGINX_PENDING=1
    # « cat > » garde les droits, le propriétaire et les liens de sites-enabled
    if cat -- "$WORK/site.conf" >"$SITE_FILE" && nginx_apply "$before"; then
      NGINX_PENDING=
      say "Une ligne ajoutée dans $SITE_FILE"
      say "Copie du fichier d'avant : $SITE_BACKUP"
      return
    fi
    nginx_refused "$old_sum"
    return
  fi

  # Les règles sont écrites mais personne ne les inclut encore : il ne reste qu'une ligne à coller.
  NGINX_PENDING=
  case "$verdict" in
    ok) manual "Les sites de ce serveur sont gérés par $PANEL, qui réécrirait une modification faite à la main." "" "Colle cette ligne dans $PANEL : $PANEL_WHERE" "" "    include $SNIPPET;" "" "Enregistre, puis relance la commande pour vérifier." ;;
    none) manual_nginx "Aucun bloc server de nginx ne porte le nom $DOMAIN sur le port $HTTPS_PORT.${blocks:+ Blocs trouvés sur ce port :}" "$blocks" ;;
    redirect)
      other=www.$DOMAIN
      [[ $DOMAIN != www.* ]] || other=${DOMAIN#www.}
      manual "Le bloc server de $DOMAIN renvoie toutes les visites ailleurs, le jeu n'y serait jamais atteint :" "$blocks" "" \
        "Si le site vit à une autre adresse, relance en la donnant : … | MOTORCOOP_DOMAIN=$other bash" \
        "Sinon, place son « return … » dans un « location / { … } » et ajoute à côté : include $SNIPPET;" \
        "Puis : nginx -t && systemctl reload nginx"
      ;;
    unreadable) manual_nginx "La configuration nginx n'a pas pu être analysée." ;;
    *) manual_nginx "Plusieurs blocs server peuvent répondre pour $DOMAIN, à toi de choisir :" "$blocks" ;;
  esac
}

manual_docker() {
  local bridge
  bridge=$(ip -4 -o addr show docker0 2>/dev/null | sed -n 's/.* inet \([0-9.]*\).*/\1/p' | head -n 1 || true)
  bridge=${bridge:-172.17.0.1}
  write_rules "$bridge:$PORT" "$PREFIX/nginx-moto-coop.conf"
  manual "Le serveur web tourne dans un conteneur Docker, que ce script ne modifie pas." ""
  if [ "$LISTEN" != "$bridge" ]; then
    manual "$MANUAL" "" "1. Rends le jeu visible des conteneurs, et d'eux seuls :" "" \
      "    printf 'HOST=$bridge\\nTRUST_PROXY=1\\n' >> $ENV_FILE" \
      "    mkdir -p $UNIT.d" \
      "    printf '[Unit]\\nAfter=docker.service\\n[Service]\\nIPAddressAllow=172.16.0.0/12\\n' > $UNIT.d/docker.conf" \
      "    systemctl daemon-reload && systemctl restart motorcoop"
  fi
  manual "$MANUAL" "" "2. Colle le contenu de $PREFIX/nginx-moto-coop.conf dans le bloc server de $DOMAIN." \
    "   Nginx Proxy Manager : « Proxy Hosts », le domaine, « Edit », onglet « Advanced »." \
    "3. Recharge ce serveur web, puis relance la commande pour vérifier."
}

# ───────────────────────── 7. bilan ─────────────────────────
summary() {
  local again="curl -fsSL https://raw.githubusercontent.com/$REPO/$REF/deploy/setup.sh | bash" code=0
  [ "$REF" = "$DEFAULT_REF" ] || again="${again% bash} MOTORCOOP_REF=$REF bash"
  step "Bilan"
  # inutile d'insister quand on sait déjà qu'il reste un geste à faire
  if wait_online "$([ -n "$MANUAL" ] && echo 1 || echo 5)"; then
    MANUAL=
    say "MotorCoop est en ligne : https://$DOMAIN/moto-coop" "(page, API et WebSocket vérifiés)"
    [ -z "${LOCAL_ROUTE:-}" ] || say "Vérifié depuis le serveur lui-même, qui ne peut pas joindre sa propre adresse publique : ouvre aussi le lien depuis un téléphone."
  else
    code=3
    say "Le jeu tourne sur le serveur (http://$LISTEN:$PORT/moto-coop/), mais pas encore sur https://$DOMAIN/moto-coop."
    if [ -z "$MANUAL" ]; then
      manual "nginx est réglé, mais le site public ne montre pas le jeu : page $PAGE, API $HEALTH, WebSocket $SOCKET." "$(cat "$WORK/curl.err")" "" \
        "000 : le site n'est pas joignable. Vérifie que $DOMAIN mène bien à ce serveur." \
        "401 ou 403 : le site protège ses pages, et le jeu avec." \
        "404 : une autre machine ou un autre bloc server répond. Un cache (Cloudflare) peut aussi garder l'ancienne réponse." \
        "502 : le jeu ne tourne pas, voir journalctl -u motorcoop -n 50" \
        "WebSocket différent de 101 : un proxy devant nginx bloque les WebSockets."
    fi
  fi
  say ""
  say "  Version        ${COMMIT:0:7} ($REF), Node $NODE_VERSION, port $PORT"
  say "  Classements    $DATA, conservés à chaque mise à jour"
  say "  Réglages       $ENV_FILE, une variable par ligne (liste dans deploy/install.md)"
  say "  Journal        journalctl -u motorcoop -f"
  say "  Mettre à jour  $again"
  say "  Désinstaller   bash $PREFIX/current/deploy/uninstall.sh"
  if [ -n "$MANUAL" ]; then
    step "Il reste un geste à faire"
    say "$MANUAL"
  fi
  return "$code"
}

# ───────────────────────── désinstallation ─────────────────────────
uninstall() {
  local purge='' f files=()
  case "${1:-}" in '') ;; --purge) purge=1 ;; *) die "option inconnue : $1" "Usage : uninstall.sh [--purge]" ;; esac
  [ -n "$ROOT" ] || [ "$(id -u)" = 0 ] || die "il faut être root." "Tape « sudo -i », puis relance la commande."
  WORK=$(mktemp -d)

  step "nginx"
  find_web_server
  SNIPPET=${SNIPPET:-$(value_of SNIPPET "$PREFIX/install.conf")}
  if [ -n "$SNIPPET" ] && [ -f "$SNIPPET" ]; then
    # la ligne de setup.sh, ou la même collée à la main
    local line='^[[:space:]]*include[[:space:]][^;#]*snippets/moto-coop\.conf[[:space:]]*;[[:space:]]*(#.*)?$'
    while read -r f; do files+=("$f"); done < <(grep -RlE -- "$line" "$(dirname -- "$(dirname -- "$SNIPPET")")" 2>/dev/null | xargs -r -d '\n' realpath -- | sort -u)
    for f in ${files[@]+"${files[@]}"}; do
      SITE_FILE=$f
      SITE_BACKUP=$WORK/site.previous
      cp -p -- "$f" "$SITE_BACKUP"
      cp -p -- "$SNIPPET" "$WORK/snippet.previous"
      NGINX_PENDING=1
      sed -E "\\|$line|d" "$SITE_BACKUP" >"$f"
      if ((${#NGINX[@]})) && ! nginx_test; then die "nginx refuse la configuration sans le jeu : $(tail -n 2 "$WORK/nginx.err")" "Retire toi-même la ligne « include $SNIPPET; » de $f, puis relance la commande."; fi
      NGINX_PENDING=
      say "Ligne retirée de $f"
    done
    if ((${#NGINX[@]})) && "${NGINX[@]}" -T 2>/dev/null | grep -cF "# configuration file $SNIPPET:" >/dev/null; then
      die "nginx utilise encore $SNIPPET." "Retire la ligne « include » qui le cite (dans ton panneau d'hébergement, par exemple), puis relance la commande."
    fi
    [ -z "$NGINX_PID" ] || kill -HUP "$NGINX_PID"
    rm -f -- "$SNIPPET"
  fi
  case "$WEB" in nginx | none) ;; *) say "Pense à retirer les règles /moto-coop de ton serveur web." ;; esac

  step "Le jeu"
  if grep -q '^# Écrit par deploy/setup.sh' "$UNIT" 2>/dev/null; then
    systemctl disable --now motorcoop >/dev/null 2>&1 || true
    rm -f -- "$UNIT"
    systemctl daemon-reload
    say "Service arrêté et retiré."
    [ ! -d "$UNIT.d" ] || say "Tes propres réglages du service restent dans $UNIT.d"
  fi
  if [ -f "$PREFIX/install.conf" ]; then
    rm -rf -- "$PREFIX"
    say "Effacé : $PREFIX"
  fi
  if [ "$BUILD_USER" = motorcoop-build ] && id -u motorcoop-build >/dev/null 2>&1; then userdel motorcoop-build; fi
  if [ -n "$purge" ]; then
    rm -rf -- "$DATA"
    rm -f -- "$ENV_FILE"
    if [ "$RUN_USER" = motorcoop ] && id -u motorcoop >/dev/null 2>&1; then userdel motorcoop; fi
    say "Effacés : les classements ($DATA) et les réglages ($ENV_FILE)."
  elif [ -d "$DATA" ]; then
    # l'utilisateur reste propriétaire des fichiers : son numéro ne doit pas être redonné à un autre
    say "Conservés : les classements ($DATA), les réglages et l'utilisateur motorcoop."
    say "Pour tout effacer : curl -fsSL https://raw.githubusercontent.com/$REPO/$DEFAULT_REF/deploy/setup.sh | bash -s -- --uninstall --purge"
  fi
  say "MotorCoop est désinstallé."
}

main() {
  umask 022
  cd / # le dossier courant peut avoir été effacé, ou être illisible pour les utilisateurs du jeu
  PATH=$PATH:/usr/local/sbin:/usr/sbin:/sbin
  trap cleanup EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM

  case "${1:-}" in
    '') ;;
    --uninstall)
      uninstall "${2:-}"
      return
      ;;
    *) die "option inconnue : $1" "Ce script s'utilise sans option, ou avec --uninstall." ;;
  esac

  SOURCES_URL=${MIRROR:-https://codeload.github.com}/$REPO/tar.gz
  NODE_URL=${MIRROR:-https://nodejs.org}/dist/latest-v$NODE_MAJOR.x
  REF=${MOTORCOOP_REF:-$DEFAULT_REF}
  DOMAIN=${MOTORCOOP_DOMAIN:-$(value_of DOMAIN "$PREFIX/install.conf")}
  DOMAIN=${DOMAIN:-$DEFAULT_DOMAIN}
  DOMAIN=${DOMAIN,,}
  SNIPPET=$(value_of SNIPPET "$PREFIX/install.conf")
  SNIPPET_SUM=$(value_of SNIPPET_SUM "$PREFIX/install.conf")

  check_system
  prepare
  step "Le jeu"
  fetch_sources
  install_node
  choose_route
  choose_trust
  choose_port
  if [ "$(cat "$PREFIX/current/REVISION" 2>/dev/null || true)" = "$COMMIT $NODE_VERSION" ]; then
    RELEASE=$(basename -- "$(readlink -- "$PREFIX/current")")
    say "La version ${COMMIT:0:7} est déjà installée."
  else
    build_release
  fi
  activate
  save_state
  prune
  nginx_step
  [ -z "$MANUAL" ] || say "Le site n'a pas été modifié. La suite est affichée à la fin."
  save_state
  summary
}

# Tout est défini avant cette ligne : un téléchargement coupé en route n'exécute rien.
main "$@" </dev/null
