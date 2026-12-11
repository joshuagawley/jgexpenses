#!/usr/bin/env bash
set -euo pipefail

# Antigravity PreToolUse hook: prevents accidental writes to local secret or Terraform state files.
PAYLOAD="$(cat)"
TARGET_PATH="$(echo "$PAYLOAD" | jq -r '.toolCall.args.Path // ""')"
BASE="$(basename "$TARGET_PATH")"

if [[ "$BASE" == ".env" ]] || [[ "$BASE" == .env.* && "$BASE" != ".env.example" ]] || [[ "$BASE" == *.tfstate* ]] || [[ "$BASE" == *.pem ]] || [[ "$BASE" == *.key ]]; then
  jq -n --arg reason "Blocked write to protected secret/state file: $TARGET_PATH" \
    '{decision: "deny", reason: $reason}'
  exit 0
fi

echo '{"decision": "allow"}'
