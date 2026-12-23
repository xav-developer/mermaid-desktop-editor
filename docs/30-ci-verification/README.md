# 30. Файловые тесты и E2E на одном runner для каждой ОС

**Дата:** 2026-12-23
**Статус:** реализовано
**Переопределяет:** [план №27, §10](../27-public-repository/plan.md) в части названий проверок CI. Дополняет [отчёт №29](../29-public-ci/README.md).

В [прогоне 51128960959](https://github.com/xav-developer/mermaid-desktop-editor/actions/runs/51128960959)
все три задания E2E прошли. Отдельное задание `Filesystem tests (macos-15)`
GitHub отменял пять раз: runner не был назначен, ни один шаг не начался.

С [d4bc398](https://github.com/xav-developer/mermaid-desktop-editor/commit/d4bc39845b22785c1894a30d7cad5b285a5532ca)
файловые тесты и E2E используют одну установку зависимостей на каждой ОС.
После успешной установки E2E запускается даже при ошибке файловых тестов.
Ошибка любого набора блокирует CI. Повтор задания запускает оба набора.

## Проверка

В [прогоне 51221140335](https://github.com/xav-developer/mermaid-desktop-editor/actions/runs/51221140335)
на `d4bc398` успешно завершились все пять заданий:

- `Lint, typecheck, unit`;
- `Filesystem + E2E (ubuntu-24.04)`;
- `Filesystem + E2E (windows-2025)`;
- `Filesystem + E2E (macos-15)`, включая `macOS-only filesystem tests`;
- `Package (ubuntu-24.04)`.

При проверке PR упаковка пропускается. Для CI теперь нужен один runner macOS;
время ожидания в очереди по-прежнему зависит от доступности инфраструктуры GitHub.
