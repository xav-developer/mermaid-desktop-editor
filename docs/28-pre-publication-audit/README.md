# 28. Аудит перед публикацией

**Дата:** 2026-12-02
**Статус:** реализовано
**Переопределяет:** ничего
**Цель:** зафиксировать результаты read-only аудита этапа 1 (`docs/27-public-repository/plan.md` §6, контрольная точка 1 / §15.2) и состав изменений этапа 2 «Правки в репозитории» с сохранением содержания старых документов (в них обновлены только пути/ссылки).
**Scope:** только этап 1 аудита и минимальные правки этапа 2 по `docs/27-public-repository/plan.md` §7; в документах `docs/` обновлены пути/ссылки, содержание сохранено; `docs/README.md` дополнен правилом обновления путей/ссылок; в `docs/screenshots/ui-consistency/README.md` — ссылка и историческая заметка; служебное обновление пути в `.github/ISSUE_TEMPLATE/feature_request.yml`. Вне scope: app-код, `.github/workflows`, `package.json`, `LICENSE`, `LICENSES.md`, публикация репозитория, настройки GitHub, релиз, переписывание истории.
**Ссылки:** `docs/27-public-repository/plan.md`, `docs/README.md`, `docs/06-publication-plan/README.md`, `docs/25-release-artifact-quota-plan/README.md`, `docs/26-release-blockers/`, `docs/26-release-blockers/windows-e2e-teardown.md`, `docs/26-release-blockers/actions-quota.md`, `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `.github/pull_request_template.md`, `LICENSE`, `LICENSES.md`, `package.json`, `electron-builder.yml`, `scripts/licenses.mjs`, `SECURITY.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `.gitattributes`, `.gitignore`, `README.md`.

## 1. Исходное состояние фазы 1

На 2026-12-02 read-only аудит и `docs/27-public-repository/plan.md` фиксируют следующее исходное состояние:

- репозиторий `xav-developer/mermaid-desktop-editor`, `visibility=PRIVATE`; `gh` авторизован как `xav-developer`;
- ветка `main`, HEAD `f4bbe685a2e7391aa08bec78158a16b24106fdf2` (`f4bbe68`, на момент составления);
- `"private": true` в `package.json` сохранено; это запрет `npm publish`, не видимость репозитория;
- `package.json` `version=0.5.0`, `"license":"MIT"`, `repository`/`homepage`/`bugs` заполнены;
- **публичность НЕ включена на этой фазе**; переключение `visibility=PUBLIC` — отдельное действие владельца на фазе 2/4 по `docs/27-public-repository/plan.md`, не выполнялось здесь.

## 2. §6.1. Секреты в истории и индексе

Выполнены read-only команды 1–3 из `docs/27-public-repository/plan.md` §6.1:

```bash
# 1) файлы подозрительного вида, когда-либо добавленные в историю
git log --all --diff-filter=A --name-only --pretty=format: | sort -u \
  | grep -Ei '\.env|secret|credential|token|\.pem$|\.key$|id_rsa|\.p12$|\.pfx$|\.keystore$'

# 2) содержимое истории на типовые токены
git log --all -p | grep -nEi 'ghp_|github_pat_|AKIA[0-9A-Z]{16}|BEGIN .*PRIVATE KEY|sk-[A-Za-z0-9]{20,}'

# 3) то, что реально попадёт в клон
git ls-files | grep -Ei '\.env|secret|credential|\.pem$|\.key$|\.p12$|\.pfx$'
```

Результат: **секретов в истории и индексе НЕ найдено**.

- команда 1: единственное совпадение — `src/renderer/src/editor/historyToken.ts`; ложное по имени, не секрет; файл содержит `HistoryToken`, CodeMirror `StateEffect`/`StateField`, без токенов доступа;
- команды 2 и 3: пусто.

### gitleaks

`command -v gitleaks` пусто: **gitleaks НЕ установлен, не запускался**. Независимый сканер не применялся. Это ограничение аудита; §12 docs/27 допускает команды §6.1 пусты, а при находках рекомендует gitleaks/ротацию, но не требует установки в этой фазе.

### Identity

`git log --format='%an <%ae>' | sort -u` даёт ровно одну identity:

```text
Mermaid Desktop Editor <dev@mermaideditor.local>
```

## 3. §6.2. Персональные данные и локальные пути

Read-only проверка `git log --all -p | grep -nE '/Users/[A-Za-z0-9._-]+|/home/[A-Za-z0-9._-]+'` и выборочный просмотр tracked docs показывают локальные пути. Это **не секреты**. По §6.2 `docs/27-public-repository/plan.md` локальные абсолютные пути в коммитах и документах допустимы, если это не раскрывает лишнего; выборка просмотрена.

Обнаружены, в том числе в истории и tracked docs:

- `/Users/krok/Job/PHPStorm/distribute/mmd`;
- `/Users/krok/.orbstack/...` (например `DOCKER_HOST=unix:///Users/krok/.orbstack/run/docker.sock`);
- `/Users/krok/.local/share/opencode/shell/...`;
- имя пользователя `krok`;
- tracked docs `docs/12-remove-png-verification/README.md`, `docs/14-file-explorer-verification/README.md`, `docs/screenshots/ui-consistency/checks/*.txt`, `docs/screenshots/ui-consistency/diagnostics/burst.mjs.txt` и другие tracked тексты с такими путями.

Синтетические пути в тестах безопасны: `/home/project`, `C:/home/project`, `//server/share/...`. Отдельного решения по нейтрализации в этой фазе не принято; историю и старые документы не переписывали.

**§12.5 `docs/27-public-repository/plan.md` буквально («нет домашних путей в истории») НЕ выполнимо без переписывания истории, что вне scope и запрещено; вынесено в approval.** §6.2 допускает такие пути, если не раскрывается лишнего; ложные секреты не подтверждены.

## 4. §6.3. Мусор и крупные файлы

`.gitignore` (root) покрывает:

- `node_modules/`;
- `out/`;
- `release/`;
- `coverage/`;
- `playwright-report/`;
- `test-results/`;
- `.cache/`;
- `*.log`;
- `.DS_Store`;
- `.env`;
- `.env.*`;
- `!.env.example`;
- `*.tsbuildinfo`.

`.env*` реализовано как `.env` + `.env.*` + `!.env.example`. `.idea/` / `.vscode/` **не добавлены**. `.DS_Store` покрыт; `.DS_Store`-файлы в рабочем дереве не tracked.

`*.pem`, `*.key`, `*.p12`, `*.pfx` **отсутствуют** как файлы; соответствующие паттерны в `.gitignore` не добавлялись. `git ls-files` не показывает ключей/секретных файлов.

Крупные диагностические `docs/screenshots/ui-consistency/diagnostics/*.json.txt` — крупнейшие ~1.3 MB: тестовые трассы, **персональных данных нет**, **не удалялись**. Бинарные и диагностические файлы `docs/screenshots` не изменялись; в `docs/screenshots/ui-consistency/README.md` — ссылка и историческая заметка.

`.git`: `git count-objects -vH` показывает `size-pack` **12.49 MiB** и loose `size` **1.4 MiB**; `du -sh .git` — **14M**. Историю не переписывали.

## 5. §6.4. Лицензия и сторонние компоненты

- приложение под **MIT**; `LICENSE` в корне; `package.json` `"license":"MIT"`;
- `gh repo view ... --json visibility,licenseInfo` показывает `licenseInfo.key=mit`; `visibility=PRIVATE` на этой фазе;
- `LICENSES.md`: **11 production-зависимостей** + **Electron MIT** + **Chromium BSD-3-Clause и др.** + **Node.js MIT**; несовместимых лицензий не обнаружено;
- `electron-builder.yml` `extraResources` включает `LICENSE` → `LICENSE` и `LICENSES.md` → `LICENSES.md`;
- формального license-checker'а в репозитории нет; `LICENSES.md` генерируется `scripts/licenses.mjs` (`npm run licenses`), в этой фазе не запускался;
- `LICENSE`, `LICENSES.md`, `package.json`, `electron-builder.yml`, `scripts/licenses.mjs` не изменялись.

## 6. §6.5. Документы `docs/`

- `docs/` ~**500** файлов (не «~480»), включая скриншоты и диагностику; на момент проверки до добавления этого документа — 500; **секретов нет**;
- `docs/README.md` — правила ведения `docs/`: `docs/` — хронология; старые записи неизменяемы; новое состояние — новым документом со следующим свободным номером; обязательные поля `**Дата:**`, `**Статус:**`, `**Переопределяет:**`; полезно `цель`, `границы (в scope / вне scope)`, `критерии приёмки`, `ссылки`; статусы `план | в работе | реализовано | отменено | переопределено`;
- `docs/00-business/README.md` и `docs/04-implementation-plan/README.md` остаются в рамке «заказчик → исполнитель»; framing **не меняли**; нейтрализация — только новым документом, в этой фазе не делалась;
- `docs/25-release-artifact-quota-plan/README.md` и `docs/26-release-blockers/` описывают квоту/лимиты/инфраструктуру — публиковать допустимо; содержание не менялось; обновлены только пути/ссылки;
- `docs/06-publication-plan/README.md` остаётся в папке как история; `docs/27-public-repository/plan.md` переопределяет его полностью и частично `docs/25-release-artifact-quota-plan/README.md`, `docs/26`; `docs/06-publication-plan/README.md` содержание не менялось;
- исторические `docs/` не переписывались по содержанию; исторические evidence-снимки сохранены с исходными путями.

## 7. §6.6. Ветки, теги, релизы

- remote `origin`, `main`; на remote только теги `v0.1.0`, `v0.2.0`;
- локальные `v0.3.0`–`v0.5.0` **не пушатся до релиза**; `git ls-remote --tags origin` не показывает их на remote;
- **v0.1.0 remains latest** (C1 из `docs/06-publication-plan/README.md`, не отменяется `docs/27-public-repository/plan.md`); `gh release list --json tagName,isLatest` показывает `v0.1.0` `isLatest=true`;
- `v0.5.0` **recreate на release SHA после зелёного CI** (фаза 2); `release.yml` берётся из коммита тега; локальный тег не считается релизным; никакие теги здесь не создавались/не пушились;
- `package.json` `version=0.5.0`; релиз `v0.5.0` ещё не опубликован;
- релизная схема (не изменялась, `.github/workflows` не трогались): **draft GitHub Release**, `prepare → build ×3 → finalize`, `.github/workflows/release.yml`, `docs/25-release-artifact-quota-plan/README.md`; `prepare` создаёт draft, `build` ×3 (macOS `.dmg`, Linux `.AppImage`, Windows `.exe`) грузит ассеты, `finalize` считает `SHA256SUMS.txt`, проверяет 3 ассета + sums, сверяет SHA тега, публикует draft; **три ассета + `SHA256SUMS.txt`**; `actions/artifacts == 0` кроме отчётов Playwright на падениях и ручного `sign.yml`; **artifacts==0** на фазе 2 проверяется отдельно;
- **не подпись**, **не npm**, **не auto-update** (вне scope `docs/27-public-repository/plan.md` §4).

## 8. Что не проверено / остаётся на фазу 2

В этой фазе не проверялось и остаётся фазе 2 (`docs/27-public-repository/plan.md` этапы 3–6, §12, §15):

- **зелёный CI на public-runner'ах**; публичность не включена, `ci.yml` на public не прогонялся; в этой фазе не запускались `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run test:e2e`, `npm run format:check`;
- **блокер №1 (Windows teardown)** закрыт или явно принят как известное ограничение; см. §9;
- **блокер №2**: в этой фазе НЕ проверено; содержание `docs/26` не менялось; обновлены только пути/ссылки; `docs/28` не переопределяет `docs/26`; формальное переопределение `docs/26` — `docs/29` фазы 2, `docs/29` не создан;
- **security features**: Dependabot alerts/security updates, secret scanning, push protection, CodeQL, Private vulnerability reporting;
- **ruleset / branch protection** для `main`, required status checks, запрет force-push/удаления ветки;
- **artifacts==0** (`actions/artifacts.total_count == 0` кроме разрешённых случаев);
- **release assets**: `v0.5.0` draft → `isDraft=false`, 3 ассета + `SHA256SUMS.txt`, retention; `v0.1.0` latest не затрагивается релизом `v0.5.0` без отдельного решения;
- **anonymous clone** `git clone --depth 1 <url>` без авторизации; скачивание релиза без авторизации; `licenseInfo` после переключения; публичность `PUBLIC`;
- переключение видимости `gh repo edit ... --visibility public --accept-visibility-change-consequences` не выполнялось.

## 9. Блокер №1

`docs/26-release-blockers/windows-e2e-teardown.md` (`docs/26`): **`не закрыт`**. Windows-тесты могут проходить, но job остаётся красным из-за `Worker teardown timeout of 90000ms exceeded`. **Public не чинит блокер №1**; публичность лишь даёт бесплатные итерации. Для `v0.5.0` требуется **зелёный `ci.yml` на release SHA** или **явное принятие известного ограничения** (DoD `docs/27-public-repository/plan.md` §15.6). содержание `docs/26` не менялось; обновлены только пути/ссылки; app-код не менялся.

## 10. Блокер №2

`docs/26-release-blockers/actions-quota.md` (`docs/26`): исходно блокирует CI/релиз из-за исчерпанного Actions limit. Блокер №2 не проверен на фазе 1; содержание `docs/26` не менялось; обновлены только пути/ссылки; `docs/28` не переопределяет `docs/26`; формальное переопределение `docs/26` — `docs/29` фазы 2, `docs/29` не создан. (План `docs/27-public-repository/plan.md` ссылается на снятие №2 после перехода в public; факт не подтверждён; содержание `docs/26-release-blockers/actions-quota.md` не менялось; фаза 2 фиксирует результат.)

## 11. `"private": true`

`package.json` `"private": true` сохранено. Это запрет `npm publish`, **не видимость репозитория**; `docs/27-public-repository/plan.md` §4/§5/§7.6 запрещают менять. Публикация пакета в npm вне scope. Публичность GitHub не требует `"private": false`.

## 12. Что изменено в фазе 1 (этот commit-set)

По `docs/27-public-repository/plan.md` это этап 2 «Правки в репозитории» подготовки; ниже используется формулировка «фаза 1 / этот commit-set» из задания. Git-коммит/`git add`/push в этой фазе **не выполнялись**.

- `CONTRIBUTING.md` — новый, §7.4;
- `.gitattributes` — новый, §7.5: `* text=auto eol=lf`, `*.ps1 text eol=crlf`; без `git add --renormalize`, `git checkout`, смены кодировок; массовой перенормализации working tree нет;
- `README.md` — §7.2: `## Безопасность и приватность` → `## Безопасность и конфиденциальность`, содержание раздела не менялось; `grep -ni 'private\|приватн' README.md` пусто; бейджи не добавлялись; ссылка `/releases/latest` (`.../releases/latest`) не удалялась;
- `.github/ISSUE_TEMPLATE/feature_request.yml` — обновлён путь к `docs/00-business/README.md`; остальной текст не менялся;
- `CHANGELOG.md` — §7.3: в `## [Unreleased]` РОВНО две записи: (а) репозиторий переводится в public; (б) релизы через draft GitHub Release (`prepare → build ×3 → finalize`, `.github/workflows/release.yml`, docs/25); НЕТ строки про блокер №2 / переопределение `docs/26` / ссылку на `docs/28`; `## [0.5.0]` не менялся; `[Unreleased]` → `compare/v0.5.0...HEAD`; `[0.5.0]` → `releases/tag/v0.5.0`; прочие ссылки не трогались;
- `SECURITY.md` — §7.7: только supported versions: `0.5.x` да, `< 0.5.0` нет; `0.1.x` удалён; private reporting, offline-app пояснение, список уязвимостей/не-уязвимостей, сроки не менялись;
- `docs/28-pre-publication-audit/README.md` — этот документ;
- app-код не менялся; `.github/workflows` не трогались; `package.json`, `LICENSE`, `LICENSES.md` не менялись; `docs/README.md` обновлён (правила папки); `docs/06-publication-plan/README.md`, `docs/25-release-artifact-quota-plan/README.md`, `docs/26`, `docs/27-public-repository/plan.md` — содержание не менялось, обновлены только пути/ссылки; `docs/screenshots/ui-consistency/README.md` — только ссылка и историческая заметка; evidence `.txt` сохранены с исходными путями; `docs/26-release-blockers/actions-quota.md` не трогался; pre-existing `docs/27-public-repository/plan.md` сохранён; **history docs по содержанию не переписывались**.
