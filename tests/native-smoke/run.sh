#!/bin/bash
# Собирает оболочку с тестовой точкой входа и прогоняет два запуска на временных данных.
# SMOKE_HIDDEN_SECONDS=60 — дольше держать окно скрытым, SMOKE_NETWORK=1 — проверить ответ OpenRouter.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/focusforge-native-smoke.XXXXXX")"
# Свой идентификатор у каждого прогона: иначе параллельный запуск сочтёт себя второй копией и выйдет.
ID="com.focusforge.app.smoke$$"
trap 'rm -rf "$WORK"; defaults delete "$ID" >/dev/null 2>&1 || true' EXIT

"$ROOT/scripts/build-native.sh" "$WORK" "$ROOT/tests/native-smoke/main.swift" "$ID"
BINARY="$WORK/FocusForge.app/Contents/MacOS/FocusForge"
export SMOKE_DIR="$WORK/data"

echo '--- основной сценарий'
"$BINARY"

echo '--- повреждённый data.json'
# Копия снимается на начало дня: так она выглядела бы завтра.
cp "$SMOKE_DIR/data.json" "$SMOKE_DIR/data.backup-$(date -v+1d +%Y-%m-%d).json"
printf '{"sessions": [' > "$SMOKE_DIR/data.json"
SMOKE_SCENARIO=recovery "$BINARY"
[ "$(plutil -extract stats.totalXP raw -o - "$SMOKE_DIR/data.json")" = 777 ] || { echo 'FAIL изменение перед выходом потеряно'; exit 1; }
echo 'ok   изменение перед самым выходом сохранено'
ls "$SMOKE_DIR" | grep -q '^data.corrupt-' || { echo 'FAIL повреждённый файл не сохранён'; exit 1; }
echo 'ok   повреждённый файл сохранён рядом'
echo 'PASS'
