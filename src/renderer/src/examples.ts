import { getDiagramLabel, MERMAID_DIAGRAM_TYPES } from '@shared/mermaidTypes'

export const categories = [
  'galleryProcesses',
  'galleryDevelopment',
  'galleryPlanning',
  'galleryData',
  'galleryAnalysis',
  'gallerySyntax',
  'galleryUtility'
] as const

type Category = (typeof categories)[number]

const descriptions: Record<string, [Category, string, string]> = {
  'flowchart-v2': [
    'galleryProcesses',
    'Показывает шаги процесса, связи и вложенные группы.',
    'Show process steps, connections and nested groups.'
  ],
  sequence: [
    'galleryDevelopment',
    'Показывает порядок запросов и ответов между участниками.',
    'Trace requests and responses between participants.'
  ],
  classDiagram: [
    'galleryDevelopment',
    'Описывает классы, их поля и методы.',
    'Describe classes, their fields and methods.'
  ],
  stateDiagram: [
    'galleryProcesses',
    'Показывает состояния объекта и переходы между ними.',
    'Model states and transitions of an object.'
  ],
  er: [
    'galleryDevelopment',
    'Связывает сущности и их атрибуты в модели данных.',
    'Model entities, attributes and relationships.'
  ],
  journey: [
    'galleryProcesses',
    'Показывает этапы взаимодействия пользователя с продуктом.',
    'Trace how a user interacts with a product.'
  ],
  gantt: [
    'galleryPlanning',
    'Показывает сроки задач и зависимости между ними.',
    'Plan tasks, dates and dependencies.'
  ],
  pie: ['galleryData', 'Сравнивает доли категорий в общей сумме.', 'Compare proportions of a total.'],
  quadrantChart: [
    'galleryAnalysis',
    'Распределяет объекты по четырём квадрантам.',
    'Group items into four quadrants.'
  ],
  requirement: [
    'galleryDevelopment',
    'Связывает требования с элементами системы.',
    'Link requirements to system elements.'
  ],
  gitGraph: [
    'galleryDevelopment',
    'Показывает историю изменений и ветвление в Git.',
    'Visualize Git commits and branches.'
  ],
  c4: [
    'galleryDevelopment',
    'Показывает взаимодействие компонентов системы.',
    'Trace interactions between system components.'
  ],
  mindmap: [
    'galleryAnalysis',
    'Группирует идеи вокруг центральной темы.',
    'Organize ideas around a central topic.'
  ],
  timeline: [
    'galleryPlanning',
    'Располагает ключевые события в хронологическом порядке.',
    'Show key events in chronological order.'
  ],
  sankey: [
    'galleryData',
    'Ширина связей показывает величину потока.',
    'Show flow magnitude using link width.'
  ],
  xychart: ['galleryData', 'Сравнивает значения по двум осям.', 'Plot values along two axes.'],
  block: [
    'galleryDevelopment',
    'Задаёт расположение блоков и связей между ними.',
    'Arrange blocks and connections.'
  ],
  packet: [
    'gallerySyntax',
    'Описывает структуру сетевого пакета по битам.',
    'Show the bit layout of a network packet.'
  ],
  kanban: ['galleryPlanning', 'Группирует задачи по этапам работы.', 'Group tasks by workflow stage.'],
  architecture: [
    'galleryDevelopment',
    'Показывает сервисы и связи между ними.',
    'Map services and their connections.'
  ],
  radar: [
    'galleryData',
    'Сравнивает несколько показателей на общей шкале.',
    'Compare multiple metrics on a common scale.'
  ],
  eventmodeling: [
    'galleryProcesses',
    'Показывает, как действия участников приводят к событиям.',
    'Trace how actions lead to events.'
  ],
  treemap: [
    'galleryData',
    'Площадь прямоугольников показывает доли в иерархии.',
    'Compare proportions in a hierarchy using area.'
  ],
  venn: ['galleryAnalysis', 'Показывает пересечения множеств.', 'Show intersections between sets.'],
  ishikawa: [
    'galleryAnalysis',
    'Группирует возможные причины проблемы.',
    'Group potential causes of a problem.'
  ],
  wardley: [
    'galleryAnalysis',
    'Показывает зависимости компонентов и стадии их развития.',
    'Map component dependencies and stages of evolution.'
  ],
  cynefin: [
    'galleryAnalysis',
    'Группирует задачи по характеру ситуации.',
    'Classify problems by decision context.'
  ],
  treeView: [
    'galleryData',
    'Показывает вложенные элементы в виде дерева.',
    'Display nested items in a tree.'
  ],
  usecase: [
    'galleryDevelopment',
    'Показывает действия, доступные каждой роли.',
    'Show the actions available to each role.'
  ],
  swimlane: [
    'galleryProcesses',
    'Распределяет шаги процесса по участникам.',
    'Organize process steps by participant.'
  ],
  railroadEbnf: ['gallerySyntax', 'Показывает правила грамматики EBNF.', 'Visualize EBNF grammar rules.'],
  railroadAbnf: ['gallerySyntax', 'Показывает правила грамматики ABNF.', 'Visualize ABNF grammar rules.'],
  agentflow: [
    'galleryProcesses',
    'Описывает последовательность действий агентов.',
    'Trace the actions of agents.'
  ],
  info: [
    'galleryUtility',
    'Показывает установленную версию Mermaid.',
    'Display the installed Mermaid version.'
  ]
}

// В сборку попадают те же исходники, которые проверяет матрица типов.
const sources = import.meta.glob('../../../tests/fixtures/diagrams/*.mmd', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

export const examples = MERMAID_DIAGRAM_TYPES.map(({ id, syntax, fixture }) => {
  const source = sources[`../../../tests/fixtures/diagrams/${fixture}`]!
  const [category, ru, en] = descriptions[id]!
  const keyword = source
    .replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, '')
    .trimStart()
    .split(/\s/)[0]!
  const label = { ru: getDiagramLabel(id), en: getDiagramLabel(id, 'en') }
  const search = [label.ru, label.en, syntax, keyword, fixture].join('\n').toLowerCase()
  return { id, fixture, source, keyword, label, category, description: { ru, en }, search }
})

export type Example = (typeof examples)[number]

export function filterExamples(query: string, category: Category | ''): Example[] {
  const term = query.trim().toLowerCase()
  return examples.filter((item) => (!category || item.category === category) && item.search.includes(term))
}
