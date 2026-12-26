import SwiftUI

/// A group's recurring payments.
struct SchedulesSheet: View {
    private enum Editing: Identifiable {
        case new
        case existing(Schedule)
        var schedule: Schedule? { if case .existing(let schedule) = self { schedule } else { nil } }
        var id: String { schedule?.id ?? "new" }
    }

    let group: Group
    @Environment(AppModel.self) private var model
    @State private var schedules: [Schedule]?
    @State private var loadFailure: LoadFailure?
    @State private var editing: Editing?
    @State private var lastSaved: ScheduleSaved?
    @State private var deleting: Schedule?
    @State private var isBusy = false

    private var canCreate: Bool { group.members.count >= 2 }

    var body: some View {
        NavigationStack {
            CardList {
                if let schedules {
                    ForEach(schedules) { schedule in Section { row(schedule) } }
                    if schedules.isEmpty {
                        Text(
                            canCreate
                                ? "No scheduled settlements yet. Set up a recurring fixed payment, such as a monthly rent share."
                                : "Add another member to this group before scheduling a settlement."
                        )
                        .foregroundStyle(Theme.textSecondary)
                    }
                } else if let loadFailure {
                    LoadFailedRows(what: "Scheduled settlements", failure: loadFailure, retry: load)
                } else {
                    ProgressView()
                }
            }
            .disabled(isBusy)
            .ledgerBackground()
            .navigationTitle("Scheduled settlements")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Add schedule", systemImage: "plus") { editing = .new }
                        .disabled(!canCreate || schedules == nil)
                }
                DoneButton()
            }
            .task { await load() }
            .sheet(
                item: $editing,
                onDismiss: {
                    // Announced once the form is gone, as its closing would take the alert with it.
                    if let result = lastSaved { saved(result) }
                    lastSaved = nil
                },
                content: { ScheduleForm(group: group, schedule: $0.schedule) { lastSaved = $0 } })
            .confirmationDialog(
                "Stop future payments from this schedule? Past settlements stay in the ledger.",
                isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                titleVisibility: .visible, presenting: deleting
            ) { schedule in
                Button("Delete schedule", role: .destructive) {
                    run {
                        let deleted: ScheduleDeleted? = await model.update(.deleteSchedule(schedule))
                        if deleted != nil { schedules?.removeAll { $0.id == schedule.id } }
                    }
                }
            }
        }
        .failureAlert()
        .banner()
    }

    private func load() async {
        loadFailure = nil
        switch await model.fetch(.listScheduledSettlements(groupId: group.id)) as Result<[Schedule], _> {
        case .success(let loaded): schedules = loaded
        case .failure(let failure): loadFailure = failure
        }
    }

    @ViewBuilder
    private func row(_ schedule: Schedule) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            AdaptiveRow {
                Text("\(group.name(of: schedule.fromUser)) → \(group.name(of: schedule.toUser))")
                    .fontWeight(.semibold)
            } trailing: {
                Text(Money.format(schedule.baseAmountMinor, group.baseCurrency))
                    .fontWeight(.bold).amountLine()
            }
            Text(schedule.status.rawValue.capitalized)
                .font(.footnote.weight(.medium))
                .foregroundStyle(schedule.status == .paused ? Theme.pending : Theme.textSecondary)
            Text(schedule.summary).font(.footnote).foregroundStyle(Theme.textSecondary)
            if let note = schedule.note, !note.isEmpty { Text(note).font(.footnote) }
        }
        .monospacedDigit()
        .accessibilityElement(children: .combine)
        AdaptiveRow {
            AdaptiveFields(spacing: DesignTokens.spacingMd) {
                if schedule.status != .completed {
                    if canCreate {
                        ActionButton("Edit", minHeight: 44) { editing = .existing(schedule) }
                    }
                    ActionButton(schedule.status == .active ? "Pause" : "Resume", minHeight: 44) {
                        let status: Schedule.Status = schedule.status == .active ? .paused : .active
                        run {
                            let result: ScheduleSaved? = await model.update(
                                .setScheduleStatus(schedule, status))
                            if let result { saved(result) }
                        }
                    }
                }
            }
        } trailing: {
            ActionButton("Delete", role: .destructive, minHeight: 44) { deleting = schedule }
        }
        .buttonStyle(.borderless)
    }

    private func saved(_ result: ScheduleSaved) {
        if let index = schedules?.firstIndex(where: { $0.id == result.schedule.id }) {
            schedules?[index] = result.schedule
        } else {
            schedules?.insert(result.schedule, at: 0)
        }
        if result.materializedCount > 0 {
            model.announce(
                "Scheduled settlement saved · \(countOf(result.materializedCount, "payment")) recorded")
        }
    }

    private func run(_ work: @escaping () async -> Void) {
        isBusy = true
        Task {
            await work()
            isBusy = false
        }
    }
}

extension Schedule.Frequency {
    var label: String { rawValue.capitalized }
    var cadence: String {
        switch self {
        case .weekly: "Every week"
        case .fortnightly: "Every 2 weeks"
        case .monthly: "Every month"
        }
    }
}

extension Schedule {
    /// E.g. "Every month · Next 1 Jan 2027".
    var summary: String {
        var parts = [frequency.cadence]
        if status == .completed {
            parts.append("Ended \(LedgerDate(endDate ?? startDate).short)")
        } else {
            if let nextRunDate { parts.append("Next \(LedgerDate(nextRunDate).short)") }
            if let endDate { parts.append("Ends \(LedgerDate(endDate).short)") }
        }
        return parts.joined(separator: " · ")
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
            return "Note must be \(Self.maxNoteLength) characters or fewer."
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
                        "Records \(Money.format(minor, group.baseCurrency)) from \(group.name(of: from)) to \(group.name(of: to)) \(frequency.cadence.lowercased()) starting \(LedgerDate(start).short), regardless of current balance."
                    )
                }
            }
        }
    }

    /// In a group of two, choosing one person for both sides swaps them.
    private func memberPicker(
        _ label: String, _ selection: Binding<String>, other: Binding<String>
    ) -> some View {
        Picker(label, selection: selection) {
            ForEach(group.members) { Text($0.name).tag($0.userId) }
        }
        .onChange(of: selection.wrappedValue) { old, new in
            if new == other.wrappedValue, group.members.count == 2 { other.wrappedValue = old }
        }
    }
}
