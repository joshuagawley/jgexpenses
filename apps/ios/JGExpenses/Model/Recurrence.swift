import Foundation

extension Schedule.Frequency {
    var label: String { rawValue.capitalized }
    var cadence: String {
        switch self {
        case .weekly: "Every week"
        case .fortnightly: "Every 2 weeks"
        case .monthly: "Every month"
        }
    }

    /// E.g. "Repeats on day 31 of each month, or the last day of shorter months".
    func hint(from start: String) -> String {
        let weekday = Date(isoDay: start).formatted(
            .dateTime.weekday(.wide).locale(Locale(identifier: "en_GB")))
        switch self {
        case .weekly: return "Repeats every \(weekday)"
        case .fortnightly: return "Repeats every second \(weekday)"
        case .monthly:
            let day = Int(LedgerDate(start).day) ?? 1
            let shorter = day > 28 ? ", or the last day of shorter months" : ""
            return "Repeats on day \(day) of each month\(shorter)"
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
            parts.append("Ended \(LedgerDate(endDate ?? startDate).short)")
        } else {
            if let nextRunDate { parts.append("Next \(LedgerDate(nextRunDate).short)") }
            if let endDate { parts.append("Ends \(LedgerDate(endDate).short)") }
        }
        return parts.joined(separator: " · ")
    }
}

extension Schedule: Recurring {}

extension RecurringExpense: Recurring {
    var summary: String {
        waitingForRate ? "\(frequency.cadence) · Waiting for an exchange rate" : timing
    }
}

extension RecurringSaved {
    /// E.g. "Repeating expense saved · 1 expense recorded".
    var announcement: String {
        var parts = ["Repeating expense saved"]
        if materializedCount > 0 { parts.append("\(countOf(materializedCount, "expense")) recorded") }
        if recurringExpense.waitingForRate {
            parts.append("waiting for an exchange rate")
        } else if materializedCount == 0, let next = recurringExpense.nextRunDate {
            parts.append("next on \(LedgerDate(next).short)")
        }
        return parts.joined(separator: " · ")
    }
}
