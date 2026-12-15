import Foundation
import KanalAPI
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

    static func list(_ visits: [[String: Any]]) -> String {
        let data = try! JSONSerialization.data(withJSONObject: ["items": visits])
        return String(decoding: data, as: UTF8.self)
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

    @Test func asksForTodayAndTheNextSevenDaysInVienna() async throws {
        server.on("GET", "/api/my-visits") { _ in (200, VisitFixtures.list([])) }
        await model().refresh(using: client)

        let query = try #require(server.requests("GET", "/api/my-visits").first).query
        #expect(date(query["from"] ?? "") == date("2026-12-14T23:00:00Z"))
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
