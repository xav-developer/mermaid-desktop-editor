# Windows E2E: `Worker teardown timeout`

**Статус:** не закрыт. Windows-тесты проходят полностью, но job остаётся красным.
**Затронуто:** `.github/workflows/ci.yml` (job `E2E (windows-2025)`), тесты `tests/e2e/**`.
**Последний известный SHA:** `f5f6af1` (дерево = `8d1927b`).

## Симптом

В логе job'а `E2E (windows-2025)` при **нуле упавших тестов**:

```
  175 passed (14.4m)
  10 skipped

Worker teardown timeout of 90000ms exceeded.

Failed worker ran 178 tests, last 10 tests were:
tests\e2e\ui.spec.ts:30:5 › поиск по тексту открывает панель CodeMirror
...
##[error]Process completed with exit code 1.
```

Playwright запускает тесты в дочернем процессе-воркере. После прогона воркер должен завершиться сам.
Здесь он не выходит за 90 секунд, Playwright убивает его и помечает прогон ошибочным — даже если все
тесты зелёные. Для релиза это критично: `scripts/release-preflight.mjs` требует `conclusion == success`
у всего `ci.yml`, поэтому красный Windows-job блокирует публикацию.

## Что известно

### Незакрытые handle'ы

Перед завершением воркера печатается список активных handle'ов (`process._getActiveHandles()`):

| Платформа | `ACTIVE_HANDLES` |
| --- | --- |
| macOS (норма) | `["Pipe","Socket","Socket"]` |
| Windows (проблема) | `["Pipe"]` + 12 × `Socket`, из них два `Socket remote:127.0.0.1` |

Сокеты с `remote:127.0.0.1` — соединения Playwright с инспектором Electron (`--inspect`, WebSocket на
localhost). macOS-эталон показывает, что двух сокетов достаточно для штатного завершения, а лишние
`Socket` на Windows удерживают event loop.

### Счётчики закрытия приложений

`CLOSE_COUNTERS` в том же прогоне:

```json
{"graceful":209,"killed":2,"killedTitles":[
  "watchers create/rename/unlink, selected removal, missing document и Save As",
  "Mermaid: recovery write ACK предшествует публикации/drop; Close cancel сохраняет lifecycle"
]}
```

То есть 209 приложений закрылись штатно, два пришлось завершать принудительно. `PENDING_LAUNCHES`
дополнительно показывал тест `отмена закрытия оставляет окно и документ`.

## Найденная причина (исправлена)

`tests/e2e/lifecycle.spec.ts:59` («отмена закрытия оставляет окно и документ») в `finally` делал только:

```ts
await launched.app.evaluate(({ app }) => app.exit(0)).catch(() => undefined)
```

`app.exit(0)` убивает процесс, но **не закрывает соединение Playwright** — объект `ElectronApplication`
остаётся жить, его сокет тоже. Это ровно тот случай, который виден в `PENDING_LAUNCHES`.

Исправление (внесено, локально проверено — 4 теста `lifecycle.spec.ts` зелёные):

```ts
} finally {
  await launched.app.evaluate(({ app }) => app.exit(0)).catch(() => undefined)
  await launched.close()
}
```

## Что осталось

Два теста намеренно оставляют приложение с несохранёнными изменениями. Штатный `close()` в этом
состоянии ждёт подтверждения в диалоге, не дожидается, и через 30 секунд приложение убивается:

- `tests/e2e/repair2.spec.ts:165` — вариант `choice === 'cancel'`;
- `tests/e2e/explorer.spec.ts:1063` — «watchers create/rename/unlink, selected removal, missing document и Save As».

Предлагаемое исправление (не внесено, требует проверки в CI): перед `run.close()` в `finally` этих
тестов завершать приложение явно, чтобы `close()` не ждал диалог:

```ts
} finally {
  await run.app.evaluate(({ app }) => app.exit(0)).catch(() => undefined)
  await run.close()
}
```

Ограничение: `close()` в `helpers.ts` уже пытается сделать это после таймаута, и в двух прогонах
(`46706277211`, `46702600688`) это не убрало сокеты. Поэтому нельзя гарантировать, что правка двух
тестов закроет проблему полностью — нужен прогон CI.

## Что уже проверялось и не помогло

| Гипотеза | Изменение | Результат |
| --- | --- | --- |
| stderr-пайп второго инстанса держит handle | `stderr.destroy()` в `nextImprovements.spec.ts` | не помогло |
| `close()` не успевает за 10 с | graceful-ожидание 10 → 30 с | не помогло |
| SIGKILL оставляет полусокет | `app.exit(0)` перед kill | не помогло |
| первый `close()` завис на убитом процессе | повторный `close()` | не помогло |
| диалог несохранённых изменений блокирует quit | `BrowserWindow.destroy()` перед close | **сломало E2E на всех ОС**, откачено |
| quit блокируется всегда | `app.exit(0)` первым шагом в `close()` | **сломало E2E на всех ОС**, откачено |
| rename-барьер слишком короткий на Windows | 15 → 45 с | убрало часть флаки, teardown не изменился |
| `finally` не доходит до `close()` при зависшем `app.evaluate` | ограниченный `releaseBarrier` (5 с) | полезно, teardown не изменился |
| `crashApp()` оставляет соединение | `close()` после kill в `crashApp` | полезно, teardown не изменился |

Вывод: проблема не в скорости закрытия, а в том, что часть соединений не освобождается.

## Почему итерации дорогие

Локально на macOS teardown **не воспроизводится**: воркер выходит штатно (`Pipe` + 2 `Socket`).
Проверка возможна только прогоном CI на Windows (~12–15 минут), причём macOS-джобы в том же workflow
стоят ×10 к минутам. Именно это привело к исчерпанию лимита Actions
(см. [actions-quota.md](actions-quota.md)).

## Варианты решения

| Вариант | Плюсы | Минусы |
| --- | --- | --- |
| Дочинить уборку в двух тестах и проверить одним прогоном | сохраняет Windows как жёсткий гейт | одна-две итерации по ~15 минут; результат не гарантирован |
| Сделать `E2E (windows-2025)` неблокирующим (`continue-on-error` на job) с записью в `docs/25` | релиз разблокируется сразу, отчёт всё равно виден | реальная регрессия Windows не остановит публикацию |
| Вынести Windows E2E в отдельный workflow по `workflow_dispatch` | не блокирует релиз и не тратит минуты на push | Windows перестаёт проверяться автоматически |
| Технический обход: уничтожать «мёртвые» сокеты `127.0.0.1` в `afterAll` последнего файла | быстро, все тесты остаются зелёными | хак, зависит от порядка файлов; маскирует причину |
| Обновить Playwright/Electron | возможно, исправлено вендором | дорого по времени и риску регрессий |

Рекомендация: сначала один прогон с исправленной уборкой в двух тестах; если teardown остаётся —
принять вариант с неблокирующим Windows E2E, явно записав это ограничение в плане.

## Как проверить, что исправлено

Прогон `ci.yml` на Windows должен:

1. завершиться без `Worker teardown timeout`;
2. напечатать `ACTIVE_HANDLES` без `remote:127.0.0.1`;
3. напечатать `CLOSE_COUNTERS` с `"killed":0`;
4. напечатать пустой `PENDING_LAUNCHES`.

## Как убрать диагностику

Диагностика временная, её нужно удалить после закрытия проблемы:

1. `tests/e2e/helpers.ts`
   - `liveLaunches`, `closeStats`;
   - функции `pendingLaunches()`, `closeCounters()`;
   - запись `liveLaunches.set(...)` в `launchApp` и удаление `liveLaunches.delete(...)`
     в `close()`, `quitApp()`, `crashApp()`;
   - `closeStats.graceful/killed/killedTitles`.
2. `tests/e2e/workspaceLayout.spec.ts`
   - `test.afterAll(...)` с `ACTIVE_HANDLES` / `PENDING_LAUNCHES` / `CLOSE_COUNTERS`;
   - импорт `closeCounters`, `pendingLaunches`.
3. После удаления — прогнать `npm run lint`, `npm run typecheck`, `npm run test:e2e` на macOS.
