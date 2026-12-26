# Матрица поддерживаемых типов Mermaid

**Версия в исходниках:** `mermaid@12.4.1` (полная сборка), исходная версия — `12.2.0` (`9ce2a54`).

**Дата и среда проверки:** 2026-12-26, macOS 27.3.1 arm64, Node 26.15.1, npm 11.21.3, jsdom 30.1.3.

**Зависимости:** `elkjs` обновлён с `0.9.3` до `0.12.2`, `uuid@14.0.3` удалён. Версии `dompurify@3.5.2`, `@mermaid-js/parser@2.0.1` и `roughjs@4.6.6` не изменились.

**Связанные документы:** [№02, §14](02-specification/README.md), [№03](03-traceability/README.md), [план обновления №42](42-mermaid-upgrade-plan/README.md), [сравнение версий №43](43-mermaid-upgrade-verification/README.md).

---

## 1. Как получен перечень

В обеих версиях регистрация в `dist/mermaid.core.mjs` и результат `mermaid.getRegisteredDiagramsMetadata()` после `mermaid.initialize()` совпадают: **39 id**. Из них:

- **34** входят в [каталог](../src/shared/mermaidTypes.ts), включая служебную диаграмму `info` с версией движка;
- **3** распознаются вне галереи (таблица ниже);
- **2** служебных детектора вне галереи: `error` для диаграммы ошибки и `---` для некорректного начала YAML frontmatter. `detectType` возвращает соответствующий id для `info`, `error` и `---`; `parse` принимает `info` и `error`, но отклоняет одиночный `---`.

### Дополнительные id вне галереи

| Заголовок | Следующая строка | `diagramType` на 12.2.0 и 12.4.1 | Рендер на обеих версиях |
| --- | --- | --- | --- |
| `flowchart-elk TD` | `A --> B` | `flowchart-elk` | `ok` |
| `railroad-beta` | `digit = terminal("0") ;` | `railroad` | `ok` |
| `railroad-peg-beta` | `Digit <- "0" ;` | `railroadPeg` | `ok` |

`flowchart-elk` проверяет совместимость заголовка, а не выбор алгоритма. Для проверки раскладки нужен обычный `flowchart` с явным `config.layout` во frontmatter (`elk`, `grid` или `layered`) и подтверждение загрузки соответствующего локального модуля.

---

## 2. Матрица

Обозначения статуса: **S** — stable, **B** — beta (экспериментальный), **U** — служебный.

Отметки относятся к исходному тексту каждой [фикстуры](../tests/fixtures/diagrams/) на `12.2.0` и `12.4.1`, а не ко всем вариантам заголовка. «Парсинг» — `mermaid.parse` вернул ожидаемый `diagramType`. «Рендер» — в Electron 45.2.1 / Chromium 156.0.8078.75 получены `ok`, ожидаемый id и актуальный SVG положительных размеров в светлой (`ru`) и тёмной (`en`) темах.

Для каждой версии в каждой теме проверены 39/39 схем в предпросмотре (34 примера, три дополнительных id и две схемы с явным ELK), 34/34 примера в галерее и 14 экспортированных файлов в отдельном Chromium. Изменение раскладки заметно в [swimlane](43-mermaid-upgrade-verification/swimlane.png).

| # | Синтаксис (ключевое слово) | diagram id | Статус | Фикстура | Парсинг | Рендер | Примечания |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `flowchart` / `graph` | `flowchart-v2` | S | `flowchart.mmd` | ✓ | ✓ | оба ключевых слова дают один id |
| 2 | `sequenceDiagram` | `sequence` | S | `sequence.mmd` | ✓ | ✓ | — |
| 3 | `classDiagram` | `classDiagram` | S | `classDiagram.mmd` | ✓ | ✓ | `classDiagram-v2` исторически тот же id |
| 4 | `stateDiagram-v2` | `stateDiagram` | S | `stateDiagram.mmd` | ✓ | ✓ | `stateDiagram` (v1) — устаревший синтаксис, поддерживается движком |
| 5 | `erDiagram` | `er` | S | `er.mmd` | ✓ | ✓ | — |
| 6 | `journey` | `journey` | S | `journey.mmd` | ✓ | ✓ | — |
| 7 | `gantt` | `gantt` | S | `gantt.mmd` | ✓ | ✓ | — |
| 8 | `pie` | `pie` | S | `pie.mmd` | ✓ | ✓ | поддерживает `donutHole`, `legendPosition` |
| 9 | `quadrantChart` | `quadrantChart` | S | `quadrantChart.mmd` | ✓ | ✓ | — |
| 10 | `requirementDiagram` | `requirement` | S | `requirement.mmd` | ✓ | ✓ | — |
| 11 | `gitGraph` | `gitGraph` | S | `gitGraph.mmd` | ✓ | ✓ | — |
| 12 | `C4Context` / `C4Container` / `C4Component` / `C4Dynamic` / `C4Deployment` | `c4` | S | `c4.mmd` | ✓ | ✓ | все пять — один id |
| 13 | `mindmap` | `mindmap` | S | `mindmap.mmd` | ✓ | ✓ | отсутствует в tiny-сборке; используется полная |
| 14 | `timeline` | `timeline` | S | `timeline.mmd` | ✓ | ✓ | — |
| 15 | `sankey-beta` (совместим с `sankey`) | `sankey` | S | `sankey.mmd` | ✓ | ✓ | в v12 — без суффикса `-beta` |
| 16 | `xychart` / `xychart-beta` | `xychart` | B | `xychart.mmd` | ✓ | ✓ | в примере `xychart` |
| 17 | `block` / `block-beta` | `block` | B | `block.mmd` | ✓ | ✓ | в примере `block` |
| 18 | `packet` / `packet-beta` | `packet` | B | `packet.mmd` | ✓ | ✓ | в примере `packet` |
| 19 | `kanban` | `kanban` | S | `kanban.mmd` | ✓ | ✓ | — |
| 20 | `architecture-beta` | `architecture` | B | `architecture.mmd` | ✓ | ✓ | beta; нет в tiny |
| 21 | `radar-beta` | `radar` | B | `radar.mmd` | ✓ | ✓ | beta |
| 22 | `eventmodeling` | `eventmodeling` | S | `eventmodeling.mmd` | ✓ | ✓ | — |
| 23 | `treemap-beta` | `treemap` | B | `treemap.mmd` | ✓ | ✓ | beta |
| 24 | `venn-beta` | `venn` | B | `venn.mmd` | ✓ | ✓ | beta |
| 25 | `ishikawa-beta` | `ishikawa` | B | `ishikawa.mmd` | ✓ | ✓ | beta |
| 26 | `wardley-beta` | `wardley` | B | `wardley.mmd` | ✓ | ✓ | beta |
| 27 | `cynefin-beta` | `cynefin` | B | `cynefin.mmd` | ✓ | ✓ | beta |
| 28 | `treeView-beta` | `treeView` | B | `treeView.mmd` | ✓ | ✓ | beta |
| 29 | `usecase-beta` | `usecase` | B | `usecase.mmd` | ✓ | ✓ | beta |
| 30 | `swimlane-beta` | `swimlane` | B | `swimlane.mmd` | ✓ | ✓ | beta; id в детекторе — `swimlane` |
| 31 | `railroad-ebnf-beta` | `railroadEbnf` | B | `railroad-ebnf.mmd` | ✓ | ✓ | beta |
| 32 | `railroad-abnf-beta` | `railroadAbnf` | B | `railroad-abnf.mmd` | ✓ | ✓ | beta; единственный способ использовать ABNF |
| 33 | `agentflow-beta` / `agentflow` | `agentflow` | B | `agentflow.mmd` | ✓ | ✓ | в примере `agentflow-beta` |
| 34 | `info` | `info` | U | `info.mmd` | ✓ | ✓ | служебная диаграмма (версия Mermaid) |

В `12.4.1` замена только заголовка `agentflow-beta` на `agentflow` сохраняет id `agentflow`. Для обеих форм проверены подсветка заголовка и подсказки редактора. В `12.2.0` вариант без `-beta` не распознаётся.

---

## 3. Не поддерживается

| Тип | Статус | Обоснование | Что делать пользователю |
| --- | --- | --- | --- |
| `zenuml` | не поддерживается | нет детектора без внешнего плагина `@mermaid-js/mermaid-zenuml` | использовать `sequenceDiagram`; редактор не преобразует ZenUML |
| `abnf` (как отдельный тип) | не поддерживается | в обеих версиях модуль ABNF привязан к `railroadAbnf`, отдельного детектора `abnf` нет | использовать `railroad-abnf-beta` |
| `.md` с несколькими Mermaid-блоками | исключён из live support, план 17 | ТЗ §5.1, спецификация §8.3 | открывать `.mmd`/`.mermaid`; legacy recovery сохраняется как read-only JSON |

---

## 4. Ограничения

### Идентификаторы рёбер в `flowchart`

В `12.4.1` внутри edge ID перед `@` недопустимы символы `[ ] ( ) { } |`. Это ограничение не относится к скобкам, задающим форму узла. Результаты разбора после строки `flowchart LR`:

| Строка | 12.2.0 | 12.4.1 |
| --- | --- | --- |
| `A one(1)@--> B` | `flowchart-v2` | ошибка |
| `A e1@--> B` | `flowchart-v2` | `flowchart-v2` |
| `A[Alpha]e1@-->B` | ошибка | `flowchart-v2` |

Редактор показывает диагностику Mermaid и не меняет исходник автоматически. Замените `one(1)` на свободный ID, например `e1`, обновите все ссылки на это ребро и сохраните файл.

### SVG и экспериментальные типы

На `12.2.0` и `12.4.1` при `htmlLabels: false` в обеих темах в предпросмотре, галерее и сохранённом SVG было по 7 элементов `<foreignObject>` для `journey`, 2 для `swimlane` и 7 для `eventmodeling`. Подписи совпали во всех трёх представлениях. [Санитайзер](../src/renderer/src/mermaid/sanitizeSvg.ts) очищает вложенный XHTML, не удаляя сам `foreignObject`. В просмотрщиках без его поддержки подписи могут пропасть.

1. **Синтаксис beta-типов может меняться** между минорными версиями Mermaid; обновление движка требует прогона матрицы.
2. **Размеры SVG** берутся из `viewBox` при наличии корректных размеров, иначе — из `width` и `height` с резервными значениями 800 и 600.
3. **`architecture`, `mindmap`** отсутствуют в tiny-сборке; приложение использует полную сборку, поэтому доступны.
4. **KaTeX-математика** (`$$…$$`) рендерится локально; при использовании `forceLegacyMathML` возможны различия в шрифтах между ОС.
5. **`click`/ссылки** в диаграммах неактивны (securityLevel `strict` + санитизация) — это осознанное ограничение безопасности, а не дефект рендеринга.
6. **`info`:** в предпросмотре номер версии виден целиком, но при экспорте SVG без `viewBox` получает размеры 100×600. В Chromium 156.0.8078.4 на обеих версиях и в обеих темах за правую границу выходит 50% ширины надписи. [Замеры и воспроизведение дефекта](43-mermaid-upgrade-verification/info-defect.md).

---

## 5. Воспроизведение проверки

```bash
# 1. Версии, детекторы, каталог, дополнительные id и редактор (jsdom)
npm run test:unit -- tests/unit/mermaidMatrix.spec.ts

# 2. Рендер в Electron и сценарии обновления
npm run test:e2e -- tests/e2e/security.spec.ts tests/e2e/mermaidUpgrade.spec.ts --retries=0
```

[Unit-тест](../tests/unit/mermaidMatrix.spec.ts) сверяет файлы с `MERMAID_DIAGRAM_TYPES`, а зарегистрированные id — с каталогом и пятью явно перечисленными исключениями. Это не перебор всех вариантов синтаксиса. При обновлении нужно отдельно сравнить детекторы в `dist/mermaid.core.mjs`: правила для заголовков могут измениться без изменения id.

---

## 6. История версий матрицы

**Подтверждение (2026-10-31):** 32/32 фикстуры + `info` отрендерены в Chromium 156.0.8078.75 (Playwright). Ни в одном результате нет `<script>`, внешних `href`/`src` и ошибок; `viewBox` присутствует у всех, кроме `info` (служебная диаграмма задаёт размеры атрибутами `width`/`height`).

**Проверено при подготовке спецификации (2026-10-31):** `mermaid@12.2.0`, `mermaid.parse` — 34/34 (33 типа + `info`) возвращают ожидаемый `diagramType`; `detectType` — совпадает, кроме `info`/`error` (служебные, определяются иначе).

Из прежней матрицы `12.2.0`:

> **Холодный старт `architecture`** включает ленивую загрузку ELK-модулей: первый рендер в замере занял ~5.5 с, последующие — десятки миллисекунд. Это учитывается в baseline производительности (спецификация §13.1), а не является дефектом типа.

Уточнение от 2026-12-26: при повторной проверке `12.2.0` после инициализации `detectType` распознал и `info`, и `error` (см. §1). Прежний замер `architecture` не подтверждает выбор раскладки или время рендера в `12.4.1`.

| Дата | Mermaid | Изменение |
| --- | --- | --- |
| 2026-10-31 | 12.2.0 | Первая версия: 33 id + `info`; зафиксированы ZenUML и `abnf` как неподдерживаемые |
| 2026-12-26 | 12.4.1 | Сверены 39 регистраций, разбор и рендер 34 примеров и трёх дополнительных id с 12.2.0; проверены обе формы `agentflow` и изменение правил edge ID |
