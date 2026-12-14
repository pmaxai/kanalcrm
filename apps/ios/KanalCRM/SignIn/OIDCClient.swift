import Foundation

/// Tokens aus dem Login-Dienst. Der Refresh-Token ist ein Offline-Token: Er hält die Anmeldung,
/// solange die App mindestens alle 30 Tage genutzt wird (ADR 0017).
struct TokenSet: Codable, Equatable, Sendable {
    var accessToken: String
    var refreshToken: String
    var idToken: String?
    var expiresAt: Date

    /// Noch mindestens eine Minute gültig.
    func isUsable(at now: Date) -> Bool {
        expiresAt.timeIntervalSince(now) > 60
    }
}

/// Was die App im Schlüsselbund ablegt.
struct StoredSession: Codable, Equatable, Sendable {
    /// Hostname des CRM, zu dem die Tokens gehören.
    var host: String
    var tokens: TokenSet
    /// Letzter Stand von `GET /api/me`, damit die App auch ohne Netz weiß, wer angemeldet ist.
    var account: Account?
}

/// Adressen des Login-Diensts aus `/.well-known/openid-configuration`.
struct OIDCEndpoints: Decodable, Equatable, Sendable {
    let issuer: URL
    let authorization: URL
    let token: URL
    let endSession: URL?

    enum CodingKeys: String, CodingKey {
        case issuer
        case authorization = "authorization_endpoint"
        case token = "token_endpoint"
        case endSession = "end_session_endpoint"
    }
}

/// Fehler bei Anmeldung und Token-Erneuerung, mit Meldung für den Benutzer.
enum AuthError: Error, Equatable, Sendable {
    case cancelled
    case unreachable
    case untrustedCertificate
    case invalidResponse
    case stateMismatch
    case rejected(String)
    case sessionExpired

    var message: String {
        switch self {
        case .cancelled:
            "Anmeldung abgebrochen."
        case .unreachable:
            "Keine Verbindung zum Login-Dienst. Ist das VPN aktiv?"
        case .untrustedCertificate:
            "Das Zertifikat des CRM ist nicht vertrauenswürdig. Ist das Stammzertifikat auf dem iPhone installiert?"
        case .invalidResponse:
            "Der Login-Dienst hat unerwartet geantwortet."
        case .stateMismatch:
            "Die Antwort des Login-Diensts passt nicht zur Anmeldung. Bitte noch einmal anmelden."
        case .rejected(let detail):
            "Der Login-Dienst hat die Anmeldung abgelehnt: \(detail)"
        case .sessionExpired:
            "Die Anmeldung ist abgelaufen. Bitte neu anmelden."
        }
    }

    init(_ error: URLError) {
        switch error.code {
        case .serverCertificateUntrusted, .serverCertificateHasUnknownRoot, .serverCertificateHasBadDate,
            .serverCertificateNotYetValid, .secureConnectionFailed:
            self = .untrustedCertificate
        default:
            self = .unreachable
        }
    }
}

/// Anmeldung am Login-Dienst (Keycloak) mit OpenID Connect: Authorization Code mit PKCE,
/// Token-Erneuerung und Abmelden. Das ist das Standardprotokoll des Login-Diensts, nicht der
/// Vertrag des CRM, deshalb ist dieser Teil nicht aus `packages/contracts` erzeugt (ADR 0017).
struct OIDCClient: Sendable {
    static let clientID = "crm-app"
    static let callbackScheme = "com.antalyse.kanalcrm"
    static let redirectURI = "com.antalyse.kanalcrm:/oauth/callback"
    /// `offline_access` macht den Refresh-Token zum Offline-Token, der die Sitzung im Browser nicht braucht.
    static let scope = "openid offline_access"

    let issuer: URL
    let http: any HTTPSending
    let now: @Sendable () -> Date

    init(address: ServerAddress, http: any HTTPSending, now: @escaping @Sendable () -> Date = { Date() }) {
        issuer = address.baseURL.appending(path: "auth/realms/kanalcrm")
        self.http = http
        self.now = now
    }

    /// Liest die Adressen des Login-Diensts und prüft, dass er sich als der erwartete ausgibt.
    func discover() async throws -> OIDCEndpoints {
        let url = issuer.appending(path: ".well-known/openid-configuration")
        let (data, response) = try await send(URLRequest(url: url))
        guard (200..<300).contains(response.statusCode),
            let endpoints = try? JSONDecoder().decode(OIDCEndpoints.self, from: data),
            endpoints.issuer.absoluteString == issuer.absoluteString
        else {
            throw AuthError.invalidResponse
        }
        return endpoints
    }

    /// Adresse für das Anmeldefenster.
    func authorizationURL(endpoints: OIDCEndpoints, pkce: PKCE, state: String) throws -> URL {
        guard var components = URLComponents(url: endpoints.authorization, resolvingAgainstBaseURL: false) else {
            throw AuthError.invalidResponse
        }
        components.queryItems = [
            URLQueryItem(name: "client_id", value: Self.clientID),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "redirect_uri", value: Self.redirectURI),
            URLQueryItem(name: "scope", value: Self.scope),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "code_challenge", value: pkce.challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "ui_locales", value: "de"),
        ]
        guard let url = components.url else { throw AuthError.invalidResponse }
        return url
    }

    /// Liest den Code aus dem Rücksprung in die App und prüft `state`.
    static func authorizationCode(from callback: URL, expectedState: String) throws -> String {
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String) -> String? {
            items.first { $0.name == name }?.value
        }
        guard value("state") == expectedState else { throw AuthError.stateMismatch }
        if let error = value("error") {
            throw AuthError.rejected(value("error_description") ?? error)
        }
        guard let code = value("code"), !code.isEmpty else { throw AuthError.invalidResponse }
        return code
    }

    /// Tauscht den Code gegen Tokens.
    func exchange(code: String, pkce: PKCE, endpoints: OIDCEndpoints) async throws -> TokenSet {
        try await requestTokens(
            from: endpoints.token,
            form: [
                "grant_type": "authorization_code",
                "client_id": Self.clientID,
                "code": code,
                "redirect_uri": Self.redirectURI,
                "code_verifier": pkce.verifier,
            ],
            previous: nil
        )
    }

    /// Holt ein neues Zugriffstoken. Lehnt der Login-Dienst den Refresh-Token ab, ist die Anmeldung abgelaufen.
    func refresh(_ tokens: TokenSet, endpoints: OIDCEndpoints) async throws -> TokenSet {
        try await requestTokens(
            from: endpoints.token,
            form: [
                "grant_type": "refresh_token",
                "client_id": Self.clientID,
                "refresh_token": tokens.refreshToken,
            ],
            previous: tokens
        )
    }

    /// Beendet die Anmeldung im Login-Dienst; der Refresh-Token gilt danach nicht mehr.
    func endSession(_ tokens: TokenSet, endpoints: OIDCEndpoints) async throws {
        guard let url = endpoints.endSession else { return }
        let request = Self.formRequest(url, ["client_id": Self.clientID, "refresh_token": tokens.refreshToken])
        let (_, response) = try await send(request)
        guard (200..<300).contains(response.statusCode) else { throw AuthError.invalidResponse }
    }

    private func requestTokens(from url: URL, form: [String: String], previous: TokenSet?) async throws -> TokenSet {
        let (data, response) = try await send(Self.formRequest(url, form))
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        guard (200..<300).contains(response.statusCode) else {
            let failure = try? decoder.decode(TokenFailure.self, from: data)
            if previous != nil, failure?.error == "invalid_grant" {
                throw AuthError.sessionExpired
            }
            throw AuthError.rejected(failure?.errorDescription ?? failure?.error ?? "Status \(response.statusCode)")
        }
        guard let body = try? decoder.decode(TokenResponse.self, from: data),
            body.tokenType.lowercased() == "bearer",
            let refreshToken = body.refreshToken ?? previous?.refreshToken
        else {
            throw AuthError.invalidResponse
        }
        return TokenSet(
            accessToken: body.accessToken,
            refreshToken: refreshToken,
            idToken: body.idToken ?? previous?.idToken,
            expiresAt: now().addingTimeInterval(TimeInterval(body.expiresIn))
        )
    }

    private func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        do {
            return try await http.send(request)
        } catch let error as URLError {
            throw AuthError(error)
        }
    }

    static func formRequest(_ url: URL, _ form: [String: String]) -> URLRequest {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(formEncoded(form).utf8)
        return request
    }

    /// `application/x-www-form-urlencoded`, Schlüssel sortiert.
    static func formEncoded(_ form: [String: String]) -> String {
        form.sorted { $0.key < $1.key }
            .map { "\(escape($0.key))=\(escape($0.value))" }
            .joined(separator: "&")
    }

    private static let unreserved = CharacterSet(
        charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

    private static func escape(_ text: String) -> String {
        text.addingPercentEncoding(withAllowedCharacters: unreserved) ?? text
    }

    private struct TokenResponse: Decodable {
        let accessToken: String
        let tokenType: String
        let expiresIn: Int
        let refreshToken: String?
        let idToken: String?
    }

    private struct TokenFailure: Decodable {
        let error: String
        let errorDescription: String?
    }
}
