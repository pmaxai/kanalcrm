import Foundation
import UIKit

/// Ergebnis eines Hintergrund-Uploads, bis die App es abholt.
struct VideoTransferResult: Codable, Equatable, Sendable {
    var id: UUID
    /// HTTP-Status des CRM; `nil` bei Netzfehler oder Abbruch.
    var status: Int?
}

/// Lädt Videos im Hintergrund hoch, auch wenn die App geschlossen ist (ADR 0025).
protocol VideoTransferring: AnyObject, Sendable {
    func start(id: UUID, file: URL, contentType: String, to url: URL, overCellular: Bool)
    /// Videos, die das System gerade hochlädt oder dafür vorgemerkt hat.
    func runningIDs() async -> Set<UUID>
    /// Die Ergebnisse seit dem letzten Abholen; danach sind sie weg.
    func takeResults() -> [VideoTransferResult]
    func cancelAll()
}

/// Hintergrund-Sitzung des Systems: Es lädt die Datei mit dem Ticket hoch, im WLAN oder, wenn
/// erlaubt, über Mobilfunk, und weckt die App danach. Die Ergebnisse landen in einer Datei, weil
/// die App dabei ohne Oberfläche und ohne Anmeldung laufen kann.
final class VideoTransfer: NSObject, URLSessionDataDelegate, VideoTransferring, @unchecked Sendable {
    static let identifier = "com.antalyse.kanalcrm.videos"
    /// Kommt nach jedem fertigen Upload, aus einem beliebigen Thread.
    static let finished = Notification.Name("KanalCRMVideoTransferFinished")
    static let shared = VideoTransfer(directory: FileVideoStore.live.directory)

    private let lock = NSLock()
    private let results: URL
    // Einmal im Initialisierer gesetzt, danach nur gelesen.
    private var session: URLSession!

    init(directory: URL) {
        results = directory.appending(path: "transfer-results.json")
        super.init()
        let configuration = URLSessionConfiguration.background(withIdentifier: Self.identifier)
        configuration.sessionSendsLaunchEvents = true
        configuration.isDiscretionary = false
        // Eine Woche Geduld, etwa übers Wochenende ohne WLAN; so lange gilt auch das Ticket.
        configuration.timeoutIntervalForResource = 7 * 24 * 60 * 60
        session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    }

    func start(id: UUID, file: URL, contentType: String, to url: URL, overCellular: Bool) {
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        // Nur im WLAN heißt auch: kein Hotspot über das Handy.
        request.allowsCellularAccess = overCellular
        request.allowsExpensiveNetworkAccess = overCellular
        let task = session.uploadTask(with: request, fromFile: file)
        task.taskDescription = id.uuidString
        task.resume()
    }

    func runningIDs() async -> Set<UUID> {
        let tasks = await session.allTasks
        return Set(
            tasks
                .filter { $0.state == .running || $0.state == .suspended }
                .compactMap { $0.taskDescription.flatMap(UUID.init(uuidString:)) })
    }

    func takeResults() -> [VideoTransferResult] {
        lock.withLock {
            let stored = load()
            try? FileManager.default.removeItem(at: results)
            return stored
        }
    }

    func cancelAll() {
        session.getAllTasks { tasks in
            for task in tasks { task.cancel() }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        guard let id = task.taskDescription.flatMap(UUID.init(uuidString:)) else { return }
        let status = error == nil ? (task.response as? HTTPURLResponse)?.statusCode : nil
        lock.withLock {
            var stored = load()
            stored.append(VideoTransferResult(id: id, status: status))
            try? FileManager.default.createDirectory(
                at: results.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? JSONEncoder().encode(stored).write(
                to: results, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
        NotificationCenter.default.post(name: Self.finished, object: nil)
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        Task { @MainActor in
            BackgroundEvents.finish()
        }
    }

    private func load() -> [VideoTransferResult] {
        guard let data = try? Data(contentsOf: results) else { return [] }
        return (try? JSONDecoder().decode([VideoTransferResult].self, from: data)) ?? []
    }
}

/// Das System wartet nach dem Wecken, bis die App die Ergebnisse gesichert hat.
@MainActor
enum BackgroundEvents {
    static var completion: (() -> Void)?

    static func finish() {
        let handler = completion
        completion = nil
        handler?()
    }
}

/// Nimmt das Wecken für fertige Hintergrund-Uploads entgegen.
@MainActor
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        handleEventsForBackgroundURLSession identifier: String,
        completionHandler: @escaping () -> Void
    ) {
        guard identifier == VideoTransfer.identifier else {
            completionHandler()
            return
        }
        BackgroundEvents.completion = completionHandler
        // Verbindet die Sitzung wieder, damit die Ergebnisse ankommen.
        _ = VideoTransfer.shared
    }
}
