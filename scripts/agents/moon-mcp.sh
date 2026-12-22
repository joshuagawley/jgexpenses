#!/usr/bin/env bash
set -euo pipefail

# Agent-agnostic Moon MCP launcher. The workspace root comes from git.
export PATH="$HOME/.local/share/mise/shims:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
if command -v mise >/dev/null 2>&1; then
  # Keep stdout strictly clean for MCP JSON-RPC.
  MISE_QUIET=1 exec mise exec -- moon mcp
fi
exec moon mcp
