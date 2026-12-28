import SwiftUI

struct SignInView: View {
    let auth: AuthState
    @Environment(AppModel.self) private var model
    @State private var email = ""
    @State private var code = ""
    @State private var codeSent = false
    @State private var isBusy = false

    private var trimmedEmail: String { email.trimmingCharacters(in: .whitespaces) }
    private var canSubmit: Bool {
        codeSent ? code.count == 6 : trimmedEmail.contains("@")
    }

    var body: some View {
        CardForm {
            Section {
                if codeSent {
                    TextField("Verification code", text: $code)
                        .textContentType(.oneTimeCode)
                        .keyboardType(.numberPad)
                        .monospacedDigit()
                } else {
                    TextField("Email address", text: $email)
                        .textContentType(.emailAddress)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }
            } header: {
                VStack(alignment: .leading, spacing: DesignTokens.spacingSm) {
                    Text("JGExpenses")
                        .font(.largeTitle.bold())
                        .foregroundStyle(Theme.textPrimary)
                    if model.pendingInvite != nil {
                        Text("Sign in to join the group you were invited to.")
                            .font(.body)
                            .foregroundStyle(Theme.textPrimary)
                    }
                }
                .textCase(nil)
                .padding(.bottom, DesignTokens.spacingMd)
            } footer: {
                Text(
                    codeSent
                        ? "Enter the 6-digit code sent to \(trimmedEmail)."
                        : "We will email you a code to sign in with.")
            }
            Section {
                PrimaryButton(title: buttonTitle, isBusy: isBusy, action: submit)
                    .disabled(!canSubmit)
                if codeSent { codeActions.disabled(isBusy) }
            }
            if !auth.devUsers.isEmpty {
                Section("Dev persona") {
                    ForEach(auth.devUsers) { user in
                        Button(user.displayName) {
                            $isBusy.during { await model.perform(.switchDevUser(userId: user.userId)) }
                        }
                    }
                }
            }
        }
        .ledgerBackground()
    }

    private var codeActions: some View {
        ViewThatFits(in: .horizontal) {
            HStack {
                resendButton
                Spacer()
                changeEmailButton
            }
            VStack(alignment: .leading, spacing: 0) {
                resendButton
                changeEmailButton
            }
        }
        .plainActionRow()
    }

    private var resendButton: some View {
        TextButton("Resend code", variant: .link) {
            $isBusy.during { _ = await model.sendCode(to: trimmedEmail) }
        }
    }

    private var changeEmailButton: some View {
        TextButton("Use a different email", variant: .ghost) {
            codeSent = false
            code = ""
        }
    }

    private var buttonTitle: LocalizedStringResource {
        if codeSent { return isBusy ? "Signing in…" : "Verify and sign in" }
        return isBusy ? "Sending code…" : "Send sign-in code"
    }

    private func submit() {
        $isBusy.during {
            if codeSent {
                if await model.perform(.verifyEmailOtp(email: trimmedEmail, otp: code)) {
                    await model.sync()
                }
            } else {
                codeSent = await model.sendCode(to: trimmedEmail)
            }
        }
    }
}

struct CompleteProfileView: View {
    @Environment(AppModel.self) private var model
    @State private var name = ""
    @State private var isBusy = false

    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        CardForm {
            Section {
                TextField("Display name", text: $name).textContentType(.name)
            } header: {
                Text("Set your display name")
                    .font(.title.bold())
                    .foregroundStyle(Theme.textPrimary)
                    .textCase(nil)
            } footer: {
                Text("Choose the name other members see when splitting expenses.")
            }
            Section {
                PrimaryButton(title: isBusy ? "Saving…" : "Continue", isBusy: isBusy) {
                    $isBusy.during { await model.perform(.updateDisplayName(trimmed)) }
                }
                .disabled(trimmed.isEmpty || trimmed.count > 80)
                TextButton("Sign out", variant: .ghost) {
                    Task { await model.perform(.signOut) }
                }
                .disabled(isBusy)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .plainActionRow()
            }
        }
        .ledgerBackground()
    }
}

struct PrimaryButton: View {
    let title: LocalizedStringResource
    let isBusy: Bool
    let action: () -> Void
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        Button(action: action) {
            Text(title).fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 32)
                .foregroundStyle(isEnabled && !isBusy ? Theme.textInverse : Theme.textPrimary)
        }
        .buttonStyle(.borderedProminent)
        .tint(Theme.action)
        .disabled(isBusy)
        .listRowInsets(EdgeInsets())
        .cardFill(.plain)
    }
}

/// A quiet action beneath a primary button, matching the web app's `link` and `ghost` variants.
private struct TextButton: View {
    enum Variant { case link, ghost }

    let title: LocalizedStringResource
    let variant: Variant
    let action: () -> Void
    @Environment(\.isEnabled) private var isEnabled

    init(_ title: LocalizedStringResource, variant: Variant, action: @escaping () -> Void) {
        self.title = title
        self.variant = variant
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Text(title)
                .fontWeight(variant == .link ? .semibold : .medium)
                .foregroundStyle(variant == .link ? Theme.link : Theme.textSecondary)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        // Borderless keeps each button's tap target separate within a form row.
        .buttonStyle(.borderless)
        .opacity(isEnabled ? 1 : 0.5)
    }
}

extension View {
    /// Lays a form row directly on the canvas, without the card behind it.
    fileprivate func plainActionRow() -> some View {
        cardFill(.plain).listRowSeparator(.hidden)
    }
}
