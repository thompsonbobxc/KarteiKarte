import Foundation

/// Turns a Google Sheets workbook into a vocabulary library.
/// Every visible tab whose cell A1 says "German" is a chapter; new tabs are picked up automatically.
public enum SheetImporter {
    public static let ignoredTabs: Set<String> = ["start here", "new chapter template"]

    /// Accepts a full Google Sheets URL or a bare spreadsheet ID.
    public static func spreadsheetID(from input: String) -> String? {
        let s = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if let r = s.range(of: #"/spreadsheets/d/([A-Za-z0-9_-]+)"#, options: .regularExpression) {
            return String(s[r]).components(separatedBy: "/").last
        }
        return s.range(of: #"^[A-Za-z0-9_-]{25,}$"#, options: .regularExpression) != nil ? s : nil
    }

    public static func exportURL(for id: String) -> URL {
        URL(string: "https://docs.google.com/spreadsheets/d/\(id)/export?format=xlsx")!
    }

    public static func download(sheet input: String) async throws -> Library {
        guard let id = spreadsheetID(from: input) else { throw ImportError.badLink }
        var req = URLRequest(url: exportURL(for: id))
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.timeoutInterval = 60
        let (data, resp) = try await URLSession.shared.data(for: req)
        if let h = resp as? HTTPURLResponse, h.statusCode != 200 {
            throw h.statusCode == 401 || h.statusCode == 403 || h.statusCode == 404 ? ImportError.notShared : ImportError.http(h.statusCode)
        }
        // A private sheet redirects to a Google sign-in page (HTML) instead of the file.
        if data.prefix(2) != Data([0x50, 0x4B]) { throw ImportError.notShared }
        return try library(fromXLSX: data)
    }

    public static func library(fromXLSX data: Data) throws -> Library {
        try library(from: XLSXReader.read(data))
    }

    /// Builds the library. `spreadsheetID` is remembered on each word so edits can be written back.
    /// `extra` are tabs from other spreadsheets (e.g. WortBar's "words i had to look up") with their spreadsheet IDs.
    public static func library(from sheets: [XLSXSheet], spreadsheetID: String? = nil,
                               extra: [(sheet: XLSXSheet, spreadsheetID: String)] = []) -> Library {
        var lib = Library()
        var order: [String] = []
        var byKey: [String: VocabItem] = [:]
        let all = sheets.map { ($0, spreadsheetID) } + extra.map { ($0.sheet, Optional($0.spreadsheetID)) }
        for (sheet, ssID) in all where !sheet.hidden {
            let name = sheet.name.trimmingCharacters(in: .whitespaces)
            if name.hasPrefix("_") || ignoredTabs.contains(name.lowercased()) { continue }
            guard let header = sheet.rows.first, let layout = Layout(header: header) else { continue }
            var count = 0
            for row in sheet.rows.dropFirst() {
                guard var item = layout.item(from: row) else { continue }
                if let existing = byKey[item.id] {
                    var e = existing
                    if !e.chapters.contains(name) { e.chapters.append(name) }
                    if e.example.isEmpty { e.example = item.example; e.exampleEnglish = item.exampleEnglish }
                    else if e.exampleEnglish == nil, e.example == item.example { e.exampleEnglish = item.exampleEnglish }
                    if e.forms.isEmpty { e.forms = item.forms }
                    if e.meaning == nil { e.meaning = item.meaning }
                    if e.opposite == nil { e.opposite = item.opposite }
                    if e.similar == nil { e.similar = item.similar }
                    byKey[item.id] = e
                } else {
                    item.chapters = [name]
                    item.source = ssID.map { SourceRef(spreadsheet: $0, tab: name) }
                    byKey[item.id] = item
                    order.append(item.id)
                }
                count += 1
            }
            if count > 0 { lib.chapters.append(name) }
        }
        lib.items = order.compactMap { byKey[$0] }
        lib.syncedAt = .now
        return lib
    }

    /// Tabs whose names look like WortBar's lookup tab ("words i had to look up").
    public static func isLookupTabName(_ name: String) -> Bool {
        let n = name.lowercased()
        return n.contains("look up") || n.contains("looked up") || n.contains("lookup")
    }

    /// The two tab layouts the app understands, found from the header row.
    public enum Layout {
        /// German | English | Type | Plural / Forms | Example | Notes (+ optional Bedeutung, Example English), in any order.
        case standard([String: Int])
        /// WortBar's log: First looked up | Search | From | Translation | To | German | Article | Word type | Grammar …
        case wortbar([String: Int])

        public init?(header: [String]) {
            let h = header.map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
            if h.contains("search"), h.contains("translation"), h.contains("from") {
                var m: [String: Int] = [:]
                for (i, t) in h.enumerated() {
                    let key: String? = switch t {
                    case "search": "search"
                    case "from": "from"
                    case "translation": "translation"
                    case "german": "german"
                    case "article": "article"
                    case "word type", "type": "type"
                    case "grammar": "grammar"
                    default: SheetImporter.standardKey(t)
                    }
                    if let key, m[key] == nil { m[key] = i }
                }
                self = .wortbar(m)
            } else if h.first == "german" {
                var m: [String: Int] = [:]
                for (i, t) in h.enumerated() { if let k = SheetImporter.standardKey(t), m[k] == nil { m[k] = i } }
                self = .standard(m)
            } else { return nil }
        }

        public var columns: [String: Int] {
            switch self { case .standard(let m), .wortbar(let m): m }
        }

        public func item(from row: [String]) -> VocabItem? {
            let cols = columns
            func v(_ k: String) -> String {
                guard let i = cols[k], i < row.count else { return "" }
                return row[i].trimmingCharacters(in: .whitespacesAndNewlines)
            }
            switch self {
            case .standard:
                let de = v("german"), en = v("english")
                guard !de.isEmpty, !en.isEmpty else { return nil }
                return VocabItem(id: VocabItem.key(de), german: de, english: en, type: WordType(sheetValue: v("type")),
                                 forms: v("forms"), example: v("example"), notes: v("notes"),
                                 meaning: v("meaning").isEmpty ? nil : v("meaning"),
                                 exampleEnglish: v("exampleEnglish").isEmpty ? nil : v("exampleEnglish"),
                                 opposite: v("opposite").isEmpty ? nil : v("opposite"),
                                 similar: v("similar").isEmpty ? nil : v("similar"), chapters: [])
            case .wortbar:
                let fromGerman = v("from").lowercased().hasPrefix("german") || v("from").lowercased() == "de"
                let search = v("search"), translation = v("translation")
                var de = !v("german").isEmpty ? v("german") : (fromGerman ? search : translation)
                let en = !v("english").isEmpty ? v("english") : (fromGerman ? translation : search)
                guard !de.isEmpty, !en.isEmpty else { return nil }
                let rawType = v("type").lowercased(), grammar = v("grammar")
                let words = de.split(separator: " ").count
                let hasArticle = ["der ", "die ", "das "].contains { de.lowercased().hasPrefix($0) }
                var type: WordType = rawType.contains(",") || rawType.contains("sentence") || rawType.contains("phrase")
                    ? .phrase : WordType(sheetValue: rawType)
                if words > (hasArticle ? 2 : 1), type != .verb { type = .phrase }
                var forms = v("forms")
                if type == .noun {
                    let article = v("article").lowercased()
                    if !hasArticle, ["der", "die", "das"].contains(article) { de = article + " " + de.capitalizedFirst }
                    if forms.isEmpty, let r = grammar.range(of: #"\(pl\. ([^)]+)\)"#, options: .regularExpression) {
                        forms = String(grammar[r]).replacingOccurrences(of: "(pl. ", with: "").replacingOccurrences(of: ")", with: "")
                    }
                }
                if type == .verb, forms.isEmpty { forms = SheetImporter.verbForms(fromWortBar: grammar, infinitive: de) }
                return VocabItem(id: VocabItem.key(de), german: de, english: en, type: type, forms: forms,
                                 example: v("example"), notes: v("notes").isEmpty ? grammar : v("notes"),
                                 meaning: v("meaning").isEmpty ? nil : v("meaning"),
                                 exampleEnglish: v("exampleEnglish").isEmpty ? nil : v("exampleEnglish"),
                                 opposite: v("opposite").isEmpty ? nil : v("opposite"),
                                 similar: v("similar").isEmpty ? nil : v("similar"), chapters: [])
            }
        }
    }

    static func standardKey(_ t: String) -> String? {
        // Before "example" and "english"/"translation", which it also matches.
        if t.contains("example") || t.contains("beispiel"), t.contains("english") || t.contains("translation") { return "exampleEnglish" }
        if t.hasPrefix("opposite") || t.contains("gegenteil") { return "opposite" }
        if t.hasPrefix("similar") || t.hasPrefix("synonym") || t.hasPrefix("alternative") { return "similar" }
        if t.hasPrefix("german") || t == "deutsch" { return "german" }
        if t.hasPrefix("english") || t.hasPrefix("translation") { return "english" }
        if t.hasPrefix("type") || t.contains("word type") { return "type" }
        if t.hasPrefix("plural") || t.contains("forms") { return "forms" }
        if t.hasPrefix("example") || t.hasPrefix("beispiel") { return "example" }
        if t.hasPrefix("note") { return "notes" }
        if t.hasPrefix("bedeutung") || t.hasPrefix("meaning") || t.hasPrefix("definition") { return "meaning" }
        return nil
    }

    /// WortBar writes "laufen: lief, ist gelaufen". Turn that into the sheet's "er-form · Präteritum · Perfekt";
    /// the er-form is a regular guess that the Wiktionary check corrects (läuft).
    public static func verbForms(fromWortBar grammar: String, infinitive: String) -> String {
        guard let r = grammar.range(of: #"^([^:;–]+): ([^,;–]+), ([^;–]+)$"#, options: .regularExpression),
              r == grammar.startIndex..<grammar.endIndex else { return "" }
        let parts = grammar.split(separator: ":", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
        let lemma = parts[0], rest = parts[1].split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
        guard rest.count == 2, lemma.lowercased() == infinitive.lowercased() else { return "" }
        // Separable verbs: "zusammenhalten: hielt zusammen, …" -> "haltet zusammen", not "zusammenhaltet".
        let past = rest[0].split(separator: " ").map(String.init)
        let particle = past.count > 1 && lemma.lowercased().hasPrefix(past.last!.lowercased()) ? past.last! : nil
        var stem = particle.map { String(lemma.dropFirst($0.count)) } ?? lemma
        if stem.hasSuffix("eln") || stem.hasSuffix("ern") { stem.removeLast() }
        else if stem.hasSuffix("en") { stem.removeLast(2) } else if stem.hasSuffix("n") { stem.removeLast() }
        let er = stem.hasSuffix("t") || stem.hasSuffix("d") ? stem + "et" : stem + "t"
        return "\(er)\(particle.map { " " + $0 } ?? "") · \(rest[0]) · \(rest[1])"
    }

    public enum ImportError: Error, LocalizedError {
        case badLink, notShared, http(Int)
        public var errorDescription: String? {
            switch self {
            case .badLink: "That doesn't look like a Google Sheets link."
            case .notShared: "Sign in with Google (Settings) to load your private sheet."
            case .http(let c): "Google Sheets answered with error \(c). Try again in a moment."
            }
        }
    }
}
