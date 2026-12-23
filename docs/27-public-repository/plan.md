# План: перевод репозитория в public и выпуск v0.5.0

**Дата:** 2026-12-02
**Статус:** план, к выполнению не приступали
**Переопределяет:** `docs/06-publication-plan/README.md` (полностью); `docs/25-release-artifact-quota-plan/README.md` в части «Перевод репозитория в public — вне scope»; `docs/26-release-blockers/actions-quota.md` в части «блокер №2 действует».
**Связанные документы:** `docs/25-release-artifact-quota-plan/README.md`, `docs/26-release-blockers/`, `docs/README.md`

> Правило ведения `docs/`: старые записи не переписываются. Этот документ фиксирует новое состояние;
> `docs/06-publication-plan/README.md` остаётся в папке как история решения от 2026-11-03.

## 1. Цель

Сделать репозиторий публичным и выпустить `v0.5.0` так, чтобы:

- код и история не содержали секретов и персональных данных;
- лицензия и политика безопасности были видны и корректны;
- CI работал на бесплатных стандартных runner'ах без лимита минут;
- релиз `v0.5.0` публиковался штатной схемой (draft GitHub Release, `docs/25-release-artifact-quota-plan/README.md`).

## 2. Почему сейчас

1. Лимит Actions исчерпан: джобы падают за 2–3 секунды без runner'а (`docs/26-release-blockers/actions-quota.md`).
2. Для public-репозиториев стандартные GitHub-hosted runner'ы **бесплатны и без ограничения минут**
   (Linux, Windows, macOS). Это снимает блокер №2 полностью и делает итерации по Windows E2E бесплатными.
3. На public дополнительно дают 4-ядерные Linux/Windows runner'ы вместо 2-ядерных и macOS M1 3 ядра —
   прогоны быстрее.
4. На public становятся доступны rulesets/branch protection (сейчас API отвечает
   `403 Upgrade to GitHub Pro or make this repository public`) — можно требовать зелёный CI на `main`.
5. Публичность **не** исправляет блокер №1 (`Worker teardown timeout`, `docs/26-release-blockers/windows-e2e-teardown.md`).
   Она лишь делает его отладку бесплатной.

## 3. Исходное состояние (проверено 2026-12-02)

| Параметр | Значение |
| --- | --- |
| Репозиторий | `xav-developer/mermaid-desktop-editor`, `private`, план GitHub Free |
| Ветка / HEAD | `main`, `f4bbe68` (на момент составления) |
| Теги на remote | `v0.1.0`, `v0.2.0` |
| Локальный тег `v0.5.0` | указывает на `bda65ea` — коммит **до** релизных изменений |
| Лицензия | MIT, `LICENSE` в корне, `package.json` → `"license": "MIT"` |
| `package.json` | `"private": true` (защита от `npm publish`, к видимости репозитория отношения не имеет), `repository`/`homepage`/`bugs`/`description` заполнены |
| `SECURITY.md` | есть |
| Шаблоны | `.github/ISSUE_TEMPLATE/{bug_report,feature_request}.yml`, `pull_request_template.md` |
| Actions permissions | `enabled: true`, `allowed_actions: all`, `sha_pinning_required: false` |
| Лимит Actions | исчерпан (см. `docs/26`) |
| Artifacts | 23 файла, ~36 МиБ, retention 1 day |
| Branch protection / rulesets | недоступны (`403`, нужен Pro или public) |
| Размер `.git` | 12.49 MiB (`git count-objects -vH`) |
| Авторы коммитов | единственная identity `Mermaid Desktop Editor <dev@mermaideditor.local>` |
| Файлы вида `.env`/`*.key`/`*.pem` в истории | не найдены (`git log --all --diff-filter=A --name-only`) |
| Крупные файлы | `docs/screenshots/ui-consistency/diagnostics/*.json.txt` ~1.3 МБ каждый (тестовые трассы) |

## 4. Границы

**В scope:**

- аудит истории и содержимого перед публикацией;
- правки в репозитории, необходимые для публичного вида;
- настройки GitHub до и после переключения видимости;
- переключение видимости;
- разблокировка CI и выпуск `v0.5.0` штатной схемой.

**Вне scope:**

- подпись Developer ID/Authenticode и notarization (`sign.yml` остаётся ручным и необязательным);
- публикация пакета в npm (`"private": true` сохраняется);
- автообновления приложения;
- изменение кода приложения, кроме исправлений тестовой инфраструктуры под блокер №1;
- переписывание исторических документов `docs/`.

## 5. Решения

| # | Решение | Обоснование |
| --- | --- | --- |
| 1 | Репозиторий переводится в `public` | снимает лимит минут, даёт быстрые runner'ы и rulesets |
| 2 | Публичность принимается как необратимая | форки, клоны и кэши останутся после возврата в private |
| 3 | Порядок: аудит → правки → настройки → переключение → CI → релиз | переключение «в один клик», но только после контрольных точек |
| 4 | `"private": true` в `package.json` не меняем | это запрет на npm-публикацию, а не видимость репозитория |
| 5 | `v0.5.0` пересоздаётся на релизном SHA после зелёного CI | `release.yml` берётся из коммита тега; старый тег запустит старую схему |
| 6 | Windows E2E чинится, но публикацию не блокирует | публичность даёт бесплатные итерации; релиз ждёт зелёного `ci.yml` |
| 7 | `docs/` ведётся как хронология | старые документы не переписываются, новое состояние — новым документом (`docs/README.md`) |

## 6. Этап 1. Аудит перед публикацией

### 6.1. Секреты в истории и индексе

```bash
# 1) файлы подозрительного вида, когда-либо добавленные в историю
git log --all --diff-filter=A --name-only --pretty=format: | sort -u \
  | grep -Ei '\.env|secret|credential|token|\.pem$|\.key$|id_rsa|\.p12$|\.pfx$|\.keystore$'

# 2) содержимое истории на типовые токены
git log --all -p | grep -nEi 'ghp_|github_pat_|AKIA[0-9A-Z]{16}|BEGIN .*PRIVATE KEY|sk-[A-Za-z0-9]{20,}'

# 3) то, что реально попадёт в клон
git ls-files | grep -Ei '\.env|secret|credential|\.pem$|\.key$|\.p12$|\.pfx$'
```

Ожидаемо: пусто. Если что-то нашлось — остановиться и решать до публикации (ротация секрета обязательна:
удаление из истории не отменяет уже сделанные клоны).

### 6.2. Персональные данные и локальные пути

```bash
git log --format='%an <%ae>' | sort -u          # ожидается одна identity
git log --all -p | grep -nE '/Users/[A-Za-z0-9._-]+|/home/[A-Za-z0-9._-]+' | head
```

Локальные абсолютные пути в коммитах и документах допустимы, если это не раскрывает лишнего; проверить
выборку глазами.

### 6.3. Мусор и крупные файлы

- `.gitignore` покрывает `node_modules/`, `out/`, `release/`, `coverage/`, `playwright-report/`,
  `test-results/`, `.cache/`, `*.log`, `.env*`, `*.tsbuildinfo`.
- Опционально добавить `.idea/`, `.vscode/` — но это меняет `.gitignore` в новом коммите, что допустимо.
- Крупные диагностические JSON в `docs/screenshots/ui-consistency/diagnostics/` (~1.3 МБ) — тестовые
  трассы, персональных данных нет. Удалять не обязательно; решение владельца.

### 6.4. Лицензия и сторонние компоненты

- `LICENSE` (MIT) есть, GitHub покажет «MIT license».
- `LICENSES.md` перечисляет сторонние компоненты; проверить, что нет компонентов с несовместимой лицензией.
- В `electron-builder.yml` в `extraResources` попадают `LICENSE` и `LICENSES.md` — проверить после релиза.

### 6.5. Документы `docs/`

- ~480 файлов в `docs/`, включая скриншоты и диагностику; секретов нет.
- `docs/00-business/README.md`, `docs/04-implementation-plan/README.md` написаны в рамке «заказчик → исполнитель».
  Варианты: оставить как есть (конфиденциальных условий нет) или нейтрализовать формулировки **новым
  документом** (по правилу `docs/README.md` старые записи не редактируются).
- Документы `docs/25-release-artifact-quota-plan/README.md`, `docs/26` описывают квоту, лимиты и инфраструктуру — публиковать допустимо.

### 6.6. Ветки, теги, релизы

- На remote только `main` и теги `v0.1.0`, `v0.2.0`; локальные `v0.3.0`–`v0.5.0` не пушить до релиза.
- Релиз `v0.1.0` остаётся `latest` (решение C1 из `docs/06-publication-plan/README.md` не отменяется).

**Контрольная точка 1:** команды 6.1–6.2 дают пусто/одну identity; решение по `docs/` зафиксировано.

## 7. Этап 2. Правки в репозитории

Выполняются одним или несколькими коммитами **до** переключения видимости.

### 7.1. `docs/README.md` — правила ведения папки

Добавлен этим изменением: фиксирует неизменяемость старых записей и механизм переопределения.

### 7.2. README

- Проверить, что нет упоминаний приватности: `grep -ni 'private\|приватн' README.md` (ожидается пусто).
- После публикации добавить бейджи CI / license / latest release — **в коммите публикации**, чтобы бейджи
  не висели красными до переключения.
- Ссылка на `/releases/latest` уже уместна.

### 7.3. `CHANGELOG.md`

- Запись о публикации репозитория и о переходе релизов на draft GitHub Release — в раздел `Unreleased`
  или в `0.5.0`, если релиз ещё не выпущен.

### 7.4. `CONTRIBUTING.md` (желательно)

Минимум: как собрать (`npm ci`, `npm run dev`), как проверять (`lint`, `typecheck`, `test:unit`, `test:e2e`),
требования к PR (зелёный CI, осмысленное описание), политика тестов (не ослаблять проверки).

### 7.5. `.gitattributes` (желательно)

Причина: на Windows checkout получает CRLF, из-за чего уже был баг с текстом лицензии в «О программе».

```gitattributes
* text=auto eol=lf
*.ps1 text eol=crlf
```

Добавлять отдельным коммитом; после — прогнать `git status` и убедиться, что массовой перенормировки
рабочего дерева нет (иначе коммит станет шумным).

### 7.6. `package.json` и метаданные

- `"private": true` оставить.
- Проверить `repository`, `homepage`, `bugs`, `license` (уже заполнены).

### 7.7. `SECURITY.md`

Проверить актуальность: канал сообщения (private vulnerability reporting), поддерживаемые версии,
что считается уязвимостью для offline-приложения (обход CSP, санитайзер SVG, IPC-эскалация, выход за
пределы выбранного пути).

**Контрольная точка 2:** перечисленные файлы в коммите, `npm run lint`, `npm run typecheck`,
`npm run test:unit`, `npm run format:check` зелёные.

## 8. Этап 3. Настройки GitHub до переключения

Работают и для private, поэтому делаются заранее.

```bash
gh repo edit xav-developer/mermaid-desktop-editor \
  --description "Offline cross-platform Mermaid diagram editor (Electron + Vue 3 + CodeMirror 6)" \
  --add-topic mermaid --add-topic electron --add-topic vue --add-topic typescript \
  --add-topic codemirror --add-topic desktop-app --add-topic diagram-editor --add-topic offline
```

- Settings → General → Social preview: изображение 1280×640 (можно из `docs/screenshots/light.png`).
- Settings → Actions → General:
  - Workflow permissions → **Read repository contents** (workflow сам объявляет `contents: write` там, где нужно);
  - Fork pull request workflows → **Require approval for all outside collaborators**;
  - «Allow GitHub Actions to create and approve pull requests» → **выключено**.
- Убедиться, что нет self-hosted runner'ов, deploy keys и лишних секретов:

```bash
gh api repos/xav-developer/mermaid-desktop-editor/actions/runners
gh api repos/xav-developer/mermaid-desktop-editor/keys
gh api repos/xav-developer/mermaid-desktop-editor/actions/secrets
```

- Artifact and log retention оставить `1 day` до публикации (экономия); после — см. §10.

**Контрольная точка 3:** description/topics заполнены, права Actions ограничены, секретов и runner'ов нет.

## 9. Этап 4. Переключение видимости

Выполняется владельцем, отдельным осознанным действием, в спокойное окно.

```bash
# финальная проверка
git status --short
git log --oneline -3
gh repo view xav-developer/mermaid-desktop-editor --json visibility,licenseInfo

# переключение (необратимо по факту)
gh repo edit xav-developer/mermaid-desktop-editor \
  --visibility public \
  --accept-visibility-change-consequences
```

**Контрольная точка 4 (сразу после):**

```bash
# 1) анонимный клон
git clone --depth 1 https://github.com/xav-developer/mermaid-desktop-editor /tmp/mde-public-check

# 2) видимость и лицензия
gh repo view xav-developer/mermaid-desktop-editor --json visibility,licenseInfo

# 3) релиз скачивается без авторизации
curl -sIL https://github.com/xav-developer/mermaid-desktop-editor/releases/download/v0.1.0/SHA256SUMS.txt | head -1

# 4) Actions запускаются
gh run list -R xav-developer/mermaid-desktop-editor -L 3
```

## 10. Этап 5. Настройки после переключения

1. **Security:** Settings → Code security
   - Dependabot alerts и Dependabot security updates — включить;
   - Secret scanning и Push protection — включить;
   - Private vulnerability reporting — включить;
   - CodeQL → Default setup (для TS/JS это базовый SAST без своего workflow).
2. **Branch protection / ruleset для `main`** (теперь доступно):
   - require pull request before merging — по желанию (solo-проект может работать без);
   - require status checks: `Lint, typecheck, unit`, `Filesystem tests (*)`, `E2E (*)`;
   - запрет force-push и удаления ветки.
3. **Retention:** если Billing подтверждает, что на public артефакты не тарифицируются — поднять
   Artifact and log retention до 7 дней, чтобы логи падений были доступны при разборе issue.
4. **Forking:** оставить разрешённым (MIT), но помнить про approve для внешних PR.
5. **Discussions/Wiki/Projects:** оставить выключенными, если не используются.

## 11. Этап 6. Разблокировка CI и релиз v0.5.0

1. Запушить текущее состояние в `main` — CI пойдёт на бесплатных public-runner'ах.
2. Довести до зелёного `ci.yml`:
   - блокер №1 (`Worker teardown timeout`) — по `docs/26-release-blockers/windows-e2e-teardown.md`;
   - итерации теперь бесплатны, но каждая ~15 минут, поэтому не плодить лишние прогоны.
3. Дождаться успешного `ci.yml` для релизного SHA.
4. Пересоздать тег на этом SHA и запушить:

```bash
git tag -f -a v0.5.0 -m "Mermaid Desktop Editor 0.5.0" <release-sha>
git push origin v0.5.0
```

5. Дождаться `prepare → build ×3 → finalize`; draft виден только владельцу до публикации.
6. Проверить результат:

```bash
gh release view v0.5.0 --json isDraft,assets \
  --jq '{isDraft, assets: [.assets[] | {name, size}]}'
gh api repos/xav-developer/mermaid-desktop-editor/actions/artifacts --jq '.total_count'
```

Ожидается: `isDraft: false`, три ассета (`.dmg`, `.AppImage`, `.exe`) плюс `SHA256SUMS.txt`,
`total_count == 0` (кроме отчётов Playwright на падениях и ручного `sign.yml`).

## 12. Проверки и приёмка

| # | Критерий | Как проверить |
| --- | --- | --- |
| 1 | Репозиторий публичный | `gh repo view --json visibility` → `PUBLIC` |
| 2 | Анонимный клон работает | `git clone --depth 1 <url>` без авторизации |
| 3 | Лицензия видна | `licenseInfo.key == "mit"` |
| 4 | В истории нет секретов | команды §6.1 пусты, при наличии — gitleaks чист |
| 5 | Персональные данные не раскрыты | одна identity, нет домашних путей в истории |
| 6 | Security включён | Dependabot/secret scanning/push protection/CodeQL в Security |
| 7 | `main` защищён | ruleset требует статус-чеки |
| 8 | CI зелёный на public-runner'ах | `gh run list` → success |
| 9 | Релиз `v0.5.0` опубликован | три ассета + `SHA256SUMS.txt`, `isDraft: false` |
| 10 | Квота artifacts не растёт | `actions/artifacts` → 0 после релиза |
| 11 | Документация ведётся по правилам | `docs/README.md` существует, новый документ объявляет переопределение |

## 13. Риски и откат

| Риск | Вероятность | Митигация |
| --- | --- | --- |
| Секрет в истории, не замеченный при аудите | низкая | §6.1 + gitleaks; при находке — ротация и `git filter-repo`, но клоны останутся |
| Абуз бесплатных runner'ов через PR | средняя | approve для внешних PR, нет секретов в CI, нет `pull_request_target` |
| Спам в issues | средняя | шаблоны уже есть, модерация, при необходимости — ограничение взаимодействия |
| Жалобы на неподписанные сборки | высокая | предупреждения в README и release notes уже есть |
| Невозможность «отыграть» публикацию | 100% | решение принимается один раз; клоны и форки остаются |
| Windows E2E остаётся красным и блокирует релиз | средняя | чинить по `docs/26`; крайний вариант — неблокирующий Windows-jоb с записью в документации |

Откат видимости (если понадобится):

```bash
gh repo edit xav-developer/mermaid-desktop-editor \
  --visibility private --accept-visibility-change-consequences
```

Последствия отката: минуты снова расходуются из квоты, внешние ссылки на issues/PR перестают работать,
rulesets и security-фичи для public отключаются. Код, уже склонированный и форкнутый, остаётся снаружи.

## 14. Порядок выполнения и оценка

| Шаг | Действие | Оценка |
| --- | --- | --- |
| 1 | Аудит истории, секретов, документов (этап 1) | 30–60 мин |
| 2 | Правки в репозитории (этап 2) | 30–60 мин |
| 3 | Настройки GitHub до переключения (этап 3) | 15 мин |
| 4 | Переключение + smoke-проверки (этап 4) | 10 мин |
| 5 | Security и rulesets (этап 5) | 15 мин |
| 6 | Зелёный CI, тег, релиз (этап 6) | 1–3 часа (зависит от блокера №1) |

## 15. Definition of Done

1. Репозиторий `public`, лицензия MIT видна, анонимный клон и скачивание релиза работают.
2. Аудит истории закрыт: секретов и персональных данных нет; результаты проверок зафиксированы новым
   документом (по правилу `docs/README.md`), а не правкой старых.
3. Security-фичи включены, `main` защищён статус-чеками.
4. `ci.yml` зелёный на бесплатных public-runner'ах.
5. `v0.5.0` опубликован штатной схемой: три ассета, `SHA256SUMS.txt`, `actions/artifacts == 0`.
6. `docs/26-release-blockers/actions-quota.md` переопределён новым документом: блокер №2 снят фактом
   публикации; блокер №1 либо закрыт, либо явно принят как известное ограничение.
