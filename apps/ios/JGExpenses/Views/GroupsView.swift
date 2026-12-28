import SwiftUI

struct GroupsView: View {
    /// An invite link that opened the app, to join with.
    @Binding var invite: PendingInvite?
    @Environment(AppModel.self) private var model
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @AppStorage("lastUsedGroupId") private var lastUsedGroupId = ""
    @State private var openId: String?
    @State private var isCreating = false
    @State private var isJoining = false
    @State private var addingExpense: Group?

    private func restoreLastGroupIfNeeded(_ groups: [Group]) {
        guard horizontalSizeClass == .regular, openId == nil, !groups.isEmpty else { return }
        if groups.contains(where: { $0.id == lastUsedGroupId }) {
            openId = lastUsedGroupId
        } else {
            openId = groups.first?.id
        }
    }

    private func overallTotalRow(
        _ label: LocalizedStringResource, _ minor: Int64, _ currency: String, _ impact: Impact
    ) -> some View {
        AdaptiveRow {
            Text(label)
        } trailing: {
            Text(Money.format(minor, currency))
                .fontWeight(.semibold).monospacedDigit().amountLine()
        }
        .foregroundStyle(Theme.money(minor == 0 ? .settled : impact))
        .accessibilityElement(children: .combine)
    }

    var body: some View {
        let groups = model.workspace?.groups ?? []
        let totals = model.workspace?.totals ?? []
        NavigationSplitView {
            List(selection: $openId) {
                Troubles(groups: groups)
                if !groups.isEmpty {
                    CardSections {
                        if groups.count > 1 {
                            Section {
                                if totals.isEmpty {
                                    Text("All settled up across all groups.")
                                        .foregroundStyle(Theme.textSecondary)
                                } else {
                                    ForEach(totals) { currencyTotal in
                                        overallTotalRow(
                                            "You are owed", currencyTotal.owedMinor,
                                            currencyTotal.currency, .credit)
                                        overallTotalRow(
                                            "You owe", currencyTotal.oweMinor,
                                            currencyTotal.currency, .debt)
                                    }
                                }
                            } header: {
                                SyncedHeader(title: "Overall balances")
                            }
                        }
                        Section {
                            ForEach(groups) { group in
                                NavigationLink(value: group.id) {
                                    AdaptiveRow {
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(group.name).fontWeight(.semibold)
                                            Text("\(group.members.count) people")
                                                .font(.footnote)
                                                .foregroundStyle(Theme.textSecondary)
                                            UnsyncedNote(count: group.pendingCount)
                                            if !group.failedItems.isEmpty {
                                                Text("\(group.failedItems.count) could not sync")
                                                    .font(.footnote)
                                                    .foregroundStyle(Theme.error)
                                            }
                                        }
                                    } trailing: {
                                        NetBalance(netMinor: group.yourNetMinor, currency: group.baseCurrency)
                                    }
                                    .frame(minHeight: 44)
                                }
                                .cardFill(group.id == openId ? .selected : .card)
                            }
                        } header: {
                            SyncedHeader(title: "Your groups")
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .overlay {
                if groups.isEmpty {
                    ContentUnavailableView {
                        Label("No groups yet", systemImage: "person.2")
                    } description: {
                        Text("Create one to start tracking expenses, or join with an invite.")
                    } actions: {
                        Button("New group") { isCreating = true }
                            .buttonStyle(.borderedProminent)
                            .tint(Theme.action)
                            .foregroundStyle(Theme.textInverse)
                        Button("Join with invite") { isJoining = true }
                    }
                }
            }
            .ledgerBackground()
            .refreshable { await model.sync() }
            .navigationTitle("Groups")
            .toolbar(removing: .sidebarToggle)
            .toolbar {
                if !groups.isEmpty {
                    ToolbarItem(placement: .primaryAction) {
                        Menu("Add group", systemImage: "plus") {
                            Button("New group", systemImage: "plus") { isCreating = true }
                            Button("Join with invite", systemImage: "link") { isJoining = true }
                        }
                    }
                }
                if !groups.isEmpty && (horizontalSizeClass != .regular || openId == nil) {
                    ToolbarItem(placement: .bottomBar) {
                        GroupMenu(groups: groups) {
                            addingExpense = $0
                        } label: {
                            Label("Add expense", systemImage: "plus.circle.fill")
                                .fontWeight(.semibold)
                        }
                        .tint(Theme.action)
                    }
                }
            }
            .sheet(isPresented: $isCreating) { CreateGroupSheet { openId = $0 } }
            .sheet(isPresented: $isJoining) { JoinGroupSheet { openId = $0 } }
            .sheet(item: $addingExpense) { ExpenseSheet(group: $0) }
            .sheet(item: $invite) { invite in JoinGroupSheet(code: invite.code) { openId = $0 } }
            .onAppear { restoreLastGroupIfNeeded(groups) }
            .onChange(of: horizontalSizeClass) { _, _ in restoreLastGroupIfNeeded(groups) }
            .onChange(of: openId) { _, newValue in
                if let id = newValue, groups.contains(where: { $0.id == id }) {
                    lastUsedGroupId = id
                }
            }
            // Leaving or deleting the open group returns to the list.
            .onChange(of: groups.map(\.id)) { _, ids in
                if let open = openId, !ids.contains(open) {
                    openId = nil
                    if lastUsedGroupId == open { lastUsedGroupId = "" }
                }
                restoreLastGroupIfNeeded(groups)
            }
        } detail: {
            NavigationStack {
                if let openId {
                    // A new identity, so one group's filters never carry over to the next.
                    GroupView(groupId: openId).id(openId)
                } else {
                    ContentUnavailableView("Choose a group", systemImage: "person.2")
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(Theme.canvas)
                }
            }
        }
        .navigationSplitViewStyle(.balanced)
    }
}

private enum GroupSheet: Identifiable {
    case add, balances, settleUp, schedules, invite, manage
    var id: Self { self }
}

struct GroupView: View {
    /// Bars draw their own container around a symbol from iOS 26.
    private static let optionsSymbol =
        if #available(iOS 26, *) { "ellipsis" } else { "ellipsis.circle" }

    let groupId: String
    @Environment(AppModel.self) private var model
    @State private var selected: LedgerEntry?
    @State private var sheet: GroupSheet?
    @State private var filter = LedgerFilter()
    @State private var isChoosingFilters = false

    var body: some View {
        if let group = model.group(groupId) {
            CardList {
                // While searching, the results come first.
                if !filter.hasText {
                    balances(group)
                }
                Troubles(groups: [group])
                LedgerSections(
                    entries: group.entries, filter: $filter, isChoosingFilters: $isChoosingFilters,
                    selected: $selected)
            }
            .ledgerFilters(
                $filter, isChoosing: $isChoosingFilters, groups: [group], entries: group.entries)
            .ledgerBackground()
            .refreshable { await model.sync() }
            .navigationTitle(group.name)
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("Add expense", systemImage: "plus") { sheet = .add }
                }
                ToolbarItem(placement: .primaryAction) {
                    Menu("Group options", systemImage: Self.optionsSymbol) {
                        Button("Invite", systemImage: "person.badge.plus") { sheet = .invite }
                        Button("Manage group", systemImage: "gearshape") { sheet = .manage }
                    }
                }
            }
            .sheet(item: $selected) { EntryDetailSheet(entry: $0) }
            .sheet(item: $sheet) {
                switch $0 {
                case .add: ExpenseSheet(group: group)
                case .balances: GroupBalancesSheet(group: group)
                case .settleUp: SettleUpSheet(group: group)
                case .schedules: SchedulesSheet(group: group)
                case .invite: InviteSheet(group: group)
                case .manage: ManageGroupSheet(group: group)
                }
            }
        } else {
            ContentUnavailableView("This group is no longer available", systemImage: "person.2.slash")
        }
    }

    private func balances(_ group: Group) -> some View {
        let net = group.yourNetMinor
        let impact: Impact = net > 0 ? .credit : net < 0 ? .debt : .settled
        return Section {
            VStack(alignment: .leading, spacing: DesignTokens.spacingSm) {
                VStack(alignment: .leading, spacing: DesignTokens.spacingXs) {
                    if impact == .settled {
                        Text("All settled up")
                            .font(.title2.bold())
                            .foregroundStyle(Theme.textPrimary)
                    } else {
                        Text(impact == .credit ? "You are owed" : "You owe")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(Theme.money(impact))
                        Text(Money.format(net, group.baseCurrency))
                            .font(.largeTitle.bold())
                            .monospacedDigit()
                            .amountLine()
                            .foregroundStyle(Theme.money(impact))
                    }
                }
                .accessibilityElement(children: .combine)
                UnsyncedNote(count: group.pendingCount)
                if !group.debts().isEmpty {
                    Button {
                        sheet = .settleUp
                    } label: {
                        Text("Settle up")
                            .fontWeight(.semibold)
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.large)
                    .tint(Theme.link)
                    .padding(.top, DesignTokens.spacingXs)
                }
            }
            .padding(.vertical, DesignTokens.spacingXs)
            DisclosureRow(value: "View all") {
                sheet = .balances
            } label: {
                Text("Group balances (\(group.members.count))")
            }
            let activeSchedules = group.activeScheduledCount + group.activeRecurringCount
            DisclosureRow(value: activeSchedules > 0 ? "\(activeSchedules) active" : "Set up") {
                sheet = .schedules
            } label: {
                Text("Repeating & scheduled")
            }
        } header: {
            SyncedHeader(title: "Your balance")
        }
        .cardFill(.edge(Theme.edgeRule(impact)))
    }
}

private struct GroupBalancesSheet: View {
    let group: Group

    var body: some View {
        let ordered = group.members.filter(\.isMe) + group.members.filter { !$0.isMe }
        NavigationStack {
            CardList {
                Section {
                    ForEach(ordered) { member in
                        HStack(alignment: .top, spacing: DesignTokens.spacingSmMd) {
                            Avatar(name: member.fullName)
                            VStack(alignment: .leading, spacing: DesignTokens.spacingXs) {
                                AdaptiveRow {
                                    Text(member.markedName)
                                        .fontWeight(.semibold)
                                } trailing: {
                                    NetBalance(
                                        netMinor: member.netMinor, currency: group.baseCurrency,
                                        isMe: member.isMe)
                                }
                                ForEach(member.breakdown) { line in
                                    Text(line.detail(group.baseCurrency, isMe: member.isMe))
                                        .font(.footnote)
                                        .monospacedDigit()
                                        .foregroundStyle(
                                            member.isMe ? Theme.money(line.direction) : Theme.textSecondary)
                                }
                            }
                        }
                        .padding(.vertical, 2)
                        .accessibilityElement(children: .combine)
                    }
                } footer: {
                    VStack(alignment: .leading, spacing: DesignTokens.spacingXs) {
                        Text("Balances are simplified to minimise payments between members.")
                        if group.pendingCount > 0 { UnsyncedNote(count: group.pendingCount) }
                    }
                }
            }
            .ledgerBackground()
            .navigationTitle("Group balances")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { DoneButton() }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
}

extension BreakdownLine {
    func detail(_ currency: String, isMe: Bool) -> String {
        let amount = Money.format(amountMinor, currency)
        if isMe {
            return direction == .credit
                ? String(localized: "You are owed \(amount) by \(otherName)")
                : String(localized: "You owe \(amount) to \(otherName)")
        }
        return direction == .credit
            ? String(localized: "Is owed \(amount) by \(otherName)")
            : String(localized: "Owes \(amount) to \(otherName)")
    }
}

/// Changes the server turned down, and saved copies that could not be read.
struct Troubles: View {
    let groups: [Group]
    @Environment(AppModel.self) private var model
    @State private var dismissing: FailedItem?

    var body: some View {
        let unreadable = groups.filter {
            model.workspace?.unreadableGroupIds.contains($0.groupId) == true
        }
        let failed = groups.flatMap(\.failedItems)
        if !unreadable.isEmpty {
            Section {
                Text(
                    "The copy of \(unreadable.map(\.name).joined(separator: ", ")) saved on this device could not be read, so it is being reloaded from the server. Changes you had not synced may be missing."
                )
                .foregroundStyle(Theme.pending)
            }
        }
        if !failed.isEmpty { failures(failed) }
    }

    private func failures(_ items: [FailedItem]) -> some View {
        Section {
            ForEach(items) { item in
                VStack(alignment: .leading, spacing: DesignTokens.spacingXs) {
                    Text(groups.count > 1 ? "\(item.groupName): \(item.summary)" : item.summary)
                        .fontWeight(.semibold)
                    Text(item.reason).font(.footnote).foregroundStyle(Theme.error)
                    ActionButton("Dismiss", minHeight: 44) { dismissing = item }
                        .buttonStyle(.borderless)
                }
            }
        } header: {
            Text("Could not sync").textCase(nil)
        }
        .confirmationDialog(
            "Dismiss “\(dismissing?.summary ?? "")”?",
            isPresented: $dismissing.isPresent,
            titleVisibility: .visible, presenting: dismissing
        ) { item in
            Button("Dismiss", role: .destructive) {
                Task {
                    await model.perform(
                        .dismissFailedSync(groupId: item.groupId, eventId: item.eventId))
                }
            }
        } message: { _ in
            Text("This change was not saved to the group and will be removed from this device.")
        }
    }
}

struct AllExpensesView: View {
    private struct Debt: Identifiable {
        let group: Group
        let line: BreakdownLine
        var id: String { group.id + line.id }
    }

    @Environment(AppModel.self) private var model
    @State private var settling: Debt?
    @State private var adding: Group?
    @State private var selected: LedgerEntry?
    @State private var filter = LedgerFilter()
    @State private var isChoosingFilters = false

    var body: some View {
        let entries = model.workspace?.entries ?? []
        NavigationStack {
            CardList {
                if let workspace = model.workspace {
                    // While searching, the results come first.
                    if !filter.hasText {
                        balances(workspace)
                    }
                    Troubles(groups: workspace.groups)
                    LedgerSections(
                        entries: entries, showsGroup: true, filter: $filter,
                        isChoosingFilters: $isChoosingFilters, selected: $selected)
                }
            }
            .ledgerFilters(
                $filter, isChoosing: $isChoosingFilters, groups: model.workspace?.groups ?? [],
                entries: entries)
            .ledgerBackground()
            .refreshable { await model.sync() }
            .navigationTitle("All expenses")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    GroupMenu(groups: model.workspace?.groups ?? []) {
                        adding = $0
                    } label: {
                        Label("Add expense", systemImage: "plus")
                    }
                }
            }
            .sheet(item: $adding) { ExpenseSheet(group: $0) }
            .sheet(item: $selected) { EntryDetailSheet(entry: $0) }
            .sheet(item: $settling) { SettleUpSheet(group: $0.group, with: $0.line.otherUserId) }
        }
    }

    private func balances(_ workspace: Workspace) -> some View {
        Section {
            ForEach(workspace.totals) { totals in
                total("You are owed", totals.owedMinor, totals.currency, .credit)
                total("You owe", totals.oweMinor, totals.currency, .debt)
            }
            ForEach(debts(workspace)) { debt in debtRow(debt) }
            if workspace.totals.isEmpty { Text("All settled up across all groups.") }
            UnsyncedNote(count: workspace.totalPendingCount)
        } header: {
            SyncedHeader(title: "Overall balances")
        }
    }

    private func debts(_ workspace: Workspace) -> [Debt] {
        workspace.groups.flatMap { group in group.debts().map { Debt(group: group, line: $0) } }
    }

    private func debtRow(_ debt: Debt) -> some View {
        AdaptiveRow {
            VStack(alignment: .leading, spacing: 2) {
                Text(debt.line.otherName)
                let amount = Money.format(debt.line.amountMinor, debt.group.baseCurrency)
                Text(
                    debt.line.direction == .debt
                        ? "You owe \(amount) · \(debt.group.name)"
                        : "Owes you \(amount) · \(debt.group.name)"
                )
                .font(.footnote).monospacedDigit()
                .foregroundStyle(Theme.money(debt.line.direction))
            }
        } trailing: {
            Button("Settle") { settling = debt }
                .buttonStyle(.bordered)
                .controlSize(.large)
                .accessibilityLabel("Settle with \(debt.line.otherName) in \(debt.group.name)")
        }
    }

    private func total(
        _ label: LocalizedStringResource, _ minor: Int64, _ currency: String, _ impact: Impact
    ) -> some View {
        AdaptiveRow {
            Text(label)
        } trailing: {
            Text(Money.format(minor, currency))
                .fontWeight(.semibold).monospacedDigit().amountLine()
        }
        .foregroundStyle(Theme.money(minor == 0 ? .settled : impact))
        .accessibilityElement(children: .combine)
    }
}
