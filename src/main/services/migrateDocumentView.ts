import { createHash } from 'node:crypto'
import { isRecord, validateDocumentView } from '@shared/validators'
import { MAX_FILE_BYTES } from '@shared/constants'
import { mermaidBlocks } from '@shared/markdown'
import { isDefaultBlockView } from '@shared/documentView'

/** Удаляет legacy plaintext даже при повреждённой metadata; content recovery не затрагивает. */
export function migrateDocumentView(value: unknown): { value: unknown; changed: boolean } {
  if (!isRecord(value) || !isRecord(value.blocks) || !('source' in value.blocks))
    return { value, changed: false }
  const { blocks, ...base } = value
  const source = blocks.source
  if (
    typeof source !== 'string' ||
    Buffer.byteLength(source) > MAX_FILE_BYTES ||
    !Array.isArray(blocks.entries)
  )
    return { value: base, changed: true }
  const blockCount = mermaidBlocks(source).length
  if (blocks.entries.length !== blockCount) return { value: base, changed: true }
  const entries = []
  for (let index = 0; index < blocks.entries.length; index++) {
    const entry: unknown = blocks.entries[index]
    const view = isRecord(entry) ? validateDocumentView(entry.view, true) : null
    if (!view) return { value: base, changed: true }
    if (!isDefaultBlockView(view))
      entries.push({ index, view: { cursor: view.cursor, scroll: view.scroll, preview: view.preview } })
  }
  return {
    changed: true,
    value: {
      ...base,
      blocks: {
        version: 1,
        sourceHash: createHash('sha256').update(source, 'utf8').digest('hex'),
        sourceBytes: Buffer.byteLength(source),
        blockCount,
        entries
      }
    }
  }
}
