# JGExpenses iOS (`apps/ios`)

Thin SwiftUI client over the shared Rust app (`core/core-uniffi`). Swift supplies networking, storage and email sign-in (`Platform/`), sends operations as JSON, and renders the workspace that comes back.

```sh
just build-ios-core   # Rust core + Swift bindings into Core/ (untracked); rerun after core changes
just test-ios
open apps/ios/JGExpenses.xcodeproj
```

Debug builds talk to `http://localhost:8080` (`just dev-backend`) and release builds to production. Override with the `JG_SERVER_ORIGIN` build setting.

Not built yet: Bank inbox, editing expenses, settling up, other currencies and split modes, receipts, and creating or managing groups.
