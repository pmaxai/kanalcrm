import Foundation

/// Wer unterschrieben hat: Name in Druckschrift und Zeitpunkt laut iPhone.
struct Signer: Codable, Hashable, Sendable {
    var name: String
    var signedAt: Date
}

/// Ein auf dem iPhone unterschriebener Arbeitsbericht. Das PDF liegt unverändert in der Ablage und
/// geht so zum CRM; eine Korrektur ist ein neues Dokument, das alte bleibt (CLAUDE.md, Regel 4).
struct LocalDocument: Codable, Hashable, Identifiable, Sendable {
    enum State: String, Codable, Sendable {
        /// Noch nicht beim CRM angemeldet.
        case waiting
        /// Angemeldet, das PDF fehlt dem CRM noch.
        case registered
        /// Das PDF liegt im CRM.
        case uploaded
        /// Das CRM nimmt es nicht an; der Grund steht in `message`.
        case rejected
    }

    var id: UUID
    var visitId: String
    var createdAt: Date
    /// SHA-256 des PDF, kleingeschrieben, beim Erzeugen gebildet.
    var sha256: String
    var sizeBytes: Int
    var technician: Signer
    var customer: Signer?
    /// Warum der Kunde nicht unterschrieben hat.
    var customerAbsentReason: String?
    /// Bruttosumme laut Arbeitsbericht in Cent; fehlt ohne Preise.
    var grossTotalCents: Int?
    var state: State
    var message: String?
}

/// Ein frisch unterschriebener Arbeitsbericht, bevor er in die Ablage kommt.
struct SignedWorkReport: Sendable {
    var id: UUID
    var pdf: Data
    var createdAt: Date
    var technician: Signer
    var customer: Signer?
    var customerAbsentReason: String?
    var grossTotalCents: Int?
}

/// Wo die App unterschriebene Dokumente und ihre PDFs ablegt.
protocol DocumentStore: Sendable {
    func load() -> [LocalDocument]
    func save(_ documents: [LocalDocument]) throws
    func writePDF(_ data: Data, id: UUID) throws
    func pdf(id: UUID) -> Data?
}

/// Unter Application Support mit vollständigem Dateischutz; beim Abmelden gelöscht.
struct FileDocumentStore: DocumentStore {
    let directory: URL

    static var live: FileDocumentStore {
        let base =
            FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return FileDocumentStore(directory: base.appending(path: "Visits/Documents"))
    }

    private var index: URL { directory.appending(path: "documents.json") }
    private func file(_ id: UUID) -> URL { directory.appending(path: "\(id.uuidString).pdf") }

    func load() -> [LocalDocument] {
        guard let data = try? Data(contentsOf: index) else { return [] }
        return (try? JSONDecoder().decode([LocalDocument].self, from: data)) ?? []
    }

    func save(_ documents: [LocalDocument]) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try JSONEncoder().encode(documents).write(to: index, options: [.atomic, .completeFileProtection])
    }

    /// Schreibt ein PDF genau einmal; ein vorhandenes wird nie ersetzt.
    func writePDF(_ data: Data, id: UUID) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try data.write(to: file(id), options: [.withoutOverwriting, .completeFileProtection])
    }

    func pdf(id: UUID) -> Data? {
        try? Data(contentsOf: file(id))
    }
}
