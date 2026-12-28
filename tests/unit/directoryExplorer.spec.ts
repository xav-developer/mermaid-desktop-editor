import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { FSWatcher } from 'chokidar'
import { DirectoryExplorer } from '../../src/main/services/DirectoryExplorer'
import type { ExplorerInvalidation } from '@shared/explorer'
import { createExplorerStore } from '../../src/renderer/src/stores/explorerStore'
import type { PreloadApi } from '../../src/preload'

let dir: string
let explorer: DirectoryExplorer
let events: ExplorerInvalidation[]
let onEvent: ((event: ExplorerInvalidation) => void) | undefined
const persist = vi.fn(async () => undefined)
beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mde-explorer-')))
  events = []
  onEvent = undefined
  explorer = new DirectoryExplorer(
    { rootPaths: [], visible: false, width: 240 },
    (event) => {
      events.push(event)
      onEvent?.(event)
    },
    persist
  )
})
afterEach(async () => {
  await explorer.dispose()
  vi.restoreAllMocks()
  await fs.rm(dir, { recursive: true, force: true })
})
async function root() {
  const result = await explorer.choose(dir)
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error('root unavailable')
  const request = { rootId: result.rootId, relativePath: '' }
  explorer.setDisplayed([request])
  return request
}
const key = (rootId: string, relativePath: string) => JSON.stringify([rootId, relativePath])
const displayed = (rootId: string, paths: string[]) =>
  explorer.setDisplayed(paths.map((relativePath) => ({ rootId, relativePath })))

it('реальное дерево: папки без исключений, регистр расширений, Unicode, folders-first', async () => {
  for (const name of ['node_modules', '.hidden', 'папка', 'empty']) await fs.mkdir(path.join(dir, name))
  for (const name of ['z.MMD', 'A.merMAID', 'a.md', 'x.txt']) await fs.writeFile(path.join(dir, name), 'text')
  const result = await explorer.read(await root())
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error(result.error)
  expect(result.entries.map((entry) => entry.name)).toEqual([
    '.hidden',
    'empty',
    'node_modules',
    'папка',
    'A.merMAID',
    'z.MMD'
  ])
  expect(result.entries.every((entry) => !('content' in entry))).toBe(true)
})

it('symlink cycle — лист; file alias — canonical target; промежуточные ссылки запрещены', async () => {
  await fs.mkdir(path.join(dir, 'normal'))
  await fs.writeFile(path.join(dir, 'normal', 'a.mmd'), 'text')
  await fs.symlink(dir, path.join(dir, 'cycle'), 'dir')
  await fs.symlink(path.join(dir, 'normal', 'a.mmd'), path.join(dir, 'alias.mmd'))
  const request = await root()
  const result = await explorer.read(request)
  expect(result).toMatchObject({
    ok: true,
    entries: expect.arrayContaining([
      expect.objectContaining({ name: 'cycle', kind: 'directory-link' }),
      expect.objectContaining({
        name: 'alias.mmd',
        kind: 'file',
        canonicalPath: path.join(dir, 'normal', 'a.mmd')
      })
    ])
  })
  displayed(request.rootId, ['', 'cycle/normal'])
  expect(() => displayed(request.rootId, ['', '../outside'])).toThrow()
  expect(() => displayed(request.rootId, ['', '/absolute'])).toThrow()
  expect(await explorer.read({ ...request, relativePath: 'cycle/normal' })).toMatchObject({
    ok: false,
    error: 'unavailable'
  })
  for (const relativePath of ['../outside', '/absolute']) {
    expect(await explorer.read({ ...request, relativePath })).toMatchObject({ ok: false, error: 'canceled' })
  }
})

it('явно выбранный root symlink canonicalize; недоступный кандидат сохраняет прежнее дерево', async () => {
  const target = path.join(dir, 'target')
  const alias = path.join(dir, 'alias')
  await fs.mkdir(target)
  await fs.symlink(target, alias, 'dir')
  expect(await explorer.choose(alias)).toMatchObject({ ok: true, state: { roots: [{ path: target }] } })
  const before = explorer.snapshot()
  expect(await explorer.choose(path.join(dir, 'missing'))).toMatchObject({ ok: false, error: 'unavailable' })
  expect(explorer.snapshot()).toEqual(before)
})

it('пустой каталог отличается от удалённого root; retry восстанавливает чтение', async () => {
  const folder = path.join(dir, 'root')
  await fs.mkdir(folder)
  const chosen = await explorer.choose(folder)
  if (!chosen.ok) throw new Error('root unavailable')
  const request = { rootId: chosen.rootId, relativePath: '' }
  displayed(request.rootId, [''])
  expect(await explorer.read(request)).toMatchObject({ ok: true, entries: [] })
  await fs.rmdir(folder)
  expect(await explorer.read(request)).toMatchObject({ ok: false, error: 'unavailable' })
  await fs.mkdir(folder)
  await fs.writeFile(path.join(folder, 'again.mmd'), '')
  expect(await explorer.read(request)).toMatchObject({
    ok: true,
    entries: [expect.objectContaining({ name: 'again.mmd' })]
  })
})

it('repair1: retry удалённого root восстанавливает наблюдение последующих изменений', async () => {
  const folder = path.join(dir, 'root')
  await fs.mkdir(folder)
  const chosen = await explorer.choose(folder)
  if (!chosen.ok) throw new Error('root unavailable')
  const request = { rootId: chosen.rootId, relativePath: '' }
  displayed(request.rootId, [''])
  expect(await explorer.read(request)).toMatchObject({ ok: true, entries: [] })
  const closes = vi.spyOn(FSWatcher.prototype, 'close')
  await fs.rmdir(folder)
  await expect.poll(() => events.length).toBeGreaterThan(0)
  expect(await explorer.read(request)).toMatchObject({ ok: false, error: 'unavailable' })
  expect(closes).toHaveBeenCalledTimes(1)
  await fs.mkdir(folder)
  expect(await explorer.read(request)).toMatchObject({ ok: true, entries: [] })
  events.length = 0
  await fs.writeFile(path.join(folder, 'after-retry.mmd'), '')
  await expect.poll(() => events.length).toBeGreaterThan(0)
  expect(await explorer.read(request)).toMatchObject({
    ok: true,
    entries: [expect.objectContaining({ name: 'after-retry.mmd' })]
  })
})

for (const phase of ['lstat', 'readdir'] as const) {
  for (const oldFirst of [true, false]) {
    it(`repair1: Main + store collapse/re-expand во время ${phase}, oldFirst=${oldFirst}`, async () => {
      const branch = path.join(dir, 'a')
      await fs.mkdir(branch)
      await fs.writeFile(path.join(branch, 'visible.mmd'), '')
      const chosen = await explorer.choose(dir)
      if (!chosen.ok) throw new Error('root unavailable')
      const api: PreloadApi['explorer'] = {
        state: async () => explorer.snapshot(),
        read: vi.fn((request) => explorer.read(request)),
        subscribe: async (request) => explorer.setDisplayed(request.directories),
        preferences: (patch) => explorer.preferences(patch),
        choose: async () => ({ ok: false, canceled: true }),
        remove: (id) => explorer.removeRoot(id),
        retry: (id) => explorer.retry(id),
        external: async () => ({ files: [], folders: [], state: explorer.snapshot() }),
        classify: async () => false,
        addPath: async () => ({ ok: false, canceled: true }),
        identity: async () => null,
        onChanged: (callback) => {
          onEvent = callback
          return () => {
            onEvent = undefined
          }
        }
      }
      const store = createExplorerStore(api)
      await store.init()
      let releaseOld!: () => void
      let releaseNew!: () => void
      const oldGate = new Promise<void>((resolve) => {
        releaseOld = resolve
      })
      const newGate = new Promise<void>((resolve) => {
        releaseNew = resolve
      })
      let oldEntered = false
      let newEntered = false
      const pause = async (target: unknown): Promise<void> => {
        if (target === branch) {
          if (!oldEntered) {
            oldEntered = true
            await oldGate
          } else if (!newEntered) {
            newEntered = true
            await newGate
          }
        }
      }
      if (phase === 'lstat') {
        const original = fs.lstat.bind(fs)
        vi.spyOn(fs, 'lstat').mockImplementation((async (...args: Parameters<typeof fs.lstat>) => {
          const result = await original(...args)
          await pause(args[0])
          return result
        }) as typeof fs.lstat)
      } else {
        const original = fs.readdir.bind(fs)
        vi.spyOn(fs, 'readdir').mockImplementation((async (...args: Parameters<typeof fs.readdir>) => {
          const result = await original(...args)
          await pause(args[0])
          return result
        }) as typeof fs.readdir)
      }
      const first = store.toggle(key(chosen.rootId, 'a'))
      let second: Promise<void> | undefined
      try {
        await expect.poll(() => oldEntered).toBe(true)
        store.collapse(key(chosen.rootId, 'a'))
        second = store.toggle(key(chosen.rootId, 'a'))
        await expect.poll(() => newEntered).toBe(true)
        if (oldFirst) {
          releaseOld()
          await first
          expect(store.state.nodes.get(key(chosen.rootId, 'a'))?.loading).toBe(true)
        }
        releaseNew()
        await second
        releaseOld()
        await first
        expect(store.state.nodes.get(key(chosen.rootId, 'a'))).toMatchObject({
          children: [key(chosen.rootId, 'a/visible.mmd')],
          loading: false
        })
        expect(store.state.nodes.get(key(chosen.rootId, 'a'))?.error).toBeUndefined()
        await fs.writeFile(path.join(branch, 'after-reopen.mmd'), '')
        await expect
          .poll(() => store.rows.value.map(({ node }) => node.relativePath))
          .toContain('a/after-reopen.mmd')
      } finally {
        releaseOld()
        releaseNew()
        await Promise.all([first, second])
        store.dispose()
      }
    })
  }
}

it('watcher: создание, rename, удаление, coalescing, закрытие при hide и новое чтение при show', async () => {
  const request = await root()
  await explorer.read(request)
  await fs.writeFile(path.join(dir, 'one.mmd'), '')
  await expect.poll(() => events.length).toBeGreaterThan(0)
  expect(await explorer.read(request)).toMatchObject({
    ok: true,
    entries: [expect.objectContaining({ name: 'one.mmd' })]
  })
  events.length = 0
  await fs.rename(path.join(dir, 'one.mmd'), path.join(dir, 'two.mermaid'))
  await expect.poll(() => events.length).toBeGreaterThan(0)
  expect(await explorer.read(request)).toMatchObject({
    ok: true,
    entries: [expect.objectContaining({ name: 'two.mermaid' })]
  })
  const closes = vi.spyOn(FSWatcher.prototype, 'close')
  await explorer.preferences({ visible: false })
  expect(closes).toHaveBeenCalled()
  events.length = 0
  await fs.unlink(path.join(dir, 'two.mermaid'))
  await explorer.preferences({ visible: true })
  displayed(request.rootId, [''])
  expect(await explorer.read(request)).toMatchObject({ ok: true, entries: [] })
  expect(events).toEqual([])
})

it('watchers только отображаемых каталогов, collapse закрывает дочерний, root остаётся', async () => {
  await fs.mkdir(path.join(dir, 'child'))
  await fs.mkdir(path.join(dir, 'child', 'deep'))
  const request = await root()
  displayed(request.rootId, ['', 'child'])
  await explorer.read(request)
  await explorer.read({ ...request, relativePath: 'child' })
  const closes = vi.spyOn(FSWatcher.prototype, 'close')
  displayed(request.rootId, [''])
  expect(closes).toHaveBeenCalledTimes(1)
  expect(await explorer.read({ ...request, relativePath: 'child/deep' })).toMatchObject({ error: 'canceled' })
})

it('неизвестный rootId и позднее чтение после hide не создают watchers', async () => {
  const request = await root()
  const original = fs.lstat.bind(fs)
  let release!: () => void
  let entered!: () => void
  const barrier = new Promise<void>((resolve) => {
    entered = resolve
  })
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(fs, 'lstat').mockImplementationOnce((async (...args: Parameters<typeof fs.lstat>) => {
    entered()
    await gate
    return original(...args)
  }) as typeof fs.lstat)
  const pending = explorer.read(request)
  await barrier
  await explorer.preferences({ visible: false })
  const closes = vi.spyOn(FSWatcher.prototype, 'close')
  release()
  expect(await pending).toMatchObject({ ok: false, error: 'canceled' })
  await explorer.dispose()
  expect(closes).not.toHaveBeenCalled()
  expect(await explorer.read({ ...request, rootId: 'unknown' })).toMatchObject({
    error: 'canceled'
  })
})

it('изменение во время snapshot перечитывается; старый список не публикуется', async () => {
  const request = await root()
  await explorer.read(request)
  const original = fs.readdir.bind(fs)
  let release!: () => void
  let entered!: () => void
  const barrier = new Promise<void>((resolve) => {
    entered = resolve
  })
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(fs, 'readdir').mockImplementationOnce((async (...args: Parameters<typeof fs.readdir>) => {
    const snapshot = await original(...args)
    entered()
    await gate
    return snapshot
  }) as typeof fs.readdir)
  const pending = explorer.read(request)
  await barrier
  await fs.writeFile(path.join(dir, 'during.mmd'), '')
  await expect.poll(() => events.length).toBeGreaterThan(0)
  release()
  expect(await pending).toMatchObject({
    ok: true,
    entries: [expect.objectContaining({ name: 'during.mmd' })]
  })
})

it('startup restore и поздний выбор добавляют независимые roots', async () => {
  // Отмена chooser относится к IPC; восстановление больше не отменяется поздним выбором.
  const original = fs.realpath.bind(fs)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(fs, 'realpath').mockImplementationOnce((async (...args: Parameters<typeof fs.realpath>) => {
    await gate
    return original(...args)
  }) as typeof fs.realpath)
  await explorer.dispose()
  explorer = new DirectoryExplorer({ rootPaths: [dir], visible: false, width: 240 }, () => {}, persist)
  const child = path.join(dir, 'new')
  await fs.mkdir(child)
  await explorer.choose(child)
  release()
  await explorer.ready
  expect(explorer.snapshot()).toMatchObject({ roots: [{ path: dir }, { path: child }], visible: true })
})

it('недоступный сохранённый root остаётся видимым, без бесконечного retry', async () => {
  await explorer.dispose()
  explorer = new DirectoryExplorer(
    { rootPaths: [path.join(dir, 'gone')], visible: true, width: 180 },
    () => {},
    persist
  )
  await explorer.ready
  expect(explorer.snapshot()).toMatchObject({
    roots: [{ path: path.join(dir, 'gone'), error: 'unavailable' }],
    visible: true
  })
})

it('относительный root из повреждённых settings не разрешает listing относительно cwd', async () => {
  await explorer.dispose()
  explorer = new DirectoryExplorer(
    { rootPaths: ['node_modules'], visible: true, width: 240 },
    () => {},
    persist
  )
  await explorer.ready
  const request = { rootId: explorer.snapshot().roots[0]!.id, relativePath: '' }
  explorer.setDisplayed([request])
  expect(await explorer.read(request)).toMatchObject({
    ok: false,
    error: 'unavailable'
  })
})

it('ошибка watcher видима; dispose ждёт закрытие даже ранее удалённой подписки', async () => {
  const request = await root()
  let watcher!: FSWatcher
  const on = FSWatcher.prototype.on
  vi.spyOn(FSWatcher.prototype, 'on').mockImplementation(function (this: FSWatcher, ...args) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- захватываем реальный watcher для события ошибки.
    watcher = this
    return on.apply(this, args)
  })
  await explorer.read(request)
  watcher.emit('error', new Error('controlled watcher failure'))
  await expect.poll(() => events.some((event) => event.error === 'watch')).toBe(true)
  const original = FSWatcher.prototype.close
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(FSWatcher.prototype, 'close').mockImplementation(async function (this: FSWatcher) {
    await original.call(this)
    await gate
  })
  await explorer.preferences({ visible: false })
  let closed = false
  const disposal = explorer.dispose().then(() => {
    closed = true
  })
  await Promise.resolve()
  expect(closed).toBe(false)
  release()
  await disposal
  expect(closed).toBe(true)
})

it('большой каталог не обрезается; глубокий путь не использует рекурсивный JS обход', async () => {
  for (let index = 0; index < 1200; index++) await fs.writeFile(path.join(dir, `${index}.mmd`), '')
  let deep = dir
  for (let index = 0; index < 40; index++) {
    deep = path.join(deep, 'd')
    await fs.mkdir(deep)
  }
  const request = await root()
  const start = performance.now()
  const result = await explorer.read(request)
  expect(result.ok && result.entries.length).toBe(1201)
  const key = path.relative(dir, deep).split(path.sep).join('/')
  displayed(request.rootId, ['', key])
  expect(await explorer.read({ ...request, relativePath: key })).toMatchObject({ ok: true, entries: [] })
  console.info(`Проводник: 1200 файлов + глубина 40, ${Math.round(performance.now() - start)} мс`)
})

it('закрытие до ready завершает ожидание и не ждёт таймаут Chokidar', async () => {
  const request = await root()
  const emit = FSWatcher.prototype.emit
  let readySuppressed = false
  vi.spyOn(FSWatcher.prototype, 'emit').mockImplementation(function (this: FSWatcher, ...args) {
    if (args[0] === 'ready') {
      readySuppressed = true
      return true
    }
    return emit.apply(this, args)
  })
  const pending = explorer.read(request)
  await expect.poll(() => readySuppressed).toBe(true)
  await explorer.dispose()
  expect(await pending).toMatchObject({ ok: false, error: 'canceled' })
})

it('подмена промежуточного каталога внешней ссылкой во время read закрывает подписку и не возвращает список', async () => {
  const inside = path.join(dir, 'inside')
  const outside = path.join(dir, 'outside')
  await fs.mkdir(inside)
  await fs.mkdir(outside)
  await fs.mkdir(path.join(inside, 'branch'))
  await fs.writeFile(path.join(outside, 'secret.mmd'), '')
  const chosen = await explorer.choose(inside)
  if (!chosen.ok) throw new Error('root unavailable')
  const request = { rootId: chosen.rootId, relativePath: 'branch' }
  displayed(request.rootId, ['', 'branch'])
  await explorer.read(request)
  const original = fs.readdir.bind(fs)
  vi.spyOn(fs, 'readdir').mockImplementationOnce((async (...args: Parameters<typeof fs.readdir>) => {
    await fs.rmdir(path.join(inside, 'branch'))
    await fs.symlink(outside, path.join(inside, 'branch'), 'dir')
    return original(...args)
  }) as typeof fs.readdir)
  const closes = vi.spyOn(FSWatcher.prototype, 'close')
  expect(await explorer.read(request)).toMatchObject({ ok: false, error: 'unavailable' })
  expect(closes).toHaveBeenCalled()
})

it('rev сохраняет монотонность после hide/show и ошибка доступа к candidate не уничтожает root', async () => {
  const request = await root()
  const initial = await explorer.read(request)
  await fs.writeFile(path.join(dir, 'one.mmd'), '')
  await expect.poll(() => events.length).toBeGreaterThan(0)
  const changed = await explorer.read(request)
  expect(changed.revision).toBeGreaterThan(initial.revision)
  await explorer.preferences({ visible: false })
  await explorer.preferences({ visible: true })
  displayed(request.rootId, [''])
  expect((await explorer.read(request)).revision).toBeGreaterThan(changed.revision)
  const denied = path.join(dir, 'denied')
  await fs.mkdir(denied)
  const opendir = fs.opendir.bind(fs)
  vi.spyOn(fs, 'opendir').mockImplementation((async (...args: Parameters<typeof fs.opendir>) => {
    if (args[0] === denied) throw Object.assign(new Error('denied'), { code: 'EACCES' })
    return opendir(...args)
  }) as typeof fs.opendir)
  expect(await explorer.choose(denied)).toMatchObject({ ok: false, error: 'unavailable' })
  expect(explorer.snapshot().roots).toMatchObject([{ path: dir }])
})

it('двоеточие и обратная косая черта допустимы в именах POSIX, но запрещены в путях дерева Windows', async () => {
  const names = ['a:b', 'a\\b']
  if (process.platform === 'win32') {
    await fs.mkdir(path.join(dir, 'a', 'b'), { recursive: true })
    const request = await root()
    displayed(request.rootId, ['', 'a/b'])
    for (const relativePath of names) {
      expect(() => displayed(request.rootId, ['', relativePath])).toThrow('canceled')
      expect(await explorer.read({ ...request, relativePath })).toMatchObject({
        ok: false,
        error: 'canceled'
      })
    }
    expect(await explorer.read({ ...request, relativePath: 'a/b' })).toMatchObject({ ok: true, entries: [] })
    return
  }
  for (const name of names) await fs.mkdir(path.join(dir, name))
  const request = await root()
  displayed(request.rootId, ['', ...names])
  for (const relativePath of names)
    expect(await explorer.read({ ...request, relativePath })).toMatchObject({ ok: true, entries: [] })
})
