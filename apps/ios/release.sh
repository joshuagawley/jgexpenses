#!/usr/bin/env bash
# Build a published release on this Mac and upload it to TestFlight, for when GitHub has no free
# macOS runner. Usage: release.sh <tag> [--no-upload]
set -euo pipefail

fail() { echo "error: $*" >&2; exit 1; }

tag="${1:-}"
[[ "${tag}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "usage: moon run ios:release -- v1.2.3 [--no-upload]"
case "${2:-}" in
  "") upload=true ;;
  --no-upload) upload=false ;;
  *) fail "unknown option: $2" ;;
esac

ios_dir="$(cd "$(dirname "$0")" && pwd)"
repo="$(git -C "${ios_dir}" rev-parse --show-toplevel)"
cd "${repo}"

# Kept outside the repo, next to the key: APPLE_API_KEY_ID=… and APPLE_API_ISSUER_ID=…
settings="${HOME}/.appstoreconnect/jgexpenses.env"
if [[ -f "${settings}" ]]; then
  set -a
  # shellcheck source=/dev/null
  source "${settings}"
  set +a
fi
[[ -n "${APPLE_API_KEY_ID:-}" && -n "${APPLE_API_ISSUER_ID:-}" ]] ||
  fail "set APPLE_API_KEY_ID and APPLE_API_ISSUER_ID in ${settings}"
export APPLE_API_KEY_ID APPLE_API_ISSUER_ID
export APPLE_API_KEY_PATH="${HOME}/.appstoreconnect/private_keys/AuthKey_${APPLE_API_KEY_ID}.p8"
[[ -f "${APPLE_API_KEY_PATH}" ]] || fail "no key file at ${APPLE_API_KEY_PATH}"

# Use the release run's number, as CI does. App Store Connect then refuses a second copy of the
# same build, whichever of the two uploads it first.
run="$(gh run list --workflow ci.yml --event release --branch "${tag}" --limit 1 \
  --json databaseId,number --jq '.[0] // empty | "\(.databaseId) \(.number)"')"
[[ -n "${run}" ]] || fail "no release run for ${tag}: publish the release first"
read -r run_id build_number <<< "${run}"
if [[ "${upload}" == true ]]; then
  backend="$(gh run view "${run_id}" --json jobs \
    --jq 'any(.jobs[]; (.name | startswith("deploy-prod")) and .conclusion == "success")')"
  [[ "${backend}" == true ]] || fail "the ${tag} backend is not live yet: wait for deploy-prod"
fi

git fetch --quiet origin "refs/tags/${tag}:refs/tags/${tag}"

# Build the tag in its own checkout, so that nothing uncommitted or newer can get in.
work="$(mktemp -d)"
cleanup() {
  git -C "${repo}" worktree remove --force "${work}/src" 2>/dev/null || true
  rm -rf "${work}"
}
trap cleanup EXIT
LEFTHOOK=0 git worktree add --quiet --detach "${work}/src" "${tag}"

echo "Building ${tag} (build ${build_number})"
(
  cd "${work}/src"
  # This script runs inside a Moon task, whose settings point at the main checkout.
  while IFS= read -r name; do unset "${name}"; done < <(compgen -e MOON_ || true)
  export MISE_TRUSTED_CONFIG_PATHS="${work}/src"
  export JG_VERSION_NAME="${tag#v}" JG_VERSION_CODE="${build_number}"
  moon run ios:build-core-device
  moon run ios:archive-release
)

archive="${work}/src/apps/ios/.build/JGExpenses.xcarchive"
if [[ "${upload}" == true ]]; then
  "${ios_dir}/upload.sh" "${archive}" "${work}/src/apps/ios"
  echo "Uploaded ${tag} (build ${build_number}) to TestFlight"
else
  out="${ios_dir}/.build/${tag}"
  rm -rf "${out}"
  IOS_EXPORT_ONLY="${out}" "${ios_dir}/upload.sh" "${archive}" "${work}/src/apps/ios"
  echo "Signed ${tag} (build ${build_number}) without uploading it: ${out}"
fi
