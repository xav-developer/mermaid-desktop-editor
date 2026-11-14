import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { IPC } from '@shared/ipc'
import { FileService } from '../../src/main/services/FileService'
import { DocumentRegistry } from '../../src/main/services/DocumentRegistry'
import type { AppContext } from '../../src/main/ipc/context'
import { ERROR_MESSAGES } from '@shared/errors'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>(),
  folder: '',
  confirm: vi.fn(),
  clipboard: vi.fn()
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (key: string, handler: never) => mocks.handlers.set(key, handler) },
  clipboard: { write: mocks.clipboard, has: async () => true },
  ClipboardItem: class {},
  dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [mocks.folder] }) }
}))
import { registerExportExtras } from '../../src/main/ipc/exportExtras'
import { registerExportHandlers } from '../../src/main/ipc/exportHandlers'

const contents = { mainFrame: {} }
const win = { webContents: contents }
const event = { sender: contents, senderFrame: contents.mainFrame }
const call = (channel: string, raw: unknown) => mocks.handlers.get(channel)!(event, raw)
let ctx: AppContext
let cancel: () => void
let admitted: boolean
let active: number
beforeEach(async () => {
  mocks.folder = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-cancel-svg-'))
  mocks.confirm.mockReset().mockResolvedValue(true)
  mocks.clipboard.mockReset().mockResolvedValue(undefined)
  admitted = true
  active = 0
  ctx = {
    files: new FileService(),
    registry: new DocumentRegistry(),
    getWindow: () => win,
    canMutate: () => admitted,
    beginMutation: () => {
      active++
      return () => {
        active--
      }
    },
    dialogs: { confirmExport: mocks.confirm, saveExport: vi.fn() },
    logger: { info: vi.fn(), warn: vi.fn() }
  } as unknown as AppContext
  cancel = registerExportExtras(ctx)
  registerExportHandlers(ctx)
})
afterEach(async () => {
  await fs.rm(mocks.folder, { recursive: true, force: true })
})

it('отмена batch перед commit сохраняет completed file, старую цель и освобождает reservation', async () => {
  const token = await call(IPC.exportBatchStart, { name: 'batch.md', overwrite: true })
  const image = { svg: '<svg><text>готово</text></svg>' }
  expect(await call(IPC.exportBatchWrite, { token, index: 1, image })).toMatchObject({ ok: true })
  const next = path.join(mocks.folder, 'batch-block-002.svg')
  await fs.writeFile(next, 'old next target')
  let finish!: (value: boolean) => void
  mocks.confirm.mockImplementationOnce(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve
      })
  )
  const pending = call(IPC.exportBatchWrite, { token, index: 2, image })
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  await call(IPC.exportBatchEnd, token)
  finish(true)
  expect(await pending).toEqual({ ok: false, canceled: true })
  expect(await fs.readFile(next, 'utf8')).toBe('old next target')
  expect(await fs.readFile(path.join(mocks.folder, 'batch-block-001.svg'), 'utf8')).toBe(image.svg)
  expect(await fs.readdir(mocks.folder)).toEqual(['batch-block-001.svg', 'batch-block-002.svg'])
  expect(ctx.registry.isReserved(next)).toBe(false)
  expect(active).toBe(0)
})

it('начатая atomic mutation завершается после shutdown, следующая запись не начинается', async () => {
  const token = await call(IPC.exportBatchStart, { name: 'batch.md', overwrite: true })
  const image = { svg: '<svg/>' }
  const original = ctx.files.writeBinaryAtomic.bind(ctx.files)
  let finish!: () => void
  vi.spyOn(ctx.files, 'writeBinaryAtomic').mockImplementation(async (...args) => {
    await new Promise<void>((resolve) => {
      finish = resolve
    })
    return original(...args)
  })
  const pending = call(IPC.exportBatchWrite, { token, index: 1, image })
  await vi.waitFor(() => expect(active).toBe(1))
  admitted = false
  cancel()
  expect(active).toBe(1)
  finish()
  expect(await pending).toMatchObject({ ok: true })
  expect(active).toBe(0)
  expect(await fs.readFile(path.join(mocks.folder, 'batch-block-001.svg'), 'utf8')).toBe(image.svg)
  expect(await call(IPC.exportBatchWrite, { token, index: 2, image })).toMatchObject({ ok: false })
  expect(ctx.files.writeBinaryAtomic).toHaveBeenCalledTimes(1)
})

it('legacy PNG payload не считается SVG ни в одном export entry point', async () => {
  const image = { svg: '<svg/>', suggestedName: 'legacy.png', format: 'png' }
  expect(await call(IPC.exportSvg, image)).toMatchObject({ ok: false, code: 'INVALID' })
  expect(await call(IPC.exportClipboard, image)).toMatchObject({ ok: false })
  await expect(
    call(IPC.exportBatchStart, { name: 'legacy', format: 'png', overwrite: true })
  ).rejects.toThrow()
  const token = await call(IPC.exportBatchStart, { name: 'legacy', overwrite: true })
  expect(await call(IPC.exportBatchWrite, { token, index: 1, image })).toMatchObject({ ok: false })
  expect(mocks.clipboard).not.toHaveBeenCalled()
  expect(await fs.readdir(mocks.folder)).toEqual([])
  expect(mocks.handlers.has('export:png')).toBe(false)
  expect(mocks.handlers.has('export:displayScale')).toBe(false)
})

it('clipboard failure возвращает ошибку, SVG сохраняет native format', async () => {
  expect(await call(IPC.exportClipboard, { svg: '<svg/>' })).toEqual({ ok: true })
  mocks.clipboard.mockRejectedValueOnce(new Error('clipboard unavailable'))
  expect(await call(IPC.exportClipboard, { svg: '<svg/>' })).toMatchObject({ ok: false })
})

it('одиночный SVG: сохранение, отмена диалога/overwrite и ошибка записи', async () => {
  const target = path.join(mocks.folder, 'diagram.svg')
  const request = { suggestedName: 'diagram.svg', svg: '<svg/>' }
  vi.mocked(ctx.dialogs.saveExport).mockResolvedValue(target)
  expect(await call(IPC.exportSvg, request)).toMatchObject({ ok: true, path: target })
  expect(await fs.readFile(target, 'utf8')).toBe(request.svg)
  mocks.confirm.mockResolvedValueOnce(false)
  expect(await call(IPC.exportSvg, { ...request, svg: '<svg><g/></svg>' })).toEqual({
    ok: false,
    canceled: true
  })
  expect(await fs.readFile(target, 'utf8')).toBe(request.svg)
  vi.mocked(ctx.dialogs.saveExport).mockResolvedValueOnce(null)
  expect(await call(IPC.exportSvg, request)).toEqual({ ok: false, canceled: true })
  vi.spyOn(ctx.files, 'writeBinaryAtomic').mockRejectedValueOnce(new Error('disk unavailable'))
  expect(await call(IPC.exportSvg, request)).toMatchObject({ ok: false, code: 'EXPORT_WRITE_FAILED' })
  expect(await fs.readFile(target, 'utf8')).toBe(request.svg)
  expect(ctx.registry.isReserved(target)).toBe(false)
  expect(active).toBe(0)
})

it('single IPC: canonical .MD вне registry возвращает EXPORT_WRITE_FAILED, не canceled', async () => {
  const target = path.join(await fs.realpath(mocks.folder), 'closed.MD')
  const alias = path.join(mocks.folder, 'diagram.svg')
  const bytes = Buffer.from('\uFEFF# Markdown\r\nсохранить\r\n')
  await fs.writeFile(target, bytes)
  await fs.symlink(target, alias)
  vi.mocked(ctx.dialogs.saveExport).mockResolvedValue(alias)
  expect(ctx.registry.all()).toEqual([])
  expect(await call(IPC.exportSvg, { suggestedName: 'diagram.svg', svg: '<svg/>' })).toEqual({
    ok: false,
    code: 'EXPORT_WRITE_FAILED',
    message: ERROR_MESSAGES.EXPORT_WRITE_FAILED
  })
  expect(mocks.confirm).not.toHaveBeenCalled()
  expect(await fs.readFile(target)).toEqual(bytes)
  expect(await fs.readlink(alias)).toBe(target)
  expect(ctx.registry.isReserved(target)).toBe(false)
  expect(active).toBe(0)
})

it.each([false, true])(
  'batch IPC overwrite=%s: .Md — ошибка, busy снят, used сохранён',
  async (overwrite) => {
    const target = path.join(await fs.realpath(mocks.folder), 'closed.Md')
    const alias = path.join(mocks.folder, 'diagram-block-001.svg')
    const bytes = Buffer.from('\uFEFF# Markdown\r\nсохранить\r\n')
    await fs.writeFile(target, bytes)
    await fs.symlink(target, alias)
    const token = await call(IPC.exportBatchStart, { name: 'diagram.mmd', overwrite })
    const image = { svg: '<svg/>' }
    expect(ctx.registry.all()).toEqual([])
    expect(await call(IPC.exportBatchWrite, { token, index: 1, image })).toEqual({
      ok: false,
      code: 'EXPORT_FAILED',
      message: ERROR_MESSAGES.EXPORT_WRITE_FAILED
    })
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(await fs.readFile(target)).toEqual(bytes)
    expect(await fs.readlink(alias)).toBe(target)
    expect(ctx.registry.isReserved(target)).toBe(false)
    expect(active).toBe(0)
    expect((await fs.readdir(mocks.folder)).sort()).toEqual(['closed.Md', 'diagram-block-001.svg'])
    expect(await call(IPC.exportBatchWrite, { token, index: 1, image })).toEqual({
      ok: false,
      code: 'INVALID',
      message: ERROR_MESSAGES.INVALID_REQUEST
    })
    expect(await call(IPC.exportBatchWrite, { token, index: 2, image })).toMatchObject({ ok: true, size: 6 })
    const next = path.join(mocks.folder, 'diagram-block-002.svg')
    expect(await fs.readFile(next, 'utf8')).toBe(image.svg)
    expect(ctx.registry.isReserved(await fs.realpath(next))).toBe(false)
    expect(active).toBe(0)
    await call(IPC.exportBatchEnd, token)
  }
)
