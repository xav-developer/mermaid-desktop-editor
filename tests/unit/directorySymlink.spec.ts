import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import nodeFs, { promises as fs } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { FSWatcher } from 'chokidar'
import { DirectoryExplorer } from '../../src/main/services/DirectoryExplorer'
import type { ExplorerInvalidation } from '@shared/explorer'

const delivery = vi.hoisted(() => ({
  raw: [] as string[],
  rejected: [] as string[],
  trace: [] as Array<Record<string, unknown>>,
  started: 0
}))
function record(kind: string, data: Record<string, unknown> = {}) {
  delivery.trace.push({ ms: performance.now() - delivery.started, kind, ...data })
}
// Настоящий Chokidar; wrapper только наблюдает approved ignored predicate.
vi.mock('chokidar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('chokidar')>()
  return {
    ...actual,
    watch: ((target, options) => {
      const ignored = options?.ignored
      if (typeof ignored !== 'function') throw new Error('Ожидался exact-target symlink guard')
      const watcher = actual.watch(target, {
        ...options,
        ignored: (candidate, stats) => {
          const result = ignored(candidate, stats)
          if (result || stats?.isSymbolicLink())
            record('guard.consulted', { candidate, result, symlink: stats?.isSymbolicLink() })
          if (result) delivery.rejected.push(candidate)
          return result
        }
      })
      watcher.on('raw', (event, name) => {
        delivery.raw.push(String(target))
        record('chokidar.raw', { target, event, name })
      })
      return watcher
    }) as typeof actual.watch
  }
})

describe.skipIf(process.platform !== 'darwin')('real backend: target → symlink', () => {
  let dir: string
  let explorer: DirectoryExplorer
  let events: ExplorerInvalidation[]
  let suppressed: boolean
  let callbacks: Array<{ path: string; delivered: boolean }>
  let closes: Array<{ done: boolean; promise: Promise<void> }>
  beforeEach(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mde-dir-symlink-')))
    events = []
    callbacks = []
    closes = []
    suppressed = false
    delivery.raw.length = 0
    delivery.rejected.length = 0
    delivery.trace = []
    delivery.started = performance.now()
    const watch = nodeFs.watch
    vi.spyOn(nodeFs, 'watch').mockImplementation(((
      target: nodeFs.PathLike,
      options?: nodeFs.WatchOptions | BufferEncoding | 'buffer' | nodeFs.WatchListener<string | Buffer>,
      listener?: nodeFs.WatchListener<string | Buffer>
    ) => {
      const callback = typeof options === 'function' ? options : listener
      const wrapped: nodeFs.WatchListener<string | Buffer> = (event, name) => {
        callbacks.push({ path: String(target), delivered: !suppressed })
        record('native.callback', {
          target: String(target),
          event,
          name: name?.toString(),
          delivered: !suppressed
        })
        if (!suppressed) callback?.(event, name)
      }
      const handle =
        typeof options === 'function' ? watch(target, wrapped) : watch(target, options ?? null, wrapped)
      record('native.captured', { target: String(target) })
      handle.once('close', () => record('native.closed', { target: String(target) }))
      return handle
    }) as typeof nodeFs.watch)
    syncBuiltinESMExports()
    const close = FSWatcher.prototype.close
    vi.spyOn(FSWatcher.prototype, 'close').mockImplementation(function (this: FSWatcher) {
      record('close.begin')
      const closing = { done: false, promise: close.call(this) }
      closes.push(closing)
      void closing.promise.then(() => {
        closing.done = true
        record('close.settled')
      })
      return closing.promise
    })
    explorer = new DirectoryExplorer(
      { rootPaths: [], visible: false, width: 240 },
      (event) => {
        events.push(event)
        record('app.publish', { event })
      },
      async () => undefined
    )
  })
  afterEach(async () => {
    await explorer.dispose()
    await Promise.all(closes.map((close) => close.promise))
    vi.restoreAllMocks()
    syncBuiltinESMExports()
    await fs.rm(dir, { recursive: true, force: true })
  })
  async function read(request: Parameters<DirectoryExplorer['read']>[0]) {
    record('app.read.begin', { request })
    const result = await explorer.read(request)
    record('app.read.result', { result })
    return result
  }

  for (const relativePath of ['', 'branch']) {
    it.each(['native', 'suppressed'] as const)(
      `${relativePath || 'root'} / %s: unavailable, actual close, retry и child links`,
      async (mode) => {
        try {
          suppressed = mode === 'suppressed'
          const root = path.join(dir, 'root')
          const target = relativePath ? path.join(root, relativePath) : root
          const moved = path.join(dir, 'old')
          await fs.mkdir(target, { recursive: true })
          await fs.writeFile(path.join(target, 'a.mmd'), 'base')
          await fs.symlink(path.join(target, 'a.mmd'), path.join(target, 'alias.mmd'))
          await fs.symlink(target, path.join(target, 'cycle'), 'dir')
          const alias = path.join(dir, 'root-alias')
          await fs.symlink(root, alias, 'dir')
          expect(await explorer.choose(alias)).toMatchObject({ ok: true, state: { roots: [{ path: root }] } })
          const request = { rootId: explorer.snapshot().roots[0]!.id, relativePath }
          explorer.setDisplayed(relativePath ? [{ ...request, relativePath: '' }, request] : [request])
          if (relativePath) expect(await read({ ...request, relativePath: '' })).toMatchObject({ ok: true })
          expect(await read(request)).toMatchObject({
            ok: true,
            entries: expect.arrayContaining([
              expect.objectContaining({ name: 'a.mmd', kind: 'file' }),
              expect.objectContaining({
                name: 'alias.mmd',
                kind: 'file',
                canonicalPath: path.join(target, 'a.mmd')
              }),
              expect.objectContaining({ name: 'cycle', kind: 'directory-link' })
            ])
          })
          delivery.raw.length = 0
          callbacks.length = 0
          record('mutation.rename.begin', { target, moved })
          await fs.rename(target, moved)
          record('mutation.rename.end')
          await fs.symlink(moved, target, 'dir')
          record('mutation.symlink.end')
          await vi.waitFor(() =>
            expect(events.some((event) => event.relativePath === relativePath)).toBe(true)
          )
          expect(await read(request)).toMatchObject({ ok: false, error: 'unavailable' })
          await vi.waitFor(() => expect(closes.length > 0 && closes.every((close) => close.done)).toBe(true))
          if (suppressed) {
            expect(callbacks.every((event) => !event.delivered)).toBe(true)
            expect(delivery.raw).toEqual([])
          }
          record('mutation.restore.begin')
          await fs.unlink(target)
          if (relativePath) await fs.mkdir(target)
          else await fs.rename(moved, target)
          record('mutation.restore.end')
          expect(await read(request)).toMatchObject({ ok: true })
          events.length = 0
          await fs.writeFile(path.join(target, 'followup.mmd'), 'after retry')
          record('mutation.followup.end')
          await vi.waitFor(() =>
            expect(events.some((event) => event.relativePath === relativePath)).toBe(true)
          )
          const result = await read(request)
          expect(result).toMatchObject({
            ok: true,
            entries: expect.arrayContaining([expect.objectContaining({ name: 'followup.mmd' })])
          })
          let disposed = false
          const closing = explorer.dispose().then(() => {
            disposed = true
          })
          await vi.waitFor(() => expect(disposed).toBe(true))
          await closing
        } catch (error) {
          record('assertion.failed', {
            error: String(error),
            stack: error instanceof Error ? error.stack : undefined
          })
          throw error
        } finally {
          // До afterEach cleanup, на success и failure; исходный assertion не заменяется.
          console.info(
            'TARGET_SYMLINK_TRACE',
            JSON.stringify({
              mode,
              relativePath,
              trace: delivery.trace,
              callbacks,
              raw: delivery.raw,
              rejected: delivery.rejected,
              closes: closes.map((close) => close.done)
            })
          )
        }
      }
    )
  }
})

it.skipIf(process.platform !== 'darwin').each(['guarded', 'unguarded'] as const)(
  'controlled native conversion / %s: actual close counterfactual',
  async (mode) => {
    const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mde-conversion-')))
    const child = spawn(
      process.execPath,
      [path.resolve('tests/helpers/directorySymlinkProbe.mjs'), mode, dir],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    )
    let stdout = '',
      stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    const completion = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve, reject) => {
        child.once('error', reject)
        child.once('close', (code, signal) => resolve({ code, signal }))
      }
    )
    onTestFinished(async () => {
      // Также сохраняем trace при timeout/failed assertion родителя.
      console.info('CONTROLLED_SYMLINK_TRACE', mode, stdout, stderr)
      if (child.exitCode === null && child.signalCode === null) child.kill()
      await completion
      await fs.rm(dir, { recursive: true, force: true })
    })
    const outcome = await completion
    const rows: Array<Record<string, unknown>> = stdout
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    const summary = rows.find((row) => row.kind === 'summary')
    expect(outcome.signal).toBeNull()
    expect(stderr).toBe('')
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'native.captured' }),
        expect.objectContaining({ kind: 'native.suppressed', source: 'controlled' }),
        expect.objectContaining({ kind: 'native.delivered', source: 'controlled', postConversion: true }),
        expect.objectContaining({ kind: 'chokidar.raw' }),
        expect.objectContaining({ kind: 'close.begin' })
      ])
    )
    if (mode === 'guarded') {
      expect(outcome.code).toBe(0)
      expect(summary).toMatchObject({
        stage: 'complete',
        closeSettled: true,
        tasks: [0],
        states: ['CLOSED'],
        openHandles: 0,
        error: null
      })
      expect(rows).toContainEqual(
        expect.objectContaining({ kind: 'guard.consulted', result: true, symlink: true })
      )
    } else {
      expect(outcome.code).toBe(1)
      expect(summary).toMatchObject({
        stage: 'actual close',
        closeSettled: false,
        nestedObserved: true,
        states: ['CLOSING'],
        error: 'Error: actual close: pending after 1000 ms'
      })
      expect(summary?.tasks).toEqual([expect.any(Number)])
      expect((summary?.tasks as number[])[0]).toBeGreaterThan(0)
      expect(rows).toContainEqual(expect.objectContaining({ kind: 'assertion.failed' }))
    }
  }
)
