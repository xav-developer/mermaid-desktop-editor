# Changelog

Все заметные изменения проекта **Mermaid Desktop Editor**.

Формат основан на [Keep a Changelog](https://keepachangelog.com/ru/1.1.0/),
версионирование — [Semantic Versioning](https://semver.org/lang/ru/).

Даты версий отражают изменения исходного кода. Готовые сборки доступны в [GitHub Releases](https://github.com/xav-developer/mermaid-desktop-editor/releases).

## [Unreleased]

## [0.5.0] — 2026-12-23

### Fixed

- После выбора локальной версии при конфликте вкладка остаётся изменённой. Закрытие и выход требуют решения о сохранении.
- Save и Save All останавливаются, если перед записью обнаружена другая версия файла, в том числе после предыдущего подтверждения.
- Открытие нескольких файлов учитывает ранние уведомления об изменении, переименовании и удалении.
- При сбое основного renderer открывается новое окно с доступными данными сессии и восстановления. Повторный сбой за пять минут требует решения пользователя.

### Security

- Для ссылок в SVG разрешены локальные фрагменты, для изображений также разрешены встроенные PNG, GIF, JPEG и WebP.
- Обновлены DOMPurify, Vite и транзитивные зависимости инструментов разработки и упаковки.

### Changed

- Репозиторий стал публичным.
- [Релизный workflow](.github/workflows/release.yml) сверяет три дистрибутива и `SHA256SUMS.txt` в черновике. Публикация требует отдельного подтверждения после ручной проверки.
- В [CI](.github/workflows/ci.yml) выполняются тесты скриптов сборки, все unit-тесты macOS и проверка автономной работы при экспорте SVG.
- Чтение документа и проверка hash ограничены размером и повторяются при обнаруженном изменении файла;
  watcher повторно проверяет недостоверное наблюдение, а Save не считает ошибку проверки отсутствием файла.

### Added

- Полный текст лицензии приложения доступен в окне «О программе» без подключения к сети.
- В ресурсы приложения включены тексты лицензий и уведомлений для собранных модулей, Electron, Chromium и Node.js.

## [0.4.0] — 2026-11-30

### Changed

- Проводник поддерживает несколько независимых корней, показывает сокращённый путь, позволяет убрать или повторно загрузить отдельный корень и восстанавливает их список.

- Документы ограничены `.mmd` / `.mermaid` на общей Main admission, включая
  canonical aliases. Markdown удалён из Open/Save As, live IPC, UI блоков и новых
  package associations; старые recent/session paths фильтруются независимо.
- Legacy unsupported recovery сохраняется побайтово в JSON без автоматической
  конвертации, migration rewrite или age prune. Диалог показывает точный путь
  к исходному тексту и недоступность restore; Mermaid ACK-before-drop сохранён.
- Пустая раскрытая папка не показывает placeholder; loading/error/retry и watcher
  сохраняются. Кнопки проводника используют общие compact-icon/tree-chevron варианты.
- «Вписать» переименовано в «Показать целиком»; узкий preview переносит actions
  и предоставляет локальную прокрутку без изменения Fit.
- Переход 0→1→0 вкладок не сдвигает toolbar/workspace: общая минимальная высота
  TabBar 40 px, штатные overflow и toolbar wrap сохранены.
- Компактный проводник в стиле VS Code: локальные SVG, направляющие вложенности,
  icon header, раздельные состояния selection/focus/active document в обеих темах.
- Одинарное нажатие только выбирает строку. Двойное открывает/активирует файл либо
  переключает папку; Enter эквивалентен двойному нажатию. Chevron переключает один
  раз, в том числе при двойном нажатии; retry и сообщения не активируют строку.

### Added

- Многокорневой проводник `.mmd` / `.mermaid`, отдельный диалог открытия папки,
  папки из argv/drop и меню; открытие файлов использует существующие вкладки.
- Независимая кнопка «Проводник», доступный разделитель, сохранение корня,
  видимости и ширины без изменения document session.
- Разворачивание/сворачивание выбранной ветки, отменяемый lazy обход, клавиатура,
  ru/en, отдельная отметка активного документа.
- Наблюдение отображаемых каталогов, retry ошибок, защита от stale IPC и обхода
  symlink-каталогов; закрытие подписок включено в существующий shutdown drain.

## [0.3.0] — 2026-11-13

Локальный релиз с тегом `v0.3.0`. AppImage собирается из исходников тега;
публикация в GitHub выполняется отдельно.

### Removed

- PNG-экспорт, копирование PNG, PNG batch, масштаб/фон в настройках, preload/IPC и скрытые окна растеризации. PNG assets и security MIME сохранены. Это удаление функции по запросу пользователя, не исправление PNG на Wayland.

### Changed

- SVG-only диалог, clipboard и batch без выбора формата; полная диаграмма независимо от zoom/pan. Legacy PNG-поля профиля игнорируются без сброса остальных настроек и исчезают при следующем save.
- Основная grid-колонка ограничена шириной viewport: сокращённая SVG-only панель сохраняет перенос кнопок при увеличенном UI zoom, без расширения окна по min-content.
- Из `f7bea5d`: release preflight сверяет тег с версией и успешным CI точного commit, сборка использует разрешённый SHA, перед публикацией тег проверяется повторно. Upload ограничен релизными файлами; отсутствие артефактов считается ошибкой. Workflow здесь не публиковался.

### Fixed

- Подтверждённое закрытие главного окна Linux/Windows инициирует штатный Quit независимо от служебных окон. Один cleanup ждёт начатые файловые mutations, закрытия watcher'ов и settings/logger flush. Cancel не запускает cleanup, повторный Quit и fallback Wait не обходят подтверждение; macOS close/reopen отличается от Quit.
- Ошибка rejected IPC копирования SVG отображается toast; устаревший PNG payload явно отклоняется.
- Из `f7bea5d`: Shift+Mod+Z использует native CodeMirror Redo, если structural router не обработал команду; focus синхронизирует DOM selection перед native input. Повторный Quit ждёт settings/logger flush (shutdown protocol дополнен в этом этапе).

Native приёмка новой сборки на Arch Linux/Wayland остаётся отдельным обязательным шагом пользователя. Исторические результаты ниже её не подтверждают.

## [0.2.0] — 2026-11-12

### Added

- По сравнению с v0.1.0: lossless Markdown fences, выбор версии
  через diff, восстановление cursor/scroll, UI ru/en, безопасный rename/rebind.
- docs09: настройки редактора, галерея, массовые Save/Close, перестановка вкладок,
  структурные Markdown-операции и ограниченная межблочная история, per-block workspace,
  identifiers/snippets flowchart/graph/sequenceDiagram/classDiagram, несколько diff hunks,
  clipboard и пакетный экспорт. Границы и фактическая проверка — docs/10.
- Приём файлов через argv/open-file/повторный запуск/drop; association metadata macOS/Linux.
- Видимые переключатели областей «Код» и «Диаграмма».
- Файл `LICENSE` (MIT) в корне репозитория: GitHub определяет лицензию автоматически, а условия
  использования больше не зависят от формулировок в `README.md` и `LICENSES.md`.
- `SECURITY.md` — политика сообщения об уязвимостях и область ответственности.
- Шаблоны issue (bug report, feature request) и шаблон pull request.
- `CHANGELOG.md` (Keep a Changelog).

### Changed

- Выпадающий селектор вкладок удалён по запросу пользователя; обычные вкладки и навигация сохранены.
- Незавершённые платформенные проверки и подписи исключены из плана со статусом «Не реализовано»;
  release workflow использует неподписанные сборки с явным описанием ограничений.
- `README.md`: убрано упоминание закрытого репозитория; предупреждение о неподписанных сборках
  вынесено перед таблицей платформ.
- `docs/`: процессные шаги, статусы документов и контрольные точки переформулированы нейтрально.

### Fixed

- Устранено растягивание общей панели кнопок: свободную высоту занимает рабочая область.
- Собственный Save больше не создаёт ложный watcher-конфликт; сохраняются внешние версии,
  новые правки и recovery. Устаревший диалог закрывается, новая версия конфликта остаётся доступной.
- После временного отказа rebind повторная попытка восстанавливает привязку к переименованному файлу.
- Экспорт имеет отдельную нормализацию расширения и подтверждение окончательного пути,
  защиту открытых source aliases, резервацию цели и повторную проверку binary version.
- Общий расчёт PNG учитывает physical px/DIP; устранено обрезание SVG на HiDPI.
- REPAIR1 docs09: plaintext Markdown в session заменён SHA-256 и sparse views с migration
  legacy settings/recovery; сохранён domain файлов до 10 MiB без per-block cutoffs.
- Structural Undo согласован с native CodeMirror history; restored states применяют текущие
  настройки и сохраняют source block view. Отменённые edits не возвращаются через старый Redo.
- Wide SVG не ограничивается raster dimensions; wide PNG допускает downscale. Identifiers
  внутри quoted labels не предлагаются как объявления.
- REPAIR2 docs09: canceled native Redo блокируется до применения transaction; concurrent open
  разделяет admission, recovery получает dirty/view до публикации вкладки. Исключены identifiers
  из unquoted shape labels. Batch поддерживает длинные basename с ограниченным UTF-8 stem;
  ошибка запуска отличается от отмены выбора папки. Linux clipboard tests учитывают пустой clipboard.
- REPAIR3 docs09: watcher updates применяются к pending admission во время hash; до structure
  Redo остаётся per-block. Ctrl+Y выполняет только app Redo, без native macOS yank. Multiline
  labels не дают ложных identifiers; native clipboard restore явно очищает созданные тестом formats.
- REPAIR4 docs09: OpenDialog регистрирует watcher ownership всех snapshots до ожидания
  первого admission, сохраняя порядок публикации. Apostrophe в Mermaid label/alias больше
  не блокирует completion после закрытия label или перехода на следующую строку.
- Mermaid выполняется в отдельном sandbox DOM host; отмена/deadline контролируются Main,
  обычный privileged IPC отклоняет host и subframes.
- Tabs больше не используют отрицательный нижний margin; активная вкладка прокручивается
  только горизонтально. Pan предотвращает выделение и native drag в preview.
- Linux-only подавление активации меню через bare Alt; native X11/Openbox проверка
  сохраняет Alt+Shift и Ctrl+Alt-команды. WM bindings и неизвестная пользовательская
  DE/Wayland-среда не объявляются исправленными.

### Verification

- Исторический этап docs07 после repair4: independent reviewer PASS, tester PASS
  (93 unit / 60 E2E), goal BLOCKED по ручному smoke трёх ОС и реальным подписям.
- Новый этап docs09: результаты отдельно в docs/10; исторические числа не являются
  подтверждением новой реализации. Версии зависимостей не изменены.
- Save/watcher: независимые reviewer/tester PASS и goal ACCEPTED; 218 unit, 139 E2E,
  включая свежую package-сборку на macOS. Проверки CI релиза выполняются отдельно.

## [0.1.0] — 2026-11-01

Первая сборка MVP: репозиторий проекта, зелёный CI на macOS/Linux/Windows,
опубликованный релиз с артефактами для трёх платформ.

### Added

- Автономный редактор Mermaid-диаграмм: Electron 45, Vue 3, TypeScript strict,
  CodeMirror 6, официальный `mermaid@12.2.0`.
- Live preview с debounce 300 мс, защитой от гонок устаревших рендеров, таймаутом
  и понятными ошибками без потери текста.
- Все **33 типа диаграмм** `mermaid@12.2.0` + служебный `info`; версионированная
  матрица и 34 фикстуры с проверкой рендера.
- Вкладки, создание/открытие/сохранение/Save As, подтверждение закрытия,
  восстановление сессии и crash-safe восстановление несохранённых буферов.
- Отслеживание внешних изменений файлов: автообновление чистого буфера и
  безопасный выбор при конфликте (reload / keep / disk copy).
- Экспорт SVG и PNG: полная диаграмма, масштаб 1×/2×/3×, фон темы/белый/прозрачный;
  PNG рендерится через скрытое окно Chromium (корректно для `foreignObject`).
- Светлая и тёмная темы, масштабирование, панорамирование, Fit to Screen,
  сохранение раскладки и темы между запусками.
- Подсветка синтаксиса Mermaid, номера строк, поиск/замена, Undo/Redo,
  автоотступы и автодополнение.
- Меню File/Edit/View/Help с платформенными сочетаниями клавиш, About с версией Mermaid.
- Безопасность: `contextIsolation`, `nodeIntegration:false`, `sandbox`, CSP,
  фильтр сетевых запросов, блокировка навигации, `securityLevel: strict`,
  санитизация SVG и запрет внешних ссылок.
- Тесты: 51 unit (Vitest) и 35 E2E (Playwright + Electron), включая матрицу
  диаграмм, конфликты файлов, recovery, экспорт, безопасность и производительность.
- CI/CD: GitHub Actions с lint/typecheck/unit, E2E и сборкой на macOS arm64,
  Linux x86_64 и Windows x64; release-workflow публикует `.dmg`, `.AppImage`,
  portable `.exe` и `SHA256SUMS.txt`.
- Кросс-сборка Linux/Windows в Docker (`npm run dist:linux:docker`, `dist:win:docker`)
  и проверка артефактов (`npm run verify:artifacts`).
- Документация: анализ ТЗ, техническая спецификация, матрица трассируемости
  100 требований P0, план реализации, матрица Mermaid, отчёт о приёмке, README,
  LICENSES.md.

### Fixed

- Настройки (тема, раскладка) не сохранялись: Vue reactive proxy не клонировался
  через IPC. Отправляется снимок обычного объекта; тема применяется к DOM при старте.
- Приложение зависало при закрытии: конфликт quit-протокола и закрытия окна;
  переработаны `before-quit`/`close-response`, добавлена отмена закрытия.
- PNG-экспорт падал на диаграммах с `foreignObject` (`SecurityError`, tainted canvas);
  растеризация перенесена в Main через `capturePage`.
- SVG kanban не разбирался из-за `xlink:href` без `xmlns:xlink`; добавлена
  нормализация перед санитизацией.
- Тема CodeMirror не применялась при создании новой вкладки; исправлено
  переприменением темы к сохранённым состояниям.
- Панель предпросмотра не растягивалась на всю ширину; исправлена flex-раскладка.
- Запись в файл «только для чтения» обходила режим через `rename`;
  добавлена проверка прав перед атомарной записью.
- Упакованное приложение не запускалось: ESM-зависимость `chokidar`
  не попадала в asar; теперь бандлится в Main.
- `node_modules` попадали в asar (~102 МБ); исключены — asar ≈ 10 МБ.
- Windows E2E: аварийное завершение и redo-комбинация учтены платформенно
  (`taskkill /T /F`, `Ctrl+Y`).

### Security

- Renderer изолирован от Node.js и файловой системы; все операции — через
  типизированный `window.api` и валидацию в Main.
- CSP `default-src 'none'; script-src 'self'; connect-src 'none'` и отдельная
  сессия без сети для PNG-захвата.
- Недоверенный Mermaid-код не исполняет JS, не создаёт внешних ссылок и не
  читает локальные файлы; проверяется E2E-атаками.
- Содержимое документов не попадает в логи.

### Known limitations

- `.md` с несколькими Mermaid-блоками не поддерживается (P1).
- Переименование файла извне распознаётся как удаление.
- Diff при конфликте — ручной (открытие дисковой копии).
- Recovery может потерять до 10 секунд правок при жёстком завершении.
- ZenUML не поддерживается; `abnf` доступен как `railroad-abnf-beta`.
- SVG для `journey`, `swimlane`, `eventmodeling` содержит `foreignObject`
  (для максимальной совместимости используйте PNG).
- Интерфейс на русском языке.

[Unreleased]: https://github.com/xav-developer/mermaid-desktop-editor/compare/v0.5.0...main
[0.5.0]: https://github.com/xav-developer/mermaid-desktop-editor/compare/c72e8de...v0.5.0
[0.4.0]: https://github.com/xav-developer/mermaid-desktop-editor/compare/bc9355a...c72e8de
[0.3.0]: https://github.com/xav-developer/mermaid-desktop-editor/compare/v0.2.0...bc9355a
[0.2.0]: https://github.com/xav-developer/mermaid-desktop-editor/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/xav-developer/mermaid-desktop-editor/releases/tag/v0.1.0
