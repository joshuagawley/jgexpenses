# JGExpenses Android (`apps/android`)

Thin Jetpack Compose client over the shared Rust app (`core/core-uniffi`). Kotlin supplies networking, storage and email sign-in (`platform/`), sends operations as JSON, and renders the workspace that comes back.

```sh
moon run android:build-core      # Rust core + Kotlin bindings into app/core/ (untracked); needs the NDK; rerun after core changes
moon run android:test            # unit tests (against the real core) and lint
moon run android:bundle-release  # release Android App Bundle (.aab) with R8
moon run android:install         # onto a running emulator or device
```

Debug builds talk to port 8080 on the host machine from an emulator (`moon run backend:dev`) and release builds to production. Override with `-Pjg.serverOrigin=…`, `-Pjg.versionName=…`, and `-Pjg.versionCode=…` (or `JG_SERVER_ORIGIN`, `JG_VERSION_NAME`, and `JG_VERSION_CODE` with `moon run android:bundle-release`). Release signing activates automatically when `ANDROID_KEYSTORE_PATH` (or `-Pjg.keystorePath`) is set alongside `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD` (or `-Pjg.keystorePassword` / `-Pjg.keyAlias` / `-Pjg.keyPassword`). Only arm64 is built.

Text is in `app/src/main/res/values/strings.xml`. Tests fail on text left in the code, and on a language that lacks some. To find text that cannot be translated, and layouts that longer words break, switch a debug build's device to “English (XA)”; “ar-XB” mirrors the layout.

The app does what the web app does. Invite links (`https://jgexpenses.joshuagawley.com/join/…`) open it, and an invite opened while signed out is kept until after sign-in. Android only trusts the build that Google Play signed, so try a link on a debug build with:

```sh
adb shell am start -a android.intent.action.VIEW -d https://jgexpenses.joshuagawley.com/join/CODE com.jgexpenses
```

See [Invite links](../../docs/DEPLOY_MOBILE.md#invite-links) for the setup.
