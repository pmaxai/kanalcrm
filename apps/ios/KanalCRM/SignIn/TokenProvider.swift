import Foundation

/// Hält die Tokens der laufenden Anmeldung und erneuert das Zugriffstoken, bevor es abläuft.
/// Gleichzeitige Aufrufe teilen sich eine Erneuerung. Lehnt der Login-Dienst den Refresh-Token ab,
/// löscht der Provider die Anmeldung und meldet das über `onExpired`.
actor TokenProvider {
    private var session: StoredSession
    private let store: any SessionStore
    private let oidc: OIDCClient
    private var endpoints: OIDCEndpoints?
    private var refreshing: Task<TokenSet, any Error>?
    private let onExpired: @Sendable () async -> Void

    init(
        session: StoredSession,
        store: any SessionStore,
        oidc: OIDCClient,
        endpoints: OIDCEndpoints? = nil,
        onExpired: @escaping @Sendable () async -> Void
    ) {
        self.session = session
        self.store = store
        self.oidc = oidc
        self.endpoints = endpoints
        self.onExpired = onExpired
    }

    var current: StoredSession {
        session
    }

    /// Ein Zugriffstoken, das noch mindestens eine Minute gilt.
    func accessToken(forceRefresh: Bool = false) async throws -> String {
        if !forceRefresh, session.tokens.isUsable(at: oidc.now()) {
            return session.tokens.accessToken
        }
        return try await refreshedTokens().accessToken
    }

    /// Merkt sich den letzten Stand von `GET /api/me`.
    func update(account: Account) throws {
        session.account = account
        try store.save(session)
    }

    /// Beendet die Anmeldung im Login-Dienst. Ohne Netz bleibt nur das lokale Löschen.
    func endSession() async {
        guard let endpoints = try? await discoveredEndpoints() else { return }
        try? await oidc.endSession(session.tokens, endpoints: endpoints)
    }

    private func discoveredEndpoints() async throws -> OIDCEndpoints {
        if let endpoints { return endpoints }
        let discovered = try await oidc.discover()
        endpoints = discovered
        return discovered
    }

    private func refreshedTokens() async throws -> TokenSet {
        if let refreshing {
            return try await refreshing.value
        }
        let tokens = session.tokens
        let oidc = oidc
        let task = Task {
            let endpoints = try await self.discoveredEndpoints()
            return try await oidc.refresh(tokens, endpoints: endpoints)
        }
        refreshing = task
        defer { refreshing = nil }
        do {
            let refreshed = try await task.value
            session.tokens = refreshed
            try store.save(session)
            return refreshed
        } catch AuthError.sessionExpired {
            try? store.delete()
            await onExpired()
            throw AuthError.sessionExpired
        }
    }
}
