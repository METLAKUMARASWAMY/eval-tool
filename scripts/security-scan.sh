#!/bin/bash
# Runs every scanner of the security audit: gitleaks, bandit, pip-audit, npm audit, semgrep and grype.
# Usage: security-scan.sh
# Rules and lists of known problems are downloaded first. Semgrep and grype then read our code and
# images in a container without a network, so nothing can be sent out.
# Fails on every finding that is not in scripts/security-accepted.txt. SECURITY_AUDIT.md has the reasons.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)"
SEMGREP=semgrep/semgrep@sha256:2408c330d17e5454690bb878ecbe48161ca20dca131c763128f0dc4b01e27d40
GRYPE=anchore/grype@sha256:4a04a5aa499cf7b31034a7a64adc098d642ab35b76535db878503dfacf8e9a77
RULES="security-audit owasp-top-ten secrets sql-injection jwt python javascript typescript react dockerfile docker-compose nginx"
keep=${SCAN_FOLDER:-}
work=${keep:-$(mktemp -d)}
mkdir -p "$work/rules" "$work/src" "$work/db" "$work/img"
trap 'docker image rm calibo-scan-api calibo-scan-web calibo-scan-db >/dev/null 2>&1; rm -rf "$work/src" "$work/img"; [ -n "$keep" ] || rm -rf "$work"' EXIT
failed=0
step() { local name=$1; shift; if "$@" >"$work/step.log" 2>&1; then echo "ok    $name"; else echo "FAIL  $name"; tail -25 "$work/step.log"; failed=1; fi; }

step "gitleaks: no secret in the Git history" ./scripts/scan-secrets.sh history
step "bandit: our Python code" sh -c 'cd backend && .venv/bin/bandit -q -r app && .venv/bin/bandit -q -r ../tools -x ../tools/similarity/projects -ll -s B104,B310'
step "pip-audit: Python packages" sh -c 'cd backend && .venv/bin/pip-audit --require-hashes --disable-pip -r requirements-dev.txt'
step "npm audit: website packages" sh -c 'cd frontend && npm audit --audit-level=low'

semgrep() {
  local config="" name
  for name in $RULES; do
    [ -s "$work/rules/$name.yml" ] || curl -fsSL "https://semgrep.dev/c/p/$name" -o "$work/rules/$name.yml" || return 1
    config="$config --config /w/rules/$name.yml"
  done
  # Our files as they are now, also new ones. Files that Git ignores, such as .env, are left out.
  rm -rf "$work/src"; mkdir "$work/src"
  git ls-files -co --exclude-standard -z | tar --null -cf - -T - | tar -xf - -C "$work/src" || return 1
  echo "# Leave nothing out." > "$work/src/.semgrepignore"
  # shellcheck disable=SC2086
  docker run --rm --network none -v "$work:/w" "$SEMGREP" semgrep scan --metrics off --disable-version-check \
    $config --json -o /w/semgrep.json /w/src || return 1
}
images() {
  docker build -q -t calibo-scan-api -f backend/Dockerfile . && docker build -q -t calibo-scan-db deploy/db &&
    docker build -q -t calibo-scan-web --target production -f frontend/Dockerfile . || return 1
  docker run --rm -v "$work/db:/db" -e GRYPE_DB_CACHE_DIR=/db "$GRYPE" db update || return 1
  local name
  for name in api web db; do
    docker save "calibo-scan-$name" -o "$work/img/$name.tar" || return 1
    docker run --rm --network none -v "$work:/w" -e GRYPE_DB_CACHE_DIR=/w/db -e GRYPE_DB_AUTO_UPDATE=false \
      -e GRYPE_CHECK_FOR_APP_UPDATE=false "$GRYPE" "docker-archive:/w/img/$name.tar" -q -o json --file "/w/grype-$name.json" || return 1
    rm -f "$work/img/$name.tar"
  done
}
step "semgrep: ran on all files" semgrep
step "grype: ran on the three images" images
[ -s "$work/semgrep.json" ] && [ -s "$work/grype-db.json" ] || exit 1
step "semgrep and grype: no new finding" python3 - "$work" scripts/security-accepted.txt <<'P'
import collections, json, sys

work, accepted = sys.argv[1], {" ".join(x.split()[:3]) for x in open(sys.argv[2]) if x.strip() and x[0] != "#"}
found = {}
for r in json.load(open(f"{work}/semgrep.json"))["results"]:
    name = r["path"].removeprefix("/w/src/")
    found[f"semgrep {name} {r['check_id'].split('.')[-1]}"] = f"line {r['start']['line']}, {r['extra']['severity']}"
lines = []
for image in ("api", "web", "db"):
    data = json.load(open(f"{work}/grype-{image}.json"))
    if not data["distro"].get("name"):
        sys.exit(f"grype did not recognise the {image} image")
    count = collections.Counter()
    for m in data["matches"]:
        v = m["vulnerability"]
        count[v["severity"]] += 1
        if v["severity"] in ("Critical", "High"):
            fix = ", ".join(v["fix"]["versions"]) or "no fix yet"
            found[f"grype {image} {v['id']}"] = f"{v['severity']}, {m['artifact']['name']} {m['artifact']['version']}, {fix}"
    lines.append(f"{image}: {dict(count) or 'nothing'}")
new = {k: v for k, v in found.items() if k not in accepted}
print("Images:", "; ".join(lines))
for k in sorted(accepted - found.keys()):
    print("No longer found, can be removed from the list:", k)
for k, v in sorted(new.items()):
    print("NEW", k, "-", v)
print(f"{len(found)} findings, {len(new)} new")
sys.exit(1 if new else 0)
P
tail -30 "$work/step.log"
exit $failed
