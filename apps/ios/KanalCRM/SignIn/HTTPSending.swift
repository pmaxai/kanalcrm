import Foundation

/// Schickt eine HTTP-Anfrage an den Login-Dienst; in Tests ersetzt durch eine Attrappe.
/// Die API des CRM erreicht die App dagegen über den erzeugten Client.
protocol HTTPSending: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

extension URLSession: HTTPSending {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw URLError(.badServerResponse)
        }
        return (data, http)
    }
}
