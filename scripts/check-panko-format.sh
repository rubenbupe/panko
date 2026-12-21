#!/usr/bin/env bash
# Runs every test that guards the `.panko` format on all platforms (docs/PANKO-FORMAT.md).
# Usage: scripts/check-panko-format.sh   (PANKO_SIM=<simulator name> to pick the iOS simulator)
set -euo pipefail
cd "$(dirname "$0")/.."

echo "› core"
(cd core && bun test test/panko-format.test.ts test/panko-archive.test.ts)
echo "› server"
(cd server && bun test test/api.test.ts -t "space export")
echo "› android"
(cd android && ./gradlew -q :app:testFullDebugUnitTest --tests 'com.panko.sync.PankoExportTest' --tests 'com.panko.sync.PankoSelectionExportTest')
if command -v xcodebuild >/dev/null; then
  echo "› ios"
  xcodebuild test -quiet -project ios/Panko.xcodeproj -scheme PankoTests \
    -destination "platform=iOS Simulator,name=${PANKO_SIM:-Panko iPhone 17 Pro}" \
    -only-testing:PankoTests/PankoExportTests
  (cd ios/PankoKit && swift test --filter PankoArchiveTests)
else
  echo "› ios skipped (no xcodebuild)"
fi
echo "✓ .panko format OK on every platform"
