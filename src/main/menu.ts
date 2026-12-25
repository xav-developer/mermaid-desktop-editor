import { app, Menu, BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { EVENTS, type MenuCommandId, type Settings } from '@shared/ipc'
import { APP_NAME } from '@shared/constants'
import { t, getLanguage } from '@shared/i18n'

export interface MenuContext {
  getWindow: () => BrowserWindow | null
  getRecentFiles: () => string[]
  getUi: () => Settings['ui']
  isDev: boolean
}

function basenameOf(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  return idx === -1 ? normalized : normalized.slice(idx + 1)
}

let mainWindow: (() => BrowserWindow | null) | undefined

export function sendCommand(command: MenuCommandId, payload?: unknown): void {
  const target = mainWindow?.()
  if (!target || target.isDestroyed()) return
  target.webContents.send(EVENTS.menuCommand, payload === undefined ? { command } : { command, payload })
}

export function buildMenu(ctx: MenuContext): Menu {
  mainWindow = ctx.getWindow
  const ui = ctx.getUi()
  const isMac = process.platform === 'darwin'
  const recentFiles = ctx.getRecentFiles().slice(0, 10)

  const recentSubmenu: MenuItemConstructorOptions[] =
    recentFiles.length > 0
      ? [
          ...recentFiles.map<MenuItemConstructorOptions>((filePath) => ({
            label: basenameOf(filePath),
            toolTip: filePath,
            click: () => sendCommand('file.openRecent', { path: filePath })
          })),
          { type: 'separator' },
          {
            label: t('clearRecent'),
            click: () => sendCommand('file.openRecent', { clear: true })
          }
        ]
      : [{ label: t('noRecent'), enabled: false }]

  const fileMenu: MenuItemConstructorOptions = {
    label: t('file'),
    submenu: [
      { label: t('new'), accelerator: 'CmdOrCtrl+N', click: () => sendCommand('file.new') },
      { label: t('open'), accelerator: 'CmdOrCtrl+O', click: () => sendCommand('file.open') },
      { label: t('openFolder'), click: () => sendCommand('file.openFolder') },
      { label: t('recent'), submenu: recentSubmenu },
      { type: 'separator' },
      { label: t('save'), accelerator: 'CmdOrCtrl+S', click: () => sendCommand('file.save') },
      { label: t('saveAll'), accelerator: 'CmdOrCtrl+Alt+S', click: () => sendCommand('file.saveAll') },
      {
        label: t('closeOthers'),
        accelerator: 'CmdOrCtrl+Alt+W',
        click: () => sendCommand('file.closeOthers')
      },
      {
        label: t('closeSaved'),
        accelerator: 'CmdOrCtrl+Alt+Shift+W',
        click: () => sendCommand('file.closeSaved')
      },
      {
        label: t('saveAs'),
        accelerator: 'CmdOrCtrl+Shift+S',
        click: () => sendCommand('file.saveAs')
      },
      { type: 'separator' },
      {
        label: t('closeTab'),
        accelerator: 'CmdOrCtrl+W',
        click: () => sendCommand('file.closeTab')
      },
      ...(isMac
        ? []
        : [
            { type: 'separator' } as MenuItemConstructorOptions,
            { role: 'quit', label: t('quit') } as MenuItemConstructorOptions
          ])
    ]
  }

  const editMenu: MenuItemConstructorOptions = {
    label: t('edit'),
    submenu: [
      { label: t('undo'), accelerator: 'CmdOrCtrl+Z', click: () => sendCommand('edit.undo') },
      { label: t('redo'), accelerator: 'CmdOrCtrl+Shift+Z', click: () => sendCommand('edit.redo') },
      { type: 'separator' },
      { role: 'cut', label: t('cut') },
      { role: 'copy', label: t('copy') },
      { role: 'paste', label: t('paste') },
      { role: 'selectAll', label: t('selectAll') },
      { type: 'separator' },
      { label: t('find'), accelerator: 'CmdOrCtrl+F', click: () => sendCommand('edit.find') },
      {
        label: t('replace'),
        accelerator: 'CmdOrCtrl+Alt+F',
        click: () => sendCommand('edit.replace')
      }
    ]
  }

  const viewMenu: MenuItemConstructorOptions = {
    label: t('view'),
    submenu: [
      { label: t('zoomIn'), accelerator: 'CmdOrCtrl+=', click: () => sendCommand('view.zoomIn') },
      { label: t('zoomOut'), accelerator: 'CmdOrCtrl+-', click: () => sendCommand('view.zoomOut') },
      { label: t('zoomReset'), accelerator: 'CmdOrCtrl+0', click: () => sendCommand('view.zoomReset') },
      {
        label: t('fitScreen'),
        accelerator: 'CmdOrCtrl+Shift+0',
        click: () => sendCommand('view.fit')
      },
      { type: 'separator' },
      {
        label: t('theme'),
        accelerator: 'CmdOrCtrl+Alt+T',
        click: () => sendCommand('view.toggleTheme')
      },
      { type: 'separator' },
      {
        label: t('showEditor'),
        type: 'checkbox',
        checked: ui.showEditor,
        enabled: ui.showPreview,
        click: (item) => {
          // Electron меняет галочку до click. Диалог может отклонить команду;
          // при успехе меню обновится из сохранённых настроек.
          item.checked = ui.showEditor
          sendCommand('view.toggleEditor')
        }
      },
      {
        label: t('showPreview'),
        type: 'checkbox',
        checked: ui.showPreview,
        enabled: ui.showEditor,
        click: (item) => {
          item.checked = ui.showPreview
          sendCommand('view.togglePreview')
        }
      },
      {
        label: t('language'),
        submenu: [
          {
            label: 'Русский',
            type: 'radio',
            checked: getLanguage() === 'ru',
            click: () => sendCommand('view.language', 'ru')
          },
          {
            label: 'English',
            type: 'radio',
            checked: getLanguage() === 'en',
            click: () => sendCommand('view.language', 'en')
          }
        ]
      },
      ...(ctx.isDev
        ? ([
            { type: 'separator' },
            { role: 'reload', label: t('reload') },
            { role: 'toggleDevTools', label: t('devtools') }
          ] as MenuItemConstructorOptions[])
        : [])
    ]
  }

  const helpMenu: MenuItemConstructorOptions = {
    label: t('help'),
    submenu: [
      { label: t('shortcuts'), click: () => sendCommand('help.shortcuts') },
      { label: `${t('about')} ${APP_NAME}`, click: () => sendCommand('help.about') }
    ]
  }

  const template: MenuItemConstructorOptions[] = isMac
    ? [
        {
          label: app.name,
          submenu: [
            { label: `${t('about')} ${APP_NAME}`, click: () => sendCommand('help.about') },
            { type: 'separator' },
            { role: 'services', label: t('services') },
            { type: 'separator' },
            { role: 'hide', label: t('hide') },
            { role: 'hideOthers', label: t('hideOthers') },
            { role: 'unhide', label: t('showAll') },
            { type: 'separator' },
            { role: 'quit', label: t('quit') }
          ]
        },
        fileMenu,
        editMenu,
        viewMenu,
        helpMenu
      ]
    : [fileMenu, editMenu, viewMenu, helpMenu]

  return Menu.buildFromTemplate(template)
}
