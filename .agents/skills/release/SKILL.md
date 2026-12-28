---
name: release
description: >-
  Creates, publishes, and monitors a new JGExpenses release across Cloud Run,
  Google Play Internal testing, and App Store Connect (TestFlight), including
  drafting user-facing British English release notes and falling back to local
  Mac TestFlight upload when the GitHub macOS runner fails or times out. Use
  when the user asks to cut, create, tag, publish, or ship a new release, draft
  release notes, or recover a stalled iOS release upload.
---

# Release JGExpenses

## Release Architecture

- **No version files are bumped in git.** `apps/android/app/build.gradle.kts` and `apps/ios/JGExpenses.xcodeproj/project.pbxproj` stay at their defaults (`0.1.0` / `1`). `.github/workflows/ci.yml` injects `JG_VERSION_NAME` (release tag without leading `v`) and `JG_VERSION_CODE` (`github.run_number`) during release builds.
- **Trigger:** Publishing a non-prerelease GitHub Release triggers `.github/workflows/ci.yml` (`release: types: [published]`), which runs:
  - `deploy-prod` — Cloud Run (`europe-west2`) via Terraform + `/v1/auth/config` smoke test
  - `deploy-android-prod` — signed `.aab` uploaded to Google Play Internal testing
  - `deploy-ios-prod` — exported `.xcarchive` uploaded to App Store Connect (TestFlight)
- **Prereleases:** Publishing with `--prerelease` skips production and mobile deploys.
- **Fast path & artifact reuse:** `ci.yml`'s `prior-ci` step skips redundant checks and tests when `HEAD` already has a successful `push` run on `main`, and reuses `backend-binary` and `web-dist` artifacts if unexpired (< 24h). **Do not create an extra release-notes commit on `main`** — keep `HEAD` on the already-tested commit and pass drafted notes directly to `gh release create --notes-file`.

## Steps

### 1. Preflight checks

Note: `git fetch`, `git ls-remote`, and `gh` require network access (in sandboxed environments, retry with `BypassSandbox: true` if blocked).

1. Fetch remote state and tags:
   ```bash
   git fetch origin --tags
   ```
2. Verify the working tree is clean, on `main`, and synced with `origin/main`:
   ```bash
   git rev-parse --abbrev-ref HEAD
   git status --short
   git rev-parse HEAD
   git rev-parse origin/main
   ```
   If not on `main`, dirty, or diverged from `origin/main`, stop and resolve with the user before continuing.
3. Find the latest SemVer tag and inspect commits since it:
   ```bash
   git tag -l 'v*' --sort=-v:refname | head -n 10
   git log --oneline <prev_tag>..HEAD
   ```
   If there are no commits since `<prev_tag>`, stop and tell the user.
4. Check `ci.yml` status for `HEAD` on `main`:
   ```bash
   gh run list --workflow ci.yml --branch main --event push --limit 10 \
     --json databaseId,headSha,status,conclusion,createdAt,url
   ```
   - `completed` + `success` for `HEAD`: note that the `prior-ci` fast-path will apply, and note whether the run is within 24 hours (artifact reuse eligible).
   - `in_progress` or `queued` for `HEAD`: ask whether to wait for it to finish (to unlock fast-path and artifact reuse) or proceed anyway.
   - Latest `push` run for `HEAD` failed: **stop** and report the failure URL unless the user explicitly overrides.

### 2. Choose and validate the version tag

If the user did not specify a version, propose the next SemVer tag from conventional commits since `<prev_tag>`:

- Breaking change (`!:` or `BREAKING CHANGE`) → minor bump while `0.x.y` (major once `>= 1.0.0`); call this out explicitly.
- Any `feat` commit → next minor (`v0.X.0` → `v0.(X+1).0`).
- Only `fix` / `perf` / `refactor` / `chore` / `docs` / `ci` / `test` → next patch (`v0.X.Y` → `v0.X.(Y+1)`).

Validate the tag:
- Must strictly match `^v[0-9]+\.[0-9]+\.[0-9]+$` (required by `apps/ios/release.sh` and `ci.yml`).
- Must not already exist locally or on `origin`:
  ```bash
  git tag -l <tag>
  git ls-remote --tags origin refs/tags/<tag>
  ```

### 3. Draft release notes

1. Read [references/release-notes-style.md](./references/release-notes-style.md) and `GLOSSARY.md`.
2. Inspect full commit messages since `<prev_tag>`:
   ```bash
   git log <prev_tag>..HEAD --format="%h %s%n%b---"
   ```
3. Draft plain, user-facing British English release notes:
   - Opening one-sentence summary (no `# vX.Y.Z` H1 heading — GitHub Releases displays the title as H1).
   - `## New`, `## Better` (with optional `### Web`, `### iOS`, `### Android` subsections only for platform-specific items), and `## Fixed`. Omit empty sections.
   - Omit purely internal commits (CI, refactors, agent tooling, tests) unless they have a user-visible effect.
   - End with:
     `**Full changelog**: https://github.com/joshuagawley/jgexpenses/compare/<prev_tag>...<tag>`
4. Keep the notes in a temporary file only — do **not** create or commit `docs/releases/<tag>.md`.

### 4. Confirm before publishing

Present the release plan to the user and **wait for explicit approval** before running `gh release create`:

- Tag (`<tag>`) and release type (Production release vs Pre-release)
- Target commit (`<short_sha>` and subject) and `main` CI fast-path / artifact-reuse status
- Full drafted release notes

### 5. Publish the GitHub Release

1. Write the approved notes to `/tmp/jgexpenses-release-<tag>.md`.
2. Publish the release targeting the exact approved full commit SHA (add `--prerelease` only if the user explicitly requested a prerelease):
   ```bash
   gh release create <tag> \
     --target <full_commit_sha> \
     --title "<tag>" \
     --notes-file /tmp/jgexpenses-release-<tag>.md
   ```
3. Delete `/tmp/jgexpenses-release-<tag>.md`.
4. Fetch the newly created tag locally:
   ```bash
   git fetch origin "refs/tags/<tag>:refs/tags/<tag>"
   ```
5. If published with `--prerelease`, stop here and report the release URL.

### 6. Monitor the release workflow

1. Locate the `release`-triggered `ci.yml` run for `<tag>` (retry briefly if GitHub takes a few seconds to create it):
   ```bash
   gh run list --workflow ci.yml --event release --branch "<tag>" --limit 5 \
     --json databaseId,number,status,conclusion,url
   ```
2. Watch the run to completion via `gh run watch <run_id>` or poll with:
   ```bash
   gh run view <run_id> --json status,conclusion,jobs
   ```
   Track:
   - `changes` (fast-path / artifact reuse)
   - `deploy-prod` (Cloud Run + Terraform + `/v1/auth/config` smoke test)
   - `android` and `deploy-android-prod` (Google Play Internal testing)
   - `ios` and `deploy-ios-prod` (TestFlight)
3. Failure handling:
   - **`deploy-prod` stopped at `Block deletes and replacements`:** Do **not** automatically re-run with `allow_destroy: true`. Report the job summary URL so the user can inspect the Terraform plan and decide.
   - **`deploy-prod` failed:** Report the failing step logs and do **not** run the local iOS upload (mobile builds require the new backend to be live first).

### 7. Local Mac iOS fallback (if CI iOS fails or times out)

Run this step when `deploy-prod` succeeded **and** either:
- `ios` or `deploy-ios-prod` failed or was cancelled (for example, no free `macos-26` runner / 15-minute cancellation), **or**
- `ios` stays `queued` for more than ~10 minutes after `deploy-prod` succeeded and the user wants to upload from a Mac.

1. Verify local prerequisites:
   - Running on macOS (`uname -s` equals `Darwin`) with Xcode (`xcodebuild -version`).
   - `~/.appstoreconnect/jgexpenses.env` exists (defines `APPLE_API_KEY_ID` and `APPLE_API_ISSUER_ID`).
   - `~/.appstoreconnect/private_keys/AuthKey_<APPLE_API_KEY_ID>.p8` exists.
   If any prerequisite is missing, report what is missing (refer to `docs/DEPLOY_MOBILE.md`) and stop.
2. Run:
   ```bash
   moon run ios:release -- <tag>
   ```
   Pass `--no-upload` only if the user explicitly asked to sign without uploading. `apps/ios/release.sh` checks out `<tag>` in a temporary detached git worktree and uses the GitHub release run's `number` as `CURRENT_PROJECT_VERSION`, so App Store Connect rejects a duplicate if CI finishes and uploads later.

### 8. Report final release summary

Report a concise summary covering:

- Release tag and GitHub Release URL
- Actions run URL and build number (`run_number`)
- Production web/API (`https://jgexpenses.joshuagawley.com`) status
- Android (Google Play Internal testing) status
- iOS (TestFlight) status (note whether uploaded by CI or local Mac fallback)
