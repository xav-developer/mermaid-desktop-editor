import type { MermaidConfig } from 'mermaid'
import { FONT_STACK, MERMAID_MAX_EDGES, MERMAID_MAX_TEXT_SIZE } from '@shared/constants'
import type { ResolvedTheme } from '@shared/ipc'

const USE_MAX_WIDTH_FALSE_KEYS = [
  'flowchart',
  'swimlane',
  'agentflow',
  'sequence',
  'gantt',
  'journey',
  'class',
  'state',
  'er',
  'pie',
  'quadrantChart',
  'xyChart',
  'requirement',
  'mindmap',
  'ishikawa',
  'kanban',
  'timeline',
  'gitGraph',
  'c4',
  'sankey',
  'block',
  'packet',
  'treeView',
  'architecture',
  'eventmodeling',
  'radar',
  'usecase',
  'venn',
  'cynefin',
  'railroad',
  'treemap'
] as const

/**
 * Конфигурация Mermaid для предпросмотра и экспорта (спецификация §9.1).
 * securityLevel/maxTextSize/maxEdges/suppressErrorRendering входят в «secure»-список
 * Mermaid, поэтому директивы внутри диаграммы не могут их понизить.
 */
export function buildMermaidConfig(theme: ResolvedTheme): MermaidConfig {
  const perDiagram: Record<string, { useMaxWidth: boolean }> = {}
  for (const key of USE_MAX_WIDTH_FALSE_KEYS) perDiagram[key] = { useMaxWidth: false }

  return {
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: theme === 'dark' ? 'dark' : 'default',
    htmlLabels: false,
    fontFamily: FONT_STACK,
    altFontFamily: FONT_STACK,
    maxTextSize: MERMAID_MAX_TEXT_SIZE,
    maxEdges: MERMAID_MAX_EDGES,
    logLevel: 'fatal',
    deterministicIds: true,
    deterministicIDSeed: 'mermaid-desktop-editor',
    themeVariables: { fontFamily: FONT_STACK, fontSize: '16px' },
    ...(perDiagram as unknown as Partial<MermaidConfig>)
  }
}
