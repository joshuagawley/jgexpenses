import SwiftUI

/// Records payments for your debts in a group, starting from the full amounts.
struct SettleUpSheet: View {
    let group: Group
    private let lines: [BreakdownLine]
    @Environment(AppModel.self) private var model
    @State private var amounts: [String: String]

    init(group: Group, with userId: String? = nil) {
        self.group = group
        lines = group.debts(with: userId)
        let exponent = Money.exponent(group.baseCurrency)
        _amounts = State(
            initialValue: Dictionary(
                uniqueKeysWithValues: lines.map {
                    ($0.otherUserId, Money.input($0.amountMinor, exponent: exponent))
                }))
    }

    private var exponent: Int { Money.exponent(group.baseCurrency) }

    /// Lines left empty or at zero are skipped. Nil when an amount is not valid.
    private var payments: [Payment]? {
        var payments: [Payment] = []
        for line in lines {
            guard let minor = Money.parseOrZero(amounts[line.otherUserId] ?? "", exponent: exponent)
            else { return nil }
            if minor > 0, let payment = group.payment(for: line, amountMinor: minor) {
                payments.append(payment)
            }
        }
        return payments
    }

    var body: some View {
        FormSheet(
            title: "Settle up", action: lines.count == 1 ? "Record" : "Record all",
            values: lines.map { amounts[$0.otherUserId] ?? "" },
            canSubmit: payments?.isEmpty == false
        ) {
            guard let payments else { return false }
            return await model.change(.recordSettlement(groupId: group.id, payments: payments))
        } content: {
            Section {
                ForEach(lines) { line in
                    let label =
                        line.direction == .debt
                        ? "You pay \(line.otherName)" : "\(line.otherName) pays you"
                    AmountField(
                        label: "\(label) (\(group.baseCurrency))",
                        text: $amounts[text: line.otherUserId], exponent: exponent)
                }
            } header: {
                if let warning = group.unsyncedWarning {
                    Text(warning).foregroundStyle(Theme.pending).textCase(nil)
                }
            } footer: {
                if payments == nil { AmountProblem(exponent: exponent) }
            }
        }
    }
}

struct EditPaymentSheet: View {
    let entry: LedgerEntry
    @Environment(AppModel.self) private var model
    @State private var amount: String

    init(entry: LedgerEntry) {
        self.entry = entry
        _amount = State(
            initialValue: Money.input(entry.amountMinor, exponent: Money.exponent(entry.currency)))
    }

    private var exponent: Int { Money.exponent(entry.currency) }
    private var minor: Int64? { Money.parse(amount, exponent: exponent) }

    var body: some View {
        FormSheet(title: "Edit payment", action: "Save", values: [amount], canSubmit: minor != nil) {
            guard let minor else { return false }
            if minor == entry.amountMinor { return true }
            return await model.change(.updateSettlement(entry, amountMinor: minor))
        } content: {
            Section {
                AmountField(
                    label: "\(entry.title) (\(entry.currency))", text: $amount, exponent: exponent)
            } footer: {
                if minor == nil { AmountProblem(exponent: exponent) }
            }
        }
    }
}

/// A form in a sheet that closes once `submit` says it worked.
struct FormSheet<Content: View>: View {
    let title: String
    let action: String
    /// What is in the fields, to tell whether closing the form would lose anything.
    let values: [String]
    let canSubmit: Bool
    let submit: () async -> Bool
    let content: Content
    @Environment(\.dismiss) private var dismiss
    @State private var opened: [String]
    @State private var isBusy = false

    init(
        title: String, action: String, values: [String], canSubmit: Bool,
        submit: @escaping () async -> Bool, @ViewBuilder content: () -> Content
    ) {
        self.title = title
        self.action = action
        self.values = values
        self.canSubmit = canSubmit
        self.submit = submit
        self.content = content()
        _opened = State(initialValue: values)
    }

    var body: some View {
        NavigationStack {
            CardForm { content }
                .ledgerBackground()
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .cancellable(isEdited: values != opened, isBusy: isBusy)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(action) {
                            isBusy = true
                            Task {
                                if await submit() { dismiss() }
                                isBusy = false
                            }
                        }
                        .prominentAction()
                        .disabled(isBusy || !canSubmit)
                    }
                }
        }
        .failureAlert()
    }
}
