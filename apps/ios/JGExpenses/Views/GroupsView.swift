import SwiftUI

struct GroupsView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let groups = model.workspace?.groups ?? []
        NavigationStack {
            List {
                ForEach(groups) { group in
                    NavigationLink(value: group.id) {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(group.name).fontWeight(.semibold)
                                UnsyncedNote(count: group.pendingCount)
                            }
                            Spacer()
                            NetBalance(netMinor: group.yourNetMinor, currency: group.baseCurrency)
                        }
                        .frame(minHeight: 44)
                    }
                }
                .listRowBackground(Theme.card)
            }
            .overlay {
                if groups.isEmpty {
                    ContentUnavailableView(
                        "No groups yet", systemImage: "person.2",
                        description: Text("Create or join a group on the web app and it will appear here."))
                }
            }
            .ledgerBackground()
            .refreshable { await model.sync() }
            .navigationTitle("Groups")
            .navigationDestination(for: String.self) { GroupView(groupId: $0) }
            .toolbar { ToolbarItem(placement: .topBarTrailing) { SyncStatusPill() } }
        }
    }
}

struct GroupView: View {
    let groupId: String
    @Environment(AppModel.self) private var model
    @State private var selected: LedgerEntry?
    @State private var isAdding = false

    var body: some View {
        if let group = model.group(groupId) {
            List {
                balances(group)
                if !group.failedItems.isEmpty { failures(group) }
                LedgerSections(entries: group.entries, selected: $selected)
            }
            .ledgerBackground()
            .refreshable { await model.sync() }
            .navigationTitle(group.name)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { SyncStatusPill() }
                ToolbarItem(placement: .primaryAction) {
                    Button("Add expense", systemImage: "plus") { isAdding = true }
                }
            }
            .sheet(item: $selected) { EntryDetailSheet(entry: $0) }
            .sheet(isPresented: $isAdding) { AddExpenseSheet(group: group) }
        } else {
            ContentUnavailableView("This group is no longer available", systemImage: "person.2.slash")
        }
    }

    private func balances(_ group: Group) -> some View {
        Section {
            VStack(alignment: .leading, spacing: DesignTokens.spacingXs) {
                let net = group.yourNetMinor
                let impact: Impact = net > 0 ? .credit : net < 0 ? .debt : .settled
                SwiftUI.Group {
                    switch impact {
                    case .credit: Text("You are owed")
                    case .debt: Text("You owe")
                    case .settled: Text("All settled up")
                    }
                    Text(Money.format(net, group.baseCurrency))
                        .font(.largeTitle.bold()).monospacedDigit()
                }
                .foregroundStyle(Theme.money(impact))
                UnsyncedNote(count: group.pendingCount)
            }
            ForEach(group.members.filter { !$0.isMe }) { member in
                HStack {
                    Text(member.name)
                    Spacer()
                    NetBalance(netMinor: member.netMinor, currency: group.baseCurrency, isMe: false)
                }
            }
        } header: {
            Text("Group balances").textCase(nil)
        }
        .listRowBackground(Theme.card)
    }

    private func failures(_ group: Group) -> some View {
        Section {
            ForEach(group.failedItems) { item in
                VStack(alignment: .leading, spacing: DesignTokens.spacingXs) {
                    Text(item.summary).fontWeight(.semibold)
                    Text(item.reason).font(.footnote).foregroundStyle(Theme.error)
                    Button("Dismiss") {
                        Task {
                            await model.perform(
                                .dismissFailedSync(groupId: item.groupId, eventId: item.eventId))
                        }
                    }
                }
            }
        } header: {
            Text("Could not sync").textCase(nil)
        }
        .listRowBackground(Theme.card)
    }
}

struct AllExpensesView: View {
    @Environment(AppModel.self) private var model
    @State private var selected: LedgerEntry?

    var body: some View {
        NavigationStack {
            List {
                if let workspace = model.workspace {
                    Section {
                        ForEach(workspace.totals) { totals in
                            total("You are owed", totals.owedMinor, totals.currency, .credit)
                            total("You owe", totals.oweMinor, totals.currency, .debt)
                        }
                        if workspace.totals.isEmpty { Text("All settled up across all groups.") }
                        UnsyncedNote(count: workspace.totalPendingCount)
                    } header: {
                        Text("Overall balances").textCase(nil)
                    }
                    .listRowBackground(Theme.card)
                    LedgerSections(entries: workspace.entries, showsGroup: true, selected: $selected)
                }
            }
            .ledgerBackground()
            .refreshable { await model.sync() }
            .navigationTitle("All expenses")
            .toolbar { ToolbarItem(placement: .topBarTrailing) { SyncStatusPill() } }
            .sheet(item: $selected) { EntryDetailSheet(entry: $0) }
        }
    }

    private func total(
        _ label: String, _ minor: Int64, _ currency: String, _ impact: Impact
    ) -> some View {
        HStack {
            Text(label)
            Spacer()
            Text(Money.format(minor, currency)).fontWeight(.semibold).monospacedDigit()
        }
        .foregroundStyle(Theme.money(minor == 0 ? .settled : impact))
        .accessibilityElement(children: .combine)
    }
}
