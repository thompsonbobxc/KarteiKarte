// Checks of the Windows app's logic: the same cases as the Mac's Tools/CoreTest, plus the Store (queue, limits,
// editing write-back, progress migration, the shared progress folder) with a fake Google Sheets. No network needed.
//   node test/core.test.js
'use strict';
const zlib = require('zlib');
const KK = require('../src/core.js');
const { readXLSX } = require('../src/xlsx.js');
const F = require('./fixtures.js');

let fails = 0, n = 0;
function ok(name, cond, detail) { n++; if (!cond) { fails++; console.log('FAIL ' + name + (detail !== undefined ? '  → ' + JSON.stringify(detail) : '')); } }
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── 1. Sheet import ──
const lib = KK.libraryFrom(F.sheets, 'MAIN', F.extra);
const find = (g) => lib.items.find((i) => i.german === g);
ok('chapters', eq(lib.chapters, ['A1 Chapter 1', 'B1 Chapter 31', 'Nomen-Verb-Verbindungen', 'Words I had to look up']), lib.chapters);
ok('levels', eq(KK.levels(lib), ['A1', 'B1']));
ok('skips _, hidden, Start Here, template', !lib.items.some((i) => i.german === 'alt' || i.german === 'x'));
ok('trims cells', !!find('schön') && find('schön').type === 'Adjective');
ok('merges chapters', eq(find('die Frage').chapters, ['A1 Chapter 1', 'B1 Chapter 31']) && find('die Frage').english === 'question');
ok('first meaning kept', find('die Frage').meaning === 'etwas, das man wissen will');
ok('gender', KK.gender(find('der Notfall')) === 'masculine' && KK.gender(find('die Leute')) === 'plural' && KK.gender(find('der/die Deutsche')) === 'mixed');
ok('key collapses spaces', !!lib.items.find((i) => i.id === 'die umwelt'));
ok('type fallbacks', find('schützen').type === 'Other' && find('zum Beispiel').type === 'Phrase' && find('oft').type === 'Adverb');
const nv = find('Angst haben vor (+ Dat.)');
ok('nomen-verb', nv.type === 'Nomen-Verb' && nv.meaning === 'sich ängstigen vor' && nv.english === 'to be afraid of' && find('in Frage kommen').type === 'Nomen-Verb');
ok('wortbar gondel', find('die Gondel').english === 'gondola' && find('die Gondel').forms === 'die Gondeln');
ok('wortbar merged into chapter word', eq(find('der Notfall').chapters, ['A1 Chapter 1', 'Words I had to look up']) && find('der Notfall').source.spreadsheet === 'MAIN');
const laufen = find('laufen');
ok('wortbar verb forms', laufen.type === 'Verb' && laufen.english === 'to run' && laufen.forms === 'lauft · lief · ist gelaufen', laufen.forms);
ok('wortbar source', eq(laufen.source, { spreadsheet: 'WORTBAR', tab: 'Words I had to look up' }));
ok('wortbar verb conjugates', !!KK.verbParts(laufen));
ok('wortbar phrase', find('Die gewohnte Routine').type === 'Phrase');
ok('inflected lookup has no forms', find('verfolgt').forms === '');
ok('sammeln er-form', find('sammeln').forms === 'sammelt · sammelte · hat gesammelt', find('sammeln').forms);
ok('spreadsheet IDs', KK.spreadsheetID('https://docs.google.com/spreadsheets/d/1AbC_d-EfGhIjKlMnOpQrStUvWx/edit#gid=0') === '1AbC_d-EfGhIjKlMnOpQrStUvWx'
  && KK.spreadsheetID('1AbC_d-EfGhIjKlMnOpQrStUvWxYz') === '1AbC_d-EfGhIjKlMnOpQrStUvWxYz' && KK.spreadsheetID('hello') === null);
ok('columns', KK.column(0) === 'A' && KK.column(25) === 'Z' && KK.column(26) === 'AA' && KK.column(701) === 'ZZ' && KK.column(702) === 'AAA');
ok('quoted', KK.quoted("Bob's tab") === "'Bob''s tab'");
ok('values URL', KK.valuesURL('ID', 'A1 Chapter 1') === 'https://sheets.googleapis.com/v4/spreadsheets/ID/values/%27A1%20Chapter%201%27');
ok('word types', KK.wordType('Noun') === 'Noun' && KK.wordType('n') === 'Noun' && KK.wordType('Nouns') === 'Noun' && KK.wordType('nomen verb') === 'Nomen-Verb');

// Sheets API response (includeGridData)
const api = KK.parseSheets(`{"sheets":[
 {"properties":{"title":"Start Here"},"data":[{"rowData":[{"values":[{"formattedValue":"How this works"}]}]}]},
 {"properties":{"title":"_orig Sheet1","hidden":true},"data":[{"rowData":[{"values":[{"formattedValue":"German"},{"formattedValue":"English"}]},{"values":[{"formattedValue":"alt"},{"formattedValue":"old"}]}]}]},
 {"properties":{"title":"B1 Chapter 31"},"data":[{"rowData":[
   {"values":[{"formattedValue":"German"},{"formattedValue":"English"},{"formattedValue":"Type"},{"formattedValue":"Plural / Forms"}]},
   {"values":[{"formattedValue":"die Umwelt"},{"formattedValue":"environment"},{"formattedValue":"Noun"},{"formattedValue":"no plural"}]},
   {},
   {"values":[{"formattedValue":"schützen"},{"formattedValue":"to protect"},{}]}
 ]}]},
 {"properties":{"title":"Offset"},"data":[{"startRow":2,"startColumn":1,"rowData":[{"values":[{"formattedValue":"x"}]}]}]}
]}`);
const apiLib = KK.libraryFrom(api);
ok('sheets API parse', eq(apiLib.chapters, ['B1 Chapter 31']) && apiLib.items.length === 2 && apiLib.items[1].type === 'Other');
ok('sheets API offsets', eq(api[3].rows, [[], [], ['', 'x']]));

// library.json round trip (old items without "meaning" still load)
const back = KK.libraryFromJSON(JSON.parse(JSON.stringify(KK.libraryToJSON(lib))));
ok('library.json round trip', eq(KK.libraryToJSON(back), KK.libraryToJSON(lib)));
const old = KK.libraryFromJSON({ items: [{ id: 'x', german: 'x', english: 'y', type: 'Noun', forms: '', example: '', notes: '', chapters: ['c'] }], chapters: ['c'] });
ok('old library item', old.items[0].meaning === null && old.items[0].source === null);

// ── 2. FSRS (same walk as CoreTest) ──
const f = new KK.FSRS({ enableFuzz: false });
let c = KK.newCard(), now = 1800000000 * 1000;
const pv = f.previewIntervals(c, now);
ok('new card preview', eq([pv[1], pv[2], pv[3], pv[4]], ['1m', '6m', '10m', '8d']), pv);
c = f.schedule(c, 3, now);
ok('new → Good: learning 10m', c.phase === 'learning' && c.due - now === 600000);
now = c.due; c = f.schedule(c, 3, now);
ok('learning → Good graduates', c.phase === 'review');
for (let i = 0; i < 5; i++) { now = c.due; c = f.schedule(c, 3, now); }
now = c.due; c = f.schedule(c, 1, now);
ok('lapse → relearning', c.phase === 'relearning' && c.lapses === 1 && c.due - now === 600000);
now = c.due; c = f.schedule(c, 3, now);
const r = f.retrievability((c.due - c.lastReview) / 86400000, c.stability);
ok('retrievability at due ≈ 0.9', Math.abs(r - 0.9) < 0.03, r);
const dueAfter = (g) => f.schedule(c, g, c.due).due;
ok('Hard ≤ Good < Easy', dueAfter(2) <= dueAfter(3) && dueAfter(3) < dueAfter(4));
const fz = new KK.FSRS({ random: () => 0.999 });
ok('fuzz stays in range', fz.fuzz(10) >= 9 && fz.fuzz(10) <= 11 && new KK.FSRS({ random: () => 0 }).fuzz(10) === 9);
ok('format', KK.FSRS.format(30) === '1m' && KK.FSRS.format(7200) === '2h' && KK.FSRS.format(86400 * 45) === '1.5mo' && KK.FSRS.format(86400 * 400) === '1.1y');

// ── 3. progress.json: Mac format, merge ──
const macProgress = { cards: { 'die frage|de2en': { phase: 'review', stability: 3.2, difficulty: 5.1, due: '2026-12-20T10:00:00Z', lastReview: '2026-12-17T10:00:00Z',
  step: 0, reps: 3, lapses: 0, introduced: '2026-12-15T09:00:00Z' }, 'x|en2de': { phase: 'new', stability: 0, difficulty: 0, due: '0001-01-01T00:00:00Z', step: 0, reps: 0, lapses: 0 } },
updatedAt: '2026-12-17T10:00:00Z' };
const pr = KK.progressFromJSON(macProgress);
ok('reads Mac dates', pr.cards['die frage|de2en'].due === Date.parse('2026-12-20T10:00:00Z') && pr.cards['x|en2de'].due === KK.DISTANT_PAST && pr.cards['x|en2de'].lastReview === null);
const sortKeys = (o) => (Array.isArray(o) ? o.map(sortKeys) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, sortKeys(o[k])])) : o);
ok('writes Mac format', eq(sortKeys(KK.progressToJSON(pr)), sortKeys(macProgress)), KK.progressToJSON(pr));
ok('no fractional seconds', KK.isoDate(Date.parse('2026-12-20T10:00:00.999Z')) === '2026-12-20T10:00:00Z');
const a = { cards: { x: Object.assign(KK.newCard(), { lastReview: 1000, reps: 1 }) }, updatedAt: 0 };
const b = { cards: { x: Object.assign(KK.newCard(), { lastReview: 2000, reps: 5 }), y: Object.assign(KK.newCard(), { lastReview: 1000 }) }, updatedAt: 5 };
KK.mergeProgress(a, b);
ok('merge: newest review wins', a.cards.x.reps === 5 && Object.keys(a.cards).length === 2 && a.updatedAt === 5);

// ── 4. Verbs ──
const verb = (german, forms) => KK.verbParts({ id: german, german, english: '', type: 'Verb', forms, example: '', notes: '', chapters: [] });
const row = (p, tense) => KK.tenses(p).find((t) => t.name === tense).rows.map((x) => x.form);
const sp = verb('sprechen', 'spricht · sprach · hat gesprochen');
ok('sprechen Präsens', eq(row(sp, 'Präsens'), ['spreche', 'sprichst', 'spricht', 'sprechen', 'sprecht', 'sprechen']));
ok('sprechen Imperativ', eq(row(sp, 'Imperativ'), ['Sprich!', 'Sprecht!', 'Sprechen Sie!']));
ok('sprechen Konjunktiv II', row(sp, 'Konjunktiv II')[0] === 'spräche');
const ab = verb('abhängen von (+ Dat.)', 'hängt ab · hing ab · hat abgehangen');
ok('separable', ab.particle === 'ab' && ab.preposition === 'von (+ Dat.)' && row(ab, 'Präsens')[0] === 'hänge von … ab' && row(ab, 'Perfekt')[0] === 'habe von … abgehangen');
const ause = verb('sich auseinandersetzen mit (+ Dat.)', 'setzt sich auseinander · setzte sich auseinander · hat sich auseinandergesetzt');
ok('reflexive separable', row(ause, 'Präsens')[1] === 'setzt dich mit … auseinander' && row(ause, 'Perfekt')[0] === 'habe mich mit … auseinandergesetzt', row(ause, 'Präsens'));
ok('displayInfinitive', KK.displayInfinitive(ause) === 'sich auseinandersetzen');
const spaz = verb('spazieren gehen', 'geht spazieren · ging spazieren · ist spazieren gegangen');
ok('complement', row(spaz, 'Präsens')[0] === 'gehe spazieren' && row(spaz, 'Perfekt')[2] === 'ist spazieren gegangen' && spaz.auxiliary === 'sein');
ok('modal has no Imperativ', !KK.tenses(verb('können', 'kann · konnte · hat gekonnt')).some((t) => t.name === 'Imperativ'));
ok('sein', eq(row(verb('sein', 'ist · war · ist gewesen'), 'Konjunktiv I'), ['sei', 'seiest', 'sei', 'seien', 'seiet', 'seien']));
ok('arbeiten', row(verb('arbeiten', 'arbeitet · arbeitete · hat gearbeitet'), 'Präsens')[4] === 'arbeitet');
ok('öffnen imperative', row(verb('öffnen', 'öffnet · öffnete · hat geöffnet'), 'Imperativ')[0] === 'Öffne!');
ok('denken K2', row(verb('denken', 'denkt · dachte · hat gedacht'), 'Konjunktiv II')[0] === 'dächte');
ok('sammeln', row(verb('sammeln', 'sammelt · sammelte · hat gesammelt'), 'Präsens')[0] === 'sammle');
ok('no forms → null', verb('gehen', 'geht · ging') === null && verb('kaputt', 'x · y · z') === null);
const w = KK.parseWiktionary(F.wikitext[0]);
ok('wiktionary parse German section only', w['Präsens_ich'] === 'spreche' && w['Imperativ Singular'] === 'sprich!');
ok('wiktionary none', eq(KK.parseWiktionary(F.wikitext[2]), {}));
const w2 = KK.parseWiktionary(F.wikitext[1]);
ok('wiktionary strips tags, links, templates (as the Mac does)', w2['Partizip II'] === 'abgehangenx' && w2['Bemerkung'] === 'Anzeige und', w2);
const ab2 = KK.refine(JSON.parse(JSON.stringify(ab)), w2);
ok('refine', ab2.fromWiktionary && ab2.impDu === 'häng' && ab2.pretIch === 'hing', ab2);
ok('speakable', KK.speakable('abhängen von (+ Dat.) / jdm. etw.') === 'abhängen von ,  jemandem etwas' || KK.speakable('a (+ Dat.)') === 'a');

// Separable verbs (Mac 24a9d2c): the prefix survives in every simple tense, however the forms were written.
ok('wortbar separable forms', KK.verbFormsFromWortBar('zusammenhalten: hielt zusammen, hat zusammengehalten', 'zusammenhalten') === 'haltet zusammen · hielt zusammen · hat zusammengehalten');
const z = verb('zusammenhalten', 'zusammenhaltet · hielt zusammen · hat zusammengehalten');
ok('one-piece er-form keeps prefix', row(z, 'Präteritum')[4] === 'hieltet zusammen', row(z, 'Präteritum'));
KK.refine(z, { 'Präsens_ich': 'halte zusammen', 'Präsens_du': 'hältst zusammen', 'Präsens_er, sie, es': 'hält zusammen',
  'Präteritum_ich': 'hielt zusammen', 'Konjunktiv II_ich': 'hielte zusammen', 'Partizip II': 'zusammengehalten' });
ok('refined separable', row(z, 'Präsens')[2] === 'hält zusammen' && row(z, 'Präsens')[4] === 'haltet zusammen' && row(z, 'Konjunktiv II')[0] === 'hielte zusammen');
ok('refined separable imperative, perfect', row(z, 'Imperativ')[1] === 'Haltet zusammen!' && row(z, 'Perfekt')[0] === 'habe zusammengehalten');
const ue = verb('sich überlegen', 'überlegt sich · überlegte sich · hat sich überlegt');
KK.refine(ue, { 'Präteritum_ich': 'legte über', 'Partizip II': 'übergelegt' });
ok('überlegen keeps sheet forms', row(ue, 'Präteritum')[0] === 'überlegte mir' && row(ue, 'Perfekt')[2] === 'hat sich überlegt');
const um = verb('umgehen mit (+ Dat.)', 'geht um · ging um · ist umgegangen');
KK.refine(um, { 'Präteritum_ich': 'umging', 'Partizip II': 'umgangen' });
ok('umgehen keeps sheet forms', row(um, 'Präteritum')[0] === 'ging mit … um' && row(um, 'Perfekt')[0] === 'bin mit … umgegangen');
const sf = verb('schwerfallen', 'fällt schwer · fiel schwer · ist schwergefallen');
KK.refine(sf, { 'Präsens_ich': '–', 'Präteritum_ich': 'fiel schwer', 'Partizip II': 'schwergefallen' });
ok('en dash is a missing form', row(sf, 'Präsens')[0] !== '–' && row(sf, 'Präsens')[0] === 'falle schwer', row(sf, 'Präsens'));
ok('prefix from Präteritum', verb('aufhören', 'hört · hörte auf · hat aufgehört').particle === 'auf');

// ── 5. xlsx (a tiny workbook built here) ──
function zip(files) {
  const parts = [], central = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = zlib.deflateRawSync(Buffer.from(text)), nm = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(8, 8); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(text.length, 22); h.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(Buffer.byteLength(text), 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(h, nm, data); central.push(ch, nm); off += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}
const xlsx = zip({
  'xl/workbook.xml': '<workbook><sheets><sheet name="A1 Chapter 1" sheetId="1" r:id="rId1"/><sheet name="Secret" state="hidden" r:id="rId2"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>German</t></si><si><t>English</t></si><si><r><t>die </t></r><r><t>Frage</t></r></si><si><t>question &amp; answer</t></si></sst>',
  'xl/worksheets/sheet1.xml': '<worksheet><cols><col min="1"/></cols><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="3"><c r="A3" t="s"><v>2</v></c><c r="C3" t="inlineStr"><is><t>x</t></is></c><c r="B3" t="s"><v>3</v></c><c r="D3"/></row></sheetData></worksheet>',
  'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="b"><v>1</v></c></row></sheetData></worksheet>',
});
const xs = readXLSX(xlsx);
ok('xlsx sheets', xs.length === 2 && xs[0].name === 'A1 Chapter 1' && !xs[0].hidden && xs[1].hidden, xs);
ok('xlsx cells', eq(xs[0].rows[2], ['die Frage', 'question & answer', 'x', '']) && eq(xs[0].rows[1], []) && xs[1].rows[0][0] === 'TRUE', xs[0].rows);
let bad = null; try { readXLSX(Buffer.from('<html>sign in</html>')); } catch (e) { bad = e.message; }
ok('xlsx not a zip', /isn't a spreadsheet/.test(bad));

// ── 5b. 1.2.0: English beside each form, prepositions, dative reflexives, example translations (Tools/CoreTest) ──
{
  const table = (g, e, f) => {
    const it = KK.libraryFrom([{ name: 'T', hidden: false, rows: [['German', 'English', 'Type', 'Plural / Forms'], [g, e, 'Verb', f]] }]).items[0];
    const p = KK.verbParts(it), ts = KK.tenses(p, it.english);
    return Object.assign((name, i) => { const r = ts.find((x) => x.name === name).rows[i]; return [r.form, r.english]; }, { p });
  };
  const is = (got, de, en) => ok(`${de} = ${en}`, eq(got, [de, en]), got);
  const s = table('sprechen über (+ Akk.)', 'to talk about', 'spricht über · sprach über · hat gesprochen über');
  is(s('Präsens', 0), 'spreche über …', 'I talk about …');
  is(s('Perfekt', 2), 'hat über … gesprochen', 'he/she/it has talked about …');
  is(s('Futur I', 3), 'werden über … sprechen', 'we will talk about …');
  ok('fullInfinitive', KK.fullInfinitive(s.p) === 'sprechen über (+ Akk.)');
  is(table('nachdenken über (+ Akk.)', 'to think about, to reflect on', 'denkt nach · dachte nach · hat nachgedacht')('Präteritum', 1), 'dachtest über … nach', 'you thought about …');
  const m = table('sich merken', 'to remember', 'merkt sich · merkte sich · hat sich gemerkt');
  is(m('Präsens', 0), 'merke mir', 'I remember'); is(m('Imperativ', 0), 'Merk dir!', 'Remember!');
  const a = table('sich amüsieren', 'to enjoy oneself, to have fun', 'amüsiert sich · amüsierte sich · hat sich amüsiert');
  is(a('Perfekt', 5), 'haben sich amüsiert', 'they/you have enjoyed themselves'); is(a('Imperativ', 1), 'Amüsiert euch!', 'Enjoy yourselves!');
  const k = table('können', 'can, to be able to', 'kann · konnte · hat gekonnt');
  is(k('Präsens', 2), 'kann', 'he/she/it can'); is(k('Futur I', 0), 'werde können', 'I will be able to');
  is(table('sich freuen auf (+ Akk.)', 'to look forward to', 'freut sich auf · freute sich auf · hat sich gefreut auf')('Konjunktiv II Perfekt', 0), 'hätte mich auf … gefreut', 'I would have looked forward to …');
  const v = 'stellt sich vor · stellte sich vor · hat sich vorgestellt';
  is(table('sich vorstellen', 'to imagine', v)('Präsens', 0), 'stelle mir vor', 'I imagine');
  is(table('sich vorstellen', 'to introduce oneself', v)('Präsens', 1), 'stellst dich vor', 'you introduce yourself');
  for (const [e, past, pp] of [['to stop', 'stopped', 'stopped'], ['to carry out', 'carried out', 'carried out'], ['to prefer', 'preferred', 'preferred'],
    ['to visit', 'visited', 'visited'], ['to rewrite', 'rewrote', 'rewritten'], ['to oversleep', 'overslept', 'overslept'], ['to open', 'opened', 'opened'],
    ['to play', 'played', 'played'], ['to found', 'founded', 'founded'], ['to wait and see', 'waited and saw', 'waited and seen'], ['to be', 'was', 'been']]) {
    const x = KK.EnglishVerb.from(e, 'x');
    ok('English ' + e, x.form('Präteritum', 0) === 'I ' + past && x.form('Perfekt', 0) === 'I have ' + pp);
  }
  const ex = (rows) => KK.libraryFrom([{ name: 'T', hidden: false, rows }]).items[0];
  const H = ['German', 'English', 'Type', 'Plural / Forms', 'Example', 'Example English', 'Notes'];
  const i = ex([H, ['die Frage', 'question', 'Noun', 'die Fragen', 'Ich habe eine Frage.', 'I have a question.', 'note']]);
  ok('Example English column', i.english === 'question' && i.example === 'Ich habe eine Frage.' && i.exampleEnglish === 'I have a question.' && i.notes === 'note');
  ok('Example English before English', ex([['German', 'Example (English)', 'English', 'Example'], ['oft', 'E', 'often', 'D']]).english === 'often');
  // Opposites (CoreTest "Opposites OK")
  const adj = KK.libraryFrom([{ name: 'T', hidden: false, rows: [['German', 'English', 'Type', 'Example', 'Example English', 'Opposite', 'Notes'],
    ['alt', 'old', 'Adjective', '', '', 'neu = new; jung = young', ''], ['faul', 'lazy', 'Adjective', '', '', 'fleißig', ''], ['blau', 'blue', 'Adjective', '', '', '', 'a note']] },
  { name: 'U', hidden: false, rows: [['German', 'English', 'Das Gegenteil'], ['alt', 'old', 'x = y'], ['blau', 'blue', 'rot = red']] }]).items;
  ok('opposites', eq(KK.parseRelated(adj[0].opposite), [{ german: 'neu', english: 'new' }, { german: 'jung', english: 'young' }]));
  ok('opposite without English', eq(KK.parseRelated(adj[1].opposite), [{ german: 'fleißig', english: '' }]));
  ok('no opposite; first non-empty kept when merging', adj[2].notes === 'a note' && adj[2].opposite === 'rot = red' && eq(KK.parseRelated(null), []));
  // Similar words (CoreTest "Similar words OK")
  const [beg, sta] = KK.libraryFrom([{ name: 'T', hidden: false, rows: [['German', 'English', 'Type', 'Plural / Forms', 'Example', 'Example English', 'Similar', 'Opposite', 'Notes'],
    ['beginnen', 'to begin', 'Verb', '', '', '', 'anfangen = to begin; starten = to start', 'enden = to end', 'x'], ['starten', 'to start', 'Verb', '', '', '', '', '', '']] },
  { name: 'U', hidden: false, rows: [['German', 'English', 'Synonyms'], ['beginnen', 'to begin', 'y'], ['starten', 'to start', 'losgehen']] }]).items;
  ok('similar words', eq(KK.parseRelated(beg.similar), [{ german: 'anfangen', english: 'to begin' }, { german: 'starten', english: 'to start' }])
    && eq(KK.parseRelated(beg.opposite), [{ german: 'enden', english: 'to end' }]) && beg.notes === 'x');
  ok('similar: first non-empty kept when merging', sta.similar === 'losgehen');
  const keptS = KK.libraryToJSON({ items: [beg, i], chapters: [] });
  ok('similar saved', KK.libraryFromJSON(keptS).items[0].similar === beg.similar && !('similar' in keptS.items[1]));
  const kept = KK.libraryToJSON({ items: [adj[0], i], chapters: [] });
  ok('opposite saved', KK.libraryFromJSON(kept).items[0].opposite === 'neu = new; jung = young' && !('opposite' in kept.items[1]));

  const saved = KK.libraryToJSON({ items: [i], chapters: [] });
  ok('exampleEnglish saved', saved.items[0].exampleEnglish === 'I have a question.' && KK.libraryFromJSON(saved).items[0].exampleEnglish === 'I have a question.'
    && !('exampleEnglish' in KK.libraryToJSON({ items: [Object.assign({}, i, { exampleEnglish: null })], chapters: [] }).items[0]));
}

// ── 6. Store with a fake Google Sheets ──
function fakeIO(opts = {}) {
  const files = {}, prefs = {}, writes = [];
  let shared = opts.shared || null;
  const sheetsJSON = { sheets: [
    { properties: { title: 'A1 Chapter 1' }, data: [{ rowData: F.chapter1.rows.map((r) => ({ values: r.map((v) => ({ formattedValue: v })) })) }] },
  ] };
  const io = {
    files, prefs, writes, get shared() { return shared; },
    load: (n) => (files[n] ? JSON.parse(files[n]) : null), save: (n, o) => { files[n] = JSON.stringify(o); },
    hasShared: () => opts.useShared === true, pushDelay: 10,
    readShared: async () => (shared ? { state: 'ok', data: JSON.parse(JSON.stringify(shared)), stamp: '1' } : { state: 'missing', stamp: null }),
    writeShared: async (o) => { shared = JSON.parse(JSON.stringify(o)); return 'ok'; },
    settings: { get: (k) => prefs[k], set: (k, v) => { prefs[k] = v; } },
    defaults: { sheetLink: 'https://docs.google.com/spreadsheets/d/MAINSHEETID_abcdefghijklmnop/edit', lookupSheetLink: '' },
    token: async () => (opts.signedIn === false ? null : 'TOKEN'),
    http: async (method, url, o) => {
      if (method === 'POST') { writes.push(JSON.parse(o.body)); return { status: opts.writeStatus || 200, text: opts.writeBody || '{}' }; }
      if (url.includes('/values/')) return { status: 200, text: JSON.stringify({ values: F.chapter1.rows }) };
      if (url.includes('wiktionary')) return { status: 200, text: JSON.stringify({ parse: { wikitext: F.wikitext[0] } }) };
      return { status: 200, text: JSON.stringify(sheetsJSON) };
    },
    downloadXLSX: async () => ({ status: 200, sheets: null }),
  };
  return io;
}

// ── 6b. 1.2.0: study sessions, and two devices sharing a real folder (Tools/CoreTest storeChecks) ──
async function studyAndSyncChecks() {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { readShared, writeShared } = require('../src/shared.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'KarteiKarteTest-')), folder = path.join(tmp, 'shared'), file = path.join(folder, 'progress.json');
  fs.mkdirSync(folder);
  let now = Date.parse('2026-12-30T09:00:00.700Z');
  const rows = (n, type, from = 0) => Array.from({ length: n }, (_, i) => [`${type === 'Verb' ? 'v' : 'w'}ort${from + i}en`, `to word${i}`, type, type === 'Verb' ? 'wortet · wortete · hat gewortet' : '']);
  const H = ['German', 'English', 'Type', 'Plural / Forms'];
  const big = KK.libraryFrom([{ name: 'A1 Chapter 1', hidden: false, rows: [H, ...rows(50, 'Other'), ...rows(8, 'Verb')] }, { name: 'B1 Chapter 21', hidden: false, rows: [H, ...rows(40, 'Other', 100)] }]);
  const device = () => {
    const dio = fakeIO(); let linked = false;
    Object.assign(dio, { hasShared: () => linked, link: () => { linked = true; }, unlink: () => { linked = false; },
      readShared: () => readShared(folder), writeShared: (o, s) => writeShared(folder, o, s), pushDelay: 60000 });
    const s = new KK.Store(dio, () => now);
    s.apply(big);
    return s;
  };
  const mac = device(), phone = device();
  const deck = { kind: 'chapter', chapter: 'A1 Chapter 1', title: 'A1 Chapter 1' }, words = mac.items(deck).length;
  const key = KK.cardKey;
  ok('untried cards are to review', words === 58 && mac.stats(deck).toReview === 116 && mac.isToReview(mac.items(deck)[0]));
  const one = mac.session(deck, { size: 20 }), two = mac.session(deck, { size: 20 });
  ok('session: 20 different words, German → English', one.length === 20 && new Set(one.map((x) => x.item)).size === 20 && one.every((x) => x.direction === 'de2en'));
  ok('session: random', !eq(one, two) && !eq(one.map((x) => x.item), mac.items(deck).slice(0, 20).map((x) => x.id)));
  for (const id of one) mac.answer(id, 4);
  ok('the rest stays to review', mac.stats(deck).toReview === 96);
  ok('no shared daily limit', mac.session({ kind: 'chapter', chapter: 'B1 Chapter 21' }, { size: 20 }).length === 20);
  const later = now + 400 * 86400000;
  const mixed = mac.session(deck, { size: 20, now: later });
  ok('15 due + 5 new', mixed.length === 20 && mixed.filter((x) => mac.state(x).phase === 'new').length === 5);
  // English → German: only after German → English, and words tried today come last.
  const dirs = mac.session(deck, { size: 200 });
  const en = dirs.filter((x) => x.direction === 'en2de');
  ok('English → German follows German → English', en.length === 20 && en.every((x) => one.some((y) => y.item === x.item)));
  ok('not on the same day when others are left', mac.session(deck, { size: 38 }).every((x) => x.direction === 'de2en'));
  ok('excluding: neither the card nor its other side', mac.session(deck, { size: 200, excluding: new Set(one.map(key)) }).every((x) => !one.some((y) => y.item === x.item)));
  const drill = mac.session(deck, { size: 5, tense: 'Perfekt' });
  ok('tense drill session', drill.length === 5 && drill.every((x) => x.tense === 'Perfekt'));
  const small = { kind: 'chapterType', chapter: 'A1 Chapter 1', type: 'Verb' };
  for (const id of phone.cards(small)) phone.answer(id, 4);
  ok('practising ahead', phone.stats(small).toReview === 0 && phone.session(small, { size: 20 }).length === 16 && !phone.isToReview(phone.items(small)[0]));

  // Two devices.
  ok('no folder: nothing happens', (await mac.syncProgress(), !fs.existsSync(file) && mac.progressSyncedAt === null && mac.progressSyncError === null));
  mac.io.link(); phone.io.link();
  await mac.syncProgress(); await phone.syncProgress(); await mac.syncProgress();
  const keys = (s) => Object.keys(s.progress.cards).sort();
  ok('both have every review', !mac.progressSyncError && !phone.progressSyncError && eq(keys(mac), keys(phone)) && mac.stats(deck).learned === phone.stats(deck).learned && mac.progressSyncedAt === now);
  const before = fs.statSync(file).mtimeMs, ino = fs.statSync(file).ino;
  await mac.syncProgress(); await phone.syncProgress();
  ok('nothing new: the file is left alone (whole seconds)', fs.statSync(file).mtimeMs === before && fs.statSync(file).ino === ino);
  now += 1200;
  phone.resetItem(phone.item(one[0].item));
  await phone.syncProgress(); await mac.syncProgress(); await phone.syncProgress();
  ok('a reset reaches the other device', mac.state(one[0]).phase === 'new' && phone.state(one[0]).phase === 'new' && JSON.parse(mac.io.files['progress.json']).cards[key(one[0])].phase === 'new');
  now += 1200;
  mac.answer(one[0], 3); await mac.syncProgress(); await phone.syncProgress();
  ok('and can be learned again', phone.state(one[0]).phase === 'learning' && phone.state(one[0]).reps === 1);

  // An answer given while the exchange runs is kept; a file replaced meanwhile is merged, not overwritten.
  now += 5000;
  const [a, b, c] = mac.session({ kind: 'chapter', chapter: 'B1 Chapter 21' }, { size: 3 });
  mac.answer(a, 3);
  let raced = 0;
  mac.io.writeShared = async (o, s) => {
    if (!raced++) { mac.answer(b, 3); phone.answer(c, 3); await phone.syncProgress(); }
    return writeShared(folder, o, s);
  };
  await mac.syncProgress();
  let onDisk = JSON.parse(fs.readFileSync(file, 'utf8')).cards;
  ok('simultaneous saves are merged', raced === 2 && onDisk[key(a)] && onDisk[key(c)] && mac.state(c).reps === 1 && mac.state(b).reps === 1);
  await mac.syncProgress();
  ok('answer during a sync is not lost', !!JSON.parse(fs.readFileSync(file, 'utf8')).cards[key(b)]);

  // Files that can't be read are reported, never overwritten.
  const good = fs.readFileSync(file, 'utf8'), cut = JSON.parse(good);
  delete cut.cards[key(a)].due;
  for (const [name, text] of [['broken', 'broken'], ['empty', ''], ['other JSON', '{}'], ['list', '[]'], ['half a card', JSON.stringify(cut)]]) {
    fs.writeFileSync(file, text);
    now += 2000; mac.answer(a, 3);
    await mac.syncProgress();
    ok(`unreadable shared file (${name})`, mac.progressSyncError === KK.MESSAGES.sync.unreadable && fs.readFileSync(file, 'utf8') === text);
  }
  fs.writeFileSync(file, good); await mac.syncProgress();
  ok('recovers', mac.progressSyncError === null && fs.readdirSync(folder).length === 1);
  fs.renameSync(folder, folder + '-gone'); await mac.syncProgress();
  ok('folder gone', mac.progressSyncError === KK.MESSAGES.sync.noAccess && !fs.existsSync(folder));
  mac.io.unlink(); mac.folderChanged();
  ok('turned off', mac.progressSyncError === null && mac.progressSyncedAt === null);
  for (const s of [mac, phone]) clearTimeout(s.sharedPush);
  fs.rmSync(tmp, { recursive: true, force: true });
}

(async () => {
  let t = Date.parse('2026-12-19T12:00:00Z');
  const io = fakeIO();
  const store = new KK.Store(io, () => t);
  ok('remembers default links once', !!io.prefs.sheetLink && io.prefs.sheetLink.includes('MAINSHEETID'));
  await store.sync();
  ok('sync', !store.lastError && store.library.items.length === 6 && /6 words in 1 decks\./.test(store.lastSyncMessage), [store.lastError, store.lastSyncMessage]);
  ok('library saved', JSON.parse(io.files['library.json']).items.length === 6);
  const all = store.decks().overview[0];
  const q = store.session(all, { size: 20 });
  ok('session: untried words German → English only', q.length === 6 && q.every((x) => x.direction === 'de2en'));
  store.answer(q[0], 3);
  ok('stats', eq(store.stats(all), { due: 0, new: 11, learned: 1, total: 12, toReview: 11 }));
  t += 11 * 60000;
  ok('learning card comes due', store.stats(all).due === 1 && store.session(all, { size: 20 }).some((x) => KK.cardKey(x) === KK.cardKey(q[0])));
  ok('learning among seen', eq(store.learning(q).map((x) => x[0]), [q[0]]) && store.learning([q[1]]).length === 0);
  const chap = store.decks().chapters[0];
  ok('subdecks', eq(store.subdecks(chap.chapter).map((d) => d.title), ['Nouns', 'Verbs', 'Adjectives']));
  ok('deck ids', KK.deckID(store.subdecks(chap.chapter)[1]) === 'chapter:A1 Chapter 1|type:Verb');
  ok('tense cards', store.cards(all, 'Präteritum').length === 1 && store.cards(all, 'Präteritum')[0].tense === 'Präteritum');
  store.set('directions', ['en2de']);
  ok('directions', store.cards(all).length === 6 && store.cards(all).every((x) => x.direction === 'en2de'));
  store.set('directions', ['de2en', 'en2de']);

  // Edit write-back: only changed cells, new column header when needed, progress moves with a renamed word.
  const frage = store.item('die frage');
  store.answer(KK.cardID('die frage', 'de2en'), 3);
  const newID = await store.update(frage, Object.assign({}, frage, { german: 'die  Frage!', english: 'question', meaning: 'was man fragt', example: 'Ich habe eine Frage.', exampleEnglish: 'I have a question.', similar: 'die Anfrage = inquiry', opposite: 'die Antwort = answer' }));
  const cells = io.writes[0].data.map((d) => [d.range, d.values[0][0]]);
  ok('write-back cells', eq(cells, [["'A1 Chapter 1'!A3", 'die  Frage!'], ["'A1 Chapter 1'!G1", 'Example English'], ["'A1 Chapter 1'!G3", 'I have a question.'], ["'A1 Chapter 1'!H1", 'Similar'], ["'A1 Chapter 1'!H3", 'die Anfrage = inquiry'], ["'A1 Chapter 1'!I1", 'Opposite'], ["'A1 Chapter 1'!I3", 'die Antwort = answer'], ["'A1 Chapter 1'!J1", 'Bedeutung'], ["'A1 Chapter 1'!J3", 'was man fragt']]), cells);
  ok('write RAW', io.writes[0].valueInputOption === 'RAW');
  ok('progress migrates', newID === 'die frage!' && store.progress.cards['die frage!|de2en'] && !store.progress.cards['die frage|de2en']);
  ok('item replaced', store.item('die frage!').meaning === 'was man fragt' && !store.item('die frage'));
  let err = null;
  try { await store.update(Object.assign({}, frage, { id: 'nope' }), frage); } catch (e) { err = e.message; }
  ok('row not found', /Couldn't find this word/.test(err), err);
  const io403 = fakeIO({ writeStatus: 403, writeBody: '{"error":{"message":"Request had insufficient authentication scopes."}}' });
  const s403 = new KK.Store(io403, () => t);
  await s403.sync();
  err = null;
  try { await s403.update(s403.item('der notfall'), Object.assign({}, s403.item('der notfall'), { notes: 'n' })); } catch (e) { err = e.message; }
  ok('read-only sign-in message', /only allows reading/.test(err), err);
  const ioOut = fakeIO({ signedIn: false });
  const sOut = new KK.Store(ioOut, () => t);
  sOut.apply(lib);
  err = null;
  try { await sOut.update(sOut.item('der notfall'), sOut.item('der notfall')); } catch (e) { err = e.message; }
  ok('not signed in', err === KK.MESSAGES.notSignedIn, err);
  await sOut.sync();
  ok('private sheet without sign-in', sOut.lastError === KK.MESSAGES.notShared, sOut.lastError);

  // Reset
  store.resetItem(store.item('die frage!'));
  ok('reset word kept as new, changed now', eq([store.state(KK.cardID('die frage!', 'de2en'))].map((x) => [x.phase, x.lastReview, x.reps]), [['new', t, 0]]) && !store.progress.cards['die frage!|en2de']);
  store.resetDeck(all);
  ok('reset deck', store.stats(all).learned === 0 && Object.values(store.progress.cards).every((x) => x.phase === 'new' && x.lastReview === t));

  // Shared folder: both sides' newest reviews survive.
  const mac = { cards: { 'der notfall|de2en': KK.cardToJSON(Object.assign(KK.newCard(), { phase: 'review', lastReview: t + 1000, due: t + 86400000, reps: 7, introduced: t - 1e9 })) }, updatedAt: KK.isoDate(t) };
  const ioS = fakeIO({ useShared: true, shared: mac });
  const sS = new KK.Store(ioS, () => t);
  await sS.syncProgress();
  ok('pulls shared progress', sS.progress.cards['der notfall|de2en'] && sS.progress.cards['der notfall|de2en'].reps === 7);
  await sS.sync();
  sS.answer(KK.cardID('sprechen', 'de2en'), 3);
  ok('the folder follows later', !ioS.shared.cards['sprechen|de2en'] && JSON.parse(ioS.files['progress.json']).cards['sprechen|de2en']);
  await new Promise((res) => setTimeout(res, 40));
  ok('writes merged progress to the folder', ioS.shared.cards['sprechen|de2en'] && ioS.shared.cards['der notfall|de2en'].reps === 7);
  // Wiktionary enrichment fills the cache and refines the verb.
  await sS.enrichVerbs();
  for (let i = 0; i < 20 && sS.enriching; i++) await new Promise((res) => setTimeout(res, 10));   // the sync started one already
  ok('enrich verbs', sS.wiktionary.sprechen && sS.verbParts(sS.item('sprechen')).fromWiktionary && JSON.parse(ioS.files['wiktionary.json']).sprechen);

  // Wiktionary: the app's User-Agent, retries after 429 with Retry-After, gives up after 3 failed batches in a row.
  const calls = [], waits = [];
  const ioW = fakeIO();
  ioW.sleep = async (ms) => { waits.push(ms); };
  let answers = [{ status: 429, text: '', retryAfter: '5' }, { status: 503, text: '' }, { status: 200, text: JSON.stringify({ parse: { wikitext: F.wikitext[0] } }) }];
  ioW.http = async (m, url, o) => { calls.push(o.headers['User-Agent']); return answers.shift() || { status: 404, text: '' }; };
  const sW = new KK.Store(ioW, () => t);
  const wres = await sW.fetchWiktionary('sprechen');
  ok('wiktionary retries', wres['Präsens_ich'] === 'spreche' && eq(waits, [5000, 4000]) && calls.length === 3, waits);
  ok('wiktionary User-Agent', calls.every((u) => u === 'KarteiKarte/1.0 (https://github.com/thompsonbobxc/KarteiKarte)'));
  answers = [{ status: 404, text: '' }];
  ok('wiktionary 404 not retried', (await sW.fetchWiktionary('x')) === null);
  const verbsLib = { items: Array.from({ length: 20 }, (_, i) => ({ id: 'v' + i, german: 'machen' + 'abcdefghijklmnopqrst'[i] + 'en', english: 'x', type: 'Verb', forms: 'macht · machte · hat gemacht', example: '', notes: '', chapters: ['c'] })), chapters: ['c'] };
  sW.apply(KK.libraryFromJSON(verbsLib));
  calls.length = 0; ioW.http = async () => { calls.push(1); return { status: 0, text: '' }; };
  await sW.enrichVerbs();
  ok('enrich gives up after 3 failed batches', calls.length === 12, calls.length);

  await studyAndSyncChecks();

  // ── 7. Listen (ListenPlayer): order, what is spoken, ratings from skips, Again comes back, starting over ──
  const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
  function listenIO(prefs = {}) {
    const lio = { spoken: [], pending: [], stops: 0, prefs: { get: (k) => prefs[k], set: (k, v) => { prefs[k] = v; } }, saved: prefs,
      watchdog: [], rnd: 0.3 };
    lio.speak = (text, german, rate) => new Promise((res) => { lio.spoken.push([text, german, rate]); lio.pending.push(res); });
    lio.stopSpeech = () => { lio.stops++; const p = lio.pending; lio.pending = []; p.forEach((r) => r()); };
    lio.slept = [];
    lio.sleep = (ms) => (ms === 25000 ? new Promise((res) => lio.watchdog.push(res)) : (lio.slept.push(ms), Promise.resolve()));
    lio.random = () => lio.rnd;
    lio.finish = async () => { await flush(); const r = lio.pending.shift(); if (r) r(); await flush(); };
    return lio;
  }
  const sL = new KK.Store(fakeIO(), () => t);
  await sL.sync();
  const deckL = sL.decks().overview[0];
  const names = sL.items(deckL).map((i) => i.german);
  const lio = listenIO();
  let changes = 0;
  const lp = new KK.ListenPlayer(lio, () => changes++);
  ok('listen defaults', lp.mode === 'deEn' && lp.orderBy === 'due' && lp.skipMeans === 'knew' && lp.speed === 1 && lp.gap === 3 && lp.nextGap === 1.5 && lp.repeatGap === 1.2 && lp.pauseLength === 1.5 && lp.keepScreenOn === false);
  // Due first: overdue (oldest first), then new words in list order, then words not due yet (soonest first).
  const review = (due) => Object.assign(KK.newCard(), { phase: 'review', stability: 5, difficulty: 5, due, lastReview: t - 86400000, reps: 2 });
  sL.progress.cards[KK.cardKey(KK.cardID(sL.items(deckL)[4].id, 'de2en'))] = review(t - 3600000);
  sL.progress.cards[KK.cardKey(KK.cardID(sL.items(deckL)[2].id, 'de2en'))] = review(t - 7200000);
  sL.progress.cards[KK.cardKey(KK.cardID(sL.items(deckL)[0].id, 'de2en'))] = review(t + 7200000);
  sL.progress.cards[KK.cardKey(KK.cardID(sL.items(deckL)[1].id, 'de2en'))] = review(t + 3600000);
  sL.progress.cards[KK.cardKey(KK.cardID(sL.items(deckL)[3].id, 'en2de'))] = review(t - 3600000);   // other direction: ignored
  lp.open(deckL, sL);
  const order = lp.items.map((i) => names.indexOf(i.german));
  ok('listen due first', eq(order, [2, 4, 3, 5, 1, 0]), order);
  lp.setOption('orderBy', 'list');
  ok('listen list order', eq(lp.items.map((i) => i.german), names) && lio.saved.listenOrder === 'list');
  lp.setOption('orderBy', 'shuffled');
  ok('listen shuffled', lp.items.length === 6 && !eq(lp.items.map((i) => i.german), names) && eq(lp.items.map((i) => i.german).sort(), names.slice().sort()));
  lp.setOption('orderBy', 'list');

  // German → English: German twice, then English, with the answer shown only when the English starts.
  const w0 = lp.current;
  lp.play(); await flush();
  ok('listen speaks German first', eq(lio.spoken, [[KK.speakable(w0.german), true, 0.9]]) && lp.speakingGerman === true && !lp.answerShown && lp.playing);
  ok('listen now playing hides the answer', lp.nowPlaying().title === w0.german && lp.nowPlaying().artist === '…' && lp.nowPlaying().album === 'KarteiKarte · All words');
  await lio.finish();
  ok('listen German twice', lio.spoken.length === 2 && lio.spoken[1][1] === true && !lp.answerShown);
  await lio.finish();
  ok('listen then English, answer shown', lio.spoken.length === 3 && lio.spoken[2][0] === KK.speakable(w0.english) && lio.spoken[2][1] === false && lp.answerShown && lp.nowPlaying().artist === w0.english);
  await lio.finish();
  ok('listen plays on to the next word, unrated', lp.index === 1 && lio.spoken.length === 4 && lio.spoken[3][0] === KK.speakable(lp.current.german)
    && sL.state(KK.cardID(w0.id, 'de2en')).reps === 2);

  // Hear again: before the answer, back to the word before; after it, the same word again.
  lp.back(); await flush();
  ok('listen back before answer → previous word', lp.index === 0 && lp.playing && lio.spoken[lio.spoken.length - 1][0] === KK.speakable(w0.german));
  await lio.finish(); await lio.finish();
  ok('listen answer reached', lp.answerShown);
  lp.back(); await flush();
  ok('listen back after answer → same word again', lp.index === 0 && !lp.answerShown);

  // Skipping means "I know it" (Good) by default; "Don't know" (Again) comes round again 6 words later.
  lp.skip(); await flush();
  const s0 = sL.state(KK.cardID(w0.id, 'de2en'));
  ok('listen skip = Good', s0.reps === 3 && s0.lastReview === t && lp.index === 1 && /marked as known/.test(lp.lastRated) && lp.playing);
  ok('listen skip does not touch the other direction', sL.state(KK.cardID(w0.id, 'en2de')).phase === 'new');
  const w1 = lp.current;
  lp.rate(1); await flush();
  ok('listen Again reinserted 6 later', lp.items.length === 7 && lp.items[6] === w1 && lp.index === 2 && /not known/.test(lp.lastRated), lp.items.map((i) => i.german));
  ok('listen Again rated', sL.state(KK.cardID(w1.id, 'de2en')).lapses === 1);
  lp.setOption('skipMeans', 'nothing');
  const w2 = lp.current, w2s = JSON.parse(JSON.stringify(sL.state(KK.cardID(lp.current.id, 'de2en'))));
  lp.skip(); await flush();
  ok('listen skip = nothing', eq(sL.state(KK.cardID(w2.id, 'de2en')), w2s) && lp.lastRated === null && lp.index === 3 && lio.saved.listenSkip === 'nothing');
  lp.setOption('skipMeans', 'missed');
  lp.skip(); await flush();
  ok('listen skip = missed → Again', lp.items.length === 8 && /not known/.test(lp.lastRated));

  // German → English (Audio only and Show words): repeatGap between the two German readings (1.2 s), then
  // nextGap after the English (half of gap by default). English → German keeps gap. pauseLength follows the direction.
  lio.slept.length = 0; lp.back(); await flush(); await lio.finish(); await lio.finish(); await lio.finish();
  ok('listen audio-only deEn pauses', eq(lio.slept.slice(0, 4), [150, 1200, 800, 1500]), lio.slept);
  lp.setOption('keepScreenOn', true);
  lp.setOption('repeatGap', 2);
  lio.slept.length = 0; lp.back(); await flush(); await lio.finish(); await lio.finish(); await lio.finish();
  ok('listen show-words deEn pauses', eq(lio.slept.slice(0, 4), [150, 2000, 800, 1500]) && lp.pauseKey === 'nextGap' && lio.saved.listenRepeatGap === 2, lio.slept);
  lp.setOption('pauseLength', 0.7);
  ok('listen slider edits nextGap for German → English', lp.nextGap === 0.7 && lp.gap === 3 && lio.saved.listenNextGap === 0.7);
  lp.setOption('keepScreenOn', false); lp.setOption('repeatGap', 1.2); lp.setOption('nextGap', 1.5);

  // Pause cancels everything in flight.
  lp.pause(); const before = lio.spoken.length;
  await lio.finish(); await lio.finish();
  ok('listen pause stops', !lp.playing && lio.spoken.length === before && lp.speakingGerman === null);

  // English → German: English, the pause, then German; switching restarts from the top.
  lp.setOption('mode', 'enDe');
  ok('listen mode rebuilds', lp.index === 0 && lp.items.length === 6 && lio.saved.listenMode === 'enDe' && !lp.playing);
  lio.spoken.length = 0;
  lp.play(); await flush();
  ok('listen enDe English first', lio.spoken.length === 1 && lio.spoken[0][1] === false && !lp.answerShown);
  await lio.finish();
  ok('listen enDe then German', lio.spoken.length === 2 && lio.spoken[1][1] === true && lp.answerShown);
  ok('listen enDe pause = gap', lio.slept[lio.slept.length - 1] === 3000 && lp.pauseLength === 3, lio.slept.slice(-2));
  lp.setOption('pauseLength', 4.5);
  ok('listen slider edits gap for English → German', lp.gap === 4.5 && lp.nextGap === 1.5 && lio.saved.listenGap === 4.5);
  lp.setOption('gap', 3);
  lp.rate(3); await flush();
  ok('listen rates the listening direction', sL.state(KK.cardID(lp.items[0].id, 'en2de')).reps >= 1);

  // A word the system never finishes: the 25 s watchdog carries on.
  const n0 = lio.spoken.length;
  lio.pending.shift();   // that utterance will never end
  lio.watchdog.forEach((r) => r()); await flush();
  ok('listen watchdog', lio.spoken.length === n0 + 1);
  lp.pause();

  // At the end of the deck it starts over with a fresh order.
  lp.setOption('orderBy', 'shuffled');
  lp.index = lp.items.length - 1;
  const firstBefore = lp.items.map((i) => i.id).join();
  lio.rnd = 0.9;
  lp.setOption('skipMeans', 'nothing');
  lp.skip();
  ok('listen starts over with a fresh order', lp.index === 0 && lp.items.length === 6 && lp.items.map((i) => i.id).join() !== firstBefore);

  // Speed, pause and screen are remembered; a new player picks them up.
  lp.setOption('speed', 1.4); lp.setOption('gap', 5); lp.setOption('keepScreenOn', true);
  const lp2 = new KK.ListenPlayer(listenIO(lio.saved));
  ok('listen remembers options', lp2.speed === 1.4 && lp2.gap === 5 && lp2.nextGap === 1.5 && lp2.keepScreenOn === true && lp2.mode === 'enDe' && lp2.orderBy === 'shuffled');
  ok('listen nextGap defaults to half a saved gap', new KK.ListenPlayer(listenIO({ listenGap: 5 })).nextGap === 2.5);
  ok('listen ignores bad prefs', new KK.ListenPlayer(listenIO({ listenMode: 'x', listenSpeed: 'fast' })).mode === 'deEn');
  ok('listen speech rate', Math.abs(KK.listenSpeechRate(0.6) - 0.54) < 1e-9 && Math.abs(KK.listenSpeechRate(1.4) - 1.26) < 1e-9 && KK.listenSpeechRate(1) === 0.9);
  lio.spoken.length = 0; lp.play(); await flush();
  ok('listen speed reaches the voice', Math.abs(lio.spoken[0][2] - 1.26) < 1e-9);
  lp.close();
  ok('listen close', !lp.playing && lp.items.length === 0 && lp.nowPlaying() === null && changes > 0);

  console.log(fails ? `\n${fails} of ${n} checks FAILED` : `All ${n} core checks passed.`);
  process.exit(fails ? 1 : 0);
})();
