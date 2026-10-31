import { computed, reactive, type ComputedRef } from 'vue'
import type {
  DiskSnapshot,
  Eol,
  FileAppearedEvent,
  FileChangedEvent,
  FileMissingEvent,
  RecoveryEntry,
  SaveResult
} from '@shared/ipc'
import type { PreloadApi } from '../../../preload/index'

export type SaveState = 'clean' | 'dirty' | 'saving' | 'error'
export type DiskState = 'ok' | 'external-change' | 'deleted' | 'unavailable'

export interface RenderError {
  message: string
  line?: number
}

export interface RenderState {
  kind: 'idle' | 'rendering' | 'ok' | 'error' | 'timeout'
  svg: string | null
  diagramType: string | null
  error: RenderError | null
  width: number
  height: number
  ms: number
  stale: boolean
}

export interface DocumentTab {
  docId: string
  path: string | null
  displayName: string
  content: string
  savedContent: string
  eol: Eol
  bom: boolean
  baseHash: string | null
  mtimeMs: number | null
  saveState: SaveState
  diskState: DiskState
  pendingDisk: DiskSnapshot | null
  readOnly: boolean
  errorMessage: string | null
  forceSave: boolean
  render: RenderState
  cursor: { line: number; column: number }
  recoveryTimer: ReturnType<typeof setTimeout> | null
  lastRecoveryAt: number
}

export interface DocumentStore {
  state: { tabs: DocumentTab[]; activeId: string | null }
  active: ComputedRef<DocumentTab | null>
  dirtyCount: ComputedRef<number>
  createNew: (content?: string) => Promise<DocumentTab>
  openDialog: () => Promise<void>
  openPath: (path: string, silent?: boolean) => Promise<DocumentTab | null>
  setContent: (docId: string, content: string) => void
  setCursor: (docId: string, cursor: { line: number; column: number }) => void
  save: (docId: string) => Promise<boolean>
  saveAs: (docId: string) => Promise<boolean>
  close: (docId: string) => Promise<boolean>
  closeAll: () => Promise<boolean>
  activate: (docId: string) => void
  handleChanged: (event: FileChangedEvent) => Promise<void>
  handleMissing: (event: FileMissingEvent) => void
  handleAppeared: (event: FileAppearedEvent) => Promise<void>
  resolveConflict: (docId: string, action: 'reload' | 'keep' | 'openCopy') => Promise<void>
  setRender: (docId: string, patch: Partial<RenderState>) => void
  applyExternalContent: (docId: string, disk: DiskSnapshot) => void
  insertExternalContent: (content: string, name: string) => Promise<DocumentTab>
  restoreRecovery: (entry: RecoveryEntry) => Promise<DocumentTab>
  sessionPaths: () => { openPaths: string[]; activePath: string | null }
  findTab: (docId: string) => DocumentTab | undefined
}

function emptyRender(): RenderState {
  return {
    kind: 'idle',
    svg: null,
    diagramType: null,
    error: null,
    width: 0,
    height: 0,
    ms: 0,
    stale: false
  }
}

function basename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  const index = normalized.lastIndexOf('/')
  return index === -1 ? normalized : normalized.slice(index + 1)
}

function tabFromSnapshot(snapshot: {
  docId: string
  path: string | null
  displayName: string
  content: string
  eol: Eol
  bom: boolean
  hash: string | null
  mtimeMs: number | null
  readOnly: boolean
}): DocumentTab {
  return {
    docId: snapshot.docId,
    path: snapshot.path,
    displayName: snapshot.displayName,
    content: snapshot.content,
    savedContent: snapshot.content,
    eol: snapshot.eol,
    bom: snapshot.bom,
    baseHash: snapshot.hash,
    mtimeMs: snapshot.mtimeMs,
    saveState: 'clean',
    diskState: 'ok',
    pendingDisk: null,
    readOnly: snapshot.readOnly,
    errorMessage: null,
    forceSave: false,
    render: emptyRender(),
    cursor: { line: 1, column: 1 },
    recoveryTimer: null,
    lastRecoveryAt: 0
  }
}

export function createDocumentStore(api: PreloadApi): DocumentStore {
  const state = reactive<{ tabs: DocumentTab[]; activeId: string | null }>({
    tabs: [],
    activeId: null
  })

  const active = computed(() => state.tabs.find((tab) => tab.docId === state.activeId) ?? null)
  const dirtyCount = computed(
    () => state.tabs.filter((tab) => tab.saveState !== 'clean' || tab.diskState !== 'ok').length
  )

  const findTab = (docId: string): DocumentTab | undefined => state.tabs.find((tab) => tab.docId === docId)

  const pushTab = (tab: DocumentTab): DocumentTab => {
    state.tabs.push(tab)
    state.activeId = tab.docId
    return tab
  }

  const createNew = async (content = ''): Promise<DocumentTab> => {
    const snapshot = await api.doc.create({ content })
    return pushTab(tabFromSnapshot(snapshot))
  }

  const openPath = async (path: string, silent = false): Promise<DocumentTab | null> => {
    const existing = state.tabs.find((tab) => tab.path === path)
    if (existing) {
      state.activeId = existing.docId
      return existing
    }
    const snapshot = await api.doc.openPath({ path, silent })
    if (!snapshot) return null
    const already = state.tabs.find((tab) => tab.docId === snapshot.docId)
    if (already) {
      state.activeId = already.docId
      return already
    }
    const tab = tabFromSnapshot(snapshot)
    state.tabs.push(tab)
    state.activeId = tab.docId
    return tab
  }

  const openDialog = async (): Promise<void> => {
    const snapshots = await api.doc.openDialog({ multi: true })
    for (const snapshot of snapshots) {
      if (state.tabs.some((tab) => tab.docId === snapshot.docId)) {
        state.activeId = snapshot.docId
        continue
      }
      const tab = tabFromSnapshot(snapshot)
      state.tabs.push(tab)
      state.activeId = tab.docId
    }
  }

  const scheduleRecovery = (tab: DocumentTab): void => {
    if (tab.content.length > 5 * 1024 * 1024) return
    if (tab.recoveryTimer) clearTimeout(tab.recoveryTimer)
    const now = Date.now()
    const delay = Math.max(1500, tab.lastRecoveryAt + 10_000 - now)
    tab.recoveryTimer = setTimeout(() => {
      tab.recoveryTimer = null
      tab.lastRecoveryAt = Date.now()
      void api.recovery
        .write({
          docId: tab.docId,
          path: tab.path,
          content: tab.content,
          baseHash: tab.baseHash,
          mtimeMs: tab.mtimeMs,
          eol: tab.eol,
          bom: tab.bom
        })
        .catch(() => undefined)
    }, delay)
  }

  const setContent = (docId: string, content: string): void => {
    const tab = findTab(docId)
    if (!tab || tab.content === content) return
    tab.content = content
    tab.saveState = content === tab.savedContent ? 'clean' : 'dirty'
    void api.doc.setDirty(docId, tab.saveState !== 'clean')
    if (tab.saveState === 'dirty') scheduleRecovery(tab)
  }

  const setCursor = (docId: string, cursor: { line: number; column: number }): void => {
    const tab = findTab(docId)
    if (tab) tab.cursor = cursor
  }

  const applySaveSuccess = (tab: DocumentTab, result: Extract<SaveResult, { ok: true }>): void => {
    tab.path = result.path
    tab.displayName = basename(result.path)
    tab.savedContent = tab.content
    tab.baseHash = result.hash
    tab.mtimeMs = result.mtimeMs
    tab.saveState = 'clean'
    tab.diskState = 'ok'
    tab.pendingDisk = null
    tab.forceSave = false
    tab.errorMessage = null
    if (tab.recoveryTimer) {
      clearTimeout(tab.recoveryTimer)
      tab.recoveryTimer = null
    }
    void api.recovery.drop(tab.docId).catch(() => undefined)
    void api.doc.setDirty(tab.docId, false)
  }

  const save = async (docId: string): Promise<boolean> => {
    const tab = findTab(docId)
    if (!tab) return false
    if (!tab.path) return saveAs(docId)
    tab.saveState = 'saving'
    const result = await api.doc.save({
      docId: tab.docId,
      content: tab.content,
      eol: tab.eol,
      bom: tab.bom,
      expectedHash: tab.baseHash,
      expectedMtimeMs: tab.mtimeMs,
      ...(tab.forceSave ? { force: true } : {})
    })
    if (result.ok) {
      applySaveSuccess(tab, result)
      return true
    }
    if ('canceled' in result && result.canceled) {
      tab.saveState = tab.content === tab.savedContent ? 'clean' : 'dirty'
      return false
    }
    if (!('canceled' in result) && result.code === 'CONFLICT') {
      tab.saveState = 'dirty'
      tab.pendingDisk = result.conflict ?? null
      tab.diskState = 'external-change'
      return false
    }
    tab.saveState = 'error'
    tab.errorMessage = 'message' in result ? result.message : 'Не удалось сохранить файл.'
    return false
  }

  const saveAs = async (docId: string): Promise<boolean> => {
    const tab = findTab(docId)
    if (!tab) return false
    tab.saveState = 'saving'
    const result = await api.doc.saveAs({
      docId: tab.docId,
      content: tab.content,
      eol: tab.eol,
      bom: tab.bom,
      suggestedName: tab.displayName
    })
    if (result.ok) {
      applySaveSuccess(tab, result)
      return true
    }
    if ('canceled' in result && result.canceled) {
      tab.saveState = tab.content === tab.savedContent ? 'clean' : 'dirty'
      return false
    }
    tab.saveState = 'error'
    tab.errorMessage = 'message' in result ? result.message : 'Не удалось сохранить файл.'
    return false
  }

  const closeTabInternal = async (tab: DocumentTab, discard: boolean): Promise<void> => {
    if (tab.recoveryTimer) clearTimeout(tab.recoveryTimer)
    await api.doc.close({ docId: tab.docId, discard })
    const index = state.tabs.findIndex((item) => item.docId === tab.docId)
    if (index >= 0) state.tabs.splice(index, 1)
    if (state.activeId === tab.docId) {
      const next = state.tabs[index] ?? state.tabs[index - 1] ?? null
      state.activeId = next ? next.docId : null
    }
  }

  const close = async (docId: string): Promise<boolean> => {
    const tab = findTab(docId)
    if (!tab) return true
    if (tab.saveState !== 'clean') {
      const choice = await api.dialog.confirmUnsaved({
        fileName: tab.displayName,
        hasPath: Boolean(tab.path)
      })
      if (choice === 'cancel') return false
      if (choice === 'save') {
        const saved = await save(tab.docId)
        if (!saved) return false
      } else {
        await closeTabInternal(tab, true)
        return true
      }
    }
    await closeTabInternal(tab, true)
    return true
  }

  const closeAll = async (): Promise<boolean> => {
    for (const tab of [...state.tabs]) {
      if (tab.saveState !== 'clean') {
        const choice = await api.dialog.confirmUnsaved({
          fileName: tab.displayName,
          hasPath: Boolean(tab.path)
        })
        if (choice === 'cancel') return false
        if (choice === 'save') {
          const saved = await save(tab.docId)
          if (!saved) return false
        }
      }
    }
    for (const tab of [...state.tabs]) {
      await closeTabInternal(tab, true)
    }
    return true
  }

  const activate = (docId: string): void => {
    if (state.tabs.some((tab) => tab.docId === docId)) state.activeId = docId
  }

  const applyExternalContent = (docId: string, disk: DiskSnapshot): void => {
    const tab = findTab(docId)
    if (!tab || disk.content === null) return
    tab.content = disk.content
    tab.savedContent = disk.content
    tab.eol = disk.eol
    tab.bom = disk.bom
    tab.baseHash = disk.hash
    tab.mtimeMs = disk.mtimeMs
    tab.saveState = 'clean'
    tab.diskState = 'ok'
    tab.pendingDisk = null
    tab.errorMessage = null
    tab.render.stale = true
    void api.doc.setDirty(docId, false)
  }

  const handleChanged = async (event: FileChangedEvent): Promise<void> => {
    const tab = findTab(event.docId)
    if (!tab) return
    const disk: DiskSnapshot = {
      exists: true,
      path: tab.path ?? '',
      content: event.content,
      eol: event.eol,
      bom: event.bom,
      mtimeMs: event.mtimeMs,
      size: event.size,
      hash: event.hash,
      readOnly: false
    }
    if (tab.saveState === 'clean' && tab.content === tab.savedContent) {
      applyExternalContent(tab.docId, disk)
      return
    }
    tab.diskState = 'external-change'
    tab.pendingDisk = disk
  }

  const handleMissing = (event: FileMissingEvent): void => {
    const tab = findTab(event.docId)
    if (!tab) return
    tab.diskState = event.reason === 'unavailable' ? 'unavailable' : 'deleted'
    tab.pendingDisk = null
  }

  const handleAppeared = async (event: FileAppearedEvent): Promise<void> => {
    const tab = findTab(event.docId)
    if (!tab) return
    if (tab.saveState === 'clean') {
      applyExternalContent(tab.docId, event)
    } else {
      tab.pendingDisk = { ...event, path: tab.path ?? '' }
      tab.diskState = 'external-change'
    }
  }

  const resolveConflict = async (docId: string, action: 'reload' | 'keep' | 'openCopy'): Promise<void> => {
    const tab = findTab(docId)
    if (!tab || !tab.pendingDisk) return
    const disk = tab.pendingDisk
    if (action === 'reload') {
      // Страховочный снимок локальной версии перед потерей правок.
      await api.recovery
        .write({
          docId: tab.docId,
          path: tab.path,
          content: tab.content,
          baseHash: tab.baseHash,
          mtimeMs: tab.mtimeMs,
          eol: tab.eol,
          bom: tab.bom
        })
        .catch(() => undefined)
      applyExternalContent(docId, disk)
      return
    }
    if (action === 'keep') {
      tab.forceSave = true
      tab.diskState = 'external-change'
      return
    }
    if (disk.content !== null) {
      await insertExternalContent(disk.content, `${tab.displayName} (с диска)`)
    }
  }

  const insertExternalContent = async (content: string, name: string): Promise<DocumentTab> => {
    const snapshot = await api.doc.create({ content })
    const tab = pushTab(tabFromSnapshot(snapshot))
    tab.displayName = name
    tab.saveState = 'dirty'
    return tab
  }

  const setRender = (docId: string, patch: Partial<RenderState>): void => {
    const tab = findTab(docId)
    if (!tab) return
    Object.assign(tab.render, patch)
  }

  const restoreRecovery = async (entry: RecoveryEntry): Promise<DocumentTab> => {
    const snapshot = await api.doc.create({ content: entry.content })
    const tab = pushTab(tabFromSnapshot(snapshot))
    if (entry.path) tab.path = null
    tab.displayName = entry.displayName
    tab.eol = entry.eol
    tab.bom = entry.bom
    tab.savedContent = ''
    tab.baseHash = entry.baseHash
    tab.mtimeMs = entry.mtimeMs
    tab.saveState = 'dirty'
    tab.diskState = entry.path ? 'external-change' : 'ok'
    state.activeId = tab.docId
    return tab
  }

  const sessionPaths = (): { openPaths: string[]; activePath: string | null } => {
    const openPaths = state.tabs
      .map((tab) => tab.path)
      .filter((path): path is string => typeof path === 'string')
    const activeTab = active.value
    return { openPaths, activePath: activeTab?.path ?? null }
  }

  return {
    state,
    active,
    dirtyCount,
    createNew,
    openDialog,
    openPath,
    setContent,
    setCursor,
    save,
    saveAs,
    close,
    closeAll,
    activate,
    handleChanged,
    handleMissing,
    handleAppeared,
    resolveConflict,
    setRender,
    applyExternalContent,
    insertExternalContent,
    restoreRecovery,
    sessionPaths,
    findTab
  }
}

let store: DocumentStore | null = null

export function useDocumentStore(api?: PreloadApi): DocumentStore {
  if (!store) {
    if (!api) throw new Error('Document store is not initialized')
    store = createDocumentStore(api)
  }
  return store
}

export function resetDocumentStoreForTests(): void {
  store = null
}
