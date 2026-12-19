import Foundation

/// Reads every tab of a (private) spreadsheet through the Google Sheets API, signed in as the user.
public enum SheetsAPI {
    /// Every tab with its cells, or only the tabs named in `tabs`.
    public static func fetch(spreadsheetID: String, accessToken: String, tabs: [String]? = nil) async throws -> [XLSXSheet] {
        var c = URLComponents(string: "https://sheets.googleapis.com/v4/spreadsheets/\(spreadsheetID)")!
        c.queryItems = [
            URLQueryItem(name: "includeGridData", value: "true"),
            URLQueryItem(name: "fields", value: "sheets(properties(title,hidden),data(startRow,startColumn,rowData(values(formattedValue))))"),
        ] + (tabs ?? []).map { URLQueryItem(name: "ranges", value: quoted($0)) }
        return try parse(try await get(c.url!, accessToken))
    }

    /// Tab names (and whether they're hidden), without the cells.
    public static func tabs(spreadsheetID: String, accessToken: String) async throws -> [(title: String, hidden: Bool)] {
        var c = URLComponents(string: "https://sheets.googleapis.com/v4/spreadsheets/\(spreadsheetID)")!
        c.queryItems = [URLQueryItem(name: "fields", value: "sheets(properties(title,hidden))")]
        return try parse(try await get(c.url!, accessToken)).map { ($0.name, $0.hidden) }
    }

    /// The cell values of one tab (formatted, as shown in the sheet).
    public static func values(spreadsheetID: String, tab: String, accessToken: String) async throws -> [[String]] {
        let url = URL(string: "https://sheets.googleapis.com/v4/spreadsheets/\(spreadsheetID)/values/\(pathEscaped(quoted(tab)))")!
        struct R: Decodable { var values: [[String]]? }
        return try JSONDecoder().decode(R.self, from: try await get(url, accessToken)).values ?? []
    }

    /// Writes single cells, e.g. [("'Tab'!C5", "to be afraid of")]. Values are stored as typed (no number/date guessing).
    public static func write(spreadsheetID: String, cells: [(range: String, value: String)], accessToken: String) async throws {
        guard !cells.isEmpty else { return }
        var req = URLRequest(url: URL(string: "https://sheets.googleapis.com/v4/spreadsheets/\(spreadsheetID)/values:batchUpdate")!)
        req.httpMethod = "POST"
        req.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: Any] = ["valueInputOption": "RAW",
                                   "data": cells.map { ["range": $0.range, "values": [[$0.value]]] }]
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        req.timeoutInterval = 30
        let (data, resp) = try await URLSession.shared.data(for: req)
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else { throw APIError(status: status, body: data, writing: true) }
    }

    /// 'Tab name' with quotes doubled, as A1 notation wants.
    public static func quoted(_ tab: String) -> String { "'" + tab.replacingOccurrences(of: "'", with: "''") + "'" }

    /// Column letter for a 0-based index: 0 → A, 26 → AA.
    public static func column(_ i: Int) -> String {
        var n = i + 1, s = ""
        while n > 0 { let r = (n - 1) % 26; s = String(UnicodeScalar(65 + r)!) + s; n = (n - 1) / 26 }
        return s
    }

    static func pathEscaped(_ s: String) -> String {
        s.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? s
    }

    static func get(_ url: URL, _ token: String) async throws -> Data {
        var req = URLRequest(url: url)
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.timeoutInterval = 60
        let (data, resp) = try await URLSession.shared.data(for: req)
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else { throw APIError(status: status, body: data) }
        return data
    }

    public static func parse(_ data: Data) throws -> [XLSXSheet] {
        struct Root: Decodable { var sheets: [Sheet]? }
        struct Sheet: Decodable { var properties: Props; var data: [Grid]? }
        struct Props: Decodable { var title: String; var hidden: Bool? }
        struct Grid: Decodable { var startRow: Int?; var startColumn: Int?; var rowData: [Row]? }
        struct Row: Decodable { var values: [Cell]? }
        struct Cell: Decodable { var formattedValue: String? }

        let root = try JSONDecoder().decode(Root.self, from: data)
        return (root.sheets ?? []).map { s in
            var rows: [[String]] = []
            if let g = s.data?.first {
                rows = Array(repeating: [], count: g.startRow ?? 0)
                let pad = Array(repeating: "", count: g.startColumn ?? 0)
                for r in g.rowData ?? [] {
                    rows.append(pad + (r.values ?? []).map { $0.formattedValue ?? "" })
                }
            }
            return XLSXSheet(name: s.properties.title, hidden: s.properties.hidden ?? false, rows: rows)
        }
    }

    public struct APIError: Error, LocalizedError {
        public var status: Int
        public var body: Data
        public var writing = false
        public init(status: Int, body: Data, writing: Bool = false) { self.status = status; self.body = body; self.writing = writing }
        /// Google refused because the sign-in only allows reading.
        public var needsEditPermission: Bool {
            guard status == 403 else { return false }
            let msg = String(decoding: body, as: UTF8.self).lowercased()
            return msg.contains("insufficient") || msg.contains("scope")
        }
        public var errorDescription: String? {
            if writing && needsEditPermission {
                return "Your Google sign-in only allows reading. Sign out and sign in again in Settings, and allow KarteiKarte to edit your spreadsheets."
            }
            let msg = (try? JSONSerialization.jsonObject(with: body) as? [String: Any])
                .flatMap { $0["error"] as? [String: Any] }?["message"] as? String
            switch status {
            case 401: return "Your Google sign-in has expired. Sign in again in Settings."
            case 403:
                if let msg, msg.localizedCaseInsensitiveContains("has not been used") || msg.localizedCaseInsensitiveContains("disabled") {
                    return "The Google Sheets API isn't turned on for your Google Cloud project. Enable it, then sync again."
                }
                if let msg, msg.localizedCaseInsensitiveContains("insufficient") || msg.localizedCaseInsensitiveContains("scope") {
                    return "Google didn't give the app access to your spreadsheets. Sign out, sign in again, and tick the box that allows access to your Google Sheets."
                }
                if let msg, msg.localizedCaseInsensitiveContains("permission") {
                    return "Your Google account can't open this sheet. Sign in with the account that owns it. (Google: \(msg))"
                }
                return "Google refused access (403)" + (msg.map { ": \($0)" } ?? ".")
            case 404: return "Google can't find that spreadsheet. Check the link in Settings."
            default: return "Google Sheets error \(status)" + (msg.map { ": \($0)" } ?? ".")
            }
        }
    }
}
