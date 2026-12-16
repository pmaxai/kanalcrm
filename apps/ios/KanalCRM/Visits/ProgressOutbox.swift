import Foundation

/// Etwas, das noch zum CRM muss: eine Statusmeldung oder eine Abrechnung. Der Zeitpunkt ist der am
/// iPhone, auch wenn es erst nach einem Funkloch ankommt. Alles geht der Reihe nach hinaus, damit
/// eine Abrechnung vor dem Abschluss ankommt, wenn sie davor erfasst wurde.
struct PendingReport: Codable, Equatable, Identifiable, Sendable {
    var id: UUID
    var visitId: String
    /// Statusmeldung; bei einer Abrechnung `nil`.
    var step: ProgressStep?
    /// Abrechnung; bei einer Statusmeldung `nil`.
    var billing: PendingBilling?
    var at: Date
}

/// Eine Abrechnung, die noch zum CRM muss, mit dem Stand des CRM, auf dem sie beruht.
struct PendingBilling: Codable, Equatable, Sendable {
    var facts: BillingFacts
    /// Was das CRM beim Erfassen kannte; `nil`, wenn noch keine Abrechnung erfasst war. Weicht der
    /// Stand beim Senden ab, hat das Büro inzwischen geändert: Widerspruch statt Überschreiben.
    var base: BillingFacts?
}

/// Eine Meldung oder Abrechnung, die das CRM abgelehnt hat, mit Grund für den Techniker.
struct Rejection: Codable, Equatable, Sendable {
    var visitId: String
    /// Abgelehnte Statusmeldung; `nil` bei einer Abrechnung.
    var step: ProgressStep?
    var message: String
}

/// Das Büro hat die Abrechnung geändert, bevor die aus der App angekommen ist.
struct BillingConflict: Codable, Equatable, Sendable {
    var visitId: String
    /// Was der Techniker erfasst hat.
    var mine: BillingFacts
    /// Was jetzt im CRM steht; `nil`, wenn das Büro die Abrechnung entfernt hat.
    var office: RecordedBilling?
}

/// Was im Ausgang liegt: Wartendes in der Reihenfolge des Entstehens, Abgelehntes, Widersprüche.
struct Outbox: Codable, Equatable, Sendable {
    var pending: [PendingReport] = []
    var rejected: [Rejection] = []
    var conflicts: [BillingConflict] = []

    init() {}

    /// Liest auch Ausgänge älterer App-Versionen, die noch keine Widersprüche kannten.
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        pending = try container.decodeIfPresent([PendingReport].self, forKey: .pending) ?? []
        rejected = try container.decodeIfPresent([Rejection].self, forKey: .rejected) ?? []
        conflicts = try container.decodeIfPresent([BillingConflict].self, forKey: .conflicts) ?? []
    }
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
