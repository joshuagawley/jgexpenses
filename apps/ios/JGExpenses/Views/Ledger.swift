import SwiftUI

/// "You are owed £12.00", in the colour of its direction. Only your own balances are coloured: what
/// another member owes is no debt of yours, and may even be owed to you.
struct NetBalance: View {
    let netMinor: Int64
    let currency: String
    var isMe = true
    var alignment = HorizontalAlignment.trailing
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let impact: Impact = netMinor > 0 ? .credit : netMinor < 0 ? .debt : .settled
        let alignment = typeSize.isAccessibilitySize ? .leading : alignment
        VStack(alignment: alignment, spacing: 2) {
            Text(label(impact)).multilineTextAlignment(alignment == .trailing ? .trailing : .leading).font(.footnote.weight(.medium))
            if impact != .settled {
                Text(Money.format(netMinor, currency))
                    .fontWeight(.semibold).monospacedDigit().amountLine()
            }
        }
        .foregroundStyle(isMe || impact == .settled ? Theme.money(impact) : Theme.textPrimary)
    }

    private func label(_ impact: Impact) -> LocalizedStringResource {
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
            Text("Includes \(count) unsynced expenses")
                .font(.footnote)
                .foregroundStyle(Theme.pending)
        }
    }
}

struct Avatar: View {
    let name: String
    @ScaledMetric(relativeTo: .body) private var diameter: CGFloat = 36

    nonisolated static func initials(of name: String) -> String {
        let parts = name.trimmingCharacters(in: .whitespacesAndNewlines)
            .split(whereSeparator: \.isWhitespace)
        guard let first = parts.first else { return "?" }
        if parts.count == 1 { return String(first.prefix(2)).uppercased() }
        let last = parts[parts.count - 1]
        return "\(first.prefix(1))\(last.prefix(1))".uppercased()
    }

    var body: some View {
        Text(Self.initials(of: name))
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Theme.textTertiary)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .frame(width: diameter, height: diameter)
            .background(Theme.subtle, in: Circle())
            .overlay { Circle().strokeBorder(Theme.border, lineWidth: 1) }
            .accessibilityHidden(true)
    }
}

struct SyncStatusPill: View {
    @Environment(AppModel.self) private var model
    @State private var showsTroubles = false

    var body: some View {
        let tone = self.tone
        Button {
            if failed > 0 {
                showsTroubles = true
            } else {
                Task { await model.sync() }
            }
        } label: {
            // Within the button, as a frame around it would not make it any easier to tap.
            HStack(spacing: 6) {
                Circle()
                    .fill(tone.foreground)
                    .frame(width: 7, height: 7)
                    .accessibilityHidden(true)
                Text(label)
                    .font(.footnote.weight(.semibold))
                    .monospacedDigit()
                    .lineLimit(1)
                    .foregroundStyle(tone.foreground)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(tone.background, in: Capsule())
            .overlay { Capsule().strokeBorder(tone.border, lineWidth: 1) }
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(model.isSyncing)
        .accessibilityHint(failed > 0 ? "Shows sync errors" : "Syncs now")
        .sheet(isPresented: $showsTroubles) {
            NavigationStack {
                CardList {
                    Troubles(groups: model.workspace?.groups ?? [])
                    Section {
                        Button("Retry sync") {
                            showsTroubles = false
                            Task { await model.sync() }
                        }
                        .disabled(model.isSyncing || model.isOffline)
                    }
                }
                .ledgerBackground()
                .navigationTitle("Could not sync")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { showsTroubles = false }
                    }
                }
            }
            .presentationDetents([.medium, .large])
        }
    }

    private var pending: Int { model.workspace?.totalPendingCount ?? 0 }
    private var failed: Int { model.workspace?.totalFailedCount ?? 0 }

    private var tone: (foreground: Color, background: Color, border: Color) {
        let showsFailed = failed > 0 && pending == 0 && !model.isSyncing && !model.isOffline
        if showsFailed { return (Theme.error, Theme.syncErrorBg, Theme.syncErrorBorder) }
        if model.isOffline || pending > 0 {
            return (Theme.pending, Theme.syncPendingBg, Theme.syncPendingBorder)
        }
        return (Theme.syncSynced, Theme.syncSyncedBg, Theme.syncSyncedBorder)
    }

    private var label: LocalizedStringResource {
        if model.isSyncing { return "Syncing…" }
        if model.isOffline { return pending > 0 ? "Offline · \(pending) unsynced" : "Offline" }
        if pending > 0 { return "\(pending) unsynced" }
        return failed > 0 ? "\(failed) could not sync" : "Synced"
    }
}

/// The sync status in a bar, held apart from the actions beside it.
struct SyncStatusItem: ToolbarContent {
    var body: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) { SyncStatusPill() }
        if #available(iOS 26, *) { ToolbarSpacer(.fixed, placement: .topBarTrailing) }
    }
}

/// A section title with the sync status opposite, for screens whose bar has no room for both a name
/// and a status.
struct SyncedHeader: View {
    let title: LocalizedStringResource

    var body: some View {
        AdaptiveRow {
            Text(title)
        } trailing: {
            SyncStatusPill()
        }
        .textCase(nil)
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
        }
        if shown.isEmpty {
            Section {
                Text(
                    entries.isEmpty
                        ? "No expenses yet. Add one to get started — it works offline too."
                        : "Nothing in this ledger matches your search and filters."
                )
                .foregroundStyle(Theme.textSecondary)
            }
        }
    }
}

private struct ExpenseRow: View {
    let entry: LedgerEntry
    let showsGroup: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let date = LedgerDate(entry.isoDate)
        SwiftUI.Group {
            // Beside each other, neither the name nor the amount would fit at these sizes.
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: DesignTokens.spacingXs) {
                    Text(date.dayMonth)
                        .font(.footnote).monospacedDigit()
                        .foregroundStyle(Theme.textSecondary)
                    description
                    share(alignment: .leading)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                HStack(spacing: DesignTokens.spacingSmMd) {
                    VStack(alignment: .leading) {
                        Text(date.day).monospacedDigit()
                        Text(date.month).font(.footnote)
                    }
                    .foregroundStyle(Theme.textSecondary)
                    .frame(minWidth: 32, alignment: .leading)
                    description.lineLimit(1)
                    Spacer(minLength: 0)
                    share(alignment: .trailing).fixedSize()
                }
            }
        }
        .frame(minHeight: 52)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }

    private var description: some View {
        let detail = entry.detail(showingGroup: showsGroup)
        return VStack(alignment: .leading, spacing: 2) {
            Text(entry.title).fontWeight(.semibold)
            SwiftUI.Group {
                if !detail.isEmpty {
                    Text(detail).monospacedDigit().foregroundStyle(Theme.textSecondary)
                }
                if entry.unsynced { Text("• Unsynced").foregroundStyle(Theme.pending) }
                if entry.concurrentEditFlagged { Text("• Check shares").foregroundStyle(Theme.pending) }
            }
            .font(.footnote)
            .lineLimit(nil)
        }
    }

    private func share(alignment: HorizontalAlignment) -> some View {
        let zeroImpact = entry.isZeroImpactExpense
        let impact: Impact = (entry.kind == .settlement || zeroImpact) ? .settled : entry.impactType
        return VStack(alignment: alignment, spacing: 2) {
            Text(entry.shareLabel).font(.footnote.weight(.medium))
            if !zeroImpact {
                Text(entry.shareAmount).fontWeight(.semibold).monospacedDigit().amountLine()
            }
        }
        .foregroundStyle(Theme.money(impact))
    }
}

extension View {
    /// Keeps an amount on one line, shrinking it before it would break.
    func amountLine() -> some View { lineLimit(1).minimumScaleFactor(0.5) }
}

/// A name and what belongs to it, at either end of a row, or stacked when the text is too large.
struct AdaptiveRow<Leading: View, Trailing: View>: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    @ViewBuilder let leading: Leading
    @ViewBuilder let trailing: Trailing

    var body: some View {
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: DesignTokens.spacingXs) {
                leading
                trailing
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            HStack {
                leading
                Spacer()
                trailing
            }
        }
    }
}

/// A row of controls, one of which takes the space left over, or stacked when the text is too large.
/// Unlike `AdaptiveRow` it keeps what is typed and focused when the text size changes.
struct AdaptiveFields<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    var spacing: CGFloat?
    @ViewBuilder let content: Content

    var body: some View {
        let layout =
            typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: DesignTokens.spacingXs))
            : AnyLayout(HStackLayout(spacing: spacing))
        layout { content }
    }
}

extension LedgerEntry {
    var isZeroImpactExpense: Bool {
        kind == .expense && (impactType == .settled || impactMinor == 0)
    }

    var shareLabel: String {
        if kind == .settlement { return String(localized: "Settled") }
        if isZeroImpactExpense {
            return payerIsMe ? String(localized: "Paid for self") : String(localized: "Not involved")
        }
        return impactType == .credit ? String(localized: "You lent") : String(localized: "You borrowed")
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
    @State private var detent = PresentationDetent.medium

    init(entry: LedgerEntry) { tapped = entry }

    private var entry: LedgerEntry { model.entry(tapped.id) ?? tapped }

    var body: some View {
        SwiftUI.Group {
            if isEditing {
                editor.environment(\.isEditingInPlace, $isEditing)
            } else {
                details
            }
        }
        .presentationDetents([.medium, .large], selection: $detent)
        .presentationDragIndicator(.visible)
    }

    @ViewBuilder
    private var editor: some View {
        if entry.kind == .settlement {
            EditPaymentSheet(entry: entry)
        } else if let group = model.group(entry.groupId) {
            ExpenseSheet(group: group, entry: entry)
        } else {
            details
        }
    }

    private var details: some View {
        let date = LedgerDate(entry.isoDate)
        return NavigationStack {
            CardList {
                if entry.concurrentEditFlagged {
                    Text("This expense was edited in two places at once, and the edits were combined. Check the shares.")
                        .foregroundStyle(Theme.pending)
                }
                Section {
                    LabeledContent("Date", value: date.long)
                    LabeledContent("Group", value: entry.groupName)
                    LabeledContent("Paid by", value: entry.payerName)
                    LabeledContent("Total", value: Money.format(entry.amountMinor, entry.currency))
                    if entry.currency != entry.baseCurrency {
                        LabeledContent(
                            entry.fxIsEstimate ? "Converted (est. rate)" : "Converted",
                            value: Money.format(entry.baseAmountMinor, entry.baseCurrency))
                    }
                    if let rate = entry.rateLabel { LabeledContent("Exchange rate", value: rate) }
                    if entry.fxIsEstimate {
                        Text("Estimated offline rate — updates when synced.")
                            .font(.footnote)
                            .foregroundStyle(Theme.textSecondary)
                    }
                    if entry.scheduledSettlementId != nil {
                        LabeledContent("Schedule", value: String(localized: "Scheduled settlement"))
                    }
                    if entry.recurringExpenseId != nil {
                        LabeledContent("Schedule", value: String(localized: "Repeating expense"))
                    }
                    if let note = entry.note { LabeledContent("Note", value: note) }
                }
                if !entry.shares.isEmpty {
                    Section {
                        ForEach(entry.shares) { share in
                            LabeledContent(
                                share.name, value: Money.format(share.amountMinor, entry.baseCurrency))
                        }
                        if entry.isZeroImpactExpense {
                            Text(entry.shareLabel)
                                .font(.footnote)
                                .foregroundStyle(Theme.textSecondary)
                        } else {
                            LabeledContent(entry.shareLabel, value: entry.shareAmount)
                                .fontWeight(.semibold)
                                .foregroundStyle(Theme.money(entry.impactType))
                        }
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
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                ToolbarItem(placement: .primaryAction) {
                    Button("Edit") {
                        detent = .large
                        isEditing = true
                    }
                }
            }
        }
    }
}
