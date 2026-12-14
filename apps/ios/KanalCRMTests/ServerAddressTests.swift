import Foundation
import Testing

@testable import KanalCRM

struct ServerAddressTests {
    @Test func acceptsAHostname() throws {
        let address = try #require(ServerAddress("crm.firma.example"))
        #expect(address.host == "crm.firma.example")
        #expect(address.baseURL.absoluteString == "https://crm.firma.example")
        #expect(address.apiURL.absoluteString == "https://crm.firma.example/api")
    }

    @Test func acceptsASingleLabelAndAnIPv4Address() {
        #expect(ServerAddress("crm")?.host == "crm")
        #expect(ServerAddress("192.0.2.10")?.host == "192.0.2.10")
    }

    @Test func normalizesHttpsPrefixSlashCaseAndSpaces() {
        #expect(ServerAddress("  HTTPS://CRM.Firma.Example/ \n")?.host == "crm.firma.example")
    }

    @Test(arguments: [
        "",
        "   ",
        "http://crm.firma.example",
        "crm.firma.example/api",
        "crm.firma.example:8443",
        "https://crm.firma.example/auth",
        "crm..firma.example",
        ".crm.firma.example",
        "-crm.firma.example",
        "crm-.firma.example",
        "crm firma.example",
        "crm.käse.example",
        "benutzer@crm.firma.example",
        String(repeating: "a", count: 64) + ".example",
    ])
    func rejectsEverythingButAHostname(input: String) {
        #expect(ServerAddress(input) == nil)
    }
}
