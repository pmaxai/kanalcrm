import Foundation
import Testing

@testable import KanalCRM

/// Ein Rechenbeispiel aus `packages/contracts/examples/billing-examples.json`.
private struct Example: Decodable {
    struct Facts: Decodable {
        var workStartedAt: String
        var workEndedAt: String
        var outcome: VisitOutcome
        var distanceKm: Int
        var customItems: [CustomItem]
    }

    struct Expected: Decodable {
        var workMinutes: Int
        var lineItems: [LineItem]
        var netTotalCents: Int
        var surcharge: Surcharge?
        var vatCents: Int
        var grossTotalCents: Int
    }

    var name: String
    var period: PricePeriod
    var discountPercent: Int?
    var vatPercent: Int
    var facts: Facts
    var expected: Expected
}

private final class BundleMarker {}

private func instant(_ text: String) -> Date {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime]
    return formatter.date(from: text) ?? .distantPast
}

/// Die App muss genau so rechnen wie das CRM: dieselben Beispiele, dieselben Positionen und Beträge.
struct BillingExampleTests {
    private func examples() throws -> [Example] {
        let url = try #require(
            Bundle(for: BundleMarker.self).url(forResource: "billing-examples", withExtension: "json"))
        struct File: Decodable { var examples: [Example] }
        return try JSONDecoder().decode(File.self, from: Data(contentsOf: url)).examples
    }

    @Test func calculatesEveryExampleLikeTheCRM() throws {
        let examples = try examples()
        #expect(examples.count > 10)
        for example in examples {
            let facts = BillingFacts(
                workStartedAt: instant(example.facts.workStartedAt),
                workEndedAt: instant(example.facts.workEndedAt),
                outcome: example.facts.outcome,
                distanceKm: example.facts.distanceKm,
                customItems: example.facts.customItems
            )
            let result = PriceCalculator.calculate(
                example.period, facts, discountPercent: example.discountPercent, vatPercent: example.vatPercent)
            let expected = example.expected
            #expect(result.workMinutes == expected.workMinutes, "\(example.name)")
            #expect(result.lineItems == expected.lineItems, "\(example.name)")
            #expect(result.netTotalCents == expected.netTotalCents, "\(example.name)")
            #expect(result.surcharge == expected.surcharge, "\(example.name)")
            #expect(result.vatCents == expected.vatCents, "\(example.name)")
            #expect(result.grossTotalCents == expected.grossTotalCents, "\(example.name)")
        }
    }
}

struct PriceCalculatorTests {
    @Test func roundsHalfUpToWholeCents() {
        #expect(PriceCalculator.percent(10, of: 18535) == 1854)
        #expect(PriceCalculator.percent(70, of: 21950) == 15365)
        #expect(PriceCalculator.percent(0, of: 18500) == 0)
    }

    @Test func countsStartedMinutesToTheMillisecond() {
        let start = instant("2026-12-15T08:00:00Z")
        #expect(PriceCalculator.minutes(from: start, to: start.addingTimeInterval(30 * 60)) == 30)
        #expect(PriceCalculator.minutes(from: start, to: start.addingTimeInterval(30 * 60 + 0.001)) == 31)
        #expect(PriceCalculator.minutes(from: start, to: start.addingTimeInterval(-60)) == 0)
    }

    @Test func nightMayRunOverMidnight() {
        #expect(PriceCalculator.atNight("18:00", start: "18:00", end: "07:00"))
        #expect(PriceCalculator.atNight("06:59", start: "18:00", end: "07:00"))
        #expect(!PriceCalculator.atNight("07:00", start: "18:00", end: "07:00"))
        #expect(PriceCalculator.atNight("23:00", start: "22:00", end: "23:30"))
        #expect(!PriceCalculator.atNight("12:00", start: "12:00", end: "12:00"))
    }
}

struct AustrianHolidayTests {
    @Test func findsEasterAndTheHolidaysThatFollowIt() {
        let easter2026 = AustrianHolidays.easterSunday(2026)
        #expect(easter2026.month == 4 && easter2026.day == 5)
        let easter2027 = AustrianHolidays.easterSunday(2027)
        #expect(easter2027.month == 3 && easter2027.day == 28)
        #expect(AustrianHolidays.name(on: "2026-04-06") == "Ostermontag")
        #expect(AustrianHolidays.name(on: "2026-05-14") == "Christi Himmelfahrt")
        #expect(AustrianHolidays.name(on: "2026-05-25") == "Pfingstmontag")
        #expect(AustrianHolidays.name(on: "2026-06-04") == "Fronleichnam")
        #expect(AustrianHolidays.name(on: "2027-03-29") == "Ostermontag")
    }

    @Test func knowsThirteenHolidaysButNotChristmasEve() {
        #expect(AustrianHolidays.holidays(in: 2026).count == 13)
        #expect(AustrianHolidays.name(on: "2026-12-26") == "Stefanitag")
        #expect(AustrianHolidays.name(on: "2026-12-24") == nil)
        #expect(AustrianHolidays.name(on: "2026-12-31") == nil)
    }
}

struct MoneyTests {
    @Test func showsAmountsTheAustrianWay() {
        #expect(Money.text(18500) == "185,00 €")
        #expect(Money.text(123450) == "1.234,50 €")
        #expect(Money.text(123_456_789) == "1.234.567,89 €")
        #expect(Money.text(35) == "0,35 €")
        #expect(Money.text(-3732) == "−37,32 €")
    }
}

struct VisitPricesTests {
    let period = PricePeriod(
        validFrom: "2026-01-01", flatRateCents: 18500, includedMinutes: 30, includedKilometers: 20,
        noSuccessCents: 7500, extraQuarterHourCents: 3450, perKilometerCents: 280, surchargePercent: 70,
        nightStart: "18:00", nightEnd: "07:00")

    @Test func listsThePricesToTellTheCustomer() {
        let prices = VisitPrices(priceListName: "Website", period: period, vatPercent: 0)
        #expect(
            prices.rows.map { "\($0.title): \($0.value)" } == [
                "Einsatz zum Fixpreis: 185,00 €",
                "Jede weitere angefangene Viertelstunde: 34,50 €",
                "Anfahrt über 20 km: 2,80 €",
                "Kein Erfolg: 75,00 €",
                "Zuschlag nachts, Sonn- und Feiertag: +70 %",
            ])
        #expect(prices.rows.first?.detail == "inkl. 30 Minuten Arbeitszeit und Anfahrt bis 20 km")
        #expect(
            prices.footnote
                == "Preisliste „Website“, Preise ab 01.01.2026. Endpreise, umsatzsteuerbefreit (Kleinunternehmer).")
    }

    @Test func showsDiscountAndVat() {
        var noSurcharge = period
        noSurcharge.surchargePercent = 0
        let prices = VisitPrices(
            priceListName: "Rahmenvertrag", period: noSurcharge, discountPercent: 10, vatPercent: 20)
        #expect(Array(prices.rows.map(\.value).suffix(2)) == ["75,00 €", "−10 %"])
        #expect(prices.footnote.hasSuffix("Preise ohne Umsatzsteuer, dazu 20 % USt."))
        let unknown = VisitPrices(priceListName: "Website", period: period)
        #expect(unknown.footnote.hasSuffix("Preise ab 01.01.2026. Preise ohne Umsatzsteuer."))
    }

    @Test func calculatesWithDiscountAndVat() {
        let prices = VisitPrices(
            priceListName: "Rahmenvertrag", period: period, discountPercent: 10, vatPercent: 20)
        let facts = BillingFacts(
            workStartedAt: instant("2026-12-16T09:00:00Z"), workEndedAt: instant("2026-12-16T09:30:00Z"),
            outcome: .success, distanceKm: 10,
            customItems: [CustomItem(description: "Kleinmaterial", quantity: 1, unitPriceCents: 35)])
        let result = prices.calculate(facts)
        #expect(result.netTotalCents == 16681)
        #expect(result.vatCents == 3336)
        #expect(result.grossTotalCents == 20017)
    }
}
