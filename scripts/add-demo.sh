#!/bin/bash
# Adds two hackathons to the running app: "DEMO - sample data" with every kind of result, and
# "DEMO 2 - another rubric" with a rubric that changed after the start. One that exists stays as it is.
# Usage: add-demo.sh [docker compose options, for example -p other-project]
set -euo pipefail
cd "$(dirname "$0")/.."
tar -C samples -cf - phase3 phase4 problem/team-north.zip team-river.zip team-maple.zip team-cedar-renamed-copy.zip team-birch-exact-duplicate.zip |
  docker compose "$@" exec -T api python -c "$(cat tools/seed/demo.py)"
