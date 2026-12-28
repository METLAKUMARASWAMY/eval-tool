#!/bin/bash
# Puts a backup of scripts/backup.sh back. Everything in the app now is replaced.
# Usage: restore.sh <folder> [--yes]        --yes does not ask
# The app must be set up (.env) and running. It can be new and empty.
set -euo pipefail
cd "$(dirname "$0")/.."
from=${1:-}
[ -n "$from" ] && [ -f "$from/SHA256SUMS" ] || { echo "Usage: restore.sh <folder made by backup.sh> [--yes]"; exit 1; }

# Check the backup before anything is deleted.
(cd "$from" && shasum -a 256 -c SHA256SUMS >/dev/null 2>&1) || { echo "This backup is damaged. Nothing was changed."; exit 1; }
if tar -tf "$from/uploads.tar" | grep -qE '^/|(^|/)\.\.(/|$)'; then echo "This backup has unsafe file names. Nothing was changed."; exit 1; fi
docker compose exec -T db pg_restore --list < "$from/database.dump" >/dev/null || { echo "The app is not running, or the database copy cannot be read. Nothing was changed."; exit 1; }

if [ "${2:-}" != --yes ]; then
  echo "This replaces ALL accounts, hackathons, results and files in the app with the backup $from."
  read -r -p 'Type "restore" to go on: ' answer
  [ "$answer" = restore ] || { echo "Nothing was changed."; exit 1; }
fi

./scripts/backup.sh "${BACKUPS:-backups}/$(date +%Y-%m-%d_%H%M%S)_before-restore"
docker compose stop web api worker
trap 'echo "The restore did not finish. The app is stopped. Run it again, or restore the before-restore backup."' ERR
# First into a second database. If that fails, the old one is still there.
docker compose exec -T db psql -q -U postgres -v ON_ERROR_STOP=1 -c "SET client_min_messages = warning" -c "DROP DATABASE IF EXISTS calibo_new" -c "CREATE DATABASE calibo_new TEMPLATE template0"
docker compose exec -T db pg_restore -U postgres --exit-on-error --single-transaction -d calibo_new < "$from/database.dump"
docker compose run --rm --no-deps -T api sh -c 'find /data -mindepth 1 -delete && tar -C /data -xf -' < "$from/uploads.tar"
docker compose exec -T db psql -q -U postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE calibo WITH (FORCE)" -c "ALTER DATABASE calibo_new RENAME TO calibo" \
  -c "REVOKE ALL ON DATABASE calibo FROM PUBLIC" -c "GRANT CONNECT ON DATABASE calibo TO calibo_owner, calibo_app"
# Also brings the database of an older backup up to date.
docker compose up -d --wait >/dev/null 2>&1 || { docker compose ps; false; }
docker compose exec -T db psql -U postgres -d calibo -At -F ' ' -c \
  "SELECT 'Restored:', (SELECT count(*) FROM users), 'accounts,', (SELECT count(*) FROM hackathons), 'hackathons,', (SELECT count(*) FROM submissions), 'uploads.'"
