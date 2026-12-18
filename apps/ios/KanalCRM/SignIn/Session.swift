import Foundation
import KanalAPI
import Observation

/// Alles, was zwischen Öffnen des Anmeldefensters und Rücksprung in die App gebraucht wird.
struct SignInRequest: Sendable {
    let address: ServerAddress
    let url: URL
    let state: String
    let pkce: PKCE
    let endpoints: OIDCEndpoints
}

/// Anmeldung des Benutzers: anmelden, beim Start wiederherstellen, Konto laden, abmelden.
@MainActor
@Observable
final class Session {
    enum State: Equatable {
        case signedOut
        case signedIn
    }

    /// Merkt sich, dass die App seit der Installation schon einmal lief. Der Schlüsselbund
    /// überlebt eine Neuinstallation, eine alte Anmeldung soll das nicht.
    static let installMarkerKey = "sessionInstallMarker"

    private(set) var state: State = .signedOut
    private(set) var account: Account?
    private(set) var isBusy = false
    /// Das CRM war beim letzten Laden des Kontos nicht erreichbar.
    private(set) var isOffline = false
    /// Meldung für den Benutzer, z. B. warum die Anmeldung nicht geklappt hat.
    private(set) var message: String?

    private let store: any SessionStore
    private let http: any HTTPSending
    private let transport: any ClientTransport
    private let localData: LocalData
    private let defaults: UserDefaults
    private let now: @Sendable () -> Date
    @ObservationIgnored private var tokens: TokenProvider?
    @ObservationIgnored private var address: ServerAddress?
    /// Der Schlüsselbund war beim Start gesperrt.
    @ObservationIgnored private var waitsForUnlock = false

    init(
        store: any SessionStore,
        http: any HTTPSending,
        transport: any ClientTransport,
        localData: LocalData,
        defaults: UserDefaults,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.store = store
        self.http = http
        self.transport = transport
        self.localData = localData
        self.defaults = defaults
        self.now = now
    }

    static func live() -> Session {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 15
        let urlSession = URLSession(configuration: configuration)
        return Session(
            store: KeychainSessionStore(),
            http: urlSession,
            transport: URLSessionTransport(configuration: .init(session: urlSession)),
            localData: .live,
            defaults: .standard
        )
    }

    var isSignedIn: Bool {
        state == .signedIn
    }

    /// Übernimmt beim Start die gespeicherte Anmeldung, wenn sie zur Adresse des CRM passt.
    func restore(address: ServerAddress?) {
        let stored: StoredSession?
        do {
            stored = try store.load()
        } catch let error as KeychainError where error.isDeviceLocked {
            // Der Funk weckt die App auch bei gesperrtem iPhone; die Anmeldung kommt nach dem Entsperren.
            waitsForUnlock = true
            return
        } catch {
            stored = nil
        }
        waitsForUnlock = false
        if !defaults.bool(forKey: Self.installMarkerKey) {
            try? store.delete()
            defaults.set(true, forKey: Self.installMarkerKey)
            return
        }
        guard let stored else { return }
        guard let address, stored.host == address.host else {
            try? store.delete()
            return
        }
        start(stored, address: address, endpoints: nil)
    }

    /// Holt die Anmeldung nach, wenn die App bei gesperrtem iPhone gestartet ist.
    func deviceUnlocked(address: ServerAddress?) {
        guard waitsForUnlock, !isSignedIn else { return }
        restore(address: address)
    }

    /// Ändert sich die Adresse des CRM, gehört die Anmeldung zum alten Server und wird verworfen.
    func addressChanged(to address: ServerAddress?) {
        guard isSignedIn, address?.host != self.address?.host else { return }
        clearLocally(message: "Die Adresse des CRM hat sich geändert. Bitte neu anmelden.")
    }

    /// Erster Schritt: Adresse für das Anmeldefenster.
    func prepareSignIn(address: ServerAddress) async -> SignInRequest? {
        isBusy = true
        message = nil
        let oidc = OIDCClient(address: address, http: http, now: now)
        do {
            let endpoints = try await oidc.discover()
            let pkce = PKCE.generate()
            let state = PKCE.randomString(byteCount: 16)
            let url = try oidc.authorizationURL(endpoints: endpoints, pkce: pkce, state: state)
            return SignInRequest(address: address, url: url, state: state, pkce: pkce, endpoints: endpoints)
        } catch {
            fail(error)
            return nil
        }
    }

    /// Zweiter Schritt: Rücksprung aus dem Anmeldefenster gegen Tokens tauschen.
    func completeSignIn(_ request: SignInRequest, callback: URL) async -> Bool {
        do {
            let code = try OIDCClient.authorizationCode(from: callback, expectedState: request.state)
            let oidc = OIDCClient(address: request.address, http: http, now: now)
            let tokenSet = try await oidc.exchange(code: code, pkce: request.pkce, endpoints: request.endpoints)
            let stored = StoredSession(host: request.address.host, tokens: tokenSet, account: nil)
            try store.save(stored)
            start(stored, address: request.address, endpoints: request.endpoints)
        } catch {
            fail(error)
            return false
        }
        isBusy = false
        await loadAccount()
        return true
    }

    /// Anmeldung abgebrochen oder gescheitert.
    func fail(_ error: any Error) {
        isBusy = false
        guard let error = error as? AuthError else {
            message = "Die Anmeldung ist fehlgeschlagen."
            return
        }
        message = error == .cancelled ? nil : error.message
    }

    /// Lädt Name und Rollen. Ohne Netz bleibt der letzte Stand stehen.
    func loadAccount() async {
        guard let client = apiClient() else { return }
        do {
            switch try await client.getMe() {
            case .ok(let ok):
                let me = try ok.body.json
                let loaded = Account(
                    username: me.username,
                    name: me.name,
                    roles: me.roles.compactMap { Role(rawValue: $0.rawValue) }
                )
                account = loaded
                isOffline = false
                message = nil
                try? await tokens?.update(account: loaded)
            case .unauthorized:
                message = "Das CRM nimmt die Anmeldung nicht an. Bitte abmelden und neu anmelden."
            case .undocumented(let statusCode, _):
                message = "Unerwartete Antwort des CRM (Status \(statusCode))."
            }
        } catch {
            let cause = (error as? ClientError)?.underlyingError ?? error
            switch cause as? AuthError {
            case .sessionExpired?:
                // Die Anmeldung ist schon verworfen, die Meldung steht.
                break
            case .unreachable?, .untrustedCertificate?:
                isOffline = true
            default:
                if cause is URLError {
                    isOffline = true
                } else {
                    message = "Das Konto ließ sich nicht laden."
                }
            }
        }
    }

    /// Beendet die Anmeldung im Login-Dienst und löscht alles, was die App auf dem Gerät hat.
    func signOut() async {
        isBusy = true
        await tokens?.endSession()
        clearLocally(message: nil)
        isBusy = false
    }

    /// Adresse der API, etwa für Hintergrund-Uploads mit Ticket.
    var apiURL: URL? {
        address?.apiURL
    }

    /// Das CRM der Anmeldung, etwa für den Funk.
    var host: String? {
        address?.host
    }

    /// Client für die API mit dem Zugriffstoken der Anmeldung.
    func apiClient() -> Client? {
        guard let tokens, let address else { return nil }
        return Client(
            apiURL: address.apiURL,
            transport: transport,
            middlewares: [AuthenticationMiddleware(tokens: tokens)]
        )
    }

    private func start(_ stored: StoredSession, address: ServerAddress, endpoints: OIDCEndpoints?) {
        let oidc = OIDCClient(address: address, http: http, now: now)
        tokens = TokenProvider(session: stored, store: store, oidc: oidc, endpoints: endpoints) { [weak self] in
            await self?.expire()
        }
        self.address = address
        account = stored.account
        isOffline = false
        state = .signedIn
    }

    private func expire() {
        clearLocally(message: AuthError.sessionExpired.message)
    }

    private func clearLocally(message: String?) {
        try? store.delete()
        localData.eraseAll()
        tokens = nil
        address = nil
        account = nil
        isOffline = false
        state = .signedOut
        self.message = message
    }
}
