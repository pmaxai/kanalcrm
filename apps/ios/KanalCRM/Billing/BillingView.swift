import SwiftUI

/// Abrechnung im Einsatz: Ergebnis, Arbeitszeit, Kilometer und freie Positionen, dazu Positionen und
/// Summe, auch ohne Netz. Gespeichert wird in den Ausgang; von dort geht die Abrechnung zum CRM.
/// Beim Abschließen (`completing`) endet die Arbeitszeit jetzt, und mit „Weiter“ folgt die Unterschrift
/// unter den Arbeitsbericht (`onComplete`); danach geht der Abschluss hinaus, und das CRM stellt die
/// Rechnung aus.
struct BillingView: View {
    let visit: Visit
    let model: VisitsModel
    let completing: Bool
    /// Beim Abschließen: weiter zur Unterschrift mit dieser Abrechnung.
    let onComplete: ((BillingFacts) -> Void)?

    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var form: BillingForm
    @State private var problems: [BillingForm.Field: String] = [:]

    init(
        visit: Visit, model: VisitsModel, completing: Bool = false, now: Date = Date(),
        onComplete: ((BillingFacts) -> Void)? = nil
    ) {
        self.visit = visit
        self.model = model
        self.completing = completing
        self.onComplete = onComplete
        _form = State(
            initialValue: BillingForm(
                facts: model.billingFacts(for: visit),
                visit: visit,
                onSite: model.progressTime(.onSite, of: visit),
                completed: model.progressTime(.completed, of: visit),
                now: now,
                endsNow: completing
            ))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Ergebnis") {
                    Picker("Ergebnis", selection: $form.outcome) {
                        Text("Erfolg").tag(VisitOutcome.success)
                        Text("Kein Erfolg").tag(VisitOutcome.noSuccess)
                    }
                    .pickerStyle(.segmented)
                }

                Section {
                    DatePicker("Beginn", selection: $form.start)
                    DatePicker("Ende", selection: $form.end)
                    problem(.end)
                } header: {
                    Text("Arbeitszeit")
                } footer: {
                    if completing {
                        Text(
                            "Die Arbeitszeit endet jetzt. Mit „Weiter“ unterschreibt der Kunde den Arbeitsbericht, dann verrechnet das CRM den Einsatz. Der Beginn entscheidet über den Zuschlag."
                        )
                    } else {
                        Text("Aus „Vor Ort“ und „Abschließen“. Der Beginn entscheidet über den Zuschlag.")
                    }
                }

                Section {
                    TextField("Kilometer", text: $form.distance)
                        .keyboardType(.numberPad)
                    problem(.distance)
                } header: {
                    Text("Kilometer")
                } footer: {
                    Text(
                        form.distanceHint.map { "Einfache Strecke ab \(form.startPoint). \($0)" }
                            ?? "Einfache Strecke ab \(form.startPoint)."
                    )
                }

                itemsSection
                totalSection
            }
            .navigationTitle(completing ? "Abschließen" : "Abrechnung")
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

    private var itemsSection: some View {
        Section {
            ForEach($form.items) { $item in
                VStack(alignment: .leading, spacing: 8) {
                    TextField("Text, z. B. Rohrstück DN 100", text: $item.description)
                    problem(.text(item.id))
                    HStack {
                        TextField("Menge", text: $item.quantity)
                            .keyboardType(.numberPad)
                            .frame(maxWidth: 80)
                        TextField("Einzelpreis in €", text: $item.price)
                            .keyboardType(.decimalPad)
                    }
                    problem(.quantity(item.id))
                    problem(.price(item.id))
                }
            }
            .onDelete { form.items.remove(atOffsets: $0) }
            Button("Position hinzufügen", systemImage: "plus") {
                form.items.append(BillingForm.Item())
            }
            problem(.items)
        } header: {
            Text("Freie Positionen")
        } footer: {
            if visit.customItemsReviewed ?? true {
                Text("Mit freien Positionen prüft das Büro die Rechnung, bevor sie hinausgeht. Preise ohne Umsatzsteuer.")
            } else {
                Text("Preise ohne Umsatzsteuer.")
            }
        }
    }

    /// Positionen und Summe, am iPhone gerechnet; verbindlich rechnet das CRM.
    @ViewBuilder private var totalSection: some View {
        if let prices = visit.prices {
            if let facts = form.validated().facts {
                let result = prices.calculate(facts)
                Section {
                    ForEach(Array(result.lineItems.enumerated()), id: \.offset) { _, item in
                        LabeledContent {
                            Text(Money.text(item.amountCents))
                                .monospacedDigit()
                        } label: {
                            Text(item.description)
                            if item.quantity != 1 {
                                Text("\(item.quantity) × \(Money.text(item.unitPriceCents))")
                            }
                        }
                    }
                    if result.vatCents > 0 {
                        LabeledContent("Netto", value: Money.text(result.netTotalCents))
                        LabeledContent("Umsatzsteuer \(prices.vatPercent ?? 0) %", value: Money.text(result.vatCents))
                    }
                    LabeledContent {
                        Text(Money.text(result.grossTotalCents))
                            .bold()
                            .monospacedDigit()
                    } label: {
                        Text("Gesamt")
                            .bold()
                    }
                } header: {
                    Text("Positionen")
                } footer: {
                    Text("Am iPhone gerechnet mit den Preisen des Einsatzes; verbindlich rechnet das CRM.")
                }
            } else {
                Section("Positionen") {
                    Text("Die Summe erscheint, sobald alle Angaben passen.")
                        .foregroundStyle(.secondary)
                }
            }
        } else {
            Section("Positionen") {
                Text("Für diesen Einsatz kennt die App keine Preise. Das CRM rechnet beim Senden.")
                    .foregroundStyle(.secondary)
            }
        }
    }

    @ViewBuilder private func problem(_ field: BillingForm.Field) -> some View {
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
        if completing {
            onComplete?(facts)
            dismiss()
            return
        }
        let current = visit
        Task {
            await model.recordBilling(facts, for: current, using: session.apiClient())
        }
        dismiss()
    }
}
