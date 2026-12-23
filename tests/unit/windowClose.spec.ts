import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CLOSE_TIMEOUT_MS } from '@shared/constants'
import { DEFAULT_SETTINGS } from '@shared/settings'
import type { WindowDeps } from '../../src/main/window'

const h = vi.hoisted(() => ({ choice: vi.fn(), windows: [] as FakeWindow[] }))
class FakeWindow extends EventEmitter {
  destroyed = false
  webContents = Object.assign(new EventEmitter(), { send: vi.fn(), isCrashed: vi.fn(() => false) })
  constructor() {
    super()
    h.windows.push(this)
  }
  isDestroyed = () => this.destroyed
  setTitle = vi.fn()
  setDocumentEdited = vi.fn()
  loadURL = async () => {}
  destroy = () => {
    this.destroyed = true
    this.emit('closed')
  }
}
vi.mock('electron', () => ({
  BrowserWindow: class {
    constructor() {
      return new FakeWindow()
    }
  },
  dialog: { showMessageBoxSync: h.choice },
  screen: { getAllDisplays: () => [] }
}))
import { createMainWindow } from '../../src/main/window'

beforeEach(() => {
  vi.useFakeTimers()
  h.choice.mockReset()
  h.windows.length = 0
})
afterEach(() => {
  vi.useRealTimers()
})
const start = () =>
  createMainWindow({
    settings: { get: () => DEFAULT_SETTINGS },
    logger: { info: vi.fn(), error: vi.fn() },
    isDev: false
  } as unknown as WindowDeps)

it('fallback Wait ждёт тот же renderer request; repeated Quit не создаёт closeAll', async () => {
  const handle = start()
  h.choice.mockReturnValue(0)
  handle.requestClose()
  await vi.advanceTimersByTimeAsync(CLOSE_TIMEOUT_MS)
  expect(handle.isClosePending()).toBe(true)
  handle.requestClose()
  expect(h.windows[0]!.webContents.send).toHaveBeenCalledTimes(1)
  expect(h.windows[0]!.destroyed).toBe(false)
  handle.cancelClose()
  expect(vi.getTimerCount()).toBe(0)
  handle.requestClose()
  expect(h.windows[0]!.webContents.send).toHaveBeenCalledTimes(2)
  handle.markAllowClose()
  expect(vi.getTimerCount()).toBe(0)
})

it('fallback Discard уничтожает окно; destroyed очищает timer', async () => {
  const handle = start()
  h.choice.mockReturnValue(1)
  handle.requestClose()
  await vi.advanceTimersByTimeAsync(CLOSE_TIMEOUT_MS)
  expect(h.windows[0]!.destroyed).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
  const next = start()
  next.requestClose()
  h.windows[1]!.destroy()
  expect(vi.getTimerCount()).toBe(0)
})

it('ответ renderer во время native fallback не оставляет новый timer', async () => {
  const handle = start()
  h.choice.mockImplementationOnce(() => {
    handle.markAllowClose()
    h.windows[0]!.destroy()
    return 0
  })
  handle.requestClose()
  await vi.advanceTimersByTimeAsync(CLOSE_TIMEOUT_MS)
  expect(vi.getTimerCount()).toBe(0)
  expect(h.windows[0]!.webContents.send).toHaveBeenCalledTimes(1)
})

it('Quit до render-process-gone не ждёт ответа уже упавшего renderer', () => {
  const handle = start()
  const contents = h.windows[0]!.webContents
  contents.isCrashed.mockReturnValue(true)
  expect(handle.requestClose()).toBe(false)
  expect(contents.send).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})
