import Foundation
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
    }
}

struct LedgerDateTests {
    @Test func readsTheDayWithoutMovingItBetweenTimeZones() {
        let date = LedgerDate("2026-12-14T23:59:59Z")
        #expect([date.day, date.month, date.monthYear] == ["14", "Dec", "December 2026"])
        #expect(LedgerDate("nonsense").monthYear == "Unknown")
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
        let model = AppModel(app: MobileApp(platform: platform))

        await model.becameActive()
        #expect(model.workspace?.auth.mode == .unauthenticated)
        #expect(model.failure == nil)

        #expect(await model.sendCode(to: "a@example.com") == false)
        #expect(model.failure?.contains("connection") == true)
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
