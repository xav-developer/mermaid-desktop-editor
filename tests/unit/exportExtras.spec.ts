import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { IPC } from '@shared/ipc'
import { FileService } from '../../src/main/services/FileService'
import { DocumentRegistry } from '../../src/main/services/DocumentRegistry'
import type { AppContext } from '../../src/main/ipc/context'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>(),
  folder: '',
  capture: vi.fn()
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (key: string, handler: never) => mocks.handlers.set(key, handler) },
  clipboard: {},
  ClipboardItem: class {},
  dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [mocks.folder] }) }
}))
vi.mock('../../src/main/services/PngCapturer', () => ({ capturePng: mocks.capture }))
import { registerExportExtras } from '../../src/main/ipc/exportExtras'

const contents = { mainFrame: {} }
const event = { sender: contents, senderFrame: contents.mainFrame }
const call = (channel: string, raw: unknown) => mocks.handlers.get(channel)!(event, raw)
beforeEach(async () => {
  mocks.folder = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-cancel-capture-'))
  mocks.capture.mockReset()
  registerExportExtras({
    files: new FileService(),
    registry: new DocumentRegistry(),
    getWindow: () => ({ webContents: contents }),
    dialogs: { confirmExport: async () => true },
    logger: {}
  } as unknown as AppContext)
})
afterEach(async () => {
  await fs.rm(mocks.folder, { recursive: true, force: true })
})

it('отмена batch во время PNG capture сохраняет completed file и старый next target', async () => {
  const token = await call(IPC.exportBatchStart, { name: 'batch.md', format: 'png', overwrite: true })
  const image = { svg: '<svg/>', format: 'png', width: 28776, height: 59, scale: 1, background: null }
  mocks.capture.mockResolvedValueOnce({
    png: Buffer.from('completed'),
    width: 12000,
    height: 25,
    limited: true
  })
  expect(await call(IPC.exportBatchWrite, { token, index: 1, image })).toMatchObject({ ok: true })
  const next = path.join(mocks.folder, 'batch-block-002.png')
  await fs.writeFile(next, 'old next target')
  let finish!: () => void, entered!: () => void
  const capturing = new Promise<void>((resolve) => {
    entered = resolve
  })
  mocks.capture.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ png: Buffer.from('canceled') })
        entered()
      })
  )
  const pending = call(IPC.exportBatchWrite, { token, index: 2, image })
  await capturing
  await call(IPC.exportBatchEnd, token)
  finish()
  expect(await pending).toEqual({ ok: false, canceled: true })
  expect(await fs.readFile(next, 'utf8')).toBe('old next target')
  expect(await fs.readFile(path.join(mocks.folder, 'batch-block-001.png'), 'utf8')).toBe('completed')
  expect(await fs.readdir(mocks.folder)).toEqual(['batch-block-001.png', 'batch-block-002.png'])
})
