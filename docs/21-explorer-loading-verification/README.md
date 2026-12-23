# Проверка индикации и размеров проводника

Проверка implementation owner на macOS arm64; независимое принятие не выполнялось.
Предыдущие screenshots и план `20-explorer-loading-appearance-plan/README.md` сохранены.
По переданной истории перед созданием плана рабочее дерево было чистым,
`main` опережала upstream на 8 commits; после создания плана и до реализации
единственным untracked файлом был `docs/20-explorer-loading-appearance-plan/README.md`.

## Визуальная проверка

Использована временная копия `docs/screenshots/explorer-appearance/capture.mjs`:
путь вывода перенаправлен в отдельную временную директорию, ожидаемая высота строки
изменена с 22 на 24 px. Реальный Electron UI, fixture и проверки runner сохранены.
Результат: 33 screenshots и `measurements.json` в
`/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/explorer-loading-review/final/`.
Runner проверил обе темы, ширины, zoom, геометрию и contrast; предупреждение
Node `MODULE_TYPELESS_PACKAGE_JSON` не препятствовало запуску.

Выборочно просмотрены `light-min`, `dark-max`, `dark-720-zoom1.5-min`,
`deep-unicode-min` и `loading`: иконки и имена читаемы, loader занимает слот
иконки, ошибка и retry видимы. На минимальной ширине длинные и глубокие имена
ожидаемо сокращаются; полный путь остаётся в title. В `loading` отдельно виден
статус массового раскрытия ветки, не строка загрузки отдельной папки.
Остальные изображения матрицы автоматически сняты, но визуально не просматривались.
Другие платформы не проверялись.

Первый запуск временной копии вне проекта завершился `ERR_MODULE_NOT_FOUND` для
`@playwright/test`: Node не нашёл зависимости относительно временного файла.
Повтор с абсолютным путём к установленному пакету прошёл успешно.

## Автоматические проверки

Результаты ниже фиксируют отдельные запуски, а не независимое принятие.

| Исполнитель | Команда | Результат |
| --- | --- | --- |
| Implementation owner | `npm run build` | Успешно при первоначальной реализации; renderer после этого не менялся |
| Orchestrator | `npm run test:unit` | 448 passed |
| Orchestrator | `npm run lint` | Успешно |
| Orchestrator | `npm run format:check` | Успешно |
| Orchestrator | `git diff --check` | Успешно |
| Независимый tester после repair 1 | `npx playwright test tests/e2e/explorer.spec.ts --output /private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/explorer-review-cycle1-full` | 20 passed |
| Независимый tester после repair 1 | `npx playwright test tests/e2e/explorer.spec.ts --grep 'dblclick по строке при загрузке\|invalidation не сдвигает\|сохранение из редактора' --repeat-each=5 --output /private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/explorer-review-cycle1-focused` | 20 passed |
| Независимый tester после repair 1 | `npm run typecheck` | Успешно |
| Независимый tester после repair 1 | `npx prettier --check docs/screenshots/explorer-appearance/capture.mjs src/renderer/src/components/FileExplorer.vue src/renderer/src/styles/app.css tests/e2e/explorer.spec.ts docs/20-explorer-loading-appearance-plan/README.md docs/21-explorer-loading-verification/README.md` | Успешно |
| Reviewer после repair 1 | Targeted E2E | 15 passed; точная команда не передана |

Implementation owner также запустил после repair 1:

```sh
npx playwright test tests/e2e/explorer.spec.ts --grep 'сохранение из редактора|dblclick по строке' --repeat-each=5 --retries=0 --output=/private/var/folders/y4/mld601d52p97t206c206lk940000gn/T/opencode/explorer-loading-repair1-repeat
```

Результат — 15 passed. До этого первоначальный targeted run с тем же `--grep`
завершился 2 passed и 1 failed: Playwright `Meta+s` не вызвал Save, запись файла
не произошла до timeout. Причина не установлена. После этого тест переведён на
вызов callback native menu для `CmdOrCtrl+S`: он проверяет Save через приложение,
но не физическое сочетание клавиш.

Полный E2E suite и другие платформы не проверялись. Успешные отдельные проверки
не устраняют эти ограничения и не подтверждают причину неудачной попытки `Meta+s`.

## Размеры кнопок проводника

После дополнения плана кнопки заголовка увеличены до 26×26 px, их иконки и
стрелки папок — до 18×18 px. Проверка геометрии в `tests/e2e/explorer.spec.ts`
охватывает обе темы, ru/en, минимальную и максимальную ширину панели и zoom 1.5.
Она также проверяет, что кнопки не выходят за границы заголовка.

На macOS arm64 выполнены `npm run build`, `npm run lint` и проверка Prettier
изменённых CSS, E2E и плана — успешно;
`npx playwright test tests/e2e/explorer.spec.ts` — 20 passed. Проверки мыши, клавиатуры, обновления и
сохранения входят в этот E2E-набор. Другие платформы не проверялись.
