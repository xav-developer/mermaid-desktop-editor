# Проводник: оформление и действия — evidence реализации

Дата: 2026-11-13. Этот отчёт фиксирует действия implementation owner,
а не независимое принятие.

## Исходная цель — verbatim

- «Функционально работает , но выглядит не очень , нативного проводника нет ?»
- «Давай стиль VS Code»
- «Двокное нажатие раскрывает папку либо открывает файл»

Execution spec — неизменённый `15-explorer-appearance-plan/README.md`.

## Исходное состояние и scope

Перед изменениями: HEAD `868e6a2e84c97c9fd948930511727d78598a3b7b`,
`git status --short` показывал только untracked docs15.
SHA-256 docs15:
`42d8c6264518e0762b74bd325720a567026c467c9cf0b15f0097eaeacb5ef814`.
Исторические docs13/14 и исходный docs15 не редактировались.

Production changes ограничены `FileExplorer.vue`, scoped explorer CSS в
`app.css` и двумя ru/en labels в `shared/i18n.ts`. Backend, store, IPC,
document lifecycle, dependencies, version и release-конфигурация не менялись.
Git state mutations, commit/tag/push/publication и запуск AppImage не выполнялись.

## Реализованные действия

| Цель | Click | Dblclick / Enter дерева |
| --- | --- | --- |
| Основная строка файла | Только selection/focus, без чтения и смены вкладки | Открытие или активация существующей вкладки |
| Основная строка папки | Только selection/focus | Одно переключение |
| Directory symlink | Selection | Без обхода |
| Chevron | Selection и одно переключение | Double pointer gesture также переключает один раз |
| Retry | Повторное чтение, coalescing pending операции сохранён | Не активирует строку; native Enter кнопки работает |

Имя, SVG и свободная основная область равнозначны. Отдельный detail не является
activation area. После repair 1 primary pointerdown на любом detail (loading,
error, empty, retry) удерживает его высоту до ухода указателя с самого detail,
pointer cancel либо keyboard navigation. Завершение read между clicks не
подставляет дочерний элемент под второй click. Chevron возвращает focus дереву
на обоих clicks, подавляя только повторный toggle. Таймера double click нет;
`detail=0` chevron сохранён.

Сохраняются keyboard navigation, active descendant, selection repair, canonical
active marker, pointer capture/keyboard resize, команды выбранной ветки,
dirty dedup, root/visibility/width и прежний lifecycle.

## Screenshots и воспроизведение

Реальная платформа: **macOS 27.2.1, build 26B131, arm64**;
Node 26.13.0, Electron 45.2.1, Playwright 1.64.1. Native Windows, Linux/Wayland
и Linux/Xvfb в этом этапе не проверялись.

До первого production edit выполнен `npm run build`, затем:

```sh
TMPDIR=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode \
  node docs/screenshots/explorer-appearance/capture.mjs baseline
```

Сохранены **8 baseline screenshots** в
[`screenshots/explorer-appearance/baseline/`](../screenshots/explorer-appearance/baseline/).
Одинаковая fixture: `workspace`, раскрытая/выбранная `diagrams`, активный
`architecture.mmd`, длинное Unicode-имя, directory link, ошибка/retry `unavailable`.
Ошибка вызвана контролируемым отказом Main filesystem read, не подменой DOM.
Theme/language изменяются штатными menu commands, файл открывается через Enter.

После реализации та же команда с аргументом `final` сохраняет **33 screenshots**
в [`screenshots/explorer-appearance/final/`](../screenshots/explorer-appearance/final/).
`measurements.json` каждой фазы содержит фактические native/content размеры,
viewport, zoom, ширину панели, geometry, focus, язык и тему; final также содержит
runtime color tokens и вычисленный contrast.

| Файлы final | Проверяемое состояние |
| --- | --- |
| `{light,dark}-{ru,en}-{tree,editor}.png` | Та же baseline fixture, оба языка и focus |
| `{light,dark}-hover.png` | Hover отдельной строки при сохранённом selection |
| `{light,dark}-{min,max}.png` | 140/480 CSS px в обычном окне |
| `{light,dark}-normal-zoom1.5.png` | Обычное окно, zoom 1.5 |
| `{light,dark}-720-zoom{1,1.5}-{min,max}.png` | Native окно 720×480, обе границы ширины |
| `empty-root.png`, `empty-folder.png` | Корень не выбран / пустая папка |
| `loading.png`, `partial-error.png` | Main read gate / частичный обход с ошибкой |
| `deep-unicode.png`, `deep-unicode-min.png` | 18 вложенных папок, файл с `aria-level=20`, capped guides |
| `1000-files.png` | Каталог из 1000 файлов, последний выбран |
| `unavailable-root.png`, `retry-restored.png` | Реальное удаление root и восстановление через retry |

При zoom 1 используется `page.screenshot({animations:'disabled', caret:'hide',
scale:'css'})`, кроме hover captures. При zoom 1.5 CDP screenshot в этой среде обрезал viewport;
заменён на настоящий `BrowserWindow.capturePage()` без rect. Такие PNG сохраняют
полную видимую страницу в native Retina resolution, не являются generated images.
Для hover также используется native capture, без сброса pointer state через CDP
device metrics; runtime `:hover` и фактическая background-заливка проверяются отдельно.
Метод записан в measurements. В 720×480 content составляет 720×448 DIP;
при zoom 1.5 CSS viewport — 480×298. Обычное окно — 1280×800,
content — 1280×768 DIP.

## Отдельный visual review

Выполнен просмотр реальных PNG, отдельно от behavioral assertions.
По сравнению с baseline устранены текстовые псевдоиконки, неоднородные кнопки
дерева и постоянно яркая рамка unfocused selection. Теперь папки open/closed,
файлы и ссылки используют единый stroke, текст и иконки стоят на ровной сетке.
Guides заканчиваются в indentation и не пересекают имена. Глубокое дерево
сохраняет место для иконки/имени, фактическая ARIA-глубина не ограничена.

Геометрия: main line 22 px, header 34 px, header buttons 24×24 px,
SVG 16×16 px, шаг guides 12 px. Все три header actions остаются внутри панели
включая ширину 140 px; заголовок сокращается, но не вытесняет действия.
Hover/selection/раскрытие не сдвигают имя (отдельная E2E-проверка bounding box).
Focused selection имеет accent marker, inactive selection — спокойный контрастный
боковой marker; активный файл обозначен отдельно. Ошибки, retry, пустое состояние
и progress читаются и не ограничиваются высотой обычной строки.

Минимальный contrast среди проверенных runtime backgrounds
(panel/hover/inactive/focused selection):

| Цвет | Light | Dark |
| --- | ---: | ---: |
| Основной текст | 11.04:1 | 8.64:1 |
| Вторичный текст / нейтральная иконка | 5.70:1 | 5.83:1 |
| Focus / active marker | 4.89:1 | 5.12:1 |
| Ошибка на панели | 5.97:1 | 7.93:1 |

Guides декоративные; disabled buttons не выдаются за enabled indicators.
На минимальном окне дерево прокручивается, header не обрезается. При максимальной
ширине проводника в 720×480 соседние editor/preview очень узкие; элементы toolbar
preview частично обрезаются прежним layout. Этот участок вне scope и не
перерабатывался; horizontal document overflow не возникает.

## Behavioral coverage

Реальные Electron click/dblclick используются во всех новых pointer regressions,
а не только `dispatchEvent('dblclick')`. Дополнительный native `.click()` проверяет
только отдельный контракт chevron `detail=0`.

| Сценарии §8 | Evidence в explorer.spec.ts |
| --- | --- |
| 1–7, 11–13 | Основная строка: имя/SVG/свободное место, Main read probe=0 при single click, dirty dedup, Enter/стрелки/Home/End, symlink |
| 8–9 | Chevron single/double gesture и native detail=0 |
| 10, 15 | Retry с задержанным и быстрым ответом, detail isolation, native Enter, focus; удаление выбранного файла |
| 14 | Прежние реальные lazy collapse и Main read barrier collapse/re-expand |
| Геометрия/resize | Новый geometry test, прежние width/hide-show/layout/restart и workspaceLayout |
| Сохраняемые guarantees | Прежние dedup/alias/dirty/root switch/Save As/shutdown assertions не ослаблены |

## Repair 0: команды, результаты и обнаруженные проблемы

Логи находятся в
`/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/`.

Промежуточные findings:

1. Первый focused run: **22 passed, 1 failed**. Новый retry probe перехватывал
   также `readdirp` watcher, поэтому ожидание ошибки попало в преждевременно
   закрытый gate. Probe ограничен чтением `DirectoryExplorer.list`; отдельный
   retry test прошёл. Логи `explorer-focused.log`, `explorer-retry.log`.
2. Следующий focused run: **23 passed, 1 failed**. До первого взаимодействия
   root fixture показал `busy` («Каталог меняется слишком быстро»), а не
   исторический `watcher UNKNOWN`. Отдельный повтор исходного dedup/root switch
   прошёл без изменения production filesystem logic. Причина единичного revision
   churn не установлена; автоматически считать его старым watcher defect нельзя.
   Evidence сохранён в `explorer-focused-failure-evidence/`,
   лог `explorer-focused-final.log`.
   Ещё один focused run (`explorer-focused-verified.log`) повторил timeout
   того же начального ожидания root: **23 passed, 1 failed**. Оба этих focused
   прогона выполнялись параллельно отдельному capture runner; это корреляция,
   не доказанная причина. В полном E2E-прогоне этот сценарий прошёл без retry.
   Последний отдельный focused run без capture runner: **24 passed**, 44.2 с.
3. Усиление нового retry test обнаружило click-through: исчезающий detail
   подставлял соседнюю строку под второй click. Исправлена локальная геометрия
   `retrySpace`; добавлены проверки selection соседних папок, pending read count,
   быстрого успешного retry и native Enter. Отдельный повтор: **1 passed**,
   `explorer-retry-space.log`; первоначальный дефект —
   `explorer-retry-clickthrough-evidence/`, `explorer-rerun.log`.
4. Capture runner сначала использовал неcanonical `/var` target вместо
   `/private/var` и неверное ожидаемое английское сообщение partial. Исправлены
   только fixture/ожидание. Production UI не подменялся.
5. Первый format check сообщил только два новых `measurements.json`; они
   отформатированы Prettier. Python Pillow отсутствует; image generation и
   установка зависимостей не использовались.

Финальные проверки:

| Команда | Результат | Лог |
| --- | --- | --- |
| `npm run build` | Успешно, включая node/web/E2E typecheck | `explorer-build-retry-space.log` |
| `npx playwright test tests/e2e/explorer.spec.ts tests/e2e/workspaceLayout.spec.ts tests/e2e/shutdown.spec.ts` | **24 passed**, 44.2 с | `explorer-focused-standalone.log` |
| `npm run lint` | Успешно | `explorer-lint-final.log` |
| `npm run format:check` | Успешно | `explorer-format-final.log` |
| `npm run typecheck` | Все три проекта успешно | `explorer-typecheck-final.log` |
| `npm run test:unit` | 26 файлов, 323 passed | `explorer-unit-final.log` |
| `MDE_PACKAGED_EXECUTABLE=… npm run test:e2e` | **161 passed**, 5.4 минуты, включая свежий packaged smoke; без skips | `explorer-full-e2e.log` |
| `git diff --check` | Без ошибок | Выполнено в рабочем дереве |

Последний screenshot runner завершился успешно: `explorer-capture-final-reviewed.log`.
Повторно просмотрены native hover PNG и root error/retry; вся матрица просмотрена
до и после соответствующих исправлений capture. После записи evidence повторены
`npm run lint`, `npm run format:check` и `git diff --check` — успешно.

Ограничения остаются явными: непроверенные платформы, узкий соседний preview toolbar,
два промежуточных timeout начального root listing с неустановленной причиной.
Успешные последние прогоны не являются доказательством отсутствия intermittent
filesystem failures. Исправления lifecycle/backend вне scope не выполнялись.

Для packaged smoke создана отдельная локальная unpacked macOS arm64 сборка,
без перезаписи `release/`:

```sh
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --dir --mac --arm64 \
  --publish never -c.electronDist=node_modules/electron/dist \
  -c.directories.output=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/explorer-package-final
```

Эта сборка использует изменённое рабочее дерево поверх указанного HEAD, а не
исходный commit без изменений. SHA-256 production-файлов:

```text
f814d6d82d32b20d88ad3e2517c21df4d13107586e97cda6037121c9cec3715d  FileExplorer.vue
7b46ca1c850e3861a7cd841cc9532f7f5639fd2254cc7c203f955d27de870a8c  app.css
5634dbeb1afc77587312826a8bc5c1499bf546e4b120c6feb0411c3c124a197a  shared/i18n.ts
```

Подпись локальная ad-hoc; notarization/publication не выполнялись.
Это тестовая упаковка, не новый релиз и не подтверждение других платформ.

Полный E2E запуск:

```sh
MDE_PACKAGED_EXECUTABLE='/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/explorer-package-final/mac-arm64/Mermaid Desktop Editor.app/Contents/MacOS/Mermaid Desktop Editor' \
  npm run test:e2e
```

SHA-256 `Contents/Resources/app.asar` тестовой упаковки:
`3796d7e0b1dc2df45bbf06d8f6cc276463ca7c594e059575c9d73040b97bd230`.

## Repair 1/5: findings независимой проверки

Независимый verdict repair 0 — **NEEDS_CHANGES**, несмотря на успешные штатные
323 unit / 24 focused / 161 full E2E. Входной отчёт:
`/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/appearance-independent-x5WlBX/verification-report.md`.

Исправлены только две связанные с input handling проблемы:

1. **F1, MAJOR, A3:** второй mousedown chevron фокусировал кнопку, а проверка
   `detail > 1` возвращала управление до `select()/tree.focus()`. Теперь выбор
   и focus выполняются перед проверкой; повторный toggle по-прежнему подавлен.
2. **F2, MAJOR, A2/A6:** прежний `retrySpace` создавался только после retry.
   Если обычный read завершался между clicks по loading detail, второй click
   попадал в появившегося ребёнка. Локальный `detailSpace` создаётся на primary
   pointerdown общего detail; CSS min-height удерживает только его hit area.
   Уход с detail (включая переход на основную строку той же папки), cancel,
   keyboard navigation или удаление узла освобождают место. Backend/store/IPC
   и таймеры не добавлялись.

Новые regressions воспроизвели **4 failures до production edits repair 1**: оба направления
chevron dblclick теряли focus; loading detail после read менял selection на
дочернюю папку либо файл. После исправления **5 passed**: четыре новых сценария
и прежний retry regression. Gate Main освобождается после первого реального
click, а trace проверяет `loading=true, childPresent=false` на первом и
`loading=false, childPresent=true` на втором. Это не тест с gate на весь gesture.
После пары clicks проверяются родительский selection, отсутствие child expand,
неизменные active document/tabs, неизменная detail geometry и её освобождение.
Keyboard continuity проверяется через `page.keyboard.press`, не `tree.press`.

Логи repair 1 и red screenshot/trace evidence:
`/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/appearance-repair1/`.
Первые команды: `npm run build` → `build-before.log`,
`npx playwright test tests/e2e/explorer.spec.ts -g 'repair1: chevron|repair1: loading detail'`
→ `red.log` (**4 failed**, ожидаемый red), `red-evidence/`;
после исправления `npm run build` → `build.log`,
`npx playwright test tests/e2e/explorer.spec.ts -g 'repair1: chevron|repair1: loading detail|retry/loading'`
→ `green.log` (**5 passed**, 4.8 с).

Независимая проверка не воспроизвела прежние root timeout: **20/20 current**
и **20/20 baseline**. Их причина остаётся **UNKNOWN**, без автоматической
классификации как старого watcher defect или следствия appearance.
Preview toolbar clipping независимо подтверждён как **PRE_EXISTING**:
baseline/current geometry одинаковы при 720×480, zoom 1/1.5; этот участок
не изменён. Полный независимый visual review остаётся отдельным шагом parent,
а не заменяется implementation self-report.

Repair 1 меняет только `FileExplorer.vue`, `explorer.spec.ts`, уточнения
docs02/03/16 и итоговое screenshot evidence. CSS, SVG, labels и остальные
production-файлы относительно repair 0 не менялись. SHA-256 компонента:
`dfbe738ebe2deb1c50c0e42b5991ca15a765509b1c28714222f59fbd83a66459`.
Восемь baseline PNG и исходный baseline `measurements.json` побайтово сверены
с сохранённым перед repair manifest (`baseline-before.sha256`) — все совпадают.
Предыдущие final captures сохранены вне репозитория в `appearance-repair1/final-before/`;
`screenshots/explorer-appearance/final/` переснят реальным UI этой сборки: **33 PNG**
и `measurements.json`; runtime geometry/contrast assertions capture runner прошли.
В repair 1 непосредственно просмотрены `light-ru-tree`, `dark-en-editor`,
`loading`, `deep-unicode-min`, `unavailable-root`, `dark-720-zoom1.5-min`.
Это выборочный просмотр implementation owner, не полный независимый visual review.

### Repair 1: проверки итогового source

Все пути логов ниже относительно `appearance-repair1/`, указанного выше.

| Команда | Фактический результат | Лог |
| --- | --- | --- |
| `npm run build` | успешно | `build-final.log` |
| `npx playwright test tests/e2e/explorer.spec.ts tests/e2e/workspaceLayout.spec.ts tests/e2e/shutdown.spec.ts` | **28 passed**, 48.6 с | `focused.log` |
| `TMPDIR=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode node docs/screenshots/explorer-appearance/capture.mjs final` | 33 captures, assertions прошли | `capture.log` |
| `npx prettier --write docs/screenshots/explorer-appearance/final/measurements.json` | успешно | `evidence-format.log` |
| `npm run lint` | успешно | `lint.log` |
| `npm run format:check` | успешно | `format.log` |
| `npm run typecheck` | node/web/e2e успешно | `typecheck.log` |
| `npm run test:unit` | **26 files, 323 passed** | `unit.log` |

Capture вывел существующее предупреждение `[MODULE_TYPELESS_PACKAGE_JSON]`
при импорте `helpers.ts`; ради него package configuration не менялась.

Для полного E2E создана новая изолированная macOS arm64 directory-упаковка
без публикации (лог `package.log`):

```sh
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --dir --mac --arm64 --publish never \
  -c.electronDist=node_modules/electron/dist \
  -c.directories.output=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/appearance-repair1/package
MDE_PACKAGED_EXECUTABLE='/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/appearance-repair1/package/mac-arm64/Mermaid Desktop Editor.app/Contents/MacOS/Mermaid Desktop Editor' \
  npm run test:e2e
```

Упаковка успешна, notarization не выполнялась; SHA-256 её
`Contents/Resources/app.asar`:
`4927ac3a6520aeb922ed06f2a0d5423971aff081d75cb31bcdd8a253e6fa93cc`.

Полный запуск завершился с **164 passed, 1 failed (5.4 мин)**, exit code 1;
лог `full-e2e.log`. Четыре новых regressions, retry/native Enter и packaged smoke
прошли. Единственное падение — geometry-тест
`tests/e2e/explorer.spec.ts:294`: после обычного click по `a` bounding box имени
изменился с `y=156.5` на `y=178.5` при неизменных `x=60`, `width=7.1015625`,
`height=15`. Проверка после hover перед этим прошла; до dblclick/resize тест
не дошёл. Trace и screenshot изучены и сохранены в
`appearance-repair1/full-e2e-evidence/` до следующего запуска.

Причина этого geometry-сбоя пока **UNKNOWN**: сдвиг равен высоте detail/строки,
но trace не содержит DOM snapshots, позволяющих доказать источник вставки.
Это не основание приписывать сбой прежним root timeout или объявлять его
PRE_EXISTING. Assertions и production source после сбоя не изменялись.

Отдельная проверка воспроизводимости без изменений:
`npx playwright test tests/e2e/explorer.spec.ts -g 'геометрия SVG/header/строк' --repeat-each=20`
→ **20 passed (21.3 с)**, `geometry-repeat.log`. Она не отменяет failure полного
запуска и не доказывает его причину; классификация остаётся UNKNOWN для
независимой проверки.

После обновления evidence повторены `npm run format:check`, `git diff --check`,
проверка baseline manifest и SHA-256 docs15/компонента — успешно. Итоговый diff
просмотрен, HEAD прежний; docs13/14, package/dependencies/version не изменены.
Acceptance A1–A8 не присваивается: нужны повторные независимые review/test
и полный visual review матрицы.

## Repair 2/5: синхронизация geometry test

Входной независимый отчёт:
`/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/appearance-repair1-independent-ZqZhiL/verification-report.md`.
Изучены также `geometry-diagnostics.mjs` и `geometry-causal-summary.json`.
Прежние F1/F2 подтверждены как исправленные, новых production defects не найдено.
Независимые focused **28 passed** и full **165 passed** не отменяют найденный
дефект geometry-теста и предыдущие failures.

В независимых 100 natural runs: **94 pass, 5 geometry failures, 1 initial listing
timeout**. Во всех пяти geometry failures Main `explorer:changed` запускал
root read между измерениями; при `aria-busy=true` появлялся detail высотой 22 px
без `minHeight`, `a.y` менялся 156.5→178.5, после read возвращался к 156.5.
Scroll/header/panel не менялись. Controlled invalidation воспроизвела временный
сдвиг и восстановление в current/repair0/HEAD: +22/+22/+20 px.

Классификация новых воспроизведений: **CHANGE_RELATED, дефект geometry test**,
сравнивавшего разные loading states; production loading layout — **PRE_EXISTING**
по положительному HEAD control. Это не окончательная атрибуция исторического
coder failure, trace которого не содержит DOM snapshots.

Изменены только `tests/e2e/explorer.spec.ts` и этот отчёт:

- `settledNameBounds` в одной renderer-задаче проверяет root `aria-busy=false`
  и снимает `{ x, y, width, height }`. Между условием и измерением не может
  вклиниться применение IPC read. Helper ждёт состояние, **не ожидаемую
  геометрию**; полученный snapshot сравнивается ровно один раз.
- Все полные equality assertions после настоящих hover/click/dblclick сохранены.
  Нет sleep, tolerance, retries геометрии, отключения watcher или скрытия detail.
- Новый controlled test выполняет настоящую filesystem запись после reference
  и удерживает Main root read. До click доказаны `aria-busy=true`, loading detail
  без spacer min-height и сдвиг ровно +22 px. При удержанном read реальные
  hover/click не меняют busy geometry; после release полная settled geometry
  равна исходной при сохранённом selection.

Negative control выполнен во временной копии теста, не в production CSS:
`page.addStyleTag` добавляет
`.explorer__row[aria-selected="true"] .explorer__name { transform: translateY(3px) !important; }`.
Тест упал именно на полном equality после click: **156.5→159.5**, а не timeout.
Значит ожидание nonbusy не принимает постоянный selection-сдвиг.

Evidence repair 2:
`/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/appearance-repair2/`.
Negative test source и trace находятся в `negative/`, лог — `negative-selection.log`.
Команда из `negative/`:
`npx playwright test tests/e2e/explorer.spec.ts -g 'геометрия SVG/header/строк' --retries=0`
→ **1 failed**, ожидаемый negative control.

Первый `npm run build` выявил TypeScript nullable result у `JSHandle.jsonValue`
в новом helper (`build.log`, TS2322). Добавлена явная проверка отсутствующего
snapshot; повторный build успешен (`build-final.log`). Затем
`npx playwright test tests/e2e/explorer.spec.ts -g 'геометрия SVG/header/строк|repair2: invalidation' --retries=0`
→ **2 passed (2.1 с)**, `targeted.log`.

Сохраняемые ограничения независимой проверки:

- Первый unit run: **322 passed, 1 failed** в `fileWatcher.spec.ts:148` —
  отсутствовал `watch.changed`. Последующие focused 11/current full 323/HEAD
  full 323 прошли, но причина первого failure остаётся **UNKNOWN**.
- Отдельный initial listing timeout в natural probe также **UNKNOWN**;
  его причина не объединяется автоматически с прежними root timeout.
- Дополнительный verifier probe неверно сравнивал целый `state()`, включая
  штатный cacheSizes.editor 0→1. Это не основание менять production;
  activeId/tabs совпадали, исправленные reviewer contract probes прошли.
- Preview toolbar clipping остаётся ранее доказанным PRE_EXISTING вне scope.
  Полный независимый visual review и acceptance остаются за parent/verifier.

Production source и финальные screenshots repair 1 сохранены: новые PNG не
нужны для изменения только синхронизации тестов. Manifest `preserved.sha256`
фиксирует исходные baseline/final captures, docs13/14/15, компонент, CSS,
package/lock для итоговой побайтовой сверки. HEAD и A1–A8 неизменны.

### Repair 2: stress и negative control

| Команда | Фактический результат | Лог относительно `appearance-repair2/` |
| --- | --- | --- |
| `npx playwright test tests/e2e/explorer.spec.ts -g 'геометрия SVG/header/строк' --repeat-each=100 --retries=0` | **99 passed, 1 failed (2.0 мин)**; ни одного geometry equality failure | `geometry-natural-100.log` |
| `npx playwright test tests/e2e/explorer.spec.ts -g 'repair2: invalidation' --repeat-each=20 --retries=0` | **20 passed (21.7 с)** | `geometry-controlled-20.log` |

Единственный natural failure — `repeat47`, initial listing:
`choose()` не дождался `top.mmd` за 15000 ms. До reference/geometry helper
выполнение не дошло. Причина **UNKNOWN**, не объявляется PRE_EXISTING
по похожему сообщению предыдущего verifier. Это не 100/100 PASS и не geometry
failure. Retries отключены; следующий controlled run — другой сценарий, не
попытка скрыть failure.

Ограничение evidence: полный stack/assertion сохранён в natural логе, но его
trace/screenshot находились в общей `test-results/` и были перезаписаны следующим
controlled run. Поэтому DOM/Main-причина этого экземпляра не установлена.
Последующие focused/full runs используют отдельные output directories.

Побайтовая сверка с независимым manifest из 277 inputs показывает ровно два
изменённых файла — этот отчёт и `explorer.spec.ts` (`scope-check.json`).

### Repair 2: итоговые проверки

Логи относительно `appearance-repair2/`:

| Команда | Результат | Лог |
| --- | --- | --- |
| `npm run build` | успешно после явной обработки nullable snapshot | `build-final.log` |
| `npm run lint` | успешно | `lint.log` |
| `npm run format:check` | успешно | `format.log` |
| `npm run typecheck` | node/web/e2e успешно | `typecheck.log` |
| `npx playwright test tests/e2e/explorer.spec.ts tests/e2e/workspaceLayout.spec.ts tests/e2e/shutdown.spec.ts --retries=0 --output=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/appearance-repair2/focused-evidence` | **29 passed (49.2 с)** | `focused.log` |
| `npm run test:unit` | **26 files, 323 passed** | `unit.log` |

Focused и unit выполнялись последовательно, без параллельных Electron probes.
Успешный unit run не меняет UNKNOWN классификацию прежнего независимого
`fileWatcher.spec.ts` failure.

Команды новой изолированной macOS arm64 directory-упаковки и полного E2E
(соответственно `package.log`, `full-e2e.log`):

```sh
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --dir --mac --arm64 --publish never \
  -c.electronDist=node_modules/electron/dist \
  -c.directories.output=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/appearance-repair2/package
MDE_PACKAGED_EXECUTABLE='/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/appearance-repair2/package/mac-arm64/Mermaid Desktop Editor.app/Contents/MacOS/Mermaid Desktop Editor' \
  npm run test:e2e -- --retries=0 \
  --output=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/appearance-repair2/full-e2e-evidence
```

Упаковка успешна, без публикации/notarization. SHA-256 `Contents/Resources/app.asar`:
`4927ac3a6520aeb922ed06f2a0d5423971aff081d75cb31bcdd8a253e6fa93cc` —
совпадает с repair 1, production не менялся.
Полный E2E: **166 passed (5.3 мин)**, exit 0, без retries/skips, включая
packaged smoke и новый controlled invalidation test. Этот run не отменяет
отдельный natural initial-listing timeout.

Итоговый diff просмотрен; повторные `npm run format:check`, `git diff --check`,
SHA-256 manifest и сверка 277 inputs подтверждают сохранность production,
baseline/final screenshots, docs13/14/15 и package/lock. Новых Git mutations,
AppImage, version/release changes не было. Repair 2 передаётся на независимые
review/test и goal verification, без самостоятельного присвоения A1–A8.
