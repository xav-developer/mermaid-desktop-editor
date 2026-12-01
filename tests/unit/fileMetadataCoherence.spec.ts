import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { promises as fs, type Stats } from 'node:fs'
import { watch, type FSWatcher } from 'chokidar'
import { FileWatcher, type WatcherEvent } from '../../src/main/services/FileWatcher'
import { FileService, type TextFileData } from '../../src/main/services/FileService'
import type { Logger } from '../../src/main/services/Logger'
import type { DiskSnapshot } from '@shared/ipc'
import { AppError } from '@shared/errors'

vi.mock('chokidar', () => ({ watch: vi.fn() }))

describe.skipIf(process.platform !== 'darwin')('metadata coherence после подтверждённого I/O', () => {
  let watcher: FileWatcher
  let files: FileService
  let native: EventEmitter
  let metadata: Stats
  let file: TextFileData
  let events: WatcherEvent[]
  const target = '/policy/coherence.mmd'
  const absent = () => Object.assign(new Error('missing'), { code: 'ENOENT' })
  beforeEach(async () => {
    metadata = await fs.stat('package.json')
    vi.useFakeTimers({
      toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance']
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
      native = Object.assign(new EventEmitter(), { close: vi.fn(async () => undefined) })
      queueMicrotask(() => native.emit('ready'))
      return native as FSWatcher
    })
    vi.spyOn(fs, 'stat').mockResolvedValue(metadata)
    vi.spyOn(fs, 'lstat').mockRejectedValue(absent())
    vi.spyOn(fs, 'readdir').mockResolvedValue([])
    files = new FileService()
    vi.spyOn(files, 'tryReadTextFile').mockResolvedValue(file)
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
  })
  afterEach(async () => {
    await watcher.dispose()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })
  function missing() {
    vi.mocked(fs.stat).mockRejectedValue(absent())
    vi.mocked(files.tryReadTextFile).mockResolvedValue(null)
    vi.mocked(files.stat).mockResolvedValue({ exists: false, size: null, mtimeMs: null })
  }
  function present() {
    vi.mocked(fs.stat).mockResolvedValue(metadata)
    vi.mocked(files.tryReadTextFile).mockResolvedValue(file)
    vi.mocked(files.stat).mockResolvedValue({ exists: true, size: 4, mtimeMs: 1 })
  }
  const snapshot = (): DiskSnapshot => ({
    exists: true,
    path: target,
    hash: file.hash,
    content: file.content,
    mtimeMs: file.mtimeMs,
    size: file.size,
    eol: 'lf',
    bom: false,
    readOnly: false
  })

  it.each(['native', 'readSnapshot', 'noteFileState'] as const)(
    '%s подтверждает файл между missing samples; следующее удаление не теряется',
    async (boundary) => {
      missing()
      await vi.advanceTimersByTimeAsync(500)
      expect(events).toMatchObject([{ type: 'missing' }])
      present()
      if (boundary === 'native') native.emit('add', target)
      if (boundary === 'readSnapshot') await watcher.readSnapshot('doc', async () => snapshot())
      if (boundary === 'noteFileState') watcher.noteFileState('doc', file)
      await vi.advanceTimersByTimeAsync(0)
      if (boundary === 'native') expect(events.at(-1)).toMatchObject({ type: 'appeared' })
      events.length = 0
      missing()
      vi.mocked(files.tryReadTextFile).mockClear()
      vi.mocked(fs.readdir).mockClear()
      await vi.advanceTimersByTimeAsync(250)
      expect(events).toEqual([])
      await vi.advanceTimersByTimeAsync(250)
      expect(events).toMatchObject([{ type: 'missing', path: target }])
      await vi.advanceTimersByTimeAsync(1500)
      expect(events).toHaveLength(1)
      expect(files.tryReadTextFile).toHaveBeenCalledTimes(1)
      expect(fs.readdir).toHaveBeenCalledTimes(1)
    }
  )

  it('подтверждённое отсутствие отменяет cached existing даже при восстановлении того же fingerprint', async () => {
    await vi.advanceTimersByTimeAsync(500)
    missing()
    native.emit('unlink', target)
    await vi.advanceTimersByTimeAsync(0)
    expect(events).toMatchObject([{ type: 'missing' }])
    present()
    await vi.advanceTimersByTimeAsync(500)
    expect(events).toMatchObject([{ type: 'missing' }, { type: 'appeared' }])
    vi.mocked(files.tryReadTextFile).mockClear()
    await vi.advanceTimersByTimeAsync(1500)
    expect(files.tryReadTextFile).not.toHaveBeenCalled()
    expect(events).toHaveLength(2)
  })

  it.each(['ENOENT', 'EACCES'])(
    'stat %s, затем успешный read: error stamp не скрывает следующее missing',
    async (code) => {
      vi.mocked(fs.stat).mockRejectedValue(Object.assign(new Error(code), { code }))
      await vi.advanceTimersByTimeAsync(500)
      expect(events).toEqual([])
      vi.mocked(files.tryReadTextFile).mockResolvedValue(null)
      vi.mocked(files.stat).mockResolvedValue({ exists: false, size: null, mtimeMs: null })
      await vi.advanceTimersByTimeAsync(500)
      expect(events).toMatchObject([{ type: 'missing' }])
      vi.mocked(files.tryReadTextFile).mockClear()
      await vi.advanceTimersByTimeAsync(1500)
      expect(files.tryReadTextFile).not.toHaveBeenCalled()
    }
  )

  it('нечитаемый существующий файл не сбрасывает successful stat на каждом sample', async () => {
    vi.mocked(files.tryReadTextFile).mockResolvedValue(null)
    await vi.advanceTimersByTimeAsync(500)
    expect(events).toMatchObject([{ type: 'error' }])
    vi.mocked(files.tryReadTextFile).mockClear()
    await vi.advanceTimersByTimeAsync(1500)
    expect(files.tryReadTextFile).not.toHaveBeenCalled()
    present()
    native.emit('change', target)
    await vi.advanceTimersByTimeAsync(0)
    expect(events).toMatchObject([{ type: 'error' }])
    vi.mocked(files.tryReadTextFile).mockClear()
    await vi.advanceTimersByTimeAsync(500)
    expect(files.tryReadTextFile).not.toHaveBeenCalled()
  })

  it('противоречащий candidate не переносит время подтверждения через native read', async () => {
    missing()
    await vi.advanceTimersByTimeAsync(250)
    present()
    native.emit('add', target)
    await vi.advanceTimersByTimeAsync(0)
    missing()
    await vi.advanceTimersByTimeAsync(250)
    expect(events).toEqual([])
    await vi.advanceTimersByTimeAsync(250)
    expect(events).toMatchObject([{ type: 'missing' }])
  })
})
