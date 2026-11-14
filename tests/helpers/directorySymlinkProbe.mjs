import fs, { promises as fsp } from 'node:fs'
import path from 'node:path'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { pathToFileURL } from 'node:url'
import { AsyncLocalStorage } from 'node:async_hooks'
import assert from 'node:assert/strict'

// Отдельный процесс: guard-disabled self-await не должен блокировать teardown suite.
// Только fs.watch boundary управляется; filesystem, Chokidar и service настоящие.
const guard = process.argv[2] === 'guarded'
const base = process.argv[3]
const repo = process.cwd()
const require = createRequire(path.join(repo, 'package.json'))
const ts = require('typescript')
const started = performance.now()
const handles = []
const watchers = []
const rejected = []
const raw = []
let nestedObserved = false
let closeSettled = false
let stage = 'setup'
const log = (kind, data = {}) =>
  process.stdout.write(JSON.stringify({ ms: performance.now() - started, kind, ...data }) + '\n')
const snapshot = () => ({
  guard,
  stage,
  nestedObserved,
  closeSettled,
  states: watchers.map((watcher) => watcher.lifecycle.state),
  tasks: watchers.map((watcher) => watcher.lifecycle.tasks.size),
  openHandles: handles.filter((handle) => !handle.closed).length,
  raw,
  rejected
})
async function within(promise, label) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label}: pending after 1000 ms`)), 1000)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

const originalWatch = fs.watch
fs.watch = function (target, options, listener) {
  const callback = typeof options === 'function' ? options : listener
  const handle = { target: String(target), callback, closed: false }
  handle.intercept = (event, name, source = 'os') => {
    log('native.suppressed', { target: handle.target, event, name: String(name), source })
  }
  handle.native =
    typeof options === 'function'
      ? originalWatch(target, handle.intercept)
      : originalWatch(target, options ?? null, handle.intercept)
  handle.closedPromise = new Promise((resolve) =>
    handle.native.once('close', () => {
      handle.closed = true
      log('native.closed', { target: handle.target })
      resolve()
    })
  )
  handles.push(handle)
  log('native.captured', { target: handle.target })
  return handle.native
}
syncBuiltinESMExports()
const actual = await import(pathToFileURL(path.join(repo, 'node_modules/chokidar/index.js')))
const owner = new AsyncLocalStorage()
let resolveNested
const nested = new Promise((resolve) => {
  resolveNested = resolve
})
let sequence = 0
globalThis.__symlinkWatch = (target, options) => {
  const ignored = options.ignored
  const watcher = actual.watch(target, {
    ...options,
    ignored: (candidate, stats) => {
      const original = typeof ignored === 'function' && ignored(candidate, stats)
      const result = guard && original
      if (original || stats?.isSymbolicLink())
        log('guard.consulted', { candidate, original, result, symlink: stats?.isSymbolicLink() })
      if (result) rejected.push(candidate)
      return result
    }
  })
  watchers.push(watcher)
  watcher.on('raw', (event, name) => {
    raw.push(String(target))
    log('chokidar.raw', { target, event, name })
  })
  watcher.on('error', (error) => log('chokidar.error', { error: String(error) }))
  // Только observation: сохраняются scope/work/coalesce и настоящий returned promise.
  const enqueue = watcher.reconciliation.enqueue
  watcher.reconciliation.enqueue = function (scope, work, coalesce) {
    const id = ++sequence
    const parent = owner.getStore()
    log('queue.enqueue', { id, scope, parent: parent?.id, sameScope: parent?.scope === scope })
    const result = enqueue.call(
      this,
      scope,
      () =>
        owner.run({ id, scope }, async () => {
          log('queue.begin', { id, scope })
          try {
            return await work()
          } finally {
            log('queue.end', { id, scope })
          }
        }),
      coalesce
    )
    if (parent?.scope === scope) {
      nestedObserved = true
      resolveNested()
    }
    return result
  }
  const close = watcher.close
  watcher.close = function () {
    log('close.begin', { tasks: watcher.lifecycle.tasks.size })
    const completion = close.call(this)
    void completion.then(
      () => log('close.settled', { tasks: watcher.lifecycle.tasks.size }),
      (error) => log('close.rejected', { error: String(error) })
    )
    return completion
  }
  return watcher
}
const data = (source) => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
const transpile = (file) =>
  ts.transpileModule(fs.readFileSync(path.join(repo, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText
const shared = data(transpile('src/shared/explorer.ts'))
const wrapper = data('export const watch=(...args)=>globalThis.__symlinkWatch(...args)')
const source = transpile('src/main/services/DirectoryExplorer.ts')
  .replace(/(['"])@shared\/explorer\1/g, JSON.stringify(shared))
  .replace(/(['"])chokidar\1/g, JSON.stringify(wrapper))
const { DirectoryExplorer } = await import(data(source))
const explorer = new DirectoryExplorer(
  { rootPath: null, visible: false, width: 240 },
  (event) => log('app.publish', event),
  async () => undefined
)
let failure
try {
  const root = path.join(base, 'root')
  const moved = path.join(base, 'old')
  await fsp.mkdir(root)
  await fsp.writeFile(path.join(root, 'a.mmd'), 'base')
  assert.equal((await explorer.choose(root)).ok, true)
  const request = { generation: explorer.snapshot().generation, relativePath: '' }
  explorer.setDisplayed(request.generation, [''])
  const initial = await explorer.read(request)
  log('app.initial.read', { result: initial })
  assert.equal(initial.ok, true)
  const handle = handles.find((item) => item.target === root && !item.closed)
  assert(handle, 'Нужен настоящий fs.watch callback target')
  stage = 'conversion'
  log('mutation.rename.begin')
  await fsp.rename(root, moved)
  log('mutation.rename.end')
  await fsp.symlink(moved, root, 'dir')
  log('mutation.symlink.end')
  // Положительный interception control не зависит от появления спонтанного OS callback.
  handle.intercept('change', 'a.mmd', 'controlled')
  assert.deepEqual(raw, [])
  assert.equal(handle.closed, false)
  log('native.delivered', { target: root, source: 'controlled', postConversion: true })
  handle.callback('change', 'a.mmd')
  await within(Promise.race([nested, watchers[0].lifecycle.drain()]), 'backend progress')
  const result = await explorer.read(request)
  log('app.read.unavailable', { result })
  assert.equal(result.ok, false)
  assert.equal(result.error, 'unavailable')
  stage = 'actual close'
  await within(
    explorer.dispose().then(() => {
      closeSettled = true
    }),
    'actual close'
  )
  await within(Promise.all(handles.map((handle) => handle.closedPromise)), 'native close events')
  // Counterfactual обязан дойти до actual close, не упасть на guard configuration.
  assert(raw.includes(root))
  assert(rejected.includes(root))
  assert(rejected.every((candidate) => candidate === root))
  assert(watchers.every((watcher) => watcher.lifecycle.tasks.size === 0))
  stage = 'complete'
} catch (error) {
  failure = error
  log('assertion.failed', { error: String(error), stack: error.stack })
} finally {
  // Печатается до cleanup даже при failed assertion; исходная ошибка не подменяется.
  await new Promise((resolve) =>
    process.stdout.write(
      JSON.stringify({ kind: 'summary', ...snapshot(), error: failure ? String(failure) : null }) + '\n',
      resolve
    )
  )
}
if (failure) {
  // Это остановка diagnostic process, НЕ успешное закрытие unguarded watcher.
  process.exit(1)
}
await explorer.dispose()
fs.watch = originalWatch
syncBuiltinESMExports()
