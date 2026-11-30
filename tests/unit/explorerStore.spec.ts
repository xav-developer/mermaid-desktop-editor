import { beforeEach, expect, it, vi } from 'vitest'
import { createExplorerStore } from '../../src/renderer/src/stores/explorerStore'
import type { PreloadApi } from '../../src/preload'
import type { ExplorerEntry, ExplorerInvalidation, ExplorerListing, ExplorerState } from '@shared/explorer'

const folder = (key: string): ExplorerEntry => ({
  name: key,
  relativePath: key,
  path: `/root/${key}`,
  kind: 'directory'
})
const file = (key: string): ExplorerEntry => ({ ...folder(key), kind: 'file' })
let snapshot: ExplorerState
let api: PreloadApi['explorer']
let changed: (event: ExplorerInvalidation) => void
let tree: Record<string, ExplorerEntry[]>
const rootId = 'root'
const key = (relativePath: string) => JSON.stringify([rootId, relativePath])
beforeEach(() => {
  snapshot = { roots: [{ id: rootId, path: '/root' }], revision: 1, visible: true, width: 240 }
  tree = { '': [folder('a'), folder('b'), file('x.mmd')], a: [folder('a/deep')], 'a/deep': [], b: [] }
  api = {
    state: vi.fn(async () => snapshot),
    read: vi.fn(async (request) => ({
      ...request,
      revision: 0,
      ok: true,
      entries: tree[request.relativePath] ?? []
    })),
    subscribe: vi.fn(async () => {}),
    preferences: vi.fn(async (patch) => ({ ...snapshot, ...patch })),
    choose: vi.fn(async () => ({ ok: false as const, canceled: true as const })),
    remove: vi.fn(async () => ({ ok: true as const, state: { ...snapshot, roots: [], revision: 2 } })),
    retry: vi.fn(async () => ({ ok: false as const, canceled: true as const })),
    external: vi.fn(async () => ({ files: [], folders: [], state: snapshot })),
    classify: async () => false,
    addPath: async () => ({ ok: false, canceled: true }),
    identity: vi.fn(async () => null),
    onChanged: (cb) => {
      changed = cb
      return vi.fn()
    }
  }
})

it('root раскрыт, выбор папки независим, file/empty selection отключает команды', async () => {
  const store = createExplorerStore(api)
  await store.init()
  expect([...store.state.expanded]).toEqual([key('')])
  expect(store.selectedFolder.value?.relativePath).toBe('')
  store.select(key('x.mmd'))
  expect(store.selectedFolder.value).toBeNull()
  await store.expandSelected()
  expect(api.read).toHaveBeenCalledTimes(1)
  store.state.selected = null
  expect(store.selectedFolder.value).toBeNull()
})

it('обход фиксирует выбранную папку, загружает потомков, collapse не затрагивает соседей', async () => {
  const store = createExplorerStore(api)
  await store.init()
  await store.toggle(key('b'))
  store.select(key('a'))
  const traversal = store.expandSelected()
  store.select(key('b'))
  await traversal
  expect([...store.state.expanded].sort()).toEqual(['', 'a', 'a/deep', 'b'].map(key).sort())
  store.collapse(key('a'))
  expect([...store.state.expanded]).toEqual(['', 'b'].map(key))
  await store.toggle(key('a'))
  expect(store.state.expanded.has(key('a/deep'))).toBe(false)
})

for (const action of ['collapse', 'hide', 'root', 'dispose'] as const) {
  it(`${action} отменяет обход; поздний ответ не раскрывает потомков`, async () => {
    const store = createExplorerStore(api)
    await store.init()
    let release!: (value: ExplorerListing) => void
    vi.mocked(api.read).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve
        })
    )
    store.select(key('a'))
    const traversal = store.expandSelected()
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    if (action === 'collapse') store.collapse(key('a'))
    if (action === 'hide') await store.setVisible(false)
    if (action === 'root') {
      await store.remove(rootId)
      await store.accept({
        ok: true,
        rootId: 'replacement',
        state: { ...snapshot, revision: 3, roots: [{ id: 'replacement', path: '/root' }] }
      })
      expect(store.state.roots.map((root) => root.id)).toEqual(['replacement'])
    }
    if (action === 'dispose') store.dispose()
    release({ ok: true, rootId, relativePath: 'a', revision: 0, entries: [folder('a/deep')] })
    await traversal
    expect(store.state.running).toBe(false)
    expect(store.state.expanded.has(key('a/deep'))).toBe(false)
    if (action === 'collapse') expect(store.state.expanded.has(key('a'))).toBe(false)
  })
}

it('частичная ошибка не прекращает соседние ветки; повторная команда не создаёт второй обход', async () => {
  const store = createExplorerStore(api)
  await store.init()
  vi.mocked(api.read).mockImplementation(async (request) =>
    request.relativePath === 'a'
      ? { ...request, ok: false, revision: 0, error: 'unavailable' }
      : { ...request, ok: true, revision: 0, entries: tree[request.relativePath] ?? [] }
  )
  const first = store.expandSelected()
  const second = store.expandSelected()
  await Promise.all([first, second])
  expect(store.state.nodes.get(key('a'))?.error).toBe('unavailable')
  expect(store.state.expanded.has(key('b'))).toBe(true)
  expect(store.state.partial).toBe(true)
  expect(store.state.processed).toBe(3)
})

it('hide/show сохраняет выбор/width/expanded, перечитывает изменения; удаление -> ближайший предок', async () => {
  const store = createExplorerStore(api)
  await store.init()
  store.select(key('a'))
  await store.expandSelected()
  store.select(key('a/deep'))
  store.setWidth(200)
  await store.setVisible(false)
  expect(store.state.selected).toBe(key('a/deep'))
  expect(store.state.width).toBe(200)
  tree.a = []
  await store.setVisible(true)
  expect(store.state.selected).toBe(key('a'))
  expect(store.state.expanded.has(key('a/deep'))).toBe(false)
  expect(store.state.expanded.has(key('a'))).toBe(true)
  expect(api.subscribe).toHaveBeenCalledWith({ directories: [] })
  expect(api.preferences).toHaveBeenCalledWith({ width: 200 })
})

it('refresh во время snapshot повторяет чтение, не применяя старый список', async () => {
  const store = createExplorerStore(api)
  await store.init()
  let release!: (value: ExplorerListing) => void
  vi.mocked(api.read).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve
      })
  )
  const pending = store.load(key(''))
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  tree[''] = [folder('fresh')]
  changed({ rootId, relativePath: '', revision: 1 })
  vi.mocked(api.read).mockImplementation(async (request) => ({
    ...request,
    ok: true,
    revision: 1,
    entries: tree[request.relativePath] ?? []
  }))
  release({ ok: true, rootId, relativePath: '', revision: 0, entries: [folder('old')] })
  await pending
  expect(store.state.nodes.has(key('old'))).toBe(false)
  expect(store.state.nodes.has(key('fresh'))).toBe(true)
  expect(store.state.selected).toBe(key(''))
})

it('отмена и invalid candidate не меняют state, чужой rootId не применяется', async () => {
  const store = createExplorerStore(api)
  await store.init()
  await store.choose()
  expect(await store.accept({ ok: false, error: 'unavailable', state: snapshot })).toBe('unavailable')
  changed({ rootId: 'unknown', relativePath: '', revision: 9 })
  expect(api.read).toHaveBeenCalledTimes(1)
  expect(store.state.roots).toEqual(snapshot.roots)
  expect(store.state.visible).toBe(true)
})

it('repair1: invalidation во время trailing subscribe не теряет повторное чтение', async () => {
  const store = createExplorerStore(api)
  await store.init()
  tree[''] = [file('old.mmd')]
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let entered = false
  vi.mocked(api.subscribe)
    .mockResolvedValueOnce()
    .mockImplementationOnce(async () => {
      entered = true
      await gate
    })
  const pending = store.load(key(''))
  try {
    await vi.waitFor(() => expect(entered).toBe(true))
    expect(store.state.nodes.has(key('old.mmd'))).toBe(true)
    tree[''] = [file('new.mmd')]
    vi.mocked(api.read).mockImplementation(async (request) => ({
      ...request,
      ok: true,
      revision: 1,
      entries: tree[request.relativePath] ?? []
    }))
    changed({ rootId, relativePath: '', revision: 1 })
  } finally {
    release()
  }
  await pending
  expect(store.state.nodes.has(key('old.mmd'))).toBe(false)
  expect(store.state.nodes.has(key('new.mmd'))).toBe(true)
  expect(store.state.nodes.get(key(''))?.loading).toBe(false)
  store.dispose()
})

it('repair1: повторные invalidations при trailing sync ограничены, explicit retry остаётся доступен', async () => {
  const store = createExplorerStore(api)
  await store.init()
  let revision = 0
  vi.mocked(api.read).mockImplementation(async (request) => ({
    ...request,
    ok: true,
    revision,
    entries: tree[request.relativePath] ?? []
  }))
  vi.mocked(api.subscribe).mockImplementation(async () => {
    changed({ rootId, relativePath: '', revision: ++revision })
  })
  vi.mocked(api.read).mockClear()
  expect(await store.load(key(''))).toBe(false)
  expect(api.read).toHaveBeenCalledTimes(3)
  expect(store.state.nodes.get(key(''))).toMatchObject({ error: 'busy', loading: false })
  vi.mocked(api.subscribe).mockResolvedValue()
  tree[''] = [file('after-retry.mmd')]
  expect(await store.load(key(''))).toBe(true)
  expect(store.state.nodes.get(key(''))?.error).toBeUndefined()
  expect(store.state.nodes.has(key('after-retry.mmd'))).toBe(true)
  store.dispose()
})
