import Foundation
import KanalAPI

/// Ergebnis der Verbindungsprüfung.
enum ConnectionStatus: Equatable, Sendable {
    /// Das CRM antwortet und meldet keine Störung.
    case connected
    /// Das CRM antwortet, eine Abhängigkeit (z. B. die Datenbank) ist aber nicht erreichbar.
    case degraded
    /// Der Server ist nicht erreichbar, meist weil das VPN fehlt.
    case unreachable
    /// Das Zertifikat des Servers ist nicht vertrauenswürdig, meist weil das Stammzertifikat fehlt.
    case untrustedCertificate
    /// Etwas anderes ist schiefgegangen; der Text sagt, was.
    case unexpected(String)

    /// Meldung für den Benutzer.
    var message: String {
        switch self {
        case .connected:
            "Verbunden. Das CRM antwortet."
        case .degraded:
            "Das CRM ist erreichbar, meldet aber eine Störung. Bitte dem Büro Bescheid geben."
        case .unreachable:
            "Keine Verbindung zum CRM. Ist das VPN aktiv?"
        case .untrustedCertificate:
            "Das Zertifikat des CRM ist nicht vertrauenswürdig. Ist das Stammzertifikat auf dem iPhone installiert?"
        case .unexpected(let detail):
            "Unerwartete Antwort: \(detail)"
        }
    }
}

/// Prüft über `GET /api/health`, ob die App das CRM erreicht.
struct ConnectionCheck: Sendable {
    let transport: any ClientTransport

    func run(against address: ServerAddress) async -> ConnectionStatus {
        let client = Client(apiURL: address.apiURL, transport: transport)
        do {
            switch try await client.getHealth() {
            case .ok:
                return .connected
            case .serviceUnavailable:
                return .degraded
            case .undocumented(let statusCode, _):
                return .unexpected("Status \(statusCode)")
            }
        } catch {
            return Self.status(for: error)
        }
    }

    /// Ordnet Netzwerkfehler den Meldungen zu.
    static func status(for error: any Error) -> ConnectionStatus {
        let cause = (error as? ClientError)?.underlyingError ?? error
        guard let urlError = cause as? URLError else {
            return .unexpected("Die Antwort des Servers ist nicht lesbar.")
        }
        switch urlError.code {
        case .serverCertificateUntrusted, .serverCertificateHasUnknownRoot,
            .serverCertificateHasBadDate, .serverCertificateNotYetValid, .secureConnectionFailed:
            return .untrustedCertificate
        case .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed, .timedOut,
            .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed,
            .internationalRoamingOff:
            return .unreachable
        default:
            return .unexpected("Netzwerkfehler \(urlError.code.rawValue)")
        }
    }
}

extension ConnectionCheck {
    /// Prüfung über das Netz; gibt nach 10 Sekunden auf, statt lange zu warten.
    static func live() -> ConnectionCheck {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 10
        configuration.waitsForConnectivity = false
        let session = URLSession(configuration: configuration)
        return ConnectionCheck(transport: URLSessionTransport(configuration: .init(session: session)))
    }
}
