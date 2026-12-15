import Foundation

/// Anzeige und Tagesgrenzen in `Europe/Vienna`, mit österreichischen Monatsnamen („Jänner“).
/// Gespeichert und übertragen wird in UTC.
enum Vienna {
    static let timeZone = TimeZone(identifier: "Europe/Vienna") ?? .gmt
    static let locale = Locale(identifier: "de_AT")

    static var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        calendar.locale = locale
        return calendar
    }

    static func startOfDay(_ date: Date) -> Date {
        calendar.startOfDay(for: date)
    }

    static func adding(days: Int, to date: Date) -> Date {
        calendar.date(byAdding: .day, value: days, to: date) ?? date.addingTimeInterval(Double(days) * 86_400)
    }

    /// „08:15“
    static func time(_ date: Date) -> String {
        format(date, "HH:mm")
    }

    /// „08:00–09:30“
    static func timeRange(from start: Date, to end: Date) -> String {
        "\(time(start))–\(time(end))"
    }

    /// „15.12.2026“
    static func date(_ date: Date) -> String {
        format(date, "dd.MM.yyyy")
    }

    /// „15.12.2026, 08:15“
    static func timestamp(_ date: Date) -> String {
        format(date, "dd.MM.yyyy, HH:mm")
    }

    /// „Heute“, „Morgen“ oder „Donnerstag, 17. Dezember“.
    static func dayTitle(_ day: Date, today: Date) -> String {
        let viennese = Self.calendar
        if viennese.isDate(day, inSameDayAs: today) { return "Heute" }
        if viennese.isDate(day, inSameDayAs: adding(days: 1, to: startOfDay(today))) { return "Morgen" }
        return format(day, "EEEE, d. MMMM")
    }

    private static func format(_ date: Date, _ pattern: String) -> String {
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.locale = locale
        formatter.timeZone = timeZone
        formatter.dateFormat = pattern
        return formatter.string(from: date)
    }
}
