import Foundation
import Testing

@testable import KanalCRM

@MainActor
struct SessionTests {
    let server = FakeServer()
    let store = MemoryStore()
    let suiteName = "SessionTests-\(UUID().uuidString)"
    let defaults: UserDefaults
    let dataDirectory: URL
    let session: Session

    init() throws {
        defaults = try #require(UserDefaults(suiteName: suiteName))
        defaults.set(true, forKey: Session.installMarkerKey)
        dataDirectory = FileManager.default.temporaryDirectory.appending(path: suiteName)
        try FileManager.default.createDirectory(at: dataDirectory, withIntermediateDirectories: true)
        session = Session(
            store: store,
            http: server,
            transport: server,
            localData: LocalData(directories: [dataDirectory]),
            defaults: defaults
        )
        server.on("GET", Fixtures.discoveryPath) { _ in (200, Fixtures.discovery()) }
        server.on("POST", Fixtures.tokenPath) { _ in (200, Fixtures.tokens("access-1")) }
        server.on("GET", "/api/me") { _ in (200, Fixtures.me(roles: ["technician"])) }
        server.on("POST", Fixtures.logoutPath) { _ in (204, "") }
    }

    /// Anmeldung wie in der App; das Anmeldefenster springt mit `code-1` zurück.
    @discardableResult
    private func signIn(state: String? = nil) async throws -> (SignInRequest, Bool) {
        let request = try #require(await session.prepareSignIn(address: Fixtures.address))
        let callback = try #require(
            URL(string: "\(OIDCClient.redirectURI)?state=\(state ?? request.state)&code=code-1"))
        return (request, await session.completeSignIn(request, callback: callback))
    }

    @Test func signInLoadsTheAccount() async throws {
        let (request, signedIn) = try await signIn()

        #expect(signedIn)
        #expect(session.isSignedIn)
        #expect(!session.isBusy)
        #expect(session.message == nil)
        let expected = Account(username: "techniker1", name: "Erika Muster", roles: [.technician])
        #expect(session.account == expected)
        #expect(try store.load()?.host == Fixtures.host)
        #expect(try store.load()?.account == expected)
        #expect(try store.load()?.tokens.refreshToken == "refresh-1")

        let form = try #require(server.requests("POST", Fixtures.tokenPath).first).form
        #expect(form["code"] == "code-1")
        #expect(form["code_verifier"] == request.pkce.verifier)
        #expect(server.requests("GET", "/api/me").map(\.authorization) == ["Bearer access-1"])
    }

    @Test func accountWithoutTechnicianRoleIsNotUnlockedForTheApp() async throws {
        server.on("GET", "/api/me") { _ in (200, Fixtures.me(roles: ["dispatcher", "accounting"])) }
        try await signIn()
        #expect(session.account?.isTechnician == false)
        #expect(session.account?.roles.map(\.label) == ["Dispatcher", "Buchhaltung"])
    }

    @Test func answerForAnotherSignInIsRejected() async throws {
        let (_, signedIn) = try await signIn(state: "fremd")
        #expect(!signedIn)
        #expect(!session.isSignedIn)
        #expect(session.message == AuthError.stateMismatch.message)
        #expect(server.requests("POST", Fixtures.tokenPath).isEmpty)
        #expect(try store.load() == nil)
    }

    @Test func cancelledSignInShowsNoMessage() async throws {
        _ = try #require(await session.prepareSignIn(address: Fixtures.address))
        #expect(session.isBusy)
        session.fail(AuthError.cancelled)
        #expect(!session.isBusy)
        #expect(session.message == nil)
    }

    @Test func signInWithoutVPNSaysSo() async {
        server.failAll(with: .cannotConnectToHost)
        #expect(await session.prepareSignIn(address: Fixtures.address) == nil)
        #expect(session.message == AuthError.unreachable.message)
        #expect(!session.isBusy)
    }

    @Test func signOutEndsTheSessionAndErasesTheData() async throws {
        try await signIn()
        let file = dataDirectory.appending(path: "einsaetze.json")
        try Data("{}".utf8).write(to: file)

        await session.signOut()

        #expect(!session.isSignedIn)
        #expect(session.account == nil)
        #expect(try store.load() == nil)
        #expect(!FileManager.default.fileExists(atPath: file.path))
        let form = try #require(server.requests("POST", Fixtures.logoutPath).first).form
        #expect(form == ["client_id": "crm-app", "refresh_token": "refresh-1"])
    }

    @Test func signOutWithoutNetworkStillErasesEverything() async throws {
        try await signIn()
        server.failAll(with: .notConnectedToInternet)
        await session.signOut()
        #expect(!session.isSignedIn)
        #expect(try store.load() == nil)
    }

    @Test func restoreTakesTheStoredSessionOfTheSameServer() throws {
        let account = Account(username: "techniker1", name: "Erika Muster", roles: [.technician])
        try store.save(Fixtures.storedSession(expiresAt: .now.addingTimeInterval(300), account: account))
        session.restore(address: Fixtures.address)
        #expect(session.isSignedIn)
        #expect(session.account == account)
    }

    @Test func restoreDropsTheSessionOfAnotherServer() throws {
        try store.save(Fixtures.storedSession(host: "crm.alt.example", expiresAt: .now.addingTimeInterval(300)))
        session.restore(address: Fixtures.address)
        #expect(!session.isSignedIn)
        #expect(try store.load() == nil)
    }

    @Test func firstStartAfterInstallDropsAnOldSession() throws {
        defaults.removeObject(forKey: Session.installMarkerKey)
        try store.save(Fixtures.storedSession(expiresAt: .now.addingTimeInterval(300)))
        session.restore(address: Fixtures.address)
        #expect(!session.isSignedIn)
        #expect(try store.load() == nil)
        #expect(defaults.bool(forKey: Session.installMarkerKey))
    }

    @Test func startWhileLockedWaitsForUnlocking() throws {
        // Der Funk startet die App bei gesperrtem iPhone; Schlüsselbund und Einstellungen sind zu.
        defaults.removeObject(forKey: Session.installMarkerKey)
        try store.save(Fixtures.storedSession(expiresAt: .now.addingTimeInterval(300)))
        store.setDeviceLocked(true)
        session.restore(address: Fixtures.address)
        #expect(!session.isSignedIn)
        #expect(!defaults.bool(forKey: Session.installMarkerKey))

        defaults.set(true, forKey: Session.installMarkerKey)
        store.setDeviceLocked(false)
        session.deviceUnlocked(address: Fixtures.address)
        #expect(session.isSignedIn)
        #expect(try store.load() != nil)
    }

    @Test func unlockingDoesNotRestoreAfterANormalStart() throws {
        session.restore(address: Fixtures.address)
        try store.save(Fixtures.storedSession(expiresAt: .now.addingTimeInterval(300)))
        session.deviceUnlocked(address: Fixtures.address)
        #expect(!session.isSignedIn)
    }

    @Test func expiredSessionSignsOut() async throws {
        server.on("POST", Fixtures.tokenPath) { _ in (400, #"{"error":"invalid_grant"}"#) }
        try store.save(Fixtures.storedSession(expiresAt: .now.addingTimeInterval(-60)))
        session.restore(address: Fixtures.address)

        await session.loadAccount()

        #expect(!session.isSignedIn)
        #expect(session.message == AuthError.sessionExpired.message)
        #expect(try store.load() == nil)
    }

    @Test func withoutNetworkTheLastAccountStays() async throws {
        let account = Account(username: "techniker1", name: "Erika Muster", roles: [.technician])
        try store.save(Fixtures.storedSession(expiresAt: .now.addingTimeInterval(300), account: account))
        session.restore(address: Fixtures.address)
        server.failAll(with: .notConnectedToInternet)

        await session.loadAccount()

        #expect(session.isSignedIn)
        #expect(session.isOffline)
        #expect(session.account == account)
    }

    @Test func newServerAddressSignsOut() throws {
        try store.save(Fixtures.storedSession(expiresAt: .now.addingTimeInterval(300)))
        session.restore(address: Fixtures.address)
        session.addressChanged(to: ServerAddress("crm.neu.example"))
        #expect(!session.isSignedIn)
        #expect(try store.load() == nil)
        #expect(session.message != nil)
    }

    @Test func sameServerAddressKeepsTheSession() throws {
        try store.save(Fixtures.storedSession(expiresAt: .now.addingTimeInterval(300)))
        session.restore(address: Fixtures.address)
        session.addressChanged(to: Fixtures.address)
        #expect(session.isSignedIn)
    }
}
