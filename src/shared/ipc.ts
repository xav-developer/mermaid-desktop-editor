/**
 * Контракты IPC между Main, Preload и Renderer.
 * Единственный источник правды для имён каналов и типов payload'ов.
 * См. спецификацию §6.
 */

export const IPC = {
  explorerState: 'explorer:state',
  explorerChoose: 'explorer:choose',
  explorerRemove: 'explorer:remove',
  explorerRetry: 'explorer:retry',
  explorerRead: 'explorer:read',
  explorerSubscribe: 'explorer:subscribe',
  explorerPreferences: 'explorer:preferences',
  explorerExternal: 'explorer:external',
  explorerClassify: 'explorer:classify',
  explorerAddPath: 'explorer:addPath',
  explorerIdentity: 'explorer:identity',
  // app
  appGetInfo: 'app:getInfo',
  appReady: 'app:ready',
  appGetSettings: 'app:getSettings',
  appUpdateSettings: 'app:updateSettings',
  appClearRecentFiles: 'app:clearRecentFiles',
  appGetSession: 'app:getSession',
  appSetSession: 'app:setSession',
  appSetDirtyCount: 'app:setDirtyCount',
  appCloseResponse: 'app:closeResponse',
  appShowAbout: 'app:showAbout',

  // doc
  docNew: 'doc:new',
  docOpenDialog: 'doc:openDialog',
  docOpenPath: 'doc:openPath',
  docSave: 'doc:save',
  docSaveAs: 'doc:saveAs',
  docReadDisk: 'doc:readDisk',
  docClose: 'doc:close',
  docSetDirty: 'doc:setDirty',
  docStat: 'doc:stat',
  docRebind: 'doc:rebind',

  // dialogs
  dialogConfirmUnsaved: 'dialog:confirmUnsaved',
  dialogConflict: 'dialog:conflict',
  dialogConfirmDiscard: 'dialog:confirmDiscard',
  dialogError: 'dialog:error',

  // recovery
  recoveryList: 'recovery:list',
  recoveryRead: 'recovery:read',
  recoveryWrite: 'recovery:write',
  recoveryClear: 'recovery:clear',
  recoveryDrop: 'recovery:drop',

  // export
  exportSvg: 'export:svg',
  exportClipboard: 'export:clipboard',
  exportBatchStart: 'export:batchStart',
  exportBatchWrite: 'export:batchWrite',
  exportBatchEnd: 'export:batchEnd'
} as const

export const EVENTS = {
  explorerChanged: 'explorer:changed',
  openPaths: 'app:openPaths',
  fileChanged: 'file:changed',
  fileRebound: 'file:rebound',
  fileMissing: 'file:missing',
  fileAppeared: 'file:appeared',
  fileWatchError: 'file:watchError',
  menuCommand: 'menu:command',
  requestClose: 'app:requestClose',
  themeChanged: 'app:themeChanged'
} as const

export type ThemeMode = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'
export type Eol = 'lf' | 'crlf'
export type DocumentFormat = 'mermaid'

export interface Settings {
  explorer: { rootPaths: string[]; visible: boolean; width: number }
  version: number
  editor: { fontSize: number; wrap: boolean; indent: number }
  ui: {
    language: 'ru' | 'en'
    theme: ThemeMode
    splitRatio: number
    previewZoom: number
    showEditor: boolean
    showPreview: boolean
  }
  window: {
    x?: number
    y?: number
    width: number
    height: number
    maximized: boolean
  }
  session: SessionState
  recentFiles: string[]
  lastMermaidVersion: string
}

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends readonly unknown[] ? T[K] : T[K] extends object ? DeepPartial<T[K]> : T[K]
}

export interface SessionState {
  openPaths: string[]
  activePath: string | null
  views?: Array<{ path: string; view: DocumentViewState }>
}

export interface DocumentViewState {
  blocks?: {
    version: 1
    sourceHash: string
    sourceBytes: number
    blockCount: number
    entries: Array<{ index: number; view: BlockViewState }>
  }
  blockIndex?: number
  cursor: { line: number; column: number }
  scroll: { top: number; left: number }
  preview: { mode: 'fit' | 'manual'; zoom: number; x: number; y: number }
}

export type BlockViewState = Pick<DocumentViewState, 'cursor' | 'scroll' | 'preview'>

export interface AppInfo {
  appVersion: string
  platform: NodeJS.Platform
  arch: string
  electron: string
  chrome: string
  node: string
  mermaidVersion: string
  /** true только при E2E-прогоне (MDE_E2E=1); включает тестовые хуки. */
  e2e: boolean
}

export interface DocumentSnapshot {
  format?: DocumentFormat
  docId: string
  path: string | null
  displayName: string
  content: string
  eol: Eol
  bom: boolean
  mtimeMs: number | null
  size: number | null
  hash: string | null
  readOnly: boolean
}

export interface OpenPathRequest {
  path: string
  /** Не показывать нативный диалог ошибки (восстановление сессии). */
  silent?: boolean
}

export interface DiskSnapshot {
  observation?: FileObservationVersion
  format?: DocumentFormat
  exists: boolean
  path: string
  content: string | null
  eol: Eol
  bom: boolean
  mtimeMs: number | null
  size: number | null
  hash: string | null
  readOnly: boolean
}

export interface SaveRequest {
  format?: DocumentFormat
  docId: string
  content: string
  eol: Eol
  bom: boolean
  expectedHash: string | null
  expectedMtimeMs: number | null
}

export interface SaveAsRequest {
  format?: DocumentFormat
  docId: string
  content: string
  eol: Eol
  bom: boolean
  suggestedName?: string
}

export type SaveErrorCode =
  'EACCES' | 'ENOSPC' | 'EROFS' | 'ENOENT' | 'EISDIR' | 'CONFLICT' | 'TOO_LARGE' | 'UNKNOWN'

export type SaveResult =
  | {
      ok: true
      watch?: SaveWatchResult
      path: string
      mtimeMs: number
      size: number
      hash: string
      eol: Eol
      bom: boolean
    }
  | { ok: false; canceled: true }
  | { ok: false; canceled?: false; code: SaveErrorCode; message: string; conflict?: DiskSnapshot }

export interface FileChangedEvent {
  observation?: FileObservationVersion
  format?: DocumentFormat
  path?: string
  docId: string
  content: string
  mtimeMs: number
  size: number
  hash: string
  eol: Eol
  bom: boolean
}

export interface FileReboundEvent {
  observation?: FileObservationVersion
  docId: string
  oldPath: string
  disk: DiskSnapshot
}

export interface FileMissingEvent {
  observation?: FileObservationVersion
  path?: string
  docId: string
  reason: 'deleted' | 'renamed' | 'unavailable'
}

export interface FileAppearedEvent extends DiskSnapshot {
  docId: string
}

/** Порядок наблюдений в текущей Main session, не версия файловой системы. */
export interface FileObservationVersion {
  binding: number
  version: number
}

export type FileObservation =
  | { type: 'changed'; event: FileChangedEvent }
  | { type: 'appeared'; event: FileAppearedEvent }
  | { type: 'missing'; event: FileMissingEvent }
  | { type: 'rebound'; event: FileReboundEvent }

export interface SaveWatchResult extends FileObservationVersion {
  events: FileObservation[]
}

export interface FileWatchErrorEvent {
  docId: string
  message: string
}

export interface RecoveryEntryMeta {
  restorable?: boolean
  recoveryPath?: string
  docId: string
  path: string | null
  displayName: string
  savedAt: number
  size: number
}

export interface RecoveryEntry extends RecoveryEntryMeta {
  view?: DocumentViewState
  /** Read-side compatibility: неизвестный legacy format не становится live-документом. */
  format?: string
  content: string
  baseHash: string | null
  mtimeMs: number | null
  eol: Eol
  bom: boolean
  sequence: number
}

export interface RecoveryWriteRequest {
  view?: DocumentViewState
  format?: DocumentFormat
  docId: string
  path: string | null
  content: string
  baseHash: string | null
  mtimeMs: number | null
  eol: Eol
  bom: boolean
}

export type RecoveryWriteResult =
  { ok: true } | { ok: false; code: 'INVALID_REQUEST' | 'TOO_LARGE' | 'WRITE_FAILED' }

export type ExportResult =
  | {
      ok: true
      path: string
      size: number
      skipped?: boolean
    }
  | { ok: false; canceled: true }
  | { ok: false; canceled?: false; code: string; message: string }

export interface ExportSvgRequest {
  suggestedName: string
  svg: string
}

export type MenuCommandId =
  | 'file.openFolder'
  | 'file.new'
  | 'file.open'
  | 'file.openRecent'
  | 'file.save'
  | 'file.saveAll'
  | 'file.closeOthers'
  | 'file.closeSaved'
  | 'file.saveAs'
  | 'file.closeTab'
  | 'edit.undo'
  | 'edit.redo'
  | 'edit.cut'
  | 'edit.copy'
  | 'edit.paste'
  | 'edit.selectAll'
  | 'edit.find'
  | 'edit.replace'
  | 'view.zoomIn'
  | 'view.zoomOut'
  | 'view.zoomReset'
  | 'view.fit'
  | 'view.toggleTheme'
  | 'view.language'
  | 'view.toggleEditor'
  | 'view.togglePreview'
  | 'help.shortcuts'
  | 'help.about'

export interface MenuCommand {
  command: MenuCommandId
  payload?: unknown
}

export interface ConfirmUnsavedRequest {
  fileName: string
  hasPath: boolean
}

export type ConfirmUnsavedResult = 'save' | 'discard' | 'cancel'

export interface ConflictDialogRequest {
  fileName: string
}

export type ConflictDialogResult = 'reload' | 'keep' | 'openCopy'

export interface ConfirmDiscardRequest {
  fileName: string
}

export interface DialogErrorRequest {
  title: string
  message: string
}

export interface SetDirtyRequest {
  docId: string
  dirty: boolean
}

export interface CloseResponse {
  action: 'close' | 'cancel'
}

export interface DocCloseRequest {
  docId: string
  /** true — закрыть без сохранения и удалить recovery-снимок */
  discard?: boolean
}
