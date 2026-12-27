import Foundation

extension Problem {
    /// Why something failed. A new problem in the core does not build until it has a case here.
    var text: String {
        switch self {
        case .unexpected: String(localized: "Something went wrong. Please try again.")
        case .offline: String(localized: "Network request failed. Check your connection and try again.")
        case .serverUnavailable(let status):
            String(
                localized:
                    "The server is unavailable (\(status)). Try again shortly."
            )
        case .requestFailed(let status): String(localized: "Request failed (\(status))")
        case .sessionExpired: String(localized: "Your session has expired. Please sign in again.")
        case .accountDeleted: String(localized: "This account has been deleted.")
        case .accountChanged: String(localized: "Sync stopped because the account changed.")
        case .emailSignInUnavailable: String(localized: "Email sign-in is not configured on this server.")
        case .codeNotSent: String(localized: "Could not send sign-in code.")
        case .invalidCode:
            String(
                localized:
                    "That code is invalid or expired. Check your email or request a new one."
            )
        case .tooManyAttempts: String(localized: "Too many attempts. Request a new code.")
        case .signInIncomplete:
            String(
                localized:
                    "Signed in, but could not retrieve an access token. Please try again."
            )
        case .displayNameEmpty: String(localized: "Display name must not be empty.")
        case .displayNameTooLong(let max):
            String(
                localized:
                    "Display name must be \(max) characters or fewer."
            )
        case .accountNotSettled(let group):
            String(
                localized:
                    "Settle your balance in “\(group)” before deleting your account."
            )
        case .groupNotFound: String(localized: "This group no longer exists.")
        case .notAMember: String(localized: "You are not a member of this group.")
        case .groupNameEmpty: String(localized: "Group name must not be empty.")
        case .groupNameTooLong(let max): String(localized: "Group name must be \(max) characters or fewer.")
        case .groupNotSettled:
            String(
                localized:
                    "All group balances must be settled before deleting this group."
            )
        case .invalidEmail: String(localized: "Enter a valid email address.")
        case .noAccountWithEmail:
            String(
                localized:
                    "No user found with that email — share an invite link instead."
            )
        case .memberNotFound: String(localized: "That person is no longer in this group.")
        case .memberNotSettled:
            String(
                localized:
                    "Cannot remove a member with an unsettled balance. Settle up first."
            )
        case .inviteNotFound: String(localized: "Invite link not found.")
        case .inviteExpired: String(localized: "Invite link has expired.")
        case .descriptionEmpty: String(localized: "Enter a description.")
        case .invalidAmount:
            String(
                localized:
                    "Amount must be a positive whole number within the supported limit."
            )
        case .splitMismatch: String(localized: "The split does not add up to the total.")
        case .splitEmpty: String(localized: "Choose at least one person to split between.")
        case .personNotInGroup: String(localized: "Everyone involved must be a member of this group.")
        case .exactSplitNeedsGroupCurrency:
            String(
                localized:
                    "Exact amounts need the group's own currency, as the exchange rate changes each time. Split by shares instead."
            )
        case .noExchangeRate(let from, let to):
            String(
                localized:
                    "There is no exchange rate from \(from) to \(to)."
            )
        case .formerMemberBalance:
            String(
                localized:
                    "This would change the balance of someone who has left the group. Add them back first."
            )
        case .samePayerAndRecipient: String(localized: "Payer and recipient must be different people.")
        case .noteTooLong(let max): String(localized: "Note must be \(max) characters or fewer.")
        case .scheduleNotFound: String(localized: "This schedule no longer exists.")
        case .startDateTooEarly: String(localized: "Start date cannot be more than 1 year in the past.")
        case .endDateBeforeStart: String(localized: "End date must be on or after the start date.")
        case .nothingLeftToRepeat: String(localized: "Nothing is left to repeat before the end date.")
        case .dueExpenseNeedsRate(let description):
            String(
                localized:
                    "“\(description)” is due but waiting for an exchange rate. Try again later, or pause it first."
            )
        case .unsupportedReceipt:
            String(
                localized:
                    "Unsupported receipt format. Choose a JPEG, PNG, WebP, or text file."
            )
        case .receiptSize(let maxMb):
            String(
                localized:
                    "Receipt file must be between 1 byte and \(maxMb) MB."
            )
        case .receiptNotFound: String(localized: "This receipt no longer exists.")
        case .bankTransactionNotFound: String(localized: "This bank transaction is no longer in your inbox.")
        case .bankTransactionUsed:
            String(
                localized:
                    "This bank transaction has already been split or dismissed."
            )
        case .statementSize(let maxMb):
            String(
                localized:
                    "Bank statement must be between 1 byte and \(maxMb) MB."
            )
        case .statementNoDate: String(localized: "This statement has no date column.")
        case .statementNoMerchant: String(localized: "This statement has no merchant or description column.")
        case .statementNoAmount: String(localized: "This statement has no amount or debit column.")
        case .statementEmpty: String(localized: "This statement has no transactions.")
        case .statementTooLong(let max):
            String(
                localized:
                    "This statement has more than \(max) transactions."
            )
        case .unreadableCsv: String(localized: "This file is not a readable CSV.")
        case .splitwiseSize(let maxMb):
            String(
                localized:
                    "Splitwise export must be between 1 byte and \(maxMb) MB."
            )
        case .notSplitwise: String(localized: "This is not a Splitwise group export.")
        case .splitwiseTotals:
            String(
                localized:
                    "The rows add up to different balances from the export's “Total balance” row."
            )
        case .splitwiseMembers: String(localized: "Choose a different group member for each Splitwise name.")
        case .splitwiseRowCurrency(let row, let base, let currency):
            String(
                localized:
                    "\(row): only \(base) rows can be imported into this group, not \(currency)."
            )
        case .splitwiseRowColumns(let row, let expected, let found):
            String(
                localized:
                    "\(row): expected \(expected) columns, found \(found)."
            )
        case .splitwiseRowValue(let row, let value): String(localized: "\(row): could not read “\(value)”.")
        case .splitwiseRowUnbalanced(let row):
            String(
                localized:
                    "\(row): member amounts do not add up to zero."
            )
        case .splitwiseRowPayers(let row):
            String(
                localized:
                    "\(row): more than one person paid, which this app cannot record."
            )
        case .splitwiseRowPayment(let row):
            String(
                localized:
                    "\(row): a payment must be from one person to one other."
            )
        case .splitwiseRowShare(let row): String(localized: "\(row): a share is larger than the cost.")
        }
    }
}

/// A problem inside the core's JSON.
struct CodedProblem: Decodable, Equatable {
    /// Missing when this version does not know its code.
    let known: Problem?

    init(from decoder: any Decoder) throws {
        let fields = try [String: Value](from: decoder)
        known = problemFromJson(json: String(decoding: try JSONEncoder().encode(fields), as: UTF8.self))
    }

    private enum Value: Codable {
        case number(Int), text(String)

        init(from decoder: any Decoder) throws {
            let value = try decoder.singleValueContainer()
            self = if let number = try? value.decode(Int.self) { .number(number) } else { .text(try value.decode(String.self)) }
        }

        func encode(to encoder: any Encoder) throws {
            var value = encoder.singleValueContainer()
            switch self {
            case .number(let number): try value.encode(number)
            case .text(let text): try value.encode(text)
            }
        }
    }
}

extension Labels {
    /// The words the core puts into the ledger. `{payer}` and `{payee}` stand for names.
    static func localized() -> Labels {
        Labels(
            you: String(localized: "You"),
            formerMember: String(localized: "Member"),
            youPaid: String(localized: "You paid {payee}"),
            paidYou: String(localized: "{payer} paid you"),
            paid: String(localized: "{payer} paid {payee}"),
            expenseEdit: String(localized: "Expense edit"),
            expenseDeletion: String(localized: "Expense deletion"),
            settlement: String(localized: "Settlement"),
            settlementEdit: String(localized: "Settlement edit"),
            settlementDeletion: String(localized: "Settlement deletion"),
            receiptScan: String(localized: "Receipt scan"),
            otherChange: String(localized: "Other change"))
    }
}
