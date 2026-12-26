#!/bin/bash
# Собирает лёгкую FocusForge.app: Swift-оболочка из native/ и интерфейс из src/.
# Нужны только Command Line Tools (xcode-select --install).
#
#   scripts/build-native.sh                          → dist/native/FocusForge.app
#   scripts/build-native.sh <папка> <main.swift> <id> — сборка с другой точкой входа, для тестов
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUTPUT="${1:-$ROOT/dist/native}"
MAIN="${2:-$ROOT/native/main.swift}"
BUNDLE_ID="${3:-com.focusforge.app}"
MIN_MACOS="13.0"

APP="$OUTPUT/FocusForge.app"
CONTENTS="$APP/Contents"
WEB="$CONTENTS/Resources/web"
VERSION="$(plutil -extract version raw -o - "$ROOT/package.json")"

rm -rf "$APP"
mkdir -p "$CONTENTS/MacOS" "$WEB"

# Интерфейс: всё из src, кроме частей Electron.
(cd "$ROOT/src" && cp -R index.html styles.css app.js core renderer vendor "$WEB/")
find "$WEB" -name .DS_Store -delete
cp "$ROOT/assets/icon.icns" "$CONTENTS/Resources/icon.icns"

# Мост: модули из src/main как функции CommonJS и поверх них native/bridge.js.
{
  echo '(() => { const modules = {};'
  for name in dataStore openRouterClient; do
    echo "modules.$name = function (module, exports, require) {"
    cat "$ROOT/src/main/$name.js"
    echo '};'
  done
  cat "$ROOT/native/bridge.js"
  echo '})();'
} > "$CONTENTS/Resources/bridge.js"

cat > "$CONTENTS/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>FocusForge</string>
  <key>CFBundleDisplayName</key><string>FocusForge</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleExecutable</key><string>FocusForge</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>CFBundleDevelopmentRegion</key><string>ru</string>
  <key>CFBundleLocalizations</key><array><string>ru</string></array>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>LSMinimumSystemVersion</key><string>$MIN_MACOS</string>
  <key>LSMultipleInstancesProhibited</key><true/>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
plutil -lint -s "$CONTENTS/Info.plist"

SOURCES=()
for file in "$ROOT"/native/*.swift; do
  [ "$(basename "$file")" = main.swift ] || SOURCES+=("$file")
done
swiftc -O -target "$(uname -m)-apple-macos$MIN_MACOS" -module-name FocusForge \
  "${SOURCES[@]}" "$MAIN" -o "$CONTENTS/MacOS/FocusForge"
strip -x "$CONTENTS/MacOS/FocusForge"

# Подпись без сертификата: на Apple Silicon неподписанный код не запускается.
codesign --force --sign - "$APP"
codesign --verify --strict "$APP"
echo "Готово: $APP ($(du -sh "$APP" | cut -f1 | tr -d ' '))"
