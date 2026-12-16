import SwiftUI

/// Die App nach Anmeldung und Entsperren: Einsätze und Konto.
struct MainView: View {
    /// Lebt nur, solange jemand angemeldet und die App entsperrt ist.
    @State private var visits = VisitsModel.live()

    var body: some View {
        TabView {
            Tab("Einsätze", systemImage: "list.bullet.clipboard") {
                VisitsView(model: visits)
            }
            Tab("Konto", systemImage: "person.crop.circle") {
                AccountView(pendingReports: visits.outbox.pending.count + visits.pendingPhotoCount)
            }
        }
    }
}
