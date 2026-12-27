#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/share/mise/shims:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

if [[ -z "${JAVA_HOME:-}" ]]; then
  if [[ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home" ]]; then
    export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
    export PATH="$JAVA_HOME/bin:$PATH"
  elif JAVA_CANDIDATE="$(/usr/libexec/java_home 2>/dev/null)" && [[ -n "$JAVA_CANDIDATE" ]]; then
    export JAVA_HOME="$JAVA_CANDIDATE"
    export PATH="$JAVA_HOME/bin:$PATH"
  fi
fi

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
