import Foundation
import KanalAPI

/// Hängt an jede Anfrage an die API das Zugriffstoken. Antwortet die API mit 401, erneuert die
/// Middleware das Token einmal und wiederholt die Anfrage, sofern sie keinen Inhalt mitschickt.
struct AuthenticationMiddleware: ClientMiddleware {
    let tokens: TokenProvider

    func intercept(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String,
        next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
    ) async throws -> (HTTPResponse, HTTPBody?) {
        var request = request
        let token = try await tokens.accessToken()
        request.headerFields[.authorization] = "Bearer \(token)"
        let (response, responseBody) = try await next(request, body, baseURL)
        guard response.status == .unauthorized, body == nil else {
            return (response, responseBody)
        }
        let renewed = try await tokens.accessToken(forceRefresh: true)
        request.headerFields[.authorization] = "Bearer \(renewed)"
        return try await next(request, nil, baseURL)
    }
}
