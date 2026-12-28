import SwiftUI

/// Opens the filters, and says how much of the ledger they leave. Balances never depend on them.
struct LedgerFilterBar: View {
    @Binding var filter: LedgerFilter
    let shownCount: Int
    let totalCount: Int
    @Binding var isChoosing: Bool

    var body: some View {
        Section {
            DisclosureRow(value: filter.conditionCount == 0 ? "None" : "\(filter.conditionCount) on") {
                isChoosing = true
            } label: {
                Label("Filters", systemImage: "line.3.horizontal.decrease")
            }
            if filter.isActive {
                VStack(alignment: .leading, spacing: 2) {
                    HStack {
                        Text("Showing \(shownCount) of \(totalCount)")
                            .monospacedDigit()
                            .foregroundStyle(Theme.textSecondary)
                        Spacer()
                        ActionButton("Clear filters") { filter = LedgerFilter() }
                    }
                    .frame(minHeight: 44)
                    Text("Balances show full ledger")
                        .font(.footnote)
                        .foregroundStyle(Theme.textSecondary)
                }
            }
        }
    }
}

private struct LedgerFilterSheet: View {
    @Binding var filter: LedgerFilter
    let people: [Member]
    let currencies: [String]

    var body: some View {
        NavigationStack {
            CardForm {
                Section {
                    Picker("Member", selection: $filter.memberId) {
                        Text("All members").tag(String?.none)
                        ForEach(people) { Text($0.name).tag(String?.some($0.userId)) }
                    }
                    Picker("Type", selection: $filter.kind) {
                        Text("All types").tag(LedgerEntry.Kind?.none)
                        Text("Expenses").tag(LedgerEntry.Kind?.some(.expense))
                        Text("Settlements").tag(LedgerEntry.Kind?.some(.settlement))
                    }
                    Picker("Currency", selection: $filter.currency) {
                        Text("All currencies").tag(String?.none)
                        ForEach(currencies, id: \.self) { Text($0).tag(String?.some($0)) }
                    }
                }
                Section {
                    day("From", date: "From date", $filter.from)
                    day("To", date: "To date", $filter.to)
                }
                if filter.isActive {
                    Section { ActionButton("Clear filters") { filter = LedgerFilter() } }
                }
            }
            .ledgerBackground()
            .navigationTitle("Filters")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { DoneButton() }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    @ViewBuilder
    private func day(
        _ label: LocalizedStringResource, date dateLabel: LocalizedStringResource,
        _ day: Binding<String?>
    ) -> some View {
        Toggle(
            isOn: Binding(
                get: { day.wrappedValue != nil },
                set: { day.wrappedValue = $0 ? Date.now.isoDay : nil })
        ) {
            Text(label)
        }
        if let chosen = day.wrappedValue {
            DatePicker(
                selection: Binding(
                    get: { Date(isoDay: chosen) }, set: { day.wrappedValue = $0.isoDay }),
                displayedComponents: .date
            ) {
                Text(dateLabel)
            }
        }
    }
}

extension View {
    /// Adds the search field and the filters sheet for the ledger of `groups`.
    func ledgerFilters(
        _ filter: Binding<LedgerFilter>, isChoosing: Binding<Bool>, groups: [Group],
        entries: [LedgerEntry]
    ) -> some View {
        // A pushed screen otherwise hides the field until it is pulled down.
        searchable(
            text: filter.text,
            placement: .navigationBarDrawer(displayMode: entries.isEmpty ? .automatic : .always),
            prompt: "Description or merchant"
        )
        .sheet(isPresented: isChoosing) {
            LedgerFilterSheet(
                filter: filter, people: groups.people, currencies: entries.currencies)
        }
    }
}
