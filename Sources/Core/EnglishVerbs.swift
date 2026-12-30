import Foundation

/// English for every form in a verb table ("ich habe gesprochen" → "I have spoken"),
/// built from the word's own translation ("to speak"). Only the first meaning is used: "to talk, to chat" → "to talk".
public struct EnglishVerb: Sendable {
    static let subjects = ["I", "you", "he/she/it", "we", "you all", "they/you"]
    static let reflexives = ["myself", "yourself", "him-/herself", "ourselves", "yourselves", "themselves"]
    static let possessives = ["my", "your", "his/her", "our", "your", "their"]

    let adverb: String?      // "no longer" in "to no longer apply"
    let verb: String         // "talk"
    let second: String?      // "see" in "to wait and see"
    let rest: String         // "about"
    /// Forms that don't follow from the verb: "can" / "could" for können, "would like" for möchten.
    var presentOverride: String?
    var pastOverride: String?
    var conditionalOverride: String?
    var conditionalPastOverride: String?
    let german: String

    /// `slot` stands for the object after a German preposition ("sprechen über …" → "I talk about …").
    public init?(translation: String, german infinitive: String, slot: Bool = false) {
        german = infinitive
        var phrase = Self.firstMeaning(translation)
        switch infinitive {
        case "können":
            phrase = "be able to"; presentOverride = "can"; pastOverride = "could"
            conditionalOverride = "could"; conditionalPastOverride = "could have"
        case "müssen": phrase = "have to"
        case "dürfen": phrase = "be allowed to"
        case "sollen":
            phrase = "be supposed to"; conditionalOverride = "should"; conditionalPastOverride = "should have"
        case "möchten":
            phrase = "want"; presentOverride = "would like"; conditionalOverride = "would like"
        default: break
        }
        var words = phrase.split(separator: " ").map(String.init)
        if words.first == "no", words.count > 2, words[1] == "longer" {
            adverb = "no longer"; words.removeFirst(2)
        } else if let f = words.first, words.count > 1, f.hasSuffix("ly"),
                  !["apply", "rely", "reply", "supply", "fly", "multiply", "imply", "comply"].contains(f) {
            adverb = f; words.removeFirst()
        } else { adverb = nil }
        guard let v = words.first, v.first?.isLetter == true else { return nil }
        verb = v
        words.removeFirst()
        if words.count > 1, words[0] == "and" { second = words[1]; words.removeFirst(2) } else { second = nil }
        rest = (words + (slot ? ["…"] : [])).joined(separator: " ")
    }

    /// "to last, to take (time)" → "last"; "to have / show understanding" → "have understanding".
    static func firstMeaning(_ s: String) -> String {
        let plain = s.replacingOccurrences(of: #"\([^)]*\)"#, with: " ", options: .regularExpression)
        let first = plain.components(separatedBy: CharacterSet(charactersIn: ",;")).map { $0.trimmingCharacters(in: .whitespaces) }
            .first { !$0.isEmpty } ?? ""
        let one = first.replacingOccurrences(of: #"\s*/\s*\S+"#, with: "", options: .regularExpression)
        let words = one.split(separator: " ").map(String.init)
        return (words.first?.lowercased() == "to" ? Array(words.dropFirst()) : words).joined(separator: " ")
    }

    /// The English for one row of a tense table; `person` counts ich, du, er/sie/es, wir, ihr, sie/Sie.
    public func form(tense: String, person i: Int) -> String {
        guard Self.subjects.indices.contains(i) else { return "" }
        let s = Self.subjects[i]
        let have = i == 2 ? "has" : "have"
        func full(_ v: String, override o: String? = nil) -> String {
            if let o { return "\(s) \(o)" }
            return join([s, adverb, v, rest(i)])
        }
        func compound(_ aux: String, _ v: String) -> String { join([s, aux, adverb, v, rest(i)]) }
        switch tense {
        case "Präsens": return full(present(i), override: presentOverride)
        case "Präteritum": return full(past(i), override: pastOverride)
        case "Perfekt": return compound(have, participle)
        case "Plusquamperfekt": return compound("had", participle)
        case "Futur I": return compound("will", plain)
        case "Futur II": return compound("will have", participle)
        case "Konjunktiv I": return "(they say) " + full(present(i), override: presentOverride)
        case "Konjunktiv II":
            if let c = conditionalOverride { return "\(s) \(c)" }
            return compound("would", plain)
        case "würde + Infinitiv": return compound("would", plain)
        case "Konjunktiv II Perfekt":
            if let c = conditionalPastOverride { return "\(s) \(c)" }
            return compound("would have", participle)
        default: return ""
        }
    }

    /// "Remember!" / "Enjoy yourselves!" for the du, ihr and Sie commands.
    public func command(person i: Int) -> String {
        let who = [1, 4, 1][min(max(i, 0), 2)]
        return join([adverb, plain, rest(who)]).capitalizedFirst + "!"
    }

    // MARK: Forms

    private func rest(_ i: Int) -> String {
        rest.split(separator: " ").map { w in
            switch w {
            case "oneself": Self.reflexives[i]
            case "one's": Self.possessives[i]
            default: String(w)
            }
        }.joined(separator: " ")
    }

    private func join(_ p: [String?]) -> String { p.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ") }

    private func both(_ f: (String) -> String) -> String { [verb, second].compactMap { $0 }.map(f).joined(separator: " and ") }

    private var plain: String { both { $0 } }

    private func present(_ i: Int) -> String {
        both { v in
            if v == "be" { return ["am", "are", "is", "are", "are", "are"][i] }
            guard i == 2 else { return v }
            if v == "have" { return "has" }
            if let y = Self.consonantY(v) { return y + "ies" }
            return ["s", "x", "z", "ch", "sh", "o"].contains { v.hasSuffix($0) } ? v + "es" : v + "s"
        }
    }

    private func past(_ i: Int) -> String {
        both { v in v == "be" ? (i == 0 || i == 2 ? "was" : "were") : irregularForms(v)?.past ?? Self.regularPast(v) }
    }

    private var participle: String {
        both { v in v == "be" ? "been" : irregularForms(v)?.participle ?? Self.regularPast(v) }
    }

    /// "carr" for "carry".
    private static func consonantY(_ v: String) -> String? {
        guard v.hasSuffix("y"), let before = v.dropLast().last, !"aeiou".contains(before) else { return nil }
        return String(v.dropLast())
    }

    private static func regularPast(_ v: String) -> String {
        if v.hasSuffix("e") { return v + "d" }
        if let y = consonantY(v) { return y + "ied" }
        let short = v.range(of: "^[^aeiou]*[aeiou][^aeiouwxy]$", options: .regularExpression) != nil   // stop → stopped
        return short || doubling.contains(v) ? v + String(v.last!) + "ed" : v + "ed"
    }

    private func irregularForms(_ v: String) -> (past: String, participle: String)? {
        if v == "lie", german.hasSuffix("lügen") { return nil }   // to tell a lie: lied
        if let f = Self.irregular[v] { return f }
        guard v != "relay" else { return nil }
        for p in ["re", "over", "under", "out", "mis", "un", "with", "up"] where v.hasPrefix(p) {
            if let f = Self.irregular[String(v.dropFirst(p.count))] { return (p + f.past, p + f.participle) }
        }
        return nil
    }

    /// Longer verbs that double their last letter (British spelling, like the rest of the sheet).
    static let doubling: Set<String> = [
        "admit", "cancel", "commit", "compel", "control", "counsel", "enrol", "equip", "format", "fulfil", "label", "level", "model",
        "occur", "omit", "patrol", "permit", "prefer", "program", "rebel", "refer", "regret", "signal", "submit", "transfer", "travel", "unplug",
    ]

    static let irregular: [String: (past: String, participle: String)] = {
        let table = """
        arise arose arisen|awake awoke awoken|bear bore borne|beat beat beaten|become became become|begin began begun|bend bent bent
        bet bet bet|bind bound bound|bite bit bitten|bleed bled bled|blow blew blown|break broke broken|breed bred bred|bring brought brought
        broadcast broadcast broadcast|build built built|burst burst burst|buy bought bought|catch caught caught|choose chose chosen
        cling clung clung|come came come|cost cost cost|creep crept crept|cut cut cut|deal dealt dealt|dig dug dug|do did done
        draw drew drawn|drink drank drunk|drive drove driven|eat ate eaten|fall fell fallen|feed fed fed|feel felt felt|fight fought fought
        find found found|flee fled fled|fly flew flown|forbid forbade forbidden|forecast forecast forecast|foresee foresaw foreseen
        forget forgot forgotten|forgive forgave forgiven|freeze froze frozen|get got got|give gave given|go went gone|grind ground ground
        grow grew grown|hang hung hung|have had had|hear heard heard|hide hid hidden|hit hit hit|hold held held|hurt hurt hurt|keep kept kept
        kneel knelt knelt|know knew known|lay laid laid|lead led led|leave left left|lend lent lent|let let let|lie lay lain|light lit lit
        lose lost lost|make made made|mean meant meant|meet met met|overcome overcame overcome|pay paid paid|prove proved proven|put put put
        quit quit quit|read read read|ride rode ridden|ring rang rung|rise rose risen|run ran run|say said said|see saw seen|seek sought sought
        sell sold sold|send sent sent|set set set|sew sewed sewn|shake shook shaken|shine shone shone|shoot shot shot|show showed shown
        shrink shrank shrunk|shut shut shut|sightsee sightsaw sightseen|sing sang sung|sink sank sunk|sit sat sat|sleep slept slept
        slide slid slid|speak spoke spoken|speed sped sped|spend spent spent|spin spun spun|split split split|spread spread spread
        spring sprang sprung|stand stood stood|steal stole stolen|stick stuck stuck|sting stung stung|stink stank stunk|strike struck struck
        strive strove striven|swear swore sworn|sweep swept swept|swell swelled swollen|swim swam swum|swing swung swung|take took taken
        teach taught taught|tear tore torn|tell told told|think thought thought|throw threw thrown|understand understood understood
        upset upset upset|wake woke woken|wear wore worn|weave wove woven|weep wept wept|win won won|wind wound wound|write wrote written
        """
        var d: [String: (past: String, participle: String)] = [:]
        for entry in table.components(separatedBy: CharacterSet(charactersIn: "|\n")) {
            let w = entry.split(separator: " ").map(String.init)
            if w.count == 3 { d[w[0]] = (w[1], w[2]) }
        }
        return d
    }()
}
