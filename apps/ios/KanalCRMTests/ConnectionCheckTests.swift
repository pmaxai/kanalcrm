import Foundation
import KanalAPI
import Testing

@testable import KanalCRM

/// Ersetzt das Netz: merkt sich die Anfrage und antwortet wie vorgegeben.
private final class StubTransport: ClientTransport, @unchecked Sendable {
    private let lock = NSLock()
    private let respond: @Sendable () throws -> (HTTPResponse, HTTPBody?)
    private var requests: [(path: String?, method: HTTPRequest.Method, baseURL: URL)] = []

    init(_ respond: @escaping @Sendable () throws -> (HTTPResponse, HTTPBody?)) {
        self.respond = respond
    }

    static func json(_ status: HTTPResponse.Status, _ body: String) -> StubTransport {
        StubTransport {
            (HTTPResponse(status: status, headerFields: [.contentType: "application/json"]), HTTPBody(body))
        }
    }

    static func failing(_ code: URLError.Code) -> StubTransport {
        StubTransport { throw URLError(code) }
    }

    var lastRequest: (path: String?, method: HTTPRequest.Method, baseURL: URL)? {
        lock.withLock { requests.last }
    }

    func send(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String
    ) async throws -> (HTTPResponse, HTTPBody?) {
        lock.withLock { requests.append((request.path, request.method, baseURL)) }
        return try respond()
    }
}

struct ConnectionCheckTests {
    private let address = ServerAddress("crm.firma.example")!

    @Test func reportsAHealthyServer() async {
        let transport = StubTransport.json(.ok, #"{"status":"ok"}"#)
        let status = await ConnectionCheck(transport: transport).run(against: address)
        #expect(status == .connected)

        let request = transport.lastRequest
        #expect(request?.method == .get)
        #expect(request?.baseURL.absoluteString == "https://crm.firma.example/api")
        #expect(request?.path == "/health")
    }

    @Test func reportsADegradedServer() async {
        let transport = StubTransport.json(.serviceUnavailable, #"{"status":"degraded"}"#)
        #expect(await ConnectionCheck(transport: transport).run(against: address) == .degraded)
    }

    @Test func reportsAnUnexpectedStatus() async {
        let transport = StubTransport.json(.internalServerError, #"{"title":"Fehler"}"#)
        #expect(await ConnectionCheck(transport: transport).run(against: address) == .unexpected("Status 500"))
    }

    @Test func reportsAnUnreadableAnswer() async {
        let transport = StubTransport {
            (HTTPResponse(status: .ok, headerFields: [.contentType: "text/html"]), HTTPBody("<html></html>"))
        }
        let status = await ConnectionCheck(transport: transport).run(against: address)
        #expect(status == .unexpected("Die Antwort des Servers ist nicht lesbar."))
    }

    @Test(arguments: [
        URLError.Code.cannotFindHost, .cannotConnectToHost, .timedOut, .notConnectedToInternet,
        .networkConnectionLost,
    ])
    func reportsAMissingConnection(code: URLError.Code) async {
        let status = await ConnectionCheck(transport: StubTransport.failing(code)).run(against: address)
        #expect(status == .unreachable)
        #expect(status.message.contains("VPN"))
    }

    @Test(arguments: [
        URLError.Code.serverCertificateUntrusted, .serverCertificateHasUnknownRoot,
        .serverCertificateHasBadDate, .secureConnectionFailed,
    ])
    func reportsAnUntrustedCertificate(code: URLError.Code) async {
        let status = await ConnectionCheck(transport: StubTransport.failing(code)).run(against: address)
        #expect(status == .untrustedCertificate)
        #expect(status.message.contains("Stammzertifikat"))
    }

    @Test func reportsOtherNetworkErrorsWithTheirCode() async {
        let status = await ConnectionCheck(transport: StubTransport.failing(.badServerResponse)).run(against: address)
        #expect(status == .unexpected("Netzwerkfehler -1011"))
    }
}
