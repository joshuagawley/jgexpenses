import Foundation

enum Money {
    /// Decimal places the ledger uses, which differ from the system's for some currencies.
    static func exponent(_ currency: String) -> Int {
        (try? currencyExponent(currency: currency)).map(Int.init) ?? 2
    }

    /// The amount without its sign; labels and colour say which way it goes.
    static func format(_ minor: Int64, _ currency: String, locale: Locale = .current) -> String {
        let digits = exponent(currency)
        let major = Decimal(sign: .plus, exponent: -digits, significand: Decimal(minor.magnitude))
        return major.formatted(
            .currency(code: currency).precision(.fractionLength(digits)).locale(locale))
    }

    /// What one unit of another currency is worth, with every decimal place of `rate`.
    static func formatRate(_ rate: String, _ currency: String, locale: Locale = .current) -> String {
        guard let value = Decimal(string: rate, locale: Locale(identifier: "en_US_POSIX")) else { return rate }
        let digits = rate.split(separator: ".").dropFirst().first?.count ?? 0
        return value.formatted(
            .currency(code: currency).precision(.fractionLength(digits)).locale(locale))
    }

    /// Minor units for a typed amount such as "16.40" or "16,40", or nil when it is not a valid one.
    /// Both separators work everywhere, as keyboards do not always offer the region's own.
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
    static func input(_ minor: Int64, exponent: Int, locale: Locale = .current) -> String {
        guard exponent > 0 else { return String(minor) }
        let digits = String(minor)
        let padded = String(repeating: "0", count: max(0, exponent + 1 - digits.count)) + digits
        // `parse` reads only these two.
        let separator = locale.decimalSeparator == "," ? "," : "."
        return "\(padded.dropLast(exponent))\(separator)\(padded.suffix(exponent))"
    }
}

/// Ledger dates are days, so they are read from the text rather than moved between time zones.
struct LedgerDate {
    private static let iso = Date.ISO8601FormatStyle(timeZone: .gmt).year().month().day()

    private let date: Date?
    private let styles: Styles

    init(_ isoDate: String, locale: Locale? = nil) {
        date = try? Self.iso.parse(String(isoDate.prefix(10)))
        styles = locale.map(Styles.init) ?? .current
    }

    /// "04" and "Sep", for showing one above the other. Side by side, use `dayMonth`.
    var day: String { date?.formatted(styles.day) ?? "--" }
    var month: String { date?.formatted(styles.month) ?? "---" }

    /// E.g. "4 Sep", in the region's order.
    var dayMonth: String { text(styles.dayMonth) }
    /// E.g. "September 2026".
    var monthYear: String { text(styles.monthYear) }
    /// E.g. "4 Sep 2026".
    var short: String { text(styles.short) }
    /// E.g. "4 September 2026".
    var long: String { text(styles.long) }

    /// The day of the month, for text that builds a sentence around it.
    var dayOfMonth: Int? {
        date.map { Styles.calendar.component(.day, from: $0) }
    }

    private func text(_ style: Date.FormatStyle) -> String {
        date?.formatted(style) ?? String(localized: "Unknown")
    }

    private struct Styles {
        /// iOS restarts the app when the region changes.
        static let current = Styles(.current)

        /// Ledger days are Gregorian, whatever calendar the user prefers.
        static let calendar = {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = .gmt
            return calendar
        }()

        let day: Date.VerbatimFormatStyle
        let month: Date.FormatStyle
        let dayMonth: Date.FormatStyle
        let monthYear: Date.FormatStyle
        let short: Date.FormatStyle
        let long: Date.FormatStyle

        init(_ locale: Locale) {
            let style = Date.FormatStyle(locale: locale, calendar: Self.calendar, timeZone: .gmt)
            day = Date.VerbatimFormatStyle(
                format: "\(day: .twoDigits)", locale: locale, timeZone: .gmt, calendar: Self.calendar)
            month = style.month(.abbreviated)
            dayMonth = style.day().month(.abbreviated)
            monthYear = style.month(.wide).year()
            short = style.day().month(.abbreviated).year()
            long = style.day().month(.wide).year()
        }
    }
}

extension Date {
    /// Reads and writes days in the user's time zone, which may change while the app is open.
    private static var iso: ISO8601FormatStyle {
        ISO8601FormatStyle(timeZone: .current).year().month().day()
    }

    /// `YYYY-MM-DD` in the user's time zone.
    var isoDay: String { formatted(Self.iso) }

    /// Midday on the day that `isoDate` starts with, or now when it has none.
    init(isoDay isoDate: String) {
        let midnight = try? Self.iso.parse(String(isoDate.prefix(10)))
        self = midnight?.addingTimeInterval(12 * 60 * 60) ?? .now
    }
}

/// E.g. "1 expense" or "2 expenses".
enum Count {
    static func expenses(_ count: Int) -> String { String(localized: "\(count) expenses") }
    static func payments(_ count: Int) -> String { String(localized: "\(count) payments") }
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
            var paid = Money.format(amountMinor, currency)
            if currency != baseCurrency { paid += " (\(Money.format(baseAmountMinor, baseCurrency)))" }
            parts.append(
                payerIsMe
                    ? String(localized: "You paid \(paid)") : String(localized: "\(payerName) paid \(paid)"))
            if fxIsEstimate { parts.append(String(localized: "Est. rate")) }
            if recurringExpenseId != nil { parts.append(String(localized: "Repeats")) }
        }
        return parts.joined(separator: " · ")
    }
    /// E.g. "1 USD = £0.79", for entries in another currency than their group's.
    var rateLabel: String? {
        guard let fxRateValue else { return nil }
        return "1 \(currency) = \(Money.formatRate(fxRateValue, baseCurrency))"
    }
}
