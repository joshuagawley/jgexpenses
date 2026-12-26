import SwiftUI
import UniformTypeIdentifiers

private let maxNameLength = 80

struct CreateGroupSheet: View {
    let onOpen: (String) -> Void
    @Environment(AppModel.self) private var model
    @State private var name = ""
    @State private var currency = "GBP"

    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        FormSheet(
            title: "New group", action: "Create", values: [name, currency],
            canSubmit: (1...maxNameLength).contains(trimmed.count)
        ) {
            let created: InGroup? = await model.update(
                .createGroup(name: trimmed, baseCurrency: currency))
            if let created { onOpen(created.groupId) }
            return created != nil
        } content: {
            TextField("Group name", text: $name, prompt: Text("Lisbon trip, Flat 4B…"))
            Picker("Base currency", selection: $currency) {
                Text("GBP (£)").tag("GBP")
                Text("EUR (€)").tag("EUR")
                Text("USD ($)").tag("USD")
            }
        }
    }
}

struct JoinGroupSheet: View {
    let onOpen: (String) -> Void
    @Environment(AppModel.self) private var model
    @State private var text = ""

    var body: some View {
        FormSheet(
            title: "Join group", action: "Join", values: [text],
            canSubmit: InviteLink.code(in: text) != nil
        ) {
            guard let code = InviteLink.code(in: text) else { return false }
            let joined: InGroup? = await model.update(.joinByInvite(code: code))
            if let joined { onOpen(joined.groupId) }
            return joined != nil
        } content: {
            Section {
                TextField("Invite link or code", text: $text)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                PasteButton(payloadType: String.self) { pasted in
                    Task { @MainActor in text = pasted.first ?? "" }
                }
                .tint(Theme.action)
            } footer: {
                Text("Paste the invite someone sent you.")
            }
        }
    }
}

struct InviteSheet: View {
    let group: Group
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var invite: Invite?
    @State private var email = ""
    @State private var isBusy = false

    var body: some View {
        NavigationStack {
            CardForm {
                Section {
                    if let invite {
                        InviteLinkRow(code: invite.code)
                    } else {
                        ActionButton("Generate invite link") {
                            run { invite = await model.load(.createInvite(groupId: group.id)) }
                        }
                    }
                } header: {
                    Text("Share invite link").textCase(nil)
                } footer: {
                    Text("Anyone signed in with this link can join the group for 7 days.")
                }
                Section {
                    TextField("Email address", text: $email)
                        .textContentType(.emailAddress)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    ActionButton("Add") {
                        run {
                            let address = email.trimmingCharacters(in: .whitespaces)
                            let added = await model.perform(
                                .addMemberByEmail(groupId: group.id, email: address))
                            if added {
                                email = ""
                                model.announce("\(address) is now in \(group.name).")
                            }
                        }
                    }
                    .disabled(!email.contains("@"))
                } header: {
                    Text("Add by email").textCase(nil)
                }
            }
            .disabled(isBusy)
            .ledgerBackground()
            .navigationTitle("Invite to \(group.name)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { DoneButton() }
        }
        .failureAlert()
        .banner()
    }

    private func run(_ work: @escaping () async -> Void) {
        isBusy = true
        Task {
            await work()
            isBusy = false
        }
    }
}

struct DoneButton: ToolbarContent {
    @Environment(\.dismiss) private var dismiss

    var body: some ToolbarContent {
        ToolbarItem(placement: .confirmationAction) {
            Button("Done") { dismiss() }.prominentAction()
        }
    }
}

private struct InviteLinkRow: View {
    let code: String

    var body: some View {
        let url = InviteLink.url(code: code, origin: DevicePlatform.serverOrigin)
        ShareLink(item: url) {
            Label(code, systemImage: "square.and.arrow.up").monospaced().lineLimit(1)
        }
        .foregroundStyle(Theme.link)
        .accessibilityLabel("Share invite \(code)")
    }
}

struct ManageGroupSheet: View {
    let group: Group
    @Environment(AppModel.self) private var model
    @State private var name: String
    @State private var invites: [Invite]?
    @State private var invitesFailure: LoadFailure?
    @State private var removing: Member?
    @State private var confirmsDelete = false
    @State private var isBusy = false

    init(group: Group) {
        self.group = group
        _name = State(initialValue: group.name)
    }

    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var hasPending: Bool { group.pendingCount > 0 }

    var body: some View {
        NavigationStack {
            CardForm {
                Section {
                    AdaptiveFields {
                        TextField("Group name", text: $name)
                        ActionButton("Save", minHeight: 44) {
                            run { await model.perform(.renameGroup(groupId: group.id, name: trimmed)) }
                        }
                        .buttonStyle(.borderless)
                        .disabled(
                            trimmed == group.name || !(1...maxNameLength).contains(trimmed.count))
                    }
                } header: {
                    Text("Group name").textCase(nil)
                }
                members
                inviteLinks
                Section {
                    NavigationLink("Import from Splitwise") { ImportSplitwiseView(group: group) }
                } footer: {
                    Text(
                        "Bring in the expenses and payments from a Splitwise group export. Rows already in this group are skipped."
                    )
                }
                deletion
            }
            .disabled(isBusy)
            .ledgerBackground()
            .navigationTitle("Manage \(group.name)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { DoneButton() }
            .task { await loadInvites() }
        }
        .failureAlert()
        .banner()
    }

    private var members: some View {
        Section {
            ForEach(group.members) { member in
                AdaptiveRow {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(member.isMe ? "\(member.fullName) (You)" : member.fullName)
                        NetBalance(
                            netMinor: member.netMinor, currency: group.baseCurrency, isMe: member.isMe,
                            alignment: .leading)
                    }
                } trailing: {
                    ActionButton(
                        member.isMe ? "Leave" : "Remove", role: .destructive, minHeight: 44
                    ) { removing = member }
                    .buttonStyle(.borderless)
                    .disabled(hasPending || member.netMinor != 0)
                }
            }
        } header: {
            Text("Members (\(group.members.count))").textCase(nil)
        } footer: {
            Text(
                hasPending
                    ? "Sync pending changes before removing anyone."
                    : "Only members who are settled up can leave or be removed.")
        }
        .confirmationDialog(
            removing.map(removalQuestion) ?? "",
            isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
            titleVisibility: .visible, presenting: removing
        ) { member in
            Button(member.isMe ? "Leave group" : "Remove member", role: .destructive) {
                run {
                    let _: MemberRemoved? = await model.update(
                        .removeMember(groupId: group.id, userId: member.userId))
                }
            }
        }
    }

    private func removalQuestion(_ member: Member) -> String {
        if !member.isMe { return "Remove \(member.fullName) from “\(group.name)”?" }
        return group.members.count == 1
            ? "Leave “\(group.name)”? Since you are the last member, this group will also be deleted."
            : "Leave “\(group.name)”? You can only rejoin with a new invite."
    }

    private func loadInvites() async {
        invitesFailure = nil
        switch await model.fetch(.listInvites(groupId: group.id)) as Result<[Invite], _> {
        case .success(let loaded): invites = loaded
        case .failure(let failure): invitesFailure = failure
        }
    }

    private var inviteLinks: some View {
        Section {
            if let invites {
                ForEach(invites) { invite in
                    AdaptiveRow {
                        VStack(alignment: .leading, spacing: 2) {
                            InviteLinkRow(code: invite.code)
                            let uses = countOf(invite.useCount, "use")
                            Text("\(uses) · Expires \(LedgerDate(invite.expiresAt).short)")
                                .font(.footnote).foregroundStyle(Theme.textSecondary)
                        }
                    } trailing: {
                        ActionButton("Revoke", role: .destructive, minHeight: 44) {
                            run {
                                let revoked = await model.send(
                                    .revokeInvite(groupId: group.id, code: invite.code))
                                if revoked { self.invites?.removeAll { $0.code == invite.code } }
                            }
                        }
                        .buttonStyle(.borderless)
                    }
                }
                if invites.isEmpty {
                    Text("No active invite links.").foregroundStyle(Theme.textSecondary)
                }
            } else if let invitesFailure {
                LoadFailedRows(what: "Invite links", failure: invitesFailure, retry: loadInvites)
            } else {
                ProgressView()
            }
        } header: {
            Text("Active invite links").textCase(nil)
        }
    }

    private var deletion: some View {
        let blocked = hasPending || group.members.contains { $0.netMinor != 0 }
        return Section {
            ActionButton("Delete group", role: .destructive) { confirmsDelete = true }
                .disabled(blocked)
                .confirmationDialog(
                    "Delete “\(group.name)” permanently for all members?",
                    isPresented: $confirmsDelete, titleVisibility: .visible
                ) {
                    Button("Delete group", role: .destructive) {
                        run { await model.perform(.deleteGroup(groupId: group.id)) }
                    }
                }
        } footer: {
            Text(
                blocked
                    ? "Settle all group balances and sync pending changes before deleting this group."
                    : "Permanently delete this group, its expenses, and its invite links.")
        }
    }

    private func run(_ work: @escaping () async -> Void) {
        isBusy = true
        Task {
            await work()
            isBusy = false
        }
    }
}

private struct ImportSplitwiseView: View {
    let group: Group
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var picksFile = false
    @State private var csv = ""
    @State private var preview: SplitwisePreview?
    @State private var memberIds: [String?] = []
    @State private var isBusy = false

    var body: some View {
        CardForm {
            Section {
                ActionButton(preview == nil ? "Choose CSV file" : "Choose a different file") {
                    picksFile = true
                }
            } footer: {
                Text(
                    "In Splitwise, export the group as a spreadsheet, then choose the CSV file here.")
            }
            if let preview { mapping(preview) }
        }
        .disabled(isBusy)
        .ledgerBackground()
        .navigationTitle("Import from Splitwise")
        .navigationBarTitleDisplayMode(.inline)
        .fileImporter(isPresented: $picksFile, allowedContentTypes: [.commaSeparatedText, .text]) {
            guard let content = model.readText($0) else { return }
            run {
                let read: SplitwisePreview? = await model.load(
                    .previewSplitwise(groupId: group.id, csv: content))
                guard let read else { return }
                csv = content
                preview = read
                memberIds = SplitwiseMembers.suggest(read.members, group.members)
            }
        }
    }

    @ViewBuilder
    private func mapping(_ preview: SplitwisePreview) -> some View {
        let chosen = memberIds.compactMap(\.self)
        let isComplete = chosen.count == preview.members.count && Set(chosen).count == chosen.count
        Section {
            ForEach(Array(preview.members.enumerated()), id: \.offset) { index, name in
                Picker(selection: $memberIds[index]) {
                    Text("Choose…").tag(String?.none)
                    ForEach(group.members) { Text($0.fullName).tag(String?.some($0.userId)) }
                } label: {
                    Text(name)
                    Text(preview.balance(index, group.baseCurrency))
                }
            }
        } header: {
            Text("Choose who each person in Splitwise is in this group.").textCase(nil)
        } footer: {
            if group.members.count < preview.members.count {
                Text(
                    "The export has \(preview.members.count) people but this group has \(group.members.count). Invite everyone first, then import."
                )
                .foregroundStyle(Theme.pending)
            }
        }
        Section {
            ForEach(preview.summary, id: \.self) { Text($0) }
            ActionButton(isBusy ? "Importing…" : "Import") {
                run {
                    let result: SplitwiseImported? = await model.update(
                        .importSplitwise(groupId: group.id, csv: csv, memberIds: chosen))
                    guard let summary = result?.summary else { return }
                    let imported =
                        "Imported \(countOf(summary.expenses, "expense")) and \(countOf(summary.settlements, "payment")) from Splitwise"
                    model.announce(
                        summary.alreadyRecorded > 0
                            ? "\(imported) · \(summary.alreadyRecorded) already here" : imported)
                    self.preview = nil
                    Task { await model.sync() }
                }
            }
            .disabled(!isComplete || preview.expenses + preview.settlements == 0)
        }
    }

    private func run(_ work: @escaping () async -> Void) {
        isBusy = true
        Task {
            await work()
            isBusy = false
        }
    }
}

extension SplitwisePreview {
    func balance(_ index: Int, _ currency: String) -> String {
        let net = netMinor.indices.contains(index) ? netMinor[index] : 0
        if net == 0 { return "Settled up in Splitwise" }
        return "\(net > 0 ? "Is owed" : "Owes") \(Money.format(net, currency))"
    }

    var summary: [String] {
        var lines = [
            expenses + settlements == 0
                ? "Everything in this export is already in the group."
                : "Adds \(countOf(expenses, "expense")) and \(countOf(settlements, "payment"))."
        ]
        if alreadyRecorded > 0 {
            lines.append("\(countOf(alreadyRecorded, "row")) already here will be skipped.")
        }
        if noEffect > 0 {
            lines.append("\(countOf(noEffect, "row")) with no effect on balances will be skipped.")
        }
        return lines
    }
}
