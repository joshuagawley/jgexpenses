import Foundation

/// Email sign-in against Neon Auth's HTTP API (Better Auth), which has no Swift SDK.
///
/// The provider's session is a cookie. It is kept in the Keychain and sent only where it is
/// needed, rather than living in a shared cookie jar.
actor NeonIdentity {
    static let cookieKey = "neon-auth-cookies"

    private let session: URLSession
    private let secrets: SecureStore
    /// A trusted origin, which the provider requires on writes that carry a cookie.
    private let origin: String

    init(session: URLSession, secrets: SecureStore, origin: String) {
        self.session = session
        self.secrets = secrets
        self.origin = origin
    }

    func sendOtp(authUrl: String, email: String) async throws {
        try await signInStep(
            authUrl, "/email-otp/send-verification-otp", ["email": email, "type": "sign-in"])
    }

    func verifyOtp(authUrl: String, email: String, otp: String) async throws {
        try await signInStep(authUrl, "/sign-in/email-otp", ["email": email, "otp": otp])
    }

    func token(authUrl: String) async -> String? {
        guard cookies() != nil else { return nil }
        struct Token: Decodable { let token: String? }
        guard let (data, response) = try? await call(authUrl, "/token", withCookies: true),
            response.statusCode == 200,
            let token = try? JSONDecoder().decode(Token.self, from: data).token
        else { return nil }
        return token.split(separator: ".").count == 3 ? token : nil
    }

    func signOut(authUrl: String) async throws {
        guard cookies() != nil else { return }
        // Forgets the session here even if the provider cannot be told.
        defer { try? secrets.remove(Self.cookieKey) }
        _ = try await call(authUrl, "/sign-out", body: [:], withCookies: true)
    }

    private func signInStep(_ authUrl: String, _ path: String, _ body: [String: String]) async throws {
        let (data, response): (Data, HTTPURLResponse)
        do {
            (data, response) = try await call(authUrl, path, body: body)
        } catch {
            throw MobileIdentityFailure.Failure(
                rejected: false, code: nil, reason: error.localizedDescription)
        }
        if (200..<300).contains(response.statusCode) { return }
        struct Problem: Decodable { let code: String?, message: String? }
        let problem = try? JSONDecoder().decode(Problem.self, from: data)
        throw MobileIdentityFailure.Failure(
            rejected: true, code: problem?.code, reason: problem?.message)
    }

    private func call(
        _ authUrl: String, _ path: String, body: [String: String]? = nil, withCookies: Bool = false
    ) async throws -> (Data, HTTPURLResponse) {
        let base = authUrl.hasSuffix("/") ? String(authUrl.dropLast()) : authUrl
        guard let url = URL(string: base + path) else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.setValue(origin, forHTTPHeaderField: "Origin")
        if let body {
            request.httpMethod = "POST"
            request.httpBody = try JSONEncoder().encode(body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        if withCookies { request.setValue(cookies(), forHTTPHeaderField: "Cookie") }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        try saveCookies(from: http, url: url)
        return (data, http)
    }

    private func cookies() -> String? {
        (try? secrets.get(Self.cookieKey)).flatMap { $0 }
    }

    private func saveCookies(from response: HTTPURLResponse, url: URL) throws {
        guard let header = response.value(forHTTPHeaderField: "Set-Cookie") else { return }
        let updated = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": header], for: url)
        guard let merged = Self.merge(cookies(), with: updated) else {
            return try secrets.remove(Self.cookieKey)
        }
        try secrets.set(Self.cookieKey, merged)
    }

    /// Applies `Set-Cookie` values to a saved `Cookie` header; expired and empty ones are dropped.
    static func merge(_ saved: String?, with updated: [HTTPCookie], now: Date = .now) -> String? {
        var pairs = (saved ?? "").components(separatedBy: "; ").filter { !$0.isEmpty }
        for cookie in updated {
            pairs.removeAll { $0.hasPrefix(cookie.name + "=") }
            let expired = cookie.expiresDate.map { $0 <= now } ?? false
            if !expired, !cookie.value.isEmpty { pairs.append("\(cookie.name)=\(cookie.value)") }
        }
        return pairs.isEmpty ? nil : pairs.joined(separator: "; ")
    }
}
