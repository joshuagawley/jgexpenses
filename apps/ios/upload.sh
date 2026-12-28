#!/usr/bin/env bash
# Sign an unsigned .xcarchive with Apple's cloud-managed certificate and upload it to TestFlight.
# Usage: upload.sh <xcarchive> [ios source folder the archive was built from]
# Needs APPLE_API_KEY_PATH, APPLE_API_KEY_ID and APPLE_API_ISSUER_ID.
# IOS_EXPORT_ONLY=<folder> signs and writes the .ipa there instead of uploading it.
set -euo pipefail

archive="${1:?usage: upload.sh <xcarchive> [ios source folder]}"
source_dir="${2:-$(cd "$(dirname "$0")" && pwd)}"
: "${APPLE_API_KEY_PATH:?}" "${APPLE_API_KEY_ID:?}" "${APPLE_API_ISSUER_ID:?}"

work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT
options="${work}/ExportOptions.plist"
cp "${source_dir}/ExportOptions.plist" "${options}"
export_dir="${work}/export"
if [[ -n "${IOS_EXPORT_ONLY:-}" ]]; then
  plutil -replace destination -string export "${options}"
  export_dir="${IOS_EXPORT_ONLY}"
fi

# The archive is built without signing, which leaves the entitlements out. The export signs with
# whatever the archived app already claims, so put them back first.
codesign --force --sign - --entitlements "${source_dir}/JGExpenses.entitlements" \
  "${archive}/Products/Applications/JGExpenses.app"

xcodebuild -exportArchive \
  -archivePath "${archive}" \
  -exportPath "${export_dir}" \
  -exportOptionsPlist "${options}" \
  -allowProvisioningUpdates \
  -authenticationKeyPath "${APPLE_API_KEY_PATH}" \
  -authenticationKeyID "${APPLE_API_KEY_ID}" \
  -authenticationKeyIssuerID "${APPLE_API_ISSUER_ID}"
