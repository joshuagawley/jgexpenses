#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/share/mise/shims:$HOME/.local/bin:/opt/homebrew/opt/rustup/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

if [[ -z "${JAVA_HOME:-}" ]]; then
  if [[ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home" ]]; then
    export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
    export PATH="$JAVA_HOME/bin:$PATH"
  elif JAVA_CANDIDATE="$(/usr/libexec/java_home 2>/dev/null)" && [[ -n "$JAVA_CANDIDATE" ]]; then
    export JAVA_HOME="$JAVA_CANDIDATE"
    export PATH="$JAVA_HOME/bin:$PATH"
  fi
fi

# Shared Serena MCP launcher.
# Usage:
#   serena-mcp.sh [serve [context]]   # Streamable HTTP on 127.0.0.1:9121/mcp (default context: claude-code)
#   serena-mcp.sh stdio [context]     # Per-client stdio fallback (default context: ide)
SERENA_VERSION="15c49a362957deeb31adacabe482ec1e32b1667c" # oraios/serena main, 2026-12-16
MODE="${1:-serve}"

cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"

if [[ "$MODE" == "stdio" ]]; then
  CONTEXT="${2:-ide}"
  exec uvx --from "git+https://github.com/oraios/serena@${SERENA_VERSION}" serena start-mcp-server \
    --transport stdio \
    --context "$CONTEXT" \
    --add-mode no-memories \
    --agent-interface tools \
    --open-web-dashboard false \
    --project-from-cwd
fi

if [[ "$MODE" == "serve" ]]; then
  CONTEXT="${2:-claude-code}"
else
  CONTEXT="$MODE"
fi
HOST="${SERENA_HOST:-127.0.0.1}"
PORT="${SERENA_PORT:-9121}"

exec uvx --from "git+https://github.com/oraios/serena@${SERENA_VERSION}" serena start-mcp-server \
  --transport streamable-http \
  --host "$HOST" \
  --port "$PORT" \
  --context "$CONTEXT" \
  --add-mode no-memories \
  --agent-interface tools \
  --open-web-dashboard false \
  --project-from-cwd
