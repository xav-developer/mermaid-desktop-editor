# План развития Mermaid Desktop Editor

Редактор остаётся автономным приложением для локальных `.mmd` и `.mermaid`. Приоритеты: сохранность документов, предсказуемый предпросмотр и одинаковое поведение на трёх поддерживаемых ОС.

## v0.5.0 — сохранность данных и выпуск

- При внешнем изменении файла сохранять доступ к обеим версиям. Выбор «Оставить мою версию» должен защищать локальный текст до явного сохранения или отказа от правок.
- Обрабатывать изменения, которые произошли во время открытия нескольких файлов. Восстанавливать основное окно после сбоя renderer.
- Проверять автономную работу от запуска до экспорта SVG и выполнять все платформенные файловые тесты в CI.
- Собирать три дистрибутива с лицензиями и контрольными суммами. До публикации проверить именно те файлы, которые получат пользователи.

Критерии: [ревью №31](docs/31-comprehensive-review/README.md), [подготовка выпуска](docs/32-release-readiness/README.md). Доступные версии перечислены в [GitHub Releases](https://github.com/xav-developer/mermaid-desktop-editor/releases).

## v0.5.1 — повседневная работа и доступность

Статус и актуальный состав обновления — в [milestone v0.5.1](https://github.com/xav-developer/mermaid-desktop-editor/milestone/1). Сначала проверяем стабильность редактирования и перезапуска, затем исправляем пользовательские сценарии и измеряем результат.

| Направление | Ожидаемый результат | Задачи |
| --- | --- | --- |
| Стабильность | Тесты отличают штатный выход от сбоя. Undo/Redo, повторное открытие окна и прокрутка лицензии воспроизводимы на CI. | [#13](https://github.com/xav-developer/mermaid-desktop-editor/issues/13), [#14](https://github.com/xav-developer/mermaid-desktop-editor/issues/14) |
| Работа с файлами | Очистка недавних файлов сохраняется после перезапуска. Изменение ширины проводника не перечитывает каталоги. | [#7](https://github.com/xav-developer/mermaid-desktop-editor/issues/7), [#6](https://github.com/xav-developer/mermaid-desktop-editor/issues/6) |
| Предпросмотр | После временной ошибки можно вернуться к диаграмме без редактирования текста. | [#5](https://github.com/xav-developer/mermaid-desktop-editor/issues/5) |
| Клавиатура | Фокус остаётся в диалоге восстановления и на вкладках после удаления текущего элемента. | [#8](https://github.com/xav-developer/mermaid-desktop-editor/issues/8), [#9](https://github.com/xav-developer/mermaid-desktop-editor/issues/9) |
| Контраст | Текст основных кнопок в обеих темах имеет контраст не ниже 4,5:1. | [#10](https://github.com/xav-developer/mermaid-desktop-editor/issues/10) |

## Технический долг

- Синхронизировать доступное имя диаграммы при переименовании файла — [#11](https://github.com/xav-developer/mermaid-desktop-editor/issues/11).
- После проверки штатного выхода убрать временную диагностику завершения тестов — [#15](https://github.com/xav-developer/mermaid-desktop-editor/issues/15), зависит от [#13](https://github.com/xav-developer/mermaid-desktop-editor/issues/13).
- Проверить очистку временных каталогов при сборке обычным пользователем на Linux с rootful Docker. Пока это [неподтверждённый риск](docs/31-comprehensive-review/delivery.md).

## Как предложить изменение

Проверьте [открытые задачи](https://github.com/xav-developer/mermaid-desktop-editor/issues). Для новой задачи опишите сценарий, ОС, ожидаемый результат и способ проверки. Сообщения о безопасности отправляйте [приватно](SECURITY.md). Критерии готовности изменений описаны в [CONTRIBUTING.md](CONTRIBUTING.md).
