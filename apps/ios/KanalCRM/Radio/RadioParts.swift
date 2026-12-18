import Foundation
import Security

/// Was Push-to-Talk und der Medienserver der App melden. Beide melden aus beliebigen Threads, auch
/// bei gesperrtem iPhone und ohne Oberfläche; `RadioModel` arbeitet die Ereignisse der Reihe nach ab.
enum RadioEvent: Equatable, Sendable {
    /// Das iPhone ist im Kanal, auch nach einem Neustart wiederhergestellt.
    case joined(UUID)
    case joinFailed(String)
    /// Der Kanal ist verlassen, etwa über die Anzeige von Push-to-Talk.
    case left(UUID)
    /// Push-Token für Apples Push-to-Talk, hexadezimal.
    case pushToken(String)
    /// Die Sprechtaste ist gedrückt, in der App oder auf dem Sperrbildschirm.
    case transmitBegan
    case transmitEnded
    case transmitFailed(String)
    /// Jemand anderer spricht; das CRM hat das iPhone geweckt.
    case incoming(speaker: String)
    /// Das System hat die Audio-Sitzung aktiviert oder beendet.
    case audioActivated
    case audioDeactivated
    /// Ob gerade jemand anderer im Kanal das Mikrofon offen hat.
    case remoteTalking(Bool)
    /// Die Verbindung zum Medienserver ist abgerissen.
    case mediaLost
}

/// Apples Push-to-Talk: Kanal, Sprechtaste und wer gerade spricht.
protocol PushToTalkControlling: AnyObject, Sendable {
    /// So früh wie möglich beim Start, damit das System Kanal und Pushes wiederherstellen kann.
    func start()
    func join(channel: UUID)
    func leave(channel: UUID)
    func beginTransmitting(channel: UUID)
    func stopTransmitting(channel: UUID)
    /// `nil`: Niemand spricht mehr, das System darf die Audio-Sitzung beenden.
    func setSpeaker(_ name: String?, channel: UUID)
    /// Ob der Medienserver erreichbar ist; das System zeigt es an.
    func setReady(_ ready: Bool, channel: UUID)
}

/// Verbindung zum Medienserver.
protocol RadioMedia: AnyObject, Sendable {
    var isConnected: Bool { get }
    func connect(url: String, token: String) async throws
    func disconnect() async
    func setMicrophone(_ enabled: Bool) async
    /// Ton gibt es nur, solange das System die Audio-Sitzung freigegeben hat.
    func setAudioAvailable(_ available: Bool) async
}

/// Der Funk auf diesem Gerät: Kanal bei Push-to-Talk und Schlüssel für den Funk (ADR 0028).
struct StoredRadio: Codable, Equatable, Sendable {
    /// CRM, bei dem der Funk eingeschaltet wurde.
    var host: String
    /// Kennung des Kanals bei Push-to-Talk.
    var channel: UUID
    /// Zuletzt beim CRM gemeldeter Push-Token.
    var pushToken: String?
    /// Schlüssel nur für den Funk; damit holt die App bei gesperrtem iPhone den Zugang.
    var deviceKey: String?
}

/// Ablage des Funks; in der App der Schlüsselbund, in Tests ein Speicher im Arbeitsspeicher.
protocol RadioStore: Sendable {
    /// `nil`, wenn der Funk aus ist. Wirft, solange das iPhone seit dem Start nie entsperrt war.
    func load() throws -> StoredRadio?
    func save(_ radio: StoredRadio) throws
    func delete() throws
}

/// Legt den Funk im Schlüsselbund ab: nur auf diesem Gerät, nicht in Backups, aber anders als die
/// Anmeldung schon nach dem ersten Entsperren lesbar. So funkt die App auch bei gesperrtem iPhone,
/// mit dem Schlüssel, der nur für den Funk gilt (ADR 0028).
struct KeychainRadioStore: RadioStore {
    let service: String
    private let account = "current"

    init(service: String = "com.antalyse.kanalcrm.radio") {
        self.service = service
    }

    func load() throws -> StoredRadio? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        switch status {
        case errSecSuccess:
            guard let data = item as? Data else { throw KeychainError(status: errSecDecode) }
            return try JSONDecoder().decode(StoredRadio.self, from: data)
        case errSecItemNotFound:
            return nil
        default:
            throw KeychainError(status: status)
        }
    }

    func save(_ radio: StoredRadio) throws {
        let data = try JSONEncoder().encode(radio)
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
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
