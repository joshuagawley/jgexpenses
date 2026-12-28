import Accessibility
import Foundation
import Observation

@MainActor
@Observable
final class AppModel {
    private(set) var workspace: Workspace?
    private(set) var isSyncing = false
    private(set) var isOffline = false
    /// A failure to show the user, cleared when they dismiss it.
    var failure: Failure?
    /// Something just done, shown for a few seconds without getting in the way.
    private(set) var banner: Banner?
    /// Saved, because signing in means leaving for the email with the code, and the app may not be
    /// running by the time the user is back.
    private(set) var pendingInvite: PendingInvite? {
        didSet { defaults.set(pendingInvite?.code, forKey: Self.inviteKey) }
    }

    @ObservationIgnored private let app: any MobileAppProtocol
    @ObservationIgnored private let defaults: UserDefaults
    private static let inviteKey = "pending-invite"

    init(app: any MobileAppProtocol, defaults: UserDefaults = .standard) {
        self.app = app
        self.defaults = defaults
        pendingInvite = defaults.string(forKey: Self.inviteKey).map(PendingInvite.init)
    }

    /// Takes a link that opened the app.
    func open(_ url: URL) {
        if let code = InviteLink.code(in: url.absoluteString) { pendingInvite = PendingInvite(code: code) }
    }

    /// Forgets `invite`, unless another link has replaced it.
    func closeInvite(_ invite: PendingInvite) {
        if pendingInvite == invite { pendingInvite = nil }
    }

    func group(_ id: String) -> Group? {
        workspace?.groups.first { $0.groupId == id }
    }

    /// Shows what is saved on the device, then syncs. Runs whenever the app comes to the front.
    func becameActive() async {
        if workspace == nil || workspace?.auth.mode == .unauthenticated {
            await perform(.loadWorkspace)
        }
        await sync()
    }

    /// Being offline is a normal state here, so it is shown as such and not as a failure.
    func sync() async {
        guard !isSyncing, let workspace, workspace.auth.mode != .unauthenticated else { return }
        isSyncing = true
        defer { isSyncing = false }
        do {
            self.workspace = try await run(.syncAllGroups)
            isOffline = false
        } catch let error as MobileAppError where error.kind == "NetworkError" {
            isOffline = true
        } catch {
            await report(error, during: .syncAllGroups)
        }
    }

    func entry(_ id: String) -> LedgerEntry? {
        workspace?.groups.lazy.flatMap(\.entries).first { $0.id == id }
    }

    /// Picks up other members' changes while the app is open. The next poll covers a failure.
    func poll() async {
        guard !isSyncing, let workspace, workspace.auth.mode != .unauthenticated,
            workspace.currentUser.needsDisplayName != true
        else { return }
        if workspace.totalPendingCount > 0 || isOffline {
            await sync()
        } else if let fresh = try? await run(.refreshWorkspace) as Workspace {
            self.workspace = fresh
        }
    }

    /// Runs an operation that returns the workspace, and says whether it worked.
    @discardableResult
    func perform(_ operation: Operation) async -> Bool {
        do {
            workspace = try await run(operation)
            return true
        } catch {
            await report(error, during: operation)
            return false
        }
    }

    /// Saves a ledger change on the device, then sends it without making the caller wait.
    func change(_ operation: Operation) async -> Bool {
        guard await perform(operation) else { return false }
        Task { await sync() }
        return true
    }

    /// Runs an operation whose result also carries the workspace.
    func update<Result: WorkspaceResult>(_ operation: Operation) async -> Result? {
        guard let result: Result = await load(operation) else { return nil }
        workspace = result.workspace
        return result
    }

    /// Runs an operation that returns something other than the workspace.
    func load<Result: Decodable>(_ operation: Operation) async -> Result? {
        do {
            return try await run(operation)
        } catch {
            await report(error, during: operation)
            return nil
        }
    }

    /// Loads what a screen shows, for it to say in place when that is missing. Being offline is not
    /// a failure to alert anyone to, but anything else is.
    func fetch<Value: Decodable>(_ operation: Operation) async -> Result<Value, LoadFailure> {
        do {
            return .success(try await run(operation))
        } catch let error as MobileAppError where error.kind == "NetworkError" {
            return .failure(.offline)
        } catch {
            await report(error, during: operation)
            return .failure(.other)
        }
    }

    /// The official rate for a day. Without one the expense keeps an estimate, so failing is fine.
    func dayRate(from: String, to: String, date: String) async -> DayRate? {
        try? await run(.loadDayRate(from: from, to: to, date: date))
    }

    /// Everything the server holds about the user, as JSON.
    func exportAccount() async -> Data? {
        do {
            return try await execute(.exportAccountData)
        } catch {
            await report(error, during: .exportAccountData)
            return nil
        }
    }

    /// Takes a transaction out of the inbox, with a chance to put it back.
    func dismiss(_ item: BankTransaction) async {
        guard await perform(.dismissBankTransaction(bankId: item.id)) else { return }
        show(
            Banner(
                message: String(localized: "\(item.merchant) marked as not shared"),
                undo: .restoreBankTransaction(bankId: item.id)))
    }

    /// Says that something worked, without asking for an answer.
    func announce(_ message: String) { show(Banner(message: message, undo: nil)) }

    private func show(_ new: Banner) {
        banner = new
        AccessibilityNotification.Announcement(new.message).post()
    }

    func closeBanner() { banner = nil }

    func undo(_ operation: Operation) async {
        banner = nil
        await perform(operation)
    }

    func sendCode(to email: String) async -> Bool { await send(.sendEmailOtp(email: email)) }

    /// Runs an operation that returns nothing, and says whether it worked.
    func send(_ operation: Operation) async -> Bool {
        do {
            _ = try await execute(operation)
            return true
        } catch {
            await report(error, during: operation)
            return false
        }
    }

    private func execute(_ operation: Operation) async throws -> Data {
        let json = String(decoding: try JSONEncoder().encode(operation), as: UTF8.self)
        return Data(try await app.execute(operation: json).utf8)
    }

    private func run<Result: Decodable>(_ operation: Operation) async throws -> Result {
        try JSONDecoder().decode(Result.self, from: await execute(operation))
    }

    private func report(_ error: any Error, during operation: Operation) async {
        let title = operation.failureTitle
        guard case .Failed(let kind, let problem, _, _, _)? = error as? MobileAppError else {
            failure = Failure(title: title, message: Problem.unexpected.text)
            return
        }
        failure = Failure(title: title, message: problem.text)
        if kind == "UnauthenticatedError", workspace?.auth.mode == .oidc {
            workspace = (try? await run(.signOut)) ?? workspace
        }
    }
}

/// What did not work, and why or what to do about it.
struct Failure: Equatable {
    let title: String
    let message: String
}

/// Says what was done, with the operation that takes it back if there is one.
struct Banner: Identifiable {
    let id = UUID()
    let message: String
    let undo: Operation?
}

/// Why a screen has nothing to show.
enum LoadFailure: Error { case offline, other }

extension MobileAppError {
    var kind: String {
        switch self {
        case .Failed(let kind, _, _, _, _): kind
        }
    }
}
