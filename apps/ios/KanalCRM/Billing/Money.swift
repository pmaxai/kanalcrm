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
}
