import path from 'node:path'
import { t } from '@shared/i18n'
import { BrowserWindow, dialog, screen } from 'electron'
import { APP_NAME, APP_ORIGIN, CLOSE_TIMEOUT_MS } from '@shared/constants'
import { EVENTS } from '@shared/ipc'
import type { Logger } from './services/Logger'
import type { SettingsStore } from './services/SettingsStore'

export interface WindowDeps {
  settings: SettingsStore
  logger: Logger
  isDev: boolean
  devServerUrl: string | undefined
}

export interface MainWindowHandle {
  win: BrowserWindow
  setDirtyCount: (count: number) => void
  markAllowClose: () => void
  cancelClose: () => void
  requestClose: () => boolean
  isClosePending: () => boolean
}

function isVisibleOnSomeDisplay(bounds: Electron.Rectangle): boolean {
  return screen.getAllDisplays().some((display) => {
    const area = display.workArea
    const overlapX = Math.max(
      0,
      Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x)
    )
    const overlapY = Math.max(
      0,
      Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y)
    )
    return overlapX > 80 && overlapY > 80
  })
}

export function createMainWindow(deps: WindowDeps): MainWindowHandle {
  const { settings, logger, isDev, devServerUrl } = deps
  const saved = settings.get().window

  const bounds: Electron.Rectangle = {
    x: saved.x ?? 0,
    y: saved.y ?? 0,
    width: saved.width,
    height: saved.height
  }
  const useSavedPosition = saved.x !== undefined && saved.y !== undefined && isVisibleOnSomeDisplay(bounds)

  const win = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    ...(useSavedPosition ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: 720,
    minHeight: 480,
    show: false,
    backgroundColor: '#ffffff',
    title: APP_NAME,
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      spellcheck: false,
      devTools: isDev
    }
  })

  if (saved.maximized) win.maximize()
  win.setTitle(APP_NAME)

  if (process.platform === 'linux') {
    win.webContents.on('before-input-event', (event, input) => {
      // Bare Alt активирует меню Electron после отпускания и перехватывает ввод.
      // XKB меняет раскладку раньше; остальные клавиши Alt-команд не подавляются.
      if (input.key === 'Alt') event.preventDefault()
    })
  }

  let allowClose = false
  let closePending = false
  let closeTimer: NodeJS.Timeout | null = null

  const requestClose = (): boolean => {
    if (win.isDestroyed()) return false
    if (closePending) return true
    closePending = true
    win.webContents.send(EVENTS.requestClose)
    armCloseTimer()
    return true
  }

  const armCloseTimer = (): void => {
    closeTimer = setTimeout(() => {
      closeTimer = null
      if (win.isDestroyed()) return
      const choice = dialog.showMessageBoxSync(win, {
        type: 'warning',
        buttons: [t('wait'), t('closeWithoutSave')],
        defaultId: 0,
        cancelId: 0,
        title: t('unresponsive'),
        message: t('noCloseReply'),
        detail: t('recoveryWarning')
      })
      if (win.isDestroyed() || !closePending) return
      if (choice === 1) {
        allowClose = true
        win.destroy()
      } else {
        // Продолжаем ждать тот же closeAll, не запускаем второй запрос.
        armCloseTimer()
      }
    }, CLOSE_TIMEOUT_MS)
    closeTimer.unref?.()
  }

  win.once('closed', () => {
    if (closeTimer) clearTimeout(closeTimer)
    closeTimer = null
  })

  const handle: MainWindowHandle = {
    win,
    setDirtyCount: (count: number) => {
      win.setDocumentEdited(count > 0)
    },
    markAllowClose: () => {
      allowClose = true
      if (closeTimer) {
        clearTimeout(closeTimer)
        closeTimer = null
      }
      closePending = false
    },
    cancelClose: () => {
      closePending = false
      if (closeTimer) {
        clearTimeout(closeTimer)
        closeTimer = null
      }
    },
    requestClose,
    isClosePending: () => closePending
  }

  win.on('close', (event) => {
    if (allowClose) {
      void persistBounds()
      return
    }
    if (requestClose()) {
      event.preventDefault()
      return
    }
    allowClose = true
    void persistBounds()
  })

  const persistBounds = async (): Promise<void> => {
    if (win.isDestroyed()) return
    const isMaximized = win.isMaximized()
    const current = win.getNormalBounds()
    await settings.update({
      window: {
        x: current.x,
        y: current.y,
        width: current.width,
        height: current.height,
        maximized: isMaximized
      }
    })
  }

  win.once('ready-to-show', () => {
    win.show()
    logger.info('window.ready')
  })

  win.webContents.on('render-process-gone', (_event, details) => {
    logger.error('renderer.gone', { reason: details.reason, exitCode: details.exitCode })
  })

  win.webContents.on('preload-error', (_event, preloadPath, error) => {
    logger.error('preload.error', { file: path.basename(preloadPath), message: error.message.slice(0, 200) })
  })

  const url = isDev && devServerUrl ? devServerUrl : `${APP_ORIGIN}/index.html`
  void win.loadURL(url).catch((error: Error) => {
    logger.error('window.load_failed', { message: error.message.slice(0, 200) })
  })

  return handle
}
