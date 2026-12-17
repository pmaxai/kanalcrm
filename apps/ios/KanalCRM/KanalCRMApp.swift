import Combine
import SwiftUI

@main
struct KanalCRMApp: App {
    /// Weckt das System die App für fertige Hintergrund-Uploads von Videos (ADR 0025).
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var settings: ServerSettings
    @State private var session: Session
    @State private var lock = AppLock()

    /// Die Geräteverwaltung kann die App-Konfiguration jederzeit ändern.
    private let defaultsChanged = NotificationCenter.default
        .publisher(for: UserDefaults.didChangeNotification)
        .receive(on: DispatchQueue.main)

    init() {
        let settings = ServerSettings()
        let session = Session.live()
        session.restore(address: settings.address)
        _settings = State(initialValue: settings)
        _session = State(initialValue: session)
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(settings)
                .environment(session)
                .environment(lock)
                .onReceive(defaultsChanged) { _ in
                    settings.reload()
                    session.addressChanged(to: settings.address)
                }
        }
    }
}
