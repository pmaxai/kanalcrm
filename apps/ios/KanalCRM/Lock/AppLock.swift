import Foundation
import LocalAuthentication
import Observation

/// Fragt Face ID oder den Gerätecode ab; in Tests ersetzt.
protocol DeviceOwnerAuthenticating: Sendable {
    func authenticate(reason: String) async throws
}

struct DeviceOwnerAuthentication: DeviceOwnerAuthenticating {
    func authenticate(reason: String) async throws {
        let context = LAContext()
        context.localizedCancelTitle = "Abbrechen"
        _ = try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)
    }
}

/// Sperrt die App beim Start und nach mehr als fünf Minuten im Hintergrund.
/// Entsperrt wird mit Face ID oder dem Gerätecode.
@MainActor
@Observable
final class AppLock {
    static let timeout: TimeInterval = 5 * 60

    private(set) var isLocked = true
    private(set) var isUnlocking = false
    private(set) var message: String?

    @ObservationIgnored private var backgroundSince: Date?
    private let authenticator: any DeviceOwnerAuthenticating
    private let now: () -> Date

    init(
        authenticator: any DeviceOwnerAuthenticating = DeviceOwnerAuthentication(),
        now: @escaping () -> Date = { Date() }
    ) {
        self.authenticator = authenticator
        self.now = now
    }

    /// Nach einer frischen Anmeldung mit Passwort und Zwei-Faktor-Code ist keine Abfrage nötig.
    func unlockAfterSignIn() {
        isLocked = false
        message = nil
    }

    func didEnterBackground() {
        backgroundSince = now()
    }

    func didBecomeActive() {
        if let since = backgroundSince, now().timeIntervalSince(since) > Self.timeout {
            isLocked = true
        }
        backgroundSince = nil
    }

    func unlock() async {
        guard isLocked, !isUnlocking else { return }
        isUnlocking = true
        defer { isUnlocking = false }
        do {
            try await authenticator.authenticate(reason: "KanalMax entsperren")
            isLocked = false
            message = nil
        } catch let error as LAError {
            switch error.code {
            case .userCancel, .appCancel, .systemCancel:
                message = nil
            case .passcodeNotSet:
                message = "Auf diesem iPhone ist kein Code eingerichtet. Ohne Code lässt sich die App nicht schützen."
            default:
                message = "Entsperren hat nicht geklappt. Bitte noch einmal versuchen."
            }
        } catch {
            message = "Entsperren hat nicht geklappt. Bitte noch einmal versuchen."
        }
    }
}
