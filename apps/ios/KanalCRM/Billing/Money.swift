import Foundation

/// Geldbeträge sind ganze Cent (CLAUDE.md, Regel 8), angezeigt österreichisch wie im Büro: „1.234,50 €“.
enum Money {
    /// 123450 → „1.234,50 €“, -3732 → „−37,32 €“
    static func text(_ cents: Int) -> String {
        let sign = cents < 0 ? "−" : ""
        let absolute = cents.magnitude
        let euros = String(absolute / 100)
        var grouped = ""
        for (index, digit) in euros.enumerated() {
            if index > 0, (euros.count - index) % 3 == 0 {
                grouped.append(".")
            }
            grouped.append(digit)
        }
        let rest = absolute % 100
        return "\(sign)\(grouped),\(rest < 10 ? "0" : "")\(rest) €"
    }

    /// 1290 → „12,90“ für Eingabefelder.
    static func input(_ cents: Int) -> String {
        String(text(cents).dropLast(2))
    }

    /// „185“, „185,5“, „1.234,50“, „12,90 €“ → Cent. Das Komma trennt die Cent, Punkte nur Tausender;
    /// alles andere (z. B. „12.50“) ergibt `nil`, damit kein Betrag still falsch gelesen wird. Wie im Büro.
    static func cents(from text: String) -> Int? {
        let value = text.filter { !$0.isWhitespace && $0 != "€" }
        let parts = value.split(separator: ",", omittingEmptySubsequences: false)
        guard parts.count <= 2, let whole = parts.first, !whole.isEmpty else { return nil }
        let groups = whole.split(separator: ".", omittingEmptySubsequences: false)
        let digits: String
        if groups.count == 1 {
            digits = String(whole)
        } else {
            guard let first = groups.first, (1...3).contains(first.count),
                groups.dropFirst().allSatisfy({ $0.count == 3 })
            else { return nil }
            digits = groups.joined()
        }
        guard digits.allSatisfy(\.isASCIIDigit), digits.count <= 9, let euros = Int(digits) else { return nil }
        var cents = 0
        if parts.count == 2 {
            let fraction = parts[1]
            guard (1...2).contains(fraction.count), fraction.allSatisfy(\.isASCIIDigit),
                let value = Int(fraction)
            else { return nil }
            cents = fraction.count == 1 ? value * 10 : value
        }
        return euros * 100 + cents
    }
}

private extension Character {
    var isASCIIDigit: Bool {
        ("0"..."9").contains(self)
    }
}
