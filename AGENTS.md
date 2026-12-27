# Repository Agent Guidelines

## Git & Commits

- Always commit directly to `main`; do not create feature branches.
- Commit incrementally in small, logical, self-contained units as each cohesive fix, refactor, or feature slice is completed and verified, rather than batching unrelated work into one giant commit at the end.
- Keep each commit focused on a single concern with a concise conventional commit message (`feat(...)`, `fix(...)`, `ci(...)`, `chore(...)`, `docs(...)`).
- Verify relevant checks and tests pass before committing; avoid committing broken or half-finished code.
- Stage only the specific files belonging to the logical unit — never sweep unrelated pre-existing dirty or untracked files into a commit.

## Workspace Context & Tasks (Moon CLI + mise)

- Use the Moon CLI (`moon query projects`, `moon project <id>`, `moon query tasks`, `moon task <project>:<task>`, `moon query touched-files`, `moon query affected --downstream deep`) for macro workspace context: project boundaries, descriptions/layers/stacks, cross-language dependencies, and exact build/lint/test targets, instead of guessing commands or grepping build configs.
- Pair **Moon**, **`codebase-memory`**, **`ast-grep`**, and **Serena**:
  1. **Moon CLI** — macro workspace context: locate relevant projects, downstream dependents (`domain` → `sync-core`/`app-core` → `core-wasm`/`core-uniffi` → `web`/`ios`/`android`, `design` → clients, `backend` → `web` OpenAPI), and exact build/lint/test targets.
  2. **`codebase-memory` MCP** — vendored Tree-sitter + Hybrid LSP persistent knowledge graph across Rust, TypeScript, Swift, Kotlin, SQL, and Terraform for architecture overview, call chains, impact analysis, and cross-file symbol discovery (`auto_index=true`, `auto_watch=true`, plus `lefthook` `post-commit`/`post-merge`/`post-checkout` hooks and `moon run root:graph-index` / `moon run root:graph-rebuild`).
  3. **`ast-grep` MCP** (`sg`) — Tree-sitter structural AST search, syntax-tree inspection, and rule-based pattern matching across all languages.
  4. **Serena MCP** — LSP-backed symbol navigation and surgical edits across all repo languages (`rust`, `typescript`, `swift`, `kotlin`, `terraform`, `bash`, `scss`).
- Run checks and builds through `moon run <project>:<task>` (e.g., `moon run domain:ci`, `moon run '#core:ci'`, `moon run backend:lint`, `moon run web:ci`, `moon run design:ci`, `moon run infra:ci`) using the `mise.toml`-pinned toolchain (`mise exec -- moon ...` if `mise` shims are not on `PATH`). Check impacted targets with `moon query affected --downstream deep`.

## Codebase Knowledge Graph (`codebase-memory` MCP)

- **Use first for:** cross-layer features (`domain` → `app-core` → `backend` → `web`/`ios`/`android`), unfamiliar areas (`get_architecture`, `get_file_outline`, `manage_adr`), call-chain exploration (`trace_path`), and diff impact checks (`detect_changes`).
- **Skip for:** single-file edits, exact LSP references / trait implementations / diagnostics / safe renames (use **Serena**), macro/AST patterns such as `#[utoipa::path(...)]` (use **`ast-grep`**), and literal strings, JSON wire tags, or config keys (use **`rg`**).
- **Boundary conventions:**
  - Cross-FFI `Operation` calls flow through JSON (`execute_json`): keep 1:1 operation names across `core/app-core/src/operation.rs`, `apps/ios/JGExpenses/Model/Operation.swift`, `apps/android/app/src/main/java/com/jgexpenses/model/Operation.kt`, and `apps/web/src/commands/` so `search_graph` bridges all four layers; check `manage_adr` for the full boundary map.
  - Backend `/v1/*` routes use `utoipa_axum` (`#[utoipa::path]` + `routes!()`): `apps/web/openapi.json` `operationId` matches the Rust handler function name in `backend/src/routes/`, so `search_graph(name_pattern: "^<operationId>$")` or `ast-grep` resolves route → handler directly.
  - Call resolution combines Hybrid LSP with best-effort heuristic AST analysis (`unresolved_calls` is normal for stdlib/trait methods); verify exact call sites with Serena LSP before destructive refactors.
- The binary is pinned in `mise.toml` (`github:DeusData/codebase-memory-mcp`), runs with `auto_index=true` and `auto_watch=true`, and stores its index in the user cache outside the repo. `moon run root:graph-index` runs a `moderate` incremental refresh (preserving semantic edges) and `moon run root:graph-rebuild` forces a full rebuild.

## Structural AST Search (`ast-grep` MCP)

- Use `ast-grep` MCP (`sg`, powered by Tree-sitter) for structural AST search, syntax-tree inspection, and rule-based pattern matching across Rust, TypeScript, Swift, Kotlin, Terraform, Bash, CSS/SCSS, SQL, and config files when exact syntax structure matters more than text regex.

## Code Navigation & Editing (Serena MCP)

- Prefer the `serena` MCP server's tools over built-in file read, search, and edit tools whenever operating on indexed source code (`shared/domain`, `core`, `backend`, `apps/web`, `apps/ios`, `apps/android`, `infra/terraform`, `design`, `scripts`):
  - **Inspect & Navigate:** `get_symbols_overview`, `find_symbol`, `find_referencing_symbols`, `find_implementations`, `find_declaration`.
  - **Edit & Refactor:** `replace_symbol_body`, `insert_before_symbol`, `insert_after_symbol`, `replace_content`, `replace_in_files`, plus the backend's rename and safe-delete tools.
  - **Language servers:** `.serena/project.yml` enables the open-source LSP backend for `rust` (`rust-analyzer`), `typescript`, `swift` (`sourcekit-lsp`; run `moon run ios:setup-lsp` to regenerate the gitignored `apps/ios/buildServer.json`), `kotlin`, `terraform`, `bash`, and `scss`. `.serena/project.local.yml` is only an optional machine-local override for JetBrains (which adds the `jet_brains_` prefix when RustRover is running).
- Fall back to built-in file tools (`read_file`, `write_file`, `edit_file`) only for operations Serena does not cover (text search, creating new files, reading non-code/binary/out-of-repo files, or when Serena is unavailable).
- Note: `.agents/hooks.json` `auto-format` only triggers on `write_file|edit_file`, so run `moon run <project>:fmt` and `moon run <project>:lint` before committing edits made via Serena.
