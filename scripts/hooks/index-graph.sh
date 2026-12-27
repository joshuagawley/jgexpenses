#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/share/mise/shims:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

# Update the local codebase-memory-mcp knowledge graph.
# Usage: index-graph.sh [--full] [--require]
#   --full     Run a full rebuild (default: moderate incremental update with semantic edges)
#   --require  Exit non-zero when codebase-memory-mcp is not installed

MODE="moderate"
REQUIRE=false

for arg in "$@"; do
  case "$arg" in
    --full) MODE="full" ;;
    --require) REQUIRE=true ;;
    *)
      echo "usage: index-graph.sh [--full] [--require]" >&2
      exit 1
      ;;
  esac
done

ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
cd "$ROOT"

# Avoid churning the graph mid-rebase.
if [[ "$REQUIRE" == false ]] && { [[ -d "$ROOT/.git/rebase-merge" ]] || [[ -d "$ROOT/.git/rebase-apply" ]]; }; then
  exit 0
fi

BIN=""
if command -v codebase-memory-mcp >/dev/null 2>&1; then
  BIN="$(command -v codebase-memory-mcp)"
elif command -v mise >/dev/null 2>&1 && BIN="$(mise which codebase-memory-mcp 2>/dev/null)" && [[ -x "$BIN" ]]; then
  :
else
  BIN=""
fi

if [[ -z "$BIN" ]]; then
  if [[ "$REQUIRE" == true ]]; then
    echo "codebase-memory-mcp not found. Run 'mise install' to install the pinned binary." >&2
    exit 1
  fi
  exit 0
fi

CLI_FLAGS=()
if [[ "$REQUIRE" == false ]]; then
  CLI_FLAGS+=(--quiet)
fi

exec "$BIN" cli ${CLI_FLAGS[@]+"${CLI_FLAGS[@]}"} index_repository --repo-path "$ROOT" --mode "$MODE"
