# Deploying JGExpenses Mobile Apps (Android & iOS)

Mobile deployments are wired into [ci.yml](../.github/workflows/ci.yml) via two reusable workflows:

- **Android:** [_deploy-android.yml](../.github/workflows/_deploy-android.yml) — signs the `.aab` built by CI with `jarsigner`, authenticates to Google Play via keyless GCP Workload Identity Federation, and uploads to the **Internal testing** track.
- **iOS:** [_deploy-ios.yml](../.github/workflows/_deploy-ios.yml) — exports the unsigned `.xcarchive` built by CI using Xcode cloud-managed signing (`ExportOptions.plist`) and an App Store Connect API Key, uploading straight to **App Store Connect (TestFlight)**.

Both jobs wait for `deploy-prod` so the production Cloud Run backend is live and smoke-tested before new mobile builds ship. Android uploads as soon as its own build passes. iOS also waits for the rest of CI.

---

## Triggers

| Event | Mobile deploy? |
| --- | --- |
| `release: published` (non-prerelease, e.g. `v0.2.0`) | Yes — Android Internal + TestFlight |
| `release: published` (prerelease) | No |
| `workflow_dispatch` with `deploy_environment: production` and `deploy_mobile: true` | Yes |
| `push` to `main` / pull requests | No (CI builds/tests run when affected) |

Version numbers are injected automatically during CI builds:
- **Version name (`versionName` / `MARKETING_VERSION`):** release tag (or semver `image_tag` on `workflow_dispatch`) without leading `v` (defaults to `0.1.0` otherwise).
- **Build number (`versionCode` / `CURRENT_PROJECT_VERSION`):** `github.run_number`.

### Fast path for already-tested commits

On `release: published` and `workflow_dispatch`, CI checks whether the exact `github.sha` already has a successful `push` run of `ci.yml` on `main`:
- If so, `domain`, `core`, `backend`, `e2e`, `design`, `infra`, and the mobile test/lint steps are skipped; iOS builds only the device slice (`ios:build-core-device`).
- If that run (or another successful run on the same SHA) still has unexpired `backend-binary` and `web-dist` artifacts, `backend-release` and `web` are skipped too and `_deploy-cloud-run.yml` downloads them directly.
- Android and iOS release packages are still built/archived on release so the new version name and build number are stamped into the binaries.
- Pass `force_ci: true` on `workflow_dispatch` to run the full CI suite regardless.

---

## Required `production` GitHub Environment configuration

### Secrets
- **Shared GCP WIF (same as Cloud Run):**
  - `GCP_WORKLOAD_IDENTITY_PROVIDER`
  - `GCP_DEPLOY_SERVICE_ACCOUNT` (`github-deployer@jgexpenses-prod-jg.iam.gserviceaccount.com`, invited in Play Console with **Release to testing tracks**)
- **Android upload keystore:**
  - `ANDROID_KEYSTORE_BASE64` — base64-encoded upload keystore (`.p12` / `.jks`)
  - `ANDROID_KEYSTORE_PASSWORD`
  - `ANDROID_KEY_ALIAS` (e.g. `upload`)
  - `ANDROID_KEY_PASSWORD` (optional for PKCS12; falls back to `ANDROID_KEYSTORE_PASSWORD`)
- **iOS App Store Connect API Key (Admin role — required by Apple for Xcode cloud-managed distribution signing):**
  - `APPLE_API_KEY_P8` — raw PEM or base64-encoded `.p8` key file
  - `APPLE_API_KEY_ID`
  - `APPLE_API_ISSUER_ID`

### Optional variables
- `GOOGLE_PLAY_RELEASE_STATUS` — defaults to `draft` so uploads succeed while the Play Console app is still in draft state. Once the app has its first Production release, set this variable to `completed` so Internal testing builds roll out automatically.

---

## Invite links

Links to `https://jgexpenses.joshuagawley.com/join/…` open the apps, and the web app where there is no app. The backend vouches for the apps in two files, built in [app_links.rs](../backend/src/routes/app_links.rs). Deploy it before the apps, as phones read the files when an app is installed or updated.

- **iOS:** `/.well-known/apple-app-site-association`. The `com.jgexpenses` App ID needs the **Associated Domains** capability in the Apple developer portal. CI archives without signing, so [upload.sh](../apps/ios/upload.sh) puts the entitlements back before the export signs the app.
- **Android:** `/.well-known/assetlinks.json`. Add the SHA-256 fingerprint of the **app signing key** (not the upload key) from Play Console → Test and release → App integrity to `ANDROID_CERT_FINGERPRINTS`. Without it, links open in the browser.

---

## Releasing

```bash
gh release create v0.2.0 --generate-notes
```

Publishing the release deploys Cloud Run production, signs and uploads the Android `.aab` to Play Internal testing, and uploads the iOS build to TestFlight.

### Releasing iOS from a Mac

GitHub sometimes has no free macOS runner, and cancels the iOS build after 15 minutes. Once the release is published and its backend is live, build and upload it from a Mac with Xcode instead:

```bash
moon run ios:release -- v0.2.0
```

It builds the tag in a temporary checkout, so uncommitted or newer work cannot get in. It uses the release run's build number, so App Store Connect refuses a second copy if CI uploads the same release later. Add `--no-upload` to sign the app without sending it.

The command needs an App Store Connect API key with the Admin role, kept outside the repo:

- `~/.appstoreconnect/private_keys/AuthKey_<key ID>.p8`
- `~/.appstoreconnect/jgexpenses.env`, with `APPLE_API_KEY_ID=…` and `APPLE_API_ISSUER_ID=…` from App Store Connect → Users and Access → Integrations
