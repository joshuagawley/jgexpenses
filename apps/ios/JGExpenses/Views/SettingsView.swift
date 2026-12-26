import SwiftUI
import UniformTypeIdentifiers

enum Appearance: String, CaseIterable {
    static let key = "appearance"

    case system, light, dark
    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @AppStorage(Appearance.key) private var appearance = Appearance.system
    @State private var confirmsSignOut = false
    @State private var confirmsDelete = false
    @State private var isBusy = false
    @State private var export: ExportFile?

    var body: some View {
        NavigationStack {
            CardForm {
                if let workspace = model.workspace {
                    Section {
                        Picker("Appearance", selection: $appearance) {
                            ForEach(Appearance.allCases, id: \.self) { Text($0.rawValue.capitalized) }
                        }
                    }
                    Section {
                        DisplayNameRow(name: workspace.currentUser.displayName)
                            .id("\(workspace.currentUser.userId):\(workspace.currentUser.displayName)")
                        LabeledContent("Email", value: workspace.currentUser.email)
                    } header: {
                        Text("Account").textCase(nil)
                    } footer: {
                        Text("Your display name is shown to other members in your shared groups.")
                    }
                    Section {
                        LabeledContent("Status") { SyncStatusPill() }
                    } header: {
                        Text("Sync").textCase(nil)
                    }
                    if workspace.auth.mode == .dev { devPersonas(workspace) } else { signOut(workspace) }
                    accountData(workspace)
                }
            }
            .disabled(isBusy)
            .ledgerBackground()
            .navigationTitle("Settings")
        }
    }

    private func devPersonas(_ workspace: Workspace) -> some View {
        Section {
            ForEach(workspace.auth.devUsers) { user in
                ActionButton(user.displayName) {
                    Task { await model.perform(.switchDevUser(userId: user.userId)) }
                }
                .disabled(user.userId == workspace.currentUser.userId)
            }
        } header: {
            Text("Dev persona").textCase(nil)
        }
    }

    private func signOut(_ workspace: Workspace) -> some View {
        Section {
            ActionButton("Sign out", role: .destructive) { confirmsSignOut = true }
                .confirmationDialog(
                    signOutQuestion(workspace.totalPendingCount),
                    isPresented: $confirmsSignOut, titleVisibility: .visible
                ) {
                    Button("Sign out", role: .destructive) {
                        Task { await model.perform(.signOut) }
                    }
                }
        }
    }

    @ViewBuilder
    private func accountData(_ workspace: Workspace) -> some View {
        Section {
            ActionButton("Export data") {
                run { export = await model.exportAccount().map(ExportFile.init) }
            }
            .fileExporter(
                isPresented: Binding(get: { export != nil }, set: { if !$0 { export = nil } }),
                document: export, contentType: .json, defaultFilename: "jgexpenses-export"
            ) { result in
                if case .failure = result { model.failure = "The export could not be saved." }
            }
        } footer: {
            Text("Save your profile, shared group ledgers, and bank inbox as JSON.")
        }
        let blocked =
            workspace.totalPendingCount > 0 || workspace.groups.contains { $0.yourNetMinor != 0 }
        Section {
            ActionButton("Delete account", role: .destructive) { confirmsDelete = true }
                .disabled(blocked)
                .confirmationDialog(
                    "Delete your account?", isPresented: $confirmsDelete, titleVisibility: .visible
                ) {
                    Button("Delete my account", role: .destructive) {
                        run { await model.perform(.deleteAccount) }
                    }
                } message: {
                    Text(
                        "Your profile and private bank inbox will be permanently deleted. Historical expenses you participated in will remain in shared groups under “Deleted user”."
                    )
                }
        } footer: {
            Text(
                blocked
                    ? "Settle all group balances and sync pending changes before deleting your account."
                    : "Permanently delete your account and private bank data. Shared expenses stay in their groups, with your name removed."
            )
        }
    }

    private func signOutQuestion(_ pending: Int) -> String {
        pending == 0
            ? "Sign out of JGExpenses?"
            : "You have \(pending) unsynced changes. They stay on this device and sync when you sign in again."
    }

    private func run(_ work: @escaping () async -> Void) {
        isBusy = true
        Task {
            await work()
            isBusy = false
        }
    }
}

private struct DisplayNameRow: View {
    let name: String
    @Environment(AppModel.self) private var model
    @State private var text: String
    @State private var isBusy = false

    init(name: String) {
        self.name = name
        _text = State(initialValue: name)
    }

    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        AdaptiveFields {
            TextField("Display name", text: $text).textContentType(.name)
            ActionButton(isBusy ? "Saving…" : "Save", minHeight: 44) {
                isBusy = true
                Task {
                    await model.perform(.updateDisplayName(trimmed))
                    isBusy = false
                }
            }
            .disabled(isBusy || trimmed == name || !(1...80).contains(trimmed.count))
        }
        .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
    }
}

private struct ExportFile: FileDocument {
    static let readableContentTypes = [UTType.json]
    let data: Data

    init(data: Data) { self.data = data }
    init(configuration: ReadConfiguration) { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration _: WriteConfiguration) -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}
