// Downloads the de.wiktionary.org pages of every verb in the Mac library (one at a time, politely) and keeps the raw
// wikitext in ~/Library/Caches/KarteiKarte-win/wikitext.json, so parity.test.js can compare Wiktionary parsing and the
// refined tables with the Swift core even when the Mac app has no wiktionary.json yet.   node test/fetch-wiktionary.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const KK = require('../src/core.js');

const CACHE = path.join(os.homedir(), 'Library', 'Caches', 'KarteiKarte-win');
const out = path.join(CACHE, 'wikitext.json');
const lib = KK.libraryFromJSON(JSON.parse(fs.readFileSync(path.join(os.homedir(), 'Library', 'Application Support', 'GermanFlashcards', 'library.json'), 'utf8')));
const infs = Array.from(new Set(lib.items.map(KK.verbParts).filter(Boolean).map((p) => p.infinitive)));
const have = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : {};
const todo = infs.filter((i) => have[i] === undefined);
console.log(`${infs.length} verbs, ${todo.length} to fetch`);
(async () => {
  const statuses = {};
  for (let i = 0; i < todo.length; i++) {
    const inf = todo[i];
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await fetch(KK.wiktionaryURL(inf), { headers: { 'User-Agent': 'KarteiKarte-Windows-tests/1.0 (personal vocabulary app)' } });
        statuses[r.status] = (statuses[r.status] || 0) + 1;
        if (r.status === 429) { await new Promise((res) => setTimeout(res, 5000 * (attempt + 1))); continue; }
        if (r.status === 200) { const j = await r.json(); have[inf] = (j.parse && j.parse.wikitext) || ''; }
        break;
      } catch (e) { break; /* try again next run */ }
    }
    if (i % 40 === 0) { fs.writeFileSync(out, JSON.stringify(have)); process.stdout.write('.'); }
    await new Promise((r) => setTimeout(r, 400));   // a polite pace
  }
  console.log('\nanswers:', JSON.stringify(statuses));
  fs.writeFileSync(out, JSON.stringify(have));
  console.log(`\nsaved ${Object.keys(have).length} pages`);
})();
