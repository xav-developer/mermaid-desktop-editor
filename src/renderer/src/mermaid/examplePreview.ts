import type { RenderOutcome, RenderRequest } from '@shared/render'
import { getApi } from '../api'
import { t } from '../i18n'

type Selection = Pick<RenderRequest, 'code' | 'theme' | 'language'>

// Очередь живёт столько же, сколько окно. Закрытие диалога не отменяет общую очередь export.
export function createExamplePreview() {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: (() => Promise<void>) | undefined
  let running = false
  let revision = 0

  function clear(): void {
    revision++
    clearTimeout(timer)
    pending = undefined
  }

  function pump(): void {
    if (running || !pending) return
    const task = pending
    pending = undefined
    running = true
    void task().finally(() => {
      running = false
      pump()
    })
  }

  function request(selection: Selection, publish: (outcome: RenderOutcome) => void): void {
    clear()
    const current = revision
    timer = setTimeout(() => {
      pending = async () => {
        let result: RenderOutcome
        try {
          result = await getApi().render.run({ ...selection, kind: 'export' })
        } catch {
          result = { kind: 'error', message: t('renderHostUnavailable') }
        }
        if (current === revision) publish(result)
      }
      pump()
    }, 150)
  }

  return { request, clear }
}
