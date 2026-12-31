// Checks that the JavaScript port gives exactly what the Mac app's Swift core gives, on the same inputs:
// sheet import, every verb table (rule-based and refined with Wiktionary), FSRS scheduling, and that the Mac can read
// the progress.json Windows writes. Needs macOS with Swift. Every verb in your synced library is checked when the
// Mac app's library is found (~/Library/Application Support/GermanFlashcards/library.json).
//   node test/parity.test.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const KK = require('../src/core.js');
const F = require('./fixtures.js');

const ROOT = path.join(__dirname, '..', '..');
const CACHE = path.join(os.homedir(), 'Library', 'Caches', 'KarteiKarte-win');
const MAC_DATA = process.env.KK_MAC_DATA || path.join(os.homedir(), 'Library', 'Application Support', 'GermanFlashcards');
let fails = 0, checks = 0;
const sortKeys = (o) => (Array.isArray(o) ? o.map(sortKeys) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, sortKeys(o[k])])) : o);
const eq = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
const tablesJSON = (ts) => ts.map((t) => ({ name: t.name, english: t.english, rows: t.rows.map((r) => [r.pronoun, r.form, r.english]) }));
function check(name, got, want) {
  checks++;
  if (eq(got, want)) return true;
  fails++;
  console.log('FAIL ' + name + '\n   js:    ' + JSON.stringify(got) + '\n   swift: ' + JSON.stringify(want));
  return false;
}
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));

if (process.platform !== 'darwin') { console.log('Parity test skipped: needs macOS with Swift.'); process.exit(0); }

// Build the Swift dumper from the Mac app's own Sources/Core (rebuilt when any of those files change).
fs.mkdirSync(CACHE, { recursive: true });
const bin = path.join(CACHE, 'kk-swift-dump');
const sources = fs.readdirSync(path.join(ROOT, 'Sources', 'Core')).filter((f) => f.endsWith('.swift')).map((f) => path.join(ROOT, 'Sources', 'Core', f))
  .concat(path.join(__dirname, 'swift', 'main.swift'));
const newest = Math.max(...sources.map((f) => fs.statSync(f).mtimeMs));
if (!fs.existsSync(bin) || fs.statSync(bin).mtimeMs < newest) {
  console.log('Building the Swift core…');
  execFileSync('swiftc', ['-O', ...sources, '-o', bin], { stdio: 'inherit' });
}

// A progress.json written the way Windows writes it, with dates the Mac must parse.
const store0 = KK.progressFromJSON(null);
const fsrs = new KK.FSRS({ enableFuzz: false });
let c = KK.newCard();
c = fsrs.schedule(c, 3, Date.parse('2026-12-01T10:00:00.250Z'));
store0.cards['die frage|de2en'] = c;
store0.cards['sprechen|tense:Präteritum'] = fsrs.schedule(KK.newCard(), 1, Date.parse('2026-12-02T10:00:00Z'));
store0.cards['der notfall|en2de'] = KK.newCard();
store0.updatedAt = Date.parse('2026-12-02T10:00:00Z');
const progressJSON = JSON.stringify(KK.progressToJSON(store0));

const libraryPath = path.join(MAC_DATA, 'library.json');
const haveLibrary = fs.existsSync(libraryPath);
// Wiktionary: the Mac app's cache if it has one, else the pages test/fetch-wiktionary.js saved (parsed by the JS port;
// the parsing itself is compared below on the raw pages).
const rawPages = (() => { try { return JSON.parse(fs.readFileSync(path.join(CACHE, 'wikitext.json'), 'utf8')); } catch (e) { return {}; } })();
let wiktionaryPath = path.join(MAC_DATA, 'wiktionary.json');
if (!fs.existsSync(wiktionaryPath) && Object.keys(rawPages).length) {
  const parsed = {};
  for (const [k, v] of Object.entries(rawPages)) parsed[k] = KK.parseWiktionary(v);
  wiktionaryPath = path.join(CACHE, 'wiktionary-parsed.json');
  fs.writeFileSync(wiktionaryPath, JSON.stringify(parsed));
}
// Shared folder: Windows writes first (with a word it has just reset), then the Mac's ProgressSync merges its own file in.
const syncFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'KarteiKarteParity-'));
const at = (s) => Date.parse(s);
const reviewed = (when, reps) => Object.assign(KK.newCard(), { phase: 'review', stability: 5.5, difficulty: 4.25, due: at(when) + 5 * 86400000, lastReview: at(when), introduced: at(when), reps });
const winProgress = { cards: { 'reset|de2en': Object.assign(KK.newCard(), { lastReview: at('2026-12-20T10:00:00.900Z') }),
  'both|de2en': reviewed('2026-12-10T10:00:00Z', 2), 'win|de2en': reviewed('2026-12-11T10:00:00Z', 3) }, updatedAt: at('2026-12-20T10:00:00Z') };
const macProgress = { cards: { 'reset|de2en': reviewed('2026-12-19T10:00:00Z', 9), 'both|de2en': reviewed('2026-12-12T10:00:00Z', 4),
  'mac|en2de': reviewed('2026-12-13T10:00:00Z', 5) }, updatedAt: at('2026-12-19T10:00:00Z') };
fs.writeFileSync(path.join(syncFolder, 'progress.json'), JSON.stringify(KK.progressToJSON(winProgress)));

const input = {
  opposites: F.opposites, english: F.englishVerbs, syncFolder, macProgress: JSON.stringify(KK.progressToJSON(macProgress)),
  sheets: F.paritySheets, spreadsheetID: 'MAIN', extra: F.extra, wikitext: F.wikitext.concat(Object.values(rawPages)),
  library: haveLibrary ? libraryPath : null, wiktionary: wiktionaryPath,
  verbs: F.verbRows, progress: progressJSON,
  fsrsPaths: [[3, 3, 3, 3, 3, 3, 3, 1, 3, 3], [1, 1, 3, 3, 4, 2, 2, 1, 1, 3], [4, 4, 4, 2, 1, 2, 3, 4], [2, 2, 2, 3, 3, 2, 1, 2, 3], [3, 1, 3, 3, 3, 4, 1, 4]],
  fsrsGaps: [0, 3600, 86400 * 3, 600, 86400 * 30, 120],
};
const inFile = path.join(CACHE, 'parity-in.json'), outFile = path.join(CACHE, 'parity-out.json');
fs.writeFileSync(inFile, JSON.stringify(input));
execFileSync(bin, [inFile, outFile], { stdio: 'inherit' });
const swift = JSON.parse(fs.readFileSync(outFile, 'utf8'));

// 1. Sheet import
const lib = KK.libraryFrom(F.paritySheets, 'MAIN', F.extra);
const norm = (it) => KK.libraryToJSON({ items: [it], chapters: [] }).items[0];
check('chapters', lib.chapters, swift.chapters);
check('levels', KK.levels(lib), swift.levels);
check('item count', lib.items.length, swift.library.length);
lib.items.forEach((it, i) => check('item ' + it.german, norm(it), swift.library[i]));

// 2. Verbs
const strip = (p) => { const o = {}; for (const [k, v] of Object.entries(p)) if (v != null) o[k] = v; return o; };
const libItems = haveLibrary ? KK.libraryFromJSON(JSON.parse(fs.readFileSync(libraryPath, 'utf8'))).items.filter((i) => i.type === KK.TYPE.verb) : [];
const wiki = (() => { try { return JSON.parse(fs.readFileSync(input.wiktionary, 'utf8')); } catch (e) { return {}; } })();
const verbs = F.verbRows.map((r) => KK.libraryFromJSON({ items: [r] }).items[0]).concat(libItems);
check('verb count', verbs.length, swift.verbs.length);
let forms = 0, withEnglish = 0;
let tables = 0, refined = 0, noParts = 0;
verbs.forEach((item, i) => {
  const s = swift.verbs[i];
  const p = KK.verbParts(item);
  if (!check(`parts exist: ${item.german} | ${item.forms}`, !!p, !!s.rule) || !p) { if (!p) noParts++; return; }
  check(`parts: ${item.german}`, strip(p), s.rule.parts);
  if (check(`tenses: ${item.german}`, tablesJSON(KK.tenses(p, item.english)), s.rule.tenses)) tables++;
  check(`heading: ${item.german}`, KK.fullInfinitive(p), s.rule.heading);
  for (const t of KK.tenses(p, item.english)) for (const r of t.rows) { forms++; if (r.english) withEnglish++; }
  const w = wiki[p.infinitive];
  if (check(`has wiktionary: ${item.german}`, !!w, !!s.wiki) && w) {
    const q = KK.refine(JSON.parse(JSON.stringify(p)), w);
    check(`refined parts: ${item.german}`, strip(q), s.wiki.parts);
    if (check(`refined tenses: ${item.german}`, tablesJSON(KK.tenses(q, item.english)), s.wiki.tenses)) refined++;
  }
});
let parsedPages = 0;
input.wikitext.forEach((t, i) => { if (check('wiktionary parse ' + i, KK.parseWiktionary(t), swift.wiktionary[i])) parsedPages++; });

F.opposites.forEach((c, i) => check(`related words: ${JSON.stringify(c)}`, KK.parseRelated(c), swift.opposites[i]));
const NAMES = KK.TENSES.slice(0, 10).map((t) => t.name).concat('x');
F.englishVerbs.forEach(([tr, de, slot], i) => {
  const v = KK.EnglishVerb.from(tr, de, slot === 'slot');
  check(`English forms: ${tr} (${de})`, v ? NAMES.flatMap((n) => [0, 1, 2, 3, 4, 5, 6].map((k) => v.form(n, k))).concat([0, 1, 2].map((k) => v.command(k))) : [], swift.englishForms[i]);
});

// 3. FSRS
input.fsrsPaths.forEach((pathR, pi) => {
  let card = KK.newCard(), now = 1800000000 * 1000;
  pathR.forEach((g, i) => {
    const want = swift.fsrs[pi][i];
    if (i > 0) now = card.due + input.fsrsGaps[i % input.fsrsGaps.length] * 1000;
    const preview = fsrs.previewIntervals(card, now);
    card = fsrs.schedule(card, g, now);
    const ok = card.phase === want.phase && near(card.stability, want.stability) && near(card.difficulty, want.difficulty)
      && Math.abs(card.due / 1000 - want.due) < 1e-3 && card.step === want.step && card.reps === want.reps && card.lapses === want.lapses;
    checks++;
    if (!ok) { fails++; console.log(`FAIL fsrs path ${pi} step ${i}`, JSON.stringify({ phase: card.phase, s: card.stability, d: card.difficulty, due: card.due / 1000, step: card.step }), JSON.stringify(want)); }
    check(`fsrs preview ${pi}/${i}`, KK.RATINGS.map((r) => preview[r]), want.preview);
  });
});
check('interval labels', [30, 59, 61, 3599, 3600, 7200, 86399, 86400, 86400 * 29.4, 86400 * 45, 86400 * 400].map(KK.FSRS.format), swift.format);

// 4. The Mac reads Windows' progress.json and writes back the same thing.
check('progress.json round trip through Swift', sortKeys(JSON.parse(progressJSON)), sortKeys(swift.progress));
const back = KK.progressFromJSON(swift.progress);
check('progress.json read back', KK.progressToJSON(back), JSON.parse(progressJSON));

// 5. Shared folder, both ways: the Mac took over Windows' reset and reviews, and Windows reads what the Mac wrote.
const folderFile = JSON.parse(fs.readFileSync(path.join(syncFolder, 'progress.json'), 'utf8'));
const wantSync = KK.progressToJSON(KK.mergeProgress(KK.progressFromJSON(KK.progressToJSON(winProgress)), KK.progressFromJSON(KK.progressToJSON(macProgress))));
check('shared folder: the Mac merges the same way', swift.synced, wantSync);
check('shared folder: file written by the Mac', folderFile, wantSync);
check('shared folder: reset kept', [folderFile.cards['reset|de2en'].phase, folderFile.cards['both|de2en'].reps, Object.keys(folderFile.cards).length], ['new', 4, 4]);
const readBack = KK.strictProgress(folderFile);
check('shared folder: Windows accepts the Mac\'s file', !!readBack && !KK.hasNews(readBack, KK.progressFromJSON(wantSync)), true);
fs.rmSync(syncFolder, { recursive: true, force: true });

console.log(`\nWiktionary pages parsed identically: ${parsedPages} of ${input.wikitext.length}.`);
console.log(`Verb tables identical: ${tables} rule-based, ${refined} refined with Wiktionary (of ${verbs.length} verb rows; ${libItems.length} from your library${haveLibrary ? '' : ' — library.json not found'}; ${noParts} without forms in both).`);
console.log(`English compared for ${forms} forms (${withEnglish} have a translation) and ${F.englishVerbs.length} extra translations.`);
console.log(fails ? `${fails} of ${checks} parity checks FAILED` : `All ${checks} parity checks passed.`);
process.exit(fails ? 1 : 0);
