import { promises as fs } from 'node:fs'
import path from 'node:path'
import { t } from '@shared/i18n'
import { randomUUID } from 'node:crypto'
import { MAX_RECOVERY_BYTES } from '@shared/constants'
import { SerialQueue } from '@shared/SerialQueue'
import type { RecoveryEntry, RecoveryEntryMeta, RecoveryWriteRequest } from '@shared/ipc'
import type { Logger } from './Logger'
import { basenameOf } from './DocumentRegistry'
import { isRestorableRecovery, validateDocumentView, validateRecoveryWrite } from '@shared/validators'
import { migrateDocumentView } from './migrateDocumentView'

const DOC_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

type RecoveryEnvelope = Partial<RecoveryEntry> & Pick<RecoveryEntry, 'docId' | 'content' | 'eol'>

/**
 * Crash-safe снимки грязных буферов в userData/recovery.
 * Запись атомарная; имена файлов — только docId (защита от path traversal).
 */
export class RecoveryStore {
  private readonly queue = new SerialQueue()
  constructor(
    private readonly dir: string,
    private readonly logger: Logger
  ) {}

  private fileFor(docId: string): string {
    if (!DOC_ID_RE.test(docId)) throw new Error('invalid docId')
    return path.join(this.dir, `${docId}.json`)
  }

  write(req: RecoveryWriteRequest): Promise<void> {
    return this.queue.run(req.docId, () => this.writeSnapshot(req))
  }

  private async writeSnapshot(req: RecoveryWriteRequest): Promise<void> {
    if (Buffer.byteLength(req.content, 'utf8') > MAX_RECOVERY_BYTES) throw new Error('TOO_LARGE')
    if (!validateRecoveryWrite(req).ok) throw new Error('INVALID_REQUEST')
    // Для overwrite нужна подтверждённая eligibility, не UI fallback null.
    const previous = await this.readEnvelope(req.docId)
    if (previous && !isRestorableRecovery({ ...previous, path: previous.path ?? null }))
      throw new Error('INVALID_REQUEST')
    const target = this.fileFor(req.docId)
    await fs.mkdir(this.dir, { recursive: true })
    const entry: RecoveryEntry = {
      docId: req.docId,
      path: req.path,
      displayName: req.path ? basenameOf(req.path) : t('untitled'),
      content: req.content,
      ...(req.view ? { view: req.view } : {}),
      format: req.format ?? 'mermaid',
      baseHash: req.baseHash,
      mtimeMs: req.mtimeMs,
      eol: req.eol,
      bom: req.bom,
      savedAt: Date.now(),
      size: Buffer.byteLength(req.content, 'utf8'),
      sequence: Date.now()
    }
    const tmp = `${target}.${randomUUID()}.tmp`
    try {
      const handle = await fs.open(tmp, 'wx', 0o600)
      try {
        await handle.writeFile(JSON.stringify(entry), 'utf8')
        await handle.sync()
      } finally {
        await handle.close()
      }
      await fs.rename(tmp, target)
    } catch (error) {
      await fs.rm(tmp, { force: true }).catch(() => undefined)
      this.logger.error('recovery.write_failed', { code: (error as NodeJS.ErrnoException).code ?? 'UNKNOWN' })
      throw error
    }
  }

  read(docId: string): Promise<RecoveryEntry | null> {
    return this.queue.run(docId, () => this.readSnapshot(docId))
  }

  private async readEnvelope(docId: string): Promise<RecoveryEnvelope | null> {
    let raw: string
    try {
      raw = await fs.readFile(this.fileFor(docId), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
    const parsed = JSON.parse(raw) as Partial<RecoveryEntry> | null
    if (
      !parsed ||
      parsed.docId !== docId ||
      typeof parsed.content !== 'string' ||
      (parsed.eol !== 'lf' && parsed.eol !== 'crlf') ||
      (parsed.path !== undefined && parsed.path !== null && typeof parsed.path !== 'string') ||
      (parsed.format !== undefined && typeof parsed.format !== 'string')
    )
      throw new Error('INVALID_REQUEST')
    return { ...parsed, docId, content: parsed.content, eol: parsed.eol }
  }

  private async readSnapshot(docId: string): Promise<RecoveryEntry | null> {
    try {
      const parsed = await this.readEnvelope(docId)
      if (!parsed) return null
      const restorable = isRestorableRecovery({ ...parsed, path: parsed.path ?? null })
      // Не переписываем ни bytes, ни legacy metadata неподдерживаемого снимка.
      const migration = restorable ? migrateDocumentView(parsed.view) : { changed: false, value: parsed.view }
      if (migration.changed) {
        parsed.view = validateDocumentView(migration.value) ?? undefined
        const target = this.fileFor(docId),
          tmp = `${target}.${randomUUID()}.tmp`
        try {
          const handle = await fs.open(tmp, 'wx', 0o600)
          try {
            await handle.writeFile(JSON.stringify(parsed), 'utf8')
            await handle.sync()
          } finally {
            await handle.close()
          }
          await fs.rename(tmp, target)
        } catch (error) {
          await fs.rm(tmp, { force: true }).catch(() => undefined)
          this.logger.error('recovery.migration_failed', {
            code: (error as NodeJS.ErrnoException).code ?? 'UNKNOWN'
          })
        }
      }
      return {
        restorable,
        recoveryPath: this.fileFor(docId),
        docId,
        path: typeof parsed.path === 'string' ? parsed.path : null,
        displayName: typeof parsed.path === 'string' ? basenameOf(parsed.path) : t('untitled'),
        content: parsed.content,
        ...(validateDocumentView(parsed.view) ? { view: validateDocumentView(parsed.view)! } : {}),
        format: parsed.format ?? 'mermaid',
        baseHash: typeof parsed.baseHash === 'string' ? parsed.baseHash : null,
        mtimeMs: typeof parsed.mtimeMs === 'number' ? parsed.mtimeMs : null,
        eol: parsed.eol,
        bom: parsed.bom === true,
        savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
        size: typeof parsed.size === 'number' ? parsed.size : 0,
        sequence: typeof parsed.sequence === 'number' ? parsed.sequence : 0
      }
    } catch {
      return null
    }
  }

  async list(): Promise<RecoveryEntryMeta[]> {
    let names: string[]
    try {
      names = await fs.readdir(this.dir)
    } catch {
      return []
    }
    const entries: RecoveryEntryMeta[] = []
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const docId = name.slice(0, -'.json'.length)
      if (!DOC_ID_RE.test(docId)) continue
      const entry = await this.read(docId)
      if (!entry) continue
      entries.push({
        restorable: entry.restorable,
        recoveryPath: entry.recoveryPath,
        docId: entry.docId,
        path: entry.path,
        displayName: entry.displayName,
        savedAt: entry.savedAt,
        size: entry.size
      })
    }
    return entries.sort((a, b) => b.savedAt - a.savedAt)
  }

  drop(docId: string): Promise<void> {
    return this.queue.run(docId, () => fs.rm(this.fileFor(docId), { force: true }))
  }

  /** Legacy unsupported не имеют live restore: срок хранения к ним неприменим. */
  async prune(days = 7): Promise<void> {
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
    const entries = await this.list()
    for (const entry of entries) {
      await this.queue.run(entry.docId, async () => {
        // Eligibility и удаление принадлежат одной очереди, list мог уже устареть.
        const latest = await this.readSnapshot(entry.docId)
        if (latest && isRestorableRecovery(latest) && latest.savedAt < cutoff)
          await fs.rm(this.fileFor(entry.docId), { force: true })
      })
    }
  }
}
