import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FSWatcher } from 'chokidar'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DiskSnapshot } from '@shared/ipc'
import { AppError } from '@shared/errors'
import { FileService, encodeContent, sha256 } from '../../src/main/services/FileService'
import { FileWatcher, findRenamedFile, type WatcherEvent } from '../../src/main/services/FileWatcher'
import { Logger } from '../../src/main/services/Logger'
import { SerialQueue } from '@shared/SerialQueue'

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

function checkNow(poll = true): void {
  const entries = Reflect.get(watcher, 'entries') as Map<string, unknown>
  const check = Reflect.get(watcher, 'check') as (entry: unknown, poll: boolean) => void
  check.call(watcher, entries.get('document'), poll)
}

it('замена ждёт чтения watcher, не читает собственный temp и сохраняет новое событие цели', async () => {
  const { source, files, known, native } = await fixture()
  const token = await watcher.beginWrite('document', source, known, sha256(Buffer.from('local')))
  const guard = watcher.replacementGuard(token, known)
  const tmp = `${source}.tmp`
  guard.trackTemporary(tmp)
  const reading = barrier(),
    resume = barrier()
  const read = files.readTextFile.bind(files)
  const order: string[] = []
  const spy = vi.spyOn(files, 'readTextFile').mockImplementationOnce(async (...args) => {
    reading.release()
    await resume.promise
    const file = await read(...args)
    order.push('read')
    return file
  })
  native.emit('change', source)
  await reading.promise
  const replacing = guard.exclusive(async () => {
    order.push('rename')
    native.emit('add', tmp)
    native.emit('unlink', tmp)
  })
  resume.release()
  await replacing
  expect(order).toEqual(['read', 'rename'])
  expect(spy).toHaveBeenCalledTimes(1)
  await guard.exclusive(async () => {
    await fs.writeFile(source, 'external')
    native.emit('change', source)
    expect(spy).toHaveBeenCalledTimes(1)
  })
  const replace = vi.fn(async () => undefined)
  await expect(guard.exclusive(replace)).rejects.toMatchObject({ code: 'SAVE_CONFLICT' })
  expect(replace).not.toHaveBeenCalled()
  const result = await watcher.finishWrite(token, false)
  expect(result.events).toMatchObject([{ type: 'changed', file: { content: 'external' } }])
})

it('нестабильный файл повторно проверяется poll при прежних size и mtime без native event', async () => {
  const { source, files, events, native, known } = await fixture()
  await native.close()
  const reading = vi.spyOn(files, 'readTextFile').mockRejectedValue(new AppError('OPEN_UNSTABLE'))
  checkNow(false)
  await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: 'error' })))
  expect(events.some((event) => event.type === 'missing' || event.type === 'changed')).toBe(false)
  reading.mockRestore()
  await fs.writeFile(source, 'next')
  const stat = vi.spyOn(files, 'statStrict').mockResolvedValue({
    exists: true,
    size: known.size,
    mtimeMs: known.mtimeMs
  })
  checkNow()
  await vi.waitFor(() =>
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'changed', file: expect.objectContaining({ content: 'next' }) })
    )
  )
  expect(stat).not.toHaveBeenCalled()
})

it('markUnverified применяется только к текущей binding', async () => {
  const { source, known } = await fixture()
  const observation = watcher.watch('document', source, known)
  const entries = Reflect.get(watcher, 'entries') as Map<string, { unverified: boolean }>
  expect(watcher.markUnverified('document', { ...observation, binding: observation.binding + 1 })).toBe(false)
  expect(entries.get('document')?.unverified).toBe(false)
  expect(watcher.markUnverified('document', observation)).toBe(true)
  expect(entries.get('document')?.unverified).toBe(true)
})

it('повторный poll не накапливается за медленным чтением и закрытие исключает публикацию', async () => {
  const { files, events, native } = await fixture()
  await native.close()
  const entered = barrier()
  const release = barrier()
  const read = files.readTextFile.bind(files)
  const reading = vi.spyOn(files, 'readTextFile').mockImplementation(async (...args) => {
    entered.release()
    await release.promise
    return read(...args)
  })
  checkNow(false)
  await entered.promise
  for (let i = 0; i < 10; i++) checkNow()
  watcher.unwatch('document')
  release.release()
  await vi.waitFor(() => expect(reading).toHaveReturnedTimes(1))
  expect(events).toEqual([])
})

it('native burst во время чтения объединяется, но следующая проверка видит последнюю версию', async () => {
  const { source, files, events, native } = await fixture()
  const listeners = ['change', 'add', 'unlink'].map((name) => native.listeners(name)[0] as () => void)
  await native.close()
  const entries = Reflect.get(watcher, 'entries') as Map<string, { metadataPoll?: NodeJS.Timeout }>
  clearInterval(entries.get('document')?.metadataPoll)
  const entered = barrier()
  const release = barrier()
  const blocked = barrier()
  const read = files.readTextFile.bind(files)
  const reading = vi.spyOn(files, 'readTextFile').mockImplementation(async (...args) => {
    const result = await read(...args)
    if (reading.mock.calls.length === 1) {
      entered.release()
      await release.promise
    }
    return result
  })
  const queued = vi.spyOn(SerialQueue.prototype, 'run')
  try {
    listeners[0]!()
    for (let i = 0; i < 300; i++) listeners[i % 3]!()
    await entered.promise
    await fs.writeFile(source, 'latest')
    for (let i = 0; i < 300; i++) listeners[i % 3]!()
    expect(queued).toHaveBeenCalledTimes(2)
    release.release()
    await vi.waitFor(() =>
      expect(events).toContainEqual(
        expect.objectContaining({ type: 'changed', file: expect.objectContaining({ content: 'latest' }) })
      )
    )
    expect(reading).toHaveBeenCalledTimes(2)
    const enteredAgain = barrier()
    const completed = barrier()
    reading.mockImplementationOnce(async (...args) => {
      const result = await read(...args)
      enteredAgain.release()
      await blocked.promise
      completed.release()
      return result
    })
    listeners[0]!()
    await enteredAgain.promise
    for (let i = 0; i < 300; i++) listeners[i % 3]!()
    const count = events.length
    watcher.unwatch('document')
    blocked.release()
    await completed.promise
    const queue = Reflect.get(watcher, 'queue') as SerialQueue
    await queue.run('document', async () => undefined)
    expect(events).toHaveLength(count)
    expect(reading).toHaveBeenCalledTimes(3)
  } finally {
    release.release()
    blocked.release()
    reading.mockRestore()
  }
})

it.each(['remove', 'rename'] as const)(
  'исчезновение parent (%s) подтверждает missing, а восстановление пути обнаруживается poll',
  async (operation) => {
    const { source, known, events, native } = await fixture()
    await native.close()
    const folder = path.dirname(source)
    if (operation === 'remove') await fs.rm(folder, { recursive: true })
    else await fs.rename(folder, `${folder}-moved`)
    checkNow()
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: 'missing' })))
    expect(events.filter((event) => event.type === 'error')).toEqual([])
    const token = await watcher.beginWrite('document', source, known, sha256(Buffer.from('new')))
    expect(token.entry.unverified).toBe(false)
    await watcher.finishWrite(token, false)
    checkNow()
    await fs.mkdir(folder)
    await fs.writeFile(source, 'returned')
    checkNow()
    await vi.waitFor(() =>
      expect(events).toContainEqual(
        expect.objectContaining({ type: 'appeared', file: expect.objectContaining({ content: 'returned' }) })
      )
    )
  }
)

it.each(['exists', 'EACCES', 'EIO'] as const)(
  'ENOENT от readdir не подтверждает отсутствие parent при проверке %s',
  async (state) => {
    const { source, known } = await fixture()
    const missing = Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    vi.spyOn(fs, 'lstat').mockRejectedValueOnce(missing)
    vi.spyOn(fs, 'readdir').mockRejectedValueOnce(missing)
    if (state !== 'exists')
      vi.spyOn(fs, 'stat').mockRejectedValueOnce(Object.assign(new Error(state), { code: state }))
    await expect(findRenamedFile(source, known.identity)).rejects.toMatchObject({
      code: state === 'exists' ? 'ENOENT' : state
    })
  }
)

it('путь, появившийся после проверки отсутствующего parent, не публикуется как missing', async () => {
  const { source, files, events, native } = await fixture()
  await native.close()
  const folder = path.dirname(source)
  await fs.rm(folder, { recursive: true })
  const stat = files.statStrict.bind(files)
  let calls = 0
  const checking = vi.spyOn(files, 'statStrict').mockImplementation(async (target) => {
    if (++calls === 2) {
      await fs.mkdir(folder)
      await fs.writeFile(source, 'returned')
    }
    return stat(target)
  })
  checkNow(false)
  await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: 'error' })))
  expect(events.some((event) => event.type === 'missing')).toBe(false)
  checking.mockRestore()
  checkNow()
  await vi.waitFor(() =>
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'changed', file: expect.objectContaining({ content: 'returned' }) })
    )
  )
})

it.each(['readdir', 'lstat'] as const)(
  'нестабильный rename и ошибка %s не публикуют удаление; poll повторяет поиск',
  async (failure) => {
    const { source, files, events, native } = await fixture()
    await native.close()
    const target = path.join(path.dirname(source), 'renamed.mmd')
    await fs.rename(source, target)
    const read = files.readTextFile.bind(files)
    const reading = vi.spyOn(files, 'readTextFile').mockImplementation(async (file, format) => {
      if (file === target) throw new AppError('OPEN_UNSTABLE')
      return read(file, format)
    })
    checkNow()
    await vi.waitFor(() => expect(events.filter((event) => event.type === 'error')).toHaveLength(1))
    expect(events.some((event) => event.type === 'missing')).toBe(false)
    reading.mockRestore()
    const error = Object.assign(new Error('I/O'), { code: 'EIO' })
    const search =
      failure === 'readdir'
        ? vi.spyOn(fs, 'readdir').mockRejectedValueOnce(error)
        : vi.spyOn(fs, 'lstat').mockRejectedValueOnce(error)
    checkNow()
    await vi.waitFor(() => expect(events.filter((event) => event.type === 'error')).toHaveLength(2))
    expect(events.some((event) => event.type === 'missing')).toBe(false)
    search.mockRestore()
    checkNow()
    await vi.waitFor(() =>
      expect(events).toContainEqual(
        expect.objectContaining({ type: 'renamed', file: expect.objectContaining({ realPath: target }) })
      )
    )
  }
)

it.each([
  'OPEN_UNSUPPORTED_EXT',
  'OPEN_BINARY',
  'OPEN_UTF16',
  'OPEN_NOT_UTF8',
  'OPEN_TOO_LARGE',
  'OPEN_IS_DIRECTORY'
] as const)('непригодный rename-кандидат %s подтверждает missing reason renamed без error', async (code) => {
  const { source, files, events, native } = await fixture()
  await native.close()
  const target = path.join(path.dirname(source), 'renamed.mmd')
  const originalRead = files.readTextFile.bind(files)
  const reading = vi.spyOn(files, 'readTextFile').mockImplementation(async (file, format) => {
    if (file === target) throw new AppError(code)
    return originalRead(file, format)
  })
  await fs.rename(source, target)
  checkNow()
  await vi.waitFor(() =>
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'missing', reason: 'renamed', path: source })
    )
  )
  expect(events.some((event) => event.type === 'error')).toBe(false)
  expect(events.some((event) => event.type === 'renamed')).toBe(false)
  expect(reading).toHaveBeenCalledWith(target)
  expect(await files.exists(source)).toBe(false)
})

it.each(['OPEN_UNSTABLE', 'OPEN_READ_FAILED'] as const)(
  'retryable ошибка rename-кандидата %s оставляет unverified без missing',
  async (code) => {
    const { source, files, events, native } = await fixture()
    await native.close()
    const target = path.join(path.dirname(source), 'renamed.mmd')
    const originalRead = files.readTextFile.bind(files)
    vi.spyOn(files, 'readTextFile').mockImplementation(async (file, format) => {
      if (file === target) throw new AppError(code)
      return originalRead(file, format)
    })
    await fs.rename(source, target)
    checkNow()
    await vi.waitFor(() =>
      expect(events).toContainEqual(
        expect.objectContaining({
          type: 'error',
          message: code === 'OPEN_UNSTABLE' ? new AppError(code).message : expect.any(String)
        })
      )
    )
    expect(events.some((event) => event.type === 'missing')).toBe(false)
    const entries = Reflect.get(watcher, 'entries') as Map<string, { unverified: boolean }>
    expect(entries.get('document')?.unverified).toBe(true)
  }
)

it('rename в неподдерживаемый .md подтверждает missing без бесконечной ошибки', async () => {
  const { source, events, native } = await fixture()
  await native.close()
  const target = path.join(path.dirname(source), 'renamed.md')
  await fs.rename(source, target)
  checkNow()
  await vi.waitFor(() =>
    expect(events).toContainEqual(expect.objectContaining({ type: 'missing', reason: 'renamed' }))
  )
  expect(events.some((event) => event.type === 'error')).toBe(false)
})

it('исчезающая запись каталога при поиске rename не даёт error и подтверждает missing', async () => {
  const { source, events, native } = await fixture()
  await native.close()
  const neighbor = path.join(path.dirname(source), 'vanished.tmp')
  await fs.writeFile(neighbor, 'temp')
  await fs.unlink(source)
  const lstat = fs.lstat.bind(fs)
  vi.spyOn(fs, 'lstat').mockImplementation((async (...args: Parameters<typeof fs.lstat>) => {
    if (args[0] === neighbor) throw Object.assign(new Error('vanished'), { code: 'ENOENT' })
    return lstat(...args)
  }) as typeof fs.lstat)
  checkNow()
  await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: 'missing' })))
  expect(events.some((event) => event.type === 'error')).toBe(false)
})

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
  const reading = vi.spyOn(files, 'readTextFile')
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
