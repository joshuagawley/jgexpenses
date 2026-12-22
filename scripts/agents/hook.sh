#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/share/mise/shims:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

# Agent hook adapter. Usage: hook.sh <guard|guard-serena|guard-moon|format|validate>, payload on stdin.
# Translates each agent's payload/response format around the agent-agnostic
# scripts in scripts/hooks/. Add new agents here only.
ACTION="${1:?usage: hook.sh <guard|guard-serena|guard-moon|format|validate>}"
PAYLOAD="$(cat)"
ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"

if jq -e 'has("hook_event_name")' <<<"$PAYLOAD" >/dev/null; then
  AGENT=claude
else
  AGENT=antigravity
fi

allow() {
  [[ "$AGENT" == antigravity ]] && echo '{"decision": "allow"}'
  exit 0
}

deny() {
  local msg="$1"
  if [[ "$AGENT" == claude ]]; then
    echo "$msg" >&2
    exit 2
  fi
  jq -n --arg reason "$msg" '{decision: "deny", reason: $reason}'
  exit 0
}

TOOL_NAME="$(jq -r '.tool_name // .toolCall.name // ""' <<<"$PAYLOAD")"
TARGET_PATH="$(jq -r '.tool_input.file_path // .tool_input.notebook_path // .toolCall.args.Path // .toolCall.args.TargetFile // .toolCall.args.AbsolutePath // ""' <<<"$PAYLOAD")"

case "$ACTION" in
  guard)
    if "$ROOT/scripts/hooks/guard-secrets.sh" "$TARGET_PATH"; then
      allow
    fi
    deny "Blocked write to protected secret/state file: $TARGET_PATH"
    ;;

  guard-serena)
    IS_RANGED=false
    case "$TOOL_NAME" in
      Read|read_file|view_file)
        MODE=read
        if [[ "$AGENT" == claude ]]; then
          IS_RANGED="$(jq -r '(.tool_input.limit // null) as $l | if ($l | type) == "number" and $l > 0 and $l <= 150 then "true" else "false" end' <<<"$PAYLOAD")"
        else
          IS_RANGED="$(jq -r '(.toolCall.args.EndLine // null) as $e | (.toolCall.args.StartLine // 1) as $s | if ($e | type) == "number" and ($s | type) == "number" and $e >= $s and ($e - $s) <= 150 then "true" else "false" end' <<<"$PAYLOAD")"
        fi
        ;;
      Edit|MultiEdit|edit_file|replace_file_content|multi_replace_file_content)
        MODE=edit
        ;;
      Write|write_file|write_to_file)
        MODE=write
        ;;
      *)
        allow
        ;;
    esac
    if MSG="$("$ROOT/scripts/hooks/guard-serena.sh" "$MODE" "$TARGET_PATH" "$IS_RANGED")"; then
      allow
    fi
    deny "$MSG"
    ;;

  guard-moon)
    COMMAND_LINE="$(jq -r '.tool_input.command // .toolCall.args.CommandLine // ""' <<<"$PAYLOAD")"
    if MSG="$("$ROOT/scripts/hooks/guard-moon.sh" "$COMMAND_LINE")"; then
      allow
    fi
    deny "$MSG"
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
