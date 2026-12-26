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
            guard scenePhase == .active else { return }
            await model.becameActive()
            while (try? await Task.sleep(for: .seconds(30))) != nil { await model.poll() }
        }
        .failureAlert()
    }
}

private struct MainTabs: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        TabView {
            Tab("Groups", systemImage: "person.2") { GroupsView() }
            Tab("All expenses", systemImage: "list.bullet") { AllExpensesView() }
            Tab("Bank inbox", systemImage: "tray") { InboxView() }
                .badge(model.workspace?.bankInbox.count ?? 0)
            Tab("Settings", systemImage: "gearshape") { SettingsView() }
        }
        .tabViewStyle(.sidebarAdaptable)
    }
}

extension View {
    /// Shows the model's failure or notice. A sheet covers the root's alert, so sheets need their own.
    func failureAlert() -> some View { modifier(FailureAlert()) }

    func ledgerBackground() -> some View { modifier(LedgerBackground()) }
}

/// The canvas behind a list, whose rows stop widening before names and amounts drift apart.
private struct LedgerBackground: ViewModifier {
    private static let maxWidth: CGFloat = 720
    @State private var margin: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .safeAreaPadding(.horizontal, margin)
            .onGeometryChange(for: CGFloat.self, of: \.size.width) { width in
                margin = max(0, (width - Self.maxWidth) / 2)
            }
            .scrollContentBackground(.hidden)
            .background(Theme.canvas)
    }
}

/// A form whose rows sit on the design system's card colour. A row can still set its own background.
struct CardForm<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        Form { SwiftUI.Group { content }.listRowBackground(Theme.card) }
    }
}

/// A list whose rows sit on the design system's card colour. A row can still set its own background.
struct CardList<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        List { SwiftUI.Group { content }.listRowBackground(Theme.card) }
    }
}

/// A button within a row or list, coloured apart from the text around it.
struct ActionButton: View {
    let title: String
    let role: ButtonRole?
    /// For buttons that share a row, which would otherwise be only as tall as their text.
    let minHeight: CGFloat?
    let action: () -> Void
    @Environment(\.isEnabled) private var isEnabled

    init(
        _ title: String, role: ButtonRole? = nil, minHeight: CGFloat? = nil,
        action: @escaping () -> Void
    ) {
        self.title = title
        self.role = role
        self.minHeight = minHeight
        self.action = action
    }

    var body: some View {
        let color = role == .destructive ? Theme.error : Theme.link
        Button(role: role, action: action) {
            Text(title).frame(minHeight: minHeight).contentShape(.rect)
        }
        .foregroundStyle(isEnabled ? color : Theme.textSecondary)
    }
}

private struct FailureAlert: ViewModifier {
    @Environment(AppModel.self) private var model
    @State private var id = UUID()

    func body(content: Content) -> some View {
        content
            .onAppear { model.alertHosts.append(id) }
            .onDisappear { model.alertHosts.removeAll { $0 == id } }
            .alert(
                model.failure == nil ? "Done" : "Something needs your attention",
                isPresented: Binding(
                    get: { model.alertHosts.last == id && (model.failure ?? model.notice) != nil },
                    set: { if !$0 { (model.failure, model.notice) = (nil, nil) } }),
                actions: { Button("OK") {} },
                message: { Text(model.failure ?? model.notice ?? "") })
    }
}
