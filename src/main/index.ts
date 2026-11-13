import path from 'node:path'
import { t, setLanguage } from '@shared/i18n'
import { app, Menu, session, dialog } from 'electron'
import { APP_NAME, SETTINGS_FILE, LOG_DIR, RECOVERY_DIR } from '@shared/constants'
import { EVENTS, IPC } from '@shared/ipc'
import { trustedIpc } from './ipc/trusted'
import { openArguments } from './openArguments'
import { buildMenu } from './menu'
import {
  devServerUrl,
  installGlobalGuards,
  installSessionSecurity,
  registerAppProtocol,
  registerAppScheme
} from './security'
import { createMainWindow, type MainWindowHandle } from './window'
import { registerIpcHandlers } from './ipc/register'
import { publishWatcherEvent } from './ipc/docHandlers'
import type { AppContext } from './ipc/context'
import { Logger } from './services/Logger'
import { SettingsStore } from './services/SettingsStore'
import { FileService } from './services/FileService'
import { DocumentRegistry } from './services/DocumentRegistry'
import { FileWatcher } from './services/FileWatcher'
import { RecoveryStore } from './services/RecoveryStore'
import { DialogService } from './services/DialogService'
import { RenderHost } from './services/RenderHost'
import { DirectoryExplorer } from './services/DirectoryExplorer'

app.setName(APP_NAME)
const pendingOpen = [openArguments(process.argv, process.cwd(), Boolean(process.defaultApp))]
let deliverOpen: (() => void) | undefined
app.on('open-file', (event, filePath) => {
  event.preventDefault()
  pendingOpen.push([filePath])
  deliverOpen?.()
})
app.on('second-instance', (_event, argv, cwd) => {
  pendingOpen.push(openArguments(argv, cwd, Boolean(process.defaultApp)))
  deliverOpen?.()
})

// Тестовый/переносимый профиль (E2E) — до чтения userData.
const userDataOverride = process.env['MDE_USER_DATA']
if (userDataOverride) app.setPath('userData', path.resolve(userDataOverride))

registerAppScheme()
app.enableSandbox()

// CI-раннеры Linux без user namespaces: только E2E, в релизе sandbox всегда включён.
if (process.env['MDE_E2E_NO_SANDBOX'] === '1') {
  app.commandLine.appendSwitch('no-sandbox')
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  void bootstrap()
}

async function bootstrap(): Promise<void> {
  await app.whenReady()

  const userData = app.getPath('userData')
  const logger = new Logger(path.join(userData, LOG_DIR))
  const settings = new SettingsStore(path.join(userData, SETTINGS_FILE), logger)
  try {
    await settings.load()
  } catch {
    setLanguage(settings.get().ui.language)
    dialog.showErrorBox(t('settings'), t('settingsMigrationFailed'))
  }
  setLanguage(settings.get().ui.language)

  const files = new FileService()
  const registry = new DocumentRegistry()
  const recovery = new RecoveryStore(path.join(userData, RECOVERY_DIR), logger)
  const dialogs = new DialogService(logger)
  const devUrl = devServerUrl()
  const isDev = !app.isPackaged

  let windowHandle: MainWindowHandle | null = null
  let explorer: DirectoryExplorer | null = null
  let untitledSeq = 0
  let quitPending = false
  let cleanedUp = false
  let cleanupPromise: Promise<void> | undefined
  let rendererReady = false
  let closingWindow = false
  let windowDrain: Promise<void> = Promise.resolve()
  const mutations = new Set<Promise<void>>()

  const drainMutations = async (): Promise<void> => {
    await Promise.all(mutations)
  }
  const attempt = async (name: string, operation: () => void | Promise<void>): Promise<void> => {
    try {
      await operation()
    } catch (error) {
      logger.error(`app.cleanup.${name}`, { message: String(error).slice(0, 200) })
    }
  }

  const cleanup = (): Promise<void> => {
    // Promise присваивается до side effects, способных вызвать before-quit повторно.
    cleanupPromise ??= Promise.resolve().then(async () => {
      logger.info('app.quit')
      cancelExports?.()
      await attempt('render', () => renderHost.dispose())
      await attempt('mutations', drainMutations)
      await attempt('window', () => windowDrain)
      await attempt('watcher', () => watcher.dispose())
      await attempt('settings', () => settings.flush())
      await attempt('logger', () => logger.flush())
      cleanedUp = true
      app.quit()
    })
    return cleanupPromise
  }

  const finishClose = (): void => {
    if (closingWindow || cleanupPromise) return
    closingWindow = true
    void explorer?.dispose()
    const win = getWindow()
    windowHandle?.markAllowClose()
    if (win && !win.isDestroyed()) win.close()
    if (quitPending || process.platform !== 'darwin') void cleanup()
  }

  const cancelClose = (): void => {
    if (closingWindow || cleanupPromise) return
    quitPending = false
    windowHandle?.cancelClose()
  }

  const getWindow = (): Electron.BrowserWindow | null => {
    if (windowHandle && !windowHandle.win.isDestroyed()) return windowHandle.win
    return null
  }

  const send = (channel: string, payload?: unknown): void => {
    const win = getWindow()
    if (!win) return
    win.webContents.send(channel, payload)
  }

  const watcher = new FileWatcher(files, logger, (docId, event) => {
    // Не await: Save может ждать очередь чтения watcher внутри registry.operations.
    void registry.operations
      .run(docId, () => publishWatcherEvent(ctx, docId, event))
      .catch(() => send(EVENTS.fileWatchError, { docId, message: t('watchFailed') }))
  })

  const ctx: AppContext = {
    getExplorer: () => explorer,
    logger,
    settings,
    files,
    registry,
    watcher,
    recovery,
    dialogs,
    isDev,
    getWindow,
    canMutate: (owner) =>
      Boolean(owner && !closingWindow && !cleanupPromise && getWindow()?.webContents === owner),
    beginMutation: (owner) => {
      if (!ctx.canMutate(owner)) throw new Error('Window closed')
      let finish!: () => void
      const pending = new Promise<void>((resolve) => {
        finish = resolve
      })
      mutations.add(pending)
      return () => {
        mutations.delete(pending)
        finish()
      }
    },
    send,
    setDirtyCount: (count) => {
      windowHandle?.setDirtyCount(count)
    },
    allowClose: () => windowHandle?.markAllowClose(),
    cancelClose,
    finishClose,
    rebuildMenu: () => rebuild(),
    nextUntitledName: () => {
      untitledSeq += 1
      return `${t('untitled')}-${untitledSeq}`
    }
  }

  const rebuild = (): void => {
    setLanguage(settings.get().ui.language)
    Menu.setApplicationMenu(
      buildMenu({
        getWindow,
        getRecentFiles: () => settings.get().recentFiles,
        getUi: () => settings.get().ui,
        isDev
      })
    )
  }

  registerAppProtocol(path.join(__dirname, '../renderer'), isDev)
  installSessionSecurity(session.defaultSession, { isDev, devServerUrl: devUrl, logger })
  installGlobalGuards({ isDev, devServerUrl: devUrl, logger })
  const cancelExports = registerIpcHandlers(ctx)
  const renderHost = new RenderHost(ctx)
  deliverOpen = () => {
    const win = getWindow()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
    if (rendererReady)
      for (const batch of pendingOpen.splice(0)) {
        if (batch.length) send(EVENTS.openPaths, batch)
      }
  }
  trustedIpc(ctx).handle(IPC.appReady, () => {
    rendererReady = true
    deliverOpen?.()
  })

  const openWindow = (): void => {
    closingWindow = false
    windowHandle = createMainWindow({ settings, logger, isDev, devServerUrl: devUrl })
    const owner = windowHandle.win.webContents
    const windowExplorer = new DirectoryExplorer(
      settings.get().explorer,
      (event) => {
        if (ctx.canMutate(owner)) send(EVENTS.explorerChanged, event)
      },
      (patch) => (ctx.canMutate(owner) ? settings.update({ explorer: patch }) : Promise.resolve())
    )
    explorer = windowExplorer
    windowHandle.win.on('closed', () => {
      closingWindow = true
      rendererReady = false
      cancelExports?.()
      const explorerDrain = windowExplorer.dispose()
      windowDrain = Promise.all([
        attempt('explorer', () => explorerDrain),
        attempt('render', () => renderHost.dispose()),
        drainMutations()
      ]).then(async () => {
        await attempt('watcher', () => watcher.dispose())
        // Fallback обходит doc.close: новые records получат новые watchers; recovery сохраняем.
        for (const record of registry.all()) registry.remove(record.docId)
      })
      if (quitPending || process.platform !== 'darwin') void cleanup()
    })
  }
  openWindow()
  rebuild()

  app.on('second-instance', () => {
    const win = getWindow()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })

  app.on('activate', async () => {
    if (getWindow() || quitPending || cleanupPromise) return
    await windowDrain
    if (getWindow() || quitPending || cleanupPromise) return
    rendererReady = false
    openWindow()
    rebuild()
  })

  app.on('before-quit', (event) => {
    if (cleanedUp) return
    event.preventDefault()
    // Повторный Quit не должен обходить незавершённую запись настроек.
    if (cleanupPromise) return
    if (getWindow()) {
      if (quitPending && windowHandle?.isClosePending()) return
      quitPending = true
      const requested = windowHandle?.requestClose() ?? false
      if (!requested) {
        quitPending = false
        void cleanup()
        return
      }
      return
    }
    void cleanup()
  })

  process.on('uncaughtException', (error) => {
    logger.error('main.uncaught', { message: error.message.slice(0, 200) })
  })
  process.on('unhandledRejection', (reason) => {
    logger.error('main.unhandled_rejection', { message: String(reason).slice(0, 200) })
  })
  await recovery.prune(7).catch(() => undefined)
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
