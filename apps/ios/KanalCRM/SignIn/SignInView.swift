import AuthenticationServices
import SwiftUI

/// Anmeldung mit dem Firmenkonto im Anmeldefenster des Systems. Das Passwort sieht die App nie.
struct SignInView: View {
    @Environment(ServerSettings.self) private var settings
    @Environment(Session.self) private var session
    @Environment(AppLock.self) private var lock
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var showsConnection = false

    var body: some View {
        NavigationStack {
            VStack(spacing: 20) {
                Spacer()
                Image(systemName: "person.badge.key.fill")
                    .font(.system(size: 56))
                    .foregroundStyle(.tint)
                    .accessibilityHidden(true)
                Text("KanalMax")
                    .font(.largeTitle.bold())
                Text("Melde dich mit deinem Firmenkonto an.")
                    .foregroundStyle(.secondary)
                if let message = session.message {
                    Text(message)
                        .multilineTextAlignment(.center)
                        .foregroundStyle(.red)
                }
                Button {
                    Task { await signIn() }
                } label: {
                    Group {
                        if session.isBusy {
                            ProgressView()
                        } else {
                            Text("Anmelden")
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .disabled(settings.address == nil || session.isBusy)
                if settings.address == nil {
                    Text("Zuerst die Adresse des CRM festlegen.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button("Verbindung") {
                    showsConnection = true
                }
            }
            .padding()
            .sheet(isPresented: $showsConnection) {
                NavigationStack {
                    ConnectionView(check: .live())
                        .toolbar {
                            ToolbarItem(placement: .confirmationAction) {
                                Button("Fertig") { showsConnection = false }
                            }
                        }
                }
            }
        }
    }

    private func signIn() async {
        guard let address = settings.address,
            let request = await session.prepareSignIn(address: address)
        else { return }
        do {
            let callback = try await webAuthenticationSession.authenticate(
                using: request.url,
                callback: .customScheme(OIDCClient.callbackScheme),
                preferredBrowserSession: .ephemeral,
                additionalHeaderFields: [:]
            )
            if await session.completeSignIn(request, callback: callback) {
                lock.unlockAfterSignIn()
            }
        } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
            session.fail(AuthError.cancelled)
        } catch {
            session.fail(error)
        }
    }
}
