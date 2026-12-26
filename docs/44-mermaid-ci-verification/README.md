# 44. Проверка Mermaid 12.4.1 в GitHub Actions

**Дата:** 2026-12-27

**Статус:** реализовано — результаты CI по §5 [плана №42](../42-mermaid-upgrade-plan/README.md) подтверждены.

**Переопределяет:** только блокировку из-за отсутствия CI в шапке и §6 [отчёта №43](../43-mermaid-upgrade-verification/README.md). Остальные ограничения сохраняются, включая [обрезание номера версии при экспорте `info` (№25)](https://github.com/xav-developer/mermaid-desktop-editor/issues/25).

Проверен `8bb70265a34fa3e18fb6bc903c026f58120c051a` — обновление Mermaid до `12.4.1` при версии приложения `0.7.0`. Подготовка `0.7.1` — отдельное изменение. Эти прогоны не заменяют CI будущего релизного коммита.

## [CI №51992471918](https://github.com/xav-developer/mermaid-desktop-editor/actions/runs/51992471918)

Запуск через `workflow_dispatch`: все 5 заданий успешны на одном SHA.

| Задание | Результат |
| --- | --- |
| `quality`, Ubuntu 24.04 | Unit: 722 прошли, 48 пропущены. `test:release-build`: 17/17. |
| `tests`, Ubuntu 24.04 | Файловые: 123/123. E2E: 235 прошли, 3 пропущены. |
| `tests`, macOS 26 | Unit: 770/770. E2E: 237 прошли, 1 пропущен. |
| `tests`, Windows 2025 | Файловые: 117 прошли, 6 пропущены. E2E: 227 прошли, 10 пропущены, 1 flaky. |
| `package`, Ubuntu 24.04 x64 | Собран AppImage, штатный packaged smoke 1/1. `checksums` и `verify:artifacts` прошли, SHA-256 совпал. |

## Повтор на Windows без retries

В `saveWatcher.spec.ts:251` при `external=true` истекли 45 с ожидания `renameProbe.reached` на строке 280, до внешней записи в файл. Первая повторная попытка прошла. В обновлении Mermaid тест и код сохранения не менялись.

В [отдельном запуске №51995368486](https://github.com/xav-developer/mermaid-desktop-editor/actions/runs/51995368486) временный workflow (`0dc78cd`) выполнил checkout и проверил `HEAD` исходного кода (`8bb7026`). С `--retries=0 --repeat-each=3` прошли **6/6** проверок: по три для `external=false` и `external=true`. Тайм-аут не воспроизвёлся. Точная причина не установлена, исправление не подтверждено.
