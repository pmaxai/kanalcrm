import SwiftUI

/// Adresse des CRM festlegen und prüfen, ob die App es erreicht. Steht in einem `NavigationStack`.
struct ConnectionView: View {
    let check: ConnectionCheck
    /// Angemeldet ist die Adresse fest; ändern geht erst nach dem Abmelden.
    var addressEditable = true

    @Environment(ServerSettings.self) private var settings
    @State private var input = ""
    @State private var inputIsInvalid = false
    @State private var isChecking = false
    @State private var status: ConnectionStatus?

    var body: some View {
        Form {
            addressSection
            checkSection
            Section("App") {
                LabeledContent("Version", value: AppVersion.current)
            }
        }
        .navigationTitle("Verbindung")
        .onAppear {
            if input.isEmpty, let entered = settings.enteredAddress {
                input = entered.host
            }
        }
    }

    private var addressSection: some View {
        Section {
            if let fixed = settings.managedAddress ?? (addressEditable ? nil : settings.address) {
                LabeledContent("Adresse", value: fixed.host)
            } else {
                TextField("Hostname des CRM", text: $input)
                    .keyboardType(.URL)
                    .textContentType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.go)
                    .onSubmit { startCheck() }
            }
        } header: {
            Text("Adresse des CRM")
        } footer: {
            if settings.isManaged {
                Text("Vorgegeben von der Geräteverwaltung.")
            } else if !addressEditable {
                Text("Zum Ändern der Adresse zuerst abmelden.")
            } else if settings.managedHostIsInvalid {
                Text("Die Adresse aus der Geräteverwaltung ist ungültig. Bitte dem Büro Bescheid geben.")
            } else {
                Text("Nur der Hostname, ohne https:// und ohne Pfad. Die App verbindet sich immer verschlüsselt.")
            }
        }
    }

    private var checkSection: some View {
        Section {
            Button {
                startCheck()
            } label: {
                HStack {
                    Text("Verbindung prüfen")
                    if isChecking {
                        Spacer()
                        ProgressView()
                    }
                }
            }
            .disabled(isChecking)

            if inputIsInvalid {
                Label("Bitte nur den Hostnamen eingeben.", systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(.orange)
            }
            if let status {
                ConnectionStatusRow(status: status)
            }
        }
    }

    private func startCheck() {
        let address: ServerAddress
        if let fixed = settings.managedAddress ?? (addressEditable ? nil : settings.address) {
            address = fixed
        } else if let entered = ServerAddress(input) {
            address = entered
            settings.enter(entered)
            input = entered.host
        } else {
            inputIsInvalid = true
            status = nil
            return
        }
        inputIsInvalid = false
        status = nil
        isChecking = true
        Task {
            status = await check.run(against: address)
            isChecking = false
        }
    }
}

/// Zeigt das Ergebnis der Verbindungsprüfung mit passendem Symbol.
struct ConnectionStatusRow: View {
    let status: ConnectionStatus

    var body: some View {
        Label {
            Text(status.message)
        } icon: {
            Image(systemName: symbol)
                .foregroundStyle(tint)
        }
        .accessibilityElement(children: .combine)
    }

    private var symbol: String {
        switch status {
        case .connected: "checkmark.circle.fill"
        case .degraded: "exclamationmark.triangle.fill"
        case .unreachable: "wifi.exclamationmark"
        case .untrustedCertificate: "lock.trianglebadge.exclamationmark.fill"
        case .unexpected: "questionmark.circle.fill"
        }
    }

    private var tint: Color {
        switch status {
        case .connected: .green
        case .degraded: .orange
        case .unreachable, .untrustedCertificate, .unexpected: .red
        }
    }
}

/// Version und Build-Nummer aus dem App-Bundle, z. B. „0.1.0 (42.1)“.
enum AppVersion {
    static var current: String {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "?"
        let build = info?["CFBundleVersion"] as? String ?? "?"
        return "\(version) (\(build))"
    }
}

#Preview {
    NavigationStack {
        ConnectionView(check: .live())
    }
    .environment(ServerSettings())
}
