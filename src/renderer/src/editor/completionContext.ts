import { DIAGRAM_KEYWORDS } from './mermaidLanguage'

const statements: Record<string, readonly string[]> = {
  flowchart: ['subgraph', 'end', 'direction', 'classDef', 'class', 'style', 'linkStyle', 'click'],
  graph: ['subgraph', 'end', 'direction', 'classDef', 'class', 'style', 'linkStyle', 'click'],
  sequenceDiagram: [
    'participant',
    'actor',
    'note right of',
    'note left of',
    'loop',
    'alt',
    'else',
    'opt',
    'par',
    'and',
    'end',
    'activate',
    'deactivate',
    'autonumber'
  ],
  classDiagram: ['class', 'namespace', 'direction', 'note'],
  stateDiagram: ['state', 'direction', 'note'],
  'stateDiagram-v2': ['state', 'direction', 'note'],
  gantt: ['title', 'dateFormat', 'axisFormat', 'section', 'excludes', 'includes', 'todayMarker'],
  journey: ['title', 'section'],
  timeline: ['title', 'section'],
  pie: ['title', 'showData'],
  gitGraph: ['commit', 'branch', 'checkout', 'merge', 'cherry-pick'],
  'xychart-beta': ['title', 'x-axis', 'y-axis', 'bar', 'line'],
  requirementDiagram: ['requirement', 'functionalRequirement', 'element'],
  'architecture-beta': ['group', 'service', 'junction']
}

/** Контекст до курсора, без вызова Mermaid parser на каждое нажатие. */
export function completionWords(
  before: string,
  explicit: boolean
): { from: number; words: readonly string[] } | null {
  const lines = before.split('\n')
  const current = lines.at(-1) ?? ''
  let frontmatter = false
  let header = ''
  let headerLine = -1
  for (let index = 0; index < lines.length; index++) {
    const text = lines[index]?.trim() ?? ''
    if (text === '---' && !header) {
      frontmatter = !frontmatter
      continue
    }
    if (frontmatter || !text || text.startsWith('%%')) continue
    header = text.split(/\s/)[0] ?? ''
    headerLine = index
    break
  }
  if (frontmatter || current.includes('%%') || /["'`[\]{}()]/.test(current)) return null
  const word = /[A-Za-z][A-Za-z0-9-]*$/.exec(current)?.[0] ?? ''
  if (!word && !explicit) return null
  const prefix = current.slice(0, current.length - word.length)
  let words: readonly string[]
  if (headerLine === -1 || headerLine === lines.length - 1) {
    if (/^\s*(?:flowchart|graph)\s+\w*$/.test(current)) words = ['TD', 'TB', 'BT', 'LR', 'RL']
    else if (!prefix.trim()) words = [...DIAGRAM_KEYWORDS]
    else return null
  } else {
    if (
      /^\s*direction\s+\w*$/.test(current) &&
      ['flowchart', 'graph', 'classDiagram', 'stateDiagram-v2'].includes(header)
    )
      words = ['TB', 'BT', 'LR', 'RL']
    else if (!prefix.trim()) words = statements[header] ?? []
    else return null
  }
  return words.length ? { from: before.length - word.length, words } : null
}
