import SwiftUI

/// Adds an expense, edits one, or splits a bank transaction. Also sets up and edits repeating expenses.
struct ExpenseSheet: View {
    @Environment(AppModel.self) private var model
    private let close = CloseForm()
    @State private var form: ExpenseForm
    /// The form as it opened, to tell what has been entered since.
    @State private var opened: ExpenseForm
    @State private var isSaving = false
    @State private var announcement: String?
    /// Whether the form is only for expenses that repeat.
    private let alwaysRepeats: Bool
    private let onSaveRecurring: (RecurringExpense) -> Void
    @FocusState private var isTitleFocused: Bool

    init(group: Group, entry: LedgerEntry? = nil, bank: BankTransaction? = nil) {
        self.init(form: ExpenseForm(group: group, entry: entry, bank: bank))
    }

    /// Changes a repeating expense, or sets one up.
    init(group: Group, recurring: RecurringExpense?, onSave: @escaping (RecurringExpense) -> Void) {
        self.init(
            form: ExpenseForm(group: group, recurring: recurring, repeats: .monthly),
            alwaysRepeats: true, onSaveRecurring: onSave)
    }

    private init(
        form: ExpenseForm, alwaysRepeats: Bool = false,
        onSaveRecurring: @escaping (RecurringExpense) -> Void = { _ in }
    ) {
        _form = State(initialValue: form)
        _opened = State(initialValue: form)
        self.alwaysRepeats = alwaysRepeats
        self.onSaveRecurring = onSaveRecurring
    }

    var body: some View {
        NavigationStack {
            CardForm {
                details
                if form.canRepeat { repeatSection }
                splitSection
            }
            .monospacedDigit()
            .ledgerBackground()
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .cancellable(isEdited: form.hasEdits(since: opened), isBusy: isSaving)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    ProminentButton("Save", action: save)
                        .disabled(isSaving || !canSave)
                }
            }
            .onAppear { isTitleFocused = form.canRepeat && form.recurring == nil }
            // Said once the form is gone, as its closing would take the message with it.
            .onDisappear { if let announcement { model.announce(announcement) } }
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
    }

    private var title: String {
        if form.recurring != nil { return String(localized: "Edit repeating expense") }
        if alwaysRepeats { return String(localized: "Add repeating expense") }
        if form.entry != nil { return String(localized: "Edit expense") }
        return form.bank == nil
            ? String(localized: "Add expense") : String(localized: "Split transaction")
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
            DatePicker(
                form.repeats == nil ? "Date" : "Start date", selection: $form.day.date, displayedComponents: .date)
            Picker("Paid by", selection: $form.paidBy) {
                if form.paidBy.isEmpty { Text("Choose").tag("") }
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

    private var canSave: Bool {
        form.repeats == nil ? form.input != nil : form.recurringInput != nil && !model.isOffline
    }

    private var repeatSection: some View {
        Section {
            Picker("Repeat", selection: $form.repeats) {
                if !alwaysRepeats { Text("Never").tag(Schedule.Frequency?.none) }
                ForEach(Schedule.Frequency.allCases, id: \.self) { Text($0.label).tag(Optional($0)) }
            }
            if form.repeats != nil {
                Toggle("End date", isOn: $form.hasEnd)
                    .onChange(of: form.hasEnd) { _, hasEnd in
                        if hasEnd, form.end < form.day { form.end = form.day }
                    }
                if form.hasEnd {
                    DatePicker("Ends", selection: $form.end.date, displayedComponents: .date)
                }
            }
        } footer: {
            if let problem = form.endProblem {
                Text(problem).foregroundStyle(Theme.error)
            } else if let repeats = form.repeats {
                VStack(alignment: .leading, spacing: DesignTokens.spacingXs) {
                    Text(repeats.hint(from: form.day))
                    if form.recurring != nil { Text("Expenses already recorded stay as they are.") }
                    if model.isOffline {
                        Text(
                            alwaysRepeats
                                ? String(localized: "You are offline. Reconnect to save a repeating expense.")
                                : String(
                                    localized:
                                        "You are offline. Reconnect to save a repeating expense, or choose Never to add it once."
                                )
                        )
                        .foregroundStyle(Theme.pending)
                    }
                }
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
                        name: person.name, share: share, label: "\(person.name) shares", unit: "shares",
                        exponent: 0,
                        text: $form.shares[text: person.id])
                case .percent:
                    WeightField(
                        name: person.name, share: share, label: "\(person.name) %", unit: "%", exponent: 2,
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
        $isSaving.during { if await submit() { close() } }
    }

    private func submit() async -> Bool {
        guard form.repeats != nil else {
            guard let input = form.input else { return false }
            return await model.change(.saveExpense(input))
        }
        guard let input = form.recurringInput,
            let saved: RecurringSaved = await model.update(.saveRecurringExpense(input))
        else { return false }
        onSaveRecurring(saved.recurringExpense)
        announcement = saved.announcement
        return true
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
    let label: LocalizedStringResource
    let unit: LocalizedStringResource
    let exponent: Int
    @Binding var text: String
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        AdaptiveFields {
            ShareLabel(name: name, share: share).frame(maxWidth: .infinity, alignment: .leading)
            HStack {
                TextField(text: $text, prompt: Text(verbatim: "0")) { Text(label) }
                    .keyboardType(exponent == 0 ? .numberPad : .decimalPad)
                    .multilineTextAlignment(.trailing)
                    .frame(maxWidth: typeSize.isAccessibilitySize ? .infinity : 80)
                Text(unit).foregroundStyle(Theme.textSecondary).accessibilityHidden(true)
            }
        }
    }
}

struct AmountField: View {
    let label: LocalizedStringResource
    @Binding var text: String
    let exponent: Int
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        AdaptiveFields {
            Text(label).layoutPriority(1).accessibilityHidden(true)
            TextField(text: $text, prompt: Text(verbatim: Money.input(0, exponent: exponent))) {
                Text(label)
            }
            .keyboardType(exponent == 0 ? .numberPad : .decimalPad)
            .multilineTextAlignment(typeSize.isAccessibilitySize ? .leading : .trailing)
            .frame(minWidth: 90)
            .accessibilityLabel(Text(label))
            .monospacedDigit()
        }
    }
}

struct AmountProblem: View {
    let exponent: Int

    var body: some View {
        let example = exponent == 0 ? "1640" : Money.input(1640, exponent: 2)
        let most = 1_000_000_000.formatted()
        Text("Enter a positive amount (e.g. \(example)), up to \(most).")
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
