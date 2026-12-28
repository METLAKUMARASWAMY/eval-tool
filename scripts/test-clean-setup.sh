#!/bin/bash
# Proves that the README is enough: an empty machine (Docker in Docker) gets only the files of this
# project and runs the commands that stand in the README. Then sign-in, sample data, backup, restore.
# Usage: test-clean-setup.sh      Needs the internet, about 5 GB of free disk space and 10 minutes.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
box="calibo-clean-$$"; finished=0; status=0; log=$(mktemp)
cleanup() {
  docker rm -fv "$box" >/dev/null 2>&1 || true; docker volume rm "$box" >/dev/null 2>&1 || true; rm -f "$log"
  if docker volume ls -q | grep -qx "$box"; then echo "WARNING: the volume $box is left over"; else echo "Empty machine deleted."; fi
  [ $finished = 1 ] || { echo "FAIL  the test stopped before its end"; exit 1; }
}
trap cleanup EXIT; trap 'exit 130' INT; trap 'exit 143' TERM HUP
ok() { if "${@:2}" >"$log" 2>&1; then echo "ok    $1"; else echo "FAIL  $1"; tail -25 "$log"; status=1; fi; }
must() { ok "$@"; [ $status = 0 ] || { finished=1; exit 1; }; }
inside() { docker exec "$box" bash -c "cd /root/eval-tool && $1"; }

docker run -d --privileged --name "$box" -v "$box:/var/lib/docker" docker:dind >/dev/null 2>"$log" || { cat "$log"; exit 1; }
for _ in $(seq 60); do docker exec "$box" docker info >/dev/null 2>&1 && break; sleep 1; done
# What a normal computer has: bash, git, curl, shasum. "expect" plays the person at the keyboard.
docker exec "$box" apk add -q bash git curl perl-utils openssl expect
[ "$(docker exec "$box" docker images -q | wc -l | tr -d ' ')" = 0 ] && echo "ok    the machine has no images"
# The files that are in Git, or would be with the next commit. No .env, no backups, no node_modules.
docker exec "$box" mkdir -p /root/eval-tool
git ls-files -co --exclude-standard -z | COPYFILE_DISABLE=1 tar --null -cf - -T - | docker exec -i "$box" tar -xf - -C /root/eval-tool
ok "no .env in the copy" inside '[ ! -e .env ]'

# The commands come from the numbered list of the README, not from this script.
step() { sed -n "/^## Start it/,/^## Settings/s/^$1\\. .*\`\\([^\`]*\\)\`\$/\\1/p" README.md; }
for n in 1 2 3; do [ -n "$(step $n)" ] || { echo "FAIL  the README has no command in step $n"; exit 1; }; echo "      step $n: $(step $n)"; done
must "README step 1" inside "$(step 1)"
start=$(date +%s); must "README step 2" inside "$(step 2)"; echo "      built and started in $(($(date +%s) - start)) s"
password=$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 28 || true)
docker exec -i "$box" bash -c 'umask 077; cat > /root/pw' <<<"$password"
cat <<'X' | docker exec -i "$box" bash -c 'cat > /root/admin.exp'
set timeout 60
log_user 0
set f [open /root/pw]; gets $f password; close $f
spawn bash -c "cd /root/eval-tool && $env(COMMAND)"
expect {
  "*assword*: " { send -- "$password\r"; exp_continue }
  "*mail: "      { send -- "clean@example.com\r"; exp_continue }
  "*ame: "       { send -- "Clean Admin\r"; exp_continue }
  timeout { puts "The command waits for something else."; exit 1 }
  eof
}
puts $expect_out(buffer)
exit [lindex [wait] 3]
X
must "README step 3, typed by hand" docker exec -e COMMAND="$(step 3)" "$box" expect /root/admin.exp

cat <<'X' | docker exec -i "$box" bash -c 'cat > /root/look.sh'
# Signs in and prints the names of the hackathons.
set -e; api=http://localhost:8088/api/v1; jar=$(mktemp)
printf '{"email":"clean@example.com","password":"%s"}' "$(cat /root/pw)" |
  curl -sf -c "$jar" -H 'content-type: application/json' -H 'origin: http://localhost:8088' -d @- "$api/auth/login" >/dev/null
curl -sf -b "$jar" "$api/hackathons" | grep -o '"name":"[^"]*"' | sort
X
ok "README step 4: the page opens" inside 'curl -sf http://localhost:8088/login | grep -q "<div id=\"root\""'
ok "README step 4: sign in, no hackathon yet" docker exec "$box" bash -c 'out=$(bash /root/look.sh) && [ -z "$out" ]'
ok "sample data" inside ./scripts/add-demo.sh
ok "backup" inside './scripts/backup.sh /root/backup'
ok "delete everything, start again, new Admin" inside 'docker compose down -v && docker compose up -d --wait && head -c 18 /dev/urandom | base64 | docker compose exec -T api python -m app.cli create-admin --name Other --email other@example.com --password-stdin'
ok "restore" inside './scripts/restore.sh /root/backup --yes'
ok "the first Admin signs in and sees both sample hackathons" docker exec "$box" bash -c 'bash /root/look.sh | tee /dev/stderr | grep -c "DEMO" | grep -qx 2'
finished=1
[ $status = 0 ] && echo "Clean setup with only the README: everything passed."
exit $status
