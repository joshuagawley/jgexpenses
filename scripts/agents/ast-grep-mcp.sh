#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/share/mise/shims:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

# Agent-agnostic ast-grep MCP launcher (Tree-sitter structural AST search/analysis).
AST_GREP_MCP_VERSION="db0ab0969b4f7e69f6a6fc4362313008a5811db1" # ast-grep/ast-grep-mcp main

cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
exec uvx --from "git+https://github.com/ast-grep/ast-grep-mcp@${AST_GREP_MCP_VERSION}" ast-grep-server
