import SwiftUI

/// Gesperrte App: fragt beim Erscheinen gleich Face ID ab.
struct LockView: View {
    @Environment(AppLock.self) private var lock

    var body: some View {
        VStack(spacing: 20) {
            Spacer()
            Image(systemName: "faceid")
                .font(.system(size: 56))
                .foregroundStyle(.tint)
                .accessibilityHidden(true)
            Text("KanalMax ist gesperrt")
                .font(.title2.bold())
            if let message = lock.message {
                Text(message)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.secondary)
            }
            Button("Entsperren") {
                Task { await lock.unlock() }
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(lock.isUnlocking)
            Spacer()
        }
        .padding()
        .task { await lock.unlock() }
    }
}

/// Verdeckt den Inhalt im App-Umschalter und während der Abfrage von Face ID.
struct PrivacyCover: View {
    var body: some View {
        ZStack {
            Color(.systemBackground)
            VStack(spacing: 12) {
                Image(systemName: "lock.fill")
                    .font(.system(size: 40))
                    .foregroundStyle(.tint)
                Text("KanalMax")
                    .font(.title2.bold())
            }
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }
}
