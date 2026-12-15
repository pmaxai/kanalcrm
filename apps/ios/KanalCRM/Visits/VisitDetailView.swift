import SwiftUI

/// Ein Einsatz mit allem für vor Ort. Die Adresse öffnet Apple Karten, die Telefonnummer ruft an.
/// Oben stehen die Statusmeldungen: unterwegs, vor Ort, abschließen.
struct VisitDetailView: View {
    /// Der Einsatz, wie er beim Öffnen war; angezeigt wird der aktuelle Stand aus dem Modell.
    let initial: Visit
    let model: VisitsModel

    @Environment(Session.self) private var session
    @Environment(\.openURL) private var openURL
    @State private var confirmsCompletion = false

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
        .confirmationDialog("Einsatz abschließen?", isPresented: $confirmsCompletion, titleVisibility: .visible) {
            Button("Abschließen") {
                report(.completed)
            }
        } message: {
            Text("Die Arbeitszeit endet jetzt. Danach lässt sich der Status nicht mehr zurücknehmen.")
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
                        confirmsCompletion = true
                    } else {
                        report(step)
                    }
                } label: {
                    Label(step.action, systemImage: step.symbol)
                }
            }
        }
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
