import SwiftUI
#if canImport(Core)
import Core // separate module only in the SwiftPM build; part of the app target in Xcode
#endif

@main
struct KarteiKarteApp: App {
    @StateObject private var store: Store
    #if os(macOS)
    @StateObject private var updates = UpdateChecker()
    #endif

    init() {
        #if os(macOS)
        SandboxMigration.run()   // before the store loads its files
        #endif
        _store = StateObject(wrappedValue: Store())
    }
    @StateObject private var auth = GoogleAuth()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(store)
                .environmentObject(auth)
                #if os(macOS)
                .environmentObject(updates)
                #endif
                .task {
                    let a = auth
                    store.tokenProvider = { try await a.validAccessToken() }
                    await autoSync()
                    #if os(macOS)
                    await updates.check()
                    #endif
                }
                .onChange(of: phase) { _, p in
                    if p == .active { Task { await autoSync() } }
                    if p == .background { saveBeforeLeaving() }
                }
        }
        #if os(macOS)
        .defaultSize(width: 1000, height: 700)
        .commands {
            CommandGroup(after: .newItem) {
                Button("Sync with Google Sheets") { Task { await store.sync() } }
                    .keyboardShortcut("r", modifiers: [.command])
            }
        }
        #endif

        #if os(macOS)
        Settings {
            SettingsView().environmentObject(store).environmentObject(auth).environmentObject(updates).frame(width: 520, height: 700)
        }
        #endif
    }

    /// Finish saving, and hand the latest reviews to the shared folder, while the app goes to the background.
    private func saveBeforeLeaving() {
        store.flush()
        #if os(iOS)
        var id = UIBackgroundTaskIdentifier.invalid
        id = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(id); id = .invalid }
        Task {
            await store.syncProgress()
            if id != .invalid { UIApplication.shared.endBackgroundTask(id); id = .invalid }
        }
        #endif
    }

    /// Pull the spreadsheet when the app opens, at most every 10 minutes.
    private func autoSync() async {
        await store.syncProgress()
        if let last = store.library.syncedAt, Date.now.timeIntervalSince(last) < 600 { return }
        await store.sync()
    }
}

extension Color {
    static func gender(_ g: Gender?) -> Color {
        switch g {
        case .masculine: .blue
        case .feminine: .red
        case .neuter: .green
        case .plural, .mixed: .orange
        case nil: .primary
        }
    }
}
