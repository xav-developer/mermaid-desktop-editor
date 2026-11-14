import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import nodeFs, { promises as fs } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import os from 'node:os'
import path from 'node:path'
import { FSWatcher } from 'chokidar'
import { IPC, EVENTS, type SaveResult } from '@shared/ipc'
import { SerialQueue } from '@shared/SerialQueue'
import { FileService } from '../../src/main/services/FileService'
import { FileWatcher } from '../../src/main/services/FileWatcher'
import { DocumentRegistry } from '../../src/main/services/DocumentRegistry'
import { Logger } from '../../src/main/services/Logger'
import type { AppContext } from '../../src/main/ipc/context'

const handlers = vi.hoisted(() => new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>())
vi.mock('electron', () => ({
  app: { getPath: () => '/documents' },
  ipcMain: {
    handle: (key: string, callback: (event: unknown, raw: unknown) => Promise<unknown>) =>
      handlers.set(key, callback)
  }
}))
import { diskSnapshot, publishWatcherEvent, registerDocHandlers } from '../../src/main/ipc/docHandlers'

let dir: string
let target: string
let ctx: AppContext
let suppress: boolean
let started: number
let phase: string
let trace: Array<Record<string, unknown>>
let publicationErrors: unknown[]
let nativeHandles: Map<number, string>
let watchers: Map<FSWatcher, number>
const contents = { mainFrame: {} }
const event = { sender: contents, senderFrame: contents.mainFrame }

function record(kind: string, data: Record<string, unknown> = {}) {
  trace.push({ ms: Number((performance.now() - started).toFixed(3)), phase, kind, ...data })
}

beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mde-save-native-')))
  target = path.join(dir, 'target.mmd')
  handlers.clear()
  trace = []
  publicationErrors = []
  nativeHandles = new Map()
  watchers = new Map()
  suppress = false
  phase = 'setup'
  started = performance.now()

  // Единственный suppression boundary: callback настоящего OS handle, до shared fan-out.
  const watch = nodeFs.watch
  let nextHandle = 0
  vi.spyOn(nodeFs, 'watch').mockImplementation(((
    filename: nodeFs.PathLike,
    options?: nodeFs.WatchOptions | BufferEncoding | 'buffer' | nodeFs.WatchListener<string | Buffer>,
    listener?: nodeFs.WatchListener<string | Buffer>
  ) => {
    const watchedPath = String(filename)
    const callback = typeof options === 'function' ? options : listener
    const id = ++nextHandle
    const wrapped: nodeFs.WatchListener<string | Buffer> = (kind, name) => {
      const blocked = suppress && (watchedPath === dir || watchedPath.startsWith(`${dir}${path.sep}`))
      record('native.callback', { id, watchedPath, event: kind, name: name?.toString(), delivered: !blocked })
      if (!blocked) callback?.(kind, name)
    }
    const handle =
      typeof options === 'function' ? watch(filename, wrapped) : watch(filename, options ?? null, wrapped)
    nativeHandles.set(id, watchedPath)
    record('native.open', { id, watchedPath, options: typeof options === 'function' ? undefined : options })
    handle.once('close', () => {
      nativeHandles.delete(id)
      record('native.close', { id })
    })
    return handle
  }) as typeof nodeFs.watch)
  // Chokidar импортирует named fsWatch; без sync перехват default export был бы ложным.
  syncBuiltinESMExports()

  // Остальная instrumentation только наблюдает: original result/promise возвращается без замены.
  const emit = FSWatcher.prototype.emit
  vi.spyOn(FSWatcher.prototype, 'emit').mockImplementation(function (this: FSWatcher, name, ...args) {
    if (!watchers.has(this)) watchers.set(this, watchers.size + 1)
    if (['ready', 'add', 'change', 'unlink', 'error'].includes(String(name)))
      record('chokidar.event', {
        watcher: watchers.get(this),
        event: name,
        args,
        nativeHandles: [...nativeHandles.keys()]
      })
    return emit.call(this, name, ...args)
  })

  const run = SerialQueue.prototype.run
  let nextOperation = 0
  vi.spyOn(SerialQueue.prototype, 'run').mockImplementation(function <T>(
    this: SerialQueue,
    key: string,
    operation: () => Promise<T>
  ): Promise<T> {
    const id = ++nextOperation
    record('queue.enqueue', { id, key, caller: new Error().stack })
    return run.call(this, key, () => {
      record('queue.begin', { id, key })
      const result = operation()
      void result.then(
        () => record('queue.end', { id, key }),
        (error: unknown) => record('queue.error', { id, key, error: String(error) })
      )
      return result
    }) as Promise<T>
  })

  const stat = fs.stat
  vi.spyOn(fs, 'stat').mockImplementation(((...args: Parameters<typeof fs.stat>) => {
    const result = stat(...args)
    if (String(args[0]) === target) {
      record('target.stat', { caller: new Error().stack })
      void result.then(
        (value) => record('target.stat.result', { ino: String(value?.ino), size: String(value?.size) }),
        (error: unknown) => record('target.stat.error', { error: String(error) })
      )
    }
    return result
  }) as typeof fs.stat)

  ctx = {
    canMutate: () => true,
    beginMutation: () => () => {},
    files: new FileService(),
    registry: new DocumentRegistry(),
    dialogs: {
      saveDocument: vi.fn(async () => target),
      confirmOverwrite: vi.fn(async () => true)
    },
    settings: { addRecentFile: vi.fn() },
    recovery: { drop: vi.fn() },
    logger: new Logger(path.join(dir, 'logs')),
    send: vi.fn((channel, payload) => record('ipc.send', { channel, payload })),
    getWindow: () => ({ webContents: contents }),
    rebuildMenu: vi.fn()
  } as unknown as AppContext
  const read = ctx.files.tryReadTextFile.bind(ctx.files)
  vi.spyOn(ctx.files, 'tryReadTextFile').mockImplementation((...args) => {
    record('file.read', { path: args[0] })
    const result = read(...args)
    void result.then(
      (file) => record('file.read.result', { path: args[0], exists: file !== null, hash: file?.hash }),
      (error: unknown) => record('file.read.error', { error: String(error) })
    )
    return result
  })
  ctx.watcher = new FileWatcher(ctx.files, ctx.logger, (docId, observation) => {
    record('watcher.classification', { docId, observation })
    void ctx.registry.operations
      .run(docId, () => publishWatcherEvent(ctx, docId, observation))
      .catch((error: unknown) => publicationErrors.push(error))
  })
  registerDocHandlers(ctx)
})

afterEach(async () => {
  try {
    await ctx.watcher.dispose()
    await ctx.logger.flush()
  } finally {
    vi.restoreAllMocks()
    syncBuiltinESMExports()
    await fs.rm(dir, { recursive: true, force: true })
  }
  expect(publicationErrors).toEqual([])
})

// Адресное reconciliation согласовано только для macOS; другие платформы не получают новый contract.
it.skipIf(process.platform !== 'darwin').each(['native', 'suppressed'] as const)(
  'Main Save As → immediate delete: %s native delivery',
  async (mode) => {
    suppress = mode === 'suppressed'
    const document = ctx.registry.createRecord()
    record('environment', {
      mode,
      platform: process.platform,
      node: process.version,
      docId: document.docId,
      target,
      chokidarEnvironment: Object.fromEntries(
        Object.entries(process.env).filter(([key]) => key.startsWith('CHOKIDAR_'))
      )
    })
    const missing = () => vi.mocked(ctx.send).mock.calls.filter(([channel]) => channel === EVENTS.fileMissing)
    try {
      phase = 'save'
      const saved = (await handlers.get(IPC.docSaveAs)!(event, {
        docId: document.docId,
        content: 'sent',
        eol: 'lf',
        bom: false,
        format: 'mermaid'
      })) as SaveResult
      record('save.return', { saved, path: document.path })
      expect(saved).toMatchObject({ ok: true })
      phase = 'delete'
      record('delete.begin')
      await fs.rm(target)
      record('delete.end')
      phase = 'observe'
      // Исходный oracle: default vi.waitFor 1000 ms, без readiness sleep/forced reconciliation.
      await vi.waitFor(() =>
        expect(ctx.send).toHaveBeenCalledWith(
          EVENTS.fileMissing,
          expect.objectContaining({ docId: document.docId })
        )
      )
      expect(saved.ok).toBe(true)
      if (!saved.ok) throw new Error('Save As не завершился')
      expect(saved.watch).toBeDefined()
      expect(missing()).toEqual([
        [
          EVENTS.fileMissing,
          {
            docId: document.docId,
            path: target,
            reason: 'deleted',
            observation: { binding: saved.watch!.binding, version: expect.any(Number) }
          }
        ]
      ])
      expect(document.path).toBe(target)
      const ready = trace.filter((row) => row.kind === 'chokidar.event' && row.event === 'ready')
      expect(ready).toHaveLength(2)
      expect(ready[0]!.nativeHandles).not.toEqual([])
      expect(ready[1]!.nativeHandles).toEqual(ready[0]!.nativeHandles)
      const callbacks = trace.filter((row) => row.kind === 'native.callback')
      expect(callbacks.length).toBeGreaterThan(0)
      expect(callbacks.every((row) => row.delivered === !suppress)).toBe(true)
      if (suppress) {
        expect(
          trace.some(
            (row) =>
              row.phase === 'observe' &&
              row.kind === 'target.stat' &&
              String(row.caller).includes('FileWatcher.ts')
          )
        ).toBe(true)
      }
    } finally {
      record('observation.end', { missing: missing().length })
      phase = 'close'
      await handlers.get(IPC.docClose)!(event, { docId: document.docId })
      await ctx.watcher.dispose()
      // Только cleanup fence после close: entry уже удалён, handleChange здесь не вызывается.
      await ctx.watcher.readSnapshot(document.docId, () => diskSnapshot(ctx, target))
      await ctx.registry.operations.run(document.docId, async () => undefined)
      record('close.drained')
      const publications = vi.mocked(ctx.send).mock.calls.length
      phase = 'after-close'
      await fs.writeFile(target, 'after close')
      await fs.rm(target)
      // Отдельное окно наблюдения cleanup, не продление missing oracle и не startup barrier.
      await delay(1000)
      record('after-close.end', {
        missing: missing().length,
        latePublications: vi.mocked(ctx.send).mock.calls.length - publications,
        nativeHandles: [...nativeHandles.keys()]
      })
      console.log(`SAVE_AS_NATIVE_TRACE ${JSON.stringify({ mode, trace })}`)
      expect(ctx.send).toHaveBeenCalledTimes(publications)
      expect(nativeHandles.size).toBe(0)
    }
  }
)

it.skipIf(process.platform !== 'darwin')(
  'Main: автоматический rename/rebind, partial write и delete без native delivery',
  async () => {
    suppress = true
    const document = ctx.registry.createRecord()
    const renamed = path.join(dir, 'renamed.mmd')
    try {
      phase = 'save'
      expect(
        await handlers.get(IPC.docSaveAs)!(event, {
          docId: document.docId,
          content: 'base',
          eol: 'lf',
          bom: false,
          format: 'mermaid'
        })
      ).toMatchObject({ ok: true })
      phase = 'rename'
      await fs.rename(target, renamed)
      await vi.waitFor(() =>
        expect(ctx.send).toHaveBeenCalledWith(
          EVENTS.fileRebound,
          expect.objectContaining({
            docId: document.docId,
            oldPath: target,
            disk: expect.objectContaining({ path: renamed })
          })
        )
      )
      expect(document.path).toBe(renamed)
      phase = 'partial-write'
      await fs.writeFile(renamed, 'partial')
      // Это промежуток между настоящими частями записи, не startup/readiness barrier.
      await delay(60)
      await fs.writeFile(renamed, 'final')
      await vi.waitFor(() =>
        expect(ctx.send).toHaveBeenCalledWith(
          EVENTS.fileChanged,
          expect.objectContaining({ docId: document.docId, content: 'final' })
        )
      )
      expect(vi.mocked(ctx.send).mock.calls.filter(([channel]) => channel === EVENTS.fileChanged)).toEqual([
        [EVENTS.fileChanged, expect.objectContaining({ content: 'final' })]
      ])
      phase = 'delete'
      await fs.unlink(renamed)
      await vi.waitFor(() =>
        expect(ctx.send).toHaveBeenCalledWith(
          EVENTS.fileMissing,
          expect.objectContaining({ docId: document.docId, path: renamed })
        )
      )
      expect(
        vi.mocked(ctx.send).mock.calls.filter(([channel]) => channel === EVENTS.fileMissing)
      ).toHaveLength(1)
      expect(trace.filter((row) => row.kind === 'native.callback' && row.delivered)).toEqual([])
    } finally {
      phase = 'close'
      await handlers.get(IPC.docClose)!(event, { docId: document.docId })
      await ctx.watcher.dispose()
      await ctx.watcher.readSnapshot(document.docId, () => diskSnapshot(ctx, renamed))
      await ctx.registry.operations.run(document.docId, async () => undefined)
      console.log(`SAVE_AS_RENAME_TRACE ${JSON.stringify(trace)}`)
    }
  }
)
