import { computed, reactive, type ComputedRef } from 'vue'
import { MAX_RECOVERY_BYTES, RECOVERY_DEBOUNCE_MS, RECOVERY_THROTTLE_MS } from '@shared/constants'
import { SerialQueue } from '@shared/SerialQueue'
import { t } from '../i18n'
import { blockSource, mermaidBlocks, replaceBlock } from '@shared/markdown'
import { copyBlockView, defaultBlockView, isDefaultBlockView } from '@shared/documentView'
import { sourceFingerprint } from '../editor/sourceFingerprint'
import type { DocumentFormat } from '@shared/ipc'
import type {
  DiskSnapshot,
  Eol,
  FileAppearedEvent,
  FileChangedEvent,
  FileMissingEvent,
  FileReboundEvent,
  FileObservation,
  FileObservationVersion,
  RecoveryEntry,
  SaveResult,
  DocumentViewState,
  SessionState
} from '@shared/ipc'
import type { PreloadApi } from '../../../preload/index'

export type SaveState = 'clean' | 'dirty' | 'saving' | 'error'
export type DiskState = 'ok' | 'external-change' | 'deleted' | 'unavailable'
type BulkReason =
  'bulkChanged' | 'bulkStopped' | 'bulkCanceled' | 'bulkConflict' | 'bulkError' | 'bulkNewerSaved'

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
  blockIds: string[]
  blockViews: Record<string, DocumentViewState>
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
  diskRevision: number
  observation: FileObservationVersion | null
  saveWatermark: number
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
  selectBlock: (docId: string, index: number) => void
  setCursor: (docId: string, cursor: { line: number; column: number }) => void
  save: (docId: string) => Promise<boolean>
  saveAs: (docId: string) => Promise<boolean>
  close: (docId: string) => Promise<boolean>
  closeAll: (beforeRemove?: () => Promise<void>) => Promise<boolean>
  bulk: (
    command: 'file.saveAll' | 'file.closeOthers' | 'file.closeSaved'
  ) => Promise<{ done: number; total: number; reason: BulkReason | null }>
  activate: (docId: string) => void
  handleChanged: (event: FileChangedEvent) => Promise<void>
  handleMissing: (event: FileMissingEvent) => void
  handleAppeared: (event: FileAppearedEvent) => Promise<void>
  handleRebound: (event: FileReboundEvent) => void
  chooseFile: (docId: string) => Promise<void>
  resolveConflict: (docId: string, action: 'reload' | 'keep' | 'openCopy') => Promise<boolean>
  setRender: (docId: string, patch: Partial<RenderState>) => void
  applyExternalContent: (docId: string, disk: DiskSnapshot) => void
  insertExternalContent: (content: string, name: string, format?: DocumentFormat) => Promise<DocumentTab>
  restoreRecovery: (entry: RecoveryEntry) => Promise<DocumentTab>
  sessionPaths: () => Promise<SessionState>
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
    blockIds:
      snapshot.format === 'markdown' ? mermaidBlocks(snapshot.content).map(() => crypto.randomUUID()) : [],
    blockViews: {},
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
    diskRevision: 0,
    observation: null,
    saveWatermark: 0,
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
      ...(snapshot.format === 'markdown' ? { blockIndex: 0 } : {}),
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
  const failures = new Map<string, BulkReason>()
  const pendingEvents = new Map<string, FileObservation[]>()
  const recoveryOperations = new SerialQueue()
  const fingerprints = new Map<string, { source: string; value: ReturnType<typeof sourceFingerprint> }>()
  const fingerprint = (tab: DocumentTab): ReturnType<typeof sourceFingerprint> => {
    const cached = fingerprints.get(tab.docId)
    if (cached?.source === tab.content) return cached.value
    const value = sourceFingerprint(tab.content)
    fingerprints.set(tab.docId, { source: tab.content, value })
    return value
  }
  const restoreView = async (tab: DocumentTab, view: DocumentViewState): Promise<void> => {
    if (tab.format !== 'markdown') {
      tab.view = view
      tab.cursor = view.cursor
      return
    }
    const provenance = view.blocks
    const source = tab.content,
      revision = tab.editorRevision
    const hash = await fingerprint(tab)
    if (tab.content !== source || tab.editorRevision !== revision) return
    if (
      !provenance ||
      provenance.sourceHash !== hash.sourceHash ||
      provenance.sourceBytes !== hash.sourceBytes ||
      provenance.blockCount !== tab.blockIds.length
    )
      return
    for (const entry of provenance.entries) {
      const id = tab.blockIds[entry.index]
      if (id) tab.blockViews[id] = copyBlockView(entry.view)
    }
    tab.selectedBlock = Math.min(view.blockIndex ?? 0, Math.max(0, tab.blockIds.length - 1))
    tab.view = {
      ...copyBlockView(tab.blockViews[tab.blockIds[tab.selectedBlock] ?? ''] ?? defaultBlockView()),
      blockIndex: tab.selectedBlock
    }
    tab.cursor = tab.view.cursor
  }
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

  const opening = new Map<string, Promise<DocumentTab>>()
  const openingTabs = new Map<string, DocumentTab>()
  // Watcher продолжает присылать события во время async view restore. Этот tab
  // принадлежит admission, но ещё не доступен UI/Close; обновляем его без окна stat→publish.
  const observedTab = (docId: string): DocumentTab | undefined => findTab(docId) ?? openingTabs.get(docId)
  const admitOpened = async (
    snapshot: Parameters<typeof tabFromSnapshot>[0],
    view?: DocumentViewState,
    before?: Promise<DocumentTab>
  ): Promise<DocumentTab> => {
    const existing = findTab(snapshot.docId)
    const pending = opening.get(snapshot.docId)
    if (existing || pending) {
      if (before) await before
      const tab = existing ?? (await pending!)
      if (findTab(tab.docId) === tab) state.activeId = tab.docId
      return tab
    }
    const operation = (async () => {
      const tab = tabFromSnapshot(snapshot)
      openingTabs.set(tab.docId, tab)
      try {
        if (before) await before
        if (view) await restoreView(tab, view)
        return pushTab(tab)
      } catch (error) {
        fingerprints.delete(tab.docId)
        await api.doc.close({ docId: tab.docId, discard: true })
        throw error
      } finally {
        openingTabs.delete(tab.docId)
      }
    })()
    opening.set(snapshot.docId, operation)
    try {
      return await operation
    } finally {
      opening.delete(snapshot.docId)
    }
  }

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
      return admitOpened(snapshot, view)
    })

  const openDialog = (): Promise<void> =>
    admit(async () => {
      const snapshots = await api.doc.openDialog({ multi: true })
      // Main уже запустил watchers для всего response. Регистрируем ownership
      // синхронно, но публикацию/активацию связываем порядком выбора, не Promise.all.
      let previous: Promise<DocumentTab> | undefined
      for (const snapshot of snapshots) {
        previous = admitOpened(snapshot, undefined, previous)
      }
      await previous
    })

  const writeRecovery = (tab: DocumentTab): Promise<boolean> => {
    // Hash может завершиться до своей очереди; ошибка обрабатывается без unhandled rejection.
    const view = persistedView(tab).catch(() => null)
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
        const snapshotView = await view
        if (!snapshotView) throw new Error('Fingerprint failed')
        const result = await api.recovery.write({ ...request, view: snapshotView })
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
      if (tab.content !== tab.savedContent || tab.diskState !== 'ok' || tab.pending) return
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
    if (tab.saveState === 'dirty' || tab.diskState !== 'ok') scheduleRecovery(tab)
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

  const selectBlock = (docId: string, index: number): void => {
    const tab = findTab(docId)
    if (!tab || !tab.blockIds[index]) return
    const previous = tab.blockIds[tab.selectedBlock]
    if (previous)
      tab.blockViews[previous] = {
        cursor: { ...tab.view.cursor },
        scroll: { ...tab.view.scroll },
        preview: { ...tab.view.preview }
      }
    const view = tab.blockViews[tab.blockIds[index]!] ?? {
      cursor: { line: 1, column: 1 },
      scroll: { top: 0, left: 0 },
      preview: { mode: 'fit' as const, zoom: 1, x: 0, y: 0 }
    }
    tab.selectedBlock = index
    tab.view = { ...view, blockIndex: index }
    tab.cursor = tab.view.cursor
  }

  const applySaveSuccess = (
    tab: DocumentTab,
    result: Extract<SaveResult, { ok: true }>,
    sentContent: string,
    diskAtStart: number
  ): void => {
    const changedPath = tab.path !== result.path
    tab.path = result.path
    tab.displayName = basename(result.path)
    tab.savedContent = sentContent
    tab.baseHash = result.hash
    tab.mtimeMs = result.mtimeMs
    tab.saveState = tab.content === sentContent ? 'clean' : 'dirty'
    if (changedPath || tab.diskRevision === diskAtStart) {
      tab.diskState = 'ok'
      tab.pendingDisk = null
    }
    if (result.watch) {
      if (tab.observation?.binding !== result.watch.binding)
        tab.observation = { binding: result.watch.binding, version: 0 }
      tab.saveWatermark = result.watch.version
    }
    tab.confirmedDisk = null
    tab.errorMessage = null
    void api.doc.setDirty(tab.docId, tab.saveState !== 'clean')
  }

  const saveInternal = async (docId: string, as = false): Promise<boolean> => {
    failures.delete(docId)
    const tab = findTab(docId)
    if (!tab || tab.closing) return false
    const sentContent = tab.content
    const diskAtStart = tab.diskRevision
    pendingEvents.set(docId, [])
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
        const events = [...(result.watch?.events ?? []), ...(pendingEvents.get(docId) ?? [])]
        pendingEvents.delete(docId)
        events.sort((a, b) => (a.event.observation?.version ?? 0) - (b.event.observation?.version ?? 0))
        for (const event of events) await applyObservation(event)
        if (tab.diskState !== 'ok') failures.set(docId, 'bulkConflict')
        return true
      }
      if ('canceled' in result && result.canceled) {
        failures.set(docId, 'bulkCanceled')
        tab.saveState = tab.content === tab.savedContent ? 'clean' : 'dirty'
        return false
      }
      if (!('canceled' in result) && result.code === 'CONFLICT') {
        failures.set(docId, 'bulkConflict')
        tab.saveState = 'dirty'
        const disk = result.conflict
        if (disk && (!disk.observation || disk.observation.version > (tab.observation?.version ?? 0))) {
          tab.pendingDisk = disk
          tab.observation = disk.observation ?? tab.observation
          tab.diskRevision++
          tab.diskState = disk.exists ? 'external-change' : 'deleted'
          tab.confirmedDisk = null
        }
        if (result.conflict) tab.errorMessage = null
        else {
          reportError(tab, result.message)
          if (tab.diskState === 'ok') tab.diskState = 'external-change'
        }
        return false
      }
      tab.saveState = 'error'
      failures.set(docId, 'bulkError')
      reportError(tab, 'message' in result ? result.message : t('SAVE_UNKNOWN'))
      return false
    } catch {
      tab.saveState = 'error'
      failures.set(docId, 'bulkError')
      reportError(tab, t('SAVE_UNKNOWN'))
      return false
    } finally {
      const events = pendingEvents.get(docId) ?? []
      pendingEvents.delete(docId)
      for (const event of events) await applyObservation(event)
      tab.pending = false
      if (tab.saveState === 'clean' && tab.diskState === 'ok') {
        cancelRecoveryTimer(tab)
        void dropRecoveryIfClean(tab)
      } else scheduleRecovery(tab)
    }
  }

  const save = (docId: string): Promise<boolean> => operations.run(docId, () => saveInternal(docId))
  const saveAs = (docId: string): Promise<boolean> => operations.run(docId, () => saveInternal(docId, true))

  let bulkPending = false
  const bulk: DocumentStore['bulk'] = async (command) => {
    if (bulkPending) return { done: 0, total: 0, reason: 'bulkStopped' }
    bulkPending = true
    const targets = state.tabs
      .filter((tab) =>
        command === 'file.closeOthers'
          ? tab.docId !== state.activeId
          : command === 'file.closeSaved'
            ? tab.path && tab.saveState === 'clean' && tab.diskState === 'ok'
            : tab.saveState !== 'clean'
      )
      .map((tab) => ({ id: tab.docId, content: tab.content }))
    let done = 0
    try {
      for (const target of targets) {
        const result = await operations.run(target.id, async () => {
          const tab = findTab(target.id)
          if (!tab || tab.content !== target.content || tab.closing) return 'bulkChanged' as const
          if (command === 'file.saveAll') {
            if (!(await saveInternal(tab.docId))) return failures.get(tab.docId) ?? 'bulkError'
            if (tab.diskState !== 'ok') return 'bulkConflict' as const
            if (tab.content !== target.content || tab.saveState !== 'clean') return 'bulkNewerSaved' as const
          } else {
            if (command === 'file.closeSaved') {
              const disk = await api.doc.stat(tab.docId)
              if (
                !tab.path ||
                tab.content !== target.content ||
                tab.saveState !== 'clean' ||
                tab.diskState !== 'ok' ||
                !disk.exists ||
                disk.hash !== tab.baseHash ||
                disk.mtimeMs !== tab.mtimeMs
              )
                return 'bulkChanged' as const
            } else if ((await prepareClose(tab.docId)) === null)
              return failures.get(tab.docId) ?? 'bulkChanged'
            await closeTabInternal(tab, true)
          }
          return null
        })
        if (result) return { done, total: targets.length, reason: result }
        done++
      }
      return { done, total: targets.length, reason: null }
    } catch {
      return { done, total: targets.length, reason: 'bulkStopped' }
    } finally {
      bulkPending = false
    }
  }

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
    fingerprints.delete(tab.docId)
    if (state.activeId === tab.docId) {
      const next = state.tabs[index] ?? state.tabs[index - 1] ?? null
      state.activeId = next ? next.docId : null
    }
  }

  const prepareClose = async (docId: string): Promise<string | null> => {
    failures.delete(docId)
    const tab = findTab(docId)
    if (!tab) return ''
    const confirmedContent = tab.content
    if (tab.saveState !== 'clean') {
      const choice = await api.dialog.confirmUnsaved({
        fileName: tab.displayName,
        hasPath: Boolean(tab.path)
      })
      if (choice === 'cancel' || tab.content !== confirmedContent) {
        failures.set(docId, choice === 'cancel' ? 'bulkCanceled' : 'bulkChanged')
        return null
      }
      if (choice === 'save') {
        const saved = await saveInternal(tab.docId)
        if (!saved || tab.content !== tab.savedContent || tab.diskState !== 'ok') return null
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
    const tab = observedTab(docId)
    if (!tab || disk.content === null) return
    cancelRecoveryTimer(tab)
    tab.editorRevision++
    tab.blockIds = tab.format === 'markdown' ? mermaidBlocks(disk.content).map(() => crypto.randomUUID()) : []
    tab.blockViews = {}
    if (tab.format === 'markdown')
      tab.view = {
        cursor: { line: 1, column: 1 },
        scroll: { top: 0, left: 0 },
        preview: { mode: 'fit', zoom: 1, x: 0, y: 0 }
      }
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

  const acceptObservation = (tab: DocumentTab, observation: FileObservation): boolean => {
    const buffered = pendingEvents.get(tab.docId)
    if (buffered) {
      buffered.push(observation)
      return false
    }
    const event = observation.event
    const eventPath = observation.type === 'rebound' ? observation.event.oldPath : observation.event.path
    if (eventPath && tab.path !== eventPath) return false
    const version = event.observation
    if (version) {
      if (tab.observation && version.version <= tab.observation.version) return false
      if (tab.observation && version.binding !== tab.observation.binding && observation.type !== 'rebound')
        return false
      tab.observation = version
    }
    tab.diskRevision++
    return true
  }

  const applyObservation = async (observation: FileObservation): Promise<void> => {
    switch (observation.type) {
      case 'changed':
        return handleChanged(observation.event)
      case 'appeared':
        return handleAppeared(observation.event)
      case 'missing':
        return handleMissing(observation.event)
      case 'rebound':
        return handleRebound(observation.event)
    }
  }

  const canReload = (tab: DocumentTab, version?: FileObservationVersion): boolean =>
    !tab.pending &&
    tab.diskState !== 'external-change' &&
    (tab.diskState === 'ok' || !tab.observation || tab.observation.version > tab.saveWatermark) &&
    tab.saveState === 'clean' &&
    tab.content === tab.savedContent &&
    (!version || version.version > tab.saveWatermark)

  const handleChanged = async (event: FileChangedEvent): Promise<void> => {
    const tab = observedTab(event.docId)
    const reload = tab && canReload(tab, event.observation)
    if (!tab || !acceptObservation(tab, { type: 'changed', event })) return
    const disk: DiskSnapshot = {
      observation: event.observation,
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
    if (reload) {
      applyExternalContent(tab.docId, disk)
      return
    }
    tab.diskState = 'external-change'
    tab.pendingDisk = disk
    scheduleRecovery(tab)
  }

  const handleRebound = (event: FileReboundEvent): void => {
    const tab = observedTab(event.docId)
    if (!tab || !acceptObservation(tab, { type: 'rebound', event })) return
    tab.path = event.disk.path
    tab.displayName = basename(event.disk.path)
    if (openingTabs.has(tab.docId) && tab.saveState === 'clean' && tab.content === tab.savedContent) {
      applyExternalContent(tab.docId, event.disk)
      return
    }
    if (tab.baseHash === event.disk.hash) {
      tab.mtimeMs = event.disk.mtimeMs
      tab.diskState = 'ok'
      tab.pendingDisk = null
    } else {
      tab.pendingDisk = event.disk
      tab.diskState = 'external-change'
    }
    tab.confirmedDisk = null
    if (tab.diskState !== 'ok') scheduleRecovery(tab)
  }

  const chooseFile = (docId: string): Promise<void> =>
    operations.run(docId, async () => {
      const tab = findTab(docId)
      if (!tab || tab.closing) return
      const oldPath = tab.path ?? ''
      const disk = await api.doc.rebind(docId)
      if (disk) handleRebound({ docId, oldPath, disk, observation: disk.observation })
      else reportError(tab, t('rebindFailed'))
    })

  const handleMissing = (event: FileMissingEvent): void => {
    const tab = observedTab(event.docId)
    if (!tab || !acceptObservation(tab, { type: 'missing', event })) return
    tab.diskState = event.reason === 'unavailable' ? 'unavailable' : 'deleted'
    tab.pendingDisk = null
    tab.confirmedDisk = null
    scheduleRecovery(tab)
  }

  const handleAppeared = async (event: FileAppearedEvent): Promise<void> => {
    const tab = observedTab(event.docId)
    const reload = tab && canReload(tab, event.observation)
    if (!tab || !acceptObservation(tab, { type: 'appeared', event })) return
    if (reload) {
      applyExternalContent(tab.docId, event)
    } else {
      tab.pendingDisk = { ...event, path: tab.path ?? '' }
      tab.diskState = 'external-change'
      scheduleRecovery(tab)
    }
  }

  const resolveConflict = async (docId: string, action: 'reload' | 'keep' | 'openCopy'): Promise<boolean> => {
    const tab = findTab(docId)
    if (!tab || !tab.pendingDisk || tab.pending) return false
    const disk = tab.pendingDisk
    const content = tab.content
    const revision = tab.diskRevision
    const path = tab.path
    const current = (): boolean =>
      findTab(docId) === tab &&
      !tab.pending &&
      tab.content === content &&
      tab.pendingDisk === disk &&
      tab.diskRevision === revision &&
      tab.path === path
    if (action === 'reload') {
      // Страховочный снимок локальной версии перед потерей правок.
      if (!(await writeRecovery(tab)) || !current() || disk.content === null) return false
      applyExternalContent(docId, disk)
      return true
    }
    if (action === 'keep') {
      tab.confirmedDisk = { ...disk }
      tab.diskState = 'external-change'
      return true
    }
    if (disk.content !== null) {
      await insertExternalContent(disk.content, t('diskCopyName', { name: tab.displayName }), tab.format)
      return current()
    }
    return false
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
      const tab = tabFromSnapshot(snapshot)
      if (entry.path) tab.path = null
      tab.displayName = entry.displayName
      tab.eol = entry.eol
      tab.bom = entry.bom
      tab.savedContent = ''
      tab.baseHash = entry.baseHash
      tab.mtimeMs = entry.mtimeMs
      tab.saveState = 'dirty'
      tab.diskState = entry.path ? 'external-change' : 'ok'
      // Не публикуем временно clean/недостроенную вкладку. До публикации admission
      // защищает Quit, а UI не может закрыть новый Main record во время hash/transfer.
      try {
        if (entry.view) await restoreView(tab, entry.view)
        await api.doc.setDirty(tab.docId, true)
      } catch (error) {
        fingerprints.delete(tab.docId)
        await api.doc.close({ docId: tab.docId, discard: true })
        throw error
      }
      if (await writeRecovery(tab)) {
        try {
          await api.recovery.drop(entry.docId)
        } catch {
          tab.recoveryError = 'recoveryDropFailed'
        }
      }
      return pushTab(tab)
    })

  const persistedView = async (tab: DocumentTab): Promise<DocumentViewState> => {
    const view = copyBlockView(tab.view)
    if (tab.format !== 'markdown') return view
    // Весь metadata snapshot принадлежит source до первого await.
    const blockIndex = tab.selectedBlock,
      blockCount = tab.blockIds.length
    const entries: NonNullable<DocumentViewState['blocks']>['entries'] = []
    tab.blockIds.forEach((id, index) => {
      const blockView = index === blockIndex ? view : tab.blockViews[id]
      if (blockView && !isDefaultBlockView(blockView)) entries.push({ index, view: copyBlockView(blockView) })
    })
    const provenance = await fingerprint(tab)
    return { ...view, blockIndex, blocks: { version: 1, ...provenance, blockCount, entries } }
  }

  const sessionPaths = async (): Promise<SessionState> => {
    const openPaths = state.tabs
      .map((tab) => tab.path)
      .filter((path): path is string => typeof path === 'string')
    const activeTab = active.value
    const activePath = activeTab?.path ?? null
    const views = state.tabs
      .filter((tab) => tab.path)
      .map((tab) => {
        const path = tab.path!
        return persistedView(tab).then((view) => ({ path, view }))
      })
    return {
      openPaths,
      activePath,
      views: await Promise.all(views)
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
    selectBlock,
    setCursor,
    save,
    saveAs,
    close,
    closeAll,
    bulk,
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
