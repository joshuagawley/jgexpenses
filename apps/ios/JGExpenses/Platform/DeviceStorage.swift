import Foundation

/// The core's key-value storage: one file per key, except the session, which is a secret.
actor DeviceStorage {
    /// `SESSION_KEY` in `jgexpenses-app-core`.
    static let sessionKey = "jgexpenses:auth:oidc-session"

    private let directory: URL
    private let secrets: SecureStore

    init(directory: URL, secrets: SecureStore) {
        self.directory = directory
        self.secrets = secrets
    }

    /// The Keychain outlives the app, so a new install clears what an earlier one left there.
    private func prepare() throws {
        if FileManager.default.fileExists(atPath: directory.path) { return }
        secrets.removeAll()
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }

    private func file(_ key: String) throws -> URL {
        try prepare()
        let name = key.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? key
        return directory.appendingPathComponent(name, isDirectory: false)
    }

    func get(_ key: String) throws -> String? {
        let file = try file(key)
        if key == Self.sessionKey { return try secrets.get(key) }
        do {
            return try String(contentsOf: file, encoding: .utf8)
        } catch CocoaError.fileReadNoSuchFile {
            return nil
        }
    }

    func set(_ key: String, _ value: String) throws {
        let file = try file(key)
        if key == Self.sessionKey { return try secrets.set(key, value) }
        try Data(value.utf8).write(
            to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    func remove(_ key: String) throws {
        let file = try file(key)
        if key == Self.sessionKey { return try secrets.remove(key) }
        do {
            try FileManager.default.removeItem(at: file)
        } catch CocoaError.fileNoSuchFile {}
    }
}
