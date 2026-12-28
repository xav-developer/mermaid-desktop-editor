import { watch, type FSWatcher } from 'chokidar'
import { promises as nodeFs } from 'node:fs'
import path from 'node:path'
import { SerialQueue } from '@shared/SerialQueue'
import { t } from '@shared/i18n'
import { AppError } from '@shared/errors'
import type { DiskSnapshot, DocumentFormat, FileObservationVersion } from '@shared/ipc'
import type { FileService, ReplacementGuard, TextFileData } from './FileService'
import type { Logger } from './Logger'

type WatcherChange =
  | { type: 'renamed'; oldPath: string; file: TextFileData }
  | { type: 'changed'; file: TextFileData }
  | { type: 'missing'; reason: 'deleted' | 'unavailable' | 'renamed' }
  | { type: 'appeared'; file: TextFileData }
  | { type: 'error'; message: string }

export type WatcherEvent = WatcherChange & { observation: FileObservationVersion; path: string }

export interface LocalWrite {
  entry: WatchEntry
  /** Последнее чтение самой цели, включая совпавший hash; null — подтверждённое отсутствие. */
  target?: { file: TextFileData; observation: FileObservationVersion } | null
  temporaryPath?: string
  staged: boolean
  created: boolean
  expectedHash: string
  external: boolean
  events: WatcherEvent[]
  tentative: WatcherEvent[]
}

type KnownState = {
  format?: DocumentFormat
  hash: string | null
  mtimeMs: number | null
  size: number | null
  identity?: TextFileData['identity']
}

interface WatchEntry {
  missing: boolean
  /** Событие missing уже опубликовано для текущего эпизода отсутствия. */
  missingPublished: boolean
  renamed?: Pick<TextFileData, 'realPath' | 'hash' | 'mtimeMs'> & { observation: FileObservationVersion }
  format: DocumentFormat | undefined
  identity: TextFileData['identity'] | null
  docId: string
  binding: number
  ready: Promise<void>
  write?: LocalWrite
  unpublished: WatcherEvent[]
  publishedVersion: number
  watcher: FSWatcher
  realPath: string
  knownHash: string | null
  lastMtimeMs: number | null
  lastSize: number | null
  poll: NodeJS.Timeout
  metadataPoll?: NodeJS.Timeout
  sampleQueued: boolean
  checkQueued: boolean
  pendingCheck?: 'poll' | 'native'
  unverified: boolean
  sample?: Promise<void>
  processedMetadata?: { stamp: string; exists: boolean }
  candidateMetadata?: { stamp: string; exists: boolean }
  candidateSince: number
  closed: boolean
}

const POLL_INTERVAL_MS = 30_000
const METADATA_INTERVAL_MS = 250

/**
 * Кандидат существует, но не может быть открыт как документ.
 * OPEN_NOT_UTF8 входит в список: содержимое не станет документом без правки
 * пользователем, поэтому unverified/error и повторный poll не помогут.
 * OPEN_UNSTABLE и OPEN_READ_FAILED остаются retryable: EACCES/EIO могут быть
 * временными, поэтому для них сохраняем unverified и повторяем поиск на poll.
 */
function isUnusableCandidateError(error: unknown): boolean {
  if (!(error instanceof AppError)) return false
  return (
    error.code === 'OPEN_UNSUPPORTED_EXT' ||
    error.code === 'OPEN_BINARY' ||
    error.code === 'OPEN_NOT_UTF8' ||
    error.code === 'OPEN_UTF16' ||
    error.code === 'OPEN_IS_DIRECTORY' ||
    error.code === 'OPEN_TOO_LARGE'
  )
}

/**
 * Отслеживание внешних изменений открытых файлов.
 * chokidar с awaitWriteFinish корректно обрабатывает atomic-save (temp + rename).
 * Периодический stat — страховка от пропущенных событий (спецификация §7.4).
 */
export class FileWatcher {
  private readonly queue = new SerialQueue()
  private readonly entries = new Map<string, WatchEntry>()
  private sequence = 0
  private binding = 0
  private readonly closing = new Set<Promise<void>>()

  constructor(
    private readonly fs: FileService,
    private readonly logger: Logger,
    private readonly emit: (docId: string, event: WatcherEvent) => void
  ) {}

  watch(docId: string, realPath: string, known: KnownState): FileObservationVersion {
    this.unwatch(docId)
    this.entries.set(docId, this.createEntry(docId, realPath, known))
    return { binding: this.entries.get(docId)!.binding, version: ++this.sequence }
  }

  private createEntry(docId: string, realPath: string, known: KnownState): WatchEntry {
    const entry: WatchEntry = {
      missing: known.hash === null,
      // Изначально отсутствующий target не публикует отдельное missing.
      missingPublished: known.hash === null,
      format: known.format,
      identity: known.identity ?? null,
      docId,
      binding: ++this.binding,
      unpublished: [],
      publishedVersion: 0,
      ready: Promise.resolve(),
      watcher: this.nativeWatcher(realPath),
      realPath,
      knownHash: known.hash,
      lastMtimeMs: known.mtimeMs,
      lastSize: known.size,
      poll: setInterval(() => this.check(entry, true), POLL_INTERVAL_MS),
      sampleQueued: false,
      checkQueued: false,
      unverified: false,
      candidateSince: 0,
      closed: false
    }
    this.connect(entry)
    entry.poll.unref?.()
    if (process.platform === 'darwin') {
      entry.metadataPoll = setInterval(() => this.sampleMetadata(entry), METADATA_INTERVAL_MS)
      entry.metadataPoll.unref?.()
    }
    this.logger.debug('watch.start', { docId: docId.slice(0, 8) })
    return entry
  }

  private nativeWatcher(realPath: string): FSWatcher {
    return watch(path.dirname(realPath), {
      depth: 0,
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 },
      atomic: true,
      followSymlinks: true
    })
  }

  private check(entry: WatchEntry, poll = false): void {
    if (entry.closed) return
    if (!poll || !entry.pendingCheck) entry.pendingCheck = poll ? 'poll' : 'native'
    if (entry.checkQueued) return
    entry.checkQueued = true
    void this.queue
      .run(entry.docId, async () => {
        const pending = entry.pendingCheck
        entry.pendingCheck = undefined
        entry.checkQueued = false
        if (entry.closed) return
        if (pending === 'poll' && !entry.unverified) {
          const stat = await this.fs.statStrict(entry.realPath)
          if (
            !entry.missing &&
            stat.exists &&
            stat.mtimeMs === entry.lastMtimeMs &&
            stat.size === entry.lastSize
          )
            return
        }
        await this.handleChange(entry)
      })
      .catch(() => {
        entry.unverified = true
        this.publish(entry, { type: 'error', message: t('watchFailed') })
      })
  }

  private sampleMetadata(entry: WatchEntry): void {
    if (entry.closed || entry.sampleQueued) return
    // Флаг до enqueue: медленное I/O не накапливает sampler jobs в document queue.
    entry.sampleQueued = true
    entry.sample = this.queue
      .run(entry.docId, async () => {
        if (entry.closed) return
        let stamp: string
        let exists = false
        try {
          const stat = await nodeFs.stat(entry.realPath)
          exists = true
          stamp = JSON.stringify([
            stat.dev,
            stat.ino,
            stat.mode,
            stat.nlink,
            stat.size,
            stat.mtimeMs,
            stat.ctimeMs
          ])
        } catch (error) {
          stamp = JSON.stringify(['error', (error as NodeJS.ErrnoException).code ?? String(error)])
        }
        if (entry.closed) return
        if (stamp === entry.processedMetadata?.stamp) {
          entry.candidateMetadata = undefined
          return
        }
        if (stamp !== entry.candidateMetadata?.stamp) {
          entry.candidateMetadata = { stamp, exists }
          entry.candidateSince = performance.now()
          return
        }
        if (performance.now() - entry.candidateSince < (exists ? 150 : 100)) return
        // Включая первый sample. Stamp до read сохраняет видимость изменения во время read.
        entry.processedMetadata = { stamp, exists }
        entry.candidateMetadata = undefined
        await this.handleChange(entry)
      })
      .catch(() => {
        entry.unverified = true
        this.publish(entry, { type: 'error', message: t('watchFailed') })
      })
      .finally(() => {
        entry.sampleQueued = false
      })
  }

  private confirmExistence(entry: WatchEntry, exists: boolean): void {
    if (!exists && entry.write) entry.write.target = null
    // Read/native/write может подтвердить переход между ticks, даже при уже обновлённом missing.
    // Не заменяем pre-read stamp: инвалидируем только противоречащий cache.
    if (entry.processedMetadata && entry.processedMetadata.exists !== exists)
      entry.processedMetadata = undefined
    if (entry.candidateMetadata && entry.candidateMetadata.exists !== exists)
      entry.candidateMetadata = undefined
  }

  private connect(entry: WatchEntry): void {
    let ready!: () => void
    entry.ready = new Promise<void>((resolve) => {
      ready = resolve
    })
    const changed = (file: string) => {
      if (entry.write?.temporaryPath && file === entry.write.temporaryPath) return
      this.check(entry)
    }
    entry.watcher.on('change', changed)
    entry.watcher.on('add', changed)
    entry.watcher.on('unlink', changed)
    entry.watcher.on('ready', () => {
      ready()
      this.check(entry)
    })
    entry.watcher.on('error', (error: unknown) => {
      const message = error instanceof Error ? error.message.slice(0, 200) : 'watch error'
      this.logger.warn('watch.error', { docId: entry.docId.slice(0, 8), message })
      ready()
      this.publish(entry, { type: 'error', message })
    })
  }

  async beginWrite(
    docId: string,
    target: string,
    known: KnownState,
    expectedHash: string
  ): Promise<LocalWrite> {
    const current = this.entries.get(docId)
    const staged = current?.realPath !== target
    const entry = staged ? this.createEntry(docId, target, known) : current
    // Чтение могло завершиться уже внутри Save, до beginWrite. Его публикация
    // ждёт registry.operations; включаем snapshot в outcome, а не только в поздний IPC.
    const token: LocalWrite = {
      entry,
      staged,
      created: entry.missing,
      expectedHash,
      external: entry.unpublished.some((event) => event.type !== 'error'),
      events: [...entry.unpublished],
      tentative: []
    }
    entry.write = token
    try {
      await entry.ready
      await this.queue.run(docId, () => this.handleChange(entry))
      token.created ||= entry.missing
      return token
    } catch (error) {
      entry.write = undefined
      if (staged) this.closeEntry(entry)
      throw error
    }
  }

  replacementGuard(token: LocalWrite, expected: ReplacementGuard['expected']): ReplacementGuard {
    const { entry } = token
    return {
      expected,
      trackTemporary: (file) => {
        token.temporaryPath = file
      },
      // Одна попытка в очереди чтений. Между попытками watcher продолжает наблюдение.
      exclusive: (replace) =>
        this.queue.run(entry.docId, async () => {
          const current = token.target?.file ?? null
          if (entry.unverified || token.target === undefined) throw new AppError('SAVE_UNKNOWN')
          if (current?.hash !== expected?.hash || current?.mtimeMs !== expected?.mtimeMs)
            throw new AppError('SAVE_CONFLICT')
          await replace()
        })
    }
  }

  async finishWrite(
    token: LocalWrite,
    success: boolean
  ): Promise<{ observation: FileObservationVersion; events: WatcherEvent[] }> {
    const entry = token.entry
    if (success && token.created) {
      // awaitWriteFinish может поглотить add→unlink нового файла. До ответа Save
      // включаем созданный файл в initial scan; старая подписка пока продолжает чтения.
      const previous = entry.watcher
      entry.watcher = this.nativeWatcher(entry.realPath)
      this.connect(entry)
      await entry.ready
      this.closeWatcher(previous)
    }
    return this.queue.run(entry.docId, async () => {
      await this.handleChange(entry)
      entry.write = undefined
      if (success && token.staged) {
        this.unwatch(entry.docId)
        this.entries.set(entry.docId, entry)
      }
      const events = success
        ? token.events
        : [...token.events, ...token.tentative].sort((a, b) => a.observation.version - b.observation.version)
      if (!success && token.staged) this.closeEntry(entry)
      return { observation: { binding: entry.binding, version: this.sequence }, events }
    })
  }

  acknowledge(docId: string, observation: FileObservationVersion): boolean {
    const entry = this.entries.get(docId)
    if (!entry || entry.binding !== observation.binding || entry.publishedVersion >= observation.version)
      return false
    entry.publishedVersion = observation.version
    entry.unpublished = entry.unpublished.filter((event) => event.observation.version > observation.version)
    return true
  }

  /** Помечает наблюдение непроверенным, если оно относится к текущей binding. */
  markUnverified(docId: string, observation: FileObservationVersion): boolean {
    const entry = this.entries.get(docId)
    if (!entry || entry.closed || entry.binding !== observation.binding) return false
    entry.unverified = true
    return true
  }

  /**
   * Отмечает missing опубликованным для текущего эпизода отсутствия. Нужен,
   * когда missing публикует не watcher, а решение о rebind: иначе следующий
   * poll снова пришлёт missing для того же отсутствующего пути.
   * Возвращает false, если эпизод уже помечен или binding устарел.
   */
  markMissingPublished(docId: string, observation: FileObservationVersion): boolean {
    const entry = this.entries.get(docId)
    if (!entry || entry.closed || entry.binding !== observation.binding || entry.missingPublished)
      return false
    entry.missingPublished = true
    return true
  }

  finishRename(docId: string, observation: FileObservationVersion): void {
    const entry = this.entries.get(docId)
    if (entry?.binding !== observation.binding || entry.renamed?.observation.version !== observation.version)
      return
    // Дедупликация действует только до завершения попытки rebind. После отказа
    // следующее native/poll/reconcile чтение может повторить её без изменения файла.
    entry.renamed = undefined
  }

  async readSnapshot(docId: string, read: () => Promise<DiskSnapshot>): Promise<DiskSnapshot> {
    return this.queue.run(docId, async () => {
      const disk = await read()
      const entry = this.entries.get(docId)
      if (!entry) return disk
      const observation = { binding: entry.binding, version: ++this.sequence }
      if (disk.exists) entry.missingPublished = false
      if (disk.exists && (disk.content === null || disk.hash === null)) {
        entry.unverified = true
        return { ...disk, observation }
      }
      // Snapshot возвращается вызывающему как конфликт. Повторное чтение тех же
      // bytes watcher не должно превращать keep(D1) в якобы новую D2.
      entry.knownHash = disk.hash
      entry.lastMtimeMs = disk.mtimeMs
      entry.lastSize = disk.size
      this.confirmExistence(entry, disk.exists)
      entry.missing = !disk.exists || disk.content === null
      await this.handleChange(entry)
      return { ...disk, observation }
    })
  }

  private publish(entry: WatchEntry, change: WatcherChange, own = false): FileObservationVersion | undefined {
    if (entry.closed) return
    const event = {
      ...change,
      path: entry.realPath,
      observation: { binding: entry.binding, version: ++this.sequence }
    }
    const token = entry.write
    if (token) {
      if (own && !token.external) token.tentative.push(event)
      else {
        if (change.type !== 'error') token.external = true
        token.events.push(event)
      }
    } else {
      entry.unpublished.push(event)
      this.emit(entry.docId, event)
    }
    return event.observation
  }

  /** Обновляет известное состояние после открытия/сохранения/применения изменений. */
  noteFileState(
    docId: string,
    state: { hash: string | null; mtimeMs: number | null; size: number | null }
  ): void {
    const entry = this.entries.get(docId)
    if (!entry) return
    void this.queue.run(docId, async () => {
      if (entry.closed) return
      entry.knownHash = state.hash
      entry.lastMtimeMs = state.mtimeMs
      entry.lastSize = state.size
      this.confirmExistence(entry, true)
      entry.missing = false
      entry.missingPublished = false
      await this.handleChange(entry)
    })
  }

  unwatch(docId: string): void {
    const entry = this.entries.get(docId)
    if (!entry) return
    this.closeEntry(entry)
    this.entries.delete(docId)
    this.logger.debug('watch.stop', { docId: docId.slice(0, 8) })
  }

  private closeEntry(entry: WatchEntry): void {
    entry.closed = true
    clearInterval(entry.poll)
    clearInterval(entry.metadataPoll)
    if (entry.sample) {
      const pending = entry.sample
      this.closing.add(pending)
      void pending.finally(() => this.closing.delete(pending)).catch(() => undefined)
    }
    this.closeWatcher(entry.watcher)
  }

  private closeWatcher(watcher: FSWatcher): void {
    const pending = watcher.close().catch((error: unknown) => {
      this.logger.error('watch.close_failed', { message: String(error).slice(0, 200) })
    })
    this.closing.add(pending)
    void pending.finally(() => this.closing.delete(pending))
  }

  async dispose(): Promise<void> {
    for (const docId of [...this.entries.keys()]) this.unwatch(docId)
    await Promise.all(this.closing)
  }

  private async handleChange(entry: WatchEntry): Promise<void> {
    if (entry.closed) return
    const docId = entry.docId
    let file: TextFileData | null = null
    try {
      file = await this.fs.readTextFile(entry.realPath, entry.format)
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'OPEN_NOT_FOUND') {
        if (!entry.closed) {
          entry.unverified = true
          this.publish(entry, {
            type: 'error',
            message:
              error instanceof AppError && error.code === 'OPEN_UNSTABLE' ? error.message : t('watchFailed')
          })
        }
        return
      }
    }
    if (entry.closed) return
    if (!file) {
      let unusableCandidate = false
      let stat: Awaited<ReturnType<FileService['statStrict']>>
      try {
        stat = await this.fs.statStrict(entry.realPath)
      } catch {
        entry.unverified = true
        this.publish(entry, { type: 'error', message: t('watchFailed') })
        return
      }
      if (entry.closed) return
      if (stat.exists) {
        entry.unverified = true
        this.publish(entry, { type: 'error', message: t('watchFailed') })
        return
      }
      if (!stat.exists) {
        let moved: string | null
        try {
          moved = await findRenamedFile(entry.realPath, entry.identity)
        } catch {
          entry.unverified = true
          this.publish(entry, { type: 'error', message: t('watchFailed') })
          return
        }
        if (entry.closed) return
        let candidate: TextFileData | null = null
        if (moved) {
          try {
            candidate = await this.fs.readTextFile(moved)
          } catch (error) {
            if (isUnusableCandidateError(error)) unusableCandidate = true
            else {
              entry.unverified = true
              this.publish(entry, {
                type: 'error',
                message:
                  error instanceof AppError && error.code === 'OPEN_UNSTABLE'
                    ? error.message
                    : t('watchFailed')
              })
              return
            }
          }
        }
        if (entry.closed) return
        if (
          candidate &&
          candidate.identity.ino === entry.identity?.ino &&
          candidate.identity.dev === entry.identity.dev &&
          candidate.identity.nlink === 1
        ) {
          this.confirmExistence(entry, false)
          if (
            entry.renamed?.realPath !== candidate.realPath ||
            entry.renamed.hash !== candidate.hash ||
            entry.renamed.mtimeMs !== candidate.mtimeMs
          ) {
            const observation = this.publish(entry, {
              type: 'renamed',
              oldPath: entry.realPath,
              file: candidate
            })
            if (observation)
              entry.renamed = {
                realPath: candidate.realPath,
                hash: candidate.hash,
                mtimeMs: candidate.mtimeMs,
                observation
              }
          }
          entry.missing = true
          // missingPublished не сбрасываем: если missing уже опубликован для эпизода,
          // повторный renamed на следующем poll не должен порождать второй missing.
          entry.unverified = false
          return
        }
        if (candidate) {
          entry.unverified = true
          this.publish(entry, { type: 'error', message: t('watchFailed') })
          return
        }
        try {
          if ((await this.fs.statStrict(entry.realPath)).exists) {
            entry.unverified = true
            this.publish(entry, { type: 'error', message: t('watchFailed') })
            return
          }
        } catch {
          entry.unverified = true
          this.publish(entry, { type: 'error', message: t('watchFailed') })
          return
        }
      }
      if (entry.closed) return
      this.confirmExistence(entry, false)
      entry.renamed = undefined
      entry.unverified = false
      this.handleMissing(entry, unusableCandidate ? 'renamed' : 'deleted')
      return
    }
    this.confirmExistence(entry, true)
    entry.unverified = false
    entry.missingPublished = false
    entry.renamed = undefined
    entry.identity = file.identity
    const appeared = entry.missing
    entry.missing = false
    let observation: FileObservationVersion | undefined
    if (appeared || file.hash !== entry.knownHash) {
      entry.knownHash = file.hash
      entry.lastMtimeMs = file.mtimeMs
      entry.lastSize = file.size
      this.logger.info('watch.changed', { docId: docId.slice(0, 8), size: file.size })
      observation = this.publish(
        entry,
        { type: appeared ? 'appeared' : 'changed', file },
        file.hash === entry.write?.expectedHash
      )
    }
    if (entry.write) {
      entry.write.target = {
        file,
        observation: observation ?? { binding: entry.binding, version: ++this.sequence }
      }
    }
  }

  private handleMissing(entry: WatchEntry, reason: 'deleted' | 'renamed' = 'deleted'): void {
    if (entry.closed || entry.missingPublished) return
    entry.missing = true
    entry.missingPublished = true
    this.logger.info('watch.missing', { docId: entry.docId.slice(0, 8) })
    this.publish(entry, { type: 'missing', reason })
  }
}

export async function findRenamedFile(
  oldPath: string,
  identity: TextFileData['identity'] | null
): Promise<string | null> {
  if (!identity || !identity.ino || identity.nlink !== 1) return null
  try {
    await nodeFs.lstat(oldPath)
    return null
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const dir = path.dirname(oldPath)
  let names: string[]
  try {
    names = await nodeFs.readdir(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    try {
      await nodeFs.stat(dir)
    } catch (statError) {
      if ((statError as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw statError
    }
    throw error
  }
  const matches: string[] = []
  for (const name of names) {
    const candidate = path.join(dir, name)
    let stat: Awaited<ReturnType<typeof nodeFs.lstat>>
    try {
      stat = await nodeFs.lstat(candidate)
    } catch (error) {
      // Запись каталога могла исчезнуть между readdir и lstat.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    if (stat?.isFile() && stat.dev === identity.dev && stat.ino === identity.ino) {
      if (stat.nlink !== 1) return null
      matches.push(candidate)
    }
  }
  return matches.length === 1 ? matches[0]! : null
}
