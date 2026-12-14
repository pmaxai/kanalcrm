import Foundation
import Testing

@testable import KanalCRM

/// Jede Prüfung bekommt eigene, leere Einstellungen.
@MainActor
struct ServerSettingsTests {
    private let suiteName = "ServerSettingsTests-\(UUID().uuidString)"
    private let defaults: UserDefaults

    init() throws {
        defaults = try #require(UserDefaults(suiteName: suiteName))
    }

    @Test func hasNoAddressAtFirst() {
        let settings = ServerSettings(defaults: defaults)
        #expect(settings.address == nil)
        #expect(!settings.isManaged)
        #expect(!settings.managedHostIsInvalid)
        defaults.removePersistentDomain(forName: suiteName)
    }

    @Test func remembersAnEnteredAddress() throws {
        let settings = ServerSettings(defaults: defaults)
        settings.enter(try #require(ServerAddress("crm.firma.example")))
        #expect(settings.address?.host == "crm.firma.example")

        let again = ServerSettings(defaults: defaults)
        #expect(again.address?.host == "crm.firma.example")
        #expect(!again.isManaged)
        defaults.removePersistentDomain(forName: suiteName)
    }

    @Test func managedAddressWinsAndCannotBeChanged() throws {
        defaults.set("crm.eigene.example", forKey: ServerSettings.enteredHostKey)
        defaults.set(
            [ServerSettings.managedHostKey: "crm.mdm.example"],
            forKey: ServerSettings.managedConfigurationKey
        )
        let settings = ServerSettings(defaults: defaults)
        #expect(settings.isManaged)
        #expect(settings.address?.host == "crm.mdm.example")

        settings.enter(try #require(ServerAddress("crm.anders.example")))
        #expect(settings.address?.host == "crm.mdm.example")
        #expect(defaults.string(forKey: ServerSettings.enteredHostKey) == "crm.eigene.example")
        defaults.removePersistentDomain(forName: suiteName)
    }

    @Test func reportsAnInvalidManagedAddress() {
        defaults.set(
            [ServerSettings.managedHostKey: "https://crm.mdm.example/pfad"],
            forKey: ServerSettings.managedConfigurationKey
        )
        let settings = ServerSettings(defaults: defaults)
        #expect(!settings.isManaged)
        #expect(settings.managedHostIsInvalid)
        #expect(settings.address == nil)
        defaults.removePersistentDomain(forName: suiteName)
    }

    @Test func reloadPicksUpANewManagedConfiguration() {
        let settings = ServerSettings(defaults: defaults)
        #expect(!settings.isManaged)
        defaults.set(
            [ServerSettings.managedHostKey: "crm.mdm.example"],
            forKey: ServerSettings.managedConfigurationKey
        )
        settings.reload()
        #expect(settings.address?.host == "crm.mdm.example")
        defaults.removePersistentDomain(forName: suiteName)
    }
}
