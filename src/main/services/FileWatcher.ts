import { watch, type FSWatcher } from 'chokidar'
import { promises as nodeFs } from 'node:fs'
import path from 'node:path'
import { SerialQueue } from '@shared/SerialQueue'
import { t } from '@shared/i18n'
import type { DocumentFormat } from '@shared/ipc'
import type { TextFileData } from './FileService'
import type { FileService } from './FileService'
import type { Logger } from './Logger'

export type WatcherEvent =
  | { type: 'renamed'; oldPath: string; file: TextFileData }
  | { type: 'changed'; file: TextFileData }
  | { type: 'missing'; reason: 'deleted' | 'unavailable' }
  | { type: 'appeared'; file: TextFileData }
  | { type: 'error'; message: string }

interface WatchEntry {
  missing: boolean
  format: DocumentFormat | undefined
  identity: TextFileData['identity'] | null
  revision: number
  watcher: FSWatcher
  realPath: string
  knownHash: string | null
  lastMtimeMs: number | null
  lastSize: number | null
  poll: NodeJS.Timeout
  closed: boolean
}

const POLL_INTERVAL_MS = 30_000

/**
 * Отслеживание внешних изменений открытых файлов.
 * chokidar с awaitWriteFinish корректно обрабатывает atomic-save (temp + rename).
 * Периодический stat — страховка от пропущенных событий (спецификация §7.4).
 */
export class FileWatcher {
  private readonly queue = new SerialQueue()
  private readonly entries = new Map<string, WatchEntry>()

  constructor(
    private readonly fs: FileService,
    private readonly logger: Logger,
    private readonly emit: (docId: string, event: WatcherEvent) => void
  ) {}

  watch(
    docId: string,
    realPath: string,
    known: {
      format?: DocumentFormat
      hash: string | null
      mtimeMs: number | null
      size: number | null
      identity?: TextFileData['identity']
    }
  ): void {
    this.unwatch(docId)
    const entry: WatchEntry = {
      missing: false,
      format: known.format,
      identity: known.identity ?? null,
      revision: 0,
      watcher: watch(path.dirname(realPath), {
        depth: 0,
        ignoreInitial: true,
        awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 },
        atomic: true,
        followSymlinks: true
      }),
      realPath,
      knownHash: known.hash,
      lastMtimeMs: known.mtimeMs,
      lastSize: known.size,
      poll: setInterval(() => void this.poll(docId), POLL_INTERVAL_MS),
      closed: false
    }
    const check = (): void => {
      void this.queue
        .run(docId, () => this.handleChange(docId))
        .catch(() => this.emit(docId, { type: 'error', message: t('watchFailed') }))
    }
    entry.watcher.on('change', check)
    entry.watcher.on('add', check)
    entry.watcher.on('unlink', check)
    entry.watcher.on('ready', check)
    entry.watcher.on('error', (error: unknown) => {
      const message = error instanceof Error ? error.message.slice(0, 200) : 'watch error'
      this.logger.warn('watch.error', { docId: docId.slice(0, 8), message })
      this.emit(docId, { type: 'error', message })
    })
    entry.poll.unref?.()
    this.entries.set(docId, entry)
    if (!entry.identity) void this.refreshIdentity(entry)
    this.logger.debug('watch.start', { docId: docId.slice(0, 8) })
  }

  /** Обновляет известное состояние после открытия/сохранения/применения изменений. */
  noteFileState(
    docId: string,
    state: { hash: string | null; mtimeMs: number | null; size: number | null }
  ): void {
    const entry = this.entries.get(docId)
    if (!entry) return
    entry.knownHash = state.hash
    entry.lastMtimeMs = state.mtimeMs
    entry.lastSize = state.size
    entry.missing = false
    entry.revision++
    void this.refreshIdentity(entry)
  }

  private async refreshIdentity(entry: WatchEntry): Promise<void> {
    const revision = entry.revision
    const stat = await nodeFs.stat(entry.realPath).catch(() => null)
    if (!entry.closed && entry.revision === revision && stat)
      entry.identity = { dev: stat.dev, ino: stat.ino, nlink: stat.nlink }
  }

  unwatch(docId: string): void {
    const entry = this.entries.get(docId)
    if (!entry) return
    entry.closed = true
    clearInterval(entry.poll)
    void entry.watcher.close()
    this.entries.delete(docId)
    this.logger.debug('watch.stop', { docId: docId.slice(0, 8) })
  }

  dispose(): void {
    for (const docId of [...this.entries.keys()]) this.unwatch(docId)
  }

  private async handleChange(docId: string): Promise<void> {
    const entry = this.entries.get(docId)
    if (!entry || entry.closed) return
    const revision = entry.revision
    const file = await this.fs.tryReadTextFile(entry.realPath, entry.format)
    if (entry.closed || this.entries.get(docId) !== entry || entry.revision !== revision) return
    if (!file) {
      if (!(await this.fs.stat(entry.realPath)).exists) {
        const moved = await findRenamedFile(entry.realPath, entry.identity)
        if (entry.closed || entry.revision !== revision) return
        const candidate = moved ? await this.fs.tryReadTextFile(moved) : null
        if (entry.closed || entry.revision !== revision) return
        if (
          candidate &&
          candidate.identity.ino === entry.identity?.ino &&
          candidate.identity.dev === entry.identity.dev &&
          candidate.identity.nlink === 1
        ) {
          this.emit(docId, { type: 'renamed', oldPath: entry.realPath, file: candidate })
          return
        }
      }
      if (entry.closed || this.entries.get(docId) !== entry || entry.revision !== revision) return
      this.handleMissing(docId)
      return
    }
    entry.identity = file.identity
    const appeared = entry.missing
    entry.missing = false
    if (!appeared && this.isSelfEvent(entry, file)) return
    entry.knownHash = file.hash
    entry.lastMtimeMs = file.mtimeMs
    entry.lastSize = file.size
    this.logger.info('watch.changed', { docId: docId.slice(0, 8), size: file.size })
    this.emit(docId, { type: appeared ? 'appeared' : 'changed', file })
  }

  private handleMissing(docId: string): void {
    const entry = this.entries.get(docId)
    if (!entry || entry.closed || entry.missing) return
    entry.missing = true
    this.logger.info('watch.missing', { docId: docId.slice(0, 8) })
    this.emit(docId, { type: 'missing', reason: 'deleted' })
  }

  private async poll(docId: string): Promise<void> {
    const entry = this.entries.get(docId)
    if (!entry || entry.closed) return
    const stat = await this.fs.stat(entry.realPath)
    if (!entry.missing && stat.exists && stat.mtimeMs === entry.lastMtimeMs && stat.size === entry.lastSize)
      return
    await this.handleChange(docId)
  }

  private isSelfEvent(entry: WatchEntry, file: TextFileData): boolean {
    if (entry.knownHash && file.hash === entry.knownHash) return true
    return false
  }
}

export async function findRenamedFile(
  oldPath: string,
  identity: TextFileData['identity'] | null
): Promise<string | null> {
  if (!identity || !identity.ino || identity.nlink !== 1) return null
  if (await nodeFs.lstat(oldPath).catch(() => null)) return null
  const dir = path.dirname(oldPath)
  const names = await nodeFs.readdir(dir).catch(() => [])
  const matches: string[] = []
  for (const name of names) {
    const candidate = path.join(dir, name)
    const stat = await nodeFs.lstat(candidate).catch(() => null)
    if (stat?.isFile() && stat.dev === identity.dev && stat.ino === identity.ino) {
      if (stat.nlink !== 1) return null
      matches.push(candidate)
    }
  }
  return matches.length === 1 ? matches[0]! : null
}
