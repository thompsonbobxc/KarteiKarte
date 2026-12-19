import AVFoundation
#if canImport(Core)
import Core // separate module only in the SwiftPM build; part of the app target in Xcode
#endif

/// Text-to-speech with the best installed German and English voices.
@MainActor
final class Speaker: NSObject, ObservableObject, AVSpeechSynthesizerDelegate {
    static let shared = Speaker()

    private let synth = AVSpeechSynthesizer()
    @Published private(set) var isSpeaking = false
    private var onFinish: (() -> Void)?
    private var pending = 0

    override init() {
        super.init()
        synth.delegate = self
    }

    static func bestVoice(_ language: String) -> AVSpeechSynthesisVoice? {
        let voices = AVSpeechSynthesisVoice.speechVoices().filter { $0.language == language }
        return voices.max { a, b in
            a.quality.rawValue != b.quality.rawValue ? a.quality.rawValue < b.quality.rawValue : a.name > b.name
        } ?? AVSpeechSynthesisVoice(language: language)
    }

    lazy var german = Self.bestVoice("de-DE")
    lazy var english = Self.bestVoice("en-GB") ?? Self.bestVoice("en-US")

    /// Make spoken text sound natural: drop grammar hints like "(+ Akk.)" and slashes.
    static func speakable(_ s: String) -> String {
        var t = s
        for pattern in [#"\(\+ ?(Akk|Dat|Gen)\.?\)"#, #"\+ ?(Akk|Dat|Gen)\."#, #"\((EG|OG|DG|EBK|MHD|KI|WG|CO2)\)"#] {
            t = t.replacingOccurrences(of: pattern, with: "", options: .regularExpression)
        }
        t = t.replacingOccurrences(of: " / ", with: ", ").replacingOccurrences(of: "/", with: ", ")
            .replacingOccurrences(of: "…", with: "").replacingOccurrences(of: "jdn.", with: "jemanden")
            .replacingOccurrences(of: "jdm.", with: "jemandem").replacingOccurrences(of: "etw.", with: "etwas")
        return t.trimmingCharacters(in: .whitespaces)
    }

    struct Segment { var text: String; var german: Bool; var pauseAfter: TimeInterval }

    func speak(_ text: String, german: Bool) {
        play([Segment(text: text, german: german, pauseAfter: 0)])
    }

    func play(_ segments: [Segment], rate: Float = 0.45, then: (() -> Void)? = nil) {
        stop()
        activateSession()
        onFinish = then
        pending = segments.count
        isSpeaking = !segments.isEmpty
        for s in segments {
            let u = AVSpeechUtterance(string: Self.speakable(s.text))
            u.voice = s.german ? german : english
            u.rate = rate
            u.postUtteranceDelay = s.pauseAfter
            synth.speak(u)
        }
        if segments.isEmpty { then?() }
    }

    func stop() {
        onFinish = nil
        pending = 0
        if synth.isSpeaking { synth.stopSpeaking(at: .immediate) }
        isSpeaking = false
    }

    private func activateSession() {
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try? AVAudioSession.sharedInstance().setActive(true)
        #endif
    }

    nonisolated func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) {
        Task { @MainActor in
            guard pending > 0 else { return }
            pending -= 1
            if pending == 0 {
                isSpeaking = false
                let f = onFinish; onFinish = nil
                f?()
            }
        }
    }
}
