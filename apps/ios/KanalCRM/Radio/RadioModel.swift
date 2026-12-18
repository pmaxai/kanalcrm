import Foundation
import KanalAPI
import Observation

/// Der Funk in der App (ADR 0027, 0028, 0029): einschalten, Kanal wählen, sprechen, hören,
/// ausschalten.
///
/// Push-to-Talk weckt die App auch bei gesperrtem iPhone und ohne Anmeldung. Dann holt sie den
/// Zugang zum Medienserver mit dem Schlüssel, der nur für den Funk auf diesem Gerät gilt.
///
/// Das iPhone hat nur einen Kanal bei Push-to-Talk. Die Sprechtaste spricht dorthin, wo die Anzeige
/// des Systems gerade hinzeigt: nach einem Funkspruch eine Weile in dessen Kanal, sonst in den
/// gewählten.
@MainActor
@Observable
final class RadioModel {
    enum State: Equatable, Sendable {
        case off
        case switchingOn
        case on
        case switchingOff
    }

    /// Was das CRM über den Funk sagt.
    struct Status: Equatable, Sendable {
        /// Ob der Medienserver eingerichtet ist.
        var enabled: Bool
        /// Ob das CRM iPhones wecken kann.
        var pushEnabled: Bool
        /// Wer im Kanal Zentrale erreichbar ist.
        var listeners: [String]
        /// Die eigenen Teams.
        var teams: [RadioTarget] = []
        /// Wen man direkt anfunken kann.
        var people: [Person] = []
    }

    /// Jemand für ein Einzelgespräch.
    struct Person: Equatable, Sendable {
        var target: RadioTarget
        /// Aus der Disposition; hört im Browser.
        var dispatcher: Bool
        /// Hat ein iPhone mit eingeschaltetem Funk.
        var reachable: Bool
    }

    /// Die Anmeldung, solange jemand angemeldet ist; zum Einschalten und Melden eines neuen Tokens.
    struct SignedIn: Sendable {
        let client: Client
        let host: String
    }

    private(set) var state: State = .off
    /// Der Techniker spricht gerade.
    private(set) var isTalking = false
    /// Wer gerade im Kanal spricht.
    private(set) var speaker: String?
    private(set) var message: String?
    private(set) var status: Status?
    /// In der App gewählter Kanal.
    private(set) var selected = RadioTarget.central
    /// Wohin die Sprechtaste gerade spricht; so steht es auch in der Anzeige des Systems.
    private(set) var target = RadioTarget.central

    private let channel: any PushToTalkControlling
    private let media: any RadioMedia
    private let store: any RadioStore
    private let transport: any ClientTransport
    private let microphoneAllowed: @Sendable () async -> Bool
    private let signedIn: @MainActor () -> SignedIn?
    /// So lange hört das iPhone nach dem letzten Wort noch zu.
    private let quietDelay: Duration
    /// So lange antwortet die Sprechtaste nach einem Funkspruch in dessen Kanal.
    private let replyWindow: Duration
    @ObservationIgnored private var events: AsyncStream<RadioEvent>?
    @ObservationIgnored private var stored: StoredRadio?
    /// Kanal, in dem Push-to-Talk das iPhone gerade führt.
    @ObservationIgnored private var joined: UUID?
    @ObservationIgnored private var pushToken: String?
    @ObservationIgnored private var listening = false
    @ObservationIgnored private var quiet: Task<Void, Never>?
    @ObservationIgnored private var reply: Task<Void, Never>?
    /// Kanal der offenen Verbindung zum Medienserver.
    @ObservationIgnored private var connectedChannel: String?

    init(
        channel: any PushToTalkControlling,
        media: any RadioMedia,
        store: any RadioStore,
        transport: any ClientTransport,
        events: AsyncStream<RadioEvent>?,
        microphoneAllowed: @escaping @Sendable () async -> Bool,
        signedIn: @escaping @MainActor () -> SignedIn?,
        quietDelay: Duration = .seconds(2),
        replyWindow: Duration = .seconds(120)
    ) {
        self.channel = channel
        self.media = media
        self.store = store
        self.transport = transport
        self.events = events
        self.microphoneAllowed = microphoneAllowed
        self.signedIn = signedIn
        self.quietDelay = quietDelay
        self.replyWindow = replyWindow
    }

    /// Beim Start der App, auch im Hintergrund: Push-to-Talk stellt den Kanal wieder her.
    func start() {
        stored = try? store.load()
        if stored?.deviceKey != nil {
            state = .on
        }
        channel.start()
        if let radio = stored {
            point(at: radio.selected ?? .central, radio: radio)
        }
        guard let events else { return }
        self.events = nil
        Task { [weak self] in
            for await event in events {
                await self?.handle(event)
            }
        }
    }

    // MARK: - Bedienung

    /// Schaltet den Funk auf diesem iPhone ein; nur im Vordergrund und angemeldet.
    func switchOn() async {
        guard state == .off, let signedIn = signedIn() else { return }
        message = nil
        state = .switchingOn
        guard await microphoneAllowed() else {
            state = .off
            message = "Für den Funk braucht KanalMax das Mikrofon. Erlaube es in den Einstellungen bei KanalMax."
            return
        }
        let radio = StoredRadio(host: signedIn.host, channel: UUID())
        do {
            try store.save(radio)
        } catch {
            state = .off
            message = "Der Funk ließ sich auf diesem iPhone nicht speichern."
            return
        }
        stored = radio
        channel.join(channel: radio.channel)
    }

    /// Schaltet den Funk aus, auch ohne Anmeldung, etwa beim Abmelden.
    func switchOff() async {
        guard let radio = stored ?? (try? store.load()) else {
            state = .off
            return
        }
        state = .switchingOff
        channel.leave(channel: radio.channel)
        await finishOff(radio)
    }

    /// Sprechtaste in der App gedrückt.
    func beginTalking() {
        guard state == .on, let radio = stored else { return }
        message = nil
        channel.beginTransmitting(channel: radio.channel)
    }

    /// Sprechtaste losgelassen.
    func endTalking() {
        guard let radio = stored else { return }
        channel.stopTransmitting(channel: radio.channel)
    }

    /// Kanäle zur Wahl: Zentrale, eigene Teams, Personen; die bisherige Wahl bleibt drin.
    var options: [RadioTarget] {
        var all: [RadioTarget] = [.central]
        all += status?.teams ?? []
        all += status?.people.map(\.target) ?? []
        if !all.contains(selected) {
            all.append(selected)
        }
        return all
    }

    /// Wählt den Kanal, in den die Sprechtaste spricht, bis zur nächsten Wahl.
    func select(_ choice: RadioTarget) {
        guard var radio = stored else { return }
        radio.selected = choice
        try? store.save(radio)
        stored = radio
        selected = choice
        message = nil
        point(at: choice, radio: radio)
    }

    /// Sprechtaste und Anzeige des Systems zeigen auf diesen Kanal.
    private func point(at choice: RadioTarget, radio: StoredRadio) {
        reply?.cancel()
        reply = nil
        selected = radio.selected ?? .central
        target = choice
        channel.setChannelName(choice.name, channel: radio.channel)
    }

    /// Beim Öffnen: Stand im CRM laden und einen neuen Push-Token nachmelden.
    func refresh() async {
        if stored == nil, let radio = try? store.load() {
            stored = radio
            if radio.deviceKey != nil {
                state = .on
            }
        }
        await registerToken()
        guard let signedIn = signedIn() else { return }
        do {
            if case .ok(let ok) = try await signedIn.client.getRadio() {
                let radio = try ok.body.json
                status = Status(
                    enabled: radio.enabled,
                    pushEnabled: radio.pushEnabled,
                    listeners: radio.channels.first?.listeners.map(\.user.displayName) ?? [],
                    teams: (radio.teams ?? []).map { RadioTarget(id: $0.id, name: $0.name) },
                    people: (radio.people ?? []).map {
                        Person(
                            target: RadioTarget(id: $0.channelId, name: $0.user.displayName),
                            dispatcher: $0.dispatcher,
                            reachable: $0.devices > 0
                        )
                    }
                )
                // Ein Team oder eine Person, die es nicht mehr gibt, ist keine Wahl mehr.
                var offered: [RadioTarget] = [.central]
                offered += status?.teams ?? []
                offered += status?.people.map(\.target) ?? []
                if var radio = stored, let chosen = radio.selected,
                    !offered.contains(where: { $0.id == chosen.id })
                {
                    radio.selected = nil
                    try? store.save(radio)
                    stored = radio
                    if !listening, !isTalking {
                        point(at: .central, radio: radio)
                    } else {
                        selected = .central
                    }
                }
            }
        } catch {
            // Ohne Netz bleibt der letzte Stand.
        }
    }

    // MARK: - Ereignisse

    func handle(_ event: RadioEvent) async {
        switch event {
        case .joined(let id):
            await joinedChannel(id)
        case .joinFailed(let reason):
            message = reason
            if state == .switchingOn, let radio = stored {
                await finishOff(radio)
                message = reason
            }
        case .left(let id):
            if joined == id {
                joined = nil
            }
            if let radio = stored ?? (try? store.load()), radio.channel == id {
                await finishOff(radio)
            }
        case .pushToken(let token):
            pushToken = token
            await registerToken()
        case .transmitBegan:
            await beginTransmission()
        case .transmitEnded:
            isTalking = false
            await media.setMicrophone(false)
            // Nach einer Antwort bleibt die Sprechtaste noch eine Weile in diesem Kanal.
            if target != selected {
                answerFor(replyWindow)
            }
        case .transmitFailed(let reason):
            isTalking = false
            message = reason
        case .incoming(let name, let id, let channelName):
            await listen(to: name, in: RadioTarget(id: id, name: channelName))
        case .audioActivated:
            await media.setAudioAvailable(true)
        case .audioDeactivated:
            await media.setAudioAvailable(false)
            if !isTalking, !listening {
                await disconnect()
            }
        case .remoteTalking(let talking):
            if talking {
                quiet?.cancel()
                quiet = nil
            } else if listening {
                endListeningWhenQuiet()
            }
        case .mediaLost:
            connectedChannel = nil
            endListening()
            if isTalking, let radio = stored {
                channel.stopTransmitting(channel: radio.channel)
            }
        }
    }

    private func joinedChannel(_ id: UUID) async {
        let radio: StoredRadio?
        do {
            radio = try store.load()
        } catch {
            // Vor dem ersten Entsperren ist der Schlüsselbund zu; der Kanal bleibt.
            joined = id
            return
        }
        stored = radio
        guard let radio, radio.channel == id else {
            // Ein Kanal ohne Funk auf diesem Gerät, etwa nach dem Abmelden ohne Netz.
            channel.leave(channel: id)
            return
        }
        joined = id
        if radio.deviceKey != nil {
            state = .on
        }
        await registerToken()
    }

    /// Meldet den Push-Token beim CRM und bekommt dafür den Schlüssel für den Funk.
    private func registerToken() async {
        guard let token = pushToken, let radio = stored, joined == radio.channel else { return }
        guard radio.deviceKey == nil || radio.pushToken != token else { return }
        // Ohne Anmeldung, etwa bei gesperrtem iPhone, meldet die App den Token beim nächsten Öffnen.
        guard let signedIn = signedIn(), signedIn.host == radio.host else { return }
        let deviceKey: String
        do {
            switch try await signedIn.client.joinRadioChannel(
                path: .init(channelId: .central), body: .json(.init(pushToken: token)))
            {
            case .created(let created):
                deviceKey = try created.body.json.deviceKey
            case .forbidden:
                await refuse("Nur Techniker können den Funk am iPhone einschalten.")
                return
            default:
                await refuse("Das CRM hat den Funk nicht eingeschaltet. Versuch es noch einmal.")
                return
            }
        } catch {
            await refuse("Keine Verbindung zum CRM. Ist das VPN an?")
            return
        }
        var updated = radio
        updated.pushToken = token
        updated.deviceKey = deviceKey
        do {
            try store.save(updated)
        } catch {
            await refuse("Der Funk ließ sich auf diesem iPhone nicht speichern.")
            return
        }
        stored = updated
        state = .on
        message = nil
        if let previous = radio.deviceKey {
            // Der alte Token ist ersetzt; sein Schlüssel soll nicht weiter gelten.
            await leaveCRM(host: radio.host, key: previous)
        }
    }

    /// Einschalten gescheitert: Kanal wieder verlassen. Ist der Funk schon an, bleibt er an.
    private func refuse(_ reason: String) async {
        message = reason
        guard state == .switchingOn, let radio = stored else { return }
        channel.leave(channel: radio.channel)
        await finishOff(radio)
        message = reason
    }

    /// Die Sprechtaste ist gedrückt: die anderen im Kanal wecken, verbinden, Mikrofon an.
    private func beginTransmission() async {
        isTalking = true
        guard let radio = stored ?? (try? store.load()), let key = radio.deviceKey,
            let client = deviceClient(radio.host)
        else {
            isTalking = false
            return
        }
        stored = radio
        // Wohin die Anzeige gerade zeigt; eine Antwort bleibt in diesem Kanal, solange gesprochen wird.
        let talkTo = target
        reply?.cancel()
        reply = nil
        // Zuerst wecken: Die anderen verbinden, während dieses iPhone verbindet.
        do {
            switch try await client.wakeRadioWithDevice(
                body: .json(.init(deviceKey: key, channel: talkTo.id)))
            {
            case .notFound:
                if talkTo == .central {
                    await forgotten(radio)
                    return
                }
            case .forbidden:
                refused(talkTo, radio: radio)
                channel.stopTransmitting(channel: radio.channel)
                return
            default:
                break
            }
        } catch {
            // Wer schon verbunden ist, hört trotzdem.
        }
        guard await connect(talkTo.id, radio: radio, key: key, client: client) else {
            channel.stopTransmitting(channel: radio.channel)
            return
        }
        await media.setMicrophone(true)
    }

    /// Jemand anderer spricht: verbinden und zuhören, bis es still ist. Die Sprechtaste antwortet
    /// eine Weile in diesem Kanal, wie die Anzeige des Systems zeigt.
    private func listen(to name: String, in incoming: RadioTarget) async {
        speaker = name
        listening = true
        target = incoming
        answerFor(replyWindow)
        guard let radio = stored ?? (try? store.load()), let key = radio.deviceKey,
            let client = deviceClient(radio.host)
        else {
            endListening()
            return
        }
        stored = radio
        guard await connect(incoming.listeningChannel, radio: radio, key: key, client: client) else {
            endListening()
            return
        }
        endListeningWhenQuiet()
    }

    /// Nach der Antwortzeit zeigt die Sprechtaste wieder auf den gewählten Kanal.
    private func answerFor(_ window: Duration) {
        reply?.cancel()
        reply = Task { [weak self] in
            try? await Task.sleep(for: window)
            guard !Task.isCancelled, let self, !self.isTalking, let radio = self.stored else { return }
            self.point(at: radio.selected ?? .central, radio: radio)
        }
    }

    /// Kein Recht mehr auf den Kanal, etwa nicht mehr im Team: zurück zur Zentrale.
    private func refused(_ refusedTarget: RadioTarget, radio: StoredRadio) {
        var updated = radio
        if updated.selected == refusedTarget {
            updated.selected = nil
            try? store.save(updated)
            stored = updated
        }
        point(at: .central, radio: updated)
        message = "Kein Zugang mehr zu \(refusedTarget.name). Die Sprechtaste spricht wieder in die Zentrale."
    }

    /// Verbindet mit dem Raum des Kanals; eine Verbindung zu einem anderen Kanal wird erst getrennt.
    private func connect(_ channelID: String, radio: StoredRadio, key: String, client: Client) async -> Bool {
        if media.isConnected, connectedChannel == channelID { return true }
        if media.isConnected {
            await disconnect()
        }
        do {
            switch try await client.createRadioDeviceToken(
                body: .json(.init(deviceKey: key, channel: channelID)))
            {
            case .created(let created):
                let access = try created.body.json
                try await media.connect(url: access.url, token: access.token)
                connectedChannel = channelID
                return true
            case .notFound:
                if channelID == RadioTarget.central.id || channelID == "inbox" {
                    await forgotten(radio)
                } else {
                    refused(target, radio: radio)
                }
                return false
            case .forbidden:
                refused(target, radio: radio)
                return false
            default:
                message = "Der Funk ist im CRM gerade nicht erreichbar."
                return false
            }
        } catch {
            message = "Keine Verbindung zum Funk. Ist das VPN an?"
            return false
        }
    }

    private func disconnect() async {
        connectedChannel = nil
        await media.disconnect()
    }

    /// Das CRM kennt den Schlüssel nicht mehr, etwa ohne Rolle Techniker: Funk aus.
    private func forgotten(_ radio: StoredRadio) async {
        channel.leave(channel: radio.channel)
        await finishOff(radio, tellCRM: false)
        message = "Das CRM kennt den Funk auf diesem iPhone nicht mehr. Schalte ihn wieder ein."
    }

    private func endListeningWhenQuiet() {
        quiet?.cancel()
        quiet = Task { [weak self, quietDelay] in
            try? await Task.sleep(for: quietDelay)
            guard !Task.isCancelled else { return }
            self?.endListening()
        }
    }

    /// Niemand spricht mehr: Das System darf die Audio-Sitzung beenden.
    private func endListening() {
        quiet?.cancel()
        quiet = nil
        guard listening else { return }
        listening = false
        speaker = nil
        if let radio = stored {
            channel.setSpeaker(nil, channel: radio.channel)
        }
    }

    private func finishOff(_ radio: StoredRadio, tellCRM: Bool = true) async {
        quiet?.cancel()
        quiet = nil
        listening = false
        speaker = nil
        isTalking = false
        stored = nil
        joined = nil
        try? store.delete()
        state = .off
        message = nil
        reply?.cancel()
        reply = nil
        selected = .central
        target = .central
        await disconnect()
        if tellCRM, let key = radio.deviceKey {
            await leaveCRM(host: radio.host, key: key)
        }
    }

    private func leaveCRM(host: String, key: String) async {
        guard let client = deviceClient(host) else { return }
        _ = try? await client.leaveRadioWithDevice(body: .json(.init(deviceKey: key)))
    }

    /// Client ohne Anmeldung, nur für die Aufrufe mit dem Schlüssel des Geräts.
    private func deviceClient(_ host: String) -> Client? {
        ServerAddress(host).map { Client(apiURL: $0.apiURL, transport: transport) }
    }
}
