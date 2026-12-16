import SwiftUI
import UIKit

/// Fotos eines Einsatzes: vorher und nachher aufnehmen, Vorschau der eigenen, Stand des Hochladens.
struct PhotosSection: View {
    let visit: Visit
    let model: VisitsModel

    @Environment(Session.self) private var session
    @State private var capturing: PhotoPhase?

    var body: some View {
        Section {
            let mine = model.photos(for: visit)
            if !mine.isEmpty {
                ScrollView(.horizontal) {
                    HStack(spacing: 8) {
                        ForEach(mine) { photo in
                            Thumbnail(photo: photo, data: model.original(of: photo))
                        }
                    }
                }
            }
            ForEach(mine.filter { $0.state == .rejected }) { photo in
                Label(photo.message ?? "Das CRM nimmt das Foto nicht an.", systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(.red)
                Button("Verstanden") {
                    model.dismissPhotoRejection(photo)
                }
            }
            if let text = model.photoText(for: visit) {
                Text(text)
            } else {
                Text("Noch keine Fotos.")
                    .foregroundStyle(.secondary)
            }
            ForEach(PhotoPhase.allCases) { phase in
                Button("Foto \(phase.label.lowercased())", systemImage: "camera") {
                    capturing = phase
                }
                .disabled(!CameraView.isAvailable)
            }
        } header: {
            Text("Fotos")
        } footer: {
            if CameraView.isAvailable {
                Text("Die App bildet beim Aufnehmen die Prüfsumme des Originals und lädt es hoch, sobald Netz da ist.")
            } else {
                Text("Dieses Gerät hat keine Kamera.")
            }
        }
        .fullScreenCover(item: $capturing) { phase in
            CameraView { data in
                let current = visit
                Task {
                    await model.addPhoto(data, phase: phase, for: current, using: session.apiClient())
                }
            }
            .ignoresSafeArea()
        }
    }
}

/// Vorschau eines eigenen Fotos mit Abschnitt und Stand.
private struct Thumbnail: View {
    let photo: LocalPhoto
    let data: Data?

    var body: some View {
        VStack(spacing: 4) {
            Group {
                if let data, let image = UIImage(data: data) {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                } else {
                    Image(systemName: "photo")
                        .foregroundStyle(.secondary)
                }
            }
            .frame(width: 88, height: 88)
            .clipShape(RoundedRectangle(cornerRadius: 6))
            Text(caption)
                .font(.caption2)
                .foregroundStyle(photo.state == .rejected ? .red : .secondary)
        }
        .accessibilityElement(children: .combine)
    }

    private var caption: String {
        switch photo.state {
        case .waiting, .registered: "\(photo.phase.label) · wird hochgeladen"
        case .uploaded: "\(photo.phase.label) · im CRM"
        case .rejected: "\(photo.phase.label) · abgelehnt"
        }
    }
}
