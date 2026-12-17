import UIKit

/// Was im Arbeitsbericht steht (PO, 17.12.2026): Bericht, Zeiten und Positionen mit Preisen, dazu
/// die Unterschriften. Daraus entsteht das PDF auf dem iPhone, so wie der Kunde es unterschreibt.
struct WorkReportContent: Sendable {
    var legalEntity: Visit.LegalEntity?
    var jobNumber: String
    var propertyName: String
    var address: String
    var unit: String?
    var problem: String
    var report: ReportFacts
    var facts: BillingFacts
    /// Positionen und Summen; fehlen, wenn das CRM keine Preise für den Einsatz kennt.
    var calculation: Calculation?
    var vatPercent: Int?
    var technician: Signer
    var technicianStrokes: [[Marking.Point]]
    var customer: Signer?
    var customerStrokes: [[Marking.Point]]
    var customerAbsentReason: String?
    var createdAt: Date
}

/// Auftrag mit Preisinfo oder Abtretungserklärung: der freigegebene Text, beim Auftrag die Preise des
/// Einsatzes, die angekreuzten Bestätigungen und die Unterschriften.
struct LegalTextContent: Sendable {
    var legalEntity: Visit.LegalEntity?
    var jobNumber: String
    var place: String
    var text: LegalText
    /// Preise des Einsatzes, nur beim Auftrag.
    var prices: VisitPrices?
    var technician: Signer
    var technicianStrokes: [[Marking.Point]]
    var customer: Signer?
    var customerStrokes: [[Marking.Point]]
    var customerAbsentReason: String?
    var createdAt: Date
}

/// Zeichnet den Arbeitsbericht als PDF im Format A4, ohne Netz. Das Ergebnis ist das Dokument, das
/// unverändert zum CRM geht (ADR 0024).
@MainActor
enum WorkReportPDF {
    static let page = CGRect(x: 0, y: 0, width: 595.28, height: 841.89)
    private static let margin: CGFloat = 50
    private static var width: CGFloat { page.width - 2 * margin }
    private static var grey: UIColor { UIColor(white: 0.35, alpha: 1) }

    static func render(_ content: WorkReportContent) -> Data {
        pdf(title: "Arbeitsbericht \(content.jobNumber)", author: content.legalEntity?.name) { writer in
            draw(content, with: &writer)
        }
    }

    /// Auftrag mit Preisinfo oder Abtretungserklärung.
    static func render(_ content: LegalTextContent) -> Data {
        pdf(title: "\(content.text.title) \(content.jobNumber)", author: content.legalEntity?.name) { writer in
            draw(content, with: &writer)
        }
    }

    private static func pdf(title: String, author: String?, draw: (inout Writer) -> Void) -> Data {
        let format = UIGraphicsPDFRendererFormat()
        format.documentInfo = [
            kCGPDFContextTitle as String: title,
            kCGPDFContextAuthor as String: author ?? "KanalMax",
            kCGPDFContextCreator as String: "KanalMax CRM",
        ]
        let renderer = UIGraphicsPDFRenderer(bounds: page, format: format)
        return renderer.pdfData { context in
            var writer = Writer(context: context)
            writer.newPage()
            draw(&writer)
        }
    }

    private static func head(_ entity: Visit.LegalEntity?, title: String, subtitle: String, with writer: inout Writer) {
        if let entity {
            writer.text(entity.name, font: .boldSystemFont(ofSize: 13), align: .right)
            let contact = [entity.address.singleLine, entity.phone.map { "Tel. \($0)" }, entity.email]
                .compactMap { $0 }
                .joined(separator: " · ")
            writer.text(contact, font: .systemFont(ofSize: 8.5), color: grey, align: .right)
        }
        writer.space(18)
        writer.text(title, font: .boldSystemFont(ofSize: 18))
        writer.text(subtitle, font: .systemFont(ofSize: 10), color: grey)
    }

    private static func draw(_ content: LegalTextContent, with writer: inout Writer) {
        head(
            content.legalEntity, title: content.text.title,
            subtitle:
                "Auftrag \(content.jobNumber) · \(content.place) · erstellt am \(Vienna.timestamp(content.createdAt))",
            with: &writer)
        writer.space(8)
        for paragraph in content.text.body.components(separatedBy: "\n\n") {
            let trimmed = paragraph.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }
            writer.text(trimmed, font: .systemFont(ofSize: 10))
            writer.space(4)
        }
        if let prices = content.prices {
            writer.heading("Preise (\(prices.priceListName))")
            for row in prices.rows {
                writer.row(row.title, detail: row.detail ?? "", amount: row.value)
            }
            let vat = prices.vatPercent ?? 0
            writer.text(
                vat > 0 ? "Preise ohne Umsatzsteuer, zuzüglich \(vat) % Umsatzsteuer." : "Preise ohne Umsatzsteuer.",
                font: .systemFont(ofSize: 8.5), color: grey)
        }
        if !content.text.confirmations.isEmpty {
            writer.heading("Bestätigungen")
            let ticked = content.customer != nil
            for confirmation in content.text.confirmations {
                writer.text("\(ticked ? "☒" : "☐") \(confirmation)", font: .systemFont(ofSize: 10))
            }
        }
        writer.heading("Unterschriften")
        writer.signatures(
            customer: content.customer, customerStrokes: content.customerStrokes,
            absentReason: content.customerAbsentReason,
            technician: content.technician, technicianStrokes: content.technicianStrokes)
        writer.text(
            "Text in der Fassung \(content.text.version).", font: .systemFont(ofSize: 8), color: grey)
    }

    private static func draw(_ content: WorkReportContent, with writer: inout Writer) {
        head(
            content.legalEntity, title: "Arbeitsbericht",
            subtitle: "Auftrag \(content.jobNumber) · erstellt am \(Vienna.timestamp(content.createdAt))",
            with: &writer)

        writer.heading("Einsatz")
        writer.facts([
            ("Leistungsort", [content.propertyName, content.address].uniqued().joined(separator: ", ")),
            ("Einheit", content.unit),
            ("Problem", content.problem),
            ("Arbeitszeit", workTime(content.facts)),
            ("Ergebnis", content.facts.outcome == .success ? "Erfolg" : "Kein Erfolg"),
            ("Kilometer", "\(content.facts.distanceKm) km einfache Strecke"),
        ])

        writer.heading("Bericht")
        let report = content.report
        writer.facts([
            ("Wo", report.side.label),
            ("Symptome", report.symptoms),
            ("Ursache", [report.causes.joined(separator: ", "), report.causeNote ?? ""].joinedNonEmpty(". ")),
            ("Maßnahmen", [report.methods.joined(separator: ", "), report.measures ?? ""].joinedNonEmpty(". ")),
            ("Ergebnis", [report.result.label, report.resultNote ?? ""].joinedNonEmpty(": ")),
        ])

        writer.heading("Positionen")
        if let calculation = content.calculation {
            for item in calculation.lineItems {
                let quantity = item.quantity == 1 ? "" : "\(item.quantity) × \(Money.text(item.unitPriceCents)) · "
                writer.row(item.description, detail: quantity, amount: Money.text(item.amountCents))
            }
            writer.space(4)
            writer.row("Summe netto", detail: "", amount: Money.text(calculation.netTotalCents), bold: true)
            if calculation.vatCents > 0 {
                writer.row(
                    "Umsatzsteuer \(content.vatPercent ?? 0) %", detail: "", amount: Money.text(calculation.vatCents))
            }
            writer.row("Summe brutto", detail: "", amount: Money.text(calculation.grossTotalCents), bold: true)
            writer.text(
                "Verbindlich ist die Rechnung; sie folgt per E-Mail.", font: .systemFont(ofSize: 8.5), color: grey)
        } else {
            writer.text("Die Preise stehen auf der Rechnung.", font: .systemFont(ofSize: 10))
        }

        writer.heading("Unterschriften")
        writer.signatures(
            customer: content.customer, customerStrokes: content.customerStrokes,
            absentReason: content.customerAbsentReason,
            technician: content.technician, technicianStrokes: content.technicianStrokes)
    }

    private static func workTime(_ facts: BillingFacts) -> String {
        let minutes = PriceCalculator.minutes(from: facts.workStartedAt, to: facts.workEndedAt)
        return
            "\(Vienna.date(facts.workStartedAt)), \(Vienna.timeRange(from: facts.workStartedAt, to: facts.workEndedAt)) (\(minutes) Minuten)"
    }

    /// Schreibt von oben nach unten und beginnt eine neue Seite, wenn der Platz nicht reicht.
    @MainActor
    private struct Writer {
        let context: UIGraphicsPDFRendererContext
        var y: CGFloat = 0

        init(context: UIGraphicsPDFRendererContext) {
            self.context = context
        }

        mutating func newPage() {
            context.beginPage()
            y = WorkReportPDF.margin
        }

        mutating func ensure(_ height: CGFloat) {
            if y + height > WorkReportPDF.page.height - WorkReportPDF.margin { newPage() }
        }

        mutating func space(_ height: CGFloat) {
            y += height
        }

        private func attributes(_ font: UIFont, _ color: UIColor, _ align: NSTextAlignment) -> [NSAttributedString.Key: Any] {
            let paragraph = NSMutableParagraphStyle()
            paragraph.alignment = align
            paragraph.lineBreakMode = .byWordWrapping
            return [.font: font, .foregroundColor: color, .paragraphStyle: paragraph]
        }

        private func height(_ text: String, _ attributes: [NSAttributedString.Key: Any], width: CGFloat) -> CGFloat {
            let bounds = (text as NSString).boundingRect(
                with: CGSize(width: width, height: .greatestFiniteMagnitude),
                options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: attributes, context: nil)
            return ceil(bounds.height)
        }

        mutating func text(
            _ text: String, font: UIFont, color: UIColor = .black, align: NSTextAlignment = .left,
            x: CGFloat = WorkReportPDF.margin, width: CGFloat = WorkReportPDF.width
        ) {
            let style = attributes(font, color, align)
            let needed = height(text, style, width: width)
            ensure(needed)
            (text as NSString).draw(
                with: CGRect(x: x, y: y, width: width, height: needed),
                options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: style, context: nil)
            y += needed + 2
        }

        mutating func heading(_ title: String) {
            ensure(60)
            space(12)
            text(title, font: .boldSystemFont(ofSize: 12))
            space(2)
        }

        /// Beschriftung links, Wert rechts daneben; leere Werte entfallen.
        mutating func facts(_ rows: [(String, String?)]) {
            let labelWidth: CGFloat = 110
            for (label, value) in rows {
                guard let value, !value.isEmpty else { continue }
                let valueAttributes = attributes(.systemFont(ofSize: 10), .black, .left)
                let needed = max(14, height(value, valueAttributes, width: WorkReportPDF.width - labelWidth))
                ensure(needed)
                let top = y
                text(label, font: .systemFont(ofSize: 9), color: WorkReportPDF.grey, width: labelWidth)
                y = top
                text(
                    value, font: .systemFont(ofSize: 10), x: WorkReportPDF.margin + labelWidth,
                    width: WorkReportPDF.width - labelWidth)
                y = max(y, top + needed + 2)
            }
        }

        /// Eine Position: Text, Menge mal Einzelpreis, Betrag rechtsbündig.
        mutating func row(_ title: String, detail: String, amount: String, bold: Bool = false) {
            let amountWidth: CGFloat = 90
            let font: UIFont = bold ? .boldSystemFont(ofSize: 10) : .systemFont(ofSize: 10)
            let line = detail.isEmpty ? title : "\(title)\n\(detail)"
            let needed = max(14, height(line, attributes(font, .black, .left), width: WorkReportPDF.width - amountWidth - 10))
            ensure(needed)
            let top = y
            text(line, font: font, width: WorkReportPDF.width - amountWidth - 10)
            y = top
            text(
                amount, font: font, align: .right, x: WorkReportPDF.margin + WorkReportPDF.width - amountWidth,
                width: amountWidth)
            y = max(y, top + needed + 2)
        }

        /// Zwei Felder nebeneinander: Kunde links, Techniker rechts, je mit Unterschrift, Name und Zeit.
        mutating func signatures(
            customer: Signer?, customerStrokes: [[Marking.Point]], absentReason: String?,
            technician: Signer, technicianStrokes: [[Marking.Point]]
        ) {
            let boxHeight: CGFloat = 80
            let gap: CGFloat = 20
            let boxWidth = (WorkReportPDF.width - gap) / 2
            ensure(boxHeight + 60)
            let top = y
            let margin = WorkReportPDF.margin
            let left = CGRect(x: margin, y: top, width: boxWidth, height: boxHeight)
            let right = CGRect(x: margin + boxWidth + gap, y: top, width: boxWidth, height: boxHeight)
            if customer != nil {
                drawStrokes(customerStrokes, in: left)
            }
            drawStrokes(technicianStrokes, in: right)
            for box in [left, right] {
                let line = UIBezierPath()
                line.move(to: CGPoint(x: box.minX, y: box.maxY))
                line.addLine(to: CGPoint(x: box.maxX, y: box.maxY))
                line.lineWidth = 0.5
                WorkReportPDF.grey.setStroke()
                line.stroke()
            }
            y = top + boxHeight + 4
            let customerText =
                customer.map { "Kunde: \($0.name)\n\(Vienna.timestamp($0.signedAt))" }
                ?? "Kunde hat nicht unterschrieben:\n\(absentReason ?? "")"
            text(customerText, font: .systemFont(ofSize: 9), color: WorkReportPDF.grey, width: boxWidth)
            let below = y
            y = top + boxHeight + 4
            text(
                "Techniker: \(technician.name)\n\(Vienna.timestamp(technician.signedAt))",
                font: .systemFont(ofSize: 9), color: WorkReportPDF.grey, x: margin + boxWidth + gap, width: boxWidth)
            y = max(y, below)
        }

        /// Die Striche einer Unterschrift, eingepasst in das Feld.
        private func drawStrokes(_ strokes: [[Marking.Point]], in box: CGRect) {
            let path = UIBezierPath()
            for stroke in strokes where stroke.count >= 2 {
                guard let first = stroke.first else { continue }
                path.move(to: point(first, in: box))
                for next in stroke.dropFirst() {
                    path.addLine(to: point(next, in: box))
                }
            }
            path.lineWidth = 1.4
            path.lineCapStyle = .round
            path.lineJoinStyle = .round
            UIColor.black.setStroke()
            path.stroke()
        }

        private func point(_ point: Marking.Point, in box: CGRect) -> CGPoint {
            CGPoint(x: box.minX + CGFloat(point.x) * box.width, y: box.minY + CGFloat(point.y) * box.height)
        }
    }
}

private extension Array where Element == String {
    /// Nicht leere Teile, verbunden.
    func joinedNonEmpty(_ separator: String) -> String {
        filter { !$0.isEmpty }.joined(separator: separator)
    }

    /// Ohne doppelte Einträge, in der Reihenfolge.
    func uniqued() -> [String] {
        var seen = Set<String>()
        return filter { seen.insert($0).inserted }
    }
}
