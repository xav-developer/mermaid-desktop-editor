import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FSWatcher } from 'chokidar'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DiskSnapshot } from '@shared/ipc'
import { FileService, encodeContent, sha256 } from '../../src/main/services/FileService'
import { FileWatcher, type WatcherEvent } from '../../src/main/services/FileWatcher'
import { Logger } from '../../src/main/services/Logger'

let dir: string
let watcher: FileWatcher
let logger: Logger
let nativeCloses: Promise<void>[]
let drain: () => Promise<unknown>
beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mde-watch-repair1-')))
  nativeCloses = []
  drain = async () => undefined
  const close = FSWatcher.prototype.close
  vi.spyOn(FSWatcher.prototype, 'close').mockImplementation(function (this: FSWatcher) {
    const completion = close.call(this)
    nativeCloses.push(completion)
    return completion
  })
})
afterEach(async () => {
  watcher?.dispose()
  await drain()
  await Promise.all(nativeCloses)
  await logger?.flush()
  vi.restoreAllMocks()
  await fs.rm(dir, { recursive: true, force: true })
})

function barrier() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

async function fixture() {
  const folder = path.join(dir, 'watched')
  await fs.mkdir(folder)
  const source = path.join(folder, 'a.mmd')
  await fs.writeFile(source, 'base')
  const files = new FileService()
  const known = await files.readTextFile(source)
  const events: WatcherEvent[] = []
  logger = new Logger(path.join(dir, 'logs'))
  watcher = new FileWatcher(files, logger, (_docId, event) => events.push(event))
  const subscriptions = vi.spyOn(FSWatcher.prototype, 'on')
  watcher.watch('document', source, known)
  const index = subscriptions.mock.calls.findIndex(([event]) => event === 'error')
  const native = subscriptions.mock.contexts[index]!
  if (!(native instanceof FSWatcher)) throw new Error('Не найден настоящий FSWatcher')
  await new Promise<void>((resolve) => native.once('ready', resolve))
  const disk = async (): Promise<DiskSnapshot> => {
    const file = await files.tryReadTextFile(source)
    return {
      exists: !!file,
      path: source,
      content: file?.content ?? null,
      eol: file?.eol ?? 'lf',
      bom: file?.bom ?? false,
      hash: file?.hash ?? null,
      mtimeMs: file?.mtimeMs ?? null,
      size: file?.size ?? null,
      readOnly: file?.readOnly ?? false
    }
  }
  drain = () => watcher.readSnapshot('document', disk)
  await drain()
  return { source, files, known, events, native, logger, disk }
}

it.each(['unwatch', 'replace', 'finishWrite'] as const)(
  'shutdown ждёт pending native close после %s',
  async (mode) => {
    const { source, known, files, native } = await fixture()
    const gate = barrier()
    const nativeClose = native.close.bind(native)
    vi.spyOn(native, 'close').mockImplementationOnce(async () => {
      await nativeClose()
      await gate.promise
    })
    if (mode === 'unwatch') watcher.unwatch('document')
    else if (mode === 'replace') watcher.watch('document', source, known)
    else {
      await fs.unlink(source)
      const token = await watcher.beginWrite(
        'document',
        source,
        known,
        sha256(encodeContent('new', 'lf', false))
      )
      await files.writeAtomic(source, 'new', 'lf', false)
      await watcher.finishWrite(token, true)
    }
    let disposed = false
    const pending = watcher.dispose().then(() => {
      disposed = true
    })
    await Promise.resolve()
    expect(disposed).toBe(false)
    gate.release()
    await pending
    expect(disposed).toBe(true)
  }
)

for (const timing of ['unpublished', 'pending'] as const) {
  it.each(['own', 'external', 'failure'] as const)(
    `repair1: watcher error ${timing}, physical rename, %s`,
    async (scenario) => {
      const { source, files, known, events, native, logger } = await fixture()
      const diagnostic = Object.assign(new Error('ENOSPC watcher repair1'), { code: 'ENOSPC' })
      if (timing === 'unpublished') native.emit('error', diagnostic)
      const token = await watcher.beginWrite(
        'document',
        source,
        known,
        sha256(encodeContent('own snapshot', 'lf', false))
      )
      if (timing === 'pending') native.emit('error', diagnostic)
      const reached = barrier(),
        completion = barrier()
      const original = fs.rename.bind(fs)
      vi.spyOn(fs, 'rename').mockImplementation(async (...args) => {
        await original(...args)
        if (String(args[1]) === source && String(args[0]).endsWith('.tmp')) {
          reached.release()
          await completion.promise
          if (scenario === 'failure')
            throw Object.assign(new Error('post-rename failure'), { code: 'EACCES' })
        }
      })
      const log = vi.spyOn(logger, 'info')
      const writing = files.writeAtomic(source, 'own snapshot', 'lf', false).then(
        () => true,
        () => false
      )
      try {
        await reached.promise
        await vi.waitFor(() =>
          expect(log).toHaveBeenCalledWith('watch.changed', { docId: 'document', size: 12 })
        )
        if (scenario === 'external') {
          const temporary = `${source}.external`
          await fs.writeFile(temporary, 'external D2')
          await fs.rename(temporary, source)
          await vi.waitFor(() =>
            expect(log).toHaveBeenCalledWith('watch.changed', { docId: 'document', size: 11 })
          )
        }
        completion.release()
        const success = await writing
        expect(success).toBe(scenario !== 'failure')
        const finished = await watcher.finishWrite(token, success)
        expect(finished.events.filter((event) => event.type === 'error')).toMatchObject([
          { message: diagnostic.message }
        ])
        expect(finished.events.flatMap((event) => ('file' in event ? [event.file.content] : []))).toEqual(
          scenario === 'own' ? [] : [scenario === 'external' ? 'external D2' : 'own snapshot']
        )
        if (timing === 'unpublished')
          expect(events).toContainEqual(
            expect.objectContaining({ type: 'error', message: diagnostic.message })
          )
        expect(await fs.readFile(source, 'utf8')).toBe(
          scenario === 'external' ? 'external D2' : 'own snapshot'
        )
      } finally {
        completion.release()
        await writing
      }
    }
  )
}

it('repair1: missing → rename того же inode публикуется; повторный candidate не создаёт дубликаты', async () => {
  const { source, files, events, disk } = await fixture()
  const outside = path.join(dir, 'outside')
  await fs.mkdir(outside)
  const intermediate = path.join(outside, 'a.mmd'),
    target = path.join(path.dirname(source), 'b.mmd')
  const identity = await fs.stat(source)
  await fs.rename(source, intermediate)
  await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: 'missing' })))
  const reading = vi.spyOn(files, 'tryReadTextFile')
  await fs.rename(intermediate, target)
  await vi.waitFor(() => expect(reading).toHaveBeenCalledWith(target))
  await watcher.readSnapshot('document', disk)
  expect(events.filter((event) => event.type === 'renamed')).toMatchObject([
    { oldPath: source, file: { realPath: target, identity: { dev: identity.dev, ino: identity.ino } } }
  ])
  for (let i = 0; i < 3; i++) {
    await fs.writeFile(path.join(path.dirname(source), `noise-${i}.mmd`), 'noise')
    await watcher.readSnapshot('document', disk)
  }
  expect(events.filter((event) => event.type === 'renamed')).toHaveLength(1)
  await fs.writeFile(target, 'candidate D2')
  await vi.waitFor(() =>
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'renamed', file: expect.objectContaining({ content: 'candidate D2' }) })
    )
  )
})

it('repair2: in-flight rename один; завершение старой попытки не снимает новый marker или binding', async () => {
  const { source, files, events, disk } = await fixture()
  const target = path.join(path.dirname(source), 'b.mmd')
  await fs.rename(source, target)
  const renames = () => events.filter((event) => event.type === 'renamed')
  await vi.waitFor(() => expect(renames()).toHaveLength(1))
  const first = renames()[0]!
  for (let i = 0; i < 3; i++) await watcher.readSnapshot('document', disk)
  expect(renames()).toHaveLength(1)
  watcher.finishRename('document', first.observation)
  await watcher.readSnapshot('document', disk)
  expect(renames()).toHaveLength(2)
  const second = renames()[1]!
  watcher.finishRename('document', first.observation)
  await watcher.readSnapshot('document', disk)
  expect(renames()).toHaveLength(2)

  const known = await files.readTextFile(target)
  watcher.watch('document', target, known)
  const thirdPath = path.join(path.dirname(source), 'c.mmd')
  await fs.rename(target, thirdPath)
  await vi.waitFor(() => expect(renames()).toHaveLength(3))
  expect(renames()[2]!.observation.binding).not.toBe(second.observation.binding)
  watcher.finishRename('document', second.observation)
  await watcher.readSnapshot('document', disk)
  expect(renames()).toHaveLength(3)
})
