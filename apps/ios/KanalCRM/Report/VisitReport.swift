import Foundation
import KanalAPI

/// Wo der Schaden liegt.
enum ReportSide: String, Codable, Hashable, CaseIterable, Identifiable, Sendable {
    case inside
    case outside
    case both

    var id: String { rawValue }

    var label: String {
        switch self {
        case .inside: "Innen"
        case .outside: "Außen"
        case .both: "Innen und außen"
        }
    }
}

/// Wie der Einsatz ausgegangen ist.
enum ReportResult: String, Codable, Hashable, CaseIterable, Identifiable, Sendable {
    case resolved
    case notResolved = "not_resolved"
    case recommendation

    var id: String { rawValue }

    var label: String {
        switch self {
        case .resolved: "Behoben"
        case .notResolved: "Nicht behoben"
        case .recommendation: "Empfehlung"
        }
    }
}

/// Was der Techniker im Bericht festhält: wo, Symptome, Ursache, Maßnahmen und Ergebnis. Gewählte
/// Ursachen und Verfahren sind Text, so wie das CRM sie festhält.
struct ReportFacts: Codable, Hashable, Sendable {
    var side: ReportSide
    var symptoms: String?
    var causes: [String]
    var causeNote: String?
    var methods: [String]
    var measures: String?
    var result: ReportResult
    var resultNote: String?

    /// „Fett, Ablagerungen · Behoben“
    var summary: String {
        let cause = causes.isEmpty ? (causeNote ?? "") : causes.joined(separator: ", ")
        return cause.isEmpty ? result.label : "\(cause) · \(result.label)"
    }
}

/// Auswahl und Textbausteine aus dem CRM, damit der Bericht auch ohne Netz geht.
struct ReportCatalog: Codable, Hashable, Sendable {
    var causes: [String]
    var methods: [String]
    var symptomSnippets: [String]
    var measureSnippets: [String]
    var resultSnippets: [String]

    /// Ohne Vorlagen aus dem CRM, etwa bei einem älteren Server: nur Freitext.
    static let empty = ReportCatalog(
        causes: [], methods: [], symptomSnippets: [], measureSnippets: [], resultSnippets: [])
}

/// Ein Widerspruch: Das Büro hat den Bericht geändert, bevor der aus der App angekommen ist.
struct ReportConflict: Codable, Equatable, Sendable {
    var visitId: String
    /// Was der Techniker erfasst hat.
    var mine: ReportFacts
    /// Was jetzt im CRM steht; `nil`, wenn dort keiner mehr steht.
    var office: ReportFacts?
}

/// Ein Bericht, der noch zum CRM muss, mit dem Stand des CRM, auf dem er beruht.
struct PendingVisitReport: Codable, Equatable, Sendable {
    var facts: ReportFacts
    /// Was das CRM beim Erfassen kannte; `nil`, wenn noch kein Bericht erfasst war.
    var base: ReportFacts?
}

extension ReportFacts {
    /// Aus dem CRM; `nil`, solange kein Bericht erfasst ist.
    init?(_ report: Components.Schemas.VisitReport) {
        guard report.recorded,
            let side = report.side.flatMap({ ReportSide(rawValue: $0.rawValue) }),
            let result = report.result.flatMap({ ReportResult(rawValue: $0.rawValue) })
        else { return nil }
        self.init(
            side: side,
            symptoms: report.symptoms,
            causes: report.causes,
            causeNote: report.causeNote,
            methods: report.methods,
            measures: report.measures,
            result: result,
            resultNote: report.resultNote
        )
    }
}

extension ReportCatalog {
    init(_ catalog: Components.Schemas.ReportCatalog) {
        self.init(
            causes: catalog.causes,
            methods: catalog.methods,
            symptomSnippets: catalog.snippets.symptoms,
            measureSnippets: catalog.snippets.measures,
            resultSnippets: catalog.snippets.result
        )
    }
}
