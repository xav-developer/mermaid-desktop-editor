# Матрица поддерживаемых типов Mermaid

**Версия движка:** `mermaid@12.2.0` (полная сборка, не tiny)
**Дата фиксации:** 2026-10-31
**Способ проверки:** интроспекция установленного пакета (`mermaid.parse` / `mermaid.detectType`, реестр опций конфигурации) + рендер каждой фикстуры в Chromium (Electron 45.2.1, Chromium 156.0.8078.75)
**Связанные документы:** `docs/02-specification/README.md` §14, `docs/03-traceability/README.md` (R-2.1, R-7.2)

---

## 1. Как получен перечень

Перечень типов **не** взят из документации напрямую (документация и реестр расходятся). Использованы три независимых источника, совпадение которых и есть критерий полноты:

1. **Документация v12.2.0** — 34 файла в `packages/mermaid/src/docs/syntax` (включая `zenuml.md` и `examples.md`).
2. **Исходники пакета** — карта `dist/mermaid.core.mjs.map` содержит 34 каталога `src/diagrams/*`.
3. **Публичный API** — `mermaid.parse(text, {suppressErrors:true})` возвращает `diagramType`; `mermaid.detectType(text)` — id; `mermaid.mermaidAPI.getConfig()` содержит секции конфигурации для каждого типа.

Результат: **33 diagram id** доступны через публичный API, плюс служебный `info`. Два типа из исходников недоступны:

| Тип | Причина |
| --- | --- |
| `zenuml` | реализован как внешний плагин `@mermaid-js/mermaid-zenuml`, в пакет `mermaid` не входит |
| `abnf` (как `abnf`) | модуль `abnfDiagram-*.mjs` есть в дистрибутиве, но детектор не зарегистрирован; ABNF доступен как `railroad-abnf-beta` |

Дополнительно подтверждено: `mermaid.getRegisteredDiagramsMetadata()` возвращает `[]` (внешние диаграммы не зарегистрированы) — то есть все 33 id встроены в пакет.

---

## 2. Матрица

Обозначения статуса: **S** — stable, **B** — beta (экспериментальный), **U** — служебный.
Колонка «Парсинг» — результат `mermaid.parse` для фикстуры; «Рендер» — сквозной рендер в Chromium (постоянная защита — `tests/e2e/matrix.spec.ts`, этап 10 плана).

**Подтверждение (2026-10-31):** 32/32 фикстуры + `info` отрендерены в Chromium 156.0.8078.75 (Playwright). Ни в одном результате нет `<script>`, внешних `href`/`src` и ошибок; `viewBox` присутствует у всех, кроме `info` (служебная диаграмма задаёт размеры атрибутами `width`/`height`).

**Важное наблюдение:** при `htmlLabels: false` Mermaid 12.2.0 всё равно использует `<foreignObject>` в `journey`, `swimlane`, `eventmodeling` (проверено рендером). Поэтому санитайзер приложения **не удаляет** `foreignObject`, а рекурсивно очищает его XHTML-поддерево (спецификация §9.3). Это ограничивает переносимость SVG в просмотрщики без поддержки XHTML. Экспорт приложения теперь SVG-only; проверяйте результат в браузере с поддержкой `foreignObject`.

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
| 16 | `xychart-beta` | `xychart` | B | `xychart.mmd` | ✓ | ✓ | beta |
| 17 | `block-beta` | `block` | B | `block.mmd` | ✓ | ✓ | beta |
| 18 | `packet-beta` | `packet` | B | `packet.mmd` | ✓ | ✓ | beta |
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
| 33 | `agentflow` | `agentflow` | B | `agentflow.mmd` | ✓ | ✓ | beta, новый в v12 |
| 34 | `info` | `info` | U | `info.mmd` | ✓ | ✓ | служебная диаграмма (версия Mermaid) |

> «✓» означает, что тип проверен разовым рендером в Chromium 156 при подготовке спецификации; постоянная защита — e2e-тест этапа 10, который рендерит фикстуры и падает при регрессии.

---

## 3. Не поддерживается

| Тип | Статус | Обоснование | Что делать пользователю |
| --- | --- | --- | --- |
| `zenuml` | не поддерживается | требует внешнего плагина, не входящего в официальный пакет `mermaid`; подключение плагина противоречит требованию ТЗ об официальном пакете | использовать поддерживаемый тип sequence; внешнее преобразование ZenUML не является функцией приложения |
| `abnf` (как отдельный тип) | не поддерживается | модуль не зарегистрирован детектором в 12.2.0 | использовать `railroad-abnf-beta` |
| `.md` с несколькими Mermaid-блоками | исключён из live support, план 17 | ТЗ §5.1, спецификация §8.3 | открывать `.mmd`/`.mermaid`; legacy recovery сохраняется как read-only JSON |

---

## 4. Ограничения экспериментальных типов

1. **Синтаксис beta-типов может меняться** между минорными версиями Mermaid; обновление движка требует прогона матрицы.
2. **Не все beta-типы поддерживают `useMaxWidth: false`**; для них экспорт использует `viewBox` (см. §10.2 спецификации) — результат проверяется e2e-тестом экспорта.
3. **`architecture`, `mindmap`** отсутствуют в tiny-сборке; приложение использует полную сборку, поэтому доступны.
4. **KaTeX-математика** (`$$…$$`) рендерится локально; при использовании `forceLegacyMathML` возможны различия в шрифтах между ОС. Проверяется отдельной фикстурой `math.mmd`.
5. **`click`/ссылки** в диаграммах неактивны (securityLevel `strict` + санитизация) — это осознанное ограничение безопасности, а не дефект рендеринга.
6. **Холодный старт `architecture`** включает ленивую загрузку ELK-модулей: первый рендер в замере занял ~5.5 с, последующие — десятки миллисекунд. Это учитывается в baseline производительности (спецификация §13.1), а не является дефектом типа.
7. **`info`** не имеет `viewBox`; экспорт для него использует `width`/`height` из атрибутов SVG (fallback в §10.2).

---

## 5. Воспроизведение проверки

```bash
# 1. Парсинг всех фикстур (jsdom)
npm run test:unit -- tests/unit/mermaidMatrix.spec.ts

# 2. Рендер всех фикстур в Chromium
npm run test:e2e -- tests/e2e/matrix.spec.ts
```

Эталонный список id хранится в `src/shared/mermaidTypes.ts`; тест сравнивает его с фактическим поведением движка и падает при расхождении (новый/удалённый тип после обновления Mermaid).

**Проверено при подготовке спецификации (2026-10-31):** `mermaid@12.2.0`, `mermaid.parse` — 34/34 (33 типа + `info`) возвращают ожидаемый `diagramType`; `detectType` — совпадает, кроме `info`/`error` (служебные, определяются иначе).

---

## 6. История версий матрицы

| Дата | Mermaid | Изменение |
| --- | --- | --- |
| 2026-10-31 | 12.2.0 | Первая версия: 33 id + `info`; зафиксированы ZenUML и `abnf` как неподдерживаемые |
