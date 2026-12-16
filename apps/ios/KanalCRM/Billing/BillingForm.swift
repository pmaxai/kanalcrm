import Foundation

/// Eingaben der Abrechnung im Einsatz, wie das Formular sie hält. Geprüft wird wie im CRM, damit
/// eine Abrechnung ohne Netz nicht erst später abgelehnt wird.
struct BillingForm: Equatable {
    struct Item: Identifiable, Equatable {
        var id = UUID()
        var description = ""
        var quantity = "1"
        var price = ""
    }

    enum Field: Hashable {
        case end
        case distance
        case items
        case text(UUID)
        case quantity(UUID)
        case price(UUID)
    }

    static let maxItems = 50
    static let maxDuration: TimeInterval = 24 * 60 * 60

    var outcome: VisitOutcome
    var start: Date
    var end: Date
    var distance: String
    var items: [Item]
    /// Woher die Kilometer kommen, wenn die App sie vorgeschlagen hat.
    var distanceHint: String?
    /// Von wo die Kilometer zählen: Firmensitz oder Außenstelle laut CRM.
    var startPoint: String

    /// Ausgangspunkt: das zuletzt Erfasste; sonst die Zeiten aus „vor Ort“ und „abgeschlossen“ und die
    /// Kilometer, die das CRM ab dem Startpunkt berechnet hat, ohne sie die aus dem letzten
    /// abgerechneten Einsatz am selben Objekt. Beim Abschließen (`endsNow`) endet die Arbeitszeit
    /// jetzt, aber nie vor ihrem Beginn.
    init(facts: BillingFacts?, visit: Visit, onSite: Date?, completed: Date?, now: Date, endsNow: Bool = false) {
        startPoint = visit.route?.from ?? "Firmensitz"
        if let facts {
            outcome = facts.outcome
            start = facts.workStartedAt
            end = endsNow ? max(now, facts.workStartedAt) : facts.workEndedAt
            distance = String(facts.distanceKm)
            items = facts.customItems.map {
                Item(description: $0.description, quantity: String($0.quantity), price: Money.input($0.unitPriceCents))
            }
            distanceHint = nil
            return
        }
        outcome = .success
        start = onSite ?? visit.plannedStart
        end = max(endsNow ? now : completed ?? now, start)
        items = []
        if let route = visit.route, let calculated = route.distanceKm {
            distance = String(calculated)
            distanceHint = "Berechnet vom CRM, \(route.source)."
        } else if let suggested = visit.suggestedDistanceKm {
            distance = String(suggested)
            distanceHint = "Vorschlag aus dem letzten Einsatz an diesem Objekt."
        } else {
            distance = ""
            distanceHint = nil
        }
    }

    /// Die Eingaben als Abrechnung, oder je Feld, was nicht passt. Texte wie im CRM.
    func validated() -> (facts: BillingFacts?, problems: [Field: String]) {
        var problems: [Field: String] = [:]
        if end < start {
            problems[.end] = "Das Arbeitsende muss nach dem Arbeitsbeginn liegen."
        } else if end.timeIntervalSince(start) > Self.maxDuration {
            problems[.end] = "Höchstens 24 Stunden vor Ort; längere Arbeiten bitte als weiteren Einsatz erfassen."
        }

        let kilometres = distance.trimmingCharacters(in: .whitespaces)
        var distanceKm: Int?
        if kilometres.isEmpty {
            problems[.distance] = "Bitte die Kilometer angeben."
        } else if let value = Int(kilometres), value >= 0, kilometres.allSatisfy(\.isNumber) {
            if value > 1000 {
                problems[.distance] = "Höchstens 1000 km."
            } else {
                distanceKm = value
            }
        } else {
            problems[.distance] = "Bitte ganze Kilometer angeben."
        }

        if items.count > Self.maxItems {
            problems[.items] = "Höchstens \(Self.maxItems) Positionen."
        }
        var customItems: [CustomItem] = []
        for item in items {
            let text = item.description.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty {
                problems[.text(item.id)] = "Bitte ausfüllen."
            } else if text.count > 200 {
                problems[.text(item.id)] = "Höchstens 200 Zeichen."
            }
            let quantity = Int(item.quantity.trimmingCharacters(in: .whitespaces))
            switch quantity {
            case nil: problems[.quantity(item.id)] = "Bitte eine ganze Zahl."
            case let value? where value < 1: problems[.quantity(item.id)] = "Mindestens 1."
            case let value? where value > 9999: problems[.quantity(item.id)] = "Höchstens 9999."
            default: break
            }
            let price = Money.cents(from: item.price)
            switch price {
            case nil: problems[.price(item.id)] = "Bitte einen Betrag wie 12,90 angeben."
            case let value? where value > 10_000_000: problems[.price(item.id)] = "Höchstens 100.000,00 €."
            default: break
            }
            if let quantity, let price {
                customItems.append(CustomItem(description: text, quantity: quantity, unitPriceCents: price))
            }
        }

        guard problems.isEmpty, let distanceKm else { return (nil, problems) }
        return (
            BillingFacts(
                workStartedAt: start, workEndedAt: end, outcome: outcome, distanceKm: distanceKm,
                customItems: customItems),
            problems
        )
    }
}

extension BillingFacts {
    /// „Erfolg · 15.12.2026, 08:00–08:45 · 27 km · 1 freie Position“, um zwei Abrechnungen zu vergleichen.
    var summary: String {
        let result = outcome == .success ? "Erfolg" : "Kein Erfolg"
        let time = "\(Vienna.date(workStartedAt)), \(Vienna.timeRange(from: workStartedAt, to: workEndedAt))"
        var parts = [result, time, "\(distanceKm) km"]
        switch customItems.count {
        case 0: break
        case 1: parts.append("1 freie Position")
        case let count: parts.append("\(count) freie Positionen")
        }
        return parts.joined(separator: " · ")
    }
}
