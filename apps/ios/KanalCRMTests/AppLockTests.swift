import Foundation
import LocalAuthentication
import Testing

@testable import KanalCRM

/// Statt Face ID: gelingt oder scheitert mit dem vorgegebenen Fehler.
private struct StubAuthenticator: DeviceOwnerAuthenticating {
    var error: (any Error)?

    func authenticate(reason: String) async throws {
        if let error { throw error }
    }
}

@MainActor
struct AppLockTests {
    @Test func startsLockedAndUnlocksWithFaceID() async {
        let lock = AppLock(authenticator: StubAuthenticator())
        #expect(lock.isLocked)
        await lock.unlock()
        #expect(!lock.isLocked)
        #expect(lock.message == nil)
    }

    @Test func failedFaceIDKeepsItLocked() async {
        let lock = AppLock(authenticator: StubAuthenticator(error: LAError(.authenticationFailed)))
        await lock.unlock()
        #expect(lock.isLocked)
        #expect(lock.message != nil)
    }

    @Test func cancelKeepsItLockedWithoutMessage() async {
        let lock = AppLock(authenticator: StubAuthenticator(error: LAError(.userCancel)))
        await lock.unlock()
        #expect(lock.isLocked)
        #expect(lock.message == nil)
    }

    @Test func missingDevicePasscodeIsExplained() async {
        let lock = AppLock(authenticator: StubAuthenticator(error: LAError(.passcodeNotSet)))
        await lock.unlock()
        #expect(lock.isLocked)
        #expect(lock.message?.contains("kein Code") == true)
    }

    @Test func freshSignInNeedsNoFaceID() {
        let lock = AppLock(authenticator: StubAuthenticator(error: LAError(.authenticationFailed)))
        lock.unlockAfterSignIn()
        #expect(!lock.isLocked)
    }

    @Test func fiveMinutesInTheBackgroundAreFine() {
        var now = Date(timeIntervalSince1970: 1_800_000_000)
        let lock = AppLock(authenticator: StubAuthenticator(), now: { now })
        lock.unlockAfterSignIn()
        lock.didEnterBackground()
        now += 300
        lock.didBecomeActive()
        #expect(!lock.isLocked)
    }

    @Test func longerInTheBackgroundLocks() {
        var now = Date(timeIntervalSince1970: 1_800_000_000)
        let lock = AppLock(authenticator: StubAuthenticator(), now: { now })
        lock.unlockAfterSignIn()
        lock.didEnterBackground()
        now += 301
        lock.didBecomeActive()
        #expect(lock.isLocked)
    }

    @Test func becomingActiveWithoutBackgroundKeepsItUnlocked() {
        var now = Date(timeIntervalSince1970: 1_800_000_000)
        let lock = AppLock(authenticator: StubAuthenticator(), now: { now })
        lock.unlockAfterSignIn()
        now += 3_600
        lock.didBecomeActive()
        #expect(!lock.isLocked)
    }
}

struct KeychainSessionStoreTests {
    @Test func savesLoadsReplacesAndDeletes() throws {
        let store = KeychainSessionStore(service: "com.antalyse.kanalcrm.tests.\(UUID().uuidString)")
        #expect(try store.load() == nil)

        let first = Fixtures.storedSession(expiresAt: Date(timeIntervalSince1970: 1_800_000_300))
        try store.save(first)
        #expect(try store.load() == first)

        var second = first
        second.tokens.accessToken = "access-2"
        second.account = Account(username: "techniker1", name: nil, roles: [.technician])
        try store.save(second)
        #expect(try store.load() == second)

        try store.delete()
        #expect(try store.load() == nil)
        try store.delete()
    }
}

struct LocalDataTests {
    @Test func eraseEmptiesTheDirectoriesButKeepsThem() throws {
        let files = FileManager.default
        let directory = files.temporaryDirectory.appending(path: "LocalDataTests-\(UUID().uuidString)")
        try files.createDirectory(at: directory.appending(path: "fotos"), withIntermediateDirectories: true)
        try Data("1".utf8).write(to: directory.appending(path: "einsaetze.json"))
        try Data("2".utf8).write(to: directory.appending(path: "fotos/vorher.heic"))

        LocalData(directories: [directory]).eraseAll()

        #expect(files.fileExists(atPath: directory.path))
        #expect(try files.contentsOfDirectory(atPath: directory.path).isEmpty)
        try files.removeItem(at: directory)
    }
}
