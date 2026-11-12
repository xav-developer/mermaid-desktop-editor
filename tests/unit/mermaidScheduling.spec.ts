// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RenderOutcome } from '@shared/render'
const engine = vi.hoisted(() => ({ run: vi.fn(), cancel: vi.fn(async () => undefined) }))
vi.mock('@renderer/api', () => ({ getApi: () => ({ render: engine }) }))
import { MermaidRenderer } from '@renderer/mermaid/MermaidRenderer'
const outcome: RenderOutcome = {
  kind: 'ok',
  svg: '<svg/>',
  width: 100,
  height: 50,
  diagramType: 'flowchart',
  ms: 1
}
beforeEach(() => {
  vi.useFakeTimers()
  engine.run.mockReset()
  engine.cancel.mockClear()
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

it('A-B-A во время debounce доставляет только завершённую A', async () => {
  const renderer = new MermaidRenderer()
  engine.run.mockResolvedValue(outcome)
  const first = vi.fn(),
    second = vi.fn(),
    last = vi.fn()
  renderer.schedule('A', 'flowchart TD', 'light', first)
  renderer.schedule('B', 'flowchart LR', 'light', second)
  renderer.schedule('A', 'flowchart TD', 'light', last)
  await vi.advanceTimersByTimeAsync(300)
  expect(first).not.toHaveBeenCalled()
  expect(second).not.toHaveBeenCalled()
  expect(last).toHaveBeenCalledWith(outcome)
  expect(engine.run).toHaveBeenCalledTimes(1)
})

it('A-B-A при inflight render отменяет host jobs и не принимает старые результаты', async () => {
  const renderer = new MermaidRenderer()
  let finishA!: (value: RenderOutcome) => void, finishB!: (value: RenderOutcome) => void
  engine.run
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishA = resolve
        })
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishB = resolve
        })
    )
    .mockResolvedValue(outcome)
  const first = vi.fn(),
    second = vi.fn(),
    last = vi.fn()
  renderer.schedule('A', 'flowchart TD', 'light', first)
  await vi.advanceTimersByTimeAsync(300)
  renderer.schedule('B', 'flowchart LR', 'light', second)
  await vi.advanceTimersByTimeAsync(300)
  renderer.schedule('A', 'flowchart TD', 'dark', last)
  await vi.advanceTimersByTimeAsync(300)
  finishA(outcome)
  finishB(outcome)
  await vi.advanceTimersByTimeAsync(0)
  expect(first).not.toHaveBeenCalled()
  expect(second).not.toHaveBeenCalled()
  expect(last).toHaveBeenCalledWith(outcome)
  expect(engine.cancel).toHaveBeenCalledTimes(3)
  expect(engine.run).toHaveBeenLastCalledWith(
    expect.objectContaining({ code: 'flowchart TD', theme: 'dark' })
  )
})
