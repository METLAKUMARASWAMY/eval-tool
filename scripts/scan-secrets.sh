#!/bin/bash
# Scans for secrets with gitleaks and never prints the values.
# Usage: scan-secrets.sh staged | history
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
case "${1:-history}" in
  staged) args=(git --staged --pre-commit) ;;
  history) args=(git) ;;
  *) echo "Use: staged or history"; exit 2 ;;
esac
docker run --rm --network none -v "$PWD:/repo:ro" -w /repo \
  -e GIT_CONFIG_COUNT=1 -e GIT_CONFIG_KEY_0=safe.directory -e GIT_CONFIG_VALUE_0=/repo \
  zricethezav/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f \
  "${args[@]}" --redact=100 --no-banner --verbose .
