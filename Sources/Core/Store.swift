import Foundation
import Combine

public struct ProgressFile: Codable, Sendable {
    public var cards: [String: CardState] = [:]
    public var updatedAt: Date = .now
    public init() {}

    /// Merge two progress files card by card: the most recently reviewed version wins.
    public mutating func merge(_ other: ProgressFile) {
        for (k, theirs) in other.cards {
            guard let mine = cards[k] else { cards[k] = theirs; continue }
            if (theirs.lastReview ?? .distantPast) > (mine.lastReview ?? .distantPast) { cards[k] = theirs }
        }
        updatedAt = max(updatedAt, other.updatedAt)
    }

    /// Does this file hold reviews that `other` hasn't seen? (Files store whole seconds.)
    func hasNews(for other: ProgressFile) -> Bool {
        cards.contains { k, mine in
            guard let theirs = other.cards[k] else { return true }
            func second(_ c: CardState) -> Double { (c.lastReview ?? .distantPast).timeIntervalSince1970.rounded(.down) }
            return second(mine) > second(theirs)
        }
    }
}

public struct StudyStats: Sendable {
    public var due: Int = 0
    public var new: Int = 0
    public var learned: Int = 0
    public var total: Int = 0
    /// Cards waiting for you: never tried, or due again.
    public var toReview: Int { due + new }
}

@MainActor
public final class Store: ObservableObject {
    @Published public private(set) var library = Library()
    @Published public private(set) var progress = ProgressFile() { didSet { statsCache.removeAll() } }
    @Published public var syncing = false
    @Published public var lastError: String?
    @Published public var lastSyncMessage: String?
    private var lookupError: String?

    @Published public var sheetLink: String { didSet { defaults.set(sheetLink, forKey: "sheetLink") } }
    /// WortBar's sheet: its "words i had to look up" tab becomes a deck (empty = off).
    @Published public var lookupSheetLink: String { didSet { defaults.set(lookupSheetLink, forKey: "lookupSheetLink") } }
    /// Most cards one study session shows before offering to keep going.
    @Published public var sessionSize: Int { didSet { defaults.set(sessionSize, forKey: "sessionSize") } }
    @Published public var desiredRetention: Double { didSet { defaults.set(desiredRetention, forKey: "retention") } }
    @Published public var directions: Set<Direction> {
        didSet { defaults.set(directions.map(\.rawValue), forKey: "directions"); statsCache.removeAll() }
    }
    @Published public private(set) var syncFolderName: String?
    @Published public private(set) var progressSyncedAt: Date?
    @Published public private(set) var progressSyncError: String?

    /// Personal defaults come from the app's Info.plist (Support/Personal.xcconfig, not in the public repo).
    public static var defaultSheet: String { link(Bundle.main.object(forInfoDictionaryKey: "DefaultSheetID") as? String) }
    public static var defaultLookupSheet: String { link(Bundle.main.object(forInfoDictionaryKey: "LookupSheetID") as? String) }
    static func link(_ id: String?) -> String {
        guard let id = id?.trimmingCharacters(in: .whitespaces), !id.isEmpty, !id.hasPrefix("$(") else { return "" }
        return "https://docs.google.com/spreadsheets/d/\(id)/edit"
    }

    private let defaults: UserDefaults
    private let dir: URL

    public var fsrs: FSRS { FSRS(desiredRetention: desiredRetention) }

    /// Supplies a Google access token when the user is signed in (nil = not signed in).
    /// With a token the sheet is read through the Sheets API and can stay private.
    public var tokenProvider: (@MainActor () async throws -> String?)?

    public init(defaults: UserDefaults = .standard, directory: URL? = nil) {
        self.defaults = defaults
        let base = directory ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("GermanFlashcards", isDirectory: true) // kept from the app's first name so saved progress stays put
        try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        dir = base
        sheetLink = defaults.string(forKey: "sheetLink") ?? Self.defaultSheet
        lookupSheetLink = defaults.string(forKey: "lookupSheetLink") ?? Self.defaultLookupSheet
        sessionSize = defaults.object(forKey: "sessionSize") as? Int ?? 20
        desiredRetention = defaults.object(forKey: "retention") as? Double ?? 0.9
        let d = (defaults.stringArray(forKey: "directions") ?? Direction.allCases.map(\.rawValue)).compactMap(Direction.init)
        directions = d.isEmpty ? Set(Direction.allCases) : Set(d)
        library = Self.load(Library.self, base.appendingPathComponent("library.json")) ?? Library()
        itemIndex = Dictionary(library.items.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        wiktionary = Self.load([String: [String: String]].self, base.appendingPathComponent("wiktionary.json")) ?? [:]
        progress = Self.load(ProgressFile.self, base.appendingPathComponent("progress.json")) ?? ProgressFile()
        syncFolderName = resolveSyncFolder()?.lastPathComponent
        // Remember the links once, so builds without personal defaults (e.g. GitHub releases) keep them.
        if defaults.string(forKey: "sheetLink") == nil, !sheetLink.isEmpty { defaults.set(sheetLink, forKey: "sheetLink") }
        if defaults.string(forKey: "lookupSheetLink") == nil, !lookupSheetLink.isEmpty { defaults.set(lookupSheetLink, forKey: "lookupSheetLink") }
    }

    // MARK: Decks

    public var decks: (overview: [Deck], levels: [Deck], chapters: [Deck], types: [Deck]) {
        let present = Set(library.items.map(\.type))
        return ([Deck(kind: .all, title: "All words")],
                library.levels.map { Deck(kind: .level($0), title: "All \($0)") },
                library.chapters.map { Deck(kind: .chapter($0), title: $0) },
                WordType.allCases.filter(present.contains).map { Deck(kind: .type($0), title: $0.plural) })
    }

    /// Word-type decks inside one chapter ("A1 Chapter 5 › Nouns").
    public func subdecks(of chapter: String) -> [Deck] {
        let present = Set(items(in: Deck(kind: .chapter(chapter), title: chapter)).map(\.type))
        return WordType.allCases.filter(present.contains).map { Deck(kind: .chapterType(chapter, $0), title: $0.plural) }
    }

    /// The sidebar asks for every deck's words and counts on each redraw, so both are kept until something changes.
    private var itemsCache: [String: [VocabItem]] = [:]
    private var statsCache: [String: (stats: StudyStats, at: Date)] = [:]

    public func items(in deck: Deck) -> [VocabItem] {
        if let c = itemsCache[deck.id] { return c }
        let found = library.items.filter(deck.contains)
        itemsCache[deck.id] = found
        return found
    }

    public func state(_ id: CardID) -> CardState { progress.cards[id.key] ?? CardState() }

    /// Vocabulary cards, or with `tense` the tense-drill cards for the deck's verbs.
    public func cards(in deck: Deck, tense: String? = nil) -> [CardID] {
        if let tense {
            return items(in: deck).compactMap { item in
                guard item.type == .verb, let t = conjugation(item), t.contains(where: { $0.name == tense }) else { return nil }
                return CardID(item: item.id, direction: .germanToEnglish, tense: tense)
            }
        }
        let dirs = Direction.allCases.filter(directions.contains)
        return items(in: deck).flatMap { item in dirs.map { CardID(item: item.id, direction: $0) } }
    }

    public func verbCount(in deck: Deck) -> Int { items(in: deck).filter { $0.type == .verb }.count }

    public func stats(_ deck: Deck, tense: String? = nil, now: Date = .now) -> StudyStats {
        let key = deck.id + "|" + (tense ?? "")
        // Cards come due as time passes, so counts are only good for a little while.
        if let c = statsCache[key], abs(now.timeIntervalSince(c.at)) < 15 { return c.stats }
        var s = StudyStats()
        defer { statsCache[key] = (s, now) }
        for id in cards(in: deck, tense: tense) {
            let st = state(id)
            s.total += 1
            if st.isNew { s.new += 1 } else {
                s.learned += 1
                if st.due <= now { s.due += 1 }
            }
        }
        return s
    }

    /// Is any side of this word untried or due?
    public func isToReview(_ item: VocabItem, now: Date = .now) -> Bool {
        directions.contains { d in
            let st = state(CardID(item: item.id, direction: d))
            return st.isNew || st.due <= now
        }
    }

    /// Cards for one study session, in random order: reviews that are due plus a random pick of cards never tried.
    /// When a lot is due, a quarter of the session still goes to new cards. With nothing due and nothing new,
    /// it picks learned cards to practise early. Whatever doesn't fit stays "to review".
    public func session(for deck: Deck, tense: String? = nil, size: Int, excluding: Set<CardID> = [], now: Date = .now) -> [CardID] {
        var due: [(id: CardID, date: Date)] = [], fresh: [CardID] = [], freshLater: [CardID] = [], ahead: [CardID] = []
        for id in cards(in: deck, tense: tense) where !excluding.contains(id) {
            let st = state(id)
            if !st.isNew {
                if st.due <= now { due.append((id, st.due)) } else { ahead.append(id) }
            } else if tense == nil, id.direction == .englishToGerman, directions.contains(.germanToEnglish) {
                // English → German follows once German → English has been tried, and preferably not on the same day.
                let first = CardID(item: id.item, direction: .germanToEnglish)
                let other = state(first)
                if other.isNew || excluding.contains(first) { continue }
                if let last = other.lastReview, now.timeIntervalSince(last) < 12 * 3600 { freshLater.append(id) } else { fresh.append(id) }
            } else { fresh.append(id) }
        }
        fresh = fresh.shuffled() + freshLater.shuffled()
        let forNew = due.isEmpty ? size : min(fresh.count, size / 4)
        let reviews = due.sorted { $0.date < $1.date }.prefix(size - min(forNew, size)).map(\.id)
        let picked = reviews + fresh.prefix(size - reviews.count)
        return picked.isEmpty ? Array(ahead.shuffled().prefix(size)) : picked.shuffled()
    }

    /// Cards from this session that are still in their learning steps, with the time they come back.
    public func learning(among seen: Set<CardID>) -> [(id: CardID, due: Date)] {
        seen.compactMap { id in
            let s = state(id)
            return s.phase == .learning || s.phase == .relearning ? (id, s.due) : nil
        }.sorted { $0.due < $1.due }
    }

    public func item(_ id: String) -> VocabItem? { itemIndex[id] }
    private var itemIndex: [String: VocabItem] = [:]

    // MARK: Verbs

    /// Wiktionary "Deutsch Verb Übersicht" fields per infinitive (empty = Wiktionary has none).
    @Published public private(set) var wiktionary: [String: [String: String]] = [:]
    private var partsCache: [String: VerbParts] = [:]
    private var enriching = false

    public func verbParts(_ item: VocabItem) -> VerbParts? {
        if let p = partsCache[item.id] { return p }
        guard var p = Conjugator.parts(for: item) else { return nil }
        if let w = wiktionary[p.infinitive] { Conjugator.refine(&p, with: w) }
        partsCache[item.id] = p
        return p
    }

    public func conjugation(_ item: VocabItem) -> [Tense]? { verbParts(item).map { Conjugator.tenses($0, english: item.english) } }

    /// Look up every verb on Wiktionary once (cached on disk) for the irregular forms rules can miss.
    public func enrichVerbs() async {
        guard !enriching else { return }
        enriching = true
        defer { enriching = false }
        let missing = Array(Set(library.items.compactMap { $0.type == .verb ? Conjugator.parts(for: $0)?.infinitive : nil })
            .filter { wiktionary[$0] == nil })
        guard !missing.isEmpty else { return }
        var i = 0, failedBatches = 0
        while i < missing.count {
            let batch = Array(missing[i..<min(i + 4, missing.count)])
            i += batch.count
            let results = await withTaskGroup(of: (String, [String: String]?).self) { g in
                for inf in batch { g.addTask { (inf, await WiktionaryVerbs.fetch(inf)) } }
                var out: [(String, [String: String]?)] = []
                for await r in g { out.append(r) }
                return out
            }
            for (inf, w) in results { if let w { wiktionary[inf] = w } }
            // Three batches in a row with nothing back means offline or blocked: try again next sync.
            failedBatches = results.allSatisfy({ $0.1 == nil }) ? failedBatches + 1 : 0
            if failedBatches >= 3 { break }
            if i % 40 == 0 || i >= missing.count {
                partsCache.removeAll()
                Self.save(wiktionary, dir.appendingPathComponent("wiktionary.json"))
            }
        }
        partsCache.removeAll()
        Self.save(wiktionary, dir.appendingPathComponent("wiktionary.json"))
    }

    // MARK: Reviewing

    public func answer(_ id: CardID, _ rating: Rating, now: Date = .now) {
        progress.cards[id.key] = fsrs.schedule(state(id), rating: rating, now: now)
        progress.updatedAt = now
        saveProgress()
    }

    /// Both cards of one word (and its tense drills) back to new.
    public func reset(item: VocabItem) { reset { $0.hasPrefix(item.id + "|") } }

    public func reset(_ deck: Deck) {
        let keys = Set(cards(in: deck).map(\.key))
        reset(keys.contains)
    }

    /// A reset card is kept as "new, changed just now": deleting it would let the other device's copy bring it back.
    private func reset(_ matches: (String) -> Bool) {
        var p = progress
        var blank = CardState()
        blank.lastReview = .now
        for k in p.cards.keys where matches(k) { p.cards[k] = blank }
        p.updatedAt = .now
        progress = p
        saveProgress()
    }

    // MARK: Sync with Google Sheets

    public func sync() async {
        guard !syncing else { return }
        syncing = true
        lastError = nil
        lookupError = nil
        defer { syncing = false }
        do {
            let before = Set(library.items.map(\.id)), beforeChapters = Set(library.chapters)
            let lib: Library
            if let token = try await tokenProvider?() {
                guard let id = SheetImporter.spreadsheetID(from: sheetLink) else { throw SheetImporter.ImportError.badLink }
                let main = try await SheetsAPI.fetch(spreadsheetID: id, accessToken: token)
                var extra: [(sheet: XLSXSheet, spreadsheetID: String)] = []
                if let lid = SheetImporter.spreadsheetID(from: lookupSheetLink) {
                    do {
                        // Only WortBar's lookup tab: the rest of that spreadsheet isn't flashcards.
                        let names = try await SheetsAPI.tabs(spreadsheetID: lid, accessToken: token)
                            .filter { !$0.hidden && SheetImporter.isLookupTabName($0.title) }.map(\.title)
                        if !names.isEmpty {
                            extra = try await SheetsAPI.fetch(spreadsheetID: lid, accessToken: token, tabs: names)
                                .filter { SheetImporter.isLookupTabName($0.name) }.map { ($0, lid) }
                        }
                    } catch {
                        lookupError = "Looked-up words: \(error.localizedDescription)"
                    }
                }
                lib = SheetImporter.library(from: main, spreadsheetID: id, extra: extra)
            } else {
                lib = try await SheetImporter.download(sheet: sheetLink)
            }
            apply(lib)
            let added = lib.items.filter { !before.contains($0.id) }.count
            let newChapters = lib.chapters.filter { !beforeChapters.contains($0) }
            var msg = "\(lib.items.count) words in \(lib.chapters.count) decks."
            if !before.isEmpty {
                if added > 0 { msg += " \(added) new word\(added == 1 ? "" : "s")." }
                if !newChapters.isEmpty { msg += " New: \(newChapters.joined(separator: ", "))." }
                if added == 0 && newChapters.isEmpty { msg += " Everything up to date." }
            }
            if let lookupError { msg += " " + lookupError }
            lastSyncMessage = msg
            Task { await syncProgress() }
            Task { await enrichVerbs() }
        } catch {
            lastError = error.localizedDescription
        }
    }

    // MARK: Editing a word (written back to its Google Sheet)

    public enum EditError: Error, LocalizedError {
        case notFromSheet, notSignedIn, rowNotFound(String)
        public var errorDescription: String? {
            switch self {
            case .notFromSheet: "This word came from an imported file, so it can't be saved back. Sync with Google Sheets first."
            case .notSignedIn: "Sign in with Google in Settings to edit words."
            case .rowNotFound(let tab): "Couldn't find this word in the \u{201C}\(tab)\u{201D} tab any more. Sync and try again."
            }
        }
    }

    /// Writes the changed fields to the word's row in its sheet, then updates the app (keeping review progress).
    public func update(_ old: VocabItem, to new: VocabItem) async throws {
        guard let src = old.source else { throw EditError.notFromSheet }
        guard let token = try await tokenProvider?() else { throw EditError.notSignedIn }
        let rows = try await SheetsAPI.values(spreadsheetID: src.spreadsheet, tab: src.tab, accessToken: token)
        guard let header = rows.first, let layout = SheetImporter.Layout(header: header) else { throw EditError.rowNotFound(src.tab) }
        guard let r = rows.indices.dropFirst().first(where: { layout.item(from: rows[$0])?.id == old.id }) else {
            throw EditError.rowNotFound(src.tab)
        }
        var cols = layout.columns
        var nextCol = header.count
        var cells: [(range: String, value: String)] = []
        let tab = SheetsAPI.quoted(src.tab)
        func put(_ key: String, _ value: String, _ oldValue: String, header name: String) {
            guard value != oldValue else { return }   // only write what changed
            if cols[key] == nil {
                guard !value.isEmpty else { return }
                cols[key] = nextCol
                cells.append(("\(tab)!\(SheetsAPI.column(nextCol))1", name))
                nextCol += 1
            }
            cells.append(("\(tab)!\(SheetsAPI.column(cols[key]!))\(r + 1)", value))
        }
        switch layout {
        case .standard:
            put("german", new.german, old.german, header: "German")
            put("english", new.english, old.english, header: "English")
            put("type", new.type.rawValue, old.type.rawValue, header: "Type")
            put("forms", new.forms, old.forms, header: "Plural / Forms")
            put("notes", new.notes, old.notes, header: "Notes")
        case .wortbar:
            let fromGerman = layout.columns["from"].map { rows[r].count > $0 && rows[r][$0].lowercased().hasPrefix("german") } ?? true
            put("german", new.german, old.german, header: "German")
            if layout.columns["english"] != nil { put("english", new.english, old.english, header: "English") }
            else { put(fromGerman ? "translation" : "search", new.english, old.english, header: "Translation") }
            put("type", new.type.rawValue.lowercased(), old.type.rawValue.lowercased(), header: "Word type")
            put("forms", new.forms, old.forms, header: "Forms")
            put("notes", new.notes, old.notes, header: "Notes")
        }
        put("example", new.example, old.example, header: "Example")
        put("exampleEnglish", new.exampleEnglish ?? "", old.exampleEnglish ?? "", header: "Example English")
        put("similar", new.similar ?? "", old.similar ?? "", header: "Similar")
        put("opposite", new.opposite ?? "", old.opposite ?? "", header: "Opposite")
        put("meaning", new.meaning ?? "", old.meaning ?? "", header: "Bedeutung")
        try await SheetsAPI.write(spreadsheetID: src.spreadsheet, cells: cells, accessToken: token)
        replace(old, with: new)
    }

    /// Swaps a word in the library; if its German text changed, its review progress moves with it.
    public func replace(_ old: VocabItem, with new: VocabItem) {
        var item = new
        item.id = VocabItem.key(new.german)
        if item.id != old.id {
            for (k, v) in progress.cards where k.hasPrefix(old.id + "|") {
                progress.cards[item.id + k.dropFirst(old.id.count)] = v
                progress.cards[k] = nil
            }
            saveProgress()
        }
        var lib = library
        if let i = lib.items.firstIndex(where: { $0.id == old.id }) { lib.items[i] = item }
        apply(lib)
    }

    public func importXLSX(_ data: Data) throws {
        apply(try SheetImporter.library(fromXLSX: data))
        lastSyncMessage = "Imported \(library.items.count) words in \(library.chapters.count) decks."
    }

    public func apply(_ lib: Library) {
        library = lib
        partsCache.removeAll()
        itemsCache.removeAll()
        statsCache.removeAll()
        itemIndex = Dictionary(lib.items.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        Self.save(lib, dir.appendingPathComponent("library.json"))
    }

    // MARK: Progress sync between devices (a shared folder, e.g. in iCloud Drive)

    public func setSyncFolder(_ url: URL) {
        let ok = url.startAccessingSecurityScopedResource()
        defer { if ok { url.stopAccessingSecurityScopedResource() } }
        do {
            #if os(macOS)
            let data = try (try? url.bookmarkData(options: [.withSecurityScope], includingResourceValuesForKeys: nil, relativeTo: nil))
                ?? url.bookmarkData()
            #else
            let data = try url.bookmarkData()
            #endif
            defaults.set(data, forKey: "syncFolder")
            syncFolderName = url.lastPathComponent
            progressSyncError = nil
            Task { await syncProgress() }
        } catch {
            progressSyncError = "Couldn't use that folder: \(error.localizedDescription)"
        }
    }

    public func clearSyncFolder() {
        defaults.removeObject(forKey: "syncFolder")
        syncFolderName = nil
        progressSyncedAt = nil
        progressSyncError = nil
    }

    private func resolveSyncFolder() -> URL? {
        guard let data = defaults.data(forKey: "syncFolder") else { return nil }
        var stale = false
        #if os(macOS)
        if let u = try? URL(resolvingBookmarkData: data, options: [.withSecurityScope], relativeTo: nil, bookmarkDataIsStale: &stale) { return u }
        #endif
        return try? URL(resolvingBookmarkData: data, options: [], relativeTo: nil, bookmarkDataIsStale: &stale)
    }

    /// Exchange review progress with the shared folder now.
    public func syncProgress() async {
        sharedPush?.cancel()
        guard syncFolderName != nil else { return }
        guard let folder = resolveSyncFolder() else {
            progressSyncError = ProgressSync.SyncError.noAccess.errorDescription
            return
        }
        let mine = progress
        let result = await withCheckedContinuation { (c: CheckedContinuation<Result<ProgressFile, Error>, Never>) in
            io.async { c.resume(returning: Result { try ProgressSync.exchange(mine, folder: folder) }) }
        }
        switch result {
        case .success(let shared):
            if shared.hasNews(for: progress) {
                progress.merge(shared)   // reviews answered meanwhile are newer and win
                saveLocally()
            }
            progressSyncedAt = .now
            progressSyncError = nil
        case .failure(let error):
            progressSyncError = error.localizedDescription
        }
    }

    private let io = DispatchQueue(label: "KarteiKarte.progress", qos: .userInitiated)
    private var sharedPush: Task<Void, Never>?

    /// Every answer is saved on this device straight away; the shared folder follows a few seconds later.
    private func saveProgress() {
        saveLocally()
        guard syncFolderName != nil else { return }
        sharedPush?.cancel()
        sharedPush = Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            if !Task.isCancelled { await self?.syncProgress() }
        }
    }

    private func saveLocally() {
        let snapshot = progress, url = dir.appendingPathComponent("progress.json")
        io.async { Self.save(snapshot, url) }
    }

    /// Number of cards in a data folder's saved progress (used by the tests).
    public nonisolated static func savedCardCount(_ dir: URL) -> Int? {
        load(ProgressFile.self, dir.appendingPathComponent("progress.json"))?.cards.count
    }

    /// Wait until everything answered so far is on disk (before quitting).
    public func flush() { io.sync {} }

    // MARK: Files

    nonisolated static func load<T: Decodable>(_ t: T.Type, _ url: URL) -> T? {
        guard let d = try? Data(contentsOf: url) else { return nil }
        let dec = JSONDecoder(); dec.dateDecodingStrategy = .iso8601
        return try? dec.decode(T.self, from: d)
    }

    nonisolated static func encode<T: Encodable>(_ v: T) throws -> Data {
        let enc = JSONEncoder(); enc.dateEncodingStrategy = .iso8601
        return try enc.encode(v)
    }

    nonisolated static func save<T: Encodable>(_ v: T, _ url: URL) {
        if let d = try? encode(v) { try? d.write(to: url, options: .atomic) }
    }
}
