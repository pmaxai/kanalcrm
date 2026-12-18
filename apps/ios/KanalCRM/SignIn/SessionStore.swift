import Foundation
import Security

/// Ablage der Anmeldung; in der App der Schlüsselbund, in Tests ein Speicher im Arbeitsspeicher.
protocol SessionStore: Sendable {
    func load() throws -> StoredSession?
    func save(_ session: StoredSession) throws
    func delete() throws
}

struct KeychainError: Error, Equatable {
    let status: OSStatus

    /// Das iPhone ist gesperrt, etwa wenn der Funk die App im Hintergrund startet (ADR 0028).
    var isDeviceLocked: Bool {
        status == errSecInteractionNotAllowed
    }
}

/// Legt die Anmeldung im Schlüsselbund ab: nur auf diesem Gerät, nur bei entsperrtem Gerät lesbar,
/// nicht in Backups.
struct KeychainSessionStore: SessionStore {
    let service: String
    private let account = "current"

    init(service: String = "com.antalyse.kanalcrm.session") {
        self.service = service
    }

    func load() throws -> StoredSession? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        switch status {
        case errSecSuccess:
            guard let data = item as? Data else { throw KeychainError(status: errSecDecode) }
            return try JSONDecoder().decode(StoredSession.self, from: data)
        case errSecItemNotFound:
            return nil
        default:
            throw KeychainError(status: status)
        }
    }

    func save(_ session: StoredSession) throws {
        let data = try JSONEncoder().encode(session)
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        ]
        var status = SecItemUpdate(baseQuery as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            let item = baseQuery.merging(attributes) { _, new in new }
            status = SecItemAdd(item as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }

    func delete() throws {
        let status = SecItemDelete(baseQuery as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw KeychainError(status: status)
        }
    }

    private var baseQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }
}
