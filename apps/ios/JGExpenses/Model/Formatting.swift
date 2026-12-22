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
        let parts = text.trimmingCharacters(in: .whitespaces)
            .replacingOccurrences(of: ",", with: ".")
            .split(separator: ".", omittingEmptySubsequences: false)
        guard (1...2).contains(parts.count) else { return nil }
        let whole = parts[0]
        let fraction = parts.count == 2 ? parts[1] : ""
        guard !(whole.isEmpty && fraction.isEmpty), fraction.count <= exponent,
            (whole + fraction).allSatisfy({ $0.isASCII && $0.isNumber })
        else { return nil }
        let digits = whole + fraction + String(repeating: "0", count: exponent - fraction.count)
        guard let minor = Int64(digits), minor > 0 else { return nil }
        // The same limit as the web app: 1,000,000,000 major units.
        let limit = (0..<exponent).reduce(Int64(1_000_000_000)) { value, _ in value * 10 }
        return minor <= limit ? minor : nil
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
        }
        return parts.joined(separator: " · ")
    }
}
