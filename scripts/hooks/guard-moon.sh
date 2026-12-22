#!/usr/bin/env bash
set -euo pipefail

# Usage: guard-moon.sh <command_line>
# Exits 1 with an actionable message when a raw build/test/lint/fmt command
# should be run through `moon run <project>:<task>` instead.

if [[ "${SKIP_TOOL_GUARDS:-}" == "1" ]]; then
  exit 0
fi

CMD="${1:-}"
if [[ -z "$CMD" ]]; then
  exit 0
fi

# Fast path: avoid spawning Python for commands that cannot invoke blocked tools.
if ! [[ "$CMD" =~ (cargo|pnpm|npm|npx|yarn|biome|vitest|tsc|playwright|vite|openapigen|style-dictionary|wasm-pack|rustfmt|terraform|gradlew|gradle|xcodebuild) ]]; then
  exit 0
fi

exec python3 - "$CMD" <<'PY'
import os
import re
import shlex
import sys

HEREDOC_START_RE = re.compile(r"<<(-?)\s*(['\"]?)([A-Za-z_][A-Za-z0-9_]*)\2")
ASSIGN_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")

SHELL_KEYWORDS = {
    "if", "then", "elif", "else", "fi",
    "do", "done", "while", "until", "for", "in",
    "time", "!", "{", "}",
}
SEP_CHARS = set(";&|()\n")

CARGO_BLOCKED = {
    "build", "b", "check", "c", "test", "t",
    "nextest", "clippy", "fmt", "run", "r", "update",
}
CARGO_VALUE_FLAGS = {"-C", "--config", "--manifest-path", "--target-dir", "-Z"}

PNPM_SCRIPTS = {
    "build", "test", "lint", "fmt", "fmt:check",
    "typecheck", "dev", "storybook", "build-storybook", "e2e",
}
JS_BINS = {
    "biome", "tsc", "vitest", "playwright",
    "vite", "openapigen", "style-dictionary",
}
PNPM_VALUE_FLAGS = {
    "-C", "--dir", "--filter", "-F", "--config", "--workspace-concurrency",
}
NPX_VALUE_FLAGS = {"-p", "--package", "-c", "--call"}
NPM_BLOCKED = {"test", "t", "build", "lint", "start"}
TERRAFORM_BLOCKED = {"fmt", "validate"}


def strip_heredocs(text: str) -> str:
    lines = text.splitlines(keepends=True)
    out = []
    pending = []
    for line in lines:
        if pending:
            strip_tabs, word = pending[0]
            cmp = line.lstrip("\t") if strip_tabs else line
            if cmp.rstrip("\r\n") == word:
                pending.pop(0)
            continue
        out.append(line)
        for m in HEREDOC_START_RE.finditer(line):
            pending.append((m.group(1) == "-", m.group(3)))
    return "".join(out)


def tokenize_segments(text: str):
    lex = shlex.shlex(text, posix=True, punctuation_chars=";&|()\n")
    lex.whitespace = " \t\r"
    lex.whitespace_split = True
    lex.commenters = "#"
    tokens = list(lex)
    segments = []
    current = []
    for tok in tokens:
        if tok and all(ch in SEP_CHARS for ch in tok):
            if current:
                segments.append(current)
                current = []
        else:
            current.append(tok)
    if current:
        segments.append(current)
    return segments


def positional_args(tokens, value_flags=frozenset(), skip_plus=False):
    args = []
    i = 0
    while i < len(tokens):
        tok = tokens[i]
        if tok == "--":
            args.extend(tokens[i + 1 :])
            break
        if skip_plus and tok.startswith("+") and not args:
            i += 1
            continue
        if tok.startswith("-") and tok != "-" and not args:
            if tok in value_flags and i + 1 < len(tokens):
                i += 2
            else:
                i += 1
            continue
        args.append(tok)
        i += 1
    return args


def unwrap_prefixes(tokens):
    while tokens:
        while tokens and (tokens[0] in SHELL_KEYWORDS or ASSIGN_RE.match(tokens[0])):
            tokens = tokens[1:]
        if not tokens:
            return [], None

        head = os.path.basename(tokens[0])
        rest = tokens[1:]

        if head == "env":
            i = 0
            while i < len(rest):
                t = rest[i]
                if t == "--":
                    i += 1
                    break
                if t.startswith("-") and t != "-":
                    i += 1
                    continue
                if ASSIGN_RE.match(t):
                    i += 1
                    continue
                break
            tokens = rest[i:]
            continue

        if head in {"command", "exec", "nohup", "nice", "sudo", "time"}:
            i = 0
            while i < len(rest):
                t = rest[i]
                if t == "--":
                    i += 1
                    break
                if t.startswith("-") and t != "-":
                    i += 1
                    continue
                break
            tokens = rest[i:]
            continue

        if head == "mise":
            if rest and rest[0] in {"exec", "x"} and "--" in rest:
                idx = rest.index("--")
                tokens = rest[idx + 1 :]
                continue
            return tokens, None

        if head in {"sh", "bash", "zsh"}:
            i = 0
            while i < len(rest):
                t = rest[i]
                if t == "--":
                    break
                if t.startswith("-") and len(t) >= 2 and not t.startswith("--") and t.endswith("c"):
                    if i + 1 < len(rest):
                        return [], rest[i + 1]
                    break
                i += 1
            return tokens, None

        return tokens, None

    return [], None


def check_segment(tokens):
    tokens, nested_script = unwrap_prefixes(tokens)
    if nested_script is not None:
        return check_command(nested_script)
    if not tokens:
        return None

    bin_name = os.path.basename(tokens[0])
    rest = tokens[1:]

    if bin_name == "cargo":
        pos = positional_args(rest, value_flags=CARGO_VALUE_FLAGS, skip_plus=True)
        if pos and pos[0] in CARGO_BLOCKED:
            sub = pos[0]
            return (
                f"Use Moon instead of raw `cargo {sub}`: run `moon run <project>:<task>` "
                "(e.g. `domain:ci`, `#core:ci`, `backend:lint`, `backend:test -- <filter>`, "
                "`backend:fmt`, or `root:upgrade-rust`). Use Moon MCP (`get_projects`, `get_tasks`) to inspect targets."
            )
        return None

    if bin_name == "cargo-nextest":
        return (
            "Use Moon instead of raw `cargo-nextest`: run `moon run <project>:test` "
            "(e.g. `domain:test`, `#core:test`, `backend:test -- <filter>`)."
        )

    if bin_name == "rustfmt":
        return (
            "Use Moon instead of raw `rustfmt`: run `moon run <project>:fmt` or "
            "`moon run <project>:fmt-check`."
        )

    if bin_name == "wasm-pack":
        return "Use Moon instead of raw `wasm-pack`: run `moon run core-wasm:build`."

    if bin_name == "pnpm":
        pos = positional_args(rest, value_flags=PNPM_VALUE_FLAGS)
        if not pos:
            return None
        sub = pos[0]
        arg2 = pos[1] if len(pos) > 1 else ""
        arg2_base = os.path.basename(arg2) if arg2 else ""
        if (
            (sub == "run" and arg2 in PNPM_SCRIPTS)
            or (sub == "exec" and arg2_base in JS_BINS)
            or sub in PNPM_SCRIPTS
            or os.path.basename(sub) in JS_BINS
        ):
            shown = f"{sub} {arg2}".strip() if sub in {"run", "exec"} else sub
            return (
                f"Use Moon instead of raw `pnpm {shown}`: run `moon run web:<task>` "
                "(`fmt`, `fmt-check`, `lint`, `test`, `build`, `dev`, `storybook`, `e2e`, `generate-api`) "
                "or `moon run design:build`. Use Moon MCP (`get_tasks`) to inspect targets."
            )
        return None

    if bin_name in {"npm", "yarn"}:
        pos = positional_args(rest)
        if not pos:
            return None
        sub = pos[0]
        arg2 = pos[1] if len(pos) > 1 else ""
        if sub in NPM_BLOCKED or (sub == "run" and arg2 in PNPM_SCRIPTS):
            shown = f"{sub} {arg2}".strip() if sub == "run" else sub
            return (
                f"Use Moon instead of raw `{bin_name} {shown}`: run `moon run web:<task>` "
                "or `moon run design:build`. Use Moon MCP (`get_tasks`) to inspect targets."
            )
        return None

    if bin_name == "npx":
        pos = positional_args(rest, value_flags=NPX_VALUE_FLAGS)
        if pos and os.path.basename(pos[0]) in JS_BINS:
            return (
                f"Use Moon instead of raw `npx {pos[0]}`: run `moon run web:<task>` "
                "or `moon run design:build`."
            )
        return None

    if bin_name in JS_BINS:
        return (
            f"Use Moon instead of raw `{bin_name}`: run `moon run web:<task>` "
            "(`fmt`, `fmt-check`, `lint`, `test`, `build`, `dev`, `storybook`, `e2e`, `generate-api`) "
            "or `moon run design:build`."
        )

    if bin_name == "terraform":
        pos = positional_args(rest)
        if pos and pos[0] in TERRAFORM_BLOCKED:
            return (
                f"Use Moon instead of raw `terraform {pos[0]}`: run `moon run infra:fmt`, "
                "`moon run infra:fmt-check`, `moon run infra:lint`, or `moon run infra:ci`."
            )
        return None

    if bin_name in {"gradlew", "gradle"}:
        return (
            f"Use Moon instead of raw `{bin_name}`: run `moon run android:test` "
            "or `moon run android:build-core`."
        )

    if bin_name == "xcodebuild":
        return (
            "Use Moon instead of raw `xcodebuild`: run `moon run ios:test` "
            "or `moon run ios:build-core`."
        )

    return None


def check_command(text: str):
    stripped = strip_heredocs(text)
    try:
        segments = tokenize_segments(stripped)
    except ValueError:
        return None
    for seg in segments:
        msg = check_segment(seg)
        if msg:
            return msg
    return None


msg = check_command(sys.argv[1])
if msg:
    print(msg)
    sys.exit(1)
sys.exit(0)
PY
