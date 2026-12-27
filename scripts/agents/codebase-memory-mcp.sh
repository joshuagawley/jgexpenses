#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/share/mise/shims:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

# Agent-agnostic codebase-memory-mcp launcher (stdio MCP server).
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"

if command -v codebase-memory-mcp >/dev/null 2>&1; then
  exec codebase-memory-mcp
fi

if command -v mise >/dev/null 2>&1 && BIN="$(mise which codebase-memory-mcp 2>/dev/null)" && [[ -x "$BIN" ]]; then
  exec "$BIN"
fi

echo "codebase-memory-mcp not found. Run 'mise install' to install the pinned binary." >&2
exit 1
