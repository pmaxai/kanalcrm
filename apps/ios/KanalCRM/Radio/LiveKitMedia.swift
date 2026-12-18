import AVFoundation
import Foundation
import KanalAPI
import LiveKit

/// Ton über den Medienserver LiveKit (ADR 0027). Die Audio-Sitzung gehört Push-to-Talk: LiveKit
/// spielt und nimmt nur auf, solange das System sie aktiviert hat.
final class LiveKitMedia: NSObject, RadioMedia, RoomDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private var room: Room?
    private var configured = false
    private let events: AsyncStream<RadioEvent>.Continuation

    init(events: AsyncStream<RadioEvent>.Continuation) {
        self.events = events
        super.init()
    }

    var isConnected: Bool {
        lock.withLock { room != nil }
    }

    func connect(url: String, token: String) async throws {
        configureOnce()
        let room = Room(delegate: self)
        lock.withLock { self.room = room }
        do {
            try await room.connect(url: url, token: token)
        } catch {
            lock.withLock {
                if self.room === room {
                    self.room = nil
                }
            }
            throw error
        }
        events.yield(.remoteTalking(Self.someoneTalks(in: room)))
    }

    func disconnect() async {
        let room = lock.withLock { () -> Room? in
            let current = self.room
            self.room = nil
            return current
        }
        await room?.disconnect()
    }

    func setMicrophone(_ enabled: Bool) async {
        guard let room = lock.withLock({ () -> Room? in self.room }) else { return }
        do {
            try await room.localParticipant.setMicrophone(enabled: enabled)
        } catch {
            if enabled {
                events.yield(.mediaLost)
            }
        }
    }

    func setAudioAvailable(_ available: Bool) async {
        configureOnce()
        if available {
            // Lautsprecher wie beim Funkgerät, Headset über Bluetooth.
            try? AVAudioSession.sharedInstance().setCategory(
                .playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP])
        }
        // Blockiert kurz, bis WebRTC umgeschaltet hat; deshalb nicht auf dem Main Thread.
        try? AudioManager.shared.setEngineAvailability(
            available ? AudioEngineAvailability.default : AudioEngineAvailability.none)
    }

    /// LiveKit fasst die Audio-Sitzung nicht selbst an; das Audio läuft erst, wenn das System sie aktiviert.
    private func configureOnce() {
        let first = lock.withLock { () -> Bool in
            defer { configured = true }
            return !configured
        }
        guard first else { return }
        AudioManager.shared.audioSession.isAutomaticConfigurationEnabled = false
        try? AudioManager.shared.setEngineAvailability(AudioEngineAvailability.none)
    }

    // MARK: - RoomDelegate

    func room(_ room: Room, participant: RemoteParticipant, didSubscribeTrack publication: RemoteTrackPublication) {
        report(room)
    }

    func room(_ room: Room, participant: RemoteParticipant, didUnsubscribeTrack publication: RemoteTrackPublication) {
        report(room)
    }

    func room(_ room: Room, participant: Participant, trackPublication: TrackPublication, didUpdateIsMuted isMuted: Bool) {
        report(room)
    }

    func room(_ room: Room, participantDidDisconnect participant: RemoteParticipant) {
        report(room)
    }

    func room(_ room: Room, didDisconnectWithError error: LiveKitError?) {
        let current = lock.withLock { () -> Bool in
            guard self.room === room else { return false }
            self.room = nil
            return true
        }
        if current {
            events.yield(.mediaLost)
        }
    }

    private func report(_ room: Room) {
        guard lock.withLock({ () -> Bool in self.room === room }) else { return }
        events.yield(.remoteTalking(Self.someoneTalks(in: room)))
    }

    /// Jemand anderer hat das Mikrofon offen; wer die Taste loslässt, schaltet es stumm.
    private static func someoneTalks(in room: Room) -> Bool {
        room.remoteParticipants.values.contains { participant in
            participant.audioTracks.contains { !$0.isMuted }
        }
    }
}

extension RadioModel {
    /// Der Funk mit Push-to-Talk und LiveKit; einmal beim Start der App.
    static func live(signedIn: @escaping @MainActor () -> SignedIn?) -> RadioModel {
        let (events, continuation) = AsyncStream.makeStream(of: RadioEvent.self)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 10
        return RadioModel(
            channel: PushToTalkChannel(events: continuation),
            media: LiveKitMedia(events: continuation),
            store: KeychainRadioStore(),
            transport: URLSessionTransport(configuration: .init(session: URLSession(configuration: configuration))),
            events: events,
            microphoneAllowed: { await LiveKitSDK.ensureDeviceAccess(for: [.audio]) },
            signedIn: signedIn
        )
    }
}
