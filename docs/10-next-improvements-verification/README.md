# Проверка следующего этапа доработок

> PNG впоследствии удалён по `11-remove-png-plan/README.md` (2026-11-13). Все числа и статусы ниже относятся к предыдущему этапу; новая SVG-only сборка и её native Arch Linux/Wayland приёмка требуют отдельных свидетельств.

Дата baseline: 2026-11-11; REPAIR1: 2026-11-11–12; REPAIR2/REPAIR3/REPAIR4/REPAIR5: 2026-11-12. Автор проверок: implementation agent.
Текущий этап: **REPAIR5/5**, последний automatic cycle; счётчик не сбрасывался.

Это evidence реализации, **не независимая приёмка и не объявление выполнения всего плана**.
Исторические reviewer PASS / tester PASS / goal BLOCKED и 93 unit / 60 E2E относятся
к предыдущему этапу, описанному в `08-improvements-verification/README.md`.

После initial implementation независимые reviewer и tester вернули **NEEDS_CHANGES**,
goal-verifier — **REWORK**. Их findings не отменяются старыми 126 unit / 74 E2E PASS.
Original goals, N01–N18, R01/R02 и G1/G2 не изменены. Исправления текущей итерации
и повторные результаты приведены в разделах REPAIR1/REPAIR2 ниже; initial evidence сохранено отдельно.
После REPAIR1 оба независимых reviewer/tester снова вернули **NEEDS_CHANGES**, goal — **REWORK**.
После REPAIR2 оба независимых reviewer/tester снова вернули **NEEDS_CHANGES**, goal — **REWORK**.
Implementation 156/156 unit и 92/92 E2E не опровергают их реальные probes и reviewer 91/92 E2E.
После REPAIR3 оба independent reviewer/tester вернули **NEEDS_CHANGES**, goal — **REWORK**:
multi-file OpenDialog терял watcher events второго snapshot, apostrophe блокировал lexer.
Implementation 160/160 unit и 99/99 E2E не опровергают эти probes.
После REPAIR4 пользователь передал independent tester **PASS** и reviewer **PASS**, без MAJOR.
После этих PASS goal-verifier вернул **REWORK**: backslash перед closing quote в parser-valid
flowchart label нарушает обязательный N12. Ранее отмеченный MINOR оказался actionable gap;
исправление ограничено им. Новые independent решения после REPAIR5 ещё не получены.

## Baseline и сохранность

- HEAD: `be433f2a304b5db2cb1ec134c338f9e891adac19`.
- План `09-next-improvements/README.md` не редактировался. SHA-256:
  `ee2410364a80680ad5ea38e1d74fe6b54b0bc70c8d4b22b08436d7f7edbdbbcc`.
- Входной diff содержал пользовательские удаления в README/CHANGELOG. Они сохранены:
  не возвращены формулировка «перенесено из корня» и соответствующий пункт CHANGELOG.
- Baseline diff, хеши, диагностические скрипты и промежуточные логи находятся в
  `/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/docs09-baseline-J8sM7O/`.
- Commit/push и изменение Git history/index не выполнялись; зависимости проекта и lockfile
  не изменялись. Нет публикации, сертификатов или изменений глобальных настроек host ОС.

## Среда

macOS 27.2.1 (26B131), arm64; Node 26.13.0, npm 11.20.0, Electron 45.2.1,
Mermaid 12.2.0. Локальный packaged directory:
`release/mac-arm64/Mermaid Desktop Editor.app`.

Linux input исследован отдельно: контейнер `mcr.microsoft.com/playwright:v1.64.1-noble`,
Ubuntu 24.04.5 arm64, Openbox 3.6.1, X11/Xvfb `:99`, 1280×800×24,
XKB `evdev`, `pc105`, `us,ru`, `grp:alt_shift_toggle`. Приложение запускалось как
`pwuser`, с отдельным профилем и E2E-only отключением sandbox. Это **не** supported
x86_64 AppImage smoke и **не** пользовательская desktop environment.
Linux executable той же версии Electron получен во временный probe-каталог через
`ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` после неудачной загрузки GitHub;
он не включался в артефакт приложения и не менял project dependencies.

## Матрица N01–N18

«Локально проверено» ниже означает перечисленные проверки в этой среде, а не PASS
всего acceptance criterion на трёх ОС. Непроверенные части указаны явно.

| ID | Реализация и evidence | Остаток / граница |
| --- | --- | --- |
| N01 | Отдельный `exportPath`; подтверждение final path; binary version/hash; canonical path и inode reservations; повторная проверка перед записью. Unit: расширения/регистр, отмена без produce, изменившаяся цель, symlink/hardlink source, конкурирующие экспорты, открытый во время capture source, skip, отмена перед commit. | Внешняя запись между последней проверкой и atomic rename не является filesystem CAS. |
| N02 | Общий `pngPlan` в UI/Main, фактические размеры результата; SVG соответствует DIP viewport. Unit: display 0.75/1/1.25/1.5/2/3, пределы. Actual PNG: display 1/1.25/2 × export 1×/2×/3×, размеры, четыре угла и alpha. REPAIR1: input28776×59 проходит actual handler/capture; IHDR совпадает с общим планом downscale. | Максимальный квадратный bitmap не выделялся; границы проверяются математически и wide capture. Изменение display scale при открытом диалоге может изменить результат. |
| N03 | Отдельный DOM host/partition, narrow preload, Main deadlines/cancel, PID guard, latest-preview и bounded FIFO exports. Actual E2E: отдельный PID, ввод и Save во время heavy job, cancel/crash/next job, invalid parse и настоящий render timeout. REPAIR1: unit boundary tests для sender/frame/stale/malformed/oversize, overflow и чередования preview/export. ADR 0001. | Нет hard-real-time гарантии. Большой SVG требует времени передачи/вставки в UI. Unit scheduling tests не заменяют длительный OS stress protocol. |
| N04 | README/CHANGELOG отличают Unreleased от v0.1.0. В docs08 отдельно добавлено историческое независимое заключение; этот файл описывает новый этап. | После REPAIR4 reviewer PASS / tester PASS, goal REWORK по N12; требуется независимая проверка REPAIR5. |
| N05 | argv/open-file/second-instance queue, ready после recovery, native File path через preload. Cold argv, настоящий второй процесс, native File drop, dedup и порядок после restart покрыты E2E. Исправлена вставка Chromium switches перед entry point во втором запуске. | Drop проверен с настоящим disk-backed File через setInputFiles и DOM drop, не перетаскиванием из Finder. Metadata проверена в macOS Info.plist (`Alternate`, mmd/mermaid/md), но file-manager associations всех поставок не проверены. Windows portable не регистрирует association автоматически. |
| N06 | Save All / Close Others / Close Saved используют существующие serial Save/Close; snapshot targets, stop reason и частичный итог. Unit покрывает отмену, конфликт, новые правки, clean-close и частичный результат. Actual native menu Save All/Close Saved с проверкой файлов. | Реальный desktop keyboard smoke трёх ОС отсутствует; Close Others отдельно проверен на уровне store, не полным OS protocol. |
| N07 | Font 10–32, wrap, indent 1–8, system/light/dark, ru/en; CodeMirror compartments без очистки history/selection; validation. E2E настройки + Undo; restart проверяет preferences/theme/language. REPAIR1 reconfigure любого historical EditorState: hidden Undo/Redo сохраняет font23/wrapoff/dark/en. | Полная accessibility/manual platform matrix не выполнена. |
| N08 | Локальные fixtures закреплённого Mermaid включены в bundle; выбор создаёт новый dirty документ, не заменяя текущий. Unit parse всей matrix, E2E render всей matrix и выбор gallery. | Gallery использует названия типов Mermaid, а не отдельные переводы названий типов. |
| N09 | Drag/keyboard reorder, список документов, полные пути для одинаковых имён, горизонтальный reveal активной вкладки. E2E одинаковые имена, Shift+End/Home, список, restart order. | Полная desktop accessibility matrix не выполнена. |
| N10 | Raw splices, stable IDs, structural checkpoints и native edit segments вместо snapshot каждого docChanged. Public CM tokens/effects, без изменения private history. Actual sequences X/Undo/Dup, Y/Dup/Undo/Redo, per-block до structure, chronological edits после, новая ветка, hidden Undo/Redo и current preferences. Mixed EOL восстанавливается на подтверждённой token boundary без изменения surrounding Markdown. | Бюджет: 32 structural checkpoints / 4 млн символов raw snapshots; последний checkpoint сохраняется сверх бюджета. Удаляются только целые старые boundaries. Native history до первой structure остаётся per-block. |
| N11 | SHA-256 точного UTF-8 `tab.content`, byte length/count/version и sparse index/view entries без plaintext/UUID. Нет cutoffs 200k/500/50000. Unit: 10MiB, 501/50002 blocks, invalid/missing provenance, immutable delayed-hash pairs. Actual UI: >200k/501 blocks restart/reorder и delayed session hashes/Save/Quit. Legacy settings очищаются atomic0600 немедленно; recovery migration удаляет только duplicate source, сохраняя content/lifecycle. | Пределы исходного domain сохранены: 10MiB file, 5MiB recovery content. При отсутствующей/повреждённой/несовпадающей provenance Markdown начинает с первого блока и default view. Undo не сериализуется. Ошибки cleanup диагностируются, успешное удаление при ошибке не заявляется. |
| N12 | Identifiers и snippets для flowchart/graph, sequenceDiagram, classDiagram; текущий buffer/позиция, исключение комментариев, quoted/unquoted shape payloads и edge labels. Unit Ghost/aliases/comments/context; parser-valid fixtures проверяются закреплённым Mermaid; actual snippet Tab-поля и Undo. | Это ограниченный набор типов и declarations, не полный Mermaid parser/autocomplete. |
| N13 | Bounded multi-hunk diff, номера строк, переходы; unchanged snapshot guards для выбора версии. Unit: distant hunks и большой input. | Не автоматическое слияние; 1 млн символов input/сторону, 250 000 шагов, 50 hunks, 200 строк и 40 000 символов суммарного output. Полный отдельный UI navigation protocol не выполнен. |
| N14 | PNG/SVG clipboard, batch selection/имена/skip/overwrite, результаты по блокам, cancel guard. REPAIR1: отдельная SVG/raster validation, actual wide SVG clipboard/batch и PNG handler/capture; retained filesystem regression отмены batch во время deferred capture. REPAIR2: пустой Linux clipboard, explicit xclip в CI, bounded UTF-8 batch stem для длинного basename и различение error/cancel. | Electron 45 standard SVG readback неисправен. Linux native adapter проверен в fresh Xvfb без seed; Windows adapter не запускался на реальной Windows. Межпрограммная вставка отдельно не проверена. |
| N15 | Однострочные tabs без negative margin, overflow-y hidden, horizontal reveal. UI 13 вкладок/720 px, Home/End, scrollHeight=clientHeight и scrollTop=0. | Полная матрица системных масштабов для tabs отдельно не выполнена. |
| N16 | Linux-only подавление keyDown/keyUp с `key === 'Alt'`; остальные клавиши chords не подавляются. Native XTest evidence ниже: bare Alt больше не перехватывает следующий ввод; Alt+Shift с обоими порядками release меняет раскладку; Ctrl+Alt+F/T работают. | **Частично:** затронутая пользовательская DE/X11/Wayland/chord неизвестна. Openbox Alt+Space остаётся командой WM. Нельзя объявлять исходное пользовательское окружение исправленным. |
| N17 | Pointer capture, preventDefault, user-select/drag suppression в preview, pointercancel/lost capture. Actual drag по SVG text и journey foreignObject, release вне viewport, отсутствие selection, работа toolbar. | Автоматизация не заменяет manual pointer-device matrix. |
| N18 | Постоянная toolbar «Код»/«Диаграмма», pressed/disabled, ru/en, меню checkbox и guards последней области. Существующие hidden-editor regressions сохранены: history/cursor/scroll, Quit/restart hidden, preview. | Независимая приёмка новых кнопок и manual accessibility ещё не выполнена. |

## N03: фактические измерения

PNG tests N02 используют `--force-device-scale-factor` и `--force-color-profile=srgb`:
это фактические screenshots Chromium при заданном scale, не переключение системных
мониторов. sRGB исключает измеренное macOS color-profile отклонение одного канала;
assertions цветов и alpha не ослаблялись.

Полный прогон после реализации изоляции:

| Сценарий | Результат |
| --- | --- |
| 4900 объявлений + незакрытый label, parse | error, 700.8 мс; max UI heartbeat gap 12.0 мс |
| Dense DAG 100 узлов / 4950 рёбер, render | timeout, 15004.7 мс; max gap 12.2 мс |
| Heavy export + ввод и native menu Save | 115 мс до clean |
| Cancel → следующая диаграмма | empty → ok |
| Force crash host → следующая диаграмма | error → ok |

Startup имеет отдельный бюджет 25 секунд; после load deadline parse+render составляет
15 секунд. Он запускается Main, не event loop Mermaid. Остановка уничтожает host;
физический kill применяется только при доказанном отличии PID от UI. Запросы preview
коалесцируются; export queue ограничена 32 ожидающими задачами и чередуется с preview.

## N14: особенность Electron 45 clipboard

Диагностика и чтение upstream `electron_api_clipboard_item.cc` показали, что dispatch
для `image/*` направляет SVG в PNG decoder. На macOS запись только `image/svg+xml`
не создавала нужного native SVG; при наличии native flavor standard read возвращал
пустой Blob. Production пишет SVG как raw native format (`public.svg-image` на macOS,
`image/svg+xml` на остальных ОС) и отдельно text/plain; PNG использует штатный API.

macOS E2E сохраняет исходные clipboard payloads до записи, затем восстанавливает
через новые ClipboardItem. Он проверяет **не text/plain fallback**, а реальные SVG
bytes из `CorePasteboardFlavorType 0x73766720` и PNG signature. Assertion стандартного
MIME сохранён. Standard `getType('image/svg+xml')` не объявляется исправленным.

Initial Linux probe также обнаружил `image/svg+xml` с Blob size 0. В REPAIR1 standard
reader вне macOS заменён на `xclip -selection clipboard -out -target image/svg+xml`
для Linux и Win32 `OpenClipboard/RegisterClipboardFormat/GetClipboardData/GlobalLock`
для Windows (`tests/e2e/readNativeSvg.ps1`). Ни plaintext fallback, ни skip нет.
Отсутствие native reader приводит к FAIL, не PASS. Windows execution evidence отсутствует.
Независимый tester ранее подтвердил Linux native SVG/PNG probe; это не запуск новых adapters.
Пользовательские clipboard payloads остаются в памяти Main, не передаются в test runner
и не логируются; finally восстанавливает snapshot. Если Electron не позволяет lossless
snapshot исходного image format, тест завершается до изменения clipboard, а не пропускается.

## N16: native input protocol

Диагностический скрипт `linux-input.cjs` из evidence directory использует реальный X11
ввод, а не DOM `dispatchEvent`/Playwright keyboard: xdotool для служебных chords,
Python ctypes + libX11/libXtst для keycode 38 и Alt(64)+Shift(50). Последовательность
release проверена как Shift→Alt и Alt→Shift. `setxkbmap` менял только изолированный Xvfb.

Команды фактических запусков:

```sh
docker exec --user pwuser -e DISPLAY=:99 -e MDE_PROBE_BASELINE=1 mde-docs09-linux-input sh -c 'timeout -s KILL 60 node /probe/linux-input.cjs'
docker exec --user pwuser -e DISPLAY=:99 mde-docs09-linux-input sh -c 'timeout -s KILL 60 node /probe/linux-input.cjs'
```

`MDE_PROBE_BASELINE=1` удаляет только добавленный before-input handler в исследуемом
процессе; production-файлы не изменяются. Есть также более ранний настоящий baseline
`linux-baseline.log` до production correction. Итоги `linux-comparison.log` / `linux-final.log`:

- Без correction: после bare Alt keycode 38 не попадает в editor; DOM focus формально
  остаётся в `.cm-content`, но before-input/keydown для следующей клавиши отсутствуют.
  Escape освобождает ввод. Это меню Electron, а не DOM contextmenu.
- С correction: после Alt ввод продолжается немедленно (`ф` → `фф`). Alt+Shift меняет
  физическую клавишу между `a` и `ф` при обоих порядках отпускания; focus остаётся в editor.
- Ctrl+Alt+F открывает search, Escape возвращает editor; Ctrl+Alt+T меняет light→dark.
- Alt+Space в Openbox перехватывается WM: события не доходят до before-input; следующий
  ввод не попадает в editor до Escape. Correction этого не скрывает и не меняет WM binding.

Первоначальные root launches не прошли: network-service цикл `Running as root without
--no-sandbox`, затем переход на `pwuser`. Отдельный короткий clipboard probe успел
вернуть результат, но завершился по timeout 137 при shutdown. Собственный контейнер
остановлен командой `docker stop --time 3 mde-docs09-linux-input` (Docker предупредил,
что `--time` устарел); его первоначальная background-команда завершилась 137.
Остальные контейнеры не затрагивались. Это environmental diagnostics, не PASS Linux suite.

## Initial implementation: команды и результаты (исторические)

1. Baseline: `npm run test:unit` — 93/93 PASS (до изменений этого этапа).
2. Промежуточные focused прогоны: старые 21 repair E2E PASS; новые сначала 10/11,
   SVG clipboard FAIL. После native SVG записи: `npm run build && npx playwright test
   tests/e2e/nextImprovements.spec.ts --grep 'N14'` — 1/1 PASS.
3. `npm run typecheck && npx vitest run tests/unit/nextImprovements.spec.ts && npm run build
   && npx playwright test tests/e2e/nextImprovements.spec.ts --grep 'N05'` — static/build
   и 26 unit PASS, second-instance E2E FAIL. Диагностика установила лишний entry point
   после служебных switches; исправлено в `openArguments`, добавлен unit regression.
4. Полная цепочка:

```sh
npm run typecheck && npm run lint && npm run format:check && npm run test:unit && npm run build && npx electron-builder --dir --publish never -c.electronDist=node_modules/electron/dist && npx playwright test
```

Static/build/package PASS, **124/124 unit; 72/73 E2E**, exit 1. Единственный FAIL —
старый security assertion точного API allowlist не учитывал новый `render`. Assertion
обновлён до точного нового списка, дополнительно проверены `render.run/cancel` и host
без `api`/`require`, с единственными bridge methods `listen/result`. Проверки атак не удалены.
Builder предупреждает о duplicate dependency references; подпись ad-hoc `identityName=-`,
notarization пропущена. Это не signing evidence R02.

5. `npm run typecheck && npx playwright test tests/e2e/security.spec.ts
   tests/e2e/nextImprovements.spec.ts --grep 'недоверенный|N06|N11'` — static PASS,
   2/3 E2E. Усиленный per-block scroll test обнаружил 337.5 вместо 650: setup не ждал
   CodeMirror scrollIntoView после keyboard cursor movement. Добавлено такое же ожидание
   layout, как в прежних scroll regressions, и **дополнительная** проверка сохранённых
   offsets [400,650] до restart. Допуск 1 CSS px не изменён.
6. `npx playwright test tests/e2e/nextImprovements.spec.ts --grep N11` — 1/1 PASS.
7. Повтор той же полной цепочки после усиления tests — **exit 0**, static/build/package
   PASS, **124/124 unit, 74/74 E2E**. Включены все 60 прежних E2E и 14 новых. Последние
   N03 измерения: parse 670 мс / gap 11.3 мс; render timeout 15002.7 мс / gap 11.3 мс;
    heavy input+Save 112 мс. Production не менялся до initial handoff; далее изменён в REPAIR1.
8. Добавлены ещё два unit regression Close Others (cancel/conflict, частичный результат,
   сохранность active tab). Первый focused запуск `npx vitest run
   tests/unit/documentStore.spec.ts` — 33/35: новые проверки ошибочно ожидали scalar
   docId вместо реального `{docId, discard:true}` IPC request. Исправлен только expected
   envelope; проверки поведения не ослаблялись.
9. Заключительная проверка после этих двух tests:

```sh
npx vitest run tests/unit/documentStore.spec.ts && npm run test:unit && npm run typecheck && npm run lint && npm run format:check && git diff --check && shasum -a 256 docs/09-next-improvements/README.md
```

**Exit 0: 35/35 focused, 126/126 unit**, typecheck/lint/format/diff PASS; хеш плана
совпадает с baseline. E2E/production не менялись после полного **74/74 E2E** прогона.
До initial handoff после этой цепочки обновлялся только отчёт.

Логи полной цепочки: `full-initial.log` (72/73 E2E) и `full-final.log` (74/74 E2E)
в evidence directory. Промежуточные ошибки сохранены, а не переписаны как успешные прогоны.
Лог последней unit/static цепочки — `unit-static-final.log`. Actual diff, включая новые
untracked source/test/documentation files, подготовлен как `actual-working-tree.diff`;
это файл передачи evidence, не Git commit и не изменение index. `final-status.txt`
фиксирует состав working tree. Diff просмотрен по компонентам, включая новые файлы;
пользовательские README/CHANGELOG hunks повторно сопоставлены с baseline.

## REPAIR1/5: исправления и промежуточные результаты

- Findings G1/N11: plaintext provenance заменена fingerprint; atomic0600 settings migration,
  per-document recovery queue, distinct cleanup errors без `.bad` rename. Реальные JSON
  sentinel tests проверяют отсутствие source в settings и сохранность `recovery.content`.
- N10: native history до structure; checkpoints/edit segments, public history tokens,
  отменённый redo не воскресает после восстановления EditorState. Все menu/ModZ/ModShiftZ/
  CtrlY/DOM history пути используют router. Historical states получают текущие UI compartments.
- N11: полный source view снимается до structure; immutable source/metadata до await,
  cache по текущему source, generation + serial session writes, awaited final Quit snapshot.
- N02/N14: source dimensions отделены от raster output limits; PNG28776×59 допускает downscale,
  широкая 150-edge Mermaid-схема проходит native SVG clipboard/batch. Native adapters описаны выше.
- N12: quoted strings/labels удаляются до arrow/declaration extraction; retained Ghost/aliases/
  comments regressions. RenderHost sender/frame/queue tests и cancel-during-capture regression добавлены.

Промежуточные failures не скрыты:

1. Первый новый history UI прогон: 3/4 PASS; неверное ожидание класса `cm-dark` заменено
   проверкой реального oneDark background `rgb(40,44,52)` (CodeMirror использует generated classes).
2. Migration/large tests: 75/77; два новых tests передавали view вторым аргументом `openPath`
   вместо третьего. Исправлен вызов, assertions сохранены. Typecheck отдельно выявил слишком
   широкий `ReturnType<typeof vi.fn>` в новом test double; заменён явной callable signature.
3. Focused 84/84 unit PASS, 19/22 E2E: реальный mixed-EOL regression в structural Undo,
   два Save setup failures. Native Undo нормализовал EOL, поэтому checkpoint не узнавался;
   исправлено сопоставление token/identity/body с точной проверкой окружающего raw Markdown.
4. Следующий focused прогон: 47/47 unit и 9/10 E2E. Единственный FAIL — новый Save As test
   ожидал путь от mocked dialog, но существующий E2E override имел приоритет. Setup переведён
   на существующий `MDE_E2E_SAVE_PATH`; проверки сохранённых bytes не изменены.
5. Полная цепочка `npm run typecheck && npm run lint && npm run format:check && npm run test:unit
   && npm run build && npx electron-builder --dir --publish never
   -c.electronDist=node_modules/electron/dist && npx playwright test`: static/build/package PASS,
   **150/150 unit, 81/82 E2E**, exit 1. Старый regression `Markdown blockIndex ... (stopped)`
   выявил `view.blockIndex === undefined` вместо `0` после invalidation. В initial Markdown view
   восстановлен явный `blockIndex: 0`; старый assertion не изменялся, unit дополнительно усилен.
6. `npx vitest run tests/unit/documentStore.spec.ts && npm run build && npx playwright test
   tests/e2e/repairs.spec.ts --grep 'Markdown blockIndex'`: **40/40 unit, build/typecheck,
   2/2 E2E PASS**. Лог `repair1-block-index.log`.

7. Повтор **той же полной цепочки** после исправления blockIndex — **exit 0**:
   typecheck/lint/format/unit/build/fresh package PASS, **150/150 unit, 82/82 E2E**.
   Лог `repair1-full-final.log`; включает packaged smoke, все прежние tests и новые
   regression probes. Новые measurements: parse676.5мс/max UI gap11.9мс;
   render timeout15005мс/gap12.1мс; heavy input+Save113мс.

Builder сохраняет прежние warnings о duplicate dependency references, ad-hoc signing
и пропущенной notarization. Это не R02 evidence. После полного прогона production/tests
не менялись; обновлён только отчёт и пакет передачи evidence.

Промежуточные логи: `repair1-history-initial.log`, `repair1-migration-initial.log`,
`repair1-static-initial.log`, `repair1-focused-initial.log`, `repair1-focused-second.log`,
`repair1-full-initial.log` в evidence directory. Старые initial логи не перезаписывались.

Actual diff текущего working tree, включая untracked files:
`repair1-actual-working-tree.diff`. Итоговый status, хеш immutable плана и отсутствие
изменений index/dependencies проверяются в `repair1-final-check.log`; адресаты и порядок
повторной независимой проверки — `repair1-handoff.md` рядом с логами.

## REPAIR2/5: targeted findings

1. N10: native CM history отправляет `filter:false`. `allowRedo` перенесён из
   `transactionFilter` в общий `EditorView.dispatchTransactions`, до `view.update`.
   Отклоняется весь batch; состояния native history и journal не меняются запрещённым Redo.
   Exact sequence Dup B → edit copy Y → Undo → edit original Z → select copy → Redo
   оставляет Z/B; следующий Undo даёт B/B. Проверены menu/CtrlY/beforeinput без новой structure.
2. Admission: `opening` разделяет pending operation по Main `docId` между session/openPath/
   OpenRecent/OpenDialog/OS request. Dirty buffer не заменяется, закрытие/повторное открытие
   использует живой Main record. При ошибке подготовки новый record закрывается.
3. Recovery: view/hash, dirty и transfer готовятся до `pushTab`, после публикации нет async
   continuation. Close Cancel/Discard/Save не закрывает ещё не опубликованный record.
   При отказе hash UI оставляет listing и исходную копию; cleanup проверен unit и actual UI.
4. N12: scanner маскирует unquoted/nested shape payloads и edge labels после quoted strings;
   valid `A[label --> Ghost --> text] --> B` даёт только A/B, positive completion сохранён.
5. N14: helper не создаёт `ClipboardItem({})` для native item без MIME; пустой snapshot
   восстанавливается пустым списком. Linux CI явно устанавливает `xclip`; skip/fallback нет.
6. N14: имя из 121 `a` + `.md` допускается; UTF-8 stem оставляет место для максимального
   block suffix. Invalid request/недоступный запуск дают exception, не отмену folder dialog.
7. Независимый reviewer получил 150 unit PASS, 81/82 E2E (immediate read после Undo),
   tester — 150/150 и 82/82. Причина тестовой гонки: Main `MenuItem.click` завершает отправку,
   а не delivery/Undo в renderer. Новый deterministic transport-delay test удерживает IPC,
   подтверждает прежний X, затем освобождает delivery и проверяет точный пустой результат.
   Helper устанавливает one-shot listener до click; прежние exact assertions сохранены.
   Focused PASS сам по себе не подменяет полный повтор suite.

### Команды и промежуточные результаты REPAIR2

```sh
npm run typecheck && npx vitest run tests/unit/documentStore.spec.ts tests/unit/mermaidMatrix.spec.ts tests/unit/exportExtras.spec.ts tests/unit/nextImprovements.spec.ts && npm run build && npx playwright test tests/e2e/repair2.spec.ts tests/e2e/repair1.spec.ts
```

Typecheck/build и **81/81 unit PASS**, **13/17 E2E**, exit 1. Четыре FAIL — setup новых
tests: Recent искался по full-path label вместо toolTip; recovery fixture с `path:null`
получал имя untitled, а test ждал restore.md. Исправлены fixtures, assertions не ослаблены.
Лог `repair2-focused-initial.log`. Следующий `npx playwright test tests/e2e/repair2.spec.ts`:
**9/9 PASS**, `repair2-focused-second.log`.

После добавления deterministic delivery probe и усиления recovery Cancel/aborted restore:
`npm run typecheck && npx playwright test tests/e2e/repair2.spec.ts` — typecheck и
**10/10 E2E PASS**, `repair2-focused-final.log`. Cancel cleanup использует существующий
10-секундный shutdown fallback helper: отменённый Quit не означает functional test failure.

```sh
npx playwright test tests/e2e/repair1.spec.ts tests/e2e/repair2.spec.ts --grep 'N10|canceled native|session hash|delayed recovery|delivery barrier' --repeat-each=3
```

**33/33 PASS** (11 critical cases × 3), `repair2-critical-repeats.log`: сохранены exact
history assertions до/после structure, admission, все три Close recovery outcomes и delivery probe.

Linux fresh Xvfb, без clipboard seed: первый запуск завершился **до tests**, exit 1,
`Cannot find module 'playwright/lib/program'` при readonly dependencies в `/deps`.
Повтор с `NODE_PATH=/deps` — **5/5 PASS**, включая wide native xclip SVG/PNG/batch,
три canceled Redo пути и empty-item boundary. Логи `repair2-linux-empty.log` и
`repair2-linux-second.log`; собственный контейнер удалён через `--rm`.

Фактическая Linux команда (repo и dependencies readonly, ОС host не менялась):

```sh
docker run --rm --name mde-docs09-repair2 -v "$PWD:/repo:ro" -v "$PWD/node_modules:/deps:ro" -v '/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/docs09-baseline-J8sM7O/node_modules/electron:/deps/electron:ro' mcr.microsoft.com/playwright:v1.64.1-noble bash -lc 'apt-get update -qq && apt-get install -y -qq xclip libnss3 libatk-bridge2.0-0 libgtk-3-0 libgbm1 libasound2t64 >/dev/null && mkdir /work && cp -r /repo/out /repo/tests /repo/src /repo/playwright.config.ts /repo/package.json /repo/tsconfig*.json /work/ && ln -s /deps /work/node_modules && chown -R pwuser:pwuser /work && su pwuser -s /bin/bash -c "cd /work && NODE_PATH=/deps xvfb-run -a node /deps/@playwright/test/cli.js test tests/e2e/repair1.spec.ts tests/e2e/repair2.spec.ts --grep \"wide|clipboard|canceled native\""'
```

### Полный повтор REPAIR2 и финальная передача

```sh
npm run typecheck && npm run lint && npm run format:check && npm run test:unit && npm run build && npx electron-builder --dir --publish never -c.electronDist=node_modules/electron/dist && npx playwright test
```

Awaited **exit 0**: typecheck/lint/format/build/fresh package PASS, **156/156 unit,
92/92 E2E** (3,5 минуты), включая packaged smoke. Лог `repair2-full-final.log`.
Прежний flaky history case прошёл и три critical repeats, и полный прогон после
delivery barrier; результаты прежних независимых прогонов выше сохранены как история.
N03: parse681,9мс/max gap12,1мс, render timeout15004,7мс/gap12,1мс, heavy input+Save113мс.
Builder снова сообщил duplicate dependency references, ad-hoc signature `identityName=-`
и skipped notarization — это не доказательство R02.

После полного прогона менялась только документация/evidence, не production/tests.
`repair2-tested-code-hashes.txt` фиксирует source/tests; финальная сверка —
`repair2-final-check.log`. Actual diff с untracked files сохранён в
`repair2-actual-working-tree.diff`, status — `repair2-final-status.txt`, адресаты/порядок —
`repair2-handoff.md` в evidence directory. Пользовательские hunks сверены с `baseline.diff`;
HEAD/index/dependencies и immutable docs09 сохранены.

## REPAIR3/5: targeted findings без redesign

1. Detached admission принимал только open requests, но терял watcher changed/missing/rebound
   во время hash. Pending tab теперь имеет отдельное внутреннее ownership до публикации;
   существующие watcher handlers обновляют его непосредственно, включая appeared. Source/revision
   guard не применяет старый view к изменённому source. Между reconciliation и `pushTab` нет await
   и нет single-stat TOCTOU. Detached recovery остаётся отдельным lifecycle.
2. REPAIR2 dispatch guard выявил преждевременное document-wide invalidation до structure.
   Native redo tokens теперь помнят block owner: новая ветка до structure отменяет только
   собственный block Redo. Structural branch по-прежнему отменяет document-wide tokens.
3. Ctrl+Y — production defect, не просто timing/nonportable test: router false позволял
   macOS выполнить `insertFromYank` с содержимым native kill buffer. Binding теперь выполняет
   router → native CM redo и всегда потребляет клавишу, включая отсутствие допустимого Redo.
   Dispatch guard для `filter:false` сохранён. Mac regression предварительно проверяет настоящий
   kill/yank в search input; Electron `sendInputEvent` проверяет Ctrl+Y и `defaultPrevented`.
4. N12: scanner хранит quote/escape/shape/edge-label/comment state на весь текущий buffer,
   а не на строку; внутренний newline не превращает label в declaration. Внутри multiline
   payload не предлагаются identifiers/keywords; после закрытия positive completion сохранён.
5. REPAIR2 empty-array mock не доказывал восстановление native clipboard: `write([])` не
   очищал Linux selection owner. Context7 Electron docs и installed `electron.d.ts` подтверждают
   `clipboard.clear(): void`; restore использует clear, затем write для nonempty snapshot.
   Реальный native roundtrip проверяет empty → SVG/PNG → restore → empty и сохранность
   непустого snapshot; пользовательские payloads не логируются и не покидают Main.

### REPAIR3: команды и промежуточные результаты

```sh
npm run typecheck && npx vitest run tests/unit/documentStore.spec.ts tests/unit/mermaidMatrix.spec.ts tests/unit/nextImprovements.spec.ts && npm run build && npx playwright test tests/e2e/repair3.spec.ts tests/e2e/repair2.spec.ts tests/e2e/repair1.spec.ts
```

Typecheck/build и **83/83 unit PASS**, **21/25 E2E**, exit 1,
`repair3-focused-initial.log`. Три watcher tests уже подтвердили новый content/state,
но ошибочно сравнивали `readDisk.path` с alias `/var/...`, а не realpath `/private/var/...`.
Expected path исправлен через `fs.realpath`; exact content/state assertions сохранены.
Четвёртый FAIL — clipboard: macOS `clear()` очищает system clipboard, но не отдельный
find pasteboard, заполненный native search probe. Snapshot только с findtext не заменял
последующий system SVG при write. Restore helper теперь сначала вызывает clear и для
непустого snapshot, затем write; тест перед проверкой empty очищает собственный findtext,
сохраняя исходный полный snapshot в Main до finally. Это реальное уточнение helper,
а не объявление первого clipboard FAIL успешным.

Добавлен unit regression ordered changed/missing/rebound + stale-path event во время
pending admission: одна вкладка, latest source/path/hash, default view, без stat-запроса.

```sh
npm run typecheck && npx vitest run tests/unit/documentStore.spec.ts tests/unit/mermaidMatrix.spec.ts tests/unit/nextImprovements.spec.ts && npx playwright test tests/e2e/repair3.spec.ts tests/e2e/repair2.spec.ts
```

**84/84 unit, 17/17 E2E PASS**, typecheck PASS, `repair3-focused-second.log`.
Включает реальные watcher changed/missing/rebound/appeared до освобождения digest,
provenance invalidation, dirty-preserving reopen, native per-block Redo до structure,
macOS kill/yank setup и native CtrlY, actual clipboard roundtrip, прежние REPAIR2 cases.

Linux: **10/10 PASS**, `repair3-linux-native.log`. Fresh isolated Xvfb без clipboard seed,
`readNativeSvg` через xclip, после clear — Electron read и native xclip TARGETS без image/text
payloads. Linux CtrlY использует Electron `sendInputEvent`, macOS-only kill buffer setup
не применяется на Linux; tests не пропускаются. Это не Windows execution и не human smoke.

```sh
npx playwright test tests/e2e/repair3.spec.ts tests/e2e/repair2.spec.ts tests/e2e/repair1.spec.ts --grep 'repair3|canceled native|N10' --repeat-each=3
```

**39/39 PASS** (13 cases × 3), `repair3-critical-repeats.log`: реальный watcher во всех
четырёх переходах, native clipboard, macOS native kill/yank probe, per-block native Redo,
прежние chronological/prestructure и canceled Redo regressions. Assertions не ослаблены.

Фактическая команда:

```sh
docker run --rm --name mde-docs09-repair3 -v "$PWD:/repo:ro" -v "$PWD/node_modules:/deps:ro" -v '/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/docs09-baseline-J8sM7O/node_modules/electron:/deps/electron:ro' mcr.microsoft.com/playwright:v1.64.1-noble bash -lc 'apt-get update -qq && apt-get install -y -qq xclip libnss3 libatk-bridge2.0-0 libgtk-3-0 libgbm1 libasound2t64 >/dev/null && mkdir /work && cp -r /repo/out /repo/tests /repo/src /repo/playwright.config.ts /repo/package.json /repo/tsconfig*.json /work/ && ln -s /deps /work/node_modules && chown -R pwuser:pwuser /work && su pwuser -s /bin/bash -c "cd /work && NODE_PATH=/deps xvfb-run -a node /deps/@playwright/test/cli.js test tests/e2e/repair3.spec.ts tests/e2e/repair2.spec.ts --grep \"repair3|canceled native\""'
```

### REPAIR3: полный awaited прогон и финальный diff

```sh
npm run typecheck && npm run lint && npm run format:check && npm run test:unit && npm run build && npx electron-builder --dir --publish never -c.electronDist=node_modules/electron/dist && npx playwright test
```

**Exit 0**: static checks/build/fresh package PASS, **160/160 unit, 99/99 E2E** (3,6 минуты),
`repair3-full-final.log`. Прогон завершён по автоматическому уведомлению, не polling.
Включены packaged smoke, прежние REPAIR1/REPAIR2 regressions, hidden MD/MMD history,
Save/recovery/conflicts, sparse provenance, snippets и все семь новых REPAIR3 E2E.
N03: parse666,6мс/gap12,3мс; render timeout15004,2мс/gap12,1мс; heavy input+Save117мс.
Duplicate dependency references/ad-hoc signing/skipped notarization остаются прежними
builder diagnostics, не R02 evidence.

Финальный production/helper diff относительно REPAIR2 просмотрен отдельно:
`repair3-incremental-core-review.diff`. Изменения ограничены pending admission,
block ownership native Redo, CtrlY, multiline lexical state и clipboard test helper;
Main FileWatcher/IPC, recovery lifecycle и предыдущие fixes не переписывались.
`repair3-tested-code-hashes.txt` и `repair3-final-check.log` подтверждают неизменность
production/tests после полного прогона. После него обновлялись только docs/evidence.

Actual diff, включая untracked files: `repair3-actual-working-tree.diff`; status:
`repair3-final-status.txt`; пакет передачи: `repair3-handoff.md` в evidence directory.
Исходные README/CHANGELOG hunks, immutable docs09 hash, HEAD/index/dependencies сохранены.

## REPAIR4/5: два targeted findings

- OpenDialog response уже содержит все Main records/watchers. Renderer теперь синхронно
  регистрирует каждый admission, связывая publication/activation предыдущим promise.
  B получает watcher updates, пока A ждёт digest, но не появляется в UI раньше A.
  Duplicate docId разделяет pending operation; existing dirty tab/view не заменяются.
  При отказе предшествующего admission новые зависимые records закрываются, existing tabs
  не закрываются. Нет `Promise.all` с произвольным порядком публикации.
- В поддерживаемом Mermaid syntax ASCII apostrophe внутри label/alias — обычный текст,
  а не string delimiter. Scanner сохраняет double-quote/backtick, escape/comment/shape state
  через строки; `User's` и `Users'` больше не скрывают следующие реальные объявления.
  Pinned parser проверяет unquoted/multiline/edge labels, sequence alias и `#quot;` в quoted label.

Другие renderer batch entrypoints проверены по коду: session, OS openPaths и drop последовательно
вызывают `openPath` для каждого path и не получают заранее массив открытых Main snapshots.
Изменение ограничено OpenDialog response; Main watcher/IPC и detached recovery не переписывались.

### REPAIR4: воспроизведение до исправления

```sh
npx vitest run tests/unit/documentStore.spec.ts tests/unit/mermaidMatrix.spec.ts -t repair4
```

`repair4-unit-before.log`: **2/10 PASS, 8 FAIL** выбранных новых tests; остальные отфильтрованы
через `-t`, test.skip не добавлялся. Три watcher cases подтвердили отсутствие ownership B:
конкурентный open публиковал B раньше A; четыре lexical cases потеряли identifiers после
apostrophe. Восьмой failure — ошибка нового fixture: старый deferred helper не имел reject.
`repair4-unit-after.log`: typecheck остановился на том же `TS2339: Property 'reject' does not exist`.
Helper дополнен reject; production validation и assertions не ослаблялись.

### REPAIR4: focused verification

```sh
npm run typecheck && npx vitest run tests/unit/documentStore.spec.ts tests/unit/mermaidMatrix.spec.ts tests/unit/nextImprovements.spec.ts && npm run build && npx playwright test tests/e2e/repair4.spec.ts tests/e2e/repair3.spec.ts tests/e2e/repair2.spec.ts
```

**Typecheck/build PASS, 94/94 unit, 24/24 E2E PASS**, `repair4-focused-initial.log`.
Новые unit cases проверяют [A,B,B] с changed/missing/rebound и несколькими событиями,
конкурентный open B без ранней публикации, deterministic order/active/dedup, existing dirty
buffer/view и cleanup новых records при отказе A. Все предыдущие unit cases сохранены.

Actual Electron: session A ждёт crypto digest; native OpenDialog открывает [A,B,B];
реальный filesystem watcher доставляет B events до release A. Проверены два последовательных
changed, missing→appeared, rebound→changed, отсутствие ранних tabs, порядок [A,B], active B,
живой Main docId, dirty-preserving reopen, Save/Close/reopen и точные bytes на диске.
Completion UI проверяет реальные A/B, отсутствие Ghost, keywords и snippets после
apostrophe, Tab-поля, Undo и отсутствие completion внутри незакрытого label.

```sh
npx playwright test tests/e2e/repair4.spec.ts tests/e2e/repair3.spec.ts tests/e2e/repair2.spec.ts --grep 'repair4|реальный watcher|session hash|delayed recovery' --repeat-each=3
```

**45/45 PASS** (15 cases × 3), `repair4-critical-repeats.log`: новые batch/lexer cases,
прежний single-admission watcher, concurrent open и detached recovery Cancel/Discard/Save.

Linux/Xvfb: **9/9 PASS**, `repair4-linux-native.log`; новые семь cases и retained native
CtrlY/empty clipboard regressions. Собственный контейнер `--rm`, repo/dependencies readonly;
host ОС и пользовательские контейнеры не изменялись. Фактическая команда:

```sh
docker run --rm --name mde-docs09-repair4 -v "$PWD:/repo:ro" -v "$PWD/node_modules:/deps:ro" -v '/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/docs09-baseline-J8sM7O/node_modules/electron:/deps/electron:ro' mcr.microsoft.com/playwright:v1.64.1-noble bash -lc 'apt-get update -qq && apt-get install -y -qq xclip libnss3 libatk-bridge2.0-0 libgtk-3-0 libgbm1 libasound2t64 >/dev/null && mkdir /work && cp -r /repo/out /repo/tests /repo/src /repo/playwright.config.ts /repo/package.json /repo/tsconfig*.json /work/ && ln -s /deps /work/node_modules && chown -R pwuser:pwuser /work && su pwuser -s /bin/bash -c "cd /work && NODE_PATH=/deps xvfb-run -a node /deps/@playwright/test/cli.js test tests/e2e/repair4.spec.ts tests/e2e/repair3.spec.ts --grep \"repair4|native CtrlY|native clipboard\""'
```

### REPAIR4: полный awaited прогон и финальная сохранность

```sh
npm run typecheck && npm run lint && npm run format:check && npm run test:unit && npm run build && npx electron-builder --dir --publish never -c.electronDist=node_modules/electron/dist && npx playwright test
```

**Exit 0: typecheck/lint/format/build/fresh package PASS, 170/170 unit, 106/106 E2E**
(3,8 минуты). `repair4-full-final.log`; завершение получено автоматическим уведомлением,
pending не объявлялся PASS, прогон не повторялся ради получения результата. Включены все
прежние history/native CtrlY/clipboard/single-watcher/recovery/security/export/privacy
regressions и full10MiB unit cases. Builder сохраняет duplicate dependency references,
ad-hoc signing `identityName=-` и skipped notarization; R02 этим не закрыт.

Финальный targeted production diff просмотрен относительно REPAIR3:
`repair4-incremental-core-review.diff` — только `documentStore.ts` и `completionContext.ts`.
После полного прогона production/tests не менялись; сверка с
`repair4-tested-code-hashes.txt` записана в `repair4-final-check.log`.
Actual diff с untracked files — `repair4-actual-working-tree.diff`, status —
`repair4-final-status.txt`, пакет для обоих independent reviewer/tester, затем goal —
`repair4-handoff.md` в evidence directory. User hunks, immutable docs09, HEAD/index и
dependencies сохранены; финальный отчёт не является независимой приёмкой.

### REPAIR4: итоговая запись для goal-verifier

Это закрытие handoff **REPAIR4/5**, не REPAIR5. Уже запущенный full run завершился
по автоматическому уведомлению; для этой записи tests/build/package не запускались повторно,
polling не выполнялся. Production/tests неизменны: сверены все 152 файла tested manifest.

По результатам, переданным пользователем:

- Independent tester: **PASS**, полный прогон **170/170 unit, 106/106 E2E**,
  static checks и fresh package PASS; повторы **60/60 macOS и 60/60 Linux**.
- Independent reviewer: **PASS**, MAJOR отсутствуют. Оставлен **MINOR: backslash/quote
  edge case в completion lexer**. По явному указанию он только зафиксирован, не исправлен;
  исправление и новые tests не входят в этот handoff.

Эти независимые результаты не смешиваются с implementation repeats 45/45 и Linux 9/9.
Пути к отдельным независимым логам и точный reproducer MINOR в сообщении не переданы;
дополнительные детали здесь не предполагаются. Новый goal status определяет только
последующий goal-verifier на исходном acceptance baseline, не количество PASS.

Evidence в каталоге baseline:

- `repair4-full-final.log`, SHA-256
  `56f40948e0764db3c29c4c85c94ddb79e9765471f2ab3ce569e4fd2553fcc1f8`.
- `repair4-tested-code-hashes.txt`, SHA-256
  `7fdc50409632ce5366f9f3eb55b60d839fdc47d5571e6d0c73e1f88565ec0eac`.
- Предыдущий actual diff сохранён как `repair4-actual-working-tree.diff`, SHA-256
  `205ea4a4adb9e019233d74d9a64c39c58e42499ccd4b1f4b4047bc6493a73a15`.
- Actual diff после этой documentation-only записи: `repair4-goal-handoff.diff`;
  его размер/hash и проверки сохранности — `repair4-goal-handoff-check.log` и
  `repair4-handoff.md`. Отдельное имя сохраняет прежний evidence без перезаписи.

## REPAIR5/5: backslash перед closing quote в N12

Единственный production change — flowchart/graph ветка `maskLabels`: backslash внутри
quoted label больше не экранирует следующий delimiter. Остальные типы, multiline state,
shape/edge payload masking и comments не переписывались. Parser на ввод не добавлен.

Context7 (`/mermaid-js/mermaid`, flowchart escaping entity codes) указывает `#quot;` для
кавычек внутри label. Definitive evidence — установленный Mermaid **12.2.0**:
`dist/chunks/mermaid.core/chunk-NQOKRVIF.mjs`, lexer rules 22/23/24: `[^\"]+`,
closing `\"`, opening `\"`; в `string` нет backslash-escape rule. Markdown string rules
19/20/21 используют собственные backtick/double-quote delimiters, не JS escaping.
Точный фрагмент, номер версии и hash installed file — `repair5-installed-lexer.log`.
Документация текущего upstream не выдаётся за отдельную pinned specification.

### Reproduction и focused verification

```sh
npx vitest run tests/unit/mermaidMatrix.spec.ts -t repair5
```

До исправления: **3/8 PASS, 5 FAIL**, `repair5-unit-before.log`. Все семь positive fixtures
прошли pinned parser; пять потеряли identifiers из-за зависшего quote state. Проверены
single/double backslash, literal `\n`, multiline Ghost, edge label, `#quot;`/`#34;`
и Markdown string с backslash-последовательностями. Отдельный negative fixture доказал:
JS-style `\"` внутри обычного label не является поддерживаемым escape.

В прежнем `nextImprovements.spec.ts` один synthetic fixture ошибочно предполагал JS escaping.
Он заменён на parser-valid `#quot;`, exact assertion `['A', 'B']` сохранён. Исходный invalid
fixture не скрыт: теперь его rejection проверяется реальным parser в `mermaidMatrix.spec.ts`.
Entity-encoded quote остаётся payload; inside-label completion подавляется.

```sh
npm run typecheck && npx vitest run tests/unit/mermaidMatrix.spec.ts tests/unit/nextImprovements.spec.ts tests/unit/documentStore.spec.ts && npm run build && npx playwright test tests/e2e/repair5.spec.ts tests/e2e/repair4.spec.ts tests/e2e/repair3.spec.ts tests/e2e/repair2.spec.ts
```

**Exit 0: typecheck/build PASS, 102/102 unit, 29/29 E2E**, `repair5-focused.log`.
Пять новых actual Electron cases проверяют successful render, A/B и keywords после
закрытия label, отсутствие Ghost, snippet/Tab fields/Undo и inside-label suppression.
REPAIR2–4 tests сохранены, включая apostrophe/sequence aliases, watcher ownership,
history/native CtrlY/clipboard и recovery. Production scope — только completion scanner.

### REPAIR5: critical repeats

```sh
npx playwright test tests/e2e/repair5.spec.ts tests/e2e/repair4.spec.ts tests/e2e/repair3.spec.ts --repeat-each=3
```

macOS: **57/57 PASS**, `repair5-critical-repeats.log`. Те же 19 cases × 3 в Linux/Xvfb:
**57/57 PASS**, `repair5-linux-repeats.log`. Оба завершения получены автоматическими
уведомлениями, без polling. Linux команда (собственный disposable container, readonly mounts):

```sh
docker run --rm --name mde-docs09-repair5 -v "$PWD:/repo:ro" -v "$PWD/node_modules:/deps:ro" -v '/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/docs09-baseline-J8sM7O/node_modules/electron:/deps/electron:ro' mcr.microsoft.com/playwright:v1.64.1-noble bash -lc 'apt-get update -qq && apt-get install -y -qq xclip libnss3 libatk-bridge2.0-0 libgtk-3-0 libgbm1 libasound2t64 >/dev/null && mkdir /work && cp -r /repo/out /repo/tests /repo/src /repo/playwright.config.ts /repo/package.json /repo/tsconfig*.json /work/ && ln -s /deps /work/node_modules && chown -R pwuser:pwuser /work && su pwuser -s /bin/bash -c "cd /work && NODE_PATH=/deps xvfb-run -a node /deps/@playwright/test/cli.js test tests/e2e/repair5.spec.ts tests/e2e/repair4.spec.ts tests/e2e/repair3.spec.ts --repeat-each=3"'
```

Служебный первый diff-extraction script завершился exit 1: `git show HEAD:tests/unit/nextImprovements.spec.ts`
вернул 128, поскольку файл untracked относительно baseline HEAD. Повторное извлечение
учитывает `/dev/null` из сохранённого REPAIR4 diff; никаких Git mutations или изменений
production/tests не было. Просмотренный incremental diff — `repair5-incremental-code-review.diff`.

### REPAIR5: полный awaited результат и final handoff

```sh
npm run typecheck && npm run lint && npm run format:check && npm run test:unit && npm run build && npx electron-builder --dir --publish never -c.electronDist=node_modules/electron/dist && npx playwright test
```

**Exit 0: typecheck/lint/format/build/fresh package PASS, 178/178 unit, 111/111 E2E**
(3,8 минуты E2E), `repair5-full-final.log`. Команда выполнена с ожиданием завершения,
без фонового pending, повторного запуска или polling. Включены retained critical tests,
packaged smoke, security/export/privacy и full10MiB regressions.
Builder сообщил прежние duplicate dependency references, ad-hoc signing `identityName=-`
и skipped notarization; это не подтверждает R02.

После focused/repeats/full прогона production/tests не менялись. Manifest
`repair5-tested-code-hashes.txt` фиксирует 153 source/test files. Финальная сверка hashes,
HEAD/index/dependencies, immutable docs09 и сохранности пользовательских hunks —
`repair5-final-check.log`. Actual diff, включая untracked files, —
`repair5-actual-working-tree.diff`; status — `repair5-final-status.txt`.
Размер и SHA-256 diff/log/manifest записаны в check log и `repair5-handoff.md`.
Относительно REPAIR4 изменены только completion scanner, два unit-файла, новый E2E-файл
и этот отчёт; README/CHANGELOG и остальные предыдущие изменения сохранены.
Новые independent reviewer/tester/goal решения ещё не получены; этот handoff не является
объявлением выполнения всего baseline.

## Внешние обязательства и handoff

| ID | Статус | Evidence / следующий шаг |
| --- | --- | --- |
| R01 | **BLOCKED** | Нет ручных installation/file/conflict/offline/native-menu протоколов macOS, Windows, Linux. Electron E2E и Xvfb probe ими не являются. |
| R02 | **BLOCKED** | Initial `security find-identity -v -p codesigning`: `0 valid identities found`. REPAIR1 package использует ad-hoc signature, notarization пропущена; нет Developer ID/notarization/stapling и Authenticode реальных артефактов/checksums после подписи. |
| G1 | **REWORK до повторной проверки** | Goal-verifier должен сверить неизменный baseline с REPAIR5 actual diff, новыми probes и platform gaps, а не вывести PASS из количества тестов. |
| G2 | **Не переопределён** | Отдельное решение независимого goal-verifier; R01/R02 остаются BLOCKED. Definitions gates не подменяются implementation report. |

Orchestrator: передать actual working-tree diff **включая untracked files**, baseline,
этот отчёт и логи **обоим independent reviewer/tester**, затем goal-verifier с их заключениями.
REPAIR4 PASS не подменяет новые решения. N05 associations поддерживаемых поставок,
N16 exact user DE/X11/Wayland/chord, Windows clipboard execution, R01 human smoke и R02
реальные signatures остаются явно непроверенными; дополнительные research/code work не выполнялись.
Текущий repair budget: **5/5**, не сбрасывается. После проверки этого цикла, если goal
не **ACCEPTED**, orchestrator должен остановиться с **limit / NOT COMPLETE**, без шестого repair.
Решение goal-verifier этим отчётом не присваивается. Implementation tools не предоставляют
отправку сообщений этим ролям; передача остаётся шагом orchestrator.
