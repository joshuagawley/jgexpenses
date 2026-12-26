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
            Tab("Groups", systemImage: "person.2") { GroupsView().banner() }
            Tab("All expenses", systemImage: "list.bullet") { AllExpensesView().banner() }
            Tab("Bank inbox", systemImage: "tray") { InboxView().banner() }
                .badge(model.workspace?.bankInbox.count ?? 0)
            Tab("Settings", systemImage: "gearshape") { SettingsView().banner() }
        }
        .tabViewStyle(.sidebarAdaptable)
    }
}

extension View {
    /// Shows the model's failure. A sheet covers the root's alert, so sheets need their own.
    func failureAlert() -> some View { modifier(FailureAlert()) }

    /// Shows the model's banner at the bottom. A sheet covers the tabs' banner, so one that stays
    /// open after something worked needs its own.
    func banner() -> some View { modifier(BannerHost()) }

    func ledgerBackground() -> some View { modifier(LedgerBackground()) }

    /// Adds Cancel to a form in a sheet, which asks first once something would be lost.
    func cancellable(isEdited: Bool, isBusy: Bool) -> some View {
        modifier(Cancellable(isEdited: isEdited, isBusy: isBusy))
    }
}

/// A bar's main action, set apart from Cancel and the rest.
struct ProminentButton: View {
    let title: String
    let action: () -> Void
    @Environment(\.isEnabled) private var isEnabled

    init(_ title: String, action: @escaping () -> Void) {
        self.title = title
        self.action = action
    }

    var body: some View {
        if #available(iOS 26, *) {
            Button(action: action) {
                // Left alone, the label turns black in dark mode, which is hard to read on the tint.
                Text(title).foregroundStyle(isEnabled ? Theme.textInverse : Theme.textSecondary)
            }
            .buttonStyle(.glassProminent)
            .tint(Theme.action)
        } else {
            Button(title, action: action).fontWeight(.semibold)
        }
    }
}

extension EnvironmentValues {
    /// Whether a sheet is showing a form in place of its own content, which comes back when the
    /// form closes.
    @Entry var isEditingInPlace: Binding<Bool>?
}

/// Closes a form: back to what its sheet showed before, or else the whole sheet.
@MainActor
struct CloseForm: DynamicProperty {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.isEditingInPlace) private var isEditingInPlace

    func callAsFunction() {
        if let isEditingInPlace { isEditingInPlace.wrappedValue = false } else { dismiss() }
    }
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
            // Set here and not on the root, where it would also colour disabled toolbar buttons.
            .foregroundStyle(Theme.textPrimary)
    }
}

private struct Cancellable: ViewModifier {
    let isEdited: Bool
    let isBusy: Bool
    private let close = CloseForm()
    @State private var asksToDiscard = false

    func body(content: Content) -> some View {
        content
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { if isEdited { asksToDiscard = true } else { close() } }
                        .confirmationDialog(
                            "Discard what you have entered?", isPresented: $asksToDiscard,
                            titleVisibility: .visible
                        ) {
                            Button("Discard", role: .destructive) { close() }
                            Button("Keep editing", role: .cancel) {}
                        }
                }
            }
            .interactiveDismissDisabled(isEdited || isBusy)
    }
}

private struct BannerHost: ViewModifier {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .safeAreaInset(edge: .bottom) {
                if let banner = model.banner { BannerView(banner: banner) }
            }
            .animation(reduceMotion ? nil : .snappy, value: model.banner?.id)
    }
}

private struct BannerView: View {
    let banner: Banner
    @Environment(AppModel.self) private var model

    var body: some View {
        AdaptiveRow {
            Text(banner.message).foregroundStyle(Theme.textPrimary)
        } trailing: {
            HStack(spacing: DesignTokens.spacingMd) {
                if let undo = banner.undo {
                    ActionButton("Undo", minHeight: 44) { Task { await model.undo(undo) } }
                        .fontWeight(.semibold)
                }
                ActionButton("Dismiss", minHeight: 44) { model.closeBanner() }
            }
        }
        .font(.subheadline)
        .padding(.horizontal, DesignTokens.spacingMd)
        .padding(.vertical, DesignTokens.spacingXs)
        .background(Theme.card, in: .rect(cornerRadius: 12))
        .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.textSecondary.opacity(0.4)) }
        .shadow(color: .black.opacity(0.15), radius: 8, y: 2)
        .frame(maxWidth: 520)
        .padding(DesignTokens.spacingSm)
        .transition(.move(edge: .bottom).combined(with: .opacity))
        .accessibilityElement(children: .contain)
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
        .foregroundStyle(isEnabled ? AnyShapeStyle(color) : AnyShapeStyle(.tertiary))
    }
}

/// What a row opens and where that stands now, with a chevron to show that it can be tapped.
struct DisclosureRow<Label: View>: View {
    let value: String
    let action: () -> Void
    @ViewBuilder let label: Label

    var body: some View {
        Button(action: action) {
            HStack {
                LabeledContent {
                    Text(value).foregroundStyle(Theme.textSecondary)
                } label: {
                    label
                }
                Image(systemName: "chevron.forward")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.tertiary)
                    .accessibilityHidden(true)
            }
        }
    }
}

/// Asks which group an action is for, unless there is only one.
struct GroupMenu<Label: View>: View {
    let groups: [Group]
    let action: (Group) -> Void
    @ViewBuilder let label: Label

    var body: some View {
        if groups.count == 1, let group = groups.first {
            Button { action(group) } label: { label }
        } else {
            Menu {
                ForEach(groups) { group in Button(group.name) { action(group) } }
            } label: {
                label
            }
            .disabled(groups.isEmpty)
        }
    }
}

/// Rows that stand in for a list that could not be loaded, so that it is not taken for an empty one.
struct LoadFailedRows: View {
    let what: String
    let failure: LoadFailure
    let retry: () async -> Void

    var body: some View {
        Text(failure == .offline ? "\(what) cannot be loaded offline." : "\(what) could not be loaded.")
            .foregroundStyle(Theme.textSecondary)
        ActionButton("Try again") { Task { await retry() } }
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
                model.failure?.title ?? "",
                isPresented: Binding(
                    get: { model.alertHosts.last == id && model.failure != nil },
                    set: { if !$0 { model.failure = nil } }),
                actions: { Button("OK") {} },
                message: { Text(model.failure?.message ?? "") })
    }
}
