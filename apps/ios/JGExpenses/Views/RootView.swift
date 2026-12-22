import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        SwiftUI.Group {
            if let workspace = model.workspace {
                if workspace.auth.mode == .unauthenticated {
                    SignInView(auth: workspace.auth)
                } else if workspace.currentUser.needsDisplayName == true {
                    CompleteProfileView()
                } else {
                    MainTabs()
                }
            } else {
                ProgressView("Loading…").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .foregroundStyle(Theme.textPrimary)
        .tint(Theme.link)
        .task(id: scenePhase) {
            if scenePhase == .active { await model.becameActive() }
        }
        .failureAlert()
    }
}

private struct MainTabs: View {
    var body: some View {
        TabView {
            Tab("Groups", systemImage: "person.2") { GroupsView() }
            Tab("All expenses", systemImage: "list.bullet") { AllExpensesView() }
            Tab("Settings", systemImage: "gearshape") { SettingsView() }
        }
    }
}

extension View {
    /// Shows the model's failure. A sheet covers the root's alert, so sheets need their own.
    func failureAlert() -> some View { modifier(FailureAlert()) }

    func ledgerBackground() -> some View {
        scrollContentBackground(.hidden).background(Theme.canvas)
    }
}

private struct FailureAlert: ViewModifier {
    @Environment(AppModel.self) private var model
    @State private var isVisible = false

    func body(content: Content) -> some View {
        content
            .onAppear { isVisible = true }
            .onDisappear { isVisible = false }
            .alert(
                "Something needs your attention",
                isPresented: Binding(
                    get: { isVisible && model.failure != nil },
                    set: { if !$0 { model.failure = nil } }),
                actions: { Button("OK") {} },
                message: { Text(model.failure ?? "") })
    }
}
