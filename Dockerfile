# Multi-stage production container for Cloud Run (single binary serving API + static Web/WASM SPA).

FROM rust:1.100.1-slim-bookworm AS wasm-builder
COPY --from=ghcr.io/jdx/mise:2026.12.15 /usr/local/bin/mise /usr/local/bin/mise
ENV PATH="/root/.local/share/mise/shims:$PATH"
WORKDIR /app
COPY mise.toml ./
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
    && rustup target add wasm32-unknown-unknown \
    && MISE_YES=1 mise trust && mise install aqua:wasm-bindgen/wasm-pack

# Cache WASM dependency compilation separately from workspace source edits.
COPY Cargo.toml Cargo.lock ./
COPY shared/domain/Cargo.toml ./shared/domain/Cargo.toml
COPY core/sync-core/Cargo.toml ./core/sync-core/Cargo.toml
COPY core/app-core/Cargo.toml ./core/app-core/Cargo.toml
COPY core/core-wasm/Cargo.toml ./core/core-wasm/Cargo.toml
COPY core/core-uniffi/Cargo.toml ./core/core-uniffi/Cargo.toml
COPY backend/Cargo.toml ./backend/Cargo.toml
RUN mkdir -p shared/domain/src core/sync-core/src core/app-core/src core/core-wasm/src core/core-uniffi/src backend/src \
    && touch shared/domain/src/lib.rs core/sync-core/src/lib.rs core/app-core/src/lib.rs core/core-wasm/src/lib.rs core/core-uniffi/src/lib.rs backend/src/lib.rs \
    && printf 'fn main() {}\n' > backend/src/main.rs \
    && cargo build --profile wasm-release --locked --target wasm32-unknown-unknown -p jgexpenses-core-wasm

COPY shared/domain/src ./shared/domain/src
COPY core/sync-core/src ./core/sync-core/src
COPY core/app-core/src ./core/app-core/src
COPY core/core-wasm/src ./core/core-wasm/src
COPY core/core-uniffi/src ./core/core-uniffi/src
RUN find shared/domain/src core -name "*.rs" -exec touch {} + \
    && wasm-pack build core/core-wasm --profile wasm-release --target web --out-dir /out/wasm --no-pack

FROM node:26-slim AS web-builder
# Corepack resolves pnpm from the "packageManager" field of package.json in the working directory.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN npm install -g corepack@latest && corepack enable
WORKDIR /app/apps/web
COPY apps/web/package.json apps/web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --allow-build=esbuild
COPY apps/web ./
COPY --from=wasm-builder /out/wasm ./src/wasm
RUN pnpm run build

FROM rust:1.100.1-slim-bookworm AS backend-builder
COPY --from=ghcr.io/jdx/mise:2026.12.15 /usr/local/bin/mise /usr/local/bin/mise
ENV PATH="/root/.local/share/mise/shims:$PATH" \
    CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_RUSTFLAGS="-C link-arg=-fuse-ld=mold" \
    CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_RUSTFLAGS="-C link-arg=-fuse-ld=mold"
WORKDIR /app
COPY mise.toml ./
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
    && MISE_YES=1 mise trust && mise install mold

# Cache backend dependency compilation separately from application source edits.
COPY Cargo.toml Cargo.lock ./
COPY shared/domain/Cargo.toml ./shared/domain/Cargo.toml
COPY core/sync-core/Cargo.toml ./core/sync-core/Cargo.toml
COPY core/app-core/Cargo.toml ./core/app-core/Cargo.toml
COPY core/core-wasm/Cargo.toml ./core/core-wasm/Cargo.toml
COPY core/core-uniffi/Cargo.toml ./core/core-uniffi/Cargo.toml
COPY backend/Cargo.toml ./backend/Cargo.toml
RUN mkdir -p shared/domain/src core/sync-core/src core/app-core/src core/core-wasm/src core/core-uniffi/src backend/src \
    && touch shared/domain/src/lib.rs core/sync-core/src/lib.rs core/app-core/src/lib.rs core/core-wasm/src/lib.rs core/core-uniffi/src/lib.rs backend/src/lib.rs \
    && printf 'fn main() {}\n' > backend/src/main.rs \
    && cargo build -p jgexpenses-backend --release --locked

COPY shared/domain/src ./shared/domain/src
COPY backend/src ./backend/src
COPY backend/migrations ./backend/migrations
RUN find shared/domain/src backend/src -name "*.rs" -exec touch {} + \
    && cargo build -p jgexpenses-backend --bin jgexpenses-backend --release --locked

FROM ubuntu:26.04 AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
RUN useradd --system --uid 10001 --create-home appuser
WORKDIR /app
COPY --from=backend-builder /app/target/release/jgexpenses-backend /usr/local/bin/jgexpenses-backend
COPY --from=web-builder /app/apps/web/dist /app/web
RUN chown -R appuser:appuser /app

USER appuser
ENV PORT=8080 \
    STATIC_DIR=/app/web \
    RUST_LOG=info
EXPOSE 8080
CMD ["jgexpenses-backend"]
