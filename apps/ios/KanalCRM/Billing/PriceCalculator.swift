import Foundation

enum VisitOutcome: String, Codable, Hashable, Sendable {
    case success
    case noSuccess = "no_success"
}

/// Freie Position: Text, Menge und Einzelpreis außerhalb der Preisliste, z. B. Material.
struct CustomItem: Codable, Hashable, Sendable {
    var description: String
    var quantity: Int
    var unitPriceCents: Int
}

/// Was der Techniker zur Abrechnung erfasst.
struct BillingFacts: Codable, Hashable, Sendable {
    var workStartedAt: Date
    var workEndedAt: Date
    var outcome: VisitOutcome
    var distanceKm: Int
    var customItems: [CustomItem]

    /// Gleich bis auf die Millisekunde, so genau, wie das CRM Zeitpunkte speichert.
    func matches(_ other: BillingFacts) -> Bool {
        func ms(_ date: Date) -> Int64 { Int64((date.timeIntervalSince1970 * 1000).rounded()) }
        return ms(workStartedAt) == ms(other.workStartedAt) && ms(workEndedAt) == ms(other.workEndedAt)
            && outcome == other.outcome && distanceKm == other.distanceKm && customItems == other.customItems
    }
}

struct LineItem: Codable, Hashable, Sendable {
    enum Kind: String, Codable, Hashable, Sendable {
        case flatRate = "flat_rate"
        case extraQuarterHours = "extra_quarter_hours"
        case noSuccess = "no_success"
        case mileage
        case custom
        case surcharge
        case discount
    }

    var kind: Kind
    var description: String
    var quantity: Int
    var unitPriceCents: Int
    var amountCents: Int
}

struct Surcharge: Codable, Hashable, Sendable {
    enum Reason: String, Codable, Hashable, Sendable {
        case night
        case sunday
        case publicHoliday = "public_holiday"
    }

    var percent: Int
    var reasons: [Reason]
    var holiday: String?
}

struct Calculation: Hashable, Sendable {
    var workMinutes: Int
    var lineItems: [LineItem]
    /// Nettogesamtbetrag einschließlich Zuschlag und Abschlag.
    var netTotalCents: Int
    var surcharge: Surcharge?
    var vatCents: Int
    var grossTotalCents: Int
}

/// Rechnet eine Abrechnung nach denselben Regeln wie das CRM (`apps/api/src/billing/calculate.ts`).
/// Verbindlich ist die Rechnung des CRM; die App rechnet, damit der Techniker ohne Netz Auskunft
/// geben kann. Beide Seiten prüfen sich an `packages/contracts/examples/billing-examples.json`.
enum PriceCalculator {
    /// Prozent eines Betrags in Cent, kaufmännisch auf ganze Cent gerundet (CLAUDE.md, Regel 8).
    static func percent(_ percent: Int, of cents: Int) -> Int {
        let scaled = cents * percent + 50
        return scaled >= 0 ? scaled / 100 : -((-scaled + 99) / 100)
    }

    /// Ob eine Uhrzeit „HH:MM“ in der Nachtzeit liegt; die Nachtzeit darf über Mitternacht gehen.
    static func atNight(_ time: String, start: String, end: String) -> Bool {
        if start == end { return false }
        return start < end ? time >= start && time < end : time >= start || time < end
    }

    /// Positionen in der Reihenfolge der Rechnung. Allein der Arbeitsbeginn vor Ort entscheidet über
    /// den Zuschlag; der Abschlag gilt zuletzt, auf alles einschließlich Zuschlag.
    static func calculate(
        _ period: PricePeriod,
        _ facts: BillingFacts,
        discountPercent: Int? = nil,
        vatPercent: Int = 0
    ) -> Calculation {
        let workMinutes = minutes(from: facts.workStartedAt, to: facts.workEndedAt)
        var items: [LineItem] = []
        func add(_ kind: LineItem.Kind, _ description: String, _ quantity: Int, _ unit: Int) {
            items.append(
                LineItem(
                    kind: kind, description: description, quantity: quantity, unitPriceCents: unit,
                    amountCents: quantity * unit))
        }

        switch facts.outcome {
        case .success:
            add(
                .flatRate,
                "Einsatz zum Fixpreis (inkl. \(period.includedMinutes) Minuten Arbeitszeit und Anfahrt bis \(period.includedKilometers) km)",
                1, period.flatRateCents)
            let extra = max(0, workMinutes - period.includedMinutes)
            let quarters = (extra + 14) / 15
            if quarters > 0 {
                add(.extraQuarterHours, "Jede weitere angefangene Viertelstunde", quarters, period.extraQuarterHourCents)
            }
        case .noSuccess:
            add(.noSuccess, "Kein Erfolg (Anfahrt bis \(period.includedKilometers) km)", 1, period.noSuccessCents)
        }
        let extraKm = max(0, facts.distanceKm - period.includedKilometers)
        if extraKm > 0 {
            add(
                .mileage, "Anfahrt über \(period.includedKilometers) km, je km einfache Strecke", extraKm,
                period.perKilometerCents)
        }
        for item in facts.customItems {
            add(.custom, item.description, item.quantity, item.unitPriceCents)
        }

        let net = items.reduce(0) { $0 + $1.amountCents }
        let start = wallClock(facts.workStartedAt)
        let holiday = AustrianHolidays.name(on: start.day)
        var reasons: [Surcharge.Reason] = []
        if atNight(start.time, start: period.nightStart, end: period.nightEnd) { reasons.append(.night) }
        if start.sunday { reasons.append(.sunday) }
        if holiday != nil { reasons.append(.publicHoliday) }

        var total = net
        var surcharge: Surcharge?
        if !reasons.isEmpty, period.surchargePercent > 0 {
            let labels = reasons.map { reason in
                switch reason {
                case .night: "nachts"
                case .sunday: "Sonntag"
                case .publicHoliday: "Feiertag \(holiday ?? "")"
                }
            }
            let amount = percent(period.surchargePercent, of: net)
            add(.surcharge, "Zuschlag \(period.surchargePercent) % (\(labels.joined(separator: ", ")))", 1, amount)
            total += amount
            surcharge = Surcharge(percent: period.surchargePercent, reasons: reasons, holiday: holiday)
        }
        if let discountPercent, discountPercent != 0 {
            let amount = percent(discountPercent, of: total)
            add(.discount, "Abschlag \(discountPercent) %", 1, -amount)
            total -= amount
        }
        let vat = percent(vatPercent, of: total)
        return Calculation(
            workMinutes: workMinutes, lineItems: items, netTotalCents: total, surcharge: surcharge,
            vatCents: vat, grossTotalCents: total + vat)
    }

    /// Angefangene Minuten zwischen zwei Zeitpunkten, auf Millisekunden genau wie im CRM.
    static func minutes(from start: Date, to end: Date) -> Int {
        let milliseconds = milliseconds(end) - milliseconds(start)
        return milliseconds <= 0 ? 0 : Int((milliseconds + 59_999) / 60_000)
    }

    private static func milliseconds(_ date: Date) -> Int64 {
        Int64((date.timeIntervalSince1970 * 1000).rounded())
    }

    /// Kalendertag, Uhrzeit und Sonntag in Wien (CLAUDE.md, Regel 9).
    private static func wallClock(_ instant: Date) -> (day: String, time: String, sunday: Bool) {
        let parts = Vienna.calendar.dateComponents([.year, .month, .day, .hour, .minute, .weekday], from: instant)
        let day = AustrianHolidays.key(parts.year ?? 0, parts.month ?? 1, parts.day ?? 1)
        let time = String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
        return (day, time, parts.weekday == 1)
    }
}
