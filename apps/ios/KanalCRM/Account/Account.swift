import Foundation

/// Rolle im CRM, wie sie `GET /api/me` liefert.
enum Role: String, Codable, Sendable, CaseIterable {
    case admin
    case dispatcher
    case technician
    case accounting
    case management

    var label: String {
        switch self {
        case .admin: "Admin"
        case .dispatcher: "Dispatcher"
        case .technician: "Techniker"
        case .accounting: "Buchhaltung"
        case .management: "Geschäftsführung"
        }
    }
}

/// Der angemeldete Benutzer mit seinen Rollen im CRM.
struct Account: Codable, Equatable, Sendable {
    var username: String
    var name: String?
    var roles: [Role]

    var displayName: String {
        if let name, !name.isEmpty { name } else { username }
    }

    /// Nur Techniker arbeiten mit der App.
    var isTechnician: Bool {
        roles.contains(.technician)
    }
}
