import SwiftUI

/// Die Preise des Einsatzes, auch ohne Netz, damit der Techniker sie dem Kunden nennen kann.
struct PricesSection: View {
    let prices: VisitPrices

    var body: some View {
        Section {
            ForEach(prices.rows, id: \.self) { row in
                LabeledContent {
                    Text(row.value)
                        .monospacedDigit()
                } label: {
                    Text(row.title)
                    if let detail = row.detail {
                        Text(detail)
                    }
                }
            }
        } header: {
            Text("Preise")
        } footer: {
            Text(prices.footnote)
        }
    }
}
