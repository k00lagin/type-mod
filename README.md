# TypeMod

Модульный zero-touch мод-загрузчик для **Type** (`open-whispr` / GigaType), созданный по той же архитектуре, что и MultiToolMod (вдохновлённой Vencord и Spicetify).
Оригинальный `app/resources/app.asar` остаётся **полностью нетронутым** — внедрение происходит через компактный загрузчик в `app/resources/app/`. Поскольку в `Type.exe` с завода включены Electron-фьюзы `OnlyLoadAppFromAsar` и `EnableEmbeddedAsarIntegrityValidation`, `cli/manage.mjs install` автоматически сохраняет бэкап оригинального подписанного бинарника в `Type.exe.orig` и переключает эти 2 фьюза в `0` (а `uninstall` полностью восстанавливает оригинал).

## Структура репозитория

```text
type\
├── app\                      # Оригинальный Type (app.asar не изменяется)
│   └── resources\app\        # Установленный стаб (package.json, loader.mjs, mod-meta.json)
└── mod-src\                  # Исходники мода
    ├── cli\manage.mjs        # CLI: install / uninstall / status
    ├── stub\loader.mjs       # Загрузчик-обёртка (выполняется до _app.asar/main.js)
    ├── main\                 # Main-процесс мода (конфиг, хуки protocol/preload/ipc/cjs, плагины)
    ├── preload\index.cjs     # Мост window.typeMod (contextBridge)
    └── renderer\             # UI-плагины, стили и пункт «Мод» со страницей настроек Type
```

## Установка и управление

Из папки `mod-src`:

```powershell
# Установить (или переустановить после обновления Type)
node .\cli\manage.mjs install

# Проверить статус и синхронизацию версий с app.asar
node .\cli\manage.mjs status

# Удалить стаб (вернуть полностью стоковый Type)
node .\cli\manage.mjs uninstall
```

Если Type находится в другой папке, передайте `--app <путь>`.

## Первый плагин: управление телеметрией (`telemetry-control`)

- **Отключена по умолчанию** на всех 4 уровнях:
  1. **Переменные окружения и модульный хук до старта `main.js`**: выставляются `GIGATYPE_TELEMETRY_ENABLED=0` и `AUTO_PROBLEM_REPORTS=false`, а также перехватываются `TelemetryService`, `TractionAnalytics` и `AutoProblemReporter` (защита даже при наличии старых флагов в `%APPDATA%\Type\.env`).
  2. **Перехват IPC**: `telemetry-capture`, `get-auto-problem-reports`, `set-auto-problem-reports`.
  3. **Сетевой фаервол в Main-процессе**: `globalThis.fetch`, `electron.net.fetch` и `electron.net.request` для:
     - PostHog (`eu.i.posthog.com/batch/`, `*.posthog.com`),
     - Traction (`stats.multitool.works/p/gigatype/events`, `stats.gigatool.app/events`, `*/telemetry/v1`),
     - Автоматических отчётов о сбоях (`stats.multitool.works/p/gigatype/reports` при `kind === "auto"`).
  4. **Chromium `session.webRequest`** + удаление кросс-продуктового маркера `telemetry/product-presence.json`.
- В окне настроек Type появляется нативный пункт **«Мод»** со стрелкой вправо, открывающий страницу настроек мода с вкладками: общим переключателем, раскрываемой детализацией по 4 каналам, счётчиком заблокированных событий, кнопкой очистки локальных очередей (`queue.jsonl`, `traction-queue.jsonl`, `problem-reports.jsonl`, `product-presence.json`) и переключателем отключения записи текстовых файлов расшифровок (`dictation-text/*.txt`, включён по умолчанию — плагин `dictation-text-guard`).
- Конфиг хранится в `%APPDATA%\Type\type-mod.json`.

## Как добавить новый плагин

1. **Main-логика**: создайте файл в `mod-src/main/plugins/<name>.mjs` с методом `setup({ config, protocol, ipc, cjs })` и зарегистрируйте в `mod-src/main/index.mjs`.
   - `protocol.addChunkPatch({ id, match, transform })` — патч любого JS/CSS-чанка фронтенда на лету в памяти.
   - `ipc.interceptOn` / `ipc.interceptHandle` / `ipc.handleMod` — перехват или добавление IPC-каналов.
   - `cjs.hook(match, transform)` — перехват любого CommonJS-модуля из `_app.asar`.
2. **UI-секция в Настройках**: создайте модуль в `mod-src/renderer/plugins/<name>.js` и зарегистрируйте его в `mod-src/renderer/bootstrap.js` через `registerSettingsSection(...)`.
3. **Стили**: добавляйте правила в `mod-src/renderer/mod.css` (изменения подхватываются без перезапуска приложения при перезагрузке окна).
