import Foundation
import KanalAPI

/// Abrechnung, wie das CRM sie erfasst und berechnet hat. Verbindlich sind diese Positionen.
struct RecordedBilling: Codable, Hashable, Sendable {
    var facts: BillingFacts
    var lineItems: [LineItem]
    /// Nettogesamtbetrag einschließlich Zuschlag und Abschlag.
    var netTotalCents: Int
    /// Es gibt eine Rechnung oder der Auftrag ist verrechnet: Ändern geht nur noch im Büro.
    var locked: Bool
}

extension RecordedBilling {
    init(_ billing: Components.Schemas.MyVisitBilling) {
        self.init(
            facts: BillingFacts(
                workStartedAt: billing.workStartedAt,
                workEndedAt: billing.workEndedAt,
                outcome: VisitOutcome(rawValue: billing.outcome.rawValue) ?? .success,
                distanceKm: billing.distanceKm,
                customItems: billing.customItems.map { CustomItem($0) }
            ),
            lineItems: billing.lineItems.compactMap { LineItem($0) },
            netTotalCents: billing.netTotalCents,
            locked: billing.locked
        )
    }

    /// Aus `GET`/`PUT /api/visits/{visitId}/billing`; `nil`, solange nichts erfasst ist.
    init?(_ billing: Components.Schemas.VisitBilling) {
        guard billing.recorded, let start = billing.workStartedAt, let end = billing.workEndedAt,
            let outcome = billing.outcome, let distance = billing.distanceKm
        else { return nil }
        self.init(
            facts: BillingFacts(
                workStartedAt: start,
                workEndedAt: end,
                outcome: VisitOutcome(rawValue: outcome.rawValue) ?? .success,
                distanceKm: distance,
                customItems: billing.customItems.map { CustomItem($0) }
            ),
            lineItems: billing.lineItems.compactMap { LineItem($0) },
            netTotalCents: billing.netTotalCents,
            locked: billing.invoice != nil
        )
    }
}

extension CustomItem {
    init(_ item: Components.Schemas.CustomLineItem) {
        self.init(description: item.description, quantity: item.quantity, unitPriceCents: item.unitPriceCents)
    }
}

extension LineItem {
    init?(_ item: Components.Schemas.LineItem) {
        guard let kind = Kind(rawValue: item.kind.rawValue) else { return nil }
        self.init(
            kind: kind, description: item.description, quantity: item.quantity,
            unitPriceCents: item.unitPriceCents, amountCents: item.amountCents)
    }
}
