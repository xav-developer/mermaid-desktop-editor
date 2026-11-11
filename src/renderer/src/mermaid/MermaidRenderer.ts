import { RENDER_DEBOUNCE_MS, RENDER_TIMEOUT_MS } from '@shared/constants'
import type { ResolvedTheme } from '@shared/ipc'
import { buildMermaidConfig } from './diagramConfig'
import { sanitizeSvg } from './sanitizeSvg'
import { t } from '../i18n'

type MermaidApi = typeof import('mermaid').default

let mermaidPromise: Promise<MermaidApi> | null = null

async function loadMermaid(): Promise<MermaidApi> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((module) => module.default)
  }
  return mermaidPromise
}

export interface RenderError {
  message: string
  line?: number
}

export type RenderOutcome =
  | {
      kind: 'ok'
      svg: string
      width: number
      height: number
      diagramType: string | null
      ms: number
    }
  | { kind: 'error'; message: string; line?: number }
  | { kind: 'timeout' }
  | { kind: 'empty' }

interface QueuedRender {
  docId: string
  code: string
  theme: ResolvedTheme
  generation: number
  callback: (outcome: RenderOutcome) => void
}

class RenderTimeoutError extends Error {}

function extractError(error: unknown): RenderError {
  const raw = error instanceof Error ? error.message : String(error)
  const message = raw.split('\n').slice(0, 6).join('\n').slice(0, 800)
  const hash = (error as { hash?: { loc?: { first_line?: number } } } | null)?.hash
  const lineFromHash = hash?.loc?.first_line
  if (typeof lineFromHash === 'number' && lineFromHash >= 0) {
    return { message, line: lineFromHash + 1 }
  }
  const match = /(?:parse error on line|line)\s*(\d+)/i.exec(raw)
  return match?.[1] ? { message, line: Number(match[1]) } : { message }
}

/**
 * Асинхронный рендерер Mermaid с debounce, очередью и защитой от гонок
 * (монотонный generation). См. спецификацию §9.2.
 */
export class MermaidRenderer {
  private generation = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private running = false
  private queued: QueuedRender | null = null
  private parseError: RenderError | null = null

  async prepare(theme: ResolvedTheme): Promise<void> {
    await this.ensureInitialized(theme)
  }

  /** Планирует рендер с debounce. Устаревшие результаты не доставляются. */
  schedule(
    docId: string,
    code: string,
    theme: ResolvedTheme,
    callback: (outcome: RenderOutcome) => void
  ): void {
    this.generation += 1
    const generation = this.generation
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (!code.trim()) {
      callback({ kind: 'empty' })
      return
    }
    this.timer = setTimeout(() => {
      this.timer = null
      void this.run({ docId, code, theme, generation, callback })
    }, RENDER_DEBOUNCE_MS)
  }

  /** Отменяет запланированный рендер (например, при закрытии вкладки). */
  cancel(): void {
    this.generation += 1
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.queued = null
  }

  private async ensureInitialized(theme: ResolvedTheme): Promise<MermaidApi> {
    const mermaid = await loadMermaid()
    mermaid.initialize(buildMermaidConfig(theme))
    mermaid.parseError = (error: unknown) => {
      this.parseError = extractError(error)
    }
    return mermaid
  }

  private async run(render: QueuedRender): Promise<void> {
    if (this.running) {
      this.queued = render
      return
    }
    this.running = true
    try {
      const outcome = await this.renderOnce(render.code, render.theme)
      if (render.generation === this.generation) {
        render.callback(outcome)
      }
    } catch (error) {
      if (render.generation === this.generation) {
        render.callback({ kind: 'error', ...extractError(error) })
      }
    } finally {
      this.running = false
      const queued = this.queued
      this.queued = null
      if (queued) void this.run(queued)
    }
  }

  private async renderOnce(code: string, theme: ResolvedTheme): Promise<RenderOutcome> {
    const started = performance.now()
    const mermaid = await this.ensureInitialized(theme)
    this.parseError = null

    const parsed = await mermaid.parse(code, { suppressErrors: true }).catch(() => false)
    if (!parsed) {
      const error = this.parseError ?? { message: t('parseDiagram') }
      return { kind: 'error', ...error }
    }

    const id = `mde-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`
    let timer: ReturnType<typeof setTimeout> | null = null
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new RenderTimeoutError('timeout')), RENDER_TIMEOUT_MS)
    })

    try {
      const result = (await Promise.race([mermaid.render(id, code), timeout])) as {
        svg: string
      }
      const clean = sanitizeSvg(result.svg)
      if (!clean.ok) return { kind: 'error', message: clean.reason }
      const diagramType = typeof parsed === 'object' && parsed ? parsed.diagramType : null
      return {
        kind: 'ok',
        svg: clean.value.svg,
        width: clean.value.width,
        height: clean.value.height,
        diagramType: diagramType ?? null,
        ms: Math.round(performance.now() - started)
      }
    } catch (error) {
      if (error instanceof RenderTimeoutError) return { kind: 'timeout' }
      return { kind: 'error', ...extractError(error) }
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
}

export const mermaidRenderer = new MermaidRenderer()
