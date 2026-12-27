import SwiftUI
import UniformTypeIdentifiers

/// Bank transactions only you can see, waiting to be split or dismissed.
struct InboxView: View {
    private struct Splitting: Identifiable {
        let item: BankTransaction
        let group: Group
        var id: String { item.id }
    }

    @Environment(AppModel.self) private var model
    @State private var splitting: Splitting?
    /// The transaction to split once its group is chosen, after swiping.
    @State private var choosingGroup: String?
    @State private var picksFile = false
    @State private var isImporting = false

    var body: some View {
        let items = model.workspace?.bankInbox ?? []
        NavigationStack {
            List {
                Section {
                    HStack(spacing: DesignTokens.spacingSm) {
                        Image(systemName: "lock.fill")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Theme.bankPrivateAccent)
                            .accessibilityHidden(true)
                        Text("Private to you until split")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Theme.bankPrivateAccent)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, DesignTokens.spacingSmMd)
                    .padding(.vertical, DesignTokens.spacingSmMd)
                    .background(
                        Theme.bankPrivateBg,
                        in: RoundedRectangle(cornerRadius: DesignTokens.radiusLg)
                    )
                    .overlay {
                        RoundedRectangle(cornerRadius: DesignTokens.radiusLg)
                            .strokeBorder(Theme.bankPrivateBorder, lineWidth: 1)
                    }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                    .accessibilityElement(children: .combine)
                }
                Section {
                    ForEach(items) { item in
                        row(item)
                            .swipeActions(allowsFullSwipe: false) { swipeActions(item) }
                            .confirmationDialog(
                                "Split “\(item.merchant)” with which group?",
                                isPresented: Binding(
                                    get: { choosingGroup == item.id },
                                    set: { if !$0 { choosingGroup = nil } }),
                                titleVisibility: .visible
                            ) {
                                ForEach(model.workspace?.groups ?? []) { group in
                                    Button(group.name) {
                                        splitting = Splitting(item: item, group: group)
                                    }
                                }
                            }
                    }
                    if items.isEmpty {
                        Text("Unsplit bank transactions will appear here.")
                            .foregroundStyle(Theme.textSecondary)
                    }
                } footer: {
                    Text(
                        "Import a statement from Monzo, Starling, Barclays, HSBC, Lloyds, Amex or Revolut, or an OFX/QFX file. It stays private until you split it."
                    )
                }
                .listRowBackground(Theme.card)
                .listRowSeparatorTint(Theme.hairline)
            }
            .ledgerBackground()
            .refreshable { await model.sync() }
            .navigationTitle("Bank inbox")
            .toolbar {
                SyncStatusItem()
                ToolbarItem(placement: .primaryAction) {
                    Button(
                        isImporting ? "Importing…" : "Import statement",
                        systemImage: "square.and.arrow.down"
                    ) { picksFile = true }
                    .disabled(isImporting)
                }
            }
            .fileImporter(
                isPresented: $picksFile, allowedContentTypes: [.commaSeparatedText, .text, .data]
            ) { result in
                guard let content = model.readText(result), let url = try? result.get() else { return }
                importStatement(url.lastPathComponent, content)
            }
            .sheet(item: $splitting) { ExpenseSheet(group: $0.group, bank: $0.item) }
        }
    }

    private func row(_ item: BankTransaction) -> some View {
        let date = LedgerDate(item.isoDate)
        return VStack(alignment: .leading, spacing: DesignTokens.spacingSm) {
            AdaptiveRow {
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.merchant).fontWeight(.semibold)
                    Text("\(date.day) \(date.month) · \(item.bank)")
                        .font(.footnote).foregroundStyle(Theme.textSecondary)
                }
            } trailing: {
                Text(Money.format(item.amountMinor, item.currency))
                    .fontWeight(.semibold).amountLine()
            }
            .monospacedDigit()
            .accessibilityElement(children: .combine)
            HStack {
                Spacer()
                ActionButton("Not shared", minHeight: 44) {
                    Task { await model.dismiss(item) }
                }
                .accessibilityLabel("Not shared: \(item.merchant)")
                .buttonStyle(.borderless)
                GroupMenu(groups: model.workspace?.groups ?? []) {
                    splitting = Splitting(item: item, group: $0)
                } label: {
                    Text("Split")
                }
                .buttonStyle(.bordered).controlSize(.large)
                .accessibilityLabel("Split: \(item.merchant)")
            }
        }
    }

    @ViewBuilder
    private func swipeActions(_ item: BankTransaction) -> some View {
        let groups = model.workspace?.groups ?? []
        Button("Not shared", systemImage: "person.slash") { Task { await model.dismiss(item) } }
            .tint(.gray)
        if let first = groups.first {
            Button("Split", systemImage: "person.2") {
                // A menu cannot open from a swipe action.
                if groups.count == 1 {
                    splitting = Splitting(item: item, group: first)
                } else {
                    choosingGroup = item.id
                }
            }
            .tint(Theme.action)
        }
    }

    private func importStatement(_ name: String, _ content: String) {
        isImporting = true
        Task {
            let result: StatementImported? = await model.update(
                .importBankStatement(fileName: name, content: content))
            if let result { model.announce(result.summary) }
            isImporting = false
        }
    }
}

extension StatementImported {
    var summary: String {
        var parts = ["\(importedCount) imported from \(bankName)"]
        if duplicateCount > 0 { parts.append("\(duplicateCount) already in inbox") }
        if skippedCount > 0 { parts.append("\(skippedCount) credits/transfers skipped") }
        return parts.joined(separator: " · ")
    }
}
