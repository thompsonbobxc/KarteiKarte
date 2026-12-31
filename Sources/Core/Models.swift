import Foundation

public enum WordType: String, Codable, CaseIterable, Sendable {
    case noun = "Noun", verb = "Verb", adjective = "Adjective", adverb = "Adverb", phrase = "Phrase", nounVerb = "Nomen-Verb", other = "Other"

    public var plural: String {
        switch self {
        case .noun: "Nouns"
        case .verb: "Verbs"
        case .adjective: "Adjectives"
        case .adverb: "Adverbs"
        case .phrase: "Phrases"
        case .nounVerb: "Nomen-Verb-Verbindungen"
        case .other: "Other words"
        }
    }

    public var symbol: String {
        switch self {
        case .noun: "cube"
        case .verb: "figure.run"
        case .adjective: "paintpalette"
        case .adverb: "speedometer"
        case .phrase: "text.bubble"
        case .nounVerb: "link"
        case .other: "ellipsis.circle"
        }
    }

    public init(sheetValue: String) {
        let v = sheetValue.trimmingCharacters(in: .whitespaces).lowercased()
        if v.hasPrefix("nomen-verb") || v.hasPrefix("nomen verb") || v == "nvv" || v.hasPrefix("noun-verb") { self = .nounVerb; return }
        self = WordType.allCases.first { $0.rawValue.lowercased() == v || $0.plural.lowercased() == v }
            ?? (v.hasPrefix("adj") ? .adjective : v.hasPrefix("adv") ? .adverb : v.hasPrefix("n") ? .noun : v.hasPrefix("v") ? .verb : v.hasPrefix("p") || v.hasPrefix("exp") ? .phrase : .other)
    }
}

public enum Gender: String, Codable, Sendable { case masculine, feminine, neuter, plural, mixed }

/// A spreadsheet tab a word was read from.
public struct SourceRef: Codable, Hashable, Sendable {
    public var spreadsheet: String
    public var tab: String
    public init(spreadsheet: String, tab: String) { self.spreadsheet = spreadsheet; self.tab = tab }
    public var url: URL? { URL(string: "https://docs.google.com/spreadsheets/d/\(spreadsheet)/edit") }
}

public struct VocabItem: Codable, Hashable, Identifiable, Sendable {
    public var id: String
    public var german: String
    public var english: String
    public var type: WordType
    public var forms: String
    public var example: String
    public var notes: String
    /// German paraphrase ("Bedeutung"), e.g. for Nomen-Verb-Verbindungen. Optional so older saved libraries still load.
    public var meaning: String?
    /// English translation of the example sentence. Optional for the same reason.
    public var exampleEnglish: String?
    /// das Gegenteil: "fleißig = hard-working", several separated by ";". Optional for the same reason.
    public var opposite: String?

    /// The opposites as German/English pairs; the English is empty when the sheet has only the German.
    public var opposites: [RelatedWord] { RelatedWord.parse(opposite ?? "") }

    /// Other German words for the same thing, in the same format: "anfangen = to begin; starten = to start".
    public var similar: String?
    public var similarWords: [RelatedWord] { RelatedWord.parse(similar ?? "") }
    /// Where the word lives in Google Sheets (first tab it appears in), so edits can be written back.
    public var source: SourceRef?
    /// Names of the sheet tabs (chapters) this word appears in.
    public var chapters: [String]

    public var gender: Gender? {
        guard type == .noun else { return nil }
        let g = german.lowercased()
        if g.hasPrefix("der/die ") { return .mixed }
        if g.hasPrefix("der ") { return .masculine }
        if g.hasPrefix("das ") { return .neuter }
        if g.hasPrefix("die ") { return forms.lowercased().contains("plural only") ? .plural : .feminine }
        return nil
    }

    public static func key(_ german: String) -> String {
        german.lowercased()
            .components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }.joined(separator: " ")
    }
}

public enum Direction: String, Codable, CaseIterable, Sendable {
    case germanToEnglish = "de2en", englishToGerman = "en2de"
    public var label: String { self == .germanToEnglish ? "German → English" : "English → German" }
    public var short: String { self == .germanToEnglish ? "DE → EN" : "EN → DE" }
}

public struct CardID: Hashable, Codable, Sendable {
    public var item: String
    public var direction: Direction
    /// Set for tense-drill cards ("Präteritum"); nil for normal vocabulary cards.
    public var tense: String?
    public var key: String { tense.map { "\(item)|tense:\($0)" } ?? "\(item)|\(direction.rawValue)" }
    public init(item: String, direction: Direction, tense: String? = nil) {
        self.item = item; self.direction = direction; self.tense = tense
    }
}

public enum DeckKind: Hashable, Sendable {
    case all
    case chapter(String)
    case level(String)
    case type(WordType)
    case chapterType(String, WordType)
}

public struct Deck: Hashable, Identifiable, Sendable {
    public var kind: DeckKind
    public var title: String
    public init(kind: DeckKind, title: String) { self.kind = kind; self.title = title }
    public var id: String {
        switch kind {
        case .all: "all"
        case .chapter(let c): "chapter:\(c)"
        case .level(let l): "level:\(l)"
        case .type(let t): "type:\(t.rawValue)"
        case .chapterType(let c, let t): "chapter:\(c)|type:\(t.rawValue)"
        }
    }
    public func contains(_ item: VocabItem) -> Bool {
        switch kind {
        case .all: true
        case .chapter(let c): item.chapters.contains(c)
        case .level(let l): item.chapters.contains { Library.level(of: $0) == l }
        case .type(let t): item.type == t
        case .chapterType(let c, let t): item.type == t && item.chapters.contains(c)
        }
    }
}

public struct Library: Codable, Sendable {
    public var items: [VocabItem] = []
    /// Chapter tab names in spreadsheet order.
    public var chapters: [String] = []
    public var syncedAt: Date?

    public init() {}

    public static func level(of chapter: String) -> String? {
        let t = chapter.trimmingCharacters(in: .whitespaces).uppercased()
        for l in ["A1", "A2", "B1", "B2", "C1", "C2"] where t.hasPrefix(l) { return l }
        return nil
    }

    public var levels: [String] {
        var seen: [String] = []
        for c in chapters { if let l = Self.level(of: c), !seen.contains(l) { seen.append(l) } }
        return seen
    }
}

/// One opposite or similar word with its English: "fleißig = hard-working".
public struct RelatedWord: Hashable, Sendable {
    public let german: String
    public let english: String

    static func parse(_ cell: String) -> [RelatedWord] {
        cell.split(separator: ";").compactMap { part in
            let halves = part.split(separator: "=", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
            guard let german = halves.first, !german.isEmpty else { return nil }
            return RelatedWord(german: german, english: halves.count > 1 ? halves[1] : "")
        }
    }
}
