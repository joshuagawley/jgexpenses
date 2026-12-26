import SwiftUI

@main
struct JGExpensesApp: App {
    @State private var model = AppModel(app: MobileApp(platform: DevicePlatform.standard()))

    var body: some Scene {
        WindowGroup {
            RootView().environment(model)
        }
    }
}
