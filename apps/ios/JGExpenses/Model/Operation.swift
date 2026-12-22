import Foundation

/// A request to the core; see `core/app-core/src/operation.rs`.
enum Operation: Encodable {
    case loadWorkspace, syncAllGroups, signOut
    case dismissFailedSync(groupId: String, eventId: String)
    case switchDevUser(userId: String)
    case sendEmailOtp(email: String)
    case verifyEmailOtp(email: String, otp: String)
    case updateDisplayName(String)
    case recordExpense(NewExpense)
    case deleteEntry(LedgerEntry)

    private enum Key: String, CodingKey {
        case op, groupId, eventId, userId, email, otp, displayName, expenseId, settlementId
    }

    func encode(to encoder: any Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        switch self {
        case .loadWorkspace: try json.encode("loadWorkspace", forKey: .op)
        case .syncAllGroups: try json.encode("syncAllGroups", forKey: .op)
        case .signOut: try json.encode("signOut", forKey: .op)
        case .dismissFailedSync(let groupId, let eventId):
            try json.encode("dismissFailedSync", forKey: .op)
            try json.encode(groupId, forKey: .groupId)
            try json.encode(eventId, forKey: .eventId)
        case .switchDevUser(let userId):
            try json.encode("switchDevUser", forKey: .op)
            try json.encode(userId, forKey: .userId)
        case .sendEmailOtp(let email):
            try json.encode("sendEmailOtp", forKey: .op)
            try json.encode(email, forKey: .email)
        case .verifyEmailOtp(let email, let otp):
            try json.encode("verifyEmailOtp", forKey: .op)
            try json.encode(email, forKey: .email)
            try json.encode(otp, forKey: .otp)
        case .updateDisplayName(let name):
            try json.encode("updateDisplayName", forKey: .op)
            try json.encode(name, forKey: .displayName)
        case .recordExpense(let expense):
            try json.encode("recordExpense", forKey: .op)
            try expense.encode(to: encoder)
        case .deleteEntry(let entry):
            let isExpense = entry.kind == .expense
            try json.encode(isExpense ? "deleteExpense" : "deleteSettlement", forKey: .op)
            try json.encode(entry.groupId, forKey: .groupId)
            try json.encode(entry.id, forKey: isExpense ? .expenseId : .settlementId)
        }
    }
}

/// An expense split equally between `split.participants`.
struct NewExpense: Encodable, Equatable {
    struct EqualSplit: Encodable, Equatable {
        var mode = "equal"
        var participants: [String]
    }

    var groupId: String
    var paidBy: String
    var description: String
    var amountMinor: Int64
    var currency: String
    /// `YYYY-MM-DD` in the user's time zone.
    var occurredOn: String
    var split: EqualSplit
}
