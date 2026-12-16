set shell := ["bash", "-euo", "pipefail", "-c"]

# List available recipes
default:
    @just --list

# --- Setup & Hooks ---

# Install git and AI coding hooks via lefthook
setup-hooks:
    lefthook install

# --- Local Development ---

# Start local PostgreSQL and MinIO (S3-compatible object storage)
dev-infra:
    docker compose up -d

# Stop local infrastructure containers
dev-infra-down:
    docker compose down

# Run the Rust backend locally
dev-backend:
    cargo run --manifest-path backend/Cargo.toml

# Build Rust WASM bindings into apps/web/src/wasm
build-wasm:
    wasm-pack build core/core-wasm --target web --out-dir ../../apps/web/src/wasm --no-pack

# Export backend OpenAPI 3.1 spec to apps/web/openapi.json
export-openapi:
    cargo run --quiet --manifest-path backend/Cargo.toml --bin export_openapi > apps/web/openapi.json

# Export backend OpenAPI spec and regenerate TypeScript Effect API client
generate-api: export-openapi
    mkdir -p apps/web/src/api
    pnpm --dir apps/web exec openapigen --spec openapi.json --format httpclient --name ApiClient > apps/web/src/api/generated.ts

# Build cross-platform design tokens (Web Tailwind v4, SwiftUI, Jetpack Compose)
build-tokens:
    pnpm --dir design run build

# Build tokens + WASM and start the Effect UI web dev server
dev-web: build-tokens build-wasm
    pnpm --dir apps/web run dev

# --- Formatting ---

fmt-domain:
    cargo fmt --manifest-path shared/domain/Cargo.toml

fmt-core:
    cargo fmt --all --manifest-path core/Cargo.toml

fmt-backend:
    cargo fmt --manifest-path backend/Cargo.toml

fmt-web:
    pnpm --dir apps/web run fmt

fmt-infra:
    @if command -v terraform >/dev/null 2>&1; then terraform fmt -recursive infra/terraform; else echo "terraform not installed; skipping fmt-infra"; fi

fmt: fmt-domain fmt-core fmt-backend fmt-web fmt-infra

fmt-check-domain:
    cargo fmt --manifest-path shared/domain/Cargo.toml -- --check

fmt-check-core:
    cargo fmt --all --manifest-path core/Cargo.toml -- --check

fmt-check-backend:
    cargo fmt --manifest-path backend/Cargo.toml -- --check

fmt-check-web:
    pnpm --dir apps/web run fmt:check

fmt-check-infra:
    @if command -v terraform >/dev/null 2>&1; then terraform fmt -check -recursive infra/terraform; else echo "terraform not installed; skipping fmt-check-infra"; fi

fmt-check: fmt-check-domain fmt-check-core fmt-check-backend fmt-check-web fmt-check-infra

# --- Linting ---

lint-domain:
    cargo clippy --manifest-path shared/domain/Cargo.toml --all-targets -- -D warnings

lint-core:
    cargo clippy --manifest-path core/Cargo.toml --workspace --all-targets -- -D warnings
    cargo check --manifest-path core/Cargo.toml -p jgexpenses-core-wasm --target wasm32-unknown-unknown

lint-backend:
    cargo clippy --manifest-path backend/Cargo.toml --all-targets -- -D warnings

lint-web:
    pnpm --dir apps/web run lint
    pnpm --dir apps/web run typecheck

lint-infra:
    @if command -v terraform >/dev/null 2>&1; then terraform -chdir=infra/terraform/envs/prod init -backend=false && terraform -chdir=infra/terraform/envs/prod validate; else echo "terraform not installed; skipping lint-infra"; fi

lint: lint-domain lint-core lint-backend lint-web lint-infra

# --- Testing ---

test-domain:
    cargo test --manifest-path shared/domain/Cargo.toml

test-core:
    cargo test --manifest-path core/Cargo.toml --workspace

test-backend:
    cargo test --manifest-path backend/Cargo.toml

test-web:
    pnpm --dir apps/web run test

test: test-domain test-core test-backend test-web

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
