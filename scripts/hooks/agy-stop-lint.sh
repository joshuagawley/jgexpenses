#!/usr/bin/env bash
set -euo pipefail

# Antigravity Stop hook: runs Lefthook's `ai-validate` once per turn on dirty subprojects.
PAYLOAD="$(cat)"
CONTINUATION="$(echo "$PAYLOAD" | jq -r '.continuationActive // false')"
REASON="$(echo "$PAYLOAD" | jq -r '.terminationReason // ""')"

# Guard against infinite continuation loops and only validate on normal turn completion.
if [[ "$CONTINUATION" == "true" || "$REASON" != "NO_TOOL_CALL" ]]; then
  echo '{"decision": "stop"}'
  exit 0
fi

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT"

if OUTPUT="$(lefthook run ai-validate 2>&1)"; then
  echo '{"decision": "stop"}'
else
  jq -n --arg reason "Lint/format checks failed in lefthook ai-validate:\n$OUTPUT" \
    '{decision: "continue", reason: $reason}'
fi
