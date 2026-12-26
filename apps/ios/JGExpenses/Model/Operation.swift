import Foundation

/// A request to the core; see `core/app-core/src/operation.rs`.
struct Operation: Encodable {
    private enum Key: CodingKey { case op }

    private let name: String
    private let fields: any Encodable

    private init(_ name: String, _ fields: any Encodable = [String: String]()) {
        self.name = name
        self.fields = fields
    }

    func encode(to encoder: any Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        try json.encode(name, forKey: .op)
        try fields.encode(to: encoder)
    }

    // MARK: Workspace and account

    static var loadWorkspace: Self { Self("loadWorkspace") }
    static var syncAllGroups: Self { Self("syncAllGroups") }
    static var refreshWorkspace: Self { Self("refreshWorkspace") }
    static var signOut: Self { Self("signOut") }
    static var exportAccountData: Self { Self("exportAccountData") }
    static var deleteAccount: Self { Self("deleteAccount") }

    static func dismissFailedSync(groupId: String, eventId: String) -> Self {
        Self("dismissFailedSync", ["groupId": groupId, "eventId": eventId])
    }
    static func switchDevUser(userId: String) -> Self { Self("switchDevUser", ["userId": userId]) }
    static func sendEmailOtp(email: String) -> Self { Self("sendEmailOtp", ["email": email]) }
    static func verifyEmailOtp(email: String, otp: String) -> Self {
        Self("verifyEmailOtp", ["email": email, "otp": otp])
    }
    static func updateDisplayName(_ name: String) -> Self {
        Self("updateDisplayName", ["displayName": name])
    }

    // MARK: Ledger

    static func saveExpense(_ expense: ExpenseInput) -> Self {
        Self(expense.expenseId == nil ? "recordExpense" : "updateExpense", expense)
    }
    static func recordSettlement(groupId: String, payments: [Payment]) -> Self {
        struct Fields: Encodable { let groupId: String, payments: [Payment] }
        return Self("recordSettlement", Fields(groupId: groupId, payments: payments))
    }
    static func updateSettlement(_ entry: LedgerEntry, amountMinor: Int64) -> Self {
        struct Fields: Encodable { let groupId: String, settlementId: String, amountMinor: Int64 }
        return Self(
            "updateSettlement",
            Fields(groupId: entry.groupId, settlementId: entry.id, amountMinor: amountMinor))
    }
    static func deleteEntry(_ entry: LedgerEntry) -> Self {
        entry.kind == .expense
            ? Self("deleteExpense", ["groupId": entry.groupId, "expenseId": entry.id])
            : Self("deleteSettlement", ["groupId": entry.groupId, "settlementId": entry.id])
    }
    static func loadDayRate(from: String, to: String, date: String) -> Self {
        Self("loadDayRate", ["from": from, "to": to, "date": date])
    }

    // MARK: Receipts

    static func uploadReceipt(_ entry: LedgerEntry, file: UploadFile) -> Self {
        Self(
            "uploadReceipt",
            [
                "groupId": entry.groupId, "expenseId": entry.id, "fileName": file.name,
                "mimeType": file.mimeType, "dataBase64": file.data.base64EncodedString(),
            ])
    }
    static func reparseReceipt(groupId: String, receiptId: String) -> Self {
        Self("reparseReceipt", ["groupId": groupId, "receiptId": receiptId])
    }
    static func loadReceiptImage(groupId: String, receiptId: String) -> Self {
        Self("loadReceiptImage", ["groupId": groupId, "receiptId": receiptId])
    }
    static func applyReceiptSplit(_ split: ReceiptSplit) -> Self { Self("applyReceiptSplit", split) }

    // MARK: Bank inbox and imports

    static func dismissBankTransaction(bankId: String) -> Self {
        Self("dismissBankTransaction", ["bankId": bankId])
    }
    static func restoreBankTransaction(bankId: String) -> Self {
        Self("restoreBankTransaction", ["bankId": bankId])
    }
    static func importBankStatement(fileName: String, content: String) -> Self {
        Self("importBankStatement", ["fileName": fileName, "content": content])
    }
    static func previewSplitwise(groupId: String, csv: String) -> Self {
        Self("previewSplitwise", ["groupId": groupId, "csv": csv])
    }
    static func importSplitwise(groupId: String, csv: String, memberIds: [String]) -> Self {
        struct Fields: Encodable { let groupId: String, csv: String, memberIds: [String] }
        return Self("importSplitwise", Fields(groupId: groupId, csv: csv, memberIds: memberIds))
    }

    // MARK: Groups

    static func createGroup(name: String, baseCurrency: String) -> Self {
        Self("createGroup", ["name": name, "baseCurrency": baseCurrency])
    }
    static func renameGroup(groupId: String, name: String) -> Self {
        Self("renameGroup", ["groupId": groupId, "name": name])
    }
    static func deleteGroup(groupId: String) -> Self { Self("deleteGroup", ["groupId": groupId]) }
    static func removeMember(groupId: String, userId: String) -> Self {
        Self("removeMember", ["groupId": groupId, "userId": userId])
    }
    static func listInvites(groupId: String) -> Self { Self("listInvites", ["groupId": groupId]) }
    static func createInvite(groupId: String) -> Self { Self("createInvite", ["groupId": groupId]) }
    static func revokeInvite(groupId: String, code: String) -> Self {
        Self("revokeInvite", ["groupId": groupId, "code": code])
    }
    static func addMemberByEmail(groupId: String, email: String) -> Self {
        Self("addMemberByEmail", ["groupId": groupId, "email": email])
    }
    static func joinByInvite(code: String) -> Self { Self("joinByInvite", ["code": code]) }

    // MARK: Scheduled settlements

    static func listScheduledSettlements(groupId: String) -> Self {
        Self("listScheduledSettlements", ["groupId": groupId])
    }
    static func saveSchedule(_ schedule: ScheduleInput) -> Self {
        Self(
            schedule.scheduleId == nil ? "createScheduledSettlement" : "updateScheduledSettlement",
            schedule)
    }
    static func setScheduleStatus(_ schedule: Schedule, _ status: Schedule.Status) -> Self {
        Self(
            "updateScheduledSettlement",
            ["groupId": schedule.groupId, "scheduleId": schedule.id, "status": status.rawValue])
    }
    static func deleteSchedule(_ schedule: Schedule) -> Self {
        Self(
            "deleteScheduledSettlement", ["groupId": schedule.groupId, "scheduleId": schedule.id])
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

enum SplitSpec: Encodable, Equatable {
    case equal([String])
    case weighted([Weight])
    case exact([ExactShare])

    private enum Key: CodingKey { case mode, participants, weights, splits }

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

struct UploadFile: Equatable {
    var name: String
    var mimeType: String
    var data: Data
}
