import Foundation

extension Schedule.Frequency {
    var label: String {
        switch self {
        case .weekly: String(localized: "Weekly")
        case .fortnightly: String(localized: "Fortnightly")
        case .monthly: String(localized: "Monthly")
        }
    }

    var cadence: String {
        switch self {
        case .weekly: String(localized: "Every week")
        case .fortnightly: String(localized: "Every 2 weeks")
        case .monthly: String(localized: "Every month")
        }
    }

    /// E.g. "Repeats on day 31 of each month, or the last day of shorter months."
    func hint(from start: String) -> String {
        let weekday = Date(isoDay: start).formatted(
            .dateTime.weekday(.wide).locale(Locale(identifier: "en_GB")))
        switch self {
        case .weekly: return String(localized: "Repeats every \(weekday).")
        case .fortnightly: return String(localized: "Repeats every second \(weekday).")
        case .monthly:
            let day = Int(LedgerDate(start).day) ?? 1
            return day > 28
                ? String(localized: "Repeats on day \(day) of each month, or the last day of shorter months.")
                : String(localized: "Repeats on day \(day) of each month.")
        }
    }

    /// What a scheduled settlement will do. Whole sentences, as word order differs by language.
    func settlementPreview(amount: String, from: String, to: String, start: String) -> String {
        switch self {
        case .weekly:
            String(
                localized:
                    "Records \(amount) from \(from) to \(to) every week starting \(start), regardless of current balance."
            )
        case .fortnightly:
            String(
                localized:
                    "Records \(amount) from \(from) to \(to) every 2 weeks starting \(start), regardless of current balance."
            )
        case .monthly:
            String(
                localized:
                    "Records \(amount) from \(from) to \(to) every month starting \(start), regardless of current balance."
            )
        }
    }
}

extension Schedule.Status {
    var label: String {
        switch self {
        case .active: String(localized: "Active")
        case .paused: String(localized: "Paused")
        case .completed: String(localized: "Completed")
        }
    }
}

/// When a schedule records something, whatever that is.
protocol Recurring {
    var frequency: Schedule.Frequency { get }
    var startDate: String { get }
    var endDate: String? { get }
    var nextRunDate: String? { get }
    var status: Schedule.Status { get }
}

extension Recurring {
    /// E.g. "Every month · Next 1 Jan 2027".
    var timing: String {
        var parts = [frequency.cadence]
        if status == .completed {
            parts.append(String(localized: "Ended \(LedgerDate(endDate ?? startDate).short)"))
        } else {
            if let nextRunDate { parts.append(String(localized: "Next \(LedgerDate(nextRunDate).short)")) }
            if let endDate { parts.append(String(localized: "Ends \(LedgerDate(endDate).short)")) }
        }
        return parts.joined(separator: " · ")
    }
}

extension Schedule: Recurring {}

extension RecurringExpense: Recurring {
    var summary: String {
        waitingForRate
            ? [frequency.cadence, String(localized: "Waiting for an exchange rate")].joined(separator: " · ")
            : timing
    }
}

extension RecurringSaved {
    /// E.g. "Repeating expense saved · 1 expense recorded".
    var announcement: String {
        var parts = [String(localized: "Repeating expense saved")]
        if materializedCount > 0 {
            parts.append(String(localized: "\(materializedCount) expenses recorded"))
        }
        if recurringExpense.waitingForRate {
            parts.append(String(localized: "waiting for an exchange rate"))
        } else if materializedCount == 0, let next = recurringExpense.nextRunDate {
            parts.append(String(localized: "next on \(LedgerDate(next).short)"))
        }
        return parts.joined(separator: " · ")
    }
}

extension ScheduleSaved {
    /// E.g. "Scheduled settlement saved · 1 payment recorded".
    var announcement: String {
        String(localized: "Scheduled settlement saved · \(materializedCount) payments recorded")
    }
}
