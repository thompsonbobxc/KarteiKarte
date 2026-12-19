import AVFoundation

// Reads tab-separated lines "voiceName<TAB>rate<TAB>outputPath<TAB>text" on stdin and writes
// each line as a 16-bit mono 22.05 kHz WAV, all in one process (much faster than `say` per clip).
// Used by make_audio.py.

let targetFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 22050, channels: 1, interleaved: true)!
let synth = AVSpeechSynthesizer()
var voices: [String: AVSpeechSynthesisVoice] = [:]
for v in AVSpeechSynthesisVoice.speechVoices() {
    // Prefer the best quality voice for each name.
    if let old = voices[v.name], old.quality.rawValue >= v.quality.rawValue { continue }
    voices[v.name] = v
}

func render(_ text: String, voice: AVSpeechSynthesisVoice, rate: Float, to path: String) -> Bool {
    let u = AVSpeechUtterance(string: text)
    u.voice = voice
    u.rate = rate
    var converter: AVAudioConverter?
    var pcm = Data()
    var finished = false
    synth.write(u) { buffer in
        guard let b = buffer as? AVAudioPCMBuffer else { return }
        if b.frameLength == 0 {
            finished = true
            return
        }
        if converter == nil { converter = AVAudioConverter(from: b.format, to: targetFormat) }
        guard let conv = converter else { return }
        let cap = AVAudioFrameCount(Double(b.frameLength) * targetFormat.sampleRate / b.format.sampleRate) + 64
        let out = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: cap)!
        var fed = false
        var err: NSError?
        conv.convert(to: out, error: &err) { _, status in
            if fed { status.pointee = .noDataNow; return nil }
            fed = true; status.pointee = .haveData; return b
        }
        if let p = out.int16ChannelData { pcm.append(UnsafeBufferPointer(start: p[0], count: Int(out.frameLength))) }
    }
    // The synthesizer calls back on the main run loop, so spin it until the clip is finished.
    let deadline = Date().addingTimeInterval(30)
    while !finished && Date() < deadline { RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.01)) }
    if !finished { return false }
    // WAV header
    var h = Data()
    func u32(_ v: UInt32) { var x = v.littleEndian; h.append(Data(bytes: &x, count: 4)) }
    func u16(_ v: UInt16) { var x = v.littleEndian; h.append(Data(bytes: &x, count: 2)) }
    h.append("RIFF".data(using: .ascii)!); u32(UInt32(36 + pcm.count)); h.append("WAVEfmt ".data(using: .ascii)!)
    u32(16); u16(1); u16(1); u32(22050); u32(44100); u16(2); u16(16)
    h.append("data".data(using: .ascii)!); u32(UInt32(pcm.count))
    return FileManager.default.createFile(atPath: path, contents: h + pcm)
}

var failures = 0
var count = 0
while let line = readLine() {
    let f = line.split(separator: "\t", maxSplits: 3, omittingEmptySubsequences: false).map(String.init)
    guard f.count == 4, let rate = Float(f[1]) else { continue }
    guard let voice = voices[f[0]] ?? AVSpeechSynthesisVoice(identifier: f[0]) else {
        FileHandle.standardError.write("Unknown voice \(f[0])\n".data(using: .utf8)!); exit(2)
    }
    let tmp = f[2] + ".tmp"
    if render(f[3], voice: voice, rate: rate, to: tmp) {
        try? FileManager.default.moveItem(atPath: tmp, toPath: f[2])
    } else {
        failures += 1
    }
    count += 1
    if count % 250 == 0 { print("  \(count) clips"); fflush(stdout) }
}
if failures > 0 { FileHandle.standardError.write("\(failures) clips failed\n".data(using: .utf8)!) }
