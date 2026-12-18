import SwiftUI

/// Reiter „Funk“: Funk ein- und ausschalten und mit der Zentrale sprechen (ADR 0027).
struct RadioView: View {
    @Environment(RadioModel.self) private var radio
    @State private var pressing = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Toggle("Funk", isOn: switchedOn)
                        .disabled(radio.state == .switchingOn || radio.state == .switchingOff)
                } footer: {
                    Text(
                        "Ist der Funk an, weckt dich das iPhone, sobald jemand im Kanal Zentrale spricht, auch gesperrt. Antworten kannst du hier oder auf dem Sperrbildschirm."
                    )
                }

                if let message = radio.message {
                    Section {
                        Label(message, systemImage: "exclamationmark.triangle")
                            .foregroundStyle(.red)
                    }
                }

                if radio.state == .on {
                    Section {
                        talkButton
                    } footer: {
                        Text(situation)
                    }
                }

                if let status = radio.status {
                    Section("Erreichbar im Kanal Zentrale") {
                        if !status.enabled {
                            Text("Der Funk ist im CRM noch nicht eingerichtet.")
                                .foregroundStyle(.secondary)
                        } else if status.listeners.isEmpty {
                            Text("Gerade niemand mit iPhone.")
                                .foregroundStyle(.secondary)
                        } else {
                            ForEach(status.listeners, id: \.self) { name in
                                Label(name, systemImage: "iphone.radiowaves.left.and.right")
                            }
                        }
                        if status.enabled, !status.pushEnabled {
                            Text("Das CRM kann iPhones noch nicht wecken; du hörst nur, solange KanalMax offen ist.")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .navigationTitle("Funk")
            .refreshable { await radio.refresh() }
            .task { await radio.refresh() }
        }
    }

    private var switchedOn: Binding<Bool> {
        Binding(
            get: { radio.state == .on || radio.state == .switchingOn },
            set: { isOn in
                Task {
                    if isOn {
                        await radio.switchOn()
                    } else {
                        await radio.switchOff()
                    }
                }
            })
    }

    private var situation: String {
        if radio.isTalking {
            return "Du sprichst. Loslassen, damit die anderen antworten können."
        }
        if let speaker = radio.speaker {
            return "Es spricht \(speaker)."
        }
        return "Taste halten und sprechen. Es spricht immer nur einer."
    }

    /// Halten zum Sprechen, wie beim Funkgerät.
    private var talkButton: some View {
        Label(radio.isTalking ? "Du sprichst" : "Zum Sprechen halten", systemImage: "mic.fill")
            .font(.headline)
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, minHeight: 120)
            .background(radio.isTalking ? Color.red : Color.accentColor, in: .rect(cornerRadius: 16))
            .opacity(radio.speaker == nil ? 1 : 0.4)
            .contentShape(.rect)
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { _ in
                        guard !pressing else { return }
                        pressing = true
                        radio.beginTalking()
                    }
                    .onEnded { _ in
                        pressing = false
                        radio.endTalking()
                    }
            )
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Sprechtaste")
            .accessibilityValue(radio.isTalking ? "Du sprichst" : "")
            .accessibilityAddTraits(.isButton)
            .accessibilityAction {
                if radio.isTalking {
                    radio.endTalking()
                } else {
                    radio.beginTalking()
                }
            }
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
    }
}
