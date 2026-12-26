import { StreamLanguage, type StringStream } from '@codemirror/language'
import { tags } from '@lezer/highlight'

interface MermaidState {
  inFrontmatter: boolean
}

export const DIAGRAM_KEYWORDS = new Set([
  'flowchart',
  'graph',
  'sequenceDiagram',
  'classDiagram',
  'stateDiagram-v2',
  'stateDiagram',
  'erDiagram',
  'journey',
  'gantt',
  'pie',
  'quadrantChart',
  'requirementDiagram',
  'gitGraph',
  'C4Context',
  'C4Container',
  'C4Component',
  'C4Dynamic',
  'C4Deployment',
  'mindmap',
  'timeline',
  'sankey',
  'sankey-beta',
  'xychart-beta',
  'block-beta',
  'packet-beta',
  'kanban',
  'architecture-beta',
  'radar-beta',
  'eventmodeling',
  'treemap-beta',
  'venn-beta',
  'ishikawa-beta',
  'wardley-beta',
  'cynefin-beta',
  'treeView-beta',
  'usecase-beta',
  'swimlane-beta',
  'railroad-ebnf-beta',
  'railroad-abnf-beta',
  'agentflow',
  'agentflow-beta',
  'info'
])

export const CONTROL_KEYWORDS = new Set([
  'subgraph',
  'end',
  'direction',
  'section',
  'title',
  'participant',
  'actor',
  'note',
  'loop',
  'alt',
  'else',
  'opt',
  'par',
  'and',
  'critical',
  'break',
  'rect',
  'activate',
  'deactivate',
  'classDef',
  'class',
  'style',
  'linkStyle',
  'click',
  'state',
  'as',
  'choice',
  'fork',
  'join',
  'accTitle',
  'accDescr',
  'dateFormat',
  'axisFormat',
  'tickInterval',
  'excludes',
  'includes',
  'todayMarker',
  'autonumber',
  'box',
  'create',
  'destroy',
  'link',
  'namespace',
  'requirement',
  'functionalRequirement',
  'interfaceRequirement',
  'performanceRequirement',
  'physicalRequirement',
  'designConstraint',
  'element',
  'verify',
  'satisfies',
  'derives',
  'refines',
  'traces',
  'copies',
  'contains',
  'Person',
  'System',
  'Container',
  'Component',
  'Boundary',
  'Entity',
  'Database',
  'Queue',
  'Deployment_Node',
  'Rel',
  'BiRel',
  'UpdateRelStyle',
  'UpdateElementStyle',
  'UpdateLayoutConfig',
  'service',
  'group',
  'junction',
  'columns',
  'curve',
  'axis',
  'legend',
  'showData',
  'donutHole',
  'highlightSlice',
  'timeframe',
  'resetframe',
  'processor',
  'command',
  'event',
  'swimlane'
])

const ARROW_RE =
  /^(?:<\|--|--\|>|<\|\.\.|\.\.\|>|-->>|->>|-->|---|--|==>|===|-.->|\.\.>|--x|--o|~~>|\|\|--o\{|\}\|--\|\||\|o--o\||o--o|::|%)/

export const mermaidStreamLanguage = StreamLanguage.define<MermaidState>({
  name: 'mermaid',
  startState: () => ({ inFrontmatter: false }),
  tokenTable: {
    keyword: tags.keyword,
    diagram: tags.typeName,
    control: tags.controlKeyword,
    comment: tags.lineComment,
    string: tags.string,
    number: tags.number,
    operator: tags.operator,
    variable: tags.variableName,
    property: tags.propertyName,
    meta: tags.meta,
    punctuation: tags.punctuation,
    invalid: tags.invalid
  },
  token(stream: StringStream, state: MermaidState): string | null {
    if (stream.sol()) {
      if (stream.match(/^---\s*$/)) {
        state.inFrontmatter = !state.inFrontmatter
        return 'meta'
      }
    }
    if (state.inFrontmatter) {
      stream.skipToEnd()
      return 'meta'
    }
    if (stream.eatSpace()) return null

    if (stream.match(/^%%\{/)) {
      // Директива: подсвечиваем до }%% или до конца строки.
      if (!stream.match(/^.*?\}%%/)) {
        stream.skipToEnd()
      }
      return 'meta'
    }
    if (stream.match(/^%%/)) {
      stream.skipToEnd()
      return 'comment'
    }
    if (stream.match(/^"[^"]*"?/) || stream.match(/^'[^']*'?/)) return 'string'
    if (stream.match(ARROW_RE)) return 'operator'
    if (stream.match(/^-?\d+(?:\.\d+)?/)) return 'number'
    if (stream.match(/^#[A-Za-z0-9_-]+/) || stream.match(/^\.[A-Za-z0-9_-]+/)) return 'property'

    const word = stream.match(/^[A-Za-z_][A-Za-z0-9_-]*/) as RegExpMatchArray | null
    if (word) {
      const value = word[0]
      if (DIAGRAM_KEYWORDS.has(value)) return 'diagram'
      if (CONTROL_KEYWORDS.has(value)) return 'control'
      if (value === 'true' || value === 'false' || value === 'null') return 'keyword'
      return 'variable'
    }

    if (stream.match(/^[{}()[\];:,|<>*+\-/=!&]/)) return 'punctuation'

    stream.next()
    return null
  }
})

export const MERMAID_COMPLETION_WORDS: readonly string[] = [
  ...DIAGRAM_KEYWORDS,
  'subgraph',
  'end',
  'direction TB',
  'direction LR',
  'participant',
  'actor',
  'note right of',
  'note left of',
  'loop',
  'alt',
  'else',
  'opt',
  'section',
  'title',
  'classDef',
  'class',
  'style',
  'click',
  'dateFormat',
  'axisFormat',
  'x-axis',
  'y-axis',
  'accTitle',
  'accDescr'
]
