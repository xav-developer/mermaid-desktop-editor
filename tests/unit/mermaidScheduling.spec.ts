// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RenderOutcome } from '@shared/render'
const engine = vi.hoisted(() => ({ run: vi.fn(), cancel: vi.fn(async () => undefined) }))
vi.mock('@renderer/api', () => ({ getApi: () => ({ render: engine }) }))
import { MermaidRenderer } from '@renderer/mermaid/MermaidRenderer'
import { fitScale } from '@renderer/components/previewScale'
const sources = ['A', 'B', 'C'].map((docId) => ({ docId, code: `flowchart TD\n ${docId}-->End` }))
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
  const publish = vi.fn()
  const renderer = new MermaidRenderer(publish)
  engine.run.mockResolvedValue(outcome)
  for (const id of ['A', 'B', 'A']) renderer.sync(sources, id, 'light', false)
  expect(publish.mock.calls).toEqual(['A', 'B', 'A'].map((id) => [id, { kind: 'rendering' }]))
  publish.mockClear()
  await vi.advanceTimersByTimeAsync(300)
  expect(publish.mock.calls).toEqual([['A', outcome]])
  expect(engine.run).toHaveBeenCalledTimes(1)
  expect(engine.run).toHaveBeenCalledWith(expect.objectContaining({ code: sources[0]!.code }))
})

it('A-B-A при inflight render отменяет host jobs и не принимает старые результаты', async () => {
  const publish = vi.fn()
  const renderer = new MermaidRenderer(publish)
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
  renderer.sync(sources, 'A', 'light', false)
  await vi.advanceTimersByTimeAsync(300)
  renderer.sync(sources, 'B', 'light', false)
  await vi.advanceTimersByTimeAsync(300)
  expect(engine.run).toHaveBeenCalledTimes(1)
  finishA(outcome)
  await vi.advanceTimersByTimeAsync(0)
  expect(engine.run).toHaveBeenCalledTimes(2)
  renderer.sync(sources, 'A', 'dark', false)
  await vi.advanceTimersByTimeAsync(300)
  finishB(outcome)
  await vi.advanceTimersByTimeAsync(0)
  expect(publish.mock.calls.filter(([, result]) => result.kind !== 'rendering')).toEqual([['A', outcome]])
  // Отмена нужна для двух начатых задач. Перед самой первой нечего отменять.
  expect(engine.cancel).toHaveBeenCalledTimes(2)
  expect(engine.run).toHaveBeenCalledTimes(3)
  expect(engine.run).toHaveBeenLastCalledWith(
    expect.objectContaining({ code: sources[0]!.code, theme: 'dark' })
  )
})

it('холст: смена выбора не отменяет соседей, после тайм-аута очередь продолжается', async () => {
  const publish = vi.fn()
  const renderer = new MermaidRenderer(publish)
  engine.run
    .mockResolvedValueOnce(outcome)
    .mockResolvedValueOnce({ kind: 'timeout' })
    .mockResolvedValue(outcome)
  for (const id of ['A', 'B', 'A']) renderer.sync(sources, id, 'light', true)
  publish.mockClear()
  await vi.advanceTimersByTimeAsync(0)
  expect(publish.mock.calls).toEqual([
    ['A', outcome],
    ['B', { kind: 'timeout' }],
    ['C', outcome]
  ])
  renderer.sync([...sources].reverse(), 'A', 'light', true)
  expect(engine.run).toHaveBeenCalledTimes(3)
  renderer.sync(sources, 'B', 'light', true)
  await vi.advanceTimersByTimeAsync(0)
  expect(engine.run).toHaveBeenCalledTimes(4)
  expect(renderer.cacheSize).toBe(3)
  expect(engine.cancel).not.toHaveBeenCalled()
})

it('холст: объединяет правки, старый SVG сразу недоступен для экспорта', async () => {
  const renderer = new MermaidRenderer(vi.fn())
  engine.run.mockResolvedValue(outcome)
  renderer.sync(sources, 'B', 'light', true)
  expect(engine.run).toHaveBeenCalledWith(expect.objectContaining({ code: sources[1]!.code }))
  await vi.advanceTimersByTimeAsync(0)
  for (const code of ['first', 'second']) {
    renderer.sync([{ docId: 'A', code }, ...sources.slice(1)], 'B', 'light', true)
    expect(renderer.isCurrent('A', code, 'light')).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
  }
  expect(engine.run).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(100)
  expect(engine.run).toHaveBeenCalledTimes(4)
  expect(renderer.isCurrent('A', 'second', 'light')).toBe(true)
  renderer.sync(sources, 'B', 'dark', true)
  expect(renderer.isCurrent('B', sources[1]!.code, 'light')).toBe(false)
  expect(renderer.isCurrent('B', sources[1]!.code, 'dark')).toBe(false)
  await vi.advanceTimersByTimeAsync(300)
  expect(renderer.isCurrent('B', sources[1]!.code, 'dark')).toBe(true)
})

it('выход из холста, закрытие и размонтирование отбрасывают поздние ответы, включая empty', async () => {
  const publish = vi.fn()
  const renderer = new MermaidRenderer(publish)
  engine.run.mockResolvedValueOnce({ kind: 'empty' }).mockResolvedValue(outcome)
  renderer.sync(sources, 'B', 'light', true)
  renderer.sync(sources, 'A', 'light', false)
  publish.mockClear()
  await vi.advanceTimersByTimeAsync(0)
  expect(publish.mock.calls).toEqual([['A', outcome]])
  renderer.sync(sources, 'B', 'light', true)
  renderer.sync(sources.slice(2), 'C', 'light', true)
  publish.mockClear()
  await vi.advanceTimersByTimeAsync(0)
  expect(publish.mock.calls).toEqual([['C', outcome]])
  renderer.sync(sources, 'B', 'light', true)
  renderer.cancel()
  publish.mockClear()
  await vi.advanceTimersByTimeAsync(300)
  expect(publish).not.toHaveBeenCalled()
  expect(renderer.cacheSize).toBe(0)
})

it.each(['ok', 'empty'])('замена исходника при позднем %s той же вкладки', async (kind) => {
  const publish = vi.fn()
  const renderer = new MermaidRenderer(publish)
  let finish!: (result: RenderOutcome) => void
  const updated = { ...outcome, svg: '<svg><text>new</text></svg>' }
  engine.run
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    .mockResolvedValue(updated)
  renderer.sync([{ docId: 'A', code: 'old' }], 'A', 'light', true)
  renderer.sync([{ docId: 'A', code: 'new' }], 'A', 'light', true)
  publish.mockClear()
  await vi.advanceTimersByTimeAsync(300)
  expect(engine.run).toHaveBeenCalledTimes(1)
  finish(kind === 'empty' ? { kind: 'empty' } : outcome)
  await vi.advanceTimersByTimeAsync(0)
  expect(engine.run).toHaveBeenCalledTimes(2)
  expect(publish.mock.calls).toEqual([['A', updated]])
  expect(renderer.isCurrent('A', 'new', 'light')).toBe(true)
})

it('50 схем без накопления debounce, Fit охватывает весь ряд даже ниже 10%', async () => {
  const renderer = new MermaidRenderer(vi.fn())
  engine.run.mockResolvedValue(outcome)
  renderer.sync(
    Array.from({ length: 50 }, (_, i) => ({ docId: String(i), code: 'flowchart TD' })),
    '0',
    'light',
    true
  )
  await vi.advanceTimersByTimeAsync(0)
  expect(renderer.cacheSize).toBe(50)
  renderer.sync([], null, 'light', true)
  expect(renderer.cacheSize).toBe(0)
  const viewport = { clientWidth: 1032, clientHeight: 500 }
  const size = { width: 20000, height: 400 }
  expect(fitScale(viewport, size, true)).toBe(0.05)
  expect(fitScale(viewport, size, false)).toBe(0.1)
})
