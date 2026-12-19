#!/usr/bin/env python3
"""Make audio review tracks from the German vocabulary spreadsheet.

For every chapter tab it writes two tracks:
  "<chapter> - 1 German to English.m4a"  German word, short gap, German again, then English
  "<chapter> - 2 English to German.m4a"  English word, pause to say the German, then the answer

Usage:
  python3 make_audio.py                       # use the words the Mac app last synced, build everything
  python3 make_audio.py --xlsx vocab.xlsx     # use a downloaded .xlsx instead
  python3 make_audio.py --only "A1 Chapter 1" # one chapter (repeatable, matches by prefix)
  python3 make_audio.py --changed             # only chapters whose words changed since the last run

Needs macOS (its built-in voices; Swift compiles a small helper on first run) and ffmpeg (`brew install ffmpeg`). Standard library only.
"""
import argparse, concurrent.futures as cf, hashlib, json, os, re, shutil, subprocess, sys, tempfile
import urllib.request, wave, zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

SHEET_ID = os.environ.get("KARTEIKARTE_SHEET_ID", "")  # only for --download; set it or pass --sheet
RATE = 22050
NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
      "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
      "rel": "http://schemas.openxmlformats.org/package/2006/relationships"}
SKIP = {"start here", "new chapter template"}


# ---------- reading the spreadsheet ----------

def read_xlsx(path):
    """Return [(tab name, [[cell, ...], ...])] for visible tabs, in order."""
    z = zipfile.ZipFile(path)
    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", NS):
            shared.append("".join(t.text or "" for t in si.iter(f"{{{NS['m']}}}t")))
    rels = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("xl/_rels/workbook.xml.rels")).findall("rel:Relationship", NS)}
    out = []
    for s in ET.fromstring(z.read("xl/workbook.xml")).find("m:sheets", NS):
        if s.get("state", "visible") != "visible":
            continue
        target = rels[s.get(f"{{{NS['r']}}}id")]
        target = target.lstrip("/") if target.startswith("/") else "xl/" + target
        rows = []
        for row in ET.fromstring(z.read(target)).iter(f"{{{NS['m']}}}row"):
            r = int(row.get("r")) - 1
            while len(rows) <= r:
                rows.append([])
            for c in row.findall("m:c", NS):
                ref = re.match(r"([A-Z]+)", c.get("r")).group(1)
                col = 0
                for ch in ref:
                    col = col * 26 + ord(ch) - 64
                v = c.find("m:v", NS)
                if c.get("t") == "s" and v is not None:
                    val = shared[int(v.text)]
                elif c.get("t") == "inlineStr":
                    val = "".join(t.text or "" for t in c.iter(f"{{{NS['m']}}}t"))
                else:
                    val = v.text if v is not None else ""
                while len(rows[r]) < col:
                    rows[r].append("")
                rows[r][col - 1] = val or ""
        out.append((s.get("name"), rows))
    return out


def chapters(tabs):
    """[(chapter name, [(german, english), ...])] for every vocabulary tab."""
    result = []
    for name, rows in tabs:
        if name.startswith("_") or name.strip().lower() in SKIP or not rows or not rows[0]:
            continue
        header = [h.strip().lower() for h in rows[0]]
        if not header[0].startswith("german"):
            continue
        en = next((i for i, h in enumerate(header) if h.startswith("english")), 1)
        words = []
        for r in rows[1:]:
            de = (r[0] if r else "").strip()
            e = (r[en] if len(r) > en else "").strip()
            if de and e:
                words.append((de, e))
        if words:
            result.append((name, words))
    return result


def app_library():
    """The newest library.json saved by the Mac app (it syncs your private sheet while signed in)."""
    home = Path.home()
    candidates = list(home.glob("Library/Containers/com.germanflashcards.*/Data/Library/Application Support/GermanFlashcards/library.json"))
    candidates.append(home / "Library/Application Support/GermanFlashcards/library.json")
    found = [c for c in candidates if c.exists()]
    return max(found, key=lambda c: c.stat().st_mtime) if found else None


def chapters_from_app(path):
    lib = json.loads(path.read_text())
    items = lib.get("items", [])
    return [(ch, [(i["german"], i["english"]) for i in items if ch in i.get("chapters", [])]) for ch in lib.get("chapters", [])]


# ---------- speech ----------

def speakable(text, german):
    t = re.sub(r"\(\+ ?(Akk|Dat|Gen)\.?\)|\+ ?(Akk|Dat|Gen)\.?", "", text)
    t = re.sub(r"\((EG|OG|DG|EBK|MHD|KI|WG)\)", "", t)
    t = t.replace("…", "").replace("...", "")
    if german:
        t = t.replace("jdn.", "jemanden").replace("jdm.", "jemandem").replace("etw.", "etwas").replace("z. B.", "zum Beispiel")
    else:
        t = t.replace("sth.", "something").replace("sb.", "somebody").replace("e.g.", "for example")
    t = re.sub(r"\s*/\s*", ", ", t)
    return re.sub(r"\s+", " ", t).strip(" ,;")


def clip_path(text, voice, rate, cache):
    return cache / (hashlib.sha1(f"{voice}|{rate}|{text}".encode()).hexdigest() + ".wav")


def clip(text, voice, rate, cache):
    """Raw 16-bit mono PCM at RATE Hz for an already-rendered clip."""
    with wave.open(str(clip_path(text, voice, rate, cache))) as w:
        return w.readframes(w.getnframes())


def speakbatch():
    """Build (once) the small Swift helper that renders many clips in one process."""
    here = Path(__file__).resolve().parent / "SpeakBatch"
    exe = here / "speakbatch"
    src = here / "main.swift"
    if not exe.exists() or exe.stat().st_mtime < src.stat().st_mtime:
        print("Building the speech helper…")
        subprocess.run(["swiftc", "-O", "-o", str(exe), str(src)], check=True)
    return exe


def render_all(jobs, rate, cache, workers):
    exe = speakbatch()
    lines = [f"{v}\t{rate}\t{clip_path(t, v, rate, cache)}\t{t.replace(chr(9), ' ').replace(chr(10), ' ')}\n" for t, v in jobs]
    chunks = [lines[i::workers] for i in range(workers)]
    procs = [subprocess.Popen([str(exe)], stdin=subprocess.PIPE, text=True) for c in chunks if c]
    for p, c in zip(procs, [c for c in chunks if c]):
        p.stdin.write("".join(c)); p.stdin.close()
    for p in procs:
        p.wait()
    missing = [j for j in jobs if not clip_path(j[0], j[1], rate, cache).exists()]
    if missing:
        sys.exit(f"{len(missing)} clips could not be spoken, e.g. {missing[0][0]!r}")


def silence(seconds):
    return b"\x00\x00" * int(RATE * seconds)


# ---------- building tracks ----------

def build(args):
    if shutil.which("ffmpeg") is None:
        sys.exit("ffmpeg is needed: brew install ffmpeg")
    out = Path(args.out).expanduser().resolve()
    out.mkdir(parents=True, exist_ok=True)
    cache = out / ".cache"
    cache.mkdir(exist_ok=True)

    if args.xlsx:
        chs = chapters(read_xlsx(Path(args.xlsx)))
    elif not args.download and (lib := app_library()):
        import datetime
        when = datetime.datetime.fromtimestamp(lib.stat().st_mtime).strftime("%d %b %H:%M")
        print(f"Using the words the app synced ({when}). Press Sync in the app first if you just added words.")
        chs = chapters_from_app(lib)
    else:
        xlsx = cache / "vocab.xlsx"
        url = f"https://docs.google.com/spreadsheets/d/{args.sheet}/export?format=xlsx"
        print("Downloading the spreadsheet…")
        try:
            data = urllib.request.urlopen(url, timeout=60).read()
        except Exception:
            data = b""
        if not data.startswith(b"PK"):
            sys.exit("Couldn't download the sheet (it's private). Open the Mac app, sign in and sync, then run this again; "
                     "or download it as .xlsx (File → Download) and pass --xlsx.")
        xlsx.write_bytes(data)
        chs = chapters(read_xlsx(xlsx))
    all_names = [c[0] for c in chs]
    if args.only:
        chs = [c for c in chs if any(c[0].lower().startswith(o.lower()) for o in args.only)]
    manifest_path = out / ".cache" / "manifest.json"
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
    if args.changed:
        chs = [c for c in chs if manifest.get(c[0]) != hashlib.sha1(json.dumps(c[1]).encode()).hexdigest()]
    if not chs:
        print("Nothing to do.")
        return
    print(f"{len(chs)} chapter(s), {sum(len(w) for _, w in chs)} words.")

    de_v, en_v = args.german_voice, args.english_voice
    jobs = set()
    for name, words in chs:
        jobs.add((f"{name}.", en_v))
        jobs.add((f"{name}. English to German.", en_v))
        jobs.add((f"{name}. German to English.", en_v))
        for de, en in words:
            jobs.add((speakable(de, True), de_v))
            jobs.add((speakable(en, False), en_v))
    todo = sorted(j for j in jobs if not clip_path(j[0], j[1], args.rate, cache).exists())
    if todo:
        print(f"Speaking {len(todo)} new clips…")
        render_all(todo, args.rate, cache, args.workers)


    def make(name, words, direction):
        pcm = bytearray()
        title_text = f"{name}. German to English." if direction == 1 else f"{name}. English to German."
        pcm += clip(title_text, en_v, args.rate, cache) + silence(1.5)
        for de, en in words:
            g = clip(speakable(de, True), de_v, args.rate, cache)
            e = clip(speakable(en, False), en_v, args.rate, cache)
            if direction == 1:   # German, gap, German, then English
                pcm += g + silence(args.repeat_gap) + g + silence(args.repeat_gap) + e + silence(args.next_gap)
            else:                # English, pause to answer, then the German
                pcm += e + silence(args.answer_pause)
                if not args.no_answer:
                    pcm += g + silence(args.next_gap)
        label = "1 German to English" if direction == 1 else "2 English to German"
        safe = re.sub(r"[/:]", "-", name)
        # Zero-pad chapter numbers so files sort in order ("A1 Chapter 01").
        safe = re.sub(r"(Chapter )(\d)\b", r"\g<1>0\2", safe)
        dest = out / f"{safe} - {label}.m4a"
        wav = Path(tempfile.mkstemp(suffix=".wav", dir=cache)[1])
        with wave.open(str(wav), "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE); w.writeframes(bytes(pcm))
        idx = all_names.index(name) if name in all_names else 0
        track = idx * 2 + direction
        cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav)]
        cover = Path(__file__).resolve().parent.parent / "Resources/Assets.xcassets/AppIcon.appiconset/icon-512.png"
        if cover.exists():
            cmd += ["-i", str(cover), "-map", "0:a", "-map", "1:v", "-c:v", "png", "-disposition:v", "attached_pic"]
        cmd += ["-c:a", "aac", "-b:a", "64k", "-ac", "1",
                "-metadata", f"title={name} – {'German → English' if direction == 1 else 'English → German'}",
                "-metadata", "album=German Vocabulary Review", "-metadata", "artist=Deutsch Flashcards",
                "-metadata", "album_artist=Deutsch Flashcards", "-metadata", "genre=Spoken Word",
                "-metadata", f"track={track}/{len(all_names) * 2}", str(dest)]
        subprocess.run(cmd, check=True)
        wav.unlink()
        return dest, len(pcm) / 2 / RATE

    with cf.ThreadPoolExecutor(max_workers=min(8, os.cpu_count() or 4)) as pool:
        futs = [pool.submit(make, n, w, d) for n, w in chs for d in (1, 2)]
        for f in cf.as_completed(futs):
            dest, secs = f.result()
            print(f"  {dest.name}  ({int(secs // 60)}:{int(secs % 60):02d})")
    for n, w in chs:
        manifest[n] = hashlib.sha1(json.dumps(w).encode()).hexdigest()
    manifest_path.write_text(json.dumps(manifest, indent=1))
    print(f"Done: {out}")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--xlsx", help="read this .xlsx instead of downloading the Google Sheet")
    p.add_argument("--sheet", default=SHEET_ID, help="Google Sheet ID (only for --download)")
    p.add_argument("--download", action="store_true", help="download the sheet directly (only works if it's shared by link)")
    p.add_argument("--out", default=str(Path(__file__).resolve().parent.parent.parent / "Audio"), help="output folder")
    p.add_argument("--only", action="append", help="chapter name prefix to build (repeatable)")
    p.add_argument("--changed", action="store_true", help="only rebuild chapters whose words changed")
    p.add_argument("--german-voice", default="Anna")
    p.add_argument("--english-voice", default="Samantha")
    p.add_argument("--rate", type=float, default=0.45, help="speaking rate, 0.0–1.0 (0.5 is normal speed)")
    p.add_argument("--workers", type=int, default=4, help="speech processes to run at once")
    p.add_argument("--repeat-gap", type=float, default=1.0, help="gap between the two German readings (s)")
    p.add_argument("--answer-pause", type=float, default=3.5, help="pause to say the German yourself (s)")
    p.add_argument("--next-gap", type=float, default=1.8, help="gap before the next word (s)")
    p.add_argument("--no-answer", action="store_true", help="English→German: don't read the German answer after the pause")
    build(p.parse_args())


if __name__ == "__main__":
    main()
