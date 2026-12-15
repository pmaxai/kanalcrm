import Foundation
import KanalAPI

/// Preisstand, wie das CRM ihn mit dem Einsatz schickt. Beträge in Cent, ohne Umsatzsteuer.
struct PricePeriod: Codable, Hashable, Sendable {
    /// Kalendertag „JJJJ-MM-TT“, ab dem die Preise gelten.
    var validFrom: String
    var flatRateCents: Int
    var includedMinutes: Int
    var includedKilometers: Int
    var noSuccessCents: Int
    var extraQuarterHourCents: Int
    var perKilometerCents: Int
    var surchargePercent: Int
    var nightStart: String
    var nightEnd: String
}

/// Preise, die für einen Einsatz gelten. Sie liegen mit dem Einsatz auf dem Gerät, damit der
/// Techniker auch ohne Netz Auskunft geben kann (Entscheidung vom 15.12.2026).
struct VisitPrices: Codable, Hashable, Sendable {
    var priceListName: String
    var period: PricePeriod
    var discountPercent: Int?
    /// Umsatzsteuer in Prozent, 0 bei Kleinunternehmern; `nil`, wenn das CRM keinen Status kennt.
    var vatPercent: Int?

    /// Eine Zeile der Preisübersicht.
    struct Row: Hashable, Sendable {
        var title: String
        var detail: String?
        var value: String
    }

    var rows: [Row] {
        var rows = [
            Row(
                title: "Einsatz zum Fixpreis",
                detail:
                    "inkl. \(period.includedMinutes) Minuten Arbeitszeit und Anfahrt bis \(period.includedKilometers) km",
                value: Money.text(period.flatRateCents)),
            Row(title: "Jede weitere angefangene Viertelstunde", value: Money.text(period.extraQuarterHourCents)),
            Row(
                title: "Anfahrt über \(period.includedKilometers) km", detail: "je km einfache Strecke",
                value: Money.text(period.perKilometerCents)),
            Row(
                title: "Kein Erfolg", detail: "Anfahrt bis \(period.includedKilometers) km",
                value: Money.text(period.noSuccessCents)),
        ]
        if period.surchargePercent > 0 {
            rows.append(
                Row(
                    title: "Zuschlag nachts, Sonn- und Feiertag",
                    detail: "nachts \(period.nightStart)–\(period.nightEnd) Uhr; entscheidend ist der Arbeitsbeginn",
                    value: "+\(period.surchargePercent) %"))
        }
        if let discountPercent {
            rows.append(Row(title: "Abschlag", detail: "auf den Gesamtbetrag", value: "−\(discountPercent) %"))
        }
        return rows
    }

    /// „Preisliste „Website“, Preise ab 01.01.2026.“ und wie die Umsatzsteuer dazukommt.
    var footnote: String {
        let parts = period.validFrom.split(separator: "-")
        let from = parts.count == 3 ? "\(parts[2]).\(parts[1]).\(parts[0])" : period.validFrom
        let vat =
            switch vatPercent {
            case 0?: "Endpreise, umsatzsteuerbefreit (Kleinunternehmer)."
            case let percent?: "Preise ohne Umsatzsteuer, dazu \(percent) % USt."
            case nil: "Preise ohne Umsatzsteuer."
            }
        return "Preisliste „\(priceListName)“, Preise ab \(from). \(vat)"
    }

    /// Was eine Abrechnung mit diesen Preisen kostet.
    func calculate(_ facts: BillingFacts) -> Calculation {
        PriceCalculator.calculate(period, facts, discountPercent: discountPercent, vatPercent: vatPercent ?? 0)
    }
}

extension VisitPrices {
    init(_ prices: Components.Schemas.VisitPrices) {
        let period = prices.period
        self.init(
            priceListName: prices.priceListName,
            period: PricePeriod(
                validFrom: period.validFrom,
                flatRateCents: period.flatRateCents,
                includedMinutes: period.includedMinutes,
                includedKilometers: period.includedKilometers,
                noSuccessCents: period.noSuccessCents,
                extraQuarterHourCents: period.extraQuarterHourCents,
                perKilometerCents: period.perKilometerCents,
                surchargePercent: period.surchargePercent,
                nightStart: period.nightStart,
                nightEnd: period.nightEnd
            ),
            discountPercent: prices.discountPercent,
            vatPercent: prices.vat?.ratePercent
        )
    }
}
