/**
 * Матрица типов диаграмм, поставляемых mermaid@12.2.0.
 *
 * Перечень получен интроспекцией установленного пакета (parse/detectType/реестр конфигурации)
 * и проверен рендером каждого типа в Chromium. Подробности и ограничения — docs/mermaid-matrix.md.
 *
 * При обновлении Mermaid тест tests/unit/mermaidMatrix.spec.ts падает, если состав изменился.
 */

export type DiagramStatus = 'stable' | 'beta' | 'utility'

export interface DiagramTypeInfo {
  /** Идентификатор, который возвращает mermaid.detectType / mermaid.parse().diagramType */
  id: string
  /** Ключевое слово синтаксиса (для подсветки и документации) */
  syntax: string
  /** Человекочитаемое название (ru) */
  label: string
  status: DiagramStatus
  /** Имя файла фикстуры в tests/fixtures/diagrams */
  fixture: string
  /** Секция конфигурации Mermaid (если есть) */
  configKey?: string
}

export const MERMAID_DIAGRAM_TYPES: readonly DiagramTypeInfo[] = [
  {
    id: 'flowchart-v2',
    syntax: 'flowchart',
    label: 'Блок-схема',
    status: 'stable',
    fixture: 'flowchart.mmd',
    configKey: 'flowchart'
  },
  {
    id: 'sequence',
    syntax: 'sequenceDiagram',
    label: 'Диаграмма последовательности',
    status: 'stable',
    fixture: 'sequence.mmd',
    configKey: 'sequence'
  },
  {
    id: 'classDiagram',
    syntax: 'classDiagram',
    label: 'Диаграмма классов',
    status: 'stable',
    fixture: 'classDiagram.mmd',
    configKey: 'class'
  },
  {
    id: 'stateDiagram',
    syntax: 'stateDiagram-v2',
    label: 'Диаграмма состояний',
    status: 'stable',
    fixture: 'stateDiagram.mmd',
    configKey: 'state'
  },
  {
    id: 'er',
    syntax: 'erDiagram',
    label: 'ER-диаграмма',
    status: 'stable',
    fixture: 'er.mmd',
    configKey: 'er'
  },
  {
    id: 'journey',
    syntax: 'journey',
    label: 'Карта пользовательского пути',
    status: 'stable',
    fixture: 'journey.mmd',
    configKey: 'journey'
  },
  {
    id: 'gantt',
    syntax: 'gantt',
    label: 'Диаграмма Ганта',
    status: 'stable',
    fixture: 'gantt.mmd',
    configKey: 'gantt'
  },
  {
    id: 'pie',
    syntax: 'pie',
    label: 'Круговая диаграмма',
    status: 'stable',
    fixture: 'pie.mmd',
    configKey: 'pie'
  },
  {
    id: 'quadrantChart',
    syntax: 'quadrantChart',
    label: 'Квадрантная диаграмма',
    status: 'stable',
    fixture: 'quadrantChart.mmd',
    configKey: 'quadrantChart'
  },
  {
    id: 'requirement',
    syntax: 'requirementDiagram',
    label: 'Диаграмма требований',
    status: 'stable',
    fixture: 'requirement.mmd',
    configKey: 'requirement'
  },
  {
    id: 'gitGraph',
    syntax: 'gitGraph',
    label: 'Git-граф',
    status: 'stable',
    fixture: 'gitGraph.mmd',
    configKey: 'gitGraph'
  },
  {
    id: 'c4',
    syntax: 'C4Context',
    label: 'C4-диаграмма',
    status: 'stable',
    fixture: 'c4.mmd',
    configKey: 'c4'
  },
  {
    id: 'mindmap',
    syntax: 'mindmap',
    label: 'Ментальная карта',
    status: 'stable',
    fixture: 'mindmap.mmd',
    configKey: 'mindmap'
  },
  {
    id: 'timeline',
    syntax: 'timeline',
    label: 'Таймлайн',
    status: 'stable',
    fixture: 'timeline.mmd',
    configKey: 'timeline'
  },
  {
    id: 'sankey',
    syntax: 'sankey-beta',
    label: 'Диаграмма Санкей',
    status: 'stable',
    fixture: 'sankey.mmd',
    configKey: 'sankey'
  },
  {
    id: 'xychart',
    syntax: 'xychart-beta',
    label: 'XY-диаграмма',
    status: 'beta',
    fixture: 'xychart.mmd',
    configKey: 'xyChart'
  },
  {
    id: 'block',
    syntax: 'block-beta',
    label: 'Блочная диаграмма',
    status: 'beta',
    fixture: 'block.mmd',
    configKey: 'block'
  },
  {
    id: 'packet',
    syntax: 'packet-beta',
    label: 'Диаграмма пакета',
    status: 'beta',
    fixture: 'packet.mmd',
    configKey: 'packet'
  },
  {
    id: 'kanban',
    syntax: 'kanban',
    label: 'Канбан-доска',
    status: 'stable',
    fixture: 'kanban.mmd',
    configKey: 'kanban'
  },
  {
    id: 'architecture',
    syntax: 'architecture-beta',
    label: 'Архитектурная диаграмма',
    status: 'beta',
    fixture: 'architecture.mmd',
    configKey: 'architecture'
  },
  {
    id: 'radar',
    syntax: 'radar-beta',
    label: 'Радарная диаграмма',
    status: 'beta',
    fixture: 'radar.mmd',
    configKey: 'radar'
  },
  {
    id: 'eventmodeling',
    syntax: 'eventmodeling',
    label: 'Event-modeling',
    status: 'stable',
    fixture: 'eventmodeling.mmd',
    configKey: 'eventmodeling'
  },
  {
    id: 'treemap',
    syntax: 'treemap-beta',
    label: 'Древовидная карта',
    status: 'beta',
    fixture: 'treemap.mmd',
    configKey: 'treemap'
  },
  {
    id: 'venn',
    syntax: 'venn-beta',
    label: 'Диаграмма Венна',
    status: 'beta',
    fixture: 'venn.mmd',
    configKey: 'venn'
  },
  {
    id: 'ishikawa',
    syntax: 'ishikawa-beta',
    label: 'Диаграмма Исикавы',
    status: 'beta',
    fixture: 'ishikawa.mmd',
    configKey: 'ishikawa'
  },
  { id: 'wardley', syntax: 'wardley-beta', label: 'Карта Уордли', status: 'beta', fixture: 'wardley.mmd' },
  {
    id: 'cynefin',
    syntax: 'cynefin-beta',
    label: 'Фреймворк Cynefin',
    status: 'beta',
    fixture: 'cynefin.mmd',
    configKey: 'cynefin'
  },
  {
    id: 'treeView',
    syntax: 'treeView-beta',
    label: 'Дерево',
    status: 'beta',
    fixture: 'treeView.mmd',
    configKey: 'treeView'
  },
  {
    id: 'usecase',
    syntax: 'usecase-beta',
    label: 'Диаграмма прецедентов',
    status: 'beta',
    fixture: 'usecase.mmd',
    configKey: 'usecase'
  },
  {
    id: 'swimlane',
    syntax: 'swimlane-beta',
    label: 'Свимлейны',
    status: 'beta',
    fixture: 'swimlane.mmd',
    configKey: 'swimlane'
  },
  {
    id: 'railroadEbnf',
    syntax: 'railroad-ebnf-beta',
    label: 'Железнодорожная диаграмма (EBNF)',
    status: 'beta',
    fixture: 'railroad-ebnf.mmd',
    configKey: 'railroad'
  },
  {
    id: 'railroadAbnf',
    syntax: 'railroad-abnf-beta',
    label: 'Железнодорожная диаграмма (ABNF)',
    status: 'beta',
    fixture: 'railroad-abnf.mmd',
    configKey: 'railroad'
  },
  {
    id: 'agentflow',
    syntax: 'agentflow',
    label: 'Agent-flow',
    status: 'beta',
    fixture: 'agentflow.mmd',
    configKey: 'agentflow'
  },
  { id: 'info', syntax: 'info', label: 'Сведения о Mermaid', status: 'utility', fixture: 'info.mmd' }
]

export const MERMAID_DIAGRAM_IDS: readonly string[] = MERMAID_DIAGRAM_TYPES.map((t) => t.id)

const BY_ID = new Map(MERMAID_DIAGRAM_TYPES.map((t) => [t.id, t]))

export function getDiagramInfo(id: string | null | undefined): DiagramTypeInfo | null {
  if (!id) return null
  return BY_ID.get(id) ?? null
}

export function getDiagramLabel(id: string | null | undefined, language: 'ru' | 'en' = 'ru'): string {
  const info = getDiagramInfo(id)
  if (language === 'en') return info ? (DIAGRAM_LABELS_EN[info.id] ?? info.syntax) : 'Diagram'
  return info?.label ?? 'Диаграмма'
}

const DIAGRAM_LABELS_EN: Record<string, string> = {
  flowchart: 'Flowchart',
  'flowchart-v2': 'Flowchart',
  sequence: 'Sequence diagram',
  class: 'Class diagram',
  classDiagram: 'Class diagram',
  state: 'State diagram',
  stateDiagram: 'State diagram',
  er: 'Entity relationship',
  journey: 'User journey',
  gantt: 'Gantt chart',
  pie: 'Pie chart',
  quadrantChart: 'Quadrant chart',
  requirement: 'Requirement diagram',
  gitGraph: 'Git graph',
  c4: 'C4 diagram',
  mindmap: 'Mind map',
  timeline: 'Timeline',
  sankey: 'Sankey diagram',
  xychart: 'XY chart',
  block: 'Block diagram',
  packet: 'Packet diagram',
  kanban: 'Kanban board',
  architecture: 'Architecture diagram',
  radar: 'Radar chart',
  eventmodeling: 'Event modeling',
  treemap: 'Treemap',
  venn: 'Venn diagram',
  ishikawa: 'Ishikawa diagram',
  wardley: 'Wardley map',
  cynefin: 'Cynefin framework',
  treeView: 'Tree view',
  usecase: 'Use case diagram',
  swimlane: 'Swimlanes',
  railroadEbnf: 'Railroad diagram (EBNF)',
  railroadAbnf: 'Railroad diagram (ABNF)',
  agentflow: 'Agent flow',
  info: 'Mermaid information'
}

/** Типы, для которых в Mermaid нет отдельной секции конфигурации. */
export const MERMAID_UNSUPPORTED_TYPES = [
  {
    syntax: 'zenuml',
    reason: 'Требуется внешний плагин @mermaid-js/mermaid-zenuml, отсутствующий в официальном пакете.'
  },
  {
    syntax: 'abnf',
    reason: 'Модуль не зарегистрирован детектором в mermaid@12.2.0; ABNF доступен как railroad-abnf-beta.'
  }
] as const
