# JGExpenses Android (`apps/android`)

Thin Jetpack Compose client over the shared Rust app (`core/core-uniffi`). Kotlin supplies networking, storage and email sign-in (`platform/`), sends operations as JSON, and renders the workspace that comes back.

```sh
just build-android-core   # Rust core + Kotlin bindings into app/core/ (untracked); needs the NDK; rerun after core changes
just test-android         # unit tests (against the real core) and lint
cd apps/android && ./gradlew installDebug
```

Debug builds talk to port 8080 on the host machine from an emulator (`just dev-backend`) and release builds to production. Override with `-Pjg.serverOrigin=…`. Only arm64 is built.

Not built yet: Bank inbox, editing expenses, settling up, other currencies and split modes, receipts, and creating or managing groups.
