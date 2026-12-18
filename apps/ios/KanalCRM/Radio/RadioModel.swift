import Foundation
import KanalAPI
import Observation

/// Der Funk in der App (ADR 0027, 0028): einschalten, sprechen, hören, ausschalten.
///
/// Push-to-Talk weckt die App auch bei gesperrtem iPhone und ohne Anmeldung. Dann holt sie den
/// Zugang zum Medienserver mit dem Schlüssel, der nur für den Funk auf diesem Gerät gilt.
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

    private let channel: any PushToTalkControlling
    private let media: any RadioMedia
    private let store: any RadioStore
    private let transport: any ClientTransport
    private let microphoneAllowed: @Sendable () async -> Bool
    private let signedIn: @MainActor () -> SignedIn?
    /// So lange hört das iPhone nach dem letzten Wort noch zu.
    private let quietDelay: Duration
    @ObservationIgnored private var events: AsyncStream<RadioEvent>?
    @ObservationIgnored private var stored: StoredRadio?
    /// Kanal, in dem Push-to-Talk das iPhone gerade führt.
    @ObservationIgnored private var joined: UUID?
    @ObservationIgnored private var pushToken: String?
    @ObservationIgnored private var listening = false
    @ObservationIgnored private var quiet: Task<Void, Never>?

    init(
        channel: any PushToTalkControlling,
        media: any RadioMedia,
        store: any RadioStore,
        transport: any ClientTransport,
        events: AsyncStream<RadioEvent>?,
        microphoneAllowed: @escaping @Sendable () async -> Bool,
        signedIn: @escaping @MainActor () -> SignedIn?,
        quietDelay: Duration = .seconds(2)
    ) {
        self.channel = channel
        self.media = media
        self.store = store
        self.transport = transport
        self.events = events
        self.microphoneAllowed = microphoneAllowed
        self.signedIn = signedIn
        self.quietDelay = quietDelay
    }

    /// Beim Start der App, auch im Hintergrund: Push-to-Talk stellt den Kanal wieder her.
    func start() {
        stored = try? store.load()
        if stored?.deviceKey != nil {
            state = .on
        }
        channel.start()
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
                    listeners: radio.channels.first?.listeners.map(\.user.displayName) ?? []
                )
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
        case .transmitFailed(let reason):
            isTalking = false
            message = reason
        case .incoming(let name):
            await listen(to: name)
        case .audioActivated:
            await media.setAudioAvailable(true)
        case .audioDeactivated:
            await media.setAudioAvailable(false)
            if !isTalking, !listening {
                await media.disconnect()
            }
        case .remoteTalking(let talking):
            if talking {
                quiet?.cancel()
                quiet = nil
            } else if listening {
                endListeningWhenQuiet()
            }
        case .mediaLost:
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

    /// Die Sprechtaste ist gedrückt: die anderen wecken, verbinden, Mikrofon an.
    private func beginTransmission() async {
        isTalking = true
        guard let radio = stored ?? (try? store.load()), let key = radio.deviceKey,
            let client = deviceClient(radio.host)
        else {
            isTalking = false
            return
        }
        stored = radio
        // Zuerst wecken: Die anderen verbinden, während dieses iPhone verbindet.
        do {
            if case .notFound = try await client.wakeRadioWithDevice(body: .json(.init(deviceKey: key))) {
                await forgotten(radio)
                return
            }
        } catch {
            // Wer schon verbunden ist, hört trotzdem.
        }
        guard await connect(radio, key: key, client: client) else {
            channel.stopTransmitting(channel: radio.channel)
            return
        }
        await media.setMicrophone(true)
    }

    /// Jemand anderer spricht: verbinden und zuhören, bis es still ist.
    private func listen(to name: String) async {
        speaker = name
        listening = true
        guard let radio = stored ?? (try? store.load()), let key = radio.deviceKey,
            let client = deviceClient(radio.host)
        else {
            endListening()
            return
        }
        stored = radio
        guard await connect(radio, key: key, client: client) else {
            endListening()
            return
        }
        endListeningWhenQuiet()
    }

    private func connect(_ radio: StoredRadio, key: String, client: Client) async -> Bool {
        if media.isConnected { return true }
        do {
            switch try await client.createRadioDeviceToken(body: .json(.init(deviceKey: key))) {
            case .created(let created):
                let access = try created.body.json
                try await media.connect(url: access.url, token: access.token)
                return true
            case .notFound:
                await forgotten(radio)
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
        await media.disconnect()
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
