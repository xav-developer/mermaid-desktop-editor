import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { IPC } from '@shared/ipc'
import type { AppContext } from '../../src/main/ipc/context'
import { DirectoryExplorer } from '../../src/main/services/DirectoryExplorer'

const handlers = vi.hoisted(() => new Map<string, (event: unknown, raw?: unknown) => Promise<unknown>>())
vi.mock('electron', () => ({
  ipcMain: {
    handle: (key: string, callback: (event: unknown, raw?: unknown) => Promise<unknown>) =>
      handlers.set(key, callback)
  }
}))
import { registerExplorerHandlers } from '../../src/main/ipc/explorerHandlers'
let dir: string
let explorer: DirectoryExplorer
let ctx: AppContext
const contents = { mainFrame: {} }
const event = { sender: contents, senderFrame: contents.mainFrame }
beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mde-explorer-ipc-')))
  explorer = new DirectoryExplorer(
    { rootPath: null, visible: false, width: 240 },
    () => {},
    async () => {}
  )
  ctx = {
    canMutate: vi.fn(() => true),
    getExplorer: () => explorer,
    getWindow: () => ({ webContents: contents }),
    dialogs: { openFolder: vi.fn(async () => dir) },
    registry: { get: vi.fn(() => ({ path: '/canonical.mmd' })) }
  } as unknown as AppContext
  handlers.clear()
  registerExplorerHandlers(ctx)
})
afterEach(async () => {
  await explorer.dispose()
  await fs.rm(dir, { recursive: true, force: true })
})
const invoke = (key: string, raw?: unknown, sender = event) =>
  Promise.resolve().then(() => handlers.get(key)!(sender, raw))

it('owner и mainFrame проверяются до dialog/filesystem; закрытое окно запрещено', async () => {
  await expect(
    invoke(IPC.explorerChoose, undefined, { sender: { mainFrame: {} }, senderFrame: {} })
  ).rejects.toThrow('Untrusted')
  await expect(invoke(IPC.explorerChoose, undefined, { sender: contents, senderFrame: {} })).rejects.toThrow(
    'Untrusted'
  )
  expect(ctx.dialogs.openFolder).not.toHaveBeenCalled()
  vi.mocked(ctx.canMutate).mockReturnValue(false)
  await expect(invoke(IPC.explorerState)).rejects.toThrow('Window closed')
})

it('runtime validation: traversal, root patch, malformed generation и чужой docId', async () => {
  for (const relativePath of [
    '../outside',
    'a/../b',
    '/absolute',
    ...(process.platform === 'win32' ? ['a\\b', 'C:/x'] : [])
  ]) {
    await expect(invoke(IPC.explorerRead, { generation: 0, relativePath })).rejects.toThrow('Invalid')
  }
  await expect(invoke(IPC.explorerRead, { generation: '0', relativePath: '' })).rejects.toThrow('Invalid')
  await expect(invoke(IPC.explorerPreferences, { rootPath: '/outside' })).rejects.toThrow('Invalid')
  await expect(invoke(IPC.explorerPreferences, { width: Infinity })).rejects.toThrow('Invalid')
  await expect(invoke(IPC.explorerIdentity, 'not-uuid')).rejects.toThrow('Invalid')
  await expect(invoke(IPC.explorerExternal, ['relative'])).rejects.toThrow('Invalid')
})

it('отмена chooser и ответ уничтоженного владельца не изменяют root', async () => {
  await explorer.choose(dir)
  const before = explorer.snapshot()
  vi.mocked(ctx.dialogs.openFolder).mockResolvedValueOnce(null)
  expect(await invoke(IPC.explorerChoose)).toEqual({ ok: false, canceled: true })
  expect(explorer.snapshot()).toEqual(before)
  let release!: (value: string) => void
  vi.mocked(ctx.dialogs.openFolder).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve
      })
  )
  const pending = invoke(IPC.explorerChoose)
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  vi.mocked(ctx.canMutate).mockReturnValue(false)
  release(dir)
  expect(await pending).toEqual({ ok: false, canceled: true })
  expect(explorer.snapshot()).toEqual(before)
})

it('external batch: первая папка по порядку, остальные notice, .md и остальные файлы сохраняют порядок', async () => {
  const a = path.join(dir, 'a')
  const b = path.join(dir, 'b')
  await fs.mkdir(a)
  await fs.mkdir(b)
  const markdown = path.join(dir, 'old.md')
  const mermaid = path.join(dir, 'new.mmd')
  await fs.writeFile(markdown, '')
  await fs.writeFile(mermaid, '')
  expect(await invoke(IPC.explorerExternal, [markdown, b, mermaid, a])).toMatchObject({
    files: [markdown, mermaid],
    ignoredFolders: 1,
    root: { ok: true, state: { rootPath: b } }
  })
  const before = explorer.snapshot()
  expect(await invoke(IPC.explorerExternal, [markdown])).toEqual({ files: [markdown], ignoredFolders: 0 })
  expect(explorer.snapshot()).toEqual(before)
})

it('недоступный первый кандидат не заменяется вторым; файлы всё равно возвращаются', async () => {
  const a = path.join(dir, 'a')
  const b = path.join(dir, 'b')
  await fs.mkdir(a)
  await fs.mkdir(b)
  await explorer.choose(dir)
  vi.spyOn(explorer, 'choose').mockResolvedValueOnce({ ok: false, error: 'unavailable' })
  const file = path.join(dir, 'keep.md')
  expect(await invoke(IPC.explorerExternal, [a, file, b])).toMatchObject({
    files: [file],
    ignoredFolders: 1,
    root: { ok: false, error: 'unavailable' }
  })
  expect(explorer.choose).toHaveBeenCalledTimes(1)
  expect(explorer.snapshot().rootPath).toBe(dir)
})
