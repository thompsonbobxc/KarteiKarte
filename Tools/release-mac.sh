#!/bin/bash
# Builds KarteiKarte for Mac and (with --publish) puts it on GitHub as a release.
#
#   Tools/release-mac.sh 1.0.1             build KarteiKarte-Mac-1.0.1.zip (version set in project.yml)
#   Tools/release-mac.sh 1.0.1 --publish   …and create the GitHub release "KarteiKarte for Mac 1.0.1" (tag mac-v1.0.1)
#
# Windows releases are made from the Windows folder (see README) and are tagged win-vX.Y.Z.
# The zip has no personal defaults (spreadsheet links): those come from Settings or Support/Personal.xcconfig.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="${1:?usage: Tools/release-mac.sh <version> [--publish]}"
PUBLISH="${2:-}"
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
OUT="$HOME/Library/Caches/KarteiKarte-build"
DD="$OUT/DerivedData"
mkdir -p "$OUT"

# Version lives in project.yml (shared by the Mac and iPhone apps).
sed -i '' -E "s/MARKETING_VERSION: \"[^\"]*\"/MARKETING_VERSION: \"$VERSION\"/" project.yml
xcodegen generate >/dev/null

xcodebuild -project KarteiKarte.xcodeproj -scheme KarteiKarte-macOS -configuration Release \
  -destination 'generic/platform=macOS' -derivedDataPath "$DD" \
  CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= \
  DEFAULT_SHEET_ID= LOOKUP_SHEET_ID= build | grep -E "error:|BUILD (SUCCEEDED|FAILED)" || true

APP="$DD/Build/Products/Release/KarteiKarte.app"
[[ -d "$APP" ]] || { echo "Build failed"; exit 1; }
xattr -cr "$APP"
codesign --force --deep --sign - "$APP"
codesign --verify --deep "$APP"

ZIP="$OUT/KarteiKarte-Mac-$VERSION.zip"
rm -f "$ZIP"
ditto -c -k --keepParent "$APP" "$ZIP"
echo "Built $ZIP"

if [[ "$PUBLISH" == "--publish" ]]; then
  gh release create "mac-v$VERSION" "$ZIP" --title "KarteiKarte for Mac $VERSION" --notes \
"**Mac version.** (Windows releases are called *KarteiKarte for Windows*.)

Download **KarteiKarte-Mac-$VERSION.zip**, unzip it and drag **KarteiKarte** into Applications.
The first time, macOS says it can't check the app: click **Done**, then **System Settings → Privacy & Security → Open Anyway**.

Needs macOS 14 (Sonoma) or newer."
  echo "Published release mac-v$VERSION"
fi
