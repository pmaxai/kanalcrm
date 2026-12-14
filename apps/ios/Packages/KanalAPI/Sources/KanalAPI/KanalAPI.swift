// Ergänzungen zum erzeugten Client. Die Typen `Client`, `Operations` und `Components`
// entstehen beim Build aus dem Vertrag und stehen nicht im Repo.

@_exported import HTTPTypes
@_exported import OpenAPIRuntime
@_exported import OpenAPIURLSession

import Foundation

extension Configuration {
    /// Einstellungen für die API des CRM: Zeitpunkte kommen mit Millisekunden,
    /// z. B. `2026-12-14T08:30:00.000Z`.
    public static var kanalCRM: Configuration {
        Configuration(dateTranscoder: .iso8601WithFractionalSeconds)
    }
}

extension Client {
    /// Client für die API unter `apiURL`, z. B. `https://<host>/api`.
    public init(
        apiURL: URL,
        transport: any ClientTransport,
        middlewares: [any ClientMiddleware] = []
    ) {
        self.init(
            serverURL: apiURL,
            configuration: .kanalCRM,
            transport: transport,
            middlewares: middlewares
        )
    }
}
