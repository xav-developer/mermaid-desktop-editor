import { promises as fs } from 'node:fs'
import { mkdtemp, mkdir, realpath, rm, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { DirectoryExplorer } from '../../src/main/services/DirectoryExplorer'

let dir = ''
let explorer: DirectoryExplorer | undefined
afterEach(async () => {
  await explorer?.dispose()
  vi.useRealTimers()
  vi.restoreAllMocks()
  if (dir) await rm(dir, { recursive: true, force: true })
})

it.each(['resolve', 'reject'] as const)(
  'timeout realpath: поздний %s не запускает дальнейший IO и commit',
  async (completion) => {
    const { a } = await setup()
    const persist = vi.fn(async () => {})
    explorer = new DirectoryExplorer({ rootPaths: [], visible: false, width: 240 }, () => {}, persist)
    await explorer.ready
    let resolve!: (value: string) => void
    let reject!: (reason: Error) => void
    const pending = new Promise<string>((yes, no) => {
      resolve = yes
      reject = no
    })
    vi.spyOn(fs, 'realpath').mockImplementation(() => pending as ReturnType<typeof fs.realpath>)
    const opendir = vi.spyOn(fs, 'opendir')
    const stat = vi.spyOn(fs, 'stat')
    vi.useFakeTimers()
    const result = explorer.choose(a)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(await result).toMatchObject({ ok: false, error: 'unavailable' })
    if (completion === 'resolve') resolve(a)
    else reject(new Error('late'))
    await vi.advanceTimersByTimeAsync(0)
    expect(opendir).not.toHaveBeenCalled()
    expect(stat).not.toHaveBeenCalled()
    expect(explorer.snapshot().roots).toEqual([])
    expect(persist).not.toHaveBeenCalled()
  }
)

it('timeout stat: поздний результат не сохраняет root', async () => {
  const { a } = await setup()
  const actual = await fs.stat(a)
  const persist = vi.fn(async () => {})
  explorer = new DirectoryExplorer({ rootPaths: [], visible: false, width: 240 }, () => {}, persist)
  await explorer.ready
  let resolve!: (value: typeof actual) => void
  vi.spyOn(fs, 'stat').mockImplementation(
    () => new Promise((yes) => (resolve = yes)) as ReturnType<typeof fs.stat>
  )
  vi.useFakeTimers()
  const result = explorer.choose(a)
  await vi.waitFor(() => expect(resolve).toBeTypeOf('function'))
  await vi.advanceTimersByTimeAsync(15_000)
  expect(await result).toMatchObject({ ok: false, error: 'unavailable' })
  resolve(actual)
  await vi.advanceTimersByTimeAsync(0)
  expect(explorer.snapshot().roots).toEqual([])
  expect(persist).not.toHaveBeenCalled()
})

it('timeout opendir: поздняя ошибка close не запускает stat или commit', async () => {
  const { a } = await setup()
  const persist = vi.fn(async () => {})
  explorer = new DirectoryExplorer({ rootPaths: [], visible: false, width: 240 }, () => {}, persist)
  await explorer.ready
  let release!: (handle: Awaited<ReturnType<typeof fs.opendir>>) => void
  const close = vi.fn(async () => {
    throw new Error('late close')
  })
  vi.spyOn(fs, 'opendir').mockImplementation(
    () => new Promise((resolve) => (release = resolve)) as ReturnType<typeof fs.opendir>
  )
  const stat = vi.spyOn(fs, 'stat')
  vi.useFakeTimers()
  const result = explorer.choose(a)
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  await vi.advanceTimersByTimeAsync(15_000)
  expect(await result).toMatchObject({ ok: false, error: 'unavailable' })
  release({ close } as unknown as Awaited<ReturnType<typeof fs.opendir>>)
  await vi.advanceTimersByTimeAsync(0)
  expect(close).toHaveBeenCalledOnce()
  expect(stat).not.toHaveBeenCalled()
  expect(explorer.snapshot().roots).toEqual([])
  expect(persist).not.toHaveBeenCalled()
})

it('закрытие owner после validation отменяет ожидающий commit, но не уже начатый', async () => {
  const { a, b } = await setup()
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  const persist = vi.fn(async () => gate)
  explorer = new DirectoryExplorer({ rootPaths: [], visible: false, width: 240 }, () => {}, persist)
  const first = explorer.choose(a)
  await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(1))
  let alive = true
  const canMutate = vi.fn(() => alive)
  const second = explorer.choose(b, canMutate)
  await vi.waitFor(() => expect(canMutate).toHaveBeenCalledTimes(4))
  alive = false
  release()
  expect(await first).toMatchObject({ ok: true })
  expect(await second).toMatchObject({ ok: false, canceled: true })
  expect(explorer.snapshot().roots.map((root) => root.path)).toEqual([a])
  expect(persist).toHaveBeenCalledTimes(1)
})

it('dispose не запускает ожидающий commit после уже начатого persistence', async () => {
  const { a, b } = await setup()
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  const persist = vi.fn(async () => gate)
  explorer = new DirectoryExplorer({ rootPaths: [], visible: false, width: 240 }, () => {}, persist)
  const first = explorer.choose(a)
  await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(1))
  const canMutate = vi.fn(() => true)
  const second = explorer.choose(b, canMutate)
  await vi.waitFor(() => expect(canMutate).toHaveBeenCalledTimes(4))
  await explorer.dispose()
  release()
  expect(await first).toMatchObject({ ok: false, canceled: true })
  expect(await second).toMatchObject({ ok: false, canceled: true })
  expect(explorer.snapshot().roots.map((root) => root.path)).toEqual([a])
  expect(persist).toHaveBeenCalledTimes(1)
})

async function setup() {
  dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'explorer-race-')))
  const a = path.join(dir, 'a')
  const b = path.join(dir, 'b')
  await mkdir(a)
  await mkdir(b)
  return { a, b }
}

function block(target: string) {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const original = fs.realpath
  const spy = vi.spyOn(fs, 'realpath').mockImplementation(async (...args) => {
    if (args[0] === target) await gate
    return original(...args)
  })
  return { release, spy }
}

it('медленная проверка добавления не блокирует другие изменения и persistence', async () => {
  const { a, b } = await setup()
  const persist = vi.fn(async () => {})
  explorer = new DirectoryExplorer({ rootPaths: [], visible: false, width: 240 }, () => {}, persist)
  const gate = block(a)
  try {
    const slow = explorer.choose(a)
    const fast = await explorer.choose(b)
    expect(fast.ok).toBe(true)
    if (!fast.ok) throw new Error('не удалось добавить root')
    await explorer.preferences({ width: 300 })
    await explorer.removeRoot(fast.rootId)
    gate.release()
    expect(await slow).toMatchObject({ ok: true })
    expect(explorer.snapshot()).toMatchObject({ width: 300, roots: [{ path: a }] })
    expect(persist).toHaveBeenLastCalledWith({ rootPaths: [a], visible: true })
  } finally {
    gate.release()
  }
})

it('конкурентные aliases добавляют один root', async () => {
  const { a } = await setup()
  const alias = path.join(dir, 'alias')
  await symlink(a, alias, 'dir')
  explorer = new DirectoryExplorer(
    { rootPaths: [], visible: true, width: 240 },
    () => {},
    async () => {}
  )
  const results = await Promise.all([explorer.choose(a), explorer.choose(alias)])
  expect(results[0]).toMatchObject({ ok: true })
  expect(results[1]).toMatchObject({ ok: true, rootId: results[0]!.ok && results[0]!.rootId })
  expect(explorer.snapshot().roots).toHaveLength(1)
})

it('поздний retry не восстанавливает удалённый и повторно добавленный root', async () => {
  const { a } = await setup()
  explorer = new DirectoryExplorer(
    { rootPaths: [a], visible: true, width: 240 },
    () => {},
    async () => {}
  )
  await explorer.ready
  const id = explorer.snapshot().roots[0]!.id
  const gate = block(a)
  try {
    const retry = explorer.retry(id)
    await explorer.removeRoot(id)
    gate.spy.mockRestore()
    const added = await explorer.choose(a)
    gate.release()
    expect(await retry).toMatchObject({ ok: false, canceled: true })
    expect(added.ok && added.rootId).not.toBe(id)
    expect(explorer.snapshot().roots).toHaveLength(1)
  } finally {
    gate.release()
  }
})

it('ошибка persistence не откатывает состояние и очередь продолжает работу', async () => {
  const { a, b } = await setup()
  const persist = vi.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined)
  explorer = new DirectoryExplorer({ rootPaths: [], visible: false, width: 240 }, () => {}, persist)
  expect(await explorer.choose(a)).toMatchObject({ ok: false, error: 'unavailable' })
  expect(await explorer.choose(b)).toMatchObject({ ok: true })
  expect(explorer.snapshot().roots.map((root) => root.path)).toEqual([a, b])
  expect(persist).toHaveBeenLastCalledWith({ rootPaths: [a, b], visible: true })
})

it('новый retry побеждает позднюю ошибку restore и сохраняет порядок', async () => {
  const { a, b } = await setup()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const original = fs.realpath
  let first = true
  vi.spyOn(fs, 'realpath').mockImplementation(async (...args) => {
    if (args[0] === a && first) {
      first = false
      await gate
      throw new Error('поздняя ошибка')
    }
    return original(...args)
  })
  explorer = new DirectoryExplorer(
    { rootPaths: [a, b], visible: true, width: 240 },
    () => {},
    async () => {}
  )
  try {
    const id = explorer.snapshot().roots[0]!.id
    expect(await explorer.retry(id)).toMatchObject({ ok: true, rootId: id })
    release()
    await explorer.ready
    expect(explorer.snapshot().roots).toEqual([{ id, path: a }, expect.objectContaining({ path: b })])
  } finally {
    release()
  }
})

it('dispose отменяет результат ожидающей проверки retry', async () => {
  const { a } = await setup()
  explorer = new DirectoryExplorer(
    { rootPaths: [a], visible: true, width: 240 },
    () => {},
    async () => {}
  )
  await explorer.ready
  const gate = block(a)
  try {
    const retry = explorer.retry(explorer.snapshot().roots[0]!.id)
    await explorer.dispose()
    gate.release()
    expect(await retry).toMatchObject({ ok: false, canceled: true })
  } finally {
    gate.release()
  }
})
