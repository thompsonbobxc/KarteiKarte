// Minimal .xlsx reader (port of Sources/Core/XLSXReader.swift): the text of every sheet in a workbook
// exported from Google Sheets. Runs in the main process and in the tests (needs node's zlib).
'use strict';
const zlib = require('zlib');

const NOT_ZIP = "The downloaded file isn't a spreadsheet. Is the sheet shared as \u201CAnyone with the link can view\u201D?";

function unzip(buf) {
  if (buf.length <= 22 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error(NOT_ZIP);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error(NOT_ZIP);
  const entries = {};
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), comp = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    const offset = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    entries[name] = { offset, method, comp, size };
    p += 46 + nameLen + extraLen + commentLen;
  }
  return (name) => {
    const e = entries[name];
    if (!e) return null;
    const raw = buf.slice(e.offset, e.offset + e.comp);
    if (e.method === 0) return raw.toString('utf8');
    if (e.method !== 8) throw new Error(`Couldn't decompress ${name}.`);
    return zlib.inflateRawSync(raw).toString('utf8');
  };
}

const unescapeXML = (s) => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (m, e) =>
  e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'amp' ? '&' : e === 'quot' ? '"' : e === 'apos' ? "'"
    : String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));

function attrs(tag) {
  const a = {};
  for (const m of tag.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)) a[m[1]] = unescapeXML(m[2]);
  return a;
}

/** Text of every <t> inside each <si>. */
function sharedStrings(xml) {
  if (!xml) return [];
  const out = [];
  for (const si of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    let s = '';
    for (const t of si[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) s += unescapeXML(t[1]);
    out.push(s);
  }
  return out;
}

function position(ref) {
  let col = 0, digits = '';
  for (const ch of ref) { const a = ch.charCodeAt(0); if (a >= 65 && a <= 90) col = col * 26 + (a - 64); else digits += ch; }
  return [(parseInt(digits, 10) || 0) - 1, col - 1];
}

function sheetRows(xml, shared) {
  const rows = [];
  for (const m of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const a = attrs(m[1]);
    const inner = m[2] || '';
    let text = '';
    for (const t of inner.matchAll(/<(v|t)\b[^>]*>([\s\S]*?)<\/\1>/g)) text += unescapeXML(t[2]);
    let value = text;
    const type = a.t || '';
    if (type === 's') { const i = parseInt(text, 10); if (!isNaN(i) && i < shared.length) value = shared[i]; }
    if (type === 'b') value = text === '1' ? 'TRUE' : 'FALSE';
    const [r, c] = position(a.r || '');
    if (r < 0 || c < 0) continue;
    while (rows.length <= r) rows.push([]);
    while (rows[r].length <= c) rows[r].push('');
    rows[r][c] = value;
  }
  return rows;
}

/** Buffer → [{ name, hidden, rows }] */
function readXLSX(buf) {
  const entry = unzip(buf);
  const shared = sharedStrings(entry('xl/sharedStrings.xml'));
  const wb = entry('xl/workbook.xml');
  if (wb == null) throw new Error('Spreadsheet is missing workbook.xml.');
  const relsXML = entry('xl/_rels/workbook.xml.rels') || '';
  const rels = {};
  for (const m of relsXML.matchAll(/<Relationship\b([^>]*)\/?>/g)) { const a = attrs(m[1]); if (a.Id && a.Target) rels[a.Id] = a.Target; }
  const out = [];
  for (const m of wb.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const a = attrs(m[1]);
    if (a.name == null) continue;
    const rid = a['r:id'] || (Object.entries(a).find(([k]) => k.endsWith(':id')) || [])[1] || '';
    let target = rels[rid];
    if (!target) continue;
    target = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
    const sd = entry(target);
    if (sd == null) continue;
    out.push({ name: a.name, hidden: (a.state || 'visible') !== 'visible', rows: sheetRows(sd, shared) });
  }
  return out;
}

module.exports = { readXLSX, NOT_ZIP };
