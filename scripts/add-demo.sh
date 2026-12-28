#!/bin/bash
# Adds the hackathon "DEMO - sample data" with every kind of result to the running app.
# Usage: add-demo.sh [docker compose options, for example -p other-project]
set -euo pipefail
cd "$(dirname "$0")/.."
tar -C samples -cf - phase3 phase4 problem/team-north.zip team-river.zip team-maple.zip team-cedar-renamed-copy.zip team-birch-exact-duplicate.zip |
  docker compose "$@" exec -T api python -c "$(cat tools/seed/demo.py)"
