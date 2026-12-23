import { computed, reactive } from 'vue'
import type { PreloadApi } from '../../../preload'
import {
  EXPLORER_MAX_TRAVERSAL,
  EXPLORER_MAX_WATCHERS,
  inExplorerBranch,
  type ExplorerEntry,
  type ExplorerError,
  type ExplorerInvalidation,
  type ExplorerRootResult,
  type ExplorerExternalResult,
  type ExplorerState
} from '@shared/explorer'

export interface ExplorerNode extends ExplorerEntry {
  rootId: string
  key: string
  children?: string[]
  loading: boolean
  error?: ExplorerError
  revision: number
}

export function createExplorerStore(api: PreloadApi['explorer']) {
  const state = reactive({
    roots: [] as ExplorerState['roots'],
    platform: 'linux' as NodeJS.Platform,
    revision: -1,
    visible: false,
    width: 240,
    selected: null as string | null,
    expanded: new Set<string>(),
    nodes: new Map<string, ExplorerNode>(),
    running: false,
    processed: 0,
    partial: false,
    error: undefined as ExplorerError | undefined
  })
  const keyOf = (rootId: string, relativePath: string): string => JSON.stringify([rootId, relativePath])
  const branch = (candidate: string, parent: string): boolean => {
    const [root, path] = JSON.parse(candidate) as [string, string]
    const [parentRoot, parentPath] = JSON.parse(parent) as [string, string]
    return root === parentRoot && inExplorerBranch(path, parentPath)
  }
  let epoch = 0
  let job: { target: string; canceled: boolean } | undefined
  let disposed = false
  let selectionVersion = 0
  let externalSelectionVersion = 0
  let lastRootRepair: { rootId: string; before: number; after: number } | undefined
  let syncQueue = Promise.resolve()
  let subscribed: string[] = []
  let preferenceQueue = Promise.resolve()
  let queuedWidth: { width: number } | undefined
  const pendingPreferences: { visible?: boolean; width?: number } = {}
  const preferenceVersions = { visible: 0, width: 0 }
  const readers = new Map<string, { id: symbol; promise: Promise<boolean> }>()
  const dirty = new Set<string>()
  const refreshes = new Map<string, ReturnType<typeof setTimeout>>()
  function cancelRefresh(key: string): void {
    clearTimeout(refreshes.get(key))
    refreshes.delete(key)
  }
  const rows = computed(() => {
    const output: Array<{ node: ExplorerNode; depth: number; position: number; size: number }> = []
    const stack = state.roots
      .map((root, index) => ({
        node: state.nodes.get(keyOf(root.id, ''))!,
        depth: 1,
        position: index + 1,
        size: state.roots.length
      }))
      .filter(({ node }) => node)
      .reverse()
    while (stack.length) {
      const row = stack.pop()!
      output.push(row)
      if (!state.expanded.has(row.node.key)) continue
      const children = row.node.children ?? []
      for (let index = children.length - 1; index >= 0; index--) {
        const key = children[index]!
        const node = state.nodes.get(key)
        if (node) stack.push({ node, depth: row.depth + 1, position: index + 1, size: children.length })
      }
    }
    return output
  })
  const selectedFolder = computed(() => {
    if (state.selected === null) return null
    const node = state.nodes.get(state.selected)
    return node?.kind === 'directory' ? node : null
  })
  const displayed = (): string[] => {
    if (!state.visible) return []
    return rows.value
      .filter(
        ({ node }) => node.relativePath === '' || (node.kind === 'directory' && state.expanded.has(node.key))
      )
      .map(({ node }) => node.key)
  }
  function cancel(): void {
    if (job) {
      job.canceled = true
      state.partial = true
    }
    job = undefined
    state.running = false
  }
  function sync(): Promise<void> {
    const paths = displayed()
    for (const key of refreshes.keys()) {
      if (paths.includes(key)) continue
      cancelRefresh(key)
      dirty.delete(key)
    }
    for (const key of readers.keys()) {
      if (paths.includes(key)) continue
      readers.delete(key)
      dirty.delete(key)
      const node = state.nodes.get(key)
      if (node) node.loading = false
    }
    const current = epoch
    const operation = syncQueue
      .catch(() => undefined)
      .then(async () => {
        if (disposed || current !== epoch) return
        const nowDisplayed = new Set(displayed())
        // Промежуточное collapse должно снять lease, даже если ветка уже раскрыта снова.
        const currentPaths = paths.filter((key) => {
          const node = state.nodes.get(key)
          return node && nowDisplayed.has(key) && !state.roots.find((root) => root.id === node.rootId)?.error
        })
        const currentSet = new Set(currentPaths)
        const retained = subscribed.filter((key) => currentSet.has(key))
        const retainedSet = new Set(retained)
        const allowed = [...retained, ...currentPaths.filter((key) => !retainedSet.has(key))].slice(
          0,
          EXPLORER_MAX_WATCHERS
        )
        const allowedSet = new Set(allowed)
        for (const key of currentPaths) {
          const node = state.nodes.get(key)
          if (!node) continue
          if (!allowedSet.has(key)) node.error = 'limit'
        }
        const changed =
          allowed.length !== subscribed.length || allowed.some((key, index) => key !== subscribed[index])
        await api.subscribe({
          directories: allowed.map((key) => {
            const node = state.nodes.get(key)!
            return { rootId: node.rootId, relativePath: node.relativePath }
          })
        })
        subscribed = allowed
        if (changed) {
          for (const key of allowed) if (state.nodes.get(key)?.error === 'limit') void load(key)
        }
      })
    syncQueue = operation
    return operation
  }
  function removeBranch(key: string): void {
    for (const candidate of state.nodes.keys()) {
      if (!branch(candidate, key)) continue
      cancelRefresh(candidate)
      dirty.delete(candidate)
      state.nodes.delete(candidate)
      state.expanded.delete(candidate)
    }
  }
  function repairSelection(): void {
    let selected = state.selected
    while (selected !== null && !state.nodes.has(selected)) {
      const [rootId, path] = JSON.parse(selected) as [string, string]
      selected = path === '' ? null : keyOf(rootId, path.slice(0, Math.max(0, path.lastIndexOf('/'))))
    }
    if (state.selected !== selected) {
      selectionVersion++
      externalSelectionVersion++
      state.selected = selected
    }
  }
  async function load(key: string): Promise<boolean> {
    if (disposed || !state.visible || !displayed().includes(key)) return false
    cancelRefresh(key)
    const existing = readers.get(key)
    if (existing) return existing.promise
    const id = Symbol()
    const current = epoch
    const node = state.nodes.get(key)
    if (!node) return false
    // Корень с ошибкой не подписывается (sync исключает его), поэтому чтение
    // заменило бы ошибку доступности на 'limit'. Сохраняем причину и не читаем.
    const rootError = state.roots.find((root) => root.id === node.rootId)?.error
    if (rootError) {
      node.error = rootError
      return false
    }
    node.loading = true
    delete node.error
    const valid = (): boolean =>
      !disposed &&
      current === epoch &&
      readers.get(key)?.id === id &&
      state.nodes.get(key) === node &&
      state.visible &&
      displayed().includes(key)
    const operation: Promise<boolean> = (async () => {
      try {
        await sync()
        if (!subscribed.includes(key)) {
          if (valid()) node.error = 'limit'
          return false
        }
        for (let attempt = 0; attempt < 3 && valid(); attempt++) {
          dirty.delete(key)
          const result = await api.read({ rootId: node.rootId, relativePath: node.relativePath })
          if (!valid()) return false
          if (node.error && node.error !== 'busy') return false
          if (!result.ok) {
            if (result.error !== 'busy') dirty.delete(key)
            if (result.error !== 'canceled') node.error = result.error
            return false
          }
          if (dirty.has(key) || result.revision < node.revision) continue
          const next = new Set(result.entries.map((entry) => keyOf(node.rootId, entry.relativePath)))
          for (const previous of node.children ?? []) if (!next.has(previous)) removeBranch(previous)
          for (const entry of result.entries) {
            const previous = state.nodes.get(keyOf(node.rootId, entry.relativePath))
            if (previous && previous.kind !== entry.kind) removeBranch(keyOf(node.rootId, entry.relativePath))
            const retained = state.nodes.get(keyOf(node.rootId, entry.relativePath))
            if (retained) Object.assign(retained, entry)
            else
              state.nodes.set(keyOf(node.rootId, entry.relativePath), {
                loading: false,
                revision: -1,
                ...entry,
                rootId: node.rootId,
                key: keyOf(node.rootId, entry.relativePath)
              })
          }
          node.children = result.entries.map((entry) => keyOf(node.rootId, entry.relativePath))
          node.revision = result.revision
          if (node.relativePath === '') state.error = undefined
          repairSelection()
          await sync()
          if (!valid()) return false
          if (dirty.has(key)) continue
          return true
        }
        if (valid()) node.error = 'busy'
        return false
      } catch {
        if (valid()) dirty.delete(key)
        if (valid()) node.error = displayed().length > EXPLORER_MAX_WATCHERS ? 'limit' : 'unavailable'
        return false
      } finally {
        // Освобождаем reader до settle: invalidation не наследует уже завершённый Promise.
        if (readers.get(key)?.id === id) {
          const refresh = valid() && dirty.has(key) && (!node.error || node.error === 'busy')
          readers.delete(key)
          node.loading = false
          if (refresh) {
            const timer = setTimeout(() => {
              if (refreshes.get(key) !== timer) return
              refreshes.delete(key)
              if (
                disposed ||
                current !== epoch ||
                state.nodes.get(key) !== node ||
                readers.has(key) ||
                !state.visible ||
                !displayed().includes(key) ||
                !dirty.has(key) ||
                (node.error && node.error !== 'busy')
              )
                return
              void load(key)
            }, 75)
            refreshes.set(key, timer)
          }
        }
      }
    })()
    readers.set(key, { id, promise: operation })
    return operation
  }
  async function reloadDisplayed(): Promise<void> {
    await Promise.all(
      displayed()
        .filter((key) => {
          const node = state.nodes.get(key)
          return (
            node && !(node.relativePath === '' && state.roots.find((root) => root.id === node.rootId)?.error)
          )
        })
        .map((key) => load(key))
    )
  }
  async function apply(snapshot: ExplorerState, widthOnly = false): Promise<void> {
    if (disposed || snapshot.revision <= state.revision) return
    const previousRoots = state.roots
    const visible = pendingPreferences.visible ?? snapshot.visible
    const width = pendingPreferences.width ?? snapshot.width
    // Ответ на запись ширины может опередить ответ на добавление или изменение корня.
    if (
      widthOnly &&
      visible === state.visible &&
      snapshot.roots.length === previousRoots.length &&
      snapshot.roots.every((root, index) => {
        const previous = previousRoots[index]
        return (
          previous && root.id === previous.id && root.path === previous.path && root.error === previous.error
        )
      })
    ) {
      state.revision = snapshot.revision
      state.width = width
      return
    }
    const removed = previousRoots.filter((root) => !snapshot.roots.some((next) => next.id === root.id))
    for (const root of removed) {
      const key = keyOf(root.id, '')
      if (job && branch(job.target, key)) cancel()
      removeBranch(key)
      for (const reader of readers.keys()) if (branch(reader, key)) readers.delete(reader)
    }
    if (state.selected && !state.nodes.has(state.selected)) {
      const oldIndex = previousRoots.findIndex(
        (root) => keyOf(root.id, '') === state.selected || branch(state.selected!, keyOf(root.id, ''))
      )
      const neighbor = snapshot.roots[Math.min(Math.max(oldIndex, 0), snapshot.roots.length - 1)]
      const rootId = previousRoots[oldIndex]?.id
      const before = selectionVersion
      selectionVersion++
      externalSelectionVersion++
      if (rootId && removed.some((root) => root.id === rootId)) {
        lastRootRepair = { rootId, before, after: selectionVersion }
      }
      state.selected = neighbor ? keyOf(neighbor.id, '') : null
    }
    for (const root of snapshot.roots) {
      const key = keyOf(root.id, '')
      const existing = state.nodes.get(key)
      const windows = state.platform === 'win32'
      const name =
        root.path
          .split(windows ? /[\\/]+/ : /\/+/)
          .filter(Boolean)
          .pop() ?? root.path
      if (!existing) {
        state.nodes.set(key, {
          name,
          path: root.path,
          rootId: root.id,
          key,
          relativePath: '',
          kind: 'directory',
          loading: false,
          revision: -1,
          error: root.error
        })
        state.expanded.add(key)
        if (state.selected === null && selectionVersion === 0) state.selected = key
      } else {
        existing.path = root.path
        existing.name = name
        if (root.error) existing.error = root.error
        else if (state.roots.find((previous) => previous.id === root.id)?.error) delete existing.error
      }
    }
    state.roots = snapshot.roots
    state.revision = snapshot.revision
    state.visible = visible
    state.width = width
    void sync()
      .then(() => (state.visible ? reloadDisplayed() : undefined))
      .catch(() => {
        if (!disposed) state.error = 'watch'
      })
  }
  async function accept(
    result: ExplorerRootResult,
    selectionAtStart = selectionVersion,
    retryRootId?: string
  ): Promise<ExplorerError | undefined> {
    if (result.ok) {
      void apply(result.state)
      const key = keyOf(result.rootId, '')
      // Main отменяет retry, если исходный root удалён до commit; rootId не переиспользуется.
      const collisionRepair =
        retryRootId !== undefined &&
        retryRootId !== result.rootId &&
        lastRootRepair?.rootId === retryRootId &&
        lastRootRepair.before === selectionAtStart &&
        lastRootRepair.after === selectionVersion &&
        !result.state.roots.some((root) => root.id === retryRootId) &&
        result.state.roots.some((root) => root.id === result.rootId)
      if (state.nodes.has(key) && (selectionAtStart === selectionVersion || collisionRepair)) {
        state.selected = key
        selectionVersion++
        externalSelectionVersion++
        state.expanded.add(key)
        if (!state.visible) void setVisible(true)
        else void load(key)
      }
    } else if (!result.canceled) {
      await apply(result.state)
      return result.error
    }
    return undefined
  }
  async function external(
    result: ExplorerExternalResult,
    selection = externalSelectionVersion
  ): Promise<void> {
    void apply(result.state)
    const last = result.folders.filter((folder) => folder.result.ok).at(-1)?.result
    if (last?.ok) {
      const key = keyOf(last.rootId, '')
      if (state.nodes.has(key) && selection === externalSelectionVersion) {
        state.selected = key
        selectionVersion++
        state.expanded.add(key)
        if (!state.visible) void setVisible(true)
        else void load(key)
      }
    }
  }
  async function choose(): Promise<ExplorerError | undefined> {
    const selectionAtStart = selectionVersion
    return accept(await api.choose(), selectionAtStart)
  }
  async function remove(rootId: string): Promise<ExplorerError | undefined> {
    const result = await api.remove(rootId)
    await apply(result.state)
    return result.ok ? undefined : result.error
  }
  async function retry(rootId: string): Promise<ExplorerError | undefined> {
    const selectionAtStart = selectionVersion
    return accept(await api.retry(rootId), selectionAtStart, rootId)
  }
  function persist(patch: { visible: boolean } | { width: number }): Promise<void> {
    const key = 'width' in patch ? 'width' : 'visible'
    const version = ++preferenceVersions[key]
    Object.assign(pendingPreferences, patch)
    preferenceQueue = preferenceQueue
      .catch(() => undefined)
      .then(async () => {
        if (disposed) return
        if (patch === queuedWidth) queuedWidth = undefined
        let snapshot: ExplorerState
        try {
          snapshot = await api.preferences(patch)
        } finally {
          if (version === preferenceVersions[key]) delete pendingPreferences[key]
        }
        await apply(snapshot, key === 'width')
      })
    return preferenceQueue
  }
  async function setVisible(visible: boolean): Promise<void> {
    if (state.visible === visible) return
    state.visible = visible
    cancel()
    epoch++
    readers.clear()
    for (const key of refreshes.keys()) cancelRefresh(key)
    dirty.clear()
    for (const node of state.nodes.values()) node.loading = false
    const current = epoch
    try {
      await persist({ visible })
      if (disposed || current !== epoch) return
      await sync()
      if (visible) await reloadDisplayed()
    } catch {
      state.error = 'watch'
    }
  }
  function setWidth(width: number): void {
    state.width = width
    if (queuedWidth) {
      queuedWidth.width = width
      pendingPreferences.width = width
      return
    }
    queuedWidth = { width }
    void persist(queuedWidth).catch(() => {
      state.error = 'unavailable'
    })
  }
  function collapse(target: string): void {
    if (job && (branch(target, job.target) || branch(job.target, target))) cancel()
    for (const key of state.expanded) if (branch(key, target)) state.expanded.delete(key)
    if (state.selected !== null && state.selected !== target && branch(state.selected, target)) {
      selectionVersion++
      externalSelectionVersion++
      state.selected = target
    }
    void sync().catch(() => {
      state.error = 'watch'
    })
  }
  async function expand(target: string): Promise<boolean> {
    if (state.nodes.get(target)?.kind !== 'directory' || !state.visible || disposed) return false
    state.expanded.add(target)
    return load(target)
  }
  async function toggle(target: string): Promise<void> {
    if (state.expanded.has(target)) collapse(target)
    else await expand(target)
  }
  async function expandSelected(): Promise<void> {
    if (!selectedFolder.value || job || !state.visible) return
    const traversal = { target: selectedFolder.value.key, canceled: false }
    job = traversal
    state.running = true
    state.processed = 0
    state.partial = false
    const stack = [traversal.target]
    const current = epoch
    try {
      while (stack.length && !traversal.canceled && current === epoch && !disposed) {
        if (state.processed >= EXPLORER_MAX_TRAVERSAL) {
          state.partial = true
          state.error = 'limit'
          break
        }
        const key = stack.pop()!
        const ok = await expand(key)
        if (traversal.canceled || current !== epoch || disposed) break
        state.processed++
        if (!ok) {
          state.partial = true
          continue
        }
        const children = state.nodes.get(key)?.children ?? []
        for (const child of [...children].reverse()) {
          if (state.nodes.get(child)?.kind === 'directory') stack.push(child)
        }
      }
    } finally {
      if (job === traversal) {
        job = undefined
        state.running = false
      }
    }
  }
  function changed(event: ExplorerInvalidation): void {
    if (event.state) {
      void apply(event.state).catch(() => {
        if (!disposed) state.error = 'watch'
      })
      return
    }
    if (!state.visible || disposed) return
    const key = keyOf(event.rootId, event.relativePath)
    const node = state.nodes.get(key)
    if (!node || !displayed().includes(key)) return
    if (event.error) {
      cancelRefresh(key)
      dirty.delete(key)
      node.error = event.error
      return
    }
    if (event.revision <= node.revision) return
    node.revision = event.revision
    dirty.add(key)
    if (refreshes.has(key)) return
    void load(key)
  }
  const unsubscribe = api.onChanged(changed)
  function dispose(): void {
    disposed = true
    cancel()
    epoch++
    for (const key of refreshes.keys()) cancelRefresh(key)
    dirty.clear()
    unsubscribe()
  }
  return {
    select: (key: string) => {
      if (state.nodes.has(key)) {
        selectionVersion++
        externalSelectionVersion++
        state.selected = key
      }
    },
    state,
    setPlatform: (platform: NodeJS.Platform) => {
      state.platform = platform
    },
    rows,
    selectedFolder,
    choose,
    accept,
    external,
    selectionToken: () => externalSelectionVersion,
    remove,
    retry,
    setVisible,
    setWidth,
    expandSelected,
    collapse,
    toggle,
    load,
    cancel,
    dispose,
    init: async () => {
      await apply(await api.state())
      await sync()
      if (state.visible) await reloadDisplayed()
    }
  }
}

export type ExplorerStore = ReturnType<typeof createExplorerStore>
