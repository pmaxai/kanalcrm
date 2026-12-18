import AVFoundation
import Foundation
import PushToTalk
import UIKit

/// Apples Push-to-Talk für den Funk (ADR 0027): Das System zeigt den Kanal auf dem Sperrbildschirm,
/// weckt die App mit einem Push und aktiviert die Audio-Sitzung. Es ruft den Delegate auf einer
/// eigenen Queue auf; alles geht als Ereignis an `RadioModel`.
final class PushToTalkChannel: NSObject, PushToTalkControlling, PTChannelManagerDelegate,
    PTChannelRestorationDelegate, @unchecked Sendable
{
    private let lock = NSLock()
    private var manager: PTChannelManager?
    private var transmitting = false
    /// Name in der Anzeige des Systems, auch für das Wiederherstellen nach einem Neustart.
    private var channelName = RadioTarget.central.name
    private let events: AsyncStream<RadioEvent>.Continuation

    init(events: AsyncStream<RadioEvent>.Continuation) {
        self.events = events
        super.init()
    }

    func start() {
        #if !targetEnvironment(simulator)
            // Das System gibt bei jedem Aufruf denselben Manager zurück; er lebt so lange wie die App.
            PTChannelManager.channelManager(delegate: self, restorationDelegate: self) { [weak self] manager, _ in
                guard let self, let manager else { return }
                self.remember(manager)
            }
        #endif
    }

    func join(channel: UUID) {
        guard let manager = currentManager() else {
            #if targetEnvironment(simulator)
                events.yield(.joinFailed("Push-to-Talk gibt es nur auf dem iPhone, nicht im Simulator."))
            #else
                events.yield(.joinFailed("Push-to-Talk ist noch nicht bereit. Versuch es gleich noch einmal."))
            #endif
            return
        }
        manager.requestJoinChannel(channelUUID: channel, descriptor: descriptor)
    }

    func leave(channel: UUID) {
        currentManager()?.leaveChannel(channelUUID: channel)
    }

    func beginTransmitting(channel: UUID) {
        currentManager()?.requestBeginTransmitting(channelUUID: channel)
    }

    func stopTransmitting(channel: UUID) {
        currentManager()?.stopTransmitting(channelUUID: channel)
    }

    func setSpeaker(_ name: String?, channel: UUID) {
        let participant = name.map { PTParticipant(name: $0, image: nil) }
        currentManager()?.setActiveRemoteParticipant(participant, channelUUID: channel, completionHandler: nil)
    }

    func setChannelName(_ name: String, channel: UUID) {
        lock.withLock { channelName = name }
        currentManager()?.setChannelDescriptor(descriptor, channelUUID: channel, completionHandler: nil)
    }

    private var descriptor: PTChannelDescriptor {
        PTChannelDescriptor(name: lock.withLock { channelName }, image: nil)
    }

    private func remember(_ manager: PTChannelManager) {
        lock.withLock {
            if self.manager == nil {
                self.manager = manager
            }
        }
    }

    private func currentManager() -> PTChannelManager? {
        lock.withLock { manager }
    }

    // MARK: - PTChannelManagerDelegate

    func channelManager(
        _ channelManager: PTChannelManager, didJoinChannel channelUUID: UUID, reason: PTChannelJoinReason
    ) {
        remember(channelManager)
        events.yield(.joined(channelUUID))
    }

    func channelManager(
        _ channelManager: PTChannelManager, didLeaveChannel channelUUID: UUID, reason: PTChannelLeaveReason
    ) {
        lock.withLock { transmitting = false }
        events.yield(.left(channelUUID))
    }

    func channelManager(
        _ channelManager: PTChannelManager, failedToJoinChannel channelUUID: UUID, error: any Error
    ) {
        events.yield(.joinFailed("Push-to-Talk hat den Funk nicht eingeschaltet. Ist ein anderer Funk aktiv?"))
    }

    func channelManager(
        _ channelManager: PTChannelManager, failedToLeaveChannel channelUUID: UUID, error: any Error
    ) {}

    func channelManager(
        _ channelManager: PTChannelManager, channelUUID: UUID,
        didBeginTransmittingFrom source: PTChannelTransmitRequestSource
    ) {
        lock.withLock { transmitting = true }
        events.yield(.transmitBegan)
    }

    func channelManager(
        _ channelManager: PTChannelManager, channelUUID: UUID,
        didEndTransmittingFrom source: PTChannelTransmitRequestSource
    ) {
        lock.withLock { transmitting = false }
        events.yield(.transmitEnded)
    }

    func channelManager(
        _ channelManager: PTChannelManager, failedToBeginTransmittingInChannel channelUUID: UUID,
        error: any Error
    ) {
        events.yield(.transmitFailed("Gerade spricht jemand anderer, oder ein Anruf hat Vorrang."))
    }

    func channelManager(
        _ channelManager: PTChannelManager, failedToStopTransmittingInChannel channelUUID: UUID,
        error: any Error
    ) {}

    func channelManager(_ channelManager: PTChannelManager, receivedEphemeralPushToken pushToken: Data) {
        remember(channelManager)
        events.yield(.pushToken(pushToken.map { String(format: "%02x", $0) }.joined()))
    }

    func incomingPushResult(
        channelManager: PTChannelManager, channelUUID: UUID, pushPayload: [String: Any]
    ) -> PTPushResult {
        remember(channelManager)
        // Das CRM schickt nur Kanal und Namen, keine Daten von Kunden oder Aufträgen (ADR 0029).
        let text = { (key: String) -> String? in (pushPayload[key] as? String).flatMap { $0.isEmpty ? nil : $0 } }
        let channel = text("channel") ?? RadioTarget.central.id
        let channelName = text("channelName") ?? RadioTarget.central.name
        let name = text("activeSpeaker") ?? channelName
        // Die Anzeige nennt den Kanal des Sprechers; die Sprechtaste antwortet dorthin.
        lock.withLock { self.channelName = channelName }
        channelManager.setChannelDescriptor(descriptor, channelUUID: channelUUID, completionHandler: nil)
        // Es spricht immer nur einer: Wer gerade selbst spricht, gibt den Kanal frei.
        if lock.withLock({ transmitting }) {
            channelManager.stopTransmitting(channelUUID: channelUUID)
        }
        events.yield(.incoming(speaker: name, channel: channel, channelName: channelName))
        return .activeRemoteParticipant(PTParticipant(name: name, image: nil))
    }

    func channelManager(_ channelManager: PTChannelManager, didActivate audioSession: AVAudioSession) {
        events.yield(.audioActivated)
    }

    func channelManager(_ channelManager: PTChannelManager, didDeactivate audioSession: AVAudioSession) {
        events.yield(.audioDeactivated)
    }

    // MARK: - PTChannelRestorationDelegate

    func channelDescriptor(restoredChannelUUID channelUUID: UUID) -> PTChannelDescriptor {
        descriptor
    }
}
