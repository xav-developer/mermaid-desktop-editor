import { afterEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import os from 'node:os'
import { SettingsStore } from '../../src/main/services/SettingsStore'
import { RecoveryStore } from '../../src/main/services/RecoveryStore'
import type { Logger } from '../../src/main/services/Logger'
import { defaultBlockView } from '@shared/documentView'
import { MAX_FILE_BYTES, MAX_RECOVERY_BYTES } from '@shared/constants'
import { validateDocumentView, validateSessionState } from '@shared/validators'
import { normalizeSettings } from '@shared/settings'

const sentinel = 'PRIVATE_SOURCE_SENTINEL_51c2'
const source = `# ${sentinel}\r\n\n\`\`\`mermaid\nflowchart TD\n A-->B\n\`\`\`\n`
const view = { ...defaultBlockView(), preview: { mode: 'manual' as const, zoom: 2, x: 4, y: 5 } }
const legacy = () => ({ ...view, blockIndex: 0, blocks: { source, entries: [{ id: 'runtime-id', view }] } })
const provenance = () => ({
  version: 1,
  sourceHash: createHash('sha256').update(source).digest('hex'),
  sourceBytes: Buffer.byteLength(source),
  blockCount: 1,
  entries: [{ index: 0, view }]
})
const dirs: string[] = []
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as Logger
async function directory() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-view-migration-'))
  dirs.push(dir)
  return dir
}
afterEach(async () => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true })
})

describe('N11: migration реальных JSON файлов', () => {
  it('немедленно удаляет plaintext из settings, сохраняет fingerprint/view и mode0600', async () => {
    const dir = await directory(),
      file = path.join(dir, 'settings.json')
    await fs.writeFile(
      file,
      JSON.stringify({
        session: {
          openPaths: ['/work.mmd'],
          activePath: '/work.mmd',
          views: [{ path: '/work.mmd', view: legacy() }]
        }
      }),
      { mode: 0o644 }
    )
    const settings = await new SettingsStore(file, logger).load()
    const raw = await fs.readFile(file, 'utf8')
    expect(raw).not.toContain(sentinel)
    expect(raw).not.toContain('runtime-id')
    expect(settings.session.views?.[0]?.view.blocks).toEqual(provenance())
    if (process.platform !== 'win32') expect((await fs.stat(file)).mode & 0o777).toBe(0o600)
    expect(await fs.readdir(dir)).toEqual(['settings.json'])
  })

  it('ошибка atomic cleanup не объявляет JSON corrupt и не уничтожает исходный файл', async () => {
    const dir = await directory(),
      file = path.join(dir, 'settings.json')
    const original = JSON.stringify({
      session: {
        openPaths: ['/work.mmd'],
        activePath: '/work.mmd',
        views: [{ path: '/work.mmd', view: legacy() }]
      }
    })
    await fs.writeFile(file, original)
    vi.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }))
    const store = new SettingsStore(file, logger)
    await expect(store.load()).rejects.toThrow('legacy source')
    expect(await fs.readFile(file, 'utf8')).toBe(original)
    expect(await fs.readdir(dir)).toEqual(['settings.json'])
    expect(JSON.stringify(store.get())).not.toContain(sentinel)
    expect(logger.error).toHaveBeenCalledWith('settings.migration_failed', { code: 'EACCES' })
  })

  it.each([false, true])(
    'recovery удаляет только duplicate source; corrupt view=%s не теряет content/lifecycle',
    async (corrupt) => {
      const dir = await directory(),
        docId = randomUUID(),
        file = path.join(dir, `${docId}.json`)
      const entry = {
        docId,
        content: source,
        path: '/work.mmd',
        format: 'mermaid',
        eol: 'crlf',
        bom: true,
        baseHash: 'a'.repeat(64),
        mtimeMs: 12,
        savedAt: 123,
        sequence: 456,
        size: Buffer.byteLength(source),
        view: legacy()
      }
      if (corrupt) entry.view.blocks.entries = []
      await fs.writeFile(file, JSON.stringify(entry))
      const store = new RecoveryStore(dir, logger)
      const loaded = await store.read(docId)
      const saved = JSON.parse(await fs.readFile(file, 'utf8'))
      const { view: _view, ...envelope } = entry
      expect(saved).toMatchObject(envelope)
      expect(loaded).toMatchObject(envelope)
      expect(saved.content).toContain(sentinel)
      expect(JSON.stringify(saved.view)).not.toContain(sentinel)
      expect(saved.view?.blocks).toEqual(corrupt ? undefined : provenance())
      if (process.platform !== 'win32') expect((await fs.stat(file)).mode & 0o777).toBe(0o600)
      await store.drop(docId)
      expect(await store.read(docId)).toBeNull()
    }
  )

  it('recovery migration failure сохраняет valid content и исходный envelope, queue drop не воскрешает файл', async () => {
    const dir = await directory(),
      docId = randomUUID(),
      file = path.join(dir, `${docId}.json`)
    const original = JSON.stringify({
      docId,
      content: source,
      eol: 'lf',
      savedAt: 12,
      sequence: 34,
      view: legacy()
    })
    await fs.writeFile(file, original)
    vi.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }))
    const store = new RecoveryStore(dir, logger)
    expect(await store.read(docId)).toMatchObject({ content: source, savedAt: 12, sequence: 34 })
    expect(await fs.readFile(file, 'utf8')).toBe(original)
    expect(logger.error).toHaveBeenCalledWith('recovery.migration_failed', { code: 'EACCES' })
    const reading = store.read(docId),
      dropping = store.drop(docId)
    await Promise.all([reading, dropping])
    expect(await fs.readdir(dir)).toEqual([])
    await expect(
      store.write({
        docId,
        content: 'x'.repeat(MAX_RECOVERY_BYTES + 1),
        path: null,
        baseHash: null,
        mtimeMs: null,
        eol: 'lf',
        bom: false
      })
    ).rejects.toThrow('TOO_LARGE')
  })
})

describe('N11: bounds и повреждённые mappings', () => {
  it('принимает sparse index>50000 на границе 10MiB, но отвергает выход за byte/count bounds', () => {
    const blocks = {
      ...provenance(),
      sourceBytes: MAX_FILE_BYTES,
      blockCount: 50002,
      entries: [{ index: 50001, view }]
    }
    expect(validateDocumentView({ ...view, blockIndex: 50001, blocks })?.blocks).toEqual(blocks)
    expect(
      validateDocumentView({ ...view, blocks: { ...blocks, sourceBytes: MAX_FILE_BYTES + 1 } })?.blocks
    ).toBeUndefined()
    expect(
      validateDocumentView({ ...view, blocks: { ...blocks, blockCount: MAX_FILE_BYTES } })?.blocks
    ).toBeUndefined()
  })
  it('duplicate/index corruption не проходит IPC и не удаляет open paths при загрузке settings', () => {
    const blocks = {
      ...provenance(),
      entries: [
        { index: 0, view },
        { index: 0, view }
      ],
      blockCount: 2
    }
    const session = {
      openPaths: ['/work.mmd'],
      activePath: '/work.mmd',
      views: [{ path: '/work.mmd', view: { ...view, blocks } }]
    }
    expect(validateSessionState(session).ok).toBe(false)
    expect(normalizeSettings({ session }).session).toEqual({
      openPaths: ['/work.mmd'],
      activePath: '/work.mmd',
      views: []
    })
  })
})
