#!/bin/bash
# Tests the whole app in a separate, temporary copy: its own database, network, images and port.
# It creates its own user with a random password and deletes everything at the end.
# Usage: test-app.sh [playwright options]
# E2E_BROWSER=firefox or E2E_BROWSER=webkit runs the same tests in the engine of Firefox or Safari.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d); project="calibo-selftest-$$"
rand() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c "${1:-40}" || true; }
settings() {
  cat <<ENV
APP_ENV=development
POSTGRES_PASSWORD=$pg
MIGRATION_DB_PASSWORD=$owner
APP_DB_PASSWORD=$app
JWT_SECRET=$jwt
CORS_ORIGINS=http://localhost:8089
WEB_PORT=8089
NET_PREFIX=172.30.51
IMAGE_SUFFIX=-selftest
COOKIE_SECURE=$secure
DESIGN_PREVIEW=1
RATE_LIMIT_LOGIN_PER_MINUTE=$1
RATE_LIMIT_API_PER_MINUTE=$2
ENV
}
umask 077
# Safari does not keep secure cookies on http://localhost. With https it does.
secure=true; [ "${E2E_BROWSER:-}" != webkit ] || secure=false
pg=$(rand) owner=$(rand) app=$(rand) jwt=$(rand 48)
# A run that was killed could not clean up. Its number is the process that is gone now.
for old in $(docker volume ls -q --filter label=com.docker.compose.project | sed -nE 's/^calibo-selftest-([0-9]+)_.*/\1/p' | sort -u); do
  kill -0 "$old" 2>/dev/null && continue
  echo "Deleting what the stopped test run $old left behind."
  POSTGRES_PASSWORD=x MIGRATION_DB_PASSWORD=x APP_DB_PASSWORD=x JWT_SECRET=x CORS_ORIGINS=x \
    docker compose -p "calibo-selftest-$old" --env-file /dev/null -f docker-compose.yml down -v >/dev/null 2>&1 || true
done
dc() { docker compose -p "$project" --env-file "$work/env" -f docker-compose.yml "$@"; }
cleanup() {
  dc down -v --rmi local >"$work/down.log" 2>&1 || cat "$work/down.log"
  docker image rm calibo-evaluation-{api,web,db}-selftest >/dev/null 2>&1 || true
  rm -rf "$work"
  left=$(docker ps -aq --filter "label=com.docker.compose.project=$project"; docker volume ls -q --filter "label=com.docker.compose.project=$project")
  [ -z "$left" ] && echo "Temporary user, database and containers deleted." || echo "WARNING: something is left over: $left"
}
trap cleanup EXIT
trap 'exit 130' INT; trap 'exit 143' TERM HUP   # Also clean up when it is stopped.

settings 100 5000 > "$work/env"   # High limits, so many quick tests do not block each other.
echo "Starting a temporary copy..."
dc up -d --build --wait >"$work/up.log" 2>&1 || { tail -40 "$work/up.log"; dc logs --tail 40; exit 1; }
export E2E_URL=http://localhost:8089 E2E_EMAIL="selftest-$(rand 8 | tr 'A-Z' 'a-z')@example.com" E2E_PASSWORD
E2E_PASSWORD=$(rand 28)
dc exec -T api python -m app.cli create-admin --name "Self test" --email "$E2E_EMAIL" --password-stdin <<<"$E2E_PASSWORD"
E2E_SEEDED=$(dc exec -T api python - < tools/seed/many.py); export E2E_SEEDED   # 200 made-up teams.
status=0
(cd frontend && npx playwright test "$@") || { status=1; dc logs --tail 60 worker; }
settings 5 100 > "$work/env"      # The real limits for the outside checks.
dc up -d --wait api >"$work/up.log" 2>&1 || { tail -20 "$work/up.log"; exit 1; }
./scripts/smoke-test.sh "$E2E_URL" || status=1
if dc logs api worker web db 2>&1 | grep -qF -e "$E2E_PASSWORD" -e "$jwt" -e "$app"; then echo "FAIL  a secret is in the logs"; status=1; else echo "ok    no password or key in any log"; fi
exit $status
