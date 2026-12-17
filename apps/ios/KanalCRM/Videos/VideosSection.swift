import PhotosUI
import SwiftUI

/// Videos der Kanalkamera: aus der Fotomediathek übernehmen, vorher oder nachher, und der Stand des
/// Hochladens. Übernehmen geht bis zur Rechnung, auch nach dem Abschluss.
struct VideosSection: View {
    let visit: Visit
    /// Vorausgewählte Gültigkeit von Freigabelinks; fehlt, solange das CRM keine Links kennt.
    let shareDefault: String?

    @Environment(Session.self) private var session
    @Environment(VideosModel.self) private var videos
    @AppStorage(VideoSettings.cellularKey) private var overCellular = false
    @State private var before: PhotosPickerItem?
    @State private var after: PhotosPickerItem?
    @State private var sharing = false

    var body: some View {
        Section {
            ForEach(videos.videos(for: visit)) { video in
                VStack(alignment: .leading, spacing: 2) {
                    Text(title(phase: video.phase, duration: video.durationSeconds, size: video.sizeBytes))
                    if let recorded = video.recordedAt {
                        Text("Aufgenommen \(Vienna.timestamp(recorded))")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    Text(videos.statusText(video))
                        .font(.footnote)
                        .foregroundStyle(video.state == .rejected ? .red : .secondary)
                }
                if video.state == .rejected {
                    Button("Verstanden") {
                        videos.dismiss(video)
                    }
                }
            }
            ForEach(videos.otherVideos(for: visit)) { video in
                VStack(alignment: .leading, spacing: 2) {
                    Text(title(phase: video.phase, duration: video.durationSeconds, size: video.sizeBytes))
                    Text(video.uploaded ? "Im CRM, von \(video.capturedBy)" : "Von \(video.capturedBy), noch nicht im CRM")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            if videos.importing.contains(visit.id) {
                HStack {
                    ProgressView()
                    Text("Prüfsumme wird gebildet …")
                }
            }
            if let problem = videos.problem {
                Label(problem, systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(.red)
                Button("Verstanden") {
                    videos.dismissProblem()
                }
            }
            if let shareDefault {
                ForEach(videos.shares[visit.id] ?? []) { share in
                    Text(share.text)
                        .font(.footnote)
                        .swipeActions {
                            if share.isActive {
                                Button("Widerrufen", role: .destructive) {
                                    let current = visit
                                    Task { await videos.revoke(share, for: current, using: session.apiClient()) }
                                }
                            }
                        }
                }
                if let problem = videos.shareProblem {
                    Label(problem, systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(.red)
                }
                if !videos.shareableVideos(for: visit).isEmpty {
                    Button("Link an den Kunden schicken", systemImage: "link") {
                        sharing = true
                    }
                    .sheet(isPresented: $sharing) {
                        ShareVideosView(visit: visit, validity: shareDefault)
                            .environment(session)
                            .environment(videos)
                    }
                }
            }
            if VideosModel.canAdd(to: visit) {
                PhotosPicker(selection: $before, matching: .videos, preferredItemEncoding: .current) {
                    Label("Video vorher übernehmen", systemImage: "video.badge.plus")
                }
                PhotosPicker(selection: $after, matching: .videos, preferredItemEncoding: .current) {
                    Label("Video nachher übernehmen", systemImage: "video.badge.plus")
                }
            }
        } header: {
            Text("Videos der Kanalkamera")
        } footer: {
            if VideosModel.canAdd(to: visit) {
                Text(
                    overCellular
                        ? "Die App lädt Videos im Hintergrund hoch, auch über Mobilfunk."
                        : "Die App lädt Videos im Hintergrund hoch, nur im WLAN. Mobilfunk lässt sich unter Konto erlauben."
                )
            } else {
                Text("Der Einsatz ist verrechnet; neue Videos nimmt das CRM nicht mehr.")
            }
        }
        .task(id: visit.id) {
            if shareDefault != nil {
                await videos.loadShares(for: visit, using: session.apiClient())
            }
        }
        .onChange(of: before) { _, item in
            take(item, phase: .before)
            before = nil
        }
        .onChange(of: after) { _, item in
            take(item, phase: .after)
            after = nil
        }
    }

    /// „Vorher · 12:34 · 412,3 MB“
    private func title(phase: PhotoPhase, duration: Int?, size: Int) -> String {
        [phase.label, duration.map(VideoFormat.duration), VideoFormat.size(size)]
            .compactMap { $0 }
            .joined(separator: " · ")
    }

    private func take(_ item: PhotosPickerItem?, phase: PhotoPhase) {
        guard let item else { return }
        let current = visit
        Task {
            guard let picked = try? await item.loadTransferable(type: PickedVideo.self) else { return }
            await videos.importVideo(
                from: picked.url, phase: phase, for: current, using: session.apiClient(), apiURL: session.apiURL)
        }
    }
}

/// Videos wählen und Gültigkeit; das CRM schickt den Link an die hinterlegte Adresse des Kunden.
struct ShareVideosView: View {
    let visit: Visit
    @State var validity: String

    @Environment(Session.self) private var session
    @Environment(VideosModel.self) private var videos
    @Environment(\.dismiss) private var dismiss
    @State private var chosen: Set<String> = []
    @State private var sending = false

    init(visit: Visit, validity: String) {
        self.visit = visit
        _validity = State(initialValue: validity)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ForEach(videos.shareableVideos(for: visit)) { video in
                        Toggle(
                            video.title,
                            isOn: Binding(
                                get: { chosen.contains(video.id) },
                                set: { isOn in
                                    if isOn { chosen.insert(video.id) } else { chosen.remove(video.id) }
                                }))
                    }
                } header: {
                    Text("Videos")
                } footer: {
                    Text("Nur Videos, die schon im CRM sind.")
                }
                Section("Gültig für") {
                    Picker("Gültig für", selection: $validity) {
                        ForEach(ShareValidity.all, id: \.self) { value in
                            Text(ShareValidity.label(value)).tag(value)
                        }
                    }
                    .pickerStyle(.menu)
                }
                Section {
                    Text(
                        "Das CRM schickt den Link per Mail an die Adresse, die beim Kunden hinterlegt ist. Wer den Link öffnet, sieht nur diese Videos."
                    )
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                }
                if let problem = videos.shareProblem {
                    Section {
                        Label(problem, systemImage: "exclamationmark.triangle.fill")
                            .foregroundStyle(.red)
                    }
                }
            }
            .navigationTitle("Link an den Kunden")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Abbrechen") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Schicken") { send() }
                        .disabled(chosen.isEmpty || sending)
                }
            }
        }
    }

    private func send() {
        sending = true
        let ids = videos.shareableVideos(for: visit).map(\.id).filter { chosen.contains($0) }
        let current = visit
        Task {
            let done = await videos.shareWithCustomer(
                ids, validity: validity, for: current, using: session.apiClient())
            sending = false
            if done { dismiss() }
        }
    }
}
