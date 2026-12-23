import { app } from 'electron'
import { trustedIpc } from './trusted'
import { MERMAID_VERSION } from '@shared/constants'
import { IPC, type AppInfo, type CloseResponse, type DeepPartial, type Settings } from '@shared/ipc'
import {
  validateCloseResponse,
  validateDirtyCount,
  validateSessionState,
  validateSettingsPatch
} from '@shared/validators'
import type { AppContext } from './context'

function appInfo(): AppInfo {
  return {
    appVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron ?? 'unknown',
    chrome: process.versions.chrome ?? 'unknown',
    node: process.versions.node ?? 'unknown',
    mermaidVersion: MERMAID_VERSION,
    e2e: process.env['MDE_E2E'] === '1'
  }
}

export function registerAppHandlers(ctx: AppContext): void {
  const ipcMain = trustedIpc(ctx)
  ipcMain.handle(IPC.appGetInfo, () => appInfo())

  ipcMain.handle(IPC.appGetSettings, () => ctx.settings.get())

  ipcMain.handle(IPC.appUpdateSettings, async (_event, raw: unknown) => {
    const parsed = validateSettingsPatch(raw)
    if (!parsed.ok) return ctx.settings.get()
    const updated = await ctx.settings.update(parsed.value as DeepPartial<Settings>)
    ctx.rebuildMenu()
    return updated
  })

  ipcMain.handle(IPC.appClearRecentFiles, async () => {
    await ctx.settings.clearRecentFiles()
    ctx.rebuildMenu()
  })

  ipcMain.handle(IPC.appGetSession, () => ctx.settings.get().session)

  ipcMain.handle(IPC.appSetSession, async (_event, raw: unknown) => {
    const parsed = validateSessionState(raw)
    if (!parsed.ok) return
    await ctx.settings.setSession(parsed.value.openPaths, parsed.value.activePath, parsed.value.views)
    await ctx.settings.flush()
  })

  ipcMain.handle(IPC.appSetDirtyCount, (_event, raw: unknown) => {
    const parsed = validateDirtyCount(raw)
    if (parsed.ok) ctx.setDirtyCount(parsed.value)
  })

  ipcMain.handle(IPC.appCloseResponse, (_event, raw: unknown) => {
    const parsed = validateCloseResponse(raw)
    if (!parsed.ok) return
    const response: CloseResponse = parsed.value
    if (response.action === 'close') {
      ctx.finishClose()
    } else {
      ctx.cancelClose()
    }
  })

  ipcMain.handle(IPC.appShowAbout, () => {
    app.showAboutPanel()
  })
}
