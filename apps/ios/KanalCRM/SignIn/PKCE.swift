import CryptoKit
import Foundation

/// Proof Key for Code Exchange (RFC 7636) mit S256: Nur wer den Prüfwert kennt,
/// kann den Code aus dem Anmeldefenster gegen Tokens tauschen.
struct PKCE: Equatable, Sendable {
    let verifier: String
    let challenge: String

    init(verifier: String) {
        self.verifier = verifier
        challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URLEncoded()
    }

    /// Neuer Prüfwert aus 32 Zufallsbytes (43 Zeichen).
    static func generate() -> PKCE {
        PKCE(verifier: randomString(byteCount: 32))
    }

    /// Zufallswert für `state` und Prüfwert, Base64url ohne Auffüllung.
    static func randomString(byteCount: Int) -> String {
        var generator = SystemRandomNumberGenerator()
        let bytes = (0..<byteCount).map { _ in UInt8.random(in: .min ... .max, using: &generator) }
        return Data(bytes).base64URLEncoded()
    }
}

extension Data {
    /// Base64url nach RFC 4648 ohne `=` am Ende.
    func base64URLEncoded() -> String {
        base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
