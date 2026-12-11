#!/usr/bin/env bash
set -euo pipefail

# Runs targeted fast linters only for subprojects with uncommitted changes.
ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

CHANGED="$(git status --porcelain | awk '{print $NF}')"
if [[ -z "$CHANGED" ]]; then
  exit 0
fi

if echo "$CHANGED" | grep -q '^shared/domain/'; then
  just fmt-check-domain
  just lint-domain
fi

if echo "$CHANGED" | grep -q '^core/'; then
  just fmt-check-core
  just lint-core
fi

if echo "$CHANGED" | grep -q '^backend/'; then
  just fmt-check-backend
  just lint-backend
fi

if echo "$CHANGED" | grep -q '^apps/web/'; then
  just fmt-check-web
  just lint-web
fi

if echo "$CHANGED" | grep -q '^infra/terraform/'; then
  just fmt-check-infra
  just lint-infra
fi
