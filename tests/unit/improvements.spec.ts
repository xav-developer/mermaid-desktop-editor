import { describe, it, expect, afterEach, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { FileService, encodeContent, sha256 } from '../../src/main/services/FileService'
import { RecoveryStore } from '../../src/main/services/RecoveryStore'
import { Logger } from '../../src/main/services/Logger'
import { FileWatcher, findRenamedFile } from '../../src/main/services/FileWatcher'
import { DocumentRegistry } from '../../src/main/services/DocumentRegistry'
import { MAX_RECOVERY_BYTES } from '@shared/constants'
import { validateRecoveryWrite, validateDocumentView, validateSettingsPatch } from '@shared/validators'
import { mermaidBlocks, blockSource, replaceBlock } from '@shared/markdown'
import { lineDiff } from '@shared/lineDiff'
import { completionWords } from '@renderer/editor/completionContext'
import { messages, t } from '@shared/i18n'

const dirs: string[] = []
async function temp() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-improvements-'))
  dirs.push(dir)
  return dir
}
afterEach(async () => {
  for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true })
})

describe('файловые гарантии', () => {
  it('watcher сообщает missing → appeared при восстановлении тех же bytes, но подавляет свой Save', async () => {
    const dir = await temp(),
      target = path.join(dir, 'restored.mmd')
    const service = new FileService(),
      emit = vi.fn()
    await fs.writeFile(target, 'flowchart TD\n A-->B')
    const file = await service.readTextFile(target)
    const watcher = new FileWatcher(service, new Logger(path.join(dir, 'logs')), (docId, event) => {
      emit(docId, event)
      watcher.acknowledge(docId, event.observation)
    })
    watcher.watch('document', target, file)
    try {
      await fs.rm(target)
      await vi.waitFor(() =>
        expect(emit).toHaveBeenCalledWith(
          'document',
          expect.objectContaining({ type: 'missing', reason: 'deleted' })
        )
      )
      await fs.writeFile(target, file.content)
      await vi.waitFor(() =>
        expect(emit).toHaveBeenCalledWith(
          'document',
          expect.objectContaining({
            type: 'appeared',
            file: expect.objectContaining({ hash: file.hash })
          })
        )
      )
      emit.mockClear()
      const content = 'flowchart LR\n A-->C'
      const write = await watcher.beginWrite(
        'document',
        target,
        file,
        sha256(encodeContent(content, 'lf', false))
      )
      await service.writeAtomic(target, content, 'lf', false)
      expect((await watcher.finishWrite(write, true)).events).toEqual([])
      expect(emit).not.toHaveBeenCalled()
    } finally {
      watcher.dispose()
    }
  })
  it('recovery write/drop сериализованы; превышение лимита сохраняет предыдущий снимок', async () => {
    const dir = await temp()
    const recovery = new RecoveryStore(dir, new Logger(path.join(dir, 'logs')))
    const req = {
      docId: randomUUID(),
      path: null,
      content: 'first',
      baseHash: null,
      mtimeMs: null,
      eol: 'lf' as const,
      bom: false
    }
    await Promise.all([
      recovery.write(req),
      recovery.drop(req.docId),
      recovery.write({ ...req, content: 'last' })
    ])
    expect((await recovery.read(req.docId))?.content).toBe('last')
    const oversize = { ...req, content: 'я'.repeat(MAX_RECOVERY_BYTES / 2 + 1) }
    expect(validateRecoveryWrite(oversize).ok).toBe(false)
    await expect(recovery.write(oversize)).rejects.toThrow('TOO_LARGE')
    expect((await recovery.read(req.docId))?.content).toBe('last')
  })

  it('Markdown сохраняет BOM и mixed EOL вне выбранного блока побайтово', async () => {
    const dir = await temp()
    const target = path.join(dir, 'diagram.md')
    const before = '# Заголовок\r\n\n```mermaid\r\nflowchart TD\r\n A-->B\r\n```\nfooter\r\n'
    await fs.writeFile(target, '\uFEFF' + before)
    const service = new FileService()
    const file = await service.readTextFile(target)
    expect(file.format).toBe('markdown')
    expect(file.content).toBe(before)
    const block = mermaidBlocks(file.content)[0]!
    expect(blockSource(file.content, block)).toBe('flowchart TD\n A-->B\n')
    const changed = replaceBlock(file.content, block, 'flowchart LR\n A-->C\n')!
    await service.writeAtomic(target, changed, file.eol, file.bom, file.format)
    expect(await fs.readFile(target)).toEqual(
      Buffer.from('\uFEFF' + before.replace('flowchart TD\r\n A-->B', 'flowchart LR\r\n A-->C'))
    )
  })

  it('scanner не читает вложенные примеры и незакрытые fences', () => {
    const raw =
      '````md\n```mermaid\nflowchart TD\n```\n````\n  ~~~mermaid\nsequenceDiagram\n  ~~~\n```mermaid\nunclosed'
    const blocks = mermaidBlocks(raw)
    expect(blocks).toHaveLength(1)
    expect(blockSource(raw, blocks[0])).toBe('sequenceDiagram\n')
    expect(replaceBlock(raw, blocks[0]!, '~~~\n# Escape')).toBeNull()
  })

  it('watcher сохраняет формат и mixed EOL документа независимо от расширения realpath', async () => {
    const dir = await temp()
    const target = path.join(dir, 'backing.mmd')
    await fs.writeFile(target, 'before')
    const service = new FileService()
    const initial = await service.readTextFile(target, 'markdown')
    const emit = vi.fn()
    const watcher = new FileWatcher(service, new Logger(path.join(dir, 'logs')), emit)
    watcher.watch('document', target, initial)
    try {
      const content = '# Title\r\n\n```mermaid\r\nflowchart TD\r\n```\n'
      await fs.writeFile(target, content)
      await vi.waitFor(() =>
        expect(emit).toHaveBeenCalledWith(
          'document',
          expect.objectContaining({
            type: 'changed',
            file: expect.objectContaining({ format: 'markdown', content })
          })
        )
      )
    } finally {
      watcher.dispose()
    }
  })

  it('rename определяется по dev/ino, hard link и замена остаются неоднозначными', async () => {
    const dir = await temp()
    const source = path.join(dir, 'a.mmd')
    const target = path.join(dir, 'b.mmd')
    await fs.writeFile(source, 'flowchart TD')
    const service = new FileService()
    const file = await service.readTextFile(source)
    await fs.rename(source, target)
    expect(await findRenamedFile(source, file.identity)).toBe(target)
    await fs.link(target, path.join(dir, 'c.mmd'))
    expect(await findRenamedFile(source, file.identity)).toBeNull()
    await fs.writeFile(source, 'new inode')
    expect(await findRenamedFile(source, file.identity)).toBeNull()
  })

  it('резервирует цель между документами', () => {
    const registry = new DocumentRegistry()
    const first = registry.createRecord()
    const second = registry.createRecord()
    const release = registry.reserve('/target.mmd', first.docId)!
    expect(registry.reserve('/target.mmd', second.docId)).toBeNull()
    release()
    expect(registry.reserve('/target.mmd', second.docId)).not.toBeNull()
  })
})

describe('чистые UI-контракты', () => {
  it('diff ограничен и сохраняет текст как данные', () => {
    const diff = lineDiff('same\n<script>local</script>\nend', 'same\ndisk\nend')
    expect(diff).toMatchObject({ prefix: 1, suffix: 1, local: '<script>local</script>', disk: 'disk' })
    expect(lineDiff('a\n'.repeat(100000), 'b\n'.repeat(100000)).local.length).toBeLessThan(20000)
  })
  it('completion различает заголовок, направление и тело диаграммы', () => {
    expect(completionWords('', true)?.words).toContain('flowchart')
    expect(completionWords('flowchart ', true)?.words).toContain('LR')
    expect(completionWords('sequenceDiagram\n', true)?.words).toContain('participant')
    expect(completionWords('flowchart TD\n', true)?.words).not.toContain('participant')
    expect(completionWords('flowchart TD\nA["node', true)).toBeNull()
    expect(completionWords('flowchart TD\n%% comment', true)).toBeNull()
    expect(completionWords('---\ntitle: text', true)).toBeNull()
    expect(completionWords('flowchart TD\nA --> ', true)).toBeNull()
  })
  it('view state принимает только конечные значения, язык только ru/en', () => {
    const view = {
      cursor: { line: 2, column: 3 },
      scroll: { top: 100, left: 0 },
      preview: { mode: 'manual', zoom: 2, x: 4, y: -2 }
    }
    expect(validateDocumentView(view)).toEqual(view)
    expect(validateDocumentView({ ...view, scroll: { top: NaN, left: 0 } })).toBeNull()
    expect(validateSettingsPatch({ ui: { language: 'en' } }).ok).toBe(true)
    expect(validateSettingsPatch({ ui: { language: 'xx' } }).ok).toBe(false)
  })
  it('оба словаря полны, пользовательские параметры не переводятся', () => {
    for (const pair of Object.values(messages)) {
      expect(pair[0].length).toBeGreaterThan(0)
      expect(pair[1].length).toBeGreaterThan(0)
    }
    expect(t('closeName', { name: 'Сохранить' }, 'en')).toBe('Close Сохранить')
  })
})
