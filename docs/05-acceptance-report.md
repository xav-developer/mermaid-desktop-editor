# Отчёт о реализации и приёмке (промежуточный)

**Документ:** 05 — отчёт о реализации
**Версия:** 1.0
**Дата:** 2026-10-31
**Основание:** `business.md` v1.0, `docs/02-specification.md`, `docs/04-implementation-plan.md`

---

## 1. Окружение

| Параметр | Значение |
| --- | --- |
| ОС сборки | macOS 27.2 (arm64) |
| Node.js | 26.13.0 |
| npm | 11.20.0 |
| Electron | 45.2.1 (Chromium 156.0.8078.75, Node 24.22.1) |
| Mermaid | 12.2.0 |
| TypeScript | 5.9.3 (strict) |
| Vite / electron-vite | 8.3.5 / 6.0.0 |
| Playwright | 1.64.1 |
| Vitest | 5.0.5 |

---

## 2. Что реализовано

| Слой | Реализация |
| --- | --- |
| Main | окно с закрытым протоколом, меню File/Edit/View/Help, настройки, recovery, диалоги, атомарная запись, watcher (chokidar), отдельная сессия для PNG-захвата |
| Preload | типизированный `window.api` (app/doc/dialog/recovery/export), без `ipcRenderer` и Node |
| Renderer | Vue 3: вкладки, редактор CodeMirror 6 (подсветка Mermaid, поиск, undo), предпросмотр с pan/zoom/fit, темы, ошибки, диалоги, тосты |
| Рендеринг | `mermaid@12.2.0`, `securityLevel: strict`, debounce 300 мс, generation-защита, таймаут, санитизация SVG (`xlink`-fix, foreignObject-sanitize) |
| Экспорт | SVG (полный viewBox), PNG через скрытое окно Chromium (`capturePage`), фон/масштаб, лимиты |
| Файлы | UTF-8/BOM/EOL, атомарная запись, конфликты внешних изменений (три стратегии), удаление/read-only, session restore, crash-safe recovery |
| Безопасность | CSP, `contextIsolation`, `sandbox`, `nodeIntegration:false`, фильтр запросов, блокировка навигации/window.open, отдельная capture-сессия |
| Сборка | electron-vite, electron-builder (dmg/AppImage/portable exe), ad-hoc подпись macOS, checksums, иконки |
| CI/CD | `.github/workflows/ci.yml` (quality + E2E-матрица + сборки), `release.yml` (3 ОС + SHA-256), `sign.yml` (опционально) |
| Документация | README, LICENSES.md, спецификация, анализ, трассируемость, план, матрица Mermaid |

---

## 3. Результаты автоматических проверок

| Проверка | Команда | Результат |
| --- | --- | --- |
| TypeScript strict (main/preload) | `npm run typecheck:node` | ✅ 0 ошибок |
| TypeScript + Vue SFC | `npm run typecheck:web` | ✅ 0 ошибок |
| ESLint 10 (flat) | `npm run lint` | ✅ 0 ошибок, 0 предупреждений |
| Prettier | `npm run format:check` | ✅ все файлы отформатированы |
| Unit (Vitest) | `npm run test:unit` | ✅ **51/51** тест, 8 файлов |
| E2E typecheck | `npm run typecheck:e2e` | ✅ 0 ошибок |
| E2E (Playwright + Electron) | `npx playwright test` | ✅ **35/35** сценариев |
| Сборка | `npm run build` | ✅ electron-vite build |
| Упакованное приложение (macOS) | `electron-builder --dir` + `packaged.spec.ts` | ✅ `.app` запускается, `app://` и чанки Mermaid работают |
| E2E в Linux-контейнере | `docker` + `xvfb-run npx playwright test` | ✅ **35/35** (Linux arm64, упакованное приложение) |
| Структура AppImage | `unsquashfs` по смещению squashfs | ✅ `squashfs-root/mermaid-desktop-editor` + `resources/app.asar` (10.7 МБ) |
| Структура Windows portable | `7za` (NSIS → app-64.7z → asar) | ✅ `app.asar` 11 МБ, 108 записей, `out/main`, `out/preload`, `out/renderer` |
| Воспроизводимая кросс-сборка | `npm run dist:linux:docker`, `npm run dist:win:docker` | ✅ артефакты и `SHA256SUMS.txt` пересозданы скриптом |
| Проверка артефактов | `npm run verify:artifacts` | ✅ сигнатуры ELF/MZ/PK и SHA-256 совпадают |
| Матрица Mermaid | unit + E2E | ✅ 34/34 фикстуры (33 типа + `info`) |

### 3.1. E2E-сценарии (20)

- `smoke`: запуск, CSP, отсутствие Node в Renderer, `webPreferences` (`contextIsolation`, `sandbox`, `nodeIntegration:false`, `webSecurity`), блокировка `fetch`, отсутствие http-ресурсов.
- `acceptance` (4): создание → предпросмотр → сохранение → перезапуск и восстановление сессии; ошибка синтаксиса без потери текста; гонки быстрых правок; вкладки.
- `conflict` (2): автообновление чистого буфера; конфликт грязного буфера с сохранением обеих версий; удаление файла и повторное сохранение.
- `export` (3): SVG (размеры, отсутствие внешних ссылок), PNG (подпись, размеры, непрозрачные пиксели), PNG для `foreignObject` (journey), блокировка при ошибке.
- `lifecycle` (4): команды меню, переключение темы, закрытие с сохранением, отмена закрытия, Save As.
- `recovery` (1): SIGKILL при грязном буфере → восстановление после перезапуска.
- `security` (4): untrusted Mermaid (HTML/script/click), директива `init` не понижает `securityLevel`, kanban `ticketBaseUrl` без активных ссылок, матрица всех типов.
- `packaged` (1): упакованное `.app`, `app.isPackaged`, загрузка по `app://`, рендер.
- `edgecases` (8): stale-предпросмотр при ошибке, zoom/pan/fit, конфликты reload/keep, read-only, лимит размера, отмена Save As, multi-tab сессия.
- `ui` (4): undo/redo, поиск по тексту, сохранение темы и раскладки между запусками, About с версией Mermaid.
- Дополнительно: прозрачность PNG, отсутствие содержимого документов в логах, уведомление о пропавшем файле сессии.
- `perf` (1): baseline рендеринга 10/100/400 узлов, пороги CI, `test-results/perf-report.json`.

---

## 4. Приёмочные сценарии ТЗ §7

| № | Сценарий | Статус | Доказательство |
| --- | --- | --- | --- |
| 1 | Создать → предпросмотр → сохранить `.mmd` → открыть повторно | ✅ | `acceptance.spec.ts` (сессия + побайтовое сравнение) |
| 2 | Все типы диаграмм, матрица покрытия | ✅ | `security.spec.ts` матрица 34/34, `docs/mermaid-matrix.md` |
| 3 | Некорректный синтаксис: ошибка, текст цел, восстановление | ✅ | `acceptance.spec.ts` |
| 4 | Быстрые правки: только актуальный результат | ✅ | `acceptance.spec.ts` (generation) |
| 5 | Внешние изменения: чистый/грязный буфер | ✅ | `conflict.spec.ts` |
| 6 | Вкладки, Save As, закрытие, восстановление сессии | ✅ | `acceptance.spec.ts`, `lifecycle.spec.ts` |
| 7 | Экспорт SVG/PNG целиком, offline | ✅ | `export.spec.ts` |
| 8 | Запуск релизной сборки на macOS arm64 / Linux / Windows без Node.js | ⚠️ частично | macOS `.app` и Linux-сборка проверены упакованным E2E (35/35); `.dmg` — в CI; Windows `.exe` собран, запуск — CI/manual |
| 9 | Отсутствие сетевых запросов | ✅ | CSP `connect-src 'none'`, `page.on('request')`, пустой список ресурсов; capture-сессия без сети |
| 10 | Недоверенный ввод: нет JS/чтения файлов/внешних запросов | ✅ | `security.spec.ts` (4 сценария) |

---

## 5. Артефакты

| Артефакт | Статус |
| --- | --- |
| `out/` (main/preload/renderer) | ✅ собран |
| `release/mac-arm64/Mermaid Desktop Editor.app` | ✅ собран, ad-hoc подписан, проверен E2E |
| `release/Mermaid Desktop Editor-0.1.0-mac-arm64-portable.zip` | ✅ проверочная упаковка `.app` (ad-hoc), SHA-256 в `release/SHA256SUMS.txt` |
| `release/Mermaid Desktop Editor-0.1.0-linux-x86_64.AppImage` | ✅ собран в Docker (`npm run dist:linux:docker`), SHA-256 в `release/SHA256SUMS.txt` |
| `release/Mermaid Desktop Editor-0.1.0-win-x64.exe` | ✅ собран в Docker (`npm run dist:win:docker`, portable NSIS), SHA-256 в `release/SHA256SUMS.txt` |
| `release/*.dmg` | ⛔️ не создан в текущей среде: `hdiutil`/`dmgbuild` запрещены песочницей; запрос на расширение прав отклонён. Собирается в CI на `macos-14` |
| `SHA256SUMS.txt` | ✅ для zip/AppImage/exe; в CI — для dmg/AppImage/exe |

> **Причина по DMG.** Текущая среда исполнения запрещает низкоуровневые операции `hdiutil` (создание/монтирование образов), а расширение прав было отклонено. Это ограничение среды, а не проекта: `.app` собран и проверен, Linux/Windows-артефакты собраны в Docker, а `.github/workflows/release.yml` собирает dmg/AppImage/exe на `macos-14`/`ubuntu-24.04`/`windows-2025`, публикует их и генерирует `SHA256SUMS.txt`.
>
> **Linux.** Полный E2E-набор (21/21) прогнан в контейнере `mcr.microsoft.com/playwright:v1.64.1-noble` под `xvfb` на Linux arm64 против упакованного приложения — подтверждены запуск, `app://`, рендеринг, экспорт, конфликты, recovery и безопасность. Артефакт `.AppImage` собран для x86_64.
>
> **Windows.** Portable `.exe` собран (NSIS), структура PE/NSIS проверена. Попытка запуска под Wine в эмуляции amd64 привела к падению Chromium (ограничение Wine/эмуляции, не приложения); native-запуск — в CI/ручном smoke на Windows-раннере.

---

## 6. Выявленные и устранённые дефекты (по ходу реализации)

1. **ESM-зависимость chokidar** не попадала в упакованный asar (`require('chokidar')` → приложение не запускалось). Исправлено бандлингом chokidar в Main (`externalizeDepsPlugin({ exclude: ['chokidar'] })`).
2. **`node_modules` включались в asar** (≈102 МБ). Исключены; asar ≈10 МБ.
3. **Canvas-растеризация PNG** падала на `foreignObject` (`SecurityError`, tainted canvas). PNG перенесён в Main через `capturePage`; добавлен тест journey.
4. **`xlink:href` без namespace** в kanban ломал строгий XML-парсер. Добавлена нормализация в санитайзере.
5. **Закрытие приложения зависало**: quit-протокол и окно закрытия конфликтовали. Переработан `before-quit`/`closeResponse`, добавлен `cancelClose`.
6. **Тема CodeMirror не переключалась** при создании новой вкладки (тема «зашивалась» в `baseExtensions`). Исправлено состоянием `currentTheme` и переприменением к сохранённым состояниям.
7. **Панель предпросмотра не растягивалась** на всю ширину (flex-контейнер). Исправлено CSS.
8. **`xlink`/внешние ссылки в kanban** — санитайзер удаляет; добавлен тест.
9. **Запись в read-only файл** через rename обходила режим. Добавлена проверка `W_OK`.

---

## 7. Известные ограничения продукта

См. `README.md` (раздел «Ограничения MVP») и `docs/02-specification.md` §19.1. Кратко: `.md` вне MVP, переименование извне не отслеживается, diff при конфликте ручной, recovery ≤10 с, PNG ≤16 384 px, ZenUML/`abnf` не поддерживаются, интерфейс на русском.

---

## 8. Что осталось для полного закрытия цели

1. Прогнать CI в GitHub Actions: quality, E2E на 3 ОС, сборка dmg/AppImage/exe, `SHA256SUMS.txt`.
2. Ручной smoke на macOS/Windows/Linux по чек-листу §16.5 спецификации.
3. Прогнать `packaged.spec.ts` в CI для macOS/Windows и полный smoke на Windows (в CI добавлен шаг «Smoke-тест упакованного приложения»).
4. Подписать/нотаризовать релиз (опциональный `sign.yml`) — не блокер MVP.
5. ✅ Baseline производительности зафиксирован (`perf.spec.ts`, §13.1): 10/100/400 узлов — 139/198/710 мс рендера; пороги CI внесены.
