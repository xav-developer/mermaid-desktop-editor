import { promises as fs } from 'node:fs'
import { mkdtemp, mkdir, realpath, rename, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { DirectoryExplorer } from '../../src/main/services/DirectoryExplorer'

let directory = ''
let explorer: DirectoryExplorer | undefined

afterEach(async () => {
  await explorer?.dispose()
  vi.useRealTimers()
  vi.restoreAllMocks()
  if (directory) await rm(directory, { recursive: true, force: true })
  directory = ''
})

it('отмена владельца во время проверки collision не выполняет commit', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'explorer-identity-')))
  const original = path.join(directory, 'one')
  const alias = path.join(directory, 'alias')
  const originalOpendir = fs.opendir
  const originalStat = fs.stat
  vi.spyOn(fs, 'realpath').mockImplementation(async (target) => String(target))
  vi.spyOn(fs, 'opendir').mockImplementation(async () => originalOpendir(directory))
  const statSpy = vi.spyOn(fs, 'stat').mockImplementation(async () => originalStat(directory))
  const persist = vi.fn(async () => {})
  explorer = new DirectoryExplorer({ rootPaths: [], visible: true, width: 240 }, () => {}, persist)
  const first = await explorer.choose(original)
  if (!first.ok) throw new Error('root unavailable')
  const actual = await originalStat(directory)
  let release!: (value: typeof actual) => void
  statSpy.mockImplementation(async (target) => {
    if (target === original) return new Promise((resolve) => (release = resolve))
    return originalStat(directory)
  })
  let alive = true
  const pending = explorer.choose(alias, () => alive)
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  alive = false
  release(actual)
  expect(await pending).toMatchObject({ ok: false, canceled: true })
  expect(explorer.snapshot().roots).toEqual([{ id: first.rootId, path: original }])
  expect(persist).toHaveBeenCalledTimes(1)
})

it('timeout проверки collision не блокирует добавление различимого root', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'explorer-identity-')))
  const original = path.join(directory, 'one')
  const alias = path.join(directory, 'alias')
  const originalOpendir = fs.opendir
  const originalStat = fs.stat
  vi.spyOn(fs, 'realpath').mockImplementation(async (target) => String(target))
  vi.spyOn(fs, 'opendir').mockImplementation(async () => originalOpendir(directory))
  const statSpy = vi.spyOn(fs, 'stat').mockImplementation(async () => originalStat(directory))
  const persist = vi.fn(async () => {})
  explorer = new DirectoryExplorer({ rootPaths: [], visible: true, width: 240 }, () => {}, persist)
  const first = await explorer.choose(original)
  if (!first.ok) throw new Error('root unavailable')
  const actual = await originalStat(directory)
  let release!: (value: typeof actual) => void
  statSpy.mockImplementation(async (target) => {
    if (target === original) return new Promise((resolve) => (release = resolve))
    return originalStat(directory)
  })
  vi.useFakeTimers()
  const pending = explorer.choose(alias)
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  await vi.advanceTimersByTimeAsync(15_000)
  expect(await pending).toMatchObject({ ok: true })
  release(actual)
  await vi.advanceTimersByTimeAsync(0)
  expect(explorer.snapshot().roots.map((root) => root.path)).toEqual([original, alias])
  expect(persist).toHaveBeenCalledTimes(2)
})

it('модель разных canonical spellings с общей identity сохраняет один root при choose и restore', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'explorer-identity-')))
  const upper = path.join(directory, 'Docs')
  const lower = path.join(directory, 'docs')
  const originalStat = fs.stat
  const originalOpendir = fs.opendir
  vi.spyOn(fs, 'realpath').mockImplementation(async (target) => String(target))
  vi.spyOn(fs, 'opendir').mockImplementation(async () => originalOpendir(directory))
  vi.spyOn(fs, 'stat').mockImplementation(async () => originalStat(directory))

  explorer = new DirectoryExplorer(
    { rootPaths: [], visible: true, width: 240 },
    () => {},
    async () => {}
  )
  const first = await explorer.choose(upper)
  expect(first.ok).toBe(true)
  if (!first.ok) throw new Error('root unavailable')
  expect(await explorer.choose(lower)).toMatchObject({ ok: true, rootId: first.rootId })
  expect(explorer.snapshot().roots.map((root) => root.path)).toEqual([upper])
  await explorer.dispose()

  explorer = new DirectoryExplorer(
    { rootPaths: [upper, lower], visible: true, width: 240 },
    () => {},
    async () => {}
  )
  await explorer.ready
  expect(explorer.snapshot().roots.map((root) => root.path)).toEqual([upper])
})

it.each([
  [0, 12],
  [12, 0],
  [-1, 12],
  [12, -1],
  [Number.MAX_SAFE_INTEGER + 1, 12],
  [12, Number.MAX_SAFE_INTEGER + 1],
  [NaN, 12],
  [12, NaN]
])('при непригодных dev:ino (%s, %s) сравнивает только точный canonical path', async (dev, ino) => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'explorer-identity-')))
  const upper = path.join(directory, 'Docs')
  const lower = path.join(directory, 'docs')
  const originalStat = fs.stat
  const originalOpendir = fs.opendir
  vi.spyOn(fs, 'realpath').mockImplementation(async (target) => String(target))
  vi.spyOn(fs, 'opendir').mockImplementation(async () => originalOpendir(directory))
  vi.spyOn(fs, 'stat').mockImplementation(async () =>
    Object.assign(await originalStat(directory), { dev, ino })
  )

  explorer = new DirectoryExplorer(
    { rootPaths: [], visible: true, width: 240 },
    () => {},
    async () => {}
  )
  const first = await explorer.choose(upper)
  const second = await explorer.choose(lower)
  expect(first.ok && second.ok).toBe(true)
  if (!first.ok || !second.ok) throw new Error('roots unavailable')
  expect(second.rootId).not.toBe(first.rootId)
  expect(await explorer.choose(upper)).toMatchObject({ ok: true, rootId: first.rootId })
  expect(explorer.snapshot().roots.map((root) => root.path)).toEqual([upper, lower])
})

it('различает identity с общим dev или ino', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'explorer-identity-')))
  const paths = ['one', 'two', 'three'].map((name) => path.join(directory, name))
  const originalStat = fs.stat
  const originalOpendir = fs.opendir
  vi.spyOn(fs, 'realpath').mockImplementation(async (target) => String(target))
  vi.spyOn(fs, 'opendir').mockImplementation(async () => originalOpendir(directory))
  vi.spyOn(fs, 'stat').mockImplementation(async (target) => {
    const index = paths.indexOf(String(target))
    return Object.assign(await originalStat(directory), {
      dev: index === 2 ? 2 : 1,
      ino: index === 1 ? 2 : 1
    })
  })
  explorer = new DirectoryExplorer(
    { rootPaths: paths, visible: true, width: 240 },
    () => {},
    async () => {}
  )
  await explorer.ready
  expect(explorer.snapshot().roots.map((root) => root.path)).toEqual(paths)
})

it('на текущей FS учитывает фактическую чувствительность к регистру', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'explorer-identity-')))
  const upper = path.join(directory, 'Docs')
  const lower = path.join(directory, 'docs')
  await mkdir(upper)
  let distinct = true
  try {
    await mkdir(lower)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    distinct = false
  }
  explorer = new DirectoryExplorer(
    { rootPaths: [], visible: true, width: 240 },
    () => {},
    async () => {}
  )
  const first = await explorer.choose(upper)
  const second = await explorer.choose(lower)
  expect(first.ok && second.ok).toBe(true)
  if (!first.ok || !second.ok) throw new Error('roots unavailable')
  if (distinct) {
    expect(second.rootId).not.toBe(first.rootId)
    expect(explorer.snapshot().roots.map((root) => root.path)).toEqual([upper, lower])
  } else {
    expect(second.rootId).toBe(first.rootId)
    expect(explorer.snapshot().roots).toHaveLength(1)
  }
})

it('после rename и замены исходного каталога сохраняет два независимых root', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'explorer-identity-')))
  const original = path.join(directory, 'project')
  const moved = path.join(directory, 'project-old')
  await mkdir(original)
  explorer = new DirectoryExplorer(
    { rootPaths: [], visible: true, width: 240 },
    () => {},
    async () => {}
  )
  const first = await explorer.choose(original)
  if (!first.ok) throw new Error('root unavailable')
  await rename(original, moved)
  await mkdir(original)
  const movedStat = await stat(moved)
  const replacementStat = await stat(original)
  const usable = [movedStat.dev, movedStat.ino, replacementStat.dev, replacementStat.ino].every(
    (value) => Number.isSafeInteger(value) && value > 0
  )
  if (usable) expect([movedStat.dev, movedStat.ino]).not.toEqual([replacementStat.dev, replacementStat.ino])
  const second = await explorer.choose(moved)
  if (!second.ok) throw new Error('moved root unavailable')
  expect(second.rootId).not.toBe(first.rootId)
  expect(explorer.snapshot().roots).toEqual([
    { id: first.rootId, path: original },
    { id: second.rootId, path: moved }
  ])
})

it('недоступный посторонний root не блокирует добавление существующей папки', async () => {
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'explorer-identity-')))
  const original = path.join(directory, 'one')
  const alias = path.join(directory, 'alias')
  const originalOpendir = fs.opendir
  const originalStat = fs.stat
  vi.spyOn(fs, 'realpath').mockImplementation(async (target) => String(target))
  const opendir = vi.spyOn(fs, 'opendir').mockImplementation(async () => originalOpendir(directory))
  vi.spyOn(fs, 'stat').mockImplementation(async () => originalStat(directory))
  const persist = vi.fn(async () => {})
  explorer = new DirectoryExplorer({ rootPaths: [], visible: true, width: 240 }, () => {}, persist)
  const first = await explorer.choose(original)
  if (!first.ok) throw new Error('root unavailable')
  // Старый root исчез с диска, но его identity совпадает с новой папкой:
  // это не подтверждённое совпадение, добавление должно продолжиться.
  opendir.mockImplementation(async (target) => {
    if (target === original) throw new Error('unavailable')
    return originalOpendir(directory)
  })
  const second = await explorer.choose(alias)
  expect(second.ok).toBe(true)
  if (!second.ok) throw new Error('alias unavailable')
  expect(second.rootId).not.toBe(first.rootId)
  expect(explorer.snapshot().roots.map((root) => root.path)).toEqual([original, alias])
  expect(persist).toHaveBeenCalledTimes(2)
})
