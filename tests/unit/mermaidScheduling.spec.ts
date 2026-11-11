// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const engine = vi.hoisted(() => ({
  initialize: vi.fn(),
  parse: vi.fn(async () => ({ diagramType: 'flowchart' })),
  render: vi.fn(),
  parseError: null
}))
vi.mock('mermaid', () => ({ default: engine }))
import { MermaidRenderer } from '@renderer/mermaid/MermaidRenderer'

beforeEach(() => {
  vi.useFakeTimers()
  engine.render.mockReset()
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

it('A-B-A во время debounce доставляет только завершённую A', async () => {
  const renderer = new MermaidRenderer()
  engine.render.mockResolvedValue({
    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><text>A</text></svg>'
  })
  const first = vi.fn(),
    second = vi.fn(),
    last = vi.fn()
  renderer.schedule('A', 'flowchart TD', 'light', first)
  renderer.schedule('B', 'flowchart LR', 'light', second)
  renderer.schedule('A', 'flowchart TD', 'light', last)
  await vi.advanceTimersByTimeAsync(300)
  expect(first).not.toHaveBeenCalled()
  expect(second).not.toHaveBeenCalled()
  expect(last).toHaveBeenCalledWith(expect.objectContaining({ kind: 'ok' }))
})

it('A-B-A при inflight render не принимает старый результат и выполняет последнюю задачу', async () => {
  const renderer = new MermaidRenderer()
  let finish!: (value: { svg: string }) => void
  const pending = new Promise<{ svg: string }>((resolve) => {
    finish = resolve
  })
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><text>A</text></svg>'
  engine.render.mockImplementationOnce(() => pending).mockResolvedValue({ svg })
  const first = vi.fn(),
    second = vi.fn(),
    last = vi.fn()
  renderer.schedule('A', 'flowchart TD', 'light', first)
  await vi.advanceTimersByTimeAsync(300)
  expect(engine.render).toHaveBeenCalledTimes(1)
  renderer.schedule('B', 'flowchart LR', 'light', second)
  await vi.advanceTimersByTimeAsync(300)
  renderer.schedule('A', 'flowchart TD', 'dark', last)
  await vi.advanceTimersByTimeAsync(300)
  finish({ svg })
  await vi.advanceTimersByTimeAsync(0)
  expect(first).not.toHaveBeenCalled()
  expect(second).not.toHaveBeenCalled()
  expect(last).toHaveBeenCalledWith(expect.objectContaining({ kind: 'ok' }))
  expect(engine.render).toHaveBeenCalledTimes(2)
})
