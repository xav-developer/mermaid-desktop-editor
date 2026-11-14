import { describe, it, expect, vi, afterEach } from 'vitest'
import { createReadStream, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { exportPath } from '@shared/export'
import { changeBlocks, mermaidBlocks } from '@shared/markdown'
import { multiLineDiff } from '@shared/multiLineDiff'
import { normalizeSettings } from '@shared/settings'
import { validateSettingsPatch } from '@shared/validators'
import { identifierContext } from '@renderer/editor/completionContext'
import { writeExport } from '../../src/main/services/ExportTarget'
import { FileService } from '../../src/main/services/FileService'
import { DocumentRegistry } from '../../src/main/services/DocumentRegistry'
import type { AppContext } from '../../src/main/ipc/context'
import { openArguments } from '../../src/main/openArguments'
import { AppError } from '@shared/errors'

vi.mock(import('node:fs'), async (importOriginal) => {
  const original = await importOriginal()
  return { ...original, createReadStream: vi.fn(original.createReadStream) }
})

describe('docs09: pure contracts', () => {
  it.each([
    ['diagram.svg', 'svg', 'diagram.svg'],
    ['diagram.SVG', 'svg', 'diagram.SVG'],
    ['a.MD', 'svg', 'a.svg'],
    ['a.mermaid', 'svg', 'a.svg'],
    ['a.png', 'svg', 'a.svg'],
    ['a.weird', 'svg', 'a.weird.svg'],
    ['a', 'svg', 'a.svg']
  ] as const)('нормализует %s → %s', (input, kind, expected) =>
    expect(exportPath(input, kind)).toBe(expected)
  )
  it('структурные операции не меняют surrounding raw bytes и mixed EOL дубликата', () => {
    const raw = '\uFEFF# text\r\n\n```mermaid\r\nflowchart TD\n A-->B\r\n```\nTAIL\r'
    const duplicate = changeBlocks(raw, 'duplicate', 0)!
    const blocks = mermaidBlocks(duplicate.raw)
    expect(duplicate.raw.slice(blocks[0]!.fenceStart, blocks[0]!.fenceEnd)).toBe(
      duplicate.raw.slice(blocks[1]!.fenceStart, blocks[1]!.fenceEnd)
    )
    expect(changeBlocks(duplicate.raw, 'delete', 1)!.raw).toBe(raw)
    expect(changeBlocks(raw, 'delete', 0)!.raw).toBe('\uFEFF# text\r\n\nTAIL\r')
    const unmatched = '\uFEFF# no diagram\r\n```text\nnever closed'
    const first = changeBlocks(unmatched, 'add', 0)!
    expect(mermaidBlocks(first.raw)).toHaveLength(1)
    expect(first.raw.endsWith(unmatched.slice(1))).toBe(true)
    expect(first.raw.startsWith('\uFEFF```mermaid')).toBe(true)
  })
  it('identifier набор ограничен объявлением и текущим типом, комментарии исключены', () => {
    expect(
      identifierContext('sequenceDiagram\nparticipant Alice\n%% participant Fake\nactor Bob\nAli')
        ?.identifiers
    ).toEqual(['Alice', 'Bob'])
    expect(identifierContext('sequenceDiagram\nparticipant Alice\n%% comment')).toBeNull()
    expect(identifierContext('classDiagram\nclass Foo {\n}\n F')?.identifiers).toEqual(['Foo'])
    expect(identifierContext('pie\n title Pie\n')).toBeNull()
  })
  it.each([
    'flowchart TD\n A["label --> Ghost[inside]"] --> B',
    'flowchart TD\n A["label %% --> Ghost[inside]"] --> B',
    'graph LR\n A["`label --> Ghost[inside]`"] --> B\n %% X-->Fake',
    'flowchart TD\n A["label #quot; --> Ghost[inside]"] --> B'
  ])('не предлагает identifiers внутри quoted labels: %s', (source) => {
    expect(identifierContext(source + '\n ')?.identifiers).toEqual(['A', 'B'])
  })
  it('aliases участников не становятся declarations; snippets используют тип текущего блока', () => {
    const result = identifierContext(
      'sequenceDiagram\nparticipant A as "actor Ghost"\nactor B as "participant Fake"\n '
    )
    expect(result?.identifiers).toEqual(['A', 'B'])
    expect(result?.type).toBe('sequenceDiagram')
    expect(identifierContext('classDiagram\nclass A\n%% class Ghost\n ')?.identifiers).toEqual(['A'])
  })
  it('diff разделяет distant hunks и ограничивает суммарный вывод до split больших входов', () => {
    const result = multiLineDiff('a\nold1\nc\nd\nold2\nf', 'a\nnew1\nc\nd\nnew2\nf')
    expect(result.hunks).toHaveLength(2)
    expect(result.hunks[1]).toMatchObject({ localStart: 5, diskStart: 5, local: 'old2', disk: 'new2' })
    const large = multiLineDiff('a\n'.repeat(1_000_000), 'b\n'.repeat(1_000_000))
    expect(large.truncated).toBe(true)
    expect(large.hunks.reduce((sum, h) => sum + h.local.length + h.disk.length, 0)).toBeLessThanOrEqual(40000)
  })
  it('legacy false/false исправляется; preferences ограничены, NaN отвергается', () => {
    expect(normalizeSettings({ ui: { showEditor: false, showPreview: false } }).ui.showEditor).toBe(true)
    expect(normalizeSettings({ editor: { fontSize: 99, indent: 0, wrap: false } }).editor).toEqual({
      fontSize: 32,
      indent: 1,
      wrap: false
    })
    expect(validateSettingsPatch({ editor: { fontSize: NaN } }).ok).toBe(false)
  })
  it('argv относительный путь использует cwd caller, service switches не открываются', () => {
    expect(openArguments(['/electron', '/app', '--inspect=0', 'diagram.md'], '/work', true)).toEqual([
      '/work/diagram.md'
    ])
    expect(
      openArguments(
        ['/electron', '--enable-sandbox', '--standard-schemes=app', '/app', 'diagram.md'],
        '/work',
        true
      )
    ).toEqual(['/work/diagram.md'])
    expect(openArguments(['/packaged', '--enable-sandbox', 'diagram.md'], '/work', false)).toEqual([
      '/work/diagram.md'
    ])
  })
})

const dirs: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true })
})
async function context(): Promise<{ ctx: AppContext; dir: string }> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-export-target-'))
  dirs.push(dir)
  const ctx = {
    files: new FileService(),
    registry: new DocumentRegistry(),
    getWindow: () => null,
    canMutate: () => true,
    beginMutation: () => () => {},
    dialogs: { confirmExport: vi.fn(async () => true) }
  } as unknown as AppContext
  return { ctx, dir }
}
describe('экспорт: реальные filesystem aliases и versions', () => {
  it.each(
    ['md', 'MD', 'Md'].flatMap((extension) =>
      ([undefined, 'overwrite', 'skip'] as const).map((policy) => ({ extension, policy }))
    )
  )(
    'alias.svg → .$extension, policy=$policy: отказ до чтения и side effects',
    async ({ extension, policy }) => {
      const { ctx, dir } = await context()
      const target = path.join(await fs.realpath(dir), `closed.${extension}`)
      const alias = path.join(dir, 'alias.svg')
      const bytes = Buffer.from('\uFEFF# User Markdown\r\n```mermaid\r\nA-->B\r\n```\r\n')
      await fs.writeFile(target, bytes)
      await fs.symlink(target, alias)
      expect(ctx.registry.all()).toEqual([])
      const reserve = vi.spyOn(ctx.registry, 'reserve')
      const sources = vi.spyOn(ctx.registry, 'all')
      const mutation = vi.spyOn(ctx, 'beginMutation')
      const write = vi.spyOn(ctx.files, 'writeBinaryAtomic')
      const produce = vi.fn(async () => Buffer.from('<svg/>'))
      const commit = vi.fn()
      const result = writeExport(ctx, alias, produce, policy, commit)
      await expect(result).rejects.toBeInstanceOf(AppError)
      await expect(result).rejects.toMatchObject({ code: 'EXPORT_WRITE_FAILED' })
      expect(createReadStream).not.toHaveBeenCalled()
      expect(sources).not.toHaveBeenCalled()
      expect(reserve).not.toHaveBeenCalled()
      expect(ctx.dialogs.confirmExport).not.toHaveBeenCalled()
      expect(produce).not.toHaveBeenCalled()
      expect(commit).not.toHaveBeenCalled()
      expect(mutation).not.toHaveBeenCalled()
      expect(write).not.toHaveBeenCalled()
      expect(ctx.registry.isReserved(target)).toBe(false)
      expect(await fs.readFile(target)).toEqual(bytes)
      expect(await fs.readlink(alias)).toBe(target)
      expect((await fs.readdir(dir)).sort()).toEqual(['alias.svg', `closed.${extension}`].sort())
    }
  )
  it('non-md alias сохраняет overwrite/skip/cancel и освобождает reservation', async () => {
    const { ctx, dir } = await context()
    const target = path.join(await fs.realpath(dir), 'target.svg')
    const alias = path.join(dir, 'alias.svg')
    await fs.writeFile(target, 'old')
    await fs.symlink(target, alias)
    const produce = vi.fn(async () => Buffer.from('<svg/>'))
    expect(await writeExport(ctx, alias, produce, 'skip')).toEqual({ size: 0, skipped: true })
    expect(produce).not.toHaveBeenCalled()
    expect(ctx.dialogs.confirmExport).not.toHaveBeenCalled()
    vi.mocked(ctx.dialogs.confirmExport).mockResolvedValueOnce(false)
    expect(await writeExport(ctx, alias, produce, 'overwrite')).toBeNull()
    expect(await fs.readFile(target, 'utf8')).toBe('old')
    expect(produce).not.toHaveBeenCalled()
    expect(await writeExport(ctx, alias, produce, 'overwrite')).toEqual({ path: target, size: 6 })
    expect(createReadStream).toHaveBeenCalledWith(target)
    expect(ctx.dialogs.confirmExport).toHaveBeenCalledWith(null, alias, true)
    expect(await fs.readFile(target, 'utf8')).toBe('<svg/>')
    expect(await fs.readlink(alias)).toBe(target)
    expect(ctx.registry.isReserved(target)).toBe(false)
    expect((await fs.readdir(dir)).sort()).toEqual(['alias.svg', 'target.svg'])
  })
  it('отмена перед commit сохраняет прежние bytes и освобождает резервацию', async () => {
    const { ctx, dir } = await context()
    const target = path.join(dir, 'cancel.svg')
    await fs.writeFile(target, 'old')
    await expect(
      writeExport(
        ctx,
        target,
        async () => Buffer.from('new'),
        'overwrite',
        () => {
          throw new Error('canceled')
        }
      )
    ).rejects.toThrow('canceled')
    expect(await fs.readFile(target, 'utf8')).toBe('old')
    expect(ctx.registry.isReserved(target)).toBe(false)
  })
  it('конкурирующие hardlink targets используют общую inode резервацию', async () => {
    const { ctx, dir } = await context()
    const target = path.join(dir, 'a.svg'),
      alias = path.join(dir, 'b.svg')
    await fs.writeFile(target, 'old')
    await fs.link(target, alias)
    await writeExport(ctx, target, async () => {
      await expect(writeExport(ctx, alias, async () => Buffer.from('other'))).rejects.toThrow()
      return Buffer.from('new')
    })
    expect(await fs.readFile(target, 'utf8')).toBe('new')
    expect(await fs.readFile(alias, 'utf8')).toBe('old')
  })
  it('отмена не вызывает подготовку/write и освобождает target', async () => {
    const { ctx, dir } = await context()
    const target = path.join(dir, 'a.svg')
    vi.mocked(ctx.dialogs.confirmExport).mockResolvedValue(false)
    const produce = vi.fn(async () => Buffer.from('<svg/>'))
    expect(await writeExport(ctx, target, produce)).toBeNull()
    expect(produce).not.toHaveBeenCalled()
    expect(ctx.registry.isReserved(target)).toBe(false)
  })
  it('binary target changed во время подготовки не перезаписывается', async () => {
    const { ctx, dir } = await context()
    const target = path.join(dir, 'a.svg')
    await fs.writeFile(target, Buffer.from([0, 255, 1]))
    await expect(
      writeExport(ctx, target, async () => {
        await fs.writeFile(target, Buffer.from([2, 254, 0]))
        return Buffer.from('new')
      })
    ).rejects.toThrow()
    expect(await fs.readFile(target)).toEqual(Buffer.from([2, 254, 0]))
    expect(ctx.registry.isReserved(target)).toBe(false)
  })
  it.each(['symlink', 'hardlink'] as const)('не пишет поверх открытого source через %s', async (kind) => {
    const { ctx, dir } = await context()
    const source = path.join(dir, 'source.mmd'),
      target = path.join(dir, 'alias.svg')
    await fs.writeFile(source, 'flowchart TD')
    const record = ctx.registry.createRecord()
    ctx.registry.updateFromFile(record.docId, await ctx.files.readTextFile(source), source)
    if (kind === 'symlink') await fs.symlink(source, target)
    else await fs.link(source, target)
    await expect(writeExport(ctx, target, async () => Buffer.from('svg'))).rejects.toThrow()
    expect(await fs.readFile(source, 'utf8')).toBe('flowchart TD')
  })
  it('source, открытый через hardlink во время capture, защищён повторной проверкой', async () => {
    const { ctx, dir } = await context()
    const source = path.join(dir, 'source.mmd'),
      target = path.join(dir, 'alias.svg')
    await fs.writeFile(source, 'flowchart TD')
    await fs.link(source, target)
    await expect(
      writeExport(ctx, target, async () => {
        const record = ctx.registry.createRecord()
        ctx.registry.updateFromFile(record.docId, await ctx.files.readTextFile(source), source)
        return Buffer.from('svg')
      })
    ).rejects.toThrow()
    expect(await fs.readFile(target, 'utf8')).toBe('flowchart TD')
  })
  it('конкурирующий экспорт исключён; skip не вызывает produce; подтверждается final path', async () => {
    const { ctx, dir } = await context()
    const target = path.join(dir, 'final.svg')
    const result = await writeExport(ctx, target, async () => {
      await expect(writeExport(ctx, target, async () => Buffer.from('other'))).rejects.toThrow()
      return Buffer.from('svg')
    })
    expect(result?.size).toBe(3)
    expect(ctx.dialogs.confirmExport).toHaveBeenCalledWith(null, target, false)
    const produce = vi.fn(async () => Buffer.from('new'))
    expect(await writeExport(ctx, target, produce, 'skip')).toMatchObject({ skipped: true })
    expect(produce).not.toHaveBeenCalled()
  })
})
