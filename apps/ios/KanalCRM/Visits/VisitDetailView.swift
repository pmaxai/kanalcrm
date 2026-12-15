import SwiftUI

/// Ein Einsatz mit allem für vor Ort. Die Adresse öffnet Apple Karten, die Telefonnummer ruft an.
struct VisitDetailView: View {
    let visit: Visit

    var body: some View {
        Form {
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

            Section("Besetzung") {
                ForEach(Array(visit.crew.enumerated()), id: \.offset) { _, name in
                    LabeledContent(name, value: name == visit.leadTechnician ? "Einsatzleiter" : "")
                }
            }
        }
        .navigationTitle(visit.jobNumber)
        .navigationBarTitleDisplayMode(.inline)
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
