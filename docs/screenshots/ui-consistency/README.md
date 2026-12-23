# Визуальные evidence плана 17

Настоящие Electron окна на macOS arm64, не макеты и не старый release.
`before` — сохранённый build исходного HEAD `2ec17e2`; `after` — изменённые
исходники **Repair 0**. Repair 1/2 меняют backend recovery/export guards и tests;
повторного capture не было. В каждой папке 33 PNG и два JSON с DOM geometry.
Подробный разбор и ограничения — [отчёт](../../18-ui-consistency-verification/README.md).

Repair 3 меняет `explorerStore` и поэтому требует нового capture:
[`repair3/after/`](repair3/after/) — отдельная серия того же набора из 33 PNG
и двух JSON, связанная с source build Repair 3. Старые 66 PNG не перезаписаны.

Repair 4 меняет только Main `FileWatcher`: повторного capture нет. Все 99 PNG
сохранены; renderer/preload/shared source и renderer/preload build сверяются
побайтово с Repair 3. `testedBuildManifest` отдельно фиксирует новую сборку Main,
`currentCaptureManifest` остаётся `repair3/capture-manifest.txt`.

Одинаковые имена обозначают одинаковые настройки до/после:

- `transition-{1280|720}-z{1|1.5}-{0-before|1|0-after}`:
  0→1→0 вкладок, ru/light, четыре комбинации окна/zoom.
- `{light|dark}-{ru|en}-tree-focused`: 1280×800, zoom 1,
  selected tree, пустые папки, ошибка чтения и retry.
- `{light|dark}-{ru|en}-button-focus-visible` и `button-hover`:
  header actions в настоящем UI.
- `{light|dark}-{ru|en}-720-z1.5-min`: минимальное окно,
  проводник 140 CSS px, preview 161 CSS px.
- `light-ru-empty-root`: empty state и disabled branch actions.
- `empty-and-unsupported-folders`: раскрытые пустая и unsupported-only папки.
- `narrow-Home-Enter`, `narrow-End-Enter`, `narrow-End-End`:
  preview 161 / 111 / 29,104 CSS px; последний случай требует обеих осей
  прокрутки toolbar. Имена соответствуют клавишам explorer separator / splitter.

Размеры окна указаны в native points, JSON geometry — в CSS px. PNG сняты
через `BrowserWindow.capturePage()` с текущим scale factor экрана; их размер
не следует принимать за CSS viewport. `measurements.json` содержит реальные
window/content sizes, zoom, темы, language, geometry, computed styles, focus,
disabled и loading state. Независимые loading transitions завершены до замера
0→1→0. `narrow-measurements.json` фиксирует фактические размеры узких панелей.

`source.json` связывает HEAD, production/test source и build/evidence SHA-256.
`before`/`after` сохраняют identity capture build Repair 0; `testedBuild` —
новый source build последнего repair. Исходный capture manifest и identity
Repair 1 (`repair2/source-repair1.txt`) сохранены отдельно.
Старый aggregate `after` включал `.DS_Store` (103 файла); новый build hash
исключает этот служебный файл явно. Renderer source Repair 1/2 совпадал с
историческим capture manifest. Для Repair 3 `currentCaptureManifest` указывает
на новый `repair3/capture-manifest.txt`: production source, build и новые
PNG/measurements связаны SHA-256. Исторические `before`/`after` сохраняются отдельно.
Все screenshots сохранены без ретуши. Название «Без имени-6» остаётся русским
при смене языка: это уже созданный документ, не непереведённый UI label.
JSON отформатированы Prettier без изменения измеренных значений.
В `checks/` сохранены переносимые `.txt` копии 14 логов, включая первый неуспешный full E2E
и отдельное исследование intermittent watcher timeout; их классификация
приведена в отчёте, а не определяется именем файла.
`repair1/` содержит red/green regressions, итоговые проверки, независимые findings,
все логи ограниченной baseline/current matrix и положительные Save As traces.
Расширение `.txt` сохраняет raw evidence вне глобального ignore `*.log`;
исходные локальные `.log` не удалялись.
`repair2/` содержит canonical export alias regressions, red/green/final logs
и исходный goal-verifier report. Эти backend-правки не меняют capture provenance.
`repair3/` содержит исходные red и новые green traces, preproduction evidence,
sampler/cleanup regressions и логи self-verification. Переносимый
`repair3/verify-evidence.mjs.txt` проверяет новую capture association и сохранность
исторических evidence; прежний verifier предназначен для byte-identical UI Repair 1/2.
`repair4/` содержит independent failed probe Repair 3, новые red/green regressions
metadata coherence и повтор того же external probe. Актуальный verifier —
`repair4/verify-evidence.mjs.txt`; прежние scripts/logs сохранены как исторические.
`repair5/` — последний test-only refinement: independent unit failure Repair 4,
scout counterexamples и controlled conversion pair с actual-close counterfactual.
Production и build Repair 4 не меняются; новых captures нет. Актуальный verifier —
`repair5/verify-evidence.mjs.txt`, прежние версии и все 99 PNG сохранены.

В крайних размерах часть toolbar видна только после локальной прокрутки.
Положительная высота viewport, отсутствие пересечений кнопок, keyboard activation
всех пяти действий и pointer click Fit проверены в `uiConsistency.spec.ts`.
Скриншоты сами по себе эти свойства не доказывают.

Исторические `*.txt` evidence сохраняют исходные пути к документам на момент снятия.
Актуальные пути к документам — `docs/NN-slug/README.md`; при сверке evidence
используйте эти снимки как исторические, а не как live-ссылки.
