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
    /// Statusmeldungen, die noch zum CRM müssen, und abgelehnte.
    private(set) var outbox: Outbox

    private let cache: any VisitCache
    private let outboxStore: any OutboxStore
    private let now: () -> Date
    @ObservationIgnored private var isSending = false

    init(
        cache: any VisitCache,
        outbox: any OutboxStore,
        now: @escaping () -> Date = { Date() }
    ) {
        self.cache = cache
        self.outboxStore = outbox
        self.now = now
        snapshot = cache.load()
        self.outbox = outbox.load()
    }

    static func live() -> VisitsModel {
        VisitsModel(cache: FileVisitCache.live, outbox: FileOutboxStore.live)
    }

    /// Der Einsatz mit dem letzten Stand aus dem CRM.
    func visit(withId id: String) -> Visit? {
        snapshot?.visits.first { $0.id == id }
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
    /// Wartende Statusmeldungen gehen vorher hinaus.
    func refresh(using client: Client?) async {
        guard let client, !isLoading else { return }
        await sendPending(using: client)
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

    // MARK: Statusmeldungen

    /// Letzte Meldung: laut CRM oder noch wartend, mit Zeitpunkt.
    func latestProgress(of visit: Visit) -> (step: ProgressStep, at: Date, sending: Bool)? {
        let waiting = outbox.pending.filter { $0.visitId == visit.id }.max { $0.step < $1.step }
        if let waiting, visit.progress.map({ waiting.step > $0 }) ?? true {
            return (waiting.step, waiting.at, true)
        }
        guard let step = visit.progress, let at = visit.time(of: step) else { return nil }
        return (step, at, false)
    }

    /// Welche Meldungen als Nächstes gehen: vor dem ersten Schritt auch gleich „vor Ort“.
    func nextSteps(for visit: Visit) -> [ProgressStep] {
        guard let latest = latestProgress(of: visit)?.step else { return [.enRoute, .onSite] }
        return Array(ProgressStep.allCases.filter { $0 > latest }.prefix(1))
    }

    /// „Vor Ort seit 08:05“, mit „wird gesendet“, solange die Meldung wartet.
    func statusText(for visit: Visit) -> String? {
        guard let latest = latestProgress(of: visit) else { return nil }
        let time = Vienna.time(latest.at)
        let text =
            switch latest.step {
            case .enRoute: "Unterwegs seit \(time)"
            case .onSite: "Vor Ort seit \(time)"
            case .completed: "Abgeschlossen um \(time)"
            }
        return latest.sending ? "\(text) · wird gesendet" : text
    }

    /// Warum das CRM die letzte Meldung zu diesem Einsatz abgelehnt hat.
    func rejection(for visit: Visit) -> Rejection? {
        outbox.rejected.last { $0.visitId == visit.id }
    }

    func dismissRejection(for visit: Visit) {
        outbox.rejected.removeAll { $0.visitId == visit.id }
        saveOutbox()
    }

    /// Merkt sich die Meldung mit der Uhrzeit am iPhone und schickt sie, sobald es geht.
    func report(_ step: ProgressStep, for visit: Visit, using client: Client?) async {
        guard nextSteps(for: visit).contains(step) else { return }
        outbox.rejected.removeAll { $0.visitId == visit.id }
        outbox.pending.append(PendingReport(id: UUID(), visitId: visit.id, step: step, at: now()))
        saveOutbox()
        await sendPending(using: client)
    }

    /// Schickt wartende Meldungen der Reihe nach. Ohne Netz bleiben sie liegen; abgelehnte
    /// wandern zu den Ablehnungen, damit der Techniker sie sieht.
    func sendPending(using client: Client?) async {
        guard let client, !isSending else { return }
        isSending = true
        defer { isSending = false }
        while let next = outbox.pending.first {
            switch await deliver(next, using: client) {
            case .delivered(let updated):
                if let updated { replace(updated) }
                outbox.pending.removeFirst()
            case .rejected(let message):
                outbox.pending.removeFirst()
                outbox.rejected.append(Rejection(visitId: next.visitId, step: next.step, message: message))
            case .later:
                return
            }
            saveOutbox()
        }
    }

    private enum Delivery {
        case delivered(Visit?)
        case rejected(String)
        case later
    }

    private func deliver(_ report: PendingReport, using client: Client) async -> Delivery {
        guard let step = Components.Schemas.VisitProgressStepName(rawValue: report.step.rawValue) else {
            return .rejected("Diese Meldung kennt das CRM nicht.")
        }
        do {
            let response = try await client.reportVisitProgress(
                path: .init(visitId: report.visitId),
                body: .json(.init(step: step, at: report.at))
            )
            switch response {
            case .ok(let ok):
                return .delivered((try? ok.body.json).map { Visit($0) })
            case .badRequest:
                return .rejected("Das CRM nimmt den Zeitpunkt nicht an. Stimmt die Uhrzeit am iPhone?")
            case .forbidden:
                return .rejected("Du bist nicht in der Besetzung dieses Einsatzes.")
            case .notFound:
                return .rejected("Diesen Einsatz gibt es im CRM nicht mehr.")
            case .conflict:
                return .rejected(
                    "Das CRM nimmt die Meldung nicht an: Der Einsatz ist abgesagt, der Auftrag storniert oder der Einsatz schon weiter.")
            case .unauthorized, .undocumented:
                return .later
            }
        } catch {
            return .later
        }
    }

    private func replace(_ visit: Visit) {
        guard var current = snapshot, let index = current.visits.firstIndex(where: { $0.id == visit.id }) else {
            return
        }
        current.visits[index] = visit
        snapshot = current
        try? cache.save(current)
    }

    private func saveOutbox() {
        try? outboxStore.save(outbox)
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
