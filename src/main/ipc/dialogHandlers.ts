import { trustedIpc } from './trusted'
import { IPC, type RecoveryWriteResult } from '@shared/ipc'
import { MAX_RECOVERY_BYTES } from '@shared/constants'
import {
  validateConfirmUnsaved,
  validateConflictDialog,
  validateDialogError,
  validateDocId,
  validateRecoveryWrite
} from '@shared/validators'
import type { AppContext } from './context'

export function registerDialogHandlers(ctx: AppContext): void {
  const ipcMain = trustedIpc(ctx)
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

  ipcMain.handle(IPC.recoveryWrite, async (_event, raw: unknown): Promise<RecoveryWriteResult> => {
    if (
      raw &&
      typeof raw === 'object' &&
      'content' in raw &&
      typeof raw.content === 'string' &&
      Buffer.byteLength(raw.content, 'utf8') > MAX_RECOVERY_BYTES
    ) {
      return { ok: false, code: 'TOO_LARGE' }
    }
    const parsed = validateRecoveryWrite(raw)
    if (!parsed.ok) return { ok: false, code: 'INVALID_REQUEST' }
    if (!ctx.canMutate(_event.sender)) return { ok: false, code: 'WRITE_FAILED' }
    const finish = ctx.beginMutation(_event.sender)
    try {
      await ctx.recovery.write(parsed.value)
      return { ok: true }
    } catch {
      return { ok: false, code: 'WRITE_FAILED' }
    } finally {
      finish()
    }
  })

  ipcMain.handle(IPC.recoveryClear, async (_event, raw: unknown) => {
    const request = raw as { docId?: unknown } | undefined
    const parsed = validateDocId(request?.docId)
    if (!parsed.ok) return
    const finish = ctx.beginMutation(_event.sender)
    try {
      await ctx.recovery.drop(parsed.value)
    } finally {
      finish()
    }
  })

  ipcMain.handle(IPC.recoveryDrop, async (_event, raw: unknown) => {
    const request = raw as { docId?: unknown } | undefined
    const parsed = validateDocId(request?.docId)
    if (!parsed.ok) return
    const finish = ctx.beginMutation(_event.sender)
    try {
      await ctx.recovery.drop(parsed.value)
    } finally {
      finish()
    }
  })
}
