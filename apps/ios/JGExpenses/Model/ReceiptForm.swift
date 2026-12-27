import Foundation

/// The line items of a receipt and who had each, with the shares that makes.
struct ReceiptForm {
    struct Item: Identifiable, Equatable {
        let id = UUID()
        var name: String
        var totalMinor: Int64
        var assignedTo: Set<String>
    }

    let entry: LedgerEntry
    let members: [Member]
    var items: [Item]
    var tax: String
    var tip: String
    var discount: String

    init(entry: LedgerEntry, members: [Member]) {
        self.entry = entry
        self.members = members
        let exponent = Money.exponent(entry.currency)
        func text(_ minor: Int64?) -> String {
            minor.map { $0 > 0 ? Money.input($0, exponent: exponent) : "" } ?? ""
        }
        items = (entry.receipt?.items ?? []).map {
            Item(name: $0.name, totalMinor: $0.totalMinor, assignedTo: Set($0.assignedTo))
        }
        tax = text(entry.receipt?.taxMinor)
        tip = text(entry.receipt?.tipMinor)
        discount = text(entry.receipt?.discountMinor)
    }

    var exponent: Int { Money.exponent(entry.currency) }

    /// Whether closing the form would lose anything entered since `opened`.
    func hasEdits(since opened: ReceiptForm) -> Bool {
        items != opened.items || [tax, tip, discount] != [opened.tax, opened.tip, opened.discount]
    }

    /// Adds an item that everyone had, if its name and price are valid.
    mutating func add(name: String, price: String) -> Bool {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !price.isEmpty, let minor = Money.parseOrZero(price, exponent: exponent)
        else { return false }
        items.append(Item(name: name, totalMinor: minor, assignedTo: Set(members.map(\.userId))))
        return true
    }

    struct Result: Equatable {
        /// In the expense's currency.
        var totalMinor: Int64
        /// In the group's currency, by person.
        var shares: [String: Int64]
        var split: ReceiptSplit
    }

    struct Problem: Error, Equatable { let message: String }

    /// The new total and shares, or what is stopping them.
    func result() -> Swift.Result<Result, Problem> {
        func problem(_ message: String) -> Swift.Result<Result, Problem> {
            .failure(Problem(message: message))
        }
        guard let taxMinor = Money.parseOrZero(tax, exponent: exponent),
            let tipMinor = Money.parseOrZero(tip, exponent: exponent),
            let discountMinor = Money.parseOrZero(discount, exponent: exponent)
        else { return problem(String(localized: "Tax, tip, and discount must be zero or positive.")) }
        if items.isEmpty { return problem(String(localized: "Add at least one receipt item.")) }
        if let item = items.first(where: \.assignedTo.isEmpty) {
            return problem(String(localized: "Assign “\(item.name)” to at least one person."))
        }
        let split = ReceiptSplit(
            groupId: entry.groupId, expenseId: entry.id,
            receiptId: entry.receipt?.receiptId ?? UUID().uuidString.lowercased(),
            merchant: entry.receipt?.merchant,
            items: items.map {
                ReceiptItem(name: $0.name, totalMinor: $0.totalMinor, assignedTo: $0.assignedTo.sorted())
            },
            taxMinor: taxMinor, tipMinor: tipMinor, discountMinor: discountMinor)
        guard let shares = Self.preview(split, paidBy: entry.payerId) else {
            return problem(String(localized: "Discount exceeds items plus tax and tip."))
        }
        let total = shares.values.reduce(0, +)
        guard let inBase = baseShares(total, shares) else {
            return problem(String(localized: "No exchange rate for \(entry.currency) → \(entry.baseCurrency)."))
        }
        return .success(Result(totalMinor: total, shares: inBase, split: split))
    }

    private func baseShares(_ total: Int64, _ shares: [String: Int64]) -> [String: Int64]? {
        if entry.currency == entry.baseCurrency { return shares }
        let converted = entry.fxRateValue.flatMap {
            try? previewFxConversion(
                amountMinor: total, currency: entry.currency, baseCurrency: entry.baseCurrency, rate: $0)
        }
        guard let base = total == entry.amountMinor ? entry.baseAmountMinor : converted else { return nil }
        let weights = shares.sorted { $0.key < $1.key }.map { Weight(userId: $0.key, weight: $0.value) }
        return ExpenseForm.preview(base, weights, entry.payerId)
    }

    private static func preview(_ split: ReceiptSplit, paidBy: String) -> [String: Int64]? {
        struct Input: Encodable {
            let items: [ReceiptItem], taxMinor: Int64, tipMinor: Int64, discountMinor: Int64, paidBy: String
        }
        let input = Input(
            items: split.items, taxMinor: split.taxMinor, tipMinor: split.tipMinor,
            discountMinor: split.discountMinor, paidBy: paidBy)
        // The core's ledger types keep Rust's names in JSON.
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        guard let json = try? encoder.encode(input),
            let result = try? previewReceiptSplitJson(inputJson: String(decoding: json, as: UTF8.self)),
            let shares = try? JSONDecoder().decode([ExactShare].self, from: Data(result.utf8))
        else { return nil }
        return Dictionary(shares.map { ($0.userId, $0.amountMinor) }, uniquingKeysWith: +)
    }
}
