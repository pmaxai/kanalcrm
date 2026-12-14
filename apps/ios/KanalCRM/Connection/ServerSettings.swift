import Foundation
import Observation

/// Woher die App die Adresse des CRM kennt: aus der App-Konfiguration der Geräteverwaltung
/// (Mosyle, Schlüssel `crmHost`) oder aus einer einmaligen Eingabe auf dem Gerät.
/// Die Vorgabe der Geräteverwaltung geht immer vor und ist in der App nicht änderbar.
@MainActor
@Observable
final class ServerSettings {
    /// Unter diesem Schlüssel legt iOS die App-Konfiguration des MDM ab.
    static let managedConfigurationKey = "com.apple.configuration.managed"
    /// Schlüssel für die Adresse in der App-Konfiguration, wie `CRM_HOST` in `infra/.env`.
    static let managedHostKey = "crmHost"
    /// Schlüssel für die auf dem Gerät eingegebene Adresse.
    static let enteredHostKey = "enteredCrmHost"

    private(set) var managedAddress: ServerAddress?
    private(set) var enteredAddress: ServerAddress?
    /// Die Geräteverwaltung gibt eine Adresse vor, die kein gültiger Hostname ist.
    private(set) var managedHostIsInvalid = false

    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        reload()
    }

    /// Die Adresse, mit der sich die App verbindet.
    var address: ServerAddress? {
        managedAddress ?? enteredAddress
    }

    /// Die Adresse kommt von der Geräteverwaltung.
    var isManaged: Bool {
        managedAddress != nil
    }

    /// Liest beide Quellen neu, z. B. wenn die Geräteverwaltung die Konfiguration ändert.
    func reload() {
        let managed = defaults.dictionary(forKey: Self.managedConfigurationKey)?[Self.managedHostKey] as? String
        managedAddress = managed.flatMap { ServerAddress($0) }
        managedHostIsInvalid = managed != nil && managedAddress == nil
        enteredAddress = defaults.string(forKey: Self.enteredHostKey).flatMap { ServerAddress($0) }
    }

    /// Merkt sich eine eingegebene Adresse. Gibt die Geräteverwaltung eine vor, ändert sich nichts.
    func enter(_ address: ServerAddress) {
        guard !isManaged else { return }
        defaults.set(address.host, forKey: Self.enteredHostKey)
        enteredAddress = address
    }
}
