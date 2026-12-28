import Foundation

extension Group {
    /// Your simplified debts here, optionally only those with one person.
    func debts(with userId: String? = nil) -> [BreakdownLine] {
        (me?.breakdown ?? []).filter { userId == nil || $0.otherUserId == userId }
    }

    /// The payment that settles `amountMinor` of a debt.
    func payment(for line: BreakdownLine, amountMinor: Int64) -> Payment? {
        guard let me else { return nil }
        return line.direction == .debt
            ? Payment(fromUserId: me.userId, toUserId: line.otherUserId, amountMinor: amountMinor)
            : Payment(fromUserId: line.otherUserId, toUserId: me.userId, amountMinor: amountMinor)
    }

    /// Set while other members may see another balance than you do.
    var unsyncedWarning: String? {
        guard pendingCount > 0 else { return nil }
        let seen = Money.format(yourSyncedNetMinor, baseCurrency)
        return String(
            localized: "Other members may see \(seen) until \(pendingCount) unsynced changes sync.")
    }

    func name(of userId: String) -> String {
        members.first { $0.userId == userId }?.name ?? String(localized: "Former member")
    }
}

extension Member {
    /// The full name, marked when it is yours.
    var markedName: String { isMe ? String(localized: "\(fullName) (You)") : fullName }
}

enum InviteLink {
    /// The web app's page for joining with `code`, which opens this app where it is installed.
    static func url(code: String, origin: String) -> String { "\(origin)/join/\(code)" }

    /// The code in an invite link, or in the text itself.
    static func code(in text: String) -> String? {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        // Whatever the link was sent through may have added a query.
        let tail = text.range(of: "/join/").map { text[$0.upperBound...].prefix { !"/?#".contains($0) } } ?? text[...]
        let code = tail.prefix { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
        return code.isEmpty || code.count != tail.count ? nil : String(code)
    }
}

/// An invite link that was opened, kept until the user joins or declines.
struct PendingInvite: Identifiable, Equatable {
    let code: String
    var id: String { code }
}

enum SplitwiseMembers {
    /// Pairs each Splitwise name with a member: full names first, then first names, then the last
    /// unmatched pair. Unmatched names get nil.
    static func suggest(_ names: [String], _ members: [Member]) -> [String?] {
        func words(_ name: String) -> [String] {
            name.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
        }
        var result = [String?](repeating: nil, count: names.count)
        func free() -> [Member] { members.filter { !result.contains($0.userId) } }
        func assign(_ matches: ([String], [String]) -> Bool) {
            for (index, name) in names.enumerated() where result[index] == nil {
                let candidates = free().filter { matches(words(name), words($0.fullName)) }
                if candidates.count == 1 { result[index] = candidates[0].userId }
            }
        }
        assign { $0 == $1 }
        assign { $0.first != nil && $0.first == $1.first }
        let unmatched = result.indices.filter { result[$0] == nil }
        let left = free()
        if unmatched.count == 1, left.count == 1 { result[unmatched[0]] = left[0].userId }
        return result
    }
}
