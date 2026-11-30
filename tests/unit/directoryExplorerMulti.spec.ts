import { promises as fs } from 'node:fs'
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { FSWatcher } from 'chokidar'
import { DirectoryExplorer } from '../../src/main/services/DirectoryExplorer'
import { normalizeSettings } from '../../src/shared/settings'
import { EXPLORER_MAX_WATCHERS } from '../../src/shared/explorer'

let directory = ''
let explorer: DirectoryExplorer | undefined

afterEach(async () => {
  await explorer?.dispose()
  explorer = undefined
  if (directory) await rm(directory, { recursive: true, force: true })
  vi.restoreAllMocks()
})

it('медленное восстановление одного root не блокирует чтение и удаление другого', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'multi-explorer-')))
  const slow = path.join(directory, 'slow')
  const fast = path.join(directory, 'fast')
  await mkdir(slow)
  await mkdir(fast)
  await writeFile(path.join(fast, 'ready.mmd'), '')
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const original = fs.realpath
  vi.spyOn(fs, 'realpath').mockImplementation(async (...args) => {
    if (args[0] === slow) await gate
    return original(...args)
  })
  const publish = vi.fn()
  explorer = new DirectoryExplorer(
    { rootPaths: [slow, fast], visible: true, width: 240 },
    publish,
    async () => {}
  )
  try {
    await vi.waitFor(() => expect(explorer!.snapshot().roots[1]?.error).toBeUndefined())
    const [pending, available] = explorer.snapshot().roots
    expect(pending?.error).toBe('busy')
    const request = { rootId: available!.id, relativePath: '' }
    explorer.setDisplayed([request])
    expect(await explorer.read(request)).toMatchObject({ ok: true, entries: [{ name: 'ready.mmd' }] })
    await explorer.removeRoot(pending!.id)
    release()
    await explorer.ready
    expect(explorer.snapshot().roots.map((root) => root.path)).toEqual([fast])
    expect(publish).toHaveBeenCalled()
  } finally {
    release()
  }
})

it('сохраняет независимые roots, дедуплицирует и удаляет только выбранный root', async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'multi-explorer-'))
  const a = path.join(directory, 'a')
  const b = path.join(directory, 'b')
  await mkdir(a)
  await mkdir(b)
  await writeFile(path.join(a, 'a.mmd'), 'a')
  await writeFile(path.join(b, 'b.mmd'), 'b')
  const persist = vi.fn(async () => undefined)
  explorer = new DirectoryExplorer({ rootPaths: [], visible: false, width: 240 }, () => {}, persist)
  const first = await explorer.choose(a)
  const second = await explorer.choose(b)
  expect(first.ok && second.ok).toBe(true)
  if (!first.ok || !second.ok) throw new Error('roots unavailable')
  expect(await explorer.choose(a)).toMatchObject({ ok: true, rootId: first.rootId })
  const requests = [first.rootId, second.rootId].map((rootId) => ({ rootId, relativePath: '' }))
  explorer.setDisplayed(requests)
  expect(await explorer.read(requests[0]!)).toMatchObject({ ok: true, entries: [{ name: 'a.mmd' }] })
  expect(await explorer.read(requests[1]!)).toMatchObject({ ok: true, entries: [{ name: 'b.mmd' }] })
  await explorer.removeRoot(first.rootId)
  expect(await explorer.read(requests[0]!)).toMatchObject({ ok: false, error: 'canceled' })
  expect(await explorer.read(requests[1]!)).toMatchObject({ ok: true, entries: [{ name: 'b.mmd' }] })
  expect(explorer.snapshot().roots.map((root) => root.id)).toEqual([second.rootId])
  expect(persist).toHaveBeenLastCalledWith({ rootPaths: [await realpath(b)] })
})

it('реальные watchers обоих roots работают независимо после удаления одного', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'multi-explorer-')))
  const a = path.join(directory, 'a')
  const b = path.join(directory, 'b')
  await mkdir(a)
  await mkdir(b)
  const publish = vi.fn()
  explorer = new DirectoryExplorer({ rootPaths: [a, b], visible: true, width: 240 }, publish, async () => {})
  await explorer.ready
  const [first, second] = explorer.snapshot().roots
  const requests = [first!, second!].map((root) => ({ rootId: root.id, relativePath: '' }))
  explorer.setDisplayed(requests)
  await Promise.all(requests.map((request) => explorer!.read(request)))
  publish.mockClear()
  await Promise.all([writeFile(path.join(a, 'a.mmd'), ''), writeFile(path.join(b, 'b.mmd'), '')])
  await expect.poll(() => new Set(publish.mock.calls.map(([event]) => event.rootId)).size).toBe(2)
  const closes = vi.spyOn(FSWatcher.prototype, 'close')
  await explorer.removeRoot(first!.id)
  expect(closes).toHaveBeenCalledTimes(1)
  publish.mockClear()
  await writeFile(path.join(b, 'later.mmd'), '')
  await expect.poll(() => publish.mock.calls.some(([event]) => event.rootId === second!.id)).toBe(true)
  expect(await explorer.read(requests[1]!)).toMatchObject({
    ok: true,
    entries: expect.arrayContaining([expect.objectContaining({ name: 'later.mmd' })])
  })
})

it('два корня с одинаковым именем и одинаковыми относительными путями читаются независимо', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'multi-explorer-')))
  const one = path.join(directory, 'one', 'docs')
  const two = path.join(directory, 'two', 'docs')
  await mkdir(one, { recursive: true })
  await mkdir(two, { recursive: true })
  await writeFile(path.join(one, 'same.mmd'), 'one')
  await writeFile(path.join(two, 'same.mmd'), 'two')
  const persist = vi.fn(async () => undefined)
  explorer = new DirectoryExplorer({ rootPaths: [one, two], visible: true, width: 240 }, () => {}, persist)
  await explorer.ready
  const snapshot = explorer.snapshot()
  const [first, second] = snapshot.roots
  expect(snapshot.roots).toHaveLength(2)
  expect(first!.id).not.toBe(second!.id)
  expect(path.basename(first!.path)).toBe('docs')
  expect(path.basename(second!.path)).toBe('docs')
  expect(first!.path).not.toBe(second!.path)
  const requests = [
    { rootId: first!.id, relativePath: '' },
    { rootId: second!.id, relativePath: '' }
  ]
  explorer.setDisplayed(requests)
  const [listingOne, listingTwo] = await Promise.all(requests.map((request) => explorer!.read(request)))
  expect(listingOne).toMatchObject({
    ok: true,
    entries: [{ name: 'same.mmd', relativePath: 'same.mmd', path: path.join(one, 'same.mmd') }]
  })
  expect(listingTwo).toMatchObject({
    ok: true,
    entries: [{ name: 'same.mmd', relativePath: 'same.mmd', path: path.join(two, 'same.mmd') }]
  })
  expect(await explorer.removeRoot(first!.id)).toMatchObject({ ok: true })
  expect(explorer.snapshot().roots.map((root) => root.id)).toEqual([second!.id])
  expect(await explorer.read(requests[1]!)).toMatchObject({
    ok: true,
    entries: [{ path: path.join(two, 'same.mmd') }]
  })
  expect(persist).toHaveBeenLastCalledWith({ rootPaths: [await realpath(two)] })
})

it('удаляет недоступный корень, сохраняя остальные и актуальный persist', async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'multi-explorer-'))
  const present = path.join(directory, 'present')
  const absent = path.join(directory, 'absent')
  await mkdir(present)
  const persist = vi.fn(async () => undefined)
  explorer = new DirectoryExplorer(
    { rootPaths: [absent, present], visible: true, width: 240 },
    () => {},
    persist
  )
  await explorer.ready
  const [missing, available] = explorer.snapshot().roots
  expect(missing).toMatchObject({ path: absent, error: 'unavailable' })
  expect(await explorer.removeRoot(missing!.id)).toMatchObject({
    ok: true,
    state: { roots: [{ id: available!.id }] }
  })
  expect(explorer.snapshot().roots.map((root) => root.path)).toEqual([await realpath(present)])
  expect(persist).toHaveBeenLastCalledWith({ rootPaths: [await realpath(present)] })
})

it('ошибка publish при восстановлении не даёт unhandled rejection и не ломает состояние', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'multi-explorer-')))
  await writeFile(path.join(directory, 'a.mmd'), 'a')
  const unhandled = vi.fn()
  process.on('unhandledRejection', unhandled)
  try {
    explorer = new DirectoryExplorer(
      { rootPaths: [directory], visible: true, width: 240 },
      () => {
        throw new Error('window closed')
      },
      async () => {}
    )
    await explorer.ready.catch(() => undefined)
    // Дать event loop возможность сообщить об unhandled rejection.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(unhandled).not.toHaveBeenCalled()
    const root = explorer.snapshot().roots[0]!
    expect(root).toMatchObject({ path: directory })
    expect(root.error).toBeUndefined()
    const request = { rootId: root.id, relativePath: '' }
    explorer.setDisplayed([request])
    expect(await explorer.read(request)).toMatchObject({ ok: true, entries: [{ name: 'a.mmd' }] })
  } finally {
    process.off('unhandledRejection', unhandled)
  }
})

it('восстанавливает недоступный root и повторяет загрузку без потери порядка', async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'multi-explorer-'))
  const absent = path.join(directory, 'absent')
  explorer = new DirectoryExplorer(
    { rootPaths: [absent, directory], visible: true, width: 240 },
    () => {},
    async () => {}
  )
  await explorer.ready
  const initial = explorer.snapshot()
  expect(initial.roots[0]).toMatchObject({ path: absent, error: 'unavailable' })
  await mkdir(absent)
  expect(await explorer.retry(initial.roots[0]!.id)).toMatchObject({ ok: true, rootId: initial.roots[0]!.id })
  expect(explorer.snapshot().roots.map((root) => root.path)).toEqual([
    await realpath(absent),
    await realpath(directory)
  ])
})

it('retry недоступного alias возвращает canonical path', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'multi-explorer-')))
  const alias = path.join(directory, 'alias')
  const target = path.join(directory, 'docs')
  await mkdir(target)
  explorer = new DirectoryExplorer(
    { rootPaths: [alias], visible: true, width: 240 },
    () => {},
    async () => {}
  )
  await explorer.ready
  const rootId = explorer.snapshot().roots[0]!.id
  expect(explorer.snapshot().roots[0]).toMatchObject({ path: alias, error: 'unavailable' })
  await symlink(target, alias, 'dir')
  expect(await explorer.retry(rootId)).toMatchObject({
    ok: true,
    state: { roots: [{ id: rootId, path: target }] }
  })
})

it.each([false, true])(
  'retry collision: удаление до завершения validation=%s',
  async (removeBeforeCommit) => {
    directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'multi-explorer-')))
    const target = path.join(directory, 'target')
    const alias = path.join(directory, 'alias')
    await mkdir(target)
    explorer = new DirectoryExplorer(
      { rootPaths: [target, alias], visible: true, width: 240 },
      () => {},
      async () => {}
    )
    await explorer.ready
    const [a, b] = explorer.snapshot().roots
    expect(b?.error).toBe('unavailable')
    await symlink(target, alias, 'dir')
    let entered!: () => void
    let release!: () => void
    const started = new Promise<void>((resolve) => (entered = resolve))
    const gate = new Promise<void>((resolve) => (release = resolve))
    const original = fs.realpath
    vi.spyOn(fs, 'realpath').mockImplementation(async (...args) => {
      if (args[0] === alias) {
        entered()
        await gate
      }
      return original(...args)
    })
    const retry = explorer.retry(b!.id)
    try {
      await started
      if (removeBeforeCommit) expect(await explorer.removeRoot(b!.id)).toMatchObject({ ok: true })
      release()
      const result = await retry
      expect(result).toMatchObject(
        removeBeforeCommit ? { ok: false, canceled: true } : { ok: true, rootId: a!.id }
      )
      expect(explorer.snapshot().roots.map((root) => root.id)).toEqual([a!.id])
    } finally {
      release()
      await retry
    }
  }
)

it('мигрирует legacy rootPath только при отсутствии массива rootPaths', () => {
  expect(normalizeSettings({ explorer: { rootPath: '/old' } }).explorer.rootPaths).toEqual(['/old'])
  expect(normalizeSettings({ explorer: { rootPaths: [], rootPath: '/old' } }).explorer.rootPaths).toEqual([])
  expect(
    normalizeSettings({ explorer: { rootPaths: ['/new', '', 2], rootPath: '/old' } }).explorer.rootPaths
  ).toEqual(['/new'])
})

it('атомарно проверяет subscriptions и применяет общий лимит к уникальным парам', async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'multi-explorer-'))
  explorer = new DirectoryExplorer(
    { rootPaths: [directory], visible: true, width: 240 },
    () => {},
    async () => {}
  )
  await explorer.ready
  const rootId = explorer.snapshot().roots[0]!.id
  const request = { rootId, relativePath: '' }
  explorer.setDisplayed(Array.from({ length: EXPLORER_MAX_WATCHERS + 1 }, () => request))
  explorer.setDisplayed([
    ...Array.from({ length: EXPLORER_MAX_WATCHERS }, (_, n) => ({ rootId, relativePath: `d${n}` })),
    request
  ])
  expect(await explorer.read({ rootId, relativePath: `d${EXPLORER_MAX_WATCHERS - 1}` })).toMatchObject({
    ok: false,
    error: 'limit'
  })
  expect(() => explorer!.setDisplayed([request, { rootId, relativePath: '../escape' }])).toThrow()
  expect(await explorer.read(request)).toMatchObject({ ok: true })
})

it('при переполнении сохраняет подписки восстановленных roots и освобождает место после нового snapshot', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'multi-explorer-')))
  const a = path.join(directory, 'a')
  const b = path.join(directory, 'b')
  await mkdir(a)
  await mkdir(b)
  const publish = vi.fn()
  explorer = new DirectoryExplorer({ rootPaths: [a, b], visible: true, width: 240 }, publish, async () => {})
  await explorer.ready
  const rootA = explorer.snapshot().roots[0]!
  const rootB = explorer.snapshot().roots[1]!
  const first = { rootId: rootA.id, relativePath: '' }
  const second = { rootId: rootB.id, relativePath: '' }
  explorer.setDisplayed([first])
  expect(await explorer.read(first)).toMatchObject({ ok: true })
  const fillers = Array.from({ length: EXPLORER_MAX_WATCHERS - 1 }, (_, n) => ({
    rootId: rootB.id,
    relativePath: `d${n}`
  }))
  explorer.setDisplayed([...fillers, second, first])
  expect(await explorer.read(second)).toMatchObject({ ok: false, error: 'limit' })
  await writeFile(path.join(a, 'new.mmd'), 'a')
  await vi.waitFor(() => expect(publish).toHaveBeenCalledWith(expect.objectContaining(first)), {
    timeout: 5000
  })
  expect(await explorer.read(first)).toMatchObject({ ok: true })
  explorer.setDisplayed([first, second])
  expect(await explorer.read(second)).toMatchObject({ ok: true })
})

it('восстанавливает больше roots, чем доступно watcher, и сообщает limit для лишнего root', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'multi-explorer-')))
  const paths = [
    directory,
    ...Array.from({ length: EXPLORER_MAX_WATCHERS }, (_, n) => path.join(directory, `root${n}`))
  ]
  await Promise.all(paths.slice(1).map((target) => mkdir(target)))
  explorer = new DirectoryExplorer(
    { rootPaths: paths, visible: true, width: 240 },
    () => {},
    async () => {}
  )
  await explorer.ready
  const requests = explorer.snapshot().roots.map(({ id }) => ({ rootId: id, relativePath: '' }))
  expect(requests).toHaveLength(EXPLORER_MAX_WATCHERS + 1)
  explorer.setDisplayed(requests)
  expect(await explorer.read(requests[0]!)).toMatchObject({ ok: true })
  expect(await explorer.read(requests.at(-1)!)).toMatchObject({ ok: false, error: 'limit' })
})

it('недоступные восстановленные roots не занимают слоты watcher', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'multi-explorer-')))
  const paths = [
    ...Array.from({ length: EXPLORER_MAX_WATCHERS }, (_, n) => path.join(directory, `missing${n}`)),
    directory
  ]
  explorer = new DirectoryExplorer(
    { rootPaths: paths, visible: true, width: 240 },
    () => {},
    async () => {}
  )
  await explorer.ready
  const requests = explorer.snapshot().roots.map(({ id }) => ({ rootId: id, relativePath: '' }))
  explorer.setDisplayed(requests)
  expect(await explorer.read(requests[0]!)).toMatchObject({ ok: false, error: 'unavailable' })
  expect(await explorer.read(requests.at(-1)!)).toMatchObject({ ok: true })
})

it('запоздавший snapshot удалённого root не меняет subscriptions остальных roots', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'multi-explorer-')))
  const child = path.join(directory, 'child')
  await mkdir(child)
  const publish = vi.fn()
  explorer = new DirectoryExplorer(
    { rootPaths: [directory, child], visible: true, width: 240 },
    publish,
    async () => {}
  )
  await explorer.ready
  const remaining = explorer.snapshot().roots[0]!
  const removed = explorer.snapshot().roots[1]!
  const first = { rootId: remaining.id, relativePath: '' }
  const stale = { rootId: removed.id, relativePath: '' }
  explorer.setDisplayed([first, stale])
  expect(await explorer.read(first)).toMatchObject({ ok: true })
  await explorer.removeRoot(removed.id)
  expect(() => explorer!.setDisplayed([stale])).toThrow('canceled')
  await writeFile(path.join(directory, 'after.mmd'), 'a')
  await vi.waitFor(() => expect(publish).toHaveBeenCalledWith(expect.objectContaining(first)), {
    timeout: 5000
  })
  expect(await explorer.read(first)).toMatchObject({ ok: true })
})

it('сериализует сохранение и возвращает актуальное состояние при ошибке записи', async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'multi-explorer-'))
  const child = path.join(directory, 'child')
  await mkdir(child)
  let release!: () => void
  const persist = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        })
    )
    .mockRejectedValueOnce(new Error('write'))
  explorer = new DirectoryExplorer({ rootPaths: [], visible: false, width: 240 }, () => {}, persist)
  const first = explorer.choose(directory)
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  const second = explorer.choose(child)
  expect(persist).toHaveBeenCalledTimes(1)
  release()
  expect(await first).toMatchObject({ ok: true })
  expect(await second).toMatchObject({ ok: false, error: 'unavailable', state: { roots: [{}, {}] } })
  expect(explorer.snapshot().roots).toHaveLength(2)
})
