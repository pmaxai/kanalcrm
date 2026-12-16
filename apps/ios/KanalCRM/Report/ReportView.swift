import SwiftUI

/// Bericht im Einsatz: wo, Symptome, Ursache, Maßnahmen und Ergebnis, mit Auswahl und Textbausteinen
/// aus dem CRM, auch ohne Netz. Gespeichert wird in den Ausgang; von dort geht der Bericht zum CRM.
/// Beim Abschließen (`completing`) geht es danach mit der Abrechnung weiter.
struct ReportView: View {
    let visit: Visit
    let model: VisitsModel
    let completing: Bool
    /// Nach dem Speichern, etwa um beim Abschließen die Abrechnung zu öffnen.
    let onSaved: () -> Void

    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var form: ReportForm
    @State private var problems: [ReportForm.Field: String] = [:]

    init(visit: Visit, model: VisitsModel, completing: Bool = false, onSaved: @escaping () -> Void = {}) {
        self.visit = visit
        self.model = model
        self.completing = completing
        self.onSaved = onSaved
        _form = State(initialValue: ReportForm(facts: model.reportFacts(for: visit)))
    }

    private var catalog: ReportCatalog {
        model.reportCatalog
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Wo liegt der Schaden?", selection: $form.side) {
                        Text("Bitte wählen").tag(ReportSide?.none)
                        ForEach(ReportSide.allCases) { side in
                            Text(side.label).tag(ReportSide?.some(side))
                        }
                    }
                    problem(.side)
                    TextField("Symptome", text: $form.symptoms, axis: .vertical)
                    snippets(catalog.symptomSnippets) { form.symptoms = ReportForm.append($0, to: form.symptoms) }
                } header: {
                    Text("Schadensbild")
                } footer: {
                    Text("Bereich laut Auftrag: \(visit.problemAreaLabel)")
                }

                Section {
                    ForEach(options(catalog.causes, chosen: form.causes), id: \.self) { option in
                        Toggle(option, isOn: choice(option, in: \.causes))
                    }
                    TextField("Ursache in eigenen Worten", text: $form.causeNote, axis: .vertical)
                    problem(.causes)
                } header: {
                    Text("Ursache")
                }

                Section {
                    ForEach(options(catalog.methods, chosen: form.methods), id: \.self) { option in
                        Toggle(option, isOn: choice(option, in: \.methods))
                    }
                    TextField("Maßnahmen", text: $form.measures, axis: .vertical)
                    snippets(catalog.measureSnippets) { form.measures = ReportForm.append($0, to: form.measures) }
                    problem(.measures)
                } header: {
                    Text("Maßnahmen und Verfahren")
                }

                Section {
                    Picker("Ergebnis", selection: $form.result) {
                        Text("Bitte wählen").tag(ReportResult?.none)
                        ForEach(ReportResult.allCases) { result in
                            Text(result.label).tag(ReportResult?.some(result))
                        }
                    }
                    problem(.result)
                    if let result = form.result, result != .resolved {
                        TextField(
                            result == .recommendation ? "Empfehlung" : "Was ist offen?",
                            text: $form.resultNote, axis: .vertical)
                        snippets(catalog.resultSnippets) {
                            form.resultNote = ReportForm.append($0, to: form.resultNote)
                        }
                        problem(.resultNote)
                    }
                } header: {
                    Text("Ergebnis")
                } footer: {
                    if completing {
                        Text("Danach erfasst du die Abrechnung und schließt ab.")
                    }
                }
            }
            .navigationTitle("Bericht")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Abbrechen") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(completing ? "Weiter" : "Speichern") { save() }
                }
            }
        }
    }

    /// Die Auswahl aus dem CRM, dazu schon Gewähltes, das dort nicht mehr steht.
    private func options(_ catalog: [String], chosen: [String]) -> [String] {
        catalog + chosen.filter { !catalog.contains($0) }
    }

    private func choice(_ option: String, in list: WritableKeyPath<ReportForm, [String]>) -> Binding<Bool> {
        Binding(
            get: { form[keyPath: list].contains(option) },
            set: { isOn in
                if isOn {
                    if !form[keyPath: list].contains(option) { form[keyPath: list].append(option) }
                } else {
                    form[keyPath: list].removeAll { $0 == option }
                }
            }
        )
    }

    @ViewBuilder private func snippets(_ texts: [String], pick: @escaping (String) -> Void) -> some View {
        if !texts.isEmpty {
            Menu("Textbaustein einfügen", systemImage: "text.badge.plus") {
                ForEach(texts, id: \.self) { text in
                    Button(text) { pick(text) }
                }
            }
        }
    }

    @ViewBuilder private func problem(_ field: ReportForm.Field) -> some View {
        if let text = problems[field] {
            Text(text)
                .font(.footnote)
                .foregroundStyle(.red)
        }
    }

    private func save() {
        let result = form.validated()
        problems = result.problems
        guard let facts = result.facts else { return }
        let current = visit
        Task {
            await model.recordReport(facts, for: current, using: session.apiClient())
        }
        onSaved()
        dismiss()
    }
}
