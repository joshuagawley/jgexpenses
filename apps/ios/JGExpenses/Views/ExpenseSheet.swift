import SwiftUI

struct AddExpenseSheet: View {
    let group: Group
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var amount = ""
    @State private var date = Date.now
    @State private var paidBy: String
    @State private var participants: Set<String>
    @State private var isSaving = false
    @FocusState private var isTitleFocused: Bool

    init(group: Group) {
        self.group = group
        _paidBy = State(initialValue: group.me?.userId ?? "")
        _participants = State(initialValue: Set(group.members.map(\.userId)))
    }

    private var exponent: Int { Money.exponent(group.baseCurrency) }
    private var amountMinor: Int64? { Money.parse(amount, exponent: exponent) }
    private var trimmedTitle: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Description", text: $title).focused($isTitleFocused)
                    LabeledContent("Amount (\(group.baseCurrency))") {
                        TextField("Amount", text: $amount, prompt: Text(verbatim: exponent == 0 ? "0" : "0.00"))
                            .keyboardType(exponent == 0 ? .numberPad : .decimalPad)
                            .multilineTextAlignment(.trailing)
                            .monospacedDigit()
                    }
                    DatePicker("Date", selection: $date, displayedComponents: .date)
                    Picker("Paid by", selection: $paidBy) {
                        ForEach(group.members) { Text($0.name).tag($0.userId) }
                    }
                } footer: {
                    if !amount.isEmpty, amountMinor == nil {
                        Text("Enter a positive amount (e.g. \(exponent == 0 ? "1640" : "16.40")).")
                            .foregroundStyle(Theme.error)
                    }
                }
                Section {
                    ForEach(group.members) { member in
                        Toggle(member.name, isOn: includes(member.userId))
                    }
                } header: {
                    Text("Split equally between").textCase(nil)
                }
            }
            .ledgerBackground()
            .navigationTitle("Add expense")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: save)
                        .disabled(
                            isSaving || trimmedTitle.isEmpty || amountMinor == nil || participants.isEmpty)
                }
            }
            .onAppear { isTitleFocused = true }
        }
        .failureAlert()
    }

    private func includes(_ userId: String) -> Binding<Bool> {
        Binding(
            get: { participants.contains(userId) },
            set: { if $0 { participants.insert(userId) } else { participants.remove(userId) } })
    }

    private func save() {
        guard let amountMinor else { return }
        let day = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: date)
        let expense = NewExpense(
            groupId: group.id,
            paidBy: paidBy,
            description: trimmedTitle,
            amountMinor: amountMinor,
            currency: group.baseCurrency,
            occurredOn: String(format: "%04d-%02d-%02d", day.year ?? 0, day.month ?? 0, day.day ?? 0),
            split: .init(participants: group.members.map(\.userId).filter(participants.contains)))
        isSaving = true
        Task {
            if await model.change(.recordExpense(expense)) { dismiss() }
            isSaving = false
        }
    }
}
