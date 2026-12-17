import Foundation
import KanalAPI

/// Ein Freigabelink, wie die App ihn zeigt; Adressen von Kunden sieht sie nicht (ADR 0026).
struct ShareSummary: Equatable, Identifiable, Sendable {
    var id: String
    /// `preparing`, `ready`, `failed`, `revoked` oder `expired`.
    var status: String
    var expiresAt: Date
    var videoCount: Int
    /// Ob eine Mail mit dem Link verschickt wurde oder wartet.
    var mailed: Bool

    init(id: String, status: String, expiresAt: Date, videoCount: Int, mailed: Bool) {
        self.id = id
        self.status = status
        self.expiresAt = expiresAt
        self.videoCount = videoCount
        self.mailed = mailed
    }

    init(_ share: Components.Schemas.VideoShare) {
        self.init(
            id: share.id, status: share.status.rawValue, expiresAt: share.expiresAt,
            videoCount: share.mediaIds.count, mailed: !share.mails.isEmpty)
    }

    var isActive: Bool { status == "preparing" || status == "ready" }

    /// „An den Kunden geschickt · 2 Videos · gültig bis 13.01.2027“
    var text: String {
        let count = videoCount == 1 ? "1 Video" : "\(videoCount) Videos"
        // Das Ende ist Mitternacht nach dem letzten Tag.
        let last = Vienna.date(expiresAt.addingTimeInterval(-60))
        let state =
            switch status {
            case "preparing": mailed ? "Wird vorbereitet, dann an den Kunden geschickt" : "Wird vorbereitet"
            case "ready": mailed ? "An den Kunden geschickt" : "Link bereit"
            case "failed": "Kopieren fehlgeschlagen"
            case "revoked": "Widerrufen"
            default: "Abgelaufen"
            }
        return isActive || status == "failed"
            ? "\(state) · \(count) · gültig bis \(last)"
            : "\(state) · \(count) · war gültig bis \(last)"
    }
}

/// Gültigkeiten, wie das Büro sie wählt (PO, 17.12.2026).
enum ShareValidity {
    static let all = ["P7D", "P14D", "P30D", "P6M", "P1Y"]

    static func label(_ validity: String) -> String {
        switch validity {
        case "P7D": "7 Tage"
        case "P14D": "14 Tage"
        case "P30D": "30 Tage"
        case "P6M": "6 Monate"
        case "P1Y": "1 Jahr"
        default: validity
        }
    }
}

extension VideosModel {
    /// Lädt die Links des Einsatzes; ohne Netz bleibt der letzte Stand.
    func loadShares(for visit: Visit, using client: Client?) async {
        guard let client else { return }
        do {
            if case .ok(let ok) = try await client.listVideoShares(path: .init(visitId: visit.id)) {
                setShares(try ok.body.json.items.map { ShareSummary($0) }, for: visit.id)
            }
        } catch {
            // Ohne Netz zeigt die App den letzten Stand.
        }
    }

    /// Das CRM schickt den Link an die hinterlegte Adresse des Kunden; die App sieht sie nicht.
    func shareWithCustomer(
        _ mediaIds: [String], validity: String, for visit: Visit, using client: Client?
    ) async -> Bool {
        guard let client else {
            setShareProblem("Ohne Verbindung zum CRM gibt es keinen Link.")
            return false
        }
        guard let kind = Components.Schemas.VideoShareRecipient.KindPayload(rawValue: "customer") else {
            return false
        }
        let input = Components.Schemas.VideoShareInput(
            mediaIds: mediaIds,
            validity: Components.Schemas.VideoShareValidity(rawValue: validity),
            recipient: .init(kind: kind)
        )
        do {
            switch try await client.createVideoShare(path: .init(visitId: visit.id), body: .json(input)) {
            case .created(let created):
                let share = ShareSummary(try created.body.json)
                setShares([share] + (shares[visit.id] ?? []), for: visit.id)
                setShareProblem(nil)
                return true
            case .conflict:
                setShareProblem(
                    "Das CRM schickt den Link nicht: Beim Kunden ist keine E-Mail-Adresse hinterlegt, oder der Mailversand ist nicht eingerichtet. Bitte das Büro fragen.")
            case .serviceUnavailable:
                setShareProblem("Freigabelinks sind im CRM nicht eingerichtet.")
            case .badRequest:
                setShareProblem("Das CRM nimmt nur Videos, die schon hochgeladen sind.")
            case .forbidden:
                setShareProblem("Du bist nicht in der Besetzung dieses Einsatzes.")
            default:
                setShareProblem("Das hat nicht geklappt. Bitte noch einmal versuchen.")
            }
        } catch {
            setShareProblem("Ohne Verbindung zum CRM gibt es keinen Link.")
        }
        return false
    }

    /// Der Link geht ab sofort nicht mehr; das CRM löscht die Kopien.
    func revoke(_ share: ShareSummary, for visit: Visit, using client: Client?) async {
        guard let client else { return }
        do {
            if case .ok(let ok) = try await client.revokeVideoShare(path: .init(shareId: share.id)) {
                let revoked = ShareSummary(try ok.body.json)
                setShares((shares[visit.id] ?? []).map { $0.id == revoked.id ? revoked : $0 }, for: visit.id)
                setShareProblem(nil)
            } else {
                setShareProblem("Widerrufen hat nicht geklappt.")
            }
        } catch {
            setShareProblem("Ohne Verbindung zum CRM lässt sich der Link nicht widerrufen.")
        }
    }

    /// Videos dieses Einsatzes, die das CRM schon hat: nur sie gehen in einen Link.
    func shareableVideos(for visit: Visit) -> [ShareableVideo] {
        var result: [ShareableVideo] = videos(for: visit).filter { $0.state == .uploaded }.map {
            ShareableVideo(
                id: $0.id.uuidString.lowercased(), phase: $0.phase, durationSeconds: $0.durationSeconds,
                sizeBytes: $0.sizeBytes)
        }
        let known = Set(result.map(\.id))
        for video in visit.serverVideos ?? [] where video.uploaded && !known.contains(video.id.lowercased()) {
            result.append(
                ShareableVideo(
                    id: video.id.lowercased(), phase: video.phase, durationSeconds: video.durationSeconds,
                    sizeBytes: video.sizeBytes))
        }
        return result.sorted { ($0.phase == .before ? 0 : 1) < ($1.phase == .before ? 0 : 1) }
    }
}

/// Ein Video, das in einen Link gehen kann.
struct ShareableVideo: Equatable, Identifiable, Sendable {
    var id: String
    var phase: PhotoPhase
    var durationSeconds: Int?
    var sizeBytes: Int

    /// „Vorher · 12:34 · 412,3 MB“
    var title: String {
        [phase.label, durationSeconds.map(VideoFormat.duration), VideoFormat.size(sizeBytes)]
            .compactMap { $0 }
            .joined(separator: " · ")
    }
}
