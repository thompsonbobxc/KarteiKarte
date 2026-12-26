# KarteiKarte for Windows: parity with the Mac app

The Windows app is a port of the Mac app's Swift code. This file records which Mac commit it matches and where each
feature lives, so later Mac changes can be ported.

**Matches Mac commit:** `24a9d2c` (Keep the prefix of separable verbs in every tense, Mac 1.0.1), 2026-12-26
**Windows version:** 1.0.0

To see what has changed on the Mac since then:

```bash
git log --oneline 24a9d2c..HEAD -- Sources
```

Port those commits, update the commit above, bump the Windows patch version and release
(`./build.sh --test --release 1.0.1 --publish`).

## Features

| Mac feature | Mac source | Windows file |
|---|---|---|
| Word types, gender colours, card IDs, decks (all / level / chapter / type / chapter › type), levels | `Core/Models.swift` | `src/core.js` (Models) |
| FSRS-6 scheduling: default weights, 90 % retention, learning steps 1 m / 10 m, relearning 10 m, fuzz, interval previews | `Core/FSRS.swift` | `src/core.js` (FSRS) |
| Sheet import, standard tabs (German / English / Type / Plural / Forms / Example / Notes / Bedeutung, any order) | `Core/SheetImporter.swift` | `src/core.js` (SheetImporter) |
| WortBar's "words i had to look up" tab: German side, article, plural, verb forms, phrases | `Core/SheetImporter.swift` | `src/core.js` (`itemFromRow`, `verbFormsFromWortBar`) |
| Skipped tabs (`_…`, hidden, Start Here, New Chapter Template), merging a word across chapters | `Core/SheetImporter.swift` | `src/core.js` (`libraryFrom`) |
| Google Sheets API: read all tabs, tab list, one tab's values, batch write, error messages | `Core/SheetsAPI.swift` | `src/core.js` (SheetsAPI), requests made in `main.js` (`http`) |
| .xlsx import and public-link download | `Core/XLSXReader.swift`, `SheetImporter.download` | `src/xlsx.js`, `main.js` (`xlsx:download`, `xlsx:import`) |
| Store: decks, sub-decks, stats, queue (due first, then new, DE→EN first), new words per day, cards per session | `Core/Store.swift` | `src/core.js` (Store) |
| Sync with Google Sheets (signed in or by public link), sync message, auto-sync on open and focus (10 min) | `Core/Store.swift`, `App/KarteiKarteApp.swift` | `src/core.js` (`Store.sync`), `src/app.js` (`autoSync`) |
| Edit write-back (only changed cells, new header columns, both layouts) and progress migration on rename | `Core/Store.swift` (`update`, `replace`) | `src/core.js` (`Store.update`, `Store.replace`) |
| progress.json (same format) and the shared progress folder, merged card by card | `Core/Store.swift` (`ProgressFile`, sync folder) | `src/core.js` (progress JSON, `pullSharedProgress`, `saveProgress`), `main.js` (`shared:*`) |
| Reset progress for a word or a deck | `Core/Store.swift` | `src/core.js`, `src/app.js` (⋯ menus) |
| Verb conjugator, irregular verbs, separable / reflexive / complement verbs, Wiktionary refinement and cache | `Core/Verbs.swift` | `src/core.js` (Verbs), `Store.enrichVerbs` |
| Separable verbs: prefix from the er-form or the Präteritum, one-piece er-forms split, Wiktionary's prefix adopted only when the participles match (else the sheet's forms are kept), "–" counts as missing | `Core/Verbs.swift` (`parts`, `refine`), `Core/SheetImporter.swift` (`verbForms(fromWortBar:)`) | `src/core.js` (`verbParts`, `refine`, `verbFormsFromWortBar`) |
| Wiktionary requests: app User-Agent, up to 2 retries after 429 / 5xx using Retry-After, stop after 3 failed batches in a row | `Core/Verbs.swift` (`WiktionaryVerbs.fetch`), `Core/Store.swift` (`enrichVerbs`) | `src/core.js` (`WIKTIONARY_UA`, `Store.fetchWiktionary`, `Store.enrichVerbs`), `main.js` (`http` passes Retry-After) |
| Sidebar: Study / Chapters (with word-type sub-decks) / Word types, due badges, error with "Sign in again" | `App/ContentView.swift` | `src/app.js` (`renderSidebar`) |
| Deck view: Due / New / Learned, Study now / ahead, Listen, verb tense drill menu, search, word list | `App/ContentView.swift` (`DeckView`, `WordRow`) | `src/app.js` (`renderMain`) |
| Study: Space reveals, ← / → didn't know / knew it, 1–4 with the four-button option, T opens tenses, read-aloud off by default, session size, "Keep going", "Learn 10 more", waiting timer | `App/StudyView.swift` | `src/app.js` (Study) |
| Tense drill cards | `App/StudyView.swift` (`tenseContent`) | `src/app.js` (`tenseContent`) |
| Tense table with tense chips and highlighted row | `App/ConjugationView.swift` | `src/app.js` (`renderTenses`) |
| Card detail (front, back, review state) with ⋯ → Edit…, Open in Google Sheets, Reset | `App/CardDetailView.swift` | `src/app.js` (`renderDetail`) |
| Edit card form with every field labelled | `App/CardDetailView.swift` (`EditCardView`) | `src/app.js` (`renderEdit`) |
| Settings: Google account, sheet link, Sync now, import .xlsx, WortBar sheet link, cards per session, new per day, target recall, read aloud, four buttons, directions, sync folder, version, updates | `App/SettingsView.swift` | `src/app.js` (`renderSettings`) |
| Listen mode (DE→EN and EN→DE, pause, shuffle, Space) | `App/ListenView.swift` | `src/app.js` (Listen) |
| Text-to-speech with the best German and English voices, cleaned-up text | `App/Speech.swift` | `src/app.js` (`Speaker`, Windows voices), `src/core.js` (`speakable`) |
| Sign in with Google (PKCE; the Mac uses an iOS client, Windows a Desktop client with a loopback redirect) | `App/GoogleAuth.swift` | `main.js` (Sign in with Google) |
| Version shown as "KarteiKarte for … x.y.z", update check (Mac: `mac-v*`, Windows: `win-v*`, installed in one click after a checksum check) | `App/AppInfo.swift` | `main.js` (updates), `src/app.js` (sidebar button, About) |

Not ported because Windows doesn't need them: the sandbox data migration (`AppInfo.swift`) and the audio-track tools
(`Tools/make_audio.py`, `Tools/SpeakBatch`).

## Checks

- `node test/core.test.js`: the Mac's CoreTest cases plus the Store with a fake Google Sheets.
- `node test/parity.test.js` (Mac only): builds the Mac's `Sources/Core` with `test/swift/main.swift` and compares
  import, every verb table in your library (rule-based and Wiktionary-refined), Wiktionary parsing, FSRS and the
  progress.json round trip with the JavaScript port.
