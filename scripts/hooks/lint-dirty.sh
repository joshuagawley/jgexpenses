#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/share/mise/shims:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

# Runs targeted fast linters only for subprojects with uncommitted changes.
ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

CHANGED="$(git status --porcelain | awk '{print $NF}')"
if [[ -z "$CHANGED" ]]; then
  exit 0
fi

if echo "$CHANGED" | grep -q '^shared/domain/'; then
  moon run domain:fmt-check domain:lint
fi

if echo "$CHANGED" | grep -q '^core/'; then
  moon run '#core:fmt-check' '#core:lint'
fi

if echo "$CHANGED" | grep -q '^backend/'; then
  moon run backend:fmt-check backend:lint
fi

if echo "$CHANGED" | grep -q '^apps/web/'; then
  moon run web:fmt-check web:lint
fi

if echo "$CHANGED" | grep -q '^infra/terraform/'; then
  moon run infra:fmt-check infra:lint
fi
