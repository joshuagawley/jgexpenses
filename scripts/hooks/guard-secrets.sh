#!/usr/bin/env bash
set -euo pipefail

# Usage: guard-secrets.sh <path>. Exits 1 if the path is a local secret or Terraform state file.
BASE="$(basename "${1:-}")"

if [[ "$BASE" == ".env" ]] || [[ "$BASE" == .env.* && "$BASE" != ".env.example" ]] || [[ "$BASE" == *.tfstate* ]] || [[ "$BASE" == *.pem ]] || [[ "$BASE" == *.key ]]; then
  exit 1
fi
