set shell := ["bash", "-euo", "pipefail", "-c"]

# Use sccache as RUSTC_WRAPPER when installed (respecting any explicit caller override)
export RUSTC_WRAPPER := env("RUSTC_WRAPPER", `command -v sccache 2>/dev/null || true`)

# Prefer cargo-nextest when installed, falling back to cargo test
cargo_test := if `command -v cargo-nextest >/dev/null 2>&1 && echo yes || echo no` == "yes" { "cargo nextest run" } else { "cargo test" }

# List available recipes
default:
    @just --list

# --- Setup & Hooks ---

# Install git and AI coding hooks via lefthook
setup-hooks:
    lefthook install

# --- Local Development ---

# Print the direct connection string for the Neon `dev` branch
dev-db-url:
    neon connection-string dev

# Reset the Neon `dev` branch to match its parent (`production`), then re-trust the dev domain (reset copies production's auth config)
dev-db-reset:
    neon branches reset dev --parent
    neon neon-auth domain add https://jgexpenses-dev.joshuagawley.com --branch dev

# Run the Rust backend locally
dev-backend:
    cargo run -p jgexpenses-backend

# Build Rust WASM bindings into apps/web/src/wasm
build-wasm:
    wasm-pack build core/core-wasm --profile wasm-release --target web --out-dir ../../apps/web/src/wasm --no-pack

# Build the Rust core and its Swift bindings for apps/ios
build-ios-core:
    #!/usr/bin/env bash
    set -euo pipefail
    export IPHONEOS_DEPLOYMENT_TARGET=18.0
    rustup target add aarch64-apple-ios aarch64-apple-ios-sim
    cargo build --release -p jgexpenses-core-uniffi --lib --target aarch64-apple-ios --target aarch64-apple-ios-sim
    lib=libjgexpenses_core_uniffi.a
    out=apps/ios/Core
    rm -rf "$out"
    mkdir -p "$out/include"
    cargo run --quiet -p jgexpenses-core-uniffi --features bindgen --bin uniffi-bindgen -- \
        generate --language swift --no-format --out-dir "$out" "target/aarch64-apple-ios/release/$lib"
    mv "$out/jgexpenses_core_uniffiFFI.h" "$out/include/"
    mv "$out/jgexpenses_core_uniffiFFI.modulemap" "$out/include/module.modulemap"
    xcodebuild -create-xcframework \
        -library "target/aarch64-apple-ios/release/$lib" -headers "$out/include" \
        -library "target/aarch64-apple-ios-sim/release/$lib" -headers "$out/include" \
        -output "$out/JGExpensesCore.xcframework"
    rm -r "$out/include"

# Build the Rust core and its Kotlin bindings for apps/android (arm64 devices and emulators)
build-android-core:
    #!/usr/bin/env bash
    set -euo pipefail
    sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
    ndk="${ANDROID_NDK_HOME:-$(ls -d "$sdk"/ndk/* | sort -V | tail -1)}"
    bin="$(echo "$ndk"/toolchains/llvm/prebuilt/*/bin)"
    export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$bin/aarch64-linux-android28-clang"
    rustup target add aarch64-linux-android
    cargo build --release -p jgexpenses-core-uniffi --lib --target aarch64-linux-android
    lib=libjgexpenses_core_uniffi.so
    out=apps/android/app/core
    rm -rf "$out"
    mkdir -p "$out/jniLibs/arm64-v8a"
    cargo run --quiet -p jgexpenses-core-uniffi --features bindgen --bin uniffi-bindgen -- \
        generate --language kotlin --no-format --out-dir "$out/kotlin" "target/aarch64-linux-android/release/$lib"
    "$bin/llvm-strip" -o "$out/jniLibs/arm64-v8a/$lib" "target/aarch64-linux-android/release/$lib"

# Export backend OpenAPI 3.1 spec to apps/web/openapi.json
export-openapi:
    cargo run --quiet -p jgexpenses-backend --bin export_openapi > apps/web/openapi.json

# Export backend OpenAPI spec and regenerate TypeScript Effect API client
generate-api: export-openapi
    mkdir -p apps/web/src/api
    pnpm --dir apps/web exec openapigen --spec openapi.json --format httpapi --name Api > apps/web/src/api/generated.ts

# Build cross-platform design tokens (Web Tailwind v4, SwiftUI, Jetpack Compose)
build-tokens:
    pnpm --dir design run build

# Build tokens + WASM and start the Effect UI web dev server
dev-web: build-tokens build-wasm
    pnpm --dir apps/web run dev

# Build tokens + WASM and start the local Storybook server
dev-storybook: build-tokens build-wasm
    pnpm --dir apps/web run storybook

# --- Formatting ---

fmt-domain:
    cargo fmt -p jgexpenses-domain

fmt-core:
    cargo fmt -p jgexpenses-sync-core -p jgexpenses-app-core -p jgexpenses-core-wasm -p jgexpenses-core-uniffi

fmt-backend:
    cargo fmt -p jgexpenses-backend

fmt-web:
    pnpm --dir apps/web run fmt

fmt-infra:
    @if command -v terraform >/dev/null 2>&1; then terraform fmt -recursive infra/terraform; else echo "terraform not installed; skipping fmt-infra"; fi

fmt: fmt-domain fmt-core fmt-backend fmt-web fmt-infra

fmt-check-domain:
    cargo fmt -p jgexpenses-domain -- --check

fmt-check-core:
    cargo fmt -p jgexpenses-sync-core -p jgexpenses-app-core -p jgexpenses-core-wasm -p jgexpenses-core-uniffi -- --check

fmt-check-backend:
    cargo fmt -p jgexpenses-backend -- --check

fmt-check-web:
    pnpm --dir apps/web run fmt:check

fmt-check-infra:
    @if command -v terraform >/dev/null 2>&1; then terraform fmt -check -recursive infra/terraform; else echo "terraform not installed; skipping fmt-check-infra"; fi

fmt-check: fmt-check-domain fmt-check-core fmt-check-backend fmt-check-web fmt-check-infra

# --- Linting ---

lint-domain:
    cargo clippy -p jgexpenses-domain --all-targets -- -D warnings

lint-core:
    cargo clippy -p jgexpenses-sync-core -p jgexpenses-app-core -p jgexpenses-core-wasm -p jgexpenses-core-uniffi --all-targets -- -D warnings
    cargo clippy -p jgexpenses-core-wasm --target wasm32-unknown-unknown -- -D warnings

lint-backend:
    cargo clippy -p jgexpenses-backend --all-targets -- -D warnings

lint-web:
    pnpm --dir apps/web run lint
    pnpm --dir apps/web run typecheck

lint-infra:
    @if command -v terraform >/dev/null 2>&1; then terraform -chdir=infra/terraform/envs/prod init -backend=false && terraform -chdir=infra/terraform/envs/prod validate && terraform -chdir=infra/terraform/envs/dev init -backend=false && terraform -chdir=infra/terraform/envs/dev validate; else echo "terraform not installed; skipping lint-infra"; fi

lint: lint-domain lint-core lint-backend lint-web lint-infra

# --- Testing ---

test-domain:
    {{cargo_test}} -p jgexpenses-domain

test-core:
    {{cargo_test}} -p jgexpenses-sync-core -p jgexpenses-app-core -p jgexpenses-core-wasm -p jgexpenses-core-uniffi

# sqlx tests create and drop a database per test. Through Neon's pooler, idle
# pgbouncer sessions keep old test databases open and the drop fails, so prefer
# the direct URL from .env unless DATABASE_URL is already set (as in CI).
test-backend:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ -z "${DATABASE_URL:-}" ] && [ -f .env ]; then
        unpooled="$(sed -n 's/^DATABASE_URL_UNPOOLED=//p' .env | tr -d '"')"
        if [ -n "$unpooled" ]; then export DATABASE_URL="$unpooled"; fi
    fi
    {{cargo_test}} -p jgexpenses-backend

test-web:
    pnpm --dir apps/web run test

# Needs `just build-ios-core` first; `device` is a simulator name
test-ios device="iPhone 17 Pro":
    xcodebuild test -quiet -project apps/ios/JGExpenses.xcodeproj -scheme JGExpenses -destination "platform=iOS Simulator,name={{device}}" -derivedDataPath apps/ios/DerivedData

# Needs `just build-android-core` first
test-android:
    cargo build -p jgexpenses-core-uniffi --lib
    cd apps/android && ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}" ./gradlew testDebugUnitTest lintDebug

test: test-domain test-core test-backend test-web

# Playwright flows against the real backend serving the built web app.
# Needs E2E_DATABASE_URL pointing at a disposable Postgres, e.g.:
#   docker run -d --rm -p 55432:5432 -e POSTGRES_PASSWORD=pw postgres:17-alpine
#   E2E_DATABASE_URL=postgres://postgres:pw@127.0.0.1:55432/postgres just e2e
e2e *args: build-wasm
    pnpm --dir apps/web run build
    cargo build -p jgexpenses-backend --bin jgexpenses-backend
    pnpm --dir apps/web exec playwright test {{args}}

# --- Dependencies ---

# Update Rust workspace dependencies in Cargo.lock to latest SemVer-compatible versions
upgrade-rust:
    cargo update

# Upgrade web app packages in apps/web to latest versions
upgrade-web:
    pnpm --dir apps/web update --latest

# Upgrade design token packages in design to latest versions
upgrade-design:
    pnpm --dir design update --latest

# Upgrade Terraform providers in dev and prod within configured constraints
upgrade-infra:
    @if command -v terraform >/dev/null 2>&1; then terraform -chdir=infra/terraform/envs/prod init -backend=false -upgrade && terraform -chdir=infra/terraform/envs/dev init -backend=false -upgrade; else echo "terraform not installed; skipping upgrade-infra"; fi

# Upgrade all packages across Rust, web, design, and Terraform components
upgrade: upgrade-rust upgrade-web upgrade-design upgrade-infra

# --- CI Entrypoints (shared between local shells and GitHub Actions) ---

ci-domain: fmt-check-domain lint-domain test-domain

ci-core: fmt-check-core lint-core test-core

ci-backend: fmt-check-backend lint-backend test-backend

ci-web: build-wasm fmt-check-web lint-web test-web
    pnpm --dir apps/web run build

ci-design: build-tokens
    git diff --exit-code apps/web/src/styles/tokens.css apps/ios/DesignSystem/Generated/DesignTokens.swift apps/android/app/src/main/java/com/jgexpenses/design/generated/DesignTokens.kt

ci-api: generate-api
    git diff --exit-code apps/web/openapi.json apps/web/src/api/generated.ts

ci-infra: fmt-check-infra lint-infra

# Build and push a production container image with BuildKit layer cache via Cloud Build
deploy-image tag:
    gcloud builds submit --project=jgexpenses-prod-jg --region=europe-west2 --config=cloudbuild.yaml --substitutions=_TAG={{tag}} .
