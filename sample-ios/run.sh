#!/bin/bash
# Builds the Shop sample with its Xcode project (Shop.xcodeproj), installs it on a simulator and launches it.
# In Xcode instead: open Shop.xcodeproj, put your key in Product > Scheme > Edit Scheme > Run > Arguments, press Run.
#
#   sample-ios/run.sh [CLIENT_KEY] [more launch args, e.g. -suVersion 2.0.0 -suBuild 7 -suCountry DE]
#
# CLIENT_KEY defaults to the mock server: http://su_test_abcdefgh12345678@localhost:8791
#   (node spec/mock-server.mjs --port 8791)
# Launch args (see Shop/ShopApp.swift): -suVersion / -suBuild send another app version and build to the server,
#   -suCountry sends a two-letter country instead of the one of the IP address.
# Environment:
#   SIM=<udid>      the simulator to use (default: the booted one)
#   FRESH=1         uninstall first: no cached values, no saved language (a first launch)
#   CONSOLE=1       stay attached and print the app's stdout (SUSAMPLE lines); Ctrl-C detaches
#   NO_LAUNCH=1     build and install only
#   OUT=<dir>       build folder (default: $TMPDIR/skipupdate_sample)
# While it runs, instead of tapping: xcrun simctl spawn <udid> notifyutil -p com.skipupdate.sample.refresh
#   (or ….language.de, ….count.3; see Shop/TestHooks.swift)
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TEMP="${TMPDIR:-/tmp}"
OUT="${OUT:-${TEMP%/}/skipupdate_sample}"
SIM="${SIM:-booted}"
KEY="${1:-http://su_test_abcdefgh12345678@localhost:8791}"
[ $# -gt 0 ] && shift
BUNDLE_ID="com.skipupdate.sample"

if [ "$SIM" = booted ]; then
    SIM="$(xcrun simctl list devices booted | grep -Eo '[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}' | head -1 || true)"
    if [ -z "$SIM" ]; then
        echo "No booted simulator; boot one (xcrun simctl boot <udid>) or pass SIM=<udid>"
        exit 1
    fi
fi

# 1. Build: the app and the SDK (../sdk-ios, a local Swift package), with the bundled defaults and images.
xcodebuild -project "$HERE/Shop.xcodeproj" -scheme Shop -configuration Debug \
    -destination "platform=iOS Simulator,id=$SIM" -derivedDataPath "$OUT" -quiet build
APP="$OUT/Build/Products/Debug-iphonesimulator/Shop.app"
echo "Built $APP"

# 2. Install and launch.
if [ "${FRESH:-0}" = 1 ]; then xcrun simctl uninstall "$SIM" "$BUNDLE_ID" 2>/dev/null || true; fi
xcrun simctl install "$SIM" "$APP"
[ "${NO_LAUNCH:-0}" = 1 ] && exit 0
LAUNCH=(xcrun simctl launch --terminate-running-process)
[ "${CONSOLE:-0}" = 1 ] && LAUNCH+=(--console-pty)
"${LAUNCH[@]}" "$SIM" "$BUNDLE_ID" -suKey "$KEY" "$@"
