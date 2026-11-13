import { trustedIpc } from './trusted'
import { AppError, ERROR_MESSAGES } from '@shared/errors'
import { IPC, type ExportResult } from '@shared/ipc'
import { validateSvg, validateSuggestedName } from '@shared/validators'
import { exportPath } from '@shared/export'
import { writeExport } from '../services/ExportTarget'
import type { AppContext } from './context'

export function hasExternalReferences(svg: string): boolean {
  for (const match of svg.matchAll(/(?:href|src)\s*=\s*(["'])(.*?)\1/gi)) {
    const value = match[2] ?? ''
    if (/^(?:https?:)?\/\//i.test(value)) return true
  }
  if (/url\(\s*['"]?https?:/i.test(svg)) return true
  if (/@import\s+url/i.test(svg)) return true
  return false
}

export function registerExportHandlers(ctx: AppContext): void {
  const ipcMain = trustedIpc(ctx)
  ipcMain.handle(IPC.exportSvg, async (_event, raw: unknown): Promise<ExportResult> => {
    if (!raw || typeof raw !== 'object') {
      return { ok: false, code: 'INVALID', message: ERROR_MESSAGES.INVALID_REQUEST }
    }
    const request = raw as { suggestedName?: unknown; svg?: unknown; format?: unknown }
    const name = validateSuggestedName(request.suggestedName)
    const svg = validateSvg(request.svg)
    if (!name.ok || !svg.ok || (request.format !== undefined && request.format !== 'svg')) {
      return { ok: false, code: 'INVALID', message: ERROR_MESSAGES.EXPORT_BAD_SVG }
    }
    if (hasExternalReferences(svg.value)) {
      ctx.logger.warn('export.external_refs')
      return { ok: false, code: 'EXTERNAL', message: ERROR_MESSAGES.EXPORT_EXTERNAL }
    }

    const owner = ctx.getWindow()
    if (!ctx.canMutate(owner?.webContents)) return { ok: false, canceled: true }
    const chosen = await ctx.dialogs.saveExport(owner, exportPath(name.value), 'svg')
    if (!chosen || ctx.getWindow() !== owner) return { ok: false, canceled: true }
    const finalPath = exportPath(chosen)
    try {
      const written = await writeExport(ctx, finalPath, async () => Buffer.from(svg.value, 'utf8'))
      if (!written) return { ok: false, canceled: true }
      ctx.logger.info('export.svg', { size: written.size })
      return { ok: true, path: finalPath, size: written.size }
    } catch (error) {
      const appError = error instanceof AppError ? error : new AppError('EXPORT_WRITE_FAILED')
      return { ok: false, code: appError.code, message: appError.message }
    }
  })
}
