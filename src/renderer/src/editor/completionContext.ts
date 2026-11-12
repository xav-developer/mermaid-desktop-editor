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
  if (maskLabels(before, header === 'flowchart' || header === 'graph').inside) return null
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

function maskLabels(source: string, shapes: boolean): { code: string; inside: boolean } {
  const closers: string[] = []
  let code = '',
    quote = '',
    escaped = false,
    comment = false,
    edgeLabel = false
  for (let index = 0; index < source.length; index++) {
    const char = source[index]!
    if (comment) {
      if (char === '\n') {
        comment = false
        code += char
      }
      continue
    }
    if (quote) {
      if (escaped) escaped = false
      // Flowchart lexer Mermaid 12: backslash — текст; quote экранируется через #quot;.
      else if (!shapes && char === '\\') escaped = true
      else if (char === quote) quote = ''
      continue
    }
    if (!closers.length && !edgeLabel && char === '%' && source[index + 1] === '%') {
      comment = true
      continue
    }
    // В поддерживаемом Mermaid syntax apostrophe — текст label/alias,
    // а не string delimiter (в том числе Users' и User's).
    if (char === '"' || char === '`') {
      quote = char
      if (!closers.length && !edgeLabel) code += '""'
      continue
    }
    if (shapes && !closers.length && char === '|') {
      edgeLabel = !edgeLabel
      code += ' '
      continue
    }
    if (edgeLabel) continue
    const close = !shapes ? null : char === '[' ? ']' : char === '(' ? ')' : char === '{' ? '}' : null
    if (close) {
      if (!closers.length) code += char
      closers.push(close)
    } else if (char === closers.at(-1)) {
      closers.pop()
      if (!closers.length) code += char
    } else if (!closers.length) code += char
  }
  return { code, inside: Boolean(quote || comment || edgeLabel || closers.length) }
}

/** Только объявления до курсора в текущем Mermaid buffer; комментарии и labels не дают identifiers. */
export function identifierContext(
  before: string
): { from: number; identifiers: string[]; type: string } | null {
  const current = before.split('\n').at(-1) ?? ''
  const header = before
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('%%'))
    .join('\n')
  const type = /^\s*(flowchart|graph|sequenceDiagram|classDiagram)\b/.exec(header)?.[1]
  if (!type) return null
  const word = /[A-Za-z_][\w-]*$/.exec(current)?.[0] ?? ''
  // Один проход по buffer: newline внутри label не начинает новое объявление.
  const masked = maskLabels(before, type === 'flowchart' || type === 'graph')
  if (masked.inside) return null
  const identifiers = new Set<string>()
  const complete = word ? masked.code.slice(0, -word.length) : masked.code
  for (const code of complete.split('\n').slice(1)) {
    const pattern =
      type === 'sequenceDiagram'
        ? /^\s*(?:participant|actor)\s+([A-Za-z_][\w-]*)\b/g
        : type === 'classDiagram'
          ? /^\s*class\s+([A-Za-z_][\w-]*)\b/g
          : /(?:^\s*|(?:-->|---|==>|-\.->)\s*)([A-Za-z_][\w-]*)\s*(?=[[({]|-->|---|==>|-\.->|$)/g
    for (const match of code.matchAll(pattern)) if (match[1]) identifiers.add(match[1])
  }
  return { from: before.length - word.length, identifiers: [...identifiers], type }
}
