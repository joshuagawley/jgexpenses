import Foundation
import OSLog

/// Lends the device's networking, storage and sign-in to the shared Rust app.
final class DevicePlatform: MobilePlatform {
    private let origin: String
    private let session: URLSession
    private let storage: DeviceStorage
    private let identity: NeonIdentity
    private let log = Logger(subsystem: "com.jgexpenses", category: "core")

    init(origin: String, directory: URL, secrets: SecureStore) {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCache = nil
        session = URLSession(configuration: configuration)
        self.origin = origin
        storage = DeviceStorage(directory: directory, secrets: secrets)
        identity = NeonIdentity(session: session, secrets: secrets, origin: origin)
    }

    /// The server this build talks to, which also serves the web app.
    static var serverOrigin: String {
        guard let origin = Bundle.main.object(forInfoDictionaryKey: "JGServerOrigin") as? String else {
            fatalError("JGServerOrigin is missing from Info.plist")
        }
        return origin
    }

    static func standard() -> DevicePlatform {
        DevicePlatform(
            origin: serverOrigin,
            directory: .applicationSupportDirectory.appending(path: "storage"),
            secrets: SecureStore(service: "com.jgexpenses"))
    }

    func http(request: MobileHttpRequest) async throws -> MobileHttpResponse {
        guard let url = URL(string: origin + request.path) else {
            throw MobilePlatformError.Failed(reason: "Bad path")
        }
        var outgoing = URLRequest(url: url)
        outgoing.httpMethod = request.method
        // Sending can carry a photo. Reading does not, and the app works from saved data meanwhile.
        outgoing.timeoutInterval = request.method == "GET" ? 15 : 30
        if let body = request.body {
            outgoing.httpBody = Data(body.utf8)
            outgoing.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        for (name, value) in request.headers { outgoing.setValue(value, forHTTPHeaderField: name) }
        do {
            let (data, response) = try await session.data(for: outgoing)
            guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
            return MobileHttpResponse(
                status: UInt16(response.statusCode),
                body: String(decoding: data, as: UTF8.self),
                retryAfter: response.value(forHTTPHeaderField: "Retry-After"))
        } catch {
            throw failed(error)
        }
    }

    func storageGet(key: String) async throws -> String? {
        do { return try await storage.get(key) } catch { throw failed(error) }
    }

    func storageSet(key: String, value: String) async throws {
        do { try await storage.set(key, value) } catch { throw failed(error) }
    }

    func storageRemove(key: String) async throws {
        do { try await storage.remove(key) } catch { throw failed(error) }
    }

    func warn(message: String) {
        log.warning("\(message, privacy: .private)")
    }

    func identityToken(authUrl: String, forceRefresh _: Bool) async -> String? {
        await identity.token(authUrl: authUrl)
    }

    func identitySendOtp(authUrl: String, email: String) async throws {
        try await identity.sendOtp(authUrl: authUrl, email: email)
    }

    func identityVerifyOtp(authUrl: String, email: String, otp: String) async throws {
        try await identity.verifyOtp(authUrl: authUrl, email: email, otp: otp)
    }

    func identitySignOut(authUrl: String) async throws {
        do { try await identity.signOut(authUrl: authUrl) } catch { throw failed(error) }
    }

    private func failed(_ error: any Error) -> MobilePlatformError {
        .Failed(reason: String(describing: error))
    }
}
