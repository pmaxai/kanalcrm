import SwiftUI

/// Ein Einsatz mit allem für vor Ort. Die Adresse öffnet Apple Karten, die Telefonnummer ruft an.
/// Oben stehen die Statusmeldungen (unterwegs, vor Ort, abschließen), Bericht und Abrechnung.
struct VisitDetailView: View {
    /// Der Einsatz, wie er beim Öffnen war; angezeigt wird der aktuelle Stand aus dem Modell.
    let initial: Visit
    let model: VisitsModel

    @Environment(Session.self) private var session
    @Environment(\.openURL) private var openURL
    @State private var sheet: Sheet?
    /// Beim Abschließen ohne Bericht: Nach dem Bericht geht es mit der Abrechnung weiter.
    @State private var billingAfterReport = false
    /// Beim Abschließen fehlen Fotos vorher oder nachher: nachfragen, dann trotzdem abschließen.
    @State private var missingPhotos: [PhotoPhase] = []
    /// Beim Abschließen: Nach der Abrechnung wird der Arbeitsbericht mit ihr unterschrieben.
    @State private var signingFacts: BillingFacts?
    @State private var signAfterBilling = false
    /// Ein unterschriebener Arbeitsbericht, als PDF angezeigt.
    @State private var previewing: LocalDocument?

    /// Bericht oder Abrechnung öffnen sich zum Erfassen oder zum Abschließen.
    private enum Sheet: String, Identifiable {
        case report
        case reportBeforeCompleting
        case billing
        case complete
        case sign
        case signOrder
        case signAssignment

        var id: String { rawValue }
    }

    init(visit: Visit, model: VisitsModel) {
        initial = visit
        self.model = model
    }

    private var visit: Visit {
        model.visit(withId: initial.id) ?? initial
    }

    var body: some View {
        Form {
            statusSection
                .sheet(item: $previewing) { document in
                    preview(document)
                }
            beforeWorkSection
            reportSection
            PhotosSection(visit: visit, model: model)
            VideosSection(visit: visit, shareDefault: model.snapshot?.videoShareDefault)
            billingSection
            workReportSection

            Section("Termin") {
                LabeledContent("Datum", value: Vienna.date(visit.plannedStart))
                LabeledContent("Zeit", value: Vienna.timeRange(from: visit.plannedStart, to: visit.plannedEnd))
                if let notes = visit.notes {
                    LongText(title: "Hinweis", text: notes)
                }
            }

            Section("Ort") {
                Text(visit.propertyName)
                if let url = VisitLinks.directions(to: visit.address) {
                    Link(destination: url) {
                        Label(visit.address.singleLine, systemImage: "map")
                    }
                } else {
                    Text(visit.address.singleLine)
                }
                if let unit = visit.unit {
                    LabeledContent("Einheit", value: unit)
                }
                if let access = visit.accessNotes {
                    LongText(title: "Zugang", text: access)
                }
            }

            if let contact = visit.siteContact {
                Section("Ansprechpartner vor Ort") {
                    Text(contact.name)
                    if let phone = contact.phone {
                        if let url = VisitLinks.call(phone) {
                            Link(destination: url) {
                                Label(phone, systemImage: "phone")
                            }
                        } else {
                            Text(phone)
                        }
                    }
                }
            }

            Section("Auftrag") {
                LabeledContent("Nummer", value: visit.jobNumber)
                LabeledContent("Dringlichkeit", value: visit.urgencyLabel)
                LabeledContent("Bereich", value: visit.problemAreaLabel)
                LabeledContent("Status", value: visit.jobStatusLabel)
                LongText(title: "Problem", text: visit.problem)
            }

            if let prices = visit.prices {
                PricesSection(prices: prices)
            }

            Section("Besetzung") {
                ForEach(Array(visit.crew.enumerated()), id: \.offset) { _, name in
                    LabeledContent(name, value: name == visit.leadTechnician ? "Einsatzleiter" : "")
                }
            }
        }
        .navigationTitle(visit.jobNumber)
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog(
            "Fotos fehlen",
            isPresented: Binding(get: { !missingPhotos.isEmpty }, set: { if !$0 { missingPhotos = [] } }),
            titleVisibility: .visible
        ) {
            Button("Trotzdem abschließen") {
                missingPhotos = []
                startCompleting()
            }
            Button("Erst fotografieren", role: .cancel) {
                missingPhotos = []
            }
        } message: {
            Text(missingPhotosText)
        }
        .sheet(
            item: $sheet,
            onDismiss: {
                if billingAfterReport {
                    billingAfterReport = false
                    sheet = .complete
                } else if signAfterBilling {
                    signAfterBilling = false
                    sheet = .sign
                }
            }
        ) { sheet in
            switch sheet {
            case .report, .reportBeforeCompleting:
                ReportView(visit: visit, model: model, completing: sheet == .reportBeforeCompleting) {
                    if sheet == .reportBeforeCompleting { billingAfterReport = true }
                }
                .environment(session)
            case .billing, .complete:
                BillingView(visit: visit, model: model, completing: sheet == .complete) { facts in
                    signingFacts = facts
                    signAfterBilling = true
                }
                .environment(session)
            case .signOrder, .signAssignment:
                if let text = model.legalText(sheet == .signOrder ? .order : .assignment) {
                    SignLegalTextView(
                        visit: visit, model: model, text: text,
                        technicianName: session.account?.displayName ?? ""
                    )
                    .environment(session)
                }
            case .sign:
                if let facts = signingFacts {
                    SignWorkReportView(
                        visit: visit, model: model, facts: facts,
                        technicianName: session.account?.displayName ?? ""
                    )
                    .environment(session)
                }
            }
        }
    }

    private var reportSection: some View {
        Section("Bericht") {
            if let conflict = model.reportConflict(for: visit) {
                Label("Das Büro hat den Bericht inzwischen geändert.", systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(.orange)
                LongText(title: "Im CRM", text: conflict.office?.summary ?? "Kein Bericht")
                LongText(title: "Deiner", text: conflict.mine.summary)
                Button("Meinen Bericht senden") {
                    let current = visit
                    Task {
                        await model.keepMyReport(for: current, using: session.apiClient())
                    }
                }
                Button("Den aus dem CRM übernehmen") {
                    model.takeOfficeReport(for: visit)
                }
            }
            if let rejection = model.reportRejection(for: visit) {
                Label(rejection.message, systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(.red)
                Button("Verstanden") {
                    model.dismissReportRejection(for: visit)
                }
            }
            if let text = model.reportText(for: visit) {
                Text(text)
            } else if model.reportConflict(for: visit) == nil {
                Text("Noch nicht erfasst.")
                    .foregroundStyle(.secondary)
            }
            Button(
                model.reportFacts(for: visit) == nil ? "Bericht erfassen" : "Bericht ändern",
                systemImage: "doc.text"
            ) {
                sheet = .report
            }
        }
    }

    private var billingSection: some View {
        Section("Abrechnung") {
            if let conflict = model.billingConflict(for: visit) {
                Label("Das Büro hat die Abrechnung inzwischen geändert.", systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(.orange)
                LongText(title: "Im CRM", text: conflict.office?.facts.summary ?? "Keine Abrechnung")
                LongText(title: "Deine", text: conflict.mine.summary)
                Button("Meine Abrechnung senden") {
                    let current = visit
                    Task {
                        await model.keepMyBilling(for: current, using: session.apiClient())
                    }
                }
                Button("Die aus dem CRM übernehmen") {
                    model.takeOfficeBilling(for: visit)
                }
            }
            if let rejection = model.billingRejection(for: visit) {
                Label(rejection.message, systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(.red)
                Button("Verstanden") {
                    model.dismissBillingRejection(for: visit)
                }
            }
            if let text = model.billingText(for: visit) {
                Text(text)
            } else if model.billingConflict(for: visit) == nil {
                Text("Noch nicht erfasst.")
                    .foregroundStyle(.secondary)
            }
            if visit.billing?.locked != true {
                Button(
                    model.billingFacts(for: visit) == nil ? "Abrechnung erfassen" : "Abrechnung ändern",
                    systemImage: "eurosign.circle"
                ) {
                    sheet = .billing
                }
            }
        }
    }

    /// Unterschriebene Arbeitsberichte auf diesem iPhone, als PDF ansehbar, auch ohne Netz.
    @ViewBuilder private var workReportSection: some View {
        let documents = model.signedDocuments(for: visit)
        if !documents.isEmpty || model.documentRejection(for: visit) != nil {
            Section("Arbeitsbericht") {
                if let rejection = model.documentRejection(for: visit) {
                    Label(rejection.message, systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(.red)
                    Button("Verstanden") {
                        model.dismissDocumentRejection(for: visit)
                    }
                }
                ForEach(documents) { document in
                    Button {
                        previewing = document
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Unterschrieben \(Vienna.timestamp(document.createdAt))")
                            Text(documentState(document))
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
    }

    /// Ein unterschriebenes Dokument als PDF aus der Ablage, auch ohne Netz.
    private func preview(_ document: LocalDocument) -> some View {
        NavigationStack {
            Group {
                if let data = model.pdf(of: document) {
                    PDFPreview(data: data)
                } else {
                    ContentUnavailableView("Das PDF fehlt auf diesem iPhone.", systemImage: "doc")
                }
            }
            .navigationTitle(document.documentKind.label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") { previewing = nil }
                }
            }
        }
    }

    /// Auftrag mit Preisinfo und Abtretungserklärung, sobald der Admin die Texte freigegeben hat.
    @ViewBuilder private var beforeWorkSection: some View {
        let kinds = model.beforeWork(for: visit)
        if !kinds.isEmpty {
            Section("Vor Arbeitsbeginn") {
                ForEach(kinds) { kind in
                    if let signed = model.signedDocuments(for: visit, kind: kind).first(where: { $0.state != .rejected }) {
                        Button {
                            previewing = signed
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(kind.label) unterschrieben \(Vienna.timestamp(signed.createdAt))")
                                Text(documentState(signed))
                                    .font(.footnote)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    } else {
                        Button("\(kind.label) unterschreiben lassen", systemImage: "signature") {
                            sheet = kind == .order ? .signOrder : .signAssignment
                        }
                        .disabled(model.latestProgress(of: visit)?.step == .completed)
                    }
                }
            }
        }
    }

    private func documentState(_ document: LocalDocument) -> String {
        let who = document.customer.map { "Kunde \($0.name)" } ?? "ohne Kunde"
        switch document.state {
        case .waiting, .registered: return "\(who) · wird hochgeladen"
        case .uploaded: return "\(who) · im CRM"
        case .rejected: return "\(who) · abgelehnt"
        }
    }

    private var statusSection: some View {
        Section("Status") {
            if let latest = model.latestProgress(of: visit) {
                TimelineView(.everyMinute) { context in
                    Label {
                        Text(statusLine(latest, now: context.date))
                    } icon: {
                        Image(systemName: latest.sending ? "arrow.up.circle" : latest.step.symbol)
                    }
                }
            } else {
                Text("Noch nichts gemeldet.")
                    .foregroundStyle(.secondary)
            }
            if let rejection = model.rejection(for: visit) {
                Label(rejection.message, systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(.red)
                Button("Verstanden") {
                    model.dismissRejection(for: visit)
                }
            }
            ForEach(model.nextSteps(for: visit)) { step in
                Button {
                    if step == .completed {
                        let missing = model.missingPhotoPhases(for: visit)
                        if missing.isEmpty {
                            startCompleting()
                        } else {
                            missingPhotos = missing
                        }
                    } else {
                        report(step)
                    }
                } label: {
                    Label(step.action, systemImage: step.symbol)
                }
                .disabled(step == .completed && disputed)
                if step == .completed, disputed {
                    Text("Erst den Widerspruch bei Bericht oder Abrechnung klären.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
        }
    }

    /// Ohne Bericht nimmt das CRM keinen Abschluss an: zuerst der Bericht, dann die Abrechnung.
    /// Fehlt noch eine Unterschrift vor der Arbeit, kommt sie zuerst; ohne nimmt das CRM keinen Abschluss an.
    private func startCompleting() {
        if let missing = model.missingDocuments(for: visit).first {
            sheet = missing == .order ? .signOrder : .signAssignment
            return
        }
        sheet = model.reportFacts(for: visit) == nil ? .reportBeforeCompleting : .complete
    }

    /// „Es fehlen Fotos vorher und nachher.“
    private var missingPhotosText: String {
        let phases = missingPhotos.map { $0.label.lowercased() }.joined(separator: " und ")
        return "Es fehlen Fotos \(phases). Ohne sie ist der Schadensbericht schwächer."
    }

    /// Das Büro hat Bericht oder Abrechnung anders erfasst; erst klären, dann abschließen.
    private var disputed: Bool {
        model.billingConflict(for: visit) != nil || model.reportConflict(for: visit) != nil
    }

    /// „Vor Ort seit 08:05 · 0:25 h“; die Zeit vor Ort läuft sichtbar mit.
    private func statusLine(_ latest: (step: ProgressStep, at: Date, sending: Bool), now: Date) -> String {
        var line = model.statusText(for: visit) ?? ""
        if latest.step == .onSite {
            let minutes = max(0, Int(now.timeIntervalSince(latest.at) / 60))
            line += " · \(minutes / 60):\(String(format: "%02d", minutes % 60)) h"
        }
        return line
    }

    private func report(_ step: ProgressStep) {
        let current = visit
        Task {
            await model.report(step, for: current, using: session.apiClient())
        }
        if step == .enRoute, let url = VisitLinks.directions(to: current.address) {
            openURL(url)
        }
    }
}

/// Überschrift und mehrzeiliger Text.
private struct LongText: View {
    let title: String
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)
            Text(text)
        }
    }
}
