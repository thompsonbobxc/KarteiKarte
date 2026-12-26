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
    precondition(row(u, "Präteritum", 0) == "überlegte mich" && row(u, "Perfekt", 2) == "hat sich überlegt")
    var g = Conjugator.parts(for: verb("umgehen mit (+ Dat.)", "geht um · ging um · ist umgegangen"))!
    Conjugator.refine(&g, with: ["Präteritum_ich": "umging", "Partizip II": "umgangen"])
    precondition(row(g, "Präteritum", 0) == "ging um" && row(g, "Perfekt", 0) == "bin umgegangen")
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
            let skip = Set(["sich", "mich", "dich"] + (p.complement?.split(separator: " ").map(String.init) ?? []))
            func bare(_ s: String) -> [String] { s.split(separator: " ").map(String.init).filter { !skip.contains($0) } }
            if bare(want) != bare(form) { wrong.append("\(item.german) \(key): \(form) / Wiktionary \(want)") }
        }
    }
    print("Library verbs: \(checked) compared with Wiktionary (\(separable) separable), sheet forms kept for \(kept)")
    print("Differences: \(wrong.count)"); wrong.forEach { print(" ", $0) }
}
