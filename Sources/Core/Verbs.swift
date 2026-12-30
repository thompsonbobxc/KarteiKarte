import Foundation

// Verb conjugation tables, built the same way as WortBar: take a verb's principal parts
// (from the sheet's "Plural / Forms" column, refined by Wiktionary when online) and generate
// every tense by rule. Handles separable verbs, reflexive verbs and fixed phrases
// ("spazieren gehen", "sich auseinandersetzen mit").

public struct Tense: Identifiable, Hashable, Sendable {
    public let name: String
    public let english: String
    public let rows: [Row]
    public var id: String { name }

    public struct Row: Hashable, Sendable {
        public let pronoun: String
        public let form: String
        /// "I have spoken"; empty when the word has no usable translation.
        public var english = ""
    }
}

public enum Tenses {
    /// Every tense the tables show, in order (also the choices for tense drills).
    public static let all: [(name: String, english: String)] = [
        ("Präsens", "present"),
        ("Präteritum", "simple past"),
        ("Perfekt", "present perfect"),
        ("Plusquamperfekt", "past perfect"),
        ("Futur I", "future"),
        ("Futur II", "future perfect"),
        ("Konjunktiv I", "reported speech"),
        ("Konjunktiv II", "subjunctive / would"),
        ("würde + Infinitiv", "conditional"),
        ("Konjunktiv II Perfekt", "would have"),
        ("Imperativ", "commands"),
    ]
    public static func english(_ name: String) -> String { all.first { $0.name == name }?.english ?? "" }
}

/// The principal parts of one verb entry, finite forms without particle/reflexive/complement.
public struct VerbParts: Codable, Hashable, Sendable {
    public var infinitive: String        // full verb, e.g. "abhängen"
    public var baseInfinitive: String    // without separable particle, e.g. "hängen"
    public var particle: String?         // "ab"
    public var complement: String?       // "spazieren" in "spazieren gehen"
    public var reflexive: Bool
    public var reflexiveDative = false   // "ich merke mir", not "mich"
    public var preposition: String?      // "von (+ Dat.)"
    public var presIch: String
    public var presDu: String
    public var presEr: String
    public var pretIch: String
    public var k2Ich: String
    public var impDu: String
    public var participle: String        // incl. particle: "abgehangen"
    public var auxiliary: String         // "haben" / "sein"
    public var fromWiktionary = false

    /// What the verb looks like as a heading: "sich auseinandersetzen", "spazieren gehen".
    public var displayInfinitive: String {
        [reflexive ? "sich" : nil, complement, infinitive].compactMap { $0 }.joined(separator: " ")
    }

    /// The heading with its preposition and case: "sprechen über (+ Akk.)".
    public var fullInfinitive: String { [displayInfinitive, preposition].compactMap { $0 }.joined(separator: " ") }

    /// The preposition as it stands in a table row, with … for its object: "über …".
    public var prepositionSlot: String? {
        guard let words = preposition?.replacingOccurrences(of: #"\(.*?\)"#, with: "", options: .regularExpression)
            .split(separator: " "), !words.isEmpty else { return nil }
        return words.joined(separator: "/") + " …"
    }
}

public enum Conjugator {
    public static let pronouns = ["ich", "du", "er/sie/es", "wir", "ihr", "sie/Sie"]
    static let reflexivePronouns = ["mich", "dich", "sich", "uns", "euch", "sich"]
    static let dativePronouns = ["mir", "dir", "sich", "uns", "euch", "sich"]
    /// Verbs whose "sich" is dative: ich merke mir etwas.
    static let dativeReflexives: Set<String> = [
        "abgewöhnen", "aneignen", "angewöhnen", "anhören", "anschauen", "ansehen", "ausdenken", "aussuchen", "besorgen", "einbilden",
        "einprägen", "erhoffen", "ersparen", "gönnen", "leisten", "merken", "sparen", "überlegen", "verschaffen", "vornehmen", "wünschen",
        "zulegen", "zuziehen",
    ]
    static let prepositions: Set<String> = ["aus", "in", "zu", "nach", "über", "für", "auf", "mit", "um", "von", "an",
                                            "vor", "bei", "gegen", "unter", "zwischen", "durch", "ohne", "bis", "seit"]

    // MARK: Reading the sheet

    /// Principal parts for a verb row, e.g. german "sich auseinandersetzen mit (+ Dat.)",
    /// forms "setzt sich auseinander · setzte sich auseinander · hat sich auseinandergesetzt".
    public static func parts(for item: VocabItem) -> VerbParts? {
        guard item.type == .verb else { return nil }
        var note: String?
        if let r = item.german.range(of: #"\(.*?\)"#, options: .regularExpression) { note = String(item.german[r]) }
        let cleaned = item.german.replacingOccurrences(of: #"\(.*?\)"#, with: " ", options: .regularExpression)
            .replacingOccurrences(of: "…", with: " ")
        var tokens = cleaned.split(whereSeparator: { $0 == " " || $0 == "/" || $0 == "," }).map(String.init)
        let reflexive = tokens.contains("sich")
        tokens.removeAll { ["sich", "es", "jdn.", "jdm.", "etw.", "etwas", "jemanden", "jemandem"].contains($0) }
        // Verb = last token that looks like an infinitive; prepositions after it are notes.
        guard let vi = tokens.lastIndex(where: { looksLikeInfinitive($0) }) else { return nil }
        let verb = tokens[vi].lowercased()
        let trailing = tokens[(vi + 1)...].filter { prepositions.contains($0.lowercased()) }
        let complementWords = tokens[..<vi].filter { !prepositions.contains($0.lowercased()) }
        let complement = complementWords.isEmpty ? nil : complementWords.joined(separator: " ")
        let prep = trailing.isEmpty ? nil : ([trailing.joined(separator: " ")] + [note].compactMap { $0 }).joined(separator: " ")

        let f = item.forms.components(separatedBy: "·").map { $0.trimmingCharacters(in: .whitespaces) }
        guard f.count >= 3 else { return nil }
        let drop = Set(["sich", "es"] + trailing.map { $0.lowercased() } + complementWords.map { $0.lowercased() })
        func words(_ s: String) -> [String] {
            s.split(separator: " ").map(String.init).filter { !drop.contains($0.lowercased()) }
        }
        let er = words(f[0]), pret = words(f[1]), perf = words(f[2])
        guard var erFinite = er.first, let pretFinite = pret.first, perf.count >= 2 else { return nil }
        // The separable prefix stands last in either finite form: "hält zusammen", "hielt zusammen".
        func prefix(in w: [String]) -> String? {
            guard w.count > 1, let l = w.last?.lowercased(), verb.hasPrefix(l), l != verb else { return nil }
            return l
        }
        let particle = prefix(in: er) ?? prefix(in: pret)
        // An er-form written in one piece ("zusammenhaltet") loses the prefix, which the tables add back.
        if let p = particle, er.count == 1, erFinite.lowercased().hasPrefix(p) { erFinite = String(erFinite.dropFirst(p.count)) }
        let base = particle.map { String(verb.dropFirst($0.count)) } ?? verb
        let aux = ["ist", "sind", "bin"].contains(perf[0]) ? "sein" : "haben"
        let participle = perf.last!

        var p = VerbParts(infinitive: verb, baseInfinitive: base, particle: particle, complement: complement,
                          reflexive: reflexive, preposition: prep,
                          presIch: "", presDu: "", presEr: erFinite, pretIch: pretFinite, k2Ich: "", impDu: "",
                          participle: participle, auxiliary: aux)
        // "sich vorstellen" is dative when it means "to imagine", accusative for "to introduce oneself".
        p.reflexiveDative = reflexive && (dativeReflexives.contains(verb)
            || (verb == "vorstellen" && EnglishVerb.firstMeaning(item.english).contains("imagine")))
        fillByRule(&p)
        return p
    }

    static func looksLikeInfinitive(_ w: String) -> Bool {
        let l = w.lowercased()
        guard l.first?.isLetter == true, w.first?.isLowercase == true || w == w.lowercased() else { return false }
        return l.hasSuffix("en") || l.hasSuffix("ern") || l.hasSuffix("eln") || l.hasSuffix("tun") || l == "sein"
    }

    static func stem(_ base: String) -> String {
        if base == "sein" { return "sei" }
        if base == "tun" { return "tu" }
        if base.hasSuffix("en") { return String(base.dropLast(2)) }
        if base.hasSuffix("n") { return String(base.dropLast(1)) }
        return base
    }

    /// Fill in ich/du present, Konjunktiv II and imperative from the sheet's forms.
    static func fillByRule(_ p: inout VerbParts) {
        let base = p.baseInfinitive
        let st = stem(base)
        if let special = irregular[base] {
            p.presIch = special.present[0]; p.presDu = special.present[1]
            p.k2Ich = special.k2; p.impDu = special.impDu
            return
        }
        // ich
        p.presIch = base.hasSuffix("eln") ? String(st.dropLast(2)) + "le" : st + "e"
        // du (from the er form, which carries any stem change: spricht -> sprichst, hält -> hältst)
        let er = p.presEr
        if er.hasSuffix("t") {
            let x = String(er.dropLast())
            if ["s", "ß", "z", "x"].contains(where: { x.hasSuffix($0) }) { p.presDu = er }
            else if st.hasSuffix("t") && !er.hasSuffix("et") { p.presDu = er + "st" }   // hält -> hältst
            else { p.presDu = x + "st" }
        } else {
            p.presDu = er + "st"
        }
        // Konjunktiv II
        p.k2Ich = konjunktiv2(pret: p.pretIch, base: base)
        // Imperative du: keeps e -> i(e) changes (sprich!, lies!), not a -> ä (fahr!)
        let erStem = er.hasSuffix("t") ? String(er.dropLast()) : er
        if erStem != st, st.contains("e"), erStem.contains("i"), !erStem.contains("ä"), !erStem.contains("äu") {
            p.impDu = erStem   // spricht -> sprich, liest -> lies, nimmt -> nimm
        } else if st.hasSuffix("t") || st.hasSuffix("d") || needsLinkingE(st) {
            p.impDu = st + "e"
        } else if base.hasSuffix("eln") {
            p.impDu = String(st.dropLast(2)) + "le"   // sammle!
        } else if base.hasSuffix("ern") {
            p.impDu = st + "e"                        // ändere!
        } else {
            p.impDu = st
        }
    }

    static func needsLinkingE(_ st: String) -> Bool {
        // öffnen, atmen, rechnen, zeichnen: consonant + m/n
        guard let last = st.last, "mn".contains(last), st.count >= 2 else { return false }
        let prev = st[st.index(st.endIndex, offsetBy: -2)]
        return !"aeiouäöülrhm".contains(prev) && !(prev == "n" && last == "n")
    }

    static let mixedK2: [String: String] = [
        "brachte": "brächte", "dachte": "dächte", "wusste": "wüsste", "hatte": "hätte", "konnte": "könnte",
        "durfte": "dürfte", "musste": "müsste", "mochte": "möchte", "kannte": "kennte", "nannte": "nennte",
        "rannte": "rennte", "brannte": "brennte", "sandte": "sendete", "wandte": "wendete",
    ]

    static func konjunktiv2(pret: String, base: String) -> String {
        for (k, v) in mixedK2 where pret.hasSuffix(k) { return String(pret.dropLast(k.count)) + v }
        let weak = pret.hasSuffix("te") && pret != "wurde"
        if weak { return pret }
        var s = umlautLastVowel(pret)
        if !s.hasSuffix("e") { s += "e" }
        return s
    }

    static func umlautLastVowel(_ w: String) -> String {
        var chars = Array(w)
        var i = chars.count - 1
        while i >= 0 {
            let c = chars[i]
            if "aeiouäöü".contains(c) {
                if c == "u", i > 0, chars[i - 1] == "a" { chars[i - 1] = "ä"; break }   // au -> äu
                if c == "e" || c == "i" { // ie, ei, e, i: no umlaut
                    break
                }
                switch c {
                case "a": chars[i] = "ä"
                case "o": chars[i] = "ö"
                case "u": chars[i] = "ü"
                default: break
                }
                break
            }
            i -= 1
        }
        return String(chars)
    }

    struct Irregular { let present: [String]; let k2: String; let impDu: String; let subj1: [String]? }
    static let irregular: [String: Irregular] = [
        "sein": .init(present: ["bin", "bist", "ist", "sind", "seid", "sind"], k2: "wäre", impDu: "sei",
                      subj1: ["sei", "seiest", "sei", "seien", "seiet", "seien"]),
        "haben": .init(present: ["habe", "hast", "hat", "haben", "habt", "haben"], k2: "hätte", impDu: "hab", subj1: nil),
        "werden": .init(present: ["werde", "wirst", "wird", "werden", "werdet", "werden"], k2: "würde", impDu: "werde", subj1: nil),
        "wissen": .init(present: ["weiß", "weißt", "weiß", "wissen", "wisst", "wissen"], k2: "wüsste", impDu: "wisse", subj1: nil),
        "tun": .init(present: ["tue", "tust", "tut", "tun", "tut", "tun"], k2: "täte", impDu: "tu", subj1: nil),
        "können": .init(present: ["kann", "kannst", "kann", "können", "könnt", "können"], k2: "könnte", impDu: "", subj1: nil),
        "müssen": .init(present: ["muss", "musst", "muss", "müssen", "müsst", "müssen"], k2: "müsste", impDu: "", subj1: nil),
        "dürfen": .init(present: ["darf", "darfst", "darf", "dürfen", "dürft", "dürfen"], k2: "dürfte", impDu: "", subj1: nil),
        "sollen": .init(present: ["soll", "sollst", "soll", "sollen", "sollt", "sollen"], k2: "sollte", impDu: "", subj1: nil),
        "wollen": .init(present: ["will", "willst", "will", "wollen", "wollt", "wollen"], k2: "wollte", impDu: "", subj1: nil),
        "mögen": .init(present: ["mag", "magst", "mag", "mögen", "mögt", "mögen"], k2: "möchte", impDu: "", subj1: nil),
    ]

    // MARK: Wiktionary refinement

    /// Apply the "Deutsch Verb Übersicht" parameters from de.wiktionary.org.
    public static func refine(_ p: inout VerbParts, with w: [String: String]) {
        guard !w.isEmpty else { return }
        let wikiParticiple = w["Partizip II"]?.components(separatedBy: ",").first?.trimmingCharacters(in: .whitespaces) ?? ""
        if let past = w["Präteritum_ich"]?.components(separatedBy: ",").first?.split(separator: " ").map(String.init), !past.isEmpty {
            let wikiParticle = past.count > 1 && p.infinitive.hasPrefix(past.last!) ? past.last : nil
            if wikiParticle != p.particle {
                // Same spelling, different verb (über·legen / überlegen, um·gehen / umgehen): keep the sheet's forms.
                guard p.particle == nil, let wp = wikiParticle, wikiParticiple == p.participle else { return }
                p.particle = wp
                p.baseInfinitive = String(p.infinitive.dropFirst(wp.count))
                fillByRule(&p)
            }
        }
        func finite(_ key: String) -> String? {
            guard var v = w[key]?.components(separatedBy: ",").first?.trimmingCharacters(in: .whitespaces), !v.isEmpty,
                  !["—", "–", "-"].contains(v) else { return nil }
            v = v.replacingOccurrences(of: "!", with: "")
            let skip: Set<String> = ["sich", "dich", "mich"]
            var parts: [String] = v.split(separator: " ").map(String.init).filter { !skip.contains($0) }
            if let pt = p.particle, parts.last == pt { parts.removeLast() }
            return parts.first
        }
        if irregular[p.baseInfinitive] == nil {
            if let v = finite("Präsens_ich") { p.presIch = v }
            if let v = finite("Präsens_du") { p.presDu = v }
            if let v = finite("Präsens_er, sie, es") { p.presEr = v }
            if let v = finite("Präteritum_ich") { p.pretIch = v }
            if let v = finite("Konjunktiv II_ich") { p.k2Ich = v }
            if let v = finite("Imperativ Singular") { p.impDu = v }
        }
        if !wikiParticiple.isEmpty { p.participle = wikiParticiple }
        p.fromWiktionary = true
    }

    // MARK: Tables

    /// Every tense of a verb. With `english` ("to talk about") each row also gets its translation.
    public static func tenses(_ p: VerbParts, english: String = "") -> [Tense] {
        let slot = p.prepositionSlot
        let reflexives = p.reflexiveDative ? dativePronouns : reflexivePronouns
        let base = p.baseInfinitive
        let st = stem(base)
        let special = irregular[base]
        let isModal = special != nil && special!.impDu.isEmpty

        // Present: ich/du/er from the parts, wir/ihr/sie by rule.
        let needsE = st.hasSuffix("t") || st.hasSuffix("d") || needsLinkingE(st)
        let ihr = special?.present[4] ?? (st + (needsE ? "et" : "t"))
        let wir = special?.present[3] ?? base
        let present = [p.presIch, p.presDu, p.presEr, wir, ihr, wir]
        let preterite = pastForms(p.pretIch)
        let subj2 = pastForms(p.k2Ich)
        let subj1 = special?.subj1 ?? ["e", "est", "e", "en", "et", "en"].map { st + $0 }

        let isSein = p.auxiliary == "sein"
        let auxPres = isSein ? ["bin", "bist", "ist", "sind", "seid", "sind"] : ["habe", "hast", "hat", "haben", "habt", "haben"]
        let auxPast = isSein ? ["war", "warst", "war", "waren", "wart", "waren"] : ["hatte", "hattest", "hatte", "hatten", "hattet", "hatten"]
        let auxK2 = isSein ? ["wäre", "wärst", "wäre", "wären", "wärt", "wären"] : ["hätte", "hättest", "hätte", "hätten", "hättet", "hätten"]
        let werden = ["werde", "wirst", "wird", "werden", "werdet", "werden"]
        let würde = ["würde", "würdest", "würde", "würden", "würdet", "würden"]

        // simple: finite + reflexive + preposition + complement + particle   (ich setze mich mit … auseinander, ich gehe spazieren)
        func simple(_ finite: [String]) -> [Tense.Row] {
            finite.enumerated().map { i, f in
                .init(pronoun: pronouns[i], form: join([f, p.reflexive ? reflexives[i] : nil, slot, p.complement, p.particle]))
            }
        }
        // compound: aux + reflexive + preposition + complement + nonfinite   (ich habe mich mit … auseinandergesetzt)
        func compound(_ aux: [String], _ tail: String) -> [Tense.Row] {
            aux.enumerated().map { i, a in
                .init(pronoun: pronouns[i], form: join([a, p.reflexive ? reflexives[i] : nil, slot, p.complement, tail]))
            }
        }

        var out: [Tense] = [
            Tense(name: "Präsens", english: "present", rows: simple(present)),
            Tense(name: "Präteritum", english: "simple past", rows: simple(preterite)),
            Tense(name: "Perfekt", english: "present perfect", rows: compound(auxPres, p.participle)),
            Tense(name: "Plusquamperfekt", english: "past perfect", rows: compound(auxPast, p.participle)),
            Tense(name: "Futur I", english: "future", rows: compound(werden, p.infinitive)),
            Tense(name: "Futur II", english: "future perfect", rows: compound(werden, "\(p.participle) \(p.auxiliary)")),
            Tense(name: "Konjunktiv I", english: "reported speech", rows: simple(subj1)),
            Tense(name: "Konjunktiv II", english: "subjunctive / would", rows: simple(subj2)),
            Tense(name: "würde + Infinitiv", english: "conditional", rows: compound(würde, p.infinitive)),
            Tense(name: "Konjunktiv II Perfekt", english: "would have", rows: compound(auxK2, p.participle)),
        ]
        if !isModal {
            let sie = base == "sein" ? "seien" : base
            func imp(_ verb: String, _ subject: String?, _ refl: String) -> String {
                join([verb.capitalizedFirst, subject, p.reflexive ? refl : nil, slot, p.complement, p.particle]) + "!"
            }
            out.append(Tense(name: "Imperativ", english: "commands", rows: [
                .init(pronoun: "du", form: imp(p.impDu, nil, reflexives[1])),
                .init(pronoun: "ihr", form: imp(present[4], nil, "euch")),
                .init(pronoun: "Sie", form: imp(sie, "Sie", "sich")),
            ]))
        }
        guard let en = EnglishVerb(translation: english, german: p.infinitive, slot: slot != nil) else { return out }
        return out.map { t in
            Tense(name: t.name, english: t.english, rows: t.rows.enumerated().map { i, r in
                .init(pronoun: r.pronoun, form: r.form,
                      english: t.name == "Imperativ" ? en.command(person: i) : en.form(tense: t.name, person: i))
            })
        }
    }

    static func join(_ parts: [String?]) -> String {
        parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
    }

    /// ich/du/er/wir/ihr/sie from a 1st-person past form ("ging", "machte", "ginge").
    static func pastForms(_ p: String) -> [String] {
        if p.hasSuffix("e") { return [p, p + "st", p, p + "n", p + "t", p + "n"] }
        let sibilant = ["s", "ß", "z", "x"].contains { p.hasSuffix($0) }
        let dental = p.hasSuffix("t") || p.hasSuffix("d")
        return [p, p + (sibilant || dental ? "est" : "st"), p, p + "en", p + (dental ? "et" : "t"), p + "en"]
    }
}

extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}

// MARK: - Wiktionary (same source WortBar uses)

public enum WiktionaryVerbs {
    public static let userAgent = "KarteiKarte/1.0 (https://github.com/thompsonbobxc/KarteiKarte)"

    /// Raw "Deutsch Verb Übersicht" parameters for an infinitive; empty when Wiktionary has none.
    public static func fetch(_ infinitive: String) async -> [String: String]? {
        var c = URLComponents(string: "https://de.wiktionary.org/w/api.php")!
        c.queryItems = [
            .init(name: "action", value: "parse"), .init(name: "page", value: infinitive),
            .init(name: "prop", value: "wikitext"), .init(name: "format", value: "json"),
            .init(name: "formatversion", value: "2"), .init(name: "redirects", value: "1"),
        ]
        var req = URLRequest(url: c.url!)
        // Wikimedia rate-limits (429) requests whose User-Agent doesn't say where the client comes from.
        req.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        req.timeoutInterval = 20
        var data = Data()
        for attempt in 0..<3 {
            guard let (d, resp) = try? await URLSession.shared.data(for: req),
                  let http = resp as? HTTPURLResponse else { return nil }          // offline: try again later
            if http.statusCode == 200 { data = d; break }
            guard http.statusCode == 429 || http.statusCode >= 500, attempt < 2 else { return nil }
            let wait = Double(http.value(forHTTPHeaderField: "Retry-After") ?? "") ?? 2
            try? await Task.sleep(nanoseconds: UInt64(min(max(wait, 1), 30) * Double(1 + attempt) * 1e9))
        }
        struct R: Decodable { struct P: Decodable { let wikitext: String }; let parse: P? }
        guard let text = (try? JSONDecoder().decode(R.self, from: data))?.parse?.wikitext else { return [:] }
        return parse(text)
    }

    public static func parse(_ text: String) -> [String: String] {
        // German section only.
        var german: [Substring] = []
        var inGerman = false
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            if line.hasPrefix("==") && !line.hasPrefix("===") { inGerman = line.contains("{{Sprache|Deutsch}}") }
            if inGerman { german.append(line) }
        }
        let section = german.joined(separator: "\n")
        guard let r = section.range(of: "{{Deutsch Verb Übersicht") else { return [:] }
        var params: [String: String] = [:]
        for line in section[r.lowerBound...].split(separator: "\n") {
            if line.hasPrefix("}}") { break }
            guard line.hasPrefix("|"), let eq = line.firstIndex(of: "=") else { continue }
            let key = line[line.index(after: line.startIndex)..<eq].trimmingCharacters(in: .whitespaces)
            var value = String(line[line.index(after: eq)...])
            value = value.replacingOccurrences(of: #"<[^>]+>"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: #"\{\{[^{}]*\}\}"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: #"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]"#, with: "$1", options: .regularExpression)
                .trimmingCharacters(in: .whitespaces)
            if params[key] == nil, !value.isEmpty { params[key] = value }
        }
        return params["Präsens_ich"] == nil ? [:] : params
    }
}
