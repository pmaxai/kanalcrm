import Foundation
import Testing

@testable import KanalCRM

struct PKCETests {
    @Test func matchesTheExampleFromRFC7636() {
        let pkce = PKCE(verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
        #expect(pkce.challenge == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    }

    @Test func generatesLongRandomVerifiers() {
        let first = PKCE.generate()
        let second = PKCE.generate()
        #expect(first.verifier.count == 43)
        #expect(first.verifier.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") })
        #expect(first.verifier != second.verifier)
    }
}

struct OIDCClientTests {
    let server = FakeServer()
    let clock = TestClock()

    var client: OIDCClient {
        OIDCClient(address: Fixtures.address, http: server, now: { [clock] in clock.now })
    }

    @Test func discoverReadsTheEndpoints() async throws {
        server.on("GET", Fixtures.discoveryPath) { _ in (200, Fixtures.discovery()) }
        let endpoints = try await client.discover()
        #expect(endpoints == Fixtures.endpoints)
        #expect(endpoints.token.absoluteString == "\(Fixtures.issuer)/protocol/openid-connect/token")
    }

    @Test func discoverRejectsAForeignIssuer() async {
        server.on("GET", Fixtures.discoveryPath) { _ in
            (200, Fixtures.discovery(issuer: "https://login.fremd.example/realms/kanalcrm"))
        }
        await #expect(throws: AuthError.invalidResponse) { try await client.discover() }
    }

    @Test func discoverReportsAMissingConnection() async {
        server.failAll(with: .cannotConnectToHost)
        await #expect(throws: AuthError.unreachable) { try await client.discover() }
    }

    @Test func discoverReportsAnUntrustedCertificate() async {
        server.failAll(with: .serverCertificateUntrusted)
        await #expect(throws: AuthError.untrustedCertificate) { try await client.discover() }
    }

    @Test func authorizationURLCarriesClientPKCEAndState() throws {
        let pkce = PKCE(verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
        let url = try client.authorizationURL(endpoints: Fixtures.endpoints, pkce: pkce, state: "zustand-1")
        #expect(url.absoluteString.hasPrefix("\(Fixtures.issuer)/protocol/openid-connect/auth?"))
        let query = FakeServer.fields(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems)
        #expect(query["client_id"] == "crm-app")
        #expect(query["response_type"] == "code")
        #expect(query["redirect_uri"] == "com.antalyse.kanalcrm:/oauth/callback")
        #expect(query["scope"] == "openid offline_access")
        #expect(query["state"] == "zustand-1")
        #expect(query["code_challenge"] == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
        #expect(query["code_challenge_method"] == "S256")
    }

    @Test func callbackGivesTheCode() throws {
        let callback = try #require(URL(string: "com.antalyse.kanalcrm:/oauth/callback?state=s1&session_state=x&code=code-1"))
        #expect(try OIDCClient.authorizationCode(from: callback, expectedState: "s1") == "code-1")
    }

    @Test func callbackWithAnotherStateIsRejected() throws {
        let callback = try #require(URL(string: "com.antalyse.kanalcrm:/oauth/callback?state=fremd&code=code-1"))
        #expect(throws: AuthError.stateMismatch) {
            try OIDCClient.authorizationCode(from: callback, expectedState: "s1")
        }
    }

    @Test func callbackWithAnErrorShowsTheReason() throws {
        let callback = try #require(
            URL(string: "com.antalyse.kanalcrm:/oauth/callback?state=s1&error=access_denied&error_description=Abgelehnt"))
        #expect(throws: AuthError.rejected("Abgelehnt")) {
            try OIDCClient.authorizationCode(from: callback, expectedState: "s1")
        }
    }

    @Test func callbackWithoutCodeIsInvalid() throws {
        let callback = try #require(URL(string: "com.antalyse.kanalcrm:/oauth/callback?state=s1"))
        #expect(throws: AuthError.invalidResponse) {
            try OIDCClient.authorizationCode(from: callback, expectedState: "s1")
        }
    }

    @Test func exchangeSendsCodeAndVerifier() async throws {
        server.on("POST", Fixtures.tokenPath) { _ in (200, Fixtures.tokens("access-1")) }
        let pkce = PKCE.generate()
        let tokens = try await client.exchange(code: "code-1", pkce: pkce, endpoints: Fixtures.endpoints)

        #expect(
            tokens
                == TokenSet(
                    accessToken: "access-1", refreshToken: "refresh-1", idToken: "id-1",
                    expiresAt: clock.now.addingTimeInterval(300)))
        let form = try #require(server.requests("POST", Fixtures.tokenPath).first).form
        #expect(form["grant_type"] == "authorization_code")
        #expect(form["client_id"] == "crm-app")
        #expect(form["code"] == "code-1")
        #expect(form["code_verifier"] == pkce.verifier)
        #expect(form["redirect_uri"] == "com.antalyse.kanalcrm:/oauth/callback")
    }

    @Test func rejectedExchangeShowsTheReason() async {
        server.on("POST", Fixtures.tokenPath) { _ in
            (400, #"{"error":"invalid_grant","error_description":"Code not valid"}"#)
        }
        await #expect(throws: AuthError.rejected("Code not valid")) {
            try await client.exchange(code: "alt", pkce: .generate(), endpoints: Fixtures.endpoints)
        }
    }

    @Test func refreshKeepsTheRefreshTokenWhenNoNewOneComes() async throws {
        server.on("POST", Fixtures.tokenPath) { _ in (200, Fixtures.tokens("access-2", refreshToken: nil)) }
        let old = TokenSet(accessToken: "access-1", refreshToken: "refresh-1", idToken: "id-1", expiresAt: clock.now)
        let tokens = try await client.refresh(old, endpoints: Fixtures.endpoints)
        #expect(tokens.accessToken == "access-2")
        #expect(tokens.refreshToken == "refresh-1")

        let form = try #require(server.requests("POST", Fixtures.tokenPath).first).form
        #expect(form["grant_type"] == "refresh_token")
        #expect(form["refresh_token"] == "refresh-1")
        #expect(form["client_id"] == "crm-app")
    }

    @Test func rejectedRefreshMeansTheSessionExpired() async {
        server.on("POST", Fixtures.tokenPath) { _ in
            (400, #"{"error":"invalid_grant","error_description":"Offline user session not found"}"#)
        }
        let old = TokenSet(accessToken: "access-1", refreshToken: "refresh-1", idToken: nil, expiresAt: clock.now)
        await #expect(throws: AuthError.sessionExpired) {
            try await client.refresh(old, endpoints: Fixtures.endpoints)
        }
    }

    @Test func endSessionSendsTheRefreshToken() async throws {
        server.on("POST", Fixtures.logoutPath) { _ in (204, "") }
        let tokens = TokenSet(accessToken: "access-1", refreshToken: "refresh-1", idToken: nil, expiresAt: clock.now)
        try await client.endSession(tokens, endpoints: Fixtures.endpoints)
        let form = try #require(server.requests("POST", Fixtures.logoutPath).first).form
        #expect(form == ["client_id": "crm-app", "refresh_token": "refresh-1"])
    }

    @Test func formValuesAreEscaped() {
        #expect(OIDCClient.formEncoded(["b": "a b&c=d", "a": "x/y+z"]) == "a=x%2Fy%2Bz&b=a%20b%26c%3Dd")
    }
}
