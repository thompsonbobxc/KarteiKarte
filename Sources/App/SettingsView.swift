import SwiftUI
import UniformTypeIdentifiers
#if canImport(Core)
import Core // separate module only in the SwiftPM build; part of the app target in Xcode
#endif

struct SettingsView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var auth: GoogleAuth
    #if os(macOS)
    @EnvironmentObject var updates: UpdateChecker
    #endif
    @Environment(\.dismiss) private var dismiss
    @AppStorage("autoSpeak") private var autoSpeak = false
    #if os(iOS)
    @AppStorage("fourButtons") private var fourButtons = false
    #else
    @AppStorage("fourButtons") private var fourButtons = true
    #endif
    /// One file picker for both jobs: with two .fileImporter modifiers on a view, only the last one opens.
    private enum Picking { case progressFolder, spreadsheet }
    @State private var picking = Picking.progressFolder
    @State private var showPicker = false
    @State private var importError: String?

    var body: some View {
        Form {
            GoogleAccountSection()

            Section {
                TextField("Google Sheets link", text: $store.sheetLink, axis: .vertical)
                    .lineLimit(1...3)
                    .autocorrectionDisabled()
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    #endif
                HStack {
                    Button("Sync now") { Task { await store.sync() } }.disabled(store.syncing)
                    if store.syncing { ProgressView().controlSize(.small) }
                    Spacer()
                    if let d = store.library.syncedAt {
                        Text("Last sync \(d.formatted(.relative(presentation: .named)))").font(.caption).foregroundStyle(.secondary)
                    }
                }
                if let e = store.lastError { Text(e).font(.callout).foregroundStyle(.red) }
                Button("Import an .xlsx file instead…") { picking = .spreadsheet; showPicker = true }
                if let importError { Text(importError).font(.callout).foregroundStyle(.red) }
            } header: {
                Text("Vocabulary source")
            } footer: {
                Text("Every tab whose first column is headed German becomes a deck; tabs starting with _ are skipped. Add a tab and sync to get a new deck.")
            }

            Section {
                TextField("WortBar's spreadsheet link", text: $store.lookupSheetLink, axis: .vertical)
                    .lineLimit(1...3)
                    .autocorrectionDisabled()
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    #endif
            } header: {
                Text("Words looked up in WortBar")
            } footer: {
                Text("The spreadsheet WortBar saves your lookups to. Its \u{201C}words i had to look up\u{201D} tab becomes a deck, so new lookups show up at the next sync. Leave empty to turn this off.")
            }

            Section("Study") {
                Stepper("Cards per study session: \(store.sessionSize)", value: $store.sessionSize, in: 5...500, step: 5)
                Text("Study now picks this many cards: due reviews first, then a random mix of words you haven't tried.")
                    .font(.caption).foregroundStyle(.secondary)
                VStack(alignment: .leading) {
                    Text("Target recall: \(Int((store.desiredRetention * 100).rounded()))%")
                    Slider(value: $store.desiredRetention, in: 0.8...0.97, step: 0.01) { Text("Target recall") }
                        .labelsHidden()
                    Text("Higher means more frequent reviews. 90% is the recommended FSRS default.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Toggle("Read words aloud automatically", isOn: $autoSpeak)
                Toggle("Show Again / Hard / Good / Easy buttons", isOn: $fourButtons)
                Toggle("German → English cards", isOn: binding(.germanToEnglish))
                Toggle("English → German cards", isOn: binding(.englishToGerman))
            }

            Section {
                if let name = store.syncFolderName {
                    LabeledContent("Folder", value: name)
                    if let d = store.progressSyncedAt {
                        LabeledContent("Last synced", value: d.formatted(date: .abbreviated, time: .shortened))
                    }
                    Button("Sync progress now") { Task { await store.syncProgress() } }
                    Button("Stop syncing progress", role: .destructive) { store.clearSyncFolder() }
                } else {
                    Button("Choose a folder…") { picking = .progressFolder; showPicker = true }
                }
                if let e = store.progressSyncError { Text(e).font(.callout).foregroundStyle(.red) }
            } header: {
                Text("Sync progress between Mac and iPhone")
            } footer: {
                Text("Pick the same iCloud Drive folder on each device (for example a new folder called KarteiKarte). Review progress is merged card by card a few seconds after you study and whenever you open the app.")
            }

            Section("About") {
                LabeledContent("Version", value: AppInfo.title)
                #if os(macOS)
                if let n = updates.newer {
                    Link("Download KarteiKarte for Mac \(n.version)", destination: n.url)
                } else {
                    Button("Check for updates") { Task { await updates.check(force: true) } }
                }
                #endif
                Link("KarteiKarte on GitHub", destination: URL(string: "https://github.com/\(AppInfo.repo)")!)
            }
        }
        .formStyle(.grouped)
        .navigationTitle("Settings")
        .toolbar {
            #if os(iOS)
            ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            #endif
        }
        .fileImporter(isPresented: $showPicker,
                      allowedContentTypes: picking == .progressFolder ? [.folder] : [UTType(filenameExtension: "xlsx") ?? .data]) { result in
            guard case .success(let url) = result else { return }
            if picking == .progressFolder { store.setSyncFolder(url); return }
            let ok = url.startAccessingSecurityScopedResource()
            defer { if ok { url.stopAccessingSecurityScopedResource() } }
            do { try store.importXLSX(Data(contentsOf: url)); importError = nil } catch { importError = error.localizedDescription }
        }
    }

    private func binding(_ d: Direction) -> Binding<Bool> {
        Binding {
            store.directions.contains(d)
        } set: { on in
            if on { store.directions.insert(d) } else if store.directions.count > 1 { store.directions.remove(d) }
        }
    }
}

struct GoogleAccountSection: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var auth: GoogleAuth
    @State private var error: String?

    var body: some View {
        Section {
            if !auth.isConfigured {
                Text("Google sign-in isn't set up in this build yet: add your OAuth client ID to Support/Google.xcconfig and rebuild.")
                    .font(.callout).foregroundStyle(.secondary)
            } else if auth.isSignedIn {
                LabeledContent("Signed in", value: auth.email ?? "Google account")
                if !auth.canEdit {
                    Text("This sign-in only lets KarteiKarte read your sheets. To edit cards, sign in again and allow editing.")
                        .font(.callout).foregroundStyle(.orange)
                    Button("Sign in again to allow editing") {
                        Task {
                            auth.signOut()
                            do { try await auth.signIn(); error = nil; await store.sync() }
                            catch GoogleAuth.AuthError.cancelled {}
                            catch let e { error = e.localizedDescription }
                        }
                    }
                }
                Button("Sign out", role: .destructive) { auth.signOut() }
            } else {
                Button {
                    Task {
                        do { try await auth.signIn(); error = nil; await store.sync() }
                        catch GoogleAuth.AuthError.cancelled {}
                        catch let e { error = e.localizedDescription }
                    }
                } label: {
                    HStack {
                        Label("Sign in with Google", systemImage: "person.crop.circle.badge.checkmark")
                        if auth.signingIn { Spacer(); ProgressView().controlSize(.small) }
                    }
                }
                .disabled(auth.signingIn)
            }
            if let error { Text(error).font(.callout).foregroundStyle(.red) }
        } header: {
            Text("Google account")
        } footer: {
            Text("KarteiKarte reads your Google Sheets and writes only when you save a card you edited. Your sheets stay private.")
        }
    }
}
