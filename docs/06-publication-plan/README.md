# План публикации репозитория

**Дата составления:** 2026-11-03
**Объект:** `xav-developer/mermaid-desktop-editor` (сейчас `PRIVATE`, ветка `main`, тег `v0.1.0`)
**Цель:** перевести репозиторий в `PUBLIC` без утечек, с корректной лицензией и рабочим CI/релизами.
**Статус:** блок A выполнен 2026-11-04 в рабочем дереве (без коммита и push), включая нейтральные формулировки в `docs/`; блок C — решение C1 (2026-11-04); блоки B и D–E ожидают выполнения.

> **Границы этого плана.** План описывает подготовку и саму публикацию. Коммит и push в рамках подготовки **не выполняются**: правки остаются в рабочем дереве, публикация — отдельное осознанное действие владельца. Смена видимости необратима по факту (форки, зеркала, кэши), поэтому шаги идут строго по порядку, с контрольными точками.

---

## 0. Исходное состояние (проверено 2026-11-03)

| Параметр | Значение | Комментарий |
| --- | --- | --- |
| Видимость | `private`, forks: 0 | 8 прогонов CI, 1 релиз |
| Лицензия в GitHub | `null` | **файла `LICENSE` нет**, GitHub MIT не видит |
| Секреты в коде/истории | не найдено | ключи, токены, `.env`, пароли — чисто |
| Мусор в истории | не найдено | `node_modules/`, `out/`, `release/`, `test-results/` игнорируются |
| Автор коммитов | `Mermaid Desktop Editor <dev@mermaideditor.local>` | личная почта не раскрывается |
| Локальные пути | не найдено | ни в файлах, ни в сообщениях коммитов |
| Secrets в Actions | не настроены | `sign.yml` читает только `secrets.*`, которых нет |
| Размер | 3.1 МБ (.git), 149 файлов | большой истории/бинарников нет |
| Релиз `v0.1.0` | dmg + AppImage + exe + SHA256SUMS, 0 скачиваний | неподписанные артефакты |
| Actions | ~14 мин раннеров на прогон, ~110 мин за 8 прогонов | для private — из квоты 2000 мин/мес |
| Метаданные | description есть, topics нет, homepage пуст | Issues вкл., Discussions/Wiki выкл. |

Вывод: блокеров для публикации два — **отсутствие `LICENSE`** и **упоминание «private» в README**; остальное — гигиена и настройки.

---

## 1. Блок A. Правки в репозитории до публикации

Все правки — только в рабочем дереве, без `git commit` / `git push`. Файл этого плана (`docs/06-publication-plan/README.md`) — рабочий документ: **в публикуемый репозиторий его включать не нужно** (удалить или держать вне git).

### A1. Добавить `LICENSE` в корень (обязательно)

- Текст MIT, правообладатель и год: `Copyright (c) 2026 Mermaid Desktop Editor contributors`.
- Причина: `package.json` (`"license": "MIT"`) и `LICENSES.md` уже обещают MIT, но без корневого `LICENSE` GitHub показывает «no license», а юридически по умолчанию действует «все права защищены» — форки и переиспользование формально запрещены.
- Проверка: после публикации GitHub в шапке репозитория показывает «MIT license»; локально — `gh repo view --json licenseInfo` возвращает `mit`.

### A2. Убрать упоминания приватности

| Файл | Что сделать |
| --- | --- |
| `README.md`, строка 28 | удалить «(private)», оставить ссылку и упоминание CI |
| `CHANGELOG.md`, раздел `[0.1.0]` | «приватный репозиторий» → «репозиторий проекта» |
| `docs/06-publication-plan/README.md` | не публиковать (см. шапку раздела 1) |

### A3. README: усилить публичную страницу (желательно)

- Бейджи в начале: CI (`ci.yml`), версия релиза, лицензия MIT. Бейджи имеют смысл только после публикации — добавлять в том же коммите, что и публикация.
- Добавить в «Установка» явную пометку: сборки **неподписаны**, это ожидаемо, ниже — как обойти Gatekeeper/SmartScreen (текст уже есть, вынести выше таблицы).
- Добавить раздел «Разработка» с командами `npm ci`, `npm run dev`, `npm run test:unit`, если его нет в явном виде.

### A4. Метаданные приложения и пакета (желательно)

- `package.json`: добавить `"homepage": "https://github.com/xav-developer/mermaid-desktop-editor"` и `"repository": { "type": "git", "url": "..." }` — публичному репозиторию это уместно, npm-публикация не планируется (`"private": true` остаётся).
- `electron-builder.yml`: `copyright` уже корректен; `appId: app.mermaideditor.desktop` не менять.

### A5. `SECURITY.md` (желательно)

- Куда сообщать об уязвимостях (приватный канал), что считать уязвимостью для offline-приложения (CSP-обход, санитайзер SVG, IPC-эскалация), сроки ответа.
- Причина: публичный репозиторий без `SECURITY.md` получает уязвимости в публичных issue.
- Включить Private vulnerability reporting: Settings → Security → «Private vulnerability reporting» (доступно бесплатно).

### A6. Шаблоны issue (опционально)

- `.github/ISSUE_TEMPLATE/bug_report.yml` — ОС, версия приложения, шаги, ожидаемое/фактическое, лог из `userData/logs` (без содержимого документов).
- `.github/ISSUE_TEMPLATE/feature_request.yml`.
- `.github/pull_request_template.md` — обязательные `npm run lint`, `npm run typecheck`, `npm run test:unit`.

### A7. Ревью `docs/` (решение владельца)

- Технические документы (`01`–`05`, `mermaid-matrix.md`) — сильный плюс к прозрачности, персональных данных нет, оставлять можно.
- Единственный нюанс: `docs/00-business/README.md` и `docs/04-implementation-plan/README.md` написаны в контрактной рамке «заказчик → исполнитель» и раскрывают, что проект сдавался по ТЗ. Если это нежелательно — переформулировать в «ТЗ проекта» / «план реализации», не удаляя содержание.
- Вариант «оставить как есть» допустим: конфиденциальных условий, цен и имён в документах нет.

### A8. Гигиена индекса (проверить перед публикацией)

```bash
git status --short                      # в индексе только ожидаемые правки
git ls-files | grep -Ei '\.env|secret|token|key|\.pem|\.p12'   # пусто
git log --all -p | grep -nEi 'ghp_|github_pat_|BEGIN .*PRIVATE KEY|AKIA[0-9A-Z]{16}'  # пусто
```

`.gitignore` уже покрывает `node_modules/`, `out/`, `release/`, `coverage/`, `playwright-report/`, `test-results/`, `.cache/`, `*.log`, `.env*`, `.DS_Store`. Опционально добавить `.idea/`, `.vscode/`.

**Контрольная точка A:** `LICENSE` создан, «private» из README/CHANGELOG убрано, `git status` содержит только намеренные изменения, секретов нет.

---

## 2. Блок B. Настройки GitHub, выполняются при публикации

Порядок: сначала настройки, которые работают и для private (metadata, security), затем — переключение видимости, затем — фичи, доступные только публичным репозиториям.

### B1. Метаданные (можно до публикации)

```bash
gh repo edit xav-developer/mermaid-desktop-editor \
  --description "Offline cross-platform Mermaid diagram editor (Electron + Vue 3 + CodeMirror 6)" \
  --add-topic mermaid --add-topic electron --add-topic vue --add-topic typescript \
  --add-topic codemirror --add-topic desktop-app --add-topic diagram-editor --add-topic offline
```

- Social preview (Settings → General → Social preview): картинка 1280×640, например из `docs/screenshots/light.png`.
- Homepage: ссылка на `/releases/latest` (или оставить пустым).

### B2. Безопасность (сразу после публикации)

- Settings → Code security: включить **Dependabot alerts**, **Dependabot security updates**, **Secret scanning** и **Push protection**, **Private vulnerability reporting**.
- **CodeQL**: Settings → Code security → CodeQL analysis → «Default setup» (бесплатно для public; для TS/JS-проекта даёт базовый SAST без своего workflow).
- Проверить, что в репозитории нет self-hosted раннеров и лишних deploy keys.

### B3. Actions и права (до первого публичного PR)

- Settings → Actions → General:
  - Workflow permissions → **Read repository contents** (по умолчанию `write` не нужен: `release.yml` объявляет `permissions: contents: write` сам).
  - Fork pull request workflows → **Require approval for first-time contributors** (защита от майнинга на бесплатных раннерах).
  - Allow GitHub Actions to create and approve pull requests — **выключено**.
- Проверить, что `ci.yml` не использует `pull_request_target` и не требует секретов (сейчас так и есть — форки безопасны).

### B4. Ветки, issues, прочее

- Ruleset/branch protection для `main`: require pull request, require status checks (`quality`, `e2e`, `package`), запрет force-push. Для solo-проекта допустимо мягче: только «require status checks» для PR от форков.
- Issues: оставить включёнными; Discussions — по желанию; Wiki — оставить выключенным; Projects — выключить, если не используются.
- `allow_forking` уже включён — для MIT это ожидаемо.

---

## 3. Блок C. Решение по релизу `v0.1.0`

Артефакты уже загружены (dmg / AppImage / exe / SHA256SUMS), скачиваний 0, подписи нет. Три варианта:

| Вариант | Действие | Плюсы | Минусы |
| --- | --- | --- | --- |
| **C1. Оставить как `latest`** (рекомендуется) | ничего не делать; в release notes уже есть предупреждение о неподписанности и способах обхода | ссылка `/releases/latest` в README работает сразу | первые жалобы «не открывается на macOS/Windows» — это поддержка |
| C2. Пометить `prerelease` | `gh release edit v0.1.0 --prerelease` | убирает из `latest`, снижает ожидания | `/releases/latest` станет пустым → нужна правка README |
| C3. Скрыть до подписанной сборки | `gh release edit v0.1.0 --draft` | публично только исходники | нет бинарников для скачивания, README врёт про наличие релиза |

**Решение (2026-11-04): выбран C1 — релиз `v0.1.0` остаётся `latest` без изменений.** Действий на GitHub не требуется; опциональное дополнение тела релиза (MVP 0.1.0, отсутствие автообновлений) не применялось. Смысл: ссылка `/releases/latest` в README начинает работать сразу после публикации, предупреждения о неподписанности уже есть и в теле релиза, и в README.

Дополнительно при любом варианте: в тексте релиза оставить проверку `SHA256SUMS.txt` и оговорку «MVP, сборки без code signing».
Подпись/нотаризация (`sign.yml`) остаётся опциональной и **не** входит в эту публикацию; секреты `CSC_*`/`APPLE_*`/`WIN_*` добавляются только когда появится сертификат.

> **Для следующего релиза (`v0.1.1`), не блокирует публикацию:** добавить `LICENSE` в `extraResources` в `electron-builder.yml` — сейчас в поставку попадает только `LICENSES.md`, собранный до появления файла `LICENSE` (в нём другая строка copyright).

---

## 4. Блок D. Публикация (одно действие)

Выполняется владельцем после контрольной точки A:

```bash
# 1) финальная проверка, что правки не потеряны и дерево ожидаемое
git status --short
git diff --stat

# 2) переключение видимости (необратимо по факту)
gh repo edit xav-developer/mermaid-desktop-editor \
  --visibility public \
  --accept-visibility-change-consequences
```

Примечание: если правки блока A ещё не в `main`, публиковать можно и без них, но тогда публикация произойдёт с «(private)» в README и без `LICENSE` — не рекомендуется.

### Smoke-проверки сразу после переключения (5 минут)

```bash
# 1. анонимный доступ к коду
git clone --depth 1 https://github.com/xav-developer/mermaid-desktop-editor /tmp/mde-check

# 2. лицензия видна GitHub
gh repo view xav-developer/mermaid-desktop-editor --json licenseInfo,visibility

# 3. релиз скачивается без авторизации
curl -sIL https://github.com/xav-developer/mermaid-desktop-editor/releases/download/v0.1.0/SHA256SUMS.txt | head -1

# 4. CI продолжает работать
gh run list -R xav-developer/mermaid-desktop-editor -L 3
```

- Security-вкладка: появились Dependabot/CodeQL/secret scanning (может занять несколько минут).
- Actions: квота минут больше не расходуется (public → стандартные раннеры без лимита).

---

## 5. Блок E. После публикации (в течение недели)

1. Проверить, что CI зелёный после публикации (форк-PR не ломают `quality`/`e2e`).
2. Заменить в README бейджи на актуальные, добавить ссылку на Issues.
3. Прогнать `npm audit --omit=dev` и посмотреть первые алерты Dependabot.
4. Настроить уведомления: watch → только Issues/Releases, чтобы не тонуть в письмах.
5. Зафиксировать в `CHANGELOG.md` (раздел `Unreleased`) факт публикации репозитория.
6. Если появились первые внешние issues — завести шаблон ответа про неподписанные сборки.

---

## 6. Риски и откат

| Риск | Вероятность | Митигация |
| --- | --- | --- |
| Утечка чего-то, чего не заметили при ревью | низкая (проверено) | повторная проверка A8; при инциденте — ротация секретов и `git filter-repo`, но копии в форках останутся |
| Форк с вредоносной сборкой под тем же именем | средняя | уникальное имя продукта, дисклеймер в README, ссылка только на официальные Releases |
| Жалобы на SmartScreen/Gatekeeper | высокая | предупреждение в release notes и README (уже есть), план подписи на будущее |
| Абуз бесплатных раннеров через PR | низкая | approve для first-time contributors, нет секретов в CI, нет `pull_request_target` |
| Невозможность «отыграть» публикацию | 100% | решение принимается один раз; откат к private не убирает форки/зеркала |

Откат видимости (если понадобится):

```bash
gh repo edit xav-developer/mermaid-desktop-editor \
  --visibility private --accept-visibility-change-consequences
```

После отката: квота Actions снова расходуется, внешние ссылки на Issues/PR перестают работать, но уже сделанные клоны и форки сохраняются.

---

## 7. Чек-лист

| # | Шаг | Блок | Критерий готовности |
| --- | --- | --- | --- |
| 1 | Создать `LICENSE` (MIT, 2026) | A1 | файл в корне, GitHub показывает MIT |
| 2 | Убрать «(private)» из `README.md` | A2 | `grep -n private README.md` пусто |
| 3 | Поправить `CHANGELOG.md` | A2 | нет слова «приватный» о репозитории |
| 4 | Добавить `homepage`/`repository` в `package.json` | A4 | поля заполнены |
| 5 | Добавить `SECURITY.md` | A5 | файл есть, канал указан |
| 6 | (опц.) Шаблоны issue/PR | A6 | `.github/ISSUE_TEMPLATE/*` |
| 7 | Ревью `docs/` на контрактные формулировки | A7 | решение зафиксировано |
| 8 | Финальная проверка секретов и индекса | A8 | команды из A8 пусты |
| 9 | Заполнить description и topics | B1 | `gh repo view --json repositoryTopics` не пуст |
| 10 | Загрузить social preview | B1 | картинка в настройках |
| 11 | Включить Dependabot, secret scanning, push protection, CodeQL | B2 | алерты в Security появляются |
| 12 | Ограничить права Actions, approve для форков | B3 | настройки сохранены |
| 13 | Настроить ruleset для `main` | B4 | PR требует зелёный CI |
| 14 | Решение по релизу `v0.1.0` — выбран C1 (`latest` без изменений) | C | зафиксировано 2026-11-04 |
| 15 | Переключить видимость | D | `visibility: public` |
| 16 | Smoke-проверки (clone, license, release, CI) | D | все 4 зелёные |
| 17 | Пост-публикационные шаги | E | бейджи, audit, уведомления |

**Оценка трудозатрат:** блок A — 30–40 мин, блок B — 15 мин, блок D — 5 мин, блок E — 10 мин. Итого ~1 час, из них ~20 минут на решение по `docs/` и релизу.

---

## Приложение. Заготовки файлов

`LICENSE` (MIT):

```text
MIT License

Copyright (c) 2026 Mermaid Desktop Editor contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

`SECURITY.md` (скелет):

```markdown
# Политика безопасности

## Поддерживаемые версии
Последний опубликованный релиз (`v0.1.x`).

## Как сообщить об уязвимости
Не открывайте публичный issue. Используйте GitHub → Security → «Report a vulnerability»
(Private vulnerability reporting) или письмо на <адрес>.

## Что считается уязвимостью
- обход CSP / сетевого фильтра (`connect-src 'none'`);
- обход санитизации SVG (`<script>`, `on*`, `javascript:`, внешние `href`);
- эскалация из Renderer в Main через `window.api`/IPC;
- чтение или запись файлов вне выбранного пользователем пути.

## Что не считается
- неподписанные сборки и предупреждения Gatekeeper/SmartScreen (см. README);
- уязвимости в Mermaid/Electron без работающего PoC в приложении.
```

`README.md`, строка 28 — заменить на:

```markdown
Репозиторий: **https://github.com/xav-developer/mermaid-desktop-editor**. CI: GitHub Actions (`ci.yml`, `release.yml`).
```
