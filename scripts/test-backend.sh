#!/bin/bash
# Runs a command (default: all backend tests) against a throwaway PostgreSQL container
# that is set up with the same database users as the real app.
set -euo pipefail
cd "$(dirname "$0")/../backend"
name="calibo-test-db-$$"
rand() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 40 || true; }
export POSTGRES_PASSWORD MIGRATION_DB_PASSWORD APP_DB_PASSWORD JWT_SECRET
POSTGRES_PASSWORD=$(rand) MIGRATION_DB_PASSWORD=$(rand) APP_DB_PASSWORD=$(rand) JWT_SECRET=$(rand)
../scripts/get-tokenizers.sh >/dev/null
.venv/bin/python ../tools/get_fonts.py fonts >/dev/null
export DATA_DIR TOKENIZER_DIR="$PWD/tokenizers" FONT_DIR="$PWD/fonts"; DATA_DIR=$(mktemp -d)
# -v also deletes unnamed volumes of the container.
trap 'rm -rf "$DATA_DIR"; docker rm -fv "$name" >/dev/null 2>&1 || true' EXIT
trap 'exit 130' INT; trap 'exit 143' TERM HUP
# The data is kept in memory, so there is no volume at all, even if this script is killed.
docker run -d --rm --name "$name" --tmpfs /var/lib/postgresql/data:size=2g -p 127.0.0.1::5432 -e POSTGRES_DB=calibo \
  -e POSTGRES_PASSWORD -e MIGRATION_DB_PASSWORD -e APP_DB_PASSWORD \
  -v "$PWD/../deploy/db/10-users.sh:/docker-entrypoint-initdb.d/10-users.sh:ro" \
  postgres:17-alpine >/dev/null
port=$(docker port "$name" 5432/tcp | head -1 | sed 's/.*://')
for _ in $(seq 60); do
  # The entrypoint restarts the server once after setup, so check over TCP.
  docker exec "$name" pg_isready -q -h 127.0.0.1 -U postgres && break
  sleep 0.5
done
export APP_ENV=development CORS_ORIGINS=http://localhost:8088 TRUSTED_PROXIES=10.9.9.9/32
export DATABASE_URL="postgresql+psycopg://calibo_app:$APP_DB_PASSWORD@127.0.0.1:$port/calibo"
export MIGRATION_DATABASE_URL="postgresql+psycopg://calibo_owner:$MIGRATION_DB_PASSWORD@127.0.0.1:$port/calibo"
export TEST_SUPERUSER_URL="postgresql+psycopg://postgres:$POSTGRES_PASSWORD@127.0.0.1:$port/calibo"
export PATH="$PWD/.venv/bin:$PATH"
if [ $# -gt 0 ]; then "$@"; else
  alembic upgrade head
  alembic check
  python -m pytest
fi
