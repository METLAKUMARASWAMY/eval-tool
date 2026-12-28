#!/bin/bash
# Tests production mode in a temporary copy: https with its own certificate, the worker, and the real
# limits. Then it makes a backup, deletes everything, sets the app up again with new passwords,
# restores, and compares every row of the database, every file and what an Admin sees.
# Usage: test-production.sh          The browsers: E2E_CHANNEL=chrome for Chrome instead of Chromium
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d); project="calibo-prodtest-$$"; url=https://localhost:8444
rand() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c "${1:-40}" || true; }
umask 077
export COMPOSE_PROJECT_NAME=$project COMPOSE_ENV_FILES="$work/env" COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml BACKUPS="$work/backups"
new_passwords() { pg=$(rand) owner=$(rand) app=$(rand) jwt=$(rand 48); }
settings() {
  cat > "$work/env" <<ENV
APP_ENV=production
POSTGRES_PASSWORD=$pg
MIGRATION_DB_PASSWORD=$owner
APP_DB_PASSWORD=$app
JWT_SECRET=$jwt
CORS_ORIGINS=$url
HTTP_PORT=127.0.0.1:8091
HTTPS_PORT=127.0.0.1:8444
NET_PREFIX=172.30.53
IMAGE_SUFFIX=-prodtest
TLS_CERT_DIR=$work/certs
RATE_LIMIT_LOGIN_PER_MINUTE=$1
RATE_LIMIT_API_PER_MINUTE=$2
ENV
}
exec 3>&1; finished=0
cleanup() {
  exec >&3 2>&1   # Also visible when the script stopped inside a check.
  docker compose down -v --rmi local >/dev/null 2>&1 || true
  docker image rm calibo-evaluation-{api,web-prod,db}-prodtest >/dev/null 2>&1 || true
  rm -rf "$work"
  left=$(docker ps -aq --filter "label=com.docker.compose.project=$project"; docker volume ls -q --filter "label=com.docker.compose.project=$project")
  [ -z "$left" ] && echo "Temporary copy deleted." || echo "WARNING: something is left over: $left"
  [ $finished = 1 ] || { echo "FAIL  the test stopped before its end"; exit 1; }
}
trap cleanup EXIT; trap 'exit 130' INT; trap 'exit 143' TERM HUP
status=0
ok() { if "${@:2}" >"$work/step.log" 2>&1; then echo "ok    $1"; else echo "FAIL  $1"; tail -15 "$work/step.log"; status=1; fi; }
up() { docker compose up -d --build --wait >"$work/up.log" 2>&1 || { tail -40 "$work/up.log"; docker compose logs --tail 30; exit 1; }; }
admin() { docker compose exec -T api python -m app.cli create-admin --name "$1" --email "$2" --password-stdin <<<"$3"; }

mkdir "$work/certs"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost -addext subjectAltName=DNS:localhost \
  -keyout "$work/certs/privkey.pem" -out "$work/certs/fullchain.pem" 2>/dev/null
chmod 755 "$work" "$work/certs"; chmod 644 "$work/certs/"*   # User 101 of the web server reads them.

new_passwords; settings 100 5000
echo "Starting production mode..."; up
export E2E_URL=$url E2E_OWN_CERTIFICATE=1 E2E_EMAIL="prodtest-$(rand 8 | tr 'A-Z' 'a-z')@example.com" E2E_PASSWORD
E2E_PASSWORD=$(rand 28)
admin "Production test" "$E2E_EMAIL" "$E2E_PASSWORD"
# The sample ZIPs go through the worker, both fake judges, reviews and reports.
(cd frontend && npx playwright test signin phase2 problem) || status=1
(cd frontend && E2E_CHANNEL="" E2E_BROWSER=firefox npx playwright test signin phase3) || status=1
(cd frontend && E2E_CHANNEL="" E2E_BROWSER=webkit npx playwright test signin phase4) || status=1

is() { [ "$1" = "$2" ] || { echo "expected $1, got $2"; return 1; }; }
place() { curl -sk -o /dev/null -w '%{http_code} %{redirect_url}' "$1"; }
ok "http goes to https" is "301 https://localhost/login?next=1" "$(place 'http://localhost:8091/login?next=1')"
tls() { openssl s_client -connect localhost:8444 "$@" </dev/null 2>&1 || true; }
ok "TLS 1.1 is refused by the server" grep -q "alert protocol version" <(tls -tls1_1 -cipher 'DEFAULT:@SECLEVEL=0')
ok "TLS 1.3 works" grep -q "TLSv1.3" <(tls -tls1_3)
html() { docker compose exec -T web sh -c "cd /usr/share/nginx/html && $1"; }
ok "the program of the page is there" is yes "$(html 'grep -rq "Needs review" assets && echo yes')"
ok "no design preview in the program of the page" is 0 "$(html 'grep -rlE "Design preview|Sample Admin" . | wc -l' | tr -d ' ')"
ok "no source maps" is 0 "$(html 'find . -name "*.map" | wc -l' | tr -d ' ')"
ok "no demo data in production" grep -q "does not run in production" <(./scripts/add-demo.sh 2>&1)
ok "only the web server has ports" is web "$(docker compose ps --format '{{.Service}} {{.Ports}}' | awk '/->/{print $1}')"

state() {   # Every row of every table, the structure, and every file. Only the worker's sign of life is left out.
  docker compose exec -T db psql -U postgres -d calibo -At <<'SQL'
SELECT format('SELECT %L, count(*), md5(coalesce(string_agg(r, chr(10) ORDER BY r), '''')) FROM (SELECT (to_jsonb(t) - ''worker_seen_at'')::text r FROM %I t) x', tablename, tablename)
FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename \gexec
SELECT datacl FROM pg_database WHERE datname = 'calibo';
SQL
  # PostgreSQL writes the same list of allowed values with other brackets after a restore. One form for both.
  docker compose exec -T db pg_dump -U postgres --schema-only calibo | grep -vE '^\\(un)?restrict|^--|^$' |
    sed -E "s/\(('[A-Z_0-9]+'::character varying)\)::text/\1/g; s/\(ARRAY\[([^]]*)\]\)::text\[\]/ARRAY[\1]/g"
  docker compose exec -T api sh -c 'cd /data && find . -type f -exec sha256sum {} + | sort -k2'
}
quiet() { local a b; a=$(state); for _ in 1 2 3 4 5 6; do sleep 3; b=$(state); [ "$a" = "$b" ] && { echo "$a"; return; }; a=$b; done; echo "The app does not come to rest." >&2; return 1; }
python3 tools/seed/snapshot.py "$url" > "$work/seen1"
quiet > "$work/state1"
grep -c "^200 .*/report/pdf" "$work/seen1" | sed "s/^/PDF reports compared: /"
echo "Before: $(grep -cE '^[a-z_]+\|[0-9]+\|[0-9a-f]{32}$' "$work/state1") tables, $(awk -F'|' '/^[a-z_]+\|[0-9]+\|[0-9a-f]+$/{n+=$2} END{print n}' "$work/state1") rows, $(grep -cE '^ALTER TABLE|^CREATE|^GRANT|CONSTRAINT' "$work/state1") rules, $(grep -c '  \./' "$work/state1") files, $(wc -l < "$work/seen1" | tr -d ' ') addresses of the API"

ok "backup" ./scripts/backup.sh "$work/backup"
ok "a second backup never writes over the first" sh -c "! ./scripts/backup.sh '$work/backup'"
cp -R "$work/backup" "$work/broken"; printf x | dd of="$work/broken/uploads.tar" bs=1 seek=2000 conv=notrunc 2>/dev/null
ok "a damaged backup is refused" sh -c "! ./scripts/restore.sh '$work/broken' --yes"
ok "without the word restore nothing happens" sh -c "! echo no | ./scripts/restore.sh '$work/backup'"
quiet > "$work/state2"; ok "after both refusals everything is as before" cmp "$work/state1" "$work/state2"

echo "Deleting this copy and setting it up again with new passwords..."
docker compose down -v >/dev/null 2>&1; new_passwords; settings 100 5000; up
admin "Somebody else" "other@example.com" "$(rand 28)"
ok "restore on the new, empty setup" ./scripts/restore.sh "$work/backup" --yes
quiet > "$work/state3"
ok "every row, the structure, all rights and every file are the same" diff "$work/state1" "$work/state3"
python3 tools/seed/snapshot.py "$url" > "$work/seen2" || true
ok "the same Admin signs in and sees the same, reports and code included" diff "$work/seen1" "$work/seen2"
ok "a safety copy of the replaced data was made" sh -c "ls -d '$work'/backups/*_before-restore/SHA256SUMS"
(cd frontend && npx playwright test phase3) || { status=1; }   # New uploads and evaluations still work.

settings 5 100; docker compose up -d --wait >/dev/null 2>&1
./scripts/smoke-test.sh "$url" -k || status=1
if docker compose logs 2>&1 | grep -qF -e "$E2E_PASSWORD" -e "$jwt" -e "$app"; then echo "FAIL  a secret is in the logs"; status=1; else echo "ok    no password or key in any log"; fi
finished=1
[ $status = 0 ] && echo "Production mode, backup and restore: everything passed."
exit $status
