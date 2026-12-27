#!/bin/bash
# Checks a running copy from the outside. Usage: smoke-test.sh http://localhost:8088 [curl options]
set -uo pipefail
base=$1; shift; opts=("$@"); failed=0
req() { curl -s -m 10 ${opts[@]+"${opts[@]}"} "$@"; }
code() { req -o /dev/null -w '%{http_code}' --path-as-is "$@"; }
is() { if [ "$2" = "$3" ]; then echo "ok    $1 ($3)"; else echo "FAIL  $1: expected $2, got $3"; failed=1; fi; }

[ "$(code "$base/api/v1/health")" = 200 ] || { echo "FAIL  $base is not reachable or not ready"; exit 1; }

for p in /.env /.git/config /.git/HEAD /backup.sql /db.dump /evaltool.db /app.log /assets/ /legacy/README.md \
  /docker-compose.yml /package.json /assets/../../../etc/passwd /..%2f..%2f.env /assets/index.js.map; do
  c=$(code "$base$p"); case "$c" in 400|403|404) echo "ok    blocked $p ($c)";; *) echo "FAIL  $p returned $c"; failed=1;; esac
done
for p in /uploads/ /data/; do
  # Unknown pages show the app itself, never a folder listing.
  if [ "$(req "$base$p")" = "$(req "$base/")" ]; then echo "ok    $p shows only the app page"; else echo "FAIL  $p shows something else"; failed=1; fi
done
for p in /docs /redoc /openapi.json; do
  if req "$base$p" | grep -qiE 'swagger|redoc|"openapi"'; then echo "FAIL  $p shows API docs"; failed=1; else echo "ok    no API docs at $p"; fi
done
for p in / /api/v1/health; do
  h=$(req -D - -o /dev/null "$base$p" | tr 'A-Z' 'a-z')
  for want in "content-security-policy:" "frame-ancestors 'none'" "strict-transport-security:" "x-content-type-options: nosniff" "referrer-policy:" "permissions-policy:"; do
    grep -qF "$want" <<<"$h" && echo "ok    $p has $want" || { echo "FAIL  $p misses $want"; failed=1; }
  done
  is "$p sends one CSP header" 1 "$(grep -c '^content-security-policy:' <<<"$h")"
  grep -qE 'unsafe-(inline|eval)' <<<"$h" && { echo "FAIL  $p allows unsafe scripts"; failed=1; } || echo "ok    $p has no unsafe-inline or unsafe-eval"
  grep -qE '^server:.*[0-9]|uvicorn|x-powered-by' <<<"$h" && { echo "FAIL  $p shows a version"; failed=1; } || echo "ok    $p shows no version"
done
is "wrong origin gets no CORS header" 0 "$(req -D - -o /dev/null -H 'Origin: https://evil.example' "$base/api/v1/health" | grep -ci '^access-control-allow-origin')"
grep -q '"NOT_FOUND"' <<<"$(req "$base/api/v1/none.pdf")" && echo "ok    API addresses with an extension reach the API" || { echo "FAIL  API addresses with an extension are blocked"; failed=1; }
is "users need sign-in" 401 "$(code "$base/api/v1/users")"
is "large body refused" 413 "$(head -c 1200000 /dev/zero | code -X POST -H 'Content-Type: application/json' --data-binary @- "$base/api/v1/auth/login")"
zip="$base/api/v1/hackathons/00000000-0000-0000-0000-000000000000/submissions"
is "upload needs sign-in" 401 "$(head -c 1200000 /dev/zero | code -X POST --data-binary @- "$zip")"
is "upload over 101 MB refused" 413 "$(code -X POST -H 'Content-Length: 120000000' -d x "$zip")"
last=""; for i in 1 2 3 4 5 6; do
  last=$(code -X POST -H 'Content-Type: application/json' -H "X-Forwarded-For: 192.0.2.$i" -H "X-Real-IP: 192.0.2.$i" -d "{\"email\":\"n$i@example.com\",\"password\":\"x\"}" "$base/api/v1/auth/login")
done
is "6th login in a minute refused, even with fake IP headers" 429 "$last"
exit $failed
