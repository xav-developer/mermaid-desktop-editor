import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import nodeFs, { promises as fs } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import os from 'node:os'
import path from 'node:path'
import { FSWatcher } from 'chokidar'
import { FileWatcher, type WatcherEvent } from '../../src/main/services/FileWatcher'
import { FileService, sha256 } from '../../src/main/services/FileService'
import { Logger } from '../../src/main/services/Logger'

describe.skipIf(process.platform !== 'darwin')('real FS: staged missing metadata', () => {
  let dir: string
  let watcher: FileWatcher
  let logger: Logger
  let handles: Set<nodeFs.FSWatcher>
  let closes: Promise<void>[]
  let callbacks: number
  beforeEach(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mde-staged-metadata-')))
    handles = new Set()
    closes = []
    callbacks = 0
    const watch = nodeFs.watch
    vi.spyOn(nodeFs, 'watch').mockImplementation(((
      target: nodeFs.PathLike,
      options?: nodeFs.WatchOptions | BufferEncoding | 'buffer' | nodeFs.WatchListener<string | Buffer>
    ) => {
      // Подавляется только native callback; настоящий OS handle и Chokidar сохранены.
      const blocked = () => {
        callbacks++
      }
      const handle =
        typeof options === 'function' ? watch(target, blocked) : watch(target, options ?? null, blocked)
      handles.add(handle)
      handle.once('close', () => handles.delete(handle))
      return handle
    }) as typeof nodeFs.watch)
    syncBuiltinESMExports()
    const close = FSWatcher.prototype.close
    vi.spyOn(FSWatcher.prototype, 'close').mockImplementation(function (this: FSWatcher) {
      const completion = close.call(this)
      closes.push(completion)
      return completion
    })
    logger = new Logger(path.join(dir, 'logs'))
  })
  afterEach(async () => {
    await watcher?.dispose()
    await Promise.all(closes)
    await logger.flush()
    await delay(0)
    expect(handles.size).toBe(0)
    vi.restoreAllMocks()
    syncBuiltinESMExports()
    await fs.rm(dir, { recursive: true, force: true })
  })

  it.each([0, 600])(
    'staged delay %s ms → successful write → delete, без native delivery',
    async (stagedDelayMs) => {
      const target = path.join(dir, 'target.mmd')
      const files = new FileService()
      const events: Array<{ ms: number; docId: string; event: WatcherEvent }> = []
      const started = performance.now()
      const read = vi.spyOn(files, 'tryReadTextFile')
      watcher = new FileWatcher(files, logger, (docId, event) => {
        events.push({ ms: performance.now() - started, docId, event })
      })
      const token = await watcher.beginWrite(
        'doc',
        target,
        { hash: null, size: null, mtimeMs: null, format: 'mermaid' },
        sha256(Buffer.from('saved'))
      )
      expect(token).toMatchObject({ staged: true, created: true })
      // Задержка самого write воспроизводит подтверждённый missing, не readiness workaround.
      if (stagedDelayMs) await delay(stagedDelayMs)
      await files.writeAtomic(target, 'saved', 'lf', false, 'mermaid')
      const saved = await watcher.finishWrite(token, true)
      expect(saved.events).toEqual([])
      expect(await fs.readFile(target, 'utf8')).toBe('saved')
      await fs.unlink(target)
      const deleted = performance.now() - started
      read.mockClear()
      try {
        await vi.waitFor(() => expect(events).toHaveLength(1))
        expect(events[0]).toMatchObject({
          docId: 'doc',
          event: { type: 'missing', path: target, observation: { binding: saved.observation.binding } }
        })
        expect(events[0]!.event.observation.version).toBeGreaterThan(saved.observation.version)
        expect(events[0]!.ms - deleted).toBeLessThan(1000)
        await delay(500)
        expect(events).toHaveLength(1)
        expect(read).toHaveBeenCalledTimes(1)
        expect(callbacks).toBeGreaterThan(0)
      } finally {
        await watcher.dispose()
        await Promise.all(closes)
        const count = events.length
        await delay(300)
        expect(events).toHaveLength(count)
        console.info(
          'STAGED_METADATA_TRACE',
          JSON.stringify({
            stagedDelayMs,
            deleted,
            saved: saved.observation,
            events,
            readsAfterDelete: read.mock.calls.length,
            nativeCallbacksSuppressed: callbacks,
            closeCount: closes.length,
            latePublications: events.length - count
          })
        )
      }
    }
  )
})
