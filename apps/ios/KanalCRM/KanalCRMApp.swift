import Combine
import SwiftUI

@main
struct KanalCRMApp: App {
    /// Weckt das System die App für fertige Hintergrund-Uploads von Videos (ADR 0025).
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var settings: ServerSettings
    @State private var session: Session
    @State private var lock = AppLock()
    @State private var radio: RadioModel

    /// Die Geräteverwaltung kann die App-Konfiguration jederzeit ändern.
    private let defaultsChanged = NotificationCenter.default
        .publisher(for: UserDefaults.didChangeNotification)
        .receive(on: DispatchQueue.main)

    /// Startet der Funk die App bei gesperrtem iPhone, kommt die Anmeldung erst danach dazu.
    private let unlocked = NotificationCenter.default
        .publisher(for: UIApplication.protectedDataDidBecomeAvailableNotification)
        .receive(on: DispatchQueue.main)

    init() {
        let settings = ServerSettings()
        let session = Session.live()
        session.restore(address: settings.address)
        // So früh wie möglich: Push-to-Talk stellt den Funk wieder her und liefert Pushes (ADR 0027).
        let radio = RadioModel.live {
            guard let client = session.apiClient(), let host = session.host else { return nil }
            return RadioModel.SignedIn(client: client, host: host)
        }
        radio.start()
        _settings = State(initialValue: settings)
        _session = State(initialValue: session)
        _radio = State(initialValue: radio)
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(settings)
                .environment(session)
                .environment(lock)
                .environment(radio)
                .onReceive(defaultsChanged) { _ in
                    settings.reload()
                    session.addressChanged(to: settings.address)
                }
                .onReceive(unlocked) { _ in
                    settings.reload()
                    session.deviceUnlocked(address: settings.address)
                }
        }
    }
}
