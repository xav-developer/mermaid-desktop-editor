import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { IPC, type SaveRequest, type SaveResult } from '@shared/ipc'
import { FileService } from '../../src/main/services/FileService'
import { DocumentRegistry } from '../../src/main/services/DocumentRegistry'
import type { AppContext } from '../../src/main/ipc/context'

const handlers = vi.hoisted(() => new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>())
vi.mock('electron', () => ({
  app: { getPath: () => '/documents' },
  ipcMain: {
    handle: (key: string, callback: (event: unknown, raw: unknown) => Promise<unknown>) =>
      handlers.set(key, callback)
  }
}))
import { openDocument, readDisk, registerDocHandlers } from '../../src/main/ipc/docHandlers'

let dir: string
let ctx: AppContext
const contents = { mainFrame: {} }
const event = { sender: contents, senderFrame: contents.mainFrame }
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-doc-handlers-'))
  handlers.clear()
  ctx = {
    files: new FileService(),
    registry: new DocumentRegistry(),
    watcher: { watch: vi.fn(), unwatch: vi.fn(), noteFileState: vi.fn() },
    dialogs: {
      saveDocument: vi.fn(async () => path.join(dir, 'target.mmd')),
      confirmOverwrite: vi.fn(async () => true)
    },
    settings: { addRecentFile: vi.fn() },
    recovery: { drop: vi.fn() },
    logger: { info: vi.fn(), error: vi.fn() },
    getWindow: () => ({ webContents: contents }),
    rebuildMenu: vi.fn()
  } as unknown as AppContext
  registerDocHandlers(ctx)
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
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

it('чтение конфликта использует формат документа, а не расширение canonical target', async () => {
  const target = path.join(dir, 'backing.mmd')
  const content = '# Title\r\n\n```mermaid\r\nflowchart TD\r\n```\n'
  await fs.writeFile(target, content)
  const file = await ctx.files.readTextFile(target, 'markdown')
  const record = ctx.registry.createRecord('markdown')
  ctx.registry.updateFromFile(record.docId, file, path.join(dir, 'alias.md'))
  expect(await readDisk(ctx, record.docId)).toMatchObject({ format: 'markdown', content })
})

it('IPC отклоняет другой renderer и subframe до файловых операций', () => {
  expect(() => handlers.get(IPC.docSave)!({ sender: {}, senderFrame: contents.mainFrame }, {})).toThrow(
    'Untrusted'
  )
  expect(() => handlers.get(IPC.docSave)!({ sender: contents, senderFrame: {} }, {})).toThrow('Untrusted')
})
