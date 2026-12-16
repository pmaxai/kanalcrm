import Foundation

/// Eingaben des Berichts, wie das Formular sie hält. Geprüft und bereinigt wird wie im CRM, damit ein
/// Bericht ohne Netz nicht erst später abgelehnt wird und der Abgleich mit dem CRM stimmt.
struct ReportForm: Equatable {
    enum Field: Hashable {
        case side
        case causes
        case measures
        case result
        case resultNote
    }

    var side: ReportSide?
    var symptoms: String
    var causes: [String]
    var causeNote: String
    var methods: [String]
    var measures: String
    var result: ReportResult?
    var resultNote: String

    init(facts: ReportFacts?) {
        side = facts?.side
        symptoms = facts?.symptoms ?? ""
        causes = facts?.causes ?? []
        causeNote = facts?.causeNote ?? ""
        methods = facts?.methods ?? []
        measures = facts?.measures ?? ""
        result = facts?.result
        resultNote = facts?.resultNote ?? ""
    }

    /// Hängt einen Textbaustein an, mit Leerzeichen dazwischen.
    static func append(_ snippet: String, to text: String) -> String {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? snippet : "\(trimmed) \(snippet)"
    }

    /// Die Eingaben als Bericht, oder je Feld, was fehlt. Texte wie im CRM.
    func validated() -> (facts: ReportFacts?, problems: [Field: String]) {
        let causes = Self.unique(causes)
        let methods = Self.unique(methods)
        let causeNote = Self.text(causeNote)
        let measures = Self.text(measures)
        let resultNote = Self.text(resultNote)
        var problems: [Field: String] = [:]
        if side == nil {
            problems[.side] = "Bitte innen, außen oder beides wählen."
        }
        if causes.isEmpty && causeNote == nil {
            problems[.causes] = "Bitte eine Ursache wählen oder beschreiben."
        }
        if methods.isEmpty && measures == nil {
            problems[.measures] = "Bitte die Maßnahmen angeben: ein Verfahren wählen oder beschreiben."
        }
        if result == nil {
            problems[.result] = "Bitte das Ergebnis wählen: behoben, nicht behoben oder Empfehlung."
        } else if result != .resolved && resultNote == nil {
            problems[.resultNote] = "Bitte beschreiben, was offen ist oder was empfohlen wird."
        }
        guard problems.isEmpty, let side, let result else { return (nil, problems) }
        return (
            ReportFacts(
                side: side,
                symptoms: Self.text(symptoms),
                causes: causes,
                causeNote: causeNote,
                methods: methods,
                measures: measures,
                result: result,
                resultNote: result == .resolved ? nil : resultNote
            ),
            problems
        )
    }

    /// Ohne Leerzeichen am Rand; leer heißt nicht angegeben.
    private static func text(_ value: String) -> String? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    /// Jede Auswahl einmal, in der gewählten Reihenfolge.
    private static func unique(_ items: [String]) -> [String] {
        var seen = Set<String>()
        return items.compactMap { text($0) }.filter { seen.insert($0).inserted }
    }
}
