# KarteiKarte for Windows: parity with the Mac app

The Windows app is a port of the Mac app's Swift code. This file records which Mac commit it matches and where each
feature lives, so later Mac changes can be ported.

**Matches Mac commit:** `83877c5` (1.4.0: similar verbs on cards), 2026-12-31
**Windows version:** 1.0.0

To see what has changed on the Mac since then:

```bash
git log --oneline 83877c5..HEAD -- Sources
```

Port those commits, update the commit above, bump the Windows patch version and release
(`./build.sh --test --release 1.0.1 --publish`).

## Features

| Mac feature | Mac source | Windows file |
|---|---|---|
| Word types, gender colours, card IDs, decks (all / level / chapter / type / chapter › type), levels | `Core/Models.swift` | `src/core.js` (Models) |
| FSRS-6 scheduling: default weights, 90 % retention, learning steps 1 m / 10 m, relearning 10 m, fuzz, interval previews | `Core/FSRS.swift` | `src/core.js` (FSRS) |
| Sheet import, standard tabs (German / English / Type / Plural / Forms / Example / Example English / Similar / Opposite / Notes / Bedeutung, any order) | `Core/SheetImporter.swift` | `src/core.js` (SheetImporter) |
| WortBar's "words i had to look up" tab: German side, article, plural, verb forms, phrases | `Core/SheetImporter.swift` | `src/core.js` (`itemFromRow`, `verbFormsFromWortBar`) |
| Skipped tabs (`_…`, hidden, Start Here, New Chapter Template), merging a word across chapters | `Core/SheetImporter.swift` | `src/core.js` (`libraryFrom`) |
| Google Sheets API: read all tabs, tab list, one tab's values, batch write, error messages | `Core/SheetsAPI.swift` | `src/core.js` (SheetsAPI), requests made in `main.js` (`http`) |
| .xlsx import and public-link download | `Core/XLSXReader.swift`, `SheetImporter.download` | `src/xlsx.js`, `main.js` (`xlsx:download`, `xlsx:import`) |
| Store: decks, sub-decks, stats, "to review" = untried + due | `Core/Store.swift` | `src/core.js` (Store) |
| Study sessions: due cards plus a random pick of untried ones (a quarter reserved for new), shuffled, EN→DE only after DE→EN, practising ahead when nothing is left; no daily limit | `Core/Store.swift` (`session`, `learning`) | `src/core.js` (`Store.session`, `Store.learning`) |
| Sync with Google Sheets (signed in or by public link), sync message, auto-sync on open and focus (10 min) | `Core/Store.swift`, `App/KarteiKarteApp.swift` | `src/core.js` (`Store.sync`), `src/app.js` (`autoSync`) |
| Edit write-back (only changed cells, new header columns, both layouts) and progress migration on rename | `Core/Store.swift` (`update`, `replace`) | `src/core.js` (`Store.update`, `Store.replace`) |
| progress.json (same format) | `Core/Store.swift` (`ProgressFile`) | `src/core.js` (progress JSON) |
| Shared progress folder: merged card by card, written about 4 s after an answer, on open, focus, Sync and quit; a file that can't be read is reported and never overwritten. The Mac uses file coordination; Windows checks just before replacing the file that it is still the one it read, and merges again if not | `Core/ProgressSync.swift`, `Core/Store.swift` (`syncProgress`) | `src/core.js` (`syncProgress`, `exchange`, `hasNews`, `strictProgress`), `src/shared.js`, `main.js` (`shared:*`, `beforeLeaving`) |
| Reset progress for a word or a deck (kept as a new card with `lastReview` = now, so other devices take it over) | `Core/Store.swift` | `src/core.js`, `src/app.js` (⋯ menus) |
| Verb conjugator, irregular verbs, separable / reflexive / complement verbs, Wiktionary refinement and cache | `Core/Verbs.swift` | `src/core.js` (Verbs), `Store.enrichVerbs` |
| Prepositions in place ("spreche über …", heading "sprechen über (+ Akk.)"), dative reflexives (merke mir) | `Core/Verbs.swift` (`fullInfinitive`, `prepositionSlot`, `dativeReflexives`) | `src/core.js` (same names, `DATIVE_REFLEXIVES`) |
| English beside every verb form | `Core/EnglishVerbs.swift` | `src/core.js` (`EnglishVerb`, `firstMeaning`) |
| Separable verbs: prefix from the er-form or the Präteritum, one-piece er-forms split, Wiktionary's prefix adopted only when the participles match (else the sheet's forms are kept), "–" counts as missing | `Core/Verbs.swift` (`parts`, `refine`), `Core/SheetImporter.swift` (`verbForms(fromWortBar:)`) | `src/core.js` (`verbParts`, `refine`, `verbFormsFromWortBar`) |
| Wiktionary requests: app User-Agent, up to 2 retries after 429 / 5xx using Retry-After, stop after 3 failed batches in a row | `Core/Verbs.swift` (`WiktionaryVerbs.fetch`), `Core/Store.swift` (`enrichVerbs`) | `src/core.js` (`WIKTIONARY_UA`, `Store.fetchWiktionary`, `Store.enrichVerbs`), `main.js` (`http` passes Retry-After) |
| Sidebar: Study / Chapters (with word-type sub-decks) / Word types, "to review" badges (blue: some due, green: only untried, ✓: nothing), error with "Sign in again" | `App/ContentView.swift` | `src/app.js` (`renderSidebar`) |
| Deck view: Due again / Not tried yet / Learned, Study now, Listen, verb tense drill menu, search, word list with "to review" tags | `App/ContentView.swift` (`DeckView`, `WordRow`) | `src/app.js` (`renderMain`) |
| Study: Space reveals, ← / → didn't know / knew it, 1–4 with the four-button option, T opens tenses, read-aloud off by default, session size, "Study N more", "Practise again", waiting timer with "Study more now" | `App/StudyView.swift` | `src/app.js` (Study) |
| Tense drill cards, answer with its English | `App/StudyView.swift` (`tenseContent`) | `src/app.js` (`tenseContent`) |
| Tense table with tense chips, English column (underneath when it doesn't fit) and highlighted row | `App/ConjugationView.swift` | `src/app.js` (`renderTenses`) |
| Card detail (front, back with the example's translation, review state) with ⋯ → Edit…, Open in Google Sheets, Reset | `App/CardDetailView.swift` | `src/app.js` (`renderDetail`) |
| Ähnlich box above the Gegenteil box: similar words on one line (click to hear them), their English below | `Core/Models.swift` (`RelatedWord`), `App/CardDetailView.swift` (`SimilarView`) | `src/core.js` (`parseRelated`), `src/app.js` (`similarView`) |
| Gegenteil box on the answer side and in card details: "neu = new; jung = young", click to hear | `Core/Models.swift` (`RelatedWord`), `App/CardDetailView.swift` (`OppositeView`) | `src/core.js` (`parseRelated`), `src/app.js` (`oppositeView`) |
| Edit card form with every field labelled | `App/CardDetailView.swift` (`EditCardView`) | `src/app.js` (`renderEdit`) |
| Settings: Google account, sheet link, Sync now, import .xlsx, WortBar sheet link, cards per session, target recall, read aloud, four buttons, directions, sync folder with last sync, Sync progress now and errors, version, updates | `App/SettingsView.swift` | `src/app.js` (`renderSettings`) |
| Listen like a podcast (7ba8fce): DE→EN / EN→DE, order (due first, list, shuffled), pause, speed 0.6–1.4×, starts over with a fresh order at the end | `App/ListenView.swift` (`ListenPlayer`) | `src/core.js` (`ListenPlayer`) |
| Listen pauses (7dcd1ca, 4696e34): German → English (both screen modes) waits `repeatGap` (listenRepeatGap, 1.2 s) between the two German readings and `nextGap` (listenNextGap, half of the pause by default) after the English; English → German keeps `gap` (listenGap) as time to say the German. Options has labelled sliders with a 0.1 s step (0.4–4 s, 0.4–8 s) | `App/ListenView.swift` (`repeatGap`, `nextGap`, `pauseLength`, `pause(_:_:_:)`) | `src/core.js` (`ListenPlayer.pauseLength`), `src/app.js` (`renderListenOptions`) |
| Listen ratings: Know it (→) / Don't know (←), skip means I know it / I don't know it / nothing, Again comes back 6 words later, words that play through are not rated | `App/ListenView.swift` (`rate`, `skip`) | `src/core.js` (`ListenPlayer.rate`) |
| Listen screen: Audio only / Show words (large text, each language revealed and highlighted as it is spoken), Listening options sheet | `App/ListenView.swift` (`ListenView`) | `src/app.js` (`renderListen`, `renderListenOptions`) |
| Lock screen, headphone and car controls (next = skip, previous = hear again or the word before) | `App/ListenView.swift` (`MPRemoteCommandCenter`, now playing) | `src/app.js` (Media Session API with a silent track, so the keyboard's and headphones' media keys and the Windows media flyout work) |
| Screen-off playback / keep screen on in Show words | `App/ListenView.swift` (background audio, `isIdleTimerDisabled`) | `main.js` (`powerSaveBlocker`: display kept on in Show words, app kept running while Audio only plays) |
| Text-to-speech with the best German and English voices, cleaned-up text | `App/Speech.swift` | `src/app.js` (`Speaker`, Windows voices), `src/core.js` (`speakable`) |
| Sign in with Google (PKCE; the Mac uses an iOS client, Windows a Desktop client with a loopback redirect) | `App/GoogleAuth.swift` | `main.js` (Sign in with Google) |
| Version shown as "KarteiKarte for … x.y.z", update check (Mac: `mac-v*`, Windows: `win-v*`, installed in one click after a checksum check) | `App/AppInfo.swift` | `main.js` (updates), `src/app.js` (sidebar button, About) |

Not ported because Windows doesn't need them: the sandbox data migration (`AppInfo.swift`) and the audio-track tools
(`Tools/make_audio.py`, `Tools/SpeakBatch`).

## Checks

- `node test/core.test.js`: the Mac's CoreTest cases plus the Store with a fake Google Sheets and the Listen player
  with a fake voice (order, what is spoken when, ratings, Again reinsertion, starting over, options), and two devices
  sharing a real folder (resets, simultaneous saves, broken files).
- `node test/parity.test.js` (Mac only): builds the Mac's `Sources/Core` with `test/swift/main.swift` and compares
  import, every verb table in your library with its English (rule-based and Wiktionary-refined), extra translations,
  Wiktionary parsing, FSRS and the progress.json round trip with the JavaScript port. It also lets the Mac's
  `ProgressSync` merge into a folder Windows wrote. Study sessions are random, so only their rules are tested.
