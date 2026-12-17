import AVFoundation
import CoreTransferable
import CryptoKit
import Foundation
import UniformTypeIdentifiers

/// Ein Video der Kanalkamera, aus der Fotomediathek übernommen (ADR 0025). Die Kopie liegt in der
/// App, bis das CRM das Original mit stimmender Prüfsumme hat; danach ist es nur noch in der
/// Mediathek und im CRM.
struct LocalVideo: Codable, Equatable, Identifiable, Sendable {
    enum State: String, Codable, Sendable {
        /// Noch nicht beim CRM angemeldet.
        case waiting
        /// Angemeldet; das Hochladen steht aus oder läuft im Hintergrund.
        case registered
        /// Das CRM hat das Original mit stimmender Prüfsumme abgelegt.
        case uploaded
        /// Das CRM nimmt das Video nicht an; `message` sagt warum.
        case rejected
    }

    var id: UUID
    var visitId: String
    var phase: PhotoPhase
    /// SHA-256 des unveränderten Originals, beim Übernehmen gebildet, kleingeschrieben.
    var sha256: String
    var sizeBytes: Int
    /// `video/mp4` oder `video/quicktime`.
    var contentType: String
    var fileExtension: String
    /// Wann das iPhone das Video übernommen und die Prüfsumme gebildet hat.
    var capturedAt: Date
    /// Aufnahmezeit laut Datei, sofern sie drinsteht.
    var recordedAt: Date?
    var durationSeconds: Int?
    var device: String
    var state: State
    var message: String?
    /// Ticket für den Hintergrund-Upload, statt des Zugriffstokens (ADR 0025).
    var ticket: String?
    var ticketExpiresAt: Date?
    /// Seit wann das System das Video im Hintergrund hochlädt; `nil`, solange es nicht läuft.
    var uploadStartedAt: Date?
    /// Wie oft das CRM eine abweichende Prüfsumme gemeldet hat; nach drei Mal ist Schluss.
    var failures: Int?

    var isPending: Bool { state == .waiting || state == .registered }
}

/// Ein Video laut CRM, auch eines anderer Techniker; ohne entfernte.
struct ServerVideo: Codable, Hashable, Identifiable, Sendable {
    var id: String
    var phase: PhotoPhase
    var uploaded: Bool
    var durationSeconds: Int?
    var sizeBytes: Int
    var capturedBy: String
}

/// Formate, die das CRM annimmt, nach der Endung der Datei aus der Mediathek.
enum VideoFormat {
    static let maxBytes = 2_000_000_000

    static func contentType(forExtension fileExtension: String) -> String? {
        switch fileExtension.lowercased() {
        case "mp4", "m4v": "video/mp4"
        case "mov", "qt": "video/quicktime"
        default: nil
        }
    }

    /// „12:34“, ab einer Stunde „1:02:05“.
    static func duration(_ seconds: Int) -> String {
        let hours = seconds / 3600
        let minutes = (seconds % 3600) / 60
        let rest = seconds % 60
        return hours > 0
            ? String(format: "%d:%02d:%02d", hours, minutes, rest)
            : String(format: "%d:%02d", minutes, rest)
    }

    /// „412,3 MB“, Megabyte wie in der Dateien-App.
    static func size(_ bytes: Int) -> String {
        let megabytes = Double(bytes) / 1_000_000
        return megabytes.formatted(.number.precision(.fractionLength(1)).locale(Locale(identifier: "de_AT")))
            + " MB"
    }
}

/// Prüfsumme, Größe, Aufnahmezeit und Länge eines Videos, ohne es ganz in den Speicher zu laden.
enum VideoFacts {
    struct Facts: Sendable, Equatable {
        var sha256: String
        var sizeBytes: Int
        var recordedAt: Date?
        var durationSeconds: Int?
    }

    static func read(_ url: URL) async throws -> Facts {
        let (sha256, size) = try await Task.detached(priority: .userInitiated) {
            try checksum(of: url)
        }.value
        let asset = AVURLAsset(url: url)
        var seconds: Int?
        if let duration = try? await asset.load(.duration), duration.isNumeric {
            seconds = Int(duration.seconds.rounded())
        }
        var recordedAt: Date?
        if let item = (try? await asset.load(.creationDate)) ?? nil {
            recordedAt = (try? await item.load(.dateValue)) ?? nil
        }
        return Facts(sha256: sha256, sizeBytes: size, recordedAt: recordedAt, durationSeconds: seconds)
    }

    /// SHA-256 in Stücken von 4 MB, damit auch 2 GB nicht in den Speicher müssen.
    static func checksum(of url: URL) throws -> (String, Int) {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var hasher = SHA256()
        var size = 0
        while let chunk = try handle.read(upToCount: 4 * 1024 * 1024), !chunk.isEmpty {
            hasher.update(data: chunk)
            size += chunk.count
        }
        let hex = hasher.finalize().map { String(format: "%02x", $0) }.joined()
        return (hex, size)
    }
}

/// Die Datei aus der Fotomediathek, unverändert, als Kopie im temporären Verzeichnis der App.
struct PickedVideo: Transferable, Sendable {
    let url: URL

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .movie) { received in
            let name = "\(UUID().uuidString).\(received.file.pathExtension.lowercased())"
            let target = FileManager.default.temporaryDirectory.appending(path: name)
            try FileManager.default.copyItem(at: received.file, to: target)
            return PickedVideo(url: target)
        }
    }
}

/// Wo die App Videos und ihre Kopien ablegt.
protocol VideoStore: Sendable {
    func load() -> [LocalVideo]
    func save(_ videos: [LocalVideo]) throws
    /// Übernimmt die Datei unter der Kennung des Videos und gibt ihren Ort zurück.
    func adopt(_ file: URL, id: UUID, fileExtension: String) throws -> URL
    func file(id: UUID, fileExtension: String) -> URL
    func remove(id: UUID, fileExtension: String)
}

/// Unter Application Support, beim Abmelden gelöscht. Die Videos sind bis zum ersten Entsperren
/// nach dem Neustart geschützt, damit das System sie auch bei gesperrtem iPhone hochladen kann.
struct FileVideoStore: VideoStore {
    let directory: URL

    static var live: FileVideoStore {
        let base =
            FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return FileVideoStore(directory: base.appending(path: "Visits/Videos"))
    }

    private var index: URL { directory.appending(path: "videos.json") }

    func file(id: UUID, fileExtension: String) -> URL {
        directory.appending(path: "\(id.uuidString).\(fileExtension)")
    }

    func load() -> [LocalVideo] {
        guard let data = try? Data(contentsOf: index) else { return [] }
        return (try? JSONDecoder().decode([LocalVideo].self, from: data)) ?? []
    }

    func save(_ videos: [LocalVideo]) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try JSONEncoder().encode(videos).write(to: index, options: [.atomic, .completeFileProtection])
    }

    func adopt(_ source: URL, id: UUID, fileExtension: String) throws -> URL {
        let files = FileManager.default
        try files.createDirectory(at: directory, withIntermediateDirectories: true)
        let target = file(id: id, fileExtension: fileExtension)
        try files.moveItem(at: source, to: target)
        try files.setAttributes(
            [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: target.path)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var excluded = target
        try excluded.setResourceValues(values)
        return target
    }

    func remove(id: UUID, fileExtension: String) {
        try? FileManager.default.removeItem(at: file(id: id, fileExtension: fileExtension))
    }
}

/// Ob Videos auch über Mobilfunk hochgeladen werden; sonst nur im WLAN (Konzept, Videos).
enum VideoSettings {
    static let cellularKey = "videosOverCellular"
}
