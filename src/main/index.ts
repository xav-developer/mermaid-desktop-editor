import path from 'node:path'
import { t, setLanguage } from '@shared/i18n'
import { app, Menu, session, dialog } from 'electron'
import { APP_NAME, SETTINGS_FILE, LOG_DIR, RECOVERY_DIR } from '@shared/constants'
import { EVENTS, IPC, type FileChangedEvent } from '@shared/ipc'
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
import { rebindDocument } from './ipc/docHandlers'
import type { AppContext } from './ipc/context'
import { Logger } from './services/Logger'
import { SettingsStore } from './services/SettingsStore'
import { FileService } from './services/FileService'
import { DocumentRegistry } from './services/DocumentRegistry'
import { FileWatcher } from './services/FileWatcher'
import { RecoveryStore } from './services/RecoveryStore'
import { DialogService } from './services/DialogService'
import { RenderHost } from './services/RenderHost'

app.setName(APP_NAME)
const pendingOpen = openArguments(process.argv, process.cwd(), Boolean(process.defaultApp))
let deliverOpen: (() => void) | undefined
app.on('open-file', (event, filePath) => {
  event.preventDefault()
  pendingOpen.push(filePath)
  deliverOpen?.()
})
app.on('second-instance', (_event, argv, cwd) => {
  pendingOpen.push(...openArguments(argv, cwd, Boolean(process.defaultApp)))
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
  let untitledSeq = 0
  let quitPending = false
  let cleanedUp = false
  let rendererReady = false

  const cleanup = async (): Promise<void> => {
    if (cleanedUp) return
    cleanedUp = true
    logger.info('app.quit')
    watcher.dispose()
    renderHost.dispose()
    await settings.flush().catch(() => undefined)
    await logger.flush().catch(() => undefined)
  }

  const finishClose = (): void => {
    const win = getWindow()
    windowHandle?.markAllowClose()
    if (win && !win.isDestroyed()) win.close()
    if (quitPending) {
      quitPending = false
      void cleanup().finally(() => {
        app.quit()
      })
    }
  }

  const cancelClose = (): void => {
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
    const record = registry.get(docId)
    if (!record) return
    if (event.type === 'renamed') {
      void registry.operations
        .run(docId, async () => {
          const current = registry.get(docId)
          if (!current || current.path !== event.oldPath || (await files.stat(event.oldPath)).exists) return
          const oldPath = current.displayPath ?? event.oldPath
          const displayTarget = path.join(path.dirname(oldPath), path.basename(event.file.realPath))
          const disk = await rebindDocument(ctx, docId, displayTarget, event.file.identity)
          if (disk) send(EVENTS.fileRebound, { docId, oldPath, disk })
          else send(EVENTS.fileMissing, { docId, reason: 'renamed' })
        })
        .catch(() => send(EVENTS.fileMissing, { docId, reason: 'renamed' }))
      return
    }
    if (event.type === 'changed') {
      record.hash = event.file.hash
      record.mtimeMs = event.file.mtimeMs
      record.size = event.file.size
      const payload: FileChangedEvent = {
        docId,
        path: record.displayPath ?? undefined,
        format: event.file.format,
        content: event.file.content,
        mtimeMs: event.file.mtimeMs,
        size: event.file.size,
        hash: event.file.hash,
        eol: event.file.eol,
        bom: event.file.bom
      }
      send(EVENTS.fileChanged, payload)
      return
    }
    if (event.type === 'appeared') {
      record.hash = event.file.hash
      record.mtimeMs = event.file.mtimeMs
      record.size = event.file.size
      send(EVENTS.fileAppeared, {
        docId,
        content: event.file.content,
        mtimeMs: event.file.mtimeMs,
        size: event.file.size,
        hash: event.file.hash,
        eol: event.file.eol,
        bom: event.file.bom,
        exists: true,
        path: record.displayPath ?? '',
        readOnly: event.file.readOnly
      })
      return
    }
    if (event.type === 'missing') {
      send(EVENTS.fileMissing, { docId, path: record.displayPath ?? undefined, reason: event.reason })
      return
    }
    send(EVENTS.fileWatchError, { docId, message: event.message })
  })

  const ctx: AppContext = {
    logger,
    settings,
    files,
    registry,
    watcher,
    recovery,
    dialogs,
    isDev,
    getWindow,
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
  registerIpcHandlers(ctx)
  const renderHost = new RenderHost(ctx)
  deliverOpen = () => {
    const win = getWindow()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
    if (rendererReady && pendingOpen.length) send(EVENTS.openPaths, pendingOpen.splice(0))
  }
  trustedIpc(ctx).handle(IPC.appReady, () => {
    rendererReady = true
    deliverOpen?.()
  })

  windowHandle = createMainWindow({ settings, logger, isDev, devServerUrl: devUrl })
  windowHandle.win.on('closed', () => {
    rendererReady = false
    renderHost.dispose()
  })
  rebuild()

  await recovery.prune(7).catch(() => undefined)

  app.on('second-instance', () => {
    const win = getWindow()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })

  app.on('activate', () => {
    if (getWindow()) return
    rendererReady = false
    windowHandle = createMainWindow({ settings, logger, isDev, devServerUrl: devUrl })
    windowHandle.win.on('closed', () => {
      rendererReady = false
      renderHost.dispose()
    })
    rebuild()
  })

  app.on('before-quit', (event) => {
    if (cleanedUp) return
    if (getWindow()) {
      event.preventDefault()
      if (quitPending && windowHandle?.isClosePending()) return
      quitPending = true
      const requested = windowHandle?.requestClose() ?? false
      if (!requested) {
        quitPending = false
        void cleanup().finally(() => app.quit())
        return
      }
      return
    }
    event.preventDefault()
    void cleanup().finally(() => app.quit())
  })

  process.on('uncaughtException', (error) => {
    logger.error('main.uncaught', { message: error.message.slice(0, 200) })
  })
  process.on('unhandledRejection', (reason) => {
    logger.error('main.unhandled_rejection', { message: String(reason).slice(0, 200) })
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
