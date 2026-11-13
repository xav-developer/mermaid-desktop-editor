import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { MAX_SVG_BYTES, RENDER_TIMEOUT_MS } from '@shared/constants'
import { RENDER_IPC, type RenderOutcome, type RenderRequest } from '@shared/render'
import type { AppContext } from '../../src/main/ipc/context'

const ipc = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, raw: unknown) => Promise<RenderOutcome>>(),
  listeners: new Map<string, (event: unknown, raw: unknown) => void>(),
  windows: [] as FakeWindow[]
}))
class FakeWindow {
  webContents = Object.assign(new EventEmitter(), { mainFrame: {}, getOSProcessId: () => 0, send: vi.fn() })
  destroyed = false
  constructor(readonly options: unknown) {
    ipc.windows.push(this)
  }
  setMenu = vi.fn()
  isDestroyed() {
    return this.destroyed
  }
  destroy() {
    this.destroyed = true
  }
  loadURL = vi.fn(async () => undefined)
}
vi.mock('electron', () => ({
  BrowserWindow: class {
    constructor(options: unknown) {
      return new FakeWindow(options)
    }
  },
  ipcMain: {
    handle: (key: string, fn: never) => ipc.handlers.set(key, fn),
    on: (key: string, fn: never) => ipc.listeners.set(key, fn)
  },
  session: { fromPartition: vi.fn(() => ({ protocol: {} })) }
}))
vi.mock('../../src/main/security', () => ({
  devServerUrl: () => undefined,
  installSessionSecurity: vi.fn(),
  registerAppProtocol: vi.fn()
}))
import { RenderHost } from '../../src/main/services/RenderHost'
import { trustedIpc } from '../../src/main/ipc/trusted'

const ui = { mainFrame: {}, getOSProcessId: () => 0 }
const event = { sender: ui, senderFrame: ui.mainFrame }
const request = (kind: 'preview' | 'export') => ({
  kind,
  code: 'flowchart TD\n A-->B',
  theme: 'light',
  language: 'ru'
})
const ok = { kind: 'ok', svg: '<svg/>', width: 10, height: 20, ms: 1 } as const
let host: RenderHost
let privileged = vi.fn<(...args: unknown[]) => void>()
beforeEach(() => {
  vi.useFakeTimers()
  ipc.handlers.clear()
  ipc.listeners.clear()
  ipc.windows.length = 0
  const ctx = {
    getWindow: () => ({ webContents: ui }),
    canMutate: () => true,
    isDev: false,
    logger: {}
  } as unknown as AppContext
  host = new RenderHost(ctx)
  privileged = vi.fn()
  trustedIpc(ctx).handle('privileged-write', privileged)
})
afterEach(() => {
  host.dispose()
  vi.useRealTimers()
})
const run = (kind: 'preview' | 'export') => ipc.handlers.get(RENDER_IPC.run)!(event, request(kind))
async function active() {
  await Promise.resolve()
  await Promise.resolve()
  const win = ipc.windows.at(-1)!
  const job = win.webContents.send.mock.calls.at(-1)![1] as RenderRequest
  return { win, job }
}
function result(
  win: FakeWindow,
  id: number,
  outcome: unknown,
  sender = win.webContents,
  frame = win.webContents.mainFrame
) {
  ipc.listeners.get(RENDER_IPC.result)!({ sender, senderFrame: frame }, { id, outcome })
}

describe('RenderHost: IPC boundary и scheduling', () => {
  it('dispose завершает всю очередь без pump и допускает повторное использование на macOS', async () => {
    const jobs = [run('preview'), run('export'), run('export')]
    const { win } = await active()
    const count = ipc.windows.length
    host.dispose()
    expect(await Promise.all(jobs)).toEqual(jobs.map(() => ({ kind: 'empty' })))
    expect(ipc.windows).toHaveLength(count)
    expect(vi.getTimerCount()).toBe(0)
    expect(win.destroyed).toBe(true)
    const next = run('preview')
    const current = await active()
    result(current.win, current.job.id, ok)
    expect(await next).toEqual(ok)
  })
  it('host и UI subframe не вызывают privileged handler; forged render requests отклонены', async () => {
    const pending = run('preview'),
      { win } = await active()
    const hostEvent = { sender: win.webContents, senderFrame: win.webContents.mainFrame }
    expect(() => ipc.handlers.get('privileged-write')!(hostEvent, {})).toThrow('Untrusted IPC sender')
    expect(() =>
      ipc.handlers.get(RENDER_IPC.run)!({ sender: ui, senderFrame: {} }, request('export'))
    ).toThrow('Untrusted IPC sender')
    expect(() => ipc.handlers.get(RENDER_IPC.run)!(event, { ...request('export'), code: 42 })).toThrow(
      'Invalid render request'
    )
    expect(privileged).not.toHaveBeenCalled()
    expect(win.options).toMatchObject({
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false }
    })
    host.cancel('preview')
    expect(await pending).toEqual({ kind: 'empty' })
  })
  it('wrong sender/frame, stale job и malformed result не публикуются; valid result завершает ровно текущий job', async () => {
    const pending = run('export'),
      { win, job } = await active(),
      resolved = vi.fn()
    void pending.then(resolved)
    result(win, job.id, ok, Object.assign(new EventEmitter(), win.webContents))
    result(win, job.id, ok, win.webContents, {})
    result(win, job.id - 1, ok)
    result(win, job.id, { kind: 'unexpected' })
    result(win, job.id, { kind: 'error', message: 'x'.repeat(801) })
    await Promise.resolve()
    expect(resolved).not.toHaveBeenCalled()
    result(win, job.id, ok)
    expect(await pending).toEqual(ok)
    expect(resolved).toHaveBeenCalledTimes(1)
  })
  it.each([
    { ...ok, svg: 'x'.repeat(MAX_SVG_BYTES + 1) },
    { ...ok, width: Infinity }
  ])('oversize/invalid numeric result уничтожает host и не отравляет следующий job', async (outcome) => {
    const pending = run('export'),
      { win, job } = await active()
    result(win, job.id, outcome)
    expect(await pending).toMatchObject({ kind: 'error' })
    expect(win.destroyed).toBe(true)
    const next = run('export'),
      current = await active()
    result(win, current.job.id, ok)
    result(current.win, current.job.id, ok)
    expect(await next).toEqual(ok)
  })
  it('queue overflow возвращает error без потери принятых jobs; preview stream не вытесняет export', async () => {
    const first = run('export'),
      queued = Array.from({ length: 32 }, () => run('export'))
    expect(await run('export')).toMatchObject({ kind: 'error' })
    let latest = run('preview')
    for (let i = 0; i < 10; i++) {
      const old = latest
      latest = run('preview')
      expect(await old).toEqual({ kind: 'empty' })
    }
    let current = await active()
    result(current.win, current.job.id, ok)
    expect(await first).toEqual(ok)
    current = await active()
    expect(current.job.kind).toBe('preview')
    result(current.win, current.job.id, ok)
    expect(await latest).toEqual(ok)
    latest = run('preview')
    current = await active()
    expect(current.job.kind).toBe('export')
    result(current.win, current.job.id, ok)
    expect(await queued[0]).toEqual(ok)
    host.dispose()
    expect(await latest).toEqual({ kind: 'empty' })
    expect(await Promise.all(queued.slice(1))).toEqual(Array.from({ length: 31 }, () => ({ kind: 'empty' })))
  })
  it('Main deadline завершает зависший job, новый host продолжает работу', async () => {
    const pending = run('preview'),
      { win } = await active()
    await vi.advanceTimersByTimeAsync(RENDER_TIMEOUT_MS)
    expect(await pending).toEqual({ kind: 'timeout' })
    expect(win.destroyed).toBe(true)
    const next = run('export'),
      current = await active()
    result(current.win, current.job.id, ok)
    expect(await next).toEqual(ok)
  })
})
