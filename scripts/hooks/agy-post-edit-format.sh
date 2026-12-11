#!/usr/bin/env bash
set -euo pipefail

# Antigravity PostToolUse hook: instant single-file auto-formatting after write_file/edit_file.
PAYLOAD="$(cat)"
TARGET_PATH="$(echo "$PAYLOAD" | jq -r '.toolCall.args.Path // ""')"
ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"

if [[ -n "$TARGET_PATH" && -f "$TARGET_PATH" ]]; then
  case "$TARGET_PATH" in
    *.rs)
      if command -v rustfmt >/dev/null 2>&1; then
        rustfmt --edition 2024 "$TARGET_PATH" >/dev/null 2>&1 || true
      fi
      ;;
    "$ROOT"/apps/web/*.ts|"$ROOT"/apps/web/*.tsx|"$ROOT"/apps/web/*.js|"$ROOT"/apps/web/*.json|"$ROOT"/apps/web/*.css)
      if [[ -x "$ROOT/apps/web/node_modules/.bin/biome" ]]; then
        (cd "$ROOT/apps/web" && ./node_modules/.bin/biome check --write --no-errors-on-unmatched "$TARGET_PATH") >/dev/null 2>&1 || true
      fi
      ;;
    *.tf)
      if command -v terraform >/dev/null 2>&1; then
        terraform fmt "$TARGET_PATH" >/dev/null 2>&1 || true
      fi
      ;;
  esac
fi

echo '{}'
