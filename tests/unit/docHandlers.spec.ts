import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { FSWatcher } from 'chokidar'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { IPC, EVENTS, type SaveRequest, type SaveResult } from '@shared/ipc'
import { FileService } from '../../src/main/services/FileService'
import { DocumentRegistry } from '../../src/main/services/DocumentRegistry'
import { FileWatcher } from '../../src/main/services/FileWatcher'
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
import {
  openDocument,
  readDisk,
  registerDocHandlers,
  publishWatcherEvent,
  diskSnapshot
} from '../../src/main/ipc/docHandlers'

let dir: string
let ctx: AppContext
let publicationErrors: unknown[]
let nativeCloses: Promise<void>[]
const contents = { mainFrame: {} }
const event = { sender: contents, senderFrame: contents.mainFrame }
beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mde-doc-handlers-')))
  handlers.clear()
  publicationErrors = []
  nativeCloses = []
  const close = FSWatcher.prototype.close
  vi.spyOn(FSWatcher.prototype, 'close').mockImplementation(function (this: FSWatcher) {
    const completion = close.call(this)
    nativeCloses.push(completion)
    return completion
  })
  ctx = {
    canMutate: () => true,
    beginMutation: () => () => {},
    files: new FileService(),
    registry: new DocumentRegistry(),
    dialogs: {
      showError: vi.fn(async () => undefined),
      openDocuments: vi.fn(async () => []),
      saveDocument: vi.fn(async () => path.join(dir, 'target.mmd')),
      confirmOverwrite: vi.fn(async () => true)
    },
    settings: { addRecentFile: vi.fn() },
    recovery: { drop: vi.fn() },
    logger: new Logger(path.join(dir, 'logs')),
    send: vi.fn(),
    getWindow: () => ({ webContents: contents }),
    rebuildMenu: vi.fn()
  } as unknown as AppContext
  ctx.watcher = new FileWatcher(ctx.files, ctx.logger, (docId, observation) => {
    void ctx.registry.operations
      .run(docId, () => publishWatcherEvent(ctx, docId, observation))
      .catch((error: unknown) => publicationErrors.push(error))
  })
  registerDocHandlers(ctx)
})

it.each(['md', 'MD', 'mD'])(
  'общая admission отклоняет .%s до read/registry/watch/recent',
  async (extension) => {
    const target = path.join(dir, `unsupported.${extension}`)
    await fs.writeFile(target, '# user text')
    const read = vi.spyOn(ctx.files, 'readTextFile')
    const watch = vi.spyOn(ctx.watcher, 'watch')
    expect(await openDocument(ctx, target, false)).toBeNull()
    expect(await handlers.get(IPC.docOpenPath)!(event, { path: target, silent: true })).toBeNull()
    expect(ctx.dialogs.showError).toHaveBeenCalledTimes(1)
    expect(ctx.dialogs.showError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        message: expect.stringContaining('.mmd')
      })
    )
    expect(read).not.toHaveBeenCalled()
    expect(watch).not.toHaveBeenCalled()
    expect(ctx.registry.all()).toEqual([])
    expect(ctx.settings.addRecentFile).not.toHaveBeenCalled()
    expect(await fs.readFile(target, 'utf8')).toBe('# user text')
  }
)

it('mixed OpenDialog продолжает допустимые файлы после Markdown', async () => {
  const paths = ['a.mmd', 'old.MD', 'b.mermaid'].map((name) => path.join(dir, name))
  for (const target of paths) await fs.writeFile(target, 'flowchart LR')
  vi.mocked(ctx.dialogs.openDocuments).mockResolvedValue(paths)
  expect(await handlers.get(IPC.docOpenDialog)!(event, {})).toMatchObject([
    { path: paths[0] },
    { path: paths[2] }
  ])
  expect(ctx.registry.all()).toHaveLength(2)
  expect(ctx.settings.addRecentFile).toHaveBeenCalledTimes(2)
})

it.each(['markdown', 'unknown', null])('docNew format=%s отклоняется до registry', (format) => {
  expect(() => handlers.get(IPC.docNew)!(event, { format, content: 'text' })).toThrow()
  expect(ctx.registry.all()).toEqual([])
})

it('canonical .MD закрыт для open/SaveAs/rebind/read/write, другие aliases допустимы', async () => {
  const markdown = path.join(dir, 'original.MD')
  const alias = path.join(dir, 'alias.mmd')
  const bytes = Buffer.from('\uFEFF# user\r\n```mermaid\nA-->B\n```\n')
  await fs.writeFile(markdown, bytes)
  await fs.symlink(markdown, alias)
  const reading = vi.spyOn(fs, 'readFile')
  expect(await openDocument(ctx, alias, true)).toBeNull()
  expect(reading).not.toHaveBeenCalled()
  const record = ctx.registry.createRecord()
  vi.mocked(ctx.dialogs.saveDocument).mockResolvedValue(alias)
  expect(
    await handlers.get(IPC.docSaveAs)!(event, {
      docId: record.docId,
      content: 'changed',
      eol: 'lf',
      bom: false
    })
  ).toMatchObject({ ok: false })
  vi.mocked(ctx.dialogs.openDocuments).mockResolvedValue([alias])
  expect(await handlers.get(IPC.docRebind)!(event, { docId: record.docId })).toBeNull()
  await expect(ctx.files.writeAtomic(alias, 'changed', 'lf', false)).rejects.toThrow()
  expect(await ctx.files.tryReadTextFile(alias)).toBeNull()
  expect(await fs.readFile(markdown)).toEqual(bytes)
  expect(record.path).toBeNull()
  const backing = path.join(dir, 'backing.txt'),
    allowed = path.join(dir, 'allowed.mermaid')
  await fs.writeFile(backing, 'flowchart LR')
  await fs.symlink(backing, allowed)
  expect(await openDocument(ctx, allowed, true)).toMatchObject({ content: 'flowchart LR', path: allowed })
})

it('SaveAs отвергает явный .md до ensureExtension; bare name получает .mmd', async () => {
  const record = ctx.registry.createRecord()
  const request = { docId: record.docId, content: 'flowchart LR', eol: 'lf', bom: false }
  vi.mocked(ctx.dialogs.saveDocument).mockResolvedValue(path.join(dir, 'name.MD'))
  expect(await handlers.get(IPC.docSaveAs)!(event, request)).toMatchObject({ ok: false })
  expect(await fs.readdir(dir)).not.toContain('name.MD.mmd')
  vi.mocked(ctx.dialogs.saveDocument).mockResolvedValue(path.join(dir, 'bare'))
  expect(await handlers.get(IPC.docSaveAs)!(event, request)).toMatchObject({
    ok: true,
    path: path.join(dir, 'bare.mmd')
  })
})
afterEach(async () => {
  const records = ctx.registry.all()
  ctx.watcher.dispose()
  await Promise.all(records.map(({ docId }) => ctx.registry.operations.run(docId, async () => undefined)))
  // Уже начатый rebind мог создать подписку до завершения registry.operations.
  ctx.watcher.dispose()
  await Promise.all(
    records.map(({ docId, path: target }) =>
      ctx.watcher.readSnapshot(docId, () => diskSnapshot(ctx, target ?? dir))
    )
  )
  await Promise.all(nativeCloses)
  await ctx.logger.flush()
  vi.restoreAllMocks()
  await fs.rm(dir, { recursive: true, force: true })
  expect(publicationErrors).toEqual([])
})

it('SaveAs dialog старого окна не пишет после close/reopen', async () => {
  const record = ctx.registry.createRecord()
  let resolve!: (path: string) => void
  vi.mocked(ctx.dialogs.saveDocument).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done
      })
  )
  const pending = handlers.get(IPC.docSaveAs)!(event, {
    docId: record.docId,
    content: 'new',
    eol: 'lf',
    bom: false
  })
  await vi.waitFor(() => expect(resolve).toBeTypeOf('function'))
  ctx.canMutate = () => false
  resolve(path.join(dir, 'late.mmd'))
  expect(await pending).toEqual({ ok: false, canceled: true })
  expect(await fs.readdir(dir)).not.toContain('late.mmd')
})

it('Save mutation удерживает drain до finishWrite; shutdown до write не меняет цель', async () => {
  const target = path.join(dir, 'drain.mmd')
  await fs.writeFile(target, 'old')
  const opened = await openDocument(ctx, target, false)
  const record = ctx.registry.getOrThrow(opened!.docId)
  let admitted = true
  let active = 0
  ctx.canMutate = () => admitted
  ctx.beginMutation = () => {
    active++
    return () => {
      active--
    }
  }
  const original = ctx.watcher.beginWrite.bind(ctx.watcher)
  vi.spyOn(ctx.watcher, 'beginWrite').mockImplementationOnce(async (...args) => {
    const result = await original(...args)
    expect(active).toBe(1)
    admitted = false
    return result
  })
  expect(
    await handlers.get(IPC.docSave)!(event, {
      docId: record.docId,
      content: 'new',
      eol: 'lf',
      bom: false,
      expectedHash: record.hash,
      expectedMtimeMs: record.mtimeMs
    })
  ).toEqual({ ok: false, canceled: true })
  expect(active).toBe(0)
  expect(await fs.readFile(target, 'utf8')).toBe('old')
})

it('shutdown не прерывает уже начатый Save и ждёт watcher completion', async () => {
  const target = path.join(dir, 'inflight.mmd')
  await fs.writeFile(target, 'old')
  const opened = await openDocument(ctx, target, false)
  const record = ctx.registry.getOrThrow(opened!.docId)
  let admitted = true
  let active = 0
  let finish!: () => void
  ctx.canMutate = () => admitted
  ctx.beginMutation = () => {
    active++
    return () => {
      active--
    }
  }
  const original = ctx.files.writeAtomic.bind(ctx.files)
  vi.spyOn(ctx.files, 'writeAtomic').mockImplementationOnce(async (...args) => {
    await new Promise<void>((resolve) => {
      finish = resolve
    })
    return original(...args)
  })
  const pending = handlers.get(IPC.docSave)!(event, {
    docId: record.docId,
    content: 'new',
    eol: 'lf',
    bom: false,
    expectedHash: record.hash,
    expectedMtimeMs: record.mtimeMs
  })
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  expect(active).toBe(1)
  admitted = false
  finish()
  expect(await pending).toMatchObject({ ok: true })
  expect(await fs.readFile(target, 'utf8')).toBe('new')
  expect(active).toBe(0)
})

it('повторное изменение диска после keep(D1) возвращает D2 без перезаписи', async () => {
  const target = path.join(dir, 'a.mmd')
  await fs.writeFile(target, 'D1')
  const d1 = await ctx.files.readTextFile(target)
  const record = ctx.registry.createRecord()
  ctx.registry.updateFromFile(record.docId, d1, target)
  await fs.writeFile(target, 'D2')
  const request: SaveRequest = {
    docId: record.docId,
    content: 'local',
    eol: 'lf',
    bom: false,
    expectedHash: d1.hash,
    expectedMtimeMs: d1.mtimeMs,
    format: 'mermaid'
  }
  const result = (await handlers.get(IPC.docSave)!(event, request)) as SaveResult
  expect(result).toMatchObject({ ok: false, code: 'CONFLICT', conflict: { content: 'D2' } })
  expect(await fs.readFile(target, 'utf8')).toBe('D2')
  expect(ctx.recovery.drop).not.toHaveBeenCalled()
})

it('две Save As на одну цель не записывают разные документы параллельно', async () => {
  const first = ctx.registry.createRecord()
  const second = ctx.registry.createRecord()
  let release!: () => void
  const barrier = new Promise<void>((resolve) => {
    release = resolve
  })
  const original = ctx.files.writeAtomic.bind(ctx.files)
  const writing = vi.spyOn(ctx.files, 'writeAtomic').mockImplementation(async (...args) => {
    await barrier
    return original(...args)
  })
  const request = { content: 'first', eol: 'lf', bom: false, format: 'mermaid' }
  const one = handlers.get(IPC.docSaveAs)!(event, { ...request, docId: first.docId })
  await vi.waitFor(() => expect(writing).toHaveBeenCalledTimes(1))
  const two = await handlers.get(IPC.docSaveAs)!(event, {
    ...request,
    content: 'second',
    docId: second.docId
  })
  expect(two).toMatchObject({ ok: false, code: 'CONFLICT' })
  release()
  expect(await one).toMatchObject({ ok: true })
  expect(await fs.readFile(path.join(dir, 'target.mmd'), 'utf8')).toBe('first')
  expect(ctx.registry.get(second.docId)?.path).toBeNull()
})

it('Save As повторно проверяет показанную версию после подтверждения перезаписи', async () => {
  const target = path.join(dir, 'target.mmd')
  await fs.writeFile(target, 'D1')
  const record = ctx.registry.createRecord()
  vi.spyOn(ctx.dialogs, 'confirmOverwrite').mockImplementation(async () => {
    await fs.writeFile(target, 'D2')
    return true
  })
  const result = await handlers.get(IPC.docSaveAs)!(event, {
    docId: record.docId,
    content: 'local',
    eol: 'lf',
    bom: false,
    format: 'mermaid'
  })
  expect(result).toMatchObject({ ok: false, code: 'CONFLICT' })
  expect(await fs.readFile(target, 'utf8')).toBe('D2')
  expect(record.path).toBeNull()
})

it('открытие цели во время Save As не создаёт второй документ с тем же путём', async () => {
  const target = path.join(dir, 'target.mmd')
  await fs.writeFile(target, 'disk')
  const record = ctx.registry.createRecord()
  let release!: () => void
  const barrier = new Promise<void>((resolve) => {
    release = resolve
  })
  const original = ctx.files.writeAtomic.bind(ctx.files)
  const writing = vi.spyOn(ctx.files, 'writeAtomic').mockImplementation(async (...args) => {
    await barrier
    return original(...args)
  })
  const saving = handlers.get(IPC.docSaveAs)!(event, {
    docId: record.docId,
    content: 'local',
    eol: 'lf',
    bom: false,
    format: 'mermaid'
  })
  await vi.waitFor(() => expect(writing).toHaveBeenCalledTimes(1))
  try {
    expect(await openDocument(ctx, target, true)).toBeNull()
    expect(ctx.registry.all()).toHaveLength(1)
  } finally {
    release()
    await saving
  }
  expect(await openDocument(ctx, target, true)).toMatchObject({ docId: record.docId, content: 'local' })
  expect(ctx.registry.all()).toHaveLength(1)
})

it('чтение конфликта поддерживает canonical target без Mermaid расширения', async () => {
  const target = path.join(dir, 'backing.txt')
  const content = 'flowchart TD\n A-->B\n'
  await fs.writeFile(target, content)
  const file = await ctx.files.readTextFile(target)
  const record = ctx.registry.createRecord()
  ctx.registry.updateFromFile(record.docId, file, path.join(dir, 'alias.mmd'))
  expect(await readDisk(ctx, record.docId)).toMatchObject({ format: 'mermaid', content })
})

it('IPC отклоняет другой renderer и subframe до файловых операций', () => {
  expect(() => handlers.get(IPC.docSave)!({ sender: {}, senderFrame: contents.mainFrame }, {})).toThrow(
    'Untrusted'
  )
  expect(() => handlers.get(IPC.docSave)!({ sender: contents, senderFrame: {} }, {})).toThrow('Untrusted')
})

function barrier() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

it.each(['reserved', 'throw'] as const)(
  'repair2: отклонённый rename (%s) повторяется без изменения candidate',
  async (failure) => {
    const source = path.join(dir, 'a.mmd'),
      target = path.join(dir, 'b.mmd')
    await fs.writeFile(source, 'base')
    const reading = vi.spyOn(ctx.files, 'tryReadTextFile')
    const opened = (await openDocument(ctx, source, true))!
    await vi.waitFor(() => expect(reading).toHaveBeenCalledWith(source, 'mermaid'))
    const reconcile = () =>
      ctx.watcher.readSnapshot(opened.docId, () => readDisk(ctx, opened.docId).then((disk) => disk!))
    await reconcile()
    const other = ctx.registry.createRecord()
    const release = ctx.registry.reserve(target, other.docId)!
    const fault = new Error('repair2 rebind failure')
    if (failure === 'throw')
      vi.spyOn(ctx.registry, 'reserve').mockImplementationOnce(() => {
        throw fault
      })
    try {
      await fs.rename(source, target)
      const before = await ctx.files.readTextFile(target)
      if (failure === 'reserved') {
        await vi.waitFor(() =>
          expect(ctx.send).toHaveBeenCalledWith(
            EVENTS.fileMissing,
            expect.objectContaining({ docId: opened.docId, reason: 'renamed' })
          )
        )
      } else {
        await vi.waitFor(() => expect(publicationErrors).toEqual([fault]))
        publicationErrors.splice(0)
      }
      expect(ctx.registry.get(opened.docId)?.path).toBe(source)
      release()
      for (let i = 0; i < 3; i++) {
        await reconcile()
        await ctx.registry.operations.run(opened.docId, async () => undefined)
      }
      expect(ctx.registry.get(opened.docId)?.path).toBe(target)
      expect(await ctx.files.readTextFile(target)).toMatchObject({
        hash: before.hash,
        mtimeMs: before.mtimeMs,
        identity: before.identity
      })
      expect(ctx.send).toHaveBeenCalledWith(
        EVENTS.fileRebound,
        expect.objectContaining({ oldPath: source, disk: expect.objectContaining({ path: target }) })
      )
      await externalWrite(target, 'external D2')
      await vi.waitFor(() =>
        expect(ctx.send).toHaveBeenCalledWith(
          EVENTS.fileChanged,
          expect.objectContaining({ path: target, content: 'external D2' })
        )
      )
    } finally {
      release()
    }
  }
)

async function externalWrite(target: string, content: string): Promise<void> {
  const temporary = `${target}.external`
  await fs.writeFile(temporary, content)
  await fs.rename(temporary, target)
}

it('snapshot, уже прочитанный до beginWrite, входит в Save outcome и публикуется один раз', async () => {
  const target = path.join(dir, 'observed.mmd')
  await fs.writeFile(target, 'base')
  const opened = (await openDocument(ctx, target, true))!
  const checking = barrier(),
    proceed = barrier()
  const originalHash = ctx.files.hashFile.bind(ctx.files)
  vi.spyOn(ctx.files, 'hashFile').mockImplementationOnce(async (file) => {
    const hash = await originalHash(file)
    checking.release()
    await proceed.promise
    return hash
  })
  const log = vi.spyOn(ctx.logger, 'info')
  const saving = handlers.get(IPC.docSave)!(event, {
    docId: opened.docId,
    content: 'sent',
    eol: 'lf',
    bom: false,
    format: 'mermaid',
    expectedHash: opened.hash,
    expectedMtimeMs: opened.mtimeMs
  })
  try {
    await checking.promise
    await externalWrite(target, 'external snapshot')
    // stat и чтение bytes могут пересечь rename; содержимое snapshot проверяется в outcome ниже.
    await vi.waitFor(() =>
      expect(log).toHaveBeenCalledWith(
        'watch.changed',
        expect.objectContaining({ docId: opened.docId.slice(0, 8) })
      )
    )
    proceed.release()
    const result = (await saving) as SaveResult
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Save failed')
    expect(result.watch?.events).toContainEqual(
      expect.objectContaining({
        type: 'changed',
        event: expect.objectContaining({ content: 'external snapshot' })
      })
    )
    await ctx.registry.operations.run(opened.docId, async () => undefined)
    const sent = vi
      .mocked(ctx.send)
      .mock.calls.filter(
        ([channel, payload]) =>
          channel === EVENTS.fileChanged && (payload as { content: string }).content === 'external snapshot'
      )
    expect(sent).toHaveLength(1)
    expect(await fs.readFile(target, 'utf8')).toBe('sent')
  } finally {
    proceed.release()
    await saving
  }
})

it('Save As сохраняет наблюдения до завершения recent-files, а не только writeAtomic', async () => {
  const target = path.join(dir, 'target.mmd')
  const record = ctx.registry.createRecord()
  const committed = barrier(),
    completion = barrier()
  vi.spyOn(ctx.settings, 'addRecentFile').mockImplementationOnce(async () => {
    committed.release()
    await completion.promise
  })
  const log = vi.spyOn(ctx.logger, 'info')
  const saving = handlers.get(IPC.docSaveAs)!(event, {
    docId: record.docId,
    content: 'sent',
    eol: 'lf',
    bom: false,
    format: 'mermaid'
  })
  try {
    await committed.promise
    await externalWrite(target, 'late external')
    await vi.waitFor(() =>
      expect(log).toHaveBeenCalledWith(
        'watch.changed',
        expect.objectContaining({ docId: record.docId.slice(0, 8) })
      )
    )
    completion.release()
    expect(await saving).toMatchObject({
      ok: true,
      watch: {
        events: [expect.objectContaining({ event: expect.objectContaining({ content: 'late external' }) })]
      }
    })
    expect(await fs.readFile(target, 'utf8')).toBe('late external')
  } finally {
    completion.release()
    await saving
  }
})

it('удаление сразу после создания файла через Save As остаётся наблюдаемым', async () => {
  const target = path.join(dir, 'target.mmd')
  const record = ctx.registry.createRecord()
  expect(
    await handlers.get(IPC.docSaveAs)!(event, {
      docId: record.docId,
      content: 'sent',
      eol: 'lf',
      bom: false,
      format: 'mermaid'
    })
  ).toMatchObject({ ok: true })
  await fs.rm(target)
  await vi.waitFor(() =>
    expect(ctx.send).toHaveBeenCalledWith(
      EVENTS.fileMissing,
      expect.objectContaining({ docId: record.docId })
    )
  )
})

it('отмена Save As сохраняет наблюдаемое изменение исходной привязки', async () => {
  const source = path.join(dir, 'source.mmd')
  await fs.writeFile(source, 'base')
  const opened = (await openDocument(ctx, source, true))!
  const choosing = barrier(),
    cancel = barrier()
  vi.spyOn(ctx.dialogs, 'saveDocument').mockImplementationOnce(async () => {
    choosing.release()
    await cancel.promise
    return null
  })
  const log = vi.spyOn(ctx.logger, 'info')
  const saving = handlers.get(IPC.docSaveAs)!(event, {
    docId: opened.docId,
    content: 'local',
    eol: 'lf',
    bom: false,
    format: 'mermaid'
  })
  try {
    await choosing.promise
    await fs.writeFile(source, 'external D2')
    await vi.waitFor(() =>
      expect(log).toHaveBeenCalledWith('watch.changed', { docId: opened.docId.slice(0, 8), size: 11 })
    )
    cancel.release()
    expect(await saving).toEqual({ ok: false, canceled: true })
    await ctx.registry.operations.run(opened.docId, async () => undefined)
    expect(ctx.send).toHaveBeenCalledWith(
      EVENTS.fileChanged,
      expect.objectContaining({ path: source, content: 'external D2' })
    )
    expect(ctx.registry.get(opened.docId)?.path).toBe(source)
    expect(await fs.readFile(source, 'utf8')).toBe('external D2')
  } finally {
    cancel.release()
    await saving
  }
})

it('Save As освобождает reservation даже при ошибке final reconcile', async () => {
  const record = ctx.registry.createRecord()
  const target = path.join(dir, 'target.mmd')
  vi.spyOn(ctx.files, 'writeAtomic').mockRejectedValueOnce(new Error('write failed'))
  const original = ctx.watcher.finishWrite.bind(ctx.watcher)
  vi.spyOn(ctx.watcher, 'finishWrite').mockImplementationOnce(async (...args) => {
    await original(...args)
    throw new Error('reconcile failed')
  })
  await expect(
    handlers.get(IPC.docSaveAs)!(event, {
      docId: record.docId,
      content: 'local',
      eol: 'lf',
      bom: false,
      format: 'mermaid'
    })
  ).rejects.toThrow('reconcile failed')
  expect(ctx.registry.isReserved(target)).toBe(false)
  expect(record.path).toBeNull()
  expect(await ctx.files.exists(target)).toBe(false)
})

it('Save после подтверждения CONFLICT snapshot не считает этот же snapshot новым внешним изменением', async () => {
  const target = path.join(dir, 'confirmed.mmd')
  await fs.writeFile(target, 'base')
  const watcherRead = vi.spyOn(ctx.files, 'tryReadTextFile')
  const opened = (await openDocument(ctx, target, true))!
  await vi.waitFor(() => expect(watcherRead).toHaveBeenCalledWith(target, 'mermaid'))
  await ctx.watcher.readSnapshot(opened.docId, () => readDisk(ctx, opened.docId).then((disk) => disk!))
  await fs.writeFile(target, 'D1')
  const request = {
    docId: opened.docId,
    content: 'local',
    eol: 'lf',
    bom: false,
    format: 'mermaid',
    expectedHash: opened.hash,
    expectedMtimeMs: opened.mtimeMs
  }
  const conflict = (await handlers.get(IPC.docSave)!(event, request)) as SaveResult
  expect(conflict).toMatchObject({ ok: false, code: 'CONFLICT', conflict: { content: 'D1' } })
  if (conflict.ok || conflict.canceled || !conflict.conflict) throw new Error('Expected conflict')
  const result = (await handlers.get(IPC.docSave)!(event, {
    ...request,
    expectedHash: conflict.conflict.hash,
    expectedMtimeMs: conflict.conflict.mtimeMs
  })) as SaveResult
  expect(result).toMatchObject({ ok: true, watch: { events: [] } })
  expect(await fs.readFile(target, 'utf8')).toBe('local')
})

it.each(['appeared', 'rebound'] as const)(
  'реальное %s после own rename не теряется при ошибке/успехе Save',
  async (transition) => {
    const source = path.join(dir, 'source.mmd'),
      moved = path.join(dir, 'moved.mmd')
    await fs.writeFile(source, 'base')
    const opened = (await openDocument(ctx, source, true))!
    const reached = barrier(),
      completion = barrier()
    const originalRename = fs.rename.bind(fs)
    const rename = vi.spyOn(fs, 'rename').mockImplementation(async (...args) => {
      await originalRename(...args)
      if (String(args[1]) === source) {
        reached.release()
        await completion.promise
      }
    })
    const log = vi.spyOn(ctx.logger, 'info')
    const saving = handlers.get(IPC.docSave)!(event, {
      docId: opened.docId,
      content: 'own snapshot',
      eol: 'lf',
      bom: false,
      format: 'mermaid',
      expectedHash: opened.hash,
      expectedMtimeMs: opened.mtimeMs
    })
    try {
      await reached.promise
      await vi.waitFor(() =>
        expect(log).toHaveBeenCalledWith('watch.changed', { docId: opened.docId.slice(0, 8), size: 12 })
      )
      if (transition === 'appeared') {
        await fs.rm(source)
        await vi.waitFor(() =>
          expect(log).toHaveBeenCalledWith('watch.missing', { docId: opened.docId.slice(0, 8) })
        )
        await fs.writeFile(source, 'own snapshot')
        await vi.waitFor(() =>
          expect(
            log.mock.calls.filter(([name, data]) => name === 'watch.changed' && data?.['size'] === 12)
          ).toHaveLength(2)
        )
      } else {
        const read = vi.spyOn(ctx.files, 'tryReadTextFile')
        await fs.rename(source, moved)
        // Ожидание реального чтения candidate, затем barrier той же очереди классификации.
        await vi.waitFor(() => expect(read).toHaveBeenCalledWith(moved))
        await ctx.watcher.readSnapshot(opened.docId, () => readDisk(ctx, opened.docId).then((disk) => disk!))
      }
      completion.release()
      const result = (await saving) as SaveResult
      if (transition === 'appeared') {
        expect(result).toMatchObject({
          ok: true,
          watch: {
            events: [
              expect.objectContaining({ type: 'missing' }),
              expect.objectContaining({
                type: 'appeared',
                event: expect.objectContaining({ content: 'own snapshot' })
              })
            ]
          }
        })
        expect(await fs.readFile(source, 'utf8')).toBe('own snapshot')
      } else {
        expect(result.ok).toBe(false)
        expect(ctx.send).toHaveBeenCalledWith(
          EVENTS.fileRebound,
          expect.objectContaining({
            oldPath: source,
            disk: expect.objectContaining({ path: moved, content: 'own snapshot' })
          })
        )
        expect(ctx.registry.get(opened.docId)?.path).toBe(moved)
        expect(await fs.readFile(moved, 'utf8')).toBe('own snapshot')
      }
    } finally {
      completion.release()
      await saving
      rename.mockRestore()
    }
  }
)

for (const operation of ['save', 'saveAsSame', 'saveAsNew'] as const) {
  it.each(['own', 'external', 'missing', 'failure'] as const)(
    `${operation}: реальные rename/read до завершения Save, %s`,
    async (scenario) => {
      const source = path.join(dir, 'source.mmd')
      await fs.writeFile(source, 'base')
      const opened = (await openDocument(ctx, source, true))!
      const target = operation === 'saveAsNew' ? path.join(dir, 'target.mmd') : source
      vi.spyOn(ctx.dialogs, 'saveDocument').mockResolvedValue(target)
      const reached = barrier(),
        completion = barrier()
      let ownMtimeMs: number | undefined
      const originalRename = fs.rename.bind(fs)
      const rename = vi.spyOn(fs, 'rename').mockImplementation(async (...args) => {
        await originalRename(...args)
        if (String(args[1]) === target && String(args[0]).endsWith('.tmp')) {
          ownMtimeMs = (await fs.stat(target)).mtimeMs
          reached.release()
          await completion.promise
          if (scenario === 'failure') throw Object.assign(new Error('fault after rename'), { code: 'EACCES' })
        }
      })
      const log = vi.spyOn(ctx.logger, 'info')
      const snapshots: string[] = []
      const originalRead = ctx.files.tryReadTextFile.bind(ctx.files)
      vi.spyOn(ctx.files, 'tryReadTextFile').mockImplementation(async (...args) => {
        const file = await originalRead(...args)
        if (args[0] === target && file) snapshots.push(file.content)
        return file
      })
      const request = {
        docId: opened.docId,
        content: 'own\nsnapshot',
        eol: 'crlf',
        bom: true,
        format: 'mermaid',
        expectedHash: opened.hash,
        expectedMtimeMs: opened.mtimeMs
      }
      const saving = handlers.get(operation === 'save' ? IPC.docSave : IPC.docSaveAs)!(event, request)
      const observed = async (content: string) => {
        await vi.waitFor(() => expect(snapshots).toContain(content))
        // Это та же очередь чтений, не задержка по времени: классификация уже закончилась.
        await ctx.watcher.readSnapshot(opened.docId, () => readDisk(ctx, opened.docId).then((disk) => disk!))
      }
      try {
        await reached.promise
        await observed('own\nsnapshot')
        expect(ctx.send).not.toHaveBeenCalledWith(EVENTS.fileChanged, expect.anything())
        if (scenario === 'external') {
          await externalWrite(target, 'D1')
          await observed('D1')
          await externalWrite(target, 'external D2')
          await observed('external D2')
        } else if (scenario === 'missing') {
          await fs.rm(target)
        }
        completion.release()
        const result = (await saving) as SaveResult
        if (scenario === 'failure' || scenario === 'missing') {
          expect(result.ok).toBe(false)
          if (scenario === 'missing') {
            // Для нового файла chokidar может объединить add→unlink; final reconcile
            // всё равно обязан прочитать отсутствие до завершения операции.
            expect(log).toHaveBeenCalledWith('watch.missing', { docId: opened.docId.slice(0, 8) })
            expect(await ctx.files.exists(target)).toBe(false)
          }
          if (operation !== 'saveAsNew')
            expect(ctx.send).toHaveBeenCalledWith(
              scenario === 'missing' ? EVENTS.fileMissing : EVENTS.fileChanged,
              expect.objectContaining({ docId: opened.docId })
            )
          expect(ctx.registry.get(opened.docId)?.path).toBe(source)
        } else {
          expect(result.ok).toBe(true)
          if (!result.ok) throw new Error('Save failed')
          expect(result.size).toBe(Buffer.byteLength('\uFEFFown\r\nsnapshot'))
          expect(result.mtimeMs).toBe(ownMtimeMs)
          expect(
            result.watch?.events.map((item) => ('content' in item.event ? item.event.content : null))
          ).toEqual(scenario === 'external' ? ['D1', 'external D2'] : [])
          expect(await fs.readFile(target, 'utf8')).toBe(
            scenario === 'external' ? 'external D2' : '\uFEFFown\r\nsnapshot'
          )
          expect(ctx.registry.get(opened.docId)?.hash).toBe(
            scenario === 'external' ? (await ctx.files.readTextFile(target)).hash : result.hash
          )
        }
      } finally {
        completion.release()
        await saving
        rename.mockRestore()
      }
    }
  )
}
