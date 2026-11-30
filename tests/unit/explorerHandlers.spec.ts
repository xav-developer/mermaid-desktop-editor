import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import os from 'node:os'
import { IPC } from '@shared/ipc'
import { messages } from '@shared/i18n'
import type { AppContext } from '../../src/main/ipc/context'
import { DirectoryExplorer } from '../../src/main/services/DirectoryExplorer'

const handlers = vi.hoisted(() => new Map<string, (event: unknown, raw?: unknown) => Promise<unknown>>())
vi.mock('electron', () => ({
  ipcMain: {
    handle: (key: string, callback: (event: unknown, raw?: unknown) => Promise<unknown>) =>
      handlers.set(key, callback)
  }
}))
import { registerExplorerHandlers } from '../../src/main/ipc/explorerHandlers'
let dir: string
let explorer: DirectoryExplorer
let ctx: AppContext
const contents = { mainFrame: {} }
const event = { sender: contents, senderFrame: contents.mainFrame }
beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mde-explorer-ipc-')))
  explorer = new DirectoryExplorer(
    { rootPaths: [], visible: false, width: 240 },
    () => {},
    async () => {}
  )
  ctx = {
    canMutate: vi.fn(() => true),
    getExplorer: () => explorer,
    getWindow: () => ({ webContents: contents }),
    dialogs: { openFolder: vi.fn(async () => dir) },
    registry: { get: vi.fn(() => ({ path: '/canonical.mmd' })) }
  } as unknown as AppContext
  handlers.clear()
  registerExplorerHandlers(ctx)
})
afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  await explorer.dispose()
  await fs.rm(dir, { recursive: true, force: true })
})

it.each(['stat', 'lstat'] as const)(
  'timeout %s не блокирует остальные пути и следующий batch',
  async (method) => {
    const stuck = path.join(dir, 'stuck')
    const folder = path.join(dir, 'folder')
    const file = path.join(dir, 'file.mmd')
    await fs.mkdir(folder)
    await fs.writeFile(file, '')
    const originalStat = fs.stat
    const originalLstat = fs.lstat
    let reject!: (reason: Error) => void
    const gated = new Promise<never>((_resolve, fail) => {
      reject = fail
    })
    vi.spyOn(fs, 'stat').mockImplementation(((target: string) =>
      target === stuck
        ? method === 'stat'
          ? gated
          : Promise.reject(new Error('stat'))
        : originalStat(target)) as typeof fs.stat)
    vi.spyOn(fs, 'lstat').mockImplementation(((target: string) =>
      target === stuck && method === 'lstat' ? gated : originalLstat(target)) as typeof fs.lstat)
    vi.useFakeTimers()
    const pending = invoke(IPC.explorerExternal, [stuck, file, folder, file])
    await vi.advanceTimersByTimeAsync(15_000)
    vi.useRealTimers()
    const result = await pending
    expect(result).toMatchObject({
      classificationErrors: [{ path: stuck, error: 'timeout' }],
      files: [file, file],
      folders: [{ path: folder, result: { ok: true } }]
    })
    reject(new Error('late rejection'))
    await Promise.resolve()
    expect(await invoke(IPC.explorerExternal, [file])).toMatchObject({ files: [file] })
  }
)

it('stat и lstat используют один deadline, поздний resolve не меняет результат', async () => {
  const stuck = path.join(dir, 'stuck')
  let rejectStat!: (reason: Error) => void
  let resolveLstat!: (value: Awaited<ReturnType<typeof fs.lstat>>) => void
  vi.spyOn(fs, 'stat').mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        rejectStat = reject
      }) as ReturnType<typeof fs.stat>
  )
  vi.spyOn(fs, 'lstat').mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveLstat = resolve
      }) as ReturnType<typeof fs.lstat>
  )
  vi.useFakeTimers()
  const pending = invoke(IPC.explorerExternal, [stuck])
  await vi.advanceTimersByTimeAsync(10_000)
  rejectStat(new Error('stat'))
  await vi.advanceTimersByTimeAsync(4_999)
  expect(resolveLstat).toBeTypeOf('function')
  await vi.advanceTimersByTimeAsync(1)
  const result = await pending
  expect(result).toMatchObject({
    files: [],
    folders: [],
    classificationErrors: [{ path: stuck, error: 'timeout' }]
  })
  resolveLstat({ isDirectory: () => true } as Awaited<ReturnType<typeof fs.lstat>>)
  await Promise.resolve()
  expect(result).toMatchObject({ files: [], folders: [] })
  expect(messages.explorerClassificationTimeout).toEqual([
    'Не удалось определить тип пути: время ожидания истекло.',
    'Could not determine the path type: timed out.'
  ])
})

it('закрытие окна во время классификации не запускает последующие операции', async () => {
  const stuck = path.join(dir, 'stuck')
  let resolve!: (value: Awaited<ReturnType<typeof fs.stat>>) => void
  vi.spyOn(fs, 'stat').mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done
      }) as ReturnType<typeof fs.stat>
  )
  const choose = vi.spyOn(explorer, 'choose')
  const pending = invoke(IPC.explorerExternal, [stuck, dir])
  await vi.waitFor(() => expect(resolve).toBeTypeOf('function'))
  vi.mocked(ctx.canMutate).mockReturnValue(false)
  resolve({ isDirectory: () => true } as Awaited<ReturnType<typeof fs.stat>>)
  expect(await pending).toMatchObject({ files: [], folders: [] })
  expect(choose).not.toHaveBeenCalled()
})
const invoke = (key: string, raw?: unknown, sender = event) =>
  Promise.resolve().then(() => handlers.get(key)!(sender, raw))

it('новые IPC проверяют путь и owner, classification timeout не становится файлом', async () => {
  for (const key of [IPC.explorerClassify, IPC.explorerAddPath]) {
    await expect(invoke(key, 'relative')).rejects.toThrow('Invalid external path')
    await expect(invoke(key, `${dir}\0bad`)).rejects.toThrow('Invalid external path')
    await expect(invoke(key, dir, { sender: contents, senderFrame: {} })).rejects.toThrow('Untrusted')
  }
  let reject!: (error: Error) => void
  vi.spyOn(fs, 'stat').mockImplementationOnce(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail
      }) as ReturnType<typeof fs.stat>
  )
  vi.useFakeTimers()
  const pending = invoke(IPC.explorerClassify, dir)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(await pending).toBe('timeout')
  reject(new Error('late'))
  await Promise.resolve()
})

it('поздний opendir после timeout закрывается один раз и не запускает stat', async () => {
  let resolve!: (handle: Awaited<ReturnType<typeof fs.opendir>>) => void
  const close = vi.fn(async () => {})
  vi.spyOn(fs, 'opendir').mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done
      }) as ReturnType<typeof fs.opendir>
  )
  const stat = vi.spyOn(fs, 'stat')
  vi.useFakeTimers()
  const pending = invoke(IPC.explorerAddPath, dir)
  await vi.waitFor(() => expect(resolve).toBeTypeOf('function'))
  await vi.advanceTimersByTimeAsync(15_000)
  expect(await pending).toMatchObject({ ok: false, error: 'unavailable' })
  resolve({ close } as unknown as Awaited<ReturnType<typeof fs.opendir>>)
  await Promise.resolve()
  await Promise.resolve()
  expect(close).toHaveBeenCalledTimes(1)
  expect(stat).not.toHaveBeenCalled()
  expect(explorer.snapshot().roots).toEqual([])
})

it('закрытие owner во время realpath не запускает opendir и не добавляет root', async () => {
  let resolve!: (path: string) => void
  vi.spyOn(fs, 'realpath').mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done
      }) as ReturnType<typeof fs.realpath>
  )
  const opendir = vi.spyOn(fs, 'opendir')
  const pending = invoke(IPC.explorerAddPath, dir)
  await vi.waitFor(() => expect(resolve).toBeTypeOf('function'))
  vi.mocked(ctx.canMutate).mockReturnValue(false)
  resolve(dir)
  expect(await pending).toEqual({ ok: false, canceled: true })
  expect(opendir).not.toHaveBeenCalled()
  expect(explorer.snapshot().roots).toEqual([])
})

it('owner и mainFrame проверяются до dialog/filesystem; закрытое окно запрещено', async () => {
  await expect(
    invoke(IPC.explorerChoose, undefined, { sender: { mainFrame: {} }, senderFrame: {} })
  ).rejects.toThrow('Untrusted')
  await expect(invoke(IPC.explorerChoose, undefined, { sender: contents, senderFrame: {} })).rejects.toThrow(
    'Untrusted'
  )
  expect(ctx.dialogs.openFolder).not.toHaveBeenCalled()
  vi.mocked(ctx.canMutate).mockReturnValue(false)
  await expect(invoke(IPC.explorerState)).rejects.toThrow('Window closed')
})

it('runtime validation: traversal, root patch, malformed rootId и чужой docId', async () => {
  const root = await explorer.choose(dir)
  if (!root.ok) throw new Error('Root unavailable')
  for (const relativePath of [
    '../outside',
    'a/../b',
    '/absolute',
    ...(process.platform === 'win32' ? ['a\\b', 'C:/x'] : [])
  ]) {
    await expect(invoke(IPC.explorerRead, { rootId: root.rootId, relativePath })).rejects.toThrow('Invalid')
  }
  await expect(invoke(IPC.explorerRead, { generation: '0', relativePath: '' })).rejects.toThrow('Invalid')
  await expect(invoke(IPC.explorerPreferences, { rootPath: '/outside' })).rejects.toThrow('Invalid')
  await expect(invoke(IPC.explorerPreferences, { width: Infinity })).rejects.toThrow('Invalid')
  await expect(invoke(IPC.explorerIdentity, 'not-uuid')).rejects.toThrow('Invalid')
  await expect(invoke(IPC.explorerExternal, ['relative'])).rejects.toThrow('Invalid')
})

it('корректный UUID неизвестного корня отклоняется без изменения состояния', async () => {
  const root = await explorer.choose(dir)
  if (!root.ok) throw new Error('Root unavailable')
  const before = explorer.snapshot()
  const unknown = randomUUID()
  await expect(invoke(IPC.explorerRemove, unknown)).rejects.toThrow('Unknown explorer root')
  await expect(invoke(IPC.explorerRetry, unknown)).rejects.toThrow('Unknown explorer root')
  await expect(invoke(IPC.explorerRead, { rootId: unknown, relativePath: '' })).rejects.toThrow(
    'Unknown explorer root'
  )
  await expect(invoke(IPC.explorerRemove, 'not-a-uuid')).rejects.toThrow('Invalid explorer root')
  await expect(invoke(IPC.explorerRetry, 'not-a-uuid')).rejects.toThrow('Invalid explorer root')
  await expect(invoke(IPC.explorerRead, { rootId: 'not-a-uuid', relativePath: '' })).rejects.toThrow(
    'Invalid explorer directory'
  )
  expect(explorer.snapshot()).toEqual(before)
})

it('отмена chooser и ответ уничтоженного владельца не изменяют root', async () => {
  await explorer.choose(dir)
  const before = explorer.snapshot()
  vi.mocked(ctx.dialogs.openFolder).mockResolvedValueOnce(null)
  expect(await invoke(IPC.explorerChoose)).toEqual({ ok: false, canceled: true })
  expect(explorer.snapshot()).toEqual(before)
  let release!: (value: string) => void
  vi.mocked(ctx.dialogs.openFolder).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve
      })
  )
  const pending = invoke(IPC.explorerChoose)
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  vi.mocked(ctx.canMutate).mockReturnValue(false)
  release(dir)
  expect(await pending).toEqual({ ok: false, canceled: true })
  expect(explorer.snapshot()).toEqual(before)
})

it('external batch: все папки и файлы сохраняют порядок', async () => {
  const a = path.join(dir, 'a')
  const b = path.join(dir, 'b')
  await fs.mkdir(a)
  await fs.mkdir(b)
  const markdown = path.join(dir, 'old.md')
  const mermaid = path.join(dir, 'new.mmd')
  await fs.writeFile(markdown, '')
  await fs.writeFile(mermaid, '')
  expect(await invoke(IPC.explorerExternal, [markdown, b, mermaid, a])).toMatchObject({
    files: [markdown, mermaid],
    folders: [
      { path: b, result: { ok: true } },
      { path: a, result: { ok: true } }
    ],
    state: { roots: [{ path: b }, { path: a }] }
  })
  const before = explorer.snapshot()
  expect(await invoke(IPC.explorerExternal, [markdown])).toEqual({
    files: [markdown],
    folders: [],
    state: before
  })
  expect(explorer.snapshot()).toEqual(before)
})

it('ошибка одной папки не отменяет остальные папки и файлы', async () => {
  const a = path.join(dir, 'a')
  const b = path.join(dir, 'b')
  await fs.mkdir(a)
  await fs.mkdir(b)
  await explorer.choose(dir)
  vi.spyOn(explorer, 'choose').mockResolvedValueOnce({
    ok: false,
    error: 'unavailable',
    state: explorer.snapshot()
  })
  const file = path.join(dir, 'keep.md')
  expect(await invoke(IPC.explorerExternal, [a, file, b])).toMatchObject({
    files: [file],
    folders: [
      { path: a, result: { ok: false, error: 'unavailable' } },
      { path: b, result: { ok: true } }
    ]
  })
  expect(explorer.choose).toHaveBeenCalledTimes(2)
  expect(explorer.snapshot().roots.map((root) => root.path)).toEqual([dir, b])
})

it('IPC отклоняет запоздавший snapshot с удалённым root без изменения остальных подписок', async () => {
  const child = path.join(dir, 'child')
  await fs.mkdir(child)
  const a = await explorer.choose(dir)
  const b = await explorer.choose(child)
  if (!a.ok || !b.ok) throw new Error('Root unavailable')
  const first = { rootId: a.rootId, relativePath: '' }
  const stale = { rootId: b.rootId, relativePath: '' }
  await invoke(IPC.explorerSubscribe, { directories: [first, stale] })
  expect(await invoke(IPC.explorerRead, first)).toMatchObject({ ok: true })
  await invoke(IPC.explorerRemove, b.rootId)
  await expect(invoke(IPC.explorerSubscribe, { directories: [stale] })).rejects.toThrow('canceled')
  expect(await invoke(IPC.explorerRead, first)).toMatchObject({ ok: true })
})
