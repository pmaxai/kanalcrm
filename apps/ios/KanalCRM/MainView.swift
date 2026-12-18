import Combine
import SwiftUI

/// Die App nach Anmeldung und Entsperren: Einsätze, Funk und Konto.
struct MainView: View {
    /// Lebt nur, solange jemand angemeldet und die App entsperrt ist.
    @State private var visits = VisitsModel.live()
    @State private var videos = VideosModel.live()
    @Environment(Session.self) private var session

    /// Fertige Hintergrund-Uploads melden sich aus einem beliebigen Thread.
    private let videoFinished = NotificationCenter.default
        .publisher(for: VideoTransfer.finished)
        .receive(on: DispatchQueue.main)

    var body: some View {
        TabView {
            Tab("Einsätze", systemImage: "list.bullet.clipboard") {
                VisitsView(model: visits)
            }
            Tab("Funk", systemImage: "antenna.radiowaves.left.and.right") {
                RadioView()
            }
            Tab("Konto", systemImage: "person.crop.circle") {
                AccountView(
                    pendingReports: visits.outbox.pending.count + visits.pendingPhotoCount + videos.pendingCount)
            }
        }
        .environment(videos)
        .onReceive(videoFinished) { _ in
            Task { await videos.send(using: session.apiClient(), apiURL: session.apiURL) }
        }
    }
}
