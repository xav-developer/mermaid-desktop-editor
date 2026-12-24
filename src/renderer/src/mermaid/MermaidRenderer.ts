import { RENDER_DEBOUNCE_MS } from '@shared/constants'
import type { ResolvedTheme } from '@shared/ipc'
import type { RenderOutcome } from '@shared/render'
import { getApi } from '../api'
import { language, t } from '../i18n'

interface Source {
  docId: string
  code: string
}

interface Preview extends Source {
  theme: ResolvedTheme
  state: 'pending' | RenderOutcome['kind']
  timer?: ReturnType<typeof setTimeout>
}

export type PreviewUpdate = RenderOutcome | { kind: 'rendering' }

export class MermaidRenderer {
  private readonly previews = new Map<string, Preview>()
  private readonly ready = new Map<string, Preview>()
  private current: Preview | undefined
  private activeId: string | null = null

  constructor(private readonly publish: (docId: string, outcome: PreviewUpdate) => void) {}

  get cacheSize(): number {
    return [...this.previews.values()].filter((item) => item.state === 'ok').length
  }

  isCurrent(docId: string, code: string, theme: ResolvedTheme): boolean {
    const item = this.previews.get(docId)
    return item?.state === 'ok' && item.code === code && item.theme === theme
  }

  sync(sources: Source[], activeId: string | null, theme: ResolvedTheme, shared: boolean): void {
    const selected = activeId !== this.activeId
    this.activeId = activeId
    const open = new Set(sources.map(({ docId }) => docId))
    for (const item of this.previews.values()) {
      if (!open.has(item.docId)) this.remove(item)
    }
    for (const { docId, code } of sources) {
      const previous = this.previews.get(docId)
      const visible = shared || docId === activeId
      const retry =
        selected && docId === activeId && (previous?.state === 'error' || previous?.state === 'timeout')
      if (previous) {
        const unchanged = previous.theme === theme && previous.code === code
        if (unchanged && !retry && (visible || previous.state !== 'pending')) continue
        this.remove(previous)
      }
      if (!visible) continue
      const item: Preview = { docId, code, theme, state: 'pending' }
      this.previews.set(docId, item)
      if (!code.trim()) {
        item.state = 'empty'
        this.publish(docId, { kind: 'empty' })
        continue
      }
      this.publish(docId, { kind: 'rendering' })
      if (!shared || (previous && previous.code !== code)) {
        item.timer = setTimeout(() => {
          delete item.timer
          this.ready.set(docId, item)
          this.pump()
        }, RENDER_DEBOUNCE_MS)
      } else this.ready.set(docId, item)
    }
    this.pump()
  }

  private remove(item: Preview): void {
    this.previews.delete(item.docId)
    this.ready.delete(item.docId)
    if (item.timer) clearTimeout(item.timer)
    if (this.current === item) {
      void getApi()
        .render.cancel('preview')
        .catch(() => undefined)
    }
  }

  // Main отменяет предыдущий preview при каждом run. Дожидаемся ответа даже после cancel.
  private pump(): void {
    if (this.current) return
    const active = this.activeId ? this.ready.get(this.activeId) : undefined
    const next = active ?? this.ready.values().next().value
    if (!next) return
    this.ready.delete(next.docId)
    this.current = next
    void this.run(next)
  }

  private async run(item: Preview): Promise<void> {
    let outcome: RenderOutcome
    try {
      outcome = await getApi().render.run({
        code: item.code,
        theme: item.theme,
        language: language.value,
        kind: 'preview'
      })
    } catch {
      outcome = { kind: 'error', message: t('renderHostUnavailable') }
    }
    this.current = undefined
    // Ответ отменённой задачи (включая empty) не относится к новому снимку того же документа.
    if (this.previews.get(item.docId) === item) {
      item.state = outcome.kind
      this.publish(item.docId, outcome)
    }
    this.pump()
  }

  cancel(): void {
    for (const item of this.previews.values()) this.remove(item)
  }
}
