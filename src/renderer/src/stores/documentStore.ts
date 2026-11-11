import { computed, reactive, type ComputedRef } from 'vue'
import { MAX_RECOVERY_BYTES, RECOVERY_DEBOUNCE_MS, RECOVERY_THROTTLE_MS } from '@shared/constants'
import { SerialQueue } from '@shared/SerialQueue'
import { t } from '../i18n'
import { blockSource, mermaidBlocks, replaceBlock } from '@shared/markdown'
import type { DocumentFormat } from '@shared/ipc'
import type {
  DiskSnapshot,
  Eol,
  FileAppearedEvent,
  FileChangedEvent,
  FileMissingEvent,
  FileReboundEvent,
  RecoveryEntry,
  SaveResult,
  DocumentViewState,
  SessionState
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
  editorRevision: number
  format: DocumentFormat
  selectedBlock: number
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
  errorRevision: number
  confirmedDisk: DiskSnapshot | null
  pending: boolean
  closing: boolean
  recoveryError: 'recoveryOversize' | 'recoveryWriteFailed' | 'recoveryDropFailed' | null
  render: RenderState
  cursor: { line: number; column: number }
  view: DocumentViewState
  recoveryTimer: ReturnType<typeof setTimeout> | null
  lastRecoveryAt: number
  recoveryDeadline: number | null
}

export interface DocumentStore {
  state: { tabs: DocumentTab[]; activeId: string | null }
  active: ComputedRef<DocumentTab | null>
  dirtyCount: ComputedRef<number>
  createNew: (content?: string) => Promise<DocumentTab>
  openDialog: () => Promise<void>
  openPath: (path: string, silent?: boolean, view?: DocumentViewState) => Promise<DocumentTab | null>
  setContent: (docId: string, content: string) => void
  setSource: (docId: string, source: string) => void
  setCursor: (docId: string, cursor: { line: number; column: number }) => void
  save: (docId: string) => Promise<boolean>
  saveAs: (docId: string) => Promise<boolean>
  close: (docId: string) => Promise<boolean>
  closeAll: (beforeRemove?: () => Promise<void>) => Promise<boolean>
  activate: (docId: string) => void
  handleChanged: (event: FileChangedEvent) => Promise<void>
  handleMissing: (event: FileMissingEvent) => void
  handleAppeared: (event: FileAppearedEvent) => Promise<void>
  handleRebound: (event: FileReboundEvent) => void
  chooseFile: (docId: string) => Promise<void>
  resolveConflict: (docId: string, action: 'reload' | 'keep' | 'openCopy') => Promise<void>
  setRender: (docId: string, patch: Partial<RenderState>) => void
  applyExternalContent: (docId: string, disk: DiskSnapshot) => void
  insertExternalContent: (content: string, name: string, format?: DocumentFormat) => Promise<DocumentTab>
  restoreRecovery: (entry: RecoveryEntry) => Promise<DocumentTab>
  sessionPaths: () => SessionState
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
  format?: DocumentFormat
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
    editorRevision: 0,
    format: snapshot.format ?? 'mermaid',
    selectedBlock: 0,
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
    errorRevision: 0,
    confirmedDisk: null,
    pending: false,
    closing: false,
    recoveryError: null,
    render: emptyRender(),
    cursor: { line: 1, column: 1 },
    view: {
      cursor: { line: 1, column: 1 },
      scroll: { top: 0, left: 0 },
      preview: { mode: 'fit', zoom: 1, x: 0, y: 0 }
    },
    recoveryTimer: null,
    lastRecoveryAt: 0,
    recoveryDeadline: null
  }
}

export function createDocumentStore(api: PreloadApi): DocumentStore {
  const operations = new SerialQueue()
  const recoveryOperations = new SerialQueue()
  let admissions = 0
  const admit = async <T>(operation: () => Promise<T>): Promise<T> => {
    admissions++
    try {
      return await operation()
    } finally {
      admissions--
    }
  }
  const state = reactive<{ tabs: DocumentTab[]; activeId: string | null }>({
    tabs: [],
    activeId: null
  })

  const active = computed(() => state.tabs.find((tab) => tab.docId === state.activeId) ?? null)
  const dirtyCount = computed(
    () => state.tabs.filter((tab) => tab.saveState !== 'clean' || tab.diskState !== 'ok').length
  )

  const findTab = (docId: string): DocumentTab | undefined => state.tabs.find((tab) => tab.docId === docId)

  const reportError = (tab: DocumentTab, message: string): void => {
    tab.errorMessage = message
    tab.errorRevision++
  }

  const pushTab = (tab: DocumentTab): DocumentTab => {
    state.tabs.push(tab)
    state.activeId = tab.docId
    return findTab(tab.docId)!
  }

  const createNew = (content = ''): Promise<DocumentTab> =>
    admit(async () => {
      const snapshot = await api.doc.create({ content })
      return pushTab(tabFromSnapshot(snapshot))
    })

  const openPath = async (
    path: string,
    silent = false,
    view?: DocumentViewState
  ): Promise<DocumentTab | null> =>
    admit(async () => {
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
      if (view) {
        tab.view = view
        tab.cursor = view.cursor
        tab.selectedBlock =
          tab.format === 'markdown'
            ? Math.max(0, Math.min(view.blockIndex ?? 0, mermaidBlocks(tab.content).length - 1))
            : 0
        if (tab.format === 'markdown') tab.view.blockIndex = tab.selectedBlock
      }
      state.tabs.push(tab)
      state.activeId = tab.docId
      return findTab(tab.docId)!
    })

  const openDialog = (): Promise<void> =>
    admit(async () => {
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
    })

  const writeRecovery = (tab: DocumentTab): Promise<boolean> => {
    const request = {
      docId: tab.docId,
      path: tab.path,
      content: tab.content,
      baseHash: tab.baseHash,
      format: tab.format,
      mtimeMs: tab.mtimeMs,
      eol: tab.eol,
      bom: tab.bom
    }
    return recoveryOperations.run(tab.docId, async () => {
      if (new TextEncoder().encode(request.content).byteLength > MAX_RECOVERY_BYTES) {
        tab.recoveryError = 'recoveryOversize'
        return false
      }
      try {
        const result = await api.recovery.write(request)
        if (!result.ok) throw new Error(result.code)
        tab.lastRecoveryAt = Date.now()
        tab.recoveryError = null
        return true
      } catch {
        tab.recoveryError = 'recoveryWriteFailed'
        return false
      }
    })
  }

  const cancelRecoveryTimer = (tab: DocumentTab): void => {
    if (tab.recoveryTimer) clearTimeout(tab.recoveryTimer)
    tab.recoveryTimer = null
    tab.recoveryDeadline = null
  }

  const scheduleRecovery = (tab: DocumentTab): void => {
    if (tab.recoveryTimer) clearTimeout(tab.recoveryTimer)
    const now = Date.now()
    tab.recoveryDeadline ??= now + RECOVERY_THROTTLE_MS
    const delay = Math.max(0, Math.min(RECOVERY_DEBOUNCE_MS, tab.recoveryDeadline - now))
    tab.recoveryTimer = setTimeout(() => {
      tab.recoveryTimer = null
      tab.recoveryDeadline = null
      void writeRecovery(tab)
    }, delay)
  }

  const dropRecoveryIfClean = (tab: DocumentTab): Promise<void> =>
    recoveryOperations.run(tab.docId, async () => {
      if (tab.content !== tab.savedContent) return
      try {
        await api.recovery.drop(tab.docId)
      } catch {
        tab.recoveryError = 'recoveryDropFailed'
      }
    })

  const setContent = (docId: string, content: string): void => {
    const tab = findTab(docId)
    if (!tab || tab.closing || tab.content === content) return
    tab.content = content
    tab.saveState = content === tab.savedContent ? 'clean' : 'dirty'
    void api.doc.setDirty(docId, tab.saveState !== 'clean')
    if (tab.saveState === 'dirty') scheduleRecovery(tab)
    else cancelRecoveryTimer(tab)
  }

  const setCursor = (docId: string, cursor: { line: number; column: number }): void => {
    const tab = findTab(docId)
    if (tab) {
      tab.cursor = cursor
      tab.view.cursor = cursor
    }
  }

  const setSource = (docId: string, source: string): void => {
    const tab = findTab(docId)
    if (!tab) return
    if (tab.format === 'mermaid') {
      setContent(docId, source)
      return
    }
    const block = mermaidBlocks(tab.content)[tab.selectedBlock]
    if (!block || blockSource(tab.content, block) === source) return
    const updated = replaceBlock(tab.content, block, source)
    if (updated === null) {
      reportError(tab, t('fenceRejected'))
      return
    }
    setContent(docId, updated)
  }

  const applySaveSuccess = (
    tab: DocumentTab,
    result: Extract<SaveResult, { ok: true }>,
    sentContent: string,
    diskAtStart: DiskSnapshot | null
  ): void => {
    tab.path = result.path
    tab.displayName = basename(result.path)
    tab.savedContent = sentContent
    tab.baseHash = result.hash
    tab.mtimeMs = result.mtimeMs
    tab.saveState = tab.content === sentContent ? 'clean' : 'dirty'
    const laterDisk =
      tab.pendingDisk !== diskAtStart && tab.pendingDisk?.hash !== result.hash ? tab.pendingDisk : null
    tab.diskState = laterDisk ? 'external-change' : 'ok'
    tab.pendingDisk = laterDisk
    tab.confirmedDisk = null
    tab.errorMessage = null
    if (tab.saveState === 'clean') {
      cancelRecoveryTimer(tab)
      void dropRecoveryIfClean(tab)
    } else scheduleRecovery(tab)
    void api.doc.setDirty(tab.docId, tab.saveState !== 'clean')
  }

  const saveInternal = async (docId: string, as = false): Promise<boolean> => {
    const tab = findTab(docId)
    if (!tab || tab.closing) return false
    const sentContent = tab.content
    const diskAtStart = tab.pendingDisk
    tab.pending = true
    try {
      const result =
        as || !tab.path
          ? await api.doc.saveAs({
              docId,
              content: sentContent,
              eol: tab.eol,
              bom: tab.bom,
              suggestedName: tab.displayName,
              format: tab.format
            })
          : await api.doc.save({
              docId: tab.docId,
              format: tab.format,
              content: sentContent,
              eol: tab.eol,
              bom: tab.bom,
              expectedHash: tab.confirmedDisk?.hash ?? tab.baseHash,
              expectedMtimeMs: tab.confirmedDisk?.mtimeMs ?? tab.mtimeMs
            })
      if (result.ok) {
        applySaveSuccess(tab, result, sentContent, diskAtStart)
        return true
      }
      if ('canceled' in result && result.canceled) {
        tab.saveState = tab.content === tab.savedContent ? 'clean' : 'dirty'
        return false
      }
      if (!('canceled' in result) && result.code === 'CONFLICT') {
        tab.saveState = 'dirty'
        tab.pendingDisk = result.conflict ?? null
        if (result.conflict) tab.errorMessage = null
        else reportError(tab, result.message)
        tab.diskState = 'external-change'
        tab.confirmedDisk = null
        return false
      }
      tab.saveState = 'error'
      reportError(tab, 'message' in result ? result.message : t('SAVE_UNKNOWN'))
      return false
    } catch {
      tab.saveState = 'error'
      reportError(tab, t('SAVE_UNKNOWN'))
      return false
    } finally {
      tab.pending = false
    }
  }

  const save = (docId: string): Promise<boolean> => operations.run(docId, () => saveInternal(docId))
  const saveAs = (docId: string): Promise<boolean> => operations.run(docId, () => saveInternal(docId, true))

  const closeTabInternal = async (tab: DocumentTab, discard: boolean): Promise<void> => {
    tab.closing = true
    cancelRecoveryTimer(tab)
    try {
      await recoveryOperations.run(tab.docId, () => api.doc.close({ docId: tab.docId, discard }))
    } catch (error) {
      tab.closing = false
      if (tab.content !== tab.savedContent) scheduleRecovery(tab)
      throw error
    }
    const index = state.tabs.findIndex((item) => item.docId === tab.docId)
    if (index >= 0) state.tabs.splice(index, 1)
    if (state.activeId === tab.docId) {
      const next = state.tabs[index] ?? state.tabs[index - 1] ?? null
      state.activeId = next ? next.docId : null
    }
  }

  const prepareClose = async (docId: string): Promise<string | null> => {
    const tab = findTab(docId)
    if (!tab) return ''
    const confirmedContent = tab.content
    if (tab.saveState !== 'clean') {
      const choice = await api.dialog.confirmUnsaved({
        fileName: tab.displayName,
        hasPath: Boolean(tab.path)
      })
      if (choice === 'cancel' || tab.content !== confirmedContent) return null
      if (choice === 'save') {
        const saved = await saveInternal(tab.docId)
        if (!saved || tab.content !== tab.savedContent) return null
      }
    }
    return tab.content
  }

  const close = (docId: string): Promise<boolean> =>
    operations.run(docId, async () => {
      const confirmed = await prepareClose(docId)
      if (confirmed === null) return false
      const tab = findTab(docId)
      if (tab && tab.content !== confirmed) return false
      if (tab) {
        try {
          await closeTabInternal(tab, true)
        } catch {
          reportError(tab, t('closeFailed'))
          return false
        }
      }
      return true
    })

  const closeAll = async (beforeRemove?: () => Promise<void>): Promise<boolean> => {
    const tabs = [...state.tabs]
    const confirmed = new Map<string, string>()
    for (const tab of tabs) {
      const content = await operations.run(tab.docId, () => prepareClose(tab.docId))
      if (content === null) return false
      confirmed.set(tab.docId, content)
    }
    const unchanged = (): boolean =>
      admissions === 0 && state.tabs.every((tab) => confirmed.get(tab.docId) === tab.content && !tab.pending)
    if (!unchanged()) return false
    for (const tab of tabs) tab.closing = true
    try {
      await beforeRemove?.()
      if (!unchanged()) return false
      for (const tab of tabs) {
        await operations.run(tab.docId, async () => {
          if (unchanged() && findTab(tab.docId)) await closeTabInternal(tab, true)
        })
        if (!unchanged()) return false
      }
      return state.tabs.length === 0
    } catch {
      for (const tab of state.tabs) reportError(tab, t('closeFailed'))
      return false
    } finally {
      for (const tab of state.tabs) {
        tab.closing = false
        if (tab.content !== tab.savedContent) scheduleRecovery(tab)
      }
    }
  }

  const activate = (docId: string): void => {
    if (state.tabs.some((tab) => tab.docId === docId)) state.activeId = docId
  }

  const applyExternalContent = (docId: string, disk: DiskSnapshot): void => {
    const tab = findTab(docId)
    if (!tab || disk.content === null) return
    cancelRecoveryTimer(tab)
    tab.editorRevision++
    tab.confirmedDisk = null
    tab.content = disk.content
    tab.selectedBlock = 0
    if (tab.format === 'markdown') tab.view.blockIndex = 0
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
    if (!tab || (event.path && tab.path !== event.path)) return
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
    if (!tab.pending && tab.saveState === 'clean' && tab.content === tab.savedContent) {
      applyExternalContent(tab.docId, disk)
      return
    }
    tab.diskState = 'external-change'
    tab.pendingDisk = disk
  }

  const handleRebound = (event: FileReboundEvent): void => {
    const tab = findTab(event.docId)
    if (!tab || tab.path !== event.oldPath) return
    tab.path = event.disk.path
    tab.displayName = basename(event.disk.path)
    if (tab.baseHash === event.disk.hash) {
      tab.mtimeMs = event.disk.mtimeMs
      tab.diskState = 'ok'
      tab.pendingDisk = null
    } else {
      tab.pendingDisk = event.disk
      tab.diskState = 'external-change'
    }
    tab.confirmedDisk = null
  }

  const chooseFile = (docId: string): Promise<void> =>
    operations.run(docId, async () => {
      const tab = findTab(docId)
      if (!tab || tab.closing) return
      const oldPath = tab.path ?? ''
      const disk = await api.doc.rebind(docId)
      if (disk) handleRebound({ docId, oldPath, disk })
      else reportError(tab, t('rebindFailed'))
    })

  const handleMissing = (event: FileMissingEvent): void => {
    const tab = findTab(event.docId)
    if (!tab || (event.path && tab.path !== event.path)) return
    tab.diskState = event.reason === 'unavailable' ? 'unavailable' : 'deleted'
    tab.pendingDisk = null
  }

  const handleAppeared = async (event: FileAppearedEvent): Promise<void> => {
    const tab = findTab(event.docId)
    if (!tab) return
    if (tab.saveState === 'clean' && !tab.pending) {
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
      const content = tab.content
      if (!(await writeRecovery(tab)) || tab.content !== content || tab.pendingDisk !== disk) return
      applyExternalContent(docId, disk)
      return
    }
    if (action === 'keep') {
      tab.confirmedDisk = { ...disk }
      tab.diskState = 'external-change'
      return
    }
    if (disk.content !== null) {
      await insertExternalContent(disk.content, t('diskCopyName', { name: tab.displayName }), tab.format)
    }
  }

  const insertExternalContent = async (
    content: string,
    name: string,
    format: DocumentFormat = 'mermaid'
  ): Promise<DocumentTab> =>
    admit(async () => {
      const snapshot = await api.doc.create({ content, format })
      const tab = pushTab(tabFromSnapshot(snapshot))
      tab.displayName = name
      tab.saveState = 'dirty'
      tab.savedContent = ''
      void api.doc.setDirty(tab.docId, true)
      scheduleRecovery(tab)
      return tab
    })

  const setRender = (docId: string, patch: Partial<RenderState>): void => {
    const tab = findTab(docId)
    if (!tab) return
    Object.assign(tab.render, patch)
  }

  const restoreRecovery = (entry: RecoveryEntry): Promise<DocumentTab> =>
    admit(async () => {
      const snapshot = await api.doc.create({ content: entry.content, format: entry.format ?? 'mermaid' })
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
      void api.doc.setDirty(tab.docId, true)
      if (await writeRecovery(tab)) {
        try {
          await api.recovery.drop(entry.docId)
        } catch {
          tab.recoveryError = 'recoveryDropFailed'
        }
      }
      return tab
    })

  const sessionPaths = (): SessionState => {
    const openPaths = state.tabs
      .map((tab) => tab.path)
      .filter((path): path is string => typeof path === 'string')
    const activeTab = active.value
    return {
      openPaths,
      activePath: activeTab?.path ?? null,
      views: state.tabs
        .filter((tab) => tab.path)
        .map((tab) => ({ path: tab.path!, view: JSON.parse(JSON.stringify(tab.view)) as DocumentViewState }))
    }
  }

  return {
    state,
    active,
    dirtyCount,
    createNew,
    openDialog,
    openPath,
    setContent,
    setSource,
    setCursor,
    save,
    saveAs,
    close,
    closeAll,
    activate,
    handleChanged,
    handleMissing,
    handleAppeared,
    handleRebound,
    chooseFile,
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
