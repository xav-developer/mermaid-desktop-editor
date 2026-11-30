import { expect, it, vi } from 'vitest'
import type { PreloadApi } from '../../src/preload'
import type { ExplorerListing, ExplorerRootResult, ExplorerState } from '@shared/explorer'
import { EXPLORER_MAX_WATCHERS } from '@shared/explorer'
import { createExplorerStore } from '../../src/renderer/src/stores/explorerStore'

const key = (id: string): string => JSON.stringify([id, ''])
const roots = [
  { id: 'a', path: '/a' },
  { id: 'b', path: '/b' }
]
const snapshot: ExplorerState = { roots, revision: 1, visible: true, width: 240 }

function fixture(initial = snapshot) {
  let changed = (_event: import('@shared/explorer').ExplorerInvalidation): void => {}
  const api: PreloadApi['explorer'] = {
    state: vi.fn(async () => initial),
    read: vi.fn(async (request) => ({ ...request, ok: true, revision: 1, entries: [] })),
    subscribe: vi.fn(async () => {}),
    choose: vi.fn(async () => ({ ok: false as const, canceled: true as const })),
    retry: vi.fn(async () => ({ ok: false as const, canceled: true as const })),
    remove: vi.fn(async () => ({ ok: true as const, state: initial })),
    preferences: vi.fn(async (patch) => ({ ...initial, ...patch, revision: initial.revision + 1 })),
    external: vi.fn(async () => ({ folders: [], files: [], state: initial })),
    classify: async () => false,
    addPath: async () => ({ ok: false, canceled: true }),
    identity: vi.fn(async () => null),
    onChanged: (callback) => {
      changed = callback
      return () => {}
    }
  }
  return { api, changed: (event: Parameters<typeof changed>[0]) => changed(event) }
}

it('choose и external не ждут зависшие read, подписка выполняется до чтения', async () => {
  const { api } = fixture({ ...snapshot, roots: [roots[0]!] })
  const store = createExplorerStore(api)
  await store.init()
  let release!: (listing: ExplorerListing) => void
  vi.mocked(api.read).mockImplementation(
    (request) =>
      new Promise((resolve) => {
        release = resolve
        expect(vi.mocked(api.subscribe).mock.lastCall?.[0].directories).toContainEqual(request)
      })
  )
  vi.mocked(api.choose).mockResolvedValue({ ok: true, rootId: 'b', state: { ...snapshot, revision: 2 } })
  await store.choose()
  expect(store.state.selected).toBe(key('b'))
  await store.external({ files: ['/file.mmd'], folders: [], state: { ...snapshot, revision: 3 } })
  store.select(key('a'))
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  release({ rootId: 'b', relativePath: '', revision: 1, ok: true, entries: [] })
  expect(store.state.selected).toBe(key('a'))
  store.dispose()
})

it('поздний choose не перехватывает пользовательский выбор', async () => {
  const { api } = fixture()
  const store = createExplorerStore(api)
  await store.init()
  let release!: (result: ExplorerRootResult) => void
  vi.mocked(api.choose).mockImplementation(
    () =>
      new Promise((resolve) => {
        release = resolve
      })
  )
  const choosing = store.choose()
  store.select(key('b'))
  release({ ok: true, rootId: 'a', state: { ...snapshot, revision: 2 } })
  await choosing
  expect(store.state.selected).toBe(key('b'))
  store.dispose()
})

it('поздний external не перехватывает выбор во время классификации batch', async () => {
  const { api } = fixture()
  const store = createExplorerStore(api)
  await store.init()
  const token = store.selectionToken()
  store.select(key('b'))
  await store.external(
    {
      files: ['/file.mmd'],
      folders: [{ path: '/a', result: { ok: true, rootId: 'a', state: snapshot } }],
      state: { ...snapshot, revision: 2 }
    },
    token
  )
  expect(store.state.selected).toBe(key('b'))
  store.dispose()
})

it('external инвалидирует ожидающий chooser, но последовательно выбирает roots своего batch', async () => {
  const { api } = fixture()
  const store = createExplorerStore(api)
  await store.init()
  let release!: (result: ExplorerRootResult) => void
  vi.mocked(api.choose).mockImplementation(() => new Promise((resolve) => (release = resolve)))
  const choosing = store.choose()
  const token = store.selectionToken()
  const externalRoot = async (id: string, revision: number) =>
    store.external(
      {
        files: [],
        folders: [{ path: `/${id}`, result: { ok: true, rootId: id, state: { ...snapshot, revision } } }],
        state: { ...snapshot, revision }
      },
      token
    )
  await externalRoot('a', 2)
  await externalRoot('b', 3)
  release({ ok: true, rootId: 'a', state: { ...snapshot, revision: 4 } })
  await choosing
  expect(store.state.selected).toBe(key('b'))
  expect(store.state.roots).toEqual(roots)
  expect(store.state.revision).toBe(4)
  store.dispose()
})

it('два batch с token до первого выбора сохраняют FIFO, ошибки не инвалидируют', async () => {
  const { api } = fixture()
  const store = createExplorerStore(api)
  await store.init()
  const old = store.selectionToken()
  const current = store.selectionToken()
  const send = (id: string, revision: number, token: typeof old) =>
    store.external(
      {
        files: [],
        folders: [{ path: `/${id}`, result: { ok: true, rootId: id, state: { ...snapshot, revision } } }],
        state: { ...snapshot, revision }
      },
      token
    )
  await store.external({ files: [], folders: [], state: { ...snapshot, revision: 2 } }, current)
  await store.accept({ ok: false, canceled: true })
  await store.accept({ ok: false, error: 'unavailable', state: { ...snapshot, revision: 3 } })
  await send('b', 4, current)
  await send('a', 5, old)
  expect(store.state.selected).toBe(key('a'))
  store.select(key('a'))
  await send('b', 6, current)
  expect(store.state.selected).toBe(key('a'))
  expect(store.state.roots).toEqual(roots)
  expect(store.state.revision).toBe(6)
  store.dispose()
})

it('удаление выбранного root инвалидирует token batch, а отсутствующий node не инвалидирует', async () => {
  const { api } = fixture()
  const store = createExplorerStore(api)
  await store.init()
  const token = store.selectionToken()
  await store.external(
    {
      files: [],
      folders: [{ path: '/missing', result: { ok: true, rootId: 'missing', state: snapshot } }],
      state: { ...snapshot, revision: 2 }
    },
    token
  )
  await store.external(
    {
      files: [],
      folders: [{ path: '/b', result: { ok: true, rootId: 'b', state: snapshot } }],
      state: { ...snapshot, revision: 3 }
    },
    token
  )
  expect(store.state.selected).toBe(key('b'))
  vi.mocked(api.remove).mockResolvedValue({
    ok: true,
    state: { ...snapshot, roots: [roots[0]!], revision: 4 }
  })
  await store.remove('b')
  await store.external(
    {
      files: [],
      folders: [{ path: '/b', result: { ok: true, rootId: 'b', state: snapshot } }],
      state: { ...snapshot, revision: 5 }
    },
    token
  )
  expect(store.state.selected).toBe(key('a'))
  expect(store.state.roots).toEqual(roots)
  store.dispose()
})

it('удаление другого root не инвалидирует batch; позднее событие старого root не затрагивает новый', async () => {
  const { api, changed } = fixture()
  const store = createExplorerStore(api)
  await store.init()
  const token = store.selectionToken()
  vi.mocked(api.remove).mockResolvedValue({
    ok: true,
    state: { ...snapshot, roots: [roots[0]!], revision: 2 }
  })
  await store.remove('b')
  const replacement = { id: 'c', path: '/b' }
  const next = { ...snapshot, roots: [roots[0]!, replacement], revision: 3 }
  await store.external(
    {
      files: [],
      folders: [{ path: '/b', result: { ok: true, rootId: 'c', state: next } }],
      state: next
    },
    token
  )
  changed({ rootId: 'b', relativePath: '', revision: 100, error: 'watch' })
  expect(store.state.selected).toBe(key('c'))
  expect(store.state.roots).toEqual(next.roots)
  expect(store.state.nodes.get(key('c'))?.error).toBeUndefined()
  expect(store.state.nodes.has(key('b'))).toBe(false)
  store.dispose()
})

it('удаление невыбранного root не инвалидирует ожидающий chooser', async () => {
  const { api } = fixture()
  const store = createExplorerStore(api)
  await store.init()
  let release!: (result: ExplorerRootResult) => void
  vi.mocked(api.choose).mockImplementation(() => new Promise((resolve) => (release = resolve)))
  const choosing = store.choose()
  vi.mocked(api.remove).mockResolvedValue({
    ok: true,
    state: { ...snapshot, roots: [roots[0]!], revision: 2 }
  })
  await store.remove('b')
  const c = { id: 'c', path: '/c' }
  const next = { ...snapshot, roots: [roots[0]!, c], revision: 3 }
  release({ ok: true, rootId: 'c', state: next })
  await choosing
  expect(store.state.selected).toBe(key('c'))
  expect(store.state.roots).toEqual(next.roots)
  store.dispose()
})

it.each(['choose', 'retry'] as const)(
  '%s: external побеждает ожидающий запрос, успешный запрос инвалидирует batch',
  async (method) => {
    const { api } = fixture()
    const store = createExplorerStore(api)
    await store.init()
    let release!: (result: ExplorerRootResult) => void
    vi.mocked(api[method]).mockImplementation(() => new Promise((resolve) => (release = resolve)))
    const invoke = () => (method === 'choose' ? store.choose() : store.retry('a'))
    const pending = invoke()
    const token = store.selectionToken()
    await store.external(
      {
        files: [],
        folders: [{ path: '/b', result: { ok: true, rootId: 'b', state: snapshot } }],
        state: { ...snapshot, revision: 2 }
      },
      token
    )
    release({ ok: true, rootId: 'a', state: { ...snapshot, revision: 3 } })
    await pending
    expect(store.state.selected).toBe(key('b'))
    const next = invoke()
    release({ ok: true, rootId: 'a', state: { ...snapshot, revision: 4 } })
    await next
    await store.external(
      {
        files: [],
        folders: [{ path: '/b', result: { ok: true, rootId: 'b', state: snapshot } }],
        state: { ...snapshot, revision: 5 }
      },
      token
    )
    expect(store.state.selected).toBe(key('a'))
    expect(store.state.revision).toBe(5)
    store.dispose()
  }
)

it.each([false, true])('удаление выбранного потомка: сосед существует=%s', async (neighbor) => {
  const { api } = fixture()
  vi.mocked(api.read).mockImplementation(async (request) => ({
    ...request,
    ok: true,
    revision: 1,
    entries:
      request.rootId === 'a' && request.relativePath === ''
        ? [{ name: 'child', path: '/a/child', relativePath: 'child', kind: 'directory' }]
        : []
  }))
  const store = createExplorerStore(api)
  await store.init()
  const child = JSON.stringify(['a', 'child'])
  store.select(child)
  const token = store.selectionToken()
  let release!: (result: ExplorerRootResult) => void
  vi.mocked(api.choose).mockImplementation(() => new Promise((resolve) => (release = resolve)))
  const choosing = store.choose()
  const remaining = neighbor ? [roots[1]!] : []
  vi.mocked(api.remove).mockResolvedValue({ ok: true, state: { ...snapshot, roots: remaining, revision: 2 } })
  await store.remove('a')
  expect(store.state.selected).toBe(neighbor ? key('b') : null)
  const next = { ...snapshot, revision: 3 }
  await store.external(
    { files: [], folders: [{ path: '/a', result: { ok: true, rootId: 'a', state: next } }], state: next },
    token
  )
  release({ ok: true, rootId: 'a', state: { ...next, revision: 4 } })
  await choosing
  expect(store.state.selected).toBe(neighbor ? key('b') : null)
  expect(store.state.roots).toEqual(roots)
  store.dispose()
})

it('повторный ручной выбор того же узла защищает от external и позднего chooser', async () => {
  const { api } = fixture()
  const store = createExplorerStore(api)
  await store.init()
  const token = store.selectionToken()
  let release!: (result: ExplorerRootResult) => void
  vi.mocked(api.choose).mockImplementation(() => new Promise((resolve) => (release = resolve)))
  const choosing = store.choose()
  store.select(key('a'))
  await store.external(
    {
      files: [],
      folders: [{ path: '/b', result: { ok: true, rootId: 'b', state: snapshot } }],
      state: { ...snapshot, revision: 2 }
    },
    token
  )
  release({ ok: true, rootId: 'b', state: { ...snapshot, revision: 3 } })
  await choosing
  expect(store.state.selected).toBe(key('a'))
  expect(store.state.revision).toBe(3)
  store.dispose()
})

it('repairSelection после исчезновения потомка защищает выбор родителя от ожидающих операций', async () => {
  const { api } = fixture()
  let present = true
  vi.mocked(api.read).mockImplementation(async (request) => ({
    ...request,
    ok: true,
    revision: present ? 1 : 2,
    entries:
      present && request.rootId === 'a' && request.relativePath === ''
        ? [{ name: 'child', path: '/a/child', relativePath: 'child', kind: 'directory' }]
        : []
  }))
  const store = createExplorerStore(api)
  await store.init()
  store.select(JSON.stringify(['a', 'child']))
  const token = store.selectionToken()
  let release!: (result: ExplorerRootResult) => void
  vi.mocked(api.choose).mockImplementation(() => new Promise((resolve) => (release = resolve)))
  const choosing = store.choose()
  present = false
  await store.load(key('a'))
  expect(store.state.selected).toBe(key('a'))
  await store.external(
    {
      files: [],
      folders: [{ path: '/b', result: { ok: true, rootId: 'b', state: snapshot } }],
      state: { ...snapshot, revision: 2 }
    },
    token
  )
  release({ ok: true, rootId: 'b', state: { ...snapshot, revision: 3 } })
  await choosing
  expect(store.state.selected).toBe(key('a'))
  expect(store.state.revision).toBe(3)
  store.dispose()
})

it.each([false, true])(
  'retry collision выбирает A после удаления B, предварительный snapshot=%s',
  async (earlier) => {
    const all = { ...snapshot, roots: [...roots, { id: 'c', path: '/c' }] }
    const { api, changed } = fixture(all)
    vi.mocked(api.read).mockImplementation(async (request) => ({
      ...request,
      ok: true,
      revision: 1,
      entries:
        request.rootId === 'b' && request.relativePath === ''
          ? [{ name: 'child', path: '/b/child', relativePath: 'child', kind: 'directory' }]
          : []
    }))
    const store = createExplorerStore(api)
    await store.init()
    store.select(earlier ? JSON.stringify(['b', 'child']) : key('b'))
    const token = store.selectionToken()
    let release!: (result: ExplorerRootResult) => void
    vi.mocked(api.retry).mockImplementation(() => new Promise((resolve) => (release = resolve)))
    const retry = store.retry('b')
    const merged = { ...all, roots: [all.roots[0]!, all.roots[2]!], revision: 2 }
    if (earlier) changed({ rootId: 'b', relativePath: '', revision: 0, state: merged })
    release({ ok: true, rootId: 'a', state: merged })
    await retry
    expect(store.state.selected).toBe(key('a'))
    expect(store.state.roots).toEqual(merged.roots)
    await store.external(
      {
        files: [],
        folders: [{ path: '/c', result: { ok: true, rootId: 'c', state: merged } }],
        state: merged
      },
      token
    )
    expect(store.state.selected).toBe(key('a'))
    store.dispose()
  }
)

it.each(['before', 'after', 'target-missing', 'unselected'] as const)(
  'retry collision не перехватывает выбор при %s',
  async (scenario) => {
    const all = { ...snapshot, roots: [...roots, { id: 'c', path: '/c' }] }
    const { api, changed } = fixture(all)
    const store = createExplorerStore(api)
    await store.init()
    store.select(scenario === 'unselected' ? key('a') : key('b'))
    let release!: (result: ExplorerRootResult) => void
    vi.mocked(api.retry).mockImplementation(() => new Promise((resolve) => (release = resolve)))
    const retry = store.retry('b')
    if (scenario === 'before') store.select(key('c'))
    const merged = { ...all, roots: [all.roots[0]!, all.roots[2]!], revision: 2 }
    changed({ rootId: 'b', relativePath: '', revision: 0, state: merged })
    if (scenario === 'after') store.select(key('c'))
    if (scenario === 'target-missing') {
      changed({
        rootId: 'a',
        relativePath: '',
        revision: 0,
        state: { ...all, roots: [all.roots[2]!], revision: 3 }
      })
    }
    release({ ok: true, rootId: 'a', state: merged })
    await retry
    expect(store.state.selected).toBe(scenario === 'unselected' ? key('a') : key('c'))
    store.dispose()
  }
)

it.each(['canceled', 'failure', 'chooser'] as const)('ремонт не разрешает выбор для %s', async (scenario) => {
  const all = { ...snapshot, roots: [...roots, { id: 'c', path: '/c' }] }
  const { api, changed } = fixture(all)
  const store = createExplorerStore(api)
  await store.init()
  store.select(key('b'))
  let release!: (result: ExplorerRootResult) => void
  const method = scenario === 'chooser' ? 'choose' : 'retry'
  vi.mocked(api[method]).mockImplementation(() => new Promise((resolve) => (release = resolve)))
  const operation = scenario === 'chooser' ? store.choose() : store.retry('b')
  const merged = { ...all, roots: [all.roots[0]!, all.roots[2]!], revision: 2 }
  changed({ rootId: 'b', relativePath: '', revision: 0, state: merged })
  release(
    scenario === 'canceled'
      ? { ok: false, canceled: true }
      : scenario === 'failure'
        ? { ok: false, error: 'unavailable', state: merged }
        : { ok: true, rootId: 'a', state: merged }
  )
  await operation
  expect(store.state.selected).toBe(key('c'))
  store.dispose()
})

it.each([
  'normal',
  'manual-before',
  'manual-after',
  'repeat-neighbor',
  'second-repair',
  'target-missing',
  'result-has-b'
] as const)('retry collision при более новом snapshot: %s', async (scenario) => {
  const all = {
    ...snapshot,
    roots: [...roots, { id: 'c', path: '/c' }, { id: 'd', path: '/d' }, { id: 'e', path: '/e' }]
  }
  const { api, changed } = fixture(all)
  const store = createExplorerStore(api)
  await store.init()
  store.select(key('b'))
  const externalToken = store.selectionToken()
  let releaseRetry!: (result: ExplorerRootResult) => void
  let releaseChoose!: (result: ExplorerRootResult) => void
  vi.mocked(api.retry).mockImplementation(() => new Promise((resolve) => (releaseRetry = resolve)))
  vi.mocked(api.choose).mockImplementation(() => new Promise((resolve) => (releaseChoose = resolve)))
  const retry = store.retry('b')
  const chooser = store.choose()
  if (scenario === 'manual-before') store.select(key('d'))
  const newer = { ...all, roots: [all.roots[0]!, all.roots[3]!, all.roots[4]!], revision: 3 }
  changed({ rootId: 'b', relativePath: '', revision: 0, state: newer })
  if (scenario === 'manual-after' || scenario === 'repeat-neighbor') store.select(key('d'))
  if (scenario === 'second-repair') {
    changed({
      rootId: 'd',
      relativePath: '',
      revision: 0,
      state: { ...all, roots: [all.roots[0]!, all.roots[4]!], revision: 4 }
    })
  }
  if (scenario === 'target-missing') {
    changed({
      rootId: 'a',
      relativePath: '',
      revision: 0,
      state: { ...all, roots: [all.roots[3]!], revision: 4 }
    })
  }
  const result = {
    ...all,
    roots: scenario === 'result-has-b' ? all.roots : [all.roots[0]!, all.roots[2]!, all.roots[3]!],
    revision: 2
  }
  releaseRetry({ ok: true, rootId: 'a', state: result })
  await retry
  const expected = scenario === 'normal' ? key('a') : scenario === 'second-repair' ? key('e') : key('d')
  expect(store.state.selected).toBe(expected)
  expect(store.state.revision).toBe(scenario === 'second-repair' || scenario === 'target-missing' ? 4 : 3)
  await store.external(
    { files: [], folders: [{ path: '/d', result: { ok: true, rootId: 'd', state: result } }], state: result },
    externalToken
  )
  releaseChoose({ ok: true, rootId: 'd', state: result })
  await chooser
  expect(store.state.selected).toBe(expected)
  store.dispose()
})

it('обычный retry и collision невыбранного root выбирают возвращённый root', async () => {
  const all = { ...snapshot, roots: [...roots, { id: 'c', path: '/c' }] }
  const { api } = fixture(all)
  const store = createExplorerStore(api)
  await store.init()
  store.select(key('c'))
  vi.mocked(api.retry).mockResolvedValueOnce({ ok: true, rootId: 'b', state: { ...all, revision: 2 } })
  await store.retry('b')
  expect(store.state.selected).toBe(key('b'))
  store.select(key('c'))
  const merged = { ...all, roots: [all.roots[0]!, all.roots[2]!], revision: 3 }
  vi.mocked(api.retry).mockResolvedValueOnce({ ok: true, rootId: 'a', state: merged })
  await store.retry('b')
  expect(store.state.selected).toBe(key('a'))
  expect(store.state.roots).toEqual(merged.roots)
  store.dispose()
})

it('external при скрытой панели не ждёт reload; устаревший snapshot не возвращает удалённый root', async () => {
  const hidden = { ...snapshot, visible: false }
  const { api } = fixture(hidden)
  const store = createExplorerStore(api)
  await store.init()
  vi.mocked(api.read).mockImplementation(() => new Promise(() => {}))
  await store.external({
    files: ['/file.mmd'],
    folders: [{ path: '/b', result: { ok: true, rootId: 'b', state: hidden } }],
    state: { ...hidden, revision: 2 }
  })
  expect(store.state.selected).toBe(key('b'))
  expect(store.state.visible).toBe(true)
  await store.accept({
    ok: false,
    error: 'unavailable',
    state: { ...hidden, roots: [roots[0]!], revision: 4 }
  })
  await store.accept({ ok: true, rootId: 'b', state: { ...hidden, revision: 3 } })
  expect(store.state.nodes.has(key('b'))).toBe(false)
  store.dispose()
})

it('ошибка subscribe в фоновой синхронизации отображается', async () => {
  const { api, changed } = fixture()
  const store = createExplorerStore(api)
  await store.init()
  vi.mocked(api.subscribe).mockRejectedValue(new Error('ipc'))
  changed({ rootId: 'a', relativePath: '', revision: 0, state: { ...snapshot, revision: 2 } })
  await vi.waitFor(() => expect(store.state.error).toBe('watch'))
  store.dispose()
})

it('скрытие и повторное отображение не принимают старый read', async () => {
  const { api } = fixture({ ...snapshot, roots: [roots[0]!] })
  const store = createExplorerStore(api)
  await store.init()
  let release!: (listing: ExplorerListing) => void
  vi.mocked(api.read).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve
      })
  )
  const oldRead = store.load(key('a'))
  await vi.waitFor(() => expect(release).toBeTypeOf('function'))
  await store.setVisible(false)
  await store.setVisible(true)
  release({
    rootId: 'a',
    relativePath: '',
    revision: 99,
    ok: true,
    entries: [{ name: 'stale.mmd', path: '/a/stale.mmd', relativePath: 'stale.mmd', kind: 'file' }]
  })
  await oldRead
  expect(store.state.nodes.has(JSON.stringify(['a', 'stale.mmd']))).toBe(false)
  store.dispose()
})

it('snapshot сверх лимита сохраняет leases и загружает ожидающую директорию после освобождения', async () => {
  const initial = { ...snapshot, roots: [roots[0]!] }
  const { api } = fixture(initial)
  const children = Array.from({ length: EXPLORER_MAX_WATCHERS }, (_, index) => ({
    name: `d${index}`,
    path: `/a/d${index}`,
    relativePath: `d${index}`,
    kind: 'directory' as const
  }))
  vi.mocked(api.read).mockImplementation(async (request) => ({
    ...request,
    ok: true,
    revision: 1,
    entries: request.relativePath === '' ? children : []
  }))
  const store = createExplorerStore(api)
  await store.init()
  const pending = `d${EXPLORER_MAX_WATCHERS - 1}`
  const childKey = (index: number) => JSON.stringify(['a', `d${index}`])
  // Корень и EXPLORER_MAX_WATCHERS - 1 детей ровно заполняют общий лимит.
  for (let index = 0; index < EXPLORER_MAX_WATCHERS - 1; index++) store.state.expanded.add(childKey(index))
  await store.load(key('a'))
  const before = vi.mocked(api.subscribe).mock.lastCall![0].directories
  expect(before).toHaveLength(EXPLORER_MAX_WATCHERS)
  await store.toggle(childKey(EXPLORER_MAX_WATCHERS - 1))
  expect(store.state.nodes.get(childKey(EXPLORER_MAX_WATCHERS - 1))?.error).toBe('limit')
  expect(vi.mocked(api.subscribe).mock.lastCall![0].directories).toEqual(before)
  expect(vi.mocked(api.read)).not.toHaveBeenCalledWith({ rootId: 'a', relativePath: pending })
  store.collapse(childKey(0))
  await vi.waitFor(() => expect(api.read).toHaveBeenCalledWith({ rootId: 'a', relativePath: pending }))
  expect(store.state.nodes.get(childKey(EXPLORER_MAX_WATCHERS - 1))?.error).toBeUndefined()
  expect(vi.mocked(api.subscribe).mock.lastCall![0].directories).toEqual([
    ...before.filter((item) => item.relativePath !== 'd0'),
    { rootId: 'a', relativePath: pending }
  ])
  store.dispose()
})
