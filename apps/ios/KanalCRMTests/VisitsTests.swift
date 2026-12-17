import CoreGraphics
import Foundation
import KanalAPI
import PDFKit
import Testing

@testable import KanalCRM

/// Erfundene Einsätze, wie `GET /api/my-visits` sie liefert.
private enum VisitFixtures {
    static func visit(
        id: String,
        start: String,
        end: String,
        urgency: String = "normal",
        extra: [String: Any] = [:],
        job: [String: Any] = [:]
    ) -> [String: Any] {
        var jobFields: [String: Any] = [
            "id": "00000000-0000-4000-8000-0000000000a1",
            "number": "A-2026-0042",
            "status": "scheduled",
            "problemArea": "bathroom",
            "description": "Dusche rinnt nicht ab",
            "urgency": urgency,
            "property": [
                "id": "00000000-0000-4000-8000-0000000000b1",
                "displayName": "Probeweg 7, 2485 Testdorf",
                "address": ["street": "Probeweg 7", "postalCode": "2485", "city": "Testdorf", "country": "AT"],
            ],
        ]
        jobFields.merge(job) { _, new in new }
        var fields: [String: Any] = [
            "id": id,
            "plannedStart": start,
            "plannedEnd": end,
            "durationMinutes": 90,
            "crew": [
                ["id": "00000000-0000-4000-8000-0000000000c1", "displayName": "Anna Technikerin"],
                ["id": "00000000-0000-4000-8000-0000000000c2", "displayName": "Erika Muster"],
            ],
            "leadTechnician": ["id": "00000000-0000-4000-8000-0000000000c1", "displayName": "Anna Technikerin"],
            "version": 1,
            "progress": ["state": "not_started"],
            "job": jobFields,
        ]
        fields.merge(extra) { _, new in new }
        return fields
    }

    static func list(
        _ visits: [[String: Any]], catalog: [String: Any]? = nil, legalTexts: [[String: Any]]? = nil
    ) -> String {
        var body: [String: Any] = ["items": visits]
        if let catalog { body["reportCatalog"] = catalog }
        if let legalTexts { body["legalTexts"] = legalTexts }
        let data = try! JSONSerialization.data(withJSONObject: body)
        return String(decoding: data, as: UTF8.self)
    }

    /// Ein erfasster Bericht, wie das CRM ihn liefert.
    static func report(version: Int = 2, causes: [String] = ["Fett"], result: String = "resolved") -> [String: Any] {
        [
            "visitId": "00000000-0000-4000-8000-000000000001", "recorded": true, "side": "inside",
            "causes": causes, "methods": ["Spirale"], "result": result, "version": version,
        ]
    }

    static var later: [String: Any] {
        visit(
            id: "00000000-0000-4000-8000-000000000002",
            start: "2026-12-17T07:00:00.000Z",
            end: "2026-12-17T08:30:00.000Z"
        )
    }

    static var today: [String: Any] {
        visit(
            id: "00000000-0000-4000-8000-000000000001",
            start: "2026-12-15T12:00:00.000Z",
            end: "2026-12-15T13:30:00.000Z",
            urgency: "emergency",
            extra: ["notes": "Schlüssel beim Hausbesorger"],
            job: [
                "number": "A-2026-0041",
                "problemArea": "kitchen",
                "description": "Abfluss verstopft",
                "unit": ["id": "00000000-0000-4000-8000-0000000000d1", "displayName": "Stiege 2, Top 5"],
                "siteContact": ["name": "Frau Testerin", "phone": "+436641234567"],
                "property": [
                    "id": "00000000-0000-4000-8000-0000000000b1",
                    "displayName": "Probeweg 7, 2485 Testdorf",
                    "address": ["street": "Probeweg 7", "postalCode": "2485", "city": "Testdorf", "country": "AT"],
                    "accessNotes": "Code 1234 an der Haustür",
                ],
            ]
        )
    }
}

private func date(_ text: String) -> Date {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = formatter.date(from: text) { return date }
    formatter.formatOptions = [.withInternetDateTime]
    return formatter.date(from: text) ?? .distantPast
}

@MainActor
struct VisitsModelTests {
    let server = FakeServer()
    let cache: FileVisitCache
    let outbox: FileOutboxStore
    /// Dienstag, 15.12.2026, 10:00 in Wien.
    let now = date("2026-12-15T09:00:00Z")

    init() {
        let directory = FileManager.default.temporaryDirectory.appending(path: "VisitsModelTests-\(UUID().uuidString)")
        cache = FileVisitCache(url: directory.appending(path: "visits.json"))
        outbox = FileOutboxStore(url: directory.appending(path: "outbox.json"))
    }

    private var client: Client {
        Client(apiURL: Fixtures.address.apiURL, transport: server)
    }

    private func model() -> VisitsModel {
        VisitsModel(cache: cache, outbox: outbox, now: { [now] in now })
    }

    @Test func asksForTheLastTwoWeeksTodayAndTheNextSevenDaysInVienna() async throws {
        server.on("GET", "/api/my-visits") { _ in (200, VisitFixtures.list([])) }
        await model().refresh(using: client)

        let query = try #require(server.requests("GET", "/api/my-visits").first).query
        #expect(date(query["from"] ?? "") == date("2026-11-30T23:00:00Z"))
        #expect(date(query["to"] ?? "") == date("2026-12-22T23:00:00Z"))
    }

    @Test func storesTheVisitsSortedWithTheTimeOfFetching() async throws {
        server.on("GET", "/api/my-visits") { _ in (200, VisitFixtures.list([VisitFixtures.later, VisitFixtures.today])) }
        let visits = model()
        await visits.refresh(using: client)

        #expect(visits.problem == nil)
        #expect(visits.snapshot?.fetchedAt == now)
        #expect(visits.snapshot?.visits.map(\.jobNumber) == ["A-2026-0041", "A-2026-0042"])
        #expect(cache.load() == visits.snapshot)
    }

    @Test func keepsEverythingNeededOnSite() async throws {
        server.on("GET", "/api/my-visits") { _ in (200, VisitFixtures.list([VisitFixtures.today])) }
        let visits = model()
        await visits.refresh(using: client)

        let visit = try #require(visits.snapshot?.visits.first)
        #expect(visit.place == "Probeweg 7, 2485 Testdorf, Stiege 2, Top 5")
        #expect(visit.address.singleLine == "Probeweg 7, 2485 Testdorf")
        #expect(visit.accessNotes == "Code 1234 an der Haustür")
        #expect(visit.siteContact == Visit.Contact(name: "Frau Testerin", phone: "+436641234567"))
        #expect(visit.notes == "Schlüssel beim Hausbesorger")
        #expect(visit.crew == ["Anna Technikerin", "Erika Muster"])
        #expect(visit.leadTechnician == "Anna Technikerin")
        #expect(visit.urgencyLabel == "Notfall")
        #expect(visit.problemAreaLabel == "Küche")
        #expect(visit.jobStatusLabel == "Geplant")
        #expect(visit.problem == "Abfluss verstopft")
    }

    @Test func withoutNetworkTheLastStateStays() async throws {
        server.on("GET", "/api/my-visits") { _ in (200, VisitFixtures.list([VisitFixtures.today])) }
        await model().refresh(using: client)
        server.failAll(with: .notConnectedToInternet)

        let reopened = model()
        #expect(reopened.snapshot?.visits.count == 1)
        await reopened.refresh(using: client)

        #expect(reopened.snapshot?.visits.count == 1)
        #expect(reopened.problem?.contains("Keine Verbindung") == true)
        #expect(reopened.fetchedText == "Stand: 15.12.2026, 10:00")
    }

    @Test func keepsThePricesOnTheDeviceForQuotesWithoutNetwork() async throws {
        let prices: [String: Any] = [
            "priceListName": "Website",
            "period": [
                "validFrom": "2026-01-01", "flatRateCents": 18500, "includedMinutes": 30,
                "includedKilometers": 20, "noSuccessCents": 7500, "extraQuarterHourCents": 3450,
                "perKilometerCents": 280, "surchargePercent": 70, "nightStart": "18:00", "nightEnd": "07:00",
            ],
            "discountPercent": 10,
            "vat": ["status": "standard", "ratePercent": 20],
        ]
        let withPrices = VisitFixtures.visit(
            id: "00000000-0000-4000-8000-000000000003", start: "2026-12-15T12:00:00.000Z",
            end: "2026-12-15T13:30:00.000Z", extra: ["prices": prices])
        let list = VisitFixtures.list([withPrices, VisitFixtures.later])
        server.on("GET", "/api/my-visits") { _ in (200, list) }
        await model().refresh(using: client)

        // Ohne Netz, aus der Ablage.
        let offline = model()
        let visit = try #require(offline.visit(withId: "00000000-0000-4000-8000-000000000003"))
        let stored = try #require(visit.prices)
        #expect(stored.priceListName == "Website")
        #expect(stored.period.flatRateCents == 18500)
        #expect(stored.period.nightStart == "18:00")
        #expect(stored.discountPercent == 10)
        #expect(stored.vatPercent == 20)
        #expect(offline.visit(withId: "00000000-0000-4000-8000-000000000002")?.prices == nil)
    }

    @Test func keepsTheCalculatedKilometresAndTheStartPoint() async throws {
        let calculated = VisitFixtures.visit(
            id: "00000000-0000-4000-8000-000000000006", start: "2026-12-15T12:00:00.000Z",
            end: "2026-12-15T13:30:00.000Z",
            extra: [
                "route": [
                    "status": "calculated", "distanceKm": 24, "from": "Firmensitz Testdorf",
                    "source": "© OpenStreetMap-Mitwirkende",
                ],
                "suggestedDistanceKm": 27,
            ])
        let pending = VisitFixtures.visit(
            id: "00000000-0000-4000-8000-000000000007", start: "2026-12-15T14:00:00.000Z",
            end: "2026-12-15T15:30:00.000Z",
            extra: [
                "route": [
                    "status": "not_possible", "reason": "no_route", "from": "Außenstelle Probedorf",
                    "source": "© OpenStreetMap-Mitwirkende",
                ]
            ])
        let body = VisitFixtures.list([calculated, pending])
        server.on("GET", "/api/my-visits") { _ in (200, body) }
        await model().refresh(using: client)

        // Ohne Netz, aus der Ablage.
        let offline = model()
        let route = try #require(offline.visit(withId: "00000000-0000-4000-8000-000000000006")?.route)
        #expect(route.distanceKm == 24)
        #expect(route.from == "Firmensitz Testdorf")
        #expect(route.source == "© OpenStreetMap-Mitwirkende")
        let without = try #require(offline.visit(withId: "00000000-0000-4000-8000-000000000007")?.route)
        #expect(without.distanceKm == nil)
        #expect(without.from == "Außenstelle Probedorf")
    }

    @Test func toleratesFieldsFromANewerServer() async throws {
        let newer = VisitFixtures.visit(
            id: "00000000-0000-4000-8000-000000000005",
            start: "2026-12-15T12:00:00.000Z",
            end: "2026-12-15T13:30:00.000Z",
            extra: ["feldAusDerZukunft": "neu"],
            job: ["nochEinNeuesFeld": ["tief": true]]
        )
        let body = VisitFixtures.list([newer])
        server.on("GET", "/api/my-visits") { _ in (200, body) }
        let visits = model()
        await visits.refresh(using: client)

        #expect(visits.problem == nil)
        #expect(visits.snapshot?.visits.map(\.id) == ["00000000-0000-4000-8000-000000000005"])
    }

    @Test func visitsGoneOnTheServerDisappear() async throws {
        server.on("GET", "/api/my-visits") { _ in (200, VisitFixtures.list([VisitFixtures.later, VisitFixtures.today])) }
        let visits = model()
        await visits.refresh(using: client)
        server.on("GET", "/api/my-visits") { _ in (200, VisitFixtures.list([VisitFixtures.later])) }
        await visits.refresh(using: client)

        #expect(visits.snapshot?.visits.map(\.jobNumber) == ["A-2026-0042"])
        #expect(cache.load()?.visits.map(\.jobNumber) == ["A-2026-0042"])
    }

    @Test func accountWithoutTechnicianRoleIsExplained() async {
        server.on("GET", "/api/my-visits") { _ in
            (403, #"{"type":"about:blank","title":"Keine Berechtigung","status":403}"#)
        }
        let visits = model()
        await visits.refresh(using: client)
        #expect(visits.problem?.contains("Rolle Techniker") == true)
        #expect(visits.snapshot == nil)
    }

    @Test func daysStartWithTodayAndSkipEmptyDays() async throws {
        let overnight = VisitFixtures.visit(
            id: "00000000-0000-4000-8000-000000000003",
            start: "2026-12-14T21:30:00.000Z",
            end: "2026-12-15T00:30:00.000Z"
        )
        let finished = VisitFixtures.visit(
            id: "00000000-0000-4000-8000-000000000004",
            start: "2026-12-14T08:00:00.000Z",
            end: "2026-12-14T09:30:00.000Z"
        )
        let body = VisitFixtures.list([VisitFixtures.later, finished, VisitFixtures.today, overnight])
        server.on("GET", "/api/my-visits") { _ in (200, body) }
        let visits = model()
        await visits.refresh(using: client)

        let days = visits.days
        #expect(days.map { Vienna.dayTitle($0.date, today: now) } == ["Heute", "Donnerstag, 17. Dezember"])
        #expect(days.first?.visits.map(\.id) == ["00000000-0000-4000-8000-000000000003", "00000000-0000-4000-8000-000000000001"])
        #expect(days.last?.visits.map(\.id) == ["00000000-0000-4000-8000-000000000002"])
    }

    @Test func todayShowsEvenWithoutVisits() {
        let visits = model()
        #expect(visits.days == [VisitDay(date: date("2026-12-14T23:00:00Z"), visits: [])])
    }
}

/// Statusmeldungen aus der App: Ausgang, Nachsenden, Ablehnung, Anzeige.
@MainActor
struct ProgressReportTests {
    let server = FakeServer()
    let cache: FileVisitCache
    let outbox: FileOutboxStore
    /// Dienstag, 15.12.2026, 10:00 in Wien.
    let now = date("2026-12-15T09:00:00Z")
    static let visitId = "00000000-0000-4000-8000-000000000001"
    static let path = "/api/visits/\(visitId)/progress"

    init() {
        let directory = FileManager.default.temporaryDirectory.appending(path: "ProgressReportTests-\(UUID().uuidString)")
        cache = FileVisitCache(url: directory.appending(path: "visits.json"))
        outbox = FileOutboxStore(url: directory.appending(path: "outbox.json"))
    }

    private var client: Client {
        Client(apiURL: Fixtures.address.apiURL, transport: server)
    }

    private func model() -> VisitsModel {
        VisitsModel(cache: cache, outbox: outbox, now: { [now] in now })
    }

    /// Der Einsatz, wie das CRM ihn nach Meldungen liefert.
    private static func reported(_ state: String, steps: [String: String]) -> [String: Any] {
        var progress: [String: Any] = ["state": state]
        for (key, at) in steps {
            progress[key] = [
                "at": at, "reportedBy": ["id": "00000000-0000-4000-8000-0000000000c2", "displayName": "Erika Muster"],
            ]
        }
        return VisitFixtures.visit(
            id: visitId, start: "2026-12-15T12:00:00.000Z", end: "2026-12-15T13:30:00.000Z",
            extra: ["progress": progress])
    }

    /// Antwort des CRM auf eine Meldung: der Einsatz mit dem neuen Fortschritt.
    private static func answer(_ state: String, steps: [String: String]) -> String {
        let data = try! JSONSerialization.data(withJSONObject: reported(state, steps: steps))
        return String(decoding: data, as: UTF8.self)
    }

    /// Felder einer JSON-Anfrage als Text.
    private static func fields(of request: FakeServer.Request) -> [String: String] {
        let object = try? JSONSerialization.jsonObject(with: Data(request.body.utf8))
        return object as? [String: String] ?? [:]
    }

    /// Ein geladener Einsatz ohne Meldung.
    private func loaded() async throws -> (VisitsModel, Visit) {
        server.on("GET", "/api/my-visits") { _ in (200, VisitFixtures.list([VisitFixtures.today])) }
        let visits = model()
        await visits.refresh(using: client)
        return (visits, try #require(visits.visit(withId: Self.visitId)))
    }

    @Test func sendsTheStepWithThePhoneTime() async throws {
        let (visits, visit) = try await loaded()
        let answer = Self.answer("en_route", steps: ["enRoute": "2026-12-15T09:00:00.000Z"])
        server.on("POST", Self.path) { _ in (200, answer) }

        await visits.report(.enRoute, for: visit, using: client)

        let sent = try #require(server.requests("POST", Self.path).first)
        let body = Self.fields(of: sent)
        #expect(body["step"] == "en_route")
        #expect(date(body["at"] ?? "") == now)
        #expect(visits.outbox.pending.isEmpty)
        let updated = try #require(visits.visit(withId: Self.visitId))
        #expect(updated.progress == .enRoute)
        #expect(visits.statusText(for: updated) == "Unterwegs seit 10:00")
        #expect(cache.load()?.visits.first?.progress == .enRoute)
    }

    @Test func withoutNetworkReportsWaitAndGoOutInOrder() async throws {
        let (visits, visit) = try await loaded()
        server.failAll(with: .notConnectedToInternet)

        await visits.report(.enRoute, for: visit, using: client)
        #expect(visits.nextSteps(for: visit) == [.onSite])
        await visits.report(.onSite, for: visit, using: client)
        #expect(visits.outbox.pending.map(\.step) == [.enRoute, .onSite])
        #expect(visits.statusText(for: visit) == "Vor Ort seit 10:00 · wird gesendet")
        #expect(visits.nextSteps(for: visit) == [.completed])

        // Die App wird neu geöffnet: Die Meldungen liegen noch im Ausgang.
        let reopened = model()
        #expect(reopened.outbox.pending.map(\.step) == [.enRoute, .onSite])

        server.recover()
        let steps = ["enRoute": "2026-12-15T09:00:00.000Z", "onSite": "2026-12-15T09:00:00.000Z"]
        let onSite = Self.answer("on_site", steps: steps)
        let list = VisitFixtures.list([Self.reported("on_site", steps: steps)])
        server.on("POST", Self.path) { _ in (200, onSite) }
        server.on("GET", "/api/my-visits") { _ in (200, list) }
        await reopened.refresh(using: client)

        // Die gescheiterten Versuche ohne Netz zählen nicht; danach gehen beide der Reihe nach hinaus.
        let delivered = server.requests("POST", Self.path).suffix(2).map { Self.fields(of: $0)["step"] }
        #expect(delivered == ["en_route", "on_site"])
        #expect(reopened.outbox.pending.isEmpty)
        #expect(outbox.load().pending.isEmpty)
        let current = try #require(reopened.visit(withId: Self.visitId))
        #expect(reopened.statusText(for: current) == "Vor Ort seit 10:00")
        // Die Meldungen gingen vor dem Neuladen hinaus.
        let methods = server.requests.map(\.method)
        let lastPost = try #require(methods.lastIndex(of: "POST"))
        let lastGet = try #require(methods.lastIndex(of: "GET"))
        #expect(lastPost < lastGet)
    }

    @Test func rejectedReportIsShownInsteadOfDropped() async throws {
        let (visits, visit) = try await loaded()
        server.on("POST", Self.path) { _ in
            (409, #"{"type":"about:blank","title":"Einsatz abgesagt","status":409,"detail":"Der Einsatz ist abgesagt."}"#)
        }

        await visits.report(.enRoute, for: visit, using: client)

        #expect(visits.outbox.pending.isEmpty)
        let rejection = try #require(visits.rejection(for: visit))
        #expect(rejection.step == .enRoute)
        #expect(rejection.message.contains("abgesagt"))
        #expect(visits.statusText(for: visit) == nil)
        #expect(outbox.load().rejected.count == 1)

        visits.dismissRejection(for: visit)
        #expect(visits.rejection(for: visit) == nil)
    }

    @Test func serverErrorKeepsTheReportForLater() async throws {
        let (visits, visit) = try await loaded()
        server.on("POST", Self.path) { _ in (503, #"{"type":"about:blank","title":"Störung","status":503}"#) }
        await visits.report(.onSite, for: visit, using: client)
        #expect(visits.outbox.pending.map(\.step) == [.onSite])
        #expect(visits.rejection(for: visit) == nil)
    }

    @Test func offersOnlyTheNextSensibleStep() async throws {
        let (visits, visit) = try await loaded()
        #expect(visits.nextSteps(for: visit) == [.enRoute, .onSite])
        var onSite = visit
        onSite.progress = .onSite
        onSite.onSiteAt = date("2026-12-15T08:30:00Z")
        #expect(visits.nextSteps(for: onSite) == [.completed])
        #expect(visits.statusText(for: onSite) == "Vor Ort seit 09:30")
        var done = onSite
        done.progress = .completed
        done.completedAt = date("2026-12-15T09:45:00Z")
        #expect(visits.nextSteps(for: done).isEmpty)
        #expect(visits.statusText(for: done) == "Abgeschlossen um 10:45")

        // Ein Schritt, der schon weiter ist als die Meldung, wird nicht noch einmal geschickt.
        await visits.report(.enRoute, for: onSite, using: client)
        #expect(server.requests("POST", Self.path).isEmpty)
    }
}

/// Abrechnung aus der App: Senden mit der Version aus dem CRM, Ausgang ohne Netz, Widerspruch.
@MainActor
struct BillingOutboxTests {
    let server = FakeServer()
    let cache: FileVisitCache
    let outbox: FileOutboxStore
    /// Dienstag, 15.12.2026, 10:00 in Wien.
    let now = date("2026-12-15T09:00:00Z")
    static let visitId = "00000000-0000-4000-8000-000000000001"
    static let billingPath = "/api/visits/\(visitId)/billing"
    static let progressPath = "/api/visits/\(visitId)/progress"

    static var period: [String: Any] {
        [
            "validFrom": "2026-01-01", "flatRateCents": 18500, "includedMinutes": 30, "includedKilometers": 20,
            "noSuccessCents": 7500, "extraQuarterHourCents": 3450, "perKilometerCents": 280, "surchargePercent": 70,
            "nightStart": "18:00", "nightEnd": "07:00",
        ]
    }
    static var flatRate: [String: Any] {
        [
            "kind": "flat_rate",
            "description": "Einsatz zum Fixpreis (inkl. 30 Minuten Arbeitszeit und Anfahrt bis 20 km)",
            "quantity": 1, "unitPriceCents": 18500, "amountCents": 18500,
        ]
    }

    /// Was das Büro erfasst hat: 08:00–08:30, 12 km.
    static var officeFacts: [String: Any] {
        [
            "workStartedAt": "2026-12-15T07:00:00.000Z", "workEndedAt": "2026-12-15T07:30:00.000Z",
            "outcome": "success", "distanceKm": 12, "customItems": [],
        ]
    }

    /// Was der Techniker erfasst: 10:00–10:45, 27 km, zwei Rohrstücke.
    let mine = BillingFacts(
        workStartedAt: date("2026-12-15T09:00:00Z"), workEndedAt: date("2026-12-15T09:45:00Z"),
        outcome: .success, distanceKm: 27,
        customItems: [CustomItem(description: "Rohrstück DN 100", quantity: 2, unitPriceCents: 1290)])

    init() {
        let directory = FileManager.default.temporaryDirectory.appending(path: "BillingOutboxTests-\(UUID().uuidString)")
        cache = FileVisitCache(url: directory.appending(path: "visits.json"))
        outbox = FileOutboxStore(url: directory.appending(path: "outbox.json"))
        documents = FileDocumentStore(directory: directory.appending(path: "Documents"))
    }

    let documents: FileDocumentStore

    private var client: Client {
        Client(apiURL: Fixtures.address.apiURL, transport: server)
    }

    private func model() -> VisitsModel {
        VisitsModel(cache: cache, outbox: outbox, documents: documents, now: { [now] in now })
    }

    /// Steht für das PDF vom iPhone.
    private let pdf = Data("%PDF-1.7 Arbeitsbericht".utf8)

    private func signed(customer: Bool = true) -> SignedWorkReport {
        SignedWorkReport(
            id: UUID(), pdf: pdf, createdAt: now,
            technician: Signer(name: "ANNA TECHNIKERIN", signedAt: now),
            customer: customer ? Signer(name: "MIA MIETERIN", signedAt: now) : nil,
            customerAbsentReason: customer ? nil : "Kunde nicht anwesend",
            grossTotalCents: 18500)
    }

    /// Antwort des CRM auf Anmelden und Hochladen des Arbeitsberichts.
    private static func signedDocument(_ id: UUID, uploaded: Bool, kind: String = "work_report") -> String {
        json([
            "id": id.uuidString.lowercased(), "visitId": visitId, "kind": kind, "version": 1,
            "sha256": String(repeating: "a", count: 64), "sizeBytes": 23,
            "createdAt": "2026-12-15T09:00:00.000Z",
            "createdBy": ["id": "00000000-0000-4000-8000-0000000000c1", "displayName": "Anna Technikerin"],
            "signatures": ["technician": ["name": "ANNA TECHNIKERIN", "signedAt": "2026-12-15T09:00:00.000Z"]],
            "uploaded": uploaded,
        ])
    }

    private static func json(_ object: Any) -> String {
        String(decoding: try! JSONSerialization.data(withJSONObject: object), as: UTF8.self)
    }

    /// Ein Einsatz mit Preisen, vor Ort seit 10:00; auf Wunsch mit Abrechnung im CRM.
    /// Mit Bericht im CRM: Abschließen geht nur mit Bericht; hier geht es um die Abrechnung.
    /// Ein freigegebener Auftrag mit Preisinfo, erfunden.
    static var orderText: [String: Any] {
        [
            "kind": "order", "version": 2, "title": "Auftrag mit Preisinfo", "body": "Beispieltext.",
            "confirmations": ["Ich wünsche den sofortigen Beginn der Arbeiten."],
        ]
    }

    private static func myVisit(billing: [String: Any]? = nil, order: Bool = false) -> String {
        var extra: [String: Any] = [
            "report": VisitFixtures.report(),
            "prices": ["priceListName": "Website", "period": period, "vat": ["status": "small_business", "ratePercent": 0]],
            "progress": [
                "state": "on_site",
                "onSite": [
                    "at": "2026-12-15T09:00:00.000Z",
                    "reportedBy": ["id": "00000000-0000-4000-8000-0000000000c1", "displayName": "Anna Technikerin"],
                ],
            ],
            "customItemsReviewed": true,
        ]
        if let billing { extra["billing"] = billing }
        if order { extra["requiredDocuments"] = ["work_report", "order"] }
        return VisitFixtures.list(
            [
                VisitFixtures.visit(
                    id: visitId, start: "2026-12-15T09:00:00.000Z", end: "2026-12-15T10:30:00.000Z", extra: extra)
            ], legalTexts: order ? [orderText] : nil
        )
    }

    /// `GET`/`PUT /api/visits/{id}/billing`: nichts erfasst oder die erfassten Fakten.
    private static func visitBilling(_ facts: [String: Any]?, version: Int, invoice: Bool = false) -> String {
        var billing: [String: Any] = [
            "visitId": visitId, "recorded": facts != nil, "customItems": [], "lineItems": [], "netTotalCents": 0,
            "version": version,
        ]
        if let facts {
            billing.merge(facts) { _, new in new }
            billing["lineItems"] = [flatRate]
            billing["netTotalCents"] = 18500
        }
        if invoice {
            billing["invoice"] = [
                "id": "00000000-0000-4000-8000-0000000000e1", "kind": "invoice", "status": "issued",
                "number": "2026-0007", "issueDate": "2026-12-15",
            ]
        }
        return json(billing)
    }

    private func loaded(billing: [String: Any]? = nil, order: Bool = false) async throws -> (VisitsModel, Visit) {
        let list = Self.myVisit(billing: billing, order: order)
        server.on("GET", "/api/my-visits") { _ in (200, list) }
        let visits = model()
        await visits.refresh(using: client)
        return (visits, try #require(visits.visit(withId: Self.visitId)))
    }

    private func body(_ request: FakeServer.Request) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: Data(request.body.utf8))) as? [String: Any] ?? [:]
    }

    @Test func sendsTheBillingWithTheVersionFromTheCRM() async throws {
        let (visits, visit) = try await loaded()
        let notYet = Self.visitBilling(nil, version: 3)
        var saved = Self.officeFacts
        saved["distanceKm"] = 27
        let answer = Self.visitBilling(saved, version: 4)
        server.on("GET", Self.billingPath) { _ in (200, notYet) }
        server.on("PUT", Self.billingPath) { _ in (200, answer) }

        await visits.recordBilling(mine, for: visit, using: client)

        let put = try #require(server.requests("PUT", Self.billingPath).first)
        let sent = body(put)
        #expect(sent["version"] as? Int == 3)
        #expect(sent["outcome"] as? String == "success")
        #expect(sent["distanceKm"] as? Int == 27)
        #expect(date(sent["workStartedAt"] as? String ?? "") == mine.workStartedAt)
        let items = sent["customItems"] as? [[String: Any]]
        #expect(items?.first?["description"] as? String == "Rohrstück DN 100")
        #expect(items?.first?["unitPriceCents"] as? Int == 1290)
        #expect(visits.outbox.pending.isEmpty)
        let updated = try #require(visits.visit(withId: Self.visitId))
        #expect(updated.billing?.netTotalCents == 18500)
        #expect(visits.billingText(for: updated) == "Gesamt 185,00 €")
        #expect(cache.load()?.visits.first?.billing?.facts.distanceKm == 27)
    }

    @Test func withoutNetworkTheBillingWaitsAndGoesOutBeforeCompletion() async throws {
        let (visits, visit) = try await loaded()
        server.failAll(with: .notConnectedToInternet)

        await visits.recordBilling(mine, for: visit, using: client)
        await visits.report(.completed, for: visit, using: client)
        #expect(visits.outbox.pending.map { $0.billing != nil } == [true, false])
        // 185,00 + 1 Viertelstunde 34,50 + 7 km 19,60 + 2 × 12,90, am iPhone gerechnet.
        #expect(visits.billingText(for: visit) == "Gesamt 264,90 € · wird gesendet")
        #expect(visits.billingFacts(for: visit) == mine)

        // Neu geöffnet: Beides liegt noch im Ausgang.
        let reopened = model()
        #expect(reopened.pendingBilling(for: visit)?.facts == mine)
        #expect(reopened.pendingBilling(for: visit)?.base == nil)

        server.recover()
        let notYet = Self.visitBilling(nil, version: 3)
        let answer = Self.visitBilling(Self.officeFacts, version: 4)
        server.on("GET", Self.billingPath) { _ in (200, notYet) }
        server.on("PUT", Self.billingPath) { _ in (200, answer) }
        let current = Self.myVisit()
        server.on("POST", Self.progressPath) { _ in (409, #"{"type":"about:blank","title":"x","status":409}"#) }
        server.on("GET", "/api/my-visits") { _ in (200, current) }
        let before = server.requests.count
        await reopened.refresh(using: client)

        let calls = server.requests.dropFirst(before).map { "\($0.method) \($0.path)" }
        #expect(
            calls == [
                "GET \(Self.billingPath)", "PUT \(Self.billingPath)", "POST \(Self.progressPath)", "GET /api/my-visits",
            ])
        #expect(reopened.outbox.pending.isEmpty)
    }

    @Test func officeChangesAreShownInsteadOfOverwritten() async throws {
        let (visits, visit) = try await loaded()
        let office = Self.visitBilling(Self.officeFacts, version: 5)
        server.on("GET", Self.billingPath) { _ in (200, office) }
        server.on("PUT", Self.billingPath) { _ in (200, office) }

        await visits.recordBilling(mine, for: visit, using: client)

        #expect(server.requests("PUT", Self.billingPath).isEmpty)
        let conflict = try #require(visits.billingConflict(for: visit))
        #expect(conflict.mine == mine)
        #expect(conflict.office?.facts.distanceKm == 12)
        #expect(visits.visit(withId: Self.visitId)?.billing?.facts.distanceKm == 12)
        #expect(visits.billingFacts(for: visit) == mine)
        #expect(outbox.load().conflicts.count == 1)

        // Der Techniker entscheidet: seine gilt.
        await visits.keepMyBilling(for: visit, using: client)
        let put = try #require(server.requests("PUT", Self.billingPath).first)
        #expect(body(put)["version"] as? Int == 5)
        #expect(body(put)["distanceKm"] as? Int == 27)
        #expect(visits.billingConflict(for: visit) == nil)
        #expect(visits.outbox.pending.isEmpty)
    }

    @Test func takingTheOfficeBillingDropsMine() async throws {
        let (visits, visit) = try await loaded()
        let office = Self.visitBilling(Self.officeFacts, version: 5)
        server.on("GET", Self.billingPath) { _ in (200, office) }
        await visits.recordBilling(mine, for: visit, using: client)
        #expect(visits.billingConflict(for: visit) != nil)

        visits.takeOfficeBilling(for: visit)

        #expect(visits.billingConflict(for: visit) == nil)
        let current = try #require(visits.visit(withId: Self.visitId))
        #expect(visits.billingFacts(for: current)?.distanceKm == 12)
        #expect(visits.billingText(for: current) == "Gesamt 185,00 €")
        #expect(server.requests("PUT", Self.billingPath).isEmpty)
    }

    @Test func billingWithAnInvoiceIsRejected() async throws {
        let recorded: [String: Any] = Self.officeFacts.merging([
            "lineItems": [Self.flatRate], "netTotalCents": 18500, "locked": false,
        ]) { _, new in new }
        let (visits, visit) = try await loaded(billing: recorded)
        #expect(visits.billingFacts(for: visit)?.distanceKm == 12)
        let invoiced = Self.visitBilling(Self.officeFacts, version: 6, invoice: true)
        server.on("GET", Self.billingPath) { _ in (200, invoiced) }

        await visits.recordBilling(mine, for: visit, using: client)

        #expect(server.requests("PUT", Self.billingPath).isEmpty)
        let rejection = try #require(visits.billingRejection(for: visit))
        #expect(rejection.message.contains("Rechnung"))
        #expect(visits.rejection(for: visit) == nil)
        visits.dismissBillingRejection(for: visit)
        #expect(visits.billingRejection(for: visit) == nil)
    }

    /// Antwort auf „abgeschlossen“: der Einsatz mit verrechneter Abrechnung.
    private static func completedVisit() -> String {
        let anna: [String: Any] = ["id": "00000000-0000-4000-8000-0000000000c1", "displayName": "Anna Technikerin"]
        let billing: [String: Any] = officeFacts.merging([
            "lineItems": [flatRate], "netTotalCents": 18500, "locked": true,
        ]) { _, new in new }
        return json(
            VisitFixtures.visit(
                id: visitId, start: "2026-12-15T09:00:00.000Z", end: "2026-12-15T10:30:00.000Z",
                extra: [
                    "progress": [
                        "state": "completed",
                        "onSite": ["at": "2026-12-15T09:00:00.000Z", "reportedBy": anna],
                        "completed": ["at": "2026-12-15T09:00:00.000Z", "reportedBy": anna],
                    ],
                    "billing": billing,
                ]))
    }

    @Test func completingSendsTheBillingAndThenTheCompletion() async throws {
        let (visits, visit) = try await loaded()
        // Ohne Abrechnung lässt sich nicht abschließen.
        #expect(!visits.canComplete(visit))
        await visits.report(.completed, for: visit, using: client)
        #expect(visits.outbox.pending.isEmpty)

        let notYet = Self.visitBilling(nil, version: 3)
        let answer = Self.visitBilling(Self.officeFacts, version: 4)
        let completed = Self.completedVisit()
        let work = signed()
        let documentsPath = "/api/visits/\(Self.visitId)/documents"
        let contentPath = "/api/documents/\(work.id.uuidString.lowercased())/content"
        let registered = Self.signedDocument(work.id, uploaded: false)
        let stored = Self.signedDocument(work.id, uploaded: true)
        server.on("GET", Self.billingPath) { _ in (200, notYet) }
        server.on("PUT", Self.billingPath) { _ in (200, answer) }
        server.on("POST", documentsPath) { _ in (201, registered) }
        server.on("PUT", contentPath) { _ in (200, stored) }
        server.on("POST", Self.progressPath) { _ in (200, completed) }
        let before = server.requests.count

        await visits.complete(mine, signed: work, for: visit, using: client)

        // Abrechnung, dann der Arbeitsbericht, dann der Abschluss: ohne Arbeitsbericht kein Abschluss.
        let calls = server.requests.dropFirst(before).map { "\($0.method) \($0.path)" }
        #expect(
            calls == [
                "GET \(Self.billingPath)", "PUT \(Self.billingPath)", "POST \(documentsPath)", "PUT \(contentPath)",
                "POST \(Self.progressPath)",
            ])
        let register = body(try #require(server.requests("POST", documentsPath).first))
        #expect(register["kind"] as? String == "work_report")
        #expect(register["sha256"] as? String == LocalPhoto.checksum(of: pdf))
        #expect(register["sizeBytes"] as? Int == pdf.count)
        let signatures = try #require(register["signatures"] as? [String: Any])
        #expect((signatures["customer"] as? [String: Any])?["name"] as? String == "MIA MIETERIN")
        #expect((signatures["technician"] as? [String: Any])?["name"] as? String == "ANNA TECHNIKERIN")
        #expect(try #require(server.requests("PUT", contentPath).first).body == String(decoding: pdf, as: UTF8.self))
        let document = try #require(visits.signedDocuments(for: visit).first)
        #expect(document.state == .uploaded)
        #expect(visits.pdf(of: document) == pdf)
        let post = try #require(server.requests("POST", Self.progressPath).first)
        #expect(body(post)["step"] as? String == "completed")
        #expect(date(body(post)["at"] as? String ?? "") == now)
        #expect(visits.outbox.pending.isEmpty)
        let updated = try #require(visits.visit(withId: Self.visitId))
        #expect(updated.progress == .completed)
        #expect(visits.billingText(for: updated) == "Gesamt 185,00 € · verrechnet")
    }

    @Test func theCompletionWaitsWhileTheBillingIsDisputed() async throws {
        let (visits, visit) = try await loaded()
        let office = Self.visitBilling(Self.officeFacts, version: 5)
        server.on("GET", Self.billingPath) { _ in (200, office) }

        await visits.complete(mine, signed: signed(), for: visit, using: client)

        #expect(server.requests("PUT", Self.billingPath).isEmpty)
        #expect(server.requests("POST", Self.progressPath).isEmpty)
        // Der Arbeitsbericht gehört zu diesem Abschluss; er geht nicht allein hinaus.
        #expect(server.requests("POST", "/api/visits/\(Self.visitId)/documents").isEmpty)
        #expect(visits.signedDocuments(for: visit).first?.state == .rejected)
        #expect(visits.outbox.pending.isEmpty)
        #expect(visits.billingConflict(for: visit) != nil)
        let held = try #require(visits.rejection(for: visit))
        #expect(held.step == .completed)
        #expect(held.message.hasPrefix("Der Abschluss wartet"))
        #expect(!visits.canComplete(visit))
        #expect(visits.nextSteps(for: visit) == [.completed])
    }

    @Test func theOrderComesBeforeTheCompletion() async throws {
        let (visits, visit) = try await loaded(order: true)
        #expect(visits.beforeWork(for: visit) == [.order])
        #expect(visits.missingDocuments(for: visit) == [.order])
        #expect(visits.legalText(.order)?.version == 2)

        // Ohne Auftrag geht kein Abschluss hinaus.
        await visits.complete(mine, signed: signed(), for: visit, using: client)
        #expect(server.requests("POST", Self.progressPath).isEmpty)
        #expect(visits.outbox.pending.isEmpty)

        let documentsPath = "/api/visits/\(Self.visitId)/documents"
        var order = signed()
        order.kind = .order
        order.legalTextVersion = 2
        order.confirmations = ["Ich wünsche den sofortigen Beginn der Arbeiten."]
        order.grossTotalCents = nil
        let contentPath = "/api/documents/\(order.id.uuidString.lowercased())/content"
        let registered = Self.signedDocument(order.id, uploaded: false, kind: "order")
        let stored = Self.signedDocument(order.id, uploaded: true, kind: "order")
        server.on("POST", documentsPath) { _ in (201, registered) }
        server.on("PUT", contentPath) { _ in (200, stored) }

        await visits.sign(order, for: visit, using: client)

        let register = body(try #require(server.requests("POST", documentsPath).first))
        #expect(register["kind"] as? String == "order")
        #expect(register["legalTextVersion"] as? Int == 2)
        #expect(register["confirmations"] as? [String] == ["Ich wünsche den sofortigen Beginn der Arbeiten."])
        #expect(!register.keys.contains("grossTotalCents"))
        #expect(visits.missingDocuments(for: visit).isEmpty)
        #expect(visits.signedDocuments(for: visit, kind: .order).first?.state == .uploaded)
        // Der Arbeitsbericht ist davon getrennt.
        #expect(visits.signedDocuments(for: visit).isEmpty)
    }

    @Test func aRefusedWorkReportHoldsBackTheCompletion() async throws {
        let (visits, visit) = try await loaded()
        let notYet = Self.visitBilling(nil, version: 3)
        let answer = Self.visitBilling(Self.officeFacts, version: 4)
        server.on("GET", Self.billingPath) { _ in (200, notYet) }
        server.on("PUT", Self.billingPath) { _ in (200, answer) }
        server.on("POST", "/api/visits/\(Self.visitId)/documents") { _ in
            (409, #"{"type":"about:blank","title":"Einsatz abgeschlossen","status":409}"#)
        }

        await visits.complete(mine, signed: signed(customer: false), for: visit, using: client)

        #expect(server.requests("POST", Self.progressPath).isEmpty)
        let refused = try #require(visits.documentRejection(for: visit))
        #expect(refused.message.hasPrefix("Das CRM nimmt den Arbeitsbericht nicht an"))
        let held = try #require(visits.rejection(for: visit))
        #expect(held.message == "Der Abschluss wartet: Erst den Arbeitsbericht klären, dann noch einmal abschließen.")
        // Kein Fehler der Abrechnung.
        #expect(visits.billingRejection(for: visit) == nil)
        #expect(visits.signedDocuments(for: visit).first?.state == .rejected)
        visits.dismissDocumentRejection(for: visit)
        #expect(visits.documentRejection(for: visit) == nil)
    }

    @Test func readsTheOutboxOfAnOlderVersion() throws {
        let old = #"{"pending":[{"id":"6F1C7C8E-2B7B-4E57-9D3A-2D1B3F0C9A11","visitId":"v1","step":"en_route","at":787000000}],"rejected":[]}"#
        let decoded = try JSONDecoder().decode(Outbox.self, from: Data(old.utf8))
        #expect(decoded.pending.first?.step == .enRoute)
        #expect(decoded.pending.first?.billing == nil)
        #expect(decoded.pending.first?.visitReport == nil)
        #expect(decoded.conflicts.isEmpty)
        #expect(decoded.reportConflicts.isEmpty)
    }
}

@MainActor
struct ReportOutboxTests {
    let server = FakeServer()
    let cache: FileVisitCache
    let outbox: FileOutboxStore
    /// Dienstag, 15.12.2026, 10:00 in Wien.
    let now = date("2026-12-15T09:00:00Z")
    static let visitId = "00000000-0000-4000-8000-000000000001"
    static let reportPath = "/api/visits/\(visitId)/report"
    static let progressPath = "/api/visits/\(visitId)/progress"
    static var catalog: [String: Any] {
        [
            "causes": ["Fett", "Wurzeleinwuchs"], "methods": ["Spirale", "Hochdruckspülung"],
            "snippets": ["symptoms": ["Wasser staut sich zurück."], "measures": [], "result": []], "version": 4,
        ]
    }

    /// Was der Techniker erfasst.
    let mine = ReportFacts(
        side: .outside, symptoms: "Wasser staut sich zurück.", causes: ["Wurzeleinwuchs"], causeNote: nil,
        methods: ["Hochdruckspülung"], measures: nil, result: .recommendation,
        resultNote: "Kamerainspektion empfohlen.")

    init() {
        let directory = FileManager.default.temporaryDirectory.appending(path: "ReportOutboxTests-\(UUID().uuidString)")
        cache = FileVisitCache(url: directory.appending(path: "visits.json"))
        outbox = FileOutboxStore(url: directory.appending(path: "outbox.json"))
    }

    private var client: Client {
        Client(apiURL: Fixtures.address.apiURL, transport: server)
    }

    private func model() -> VisitsModel {
        VisitsModel(cache: cache, outbox: outbox, now: { [now] in now })
    }

    private static func json(_ object: Any) -> String {
        String(decoding: try! JSONSerialization.data(withJSONObject: object), as: UTF8.self)
    }

    private static var empty: [String: Any] {
        ["visitId": visitId, "recorded": false, "causes": [], "methods": [], "version": 1]
    }

    /// Ein Einsatz, vor Ort seit 10:00; auf Wunsch mit Bericht im CRM.
    private func loaded(report: [String: Any]? = nil) async throws -> (VisitsModel, Visit) {
        var extra: [String: Any] = [
            "progress": [
                "state": "on_site",
                "onSite": [
                    "at": "2026-12-15T09:00:00.000Z",
                    "reportedBy": ["id": "00000000-0000-4000-8000-0000000000c1", "displayName": "Anna Technikerin"],
                ],
            ]
        ]
        if let report { extra["report"] = report }
        let list = VisitFixtures.list(
            [
                VisitFixtures.visit(
                    id: Self.visitId, start: "2026-12-15T09:00:00.000Z", end: "2026-12-15T10:30:00.000Z",
                    extra: extra)
            ], catalog: Self.catalog)
        server.on("GET", "/api/my-visits") { _ in (200, list) }
        let visits = model()
        await visits.refresh(using: client)
        return (visits, try #require(visits.visit(withId: Self.visitId)))
    }

    private func body(_ request: FakeServer.Request) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: Data(request.body.utf8))) as? [String: Any] ?? [:]
    }

    @Test func keepsTheCatalogForReportsWithoutNetwork() async throws {
        _ = try await loaded()
        let offline = model()
        #expect(offline.reportCatalog.causes == ["Fett", "Wurzeleinwuchs"])
        #expect(offline.reportCatalog.symptomSnippets == ["Wasser staut sich zurück."])
        #expect(cache.load()?.reportCatalog?.methods == ["Spirale", "Hochdruckspülung"])
    }

    @Test func sendsTheReportWithTheVersionFromTheCRM() async throws {
        let (visits, visit) = try await loaded()
        let notYet = Self.json(Self.empty)
        var saved = VisitFixtures.report(causes: ["Wurzeleinwuchs"], result: "recommendation")
        saved["side"] = "outside"
        saved["methods"] = ["Hochdruckspülung"]
        saved["symptoms"] = "Wasser staut sich zurück."
        saved["resultNote"] = "Kamerainspektion empfohlen."
        let answer = Self.json(saved)
        server.on("GET", Self.reportPath) { _ in (200, notYet) }
        server.on("PUT", Self.reportPath) { _ in (200, answer) }

        await visits.recordReport(mine, for: visit, using: client)

        let put = try #require(server.requests("PUT", Self.reportPath).first)
        let sent = body(put)
        #expect(sent["version"] as? Int == 1)
        #expect(sent["side"] as? String == "outside")
        #expect(sent["causes"] as? [String] == ["Wurzeleinwuchs"])
        #expect(sent["result"] as? String == "recommendation")
        #expect(sent["resultNote"] as? String == "Kamerainspektion empfohlen.")
        #expect(sent["causeNote"] == nil)
        #expect(visits.outbox.pending.isEmpty)
        let updated = try #require(visits.visit(withId: Self.visitId))
        #expect(updated.report == mine)
        #expect(visits.reportText(for: updated) == "Wurzeleinwuchs · Empfehlung")
    }

    @Test func withoutNetworkTheReportWaitsAndGoesOutFirst() async throws {
        let (visits, visit) = try await loaded()
        server.failAll(with: .notConnectedToInternet)

        await visits.recordReport(mine, for: visit, using: client)

        #expect(visits.reportText(for: visit) == "Wurzeleinwuchs · Empfehlung · wird gesendet")
        #expect(visits.reportFacts(for: visit) == mine)
        let reopened = model()
        #expect(reopened.pendingVisitReport(for: visit)?.facts == mine)
        #expect(reopened.pendingVisitReport(for: visit)?.base == nil)
    }

    @Test func officeChangesAreShownAndTheCompletionWaits() async throws {
        let (visits, visit) = try await loaded()
        let office = Self.json(VisitFixtures.report(version: 5))
        server.on("GET", Self.reportPath) { _ in (200, office) }
        server.failAll(with: .notConnectedToInternet)
        await visits.recordReport(mine, for: visit, using: client)
        server.recover()

        await visits.sendPending(using: client)

        #expect(server.requests("PUT", Self.reportPath).isEmpty)
        let conflict = try #require(visits.reportConflict(for: visit))
        #expect(conflict.mine == mine)
        #expect(conflict.office?.causes == ["Fett"])
        #expect(!visits.canComplete(visit))
        #expect(outbox.load().reportConflicts.count == 1)

        visits.takeOfficeReport(for: visit)
        #expect(visits.reportConflict(for: visit) == nil)
        #expect(visits.reportFacts(for: visit)?.causes == ["Fett"])
    }

    @Test func withoutReportThereIsNoCompletion() async throws {
        let (visits, visit) = try await loaded()
        #expect(visits.reportFacts(for: visit) == nil)
        #expect(!visits.canComplete(visit))
        let billing = BillingFacts(
            workStartedAt: date("2026-12-15T09:00:00Z"), workEndedAt: date("2026-12-15T09:45:00Z"),
            outcome: .success, distanceKm: 12, customItems: [])
        let work = SignedWorkReport(
            id: UUID(), pdf: Data("%PDF".utf8), createdAt: now,
            technician: Signer(name: "ANNA", signedAt: now), customer: nil,
            customerAbsentReason: "Kunde nicht anwesend", grossTotalCents: nil)
        await visits.complete(billing, signed: work, for: visit, using: client)
        #expect(visits.outbox.pending.isEmpty)
        #expect(server.requests("POST", Self.progressPath).isEmpty)
    }

    @Test func readsTheReportFromTheCRM() async throws {
        let (visits, visit) = try await loaded(report: VisitFixtures.report())
        #expect(visit.report?.side == .inside)
        #expect(visits.reportText(for: visit) == "Fett · Behoben")
    }
}

@MainActor
struct PhotoTests {
    let server = FakeServer()
    let cache: FileVisitCache
    let outbox: FileOutboxStore
    let store: FilePhotoStore
    /// Dienstag, 15.12.2026, 10:00 in Wien.
    let now = date("2026-12-15T09:00:00Z")
    static let visitId = "00000000-0000-4000-8000-000000000001"
    /// Steht für ein JPEG; die Prüfsumme von „abc“ ist bekannt.
    let original = Data("abc".utf8)
    static let abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"

    init() {
        let directory = FileManager.default.temporaryDirectory.appending(path: "PhotoTests-\(UUID().uuidString)")
        cache = FileVisitCache(url: directory.appending(path: "visits.json"))
        outbox = FileOutboxStore(url: directory.appending(path: "outbox.json"))
        store = FilePhotoStore(directory: directory.appending(path: "Photos"))
    }

    private var client: Client {
        Client(apiURL: Fixtures.address.apiURL, transport: server)
    }

    private func model() -> VisitsModel {
        VisitsModel(cache: cache, outbox: outbox, photos: store, now: { [now] in now })
    }

    /// Antwort des CRM auf Anmelden und Hochladen: das Foto.
    private static func asset(_ id: UUID, phase: String = "before", uploaded: Bool) -> String {
        var media = media(phase)
        media["id"] = id.uuidString.lowercased()
        media["uploaded"] = uploaded
        return String(decoding: try! JSONSerialization.data(withJSONObject: media), as: UTF8.self)
    }

    private static func media(_ phase: String) -> [String: Any] {
        [
            "id": "00000000-0000-4000-8000-0000000000f1", "visitId": visitId, "kind": "photo", "phase": phase,
            "sha256": abc, "contentType": "image/jpeg", "sizeBytes": 3, "capturedAt": "2026-12-15T08:30:00.000Z",
            "capturedBy": ["id": "00000000-0000-4000-8000-0000000000c2", "displayName": "Erika Muster"],
            "device": "iPhone17,1 · iOS 26.2", "uploaded": true,
        ]
    }

    private func loaded(media: [[String: Any]] = []) async throws -> (VisitsModel, Visit) {
        let list = VisitFixtures.list([
            VisitFixtures.visit(
                id: Self.visitId, start: "2026-12-15T09:00:00.000Z", end: "2026-12-15T10:30:00.000Z",
                extra: ["media": media])
        ])
        server.on("GET", "/api/my-visits") { _ in (200, list) }
        let visits = model()
        await visits.refresh(using: client)
        return (visits, try #require(visits.visit(withId: Self.visitId)))
    }

    private func body(_ request: FakeServer.Request) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: Data(request.body.utf8))) as? [String: Any] ?? [:]
    }

    @Test func checksumIsSHA256OfTheOriginal() {
        #expect(LocalPhoto.checksum(of: original) == Self.abc)
    }

    @Test func registersThenUploadsTheUnchangedOriginal() async throws {
        let (visits, visit) = try await loaded()
        server.failAll(with: .notConnectedToInternet)
        await visits.addPhoto(original, phase: .before, for: visit, using: client)
        let photo = try #require(visits.photos(for: visit).first)
        #expect(photo.sha256 == Self.abc)
        #expect(photo.sizeBytes == 3)
        #expect(photo.capturedAt == now)
        #expect(photo.state == .waiting)
        #expect(visits.pendingPhotoCount == 1)
        #expect(visits.photoText(for: visit) == "1 vorher · 1 wird hochgeladen")
        #expect(store.original(id: photo.id) == original)

        // Nach dem Funkloch, auch nach einem Neustart der App.
        server.recover()
        let path = "/api/media/\(photo.id.uuidString.lowercased())/content"
        let registered = Self.asset(photo.id, uploaded: false)
        let stored = Self.asset(photo.id, uploaded: true)
        server.on("POST", "/api/visits/\(Self.visitId)/media") { _ in (201, registered) }
        server.on("PUT", path) { _ in (200, stored) }
        let reopened = model()
        await reopened.uploadPhotos(using: client)

        let post = try #require(server.requests("POST", "/api/visits/\(Self.visitId)/media").first)
        let sent = body(post)
        #expect(sent["id"] as? String == photo.id.uuidString.lowercased())
        #expect(sent["sha256"] as? String == Self.abc)
        #expect(sent["phase"] as? String == "before")
        #expect(sent["contentType"] as? String == "image/jpeg")
        #expect(sent["sizeBytes"] as? Int == 3)
        let put = try #require(server.requests("PUT", path).first)
        #expect(put.body == "abc")
        #expect(reopened.photos.first?.state == .uploaded)
        #expect(reopened.pendingPhotoCount == 0)
        #expect(store.load().first?.state == .uploaded)
    }

    @Test func aRejectedPhotoSaysWhy() async throws {
        let (visits, visit) = try await loaded()
        server.on("POST", "/api/visits/\(Self.visitId)/media") { _ in
            (409, #"{"type":"about:blank","title":"Einsatz abgesagt","status":409}"#)
        }
        await visits.addPhoto(original, phase: .after, for: visit, using: client)
        let photo = try #require(visits.photos(for: visit).first)
        #expect(photo.state == .rejected)
        #expect(photo.message?.contains("abgesagt") == true)
        #expect(visits.pendingPhotoCount == 0)

        visits.dismissPhotoRejection(photo)
        #expect(visits.photos(for: visit).isEmpty)
        #expect(store.original(id: photo.id) == nil)
    }

    @Test func aWrongChecksumIsRejected() async throws {
        let (visits, visit) = try await loaded()
        server.failAll(with: .notConnectedToInternet)
        await visits.addPhoto(original, phase: .after, for: visit, using: client)
        server.recover()
        let photo = try #require(visits.photos(for: visit).first)
        let registered = Self.asset(photo.id, phase: "after", uploaded: false)
        server.on("POST", "/api/visits/\(Self.visitId)/media") { _ in (201, registered) }
        server.on("PUT", "/api/media/\(photo.id.uuidString.lowercased())/content") { _ in
            (422, #"{"type":"about:blank","title":"Prüfsumme stimmt nicht","status":422}"#)
        }
        await visits.uploadPhotos(using: client)
        #expect(visits.photos(for: visit).first?.state == .rejected)
        #expect(visits.photos(for: visit).first?.message?.contains("Prüfsumme") == true)
    }

    @Test func missingPhasesCountPhotosOfColleaguesInTheCRM() async throws {
        let (visits, visit) = try await loaded(media: [Self.media("before")])
        #expect(visits.missingPhotoPhases(for: visit) == [.after])
        #expect(visits.photoText(for: visit) == "1 vorher")

        server.failAll(with: .notConnectedToInternet)
        await visits.addPhoto(original, phase: .after, for: visit, using: client)
        #expect(visits.missingPhotoPhases(for: visit).isEmpty)
    }

    @Test func keepsOriginalsOnlyWhileTheVisitIsListedOrNotYetSent() async throws {
        let (visits, visit) = try await loaded()
        server.failAll(with: .notConnectedToInternet)
        await visits.addPhoto(original, phase: .before, for: visit, using: client)
        await visits.addPhoto(Data("def".utf8), phase: .after, for: visit, using: client)
        server.recover()
        let uploaded = try #require(visits.photos(for: visit).first)
        let waiting = try #require(visits.photos(for: visit).last)
        let registered = Self.asset(uploaded.id, uploaded: false)
        let stored = Self.asset(uploaded.id, uploaded: true)
        let uploadedId = uploaded.id.uuidString.lowercased()
        server.on("POST", "/api/visits/\(Self.visitId)/media") { request in
            request.body.contains(uploadedId) ? (201, registered) : (500, "{}")
        }
        server.on("PUT", "/api/media/\(uploadedId)/content") { _ in (200, stored) }
        await visits.uploadPhotos(using: client)
        #expect(visits.photos(for: visit).map(\.state) == [.uploaded, .waiting])

        // Der Einsatz ist nicht mehr in der Liste: Das Hochgeladene geht, das Wartende bleibt.
        server.on("GET", "/api/my-visits") { _ in (200, VisitFixtures.list([])) }
        server.on("POST", "/api/visits/\(Self.visitId)/media") { _ in (500, "{}") }
        await visits.refresh(using: client)
        #expect(visits.photos.map(\.id) == [waiting.id])
        #expect(store.original(id: uploaded.id) == nil)
        #expect(store.original(id: waiting.id) != nil)
    }

    // MARK: Markierungen

    private static let arrow = Marking(
        kind: .arrow, color: .red, points: [.init(x: 0.1, y: 0.2), .init(x: 0.5, y: 0.55)])
    private static let note = Marking(kind: .text, color: .yellow, points: [.init(x: 0.6, y: 0.1)], text: "Fett")

    private static var completed: [String: Any] {
        let anna = ["id": "00000000-0000-4000-8000-0000000000c1", "displayName": "Anna Technikerin"]
        return [
            "state": "completed",
            "onSite": ["at": "2026-12-15T08:00:00.000Z", "reportedBy": anna],
            "completed": ["at": "2026-12-15T08:50:00.000Z", "reportedBy": anna],
        ]
    }

    /// Ein Foto, das das CRM schon hat.
    private func uploadedPhoto(_ visits: VisitsModel, _ visit: Visit) async throws -> LocalPhoto {
        server.failAll(with: .notConnectedToInternet)
        await visits.addPhoto(original, phase: .before, for: visit, using: client)
        server.recover()
        let photo = try #require(visits.photos(for: visit).first)
        let id = photo.id.uuidString.lowercased()
        let registered = Self.asset(photo.id, uploaded: false)
        let stored = Self.asset(photo.id, uploaded: true)
        server.on("POST", "/api/visits/\(Self.visitId)/media") { _ in (201, registered) }
        server.on("PUT", "/api/media/\(id)/content") { _ in (200, stored) }
        server.on("PUT", "/api/media/\(id)/annotation") { _ in (200, stored) }
        await visits.uploadPhotos(using: client)
        return try #require(visits.photos(for: visit).first)
    }

    @Test func marksAPhotoAndUploadsOnlyTheLayer() async throws {
        let (visits, visit) = try await loaded()
        let photo = try await uploadedPhoto(visits, visit)
        #expect(visits.canMark(photo))

        await visits.setMarkings([Self.arrow, Self.note], for: photo, using: client)

        let path = "/api/media/\(photo.id.uuidString.lowercased())/annotation"
        let put = try #require(server.requests("PUT", path).first)
        let sent = body(put)
        let shapes = try #require(sent["shapes"] as? [[String: Any]])
        #expect(shapes.count == 2)
        #expect(shapes.first?["kind"] as? String == "arrow")
        #expect(shapes.first?["color"] as? String == "red")
        #expect((shapes.first?["points"] as? [[String: Any]])?.last?["x"] as? Double == 0.5)
        #expect(shapes.last?["text"] as? String == "Fett")
        #expect((sent["editedAt"] as? String)?.hasPrefix("2026-12-15T09:00:00") == true)
        let marked = try #require(visits.photos(for: visit).first)
        #expect(marked.markings == [Self.arrow, Self.note])
        #expect(marked.hasPendingMarkings == false)
        // Das Original bleibt, wie es aufgenommen wurde.
        #expect(store.original(id: photo.id) == original)
        #expect(store.load().first?.markings == [Self.arrow, Self.note])
    }

    @Test func markingsWaitForTheNetwork() async throws {
        let (visits, visit) = try await loaded()
        let photo = try await uploadedPhoto(visits, visit)
        server.failAll(with: .notConnectedToInternet)
        await visits.setMarkings([Self.arrow], for: photo, using: client)
        #expect(visits.photos(for: visit).first?.hasPendingMarkings == true)

        // Auch nach einem Neustart der App gehen sie, sobald Netz da ist.
        server.recover()
        let reopened = model()
        await reopened.uploadPhotos(using: client)
        let path = "/api/media/\(photo.id.uuidString.lowercased())/annotation"
        #expect(!server.requests("PUT", path).isEmpty)
        #expect(reopened.photos.first?.hasPendingMarkings == false)
    }

    @Test func noMarkingAfterCompletion() async throws {
        let list = VisitFixtures.list([
            VisitFixtures.visit(
                id: Self.visitId, start: "2026-12-15T07:00:00.000Z", end: "2026-12-15T08:30:00.000Z",
                extra: ["progress": Self.completed])
        ])
        server.on("GET", "/api/my-visits") { _ in (200, list) }
        let visits = model()
        await visits.refresh(using: client)
        let visit = try #require(visits.visit(withId: Self.visitId))
        server.failAll(with: .notConnectedToInternet)
        await visits.addPhoto(original, phase: .after, for: visit, using: client)
        let photo = try #require(visits.photos(for: visit).first)

        #expect(!visits.canMark(photo))
        await visits.setMarkings([Self.arrow], for: photo, using: client)
        #expect(visits.photos(for: visit).first?.markings == nil)
    }

    @Test func aRefusedMarkingSaysWhy() async throws {
        let (visits, visit) = try await loaded()
        let photo = try await uploadedPhoto(visits, visit)
        server.on("PUT", "/api/media/\(photo.id.uuidString.lowercased())/annotation") { _ in
            (409, #"{"type":"about:blank","title":"Einsatz abgeschlossen","status":409}"#)
        }
        await visits.setMarkings([Self.arrow], for: photo, using: client)
        let refused = try #require(visits.photos(for: visit).first)
        #expect(refused.hasPendingMarkings == false)
        #expect(refused.markingsMessage?.contains("abgeschlossen") == true)

        visits.dismissMarkingsRejection(refused)
        #expect(visits.photos(for: visit).first?.markingsMessage == nil)
    }
}

struct ReportFormTests {
    @Test func asksForWhatTheCRMNeeds() {
        var form = ReportForm(facts: nil)
        form.result = .notResolved
        let problems = form.validated().problems
        #expect(problems[.side] == "Bitte innen, außen oder beides wählen.")
        #expect(problems[.causes] == "Bitte eine Ursache wählen oder beschreiben.")
        #expect(problems[.measures] == "Bitte die Maßnahmen angeben: ein Verfahren wählen oder beschreiben.")
        #expect(problems[.resultNote] == "Bitte beschreiben, was offen ist oder was empfohlen wird.")
        #expect(form.validated().facts == nil)
    }

    @Test func cleansUpLikeTheCRM() throws {
        var form = ReportForm(facts: nil)
        form.side = .inside
        form.symptoms = "  "
        form.causes = ["Fett", " Fett ", "Ablagerungen"]
        form.measures = "  Spirale eingesetzt.\n"
        form.result = .resolved
        form.resultNote = "bleibt nicht"
        let facts = try #require(form.validated().facts)
        #expect(facts.symptoms == nil)
        #expect(facts.causes == ["Fett", "Ablagerungen"])
        #expect(facts.methods.isEmpty)
        #expect(facts.measures == "Spirale eingesetzt.")
        #expect(facts.resultNote == nil)
        #expect(ReportForm(facts: facts).validated().facts == facts)
    }

    @Test func appendsSnippets() {
        #expect(ReportForm.append("Gluckern.", to: "") == "Gluckern.")
        #expect(ReportForm.append("Gluckern.", to: "Wasser steht. ") == "Wasser steht. Gluckern.")
    }
}

struct ViennaTests {
    @Test func showsTimesInViennaInWinterAndSummer() {
        #expect(Vienna.time(date("2026-12-15T07:00:00Z")) == "08:00")
        #expect(Vienna.time(date("2026-07-01T06:00:00Z")) == "08:00")
        #expect(Vienna.timeRange(from: date("2026-12-15T07:00:00Z"), to: date("2026-12-15T08:30:00Z")) == "08:00–09:30")
        #expect(Vienna.timestamp(date("2026-12-15T07:15:00Z")) == "15.12.2026, 08:15")
    }

    @Test func dayStartsAtMidnightInVienna() {
        #expect(Vienna.startOfDay(date("2026-12-14T23:30:00Z")) == date("2026-12-14T23:00:00Z"))
        #expect(Vienna.startOfDay(date("2026-07-01T21:30:00Z")) == date("2026-06-30T22:00:00Z"))
    }

    @Test func namesTheDaysTheAustrianWay() {
        let today = date("2026-12-15T09:00:00Z")
        #expect(Vienna.dayTitle(date("2026-12-14T23:00:00Z"), today: today) == "Heute")
        #expect(Vienna.dayTitle(date("2026-12-15T23:00:00Z"), today: today) == "Morgen")
        #expect(Vienna.dayTitle(date("2026-12-16T23:00:00Z"), today: today) == "Donnerstag, 17. Dezember")
        #expect(Vienna.dayTitle(date("2027-01-06T23:00:00Z"), today: today) == "Donnerstag, 7. Jänner")
    }
}

struct VisitLinksTests {
    private let address = Visit.Address(street: "Probeweg 7", postalCode: "2485", city: "Testdorf", country: "AT")

    @Test func directionsOpenAppleMapsWithTheAddress() throws {
        let url = try #require(VisitLinks.directions(to: address))
        #expect(url.host() == "maps.apple.com")
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
        #expect(items?.first { $0.name == "daddr" }?.value == "Probeweg 7, 2485 Testdorf")
    }

    @Test func addressesAbroadKeepTheirCountry() {
        var abroad = address
        abroad.country = "DE"
        #expect(abroad.singleLine == "Probeweg 7, 2485 Testdorf, DE")
    }

    @Test func callUsesTheNumber() {
        #expect(VisitLinks.call("+436641234567")?.absoluteString == "tel:+436641234567")
        #expect(VisitLinks.call("") == nil)
    }
}

struct FileVisitCacheTests {
    @Test func savesAndLoads() throws {
        let directory = FileManager.default.temporaryDirectory.appending(path: "FileVisitCacheTests-\(UUID().uuidString)")
        let cache = FileVisitCache(url: directory.appending(path: "Visits/visits.json"))
        #expect(cache.load() == nil)

        let snapshot = VisitSnapshot(fetchedAt: date("2026-12-15T09:00:00Z"), visits: [])
        try cache.save(snapshot)
        #expect(cache.load() == snapshot)

        try Data("kaputt".utf8).write(to: cache.url)
        #expect(cache.load() == nil)
        try FileManager.default.removeItem(at: directory)
    }
}

struct MarkingTests {
    @Test func checksLikeTheCRM() {
        let a = Marking.Point(x: 0.1, y: 0.1)
        let b = Marking.Point(x: 0.5, y: 0.5)
        #expect(Marking(kind: .arrow, color: .red, points: [a, b]).isValid)
        #expect(!Marking(kind: .arrow, color: .red, points: [a]).isValid)
        #expect(!Marking(kind: .ellipse, color: .red, points: [a, b], text: "x").isValid)
        #expect(Marking(kind: .text, color: .white, points: [a], text: "Riss").isValid)
        #expect(!Marking(kind: .text, color: .white, points: [a], text: "  ").isValid)
        #expect(!Marking(kind: .freehand, color: .red, points: [a]).isValid)
        // Ein Tippen ist kein Pfeil.
        #expect(!Marking(kind: .arrow, color: .red, points: [a, .init(x: 0.101, y: 0.1)]).isBigEnough)
    }

    @Test func pointsStayOnThePhoto() {
        let point = Marking.Point(x: -0.2, y: 1.4)
        #expect(point.x == 0)
        #expect(point.y == 1)
        let rect = CGRect(x: 0, y: 100, width: 400, height: 300)
        let inside = MarkingStyle.point(CGPoint(x: 100, y: 175), in: rect)
        #expect(inside == Marking.Point(x: 0.25, y: 0.25))
        #expect(MarkingStyle.location(inside, in: rect) == CGPoint(x: 100, y: 175))
    }

    @Test func fitsThePhotoIntoTheScreen() {
        let rect = MarkingStyle.fittedRect(for: CGSize(width: 4032, height: 3024), in: CGSize(width: 400, height: 800))
        #expect(abs(rect.width - 400) < 0.001)
        #expect(abs(rect.height - 300) < 0.001)
        #expect(abs(rect.minY - 250) < 0.001)
    }

    @Test func freehandKeepsSpacedPointsWithinTheLimit() {
        var points = [Marking.Point(x: 0.5, y: 0.5)]
        points = MarkingStyle.appending(.init(x: 0.501, y: 0.5), to: points)
        #expect(points.count == 1)
        points = MarkingStyle.appending(.init(x: 0.51, y: 0.5), to: points)
        #expect(points.count == 2)
        let full = (0..<MarkingStyle.maxPoints).map { Marking.Point(x: Double($0) / 4000, y: 0) }
        #expect(MarkingStyle.appending(.init(x: 1, y: 1), to: full).count == MarkingStyle.maxPoints)
    }

    @Test func arrowHeadIsSymmetric() {
        let (left, right) = MarkingStyle.arrowHead(
            from: CGPoint(x: 0, y: 0), to: CGPoint(x: 100, y: 0), length: 10)
        #expect(abs(left.x - right.x) < 0.0001)
        #expect(abs(left.y + right.y) < 0.0001)
        #expect(left.x < 100)
    }

    @Test func photosStoredBeforeMarkingsStillLoad() throws {
        let json = #"[{"id":"8F2B6C1E-1D2A-4B3C-9D4E-5F6A7B8C9D0E","visitId":"v","phase":"before","sha256":"abc","sizeBytes":3,"capturedAt":0,"device":"iPhone","state":"uploaded"}]"#
        let photos = try JSONDecoder().decode([LocalPhoto].self, from: Data(json.utf8))
        #expect(photos.first?.markings == nil)
        #expect(photos.first?.hasPendingMarkings == false)
    }
}

struct SignatureFormTests {
    let now = date("2026-12-15T09:00:00Z")
    let line: [[Marking.Point]] = [[.init(x: 0.1, y: 0.5), .init(x: 0.9, y: 0.5)]]

    @Test func needsNameAndSignatureOfBoth() throws {
        var form = SignatureForm(technicianName: " Anna Technikerin ")
        let empty = form.validated(now: now)
        #expect(empty == nil)
        #expect(form.problem == "Bitte den Kunden mit Namen in Druckschrift unterschreiben lassen.")

        form.customerName = "MIA MIETERIN"
        form.customerStrokes = [[.init(x: 0.5, y: 0.5)]]
        let dot = form.validated(now: now)
        #expect(dot == nil)
        form.customerStrokes = line
        let withoutTechnician = form.validated(now: now)
        #expect(withoutTechnician == nil)
        #expect(form.problem == "Bitte als Techniker mit Namen unterschreiben.")

        form.technicianStrokes = line
        let result = form.validated(now: now)
        let signed = try #require(result)
        #expect(signed.customer == Signer(name: "MIA MIETERIN", signedAt: now))
        #expect(signed.technician == Signer(name: "Anna Technikerin", signedAt: now))
        #expect(signed.customerAbsentReason == nil)
        #expect(form.problem == nil)
    }

    @Test func withoutTheCustomerOnlyWithAReason() throws {
        var form = SignatureForm(technicianName: "Anna Technikerin")
        form.technicianStrokes = line
        form.customerAbsent = true
        let missing = form.validated(now: now)
        #expect(missing == nil)
        #expect(form.problem == "Bitte angeben, warum der Kunde nicht unterschreibt.")
        form.absentReason = "Kunde nicht anwesend"
        let result = form.validated(now: now)
        let signed = try #require(result)
        #expect(signed.customer == nil)
        #expect(signed.customerAbsentReason == "Kunde nicht anwesend")
    }
}

@MainActor
struct WorkReportPDFTests {
    let now = date("2026-12-15T09:00:00Z")

    private func content(customer: Bool) -> WorkReportContent {
        let facts = BillingFacts(
            workStartedAt: date("2026-12-15T07:00:00Z"), workEndedAt: date("2026-12-15T07:45:00Z"),
            outcome: .success, distanceKm: 12, customItems: [])
        let period = PricePeriod(
            validFrom: "2026-01-01", flatRateCents: 18500, includedMinutes: 30, includedKilometers: 20,
            noSuccessCents: 7500, extraQuarterHourCents: 3450, perKilometerCents: 280, surchargePercent: 70,
            nightStart: "18:00", nightEnd: "07:00")
        return WorkReportContent(
            legalEntity: Visit.LegalEntity(
                name: "Beispiel Kanalservice e.U.",
                address: Visit.Address(street: "Testgasse 1", postalCode: "2485", city: "Testdorf", country: "AT"),
                phone: "+436641234567", email: "office@example.test"),
            jobNumber: "A-2026-0042",
            propertyName: "Probeweg 7, 2485 Testdorf",
            address: "Probeweg 7, 2485 Testdorf",
            unit: "Stiege 2, Top 5",
            problem: "Abfluss verstopft",
            report: ReportFacts(
                side: .inside, symptoms: "Wasser steht", causes: ["Fett"], causeNote: nil, methods: ["Spirale"],
                measures: "Leitung gespült", result: .resolved, resultNote: nil),
            facts: facts,
            calculation: PriceCalculator.calculate(period, facts, vatPercent: 20),
            vatPercent: 20,
            technician: Signer(name: "ANNA TECHNIKERIN", signedAt: now),
            technicianStrokes: [[.init(x: 0.1, y: 0.5), .init(x: 0.9, y: 0.4)]],
            customer: customer ? Signer(name: "MIA MIETERIN", signedAt: now) : nil,
            customerStrokes: customer ? [[.init(x: 0.2, y: 0.6), .init(x: 0.8, y: 0.3)]] : [],
            customerAbsentReason: customer ? nil : "Kunde nicht anwesend",
            createdAt: now)
    }

    @Test func showsReportTimesPricesAndSignatures() throws {
        let data = WorkReportPDF.render(content(customer: true))
        #expect(data.prefix(4) == Data("%PDF".utf8))
        let text = try #require(PDFDocument(data: data)?.string)
        for expected in [
            "Arbeitsbericht", "A-2026-0042", "Beispiel Kanalservice e.U.", "Stiege 2, Top 5", "Fett",
            "Leitung gespült", "Behoben", "08:00–08:45", "Summe brutto", "263,40 €", "MIA MIETERIN",
            "ANNA TECHNIKERIN", "15.12.2026, 10:00",
        ] {
            #expect(text.contains(expected), "\(expected) fehlt")
        }
    }

    @Test func showsTheTextPricesConfirmationsAndSignatures() throws {
        let period = PricePeriod(
            validFrom: "2026-01-01", flatRateCents: 18500, includedMinutes: 30, includedKilometers: 20,
            noSuccessCents: 7500, extraQuarterHourCents: 3450, perKilometerCents: 280, surchargePercent: 70,
            nightStart: "18:00", nightEnd: "07:00")
        let content = LegalTextContent(
            legalEntity: nil, jobNumber: "A-2026-0042", place: "Probeweg 7, 2485 Testdorf",
            text: LegalText(
                kind: .order, version: 3, title: "Auftrag mit Preisinfo", body: "Erster Absatz.\n\nZweiter Absatz.",
                confirmations: ["Sofortiger Beginn gewünscht."]),
            prices: VisitPrices(priceListName: "Website", period: period, discountPercent: nil, vatPercent: 20),
            technician: Signer(name: "ANNA TECHNIKERIN", signedAt: now), technicianStrokes: [],
            customer: Signer(name: "MIA MIETERIN", signedAt: now), customerStrokes: [],
            customerAbsentReason: nil, createdAt: now)
        let data = WorkReportPDF.render(content)
        let text = try #require(PDFDocument(data: data)?.string)
        for expected in [
            "Auftrag mit Preisinfo", "A-2026-0042", "Erster Absatz.", "Zweiter Absatz.", "Preise (Website)",
            "185,00 €", "zuzüglich 20 % Umsatzsteuer", "Sofortiger Beginn gewünscht.", "MIA MIETERIN",
            "Text in der Fassung 3.",
        ] {
            #expect(text.contains(expected), "\(expected) fehlt")
        }
    }

    @Test func namesTheReasonWithoutTheCustomer() throws {
        let data = WorkReportPDF.render(content(customer: false))
        let text = try #require(PDFDocument(data: data)?.string)
        #expect(text.contains("Kunde hat nicht unterschrieben"))
        #expect(text.contains("Kunde nicht anwesend"))
    }
}


/// Hält fest, was die App dem System zum Hochladen übergibt, und liefert Ergebnisse wie das System.
final class FakeTransfer: VideoTransferring, @unchecked Sendable {
    struct Start: Equatable {
        var id: UUID
        var file: URL
        var contentType: String
        var url: URL
        var overCellular: Bool
    }

    private let lock = NSLock()
    private var startedTransfers: [Start] = []
    private var pendingResults: [VideoTransferResult] = []
    private var runningTransfers: Set<UUID> = []

    var started: [Start] { lock.withLock { startedTransfers } }

    func setRunning(_ ids: Set<UUID>) {
        lock.withLock { runningTransfers = ids }
    }

    /// Das System meldet einen fertigen Upload.
    func finish(_ id: UUID, status: Int?) {
        lock.withLock { pendingResults.append(VideoTransferResult(id: id, status: status)) }
    }

    func start(id: UUID, file: URL, contentType: String, to url: URL, overCellular: Bool) {
        lock.withLock {
            startedTransfers.append(
                Start(id: id, file: file, contentType: contentType, url: url, overCellular: overCellular))
        }
    }

    func runningIDs() async -> Set<UUID> {
        currentlyRunning()
    }

    private func currentlyRunning() -> Set<UUID> {
        lock.withLock { runningTransfers }
    }

    func takeResults() -> [VideoTransferResult] {
        lock.withLock {
            let results = pendingResults
            pendingResults = []
            return results
        }
    }

    func cancelAll() {}
}

@MainActor
struct VideoTests {
    let server = FakeServer()
    let transfer = FakeTransfer()
    let directory: URL
    let store: FileVideoStore
    /// Dienstag, 15.12.2026, 10:00 in Wien.
    let now = date("2026-12-15T09:00:00Z")
    static let visitId = "00000000-0000-4000-8000-000000000001"
    static let ticket = String(repeating: "T", count: 43)
    /// Steht für ein MP4 der Kanalkamera; erfunden.
    let clip = Data("....ftypisom Kanal Testgasse".utf8)

    init() {
        directory = FileManager.default.temporaryDirectory.appending(path: "VideoTests-\(UUID().uuidString)")
        store = FileVideoStore(directory: directory.appending(path: "Videos"))
    }

    private var client: Client {
        Client(apiURL: Fixtures.address.apiURL, transport: server)
    }

    private func model(overCellular: Bool = false) -> VideosModel {
        VideosModel(store: store, transfer: transfer, now: { [now] in now }, overCellular: { overCellular })
    }

    /// Der Einsatz, wie ihn das CRM schickt, mit Zusätzen wie `invoicedAt` oder `videos`.
    private func loaded(_ extra: [String: Any] = [:], start: String = "2026-12-15T09:00:00.000Z") async throws
        -> Visit
    {
        let end = start.replacingOccurrences(of: "T09:00", with: "T10:30")
        let list = VisitFixtures.list([VisitFixtures.visit(id: Self.visitId, start: start, end: end, extra: extra)])
        server.on("GET", "/api/my-visits") { _ in (200, list) }
        let visits = VisitsModel(
            cache: FileVisitCache(url: directory.appending(path: "visits.json")),
            outbox: FileOutboxStore(url: directory.appending(path: "outbox.json")),
            now: { [now] in now })
        await visits.refresh(using: client)
        return try #require(visits.visit(withId: Self.visitId))
    }

    /// Eine Datei, wie sie aus der Fotomediathek kommt.
    private func picked(_ name: String = "clip.mp4") throws -> URL {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let file = directory.appending(path: "\(UUID().uuidString)-\(name)")
        try clip.write(to: file)
        return file
    }

    /// Antwort des CRM auf die Anmeldung: das Video.
    private static func asset(_ id: UUID, uploaded: Bool = false) -> String {
        let asset: [String: Any] = [
            "id": id.uuidString.lowercased(), "visitId": visitId, "kind": "video", "phase": "before",
            "sha256": String(repeating: "a", count: 64), "contentType": "video/mp4", "sizeBytes": 28,
            "capturedAt": "2026-12-15T09:00:00.000Z", "source": "sewer_camera",
            "capturedBy": ["id": "00000000-0000-4000-8000-0000000000c1", "displayName": "Anna Technikerin"],
            "device": "iPhone17,1 · iOS 26.2", "uploaded": uploaded,
        ]
        return String(decoding: try! JSONSerialization.data(withJSONObject: asset), as: UTF8.self)
    }

    private static let ticketReply =
        #"{"ticket":"\#(String(repeating: "T", count: 43))","purpose":"upload","expiresAt":"2026-12-22T09:00:00.000Z"}"#

    private func body(_ request: FakeServer.Request) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: Data(request.body.utf8))) as? [String: Any] ?? [:]
    }

    /// Übernimmt offline und richtet dann das CRM für dieses Video ein.
    private func takenOver(_ videos: VideosModel, visit: Visit) async throws -> LocalVideo {
        server.failAll(with: .notConnectedToInternet)
        let file = try picked()
        await videos.importVideo(
            from: file, phase: .before, for: visit, using: client, apiURL: Fixtures.address.apiURL)
        let video = try #require(videos.videos.first)
        server.recover()
        let registered = Self.asset(video.id)
        let ticket = Self.ticketReply
        server.on("POST", "/api/visits/\(Self.visitId)/media") { _ in (201, registered) }
        server.on("POST", "/api/media/\(video.id.uuidString.lowercased())/tickets") { _ in (201, ticket) }
        return video
    }

    @Test func takesOverAVideoWithChecksumAndUploadsItInTheBackground() async throws {
        let visit = try await loaded()
        let videos = model()
        let video = try await takenOver(videos, visit: visit)
        #expect(video.state == .waiting)
        #expect(video.sha256 == LocalPhoto.checksum(of: clip))
        #expect(video.sizeBytes == clip.count)
        #expect(video.contentType == "video/mp4")
        #expect(video.capturedAt == now)
        let copy = store.file(id: video.id, fileExtension: "mp4")
        #expect(FileManager.default.fileExists(atPath: copy.path))

        await videos.send(using: client, apiURL: Fixtures.address.apiURL)

        let register = body(try #require(server.requests("POST", "/api/visits/\(Self.visitId)/media").first))
        #expect(register["kind"] as? String == "video")
        #expect(register["source"] as? String == "sewer_camera")
        #expect(register["contentType"] as? String == "video/mp4")
        #expect(register["phase"] as? String == "before")
        #expect(register["sha256"] as? String == LocalPhoto.checksum(of: clip))
        let ticketPath = "/api/media/\(video.id.uuidString.lowercased())/tickets"
        #expect(body(try #require(server.requests("POST", ticketPath).first))["purpose"] as? String == "upload")
        #expect(
            transfer.started == [
                FakeTransfer.Start(
                    id: video.id, file: copy, contentType: "video/mp4",
                    url: VideosModel.uploadURL(Fixtures.address.apiURL, ticket: Self.ticket), overCellular: false)
            ])
        #expect(transfer.started.first?.url.path.hasSuffix("/api/media-tickets/\(Self.ticket)/content") == true)
        let registered = try #require(videos.videos.first)
        #expect(registered.state == .registered)
        #expect(videos.statusText(registered) == "Wird im WLAN hochgeladen …")

        // Läuft der Upload noch, startet die App ihn nicht noch einmal.
        transfer.setRunning([video.id])
        await videos.send(using: client, apiURL: Fixtures.address.apiURL)
        #expect(transfer.started.count == 1)

        transfer.setRunning([])
        transfer.finish(video.id, status: 200)
        videos.applyResults()
        let done = try #require(videos.videos.first)
        #expect(done.state == .uploaded)
        #expect(videos.statusText(done) == "Im CRM, Prüfsumme geprüft")
        #expect(!FileManager.default.fileExists(atPath: copy.path))
        #expect(videos.pendingCount == 0)
    }

    @Test func getsANewTicketAndGivesUpAfterThreeWrongChecksums() async throws {
        let visit = try await loaded()
        let videos = model(overCellular: true)
        let video = try await takenOver(videos, visit: visit)
        await videos.send(using: client, apiURL: Fixtures.address.apiURL)
        #expect(transfer.started.last?.overCellular == true)
        #expect(videos.statusText(try #require(videos.videos.first)) == "Wird hochgeladen …")

        // Abgelaufenes Ticket: ein neues, dann noch einmal.
        transfer.finish(video.id, status: 404)
        await videos.send(using: client, apiURL: Fixtures.address.apiURL)
        #expect(server.requests("POST", "/api/media/\(video.id.uuidString.lowercased())/tickets").count == 2)
        #expect(transfer.started.count == 2)

        // Netz weg: einfach noch einmal.
        transfer.finish(video.id, status: nil)
        await videos.send(using: client, apiURL: Fixtures.address.apiURL)
        #expect(transfer.started.count == 3)

        for _ in 0..<3 {
            transfer.finish(video.id, status: 422)
            await videos.send(using: client, apiURL: Fixtures.address.apiURL)
        }
        let rejected = try #require(videos.videos.first)
        #expect(rejected.state == .rejected)
        #expect(videos.statusText(rejected).contains("Prüfsumme"))
        #expect(transfer.started.count == 5)

        videos.dismiss(rejected)
        #expect(videos.videos.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: store.file(id: video.id, fileExtension: "mp4").path))
    }

    @Test func takesOverOnlyUntilTheInvoiceAndOnlyAsMP4OrMOV() async throws {
        let invoiced = try await loaded(["invoicedAt": "2026-12-15T12:00:00.000Z"])
        #expect(!VideosModel.canAdd(to: invoiced))
        let videos = model()
        let file = try picked()
        await videos.importVideo(
            from: file, phase: .after, for: invoiced, using: client, apiURL: Fixtures.address.apiURL)
        #expect(videos.videos.isEmpty)
        #expect(videos.problem?.contains("verrechnet") == true)
        #expect(!FileManager.default.fileExists(atPath: file.path))

        let open = try await loaded()
        #expect(VideosModel.canAdd(to: open))
        let avi = try picked("clip.avi")
        await videos.importVideo(
            from: avi, phase: .after, for: open, using: client, apiURL: Fixtures.address.apiURL)
        #expect(videos.videos.isEmpty)
        #expect(videos.problem == "Das CRM nimmt Videos nur als MP4 oder MOV.")
        #expect(VideoFormat.contentType(forExtension: "MOV") == "video/quicktime")
        #expect(VideoFormat.contentType(forExtension: "m4v") == "video/mp4")
    }

    @Test func showsTheVideosOfColleaguesAndKnowsWhatTheCRMAlreadyHas() async throws {
        let visits = model()
        let opened = try await loaded()
        let first = try await takenOver(visits, visit: opened)
        await visits.send(using: client, apiURL: Fixtures.address.apiURL)
        let colleague: [String: Any] = [
            "id": "00000000-0000-4000-8000-0000000000f9", "visitId": Self.visitId, "kind": "video",
            "phase": "after", "sha256": String(repeating: "b", count: 64), "contentType": "video/quicktime",
            "sizeBytes": 412_345_678, "capturedAt": "2026-12-15T09:30:00.000Z", "durationSeconds": 754,
            "capturedBy": ["id": "00000000-0000-4000-8000-0000000000c2", "displayName": "Erika Muster"],
            "device": "iPhone16,2 · iOS 26.1", "uploaded": true,
        ]
        let decoded = try JSONSerialization.jsonObject(with: Data(Self.asset(first.id, uploaded: true).utf8))
        let mine = try #require(decoded as? [String: Any])
        let visit = try await loaded(["videos": [mine, colleague]])
        #expect(visits.otherVideos(for: visit).map(\.capturedBy) == ["Erika Muster"])
        #expect(visits.otherVideos(for: visit).first?.durationSeconds == 754)

        // Das CRM hat das Original schon, etwa nach einem Upload, dessen Antwort verloren ging.
        visits.reconcile(with: [visit])
        #expect(visits.videos.first?.state == .uploaded)
        // Erledigte Videos von Einsätzen, die die App nicht mehr zeigt, verschwinden.
        visits.reconcile(with: [])
        #expect(visits.videos.isEmpty)
    }

    @Test func looksBackTwoWeeksForVideosAfterTheVisit() async throws {
        let range = VisitsModel.range(around: now)
        #expect(range.from == date("2026-11-30T23:00:00Z"))
        let yesterday = VisitFixtures.visit(
            id: "00000000-0000-4000-8000-000000000002", start: "2026-12-14T09:00:00.000Z",
            end: "2026-12-14T10:30:00.000Z")
        let billed = VisitFixtures.visit(
            id: "00000000-0000-4000-8000-000000000003", start: "2026-12-11T09:00:00.000Z",
            end: "2026-12-11T10:30:00.000Z", extra: ["invoicedAt": "2026-12-11T15:00:00.000Z"])
        let today = VisitFixtures.visit(
            id: Self.visitId, start: "2026-12-15T09:00:00.000Z", end: "2026-12-15T10:30:00.000Z")
        let list = VisitFixtures.list([billed, yesterday, today])
        server.on("GET", "/api/my-visits") { _ in (200, list) }
        let visits = VisitsModel(
            cache: FileVisitCache(url: directory.appending(path: "visits.json")),
            outbox: FileOutboxStore(url: directory.appending(path: "outbox.json")),
            now: { [now] in now })
        await visits.refresh(using: client)
        #expect(visits.recentVisits.map(\.id) == ["00000000-0000-4000-8000-000000000002"])
        #expect(visits.days.flatMap(\.visits).map(\.id) == [Self.visitId])
    }

    /// Antwort des CRM: ein Freigabelink; Adressen schickt es der App nicht.
    private static func share(_ status: String, mailed: Bool = true) -> String {
        let share: [String: Any] = [
            "id": "00000000-0000-4000-8000-0000000008a1", "visitId": visitId,
            "url": "https://sos.example.test/kanalmax-freigaben/s/\(String(repeating: "A", count: 43))",
            "mediaIds": ["00000000-0000-4000-8000-0000000000f9"], "validity": "P6M",
            "expiresAt": "2027-06-14T22:00:00.000Z", "status": status,
            "createdAt": "2026-12-15T09:00:00.000Z",
            "createdBy": ["id": "00000000-0000-4000-8000-0000000000c1", "displayName": "Anna Technikerin"],
            "mails": mailed ? [["status": "queued", "createdAt": "2026-12-15T09:00:00.000Z"]] : [],
        ]
        return String(decoding: try! JSONSerialization.data(withJSONObject: share), as: UTF8.self)
    }

    @Test func sendsALinkToTheCustomerWithoutSeeingTheAddressAndRevokesIt() async throws {
        let colleague: [String: Any] = [
            "id": "00000000-0000-4000-8000-0000000000f9", "visitId": Self.visitId, "kind": "video",
            "phase": "before", "sha256": String(repeating: "b", count: 64), "contentType": "video/mp4",
            "sizeBytes": 412_345_678, "capturedAt": "2026-12-15T09:30:00.000Z", "durationSeconds": 754,
            "capturedBy": ["id": "00000000-0000-4000-8000-0000000000c2", "displayName": "Erika Muster"],
            "device": "iPhone16,2 · iOS 26.1", "uploaded": true,
        ]
        let visit = try await loaded(["videos": [colleague]])
        let videos = model()
        let shareable = videos.shareableVideos(for: visit)
        #expect(shareable.map(\.id) == ["00000000-0000-4000-8000-0000000000f9"])
        #expect(shareable.first?.title == "Vorher · 12:34 · 412,3 MB")

        let created = Self.share("preparing")
        let path = "/api/visits/\(Self.visitId)/video-shares"
        server.on("POST", path) { _ in (201, created) }
        let done = await videos.shareWithCustomer(
            ["00000000-0000-4000-8000-0000000000f9"], validity: "P6M", for: visit, using: client)
        #expect(done)
        let sent = body(try #require(server.requests("POST", path).first))
        #expect(sent["mediaIds"] as? [String] == ["00000000-0000-4000-8000-0000000000f9"])
        #expect(sent["validity"] as? String == "P6M")
        let recipient = try #require(sent["recipient"] as? [String: Any])
        #expect(recipient["kind"] as? String == "customer")
        #expect(recipient["email"] == nil)
        let summary = try #require(videos.shares[Self.visitId]?.first)
        #expect(summary.text == "Wird vorbereitet, dann an den Kunden geschickt · 1 Video · gültig bis 14.06.2027")

        let revoked = Self.share("revoked")
        server.on("POST", "/api/video-shares/00000000-0000-4000-8000-0000000008a1/revoke") { _ in (200, revoked) }
        await videos.revoke(summary, for: visit, using: client)
        #expect(videos.shares[Self.visitId]?.first?.text.hasPrefix("Widerrufen · 1 Video · war gültig bis") == true)

        let listed = #"{"items":[\#(Self.share("ready", mailed: false))]}"#
        server.on("GET", path) { _ in (200, listed) }
        await videos.loadShares(for: visit, using: client)
        #expect(videos.shares[Self.visitId]?.map(\.text) == ["Link bereit · 1 Video · gültig bis 14.06.2027"])

        server.on("POST", path) { _ in
            (409, #"{"type":"about:blank","title":"Keine E-Mail-Adresse","status":409}"#)
        }
        let refused = await videos.shareWithCustomer(
            ["00000000-0000-4000-8000-0000000000f9"], validity: "P30D", for: visit, using: client)
        #expect(!refused)
        #expect(videos.shareProblem?.contains("keine E-Mail-Adresse") == true)
    }

    @Test func formatsLengthAndSizeAndHashesLargeFilesInPieces() throws {
        #expect(VideoFormat.duration(754) == "12:34")
        #expect(VideoFormat.duration(3725) == "1:02:05")
        #expect(VideoFormat.size(412_345_678) == "412,3 MB")
        let large = Data(repeating: 7, count: 9 * 1024 * 1024 + 5)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let file = directory.appending(path: "large.mp4")
        try large.write(to: file)
        let (sha256, size) = try VideoFacts.checksum(of: file)
        #expect(sha256 == LocalPhoto.checksum(of: large))
        #expect(size == large.count)
    }
}
