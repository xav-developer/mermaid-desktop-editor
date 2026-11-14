import { afterEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { RecoveryStore } from '../../src/main/services/RecoveryStore'
import type { Logger } from '../../src/main/services/Logger'
import { normalizeSettings } from '@shared/settings'
import { defaultBlockView } from '@shared/documentView'
import type { RecoveryWriteRequest } from '@shared/ipc'

const dirs: string[] = []
const logger = { error: vi.fn() } as unknown as Logger
const replacement = (docId: string): RecoveryWriteRequest => ({
  docId,
  path: null,
  format: 'mermaid',
  content: 'replacement',
  baseHash: null,
  mtimeMs: null,
  eol: 'lf',
  bom: false
})
async function fixture(extra: Record<string, unknown> = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-legacy-recovery-'))
  dirs.push(dir)
  const docId = randomUUID()
  const file = path.join(dir, `${docId}.json`)
  const content =
    '\uFEFF# Проза\r\n```mermaid\r\nA-->B\r\n```\n\n```mermaid\nC-->D\n```\n```mermaid\nunclosed'
  const entry = {
    docId,
    path: '/old.MD',
    format: 'markdown',
    content,
    eol: 'crlf',
    bom: true,
    savedAt: 1,
    sequence: 234,
    baseHash: 'a'.repeat(64),
    mtimeMs: 123,
    size: 456,
    unknown: { preserved: true },
    view: { ...defaultBlockView(), blocks: { source: content, entries: [] } },
    ...extra
  }
  const bytes = JSON.stringify(entry, null, 3) + '\n'
  await fs.writeFile(file, bytes)
  return { dir, file, entry, bytes, store: new RecoveryStore(dir, logger) }
}
afterEach(async () => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true })
})

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'write fail-closed: настоящий EACCES не разрешает overwrite legacy тем же id',
  async () => {
    const { store, file, entry, bytes, dir } = await fixture()
    const request = replacement(entry.docId)
    await expect(store.write(request)).rejects.toThrow('INVALID_REQUEST')
    await fs.chmod(file, 0o200)
    try {
      await expect(fs.readFile(file)).rejects.toMatchObject({ code: 'EACCES' })
      expect(await store.read(entry.docId)).toBeNull()
      await expect(store.write(request)).rejects.toMatchObject({ code: 'EACCES' })
      expect((await fs.stat(file)).mode & 0o777).toBe(0o200)
      expect(await fs.readdir(dir)).toEqual([`${entry.docId}.json`])
    } finally {
      await fs.chmod(file, 0o600)
    }
    expect(await fs.readFile(file, 'utf8')).toBe(bytes)
    await expect(store.write(request)).rejects.toThrow('INVALID_REQUEST')
  }
)

it.each(['EIO', 'EACCES'])('write fail-closed: ошибка read %s сохраняет bytes/mode', async (code) => {
  const { store, file, entry, bytes } = await fixture()
  await fs.chmod(file, 0o640)
  const mode = (await fs.stat(file)).mode
  const read = vi.spyOn(fs, 'readFile').mockRejectedValueOnce(Object.assign(new Error(code), { code }))
  await expect(store.write(replacement(entry.docId))).rejects.toMatchObject({ code })
  read.mockRestore()
  expect(await fs.readFile(file, 'utf8')).toBe(bytes)
  expect((await fs.stat(file)).mode).toBe(mode)
})

it('ошибка записи supported snapshot не запускает migration rewrite из write guard', async () => {
  const { store, file, entry, bytes } = await fixture({ format: undefined, path: '/old.mmd' })
  await fs.chmod(file, 0o640)
  const mode = (await fs.stat(file)).mode
  const open = vi
    .spyOn(fs, 'open')
    .mockRejectedValueOnce(Object.assign(new Error('EROFS'), { code: 'EROFS' }))
  await expect(store.write(replacement(entry.docId))).rejects.toMatchObject({ code: 'EROFS' })
  open.mockRestore()
  expect(await fs.readFile(file, 'utf8')).toBe(bytes)
  expect((await fs.stat(file)).mode).toBe(mode)
})

it.each([
  '{',
  'null',
  '[]',
  '{"content":"orphan","eol":"lf"}',
  { eol: 'invalid' },
  { path: 42, format: 'mermaid' },
  { path: null, format: { unknown: true } }
])('write fail-closed: повреждённая/неклассифицируемая запись %j', async (invalid) => {
  const { store, file, entry, dir } = await fixture()
  const bytes = typeof invalid === 'string' ? invalid : JSON.stringify({ ...entry, ...invalid })
  await fs.writeFile(file, bytes)
  await fs.chmod(file, 0o640)
  const mode = (await fs.stat(file)).mode
  await expect(store.write(replacement(entry.docId))).rejects.toThrow()
  expect(await fs.readFile(file, 'utf8')).toBe(bytes)
  expect((await fs.stat(file)).mode).toBe(mode)
  expect(await fs.readdir(dir)).toEqual([`${entry.docId}.json`])
})

it('ENOENT и supported existing без format: запись/очередь работают после отказа', async () => {
  const { store, file, entry } = await fixture({ format: undefined, path: '/old.mmd', view: undefined })
  const request = replacement(entry.docId)
  const read = vi
    .spyOn(fs, 'readFile')
    .mockRejectedValueOnce(Object.assign(new Error('EIO'), { code: 'EIO' }))
  const results = await Promise.allSettled([
    store.write(request),
    store.write({ ...request, content: 'next' })
  ])
  read.mockRestore()
  expect(results[0]).toMatchObject({ status: 'rejected', reason: { code: 'EIO' } })
  expect(results[1]).toEqual({ status: 'fulfilled', value: undefined })
  expect(await store.read(entry.docId)).toMatchObject({ content: 'next', restorable: true })
  await store.drop(entry.docId)
  await expect(fs.readFile(file)).rejects.toMatchObject({ code: 'ENOENT' })
  await store.write(request)
  expect(await store.read(entry.docId)).toMatchObject({ content: 'replacement', restorable: true })
})

it.each([
  { format: 'markdown', path: null },
  { format: 'markdown', path: '/old.mmd' },
  { format: undefined, path: '/old.Md' },
  { format: 'mermaid', path: '/old.md' },
  { format: 'future', path: null }
])('legacy $format/$path: list/read/prune/restart не переписывают bytes/metadata', async (extra) => {
  const { store, dir, file, entry, bytes } = await fixture(extra)
  expect(await store.list()).toEqual([
    expect.objectContaining({
      docId: entry.docId,
      restorable: false,
      recoveryPath: file
    })
  ])
  expect(await store.read(entry.docId)).toMatchObject({
    restorable: false,
    content: entry.content,
    eol: 'crlf',
    bom: true,
    sequence: 234
  })
  await store.prune()
  const restarted = new RecoveryStore(dir, logger)
  await restarted.list()
  await restarted.prune()
  await expect(
    restarted.write({
      docId: entry.docId,
      path: null,
      content: 'replacement',
      baseHash: null,
      mtimeMs: null,
      eol: 'lf',
      bom: false
    })
  ).rejects.toThrow('INVALID_REQUEST')
  expect(await fs.readFile(file, 'utf8')).toBe(bytes)
  await store.drop(entry.docId)
  await expect(fs.access(file)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('prune повторно проверяет eligibility в per-document queue после устаревшего list', async () => {
  const { store, file, entry } = await fixture({ format: 'mermaid', path: '/old.mmd', view: undefined })
  const list = store.list.bind(store)
  const bytes = JSON.stringify({ ...entry, format: 'markdown' })
  vi.spyOn(store, 'list').mockImplementationOnce(async () => {
    const stale = await list()
    await fs.writeFile(file, bytes)
    return stale
  })
  await store.prune()
  expect(await fs.readFile(file, 'utf8')).toBe(bytes)
})

it('legacy read/list не требуют записи даже при недоступном хранилище для записи', async () => {
  const { store, file, entry, bytes } = await fixture()
  const open = vi
    .spyOn(fs, 'open')
    .mockRejectedValue(Object.assign(new Error('read-only'), { code: 'EROFS' }))
  expect(await store.read(entry.docId)).toMatchObject({ restorable: false, content: entry.content })
  expect(await store.list()).toHaveLength(1)
  await store.prune()
  expect(open).not.toHaveBeenCalled()
  expect(await fs.readFile(file, 'utf8')).toBe(bytes)
})

it('7-дневный retention Mermaid и отсутствующий format остаются совместимыми', async () => {
  const { store, file, entry } = await fixture({ format: undefined, path: '/old.mmd', view: undefined })
  expect(await store.read(entry.docId)).toMatchObject({ format: 'mermaid', restorable: true })
  await store.prune()
  await expect(fs.access(file)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('settings фильтрует legacy paths/views по одному, не теряя допустимые документы', () => {
  const view = defaultBlockView()
  const result = normalizeSettings({
    recentFiles: ['/old.MD', '/a.mmd', '/b.mermaid'],
    session: {
      openPaths: ['/old.MD', '/a.mmd', '/b.mermaid'],
      activePath: '/old.MD',
      views: [
        { path: '/old.MD', view },
        { path: '/a.mmd', view },
        { path: '/b.mermaid', view: {} }
      ]
    }
  })
  expect(result.recentFiles).toEqual(['/a.mmd', '/b.mermaid'])
  expect(result.session).toEqual({
    openPaths: ['/a.mmd', '/b.mermaid'],
    activePath: null,
    views: [{ path: '/a.mmd', view }]
  })
})
