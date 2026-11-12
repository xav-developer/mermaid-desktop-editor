import { screen } from 'electron'
import { trustedIpc } from './trusted'
import { AppError, ERROR_MESSAGES } from '@shared/errors'
import { IPC, type ExportResult } from '@shared/ipc'
import { capturePng } from '../services/PngCapturer'
import { validateSvg, validateSuggestedName } from '@shared/validators'
import { exportPath, validSourceDimension } from '@shared/export'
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
  ipcMain.handle(IPC.exportDisplayScale, () => screen.getPrimaryDisplay().scaleFactor || 1)
  ipcMain.handle(IPC.exportSvg, async (_event, raw: unknown): Promise<ExportResult> => {
    if (!raw || typeof raw !== 'object') {
      return { ok: false, code: 'INVALID', message: ERROR_MESSAGES.INVALID_REQUEST }
    }
    const request = raw as { suggestedName?: unknown; svg?: unknown; background?: unknown }
    const name = validateSuggestedName(request.suggestedName)
    const svg = validateSvg(request.svg)
    if (!name.ok || !svg.ok) {
      return { ok: false, code: 'INVALID', message: ERROR_MESSAGES.EXPORT_BAD_SVG }
    }
    if (hasExternalReferences(svg.value)) {
      ctx.logger.warn('export.external_refs')
      return { ok: false, code: 'EXTERNAL', message: ERROR_MESSAGES.EXPORT_EXTERNAL }
    }

    const chosen = await ctx.dialogs.saveExport(ctx.getWindow(), exportPath(name.value, 'svg'), 'svg')
    if (!chosen) return { ok: false, canceled: true }
    const finalPath = exportPath(chosen, 'svg')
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

  ipcMain.handle(IPC.exportPng, async (_event, raw: unknown): Promise<ExportResult> => {
    if (!raw || typeof raw !== 'object') {
      return { ok: false, code: 'INVALID', message: ERROR_MESSAGES.INVALID_REQUEST }
    }
    const request = raw as {
      suggestedName?: unknown
      svg?: unknown
      width?: unknown
      height?: unknown
      scale?: unknown
      background?: unknown
    }
    const name = validateSuggestedName(request.suggestedName)
    const svg = validateSvg(request.svg)
    const width = request.width
    const height = request.height
    const scale = request.scale
    const background = request.background
    if (
      !name.ok ||
      !svg.ok ||
      !validSourceDimension(width) ||
      !validSourceDimension(height) ||
      (scale !== 1 && scale !== 2 && scale !== 3) ||
      !(background === null || (typeof background === 'string' && /^#[0-9a-f]{6}$/i.test(background)))
    ) {
      return { ok: false, code: 'INVALID', message: ERROR_MESSAGES.EXPORT_BAD_PNG }
    }

    if (hasExternalReferences(svg.value))
      return { ok: false, code: 'EXTERNAL', message: ERROR_MESSAGES.EXPORT_EXTERNAL }
    const chosen = await ctx.dialogs.saveExport(ctx.getWindow(), exportPath(name.value, 'png'), 'png')
    if (!chosen) return { ok: false, canceled: true }
    const finalPath = exportPath(chosen, 'png')

    try {
      let dimensions: { width: number; height: number; limited: boolean } | undefined
      const written = await writeExport(ctx, finalPath, async () => {
        const capture = await capturePng({
          svg: svg.value,
          width,
          height,
          scale,
          background: background as string | null,
          logger: ctx.logger
        })
        dimensions = { width: capture.width, height: capture.height, limited: capture.limited }
        return capture.png
      })
      if (!written) return { ok: false, canceled: true }
      ctx.logger.info('export.png', { size: written.size, ...dimensions })
      return { ok: true, path: finalPath, size: written.size, ...dimensions }
    } catch (error) {
      const message = error instanceof Error ? error.message : ERROR_MESSAGES.EXPORT_WRITE_FAILED
      return { ok: false, code: 'EXPORT_FAILED', message }
    }
  })
}
