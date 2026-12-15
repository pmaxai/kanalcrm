import Foundation
import KanalAPI
import Observation

/// Letzter Abruf der eigenen Einsätze.
struct VisitSnapshot: Codable, Equatable, Sendable {
    var fetchedAt: Date
    var visits: [Visit]
}

/// Ablage des letzten Abrufs, damit die App ohne Netz weiß, wann wer wo sein muss.
protocol VisitCache: Sendable {
    func load() -> VisitSnapshot?
    func save(_ snapshot: VisitSnapshot) throws
}

/// Eine Datei unter Application Support mit vollständigem Dateischutz: lesbar nur, solange das
/// iPhone entsperrt ist. Beim Abmelden löscht `LocalData` das Verzeichnis mit.
struct FileVisitCache: VisitCache {
    let url: URL

    static var live: FileVisitCache {
        let base =
            FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return FileVisitCache(url: base.appending(path: "Visits/visits.json"))
    }

    func load() -> VisitSnapshot? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(VisitSnapshot.self, from: data)
    }

    func save(_ snapshot: VisitSnapshot) throws {
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(snapshot).write(to: url, options: [.atomic, .completeFileProtection])
    }
}

/// Einsätze eines Tages.
struct VisitDay: Identifiable, Equatable {
    var date: Date
    var visits: [Visit]

    var id: Date {
        date
    }
}

/// Die eigenen Einsätze von heute und den nächsten 7 Tagen, auch ohne Netz.
@MainActor
@Observable
final class VisitsModel {
    /// Heute und die nächsten 7 Tage.
    static let dayCount = 8

    private(set) var snapshot: VisitSnapshot?
    private(set) var isLoading = false
    /// Warum der letzte Abruf nicht geklappt hat.
    private(set) var problem: String?

    private let cache: any VisitCache
    private let now: () -> Date

    init(cache: any VisitCache, now: @escaping () -> Date = { Date() }) {
        self.cache = cache
        self.now = now
        snapshot = cache.load()
    }

    /// Beginn von heute bis Beginn des Tages nach dem letzten angezeigten, in `Europe/Vienna`.
    static func range(around now: Date) -> (from: Date, to: Date) {
        let from = Vienna.startOfDay(now)
        return (from, Vienna.adding(days: dayCount, to: from))
    }

    var today: Date {
        Vienna.startOfDay(now())
    }

    /// „Stand: 15.12.2026, 08:15“
    var fetchedText: String? {
        snapshot.map { "Stand: \(Vienna.timestamp($0.fetchedAt))" }
    }

    /// Lädt neu. Was der Server nicht mehr liefert, verschwindet; ohne Netz bleibt der letzte Stand.
    func refresh(using client: Client?) async {
        guard let client, !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        let range = Self.range(around: now())
        do {
            switch try await client.listMyVisits(query: .init(from: range.from, to: range.to)) {
            case .ok(let ok):
                let visits = try ok.body.json.items
                    .map { Visit($0) }
                    .sorted { $0.plannedStart < $1.plannedStart }
                let fresh = VisitSnapshot(fetchedAt: now(), visits: visits)
                snapshot = fresh
                problem = nil
                try? cache.save(fresh)
            case .forbidden:
                problem = "Dein Konto ist für die App nicht freigeschaltet. Das Büro vergibt die Rolle Techniker."
            case .unauthorized:
                problem = "Das CRM nimmt die Anmeldung nicht an."
            case .badRequest:
                problem = "Das CRM hat die Anfrage abgelehnt."
            case .undocumented(let statusCode, _):
                problem = "Unerwartete Antwort des CRM (Status \(statusCode))."
            }
        } catch {
            let cause = (error as? ClientError)?.underlyingError ?? error
            // Abgelaufene Anmeldung: Die App meldet ab, eine Meldung hier wäre doppelt.
            if (cause as? AuthError) == .sessionExpired { return }
            problem = "Keine Verbindung zum CRM. Angezeigt wird der letzte Stand."
        }
    }

    /// Heute immer, danach nur Tage mit Einsätzen. Ein Einsatz über Mitternacht zählt zu heute.
    var days: [VisitDay] {
        let first = Vienna.startOfDay(now())
        let last = Vienna.adding(days: Self.dayCount, to: first)
        let shown = (snapshot?.visits ?? []).filter { $0.plannedEnd > first && $0.plannedStart < last }
        let grouped = Dictionary(grouping: shown) { max(Vienna.startOfDay($0.plannedStart), first) }
        var result = grouped.map { entry in
            VisitDay(date: entry.key, visits: entry.value.sorted { $0.plannedStart < $1.plannedStart })
        }
        if grouped[first] == nil {
            result.append(VisitDay(date: first, visits: []))
        }
        return result.sorted { $0.date < $1.date }
    }
}
