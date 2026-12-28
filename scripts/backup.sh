#!/bin/bash
# Saves the database and all uploaded files of the running app. Nobody has to stop working.
# Usage: backup.sh [folder]        Without a folder: backups/<date and time>. BACKUPS=/other/place changes "backups"
# The backup holds everything people uploaded and all accounts. Keep it as safe as the server.
# It does not hold .env. Keep a copy of .env in another safe place.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
to=${1:-${BACKUPS:-backups}/$(date +%Y-%m-%d_%H%M%S)}
[ ! -e "$to" ] || { echo "$to already exists. Nothing was saved."; exit 1; }
part="$to.unfinished"
rm -rf "$part"; mkdir -p "$part"
trap 'rm -rf "$part"' EXIT   # Never leave half a backup that looks like a whole one.

docker compose exec -T db pg_dump -U postgres -Fc calibo > "$part/database.dump"
# After the database: a file that is new in between is only extra, never missing.
docker compose exec -T api tar -C /data -cf - . > "$part/uploads.tar"

docker compose exec -T db pg_restore --list < "$part/database.dump" > "$part/list"
grep -q "TABLE DATA public users" "$part/list" || { echo "The database copy is not complete. Nothing was saved."; exit 1; }
rm "$part/list"
files=$(tar -tf "$part/uploads.tar" | grep -vc '/$' || true)
(cd "$part" && shasum -a 256 database.dump uploads.tar > SHA256SUMS)
mv "$part" "$to"
echo "Saved in $to: the database ($(du -h "$to/database.dump" | cut -f1 | tr -d ' ')) and $files uploaded files."
