#!/usr/bin/env bash
# Shows the similarity of partly copied and unrelated projects. Changes nothing.
set -euo pipefail
cd "$(dirname "$0")/../backend"
PYTHONPATH=. .venv/bin/python -B ../tools/similarity/measure.py
