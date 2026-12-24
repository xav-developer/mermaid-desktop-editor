# План развития Mermaid Desktop Editor

Редактор остаётся автономным приложением для локальных `.mmd` и `.mermaid`. Приоритеты: сохранность документов, предсказуемый предпросмотр и одинаковое поведение на трёх поддерживаемых ОС.

## v0.6.0 — общий холст

Все открытые диаграммы можно разместить в один ряд, менять их порядок и просматривать вместе. [Как пользоваться](README.md#общий-холст) · [Проверки](docs/37-shared-canvas-verification/README.md).

## v0.5.1 — повседневная работа и доступность

Статус задач — в [milestone v0.5.1](https://github.com/xav-developer/mermaid-desktop-editor/milestone/1). [Проверки обновления](docs/33-maintenance/README.md) · [Готовые сборки](https://github.com/xav-developer/mermaid-desktop-editor/releases).

| Направление | Ожидаемый результат | Задачи |
| --- | --- | --- |
| Стабильность | Тесты отличают штатный выход от сбоя. Undo/Redo, повторное открытие окна и прокрутка лицензии воспроизводимы на CI. | [#13](https://github.com/xav-developer/mermaid-desktop-editor/issues/13), [#14](https://github.com/xav-developer/mermaid-desktop-editor/issues/14) |
| Сохранение на Windows | Если Save As в исходный файл не дошёл до `rename`, из отчёта видно, на каком этапе остановилась операция. | [#20](https://github.com/xav-developer/mermaid-desktop-editor/issues/20) |
| Работа с файлами | Очистка недавних файлов сохраняется после перезапуска. Изменение ширины проводника не перечитывает каталоги. | [#7](https://github.com/xav-developer/mermaid-desktop-editor/issues/7), [#6](https://github.com/xav-developer/mermaid-desktop-editor/issues/6) |
| Предпросмотр | После временной ошибки можно вернуться к диаграмме без редактирования текста. | [#5](https://github.com/xav-developer/mermaid-desktop-editor/issues/5) |
| Клавиатура | Фокус остаётся в диалоге восстановления и на вкладках после удаления текущего элемента. | [#8](https://github.com/xav-developer/mermaid-desktop-editor/issues/8), [#9](https://github.com/xav-developer/mermaid-desktop-editor/issues/9) |
| Контраст | Текст основных кнопок в обеих темах имеет контраст не ниже 4,5:1. | [#10](https://github.com/xav-developer/mermaid-desktop-editor/issues/10) |

## Дальнейшие задачи

- Синхронизировать доступное имя диаграммы при переименовании файла — [#11](https://github.com/xav-developer/mermaid-desktop-editor/issues/11).
- После проверки штатного выхода убрать временную диагностику завершения тестов — [#15](https://github.com/xav-developer/mermaid-desktop-editor/issues/15), зависит от [#13](https://github.com/xav-developer/mermaid-desktop-editor/issues/13).
- Проверить очистку временных каталогов при сборке обычным пользователем на Linux с rootful Docker. Пока это [неподтверждённый риск](docs/31-comprehensive-review/delivery.md).

## Выпущено

[v0.5.0](https://github.com/xav-developer/mermaid-desktop-editor/releases/tag/v0.5.0) — защита локальных правок при внешних изменениях, восстановление окна после сбоя, автономная работа и лицензии в дистрибутивах. [Ограничения и проверки](docs/32-release-readiness/README.md).

## Как предложить изменение

Проверьте [открытые задачи](https://github.com/xav-developer/mermaid-desktop-editor/issues). Для новой задачи опишите сценарий, ОС, ожидаемый результат и способ проверки. Сообщения о безопасности отправляйте [приватно](SECURITY.md). Критерии готовности изменений описаны в [CONTRIBUTING.md](CONTRIBUTING.md).
