import { app } from 'electron'
import { trustedIpc } from './trusted'
import path from 'node:path'
import { t } from '@shared/i18n'
import { AppError, ERROR_MESSAGES, toAppError } from '@shared/errors'
import {
  IPC,
  EVENTS,
  type FileObservation,
  type SaveWatchResult,
  type DiskSnapshot,
  type DocumentFormat,
  type DocumentSnapshot,
  type OpenPathRequest,
  type SaveErrorCode,
  type SaveResult
} from '@shared/ipc'
import {
  validateContent,
  validateDocId,
  validateOpenPath,
  validateSaveAsRequest,
  validateSaveRequest
} from '@shared/validators'
import { SUPPORTED_EXTENSIONS } from '@shared/constants'
import { encodeContent, sha256, type TextFileData } from '../services/FileService'
import type { LocalWrite, WatcherEvent } from '../services/FileWatcher'
import type { AppContext } from './context'

export function ensureExtension(filePath: string, extension: string): string {
  const lower = filePath.toLowerCase()
  if (SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext))) return filePath
  return `${filePath}${extension}`
}

function saveErrorCode(error: AppError): SaveErrorCode {
  switch (error.code) {
    case 'SAVE_CONFLICT':
      return 'CONFLICT'
    case 'SAVE_EACCES':
      return 'EACCES'
    case 'SAVE_ENOSPC':
      return 'ENOSPC'
    case 'SAVE_EROFS':
      return 'EROFS'
    case 'SAVE_ENOENT':
      return 'ENOENT'
    case 'SAVE_EISDIR':
      return 'EISDIR'
    case 'SAVE_TOO_LARGE':
      return 'TOO_LARGE'
    default:
      return 'UNKNOWN'
  }
}

/** Причина проверки диска не должна превращаться в EACCES из-за null-обёртки. */
function saveFailure(error: unknown): { code: SaveErrorCode; message: string } {
  const appError = toAppError(error, 'SAVE_UNKNOWN')
  if (appError.code === 'OPEN_TOO_LARGE' || appError.code === 'SAVE_TOO_LARGE')
    return { code: 'TOO_LARGE', message: ERROR_MESSAGES.SAVE_TOO_LARGE }
  if (appError.code.startsWith('OPEN_')) return { code: 'UNKNOWN', message: ERROR_MESSAGES.SAVE_UNKNOWN }
  return { code: saveErrorCode(appError), message: appError.message }
}

async function diskSnapshot(
  ctx: AppContext,
  target: string,
  format?: DocumentFormat,
  strict = false
): Promise<DiskSnapshot> {
  let stat: Awaited<ReturnType<AppContext['files']['statStrict']>>
  try {
    stat = await ctx.files.statStrict(target)
  } catch (error) {
    if (strict) throw error
    return {
      exists: true,
      path: target,
      content: null,
      eol: 'lf',
      bom: false,
      mtimeMs: null,
      size: null,
      hash: null,
      readOnly: true
    }
  }
  if (!stat.exists) {
    return {
      exists: false,
      path: target,
      content: null,
      eol: 'lf',
      bom: false,
      mtimeMs: null,
      size: null,
      hash: null,
      readOnly: false
    }
  }
  // strict-проверка Save As сохраняет причину отказа чтения вместо null.
  let file: TextFileData | null
  if (strict) {
    try {
      file = await ctx.files.readTextFile(target, format)
    } catch (error) {
      // stat уже подтвердил существование, а чтение обнаружило ENOENT —
      // это подтверждённое исчезновение между проверками, не ошибка чтения.
      // Save As сравнит снимки и вернёт CONFLICT, не выполняя запись.
      if (error instanceof AppError && error.code === 'OPEN_NOT_FOUND') {
        return {
          exists: false,
          path: target,
          content: null,
          eol: 'lf',
          bom: false,
          mtimeMs: null,
          size: null,
          hash: null,
          readOnly: false
        }
      }
      throw error
    }
  } else {
    file = await ctx.files.tryReadTextFile(target, format)
  }
  if (!file) {
    return {
      exists: true,
      path: target,
      content: null,
      eol: 'lf',
      bom: false,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      hash: null,
      readOnly: true
    }
  }
  return diskSnapshotFromFile(target, file)
}

function diskSnapshotFromFile(target: string, file: TextFileData): DiskSnapshot {
  return {
    exists: true,
    path: target,
    content: file.content,
    format: file.format,
    eol: file.eol,
    bom: file.bom,
    mtimeMs: file.mtimeMs,
    size: file.size,
    hash: file.hash,
    readOnly: file.readOnly
  }
}

function snapshotOf(ctx: AppContext, docId: string, file: TextFileData): DocumentSnapshot {
  const record = ctx.registry.getOrThrow(docId)
  return ctx.registry.snapshot(record, file)
}

/** Вызывается только в registry.operations; watcher никогда не ждёт эту очередь. */
export async function publishWatcherEvent(
  ctx: AppContext,
  docId: string,
  event: WatcherEvent
): Promise<FileObservation | null> {
  const owner = ctx.getWindow()?.webContents
  if (!ctx.canMutate(owner)) return null
  const record = ctx.registry.get(docId)
  if (!record || !ctx.watcher.acknowledge(docId, event.observation)) {
    if (event.type === 'renamed') ctx.watcher.finishRename(docId, event.observation)
    return null
  }
  const observation = event.observation
  const displayPath = record.displayPath ?? event.path
  let published: FileObservation
  if (event.type === 'error') {
    ctx.send(EVENTS.fileWatchError, { docId, message: event.message })
    return null
  }
  if (event.type === 'renamed') {
    try {
      if (record.path !== event.oldPath || (await ctx.files.stat(event.oldPath)).exists) return null
      if (!ctx.canMutate(owner)) return null
      const target = path.join(path.dirname(displayPath), path.basename(event.file.realPath))
      let disk: DiskSnapshot | null
      try {
        disk = await rebindDocument(ctx, docId, target, event.file.identity, event.file)
      } catch (error) {
        if (!(error instanceof AppError)) throw error
        // Кандидат уже подтверждён watcher'ом, но повторная проверка не удалась.
        // Не публикуем missing/deleted: следующий poll повторит поиск.
        if (ctx.watcher.markUnverified(docId, observation))
          ctx.send(EVENTS.fileWatchError, { docId, message: error.message })
        return null
      }
      if (disk) {
        published = {
          type: 'rebound',
          event: { docId, oldPath: displayPath, disk, observation: disk.observation }
        }
      } else {
        // rebind не состоялся: missing публикуем один раз за эпизод, иначе
        // повторный renamed на следующем poll снова пришлёт fileMissing.
        if (!ctx.watcher.markMissingPublished(docId, observation)) return null
        published = { type: 'missing', event: { docId, path: displayPath, reason: 'renamed', observation } }
      }
    } finally {
      ctx.watcher.finishRename(docId, observation)
    }
  } else if (event.type === 'missing') {
    published = { type: 'missing', event: { docId, path: displayPath, reason: event.reason, observation } }
  } else {
    const file = event.file
    record.hash = file.hash
    record.mtimeMs = file.mtimeMs
    record.size = file.size
    const disk = {
      docId,
      path: displayPath,
      content: file.content,
      format: file.format,
      mtimeMs: file.mtimeMs,
      size: file.size,
      hash: file.hash,
      eol: file.eol,
      bom: file.bom,
      observation
    }
    published =
      event.type === 'appeared'
        ? { type: 'appeared', event: { ...disk, exists: true, readOnly: file.readOnly } }
        : { type: 'changed', event: disk }
  }
  const channels = {
    changed: EVENTS.fileChanged,
    appeared: EVENTS.fileAppeared,
    missing: EVENTS.fileMissing,
    rebound: EVENTS.fileRebound
  }
  ctx.send(channels[published.type], published.event)
  return published
}

async function finishWrite(
  ctx: AppContext,
  docId: string,
  token: LocalWrite,
  success: boolean
): Promise<SaveWatchResult> {
  const finished = await ctx.watcher.finishWrite(token, success)
  const events: FileObservation[] = []
  for (const event of finished.events) {
    const published = await publishWatcherEvent(ctx, docId, event)
    if (published) events.push(published)
  }
  return { ...finished.observation, events }
}

async function openDocument(
  ctx: AppContext,
  requestedPath: string,
  silent: boolean
): Promise<DocumentSnapshot | null> {
  const owner = ctx.getWindow()?.webContents
  try {
    if (!validateOpenPath(requestedPath, process.platform).ok) throw new AppError('OPEN_UNSUPPORTED_EXT')
    const absolute = path.resolve(requestedPath)
    const file = await ctx.files.readTextFile(absolute)
    if (!ctx.canMutate(owner)) return null
    if (ctx.registry.isReserved(file.realPath) || ctx.registry.isReservedIdentity(file.identity)) {
      if (!silent)
        await ctx.dialogs.showError(ctx.getWindow(), { title: t('openFailed'), message: t('targetBusy') })
      return null
    }
    const existing = ctx.registry.findByPath(file.realPath)
    if (existing) {
      ctx.watcher.noteFileState(existing.docId, {
        hash: file.hash,
        mtimeMs: file.mtimeMs,
        size: file.size
      })
      return snapshotOf(ctx, existing.docId, file)
    }
    const record = ctx.registry.createRecord()
    ctx.registry.updateFromFile(record.docId, file, absolute)
    ctx.watcher.watch(record.docId, file.realPath, {
      format: file.format,
      identity: file.identity,
      hash: file.hash,
      mtimeMs: file.mtimeMs,
      size: file.size
    })
    // Пока очередь недавних файлов занята очисткой, watcher уже может поменять путь.
    // Для обработки раннего rebound в renderer нужен путь исходного снимка.
    const snapshot = snapshotOf(ctx, record.docId, file)
    await ctx.settings.addRecentFile(absolute)
    ctx.rebuildMenu()
    ctx.logger.info('doc.open', { docId: record.docId.slice(0, 8), size: file.size })
    return snapshot
  } catch (error) {
    const appError = error instanceof AppError ? error : new AppError('OPEN_READ_FAILED')
    if (!ctx.canMutate(owner)) return null
    ctx.logger.warn('doc.open_failed', { code: appError.code })
    if (!silent) {
      await ctx.dialogs.showError(ctx.getWindow(), {
        title: t('openFailed'),
        message: appError.message
      })
    }
    return null
  }
}

async function saveAsFlow(
  ctx: AppContext,
  docId: string,
  content: string,
  eol: 'lf' | 'crlf',
  bom: boolean,
  suggestedName?: string
): Promise<SaveResult> {
  const win = ctx.getWindow()
  const owner = win?.webContents
  if (!ctx.canMutate(owner)) return { ok: false, canceled: true }
  const record = ctx.registry.getOrThrow(docId)
  const defaultName =
    suggestedName ??
    (record.displayPath ? record.displayPath : path.join(app.getPath('documents'), 'diagram.mmd'))

  const chosen = await ctx.dialogs.saveDocument(win, defaultName)
  if (!chosen || !ctx.canMutate(owner)) return { ok: false, canceled: true }

  if (/\.md$/i.test(chosen)) {
    return {
      ok: false,
      code: 'UNKNOWN',
      message: t('formatMismatch')
    }
  }
  const finalPath = ensureExtension(chosen, '.mmd')
  if (!validateOpenPath(finalPath, process.platform).ok)
    return { ok: false, code: 'UNKNOWN', message: t('formatMismatch') }
  let realTarget: string
  try {
    realTarget = await ctx.files.assertDocumentTarget(finalPath)
  } catch {
    return { ok: false, code: 'UNKNOWN', message: t('formatMismatch') }
  }

  const other = ctx.registry.findByPath(realTarget)
  const release = ctx.registry.reserve(realTarget, docId)
  if ((other && other.docId !== docId) || !release) {
    return {
      ok: false,
      code: 'CONFLICT',
      message: t('targetBusy')
    }
  }

  let write: LocalWrite | undefined
  let finishMutation: (() => void) | undefined
  try {
    const shownDisk = await diskSnapshot(ctx, realTarget, record.format, true)
    if (!ctx.canMutate(owner)) return { ok: false, canceled: true }
    if (shownDisk.exists) {
      if (!(await ctx.dialogs.confirmOverwrite(win, shownDisk))) return { ok: false, canceled: true }
    }
    if (!ctx.canMutate(owner)) return { ok: false, canceled: true }
    finishMutation = ctx.beginMutation(owner)
    write = await ctx.watcher.beginWrite(
      docId,
      realTarget,
      { ...shownDisk, format: record.format },
      sha256(encodeContent(content, eol, bom, record.format))
    )
    if (write.entry.unverified) return { ok: false, code: 'UNKNOWN', message: ERROR_MESSAGES.SAVE_UNKNOWN }
    const checkedDisk = await diskSnapshot(ctx, realTarget, record.format, true)
    if (
      checkedDisk.exists !== shownDisk.exists ||
      checkedDisk.hash !== shownDisk.hash ||
      checkedDisk.mtimeMs !== shownDisk.mtimeMs
    ) {
      return { ok: false, code: 'CONFLICT', message: ERROR_MESSAGES.SAVE_CONFLICT }
    }
    if (!ctx.canMutate(owner)) return { ok: false, canceled: true }
    const written = await ctx.files.writeAtomic(
      realTarget,
      content,
      eol,
      bom,
      record.format,
      ctx.watcher.replacementGuard(write, checkedDisk.exists ? checkedDisk : null)
    )
    ctx.registry.updateAfterSave(docId, {
      path: realTarget,
      displayPath: finalPath,
      mtimeMs: written.mtimeMs,
      size: written.size,
      hash: written.hash,
      readOnly: false
    })
    let watch: SaveWatchResult
    try {
      await ctx.settings.addRecentFile(finalPath)
    } finally {
      // Путь уже committed: даже ошибка recent-files не возвращает старую привязку.
      watch = await finishWrite(ctx, docId, write, true)
      write = undefined
    }
    ctx.rebuildMenu()
    ctx.logger.info('doc.save_as', { docId: docId.slice(0, 8), size: written.size })
    return {
      ok: true,
      watch,
      path: finalPath,
      mtimeMs: written.mtimeMs,
      size: written.size,
      hash: written.hash,
      eol,
      bom
    }
  } catch (error) {
    return { ok: false, ...saveFailure(error) }
  } finally {
    try {
      if (write) await finishWrite(ctx, docId, write, false)
    } finally {
      release()
      finishMutation?.()
    }
  }
}

export function registerDocHandlers(ctx: AppContext): void {
  const ipcMain = trustedIpc(ctx)
  const handleSerialized = (
    channel: string,
    handler: (event: Electron.IpcMainInvokeEvent, raw: unknown) => Promise<unknown>
  ): void => {
    ipcMain.handle(channel, (event, raw: unknown) => {
      const id = validateDocId(raw && typeof raw === 'object' && 'docId' in raw ? raw.docId : undefined)
      if (!id.ok) return handler(event, raw)
      return ctx.registry.operations.run(id.value, async () => {
        if (!ctx.canMutate(event.sender)) return { ok: false, canceled: true }
        return handler(event, raw)
      })
    })
  }
  ipcMain.handle(IPC.docNew, (_event, raw: unknown) => {
    const content =
      raw && typeof raw === 'object' && 'content' in raw ? (raw as { content?: unknown }).content : ''
    const parsed = content === undefined ? { ok: true as const, value: '' } : validateContent(content)
    if (
      raw &&
      typeof raw === 'object' &&
      'format' in raw &&
      raw.format !== undefined &&
      raw.format !== 'mermaid'
    )
      throw new AppError('OPEN_UNSUPPORTED_EXT')
    if (!parsed.ok) throw new AppError('INVALID_REQUEST')
    const format = 'mermaid'
    const record = ctx.registry.createRecord(format)
    const snapshot: DocumentSnapshot = {
      docId: record.docId,
      path: null,
      displayName: ctx.nextUntitledName(),
      content: parsed.ok ? parsed.value : '',
      format,
      eol: 'lf',
      bom: false,
      mtimeMs: null,
      size: null,
      hash: null,
      readOnly: false
    }
    ctx.logger.info('doc.new', { docId: record.docId.slice(0, 8) })
    return snapshot
  })

  handleSerialized(IPC.docRebind, async (_event, raw: unknown) => {
    const parsed = validateDocId(raw && typeof raw === 'object' && 'docId' in raw ? raw.docId : undefined)
    if (!parsed.ok) return null
    const chosen = await ctx.dialogs.openDocuments(ctx.getWindow(), true)
    const target = chosen?.[0]
    if (!target || !validateOpenPath(target, process.platform).ok || !ctx.canMutate(_event.sender))
      return null
    try {
      return await rebindDocument(ctx, parsed.value, target)
    } catch {
      return null
    }
  })

  ipcMain.handle(IPC.docOpenDialog, async (event) => {
    const paths = await ctx.dialogs.openDocuments(ctx.getWindow())
    if (!paths || !ctx.canMutate(event.sender)) return []
    const snapshots: DocumentSnapshot[] = []
    for (const filePath of paths) {
      if (!ctx.canMutate(event.sender)) break
      const snapshot = await openDocument(ctx, filePath, false)
      if (snapshot) snapshots.push(snapshot)
    }
    return snapshots
  })

  ipcMain.handle(IPC.docOpenPath, async (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') return null
    const request = raw as Partial<OpenPathRequest>
    return openDocument(ctx, request.path as string, request.silent === true)
  })

  handleSerialized(IPC.docSave, async (_event, raw: unknown): Promise<SaveResult> => {
    const owner = _event.sender
    const parsed = validateSaveRequest(raw)
    if (!parsed.ok) return { ok: false, code: 'UNKNOWN', message: ERROR_MESSAGES.INVALID_REQUEST }
    const request = parsed.value
    const record = ctx.registry.get(request.docId)
    if (!record) return { ok: false, code: 'UNKNOWN', message: ERROR_MESSAGES.INVALID_REQUEST }
    if (request.format !== record.format)
      return { ok: false, code: 'UNKNOWN', message: ERROR_MESSAGES.INVALID_REQUEST }

    if (!record.path) {
      return saveAsFlow(ctx, request.docId, request.content, request.eol, request.bom)
    }

    try {
      await ctx.files.assertDocumentTarget(record.path)
    } catch {
      return { ok: false, code: 'UNKNOWN', message: t('formatMismatch') }
    }

    try {
      const stat = await ctx.files.statStrict(record.path)
      if (stat.exists && request.expectedMtimeMs !== null && stat.mtimeMs !== request.expectedMtimeMs) {
        const disk = await ctx.watcher.readSnapshot(request.docId, () =>
          diskSnapshot(ctx, record.path!, record.format)
        )
        return {
          ok: false,
          code: 'CONFLICT',
          message: ERROR_MESSAGES.SAVE_CONFLICT,
          conflict: disk
        }
      }
      if (stat.exists && request.expectedHash) {
        let hash: string | null = null
        try {
          hash = await ctx.files.hashFileStrict(record.path)
        } catch (error) {
          // stat видел файл, но hash прочитал ENOENT — файл исчез между
          // проверками. Это подтверждённое отсутствие: пересоздаём файл
          // (спецификация §7.3), а не возвращаем SAVE_UNKNOWN.
          if (!(error instanceof AppError && error.code === 'OPEN_NOT_FOUND')) throw error
        }
        if (hash !== null && hash !== request.expectedHash) {
          const disk = await ctx.watcher.readSnapshot(request.docId, () =>
            diskSnapshot(ctx, record.path!, record.format)
          )
          return {
            ok: false,
            code: 'CONFLICT',
            message: ERROR_MESSAGES.SAVE_CONFLICT,
            conflict: disk
          }
        }
      }
    } catch (error) {
      ctx.logger.error('doc.save_check_failed', {
        code: error instanceof AppError ? error.code : 'UNKNOWN'
      })
      return { ok: false, ...saveFailure(error) }
    }

    let write: LocalWrite | undefined
    let finishMutation: (() => void) | undefined
    const savedPath = record.path
    const displayPath = record.displayPath ?? savedPath
    try {
      if (!ctx.canMutate(owner)) return { ok: false, canceled: true }
      finishMutation = ctx.beginMutation(owner)
      write = await ctx.watcher.beginWrite(
        request.docId,
        savedPath,
        { ...record, format: record.format },
        sha256(encodeContent(request.content, request.eol, request.bom, record.format))
      )
      const target = write.target
      if (write.entry.unverified || target === undefined)
        return { ok: false, code: 'UNKNOWN', message: ERROR_MESSAGES.SAVE_UNKNOWN }
      if (!ctx.canMutate(owner)) return { ok: false, canceled: true }
      // После Keep ожидаемая версия приходит из renderer, а не из registry или истории событий.
      if (
        target &&
        ((request.expectedHash !== null && target.file.hash !== request.expectedHash) ||
          (request.expectedMtimeMs !== null && target.file.mtimeMs !== request.expectedMtimeMs))
      ) {
        return {
          ok: false,
          code: 'CONFLICT',
          message: ERROR_MESSAGES.SAVE_CONFLICT,
          conflict: { ...diskSnapshotFromFile(savedPath, target.file), observation: target.observation }
        }
      }
      const written = await ctx.files.writeAtomic(
        savedPath,
        request.content,
        request.eol,
        request.bom,
        record.format,
        ctx.watcher.replacementGuard(write, target?.file ?? null)
      )
      ctx.registry.updateAfterSave(request.docId, {
        path: savedPath,
        displayPath,
        mtimeMs: written.mtimeMs,
        size: written.size,
        hash: written.hash,
        readOnly: false
      })
      const watch = await finishWrite(ctx, request.docId, write, true)
      write = undefined
      ctx.logger.info('doc.save', { docId: request.docId.slice(0, 8), size: written.size })
      return {
        ok: true,
        watch,
        path: displayPath,
        mtimeMs: written.mtimeMs,
        size: written.size,
        hash: written.hash,
        eol: request.eol,
        bom: request.bom
      }
    } catch (error) {
      if (error instanceof AppError && error.code === 'SAVE_CONFLICT') {
        const conflict = await ctx.watcher.readSnapshot(request.docId, () =>
          diskSnapshot(ctx, savedPath, record.format)
        )
        return { ok: false, code: 'CONFLICT', message: error.message, conflict }
      }
      ctx.logger.error('doc.save_failed', {
        code: error instanceof AppError ? error.code : 'UNKNOWN'
      })
      return { ok: false, ...saveFailure(error) }
    } finally {
      try {
        if (write) await finishWrite(ctx, request.docId, write, false)
      } finally {
        finishMutation?.()
      }
    }
  })

  handleSerialized(IPC.docSaveAs, async (_event, raw: unknown): Promise<SaveResult> => {
    const parsed = validateSaveAsRequest(raw)
    if (!parsed.ok) return { ok: false, code: 'UNKNOWN', message: ERROR_MESSAGES.INVALID_REQUEST }
    const request = parsed.value
    if (!ctx.registry.get(request.docId) || ctx.registry.get(request.docId)?.format !== request.format) {
      return { ok: false, code: 'UNKNOWN', message: ERROR_MESSAGES.INVALID_REQUEST }
    }
    return saveAsFlow(ctx, request.docId, request.content, request.eol, request.bom, request.suggestedName)
  })

  ipcMain.handle(IPC.docReadDisk, async (_event, raw: unknown): Promise<DiskSnapshot | null> => {
    const request = raw as { docId?: unknown } | undefined
    const parsed = validateDocId(request?.docId)
    if (!parsed.ok) return null
    const record = ctx.registry.get(parsed.value)
    if (!record?.path) return null
    return diskSnapshot(ctx, record.path, record.format)
  })

  handleSerialized(IPC.docClose, async (_event, raw: unknown) => {
    const request = raw as { docId?: unknown; discard?: unknown } | undefined
    const parsed = validateDocId(request?.docId)
    if (!parsed.ok) return
    const finish = ctx.beginMutation(_event.sender)
    try {
      if (request?.discard !== false) await ctx.recovery.drop(parsed.value)
      ctx.watcher.unwatch(parsed.value)
      ctx.registry.remove(parsed.value)
      ctx.logger.info('doc.close', { docId: parsed.value.slice(0, 8) })
    } finally {
      finish()
    }
  })

  ipcMain.handle(IPC.docSetDirty, (_event, raw: unknown) => {
    const request = raw as { docId?: unknown; dirty?: unknown } | undefined
    const parsed = validateDocId(request?.docId)
    if (!parsed.ok || typeof request?.dirty !== 'boolean') return
    ctx.registry.setDirty(parsed.value, request.dirty)
  })

  ipcMain.handle(IPC.docStat, async (_event, raw: unknown) => {
    const request = raw as { docId?: unknown } | undefined
    const parsed = validateDocId(request?.docId)
    if (!parsed.ok) return { exists: false, mtimeMs: null, size: null, hash: null }
    const record = ctx.registry.get(parsed.value)
    if (!record?.path) return { exists: false, mtimeMs: null, size: null, hash: null }
    const stat = await ctx.files.stat(record.path)
    const hash = stat.exists ? await ctx.files.hashFile(record.path) : null
    return { ...stat, hash }
  })
}

export async function readDisk(ctx: AppContext, docId: string): Promise<DiskSnapshot | null> {
  const record = ctx.registry.get(docId)
  if (!record?.path) return null
  return diskSnapshot(ctx, record.path, record.format)
}

export { openDocument, diskSnapshot }

export async function rebindDocument(
  ctx: AppContext,
  docId: string,
  target: string,
  identity?: TextFileData['identity'],
  observed?: TextFileData
): Promise<DiskSnapshot | null> {
  const owner = ctx.getWindow()?.webContents
  const record = ctx.registry.get(docId)
  if (!record) return null
  if (!validateOpenPath(target, process.platform).ok) return null
  try {
    await ctx.files.assertDocumentTarget(target)
  } catch {
    return null
  }
  let current: TextFileData | null
  try {
    current = await ctx.files.readTextFile(target)
  } catch (error) {
    // Подтверждённый watcher'ом кандидат нельзя превращать в missing только
    // из-за неустойчивого повторного чтения — вызывающий повторит попытку.
    if (error instanceof AppError && error.code === 'OPEN_NOT_FOUND') current = null
    else if (error instanceof AppError) throw error
    else throw new AppError('OPEN_READ_FAILED')
  }
  if (!ctx.canMutate(owner)) return null
  const file = observed ?? current
  if (!file || file.format !== record.format) return null
  if (/\.md$/i.test(file.realPath)) return null
  if (
    identity &&
    (!current ||
      current.identity.dev !== identity.dev ||
      current.identity.ino !== identity.ino ||
      current.identity.nlink !== 1)
  )
    return null
  const release = ctx.registry.reserve(file.realPath, docId)
  if (!release) return null
  try {
    ctx.registry.updateFromFile(docId, file, target)
    const observation = ctx.watcher.watch(docId, file.realPath, {
      format: record.format,
      hash: file.hash,
      mtimeMs: file.mtimeMs,
      size: file.size,
      identity: file.identity
    })
    return {
      observation,
      exists: true,
      path: target,
      content: file.content,
      format: file.format,
      eol: file.eol,
      bom: file.bom,
      hash: file.hash,
      mtimeMs: file.mtimeMs,
      size: file.size,
      readOnly: file.readOnly
    }
  } finally {
    release()
  }
}

/** Утилита для тестов и сценария «открыть дисковую копию»: basename без расширения. */
export function defaultExportName(documentName: string, extension: string): string {
  const withoutExt = documentName.replace(/\.(mmd|mermaid)$/i, '')
  return `${withoutExt || 'diagram'}.${extension}`
}
