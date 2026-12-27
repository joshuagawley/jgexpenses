import Foundation

/// A request to the core; see `core/app-core/src/operation.rs`.
struct Operation: Encodable {
    private enum Key: CodingKey { case op }

    private let name: String
    private let purpose: String
    private let fields: any Encodable

    /// `purpose` completes "Could not …", for when the operation fails.
    private init(_ name: String, to purpose: String, _ fields: any Encodable = [String: String]()) {
        self.name = name
        self.purpose = purpose
        self.fields = fields
    }

    var failureTitle: String { "Could not \(purpose)" }

    func encode(to encoder: any Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        try json.encode(name, forKey: .op)
        try fields.encode(to: encoder)
    }

    // MARK: Workspace and account

    static var loadWorkspace: Self { Self("loadWorkspace", to: "open your saved expenses") }
    static var syncAllGroups: Self { Self("syncAllGroups", to: "sync") }
    static var refreshWorkspace: Self { Self("refreshWorkspace", to: "refresh") }
    static var signOut: Self { Self("signOut", to: "sign out") }
    static var exportAccountData: Self { Self("exportAccountData", to: "export your data") }
    static var deleteAccount: Self { Self("deleteAccount", to: "delete your account") }

    static func dismissFailedSync(groupId: String, eventId: String) -> Self {
        Self("dismissFailedSync", to: "dismiss the change", ["groupId": groupId, "eventId": eventId])
    }
    static func switchDevUser(userId: String) -> Self {
        Self("switchDevUser", to: "switch persona", ["userId": userId])
    }
    static func sendEmailOtp(email: String) -> Self {
        Self("sendEmailOtp", to: "send the code", ["email": email])
    }
    static func verifyEmailOtp(email: String, otp: String) -> Self {
        Self("verifyEmailOtp", to: "sign in", ["email": email, "otp": otp])
    }
    static func updateDisplayName(_ name: String) -> Self {
        Self("updateDisplayName", to: "save your name", ["displayName": name])
    }

    // MARK: Ledger

    static func saveExpense(_ expense: ExpenseInput) -> Self {
        Self(
            expense.expenseId == nil ? "recordExpense" : "updateExpense", to: "save the expense", expense)
    }
    static func recordSettlement(groupId: String, payments: [Payment]) -> Self {
        struct Fields: Encodable { let groupId: String, payments: [Payment] }
        return Self(
            "recordSettlement", to: "record the payment", Fields(groupId: groupId, payments: payments))
    }
    static func updateSettlement(_ entry: LedgerEntry, amountMinor: Int64) -> Self {
        struct Fields: Encodable { let groupId: String, settlementId: String, amountMinor: Int64 }
        return Self(
            "updateSettlement", to: "save the payment",
            Fields(groupId: entry.groupId, settlementId: entry.id, amountMinor: amountMinor))
    }
    static func deleteEntry(_ entry: LedgerEntry) -> Self {
        entry.kind == .expense
            ? Self(
                "deleteExpense", to: "delete the expense", ["groupId": entry.groupId, "expenseId": entry.id])
            : Self(
                "deleteSettlement", to: "delete the payment", ["groupId": entry.groupId, "settlementId": entry.id])
    }
    static func loadDayRate(from: String, to: String, date: String) -> Self {
        Self("loadDayRate", to: "load the exchange rate", ["from": from, "to": to, "date": date])
    }

    // MARK: Receipts

    static func uploadReceipt(_ entry: LedgerEntry, file: UploadFile) -> Self {
        Self(
            "uploadReceipt", to: "upload the receipt",
            [
                "groupId": entry.groupId, "expenseId": entry.id, "fileName": file.name,
                "mimeType": file.mimeType, "dataBase64": file.data.base64EncodedString(),
            ])
    }
    static func reparseReceipt(groupId: String, receiptId: String) -> Self {
        Self("reparseReceipt", to: "read the receipt", ["groupId": groupId, "receiptId": receiptId])
    }
    static func loadReceiptImage(groupId: String, receiptId: String) -> Self {
        Self("loadReceiptImage", to: "load the receipt", ["groupId": groupId, "receiptId": receiptId])
    }
    static func applyReceiptSplit(_ split: ReceiptSplit) -> Self {
        Self("applyReceiptSplit", to: "apply the split", split)
    }

    // MARK: Bank inbox and imports

    static func dismissBankTransaction(bankId: String) -> Self {
        Self("dismissBankTransaction", to: "dismiss the transaction", ["bankId": bankId])
    }
    static func restoreBankTransaction(bankId: String) -> Self {
        Self("restoreBankTransaction", to: "restore the transaction", ["bankId": bankId])
    }
    static func importBankStatement(fileName: String, content: String) -> Self {
        Self("importBankStatement", to: "import the statement", ["fileName": fileName, "content": content])
    }
    static func previewSplitwise(groupId: String, csv: String) -> Self {
        Self("previewSplitwise", to: "read the export", ["groupId": groupId, "csv": csv])
    }
    static func importSplitwise(groupId: String, csv: String, memberIds: [String]) -> Self {
        struct Fields: Encodable { let groupId: String, csv: String, memberIds: [String] }
        return Self(
            "importSplitwise", to: "import from Splitwise", Fields(groupId: groupId, csv: csv, memberIds: memberIds))
    }

    // MARK: Groups

    static func createGroup(name: String, baseCurrency: String) -> Self {
        Self("createGroup", to: "create the group", ["name": name, "baseCurrency": baseCurrency])
    }
    static func renameGroup(groupId: String, name: String) -> Self {
        Self("renameGroup", to: "rename the group", ["groupId": groupId, "name": name])
    }
    static func deleteGroup(groupId: String) -> Self {
        Self("deleteGroup", to: "delete the group", ["groupId": groupId])
    }
    static func removeMember(groupId: String, userId: String) -> Self {
        Self("removeMember", to: "remove the member", ["groupId": groupId, "userId": userId])
    }
    static func listInvites(groupId: String) -> Self {
        Self("listInvites", to: "load the invite links", ["groupId": groupId])
    }
    static func createInvite(groupId: String) -> Self {
        Self("createInvite", to: "create an invite link", ["groupId": groupId])
    }
    static func revokeInvite(groupId: String, code: String) -> Self {
        Self("revokeInvite", to: "revoke the invite link", ["groupId": groupId, "code": code])
    }
    static func addMemberByEmail(groupId: String, email: String) -> Self {
        Self("addMemberByEmail", to: "add the member", ["groupId": groupId, "email": email])
    }
    static func joinByInvite(code: String) -> Self {
        Self("joinByInvite", to: "join the group", ["code": code])
    }

    // MARK: Scheduled settlements

    static func listScheduledSettlements(groupId: String) -> Self {
        Self("listScheduledSettlements", to: "load the scheduled settlements", ["groupId": groupId])
    }
    static func saveSchedule(_ schedule: ScheduleInput) -> Self {
        Self(
            schedule.scheduleId == nil ? "createScheduledSettlement" : "updateScheduledSettlement",
            to: "save the schedule", schedule)
    }
    static func setScheduleStatus(_ schedule: Schedule, _ status: Schedule.Status) -> Self {
        Self(
            "updateScheduledSettlement",
            to: status == .paused ? "pause the schedule" : "resume the schedule",
            ["groupId": schedule.groupId, "scheduleId": schedule.id, "status": status.rawValue])
    }
    static func deleteSchedule(_ schedule: Schedule) -> Self {
        Self(
            "deleteScheduledSettlement", to: "delete the schedule",
            ["groupId": schedule.groupId, "scheduleId": schedule.id])
    }

    // MARK: Repeating expenses

    static func listRecurringExpenses(groupId: String) -> Self {
        Self("listRecurringExpenses", to: "load the repeating expenses", ["groupId": groupId])
    }
    static func saveRecurringExpense(_ expense: RecurringExpenseInput) -> Self {
        Self(
            expense.recurringExpenseId == nil ? "createRecurringExpense" : "updateRecurringExpense",
            to: "save the repeating expense", expense)
    }
    static func setRecurringStatus(_ expense: RecurringExpense, _ status: Schedule.Status) -> Self {
        Self(
            "updateRecurringExpense",
            to: status == .paused ? "pause the repeating expense" : "resume the repeating expense",
            ["groupId": expense.groupId, "recurringExpenseId": expense.id, "status": status.rawValue])
    }
    static func deleteRecurringExpense(_ expense: RecurringExpense) -> Self {
        Self(
            "deleteRecurringExpense", to: "delete the repeating expense",
            ["groupId": expense.groupId, "recurringExpenseId": expense.id])
    }
}

/// A new expense, or changes to the one with `expenseId`.
struct ExpenseInput: Encodable, Equatable {
    var groupId: String
    var expenseId: String?
    /// The inbox row a new expense splits.
    var bankId: String?
    var paidBy: String
    var description: String
    var amountMinor: Int64
    var currency: String
    /// `YYYY-MM-DD` in the user's time zone.
    var occurredOn: String
    var dayRate: DayRate?
    var split: SplitSpec
}

enum SplitSpec: Codable, Equatable {
    case equal([String])
    case weighted([Weight])
    case exact([ExactShare])

    private enum Key: CodingKey { case mode, participants, weights, splits }

    private enum Mode: String, Decodable { case equal, weighted, exact }

    init(from decoder: any Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        switch try json.decode(Mode.self, forKey: .mode) {
        case .equal: self = .equal(try json.decode([String].self, forKey: .participants))
        case .weighted: self = .weighted(try json.decode([Weight].self, forKey: .weights))
        case .exact: self = .exact(try json.decode([ExactShare].self, forKey: .splits))
        }
    }

    var peopleCount: Int {
        switch self {
        case .equal(let participants): participants.count
        case .weighted(let weights): weights.count
        case .exact(let splits): splits.count
        }
    }

    func encode(to encoder: any Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        switch self {
        case .equal(let participants):
            try json.encode("equal", forKey: .mode)
            try json.encode(participants, forKey: .participants)
        case .weighted(let weights):
            try json.encode("weighted", forKey: .mode)
            try json.encode(weights, forKey: .weights)
        case .exact(let splits):
            try json.encode("exact", forKey: .mode)
            try json.encode(splits, forKey: .splits)
        }
    }
}

// The core's ledger types keep Rust's names in JSON.

struct Weight: Codable, Equatable {
    var userId: String
    var weight: Int64
    private enum CodingKeys: String, CodingKey { case userId = "user_id", weight }
}

struct ExactShare: Codable, Equatable {
    var userId: String
    var amountMinor: Int64
    private enum CodingKeys: String, CodingKey { case userId = "user_id", amountMinor = "amount_minor" }
}

/// The official exchange rate for an expense on `date`.
struct DayRate: Codable, Equatable {
    var date: String
    var from: String
    var to: String
    var rate: String
    /// Earlier than `date` when that day has no rate of its own.
    var rateDate: String
}

struct Payment: Encodable, Equatable {
    var fromUserId: String
    var toUserId: String
    var amountMinor: Int64
}

struct ReceiptSplit: Encodable, Equatable {
    var groupId: String
    var expenseId: String
    var receiptId: String
    var merchant: String?
    var items: [ReceiptItem]
    var taxMinor: Int64
    var tipMinor: Int64
    var discountMinor: Int64
}

struct ScheduleInput: Encodable, Equatable {
    var groupId: String
    /// Set when changing a schedule.
    var scheduleId: String?
    var fromUser: String
    var toUser: String
    var baseAmountMinor: Int64
    var note: String
    var frequency: Schedule.Frequency
    var startDate: String
    var endDate: String?
    var clearEndDate: Bool?
}

struct RecurringExpenseInput: Encodable, Equatable {
    var groupId: String
    /// Set when changing a repeating expense.
    var recurringExpenseId: String?
    var paidBy: String
    var description: String
    var amountMinor: Int64
    var currency: String
    var split: SplitSpec
    var frequency: Schedule.Frequency
    var startDate: String
    var endDate: String?
    var clearEndDate: Bool?
}

struct UploadFile: Equatable {
    var name: String
    var mimeType: String
    var data: Data
}
