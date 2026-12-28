import Foundation
import SwiftUI
import Testing

@testable import JGExpenses

struct MoneyTests {
    @Test(arguments: [
        ("16.40", 2, 1640), ("16.4", 2, 1640), ("16", 2, 1600), (".5", 2, 50), ("16,40", 2, 1640),
        ("1640", 0, 1640), ("1.234", 3, 1234), ("1000000000", 2, 100_000_000_000),
    ])
    func parsesAmounts(text: String, exponent: Int, minor: Int64) {
        #expect(Money.parse(text, exponent: exponent) == minor)
    }

    @Test(arguments: [
        "", ".", "0", "0.00", "-5", "1.234", "1.2.3", "1,234.50", "abc", "1000000000.01",
        "99999999999999999999",
    ])
    func rejectsAmounts(text: String) {
        #expect(Money.parse(text, exponent: 2) == nil)
    }

    @Test func formatsWithTheLedgersDecimalPlaces() {
        #expect(Money.format(-3546, "GBP") == "£35.46")
        #expect(Money.format(1640, "JPY") == "JP¥1,640")
        #expect(Money.formatRate("0.7912", "GBP") == "£0.7912")
    }

    @Test func formatsAsTheRegionDoes() {
        let (us, germany) = (Locale(identifier: "en_US"), Locale(identifier: "en_DE"))
        #expect(Money.format(1640, "JPY", locale: us) == "¥1,640")
        #expect(Money.format(123_450, "EUR", locale: us) == "€1,234.50")
        #expect(Money.format(123_450, "EUR", locale: germany) == "1.234,50\u{a0}€")
        #expect(Money.formatRate("0.7912", "GBP", locale: germany) == "0,7912\u{a0}£")
    }

    @Test(arguments: ["en_GB", "en_US", "en_DE", "en_FR", "en_CH"])
    func amountFieldsReadBackWhatTheyShowInEveryRegion(region: String) {
        for (minor, exponent) in [(5, 2), (123_450, 2), (1640, 0), (1234, 3)] {
            let text = Money.input(Int64(minor), exponent: exponent, locale: Locale(identifier: region))
            #expect(Money.parse(text, exponent: exponent) == Int64(minor))
        }
        #expect(Money.input(1640, exponent: 2, locale: Locale(identifier: "en_DE")) == "16,40")
    }
}

@MainActor
struct ThemeTests {
    /// The groups list shows balances on the tinted card of the open group.
    @Test(arguments: [UIUserInterfaceStyle.light, .dark], [UIAccessibilityContrast.normal, .high])
    func balancesAreReadableOnTheSelectedRow(style: UIUserInterfaceStyle, contrast: UIAccessibilityContrast) {
        let traits = UITraitCollection {
            $0.userInterfaceStyle = style
            $0.accessibilityContrast = contrast
        }
        func parts(_ color: Color) -> (rgb: [Double], alpha: Double) {
            var (r, g, b, a) = (CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0))
            UIColor(color).resolvedColor(with: traits).getRed(&r, green: &g, blue: &b, alpha: &a)
            return ([r, g, b], a)
        }
        func luminance(_ rgb: [Double]) -> Double {
            zip([0.2126, 0.7152, 0.0722], rgb).reduce(0) { sum, next in
                let (weight, channel) = next
                let linear = channel <= 0.04045 ? channel / 12.92 : pow((channel + 0.055) / 1.055, 2.4)
                return sum + weight * linear
            }
        }
        let tint = parts(Theme.selection)
        let row = luminance(
            zip(tint.rgb, parts(Theme.card).rgb).map { $0 * tint.alpha + $1 * (1 - tint.alpha) })
        for text in [Theme.money(.credit), Theme.money(.debt), Theme.textSecondary, Theme.pending] {
            let ink = luminance(parts(text).rgb)
            let ratio = (max(ink, row) + 0.05) / (min(ink, row) + 0.05)
            #expect(ratio >= (contrast == .high ? 6 : 4.5))
        }
    }

    @Test(arguments: [UIUserInterfaceStyle.light, .dark], [UIAccessibilityContrast.normal, .high])
    func tintedBadgesAndAvatarsMeetContrast(style: UIUserInterfaceStyle, contrast: UIAccessibilityContrast) {
        let traits = UITraitCollection {
            $0.userInterfaceStyle = style
            $0.accessibilityContrast = contrast
        }
        func luminance(_ color: Color) -> Double {
            var (r, g, b, a) = (CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0))
            UIColor(color).resolvedColor(with: traits).getRed(&r, green: &g, blue: &b, alpha: &a)
            return zip([0.2126, 0.7152, 0.0722], [r, g, b]).reduce(0) { sum, next in
                let (weight, channel) = next
                let linear = channel <= 0.04045 ? channel / 12.92 : pow((channel + 0.055) / 1.055, 2.4)
                return sum + weight * linear
            }
        }
        let pairs: [(Color, Color)] = [
            (Theme.syncSynced, Theme.syncSyncedBg),
            (Theme.pending, Theme.syncPendingBg),
            (Theme.error, Theme.syncErrorBg),
            (Theme.bankPrivateAccent, Theme.bankPrivateBg),
            (Theme.textTertiary, Theme.subtle),
        ]
        for (fg, bg) in pairs {
            let (l1, l2) = (luminance(fg), luminance(bg))
            let ratio = (max(l1, l2) + 0.05) / (min(l1, l2) + 0.05)
            #expect(ratio >= 4.5)
        }
    }
}

struct DisplayHelperTests {
    @Test(arguments: [
        ("", "?"),
        ("   ", "?"),
        ("Megan", "ME"),
        ("A", "A"),
        ("Joshua Gawley", "JG"),
        ("Mary Jane Watson", "MW"),
    ])
    func formatsAvatarInitials(name: String, expected: String) {
        #expect(Avatar.initials(of: name) == expected)
    }

    @Test func formatsBreakdownLines() {
        let owed = BreakdownLine(otherUserId: megan, otherName: "Megan", direction: .credit, amountMinor: 500)
        let owe = BreakdownLine(otherUserId: megan, otherName: "Megan", direction: .debt, amountMinor: 500)
        #expect(owed.detail("GBP", isMe: true) == "You are owed £5.00 by Megan")
        #expect(owe.detail("GBP", isMe: true) == "You owe £5.00 to Megan")
        #expect(owed.detail("GBP", isMe: false) == "Is owed £5.00 by Megan")
        #expect(owe.detail("GBP", isMe: false) == "Owes £5.00 to Megan")
    }
}

@MainActor
struct ZoomViewTests {
    @Test func fitsTheWidthAndKeepsItWhenRotated() {
        let size = CGSize(width: 800, height: 2000)
        let image = UIGraphicsImageRenderer(size: size).image { _ in }
        let view = ZoomView(image: image, label: "Receipt")
        for width in [400.0, 1000] {
            view.frame = CGRect(x: 0, y: 0, width: width, height: 600)
            view.layoutIfNeeded()
            #expect(abs(view.zoomScale - width / 800) < 0.001)
            #expect(abs(view.contentSize.width - width) < 1)
        }
        #expect(view.maximumZoomScale > view.zoomScale)

        view.zoomScale = 2
        view.frame.size.width = 400
        view.layoutIfNeeded()
        #expect(abs(view.zoomScale - 2) < 0.001)
    }
}

struct LedgerDateTests {
    @Test func readsTheDayWithoutMovingItBetweenTimeZones() {
        let date = LedgerDate("2026-12-14T23:59:59Z")
        #expect([date.day, date.month, date.monthYear] == ["14", "Dec", "December 2026"])
        #expect(LedgerDate("2026-09-04").short == "4 Sep 2026")
        #expect(LedgerDate("2026-09-04").long == "4 September 2026")
        #expect(LedgerDate("nonsense").monthYear == "Unknown")
    }

    @Test func ordersDatesAsTheRegionDoes() {
        let date = LedgerDate("2026-09-04", locale: Locale(identifier: "en_US"))
        #expect([date.dayMonth, date.short, date.long] == ["Sep 4", "Sep 4, 2026", "September 4, 2026"])
        #expect([date.day, date.month, date.monthYear] == ["04", "Sep", "September 2026"])
    }

    @Test(arguments: ["2026-01-01", "2026-03-29", "2026-10-25", "2028-02-29"])
    func datePickersKeepTheDay(day: String) {
        #expect(Date(isoDay: day).isoDay == day)
        #expect(Date(isoDay: day + "T23:59:59Z").isoDay == day)
    }
}

struct NeonIdentityTests {
    private func cookies(_ header: String) -> [HTTPCookie] {
        HTTPCookie.cookies(
            withResponseHeaderFields: ["Set-Cookie": header], for: URL(string: "https://auth.example")!)
    }

    @Test func mergesReplacesAndDropsCookies() {
        let first = NeonIdentity.merge(
            nil, with: cookies("__Secure-a.token=x%2By; Path=/; Secure; HttpOnly, b=1; Path=/"))
        #expect(first == "__Secure-a.token=x%2By; b=1")
        #expect(NeonIdentity.merge(first, with: cookies("b=2; Path=/")) == "__Secure-a.token=x%2By; b=2")
        #expect(
            NeonIdentity.merge(first, with: cookies("__Secure-a.token=; Path=/; Secure; Max-Age=0"))
                == "b=1")
        #expect(NeonIdentity.merge("b=1", with: cookies("b=; Max-Age=0; Path=/")) == nil)
    }
}

/// Runs the real Rust core through its Swift binding, against a port nothing listens on.
@MainActor
struct CoreTests {
    @Test func aFirstLaunchOfflineAsksTheUserToSignIn() async throws {
        let directory = URL.temporaryDirectory.appending(path: UUID().uuidString)
        let platform = DevicePlatform(
            origin: "http://127.0.0.1:9", directory: directory,
            secrets: SecureStore(service: "com.jgexpenses.tests"))
        let model = AppModel(app: MobileApp(platform: platform, labels: .localized()))

        await model.becameActive()
        #expect(model.workspace?.auth.mode == .unauthenticated)
        #expect(model.failure == nil)

        #expect(await model.sendCode(to: "a@example.com") == false)
        #expect(model.failure?.title == "Could not send the code")
        #expect(model.failure?.message.contains("connection") == true)
    }

    @Test func storageKeepsTheSessionOutOfFiles() async throws {
        let directory = URL.temporaryDirectory.appending(path: UUID().uuidString)
        let storage = DeviceStorage(
            directory: directory, secrets: SecureStore(service: "com.jgexpenses.tests.storage"))
        try await storage.set("jgexpenses:v4:me:groups", "[]")
        try await storage.set(DeviceStorage.sessionKey, "secret")

        #expect(try await storage.get("jgexpenses:v4:me:groups") == "[]")
        #expect(try await storage.get(DeviceStorage.sessionKey) == "secret")
        #expect(try FileManager.default.contentsOfDirectory(atPath: directory.path).count == 1)

        try await storage.remove(DeviceStorage.sessionKey)
        try await storage.remove("never saved")
        #expect(try await storage.get(DeviceStorage.sessionKey) == nil)
    }
}

final class FailingApp: MobileAppProtocol {
    let kind: String
    init(kind: String) { self.kind = kind }

    func execute(operation: String) async throws -> String {
        throw MobileAppError.Failed(
            kind: kind, problem: .notAMember, reason: "For logs", status: nil, code: nil)
    }
}

@MainActor
struct FetchTests {
    @Test(arguments: [
        ("NetworkError", LoadFailure.offline, nil),
        ("ApiError", .other, Failure(title: "Could not load the invite links", message: "You are not a member of this group.")),
    ])
    func alertsUnlessOffline(kind: String, failure: LoadFailure, alert: Failure?) async {
        let model = AppModel(app: FailingApp(kind: kind))
        let result: Result<[Invite], LoadFailure> = await model.fetch(.listInvites(groupId: "g"))

        #expect(throws: failure) { try result.get() }
        #expect(model.failure == alert)
    }
}

struct ProblemTests {
    private func reason(_ problem: String) throws -> String {
        let json = #"{"eventId": "e", "groupId": "g", "groupName": "Trip", "summary": "Lunch", "problem": \#(problem)}"#
        return try JSONDecoder().decode(FailedItem.self, from: Data(json.utf8)).reason
    }

    @Test func wordsWhatTheCoreReports() throws {
        #expect(try reason(#"{"code": "notAMember"}"#) == "You are not a member of this group.")
        #expect(
            try reason(#"{"code": "noExchangeRate", "from": "EUR", "to": "GBP"}"#)
                == "There is no exchange rate from EUR to GBP.")
        #expect(
            try reason(#"{"code": "receiptSize", "maxMb": 8}"#) == "Receipt file must be between 1 byte and 8 MB.")
    }

    @Test(arguments: ["null", #"{"code": "fromTheFuture"}"#])
    func fallsBackForAnythingElse(problem: String) throws {
        #expect(try reason(problem) == "The server did not accept this change.")
    }
}

private func member(_ id: String, _ name: String, isMe: Bool = false) -> Member {
    Member(userId: id, name: name, fullName: name, isMe: isMe, netMinor: 0, breakdown: [])
}

private let me = "0193b8a0-0000-7000-8000-000000000010"
private let megan = "0193b8a0-0000-7000-8000-000000000030"
private let dom = "0193b8a0-0000-7000-8000-000000000050"

private let trip = Group(
    groupId: "g", name: "Trip", baseCurrency: "GBP", fxRates: ["EUR": "0.85", "JPY": "0.005"],
    pendingCount: 0, yourNetMinor: 0, yourSyncedNetMinor: 0,
    members: [member(me, "You", isMe: true), member(megan, "Megan")], entries: [], failedItems: [],
    activeScheduledCount: 0, activeRecurringCount: 0)

private func expense(
    _ shares: [(String, Int64)], amount: Int64 = 1000, currency: String = "GBP", base: Int64 = 1000
) -> LedgerEntry {
    LedgerEntry(
        id: "e", groupId: "g", groupName: "Trip", kind: .expense, isoDate: "2026-12-04T00:00:00Z",
        title: "Lunch", payerId: me, payerName: "You", payerIsMe: true, payeeId: nil, amountMinor: amount, currency: currency,
        baseCurrency: "GBP", baseAmountMinor: base, fxRateValue: currency == "GBP" ? nil : "0.80",
        fxIsEstimate: false, impactType: .credit, impactMinor: 0, unsynced: false,
        concurrentEditFlagged: false,
        shares: shares.map { Share(userId: $0.0, name: "Someone", amountMinor: $0.1) }, receipt: nil,
        note: nil, scheduledSettlementId: nil, recurringExpenseId: nil)
}

/// These use the core's own sums through its Swift binding.
struct ExpenseFormTests {
    private func form(_ amount: String, _ mode: SplitMode) -> ExpenseForm {
        var form = ExpenseForm(group: trip)
        form.title = " Lunch "
        form.amount = amount
        form.mode = mode
        return form
    }

    @Test func givesTheOddPennyToThePayer() {
        let form = form("10.01", .equal)
        #expect(form.split.amounts == [me: 501, megan: 500])
        #expect(form.input?.description == "Lunch")
        #expect(form.input?.split == .equal([me, megan]))
    }

    @Test func includesWhoeverJoinsWhileTheFormIsOpen() {
        var joined = trip
        joined.members.append(member(dom, "Dom"))
        var untouched = form("9", .equal)
        untouched.groupChanged(to: joined)
        #expect(untouched.input?.split == .equal([me, megan, dom]))

        var chosen = form("9", .equal)
        chosen.included = [me]
        chosen.groupChanged(to: joined)
        #expect(chosen.input?.split == .equal([me]))
    }

    @Test func onlyWhatIsEnteredCountsAsAnEdit() {
        let opened = ExpenseForm(group: trip)
        var form = opened
        form.dayRate = DayRate(
            date: "2026-12-04", from: "EUR", to: "GBP", rate: "0.85", rateDate: "2026-12-04")
        #expect(!form.hasEdits(since: opened))
        form.title = "L"
        #expect(form.hasEdits(since: opened))
    }

    @Test func exactSharesMustAddUp() {
        var form = form("10", .exact)
        #expect(form.split.problem == "Enter at least one share.")
        form.exact = [me: "4"]
        #expect(form.split.problem == "£6.00 left to assign.")
        form.exact[megan] = "7"
        #expect(form.split.problem == "£1.00 over total.")
        #expect(form.input == nil)
        form.exact[megan] = "6"
        #expect(
            form.input?.split
                == .exact([
                    ExactShare(userId: me, amountMinor: 400), ExactShare(userId: megan, amountMinor: 600),
                ]))
    }

    @Test func weighsSharesAndPercentages() {
        var shares = form("9", .shares)
        shares.shares[megan] = "2"
        #expect(shares.split.amounts == [me: 300, megan: 600])
        shares.shares[megan] = "1.5"
        #expect(shares.input == nil)

        var percent = form("10", .percent)
        #expect(percent.split.amounts == [me: 500, megan: 500])
        percent.percents[me] = "33.34"
        #expect(percent.split.problem == "16.66% left to reach 100%.")
        percent.percents[megan] = "66.66"
        #expect(percent.split.amounts == [me: 333, megan: 667])
    }

    @Test func convertsAtTheDaysRateOnlyForItsDay() {
        var form = form("100", .equal)
        form.currency = "EUR"
        form.day = "2026-12-04"
        #expect(form.baseMinor == 8500)
        #expect(form.conversionNote?.hasSuffix("estimated rate") == true)
        form.dayRate = DayRate(
            date: "2026-12-04", from: "EUR", to: "GBP", rate: "0.9", rateDate: "2026-12-03")
        #expect(form.baseMinor == 9000)
        #expect(form.conversionNote == "≈ £90.00 in group currency · ECB rate for 3 Dec")
        #expect(form.input?.dayRate != nil)
        form.day = "2026-12-05"
        #expect(form.baseMinor == 8500)
        #expect(form.input?.dayRate == nil)
        form.currency = "JPY"
        #expect(form.baseMinor == 50)
        form.currency = "USD"
        #expect(form.input == nil)
    }

    @Test func editingKeepsTheTotalUntilTheAmountChanges() {
        var form = ExpenseForm(
            group: trip, entry: expense([(me, 400), (megan, 400)], amount: 1000, currency: "EUR", base: 800))
        #expect(form.mode == .equal)
        form.dayRate = DayRate(
            date: "2026-12-04", from: "EUR", to: "GBP", rate: "0.9", rateDate: "2026-12-04")
        #expect(form.baseMinor == 800)
        #expect(form.input?.dayRate == nil)
        form.amount = "20"
        #expect(form.baseMinor == 1800)
    }

    @Test func editingKeepsUnequalAndFormerMembersShares() {
        let unequal = ExpenseForm(group: trip, entry: expense([(me, 300), (megan, 700)]))
        #expect(unequal.mode == .exact)
        #expect(unequal.exact == [me: "3.00", megan: "7.00"])

        let withFormer = ExpenseForm(group: trip, entry: expense([(me, 500), (dom, 500)]))
        #expect(withFormer.people.map(\.id) == [me, megan, dom])
        #expect(withFormer.input?.split == .equal([me, dom]))
    }
}

struct RepeatingExpenseTests {
    private func rent(_ split: String, paidBy: String = me, currency: String = "GBP") throws -> RecurringExpense {
        let json = """
            {"id": "r", "groupId": "g", "description": "Rent", "paidBy": "\(paidBy)", "amountMinor": 90000,
             "currency": "\(currency)", "split": \(split), "frequency": "monthly", "startDate": "2027-01-31",
             "endDate": null, "nextRunDate": "2027-01-31", "status": "active", "createdBy": "\(me)",
             "waitingForRate": false}
            """
        return try JSONDecoder().decode(RecurringExpense.self, from: Data(json.utf8))
    }

    @Test func savesWhatWasEntered() throws {
        var form = ExpenseForm(group: trip)
        (form.title, form.amount, form.day) = (" Rent ", "900", "2027-01-31")
        #expect(form.recurringInput == nil)
        form.repeats = .monthly
        let input = try #require(form.recurringInput)
        #expect(input.description == "Rent" && input.startDate == "2027-01-31")
        #expect(input.split == .equal([me, megan]))
        #expect(input.endDate == nil && input.clearEndDate == nil)

        (form.hasEnd, form.end) = (true, "2027-01-30")
        #expect(form.endProblem != nil && form.recurringInput == nil)
        form.end = "2027-01-31"
        #expect(form.recurringInput?.endDate == "2027-01-31")
    }

    @Test func foreignExpensesNeedNoRateButCannotHaveExactShares() {
        var form = ExpenseForm(group: trip, repeats: .weekly)
        (form.title, form.amount, form.currency) = ("Hosting", "10", "USD")
        #expect(form.rateQuery == nil && form.conversionNote == nil)
        #expect(form.recurringInput != nil)
        (form.mode, form.exact) = (.exact, [me: "10"])
        #expect(form.split.problem?.hasPrefix("Exact amounts would stop adding up") == true)
        #expect(form.recurringInput == nil)
    }

    @Test func editingOpensTheSplitAsItWasSaved() throws {
        let splits: [(String, SplitMode)] = [
            (#"{"mode": "equal", "participants": ["\#(megan)"]}"#, .equal),
            (#"{"mode": "weighted", "weights": [{"user_id": "\#(me)", "weight": 2}, {"user_id": "\#(megan)", "weight": 1}]}"#, .shares),
            (#"{"mode": "weighted", "weights": [{"user_id": "\#(me)", "weight": 3334}, {"user_id": "\#(megan)", "weight": 6666}]}"#, .percent),
            (#"{"mode": "exact", "splits": [{"user_id": "\#(me)", "amount_minor": 30000}, {"user_id": "\#(megan)", "amount_minor": 60000}]}"#, .exact),
        ]
        for (json, mode) in splits {
            let saved = try rent(json)
            let form = ExpenseForm(group: trip, recurring: saved)
            #expect(form.mode == mode)
            #expect(form.recurringInput?.split == saved.split)
            #expect(form.recurringInput?.recurringExpenseId == "r")
            #expect(form.recurringInput?.clearEndDate == true)
        }
    }

    @Test func aPayerWhoLeftMustBeReplaced() throws {
        let split = #"{"mode": "equal", "participants": ["\#(me)", "\#(megan)"]}"#
        var form = ExpenseForm(group: trip, recurring: try rent(split, paidBy: dom))
        #expect(form.recurringInput == nil)
        form.paidBy = megan
        #expect(form.recurringInput?.paidBy == megan)
    }

    @Test func saysHowManyExpensesWereRecorded() throws {
        let saved = try rent(#"{"mode": "equal", "participants": ["\#(me)"]}"#)
        let workspace = Workspace(
            currentUser: UserProfile(userId: me, displayName: "You", email: ""),
            auth: AuthState(mode: .dev, neonAuthEnabled: false, allowDevAuth: true, devUsers: []),
            groups: [], bankInbox: [], totalPendingCount: 0, totalFailedCount: 0, unreadableGroupIds: [])
        func announcement(_ count: Int) -> String {
            RecurringSaved(workspace: workspace, recurringExpense: saved, materializedCount: count)
                .announcement
        }
        #expect(announcement(0) == "Repeating expense saved · next on 31 Jan 2027")
        #expect(announcement(1) == "Repeating expense saved · 1 expense recorded")
        #expect(announcement(2) == "Repeating expense saved · 2 expenses recorded")
    }

    @Test func previewsAScheduledSettlement() {
        let preview = Schedule.Frequency.fortnightly.settlementPreview(
            amount: "£5.00", from: "You", to: "Megan", start: "1 Jan 2027")
        #expect(
            preview
                == "Records £5.00 from You to Megan every 2 weeks starting 1 Jan 2027, regardless of current balance."
        )
    }

    @Test func saysWhenItRepeats() {
        #expect(Schedule.Frequency.weekly.hint(from: "2027-01-01") == "Repeats every Friday.")
        #expect(Schedule.Frequency.monthly.hint(from: "2027-01-28") == "Repeats on day 28 of each month.")
        #expect(
            Schedule.Frequency.monthly.hint(from: "2027-01-31")
                == "Repeats on day 31 of each month, or the last day of shorter months.")
        var entry = expense([(me, 1000)])
        entry.recurringExpenseId = "r"
        #expect(entry.detail(showingGroup: false) == "You paid £10.00 · Repeats")
    }
}

struct ReceiptFormTests {
    @Test func anyChangeCountsAsAnEdit() {
        let opened = ReceiptForm(entry: expense([(me, 1000)]), members: trip.members)
        var form = opened
        #expect(!form.hasEdits(since: opened))
        form.tip = "1"
        #expect(form.hasEdits(since: opened))
        form.tip = ""
        _ = form.add(name: "Pizza", price: "10")
        #expect(form.hasEdits(since: opened))
        let added = form
        form.items[0].assignedTo = [me]
        #expect(form.hasEdits(since: added))
    }

    @Test func sharesTaxAndConvertsToTheGroupsCurrency() throws {
        var form = ReceiptForm(
            entry: expense([(me, 1000)], amount: 1250, currency: "EUR", base: 1000), members: trip.members)
        #expect(throws: ReceiptForm.Problem(message: "Add at least one receipt item.")) {
            try form.result().get()
        }
        let added = [("Pizza", "-1"), (" Pizza ", "10"), ("Wine", "10")].map {
            form.add(name: $0.0, price: $0.1)
        }
        #expect(added == [false, true, true])
        form.items[1].assignedTo = [megan]
        form.tax = "5"
        let result = try form.result().get()
        #expect(result.totalMinor == 2500)
        #expect(result.shares == [me: 500, megan: 1500])
        #expect(result.split.items.map(\.name) == ["Pizza", "Wine"])

        form.discount = "100"
        #expect((try? form.result().get()) == nil)
        form.discount = ""
        form.items[0].assignedTo = []
        #expect((try? form.result().get()) == nil)
    }
}

/// The core decides what matches; these check that it reads what Swift sends.
struct LedgerFilterTests {
    private let entries: [LedgerEntry] = {
        var lunch = expense([(me, 500), (megan, 500)])
        lunch.id = "lunch"
        lunch.receipt = Receipt(
            receiptId: "r", merchant: "Pingo Doce", items: [], taxMinor: 0, tipMinor: 0,
            discountMinor: 0, needsReview: false)
        var hotel = expense([(me, 500), (dom, 500)], currency: "EUR")
        (hotel.id, hotel.title, hotel.isoDate) = ("hotel", "Hotel", "2026-11-30T00:00:00Z")
        var payment = expense([])
        (payment.id, payment.kind, payment.title) = ("payment", .settlement, "Dom paid Megan")
        (payment.payerId, payment.payeeId) = (dom, megan)
        return [lunch, payment, hotel]
    }()

    private func found(_ change: (inout LedgerFilter) -> Void) -> [String] {
        var filter = LedgerFilter()
        change(&filter)
        return filter.matches(in: entries).map(\.id)
    }

    @Test func appliesEachConditionAndCombinations() {
        #expect(found { _ in } == ["lunch", "payment", "hotel"])
        #expect(found { $0.text = "PINGO" } == ["lunch"])
        #expect(found { $0.memberId = megan } == ["lunch", "payment"])
        #expect(found { $0.kind = .settlement } == ["payment"])
        #expect(found { $0.currency = "EUR" } == ["hotel"])
        #expect(found { $0.from = "2026-12-04" } == ["lunch", "payment"])
        #expect(found { $0.to = "2026-11-30" } == ["hotel"])
        #expect(found { ($0.memberId, $0.kind) = (dom, .expense) } == ["hotel"])
        #expect(found { ($0.text, $0.currency) = ("hotel", "GBP") } == [])
    }

    @Test func countsConditionsApartFromTheText() {
        var filter = LedgerFilter(text: " ")
        #expect(!filter.isActive)
        filter.text = "x"
        #expect(filter.isActive && filter.conditionCount == 0)
        filter.kind = .expense
        filter.from = "2026-12-04"
        #expect(filter.conditionCount == 2)
    }

    @Test func offersEachMemberOnceWithYouFirst() {
        var other = trip
        other.members = [member(dom, "Dom"), member(me, "You", isMe: true)]
        #expect([trip, other].people.map(\.userId) == [me, dom, megan])
    }
}

struct GroupTests {
    @Test func readsInviteLinksAndCodes() {
        for link in ["join/AB-12", "#/join/AB-12", "join/AB-12/", "join/AB-12?utm_source=chat"] {
            #expect(InviteLink.code(in: " https://x.example/\(link) ") == "AB-12")
        }
        #expect(InviteLink.code(in: InviteLink.url(code: "AB-12", origin: "https://x.example")) == "AB-12")
        #expect(InviteLink.code(in: "AB12") == "AB12")
        for text in ["", "https://x.example/", "https://x.example/join/", "two words"] {
            #expect(InviteLink.code(in: text) == nil)
        }
    }

    @MainActor
    @Test func keepsAnOpenedInviteUntilItIsAnswered() throws {
        let suite = "com.jgexpenses.tests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        func launch() -> AppModel { AppModel(app: FailingApp(kind: "NetworkError"), defaults: defaults) }

        let model = launch()
        model.open(try #require(URL(string: "https://x.example/settings")))
        #expect(model.pendingInvite == nil)
        model.open(try #require(URL(string: "https://x.example/join/AB-12")))
        #expect(model.pendingInvite?.code == "AB-12")

        let relaunched = launch()
        #expect(relaunched.pendingInvite?.code == "AB-12")
        relaunched.closeInvite(PendingInvite(code: "an-earlier-one"))
        #expect(launch().pendingInvite?.code == "AB-12")
        relaunched.closeInvite(PendingInvite(code: "AB-12"))
        #expect(launch().pendingInvite == nil)
    }

    @Test func matchesSplitwiseNames() {
        let members = [
            member(me, "Joshua Gawley"), member(megan, "Megan S"), member(dom, "Dom K"),
        ]
        #expect(SplitwiseMembers.suggest(["megan jones", "Joshua Gawley", "D"], members) == [megan, me, dom])
        #expect(SplitwiseMembers.suggest(["A", "B"], members) == [nil, nil])
    }

    @Test func paysInTheDirectionOfTheDebt() {
        let owe = BreakdownLine(otherUserId: megan, otherName: "Megan", direction: .debt, amountMinor: 5)
        let owed = BreakdownLine(otherUserId: megan, otherName: "Megan", direction: .credit, amountMinor: 5)
        #expect(
            trip.payment(for: owe, amountMinor: 5)
                == Payment(fromUserId: me, toUserId: megan, amountMinor: 5))
        #expect(
            trip.payment(for: owed, amountMinor: 5)
                == Payment(fromUserId: megan, toUserId: me, amountMinor: 5))
    }

    @Test func amountFieldsReadBackWhatTheyShow() {
        for (minor, exponent, text) in [(5, 2, "0.05"), (1640, 2, "16.40"), (1640, 0, "1640"), (1234, 3, "1.234")] {
            #expect(Money.input(Int64(minor), exponent: exponent) == text)
            #expect(Money.parse(text, exponent: exponent) == Int64(minor))
        }
        #expect(Money.parseOrZero("", exponent: 2) == 0)
        #expect(Money.parseOrZero("x", exponent: 2) == nil)
    }
}

struct TextTests {
    private static let app = URL(filePath: #filePath).deletingLastPathComponent()
        .deletingLastPathComponent().appending(path: "JGExpenses")

    /// `text` with a mark for each value in it, as Swift and the catalogue write those differently.
    private func pattern(_ text: String) -> String {
        text.replacing(/\\\((?:[^()]|\([^()]*\))*\)/, with: "\u{0}")
            .replacing(/%(?:\d\$)?(?:@|lld|u)/, with: "\u{0}")
            .replacing("%%", with: "%")
    }

    /// A string that never becomes a localised type is not extracted, and would stay in English.
    @Test func allTextIsInTheCatalogue() throws {
        struct Catalogue: Decodable {
            struct Entry: Decodable {}
            let strings: [String: Entry]
        }
        let data = try Data(contentsOf: Self.app.appending(path: "Localizable.xcstrings"))
        let known = Set(try JSONDecoder().decode(Catalogue.self, from: data).strings.keys.map(pattern))

        var checked = 0
        for folder in ["Model", "Views"] {
            let files = try FileManager.default.contentsOfDirectory(
                at: Self.app.appending(path: folder), includingPropertiesForKeys: nil)
            for file in files where file.pathExtension == "swift" {
                let code = try String(contentsOf: file, encoding: .utf8)
                    .replacing(/(?m)^\s*\/\/.*$/, with: "")
                for match in code.matches(of: /"((?:[^"\\\n]|\\\((?:[^()]|\([^()]*\))*\)|\\[^(])*)"/) {
                    let text = pattern(String(match.1))
                    guard text.contains(/^\p{Lu}\p{Ll}|\p{L} \p{L}/) && !text.hasSuffix("Error")
                    else { continue }
                    checked += 1
                    #expect(known.contains(text), "\(file.lastPathComponent) has untranslatable text: \(match.1)")
                }
            }
        }
        #expect(checked > 300)
    }

    @Test func countsAgreeWithTheirWords() {
        #expect(Count.expenses(1) == "1 expense")
        #expect(Count.payments(2) == "2 payments")
        let preview = SplitwisePreview(
            members: [], netMinor: [500], expenses: 1, settlements: 2, noEffect: 0, alreadyRecorded: 1)
        #expect(
            preview.summary == ["Adds 1 expense and 2 payments.", "1 row already here will be skipped."])
        #expect(preview.balance(0, "GBP") == "Is owed £5.00")
    }
}
