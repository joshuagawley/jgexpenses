import Foundation

// What the core returns; see `core/app-core/src/workspace.rs`. Only fields the app shows are listed.

struct Workspace: Decodable, Equatable {
    var currentUser: UserProfile
    var auth: AuthState
    var groups: [Group]
    var totalPendingCount: Int
    var totalFailedCount: Int

    /// Every group's entries, newest first.
    var entries: [LedgerEntry] {
        groups.flatMap(\.entries).sorted { $0.isoDate > $1.isoDate }
    }

    /// What you owe and are owed per currency, never netted across people.
    var totals: [CurrencyTotals] {
        var byCurrency: [String: CurrencyTotals] = [:]
        for group in groups {
            for line in group.me?.breakdown ?? [] {
                var totals = byCurrency[group.baseCurrency] ?? CurrencyTotals(currency: group.baseCurrency)
                if line.direction == .credit { totals.owedMinor += line.amountMinor }
                if line.direction == .debt { totals.oweMinor += line.amountMinor }
                byCurrency[group.baseCurrency] = totals
            }
        }
        return byCurrency.values.sorted { $0.currency < $1.currency }
    }
}

struct CurrencyTotals: Equatable, Identifiable {
    let currency: String
    var owedMinor: Int64 = 0
    var oweMinor: Int64 = 0
    var id: String { currency }
}

struct UserProfile: Decodable, Equatable, Identifiable {
    var userId: String
    var displayName: String
    var email: String
    var needsDisplayName: Bool?
    var id: String { userId }
}

struct AuthState: Decodable, Equatable {
    enum Mode: String, Decodable { case oidc, dev, unauthenticated }
    var mode: Mode
    var neonAuthEnabled: Bool
    var allowDevAuth: Bool
    var devUsers: [UserProfile]
}

enum Impact: String, Decodable { case credit, debt, settled }

struct Group: Decodable, Equatable, Identifiable {
    var groupId: String
    var name: String
    var baseCurrency: String
    var pendingCount: Int
    var yourNetMinor: Int64
    var members: [Member]
    var entries: [LedgerEntry]
    var failedItems: [FailedItem]
    var id: String { groupId }
    var me: Member? { members.first(where: \.isMe) }
}

struct Member: Decodable, Equatable, Identifiable {
    var userId: String
    var name: String
    var isMe: Bool
    var netMinor: Int64
    var breakdown: [BreakdownLine]
    var id: String { userId }
}

struct BreakdownLine: Decodable, Equatable, Identifiable {
    var otherUserId: String
    var otherName: String
    var direction: Impact
    var amountMinor: Int64
    var id: String { otherUserId }
}

struct LedgerEntry: Decodable, Equatable, Identifiable {
    enum Kind: String, Decodable { case expense, settlement }
    var id: String
    var groupId: String
    var groupName: String
    var kind: Kind
    var isoDate: String
    var title: String
    var payerName: String
    var amountMinor: Int64
    var currency: String
    var baseCurrency: String
    var baseAmountMinor: Int64
    var fxIsEstimate: Bool
    var impactType: Impact
    var impactMinor: Int64
    var unsynced: Bool
    var shares: [Share]
    var note: String?
}

struct Share: Decodable, Equatable, Identifiable {
    var userId: String
    var name: String
    var amountMinor: Int64
    var id: String { userId }
}

struct FailedItem: Decodable, Equatable, Identifiable {
    var eventId: String
    var groupId: String
    var summary: String
    var reason: String
    var id: String { eventId }
}
