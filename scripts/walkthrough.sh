#!/bin/bash
# A temporary copy for the walkthrough in docs/walkthrough. It keeps running between the sections.
# It has its own database, network, images, port (8090) and accounts. Never the real copy.
# Usage: walkthrough.sh up | test [playwright options] | down
set -euo pipefail
cd "$(dirname "$0")/.."
project=calibo-walk; folder="${WALK_FOLDER:-${TMPDIR:-/tmp}/calibo-walk}"; url=http://localhost:8090
rand() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c "${1:-40}" || true; }
dc() { docker compose -p "$project" --env-file "$folder/env" -f docker-compose.yml "$@"; }
case "${1:-}" in
  up)
    umask 077; mkdir -p "$folder"
    if [ ! -f "$folder/env" ]; then
      cat > "$folder/env" <<ENV
APP_ENV=development
POSTGRES_PASSWORD=$(rand)
MIGRATION_DB_PASSWORD=$(rand)
APP_DB_PASSWORD=$(rand)
JWT_SECRET=$(rand 48)
CORS_ORIGINS=$url
WEB_PORT=8090
NET_PREFIX=172.30.52
IMAGE_SUFFIX=-walk
COOKIE_SECURE=true
DESIGN_PREVIEW=0
RATE_LIMIT_LOGIN_PER_MINUTE=200
RATE_LIMIT_API_PER_MINUTE=20000
RATE_LIMIT_UPLOAD_PER_HOUR=5000
FAKE_LLM_DELAY=0.2
ENV
      printf 'export E2E_EMAIL="walk-%s@example.com" E2E_PASSWORD="%s"\n' "$(rand 8 | tr 'A-Z' 'a-z')" "$(rand 28)" > "$folder/admin"
    fi
    dc up -d --build --wait >"$folder/up.log" 2>&1 || { tail -40 "$folder/up.log"; exit 1; }
    dc restart fake-llm >/dev/null 2>&1   # Its program is a mounted file, so a change needs a restart.
    . "$folder/admin"
    dc exec -T api python -m app.cli create-admin --name "Walk Admin" --email "$E2E_EMAIL" --password-stdin <<<"$E2E_PASSWORD" 2>&1 | tail -1 || true ;;
  test)
    shift; . "$folder/admin"
    export E2E_URL=$url WALK_PROJECT=$project WALK_ENV="$folder/env" WALK_OUT="$PWD/docs/walkthrough"
    cd frontend && npx playwright test -c e2e/walk/playwright.config.ts "$@" ;;
  down)
    dc down -v --rmi local >/dev/null 2>&1 || true
    docker image rm calibo-evaluation-{api,web,db}-walk >/dev/null 2>&1 || true
    rm -rf "$folder"
    left=$(docker ps -aq --filter "label=com.docker.compose.project=$project"; docker volume ls -q --filter "label=com.docker.compose.project=$project")
    [ -z "$left" ] && echo "Temporary copy deleted." || { echo "WARNING: something is left over: $left"; exit 1; } ;;
  *) sed -n '2,5p' "$0"; exit 1 ;;
esac
