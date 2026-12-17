import Foundation

import KanalAPI

/// Was der Kunde unterschreibt: den Arbeitsbericht, den Auftrag mit Preisinfo und bei
/// Direktabwicklung die Abtretungserklärung.
enum DocumentKind: String, Codable, CaseIterable, Identifiable, Sendable {
    case workReport = "work_report"
    case order
    case assignment

    var id: String { rawValue }

    var label: String {
        switch self {
        case .workReport: "Arbeitsbericht"
        case .order: "Auftrag mit Preisinfo"
        case .assignment: "Abtretungserklärung"
        }
    }

    /// „den Arbeitsbericht“, „den Auftrag“, „die Abtretungserklärung“
    var accusative: String {
        switch self {
        case .workReport: "den Arbeitsbericht"
        case .order: "den Auftrag"
        case .assignment: "die Abtretungserklärung"
        }
    }
}

/// Ein vom Admin freigegebener Text für Auftrag oder Abtretung, wie ihn die App ohne Netz zeigt.
struct LegalText: Codable, Hashable, Sendable {
    var kind: DocumentKind
    var version: Int
    var title: String
    var body: String
    /// Sätze, die der Kunde ankreuzen muss, bevor er unterschreibt.
    var confirmations: [String]
}

extension LegalText {
    init?(_ text: Components.Schemas.MyLegalText) {
        guard let kind = DocumentKind(rawValue: text.kind.rawValue) else { return nil }
        self.init(
            kind: kind, version: text.version, title: text.title, body: text.body,
            confirmations: text.confirmations)
    }
}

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
    /// Ältere Ablagen kennen nur den Arbeitsbericht.
    var kind: DocumentKind?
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
    /// Bei Auftrag und Abtretung die Fassung des Textes und die angekreuzten Bestätigungen.
    var legalTextVersion: Int?
    var confirmations: [String]?
    var state: State
    var message: String?

    var documentKind: DocumentKind {
        kind ?? .workReport
    }
}

/// Ein frisch unterschriebenes Dokument, bevor es in die Ablage kommt.
struct SignedWorkReport: Sendable {
    var id: UUID
    var pdf: Data
    var createdAt: Date
    var technician: Signer
    var customer: Signer?
    var customerAbsentReason: String?
    var grossTotalCents: Int?
    var kind: DocumentKind = .workReport
    var legalTextVersion: Int? = nil
    var confirmations: [String] = []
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
