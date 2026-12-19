import SwiftUI
#if canImport(Core)
import Core // separate module only in the SwiftPM build; part of the app target in Xcode
#endif

struct ContentView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var auth: GoogleAuth
    #if os(macOS)
    @EnvironmentObject var updates: UpdateChecker
    #endif
    @State private var expanded: Set<String> = []

    private func expandedBinding(_ id: String) -> Binding<Bool> {
        Binding { expanded.contains(id) } set: { on in
            withAnimation(.easeInOut(duration: 0.15)) { if on { expanded.insert(id) } else { expanded.remove(id) } }
        }
    }
    @State private var selection: String? = "all"
    @State private var showSettings = false

    var body: some View {
        NavigationSplitView {
            sidebar
        } detail: {
            if let deck = deck(for: selection) {
                DeckView(deck: deck).id(deck.id)
            } else if store.library.items.isEmpty {
                EmptyLibraryView()
            } else {
                ContentUnavailableView("Pick a deck", systemImage: "rectangle.stack")
            }
        }
        #if os(iOS)
        .sheet(isPresented: $showSettings) {
            NavigationStack { SettingsView() }.environmentObject(store).environmentObject(auth)
        }
        #endif
    }

    private func deck(for id: String?) -> Deck? {
        let d = store.decks
        let all = d.overview + d.levels + d.chapters + d.types + d.chapters.flatMap { c -> [Deck] in
            if case .chapter(let name) = c.kind { return store.subdecks(of: name) } else { return [] }
        }
        return all.first { $0.id == id }
    }

    private var sidebar: some View {
        let d = store.decks
        return List(selection: $selection) {
            if let err = store.lastError {
                VStack(alignment: .leading, spacing: 8) {
                    // Wrap inside the sidebar instead of widening it.
                    Label {
                        Text(err).fixedSize(horizontal: false, vertical: true)
                    } icon: {
                        Image(systemName: "exclamationmark.triangle")
                    }
                    .foregroundStyle(.red)
                    .font(.callout)
                    .lineLimit(nil)
                    // Expired sign-in (every 7 days in "Testing") or missing spreadsheet permission.
                    if auth.isConfigured && (!auth.isSignedIn || err.localizedCaseInsensitiveContains("sign")) {
                        Button("Sign in with Google again") {
                            Task {
                                auth.signOut()
                                if (try? await auth.signIn()) != nil { await store.sync() }
                            }
                        }
                        .disabled(auth.signingIn)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, 4)
                .selectionDisabled()
            }
            Section("Study") {
                ForEach(d.overview + d.levels) { DeckRow(deck: $0) }
            }
            Section("Chapters") {
                ForEach(d.chapters) { chapter in
                    DeckRow(deck: chapter, expanded: expandedBinding(chapter.id))
                    if expanded.contains(chapter.id), case .chapter(let name) = chapter.kind {
                        ForEach(store.subdecks(of: name)) { DeckRow(deck: $0, indent: true) }
                    }
                }
            }
            Section("Word types") {
                ForEach(d.types) { DeckRow(deck: $0) }
            }
        }
        .navigationTitle("KarteiKarte")
        #if os(macOS)
        .navigationSplitViewColumnWidth(min: 230, ideal: 260, max: 380)
        #endif
        .refreshable { await store.sync() }
        .toolbar {
            ToolbarItem {
                Button {
                    Task { await store.sync() }
                } label: {
                    if store.syncing { ProgressView().controlSize(.small) } else { Label("Sync", systemImage: "arrow.triangle.2.circlepath") }
                }
                .help("Reload words from your Google Sheet")
            }
            #if os(iOS)
            ToolbarItem(placement: .topBarLeading) {
                Button { showSettings = true } label: { Label("Settings", systemImage: "gearshape") }
            }
            #endif
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 0) {
                #if os(macOS)
                if let n = updates.newer {
                    Link(destination: n.url) {
                        Label("Update to KarteiKarte for Mac \(n.version)", systemImage: "arrow.down.circle.fill")
                            .font(.callout.weight(.medium)).frame(maxWidth: .infinity)
                    }
                    .padding(8).background(.bar)
                }
                #endif
                if let msg = store.lastSyncMessage {
                    Text(msg).font(.caption).foregroundStyle(.secondary).padding(8).frame(maxWidth: .infinity)
                        .background(.bar)
                }
            }
        }
    }
}

struct DeckRow: View {
    @EnvironmentObject var store: Store
    let deck: Deck
    /// Chapters get a disclosure arrow that shows their word-type decks.
    var expanded: Binding<Bool>? = nil
    var indent = false

    var body: some View {
        let s = store.stats(deck)
        HStack(spacing: 6) {
                if let expanded {
                    Button { expanded.wrappedValue.toggle() } label: {
                        Image(systemName: "chevron.right")
                            .font(.caption.weight(.semibold))
                            .rotationEffect(.degrees(expanded.wrappedValue ? 90 : 0))
                            .frame(width: 18, height: 22)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.borderless)
                    .foregroundStyle(.secondary)
                    .help(expanded.wrappedValue ? "Hide word types" : "Show nouns, verbs … in this chapter")
                } else if indent {
                    Spacer().frame(width: 30)
                }
                Label(deck.title, systemImage: icon)
                Spacer()
                if s.due > 0 {
                    Text("\(s.due)").font(.caption.monospacedDigit().bold())
                        .padding(.horizontal, 7).padding(.vertical, 2)
                        .background(Capsule().fill(.blue.opacity(0.18))).foregroundStyle(.blue)
                }
                Text("\(store.items(in: deck).count)").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
        }
        .tag(deck.id)
    }

    private var icon: String {
        switch deck.kind {
        case .all: "square.stack.3d.up"
        case .level: "graduationcap"
        case .chapter: "book.closed"
        case .type(let t): t.symbol
        case .chapterType(_, let t): t.symbol
        }
    }
}

struct EmptyLibraryView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var auth: GoogleAuth
    @State private var error: String?
    var body: some View {
        ContentUnavailableView {
            Label("No words yet", systemImage: "tray")
        } description: {
            Text(error ?? store.lastError ?? "Sync to load the words from your Google Sheet.")
        } actions: {
            if auth.isConfigured && !auth.isSignedIn {
                Button("Sign in with Google") {
                    Task {
                        do { try await auth.signIn(); error = nil; await store.sync() }
                        catch GoogleAuth.AuthError.cancelled {}
                        catch let e { error = e.localizedDescription }
                    }
                }
                .buttonStyle(.borderedProminent)
                .disabled(auth.signingIn)
            } else {
                Button("Sync now") { Task { await store.sync() } }.buttonStyle(.borderedProminent)
            }
        }
    }
}

struct DeckView: View {
    @EnvironmentObject var store: Store
    let deck: Deck
    @State private var session: StudySession?
    @State private var listening = false
    @State private var search = ""
    @State private var confirmReset = false

    var body: some View {
        let s = store.stats(deck)
        let items = store.items(in: deck).filter {
            search.isEmpty || $0.german.localizedCaseInsensitiveContains(search) || $0.english.localizedCaseInsensitiveContains(search)
        }
        List {
            Section {
                HStack(spacing: 24) {
                    stat("Due", s.due, .blue, sub: "today")
                    stat("New", min(s.new, store.newRemainingToday), .green, sub: "today")
                    stat("Learned", s.learned, .secondary, sub: "of \(s.total) cards")
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 6)
                HStack {
                    Button {
                        session = StudySession(tense: nil)
                    } label: {
                        Label(s.due + min(s.new, store.newRemainingToday) > 0 ? "Study now" : "Study ahead", systemImage: "play.fill")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(s.total == 0)
                    Button {
                        listening = true
                    } label: {
                        Label("Listen", systemImage: "headphones").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                }
                .controlSize(.large)
                if store.verbCount(in: deck) > 0 {
                    Menu {
                        Section("Drill one tense of this deck's verbs") {
                            ForEach(Tenses.all, id: \.name) { t in
                                Button("\(t.name) · \(t.english)") { session = StudySession(tense: t.name) }
                            }
                        }
                    } label: {
                        Label("Verb tense drill (\(store.verbCount(in: deck)) verbs)", systemImage: "tablecells")
                            .frame(maxWidth: .infinity)
                    }
                    .menuStyle(.button)
                    .buttonStyle(.bordered)
                    .controlSize(.large)
                }
            }
            Section("\(items.count) words") {
                ForEach(items) { WordRow(item: $0) }
            }
        }
        .searchable(text: $search, prompt: "Search this deck")
        .navigationTitle(deck.fullTitle)
        .toolbar {
            ToolbarItem {
                Menu {
                    Button("Reset progress for this deck", role: .destructive) { confirmReset = true }
                } label: { Label("More", systemImage: "ellipsis.circle") }
            }
        }
        .confirmationDialog("Reset all review progress for \(deck.fullTitle)?", isPresented: $confirmReset) {
            Button("Reset progress", role: .destructive) { store.reset(deck) }
        } message: {
            Text("Every card in this deck goes back to new. This can't be undone.")
        }
        #if os(iOS)
        .fullScreenCover(item: $session) { StudyView(deck: deck, tense: $0.tense) }
        .fullScreenCover(isPresented: $listening) { ListenView(deck: deck) }
        #else
        .sheet(item: $session) { StudyView(deck: deck, tense: $0.tense).frame(minWidth: 640, minHeight: 600) }
        .sheet(isPresented: $listening) { ListenView(deck: deck).frame(minWidth: 520, minHeight: 480) }
        #endif
    }

    private func stat(_ title: String, _ value: Int, _ color: Color, sub: String? = nil) -> some View {
        VStack(spacing: 2) {
            Text("\(value)").font(.title.bold().monospacedDigit()).foregroundStyle(color)
            Text(title).font(.caption).foregroundStyle(.secondary)
            if let sub { Text(sub).font(.caption2).foregroundStyle(.tertiary) }
        }
    }
}

struct StudySession: Identifiable {
    let tense: String?
    var id: String { tense ?? "vocabulary" }
}

struct WordRow: View {
    @EnvironmentObject var store: Store
    let item: VocabItem
    @State private var showTenses = false
    @State private var showCard = false

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(item.german).font(.body.weight(.medium)).foregroundStyle(Color.gender(item.gender))
                Text(item.meaning.map { "= \($0) · \(item.english)" } ?? item.english).font(.callout).foregroundStyle(.secondary)
            }
            Spacer()
            let st = store.state(CardID(item: item.id, direction: .germanToEnglish))
            if !st.isNew {
                Text(st.due <= .now ? "due" : FSRS.format(st.due.timeIntervalSinceNow))
                    .font(.caption.monospacedDigit()).foregroundStyle(.tertiary)
            }
            if item.type == .verb {
                Button { showTenses = true } label: { Image(systemName: "tablecells") }
                    .buttonStyle(.borderless)
                    .help("Tense table")
            }
            Button { Speaker.shared.speak(item.german, german: true) } label: { Image(systemName: "speaker.wave.2") }
                .buttonStyle(.borderless)
        }
        .contentShape(Rectangle())
        .onTapGesture { showCard = true }
        .sheet(isPresented: $showTenses) { ConjugationView(item: item) }
        .sheet(isPresented: $showCard) { CardDetailView(itemID: item.id) }
    }
}

extension Deck {
    /// "A1 Chapter 5 · Verbs" for a chapter's word-type deck, else the plain title.
    var fullTitle: String {
        if case .chapterType(let chapter, _) = kind { return "\(chapter) · \(title)" }
        return title
    }
}
