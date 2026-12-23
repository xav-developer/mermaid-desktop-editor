# Согласованность UI и форматов: отчёт реализации

Дата: 2026-11-14. Статус: **BLOCKED / NOT COMPLETE**, Repair **2/5**.
Независимый code review пройден; итоговый goal gate оставляет C7/C8
неподтверждёнными из-за intermittent failures. Разделы 1–8 сохраняют историю
реализации и исправлений. Продолжение причинной диагностики по запросу
пользователя приведено в §9; успешные повторы не отменяют failures.

## 1. Исходное состояние и scope

- Исходный и текущий HEAD: `2ec17e2215be87a7ce7ebed55d88b71cb3975840`.
  Изменения остаются в рабочем дереве, commit/tag/push не выполнялись.
- До реализации был только untracked `docs/17-ui-consistency-plan/README.md`.
  Он сохранён дословно, SHA-256:
  `72677bc95b3e06cd9f90ae8d372018891f98e9969bce67c124de24dab6739870`.
- Scope — пять правок плана 17. Версия, зависимости/lockfile, package/release
  и исторические планы/отчёты не менялись. AppImage не запускался.
- Проверена среда macOS 27.2.1 (26B131), arm64; Node 26.13.0, npm 11.20.0,
  Electron 45.2.1, Playwright 1.64.1. Проверялся source build `out`, а не `release`.
- [Source/build/evidence identity](../screenshots/ui-consistency/source.json).

## 2. Решения по форматам и сохранённым данным

### Live admission

`DocumentFormat` теперь только `mermaid`. Общий `openDocument` проверяет
расширение до чтения, registry, watcher и recent; это охватывает диалог, прямой
IPC, recent/session, argv, повторный запуск, системный запрос и drop.
Явный запрос получает локализованную ошибку; silent session пропускает запись.
Mixed batches продолжаются после неподдерживаемого файла.

`FileService.assertDocumentTarget` отвергает входной и canonical `.md` любого
регистра до bytes read/write. Alias `.mmd` на `.md` не обходит запрет.
Alias на иной backing extension сохраняет прежнюю совместимость. Save As
проверяет явный `.md` до `ensureExtension`; bare name получает `.mmd`.
Save/rebind и файловая граница повторяют защиту. Reservation, watchers,
mutation drain и conflict protocol сохранены.

Open/Save As предлагают Mermaid, новый package metadata не содержит `.md`.
Это не удаляет ранее сохранённые ОС associations. Live create/save/saveAs/recovery
не принимают явно неизвестный format и не преобразуют его в Mermaid.

### Legacy recovery

Выбран read-only fallback, без автоматического извлечения fenced blocks:

- `format: markdown`, иной явный неизвестный format или путь `.md` означают
  unsupported; `path: null` не делает Markdown восстановимым.
- Отсутствующий format совместим с Mermaid, только если путь не `.md`.
- JSON остаётся побайтово неизменным: prose, несколько/незакрытые fences,
  mixed EOL/BOM, hash/mtime/sequence, неизвестные поля и `view.blocks.source`.
- Для unsupported нет migration rewrite, age prune и overwrite тем же id.
  Read/list работают без записи. Диалог показывает selectable JSON path,
  объясняет поле `content`, отключает restore; App/store проверяют eligibility.
- Escape, закрытие окна и restart не удаляют копию. Явное «Удалить» сохраняет
  прежнее назначение. Для Mermaid остаются семь дней retention и порядок
  ownership → dirty → ACK новой recovery write → drop старой копии.
- Prune повторно читает eligibility/возраст и удаляет внутри той же
  per-document SerialQueue: устаревший list не служит основанием удаления.

Recent/session фильтруются по одной записи, без потери допустимых документов
из-за старого `.md`. Это не затрагивает recovery.

Удалены недостижимые Markdown UI, structural history и live block bookkeeping.
Generic CodeMirror cache/Undo, document lifecycle и batch SVG IPC сохранены.
`shared/markdown.ts` остаётся read-side dependency старого view migration:
это не live support формата.

## 3. Геометрия и внешний вид

### Воспроизведённая причина скачка

До исправления при 0→1→0 высота TabBar была **35→40→35 CSS px**.
Кнопка создания давала 26 + 8 padding + 1 border = 35; вкладка с close
увеличивала content до 31 и shell до 40. Toolbar не менял своей высоты,
но его y и граница workspace сдвигались на 5 px.

Минимальное исправление — `.tabs { min-height: 40px }`, без фиксации окна,
таймеров или скрытия содержимого:

| Окно / zoom, ru/light | Workspace y до, 0→1→0 | После | Toolbar height |
| --- | --- | --- | --- |
| 1280×800 / 1 | 70→75→70 | 75→75→75 | 35 |
| 1280×800 / 1.5 | 70→75→70 | 75→75→75 | 35 |
| 720×480 / 1 | 70→75→70 | 75→75→75 | 35 |
| 720×480 / 1.5 | 100→105→100 | 105→105→105 | 65 |

Новый E2E проверяет равенство boundaries в 16 комбинациях theme/language/window/
zoom. В en при минимальном окне/zoom 1.5 общий toolbar помещается в 35 px;
русский закономерно переносится в 65 px. Это resize, не зависимость от tabs.

### Проводник и кнопки

Пустые и unsupported-only каталоги раскрываются без постоянного detail или
placeholder. Chevron/aria-expanded, loading/error/retry, progress и watcher
сохранены. Временная защита hit area между clicks не удалена.

Header, empty-state и retry используют `.tool-btn`; компактные icon buttons —
24×24, tree chevron — 20×22. Локальные background/border/state overrides удалены.
Default/hover/pressed/focus-visible/disabled сравниваются с общим variant
в обеих темах. SVG, names и gestures не менялись. Правило закреплено в §11.6
спецификации; новая component library не вводилась.

### «Показать целиком»

Русские label/title/подсказка согласованы; английские Fit / Fit to screen
сохранены. Fit math не менялась. Toolbar переносит кнопки без сжатия и имеет
локальный scroll с max-height 50%, сохраняя положительную высоту диаграммы.
При preview 29,104 px доступны обе оси scroll; это аварийно узкая раскладка,
а не обещание показать все подписи одновременно. E2E проверяет отсутствие
пересечений, все пять keyboard actions и pointer Fit после прокрутки.

### Visual review

Сохранены [66 before/after PNG и DOM measurements](../screenshots/ui-consistency/README.md)
на одинаковых настройках. До — отдельный build исходного HEAD, сохранённый
до правок; после — актуальный source. Baseline повторно запущен независимо
от текущего `out`; старый package не использовался.

Просмотрены парные light/ru normal, light/ru min zoom 1.5, dark/en min zoom 1.5,
dark/ru focus-visible, light/en hover и экстремально узкий preview. Видны:
исчезновение пустых строк, сохранённая ошибка/retry, общие рамки/focus,
несжатые ±, новая подпись и локальная прокрутка. Все четыре theme/language
комбинации и четыре window/zoom комбинации присутствуют в артефактах.
На минимальном окне часть действий требует scroll; это отмечено явно,
а не скрыто обрезкой screenshot.

## 4. Тесты и перенос прежних сценариев

Новые `formatAdmission.spec.ts`, `uiConsistency.spec.ts`, `legacyRecovery.spec.ts`
и дополнения validators/docHandlers/documentStore проверяют запреты до
побочных эффектов, canonical aliases, mixed batches, byte identity recovery,
retention race, сохранение settings, geometry и UI states.

Прежние crosscutting Markdown fixtures перенесены на Mermaid:

| Сценарии | Сохранённый контракт |
| --- | --- |
| editorFocus, workspaceLayout | DOM focus/selection, hidden editor, cache, cursor/scroll, resize/restart |
| improvements, repairs | BOM/CRLF, ru/en, пустой ввод/Undo, reload/restart |
| nextImprovements, repair1/3 | независимые histories документов, native Undo/Redo, latest session без plaintext, большой source |
| repair2/4 | dedup, ordered watcher events, pending admissions, dirty ownership, recovery ACK-before-drop |
| saveWatcher BOM/EOL | actual rename, точные BOM/CRLF bytes, own observation без ложного конфликта для обоих Mermaid extensions |
| batch | существующий SVG IPC, invalid start, длинный basename, лимит jobs |

Удалены только Markdown-specific fence rejection, structural duplicate/delete/
cross-block undo и бюджет structural snapshots. Сценарии удаления/reorder
Markdown-блоков заменены актуальными reload/session проверками, а не объявлены
работающими для больше не поддерживаемого формата. Искусственная задержка
Markdown hash удалена вместе с отсутствующим live hash path; recovery race
проверяется на реальном write ACK. Retries и timeouts не расширялись.

## 5. Команды и результаты

| Команда | Результат |
| --- | --- |
| `npx vitest run tests/unit/{validators,docHandlers,legacyRecovery,documentStore,documentViewMigration,settings}.spec.ts` | 6 файлов, 133 passed |
| `npx playwright test tests/e2e/{improvements,editorFocus,workspaceLayout,repair1,repair2,repair3,repair4,nextImprovements,repairs,explorer}.spec.ts` | 90 passed, 2.8 min |
| `npx playwright test tests/e2e/{uiConsistency,formatAdmission}.spec.ts` | после последнего расширения state/narrow matrix: 6 passed, 12.0 s |
| `npx playwright test tests/e2e/saveWatcher.spec.ts` | после переноса последнего legacy fixture: 25 passed, 41.2 s |
| `npm run lint` | PASS |
| `npm run format:check` | PASS |
| `npm run typecheck` | PASS: node/web/e2e |
| `npm run test:unit`, три финальных диагностических запуска | 27 файлов: **345 passed → 344 passed / 1 failed → 345 passed**; общий статус не PASS |
| `npm run test:e2e` с указанным ниже environment | **168 passed / 1 skipped**, 5.4 min; source build прошёл |
| `git diff --check` | PASS |
| `shasum -a 256 docs/17-ui-consistency-plan/README.md` | исходный hash совпал |

Full E2E запущен так (переменная отключает только optional старый package;
сам script выполняет `npm run build && playwright test`):

```bash
MDE_PACKAGED_EXECUTABLE=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui17-no-packaged-build npm run test:e2e
```

Visual probes выполнены последовательно в отдельных каталогах:

```bash
node /private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui17-before-recheck/probe.mjs
node /private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui17-before-recheck/narrow-probe.mjs
node /private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui17-final-evidence/probe.mjs
node /private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui17-final-evidence/narrow-probe.mjs
```

Все четыре завершились успешно. Дополнительный Node assert по сохранённым JSON
подтвердил одинаковые native window sizes до/после, переход 35→40→35 до правки,
равенство всех четырёх boundaries после неё и наличие 33 PNG в каждой папке.
Отдельное сравнение bytes с `git show HEAD:<path>` подтвердило неизменность
59 исторических файлов, package/lockfile и выпущенных секций CHANGELOG.
Проверены Mermaid-only filters/associations. Markdown исключён из Prettier
самим проектом; документация просмотрена отдельно.

Итоговые [логи Repair 0](../screenshots/ui-consistency/checks/): `lint.txt`, `format.txt`,
`typecheck.txt`, `unit-current-repeats.txt`, `full-e2e-final.txt`.
Full E2E выполнялся независимо от результата трёх unit runs; exit code всей
цепочки — **1**, поскольку один из них завершился с failure.
Единственный E2E skip — неизменённый `packaged.spec.ts`, причина:
«Нет упакованной сборки». Это не проверка имеющегося старого release.

### Промежуточные failures, не скрытые итоговым повтором

- Первый focused unit run: **142 passed / 1 failed** — перенесённый тест
  pending admission выпускал watcher events уже после публикации вкладки
  из-за лишних `await`. Fixture исправлен: ordered events поступают в одной
  microtask до admission completion. Assertions latest content/hash сохранены.
- Первый новый targeted E2E: **3 passed / 3 failed**. Причины:
  неправильный `file.openRecent.payload` (нужен `{ path }`), неверный ожидаемый
  wrap английского toolbar (35, не 65 px) и fault injection по `/var` вместо
  canonical `/private/var`, поэтому ошибка каталога не возникала. Также
  уточнён accessible name retry — «Повторить загрузку». Это ошибки новых
  fixtures/oracles, не автоматически списанные watcher timeouts.
- После этих исправлений targeted E2E: **6 passed**; после расширения
  retry/chevron states и настоящей ширины 29 px: снова **6 passed**.
- Первый full E2E: **167 passed / 1 failed / 1 skipped**, 8.4 min; дополнительно
  worker teardown timeout 90000 ms. Пропущенный при переносе case
  `saveWatcher.spec.ts:533`, `BOM и EOL md`, всё ещё пытался открыть `.md`.
  Запрет открытия вызвал нативное сообщение и timeout ожидающего IPC.
  Это связанный с изменением формата дефект миграции теста, не прежний
  watcher/listing timeout. Case перенесён на `.mermaid`; проверки actual rename,
  классификации own observation, clean state и UI сохранены, ожидаемые bytes
  теперь заданы явно как BOM + CRLF. Test не удалён и не пропущен.
  [Полный лог первого запуска](../screenshots/ui-consistency/checks/full-e2e-first.txt).
- После копирования evidence `format:check` обнаружил четыре JSON с
  форматированием `JSON.stringify`, отличающимся от Prettier. Исправлено
  только форматирование копий measurements, значения и исходные captures
  не менялись; manifest hashes обновлены. Повторная цепочка проверок
  остановилась на format check, не выполняя typecheck/unit/full E2E.
  Перед остановкой `saveWatcher.spec.ts` прошёл **25/25**, lint — PASS.
- Следующая цепочка прошла lint/format/typecheck, но unit run завершился
  **344 passed / 1 failed**: `fileWatcher.spec.ts:148`, scenario
  `watcher error unpublished, physical rename, external`, за стандартную
  секунду `vi.waitFor` не появился `watch.changed` с size 12 (0 вызовов logger).
  Full E2E этой цепочки не запускался. Сам FileWatcher и его test/config
  не изменялись; FileService изменён, поэтому failure нельзя автоматически
  назвать pre-existing без baseline evidence. [Лог](../screenshots/ui-consistency/checks/unit-watcher-failure.txt).
  Отдельный diagnostic запуск `npx vitest run tests/unit/fileWatcher.spec.ts`
  **10 раз на HEAD и 10 раз на текущем source** дал по **110/110 passed**.
  HEAD извлечён read-only командой `git archive HEAD` во временный каталог,
  использует те же зависимости; это не переключение рабочего дерева.
  Дополнительно `npm run test:unit` **три раза на HEAD**:
  каждый раз **26 файлов / 323 passed**.
- В трёх финальных full unit runs текущего source: **345/345**, затем
  **344/345**, затем **345/345**. Второй раз тот же assertion `fileWatcher.spec.ts:148`
  не получил `watch.changed` с size 12, теперь scenario `unpublished/own`.
  То есть сбой повторился под полным набором, но не в изолированном focused run.
  На baseline он не воспроизведён; **причина и связь с изменением не установлены**.
  Timeout, retries, test/config и production FileWatcher не менялись.
  Никакое исправление watcher этим отчётом не заявляется. Диагностические повторы
  не стирают failures; нужны отдельное воспроизведение и разбор при test gate.
- Первичная сборка baseline во временном каталоге не нашла `vite`
  (`ERR_MODULE_NOT_FOUND`); после подключения существующего `node_modules`
  build прошёл. Зависимости не устанавливались/обновлялись.
- Baseline build предупреждает о внешнем `outDir`; visual probes —
  `MODULE_TYPELESS_PACKAGE_JSON` для импортируемого test helper. Это
  предупреждения, не failures; ради них конфигурация приложения не менялась.

## 6. Ограничения и независимые gates

- Windows/Linux, native package/installer associations и Finder/Open With
  в установленном приложении здесь не проверялись. Second-instance — настоящий
  второй Electron process; drop — DOM DataTransfer настоящих File; системный
  путь проверяется на app event/IPC границе, не через GUI ОС. Native dialogs
  подменяются E2E fixtures; filters и package metadata проверены в source diff.
- Проверки пути не являются hostile-filesystem sandbox/CAS: hard links и гонки
  внешней замены symlink между проверкой и I/O не получают новых гарантий.
- JSON fallback требует ручного извлечения поля `content`; внутри приложения
  неподдерживаемая копия не редактируется и не преобразуется.
- Исходный watcher timeout и отдельный appeared timeout теперь подтверждены
  на baseline независимой проверкой (§7). Это не означает, что любой timeout —
  pre-existing. Для missing сразу после Save As нужна отдельная классификация.
- Full E2E не должен запускать имеющийся старый package: optional packaged smoke
  исключён явным отсутствующим `MDE_PACKAGED_EXECUTABLE`, без изменения теста.
- Независимые code review, test verification и goal verification: **PENDING**.
  Их выводы не заменяются этим implementation report.

## 7. Repair 1/5

### Независимые findings и границы исправления

Прочитаны [независимый отчёт Repair 0](../screenshots/ui-consistency/repair1/independent-repair0.txt)
и [raw trace baseline native failure](../screenshots/ui-consistency/repair1/independent-native-failure.txt).
Исходные evidence остаются в
`/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui17-independent-1iZ5cg/`.

| Finding | Классификация и действие |
| --- | --- |
| C2: unreadable/corrupt recovery допускает overwrite | MAJOR, CHANGE_RELATED. Исправлен write-side guard ниже. |
| 14 `checks/*.log` исключены `.gitignore` | MINOR, CHANGE_RELATED. Сохранены побайтовые `.txt` копии, ссылки обновлены; `.gitignore` не менялся. Старые локальные logs не удалены. |
| `fileWatcher.spec.ts:148`, 0 `watch.changed` | PRE_EXISTING: baseline reproducer показывает отсутствие native callback после rename вплоть до cleanup. Guard отсутствует на HEAD, поэтому не является необходимой причиной этого воспроизведения. |
| `docHandlers` appeared после own rename, current:706 / HEAD:618 | PRE_EXISTING: один и тот же failure на обеих версиях, независимые trace-current-5 / trace-baseline-5 сохранены. |
| `docHandlers.spec.ts:577`, missing сразу после Save As | Исходная классификация UNKNOWN: у независимого current run 6 нет полной trace. Исследуется отдельно, не объединяется с двумя предыдущими symptoms. |

### Fail-closed write guard

`RecoveryStore.readEnvelope` отделяет чтение/классификацию существующего JSON
от UI read fallback и read-side migration. Только `ENOENT` чтения означает
отсутствующую запись. EACCES/EIO, JSON parse error и неклассифицируемые поля
прерывают write до mkdir/temp/rename. Read/list по-прежнему могут вернуть null.
Отсутствующий format у корректной Mermaid-записи остаётся допустимым.

Write eligibility и запись остаются в той же per-document SerialQueue;
вложенного queue.run нет. Write guard не вызывает migration rewrite, поэтому
отказ последующей записи не меняет bytes/mode старой копии. Новой lifecycle
архитектуры, изменений watcher или UI нет.

Добавлены regressions:

- настоящий `chmod(0200)` с подтверждённым EACCES на service и публичном
  Electron recovery IPC; повторяется тот же request с тем же id;
- EIO/EACCES fault injection, invalid JSON/null/неклассифицируемые поля;
- точные bytes, unknown metadata, mode и отсутствие temp после отказа;
- ENOENT, supported existing без format, продолжение очереди после отказа;
- отсутствие migration rewrite при EROFS записи поддерживаемого snapshot;
- обычный Save после подмены canonical `.mmd` на symlink `.MD`: отказ,
  неизменные bytes/symlink и локальный несохранённый buffer (`saveState: error`).

До исправления guard: `npx vitest run tests/unit/legacyRecovery.spec.ts` —
**10 failed / 10 passed**; публичный IPC regression — **1 failed / 1 passed**,
EACCES write ошибочно вернул `{ ok: true }`. После исправления:
`npx vitest run tests/unit/{legacyRecovery,documentViewMigration,documentStore}.spec.ts` —
**85 passed**; source build и
`npx playwright test tests/e2e/{recoveryWriteGuard,formatAdmission}.spec.ts --retries=0` —
**4 passed**. [Raw red/green logs](../screenshots/ui-consistency/repair1/).
POSIX permission tests требуют non-root; здесь на macOS они выполнялись без skip.
Новые EIO/EROFS cases — явный fault injection, а не имитация аппаратного сбоя.

### Диагностика Save As missing и итоговые проверки

Выполнена заранее ограниченная матрица **6 × (HEAD → current)** полных unit suites.
HEAD получен через `git archive HEAD` в отдельной временной папке; зависимости
скопированы APFS clone. Независимый baseline не изменялся.
Внешний collector сохраняет trace также при закрытии watcher, добавлены
`rm/unlink/lstat` и начало/конец close. Production, assertions, timeout и retries
ради диагностики не менялись. Команда в каждой из двух папок:

```sh
WATCH_TRACE_DIR="$D/trace-$variant-$run" \
NODE_OPTIONS="--import=$D/trace-watch.mjs" npm run test:unit
```

Здесь `D=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui17-repair1`.
[Collector](../screenshots/ui-consistency/repair1/trace-watch.mjs.txt),
[extract script](../screenshots/ui-consistency/repair1/extract-saveas.mjs.txt) и все
12 stdout logs `trace-{baseline,current}-{1..6}.txt` сохранены в [repair1/](../screenshots/ui-consistency/repair1/).

| Запуск | HEAD | Current |
| --- | --- | --- |
| 1–5 (каждый) | 323 passed | 357 passed |
| 6 | 322 passed / 1 failed: `directoryExplorer.spec.ts:122` | 355 passed / 2 failed: тот же `directoryExplorer:122` и `fileWatcher:148` |

Новый symptom `directoryExplorer:122` (`expected 0 to be greater than 0`)
воспроизведён и на HEAD: PRE_EXISTING, без утверждения о конкретной native причине.
`fileWatcher:148` относится к уже независимо подтверждённому pre-existing symptom.
Ни один из них не классифицирует Save As missing.

Все 12 запусков прошли `docHandlers`, включая именно удаление сразу после Save As.
Для положительного контроля выделены traces case с `content: sent`,
а не другого теста, также удаляющего `target.mmd`:
[baseline](../screenshots/ui-consistency/repair1/saveas-success-baseline.txt) и
[current](../screenshots/ui-consistency/repair1/saveas-success-current.txt).
Полные traces соответствующих процессов сохранены рядом как `saveas-*-raw.txt`.
Completion rows связаны только по определённому `id` выбранного start;
native rows от других test roots не включаются через совпадение `undefined`.

Наблюдаемый успешный путь: после Save As созданный файл включён в initial scan,
старый watcher закрыт, прочитано `sent`; после `rm` native raw приходит примерно
через 41/43 ms, `native.unlink` — через 143,5/145,5 ms (HEAD/current), затем
filesystem read path получает ENOENT. Сам тест подтверждает публикацию
`file:missing`. На current перед stat виден дополнительный canonical realpath
из format admission. Это наблюдаемое отличие, а не доказательство причины сбоя.

**Save As missing остаётся UNKNOWN.** У исходного failed run нет полной trace,
а здесь symptom не воспроизведён. Нельзя установить, где прервалась цепочка
native delivery → чтение → публикация, или объявить её pre-existing по двум
другим timeout. Instrumentation также влияет на scheduling. Успешные controls
не отменяют [исходный failure](../screenshots/ui-consistency/repair1/independent-trace-current-6.txt)
и не снимают ограничение для безусловного gate. Watchers не изменены.

### Source/capture provenance

Сверка с независимо сохранённым Repair 0 показала единственное изменение
production: `src/main/services/RecoveryStore.ts`. В capture manifest совпали
59 renderer/preload/shared entries (включая отсутствие удалённого файла)
и все 70 visual evidence entries: 66 PNG и 4 JSON. Повторного capture нет.
`source.json` сохраняет исходные `before`/`after`, а `testedBuild` описывает
новый backend build; исходный manifest сохранён как
`repair1/capture-source-repair0.txt`. Старый `after` включал `.DS_Store`;
для нового aggregate этот файл явно исключён, без изменения старой identity.

SHA-256 docs17 остаётся
`72677bc95b3e06cd9f90ae8d372018891f98e9969bce67c124de24dab6739870`.
Исторические docs01/04–16, version/dependencies, Git history и watcher implementation
не изменялись. Package/dist/release build и AppImage не запускались.

### Итоговые проверки Repair 1

После последних type-safe изменений guard, без diagnostic hooks:

| Команда | Результат |
| --- | --- |
| `npx prettier --check src/main/services/RecoveryStore.ts tests/unit/legacyRecovery.spec.ts tests/e2e/recoveryWriteGuard.spec.ts` | PASS |
| `npx vitest run tests/unit/{legacyRecovery,documentViewMigration,documentStore}.spec.ts` | 85 passed |
| `npm run lint` | PASS |
| `npm run format:check` | PASS |
| `npm run typecheck` | node/web/e2e PASS |
| `npm run test:unit` | 357 passed, 27 файлов |
| `MDE_PACKAGED_EXECUTABLE="$D/no-packaged-executable" npm run test:e2e` | source build PASS; **170 passed / 1 skipped**, 5.4 min |
| `npm run format:check` после обновления manifest | PASS |
| `node "$D/verify-evidence.mjs"` | source/build/evidence hashes, UI identity, portable files, ссылки и docs17 PASS |
| `git diff --check` | PASS |

Логи `final-*.txt` сохранены в [repair1/](../screenshots/ui-consistency/repair1/).
Успешный итоговый unit run не отменяет failures из bounded matrix и UNKNOWN выше.
В последнем E2E `CI` не задан, retries=0; единственный skip — прежний optional
packaged smoke с явно отсутствующим executable. Оба новых regression tests
выполнились, не skipped. `D` тот же, что в диагностической матрице.

Для переносимой проверки manifest скопировать
`repair1/verify-evidence.mjs.txt` во внешнюю временную папку с расширением `.mjs`
и выполнить Node из корня проекта. Проверяются 196 source entries,
70 capture evidence, 52 неигнорируемых portable evidence и 102 build files.
Build SHA-256:
`b7471294851bf0c4c63d346b197c23ff29ceade945a05df06437418a4d0b4f03`.
Renderer/preload entrypoints также совпадают с capture build.

Repair 1 передаётся на повторные независимые **review и test**, затем goal gate.
Безусловный ACCEPTED не назначается; остаточный UNKNOWN явно сохранён.

## 8. Repair 2/5: canonical export aliases

Goal verifier обнаружил пропуск execution specification: сохранение пользовательских
`.md` по исходному C1 распространяется и на export aliases. Это уточнение покрытия
исходного требования docs17, не шестая функция и не изменение baseline требований.
На настоящем Electron `diagram.svg → single.MD` и
`diagram-block-001.svg → batch.MD` возвращали `ok: true` и заменяли Markdown на SVG.
[Исходный отчёт](../screenshots/ui-consistency/repair2/goal-export-alias-report.txt)
сохранён без изменения. Такое же поведение HEAD не отменяет C1.

### Минимальный guard и contracts

Единственное production-изменение Repair 2 — `ExportTarget.ts`: сразу после
`canonical(finalPath)` расширение target проверяется без учёта регистра.
Для `.md` выбрасывается существующий `AppError('EXPORT_WRITE_FAILED')`.
Проверка стоит до `rejectSource`, reservation, `version`/content stream,
confirmation, `produce`, mutation и binary write.

- Single IPC: `{ ok: false, code: 'EXPORT_WRITE_FAILED', message }`.
- Batch IPC: прежнее отображение в `{ ok: false, code: 'EXPORT_FAILED', message }`.
- При batch policy `skip` запрещённый target также даёт ошибку, не skipped success.
- Cancel остаётся `{ ok: false, canceled: true }`.
- Batch `busy` очищается прежним `finally`; `used` по-прежнему расходует index
  неуспешной попытки. Следующий корректный index доступен.

Canonical/version recheck перед commit, защита открытого source, reservation,
atomic write и shutdown не менялись. Нет redesign `FileService`, нового exporter
или обещания защиты от произвольного внешнего TOCTOU/hardlink сценария.

### Regressions и red evidence

В `nextImprovements.spec.ts` реальные `.svg` symlinks ведут в закрытые
`.md/.MD/.Md`, отсутствующие в registry, при policy default/overwrite/skip.
Проверяются `AppError` и code, bytes с BOM/CRLF, сохранённая ссылка,
отсутствие temp/reservation и вызовов source check/content stream/confirmation/
produce/commit/mutation/binary write. Stream spy вызывает настоящий
`createReadStream`; положительный non-md control подтверждает его подключение.
Non-md alias сохраняет skip/overwrite/cancel. Прежние race/version/source-protection
и cleanup tests оставлены.

В `exportExtras.spec.ts` проверены точные single/batch error envelopes,
отсутствие confirmation, `busy`/`used`, освобождение reservation и следующий index.
В `export.spec.ts` публичный preload IPC настоящего Electron проверяет все три
варианта регистра в single и batch (обе policy), неизменные bytes/symlink,
успешный non-md alias и следующую корректную batch-запись. Markdown target
не открывается в приложении.

До guard:

- `npx vitest run tests/unit/{nextImprovements,exportExtras}.spec.ts`:
  первоначально **13 failed / 30 passed**, включая один ошибочный oracle нового
  positive control (ожидал только `size`, реальный результат содержит также `path`).
  Oracle исправлен на точный `{ path: target, size: 6 }`, не ослаблен.
  Повтор до production fix: **12 failed / 31 passed**, все failures относятся
  к пропущенному canonical guard.
- `npx playwright test tests/e2e/export.spec.ts -g 'export IPC' --retries=0`:
  **2 failed** — оба IPC ошибочно возвращают `ok: true`.

Все raw logs, включая первоначальную ошибку oracle, сохранены как переносимые
`.txt` в [repair2/](../screenshots/ui-consistency/repair2/). Failed IPC attachments
сохранены отдельно в
`/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui17-repair2/red-ipc-artifacts/`.

После guard:

| Команда | Результат |
| --- | --- |
| `npx prettier --check src/main/services/ExportTarget.ts tests/unit/nextImprovements.spec.ts tests/unit/exportExtras.spec.ts tests/e2e/export.spec.ts` | PASS |
| `npx vitest run tests/unit/{nextImprovements,exportExtras,legacyRecovery}.spec.ts` | **64 passed** |
| `npm run build` | PASS, только source build |
| `npx playwright test tests/e2e/{export,recoveryWriteGuard}.spec.ts --retries=0` | **8 passed** |

Проверены также recovery fail-closed и обычный Save после canonical `.MD` swap:
Repair 1 остаётся защищённым. Зависимости, версия и package build не менялись.

### Source identity и итоговые проверки

Сравнение с `repair2/source-repair1.txt` подтвердило ровно четыре изменения
production/test source: `ExportTarget.ts` и три перечисленных test suites.
Recovery, Save As и watcher source byte-identical Repair 1.
Все 59 renderer/preload/shared entries и 70 capture evidence совпали:
66 PNG не переснимались и не перезаписывались.
`source.json` обновляет текущие source/build hashes, сохраняя capture builds
Repair 0 и отдельную identity Repair 1. Новый aggregate исключает `.DS_Store`:
102 файла, SHA-256
`5f9b0a2a8e83593b9869fe4e8f85f252750c9765529bf330d077a27634c35db3`.
Renderer/preload entrypoints остались прежними.

Итоговый запуск без diagnostic hooks:

| Команда | Результат |
| --- | --- |
| `npm run lint` | PASS |
| `npm run format:check` | PASS |
| `npm run typecheck` | node/web/e2e PASS |
| `npm run test:unit` | **370 passed**, 27 файлов |
| `MDE_PACKAGED_EXECUTABLE="$D/no-packaged-executable" npm run test:e2e` | source build PASS; **171 passed / 1 failed / 1 skipped**, 5.7 min, exit 1 |
| `npm run format:check` после обновления evidence manifest | PASS |
| `node "$D1/verify-evidence.mjs"` и `git diff --check` | PASS |

`final-*.txt` находятся в [repair2/](../screenshots/ui-consistency/repair2/).
Здесь `D=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui17-repair2`,
`D1` — папка `ui17-repair1` того же временного root.
Переносимый verifier из §7 используется без изменения алгоритма:
196 source entries, 70 capture evidence, 67 portable files, 102 build files.
В full E2E `CI` не задан, retries=0. Единственный skip — прежний optional
packaged smoke с явно отсутствующим executable; старый release не запускался.
Все новые export regressions и recovery regressions прошли.
docs17 сохраняет исходный SHA-256; Git history, version/dependencies и
исторические документы не менялись. Проверка выполняется на macOS arm64.

### Отдельный failure итогового E2E

`explorer.spec.ts:560`, первый `choose(root)` на строке 566:
`top.mmd` отсутствует 15000 ms (`choose:557`), хотя tree имеет ожидаемый root.
[Error context](../screenshots/ui-consistency/repair2/final-explorer-error-context.txt)
показывает alert «Каталог меняется слишком быстро. Повторите загрузку.».
Это состояние `busy`; `explorerStore.load` ограничивает повторные чтения тремя
попытками при dirty/revision invalidation. Snapshot локализует наблюдаемый
отказ initial listing, но не устанавливает причину конкретных invalidations.

Тест прервался до открытия документа/dirty switch, export path в нём не вызывается.
Новые export IPC cases выполнялись позднее и прошли. Listing/watcher/UI source
не изменён в Repair 2, однако этого недостаточно для объявления PRE_EXISTING
или environmental: **классификация причины остаётся UNKNOWN** без baseline trace.
Этот symptom не объединяется с Save As missing или прежними native timeouts.
Повтор до PASS, увеличение timeout и правки listing/watchers не выполнялись.
Полный failed log сохранён; screenshot/trace и context скопированы в
`$D/final-e2e-artifacts/`, исходные `test-results/` также оставлены.

### Остаточные ограничения

Прочитан [отчёт независимого causal scout](../screenshots/ui-consistency/repair2/causal-report.txt):
**BLOCKED; исторический Save As missing остаётся UNKNOWN C7/C8**.
Внешняя cold/warm startup matrix дала 32 успешных случая, но это replacement probes,
не тот же failed run и не запуск исходного Vitest full suite.
В отрицательных controls на обеих версиях настоящие OS callbacks явно удерживались:
в секундном окне `send=0`, после принудительного diagnostic poll чтение с ENOENT,
missing classification и публикация проходили. Это доказывает достаточность
введённой задержки для symptom, **не PRE_EXISTING исторического failure**
и не найденную естественную причину OS/Chokidar.

У исходного failure отсутствует полная OS/root/read/queue trace; влияние нового
порядка realpath/stat/read на scheduling не исключено. В Repair 2 исследование
не дублировалось, timeout/retries не менялись. Save As, `FileWatcher` и recovery
repair не изменены. Parent планирует следующую независимую instrumentation
именно фактического Vitest full suite, а не только replacement probe.
Подтверждённые PRE_EXISTING native watcher/appeared failures остаются ограничениями,
не исправляются вне scope и не объясняют автоматически другие failures.
Дополнение causal report не увеличивает счётчик: это тот же **Repair 2/5**.
Parent выполняет независимые review/test и затем goal verification; этот отчёт
не назначает ACCEPTED и не снимает BLOCKED causal verification C7/C8.

## 9. Причинная диагностика после Repair 2

Запрос пользователя: «Попробуй найти причину падений».
Диагностика не меняет production, assertions или repair counter.
Исходный план 17 сохранён.

### Итог gates перед продолжением диагностики

Независимый code review Repair 2 — **PASS**. Независимый primary run:
64 focused unit, 370 full unit, 8 focused E2E,
172 full E2E / 1 optional packaged skip; static checks и source build прошли.
Это отдельный результат от failed full E2E исполнителя и diagnostic matrix.

В 40 instrumented full-unit runs получены 31 PASS / 9 FAIL. Baseline
подтвердил варианты `pending/physicalrename/failure`, root retry и ожидание
`watch.changed` в сценарии appeared после rename. Другие варианты автоматически
к ним не приравнивались. Независимый goal verdict: **BLOCKED**, C1–C6/C9
подтверждены, C7/C8 остаются UNVERIFIED.

### 9.1. Подтверждённое окно потери native notifications

Среда новых probes: macOS arm64, Node 26.13.0, libuv 1.53.0,
Chokidar 6.0.0. Использовались настоящие временные файлы и OS watchers:
callbacks не удерживались, `emit()` для генерации событий не вызывался.

| Probe | Результат |
| --- | --- |
| Одиночные native/Chokidar subscriptions, шесть вариантов начала/закрытия соседней подписки | 48/48 получили уведомление после удаления |
| `fs.watch`, 4 серии по 32 каталога, удаление сразу после регистрации | 122/128 без target callback за 1100 ms; все 122 получили последующий `health` callback |
| Chokidar, те же 4×32, удаление после настоящего `ready` | Один из четырёх rounds: 32/32 без raw target и `unlink` за 1100 ms; остальные rounds прошли |
| Заранее созданные файлы, native watcher и немедленное удаление, 3×24 | 58/72 без target callback за 1100 ms; все 58 получили последующий контрольный callback |
| Заранее созданные файлы, перед удалением получен настоящий контрольный callback, 3×24 | 72/72 получили target callback |

32 сбоя Chokidar — **один коррелированный эпизод**, не 32 независимых
воспроизведения. После записи `health` все эти подписки выполнили reconciliation
и выдали ранее отсутствовавший `unlink target.mmd`. Следовательно:

- initial scan знал о файле;
- подписки оставались работоспособными;
- в первоначальном окне отсутствовал native trigger для повторного чтения;
  `FileService` и IPC в этом reproducer вообще не участвуют.

Дополнительные Chokidar controls: fresh/aged fixture × sync/async delete и
контрольный callback перед delete — по 72 случая, все прошли. Эти результаты
сохранены вместе с failures: воспроизводимость зависит от scheduling, controls
не являются доказанным универсальным исправлением.

Исходники libuv 1.53.0 объясняют риск: `uv__fsevents_init()` отправляет запрос
CF thread и возвращается, не дожидаясь `FSEventStreamStart`.
`uv__fsevents_reschedule()` пересоздаёт общий stream event loop с `SinceNow`;
несколько requests могут объединяться. Chokidar `ready` подтверждает завершение
его scan/tasks, но не native activation. При этом успешный native close
синхронизируется с CF semaphore: гипотеза о запоздалом OS teardown предыдущей
fixture после завершения close исходниками не подтверждается.

Пробы локализуют проблему в окне запуска/перенастройки native subscriptions.
Они не измеряют границы CF stream непосредственно и не разделяют все варианты
startup gap, stream replacement и FSEvents coalescing.

Это согласуется с upstream evidence:

- [Node #52601: момент готовности `fs.watch` на macOS](https://github.com/nodejs/node/issues/52601).
  Issue закрыт как stale, не как подтверждённо исправленный.
- [libuv #3866: недетерминированная доставка FSEvents](https://github.com/libuv/libuv/issues/3866).
- [Исходники libuv 1.53.0](https://github.com/libuv/libuv/blob/v1.53.0/src/unix/fsevents.c).

**Связь с приложением.** `FileWatcher.ts:137–179` ждёт Chokidar `ready`
и выполняет reconciliation, после чего зависит от native events.
Резервный poll запускается раз в 30 секунд (`FileWatcher.ts:58,99`;
specification §7.4), а failing assertions ожидают около секунды.
Поэтому пропуск native event достаточен для такого timeout, даже когда
read/classification/publication работают корректно.

Независимое исследование сохранённых actual failed traces current3/current4
и baseline4/baseline8/baseline15 подтвердило отсутствие target `os.callback`
после mutation до timeout. Первое последующее чтение происходит при cleanup.
Это локализует эти failures до application read pipeline, но не восстанавливает
отсутствующую CF trace. У historical Save As failure полной failed trace нет.

### 9.2. Источник startup invalidation и устойчивого `busy`

На точной статической fixture E2E естественно воспроизведена цепочка:

1. Chokidar завершает initial scan, root revision равен 1.
2. Поздние настоящие `raw rename` относятся к подготовке fixture,
   законченной до начала наблюдения.
3. В per-directory backend initial scan добавляет membership, но
   `TreeState.recordObserved()` не сохраняет baseline fact без trigger.
   Последующее наблюдение известного файла не распознаётся как duplicate.
4. Chokidar выдаёт `change`, несмотря на `ignoreInitial: true`.
5. `DirectoryExplorer` увеличивает revision для каждого `all`, включая
   неподдерживаемые файлы `ignored.md` и `other.txt`.

Trace `fresh-2`: `ready` в 2.607 ms, успешный listing в 3.115 ms,
пять raw notifications в 7.813–8.716 ms, пять `change` в 9.309–10.668 ms,
revision **1→6**, publish в 85.829 ms и успешное повторное чтение.
`size/ino/mtimeMs/ctimeMs/mode` fixture до и после совпали.
Из шести запусков точной fixture два дали такой burst, ни один — `busy`.
Восемь дополнительных density probes также не воспроизвели `busy`.
Утечка событий, возникших до `fs.watch`, описана в
[Node #54450](https://github.com/nodejs/node/issues/54450).

**Следующая проба воспроизвела `busy` с настоящими callbacks и управляемым
scheduling.** Runtime wrapper задерживал возврат настоящего `lstat` на 3 ms
для путей из post-ready raw callbacks; wrapper Main `list` удерживал настоящий
результат до следующего `all`, максимум 80 ms. Forced emit/replay не было.
Fixture после выдержки 220 ms дала успешное чтение без событий; свежая fixture
дала следующую trace:

| Время, ms | Событие |
| --- | --- |
| 1.825 | `ready` |
| 1.845 | Main list №1, revision 1 |
| 11.224–12.002 | Пять настоящих `raw rename` |
| 16.311–16.424 | `change top.mmd`, list №1: revision 1→2 |
| 28.943–28.967 | `change ignored.md`, list №2: revision 2→3 |
| 33.229–33.241 | `change other.txt`, list №3: revision 3→4 |
| 33.273 | Закрыт watcher, отменён coalesced publish |
| 33.658 | Main возвращает `busy` |
| 166.246 | Renderer всё ещё `busy`, children отсутствуют, subscriptions=0 |

Причина устойчивости ошибки установлена исполнением: после трёх несовпадений
revision Main закрывает подписку и отменяет ожидающий 75-ms publish.
Renderer принимает Main `busy` как ошибку и не запускает поверх неё свои три
попытки. Позднего уведомления, которое инициировало бы чтение после burst,
уже не будет.

Это доказательство достаточности **реальных startup notifications при данном
interleaving**, а не естественной частоты падения и не точного timing
исторического E2E. Probe использует production Main/store через прямой API
adapter, без Electron IPC. Metadata исходной fixture остались неизменными.

### 9.3. Отдельная проверка Save As

Независимый tester проверил настоящие Main handlers, `FileService` и `FileWatcher`
в изолированных HEAD `2ec17e2` и current copies: **256/256**
SaveAs → delete → `fileMissing`. На каждую версию — 4×16 немедленных удалений
и 4×16 контролей с native marker; окно после удаления — фиксированные 1000 ms.
Во всех случаях прослежены OS callback → Chokidar unlink → read → publication,
без принудительного poll или удержания callbacks.

Важное отличие от low-level reproducer: Save As создаёт два Chokidar watcher,
но только одну OS-подписку. Replacement использует существующий shared handle.
При немедленном удалении возраст OS-подписки в этой пробе составлял 69–96 ms.
Поэтому автоматически объяснять historical Save As failure новой холодной
регистрацией replacement watcher нельзя.

Исходный focused test также прошёл один раз на каждой версии:
`npm run test:unit -- tests/unit/docHandlers.spec.ts -t 'удаление сразу после создания файла через Save As остаётся наблюдаемым'`.
**Причина historical Save As failure остаётся UNKNOWN.**
Временный harness первоначально передал недопустимый абсолютный `suggestedName`;
это исправлено в probe, исходные error traces сохранены. Такая служебная ошибка
не считается дефектом приложения.

### Evidence, вывод и направление дальнейшей работы

Raw traces, summaries и исходные диагностические scripts сохранены в
[diagnostics/](../screenshots/ui-consistency/diagnostics/).
[identity.json](../screenshots/ui-consistency/diagnostics/identity.json)
содержит SHA-256 и исходные пути. Scripts сохранены как `.txt`, чтобы evidence
не попадали под `*.log` ignore и не становились частью production/test tooling.

Основные команды во внешнем каталоге `ui17-native-ready-ybFJLf`:
`node native.mjs`, `node burst.mjs`, `node readiness-controls.mjs`,
`node native-aged.mjs`. В первом summary первоначальный oracle учитывал также
ранние callbacks; отдельный `native-corrected-summary.json.txt` пересчитан
из raw rows только после `unlink-start`: результат остаётся 48/48.
Traces независимо проверены read-only scout; Save As проверен отдельным tester.

Найдены два конкретных механизма:

- готовность initial scan не гарантирует native delivery; потеря события
  оставляет секундное ожидание теста без нового reconciliation;
- поздние startup events становятся ложными content changes, а ограничение
  listing тремя попытками с закрытием watcher превращает краткий burst
  в устойчивый `busy`.

Исправление должно учитывать реальную готовность/reconciliation и сохранение
возможности повторного listing после burst. Простое увеличение test timeout
или задержка после `ready` не устанавливают требуемую гарантию. Historical
Save As пока не даёт основания менять его lifecycle.

Это существенно сильнее прежнего control с искусственным удержанием callbacks,
но не основание объявлять объяснённым каждый historical failure или снимать
C7/C8. Production fix, изменение assertions и новая repair-итерация
в этой диагностике не выполнялись. Статус остаётся **BLOCKED**, Repair **2/5**.

Проверки отчёта и evidence: focused Prettier и `git diff --check` — PASS;
SHA-256 всех 27 новых evidence files совпали, файлы не игнорируются Git.
Прежний verifier также прошёл: 196 source entries, 70 capture evidence,
67 прежних portable files и 102 build files. Production/build/captures и
исходный SHA-256 плана 17 сохранены.

## 10. Repair 3/5: подготовительная фаза до production approval

Сохранён единый [execution plan](../19-watcher-stability-plan/README.md) с дословными
исходными запросами, неизменными C1–C9 и D1–D6, scope reconciliation и
условно согласованным design. Это тот же Repair 3/5, не новый счётчик.
План — не доказательство goal; backend production approval ещё не получен.

До изменений сверены все 450 paths из parent snapshot
`/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui19-before-qt3hkrqh/identity.json`:
расхождений не было. Production, старые tests, зависимости, версия, docs17,
§9 этого отчёта и прежние captures в этой фазе не менялись.

### Backend decision пока не разрешает production

Получены результаты отдельного benchmark scout: массовая замена на Chokidar
polling 100/150 ms отклонена по idle CPU/stat cost, несмотря на 512/512 correctness.
Для 10k files без счётчиков — 136,3% одного ядра, 199 MiB RSS; дополнительные
измерения и пути raw evidence приведены в едином docs19. Исполнитель benchmark
не повторял. Архитектор условно выбрал сохранение native backend с адресным
metadata reconciliation; focused cost/latency check 100 vs 250 ms и разрешение
parent ещё ожидаются. Ни интервал, ни production options не изменены.

### Policy regressions / red evidence

Добавлены два соседних файла, не смешанные с существующими real-backend suites:

- `directoryExplorerPolicy.spec.ts`: настоящий временный filesystem, controlled
  watcher boundary и clock; три revision mismatch, healthy retention и первый
  75-ms deadline, оба порядка notification/busy через реальные Main + store,
  watch error в третьем listing, ready/list timeout 5/15 s, fatal I/O,
  отменённый старый lease при re-expand.
- `explorerStorePolicy.spec.ts`: controlled preload API, promise gates и fake
  clock; unconsumed dirty, coalescing без переноса deadline, trailing sync
  третьей попытки, bounded rate/concurrency, quiet recovery, duplicate revision,
  terminal errors, pending timer cleanup при collapse/hide/root/removeBranch/
  dispose/explicit retry, re-expand/show, root-collapse, traversal-only cancel
  и сохранение результата failed promise/partial traversal.

Это policy evidence, **не** доказательство OS delivery или исторического
Save As timing. Assertions/timeout budgets существующих tests не изменены.
Новые cancellation cases требуют сначала появления pending refresh, которого
пока нет: их red на этой precondition не считается отдельным доказанным
cleanup defect. Cleanup assertions будут выполнены после разрешённой реализации.

Команды из корня проекта:

| Команда | Результат |
| --- | --- |
| `npx prettier --write tests/unit/directoryExplorerPolicy.spec.ts tests/unit/explorerStorePolicy.spec.ts` | PASS |
| `npx vitest run tests/unit/{directoryExplorerPolicy,explorerStorePolicy}.spec.ts` | **19 failed / 10 passed**, 2 файла, 456 ms |
| `npx eslint tests/unit/{directoryExplorerPolicy,explorerStorePolicy}.spec.ts` | PASS |
| `npx prettier --check tests/unit/{directoryExplorerPolicy,explorerStorePolicy}.spec.ts` | PASS |
| `npx tsc --noEmit -p "$D/tsconfig.policy.json"` | PASS |

`D=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui19-repair3-policy`.
Временный TypeScript config наследует repository node config и включает
оба новых unit files, которые штатный node typecheck явно не включает.
Первый shell command не начал Vitest из-за опечатки в пути stdout; путь исправлен,
после чего выполнен один содержательный red run. Повтора до PASS не было.
Логи сохранены в [repair3/](../screenshots/ui-consistency/repair3/), без `*.log`.

Main: 4 failed / 4 passed; store: 15 failed / 6 passed. Red подтверждает
закрытие healthy subscription и потерю pending publish, отсутствие follow-up
для notification→busy, а также watch error, замаскированный третьим mismatch
как busy. Прошли контроли ready/list timeout cleanup, fatal I/O, canceled lease,
busy без новой invalidation, duplicate revision и terminal-error no-retry.

### Граница передачи следующей фазе

Production заморожен до отдельного разрешения parent. Новый Save As
native-delivery regression пока не добавлен; его согласованный oracle и
полная trace перечислены в docs19, red нужно получить до production edits.
Historical Save As остаётся UNKNOWN, C7/C8 и goal не объявляются PASS.
Полные static/unit/source E2E, новые after visuals и независимые code/test/goal
gates относятся к следующей фазе **того же Repair 3/5** после backend approval.
Source manifest прежнего проверенного build не подменяется identity
непроверенной production-реализации.

### Продолжение той же red-фазы: terminal notification и D5 negative control

Счётчик остаётся **Repair 3/5**. На этой стадии production approval всё ещё
не получен; benchmark 100/250 ms не повторялся, интервалы не назначались.
Перед добавлениями вновь сверены 450 baseline paths: delta только docs18.
Snapshot полного прежнего source, включая `FileWatcher`, `docHandlers`,
`FileService`, `DocumentRegistry`, `SerialQueue`, store и старые tests, сохранён
с SHA-256 в [native-red-before-source.txt](../screenshots/ui-consistency/repair3/native-red-before-source.txt).
Это сохранение текущего source до corrective implementation, не реконструкция
исторического failed run.

В `explorerStorePolicy.spec.ts` добавлен отдельный порядок:
healthy invalidation → busy → освобождённый reader → pending task →
watch notification на 74-й ms → отсутствие task и late `api.read` после deadline.
Проверяется сохранение `watch` error. Прежний case ошибки во время active reader
не менялся. Новый case пока red на precondition `timer count = 1` (фактически 0):
это ещё не доказательство дефекта отмены существующего task.

Новый `saveAsNativeDelivery.spec.ts` вызывает настоящий зарегистрированный Main
Save As handler и сразу после его завершения удаляет созданный файл. Используются
реальные registry, FileService, FileWatcher, SerialQueue, Chokidar и filesystem;
Electron/dialog/send boundaries соответствуют соседнему `docHandlers.spec.ts`.
Единственное изменение delivery — wrapper `node:fs.watch` callback, установленный
до создания первого handle через `syncBuiltinESMExports()`. Suppression действует
до shared fan-out, включая replacement watcher; readiness, initial scan, timers,
poll, queues, read/classification/publication не подавляются.

Pass-through instrumentation записывает native callbacks/handle close,
Chokidar ready/unlink, queue enqueue/start/end, target stat со stack,
FileService read и итоговые watcher/IPC events. Она возвращает original promises
без ожиданий или подмены результатов. Instrumentation влияет на стоимость
выполнения: измеренные миллисекунды не являются latency benchmark и не
восстанавливают historical timing.

Один содержательный запуск двух D5 cases на macOS, Node v26.13.1:

| Режим | Наблюдение до cleanup |
| --- | --- |
| Ordinary native positive control | PASS; Save return 21,827 ms, delete end 22,402 ms; один `file:missing` в 167,103 ms, через 144,701 ms после удаления |
| Native callbacks suppressed | Ожидаемый FAIL исходного missing oracle: Save return 23,067 ms, delete end 23,814 ms; missing=0 за штатный `vi.waitFor` timeout 1000 ms |

В обоих случаях два Chokidar watcher получили ready с одним OS handle `[1]`.
В control доставлены 5 native callbacks, затем unlink → очередь → read →
missing classification → IPC с правильными docId/path/binding, без duplicate.
В negative control получены 4 callbacks, доставлено 0; callback `target.mmd`
зафиксирован после delete. Между delete и окончанием oracle нет ни queue enqueue,
ни target stat/read, ни classification/publication. Таким образом red связан
с отсутствием автоматического быстрого reconciliation на прежнем source, а не
с suppression application effects.

Timeout oracle не увеличен; фактический выход `vi.waitFor` в negative control
через примерно 1003 ms после delete включает runtime scheduling overhead.
После oracle оба cases закрывают документ через настоящий IPC, завершают
watcher/registry queues и отдельно наблюдают cleanup 1000 ms с реальным
create/delete после close: late publications=0, открытых native handles=0.
`readSnapshot` используется только как cleanup fence **после** удаления entry,
не для forced reconciliation проверяемого сценария. Это окно не продлевает oracle
и не является readiness sleep.

Полные исходные stdout/stderr сохранены:

- [policy terminal-after-reader red](../screenshots/ui-consistency/repair3/red-policy-terminal-after-reader.txt);
- [D5 raw run](../screenshots/ui-consistency/repair3/red-save-as-native-delivery.txt);
- [native control trace](../screenshots/ui-consistency/repair3/native-control-trace.txt);
- [suppressed trace](../screenshots/ui-consistency/repair3/native-suppressed-trace.txt);
- [проверенная сводка trace](../screenshots/ui-consistency/repair3/native-red-trace-summary.txt).

Команды этой стадии:

| Команда | Результат |
| --- | --- |
| `npx vitest run tests/unit/explorerStorePolicy.spec.ts -t 'watch notification после освобождения'` | 1 expected failed; остальные 21 исключены фильтром, assertions не менялись |
| `npx vitest run tests/unit/saveAsNativeDelivery.spec.ts` | 1 passed / 1 expected failed, 3,40 s |
| `npx prettier --write tests/unit/explorerStorePolicy.spec.ts tests/unit/saveAsNativeDelivery.spec.ts` | PASS, без форматных изменений |
| `npx eslint tests/unit/explorerStorePolicy.spec.ts tests/unit/saveAsNativeDelivery.spec.ts` | PASS |
| `npx prettier --check tests/unit/explorerStorePolicy.spec.ts tests/unit/saveAsNativeDelivery.spec.ts` | PASS |
| `npx tsc --noEmit -p "$D/tsconfig.native-red.json"` | Final PASS |

`D` — прежний временный каталог `ui19-repair3-policy`. Копия config и static logs
лежат в `repair3/`. Первый scoped TypeScript check выявил ошибки типов нового
диагностического wrapper (`TS7006`, `TS2769`, `TS18048`); они исправлены до запуска
tests, первоначальный failed log сохранён как `native-red-typecheck-initial.txt`.
Ни тесты, ни production types ради проверки не ослаблялись.

Новый suite ограничен macOS, как и согласованный addressed-reconciliation
contract; на этой платформе оба cases действительно исполнены. Native control
не доказывает historical PRE_EXISTING; negative control не доказывает historical
CF timing. Прежний Save As failure остаётся **UNKNOWN**, D5/goal не объявляются PASS.
Полные suites и independent gates не запускались в заведомо red-фазе.
Все прежние логи, captures, docs17, production и старые assertions сохранены.
Финальная сверка 450 baseline paths, прежних evidence hashes, docs17 и
`git diff --check` прошла. Store diff содержит только новый case.
Identity этой стадии — [native-red-phase-identity.txt](../screenshots/ui-consistency/repair3/native-red-phase-identity.txt);
прежний `policy-phase-identity.txt` остаётся историческим, его hashes плана/store
относятся к предыдущей передаче red-фазы.

### Разрешённая implementation: native + addressed sampler 250 ms

Parent разрешил production implementation в том же **Repair 3/5**.
До production edits обновлены только execution/status части docs19; §1,
§3 (C1–C9), §4 (D1–D6) сверены побайтово с
[approved-before-plan.txt](../screenshots/ui-consistency/repair3/approved-before-plan.txt).
Исходный docs17 и baseline 450 paths сохранены.

Выбор 250 ms основан на независимом preproduction scout, не на повторе benchmark
исполнителем. Переносимые копии raw results, summaries, scripts и diagnostic
modules — [preprod/](../screenshots/ui-consistency/repair3/preprod/);
mapping исходных имён и SHA-256 — `portable-identity.txt`.
`sources.json` внутри набора относится к прежнему source, diagnostic adapter —
не production patch. Скопированные `root-symlink*.jsonl` содержат **scout failures**.
Inline guard controls архитектора отдельно описаны в
[architect-guard-handoff.txt](../screenshots/ui-consistency/repair3/architect-guard-handoff.txt)
как сведения, переданные parent из tool history архитектурной сессии, не как
новый запуск или несуществующий raw artifact. Initial import failure и exit 143
зависшего probe не объявлены app failure/PASS.

Production delta ограничен тремя файлами:

- `FileWatcher.ts`: macOS-only target `stat` каждые 250 ms в прежней per-document
  queue; queued/running flag до enqueue, fingerprint без atime, подтверждение
  первого и изменённого candidate, stamp до content read. Unchanged stamp не
  вызывает content read/rename scan. Native и fallback 30 s сохранены.
  Staged ownership прежний; close отменяет timer и ждёт уже queued/running sample.
- `DirectoryExplorer.ts`: target-only single-flight `lstat`, baseline до
  subscription/list с повторной lease/generation/epoch проверкой, coalesced
  invalidation и замена watcher на следующем read при смене identity.
  Watch error останавливает sampler до explicit retry. Точный macOS symlink guard
  применяется только к subscription target, не к children и не к FileWatcher.
  Actual `watcher.close()` по-прежнему ожидается, без timeout mask.
  После трёх completed revision mismatches healthy subscription сохраняется;
  watch error проверяется после awaited listing, timeout/fatal cleanup прежний.
- `explorerStore.ts`: один follow-up через 75 ms для unconsumed dirty,
  без переноса deadline; busy без новой invalidation не повторяется.
  Terminal notification отменяет pending task, в том числе после reader release.
  Explicit load, collapse/removeBranch/hide/root/dispose отменяют stale tasks;
  root collapse и traversal-only cancel сохраняют прежнюю политику.

`FileService`, Main Save As/document lifecycle, recovery/export guards, dependencies,
version и старые tests не менялись. Production diff проверен: +194/−6 строк,
без нового service/engine/IPC contract.

### Проверки implementation до full source E2E

Первый focused запуск прежних red suites: **32/32 PASS**.
Новые sampler policy и symlink suites: **32/32 PASS**; первый запуск содержал
Node deprecation warning от `new Stats()` в новом test fixture. Fixture заменён
на настоящий `fs.stat` snapshot, без изменения assertions.
После добавления replacement/late-callback и real-FS rename/rebind/partial-write
cases итоговый focused набор — **151 PASS / 10 files**.

Coverage новых tests:

- First sample confirmation; все dev/ino/mode/nlink/size/mtime/ctime поля, atime
  исключён; partial write/unlink-add; stable missing без повторного rename scan.
- Ошибка processing с retry только native/30-s path; staged success/failure,
  queued limit=1, in-flight stat/drain, mutation во время read, replacement
  и поздний callback старой entry.
- Directory baseline/startup gap, collapse/hide/root/dispose во время baseline
  await, healthy read без baseline reset, new inode и next-read replacement,
  single-flight/drain, metadata ENOENT/EACCES, watch-error/manual retry.
- Настоящий root и expanded target → symlink при natural и suppressed delivery:
  unavailable и actual close, затем retry и follow-up. В natural cases
  подтверждены реальные raw callbacks **и** срабатывание exact-target predicate;
  дополнительная запись в старый inode — только diagnostic trigger этого test,
  не workaround приложения. Canonical root, child file alias и cycle leaf сохранены.

Symlink focused trace: natural root/branch unavailable+close примерно
156/156 ms; suppressed 411/409 ms. Это trace реальной implementation,
отдельный от цифр архитектора; все close promises завершились.
В full unit run настоящий Main Save As с подавленными native callbacks дал
два automatic target samples в 253,485 / 504,557 ms и `file:missing` в 505,155 ms:
**488,228 ms после delete**. Native positive control — 139,592 ms после delete.
Проверены docId/path/binding, возрастание observation version, единственная
publication и отсутствие late publications после close.
Полный trace и проверенная сводка:
[green-native-trace.txt](../screenshots/ui-consistency/repair3/green-native-trace.txt),
[green-suppressed-trace.txt](../screenshots/ui-consistency/repair3/green-suppressed-trace.txt),
[green-trace-summary.txt](../screenshots/ui-consistency/repair3/green-trace-summary.txt).
Новый real-FS case также прошёл automatic rename → Main rebind → partial write
→ final content → delete без native delivery и без forced reconciliation.

| Команда из корня repository | Результат / raw log в `repair3/` |
| --- | --- |
| `npx vitest run tests/unit/directoryExplorerPolicy.spec.ts tests/unit/explorerStorePolicy.spec.ts tests/unit/saveAsNativeDelivery.spec.ts` | 32 PASS; `implementation-initial-focused.txt` |
| `npx vitest run tests/unit/fileMetadataPolicy.spec.ts tests/unit/directoryMetadataPolicy.spec.ts tests/unit/directorySymlink.spec.ts` | 32 PASS; `metadata-initial-focused.txt` |
| `npx vitest run tests/unit/{directoryExplorerPolicy,explorerStorePolicy,saveAsNativeDelivery,fileMetadataPolicy,directoryMetadataPolicy,directorySymlink,directoryExplorer,explorerStore,fileWatcher,docHandlers}.spec.ts` | 151 PASS; `implementation-focused.txt` |
| `npm run lint` | Первый FAIL: только новый fixture variable использовался как type; исправлен, итог PASS; `final-lint.txt`, `final-lint-corrected.txt` |
| `npm run format:check` | PASS; `final-format.txt` |
| `npm run typecheck` | PASS (node/web/e2e); `final-typecheck.txt` |
| `npx tsc --noEmit -p "$D/tsconfig.implementation.json"` | PASS для всех шести новых unit files; `final-scoped-typecheck.txt` |
| `npm run test:unit` | **436 PASS / 33 files**; `final-unit.txt` |

`D=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui19-repair3-policy`.
Failed logs не перезаписывались; изменение lint fixture не затрагивало test
behavior. Число исходных unit tests 370, добавлено 66. Production implementation
не потребовала изменений прежних assertions, retries или timeouts.

### Full source E2E, новые captures и передача

Full source E2E: **172 PASS / 1 optional packaged skip**, 5,4 min, без retries.
Команда из корня repository:

```sh
env -u CI MDE_PACKAGED_EXECUTABLE=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui19-repair3-policy/not-a-packaged-executable npm run test:e2e
```

Raw log: [final-e2e.txt](../screenshots/ui-consistency/repair3/final-e2e.txt).
Script выполнил source build и Playwright, не package/release build. Единственный
skip — `tests/e2e/packaged.spec.ts`, отсутствующий executable проверен до запуска.

В настоящем Electron сняты **33 новых PNG и два JSON geometry**:
[repair3/after/](../screenshots/ui-consistency/repair3/after/).
Повторно использованы capture scripts Repair 0; команды:

```sh
D=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui19-final-evidence
node "$D/build-identity.mjs"
node "$D/probe.mjs"
node "$D/narrow-probe.mjs"
node "$D/build-identity.mjs"
node "$D/verify-geometry.mjs"
```

`out` в capture directory — symlink на проверенный source build.
Снимки identity до/после GUI побайтово совпали:
`capture-start-identity.txt`, `capture-end-identity.txt`.
Portable scripts и raw logs сохранены в `repair3/`; capture manifest —
[capture-manifest.txt](../screenshots/ui-consistency/repair3/capture-manifest.txt).
Исторические 66 PNG и их before/after association не изменены.

Geometry verifier подтвердил стабильные 0→1→0 boundaries при 1280/720,
zoom 1/1.5, совпадение с Repair 0 after, отсутствие loading при измерениях,
light/dark и ru/en состояния. Узкие preview: 161, 111 и 29,104 px.
Первый запуск verifier завершился `SyntaxError: missing ) after argument list`;
исправлен только script, assertions сохранены. Оба лога сохранены:
[final-geometry.txt](../screenshots/ui-consistency/repair3/final-geometry.txt),
[final-geometry-corrected.txt](../screenshots/ui-consistency/repair3/final-geometry-corrected.txt).
Capture scripts выдали Node `MODULE_TYPELESS_PACKAGE_JSON` warning при прямом
импорте helpers.ts; capture завершился с exit 0, package.json не менялся.

Визуально просмотрены шесть новых PNG: light-ru/dark-en tree-focused,
light-ru/dark-en 720-z1.5-min, narrow-End-End, light-ru-empty-root.
Error/retry и empty state сохранены. При preview около 29 px остаётся прежняя
локальная двухосевая прокрутка toolbar; доступность всех пяти actions проверена
полным E2E, а не выводится только из screenshot.

`source.json` связывает актуальные source/tests, build и новые captures;
его прежняя версия сохранена как `repair3/source-repair2.txt`.
Переносимый `repair3/verify-evidence.mjs.txt` проверяет hashes, baseline 450,
сохранность старых evidence, исходных red assertions, docs17 и docs19 §1/§3/§4,
ссылки и отсутствие ignore для portable files. Вывод verifier и финального
format check хранится отдельно от manifest, чтобы не создавать self-reference.

Финальные проверки после обновления manifest:

- `node "$D/verify-evidence.mjs"` — PASS: 202 source entries, 105 capture files
  (99 PNG и 6 JSON), 183 portable files, 102 build files; baseline 450,
  historical hashes, red assertions, immutable sections, ссылки и `git diff --check`.
  [Raw log](../screenshots/ui-consistency/repair3/final-evidence.txt).
- `npm run format:check` — PASS после форматирования нового source.json и
  geometry JSON. [Raw log](../screenshots/ui-consistency/repair3/final-format-evidence.txt).
- `git diff --check` — PASS; production diff повторно просмотрен.

### Ограничения и независимые gates

Ограничения не расширены: sampler работает только на macOS, не устраняет native
startup/churn cost и не обещает O(targets) для всего pipeline, не обнаруживает
любой transient state между samples. Fingerprint не является content hash.
Native environment overrides сохраняют прежнее влияние. Historical Save As
остаётся **UNKNOWN**: green negative control доказывает текущий независимый от
native delivery путь, а не причину старого failure. Независимые code/test/goal
gates запускает parent после передачи; исполнитель не назначает ACCEPTED.

## 11. Repair 4/5 — metadata coherence после подтверждённого I/O

### Независимый blocker и сохранённый red

Reviewer и tester независимо вернули **NEEDS_CHANGES / MAJOR CHANGE_RELATED**.
Repair 3 suites прошли (151 focused, 436 unit, 172 source E2E / 1 optional skip),
но external actual-boundary probe обнаружил пропуск удаления после длительного
staged write. Эти успешные suites не закрывают найденный defect.

До production correction сохранены:

- [Independent evidence](../screenshots/ui-consistency/repair4/independent/):
  исходный script, failed log, successful checks и source/build identity tester;
  20 копий побайтово сверены, mapping/SHA-256 —
  [independent-identity.txt](../screenshots/ui-consistency/repair4/independent-identity.txt).
- Исходный `FileWatcher`, прежний manifest, полный working-tree identity/diff/status
  и docs19 в `repair4/`. HEAD и docs17 неизменны.
- [Provenance](../screenshots/ui-consistency/repair4/provenance.txt): reviewer finding
  передан inline; отдельного raw artifact/source hash reviewer нет.
  Native appearance flow reviewer прочитал, но не запускал; это не названо
  независимым runtime evidence.

Причина: staged `beginWrite` для missing target → 600 ms до write → два samples
обрабатывают ENOENT → успешный write/`finishWrite` подтверждает файл, но оставляет
processed ENOENT → immediate delete до следующего tick при suppressed native
delivery. Новый ENOENT равен stale processed stamp, поэтому read/publication нет.
Внешний script использует реальные FileService/FileWatcher/Chokidar/fs,
публичные begin/finish boundaries, подавляя только callback `fs.watch`.

Неизменённый external probe повторён до fix: **exit 1**,
[external-red.txt](../screenshots/ui-consistency/repair4/external-red.txt).
Delay 600 ms: после delete 1051,719 ms наблюдения, 4 stat, 0 content reads,
0 events. Control delay 0: single missing через 492,485 ms после delete.
Actual close promises завершились, native handles=0.

Новые repository regressions до fix: **8 failures / 2 positive controls**,
[red-coherence.txt](../screenshots/ui-consistency/repair4/red-coherence.txt).
Source/tests hashes на red-фазе —
[red-identity.txt](../screenshots/ui-consistency/repair4/red-identity.txt).
Assertions/timeouts после red не менялись.

### Минимальная correction

Production изменён только `src/main/services/FileWatcher.ts` относительно Repair 3;
отдельный [diff](../screenshots/ui-consistency/repair4/production-diff.txt): +22/−7 строк.

- Processed/candidate cache хранит вместе со stamp результат existence sample.
- Локальный `confirmExistence` очищает только cache, противоречащий подтверждённому
  чтению/stat/snapshot/known state; не зависит от уже обновлённого `entry.missing`.
  Он применяется в read pipeline, `readSnapshot` и `noteFileState`.
- Native-confirmed appearance и reverse confirmed absence не оставляют stale
  fingerprint, скрывающий следующий переход. Противоречащий candidate также
  теряет старое confirmation window.
- `null` от content read сам по себе не доказывает отсутствие: используется
  прежний `FileService.stat`. Если stat подтверждает существование, cached
  successful metadata не сбрасывается только из-за нечитаемого content.
  Ошибка stat и последующий успешный content read, наоборот, противоречат друг другу.
- Stamp по-прежнему записывается **до** read; post-read stat не добавлен.
  Unchanged согласованный cache не вызывает новые content reads/rename scans.
  Native, fallback 30 s, macOS interval 250 ms, queues, staged ownership,
  dedup и actual close/drain сохранены.

`FileService`, Main Save As lifecycle, DirectoryExplorer, renderer/preload/shared,
dependencies и версия не менялись. Нового service/IPC contract нет.

### Regressions и self-checks

`fileMetadataCoherence.spec.ts` — 8 policy tests: native add/read, readSnapshot,
noteFileState между missing samples; reverse confirmed absence с восстановлением
того же fingerprint; ENOENT/EACCES stat против успешного read; unreadable-but-existing
без повторных reads; candidate confirmation после промежуточного read.
Native boundary здесь — controlled EventEmitter, не реальный OS callback.

`stagedFileMetadata.spec.ts` — 2 actual FS tests с delays 0/600 ms, настоящим
`writeAtomic` и публичными begin/finish. После delete проверяются один missing,
правильные doc/path/binding, растущий version, задержка <1000 ms, один content read,
absence of duplicates/late publications и actual close с нулём native handles.
600 ms — моделирование длительности write, не startup/readiness workaround.
Прежние Main Save As suppressed tests и stable-missing/partial-write/stamp-during-read/
single-flight/staged-failure tests сохранены и повторно выполнены.

После correction неизменённый external probe: **exit 0**,
[external-green.txt](../screenshots/ui-consistency/repair4/external-green.txt).
Control delay 0: missing через **494,583 ms** после delete;
delay 600: **388,587 ms**, один content read, одна publication, actual close
завершён, handles=0. Сам script сохраняет прежнее окно наблюдения 1050 ms;
repository regression дополнительно явно проверяет event latency <1000 ms.

Команды из корня repository, raw logs в `repair4/`:

| Команда | Результат / raw log |
| --- | --- |
| `npx vitest run tests/unit/fileMetadataCoherence.spec.ts tests/unit/stagedFileMetadata.spec.ts` | Red: 8 failures / 2 PASS; `red-coherence.txt` |
| `npx vitest run tests/unit/fileMetadataCoherence.spec.ts tests/unit/stagedFileMetadata.spec.ts tests/unit/fileMetadataPolicy.spec.ts` | Green: 28 PASS; `green-coherence.txt` |
| `npx vitest run tests/unit/{directoryExplorerPolicy,explorerStorePolicy,saveAsNativeDelivery,fileMetadataPolicy,fileMetadataCoherence,stagedFileMetadata,directoryMetadataPolicy,directorySymlink,directoryExplorer,explorerStore,fileWatcher,docHandlers}.spec.ts` | **161 PASS / 12 files**; `final-focused.txt` |
| `npm run lint` | PASS; `final-lint.txt` |
| `npm run format:check` | PASS; `final-format.txt` |
| `npm run typecheck` | PASS, node/web/e2e; `final-typecheck.txt` |
| `npx tsc --noEmit -p "$D/tsconfig.tests.json"` | PASS, все 8 новых unit files Repair 3/4; `final-scoped-typecheck.txt` |
| `npm run test:unit` | **446 PASS / 35 files**; `final-unit.txt` |

`D=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui19-repair4`.
External red/green запускался одной командой:

```sh
node /private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui19-independent-test-hMf9Gp/staged-missing-probe.mjs
```

Full source E2E: **172 PASS / 1 optional packaged skip**, 5,4 min,
без CI retries и packaged executable. Raw log —
[final-e2e.txt](../screenshots/ui-consistency/repair4/final-e2e.txt).
Команда:

```sh
env -u CI MDE_PACKAGED_EXECUTABLE=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui19-repair4/not-a-packaged-executable npm run test:e2e
```

### Identity и ограничения

Новых captures нет: все 99 PNG сохранены историческими.
Renderer/preload/shared source и renderer/preload build побайтово совпали
с Repair 3. Новый Main build/source зафиксирован отдельно:
[build-identity.txt](../screenshots/ui-consistency/repair4/build-identity.txt),
SHA-256 aggregate `6794bcf2aa15eb0c4ef9041f0de7077e2736b8dcb074fd166ecc799379fe429d`.
Он не выдаётся за build 33 captures Repair 3: `currentCaptureManifest` сохранён,
новое поле `testedBuildManifest` указывает на Repair 4.

Финальная проверка `node "$D/verify-evidence.mjs"` — PASS:
204 source entries, 232 portable files, все 99 исторических PNG, UI byte identity,
baseline 450 и сохранность прежних файлов Repair 3, red tests без изменения,
docs17/docs19 §1/§3/§4, ссылки, nonignore и `git diff --check`.
[Raw log](../screenshots/ui-consistency/repair4/final-evidence.txt).
Script перед запуском скопирован из `repair4/verify-evidence.mjs.txt`;
build identity — неизменённым `repair3/build-identity.mjs.txt`, manifest —
`repair4/finalize-manifest.mjs.txt`. Все команды выполнялись из корня repository.
Итоговый FileWatcher SHA-256:
`a4fdc0108cb604828d9dba6e1ca2dddf4c138dba0ffb01c64399db0253fb5f71`.
Повторный `npm run format:check` после обновления manifest — PASS,
[final-format-evidence.txt](../screenshots/ui-consistency/repair4/final-format-evidence.txt).
Последующий повтор evidence verifier и `git diff --check` также прошёл.

Также повторён `node "$D/verify-geometry.mjs"` из Repair 3 — PASS на исторических
captures, [raw log](../screenshots/ui-consistency/repair4/historical-geometry.txt).
Фраза «33 новых PNG» в неизменённом raw output относится к Repair 3, не Repair 4.
Production diff +22/−7 повторно просмотрен; никаких изменений dependencies,
версии, Git state/history или package/release builds/AppImage не выполнялось.

Historical Save As остаётся **UNKNOWN**. Новый stale-cache defect не является
его реконструкцией. Native startup/churn cost, macOS-only scope и ограничения
metadata sampling из §10 остаются. На других платформах этот sampler не включён.
При действительно противоречащих результатах successive I/O cache не считается
достоверным; гарантия отсутствия повторных reads относится к стабильным
согласованным metadata, а не к постоянному расхождению stat и read.
Последующие независимые reviewer/tester gates и обязательный goal gate запускает
parent. Исполнитель не назначает ACCEPTED; после Repair 4 доступна только
Repair 5, затем hard stop при недостигнутом acceptance.

## 12. Repair 5/5 — разделение lifecycle и native conversion proof

Это последняя разрешённая итерация, **test-only**; production Repair 4 заморожен.
После передачи обязательны независимые reviewer/tester и goal gates. При blocker
нет Repair 6/reset budget; BLOCKED не считается успехом.

### Independent failure и причинные ограничения

Independent Repair 4: focused 161, static и source E2E 172 / 1 optional skip PASS,
но full unit — **445 PASS / 1 FAIL**: natural root test ожидал `rejected` за 1000 ms,
получил `[]`. Сохранён [failed unit log](../screenshots/ui-consistency/repair5/independent/unit.txt).
Старый test печатал trace только после assertion; исторический schedule **UNKNOWN**.
Passing diagnostic не восстанавливает его. Сравнение source closure показывает,
что FileWatcher не импортируется этим test, но не доказывает PRE_EXISTING/ENV.

До изменения tests сохранены 35 independent/scout файлов:
[mapping/hashes](../screenshots/ui-consistency/repair5/portable-identity.txt),
[provenance](../screenshots/ui-consistency/repair5/provenance.txt).
Scout initial identity checker ошибочно трактовал null/deleted file и использовал
другой режим git status; initial failure и corrected result сохранены. Это harness
failure, не app defect. Corrected identity подтверждает прежние 634 paths.

Четыре single-shot scout controls на настоящих filesystem/Chokidar:

- `absent`: sampler автоматически публикует примерно за 327 ms, но `rejected=[]`,
  subscription жива до test read после 1000 ms.
- `rename-gap`: callback между rename и symlink закрывает старый OS handle,
  conversion отсутствует, `rejected=[]`, tasks=0.
- `conversion-unguarded`: post-symlink callback входит в nested queue;
  close pending за 1000 ms, tasks=3.
- `conversion-guarded`: тот же schedule с exact-target guard, actual close
  примерно за 2,181 ms, tasks/handles=0.

Первые два — достаточные контрпримеры прежнему oracle, **не** доказательство
исторического schedule и **не** lifecycle PASS1000: read был после deadline.
Conversion pair использовал explicit read, не доказал automatic publication.
Scout unguarded exit0 не означает успешный close. Гипотеза «sampler закрыл первым»
опровергнута: sampler только публикует; old test вызывал read/cleanup после assertion.

### Явное согласование plan до test edits

По approval архитектора execution §7 docs19 изменён **до** test edits:
прежнее обязательство пройти conversion branch именно в natural case было
overspecification, несогласованным с D2 (native independence).
Обязательное guard proof перенесено в отдельный controlled case, не удалено.
docs19 §1 (original user verbatim), C1–C9 §3, D1–D6 §4 и docs17 не переписывались.

`directorySymlink.spec.ts`:

- Четыре natural/suppressed root+branch cases по-прежнему ждут automatic
  invalidation **до** read, затем unavailable, actual close/dispose, explicit retry,
  follow-up creation, canonical root и child aliases/cycles. Expanded retry
  создаёт новый inode. Все прежние 1000 ms `vi.waitFor` windows сохранены.
- Только incidental branch oracle (`rejected` от спонтанного callback) и требование
  хотя бы одного spontaneous callback в suppressed case перенесены в controlled
  proof. Suppressed zero-delivered/raw остаётся; ноль OS callbacks допустим.
- Убрана дополнительная запись в старый inode, которая не гарантировала conversion.
  Guard consultation/raw по-прежнему фиксируются, но не обязательны для lifecycle.
- Trace mutation/callback capture/deliver/suppress/raw/guard/publication/read/close
  печатается в finally на success и failure до afterEach cleanup; assertion error
  повторно выбрасывается без подмены.

`tests/helpers/directorySymlinkProbe.mjs` и два новых parent cases:

- Настоящий fs.watch handle с captured callback, real rename→symlink, затем
  controlled callback на native boundary. Positive suppression control вызывает
  тот же interception wrapper с явной меткой `controlled`, проверяет отсутствие raw;
  затем captured callback доставляется, и raw обязателен. Это не OS delivery proof.
- Используется текущий production source через TypeScript transpile и in-memory
  import wrapper; установленный Chokidar не изменяется. Только counterfactual
  wrapper отключает результат guard. Guarded обязательно проверяет post-conversion
  callback/raw, rejection именно target, actual close, lifecycle CLOSED/tasks=0,
  реальные native close events/handles=0.
- Private enqueue/lifecycle observation даёт observable progress, без readiness
  sleep/random delay и без вызовов private application reconciliation.
  Guarded и unguarded используют один schedule; unguarded проходит до actual-close
  failure за 1000 ms, а не падает на configuration/rejected assertion.
- Unguarded child завершается с exit 1 после сохранения error/trace/summary:
  это **RED actual close**, не успешный cleanup. Изоляция не блокирует full suite.
  Parent test ожидает именно close failure с nested queue, CLOSING и pending tasks.
  Trace содержит lifecycle/tasks/handles и сохраняется также при failed parent assertion.

### Self-checks и raw evidence

Первый refined symlink run: **6 PASS**. В полном unit run guarded получил
CLOSED, tasks=0, handles=0; unguarded — failed close1000, CLOSING, tasks=3, handles=1.
Ожидаемый unguarded failure не переписан как успешный close:
[controlled-unguarded-red.txt](../screenshots/ui-consistency/repair5/controlled-unguarded-red.txt),
[controlled-guarded-green.txt](../screenshots/ui-consistency/repair5/controlled-guarded-green.txt),
[summary](../screenshots/ui-consistency/repair5/controlled-summary.txt).
Это извлечённые JSON records из `final-unit.txt`, не дополнительные executions.
Отдельно проверен порядок trace во всех четырёх lifecycle cases:
automatic publication → read → unavailable, все close settled.
Natural root/branch publication примерно за 86,7/84,0 ms;
suppressed root/branch — 325,3/325,0 ms, unavailable — 356,6/357,0 ms.
[Проверенная сводка](../screenshots/ui-consistency/repair5/lifecycle-summary.txt).

Команды из корня repository; raw logs в `repair5/`:

| Команда | Результат / raw log |
| --- | --- |
| `npx vitest run tests/unit/directorySymlink.spec.ts` | 6 PASS; `initial-symlink.txt` |
| `npx vitest run tests/unit/{directoryExplorerPolicy,explorerStorePolicy,saveAsNativeDelivery,fileMetadataPolicy,fileMetadataCoherence,stagedFileMetadata,directoryMetadataPolicy,directorySymlink,directoryExplorer,explorerStore,fileWatcher,docHandlers}.spec.ts` | **163 PASS / 12 files**; `final-focused.txt` |
| `npm run lint` | PASS; `final-lint.txt` |
| `npm run format:check` | PASS; `final-format.txt` |
| `npm run typecheck` | PASS, node/web/e2e; `final-typecheck.txt` |
| `npx tsc --noEmit -p "$D/tsconfig.tests.json"` | PASS; `final-scoped-typecheck.txt` |
| `node --check tests/helpers/directorySymlinkProbe.mjs` | PASS; `helper-syntax.txt` |
| `npm run test:unit` | **448 PASS / 35 files**; `final-unit.txt` |

`D=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui19-repair5`;
scoped config — неизменённая копия `repair4/tsconfig.tests.json.txt`.
Full unit выполнен один раз после refinement, без repeat-until-PASS.
Full source E2E: **172 PASS / 1 optional packaged skip**, 5,4 min,
без CI retries и с проверенным отсутствующим executable.
[Raw log](../screenshots/ui-consistency/repair5/final-e2e.txt):

```sh
env -u CI MDE_PACKAGED_EXECUTABLE=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/ui19-repair5/not-a-packaged-executable npm run test:e2e
```

### Identity и передача

До doc/evidence finalization сверены baseline634: изменены только execution plan
и целевой test; все production hashes совпали. Final diff tests просмотрен:
[test-diff.txt](../screenshots/ui-consistency/repair5/test-diff.txt).
Final build/manifest проверены: все production hashes и полный build побайтово
совпали с Repair 4; UI source/build совпали с capture Repair 3.
Все прежние 99 PNG сохраняются историческими, нового capture нет.
Повторный `node "$D/verify-geometry.mjs"` (неизменённый script Repair 3) — PASS:
[historical-geometry.txt](../screenshots/ui-consistency/repair5/historical-geometry.txt).
Фраза «33 новых PNG» в этом raw output относится к Repair 3, не к Repair 5.

`node "$D/verify-evidence.mjs"` — PASS: 205 source entries, 296 portable files,
99 исторических PNG; baseline634/450 и pre-existing files, docs17/docs19 §1/§3/§4,
ссылки/nonignore и `git diff --check`.
[Raw log](../screenshots/ui-consistency/repair5/final-evidence.txt).
Source build aggregate не изменился:
`6794bcf2aa15eb0c4ef9041f0de7077e2736b8dcb074fd166ecc799379fe429d`.
[Build identity](../screenshots/ui-consistency/repair5/build-identity.txt) получена
неизменённым `repair3/build-identity.mjs.txt`; актуальные scripts
`repair5/finalize-manifest.mjs.txt` и `repair5/verify-evidence.mjs.txt` перед
запуском скопированы как `.mjs` в `$D`. Manifest сохраняет прежний capture association;
testedBuildManifest указывает на новый проверенный snapshot того же build.
После manifest finalization `npm run format:check` — PASS:
[final-format-evidence.txt](../screenshots/ui-consistency/repair5/final-format-evidence.txt).
Повтор evidence verifier и `git diff --check` также прошёл. Итоговый scope —
целевой test, один test helper и docs/evidence; production не изменён.

Historical Save As **UNKNOWN** и historical symlink timing **UNKNOWN** остаются
отдельными вопросами. Counterexamples и новые green runs не подменяют отсутствующий
historical trace. Production/dependencies/version/Git mutations/package/release/
AppImage вне scope. Независимый ACCEPTED назначает не исполнитель.
