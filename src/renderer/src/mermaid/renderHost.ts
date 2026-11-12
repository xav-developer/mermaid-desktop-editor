import mermaid from 'mermaid'
import { buildMermaidConfig } from './diagramConfig'
import { sanitizeSvg } from './sanitizeSvg'
import { useLanguage, t } from '../i18n'
import type { RenderRequest, RenderOutcome } from '@shared/render'

const bridge = (
  window as unknown as {
    renderHost: {
      listen: (callback: (request: RenderRequest) => void) => void
      result: (id: number, outcome: RenderOutcome) => void
    }
  }
).renderHost

bridge.listen(async (request) => {
  const start = performance.now()
  useLanguage(request.language)
  try {
    mermaid.initialize(buildMermaidConfig(request.theme))
    const parsed = await mermaid.parse(request.code)
    const parseMs = performance.now() - start
    if (!parsed) throw new Error(t('parseDiagram'))
    const result = await mermaid.render(`mde-${request.id}`, request.code)
    const clean = sanitizeSvg(result.svg)
    if (!clean.ok) throw new Error(clean.reason)
    bridge.result(request.id, {
      kind: 'ok',
      ...clean.value,
      diagramType: parsed.diagramType,
      ms: Math.round(performance.now() - start),
      parseMs
    })
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error)
    const line = /(?:parse error on line|line)\s*(\d+)/i.exec(raw)?.[1]
    bridge.result(request.id, {
      kind: 'error',
      message: raw.split('\n').slice(0, 6).join('\n').slice(0, 800),
      ...(line ? { line: Number(line) } : {})
    })
  }
})
