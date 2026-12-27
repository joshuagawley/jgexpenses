import SwiftUI

/// A group's repeating expenses and settlements.
struct SchedulesSheet: View {
    private enum Editing: Identifiable {
        case expense(RecurringExpense?)
        case settlement(Schedule?)
        var id: String {
            switch self {
            case .expense(let expense): expense?.id ?? "new-expense"
            case .settlement(let schedule): schedule?.id ?? "new-settlement"
            }
        }
    }

    private enum Deleting {
        case expense(RecurringExpense)
        case settlement(Schedule)
        var warning: String {
            switch self {
            case .expense:
                String(localized: "Stop repeating this expense? Past expenses stay in the ledger.")
            case .settlement:
                String(
                    localized:
                        "Stop future payments from this schedule? Past settlements stay in the ledger.")
            }
        }
    }

    let group: Group
    @Environment(AppModel.self) private var model
    @State private var expenses: [RecurringExpense]?
    @State private var settlements: [Schedule]?
    @State private var loadFailure: LoadFailure?
    @State private var editing: Editing?
    @State private var lastSaved: ScheduleSaved?
    @State private var deleting: Deleting?
    @State private var isBusy = false

    /// A settlement is between two people.
    private var canSettle: Bool { group.members.count >= 2 }

    var body: some View {
        NavigationStack {
            CardList {
                if let expenses, let settlements {
                    expenseSection(expenses)
                    settlementSection(settlements)
                } else if let loadFailure {
                    LoadFailedRows(
                        offline: "Schedules cannot be loaded offline.",
                        failed: "Schedules could not be loaded.", failure: loadFailure, retry: load)
                } else {
                    ProgressView()
                }
            }
            .disabled(isBusy)
            .ledgerBackground()
            .navigationTitle("Scheduled")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { DoneButton() }
            .task { await load() }
            .sheet(
                item: $editing,
                onDismiss: {
                    // Announced once the form is gone, as its closing would take the alert with it.
                    if let result = lastSaved { saved(result) }
                    lastSaved = nil
                },
                content: {
                    switch $0 {
                    case .expense(let expense):
                        ExpenseSheet(group: group, recurring: expense) { keep($0) }
                    case .settlement(let schedule):
                        ScheduleForm(group: group, schedule: schedule) { lastSaved = $0 }
                    }
                })
            .confirmationDialog(
                deleting?.warning ?? "",
                isPresented: $deleting.isPresent,
                titleVisibility: .visible, presenting: deleting
            ) { item in
                Button("Delete schedule", role: .destructive) { $isBusy.during { await delete(item) } }
            }
        }
        .banner()
    }

    private func expenseSection(_ expenses: [RecurringExpense]) -> some View {
        Section {
            if expenses.isEmpty {
                Text("Nothing repeats yet. Add rent, bills or anything else you share regularly.")
                    .foregroundStyle(Theme.textSecondary)
            }
            ForEach(expenses) { expense in
                ScheduleRow(
                    title: expense.description, amount: Money.format(expense.amountMinor, expense.currency),
                    status: expense.status, timing: expense.summary, detail: detail(expense),
                    edit: expense.status == .completed ? nil : { editing = .expense(expense) },
                    setStatus: { status in
                        $isBusy.during {
                            let result: RecurringSaved? = await model.update(
                                .setRecurringStatus(expense, status))
                            guard let result else { return }
                            keep(result.recurringExpense)
                            if result.materializedCount > 0 { model.announce(result.announcement) }
                        }
                    },
                    delete: { deleting = .expense(expense) })
            }
            ActionButton("Add expense") { editing = .expense(nil) }
        } header: {
            Text("Expenses").textCase(nil)
        }
    }

    private func settlementSection(_ settlements: [Schedule]) -> some View {
        Section {
            if settlements.isEmpty {
                Text(
                    canSettle
                        ? String(
                            localized:
                                "No scheduled settlements yet. Add a fixed payment that one of you makes regularly.")
                        : String(
                            localized: "Add another member to this group before scheduling a settlement.")
                )
                .foregroundStyle(Theme.textSecondary)
            }
            ForEach(settlements) { schedule in
                ScheduleRow(
                    title: "\(group.name(of: schedule.fromUser)) → \(group.name(of: schedule.toUser))",
                    amount: Money.format(schedule.baseAmountMinor, group.baseCurrency),
                    status: schedule.status, timing: schedule.timing, detail: schedule.note ?? "",
                    edit: canSettle && schedule.status != .completed
                        ? { editing = .settlement(schedule) } : nil,
                    setStatus: { status in
                        $isBusy.during {
                            let result: ScheduleSaved? = await model.update(
                                .setScheduleStatus(schedule, status))
                            if let result { saved(result) }
                        }
                    },
                    delete: { deleting = .settlement(schedule) })
            }
            if canSettle {
                ActionButton("Add settlement") { editing = .settlement(nil) }
            }
        } header: {
            Text("Settlements").textCase(nil)
        }
    }

    /// E.g. "You pay · Split between 2 people".
    private func detail(_ expense: RecurringExpense) -> String {
        let payer =
            expense.paidBy == group.me?.userId
            ? String(localized: "You pay") : String(localized: "\(group.name(of: expense.paidBy)) pays")
        let split = String(localized: "Split between \(expense.split.peopleCount) people")
        return "\(payer) · \(split)"
    }

    private func load() async {
        loadFailure = nil
        async let loadedExpenses: Result<[RecurringExpense], LoadFailure> = model.fetch(
            .listRecurringExpenses(groupId: group.id))
        async let loadedSettlements: Result<[Schedule], LoadFailure> = model.fetch(
            .listScheduledSettlements(groupId: group.id))
        switch (await loadedExpenses, await loadedSettlements) {
        case (.success(let expenses), .success(let settlements)):
            (self.expenses, self.settlements) = (expenses, settlements)
        case (.failure(let failure), _), (_, .failure(let failure)):
            loadFailure = failure
        }
    }

    private func keep(_ expense: RecurringExpense) {
        if let index = expenses?.firstIndex(where: { $0.id == expense.id }) {
            expenses?[index] = expense
        } else {
            expenses?.insert(expense, at: 0)
        }
    }

    private func saved(_ result: ScheduleSaved) {
        if let index = settlements?.firstIndex(where: { $0.id == result.schedule.id }) {
            settlements?[index] = result.schedule
        } else {
            settlements?.insert(result.schedule, at: 0)
        }
        if result.materializedCount > 0 { model.announce(result.announcement) }
    }

    private func delete(_ item: Deleting) async {
        switch item {
        case .expense(let expense):
            let deleted: ScheduleDeleted? = await model.update(.deleteRecurringExpense(expense))
            if deleted != nil { expenses?.removeAll { $0.id == expense.id } }
        case .settlement(let schedule):
            let deleted: ScheduleDeleted? = await model.update(.deleteSchedule(schedule))
            if deleted != nil { settlements?.removeAll { $0.id == schedule.id } }
        }
    }
}

/// One schedule and what can be done with it.
private struct ScheduleRow: View {
    let title: String
    let amount: String
    let status: Schedule.Status
    let timing: String
    let detail: String
    /// Nil while it cannot be edited.
    let edit: (() -> Void)?
    let setStatus: (Schedule.Status) -> Void
    let delete: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: DesignTokens.spacingXs) {
            VStack(alignment: .leading, spacing: 2) {
                AdaptiveRow {
                    Text(title).fontWeight(.semibold)
                } trailing: {
                    Text(amount).fontWeight(.bold).amountLine()
                        // The stack would otherwise take height from the one text that can shrink.
                        .fixedSize(horizontal: false, vertical: true)
                }
                Text(status.label)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(status == .paused ? Theme.pending : Theme.textSecondary)
                Text(timing).font(.footnote).foregroundStyle(Theme.textSecondary)
                if !detail.isEmpty { Text(detail).font(.footnote) }
            }
            .monospacedDigit()
            .accessibilityElement(children: .combine)
            AdaptiveRow {
                AdaptiveFields(spacing: DesignTokens.spacingMd) {
                    if let edit {
                        ActionButton("Edit", minHeight: 44, action: edit)
                    }
                    if status != .completed {
                        ActionButton(
                            status == .active ? "Pause" : "Resume",
                            minHeight: 44
                        ) {
                            setStatus(status == .active ? .paused : .active)
                        }
                    }
                }
            } trailing: {
                ActionButton(
                    "Delete", role: .destructive, minHeight: 44, action: delete)
            }
            .buttonStyle(.borderless)
        }
    }
}

private struct ScheduleForm: View {
    private static let maxNoteLength = 120

    let group: Group
    let schedule: Schedule?
    let onSave: (ScheduleSaved) -> Void
    @Environment(AppModel.self) private var model
    @State private var from: String
    @State private var to: String
    @State private var amount: String
    @State private var frequency: Schedule.Frequency
    @State private var start: String
    @State private var end: String
    @State private var hasEnd: Bool
    @State private var note: String

    init(group: Group, schedule: Schedule?, onSave: @escaping (ScheduleSaved) -> Void) {
        self.group = group
        self.schedule = schedule
        self.onSave = onSave
        let payer = schedule?.fromUser ?? group.me?.userId ?? ""
        let other = group.members.first { $0.userId != payer }?.userId ?? payer
        let exponent = Money.exponent(group.baseCurrency)
        let today = Date.now.isoDay
        _from = State(initialValue: payer)
        _to = State(initialValue: schedule?.toUser ?? other)
        _amount = State(
            initialValue: schedule.map { Money.input($0.baseAmountMinor, exponent: exponent) } ?? "")
        _frequency = State(initialValue: schedule?.frequency ?? .monthly)
        _start = State(initialValue: schedule?.startDate ?? today)
        _end = State(initialValue: schedule?.endDate ?? schedule?.startDate ?? today)
        _hasEnd = State(initialValue: schedule?.endDate != nil)
        _note = State(initialValue: schedule?.note ?? "")
    }

    private var exponent: Int { Money.exponent(group.baseCurrency) }
    private var minor: Int64? { Money.parse(amount, exponent: exponent) }
    private var trimmedNote: String { note.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var problem: String? {
        if from == to { return "Payer and recipient must be different people." }
        if hasEnd, end < start { return "End date must be on or after the start date." }
        if trimmedNote.count > Self.maxNoteLength {
            return String(localized: "Note must be \(Self.maxNoteLength) characters or fewer.")
        }
        return nil
    }

    var body: some View {
        FormSheet(
            title: schedule == nil ? "New schedule" : "Edit schedule", action: "Save",
            values: [from, to, amount, frequency.rawValue, start, end, "\(hasEnd)", note],
            canSubmit: minor != nil && problem == nil
        ) {
            guard let minor else { return false }
            let input = ScheduleInput(
                groupId: group.id, scheduleId: schedule?.id, fromUser: from, toUser: to,
                baseAmountMinor: minor, note: trimmedNote, frequency: frequency, startDate: start,
                endDate: hasEnd ? end : nil, clearEndDate: schedule == nil ? nil : !hasEnd)
            let result: ScheduleSaved? = await model.update(.saveSchedule(input))
            if let result { onSave(result) }
            return result != nil
        } content: {
            Section {
                memberPicker("From", $from, other: $to)
                memberPicker("To", $to, other: $from)
                AmountField(
                    label: "Fixed amount (\(group.baseCurrency))", text: $amount, exponent: exponent)
            } footer: {
                if !amount.isEmpty, minor == nil { AmountProblem(exponent: exponent) }
            }
            Section {
                Picker("Frequency", selection: $frequency) {
                    ForEach(Schedule.Frequency.allCases, id: \.self) { Text($0.label) }
                }
                .pickerStyle(.segmented)
                DatePicker("Start date", selection: $start.date, displayedComponents: .date)
                Toggle("End date", isOn: $hasEnd)
                if hasEnd { DatePicker("Ends", selection: $end.date, displayedComponents: .date) }
                TextField("Note (optional)", text: $note)
            } footer: {
                if let problem {
                    Text(problem).foregroundStyle(Theme.error)
                } else if let minor {
                    Text(
                        frequency.settlementPreview(
                            amount: Money.format(minor, group.baseCurrency), from: group.name(of: from),
                            to: group.name(of: to), start: LedgerDate(start).short))
                }
            }
        }
    }

    /// In a group of two, choosing one person for both sides swaps them.
    private func memberPicker(
        _ label: LocalizedStringResource, _ selection: Binding<String>, other: Binding<String>
    ) -> some View {
        Picker(selection: selection) {
            ForEach(group.members) { Text($0.name).tag($0.userId) }
        } label: {
            Text(label)
        }
        .onChange(of: selection.wrappedValue) { old, new in
            if new == other.wrappedValue, group.members.count == 2 { other.wrappedValue = old }
        }
    }
}
