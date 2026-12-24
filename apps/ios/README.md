# JGExpenses iOS (`apps/ios`)

Thin SwiftUI client over the shared Rust app (`core/core-uniffi`). Swift supplies networking, storage and email sign-in (`Platform/`), sends operations as JSON, and renders the workspace that comes back.

```sh
moon run ios:build-core         # Rust core (device + simulator) + Swift bindings into Core/ (untracked)
moon run ios:build-core-device  # device-only Rust core + Swift bindings (faster for release archives)
moon run ios:test
moon run ios:build-release    # unsigned Release build for generic/platform=iOS
moon run ios:archive-release  # unsigned Release .xcarchive into .build/JGExpenses.xcarchive
open apps/ios/JGExpenses.xcodeproj
```

Debug builds talk to `http://localhost:8080` (`moon run backend:dev`) and release builds to production. Override with the `JG_SERVER_ORIGIN` build setting, and optionally set `JG_VERSION_NAME` / `JG_VERSION_CODE` when running `moon run ios:build-release` or `moon run ios:archive-release`.

The app does what the web app does, except that it cannot be opened by an invite link: paste the link or its code under Groups → Join with invite.
