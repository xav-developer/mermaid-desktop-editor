import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { promises as fs, type Stats } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { DirectoryExplorer } from '../../src/main/services/DirectoryExplorer'
import type { ExplorerInvalidation } from '@shared/explorer'

vi.mock('chokidar', () => ({ watch: vi.fn() }))
function gate<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
class Native extends EventEmitter {
  close = vi.fn(async () => {
    this.removeAllListeners()
  })
}

describe.skipIf(process.platform !== 'darwin')('адресный directory sampler policy', () => {
  let dir: string
  let explorer: DirectoryExplorer
  let metadata: Stats | Error
  let events: ExplorerInvalidation[]
  let natives: Native[]
  const actualLstat = fs.lstat
  const request = () => ({ generation: explorer.snapshot().generation, relativePath: '' })
  beforeEach(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mde-dir-metadata-')))
    metadata = await actualLstat(dir)
    events = []
    natives = []
    vi.mocked(watch).mockImplementation(() => {
      const native = new Native()
      natives.push(native)
      queueMicrotask(() => native.emit('ready'))
      return native as unknown as FSWatcher
    })
    explorer = new DirectoryExplorer(
      { rootPath: null, visible: false, width: 240 },
      (event) => events.push(event),
      async () => undefined
    )
    await explorer.choose(dir)
    explorer.setDisplayed(request().generation, [''])
    vi.spyOn(fs, 'lstat').mockImplementation((async (...args: Parameters<typeof fs.lstat>) => {
      if (args[0] !== dir) return actualLstat(...args)
      if (metadata instanceof Error) throw metadata
      return metadata
    }) as typeof fs.lstat)
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
  })
  afterEach(async () => {
    await explorer.dispose()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.clearAllMocks()
    await fs.rm(dir, { recursive: true, force: true })
    await fs.rm(`${dir}-old`, { recursive: true, force: true })
  })

  function pauseBaseline() {
    const entered = gate<void>(),
      finish = gate<Stats>()
    let calls = 0
    vi.mocked(fs.lstat).mockImplementation((async (...args: Parameters<typeof fs.lstat>) => {
      if (args[0] === dir && ++calls === 2) {
        entered.resolve()
        return finish.promise
      }
      if (args[0] === dir) {
        if (metadata instanceof Error) throw metadata
        return metadata
      }
      return actualLstat(...args)
    }) as typeof fs.lstat)
    return { entered, finish }
  }

  it('baseline до subscribe/list закрывает startup gap; idle tick не делает readdir', async () => {
    const { entered, finish } = pauseBaseline()
    const baseline = metadata as Stats
    const pending = explorer.read(request())
    await entered.promise
    expect(watch).not.toHaveBeenCalled()
    await fs.writeFile(path.join(dir, 'startup.mmd'), '')
    metadata = await actualLstat(dir)
    finish.resolve(baseline)
    expect(await pending).toMatchObject({ ok: true, entries: [{ name: 'startup.mmd' }] })
    const listing = vi.spyOn(fs, 'readdir')
    await vi.advanceTimersByTimeAsync(325)
    expect(events).toHaveLength(1)
    expect(listing).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(events).toHaveLength(1)
    expect(listing).not.toHaveBeenCalled()
  })

  it.each(['collapse', 'hide', 'root', 'dispose'] as const)(
    'baseline await → %s: старый lease/generation не создаёт watcher',
    async (action) => {
      const { entered, finish } = pauseBaseline()
      const pending = explorer.read(request())
      await entered.promise
      if (action === 'collapse') {
        explorer.setDisplayed(request().generation, [])
        explorer.setDisplayed(request().generation, [''])
      }
      if (action === 'hide') await explorer.preferences({ visible: false })
      if (action === 'root') await explorer.choose(dir)
      if (action === 'dispose') await explorer.dispose()
      finish.resolve(metadata as Stats)
      expect(await pending).toMatchObject({ ok: false, error: 'canceled' })
      expect(watch).not.toHaveBeenCalled()
    }
  )

  it('повторный healthy read не сбрасывает metadata baseline', async () => {
    await explorer.read(request())
    await fs.writeFile(path.join(dir, 'new.mmd'), '')
    metadata = await actualLstat(dir)
    await explorer.read(request())
    await vi.advanceTimersByTimeAsync(325)
    expect(events).toHaveLength(1)
    expect(natives).toHaveLength(1)
  })

  it('new inode сохраняет pending publish; следующий read заменяет watcher', async () => {
    await explorer.read(request())
    await fs.rename(dir, `${dir}-old`)
    await fs.mkdir(dir)
    await fs.writeFile(path.join(dir, 'new.mmd'), '')
    metadata = await actualLstat(dir)
    await vi.advanceTimersByTimeAsync(250)
    expect(natives[0]!.close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(75)
    expect(events).toHaveLength(1)
    expect(await explorer.read(request())).toMatchObject({ ok: true, entries: [{ name: 'new.mmd' }] })
    expect(natives[0]!.close).toHaveBeenCalledTimes(1)
    expect(natives).toHaveLength(2)
    await fs.writeFile(path.join(dir, 'followup.mmd'), '')
    metadata = await actualLstat(dir)
    await vi.advanceTimersByTimeAsync(325)
    expect(events).toHaveLength(2)
  })

  it('single-flight lstat и dispose ждут pending sample без late publication', async () => {
    await explorer.read(request())
    const pending = gate<Stats>()
    vi.mocked(fs.lstat)
      .mockClear()
      .mockImplementationOnce(() => pending.promise)
    await vi.advanceTimersByTimeAsync(2000)
    expect(fs.lstat).toHaveBeenCalledTimes(1)
    let closed = false
    const closing = explorer.dispose().then(() => {
      closed = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(closed).toBe(false)
    pending.resolve(metadata as Stats)
    await closing
    await vi.advanceTimersByTimeAsync(500)
    expect(events).toEqual([])
    expect(fs.lstat).toHaveBeenCalledTimes(1)
  })

  it('watch error останавливает sampler до explicit retry', async () => {
    await explorer.read(request())
    natives[0]!.emit('error', new Error('watch failure'))
    vi.mocked(fs.lstat).mockClear()
    await vi.advanceTimersByTimeAsync(1000)
    expect(events).toMatchObject([{ error: 'watch' }])
    expect(fs.lstat).not.toHaveBeenCalled()
    expect(natives).toHaveLength(1)
    expect(await explorer.read(request())).toMatchObject({ ok: true })
    expect(natives).toHaveLength(2)
    expect(natives[0]!.close).toHaveBeenCalledTimes(1)
  })

  it.each(['ENOENT', 'EACCES'])(
    'metadata %s использует обычную validation/cleanup, без silent retry',
    async (code) => {
      await explorer.read(request())
      const healthy = metadata
      metadata = Object.assign(new Error(code), { code })
      await vi.advanceTimersByTimeAsync(325)
      expect(events).toHaveLength(1)
      expect(await explorer.read(request())).toMatchObject({ ok: false, error: 'unavailable' })
      expect(natives[0]!.close).toHaveBeenCalledTimes(1)
      metadata = healthy
      await vi.advanceTimersByTimeAsync(1000)
      expect(natives).toHaveLength(1)
      expect(await explorer.read(request())).toMatchObject({ ok: true })
      expect(natives).toHaveLength(2)
    }
  )
})
