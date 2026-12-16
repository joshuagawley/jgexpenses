#!/usr/bin/env bash
set -euo pipefail

# Agent-agnostic Serena MCP launcher. Usage: serena-mcp.sh <serena-context>
# (e.g. claude-code, antigravity, codex, ide). The project comes from the cwd.
SERENA_VERSION="15c49a362957deeb31adacabe482ec1e32b1667c" # oraios/serena main, 2026-12-16
CONTEXT="${1:-ide}"

cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
exec uvx --from "git+https://github.com/oraios/serena@${SERENA_VERSION}" serena start-mcp-server \
  --context "$CONTEXT" \
  --add-mode no-memories \
  --agent-interface tools \
  --open-web-dashboard false \
  --project-from-cwd
