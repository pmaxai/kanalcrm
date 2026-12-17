import CryptoKit
import Foundation

/// Vor oder nach der Arbeit.
enum PhotoPhase: String, Codable, Hashable, CaseIterable, Identifiable, Sendable {
    case before
    case after

    var id: String { rawValue }

    var label: String {
        switch self {
        case .before: "Vorher"
        case .after: "Nachher"
        }
    }
}

/// Ein Foto, das die App aufgenommen hat. Die Prüfsumme entsteht beim Aufnehmen aus genau den Bytes,
/// die als Original auf dem iPhone liegen und so zum CRM gehen; das Original ändert sich nie.
struct LocalPhoto: Codable, Equatable, Identifiable, Sendable {
    enum State: String, Codable, Sendable {
        /// Noch nicht beim CRM angemeldet.
        case waiting
        /// Angemeldet, die Datei fehlt noch.
        case registered
        /// Das CRM hat das Original mit stimmender Prüfsumme abgelegt.
        case uploaded
        /// Das CRM nimmt das Foto nicht an; `message` sagt warum.
        case rejected
    }

    var id: UUID
    var visitId: String
    var phase: PhotoPhase
    /// SHA-256 des Originals, kleingeschrieben.
    var sha256: String
    var sizeBytes: Int
    var capturedAt: Date
    var device: String
    var state: State
    var message: String?
    /// Markierungen als eigene Ebene; fehlen, solange keine gesetzt sind (ADR 0023).
    var markings: [Marking]?
    /// Zuletzt markiert, Uhrzeit am iPhone; das CRM nimmt nur, was vor dem Abschluss entstand.
    var markedAt: Date?
    /// Die Markierungen warten auf das Hochladen.
    var markingsPending: Bool?
    /// Warum das CRM die Markierungen nicht annimmt.
    var markingsMessage: String?

    /// Noch nicht vollständig beim CRM.
    var isPending: Bool {
        state == .waiting || state == .registered
    }

    var hasPendingMarkings: Bool {
        markingsPending == true
    }

    var isMarked: Bool {
        !(markings ?? []).isEmpty
    }

    static func checksum(of data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}

/// Ein Foto laut CRM, auch eines anderer Techniker; ohne entfernte.
struct ServerPhoto: Codable, Hashable, Sendable {
    var id: String
    var phase: PhotoPhase
    var uploaded: Bool
}

/// Wo die App Fotos und ihre Originale ablegt.
protocol PhotoStore: Sendable {
    func load() -> [LocalPhoto]
    func save(_ photos: [LocalPhoto]) throws
    func writeOriginal(_ data: Data, id: UUID) throws
    func original(id: UUID) -> Data?
    func removeOriginal(id: UUID)
}

/// Unter Application Support mit vollständigem Dateischutz; beim Abmelden gelöscht.
struct FilePhotoStore: PhotoStore {
    let directory: URL

    static var live: FilePhotoStore {
        let base =
            FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return FilePhotoStore(directory: base.appending(path: "Visits/Photos"))
    }

    private var index: URL { directory.appending(path: "photos.json") }
    private func file(_ id: UUID) -> URL { directory.appending(path: "\(id.uuidString).jpg") }

    func load() -> [LocalPhoto] {
        guard let data = try? Data(contentsOf: index) else { return [] }
        return (try? JSONDecoder().decode([LocalPhoto].self, from: data)) ?? []
    }

    func save(_ photos: [LocalPhoto]) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try JSONEncoder().encode(photos).write(to: index, options: [.atomic, .completeFileProtection])
    }

    /// Schreibt ein Original genau einmal; ein vorhandenes wird nie ersetzt.
    func writeOriginal(_ data: Data, id: UUID) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try data.write(to: file(id), options: [.withoutOverwriting, .completeFileProtection])
    }

    func original(id: UUID) -> Data? {
        try? Data(contentsOf: file(id))
    }

    func removeOriginal(id: UUID) {
        try? FileManager.default.removeItem(at: file(id))
    }
}

/// Gerät für die Angaben zur Aufnahme, z. B. „iPhone17,1 · iOS 26.2“.
enum DeviceName {
    static var current: String {
        var info = utsname()
        uname(&info)
        let model = withUnsafeBytes(of: &info.machine) { buffer in
            String(decoding: buffer.prefix(while: { $0 != 0 }), as: UTF8.self)
        }
        let version = ProcessInfo.processInfo.operatingSystemVersion
        return "\(model) · iOS \(version.majorVersion).\(version.minorVersion)"
    }
}
