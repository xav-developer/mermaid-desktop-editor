import { randomUUID } from 'node:crypto'
import type { DocumentSnapshot } from '@shared/ipc'
import type { TextFileData } from './FileService'

export interface DocRecord {
  docId: string
  /** Разрешённый (realpath) путь; null для нового документа без файла. */
  path: string | null
  /** Путь для отображения (как его выбрал пользователь). */
  displayPath: string | null
  mtimeMs: number | null
  size: number | null
  hash: string | null
  readOnly: boolean
  dirty: boolean
}

/**
 * Реестр документов: docId ↔ путь и метаданные файла.
 * Main не хранит содержимое документов (спецификация §5.3).
 */
export class DocumentRegistry {
  private readonly records = new Map<string, DocRecord>()

  createRecord(): DocRecord {
    const record: DocRecord = {
      docId: randomUUID(),
      path: null,
      displayPath: null,
      mtimeMs: null,
      size: null,
      hash: null,
      readOnly: false,
      dirty: false
    }
    this.records.set(record.docId, record)
    return record
  }

  get(docId: string): DocRecord | undefined {
    return this.records.get(docId)
  }

  getOrThrow(docId: string): DocRecord {
    const record = this.records.get(docId)
    if (!record) throw new Error(`Unknown document: ${docId}`)
    return record
  }

  findByPath(realPath: string): DocRecord | undefined {
    for (const record of this.records.values()) {
      if (record.path === realPath) return record
    }
    return undefined
  }

  all(): DocRecord[] {
    return [...this.records.values()]
  }

  updateFromFile(docId: string, file: TextFileData, displayPath: string): DocRecord {
    const record = this.getOrThrow(docId)
    record.path = file.realPath
    record.displayPath = displayPath
    record.mtimeMs = file.mtimeMs
    record.size = file.size
    record.hash = file.hash
    record.readOnly = file.readOnly
    return record
  }

  updateAfterSave(
    docId: string,
    data: {
      path: string
      displayPath?: string
      mtimeMs: number
      size: number
      hash: string
      readOnly?: boolean
    }
  ): DocRecord {
    const record = this.getOrThrow(docId)
    record.path = data.path
    record.displayPath = data.displayPath ?? data.path
    record.mtimeMs = data.mtimeMs
    record.size = data.size
    record.hash = data.hash
    if (data.readOnly !== undefined) record.readOnly = data.readOnly
    return record
  }

  setDirty(docId: string, dirty: boolean): void {
    const record = this.records.get(docId)
    if (record) record.dirty = dirty
  }

  dirtyCount(): number {
    let count = 0
    for (const record of this.records.values()) if (record.dirty) count++
    return count
  }

  remove(docId: string): void {
    this.records.delete(docId)
  }

  snapshot(record: DocRecord, file: TextFileData): DocumentSnapshot {
    return {
      docId: record.docId,
      path: record.displayPath,
      displayName: record.displayPath ? basenameOf(record.displayPath) : 'Без имени',
      content: file.content,
      eol: file.eol,
      bom: file.bom,
      mtimeMs: file.mtimeMs,
      size: file.size,
      hash: file.hash,
      readOnly: file.readOnly
    }
  }
}

export function basenameOf(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  return idx === -1 ? normalized : normalized.slice(idx + 1)
}
