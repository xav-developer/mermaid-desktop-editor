import { promises as fs, type Stats } from 'node:fs'
import path from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import {
  EXPLORER_MAX_WATCHERS,
  isExplorerRelativePath,
  type ExplorerDirectoryRequest,
  type ExplorerEntry,
  type ExplorerError,
  type ExplorerInvalidation,
  type ExplorerListing,
  type ExplorerRootResult,
  type ExplorerState
} from '@shared/explorer'
import type { Settings } from '@shared/ipc'

const READ_TIMEOUT = 15_000
const READY_TIMEOUT = 5_000
const COALESCE_MS = 75
const METADATA_INTERVAL_MS = 250

class ExplorerFailure extends Error {
  constructor(readonly code: ExplorerError | 'canceled') {
    super(code)
  }
}

async function bounded<T>(operation: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ExplorerFailure('busy')), ms)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

interface Subscription {
  watcher: FSWatcher
  ready: Promise<void>
  cancel: () => void
  revision: number
  error?: ExplorerError
  timer?: ReturnType<typeof setTimeout>
  metadata?: { stamp: string; identity?: string }
  metadataPoll?: ReturnType<typeof setInterval>
  sampling: boolean
  sample?: Promise<void>
  needsReplacement?: boolean
}

/** Один экземпляр принадлежит одному окну. Чтение не меняет раскрытие дерева. */
export class DirectoryExplorer {
  private state: ExplorerState
  private intent = 0
  private disposed = false
  private epoch = 0
  private desired = new Map<string, symbol>()
  private subscriptions = new Map<string, Subscription>()
  private closing = new Set<Promise<void>>()
  private readers = new Map<string, Promise<ExplorerListing>>()
  private revisions = new Map<string, number>()
  readonly ready: Promise<void>

  constructor(
    initial: Settings['explorer'],
    private readonly publish: (event: ExplorerInvalidation) => void,
    private readonly persist: (patch: Partial<Settings['explorer']>) => Promise<unknown>
  ) {
    this.state = { ...initial, generation: 0 }
    this.ready = this.restore()
  }

  snapshot(): ExplorerState {
    return { ...this.state }
  }

  private async restore(): Promise<void> {
    const root = this.state.rootPath
    if (!root) return
    const intent = this.intent
    try {
      const canonical = await this.validateRoot(root)
      if (this.disposed || intent !== this.intent) return
      this.state.rootPath = canonical
      this.state.generation++
    } catch {
      if (!this.disposed && intent === this.intent) this.state.error = 'unavailable'
    }
  }

  beginIntent(): number {
    return ++this.intent
  }

  private async validateRoot(target: string): Promise<string> {
    if (!path.isAbsolute(target) || target.includes('\0') || target.length > 4096)
      throw new ExplorerFailure('unavailable')
    return bounded(
      (async () => {
        const canonical = await fs.realpath(target)
        const handle = await fs.opendir(canonical)
        await handle.close()
        return canonical
      })(),
      READ_TIMEOUT
    )
  }

  async choose(target: string, intent = this.beginIntent()): Promise<ExplorerRootResult> {
    try {
      const rootPath = await this.validateRoot(target)
      if (this.disposed || intent !== this.intent) return { ok: false, canceled: true }
      this.invalidateSubscriptions()
      this.revisions.clear()
      this.state = { ...this.state, rootPath, visible: true, generation: this.state.generation + 1 }
      delete this.state.error
      await this.persist({ rootPath, visible: true })
      if (this.disposed || intent !== this.intent) return { ok: false, canceled: true }
      return { ok: true, state: this.snapshot() }
    } catch {
      return this.disposed || intent !== this.intent
        ? { ok: false, canceled: true }
        : { ok: false, error: 'unavailable' }
    }
  }

  async preferences(patch: { visible?: boolean; width?: number }): Promise<ExplorerState> {
    if (this.disposed) throw new ExplorerFailure('canceled')
    if (patch.visible === false) this.invalidateSubscriptions()
    Object.assign(this.state, patch)
    await this.persist(patch)
    return this.snapshot()
  }

  private current(generation: number, epoch: number): boolean {
    return !this.disposed && generation === this.state.generation && epoch === this.epoch
  }

  /** Проверка каждого компонента исключает обход промежуточной ссылки, даже внутри root. */
  private async directory(relativePath: string, root: string): Promise<string> {
    if (!path.isAbsolute(root)) throw new ExplorerFailure('unavailable')
    if (!isExplorerRelativePath(relativePath, process.platform)) throw new ExplorerFailure('unavailable')
    const components = relativePath === '' ? [] : relativePath.split('/')
    let target = root
    for (const part of ['', ...components]) {
      if (part) target = path.join(target, part)
      const stat = await fs.lstat(target)
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new ExplorerFailure('unavailable')
    }
    const canonical = await fs.realpath(target)
    const relative = path.relative(root, canonical)
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
      throw new ExplorerFailure('unavailable')
    return target
  }

  setDisplayed(generation: number, paths: string[]): void {
    if (this.disposed || generation !== this.state.generation) throw new ExplorerFailure('canceled')
    if (paths.length > EXPLORER_MAX_WATCHERS) throw new ExplorerFailure('limit')
    const next = new Map(
      (this.state.visible ? paths : []).map((key) => [key, this.desired.get(key) ?? Symbol()])
    )
    // Повторное раскрытие получает новый lease, даже если старое I/O ещё выполняется.
    for (const key of this.desired.keys()) {
      if (!next.has(key)) this.readers.delete(`${generation}:${this.epoch}:${key}`)
    }
    this.desired = next
    for (const [key, sub] of this.subscriptions) {
      if (!this.desired.has(key)) this.remove(key, sub)
    }
  }

  private remove(key: string, sub: Subscription): void {
    this.subscriptions.delete(key)
    sub.cancel()
    clearTimeout(sub.timer)
    clearInterval(sub.metadataPoll)
    if (sub.sample) {
      const pending = sub.sample
      this.closing.add(pending)
      void pending.finally(() => this.closing.delete(pending)).catch(() => undefined)
    }
    const closing = sub.watcher.close()
    this.closing.add(closing)
    void closing.finally(() => this.closing.delete(closing)).catch(() => undefined)
  }

  private invalidateSubscriptions(): void {
    this.epoch++
    this.desired.clear()
    this.readers.clear()
    for (const [key, sub] of this.subscriptions) this.remove(key, sub)
  }

  private async directoryMetadata(target: string): Promise<NonNullable<Subscription['metadata']>> {
    try {
      const stat = await fs.lstat(target)
      return {
        stamp: JSON.stringify([
          stat.dev,
          stat.ino,
          stat.mode,
          stat.mtimeMs,
          stat.ctimeMs,
          stat.isDirectory(),
          stat.isSymbolicLink()
        ]),
        identity: `${stat.dev}:${stat.ino}`
      }
    } catch (error) {
      return { stamp: JSON.stringify(['error', (error as NodeJS.ErrnoException).code ?? String(error)]) }
    }
  }

  private subscribe(
    key: string,
    target: string,
    generation: number,
    epoch: number,
    metadata?: Subscription['metadata']
  ): Subscription {
    const existing = this.subscriptions.get(key)
    if (existing && !existing.error && !existing.needsReplacement) return existing
    if (existing) this.remove(key, existing)
    const watcher = watch(target, {
      depth: 0,
      followSymlinks: false,
      ignoreInitial: true,
      atomic: false,
      // Chokidar 6 иначе может ждать собственный rescan при target→symlink и close.
      ...(process.platform === 'darwin'
        ? {
            ignored: (candidate: string, stats?: Stats) =>
              candidate === target && Boolean(stats?.isSymbolicLink())
          }
        : {})
    })
    let resolve!: () => void
    let reject!: (reason: unknown) => void
    const ready = new Promise<void>((done, fail) => {
      resolve = done
      reject = fail
    })
    // close может удалить listener ready: отмена завершает ожидание независимо от Chokidar.
    const sub: Subscription = {
      watcher,
      ready,
      metadata,
      sampling: false,
      revision: (this.revisions.get(key) ?? 0) + 1,
      cancel: () => reject(new ExplorerFailure('canceled'))
    }
    void ready.catch(() => undefined)
    this.subscriptions.set(key, sub)
    this.revisions.set(key, sub.revision)
    const live = (): boolean => this.current(generation, epoch) && this.subscriptions.get(key) === sub
    const changed = (): void => {
      if (!live()) return
      sub.revision++
      this.revisions.set(key, sub.revision)
      if (sub.timer) return
      sub.timer = setTimeout(() => {
        sub.timer = undefined
        if (live())
          this.publish({
            generation,
            relativePath: key,
            revision: sub.revision,
            ...(sub.error ? { error: sub.error } : {})
          })
      }, COALESCE_MS)
    }
    watcher.once('ready', resolve)
    watcher.on('all', changed)
    watcher.on('error', () => {
      sub.error = 'watch'
      clearInterval(sub.metadataPoll)
      reject(new ExplorerFailure('watch'))
      changed()
    })
    if (process.platform === 'darwin') {
      sub.metadataPoll = setInterval(() => {
        if (!live() || sub.error || sub.sampling) return
        sub.sampling = true
        sub.sample = this.directoryMetadata(target)
          .then((next) => {
            if (!live() || sub.error || next.stamp === sub.metadata?.stamp) return
            if (next.identity !== undefined && next.identity !== sub.metadata?.identity)
              sub.needsReplacement = true
            sub.metadata = next
            changed()
          })
          .finally(() => {
            sub.sampling = false
          })
      }, METADATA_INTERVAL_MS)
      sub.metadataPoll.unref?.()
    }
    return sub
  }

  read(request: ExplorerDirectoryRequest): Promise<ExplorerListing> {
    const { generation, relativePath } = request
    const epoch = this.epoch
    const key = `${generation}:${epoch}:${relativePath}`
    const existing = this.readers.get(key)
    if (existing) return existing
    const pending = this.readDirectory(request, epoch)
    this.readers.set(key, pending)
    void pending.finally(() => {
      if (this.readers.get(key) === pending) this.readers.delete(key)
    })
    return pending
  }

  private async readDirectory(request: ExplorerDirectoryRequest, epoch: number): Promise<ExplorerListing> {
    const { generation, relativePath } = request
    const root = this.state.rootPath
    const lease = this.desired.get(relativePath)
    const live = (): boolean =>
      this.current(generation, epoch) && lease !== undefined && this.desired.get(relativePath) === lease
    let revision = 0
    let sub: Subscription | undefined
    let revisionExhaustion = false
    const check = (): void => {
      if (!root || !live()) throw new ExplorerFailure('canceled')
    }
    try {
      check()
      const target = await bounded(this.directory(relativePath, root!), READ_TIMEOUT)
      check()
      const existing = this.subscriptions.get(relativePath)
      let metadata: Subscription['metadata']
      if (process.platform === 'darwin' && (!existing || existing.error || existing.needsReplacement)) {
        metadata = await bounded(this.directoryMetadata(target), READ_TIMEOUT)
        check()
      }
      sub = this.subscribe(relativePath, target, generation, epoch, metadata)
      await bounded(sub.ready, READY_TIMEOUT)
      check()
      for (let attempt = 0; attempt < 3; attempt++) {
        if (this.subscriptions.get(relativePath) !== sub) throw new ExplorerFailure('canceled')
        if (sub.error) throw new ExplorerFailure(sub.error)
        revision = sub.revision
        const entries = await bounded(this.list(relativePath, root!), READ_TIMEOUT)
        check()
        if (this.subscriptions.get(relativePath) !== sub) throw new ExplorerFailure('canceled')
        if (sub.error) throw new ExplorerFailure(sub.error)
        if (revision !== sub.revision) continue
        if (relativePath === '') delete this.state.error
        return { ...request, revision, ok: true, entries }
      }
      revisionExhaustion = true
      throw new ExplorerFailure('busy')
    } catch (error) {
      const code = !live() ? 'canceled' : error instanceof ExplorerFailure ? error.code : 'unavailable'
      const active = this.subscriptions.get(relativePath)
      // directory() может завершиться ошибкой до присваивания sub; retry нужен новый watcher.
      const retain = revisionExhaustion && code === 'busy' && active === sub && sub && !sub.error
      if (active && !retain && code !== 'canceled' && (!sub || active === sub)) {
        this.remove(relativePath, active)
      }
      return { ...request, revision, ok: false, error: code }
    }
  }

  private async list(relativePath: string, root: string): Promise<ExplorerEntry[]> {
    const target = await this.directory(relativePath, root)
    const dirents = await fs.readdir(target, { withFileTypes: true })
    const entries: ExplorerEntry[] = []
    for (const dirent of dirents) {
      const child = relativePath ? `${relativePath}/${dirent.name}` : dirent.name
      const absolute = path.join(target, dirent.name)
      let kind: ExplorerEntry['kind'] | undefined
      let canonicalPath: string | undefined
      if (dirent.isDirectory()) kind = 'directory'
      else if (dirent.isSymbolicLink()) {
        try {
          const stat = await fs.stat(absolute)
          if (stat.isDirectory()) kind = 'directory-link'
          else if (stat.isFile() && /\.(mmd|mermaid)$/i.test(dirent.name)) {
            kind = 'file'
            canonicalPath = await fs.realpath(absolute)
          }
        } catch {
          // Исчезнувшая или оборванная ссылка не является обычным Mermaid-файлом.
        }
      } else if (dirent.isFile() && /\.(mmd|mermaid)$/i.test(dirent.name)) {
        kind = 'file'
        canonicalPath = absolute
      }
      if (kind)
        entries.push({
          name: dirent.name,
          relativePath: child,
          kind,
          path: absolute,
          ...(canonicalPath ? { canonicalPath } : {})
        })
    }
    // Повторная проверка закрывает обычную гонку замены каталога ссылкой во время чтения.
    await this.directory(relativePath, root)
    entries.sort(
      (a, b) =>
        Number(a.kind === 'file') - Number(b.kind === 'file') ||
        (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    )
    return entries
  }

  /** Синхронная инвалидизация предшествует любому await в shutdown. */
  dispose(): Promise<void> {
    this.disposed = true
    this.intent++
    this.invalidateSubscriptions()
    return Promise.all(this.closing).then(() => undefined)
  }
}
