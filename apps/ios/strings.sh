#!/usr/bin/env bash
# Adds the text in the code to the text catalogue, and drops what the code no longer has. With
# --check it changes nothing, and fails if there was something to do. Reads what the last test build
# found, so build first.
set -euo pipefail
cd "$(dirname "$0")"

catalogue=JGExpenses/Localizable.xcstrings
found=()
for data in DerivedData/Build/Intermediates.noindex/JGExpenses.build/Debug-iphonesimulator/JGExpenses.build/Objects-normal/arm64/*.stringsdata; do
  # A deleted file leaves its data behind.
  source="$(basename "$data" .stringsdata).swift"
  if [[ -n "$(find JGExpenses -name "$source" -print -quit)" ]]; then found+=(--stringsdata "$data"); fi
done
if [[ ${#found[@]} -eq 0 ]]; then
  echo "No build to read text from. Run ios:test first." >&2
  exit 1
fi

if [[ "${1:-}" != --check ]]; then
  xcrun xcstringstool sync "$catalogue" "${found[@]}"
  exit
fi

# The tool goes by the file's name, so the copy needs the same one.
copy="$(mktemp -d)"
trap 'rm -r "$copy"' EXIT
cp "$catalogue" "$copy/"
xcrun xcstringstool sync "$copy/Localizable.xcstrings" "${found[@]}"
if ! diff -u "$catalogue" "$copy/Localizable.xcstrings"; then
  echo "The text catalogue is out of date. Run ios:strings and commit the result." >&2
  exit 1
fi
