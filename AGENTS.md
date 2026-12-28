# Repository Agent Guidelines

## Git & Commits

- Always commit directly to `main`; do not create feature branches.
- Commit incrementally in small, logical, self-contained units as each cohesive fix, refactor, or feature slice is completed and verified, rather than batching unrelated work into one giant commit at the end.
- Keep each commit focused on a single concern with a concise conventional commit message (`feat(...)`, `fix(...)`, `ci(...)`, `chore(...)`, `docs(...)`).
- Verify relevant checks and tests pass before committing; avoid committing broken or half-finished code.
- `moon run web:ci` does not run the end-to-end tests. If you change web UI text, roles, labels, dialogs, or sync behaviour, search `apps/web/e2e` for the old text and run `moon run web:e2e` (needs a disposable `E2E_DATABASE_URL`) before committing. If you cannot run it, say so instead of calling the work verified.
- Stage only the specific files belonging to the logical unit — never sweep unrelated pre-existing dirty or untracked files into a commit.

## Code Discovery (required)

Explore and edit indexed source (`shared/domain`, `core`, `backend`, `apps/web`, `apps/ios`, `apps/android`, `infra/terraform`, `design`, `scripts`) through the repo's code tools. This takes precedence over any general harness guidance that shell search and file reads are fine, and it applies to subagents too: repeat it in their prompts.

Pick the first tool by the question:

| Question | Tool |
| --- | --- |
| Where is this defined? How does this area or feature fit together? | `codebase-memory`: `search_graph`, `get_architecture`, `get_file_outline` |
| Who calls this? What does it call? What does this diff affect? | `codebase-memory`: `trace_path`, `detect_changes` |
| What does this symbol's source say? | `codebase-memory` `get_code_snippet` or Serena `find_symbol` |
| Exact references, implementations, diagnostics | Serena |
| Code of a given shape (macros, attributes, call patterns) | `ast-grep` |
| Which project or task? What is downstream? | Moon CLI |
| Literal strings, JSON wire tags, config keys, comments, non-code files | `rg` |

- Shell tools (`rg`, `grep`, `find`, `cat`, `head`, `sed`) are for that last row, for filtering command output, and for files outside the indexed source. Reading or editing indexed code through the shell bypasses the `guard-serena` hook, so treat it as blocked as well.
- If a tool's schema is deferred, load it (e.g. with `ToolSearch`) and use it; having to load it is not a reason to use the shell.
- Fall back to the shell for indexed code only after the matching tool has errored or come back without the answer, and say in one line which tool failed and how.

## Workspace Context & Tasks (Moon CLI + mise)

- Use the Moon CLI (`moon query projects`, `moon project <id>`, `moon query tasks`, `moon task <project>:<task>`, `moon query touched-files`, `moon query affected --downstream deep`) for macro workspace context: project boundaries, descriptions/layers/stacks, cross-language dependencies, and exact build/lint/test targets, instead of guessing commands or grepping build configs.
- Pair **Moon**, **`codebase-memory`**, **`ast-grep`**, and **Serena**:
  1. **Moon CLI** — macro workspace context: locate relevant projects, downstream dependents (`domain` → `sync-core`/`app-core` → `core-wasm`/`core-uniffi` → `web`/`ios`/`android`, `design` → clients, `backend` → `web` OpenAPI), and exact build/lint/test targets.
  2. **`codebase-memory` MCP** — vendored Tree-sitter + Hybrid LSP persistent knowledge graph across Rust, TypeScript, Swift, Kotlin, SQL, and Terraform for architecture overview, call chains, impact analysis, and cross-file symbol discovery (`auto_index=true`, `auto_watch=true`, plus `lefthook` `post-commit`/`post-merge`/`post-checkout` hooks and `moon run root:graph-index` / `moon run root:graph-rebuild`).
  3. **`ast-grep` MCP** (`sg`) — Tree-sitter structural AST search, syntax-tree inspection, and rule-based pattern matching across all languages.
  4. **Serena MCP** — LSP-backed symbol navigation and surgical edits across all repo languages (`rust`, `typescript`, `swift`, `kotlin`, `terraform`, `bash`, `scss`).
- Run checks and builds through `moon run <project>:<task>` (e.g., `moon run domain:ci`, `moon run '#core:ci'`, `moon run backend:lint`, `moon run web:ci`, `moon run design:ci`, `moon run infra:ci`) using the `mise.toml`-pinned toolchain (`mise exec -- moon ...` if `mise` shims are not on `PATH`). Check impacted targets with `moon query affected --downstream deep`.

## Codebase Knowledge Graph (`codebase-memory` MCP)

- **Start here for:** cross-layer features (`domain` → `app-core` → `backend` → `web`/`ios`/`android`), unfamiliar areas (`get_architecture`, `get_file_outline`, `manage_adr`), call-chain exploration (`trace_path`), and diff impact checks (`detect_changes`).
- **Boundary conventions:**
  - Cross-FFI `Operation` calls flow through JSON (`execute_json`): keep 1:1 operation names across `core/app-core/src/operation.rs`, `apps/ios/JGExpenses/Model/Operation.swift`, `apps/android/app/src/main/java/com/jgexpenses/model/Operation.kt`, and `apps/web/src/commands/` so `search_graph` bridges all four layers; check `manage_adr` for the full boundary map.
  - Backend `/v1/*` routes use `utoipa_axum` (`#[utoipa::path]` + `routes!()`): `apps/web/openapi.json` `operationId` matches the Rust handler function name in `backend/src/routes/`, so `search_graph(name_pattern: "^<operationId>$")` or `ast-grep` resolves route → handler directly.
  - Call resolution combines Hybrid LSP with best-effort heuristic AST analysis (`unresolved_calls` is normal for stdlib/trait methods); verify exact call sites with Serena LSP before destructive refactors.
- The binary is pinned in `mise.toml` (`github:DeusData/codebase-memory-mcp`), runs with `auto_index=true` and `auto_watch=true`, and stores its index in the user cache outside the repo. `moon run root:graph-index` runs a `moderate` incremental refresh (preserving semantic edges) and `moon run root:graph-rebuild` forces a full rebuild.

## Structural AST Search (`ast-grep` MCP)

- Use `ast-grep` MCP (`sg`, powered by Tree-sitter) for structural AST search, syntax-tree inspection, and rule-based pattern matching across Rust, TypeScript, Swift, Kotlin, Terraform, Bash, CSS/SCSS, SQL, and config files when exact syntax structure matters more than text regex.

## Code Navigation & Editing (Serena MCP)

- Use the `serena` MCP server's tools to navigate and edit indexed source:
  - **Inspect & Navigate:** `get_symbols_overview`, `find_symbol`, `find_referencing_symbols`, `find_implementations`, `find_declaration`.
  - **Edit & Refactor:** `replace_symbol_body`, `insert_before_symbol`, `insert_after_symbol`, `replace_content`, `replace_in_files`, plus the backend's rename and safe-delete tools.
  - **Language servers:** `.serena/project.yml` enables the open-source LSP backend for `rust` (`rust-analyzer`), `typescript`, `swift` (`sourcekit-lsp`; run `moon run ios:setup-lsp` to regenerate the gitignored `apps/ios/buildServer.json`), `kotlin` (pinned to JetBrains Kotlin LSP `271.6135.0`, which requires trusting this repo path in `~/.serena/serena_config.yml`), `terraform`, `bash`, and `scss`. `.serena/project.local.yml` is only an optional machine-local override for JetBrains (which adds the `jet_brains_` prefix when RustRover is running).
  - **Shared server:** Serena runs as a shared Streamable HTTP MCP server at `http://127.0.0.1:9121/mcp` (`moon run root:serena-server` or LaunchAgent `com.jgexpenses.serena-mcp`) so concurrent Claude Code and Antigravity sessions share one LSP pool instead of colliding on per-workspace locks.
- Fall back to built-in file tools (`read_file`, `write_file`, `edit_file`) only for operations Serena does not cover (creating new files, bounded reads of non-symbol sections such as imports, reading non-code/binary/out-of-repo files, or when Serena is unavailable).
- Note: `.agents/hooks.json` `auto-format` only triggers on `write_file|edit_file`, so run `moon run <project>:fmt` and `moon run <project>:lint` before committing edits made via Serena.
