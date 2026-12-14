import Foundation
import KanalAPI
import Testing

@testable import KanalCRM

struct TokenProviderTests {
    let server = FakeServer()
    let store = MemoryStore()
    let clock = TestClock()

    private func provider(
        expiresIn seconds: TimeInterval,
        onExpired: @escaping @Sendable () async -> Void = {}
    ) throws -> TokenProvider {
        let session = Fixtures.storedSession(expiresAt: clock.now.addingTimeInterval(seconds))
        try store.save(session)
        let oidc = OIDCClient(address: Fixtures.address, http: server, now: { [clock] in clock.now })
        return TokenProvider(
            session: session, store: store, oidc: oidc, endpoints: Fixtures.endpoints, onExpired: onExpired)
    }

    @Test func usableTokenNeedsNoRequest() async throws {
        let tokens = try provider(expiresIn: 300)
        #expect(try await tokens.accessToken() == "access-0")
        #expect(server.requests.isEmpty)
    }

    @Test func expiringTokenIsRenewedAndStored() async throws {
        server.on("POST", Fixtures.tokenPath) { _ in (200, Fixtures.tokens("access-1")) }
        let tokens = try provider(expiresIn: 30)

        #expect(try await tokens.accessToken() == "access-1")
        #expect(try store.load()?.tokens.accessToken == "access-1")
        #expect(try store.load()?.tokens.refreshToken == "refresh-1")
        let form = try #require(server.requests("POST", Fixtures.tokenPath).first).form
        #expect(form["refresh_token"] == "refresh-0")
    }

    @Test func concurrentCallersShareOneRenewal() async throws {
        server.on("POST", Fixtures.tokenPath) { _ in (200, Fixtures.tokens("access-1")) }
        let tokens = try provider(expiresIn: 0)

        async let first = tokens.accessToken()
        async let second = tokens.accessToken()
        async let third = tokens.accessToken()
        let results = try await [first, second, third]

        #expect(results == ["access-1", "access-1", "access-1"])
        #expect(server.requests("POST", Fixtures.tokenPath).count == 1)
    }

    @Test func forcedRenewalAsksEvenForAUsableToken() async throws {
        server.on("POST", Fixtures.tokenPath) { _ in (200, Fixtures.tokens("access-1")) }
        let tokens = try provider(expiresIn: 300)
        #expect(try await tokens.accessToken(forceRefresh: true) == "access-1")
    }

    @Test func rejectedRenewalEndsTheSession() async throws {
        server.on("POST", Fixtures.tokenPath) { _ in (400, #"{"error":"invalid_grant"}"#) }
        let expired = Flag()
        let tokens = try provider(expiresIn: 0) { expired.raise() }

        await #expect(throws: AuthError.sessionExpired) { try await tokens.accessToken() }
        #expect(try store.load() == nil)
        #expect(expired.isRaised)
    }

    @Test func missingNetworkKeepsTheSession() async throws {
        server.failAll(with: .notConnectedToInternet)
        let tokens = try provider(expiresIn: 0)

        await #expect(throws: AuthError.unreachable) { try await tokens.accessToken() }
        #expect(try store.load() != nil)
    }
}

struct AuthenticationMiddlewareTests {
    let server = FakeServer()
    let store = MemoryStore()
    let clock = TestClock()

    private func client() throws -> Client {
        let session = Fixtures.storedSession(expiresAt: clock.now.addingTimeInterval(300))
        try store.save(session)
        let oidc = OIDCClient(address: Fixtures.address, http: server, now: { [clock] in clock.now })
        let tokens = TokenProvider(
            session: session, store: store, oidc: oidc, endpoints: Fixtures.endpoints, onExpired: {})
        return Client(
            apiURL: Fixtures.address.apiURL, transport: server,
            middlewares: [AuthenticationMiddleware(tokens: tokens)])
    }

    @Test func attachesTheAccessToken() async throws {
        server.on("GET", "/api/me") { _ in (200, Fixtures.me(roles: ["technician"])) }
        let response = try await client().getMe()
        #expect(try response.ok.body.json.username == "techniker1")
        #expect(server.requests("GET", "/api/me").map(\.authorization) == ["Bearer access-0"])
    }

    @Test func renewsTheTokenOnceAfterA401() async throws {
        server.on("POST", Fixtures.tokenPath) { _ in (200, Fixtures.tokens("access-1")) }
        server.on("GET", "/api/me") { request in
            request.authorization == "Bearer access-1"
                ? (200, Fixtures.me(roles: ["technician"]))
                : (401, #"{"type":"about:blank","title":"Nicht angemeldet","status":401}"#)
        }
        let response = try await client().getMe()
        #expect(try response.ok.body.json.username == "techniker1")
        #expect(server.requests("GET", "/api/me").map(\.authorization) == ["Bearer access-0", "Bearer access-1"])
    }
}
