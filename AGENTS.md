# Repository Agent Guidelines

## Git & Commits

- Always commit directly to `main`; do not create feature branches.
- Commit incrementally in small, logical, self-contained units as each cohesive fix, refactor, or feature slice is completed and verified, rather than batching unrelated work into one giant commit at the end.
- Keep each commit focused on a single concern with a concise conventional commit message (`feat(...)`, `fix(...)`, `ci(...)`, `chore(...)`, `docs(...)`).
- Verify relevant checks and tests pass before committing; avoid committing broken or half-finished code.
- Stage only the specific files belonging to the logical unit — never sweep unrelated pre-existing dirty or untracked files into a commit.

## Workspace Context & Tasks (Moon CLI + mise)

- Use the Moon CLI (`moon query projects`, `moon project <id>`, `moon query tasks`, `moon task <project>:<task>`, `moon query touched-files`, `moon query affected --downstream deep`) for macro workspace context: project boundaries, descriptions/layers/stacks, cross-language dependencies, and exact build/lint/test targets, instead of guessing commands or grepping build configs.
- Pair **Moon** and **Serena**: start with the Moon CLI to locate the relevant projects and downstream dependents (e.g., `domain` → `sync-core`/`app-core` → `core-wasm`/`core-uniffi` → `web`/`ios`/`android`, `design` → clients, `backend` → `web` OpenAPI), then use Serena MCP for symbol-level navigation and surgical edits.
- Run checks and builds through `moon run <project>:<task>` (e.g., `moon run domain:ci`, `moon run '#core:ci'`, `moon run backend:lint`, `moon run web:ci`, `moon run design:ci`, `moon run infra:ci`) using the `mise.toml`-pinned toolchain (`mise exec -- moon ...` if `mise` shims are not on `PATH`). Check impacted targets with `moon query affected --downstream deep`.

## Code Navigation & Editing (Serena MCP)

- Prefer the `serena` MCP server's tools over built-in file read, search, and edit tools whenever operating on indexed source code:
  - **Inspect & Navigate:** `get_symbols_overview`, `find_symbol`, `find_referencing_symbols`, `find_implementations`, `find_declaration`.
  - **Edit & Refactor:** `replace_symbol_body`, `insert_before_symbol`, `insert_after_symbol`, `replace_content`, `replace_in_files`, plus the backend's rename and safe-delete tools.
  - **Names vary by backend:** with `language_backend: JetBrains` (set in `.serena/project.local.yml`, needs RustRover running) the navigation, rename and safe-delete tools are prefixed `jet_brains_`.
- Fall back to built-in file tools (`read_file`, `write_file`, `edit_file`) only for operations Serena does not cover (text search, creating new files, reading non-code/binary/out-of-repo files, or when Serena is unavailable).
- Note: `.agents/hooks.json` `auto-format` only triggers on `write_file|edit_file`, so run `moon run <project>:fmt` and `moon run <project>:lint` before committing edits made via Serena.
