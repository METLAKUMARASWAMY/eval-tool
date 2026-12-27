#!/bin/bash
# Creates .env with random passwords. It never shows them and never overwrites a file.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -e .env ]; then echo ".env already exists. Nothing was changed."; exit 1; fi
rand() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 48 || true; }
umask 077
while IFS= read -r line; do
  case "$line" in
    *'=<random-value>') printf '%s=%s\n' "${line%%=*}" "$(rand)" ;;
    *) printf '%s\n' "$line" ;;
  esac
done < .env.example > .env
echo "Created .env with random passwords. Keep it private."
