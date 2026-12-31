import Foundation
import Core

// 1. Spreadsheet import
let path = CommandLine.arguments.dropFirst().first ?? "vocab.xlsx"
let data = try Data(contentsOf: URL(fileURLWithPath: path))
let lib = try SheetImporter.library(fromXLSX: data)
print("Words: \(lib.items.count) unique, chapters: \(lib.chapters.count)")
for c in lib.chapters { print("  \(c): \(lib.items.filter { $0.chapters.contains(c) }.count)") }
var byType: [WordType: Int] = [:]
for i in lib.items { byType[i.type, default: 0] += 1 }
print("By type:", WordType.allCases.map { "\($0.plural)=\(byType[$0] ?? 0)" }.joined(separator: ", "))
print("Levels:", lib.levels)
let sample = lib.items.first { $0.german == "die Frage" }!
print("Sample:", sample.german, "=", sample.english, sample.forms, sample.gender as Any, sample.chapters)
precondition(lib.chapters.first == "A1 Chapter 1" && !lib.chapters.contains("New Chapter Template"))
precondition(!lib.chapters.contains { $0.hasPrefix("_") })

// 2. FSRS behaviour
let f = FSRS(enableFuzz: false)
var c = CardState()
let t0 = Date(timeIntervalSince1970: 1_800_000_000)
var now = t0
func show(_ label: String) {
    print(String(format: "%-28@ phase=%-10@ S=%6.2f D=%5.2f next in %@", label as NSString, c.phase.rawValue as NSString, c.stability, c.difficulty, FSRS.format(c.due.timeIntervalSince(now)) as NSString))
}
print("\nPreview for a new card:", f.previewIntervals(c, now: now).sorted { $0.key.rawValue < $1.key.rawValue }.map { "\($0.key.label) \($0.value)" })
c = f.schedule(c, rating: .good, now: now); show("new → Good")
now = c.due; c = f.schedule(c, rating: .good, now: now); show("learning → Good (graduate)")
for i in 1...5 { now = c.due; c = f.schedule(c, rating: .good, now: now); show("review \(i) → Good") }
now = c.due; c = f.schedule(c, rating: .again, now: now); show("review → Again (lapse)")
now = c.due; c = f.schedule(c, rating: .good, now: now); show("relearning → Good")
let p = f.previewIntervals(c, now: c.due)
print("Preview at next review:", Rating.allCases.map { "\($0.label) \(p[$0]!)" })
// Recall probability should equal desired retention when the card is due.
let r = f.retrievability(days: c.due.timeIntervalSince(c.lastReview!) / 86400, stability: c.stability)
print(String(format: "Retrievability at due date: %.3f (target 0.90)", r))
precondition(abs(r - 0.9) < 0.03)

// 3. Progress merge
var a = ProgressFile(), b = ProgressFile()
var older = CardState(); older.lastReview = t0; older.reps = 1
var newer = CardState(); newer.lastReview = t0.addingTimeInterval(100); newer.reps = 5
a.cards["x|de2en"] = older; b.cards["x|de2en"] = newer; b.cards["y|de2en"] = older
a.merge(b)
precondition(a.cards["x|de2en"]?.reps == 5 && a.cards.count == 2)
print("\nAll core checks passed.")

// 4. Optionally load the words into the app's local store (for running the app before the sheet is shared).
if CommandLine.arguments.contains("--install") {
    MainActor.assumeIsolated {
    let store = Store()
    store.apply(lib)
    print("Installed \(lib.items.count) words into the app's local library.")
    }
}

// 5. Live download check: does Google hand out the sheet by link?
if CommandLine.arguments.contains("--live") {
    let link = ProcessInfo.processInfo.environment["SHEET"] ?? ""   // SHEET=<link> .build/debug/CoreTest … --live
    let sem = DispatchSemaphore(value: 0)
    Task.detached {
        do { let l = try await SheetImporter.download(sheet: link); print("Live sync OK: \(l.items.count) words") }
        catch { print("Live sync failed: \(error.localizedDescription)") }
        sem.signal()
    }
    sem.wait()
}

// 6. Sheets API response parsing (same shape Google returns for includeGridData)
let apiJSON = """
{"sheets":[
 {"properties":{"title":"Start Here"},"data":[{"rowData":[{"values":[{"formattedValue":"How this works"}]}]}]},
 {"properties":{"title":"_orig Sheet1","hidden":true},"data":[{"rowData":[{"values":[{"formattedValue":"German"},{"formattedValue":"English"}]},{"values":[{"formattedValue":"alt"},{"formattedValue":"old"}]}]}]},
 {"properties":{"title":"B1 Chapter 31"},"data":[{"rowData":[
   {"values":[{"formattedValue":"German"},{"formattedValue":"English"},{"formattedValue":"Type"},{"formattedValue":"Plural / Forms"}]},
   {"values":[{"formattedValue":"die Umwelt"},{"formattedValue":"environment"},{"formattedValue":"Noun"},{"formattedValue":"no plural"}]},
   {},
   {"values":[{"formattedValue":"schützen"},{"formattedValue":"to protect"},{}]}
 ]}]}
]}
"""
let apiLib = SheetImporter.library(from: try SheetsAPI.parse(Data(apiJSON.utf8)))
print("\nSheets API parse:", apiLib.chapters, apiLib.items.map { "\($0.german)=\($0.english) [\($0.type.rawValue)]" })
precondition(apiLib.chapters == ["B1 Chapter 31"] && apiLib.items.count == 2 && apiLib.items[1].type == .other)
print("Sheets API parse OK")

// 7. Verb tables
if CommandLine.arguments.contains("--verbs") {
    var failed = 0
    for item in lib.items where item.type == .verb {
        guard let p = Conjugator.parts(for: item) else { print("NO PARTS:", item.german, "|", item.forms); failed += 1; continue }
        _ = Conjugator.tenses(p)
    }
    print("Verbs without tables: \(failed)")
    for g in ["sprechen", "abhängen von (+ Dat.)", "sich auseinandersetzen mit (+ Dat.)", "spazieren gehen", "sein", "können", "arbeiten", "halten", "lesen", "fahren", "öffnen", "sich ändern", "wissen", "denken", "sammeln"] {
        guard let item = lib.items.first(where: { $0.german == g }), let p = Conjugator.parts(for: item) else { print("missing", g); continue }
        print("\n\(p.displayInfinitive)  [\(p.auxiliary)]" + (p.preposition.map { "  \($0)" } ?? ""))
        for t in Conjugator.tenses(p) where ["Präsens", "Präteritum", "Perfekt", "Konjunktiv II", "Imperativ"].contains(t.name) {
            print("  \(t.name.padding(toLength: 14, withPad: " ", startingAt: 0)) " + t.rows.map(\.form).joined(separator: " | "))
        }
    }
}

// 8. Wiktionary refinement (network)
if CommandLine.arguments.contains("--wiki") {
    let sem = DispatchSemaphore(value: 0)
    let sample = lib.items.filter { ["sprechen", "abhängen von (+ Dat.)", "halten", "sich ändern", "wehtun", "stehen"].contains($0.german) }
    Task.detached {
        for item in sample {
            guard var p = Conjugator.parts(for: item) else { continue }
            let rule = Conjugator.tenses(p)
            let w = await WiktionaryVerbs.fetch(p.infinitive) ?? [:]
            Conjugator.refine(&p, with: w)
            let wiki = Conjugator.tenses(p)
            let diffs = zip(rule, wiki).flatMap { a, b in zip(a.rows, b.rows).filter { $0.form != $1.form }.map { "\(a.name) \($0.pronoun): \($0.form) → \($1.form)" } }
            print("\(p.displayInfinitive): wiktionary \(w.isEmpty ? "none" : "\(w.count) fields"), \(diffs.count) changes", diffs.prefix(4))
        }
        sem.signal()
    }
    sem.wait()
}

// Nomen-Verb tab: Bedeutung column and type are picked up; old saved items without "meaning" still decode.
do {
    let tab = XLSXSheet(name: "Nomen-Verb-Verbindungen", hidden: false, rows: [
        ["German", "Bedeutung", "English", "Type", "Example", "Notes"],
        ["Angst haben vor (+ Dat.)", "sich ängstigen vor", "to be afraid of", "Nomen-Verb", "Ich habe Angst davor, zu spät zu kommen.", ""],
    ])
    let lib = SheetImporter.library(from: [tab])
    let it = lib.items[0]
    precondition(it.type == .nounVerb && it.meaning == "sich ängstigen vor" && it.english == "to be afraid of"
                 && it.example.hasPrefix("Ich habe Angst"), "nomen-verb import")
    precondition(WordType(sheetValue: "Noun") == .noun && WordType(sheetValue: "n") == .noun, "noun still noun")
    let old = #"{"id":"x","german":"x","english":"y","type":"Noun","forms":"","example":"","notes":"","chapters":["c"]}"#
    let dec = try JSONDecoder().decode(VocabItem.self, from: Data(old.utf8))
    precondition(dec.meaning == nil, "old json")
    print("nomen-verb import ok:", it.german, "→", it.meaning!, "/", it.english)
}

// WortBar's lookup tab: German side, article, plural, verb forms and phrases.
do {
    let wb = XLSXSheet(name: "Words I had to look up", hidden: false, rows: [
        ["First looked up", "Search", "From", "Translation", "To", "German", "Article", "Word type", "Grammar", "Times looked up"],
        ["13/12/2026", "gondola", "English", "Gondel", "German", "Gondel", "die", "noun", "die Gondel (pl. die Gondeln)", "2"],
        ["13/12/2026", "notfall", "German", "emergency", "English", "notfall", "der", "noun", "der Notfall (pl. die Notfälle)", "1"],
        ["15/12/2026", "to run", "English", "laufen", "German", "laufen", "", "verb", "laufen: lief, ist gelaufen", "2"],
        ["16/12/2026", "the regular routine", "English", "Die gewohnte Routine", "German", "Die gewohnte Routine", "", "adjective, noun", "gewohnt; die Routine", "1"],
        ["16/12/2026", "verfolgt", "German", "pursued", "English", "verfolgt", "", "verb", "verfolgen: verfolgte, hat verfolgt – Präsens or Imperativ (verfolgt)", "1"],
    ])
    let chapter = XLSXSheet(name: "A1 Chapter 1", hidden: false, rows: [
        ["German", "English", "Type", "Plural / Forms", "Example", "Notes"],
        ["der Notfall", "emergency", "Noun", "die Notfälle", "", ""],
    ])
    let lib = SheetImporter.library(from: [chapter], spreadsheetID: "MAIN", extra: [(wb, "WORTBAR")])
    func find(_ g: String) -> VocabItem { lib.items.first { $0.german == g }! }
    precondition(find("die Gondel").english == "gondola" && find("die Gondel").forms == "die Gondeln", "gondel")
    let notfall = find("der Notfall")
    precondition(notfall.chapters == ["A1 Chapter 1", "Words I had to look up"] && notfall.source?.spreadsheet == "MAIN", "merged into chapter word")
    let laufen = find("laufen")
    precondition(laufen.type == .verb && laufen.english == "to run" && laufen.forms == "lauft · lief · ist gelaufen", "laufen forms \(laufen.forms)")
    precondition(laufen.source == SourceRef(spreadsheet: "WORTBAR", tab: "Words I had to look up"), "source")
    precondition(Conjugator.parts(for: laufen) != nil, "laufen conjugates")
    precondition(find("Die gewohnte Routine").type == .phrase, "phrase")
    precondition(find("verfolgt").forms == "", "inflected lookup has no forms")
    precondition(lib.chapters == ["A1 Chapter 1", "Words I had to look up"], "decks")
    precondition(SheetsAPI.column(0) == "A" && SheetsAPI.column(25) == "Z" && SheetsAPI.column(26) == "AA", "columns")
    precondition(SheetsAPI.quoted("Bob's tab") == "'Bob''s tab'", "quote")
    print("WortBar lookups ok:", lib.items.map(\.german))
}

// Live Wiktionary check, as the app runs it: batches of 4 at once.  CoreTest <xlsx> --wiktionary [count]
if let k = CommandLine.arguments.firstIndex(of: "--wiktionary") {
    let n = CommandLine.arguments.count > k + 1 ? Int(CommandLine.arguments[k + 1]) ?? 40 : 40
    let verbs = Array(Set(lib.items.compactMap { $0.type == .verb ? Conjugator.parts(for: $0)?.infinitive : nil })).sorted().prefix(n)
    let sem = DispatchSemaphore(value: 0)
    Task.detached {
        var ok = 0, empty = 0, failed: [String] = []
        let list = Array(verbs)
        var i = 0
        while i < list.count {
            let batch = Array(list[i..<min(i + 4, list.count)]); i += batch.count
            await withTaskGroup(of: (String, [String: String]?).self) { g in
                for v in batch { g.addTask { (v, await WiktionaryVerbs.fetch(v)) } }
                for await (v, r) in g {
                    if let r { if r.isEmpty { empty += 1 } else { ok += 1 } } else { failed.append(v) }
                }
            }
        }
        print("Wiktionary: \(ok) with tables, \(empty) without, \(failed.count) failed \(failed)")
        sem.signal()
    }
    sem.wait()
}

// Separable verbs: the prefix survives in every simple tense, however the forms were written.
do {
    func verb(_ g: String, _ f: String) -> VocabItem {
        SheetImporter.library(from: [XLSXSheet(name: "T", hidden: false, rows: [["German", "English", "Type", "Plural / Forms"], [g, "x", "Verb", f]])]).items[0]
    }
    func row(_ p: VerbParts, _ t: String, _ i: Int) -> String { Conjugator.tenses(p).first { $0.name == t }!.rows[i].form }
    precondition(SheetImporter.verbForms(fromWortBar: "zusammenhalten: hielt zusammen, hat zusammengehalten", infinitive: "zusammenhalten")
                 == "haltet zusammen · hielt zusammen · hat zusammengehalten")
    // Forms as saved by earlier versions, before the next sync.
    var z = Conjugator.parts(for: verb("zusammenhalten", "zusammenhaltet · hielt zusammen · hat zusammengehalten"))!
    precondition(row(z, "Präteritum", 4) == "hieltet zusammen", row(z, "Präteritum", 4))
    Conjugator.refine(&z, with: ["Präsens_ich": "halte zusammen", "Präsens_du": "hältst zusammen", "Präsens_er, sie, es": "hält zusammen",
                                 "Präteritum_ich": "hielt zusammen", "Konjunktiv II_ich": "hielte zusammen", "Partizip II": "zusammengehalten"])
    precondition(row(z, "Präsens", 2) == "hält zusammen" && row(z, "Präsens", 4) == "haltet zusammen" && row(z, "Konjunktiv II", 0) == "hielte zusammen")
    precondition(row(z, "Imperativ", 1) == "Haltet zusammen!" && row(z, "Perfekt", 0) == "habe zusammengehalten")
    // Wiktionary describes the other verb of the same spelling: keep the sheet's forms.
    var u = Conjugator.parts(for: verb("sich überlegen", "überlegt sich · überlegte sich · hat sich überlegt"))!
    Conjugator.refine(&u, with: ["Präteritum_ich": "legte über", "Partizip II": "übergelegt"])
    precondition(row(u, "Präteritum", 0) == "überlegte mir" && row(u, "Perfekt", 2) == "hat sich überlegt")
    var g = Conjugator.parts(for: verb("umgehen mit (+ Dat.)", "geht um · ging um · ist umgegangen"))!
    Conjugator.refine(&g, with: ["Präteritum_ich": "umging", "Partizip II": "umgangen"])
    precondition(row(g, "Präteritum", 0) == "ging mit … um" && row(g, "Perfekt", 0) == "bin mit … umgegangen")
    print("Separable verbs OK")
}

// Every verb in the app's own data against Wiktionary's forms.  CoreTest <xlsx> --library <data folder>
if let k = CommandLine.arguments.firstIndex(of: "--library"), CommandLine.arguments.count > k + 1 {
    let dir = URL(fileURLWithPath: CommandLine.arguments[k + 1])
    let decoder = JSONDecoder(); decoder.dateDecodingStrategy = .iso8601
    let mine = try decoder.decode(Library.self, from: Data(contentsOf: dir.appendingPathComponent("library.json")))
    let wiki = try JSONDecoder().decode([String: [String: String]].self, from: Data(contentsOf: dir.appendingPathComponent("wiktionary.json")))
    var checked = 0, separable = 0, kept: [String] = [], wrong: [String] = []
    for item in mine.items where item.type == .verb {
        guard var p = Conjugator.parts(for: item) else { wrong.append("no table: \(item.german)"); continue }
        let sheetParticiple = p.participle
        guard let w = wiki[p.infinitive], !w.isEmpty else { continue }
        Conjugator.refine(&p, with: w)
        if !p.fromWiktionary { kept.append("\(item.german) (\(sheetParticiple))"); continue }
        checked += 1
        if p.particle != nil { separable += 1 }
        let tables = Conjugator.tenses(p)
        for (key, tense, i) in [("Präsens_ich", "Präsens", 0), ("Präsens_du", "Präsens", 1), ("Präsens_er, sie, es", "Präsens", 2),
                                ("Präteritum_ich", "Präteritum", 0), ("Konjunktiv II_ich", "Konjunktiv II", 0)] {
            guard let want = w[key]?.components(separatedBy: ",").first, let form = tables.first(where: { $0.name == tense })?.rows[i].form else { continue }
            let skip = Set(["sich", "mich", "dich", "mir", "dir"] + [p.complement, p.prepositionSlot].compactMap { $0 }.flatMap { $0.split(separator: " ").map(String.init) })
            func bare(_ s: String) -> [String] { s.split(separator: " ").map(String.init).filter { !skip.contains($0) } }
            if bare(want) != bare(form) { wrong.append("\(item.german) \(key): \(form) / Wiktionary \(want)") }
        }
    }
    print("Library verbs: \(checked) compared with Wiktionary (\(separable) separable), sheet forms kept for \(kept)")
    print("Differences: \(wrong.count)"); wrong.forEach { print(" ", $0) }
}

// English beside each form, prepositions kept, and dative reflexives.
do {
    func tables(_ g: String, _ e: String, _ f: String) -> (String, Int) -> Tense.Row {
        let item = SheetImporter.library(from: [XLSXSheet(name: "T", hidden: false, rows: [["German", "English", "Type", "Plural / Forms"], [g, e, "Verb", f]])]).items[0]
        let t = Conjugator.tenses(Conjugator.parts(for: item)!, english: item.english)
        return { name, i in t.first { $0.name == name }!.rows[i] }
    }
    func check(_ r: Tense.Row, _ de: String, _ en: String) { precondition(r.form == de && r.english == en, "\(r.form) | \(r.english)") }
    let s = tables("sprechen über (+ Akk.)", "to talk about", "spricht über · sprach über · hat gesprochen über")
    check(s("Präsens", 0), "spreche über …", "I talk about …")
    check(s("Perfekt", 2), "hat über … gesprochen", "he/she/it has talked about …")
    check(s("Futur I", 3), "werden über … sprechen", "we will talk about …")
    let n = tables("nachdenken über (+ Akk.)", "to think about, to reflect on", "denkt nach · dachte nach · hat nachgedacht")
    check(n("Präteritum", 1), "dachtest über … nach", "you thought about …")
    let m = tables("sich merken", "to remember", "merkt sich · merkte sich · hat sich gemerkt")
    check(m("Präsens", 0), "merke mir", "I remember")
    check(m("Imperativ", 0), "Merk dir!", "Remember!")
    let a = tables("sich amüsieren", "to enjoy oneself, to have fun", "amüsiert sich · amüsierte sich · hat sich amüsiert")
    check(a("Perfekt", 5), "haben sich amüsiert", "they/you have enjoyed themselves")
    check(a("Imperativ", 1), "Amüsiert euch!", "Enjoy yourselves!")
    let k = tables("können", "can, to be able to", "kann · konnte · hat gekonnt")
    check(k("Präsens", 2), "kann", "he/she/it can")
    check(k("Futur I", 0), "werde können", "I will be able to")
    let f = tables("sich freuen auf (+ Akk.)", "to look forward to", "freut sich auf · freute sich auf · hat sich gefreut auf")
    check(f("Konjunktiv II Perfekt", 0), "hätte mich auf … gefreut", "I would have looked forward to …")
    for (e, past, pp) in [("to stop", "stopped", "stopped"), ("to carry out", "carried out", "carried out"), ("to prefer", "preferred", "preferred"),
                          ("to visit", "visited", "visited"), ("to rewrite", "rewrote", "rewritten"), ("to oversleep", "overslept", "overslept"),
                          ("to open", "opened", "opened"), ("to play", "played", "played"), ("to found", "founded", "founded"), ("to wait and see", "waited and saw", "waited and seen"), ("to be", "was", "been")] {
        let v = EnglishVerb(translation: e, german: "x")!
        precondition(v.form(tense: "Präteritum", person: 0) == "I " + past && v.form(tense: "Perfekt", person: 0) == "I have " + pp, e)
    }
    print("English verb forms OK")
}

// "Example English" column, next to or instead of the older headers.
do {
    let lib = SheetImporter.library(from: [XLSXSheet(name: "T", hidden: false, rows: [
        ["German", "English", "Type", "Plural / Forms", "Example", "Example English", "Notes"],
        ["die Frage", "question", "Noun", "die Fragen", "Ich habe eine Frage.", "I have a question.", "note"]])])
    let i = lib.items[0]
    precondition(i.english == "question" && i.example == "Ich habe eine Frage." && i.exampleEnglish == "I have a question." && i.notes == "note")
    print("Example translations OK")

    let adj = SheetImporter.library(from: [XLSXSheet(name: "T", hidden: false, rows: [
        ["German", "English", "Type", "Example", "Example English", "Opposite", "Notes"],
        ["alt", "old", "Adjective", "", "", "neu = new; jung = young", ""],
        ["faul", "lazy", "Adjective", "", "", "fleißig", ""],
        ["blau", "blue", "Adjective", "", "", "", "a note"]])]).items
    precondition(adj[0].opposites.map(\.german) == ["neu", "jung"] && adj[0].opposites.map(\.english) == ["new", "young"])
    precondition(adj[1].opposites.map(\.german) == ["fleißig"] && adj[1].opposites[0].english.isEmpty)
    precondition(adj[2].opposites.isEmpty && adj[2].notes == "a note")
    print("Opposites OK")

    let verbs = SheetImporter.library(from: [XLSXSheet(name: "T", hidden: false, rows: [
        ["German", "English", "Type", "Plural / Forms", "Example", "Example English", "Similar", "Opposite", "Notes"],
        ["beginnen", "to begin", "Verb", "", "", "", "anfangen = to begin; starten = to start", "enden = to end", "x"]])]).items
    precondition(verbs[0].similarWords.map(\.german) == ["anfangen", "starten"] && verbs[0].similarWords.map(\.english) == ["to begin", "to start"])
    precondition(verbs[0].opposites.map(\.german) == ["enden"] && verbs[0].notes == "x")
    print("Similar words OK")
}

// Study sessions and progress sync, with two "devices" sharing a folder.
@MainActor func storeChecks() async throws {
    let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("KarteiKarteTest-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: tmp) }
    let shared = tmp.appendingPathComponent("shared")
    try FileManager.default.createDirectory(at: shared, withIntermediateDirectories: true)
    var suites: [String] = []
    defer { suites.forEach { UserDefaults.standard.removePersistentDomain(forName: $0) } }
    func device(_ n: String) -> Store {
        let suite = "KarteiKarteTest-\(n)-\(UUID().uuidString)"; suites.append(suite)
        let s = Store(defaults: UserDefaults(suiteName: suite)!, directory: tmp.appendingPathComponent(n))
        s.apply(lib)
        return s
    }
    let mac = device("mac"), phone = device("phone")
    let deck = Deck(kind: .chapter("A1 Chapter 1"), title: "A1 Chapter 1")
    let words = mac.items(in: deck).count
    precondition(mac.stats(deck).toReview == words * 2)

    // Twenty at random, all German → English, never the same word twice, not the list order.
    let one = mac.session(for: deck, size: 20), two = mac.session(for: deck, size: 20)
    precondition(one.count == 20 && Set(one.map(\.item)).count == 20 && one.allSatisfy { $0.direction == .germanToEnglish })
    precondition(one != two && one.map(\.item) != mac.items(in: deck).prefix(20).map(\.id), "random order")
    for id in one { mac.answer(id, .easy) }
    precondition(mac.stats(deck).toReview == words * 2 - 20, "the rest stays to review")
    // Another deck is unaffected by what was studied here: no shared daily limit.
    let other = Deck(kind: .chapter("B1 Chapter 21"), title: "B1 Chapter 21")
    precondition(mac.session(for: other, size: 20).count == 20)
    // Overdue cards come in, but new words keep a quarter of the session.
    let later = Date.now.addingTimeInterval(400 * 86400)
    let mixed = mac.session(for: deck, size: 20, now: later)
    precondition(mixed.count == 20 && mixed.filter { mac.state($0).isNew }.count == 5, "15 due + 5 new")
    // Everything answered: practising ahead still works.
    let small = Deck(kind: .chapterType("A1 Chapter 1", .verb), title: "Verbs")
    for id in phone.cards(in: small) { phone.answer(id, .easy) }
    precondition(phone.stats(small).toReview == 0 && !phone.session(for: small, size: 20).isEmpty)

    mac.setSyncFolder(shared); phone.setSyncFolder(shared)
    precondition(mac.syncFolderName == "shared" && mac.progressSyncError == nil, mac.progressSyncError ?? "no folder")
    await mac.syncProgress(); await phone.syncProgress(); await mac.syncProgress()
    precondition(mac.progressSyncError == nil && phone.progressSyncError == nil, "\(mac.progressSyncError ?? "") \(phone.progressSyncError ?? "")")
    precondition(Set(mac.progress.cards.keys) == Set(phone.progress.cards.keys) && mac.stats(deck).learned == phone.stats(deck).learned)
    // A reset on one device reaches the other instead of being undone by it.
    try await Task.sleep(for: .seconds(1.2))
    phone.reset(item: phone.item(one[0].item)!)
    await phone.syncProgress(); await mac.syncProgress(); await phone.syncProgress()
    precondition(mac.state(one[0]).isNew && phone.state(one[0]).isNew, "reset synced")
    // An unreadable shared file is reported, not overwritten.
    let file = shared.appendingPathComponent("progress.json")
    try Data("broken".utf8).write(to: file)
    await mac.syncProgress()
    precondition(mac.progressSyncError != nil)
    let left = try String(contentsOf: file, encoding: .utf8)
    precondition(left == "broken")
    // Saved progress survives a restart.
    mac.flush()
    precondition(Store.savedCardCount(tmp.appendingPathComponent("mac")) == mac.progress.cards.count)
    print("Study sessions and progress sync OK")

    // Sidebar cost: every deck's counts, first time and cached.
    let d = mac.decks, all = d.overview + d.levels + d.chapters + d.types
    let clock = ContinuousClock()
    mac.answer(one[1], .good)
    let cold = clock.measure { for x in all { _ = mac.stats(x) } }, warm = clock.measure { for x in all { _ = mac.stats(x) } }
    print("Counting \(all.count) decks: \(cold) after an answer, \(warm) on other redraws")
}
do {
    let sem = DispatchSemaphore(value: 0)
    var failure: Error?
    Task { @MainActor in
        do { try await storeChecks() } catch { failure = error }
        sem.signal()
    }
    while sem.wait(timeout: .now()) == .timedOut { RunLoop.main.run(until: .now.addingTimeInterval(0.02)) }
    if let failure { throw failure }
}

// Every verb with its English, to read through:  CoreTest <xlsx> --english <library.json>
if let k = CommandLine.arguments.firstIndex(of: "--english"), CommandLine.arguments.count > k + 1 {
    let decoder = JSONDecoder(); decoder.dateDecodingStrategy = .iso8601
    let mine = try decoder.decode(Library.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[k + 1])))
    for item in mine.items where item.type == .verb {
        guard let p = Conjugator.parts(for: item) else { print("no table:", item.german); continue }
        let t = Conjugator.tenses(p, english: item.english)
        func r(_ n: String, _ i: Int) -> String { let x = t.first { $0.name == n }!.rows[i]; return "\(x.form) = \(x.english)" }
        print("\(p.fullInfinitive): \(r("Präsens", 2)) | \(r("Präteritum", 0)) | \(r("Perfekt", 0))")
    }
}
