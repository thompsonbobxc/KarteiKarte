import Foundation
import Compression

/// Minimal, dependency-free .xlsx reader: enough to read the text of every sheet
/// in a workbook exported from Google Sheets.
public struct XLSXSheet: Sendable {
    public var name: String
    public var hidden: Bool
    /// rows[r][c], empty strings for blank cells.
    public var rows: [[String]]
    public init(name: String, hidden: Bool, rows: [[String]]) { self.name = name; self.hidden = hidden; self.rows = rows }
}

public enum XLSXError: Error, LocalizedError {
    case notZip, missing(String), badEntry(String)
    public var errorDescription: String? {
        switch self {
        case .notZip: "The downloaded file isn't a spreadsheet. Is the sheet shared as \u{201C}Anyone with the link can view\u{201D}?"
        case .missing(let p): "Spreadsheet is missing \(p)."
        case .badEntry(let p): "Couldn't decompress \(p)."
        }
    }
}

public enum XLSXReader {
    public static func read(_ data: Data) throws -> [XLSXSheet] {
        let zip = try Zip(data)
        let shared = try zip.entry("xl/sharedStrings.xml").map { SharedStringsParser.parse($0) } ?? []
        guard let wbData = try zip.entry("xl/workbook.xml") else { throw XLSXError.missing("workbook.xml") }
        let rels = try zip.entry("xl/_rels/workbook.xml.rels").map { RelsParser.parse($0) } ?? [:]
        var out: [XLSXSheet] = []
        for s in WorkbookParser.parse(wbData) {
            guard var target = rels[s.rid] else { continue }
            if target.hasPrefix("/") { target.removeFirst() } else { target = "xl/" + target }
            guard let sd = try zip.entry(target) else { continue }
            out.append(XLSXSheet(name: s.name, hidden: s.hidden, rows: SheetParser.parse(sd, shared: shared)))
        }
        return out
    }
}

// MARK: - ZIP

struct Zip {
    struct Entry { let offset: Int; let method: UInt16; let compSize: Int; let size: Int }
    let data: Data
    var entries: [String: Entry] = [:]

    init(_ data: Data) throws {
        self.data = data
        let bytes = [UInt8](data)
        guard bytes.count > 22, bytes[0] == 0x50, bytes[1] == 0x4B else { throw XLSXError.notZip }
        // Find end-of-central-directory record.
        var eocd = -1
        var i = bytes.count - 22
        while i >= max(0, bytes.count - 65_557) {
            if bytes[i] == 0x50, bytes[i + 1] == 0x4B, bytes[i + 2] == 0x05, bytes[i + 3] == 0x06 { eocd = i; break }
            i -= 1
        }
        guard eocd >= 0 else { throw XLSXError.notZip }
        func u16(_ o: Int) -> Int { Int(bytes[o]) | Int(bytes[o + 1]) << 8 }
        func u32(_ o: Int) -> Int { u16(o) | u16(o + 2) << 16 }
        let count = u16(eocd + 10)
        var p = u32(eocd + 16)
        for _ in 0..<count {
            guard p + 46 <= bytes.count, u32(p) == 0x02014B50 else { break }
            let method = UInt16(u16(p + 10))
            let comp = u32(p + 20), size = u32(p + 24)
            let nameLen = u16(p + 28), extraLen = u16(p + 30), commentLen = u16(p + 32)
            let local = u32(p + 42)
            let name = String(decoding: bytes[(p + 46)..<(p + 46 + nameLen)], as: UTF8.self)
            // Data starts after the local header, whose name/extra lengths can differ.
            let lName = u16(local + 26), lExtra = u16(local + 28)
            entries[name] = Entry(offset: local + 30 + lName + lExtra, method: method, compSize: comp, size: size)
            p += 46 + nameLen + extraLen + commentLen
        }
    }

    func entry(_ name: String) throws -> Data? {
        guard let e = entries[name] else { return nil }
        let raw = data.subdata(in: (data.startIndex + e.offset)..<(data.startIndex + e.offset + e.compSize))
        if e.method == 0 { return raw }
        guard e.method == 8 else { throw XLSXError.badEntry(name) }
        var out = Data(count: e.size)
        let written = out.withUnsafeMutableBytes { dst in
            raw.withUnsafeBytes { src in
                compression_decode_buffer(dst.bindMemory(to: UInt8.self).baseAddress!, e.size,
                                          src.bindMemory(to: UInt8.self).baseAddress!, e.compSize,
                                          nil, COMPRESSION_ZLIB)
            }
        }
        guard written == e.size else { throw XLSXError.badEntry(name) }
        return out
    }
}

// MARK: - XML parsers

private final class SharedStringsParser: NSObject, XMLParserDelegate {
    var strings: [String] = []
    var current = ""
    var inT = false
    static func parse(_ d: Data) -> [String] {
        let p = SharedStringsParser(); let x = XMLParser(data: d); x.delegate = p; x.parse(); return p.strings
    }
    func parser(_ parser: XMLParser, didStartElement e: String, namespaceURI: String?, qualifiedName: String?, attributes: [String: String] = [:]) {
        if e == "si" { current = "" } else if e == "t" { inT = true }
    }
    func parser(_ parser: XMLParser, foundCharacters s: String) { if inT { current += s } }
    func parser(_ parser: XMLParser, didEndElement e: String, namespaceURI: String?, qualifiedName: String?) {
        if e == "t" { inT = false } else if e == "si" { strings.append(current) }
    }
}

private final class WorkbookParser: NSObject, XMLParserDelegate {
    struct S { let name: String; let rid: String; let hidden: Bool }
    var sheets: [S] = []
    static func parse(_ d: Data) -> [S] {
        let p = WorkbookParser(); let x = XMLParser(data: d); x.delegate = p; x.parse(); return p.sheets
    }
    func parser(_ parser: XMLParser, didStartElement e: String, namespaceURI: String?, qualifiedName: String?, attributes a: [String: String] = [:]) {
        guard e == "sheet", let n = a["name"] else { return }
        let rid = a["r:id"] ?? a.first(where: { $0.key.hasSuffix(":id") })?.value ?? ""
        sheets.append(S(name: n, rid: rid, hidden: (a["state"] ?? "visible") != "visible"))
    }
}

private final class RelsParser: NSObject, XMLParserDelegate {
    var map: [String: String] = [:]
    static func parse(_ d: Data) -> [String: String] {
        let p = RelsParser(); let x = XMLParser(data: d); x.delegate = p; x.parse(); return p.map
    }
    func parser(_ parser: XMLParser, didStartElement e: String, namespaceURI: String?, qualifiedName: String?, attributes a: [String: String] = [:]) {
        if e == "Relationship", let id = a["Id"], let t = a["Target"] { map[id] = t }
    }
}

private final class SheetParser: NSObject, XMLParserDelegate {
    let shared: [String]
    var rows: [[String]] = []
    var cellRef = "", cellType = "", text = "", collecting = false
    init(shared: [String]) { self.shared = shared }

    static func parse(_ d: Data, shared: [String]) -> [[String]] {
        let p = SheetParser(shared: shared); let x = XMLParser(data: d); x.delegate = p; x.parse(); return p.rows
    }
    func parser(_ parser: XMLParser, didStartElement e: String, namespaceURI: String?, qualifiedName: String?, attributes a: [String: String] = [:]) {
        switch e {
        case "c": cellRef = a["r"] ?? ""; cellType = a["t"] ?? ""; text = ""
        case "v", "t": collecting = true
        default: break
        }
    }
    func parser(_ parser: XMLParser, foundCharacters s: String) { if collecting { text += s } }
    func parser(_ parser: XMLParser, didEndElement e: String, namespaceURI: String?, qualifiedName: String?) {
        switch e {
        case "v", "t": collecting = false
        case "c":
            var value = text
            if cellType == "s", let i = Int(text), i < shared.count { value = shared[i] }
            if cellType == "b" { value = text == "1" ? "TRUE" : "FALSE" }
            let (r, c) = Self.position(cellRef)
            guard r >= 0, c >= 0 else { return }
            while rows.count <= r { rows.append([]) }
            while rows[r].count <= c { rows[r].append("") }
            rows[r][c] = value
        default: break
        }
    }
    /// "B12" -> (11, 1)
    static func position(_ ref: String) -> (Int, Int) {
        var col = 0, digits = ""
        for ch in ref {
            if let a = ch.asciiValue, a >= 65, a <= 90 { col = col * 26 + Int(a - 64) } else { digits.append(ch) }
        }
        return ((Int(digits) ?? 0) - 1, col - 1)
    }
}
