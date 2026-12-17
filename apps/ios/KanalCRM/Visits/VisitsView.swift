import SwiftUI

/// „Heute“ und die nächsten 7 Tage. Lädt beim Öffnen, beim Zurückkehren in die App und beim Herunterziehen.
struct VisitsView: View {
    let model: VisitsModel

    @Environment(Session.self) private var session
    @Environment(VideosModel.self) private var videos
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        NavigationStack {
            List {
                if let problem = model.problem {
                    Section {
                        Label(problem, systemImage: "exclamationmark.triangle.fill")
                            .foregroundStyle(.orange)
                        if let fetched = model.fetchedText {
                            Text(fetched)
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                ForEach(model.days) { day in
                    Section(Vienna.dayTitle(day.date, today: model.today)) {
                        if day.visits.isEmpty {
                            Text(model.snapshot == nil ? "Noch nicht geladen." : "Keine Einsätze.")
                                .foregroundStyle(.secondary)
                        }
                        ForEach(day.visits) { visit in
                            NavigationLink(value: visit) {
                                VisitRow(visit: visit, status: model.statusText(for: visit))
                            }
                        }
                    }
                }
                let recent = model.recentVisits
                if !recent.isEmpty {
                    Section {
                        ForEach(recent) { visit in
                            NavigationLink(value: visit) {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(Vienna.date(visit.plannedStart))
                                        .font(.footnote)
                                        .foregroundStyle(.secondary)
                                    VisitRow(visit: visit, status: model.statusText(for: visit))
                                }
                            }
                        }
                    } header: {
                        Text("Videos nachreichen")
                    } footer: {
                        Text("Einsätze der letzten zwei Wochen, die noch nicht verrechnet sind.")
                    }
                }
            }
            .navigationTitle("Einsätze")
            .navigationDestination(for: Visit.self) { visit in
                VisitDetailView(visit: visit, model: model)
            }
            .overlay {
                if model.snapshot == nil, model.isLoading {
                    ProgressView()
                }
            }
            .refreshable { await reload() }
            .task { await reload() }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active {
                    Task { await reload() }
                }
            }
        }
    }

    private func reload() async {
        await model.refresh(using: session.apiClient())
        videos.reconcile(with: model.snapshot?.visits ?? [])
        await videos.send(using: session.apiClient(), apiURL: session.apiURL)
    }
}

/// Eine Zeile: Zeit, Dringlichkeit, Ort, Auftrag und Status.
struct VisitRow: View {
    let visit: Visit
    var status: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(Vienna.timeRange(from: visit.plannedStart, to: visit.plannedEnd))
                    .font(.headline)
                    .monospacedDigit()
                Spacer()
                if visit.urgency != "normal" {
                    Text(visit.urgencyLabel)
                        .font(.caption.bold())
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2)
                        .background(visit.isEmergency ? Color.red : Color.orange, in: Capsule())
                        .foregroundStyle(.white)
                }
            }
            Text(visit.place)
            Text("\(visit.jobNumber) · \(visit.problemAreaLabel)")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            if let status {
                Text(status)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.tint)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
