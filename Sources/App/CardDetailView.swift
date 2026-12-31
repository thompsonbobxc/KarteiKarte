import SwiftUI
#if canImport(Core)
import Core // separate module only in the SwiftPM build; part of the app target in Xcode
#endif

/// One word's card, both sides, opened from a deck's word list. ⋯ → Edit saves changes to the Google Sheet.
struct CardDetailView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let itemID: String
    @State private var editing = false
    @State private var showTenses = false
    @State private var confirmReset = false

    var body: some View {
        NavigationStack {
            Group {
                if let item = store.item(resolvedID) { content(item) }
                else { ContentUnavailableView("Word not found", systemImage: "questionmark.square.dashed") }
            }
            .navigationTitle("Card")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                if let item = store.item(resolvedID) {
                    ToolbarItem(placement: .primaryAction) {
                        Menu {
                            Button { editing = true } label: { Label("Edit…", systemImage: "pencil") }
                            if let url = item.source?.url {
                                Link(destination: url) { Label("Open in Google Sheets", systemImage: "tablecells") }
                            }
                            Divider()
                            Button(role: .destructive) { confirmReset = true } label: {
                                Label("Reset progress for this word", systemImage: "arrow.counterclockwise")
                            }
                        } label: { Label("More", systemImage: "ellipsis.circle") }
                    }
                }
            }
            .sheet(isPresented: $editing) {
                if let item = store.item(resolvedID) { EditCardView(item: item) { newID in currentID = newID } }
            }
            .sheet(isPresented: $showTenses) {
                if let item = store.item(resolvedID) { ConjugationView(item: item) }
            }
            .confirmationDialog("Reset review progress for this word?", isPresented: $confirmReset) {
                Button("Reset", role: .destructive) { if let item = store.item(resolvedID) { store.reset(item: item) } }
            } message: { Text("Both of its cards go back to new.") }
        }
        #if os(macOS)
        .frame(minWidth: 520, minHeight: 560)
        #else
        .presentationDetents([.large])
        #endif
    }

    /// After an edit that changes the German text, the word gets a new id.
    @State private var currentID: String?
    private var resolvedID: String { currentID ?? itemID }

    @ViewBuilder
    private func content(_ item: VocabItem) -> some View {
        ScrollView {
            VStack(spacing: 18) {
                side("Front", tint: .blue) {
                    Text(item.type == .nounVerb ? "NOMEN-VERB-VERBINDUNG" : item.type.rawValue.uppercased())
                        .font(.caption2.bold()).tracking(1.5).foregroundStyle(.tertiary)
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text(item.german).font(.title.weight(.semibold)).foregroundStyle(Color.gender(item.gender))
                            .multilineTextAlignment(.center)
                        Button { Speaker.shared.speak(item.german, german: true) } label: { Label("Hear it", systemImage: "speaker.wave.2").labelStyle(.iconOnly) }
                            .buttonStyle(.borderless)
                    }
                    if item.type == .verb {
                        Button { showTenses = true } label: { Label("Tenses", systemImage: "tablecells") }.buttonStyle(.bordered)
                    }
                }
                side("Back", tint: .green) {
                    if let m = item.meaning, !m.isEmpty {
                        Text("= \(m)").font(.title3.weight(.medium)).multilineTextAlignment(.center)
                    }
                    Text(item.english).font(.title2).multilineTextAlignment(.center)
                    if !item.forms.isEmpty { Text(item.forms).foregroundStyle(.secondary).multilineTextAlignment(.center) }
                    if !item.example.isEmpty {
                        ExampleView(item: item)
                    }
                    SimilarView(item: item)
                    OppositeView(item: item)
                    if !item.notes.isEmpty { Text(item.notes).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center) }
                }
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Direction.allCases, id: \.self) { d in
                        let st = store.state(CardID(item: item.id, direction: d))
                        HStack {
                            Text(d.short).font(.caption.bold()).frame(width: 70, alignment: .leading)
                            Text(st.isNew ? "New" : st.due <= .now ? "Due now" : "Next review in \(FSRS.format(st.due.timeIntervalSinceNow))")
                            Spacer()
                            if !st.isNew { Text("\(st.reps) review\(st.reps == 1 ? "" : "s")").foregroundStyle(.secondary) }
                        }
                        .font(.callout)
                    }
                    Text(item.chapters.joined(separator: " · ")).font(.caption).foregroundStyle(.tertiary)
                }
                .padding(.horizontal, 4)
            }
            .padding()
        }
    }

    private func side<C: View>(_ title: String, tint: Color, @ViewBuilder _ c: () -> C) -> some View {
        VStack(spacing: 10) {
            Text(title.uppercased()).font(.caption.bold()).foregroundStyle(tint)
                .frame(maxWidth: .infinity, alignment: .leading)
            VStack(spacing: 10) { c() }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 18).padding(.horizontal, 12)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(.background)
                    .shadow(color: .black.opacity(0.12), radius: 6, y: 2))
        }
    }
}

/// The example sentence (tap to hear it) with its English translation underneath.
struct ExampleView: View {
    let item: VocabItem
    var body: some View {
        VStack(spacing: 3) {
            Button { Speaker.shared.speak(item.example, german: true) } label: {
                Text(item.example).italic().multilineTextAlignment(.center)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Reads the sentence aloud")
            if let en = item.exampleEnglish, !en.isEmpty {
                Text(en).font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)
            }
        }
    }
}

/// Other German verbs for the same thing (tap to hear them), with their English on the line below, in the same order.
struct SimilarView: View {
    let item: VocabItem
    var body: some View {
        let words = item.similarWords
        if !words.isEmpty {
            VStack(spacing: 4) {
                Label("ÄHNLICH", systemImage: "equal.circle")
                    .font(.caption2.bold()).tracking(1).foregroundStyle(.teal)
                Button { Speaker.shared.speak(words.map(\.german).joined(separator: ", "), german: true) } label: {
                    Text(words.map(\.german).joined(separator: " · ")).font(.title3.weight(.medium))
                }
                .buttonStyle(.plain)
                .accessibilityHint("Reads the similar words aloud")
                Text(words.map(\.english).filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.callout).foregroundStyle(.secondary)
            }
            .multilineTextAlignment(.center)
            .padding(.vertical, 10).padding(.horizontal, 18)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.teal.opacity(0.1)))
            .padding(.top, 4)
        }
    }
}

/// "Gegenteil" box with the word's opposites (tap one to hear it). Empty when the word has none.
struct OppositeView: View {
    let item: VocabItem
    var body: some View {
        let opposites = item.opposites
        if !opposites.isEmpty {
            VStack(spacing: 6) {
                Label("GEGENTEIL", systemImage: "arrow.left.arrow.right")
                    .font(.caption2.bold()).tracking(1).foregroundStyle(.orange)
                ForEach(opposites, id: \.self) { o in
                    Button { Speaker.shared.speak(o.german, german: true) } label: {
                        VStack(spacing: 1) {
                            Text(o.german).font(.title3.weight(.medium))
                            if !o.english.isEmpty { Text(o.english).font(.callout).foregroundStyle(.secondary) }
                        }
                        .multilineTextAlignment(.center)
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Reads the opposite aloud")
                }
            }
            .padding(.vertical, 10).padding(.horizontal, 18)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.orange.opacity(0.1)))
            .padding(.top, 4)
        }
    }
}

/// Edit form; Save writes the changed cells to the word's row in Google Sheets.
struct EditCardView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var auth: GoogleAuth
    @Environment(\.dismiss) private var dismiss
    let item: VocabItem
    var onSaved: (String) -> Void = { _ in }

    @State private var german = ""
    @State private var meaning = ""
    @State private var english = ""
    @State private var type: WordType = .other
    @State private var forms = ""
    @State private var example = ""
    @State private var exampleEnglish = ""
    @State private var similar = ""
    @State private var opposite = ""
    @State private var notes = ""
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section("Front") {
                    field("German", $german)
                    Picker("Type", selection: $type) {
                        ForEach(WordType.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                    }
                }
                Section("Back") {
                    field("Bedeutung (German meaning, optional)", $meaning)
                    field("English", $english)
                    field(type == .verb ? "Forms: er-form · Präteritum · Perfekt" : "Plural / forms", $forms)
                    field("Example sentence", $example)
                    field("Example in English", $exampleEnglish)
                    field("Similar words (e.g. anfangen = to begin; starten = to start)", $similar)
                    field("Opposite (e.g. fleißig = hard-working)", $opposite)
                    field("Notes", $notes)
                }
                Section {
                    if let tab = item.source?.tab {
                        Text("Saved to the \u{201C}\(tab)\u{201D} tab of your Google Sheet.").font(.callout).foregroundStyle(.secondary)
                    }
                    if auth.isSignedIn && !auth.canEdit {
                        Text("Your Google sign-in only allows reading. Sign in again in Settings and allow editing.")
                            .font(.callout).foregroundStyle(.orange)
                    }
                    if let error { Text(error).font(.callout).foregroundStyle(.red) }
                }
            }
            .formStyle(.grouped)
            .navigationTitle("Edit card")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if saving { ProgressView().controlSize(.small) }
                    else { Button("Save", action: save).disabled(german.trimmed.isEmpty || english.trimmed.isEmpty) }
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 480, minHeight: 520)
        #endif
        .onAppear {
            german = item.german; meaning = item.meaning ?? ""; english = item.english; type = item.type
            forms = item.forms; example = item.example; exampleEnglish = item.exampleEnglish ?? ""; similar = item.similar ?? ""; opposite = item.opposite ?? ""; notes = item.notes
        }
    }

    /// A text field with its label always visible above it.
    private func field(_ label: String, _ text: Binding<String>) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            TextField(label, text: text, axis: .vertical).labelsHidden()
        }
    }

    private func save() {
        var new = item
        new.german = german.trimmed; new.english = english.trimmed; new.type = type
        new.meaning = meaning.trimmed.isEmpty ? nil : meaning.trimmed
        new.forms = forms.trimmed; new.example = example.trimmed; new.notes = notes.trimmed
        new.similar = similar.trimmed.isEmpty ? nil : similar.trimmed
        new.opposite = opposite.trimmed.isEmpty ? nil : opposite.trimmed
        new.exampleEnglish = exampleEnglish.trimmed.isEmpty ? nil : exampleEnglish.trimmed
        saving = true
        error = nil
        Task {
            do {
                try await store.update(item, to: new)
                onSaved(VocabItem.key(new.german))
                dismiss()
            } catch {
                self.error = error.localizedDescription
            }
            saving = false
        }
    }
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}
