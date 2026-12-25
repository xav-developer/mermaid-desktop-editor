<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { MERMAID_VERSION, SESSION_DEBOUNCE_MS } from '@shared/constants'
import type { AppInfo, DiskSnapshot, MenuCommand, RecoveryEntryMeta, ResolvedTheme } from '@shared/ipc'
import { getApi } from './api'
import { createDocumentStore, type DocumentTab } from './stores/documentStore'
import { createSettingsStore } from './stores/settingsStore'
import { createUiStore } from './stores/uiStore'
import { MermaidRenderer, type PreviewUpdate } from './mermaid/MermaidRenderer'
import { exportFileName, prepareSvgForExport } from './export/ExportService'
import TabBar from './components/TabBar.vue'
import EditorPane from './components/EditorPane.vue'
import PreviewPane from './components/PreviewPane.vue'
import Splitter from './components/Splitter.vue'
import StatusBar from './components/StatusBar.vue'
import ErrorPanel from './components/ErrorPanel.vue'
import BaseDialog from './components/BaseDialog.vue'
import AboutDialog from './components/AboutDialog.vue'
import ShortcutsDialog from './components/ShortcutsDialog.vue'
import ConflictDialog from './components/ConflictDialog.vue'
import RecoveryDialog from './components/RecoveryDialog.vue'
import ExportDialog from './components/ExportDialog.vue'
import ToastHost from './components/ToastHost.vue'
import SettingsDialog from './components/SettingsDialog.vue'
import ExamplesDialog from './components/ExamplesDialog.vue'
import type { Example } from './examples'
import { createExamplePreview } from './mermaid/examplePreview'
import { documentSource } from './editor/documentSource'
import { t } from './i18n'
import { isRestorableRecovery } from '@shared/validators'
import { SerialQueue } from '@shared/SerialQueue'
import { createExplorerStore } from './stores/explorerStore'
import FileExplorer from './components/FileExplorer.vue'
import type { ExplorerError } from '@shared/explorer'

const api = getApi()
const documents = createDocumentStore(api)
const settings = createSettingsStore(api)
const ui = createUiStore()
const explorer = createExplorerStore(api.explorer)
const activeExplorerPath = ref<string | null>(null)
let identityRevision = 0
watch(
  () => [documents.active.value?.docId, documents.active.value?.path],
  async () => {
    const revision = ++identityRevision
    const path = await api.explorer.identity(documents.active.value?.docId ?? null).catch(() => null)
    if (revision === identityRevision) activeExplorerPath.value = path
  }
)
function explorerError(error: ExplorerError | undefined): void {
  if (error) ui.toast(t(error === 'limit' ? 'explorerLimit' : 'explorerUnavailable'), 'error')
}
async function chooseFolder(): Promise<void> {
  try {
    explorerError(await explorer.choose())
  } catch {
    explorerError('unavailable')
  }
}
let externalQueue = Promise.resolve()
let rootQueue = Promise.resolve()
let unmounted = false
function openExternal(paths: string[]): Promise<void> {
  const selection = explorer.selectionToken()
  externalQueue = externalQueue
    .catch(() => undefined)
    .then(async () => {
      if (unmounted) return
      for (const path of paths) {
        if (unmounted) return
        try {
          const classification = await api.explorer.classify(path)
          if (unmounted) return
          if (classification === 'timeout') {
            ui.toast(`${path}: ${t('explorerClassificationTimeout')}`, 'error')
          } else if (!classification) {
            await documents.openPath(path)
          } else {
            rootQueue = rootQueue
              .catch(() => undefined)
              .then(async () => {
                if (unmounted) return
                try {
                  const result = await api.explorer.addPath(path)
                  if (unmounted) return
                  if (result.ok) {
                    await explorer.external(
                      { files: [], folders: [{ path, result }], state: result.state },
                      selection
                    )
                  } else if (!result.canceled) {
                    await explorer.external({ files: [], folders: [], state: result.state }, selection)
                    ui.toast(
                      `${path}: ${t(result.error === 'limit' ? 'explorerLimit' : 'explorerUnavailable')}`,
                      'error'
                    )
                  }
                } catch {
                  if (!unmounted) ui.toast(`${path}: ${t('explorerUnavailable')}`, 'error')
                }
              })
          }
        } catch {
          if (!unmounted) ui.toast(`${path}: ${t('explorerUnavailable')}`, 'error')
        }
      }
    })
    .catch(() => {
      if (!unmounted) explorerError('unavailable')
    })
  return externalQueue
}

const appInfo = ref<AppInfo | null>(null)
const recoveryEntries = ref<RecoveryEntryMeta[]>([])
const splitDragging = ref(false)
const errorDismissed = ref(false)
const workspace = ref<HTMLElement | null>(null)
const editorRef = ref<InstanceType<typeof EditorPane> | null>(null)
const tabBarRef = ref<InstanceType<typeof TabBar> | null>(null)
const previewRef = ref<InstanceType<typeof PreviewPane> | null>(null)
const gallery = ref<InstanceType<typeof ExamplesDialog> | null>(null)
const examplePreview = createExamplePreview()
const openingExample = ref(false)
const exampleFailed = ref(false)

function showExamples(): void {
  exampleFailed.value = false
  ui.openDialog('gallery')
}

async function openExample(example: Example): Promise<void> {
  const owner = gallery.value
  if (!owner || openingExample.value || conflictTab.value || closePending) return
  openingExample.value = true
  exampleFailed.value = false
  try {
    await documents.insertExternalContent(example.source, example.fixture)
    if (owner === gallery.value && ui.state.dialog === 'gallery') ui.closeDialog()
  } catch {
    if (owner === gallery.value) exampleFailed.value = true
  } finally {
    openingExample.value = false
  }
}

async function copyDiagram(): Promise<void> {
  const tab = activeTab.value
  if (!tab?.render.svg || !canExport.value) return
  const prepared = prepareSvgForExport(tab.render.svg, tab.render.width, tab.render.height)
  if (!prepared.ok) {
    ui.toast(prepared.reason, 'error')
    return
  }
  try {
    const result = await api.export.clipboard({ svg: prepared.value.svg })
    ui.toast(
      result.ok ? t('copiedDiagram') : (result.message ?? t('clipboardFailed')),
      result.ok ? 'success' : 'error'
    )
  } catch {
    ui.toast(t('clipboardFailed'), 'error')
  }
}

const activeTab = documents.active
const theme = computed<ResolvedTheme>(() => settings.state.resolvedTheme)
const sharedCanvas = ref(false)
const canExport = computed(() => {
  const tab = activeTab.value
  return tab?.render.kind === 'ok' && mermaidRenderer.isCurrent(tab.docId, documentSource(tab), theme.value)
})
const isMac = computed(() => appInfo.value?.platform === 'darwin')

const showEditor = computed(() => settings.state.settings.ui.showEditor)
const showPreview = computed(() => settings.state.settings.ui.showPreview)
const bothVisible = computed(() => showEditor.value && showPreview.value)
const ratio = computed(() => settings.state.settings.ui.splitRatio)

function toggleCanvas(): void {
  sharedCanvas.value = !sharedCanvas.value
  if (sharedCanvas.value && !showPreview.value) settings.update({ ui: { showPreview: true } })
}

function moveTab(docId: string, index: number): void {
  const tabs = documents.state.tabs
  const from = tabs.findIndex((tab) => tab.docId === docId)
  if (from < 0 || from === index || index < 0 || index >= tabs.length) return
  const [tab] = tabs.splice(from, 1)
  if (tab) tabs.splice(index, 0, tab)
}

function selectTab(docId: string): void {
  documents.activate(docId)
  if (sharedCanvas.value) previewRef.value?.reveal(docId)
}

async function selectDiagram(docId: string): Promise<void> {
  documents.activate(docId)
  await nextTick()
  if (documents.state.activeId === docId && !ui.state.dialog && !conflictTab.value) {
    tabBarRef.value?.focusSelected()
  }
}

const editorStyle = computed(() => {
  if (bothVisible.value) return { flex: `0 0 ${(ratio.value * 100).toFixed(2)}%` }
  if (showEditor.value) return { flex: '1 1 auto' }
  return { display: 'none' }
})
const previewStyle = computed(() => {
  if (bothVisible.value) return { flex: '1 1 0' }
  if (showPreview.value) return { flex: '1 1 auto' }
  return { display: 'none' }
})

const errorInfo = computed(() => {
  if (errorDismissed.value) return null
  if (activeTab.value?.errorMessage) return { message: activeTab.value.errorMessage, line: undefined }
  const render = activeTab.value?.render
  if (!render) return null
  if (render.kind === 'error' && render.error) {
    return { message: render.error.message, line: render.error.line }
  }
  if (render.kind === 'timeout') {
    return {
      message: t('renderTimeout'),
      line: undefined
    }
  }
  return null
})

watch(
  [() => activeTab.value?.docId, () => activeTab.value?.errorMessage, () => activeTab.value?.errorRevision],
  () => {
    errorDismissed.value = false
  }
)

// Захват до v-show: после скрытия DOM уже не содержит достоверного scroll offset.
watch(
  showEditor,
  (visible) => {
    if (!visible) editorRef.value?.capture()
  },
  { flush: 'sync' }
)

const unsubscribers: Array<() => void> = []
let sessionTimer: ReturnType<typeof setTimeout> | null = null
const mermaidRenderer = new MermaidRenderer(applyOutcome)
let sessionPaused = true
let sessionGeneration = 0
const sessionWrites = new SerialQueue()

function applyOutcome(docId: string, outcome: PreviewUpdate): void {
  switch (outcome.kind) {
    case 'rendering':
      documents.setRender(docId, {
        kind: 'rendering',
        stale: Boolean(documents.findTab(docId)?.render.svg)
      })
      break
    case 'ok':
      documents.setRender(docId, {
        kind: 'ok',
        svg: outcome.svg,
        diagramType: outcome.diagramType,
        error: null,
        width: outcome.width,
        height: outcome.height,
        ms: outcome.ms,
        stale: false
      })
      break
    case 'error':
      documents.setRender(docId, {
        kind: 'error',
        error: { message: outcome.message, ...(outcome.line ? { line: outcome.line } : {}) },
        stale: Boolean(documents.findTab(docId)?.render.svg)
      })
      break
    case 'timeout':
      documents.setRender(docId, { kind: 'timeout', stale: Boolean(documents.findTab(docId)?.render.svg) })
      break
    case 'empty':
      documents.setRender(docId, {
        kind: 'idle',
        svg: null,
        diagramType: null,
        error: null,
        width: 0,
        height: 0,
        ms: 0,
        stale: false
      })
      break
  }
}

watch(
  [
    () => documents.state.tabs.map((tab) => ({ docId: tab.docId, code: documentSource(tab) })),
    () => documents.state.activeId,
    theme,
    sharedCanvas
  ],
  ([sources, id, mode, shared]) => mermaidRenderer.sync(sources, id, mode, shared)
)

watch([() => activeTab.value?.content, theme], () => {
  errorDismissed.value = false
})

watch(
  () => ui.state.dialog,
  () => {
    if (!sessionPaused && ui.state.dialog !== 'recovery') void api.app.ready()
  }
)

watch(
  () => documents.dirtyCount.value,
  (count) => {
    void api.app.setDirtyCount(count)
  },
  { immediate: true }
)

const dismissedConflicts = ref(new Map<string, string>())
const conflictKey = (tab: DocumentTab): string => `${tab.docId}:${tab.path}:${tab.diskRevision}`
const conflictTab = computed(() => {
  if (ui.state.dialog === 'recovery') return null
  const eligible = documents.state.tabs.filter(
    (tab) =>
      !tab.pending &&
      !tab.closing &&
      tab.diskState === 'external-change' &&
      tab.pendingDisk &&
      dismissedConflicts.value.get(tab.docId) !== conflictKey(tab) &&
      (tab.confirmedDisk?.hash !== tab.pendingDisk.hash ||
        tab.confirmedDisk?.mtimeMs !== tab.pendingDisk.mtimeMs ||
        tab.confirmedDisk?.observation?.version !== tab.pendingDisk.observation?.version)
  )
  return eligible.find((tab) => tab.docId === ui.state.conflictDocId) ?? eligible[0] ?? null
})
watch(
  () => conflictTab.value?.docId,
  (id) => {
    if (id) ui.openConflict(id)
    else ui.closeConflict()
  },
  { immediate: true }
)

function dismissConflict(): void {
  const tab = conflictTab.value
  if (tab) dismissedConflicts.value.set(tab.docId, conflictKey(tab))
  ui.closeConflict()
}

watch(
  () => [activeTab.value?.docId, activeTab.value?.displayName, documents.dirtyCount.value],
  () => {
    const tab = activeTab.value
    const prefix = documents.dirtyCount.value > 0 ? '● ' : ''
    document.title = `${prefix}${tab ? tab.displayName : 'Mermaid Desktop Editor'} — Mermaid Desktop Editor`
  },
  { immediate: true }
)

function persistSession(): void {
  const generation = ++sessionGeneration
  if (sessionPaused) return
  if (sessionTimer) clearTimeout(sessionTimer)
  sessionTimer = setTimeout(() => {
    sessionTimer = null
    void documents
      .sessionPaths()
      .then((snapshot) => {
        if (generation !== sessionGeneration || sessionPaused) return
        return sessionWrites.run('session', () => api.app.setSession(snapshot))
      })
      .catch(() => undefined)
  }, SESSION_DEBOUNCE_MS)
}

watch(
  () => [documents.state.activeId, documents.state.tabs.map((tab) => [tab.path, tab.content, tab.view])],
  () => persistSession(),
  { deep: true }
)

async function saveActiveDoc(saveAs = false): Promise<void> {
  const tab = activeTab.value
  if (!tab) return
  const ok = saveAs ? await documents.saveAs(tab.docId) : await documents.save(tab.docId)
  if (!ok) {
    if (tab.pendingDisk) {
      dismissedConflicts.value.delete(tab.docId)
      ui.openConflict(tab.docId)
    } else if (tab.errorMessage) {
      ui.toast(tab.errorMessage, 'error')
    }
  } else {
    ui.toast(t('saved'), 'success')
  }
}

async function handleMenuCommand(command: MenuCommand): Promise<void> {
  if (ui.state.dialog === 'gallery' && command.command !== 'view.language') {
    if (conflictTab.value || ui.state.statusMessage || openingExample.value) return
    switch (command.command) {
      case 'edit.undo':
      case 'edit.redo':
        if (document.activeElement instanceof HTMLInputElement) {
          document.execCommand(command.command === 'edit.undo' ? 'undo' : 'redo')
        }
        return
      case 'edit.find':
        gallery.value?.focusSearch()
        return
      case 'view.toggleTheme':
        break
      default:
        return
    }
  }
  switch (command.command) {
    case 'file.new':
      await documents.createNew('')
      break
    case 'file.open':
      await documents.openDialog()
      break
    case 'file.openFolder':
      await chooseFolder()
      break
    case 'file.openRecent': {
      const payload = command.payload as { path?: string; clear?: boolean } | undefined
      if (payload?.clear) {
        try {
          await api.app.clearRecentFiles()
          ui.toast(t('recentCleared'))
        } catch {
          ui.toast(t('recentClearFailed'), 'error')
        }
        break
      }
      if (payload?.path) await documents.openPath(payload.path)
      break
    }
    case 'file.save':
      await saveActiveDoc(false)
      break
    case 'file.saveAll':
    case 'file.closeOthers':
    case 'file.closeSaved': {
      const result = await documents.bulk(command.command)
      ui.setStatus(
        t('bulkResult', {
          done: result.done,
          total: result.total,
          reason: result.reason ? t(result.reason) : t('ok')
        })
      )
      break
    }
    case 'file.saveAs':
      await saveActiveDoc(true)
      break
    case 'file.closeTab':
      if (activeTab.value) await documents.close(activeTab.value.docId)
      break
    case 'edit.undo':
      editorRef.value?.undo()
      break
    case 'edit.redo':
      editorRef.value?.redo()
      break
    case 'edit.find':
      editorRef.value?.find()
      break
    case 'edit.replace':
      editorRef.value?.replace()
      break
    case 'edit.selectAll':
      editorRef.value?.selectAll()
      break
    case 'edit.cut':
    case 'edit.copy':
    case 'edit.paste':
      document.execCommand(
        command.command === 'edit.cut' ? 'cut' : command.command === 'edit.copy' ? 'copy' : 'paste'
      )
      break
    case 'view.zoomIn':
      previewRef.value?.zoomIn()
      break
    case 'view.zoomOut':
      previewRef.value?.zoomOut()
      break
    case 'view.zoomReset':
      previewRef.value?.resetZoom()
      break
    case 'view.fit':
      previewRef.value?.fit()
      break
    case 'view.toggleTheme':
      settings.toggleTheme()
      break
    case 'view.language':
      if (command.payload === 'ru' || command.payload === 'en')
        settings.update({ ui: { language: command.payload } })
      break
    case 'view.toggleEditor':
      if (showPreview.value) settings.update({ ui: { showEditor: !showEditor.value } })
      break
    case 'view.togglePreview':
      if (showEditor.value) settings.update({ ui: { showPreview: !showPreview.value } })
      break
    case 'help.shortcuts':
      ui.openDialog('shortcuts')
      break
    case 'help.about':
      ui.openDialog('about')
      break
    default:
      break
  }
}

function startDrag(event: PointerEvent): void {
  event.preventDefault()
  splitDragging.value = true
  const element = workspace.value
  if (!element) return
  const rect = element.getBoundingClientRect()
  const onMove = (moveEvent: PointerEvent): void => {
    const next = (moveEvent.clientX - rect.left) / rect.width
    settings.setSplitRatio(next)
  }
  const onUp = (): void => {
    splitDragging.value = false
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
}

let exportDocId: string | undefined
watch(
  () => documents.state.activeId,
  (id) => {
    if (ui.state.dialog === 'export' && id !== exportDocId) ui.closeDialog()
  }
)

function openExport(): void {
  if (!activeTab.value?.render.svg || !canExport.value) {
    ui.toast(t('exportDisabled'), 'error')
    return
  }
  exportDocId = activeTab.value.docId
  ui.openDialog('export')
}

async function runExport(): Promise<void> {
  const tab = activeTab.value
  if (!tab?.render.svg || tab.docId !== exportDocId || !canExport.value) {
    ui.toast(t('exportDisabled'), 'error')
    return
  }
  const prepared = prepareSvgForExport(tab.render.svg, tab.render.width, tab.render.height)
  if (!prepared.ok) {
    ui.toast(prepared.reason, 'error')
    return
  }
  ui.closeDialog()
  try {
    const result = await api.export.svg({
      suggestedName: exportFileName(tab.displayName, 'svg'),
      svg: prepared.value.svg
    })
    if (result.ok) ui.toast(t('exported', { format: 'SVG', path: result.path }), 'success')
    else if (!result.canceled) ui.toast(result.message, 'error')
  } catch {
    ui.toast(t('EXPORT_WRITE_FAILED'), 'error')
  }
}

async function restoreRecovery(entry: RecoveryEntryMeta): Promise<void> {
  if (entry.restorable === false) return
  const full = await api.recovery.read(entry.docId)
  if (!full) {
    ui.toast(t('recoveryCorrupt'), 'error')
    return
  }
  if (!isRestorableRecovery(full)) {
    ui.toast(t('recoveryUnsupported'), 'error')
    recoveryEntries.value = await api.recovery.list()
    return
  }
  let restored: DocumentTab
  try {
    restored = await documents.restoreRecovery(full)
  } catch {
    ui.toast(t('recoveryWriteFailed'), 'error')
    return
  }
  if (restored.recoveryError) {
    ui.toast(t(restored.recoveryError), 'error')
    // При отказе drop вкладка и новая копия уже созданы: не предлагаем повторный restore.
    if (restored.recoveryError !== 'recoveryDropFailed') return
  }
  recoveryEntries.value = recoveryEntries.value.filter((item) => item.docId !== entry.docId)
  if (recoveryEntries.value.length === 0) ui.closeDialog()
  if (!restored.recoveryError) ui.toast(t('restored'), 'success')
}

async function discardRecovery(entry: RecoveryEntryMeta): Promise<void> {
  try {
    await api.recovery.drop(entry.docId)
  } catch {
    ui.toast(t('recoveryDropFailed'), 'error')
    return
  }
  recoveryEntries.value = recoveryEntries.value.filter((item) => item.docId !== entry.docId)
  if (recoveryEntries.value.length === 0) ui.closeDialog()
}

async function resolveConflict(
  action: 'reload' | 'keep' | 'openCopy',
  shownLocal: string,
  shownDisk: DiskSnapshot | null
): Promise<void> {
  const docId = ui.state.conflictDocId
  if (!docId) return
  const tab = documents.findTab(docId)
  if (
    !tab ||
    tab.content !== shownLocal ||
    tab.pendingDisk?.hash !== shownDisk?.hash ||
    tab.pendingDisk?.mtimeMs !== shownDisk?.mtimeMs ||
    tab.pendingDisk?.path !== shownDisk?.path ||
    tab.pendingDisk?.observation?.version !== shownDisk?.observation?.version ||
    tab.pendingDisk?.observation?.binding !== shownDisk?.observation?.binding ||
    tab.pending
  )
    return
  const key = conflictKey(tab)
  const applied = await documents.resolveConflict(docId, action)
  if (
    !applied ||
    documents.findTab(docId) !== tab ||
    conflictKey(tab) !== key ||
    (action !== 'reload' && tab.content !== shownLocal)
  )
    return
  dismissedConflicts.value.set(docId, key)
  if (ui.state.conflictDocId === docId) ui.closeConflict()
  if (action === 'keep') ui.toast(t('keepHint'))
  if (action === 'reload' && !documents.findTab(docId)?.recoveryError) ui.toast(t('diskLoaded'))
  if (action === 'openCopy') ui.toast(t('diskOpened'))
}

function goToLine(line: number): void {
  editorRef.value?.goToLine(line)
}

let closePending = false
onMounted(async () => {
  appInfo.value = await api.app.getInfo().catch(() => null)
  if (appInfo.value) explorer.setPlatform(appInfo.value.platform)
  await settings.init()
  // Медленный сохранённый root не задерживает восстановление документов.
  const explorerReady = explorer.init().catch(() => {
    explorerError('unavailable')
  })

  unsubscribers.push(api.app.onMenuCommand((command) => void handleMenuCommand(command)))
  unsubscribers.push(
    api.app.onOpenPaths((paths) => {
      void openExternal(paths)
    })
  )
  unsubscribers.push(
    api.app.onCloseRequest(async () => {
      if (closePending) return
      closePending = true
      sessionPaused = true
      sessionGeneration++
      if (sessionTimer) clearTimeout(sessionTimer)
      editorRef.value?.capture()
      try {
        const canClose = await documents.closeAll(async () => {
          await sessionWrites.run('session', async () => api.app.setSession(await documents.sessionPaths()))
          await settings.flush()
        })
        if (!canClose) {
          sessionPaused = false
          persistSession()
        }
        if (canClose) explorer.dispose()
        await api.app.respondClose(canClose ? 'close' : 'cancel')
      } catch {
        sessionPaused = false
        await api.app.respondClose('cancel')
      } finally {
        closePending = false
      }
    })
  )
  unsubscribers.push(api.doc.onChanged((event) => void documents.handleChanged(event)))
  unsubscribers.push(api.doc.onMissing((event) => documents.handleMissing(event)))
  unsubscribers.push(api.doc.onAppeared((event) => void documents.handleAppeared(event)))
  unsubscribers.push(api.doc.onRebound(documents.handleRebound))
  unsubscribers.push(
    api.doc.onWatchError((event) =>
      ui.toast(event.message === t('OPEN_UNSTABLE') ? event.message : t('watchFailed'), 'error')
    )
  )

  const session = await api.app.getSession()
  let opened = 0
  const missing: string[] = []
  for (const path of session.openPaths) {
    const view = session.views?.find((entry) => entry.path === path)?.view
    const tab = await documents.openPath(path, true, view)
    if (tab) {
      opened += 1
    } else missing.push(path)
  }
  if (opened === 0) await documents.createNew('')
  for (const path of missing.slice(0, 3)) {
    ui.toast(t('sessionMissing', { path: path.split(/[\\/]/).pop() ?? path }), 'error')
  }
  if (session.activePath) {
    const tab = documents.state.tabs.find((item) => item.path === session.activePath)
    if (tab) documents.activate(tab.docId)
  }

  recoveryEntries.value = await api.recovery.list().catch(() => [])
  await explorerReady
  sessionPaused = false
  if (recoveryEntries.value.length > 0) ui.openDialog('recovery')
  else await api.app.ready()

  installTestHooks()
})

function installTestHooks(): void {
  if (!appInfo.value?.e2e) return
  const testWindow = window as unknown as { __MDE_TEST__?: unknown }
  testWindow.__MDE_TEST__ = {
    getEditorHistory: () => ({ content: activeTab.value?.content, ...editorRef.value?.historySnapshot() }),
    getState: () => ({
      cacheSizes: { render: mermaidRenderer.cacheSize, editor: editorRef.value?.cacheSize() ?? 0 },
      activeId: documents.state.activeId,
      tabs: documents.state.tabs.map((tab) => ({
        docId: tab.docId,
        path: tab.path,
        displayName: tab.displayName,
        content: tab.content,
        saveState: tab.saveState,
        diskState: tab.diskState,
        eol: tab.eol,
        bom: tab.bom,
        cursor: tab.cursor,
        view: tab.view,
        closing: tab.closing,
        recoveryError: tab.recoveryError,
        render: {
          kind: tab.render.kind,
          diagramType: tab.render.diagramType,
          svgLength: tab.render.svg?.length ?? 0,
          width: tab.render.width,
          height: tab.render.height,
          ms: tab.render.ms,
          error: tab.render.error
        }
      }))
    }),
    getActiveId: () => documents.state.activeId,
    setContent: (docId: string, content: string) => {
      documents.setContent(docId, content)
    },
    openPath: (path: string) => documents.openPath(path),
    save: async () => {
      const tab = activeTab.value
      return tab ? documents.save(tab.docId) : false
    },
    saveAs: async () => {
      const tab = activeTab.value
      return tab ? documents.saveAs(tab.docId) : false
    },
    closeAll: () => documents.closeAll(),
    activate: (docId: string) => documents.activate(docId),
    waitForRender: async (timeoutMs = 15000): Promise<string> => {
      const started = Date.now()
      while (Date.now() - started < timeoutMs) {
        const tab = activeTab.value
        if (tab && ['ok', 'error', 'timeout', 'idle'].includes(tab.render.kind)) {
          return tab.render.kind
        }
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      throw new Error('waitForRender timeout')
    }
  }
}

async function onDrop(event: DragEvent): Promise<void> {
  if (!event.dataTransfer?.files.length) return
  event.preventDefault()
  if (ui.state.dialog === 'gallery') return
  await openExternal(
    Array.from(event.dataTransfer.files, (file) => api.doc.droppedPath(file)).filter(Boolean)
  )
}

onBeforeUnmount(() => {
  unmounted = true
  explorer.dispose()
  for (const unsubscribe of unsubscribers) unsubscribe()
  mermaidRenderer.cancel()
})
</script>

<template>
  <div class="app" @dragover.prevent @drop="onDrop">
    <TabBar
      ref="tabBarRef"
      :tabs="documents.state.tabs"
      :active-id="documents.state.activeId"
      @select="selectTab"
      @move="moveTab"
      @close="(docId) => void documents.close(docId)"
      @create="() => void documents.createNew('')"
    />

    <div class="workspace-toolbar" role="group" :aria-label="t('paneControls')">
      <button class="tool-btn" type="button" :disabled="!canExport" @click="copyDiagram()">
        {{ t('copySvg') }}
      </button>
      <button class="tool-btn" type="button" @click="ui.openDialog('settings')">{{ t('settings') }}</button>
      <button class="tool-btn" type="button" @click="showExamples">
        {{ t('gallery') }}
      </button>
      <button
        class="tool-btn"
        type="button"
        :aria-pressed="explorer.state.visible"
        :title="t('explorer')"
        @click="explorer.setVisible(!explorer.state.visible)"
      >
        {{ t('explorer') }}
      </button>
      <button
        class="tool-btn"
        type="button"
        :aria-pressed="showEditor"
        :disabled="!showPreview"
        :title="t('showEditor')"
        @click="handleMenuCommand({ command: 'view.toggleEditor' })"
      >
        {{ t('codePane') }}
      </button>
      <button
        class="tool-btn"
        type="button"
        :aria-pressed="showPreview"
        :disabled="!showEditor"
        :title="t('showPreview')"
        @click="handleMenuCommand({ command: 'view.togglePreview' })"
      >
        {{ t('diagram') }}
      </button>
      <button
        class="tool-btn canvas-toggle"
        type="button"
        :aria-pressed="sharedCanvas"
        :aria-label="t('sharedCanvas')"
        :title="t('sharedCanvas')"
        @click="toggleCanvas"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
          <rect x="1" y="2" width="6" height="12" rx="1" />
          <rect x="9" y="2" width="6" height="12" rx="1" />
          <path d="M1 5h6m2 0h6" />
        </svg>
        <span>{{ t('sharedCanvas') }}</span>
      </button>
    </div>
    <div class="explorer-workspace">
      <FileExplorer
        v-if="explorer.state.visible"
        :store="explorer"
        :active-path="activeExplorerPath"
        @choose="chooseFolder"
        @error="explorerError"
        @open="(path) => documents.openPath(path)"
      />
      <div ref="workspace" class="workspace" :class="{ 'is-dragging': splitDragging }">
        <div v-show="showEditor" class="pane-wrap" :style="editorStyle">
          <EditorPane
            ref="editorRef"
            :tab="activeTab"
            :tabs="documents.state.tabs"
            :theme="theme"
            :visible="showEditor"
            :preferences="settings.state.settings.editor"
            @change="(docId, content) => documents.setSource(docId, content)"
            @cursor="(docId, line, column) => documents.setCursor(docId, { line, column })"
            @scroll="
              (docId, scroll) => {
                const tab = documents.findTab(docId)
                if (tab) tab.view.scroll = scroll
              }
            "
          />
        </div>
        <Splitter
          v-if="bothVisible"
          :dragging="splitDragging"
          :ratio="ratio"
          @ratio="settings.setSplitRatio"
          @start="startDrag"
        />
        <div v-show="showPreview" class="pane-wrap" :style="previewStyle">
          <PreviewPane
            :key="String(sharedCanvas)"
            ref="previewRef"
            :tab="activeTab"
            :canvas-tabs="sharedCanvas ? documents.state.tabs : undefined"
            :can-export="canExport"
            @select="selectDiagram"
            @move="moveTab"
            @export="openExport"
            @locate="goToLine"
            @view="
              (docId, patch) => {
                const tab = documents.findTab(docId)
                if (tab) Object.assign(tab.view.preview, patch)
              }
            "
          />
        </div>
      </div>
    </div>

    <ErrorPanel
      v-if="errorInfo"
      :message="errorInfo.message"
      :line="errorInfo.line"
      @locate="goToLine"
      @dismiss="errorDismissed = true"
    />

    <StatusBar :tab="activeTab" :mermaid-version="MERMAID_VERSION" />
    <div v-if="activeTab && ['deleted', 'unavailable'].includes(activeTab.diskState)">
      <button type="button" @click="documents.chooseFile(activeTab.docId)">{{ t('chooseMoved') }}</button>
    </div>
    <div v-if="activeTab?.recoveryError" role="alert">{{ t(activeTab.recoveryError) }}</div>

    <AboutDialog v-if="ui.state.dialog === 'about'" :info="appInfo" @close="ui.closeDialog()" />
    <SettingsDialog
      v-if="ui.state.dialog === 'settings'"
      :settings="settings.state.settings"
      @update="settings.update"
      @close="ui.closeDialog()"
    />
    <ExamplesDialog
      v-if="ui.state.dialog === 'gallery'"
      ref="gallery"
      :theme="theme"
      :preview="examplePreview"
      :busy="openingExample"
      :failed="exampleFailed"
      :blocked="!!conflictTab || !!ui.state.statusMessage"
      @open="openExample"
      @close="ui.closeDialog()"
    />
    <ShortcutsDialog v-if="ui.state.dialog === 'shortcuts'" :is-mac="isMac" @close="ui.closeDialog()" />
    <RecoveryDialog
      v-if="ui.state.dialog === 'recovery'"
      :entries="recoveryEntries"
      @restore="(entry) => void restoreRecovery(entry)"
      @discard="(entry) => void discardRecovery(entry)"
      @close="ui.closeDialog()"
    />
    <ExportDialog
      v-if="ui.state.dialog === 'export' && activeTab"
      :document-name="exportFileName(activeTab.displayName, 'svg')"
      @close="ui.closeDialog()"
      @export="runExport"
    />
    <ConflictDialog
      v-if="conflictTab"
      :key="conflictKey(conflictTab)"
      :file-name="conflictTab.displayName"
      :local="conflictTab.content"
      :disk="conflictTab.pendingDisk"
      @choose="(action, local, disk) => void resolveConflict(action, local, disk)"
      @close="dismissConflict()"
    />

    <ToastHost :inert="ui.state.dialog === 'gallery'" :toasts="ui.state.toasts" @dismiss="ui.dismissToast" />

    <BaseDialog v-if="ui.state.statusMessage" :title="t('status')" @close="ui.setStatus(null)">
      <p style="margin: 0">{{ ui.state.statusMessage }}</p>
    </BaseDialog>
  </div>
</template>

<style scoped>
.pane-wrap {
  display: flex;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
</style>
