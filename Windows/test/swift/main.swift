// Runs the Mac app's own Swift core (Sources/Core) on the same inputs as the Windows tests, so test/parity.test.js
// can check that the JavaScript port gives identical results. Built and run by the test:
//   swiftc ../Sources/Core/*.swift test/swift/main.swift -o <cache>/kk-swift-dump
//   kk-swift-dump <input.json> <output.json>
import Foundation

struct Input: Decodable {
    struct Sheet: Decodable { var name: String; var hidden: Bool; var rows: [[String]] }
    struct Extra: Decodable { var sheet: Sheet; var spreadsheetID: String }
    struct Lib: Decodable { var items: [VocabItem] }
    var sheets: [Sheet]
    var spreadsheetID: String?
    var extra: [Extra]
    var wikitext: [String]
    var library: String?          // path to a library.json (every verb in it is conjugated)
    var wiktionary: String?       // path to a wiktionary.json cache
    var verbs: [VocabItem]        // extra verb rows
    var progress: String          // a progress.json written by the JavaScript port
    var opposites: [String]
    var english: [[String]]       // [translation, German infinitive, "slot" or ""]
    var syncFolder: String        // holds a progress.json written by Windows; this side merges `macProgress` into it
    var macProgress: String
    var fsrsPaths: [[Int]]
    var fsrsGaps: [Double]        // seconds after `due` at which the next answer is given
}

func tensesJSON(_ p: VerbParts, _ item: VocabItem) -> [[String: Any]] {
    Conjugator.tenses(p, english: item.english).map { ["name": $0.name, "english": $0.english, "rows": $0.rows.map { [$0.pronoun, $0.form, $0.english] }] }
}
func partsJSON(_ p: VerbParts) -> [String: Any] {
    let d = try! JSONSerialization.jsonObject(with: JSONEncoder().encode(p)) as! [String: Any]
    return d
}
func stateJSON(_ c: CardState) -> [String: Any] {
    ["phase": c.phase.rawValue, "stability": c.stability, "difficulty": c.difficulty, "due": c.due.timeIntervalSince1970,
     "step": c.step, "reps": c.reps, "lapses": c.lapses]
}

let args = CommandLine.arguments
let input = try JSONDecoder().decode(Input.self, from: Data(contentsOf: URL(fileURLWithPath: args[1])))
var out: [String: Any] = [:]

// 1. Sheets → library
let sheets = input.sheets.map { XLSXSheet(name: $0.name, hidden: $0.hidden, rows: $0.rows) }
let extra = input.extra.map { (sheet: XLSXSheet(name: $0.sheet.name, hidden: $0.sheet.hidden, rows: $0.sheet.rows), spreadsheetID: $0.spreadsheetID) }
let lib = SheetImporter.library(from: sheets, spreadsheetID: input.spreadsheetID, extra: extra)
out["library"] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(lib.items))
out["chapters"] = lib.chapters
out["levels"] = lib.levels

// 2. Verbs: rule-based and refined with the Wiktionary cache
var verbItems = input.verbs
if let path = input.library, let d = try? Data(contentsOf: URL(fileURLWithPath: path)) {
    let dec = JSONDecoder(); dec.dateDecodingStrategy = .iso8601
    verbItems += try dec.decode(Input.Lib.self, from: d).items.filter { $0.type == .verb }
}
let wiki = input.wiktionary.flatMap { try? Data(contentsOf: URL(fileURLWithPath: $0)) }
    .flatMap { try? JSONDecoder().decode([String: [String: String]].self, from: $0) } ?? [:]
out["verbs"] = verbItems.map { item -> [String: Any] in
    var r: [String: Any] = ["id": item.id, "german": item.german, "forms": item.forms]
    if let p = Conjugator.parts(for: item) {
        r["rule"] = ["parts": partsJSON(p), "tenses": tensesJSON(p, item), "heading": p.fullInfinitive]
        if let w = wiki[p.infinitive] {
            var q = p
            Conjugator.refine(&q, with: w)
            r["wiki"] = ["parts": partsJSON(q), "tenses": tensesJSON(q, item), "heading": q.fullInfinitive]
        }
    }
    return r
}
out["wiktionary"] = input.wikitext.map { WiktionaryVerbs.parse($0) }

let names = ["Präsens", "Präteritum", "Perfekt", "Plusquamperfekt", "Futur I", "Futur II", "Konjunktiv I", "Konjunktiv II", "würde + Infinitiv", "Konjunktiv II Perfekt", "x"]
out["opposites"] = input.opposites.map { RelatedWord.parse($0).map { ["german": $0.german, "english": $0.english] } }
out["englishForms"] = input.english.map { e -> [String] in
    guard let v = EnglishVerb(translation: e[0], german: e[1], slot: e[2] == "slot") else { return [] }
    return names.flatMap { n in (0...6).map { v.form(tense: n, person: $0) } } + (0..<3).map { v.command(person: $0) }
}

// 3. FSRS: answer paths without fuzz
let f = FSRS(enableFuzz: false)
let t0 = Date(timeIntervalSince1970: 1_800_000_000)
out["fsrs"] = input.fsrsPaths.map { path -> [[String: Any]] in
    var c = CardState(), now = t0, steps: [[String: Any]] = []
    for (i, g) in path.enumerated() {
        if i > 0 { now = c.due.addingTimeInterval(input.fsrsGaps[i % input.fsrsGaps.count]) }
        let preview = f.previewIntervals(c, now: now)
        c = f.schedule(c, rating: Rating(rawValue: g)!, now: now)
        var s = stateJSON(c)
        s["now"] = now.timeIntervalSince1970
        s["preview"] = Rating.allCases.map { preview[$0]! }
        steps.append(s)
    }
    return steps
}
out["format"] = ([30, 59, 61, 3599, 3600, 7200, 86399, 86400, 86400 * 29.4, 86400 * 45, 86400 * 400] as [Double]).map { FSRS.format($0) }

// 4. progress.json written by JavaScript: the Mac must be able to read it.
let dec = JSONDecoder(); dec.dateDecodingStrategy = .iso8601
let progress = try dec.decode(ProgressFile.self, from: Data(input.progress.utf8))
let enc = JSONEncoder(); enc.dateEncodingStrategy = .iso8601; enc.outputFormatting = .sortedKeys
out["progress"] = try JSONSerialization.jsonObject(with: enc.encode(progress))

// 5. The Mac's own ProgressSync on a folder Windows wrote to.
let mac = try dec.decode(ProgressFile.self, from: Data(input.macProgress.utf8))
let merged = try ProgressSync.exchange(mac, folder: URL(fileURLWithPath: input.syncFolder))
out["synced"] = try JSONSerialization.jsonObject(with: enc.encode(merged))

try JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]).write(to: URL(fileURLWithPath: args[2]))
