# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Проект

FocusForge — desktop-приложение для macOS. Pomodoro-таймер с задачником, геймификацией (XP, уровни, стрики) и AI-итогами дня через OpenRouter. UI и тексты — на русском.

Интерфейс (`src/`) один, оболочек две:
- **нативная** (`native/`, Swift + WKWebView, ~0,4 МБ) — для ежедневного использования;
- **Electron** (`src/main.js`, `src/preload.js`) — для разработки, UI-теста и релизов на GitHub.

Требования: Node.js ≥ 22, CommonJS (`"type": "commonjs"` в package.json).

## Команды

- `npm start` — запуск в dev-режиме (`electron src/main.js`) на отдельных данных `FocusForge-dev`.
- `npm run build:native` — нативная сборка в `dist/native/FocusForge.app`. Нужны только Command Line Tools.
- `npm test` — unit-тесты (`node --test`). Таймер проверяется через `tests/helpers/appHarness.js`: настоящий `app.js` в `node:vm` с управляемыми часами.
- `tests/native-smoke/run.sh` — проверка нативной оболочки на временных данных.
- `NODE_PATH=<каталог с playwright> node tests/electron-smoke.cjs` — UI-тест Electron. Во время прогона не переключай окна: перетаскивание чувствительно к фокусу.
- `npm run build:mac` — сборка DMG через electron-builder.
- Релиз — тег `v*` → GitHub Actions (`.github/workflows/release.yml`) собирает `.app` на `macos-latest`, архивирует `FocusForge-<version>-mac.zip` и публикует GitHub Release.

Линтеров и форматтеров в проекте нет. При добавлении не ставь зависимости без подтверждения пользователя.

## Архитектура

### Нативная оболочка (`native/`)

- `bridge.js` даёт странице тот же `window.api`, что и `preload.js`. `scripts/build-native.sh` оборачивает `dataStore.js` и `openRouterClient.js` в функции CommonJS, поэтому логика данных и AI живёт в одном месте. Новая функция Node в этих файлах требует замены в `nodeModules` внутри `bridge.js`.
- Новый метод `window.api` добавляй в `preload.js`, `main.js`, `bridge.js`, `HostBridge.swift` и `appHarness.js`.
- `DataFolder.swift` принимает только имена `data*.json` из белого списка, `HostBridge.swift` открывает только `https://openrouter.ai`. Не смягчай эти проверки без явной причины.
- Красная кнопка прячет окно, а не закрывает: таймер живёт на странице. Поэтому перезагрузки страницы нет ни в меню, ни в контекстном меню.
- О конце отрезка страница узнаёт сама, а `TimerHost.swift` подстраховывает её на случай, если скрытое окно притормозили.

Классическое разделение Electron на main / preload / renderer. Renderer работает в sandbox (`nodeIntegration: false`, `contextIsolation: true`).

### Main process (`src/main.js`)

- Создаёт frameless-окно не меньше 1100×720 (кастомные traffic lights в `index.html`).
- Регистрирует IPC-хендлеры (whitelist): `data:load`, `data:save`, `data:notices`, `ai:request`, `openrouter:config`, `image:save`, `clipboard:copy`, `timer:state`, `timer:finished`, `timer:slept`, `external:open`, `window:minimize`, `window:close`.
- `external:open` **намеренно** разрешает только URL `https://openrouter.ai/…` — при расширении валидации не смягчай проверку без явной причины.
- `image:save` сейчас никем не вызывается. Получает dataURL, режет префикс `data:image/png;base64,` и пишет через `dialog.showSaveDialog` + `fs.writeFile`.
- Dock badge используется для отображения оставшегося времени активного таймера.

### Preload (`src/preload.js`)

Единственная точка контакта renderer ↔ main. Экспортирует `window.api` через `contextBridge.exposeInMainWorld`. Любой новый IPC-канал должен быть добавлен и в `main.js` (handle), и сюда (invoke), иначе renderer его не увидит.

### Хранилище (`src/main/dataStore.js`)

- JSON-файл `~/Library/Application Support/FocusForge/data.json` (из исходников — `FocusForge-dev`).
- `data.backup-<дата>.json` — снимок на начало дня, хранятся последние семь. Сбой копии не прерывает загрузку и сохранение.
- Нечитаемый `data.json` переименовывается в `data.corrupt-<время>.json`, данные берутся из свежей копии. Если файл изменила другая программа, её версия откладывается в `data.conflict-<время>.json`. О таких событиях renderer узнаёт через `takeNotices()`.
- Форма: `{ sessions: [], tasks: [], stats: { totalXP, level, currentStreak, bestStreak, lastActiveDate }, settings: { workDuration, breakDuration, apiKey, layout?, quote?, daily? } }`.
- `mergeWithDefaults` выполняет роль мягкой миграции — при добавлении новых полей обязательно обнови `createDefaultData` и `mergeWithDefaults`, иначе у существующих пользователей поле останется undefined.
- Сохранение — всегда полная перезапись файла: временный файл, сброс на диск, rename.
- `apiKey` OpenRouter хранится здесь в открытом виде, как пользовательская настройка.

### OpenRouter-клиент (`src/main/openRouterClient.js`)

- POST `https://openrouter.ai/api/v1/chat/completions`, модель по умолчанию `openai/gpt-4o-mini`.
- Системный промпт формирует структуру отчёта (достижение дня / паттерн / совет), он жёстко задан в `buildRequestBody` — меняется вместе с UX.
- Бросает `AIRequestError` с кодами `offline` / `timeout` / `invalid-key` / `unknown` / `invalid-response`; renderer показывает `error.message` в истории.

### Core (`src/core/gamification.js`)

- UMD-модуль: одновременно CommonJS-экспорт и `window.FocusForgeCore`. Это нужно, потому что файл подключается и в renderer через `<script>`, и теоретически доступен из Node. При правке сохраняй оба пути экспорта.
- Константы `TASK_XP = 25`, `PRODUCTIVE_DAY_SESSIONS = 4` и таблица `LEVELS` — это источник правды для геймификации. XP дают закрытые задачи, не помидоры.
- Стрик продлевается только если вчерашний день был «продуктивным» (≥ `PRODUCTIVE_DAY_SESSIONS` сессий) и предыдущая активная дата равна вчерашнему дню; иначе сбрасывается в 0.

### Renderer (`src/app.js`, `src/index.html`, `src/styles.css`)

- Ванильный JS без фреймворков и без сборщика. Модули подключаются через `<script>` напрямую.
- В `bindElements` все элементы с `id` автоматически попадают в словарь `elements` — новые узлы достаточно пометить `id`, отдельная регистрация не нужна.
- Состояние UI держится в module-level переменных (`data`, `timer`, `mode`, `isRunning`, `remainingSeconds`, `aiReportText` и т.д.). Любое изменение сохраняемых данных — через `saveData()`, который возвращает нормализованную копию из main-процесса.
- Списки задач и Daily пересоздаются при каждом `render()`. Не держи долгоживущие ссылки на их строки.
- Дата помидора (`sessionDate`) фиксируется на старте отрезка. Большой разрыв между тиками проверяется через `getSleptMs()`: сон Mac ставит рабочий отрезок на паузу.
- `AudioContext` включён только на время сигнала: открытый звук не даёт Mac засыпать.
- Весь пользовательский ввод экранируется через `escapeHTML` перед вставкой в innerHTML.

### Vendor (`src/vendor/`)

`confetti.browser.js` лежит в репозитории как локальная копия (не через npm). Апдейтить — ручной заменой файла, не добавляй её в зависимости.

## Правила поведения для этого репозитория

- Перед любым изменением кода сначала показывай план (3–5 пунктов) и жди подтверждения — см. глобальный CLAUDE.md пользователя.
- Коммиты на русском, Conventional Commits (тип/scope на английском, заголовок и тело на русском). Без `Co-Authored-By`.
- Не добавляй npm-зависимости без подтверждения — проект намеренно минимальный (только `electron` + `electron-builder` в devDependencies).
- Не трогай `package-lock.json` вручную.
