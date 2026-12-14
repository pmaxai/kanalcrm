import Foundation

/// Adresse des CRM. Erlaubt ist nur ein Hostname; die App verbindet sich immer über HTTPS.
struct ServerAddress: Equatable, Sendable {
    let host: String

    /// Liest eine Eingabe wie `crm.firma.example`. Ein vorangestelltes `https://` und ein
    /// abschließender Schrägstrich werden toleriert, alles andere (Pfad, Port, `http://`) nicht.
    init?(_ input: String) {
        var text = input.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if text.hasPrefix("https://") {
            text.removeFirst("https://".count)
        }
        if text.hasSuffix("/") {
            text.removeLast()
        }
        guard (1...253).contains(text.count) else { return nil }
        let labels = text.split(separator: ".", omittingEmptySubsequences: false)
        guard labels.allSatisfy(Self.isValidLabel) else { return nil }
        host = text
    }

    /// `https://<host>`: Weboberfläche und Login-Dienst.
    var baseURL: URL {
        var components = URLComponents()
        components.scheme = "https"
        components.host = host
        // Ein gültiger Hostname ergibt immer eine URL.
        return components.url!
    }

    /// `https://<host>/api`: die API des CRM.
    var apiURL: URL {
        baseURL.appending(path: "api")
    }

    private static func isValidLabel(_ label: Substring) -> Bool {
        guard (1...63).contains(label.count), label.first != "-", label.last != "-" else {
            return false
        }
        return label.unicodeScalars.allSatisfy { scalar in
            ("a"..."z").contains(scalar) || ("0"..."9").contains(scalar) || scalar == "-"
        }
    }
}
