import { expect, it, vi } from 'vitest'
import { createExplorerStore } from '../../src/renderer/src/stores/explorerStore'
import type { PreloadApi } from '../../src/preload'
import type { ExplorerListing, ExplorerState } from '@shared/explorer'
import { EXPLORER_MAX_WATCHERS } from '@shared/explorer'

const key = (id: string, path = ''): string => JSON.stringify([id, path])
const roots = [
  { id: 'a', path: '/one/docs' },
  { id: 'b', path: '/two/docs' }
]
const snapshot: ExplorerState = { revision: 1, roots, visible: true, width: 240 }
function fixture() {
  let changed = (_event: import('@shared/explorer').ExplorerInvalidation): void => {}
  const api: PreloadApi['explorer'] = {
    state: vi.fn(async () => snapshot),
    read: vi.fn(async (request) => ({
      ...request,
      revision: 0,
      ok: true,
      entries: request.relativePath
        ? []
        : [{ name: 'sub', relativePath: 'sub', kind: 'directory', path: `/${request.rootId}/sub` }]
    })),
    subscribe: vi.fn(async () => {}),
    choose: vi.fn(async () => ({ ok: false as const, canceled: true as const })),
    remove: vi.fn(async () => ({
      ok: true as const,
      state: { ...snapshot, revision: 2, roots: [roots[1]!] }
    })),
    retry: vi.fn(async () => ({ ok: false as const, canceled: true as const })),
    preferences: vi.fn(async (patch) => ({ ...snapshot, ...patch })),
    external: vi.fn(async () => ({ files: [], folders: [], state: snapshot })),
    classify: async () => false,
    addPath: async () => ({ ok: false, canceled: true }),
    identity: vi.fn(async () => null),
    onChanged: (cb) => {
      changed = cb
      return () => {}
    }
  }
  return { api, changed: (event: Parameters<typeof changed>[0]) => changed(event) }
}
it('автоматический выбор batch не отменяет следующий root, ручной выбор сохраняется', async () => {
  const { api } = fixture()
  const store = createExplorerStore(api)
  await store.init()
  const token = store.selectionToken()
  const result = (rootId: string) => ({
    files: [],
    folders: [
      {
        path: roots.find((root) => root.id === rootId)!.path,
        result: { ok: true as const, rootId, state: snapshot }
      }
    ],
    state: snapshot
  })
  await store.external(result('a'), token)
  await store.external(result('b'), token)
  expect(store.state.selected).toBe(key('b'))
  store.select(key('a'))
  await store.external(result('b'), token)
  expect(store.state.selected).toBe(key('a'))
  store.dispose()
})

it.each([true, false])(
  'удаление выбранного root защищает выбор от старого batch, сосед: %s',
  async (neighbor) => {
    const { api } = fixture()
    const initial = neighbor ? snapshot : { ...snapshot, roots: [roots[0]!] }
    const removed = { ...initial, revision: 2, roots: neighbor ? [roots[1]!] : [] }
    const added = { ...removed, revision: 3, roots: [...removed.roots, { id: 'c', path: '/three' }] }
    vi.mocked(api.state).mockResolvedValue(initial)
    vi.mocked(api.remove).mockResolvedValue({ ok: true, state: removed })
    const store = createExplorerStore(api)
    await store.init()
    store.select(key('a'))
    const token = store.selectionToken()
    await store.remove('a')
    await store.external(
      {
        files: [],
        folders: [{ path: '/three', result: { ok: true, rootId: 'c', state: added } }],
        state: added
      },
      token
    )
    expect(store.state.selected).toBe(neighbor ? key('b') : null)
    await store.external(
      {
        files: [],
        folders: [{ path: '/three', result: { ok: true, rootId: 'c', state: added } }],
        state: added
      },
      store.selectionToken()
    )
    expect(store.state.selected).toBe(key('c'))
    store.dispose()
  }
)

it('исчезновение выбранного узла при обновлении защищает восстановленный выбор от старого batch', async () => {
  const { api } = fixture()
  const store = createExplorerStore(api)
  await store.init()
  store.select(key('a', 'sub'))
  const token = store.selectionToken()
  vi.mocked(api.read).mockImplementation(async (request) => ({
    ...request,
    revision: 1,
    ok: true,
    entries: []
  }))
  await store.load(key('a'))
  expect(store.state.selected).toBe(key('a'))
  await store.external(
    {
      files: [],
      folders: [{ path: roots[1]!.path, result: { ok: true, rootId: 'b', state: snapshot } }],
      state: snapshot
    },
    token
  )
  expect(store.state.selected).toBe(key('a'))
  store.dispose()
})

it('совпадающие пути в разных корнях раскрываются независимо и удаление сохраняет соседнее дерево', async () => {
  const { api } = fixture()
  const store = createExplorerStore(api)
  await store.init()
  await store.toggle(key('a', 'sub'))
  await store.toggle(key('b', 'sub'))
  store.collapse(key('a', 'sub'))
  expect(store.state.expanded.has(key('b', 'sub'))).toBe(true)
  store.select(key('a', 'sub'))
  await store.remove('a')
  expect(store.state.selected).toBe(key('b'))
  expect(store.state.nodes.has(key('a'))).toBe(false)
  expect(store.state.expanded.has(key('b', 'sub'))).toBe(true)
  store.dispose()
})
it('после retry обновляет имя и полный canonical path существующего root', async () => {
  const { api } = fixture()
  const unavailable: ExplorerState = {
    ...snapshot,
    roots: [{ id: 'a', path: '/alias/link', error: 'unavailable' }]
  }
  vi.mocked(api.state).mockResolvedValue(unavailable)
  vi.mocked(api.retry).mockResolvedValue({
    ok: true,
    rootId: 'a',
    state: { ...snapshot, revision: 2, roots: [{ id: 'a', path: '/real/docs' }] }
  })
  const store = createExplorerStore(api)
  await store.init()
  await store.retry('a')
  expect(store.rows.value[0]?.node).toMatchObject({ name: 'docs', path: '/real/docs' })
  store.dispose()
})
it('раскрытие недоступного корня сохраняет его ошибку и не начинает чтение', async () => {
  const { api } = fixture()
  const unavailable: ExplorerState = {
    ...snapshot,
    roots: [roots[0]!, { ...roots[1]!, error: 'unavailable' }]
  }
  vi.mocked(api.state).mockResolvedValue(unavailable)
  const store = createExplorerStore(api)
  await store.init()
  expect(store.state.nodes.get(key('b'))?.error).toBe('unavailable')
  vi.mocked(api.read).mockClear()
  store.collapse(key('b'))
  await store.toggle(key('b'))
  expect(store.state.nodes.get(key('b'))?.error).toBe('unavailable')
  expect(store.state.nodes.get(key('b'))?.loading).toBe(false)
  expect(api.read).not.toHaveBeenCalledWith({ rootId: 'b', relativePath: '' })
  expect(store.state.roots.find((root) => root.id === 'b')?.error).toBe('unavailable')
  store.dispose()
})
it('поздний ответ и старый snapshot не восстанавливают удалённый корень', async () => {
  const { api } = fixture()
  const store = createExplorerStore(api)
  await store.init()
  let release!: (listing: ExplorerListing) => void
  vi.mocked(api.read).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve
      })
  )
  const loading = store.toggle(key('a', 'sub'))
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  await store.remove('a')
  release({ rootId: 'a', relativePath: 'sub', revision: 3, ok: true, entries: [] })
  await loading
  await store.accept({ ok: true, rootId: 'a', state: snapshot })
  expect(store.state.roots.map((root) => root.id)).toEqual(['b'])
  expect(store.state.nodes.has(key('a', 'sub'))).toBe(false)
  store.dispose()
})

it.each([false, true])(
  'объединяет записи ширины без обновления дерева, первая уже отправлена: %s',
  async (inFlight) => {
    const { api } = fixture()
    let saved = snapshot
    let release!: () => void
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.mocked(api.state).mockImplementation(async () => saved)
    vi.mocked(api.preferences).mockImplementation(async (patch) => {
      await blocked
      saved = {
        ...saved,
        ...patch,
        roots: saved.roots.map((root) => ({ ...root })),
        revision: saved.revision + 1
      }
      return saved
    })
    const store = createExplorerStore(api)
    await store.init()
    expect(api.read).toHaveBeenCalledTimes(2)
    vi.mocked(api.subscribe).mockClear()

    store.setWidth(241)
    if (inFlight) await vi.waitFor(() => expect(api.preferences).toHaveBeenCalledTimes(1))
    for (let width = 242; width <= 250; width++) store.setWidth(width)
    expect(store.state.width).toBe(250)
    await vi.waitFor(() => expect(api.preferences).toHaveBeenCalledTimes(1))
    release()
    await vi.waitFor(() => expect(store.state.revision).toBe(inFlight ? 3 : 2))
    expect(vi.mocked(api.preferences).mock.calls).toEqual(
      inFlight ? [[{ width: 241 }], [{ width: 250 }]] : [[{ width: 250 }]]
    )
    expect(store.state.width).toBe(250)
    expect(api.read).toHaveBeenCalledTimes(2)
    expect(api.subscribe).not.toHaveBeenCalled()
    store.dispose()

    const restarted = createExplorerStore(api)
    await restarted.init()
    expect(restarted.state.width).toBe(250)
    restarted.dispose()
  }
)

it('ожидающая настройка ширины не теряется из параллельного snapshot добавления', async () => {
  const { api } = fixture()
  vi.mocked(api.state).mockResolvedValue({ ...snapshot, roots: [roots[0]!] })
  let confirm!: (state: ExplorerState) => void
  vi.mocked(api.preferences).mockImplementation(
    () =>
      new Promise((resolve) => {
        confirm = resolve
      })
  )
  const store = createExplorerStore(api)
  await store.init()
  store.setWidth(320)
  await vi.waitFor(() => expect(confirm).toBeTypeOf('function'))
  await store.accept({ ok: true, rootId: 'b', state: { ...snapshot, revision: 2, width: 240 } })
  expect(store.state.width).toBe(320)
  store.setWidth(330)
  store.setWidth(340)
  confirm({ ...snapshot, revision: 3, width: 320 })
  await vi.waitFor(() => expect(api.preferences).toHaveBeenCalledWith({ width: 340 }))
  expect(store.state.revision).toBe(3)
  expect(store.state.width).toBe(340)
  confirm({ ...snapshot, revision: 4, width: 340 })
  await vi.waitFor(() => expect(store.state.revision).toBe(4))
  expect(store.state.width).toBe(340)
  expect(store.state.selected).toBe(key('b'))
  expect(store.state.nodes.has(key('b', 'sub'))).toBe(true)
  store.dispose()
})

it('подтверждение ширины с новым корнем обновляет подписки и читает корень до ответа выбора', async () => {
  const { api } = fixture()
  vi.mocked(api.state).mockResolvedValue({ ...snapshot, roots: [roots[0]!] })
  vi.mocked(api.preferences).mockResolvedValue({ ...snapshot, revision: 3, width: 320 })
  const store = createExplorerStore(api)
  await store.init()
  store.setWidth(320)
  await vi.waitFor(() => expect(store.state.nodes.has(key('b', 'sub'))).toBe(true))
  expect(vi.mocked(api.subscribe).mock.lastCall?.[0].directories).toContainEqual({
    rootId: 'b',
    relativePath: ''
  })
  await store.accept({ ok: true, rootId: 'b', state: { ...snapshot, revision: 2 } })
  expect(store.state.selected).toBe(key('b'))
  expect(store.state.width).toBe(320)
  store.dispose()
})

it('очередь subscribe повторно вычисляет подписки после удаления корня', async () => {
  const { api } = fixture()
  const store = createExplorerStore(api)
  await store.init()
  let release!: () => void
  vi.mocked(api.subscribe).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve
      })
  )
  const loading = store.toggle(key('a', 'sub'))
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  const removing = store.remove('a')
  release()
  await Promise.all([loading, removing])
  expect(vi.mocked(api.subscribe).mock.lastCall?.[0].directories).toEqual([{ rootId: 'b', relativePath: '' }])
  store.dispose()
})

it('общий лимит подписок сохраняет первые корни и восстанавливает ожидающий при освобождении места', async () => {
  const { api } = fixture()
  const pendingRoot = `root-${EXPLORER_MAX_WATCHERS}`
  const many = Array.from({ length: EXPLORER_MAX_WATCHERS + 1 }, (_, index) => ({
    id: `root-${index}`,
    path: `/root-${index}`
  }))
  const initial: ExplorerState = { ...snapshot, roots: many, visible: false }
  vi.mocked(api.state).mockResolvedValue(initial)
  let admitted: string[] = []
  vi.mocked(api.subscribe).mockImplementation(async ({ directories }) => {
    const requested = directories.map(({ rootId }) => rootId)
    admitted = [
      ...admitted.filter((id) => requested.includes(id)),
      ...requested.filter((id) => !admitted.includes(id))
    ].slice(0, EXPLORER_MAX_WATCHERS)
  })
  vi.mocked(api.read).mockImplementation(async (request) =>
    admitted.includes(request.rootId)
      ? { ...request, revision: 0, ok: true, entries: [] }
      : { ...request, revision: 0, ok: false, error: 'limit' }
  )
  const store = createExplorerStore(api)
  await store.init()
  store.state.visible = true
  await store.load(key(pendingRoot))
  expect(store.state.nodes.get(key(pendingRoot))?.error).toBe('limit')
  expect(vi.mocked(api.subscribe).mock.lastCall?.[0].directories).toHaveLength(EXPLORER_MAX_WATCHERS)
  expect(vi.mocked(api.subscribe).mock.lastCall?.[0].directories).not.toContainEqual({
    rootId: pendingRoot,
    relativePath: ''
  })
  expect(store.state.nodes.get(key('root-0'))?.error).toBeUndefined()
  store.state.roots.splice(0, 1)
  store.state.nodes.delete(key('root-0'))
  store.collapse(key('root-1'))
  await vi.waitFor(() => expect(store.state.nodes.get(key(pendingRoot))?.error).toBeUndefined())
  await vi.waitFor(() => expect(api.read).toHaveBeenCalledWith({ rootId: pendingRoot, relativePath: '' }))
  store.dispose()
})
