import Foundation
#if canImport(AppKit)
import AppKit
#endif

/// Which version this is ("KarteiKarte for Mac 1.0.0"), and on the Mac a check for newer GitHub releases.
enum AppInfo {
    static let repo = "thompsonbobxc/KarteiKarte"
    static var version: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?" }
    static var platform: String {
        #if os(macOS)
        "Mac"
        #else
        "iPhone & iPad"
        #endif
    }
    static var title: String { "KarteiKarte for \(platform) \(version)" }
}

#if os(macOS)
/// Mac releases are tagged mac-vX.Y.Z on GitHub (Windows ones win-vX.Y.Z).
@MainActor
final class UpdateChecker: ObservableObject {
    struct Release: Decodable { var tag_name: String; var html_url: String; var draft: Bool; var prerelease: Bool }
    @Published private(set) var newer: (version: String, url: URL)?
    private var lastCheck = Date.distantPast

    func check(force: Bool = false) async {
        guard force || Date().timeIntervalSince(lastCheck) > 6 * 3600 else { return }
        lastCheck = .now
        var req = URLRequest(url: URL(string: "https://api.github.com/repos/\(AppInfo.repo)/releases?per_page=20")!)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let releases = try? JSONDecoder().decode([Release].self, from: data) else { return }
        let mac = releases.filter { !$0.draft && !$0.prerelease && $0.tag_name.hasPrefix("mac-v") }
        guard let best = mac.max(by: { Self.less(String($0.tag_name.dropFirst(5)), String($1.tag_name.dropFirst(5))) }),
              let url = URL(string: best.html_url) else { newer = nil; return }
        let v = String(best.tag_name.dropFirst(5))
        newer = Self.less(AppInfo.version, v) ? (v, url) : nil
    }

    static func less(_ a: String, _ b: String) -> Bool {
        let x = a.split(separator: ".").map { Int($0) ?? 0 }, y = b.split(separator: ".").map { Int($0) ?? 0 }
        for i in 0..<max(x.count, y.count) {
            let p = i < x.count ? x[i] : 0, q = i < y.count ? y[i] : 0
            if p != q { return p < q }
        }
        return false
    }
}

/// Earlier Mac builds ran in the App Sandbox, which kept data in ~/Library/Containers/<bundle id>.
/// Copy that data and those settings over once, so nothing is lost.
enum SandboxMigration {
    static func run() {
        let d = UserDefaults.standard
        guard !d.bool(forKey: "migratedFromSandbox"), let bid = Bundle.main.bundleIdentifier else { return }
        d.set(true, forKey: "migratedFromSandbox")
        let fm = FileManager.default
        let home = fm.homeDirectoryForCurrentUser
        let container = home.appendingPathComponent("Library/Containers/\(bid)/Data/Library")
        let oldData = container.appendingPathComponent("Application Support/GermanFlashcards")
        let newData = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("GermanFlashcards")
        if let files = try? fm.contentsOfDirectory(at: oldData, includingPropertiesForKeys: nil), !files.isEmpty {
            try? fm.createDirectory(at: newData, withIntermediateDirectories: true)
            for f in files {
                let dest = newData.appendingPathComponent(f.lastPathComponent)
                try? fm.removeItem(at: dest)
                try? fm.copyItem(at: f, to: dest)
            }
        }
        let prefs = container.appendingPathComponent("Preferences/\(bid).plist")
        if let dict = NSDictionary(contentsOf: prefs) as? [String: Any] {
            for (k, v) in dict where d.object(forKey: k) == nil && !k.hasPrefix("NS") && !k.hasPrefix("Apple") { d.set(v, forKey: k) }
        }
    }
}
#endif
