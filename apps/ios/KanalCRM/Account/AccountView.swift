import SwiftUI

/// Angemeldeter Benutzer mit Rollen, Verbindung und Abmelden.
struct AccountView: View {
    /// Statusmeldungen, die noch nicht beim CRM sind; beim Abmelden gingen sie verloren.
    var pendingReports = 0

    @Environment(Session.self) private var session
    @Environment(RadioModel.self) private var radio
    @State private var confirmsSignOut = false
    @AppStorage(VideoSettings.cellularKey) private var videosOverCellular = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Angemeldet") {
                    if let account = session.account {
                        LabeledContent("Name", value: account.displayName)
                        LabeledContent("Benutzername", value: account.username)
                        LabeledContent("Rollen", value: rolesText(account))
                    } else if session.isOffline {
                        Text("Die Kontodaten kommen, sobald das CRM erreichbar ist.")
                    } else {
                        ProgressView()
                    }
                }

                if session.isOffline {
                    Section {
                        Label("Keine Verbindung zum CRM. Angezeigt wird der letzte Stand.", systemImage: "wifi.exclamationmark")
                            .foregroundStyle(.orange)
                    }
                }

                if let account = session.account, !account.isTechnician {
                    Section {
                        Label(
                            "Dein Konto ist für die App nicht freigeschaltet. Das Büro vergibt die Rolle Techniker im Admin-Portal.",
                            systemImage: "person.crop.circle.badge.exclamationmark"
                        )
                        .foregroundStyle(.orange)
                        Button("Erneut prüfen") {
                            Task { await session.loadAccount() }
                        }
                    }
                }

                if let message = session.message {
                    Section {
                        Text(message).foregroundStyle(.red)
                    }
                }

                Section {
                    Toggle("Videos auch über Mobilfunk hochladen", isOn: $videosOverCellular)
                } header: {
                    Text("Videos")
                } footer: {
                    Text(
                        "Sonst lädt die App Videos der Kanalkamera nur im WLAN hoch, auch im Hintergrund. Gilt für Videos, die danach zu laden beginnen."
                    )
                }

                Section {
                    NavigationLink("Verbindung") {
                        ConnectionView(check: .live(), addressEditable: false)
                    }
                }

                Section {
                    Button("Abmelden", role: .destructive) {
                        confirmsSignOut = true
                    }
                    .disabled(session.isBusy)
                }
            }
            .navigationTitle("Konto")
            .refreshable { await session.loadAccount() }
            .task { await session.loadAccount() }
            .confirmationDialog("Abmelden?", isPresented: $confirmsSignOut, titleVisibility: .visible) {
                Button("Abmelden", role: .destructive) {
                    // Laufende Hintergrund-Uploads enden mit der Anmeldung.
                    VideoTransfer.shared.cancelAll()
                    Task {
                        // Der Funk gehört zur Person; ohne Anmeldung weckt er dieses iPhone nicht mehr.
                        await radio.switchOff()
                        await session.signOut()
                    }
                }
            } message: {
                Text(signOutWarning)
            }
        }
    }

    private var signOutWarning: String {
        let base = "Die Anmeldung endet, der Funk geht aus, und alle Daten der App werden von diesem iPhone gelöscht."
        guard pendingReports > 0 else { return base }
        let lost =
            pendingReports == 1
            ? "Eine Meldung, Abrechnung, ein Bericht, Foto oder Video ist noch nicht beim CRM und geht verloren."
            : "\(pendingReports) Meldungen, Abrechnungen, Berichte, Fotos oder Videos sind noch nicht beim CRM und gehen verloren."
        return "\(lost) \(base)"
    }

    private func rolesText(_ account: Account) -> String {
        account.roles.isEmpty ? "keine" : account.roles.map(\.label).joined(separator: ", ")
    }
}
