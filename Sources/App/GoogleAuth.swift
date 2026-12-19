import AuthenticationServices
import CryptoKit
import Foundation
import Security
#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// "Sign in with Google" for native apps: OAuth 2.0 authorization code + PKCE in the system browser sheet.
/// Asks only for read-only access to Google Sheets. The refresh token is kept in the Keychain.
@MainActor
final class GoogleAuth: NSObject, ObservableObject, ASWebAuthenticationPresentationContextProviding {
    /// Set GOOGLE_CLIENT_ID in Support/Google.xcconfig (an "iOS" OAuth client from Google Cloud Console).
    static let clientID: String = {
        let v = (Bundle.main.object(forInfoDictionaryKey: "GoogleClientID") as? String ?? "").trimmingCharacters(in: .whitespaces)
        return v.hasSuffix(".apps.googleusercontent.com") ? v : ""
    }()
    static let scopes = "openid email https://www.googleapis.com/auth/spreadsheets"

    @Published private(set) var email: String?
    @Published private(set) var signingIn = false
    /// False when the saved sign-in only allows reading (signed in before editing existed, or the box was unticked).
    var canEdit: Bool {
        guard let g = Keychain.read("scope") else { return false }
        return g.split(separator: " ").contains("https://www.googleapis.com/auth/spreadsheets")
    }

    private var accessToken: String?
    private var expiry: Date = .distantPast
    private var session: ASWebAuthenticationSession?

    var isConfigured: Bool { !Self.clientID.isEmpty }
    var isSignedIn: Bool { Keychain.read("refreshToken") != nil }

    /// com.googleusercontent.apps.<id>  (Google's reversed client ID, used as the redirect scheme)
    private var scheme: String {
        Self.clientID.components(separatedBy: ".").reversed().joined(separator: ".")
    }
    private var redirectURI: String { "\(scheme):/oauth2redirect" }

    override init() {
        super.init()
        email = Keychain.read("email")
    }

    // MARK: Sign in / out

    func signIn() async throws {
        guard isConfigured else { throw AuthError.notConfigured }
        signingIn = true
        defer { signingIn = false }

        let verifier = Self.randomURLSafe(48)
        let challenge = Self.base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
        let state = Self.randomURLSafe(16)
        var c = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        c.queryItems = [
            .init(name: "client_id", value: Self.clientID),
            .init(name: "redirect_uri", value: redirectURI),
            .init(name: "response_type", value: "code"),
            .init(name: "scope", value: Self.scopes),
            .init(name: "code_challenge", value: challenge),
            .init(name: "code_challenge_method", value: "S256"),
            .init(name: "state", value: state),
            .init(name: "prompt", value: "consent"),
        ]

        let callback: URL = try await withCheckedThrowingContinuation { cont in
            let s = ASWebAuthenticationSession(url: c.url!, callbackURLScheme: scheme) { url, error in
                if let url { cont.resume(returning: url) }
                else if let e = error as? ASWebAuthenticationSessionError, e.code == .canceledLogin { cont.resume(throwing: AuthError.cancelled) }
                else { cont.resume(throwing: error ?? AuthError.failed("No response from Google.")) }
            }
            s.presentationContextProvider = self
            s.prefersEphemeralWebBrowserSession = false
            session = s
            if !s.start() { cont.resume(throwing: AuthError.failed("Couldn't open the Google sign-in window.")) }
        }
        session = nil

        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func q(_ n: String) -> String? { items.first { $0.name == n }?.value }
        if let err = q("error") { throw AuthError.failed("Google said: \(err)") }
        guard q("state") == state, let code = q("code") else { throw AuthError.failed("Google's reply didn't match the request.") }

        let tokens = try await tokenRequest([
            "client_id": Self.clientID, "code": code, "code_verifier": verifier,
            "grant_type": "authorization_code", "redirect_uri": redirectURI,
        ])
        guard let refresh = tokens.refresh_token else { throw AuthError.failed("Google didn't return a refresh token.") }
        // Google lets people untick individual permissions on the consent screen.
        if let granted = tokens.scope, !granted.contains("spreadsheets") {
            throw AuthError.failed("Spreadsheet access wasn't allowed. Sign in again and tick the box for access to your Google Sheets.")
        }
        Keychain.write("refreshToken", refresh)
        Keychain.write("scope", tokens.scope ?? Self.scopes)
        store(tokens)
        if let idt = tokens.id_token, let mail = Self.email(fromIDToken: idt) {
            email = mail
            Keychain.write("email", mail)
        }
        objectWillChange.send()
    }

    func signOut() {
        if let t = Keychain.read("refreshToken") {
            var r = URLRequest(url: URL(string: "https://oauth2.googleapis.com/revoke?token=\(t)")!)
            r.httpMethod = "POST"
            URLSession.shared.dataTask(with: r).resume()
        }
        Keychain.delete("refreshToken")
        Keychain.delete("email")
        Keychain.delete("scope")
        accessToken = nil
        expiry = .distantPast
        email = nil
        objectWillChange.send()
    }

    /// A valid access token, refreshing it if needed; nil when not signed in.
    func validAccessToken() async throws -> String? {
        guard isConfigured, let refresh = Keychain.read("refreshToken") else { return nil }
        if let t = accessToken, expiry > Date().addingTimeInterval(60) { return t }
        do {
            let tokens = try await tokenRequest(["client_id": Self.clientID, "refresh_token": refresh, "grant_type": "refresh_token"])
            store(tokens)
            if let s = tokens.scope { Keychain.write("scope", s) }
            return tokens.access_token
        } catch AuthError.revoked {
            Keychain.delete("refreshToken")
            objectWillChange.send()
            throw AuthError.revoked
        }
    }

    // MARK: Plumbing

    private struct Tokens: Decodable {
        var access_token: String
        var expires_in: Double?
        var refresh_token: String?
        var id_token: String?
        var scope: String?
    }

    private func store(_ t: Tokens) {
        accessToken = t.access_token
        expiry = Date().addingTimeInterval(t.expires_in ?? 3000)
    }

    private func tokenRequest(_ form: [String: String]) async throws -> Tokens {
        var r = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        r.httpMethod = "POST"
        r.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        r.httpBody = form.map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")" }
            .joined(separator: "&").data(using: .utf8)
        let (data, resp) = try await URLSession.shared.data(for: r)
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if status != 200 {
            let err = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            if err == "invalid_grant" { throw AuthError.revoked }
            throw AuthError.failed("Google sign-in error \(status)\(err.map { ": \($0)" } ?? "").")
        }
        return try JSONDecoder().decode(Tokens.self, from: data)
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        #if os(iOS)
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.flatMap(\.windows).first { $0.isKeyWindow } ?? scenes.first?.windows.first ?? ASPresentationAnchor()
        #else
        return NSApplication.shared.keyWindow ?? NSApplication.shared.windows.first ?? ASPresentationAnchor()
        #endif
    }

    static func randomURLSafe(_ bytes: Int) -> String {
        var b = [UInt8](repeating: 0, count: bytes)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes, &b)
        return base64URL(Data(b))
    }

    static func base64URL(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static func email(fromIDToken t: String) -> String? {
        let parts = t.split(separator: ".")
        guard parts.count > 1 else { return nil }
        var s = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while s.count % 4 != 0 { s += "=" }
        guard let d = Data(base64Encoded: s), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return nil }
        return o["email"] as? String
    }

    enum AuthError: Error, LocalizedError {
        case notConfigured, cancelled, revoked, failed(String)
        var errorDescription: String? {
            switch self {
            case .notConfigured: "Google sign-in isn't set up in this build (GOOGLE_CLIENT_ID in Support/Google.xcconfig)."
            case .cancelled: "Sign-in cancelled."
            case .revoked: "Google access was removed or expired. Sign in again in Settings."
            case .failed(let m): m
            }
        }
    }
}

/// Tiny Keychain wrapper for this app's own secrets.
enum Keychain {
    static let service = "GermanFlashcards.google"

    static func read(_ key: String) -> String? {
        var out: CFTypeRef?
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: key, kSecReturnData as String: true]
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }

    static func write(_ key: String, _ value: String) {
        delete(key)
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: key, kSecValueData as String: Data(value.utf8),
                                kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock]
        SecItemAdd(q as CFDictionary, nil)
    }

    static func delete(_ key: String) {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: key]
        SecItemDelete(q as CFDictionary)
    }
}
