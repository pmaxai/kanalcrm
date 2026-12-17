import CoreGraphics
import Foundation

/// Eine Markierung über einem Foto, als eigene Ebene: Das Original bleibt unverändert (ADR 0023).
/// Punkte sind Anteile des aufrecht angezeigten Fotos, (0, 0) links oben.
struct Marking: Codable, Hashable, Sendable {
    enum Kind: String, Codable, CaseIterable, Identifiable, Sendable {
        case arrow
        case ellipse
        case freehand
        case text

        var id: String { rawValue }

        var label: String {
            switch self {
            case .arrow: "Pfeil"
            case .ellipse: "Kreis"
            case .freehand: "Freihand"
            case .text: "Text"
            }
        }

        var symbol: String {
            switch self {
            case .arrow: "arrow.up.right"
            case .ellipse: "circle"
            case .freehand: "scribble"
            case .text: "textformat"
            }
        }
    }

    enum Color: String, Codable, CaseIterable, Identifiable, Sendable {
        case red
        case yellow
        case white

        var id: String { rawValue }

        var label: String {
            switch self {
            case .red: "Rot"
            case .yellow: "Gelb"
            case .white: "Weiß"
            }
        }

        /// Wie im CRM: #E53935, #FDD835, #FFFFFF.
        var rgb: (red: Double, green: Double, blue: Double) {
            switch self {
            case .red: (red: 0xE5 / 255.0, green: 0x39 / 255.0, blue: 0x35 / 255.0)
            case .yellow: (red: 0xFD / 255.0, green: 0xD8 / 255.0, blue: 0x35 / 255.0)
            case .white: (red: 1.0, green: 1.0, blue: 1.0)
            }
        }
    }

    struct Point: Codable, Hashable, Sendable {
        var x: Double
        var y: Double

        /// Innerhalb des Fotos: Was über den Rand gezogen wird, endet am Rand.
        init(x: Double, y: Double) {
            self.x = min(max(x, 0), 1)
            self.y = min(max(y, 0), 1)
        }

        func distance(to other: Point) -> Double {
            hypot(other.x - x, other.y - y)
        }
    }

    var kind: Kind
    var color: Color
    var points: [Point]
    var text: String?

    /// Wie das CRM prüft: Pfeil und Kreis haben zwei Punkte, Freihand mindestens zwei, Text einen
    /// und einen Text.
    var isValid: Bool {
        switch kind {
        case .arrow, .ellipse: points.count == 2 && text == nil
        case .freehand: (2...MarkingStyle.maxPoints).contains(points.count) && text == nil
        case .text:
            points.count == 1
                && !(text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                && (text ?? "").count <= MarkingStyle.maxTextLength
        }
    }

    /// Ein versehentliches Tippen ergibt keinen Pfeil und keinen Kreis.
    var isBigEnough: Bool {
        switch kind {
        case .arrow, .ellipse:
            guard let first = points.first, let last = points.last else { return false }
            return first.distance(to: last) >= MarkingStyle.minimumSize
        case .freehand:
            return points.count >= 2
        case .text:
            return true
        }
    }
}

/// Wie Markierungen aussehen, gleich in App, Weboberfläche und PDF (ADR 0023). Größen sind Anteile
/// der längeren Seite des angezeigten Fotos.
enum MarkingStyle {
    static let strokeWidth = 0.008
    static let arrowHeadLength = 0.06
    /// Winkel jeder Seite der Pfeilspitze zum Schaft, in Grad.
    static let arrowHeadAngle = 28.0
    static let fontSize = 0.045
    /// Grenzen des CRM
    static let maxPoints = 2000
    static let maxMarkings = 100
    static let maxTextLength = 200
    /// Punkte einer Freihandlinie liegen mindestens so weit auseinander.
    static let pointSpacing = 0.003
    static let minimumSize = 0.01

    /// Die zwei kurzen Linien einer offenen Pfeilspitze bei `to`.
    static func arrowHead(from: CGPoint, to: CGPoint, length: CGFloat) -> (CGPoint, CGPoint) {
        let angle: CGFloat = atan2(to.y - from.y, to.x - from.x)
        let spread = CGFloat(arrowHeadAngle * .pi / 180)
        func side(_ sign: CGFloat) -> CGPoint {
            CGPoint(
                x: to.x - length * cos(angle + sign * spread),
                y: to.y - length * sin(angle + sign * spread))
        }
        return (side(1), side(-1))
    }

    /// Wo ein Foto der Größe `image` in `bounds` steht, wenn es ganz hineinpasst, mittig.
    static func fittedRect(for image: CGSize, in bounds: CGSize) -> CGRect {
        guard image.width > 0, image.height > 0 else { return .zero }
        let scale = min(bounds.width / image.width, bounds.height / image.height)
        let size = CGSize(width: image.width * scale, height: image.height * scale)
        return CGRect(
            x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2,
            width: size.width, height: size.height)
    }

    /// Ein Punkt auf dem Bildschirm als Anteil des Fotos in `rect`.
    static func point(_ location: CGPoint, in rect: CGRect) -> Marking.Point {
        guard rect.width > 0, rect.height > 0 else { return Marking.Point(x: 0, y: 0) }
        return Marking.Point(
            x: Double((location.x - rect.minX) / rect.width),
            y: Double((location.y - rect.minY) / rect.height))
    }

    /// Ein Punkt der Markierung auf dem Bildschirm.
    static func location(_ point: Marking.Point, in rect: CGRect) -> CGPoint {
        CGPoint(
            x: rect.minX + CGFloat(point.x) * rect.width,
            y: rect.minY + CGFloat(point.y) * rect.height)
    }

    /// Hängt einen Punkt an eine Freihandlinie, wenn er weit genug vom letzten weg ist und die
    /// Grenze des CRM nicht überschritten wird.
    static func appending(_ point: Marking.Point, to points: [Marking.Point]) -> [Marking.Point] {
        guard points.count < maxPoints else { return points }
        if let last = points.last, last.distance(to: point) < pointSpacing { return points }
        return points + [point]
    }
}
