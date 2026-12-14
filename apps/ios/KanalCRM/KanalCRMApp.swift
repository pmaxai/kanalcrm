import Combine
import SwiftUI

@main
struct KanalCRMApp: App {
    @State private var settings = ServerSettings()

    /// Die Geräteverwaltung kann die App-Konfiguration jederzeit ändern.
    private let defaultsChanged = NotificationCenter.default
        .publisher(for: UserDefaults.didChangeNotification)
        .receive(on: DispatchQueue.main)

    var body: some Scene {
        WindowGroup {
            ConnectionView(check: .live())
                .environment(settings)
                .onReceive(defaultsChanged) { _ in
                    settings.reload()
                }
        }
    }
}
