#!/usr/bin/env bash
set -euo pipefail

# Usage: guard-serena.sh <read|edit|write> <target_path> [is_ranged]
# Exits 1 with an actionable message when a built-in file tool should be
# replaced by a Serena MCP call on indexed Rust/TypeScript source code.

if [[ "${SKIP_TOOL_GUARDS:-}" == "1" ]]; then
  exit 0
fi

MODE="${1:-}"
TARGET_PATH="${2:-}"
IS_RANGED="${3:-false}"

if [[ -z "$TARGET_PATH" ]]; then
  exit 0
fi

ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"

# Normalize to a repo-relative path; out-of-repo absolute paths are allowed.
if [[ "$TARGET_PATH" == "$ROOT/"* ]]; then
  REL_PATH="${TARGET_PATH#"$ROOT/"}"
elif [[ "$TARGET_PATH" == /* ]]; then
  exit 0
else
  REL_PATH="${TARGET_PATH#./}"
fi
ABS_PATH="$ROOT/$REL_PATH"

# Only enforce inside Serena-indexed workspace folders (.serena/project.yml).
case "$REL_PATH" in
  shared/domain/*|core/*|backend/*|apps/web/*|apps/ios/*|apps/android/*|infra/terraform/*|design/*|scripts/*) ;;
  *) exit 0 ;;
esac

# Exclude build, vendor, and generated directories.
case "$REL_PATH" in
  */node_modules/*|apps/web/dist/*|apps/web/src/wasm/*|apps/web/playwright-report/*|apps/web/test-results/*|apps/web/storybook-static/*|*/target/*|apps/ios/Core/*|apps/ios/.build/*|apps/ios/DerivedData/*|apps/android/build/*|apps/android/app/build/*|apps/android/app/core/*|apps/android/.gradle/*|infra/terraform/**/.terraform/*)
    exit 0
    ;;
esac

# Only enforce on indexed source code extensions.
case "$REL_PATH" in
  *.rs|*.ts|*.tsx|*.mts|*.cts|*.js|*.jsx|*.mjs|*.cjs|*.swift|*.kt|*.kts|*.tf|*.sh|*.css|*.scss) ;;
  *) exit 0 ;;
esac

case "$MODE" in
  edit)
    echo "Use Serena MCP instead of built-in edit for indexed code ($REL_PATH): use replace_symbol_body, insert_before_symbol, insert_after_symbol, replace_content, or rename_symbol (with jet_brains_ prefix when using the JetBrains backend)."
    exit 1
    ;;

  write)
    if [[ ! -e "$ABS_PATH" ]]; then
      exit 0
    fi
    echo "Use Serena MCP instead of overwriting existing indexed code ($REL_PATH): use replace_symbol_body, insert_before_symbol, insert_after_symbol, or replace_content (with jet_brains_ prefix when using the JetBrains backend). Built-in write is only allowed for creating new files."
    exit 1
    ;;

  read)
    if [[ "$IS_RANGED" == "true" ]]; then
      exit 0
    fi
    echo "Use Serena MCP instead of full-file read on indexed code ($REL_PATH): start with get_symbols_overview, find_symbol, or find_referencing_symbols (with jet_brains_ prefix when using the JetBrains backend). For small non-symbol sections (imports, macros, comments), pass a bounded line range (<=150 lines)."
    exit 1
    ;;

  *)
    exit 0
    ;;
esac
