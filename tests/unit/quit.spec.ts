import { EventEmitter } from 'node:events'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppContext } from '../../src/main/ipc/context'
import { EVENTS, IPC } from '@shared/ipc'

const h = vi.hoisted(() => ({
  app: null as unknown as EventEmitter & { quit: () => void },
  ipcHandle: vi.fn(),
  prompt: vi.fn(),
  openLog: vi.fn(),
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
  dialog: { showErrorBox: vi.fn(), showMessageBox: h.prompt },
  shell: { openPath: h.openLog },
  ipcMain: { handle: h.ipcHandle }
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

let exits: number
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
  settings = deferred()
  logger = deferred()
  h.settingsFlush.mockReturnValue(settings.promise)
  h.loggerFlush.mockReturnValue(logger.promise)
  h.load.mockResolvedValue(undefined)
  h.dispose.mockResolvedValue(undefined)
  h.prune.mockResolvedValue(undefined)
  h.openLog.mockResolvedValue('')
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

async function bootstrap(mode: 'sync' | 'microtask' | 'service', platformName = 'linux') {
  Object.defineProperty(process, 'platform', { ...platform, value: platformName })
  h.createWindow.mockImplementation(() => {
    let destroyed = false
    let pending = false
    const win = Object.assign(new EventEmitter(), {
      webContents: Object.assign(new EventEmitter(), {
        mainFrame: {},
        send: vi.fn(),
        isCrashed: () => false
      }),
      isMinimized: () => false,
      focus: vi.fn(),
      isDestroyed: () => destroyed,
      destroy: () => {
        destroyed = true
        win.emit('closed')
      },
      close: () => {
        win.destroy()
        const closed = () => h.app.emit('window-all-closed')
        if (mode === 'sync') closed()
        else if (mode === 'microtask') queueMicrotask(closed)
      }
    })
    h.requestClose.mockImplementation(() => {
      pending = true
      return true
    })
    return {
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
  })
  await import('../../src/main/index')
  await vi.waitFor(() => expect(h.app.listenerCount('before-quit')).toBe(1))
}

describe.each(['sync', 'microtask', 'service'] as const)('Quit: window-all-closed %s', (mode) => {
  const start = (platformName?: string) => bootstrap(mode, platformName)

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

function crash(owner = h.context.getWindow()!.webContents) {
  owner.emit('render-process-gone', {}, { reason: 'killed', exitCode: 1 })
}

function ready(sender: Electron.WebContents) {
  const [, handler] = h.ipcHandle.mock.calls.find(([channel]) => channel === IPC.appReady)!
  handler({ sender, senderFrame: sender.mainFrame })
}

describe('восстановление главного renderer', () => {
  it('отзывает владельца до drain, сохраняет порядок открытия до нового ready и не дублирует подписки', async () => {
    await bootstrap('sync')
    const first = h.context.getWindow()!
    const owner = first.webContents
    ready(owner)
    vi.mocked(owner.send).mockClear()
    const record = h.context.registry.createRecord()
    const finish = h.context.beginMutation(owner)
    const watcher = deferred()
    h.dispose.mockReturnValue(watcher.promise)
    crash(owner)
    crash(owner)
    h.app.emit('activate')
    h.app.emit('open-file', { preventDefault: vi.fn() }, '/a.mmd')
    expect(h.context.canMutate(owner)).toBe(false)
    expect(() => h.context.beginMutation(owner)).toThrow('Window closed')
    expect(() => ready(owner)).toThrow('Untrusted IPC sender')
    expect(owner.send).not.toHaveBeenCalled()
    expect(h.cancelExports).toHaveBeenCalledTimes(1)
    expect(h.renderDispose).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    expect(h.dispose).not.toHaveBeenCalled()
    finish()
    await vi.waitFor(() => expect(h.dispose).toHaveBeenCalledTimes(1))
    expect(h.context.registry.get(record.docId)).toBe(record)
    expect(h.createWindow).toHaveBeenCalledTimes(1)
    watcher.resolve()
    await vi.waitFor(() => expect(h.createWindow).toHaveBeenCalledTimes(2))
    const next = h.context.getWindow()!.webContents
    expect(first.isDestroyed()).toBe(true)
    expect(h.context.registry.all()).toEqual([])
    expect(h.context.canMutate(owner)).toBe(false)
    expect(h.context.canMutate(next)).toBe(true)
    expect(() => ready(owner)).toThrow('Untrusted IPC sender')
    h.app.emit('second-instance', {}, ['editor', 'b.mmd'], '/work')
    expect(next.send).not.toHaveBeenCalled()
    ready(next)
    ready(next)
    expect(vi.mocked(next.send).mock.calls).toEqual([
      [EVENTS.openPaths, ['/a.mmd']],
      [EVENTS.openPaths, [path.resolve('/work', 'b.mmd')]]
    ])
    expect(h.ipcHandle).toHaveBeenCalledTimes(1)
    expect(h.app.listenerCount('open-file')).toBe(1)
    expect(h.app.listenerCount('second-instance')).toBe(1)
    expect(h.prompt).not.toHaveBeenCalled()
  })

  it('после отмены Quit не теряет хвост очереди при ошибке отправки перед сбоем', async () => {
    await bootstrap('sync')
    const owner = h.context.getWindow()!.webContents
    ready(owner)
    const send = vi.mocked(owner.send)
    send.mockClear()
    h.app.quit()
    for (const file of ['/a.mmd', '/b.mmd', '/c.mmd']) {
      h.app.emit('open-file', { preventDefault: vi.fn() }, file)
    }
    expect(send).not.toHaveBeenCalled()
    send
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        throw new Error('renderer gone')
      })
    h.context.cancelClose()
    expect(send.mock.calls).toEqual([
      [EVENTS.openPaths, ['/a.mmd']],
      [EVENTS.openPaths, ['/b.mmd']]
    ])
    crash(owner)
    await vi.waitFor(() => expect(h.createWindow).toHaveBeenCalledTimes(2))
    const next = h.context.getWindow()!.webContents
    ready(next)
    expect(vi.mocked(next.send).mock.calls).toEqual([
      [EVENTS.openPaths, ['/b.mmd']],
      [EVENTS.openPaths, ['/c.mmd']]
    ])
  })

  it('повторное падение требует решения, открытие лога ждёт flush; следующий отказ завершает приложение', async () => {
    await bootstrap('sync')
    crash()
    await vi.waitFor(() => expect(h.createWindow).toHaveBeenCalledTimes(2))
    h.prompt.mockResolvedValueOnce({ response: 1 }).mockResolvedValueOnce({ response: 2 })
    crash()
    await vi.waitFor(() => expect(h.loggerFlush).toHaveBeenCalledTimes(1))
    expect(h.prompt.mock.calls[0]![1].buttons[1]).toContain('Открыть лог')
    expect(h.openLog).not.toHaveBeenCalled()
    expect(h.createWindow).toHaveBeenCalledTimes(2)
    logger.resolve()
    await vi.waitFor(() => expect(h.createWindow).toHaveBeenCalledTimes(3))
    expect(h.openLog).toHaveBeenCalledWith(path.join('/profile', 'logs', 'main.log'))
    settings.resolve()
    crash()
    await vi.waitFor(() => expect(exits).toBe(1))
    expect(h.prompt).toHaveBeenCalledTimes(2)
    expect(h.createWindow).toHaveBeenCalledTimes(3)
  })

  it('после пяти минут без сбоев снова разрешён автоматический запуск', async () => {
    await bootstrap('sync')
    const clock = vi.spyOn(Date, 'now')
    try {
      const now = Date.now()
      clock.mockReturnValue(now)
      crash()
      await vi.waitFor(() => expect(h.createWindow).toHaveBeenCalledTimes(2))
      clock.mockReturnValue(now + 300_001)
      crash()
      await vi.waitFor(() => expect(h.createWindow).toHaveBeenCalledTimes(3))
      expect(h.prompt).not.toHaveBeenCalled()
    } finally {
      clock.mockRestore()
    }
  })

  it.each(['до сбоя', 'во время drain', 'во время диалога'])('Quit %s исключает перезапуск', async (when) => {
    await bootstrap('sync', 'darwin')
    const answer = deferred()
    if (when === 'во время диалога') {
      crash()
      await vi.waitFor(() => expect(h.createWindow).toHaveBeenCalledTimes(2))
      h.prompt.mockReturnValueOnce(answer.promise.then(() => ({ response: 0 })))
    }
    const finish = h.context.beginMutation(h.context.getWindow()!.webContents)
    if (when === 'до сбоя') h.app.quit()
    crash()
    if (when === 'во время диалога') {
      finish()
      await vi.waitFor(() => expect(h.prompt).toHaveBeenCalledTimes(1))
    }
    h.app.quit()
    h.app.emit('activate')
    if (when !== 'во время диалога') {
      expect(h.settingsFlush).not.toHaveBeenCalled()
      finish()
    }
    answer.resolve()
    settings.resolve()
    logger.resolve()
    await vi.waitFor(() => expect(exits).toBe(1))
    expect(h.createWindow).toHaveBeenCalledTimes(when === 'во время диалога' ? 2 : 1)
    expect(h.requestClose).toHaveBeenCalledTimes(when === 'до сбоя' ? 1 : 0)
  })
})
