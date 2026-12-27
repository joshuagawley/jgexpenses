import SwiftUI

extension View {
    /// Shows the model's failures above everything else on screen, sheets included. For the root only.
    func failureAlert() -> some View { modifier(FailureAlert()) }
}

private struct FailureAlert: ViewModifier {
    @Environment(AppModel.self) private var model

    func body(content: Content) -> some View {
        content.onChange(of: model.failure, initial: true) { FailurePresenter.shared.update(from: model) }
    }
}

/// Alerts in a window of its own. An alert that belongs to a sheet, or to what is under one, is lost
/// without a word when it appears while the sheet is opening or closing.
@MainActor
private final class FailurePresenter {
    /// One for the app, as its windows share a model and would each show the same failure.
    static let shared = FailurePresenter()

    private var window: UIWindow?
    private var alert: UIAlertController?
    private var shown: Failure?
    /// What had the keyboard before.
    private weak var previousKeyWindow: UIWindow?

    func update(from model: AppModel) {
        guard let failure = model.failure else { return close() }
        if let alert {
            // One that is on its way out shows the next failure when it has gone.
            if !alert.isBeingDismissed { fill(alert, with: failure) }
        } else {
            show(failure, from: model)
        }
    }

    private func show(_ failure: Failure, from model: AppModel) {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first
        else { return }
        let alert = UIAlertController(title: nil, message: nil, preferredStyle: .alert)
        fill(alert, with: failure)
        alert.addAction(
            UIAlertAction(title: String(localized: "OK"), style: .default) { [weak self, weak model] _ in
                guard let self, let model else { return }
                let next = model.failure == shown ? nil : model.failure
                close()
                if let next { show(next, from: model) } else { model.failure = nil }
            })

        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert
        window.rootViewController = UIViewController()
        previousKeyWindow = scene.keyWindow
        window.makeKeyAndVisible()
        window.rootViewController?.present(alert, animated: true)
        (self.window, self.alert) = (window, alert)
    }

    private func fill(_ alert: UIAlertController, with failure: Failure) {
        (alert.title, alert.message) = (failure.title, failure.message)
        shown = failure
    }

    private func close() {
        guard let window else { return }
        window.isHidden = true
        previousKeyWindow?.makeKey()
        (self.window, alert, shown) = (nil, nil, nil)
    }
}
