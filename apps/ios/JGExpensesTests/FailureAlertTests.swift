import SwiftUI
import Testing

@testable import JGExpenses

/// Moves real sheets in the test app's window, as those used to take an alert down with them.
@MainActor
@Suite(.serialized)
struct FailureAlertTests {
    @Observable
    final class Screen {
        var showsList = false
        var showsForm = false
        var asks = false
    }

    private struct Host: View {
        @Bindable var screen: Screen

        var body: some View {
            Color.clear
                .sheet(isPresented: $screen.showsList) { ListSheet(screen: screen) }
                .failureAlert()
        }
    }

    private struct ListSheet: View {
        @Bindable var screen: Screen

        var body: some View {
            List { Text("List") }
                .sheet(isPresented: $screen.showsForm) { Text("Form") }
                .confirmationDialog("Sure?", isPresented: $screen.asks) { Button("Yes") {} }
        }
    }

    enum Move { case formOpens, formCloses, dialogClosesAndFormOpens }

    private let model = AppModel(app: FailingApp(kind: "ApiError"))
    private let screen = Screen()
    private let scene: UIWindowScene
    private let window: UIWindow

    init() throws {
        scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: Host(screen: screen).environment(model))
        window.makeKeyAndVisible()
    }

    private func pause(_ ms: Int) async throws { try await Task.sleep(for: .milliseconds(ms)) }

    private var alertTitle: String? {
        let alertWindow = scene.windows.first { !$0.isHidden && $0.windowLevel == .alert }
        return (alertWindow?.rootViewController?.presentedViewController as? UIAlertController)?.title
    }

    private var sheetCount: Int {
        sequence(first: window.rootViewController, next: { $0?.presentedViewController })
            .prefix { $0 != nil }.count - 1
    }

    /// `delay` is how long after the failure the sheet moves, in milliseconds.
    @Test(arguments: [Move.formOpens, .formCloses, .dialogClosesAndFormOpens], [20, 0])
    func outlastsAMovingSheet(move: Move, delay: Int) async throws {
        defer { window.isHidden = true }
        try await pause(50)
        screen.showsList = true
        try await pause(700)
        if move == .formCloses { screen.showsForm = true }
        if move == .dialogClosesAndFormOpens { screen.asks = true }
        if move != .formOpens { try await pause(700) }

        model.failure = Failure(title: "First", message: "")
        try await pause(delay)
        screen.asks = false
        screen.showsForm = move != .formCloses
        try await pause(1000)

        #expect(alertTitle == "First")
        #expect(sheetCount == (move == .formCloses ? 1 : 2))
        model.failure = nil
        try await pause(50)
        #expect(alertTitle == nil)
    }

    @Test func showsTheLatestFailure() async throws {
        defer { window.isHidden = true }
        try await pause(50)
        model.failure = Failure(title: "First", message: "")
        try await pause(600)
        model.failure = Failure(title: "Second", message: "")
        try await pause(50)
        #expect(alertTitle == "Second")
        model.failure = nil
        try await pause(50)
        #expect(alertTitle == nil)
    }
}
