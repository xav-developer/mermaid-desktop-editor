# Доработки: границы реализации и проверка

> PNG впоследствии удалён по `11-remove-png-plan/README.md` (2026-11-13). Прежние результаты PNG-проверок сохранены как история и не подтверждают SVG-only/shutdown изменения.

Исходный план: `07-improvements/README.md` (не изменён). Исторический отчёт предыдущего этапа;
итог независимой проверки после repair4 приведён в конце. Новые результаты docs09 здесь не учитываются.

## Сохранность данных

- Save подтверждает отправленный снимок. Pending I/O не заменяет dirty state; новые правки остаются dirty.
- Save/Save As/Close выполняются последовательно по docId; Save As резервирует canonical target между документами. Привязка пути меняется после успешной записи.
- Keep разрешает запись относительно показанных hash/mtime, не unconditional force. Проверка и rename **не являются filesystem CAS**: внешний процесс всё ещё может изменить файл в коротком промежутке между проверкой и записью.
- Recovery: idle 1,5 с, неподвижный deadline 10 с, сериализация write/drop, уникальный temp, sync файла, rename. Нет обещания сохранения при произвольном отказе питания/носителя. При превышении 5 MiB UTF-8 последняя копия остаётся; статус ошибки не исчезает самопроизвольно.
- Restore удаляет исходную копию только после успешной записи новой. Reload при конфликте не уничтожает локальный текст после ошибки recovery.

## Форматы и рабочее место

`.md` хранится целиком. Редактор показывает только выбранный Mermaid-блок; scanner пропускает содержимое других fences. Bytes снаружи выбранного тела, BOM и mixed EOL сохраняются. Добавления блоков, Markdown editor и конвертации форматов нет.

Session содержит пути, cursor/editor scroll и preview `{mode: fit|manual, zoom, x, y}` каждого файла. Значения проверяются на конечность/диапазоны. В `fit` положение вычисляется под текущее окно. Undo и SVG не сериализуются. Закрытие окна сохраняет session до удаления вкладок, отмена продолжает работу.

Rename ищется только в родительском каталоге по уникальной dev/ino identity. Hard links и перемещения вне каталога требуют явного выбора файла. Совпадение текста не доказывает rename.

UI ru/en переключается через «Вид → Язык». Код, имена пользовательских файлов, содержимое документов и upstream Mermaid diagnostics не переводятся. Native OS chrome (системные кнопки и оформление file picker) следует языку ОС.

## Подписанные сборки

Локальные `dist:*` сохраняют прежний unsigned/ad-hoc режим. Для подписанных сборок:

```sh
npm run dist:mac:signed
npm run dist:win:signed
```

macOS требует `CSC_LINK`, `CSC_KEY_PASSWORD`, `CSC_NAME` (имя/qualifier **без** префикса `Developer ID Application:`, как требует установленный electron-builder 26.18), `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`. Тип Developer ID проверяется у фактического артефакта, не доказывается строкой qualifier. Windows требует `CSC_LINK`, `CSC_KEY_PASSWORD` (в Actions используются `WIN_CSC_LINK` и `WIN_CSC_KEY_PASSWORD`). Preflight выводит только названия отсутствующих переменных, не значения. Секреты в репозиторий не помещаются.

Signed-профиль принудительно включает signing и hardened runtime/notarization, заменяет ad-hoc identity и `signAndEditExecutable: false`. macOS проверяет подпись и Gatekeeper содержимого DMG, notarization/stapling контейнера. Windows извлекает portable и проверяет Authenticode/timestamp wrapper и внутреннего EXE. Checksums вычисляются после подписи. Release workflow получает только прошедшие эти проверки артефакты; локально публикация не выполняется.

## Внешние условия

| Проверка | Статус | Что требуется |
| --- | --- | --- |
| Ручной smoke macOS, Windows, Linux | BLOCKED | Подтверждение человеком по §16.5 спецификации на всех трёх ОС; headless CI недостаточно |
| Реальные Developer ID / Authenticode артефакты | BLOCKED | Сертификаты, credentials, соответствующие signing hosts; успешный запуск проверяемого pipeline |
| Independent code review/tests/goal verification | Ожидается | Отдельные роли после implementation; этот документ не заменяет их решения |

README.md и CHANGELOG.md с исходными пользовательскими изменениями оставлены нетронутыми. Их исторические ограничения MVP не следует использовать как подтверждение текущей приёмки.

## Матрица передачи A1–A19

Критерии ниже сохранены как acceptance baseline. «Локально проверено» означает проверки implementation agent, а не независимую приёмку и не гарантию отсутствия дефектов. Пути тестов приведены относительно `tests/`.

| ID | Acceptance baseline | Доказательства / статус |
| --- | --- | --- |
| A1 | Save подтверждает отправленный снимок, более новые правки остаются dirty. | `unit/documentStore.spec.ts`: задержанный Save, dirty и сохранённый снимок |
| A2 | Непрерывный ввод не откладывает recovery бесконечно, deadline до 10 с при работоспособной среде. | `unit/documentStore.spec.ts`: непрерывный ввод с fake timers |
| A3 | Исходный recovery удаляется только после подтверждения новой надёжной копии. | `unit/documentStore.spec.ts`: успешная/неуспешная запись; `e2e/recovery.spec.ts`: повторный crash |
| A4 | Быстрое переключение вкладок не оставляет незавершённый preview. | `unit/mermaidScheduling.spec.ts`: debounce/inflight A-B-A; `e2e/improvements.spec.ts` |
| A5 | Save/Save As/Close согласованы по документу и итоговому пути. | `unit/documentStore.spec.ts`, `unit/docHandlers.spec.ts`: очереди, конфликт целей, открытие зарезервированной цели; `e2e/lifecycle.spec.ts` |
| A6 | Разрешение перезаписи относится к показанной версии диска, новое изменение вызывает конфликт. | `unit/docHandlers.spec.ts`: D1 → D2 после Keep и после подтверждения Save As |
| A7 | Ошибки recovery видимы, лимит единый в UTF-8 bytes, последняя копия не теряется при превышении. | `unit/documentStore.spec.ts`, `unit/improvements.spec.ts`: ошибки, кириллица и сохранение предыдущей копии |
| A8 | Закрытие удаляет editor/undo/scroll/render caches. | `e2e/improvements.spec.ts`: проверка размеров caches после закрытия |
| A9 | Tabs Arrow/Home/End и focus, keyboard splitter и double-click 50/50. | `e2e/improvements.spec.ts`: клавиатура, focus и сброс splitter |
| A10 | Успешный PNG export сохраняет выбранные scale/background. | `e2e/export.spec.ts`: PNG dimensions/alpha, settings.json, повторное открытие и отмена |
| A11 | LICENSE входит в поставку, документация abnf/PNG/приёмки актуальна, ручной smoke трёх ОС подтверждён либо явно BLOCKED. | `e2e/packaged.spec.ts`: LICENSE в `.app`; docs обновлены; ручной smoke **BLOCKED** |
| A12 | Безопасный diff локальной/дисковой версии с явным выбором. | `unit/improvements.spec.ts`: bounded diff, HTML как данные; `ConflictDialog.vue`: текстовая интерполяция; conflict E2E проверяют действия |
| A13 | После restart восстановлены cursor/scroll каждого файла, определено и реализовано состояние preview. | Исходный `e2e/improvements.spec.ts` проверял только один файл и `scroll > 0`, а не точность нескольких файлов. Repair-проверка двух файлов с точными cursor/scroll и preview добавлена в `e2e/repairs.spec.ts`; её фактический результат фиксируется ниже. |
| A14 | .md с выбором Mermaid-блока и сохранением остальных bytes документа. | `unit/improvements.spec.ts`: scanner/BOM/mixed EOL и watcher format; `unit/docHandlers.spec.ts`: canonical target format; `e2e/improvements.spec.ts`: выбор блока и сохранение |
| A15 | Completion учитывает тип и позицию, не общий список везде. | `unit/improvements.spec.ts`: заголовок, направление, тип, строки, комментарии, frontmatter |
| A16 | Достоверные rename/move сохраняют связь, неоднозначность даёт выбор файла. | `unit/improvements.spec.ts`: dev/ino, hard links, замена; `e2e/improvements.spec.ts`: rename, локальные правки и Undo; вне каталога — ручной выбор |
| A17 | ru/en словари и переключение, все application-owned UI/menu/dialog/error строки; содержимое пользователя не переводится. | Typed dictionary, CodeMirror phrases, native menu/dialog wiring; `unit/improvements.spec.ts`, `e2e/improvements.spec.ts`: словари, UI и меню; нужна независимая проверка полноты |
| A18 | Настроены macOS signing/notarization и Windows signing с проверкой результата; фактические signed artifacts подтверждены либо явно BLOCKED. | `unit/signing.spec.ts`, preflight, scripts/workflows; реальные signed artifacts **BLOCKED** |
| A19 | Регрессионные tests 1–7 (задержанная запись, непрерывный ввод, повторный crash, переключение, повторный внешний конфликт); independent code review/tests и goal verification; preserve пользовательских README.md/CHANGELOG.md и существующего untracked плана; без unrelated refactoring, git commit/push/reset/checkout/clean/rebase. | Регрессии добавлены; SHA-256 исходных файлов совпадают; git history/state commands и публикация не выполнялись. Independent review/tests/goal verification **ожидаются** |

## Проверки implementation agent

Baseline: `npm run typecheck && npm run lint && npm run test:unit; npm run format:check` — успешно, 51/51 unit.

Промежуточные failures не скрывались: исправлены ошибки типов/линтера и ожидание старого запрета `.md`; первый полный E2E дал 36/39 (watcher ready race, восстановление editor scroll, displayPath при rename). Следующий полный прогон дал 75/75 unit и 38/39 E2E: новая PNG-проверка читала `settings.json` до debounce-записи. Проверка теперь повторяет чтение при `ENOENT`, но не игнорирует другие ошибки и по-прежнему проверяет точные сохранённые значения. Focused запуск `npx vitest run tests/unit/docHandlers.spec.ts tests/unit/improvements.spec.ts && npx playwright test tests/e2e/export.spec.ts` — 15/15 unit, 3/3 E2E.

Signing preflight (`node scripts/signing-preflight.mjs mac` и `node scripts/signing-preflight.mjs win`) отклоняет сборку без обязательных credentials. `security find-identity -v -p codesigning` — `0 valid identities found`. Это проверка отказа, не доказательство подписи. PowerShell verification и signed pipeline в текущей среде не запускались.

Полный прогон до независимой проверки и repair cycle 1 (2026-11-11, macOS arm64):

```sh
npm run typecheck && npm run lint && npm run format:check && npm run test:unit && npm run build && npx electron-builder --dir --publish never -c.electronDist=node_modules/electron/dist && npx playwright test
```

Результат: exit 0; typecheck/lint/format/build прошли, **78/78 unit**, **39/39 E2E**. E2E включают packaged test с LICENSE, security matrix, export, recovery и restart. Собрана `release/mac-arm64/Mermaid Desktop Editor.app` с локальной ad-hoc подписью. Builder сообщил duplicate dependency references и ожидаемый пропуск notarization; Developer ID это не подтверждает. Между этим прогоном и первой независимой проверкой изменялась только документация; последующие исправления описаны ниже.

Дополнительные проверки: `node --check scripts/signing-preflight.mjs`, `node --check scripts/verify-mac-signing.mjs`, `node --check electron-builder.signed.cjs`, `git diff --check`; контроль SHA-256 README.md/CHANGELOG.md/исходного плана — успешно. Итоговый diff просмотрен; публикация и изменение git history не выполнялись.

Передача reviewer/tester/goal-verifier: использовать неизменённые критерии A1–A19 выше, независимо повторить проверки и оценить ограничения. Этот отчёт не является их заключением.

## Repair cycle 1: независимая проверка

Reviewer/tester: **NEEDS_CHANGES**, goal verifier: **REWORK**. Их проверки выявили потерю новых вкладок при quit/session flush, заблокированные вкладки после ошибки close, рассогласование Markdown/editor при fence и normalization, потерю per-block Undo, неточное восстановление scroll, несовместимый signing qualifier, необработанную ошибку удаления recovery, пропущенное повторное появление файла и race runtime-языка. Предыдущие 78 unit / 39 E2E эти сценарии не доказывали.

Критерии A1–A19 и исходный план неизменны. Targeted corrections и новые regression tests проходят отдельные focused/full checks; результаты записываются только после исполнения. Ручной smoke трёх ОС и реальные signed artifacts остаются **BLOCKED**. После repair нужны повторные независимые reviewer, tester и goal verifier.

| Замечание | Targeted correction | Regression evidence |
| --- | --- | --- |
| 1 / A5 | closeAll закрывает только подтверждённый набор; после session flush и каждого close проверяет новые/ожидающие открытия и отменяет quit | Unit create/open/pending open; actual Electron quit с задержанным rename settings.json и вводом нового dirty текста |
| 2 / A5 | finally разблокирует оставшиеся вкладки и возобновляет recovery; close failure возвращает false и видимую ошибку | Unit двух вкладок; actual quit с отказом recovery drop, последующие edit/Save второй вкладки |
| 3 / A14 | Transaction filter отклоняет fence до изменения CodeMirror, показывает alert; принятого, но скрытого от model текста нет | Реальный editor/store/recovery/disk и Close с отменой, затем Save/Close |
| 4 / A14 | Нормализованный model source хранится отдельно от EditorState; локальный structural newline не пересоздаёт state. Caches раздельны по блоку, external revision инвалидирует историю | Реальный ввод f/l и cursor, Undo после вставки без EOL, block 0→1→0, Undo обоих блоков, invalidation после внешней записи |
| 5 / A13 | Restore ждёт fonts/layout и стабилизации CodeMirror; промежуточные scroll/cursor не записываются в session | Два файла: 4,5 и 300 CSS px, точные cursor, manual zoom/pan, restart и повторные переключения; scroll tolerance ≤1 CSS px для device-pixel округления |
| 6 / A18 | Qualifier без префикса типа; ad-hoc и prefixed name отклоняются. Проверка реального Developer ID артефакта сохранена | Положительный вызов настоящего `findIdentity` из установленного app-builder-lib с синтетическим списком identities; сертификаты/подпись этим не имитируются |
| 7 / A7 | Отказ удаления исходного recovery сохраняет обе копии, возвращает вкладку с recoveryDropFailed; discard dialog также обрабатывает отказ. Успешно восстановленная запись убирается из предложений диалога даже при отказе drop, чтобы не создавать дубликаты повторным restore | Unit отклонённого drop; actual crash/restore с отказом fs.rm проверяет обе копии, alert, закрытие диалога, отсутствие pageerror и последующий edit/Save |
| 8 / A16 | Missing→present обрабатывается отдельно от hash suppression; собственный подтверждённый Save сбрасывает missing | Реальный filesystem: delete/recreate тех же bytes даёт appeared, atomic Save не даёт внешнего события |
| 9 / A17 | Runtime-язык отправляется немедленно; Main обновляет menu/language до следующего dialog IPC. Disk settings остаются debounce | Unit синхронной отправки; native Open/Save/Close options после подряд отправленных language/menu commands без ожидания меню |
| 10 / A11 | Устаревший D-6 в analysis явно заменён capturePage; исправлено завышенное описание предыдущего session test | Документация; ручной smoke и signed artifacts по-прежнему BLOCKED |

Focused результаты:

- `npm run typecheck && npx vitest run tests/unit/documentStore.spec.ts tests/unit/improvements.spec.ts tests/unit/signing.spec.ts tests/unit/settingsStore.spec.ts` — exit 0, 39/39 unit на момент запуска (до добавления отдельного locale unit).
- Первый E2E typecheck остановился на несовместимых overload сигнатурах native dialog stubs; исправлены signatures, production types не ослаблялись.
- `npm run typecheck && npm run lint && npm run build && npx playwright test tests/e2e/repairs.spec.ts tests/e2e/improvements.spec.ts` — static/build прошли; 6 passed / 4 failed: dynamic import в Electron evaluate, ожидаемая позиция Home на строке с отступом, placeholder пустого editor. Исправлен test harness, проверки содержимого/dirty/disk сохранены.
- `npm run typecheck && npx playwright test tests/e2e/repairs.spec.ts` — exit 0, **7/7 E2E**, включая оба actual quit, точное восстановление двух файлов и native locale.
- Первый полный repair-прогон: static/build/package прошли, **86/86 unit**, **45 passed / 1 failed E2E**. Ошибка в подготовке scroll probe до restart: ещё не завершённый CodeMirror scrollIntoView от клавиатурного перемещения cursor перезаписал установленный тестом offset. Теперь перед установкой точного offset ожидается завершение layout; assertions и допуск 1 px не изменены. `npx playwright test tests/e2e/repairs.spec.ts --grep 'два файла' --repeat-each=3` — **3/3**, exit 0.
- После уточнения поведения recovery dialog: `npm run typecheck && npm run lint && npm run build && npx playwright test tests/e2e/repairs.spec.ts` — exit 0, **8/8 E2E**. Включён actual crash/restore с отказом удаления исходного recovery, сохранением обеих копий и последующим Save.

### Заключительный полный прогон repair cycle 1

```sh
npm run typecheck && npm run lint && npm run format:check && npm run test:unit && npm run build && npx electron-builder --dir --publish never -c.electronDist=node_modules/electron/dist && npx playwright test
```

2026-11-11, macOS arm64: **exit 0**, typecheck/lint/format/build/package прошли, **86/86 unit**, **47/47 E2E**, включая packaged LICENSE, все 8 repair-сценариев, security, recovery и performance. Сборка локальная ad-hoc, notarization ожидаемо пропущена; предупреждение builder о duplicate dependency references осталось. Реальные Developer ID/Authenticode артефакты не созданы.

Итоговый diff просмотрен. `node --check scripts/signing-preflight.mjs`, `node --check scripts/verify-mac-signing.mjs`, `node --check electron-builder.signed.cjs`, `git diff --check` — успешно. SHA-256 исходных README.md, CHANGELOG.md и docs/07-improvements/README.md совпадают. Между этим прогоном и следующей независимой проверкой обновлён только данный evidence-документ; repair cycle 2 описан ниже.

Передача orchestrator: повторно запустить **оба independent reviewer/tester**, затем **goal verifier** по неизменённому baseline A1–A19. Локальные результаты implementation agent не отменяют предыдущий REWORK и не заменяют их повторное заключение. Ручной smoke macOS/Windows/Linux и фактические signed artifacts остаются **BLOCKED**.

## Repair cycle 2

По переданным orchestrator результатам: reviewer — **PASS** без blockers/majors, tester — **NEEDS_CHANGES**, goal verifier — **REWORK**. Все предыдущие majors подтверждены исправленными. Независимый полный прогон tester дал 86 unit / 47 E2E и успешные static/package checks, но отдельный hidden-editor probe выявил потерю scroll. Исходный план и baseline A1–A19 не изменены.

| Замечание | Targeted correction | Regression evidence |
| --- | --- | --- |
| A13: hidden editor scroll | App захватывает последнее видимое состояние синхронно до v-show. EditorPane не сохраняет hidden/zero-size DOM и не вычисляет по нему scroll bounds; ResizeObserver возобновляет отложенный restore при измеримом layout | Actual mouse wheel: два файла, 480/320 CSS px, hide, переключения файлов, quit, проверка settings.json, restart still-hidden, переключения и show; точность ≤1 CSS px |
| A13/A14: устаревший blockIndex | External reload сбрасывает selectedBlock и view.blockIndex вместе; openPath ограничивает сохранённый index фактическим количеством Mermaid-блоков | Четыре unit cases; два E2E удаления выбранного второго блока при работающем/остановленном приложении, restart, редактирование первого блока и Save с сохранением surrounding mixed-EOL bytes |
| Dismiss application errors | errorDismissed проверяется до application error; изменение документа, сообщения или pending сбрасывает dismissal | Actual Save с EACCES/ENOSPC: скрытие панели, повтор той же ошибки и появление новой ошибки |

Production changes этого цикла ограничены `EditorPane.vue`, `App.vue`, `documentStore.ts`; regression tests — `tests/unit/documentStore.spec.ts` и `tests/e2e/repairs.spec.ts`.

### Focused checks

```sh
npm run typecheck && npm run lint && npx vitest run tests/unit/documentStore.spec.ts && npm run build && npx playwright test tests/e2e/repairs.spec.ts tests/e2e/improvements.spec.ts
```

2026-11-11, macOS arm64: **exit 0**, typecheck/lint/build прошли, **26/26 unit**, **16/16 E2E**. Проверены четыре новых E2E и предыдущие targeted regressions; failures в этом focused прогоне не было.

### Полный прогон cycle 2

Получено уведомление завершения `sh_1cb3f5eb2001jQ7LboJN14xw6s` для команды:

```sh
npm run typecheck && npm run lint && npm run format:check && npm run test:unit && npm run build && npx electron-builder --dir --publish never -c.electronDist=node_modules/electron/dist && npx playwright test
```

2026-11-11, macOS arm64: успешно, **90/90 unit**, **51/51 E2E**, typecheck/lint/format/build/package прошли. На момент получения уведомления независимая проверка уже шла, поэтому по указанию orchestrator файлы не изменялись; этот результат внесён в документ при cycle 3. Сборка ad-hoc, notarization пропущена; builder сообщил duplicate dependency references. Ручной smoke трёх ОС и реальные signed artifacts остаются **BLOCKED**.

## Repair cycle 3

Входные результаты independent reviewer/tester — **NEEDS_CHANGES**, goal verifier — **REWORK**. По переданному evidence предыдущие исправления hidden scroll 480/320, blockIndex/restart/edit и повторных Save errors подтверждены независимой проверкой; полный прогон 90 unit / 51 E2E/static/package прошёл. Дополнительные probes выявили потерю hidden Undo/Redo history и невидимые повторные Close/rebind errors. Исходный goal, `07-improvements/README.md` и acceptance baseline A1–A19 неизменны.

### Targeted corrections

- **F1, EditorPane.vue:** захват EditorState/source/revision отделён от чтения DOM scroll. При hidden/unmeasurable layout и незавершённом restore сохраняется последнее достоверное scroll, но история берётся из текущего EditorState. При show того же документа/блока уже установленный state не заменяется через setState. Сериализация Undo между запусками не добавлялась.
- **F2, documentStore.ts/App.vue:** каждое появление application error увеличивает `errorRevision`; Dismiss сбрасывается по этой revision, а не по `pending`. Одинаковые ошибки Close, quit, rebind и Save снова видимы. Очереди, закрытие, recovery и validation не изменены.
- **Tests:** пять новых E2E в `repairs.spec.ts`: `.mmd`/`.md` native menu Undo→show→Redo и hidden Undo→switch→return→hidden Redo→show, точность scroll ≤1 CSS px и Save; повторные Close/quit с EACCES recovery drop; manual rebind несовместимого `.md` вместо пропавшего `.mmd`. Три unit cases проверяют повторную публикацию ошибки и доступность вкладки без изменения pending.

### Фактические проверки

1. До production corrections: `npm run typecheck && npx playwright test tests/e2e/repairs.spec.ts --grep 'hidden history|повторный'` — typecheck PASS, **1 passed / 5 failed**, exit 1. Все пять новых E2E воспроизвели заявленные дефекты: Redo оставлял BEFORE в обоих форматах, повторные Close/quit/rebind не показывали панель. Дополнительно выбранный фильтром прежний restore test прошёл.
2. Первый focused после corrections: `npm run typecheck && npm run lint && npx vitest run tests/unit/documentStore.spec.ts && npm run build && npx playwright test tests/e2e/repairs.spec.ts tests/e2e/improvements.spec.ts` — static/build PASS, **29/29 unit**, **19 passed / 2 failed E2E**, exit 1. Полный model content после Redo уже совпадал; новый DOM assertion не учитывал виртуализацию CodeMirror, показывавшего конец файла. Test harness теперь прокручивает к проверяемой строке перед чтением DOM; проверки model content, disk и точного scroll не ослаблены.
3. `npm run typecheck && npm run lint && npx vitest run tests/unit/documentStore.spec.ts && npx playwright test tests/e2e/repairs.spec.ts tests/e2e/improvements.spec.ts` — **exit 0**, **29/29 unit**, **21/21 E2E**. Production build использован из предыдущей команды без последующих изменений production code.
4. Заключительная полная цепочка:

```sh
npm run typecheck && npm run lint && npm run format:check && npm run test:unit && npm run build && npx electron-builder --dir --publish never -c.electronDist=node_modules/electron/dist && npx playwright test
```

2026-11-11, macOS arm64: **exit 0**, **93/93 unit**, **56/56 E2E**, typecheck/lint/format/build/package PASS. Включены все прежние regressions, пять новых E2E, packaged LICENSE, security, recovery и performance. Builder по-прежнему сообщает duplicate dependency references; локальная подпись ad-hoc и пропущенная notarization не подтверждают Developer ID.

Production diff относительно начала cycle 3 просмотрен: только `EditorPane.vue`, `documentStore.ts`, `App.vue`; tests — `documentStore.spec.ts`, `repairs.spec.ts`. Между этим полным прогоном и следующей независимой проверкой обновлён только этот evidence-документ; cycle 4 описан ниже. Независимую приёмку локальные результаты не заменяют: orchestrator должен повторно запустить **оба independent reviewer/tester**, затем **goal verifier**. Ручной smoke macOS/Windows/Linux и реальные signed artifacts остаются **BLOCKED**.

`npm run format:check`, `git diff --check` и `shasum -a 256 -c /private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/mmd-implementation.zttrcS/user.sha256` после обновления evidence — успешно: README.md, CHANGELOG.md и docs/07-improvements/README.md совпадают с исходными SHA-256. Git mutations и публикация не выполнялись.

## Repair cycle 4/5

Входные результаты по сообщению orchestrator: reviewer — **PASS** с замечанием о cursor, tester — **NEEDS_CHANGES**, goal verifier — **REWORK** по A13. Предыдущие hidden history и repeated operational errors независимо подтверждены исправленными. Независимая полная цепочка 93 unit / 56 E2E/static/build/package и 13 дополнительных probes прошли; два hidden-cursor probes для `.mmd`/`.md` не прошли, два контроля с show перед Quit прошли. Goal, `07-improvements/README.md` и baseline A1–A19 неизменны.

### Единственное production correction

`EditorPane.vue`: cursor синхронизируется из текущего EditorState независимо от видимости и ожидания layout. Захват перед Quit/переключением также сохраняет cursor. Проверяются docId, selectedBlock и editorRevision; во время синхронной установки state/selection публикация подавлена, после неё публикуется окончательная selection. Guards измеримости для DOM scroll, отложенный scroll restore и история Undo сохранены. Сериализация Undo между запусками не добавлена.

В `tests/e2e/repairs.spec.ts` добавлены четыре actual Electron E2E: `.mmd`/`.md` × inline/multiline. Через клавиатуру выполняются вставки XYZ в 3:9 и 20 переводов строк в 6:2, затем native menu hide/Undo и Quit **без show**. Multiline-вариант также переключает скрытые вкладки; Markdown использует второй блок. Проверяются settings.json, отдельный cursor второго документа, blockIndex, restart still-hidden, show с точным cursor и scroll 480±1 CSS px. Ввод маркера без перемещения cursor после restart доказывает фактическую selection; Save проверяет полный текст, включая неизменённый первый блок и mixed EOL Markdown.

### Фактические проверки

1. `npm run typecheck && npx playwright test tests/e2e/repairs.spec.ts --grep 'hidden cursor'` до correction — typecheck PASS, **4 failed**, exit 1: три сценария воспроизвели stale cursor, один остановился на неоднозначном locator (`cursor.mmd` совпадал также с `other-cursor.mmd`). Locator уточнён началом имени, assertions не изменены.
2. `npx playwright test tests/e2e/repairs.spec.ts --grep 'hidden cursor'` до production correction — **4 failed**, exit 1: оба inline сохраняли 3:12 вместо 3:9, оба multiline — 26:1 вместо 6:2.
3. `npm run typecheck && npm run lint && npm run build && npx playwright test tests/e2e/repairs.spec.ts tests/e2e/improvements.spec.ts` после correction — **exit 0**, static/build PASS, **25/25 E2E**. Включены предыдущие hidden history, exact scroll, blockIndex и repeated error regressions.
4. Заключительная полная цепочка:

```sh
npm run typecheck && npm run lint && npm run format:check && npm run test:unit && npm run build && npx electron-builder --dir --publish never -c.electronDist=node_modules/electron/dist && npx playwright test
```

2026-11-11, macOS arm64: **exit 0**, **93/93 unit**, **60/60 E2E**, typecheck/lint/format/build/package PASS. Builder сообщил duplicate dependency references; подпись локальная ad-hoc, notarization пропущена. Это не подтверждение Developer ID/Authenticode.

Diff относительно начала cycle 4 просмотрен: production — только `EditorPane.vue`, tests — только `repairs.spec.ts`; после полного прогона обновлён только этот evidence-документ. Ручной smoke трёх ОС и реальные signed artifacts остаются **BLOCKED**. Следующий шаг orchestrator — повторная проверка **обоих independent reviewer/tester**, затем **goal verifier**; локальные результаты не являются ACCEPTED.

## Историческое заключение после repair4

По переданному orchestrator evidence: independent reviewer **PASS**, independent tester
**PASS**, 93 unit / 60 E2E; goal verifier **BLOCKED** только по ручному smoke трёх ОС
и реальным Developer ID/notarization/Authenticode артефактам. Формулировки «ожидается»
выше относятся к моменту соответствующего прогона, а не к этому итоговому состоянию.
Это историческая запись, не новый запуск тестов. README/CHANGELOG адресно обновлены
в следующем этапе с сохранением исходных пользовательских удалений.
