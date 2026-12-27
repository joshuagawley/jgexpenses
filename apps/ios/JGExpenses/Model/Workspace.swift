import Foundation

// What the core returns; see `core/app-core/src/workspace.rs`. Only fields the app shows are listed.

struct Workspace: Decodable, Equatable {
    var currentUser: UserProfile
    var auth: AuthState
    var groups: [Group]
    var bankInbox: [BankTransaction]
    var totalPendingCount: Int
    var totalFailedCount: Int
    /// Groups whose saved copy on this device could not be read.
    var unreadableGroupIds: [String]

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

enum Impact: String, Codable { case credit, debt, settled }

struct Group: Decodable, Equatable, Identifiable {
    var groupId: String
    var name: String
    var baseCurrency: String
    /// Latest cached rates into the base currency, by currency.
    var fxRates: [String: String]
    var pendingCount: Int
    var yourNetMinor: Int64
    /// Your balance as other members see it, without unsynced changes.
    var yourSyncedNetMinor: Int64
    var members: [Member]
    var entries: [LedgerEntry]
    var failedItems: [FailedItem]
    var activeScheduledCount: Int
    var activeRecurringCount: Int
    var id: String { groupId }
    var me: Member? { members.first(where: \.isMe) }
}

struct Member: Decodable, Equatable, Identifiable {
    var userId: String
    var name: String
    var fullName: String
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

struct LedgerEntry: Codable, Equatable, Identifiable {
    enum Kind: String, Codable { case expense, settlement }
    var id: String
    var groupId: String
    var groupName: String
    var kind: Kind
    var isoDate: String
    var title: String
    var payerId: String
    var payerName: String
    var payerIsMe: Bool
    /// Who a settlement went to.
    var payeeId: String?
    var amountMinor: Int64
    var currency: String
    var baseCurrency: String
    var baseAmountMinor: Int64
    /// Rate into the base currency, for entries in another one.
    var fxRateValue: String?
    var fxIsEstimate: Bool
    var impactType: Impact
    var impactMinor: Int64
    var unsynced: Bool
    /// Offline edits by two people were merged into this entry.
    var concurrentEditFlagged: Bool
    var shares: [Share]
    var receipt: Receipt?
    var note: String?
    var scheduledSettlementId: String?
    /// The repeating expense that recorded this one.
    var recurringExpenseId: String?
}

struct Share: Codable, Equatable, Identifiable {
    var userId: String
    var name: String
    var amountMinor: Int64
    var id: String { userId }
}

struct FailedItem: Decodable, Equatable, Identifiable {
    var eventId: String
    var groupId: String
    var groupName: String
    var summary: String
    /// Missing when a bug caused it, or when an older version saved it.
    var problem: CodedProblem?
    var id: String { eventId }
    var reason: String {
        problem?.known?.text ?? String(localized: "The server did not accept this change.")
    }
}

struct Receipt: Codable, Equatable {
    var receiptId: String
    var merchant: String?
    var items: [ReceiptItem]
    var taxMinor: Int64
    var tipMinor: Int64
    var discountMinor: Int64
    var needsReview: Bool
}

struct ReceiptItem: Codable, Equatable {
    var name: String
    var totalMinor: Int64
    var assignedTo: [String]
}

struct BankTransaction: Decodable, Equatable, Identifiable {
    var id: String
    var isoDate: String
    var merchant: String
    var bank: String
    var amountMinor: Int64
    var currency: String
}

struct Schedule: Decodable, Equatable, Identifiable {
    enum Frequency: String, Codable, CaseIterable { case weekly, fortnightly, monthly }
    enum Status: String, Decodable { case active, paused, completed }
    var id: String
    var groupId: String
    var fromUser: String
    var toUser: String
    var baseAmountMinor: Int64
    var note: String?
    var frequency: Frequency
    var startDate: String
    var endDate: String?
    var nextRunDate: String?
    var status: Status
}

struct RecurringExpense: Decodable, Equatable, Identifiable {
    var id: String
    var groupId: String
    var description: String
    var paidBy: String
    var amountMinor: Int64
    var currency: String
    var split: SplitSpec
    var frequency: Schedule.Frequency
    var startDate: String
    var endDate: String?
    var nextRunDate: String?
    var status: Schedule.Status
    /// An expense is due, but its day has no exchange rate yet.
    var waitingForRate: Bool
}

struct Invite: Decodable, Equatable, Identifiable {
    var code: String
    var expiresAt: String
    var useCount: Int
    var id: String { code }
}

struct ReceiptImage: Decodable, Equatable {
    var contentType: String
    var dataBase64: String
}

/// What importing a Splitwise export would add, in the group's base currency.
struct SplitwisePreview: Decodable, Equatable {
    var members: [String]
    var netMinor: [Int64]
    var expenses: Int
    var settlements: Int
    var noEffect: Int
    var alreadyRecorded: Int

    private enum CodingKeys: String, CodingKey {
        case members, expenses, settlements
        case netMinor = "net_minor", noEffect = "no_effect", alreadyRecorded = "already_recorded"
    }
}

// MARK: Results that carry the changed workspace

protocol WorkspaceResult: Decodable {
    var workspace: Workspace { get }
}

struct InGroup: WorkspaceResult {
    var workspace: Workspace
    var groupId: String
}

struct MemberRemoved: WorkspaceResult {
    var workspace: Workspace
    var removedSelf: Bool
    var groupDeleted: Bool
}

struct StatementImported: WorkspaceResult {
    var workspace: Workspace
    var bankName: String
    var importedCount: Int
    var duplicateCount: Int
    var skippedCount: Int
}

struct SplitwiseImported: WorkspaceResult {
    struct Summary: Decodable {
        var expenses: Int
        var settlements: Int
        var alreadyRecorded: Int
        private enum CodingKeys: String, CodingKey {
            case expenses, settlements, alreadyRecorded = "already_recorded"
        }
    }
    var workspace: Workspace
    var summary: Summary
}

struct ScheduleSaved: WorkspaceResult {
    var workspace: Workspace
    var schedule: Schedule
    var materializedCount: Int
}

struct RecurringSaved: WorkspaceResult {
    var workspace: Workspace
    var recurringExpense: RecurringExpense
    var materializedCount: Int
}

struct ScheduleDeleted: WorkspaceResult {
    var workspace: Workspace
}
