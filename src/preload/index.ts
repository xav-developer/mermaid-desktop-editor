import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { RENDER_IPC, type RenderRequest, type RenderOutcome } from '@shared/render'
import type {
  ExplorerState,
  ExplorerRootResult,
  ExplorerRemoveResult,
  ExplorerDirectoryRequest,
  ExplorerListing,
  ExplorerInvalidation,
  ExplorerSubscriptions,
  ExplorerExternalResult
} from '@shared/explorer'
import {
  IPC,
  EVENTS,
  type AppInfo,
  type CloseResponse,
  type ConfirmDiscardRequest,
  type ConfirmUnsavedRequest,
  type ConfirmUnsavedResult,
  type ConflictDialogRequest,
  type ConflictDialogResult,
  type DeepPartial,
  type DialogErrorRequest,
  type DiskSnapshot,
  type DocCloseRequest,
  type DocumentSnapshot,
  type DocumentFormat,
  type ExportResult,
  type ExportSvgRequest,
  type FileAppearedEvent,
  type FileChangedEvent,
  type FileReboundEvent,
  type FileMissingEvent,
  type FileWatchErrorEvent,
  type MenuCommand,
  type OpenPathRequest,
  type RecoveryEntry,
  type RecoveryEntryMeta,
  type RecoveryWriteRequest,
  type RecoveryWriteResult,
  type SaveAsRequest,
  type SaveRequest,
  type SaveResult,
  type SessionState,
  type Settings
} from '@shared/ipc'

type Unsubscribe = () => void

function subscribe<T>(channel: string, callback: (payload: T) => void): Unsubscribe {
  const listener = (_event: IpcRendererEvent, payload: T): void => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api = {
  explorer: {
    state: (): Promise<ExplorerState> => ipcRenderer.invoke(IPC.explorerState),
    choose: (): Promise<ExplorerRootResult> => ipcRenderer.invoke(IPC.explorerChoose),
    remove: (rootId: string): Promise<ExplorerRemoveResult> => ipcRenderer.invoke(IPC.explorerRemove, rootId),
    retry: (rootId: string): Promise<ExplorerRootResult> => ipcRenderer.invoke(IPC.explorerRetry, rootId),
    read: (request: ExplorerDirectoryRequest): Promise<ExplorerListing> =>
      ipcRenderer.invoke(IPC.explorerRead, request),
    subscribe: (request: ExplorerSubscriptions): Promise<void> =>
      ipcRenderer.invoke(IPC.explorerSubscribe, request),
    preferences: (patch: { visible?: boolean; width?: number }): Promise<ExplorerState> =>
      ipcRenderer.invoke(IPC.explorerPreferences, patch),
    external: (paths: string[]): Promise<ExplorerExternalResult> =>
      ipcRenderer.invoke(IPC.explorerExternal, paths),
    classify: (path: string): Promise<boolean | 'timeout'> => ipcRenderer.invoke(IPC.explorerClassify, path),
    addPath: (path: string): Promise<ExplorerRootResult> => ipcRenderer.invoke(IPC.explorerAddPath, path),
    identity: (docId: string | null): Promise<string | null> =>
      ipcRenderer.invoke(IPC.explorerIdentity, docId),
    onChanged: (cb: (event: ExplorerInvalidation) => void): Unsubscribe =>
      subscribe(EVENTS.explorerChanged, cb)
  },
  render: {
    run: (request: Omit<RenderRequest, 'id'>): Promise<RenderOutcome> =>
      ipcRenderer.invoke(RENDER_IPC.run, request),
    cancel: (kind: 'preview' | 'export'): Promise<void> => ipcRenderer.invoke(RENDER_IPC.cancel, kind)
  },
  app: {
    ready: (): Promise<void> => ipcRenderer.invoke(IPC.appReady),
    onOpenPaths: (cb: (paths: string[]) => void): Unsubscribe => subscribe(EVENTS.openPaths, cb),
    getInfo: (): Promise<AppInfo> => ipcRenderer.invoke(IPC.appGetInfo),
    getSettings: (): Promise<Settings> => ipcRenderer.invoke(IPC.appGetSettings),
    updateSettings: (patch: DeepPartial<Settings>): Promise<Settings> =>
      ipcRenderer.invoke(IPC.appUpdateSettings, patch),
    clearRecentFiles: (): Promise<void> => ipcRenderer.invoke(IPC.appClearRecentFiles),
    getSession: (): Promise<SessionState> => ipcRenderer.invoke(IPC.appGetSession),
    setSession: (session: SessionState): Promise<void> => ipcRenderer.invoke(IPC.appSetSession, session),
    setDirtyCount: (dirtyCount: number): Promise<void> =>
      ipcRenderer.invoke(IPC.appSetDirtyCount, { dirtyCount }),
    respondClose: (action: CloseResponse['action']): Promise<void> =>
      ipcRenderer.invoke(IPC.appCloseResponse, { action }),
    showAbout: (): Promise<void> => ipcRenderer.invoke(IPC.appShowAbout),
    onMenuCommand: (cb: (command: MenuCommand) => void): Unsubscribe =>
      subscribe<MenuCommand>(EVENTS.menuCommand, cb),
    onCloseRequest: (cb: () => void): Unsubscribe => subscribe<void>(EVENTS.requestClose, cb),
    onThemeChanged: (cb: (theme: 'light' | 'dark') => void): Unsubscribe =>
      subscribe<'light' | 'dark'>(EVENTS.themeChanged, cb)
  },
  doc: {
    droppedPath: (file: File): string => webUtils.getPathForFile(file),
    create: (options?: { content?: string; format?: DocumentFormat }): Promise<DocumentSnapshot> =>
      ipcRenderer.invoke(IPC.docNew, options ?? {}),
    openDialog: (options?: { multi?: boolean }): Promise<DocumentSnapshot[]> =>
      ipcRenderer.invoke(IPC.docOpenDialog, options ?? {}),
    openPath: (request: OpenPathRequest): Promise<DocumentSnapshot | null> =>
      ipcRenderer.invoke(IPC.docOpenPath, request),
    save: (request: SaveRequest): Promise<SaveResult> => ipcRenderer.invoke(IPC.docSave, request),
    saveAs: (request: SaveAsRequest): Promise<SaveResult> => ipcRenderer.invoke(IPC.docSaveAs, request),
    readDisk: (docId: string): Promise<DiskSnapshot | null> => ipcRenderer.invoke(IPC.docReadDisk, { docId }),
    rebind: (docId: string): Promise<DiskSnapshot | null> => ipcRenderer.invoke(IPC.docRebind, { docId }),
    onRebound: (cb: (event: FileReboundEvent) => void): Unsubscribe =>
      subscribe<FileReboundEvent>(EVENTS.fileRebound, cb),
    close: (request: DocCloseRequest): Promise<void> => ipcRenderer.invoke(IPC.docClose, request),
    setDirty: (docId: string, dirty: boolean): Promise<void> =>
      ipcRenderer.invoke(IPC.docSetDirty, { docId, dirty }),
    stat: (
      docId: string
    ): Promise<{ exists: boolean; mtimeMs: number | null; size: number | null; hash: string | null }> =>
      ipcRenderer.invoke(IPC.docStat, { docId }),
    onChanged: (cb: (event: FileChangedEvent) => void): Unsubscribe =>
      subscribe<FileChangedEvent>(EVENTS.fileChanged, cb),
    onMissing: (cb: (event: FileMissingEvent) => void): Unsubscribe =>
      subscribe<FileMissingEvent>(EVENTS.fileMissing, cb),
    onAppeared: (cb: (event: FileAppearedEvent) => void): Unsubscribe =>
      subscribe<FileAppearedEvent>(EVENTS.fileAppeared, cb),
    onWatchError: (cb: (event: FileWatchErrorEvent) => void): Unsubscribe =>
      subscribe<FileWatchErrorEvent>(EVENTS.fileWatchError, cb)
  },
  dialog: {
    confirmUnsaved: (request: ConfirmUnsavedRequest): Promise<ConfirmUnsavedResult> =>
      ipcRenderer.invoke(IPC.dialogConfirmUnsaved, request),
    conflict: (request: ConflictDialogRequest): Promise<ConflictDialogResult> =>
      ipcRenderer.invoke(IPC.dialogConflict, request),
    confirmDiscard: (request: ConfirmDiscardRequest): Promise<boolean> =>
      ipcRenderer.invoke(IPC.dialogConfirmDiscard, request),
    error: (request: DialogErrorRequest): Promise<void> => ipcRenderer.invoke(IPC.dialogError, request)
  },
  recovery: {
    list: (): Promise<RecoveryEntryMeta[]> => ipcRenderer.invoke(IPC.recoveryList),
    read: (docId: string): Promise<RecoveryEntry | null> => ipcRenderer.invoke(IPC.recoveryRead, { docId }),
    write: (request: RecoveryWriteRequest): Promise<RecoveryWriteResult> =>
      ipcRenderer.invoke(IPC.recoveryWrite, request),
    clear: (docId: string): Promise<void> => ipcRenderer.invoke(IPC.recoveryClear, { docId }),
    drop: (docId: string): Promise<void> => ipcRenderer.invoke(IPC.recoveryDrop, { docId })
  },
  export: {
    clipboard: (image: Pick<ExportSvgRequest, 'svg'>): Promise<{ ok: boolean; message?: string }> =>
      ipcRenderer.invoke(IPC.exportClipboard, image),
    batchStart: (options: { name: string; overwrite: boolean }): Promise<string | null> =>
      ipcRenderer.invoke(IPC.exportBatchStart, options),
    batchWrite: (token: string, index: number, image: Pick<ExportSvgRequest, 'svg'>): Promise<ExportResult> =>
      ipcRenderer.invoke(IPC.exportBatchWrite, { token, index, image }),
    batchEnd: (token: string): Promise<void> => ipcRenderer.invoke(IPC.exportBatchEnd, token),
    svg: (request: ExportSvgRequest): Promise<ExportResult> => ipcRenderer.invoke(IPC.exportSvg, request)
  }
}

export type PreloadApi = typeof api

contextBridge.exposeInMainWorld('api', api)
