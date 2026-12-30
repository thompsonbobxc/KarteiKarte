import SwiftUI
#if canImport(Core)
import Core // separate module only in the SwiftPM build; part of the app target in Xcode
#endif

/// Tense table for a verb (like WortBar's): pick a tense, see all persons.
struct ConjugationView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let item: VocabItem
    @State var selected: String = "Präsens"
    /// Row to highlight (tense drill answer).
    var highlight: String? = nil

    var body: some View {
        let parts = store.verbParts(item)
        let tenses = store.conjugation(item) ?? []
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let p = parts {
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(alignment: .firstTextBaseline) {
                                Text(p.fullInfinitive).font(.title2.weight(.semibold))
                                Button { Speaker.shared.speak(p.fullInfinitive, german: true) } label: {
                                    Label("Hear it", systemImage: "speaker.wave.2").labelStyle(.iconOnly)
                                }
                                    .buttonStyle(.borderless)
                            }
                            Text(item.english).foregroundStyle(.secondary)
                            Text(["Hilfsverb: \(p.auxiliary)", p.particle.map { "trennbar (\($0)-)" }].compactMap { $0 }.joined(separator: " · "))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        TensePicker(tenses: tenses, selected: $selected)
                        if let t = tenses.first(where: { $0.name == selected }) {
                            TenseTable(tense: t, highlight: highlight)
                        }
                        Text(p.fromWiktionary ? "Principal parts from Wiktionary and your sheet; other forms by rule."
                                              : "Built from your sheet's forms by rule. Exact forms load from Wiktionary after the next sync.")
                            .font(.caption2).foregroundStyle(.tertiary)
                    } else {
                        Text("No verb forms found for \u{201C}\(item.german)\u{201D}. Check its Plural / Forms column in the sheet (e.g. \u{201C}spricht · sprach · hat gesprochen\u{201D}).")
                            .foregroundStyle(.secondary)
                    }
                }
                .padding()
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .navigationTitle("Tenses")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
        #if os(iOS)
        .presentationDetents([.large])
        #else
        .frame(minWidth: 460, minHeight: 460)
        #endif
    }
}

/// Horizontally scrolling tense chips.
struct TensePicker: View {
    let tenses: [Tense]
    @Binding var selected: String
    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(tenses) { t in
                        Button { selected = t.name } label: {
                            VStack(spacing: 1) {
                                Text(t.name).font(.callout.weight(selected == t.name ? .semibold : .regular))
                                Text(t.english).font(.caption2).foregroundStyle(.secondary)
                            }
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(RoundedRectangle(cornerRadius: 8).fill(selected == t.name ? Color.accentColor.opacity(0.22) : Color.secondary.opacity(0.1)))
                        }
                        .buttonStyle(.plain)
                        .id(t.name)
                    }
                }
            }
            .onAppear { proxy.scrollTo(selected, anchor: .center) }
        }
    }
}

struct TenseTable: View {
    let tense: Tense
    var highlight: String? = nil
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("\(tense.name) · \(tense.english)").font(.headline)
            // English beside the German where it fits on one line, otherwise underneath it.
            ViewThatFits(in: .horizontal) {
                table(beside: true)
                table(beside: false)
            }
            .font(.body)
        }
    }

    private func table(beside: Bool) -> some View {
        Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 16, verticalSpacing: beside ? 7 : 10) {
            ForEach(tense.rows, id: \.pronoun) { row in
                GridRow {
                    Text(row.pronoun).foregroundStyle(.secondary)
                    if beside {
                        german(row).lineLimit(1)
                        english(row).lineLimit(1)
                    } else {
                        VStack(alignment: .leading, spacing: 1) { german(row); english(row) }
                    }
                }
                .padding(.vertical, 1)
                .background(row.pronoun == highlight ? Color.accentColor.opacity(0.12) : .clear)
            }
        }
    }

    private func german(_ row: Tense.Row) -> some View {
        Text(row.form).fontWeight(.medium).textSelection(.enabled)
            .foregroundStyle(row.pronoun == highlight ? Color.accentColor : .primary)
    }

    private func english(_ row: Tense.Row) -> some View {
        Text(row.english).font(.callout).foregroundStyle(.secondary)
    }
}
