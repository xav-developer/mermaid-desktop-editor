import { promises as fs, type Stats } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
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
  type ExplorerRemoveResult,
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
  private disposed = false
  private epoch = 0
  private desired = new Map<string, symbol>()
  private limited = new Set<string>()
  private subscriptions = new Map<string, Subscription>()
  private closing = new Set<Promise<void>>()
  private readers = new Map<string, Promise<ExplorerListing>>()
  private revisions = new Map<string, number>()
  private identities = new Map<string, string>()
  private restoring = new Map<string, symbol>()
  private mutations: Promise<unknown> = Promise.resolve()
  readonly ready: Promise<void>

  constructor(
    initial: Settings['explorer'],
    private readonly publish: (event: ExplorerInvalidation) => void,
    private readonly persist: (patch: Partial<Settings['explorer']>) => Promise<unknown>
  ) {
    this.state = { roots: [], visible: initial.visible, width: initial.width, revision: 0 }
    this.ready = this.restore(initial.rootPaths)
    // publish может бросить при закрытом окне; ready остаётся наблюдаемым,
    // но отклонение не должно становиться unhandled rejection.
    void this.ready.catch(() => undefined)
  }

  snapshot(): ExplorerState {
    return { ...this.state, roots: this.state.roots.map((root) => ({ ...root })) }
  }

  private async restore(paths: string[]): Promise<void> {
    const roots = paths.map((target) => ({ id: randomUUID(), path: target, error: 'busy' as const }))
    this.state.roots = roots
    await Promise.all(
      roots.map(async (root) => {
        const token = Symbol()
        const target = root.path
        this.restoring.set(root.id, token)
        let validated: { canonical: string; identity: string } | undefined
        try {
          validated = await this.validateRoot(target)
        } catch {
          // Ошибка относится только к этой попытке восстановления.
        }
        const commit = async (collision: ExplorerState['roots'][number] | undefined): Promise<void> => {
          if (this.disposed || this.restoring.get(root.id) !== token) return
          const index = this.state.roots.findIndex((item) => item.id === root.id)
          if (index < 0 || this.state.roots[index]!.path !== target) return
          if (!validated) {
            this.state.roots[index]!.error = 'unavailable'
          } else {
            const { canonical, identity } = validated
            const collisionIndex = collision ? this.state.roots.indexOf(collision) : -1
            if (collisionIndex >= 0 && collisionIndex < index) {
              this.state.roots.splice(index, 1)
              this.invalidateRoot(root.id)
            } else {
              if (collisionIndex >= 0) {
                const duplicate = this.state.roots[collisionIndex]!
                this.state.roots.splice(collisionIndex, 1)
                this.restoring.delete(duplicate.id)
                this.identities.delete(duplicate.id)
                this.invalidateRoot(duplicate.id)
              }
              const current = this.state.roots.find((item) => item.id === root.id)!
              current.path = canonical
              delete current.error
              this.identities.set(root.id, identity)
            }
          }
          this.restoring.delete(root.id)
          this.state.revision++
          this.publish({ rootId: root.id, relativePath: '', revision: 0, state: this.snapshot() })
        }
        try {
          if (validated)
            await this.withCollision(validated.canonical, validated.identity, root.id, () => true, commit)
          else await this.enqueue(() => commit(undefined))
        } catch {
          validated = undefined
          await this.enqueue(() => commit(undefined))
        }
      })
    )
  }

  private async withCollision<T>(
    canonical: string,
    identity: string,
    exclude: string | undefined,
    canMutate: () => boolean,
    commit: (collision: ExplorerState['roots'][number] | undefined) => Promise<T>
  ): Promise<T> {
    const retry = Symbol()
    for (;;) {
      if (this.disposed) throw new ExplorerFailure('canceled')
      const candidates = this.state.roots
        .filter((root) => root.id !== exclude && identity !== '' && this.identities.get(root.id) === identity)
        .map((root) => ({ root, path: root.path }))
      const exact = this.state.roots.find((root) => root.id !== exclude && root.path === canonical)
      // Проверяем только возможные совпадения, вне очереди и с обычным timeout.
      // Непроверенная identity не считается подтверждённым совпадением: недоступный
      // посторонний root не должен мешать добавить существующую папку. Отмену владельца
      // это не ослабляет — она по-прежнему прерывает операцию.
      const checked = exact
        ? []
        : await Promise.all(
            candidates.map(async ({ path }) => {
              try {
                return await this.validateRoot(path, canMutate)
              } catch (error) {
                if (
                  this.disposed ||
                  !canMutate() ||
                  (error instanceof ExplorerFailure && error.code === 'canceled')
                )
                  throw error
                return undefined
              }
            })
          )
      const result = await this.enqueue(async () => {
        if (this.disposed || !canMutate()) throw new ExplorerFailure('canceled')
        const currentExact = this.state.roots.find((root) => root.id !== exclude && root.path === canonical)
        if (currentExact) return commit(currentExact)
        if (exact) return retry
        const current = this.state.roots.filter(
          (root) => root.id !== exclude && identity !== '' && this.identities.get(root.id) === identity
        )
        if (
          current.length !== candidates.length ||
          current.some(
            (root, index) => root !== candidates[index]?.root || root.path !== candidates[index]?.path
          )
        )
          return retry
        const match = candidates.find((_, index) => checked[index]?.identity === identity)
        return commit(match?.root)
      })
      if (result !== retry) return result as T
    }
  }

  private async validateRoot(
    target: string,
    canMutate: () => boolean = () => true
  ): Promise<{ canonical: string; identity: string }> {
    if (!path.isAbsolute(target) || target.includes('\0') || target.length > 4096)
      throw new ExplorerFailure('unavailable')
    let expired = false
    const check = (): void => {
      if (expired || this.disposed || !canMutate()) throw new ExplorerFailure('canceled')
    }
    try {
      return await bounded(
        (async () => {
          const canonical = await fs.realpath(target)
          check()
          const handle = await fs.opendir(canonical)
          try {
            check()
          } finally {
            await handle.close()
          }
          check()
          const stat = await fs.stat(canonical)
          check()
          const identity =
            Number.isSafeInteger(stat.dev) && Number.isSafeInteger(stat.ino) && stat.dev > 0 && stat.ino > 0
              ? `${stat.dev}:${stat.ino}`
              : ''
          return { canonical, identity }
        })(),
        READ_TIMEOUT
      )
    } finally {
      expired = true
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.mutations.then(async () => {
      return operation()
    })
    this.mutations = next.catch(() => undefined)
    return next
  }

  private paths(): string[] {
    return this.state.roots.map((root) => root.path)
  }

  async choose(target: string, canMutate: () => boolean = () => true): Promise<ExplorerRootResult> {
    try {
      const { canonical, identity } = await this.validateRoot(target, canMutate)
      return await this.withCollision(canonical, identity, undefined, canMutate, async (collision) => {
        if (this.disposed || !canMutate()) return { ok: false, canceled: true }
        let root = collision
        if (!root) {
          root = { id: randomUUID(), path: canonical }
          this.identities.set(root.id, identity)
          this.state.roots.push(root)
          this.state.revision++
        } else if (root.error) {
          root.path = canonical
          delete root.error
          this.identities.set(root.id, identity)
          this.state.revision++
        }
        this.restoring.delete(root.id)
        if (!this.state.visible) {
          this.state.visible = true
          this.state.revision++
        }
        await this.persist({ rootPaths: this.paths(), visible: true })
        if (this.disposed || !canMutate()) return { ok: false, canceled: true }
        return { ok: true, rootId: root.id, state: this.snapshot() }
      })
    } catch {
      return this.disposed || !canMutate()
        ? { ok: false, canceled: true }
        : { ok: false, error: 'unavailable', state: this.snapshot() }
    }
  }

  removeRoot(rootId: string): Promise<ExplorerRemoveResult> {
    return this.enqueue(async () => {
      const index = this.state.roots.findIndex((root) => root.id === rootId)
      if (this.disposed || index < 0) return { ok: false, error: 'unavailable', state: this.snapshot() }
      this.state.roots.splice(index, 1)
      this.restoring.delete(rootId)
      this.identities.delete(rootId)
      this.invalidateRoot(rootId)
      this.state.revision++
      try {
        await this.persist({ rootPaths: this.paths() })
        return { ok: true, state: this.snapshot() }
      } catch {
        return { ok: false, error: 'unavailable', state: this.snapshot() }
      }
    })
  }

  async retry(rootId: string): Promise<ExplorerRootResult> {
    const root = this.state.roots.find((item) => item.id === rootId)
    if (!root || this.disposed) return { ok: false, error: 'unavailable', state: this.snapshot() }
    const target = root.path
    const token = Symbol()
    this.restoring.set(rootId, token)
    let validated: { canonical: string; identity: string } | undefined
    try {
      validated = await this.validateRoot(target)
    } catch {
      // Проверка актуальности попытки выполняется внутри очереди.
    }
    try {
      const commit = async (
        collision: ExplorerState['roots'][number] | undefined
      ): Promise<ExplorerRootResult> => {
        if (
          this.disposed ||
          this.restoring.get(rootId) !== token ||
          !this.state.roots.includes(root) ||
          root.path !== target
        )
          return { ok: false, canceled: true }
        this.restoring.delete(rootId)
        if (!validated) {
          if (root.error === 'busy') {
            root.error = 'unavailable'
            this.state.revision++
          }
          return { ok: false, error: 'unavailable', state: this.snapshot() }
        }
        const { canonical, identity } = validated
        if (collision) {
          this.state.roots = this.state.roots.filter((item) => item.id !== rootId)
          this.identities.delete(rootId)
          this.invalidateRoot(rootId)
        } else {
          root.path = canonical
          delete root.error
          this.identities.set(rootId, identity)
        }
        this.state.revision++
        await this.persist({ rootPaths: this.paths() })
        if (this.disposed) return { ok: false, canceled: true }
        return { ok: true, rootId: collision?.id ?? rootId, state: this.snapshot() }
      }
      return validated
        ? await this.withCollision(validated.canonical, validated.identity, rootId, () => true, commit)
        : await this.enqueue(() => commit(undefined))
    } catch {
      return this.disposed
        ? { ok: false, canceled: true }
        : { ok: false, error: 'unavailable', state: this.snapshot() }
    }
  }

  preferences(patch: { visible?: boolean; width?: number }): Promise<ExplorerState> {
    return this.enqueue(async () => {
      if (this.disposed) throw new ExplorerFailure('canceled')
      if (patch.visible === false) this.invalidateSubscriptions()
      if (
        (patch.visible !== undefined && patch.visible !== this.state.visible) ||
        (patch.width !== undefined && patch.width !== this.state.width)
      ) {
        Object.assign(this.state, patch)
        this.state.revision++
      }
      await this.persist(patch)
      return this.snapshot()
    })
  }

  private current(rootId: string, epoch: number): boolean {
    return !this.disposed && this.state.roots.some((root) => root.id === rootId) && epoch === this.epoch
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

  setDisplayed(directories: ExplorerDirectoryRequest[]): void {
    if (
      this.disposed ||
      directories.some(
        ({ rootId, relativePath }) =>
          !this.state.roots.some((root) => root.id === rootId) ||
          !isExplorerRelativePath(relativePath, process.platform)
      )
    )
      throw new ExplorerFailure('canceled')
    const keys = [...new Set(directories.map((item) => JSON.stringify([item.rootId, item.relativePath])))]
    const requested = this.state.visible
      ? keys.filter((key) => {
          const [rootId] = JSON.parse(key) as [string, string]
          return !this.state.roots.find((root) => root.id === rootId)?.error
        })
      : []
    const requestedSet = new Set(requested)
    // Сначала сохраняем действующие leases: порядок нового snapshot не вытесняет их.
    const retained = [...this.desired.keys()].filter((key) => requestedSet.has(key))
    const retainedSet = new Set(retained)
    const admitted = [...retained, ...requested.filter((key) => !retainedSet.has(key))]
    const next = new Map(
      admitted.slice(0, EXPLORER_MAX_WATCHERS).map((key) => [key, this.desired.get(key) ?? Symbol()])
    )
    this.limited = new Set(admitted.slice(EXPLORER_MAX_WATCHERS))
    // Повторное раскрытие получает новый lease, даже если старое I/O ещё выполняется.
    for (const key of this.desired.keys()) {
      if (!next.has(key)) this.readers.delete(`${this.epoch}:${key}`)
    }
    this.desired = next
    for (const [key, sub] of this.subscriptions) {
      if (!this.desired.has(key)) this.remove(key, sub)
    }
  }

  private invalidateRoot(rootId: string): void {
    for (const key of this.limited) {
      if ((JSON.parse(key) as string[])[0] === rootId) this.limited.delete(key)
    }
    for (const key of this.desired.keys()) {
      if ((JSON.parse(key) as string[])[0] !== rootId) continue
      this.desired.delete(key)
      this.readers.delete(`${this.epoch}:${key}`)
      const sub = this.subscriptions.get(key)
      if (sub) this.remove(key, sub)
      this.revisions.delete(key)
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
    this.limited.clear()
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
    request: ExplorerDirectoryRequest,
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
    const live = (): boolean => this.current(request.rootId, epoch) && this.subscriptions.get(key) === sub
    const changed = (): void => {
      if (!live()) return
      sub.revision++
      this.revisions.set(key, sub.revision)
      if (sub.timer) return
      sub.timer = setTimeout(() => {
        sub.timer = undefined
        if (live())
          this.publish({
            ...request,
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
    const { rootId, relativePath } = request
    const epoch = this.epoch
    const key = `${epoch}:${JSON.stringify([rootId, relativePath])}`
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
    const { rootId, relativePath } = request
    const rootState = this.state.roots.find((item) => item.id === rootId)
    const root = rootState?.path
    const key = JSON.stringify([rootId, relativePath])
    if (rootState?.error && !this.disposed && this.state.visible && epoch === this.epoch)
      return { ...request, revision: 0, ok: false, error: rootState.error }
    if (root && !this.disposed && epoch === this.epoch && this.limited.has(key))
      return { ...request, revision: 0, ok: false, error: 'limit' }
    const lease = this.desired.get(key)
    const live = (): boolean =>
      this.current(rootId, epoch) && lease !== undefined && this.desired.get(key) === lease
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
      const existing = this.subscriptions.get(key)
      let metadata: Subscription['metadata']
      if (process.platform === 'darwin' && (!existing || existing.error || existing.needsReplacement)) {
        metadata = await bounded(this.directoryMetadata(target), READ_TIMEOUT)
        check()
      }
      sub = this.subscribe(key, target, request, epoch, metadata)
      await bounded(sub.ready, READY_TIMEOUT)
      check()
      for (let attempt = 0; attempt < 3; attempt++) {
        if (this.subscriptions.get(key) !== sub) throw new ExplorerFailure('canceled')
        if (sub.error) throw new ExplorerFailure(sub.error)
        revision = sub.revision
        const entries = await bounded(this.list(relativePath, root!), READ_TIMEOUT)
        check()
        if (this.subscriptions.get(key) !== sub) throw new ExplorerFailure('canceled')
        if (sub.error) throw new ExplorerFailure(sub.error)
        if (revision !== sub.revision) continue
        return { ...request, revision, ok: true, entries }
      }
      revisionExhaustion = true
      throw new ExplorerFailure('busy')
    } catch (error) {
      const code = !live() ? 'canceled' : error instanceof ExplorerFailure ? error.code : 'unavailable'
      const active = this.subscriptions.get(key)
      // directory() может завершиться ошибкой до присваивания sub; retry нужен новый watcher.
      const retain = revisionExhaustion && code === 'busy' && active === sub && sub && !sub.error
      if (active && !retain && code !== 'canceled' && (!sub || active === sub)) {
        this.remove(key, active)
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
    this.invalidateSubscriptions()
    return Promise.all(this.closing).then(() => undefined)
  }
}
