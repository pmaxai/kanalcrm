import PDFKit
import SwiftUI

/// Ein Feld zum Unterschreiben mit Finger oder Apple Pencil. Die Striche sind Anteile des Felds.
struct SignaturePad: View {
    @Binding var strokes: [[Marking.Point]]
    let label: String

    @State private var current: [Marking.Point] = []

    var body: some View {
        GeometryReader { geometry in
            let rect = CGRect(origin: .zero, size: geometry.size)
            ZStack(alignment: .bottomLeading) {
                RoundedRectangle(cornerRadius: 8)
                    .fill(Color(.secondarySystemBackground))
                Path { path in
                    path.move(to: CGPoint(x: 16, y: rect.height - 24))
                    path.addLine(to: CGPoint(x: rect.width - 16, y: rect.height - 24))
                }
                .stroke(Color.secondary, lineWidth: 0.5)
                Canvas { context, _ in
                    var path = Path()
                    for stroke in strokes + [current] where stroke.count >= 2 {
                        path.addLines(stroke.map { MarkingStyle.location($0, in: rect) })
                    }
                    context.stroke(
                        path, with: .color(.primary),
                        style: StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
                }
                if strokes.isEmpty && current.isEmpty {
                    Text(label)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .padding(.leading, 16)
                        .padding(.bottom, 4)
                }
            }
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { value in
                        current = MarkingStyle.appending(MarkingStyle.point(value.location, in: rect), to: current)
                    }
                    .onEnded { _ in
                        if current.count >= 2 { strokes.append(current) }
                        current = []
                    }
            )
        }
        .frame(height: 160)
        .accessibilityLabel(label)
        .accessibilityValue(strokes.isEmpty ? "leer" : "unterschrieben")
    }
}

/// Unterschreiben vor dem Abschluss (PO, 17.12.2026): Der Kunde sieht Bericht, Zeiten und
/// Positionen mit Preisen und unterschreibt mit Name in Druckschrift; der Techniker ebenso.
/// Unterschreibt der Kunde nicht, braucht es einen Grund. Mit „Unterschreiben“ entsteht das PDF auf
/// dem iPhone, und der Abschluss geht hinaus.
struct SignWorkReportView: View {
    let visit: Visit
    let model: VisitsModel
    let facts: BillingFacts
    let technicianName: String

    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var form: SignatureForm
    @State private var problem: String?

    init(visit: Visit, model: VisitsModel, facts: BillingFacts, technicianName: String) {
        self.visit = visit
        self.model = model
        self.facts = facts
        self.technicianName = technicianName
        _form = State(initialValue: SignatureForm(technicianName: technicianName))
    }

    private var calculation: Calculation? {
        visit.prices?.calculate(facts)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Arbeitsbericht") {
                    if let report = model.reportFacts(for: visit) {
                        Text(report.summary)
                    }
                    LabeledContent(
                        "Arbeitszeit",
                        value: Vienna.timeRange(from: facts.workStartedAt, to: facts.workEndedAt))
                    if let calculation {
                        ForEach(Array(calculation.lineItems.enumerated()), id: \.offset) { _, item in
                            LabeledContent(item.description, value: Money.text(item.amountCents))
                        }
                        LabeledContent("Summe brutto", value: Money.text(calculation.grossTotalCents))
                            .bold()
                    }
                }

                Section {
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
                } header: {
                    Text("Kunde")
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
            .navigationTitle("Unterschreiben")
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
        let now = Date()
        guard let signed = form.validated(now: now) else {
            problem = form.problem
            return
        }
        guard let report = model.reportFacts(for: visit) else {
            problem = "Erst den Bericht erfassen."
            return
        }
        let content = WorkReportContent(
            legalEntity: visit.legalEntity,
            jobNumber: visit.jobNumber,
            propertyName: visit.propertyName,
            address: visit.address.singleLine,
            unit: visit.unit,
            problem: visit.problem,
            report: report,
            facts: facts,
            calculation: calculation,
            vatPercent: visit.prices?.vatPercent,
            technician: signed.technician,
            technicianStrokes: form.technicianStrokes,
            customer: signed.customer,
            customerStrokes: form.customerAbsent ? [] : form.customerStrokes,
            customerAbsentReason: signed.customerAbsentReason,
            createdAt: now
        )
        let work = SignedWorkReport(
            id: UUID(),
            pdf: WorkReportPDF.render(content),
            createdAt: now,
            technician: signed.technician,
            customer: signed.customer,
            customerAbsentReason: signed.customerAbsentReason,
            grossTotalCents: calculation?.grossTotalCents
        )
        let current = visit
        let billing = facts
        Task {
            await model.complete(billing, signed: work, for: current, using: session.apiClient())
        }
        dismiss()
    }
}

/// Was im Formular steht, mit der Prüfung vor dem Unterschreiben.
struct SignatureForm: Hashable, Sendable {
    var customerAbsent = false
    var absentReason = ""
    var customerName = ""
    var customerStrokes: [[Marking.Point]] = []
    var technicianName: String
    var technicianStrokes: [[Marking.Point]] = []
    /// Warum noch nicht unterschrieben werden kann.
    private(set) var problem: String?

    init(technicianName: String) {
        self.technicianName = technicianName
    }

    struct Result: Hashable, Sendable {
        var technician: Signer
        var customer: Signer?
        var customerAbsentReason: String?
    }

    /// Unterschrift und Name des Technikers; vom Kunden beides oder ein Grund.
    mutating func validated(now: Date) -> Result? {
        let technician = Self.trimmed(technicianName, max: 100)
        let customer = Self.trimmed(customerName, max: 100)
        let reason = Self.trimmed(absentReason, max: 500)
        if customerAbsent {
            guard !reason.isEmpty else {
                problem = "Bitte angeben, warum der Kunde nicht unterschreibt."
                return nil
            }
        } else {
            guard !customer.isEmpty, Self.signed(customerStrokes) else {
                problem = "Bitte den Kunden mit Namen in Druckschrift unterschreiben lassen."
                return nil
            }
        }
        guard !technician.isEmpty, Self.signed(technicianStrokes) else {
            problem = "Bitte als Techniker mit Namen unterschreiben."
            return nil
        }
        problem = nil
        return Result(
            technician: Signer(name: technician, signedAt: now),
            customer: customerAbsent ? nil : Signer(name: customer, signedAt: now),
            customerAbsentReason: customerAbsent ? reason : nil
        )
    }

    private static func trimmed(_ text: String, max: Int) -> String {
        String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(max))
    }

    /// Ein Punkt ist keine Unterschrift.
    private static func signed(_ strokes: [[Marking.Point]]) -> Bool {
        strokes.contains { $0.count >= 2 }
    }
}

/// Zeigt ein PDF aus der Ablage, ohne Netz.
struct PDFPreview: UIViewRepresentable {
    let data: Data

    func makeUIView(context: Context) -> PDFView {
        let view = PDFView()
        view.autoScales = true
        view.document = PDFDocument(data: data)
        return view
    }

    func updateUIView(_ view: PDFView, context: Context) {}
}
