# Mermaid Desktop Editor

[![CI](https://github.com/xav-developer/mermaid-desktop-editor/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/xav-developer/mermaid-desktop-editor/actions/workflows/ci.yml)
[![Последний релиз](https://img.shields.io/github/v/release/xav-developer/mermaid-desktop-editor)](https://github.com/xav-developer/mermaid-desktop-editor/releases/latest)
[![Лицензия](https://img.shields.io/github/license/xav-developer/mermaid-desktop-editor)](LICENSE)

Автономный кроссплатформенный редактор Mermaid-диаграмм: Electron + Vue 3 + TypeScript (strict) + CodeMirror 6. В текущих исходниках закреплена полная сборка `mermaid@12.4.1`.

Работает полностью offline: без сервера, аккаунта, телеметрии и сетевых запросов. Все ресурсы, включая движок Mermaid, входят в поставку.

[Скачать](https://github.com/xav-developer/mermaid-desktop-editor/releases/latest) · [План развития](ROADMAP.md) · [Сообщить об ошибке](https://github.com/xav-developer/mermaid-desktop-editor/issues/new/choose) · [Безопасность](SECURITY.md)

![Светлая тема](docs/screenshots/light.png)

---

## Возможности

Этот раздел описывает **текущие исходники**. Возможности опубликованной сборки
могут отличаться. См. [историю изменений](CHANGELOG.md), [отчёт о проверках](docs/10-next-improvements-verification/README.md)
и [ограничения этапа](docs/09-next-improvements/README.md).

- Редактирование `.mmd` / `.mermaid` с подсветкой синтаксиса, номерами строк, поиском/заменой, автоотступами и Undo/Redo.
- Только `.mmd` / `.mermaid`: Markdown больше не открывается и не сохраняется, включая пути через aliases на `.md`.
- Живой предпросмотр с задержкой 300 мс после ввода. Если рендер прервался, переключитесь на другую вкладку и вернитесь, чтобы повторить его без изменения текста.
- **34 встроенных примера**, включая `info`. В [матрице Mermaid](docs/mermaid-matrix.md) отдельно описаны три id вне галереи: `flowchart-elk`, `railroad`, `railroadPeg`.
- Масштабирование, панорамирование, «Показать целиком», светлая и тёмная темы.
- [Общий холст](#общий-холст) для просмотра всех открытых диаграмм в один ряд.
- Несколько вкладок, `Save` / `Save As`, подтверждение закрытия, восстановление сессии и crash-safe восстановление несохранённых буферов.
- Save All / Close Others / Close Saved с остановкой и сообщением о частичном результате; перестановка вкладок и навигация с клавиатуры.
- Настройки font size, wrap, indent, system/light/dark, ru/en; локальная галерея примеров закреплённого Mermaid.
- Видимые переключатели «Код» / «Диаграмма», отдельный sandbox DOM-процесс Mermaid с отменой и deadline в Main.
- Копирование текущей диаграммы в clipboard SVG.
- При внешнем изменении файла чистая вкладка обновляется автоматически. После выбора локальной версии при конфликте вкладка остаётся изменённой до сохранения. Если на диске обнаружена ещё одна версия, редактор снова предложит выбор.
- После сбоя основного окна редактор открывает его заново и предлагает доступные копии восстановления. При повторном сбое в течение пяти минут можно открыть журнал, перезапустить окно или выйти.
- Экспорт SVG: полная диаграмма независимо от zoom/pan, а не только видимая часть.
- Подтверждённый крестик/«Выход» на Linux/Windows запускает штатное завершение независимо от служебных окон. Начатые файловые операции завершаются до выхода; отмена закрытия сохраняет приложение. На macOS закрытие окна и Quit различаются.
- Безопасный рендеринг недоверенного Mermaid-кода: `securityLevel: strict`, CSP, sandbox renderer, санитизация SVG, запрет внешних ссылок и JS.

---

## Примеры

Откройте **«Примеры»**, чтобы посмотреть диаграмму и её код. Введите русское или английское название, имя файла или ключевое слово Mermaid, например `sequenceDiagram`. Поиск можно сузить до одной категории. Стрелки ↑/↓ меняют пример прямо из поля поиска. В списке Home/End переходят к первой и последней строке.

Нажмите **«Открыть в новой вкладке»** или Enter в поиске либо списке, чтобы создать несохранённую копию примера. Esc закрывает просмотр. Выбор строки оставляет рабочие вкладки без изменений.

Диаграмма строится локально для выбранного примера. При занятом процессе рендеринга изображение может появиться позже кода. Открыть пример можно сразу, в том числе при ошибке предпросмотра.

## Переход с Mermaid 12.2.0 на 12.4.1

Заголовки `agentflow` и `agentflow-beta` обозначают один тип диаграммы. Подсветка и подсказки работают для обоих. Для совместимости с `12.2.0` оставьте `agentflow-beta`, как в примере из галереи.

В `flowchart` идентификатор ребра (edge ID перед `@`) больше не может содержать символы `[ ] ( ) { } |`. Если Mermaid сообщает об ошибке в таком ID, замените, например, `A one(1)@--> B` на `A e1@--> B` и обновите все ссылки на `one(1)` в этой схеме. Скобки вокруг подписи узла допустимы: `A[Alpha]e1@-->B`. Редактор не исправляет исходник автоматически.

## Общий холст

Нажмите **«Общий холст»**, чтобы проследить один процесс по схемам нескольких сервисов. Все открытые вкладки появятся слева направо, новые файлы добавятся справа. Перетащите схему за заголовок, чтобы изменить порядок. Порядок на холсте и во вкладках всегда совпадает.

Нажатие на схему выделяет её рамкой и переключает редактор кода на соответствующий документ. Чтобы перейти к схеме за пределами экрана, выберите её вкладку. Для перемещения всего ряда потяните за фон или тело схемы. Масштаб и «Показать целиком» действуют на весь ряд. Копирование SVG и экспорт относятся только к выбранной схеме.

Повторное нажатие **«Общий холст»** возвращает обычный предпросмотр. При следующем запуске приложение открывается в обычном режиме.

## Проводник

«Файл → Открыть папку…» добавляет корень в общее дерево; «Открыть файл…» остаётся отдельным
диалогом с поддержкой только `.mmd` и `.mermaid`. Проводник показывает все обычные
папки и только `.mmd` / `.mermaid` без учёта регистра. Ссылки на каталоги показаны,
но не раскрываются; ссылки на файлы используют обычное открытие вкладок.

Кнопка **«Проводник»** независимо показывает/скрывает дерево. Разделитель меняет
ширину мышью либо стрелками, Home/End. Список корней, ширина и видимость сохраняются
между запусками; выбор и раскрытие — при скрытии в текущем окне. Области кода и
диаграммы сохраняют своё соотношение, хотя бы одна из них всегда видима.

Компактное дерево в стиле VS Code использует локальные SVG-иконки, направляющие
вложенности и отдельные состояния hover, selection, focus и активного документа
в светлой/тёмной теме. Кнопки используют общие варианты приложения, не отдельный
дизайн проводника. Это панель приложения, не native Finder/Explorer.
Раскрытая пустая папка не показывает текст или строку-заполнитель. Loading,
ошибка и retry сохраняются; появившийся Mermaid-файл добавляет watcher.

Одинарное нажатие на основную строку только выбирает папку или файл, без открытия
документа. Двойное нажатие открывает/активирует файл либо переключает папку;
Enter выполняет то же действие. Имя, иконка и свободная область строки равнозначны.
Стрелка папки переключает первый уровень одинарным нажатием; двойное нажатие
на неё также переключает только один раз. Ошибка, loading detail и retry не
активируют строку. В заголовке
**«Развернуть ветку» / «Свернуть ветку»** действуют от выбранной папки, включая
вложенные каталоги. При выборе файла команды недоступны. Сворачивание, скрытие
или удаление корня отменяют пересекающийся обход; ошибки доступны для повторной загрузки.
Клавиатура дерева: ↑/↓, ←/→, Home/End, Enter. Отметка активного документа отличается
от выбора папки. Корень показан как имя и сокращённый путь в скобках; полный путь доступен в подсказке и accessible name. Недоступный корень можно загрузить повторно или убрать.

Открытие файла активирует существующую вкладку без дубликата, в том числе при вложенных корнях. Удаление корня из проводника не закрывает вкладки и не изменяет файлы. Из набора argv/drop добавляются все распознанные папки; ошибки отдельных папок сообщаются независимо, файлы продолжают открываться. Изменения отображаемых каталогов
отслеживаются отдельно от watcher открытых документов.

Границы и фактические результаты проверок: [история проводника](docs/14-file-explorer-verification/README.md),
[оформление и действия](docs/16-explorer-appearance-verification/README.md),
[согласованность UI и форматов](docs/18-ui-consistency-verification/README.md).

## Установка

Готовые артефакты публикуются в GitHub Releases: **https://github.com/xav-developer/mermaid-desktop-editor/releases/latest**

Репозиторий: **https://github.com/xav-developer/mermaid-desktop-editor**. CI: GitHub Actions (`ci.yml`, `release.yml`).

> **Сборки без Developer ID/notarization и Authenticode.** macOS использует ad-hoc подпись, поэтому macOS и Windows
> покажут предупреждение при первом запуске. Это ожидаемо, а не ошибка; как обойти — в разделе
> «Неподписанные сборки» ниже. Контрольные суммы — `SHA256SUMS.txt`.

| Платформа | Файл |
| --- | --- |
| macOS (Apple Silicon, arm64) | `Mermaid-Desktop-Editor-<версия>-mac-arm64.dmg` (внутри `.app`) |
| Linux (x86_64) | `Mermaid-Desktop-Editor-<версия>-linux-x86_64.AppImage` |
| Windows (x86_64) | `Mermaid-Desktop-Editor-<версия>-win-x64.exe` (portable) |

Контрольные суммы — `SHA256SUMS.txt`. Проверка на macOS/Linux:

```bash
shasum -a 256 -c SHA256SUMS.txt   # macOS
sha256sum -c SHA256SUMS.txt       # Linux
```

Node.js, npm и Mermaid CLI для запуска **не требуются**.

### Неподписанные сборки

Релиз публикуется без Developer ID/notarization и Authenticode. Это ожидаемо, а не ошибка:

**macOS.** Перетащите приложение в «Программы», затем снимите карантин:

```bash
xattr -dr com.apple.quarantine "/Applications/Mermaid Desktop Editor.app"
```

Либо: «Системные настройки → Конфиденциальность и безопасность → Всё равно открыть».

**Windows.** SmartScreen → «Подробнее» → «Выполнить в любом случае». Portable `.exe` распаковывает ресурсы во временный каталог при запуске — это нормально.

**Linux.** Укажите версию скачанного AppImage и сделайте файл исполняемым:

```bash
file="Mermaid-Desktop-Editor-0.1.0-linux-x86_64.AppImage"
chmod +x "$file"
./"$file"
```

AppImage требует FUSE. Если FUSE нет:

```bash
./"$file" --appimage-extract-and-run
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
| Сохранить всё | `⌘/Ctrl+Alt+S` |
| Закрыть остальные / сохранённые | `⌘/Ctrl+Alt+W` / `⌘/Ctrl+Alt+Shift+W` |
| Вкладки (focus на вкладке) | `←/→`, `Home/End`; с `Shift` — перестановка |
| Закрыть вкладку | `⌘/Ctrl+W` |
| Отменить / Повторить | `⌘/Ctrl+Z` / `⌘/Ctrl+Shift+Z`; также `Ctrl+Y` для Redo, без native yank |
| Найти | `⌘/Ctrl+F` |
| Найти и заменить | `⌘/Ctrl+Alt+F` |
| Увеличить / Уменьшить | `⌘/Ctrl+=` / `⌘/Ctrl+-` |
| Сбросить масштаб | `⌘/Ctrl+0` |
| Показать целиком | `⌘/Ctrl+Shift+0` |
| Переключить тему | `⌘/Ctrl+Alt+T` |
| Вырезать / Копировать / Вставить | стандартные |

---

## Разработка

Требования для разработки: **Node.js 22 от 22.22.2, 24 от 24.15.0 или 26 и новее**, npm 11+.

```bash
npm ci
npm run dev          # Electron + Vite с HMR
```

Полезные команды:

```bash
npm run typecheck    # tsc (main/preload) + vue-tsc (renderer), strict
npm run lint         # ESLint 10 (flat config)
npm run format       # Prettier
npm run test:unit    # Vitest
npm run test:e2e     # Playwright + Electron (сборка + E2E)
npm run build        # typecheck + electron-vite build → out/
```

### Сборка релизов

#### Команда OpenCode

Проектная команда `/release-build [commit] [macos linux windows]` собирает
отдельный snapshot Git commit и размещает результаты по версиям и сборкам:

```text
/release-build                          # HEAD, все три платформы
/release-build 812e18e                  # указанный commit, все три платформы
/release-build HEAD macos linux         # только macOS и Linux
/release-build linux windows            # HEAD, только Linux и Windows
```

Без commit используется `HEAD`; без списка платформ — все три.
macOS arm64 сохраняется только как `.app`, Linux x86_64 — `.AppImage`,
Windows x64 — portable `.exe`.
macOS требует macOS host; Linux/Windows собираются штатными Docker scripts.

Результат: `release/<версия>/<commit>/{macos-arm64,linux-x86_64,windows-x64}/`,
`build.json`, общий `SHA256SUMS.txt` и `logs/`. Повторный запуск создаёт отдельный
каталог с suffix `-rebuild-<UTC-время>`. Версия читается из выбранного commit,
uncommitted изменения в сборку не попадают. Старые сборки не перезаписываются.
Проверки и ошибки фиксируются отдельно по платформам; partial build не считается
полностью успешным.

Команда определена в [`.opencode/commands/release-build.md`](.opencode/commands/release-build.md)
и вызывает project-local tool `tools.release.build(...)` в Code Mode из
[`.opencode/plugins/release-build/`](.opencode/plugins/release-build/). Tool
запускает постоянный [`scripts/release-build.mjs`](scripts/release-build.mjs),
не генерируя build-код. Вызов блокируется до завершения сборки (обычно 2–10+ минут),
показывает прогресс по платформам и возвращает структурированный результат:
статус, версию, commit, абсолютные пути артефактов, проверки и ошибки. Агенту
не нужно вручную разбирать `build.json` и логи. Тот же процесс доступен без агента:

```bash
npm run release:build -- HEAD macos linux
npm run release:build -- 34e82f9 linux --dry-run
npm run test:release-build
```

`--dry-run` разрешает commit и показывает версию, платформы и базовый путь результата
без установки зависимостей, Docker и создания сборки. Script запускается из текущего
рабочего дерева, а исходники приложения и lockfile берутся из выбранного commit.
Поэтому можно собирать старые commits, в которых самого script ещё не было.

Выполнение последовательное; ошибки одной платформы не скрываются и не мешают
остальным. Ненулевой exit code означает `partial` или `failed`. Для старых packaged
tests конечная `.app` доступна через symlink во временном snapshot, исходник теста
не меняется. Windows payload проверяется без запуска EXE: Docker устанавливает
`p7zip-full` и извлекает вложенное x64-приложение. Нужен доступ к Debian repositories.
AppImage и Windows EXE не запускаются.

Это фиксированный алгоритм сборки, не гарантия побайтовой воспроизводимости:
подписи, timestamps, registry/mirror, Docker tags и системные build tools могут
влиять на результат. Версия runner, команды, проверки и ошибки фиксируются в
`build.json` и логах. README в `release/` не создаётся.

#### Прямые команды npm

Эти команды используют текущее рабочее дерево и прежний плоский `release/`.
Для структуры по commit и macOS `.app` используй `/release-build`.

```bash
npm run dist:mac     # macOS arm64  → release/*.dmg
# Для команд :local заранее подготовьте node_modules/electron/dist
# после npm ci, пока доступна сеть или заполнен кэш Electron:
npx install-electron --no
npm run dist:dir:local   # распакованное приложение для проверки
npm run dist:mac:local   # dmg из локального Electron
npm run dist:linux   # Linux x86_64 → release/*.AppImage
npm run dist:win     # Windows x64  → release/*.exe (portable)
npm run checksums        # release/SHA256SUMS.txt
npm run verify:artifacts # проверка сигнатур файлов и SHA-256
```

`electron-builder` конфигурируется в `electron-builder.yml`. Иконки — `build/icon.{icns,ico,png}`, генерируются `node scripts/generate-icons.mjs` (нужен macOS + Chromium).

> **Примечание о среде сборки.** Создание `.dmg` требует системного `hdiutil` (macOS). В ограниченных sandbox-средах он может быть недоступен — `.dmg` собирается в GitHub Actions (`.github/workflows/release.yml`). Распакованное `.app` проверяется локально тестом `tests/e2e/packaged.spec.ts`.

### Кросс-сборка Linux/Windows через Docker

Если локальная ОС не совпадает с целевой, артефакты можно собрать в контейнере:

```bash
npm run dist:linux:docker   # Linux x86_64 AppImage
npm run dist:win:docker     # Windows x64 portable exe
```

Скрипт `scripts/build-docker.mjs`:

- копирует репозиторий во временный каталог (локальные `node_modules/out` не затрагиваются);
- запускает `npm ci`, `npm run build` и `electron-builder` в `node:24.22.0-bookworm-slim`;
- на arm64-хосте для Windows дополнительно ставит multiarch `libc6/libstdc++6/zlib1g` (нужно для NSIS);
- копирует артефакт в `release/` и пересчитывает `SHA256SUMS.txt`.

Требуется Docker. Кэш Electron/electron-builder — `MDE_DOCKER_CACHE` или `/tmp/mde-docker-cache`,
зеркало Electron — `ELECTRON_MIRROR` (по умолчанию `npmmirror.com`).

---

## Ограничения текущих исходников

1. `.md` не поддерживается ни одним способом открытия/сохранения. Legacy recovery не преобразуется в Mermaid: полный текст остаётся в поле `content` исходного JSON. Диалог показывает выбираемый путь к JSON, restore недоступен; закрытие диалога, перезапуск и возраст не удаляют копию. Удаление возможно явной кнопкой «Удалить».
2. Автоматический rename определяется по уникальной dev/ino identity внутри родительского каталога. Hard links и перемещения вне него требуют явного выбора файла.
3. Diff показывает несколько участков с ограничением входа, числа шагов и суммарного вывода; автоматического слияния нет. Выбор относится к показанной версии.
4. Cursor/scroll/manual preview сохраняются в session без исходного текста. Старые неподдерживаемые recent/session paths отбрасываются по одному, не мешая Mermaid-документам. Undo не сериализуется. Read-side migration старого view metadata поддерживаемых записей сохранена.
5. Recovery может потерять до 10 секунд последних правок при жёстком завершении процесса; буферы больше 5 МБ не автосохраняются.
6. В `.mmd`/`.mermaid` переносы нормализуются к выбранному EOL, BOM сохраняется. Пользовательские `.md` не изменяются и не удаляются.
7. **ZenUML** требует внешнего плагина, которого нет в поставке. Для ABNF используйте `railroad-abnf-beta`: отдельный заголовок `abnf` не распознаётся.
8. Экспорт и clipboard поддерживают только SVG. UI экспорта Markdown-блоков удалён; существующий batch IPC не расширяет поддержку форматов документов. Старые PNG-настройки игнорируются без сброса профиля и исчезают при следующем сохранении. Это удаление функции, не исправление PNG на Wayland.
9. Просмотрщики без поддержки `<foreignObject>` могут не показать подписи в SVG для `journey`, `swimlane` и `eventmodeling`. В экспортированном `info` [обрезается правая половина номера версии](docs/43-mermaid-upgrade-verification/info-defect.md). В предпросмотре номер виден целиком.
10. Нет автообновлений, плагинов, облачной синхронизации и мобильных версий.
11. UI ru/en; upstream Mermaid diagnostics и native OS chrome не переводятся приложением.
12. Deadline Mermaid не hard-real-time: Main/ОС, передача и вставка SVG добавляют задержку. Отдельный host требует памяти и холодного запуска после принудительной отмены.
13. Для обычных сборок не используются Developer ID, notarization и Authenticode. Перед публикацией требуется ручная проверка дистрибутивов на трёх ОС.
14. Linux: подавлена активация меню приложения через bare Alt; проверены Openbox/X11 и Alt+Shift. Команды оконного менеджера (например, Alt+Space) не изменяются. Исходная пользовательская DE/Wayland-среда ещё не проверена.
15. Electron 45 имеет дефект standard SVG clipboard readback; приложение записывает native SVG и text/plain. Тесты используют native SVG readers macOS, Linux (`xclip`) и Windows (`GetClipboardData`), без plaintext fallback. Actual roundtrip проверен на macOS и Linux/Xvfb с изначально пустым clipboard; Windows и сторонние SVG consumers требуют отдельной проверки. Протоколы и ограничения Linux — в docs/10.

### Открытие извне и ассоциации

Текущие исходники принимают argv, macOS `open-file`, повторный запуск и drop файлов.
Main проверяет формат, renderer активирует уже открытый документ без замены dirty buffer.
Новые package associations содержат только `.mmd`/`.mermaid`; macOS metadata
использует `Alternate`. Ассоциации `.md`, сохранённые ранее самой ОС, автоматически
не очищаются. Проверка Main всё равно отклоняет такие запросы.
Linux AppImage содержит MIME/desktop metadata; интеграция зависит от desktop environment:
нужно вручную зарегистрировать стабильный путь AppImage через выбранный file manager.
Windows portable не является installer и не регистрирует associations: использовать
«Открыть с помощью» со стабильным расположением portable EXE, не с временным unpacked EXE.
Фактические проверки поддерживаемых поставок и ограничения N05/N16 — в docs/10.

---

## Безопасность и конфиденциальность

- Renderer: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; файловые операции только через типизированный `window.api` → IPC → Main.
- CSP: `default-src 'none'; script-src 'self'; connect-src 'none'; …`; фильтр сетевых запросов в Main отменяет любые http(s)-запросы.
- Mermaid: `securityLevel: 'strict'`, `suppressErrorRendering`, `htmlLabels: false`, лимиты `maxTextSize`/`maxEdges`; итоговый SVG дополнительно санитизируется (удаляются `<script>`, `on*`, `javascript:`, внешние `href`, `@import`).
- Содержимое документов **не отправляется в сеть** и не пишется в логи.
- Локальные данные приложения: `settings.json`, `recovery/*.json`, `logs/*` в каталоге `userData`.

---

## Тестирование

[CI](.github/workflows/ci.yml) проверяет код, типы, unit-тесты, скрипты сборки и форматирование.
На Linux и Windows перед E2E выполняются файловые тесты, на macOS — весь набор unit-тестов,
включая проверки, доступные только на macOS. При отправке изменений в `main` и ручном запуске
CI также собирает и проверяет Linux AppImage. В E2E проверяется отсутствие внешних запросов
главного окна и процесса рендера от старта до успешного экспорта SVG.

[Релизный workflow](.github/workflows/release.yml) собирает пакеты для трёх ОС
и загружает их с `SHA256SUMS.txt` в черновик GitHub Release. После ручной проверки
требуется [отдельное подтверждение публикации](docs/32-release-readiness/release.md).

```bash
npm run test:unit
npm run test:e2e
```

---

## Документы

- [Участие в разработке](CONTRIBUTING.md), [политика безопасности](SECURITY.md), [история изменений](CHANGELOG.md).
- [План развития](ROADMAP.md), [ревью перед v0.5.0](docs/31-comprehensive-review/README.md) и [подготовка выпуска](docs/32-release-readiness/README.md).
- [Правила ведения документации](docs/README.md) и [хронология проекта](docs/).
- [ТЗ](docs/00-business/README.md), [анализ](docs/01-analysis/README.md), [спецификация](docs/02-specification/README.md) и [трассировка требований](docs/03-traceability/README.md).
- [План реализации](docs/04-implementation-plan/README.md) и [отчёт о приёмке](docs/05-acceptance-report/README.md).
- [Матрица типов диаграмм](docs/mermaid-matrix.md), [сравнение Mermaid 12.2.0 и 12.4.1](docs/43-mermaid-upgrade-verification/README.md) и [проверки интерфейса](docs/18-ui-consistency-verification/README.md).
- [Переход на публичный репозиторий](docs/29-public-ci/README.md) и [проверка CI на трёх ОС](docs/30-ci-verification/README.md).

---

## Лицензия

MIT — полный текст в [`LICENSE`](LICENSE) и в окне «О программе». Сторонние компоненты — см. [`LICENSES.md`](LICENSES.md).
