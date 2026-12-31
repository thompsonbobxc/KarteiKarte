import SwiftUI
#if canImport(Core)
import Core // separate module only in the SwiftPM build; part of the app target in Xcode
#endif

/// One study session: due reviews and a random pick of words not tried yet, shuffled.
/// iPhone: tap the card to flip it, swipe right = knew it, swipe left = didn't.
/// Mac: Space flips, ← / → (or 1–4) rate. With `tense` set, it drills that tense of the deck's verbs.
struct StudyView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let deck: Deck
    var tense: String? = nil

    @AppStorage("autoSpeak") private var autoSpeak = false
    #if os(iOS)
    @AppStorage("fourButtons") private var fourButtons = false
    #else
    @AppStorage("fourButtons") private var fourButtons = true
    #endif

    @State private var queue: [CardID] = []
    @State private var current: CardID?
    @State private var revealed = false
    @State private var reviewed = 0
    @State private var waitingUntil: Date?
    @State private var seen: Set<CardID> = []      // cards shown this session
    @State private var knew = 0                    // answered since opening, for the haptics
    @State private var missed = 0
    @State private var drag: CGSize = .zero
    @State private var leaving = false      // the card is flying off; ignore more swipes
    @State private var person = 0            // tense drill: which row is asked
    @State private var showTenses = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if let id = current, let item = store.item(id.item) {
                    session(item, id)
                } else if let until = waitingUntil {
                    waitingView(until)
                } else {
                    doneView
                }
            }
            .navigationTitle(tense.map { "\(deck.fullTitle) · \($0)" } ?? deck.fullTitle)
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { Speaker.shared.stop(); dismiss() }.keyboardShortcut(.cancelAction)
                }
                ToolbarItem(placement: .primaryAction) {
                    Toggle(isOn: $autoSpeak) { Label("Read aloud", systemImage: autoSpeak ? "speaker.wave.2.fill" : "speaker.slash") }
                        .toggleStyle(.button)
                        .help("Read the German aloud automatically")
                }
            }
            .sheet(isPresented: $showTenses) {
                if let id = current, let item = store.item(id.item) {
                    ConjugationView(item: item, selected: id.tense ?? "Präsens",
                                    highlight: id.tense != nil ? tenseRows(item, id.tense!)?[safe: person]?.pronoun : nil)
                }
            }
        }
        .onAppear { if seen.isEmpty { more() } }
        .sensoryFeedback(.success, trigger: knew)
        .sensoryFeedback(.impact(weight: .light), trigger: missed)
    }

    // MARK: Card + controls

    @ViewBuilder
    private func session(_ item: VocabItem, _ id: CardID) -> some View {
        VStack(spacing: 0) {
            HStack {
                Text(id.tense.map { "\($0) · \(Tenses.english($0))" } ?? id.direction.short)
                    .font(.caption.bold()).foregroundStyle(.secondary)
                Spacer()
                Text("\(queue.count + 1) left").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
            .padding(.horizontal).padding(.top, 8)

            cardView(item, id)
                .padding(.horizontal, 14).padding(.vertical, 10)

            controls(item, id)
                .padding(.horizontal).padding(.bottom, 12)
        }
    }

    private func cardView(_ item: VocabItem, _ id: CardID) -> some View {
        let dx: CGFloat = drag.width
        return ZStack {
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .fill(.background)
                .shadow(color: .black.opacity(0.18), radius: 10, y: 4)
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .fill(dx > 0 ? Color.green : Color.red)
                .opacity(Double(min(abs(dx) / 260, 0.35)))
            ScrollView {
                VStack(spacing: 16) {
                    Spacer(minLength: 24)
                    if let t = id.tense { tenseContent(item, t) } else { vocabContent(item, id) }
                    Spacer(minLength: 24)
                }
                .padding(.horizontal, 22)
                .frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
            // Swipe hint labels
            HStack {
                Label("Again", systemImage: "xmark").opacity(dx < -30 ? Double(min(-dx / 120, 1)) : 0)
                Spacer()
                Label("Knew it", systemImage: "checkmark").opacity(dx > 30 ? Double(min(dx / 120, 1)) : 0)
            }
            .font(.headline).foregroundStyle(dx > 0 ? .green : .red)
            .padding(18)
            .frame(maxHeight: .infinity, alignment: .top)
        }
        .offset(x: dx, y: drag.height * 0.15)
        .rotationEffect(.degrees(Double(dx) / 25))
        .contentShape(Rectangle())
        .onTapGesture { if !revealed { reveal(item, id) } }
        .gesture(
            DragGesture(minimumDistance: 15)
                .onChanged { drag = $0.translation }
                .onEnded { v in
                    // A slow drag past the line counts, and so does a quick flick; flicking back cancels.
                    let w = v.translation.width, flick = v.velocity.width
                    let goesOn = w * flick >= 0 || abs(flick) < 200
                    if goesOn, abs(w) > 110 || (abs(w) > 25 && abs(flick) > 600) {
                        swipe(id, w > 0 ? .good : .again, toRight: w > 0)
                    } else { withAnimation(.spring(response: 0.3)) { drag = .zero } }
                }
        )
    }

    @ViewBuilder
    private func vocabContent(_ item: VocabItem, _ id: CardID) -> some View {
        let promptGerman = id.direction == .germanToEnglish
        Text(item.type == .nounVerb ? "NOMEN-VERB-VERBINDUNG" : item.type.rawValue.uppercased())
            .font(.caption2.bold()).tracking(1.5).foregroundStyle(.tertiary)
        if promptGerman {
            germanText(item)
        } else {
            Text(item.english).font(.largeTitle.weight(.semibold)).multilineTextAlignment(.center)
        }
        if revealed {
            Divider().padding(.horizontal, 30)
            if promptGerman {
                meaningText(item)
                Text(item.english).font(.title).multilineTextAlignment(.center)
            } else {
                germanText(item)
                meaningText(item)
            }
            details(item)
        }
        if item.type == .verb && (promptGerman || revealed) {
            Button { showTenses = true } label: { Label("Tenses", systemImage: "tablecells") }
                .buttonStyle(.bordered)
                .keyboardShortcut("t", modifiers: [])
        }
        if !revealed {
            Text(hint).font(.caption).foregroundStyle(.tertiary).padding(.top, 8)
        }
    }

    @ViewBuilder
    private func tenseContent(_ item: VocabItem, _ tense: String) -> some View {
        let rows = tenseRows(item, tense) ?? []
        let row = rows[safe: person]
        let parts = store.verbParts(item)
        Text(parts?.fullInfinitive ?? item.german).font(.largeTitle.weight(.semibold)).multilineTextAlignment(.center)
        Text(item.english).font(.title3).foregroundStyle(.secondary).multilineTextAlignment(.center)
        HStack(spacing: 8) {
            Text(tense).font(.headline)
            Text("·")
            Text(row?.pronoun ?? "").font(.headline).foregroundStyle(Color.accentColor)
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .background(Capsule().fill(Color.accentColor.opacity(0.12)))
        if revealed, let row {
            Text(tense == "Imperativ" ? row.form : "\(row.pronoun.components(separatedBy: "/").first!) \(row.form)")
                .font(.title.weight(.semibold)).multilineTextAlignment(.center)
                .onTapGesture { Speaker.shared.speak(row.form, german: true) }
                .accessibilityAddTraits(.isButton)
            if !row.english.isEmpty {
                Text(row.english).font(.title3).foregroundStyle(.secondary).multilineTextAlignment(.center)
            }
            if let t = store.conjugation(item)?.first(where: { $0.name == tense }) {
                TenseTable(tense: t, highlight: row.pronoun)
                    .padding(14)
                    .background(RoundedRectangle(cornerRadius: 12).fill(Color.secondary.opacity(0.08)))
            }
            Button { showTenses = true } label: { Label("All tenses", systemImage: "tablecells") }
                .buttonStyle(.bordered)
        } else {
            Text(hint).font(.caption).foregroundStyle(.tertiary).padding(.top, 8)
        }
    }

    private var hint: String {
        #if os(iOS)
        "Tap to show the answer · swipe → knew it · ← didn't"
        #else
        "Space shows the answer · → knew it · ← didn't"
        #endif
    }

    /// German paraphrase ("Bedeutung"), shown above the English.
    @ViewBuilder
    private func meaningText(_ item: VocabItem) -> some View {
        if let m = item.meaning, !m.isEmpty {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("= \(m)").font(.title2.weight(.medium)).multilineTextAlignment(.center)
                Button { Speaker.shared.speak(m, german: true) } label: {
                    Label("Hear the meaning", systemImage: "speaker.wave.2").labelStyle(.iconOnly).font(.body)
                }
                    .buttonStyle(.borderless)
            }
        }
    }

    private func germanText(_ item: VocabItem) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(item.german).font(.largeTitle.weight(.semibold))
                .foregroundStyle(Color.gender(item.gender))
                .multilineTextAlignment(.center)
            Button { Speaker.shared.speak(item.german, german: true) } label: {
                Label("Hear it", systemImage: "speaker.wave.2").labelStyle(.iconOnly).font(.title3)
                    .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.borderless)
        }
    }

    @ViewBuilder
    private func details(_ item: VocabItem) -> some View {
        VStack(spacing: 10) {
            if !item.forms.isEmpty {
                Text(item.forms).font(.title3).foregroundStyle(.secondary).multilineTextAlignment(.center)
            }
            if !item.example.isEmpty {
                ExampleView(item: item)
            }
            SimilarView(item: item)
            OppositeView(item: item)
            if !item.notes.isEmpty {
                Text(item.notes).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
            }
            Text(item.chapters.joined(separator: " · ")).font(.caption).foregroundStyle(.tertiary)
        }
    }

    @ViewBuilder
    private func controls(_ item: VocabItem, _ id: CardID) -> some View {
        if fourButtons && revealed {
            let preview = store.fsrs.previewIntervals(store.state(id))
            HStack(spacing: 10) {
                ForEach(Rating.allCases, id: \.self) { r in
                    Button { rate(id, r) } label: {
                        VStack(spacing: 2) {
                            Text(r.label).font(.headline)
                            Text(preview[r] ?? "").font(.caption.monospacedDigit()).opacity(0.8)
                        }
                        .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(color(r))
                    .keyboardShortcut(KeyEquivalent(Character("\(r.rawValue)")), modifiers: [])
                }
            }
            hiddenArrowKeys(id)
        } else {
            HStack(spacing: 16) {
                Button { swipe(id, .again, toRight: false) } label: {
                    Label("Didn't know", systemImage: "xmark").lineLimit(1).minimumScaleFactor(0.7).frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.bordered).tint(.red)
                .keyboardShortcut(.leftArrow, modifiers: [])
                if !revealed {
                    Button { reveal(item, id) } label: {
                        Text("Show").frame(minWidth: 60, minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                    .keyboardShortcut(.space, modifiers: [])
                }
                Button { swipe(id, .good, toRight: true) } label: {
                    Label("Knew it", systemImage: "checkmark").frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.bordered).tint(.green)
                .keyboardShortcut(.rightArrow, modifiers: [])
            }
            .font(.headline)
        }
    }

    /// ← / → still work on the Mac when the four rating buttons are showing.
    private func hiddenArrowKeys(_ id: CardID) -> some View {
        HStack {
            Button("") { rate(id, .again) }.keyboardShortcut(.leftArrow, modifiers: [])
            Button("") { rate(id, .good) }.keyboardShortcut(.rightArrow, modifiers: [])
        }
        .hidden().frame(height: 0)
    }

    private func color(_ r: Rating) -> Color {
        switch r {
        case .again: .red
        case .hard: .orange
        case .good: .green
        case .easy: .blue
        }
    }

    // MARK: Waiting / done

    private func waitingView(_ until: Date) -> some View {
        VStack(spacing: 16) {
            Spacer()
            Image(systemName: "hourglass").font(.system(size: 44)).foregroundStyle(.secondary)
            Text("Next card in").font(.headline)
            Text(until, style: .timer).font(.largeTitle.monospacedDigit())
            Text("Cards you're still learning come back after a short gap.").font(.callout).foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            if left > 0 { Button("Study more now", action: more).buttonStyle(.borderedProminent) }
            Button("End session") { dismiss() }.buttonStyle(.bordered)
            Spacer()
        }
        .padding()
        .task(id: until) {
            try? await Task.sleep(for: .seconds(max(0, until.timeIntervalSinceNow) + 0.2))
            next()
        }
    }

    private var doneView: some View {
        VStack(spacing: 16) {
            Spacer()
            Image(systemName: "checkmark.seal.fill").font(.system(size: 56)).foregroundStyle(.green)
            Text(reviewed > 0 ? "Done for now" : "Nothing to study here").font(.title.bold())
            if reviewed > 0 { Text("You reviewed \(reviewed) card\(reviewed == 1 ? "" : "s").").foregroundStyle(.secondary) }
            if left > 0 {
                Text("\(left) still to review in this deck.").foregroundStyle(.secondary)
                Button("Study \(min(left, store.sessionSize)) more", action: more).buttonStyle(.borderedProminent)
            } else if reviewed > 0 {
                Button("Practise again") { seen = []; more() }.buttonStyle(.bordered)
            }
            Button("Close") { dismiss() }.buttonStyle(.bordered)
            Spacer()
        }
        .padding()
    }

    // MARK: Flow

    private func tenseRows(_ item: VocabItem, _ tense: String) -> [Tense.Row]? {
        store.conjugation(item)?.first { $0.name == tense }?.rows
    }

    /// Cards of this deck that are still untried or due.
    private var left: Int { store.stats(deck, tense: tense).toReview }

    /// Start a round: up to "cards per session" that haven't been shown yet.
    private func more() {
        queue = store.session(for: deck, tense: tense, size: store.sessionSize, excluding: seen)
        // Everything left was already shown in this session, so allow repeats.
        if queue.isEmpty, left > 0 { queue = store.session(for: deck, tense: tense, size: store.sessionSize) }
        next()
    }

    private func next() {
        revealed = false
        drag = .zero
        waitingUntil = nil
        if queue.isEmpty {
            // Cards missed earlier come back once their short learning gap is over.
            let learning = store.learning(among: seen)
            queue = learning.filter { $0.due <= .now }.map(\.id)
            if queue.isEmpty {
                current = nil
                waitingUntil = learning.first { $0.due <= .now.addingTimeInterval(20 * 60) }?.due
                return
            }
        }
        let id = queue.removeFirst()
        current = id
        seen.insert(id)
        if let t = id.tense, let item = store.item(id.item) {
            person = Int.random(in: 0..<max(1, tenseRows(item, t)?.count ?? 1))
        }
        if autoSpeak, id.tense == nil, id.direction == .germanToEnglish, let item = store.item(id.item) {
            Speaker.shared.speak(item.german, german: true)
        }
    }

    private func reveal(_ item: VocabItem, _ id: CardID) {
        withAnimation(.easeOut(duration: 0.15)) { revealed = true }
        guard autoSpeak else { return }
        if let t = id.tense, let row = tenseRows(item, t)?[safe: person] {
            Speaker.shared.speak(row.form, german: true)
        } else if id.direction == .englishToGerman {
            Speaker.shared.speak(item.german, german: true)
        }
    }

    private func swipe(_ id: CardID, _ r: Rating, toRight: Bool) {
        guard !leaving else { return }
        leaving = true
        withAnimation(.easeIn(duration: reduceMotion ? 0.01 : 0.18)) {
            drag = CGSize(width: toRight ? 900 : -900, height: 0)
        } completion: {
            leaving = false
            var t = Transaction(); t.disablesAnimations = true
            withTransaction(t) { rate(id, r) }
        }
    }

    private func rate(_ id: CardID, _ r: Rating) {
        guard current == id else { return }
        Speaker.shared.stop()
        store.answer(id, r)
        reviewed += 1
        if r == .again { missed += 1 } else { knew += 1 }
        next()
    }
}

extension Array {
    subscript(safe i: Int) -> Element? { indices.contains(i) ? self[i] : nil }
}
