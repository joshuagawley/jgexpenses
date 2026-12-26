import SwiftUI

/// "You are owed £12.00", in the colour of its direction.
struct NetBalance: View {
    let netMinor: Int64
    let currency: String
    var isMe = true
    var alignment = HorizontalAlignment.trailing

    var body: some View {
        let impact: Impact = netMinor > 0 ? .credit : netMinor < 0 ? .debt : .settled
        VStack(alignment: alignment, spacing: 2) {
            Text(label(impact)).font(.footnote.weight(.medium))
            if impact != .settled {
                Text(Money.format(netMinor, currency)).fontWeight(.semibold).monospacedDigit()
            }
        }
        .foregroundStyle(Theme.money(impact))
    }

    private func label(_ impact: Impact) -> String {
        switch impact {
        case .credit: isMe ? "You are owed" : "Is owed"
        case .debt: isMe ? "You owe" : "Owes"
        case .settled: "Settled up"
        }
    }
}

struct UnsyncedNote: View {
    let count: Int

    var body: some View {
        if count > 0 {
            Text("Includes \(count) unsynced \(count == 1 ? "expense" : "expenses")")
                .font(.footnote)
                .foregroundStyle(Theme.pending)
        }
    }
}

struct SyncStatusPill: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Button(label) { Task { await model.sync() } }
            .font(.footnote.weight(.medium))
            .foregroundStyle(pending > 0 ? Theme.pending : Theme.textSecondary)
            .disabled(model.isSyncing)
            .accessibilityHint("Syncs now")
    }

    private var pending: Int { model.workspace?.totalPendingCount ?? 0 }

    private var label: String {
        if model.isSyncing { return "Syncing…" }
        let unsynced = "\(pending) unsynced"
        if model.isOffline { return pending > 0 ? "Offline · \(unsynced)" : "Offline" }
        return pending > 0 ? unsynced : "Synced"
    }
}

/// The filters over a ledger, then month sections of the rows they leave; tapping one opens its
/// details.
struct LedgerSections: View {
    let entries: [LedgerEntry]
    var showsGroup = false
    @Binding var filter: LedgerFilter
    @Binding var isChoosingFilters: Bool
    @Binding var selected: LedgerEntry?

    var body: some View {
        let shown = filter.matches(in: entries)
        if !entries.isEmpty {
            LedgerFilterBar(
                filter: $filter, shownCount: shown.count, totalCount: entries.count,
                isChoosing: $isChoosingFilters)
        }
        ForEach(MonthSection.sections(of: shown)) { section in
            Section {
                ForEach(section.entries) { entry in
                    Button { selected = entry } label: {
                        ExpenseRow(entry: entry, showsGroup: showsGroup)
                    }
                    .buttonStyle(.plain)
                }
            } header: {
                Text(section.title).textCase(nil)
            }
            .listRowBackground(Theme.card)
        }
        if shown.isEmpty {
            Section {
                Text(
                    entries.isEmpty
                        ? "No expenses yet. Add one offline to get started."
                        : "Nothing in this ledger matches your search and filters."
                )
                .foregroundStyle(Theme.textSecondary)
            }
            .listRowBackground(Theme.card)
        }
    }
}

private struct ExpenseRow: View {
    let entry: LedgerEntry
    let showsGroup: Bool

    var body: some View {
        let date = LedgerDate(entry.isoDate)
        let detail = entry.detail(showingGroup: showsGroup)
        HStack(spacing: DesignTokens.spacingSmMd) {
            VStack(alignment: .leading) {
                Text(date.day).monospacedDigit()
                Text(date.month).font(.footnote)
            }
            .foregroundStyle(Theme.textSecondary)
            .frame(minWidth: 32, alignment: .leading)
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.title).fontWeight(.semibold).lineLimit(1)
                if !detail.isEmpty {
                    Text(detail)
                        .font(.footnote).monospacedDigit()
                        .foregroundStyle(Theme.textSecondary)
                }
                if entry.unsynced {
                    Text("• Unsynced").font(.footnote).foregroundStyle(Theme.pending)
                }
            }
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: 2) {
                Text(entry.shareLabel).font(.footnote.weight(.medium))
                Text(entry.shareAmount).fontWeight(.semibold).monospacedDigit()
            }
            .foregroundStyle(Theme.money(entry.kind == .settlement ? .settled : entry.impactType))
            .fixedSize()
        }
        .frame(minHeight: 52)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}

extension LedgerEntry {
    var shareLabel: String {
        if kind == .settlement { return "Settled" }
        return impactType == .credit ? "You lent" : "You borrowed"
    }

    var shareAmount: String {
        kind == .settlement
            ? Money.format(amountMinor, currency) : Money.format(impactMinor, baseCurrency)
    }
}

struct EntryDetailSheet: View {
    /// The entry as it was when tapped, shown if it is deleted elsewhere meanwhile.
    let tapped: LedgerEntry
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var confirmsDelete = false
    @State private var isEditing = false

    init(entry: LedgerEntry) { tapped = entry }

    private var entry: LedgerEntry { model.entry(tapped.id) ?? tapped }

    var body: some View {
        let date = LedgerDate(entry.isoDate)
        NavigationStack {
            CardList {
                if entry.concurrentEditFlagged {
                    Text("Concurrent offline edits were merged on this expense. Review shares.")
                        .foregroundStyle(Theme.pending)
                }
                Section {
                    LabeledContent("Date", value: "\(date.day) \(date.monthYear)")
                    LabeledContent("Group", value: entry.groupName)
                    LabeledContent("Paid by", value: entry.payerName)
                    LabeledContent("Total", value: Money.format(entry.amountMinor, entry.currency))
                    if entry.currency != entry.baseCurrency {
                        LabeledContent(
                            entry.fxIsEstimate ? "Converted (est. rate)" : "Converted",
                            value: Money.format(entry.baseAmountMinor, entry.baseCurrency))
                    }
                    if let rate = entry.rateLabel { LabeledContent("Exchange rate", value: rate) }
                    if entry.scheduledSettlementId != nil {
                        LabeledContent("Schedule", value: "Scheduled settlement")
                    }
                    if let note = entry.note { LabeledContent("Note", value: note) }
                }
                if !entry.shares.isEmpty {
                    Section {
                        ForEach(entry.shares) { share in
                            LabeledContent(
                                share.name, value: Money.format(share.amountMinor, entry.baseCurrency))
                        }
                        LabeledContent(entry.shareLabel, value: entry.shareAmount)
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.money(entry.impactType))
                    } header: {
                        Text("Shares").textCase(nil)
                    }
                }
                if entry.kind == .expense, let group = model.group(entry.groupId) {
                    ReceiptSection(entry: entry, group: group)
                }
                Section {
                    ActionButton("Delete", role: .destructive) { confirmsDelete = true }
                        .confirmationDialog(
                            "Delete “\(entry.title)” for everyone in \(entry.groupName)?",
                            isPresented: $confirmsDelete, titleVisibility: .visible
                        ) {
                            Button("Delete", role: .destructive) {
                                Task { if await model.change(.deleteEntry(entry)) { dismiss() } }
                            }
                        }
                }
            }
            .monospacedDigit()
            .ledgerBackground()
            .navigationTitle(entry.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Edit") { isEditing = true } }
                DoneButton()
            }
            .sheet(isPresented: $isEditing) {
                if entry.kind == .settlement {
                    EditPaymentSheet(entry: entry)
                } else if let group = model.group(entry.groupId) {
                    ExpenseSheet(group: group, entry: entry)
                }
            }
        }
        .presentationDetents([.medium, .large])
        .failureAlert()
    }
}
