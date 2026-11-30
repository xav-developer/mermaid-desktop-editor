import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppContext } from '../../src/main/ipc/context'

const h = vi.hoisted(() => ({
  app: null as unknown as EventEmitter & { quit: () => void },
  handle: null as unknown as Record<string, unknown>,
  context: null as unknown as AppContext,
  settingsFlush: vi.fn(),
  loggerFlush: vi.fn(),
  requestClose: vi.fn(),
  load: vi.fn(),
  dispose: vi.fn(),
  renderDispose: vi.fn(),
  cancelExports: vi.fn(),
  createWindow: vi.fn(),
  prune: vi.fn()
}))

vi.mock('electron', () => ({
  get app() {
    return h.app
  },
  Menu: { setApplicationMenu: vi.fn() },
  session: { defaultSession: {} },
  dialog: { showErrorBox: vi.fn() }
}))
vi.mock('../../src/main/security', () => ({
  devServerUrl: vi.fn(),
  installGlobalGuards: vi.fn(),
  installSessionSecurity: vi.fn(),
  registerAppProtocol: vi.fn(),
  registerAppScheme: vi.fn()
}))
vi.mock('../../src/main/menu', () => ({ buildMenu: vi.fn() }))
vi.mock('../../src/main/window', () => ({ createMainWindow: () => h.createWindow() }))
vi.mock('../../src/main/ipc/trusted', () => ({ trustedIpc: () => ({ handle: vi.fn() }) }))
vi.mock('../../src/main/ipc/register', () => ({
  registerIpcHandlers: (ctx: AppContext) => {
    h.context = ctx
    return h.cancelExports
  }
}))
vi.mock('../../src/main/services/Logger', () => ({
  Logger: class {
    info = vi.fn()
    error = vi.fn()
    flush = h.loggerFlush
  }
}))
vi.mock('../../src/main/services/SettingsStore', () => ({
  SettingsStore: class {
    load = h.load
    flush = h.settingsFlush
    get() {
      return {
        ui: { language: 'ru' },
        recentFiles: [],
        explorer: { rootPaths: [], visible: false, width: 240 }
      }
    }
  }
}))
vi.mock('../../src/main/services/FileService', () => ({ FileService: class {} }))
vi.mock('../../src/main/services/FileWatcher', () => ({
  FileWatcher: class {
    dispose = h.dispose
  }
}))
vi.mock('../../src/main/services/RecoveryStore', () => ({
  RecoveryStore: class {
    prune = h.prune
  }
}))
vi.mock('../../src/main/services/DialogService', () => ({ DialogService: class {} }))
vi.mock('../../src/main/services/RenderHost', () => ({
  RenderHost: class {
    dispose = h.renderDispose
  }
}))

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

let exits: number, pending: boolean, destroyed: boolean
let settings: ReturnType<typeof deferred>, logger: ReturnType<typeof deferred>
let uncaught: NodeJS.UncaughtExceptionListener[], rejections: NodeJS.UnhandledRejectionListener[]
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!

beforeEach(() => {
  Object.defineProperty(process, 'platform', { ...platform, value: 'linux' })
  vi.resetModules()
  vi.clearAllMocks()
  uncaught = process.listeners('uncaughtException')
  rejections = process.listeners('unhandledRejection')
  exits = 0
  pending = false
  destroyed = false
  settings = deferred()
  logger = deferred()
  h.settingsFlush.mockReturnValue(settings.promise)
  h.loggerFlush.mockReturnValue(logger.promise)
  h.load.mockResolvedValue(undefined)
  h.dispose.mockResolvedValue(undefined)
  h.prune.mockResolvedValue(undefined)
  h.app = Object.assign(new EventEmitter(), {
    setName: vi.fn(),
    setPath: vi.fn(),
    getPath: () => '/profile',
    enableSandbox: vi.fn(),
    commandLine: { appendSwitch: vi.fn() },
    requestSingleInstanceLock: () => true,
    whenReady: async () => {},
    isPackaged: false,
    quit: () => {
      let prevented = false
      h.app.emit('before-quit', {
        preventDefault: () => {
          prevented = true
        }
      })
      if (!prevented) exits++
    }
  })
})

afterEach(() => {
  Object.defineProperty(process, 'platform', platform)
  for (const listener of process.listeners('uncaughtException'))
    if (!uncaught.includes(listener)) process.removeListener('uncaughtException', listener)
  for (const listener of process.listeners('unhandledRejection'))
    if (!rejections.includes(listener)) process.removeListener('unhandledRejection', listener)
})

describe.each(['sync', 'microtask', 'service'] as const)('Quit: window-all-closed %s', (mode) => {
  async function start(platformName = 'linux') {
    Object.defineProperty(process, 'platform', { ...platform, value: platformName })
    h.createWindow.mockImplementation(() => {
      destroyed = false
      const win = Object.assign(new EventEmitter(), {
        webContents: {},
        isDestroyed: () => destroyed,
        close: () => {
          destroyed = true
          win.emit('closed')
          const closed = () => h.app.emit('window-all-closed')
          if (mode === 'sync') closed()
          else if (mode === 'microtask') queueMicrotask(closed)
        }
      })
      h.requestClose.mockImplementation(() => {
        pending = true
        return true
      })
      h.handle = {
        win,
        requestClose: h.requestClose,
        isClosePending: () => pending,
        markAllowClose: () => {
          pending = false
        },
        cancelClose: () => {
          pending = false
        }
      }
      return h.handle
    })
    await import('../../src/main/index')
    await vi.waitFor(() => expect(h.app.listenerCount('before-quit')).toBe(1))
  }

  it('повторный Quit ждёт общий settings flush и logger flush', async () => {
    await start()
    h.app.quit()
    h.app.quit()
    expect(h.requestClose).toHaveBeenCalledTimes(1)
    expect(exits).toBe(0)
    expect(h.settingsFlush).not.toHaveBeenCalled()
    h.context.finishClose()
    await Promise.resolve()
    h.app.quit()
    await vi.waitFor(() => expect(h.settingsFlush).toHaveBeenCalledTimes(1))
    expect(h.loggerFlush).not.toHaveBeenCalled()
    expect(exits).toBe(0)
    settings.resolve()
    await vi.waitFor(() => expect(h.loggerFlush).toHaveBeenCalledTimes(1))
    h.app.quit()
    expect(exits).toBe(0)
    logger.resolve()
    await vi.waitFor(() => expect(exits).toBeGreaterThan(0))
    expect(h.settingsFlush).toHaveBeenCalledTimes(1)
  })

  it('отмена закрытия не запускает cleanup и разрешает следующий Quit', async () => {
    await start()
    h.app.quit()
    h.context.cancelClose()
    expect(h.settingsFlush).not.toHaveBeenCalled()
    expect(exits).toBe(0)
    h.app.quit()
    expect(h.requestClose).toHaveBeenCalledTimes(2)
    h.context.finishClose()
    expect(exits).toBe(0)
    settings.resolve()
    logger.resolve()
    await vi.waitFor(() => expect(exits).toBeGreaterThan(0))
    expect(h.settingsFlush).toHaveBeenCalledTimes(1)
  })

  it.each(['linux', 'win32'])(
    'крестик %s завершает приложение даже со служебным окном',
    async (platformName) => {
      await start(platformName)
      h.context.finishClose()
      await vi.waitFor(() => expect(h.settingsFlush).toHaveBeenCalledTimes(1))
      expect(exits).toBe(0)
      settings.resolve()
      logger.resolve()
      await vi.waitFor(() => expect(exits).toBe(1))
      expect(h.requestClose).not.toHaveBeenCalled()
    }
  )

  it('fallback closed ждёт начатую mutation и watcher, новые writes запрещены', async () => {
    await start()
    const owner = h.context.getWindow()!.webContents
    const finish = h.context.beginMutation(owner)
    const watcher = deferred()
    h.dispose.mockReturnValue(watcher.promise)
    h.context.getWindow()!.close()
    expect(h.context.canMutate(owner)).toBe(false)
    expect(() => h.context.beginMutation(owner)).toThrow()
    await Promise.resolve()
    expect(h.settingsFlush).not.toHaveBeenCalled()
    h.app.quit()
    finish()
    await vi.waitFor(() => expect(h.dispose).toHaveBeenCalled())
    expect(h.settingsFlush).not.toHaveBeenCalled()
    watcher.resolve()
    await vi.waitFor(() => expect(h.settingsFlush).toHaveBeenCalledTimes(1))
    settings.resolve()
    logger.resolve()
    await vi.waitFor(() => expect(exits).toBe(1))
  })

  it('macOS close/reopen сохраняет процесс; старый owner не получает admission; Quit закрывает', async () => {
    await start('darwin')
    const owner = h.context.getWindow()!.webContents
    h.context.finishClose()
    await vi.waitFor(() => expect(h.dispose).toHaveBeenCalled())
    expect(exits).toBe(0)
    expect(h.settingsFlush).not.toHaveBeenCalled()
    h.app.emit('activate')
    await vi.waitFor(() => expect(h.createWindow).toHaveBeenCalledTimes(2))
    expect(h.context.canMutate(owner)).toBe(false)
    expect(h.context.canMutate(h.context.getWindow()!.webContents)).toBe(true)
    h.app.quit()
    h.context.finishClose()
    h.app.emit('activate')
    settings.resolve()
    logger.resolve()
    await vi.waitFor(() => expect(exits).toBe(1))
    expect(h.createWindow).toHaveBeenCalledTimes(2)
  })

  it('macOS fallback очищает registry только после mutation и watcher drain, до reopen', async () => {
    await start('darwin')
    const owner = h.context.getWindow()!.webContents
    const record = h.context.registry.createRecord()
    h.context.registry.setDirty(record.docId, true)
    const finish = h.context.beginMutation(owner)
    const watcher = deferred()
    h.dispose.mockReturnValue(watcher.promise)
    h.context.getWindow()!.close()
    h.app.emit('activate')
    await Promise.resolve()
    expect(h.dispose).not.toHaveBeenCalled()
    expect(h.context.registry.get(record.docId)).toBe(record)
    finish()
    await vi.waitFor(() => expect(h.dispose).toHaveBeenCalledTimes(1))
    expect(h.context.registry.get(record.docId)).toBe(record)
    expect(h.createWindow).toHaveBeenCalledTimes(1)
    watcher.resolve()
    await vi.waitFor(() => expect(h.createWindow).toHaveBeenCalledTimes(2))
    expect(h.context.registry.all()).toEqual([])
    expect(h.context.canMutate(owner)).toBe(false)
    expect(() => h.context.beginMutation(owner)).toThrow('Window closed')
    expect(h.context.canMutate(h.context.getWindow()!.webContents)).toBe(true)
    expect(exits).toBe(0)
  })

  it('cleanup ошибки не пропускают остальные flush; handlers доступны до prune', async () => {
    h.prune.mockReturnValue(new Promise(() => {}))
    await start()
    h.dispose.mockRejectedValue(new Error('watcher failed'))
    h.settingsFlush.mockRejectedValue(new Error('settings failed'))
    h.context.finishClose()
    await vi.waitFor(() => expect(h.loggerFlush).toHaveBeenCalledTimes(1))
    expect(exits).toBe(0)
    logger.resolve()
    await vi.waitFor(() => expect(exits).toBe(1))
  })
})
