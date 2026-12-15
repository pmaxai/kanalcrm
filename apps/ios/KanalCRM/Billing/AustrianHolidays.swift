import Foundation

/// Die 13 gesetzlichen Feiertage in Österreich (Arbeitsruhegesetz), wie im CRM
/// (`apps/api/src/holidays.ts`). Der 24. und 31. Dezember sind keine Feiertage; Oster- und
/// Pfingstsonntag sind ohnehin Sonntage.
enum AustrianHolidays {
    private static let fixed: [(month: Int, day: Int, name: String)] = [
        (1, 1, "Neujahr"),
        (1, 6, "Heilige Drei Könige"),
        (5, 1, "Staatsfeiertag"),
        (8, 15, "Mariä Himmelfahrt"),
        (10, 26, "Nationalfeiertag"),
        (11, 1, "Allerheiligen"),
        (12, 8, "Mariä Empfängnis"),
        (12, 25, "Christtag"),
        (12, 26, "Stefanitag"),
    ]

    private static let afterEaster: [(days: Int, name: String)] = [
        (1, "Ostermontag"),
        (39, "Christi Himmelfahrt"),
        (50, "Pfingstmontag"),
        (60, "Fronleichnam"),
    ]

    /// Ostersonntag im gregorianischen Kalender (Verfahren von Meeus, Jones und Butcher).
    static func easterSunday(_ year: Int) -> (month: Int, day: Int) {
        let a = year % 19
        let b = year / 100
        let c = year % 100
        let d = b / 4
        let e = b % 4
        let f = (b + 8) / 25
        let g = (b - f + 1) / 3
        let h = (19 * a + b - d - g + 15) % 30
        let i = c / 4
        let k = c % 4
        let l = (32 + 2 * e + 2 * i - h - k) % 7
        let m = (a + 11 * h + 22 * l) / 451
        let month = (h + l - 7 * m + 114) / 31
        let day = ((h + l - 7 * m + 114) % 31) + 1
        return (month, day)
    }

    /// Feiertage eines Jahres: „2026-12-25“ → „Christtag“.
    static func holidays(in year: Int) -> [String: String] {
        var result: [String: String] = [:]
        for holiday in fixed {
            result[key(year, holiday.month, holiday.day)] = holiday.name
        }
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = .gmt
        let easter = easterSunday(year)
        guard
            let sunday = utc.date(
                from: DateComponents(year: year, month: easter.month, day: easter.day, hour: 12))
        else { return result }
        for holiday in afterEaster {
            guard let date = utc.date(byAdding: .day, value: holiday.days, to: sunday) else { continue }
            let parts = utc.dateComponents([.year, .month, .day], from: date)
            result[key(parts.year ?? year, parts.month ?? 1, parts.day ?? 1)] = holiday.name
        }
        return result
    }

    /// Name des Feiertags an einem Kalendertag „JJJJ-MM-TT“, sonst `nil`.
    static func name(on day: String) -> String? {
        guard let year = Int(day.prefix(4)) else { return nil }
        return holidays(in: year)[day]
    }

    static func key(_ year: Int, _ month: Int, _ day: Int) -> String {
        String(format: "%04d-%02d-%02d", year, month, day)
    }
}
