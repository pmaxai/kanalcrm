import Foundation
import KanalAPI

/// Ein Einsatz, wie ihn die App anzeigt und auf dem Gerät ablegt. Enthält nur, was vor Ort
/// gebraucht wird, dazu die Preise; Kunden- und Rechnungsdaten liefert `GET /api/my-visits` nicht.
struct Visit: Codable, Hashable, Identifiable, Sendable {
    struct Address: Codable, Hashable, Sendable {
        var street: String
        var postalCode: String
        var city: String
        var country: String

        /// „Probeweg 7, 2485 Testdorf“, bei Adressen außerhalb Österreichs mit Ländercode.
        var singleLine: String {
            let line = "\(street), \(postalCode) \(city)"
            return country == "AT" ? line : "\(line), \(country)"
        }
    }

    struct Contact: Codable, Hashable, Sendable {
        var name: String
        var phone: String?
    }

    /// Rechtsträger des Auftrags, für den Kopf des Arbeitsberichts.
    struct LegalEntity: Codable, Hashable, Sendable {
        var name: String
        var address: Address
        var phone: String?
        var email: String?
    }

    /// Strecke vom Startpunkt zum Objekt laut Routendienst des CRM, mit OpenStreetMap-Daten.
    struct Route: Codable, Hashable, Sendable {
        /// Ganze Kilometer der einfachen Strecke; `nil`, solange das CRM sie nicht berechnen konnte.
        var distanceKm: Int?
        /// Startpunkt, z. B. „Firmensitz Moosbrunn“ oder eine Außenstelle.
        var from: String
        /// Quellenangabe der Kartendaten.
        var source: String
    }

    var id: String
    var plannedStart: Date
    var plannedEnd: Date
    var crew: [String]
    var leadTechnician: String
    /// Hinweis für die Techniker.
    var notes: String?
    var jobNumber: String
    var jobStatus: String
    var problemArea: String
    /// Beschreibung des Problems aus dem Auftrag.
    var problem: String
    var urgency: String
    var propertyName: String
    var address: Address
    var accessNotes: String?
    var unit: String?
    var siteContact: Contact?
    /// Letzte Statusmeldung laut CRM; ohne Meldung `nil`.
    var progress: ProgressStep?
    var enRouteAt: Date?
    var onSiteAt: Date?
    var completedAt: Date?
    /// Preise, die für den Einsatz gelten; fehlen, wenn das CRM keinen Preisstand kennt.
    var prices: VisitPrices?
    /// Abrechnung laut CRM; fehlt, solange keine erfasst ist.
    var billing: RecordedBilling?
    /// Bericht laut CRM; fehlt, solange keiner erfasst ist.
    var report: ReportFacts?
    /// Fotos laut CRM, auch die anderer Techniker; fehlt bei älteren Servern und Ablagen.
    var serverPhotos: [ServerPhoto]?
    /// Kilometer aus dem letzten abgerechneten Einsatz am selben Objekt.
    var suggestedDistanceKm: Int?
    /// Kilometer laut Routendienst; fehlt bei älteren Servern und in älteren Ablagen.
    var route: Route?
    /// Ob Rechnungen mit freien Positionen in den Prüfkorb gehen; ältere Ablagen kennen das nicht.
    var customItemsReviewed: Bool?
    /// Für den Kopf des Arbeitsberichts; fehlt bei älteren Servern und Ablagen.
    var legalEntity: LegalEntity?
    /// Was der Kunde vor dem Abschluss unterschreibt; fehlt bei älteren Servern und Ablagen.
    var requiredDocuments: [DocumentKind]?
    /// Wann der Einsatz verrechnet wurde; bis dahin nimmt das CRM Videos (PO, 17.12.2026).
    var invoicedAt: Date?
    /// Videos laut CRM, auch die anderer Techniker; fehlt bei älteren Servern und Ablagen.
    var serverVideos: [ServerVideo]?
}

/// Schritte der Statusmeldung, nur vorwärts.
enum ProgressStep: String, Codable, Comparable, CaseIterable, Identifiable, Sendable {
    case enRoute = "en_route"
    case onSite = "on_site"
    case completed

    var id: String {
        rawValue
    }

    private var order: Int {
        Self.allCases.firstIndex(of: self) ?? 0
    }

    static func < (lhs: ProgressStep, rhs: ProgressStep) -> Bool {
        lhs.order < rhs.order
    }

    /// Beschriftung des Knopfs.
    var action: String {
        switch self {
        case .enRoute: "Unterwegs"
        case .onSite: "Vor Ort"
        case .completed: "Abschließen"
        }
    }

    var symbol: String {
        switch self {
        case .enRoute: "car.fill"
        case .onSite: "mappin.and.ellipse"
        case .completed: "checkmark.circle.fill"
        }
    }
}

extension Visit {
    init(_ visit: Components.Schemas.MyVisit) {
        let job = visit.job
        self.init(
            id: visit.id,
            plannedStart: visit.plannedStart,
            plannedEnd: visit.plannedEnd,
            crew: visit.crew.map(\.displayName),
            leadTechnician: visit.leadTechnician.displayName,
            notes: visit.notes,
            jobNumber: job.number,
            jobStatus: job.status.rawValue,
            problemArea: job.problemArea.rawValue,
            problem: job.description,
            urgency: job.urgency.rawValue,
            propertyName: job.property.displayName,
            address: Address(
                street: job.property.address.street,
                postalCode: job.property.address.postalCode,
                city: job.property.address.city,
                country: job.property.address.country
            ),
            accessNotes: job.property.accessNotes,
            unit: job.unit?.displayName,
            siteContact: job.siteContact.map { Contact(name: $0.name, phone: $0.phone) },
            progress: ProgressStep(rawValue: visit.progress.state.rawValue),
            enRouteAt: visit.progress.enRoute?.at,
            onSiteAt: visit.progress.onSite?.at,
            completedAt: visit.progress.completed?.at,
            prices: visit.prices.map { VisitPrices($0) },
            billing: visit.billing.map { RecordedBilling($0) },
            report: visit.report.flatMap { ReportFacts($0) },
            serverPhotos: visit.media?.compactMap { media in
                PhotoPhase(rawValue: media.phase.rawValue).map {
                    ServerPhoto(id: media.id, phase: $0, uploaded: media.uploaded)
                }
            },
            suggestedDistanceKm: visit.suggestedDistanceKm,
            route: visit.route.map {
                Route(
                    distanceKm: $0.status.rawValue == "calculated" ? $0.distanceKm : nil,
                    from: $0.from,
                    source: $0.source
                )
            },
            customItemsReviewed: visit.customItemsReviewed,
            legalEntity: job.legalEntity.map {
                LegalEntity(
                    name: $0.name,
                    address: Address(
                        street: $0.address.street,
                        postalCode: $0.address.postalCode,
                        city: $0.address.city,
                        country: $0.address.country
                    ),
                    phone: $0.phone,
                    email: $0.email
                )
            },
            requiredDocuments: visit.requiredDocuments?.compactMap { DocumentKind(rawValue: $0.rawValue) },
            invoicedAt: visit.invoicedAt,
            serverVideos: visit.videos?.compactMap { media in
                PhotoPhase(rawValue: media.phase.rawValue).map {
                    ServerVideo(
                        id: media.id, phase: $0, uploaded: media.uploaded, durationSeconds: media.durationSeconds,
                        sizeBytes: media.sizeBytes, capturedBy: media.capturedBy.displayName)
                }
            }
        )
    }

    /// Zeitpunkt einer Meldung laut CRM.
    func time(of step: ProgressStep) -> Date? {
        switch step {
        case .enRoute: enRouteAt
        case .onSite: onSiteAt
        case .completed: completedAt
        }
    }

    var isEmergency: Bool {
        urgency == "emergency"
    }

    var urgencyLabel: String {
        switch urgency {
        case "emergency": "Notfall"
        case "today": "Heute"
        default: "Normal"
        }
    }

    var problemAreaLabel: String {
        switch problemArea {
        case "kitchen": "Küche"
        case "bathroom": "Bad"
        case "toilet": "WC"
        case "garden": "Garten"
        default: "Sonstiges"
        }
    }

    var jobStatusLabel: String {
        switch jobStatus {
        case "open": "Offen"
        case "scheduled": "Geplant"
        case "in_progress": "In Arbeit"
        case "done": "Erledigt"
        case "invoiced": "Verrechnet"
        case "cancelled": "Storniert"
        default: jobStatus
        }
    }

    /// Objekt und Einheit in einer Zeile.
    var place: String {
        if let unit { "\(propertyName), \(unit)" } else { propertyName }
    }
}

/// Links aus der App heraus: Navigation mit Apple Karten und Anruf.
enum VisitLinks {
    static func directions(to address: Visit.Address) -> URL? {
        var components = URLComponents()
        components.scheme = "https"
        components.host = "maps.apple.com"
        components.path = "/"
        components.queryItems = [URLQueryItem(name: "daddr", value: address.singleLine)]
        return components.url
    }

    static func call(_ phone: String) -> URL? {
        let number = phone.filter { $0 == "+" || $0.isASCII && $0.isNumber }
        return number.isEmpty ? nil : URL(string: "tel:\(number)")
    }
}
