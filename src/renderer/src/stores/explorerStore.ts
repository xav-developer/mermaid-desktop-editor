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
  type ExplorerState
} from '@shared/explorer'

export interface ExplorerNode extends ExplorerEntry {
  children?: string[]
  loading: boolean
  error?: ExplorerError
  revision: number
}

export function createExplorerStore(api: PreloadApi['explorer']) {
  const state = reactive({
    rootPath: null as string | null,
    generation: 0,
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
  let epoch = 0
  let job: { target: string; canceled: boolean } | undefined
  let disposed = false
  let syncQueue = Promise.resolve()
  let preferenceQueue = Promise.resolve()
  const readers = new Map<string, { id: symbol; promise: Promise<boolean> }>()
  const dirty = new Set<string>()
  const refreshes = new Map<string, ReturnType<typeof setTimeout>>()
  function cancelRefresh(key: string): void {
    clearTimeout(refreshes.get(key))
    refreshes.delete(key)
  }
  const rows = computed(() => {
    const output: Array<{ node: ExplorerNode; depth: number; position: number; size: number }> = []
    const root = state.nodes.get('')
    if (!root) return output
    const stack = [{ node: root, depth: 1, position: 1, size: 1 }]
    while (stack.length) {
      const row = stack.pop()!
      output.push(row)
      if (!state.expanded.has(row.node.relativePath)) continue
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
    if (!state.visible || !state.rootPath) return []
    return rows.value
      .filter(
        ({ node }) =>
          node.relativePath === '' || (node.kind === 'directory' && state.expanded.has(node.relativePath))
      )
      .map(({ node }) => node.relativePath)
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
    const generation = state.generation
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
        if (paths.length > EXPLORER_MAX_WATCHERS) throw new Error('limit')
        await api.subscribe({ generation, paths })
      })
    syncQueue = operation
    return operation
  }
  function removeBranch(key: string): void {
    for (const candidate of state.nodes.keys()) {
      if (!inExplorerBranch(candidate, key)) continue
      cancelRefresh(candidate)
      dirty.delete(candidate)
      state.nodes.delete(candidate)
      state.expanded.delete(candidate)
    }
  }
  function repairSelection(): void {
    let selected = state.selected
    while (selected !== null && !state.nodes.has(selected)) {
      selected = selected === '' ? null : selected.slice(0, Math.max(0, selected.lastIndexOf('/')))
    }
    state.selected = selected
  }
  async function load(key: string): Promise<boolean> {
    if (disposed || !state.visible || !displayed().includes(key)) return false
    cancelRefresh(key)
    const existing = readers.get(key)
    if (existing) return existing.promise
    const id = Symbol()
    const current = epoch
    const generation = state.generation
    const node = state.nodes.get(key)
    if (!node) return false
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
        for (let attempt = 0; attempt < 3 && valid(); attempt++) {
          dirty.delete(key)
          const result = await api.read({ generation, relativePath: key })
          if (!valid() || result.generation !== generation) return false
          if (node.error && node.error !== 'busy') return false
          if (!result.ok) {
            if (result.error !== 'busy') dirty.delete(key)
            if (result.error !== 'canceled') node.error = result.error
            return false
          }
          if (dirty.has(key) || result.revision < node.revision) continue
          const next = new Set(result.entries.map((entry) => entry.relativePath))
          for (const previous of node.children ?? []) if (!next.has(previous)) removeBranch(previous)
          for (const entry of result.entries) {
            const previous = state.nodes.get(entry.relativePath)
            if (previous && previous.kind !== entry.kind) removeBranch(entry.relativePath)
            const retained = state.nodes.get(entry.relativePath)
            if (retained) Object.assign(retained, entry)
            else state.nodes.set(entry.relativePath, { loading: false, revision: -1, ...entry })
          }
          node.children = result.entries.map((entry) => entry.relativePath)
          node.revision = result.revision
          if (key === '') state.error = undefined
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
                generation !== state.generation ||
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
    const current = epoch
    for (const key of displayed()) {
      if (current !== epoch || !state.visible || disposed) return
      await load(key)
    }
  }
  async function apply(snapshot: ExplorerState): Promise<void> {
    if (disposed || snapshot.generation < state.generation) return
    if (snapshot.generation !== state.generation || snapshot.rootPath !== state.rootPath) {
      cancel()
      state.partial = false
      state.processed = 0
      epoch++
      readers.clear()
      for (const key of refreshes.keys()) cancelRefresh(key)
      dirty.clear()
      state.nodes.clear()
      state.expanded.clear()
      state.selected = snapshot.rootPath ? '' : null
      if (snapshot.rootPath) {
        state.nodes.set('', {
          name: snapshot.rootPath.split(/[\\/]/).filter(Boolean).pop() ?? snapshot.rootPath,
          relativePath: '',
          path: snapshot.rootPath,
          kind: 'directory',
          loading: false,
          revision: -1,
          error: snapshot.error
        })
        state.expanded.add('')
      }
    }
    Object.assign(state, snapshot)
    state.error = snapshot.error
    if (state.visible) await reloadDisplayed()
  }
  async function accept(result: ExplorerRootResult): Promise<ExplorerError | undefined> {
    if (result.ok) await apply(result.state)
    else if (!result.canceled) return result.error
    return undefined
  }
  async function choose(): Promise<ExplorerError | undefined> {
    return accept(await api.choose())
  }
  function persist(patch: { visible?: boolean; width?: number }): Promise<void> {
    preferenceQueue = preferenceQueue
      .catch(() => undefined)
      .then(async () => {
        if (disposed) return
        await api.preferences(patch)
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
    void persist({ width }).catch(() => {
      state.error = 'unavailable'
    })
  }
  function collapse(target: string): void {
    if (job && (inExplorerBranch(target, job.target) || inExplorerBranch(job.target, target))) cancel()
    for (const key of state.expanded) if (inExplorerBranch(key, target)) state.expanded.delete(key)
    if (state.selected !== null && state.selected !== target && inExplorerBranch(state.selected, target))
      state.selected = target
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
    const traversal = { target: selectedFolder.value.relativePath, canceled: false }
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
    if (event.generation !== state.generation || !state.visible || disposed) return
    const node = state.nodes.get(event.relativePath)
    if (!node || !displayed().includes(event.relativePath)) return
    if (event.error) {
      cancelRefresh(event.relativePath)
      dirty.delete(event.relativePath)
      node.error = event.error
      return
    }
    if (event.revision <= node.revision) return
    node.revision = event.revision
    dirty.add(event.relativePath)
    if (refreshes.has(event.relativePath)) return
    void load(event.relativePath)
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
      if (state.nodes.has(key)) state.selected = key
    },
    state,
    rows,
    selectedFolder,
    choose,
    accept,
    setVisible,
    setWidth,
    expandSelected,
    collapse,
    toggle,
    load,
    cancel,
    dispose,
    init: async () => apply(await api.state())
  }
}

export type ExplorerStore = ReturnType<typeof createExplorerStore>
