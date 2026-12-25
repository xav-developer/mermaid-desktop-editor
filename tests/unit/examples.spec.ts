// @vitest-environment jsdom
import { readFileSync, readdirSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { categories, examples, filterExamples } from '@renderer/examples'
import { createExamplePreview } from '@renderer/mermaid/examplePreview'
import type { RenderOutcome } from '@shared/render'
import { getDiagramInfo } from '@shared/mermaidTypes'

const run = vi.hoisted(() => vi.fn<() => Promise<RenderOutcome>>())
vi.mock('@renderer/api', () => ({ getApi: () => ({ render: { run } }) }))

it('каталог содержит все встроенные исходники, подписи и категории', () => {
  const dir = 'tests/fixtures/diagrams/'
  expect(examples.map((item) => item.fixture).sort()).toEqual(
    readdirSync(dir)
      .filter((f) => f.endsWith('.mmd'))
      .sort()
  )
  expect(examples.slice(0, 2).map((item) => item.keyword)).toEqual(['flowchart', 'sequenceDiagram'])
  expect(examples.at(-1)?.keyword).toBe('info')
  for (const item of examples) {
    expect(item.source).toBe(readFileSync(dir + item.fixture, 'utf8'))
    expect(item.keyword).toMatch(/^[\w-]+$/)
    expect(categories).toContain(item.category)
    expect(item.label.en).not.toBe(getDiagramInfo(item.id)?.syntax)
    for (const locale of ['ru', 'en'] as const) {
      expect(item.label[locale].trim()).not.toBe('')
      expect(item.description[locale].trim()).not.toBe('')
      expect(filterExamples(item.label[locale], '')).toContain(item)
    }
  }
})

it('поиск учитывает фактический синтаксис, конфигурацию, матрицу и категорию', () => {
  for (const query of ['c4dynamic', 'C4Context', ' C4.MMD ']) {
    expect(filterExamples(query, 'galleryDevelopment').map((item) => item.keyword)).toEqual(['C4Dynamic'])
  }
  expect(filterExamples('ПОСЛЕДОВАТЕЛЬНОСТИ', 'galleryData')).toEqual([])
  expect(filterExamples('pie.mmd', 'galleryData')[0]?.keyword).toBe('pie')
  expect(filterExamples('  ', '')).toEqual(examples)
})

const a = { code: 'A', theme: 'light', language: 'ru' } as const
const svg = (name: string): RenderOutcome => ({
  kind: 'ok',
  svg: `<svg id="${name}"/>`,
  diagramType: null,
  width: 1,
  height: 1,
  ms: 1
})
const error = { kind: 'error', message: 'Ошибка' } as const
function hold() {
  let release!: (outcome: RenderOutcome) => void
  run.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve
      })
  )
  return (outcome: RenderOutcome) => release(outcome)
}
beforeEach(() => {
  vi.useFakeTimers()
  run.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
})

it('во время A остаётся один последний выбор, его задержка отсчитывается от последней смены', async () => {
  const preview = createExamplePreview(),
    publish = vi.fn()
  const finish = hold()
  run.mockResolvedValue(svg('C'))
  preview.request(a, publish)
  await vi.advanceTimersByTimeAsync(150)
  preview.request({ ...a, code: 'B' }, publish)
  await vi.advanceTimersByTimeAsync(160)
  const latest = { code: 'C', theme: 'dark', language: 'en' } as const
  preview.request(latest, publish)
  finish(svg('A'))
  await vi.advanceTimersByTimeAsync(149)
  expect(publish).not.toHaveBeenCalled()
  expect(run).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(run).toHaveBeenCalledTimes(2)
  expect(run).toHaveBeenLastCalledWith({ ...latest, kind: 'export' })
  expect(publish.mock.calls).toEqual([[svg('C')]])
})

it.each([svg('old'), error])('открытие того же примера не принимает старый ответ $kind', async (stale) => {
  const preview = createExamplePreview(),
    publish = vi.fn()
  const finishOld = hold(),
    finishNew = hold()
  preview.request(a, publish)
  await vi.advanceTimersByTimeAsync(150)
  preview.clear()
  preview.request(a, publish)
  await vi.advanceTimersByTimeAsync(150)
  expect(run).toHaveBeenCalledTimes(1)
  finishOld(stale)
  await vi.advanceTimersByTimeAsync(0)
  expect(run).toHaveBeenCalledTimes(2)
  expect(publish).not.toHaveBeenCalled()
  finishNew(svg('new'))
  await vi.advanceTimersByTimeAsync(0)
  expect(publish.mock.calls).toEqual([[svg('new')]])
})

it('ошибки и пустой ответ не блокируют повтор, закрытие снимает таймер', async () => {
  const preview = createExamplePreview(),
    publish = vi.fn()
  run
    .mockResolvedValueOnce({ kind: 'timeout' })
    .mockResolvedValueOnce({ kind: 'empty' })
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(svg('ok'))
  for (const kind of ['timeout', 'empty', 'error', 'ok']) {
    preview.request(a, publish)
    await vi.advanceTimersByTimeAsync(150)
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ kind }))
  }
  preview.request(a, publish)
  preview.clear()
  await vi.advanceTimersByTimeAsync(300)
  expect(run).toHaveBeenCalledTimes(4)
})
