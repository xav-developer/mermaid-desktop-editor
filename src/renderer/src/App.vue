<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { MERMAID_VERSION, SESSION_DEBOUNCE_MS } from '@shared/constants'
import type { AppInfo, DiskSnapshot, MenuCommand, RecoveryEntryMeta, ResolvedTheme } from '@shared/ipc'
import { getApi } from './api'
import { createDocumentStore, type DocumentTab } from './stores/documentStore'
import { createSettingsStore } from './stores/settingsStore'
import { createUiStore } from './stores/uiStore'
import { mermaidRenderer, type RenderOutcome } from './mermaid/MermaidRenderer'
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
import { examples } from './examples'
import { documentSource } from './editor/documentSource'
import { t } from './i18n'
import { language } from './i18n'
import { mermaidBlocks, blockSource } from '@shared/markdown'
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
function openExternal(paths: string[]): Promise<void> {
  externalQueue = externalQueue
    .catch(() => undefined)
    .then(async () => {
      const result = await api.explorer.external(paths)
      if (result.root) explorerError(await explorer.accept(result.root))
      if (result.ignoredFolders) ui.toast(t('explorerSingleRoot', { count: result.ignoredFolders }))
      for (const path of result.files) await documents.openPath(path)
    })
    .catch(() => {
      explorerError('unavailable')
    })
  return externalQueue
}

const appInfo = ref<AppInfo | null>(null)
const recoveryEntries = ref<RecoveryEntryMeta[]>([])
const splitDragging = ref(false)
const errorDismissed = ref(false)
const workspace = ref<HTMLElement | null>(null)
const editorRef = ref<InstanceType<typeof EditorPane> | null>(null)
const previewRef = ref<InstanceType<typeof PreviewPane> | null>(null)
const batch = ref<{
  sources: Array<{ index: number; source: string; selected: boolean }>
  name: string
  theme: ResolvedTheme
  overwrite: boolean
  running: boolean
  canceled: boolean
  token: string | null
  results: string[]
} | null>(null)

async function copyDiagram(): Promise<void> {
  const tab = activeTab.value
  if (!tab?.render.svg || tab.render.kind !== 'ok') return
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
function openBatch(): void {
  const tab = activeTab.value
  if (!tab || tab.format !== 'markdown') return
  batch.value = {
    sources: mermaidBlocks(tab.content).map((block, index) => ({
      index: index + 1,
      source: blockSource(tab.content, block),
      selected: true
    })),
    name: tab.displayName,
    theme: theme.value,
    overwrite: false,
    running: false,
    canceled: false,
    token: null,
    results: []
  }
}
async function cancelBatch(): Promise<void> {
  const job = batch.value
  if (!job) return
  job.canceled = true
  await api.render.cancel('export')
  if (job.token) await api.export.batchEnd(job.token)
  if (!job.running) batch.value = null
}
async function runBatch(): Promise<void> {
  const job = batch.value
  if (!job || job.running) return
  job.running = true
  const renderLanguage = language.value
  try {
    job.token = await api.export.batchStart({ name: job.name, overwrite: job.overwrite })
    if (!job.token) return
    for (const item of job.sources.filter((item) => item.selected)) {
      if (job.canceled) break
      const rendered = await api.render.run({
        code: item.source,
        theme: job.theme,
        language: renderLanguage,
        kind: 'export'
      })
      if (job.canceled) break
      if (rendered.kind !== 'ok') {
        job.results.push(`${item.index}: ${rendered.kind === 'error' ? rendered.message : rendered.kind}`)
        continue
      }
      const prepared = prepareSvgForExport(rendered.svg, rendered.width, rendered.height)
      if (!prepared.ok) {
        job.results.push(`${item.index}: ${prepared.reason}`)
        continue
      }
      const result = await api.export.batchWrite(job.token, item.index, {
        svg: prepared.value.svg
      })
      job.results.push(
        `${item.index}: ${result.ok ? `${t(result.skipped ? 'batchSkipped' : 'batchWritten')} ${result.path}` : result.canceled ? t('cancel') : result.message}`
      )
      if (!result.ok && result.canceled) break
    }
  } catch {
    job.results.push(t('EXPORT_WRITE_FAILED'))
  } finally {
    if (job.token) await api.export.batchEnd(job.token)
    job.running = false
  }
}

const activeTab = documents.active
const theme = computed<ResolvedTheme>(() => settings.state.resolvedTheme)
const isMac = computed(() => appInfo.value?.platform === 'darwin')

const showEditor = computed(() => settings.state.settings.ui.showEditor)
const showPreview = computed(() => settings.state.settings.ui.showPreview)
const bothVisible = computed(() => showEditor.value && showPreview.value)
const ratio = computed(() => settings.state.settings.ui.splitRatio)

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
const renderKeys = new Map<string, { key: string; outcome: RenderOutcome }>()
let renderGeneration = 0
let sessionPaused = true
let sessionGeneration = 0
const sessionWrites = new SerialQueue()

function applyOutcome(docId: string, outcome: RenderOutcome): void {
  switch (outcome.kind) {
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

function scheduleRender(tab: DocumentTab): void {
  const source = documentSource(tab)
  const renderTheme = theme.value
  const key = `${renderTheme}:${source}`
  const generation = ++renderGeneration
  mermaidRenderer.cancel()
  const completed = renderKeys.get(tab.docId)
  if (completed?.key === key) {
    applyOutcome(tab.docId, completed.outcome)
    return
  }
  documents.setRender(tab.docId, { kind: 'rendering' })
  mermaidRenderer.schedule(tab.docId, source, renderTheme, (outcome) => {
    if (
      generation !== renderGeneration ||
      activeTab.value?.docId !== tab.docId ||
      documentSource(tab) !== source ||
      theme.value !== renderTheme ||
      !documents.findTab(tab.docId)
    )
      return
    renderKeys.set(tab.docId, { key, outcome })
    applyOutcome(tab.docId, outcome)
  })
}

watch(
  [() => activeTab.value?.docId, () => activeTab.value && documentSource(activeTab.value), theme],
  () => {
    if (activeTab.value) scheduleRender(activeTab.value)
    else {
      renderGeneration++
      mermaidRenderer.cancel()
    }
    errorDismissed.value = false
  },
  { immediate: false }
)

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
  () => [
    documents.state.activeId,
    documents.state.tabs.map((tab) => [
      tab.path,
      tab.content,
      tab.view,
      tab.blockViews,
      tab.blockIds,
      tab.selectedBlock
    ])
  ],
  () => persistSession(),
  { deep: true }
)

watch(
  () => documents.state.tabs.map((tab) => tab.docId),
  (ids) => {
    for (const id of renderKeys.keys()) if (!ids.includes(id)) renderKeys.delete(id)
  }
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
        settings.update({ recentFiles: [] })
        ui.toast(t('recentCleared'))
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

function openExport(): void {
  if (!activeTab.value?.render.svg || activeTab.value.render.kind !== 'ok') {
    ui.toast(t('exportDisabled'), 'error')
    return
  }
  ui.openDialog('export')
}

async function runExport(): Promise<void> {
  const tab = activeTab.value
  if (!tab?.render.svg || tab.render.kind !== 'ok') {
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
  const full = await api.recovery.read(entry.docId)
  if (!full) {
    ui.toast(t('recoveryCorrupt'), 'error')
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
  await settings.init()
  // Медленный сохранённый root не задерживает восстановление документов.
  const explorerReady = explorer.init().catch(() => {
    explorerError('unavailable')
  })
  await mermaidRenderer.prepare(settings.state.resolvedTheme).catch(() => undefined)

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
  unsubscribers.push(api.doc.onWatchError(() => ui.toast(t('watchFailed'), 'error')))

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

  if (activeTab.value) scheduleRender(activeTab.value)
  else {
    // После восстановления сессии активная вкладка может появиться позже.
    setTimeout(() => {
      if (activeTab.value) scheduleRender(activeTab.value)
    }, 0)
  }

  installTestHooks()
})

function installTestHooks(): void {
  if (!appInfo.value?.e2e) return
  const testWindow = window as unknown as { __MDE_TEST__?: unknown }
  testWindow.__MDE_TEST__ = {
    getState: () => ({
      cacheSizes: { render: renderKeys.size, editor: editorRef.value?.cacheSize() ?? 0 },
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
  await openExternal(
    Array.from(event.dataTransfer.files, (file) => api.doc.droppedPath(file)).filter(Boolean)
  )
}

onBeforeUnmount(() => {
  explorer.dispose()
  for (const unsubscribe of unsubscribers) unsubscribe()
  mermaidRenderer.cancel()
})
</script>

<template>
  <div class="app" @dragover.prevent @drop="onDrop">
    <TabBar
      :tabs="documents.state.tabs"
      :active-id="documents.state.activeId"
      @select="documents.activate"
      @move="
        (docId, index) => {
          const from = documents.state.tabs.findIndex((tab) => tab.docId === docId)
          if (from >= 0) {
            const [tab] = documents.state.tabs.splice(from, 1)
            if (tab) documents.state.tabs.splice(index, 0, tab)
          }
        }
      "
      @close="(docId) => void documents.close(docId)"
      @create="() => void documents.createNew('')"
    />

    <div class="workspace-toolbar" role="group" :aria-label="t('paneControls')">
      <button
        class="tool-btn"
        type="button"
        :disabled="activeTab?.render.kind !== 'ok'"
        @click="copyDiagram()"
      >
        {{ t('copySvg') }}
      </button>
      <button v-if="activeTab?.format === 'markdown'" class="tool-btn" type="button" @click="openBatch">
        {{ t('batchExport') }}
      </button>
      <button class="tool-btn" type="button" @click="ui.openDialog('settings')">{{ t('settings') }}</button>
      <button class="tool-btn" type="button" @click="ui.openDialog('gallery')">{{ t('gallery') }}</button>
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
    </div>
    <div class="explorer-workspace">
      <FileExplorer
        v-if="explorer.state.visible"
        :store="explorer"
        :active-path="activeExplorerPath"
        @choose="chooseFolder"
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
            @raw="documents.setContent"
            @cursor="(docId, line, column) => documents.setCursor(docId, { line, column })"
            @block="
              (docId, index) => {
                const tab = documents.findTab(docId)
                if (tab) {
                  documents.selectBlock(docId, index)
                }
              }
            "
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
            ref="previewRef"
            :tab="activeTab"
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
    <BaseDialog v-if="batch" :title="t('batchExport')" @close="cancelBatch">
      <label
        ><input v-model="batch.overwrite" type="checkbox" :disabled="batch.running" />{{
          t('batchOverwrite')
        }}</label
      >
      <p v-if="!batch.overwrite">{{ t('skipExisting') }}</p>
      <label v-for="item in batch.sources" :key="item.index" style="display: block"
        ><input v-model="item.selected" type="checkbox" :disabled="batch.running" />{{ t('block') }}
        {{ item.index }}</label
      >
      <button
        type="button"
        :disabled="batch.running || batch.canceled || !batch.sources.some((item) => item.selected)"
        @click="runBatch"
      >
        {{ t('exportAction') }}
      </button>
      <button type="button" @click="cancelBatch">{{ t('cancel') }}</button>
      <p v-for="(result, index) in batch.results" :key="index">{{ result }}</p>
    </BaseDialog>
    <SettingsDialog
      v-if="ui.state.dialog === 'settings'"
      :settings="settings.state.settings"
      @update="settings.update"
      @close="ui.closeDialog()"
    />
    <BaseDialog v-if="ui.state.dialog === 'gallery'" :title="t('gallery')" @close="ui.closeDialog()">
      <button
        v-for="example in examples"
        :key="example.name"
        class="btn"
        type="button"
        @click="
          () => {
            documents.insertExternalContent(example.source, `${example.name}.mmd`)
            ui.closeDialog()
          }
        "
      >
        {{ example.name }}
      </button>
    </BaseDialog>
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

    <ToastHost :toasts="ui.state.toasts" @dismiss="ui.dismissToast" />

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
