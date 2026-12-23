# Техническая спецификация: Mermaid Desktop Editor

**Документ:** 02 — техническая спецификация
**Версия:** 1.0
**Дата:** 2026-10-31
**Основание:** `docs/00-business/README.md` v1.0, `docs/01-analysis/README.md`
**Статус:** на согласование (реализация — после согласования спецификации и плана, §10.5 ТЗ)

---

## 1. Назначение и область

Спецификация определяет архитектуру, контракты, модели данных, алгоритмы и критерии приёмки desktop-приложения **Mermaid Desktop Editor** — автономного (offline) редактора Mermaid-диаграмм для macOS arm64, Linux x86_64 и Windows x86_64.

Документ описывает **как** реализуются требования ТЗ; перечень требований и их трассируемость — в `docs/03-traceability/README.md`, порядок работ — в `docs/04-implementation-plan/README.md`.

### 1.1. Термины

| Термин | Значение |
| --- | --- |
| Main | главный процесс Electron (`src/main`) — единственный, кто работает с ФС, диалогами, меню, окнами |
| Preload | изолированный скрипт (`src/preload`), публикующий типизированный `window.api` |
| Renderer | Vue 3 приложение (`src/renderer`) — редактор, предпросмотр, вкладки |
| Документ | открытый текстовый буфер с идентификатором `docId` |
| Чистый буфер | содержимое совпадает с последней сохранённой/прочитанной версией |
| Грязный буфер | есть несохранённые изменения |
| Внешнее изменение | изменение файла на диске, не вызванное действием приложения |
| Generation | монотонный номер попытки рендера, защищающий от гонок |
| Recovery | crash-safe снимок грязного буфера в `userData/recovery` |

### 1.2. Границы MVP

Входит: всё P0 из ТЗ. Не входит: P1/P2 и раздел 9 ТЗ (drag-and-drop редактор, AI, облако, Markdown-редактор с несколькими блоками, автообновления, плагины, мобильные версии). Архитектура оставляет точки расширения (см. §19.3).

### 1.3. Ключевые продуктовые решения

| ID | Решение | Обоснование |
| --- | --- | --- |
| D-1 | Mermaid `12.2.0`, полная сборка (не tiny) | последняя стабильная на 2026-10-31; tiny исключает mindmap/architecture/KaTeX/ELK |
| D-2 | Матрица типов строится по факту реестра `mermaid@12.2.0` и проверяется рендером | «все типы» = все реально поставляемые типы, а не список из документации |
| D-3 | При ошибке рендера сохраняется последний успешный SVG (приглушённый) | не терять контекст, не мигать пустотой |
| D-4 | Crash-safe autosave грязных буферов в `userData/recovery` | восстановление после аварийного завершения |
| D-5 | Конфликт внешних изменений: reload / keep / открыть дисковую копию | без потери данных, без автослияния |
| D-6 | SVG экспортируется целиком независимо от zoom/pan | полная векторная диаграмма без растеризации |
| D-7 | `htmlLabels: false` + санитизация `foreignObject` (не удаление) | уменьшает HTML-метки, но **не убирает** `foreignObject` у `journey`/`swimlane`/`eventmodeling` (проверено рендером 2026-10-31); поэтому поддерево санитизируется, а не вырезается — иначе теряются подписи |
| D-8 | Никаких сетевых запросов в рантайме: CSP `connect-src 'none'` + фильтр запросов в Main | проверяемое требование ТЗ 6.1/7.9 |
| D-9 | Пакетный менеджер — npm (lockfile v3), Node ≥ 22.12 | соответствует окружению сборки; pnpm/yarn не требуются |
| D-10 | Mermaid выполняется в отдельном sandbox RenderHost; экспорт SVG и запись — через Main | изоляция рендера; PNG и его служебные окна удалены по решению пользователя |

---

## 2. Соответствие ТЗ

Полная матрица трассируемости — `docs/03-traceability/README.md`. Здесь — сводка покрытия:

| Раздел ТЗ | Реализация в спецификации |
| --- | --- |
| 3 Платформы и поставка | §15 |
| 4 Технологические ограничения | §3, §4 |
| 5.1 Редактор | §6, §11 |
| 5.2 Рендеринг | §9 |
| 5.3 Файлы и внешние изменения | §8 |
| 5.4 Экспорт | §10 |
| 5.5 Интерфейс | §11 |
| 6.1 Безопасность | §12 |
| 6.2 Производительность | §13 |
| 6.3 Качество | §3, §16, §18 |
| 7 Тестирование | §16 |
| 8 CI/CD | §15 |
| 9 Вне MVP | §1.2, §19.3 |

---

## 3. Зафиксированные версии и обоснование

Все версии — точные (без `^`/`~`), фиксируются `package-lock.json` (lockfile v3). Обновление любой зависимости — отдельный PR с прогоном полного набора проверок.

| Пакет | Версия | Роль | Обоснование / ограничения |
| --- | --- | --- | --- |
| `electron` | 45.2.1 | runtime | стабильный на 2026-10-31; Chromium 156.0.8078.75, Node 24.22.1 внутри; Mermaid v12 требует ES2024 → совместимо |
| `mermaid` | 12.2.0 | движок диаграмм | официальный npm-пакет, полная сборка; ESM-only, Node ≥ 22.12 (только сборка) |
| `vue` | 3.5.44 | UI | требование ТЗ |
| `@vitejs/plugin-vue` | 6.0.10 | сборка UI | поддержка Vite 8 |
| `vite` | 8.3.5 | сборка Renderer | peer electron-vite 6 |
| `electron-vite` | 6.0.0 | сборка Main/Preload/Renderer | три конфигурации, HMR, `externalizeDeps` для Main |
| `typescript` | 5.9.3 | язык | **не 7.x**: TypeScript 7 (native) не гарантирует совместимость с `vue-tsc`/`typescript-eslint`; 5.9.3 — последняя проверенная ветка 5.x. Strict mode включён |
| `vue-tsc` | 3.3.14 | typecheck SFC | peer `typescript >= 5` |
| `@codemirror/*` | см. `package.json` (`state` 6.7.6, `view` 6.43.15, `commands` 6.11.1, `search` 6.7.2, `language` 6.13.1, `autocomplete` 6.20.4, `theme-one-dark` 6.1.3) | редактор | требование ТЗ; подсветка Mermaid — собственный StreamLanguage |
| `chokidar` | 6.0.0 | наблюдение за файлами | надёжнее `fs.watch` при atomic-save (temp+rename) |
| `electron-builder` | 26.18.0 | упаковка | требование ТЗ; dmg/AppImage/portable exe |
| `vitest` | 5.0.5 | unit-тесты | требование ТЗ |
| `@vitest/coverage-v8` | 5.0.5 | покрытие | отчёт для CI |
| `jsdom` | 30.1.3 | DOM для unit-тестов | парсинг Mermaid, stores |
| `@vue/test-utils` | 2.5.1 | тесты компонентов | — |
| `@playwright/test` | 1.64.1 | E2E Electron | требование ТЗ |
| `eslint` | 10.14.0 | линт | flat config |
| `typescript-eslint` | 8.72.1 | правила TS | — |
| `eslint-plugin-vue` | 10.12.0 | правила Vue | — |
| `prettier` | 3.9.10 | форматирование | — |
| `@types/node` | 26.6.6 | типы Node | соответствует Node 26 локальной сборки |

> **Решение по TypeScript 7:** на дату фиксации `latest` = 7.0.2 (нативный компилятор). Экосистема `vue-tsc`/`typescript-eslint` проверена с 5.x; перевод на 7.x — отдельная задача после стабилизации совместимости. Это зафиксировано как осознанный выбор, а не упущение.

### 3.1. Требования к окружению сборки

- Node.js ≥ 22.12 (CI: Node 24 LTS, локально проверено на 26.13).
- macOS arm64: Xcode CLT (для `hdiutil`/codesign-опций), сборка dmg.
- Linux x86_64: `libfuse2` для проверки AppImage, `xvfb` для E2E.
- Windows x86_64: без дополнительных требований.
- Сеть нужна **только на этапе установки зависимостей/сборки** (npm + загрузка Electron), не в рантайме.

---

## 4. Архитектура

### 4.1. Общая схема

```mermaid
flowchart LR
  subgraph Main["Main process (Node, privileged)"]
    WL[Window & Menu]
    FS[FileService]
    WATCH[FileWatcher]
    SET[SettingsStore]
    REC[RecoveryStore]
    DLG[DialogService]
    SEC[SecurityGuards]
  end
  subgraph Preload["Preload (sandboxed, contextBridge)"]
    API["window.api (typed)"]
  end
  subgraph Renderer["Renderer (Chromium, no Node)"]
    UI[Vue 3 UI]
    DOC[DocumentStore]
    ED[CodeMirror 6]
    MR[MermaidRenderer]
    EX[ExportService]
    PV[Preview pan/zoom]
  end
  UI --> DOC --> API
  ED --> DOC
  DOC --> MR --> PV
  DOC --> EX
  API -->|ipcRenderer.invoke| FS
  API --> WATCH
  API --> SET
  API --> REC
  WATCH -->|webContents.send| DOC
  WL -->|menu:command| UI
  DLG --> FS
  SEC -.->|guards| Renderer
```

**Правила зависимостей:**

- Renderer **не импортирует** `electron`, `node:fs`, `node:path` (запрещено правилом ESLint `no-restricted-imports`).
- Main **не импортирует** код Renderer/Vue.
- Общие типы и константы — только в `src/shared` (без побочных эффектов, без Node API).
- Любая файловая операция Renderer проходит через `window.api` → IPC → Main.

### 4.2. Структура репозитория

```
.
├── CHANGELOG.md
├── docs/
│   ├── 00-business/README.md
│   ├── 01-analysis/README.md
│   ├── 02-specification/README.md
│   ├── 03-traceability/README.md
│   ├── 04-implementation-plan/README.md
│   ├── 05-acceptance-report/README.md
│   ├── mermaid-matrix.md            # версионированная матрица типов
│   └── screenshots/                 # light.png / dark.png
├── build/                            # иконки, entitlements, installer-ресурсы
│   ├── icon.icns / icon.ico / icon.png
│   └── entitlements.mac.plist
├── resources/                        # runtime-ресурсы (иконка окна, лицензии)
├── scripts/
│   ├── build-docker.mjs              # кросс-сборка Linux/Windows
│   ├── checksums.mjs                 # SHA-256 артефактов
│   ├── generate-corpus.mjs           # проверка матрицы по фикстурам
│   ├── generate-icons.mjs            # иконки приложения
│   ├── licenses.mjs                  # LICENSES.md
│   └── verify-artifacts.mjs          # сигнатуры и SHA-256 релиза
├── src/
│   ├── shared/
│   │   ├── ipc.ts                    # имена каналов, типы запросов/ответов
│   │   ├── errors.ts                 # коды ошибок
│   │   ├── constants.ts              # лимиты, debounce, расширения
│   │   └── mermaidTypes.ts           # перечень типов и фикстур (матрица)
│   ├── main/
│   │   ├── index.ts                  # bootstrap, single instance, lifecycle
│   │   ├── window.ts                 # создание окна, title, close protocol
│   │   ├── menu.ts                   # File/Edit/View/Help, accelerators, recent
│   │   ├── security.ts               # CSP, navigation, permissions, request filter
│   │   ├── ipc/
│   │   │   ├── register.ts           # регистрация всех handler'ов
│   │   │   ├── docHandlers.ts
│   │   │   ├── appHandlers.ts
│   │   │   └── exportHandlers.ts
│   │   └── services/
│   │       ├── FileService.ts        # чтение/атомарная запись, кодировки, EOL
│   │       ├── FileWatcher.ts        # chokidar, дебаунс, hash-compare
│   │       ├── DocumentRegistry.ts   # docId ↔ path, состояние на диске
│   │       ├── SettingsStore.ts      # settings.json (atomic)
│   │       ├── RecoveryStore.ts      # recovery/*.json
│   │       ├── DialogService.ts      # open/save/message boxes
│   │       └── RecentFiles.ts
│   ├── preload/
│   │   ├── index.ts                  # contextBridge.exposeInMainWorld('api', ...)
│   │   └── index.d.ts                # Window['api'] типы
│   └── renderer/
│       ├── index.html                # CSP meta, #app
│       └── src/
│           ├── main.ts
│           ├── App.vue
│           ├── components/
│           │   ├── TabBar.vue
│           │   ├── EditorPane.vue
│           │   ├── PreviewPane.vue
│           │   ├── PreviewToolbar.vue
│           │   ├── Splitter.vue
│           │   ├── StatusBar.vue
│           │   ├── ErrorPanel.vue
│           │   ├── AboutDialog.vue
│           │   ├── ConflictDialog.vue
│           │   ├── RecoveryDialog.vue
│           │   ├── ExportDialog.vue
│           │   └── ShortcutsDialog.vue
│           ├── stores/
│           │   ├── documentStore.ts  # вкладки, dirty, save, конфликты
│           │   ├── settingsStore.ts  # тема, раскладка, редактор
│           │   └── uiStore.ts        # диалоги, тосты, статус
│           ├── editor/
│           │   ├── createEditor.ts   # расширения CodeMirror
│           │   ├── mermaidLanguage.ts# StreamLanguage подсветка Mermaid
│           │   └── editorTheme.ts    # светлая/тёмная темы
│           ├── mermaid/
│           │   ├── MermaidRenderer.ts# init, generation, таймаут
│           │   ├── sanitizeSvg.ts    # пост-санитизация SVG
│           │   └── diagramConfig.ts  # useMaxWidth:false и пр.
│           └── export/
│               └── ExportService.ts  # полная SVG-геометрия и имя файла
├── tests/
│   ├── unit/                         # Vitest
│   ├── e2e/                          # Playwright + Electron
│   └── fixtures/diagrams/            # .mmd примеры для матрицы
├── .github/workflows/
│   ├── ci.yml
│   ├── release.yml
│   └── sign.yml                      # опционально, ручной запуск
├── electron-builder.yml
├── electron.vite.config.ts
├── eslint.config.js
├── playwright.config.ts
├── tsconfig.json / tsconfig.node.json / tsconfig.web.json
├── vitest.config.ts
├── package.json
├── package-lock.json
└── README.md
```

### 4.3. Процессы и жизненный цикл

1. `app.requestSingleInstanceLock()`; второй экземпляр фокусирует окно первого (и открывает переданные файлы, если есть).
2. Создаётся `BrowserWindow` c `show: false`, загружается Renderer; `ready-to-show` → показ.
3. Main инициализирует сервисы: `SettingsStore`, `RecentFiles`, `DocumentRegistry`, `FileWatcher`, `RecoveryStore`, меню.
4. Renderer при `mount` запрашивает `app:getInfo`, `app:getSettings`, `recovery:list`, `session` (список вкладок) и восстанавливает состояние.
5. Меню/акселераторы отправляют `menu:command` в Renderer; действия, требующие ФС, идут через IPC.
6. Закрытие окна: протокол close (§4.4).
7. После подтверждения закрытия прекращается admission операций окна; начатые mutations завершаются, затем ожидаются закрытия watcher'ов, settings/logger flush и штатный `app.quit()`. Native dialogs и целые IPC-очереди не входят в drain.

### 4.4. Протокол закрытия (без потери данных)

```
User close / Cmd+Q
  → Main: win.on('close') → if (!state.allowClose) { e.preventDefault(); send('app:requestClose') }
  → Renderer: собирает грязные документы
      • нет грязных → send('app:closeResponse', {action:'close'})
      • есть грязные → для каждого последовательно: dialog:confirmUnsaved
            Save    → doc:save/saveAs; при ошибке/отмене → action:'cancel'
            Discard → пометить
            Cancel  → action:'cancel'
      → если всё разрешено → send('app:closeResponse', {action:'close'})
  → Main: state.allowClose = true; win.close(); (на macOS — только окно, приложение живёт)
```

После `closed` основного окна Linux/Windows явно запускается Quit, независимо от служебных окон. Повторный Quit ждёт один close request и один cleanup. На macOS закрытие окна освобождает RenderHost и watcher'ы; `activate` может открыть новое окно только вне Quit. Продолжение dialog старого окна не получает права записи в новом окне.

Если Renderer не ответил за 10 с, показывается нативный диалог «Ждать / Закрыть без сохранения». «Ждать» продолжает тот же запрос, без второго `closeAll`. Принудительное закрытие окна не прерывает уже начатую atomic mutation. Cleanup не имеет придуманного timeout для зависшего filesystem; ошибки отдельных этапов диагностируются и не пропускают оставшиеся flush. Безусловного forced kill приложения нет. Recovery содержит только ранее успешно записанные снимки.

### 4.5. Меню и команды

Меню строится в Main (`menu.ts`) и перестраивается при изменении recent files/tabs (для enabled-состояний). Команды передаются как `menu:command` c payload:

| Command | Ускоритель (mac / win-linux) | Действие |
| --- | --- | --- |
| `file.new` | Cmd+N / Ctrl+N | новая вкладка |
| `file.open` | Cmd+O / Ctrl+O | системный диалог |
| `file.openRecent:<path>` | — | открыть из recent |
| `file.save` | Cmd+S / Ctrl+S | сохранить активный |
| `file.saveAs` | Cmd+Shift+S / Ctrl+Shift+S | сохранить как |
| `file.closeTab` | Cmd+W / Ctrl+W | закрыть вкладку |
| `file.quit` | Cmd+Q / Ctrl+Q | выход (macOS — роль) |
| `edit.undo/redo/cut/copy/paste/selectAll` | стандартные | роль или CodeMirror |
| `edit.find` | Cmd+F / Ctrl+F | панель поиска CodeMirror |
| `edit.replace` | Cmd+Alt+F / Ctrl+H | замена |
| `view.zoomIn/zoomOut/zoomReset/fit` | Cmd+= / Cmd+- / Cmd+0 / Cmd+Shift+0 | предпросмотр |
| `view.toggleTheme` | Cmd+Alt+T / Ctrl+Alt+T | светлая/тёмная |
| `view.toggleEditor` / `view.togglePreview` | — | скрыть/показать панель |
| `help.shortcuts` | — | диалог горячих клавиш |
| `help.about` | — | About (версии) |

На macOS добавляется меню приложения (About, Hide, Quit) — стандартное поведение.
`Edit` использует нативные роли там, где это корректно (`undo`/`redo` лучше адресовать CodeMirror через команду, чтобы не терять историю при фокусе в других полях — решение: команды `edit.*` всегда идут в Renderer и применяются к активному редактору).

---

## 5. Модель документа и состояния

### 5.1. Типы

```ts
// src/shared/ipc.ts (фрагмент)
export type DocId = string; // uuid v4, генерируется Main

export interface DocumentSnapshot {
  docId: DocId;
  path: string | null;        // абсолютный, нормализованный; null для нового
  displayName: string;        // basename или "Untitled-1"
  content: string;            // LF-нормализованный текст
  eol: 'lf' | 'crlf';
  bom: boolean;
  mtimeMs: number | null;
  size: number | null;
  hash: string | null;        // sha256 исходных байт на диске
  readOnly: boolean;
}
```

### 5.2. Состояние документа в Renderer

```ts
interface DocumentState {
  docId: DocId;
  path: string | null;
  displayName: string;
  content: string;            // текущий текст (LF)
  savedContent: string;       // последняя сохранённая/прочитанная версия (LF)
  eol: 'lf' | 'crlf';
  bom: boolean;
  baseHash: string | null;    // hash версии, от которой считаем dirty
  mtimeMs: number | null;
  saveState: 'clean' | 'dirty' | 'saving' | 'error';
  diskState: 'ok' | 'external-change' | 'deleted' | 'unavailable';
  pendingDisk: { content: string; mtimeMs: number; hash: string; eol: 'lf'|'crlf'; bom: boolean } | null;
  renderState: RenderState;   // см. §9
  scroll: { line: number; ratio: number };
  readOnly: boolean;
}
```

**Dirty** вычисляется как `content !== savedContent` (сравнение строк, O(n) при каждом вводе недопустимо → сравнение по флагу: CodeMirror doc change → `dirty = true`; после сохранения/загрузки → `false`. Точное сравнение используется только при откате/undo до сохранённого состояния — оптимизация: хранить `savedVersion` из CodeMirror `ChangeSet`? Упрощение MVP: флаг + проверка `content === savedContent` при `save` и при конфликте; для больших файлов (≥1 МБ) — только флаг).

### 5.3. Инварианты

1. `docId` уникален в рамках сессии; путь может быть `null`.
2. Один путь — не более одного открытого документа (при повторном открытии фокусируется существующая вкладка).
3. В Main `DocumentRegistry` хранит для каждого `docId` только метаданные ФС, **не содержимое**.
4. `baseHash` — hash файла на диске в момент последнего успешного чтения/записи; используется для детекции конфликта при сохранении.
5. Грязный буфер никогда не перезаписывается внешним изменением автоматически.
6. При любой ошибке записи `content` остаётся в памяти и `saveState = 'error'`; recovery-снимок актуален.
7. Закрытие вкладки с грязным буфером требует подтверждения (Save/Discard/Cancel).

### 5.4. Переходы состояний сохранения

```mermaid
stateDiagram-v2
  [*] --> clean
  clean --> dirty: edit
  dirty --> saving: save()
  saving --> clean: success (hash/mtime обновлены)
  saving --> dirty: error (буфер сохранён)
  saving --> dirty: conflict (диск изменился)
  clean --> externalChange: file:changed
  dirty --> externalChange: file:changed
  externalChange --> clean: reload from disk
  externalChange --> dirty: keep local
  dirty --> deleted: file:missing
  deleted --> dirty: save as / recreate
  deleted --> clean: close
```

### 5.5. Вкладки

- Модель: `tabs: DocId[]`, `activeId`.
- Порядок сохраняется; при закрытии активной выбирается соседняя справа, иначе слева.
- `Untitled-N` — счётчик на сессию, не переиспользуется.
- Заголовок окна: `● имя — Mermaid Desktop Editor` (● при наличии грязных буферов).
- Индикация dirty: точка в вкладке + маркер в статус-баре, доступный `aria-label`.

---

## 6. IPC: контракты

### 6.1. Общие правила

- Все вызовы — `ipcRenderer.invoke` / `ipcMain.handle`; события Main → Renderer — `webContents.send`.
- Имена каналов — константы из `src/shared/ipc.ts`; строковых литералов в коде нет.
- Main **валидирует** каждый payload: типы, диапазоны, длины (см. §6.4) и бросает `AppError` с кодом.
- Ошибки возвращаются как `{ ok: false, error: { code, message } }` (не через reject, чтобы Renderer мог показать локализованное сообщение).
- Renderer не передаёт произвольные пути для чтения/записи; пути приходят из системных диалогов, recent list, сессии или CLI-аргументов, прошедших валидацию.
- Никакой IPC-канал не отдаёт Renderer доступ к `fs`, `child_process`, `shell` (кроме `shell.showItemInFolder` в P1).

### 6.2. Каналы

#### app

| Канал | Направление | Payload | Response |
| --- | --- | --- | --- |
| `app:getInfo` | R→M invoke | — | `{ appVersion, platform, arch, electron, chrome, node, mermaidVersion, locales }` |
| `app:getSettings` | R→M invoke | — | `Settings` |
| `app:updateSettings` | R→M invoke | `DeepPartial<Settings>` | `Settings` |
| `app:getSession` | R→M invoke | — | `{ openPaths: string[]; activePath: string\|null }` |
| `app:setSession` | R→M invoke | `{ openPaths: string[]; activePath: string\|null }` | `void` (debounced запись) |
| `app:setDirtyCount` | R→M invoke | `{ dirtyCount: number }` | `void` (для меню/заголовка) |
| `app:requestClose` | M→R send | — | — |
| `app:closeResponse` | R→M invoke | `{ action: 'close' \| 'cancel' }` | `void` |
| `app:openAbout` | R→M invoke | — | `void` (Main показывает native About panel) |

#### doc

| Канал | Payload | Response |
| --- | --- | --- |
| `doc:new` | `{ content?: string; path?: string }` | `DocumentSnapshot` |
| `doc:openDialog` | `{ multi?: boolean }` | `DocumentSnapshot[]` (пустой массив при отмене) |
| `doc:openPath` | `{ path: string }` | `DocumentSnapshot` |
| `doc:save` | `{ docId, content, eol, bom, expectedHash: string\|null, expectedMtimeMs: number\|null, force?: boolean }` | `SaveResult` |
| `doc:saveAs` | `{ docId, content, eol, bom, suggestedName?: string }` | `SaveResult` (`canceled` при отмене) |
| `doc:readDisk` | `{ docId }` | `DiskSnapshot` |
| `doc:close` | `{ docId }` | `void` |
| `doc:setDirty` | `{ docId, dirty: boolean }` | `void` |
| `doc:stat` | `{ docId }` | `{ exists, mtimeMs, size, hash }` |

```ts
export type SaveResult =
  | { ok: true; path: string; mtimeMs: number; size: number; hash: string; eol: 'lf'|'crlf'; bom: boolean }
  | { ok: false; canceled: true }
  | { ok: false; canceled?: false; code: SaveErrorCode; message: string; conflict?: DiskSnapshot };
```

`SaveErrorCode`: `EACCES`, `ENOSPC`, `EROFS`, `ENOENT`, `EISDIR`, `CONFLICT`, `TOO_LARGE`, `UNKNOWN`.

#### dialog

| Канал | Payload | Response |
| --- | --- | --- |
| `dialog:confirmUnsaved` | `{ fileName, hasPath }` | `'save' \| 'discard' \| 'cancel'` |
| `dialog:conflict` | `{ fileName }` | `'reload' \| 'keep' \| 'openCopy'` |
| `dialog:confirmDiscard` | `{ fileName }` | `boolean` |
| `dialog:error` | `{ title, message }` | `void` |

#### recovery

| Канал | Payload | Response |
| --- | --- | --- |
| `recovery:list` | — | `RecoveryEntryMeta[]` |
| `recovery:read` | `{ docId }` | `RecoveryEntry` |
| `recovery:write` | `{ docId, path, content, baseHash, mtimeMs, eol, bom }` | `void` |
| `recovery:clear` | `{ docId }` | `void` |
| `recovery:drop` | `{ docId }` | `void` |

#### export

| Канал | Payload | Response |
| --- | --- | --- |
| `export:svg` | `{ suggestedName, svg: string }` | `ExportResult` |
| `export:clipboard` | `{ svg: string }` | `{ ok, message? }` |
| `export:batchStart` | `{ name, overwrite: boolean }` | token или `null` |
| `export:batchWrite` | `{ token, index, image: { svg } }` | `ExportResult` (возможен `skipped`) |
| `export:batchEnd` | token | `void` |

`export:png` и `export:displayScale` удалены. Legacy payload с `format: 'png'` явно отклоняется, а не трактуется как SVG.

```ts
export type ExportResult =
  | { ok: true; path: string; size: number }
  | { ok: false; canceled: true }
  | { ok: false; canceled?: false; code: string; message: string };
```

#### События Main → Renderer

| Событие | Payload | Смысл |
| --- | --- | --- |
| `file:changed` | `{ docId, content, mtimeMs, size, hash, eol, bom }` | файл изменён извне |
| `file:missing` | `{ docId, reason: 'deleted' \| 'renamed' \| 'unavailable' }` | файл исчез/недоступен |
| `file:appeared` | `{ docId, ...DiskSnapshot }` | файл снова доступен |
| `file:watchError` | `{ docId, message }` | ошибка watcher'а (не критично) |
| `menu:command` | `{ command: string; payload?: unknown }` | команда меню |
| `app:requestClose` | — | протокол закрытия |
| `app:themeChanged` | `{ theme: 'light' \| 'dark' }` | смена системной темы |

### 6.3. Preload API

```ts
// src/preload/index.d.ts
declare global {
  interface Window {
    api: {
      app: {
        getInfo(): Promise<AppInfo>;
        getSettings(): Promise<Settings>;
        updateSettings(patch: DeepPartial<Settings>): Promise<Settings>;
        getSession(): Promise<SessionState>;
        setSession(s: SessionState): Promise<void>;
        setDirtyCount(n: number): Promise<void>;
        onMenuCommand(cb: (c: MenuCommand) => void): Unsubscribe;
        onCloseRequest(cb: () => void): Unsubscribe;
        respondClose(action: 'close' | 'cancel'): Promise<void>;
        onThemeChanged(cb: (t: 'light' | 'dark') => void): Unsubscribe;
      };
      doc: {
        new(opts?: { content?: string; path?: string }): Promise<DocumentSnapshot>;
        openDialog(opts?: { multi?: boolean }): Promise<DocumentSnapshot[]>;
        openPath(path: string): Promise<DocumentSnapshot>;
        save(req: SaveRequest): Promise<SaveResult>;
        saveAs(req: SaveAsRequest): Promise<SaveResult>;
        readDisk(docId: string): Promise<DiskSnapshot>;
        close(docId: string): Promise<void>;
        setDirty(docId: string, dirty: boolean): Promise<void>;
        onChanged(cb: (e: FileChangedEvent) => void): Unsubscribe;
        onMissing(cb: (e: FileMissingEvent) => void): Unsubscribe;
        onAppeared(cb: (e: FileAppearedEvent) => void): Unsubscribe;
      };
      dialog: { ... };
      recovery: { ... };
      export: { ... };
    };
  }
}
```

`Unsubscribe` возвращается из каждого `on*`, чтобы Vue-компонент мог отписаться в `onUnmounted`. Preload **не** отдаёт `ipcRenderer` и не позволяет подписаться на произвольные каналы.

### 6.4. Валидация

| Поле | Правило |
| --- | --- |
| `docId` | UUID v4, известен реестру |
| `content` | string, ≤ 10 000 000 символов (жёсткий лимит IPC) |
| `path` (openPath) | абсолютный, нормализованный, без `..` после normalize, расширение ∈ {`.mmd`, `.mermaid`}, не device path, размер файла ≤ 10 МБ |
| `expectedHash` | 64 hex-символа или null |
| `expectedMtimeMs` | целое ≥ 0 или null |
| `force` | boolean; принимается только вместе с явным подтверждением пользователя (диалог конфликта), иначе `CONFLICT` |
| `svg` | string, ≤ 20 МБ, начинается с `<?xml`/`<svg` после trim, содержит `<svg`, нет `<!DOCTYPE` с ENTITY |
| `suggestedName` | безопасное имя файла: basename, без разделителей пути, без управления, ≤ 120 символов |
| `settings` patch | только известные ключи, типы и диапазоны (zoom 0.05…8, splitRatio 0.15…0.85) |

---

## 7. Файловые операции

### 7.1. Открытие

1. System dialog (`dialog.showOpenDialog`) с фильтрами Mermaid (`.mmd`, `.mermaid`) и All files; `multiSelections` разрешён.
2. Общая Main admission проверяет путь до read/registry/watch/recent во всех entrypoints. `.md` любого регистра отклоняется; явный запрос получает понятную ошибку, `silent` session — пропуск без модального диалога. Mixed batch продолжает допустимые файлы.
3. До чтения bytes проверяется canonical target: alias `.mmd` на `.md` также запрещён. `stat` проверяет обычный файл и размер ≤ 10 МБ, затем `readFile`, бинарная проверка, BOM и UTF-8. `realpath` используется для watch/записи, исходный путь — для отображения. Alias на другой не-Markdown target допустим; это не hostile-filesystem sandbox и не защита от hard links.
4. Регистрация в `DocumentRegistry`, запуск watcher'а, отправка `DocumentSnapshot`.
5. Ошибки открытия — нативное сообщение + запись в лог (без содержимого).

**Recent files** (MRU, до 20) хранится в `settings.json`; несуществующие пути помечаются и удаляются при попытке открытия.

### 7.2. Кодировка и переносы строк

- Поддерживается **UTF-8** (с BOM и без). UTF-16/UTF-32 и прочие кодировки не поддерживаются: при BOM UTF-16 — понятная ошибка «Файл в UTF-16; сохраните его как UTF-8», файл не изменяется.
- Валидность UTF-8 проверяется `TextDecoder('utf-8', { fatal: true })`; при ошибке — отказ от открытия (не «чинить» молча).
- Для `.mmd`/`.mermaid` внутреннее представление — LF. Если CRLF больше, чем LF без CR, выбирается `crlf`; иначе `lf`. Смешанные переносы нормализуются при сохранении.
- Сохранение `.mmd`/`.mermaid`: `lf → crlf` при `eol==='crlf'`; BOM восстанавливается, если был.
- Конечный перевод строки не добавляется и не удаляется.

### 7.3. Атомарное сохранение

```
1. Проверка конфликта: stat(path).mtimeMs !== expectedMtimeMs  → SaveResult{ code:'CONFLICT', conflict: diskSnapshot }
   (если файл исчез — это не конфликт: создаём заново)
2. tmp = <dir>/.<basename>.<pid>.<rand>.tmp
3. write(tmp, bytes, { mode: исходный mode ?? 0o666 })
4. fh.sync() → fsync; close
5. rename(tmp, realpath)          // атомарная замена
6. fsync(dir) на POSIX (best effort)
7. stat → новый mtimeMs/size; sha256(bytes)
8. registry.update; watcher.suppress(hash) — игнорировать собственное событие
```

Ошибки: `EACCES/EROFS/ENOSPC/EISDIR` → `SaveResult{ ok:false, code }`; tmp-файл удаляется в `finally`; буфер остаётся грязным; recovery-снимок не удаляется.

Чтение ограничено `MAX_FILE_BYTES + 1` bytes за попытку и проверяет metadata открытого handle до и после чтения, а также canonical target. При обнаруженной нестабильности выполняются не более трёх попыток. Если файловая система не предоставляет пригодную identity, используются canonical path и доступные metadata; замена с совпадающими metadata может остаться незамеченной. Это не атомарный snapshot и не защита от намеренно враждебной файловой системы. Изменения без надёжных metadata могут остаться необнаруженными.

**Save As**: системный диалог с `defaultPath` = текущий путь или `displayName` + `.mmd`; расширение добавляется, если отсутствует; после успеха документ перепривязывается к новому пути (старый watcher останавливается, новый запускается).

Save/Save As/Close сериализованы по документу. Save подтверждает отправленный снимок, не более новые правки. Save As резервирует canonical target и повторно проверяет показанные hash/mtime после подтверждения перезаписи. Явное имя `.md` отвергается до добавления расширения; bare name получает `.mmd`. Canonical `.md` запрещён также до save/rebind и на файловой границе. Проверка конфликта и запись не являются filesystem CAS.

### 7.4. Внешние изменения и конфликты

Watcher (chokidar):

```ts
chokidar.watch(path.dirname(realpath), {
  depth: 0,
  ignoreInitial: true,
  awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 },
  atomic: true,
  followSymlinks: true,
})
```

События `change`, `add`, `unlink`; дополнительно — периодический `stat` каждые 30 с как страховка от пропущенных событий (только для открытых файлов; при совпадении mtime/size — hash не считается).

Алгоритм обработки `change`:

1. `stat` + `readFile` → новый `hash`.
2. Если `hash === registry.lastKnownHash` (наше собственное сохранение или дубликат события) → игнор.
3. Если `hash === renderer.baseHash` → игнор (содержимое то же).
4. Отправить `file:changed` с содержимым.
5. Renderer:
   - буфер чистый → применить содержимое, обновить `savedContent/baseHash/mtimeMs`, сохранить позицию курсора, обновить предпросмотр; показать ненавязчивый тост «Файл обновлён с диска».
   - буфер грязный → `diskState='external-change'`, `pendingDisk=...`, показать `ConflictDialog` (единожды; повторные изменения обновляют `pendingDisk`).
6. Выбор пользователя:
   - **Reload**: recovery-снимок локальной версии (на случай ошибки), затем применить диск.
   - **Keep**: оставить локальную; разрешение относится только к показанным hash/mtime. Save повторно проверяет диск; очередное внешнее изменение требует нового подтверждения. Безусловного `force` нет.
   - **Open copy**: создать **новую вкладку без пути** (`doc:new` с содержимым `pendingDisk`, имя `«<basename> (с диска)»`), не затрагивая текущую; сохранить её можно только через Save As. Это сохраняет инвариант «один путь — один открытый документ».

При исчезновении пути watcher ищет единственное совпадение dev/ino в родительском каталоге (без hard links). Достоверный rename меняет путь, сохраняя локальные правки и Undo. Иначе отображается статус пропавшего файла с явным выбором нового пути; содержимое остаётся. Повторное появление файла проверяется как внешнее изменение.

`watchError` (например, `EMFILE`) → деградация: watcher отключается для документа, статус «отслеживание недоступно», периодический `stat` остаётся.

### 7.5. Удаление и переименование

| Событие | Поведение |
| --- | --- |
| Файл удалён | статус, содержимое и dirty сохраняются, Save создаёт файл заново (с проверкой каталога) |
| Файл переименован/перемещён | уникальная identity в родительском каталоге сохраняет связь; неоднозначность и перемещение вне каталога требуют выбора файла |
| Каталог недоступен | `file:missing reason:'unavailable'`, повторные попытки stat с backoff |
| Файл стал read-only | `readOnly=true`, редактирование разрешено, при сохранении — понятная ошибка и предложение Save As |

---

## 8. Сессия, настройки, восстановление

### 8.1. `settings.json` (userData)

```jsonc
{
  "version": 1,
  "ui": {
    "theme": "system",            // system | light | dark
    "splitRatio": 0.5,
    "previewZoom": 1,
    "showEditor": true,
    "showPreview": true
  },
  "window": { "x": 100, "y": 100, "width": 1280, "height": 800, "maximized": false },
  "session": { "openPaths": [], "activePath": null },
  "recentFiles": [],
  "lastMermaidVersion": "12.2.0"
}
```

- Запись — атомарная (тот же алгоритм, что §7.3), debounce 300 мс.
- Миграции: `version` → функция миграции; неизвестные ключи сохраняются.
- Повреждённый JSON → бэкап `<file>.bad-<ts>`, старт с настройками по умолчанию.
- Границы окна валидируются по доступным дисплеям (`screen.getAllDisplays`), иначе центрирование.

### 8.2. Восстановление сессии

1. При старте Main читает `session.openPaths` и отдаёт Renderer.
2. Renderer последовательно открывает пути; отсутствующие — пропускает с уведомлением, удаляет из сессии.
3. Активная вкладка — по `activePath` (если открылась).
4. Для каждого файла восстанавливаются cursor, editor scroll и preview (`fit` либо `manual` с zoom/pan). Undo и SVG не сериализуются. Старые session без view state открываются с начальными значениями.
5. Сессия обновляется при открытии/закрытии/смене активной вкладки (debounce 500 мс).

Старые unsupported recent/session paths и их views отбрасываются по одному.
Неподдерживаемый activePath становится null; хорошие документы не теряются
из-за одной старой записи. Это не фильтрация recovery.

### 8.3. Recovery (аварийное завершение)

Файл `userData/recovery/<docId>.json`:

```jsonc
{
  "version": 1,
  "docId": "…",
  "path": "/abs/file.mmd",       // null для Untitled
  "content": "…",
  "baseHash": "…",              // hash диска на момент снимка
  "mtimeMs": 1720000000000,
  "eol": "lf",
  "bom": false,
  "savedAt": 1720000001234,
  "sequence": 17
}
```

- Запись запускается после 1,5 с простоя или по неподвижному deadline 10 с от первой правки серии. Event loop и диск должны быть работоспособны; время завершения I/O не ограничено. Write/drop сериализованы, UTF-8 лимит единый; ошибка видна, предыдущая копия сохраняется. После restore исходная копия удаляется только после успешной записи новой.
- Удаляется после успешного сохранения, закрытия вкладки с подтверждением, явного «Не восстанавливать».
- При старте `recovery:list` → диалог:
  - запись новее файла/файл отсутствует → «Восстановить»;
  - файл на диске изменился после снимка → «Восстановить как конфликт»;
  - «Удалить» — удаляет снимок.
- Ограничения: потеря последних ≤ 10 с при жёстком kill; снимок ≤ 5 МБ (для больших буферов autosave отключается с предупреждением в статусе).

Read-only legacy compatibility (план 17): `format: markdown`, любой другой
явный неизвестный format либо путь `.md` любого регистра означает unsupported
recovery; это относится также к `path: null`. Отсутствующий format без `.md`
совместим с Mermaid. Live IPC принимает только `mermaid` или отсутствующий format,
но никогда не преобразует явно неизвестный format в Mermaid.

Unsupported JSON не проходит migration rewrite: полный `content`, prose/fences,
EOL/BOM, неизвестные поля и `view.blocks.source` остаются побайтово неизменными.
List возвращает `restorable: false` и точный `recoveryPath`. Диалог отключает
restore, объясняет поле `content` и позволяет выделить путь. App и document store
повторно проверяют eligibility; successful restore ACK/drop для такой записи
невозможен. Закрытие диалога/перезапуск/ошибка записи не удаляют её. Только явное
удаление пользователем сохраняет прежний смысл.

7-дневный age prune сохраняется для Mermaid. Повторное чтение eligibility,
возраста и удаление выполняются внутри существующей per-document SerialQueue:
устаревший list не удаляет заменённый unsupported snapshot. Запись с тем же id
также не может заменить unsupported JSON. Для Mermaid сохранён порядок:
new document ownership → dirty → новая recovery write ACK → drop старой копии.

---

## 9. Рендеринг Mermaid

### 9.1. Инициализация

Один экземпляр Mermaid на Renderer (модуль `MermaidRenderer.ts`). `initialize` вызывается при старте и при смене темы:

```ts
mermaid.initialize({
  startOnLoad: false,
  securityLevel: 'strict',
  suppressErrorRendering: true,     // ошибка не вставляет SVG в body
  theme: dark ? 'dark' : 'default',
  themeVariables: { fontFamily: FONT_STACK, fontSize: '16px' },
  fontFamily: FONT_STACK,
  altFontFamily: FONT_STACK,
  htmlLabels: false,
  maxTextSize: 500_000,
  maxEdges: 5_000,
  logLevel: 'fatal',
  deterministicIds: true,
  deterministicIDSeed: 'mermaid-desktop-editor',
  ...diagramUseMaxWidthFalse,        // §10.2
});
```

`FONT_STACK = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'` — локальные шрифты, сетевых загрузок нет. Явное задание `fontFamily` устраняет зависимость от дефолтного (в 12.2.0 содержит лишнюю `;`) и делает подписи стабильными между ОС.

**Защищённые ключи.** Mermaid не позволяет директивам `%%{init}%%` переопределять `securityLevel`, `maxTextSize`, `maxEdges`, `suppressErrorRendering` (список `secure` в конфиге). Мы **не** отключаем `secure`; попытки понизить уровень игнорируются движком. Это проверяется тестом (§12.6, кейс S-1).

### 9.2. Конвейер рендера

```ts
async render(text: string, theme: 'light'|'dark'): Promise<RenderOutcome> {
  const gen = ++this.generation;
  const t0 = performance.now();

  const parsed = await mermaid.parse(text, { suppressErrors: true });
  if (!parsed) return { kind: 'error', message: this.lastParseError, gen, ms: … };

  const { svg } = await mermaid.render(`mde-${gen}`, text);

  if (gen !== this.generation) return { kind: 'stale', gen };   // гонка
  const clean = sanitizeSvg(svg);                                 // §9.3
  if (!clean.ok) return { kind: 'error', message: clean.reason, gen };

  return { kind: 'ok', svg: clean.svg, diagramType: parsed.diagramType, gen, ms };
}
```

- **Debounce** изменения текста: **300 мс** (в диапазоне ТЗ 250–400; выбран как компромисс отзывчивости и нагрузки на больших диаграммах).
- **Очередь**: не более одного активного `mermaid.render`; изменения во время рендера схлопываются в один отложенный запуск (latest-wins).
- **Гонки**: `generation` инкрементируется при каждом новом запросе; результат применяется только при совпадении. Тест §16.3, `acceptance.spec.ts` (R-1).
- **Таймаут**: 15 с. По истечении — `kind:'timeout'`, результат, если придёт, отбрасывается. Mermaid не умеет отменять рендер; чтобы «зависший» рендер не блокировал очередь навсегда, после таймаута очередь сбрасывается, а при повторной ошибке предлагается перезагрузить панель предпросмотра (кнопка «Перезапустить предпросмотр», пересоздаёт iframe-контейнер).
- **Индикация**: спиннер в панели предпросмотра, если рендер длится > 150 мс; в статус-баре — «Рендеринг…», затем тип диаграммы и время (в dev-режиме).
- **Ошибки**: `mermaid.parse` возвращает `false` и вызывает `parseError`; перехватываем через `setParseErrorHandler`, извлекаем `message`, `hash.loc.first_line/last_line` (если есть) → показываем в `ErrorPanel` с переходом к строке по клику. `render` может бросить и после успешного `parse` — обрабатывается тем же путём.
- **Последний успешный предпросмотр**: при ошибке SVG остаётся, контейнер получает класс `is-stale` (opacity 0.45, бейдж «Предпросмотр устарел»). Экспорт блокируется.
- **Пустой документ**: заглушка «Введите Mermaid-код».

### 9.3. Пост-санитизация SVG

Даже при `securityLevel: 'strict'` итоговый SVG проходит независимую проверку (defense in depth):

1. `DOMParser.parseFromString(svg, 'image/svg+xml')`; ошибка парсинга → отказ.
2. Удаляются опасные узлы в любом namespace: `script`, `iframe`, `object`, `embed`, `audio`, `video`, `link`, `meta`, `base`, а также все элементы HTML-namespace **вне** `<foreignObject>`.
3. `<foreignObject>` **не удаляется целиком** (иначе теряются подписи `journey`, `swimlane`, `eventmodeling` — проверено рендером): его XHTML-поддерево рекурсивно санитизируется по allowlist (`div, span, p, br, b, strong, i, em, u, s, ul, ol, li, table, thead, tbody, tr, td, th, code, pre, svg, text, tspan`) — прочие элементы разворачиваются (unwrapped) или удаляются; если после этого в нём нет непустого текста/графики — узел удаляется.
4. Удаляются атрибуты `on*`, `style` со `expression(`, `-moz-binding`, `xlink:href` с недопустимыми схемами.
5. Удаляются/обезвреживаются ссылки: `href`/`xlink:href` со схемами `javascript:`, `data:text/html`, `vbscript:`; внешние `http(s)://` и protocol-relative `//` — **удаляются** (внешние загрузки запрещены); `data:image/*` разрешены только для встроенных ресурсов Mermaid; у `<img>` внутри `foreignObject` допускаются только `data:` — иначе элемент удаляется вместе с заменой на alt-текст.
6. В `<style>`: запрещены `@import` и `url(http…)`; при обнаружении — правило вырезается; если после этого стиль пуст — удаляется.
7. Результат сериализуется `XMLSerializer`; вставка — через `container.replaceChildren(document.importNode(root, true))` (без `innerHTML` для корня).
8. Санитайзер покрыт unit-тестами с payload'ами (§16.3). Текст ошибки не содержит содержимого диаграммы.

> Примечание: mermaid сам применяет DOMPurify; наша проверка не заменяет его, а гарантирует инварианты приложения (нет внешних ссылок, нет foreignObject) независимо от настроек движка и будущих изменений.

### 9.4. Темы

- Тема приложения: `system` (по умолчанию, через `nativeTheme`), `light`, `dark`.
- При смене темы: переинициализация Mermaid с `theme: dark ? 'dark' : 'default'`, полный ре-рендер активного документа (generation++), обновление CodeMirror-темы и CSS-переменных.
- Директивы/`frontmatter` внутри диаграммы могут задать свою `theme`/`look` — это разрешено (возможность Mermaid), но не влияет на тему интерфейса и на безопасность. В статус-баре показывается фактическая тема диаграммы, если она отличается.
- Экспорт использует текущую тему SVG; отдельные настройки растрового фона отсутствуют.

---

## 10. Экспорт

### 10.1. Общие требования

- Экспортируется **последний успешный** рендер активного документа, целиком (не viewport).
- Если текущий код невалиден (renderState = error) — кнопки экспорта disabled, тултип с причиной; попытка IPC отклоняется.
- Имя файла по умолчанию: basename документа + `.svg`; расширения исходников и legacy `.png` нормализуются в `.svg`.
- Диалог сохранения — системный, с фильтром по формату.

### 10.2. Подготовка SVG

`useMaxWidth: false` задаётся для всех типов, у которых есть такая опция (flowchart, sequence, gantt, class, state, er, journey, gitGraph, pie, requirement, mindmap, timeline, quadrantChart, xychart, block, packet, kanban, architecture, radar, treemap, sankey, c4, ishikawa, wardley, cynefin, treeView, swimlane, usecase, eventmodeling, railroad, venn). Это гарантирует, что `width`/`height` SVG соответствуют полному bbox, а не 100% контейнера.

Дополнительно при экспорте клонируется SVG и:

1. Удаляются `style="max-width: …px"` и `width="100%"`.
2. `width`/`height` берутся из `viewBox` (если есть) иначе из атрибутов.
3. Добавляется `xmlns="http://www.w3.org/2000/svg"` и `xmlns:xlink`, если отсутствуют.
4. Удаляются `id`-конфликты не нужны, но если SVG вставлялся в DOM — уникальные id уже сгенерированы.
5. Дополнительный фон не добавляется; содержимое SVG сохраняется.
6. Ограничение: у `journey`, `swimlane`, `eventmodeling` Mermaid 12.2.0 использует `<foreignObject>` даже при `htmlLabels: false`. Такой SVG корректен в браузерах, но часть сторонних SVG-просмотрщиков (например, Inkscape) не отображает содержимое `foreignObject`. Это ограничение просмотрщика; растеризации в приложении нет.

### 10.3. SVG clipboard и batch

- Native SVG format + `text/plain`; Electron 45 обходится через raw OS clipboard format, без image decoder. Успех и ошибка, включая rejected IPC, отображаются toast.
- UI экспорта Markdown-блоков удалён вместе с форматом. Существующий batch IPC для SVG сохраняет compatibility, skip/overwrite, cancellation и shutdown drain; он не открывает документы и не возвращает Markdown в live support.
- Одиночный и batch экспорт используют `ExportTarget`: защита source aliases, reservation цели, повторная проверка версии и atomic write. Это не filesystem CAS: внешняя запись между проверкой и rename не исключена.
- Нормализатор старого профиля перечисляет известные поля, игнорирует `export.pngScale/pngBackground` и пустую секцию `export`; следующий save записывает актуальную модель без сброса editor/ui/window/recent/session.

### 10.4. Ошибки экспорта

| Ситуация | Поведение |
| --- | --- |
| Нет успешного рендера | кнопки disabled, сообщение «Экспорт недоступен: исправьте ошибку в диаграмме» |
| Нет прав на запись | нативное сообщение + код ошибки, файл не создаётся частично (atomic write) |
| Внешний ресурс в SVG | экспорт отменяется с объяснением |
| Превышен лимит SVG | ошибка валидации, без записи |
| Отмена диалога | `{ ok:false, canceled:true }`, ничего не пишется |

---

## 11. Интерфейс

### 11.1. Раскладка

```
┌─────────────────────────────────────────────────────────────┐
│ [Tab 1 ●] [Tab 2] [+]                          (tab bar)     │
├──────────────────────────────┬──────────────────────────────┤
│ Editor (CodeMirror 6)        │ Preview toolbar (zoom/fit/   │
│                              │ export/theme)                │
│                              │ ┌──────────────────────────┐ │
│                              │ │  SVG (pan/zoom)          │ │
│                              │ └──────────────────────────┘ │
├──────────────────────────────┴──────────────────────────────┤
│ path ● | Ln 12, Col 4 | UTF-8 | LF | flowchart | ✓ | 100%   │
└─────────────────────────────────────────────────────────────┘
```

- Разделитель перетаскивается (pointer events), двойной клик — 50/50; ограничения 15–85 %; значение сохраняется (`ui.splitRatio`).
- Панели можно скрыть через View (одна панель на весь экран), состояние сохраняется.
- Высота статус-бара 24 px, шрифт 12 px; длинный путь обрезается по центру с тултипом.

### 11.2. Редактор (CodeMirror 6)

Расширения: `lineNumbers`, `highlightActiveLine`, `history`, `drawSelection`, `dropCursor`, `indentOnInput`, `bracketMatching`, `closeBrackets`, `autocompletion` (ключевые слова Mermaid), `search({ top: true })`, `highlightSelectionMatches`, `EditorView.lineWrapping` (по умолчанию включён), тема (светлая/тёмная), `keymap` (`defaultKeymap`, `searchKeymap`, `historyKeymap`, `indentWithTab`).

- Отступ 2 пробела, `insertSpaces: true`.
- Подсветка Mermaid: собственный `StreamLanguage` (`mermaidLanguage.ts`): комментарии `%%`, frontmatter `---` (YAML), директивы `%%{…}%%`, ключевые слова типов диаграмм, участники/узлы, строки, числа, стрелки/связи, стили classDef, `click`; регистронезависимые ключевые слова для `graph/flowchart`, `sequenceDiagram` и т.д.
- Автодополнение учитывает тип диаграммы и позицию: заголовок, направление, начало строки тела. В комментариях, строках и frontmatter предложения подавляются; это не полноценный Mermaid parser.
- Поиск/замена — панель CodeMirror, `Cmd/Ctrl+F`, `Cmd/Ctrl+Alt+F`.
- Undo/Redo — история CodeMirror на документ; раздельная для каждой вкладки (редактор пересоздаётся при смене вкладки с сохранением `EditorState` в памяти — решение: держать `EditorState` каждого документа, чтобы сохранять undo-историю и выделение при переключении).
- Курсор/выделение при внешнем обновлении: сохраняется по возможности (anchor/head), при уменьшении документа — клампится.
- Вставка большого текста: без ограничений до 10 МБ; для > 1 МБ — предупреждение в статус-баре.

### 11.3. Предпросмотр

- Контейнер с `overflow: hidden`, внутренний `<div class="canvas">` с `transform: translate(x,y) scale(z)`.
- Zoom: колесо с `Ctrl/Cmd` — к курсору; кнопки `+`/`−` — к центру; диапазон 0.1–8; отображение процента.
- Pan: drag левой кнопкой по пустому месту/с зажатым пробелом; курсор `grab/grabbing`.
- Fit to Screen: `min(containerW / svgW, containerH / svgH) * 0.95`, ограничение сверху 1 (не увеличивать), центрирование.
- Reset: 100 %, центрирование.
- При новом рендере: если пользователь не менял масштаб — применяется Fit; иначе сохраняется текущий transform и позиция (по возможности).
- `ResizeObserver` на контейнере для пересчёта Fit.
- Русское имя Fit — «Показать целиком», английское — Fit / Fit to screen.
  Toolbar переносит actions без сжатия icon buttons. Его собственный scroll
  ограничен половиной preview; для экстремальной ширины доступна также горизонтальная
  прокрутка. Диаграмма сохраняет положительную высоту; keyboard focus и pointer
  после прокрутки достигают каждого действия. Fit math/ResizeObserver не меняются.
- Доступность: SVG получает `role="img"` и `aria-label` = имя документа; кнопки с `aria-label`.

### 11.4. Статус-бар

`путь` · `● несохранённые` · `Ln/Col` · `UTF-8` · `EOL` · `тип диаграммы` · `состояние рендера` (✓ / спиннер / ⚠ с текстом) · `zoom %` · `Mermaid 12.2.0`.

Ошибка рендера показывается в раскрываемой панели над статус-баром (первые 3 строки + «подробнее»), с кнопкой «Перейти к строке», если известна позиция.

### 11.5. Диалоги

| Диалог | Содержимое |
| --- | --- |
| About | название, версия приложения, Electron/Chromium/Node, **Mermaid 12.2.0**, лицензии, ссылка на локальный файл лицензий (без сети) |
| Shortcuts | таблица горячих клавиш (платформенные подписи) |
| Conflict | имя файла, объяснение, три действия с пояснением последствий |
| Recovery | список снимков (файл, время), Восстановить/Удалить/Пропустить |
| Export | SVG, имя документа, экспорт/отмена; batch — выбор блоков, overwrite, прогресс/отмена |
| Error (нативный) | фатальные ошибки ФС |

Все диалоги — фокус-трап, `Esc` = отмена, возврат фокуса на инициатора.

### 11.6. Клавиатура и доступность

- Полный список — README и Shortcuts-диалог.
- Фокус-видимые элементы, `:focus-visible` стили, контраст ≥ 4.5:1 для текста.
- Все иконки-кнопки имеют `aria-label`; вкладки — `role="tablist"/"tab"` c `aria-selected`.
- Новые кнопки панелей используют `.tool-btn` и общие states/tokens из `app.css`:
  `.tool-btn--icon`, `.tool-btn--compact-icon` (24×24), `.tool-btn--tree-chevron`
  (20×22). Локальные правила задают компоновку/перенос, а не отдельные border,
  background, hover, pressed, focus-visible или disabled. Dialog actions используют
  существующий `.btn`. Общая component library не требуется. Проверка правила —
  `uiConsistency.spec.ts` и computed styles в обеих темах.
- `.tabs` имеет min-height 40 px: переход 0→1→0 не меняет boundaries shell.
  Горизонтальная прокрутка вкладок и перенос общего toolbar при resize сохраняются.
- `prefers-reduced-motion` — отключение анимаций.
- Язык интерфейса — ru/en, по умолчанию ru; переключение в меню «Вид → Язык». Общий typed-словарь находится в `src/shared/i18n.ts`. Системное оформление диалогов следует языку ОС; пользовательский текст и диагностика Mermaid не переводятся.

---

## 12. Безопасность

### 12.1. Модель угроз

| Угроза | Вектор | Мера |
| --- | --- | --- |
| Выполнение произвольного JS из диаграммы | HTML/SVG/`click`/`javascript:` | `securityLevel: strict`, `htmlLabels: false`, CSP, пост-санитизация, нет `bindFunctions` |
| Чтение локальных файлов из Renderer | `nodeIntegration`, `file://` fetch | `nodeIntegration:false`, `sandbox:true`, CSP `connect-src 'none'`, IPC-валидация |
| Утечка документа в сеть | `<img>`, CSS `url()`, fetch, telemetry | фильтр запросов в Main, CSP, отсутствие сетевого кода, тесты |
| Подмена UI/навигация | `will-navigate`, `window.open` | блокировка, `setWindowOpenHandler(() => ({action:'deny'}))` |
| Повреждение файлов | гонки сохранения, внешняя запись | atomic write, hash/mtime-проверки, recovery |
| Огромный ввод (DoS) | 10 МБ текста, 100k рёбер | лимиты, таймаут, дебаунс, отмена |

### 12.2. Настройки окна

```ts
new BrowserWindow({
  webPreferences: {
    preload: path.join(__dirname, '../preload/index.js'),
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    experimentalFeatures: false,
    spellcheck: false,           // исключает любые обращения за словарями
    devTools: is.dev,
  },
});
```

`app.enableSandbox()` вызывается до `ready`.

### 12.3. CSP

Prod (`index.html` meta, а также заголовок `Content-Security-Policy` в ответе обработчика схемы `app://`):

```
default-src 'none';
script-src 'self';
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:;
font-src 'self' data:;
connect-src 'none';
media-src 'none';
object-src 'none';
frame-src 'none';
worker-src 'self' blob:;
base-uri 'none';
form-action 'none';
```

`style-src 'unsafe-inline'` необходим Mermaid (инлайн-стили в SVG). `worker-src` — на случай внутренних воркеров Cytoscape/ELK; сеть всё равно запрещена `connect-src`.

Dev: дополнительно `'unsafe-eval'`, `ws://127.0.0.1:*`, `http://127.0.0.1:*` — только для Vite HMR; dev-CSP не попадает в релиз (проверяется тестом сборки).

### 12.4. Сетевые запросы

- `session.defaultSession.webRequest.onBeforeRequest`: разрешены только `app:` (в production) / dev-сервер, `devtools:`, `blob:`, `data:`; всё остальное — `{ cancel: true }` + запись в лог (без URL-параметров).
- В dev разрешён `http://localhost:<vitePort>` и `ws://localhost:<vitePort>`.
- `session.setPermissionRequestHandler((_, __, cb) => cb(false))`, `setPermissionCheckHandler(() => false)`.
- `setSpellCheckerEnabled(false)`, `session.clearHostResolverCache()` не требуется.
- `app.commandLine.appendSwitch('disable-features', 'NetworkService')` — **не используется** (ломает загрузку); фильтр запросов достаточен.

### 12.5. Навигация и внешние ссылки

- `will-navigate` → `event.preventDefault()` для любых URL, кроме `app://bundle/…` (в dev — dev-сервера).
- `setWindowOpenHandler` → `deny`; `shell.openExternal` в MVP **не вызывается** (Help → About/Shortcuts — локальные диалоги). Ссылки внутри Mermaid-диаграмм не активны (`strict` + санитизация), внешние `href` вырезаются.
- `webContents.on('will-attach-webview')` → `preventDefault`.

### 12.6. Тесты безопасности (обязательные)

| ID | Атака | Ожидание |
| --- | --- | --- |
| S-1 | `%%{init: {"securityLevel":"loose"}}%%` + `<img src=x onerror=alert(1)>` в label | нет выполнения JS, HTML экранирован, SVG без `onerror`, `securityLevel` остаётся strict |
| S-2 | `click A "javascript:alert(1)"` | клик не активен, `javascript:` удалён |
| S-3 | `click A "https://example.com"` | ссылка удалена/не активна, нет навигации |
| S-4 | `<foreignObject><body onload=…>` (через HTML-label) | `foreignObject` отсутствует |
| S-5 | markdown-изображение `![x](https://example.com/a.png)` | внешний URL отсутствует в SVG, сетевого запроса нет |
| S-6 | CSS `@import url(https://…)` через `themeCSS`-директиву | правило вырезано |
| S-7 | диаграмма 10 МБ / 20 000 рёбер | понятная ошибка лимита, приложение живо |
| S-8 | внешние запросы при старте/рендере/экспорте | 0 запросов (CDP Network + `onBeforeRequest` счётчик) |
| S-9 | попытка `fetch('/etc/passwd')` из devtools-консоли Renderer | CSP `connect-src 'none'` блокирует; `window.require` отсутствует |

### 12.7. Логи

- Формат: JSON-lines в `userData/logs/main.log`, ротация 5 × 2 МБ.
- Поля: timestamp, level, event, code, docId (hash-префикс), basename, размеры, длительности. **Никогда**: содержимое документа, полный путь, URL, текст ошибки парсинга целиком (только код/первая строка без содержимого).
- Renderer пишет только через `console` (в prod — отключено), ошибки рендера не логируются с текстом.

---

## 13. Производительность и устойчивость

### 13.1. Методика измерений

Измерения проводятся на референсной машине (Apple M-серия, 16 ГБ; CI: 2 vCPU) e2e-тестом `perf.spec.ts`, который:

1. Загружает фикстуры из `tests/fixtures/perf/` (10, 50, 200, 500 узлов; текст 5 КБ, 100 КБ, 1 МБ).
2. Вводит текст программно (без «человеческой» скорости), замеряет: время `mermaid.render`, время до применения SVG, число кадров с задержкой > 100 мс (long tasks), peak JS heap.
   Отдельно измеряются **холодный** (первый рендер после запуска, включает ленивую загрузку модулей и layout-движка) и **тёплый** рендеры: при подготовке спецификации первый рендер `architecture` занял 5.5 с против 20–300 мс у остальных типов — это цена загрузки ELK/модулей, а не дефект диаграммы.
3. Результаты публикуются в CI-артефакт `perf-report.json`; пороги фиксируются после первого прогона (baseline), а не назначаются заранее (требование ТЗ 6.2).

**Измеренный baseline** (macOS 27.2, arm64, Apple Silicon; `tests/e2e/perf.spec.ts`, 2026-10-31):

| Узлов | Символов | `mermaid.render` | Полный цикл (ввод + debounce 300 мс + рендер) |
| --- | --- | --- | --- |
| 10 | 292 | 139 мс | 484 мс |
| 100 | 3 172 | 198 мс | 513 мс |
| 400 | 13 972 | 710 мс | 1 035 мс |

**Пороговые значения для CI** (с запасом на вариативность общих раннеров): 100 узлов — рендер ≤ 4 000 мс, 400 узлов — рендер ≤ 8 000 мс и полный цикл ≤ 12 000 мс. Baseline на Apple Silicon — 139/198/710 мс; пороги намеренно консервативны, чтобы ловить регрессии порядка нескольких раз, а не колебания нагрузки на shared-раннере.

**Целевые ориентиры для интерактивной работы:**

| Сценарий | Ориентир |
| --- | --- |
| Ввод символа при диаграмме 100 узлов | кадр < 16 мс, рендер ≤ 300 мс |
| Диаграмма 200 узлов | первый рендер ≤ 1.5 с |
| Диаграмма 500 узлов | ≤ 5 с, UI отзывчив (отмена устаревших) |
| Текст 1 МБ | редактор открывается ≤ 2 с, предпросмотр может быть отключён предупреждением |

### 13.2. Лимиты

| Параметр | Значение | Поведение при превышении |
| --- | --- | --- |
| Размер файла | 10 МБ | отказ открыть с сообщением |
| `maxTextSize` Mermaid | 500 000 символов | ошибка парсинга Mermaid (показывается понятно) |
| `maxEdges` | 5 000 | ошибка Mermaid |
| Таймаут рендера | 15 с | бейдж «слишком долго», кнопка перезапуска предпросмотра |
| Recovery-снимок | 5 МБ | autosave отключается, статус-предупреждение |

### 13.3. Устойчивость

- Любая ошибка рендера/парсинга ловится; приложение не падает (глобальные `window.onerror`/`unhandledrejection` → тост, не белый экран).
- Ошибки ФС не приводят к потере буфера.
- При повторяющихся ошибках рендера (> 3 подряд) — предложение «Перезапустить предпросмотр».
- `Renderer process gone` → Main перезагружает окно, recovery-снимки уже на диске; при повторном падении (2 раза за 5 мин) — диалог с предложением открыть лог.

---

## 14. Матрица Mermaid-типов (закреплено `mermaid@12.2.0`)

Матрица построена интроспекцией установленного пакета (`mermaid.parse`/`detectType`, реестр опций конфигурации) и **проверена рендером всех примеров в Chromium 156** (Playwright, 2026-10-31): 32/32 фикстуры + `info` рендерятся без ошибок, внешних ссылок и `<script>`. Полная версия с примерами — `docs/mermaid-matrix.md`; здесь — перечень и правила.

**Поддерживается (33 diagram id для 32 документированных типов — `railroad` даёт два id — плюс служебный `info`):**

| # | Тип (syntax) | diagram id | Статус | Экспериментальный |
| --- | --- | --- | --- | --- |
| 1 | `flowchart` / `graph` | `flowchart-v2` | stable | — |
| 2 | `sequenceDiagram` | `sequence` | stable | — |
| 3 | `classDiagram` | `classDiagram` | stable | — |
| 4 | `stateDiagram-v2` | `stateDiagram` | stable | — |
| 5 | `erDiagram` | `er` | stable | — |
| 6 | `journey` | `journey` | stable | — |
| 7 | `gantt` | `gantt` | stable | — |
| 8 | `pie` | `pie` | stable | — |
| 9 | `quadrantChart` | `quadrantChart` | stable | — |
| 10 | `requirementDiagram` | `requirement` | stable | — |
| 11 | `gitGraph` | `gitGraph` | stable | — |
| 12 | `C4Context`/`C4Container`/`C4Component`/`C4Dynamic`/`C4Deployment` | `c4` | stable | — |
| 13 | `mindmap` | `mindmap` | stable | — |
| 14 | `timeline` | `timeline` | stable | — |
| 15 | `sankey-beta` (совместим с `sankey`) | `sankey` | stable | — |
| 16 | `xychart-beta` | `xychart` | beta | да |
| 17 | `block-beta` | `block` | beta | да |
| 18 | `packet-beta` | `packet` | beta | да |
| 19 | `kanban` | `kanban` | stable | — |
| 20 | `architecture-beta` | `architecture` | beta | да |
| 21 | `radar-beta` | `radar` | beta | да |
| 22 | `eventmodeling` | `eventmodeling` | stable | — |
| 23 | `treemap-beta` | `treemap` | beta | да |
| 24 | `venn-beta` | `venn` | beta | да |
| 25 | `ishikawa-beta` | `ishikawa` | beta | да |
| 26 | `wardley-beta` | `wardley` | beta | да |
| 27 | `cynefin-beta` | `cynefin` | beta | да |
| 28 | `treeView-beta` | `treeView` | beta | да |
| 29 | `usecase-beta` | `usecase` | beta | да |
| 30 | `swimlane-beta` | `swimlane` | beta | да |
| 31 | `railroad-ebnf-beta` | `railroadEbnf` | beta | да |
| 32 | `railroad-abnf-beta` | `railroadAbnf` | beta | да |
| 33 | `agentflow` | `agentflow` | beta | да |
| 34 | `info` | `info` | служебный | — |

**Не поддерживается (осознанно, документировано):**

| Тип | Причина |
| --- | --- |
| `zenuml` | требует внешнего плагина `@mermaid-js/mermaid-zenuml`, отсутствующего в официальном пакете `mermaid`; добавление внешнего плагина противоречит требованию «официальный npm-пакет» |
| `abnf` | модуль `abnfDiagram` присутствует в дистрибутиве, но не зарегистрирован детектором в `mermaid@12.2.0` (недоступен через публичный API); ABNF доступен как `railroad-abnf-beta` |

**Правила:**

1. Матрица версионируется вместе с версией Mermaid (`docs/mermaid-matrix.md` содержит хеш версии).
2. CI-тест `matrix.spec.ts` рендерит фикстуру каждого типа; при обновлении Mermaid тест падает, если появился неучтённый `diagramType` или тип перестал рендериться.
3. Экспериментальные (beta) типы помечаются в README и в матрице; их совместимость может меняться при обновлении движка.
4. KaTeX-математика: поддержка включается, если не требует внешних ресурсов; проверяется отдельной фикстурой (math) — при неудаче помечается ограничение в README.

---

## 15. Сборка, упаковка, CI/CD

### 15.1. electron-vite

- `main` → `out/main/index.js` (CJS, `externalizeDepsPlugin`).
- `preload` → `out/preload/index.js` (CJS, sandbox-совместимый).
- `renderer` → `out/renderer/index.html` + assets (`base: './'`).
- В production Renderer загружается по привилегированной схеме **`app://bundle/index.html`** (`protocol.handle`), а не по `file://`: это даёт стандартный origin, корректную работу ES-модулей и динамических чанков Mermaid, а также позволяет отдавать CSP-заголовок. Схема регистрируется как `standard`, `secure`, `supportFetchAPI`.
- Mermaid — в Renderer-бандле; динамические чанки Mermaid (`chunks/mermaid.*`) эмитятся рядом и загружаются по относительным путям. Проверка: e2e-тест в **упакованной** сборке (`dist:dir`) рендерит диаграмму.
- `build.rollupOptions.output.manualChunks`: `mermaid` → отдельный чанк (`vendor-mermaid`) для кэша/читаемости; при проблемах с file:// — `inlineDynamicImports` (решение фиксируется по результату e2e).

### 15.2. electron-builder (`electron-builder.yml`)

```yaml
appId: app.mermaideditor.desktop
productName: Mermaid Desktop Editor
directories:
  output: release
  buildResources: build
files:
  - out/**/*
  - package.json
  - "!**/*.map"
asar: true
compression: normal
artifactName: Mermaid-Desktop-Editor-${version}-${os}-${arch}.${ext}
mac:
  target: [{ target: dmg, arch: [arm64] }]
  category: public.app-category.developer-tools
  identity: "-"             # ad-hoc подпись (запуск на Apple Silicon без сертификата); нотаризация — отдельный workflow
  hardenedRuntime: false
linux:
  target: [{ target: AppImage, arch: [x64] }]
  category: Development
  desktop: { Name: "Mermaid Desktop Editor", Comment: "Offline Mermaid diagram editor" }
win:
  target: [{ target: portable, arch: [x64] }]
  signAndEditExecutable: false   # без сертификата (в CI Windows — неподписанный portable)
```

- macOS `.dmg` содержит `.app` (стандартный layout electron-builder).
- Windows portable `.exe` распаковывается во временный каталог при запуске (допустимо ТЗ).
- AppImage — один файл, требует `chmod +x` и FUSE (или `--appimage-extract-and-run`); документируется в README.
- Иконки: `build/icon.icns`, `build/icon.ico`, `build/icon.png` (1024×1024). Генерируются скриптом из SVG средствами Chromium (без внешних зависимостей) и коммитятся.

### 15.3. Артефакты и контрольные суммы

- Имена: `Mermaid-Desktop-Editor-0.1.0-mac-arm64.dmg`, `…-linux-x86_64.AppImage`, `…-win-x64.exe` (без пробелов, чтобы имена совпадали с ассетами GitHub Releases и `SHA256SUMS.txt`).
- `npm run checksums` создаёт `SHA256SUMS.txt` по всем артефактам (сортированный, POSIX-формат), публикуется в релизе.
- `release.yml` на тег `v*` собирает все три платформы, публикует артефакты + `SHA256SUMS.txt`.
- Кросс-сборка Linux/Windows возможна локально в Docker (`npm run dist:linux:docker` / `dist:win:docker`); для Windows на arm64-хосте скрипт ставит multiarch `libc6/libstdc++6/zlib1g` для NSIS. Это использовано для проверки артефактов.

### 15.4. Воспроизводимость

- `npm ci` с `package-lock.json` (lockfileVersion 3).
- Точные версии зависимостей (без диапазонов).
- `ELECTRON_BUILDER_CACHE`/`ELECTRON_CACHE` в CI кэшируются.
- `SOURCE_DATE_EPOCH` не используется (asar/zip содержат временные метки) — «бинарно воспроизводимые» сборки не обещаются; воспроизводимость = одинаковый `package-lock.json` + одинаковые входные файлы + фиксированный toolchain. Явно отражено в README.
- Проверка `npm ci --ignore-scripts` в CI для аудита (затем полный `npm ci` с разрешёнными скриптами electron/electron-builder).

> **Замечание по npm 11:** новые версии npm могут блокировать postinstall-скрипты (`allowScripts`). В README и CI фиксируется `npm install-scripts approve electron esbuild electron-winstaller` (или `npm ci --foreground-scripts` с явным списком), иначе бинарник Electron не скачается — это уже наблюдалось при подготовке спецификации.

### 15.5. CI (`.github/workflows/ci.yml`)

Триггеры: `push` (ветки), `pull_request`.

| Job | Платформа | Шаги |
| --- | --- | --- |
| `quality` | ubuntu-24.04 | `npm ci`, `lint`, `typecheck`, `test:unit`, `format:check` |
| `e2e` | ubuntu-24.04 (xvfb), macos-14, windows-2025 | `npm ci`, `npm run build`, `npx playwright test` (Electron) |
| `package` | матрица 3 ОС | `npm run dist:*`, `npm run checksums`, upload artifacts |
| `no-network-audit` | ubuntu | e2e-тест S-8 (0 сетевых запросов) |

Кэш: npm + Electron. Время job'ов — цель ≤ 15 мин каждый.

### 15.6. Release (`.github/workflows/release.yml`)

- Триггер: push тега `v*` (и `workflow_dispatch`).
- Матрица 3 ОС → сборка → `SHA256SUMS.txt` → `softprops/action-gh-release` (или `gh release upload`) с артефактами.
- Подпись/notarization — отдельный опциональный `sign.yml` (ручной запуск, секреты `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`, `CSC_LINK`, `CSC_KEY_PASSWORD`, `WIN_CSC_LINK`). В MVP не блокирует релиз; инструкции в README.

### 15.7. Запуск неподписанных сборок (документируется в README)

- macOS: `xattr -dr com.apple.quarantine "/Applications/Mermaid Desktop Editor.app"` или «Системные настройки → Конфиденциальность и безопасность → Всё равно открыть».
- Windows: SmartScreen → «Подробнее» → «Выполнить в любом случае».
- Linux: `chmod +x *.AppImage`; при отсутствии FUSE — `./*.AppImage --appimage-extract-and-run`.

---

## 16. Тестовая стратегия

### 16.1. Уровни

| Уровень | Инструмент | Что покрывает |
| --- | --- | --- |
| Unit | Vitest (jsdom) | stores, FileService (tmp-dir), EOL/BOM, atomic write, sanitizeSvg, export sizing, matrix parse, conflict state machine, settings миграции |
| Component | Vitest + @vue/test-utils | TabBar, StatusBar, Splitter, диалоги |
| E2E | Playwright + Electron | сценарии приёмки ТЗ 7.1–7.10, реальный FS, упакованная сборка smoke |
| Manual smoke | чек-лист README | 3 ОС, визуальная проверка, установка без Node.js |

### 16.2. E2E-инфраструктура

- `_electron.launch({ args: ['out/main/index.js'], env: { MDE_USER_DATA: tmpdir, MDE_E2E: '1' } })`.
- Main уважает `MDE_USER_DATA` (переопределение `app.setPath('userData', …)`) и `MDE_E2E` (отключает анимации, ускоряет debounce до 0 в тестах, включает тестовые хуки).
- Тестовые хуки: `window.__MDE_TEST__ = { getState(), openPath(p), setContent(...), save(), saveAs(), closeAll(), waitForRender() }` — **только** при `MDE_E2E=1` (флаг `e2e` в `AppInfo`); в обычной сборке хуки не устанавливаются.
- Подмена системных диалогов в E2E (иначе native-диалоги блокируют прогон):
  `MDE_E2E_OPEN_PATHS` (JSON-массив), `MDE_E2E_SAVE_DIR` / `MDE_E2E_SAVE_PATH`,
  `MDE_E2E_CONFIRM` (`save|discard|cancel`), `MDE_E2E_CONFLICT` (`reload|keep|openCopy`).
  Переменные учитываются **только** при `MDE_E2E=1`.
- На Linux-раннерах CI без user namespaces — `MDE_E2E_NO_SANDBOX=1` (только для тестов; в релизе sandbox всегда включён).
- Файловые операции в тестах — во временных каталогах; внешние изменения имитируются записью файла из теста.
- Скриншоты — только для падений (артефакты CI).

### 16.3. Набор тестов

| Файл | Покрытие |
| --- | --- |
| `tests/unit/documentStore.spec.ts` | dirty, save, конфликты, вкладки, закрытие |
| `tests/unit/fileService.spec.ts` | EOL/BOM, atomic write, права, конфликт mtime, ошибки |
| `tests/unit/sanitizeSvg.spec.ts` | S-1…S-6 на уровне строки SVG |
| `tests/unit/mermaidMatrix.spec.ts` | все 33 id парсятся; нет неучтённых типов |
| `tests/unit/settingsStore.spec.ts` | миграции, повреждённый JSON, границы окна |
| `tests/unit/exportMath.spec.ts` | viewBox → размеры, масштаб, лимит 16384 |
| `tests/e2e/acceptance.spec.ts` | сценарии 7.1–7.10 |
| `tests/e2e/conflict.spec.ts` | внешние изменения, все ветки конфликта |
| `tests/e2e/session.spec.ts` | восстановление сессии и recovery |
| `tests/e2e/security.spec.ts` | S-1…S-9, сетевые запросы |
| `tests/e2e/export.spec.ts` | SVG целиком независимо от zoom/pan, `foreignObject`, отсутствие PNG, rejected clipboard IPC |
| `tests/e2e/shutdown.spec.ts` | штатный exit main/descendants без forced harness cleanup; Save/Discard/Cancel, render/batch, macOS reopen |
| `tests/e2e/lifecycle.spec.ts` | меню, темы, закрытие с сохранением/отменой, Save As |
| `tests/e2e/recovery.spec.ts` | аварийное завершение и восстановление буфера |
| `tests/e2e/packaged.spec.ts` | рендер в упакованной сборке (R-1) |
| `tests/e2e/edgecases.spec.ts` | stale-предпросмотр, zoom/pan/fit, reload/keep конфликтов, read-only, лимит размера, отмена Save As, multi-tab сессия |
| `tests/e2e/perf.spec.ts` | baseline измерений |

### 16.4. Матрица приёмки ТЗ §7

| Сценарий ТЗ | Автотест | Ручной smoke |
| --- | --- | --- |
| 1. Создать → предпросмотр → сохранить → открыть | `acceptance.spec.ts` | да |
| 2. Все типы диаграмм рендерятся | `matrix` + `acceptance` (33 фикстуры) | выборочно |
| 3. Некорректный синтаксис | `acceptance` | да |
| 4. Быстрые правки, только актуальный результат | `acceptance` (generation) | да |
| 5. Внешнее изменение: чистый/грязный | `conflict.spec.ts` | да |
| 6. Вкладки, Save As, закрытие, сессия | `session.spec.ts` | да |
| 7. Экспорт SVG целиком, offline | `export.spec.ts` | да |
| 8. Запуск релизов без Node.js | CI + ручной чек-лист | обязательно на 3 ОС |
| 9. Нет сетевых запросов | `security.spec.ts` S-8 | да |
| 10. Недоверенный ввод | `security.spec.ts` S-1…S-7, S-9 | да |

### 16.5. Ручной smoke-test (каждая ОС, перед релизом)

1. Установить/запустить артефакт на машине **без Node.js**.
2. Открыть пример, отредактировать, сохранить, перезапустить — сессия восстановлена.
3. Внешнее изменение файла при чистом и грязном буфере.
4. SVG-файл (открыть в браузере offline), clipboard и batch; закрытие крестиком/«Выход» во время обычной и фоновой работы, отсутствие оставшихся процессов экземпляра.
5. Проверить меню и горячие клавиши (платформенные).
6. Проверить отсутствие сетевых запросов (Activity Monitor / Resource Monitor / `ss -tp`).
7. Проверить тёмную тему и масштабирование.
8. Заполнить чек-лист в PR релиза.

---

## 17. Обработка ошибок и сообщения

| Код | Сообщение пользователю (ru) | Где |
| --- | --- | --- |
| `OPEN_NOT_UTF8` | «Файл не в кодировке UTF-8. Пересохраните его в UTF-8 и попробуйте снова.» | нативный диалог |
| `OPEN_BINARY` | «Файл выглядит бинарным и не может быть открыт как Mermaid-код.» | нативный |
| `OPEN_TOO_LARGE` | «Файл больше 10 МБ — редактирование таких файлов не поддерживается.» | нативный |
| `OPEN_UNSUPPORTED_EXT` | «Поддерживаются файлы .mmd и .mermaid.» | нативный/статус |
| `SAVE_CONFLICT` | «Файл был изменён на диске после открытия. Перезагрузить, оставить мою версию или открыть дисковую копию?» | ConflictDialog |
| `SAVE_EACCES` | «Нет прав на запись в этот файл. Используйте «Сохранить как…».» | тост + статус |
| `SAVE_ENOSPC` | «На диске недостаточно места. Изменения сохранены в буфере и в резервной копии.» | нативный |
| `RENDER_PARSE` | «Ошибка в диаграмме: <первая строка ошибки>» + позиция | ErrorPanel |
| `RENDER_TIMEOUT` | «Рендеринг занимает слишком много времени.» + кнопка перезапуска | бейдж |
| `RENDER_LIMIT` | «Диаграмма превышает лимиты Mermaid (…)» | ErrorPanel |
| `EXPORT_NO_RENDER` | «Экспорт недоступен: в диаграмме ошибка.» | тултип |
| `EXPORT_EXTERNAL` | «Диаграмма содержит внешний ресурс; экспорт без сети невозможен.» | нативный |

Тексты хранятся в `src/shared/messages.ts` (ru), с ключами для будущей локализации.

---

## 18. Логирование и диагностика

- `main/services/Logger.ts`: уровни, JSON-lines, ротация; `event`-имена стабильны (`doc.open`, `doc.save`, `watch.change`, `render.error`, `export.svg`).
- Dev: `console` Renderer + DevTools.
- Диагностика из UI: Help → «Скопировать сведения о системе» (версии, ОС, размеры, коды последних ошибок — без содержимого).
- E2E собирает лог Main как артефакт при падении.

---

## 19. Ограничения и точки расширения

### 19.1. Ограничения MVP (документируются в README)

1. `.md` не поддерживается. Legacy recovery доступен только как неизменённый JSON по указанному в диалоге пути; автоматического извлечения fences или конвертации нет.
2. Автоматическое обнаружение rename ограничено родительским каталогом и уникальной dev/ino identity без hard links. Для перемещения за пределы наблюдения и неоднозначности используется выбор файла.
3. Diff показывает ограниченный изменённый диапазон с общим prefix/suffix; полная дисковая копия доступна отдельно. Это не трёхсторонний merge.
4. Восстанавливаются cursor/scroll и preview fit/manual; Undo и SVG не сохраняются между запусками.
5. Recovery запускается после 1,5 с простоя, но не позднее 10 с от первой правки серии при работоспособных event loop и диске. Лимит 5 MiB UTF-8; превышение и ошибки видны, предыдущая копия сохраняется. Время завершения медленного I/O не ограничено таймером.
6. `.mmd`/`.mermaid` нормализуют EOL и сохраняют BOM. Пользовательские `.md` не изменяются и не удаляются.
7. ZenUML и отдельный keyword `abnf` не поддерживаются. ABNF доступен как `railroad-abnf-beta` (см. §14).
8. Экспорт SVG-only. PNG assets и security MIME сохраняются независимо от удалённой функции экспорта.
9. Нет автообновлений, телеметрии, сетевых функций.
10. Язык интерфейса — ru/en; native OS chrome следует настройкам ОС.
11. SVG для `journey`, `swimlane`, `eventmodeling` содержит `<foreignObject>` (особенность Mermaid 12.2.0): корректен в браузерах, но часть сторонних SVG-просмотрщиков может не отобразить подписи.

### 19.2. Требует согласования до реализации

| Вопрос | Предложение | Почему важно |
| --- | --- | --- |
| Язык интерфейса | реализованы ru/en, по умолчанию ru | проверка application-owned строк входит в приёмку доработок |
| `htmlLabels: false` | принять | Меняет вид некоторых диаграмм (markdown/HTML в подписях рендерится как текст) ради переносимого SVG и безопасности |
| Политика `click`-ссылок | полностью отключены в MVP | Требование безопасности; интерактивные диаграммы не работают |
| Пороговые значения производительности | зафиксировать после baseline-прогона | ТЗ требует измерений, а не произвольных чисел |

### 19.3. Точки расширения (не реализуются в MVP)

- Markdown-документы и редактирование их блоков исключены из live support.
- `DiagramAdapter` интерфейс — для внешних плагинов (ZenUML).
- `ExportFormat` — PDF/WebP.
- `Settings.version` — миграции; `secure`-конфиг Mermaid — централизован.
- Watcher уже наблюдает родительский каталог; поиск перемещений по всему filesystem не реализован.

---

## 20. Приложения

### 20.1. Значения по умолчанию

| Параметр | Значение |
| --- | --- |
| Debounce рендера | 300 мс |
| Recovery | idle 1500 мс, deadline 10 с |
| Debounce настроек/сессии | 300 / 500 мс |
| Таймаут рендера | 15 000 мс |
| Таймаут закрытия | 10 000 мс |
| Лимит файла | 10 МБ |
| `maxTextSize` / `maxEdges` | 500 000 / 5 000 |
| Split ratio | 0.5 (0.15…0.85) |
| Zoom | 1.0 (0.1…8) |
| Recent files | 20 |
| Recovery размер | 5 MiB UTF-8 |
| Логи | 5 × 2 МБ |

### 20.2. Расширения файлов

Только `.mmd`, `.mermaid` — открытие и сохранение диаграммы. При Save As для bare name
добавляется `.mmd`, явный `.md` отвергается. Новые package associations не содержат
`.md`; ранее сохранённые ОС ассоциации автоматически не очищаются.

### 20.3. Формат `SHA256SUMS.txt`

```
<64 hex>  <artifact-name>
```

### 20.4. Ссылки

- ТЗ: `docs/00-business/README.md`
- Анализ: `docs/01-analysis/README.md`
- История изменений: `CHANGELOG.md`
- Трассируемость: `docs/03-traceability/README.md`
- План: `docs/04-implementation-plan/README.md`
- Матрица: `docs/mermaid-matrix.md`

## 21. Проводник (Unreleased, 2026-11-13)

Согласованный план `13-file-explorer-plan/README.md` сохранён без изменений. Проводник
добавляет навигацию по одному корню, не новый lifecycle документов и не file CRUD.
Отдельные native dialogs открывают файл и папку. Отмена/ошибка кандидата сохраняет
прежнее дерево. Внешние наборы путей классифицируются Main последовательно:
первая папка становится кандидатом, лишние дают notice, файлы передаются прежнему
`documents.openPath`; unsupported файлы доходят до общей admission для понятной
ошибки, а не исчезают при классификации.

`DirectoryExplorer` принадлежит конкретному окну: root generation, чтение
непосредственных потомков, directory revisions, подписки. `explorerHandlers`
проверяет trusted owner/mainFrame, runtime payload, generation, компонентную
принадлежность root. Каждый компонент проверяется через lstat и realpath;
symlink-каталоги — листья. Явно выбранный root symlink canonicalize. Это защита
прикладной навигации и обычных гонок, не обещание OS sandbox против враждебной
одновременной подмены filesystem. Имена выводятся текстом, содержимое файлов
listing не читает.

`explorerStore` хранит выбор и раскрытие, итеративно разворачивает выбранную
ветку с concurrency 1. Цель фиксируется при запуске. Пересекающееся сворачивание,
скрытие, смена root и закрытие отменяют обход. Обычный read не раскрывает узлы.
`FileExplorer` отображает плоский список видимых строк с ARIA tree, клавиатурой,
отдельными selection/active marker и подсказками полного пути. Папки сортируются
перед файлами, затем по имени стабильным сравнением; скрытые папки и node_modules
не исключаются. Удалённый выбор переходит к ближайшему оставшемуся предку.

План `15-explorer-appearance-plan/README.md` уточняет представление и ввод, не меняя
backend/store/IPC/lifecycle. Основная строка при click немедленно только выбирает
элемент и передаёт focus дереву: нет чтения файла, открытия или активации вкладки.
Double click и Enter используют одно действие: файл открывает/активирует прежнюю
вкладку с сохранением dirty content, обычная папка переключается один раз,
directory symlink остаётся листом. Имя, SVG и свободное место равнозначны.
Chevron изолирует click/dblclick, игнорирует второй pointer click (`detail > 1`),
но сохраняет native activation (`detail = 0`). Retry и сообщения находятся вне
activation area; повторный pending read не создаётся. Команды ветки работают
от selection папки, независимо от canonical active document.
При primary pointerdown на loading/error detail, включая retry, его высота
сохраняется до ухода указателя с самого detail: завершение read между clicks не
подставляет дочернюю строку под второй click. Pointer cancel и keyboard navigation
также освобождают место. Это локальная геометрия компонента, без таймера double
click или нового состояния store. Второй click chevron возвращает focus дереву,
подавляя только повторный toggle.

Раскрытая пустая папка, включая каталог только с unsupported файлами, не имеет
текста или постоянного detail-placeholder. `aria-expanded` и chevron отражают
раскрытие. Loading/error/retry и временная защита hit area между clicks остаются;
watcher добавляет подходящий файл без ручного повторного раскрытия.

Панель оформлена в стиле VS Code, не является native OS control. Локальные
inline SVG имеют единый размер 16 px; строка — 22 px, шрифт — 13 px, header —
34 px, его три icon buttons — 24 px с ru/en title и доступным именем.
Отступ и guides используют шаг 12 px, визуальная глубина ограничена доступной
шириной, `aria-level` остаётся фактическим. Scoped light/dark tokens различают
hover, focused/inactive selection и active marker; спокойная боковая отметка
selection сохраняется без постоянной яркой рамки при focus редактора.
Длинный заголовок сокращается раньше кнопок, ошибки и progress переносятся.
История визуальной проверки — `16-explorer-appearance-verification/README.md`.
План 17 заменяет отдельный дизайн кнопок проводника общими вариантами §11.6;
актуальные screenshots и измерения — `18-ui-consistency-verification/README.md`.

Параметры `explorer { rootPath, visible, width }` сохраняются только узкими
командами Main. Generic renderer settings patch не принимает эту ветку,
session или recentFiles. Defaults: hidden/no root, 240 CSS px. Ширина 140–480 px,
в layout ограничена доступной шириной с резервом 240 px для документа и разделителя; исходный
split ratio не меняется. Раскрытие и selection между запусками не сохраняются.

Подписки Chokidar независимы от document watchers: по экземпляру на отображаемую
папку, depth 0, followSymlinks false, atomic false. Root наблюдается и свёрнутым.
Listener устанавливается до ready и первого snapshot; события меняют revision,
серии объединяются за 75 мс. Не более одного reader на каталог; snapshot с
изменившейся revision повторяется до трёх раз, затем видимая ошибка/retry.
Hide/collapse/root switch закрывают ненужные subscriptions, show перечитывает
раскрытые. Shutdown синхронно инвалидирует экземпляр и ждёт все начатые close,
включая уже удалённые подписки. Cancel не запускает cleanup, macOS reopen
создаёт новый экземпляр.

Ресурсные пределы: 512 одновременно отображаемых наблюдаемых каталогов,
5000 каталогов на команду обхода, ready 5 с, отдельное чтение 15 с. При превышении
показывается ошибка с retry, дерево не обрезается молча. Список файлов не имеет
скрытого лимита. Эти бюджеты не гарантируют время завершения системного I/O:
поздние результаты логически отбрасываются. Измерения и ограничения платформ —
`14-file-explorer-verification/README.md`.
