import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { promises as fs, type Stats } from 'node:fs'
import { watch, type FSWatcher } from 'chokidar'
import { FileWatcher, type WatcherEvent } from '../../src/main/services/FileWatcher'
import { FileService, type TextFileData } from '../../src/main/services/FileService'
import type { Logger } from '../../src/main/services/Logger'
import type { DiskSnapshot } from '@shared/ipc'
import { SerialQueue } from '@shared/SerialQueue'
import { AppError } from '@shared/errors'

vi.mock('chokidar', () => ({ watch: vi.fn() }))

function gate<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
class Native extends EventEmitter {
  close = vi.fn(async () => {
    this.removeAllListeners()
  })
}

describe.skipIf(process.platform !== 'darwin')('адресный document sampler policy', () => {
  let watcher: FileWatcher
  let files: FileService
  let native: Native
  let metadata: Stats
  let file: TextFileData
  let events: WatcherEvent[]
  const target = '/policy/document.mmd'
  const disk = (): DiskSnapshot => ({
    exists: true,
    path: target,
    content: 'base',
    hash: 'base',
    mtimeMs: 1,
    size: 4,
    eol: 'lf',
    bom: false,
    readOnly: false
  })
  beforeEach(async () => {
    vi.useFakeTimers({
      toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance']
    })
    metadata = Object.assign(await fs.stat('package.json'), {
      dev: 1,
      ino: 2,
      mode: 0o100644,
      nlink: 1,
      size: 4,
      mtimeMs: 1,
      ctimeMs: 1,
      atimeMs: 1
    })
    file = {
      realPath: target,
      format: 'mermaid',
      content: 'base',
      hash: 'base',
      size: 4,
      mtimeMs: 1,
      identity: { dev: 1, ino: 2, nlink: 1 },
      eol: 'lf',
      bom: false,
      readOnly: false
    }
    vi.mocked(watch).mockImplementation(() => {
      native = new Native()
      queueMicrotask(() => native.emit('ready'))
      return native as unknown as FSWatcher
    })
    vi.spyOn(fs, 'stat').mockImplementation(async () => metadata)
    files = new FileService()
    vi.spyOn(files, 'tryReadTextFile').mockImplementation(async () => file)
    vi.spyOn(files, 'stat').mockResolvedValue({ exists: true, size: 4, mtimeMs: 1 })
    vi.spyOn(files, 'readTextFile').mockImplementation(async (target, format) => {
      const result = await files.tryReadTextFile(target, format)
      if (!result) throw new AppError('OPEN_NOT_FOUND')
      return result
    })
    vi.spyOn(files, 'statStrict').mockImplementation((target) => files.stat(target))
    events = []
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger
    watcher = new FileWatcher(files, logger, (_docId, event) => events.push(event))
    watcher.watch('doc', target, file)
    await vi.advanceTimersByTimeAsync(0)
    vi.mocked(files.tryReadTextFile).mockClear()
  })
  afterEach(async () => {
    await watcher.dispose()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it('первый sample подтверждается; unchanged и atime не читают content', async () => {
    file = { ...file, hash: 'outside', content: 'outside' }
    await vi.advanceTimersByTimeAsync(250)
    expect(files.tryReadTextFile).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(250)
    expect(events).toMatchObject([{ type: 'changed', file: { content: 'outside' } }])
    expect(files.tryReadTextFile).toHaveBeenCalledTimes(1)
    metadata.atimeMs++
    await vi.advanceTimersByTimeAsync(2000)
    expect(files.tryReadTextFile).toHaveBeenCalledTimes(1)
    expect(fs.stat).toHaveBeenCalledTimes(10)
  })

  it.each(['dev', 'ino', 'mode', 'nlink', 'size', 'mtimeMs', 'ctimeMs'] as const)(
    'fingerprint учитывает %s',
    async (field) => {
      await vi.advanceTimersByTimeAsync(500)
      vi.mocked(files.tryReadTextFile).mockClear()
      metadata[field]++
      file = { ...file, hash: field, content: field }
      await vi.advanceTimersByTimeAsync(500)
      expect(files.tryReadTextFile).toHaveBeenCalledTimes(1)
      expect(events).toMatchObject([{ type: 'changed', file: { content: field } }])
    }
  )

  it('partial write и unlink/add 60 ms не публикуют промежуточный missing', async () => {
    await vi.advanceTimersByTimeAsync(500)
    metadata.size++
    file = { ...file, hash: 'partial', content: 'partial' }
    await vi.advanceTimersByTimeAsync(250)
    metadata.size++
    file = { ...file, hash: 'final', content: 'final' }
    await vi.advanceTimersByTimeAsync(250)
    expect(events).toEqual([])
    await vi.advanceTimersByTimeAsync(250)
    expect(events).toMatchObject([{ type: 'changed', file: { content: 'final' } }])
    vi.mocked(fs.stat).mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 'ENOENT' }))
    await vi.advanceTimersByTimeAsync(250)
    await vi.advanceTimersByTimeAsync(60)
    metadata.ctimeMs++
    await vi.advanceTimersByTimeAsync(440)
    expect(events.filter((event) => event.type === 'missing')).toEqual([])
  })

  it('stable missing делает rename scan один раз, не на каждом tick', async () => {
    vi.mocked(fs.stat).mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }))
    vi.mocked(files.tryReadTextFile).mockResolvedValue(null)
    vi.mocked(files.stat).mockResolvedValue({ exists: false, size: null, mtimeMs: null })
    vi.spyOn(fs, 'lstat').mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }))
    vi.spyOn(fs, 'readdir').mockResolvedValue([])
    await vi.advanceTimersByTimeAsync(250)
    expect(events).toEqual([])
    await vi.advanceTimersByTimeAsync(250)
    expect(events).toMatchObject([{ type: 'missing', reason: 'deleted' }])
    await vi.advanceTimersByTimeAsync(2000)
    expect(fs.readdir).toHaveBeenCalledTimes(1)
    expect(files.tryReadTextFile).toHaveBeenCalledTimes(1)
    expect(fs.stat).toHaveBeenCalledTimes(10)
  })

  it.each(['native', '30s'] as const)(
    'ошибка processing: unchanged повторяет только %s path',
    async (retry) => {
      vi.mocked(files.tryReadTextFile).mockRejectedValueOnce(new Error('read I/O'))
      await vi.advanceTimersByTimeAsync(500)
      expect(events).toMatchObject([{ type: 'error' }])
      await vi.advanceTimersByTimeAsync(1000)
      expect(files.tryReadTextFile).toHaveBeenCalledTimes(1)
      file = { ...file, hash: 'recovered' }
      if (retry === 'native') {
        native.emit('change', target)
        await vi.advanceTimersByTimeAsync(0)
      } else {
        vi.mocked(files.stat).mockResolvedValue({ exists: true, size: 5, mtimeMs: 2 })
        await vi.advanceTimersByTimeAsync(28_500)
      }
      expect(events).toMatchObject([{ type: 'error' }, { type: 'changed' }])
      expect(files.tryReadTextFile).toHaveBeenCalledTimes(2)
    }
  )

  it('одна queued работа за blocked queue; close/drain исключает позднее I/O', async () => {
    const blocked = gate<DiskSnapshot>()
    const run = vi.spyOn(SerialQueue.prototype, 'run')
    const reading = watcher.readSnapshot('doc', () => blocked.promise)
    await vi.advanceTimersByTimeAsync(2000)
    expect(run).toHaveBeenCalledTimes(2)
    expect(fs.stat).not.toHaveBeenCalled()
    let closed = false
    const closing = watcher.dispose().then(() => {
      closed = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(closed).toBe(false)
    blocked.resolve(disk())
    await Promise.all([reading, closing])
    await vi.advanceTimersByTimeAsync(1000)
    expect(fs.stat).not.toHaveBeenCalled()
    expect(files.tryReadTextFile).not.toHaveBeenCalled()
    expect(events).toEqual([])
  })

  it('close ждёт in-flight stat и не публикует его поздний результат', async () => {
    const blocked = gate<Stats>()
    vi.mocked(fs.stat).mockImplementationOnce(() => blocked.promise)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fs.stat).toHaveBeenCalledTimes(1)
    let closed = false
    const closing = watcher.dispose().then(() => {
      closed = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(closed).toBe(false)
    blocked.resolve(metadata)
    await closing
    expect(files.tryReadTextFile).not.toHaveBeenCalled()
    expect(events).toEqual([])
  })

  it('stamp до handleChange не поглощает изменение во время read', async () => {
    const blocked = gate<TextFileData>()
    file = { ...file, hash: 'first', content: 'first' }
    const first = file
    vi.mocked(files.tryReadTextFile).mockImplementationOnce(() => blocked.promise)
    await vi.advanceTimersByTimeAsync(500)
    metadata.ctimeMs++
    file = { ...file, hash: 'second', content: 'second' }
    await vi.advanceTimersByTimeAsync(500)
    expect(fs.stat).toHaveBeenCalledTimes(2)
    blocked.resolve(first)
    await vi.advanceTimersByTimeAsync(500)
    expect(events).toMatchObject([
      { type: 'changed', file: { content: 'first' } },
      { type: 'changed', file: { content: 'second' } }
    ])
  })

  it('replacement не наследует pending sample и поздние callbacks старой entry', async () => {
    const blocked = gate<Stats>()
    const previous = native
    const lateChange = previous.listeners('change')[0]!
    vi.mocked(fs.stat).mockImplementationOnce(() => blocked.promise)
    await vi.advanceTimersByTimeAsync(250)
    const current = watcher.watch('doc', target, file)
    lateChange()
    blocked.resolve(metadata)
    await vi.advanceTimersByTimeAsync(0)
    file = { ...file, hash: 'new binding', content: 'new binding' }
    metadata.ctimeMs++
    await vi.advanceTimersByTimeAsync(500)
    expect(previous.close).toHaveBeenCalledTimes(1)
    expect(events).toMatchObject([
      { type: 'changed', observation: { binding: current.binding }, file: { content: 'new binding' } }
    ])
  })

  it.each([true, false])(
    'staged entry имеет sampler; finish success=%s сохраняет ownership',
    async (success) => {
      watcher.unwatch('doc')
      const token = await watcher.beginWrite('doc', target, file, 'own')
      expect(token.staged).toBe(true)
      file = { ...file, hash: 'external', content: 'external' }
      await vi.advanceTimersByTimeAsync(500)
      expect(events).toEqual([])
      expect(token.events).toMatchObject([{ type: 'changed', file: { content: 'external' } }])
      const result = await watcher.finishWrite(token, success)
      expect(result.events).toHaveLength(1)
      vi.mocked(fs.stat).mockClear()
      await vi.advanceTimersByTimeAsync(500)
      expect(fs.stat).toHaveBeenCalledTimes(success ? 2 : 0)
      expect(native.close).toHaveBeenCalledTimes(success ? 0 : 1)
    }
  )
})
