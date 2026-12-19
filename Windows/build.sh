#!/bin/zsh
# Builds KarteiKarte for Windows on this Mac.
#
#   ./build.sh                     build KarteiKarte-Windows-Setup-<version>.exe (in ~/Library/Caches/KarteiKarte-win/dist)
#   ./build.sh --test              run the tests (core checks, and Swift parity on a Mac), then build
#   ./build.sh --run               run the Windows app here on the Mac, to try changes quickly (opens a window and a Dock icon)
#   ./build.sh --release 1.0.1     set the version and build
#   ./build.sh --release 1.0.1 --publish
#                                  …and commit the Windows folder, push, and publish GitHub release win-v1.0.1
#                                  "KarteiKarte for Windows 1.0.1"
#
# Needs: Homebrew's node and makensis (brew install node makensis) and, for --publish, the GitHub CLI (gh).
# Google sign-in needs Personal.json (copy Personal.example.json): a Desktop-app OAuth client. It is copied into the app
# at build time and never committed. Releases leave out the default spreadsheet IDs, like the Mac release.
# Windows releases are published with --latest=false, so the Mac's "latest release" stays the Mac version.
set -e
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:$PATH"

CACHE="$HOME/Library/Caches/KarteiKarte-win"
OUT="$CACHE/dist"
REPO="thompsonbobxc/KarteiKarte"
RELEASE=""; PUBLISH=0; TEST=0; RUN=0
while (( $# )); do
  case "$1" in
    --release) RELEASE="$2"; shift ;;
    --publish) PUBLISH=1 ;;
    --test) TEST=1 ;;
    --run) RUN=1 ;;
    *) echo "Unknown option $1"; exit 1 ;;
  esac
  shift
done

# node_modules lives outside the project; the project only has a link to it.
mkdir -p "$CACHE/node_modules"
[[ -L node_modules ]] || { rm -rf node_modules; ln -s "$CACHE/node_modules" node_modules; }
[[ -d node_modules/electron ]] || npm install --no-audit --no-fund

# Build-time config (gen/config.json, git-ignored): the Google OAuth client, plus default sheets for --run only.
mkdir -p gen
node -e '
  const fs = require("fs"), run = process.argv[1] === "1";
  let p = {}; try { p = JSON.parse(fs.readFileSync("Personal.json", "utf8")); } catch (e) {}
  // Your own runs also pick up the Mac build'"'"'s personal sheet IDs (Support/Personal.xcconfig).
  let x = ""; try { x = fs.readFileSync("../Support/Personal.xcconfig", "utf8"); } catch (e) {}
  const xc = (k) => ((x.match(new RegExp("^\\s*" + k + "\\s*=\\s*(\\S+)", "m")) || [])[1] || "");
  const c = { googleClientId: p.googleClientId || "", googleClientSecret: p.googleClientSecret || "" };
  if (run) { c.defaultSheetId = p.defaultSheetId || xc("DEFAULT_SHEET_ID"); c.lookupSheetId = p.lookupSheetId || xc("LOOKUP_SHEET_ID"); }
  fs.writeFileSync("gen/config.json", JSON.stringify(c, null, 1));
  if (!/\.apps\.googleusercontent\.com$/.test(c.googleClientId) || !c.googleClientSecret)
    console.log("Note: Personal.json has no Google Desktop OAuth client, so this build cannot sign in with Google.");
' "$RUN"

if (( RUN )); then exec npx electron .; fi
if (( TEST )); then node test/core.test.js; node test/parity.test.js; fi

if [[ -n "$RELEASE" ]]; then
  [[ "$RELEASE" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Use a version like 1.0.1"; exit 1; }
  if (( PUBLISH )); then
    command -v gh >/dev/null || { echo "Install the GitHub CLI first: brew install gh"; exit 1; }
    gh auth status >/dev/null 2>&1 || { echo "Sign in to GitHub first: gh auth login"; exit 1; }
    if gh release view "win-v$RELEASE" --repo "$REPO" >/dev/null 2>&1; then
      echo "Release win-v$RELEASE already exists on GitHub. Use a higher version number."; exit 1
    fi
  fi
  npm version "$RELEASE" --no-git-tag-version --allow-same-version >/dev/null
fi
VERSION=$(node -p 'require("./package.json").version')

# The NSIS tool electron-builder downloads is Intel-only; on Apple silicon without Rosetta use Homebrew's.
for d in "$HOME"/Library/Caches/electron-builder/nsis-*/*/mac(N); do
  if [[ -f "$d/makensis" && ! -f "$d/makensis.intel" ]] && ! arch -arm64 "$d/makensis" -VERSION >/dev/null 2>&1; then
    mv "$d/makensis" "$d/makensis.intel"
    printf '#!/bin/sh\n# Apple-silicon Macs without Rosetta: use the native NSIS from Homebrew.\nunset NSISDIR\nexec /opt/homebrew/bin/makensis "$@"\n' > "$d/makensis"
    chmod +x "$d/makensis"
  fi
done

EXE="$OUT/KarteiKarte-Windows-Setup-$VERSION.exe"
rm -rf "$OUT"
build() { npx electron-builder --win --x64 --config.directories.output="$OUT" 2>&1 | grep -vE '^\s+at |node modules|traversal'; }
build
if [[ ! -f "$EXE" ]]; then build; fi   # the first build downloads NSIS; the loop above patches it, so build once more
[[ -f "$EXE" ]] || { echo "Build failed."; exit 1; }
echo "Built $EXE ($(du -h "$EXE" | cut -f1))"

if (( PUBLISH )); then
  # Commit only the Windows folder (the Mac app is worked on in the same checkout).
  git add -A .
  git diff --cached --quiet -- . || git commit -q -m "KarteiKarte for Windows $VERSION" -- .
  git pull -q --rebase origin main || { echo "git pull --rebase failed (uncommitted Mac changes?). Push and publish by hand."; exit 1; }
  git push -q origin HEAD:main
  gh release create "win-v$VERSION" "$EXE" --repo "$REPO" --target "$(git rev-parse HEAD)" --latest=false \
    --title "KarteiKarte for Windows $VERSION" \
    --notes "**Windows version.** (Releases called *KarteiKarte for Mac* are the Mac version.)

Download **KarteiKarte-Windows-Setup-$VERSION.exe** below and run it. Windows may say it protected your PC: click **More info → Run anyway** (KarteiKarte isn't registered with Microsoft). It installs for your user account only, no administrator password needed, and puts KarteiKarte in the Start menu and on the desktop.

Installed copies update themselves: an **Update to KarteiKarte for Windows x.y.z** button appears in the app when a new version is out.

Needs Windows 10 or 11 (64-bit)."
  echo "Published: https://github.com/$REPO/releases/tag/win-v$VERSION"
elif [[ -n "$RELEASE" ]]; then
  open -R "$EXE"
fi
