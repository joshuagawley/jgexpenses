# JGExpenses Android (`apps/android`)

Thin Jetpack Compose client over the shared Rust app (`core/core-uniffi`). Kotlin supplies networking, storage and email sign-in (`platform/`), sends operations as JSON, and renders the workspace that comes back.

```sh
moon run android:build-core   # Rust core + Kotlin bindings into app/core/ (untracked); needs the NDK; rerun after core changes
moon run android:test         # unit tests (against the real core) and lint
moon run android:install      # onto a running emulator or device
```

Debug builds talk to port 8080 on the host machine from an emulator (`moon run backend:dev`) and release builds to production. Override with `-Pjg.serverOrigin=…`. Only arm64 is built.

The app does what the web app does, except that it cannot be opened by an invite link: paste the link or its code under Groups → + → Join with invite.
