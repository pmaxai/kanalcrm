import Foundation
import KanalAPI
import Security
import Testing

@testable import KanalCRM

/// Push-to-Talk zum Mitschreiben: Was die App beim System anfragt.
final class FakePushToTalk: PushToTalkControlling, @unchecked Sendable {
    enum Call: Equatable {
        case start
        case join(UUID)
        case leave(UUID)
        case begin(UUID)
        case stop(UUID)
        case speaker(String?, UUID)
        case name(String, UUID)
    }

    private let lock = NSLock()
    private var recorded: [Call] = []

    var calls: [Call] {
        lock.withLock { recorded }
    }

    private func record(_ call: Call) {
        lock.withLock { recorded.append(call) }
    }

    func start() { record(.start) }
    func join(channel: UUID) { record(.join(channel)) }
    func leave(channel: UUID) { record(.leave(channel)) }
    func beginTransmitting(channel: UUID) { record(.begin(channel)) }
    func stopTransmitting(channel: UUID) { record(.stop(channel)) }
    func setSpeaker(_ name: String?, channel: UUID) { record(.speaker(name, channel)) }
    func setChannelName(_ name: String, channel: UUID) { record(.name(name, channel)) }
}

/// Medienserver zum Mitschreiben.
final class FakeMedia: RadioMedia, @unchecked Sendable {
    private let lock = NSLock()
    private var connected = false
    private var recorded: [String] = []
    private var failing = false

    var steps: [String] {
        lock.withLock { recorded }
    }

    func failConnecting() {
        lock.withLock { failing = true }
    }

    var isConnected: Bool {
        lock.withLock { connected }
    }

    func connect(url: String, token: String) async throws {
        try lock.withLock {
            recorded.append("connect \(url) \(token)")
            if failing { throw URLError(.cannotConnectToHost) }
            connected = true
        }
    }

    func disconnect() async {
        lock.withLock {
            recorded.append("disconnect")
            connected = false
        }
    }

    func setMicrophone(_ enabled: Bool) async {
        lock.withLock { recorded.append("mic \(enabled)") }
    }

    func setAudioAvailable(_ available: Bool) async {
        lock.withLock { recorded.append("audio \(available)") }
    }
}

/// Ablage des Funks im Arbeitsspeicher.
final class MemoryRadioStore: RadioStore, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: StoredRadio?
    private var locked = false

    /// Wie der Schlüsselbund vor dem ersten Entsperren nach einem Neustart.
    func setDeviceLocked(_ value: Bool) {
        lock.withLock { locked = value }
    }

    func load() throws -> StoredRadio? {
        try lock.withLock {
            if locked { throw KeychainError(status: errSecInteractionNotAllowed) }
            return stored
        }
    }

    func save(_ radio: StoredRadio) throws {
        lock.withLock { stored = radio }
    }

    func delete() throws {
        lock.withLock { stored = nil }
    }
}

/// Erfundene Werte für den Funk.
private enum RadioFixtures {
    static let channel = UUID(uuidString: "6F1D2C3B-0000-4000-8000-0000000000F1")!
    static let pushToken = String(repeating: "ab", count: 32)
    static let newPushToken = String(repeating: "cd", count: 32)
    static let deviceKey = String(repeating: "K", count: 43)
    static let newDeviceKey = String(repeating: "N", count: 43)
    /// Zugang je Kanal: Der Token nennt den Kanal, damit die Tests sehen, wohin verbunden wurde.
    static func access(_ request: FakeServer.Request) -> FakeServer.Reply {
        let object = try? JSONSerialization.jsonObject(with: Data(request.body.utf8)) as? [String: String]
        let channel = object?["channel"] ?? "central"
        return (
            201,
            #"{"token":"token-\#(channel)","url":"wss://crm.firma.example/funk","expiresAt":"2026-12-18T10:10:00.000Z"}"#
        )
    }

    static let team = "team-00000000-0000-4000-8000-0000000000e1"
    static let karl = "00000000-0000-4000-8000-0000000000c2"
    static let dora = "00000000-0000-4000-8000-0000000000d1"
    static let status = """
        {"enabled":true,"pushEnabled":true,"channels":[{"id":"central","name":"Zentrale","listeners":[]}],\
        "teams":[{"id":"\(team)","name":"Team Nord","listeners":[]}],\
        "people":[{"channelId":"direct-\(dora)","user":{"id":"\(dora)","displayName":"Dora Disponentin"},\
        "dispatcher":true,"devices":0},{"channelId":"direct-\(karl)","user":{"id":"\(karl)",\
        "displayName":"Karl Kollege"},"dispatcher":false,"devices":1}]}
        """

    static var radioOn: StoredRadio {
        StoredRadio(host: Fixtures.host, channel: channel, pushToken: pushToken, deviceKey: deviceKey)
    }
}

@MainActor
struct RadioTests {
    let server = FakeServer()
    let channel = FakePushToTalk()
    let media = FakeMedia()
    let store = MemoryRadioStore()

    init() {
        server.on("POST", "/api/radio/device/wake") { _ in (200, #"{"woken":1}"#) }
        server.on("POST", "/api/radio/device/token") { RadioFixtures.access($0) }
        server.on("POST", "/api/radio/device/leave") { _ in (204, "") }
        server.on("POST", "/api/radio/channels/central/listeners") { _ in
            (201, #"{"deviceKey":"\#(RadioFixtures.deviceKey)"}"#)
        }
    }

    private func makeRadio(
        microphone: Bool = true, signedIn: Bool = true, replyWindow: Duration = .seconds(120)
    ) -> RadioModel {
        let server = server
        return RadioModel(
            channel: channel,
            media: media,
            store: store,
            transport: server,
            events: nil,
            microphoneAllowed: { microphone },
            signedIn: {
                guard signedIn else { return nil }
                return RadioModel.SignedIn(
                    client: Client(apiURL: Fixtures.address.apiURL, transport: server), host: Fixtures.host)
            },
            quietDelay: .milliseconds(50),
            replyWindow: replyWindow
        )
    }

    /// Ein Funk, der schon an ist, wie nach einem Neustart der App.
    private func radioThatIsOn(signedIn: Bool = true, replyWindow: Duration = .seconds(120)) throws -> RadioModel {
        try store.save(RadioFixtures.radioOn)
        let radio = makeRadio(signedIn: signedIn, replyWindow: replyWindow)
        radio.start()
        return radio
    }

    private func body(_ method: String, _ path: String) throws -> [String: String] {
        let request = try #require(server.requests(method, path).last)
        let object = try JSONSerialization.jsonObject(with: Data(request.body.utf8))
        return try #require(object as? [String: String])
    }

    private func eventually(_ condition: () -> Bool) async throws {
        for _ in 0..<100 where !condition() {
            try await Task.sleep(for: .milliseconds(20))
        }
        #expect(condition())
    }

    @Test func switchingOnJoinsTheChannelAndRegistersThePushToken() async throws {
        let radio = makeRadio()
        await radio.switchOn()
        #expect(radio.state == .switchingOn)
        let saved = try #require(try store.load())
        #expect(saved.host == Fixtures.host)
        #expect(saved.deviceKey == nil)
        #expect(channel.calls == [.join(saved.channel)])

        await radio.handle(.joined(saved.channel))
        #expect(server.requests("POST", "/api/radio/channels/central/listeners").isEmpty)
        await radio.handle(.pushToken(RadioFixtures.pushToken))

        #expect(try body("POST", "/api/radio/channels/central/listeners") == ["pushToken": RadioFixtures.pushToken])
        #expect(radio.state == .on)
        #expect(radio.message == nil)
        let registered = try #require(try store.load())
        #expect(registered.deviceKey == RadioFixtures.deviceKey)
        #expect(registered.pushToken == RadioFixtures.pushToken)
    }

    @Test func aTokenBeforeJoiningIsRegisteredOnceJoined() async throws {
        let radio = makeRadio()
        await radio.switchOn()
        let saved = try #require(try store.load())
        await radio.handle(.pushToken(RadioFixtures.pushToken))
        #expect(server.requests("POST", "/api/radio/channels/central/listeners").isEmpty)

        await radio.handle(.joined(saved.channel))
        #expect(server.requests("POST", "/api/radio/channels/central/listeners").count == 1)
        #expect(radio.state == .on)
    }

    @Test func withoutMicrophoneTheRadioStaysOff() async throws {
        let radio = makeRadio(microphone: false)
        await radio.switchOn()
        #expect(radio.state == .off)
        #expect(radio.message?.contains("Mikrofon") == true)
        #expect(channel.calls.isEmpty)
        #expect(try store.load() == nil)
    }

    @Test func aRefusedRegistrationLeavesTheChannelAgain() async throws {
        server.on("POST", "/api/radio/channels/central/listeners") { _ in
            (403, #"{"type":"about:blank","title":"Keine Berechtigung","status":403}"#)
        }
        let radio = makeRadio()
        await radio.switchOn()
        let saved = try #require(try store.load())
        await radio.handle(.joined(saved.channel))
        await radio.handle(.pushToken(RadioFixtures.pushToken))

        #expect(radio.state == .off)
        #expect(radio.message == "Nur Techniker können den Funk am iPhone einschalten.")
        #expect(channel.calls.last == .leave(saved.channel))
        #expect(try store.load() == nil)
    }

    @Test func aFailedJoinSwitchesOffWithTheReason() async throws {
        let radio = makeRadio()
        await radio.switchOn()
        await radio.handle(.joinFailed("Ist ein anderer Funk aktiv?"))
        #expect(radio.state == .off)
        #expect(radio.message == "Ist ein anderer Funk aktiv?")
        #expect(try store.load() == nil)
    }

    @Test func talkingWakesTheOthersAndConnectsWithTheDeviceKey() async throws {
        let radio = try radioThatIsOn(signedIn: false)
        #expect(radio.state == .on)
        #expect(channel.calls == [.start, .name("Zentrale", RadioFixtures.channel)])

        radio.beginTalking()
        #expect(channel.calls.last == .begin(RadioFixtures.channel))

        // Das System meldet den Beginn, auch bei gesperrtem iPhone und ohne Anmeldung.
        await radio.handle(.transmitBegan)
        #expect(radio.isTalking)
        let paths = server.requests.map(\.path)
        #expect(paths == ["/api/radio/device/wake", "/api/radio/device/token"])
        #expect(
            try body("POST", "/api/radio/device/wake") == ["deviceKey": RadioFixtures.deviceKey, "channel": "central"])
        #expect(
            try body("POST", "/api/radio/device/token") == ["deviceKey": RadioFixtures.deviceKey, "channel": "central"])
        #expect(media.steps == ["connect wss://crm.firma.example/funk token-central", "mic true"])

        await radio.handle(.audioActivated)
        radio.endTalking()
        #expect(channel.calls.last == .stop(RadioFixtures.channel))
        await radio.handle(.transmitEnded)
        await radio.handle(.audioDeactivated)
        #expect(!radio.isTalking)
        #expect(
            media.steps == [
                "connect wss://crm.firma.example/funk token-central", "mic true", "audio true", "mic false", "audio false",
                "disconnect",
            ])
    }

    @Test func withoutMediaServerTheTransmissionStops() async throws {
        media.failConnecting()
        let radio = try radioThatIsOn()
        await radio.handle(.transmitBegan)
        #expect(channel.calls.last == .stop(RadioFixtures.channel))
        #expect(radio.message == "Keine Verbindung zum Funk. Ist das VPN an?")
        #expect(radio.state == .on)
    }

    @Test func listeningEndsWhenItIsQuiet() async throws {
        let radio = try radioThatIsOn(signedIn: false)
        await radio.handle(.incoming(speaker: "Dora Disponentin", channel: "central", channelName: "Zentrale"))
        #expect(radio.speaker == "Dora Disponentin")
        #expect(media.steps == ["connect wss://crm.firma.example/funk token-central"])
        #expect(server.requests("POST", "/api/radio/device/wake").isEmpty)

        // Solange jemand spricht, bleibt das iPhone dabei.
        await radio.handle(.remoteTalking(true))
        try await Task.sleep(for: .milliseconds(200))
        #expect(radio.speaker == "Dora Disponentin")
        #expect(!channel.calls.contains(.speaker(nil, RadioFixtures.channel)))

        await radio.handle(.remoteTalking(false))
        try await eventually { radio.speaker == nil }
        #expect(channel.calls.last == .speaker(nil, RadioFixtures.channel))

        await radio.handle(.audioDeactivated)
        #expect(media.steps.last == "disconnect")
    }

    @Test func anUnknownDeviceKeySwitchesTheRadioOff() async throws {
        server.on("POST", "/api/radio/device/token") { _ in (404, #"{"type":"about:blank","title":"Gerät unbekannt","status":404}"#) }
        let radio = try radioThatIsOn()
        await radio.handle(.incoming(speaker: "Dora Disponentin", channel: "central", channelName: "Zentrale"))
        #expect(radio.state == .off)
        #expect(radio.speaker == nil)
        #expect(radio.message?.contains("kennt den Funk") == true)
        #expect(channel.calls.contains(.leave(RadioFixtures.channel)))
        #expect(try store.load() == nil)
        #expect(server.requests("POST", "/api/radio/device/leave").isEmpty)
    }

    @Test func leavingInTheSystemTellsTheCRM() async throws {
        let radio = try radioThatIsOn(signedIn: false)
        await radio.handle(.left(RadioFixtures.channel))
        #expect(radio.state == .off)
        #expect(try store.load() == nil)
        #expect(try body("POST", "/api/radio/device/leave") == ["deviceKey": RadioFixtures.deviceKey])
    }

    @Test func switchingOffWorksWithoutSignIn() async throws {
        let radio = try radioThatIsOn(signedIn: false)
        await radio.switchOff()
        #expect(radio.state == .off)
        #expect(channel.calls.last == .leave(RadioFixtures.channel))
        #expect(try store.load() == nil)
        #expect(try body("POST", "/api/radio/device/leave") == ["deviceKey": RadioFixtures.deviceKey])

        // Meldet das System danach das Verlassen, passiert nichts mehr.
        await radio.handle(.left(RadioFixtures.channel))
        #expect(server.requests("POST", "/api/radio/device/leave").count == 1)
    }

    @Test func aChannelWithoutRadioIsLeft() async throws {
        let radio = makeRadio()
        radio.start()
        await radio.handle(.joined(RadioFixtures.channel))
        #expect(channel.calls.last == .leave(RadioFixtures.channel))
    }

    @Test func aLockedKeychainKeepsTheChannel() async throws {
        try store.save(RadioFixtures.radioOn)
        store.setDeviceLocked(true)
        let radio = makeRadio()
        radio.start()
        await radio.handle(.joined(RadioFixtures.channel))
        #expect(!channel.calls.contains(.leave(RadioFixtures.channel)))

        store.setDeviceLocked(false)
        await radio.handle(.incoming(speaker: "Dora Disponentin", channel: "central", channelName: "Zentrale"))
        #expect(media.steps == ["connect wss://crm.firma.example/funk token-central"])
    }

    @Test func aNewPushTokenGetsANewKeyAndDropsTheOldOne() async throws {
        server.on("POST", "/api/radio/channels/central/listeners") { _ in
            (201, #"{"deviceKey":"\#(RadioFixtures.newDeviceKey)"}"#)
        }
        let radio = try radioThatIsOn()
        await radio.handle(.joined(RadioFixtures.channel))
        await radio.handle(.pushToken(RadioFixtures.pushToken))
        #expect(server.requests("POST", "/api/radio/channels/central/listeners").isEmpty)

        await radio.handle(.pushToken(RadioFixtures.newPushToken))
        #expect(try body("POST", "/api/radio/channels/central/listeners") == ["pushToken": RadioFixtures.newPushToken])
        #expect(try body("POST", "/api/radio/device/leave") == ["deviceKey": RadioFixtures.deviceKey])
        #expect(try store.load()?.deviceKey == RadioFixtures.newDeviceKey)
        #expect(radio.state == .on)
    }

    @Test func aChosenTeamGetsTheTalkAndSurvivesARestart() async throws {
        server.on("GET", "/api/radio") { _ in (200, RadioFixtures.status) }
        let radio = try radioThatIsOn()
        await radio.refresh()
        #expect(radio.options.map(\.name) == ["Zentrale", "Team Nord", "Dora Disponentin", "Karl Kollege"])
        let team = RadioTarget(id: RadioFixtures.team, name: "Team Nord")
        radio.select(team)
        #expect(radio.target == team)
        #expect(channel.calls.last == .name("Team Nord", RadioFixtures.channel))
        #expect(try store.load()?.selected == team)

        await radio.handle(.transmitBegan)
        #expect(try body("POST", "/api/radio/device/wake")["channel"] == RadioFixtures.team)
        #expect(media.steps == ["connect wss://crm.firma.example/funk token-\(RadioFixtures.team)", "mic true"])

        // Nach einem Neustart gilt die Wahl weiter, auch in der Anzeige des Systems.
        let restarted = makeRadio(signedIn: false)
        restarted.start()
        #expect(restarted.target == team)
        #expect(channel.calls.last == .name("Team Nord", RadioFixtures.channel))
    }

    @Test func anAnswerGoesToTheLastSpeakersChannelForAWhile() async throws {
        let radio = try radioThatIsOn(replyWindow: .milliseconds(500))
        let team = RadioTarget(id: RadioFixtures.team, name: "Team Nord")
        await radio.handle(.incoming(speaker: "Karl Kollege", channel: team.id, channelName: team.name))
        #expect(radio.target == team)
        #expect(radio.selected == .central)
        #expect(media.steps == ["connect wss://crm.firma.example/funk token-\(team.id)"])

        // Gleich danach antworten: in den Teamkanal, nicht in die Zentrale.
        await radio.handle(.transmitBegan)
        #expect(try body("POST", "/api/radio/device/wake")["channel"] == team.id)
        await radio.handle(.transmitEnded)

        // Danach zeigt die Sprechtaste wieder auf den gewählten Kanal.
        try await eventually { radio.target == .central }
        #expect(channel.calls.last == .name("Zentrale", RadioFixtures.channel))
    }

    @Test func aDirectCallIsHeardInTheInboxAndAnsweredToThePerson() async throws {
        let radio = try radioThatIsOn()
        let karl = "direct-\(RadioFixtures.karl)"
        await radio.handle(.incoming(speaker: "Karl Kollege", channel: karl, channelName: "Karl Kollege"))
        #expect(media.steps == ["connect wss://crm.firma.example/funk token-inbox"])

        await radio.handle(.transmitBegan)
        #expect(try body("POST", "/api/radio/device/wake") == ["deviceKey": RadioFixtures.deviceKey, "channel": karl])
        #expect(
            media.steps == [
                "connect wss://crm.firma.example/funk token-inbox", "disconnect",
                "connect wss://crm.firma.example/funk token-\(karl)", "mic true",
            ])
    }

    @Test func aChannelWithoutAccessFallsBackToTheCentral() async throws {
        server.on("POST", "/api/radio/device/wake") { _ in
            (403, #"{"type":"about:blank","title":"Keine Berechtigung","status":403}"#)
        }
        let radio = try radioThatIsOn()
        let team = RadioTarget(id: RadioFixtures.team, name: "Team Nord")
        radio.select(team)
        await radio.handle(.transmitBegan)
        #expect(radio.target == .central)
        #expect(radio.selected == .central)
        #expect(try store.load()?.selected == nil)
        #expect(channel.calls.last == .stop(RadioFixtures.channel))
        #expect(radio.message?.contains("Team Nord") == true)
        #expect(media.steps.isEmpty)
    }

    @Test func refreshShowsWhoIsReachable() async throws {
        server.on("GET", "/api/radio") { _ in
            (
                200,
                #"{"enabled":true,"pushEnabled":true,"url":"wss://crm.firma.example/funk","channels":[{"id":"central","name":"Zentrale","listeners":[{"user":{"id":"00000000-0000-4000-8000-0000000000c1","displayName":"Anna Technikerin"},"devices":1}]}]}"#
            )
        }
        let radio = makeRadio()
        await radio.refresh()
        #expect(radio.status == RadioModel.Status(enabled: true, pushEnabled: true, listeners: ["Anna Technikerin"]))
    }
}
