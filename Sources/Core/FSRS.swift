import Foundation

/// FSRS-6 (Free Spaced Repetition Scheduler), the algorithm Anki uses since 23.10.
/// Formulas follow the reference implementation (open-spaced-repetition/fsrs-rs, ts-fsrs v5)
/// with its published default parameters.
public enum Rating: Int, Codable, CaseIterable, Sendable {
    case again = 1, hard = 2, good = 3, easy = 4

    public var label: String {
        switch self {
        case .again: "Again"
        case .hard: "Hard"
        case .good: "Good"
        case .easy: "Easy"
        }
    }
}

public enum CardPhase: String, Codable, Sendable {
    case new, learning, review, relearning
}

public struct CardState: Codable, Hashable, Sendable {
    public var phase: CardPhase = .new
    public var stability: Double = 0
    public var difficulty: Double = 0
    public var due: Date = .distantPast
    public var lastReview: Date?
    public var step: Int = 0
    public var reps: Int = 0
    public var lapses: Int = 0
    /// When the card was first studied (used for the daily new-card limit).
    public var introduced: Date?

    public init() {}

    public var isNew: Bool { phase == .new }
}

public struct FSRS: Sendable {
    public var w: [Double]
    public var desiredRetention: Double
    public var maximumInterval: Double
    public var learningSteps: [TimeInterval]
    public var relearningSteps: [TimeInterval]
    public var enableFuzz: Bool

    public static let defaultWeights: [Double] = [
        0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666,
        0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
    ]

    public init(desiredRetention: Double = 0.9,
                maximumInterval: Double = 36500,
                learningSteps: [TimeInterval] = [60, 600],
                relearningSteps: [TimeInterval] = [600],
                enableFuzz: Bool = true,
                w: [Double] = FSRS.defaultWeights) {
        self.w = w
        self.desiredRetention = desiredRetention
        self.maximumInterval = maximumInterval
        self.learningSteps = learningSteps
        self.relearningSteps = relearningSteps
        self.enableFuzz = enableFuzz
    }

    // MARK: Core formulas

    var decay: Double { -w[20] }
    var factor: Double { pow(0.9, 1 / decay) - 1 }

    /// Probability of recall after `days` elapsed with stability `s`.
    public func retrievability(days: Double, stability s: Double) -> Double {
        guard s > 0 else { return 0 }
        return pow(1 + factor * max(days, 0) / s, decay)
    }

    func intervalDays(stability s: Double) -> Double {
        let raw = s / factor * (pow(desiredRetention, 1 / decay) - 1)
        return min(max(raw.rounded(), 1), maximumInterval)
    }

    func initStability(_ g: Rating) -> Double { max(w[g.rawValue - 1], 0.1) }

    func initDifficulty(_ g: Rating) -> Double {
        clampD(w[4] - exp(w[5] * Double(g.rawValue - 1)) + 1)
    }

    func clampD(_ d: Double) -> Double { min(max(d, 1), 10) }

    func nextDifficulty(_ d: Double, _ g: Rating) -> Double {
        let delta = -w[6] * Double(g.rawValue - 3)
        let damped = d + delta * (10 - d) / 9
        let reverted = w[7] * initDifficulty(.easy) + (1 - w[7]) * damped
        return clampD(reverted)
    }

    func recallStability(d: Double, s: Double, r: Double, g: Rating) -> Double {
        let hard = g == .hard ? w[15] : 1
        let easy = g == .easy ? w[16] : 1
        return s * (1 + exp(w[8]) * (11 - d) * pow(s, -w[9]) * (exp((1 - r) * w[10]) - 1) * hard * easy)
    }

    func forgetStability(d: Double, s: Double, r: Double) -> Double {
        let f = w[11] * pow(d, -w[12]) * (pow(s + 1, w[13]) - 1) * exp((1 - r) * w[14])
        let floor = s / exp(w[17] * w[18])
        return min(f, floor)
    }

    func shortTermStability(s: Double, g: Rating) -> Double {
        var inc = exp(w[17] * (Double(g.rawValue) - 3 + w[18])) * pow(s, -w[19])
        if g.rawValue >= 3 { inc = max(inc, 1) }
        return s * inc
    }

    // MARK: Scheduling

    /// Returns the new state after answering `card` with `rating` at `now`.
    public func schedule(_ card: CardState, rating g: Rating, now: Date = .now) -> CardState {
        var c = card
        let elapsedDays = c.lastReview.map { now.timeIntervalSince($0) / 86400 } ?? 0
        c.reps += 1

        switch c.phase {
        case .new:
            c.introduced = now
            c.stability = initStability(g)
            c.difficulty = initDifficulty(g)
            c.lastReview = now
            stepLearning(&c, g, steps: learningSteps, now: now, fromNew: true)

        case .learning, .relearning:
            c.stability = shortTermStability(s: c.stability, g: g)
            c.difficulty = nextDifficulty(c.difficulty, g)
            c.lastReview = now
            stepLearning(&c, g, steps: c.phase == .learning ? learningSteps : relearningSteps, now: now, fromNew: false)

        case .review:
            let r = retrievability(days: elapsedDays, stability: c.stability)
            let oldS = c.stability, oldD = c.difficulty
            c.difficulty = nextDifficulty(oldD, g)
            c.lastReview = now
            if g == .again {
                c.lapses += 1
                c.stability = forgetStability(d: oldD, s: oldS, r: r)
                if let first = relearningSteps.first {
                    c.phase = .relearning
                    c.step = 0
                    c.due = now.addingTimeInterval(first)
                } else {
                    c.due = now.addingTimeInterval(intervalDays(stability: c.stability) * 86400)
                }
            } else {
                if elapsedDays < 1 {
                    c.stability = shortTermStability(s: oldS, g: g)
                } else {
                    c.stability = recallStability(d: oldD, s: oldS, r: r, g: g)
                }
                // Keep Hard < Good < Easy so the buttons always mean something different.
                let hardS = elapsedDays < 1 ? shortTermStability(s: oldS, g: .hard) : recallStability(d: oldD, s: oldS, r: r, g: .hard)
                let goodS = elapsedDays < 1 ? shortTermStability(s: oldS, g: .good) : recallStability(d: oldD, s: oldS, r: r, g: .good)
                let easyS = elapsedDays < 1 ? shortTermStability(s: oldS, g: .easy) : recallStability(d: oldD, s: oldS, r: r, g: .easy)
                var hardI = intervalDays(stability: hardS)
                var goodI = intervalDays(stability: goodS)
                var easyI = intervalDays(stability: easyS)
                hardI = min(hardI, goodI)
                goodI = max(goodI, hardI + 1)
                easyI = max(easyI, goodI + 1)
                let days = [Rating.hard: hardI, .good: goodI, .easy: easyI][g]!
                c.due = now.addingTimeInterval(fuzz(days) * 86400)
            }
        }
        return c
    }

    private func stepLearning(_ c: inout CardState, _ g: Rating, steps: [TimeInterval], now: Date, fromNew: Bool) {
        if fromNew { c.phase = .learning; c.step = 0 }
        func graduate() {
            c.phase = .review
            c.step = 0
            c.due = now.addingTimeInterval(fuzz(intervalDays(stability: c.stability)) * 86400)
        }
        guard !steps.isEmpty else { graduate(); return }
        switch g {
        case .again:
            c.step = 0
            c.due = now.addingTimeInterval(steps[0])
        case .hard:
            let cur = steps[min(c.step, steps.count - 1)]
            let next = c.step + 1 < steps.count ? steps[c.step + 1] : cur * 1.5
            c.due = now.addingTimeInterval(c.step == 0 ? (cur + next) / 2 : cur)
        case .good:
            if fromNew {
                if steps.count > 1 { c.step = 1; c.due = now.addingTimeInterval(steps[1]) } else { graduate() }
            } else if c.step + 1 < steps.count {
                c.step += 1
                c.due = now.addingTimeInterval(steps[c.step])
            } else {
                graduate()
            }
        case .easy:
            graduate()
        }
    }

    private func fuzz(_ days: Double) -> Double {
        guard enableFuzz, days >= 2.5 else { return days }
        let delta: Double
        switch days {
        case ..<7: delta = 0.15 * days
        case ..<20: delta = 0.1 * days
        default: delta = 0.05 * days
        }
        let lo = max(2, (days - delta).rounded()), hi = min(maximumInterval, (days + delta).rounded())
        return Double(Int.random(in: Int(lo)...Int(max(lo, hi))))
    }

    /// Human-readable preview of the interval each rating would give.
    public func previewIntervals(_ card: CardState, now: Date = .now) -> [Rating: String] {
        var s = self
        s.enableFuzz = false
        var out: [Rating: String] = [:]
        for g in Rating.allCases {
            let next = s.schedule(card, rating: g, now: now)
            out[g] = Self.format(next.due.timeIntervalSince(now))
        }
        return out
    }

    public static func format(_ seconds: TimeInterval) -> String {
        let m = seconds / 60
        if m < 60 { return "\(max(1, Int(m.rounded())))m" }
        let h = m / 60
        if h < 24 { return "\(Int(h.rounded()))h" }
        let d = h / 24
        if d < 30 { return "\(Int(d.rounded()))d" }
        if d < 365 { return String(format: "%.1fmo", d / 30) }
        return String(format: "%.1fy", d / 365)
    }
}
