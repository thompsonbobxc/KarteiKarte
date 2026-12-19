import SwiftUI
#if canImport(Core)
import Core // separate module only in the SwiftPM build; part of the app target in Xcode
#endif

/// Hands-free audio review inside the app (same pattern as the exported audio files).
struct ListenView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let deck: Deck

    enum Mode: String, CaseIterable, Identifiable {
        case deEn = "German → English", enDe = "English → German"
        var id: String { rawValue }
    }

    @State private var mode: Mode = .deEn
    @State private var index = 0
    @State private var playing = false
    @State private var shuffled = false
    @State private var order: [VocabItem] = []
    @State private var gap: Double = 3

    var body: some View {
        NavigationStack {
            VStack(spacing: 24) {
                Picker("Mode", selection: $mode) {
                    ForEach(Mode.allCases) { Text($0.rawValue).tag($0) }
                }
                .pickerStyle(.segmented)

                Text(mode == .deEn
                     ? "German word, short gap, German again, then the English."
                     : "English word, then a pause for you to say the German, then the answer.")
                    .font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center)

                Spacer()
                if order.indices.contains(index) {
                    let item = order[index]
                    VStack(spacing: 10) {
                        Text(mode == .deEn ? item.german : item.english).font(.largeTitle.bold()).multilineTextAlignment(.center)
                        Text(mode == .deEn ? item.english : item.german).font(.title2).foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    Text("\(index + 1) of \(order.count)").font(.caption.monospacedDigit()).foregroundStyle(.tertiary)
                }
                Spacer()

                HStack(spacing: 30) {
                    Button { step(-1) } label: { Image(systemName: "backward.fill").font(.title) }
                    Button { playing ? pause() : play() } label: {
                        Image(systemName: playing ? "pause.circle.fill" : "play.circle.fill").font(.system(size: 64))
                    }
                    .keyboardShortcut(.space, modifiers: [])
                    Button { step(1) } label: { Image(systemName: "forward.fill").font(.title) }
                }
                .buttonStyle(.borderless)

                HStack {
                    Text("Pause")
                    Slider(value: $gap, in: 1...8, step: 0.5)
                    Text("\(gap, specifier: "%.1f")s").monospacedDigit().frame(width: 40)
                }
                Toggle("Shuffle", isOn: $shuffled)
            }
            .padding(24)
            .navigationTitle("Listen: \(deck.title)")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { pause(); dismiss() } }
            }
        }
        .onAppear { order = store.items(in: deck) }
        .onChange(of: shuffled) { _, s in
            pause(); order = s ? store.items(in: deck).shuffled() : store.items(in: deck); index = 0
        }
        .onChange(of: mode) { _, _ in if playing { play() } }
        .onDisappear { Speaker.shared.stop() }
    }

    private func segments(_ item: VocabItem) -> [Speaker.Segment] {
        switch mode {
        case .deEn:
            [.init(text: item.german, german: true, pauseAfter: 1.2),
             .init(text: item.german, german: true, pauseAfter: 0.8),
             .init(text: item.english, german: false, pauseAfter: gap)]
        case .enDe:
            [.init(text: item.english, german: false, pauseAfter: gap),
             .init(text: item.german, german: true, pauseAfter: 1.5)]
        }
    }

    private func play() {
        guard order.indices.contains(index) else { return }
        playing = true
        Speaker.shared.play(segments(order[index])) {
            guard playing else { return }
            if index + 1 < order.count { index += 1; play() } else { playing = false }
        }
    }

    private func pause() {
        playing = false
        Speaker.shared.stop()
    }

    private func step(_ d: Int) {
        let was = playing
        pause()
        index = min(max(0, index + d), max(0, order.count - 1))
        if was { play() }
    }
}
