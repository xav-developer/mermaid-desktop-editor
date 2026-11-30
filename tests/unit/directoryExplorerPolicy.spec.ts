import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { DirectoryExplorer } from '../../src/main/services/DirectoryExplorer'
import { createExplorerStore, type ExplorerStore } from '../../src/renderer/src/stores/explorerStore'
import type { PreloadApi } from '../../src/preload'
import type { ExplorerInvalidation } from '@shared/explorer'

// Policy double: filesystem настоящий, delivery/ready/clock управляются тестом, не ОС.
vi.mock('chokidar', () => ({ watch: vi.fn() }))

function gate() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

class Watcher extends EventEmitter {
  close = vi.fn(async () => {
    this.removeAllListeners()
  })
}

let dir: string
let explorer: DirectoryExplorer
let store: ExplorerStore | undefined
let watchers: Watcher[]
let events: ExplorerInvalidation[]
let publish: ((event: ExplorerInvalidation) => void) | undefined
let autoReady: boolean
let created: ReturnType<typeof gate>
let releases: Array<() => void>
let rootId: string
const key = (relativePath: string) => JSON.stringify([rootId, relativePath])

beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mde-explorer-policy-')))
  await fs.writeFile(path.join(dir, 'visible.mmd'), '')
  watchers = []
  events = []
  releases = []
  store = undefined
  publish = undefined
  autoReady = true
  created = gate()
  vi.mocked(watch).mockImplementation(() => {
    const watcher = new Watcher()
    watchers.push(watcher)
    created.release()
    if (autoReady) queueMicrotask(() => watcher.emit('ready'))
    return watcher as unknown as FSWatcher
  })
  explorer = new DirectoryExplorer(
    { rootPaths: [], visible: false, width: 240 },
    (event) => {
      events.push(event)
      publish?.(event)
    },
    async () => undefined
  )
  const result = await explorer.choose(dir)
  if (!result.ok) throw new Error('root unavailable')
  rootId = result.rootId
  explorer.setDisplayed([request()])
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(async () => {
  for (const release of releases) release()
  store?.dispose()
  await explorer.dispose()
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  await fs.rm(dir, { recursive: true, force: true })
})

const request = () => ({ rootId, relativePath: '' })

function pauseLists(count: number) {
  const steps = Array.from({ length: count }, () => ({ entered: gate(), finish: gate() }))
  releases.push(...steps.map((step) => step.finish.release))
  const original = fs.readdir.bind(fs)
  let calls = 0
  const read = vi.spyOn(fs, 'readdir').mockImplementation((async (...args: Parameters<typeof fs.readdir>) => {
    const result = await original(...args)
    const step = steps[calls++]
    if (step) {
      step.entered.release()
      await step.finish.promise
    }
    return result
  }) as typeof fs.readdir)
  return { steps, read }
}

async function invalidateLists(steps: ReturnType<typeof pauseLists>['steps']) {
  for (const step of steps) {
    await step.entered.promise
    watchers[0]!.emit('all', 'change', path.join(dir, 'visible.mmd'))
    step.finish.release()
  }
}

it('три completed mismatch сохраняют healthy subscription и publish через 75 ms от первого события', async () => {
  const { steps, read } = pauseLists(3)
  const pending = explorer.read(request())
  expect(explorer.read(request())).toBe(pending)
  await invalidateLists(steps)
  expect(await pending).toMatchObject({ ok: false, error: 'busy' })
  expect(read).toHaveBeenCalledTimes(3)
  expect(watchers[0]!.close).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(50)
  watchers[0]!.emit('all', 'change', path.join(dir, 'visible.mmd'))
  await vi.advanceTimersByTimeAsync(24)
  expect(events).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(events).toEqual([{ ...request(), revision: 5 }])
  expect(await explorer.read(request())).toMatchObject({
    ok: true,
    revision: 5,
    entries: [expect.objectContaining({ name: 'visible.mmd' })]
  })
  expect(watchers).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(150)
  expect(events).toHaveLength(1)
})

it.each(['notification-before-busy', 'busy-before-notification'] as const)(
  'Main + store: %s восстанавливается без explicit retry',
  async (order) => {
    const { steps } = pauseLists(3)
    const api: PreloadApi['explorer'] = {
      state: async () => explorer.snapshot(),
      read: vi.fn((value) => explorer.read(value)),
      subscribe: async (value) => explorer.setDisplayed(value.directories),
      preferences: (value) => explorer.preferences(value),
      choose: async () => ({ ok: false, canceled: true }),
      remove: (id) => explorer.removeRoot(id),
      retry: (id) => explorer.retry(id),
      external: async () => ({ files: [], folders: [], state: explorer.snapshot() }),
      classify: async () => false,
      addPath: async () => ({ ok: false, canceled: true }),
      identity: async () => null,
      onChanged: (callback) => {
        publish = callback
        return () => {
          publish = undefined
        }
      }
    }
    store = createExplorerStore(api)
    const init = store.init()
    for (const step of steps.slice(0, 2)) {
      await step.entered.promise
      watchers[0]!.emit('all', 'change', 'visible.mmd')
      step.finish.release()
    }
    await steps[2]!.entered.promise
    watchers[0]!.emit('all', 'change', 'visible.mmd')
    if (order === 'notification-before-busy') {
      await vi.advanceTimersByTimeAsync(75)
      expect(events).toHaveLength(1)
    }
    steps[2]!.finish.release()
    await init
    expect(store.state.nodes.get(key(''))).toMatchObject({ loading: false, error: 'busy' })
    expect(api.read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(74)
    expect(api.read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(events).toHaveLength(1)
    expect(api.read).toHaveBeenCalledTimes(2)
    await vi.mocked(api.read).mock.results[1]!.value
    await vi.advanceTimersByTimeAsync(0)
    expect(store.state.nodes.get(key(''))).toMatchObject({ loading: false, children: [key('visible.mmd')] })
    expect(store.state.nodes.get(key(''))?.error).toBeUndefined()
    expect(watchers).toHaveLength(1)
    expect(watchers[0]!.close).not.toHaveBeenCalled()
  }
)

it('watch error внутри третьего listing не маскируется revision busy', async () => {
  const { steps, read } = pauseLists(3)
  const pending = explorer.read(request())
  await invalidateLists(steps.slice(0, 2))
  await steps[2]!.entered.promise
  watchers[0]!.emit('error', new Error('controlled watch failure'))
  steps[2]!.finish.release()
  expect(await pending).toMatchObject({ ok: false, error: 'watch' })
  expect(read).toHaveBeenCalledTimes(3)
  expect(watchers[0]!.close).toHaveBeenCalledTimes(1)
})

it('ready timeout 5 s остаётся busy с закрытием, а не retention', async () => {
  autoReady = false
  const pending = explorer.read(request())
  await created.promise
  await vi.advanceTimersByTimeAsync(4999)
  expect(watchers[0]!.close).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(await pending).toMatchObject({ ok: false, error: 'busy' })
  expect(watchers[0]!.close).toHaveBeenCalledTimes(1)
  expect(events).toEqual([])
})

it('list timeout 15 s закрывает подписку и pending notification', async () => {
  const { steps } = pauseLists(1)
  const pending = explorer.read(request())
  await steps[0]!.entered.promise
  await vi.advanceTimersByTimeAsync(14950)
  watchers[0]!.emit('all', 'change', 'visible.mmd')
  await vi.advanceTimersByTimeAsync(50)
  expect(await pending).toMatchObject({ ok: false, error: 'busy' })
  expect(watchers[0]!.close).toHaveBeenCalledTimes(1)
  steps[0]!.finish.release()
  await vi.advanceTimersByTimeAsync(75)
  expect(events).toEqual([])
})

it('fatal I/O закрывает subscription; quiet retry создаёт новую', async () => {
  vi.spyOn(fs, 'readdir').mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }))
  expect(await explorer.read(request())).toMatchObject({ ok: false, error: 'unavailable' })
  expect(watchers[0]!.close).toHaveBeenCalledTimes(1)
  expect(await explorer.read(request())).toMatchObject({ ok: true })
  expect(watchers).toHaveLength(2)
  expect(watchers[1]!.close).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(150)
  expect(events).toEqual([])
})

it('canceled reader старого lease не закрывает новую subscription при re-expand', async () => {
  const { steps } = pauseLists(2)
  const old = explorer.read(request())
  await steps[0]!.entered.promise
  explorer.setDisplayed([])
  explorer.setDisplayed([request()])
  const fresh = explorer.read(request())
  await steps[1]!.entered.promise
  steps[0]!.finish.release()
  expect(await old).toMatchObject({ ok: false, error: 'canceled' })
  expect(watchers[0]!.close).toHaveBeenCalledTimes(1)
  expect(watchers[1]!.close).not.toHaveBeenCalled()
  steps[1]!.finish.release()
  expect(await fresh).toMatchObject({ ok: true })
})
