import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @State private var confirmsSignOut = false

    var body: some View {
        NavigationStack {
            Form {
                if let workspace = model.workspace {
                    Section {
                        LabeledContent("Display name", value: workspace.currentUser.displayName)
                        LabeledContent("Email", value: workspace.currentUser.email)
                    } header: {
                        Text("Account").textCase(nil)
                    }
                    Section {
                        LabeledContent("Status") { SyncStatusPill() }
                    } header: {
                        Text("Sync").textCase(nil)
                    }
                    if workspace.auth.mode == .dev {
                        Section {
                            ForEach(workspace.auth.devUsers) { user in
                                Button(user.displayName) {
                                    Task { await model.perform(.switchDevUser(userId: user.userId)) }
                                }
                                .disabled(user.userId == workspace.currentUser.userId)
                            }
                        } header: {
                            Text("Dev persona").textCase(nil)
                        }
                    } else {
                        Section {
                            Button("Sign out", role: .destructive) { confirmsSignOut = true }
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
                }
            }
            .ledgerBackground()
            .navigationTitle("Settings")
        }
    }

    private func signOutQuestion(_ pending: Int) -> String {
        pending == 0
            ? "Sign out of JGExpenses?"
            : "You have \(pending) unsynced changes. They stay on this device and sync when you sign in again."
    }
}
