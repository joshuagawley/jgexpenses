# Repository Agent Guidelines

## Git & Commits

- Commit incrementally in small, logical, self-contained units as each cohesive fix, refactor, or feature slice is completed and verified, rather than batching unrelated work into one giant commit at the end.
- Keep each commit focused on a single concern with a concise conventional commit message (`feat(...)`, `fix(...)`, `ci(...)`, `chore(...)`, `docs(...)`).
- Verify relevant checks and tests pass before committing; avoid committing broken or half-finished code.
- Stage only the specific files belonging to the logical unit — never sweep unrelated pre-existing dirty or untracked files into a commit.

## Code Navigation & Editing (Serena MCP)

- Prefer the `serena` MCP server's tools over built-in file read, search, and edit tools whenever operating on indexed source code:
  - **Inspect & Navigate:** `get_symbols_overview`, `find_symbol`, `find_referencing_symbols`, `find_implementations`, `find_declaration`.
  - **Edit & Refactor:** `replace_symbol_body`, `insert_before_symbol`, `insert_after_symbol`, `replace_content`, `replace_in_files`, plus the backend's rename and safe-delete tools.
  - **Names vary by backend:** with `language_backend: JetBrains` (set in `.serena/project.local.yml`, needs RustRover running) the navigation, rename and safe-delete tools are prefixed `jet_brains_`.
- Fall back to built-in file tools (`read_file`, `write_file`, `edit_file`) only for operations Serena does not cover (text search, creating new files, reading non-code/binary/out-of-repo files, or when Serena is unavailable).
- Note: `.agents/hooks.json` `auto-format` only triggers on `write_file|edit_file`, so run the repository formatter and linter before committing edits made via Serena.
