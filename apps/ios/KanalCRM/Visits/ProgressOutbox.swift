import Foundation

/// Etwas, das noch zum CRM muss: eine Statusmeldung, eine Abrechnung oder ein Bericht. Der Zeitpunkt
/// ist der am iPhone, auch wenn es erst nach einem Funkloch ankommt. Alles geht der Reihe nach hinaus,
/// damit Bericht und Abrechnung vor dem Abschluss ankommen, wenn sie davor erfasst wurden.
struct PendingReport: Codable, Equatable, Identifiable, Sendable {
    var id: UUID
    var visitId: String
    /// Statusmeldung; bei einer Abrechnung `nil`.
    var step: ProgressStep?
    /// Abrechnung; sonst `nil`.
    var billing: PendingBilling?
    /// Bericht; sonst `nil`. Ältere Ausgänge kennen ihn nicht.
    var visitReport: PendingVisitReport?
    /// Unterschriebener Arbeitsbericht aus der Ablage; sonst `nil`. Er geht vor dem Abschluss hinaus,
    /// denn ohne ihn nimmt das CRM keinen Abschluss an.
    var document: UUID?
    var at: Date
}

/// Eine Abrechnung, die noch zum CRM muss, mit dem Stand des CRM, auf dem sie beruht.
struct PendingBilling: Codable, Equatable, Sendable {
    var facts: BillingFacts
    /// Was das CRM beim Erfassen kannte; `nil`, wenn noch keine Abrechnung erfasst war. Weicht der
    /// Stand beim Senden ab, hat das Büro inzwischen geändert: Widerspruch statt Überschreiben.
    var base: BillingFacts?
}

/// Eine Meldung, Abrechnung oder ein Bericht, den das CRM abgelehnt hat, mit Grund für den Techniker.
struct Rejection: Codable, Equatable, Sendable {
    var visitId: String
    /// Abgelehnte Statusmeldung; `nil` bei Abrechnung und Bericht.
    var step: ProgressStep?
    var message: String
    /// Ein abgelehnter Bericht; `nil` bei Statusmeldung und Abrechnung.
    var isReport: Bool?
    /// Ein abgelehnter Arbeitsbericht; sonst `nil`.
    var isDocument: Bool?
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
    var reportConflicts: [ReportConflict] = []

    init() {}

    /// Liest auch Ausgänge älterer App-Versionen, die noch keine Widersprüche oder Berichte kannten.
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        pending = try container.decodeIfPresent([PendingReport].self, forKey: .pending) ?? []
        rejected = try container.decodeIfPresent([Rejection].self, forKey: .rejected) ?? []
        conflicts = try container.decodeIfPresent([BillingConflict].self, forKey: .conflicts) ?? []
        reportConflicts = try container.decodeIfPresent([ReportConflict].self, forKey: .reportConflicts) ?? []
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
