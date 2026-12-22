#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/share/mise/shims:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

# Agent hook adapter. Usage: hook.sh <guard|format|validate>, payload on stdin.
# Translates each agent's payload/response format around the agent-agnostic
# scripts in scripts/hooks/. Add new agents here only.
ACTION="${1:?usage: hook.sh <guard|format|validate>}"
PAYLOAD="$(cat)"
ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"

if jq -e 'has("hook_event_name")' <<<"$PAYLOAD" >/dev/null; then
  AGENT=claude
else
  AGENT=antigravity
fi
TARGET_PATH="$(jq -r '.tool_input.file_path // .toolCall.args.Path // ""' <<<"$PAYLOAD")"

case "$ACTION" in
  guard)
    if "$ROOT/scripts/hooks/guard-secrets.sh" "$TARGET_PATH"; then
      [[ "$AGENT" == antigravity ]] && echo '{"decision": "allow"}'
      exit 0
    fi
    MSG="Blocked write to protected secret/state file: $TARGET_PATH"
    if [[ "$AGENT" == claude ]]; then
      echo "$MSG" >&2
      exit 2
    fi
    jq -n --arg reason "$MSG" '{decision: "deny", reason: $reason}'
    ;;

  format)
    "$ROOT/scripts/hooks/format-file.sh" "$TARGET_PATH"
    [[ "$AGENT" == antigravity ]] && echo '{}'
    exit 0
    ;;

  validate)
    # Guard against continuation loops; Antigravity also only validates on normal turn completion.
    if [[ "$AGENT" == claude ]]; then
      [[ "$(jq -r '.stop_hook_active // false' <<<"$PAYLOAD")" == "true" ]] && exit 0
    elif [[ "$(jq -r '.continuationActive // false' <<<"$PAYLOAD")" == "true" ||
            "$(jq -r '.terminationReason // ""' <<<"$PAYLOAD")" != "NO_TOOL_CALL" ]]; then
      echo '{"decision": "stop"}'
      exit 0
    fi

    cd "$ROOT"
    if OUTPUT="$(lefthook run ai-validate 2>&1)"; then
      [[ "$AGENT" == antigravity ]] && echo '{"decision": "stop"}'
      exit 0
    fi
    REASON="Lint/format checks failed in lefthook ai-validate:
$OUTPUT"
    if [[ "$AGENT" == claude ]]; then
      jq -n --arg reason "$REASON" '{decision: "block", reason: $reason}'
    else
      jq -n --arg reason "$REASON" '{decision: "continue", reason: $reason}'
    fi
    ;;

  *)
    echo "unknown action: $ACTION" >&2
    exit 1
    ;;
esac
