import { clipboard, ClipboardItem, dialog } from 'electron'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { IPC, type ExportPngRequest, type ExportResult } from '@shared/ipc'
import { validateSuggestedName, validateSvg } from '@shared/validators'
import { exportPath, validSourceDimension } from '@shared/export'
import { MAX_MARKDOWN_BLOCKS } from '@shared/documentView'
import { MAX_SUGGESTED_NAME_LENGTH } from '@shared/constants'
import { AppError } from '@shared/errors'
import { t } from '@shared/i18n'
import { trustedIpc } from './trusted'
import type { AppContext } from './context'
import { capturePng } from '../services/PngCapturer'
import { writeExport } from '../services/ExportTarget'
import { hasExternalReferences } from './exportHandlers'

function validImage(raw: unknown): raw is ExportPngRequest & { format: 'png' | 'svg' } {
  if (!raw || typeof raw !== 'object') return false
  const r = raw as ExportPngRequest & { format: unknown }
  if (!validateSvg(r.svg).ok || hasExternalReferences(r.svg)) return false
  if (r.format === 'svg') return true
  return (
    r.format === 'png' &&
    [r.width, r.height].every(validSourceDimension) &&
    [1, 2, 3].includes(r.scale) &&
    (r.background === null || /^#[\da-f]{6}$/i.test(r.background))
  )
}

export function registerExportExtras(ctx: AppContext): void {
  const ipc = trustedIpc(ctx)
  const batches = new Map<
    string,
    {
      folder: string
      name: string
      format: 'png' | 'svg'
      policy: 'skip' | 'overwrite'
      canceled: boolean
      busy: boolean
      used: Set<number>
    }
  >()
  const imageBytes = async (request: ExportPngRequest & { format: 'png' | 'svg' }): Promise<Buffer> =>
    request.format === 'svg'
      ? Buffer.from(request.svg)
      : (await capturePng({ ...request, logger: ctx.logger })).png
  ipc.handle(IPC.exportClipboard, async (_event, raw: unknown) => {
    if (!validImage(raw)) return { ok: false, message: t('EXPORT_BAD_SVG') }
    try {
      const bytes = await imageBytes(raw)
      const mime = raw.format === 'png' ? 'image/png' : 'image/svg+xml'
      // Electron 45 направляет все image/* через PNG decoder, включая SVG.
      const nativeSvg = process.platform === 'darwin' ? 'public.svg-image' : 'image/svg+xml'
      await clipboard.write([
        new ClipboardItem({
          ...(raw.format === 'svg'
            ? {
                [`electron application/osclipboard;format="${nativeSvg}"`]: raw.svg,
                'text/plain': raw.svg
              }
            : { [mime]: new Blob([new Uint8Array(bytes)], { type: mime }) })
        })
      ])
      if (!(await clipboard.has(mime))) throw new Error('Clipboard format unavailable')
      return { ok: true }
    } catch {
      return { ok: false, message: t('clipboardFailed') }
    }
  })
  ipc.handle(IPC.exportBatchStart, async (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object' || batches.size >= 4) throw new AppError('INVALID_REQUEST')
    const r = raw as { name?: unknown; format?: unknown; overwrite?: unknown }
    // Вход — basename открытого документа, ограниченный существующим path domain.
    const name = validateSuggestedName(r.name, 4096)
    if (!name.ok || (r.format !== 'svg' && r.format !== 'png') || typeof r.overwrite !== 'boolean')
      throw new AppError('INVALID_REQUEST')
    const win = ctx.getWindow()
    if (!win) throw new AppError('INVALID_REQUEST')
    const selected = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })
    if (selected.canceled || !selected.filePaths[0]) return null
    const token = randomUUID()
    const budget = MAX_SUGGESTED_NAME_LENGTH - `-block-${MAX_MARKDOWN_BLOCKS}.${r.format}`.length
    let stem = ''
    for (const char of name.value.replace(/\.(md|mmd|mermaid|svg|png)$/i, '')) {
      if (Buffer.byteLength(stem + char, 'utf8') > budget) break
      stem += char
    }
    batches.set(token, {
      folder: selected.filePaths[0],
      name: stem || 'diagram',
      format: r.format,
      policy: r.overwrite ? 'overwrite' : 'skip',
      canceled: false,
      busy: false,
      used: new Set()
    })
    return token
  })
  ipc.handle(IPC.exportBatchEnd, (_event, token: unknown) => {
    if (typeof token !== 'string') return
    const batch = batches.get(token)
    if (batch) batch.canceled = true
    batches.delete(token)
  })
  ipc.handle(IPC.exportBatchWrite, async (_event, raw: unknown): Promise<ExportResult> => {
    if (!raw || typeof raw !== 'object') return { ok: false, code: 'INVALID', message: t('INVALID_REQUEST') }
    const r = raw as { token?: unknown; index?: unknown; image?: unknown }
    const batch = typeof r.token === 'string' ? batches.get(r.token) : undefined
    if (
      !batch ||
      batch.canceled ||
      batch.busy ||
      typeof r.index !== 'number' ||
      !Number.isInteger(r.index) ||
      r.index < 1 ||
      r.index > MAX_MARKDOWN_BLOCKS ||
      batch.used.has(r.index) ||
      !validImage(r.image) ||
      r.image.format !== batch.format
    )
      return { ok: false, code: 'INVALID', message: t('INVALID_REQUEST') }
    batch.busy = true
    batch.used.add(r.index)
    const image = r.image
    const target = path.join(
      batch.folder,
      exportPath(`${batch.name}-block-${String(r.index).padStart(3, '0')}`, batch.format)
    )
    try {
      const result = await writeExport(
        ctx,
        target,
        async () => {
          const bytes = await imageBytes(image)
          if (batch.canceled) throw new Error('canceled')
          return bytes
        },
        batch.policy,
        () => {
          if (batch.canceled) throw new Error('canceled')
        }
      )
      return result ? { ok: true, path: target, ...result } : { ok: false, canceled: true }
    } catch {
      return batch.canceled
        ? { ok: false, canceled: true }
        : { ok: false, code: 'EXPORT_FAILED', message: t('EXPORT_WRITE_FAILED') }
    } finally {
      batch.busy = false
    }
  })
}
