#!/usr/bin/env bash
# Fails when any supported UI language (shared/data/languages.json) lacks a string, has a stale one, or has different
# placeholders / plural categories than the source (Spanish), on every platform (docs/I18N.md §4.1).
# Usage: scripts/check-translations.sh   (SKIP_ANDROID_LINT=1 to skip the slower `:app:lintFullDebug`)
set -euo pipefail
cd "$(dirname "$0")/.."

echo "› web (src/i18n/locales)"
(cd web/apps/web && bun test src/i18n)
echo "› server (src/locales)"
(cd server && bun test test/i18n.test.ts)
echo "› ios (*.xcstrings)"
python3 ios/tools/check_translations.py
echo "› android (res/values-*)"
(cd android && ./gradlew -q :app:testFullDebugUnitTest --tests 'com.panko.i18n.TranslationResourcesTest')
if [ -z "${SKIP_ANDROID_LINT:-}" ]; then
  (cd android && ./gradlew -q :app:lintFullDebug)
fi
echo "✓ translations complete on every platform"
