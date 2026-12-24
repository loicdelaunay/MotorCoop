#!/bin/sh
# Produit dist/motorcoop.tar.gz : tout ce qu'il faut pour tourner sur un serveur qui n'a que Node.
#   sh deploy/pack.sh             construit puis emballe
#   sh deploy/pack.sh --no-build  emballe le dossier dist tel qu'il est
set -eu
cd "$(dirname "$0")/.."

[ "${1:-}" = "--no-build" ] || npm run build

for f in dist/server/index.js dist/server/verify-worker.js dist/client/index.html node_modules/ws/package.json; do
  [ -f "$f" ] || { echo "Il manque $f : lance « npm ci » puis « npm run build »." >&2; exit 1; }
done

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
app="$stage/motorcoop"
mkdir -p "$app/dist" "$app/node_modules"
cp -Rp dist/server dist/client "$app/dist/"
cp -Rp node_modules/ws "$app/node_modules/"
cp -Rp deploy "$app/"
cp package.json "$app/"
# lisible par l'utilisateur du service, quels que soient les droits par défaut de cette machine
chmod -R a+rX "$app"

# COPYFILE_DISABLE : sur macOS, évite de semer des fichiers « ._ » dans l'archive
COPYFILE_DISABLE=1 tar -czf dist/motorcoop.tar.gz -C "$stage" motorcoop
echo "dist/motorcoop.tar.gz ($(du -h dist/motorcoop.tar.gz | cut -f1))"
