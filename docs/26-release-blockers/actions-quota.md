# Actions: джобы падают мгновенно (лимит минут)

**Статус:** блокирует любой запуск CI и релиз.
**Проявление:** все job'ы завершаются за 2–3 секунды, не выполнив ни одного шага.

## Симптом

Прогон `ci.yml` для SHA `f5f6af1` (run `46714812335`, `2026-12-01T18:26:47Z`):

```
Lint, typecheck, unit          | failure   (завершён за 2 с)
Filesystem tests (windows-2025)| failure   (завершён за 2 с)
Filesystem tests (ubuntu-24.04)| failure   (завершён за 3 с)
Filesystem tests (macos-15)    | failure   (завершён за 2 с)
E2E (${{ matrix.os }})         | skipped
Package (${{ matrix.os }})     | skipped
```

Через API видно, что job'ы не получили runner и не выполнили шагов:

```bash
gh api repos/xav-developer/mermaid-desktop-editor/actions/runs/46714812335/jobs \
  --jq '.jobs[] | {name, runner_name, runner_group_name, labels}'
```

```json
{"labels":["ubuntu-24.04"],"name":"Lint, typecheck, unit","runner_name":"","runner_group_name":""}
{"labels":["windows-2025"],"name":"Filesystem tests (windows-2025)","runner_name":"","runner_group_name":""}
{"labels":["macos-15"],"name":"Filesystem tests (macos-15)","runner_name":"","runner_group_name":""}
```

`steps: []` и пустой `runner_name` — признак того, что работа не начиналась.

## Как отличить от поломки workflow

| Признак | Ошибка в YAML/коде | Лимит минут / биллинг |
| --- | --- | --- |
| Джобы создаются | да | да |
| Названия джоб из `${{ matrix.os }}` не подставлены | нет, YAML парсится и матрица раскрывается | да, job не запускается |
| `steps` пустой | нет, шаги видны, но падают | да |
| `runner_name` пустой | нет, runner назначен | да |
| Длительность | минуты | секунды |

В нашем случае YAML валиден (проверялся `js-yaml`, локальные тесты и pre-commit проверки зелёные),
`actions/permissions` показывает `{"enabled":true,"allowed_actions":"all"}` — Actions не отключены.
Значит отказ платформенный: исчерпан лимит минут или сработал spending limit.

## Как подтвердить

Только в UI, потому что REST-эндпоинт биллинга требует scope `user`:

```
Settings → Billing → Usage → GitHub Actions
Settings → Billing → Spending limits
```

Проверка через `gh` сейчас недоступна:

```bash
gh api /users/xav-developer/settings/billing/actions
# gh: This API operation needs the "user" scope. To request it, run: gh auth refresh -h github.com -s user
```

Чтобы посмотреть из CLI, нужно добавить scope:

```bash
gh auth refresh -h github.com -s user
```

## Почему лимит исчерпан

План (`docs/25`, §2.4) оценивал **~82 учётных минуты** на один push в `main` и **~120** на релиз.
Фактически отладка Windows E2E потребовала ~15 полных прогонов `ci.yml`, а в каждом прогоне:

- `filesystem` и `e2e` идут на macOS (`macos-15`) с коэффициентом **×10**;
- `filesystem` и `e2e` идут на Windows с коэффициентом **×1.67**;
- только `quality` и `package` — Linux (×1).

Только macOS-часть одного прогона: `filesystem` ~3 мин ×3 ОС, `e2e` ~7 мин ×3 ОС; с множителями это
порядка 100+ учётных минут за прогон. Пятнадцать прогонов дают оценку 1.2–1.8 тыс. минут при
бесплатных ~2000 ($12).

Вывод: итеративная отладка на CI израсходовала тот самый бюджет, ради экономии которого делался план.

## Как восстановить

1. **Дождаться нового расчётного периода** — самый дешёвый путь.
2. **Добавить платёжный метод и малый spending limit** (Billing → Spending limits). На Free-плане без
   платёжного метода превышение блокирует запуск, а не списывает деньги; с методом начнутся списания.
3. **Проверить, не отключены ли Actions** после инцидента: `gh api repos/.../actions/permissions`.

## Как сократить расход до следующей попытки

1. macOS-джобы (`filesystem`, `e2e`) запускать **только по тегу и `workflow_dispatch`**, оставив на push
   Linux/Windows. Это убирает главный множитель ×10.
2. Не перезапускать весь workflow ради одного job'а: `gh run rerun <id> --failed` (перезапускает только
   упавшие).
3. Перед push прогонять `npm run test:e2e` локально — это ловит большинство проблем, кроме
   Windows-специфичных.
4. Не держать промежуточные диагностические коммиты: каждый push в `main` — полный прогон.
5. Оставить `concurrency` с `cancel-in-progress: true` для `ci.yml` (уже настроено) — отменяет
   устаревшие прогоны на той же ветке.
6. Отчёты Playwright уже ограничены `retention-days: 1`.
7. При необходимости: объединить `filesystem` с `quality` (один Linux-прогон `vitest`) — экономит две
   OS-матрицы, но снижает кроссплатформенное покрытие файловых тестов.

## Артефакты

После серии упавших прогонов в хранилище остались отчёты Playwright:

```
23 артефакта, 37 985 975 байт (~36 МиБ), retention 1 day
```

Они истекут сами; на квоту artifact storage влияют незначительно, но при исчерпанном лимите Actions
загрузка новых артефактов тоже может быть недоступна.

## Рекомендуемый порядок

1. Восстановить минуты (ожидание периода или платёжный метод).
2. Внести правки по Windows E2E из [windows-e2e-teardown.md](windows-e2e-teardown.md).
3. Ограничить macOS-джобы тегом/ручным запуском, чтобы следующая итерация стоила в разы дешевле.
4. Один прогон `ci.yml` на push → зелёный.
5. Пересоздать `v0.5.0` на релизном SHA и запустить `release.yml`.
