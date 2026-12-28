import path from 'node:path'
import { t, setLanguage } from '@shared/i18n'
import { app, Menu, session, dialog, shell } from 'electron'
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

  const files = new FileService(logger)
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
  let windowDrain: Promise<void> | undefined
  let lastRendererCrash = -Infinity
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
      await attempt('window', drainWindow)
      await attempt('settings', () => settings.flush())
      await attempt('logger', () => logger.flush())
      cleanedUp = true
      app.quit()
    })
    return cleanupPromise
  }

  const finishClose = (): void => {
    if (closingWindow || cleanupPromise) return
    void drainWindow()
    const win = windowHandle?.win
    windowHandle?.markAllowClose()
    if (win && !win.isDestroyed()) win.close()
    if (quitPending || process.platform !== 'darwin') void cleanup()
  }

  const cancelClose = (): void => {
    if (closingWindow || cleanupPromise) return
    quitPending = false
    windowHandle?.cancelClose()
    if (pendingOpen.length) deliverOpen?.()
  }

  const getWindow = (): Electron.BrowserWindow | null => {
    if (!closingWindow && windowHandle && !windowHandle.win.isDestroyed()) return windowHandle.win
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
    canMutate: (owner) => Boolean(owner && !cleanupPromise && getWindow()?.webContents === owner),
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
    if (!win || win.webContents.isCrashed()) return
    if (quitPending || cleanupPromise || windowHandle?.isClosePending()) return
    if (win.isMinimized()) win.restore()
    win.focus()
    while (rendererReady && pendingOpen.length) {
      const batch = pendingOpen[0]!
      try {
        if (batch.length) win.webContents.send(EVENTS.openPaths, batch)
      } catch {
        logger.error('window.open_paths_failed')
        return
      }
      pendingOpen.shift()
    }
  }
  trustedIpc(ctx).handle(IPC.appReady, () => {
    rendererReady = true
    deliverOpen?.()
  })

  const drainWindow = (): Promise<void> => {
    if (windowDrain) return windowDrain
    closingWindow = true
    rendererReady = false
    windowDrain = Promise.all([
      attempt('exports', cancelExports),
      attempt('explorer', () => explorer?.dispose()),
      attempt('render', () => renderHost.dispose()),
      drainMutations()
    ]).then(async () => {
      await attempt('watcher', () => watcher.dispose())
      // Fallback и сбой обходят doc.close: новые records получат новые watchers; recovery сохраняем.
      for (const record of registry.all()) registry.remove(record.docId)
    })
    return windowDrain
  }

  const recoverWindow = async (handle: MainWindowHandle): Promise<void> => {
    const now = Date.now()
    const repeated = now - lastRendererCrash <= 5 * 60_000
    lastRendererCrash = now
    const canRestart = () =>
      windowHandle === handle && !handle.win.isDestroyed() && !quitPending && !cleanupPromise
    handle.markAllowClose()
    await drainWindow()
    if (!canRestart()) return
    if (repeated) {
      const { response } = await dialog.showMessageBox(handle.win, {
        type: 'warning',
        message: t('rendererCrashedAgain'),
        detail: t('rendererRecoveryDetail'),
        buttons: [t('restartWindow'), t('openLogAndRestart'), t('quit')],
        defaultId: 0,
        cancelId: 2
      })
      if (!canRestart()) return
      if (response !== 0 && response !== 1) {
        app.quit()
        return
      }
      if (response === 1) {
        await logger.flush()
        if (!canRestart()) return
        void shell.openPath(path.join(userData, LOG_DIR, 'main.log')).then(
          (error) => {
            if (error) logger.error('window.open_log_failed')
          },
          () => logger.error('window.open_log_failed')
        )
      }
    }
    // reload() сохранил бы WebContents и вернул права отложенным операциям старого владельца.
    // До создания замены оставляем окно живым, чтобы не вызвать window-all-closed.
    openWindow()
    handle.win.destroy()
  }

  const openWindow = (): void => {
    const handle = createMainWindow({ settings, logger, isDev, devServerUrl: devUrl })
    windowHandle = handle
    closingWindow = false
    windowDrain = undefined
    rendererReady = false
    const owner = handle.win.webContents
    explorer = new DirectoryExplorer(
      settings.get().explorer,
      (event) => {
        if (ctx.canMutate(owner)) send(EVENTS.explorerChanged, event)
      },
      (patch) => (ctx.canMutate(owner) ? settings.update({ explorer: patch }) : Promise.resolve())
    )
    owner.on('render-process-gone', (_event, details) => {
      if (windowHandle !== handle || closingWindow || details.reason === 'clean-exit') return
      rendererReady = false
      logger.error('renderer.gone', { reason: details.reason, exitCode: details.exitCode })
      if (quitPending || handle.isClosePending()) {
        finishClose()
        return
      }
      void recoverWindow(handle).catch(() => {
        logger.error('window.recovery_failed')
        if (windowHandle === handle) app.quit()
      })
    })
    handle.win.once('closed', () => {
      if (windowHandle !== handle) return
      windowHandle = null
      void drainWindow()
      if (quitPending || process.platform !== 'darwin') void cleanup()
    })
  }
  openWindow()
  rebuild()

  app.on('activate', async () => {
    if (windowHandle || quitPending || cleanupPromise) return
    await windowDrain
    if (windowHandle || quitPending || cleanupPromise) return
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
      if (!requested) finishClose()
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
