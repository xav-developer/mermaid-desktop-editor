import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createExplorerStore, type ExplorerStore } from '../../src/renderer/src/stores/explorerStore'
import type { PreloadApi } from '../../src/preload'
import type { ExplorerEntry, ExplorerInvalidation, ExplorerListing, ExplorerState } from '@shared/explorer'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
const folder = (key: string): ExplorerEntry => ({
  name: key,
  relativePath: key,
  path: `/root/${key}`,
  kind: 'directory'
})
const file = (key: string): ExplorerEntry => ({ ...folder(key), kind: 'file' })
let store: ExplorerStore
let api: PreloadApi['explorer']
let changed: (event: ExplorerInvalidation) => void
let revision: number
let tree: Record<string, ExplorerEntry[]>
const snapshot: ExplorerState = { rootPath: '/root', generation: 1, visible: true, width: 240 }

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  revision = 0
  tree = { '': [folder('a'), folder('b')], a: [file('a/visible.mmd')], b: [] }
  api = {
    state: async () => snapshot,
    read: vi.fn(async (request) => ({
      ...request,
      ok: true,
      revision,
      entries: tree[request.relativePath] ?? []
    })),
    subscribe: vi.fn(async () => {}),
    preferences: vi.fn(async (patch) => ({ ...snapshot, ...patch })),
    choose: async () => ({ ok: false, canceled: true }),
    external: async () => ({ files: [], ignoredFolders: 0 }),
    identity: async () => null,
    onChanged: (callback) => {
      changed = callback
      return vi.fn()
    }
  }
  store = createExplorerStore(api)
  await store.init()
  await store.toggle('a')
  vi.mocked(api.read).mockClear()
  vi.mocked(api.subscribe).mockClear()
})

afterEach(() => {
  store.dispose()
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function invalidate(relativePath = 'a') {
  changed({ generation: 1, relativePath, revision: ++revision })
}

async function busyWithDirty(key = 'a', error: 'busy' | 'watch' | 'unavailable' | 'canceled' = 'busy') {
  const entered = deferred<void>()
  const response = deferred<ExplorerListing>()
  vi.mocked(api.read).mockImplementationOnce(() => {
    entered.resolve()
    return response.promise
  })
  const pending = store.load(key)
  await entered.promise
  invalidate(key)
  response.resolve({ generation: 1, relativePath: key, revision, ok: false, error })
  expect(await pending).toBe(false)
}

it('notification → busy: failed promise остаётся false, один coalesced refresh восстанавливает дерево', async () => {
  await busyWithDirty()
  expect(store.state.nodes.get('a')).toMatchObject({ error: 'busy', loading: false })
  expect(api.read).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(1)
  tree.a = [file('a/after-burst.mmd')]
  await vi.advanceTimersByTimeAsync(74)
  expect(api.read).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(api.read).toHaveBeenCalledTimes(2)
  expect(store.state.nodes.get('a')).toMatchObject({ children: ['a/after-burst.mmd'], loading: false })
  expect(store.state.nodes.get('a')?.error).toBeUndefined()
  expect(vi.getTimerCount()).toBe(0)
})

it('busy → notification: busy сам не повторяется; новая revision восстанавливает error node', async () => {
  vi.mocked(api.read).mockResolvedValueOnce({
    generation: 1,
    relativePath: 'a',
    revision: 0,
    ok: false,
    error: 'busy'
  })
  expect(await store.load('a')).toBe(false)
  await vi.advanceTimersByTimeAsync(750)
  expect(api.read).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
  expect(api.subscribe).toHaveBeenLastCalledWith({ generation: 1, paths: ['', 'a'] })
  invalidate()
  await vi.advanceTimersByTimeAsync(0)
  expect(api.read).toHaveBeenCalledTimes(2)
  expect(store.state.nodes.get('a')?.error).toBeUndefined()
})

it('новые события объединяются с pending refresh без сдвига первого deadline', async () => {
  await busyWithDirty()
  await vi.advanceTimersByTimeAsync(25)
  invalidate()
  invalidate()
  await vi.advanceTimersByTimeAsync(25)
  invalidate()
  expect(api.read).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(1)
  await vi.advanceTimersByTimeAsync(24)
  expect(api.read).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(api.read).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

it('duplicate/old revision не создаёт follow-up и не повторяет busy без новой invalidation', async () => {
  vi.mocked(api.read).mockResolvedValueOnce({
    generation: 1,
    relativePath: 'a',
    revision: 0,
    ok: false,
    error: 'busy'
  })
  expect(await store.load('a')).toBe(false)
  for (const value of [0, 0, -1]) changed({ generation: 1, relativePath: 'a', revision: value })
  await vi.advanceTimersByTimeAsync(750)
  expect(api.read).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['watch', 'unavailable', 'canceled'] as const)(
  '%s не повторяется из-за старого dirty',
  async (error) => {
    await busyWithDirty('a', error)
    await vi.advanceTimersByTimeAsync(750)
    expect(api.read).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  }
)

it('watch notification во время busy load запрещает follow-up из-за прежнего dirty', async () => {
  const entered = deferred<void>()
  const response = deferred<ExplorerListing>()
  vi.mocked(api.read).mockImplementationOnce(() => {
    entered.resolve()
    return response.promise
  })
  const pending = store.load('a')
  await entered.promise
  invalidate()
  changed({ generation: 1, relativePath: 'a', revision: ++revision, error: 'watch' })
  response.resolve({ generation: 1, relativePath: 'a', revision, ok: false, error: 'watch' })
  expect(await pending).toBe(false)
  await vi.advanceTimersByTimeAsync(750)
  expect(store.state.nodes.get('a')?.error).toBe('watch')
  expect(api.read).toHaveBeenCalledTimes(1)
})

it('watch notification после освобождения busy reader отменяет pending refresh до deadline', async () => {
  await busyWithDirty()
  expect(store.state.nodes.get('a')).toMatchObject({ error: 'busy', loading: false })
  expect(api.read).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(1)
  await vi.advanceTimersByTimeAsync(74)
  changed({ generation: 1, relativePath: 'a', revision: ++revision, error: 'watch' })
  expect(store.state.nodes.get('a')).toMatchObject({ error: 'watch', loading: false })
  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(1)
  await vi.advanceTimersByTimeAsync(750)
  expect(api.read).toHaveBeenCalledTimes(1)
  expect(store.state.nodes.get('a')).toMatchObject({ error: 'watch', loading: false })
  expect(vi.getTimerCount()).toBe(0)
})

it('три invalidation при trailing sync: budget 3, затем quiet recovery вне failed promise', async () => {
  let subscriptions = 0
  vi.mocked(api.subscribe).mockImplementation(async () => {
    if (++subscriptions >= 2 && subscriptions <= 4) invalidate()
  })
  expect(await store.load('a')).toBe(false)
  expect(api.read).toHaveBeenCalledTimes(3)
  expect(store.state.nodes.get('a')).toMatchObject({ error: 'busy', loading: false })
  await vi.advanceTimersByTimeAsync(74)
  expect(api.read).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(1)
  expect(api.read).toHaveBeenCalledTimes(4)
  expect(store.state.nodes.get('a')?.error).toBeUndefined()
  await vi.advanceTimersByTimeAsync(750)
  expect(api.read).toHaveBeenCalledTimes(4)
})

it('непрерывные новые invalidations: bounded rate/concurrency, прекращение burst даёт recovery', async () => {
  let changing = true
  let active = 0
  let maximum = 0
  vi.mocked(api.read).mockImplementation(async (request) => {
    active++
    maximum = Math.max(maximum, active)
    try {
      await Promise.resolve()
      if (changing) {
        invalidate(request.relativePath)
        return { ...request, revision, ok: false, error: 'busy' }
      }
      return { ...request, revision, ok: true, entries: tree[request.relativePath] ?? [] }
    } finally {
      active--
    }
  })
  expect(await store.load('a')).toBe(false)
  for (let round = 1; round <= 4; round++) {
    await vi.advanceTimersByTimeAsync(74)
    expect(api.read).toHaveBeenCalledTimes(round)
    await vi.advanceTimersByTimeAsync(1)
    expect(api.read).toHaveBeenCalledTimes(round + 1)
    expect(maximum).toBe(1)
    expect(vi.getTimerCount()).toBe(1)
  }
  changing = false
  await vi.advanceTimersByTimeAsync(75)
  expect(api.read).toHaveBeenCalledTimes(6)
  expect(store.state.nodes.get('a')?.error).toBeUndefined()
  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(750)
  expect(api.read).toHaveBeenCalledTimes(6)
})

it.each(['collapse', 'hide', 'root', 'removeBranch', 'dispose', 'explicitRetry'] as const)(
  'pending timer без active reader: %s отменяет stale/duplicate refresh',
  async (action) => {
    await busyWithDirty()
    expect(vi.getTimerCount()).toBe(1)
    expect(store.state.nodes.get('a')?.loading).toBe(false)
    if (action === 'collapse') store.collapse('a')
    if (action === 'hide') await store.setVisible(false)
    if (action === 'root')
      await store.accept({ ok: true, state: { ...snapshot, rootPath: '/new', generation: 2 } })
    if (action === 'removeBranch') {
      tree[''] = [folder('b')]
      await store.load('')
      expect(store.state.nodes.has('a')).toBe(false)
    }
    if (action === 'dispose') store.dispose()
    if (action === 'explicitRetry') expect(await store.load('a')).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    const reads = vi.mocked(api.read).mock.calls.length
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(150)
    expect(api.read).toHaveBeenCalledTimes(reads)
  }
)

it.each(['collapse/re-expand', 'hide/show'] as const)(
  '%s не наследует pending refresh старого operation',
  async (action) => {
    await busyWithDirty()
    expect(vi.getTimerCount()).toBe(1)
    if (action === 'collapse/re-expand') {
      store.collapse('a')
      await store.toggle('a')
    } else {
      await store.setVisible(false)
      await store.setVisible(true)
    }
    const reads = vi.mocked(api.read).mock.calls.length
    expect(store.state.nodes.get('a')?.error).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(150)
    expect(api.read).toHaveBeenCalledTimes(reads)
  }
)

it('collapse root сохраняет root subscription и её pending refresh', async () => {
  await busyWithDirty('')
  store.collapse('')
  await vi.advanceTimersByTimeAsync(75)
  expect(api.read).toHaveBeenCalledTimes(2)
  expect(api.subscribe).toHaveBeenLastCalledWith({ generation: 1, paths: [''] })
  expect(store.state.expanded.has('')).toBe(false)
  expect(store.state.nodes.get('')?.error).toBeUndefined()
})

it('cancel отменяет только traversal, а не pending watcher refresh', async () => {
  await busyWithDirty()
  store.cancel()
  await vi.advanceTimersByTimeAsync(75)
  expect(api.read).toHaveBeenCalledTimes(2)
  expect(store.state.nodes.get('a')?.error).toBeUndefined()
  expect(store.state.running).toBe(false)
})

it('background recovery не возобновляет завершённый partial traversal', async () => {
  const entered = deferred<void>()
  const response = deferred<ExplorerListing>()
  vi.mocked(api.read).mockImplementationOnce(() => {
    entered.resolve()
    return response.promise
  })
  store.select('a')
  const traversal = store.expandSelected()
  await entered.promise
  invalidate()
  response.resolve({ generation: 1, relativePath: 'a', revision, ok: false, error: 'busy' })
  await traversal
  expect(store.state).toMatchObject({ running: false, partial: true, processed: 1 })
  tree.a = [folder('a/deep')]
  await vi.advanceTimersByTimeAsync(75)
  expect(api.read).toHaveBeenCalledTimes(2)
  expect(store.state.nodes.get('a')?.error).toBeUndefined()
  expect(store.state).toMatchObject({ running: false, partial: true, processed: 1 })
  expect(store.state.expanded.has('a/deep')).toBe(false)
})
