import Foundation
import KanalAPI
import Observation

/// Letzter Abruf der eigenen Einsätze.
struct VisitSnapshot: Codable, Equatable, Sendable {
    var fetchedAt: Date
    var visits: [Visit]
    /// Auswahl und Textbausteine für den Bericht; ältere Ablagen und Server kennen sie nicht.
    var reportCatalog: ReportCatalog?
    /// Freigegebene Texte für Auftrag und Abtretung; fehlen bei älteren Ablagen und Servern.
    var legalTexts: [LegalText]?
    /// Vorausgewählte Gültigkeit von Freigabelinks, etwa „P30D“; fehlt ohne Objektspeicher.
    var videoShareDefault: String?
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
    /// Statusmeldungen, Abrechnungen und Berichte, die noch zum CRM müssen, abgelehnte und Widersprüche.
    private(set) var outbox: Outbox

    /// Fotos, die die App aufgenommen hat, mit Stand des Hochladens.
    private(set) var photos: [LocalPhoto]

    /// Unterschriebene Arbeitsberichte mit Stand des Hochladens; die PDFs liegen in der Ablage.
    private(set) var documents: [LocalDocument]

    private let cache: any VisitCache
    private let outboxStore: any OutboxStore
    private let photoStore: (any PhotoStore)?
    private let documentStore: (any DocumentStore)?
    private let now: () -> Date
    @ObservationIgnored private var isSending = false
    @ObservationIgnored private var isUploading = false

    init(
        cache: any VisitCache,
        outbox: any OutboxStore,
        photos: (any PhotoStore)? = nil,
        documents: (any DocumentStore)? = nil,
        now: @escaping () -> Date = { Date() }
    ) {
        self.cache = cache
        self.outboxStore = outbox
        self.photoStore = photos
        self.documentStore = documents
        self.now = now
        snapshot = cache.load()
        self.outbox = outbox.load()
        self.photos = photos?.load() ?? []
        self.documents = documents?.load() ?? []
    }

    static func live() -> VisitsModel {
        VisitsModel(
            cache: FileVisitCache.live, outbox: FileOutboxStore.live, photos: FilePhotoStore.live,
            documents: FileDocumentStore.live)
    }

    /// Der Einsatz mit dem letzten Stand aus dem CRM.
    func visit(withId id: String) -> Visit? {
        snapshot?.visits.first { $0.id == id }
    }

    /// Wie weit die App zurückschaut: Videos gehen bis zur Rechnung (PO, 17.12.2026).
    static let pastDayCount = 14

    /// Beginn des Tages vor zwei Wochen bis Beginn des Tages nach dem letzten angezeigten, in
    /// `Europe/Vienna`. Vergangene Einsätze zeigt die App nur, um Videos nachzureichen.
    static func range(around now: Date) -> (from: Date, to: Date) {
        let today = Vienna.startOfDay(now)
        return (Vienna.adding(days: -pastDayCount, to: today), Vienna.adding(days: dayCount, to: today))
    }

    /// Vergangene Einsätze, die noch nicht verrechnet sind, der jüngste zuerst: Für sie nimmt das
    /// CRM noch Videos.
    var recentVisits: [Visit] {
        let today = Vienna.startOfDay(now())
        return (snapshot?.visits ?? [])
            .filter { $0.plannedEnd <= today && $0.invoicedAt == nil }
            .sorted { $0.plannedStart > $1.plannedStart }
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
        await uploadPhotos(using: client)
        isLoading = true
        defer { isLoading = false }
        let range = Self.range(around: now())
        do {
            switch try await client.listMyVisits(query: .init(from: range.from, to: range.to)) {
            case .ok(let ok):
                let body = try ok.body.json
                let visits = body.items
                    .map { Visit($0) }
                    .sorted { $0.plannedStart < $1.plannedStart }
                let catalog = body.reportCatalog.map { ReportCatalog($0) } ?? snapshot?.reportCatalog
                let texts = body.legalTexts.map { $0.compactMap { LegalText($0) } } ?? snapshot?.legalTexts
                let fresh = VisitSnapshot(
                    fetchedAt: now(), visits: visits, reportCatalog: catalog, legalTexts: texts,
                    videoShareDefault: body.videoShareDefault?.rawValue)
                snapshot = fresh
                problem = nil
                try? cache.save(fresh)
                prunePhotos()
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
        let waiting = outbox.pending
            .filter { $0.visitId == visit.id }
            .compactMap { report in report.step.map { (step: $0, at: report.at) } }
            .max { $0.step < $1.step }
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

    /// Warum das CRM die letzte Statusmeldung zu diesem Einsatz abgelehnt hat.
    func rejection(for visit: Visit) -> Rejection? {
        outbox.rejected.last { $0.visitId == visit.id && $0.step != nil }
    }

    func dismissRejection(for visit: Visit) {
        outbox.rejected.removeAll { $0.visitId == visit.id && $0.step != nil }
        saveOutbox()
    }

    /// Merkt sich die Meldung mit der Uhrzeit am iPhone und schickt sie, sobald es geht. Abschließen
    /// geht nur mit Abrechnung, denn beim Abschluss stellt das CRM die Rechnung aus.
    func report(_ step: ProgressStep, for visit: Visit, using client: Client?) async {
        guard nextSteps(for: visit).contains(step), step != .completed || canComplete(visit) else { return }
        outbox.rejected.removeAll { $0.visitId == visit.id && $0.step != nil }
        outbox.pending.append(PendingReport(id: UUID(), visitId: visit.id, step: step, at: now()))
        saveOutbox()
        await sendPending(using: client)
    }

    // MARK: Abrechnung

    /// Zeitpunkt eines Schritts: wartend am iPhone oder laut CRM.
    func progressTime(_ step: ProgressStep, of visit: Visit) -> Date? {
        outbox.pending.last { $0.visitId == visit.id && $0.step == step }?.at ?? visit.time(of: step)
    }

    /// Abrechnung aus der App, die noch zum CRM muss.
    func pendingBilling(for visit: Visit) -> PendingBilling? {
        outbox.pending.last { $0.visitId == visit.id && $0.billing != nil }?.billing
    }

    /// Warum das CRM die Abrechnung abgelehnt hat.
    func billingRejection(for visit: Visit) -> Rejection? {
        outbox.rejected.last {
            $0.visitId == visit.id && $0.step == nil && $0.isReport != true && $0.isDocument != true
        }
    }

    func dismissBillingRejection(for visit: Visit) {
        outbox.rejected.removeAll {
            $0.visitId == visit.id && $0.step == nil && $0.isReport != true && $0.isDocument != true
        }
        saveOutbox()
    }

    /// Ein Arbeitsbericht, den das CRM nicht annimmt.
    func documentRejection(for visit: Visit) -> Rejection? {
        outbox.rejected.last { $0.visitId == visit.id && $0.isDocument == true }
    }

    func dismissDocumentRejection(for visit: Visit) {
        outbox.rejected.removeAll { $0.visitId == visit.id && $0.isDocument == true }
        saveOutbox()
    }

    /// Unterschriebene Dokumente des Einsatzes auf diesem iPhone, das neueste zuerst.
    func signedDocuments(for visit: Visit, kind: DocumentKind = .workReport) -> [LocalDocument] {
        documents.filter { $0.visitId == visit.id && $0.documentKind == kind }
            .sorted { $0.createdAt > $1.createdAt }
    }

    /// Der freigegebene Text für Auftrag oder Abtretung, wie ihn das CRM zuletzt geschickt hat.
    func legalText(_ kind: DocumentKind) -> LegalText? {
        snapshot?.legalTexts?.first { $0.kind == kind }
    }

    /// Was der Kunde vor der Arbeit unterschreibt (PO, 17.12.2026): bei jedem Einsatz den Auftrag mit
    /// Preisinfo, bei Direktabwicklung die Abtretungserklärung; jeweils, sobald ein Text freigegeben ist.
    func beforeWork(for visit: Visit) -> [DocumentKind] {
        let current = self.visit(withId: visit.id) ?? visit
        return (current.requiredDocuments ?? []).filter { $0 != .workReport && legalText($0) != nil }
    }

    /// Was davon noch fehlt; ohne nimmt das CRM keinen Abschluss an.
    func missingDocuments(for visit: Visit) -> [DocumentKind] {
        beforeWork(for: visit).filter { kind in
            !signedDocuments(for: visit, kind: kind).contains { $0.state != .rejected }
        }
    }

    /// Auftrag oder Abtretung unterschreiben: Das PDF kommt in die Ablage und geht gleich hinaus,
    /// spätestens vor dem Abschluss.
    func sign(_ signed: SignedWorkReport, for visit: Visit, using client: Client?) async {
        guard signed.kind != .workReport, let document = store(signed, for: visit) else { return }
        outbox.rejected.removeAll { $0.visitId == visit.id && $0.isDocument == true }
        outbox.pending.append(PendingReport(id: UUID(), visitId: visit.id, document: document.id, at: now()))
        saveOutbox()
        await sendPending(using: client)
    }

    /// Legt das unterschriebene PDF unverändert in die Ablage.
    private func store(_ signed: SignedWorkReport, for visit: Visit) -> LocalDocument? {
        guard let documentStore else { return nil }
        let document = LocalDocument(
            id: signed.id, visitId: visit.id, kind: signed.kind, createdAt: signed.createdAt,
            sha256: LocalPhoto.checksum(of: signed.pdf), sizeBytes: signed.pdf.count,
            technician: signed.technician, customer: signed.customer,
            customerAbsentReason: signed.customerAbsentReason, grossTotalCents: signed.grossTotalCents,
            legalTextVersion: signed.legalTextVersion,
            confirmations: signed.kind == .workReport ? nil : signed.confirmations,
            state: .waiting)
        do {
            try documentStore.writePDF(signed.pdf, id: document.id)
        } catch {
            return nil
        }
        documents.append(document)
        saveDocuments()
        return document
    }

    /// Das unterschriebene PDF aus der Ablage, ohne Netz.
    func pdf(of document: LocalDocument) -> Data? {
        documentStore?.pdf(id: document.id)
    }

    /// Das Büro hat die Abrechnung geändert, bevor die aus der App angekommen ist.
    func billingConflict(for visit: Visit) -> BillingConflict? {
        outbox.conflicts.last { $0.visitId == visit.id }
    }

    /// Was der Techniker beim Öffnen der Abrechnung sieht: das Wartende, sonst den Stand im CRM.
    func billingFacts(for visit: Visit) -> BillingFacts? {
        pendingBilling(for: visit)?.facts ?? billingConflict(for: visit)?.mine ?? visit.billing?.facts
    }

    /// „Gesamt 219,50 €“, mit „wird gesendet“, solange die Abrechnung wartet. Ohne Netz rechnet
    /// die App selbst; sobald das CRM gerechnet hat, gilt dessen Betrag.
    func billingText(for visit: Visit) -> String? {
        if let pending = pendingBilling(for: visit) {
            guard let prices = visit.prices else { return "Abrechnung wird gesendet" }
            return "Gesamt \(Money.text(prices.calculate(pending.facts).grossTotalCents)) · wird gesendet"
        }
        guard let billing = visit.billing else { return nil }
        let vat = PriceCalculator.percent(visit.prices?.vatPercent ?? 0, of: billing.netTotalCents)
        let total = "Gesamt \(Money.text(billing.netTotalCents + vat))"
        return billing.locked ? "\(total) · verrechnet" : total
    }

    /// Ob der Einsatz abgeschlossen werden kann: Es gibt Bericht und Abrechnung und keinen offenen
    /// Widerspruch.
    func canComplete(_ visit: Visit) -> Bool {
        billingFacts(for: visit) != nil && billingConflict(for: visit) == nil && reportFacts(for: visit) != nil
            && reportConflict(for: visit) == nil
    }

    /// Speichert die Abrechnung und schickt sie, sobald es geht.
    func recordBilling(_ facts: BillingFacts, for visit: Visit, using client: Client?) async {
        guard enqueueBilling(facts, for: visit) else { return }
        saveOutbox()
        await sendPending(using: client)
    }

    /// Abschließen: Die Abrechnung mit dem Arbeitsende kommt in den Ausgang, dahinter der Abschluss.
    /// So kommt beim CRM zuerst die Abrechnung an, und beim Abschluss entsteht die Rechnung.
    /// Abschließen mit Abrechnung und unterschriebenem Arbeitsbericht (PO, 17.12.2026). Das PDF kommt
    /// unverändert in die Ablage; im Ausgang stehen Abrechnung, Arbeitsbericht und Abschluss in dieser
    /// Reihenfolge, denn ohne Arbeitsbericht nimmt das CRM keinen Abschluss an.
    func complete(_ facts: BillingFacts, signed: SignedWorkReport, for visit: Visit, using client: Client?) async {
        guard nextSteps(for: visit).contains(.completed), billingConflict(for: visit) == nil,
            reportFacts(for: visit) != nil, reportConflict(for: visit) == nil,
            missingDocuments(for: visit).isEmpty,
            let document = store(signed, for: visit)
        else { return }
        guard enqueueBilling(facts, for: visit) else { return }
        outbox.rejected.removeAll { $0.visitId == visit.id && ($0.step != nil || $0.isDocument == true) }
        outbox.pending.append(PendingReport(id: UUID(), visitId: visit.id, document: document.id, at: now()))
        outbox.pending.append(PendingReport(id: UUID(), visitId: visit.id, step: .completed, at: now()))
        saveOutbox()
        await sendPending(using: client)
    }

    /// Eine noch wartende Abrechnung des Einsatzes wird ersetzt und behält ihren Platz und den Stand
    /// des CRM, auf dem sie beruht. Eine verrechnete Abrechnung ändert nur noch das Büro.
    private func enqueueBilling(_ facts: BillingFacts, for visit: Visit) -> Bool {
        let current = self.visit(withId: visit.id) ?? visit
        guard current.billing?.locked != true else { return false }
        outbox.rejected.removeAll { $0.visitId == visit.id && $0.step == nil }
        outbox.conflicts.removeAll { $0.visitId == visit.id }
        if let index = outbox.pending.lastIndex(where: { $0.visitId == visit.id && $0.billing != nil }) {
            outbox.pending[index].billing?.facts = facts
            outbox.pending[index].at = now()
        } else {
            outbox.pending.append(
                PendingReport(
                    id: UUID(), visitId: visit.id,
                    billing: PendingBilling(facts: facts, base: current.billing?.facts), at: now()))
        }
        return true
    }

    /// Kommt Abrechnung oder Bericht nicht an, wartet auch der Abschluss dahinter: Ohne die Abrechnung
    /// aus der App würde das CRM mit einer anderen verrechnen, ohne den Bericht nähme es den Abschluss
    /// nicht an. Der Techniker klärt und schließt dann neu ab.
    private func holdBackCompletion(of visitId: String, until what: String = "die Abrechnung") {
        guard outbox.pending.contains(where: { $0.visitId == visitId && $0.step == .completed }) else { return }
        outbox.pending.removeAll { $0.visitId == visitId && $0.step == .completed }
        // Der Arbeitsbericht gehört zu diesem Abschluss; beim nächsten wird neu unterschrieben.
        // Auftrag und Abtretung bleiben, sie gelten unabhängig davon.
        let reports = Set(documents.filter { $0.documentKind == .workReport }.map(\.id))
        let unsent = Set(
            outbox.pending.filter { $0.visitId == visitId }.compactMap(\.document).filter { reports.contains($0) })
        outbox.pending.removeAll { entry in entry.document.map { unsent.contains($0) } ?? false }
        for id in unsent {
            guard var document = documents.first(where: { $0.id == id }) else { continue }
            document.state = .rejected
            document.message = "Nicht gesendet, weil der Abschluss wartet."
            update(document)
        }
        outbox.rejected.append(
            Rejection(
                visitId: visitId, step: .completed,
                message: "Der Abschluss wartet: Erst \(what) klären, dann noch einmal abschließen."))
    }

    /// Widerspruch: Die Abrechnung aus der App gilt trotzdem und ersetzt die des Büros.
    func keepMyBilling(for visit: Visit, using client: Client?) async {
        guard let conflict = billingConflict(for: visit) else { return }
        outbox.conflicts.removeAll { $0.visitId == visit.id }
        outbox.pending.append(
            PendingReport(
                id: UUID(), visitId: visit.id,
                billing: PendingBilling(facts: conflict.mine, base: conflict.office?.facts), at: now()))
        saveOutbox()
        await sendPending(using: client)
    }

    /// Widerspruch: Die Abrechnung des Büros gilt, die aus der App wird verworfen.
    func takeOfficeBilling(for visit: Visit) {
        outbox.conflicts.removeAll { $0.visitId == visit.id }
        saveOutbox()
    }

    // MARK: Bericht

    /// Auswahl und Textbausteine aus dem CRM, auch ohne Netz.
    var reportCatalog: ReportCatalog {
        snapshot?.reportCatalog ?? .empty
    }

    /// Bericht aus der App, der noch zum CRM muss.
    func pendingVisitReport(for visit: Visit) -> PendingVisitReport? {
        outbox.pending.last { $0.visitId == visit.id && $0.visitReport != nil }?.visitReport
    }

    /// Das Büro hat den Bericht geändert, bevor der aus der App angekommen ist.
    func reportConflict(for visit: Visit) -> ReportConflict? {
        outbox.reportConflicts.last { $0.visitId == visit.id }
    }

    /// Warum das CRM den Bericht abgelehnt hat.
    func reportRejection(for visit: Visit) -> Rejection? {
        outbox.rejected.last { $0.visitId == visit.id && $0.isReport == true }
    }

    func dismissReportRejection(for visit: Visit) {
        outbox.rejected.removeAll { $0.visitId == visit.id && $0.isReport == true }
        saveOutbox()
    }

    /// Was der Techniker beim Öffnen des Berichts sieht: das Wartende, sonst den Stand im CRM.
    func reportFacts(for visit: Visit) -> ReportFacts? {
        pendingVisitReport(for: visit)?.facts ?? reportConflict(for: visit)?.mine ?? self.visit(withId: visit.id)?.report
            ?? visit.report
    }

    /// „Fett · Behoben“, mit „wird gesendet“, solange der Bericht wartet.
    func reportText(for visit: Visit) -> String? {
        if let pending = pendingVisitReport(for: visit) {
            return "\(pending.facts.summary) · wird gesendet"
        }
        return reportFacts(for: visit)?.summary
    }

    /// Speichert den Bericht und schickt ihn, sobald es geht. Ein noch wartender Bericht des Einsatzes
    /// wird ersetzt und behält seinen Platz und den Stand des CRM, auf dem er beruht.
    func recordReport(_ facts: ReportFacts, for visit: Visit, using client: Client?) async {
        let current = self.visit(withId: visit.id) ?? visit
        outbox.rejected.removeAll { $0.visitId == visit.id && $0.isReport == true }
        outbox.reportConflicts.removeAll { $0.visitId == visit.id }
        if let index = outbox.pending.lastIndex(where: { $0.visitId == visit.id && $0.visitReport != nil }) {
            outbox.pending[index].visitReport?.facts = facts
            outbox.pending[index].at = now()
        } else {
            outbox.pending.append(
                PendingReport(
                    id: UUID(), visitId: visit.id,
                    visitReport: PendingVisitReport(facts: facts, base: current.report), at: now()))
        }
        saveOutbox()
        await sendPending(using: client)
    }

    /// Widerspruch: Der Bericht aus der App gilt trotzdem und ersetzt den des Büros.
    func keepMyReport(for visit: Visit, using client: Client?) async {
        guard let conflict = reportConflict(for: visit) else { return }
        outbox.reportConflicts.removeAll { $0.visitId == visit.id }
        outbox.pending.append(
            PendingReport(
                id: UUID(), visitId: visit.id,
                visitReport: PendingVisitReport(facts: conflict.mine, base: conflict.office), at: now()))
        saveOutbox()
        await sendPending(using: client)
    }

    /// Widerspruch: Der Bericht des Büros gilt, der aus der App wird verworfen.
    func takeOfficeReport(for visit: Visit) {
        outbox.reportConflicts.removeAll { $0.visitId == visit.id }
        saveOutbox()
    }

    // MARK: Fotos

    /// Fotos der App zu diesem Einsatz, in der Reihenfolge der Aufnahme.
    func photos(for visit: Visit) -> [LocalPhoto] {
        photos.filter { $0.visitId == visit.id }
    }

    /// Das Original auf dem iPhone, für die Vorschau.
    func original(of photo: LocalPhoto) -> Data? {
        photoStore?.original(id: photo.id)
    }

    /// Fotos, die noch nicht vollständig beim CRM sind.
    var pendingPhotoCount: Int {
        photos.filter(\.isPending).count
    }

    /// Für welche Abschnitte es noch kein Foto gibt, weder auf dem iPhone noch im CRM.
    func missingPhotoPhases(for visit: Visit) -> [PhotoPhase] {
        let current = self.visit(withId: visit.id) ?? visit
        let taken = Set(photos(for: visit).filter { $0.state != .rejected }.map(\.phase))
            .union((current.serverPhotos ?? []).map(\.phase))
        return PhotoPhase.allCases.filter { !taken.contains($0) }
    }

    /// „2 vorher, 1 nachher · 1 wird hochgeladen“
    func photoText(for visit: Visit) -> String? {
        let current = self.visit(withId: visit.id) ?? visit
        let mine = photos(for: visit).filter { $0.state != .rejected }
        let known = Set(mine.map { $0.id.uuidString.lowercased() })
        let others = (current.serverPhotos ?? []).filter { !known.contains($0.id.lowercased()) }
        let counts = PhotoPhase.allCases.compactMap { phase -> String? in
            let count = mine.filter { $0.phase == phase }.count + others.filter { $0.phase == phase }.count
            return count == 0 ? nil : "\(count) \(phase.label.lowercased())"
        }
        guard !counts.isEmpty else { return nil }
        let waiting = mine.filter(\.isPending).count
        let text = counts.joined(separator: ", ")
        return waiting == 0 ? text : "\(text) · \(waiting) wird hochgeladen"
    }

    /// Legt das Original ab, bildet die Prüfsumme und lädt hoch, sobald es geht. Ohne Ablage auf dem
    /// iPhone wird nichts aufgenommen, denn ohne Original gäbe es keinen Beleg.
    func addPhoto(_ data: Data, phase: PhotoPhase, for visit: Visit, using client: Client?) async {
        guard let photoStore else { return }
        let photo = LocalPhoto(
            id: UUID(), visitId: visit.id, phase: phase, sha256: LocalPhoto.checksum(of: data),
            sizeBytes: data.count, capturedAt: now(), device: DeviceName.current, state: .waiting)
        do {
            try photoStore.writeOriginal(data, id: photo.id)
        } catch {
            return
        }
        photos.append(photo)
        savePhotos()
        await uploadPhotos(using: client)
    }

    /// Markieren geht bis zum Abschluss des Einsatzes, auch wenn der noch wartet (PO, 17.12.2026),
    /// und nur bei eigenen Fotos, die das CRM nicht abgelehnt hat.
    func canMark(_ photo: LocalPhoto) -> Bool {
        guard photo.state != .rejected, let visit = visit(withId: photo.visitId) else { return false }
        return latestProgress(of: visit)?.step != .completed
    }

    /// Merkt sich die Markierungen mit der Uhrzeit am iPhone und lädt sie hoch, sobald es geht.
    func setMarkings(_ markings: [Marking], for photo: LocalPhoto, using client: Client?) async {
        guard canMark(photo), var current = photos.first(where: { $0.id == photo.id }),
            (current.markings ?? []) != markings
        else { return }
        current.markings = markings
        current.markedAt = now()
        current.markingsPending = true
        current.markingsMessage = nil
        update(current)
        await uploadPhotos(using: client)
    }

    func dismissMarkingsRejection(_ photo: LocalPhoto) {
        guard var current = photos.first(where: { $0.id == photo.id }) else { return }
        current.markingsMessage = nil
        update(current)
    }

    func dismissPhotoRejection(_ photo: LocalPhoto) {
        photos.removeAll { $0.id == photo.id && $0.state == .rejected }
        photoStore?.removeOriginal(id: photo.id)
        savePhotos()
    }

    /// Meldet Fotos an und lädt die Originale hoch, eines nach dem anderen. Ohne Netz bleibt alles
    /// liegen; was das CRM ablehnt, bekommt einen Grund.
    func uploadPhotos(using client: Client?) async {
        guard let client, let photoStore, !isUploading else { return }
        isUploading = true
        defer { isUploading = false }
        for photo in photos where photo.isPending || photo.hasPendingMarkings {
            var current = photo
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
            if current.state == .registered {
                if let data = photoStore.original(id: current.id) {
                    switch await upload(current, data: data, using: client) {
                    case .done:
                        current.state = .uploaded
                        current.message = nil
                    case .rejected(let message):
                        current.state = .rejected
                        current.message = message
                    case .later:
                        return
                    }
                } else {
                    current.state = .rejected
                    current.message = "Das Original fehlt auf diesem iPhone."
                }
                update(current)
            }
            // Markierungen gehen, sobald das CRM das Foto kennt.
            guard current.hasPendingMarkings, current.state == .registered || current.state == .uploaded
            else { continue }
            switch await sendMarkings(current, using: client) {
            case .done:
                current.markingsPending = false
            case .rejected(let message):
                current.markingsPending = false
                current.markingsMessage = message
            case .later:
                return
            }
            update(current)
        }
    }

    private func sendMarkings(_ photo: LocalPhoto, using client: Client) async -> PhotoDelivery {
        let shapes = (photo.markings ?? []).compactMap { marking -> Components.Schemas.AnnotationShape? in
            guard let kind = Components.Schemas.AnnotationKind(rawValue: marking.kind.rawValue),
                let color = Components.Schemas.AnnotationColor(rawValue: marking.color.rawValue)
            else { return nil }
            return Components.Schemas.AnnotationShape(
                kind: kind,
                color: color,
                points: marking.points.map { Components.Schemas.AnnotationPoint(x: $0.x, y: $0.y) },
                text: marking.text
            )
        }
        let input = Components.Schemas.MediaAnnotationInput(shapes: shapes, editedAt: photo.markedAt ?? now())
        do {
            switch try await client.setMediaAnnotation(
                path: .init(mediaId: photo.id.uuidString.lowercased()), body: .json(input))
            {
            case .ok:
                return .done
            case .conflict:
                return .rejected(
                    "Das CRM nimmt die Markierungen nicht mehr an: Der Einsatz ist abgeschlossen oder abgesagt.")
            case .forbidden:
                return .rejected("Du bist nicht in der Besetzung dieses Einsatzes.")
            case .notFound:
                return .rejected("Das CRM kennt dieses Foto nicht mehr.")
            case .badRequest:
                return .rejected("Das CRM nimmt die Markierungen nicht an. Bitte die Uhrzeit am iPhone prüfen.")
            case .unauthorized, .undocumented:
                return .later
            }
        } catch {
            return .later
        }
    }

    private enum PhotoDelivery {
        case done
        case rejected(String)
        case later
    }

    private func register(_ photo: LocalPhoto, using client: Client) async -> PhotoDelivery {
        guard let kind = Components.Schemas.MediaKind(rawValue: "photo"),
            let type = Components.Schemas.MediaContentType(rawValue: "image/jpeg"),
            let phase = Components.Schemas.MediaPhase(rawValue: photo.phase.rawValue)
        else { return .rejected("Dieses Foto kennt das CRM nicht.") }
        let input = Components.Schemas.MediaInput(
            id: photo.id.uuidString.lowercased(),
            kind: kind,
            phase: phase,
            sha256: photo.sha256,
            contentType: type,
            sizeBytes: photo.sizeBytes,
            capturedAt: photo.capturedAt,
            device: photo.device
        )
        do {
            switch try await client.registerMedia(path: .init(visitId: photo.visitId), body: .json(input)) {
            case .ok, .created:
                return .done
            case .forbidden:
                return .rejected("Du bist nicht in der Besetzung dieses Einsatzes.")
            case .notFound:
                return .rejected("Diesen Einsatz gibt es im CRM nicht mehr.")
            case .conflict:
                return .rejected("Das CRM nimmt keine Fotos mehr an: Der Einsatz ist abgesagt oder der Auftrag storniert.")
            case .badRequest:
                return .rejected("Das CRM nimmt das Foto nicht an.")
            case .unauthorized, .undocumented:
                return .later
            }
        } catch {
            return .later
        }
    }

    private func upload(_ photo: LocalPhoto, data: Data, using client: Client) async -> PhotoDelivery {
        do {
            switch try await client.uploadMediaContent(
                path: .init(mediaId: photo.id.uuidString.lowercased()), body: .binary(HTTPBody(data)))
            {
            case .ok:
                return .done
            case .forbidden:
                return .rejected("Du bist nicht in der Besetzung dieses Einsatzes.")
            case .notFound:
                return .rejected("Das CRM kennt dieses Foto nicht mehr.")
            case .unauthorized, .undocumented:
                return .later
            default:
                return .rejected("Das CRM hat das Foto nicht angenommen: Die Prüfsumme stimmt nicht.")
            }
        } catch {
            return .later
        }
    }

    private func update(_ photo: LocalPhoto) {
        guard let index = photos.firstIndex(where: { $0.id == photo.id }) else { return }
        photos[index] = photo
        savePhotos()
    }

    /// Originale bleiben für die Vorschau, solange der Einsatz in der Liste steht; danach nur, was
    /// noch nicht beim CRM ist.
    private func prunePhotos() {
        let shown = Set(snapshot?.visits.map(\.id) ?? [])
        let gone = photos.filter { !shown.contains($0.visitId) && !$0.isPending && !$0.hasPendingMarkings }
        guard !gone.isEmpty else { return }
        for photo in gone { photoStore?.removeOriginal(id: photo.id) }
        let ids = Set(gone.map(\.id))
        photos.removeAll { ids.contains($0.id) }
        savePhotos()
    }

    private func savePhotos() {
        try? photoStore?.save(photos)
    }

    private func saveDocuments() {
        try? documentStore?.save(documents)
    }

    private func update(_ document: LocalDocument) {
        guard let index = documents.firstIndex(where: { $0.id == document.id }) else { return }
        documents[index] = document
        saveDocuments()
    }

    /// Meldet den Arbeitsbericht an und lädt das PDF hoch; erst dann ist er beim CRM.
    private func deliverDocument(_ id: UUID, using client: Client) async -> Delivery {
        guard var document = documents.first(where: { $0.id == id }) else {
            return .rejected("Der Arbeitsbericht fehlt auf diesem iPhone. Bitte noch einmal unterschreiben lassen.")
        }
        if document.state == .waiting {
            switch await register(document, using: client) {
            case .done:
                document.state = .registered
                update(document)
            case .rejected(let message):
                document.state = .rejected
                document.message = message
                update(document)
                return .rejected(message)
            case .later:
                return .later
            }
        }
        if document.state == .registered {
            guard let data = documentStore?.pdf(id: document.id) else {
                return .rejected("Das PDF fehlt auf diesem iPhone. Bitte noch einmal unterschreiben lassen.")
            }
            switch await upload(document, data: data, using: client) {
            case .done:
                document.state = .uploaded
                document.message = nil
                update(document)
            case .rejected(let message):
                document.state = .rejected
                document.message = message
                update(document)
                return .rejected(message)
            case .later:
                return .later
            }
        }
        if document.state == .rejected {
            return .rejected(document.message ?? "Das CRM nimmt den Arbeitsbericht nicht an.")
        }
        return .delivered(nil)
    }

    private func register(_ document: LocalDocument, using client: Client) async -> PhotoDelivery {
        let signature = { (person: Signer) in
            Components.Schemas.Signature(name: person.name, signedAt: person.signedAt)
        }
        guard let kind = Components.Schemas.SignedDocumentKind(rawValue: document.documentKind.rawValue) else {
            return .rejected("Diese Art von Dokument kennt das CRM nicht.")
        }
        let input = Components.Schemas.SignedDocumentInput(
            id: document.id.uuidString.lowercased(),
            kind: kind,
            sha256: document.sha256,
            sizeBytes: document.sizeBytes,
            createdAt: document.createdAt,
            signatures: .init(
                technician: signature(document.technician),
                customer: document.customer.map(signature),
                customerAbsentReason: document.customerAbsentReason
            ),
            grossTotalCents: document.grossTotalCents,
            legalTextVersion: document.legalTextVersion,
            confirmations: document.confirmations
        )
        do {
            switch try await client.registerSignedDocument(path: .init(visitId: document.visitId), body: .json(input)) {
            case .ok, .created:
                return .done
            case .badRequest:
                return .rejected("Das CRM nimmt \(document.documentKind.accusative) nicht an. Stimmt die Uhrzeit am iPhone?")
            case .forbidden:
                return .rejected("Du bist nicht in der Besetzung dieses Einsatzes.")
            case .notFound:
                return .rejected("Diesen Einsatz gibt es im CRM nicht mehr.")
            case .conflict:
                return .rejected(
                    "Das CRM nimmt \(document.documentKind.accusative) nicht an: Der Einsatz ist abgesagt, der Auftrag storniert, schon abgeschlossen, oder der Text ist nicht mehr freigegeben.")
            case .unauthorized, .undocumented:
                return .later
            }
        } catch {
            return .later
        }
    }

    private func upload(_ document: LocalDocument, data: Data, using client: Client) async -> PhotoDelivery {
        do {
            switch try await client.uploadSignedDocument(
                path: .init(documentId: document.id.uuidString.lowercased()), body: .pdf(HTTPBody(data)))
            {
            case .ok:
                return .done
            case .unprocessableContent:
                return .rejected("Das CRM hat das PDF nicht angenommen: Die Prüfsumme stimmt nicht.")
            case .forbidden:
                return .rejected("Du bist nicht in der Besetzung dieses Einsatzes.")
            case .notFound:
                return .rejected("Das CRM kennt diesen Arbeitsbericht nicht.")
            case .badRequest:
                return .rejected("Das CRM nimmt das PDF nicht an.")
            case .unauthorized, .undocumented:
                return .later
            }
        } catch {
            return .later
        }
    }

    // MARK: Ausgang

    /// Schickt Wartendes der Reihe nach. Ohne Netz bleibt es liegen; Abgelehntes wandert zu den
    /// Ablehnungen, Widersprüche zu den Widersprüchen, damit der Techniker sie sieht.
    func sendPending(using client: Client?) async {
        guard let client, !isSending else { return }
        isSending = true
        defer { isSending = false }
        while let next = outbox.pending.first {
            let delivery: Delivery
            if let billing = next.billing {
                delivery = await deliver(billing, of: next, using: client)
            } else if let visitReport = next.visitReport {
                delivery = await deliver(visitReport, of: next, using: client)
            } else if let document = next.document {
                delivery = await deliverDocument(document, using: client)
            } else {
                delivery = await deliver(next, using: client)
            }
            switch delivery {
            case .delivered(let updated):
                if let updated { replace(updated) }
                outbox.pending.removeFirst()
            case .billed(let recorded):
                if let recorded {
                    updateVisit(next.visitId) { $0.billing = recorded }
                }
                outbox.pending.removeFirst()
            case .conflict(let office):
                outbox.pending.removeFirst()
                if let mine = next.billing?.facts {
                    outbox.conflicts.append(BillingConflict(visitId: next.visitId, mine: mine, office: office))
                }
                updateVisit(next.visitId) { $0.billing = office }
                holdBackCompletion(of: next.visitId)
            case .reported(let recorded):
                if let recorded {
                    updateVisit(next.visitId) { $0.report = recorded }
                }
                outbox.pending.removeFirst()
            case .reportConflict(let office):
                outbox.pending.removeFirst()
                if let mine = next.visitReport?.facts {
                    outbox.reportConflicts.append(ReportConflict(visitId: next.visitId, mine: mine, office: office))
                }
                updateVisit(next.visitId) { $0.report = office }
                holdBackCompletion(of: next.visitId, until: "den Bericht")
            case .rejected(let message):
                outbox.pending.removeFirst()
                let isReport = next.visitReport != nil
                let isDocument = next.document != nil
                outbox.rejected.append(
                    Rejection(
                        visitId: next.visitId, step: next.step, message: message, isReport: isReport ? true : nil,
                        isDocument: isDocument ? true : nil))
                if next.billing != nil {
                    holdBackCompletion(of: next.visitId)
                } else if isReport {
                    holdBackCompletion(of: next.visitId, until: "den Bericht")
                } else if let id = next.document {
                    let kind = documents.first { $0.id == id }?.documentKind ?? .workReport
                    holdBackCompletion(
                        of: next.visitId, until: kind == .workReport ? "den Arbeitsbericht" : "die Unterschrift")
                }
            case .later:
                return
            }
            saveOutbox()
        }
    }

    private enum Delivery {
        case delivered(Visit?)
        case billed(RecordedBilling?)
        case conflict(RecordedBilling?)
        case reported(ReportFacts?)
        case reportConflict(ReportFacts?)
        case rejected(String)
        case later
    }

    private func deliver(_ report: PendingReport, using client: Client) async -> Delivery {
        guard let raw = report.step?.rawValue, let step = Components.Schemas.VisitProgressStepName(rawValue: raw)
        else {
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
                if report.step == .completed {
                    return .rejected(
                        "Das CRM nimmt den Abschluss nicht an: Bericht oder Abrechnung fehlen, der Einsatz ist abgesagt oder der Auftrag storniert.")
                }
                return .rejected(
                    "Das CRM nimmt die Meldung nicht an: Der Einsatz ist abgesagt, der Auftrag storniert oder der Einsatz schon weiter.")
            case .unauthorized, .undocumented:
                return .later
            }
        } catch {
            return .later
        }
    }

    /// Gleicht zuerst mit dem Stand im CRM ab: Hat das Büro inzwischen etwas anderes erfasst, wird
    /// nichts überschrieben. Sonst geht die Abrechnung mit der aktuellen Version des Einsatzes hinaus;
    /// ändert sich dazwischen etwas (409), beginnt der Abgleich einmal von vorn.
    private func deliver(_ billing: PendingBilling, of report: PendingReport, using client: Client) async -> Delivery {
        for _ in 0..<2 {
            let current: Components.Schemas.VisitBilling
            do {
                switch try await client.getVisitBilling(path: .init(visitId: report.visitId)) {
                case .ok(let ok):
                    current = try ok.body.json
                case .forbidden:
                    return .rejected("Du bist nicht in der Besetzung dieses Einsatzes.")
                case .notFound:
                    return .rejected("Diesen Einsatz gibt es im CRM nicht mehr.")
                case .badRequest:
                    return .rejected("Das CRM nimmt die Abrechnung nicht an.")
                case .unauthorized, .undocumented:
                    return .later
                }
            } catch {
                return .later
            }
            let office = RecordedBilling(current)
            let unchanged =
                switch (office?.facts, billing.base) {
                case (nil, nil): true
                case (let stored?, let base?): stored.matches(base)
                default: false
                }
            guard unchanged else { return .conflict(office) }
            if current.invoice != nil {
                return .rejected("Für diesen Einsatz gibt es schon eine Rechnung. Ändern geht nur noch über das Büro.")
            }
            guard let outcome = Components.Schemas.VisitOutcome(rawValue: billing.facts.outcome.rawValue) else {
                return .rejected("Dieses Ergebnis kennt das CRM nicht.")
            }
            let input = Components.Schemas.VisitBillingInput(
                workStartedAt: billing.facts.workStartedAt,
                workEndedAt: billing.facts.workEndedAt,
                outcome: outcome,
                distanceKm: billing.facts.distanceKm,
                customItems: billing.facts.customItems.map { item in
                    Components.Schemas.CustomLineItem(
                        description: item.description, quantity: item.quantity, unitPriceCents: item.unitPriceCents)
                },
                version: current.version
            )
            do {
                switch try await client.recordVisitBilling(path: .init(visitId: report.visitId), body: .json(input)) {
                case .ok(let ok):
                    return .billed((try? ok.body.json).flatMap { RecordedBilling($0) })
                case .conflict:
                    continue
                case .badRequest:
                    return .rejected(
                        "Das CRM nimmt die Abrechnung nicht an. Bitte Arbeitszeit, Kilometer und Positionen prüfen.")
                case .forbidden:
                    return .rejected("Du bist nicht in der Besetzung dieses Einsatzes.")
                case .notFound:
                    return .rejected("Diesen Einsatz gibt es im CRM nicht mehr.")
                case .unauthorized, .undocumented:
                    return .later
                }
            } catch {
                return .later
            }
        }
        return .rejected(
            "Das CRM nimmt die Abrechnung nicht an: Der Einsatz ist abgesagt, der Auftrag abgeschlossen oder es gilt keine Preisliste.")
    }

    /// Wie bei der Abrechnung: erst mit dem Stand im CRM abgleichen, dann mit dessen Version senden;
    /// ändert sich dazwischen etwas (409), beginnt der Abgleich einmal von vorn.
    private func deliver(_ pending: PendingVisitReport, of item: PendingReport, using client: Client) async
        -> Delivery
    {
        for _ in 0..<2 {
            let current: Components.Schemas.VisitReport
            do {
                switch try await client.getVisitReport(path: .init(visitId: item.visitId)) {
                case .ok(let ok):
                    current = try ok.body.json
                case .forbidden:
                    return .rejected("Du bist nicht in der Besetzung dieses Einsatzes.")
                case .notFound:
                    return .rejected("Diesen Einsatz gibt es im CRM nicht mehr.")
                case .badRequest:
                    return .rejected("Das CRM nimmt den Bericht nicht an.")
                case .unauthorized, .undocumented:
                    return .later
                }
            } catch {
                return .later
            }
            let office = ReportFacts(current)
            guard office == pending.base else { return .reportConflict(office) }
            guard let side = Components.Schemas.ReportSide(rawValue: pending.facts.side.rawValue),
                let result = Components.Schemas.ReportResult(rawValue: pending.facts.result.rawValue)
            else {
                return .rejected("Diese Angaben kennt das CRM nicht.")
            }
            let facts = pending.facts
            let input = Components.Schemas.VisitReportInput(
                side: side,
                symptoms: facts.symptoms,
                causes: facts.causes,
                causeNote: facts.causeNote,
                methods: facts.methods,
                measures: facts.measures,
                result: result,
                resultNote: facts.resultNote,
                version: current.version
            )
            do {
                switch try await client.recordVisitReport(path: .init(visitId: item.visitId), body: .json(input)) {
                case .ok(let ok):
                    return .reported((try? ok.body.json).flatMap { ReportFacts($0) })
                case .conflict:
                    continue
                case .badRequest:
                    return .rejected("Das CRM nimmt den Bericht nicht an. Bitte Ursache, Maßnahmen und Ergebnis prüfen.")
                case .forbidden:
                    return .rejected("Du bist nicht in der Besetzung dieses Einsatzes.")
                case .notFound:
                    return .rejected("Diesen Einsatz gibt es im CRM nicht mehr.")
                case .unauthorized, .undocumented:
                    return .later
                }
            } catch {
                return .later
            }
        }
        return .rejected("Das CRM nimmt den Bericht nicht an: Der Einsatz ist abgesagt oder der Auftrag storniert.")
    }

    private func replace(_ visit: Visit) {
        guard var current = snapshot, let index = current.visits.firstIndex(where: { $0.id == visit.id }) else {
            return
        }
        current.visits[index] = visit
        snapshot = current
        try? cache.save(current)
    }

    private func updateVisit(_ id: String, _ change: (inout Visit) -> Void) {
        guard var visit = self.visit(withId: id) else { return }
        change(&visit)
        replace(visit)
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
