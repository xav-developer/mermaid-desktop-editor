/**
 * Валидация payload'ов IPC. Чистые функции без Node.js API.
 * Main обязан вызывать соответствующую проверку до любой операции (спецификация §6.4).
 */

import {
  MAX_CONTENT_CHARS,
  MAX_FILE_BYTES,
  MAX_PNG_BYTES,
  MAX_PNG_SIDE,
  MAX_PREVIEW_ZOOM,
  MAX_RECOVERY_BYTES,
  MAX_SPLIT_RATIO,
  MAX_SUGGESTED_NAME_LENGTH,
  MAX_SVG_BYTES,
  MIN_PREVIEW_ZOOM,
  MIN_SPLIT_RATIO,
  SUPPORTED_EXTENSIONS
} from './constants'
import type { ErrorCode } from './errors'
import { MAX_MARKDOWN_BLOCKS } from './documentView'
import type {
  CloseResponse,
  ConfirmUnsavedRequest,
  ConflictDialogRequest,
  DeepPartial,
  DialogErrorRequest,
  Eol,
  PngBackground,
  PngScale,
  RecoveryWriteRequest,
  SaveAsRequest,
  SaveRequest,
  Settings,
  SessionState,
  DocumentViewState
} from './ipc'

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; code: ErrorCode; message?: string }

export function invalid<T>(code: ErrorCode = 'INVALID_REQUEST'): ValidationResult<T> {
  return { ok: false, code }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const HASH_RE = /^[0-9a-f]{64}$/
// eslint-disable-next-line no-control-regex -- проверка управляющих символов в путях
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

export function isValidHash(value: unknown): value is string {
  return typeof value === 'string' && HASH_RE.test(value)
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function validateDocId(value: unknown): ValidationResult<string> {
  return isUuid(value) ? { ok: true, value } : invalid()
}

export function validateContent(
  value: unknown,
  maxChars: number = MAX_CONTENT_CHARS
): ValidationResult<string> {
  if (typeof value !== 'string') return invalid()
  if (value.length > maxChars) return invalid()
  return { ok: true, value }
}

export function validateEol(value: unknown): ValidationResult<Eol> {
  return value === 'lf' || value === 'crlf' ? { ok: true, value } : invalid()
}

export function validateBoolean(value: unknown): ValidationResult<boolean> {
  return typeof value === 'boolean' ? { ok: true, value } : invalid()
}

/**
 * Проверка пути для открытия. Полная проверка (существование, realpath, размер)
 * выполняется в Main; здесь — только формальная валидность.
 */
export function validateOpenPath(value: unknown, platform: NodeJS.Platform): ValidationResult<string> {
  if (typeof value !== 'string') return invalid()
  const path = value
  if (path.length === 0 || path.length > 4096) return invalid()
  if (CONTROL_CHARS_RE.test(path)) return invalid()
  if (path.includes('\u0000')) return invalid()

  const isWindows = platform === 'win32'
  const absolute = isWindows
    ? /^[a-zA-Z]:[\\/]/.test(path) || /^\\\\[^\\]+\\[^\\]+\\/.test(path)
    : path.startsWith('/')
  if (!absolute) return invalid()

  const normalized = path.replace(/\\/g, '/').toLowerCase()
  const extension = SUPPORTED_EXTENSIONS.find((ext) => normalized.endsWith(ext))
  if (!extension) return invalid()

  // Запрет device-путей Windows.
  if (isWindows && /^\\\\[.?]\\/.test(path)) return invalid()
  return { ok: true, value: path }
}

export function validateSuggestedName(
  value: unknown,
  maxLength = MAX_SUGGESTED_NAME_LENGTH
): ValidationResult<string> {
  if (typeof value !== 'string') return invalid()
  const name = value.trim()
  if (name.length === 0 || name.length > maxLength) return invalid()
  if (name.includes('/') || name.includes('\\')) return invalid()
  if (CONTROL_CHARS_RE.test(name)) return invalid()
  if (name === '.' || name === '..') return invalid()
  return { ok: true, value: name }
}

export function validateSaveRequest(value: unknown): ValidationResult<SaveRequest> {
  if (!isRecord(value)) return invalid()
  if (value.format !== undefined && value.format !== 'mermaid' && value.format !== 'markdown')
    return invalid()
  const docId = validateDocId(value.docId)
  if (!docId.ok) return docId
  const content = validateContent(value.content)
  if (!content.ok) return content
  const eol = validateEol(value.eol)
  if (!eol.ok) return eol
  const bom = validateBoolean(value.bom)
  if (!bom.ok) return bom

  const expectedHash = value.expectedHash
  if (expectedHash !== null && !isValidHash(expectedHash)) return invalid()

  const expectedMtimeMs = value.expectedMtimeMs
  if (expectedMtimeMs !== null && !(isFiniteNumber(expectedMtimeMs) && expectedMtimeMs >= 0)) {
    return invalid()
  }

  if (value.force !== undefined) return invalid()

  return {
    ok: true,
    value: {
      docId: docId.value,
      content: content.value,
      eol: eol.value,
      bom: bom.value,
      expectedHash,
      expectedMtimeMs,
      format: value.format ?? 'mermaid'
    }
  }
}

export function validateSaveAsRequest(value: unknown): ValidationResult<SaveAsRequest> {
  if (!isRecord(value)) return invalid()
  if (value.format !== undefined && value.format !== 'mermaid' && value.format !== 'markdown')
    return invalid()
  const docId = validateDocId(value.docId)
  if (!docId.ok) return docId
  const content = validateContent(value.content)
  if (!content.ok) return content
  const eol = validateEol(value.eol)
  if (!eol.ok) return eol
  const bom = validateBoolean(value.bom)
  if (!bom.ok) return bom

  let suggestedName: string | undefined
  if (value.suggestedName !== undefined) {
    const checked = validateSuggestedName(value.suggestedName)
    if (!checked.ok) return checked
    suggestedName = checked.value
  }

  return {
    ok: true,
    value: {
      docId: docId.value,
      content: content.value,
      eol: eol.value,
      bom: bom.value,
      ...(suggestedName !== undefined ? { suggestedName } : {}),
      format: value.format ?? 'mermaid'
    }
  }
}

export function validateRecoveryWrite(value: unknown): ValidationResult<RecoveryWriteRequest> {
  if (!isRecord(value)) return invalid()
  if (value.format !== undefined && value.format !== 'mermaid' && value.format !== 'markdown')
    return invalid()
  const docId = validateDocId(value.docId)
  if (!docId.ok) return docId
  const content = validateContent(value.content, MAX_RECOVERY_BYTES)
  if (!content.ok) return content
  if (new TextEncoder().encode(content.value).byteLength > MAX_RECOVERY_BYTES) return invalid()
  const eol = validateEol(value.eol)
  if (!eol.ok) return eol
  const bom = validateBoolean(value.bom)
  if (!bom.ok) return bom

  let path: string | null = null
  if (value.path !== null) {
    if (typeof value.path !== 'string' || value.path.length > 4096 || value.path.includes('\u0000')) {
      return invalid()
    }
    path = value.path
  }

  let baseHash: string | null = null
  if (value.baseHash !== null) {
    if (!isValidHash(value.baseHash)) return invalid()
    baseHash = value.baseHash
  }

  let mtimeMs: number | null = null
  if (value.mtimeMs !== null) {
    if (!isFiniteNumber(value.mtimeMs) || value.mtimeMs < 0) return invalid()
    mtimeMs = value.mtimeMs
  }

  return {
    ok: true,
    value: {
      docId: docId.value,
      path,
      content: content.value,
      baseHash,
      ...(validateDocumentView(value.view) ? { view: validateDocumentView(value.view)! } : {}),
      mtimeMs,
      format: value.format ?? 'mermaid',
      eol: eol.value,
      bom: bom.value
    }
  }
}

export function validateSvg(value: unknown): ValidationResult<string> {
  if (typeof value !== 'string') return invalid()
  if (value.length > MAX_SVG_BYTES) return invalid()
  const trimmed = value.trimStart()
  if (!trimmed.startsWith('<?xml') && !trimmed.startsWith('<svg')) return invalid()
  if (!trimmed.includes('<svg')) return invalid()
  if (/<!ENTITY/i.test(value)) return invalid()
  return { ok: true, value }
}

export function validatePng(value: unknown): ValidationResult<Uint8Array> {
  if (!(value instanceof Uint8Array)) return invalid()
  if (value.byteLength < 8 || value.byteLength > MAX_PNG_BYTES) return invalid()
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  for (let i = 0; i < signature.length; i++) {
    if (value[i] !== signature[i]) return invalid()
  }
  return { ok: true, value }
}

export function validatePngScale(value: unknown): ValidationResult<PngScale> {
  return value === 1 || value === 2 || value === 3 ? { ok: true, value } : invalid()
}

export function validatePngBackground(value: unknown): ValidationResult<PngBackground> {
  return value === 'theme' || value === 'white' || value === 'transparent' ? { ok: true, value } : invalid()
}

export function validateConfirmUnsaved(value: unknown): ValidationResult<ConfirmUnsavedRequest> {
  if (!isRecord(value)) return invalid()
  if (typeof value.fileName !== 'string' || value.fileName.length === 0) return invalid()
  if (typeof value.hasPath !== 'boolean') return invalid()
  return { ok: true, value: { fileName: value.fileName, hasPath: value.hasPath } }
}

export function validateConflictDialog(value: unknown): ValidationResult<ConflictDialogRequest> {
  if (!isRecord(value)) return invalid()
  if (typeof value.fileName !== 'string' || value.fileName.length === 0) return invalid()
  return { ok: true, value: { fileName: value.fileName } }
}

export function validateDialogError(value: unknown): ValidationResult<DialogErrorRequest> {
  if (!isRecord(value)) return invalid()
  if (typeof value.title !== 'string' || typeof value.message !== 'string') return invalid()
  if (value.title.length > 200 || value.message.length > 2000) return invalid()
  return { ok: true, value: { title: value.title, message: value.message } }
}

export function validateCloseResponse(value: unknown): ValidationResult<CloseResponse> {
  if (!isRecord(value)) return invalid()
  return value.action === 'close' || value.action === 'cancel'
    ? { ok: true, value: { action: value.action } }
    : invalid()
}

export function validateSessionState(value: unknown): ValidationResult<SessionState> {
  if (!isRecord(value)) return invalid()
  if (!Array.isArray(value.openPaths)) return invalid()
  if (value.openPaths.length > 100) return invalid()
  const openPaths: string[] = []
  for (const entry of value.openPaths) {
    if (typeof entry !== 'string' || entry.length === 0 || entry.length > 4096) return invalid()
    openPaths.push(entry)
  }
  if (value.activePath !== null && typeof value.activePath !== 'string') return invalid()
  const views: NonNullable<SessionState['views']> = []
  if (value.views !== undefined) {
    if (!Array.isArray(value.views) || value.views.length > 100) return invalid()
    for (const entry of value.views) {
      if (!isRecord(entry) || typeof entry.path !== 'string' || !openPaths.includes(entry.path))
        return invalid()
      const view = validateDocumentView(entry.view)
      if (!view) return invalid()
      views.push({ path: entry.path, view })
    }
  }
  return {
    ok: true,
    value: { openPaths, activePath: value.activePath, ...(value.views !== undefined ? { views } : {}) }
  }
}

export function validateDocumentView(value: unknown, nested = false): DocumentViewState | null {
  if (!isRecord(value) || !isRecord(value.cursor) || !isRecord(value.scroll) || !isRecord(value.preview))
    return null
  const { cursor, scroll, preview } = value
  if (
    value.blockIndex !== undefined &&
    (!isFiniteNumber(value.blockIndex) ||
      !Number.isInteger(value.blockIndex) ||
      value.blockIndex < 0 ||
      value.blockIndex >= MAX_MARKDOWN_BLOCKS)
  )
    return null
  if (
    !isFiniteNumber(cursor.line) ||
    !Number.isInteger(cursor.line) ||
    cursor.line < 1 ||
    !isFiniteNumber(cursor.column) ||
    !Number.isInteger(cursor.column) ||
    cursor.column < 1
  )
    return null
  if (!isFiniteNumber(scroll.top) || scroll.top < 0 || !isFiniteNumber(scroll.left) || scroll.left < 0)
    return null
  if (
    (preview.mode !== 'fit' && preview.mode !== 'manual') ||
    !isFiniteNumber(preview.zoom) ||
    preview.zoom < MIN_PREVIEW_ZOOM ||
    preview.zoom > MAX_PREVIEW_ZOOM ||
    !isFiniteNumber(preview.x) ||
    !isFiniteNumber(preview.y)
  )
    return null
  let blocks: DocumentViewState['blocks']
  if (
    !nested &&
    isRecord(value.blocks) &&
    value.blocks.version === 1 &&
    isValidHash(value.blocks.sourceHash) &&
    Number.isSafeInteger(value.blocks.sourceBytes) &&
    typeof value.blocks.sourceBytes === 'number' &&
    value.blocks.sourceBytes >= 0 &&
    value.blocks.sourceBytes <= MAX_FILE_BYTES &&
    Number.isSafeInteger(value.blocks.blockCount) &&
    typeof value.blocks.blockCount === 'number' &&
    value.blocks.blockCount >= 0 &&
    value.blocks.blockCount <= Math.floor((value.blocks.sourceBytes + 1) / 15) &&
    Array.isArray(value.blocks.entries) &&
    value.blocks.entries.length <= value.blocks.blockCount
  ) {
    const entries: NonNullable<DocumentViewState['blocks']>['entries'] = []
    const indices = new Set<number>()
    for (const entry of value.blocks.entries) {
      if (
        !isRecord(entry) ||
        typeof entry.index !== 'number' ||
        !Number.isSafeInteger(entry.index) ||
        entry.index < 0 ||
        entry.index >= value.blocks.blockCount ||
        indices.has(entry.index)
      )
        return null
      const view = validateDocumentView(entry.view, true)
      if (!view) return null
      indices.add(entry.index)
      entries.push({
        index: entry.index,
        view: { cursor: view.cursor, scroll: view.scroll, preview: view.preview }
      })
    }
    blocks = {
      version: 1,
      sourceHash: value.blocks.sourceHash,
      sourceBytes: value.blocks.sourceBytes,
      blockCount: value.blocks.blockCount,
      entries
    }
  }
  return {
    ...(blocks ? { blocks } : {}),
    ...(value.blockIndex !== undefined ? { blockIndex: value.blockIndex as number } : {}),
    cursor: { line: cursor.line, column: cursor.column },
    scroll: { top: scroll.top, left: scroll.left },
    preview: { mode: preview.mode, zoom: preview.zoom, x: preview.x, y: preview.y }
  }
}

export function validateDirtyCount(value: unknown): ValidationResult<number> {
  if (!isRecord(value)) return invalid()
  if (!isFiniteNumber(value.dirtyCount) || value.dirtyCount < 0 || value.dirtyCount > 1000) {
    return invalid()
  }
  return { ok: true, value: Math.round(value.dirtyCount) }
}

/**
 * Валидация частичного обновления настроек: только известные ключи,
 * корректные типы и диапазоны. Неизвестные ключи отбрасываются.
 */
export function validateSettingsPatch(value: unknown): ValidationResult<DeepPartial<Settings>> {
  if (!isRecord(value)) return invalid()
  const patch: DeepPartial<Settings> = {}
  if (value.editor !== undefined) {
    if (!isRecord(value.editor)) return invalid()
    const editor: NonNullable<DeepPartial<Settings>['editor']> = {}
    for (const key of ['fontSize', 'indent'] as const) {
      const n = value.editor[key]
      if (n === undefined) continue
      if (!isFiniteNumber(n)) return invalid()
      editor[key] = Math.round(clamp(n, key === 'fontSize' ? 10 : 1, key === 'fontSize' ? 32 : 8))
    }
    if (value.editor.wrap !== undefined) {
      if (typeof value.editor.wrap !== 'boolean') return invalid()
      editor.wrap = value.editor.wrap
    }
    patch.editor = editor
  }

  if (value.ui !== undefined) {
    if (!isRecord(value.ui)) return invalid()
    const ui: NonNullable<DeepPartial<Settings>['ui']> = {}
    if (value.ui.language !== undefined) {
      if (value.ui.language !== 'ru' && value.ui.language !== 'en') return invalid()
      ui.language = value.ui.language
    }
    if (value.ui.theme !== undefined) {
      if (value.ui.theme !== 'system' && value.ui.theme !== 'light' && value.ui.theme !== 'dark') {
        return invalid()
      }
      ui.theme = value.ui.theme
    }
    if (value.ui.splitRatio !== undefined) {
      const ratio = value.ui.splitRatio
      if (!isFiniteNumber(ratio)) return invalid()
      ui.splitRatio = clamp(ratio, MIN_SPLIT_RATIO, MAX_SPLIT_RATIO)
    }
    if (value.ui.previewZoom !== undefined) {
      const zoom = value.ui.previewZoom
      if (!isFiniteNumber(zoom)) return invalid()
      ui.previewZoom = clamp(zoom, MIN_PREVIEW_ZOOM, MAX_PREVIEW_ZOOM)
    }
    for (const key of ['showEditor', 'showPreview'] as const) {
      if (value.ui[key] !== undefined) {
        if (typeof value.ui[key] !== 'boolean') return invalid()
        ui[key] = value.ui[key]
      }
    }
    if (Object.keys(ui).length > 0) patch.ui = ui
  }

  if (value.export !== undefined) {
    if (!isRecord(value.export)) return invalid()
    const exp: NonNullable<DeepPartial<Settings>['export']> = {}
    if (value.export.pngScale !== undefined) {
      const scale = validatePngScale(value.export.pngScale)
      if (!scale.ok) return scale
      exp.pngScale = scale.value
    }
    if (value.export.pngBackground !== undefined) {
      const bg = validatePngBackground(value.export.pngBackground)
      if (!bg.ok) return bg
      exp.pngBackground = bg.value
    }
    if (Object.keys(exp).length > 0) patch.export = exp
  }

  if (value.window !== undefined) {
    if (!isRecord(value.window)) return invalid()
    const win: NonNullable<DeepPartial<Settings>['window']> = {}
    if (value.window.width !== undefined) {
      if (!isFiniteNumber(value.window.width) || value.window.width < 400) return invalid()
      win.width = Math.round(value.window.width)
    }
    if (value.window.height !== undefined) {
      if (!isFiniteNumber(value.window.height) || value.window.height < 300) return invalid()
      win.height = Math.round(value.window.height)
    }
    if (value.window.x !== undefined) {
      if (!isFiniteNumber(value.window.x)) return invalid()
      win.x = Math.round(value.window.x)
    }
    if (value.window.y !== undefined) {
      if (!isFiniteNumber(value.window.y)) return invalid()
      win.y = Math.round(value.window.y)
    }
    if (value.window.maximized !== undefined) {
      if (typeof value.window.maximized !== 'boolean') return invalid()
      win.maximized = value.window.maximized
    }
    if (Object.keys(win).length > 0) patch.window = win
  }

  return { ok: true, value: patch }
}

export function validateMaxPngSide(width: number, height: number, scale: PngScale): number {
  const maxSide = Math.max(width, height) * scale
  if (maxSide <= MAX_PNG_SIDE) return scale
  const fit = MAX_PNG_SIDE / Math.max(width, height)
  return Math.max(0.05, Math.min(scale, fit))
}

export function isTextLikeFileSize(size: number): boolean {
  return size >= 0 && size <= MAX_FILE_BYTES
}
