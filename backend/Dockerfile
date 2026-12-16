# Build context is the repository root so `shared/domain` is available.
FROM rust:1.99-slim-bookworm AS builder
RUN apt-get update && apt-get install -y --no-install-recommends mold && rm -rf /var/lib/apt/lists/*
ENV CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_RUSTFLAGS="-C link-arg=-fuse-ld=mold" \
    CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_RUSTFLAGS="-C link-arg=-fuse-ld=mold"
WORKDIR /app

COPY shared/domain ./shared/domain
COPY backend ./backend

WORKDIR /app/backend
RUN cargo build --release --locked

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=builder /app/backend/target/release/jgexpenses-backend /usr/local/bin/jgexpenses-backend

ENV PORT=8080
EXPOSE 8080
CMD ["jgexpenses-backend"]
