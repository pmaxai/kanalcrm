import Foundation
import Testing

@testable import KanalCRM

struct AppVersionTests {
    /// Version und Build-Nummer kommen aus den Build-Einstellungen, nicht fest aus der Info.plist.
    @Test func comesFromTheBuildSettings() {
        #expect(AppVersion.current == "1.0.0 (1)")
    }
}
