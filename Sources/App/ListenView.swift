import SwiftUI
import AVFoundation
import MediaPlayer
#if canImport(Core)
import Core // separate module only in the SwiftPM build; part of the app target in Xcode
#endif

/// Plays a deck like a podcast: keeps going with the screen off, answers to the lock screen, headphones and
/// car controls, and turns a skipped word into a spaced-repetition review.
@MainActor
final class ListenPlayer: NSObject, ObservableObject, AVSpeechSynthesizerDelegate {
    static let shared = ListenPlayer()

    enum Mode: String, CaseIterable, Identifiable {
        case deEn = "German → English", enDe = "English → German"
        var id: String { rawValue }
        var direction: Direction { self == .deEn ? .germanToEnglish : .englishToGerman }
    }
    enum Order: String, CaseIterable, Identifiable {
        case due = "Due first", list = "List order", shuffled = "Shuffled"
        var id: String { rawValue }
    }
    /// What the skip button (also on the lock screen and in the car) says about the word.
    enum Skip: String, CaseIterable, Identifiable {
        case knew = "I know it", missed = "I don't know it", nothing = "Nothing"
        var id: String { rawValue }
        var rating: Rating? { self == .knew ? .good : self == .missed ? .again : nil }
    }

    private let defaults = UserDefaults.standard
    @Published var mode: Mode { didSet { defaults.set(mode.rawValue, forKey: "listenMode"); if mode != oldValue { rebuild() } } }
    @Published var orderBy: Order { didSet { defaults.set(orderBy.rawValue, forKey: "listenOrder"); if orderBy != oldValue { rebuild() } } }
    @Published var skipMeans: Skip { didSet { defaults.set(skipMeans.rawValue, forKey: "listenSkip") } }
    @Published var speed: Double { didSet { defaults.set(speed, forKey: "listenSpeed") } }
    @Published var gap: Double { didSet { defaults.set(gap, forKey: "listenGap") } }
    /// German → English: the pause between the English and the next German word.
    @Published var nextGap: Double { didSet { defaults.set(nextGap, forKey: "listenNextGap") } }
    /// German → English: the pause between the two readings of the German word.
    @Published var repeatGap: Double { didSet { defaults.set(repeatGap, forKey: "listenRepeatGap") } }
    /// The pause that applies to the current direction; this is what the slider in Options changes.
    var pauseLength: Double {
        get { mode == .deEn ? nextGap : gap }
        set { if mode == .deEn { nextGap = newValue } else { gap = newValue } }
    }
    @Published var keepScreenOn: Bool { didSet { defaults.set(keepScreenOn, forKey: "listenScreenOn"); updateScreen() } }

    @Published private(set) var items: [VocabItem] = []
    @Published private(set) var index = 0
    @Published private(set) var playing = false
    @Published private(set) var answerShown = false     // the second language has been reached
    @Published private(set) var speakingGerman: Bool?   // which side is being spoken right now
    @Published private(set) var lastRated: String?

    var current: VocabItem? { items.indices.contains(index) ? items[index] : nil }

    private var store: Store?
    private var deck: Deck?
    private let synth = AVSpeechSynthesizer()
    private var task: Task<Void, Never>?
    private var waiting: (id: ObjectIdentifier, done: CheckedContinuation<Void, Never>)?
    private var silence: AVAudioPlayer?
    private var resumeAfterInterruption = false

    private override init() {
        let d = UserDefaults.standard
        mode = Mode(rawValue: d.string(forKey: "listenMode") ?? "") ?? .deEn
        orderBy = Order(rawValue: d.string(forKey: "listenOrder") ?? "") ?? .due
        skipMeans = Skip(rawValue: d.string(forKey: "listenSkip") ?? "") ?? .knew
        speed = d.object(forKey: "listenSpeed") as? Double ?? 1
        let g = d.object(forKey: "listenGap") as? Double ?? 3
        gap = g
        nextGap = d.object(forKey: "listenNextGap") as? Double ?? g / 2
        repeatGap = d.object(forKey: "listenRepeatGap") as? Double ?? 1.2
        keepScreenOn = d.bool(forKey: "listenScreenOn")
        super.init()
        synth.delegate = self
        setUpRemote()
        #if os(iOS)
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(interrupted), name: AVAudioSession.interruptionNotification, object: nil)
        nc.addObserver(self, selector: #selector(routeChanged), name: AVAudioSession.routeChangeNotification, object: nil)
        #endif
    }

    // MARK: Opening and closing

    func open(_ deck: Deck, store: Store) {
        self.deck = deck; self.store = store
        lastRated = nil
        rebuild()
        updateScreen()
    }

    func close() {
        pause()
        deck = nil
        items = []
        updateScreen()
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        #endif
    }

    private func ordered() -> [VocabItem] {
        guard let store, let deck else { return [] }
        let all = store.items(in: deck)
        switch orderBy {
        case .list: return all
        case .shuffled: return all.shuffled()
        case .due:
            // Overdue words first, then new ones, then words that aren't due yet (soonest first).
            let now = Date.now
            var due: [(VocabItem, Date)] = [], fresh: [VocabItem] = [], later: [(VocabItem, Date)] = []
            for item in all {
                let s = store.state(CardID(item: item.id, direction: mode.direction))
                if s.isNew { fresh.append(item) } else if s.due <= now { due.append((item, s.due)) } else { later.append((item, s.due)) }
            }
            return due.sorted { $0.1 < $1.1 }.map(\.0) + fresh + later.sorted { $0.1 < $1.1 }.map(\.0)
        }
    }

    private func rebuild() {
        guard deck != nil else { return }
        let was = playing
        halt()
        items = ordered(); index = 0; answerShown = false
        if was { play() } else { updateNowPlaying() }
    }

    // MARK: Controls

    func toggle() { playing ? pause() : play() }

    func play() {
        guard current != nil else { return }
        halt()
        startAudio()
        playing = true
        updateNowPlaying()
        task = Task { [weak self] in
            while !Task.isCancelled, let self, self.current != nil {
                await self.playWord()
                if Task.isCancelled { return }
                self.move(1)
            }
        }
    }

    func pause() {
        resumeAfterInterruption = false
        halt()
        silence?.pause()
        playing = false
        updateNowPlaying()
    }

    /// Skip to the next word, telling the spaced repetition what the skip means.
    func skip() { rate(skipMeans.rating) }

    func rate(_ rating: Rating?) {
        guard let item = current else { return }
        let was = playing
        halt()
        if let rating {
            store?.answer(CardID(item: item.id, direction: mode.direction), rating)
            lastRated = "\(item.german): " + (rating == .again ? "marked as not known, coming up again soon" : "marked as known")
            // A word you didn't know comes round again a few words later.
            if rating == .again { items.insert(item, at: min(index + 6, items.count)) }
        } else { lastRated = nil }
        move(1)
        if was { play() }
    }

    /// Hear the word again; right at its start, go to the one before.
    func back() {
        let was = playing
        halt()
        if !answerShown { move(-1) }
        answerShown = false
        if was { play() } else { updateNowPlaying() }
    }

    private func move(_ d: Int) {
        answerShown = false
        if index + d >= items.count { items = ordered(); index = 0 }   // start over with a fresh order
        else { index = max(0, index + d) }
        updateNowPlaying()
    }

    private func halt() {
        task?.cancel(); task = nil
        if synth.isSpeaking { synth.stopSpeaking(at: .immediate) }
        let w = waiting; waiting = nil
        w?.done.resume()
        speakingGerman = nil
    }

    // MARK: Speaking

    private func playWord() async {
        guard let item = current else { return }
        answerShown = false
        updateNowPlaying()
        await rest(0.15)
        switch mode {
        case .deEn:
            await say(item.german, german: true); await rest(repeatGap)
            await say(item.german, german: true); await rest(0.8)
            guard !Task.isCancelled else { return }
            answerShown = true; updateNowPlaying()
            await say(item.english, german: false); await rest(pauseLength)
        case .enDe:
            await say(item.english, german: false); await rest(gap)
            guard !Task.isCancelled else { return }
            answerShown = true; updateNowPlaying()
            await say(item.german, german: true); await rest(1.5)
        }
    }

    private func rest(_ seconds: Double) async {
        guard !Task.isCancelled else { return }
        try? await Task.sleep(nanoseconds: UInt64(seconds * 1e9))
    }

    private func say(_ text: String, german: Bool) async {
        guard !Task.isCancelled else { return }
        let u = AVSpeechUtterance(string: Speaker.speakable(text))
        u.voice = german ? Speaker.shared.german : Speaker.shared.english
        u.rate = min(max(Float(0.45 * speed), AVSpeechUtteranceMinimumSpeechRate), 0.65)
        let id = ObjectIdentifier(u)
        speakingGerman = german
        // If the system never reports the end of a word, carry on instead of going quiet.
        let watchdog = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 25_000_000_000)
            if !Task.isCancelled { self?.finished(id) }
        }
        await withCheckedContinuation { c in
            waiting = (id, c)
            synth.speak(u)
        }
        watchdog.cancel()
        if !Task.isCancelled { speakingGerman = nil }
        withExtendedLifetime(u) {}
    }

    private func finished(_ id: ObjectIdentifier) {
        guard let w = waiting, w.id == id else { return }
        waiting = nil
        w.done.resume()
    }

    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) {
        let id = ObjectIdentifier(u)
        Task { @MainActor in self.finished(id) }
    }

    // MARK: Background audio

    /// The pauses between words would let iOS suspend the app with the screen off, so a silent track runs underneath.
    private func startAudio() {
        Speaker.shared.stop()
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try? AVAudioSession.sharedInstance().setActive(true)
        #endif
        if silence == nil {
            silence = try? AVAudioPlayer(data: Self.silentWAV)
            silence?.numberOfLoops = -1
        }
        silence?.play()
    }

    private static let silentWAV: Data = {
        let rate = 22_050, bytes = rate * 2 * 5
        var d = Data()
        func u32(_ v: Int) { withUnsafeBytes(of: UInt32(v).littleEndian) { d.append(contentsOf: $0) } }
        func u16(_ v: Int) { withUnsafeBytes(of: UInt16(v).littleEndian) { d.append(contentsOf: $0) } }
        d.append(contentsOf: Array("RIFF".utf8)); u32(36 + bytes); d.append(contentsOf: Array("WAVEfmt ".utf8))
        u32(16); u16(1); u16(1); u32(rate); u32(rate * 2); u16(2); u16(16)
        d.append(contentsOf: Array("data".utf8)); u32(bytes); d.append(Data(count: bytes))
        return d
    }()

    private func updateScreen() {
        #if os(iOS)
        UIApplication.shared.isIdleTimerDisabled = keepScreenOn && deck != nil
        #endif
    }

    #if os(iOS)
    /// Phone calls and spoken directions: stop, then repeat the word when they end.
    @objc nonisolated private func interrupted(_ n: Notification) {
        let type = (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init)
        let options = AVAudioSession.InterruptionOptions(rawValue: n.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
        Task { @MainActor in
            if type == .began {
                guard self.playing else { return }
                self.pause()
                self.resumeAfterInterruption = true
            } else if type == .ended, self.resumeAfterInterruption {
                self.resumeAfterInterruption = false
                if options.contains(.shouldResume) { self.play() }
            }
        }
    }

    /// Headphones or car disconnected: pause, as music does.
    @objc nonisolated private func routeChanged(_ n: Notification) {
        let reason = (n.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt).flatMap(AVAudioSession.RouteChangeReason.init)
        guard reason == .oldDeviceUnavailable else { return }
        Task { @MainActor in if self.playing { self.pause() } }
    }
    #endif

    // MARK: Lock screen, headphones, car

    private func setUpRemote() {
        let c = MPRemoteCommandCenter.shared()
        func on(_ command: MPRemoteCommand, _ action: @escaping @MainActor (ListenPlayer) -> Void) {
            command.addTarget { [weak self] _ in
                guard let self else { return .commandFailed }
                Task { @MainActor in if self.deck != nil { action(self) } }
                return .success
            }
        }
        on(c.playCommand) { $0.play() }
        on(c.pauseCommand) { $0.pause() }
        on(c.togglePlayPauseCommand) { $0.toggle() }
        on(c.nextTrackCommand) { $0.skip() }
        on(c.previousTrackCommand) { $0.back() }
    }

    private func updateNowPlaying() {
        guard let item = current, let deck else { return }
        let prompt = mode == .deEn ? item.german : item.english
        let answer = mode == .deEn ? item.english : item.german
        MPNowPlayingInfoCenter.default().nowPlayingInfo = [
            MPMediaItemPropertyTitle: prompt,
            MPMediaItemPropertyArtist: answerShown ? answer : "…",
            MPMediaItemPropertyAlbumTitle: "KarteiKarte · \(deck.title)",
            MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0,
        ]
        #if os(macOS)
        MPNowPlayingInfoCenter.default().playbackState = playing ? .playing : .paused
        #endif
    }
}

/// Hands-free audio review inside the app (same pattern as the exported audio files).
struct ListenView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var player = ListenPlayer.shared
    @State private var showOptions = false
    let deck: Deck

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                Picker("Screen", selection: $player.keepScreenOn) {
                    Text("Audio only").tag(false)
                    Text("Show words").tag(true)
                }
                .pickerStyle(.segmented).labelsHidden()

                Spacer(minLength: 0)
                word
                Spacer(minLength: 0)

                if let r = player.lastRated {
                    Text(r).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center)
                }
                controls
                HStack {
                    Image(systemName: "tortoise.fill").foregroundStyle(.secondary)
                    Slider(value: $player.speed, in: 0.6...1.4, step: 0.05)
                    Image(systemName: "hare.fill").foregroundStyle(.secondary)
                    Text("\(player.speed, specifier: "%.2f")×").monospacedDigit().frame(width: 56, alignment: .trailing)
                }
                .accessibilityElement(children: .contain).accessibilityLabel("Speed")
            }
            .padding(20)
            .navigationTitle(deck.title)
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                ToolbarItem(placement: .primaryAction) {
                    Button { showOptions = true } label: { Label("Options", systemImage: "slider.horizontal.3") }
                }
            }
            .sheet(isPresented: $showOptions) { options }
        }
        .onAppear { player.open(deck, store: store) }
        .onDisappear { player.close() }
    }

    /// Shows each language as it is spoken; the side being spoken is highlighted.
    @ViewBuilder private var word: some View {
        if let item = player.current {
            let first = player.mode == .deEn
            VStack(spacing: 22) {
                line(first ? item.german : item.english, german: first)
                line(first ? item.english : item.german, german: !first)
                    .opacity(player.answerShown || (!player.playing && !player.keepScreenOn) ? 1 : 0)
                if player.keepScreenOn, player.answerShown, let m = item.meaning, !m.isEmpty {
                    Text("= \(m)").font(.title3).foregroundStyle(.secondary).multilineTextAlignment(.center)
                }
                Text("\(player.index + 1) of \(player.items.count)").font(.caption.monospacedDigit()).foregroundStyle(.tertiary)
            }
            .animation(.easeOut(duration: 0.2), value: player.answerShown)
            .frame(maxWidth: .infinity)
        } else {
            Text("No words in this deck").foregroundStyle(.secondary)
        }
    }

    private func line(_ text: String, german: Bool) -> some View {
        Text(text)
            .font(.system(size: player.keepScreenOn ? 46 : 30, weight: .bold))
            .minimumScaleFactor(0.4)
            .multilineTextAlignment(.center)
            .foregroundStyle(player.speakingGerman == german ? Color.accentColor : .primary)
    }

    private var controls: some View {
        VStack(spacing: 14) {
            HStack(spacing: 40) {
                Button { player.back() } label: { Image(systemName: "backward.fill").font(.system(size: 34)) }
                    .accessibilityLabel("Hear again")
                Button { player.toggle() } label: {
                    Image(systemName: player.playing ? "pause.circle.fill" : "play.circle.fill").font(.system(size: 78))
                }
                .accessibilityLabel(player.playing ? "Pause" : "Play")
                .keyboardShortcut(.space, modifiers: [])
                Button { player.skip() } label: { Image(systemName: "forward.fill").font(.system(size: 34)) }
                    .accessibilityLabel("Skip")
            }
            .buttonStyle(.borderless)
            HStack(spacing: 12) {
                Button { player.rate(.again) } label: {
                    Label("Don't know", systemImage: "xmark").frame(maxWidth: .infinity, minHeight: 40)
                }
                .tint(.red).keyboardShortcut(.leftArrow, modifiers: [])
                Button { player.rate(.good) } label: {
                    Label("Know it", systemImage: "checkmark").frame(maxWidth: .infinity, minHeight: 40)
                }
                .tint(.green).keyboardShortcut(.rightArrow, modifiers: [])
            }
            .buttonStyle(.bordered)
        }
    }

    private func pause(_ label: String, _ value: Binding<Double>, _ range: ClosedRange<Double>) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack { Text(label); Spacer(); Text("\(value.wrappedValue, specifier: "%.1f") s").monospacedDigit().foregroundStyle(.secondary) }
            Slider(value: value, in: range, step: 0.1).labelsHidden().accessibilityLabel(label)
        }
    }

    private var options: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Direction", selection: $player.mode) { ForEach(ListenPlayer.Mode.allCases) { Text($0.rawValue).tag($0) } }
                    Picker("Order", selection: $player.orderBy) { ForEach(ListenPlayer.Order.allCases) { Text($0.rawValue).tag($0) } }
                    if player.mode == .deEn {
                        pause("Between the two German readings", $player.repeatGap, 0.4...4)
                        pause("After the English, before the next word", $player.pauseLength, 0.4...8)
                    } else {
                        pause("Time to say the German", $player.pauseLength, 0.4...8)
                    }
                } footer: {
                    Text(player.mode == .deEn ? "German twice, then the English."
                                              : "English, then a pause for you to say the German, then the German.")
                }
                Section {
                    Picker("Skipping means", selection: $player.skipMeans) { ForEach(ListenPlayer.Skip.allCases) { Text($0.rawValue).tag($0) } }
                } footer: {
                    Text("Applies to the skip button here, on the lock screen, on headphones and in the car. It updates when the word is due next. Words that simply play through are not rated.")
                }
            }
            .formStyle(.grouped)
            .navigationTitle("Listening options")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showOptions = false } } }
        }
        .frame(minWidth: 320, minHeight: 380)
    }
}
