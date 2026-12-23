# Блокеры релиза v0.5.0

**Дата:** 2026-12-02
**Состояние:** релиз **не выпущен**, `main` запушен (`f5f6af1`), тег `v0.5.0` не перемещён.
**Связанный план:** `docs/25-release-artifact-quota-plan/README.md`

## Что уже сделано

1. Релизная схема переведена на draft GitHub Release: бинарники не проходят через `actions/upload-artifact`
   (коммит `66177bf`). Это исходная задача плана, и она выполнена: `ci.yml` больше не грузит бинарники,
   упаковка привязана к релизному workflow.
2. E2E-набор сделан кроссплатформенным (коммиты `bfd1271` … `8d1927b`): разделители путей Windows,
   субпиксельная геометрия, CRLF в лицензии, нормализация путей в monkeypatch, гонки «открыл → измерил»,
   порядок проверки тоста, retry на транзиентный `EPERM` при rename, закрытие соединения Playwright после
   имитации краха.
3. Две неудачные попытки закрытия приложения откачены (`63e1696`, `f5f6af1`): они ломали E2E на всех ОС.

Итог по тестам: **175 из 175 E2E-тестов проходят на Windows**, Linux и macOS E2E зелёные,
`quality`, `filesystem`, `package` зелёные.

## Два независимых блокера

| # | Блокер | Документ |
| --- | --- | --- |
| 1 | `E2E (windows-2025)` красный из-за `Worker teardown timeout`: воркер Playwright не завершается после успешного прогона | [windows-e2e-teardown.md](windows-e2e-teardown.md) |
| 2 | Actions не запускает джобы: все падают за 2–3 секунды без шагов и без runner'а — исчерпан лимит минут | [actions-quota.md](actions-quota.md) |

Блокеры независимы. Даже если починить teardown, релиз не соберётся, пока не восстановлен лимит Actions.
И наоборот: при живом лимите релиз всё равно упирается в красный `E2E (windows-2025)`, потому что
`scripts/release-preflight.mjs` требует успешный прогон `ci.yml` для SHA тега.

## Состояние репозитория

```
HEAD = origin/main = f5f6af1
дерево f5f6af1 совпадает с 8d1927b (последнее состояние, где тесты проходят)
тег v0.5.0 -> bda65ea (коммит ДО релизных изменений, перемещать обязательно)
релиз v0.5.0 не создан
actions/artifacts: 23 файла, ~36 МиБ (отчёты Playwright с упавших прогонов, retention 1 day)
```

## Почему тег нельзя пушить как есть

`release.yml` берётся из коммита тега. `v0.5.0` указывает на `bda65ea`, где ещё старая схема
(`upload-artifact` + `softprops/action-gh-release`) и нет `.github/release-notes.md`.
Такой push запустит старый workflow.

## Порядок восстановления

1. Восстановить Actions (см. [actions-quota.md](actions-quota.md)).
2. Снизить стоимость прогонов до следующей попытки: macOS-джобы только по тегу и `workflow_dispatch`.
3. Решить судьбу Windows E2E (см. [windows-e2e-teardown.md](windows-e2e-teardown.md), раздел «Варианты»).
4. Получить зелёный `ci.yml` для релизного SHA.
5. Пересоздать тег на этом SHA и запустить `release.yml`.
6. Проверить релиз: три ассета, `SHA256SUMS.txt`, `actions/artifacts == 0`.

## Диагностика, которая осталась в коде

Пока проблема не закрыта, в репозитории намеренно оставлена инструментовка:

- `tests/e2e/helpers.ts` — `liveLaunches` / `closeStats`, экспорт `pendingLaunches()` и `closeCounters()`;
- `tests/e2e/workspaceLayout.spec.ts` — `test.afterAll`, печатающий `ACTIVE_HANDLES`, `PENDING_LAUNCHES`,
  `CLOSE_COUNTERS` в лог job'а.

Это временный код. После решения проблемы его нужно удалить (список — в
[windows-e2e-teardown.md](windows-e2e-teardown.md), раздел «Как убрать диагностику»).
