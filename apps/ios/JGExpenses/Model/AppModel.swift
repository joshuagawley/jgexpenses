import Foundation
import Observation

@MainActor
@Observable
final class AppModel {
    private(set) var workspace: Workspace?
    private(set) var isSyncing = false
    private(set) var isOffline = false
    /// A failure to show the user, cleared when they dismiss it.
    var failure: String?

    @ObservationIgnored private let app: any MobileAppProtocol

    init(app: any MobileAppProtocol) {
        self.app = app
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
            await report(error)
        }
    }

    /// Runs an operation that returns the workspace, and says whether it worked.
    @discardableResult
    func perform(_ operation: Operation) async -> Bool {
        do {
            workspace = try await run(operation)
            return true
        } catch {
            await report(error)
            return false
        }
    }

    /// Saves a ledger change on the device, then sends it without making the caller wait.
    func change(_ operation: Operation) async -> Bool {
        guard await perform(operation) else { return false }
        Task { await sync() }
        return true
    }

    func sendCode(to email: String) async -> Bool {
        do {
            _ = try await execute(.sendEmailOtp(email: email))
            return true
        } catch {
            await report(error)
            return false
        }
    }

    private func execute(_ operation: Operation) async throws -> Data {
        let json = String(decoding: try JSONEncoder().encode(operation), as: UTF8.self)
        return Data(try await app.execute(operation: json).utf8)
    }

    private func run(_ operation: Operation) async throws -> Workspace {
        try JSONDecoder().decode(Workspace.self, from: await execute(operation))
    }

    private func report(_ error: any Error) async {
        guard case .Failed(let kind, let reason, _, _)? = error as? MobileAppError else {
            failure = "Something went wrong. Please try again."
            return
        }
        failure = reason
        if kind == "UnauthenticatedError", workspace?.auth.mode == .oidc {
            workspace = (try? await run(.signOut)) ?? workspace
        }
    }
}

extension MobileAppError {
    var kind: String {
        switch self {
        case .Failed(let kind, _, _, _): kind
        }
    }
}
