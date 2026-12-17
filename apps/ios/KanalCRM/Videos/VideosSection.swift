import PhotosUI
import SwiftUI

/// Videos der Kanalkamera: aus der Fotomediathek übernehmen, vorher oder nachher, und der Stand des
/// Hochladens. Übernehmen geht bis zur Rechnung, auch nach dem Abschluss.
struct VideosSection: View {
    let visit: Visit

    @Environment(Session.self) private var session
    @Environment(VideosModel.self) private var videos
    @AppStorage(VideoSettings.cellularKey) private var overCellular = false
    @State private var before: PhotosPickerItem?
    @State private var after: PhotosPickerItem?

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
