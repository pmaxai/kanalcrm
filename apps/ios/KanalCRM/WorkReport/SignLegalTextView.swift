import SwiftUI

/// Vor Arbeitsbeginn (PO, 17.12.2026): Der Kunde liest den freigegebenen Text, beim Auftrag mit den
/// Preisen des Einsatzes, kreuzt die Bestätigungen an und unterschreibt mit Name in Druckschrift;
/// der Techniker ebenso. Unterschreibt der Kunde nicht, braucht es einen Grund.
struct SignLegalTextView: View {
    let visit: Visit
    let model: VisitsModel
    let text: LegalText
    let technicianName: String

    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var form: SignatureForm
    @State private var ticked: Set<Int> = []
    @State private var problem: String?

    init(visit: Visit, model: VisitsModel, text: LegalText, technicianName: String) {
        self.visit = visit
        self.model = model
        self.text = text
        self.technicianName = technicianName
        _form = State(initialValue: SignatureForm(technicianName: technicianName))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(text.body)
                        .font(.callout)
                } header: {
                    Text(text.title)
                }

                if text.kind == .order, let prices = visit.prices {
                    PricesSection(prices: prices)
                }

                if !text.confirmations.isEmpty, !form.customerAbsent {
                    Section("Bestätigungen") {
                        ForEach(Array(text.confirmations.enumerated()), id: \.offset) { index, confirmation in
                            Toggle(
                                confirmation,
                                isOn: Binding(
                                    get: { ticked.contains(index) },
                                    set: { isOn in
                                        if isOn { ticked.insert(index) } else { ticked.remove(index) }
                                    }))
                        }
                    }
                }

                Section("Kunde") {
                    Toggle("Kunde unterschreibt nicht", isOn: $form.customerAbsent)
                    if form.customerAbsent {
                        TextField("Grund, z. B. Kunde nicht anwesend", text: $form.absentReason, axis: .vertical)
                    } else {
                        TextField("Name in Druckschrift", text: $form.customerName)
                            .textInputAutocapitalization(.characters)
                            .textContentType(.name)
                        SignaturePad(strokes: $form.customerStrokes, label: "Unterschrift Kunde")
                        Button("Unterschrift löschen", role: .destructive) { form.customerStrokes = [] }
                            .disabled(form.customerStrokes.isEmpty)
                    }
                }

                Section("Techniker") {
                    TextField("Name in Druckschrift", text: $form.technicianName)
                        .textInputAutocapitalization(.characters)
                    SignaturePad(strokes: $form.technicianStrokes, label: "Unterschrift Techniker")
                    Button("Unterschrift löschen", role: .destructive) { form.technicianStrokes = [] }
                        .disabled(form.technicianStrokes.isEmpty)
                }

                if let problem {
                    Section {
                        Label(problem, systemImage: "exclamationmark.triangle.fill")
                            .foregroundStyle(.red)
                    }
                }
            }
            .navigationTitle(text.kind.label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Abbrechen") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Unterschreiben") { sign() }
                }
            }
        }
    }

    private func sign() {
        if !form.customerAbsent, ticked.count < text.confirmations.count {
            problem = "Bitte jede Bestätigung mit dem Kunden ankreuzen."
            return
        }
        let now = Date()
        guard let signed = form.validated(now: now) else {
            problem = form.problem
            return
        }
        let content = LegalTextContent(
            legalEntity: visit.legalEntity,
            jobNumber: visit.jobNumber,
            place: [visit.address.singleLine, visit.unit].compactMap { $0 }.joined(separator: ", "),
            text: text,
            prices: text.kind == .order ? visit.prices : nil,
            technician: signed.technician,
            technicianStrokes: form.technicianStrokes,
            customer: signed.customer,
            customerStrokes: form.customerAbsent ? [] : form.customerStrokes,
            customerAbsentReason: signed.customerAbsentReason,
            createdAt: now
        )
        let document = SignedWorkReport(
            id: UUID(),
            pdf: WorkReportPDF.render(content),
            createdAt: now,
            technician: signed.technician,
            customer: signed.customer,
            customerAbsentReason: signed.customerAbsentReason,
            grossTotalCents: nil,
            kind: text.kind,
            legalTextVersion: text.version,
            confirmations: signed.customer == nil ? [] : text.confirmations
        )
        let current = visit
        Task {
            await model.sign(document, for: current, using: session.apiClient())
        }
        dismiss()
    }
}
