# KarteiKarte: German flashcards for Mac, iPhone and Windows

Flashcards built from your own Google Sheet, organised into chapters and word types (nouns, verbs,
Nomen-Verb-Verbindungen …). Reviews are scheduled with **FSRS-6**, the spaced-repetition algorithm Anki uses.
Verbs have full tense tables and a tense drill; words you look up in [WortBar](https://github.com/thompsonbobxc/WortBar)
become a deck of their own.

**Which download?** Releases called **KarteiKarte for Mac** are the Mac version (tag `mac-v…`);
releases called **KarteiKarte for Windows** are the Windows version (tag `win-v…`). The iPhone app is built with Xcode.

## Installing on a Mac (from GitHub)
1. Open **[github.com/thompsonbobxc/KarteiKarte/releases](https://github.com/thompsonbobxc/KarteiKarte/releases)** and,
   under the newest **KarteiKarte for Mac** release, download **KarteiKarte-Mac-x.y.z.zip**.
2. Unzip it and drag **KarteiKarte** into **Applications**.
3. The first time, macOS says it can't check the app (it isn't registered with Apple). Click **Done**, then
   **System Settings → Privacy & Security → Open Anyway**.
4. In **KarteiKarte → Settings**, paste your Google Sheet's link and click **Sign in with Google**.

**Updates:** when a newer Mac release is on GitHub, an **Update to KarteiKarte for Mac x.y.z** link appears at the
bottom of the sidebar (and Settings → About has *Check for updates*). Needs macOS 14 or newer.

## KarteiKarte for Windows
The same app for Windows 10 and 11: decks from your Google Sheet (chapters with their word-type decks, levels, word
types and WortBar's looked-up words), FSRS reviews, verb tense tables and the tense drill, example translations,
similar words (*Ähnlich*) and opposites (*Gegenteil*) on the cards, card details with ⋯ → Edit that saves back to the
sheet, Listen mode, and the same settings. Review progress can be shared with the Mac and iPhone through an iCloud Drive folder.

### Installing
1. Open **[github.com/thompsonbobxc/KarteiKarte/releases](https://github.com/thompsonbobxc/KarteiKarte/releases)** and
   find the newest release called **KarteiKarte for Windows**. (Releases called *KarteiKarte for Mac* are the Mac version.)
2. Under *Assets*, download **KarteiKarte-Windows-Setup-x.y.z.exe** (about 130 MB) and run it.
3. Windows will probably say **"Windows protected your PC"**, because KarteiKarte isn't registered with Microsoft.
   Click **More info → Run anyway**. This happens only on the first install.
4. KarteiKarte installs for your user account (no administrator password needed), opens, and is in the Start menu and
   on the desktop. The window title shows **KarteiKarte for Windows x.y.z**.
5. Click **⚙ → Sign in with Google**. Your web browser opens Google's sign-in page; allow KarteiKarte to see and edit
   your Google Sheets, then go back to the app. Paste your sheet's link under *Vocabulary source* and click **Sync now**.

To remove it: **Settings → Apps → Installed apps → KarteiKarte → Uninstall**. Your progress stays in
`%APPDATA%\KarteiKarte` unless you delete that folder.

**Studying:** **Space** shows the answer, **→** = knew it, **←** = didn't know. With *Show Again / Hard / Good / Easy
buttons* on (Settings), **1–4** rate the card. **T** opens a verb's tenses, **Esc** closes a window, **Ctrl+R** syncs.
Read-aloud is off until you turn it on in the study window or Settings.

**Listen** plays a deck like a podcast: *Audio only*, or *Show words* (large text, and the screen stays on). **Space**
plays and pauses, **→** = know it, **←** = don't know (it comes back a few words later). The media keys on your
keyboard or headphones work too: *next* skips the word (Options → *Skipping means* decides whether that counts as
knowing it), *previous* plays it again. Speed, direction, order (due words first) and the pause are under ⚙ Options.

**German voice:** KarteiKarte uses the voices installed in Windows. If Settings shows *German voice: None installed*,
add one under **Windows Settings → Time & language → Speech → Manage voices → Add voices → Deutsch (Deutschland)**,
then restart KarteiKarte.

**Progress on Mac, iPhone and Windows:** install [iCloud for Windows](https://apps.microsoft.com/detail/9pktq5699m62)
and turn on iCloud Drive. In KarteiKarte's Settings, under *Sync progress with your Mac and iPhone*, choose the same
folder you picked on the Mac (for example *iCloud Drive › KarteiKarte*). Progress is merged card by card a
few seconds after you study, and whenever you open or close the app; the most recent review of each card wins, and a
reset counts as one. Settings shows when it last synced and has *Sync progress now*. If the shared file can't be read,
Settings says so and the file is left alone.

**Updates:** when a new Windows version is published, an **Update to KarteiKarte for Windows x.y.z** button appears at
the bottom of the deck list (and under Settings → About). One click downloads it, checks it against the checksum GitHub
publishes, installs it and restarts KarteiKarte.

### Building and releasing (on the Mac)
The Windows version is in the `Windows` folder: an [Electron](https://www.electronjs.org) app (HTML and JavaScript)
whose logic (`Windows/src/core.js`) is a line-by-line port of `Sources/Core`. It is built on this Mac; no Windows PC is
needed. `Windows/PARITY.md` lists each Mac feature, the Windows file that has it, and the Mac commit it matches.

- One-time setup: `brew install node makensis` (the GitHub CLI is already set up).
- **Google sign-in for Windows** needs its own OAuth client, because the Mac's is an iOS client: in the same Google
  Cloud project, **Clients → Create client → Application type: Desktop app** → name it *KarteiKarte Windows* → Create.
  Copy `Windows/Personal.example.json` to `Windows/Personal.json` and paste the **Client ID** and **Client secret**
  there. That file is not uploaded to GitHub; `build.sh` copies it into the app when building.
- Try it on the Mac (opens the Windows app as a window, with a Dock icon): `Windows/build.sh --run`
- Run the tests: `node Windows/test/core.test.js` and, on the Mac, `node Windows/test/parity.test.js`, which builds
  `Sources/Core` with Swift and checks that the Windows port gives the same verb tables (every verb in your library),
  sheet import, FSRS scheduling and progress.json as the Mac.
- Build and publish a new Windows version (use a higher number each time):
  `Windows/build.sh --test --release 1.0.1 --publish`. This commits the `Windows` folder, pushes, and creates the
  release *KarteiKarte for Windows 1.0.1* (tag `win-v1.0.1`) with **KarteiKarte-Windows-Setup-1.0.1.exe**. It is not
  marked as GitHub's "latest release", so the Mac's update check is unaffected.

## Building it yourself (Mac and iPhone)
1. `brew install xcodegen`, then in this folder run `xcodegen generate` to make `KarteiKarte.xcodeproj`.
2. Optional: copy `Support/Personal.example.xcconfig` to `Support/Personal.xcconfig` and put in your spreadsheet IDs,
   so your own builds start with your sheets filled in. That file is not uploaded to GitHub.
3. Open `KarteiKarte.xcodeproj`. For each target (KarteiKarte-iOS, KarteiKarte-macOS): Signing & Capabilities → Team →
   your Apple ID ("Personal Team"). Xcode → Settings → Accounts adds the Apple ID if it isn't there.
4. **Mac:** pick the macOS scheme, then ⌘R. **iPhone:** plug it in, pick it as the run destination, ⌘R. On the phone,
   allow the developer profile under Settings → General → VPN & Device Management, and turn on Developer Mode if asked.
   With a free Apple ID the iPhone app has to be re-run from Xcode every 7 days.

**Releasing the Mac version:** `Tools/release-mac.sh 1.0.1 --publish` sets the version, builds a zip without personal
defaults, and creates the GitHub release *KarteiKarte for Mac 1.0.1* (tag `mac-v1.0.1`).

## Google sign-in (one-time, about 10 minutes)
The app reads your private sheet through the Google Sheets API, and writes to it only when you save a card you edited.
1. Go to https://console.cloud.google.com, sign in, and create a project.
2. **APIs & Services → Library** → search "Google Sheets API" → **Enable**.
3. **Google Auth Platform → Branding** (or "OAuth consent screen"): app name "KarteiKarte", your email as support
   and developer contact. Audience: **External**.
4. **Audience → Test users → Add users**: add your own Gmail address (and anyone else who will sign in).
   Leave the app in "Testing". Sign-in shows "Google hasn't verified this app": choose *Continue*.
   In Testing, Google ends the sign-in after 7 days; the app then shows a "Sign in with Google again" button.
5. **Clients → Create client** → Application type **iOS** → Bundle ID `com.germanflashcards.<your Mac user name>.ios`
   → Create. Copy the **Client ID** into `Support/Google.xcconfig` after `GOOGLE_CLIENT_ID =`. The same ID works for the Mac app.

When signing in, allow KarteiKarte to **see, edit, create and delete your Google Sheets spreadsheets**: editing is
what lets a card's ⋯ → *Edit* save back to the sheet. If you signed in before editing existed, Settings shows
*Sign in again to allow editing*.

## Adding words
- Add rows to a chapter tab and press **Sync** in the app (or pull to refresh on iPhone; the app also syncs on launch).
- New chapter: duplicate the **New Chapter Template** tab and rename it, e.g. `B1 Chapter 31`. It shows up as a new deck.
- Tabs whose names start with `_` are ignored. The level (A1/A2/B1…) comes from the start of the tab name.
- Progress is tied to the German text: you can edit the English, plural, notes and so on freely
  (and when you change the German in the app's editor, the progress moves with it).

### Words looked up in WortBar
Settings → *Words looked up in WortBar* holds the link of the spreadsheet WortBar saves to. Its
**words i had to look up** tab is read directly at every sync and becomes a deck: nouns get their article and plural,
verbs their forms, multi-word lookups become phrases. Nothing needs copying, and WortBar needs no changes.

### Opening and editing a card
Click (or tap) any word in a deck's list to see both sides of its card and when each direction is next due.
**⋯ → Edit…** changes the German, Bedeutung, English, type, forms, example, similar words, opposite or notes and saves only the changed cells
to the word's row in Google Sheets (WortBar's tab included). ⋯ also opens the sheet or resets the word's progress.

### Nomen-Verb-Verbindungen
The *Nomen-Verb-Verbindungen* tab has an extra **Bedeutung** column: German | Bedeutung | English | Type | Example | Example English | Opposite | Notes,
with Type = `Nomen-Verb`. The card front is the expression (e.g. *in Kauf nehmen*); the back shows the German
Bedeutung, the English and the example with its translation. Any tab can use a Bedeutung column the same way.

### Example translations, similar verbs and opposites
Every tab has an **Example English** column for the example's translation and an **Opposite** column that fills the
card's *Gegenteil* section: `fleißig = hard-working`, several separated by `;`. Leave them empty where they don't apply.
Verbs also have a **Similar** column in the same format (`anfangen = to begin; starten = to start`): other German verbs
for the same thing, shown under the example with their English below.

## Studying
- Decks: all words, each level, each chapter, and Nouns / Verbs / Adjectives / Adverbs / Phrases.
- Click the arrow next to a chapter to study just its nouns, verbs, adjectives … (e.g. *A1 Chapter 5 · Verbs*).
- Every word has two cards: German → English and English → German (you can turn either off in Settings).
- **Cards per study session** (Settings, default 20): a session stops after that many different cards and offers
  more. *Study now* works in every deck: it takes reviews that are due plus a random pick of words you haven't tried,
  shuffled. Whatever you don't get to keeps its **to review** tag.
- **iPhone:** tap the card to see the answer, then swipe **right = knew it**, **left = didn't**.
- **Mac:** Space shows the answer; → / ← = knew it / didn't, or 1–4 = Again / Hard / Good / Easy.
  (Settings → *Show Again / Hard / Good / Easy buttons* switches between the two styles on either device.)
- Reading aloud is off by default; turn it on with the speaker button in a session or in Settings.
- **Tenses:** every verb card (and every verb in a word list) has a *Tenses* button with the full table:
  Präsens, Präteritum, Perfekt, Plusquamperfekt, Futur I/II, Konjunktiv I/II, würde + Infinitiv, Imperativ,
  with the English beside each form and the verb's preposition in place (*ich spreche über … – I talk about …*).
  Forms come from your sheet's Forms column (`spricht · sprach · hat gesprochen`); after a sync the app
  also checks each verb on Wiktionary once and keeps the result.
- **Tense drill:** on any deck with verbs, *Verb tense drill* → pick a tense. Each card shows a verb and a
  person (e.g. *Perfekt · wir*); you say the form, tap, and check it against the table. Drill cards have
  their own spaced-repetition schedule per tense.
- Nouns are coloured by gender: der blue, die red, das green.
- **Listen** plays a deck like a podcast. On iPhone it keeps going with the screen off, and the lock screen, headphones
  and car controls work (play/pause, next = skip, previous = hear again).
  - *Audio only* lets the screen turn off; *Show words* keeps it on and shows each language as it is spoken.
  - The slider sets the speed. **Options** has the direction, the order (due first, list order, shuffled) and the pause.
  - *Know it* / *Don't know* rate the word for spaced repetition; a word you don't know comes round again a few words later.
    *Skipping means* decides what the skip button counts as (default: I know it). Words that just play through aren't rated.
- To share progress between devices: Settings → *Choose a folder…* → pick the same iCloud Drive folder on each.

## Audio review tracks
```
python3 Tools/make_audio.py            # uses the words the Mac app last synced, rebuilds ../Audio
python3 Tools/make_audio.py --changed  # only chapters whose words changed
python3 Tools/make_audio.py --only "B1 Chapter 31"
```
Options: `--answer-pause 5` (longer time to answer), `--no-answer` (EN→DE without the German answer),
`--rate 0.4` (slower), `--german-voice`, `--english-voice`, `--xlsx file.xlsx` (use a downloaded copy instead).
Press Sync in the Mac app first when you've added words. Needs ffmpeg (`brew install ffmpeg`).

Two tracks per chapter:
- `… 1 German to English.m4a`: German word, pause, German again, then the English
- `… 2 English to German.m4a`: English word, a 3.5 s pause to say the German, then the German answer

**Getting them onto the iPhone:** select the files in Finder → Share → AirDrop → your iPhone → save to Files.
Or drag them into the Mac Music app and sync the playlist to the phone (Finder → iPhone → Music).
Spotify can also play them: Spotify desktop → Settings → *Show local files*, add the Audio folder,
put the tracks in a playlist and download it on the phone (needs Premium and the same Wi-Fi).

## Checking the core code
`swift run CoreTest path/to/export.xlsx` runs the FSRS and import checks.
