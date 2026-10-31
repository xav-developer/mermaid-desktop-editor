import { watch, type FSWatcher } from 'chokidar'
import type { TextFileData } from './FileService'
import type { FileService } from './FileService'
import type { Logger } from './Logger'

export type WatcherEvent =
  | { type: 'changed'; file: TextFileData }
  | { type: 'missing'; reason: 'deleted' | 'unavailable' }
  | { type: 'appeared'; file: TextFileData }
  | { type: 'error'; message: string }

interface WatchEntry {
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
  private readonly entries = new Map<string, WatchEntry>()

  constructor(
    private readonly fs: FileService,
    private readonly logger: Logger,
    private readonly emit: (docId: string, event: WatcherEvent) => void
  ) {}

  watch(
    docId: string,
    realPath: string,
    known: { hash: string | null; mtimeMs: number | null; size: number | null }
  ): void {
    this.unwatch(docId)
    const entry: WatchEntry = {
      watcher: watch(realPath, {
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
    entry.watcher.on('change', () => void this.handleChange(docId))
    entry.watcher.on('add', () => void this.handleAppear(docId))
    entry.watcher.on('unlink', () => this.handleMissing(docId))
    entry.watcher.on('error', (error: unknown) => {
      const message = error instanceof Error ? error.message.slice(0, 200) : 'watch error'
      this.logger.warn('watch.error', { docId: docId.slice(0, 8), message })
      this.emit(docId, { type: 'error', message })
    })
    entry.poll.unref?.()
    this.entries.set(docId, entry)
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
    const file = await this.fs.tryReadTextFile(entry.realPath)
    if (!file) {
      this.handleMissing(docId)
      return
    }
    if (this.isSelfEvent(entry, file)) return
    entry.knownHash = file.hash
    entry.lastMtimeMs = file.mtimeMs
    entry.lastSize = file.size
    this.logger.info('watch.changed', { docId: docId.slice(0, 8), size: file.size })
    this.emit(docId, { type: 'changed', file })
  }

  private async handleAppear(docId: string): Promise<void> {
    const entry = this.entries.get(docId)
    if (!entry || entry.closed) return
    const file = await this.fs.tryReadTextFile(entry.realPath)
    if (!file) return
    entry.knownHash = file.hash
    entry.lastMtimeMs = file.mtimeMs
    entry.lastSize = file.size
    this.emit(docId, { type: 'appeared', file })
  }

  private handleMissing(docId: string): void {
    const entry = this.entries.get(docId)
    if (!entry || entry.closed) return
    this.logger.info('watch.missing', { docId: docId.slice(0, 8) })
    this.emit(docId, { type: 'missing', reason: 'deleted' })
  }

  private async poll(docId: string): Promise<void> {
    const entry = this.entries.get(docId)
    if (!entry || entry.closed) return
    const stat = await this.fs.stat(entry.realPath)
    if (!stat.exists) return
    if (stat.mtimeMs === entry.lastMtimeMs && stat.size === entry.lastSize) return
    await this.handleChange(docId)
  }

  private isSelfEvent(entry: WatchEntry, file: TextFileData): boolean {
    if (entry.knownHash && file.hash === entry.knownHash) return true
    if (entry.lastMtimeMs !== null && file.mtimeMs === entry.lastMtimeMs && file.size === entry.lastSize) {
      return true
    }
    return false
  }
}
