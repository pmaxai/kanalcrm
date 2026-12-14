import Foundation

/// Alles, was die App auf dem Gerät ablegt, außer der Anmeldung im Schlüsselbund und der Adresse
/// des CRM. Beim Abmelden wird es gelöscht.
struct LocalData: Sendable {
    let directories: [URL]

    static var live: LocalData {
        let files = FileManager.default
        let directories =
            files.urls(for: .applicationSupportDirectory, in: .userDomainMask)
            + files.urls(for: .cachesDirectory, in: .userDomainMask)
            + [files.temporaryDirectory]
        return LocalData(directories: directories)
    }

    /// Löscht den Inhalt der Verzeichnisse, die Verzeichnisse selbst bleiben.
    func eraseAll() {
        let files = FileManager.default
        for directory in directories {
            let items = (try? files.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
            for item in items {
                try? files.removeItem(at: item)
            }
        }
        URLCache.shared.removeAllCachedResponses()
        HTTPCookieStorage.shared.removeCookies(since: .distantPast)
    }
}
