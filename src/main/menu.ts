import { app, Menu, BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { EVENTS, type MenuCommandId } from '@shared/ipc'
import { APP_NAME } from '@shared/constants'

export interface MenuContext {
  getWindow: () => BrowserWindow | null
  getRecentFiles: () => string[]
  isDev: boolean
}

function basenameOf(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  return idx === -1 ? normalized : normalized.slice(idx + 1)
}

export function sendCommand(command: MenuCommandId, payload?: unknown): void {
  const target = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  if (!target || target.isDestroyed()) return
  target.webContents.send(EVENTS.menuCommand, payload === undefined ? { command } : { command, payload })
}

export function buildMenu(ctx: MenuContext): Menu {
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
            label: 'Очистить список',
            click: () => sendCommand('file.openRecent', { clear: true })
          }
        ]
      : [{ label: 'Нет недавних файлов', enabled: false }]

  const fileMenu: MenuItemConstructorOptions = {
    label: 'Файл',
    submenu: [
      { label: 'Новый', accelerator: 'CmdOrCtrl+N', click: () => sendCommand('file.new') },
      { label: 'Открыть…', accelerator: 'CmdOrCtrl+O', click: () => sendCommand('file.open') },
      { label: 'Открыть недавние', submenu: recentSubmenu },
      { type: 'separator' },
      { label: 'Сохранить', accelerator: 'CmdOrCtrl+S', click: () => sendCommand('file.save') },
      {
        label: 'Сохранить как…',
        accelerator: 'CmdOrCtrl+Shift+S',
        click: () => sendCommand('file.saveAs')
      },
      { type: 'separator' },
      {
        label: 'Закрыть вкладку',
        accelerator: 'CmdOrCtrl+W',
        click: () => sendCommand('file.closeTab')
      },
      ...(isMac
        ? []
        : [
            { type: 'separator' } as MenuItemConstructorOptions,
            { role: 'quit', label: 'Выход' } as MenuItemConstructorOptions
          ])
    ]
  }

  const editMenu: MenuItemConstructorOptions = {
    label: 'Правка',
    submenu: [
      { label: 'Отменить', accelerator: 'CmdOrCtrl+Z', click: () => sendCommand('edit.undo') },
      { label: 'Повторить', accelerator: 'CmdOrCtrl+Shift+Z', click: () => sendCommand('edit.redo') },
      { type: 'separator' },
      { role: 'cut', label: 'Вырезать' },
      { role: 'copy', label: 'Копировать' },
      { role: 'paste', label: 'Вставить' },
      { role: 'selectAll', label: 'Выделить всё' },
      { type: 'separator' },
      { label: 'Найти', accelerator: 'CmdOrCtrl+F', click: () => sendCommand('edit.find') },
      {
        label: 'Найти и заменить',
        accelerator: 'CmdOrCtrl+Alt+F',
        click: () => sendCommand('edit.replace')
      }
    ]
  }

  const viewMenu: MenuItemConstructorOptions = {
    label: 'Вид',
    submenu: [
      { label: 'Увеличить', accelerator: 'CmdOrCtrl+=', click: () => sendCommand('view.zoomIn') },
      { label: 'Уменьшить', accelerator: 'CmdOrCtrl+-', click: () => sendCommand('view.zoomOut') },
      { label: 'Сбросить масштаб', accelerator: 'CmdOrCtrl+0', click: () => sendCommand('view.zoomReset') },
      {
        label: 'Вписать в экран',
        accelerator: 'CmdOrCtrl+Shift+0',
        click: () => sendCommand('view.fit')
      },
      { type: 'separator' },
      {
        label: 'Переключить тему',
        accelerator: 'CmdOrCtrl+Alt+T',
        click: () => sendCommand('view.toggleTheme')
      },
      { type: 'separator' },
      { label: 'Показать редактор', click: () => sendCommand('view.toggleEditor') },
      { label: 'Показать предпросмотр', click: () => sendCommand('view.togglePreview') },
      ...(ctx.isDev
        ? ([
            { type: 'separator' },
            { role: 'reload', label: 'Перезагрузить' },
            { role: 'toggleDevTools', label: 'Инструменты разработчика' }
          ] as MenuItemConstructorOptions[])
        : [])
    ]
  }

  const helpMenu: MenuItemConstructorOptions = {
    label: 'Справка',
    submenu: [
      { label: 'Горячие клавиши', click: () => sendCommand('help.shortcuts') },
      { label: `О программе ${APP_NAME}`, click: () => sendCommand('help.about') }
    ]
  }

  const template: MenuItemConstructorOptions[] = isMac
    ? [
        {
          label: app.name,
          submenu: [
            { label: `О программе ${APP_NAME}`, click: () => sendCommand('help.about') },
            { type: 'separator' },
            { role: 'services', label: 'Службы' },
            { type: 'separator' },
            { role: 'hide', label: 'Скрыть' },
            { role: 'hideOthers', label: 'Скрыть остальные' },
            { role: 'unhide', label: 'Показать все' },
            { type: 'separator' },
            { role: 'quit', label: 'Выйти' }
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
