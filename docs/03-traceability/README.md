# Проверка спецификации и матрица трассируемости

**Документ:** 03 — трассируемость требований ТЗ → спецификация → проверка
**Версия:** 1.0
**Дата:** 2026-10-31
**Основание:** `docs/00-business/README.md` v1.0, `docs/02-specification/README.md`
**Статус:** на согласование (шаг 3 §10 ТЗ)

---

## 1. Метод

Каждое требование P0 из `docs/00-business/README.md` получает идентификатор `R-<раздел>-<номер>`, отсылку к разделу спецификации, модулю реализации и **проверяемому критерию приёмки** — тесту (unit/e2e) или ручной процедуре. Требование считается покрытым, только если у него есть:

1. архитектурное решение в спецификации;
2. конкретный модуль/файл;
3. автоматическая или ручная проверка с однозначным результатом.

Обозначения проверки: **U** — unit-тест (Vitest), **E** — e2e (Playwright+Electron), **M** — ручной smoke (чек-лист §16.5), **C** — CI-проверка (сборка/линт/матрица), **N** — проверка сетевой изоляции.

Колонка «Готово, когда» — критерий, который будет использован при приёмке.

---

## 2. Цели и приоритеты (§2 ТЗ)

| ID | Требование | Спецификация | Модуль | Проверка | Готово, когда |
| --- | --- | --- | --- | --- | --- |
| R-2.1 | Все типы диаграмм закреплённой версии Mermaid | §3 (D-1), §14 | `shared/mermaidTypes.ts`, `tests/fixtures/diagrams` | U (`mermaidMatrix.spec.ts`), E (`acceptance`), C | 33 diagram id + `info` рендерятся; неучтённых типов нет |
| R-2.2 | Полностью offline, без сервера/аккаунта/сети | §12.4, §12.6, D-8 | `main/security.ts`, `index.html` CSP | N (S-8), M | 0 сетевых запросов за весь e2e-прогон |
| R-2.3 | Одинаковое поведение на 3 ОС (Electron) | §3, §15 | `electron-builder.yml` | C, M | 3 артефакта запускаются, smoke пройден |
| R-2.4 | Один скачиваемый файл на платформу | §15.2, §15.3 | electron-builder | C | dmg / AppImage / portable exe в релизе |
| R-2.5 | Надёжное редактирование локальных файлов, в т.ч. изменяемых внешними агентами | §7, §8 | `FileService`, `FileWatcher`, `documentStore` | U, E | сценарии конфликтов и автообновления зелёные |

---

## 3. Платформы и поставка (§3 ТЗ)

| ID | Требование | Спецификация | Проверка | Готово, когда |
| --- | --- | --- | --- | --- |
| R-3.1 | macOS arm64 `.dmg` с `.app` | §15.2 | C, M | артефакт собирается в CI на `macos-14`, внутри `.app` |
| R-3.2 | Linux x86_64 `.AppImage` | §15.2 | C, M | артефакт собирается на `ubuntu-24.04`, запускается |
| R-3.3 | Windows x86_64 portable `.exe` | §15.2 | C, M | артефакт собирается на `windows-2025`, запускается |
| R-3.4 | Не требуются Node/npm/Mermaid CLI | §15.7 | M | запуск на чистой ВМ без Node |
| R-3.5 | Все ресурсы включены, CDN недопустимы | §12.3, §9.1 | N, C | CSP без внешних источников; сборка не содержит URL |
| R-3.6 | Code signing/notarization — опция, не блокер | §15.6, §15.7 | M | неподписанные артефакты + инструкции |

---

## 4. Технологические ограничения (§4 ТЗ)

| ID | Требование | Спецификация | Проверка | Готово, когда |
| --- | --- | --- | --- | --- |
| R-4.1 | Electron (стабильная версия) | §3 (45.2.1) | C | версия зафиксирована lockfile |
| R-4.2 | TypeScript strict | §3, tsconfig | C | `tsc --noEmit` без ошибок, `strict: true` |
| R-4.3 | Vue 3 | §3, §11 | C | SFC-компоненты, `vue-tsc` |
| R-4.4 | CodeMirror 6 | §11.2 | C, E | редактор работает, поиск/undo |
| R-4.5 | Официальный Mermaid, версия в lockfile | §3, §14 | C, U | `mermaid@12.2.0` exact + lockfile |
| R-4.6 | electron-builder | §15.2 | C | конфиг и артефакты |
| R-4.7 | Vitest (unit) | §16 | C | тесты запускаются в CI |
| R-4.8 | Playwright + Electron (E2E) | §16 | C | e2e запускаются в CI |
| R-4.9 | Без backend/БД/telemetry | §12 | N, C | зависимостей нет, сеть запрещена |
| R-4.10 | Main / Preload / Renderer, файлы только через IPC | §4, §6 | C, E | ESLint-правила + проверка API |

---

## 5. Редактор (§5.1 ТЗ)

| ID | Требование | Спецификация | Модуль | Проверка | Готово, когда |
| --- | --- | --- | --- | --- | --- |
| R-5.1.1 | Создание нового документа | §4.5, §5 | `documentStore.newDocument` | U, E | Cmd/Ctrl+N создаёт пустую вкладку |
| R-5.1.2 | Открытие существующего | §7.1 | `doc:openDialog` | U, E | диалог, фильтры, множественный выбор |
| R-5.1.3 | Редактирование и сохранение | §5.4, §7.3 | `documentStore.save` | U, E | сценарий 1 ТЗ проходит |
| R-5.1.4 | `.mmd` и `.mermaid` | §20.2 | `constants.ts` | U, E | фильтры и сохранение с расширением |
| R-5.1.5 | `.md` исключён, план 17 | §7, §8.3, §19.1 | Main admission, FileService, RecoveryStore | U, E | `.md` и canonical aliases отклоняются; legacy recovery не теряется |
| R-5.1.6 | Подсветка синтаксиса | §11.2 | `mermaidLanguage.ts` | U, E | токены подсвечены (скриншот/тест токенизации) |
| R-5.1.7 | Номера строк | §11.2 | `createEditor.ts` | E | gutter виден |
| R-5.1.8 | Автоотступ | §11.2 | `indentOnInput` | U, E | ввод `{`/`: ` даёт отступ |
| R-5.1.9 | Поиск по тексту | §11.2 | `@codemirror/search` | E | Cmd/Ctrl+F, подсветка совпадений |
| R-5.1.10 | Undo/Redo | §11.2 | CodeMirror history | E | история на документ сохраняется при переключении вкладок |
| R-5.1.11 | Стандартные горячие клавиши | §4.5, §11.6 | `menu.ts` | E, M | таблица клавиш совпадает с README |
| R-5.1.12 | Индикация несохранённых изменений | §5.5, §11.4 | `TabBar`, `StatusBar` | U, E | точка во вкладке + статус |
| R-5.1.13 | Несколько вкладок, переключение, закрытие | §5.5 | `TabBar` | U, E | сценарий 6 ТЗ |
| R-5.1.14 | Save / Save As | §4.5, §7.3 | `documentStore` | U, E | Save As меняет путь и watcher |
| R-5.1.15 | Подтверждение при закрытии с несохранёнными | §4.4 | close protocol | E | Save/Discard/Cancel работают |
| R-5.1.16 | UTF-8 корректно | §7.2 | `FileService` | U, E | BOM, не-UTF-8 отказ, кириллица/эмодзи |
| R-5.1.17 | Переносы строк не меняются без необходимости | §7.2 | `FileService` | U | LF/CRLF сохраняются, смешанные — с предупреждением |

---

## 6. Рендеринг и предпросмотр (§5.2 ТЗ)

| ID | Требование | Спецификация | Модуль | Проверка | Готово, когда |
| --- | --- | --- | --- | --- | --- |
| R-5.2.1 | Live Preview с debounce 250–400 мс | §9.2 (300 мс) | `MermaidRenderer` | U, E | задержка в диапазоне, настраиваемая константа |
| R-5.2.2 | Официальная Mermaid, без своего парсера | §9.1 | `MermaidRenderer` | C | нет собственного рендеринга |
| R-5.2.3 | Все диаграммы закреплённой версии, вкл. экспериментальные | §14 | `mermaidTypes.ts` | U, E | 33 id + info, включая beta |
| R-5.2.4 | Ошибки синтаксиса понятны, без падения/потери текста | §9.2, §17 | `ErrorPanel` | U, E | сценарий 3 ТЗ |
| R-5.2.5 | Редактор доступен при ошибке; поведение предпросмотра определено | §9.2 (D-3) | `PreviewPane` | E | последний SVG приглушён, редактор активен |
| R-5.2.6 | Zoom in/out/reset | §11.3 | `PreviewPane` | E | кнопки и клавиши |
| R-5.2.7 | Панорамирование | §11.3 | `PreviewPane` | E | drag работает, границы не ломают UI |
| R-5.2.8 | Fit to Screen | §11.3 | `PreviewPane` | E | диаграмма целиком в контейнере |
| R-5.2.9 | Светлая/тёмная тема UI | §9.4, §11 | `settingsStore` | E | переключение без перезапуска |
| R-5.2.10 | Темы Mermaid в предпросмотре и экспорте | §9.4, §10 | `MermaidRenderer` | E, U | экспорт соответствует теме |
| R-5.2.11 | Защита от гонок рендеров | §9.2 (generation) | `MermaidRenderer` | U, E | сценарий 4 ТЗ: применяется только последний |

---

## 7. Файлы и внешние изменения (§5.3 ТЗ)

| ID | Требование | Спецификация | Модуль | Проверка | Готово, когда |
| --- | --- | --- | --- | --- | --- |
| R-5.3.1 | Системные диалоги открытия/сохранения | §7.1, §10.1 | `DialogService` | E | используются native-диалоги |
| R-5.3.2 | Отслеживание изменений открытых файлов | §7.4 | `FileWatcher` | U, E | изменение извне обнаруживается |
| R-5.3.3 | Чистый буфер — автообновление документа и предпросмотра | §7.4 | `documentStore` | E | сценарий 5 (чистый) |
| R-5.3.4 | Грязный буфер — конфликт, выбор reload/save, предупреждение | §7.4 (D-5) | `ConflictDialog` | E | локальные изменения не теряются |
| R-5.3.5 | Удаление/переименование/недоступность/ошибки записи без потери текста | §7.5, §17 | `documentStore`, `FileService` | U, E | буфер сохраняется, статус корректен |
| R-5.3.6 | Восстановление списка вкладок и активной вкладки | §8.2 | `SettingsStore`, `session` | E | сценарий 6 ТЗ (restart) |
| R-5.3.7 | Восстановление несохранённых буферов или явные ограничения | §8.3 (D-4) | `RecoveryStore` | U, E | recovery-диалог, потеря ≤10 с описана |

---

## 8. Экспорт (§5.4 ТЗ)

| ID | Требование | Спецификация | Модуль | Проверка | Готово, когда |
| --- | --- | --- | --- | --- | --- |
| R-5.4.1 | Экспорт SVG через системный диалог | §10.1, §10.2 | `ExportService` | E | SVG сохраняется целиком |
| R-5.4.2 | Полная диаграмма, не viewport | §10.2 | `ExportService` | E, U | размеры = bbox, не контейнер |
| R-5.4.3 | Снято: фон PNG | `11-remove-png-plan/README.md` | — | U, E | PNG-действия/поля удалены; legacy профиль сохраняет остальные данные |
| R-5.4.4 | Полные SVG-размеры без raster limits | §10.2, §10.3 | `ExportService` | U, E | большие SVG и `foreignObject` сохраняются |
| R-5.4.5 | SVG корректен offline без внешних ресурсов | §10.2, §9.3 | `sanitizeSvg` | E, M | открывается в браузере без сети |
| R-5.4.6 | Ошибка рендера → экспорт недоступен с сообщением | §10.4 | `PreviewToolbar` | U, E | кнопки disabled + tooltip |

---

## 9. Интерфейс (§5.5 ТЗ)

| ID | Требование | Спецификация | Модуль | Проверка | Готово, когда |
| --- | --- | --- | --- | --- | --- |
| R-5.5.1 | Вкладки, редактор слева, предпросмотр справа, статус ошибок/файла | §11.1, §11.4 | `App.vue` | E, M | скриншот соответствует макету |
| R-5.5.2 | Изменяемое соотношение панелей | §11.1 | `Splitter` | U, E | drag + сохранение |
| R-5.5.3 | Сохранение раскладки между запусками | §8.1 | `settingsStore` | E | рестарт сохраняет ratio/тему |
| R-5.5.4 | Меню File/Edit/View/Help с платформенными сочетаниями | §4.5 | `menu.ts` | E, M | меню и акселераторы на 3 ОС |
| R-5.5.5 | Текущий файл, dirty-признак, версия Mermaid (About) | §11.4, §11.5 | `StatusBar`, `AboutDialog` | E | About содержит 12.2.0 |
| R-5.5.6 | Без регистрации/авторизации | §12 | — | N | нет аккаунт-логики и запросов |

---

## 10. Безопасность (§6.1 ТЗ)

| ID | Требование | Спецификация | Модуль | Проверка | Готово, когда |
| --- | --- | --- | --- | --- | --- |
| R-6.1.1 | `contextIsolation: true`, `nodeIntegration: false`, sandbox | §12.2 | `window.ts` | U, E | параметры проверяются тестом |
| R-6.1.2 | Renderer без Node и произвольной ФС | §12.2, §4.1 | preload API | E | `window.require`/`process` недоступны |
| R-6.1.3 | Минимальный типизированный preload, валидация IPC/путей в Main | §6.3–6.4 | `preload`, handlers | U, E | невалидные payload'ы отклоняются |
| R-6.1.4 | Никаких удалённых UI/CDN/шрифтов | §12.3, §9.1 | CSP | N, C | 0 внешних запросов |
| R-6.1.5 | CSP, ограничение навигации и внешних URL | §12.3, §12.5 | `security.ts` | E | navigate/window.open заблокированы |
| R-6.1.6 | Недоверенный Mermaid: безопасные настройки, запрет JS/внешних загрузок/небезопасного HTML | §9.1, §9.3, §12.6 | `MermaidRenderer`, `sanitizeSvg` | U, E (S-1…S-9) | атаки не проходят |
| R-6.1.7 | Ограничения `click`, ссылок, HTML-меток описаны и протестированы | §9.3, §12.6, §19.1 | `sanitizeSvg` | U, E | README + тесты |
| R-6.1.8 | Документы не уходят в сеть; обновления/ссылки — вне MVP | §12.4, §12.5 | `security.ts` | N | ноль запросов |

---

## 11. Производительность и устойчивость (§6.2 ТЗ)

| ID | Требование | Спецификация | Проверка | Готово, когда |
| --- | --- | --- | --- | --- |
| R-6.2.1 | UI отзывчив при редактировании | §13.1 | E (`perf`) | long tasks ≤ порога baseline |
| R-6.2.2 | Отмена/ограничение устаревших рендеров, индикация | §9.2, §13.2 | E | generation + спиннер + таймаут |
| R-6.2.3 | Сбой парсинга/рендеринга не завершает приложение | §13.3 | E | ошибки ловятся, UI жив |
| R-6.2.4 | При сбое сохранения буфер доступен | §7.3, §17 | U, E | save error → dirty + recovery |
| R-6.2.5 | Пороги производительности по измерениям | §13.1 | E (`perf-report.json`) | baseline зафиксирован в docs |

---

## 12. Качество и сопровождение (§6.3 ТЗ)

| ID | Требование | Спецификация | Проверка | Готово, когда |
| --- | --- | --- | --- | --- |
| R-6.3.1 | Чёткое разделение UI/документов/рендеринга/платформы | §4 | C (ESLint boundaries) | правила запрещают импорты |
| R-6.3.2 | Typecheck, линтинг, форматирование | §3, §16 | C | `typecheck`, `lint`, `format:check` зелёные |
| R-6.3.3 | Логи без содержимого документов | §12.7, §18 | U, E | проверка формата логов |
| R-6.3.4 | Фиксированные версии и воспроизводимые сборки | §3, §15.4 | C | lockfile + точные версии |

---

## 13. Тестирование и приёмка (§7 ТЗ)

| ID | Сценарий | Спецификация | Проверка | Готово, когда |
| --- | --- | --- | --- | --- |
| R-7.1 | Создать → предпросмотр → сохранить `.mmd` → открыть заново | §7.1, §7.3 | E | байт-в-байт совпадение |
| R-7.2 | Примеры для каждого типа; матрица покрытия | §14, `docs/mermaid-matrix.md` | U, E, C | 33 фикстуры (+ info) рендерятся |
| R-7.3 | Некорректный синтаксис → ошибка, текст цел, восстановление | §9.2 | E | сценарий зелёный |
| R-7.4 | Быстрые правки → только актуальный результат | §9.2 | E | generation-тест |
| R-7.5 | Внешнее изменение: чистый/грязный буфер | §7.4 | E | оба пути |
| R-7.6 | Вкладки, Save As, закрытие, восстановление сессии | §5.5, §7.3, §8.2 | E | все подкейсы |
| R-7.7 | SVG целиком, offline | §10 | E, M | открывается без сети в браузере |
| R-7.8 | Запуск релизов на 3 ОС без Node.js | §15.7 | C, M | чек-лист на каждой ОС |
| R-7.9 | Нет сетевых запросов при старте/редактировании/рендере/экспорте | §12.4 | N (S-8) | 0 запросов |
| R-7.10 | Недоверенный ввод: нет JS/чтения файлов/внешних запросов | §12.6 | E (S-1…S-9) | все атаки нейтрализованы |

---

## 14. CI/CD и результаты (§8 ТЗ)

| ID | Требование | Спецификация | Проверка | Готово, когда |
| --- | --- | --- | --- | --- |
| R-8.1 | Репозиторий, инструкция разработки/сборки | §4.2, README | M | README полон, `npm ci && npm run build` работает |
| R-8.2 | GH Actions: lint, typecheck, unit, e2e, матрица сборок | §15.5 | C | workflow зелёный на 3 ОС |
| R-8.3 | Release: dmg/AppImage/exe + SHA-256 | §15.3, §15.6 | C | релиз содержит 3 артефакта + суммы |
| R-8.4 | Особенности неподписанных сборок и AppImage | §15.7 | M | README-инструкции проверены |
| R-8.5 | README: установка, горячие клавиши, форматы, ограничения | §11.6, §19.1 | M | README покрывает 100 % |

---

## 15. Открытые вопросы §11 ТЗ → решения

| № | Вопрос | Решение | Раздел |
| --- | --- | --- | --- |
| 1 | Версия Mermaid и проверка матрицы | 12.2.0; интроспекция + рендер каждой фикстуры | §3, §14 |
| 2 | Recovery несохранённых буферов | crash-safe autosave, диалог восстановления, потеря ≤10 с | §8.3 |
| 3 | Конфликт внешних изменений | reload / keep / open copy; diff — P1 | §7.4 |
| 4 | Безопасный SVG/HTML и экспорт | strict, санитизация, CSP, self-contained SVG | §9, §10, §12 |
| 5 | Ограничения размера/памяти | лимиты и измеренные пороги | §13 |
| 6 | Подпись/notarization/публикация | опциональный workflow + инструкции | §15.6 |

---

## 16. Требования P1/P2 и вне MVP (не входят в приёмку MVP)

| Требование ТЗ | Приоритет | Решение |
| --- | --- | --- |
| Открытие `.md` с несколькими Mermaid-блоками | исключено планом 17 | `.md` отклоняется, legacy recovery остаётся read-only JSON |
| Сравнение версий при конфликте (diff) | P1 (следствие §11.3) | ручное сравнение через новую вкладку |
| Восстановление позиции курсора/скролла | P1 (не требуется явно) | не реализуется |
| Drag-and-drop редактор, AI, облако, аккаунты, MCP | вне MVP (§9) | не реализуется |
| Автообновления, плагины, мобильные | вне MVP | не реализуется |

---

## 17. Дополнительные критерии SVG-only и shutdown (2026-11-13)

| Критерий | Проверки | Граница доказательства |
| --- | --- | --- |
| Clipboard SVG и rejected IPC toast | `exportExtras.spec.ts`, E2E `export.spec.ts`, `nextImprovements.spec.ts` | native SVG + text, ошибки видимы |
| Batch order/selection/skip/overwrite/cancel | `exportExtras.spec.ts`, `nextImprovements.spec.ts`, E2E `repair2.spec.ts` | готовый файл сохраняется, следующая цель защищена |
| Legacy PNG payload и профиль | `exportExtras.spec.ts`, `settings.spec.ts` | PNG не принимается как SVG; editor/ui/window/recent/session не теряются |
| Shutdown admission/drain и watcher cleanup | `quit.spec.ts`, `docHandlers.spec.ts`, `windowClose.spec.ts`, `renderHost.spec.ts` | Linux/Windows/macOS orchestration; fallback Wait не создаёт второй closeAll |
| Фактический exit main + descendants | E2E `shutdown.spec.ts` | PID + start time; forced cleanup не считается успехом; фактические платформы перечисляются в отчёте |
| Native Arch Linux/Wayland | ручная приёмка `11-remove-png-plan/README.md` | требуется подтверждение пользователя; автоматические тесты его не заменяют |

## 18. Историческая сводка MVP

| Категория | Требований | Покрыто спецификацией | Покрыто проверкой |
| --- | --- | --- | --- |
| Цели и приоритеты | 5 | 5 | 5 |
| Платформы и поставка | 6 | 6 | 6 |
| Технологические ограничения | 10 | 10 | 10 |
| Редактор | 17 | 17 | 17 |
| Рендеринг | 11 | 11 | 11 |
| Файлы и внешние изменения | 7 | 7 | 7 |
| Экспорт | 6 | 6 | 6 |
| Интерфейс | 6 | 6 | 6 |
| Безопасность | 8 | 8 | 8 |
| Производительность | 5 | 5 | 5 |
| Качество | 4 | 4 | 4 |
| Тестирование/приёмка | 10 | 10 | 10 |
| CI/CD | 5 | 5 | 5 |
| **Итого P0** | **100** | **100** | **100** |

**Статус реализации (2026-11-01):** все 100 требований реализованы и покрыты автоматическими проверками. CI (GitHub Actions) зелёный на macOS/Linux/Windows, релиз `v0.1.0` опубликован с `.dmg`, `.AppImage`, portable `.exe` и `SHA256SUMS.txt`; результаты — `docs/05-acceptance-report/README.md`.

Числа этой сводки относятся к MVP, не к приёмке SVG-only. R-5.4.3 снято решением пользователя; текущие проверки перечислены выше. Исторический успех CI не подтверждает новую сборку на Arch Linux/Wayland.

## 19. Проводник: соответствие требованиям

| Критерий | Реализация | Проверки |
| --- | --- | --- |
| E1: open file/folder, batches, cancel | DialogService, menu, explorerHandlers, App external queue | explorerHandlers unit, explorer E2E, existing external-input E2E |
| E2: фильтрация, сортировка, выбор, symlinks, dedup | DirectoryExplorer, explorerStore, FileExplorer, прежний documentStore | real FS directoryExplorer unit, explorerStore unit, explorer E2E |
| E3: visibility, width, session isolation | outer workspace, narrow preferences, settings normalization | explorerSettings unit, explorer E2E layout/restart |
| E4: выбранная ветка, cancel, partial errors | explorerStore | controlled late-response unit, lazy traversal E2E |
| E5: owner, generation, revision, containment | trustedIpc, explorerHandlers, DirectoryExplorer | explorerHandlers unit, directoryExplorer real FS/barriers |
| E6: каталоговые watchers и retry | DirectoryExplorer | directoryExplorer unit, explorer E2E create/rename/unlink/Save As |
| E7: drain, Cancel, reopen | index window-owned explorer | shutdown E2E, existing document lifecycle tests |
| E8: ARIA, клавиатура, темы, ru/en, layout | FileExplorer, App, i18n, CSS | explorer E2E keyboard/zoom/themes |
| E9: unit/integration/E2E и настоящий exit | tests/unit/explorer*, directoryExplorer, tests/e2e/explorer, shutdown | фактические команды и платформы в docs14 |
| E10: текущая документация и история | README, docs00/02/03/14, CHANGELOG | final diff и hash неизменённого docs13 |
| E11: границы изменения | четыре новые ответственности, прежний lifecycle | final diff, package/lock/version/history без изменений |

Таблица — карта требований, не независимый verdict. Результаты реализации и
незапущенные платформенные проверки перечислены в `14-file-explorer-verification/README.md`.

## 20. Оформление и действия проводника: план 15

| Критерий | Реализация | Проверки |
| --- | --- | --- |
| A1: компактная сетка, SVG, guides, scoped темы и icon header | FileExplorer, app.css, i18n | Electron geometry, screenshots baseline/final |
| A2: click только select, dblclick/Enter activate, изоляция chevron/retry | FileExplorer select/activate и отдельная основная строка | explorer E2E: 15 сценариев §8, Main read probe, настоящий pointer gesture |
| A3: ARIA, keyboard, selection отдельно active document, resize | сохранённые tree handlers и separator | explorer keyboard/selection removal/retry, layout/resize E2E |
| A4: dedup/dirty/root/watchers/cancel/shutdown | backend/store/IPC/lifecycle без изменений | существующие explorer/workspaceLayout/shutdown и полный набор |
| A5: матрица visual review, geometry, contrast | scoped tokens и реальные Electron captures | docs/screenshots/explorer-appearance, измерения и просмотр в docs16 |
| A6: регрессии и проверки | tests/e2e/explorer.spec.ts | команды, counts и ошибки в docs16 |
| A7–A8: документация, история и scope | README, docs02/03/16, CHANGELOG | final diff; docs13/14/15 неизменны, без dependencies/version/release |

Таблица связывает требования и evidence, не заменяет независимое принятие.

Repair 1 добавляет regressions для двух найденных независимо пропусков:
реальный chevron dblclick в обе стороны с последующим `page.keyboard` без
принудительного focus; Main read, завершённый между clicks по loading detail,
с проверкой неизменных selection/expand/document и освобождения временного места.

## 21. Согласованность UI и форматов: план 17

| Критерии | Реализация | Проверки |
| --- | --- | --- |
| Форматы | Main admission, FileService canonical guard, validators, dialogs, associations | docHandlers/validators/fileService unit, formatAdmission E2E; настоящий second-instance/drop |
| Сохранённые данные | Read-only legacy JSON, eligibility/age/delete в per-document queue, ACK-before-drop | legacyRecovery, documentStore, documentViewMigration; formatAdmission и repair2 recovery E2E |
| Пустая папка | Пустые папки без detail, сохранённая loading/error hit area | uiConsistency и explorer gestures/watchers E2E |
| Геометрия | `.tabs` min-height 40 px без фиксации всего окна | 16 конфигураций 0→1→0, workspaceLayout |
| Кнопки | Общие tool-btn tokens и compact-icon/tree-chevron | computed styles/state matrix обеих тем, screenshots; правило §11.6 |
| Масштаб | «Показать целиком», wrap и локальный scroll preview toolbar | uiConsistency narrow preview, keyboard/pointer, unchanged Fit |
| Сохраняемые гарантии | Сохранены document ownership, selection/gestures, shutdown | documentStore/docHandlers unit, explorer/editorFocus/repairs/shutdown E2E |
| Документация и scope | Тексты и текущая документация, неизменяемый план/история, ограниченный scope | команды, counts, visual evidence, ограничения и независимые gates в docs18 |

Это карта evidence, не независимый ACCEPTED.
