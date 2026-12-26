import SwiftUI

/// Adds an expense, edits one, or splits a bank transaction.
struct ExpenseSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var form: ExpenseForm
    /// The form as it opened, to tell what has been entered since.
    @State private var opened: ExpenseForm
    @State private var isSaving = false
    @FocusState private var isTitleFocused: Bool

    init(group: Group, entry: LedgerEntry? = nil, bank: BankTransaction? = nil) {
        let form = ExpenseForm(group: group, entry: entry, bank: bank)
        _form = State(initialValue: form)
        _opened = State(initialValue: form)
    }

    var body: some View {
        NavigationStack {
            CardForm {
                details
                splitSection
            }
            .monospacedDigit()
            .ledgerBackground()
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .cancellable(isEdited: form.hasEdits(since: opened), isBusy: isSaving)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: save).prominentAction()
                        .disabled(isSaving || form.input == nil)
                }
            }
            .onAppear { isTitleFocused = form.entry == nil && form.bank == nil }
            .onChange(of: model.group(form.group.id)) { _, fresh in
                guard let fresh else { return }
                form.groupChanged(to: fresh)
                opened.groupChanged(to: fresh)
            }
            .task(id: form.rateQuery) {
                guard let query = form.rateQuery else { return }
                let rate = await model.dayRate(from: query.from, to: query.to, date: query.date)
                if let rate, !Task.isCancelled { form.dayRate = rate }
            }
        }
        .failureAlert()
    }

    private var title: String {
        if form.entry != nil { return "Edit expense" }
        return form.bank == nil ? "Add expense" : "Split transaction"
    }

    private var details: some View {
        Section {
            TextField("Description", text: $form.title).focused($isTitleFocused)
            AdaptiveFields {
                AmountField(label: "Amount", text: $form.amount, exponent: form.exponent)
                Picker("Currency", selection: $form.currency) {
                    ForEach(form.currencies, id: \.self) { Text($0) }
                }
                .labelsHidden()
                .fixedSize()
            }
            DatePicker("Date", selection: $form.day.date, displayedComponents: .date)
            Picker("Paid by", selection: $form.paidBy) {
                ForEach(form.people) { Text($0.name).tag($0.id) }
            }
        } footer: {
            if !form.amount.isEmpty, form.amountMinor == nil {
                AmountProblem(exponent: form.exponent)
            } else if let note = form.conversionNote {
                Text(note)
            }
        }
    }

    private var splitSection: some View {
        let split = form.split
        return Section {
            Picker("Split mode", selection: $form.mode) {
                ForEach(SplitMode.allCases) { Text($0.label) }
            }
            .pickerStyle(.segmented)
            ForEach(form.people) { person in
                let share = split.amounts[person.id].map { Money.format($0, form.group.baseCurrency) }
                switch form.mode {
                case .equal:
                    Toggle(isOn: $form.included.contains(person.id)) {
                        ShareLabel(name: person.name, share: share)
                    }
                case .exact:
                    AmountField(
                        label: "\(person.name) (\(form.group.baseCurrency))",
                        text: $form.exact[text: person.id], exponent: form.baseExponent)
                case .shares:
                    WeightField(
                        name: person.name, share: share, unit: "shares", exponent: 0,
                        text: $form.shares[text: person.id])
                case .percent:
                    WeightField(
                        name: person.name, share: share, unit: "%", exponent: 2,
                        text: $form.percents[text: person.id])
                }
            }
        } header: {
            Text("Split").textCase(nil)
        } footer: {
            if let problem = split.problem { Text(problem).foregroundStyle(Theme.error) }
        }
    }

    private func save() {
        guard let input = form.input else { return }
        isSaving = true
        Task {
            if await model.change(.saveExpense(input)) { dismiss() }
            isSaving = false
        }
    }
}

private struct ShareLabel: View {
    let name: String
    let share: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(name)
            if let share { Text(share).font(.footnote).foregroundStyle(Theme.textSecondary) }
        }
    }
}

private struct WeightField: View {
    let name: String
    let share: String?
    let unit: String
    let exponent: Int
    @Binding var text: String
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        AdaptiveFields {
            ShareLabel(name: name, share: share).frame(maxWidth: .infinity, alignment: .leading)
            HStack {
                TextField("\(name) \(unit)", text: $text, prompt: Text(verbatim: "0"))
                    .keyboardType(exponent == 0 ? .numberPad : .decimalPad)
                    .multilineTextAlignment(.trailing)
                    .frame(maxWidth: typeSize.isAccessibilitySize ? .infinity : 80)
                Text(unit).foregroundStyle(Theme.textSecondary).accessibilityHidden(true)
            }
        }
    }
}

struct AmountField: View {
    let label: String
    @Binding var text: String
    let exponent: Int
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        AdaptiveFields {
            Text(label).layoutPriority(1).accessibilityHidden(true)
            TextField(
                label, text: $text,
                prompt: Text(verbatim: exponent == 0 ? "0" : "0." + String(repeating: "0", count: exponent))
            )
            .keyboardType(exponent == 0 ? .numberPad : .decimalPad)
            .multilineTextAlignment(typeSize.isAccessibilitySize ? .leading : .trailing)
            .frame(minWidth: 90)
            .accessibilityLabel(label)
            .monospacedDigit()
        }
    }
}

struct AmountProblem: View {
    let exponent: Int

    var body: some View {
        Text("Enter a positive amount (e.g. \(exponent == 0 ? "1640" : "16.40")), up to 1,000,000,000.")
            .foregroundStyle(Theme.error)
    }
}

extension String {
    /// An ISO day as a date picker needs it.
    var date: Date {
        get { Date(isoDay: self) }
        set { self = newValue.isoDay }
    }
}

extension [String: String] {
    /// The text typed for `id`, as a field needs it.
    subscript(text id: String) -> String {
        get { self[id] ?? "" }
        set { self[id] = newValue }
    }
}

extension Set<String> {
    /// Membership as a toggle needs it.
    subscript(contains id: String) -> Bool {
        get { contains(id) }
        set { if newValue { insert(id) } else { remove(id) } }
    }
}

extension Binding<Set<String>> {
    func contains(_ id: String) -> Binding<Bool> { self[contains: id] }
}
