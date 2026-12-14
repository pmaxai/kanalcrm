import SwiftUI

/// Entscheidet, was die App zeigt: Anmeldung, Sperre oder Inhalt.
struct RootView: View {
    @Environment(Session.self) private var session
    @Environment(AppLock.self) private var lock
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
            if !session.isSignedIn {
                SignInView()
            } else if lock.isLocked {
                LockView()
            } else {
                AccountView()
            }
        }
        .overlay {
            if session.isSignedIn, scenePhase != .active {
                PrivacyCover()
            }
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .background:
                lock.didEnterBackground()
            case .active:
                lock.didBecomeActive()
            default:
                break
            }
        }
    }
}
