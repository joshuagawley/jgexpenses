# JGExpenses iOS (`apps/ios`)

Thin SwiftUI client over the shared Rust app (`core/core-uniffi`). Swift supplies networking, storage and email sign-in (`Platform/`), sends operations as JSON, and renders the workspace that comes back.

```sh
moon run ios:build-core         # Rust core (device + simulator) + Swift bindings into Core/ (untracked)
moon run ios:build-core-device  # device-only Rust core + Swift bindings (faster for release archives)
moon run ios:test
moon run ios:strings            # add new text to the catalogue; run after ios:test says it is out of date
moon run ios:build-release    # unsigned Release build for generic/platform=iOS
moon run ios:archive-release  # unsigned Release .xcarchive into .build/JGExpenses.xcarchive
open apps/ios/JGExpenses.xcodeproj
```

Debug builds talk to `http://localhost:8080` (`moon run backend:dev`) and release builds to production. Override with the `JG_SERVER_ORIGIN` build setting, and optionally set `JG_VERSION_NAME` / `JG_VERSION_CODE` when running `moon run ios:build-release` or `moon run ios:archive-release`.

Text is in `JGExpenses/Localizable.xcstrings`, which `moon run ios:strings` fills from the code. Tests fail when the two differ, and on text that is not localisable. To find layouts that longer words break, run with the launch arguments `-NSDoubleLocalizedStrings YES`.

The app does what the web app does. Invite links (`https://jgexpenses.joshuagawley.com/join/…`) open it, and an invite opened while signed out is kept until after sign-in. Links are matched against the production site, so builds that talk to another server need the link or its code pasted under Groups → Join with invite. See [Invite links](../../docs/DEPLOY_MOBILE.md#invite-links) for the setup.
