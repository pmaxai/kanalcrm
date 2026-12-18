import Foundation
import KanalAPI
import Security

@testable import KanalCRM

/// Attrappe für Login-Dienst und API: antwortet je Methode und Pfad und merkt sich die Anfragen.
final class FakeServer: HTTPSending, ClientTransport, @unchecked Sendable {
    struct Request: Sendable {
        let method: String
        let path: String
        let query: [String: String]
        let form: [String: String]
        let authorization: String?
        /// Inhalt der Anfrage an die API, z. B. JSON.
        var body: String = ""
    }

    typealias Reply = (status: Int, body: String)

    private let lock = NSLock()
    private var routes: [String: @Sendable (Request) -> Reply] = [:]
    private var recorded: [Request] = []
    private var failure: URLError.Code?

    func on(_ method: String, _ path: String, reply: @escaping @Sendable (Request) -> Reply) {
        lock.withLock { routes["\(method) \(path)"] = reply }
    }

    /// Ab jetzt scheitert jede Anfrage mit diesem Netzwerkfehler, z. B. ohne VPN.
    func failAll(with code: URLError.Code) {
        lock.withLock { failure = code }
    }

    /// Das Netz ist wieder da.
    func recover() {
        lock.withLock { failure = nil }
    }

    var requests: [Request] {
        lock.withLock { recorded }
    }

    func requests(_ method: String, _ path: String) -> [Request] {
        requests.filter { $0.method == method && $0.path == path }
    }

    private func respond(to request: Request) throws -> Reply {
        lock.lock()
        recorded.append(request)
        let route = routes["\(request.method) \(request.path)"]
        let failure = failure
        lock.unlock()
        if let failure { throw URLError(failure) }
        return route?(request) ?? (404, #"{"error":"not_found"}"#)
    }

    /// Login-Dienst
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        guard let url = request.url else { throw URLError(.badURL) }
        let body = String(decoding: request.httpBody ?? Data(), as: UTF8.self)
        let recordedRequest = Request(
            method: request.httpMethod ?? "GET",
            path: url.path,
            query: Self.fields(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems),
            form: Self.fields(URLComponents(string: "?" + body)?.queryItems),
            authorization: request.value(forHTTPHeaderField: "Authorization")
        )
        let reply = try respond(to: recordedRequest)
        guard
            let response = HTTPURLResponse(
                url: url, statusCode: reply.status, httpVersion: nil,
                headerFields: ["Content-Type": "application/json"])
        else { throw URLError(.badServerResponse) }
        return (Data(reply.body.utf8), response)
    }

    /// API des CRM
    func send(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String
    ) async throws -> (HTTPResponse, HTTPBody?) {
        let parts = (request.path ?? "").split(separator: "?", maxSplits: 1).map(String.init)
        let path = parts.first ?? ""
        let query = parts.count > 1 ? URLComponents(string: "?" + parts[1])?.queryItems : nil
        var content = ""
        if let body {
            content = try await String(collecting: body, upTo: 1_000_000)
        }
        let reply = try respond(
            to: Request(
                method: request.method.rawValue,
                path: baseURL.path + path,
                query: Self.fields(query),
                form: [:],
                authorization: request.headerFields[.authorization],
                body: content
            ))
        let contentType = reply.status >= 400 ? "application/problem+json" : "application/json"
        return (
            HTTPResponse(status: .init(code: reply.status), headerFields: [.contentType: contentType]),
            HTTPBody(reply.body)
        )
    }

    static func fields(_ items: [URLQueryItem]?) -> [String: String] {
        Dictionary((items ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { _, last in last })
    }
}

/// Ablage der Anmeldung im Arbeitsspeicher.
final class MemoryStore: SessionStore, @unchecked Sendable {
    private let lock = NSLock()
    private var stored: StoredSession?
    private var locked = false

    /// Wie der Schlüsselbund bei gesperrtem iPhone: Lesen scheitert.
    func setDeviceLocked(_ value: Bool) {
        lock.withLock { locked = value }
    }

    func load() throws -> StoredSession? {
        try lock.withLock {
            if locked { throw KeychainError(status: errSecInteractionNotAllowed) }
            return stored
        }
    }

    func save(_ session: StoredSession) throws {
        lock.withLock { stored = session }
    }

    func delete() throws {
        lock.withLock { stored = nil }
    }
}

/// Uhr, die nur auf Zuruf weitergeht.
final class TestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var current = Date(timeIntervalSince1970: 1_800_000_000)

    var now: Date {
        lock.withLock { current }
    }

    func advance(by seconds: TimeInterval) {
        lock.withLock { current = current.addingTimeInterval(seconds) }
    }
}

/// Merkt sich, ob etwas aufgerufen wurde.
final class Flag: @unchecked Sendable {
    private let lock = NSLock()
    private var raised = false

    var isRaised: Bool {
        lock.withLock { raised }
    }

    func raise() {
        lock.withLock { raised = true }
    }
}

/// Erfundene Antworten des Login-Diensts und der API.
enum Fixtures {
    static let host = "crm.firma.example"
    static let address = ServerAddress(host)!
    static let issuer = "https://crm.firma.example/auth/realms/kanalcrm"
    static let discoveryPath = "/auth/realms/kanalcrm/.well-known/openid-configuration"
    static let tokenPath = "/auth/realms/kanalcrm/protocol/openid-connect/token"
    static let logoutPath = "/auth/realms/kanalcrm/protocol/openid-connect/logout"

    static func discovery(issuer: String = Fixtures.issuer) -> String {
        """
        {"issuer":"\(issuer)",\
        "authorization_endpoint":"\(Self.issuer)/protocol/openid-connect/auth",\
        "token_endpoint":"\(Self.issuer)/protocol/openid-connect/token",\
        "end_session_endpoint":"\(Self.issuer)/protocol/openid-connect/logout"}
        """
    }

    static var endpoints: OIDCEndpoints {
        try! JSONDecoder().decode(OIDCEndpoints.self, from: Data(discovery().utf8))
    }

    static func tokens(_ accessToken: String, refreshToken: String? = "refresh-1", expiresIn: Int = 300) -> String {
        let refresh = refreshToken.map { #","refresh_token":"\#($0)""# } ?? ""
        return #"{"access_token":"\#(accessToken)","token_type":"Bearer","expires_in":\#(expiresIn)\#(refresh),"id_token":"id-1"}"#
    }

    static func me(roles: [String]) -> String {
        let list = roles.map { "\"\($0)\"" }.joined(separator: ",")
        return #"{"subject":"0f8c2a1e-0000-4000-8000-000000000001","username":"techniker1","name":"Erika Muster","email":"erika.muster@example.test","roles":[\#(list)]}"#
    }

    static func storedSession(
        host: String = host,
        accessToken: String = "access-0",
        expiresAt: Date,
        account: Account? = nil
    ) -> StoredSession {
        StoredSession(
            host: host,
            tokens: TokenSet(accessToken: accessToken, refreshToken: "refresh-0", idToken: nil, expiresAt: expiresAt),
            account: account
        )
    }
}
