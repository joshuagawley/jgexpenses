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
        Form {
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
                Text("JGExpenses")
                    .font(.largeTitle.bold())
                    .foregroundStyle(Theme.textPrimary)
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
            }
            if codeSent {
                Section {
                    Button("Resend code") { busy { _ = await model.sendCode(to: trimmedEmail) } }
                    Button("Use a different email") {
                        codeSent = false
                        code = ""
                    }
                }
                .disabled(isBusy)
            }
            if !auth.devUsers.isEmpty {
                Section("Dev persona") {
                    ForEach(auth.devUsers) { user in
                        Button(user.displayName) {
                            busy { await model.perform(.switchDevUser(userId: user.userId)) }
                        }
                    }
                }
            }
        }
        .ledgerBackground()
    }

    private var buttonTitle: String {
        if codeSent { return isBusy ? "Signing in…" : "Verify and sign in" }
        return isBusy ? "Sending code…" : "Send sign-in code"
    }

    private func submit() {
        busy {
            if codeSent {
                if await model.perform(.verifyEmailOtp(email: trimmedEmail, otp: code)) {
                    await model.sync()
                }
            } else {
                codeSent = await model.sendCode(to: trimmedEmail)
            }
        }
    }

    private func busy(_ work: @escaping () async -> Void) {
        isBusy = true
        Task {
            await work()
            isBusy = false
        }
    }
}

struct CompleteProfileView: View {
    @Environment(AppModel.self) private var model
    @State private var name = ""
    @State private var isBusy = false

    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        Form {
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
                    isBusy = true
                    Task {
                        await model.perform(.updateDisplayName(trimmed))
                        isBusy = false
                    }
                }
                .disabled(trimmed.isEmpty || trimmed.count > 80)
            }
            Section {
                Button("Sign out") { Task { await model.perform(.signOut) } }.disabled(isBusy)
            }
        }
        .ledgerBackground()
    }
}

struct PrimaryButton: View {
    let title: String
    let isBusy: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title).fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 32)
        }
        .buttonStyle(.borderedProminent)
        .tint(Theme.action)
        .disabled(isBusy)
        .listRowInsets(EdgeInsets())
        .listRowBackground(Color.clear)
    }
}
