import Foundation
import KanalAPI
import Observation

/// Videos der Kanalkamera: übernehmen bis zur Rechnung, anmelden, im Hintergrund hochladen
/// (Entscheidungen vom 17.12.2026, ADR 0025).
@MainActor
@Observable
final class VideosModel {
    private(set) var videos: [LocalVideo]
    /// Einsätze, für die gerade ein Video übernommen wird.
    private(set) var importing: Set<String> = []
    /// Warum das letzte Übernehmen nicht geklappt hat.
    private(set) var problem: String?
    /// Freigabelinks je Einsatz, wie das CRM sie zuletzt geschickt hat (ADR 0026).
    private(set) var shares: [String: [ShareSummary]] = [:]
    /// Warum der letzte Link nicht geklappt hat.
    private(set) var shareProblem: String?

    private let store: (any VideoStore)?
    private let transfer: (any VideoTransferring)?
    private let now: () -> Date
    private let overCellular: () -> Bool
    @ObservationIgnored private var isSending = false

    init(
        store: (any VideoStore)?,
        transfer: (any VideoTransferring)?,
        now: @escaping () -> Date = { Date() },
        overCellular: @escaping () -> Bool = { UserDefaults.standard.bool(forKey: VideoSettings.cellularKey) }
    ) {
        self.store = store
        self.transfer = transfer
        self.now = now
        self.overCellular = overCellular
        videos = store?.load() ?? []
    }

    static func live() -> VideosModel {
        VideosModel(store: FileVideoStore.live, transfer: VideoTransfer.shared)
    }

    /// Bis zur Rechnung, auch nach dem Abschluss (PO, 17.12.2026).
    static func canAdd(to visit: Visit) -> Bool {
        visit.invoicedAt == nil
    }

    func videos(for visit: Visit) -> [LocalVideo] {
        videos.filter { $0.visitId == visit.id }
    }

    /// Videos laut CRM, die nicht von diesem iPhone sind, etwa von Kollegen.
    func otherVideos(for visit: Visit) -> [ServerVideo] {
        let mine = Set(videos(for: visit).map { $0.id.uuidString.lowercased() })
        return (visit.serverVideos ?? []).filter { !mine.contains($0.id.lowercased()) }
    }

    var pendingCount: Int {
        videos.filter(\.isPending).count
    }

    /// „Wird im WLAN hochgeladen …“ und so weiter.
    func statusText(_ video: LocalVideo) -> String {
        switch video.state {
        case .waiting:
            "Wird beim CRM angemeldet …"
        case .registered:
            video.uploadStartedAt == nil
                ? "Wartet auf Verbindung zum CRM"
                : overCellular() ? "Wird hochgeladen …" : "Wird im WLAN hochgeladen …"
        case .uploaded:
            "Im CRM, Prüfsumme geprüft"
        case .rejected:
            video.message ?? "Das CRM nimmt das Video nicht an."
        }
    }

    /// Übernimmt ein Video aus der Mediathek: Prüfsumme, Aufnahmezeit und Länge, dann anmelden
    /// und hochladen. Die Datei `file` gehört danach dem Modell.
    func importVideo(
        from file: URL, phase: PhotoPhase, for visit: Visit, using client: Client?, apiURL: URL?
    ) async {
        guard Self.canAdd(to: visit) else {
            problem = "Der Einsatz ist verrechnet; Videos lassen sich nur bis zur Rechnung übernehmen."
            try? FileManager.default.removeItem(at: file)
            return
        }
        let fileExtension = file.pathExtension.lowercased()
        guard let contentType = VideoFormat.contentType(forExtension: fileExtension) else {
            problem = "Das CRM nimmt Videos nur als MP4 oder MOV."
            try? FileManager.default.removeItem(at: file)
            return
        }
        importing.insert(visit.id)
        defer { importing.remove(visit.id) }
        let takenOver = now()
        let facts: VideoFacts.Facts
        do {
            facts = try await VideoFacts.read(file)
        } catch {
            problem = "Das Video ließ sich nicht lesen."
            try? FileManager.default.removeItem(at: file)
            return
        }
        guard facts.sizeBytes <= VideoFormat.maxBytes, facts.sizeBytes > 0 else {
            problem = "Das Video ist größer als 2 GB."
            try? FileManager.default.removeItem(at: file)
            return
        }
        guard let store else { return }
        let id = UUID()
        do {
            _ = try store.adopt(file, id: id, fileExtension: fileExtension)
        } catch {
            problem = "Auf dem iPhone ist kein Platz für das Video."
            try? FileManager.default.removeItem(at: file)
            return
        }
        problem = nil
        videos.append(
            LocalVideo(
                id: id, visitId: visit.id, phase: phase, sha256: facts.sha256, sizeBytes: facts.sizeBytes,
                contentType: contentType, fileExtension: fileExtension, capturedAt: takenOver,
                recordedAt: facts.recordedAt, durationSeconds: facts.durationSeconds,
                device: DeviceName.current, state: .waiting))
        save()
        await send(using: client, apiURL: apiURL)
    }

    /// Meldet an, holt Tickets und übergibt die Dateien dem System; das lädt im Hintergrund hoch.
    func send(using client: Client?, apiURL: URL?) async {
        applyResults()
        guard let client, let apiURL, !isSending else { return }
        isSending = true
        defer { isSending = false }
        let running = await transfer?.runningIDs() ?? []
        for id in videos.filter(\.isPending).map(\.id) {
            guard var current = videos.first(where: { $0.id == id }) else { continue }
            if current.state == .waiting {
                switch await register(current, using: client) {
                case .done:
                    current.state = .registered
                case .rejected(let message):
                    current.state = .rejected
                    current.message = message
                case .later:
                    return
                }
                update(current)
            }
            guard current.state == .registered, !running.contains(current.id) else { continue }
            if current.ticket == nil || (current.ticketExpiresAt ?? .distantPast) < now().addingTimeInterval(24 * 60 * 60) {
                switch await requestTicket(for: current, using: client) {
                case .ticket(let ticket, let expiresAt):
                    current.ticket = ticket
                    current.ticketExpiresAt = expiresAt
                case .uploaded:
                    markUploaded(&current)
                    update(current)
                    continue
                case .rejected(let message):
                    current.state = .rejected
                    current.message = message
                    update(current)
                    continue
                case .later:
                    return
                }
            }
            guard let ticket = current.ticket, let store, let transfer else { continue }
            transfer.start(
                id: current.id,
                file: store.file(id: current.id, fileExtension: current.fileExtension),
                contentType: current.contentType,
                to: Self.uploadURL(apiURL, ticket: ticket),
                overCellular: overCellular())
            current.uploadStartedAt = now()
            update(current)
        }
    }

    /// Ergebnisse der Hintergrund-Uploads übernehmen.
    func applyResults() {
        guard let transfer else { return }
        for result in transfer.takeResults() {
            guard var video = videos.first(where: { $0.id == result.id }), video.state == .registered else {
                continue
            }
            video.uploadStartedAt = nil
            switch result.status {
            case 200:
                markUploaded(&video)
            case 422:
                // Unterwegs beschädigt: noch einmal, aber nicht ewig.
                video.failures = (video.failures ?? 0) + 1
                if (video.failures ?? 0) >= 3 {
                    video.state = .rejected
                    video.message = "Das CRM hat das Video dreimal nicht angenommen: Die Prüfsumme stimmt nicht."
                }
            case 413:
                video.state = .rejected
                video.message = "Das CRM hat das Video nicht angenommen: Die Datei ist größer als angemeldet."
            case 404:
                // Ticket abgelaufen; beim nächsten Mal gibt es ein neues.
                video.ticket = nil
                video.ticketExpiresAt = nil
            default:
                // Netz weg, Abbruch oder Fehler am Server: beim nächsten Mal noch einmal.
                break
            }
            update(video)
        }
    }

    /// Abgleich mit dem CRM: Was dort schon liegt, braucht keine Kopie mehr; was zu keinem
    /// angezeigten Einsatz mehr gehört und erledigt ist, verschwindet aus der Liste.
    func reconcile(with visits: [Visit]) {
        let uploaded = Set(
            visits.flatMap { $0.serverVideos ?? [] }.filter(\.uploaded).map { $0.id.lowercased() })
        let shown = Set(visits.map(\.id))
        for video in videos where video.isPending && uploaded.contains(video.id.uuidString.lowercased()) {
            var done = video
            markUploaded(&done)
            update(done)
        }
        let gone = videos.filter { !shown.contains($0.visitId) && $0.state == .uploaded }
        guard !gone.isEmpty else { return }
        let ids = Set(gone.map(\.id))
        videos.removeAll { ids.contains($0.id) }
        save()
    }

    func dismiss(_ video: LocalVideo) {
        guard video.state == .rejected else { return }
        store?.remove(id: video.id, fileExtension: video.fileExtension)
        videos.removeAll { $0.id == video.id }
        save()
    }

    func dismissProblem() {
        problem = nil
    }

    func setShares(_ list: [ShareSummary], for visitId: String) {
        shares[visitId] = list
    }

    func setShareProblem(_ message: String?) {
        shareProblem = message
    }

    /// `…/api/media-tickets/<ticket>/content`
    static func uploadURL(_ apiURL: URL, ticket: String) -> URL {
        apiURL.appending(path: "media-tickets").appending(path: ticket).appending(path: "content")
    }

    // MARK: - CRM

    private enum Registration {
        case done
        case rejected(String)
        case later
    }

    private func register(_ video: LocalVideo, using client: Client) async -> Registration {
        guard let kind = Components.Schemas.MediaKind(rawValue: "video"),
            let type = Components.Schemas.MediaContentType(rawValue: video.contentType),
            let phase = Components.Schemas.MediaPhase(rawValue: video.phase.rawValue),
            let source = Components.Schemas.MediaSource(rawValue: "sewer_camera")
        else { return .rejected("Dieses Video kennt das CRM nicht.") }
        let input = Components.Schemas.MediaInput(
            id: video.id.uuidString.lowercased(),
            kind: kind,
            phase: phase,
            sha256: video.sha256,
            contentType: type,
            sizeBytes: video.sizeBytes,
            capturedAt: video.capturedAt,
            device: video.device,
            source: source,
            recordedAt: video.recordedAt,
            durationSeconds: video.durationSeconds
        )
        do {
            switch try await client.registerMedia(path: .init(visitId: video.visitId), body: .json(input)) {
            case .ok, .created:
                return .done
            case .forbidden:
                return .rejected("Du bist nicht in der Besetzung dieses Einsatzes.")
            case .notFound:
                return .rejected("Diesen Einsatz gibt es im CRM nicht mehr.")
            case .conflict:
                return .rejected(
                    "Das CRM nimmt das Video nicht an: Der Einsatz ist verrechnet oder abgesagt, oder der Auftrag storniert.")
            case .badRequest:
                return .rejected("Das CRM nimmt das Video nicht an.")
            case .unauthorized, .undocumented:
                return .later
            }
        } catch {
            return .later
        }
    }

    private enum TicketRequest {
        case ticket(String, Date)
        case uploaded
        case rejected(String)
        case later
    }

    private func requestTicket(for video: LocalVideo, using client: Client) async -> TicketRequest {
        guard let purpose = Components.Schemas.MediaTicketPurpose(rawValue: "upload") else {
            return .rejected("Das CRM kennt das Hochladen mit Ticket nicht.")
        }
        do {
            switch try await client.createMediaTicket(
                path: .init(mediaId: video.id.uuidString.lowercased()), body: .json(.init(purpose: purpose)))
            {
            case .created(let created):
                guard let ticket = try? created.body.json else { return .later }
                return .ticket(ticket.ticket, ticket.expiresAt)
            case .conflict:
                return .uploaded
            case .notFound:
                return .rejected("Das Büro hat das Video entfernt.")
            case .forbidden:
                return .rejected("Du bist nicht in der Besetzung dieses Einsatzes.")
            case .badRequest:
                return .rejected("Das CRM nimmt das Video nicht an.")
            case .unauthorized, .undocumented:
                return .later
            }
        } catch {
            return .later
        }
    }

    private func markUploaded(_ video: inout LocalVideo) {
        video.state = .uploaded
        video.message = nil
        video.ticket = nil
        video.ticketExpiresAt = nil
        video.uploadStartedAt = nil
        store?.remove(id: video.id, fileExtension: video.fileExtension)
    }

    private func update(_ video: LocalVideo) {
        guard let index = videos.firstIndex(where: { $0.id == video.id }) else { return }
        videos[index] = video
        save()
    }

    private func save() {
        try? store?.save(videos)
    }
}
