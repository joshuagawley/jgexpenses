import SwiftUI

@main
struct JGExpensesApp: App {
    @State private var model = AppModel(app: MobileApp(platform: DevicePlatform.standard()))

    @AppStorage(Appearance.key) private var appearance = Appearance.system

    var body: some Scene {
        WindowGroup {
            RootView().environment(model).preferredColorScheme(appearance.colorScheme)
        }
    }
}
