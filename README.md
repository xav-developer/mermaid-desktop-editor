# Mermaid Desktop Editor

Автономный кроссплатформенный редактор Mermaid-диаграмм: Electron + Vue 3 + TypeScript (strict) + CodeMirror 6 + официальный `mermaid@12.2.0`.

Работает полностью offline: без сервера, аккаунта, телеметрии и сетевых запросов. Все ресурсы, включая движок Mermaid, входят в поставку.

![Светлая тема](docs/screenshots/light.png)

---

## Возможности

- Редактирование `.mmd` / `.mermaid` с подсветкой синтаксиса, номерами строк, поиском/заменой, автоотступами и Undo/Redo.
- Живой предпросмотр с debounce 300 мс, защитой от гонок устаревших рендеров и понятными ошибками без потери текста.
- Все **33 типа диаграмм** `mermaid@12.2.0` + служебный `info` — матрица с проверкой рендера (`docs/mermaid-matrix.md`).
- Масштабирование, панорамирование, «Вписать в экран», светлая и тёмная темы.
- Несколько вкладок, `Save` / `Save As`, подтверждение закрытия, восстановление сессии и crash-safe восстановление несохранённых буферов.
- Отслеживание внешних изменений файлов: чистая вкладка обновляется автоматически, при конфликте предлагается безопасный выбор без потери правок.
- Экспорт SVG и PNG (масштаб 1×/2×/3×, фон: тема / белый / прозрачный), полная диаграмма, а не только видимая часть.
- Безопасный рендеринг недоверенного Mermaid-кода: `securityLevel: strict`, CSP, sandbox renderer, санитизация SVG, запрет внешних ссылок и JS.

---

## Установка

Готовые артефакты публикуются в GitHub Releases:

| Платформа | Файл |
| --- | --- |
| macOS (Apple Silicon, arm64) | `Mermaid Desktop Editor-<версия>-mac-arm64.dmg` (внутри `.app`); локально также доступен zip с `.app` |
| Linux (x86_64) | `Mermaid Desktop Editor-<версия>-linux-x86_64.AppImage` |
| Windows (x86_64) | `Mermaid Desktop Editor-<версия>-win-x64.exe` (portable) |

Контрольные суммы — `SHA256SUMS.txt`. Проверка на macOS/Linux:

```bash
shasum -a 256 -c SHA256SUMS.txt   # macOS
sha256sum -c SHA256SUMS.txt       # Linux
```

Node.js, npm и Mermaid CLI для запуска **не требуются**.

### Неподписанные сборки

MVP публикуется неподписанным. Это ожидаемо, а не ошибка:

**macOS.** Перетащите приложение в «Программы», затем снимите карантин:

```bash
xattr -dr com.apple.quarantine "/Applications/Mermaid Desktop Editor.app"
```

Либо: «Системные настройки → Конфиденциальность и безопасность → Всё равно открыть».

**Windows.** SmartScreen → «Подробнее» → «Выполнить в любом случае». Portable `.exe` распаковывает ресурсы во временный каталог при запуске — это нормально.

**Linux.** Сделайте файл исполняемым:

```bash
chmod +x "Mermaid Desktop Editor-0.1.0-linux-x86_64.AppImage"
./"Mermaid Desktop Editor-0.1.0-linux-x86_64.AppImage"
```

AppImage требует FUSE. Если FUSE нет:

```bash
./"Mermaid Desktop Editor-0.1.0-linux-x86_64.AppImage" --appimage-extract-and-run
```

Подпись и notarization описаны как отдельная опция (`.github/workflows/sign.yml`); сертификаты не нужны для локальной сборки.

---

## Горячие клавиши

`⌘` — macOS, `Ctrl` — Windows/Linux.

| Действие | Клавиши |
| --- | --- |
| Новый документ | `⌘/Ctrl+N` |
| Открыть… | `⌘/Ctrl+O` |
| Сохранить | `⌘/Ctrl+S` |
| Сохранить как… | `⌘/Ctrl+Shift+S` |
| Закрыть вкладку | `⌘/Ctrl+W` |
| Отменить / Повторить | `⌘/Ctrl+Z` / `⌘/Ctrl+Shift+Z` |
| Найти | `⌘/Ctrl+F` |
| Найти и заменить | `⌘/Ctrl+Alt+F` |
| Увеличить / Уменьшить | `⌘/Ctrl+=` / `⌘/Ctrl+-` |
| Сбросить масштаб | `⌘/Ctrl+0` |
| Вписать в экран | `⌘/Ctrl+Shift+0` |
| Переключить тему | `⌘/Ctrl+Alt+T` |
| Вырезать / Копировать / Вставить | стандартные |

---

## Разработка

Требования: **Node.js ≥ 22.12** (проверено на 26.13), npm 11+.

```bash
npm ci
npm run dev          # Electron + Vite с HMR
```

Полезные команды:

```bash
npm run typecheck    # tsc (main/preload) + vue-tsc (renderer), strict
npm run lint         # ESLint 10 (flat config)
npm run format       # Prettier
npm run test:unit    # Vitest (48+ тестов)
npm run test:e2e     # Playwright + Electron (сборка + E2E)
npm run build        # typecheck + electron-vite build → out/
```

### Сборка релизов

```bash
npm run dist:mac     # macOS arm64  → release/*.dmg
# В средах без доступа к GitHub/local Electron используйте:
npm run dist:dir:local   # распакованное приложение для проверки
npm run dist:mac:local   # dmg из локального Electron
npm run dist:linux   # Linux x86_64 → release/*.AppImage
npm run dist:win     # Windows x64  → release/*.exe (portable)
npm run checksums    # release/SHA256SUMS.txt
```

`electron-builder` конфигурируется в `electron-builder.yml`. Иконки — `build/icon.{icns,ico,png}`, генерируются `node scripts/generate-icons.mjs` (нужен macOS + Chromium).

> **Примечание о среде сборки.** Создание `.dmg` требует системного `hdiutil` (macOS). В ограниченных sandbox-средах он может быть недоступен — `.dmg` собирается в GitHub Actions (`.github/workflows/release.yml`). Распакованное `.app` проверяется локально тестом `tests/e2e/packaged.spec.ts`.

### Кросс-сборка Linux/Windows через Docker

Если локальная ОС не совпадает с целевой, артефакты можно собрать в контейнере (использовано для проверки этого репозитория):

```bash
# Linux x86_64 AppImage (сборка в контейнере; out/ и node_modules не затрагиваются)
docker run --rm -v "$PWD-build:/project" -v "$HOME/.cache/mde-docker:/cache" -w /project \
  -e ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
  -e electron_config_cache=/cache/electron \
  -e ELECTRON_BUILDER_CACHE=/cache/electron-builder \
  node:24-bookworm-slim \
  bash -lc "npm ci && npm run build && npx electron-builder --linux AppImage --x64 --publish never"

# Windows x64 portable exe (на arm64-хосте дополнительно нужен multiarch libc для NSIS)
docker run --rm -v "$PWD-build:/project" -v "$HOME/.cache/mde-docker:/cache" -w /project \
  -e ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
  -e electron_config_cache=/cache/electron \
  -e ELECTRON_BUILDER_CACHE=/cache/electron-builder \
  node:24-bookworm-slim \
  bash -lc "dpkg --add-architecture amd64 && apt-get update -qq && \
            apt-get install -y -qq libc6:amd64 libstdc++6:amd64 zlib1g:amd64 >/dev/null && \
            npm ci && npm run build && npx electron-builder --win portable --x64 --publish never"
```

`$PWD-build` — копия репозитория без `node_modules/out/release` (например, `rsync -a --exclude node_modules --exclude out --exclude release ./ ../mmd-build/`). Скрипт `npm run checksums` формирует `SHA256SUMS.txt`.

> **npm 11 и postinstall.** Если `node_modules/electron/dist` пуст, бинарник Electron не скачался (политика `install-scripts` или недоступный GitHub). Запустите:
>
> ```bash
> electron_config_cache=~/.cache/electron node node_modules/electron/install.js
> ```

---

## Ограничения MVP

1. `.md` с несколькими Mermaid-блоками не поддерживается (P1). Открываются только `.mmd` и `.mermaid`.
2. Переименование/перемещение файла извне не распознаётся как переименование — только как удаление; используйте «Сохранить как…».
3. Сравнение версий при конфликте — ручное: «Открыть дисковую копию» в новой вкладке. Diff — P1.
4. Позиции курсора и прокрутки между запусками не восстанавливаются.
5. Recovery может потерять до 10 секунд последних правок при жёстком завершении процесса; буферы больше 5 МБ не автосохраняются.
6. Смешанные переносы строк нормализуются к доминирующим при сохранении (в статус-баре отображается выбранный EOL).
7. **ZenUML** не поддерживается: требует внешнего плагина, отсутствующего в официальном пакете. Отдельный тип `abnf` доступен как `railroad-abnf-beta`.
8. Экспорт PNG ограничен 16 384 px по стороне (ограничение canvas); масштаб снижается автоматически.
9. SVG для `journey`, `swimlane`, `eventmodeling` содержит `<foreignObject>` (особенность Mermaid 12.2.0). Он корректен в браузерах, а PNG-экспорт рендерит такие подписи через скрытое окно Chromium. Часть сторонних SVG-просмотрщиков (например, Inkscape) может не отобразить подписи — для максимальной совместимости используйте PNG.
10. Нет автообновлений, плагинов, облачной синхронизации и мобильных версий.
11. Язык интерфейса — русский.

---

## Безопасность и приватность

- Renderer: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; файловые операции только через типизированный `window.api` → IPC → Main.
- CSP: `default-src 'none'; script-src 'self'; connect-src 'none'; …`; фильтр сетевых запросов в Main отменяет любые http(s)-запросы.
- Mermaid: `securityLevel: 'strict'`, `suppressErrorRendering`, `htmlLabels: false`, лимиты `maxTextSize`/`maxEdges`; итоговый SVG дополнительно санитизируется (удаляются `<script>`, `on*`, `javascript:`, внешние `href`, `@import`).
- Содержимое документов **не отправляется в сеть** и не пишется в логи.
- Локальные данные приложения: `settings.json`, `recovery/*.json`, `logs/*` в каталоге `userData`.

---

## Тестирование

- **Unit (Vitest, 48 тестов):** валидаторы, файловые операции (BOM/CRLF/UTF-16/бинарные/атомарная запись/read-only), настройки, санитайзер SVG, экспортная математика, store документов, матрица Mermaid (34 фикстуры).
- **E2E (Playwright + Electron, 21 сценарий):** запуск, CSP/изоляция, создание → предпросмотр → сохранение → восстановление сессии, ошибки синтаксиса, гонки рендеров, вкладки, конфликты внешних изменений, удаление файла, экспорт SVG/PNG (включая `foreignObject`), матрица всех типов, меню/темы/закрытие без сохранения, аварийное восстановление, baseline производительности, атаки на безопасность.
- **CI:** `.github/workflows/ci.yml` — lint/typecheck/unit, E2E на macOS/Linux/Windows, матрица сборок.
- **Ручной smoke:** см. `docs/02-specification.md` §16.5.

```bash
npm run test:unit
npm run test:e2e
```

---

## Документы

- `docs/01-analysis.md` — анализ ТЗ, риски, решения по открытым вопросам.
- `docs/02-specification.md` — техническая спецификация.
- `docs/03-traceability.md` — трассируемость 100 требований P0.
- `docs/04-implementation-plan.md` — план из 17 этапов.
- `docs/mermaid-matrix.md` — матрица типов `mermaid@12.2.0`.
- `docs/05-acceptance-report.md` — отчёт о реализации и проверках.

---

## Лицензия

MIT. Сторонние компоненты — см. `LICENSES.md`.
