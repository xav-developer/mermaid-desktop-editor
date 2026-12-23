# SVG-only и shutdown: свидетельства реализации

Дата: 2026-11-13. Основание: `11-remove-png-plan/README.md`.

Это отчёт implementation agent со ссылками на независимую verification, не итоговая приёмка. Native Arch Linux/Wayland
проверка новой сборки пользователем обязательна и пока не подтверждена.
Исходный план и его отметки готовности не изменялись.

## Изменения и границы

- UI ru/en, одиночный экспорт, clipboard, batch и preload теперь SVG-only.
  PNG capture, каналы `export:png`/`export:displayScale`, raster helpers и настройки удалены.
  Runtime payload с `format: 'png'` явно отклоняется. Нормализация имени `.png` → `.svg`
  допустима, но не означает поддержку PNG payload.
- Native SVG + `text/plain` сохранены, включая обход image decoder Electron 45.
  Rejected clipboard IPC показывает error toast. Подготовка SVG сохраняет полный размер
  независимо от zoom/pan и не ограничивает широкие диаграммы растровыми пределами.
- Нормализатор старого профиля игнорирует `export`, не сбрасывая editor/ui/window/recent/session.
  Следующий save не содержит PNG-полей.
- Main владеет подтверждением, admission и единым cleanup. После `closed` Linux/Windows
  выход не зависит от служебных окон. На macOS close/reopen сохранён отдельно от Quit.
  Fallback Wait ждёт тот же renderer request; renderer `closeAll` защищён от повторного входа.
- Synchronous регистрация начатой mutation позволяет ждать atomic write и её completion,
  но не ждать native dialogs или всю IPC/registry queue. Проверяется исходный owner
  `webContents`: поздний ответ dialog старого окна не пишет в новое macOS-окно.
  Batch cancellation перед commit сохраняет следующую цель; уже начатая запись может завершиться.
- После drain ожидаются в том числе закрытия ранее удалённых/заменённых watcher'ов,
  затем settings/logger flush. Ошибки cleanup диагностируются по этапам.
  Нет нового timeout/forced kill для зависшего filesystem.
- `RenderHost.dispose()` больше не вызывает `pump` через последовательные `cancel`.
  Host остаётся пригодным для macOS reopen. Существующий условный reset отдельного
  render-процесса при отмене/deadline не заменяет штатный Quit приложения.
- После удаления кнопки PNG адаптирован layout regression test. Явная grid-колонка
  `minmax(0, 1fr)` предотвращает расширение приложения по min-content при UI zoom;
  проверки переноса, доступной высоты и отсутствия горизонтального расширения сохранены.

Оставшиеся PNG в `src`: security MIME, нормализация расширений и комментарий об обходе
Electron image decoder. Иконки, screenshots, security fixtures и native clipboard
preservation helper сохранены. Исторические планы/отчёты помечены, не переписаны.
README, текущие требования, traceability и CHANGELOG актуализированы. Записи о Redo,
focus, flush и release preflight сверены с diff `f7bea5d`.

## Проверки

### Repair cycle 1: fallback close/reopen на macOS

До repair независимые reviewer/tester вынесли **NEEDS_CHANGES**: настоящий 10-секундный
fallback вызывает `win.destroy()`, минуя renderer `doc.close`. Watchers закрывались,
но records оставались; session restore попадал в existing-record branch, где
`noteFileState` не создаёт отсутствующую подписку. Внешние изменения и удаления
файла после reopen переставали поступать. Это regression реализации, не ограничение окружения.
Независимый отчёт: `independent-svg-3SMt7T/verification-report.md` в каталоге журналов ниже.

Узкое исправление в `src/main/index.ts`: после mutation drain и watcher disposal
удаляются records старого окна. `activate` уже ждёт этот drain, поэтому session restore
создаёт records вместе с новыми watchers. RecoveryStore не очищается; проверки owner
для поздних операций сохранены. Новых abstractions, timeout или dependency changes нет.

Regression добавлена до production fix:

- `npm run test:unit -- tests/unit/quit.spec.ts`: **21 PASS / 3 FAIL** — новый тест
  во всех трёх режимах обнаружил оставшийся registry (`repair1-unit-red.log`).
- `npm run build && npx playwright test tests/e2e/shutdown.spec.ts -g 'настоящий fallback'`:
  build PASS, **1 FAIL** именно на external update после reopen
  (`repair1-build-red.log`, `repair1-e2e-red.log`).

Новый E2E подавляет только `app:requestClose`, дожидается настоящего fallback timeout,
выбирает «Закрыть без сохранения», вызывает `activate`, проверяет session restore,
доставку external change и unlink. Отдельный dirty untitled recovery проверяется
до закрытия, после reopen и после unlink. Unit проверяет порядок mutation → watcher →
registry cleanup → reopen и отказ старому owner в admission. Существующие late-dialog
и drain regressions выполняются без изменения assertions.

После исправления:

| Команда | Результат | Журнал |
| --- | --- | --- |
| `npm run test:unit -- tests/unit/quit.spec.ts tests/unit/docHandlers.spec.ts tests/unit/fileWatcher.spec.ts tests/unit/windowClose.spec.ts` | 69 PASS | `repair1-unit-focused.log` |
| `npm run build` | PASS, включая typecheck | `repair1-build.log` |
| `npx playwright test tests/e2e/shutdown.spec.ts tests/e2e/recovery.spec.ts` | 7 PASS | `repair1-e2e-focused.log` |
| `npm run lint` | PASS | `repair1-lint.log` |
| `npm run format:check` | PASS | `repair1-format.log` |
| `npm run typecheck` | PASS, node/web/E2E | `repair1-types.log` |
| `npm run test:unit` | 282 PASS, 22 suites | `repair1-unit-full.log` |
| macOS: `npm run test:e2e` с новым `MDE_PACKAGED_EXECUTABLE` ниже | 146 PASS, включая fallback и packaged smoke | `repair1-e2e-full.log` |
| Linux: `npm run test:unit && xvfb-run -a npm run test:e2e` | 282 unit PASS; 143 E2E PASS / 3 skip | `repair1-linux-full.log` |

Свежий macOS package для repair собран после production fix, до полного E2E:

```bash
npx electron-builder --dir --mac --arm64 --publish never \
  -c.electronDist=node_modules/electron/dist \
  -c.directories.output=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/repair1-mac-package
MDE_PACKAGED_EXECUTABLE='/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/repair1-mac-package/mac-arm64/Mermaid Desktop Editor.app/Contents/MacOS/Mermaid Desktop Editor' npm run test:e2e
```

Package build: PASS (`repair1-mac-package.log`), ad-hoc signature без notarization.
Все три background jobs (macOS package/E2E, Linux unit/E2E, AppImage build) завершились;
результаты прочитаны после автоматических уведомлений, без polling и повторного запуска jobs.

Linux repair проверен в прежней изолированной копии с обновлёнными тремя source/test
файлами. Все tests и production source сопоставлены с текущим деревом/manifest — совпадают.
Точная команда запуска контейнера (после копирования файлов):

```bash
BASE=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode
LINUX=$(cat "$BASE/png-linux-workdir.txt")
DOCKER_HOST=unix:///Users/krok/.orbstack/run/docker.sock docker run --rm --init \
  -v "$LINUX:/project" -w /project mcr.microsoft.com/playwright:v1.64.1-noble \
  bash -lc 'set -e; apt-get update -qq; apt-get install -y -qq xclip >/dev/null; chown -R pwuser:pwuser /project; runuser -u pwuser -- bash -lc "cd /project && npm run test:unit && xvfb-run -a npm run test:e2e"'
```

Три Linux skip: packaged smoke без Linux unpacked package и два macOS-only reopen
сценария (обычный и новый fallback). Это source build arm64/X11, не запуск AppImage
и не подтверждение native Arch Linux/Wayland.

Final diff inspection относительно snapshot независимой проверки: изменены только
`src/main/index.ts`, `tests/unit/quit.spec.ts`, `tests/e2e/shutdown.spec.ts` и этот отчёт.
Targeted diff сохранён в `repair1-targeted.patch`. Production изменение ограничено
очисткой registry после drain; recovery и owner guards не изменены. План, HEAD,
`package.json` и `package-lock.json` сохранены. Итоговые `git diff --check` и
`npm run format:check`: PASS (`repair1-final-checks.log`).

### Независимая verification после repair 1/5

Это фиксация уже выполненных проверок, не новая repair итерация. Источник результатов
tester — прочитанный отчёт:

```text
/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/independent-svg-repair1-Oql3Ib/verification-report.md
```

Указанные ниже журналы находятся рядом с этим отчётом; точные команды, окружение и
границы experiments приведены в нём. Это независимые результаты, не повторный запуск
проверок implementation agent при обновлении документа.

- **Reviewer: PASS** — по переданному результату независимого review. MAJOR watcher
  regression закрыта; real fallback → reopen → external edit → Save → unlink probe прошёл.
- **Tester: BLOCKED** для итоговой A1–A10 приёмки. Прежняя потеря watcher исправлена
  и независимо проверена; новых material implementation defects не продемонстрировано.
  Обязательная native-приёмка отсутствует; отдельный UNKNOWN failure не объявляется PASS.
- **Goal verifier: BLOCKED** — по переданному результату проверки цели; actionable
  недостающих изменений code/docs/tests не указано. Это не статус ACCEPTED.

| Независимая проверка | Фактический результат | Журналы |
| --- | --- | --- |
| Lint / format / node, web, E2E typecheck / build | PASS | `lint.log`, `format.log`, `typecheck.log`, `build.log` |
| Focused unit, первый запуск | **87 PASS / 1 FAIL** | `unit-focused.log` |
| Та же focused-команда без изменений | 88 PASS | `unit-focused-repeat.log` |
| Полный unit, macOS / Linux | 282 PASS на каждой платформе | `unit-full.log`, `linux-checks.log` |
| macOS focused / full E2E | 46 PASS / 146 PASS; свежий package | `e2e-focused-mac.log`, `mac-package.log`, `e2e-full-mac.log` |
| Linux focused / full E2E | 44 PASS / 2 skip; 143 PASS / 3 skip | `linux-checks.log` |
| Исходный настоящий 10-секундный fallback reproduction | PASS; watcher после session restore работает | `fallback-watch.log` |
| Legacy PNG IPC, late-dialog owner, реальный atomic rename при Quit | PASS | `edge-probes.log` |
| Batch selection 1/3, порядок 1→3, overwrite и progress | PASS | `batch-selection.log` |
| Независимый Docker build / checksums / artifact verification | PASS | `appimage-independent-build.log`, `checksums-independent.log`, `artifacts-independent.log` |
| Передаваемый artifact и полнота production manifest | PASS, совпадают все 87 файлов | `artifact-original.log`, `provenance.log` |

Новый fallback E2E независимо подтвердил recovery до закрытия, после reopen и после unlink.
Linux skips — два macOS-only сценария; в полном наборе также packaged smoke без Linux
unpacked package. Skip не считается PASS. Linux выполнялся как source build arm64/X11/Xvfb,
не как native Arch Linux/Wayland или AppImage runtime. Actual-exit oracle проверял
code 0 / signal null и исчезновение наблюдаемых descendants до harness cleanup.

**UNKNOWN сохраняется:** в первом focused unit-run упал
`tests/unit/fileWatcher.spec.ts:148`, сценарий
`repair1: watcher error unpublished, physical rename, failure`: `watch.changed`
не наблюдался за `vi.waitFor` (~1 s), spy получил 0 вызовов. Последующие 88/282 PASS
не отменяют этот FAIL и не устанавливают его причину. На основании зафиксированных
свидетельств классификация PRE_EXISTING или ENVIRONMENT для него не доказана.
Отдельный baseline timeout `tests/unit/docHandlers.spec.ts:262` в другом сценарии
не объясняет этот watcher failure. Tests, assertions и timeouts не ослаблялись;
дополнительная диагностика не подменяется предположением в этом отчёте.

Независимо подтверждены SHA-256 передаваемого AppImage
`cebffc82b496d6403937bcdc5a5aea0ca3c1edb0b562819c4641266b3ad0e01b`,
размер 128217171 bytes, mode 0755 и manifest
`d53cd623ed3cd6e45857865fa047f31d93d0bdd54a55d8ff8b4f4511dc983699`.
Отдельная независимая сборка в temp имеет SHA-256
`f4e34d7e7e7d519abb796669640b36abc37f662d6d36a421a7ea33a769de6449`
и размер 128217146 bytes: она не заменяла передаваемый файл; byte-reproducibility
не заявляется. Ни один AppImage не запускался, включая `--appimage-extract`.

### Проверки до repair

Каталог журналов в этой сессии:

```text
/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/
```

macOS arm64: Node `26.13.0`, npm `11.20.0`, Electron `45.2.1`.

| Команда | Результат | Журнал |
| --- | --- | --- |
| `npm run lint` | PASS | `png-lint-final.log` |
| `npm run format:check` | PASS | `png-format-final.log` |
| `npm run typecheck` | PASS, node/web/E2E | `png-typecheck-final.log` |
| `npm run test:unit` | 279 PASS, 22 suites | `png-unit-final3.log` |
| `npm run test:e2e` (с `MDE_PACKAGED_EXECUTABLE`, см. ниже) | 145 PASS, включая свежий macOS package | `png-e2e-final.log` |
| `npx playwright test tests/e2e/workspaceLayout.spec.ts` | 3 PASS | `png-layout-final2.log` |
| `git diff --check` | PASS | вывод пуст |

Свежий macOS package собран отдельно от `release/`, затем использован полным прогоном:

```bash
npx electron-builder --dir --mac --arm64 --publish never \
  -c.electronDist=node_modules/electron/dist \
  -c.directories.output=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/svg-mac-package
MDE_PACKAGED_EXECUTABLE='/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/svg-mac-package/mac-arm64/Mermaid Desktop Editor.app/Contents/MacOS/Mermaid Desktop Editor' npm run test:e2e
```

Build: PASS (`png-mac-package.log`); package имеет ad-hoc signature, без notarization.
Ранний полный прогон использовал существующий старый package, поэтому он не был
зачтён как проверка новой packaged-сборки; заключительный прогон использует путь выше.

Linux source E2E выполняются в отдельной копии, не из AppImage:
Docker `29.8.2`, образ `mcr.microsoft.com/playwright:v1.64.1-noble` arm64,
Node `24.21.0`, Xvfb, `xclip`, пользователь `pwuser`, `--init`.
Focused команда после build:

```bash
xvfb-run -a npx playwright test tests/e2e/export.spec.ts tests/e2e/shutdown.spec.ts tests/e2e/repair1.spec.ts tests/e2e/nextImprovements.spec.ts tests/e2e/repair3.spec.ts --max-failures=1
```

Результат: 34 PASS, 1 платформенный skip (macOS reopen); журнал `png-linux-nonroot.log`.
Это Linux arm64/X11 в контейнере, не native Arch Linux/Wayland и не проверка AppImage x86_64.

Затем в той же изолированной копии выполнен полный набор от `pwuser`:

```bash
npm run test:unit
xvfb-run -a npm run test:e2e
```

Результат: **279 unit PASS (22 suites), 143 E2E PASS, 2 skip**
(`png-linux-full.log`). Пропущены только существующий packaged smoke (нет Linux unpacked
package) и платформенный macOS reopen. `shutdown.spec.ts` на Linux прошёл с настоящим
закрытием основного окна при живом служебном окне; на macOS прошёл обычный Quit и reopen.

`shutdown.spec.ts` фиксирует PID + start time до действия и наблюдает новых descendants
до выхода. Успех требует exit code 0 без signal и исчезновения наблюдавшихся процессов.
Вызов общего harness cleanup находится только после assertion: SIGKILL fallback не
может превратить timeout в PASS. Проверены служебное окно, Save/Discard/Cancel,
повторный Quit, незавершённый render и batch с неизменённой следующей целью.
Windows orchestration покрыта unit tests; реальный Windows exit здесь не запускался.

### Промежуточные failures

- Ошибки адаптации TS/mocks и раннего quit test, ожидавшего flush уже через один microtask,
  исправлены; ожидание заменено проверкой observable single cleanup, не ослаблением гарантии.
- E2E foreignObject fixture первоначально использовала flowchart с `htmlLabels: false`.
  Заменена на существующий `journey.mmd`; assertion наличия `foreignObject` сохранён.
- Первый полный macOS E2E: 144 PASS / 1 FAIL (`workspaceLayout`, ожидание нескольких строк).
  После удаления PNG прежняя ширина toolbar перестала провоцировать перенос; обнаружено
  расширение grid по min-content. Исправлены одна CSS-колонка и размеры regression fixture,
  добавлен assertion ширины приложения. Порог минимальной высоты panes не снижен.
- Один полный unit run: 278 PASS / 1 FAIL в существующем watcher test
  `missing → rename того же inode` (не дождался `missing`). Причина однократного timeout
  не установлена; отдельные и последующие полные прогоны прошли. Этот тест не ослаблялся.
- Первая Linux установка зависимостей: `ECONNRESET`; повторная установка прошла.
  Root E2E затем не получили `firstWindow`: Electron utility/network process выдавал
  `Running as root without --no-sandbox is not supported`. Прогон остановлен после failures,
  diagnostic smoke подтвердил причину. Переход на non-root `pwuser` исправил окружение
  без изменения production sandbox или test assertions.
- Первая AppImage сборка была заменена повторной после заключительных admission/layout
  уточнений. Передаётся только итоговый артефакт и его итоговая сумма ниже.

## Артефакт и происхождение

```text
release/Mermaid-Desktop-Editor-0.2.0-linux-x86_64.AppImage
SHA-256: cebffc82b496d6403937bcdc5a5aea0ca3c1edb0b562819c4641266b3ad0e01b
Размер: 128217171 bytes
Права: -rwxr-xr-x
```

Исходный HEAD: `f7bea5d0a0e090e45c3494b23abf6e1547ac4ab4`, **dirty source**:
сборка включает незакоммиченные изменения этого этапа. Версия `0.2.0`, зависимости
и release workflow не менялись. Commit/push/release не выполнялись.

Команда сборки:

```bash
TMPDIR=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode \
MDE_DOCKER_IMAGE=mcr.microsoft.com/playwright:v1.64.1-noble \
MDE_DOCKER_CACHE=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/appimage-build-cache \
DOCKER_HOST=unix:///Users/krok/.orbstack/run/docker.sock \
ELECTRON_MIRROR=https://github.com/electron/electron/releases/download/ \
npm run dist:linux:docker
npm run checksums
npm run verify:artifacts
file release/Mermaid-Desktop-Editor-0.2.0-linux-x86_64.AppImage
stat -f '%Sp %z bytes' release/Mermaid-Desktop-Editor-0.2.0-linux-x86_64.AppImage
shasum -a 256 release/Mermaid-Desktop-Editor-0.2.0-linux-x86_64.AppImage
```

После production fix repair 1 AppImage пересобран той же командой.
Build: PASS (`repair1-appimage.log`). `npm run checksums` и `npm run verify:artifacts`:
PASS, 4 артефакта (`repair1-artifacts.log`). Контрольные суммы трёх файлов `0.1.0`
остались прежними. Прежний AppImage с SHA-256 `f56e40f0bf6d4f0299c93e4b394893ed2a182e83c9e097e11f5f6d24d4323dbb`
заменён, не является итоговым артефактом repair.
Внешнее чтение header дополнительно проверило ELF64 little-endian, machine 62 (x86_64),
AppImage type 2 (`AI\x02`) и executable bit. **AppImage не запускался**, в том числе
не использовался `--appimage-extract` (`repair1-provenance.log`).

Production source manifest (`src/**`, package/lock и build configs):
`repair1-source-manifest.txt`, SHA-256 содержимого manifest
`d53cd623ed3cd6e45857865fa047f31d93d0bdd54a55d8ff8b4f4511dc983699`.
После сборки hashes исходников повторно сопоставлены с manifest — совпадают.
Diff на момент сборки: `repair1-source.patch`. Последующие изменения
человекочитаемых отчётов не меняют production source manifest.

Исходный план сохранён: SHA-256 `docs/11-remove-png-plan/README.md` —
`d6171105297c8119411c3dba9d34eeb9c2054808dec4d4b13260186a2bb578ab`.

## Не закрытые критерии

Последующая диагностика единичного `fileWatcher.spec.ts:148` timeout завершена:
по 17 запусков final/baseline в разных режимах, включая stress-серию по 3 повтора,
прошли без воспроизведения. Причина исходного failure остаётся UNKNOWN; новые PASS
её не устанавливают. Журналы: `watcher-unknown-axuUWz/diagnostic-report.md`
в указанном выше временном каталоге.

- Независимые результаты repair 1/5 зафиксированы выше: reviewer PASS, tester и goal
  verifier BLOCKED. Совокупность запусков не описывается как «все PASS».
- По goal verification A1–A4, A7 и A9 удовлетворены; A6 удовлетворён на доступных
  платформах. A5 не имеет native Windows и native Arch Linux/Wayland runtime-подтверждения.
  Для A8 перечислены реально выполненные проверки и failures, а не заявлен общий PASS.
  A10 остаётся незакрытым обязательным пользовательским gate.
- Пользователь должен проверить итоговый AppImage со старым профилем на Arch Linux/Wayland:
  SVG file/clipboard/batch, обычное и фоновое закрытие крестиком, отсутствие оставшихся
  процессов, повторный запуск/сессию и Save/Discard/Cancel.
- До этого подтверждения статус **ACCEPTED не присваивается**.

## Последующий локальный релиз 0.3.0

По отдельному указанию пользователя подготовлен локальный релиз `0.3.0` с новым
тегом `v0.3.0` и сборкой AppImage из исходников этого тега. Версия синхронизирована
в `package.json` и `package-lock.json`; записи Unreleased перенесены в CHANGELOG 0.3.0.
Зависимости не обновлялись. Описанные выше артефакт 0.2.0 и dirty source manifest
остаются историческими свидетельствами этапа реализации, а не provenance релиза 0.3.0.
Локальный релиз не закрывает перечисленные ограничения native verification.
