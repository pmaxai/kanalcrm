import Foundation

/// Eine Statusmeldung, die noch zum CRM muss. Der Zeitpunkt ist der am iPhone, auch wenn sie
/// erst nach einem Funkloch ankommt.
struct PendingReport: Codable, Equatable, Identifiable, Sendable {
    var id: UUID
    var visitId: String
    var step: ProgressStep
    var at: Date
}

/// Eine Meldung, die das CRM abgelehnt hat, mit Grund für den Techniker.
struct Rejection: Codable, Equatable, Sendable {
    var visitId: String
    var step: ProgressStep
    var message: String
}

/// Was im Ausgang liegt: wartende Meldungen in der Reihenfolge ihres Entstehens und abgelehnte.
struct Outbox: Codable, Equatable, Sendable {
    var pending: [PendingReport] = []
    var rejected: [Rejection] = []
}

protocol OutboxStore: Sendable {
    func load() -> Outbox
    func save(_ outbox: Outbox) throws
}

/// Eine Datei unter Application Support mit vollständigem Dateischutz; beim Abmelden gelöscht.
struct FileOutboxStore: OutboxStore {
    let url: URL

    static var live: FileOutboxStore {
        let base =
            FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return FileOutboxStore(url: base.appending(path: "Visits/outbox.json"))
    }

    func load() -> Outbox {
        guard let data = try? Data(contentsOf: url),
            let outbox = try? JSONDecoder().decode(Outbox.self, from: data)
        else { return Outbox() }
        return outbox
    }

    func save(_ outbox: Outbox) throws {
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(outbox).write(to: url, options: [.atomic, .completeFileProtection])
    }
}
