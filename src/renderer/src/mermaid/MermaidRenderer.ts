import { RENDER_DEBOUNCE_MS } from '@shared/constants'
import type { ResolvedTheme } from '@shared/ipc'
import type { RenderOutcome } from '@shared/render'
import { getApi } from '../api'
import { language, t } from '../i18n'
export type { RenderOutcome } from '@shared/render'

export class MermaidRenderer {
  private generation = 0
  private timer: ReturnType<typeof setTimeout> | null = null

  async prepare(_theme: ResolvedTheme): Promise<void> {}

  schedule(
    _docId: string,
    code: string,
    theme: ResolvedTheme,
    callback: (outcome: RenderOutcome) => void
  ): void {
    this.cancel()
    const generation = this.generation
    if (!code.trim()) {
      callback({ kind: 'empty' })
      return
    }
    this.timer = setTimeout(() => {
      this.timer = null
      void getApi()
        .render.run({ code, theme, language: language.value, kind: 'preview' })
        .then((outcome) => {
          if (generation === this.generation) callback(outcome)
        })
        .catch(() => {
          if (generation === this.generation) callback({ kind: 'error', message: t('renderHostUnavailable') })
        })
    }, RENDER_DEBOUNCE_MS)
  }

  cancel(): void {
    this.generation++
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    void getApi()
      .render.cancel('preview')
      .catch(() => undefined)
  }
}

export const mermaidRenderer = new MermaidRenderer()
