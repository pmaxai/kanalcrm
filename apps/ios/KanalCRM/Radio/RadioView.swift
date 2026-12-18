import SwiftUI

/// Reiter „Funk“: Funk ein- und ausschalten, Kanal wählen und sprechen (ADR 0027, 0029).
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
                        "Ist der Funk an, weckt dich das iPhone, sobald jemand in der Zentrale, in deinem Team oder direkt mit dir spricht, auch gesperrt. Antworten kannst du hier oder auf dem Sperrbildschirm."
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
                        Picker("Sprechen in", selection: chosen) {
                            ForEach(radio.options, id: \.self) { option in
                                Text(label(for: option)).tag(option)
                            }
                        }
                        .disabled(radio.isTalking)
                    } footer: {
                        Text("Die Wahl gilt auch für die Sprechtaste auf dem Sperrbildschirm.")
                    }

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

    private var chosen: Binding<RadioTarget> {
        Binding(get: { radio.selected }, set: { radio.select($0) })
    }

    private func label(for option: RadioTarget) -> String {
        guard let person = radio.status?.people.first(where: { $0.target == option }) else {
            return option.name
        }
        if person.dispatcher {
            return "\(option.name) (Disposition)"
        }
        return person.reachable ? option.name : "\(option.name) (kein iPhone mit Funk)"
    }

    private var situation: String {
        if radio.isTalking {
            return "Du sprichst in \(radio.target.name). Loslassen, damit die anderen antworten können."
        }
        if let speaker = radio.speaker {
            return "Es spricht \(speaker) in \(radio.target.name)."
        }
        if radio.target != radio.selected {
            return "Die Sprechtaste antwortet gerade in \(radio.target.name), danach wieder in \(radio.selected.name)."
        }
        return "Taste halten und in \(radio.target.name) sprechen. Es spricht immer nur einer."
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
