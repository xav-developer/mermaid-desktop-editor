# Проводник: реализация и проверка

Дата: 2026-11-13. Статус: corrective implementation **repair1/5** после независимого
NEEDS_CHANGES. Повторный независимый verdict ещё не получен. Этот отчёт не
присваивает ACCEPTED и не заменяет проверку исходной цели.

## Исходное состояние и границы

- HEAD: `bc9355a9fa4c54ae772770a3a9ee969c6ebec9e6`, версия `0.3.0`.
- До изменений единственный untracked файл — `docs/13-file-explorer-plan/README.md`.
- Исходный SHA-256 плана:
  `615f517406ad32254dba4f85adba3faeba1d3407d88bc690d32f16e4c5435c16`.
- План не редактировался. Package/lock, зависимости, версии, теги и история не менялись.
  Commit/push/release не выполнялись, AppImage не собирался и не запускался.
- Один root, навигация, видимость/ширина, выбранная ветка и обновление дерева.
  File CRUD, multi-root, поиск, Git decorations и новый document lifecycle не добавлены.

## Исходная цель отдельно от спецификации

> «Нужно изучить возможность добавления проводника , т.е. открываешь папку или файл . Если это папка то в проводнике появляется иерархия вложенных папок и mmd файлы в них .»
>
> «mmd или mermaid - этот редактор про этот формат . Сохраняем что открыто .»
>
> «Еще нужно иметь возможность показывать либо скрывать это дерево , так же как сейчас с кодом и диаграммой , кнопка на панели управления так же нужна .»
>
> «Нужно так же внутри проводника добавить 2 кнопки , по функциональности одна разворачивает все дерево , а другая сворачивает его .»
>
> Уточнение: «Давай немного изменим , Раскрывает либо Сворачивает от выбранной папке в проводнике .»

Последнее уточнение имеет приоритет: кнопки действуют от выбранной папки.
Открытие/сохранение использует существующий documentStore и registry; проводник
не изменяет буферы и не создаёт отдельного Save.

## Реализация и важные гарантии

Четыре новые ответственности:

1. `DirectoryExplorer` — экземпляр Main для конкретного окна, root generation,
   безопасное immediate listing, монотонные directory revisions, Chokidar subscriptions.
2. `explorerHandlers` — typed/runtime-validated IPC, trusted owner/mainFrame,
   отдельный folder dialog, последовательная классификация внешних batches.
3. `explorerStore` — selection/expanded, lazy iterative traversal с captured target,
   отмена, coalesced refresh и защита от поздних ответов.
4. `FileExplorer` — плоские видимые строки, ARIA/focus/клавиатура, две команды
   выбранной папки, независимый разделитель.

Main хранит root, renderer — состояние представления. Settings получают только
узкие изменения root/visibility/width. Generic settings validator по-прежнему
не принимает session/recentFiles и не принимает новую explorer branch.
Document session и несохранённые вкладки не заменяются при выборе папки.

Внешние argv/open-file/second-instance сохраняют границы batches; drop и внешние
events используют одну renderer очередь. Для batch выбирается первая папка
в исходном порядке, лишние дают notice, файлы продолжают открываться.

Подписки каталогов отделены от FileWatcher документов: depth 0, followSymlinks false,
atomic false. Ready согласован с первым read, изменившаяся revision требует
нового snapshot. Hide/collapse/switch закрывают лишние subscriptions; show
повторно читает отображаемые каталоги. Ревизии не сбрасываются при hide/show.
Shutdown синхронно инвалидирует owner и включает close promises в существующий
window drain; ожидание ready имеет собственную отмену. Cancel не закрывает проводник.

Пределы: 512 подписок, 5000 каталогов за обход, concurrency 1, coalescing 75 мс,
ready 5 с, отдельное filesystem read 15 с, до трёх повторов изменяющегося snapshot.
При достижении предела — видимая ошибка/retry, не молчаливое обрезание.
API filesystem не даёт физической отмены всех операций; поздние результаты
логически отбрасываются. Component/canonical containment с повторной проверкой
не объявляется native OS sandbox против враждебной подмены дерева.

Ширина: default 240 CSS px, диапазон 140–480, динамический резерв 240 px для
документа и разделителя. Внешний flex layout не меняет сохранённый editor/preview ratio.
Root/видимость/ширина сохраняются; selection/expanded сохраняются только в окне.

## Проверки исходной реализации (до repair1)

Среда macOS: Darwin arm64, Node `26.13.0`, npm `11.20.0`, Electron `45.2.1`,
Chokidar `6.0.0`, Vue `3.5.44`. Использованы development Electron из текущих
исходников и реальные временные каталоги.

Журналы tools находятся в:

```text
/Users/krok/.local/share/opencode/shell/982129609551bd383f1dfacab533c95ae858ffb1/
```

Дополнительные свидетельства:

```text
/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/explorer-evidence/
```

Выполненные ранние проверки:

| Команда | Фактический результат |
| --- | --- |
| `npx vitest run tests/unit/directoryExplorer.spec.ts tests/unit/explorerStore.spec.ts tests/unit/explorerHandlers.spec.ts tests/unit/explorerSettings.spec.ts` | сначала 29 PASS, после дополнительных guards 32 PASS |
| `npm run lint && npm run format:check && npm run typecheck && npm run test:unit` | PASS, 315 tests / 26 suites; журнал `sh_1d53e708d001BGYwfrnO686sD3.out` |
| `npm run build && npx playwright test tests/e2e/explorer.spec.ts tests/e2e/shutdown.spec.ts` | ранний прогон: 7 shutdown PASS, 7 новых explorer FAIL из-за fixture canonical path |
| `npx playwright test tests/e2e/explorer.spec.ts --grep 'keyboard'` после исправления locator | 1 PASS, 1000 файлов показаны за 160 мс |
| Первый полный `npm run test:e2e` на macOS | 154 PASS / 1 FAIL из 155: точный security allowlist ещё не содержал новой ветки `explorer`; `sh_1d53faebd001nECZlNYXCuhX5K.out` |
| Первый полный Linux/Xvfb | lint/format/typecheck PASS, 315 unit PASS; 151 E2E PASS / 1 FAIL / 3 skip; тот же allowlist failure; `sh_1d5400f4e001H52TSWr6t4RNhO.out` |

Измерение real FS: listing 1200 файлов и чтение пути глубиной 40 — 28–55 мс
на этой машине в unit-прогонах. Отдельный Electron probe показал 1000 файлов
примерно за 150 мс. Полный UI-тест — 160 мс. Из этих измерений не следует
гарантия для миллионов элементов или сетевых filesystem; скрытого cutoff нет.

### Промежуточные failures и исправления

- Исправлены initial TypeScript union для canceled listing, тип mock chooser
  и lint ошибок новых файлов. Проверки не отключались.
- Vue build обнаружил multiline inline handler после форматирования; обработчик
  перенесён в метод компонента.
- Семь первых новых E2E ожидали `/var`, тогда как согласованный root canonicalize
  корректно возвращал `/private/var` на macOS. Fixture теперь сравнивает realpath.
- Большой каталог выявил патологически дорогой составной Playwright locator
  `getByRole(...).filter({has: :scope ...}).and(...)`: два изолированных запуска
  не дождались строки. Direct CSS с теми же `role` и `data-path` проверяет тот же
  элемент и проходит; отдельные Electron probes измерили 150 мс. Размер fixture
  и assertion 1007 строк не уменьшались.
- При self-review исправлены монотонность revision после hide/show и flex-grow
  внутреннего workspace; добавлены проверки ready-cancel и symlink substitution.
- Первый полный macOS/Linux E2E выявил change-related failure существующего
  security test: точный preload allowlist не включал новую API branch.
  Список обновлён по новому контракту; дополнительно проверяется точный набор
  восьми методов `explorer`. Проверки sandbox/render host не ослаблялись.
- В первом полном macOS прогоне packaged smoke автоматически использовал ранее
  существовавший package в `release/`. Этот PASS не является свидетельством
  текущего проводника. Последующий полный прогон использовал отдельную свежую
  unpacked macOS сборку во временном каталоге, без замены release-артефактов:
  `sh_1d54927a000122odeg1g8U7l6s.out`, 315 unit и 156 E2E PASS.
- Последний self-review добавил запрет чтения relative persisted root (отдельный
  regression test) и ограничил indentation глубокой строки текущей шириной панели.
  Эти две правки сделаны после старта указанного macOS-прогона и проверены отдельно
  в итоговом evidence ниже. Это не независимый repair.
- Исторический watcher timeout из docs12 остаётся UNKNOWN. Успешный новый прогон
  не устанавливает его причину; новые failures не считаются автоматически прежними.

### Linux-окружение и воспроизводимость

Использована отдельная копия текущих исходников:
`/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/explorer-linux-5iPHTd`.
Не worktree. Исходники скопированы `rsync`, без `.git`, `out`, `release`,
`node_modules`, test results. Уже установленный Linux `node_modules` скопирован
в новый каталог через `cp -cR`; исходный cache не изменялся. `npm ls --depth=0`
подтвердил закреплённые версии, package-lock совпадает по SHA-256:
`04870610e055c0f4a7aa58273316e66ce0247403d4feb20472d6b4903ceefd4a`.
Первое сравнение `diff -qr` показало только намеренно исключённые `.DS_Store`.
Перед следующим прогоном `diff -qr -x .DS_Store src .../src`,
`diff -qr -x .DS_Store tests .../tests` и
`cmp package-lock.json .../package-lock.json` завершились без различий.

Фактическая платформа — **Linux arm64**, образ
`mcr.microsoft.com/playwright:v1.64.1-noble`, Node `24.21.0`, Xvfb,
`xclip`, non-root `pwuser`, Docker `--init`. Это не native Wayland и не Linux x86_64.

Команда запуска (переменная `LINUX` указывает на эту копию):

```bash
DOCKER_HOST=unix:///Users/krok/.orbstack/run/docker.sock \
docker run --rm --init -v "$LINUX:/project" -w /project \
  mcr.microsoft.com/playwright:v1.64.1-noble bash -lc \
  'set -e; apt-get update -qq; apt-get install -y -qq xclip >/dev/null;
   chown -R pwuser:pwuser /project;
   runuser -u pwuser -- bash -lc "cd /project &&
     npm run lint && npm run format:check && npm run typecheck &&
     npm run test:unit && xvfb-run -a npm run test:e2e"'
```

### Свидетельства и идентичность исходников до repair1

Полный Linux-прогон после absolute-root guard:
`sh_1d54dc49d0018UgvBaG2oGEb6Y.out`. Команда из предыдущего раздела:
lint/format/typecheck PASS, **316 unit / 26 suites PASS**, **153 E2E PASS,
3 skip**. Пропуски существующие: packaged smoke без Linux package и два macOS-only
shutdown-сценария. Этот прогон предшествует только последней правке indentation
в `FileExplorer.vue`; для неё выполнен последующий focused-прогон.

Команда полного macOS-прогона на окончательных `src`/`tests`:

```bash
BASE=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode
npm run lint &&
  npm run format:check &&
  npm run typecheck &&
  npm run test:unit &&
  npm run dist:dir:local -- -c.directories.output="$BASE/explorer-mac-final-package" &&
  MDE_PACKAGED_EXECUTABLE="$BASE/explorer-mac-final-package/mac-arm64/Mermaid Desktop Editor.app/Contents/MacOS/Mermaid Desktop Editor" \
    npm run test:e2e
```

Результат: lint/format/typecheck/build/package PASS, **316 unit / 26 suites PASS**,
**156 E2E PASS**, без skip. Журнал `sh_1d552b08b001ghaAO6EIi8PTZq.out`.
Packaged smoke использовал именно свежий package по указанному пути, остальные
E2E — development Electron с текущим `out`. Сборка ad-hoc signed, без notarization;
это не проверка распространения signed-релиза. SHA-256 `Contents/Resources/app.asar`:
`78618394c970438589ea1ddcbf2d4412d3bec1b8c2420b9750c4808afaa3fd7e`.
В этом прогоне real FS fixture 1200 файлов + глубина 40 — 54 мс,
UI fixture 1000 файлов — 198 мс.

Для Linux focused использованы тот же образ, non-root пользователь и Xvfb;
внутри контейнера выполнено:

```bash
npm run lint && npm run format:check && npm run build &&
  xvfb-run -a npx playwright test tests/e2e/explorer.spec.ts tests/e2e/workspaceLayout.spec.ts
```

Результат Linux focused: lint/format/typecheck/build PASS, **12 E2E PASS**,
журнал `sh_1d5539797001Dy6Znjw7yxPZR2.out`. Размер fixture сохранён:
1000 Mermaid-файлов отображены за 143 мс.

Итоговый `source-tests-manifest.txt` содержит SHA-256 всех 172 файлов `src` и
`tests`, кроме `.DS_Store`, в отсортированном порядке. SHA-256 самого manifest:
`bb6c483c230de567314b91a5b4a0bfef67f0215ef18ad740fb71ef53ffa203f8`.
Он находится в указанном выше каталоге `explorer-evidence`. Перед последующим
Linux-прогоном `diff -qr -x .DS_Store` для `src` и `tests` и `cmp package-lock.json`
не выявили различий с рабочими исходниками.

После завершения прогонов manifest повторно сравнен с текущими `src`/`tests`:
изменений нет. `git diff --check` и `git diff --exit-code -- package.json package-lock.json`
завершились успешно; повторный SHA-256 `docs/13-file-explorer-plan/README.md` совпал с
исходным. Все изменения реализации остаются uncommitted.

## Карта E1–E11 и §9 плана

Это evidence map, не независимый PASS/ACCEPTED.

| Критерий | Свидетельства |
| --- | --- |
| E1 | explorerHandlers unit: owner/dialog/cancel, batch ordering/first failure; explorer E2E: argv и настоящий second-instance, ordered batches, native file drop; старые file-input тесты сохраняются |
| E2 | directoryExplorer real FS: фильтрация, case, folders-first, hidden/node_modules, Unicode, symlink cycle/file alias/intermediary; explorer E2E: dedup/active alias/dirty root switch; store selection removal |
| E3 | explorerSettings: legacy defaults, narrow merge и запрет broad snapshot; E2E: resize/Home/End, hide/show, шесть visibility combos, restart/session |
| E4 | explorerStore: captured target, siblings, partial failure, cancel/collapse/hide/switch/dispose и late replies; E2E lazy expand/collapse |
| E5 | explorerHandlers: owner/subframe/runtime rejection; directoryExplorer: stale generation, lexical/canonical containment, intermediate symlink substitution; listing не содержит content |
| E6 | real Chokidar: create/rename/unlink, coalescing, scan revision race, hide/show, watcher error, ready cancel и close waits; E2E Save As/missing |
| E7 | shutdown E2E с активным проводником: Save/Discard/Cancel, macOS reopen, Quit во время lazy traversal; PID + start time main/descendants до forced harness cleanup |
| E8 | E2E keyboard, ru/en, темы, long names/full path, 720×480 при UI zoom 1.5; ARIA treeitem level/position/setsize и active descendant |
| E9 | unit + real filesystem integration + E2E; фактические полные прогоны и платформенные ограничения фиксируются ниже |
| E10 | README, docs00/02/03/14, CHANGELOG Unreleased; docs13 и исторические отчёты не изменены |
| E11 | document handlers/store/FileWatcher не переписаны; package/lock/version не менялись, release действий нет |

Сценарии §9:
1–4 — первый explorer E2E; 5–7 — visibility/selected branch E2E;
8 — lazy cancel E2E + controlled unit barriers;
9 — watcher/Save As E2E + прежние conflict tests;
10 — keyboard/large directory/layout E2E;
11 — restart E2E;
12–13 — shutdown E2E с реальным process oracle, Save/Discard/Cancel и macOS reopen.

## Repair1/5: lifecycle чтений и подписок

Независимый review выявил три MAJOR, исходный verdict — NEEDS_CHANGES.
Независимый tester отдельно воспроизвёл вторую ошибку дважды на macOS с настоящими
Main/store/FS и через UI Electron на Linux. Отчёт tester:

```text
/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/explorer-independent-Uavt1L/verification-report.md
```

Исходные 316 unit и 156 macOS E2E проходили, но не покрывали эти окна гонок.
Новые исправления не меняют исходную цель, docs13, E1–E11, IPC API, resource budgets,
зависимости или document lifecycle.

1. **Root retry терял наблюдение.** Ошибка `directory()` до присваивания локального
   `sub` оставляла прежний watcher. Теперь failure актуального чтения закрывает
   подписку по пути; retry создаёт новый watcher. Regression проверяет закрытие
   реального watcher и внешний create **после** успешного recovered listing.
   Существующий root-retry E2E дополнен таким же последующим create.
2. **Collapse/re-expand наследовал отменённый Promise.** Renderer синхронно
   освобождает readers скрытых каталогов; новое чтение имеет собственную identity.
   Поздний результат/finally старого чтения не меняет новый reader/loading.
   Main сохраняет отдельный lease для каждого displayed path: removal инвалидирует
   in-flight reuse и lease, повторный subscribe создаёт новый. Старый I/O не может
   создать подписку или закрыть новую, даже если завершается ошибкой.
   Четыре real Main+store regression ставят barriers в lstat/readdir и проверяют
   оба порядка завершения старого/нового чтения, детей и следующий watcher event.
   Новый Electron E2E удерживает настоящий Main readdir, выполняет три UI-click,
   проверяет детей до release и следующий внешний create после release.
3. **Invalidation во время trailing subscribe терялась.** После sync проверяется
   dirty flag в том же bounded loop. Reader освобождается в собственном finally
   до settle, без окна наследования завершённого Promise. Regression удерживает
   именно второй subscribe; дополнительный тест проверяет предел трёх попыток,
   видимый busy и успешный explicit retry.

### Red → green и промежуточные результаты

До production-правок выполнено:

```bash
npx vitest run tests/unit/directoryExplorer.spec.ts tests/unit/explorerStore.spec.ts -t repair1
```

Первый запуск: 5 FAIL / 1 PASS. Root-retry mutation в этом запуске прошёл сам
по себе: исходный дефект наблюдения зависит от timing Chokidar. В regression
добавлен обязательный oracle закрытия недоступной подписки, без удаления
assertion последующего FS event. Повторный запуск: **6 FAIL** — не было close,
новые reads не начинались в четырёх вариантах collapse/re-expand, оставался old.mmd
после trailing subscribe. Остальные тесты отфильтрованы `-t`, не отключены.

После первой правки 40 focused unit PASS, lint/format PASS; typecheck выявил
TS2454 у Promise identity в finally. Reader получил отдельный symbol id вместо
ссылки на ещё не присвоенный Promise. Проверка типов не ослаблялась.

Журналы этих трёх запусков соответственно:
`sh_1d566217100175X5MM3qAHBfK0.out`,
`sh_1d566fef1001SHkavUUEytQGtI.out`,
`sh_1d567813c001OapNoYTELEj4ob.out`.

Сравнение с неизменённой независимой копией до repair1 подтвердило только пять
изменённых src/tests файлов: два production-файла выше и
`directoryExplorer.spec.ts`, `explorerStore.spec.ts`, `tests/e2e/explorer.spec.ts`.
Из документации исправлен только этот отчёт. Новый manifest сохранён отдельно
от evidence до repair1: `explorer-evidence/repair1-source-tests-manifest.txt`,
SHA-256 `c2b5e0f79757b613abf8ebebaace27c32ae6fd6bbf5b99d323694985eb3274d4`.

### Проверки repair1

macOS arm64, журнал `sh_1d568e831001iCIOERSQuySooS.out`:

```bash
npx vitest run tests/unit/directoryExplorer.spec.ts tests/unit/explorerStore.spec.ts \
  tests/unit/explorerHandlers.spec.ts tests/unit/explorerSettings.spec.ts &&
npm run lint && npm run format:check && npm run typecheck && npm run test:unit &&
npm run build &&
npx playwright test tests/e2e/explorer.spec.ts tests/e2e/shutdown.spec.ts \
  tests/e2e/security.spec.ts tests/e2e/workspaceLayout.spec.ts
```

Результат: **41 focused unit PASS**, lint/format/typecheck/build PASS,
**323 unit / 26 suites PASS**, **25 focused E2E PASS**, без skip.
Ни один прежний assertion не удалён или ослаблен.

Linux arm64/Xvfb, журнал `sh_1d56a1f73001mgdaxkCbRtW7KO.out`: после `rsync`
и сравнений `src`, `tests`, package-lock использован тот же Docker command
из раздела воспроизводимости, с focused unit перед общей цепочкой:

```bash
npx vitest run tests/unit/directoryExplorer.spec.ts tests/unit/explorerStore.spec.ts \
  tests/unit/explorerHandlers.spec.ts tests/unit/explorerSettings.spec.ts &&
npm run lint && npm run format:check && npm run typecheck && npm run test:unit &&
xvfb-run -a npm run test:e2e
```

Результат: **41 focused unit PASS**, lint/format/typecheck/build PASS,
**323 unit / 26 suites PASS**, **154 E2E PASS / 3 существующих skip**:
Linux package отсутствует, два shutdown-сценария только для macOS.
Оба новых watcher сценария и rapid re-expand прошли на настоящем Linux Electron.

Полный macOS-прогон со свежим package, журнал `sh_1d56aaa5c001agJHRuKiyAmAL5.out`:

```bash
BASE=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode
npm run dist:dir:local -- -c.directories.output="$BASE/explorer-repair1-mac-package" &&
  MDE_PACKAGED_EXECUTABLE="$BASE/explorer-repair1-mac-package/mac-arm64/Mermaid Desktop Editor.app/Contents/MacOS/Mermaid Desktop Editor" \
    npm run test:e2e
```

Результат: build/typecheck/package PASS, **157 E2E PASS**, 0 skip / 0 fail.
Packaged smoke использовал этот свежий package, остальные E2E — текущий `out`.
SHA-256 `Contents/Resources/app.asar`:
`f3fc826b4943a9564a9ccc8cc25205e7384edacbd99213d2e9c4365082c6b7aa`.
Подпись ad-hoc, без notarization; release и AppImage не выполнялись.

После обоих полных прогонов manifest repair1 повторно совпал с текущими
`src`/`tests`. `diff -qr -x .DS_Store` для Linux copy и `cmp package-lock.json`
не выявили различий. `git diff --check` и `git diff --exit-code -- package.json package-lock.json`
успешны; HEAD и SHA-256 docs13 прежние. Final diff проверен относительно
независимой копии до repair1; несвязанных правок нет. Общий verdict остаётся
за повторной независимой проверкой.

## Ограничения и независимая проверка

- Native Windows и native Wayland не проверялись. Linux/Xvfb не является Wayland.
- Native folder drag gesture не автоматизирован; folder classification проверяется
  реальным argv/second-instance и IPC integration, native file drop — через File
  с реальным OS path. Диалоги в E2E используют существующий test override подход.
- Принудительный cleanup harness не считается доказательством штатного выхода:
  shutdown tests проверяют main/descendants до `run.close()`.
- Текущий corrective cycle — **1/5**. Независимые review/testing/goal verification
  выполняются отдельными ролями; self-verification не подменяет повторный verdict.
