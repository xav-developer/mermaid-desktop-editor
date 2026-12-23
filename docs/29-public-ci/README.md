# 29. Публичный репозиторий и завершение Windows E2E

**Дата:** 2026-12-22
**Статус:** реализовано
**Переопределяет:** [26](../26-release-blockers/README.md) в части двух блокеров CI и [28](../28-pre-publication-audit/README.md) §8–10 в части видимости, доступности Actions и Windows E2E.

## Доступ

Репозиторий [xav-developer/mermaid-desktop-editor](https://github.com/xav-developer/mermaid-desktop-editor) переведён в `PUBLIC` с сохранением истории. В истории остались локальные пути, перечисленные в отчёте 28. Проверены чтение `refs/heads/main` по HTTPS без учётных данных и доступность `SHA256SUMS.txt` для `v0.1.0` (HTTP 200).

Для запуска workflows из внешних PR требуется одобрение (`all_external_contributors`). У `GITHUB_TOKEN` по умолчанию доступ на чтение, одобрение PR отключено. После переключения GitHub назначил runner’ы и запустил задания CI.

## Исправление и проверка

В [88e8959](https://github.com/xav-developer/mermaid-desktop-editor/commit/88e89594bfd0eac9adb593d2608b9f6f97879285) после проверки отмены закрытия тестовый профиль отвечает `discard` на следующий запрос. Раньше повторный `cancel` блокировал выход: локально сценарий восстановления занимал 30,6 с, после исправления — 0,8 с. В тесте проводника переименование теперь начинается после открытия файла. При аварийном завершении на Windows `taskkill /T /F` останавливает оболочку вместе с дочерними процессами.

В [Windows E2E](https://github.com/xav-developer/mermaid-desktop-editor/actions/runs/51128960959/job/157895330526) прошли 175 тестов, пропущены 10. Worker завершился без таймаута. Диагностика перед выходом:

```text
ACTIVE_HANDLES ["Pipe","Socket","Socket"]
PENDING_LAUNCHES []
CLOSE_COUNTERS {"graceful":212,"killed":0,"killedTitles":[]}
```

В [CI](https://github.com/xav-developer/mermaid-desktop-editor/actions/runs/51128960959) Linux прошли 182 E2E-теста, пропущены 3. AppImage собран, прошёл smoke-тест и проверку контрольной суммы. Локально на macOS прошли 184 E2E-теста, пропущен один.

Тег `v0.5.0` не перемещали. Публикация релиза и проверка установочных пакетов Windows и macOS — отдельный этап.
