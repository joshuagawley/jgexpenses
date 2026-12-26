import Foundation

/// Conditions on the ledger entries shown, in the shape the core reads.
struct LedgerFilter: Encodable, Equatable {
    var text = ""
    var memberId: String?
    /// First and last day to include, as `YYYY-MM-DD`.
    var from: String?
    var to: String?
    var kind: LedgerEntry.Kind?
    var currency: String?

    var hasText: Bool { !text.allSatisfy(\.isWhitespace) }

    /// How many conditions are set besides the search text.
    var conditionCount: Int {
        [memberId, from, to, kind?.rawValue, currency].count { $0 != nil }
    }

    var isActive: Bool { hasText || conditionCount > 0 }

    /// The entries that match. The core decides, so every client finds the same ones.
    func matches(in entries: [LedgerEntry]) -> [LedgerEntry] {
        guard isActive else { return entries }
        let encoder = JSONEncoder()
        guard let ledger = try? encoder.encode(entries), let filter = try? encoder.encode(self),
            let ids = try? filterLedger(
                entries: String(decoding: ledger, as: UTF8.self),
                filter: String(decoding: filter, as: UTF8.self))
        else { return [] }
        let found = Set(ids)
        return entries.filter { found.contains($0.id) }
    }
}

extension [Group] {
    /// Everyone in the groups, once each, with you first.
    var people: [Member] {
        var seen = Set<String>()
        return flatMap(\.members).filter { seen.insert($0.userId).inserted }
            .sorted { $0.isMe != $1.isMe ? $0.isMe : $0.name < $1.name }
    }
}

extension [LedgerEntry] {
    var currencies: [String] { Set(map(\.currency)).sorted() }
}
