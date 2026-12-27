import Foundation

enum Money {
    /// Decimal places the ledger uses, which differ from the system's for some currencies.
    static func exponent(_ currency: String) -> Int {
        (try? currencyExponent(currency: currency)).map(Int.init) ?? 2
    }

    /// The amount without its sign; labels and colour say which way it goes.
    static func format(_ minor: Int64, _ currency: String) -> String {
        let digits = exponent(currency)
        let major = Decimal(sign: .plus, exponent: -digits, significand: Decimal(minor.magnitude))
        return major.formatted(
            .currency(code: currency).precision(.fractionLength(digits))
                .locale(Locale(identifier: "en_GB")))
    }

    /// Minor units for a typed amount such as "16.40", or nil when it is not a valid one.
    static func parse(_ text: String, exponent: Int) -> Int64? {
        parse(text, exponent: exponent, orZero: false)
    }

    /// As `parse`, but zero and an empty field are allowed.
    static func parseOrZero(_ text: String, exponent: Int) -> Int64? {
        parse(text, exponent: exponent, orZero: true)
    }

    private static func parse(_ text: String, exponent: Int, orZero: Bool) -> Int64? {
        let trimmed = text.trimmingCharacters(in: .whitespaces)
        if orZero, trimmed.isEmpty { return 0 }
        let parts = trimmed.replacingOccurrences(of: ",", with: ".")
            .split(separator: ".", omittingEmptySubsequences: false)
        guard (1...2).contains(parts.count) else { return nil }
        let whole = parts[0]
        let fraction = parts.count == 2 ? parts[1] : ""
        guard !(whole.isEmpty && fraction.isEmpty), fraction.count <= exponent,
            (whole + fraction).allSatisfy({ $0.isASCII && $0.isNumber })
        else { return nil }
        let digits = whole + fraction + String(repeating: "0", count: exponent - fraction.count)
        guard let minor = Int64(digits), orZero || minor > 0 else { return nil }
        // The same limit as the web app: 1,000,000,000 major units.
        let limit = (0..<exponent).reduce(Int64(1_000_000_000)) { value, _ in value * 10 }
        return minor <= limit ? minor : nil
    }

    /// Text for an amount field, which `parse` reads back.
    static func input(_ minor: Int64, exponent: Int) -> String {
        guard exponent > 0 else { return String(minor) }
        let digits = String(minor)
        let padded = String(repeating: "0", count: max(0, exponent + 1 - digits.count)) + digits
        return "\(padded.dropLast(exponent)).\(padded.suffix(exponent))"
    }
}

/// Ledger dates are days, so they are read from the text rather than moved between time zones.
struct LedgerDate: Equatable {
    private static let months = [
        "January", "February", "March", "April", "May", "June", "July", "August", "September",
        "October", "November", "December",
    ]

    let day: String
    let month: String
    let monthYear: String

    init(_ isoDate: String) {
        let parts = isoDate.prefix(10).split(separator: "-")
        guard parts.count == 3, let month = Int(parts[1]), (1...12).contains(month) else {
            (day, self.month, monthYear) = ("--", "---", "Unknown")
            return
        }
        let name = Self.months[month - 1]
        day = String(parts[2])
        self.month = String(name.prefix(3))
        monthYear = "\(name) \(parts[0])"
    }
}

extension LedgerDate {
    /// E.g. "14 Dec 2026".
    var short: String { "\(day) \(month) \(monthYear.suffix(4))" }
}

extension Date {
    private static var gregorian: Calendar { Calendar(identifier: .gregorian) }

    /// `YYYY-MM-DD` in the user's time zone.
    var isoDay: String {
        let day = Self.gregorian.dateComponents([.year, .month, .day], from: self)
        return String(format: "%04d-%02d-%02d", day.year ?? 0, day.month ?? 0, day.day ?? 0)
    }

    /// Midday on the day that `isoDate` starts with, or now when it has none.
    init(isoDay isoDate: String) {
        let parts = isoDate.prefix(10).split(separator: "-").compactMap { Int($0) }
        let day = parts.count == 3
            ? DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12) : nil
        self = day.flatMap(Self.gregorian.date(from:)) ?? .now
    }
}

/// E.g. "1 expense" or "2 expenses".
func countOf(_ count: Int, _ noun: String) -> String { "\(count) \(noun)\(count == 1 ? "" : "s")" }

struct MonthSection: Equatable, Identifiable {
    let title: String
    var entries: [LedgerEntry]
    var id: String { title }

    /// Splits entries that are already sorted by date.
    static func sections(of entries: [LedgerEntry]) -> [MonthSection] {
        entries.reduce(into: []) { sections, entry in
            let title = LedgerDate(entry.isoDate).monthYear
            if sections.last?.title == title {
                sections[sections.count - 1].entries.append(entry)
            } else {
                sections.append(MonthSection(title: title, entries: [entry]))
            }
        }
    }
}

extension LedgerEntry {
    /// E.g. "Twins · You paid €10.00 (£8.55) · Est. rate".
    func detail(showingGroup: Bool) -> String {
        var parts = showingGroup ? [groupName] : []
        if kind == .settlement {
            if let note { parts.append(note) }
        } else {
            let paid = Money.format(amountMinor, currency)
            let converted =
                currency == baseCurrency ? "" : " (\(Money.format(baseAmountMinor, baseCurrency)))"
            parts.append("\(payerName) paid \(paid)\(converted)")
            if fxIsEstimate { parts.append("Est. rate") }
            if recurringExpenseId != nil { parts.append("Repeats") }
        }
        return parts.joined(separator: " · ")
    }
    /// E.g. "1 USD = £0.79", for entries in another currency than their group's.
    var rateLabel: String? {
        guard let fxRateValue else { return nil }
        let symbol = Money.format(0, baseCurrency).prefix { !$0.isNumber }
        return "1 \(currency) = \(symbol)\(fxRateValue)"
    }
}
