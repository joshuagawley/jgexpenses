import Foundation

enum SplitMode: String, CaseIterable, Identifiable {
    case equal, exact, shares, percent
    var id: Self { self }
    var label: String {
        switch self {
        case .equal: "Equal"
        case .exact: "Exact"
        case .shares: "Shares"
        case .percent: "%"
        }
    }
}

/// Someone an expense can be split with or paid by.
struct Person: Equatable, Identifiable {
    var id: String
    var name: String
}

/// The fields of a new or edited expense. The core does the sums; see `apps/web/src/state/expenseFormMath.ts`.
struct ExpenseForm: Equatable {
    /// European Central Bank rates start here.
    private static let firstRateDate = "1999-01-04"
    private static let maxShares: Int64 = 1000

    private(set) var group: Group
    let entry: LedgerEntry?
    let bank: BankTransaction?
    /// The group's members, and anyone who has left but is part of the expense being edited.
    private(set) var people: [Person]

    var title = ""
    var amount = ""
    var currency: String
    /// `YYYY-MM-DD`.
    var day = Date.now.isoDay
    var paidBy: String
    var mode = SplitMode.equal
    var included: Set<String>
    // Text typed for each person, by their id.
    var exact: [String: String] = [:]
    var shares: [String: String]
    var percents: [String: String]
    var dayRate: DayRate?

    init(group: Group, entry: LedgerEntry? = nil, bank: BankTransaction? = nil) {
        self.group = group
        self.entry = entry
        self.bank = bank
        var people = group.members.map { Person(id: $0.userId, name: $0.name) }
        if let entry {
            let involved =
                entry.shares.map { Person(id: $0.userId, name: $0.name) }
                + [Person(id: entry.payerId, name: entry.payerName)]
            for person in involved where !people.contains(where: { $0.id == person.id }) {
                people.append(person)
            }
        }
        self.people = people
        let ids = people.map(\.id)
        currency = entry?.currency ?? bank?.currency ?? group.baseCurrency
        paidBy = entry?.payerId ?? group.me?.userId ?? ""
        included = Set(ids)
        shares = Dictionary(uniqueKeysWithValues: ids.map { ($0, "1") })
        let base = 10000 / max(ids.count, 1)
        let remainder = 10000 - base * ids.count
        percents = Dictionary(
            uniqueKeysWithValues: ids.enumerated().map { index, id in
                (id, Self.percentText(Int64(base + (index == 0 ? remainder : 0))))
            })

        if let bank {
            title = bank.merchant
            amount = Money.input(bank.amountMinor, exponent: Money.exponent(bank.currency))
            day = String(bank.isoDate.prefix(10))
        }
        if let entry {
            title = entry.title
            amount = Money.input(entry.amountMinor, exponent: Money.exponent(entry.currency))
            day = String(entry.isoDate.prefix(10))
            let current = Dictionary(
                entry.shares.map { ($0.userId, $0.amountMinor) }, uniquingKeysWith: +)
            for id in ids {
                exact[id] = Money.input(current[id] ?? 0, exponent: baseExponent)
                if current[id] == nil { shares[id] = "0" }
            }
            let equal = Self.preview(
                entry.baseAmountMinor, current.keys.sorted().map { Weight(userId: $0, weight: 1) },
                entry.payerId)
            if !current.isEmpty, equal == current {
                included = Set(current.keys)
            } else {
                mode = .exact
            }
        }
    }

    /// Whether anything was entered. The day's rate arrives on its own.
    func hasEdits(since opened: Self) -> Bool {
        var entered = self
        entered.dayRate = opened.dayRate
        return entered != opened
    }

    /// Adds whoever has joined while the form was open. A new expense split between everyone
    /// includes them too.
    mutating func groupChanged(to fresh: Group) {
        let includesEveryone = entry == nil && included.count == people.count
        for member in fresh.members where !people.contains(where: { $0.id == member.userId }) {
            people.append(Person(id: member.userId, name: member.name))
            if includesEveryone { included.insert(member.userId) }
            shares[member.userId] = entry == nil ? "1" : "0"
            percents[member.userId] = "0"
        }
        group = fresh
    }

    var exponent: Int { Money.exponent(currency) }
    var baseExponent: Int { Money.exponent(group.baseCurrency) }
    var amountMinor: Int64? { Money.parse(amount, exponent: exponent) }
    var trimmedTitle: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// The group's currency first, then the expense's own, common ones and the rest.
    var currencies: [String] {
        let source = entry?.currency ?? bank?.currency
        let common = ["GBP", "EUR", "USD"].filter { group.fxRates[$0] != nil }
        let all = [group.baseCurrency] + [source].compactMap(\.self) + common + group.fxRates.keys.sorted()
        return all.reduce(into: []) { if !$0.contains($1) { $0.append($1) } }
    }

    // MARK: Exchange

    /// The day and currency to look an official rate up for, when the expense needs one.
    var rateQuery: RateQuery? {
        currency == group.baseCurrency || day < Self.firstRateDate
            ? nil : RateQuery(from: currency, to: group.baseCurrency, date: day)
    }

    struct RateQuery: Hashable { let from: String, to: String, date: String }

    /// The day's rate if it is for this currency and date.
    private var fittingDayRate: DayRate? {
        guard let dayRate,
            RateQuery(from: dayRate.from, to: dayRate.to, date: dayRate.date) == rateQuery
        else { return nil }
        return dayRate
    }

    /// Whether an edit leaves the amount and date alone, so the expense keeps its total.
    private var keepsTotal: Bool {
        guard let entry else { return false }
        return entry.currency == currency && entry.amountMinor == amountMinor
            && entry.isoDate.prefix(10) == day
    }

    /// The total in the group's currency, or nil without a usable amount or rate. Mirrors the core:
    /// the day's rate, else the one the expense already has, else the latest cached one.
    var baseMinor: Int64? {
        guard let amountMinor else { return nil }
        if keepsTotal { return entry?.baseAmountMinor }
        if currency == group.baseCurrency { return amountMinor }
        let existing = entry?.currency == currency ? entry?.fxRateValue : nil
        guard let rate = fittingDayRate?.rate ?? existing ?? group.fxRates[currency] else { return nil }
        return try? previewFxConversion(
            amountMinor: amountMinor, currency: currency, baseCurrency: group.baseCurrency, rate: rate)
    }

    /// E.g. "≈ £12.40 in group currency · ECB rate for 4 Dec", for foreign amounts.
    var conversionNote: String? {
        guard currency != group.baseCurrency, amountMinor != nil else { return nil }
        guard let baseMinor else {
            return "No cached exchange rate for \(currency) → \(group.baseCurrency)."
        }
        var note = "≈ \(Money.format(baseMinor, group.baseCurrency)) in group currency"
        if !keepsTotal {
            let date = fittingDayRate.map { LedgerDate($0.rateDate) }
            note += date.map { " · ECB rate for \($0.day) \($0.month)" } ?? " · estimated rate"
        }
        return note
    }

    // MARK: Split

    struct Split: Equatable {
        /// Missing while the split is not valid; `problem` says why.
        var spec: SplitSpec?
        var problem: String?
        /// Each person's share, once there is a total to divide.
        var amounts: [String: Int64] = [:]
    }

    var split: Split {
        switch mode {
        case .equal: equalSplit
        case .exact: exactSplit
        case .shares: sharesSplit
        case .percent: percentSplit
        }
    }

    private var equalSplit: Split {
        let participants = people.map(\.id).filter(included.contains)
        guard !participants.isEmpty else {
            return Split(problem: "Select at least one person to split with.")
        }
        let weights = participants.map { Weight(userId: $0, weight: 1) }
        return Split(spec: .equal(participants), amounts: amounts(weights))
    }

    private var exactSplit: Split {
        guard let entered = numbers(exact, exponent: baseExponent) else {
            return Split(problem: "Exact shares must be zero or positive.")
        }
        let amounts = Dictionary(uniqueKeysWithValues: entered.map { ($0.userId, $0.weight) })
        guard !entered.isEmpty else { return Split(problem: "Enter at least one share.") }
        let left = (baseMinor ?? 0) - amounts.values.reduce(0, +)
        if baseMinor != nil, left != 0 {
            let difference = Money.format(left, group.baseCurrency)
            let problem = left > 0 ? "\(difference) left to assign." : "\(difference) over total."
            return Split(problem: problem, amounts: amounts)
        }
        let shares = entered.map { ExactShare(userId: $0.userId, amountMinor: $0.weight) }
        return Split(spec: .exact(shares), amounts: amounts)
    }

    private var sharesSplit: Split {
        guard let weights = numbers(shares, exponent: 0), weights.allSatisfy({ $0.weight <= Self.maxShares })
        else { return Split(problem: "Shares must be whole numbers from 0 to \(Self.maxShares).") }
        guard !weights.isEmpty else {
            return Split(problem: "Give at least one person 1 or more shares.")
        }
        return Split(spec: .weighted(weights), amounts: amounts(weights))
    }

    /// Weights are hundredths of a percent.
    private var percentSplit: Split {
        guard let weights = numbers(percents, exponent: 2) else {
            return Split(problem: "Percentages must be zero or positive, with at most 2 decimals.")
        }
        let left = 10000 - weights.reduce(0) { $0 + $1.weight }
        guard left == 0 else {
            let difference = Self.percentText(abs(left))
            return Split(
                problem: left > 0 ? "\(difference)% left to reach 100%." : "\(difference)% over 100%.",
                amounts: amounts(weights))
        }
        return Split(spec: .weighted(weights), amounts: amounts(weights))
    }

    /// Everyone's typed number, without zeros, or nil when one is not valid.
    private func numbers(_ fields: [String: String], exponent: Int) -> [Weight]? {
        var weights: [Weight] = []
        for person in people {
            guard let number = Money.parseOrZero(fields[person.id] ?? "", exponent: exponent) else {
                return nil
            }
            if number > 0 { weights.append(Weight(userId: person.id, weight: number)) }
        }
        return weights
    }

    private func amounts(_ weights: [Weight]) -> [String: Int64] {
        baseMinor.map { Self.preview($0, weights, paidBy) } ?? [:]
    }

    /// `total` divided by the core, which gives odd pennies to whoever paid.
    static func preview(_ total: Int64, _ weights: [Weight], _ paidBy: String) -> [String: Int64] {
        guard let json = try? JSONEncoder().encode(weights),
            let result = try? previewWeightedSplitJson(
                totalMinor: total, weightsJson: String(decoding: json, as: UTF8.self), paidBy: paidBy),
            let shares = try? JSONDecoder().decode([ExactShare].self, from: Data(result.utf8))
        else { return [:] }
        return Dictionary(shares.map { ($0.userId, $0.amountMinor) }, uniquingKeysWith: +)
    }

    /// "33.34", or "50" for whole percentages.
    private static func percentText(_ hundredths: Int64) -> String {
        hundredths % 100 == 0 ? String(hundredths / 100) : Money.input(hundredths, exponent: 2)
    }

    // MARK: Saving

    /// What to save, or nil while something is missing or wrong.
    var input: ExpenseInput? {
        guard !trimmedTitle.isEmpty, let amountMinor, baseMinor != nil, let spec = split.spec else {
            return nil
        }
        return ExpenseInput(
            groupId: group.id, expenseId: entry?.id, bankId: bank?.id, paidBy: paidBy,
            description: trimmedTitle, amountMinor: amountMinor, currency: currency, occurredOn: day,
            dayRate: keepsTotal ? nil : fittingDayRate, split: spec)
    }
}
