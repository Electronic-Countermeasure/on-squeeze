#!/bin/bash
# Builds "On Squeeze.app" — a double-clickable launcher for this dashboard.
# Re-run it only if you move the project folder or change the icon.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
NAME="On Squeeze"
APP="${1:-$HOME/Applications/$NAME.app}"
ICON_SRC="$REPO/scripts/app-icon.png"

case "$APP" in *.app) ;; *) echo "Target must end in .app: $APP"; exit 1 ;; esac
[ -f "$ICON_SRC" ] || { echo "Missing icon: $ICON_SRC"; exit 1; }

# A compiled AppleScript applet: macOS refuses to launch a bundle whose main
# executable is a shell script, so the applet is the wrapper that runs ours.
rm -rf "$APP"
osacompile -o "$APP" -e "do shell script \"'$REPO/scripts/launch.sh' >/dev/null 2>&1 &\""

work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
iconset="$work/icon.iconset"; mkdir -p "$iconset"
for pair in 16:icon_16x16 32:icon_16x16@2x 32:icon_32x32 64:icon_32x32@2x \
            128:icon_128x128 256:icon_128x128@2x 256:icon_256x256 512:icon_256x256@2x \
            512:icon_512x512 1024:icon_512x512@2x; do
  px="${pair%%:*}"; out="${pair#*:}"
  sips -z "$px" "$px" "$ICON_SRC" --out "$iconset/$out.png" >/dev/null
done
iconutil -c icns "$iconset" -o "$APP/Contents/Resources/applet.icns"

# osacompile ships a stock AppleScript icon in an asset catalog, and CFBundleIconName
# makes macOS read that instead of our .icns. Both have to go or the icon never shows.
P="$APP/Contents/Info.plist"
plutil -remove CFBundleIconName "$P" 2>/dev/null || true
rm -f "$APP/Contents/Resources/Assets.car"
plutil -replace CFBundleName -string "$NAME" "$P"
plutil -insert CFBundleDisplayName -string "$NAME" "$P" 2>/dev/null || plutil -replace CFBundleDisplayName -string "$NAME" "$P"
plutil -replace CFBundleIdentifier -string "local.onsqueeze.dashboard" "$P"
plutil -replace CFBundleShortVersionString -string "1.0" "$P" 2>/dev/null || true

codesign --force -s - "$APP" >/dev/null 2>&1 || true
touch "$APP"
echo "Built: $APP"
