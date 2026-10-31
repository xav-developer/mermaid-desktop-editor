import { ipcMain } from 'electron'
import { IPC } from '@shared/ipc'
import {
  validateConfirmUnsaved,
  validateConflictDialog,
  validateDialogError,
  validateDocId,
  validateRecoveryWrite
} from '@shared/validators'
import type { AppContext } from './context'

export function registerDialogHandlers(ctx: AppContext): void {
  ipcMain.handle(IPC.dialogConfirmUnsaved, async (_event, raw: unknown) => {
    const parsed = validateConfirmUnsaved(raw)
    if (!parsed.ok) return 'cancel'
    return ctx.dialogs.confirmUnsaved(ctx.getWindow(), parsed.value)
  })

  ipcMain.handle(IPC.dialogConflict, async (_event, raw: unknown) => {
    const parsed = validateConflictDialog(raw)
    if (!parsed.ok) return 'openCopy'
    return ctx.dialogs.conflict(ctx.getWindow(), parsed.value)
  })

  ipcMain.handle(IPC.dialogConfirmDiscard, async (_event, raw: unknown) => {
    const request = raw as { fileName?: unknown } | undefined
    if (typeof request?.fileName !== 'string' || request.fileName.length === 0) return false
    return ctx.dialogs.confirmDiscard(ctx.getWindow(), { fileName: request.fileName })
  })

  ipcMain.handle(IPC.dialogError, async (_event, raw: unknown) => {
    const parsed = validateDialogError(raw)
    if (!parsed.ok) return
    await ctx.dialogs.showError(ctx.getWindow(), parsed.value)
  })

  ipcMain.handle(IPC.recoveryList, async () => ctx.recovery.list())

  ipcMain.handle(IPC.recoveryRead, async (_event, raw: unknown) => {
    const request = raw as { docId?: unknown } | undefined
    const parsed = validateDocId(request?.docId)
    if (!parsed.ok) return null
    return ctx.recovery.read(parsed.value)
  })

  ipcMain.handle(IPC.recoveryWrite, async (_event, raw: unknown) => {
    const parsed = validateRecoveryWrite(raw)
    if (!parsed.ok) return
    try {
      await ctx.recovery.write(parsed.value)
    } catch {
      /* запись recovery не должна ломать редактирование */
    }
  })

  ipcMain.handle(IPC.recoveryClear, async (_event, raw: unknown) => {
    const request = raw as { docId?: unknown } | undefined
    const parsed = validateDocId(request?.docId)
    if (!parsed.ok) return
    await ctx.recovery.drop(parsed.value)
  })

  ipcMain.handle(IPC.recoveryDrop, async (_event, raw: unknown) => {
    const request = raw as { docId?: unknown } | undefined
    const parsed = validateDocId(request?.docId)
    if (!parsed.ok) return
    await ctx.recovery.drop(parsed.value)
  })
}
