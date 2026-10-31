<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { MERMAID_VERSION, SESSION_DEBOUNCE_MS } from '@shared/constants'
import type {
  AppInfo,
  MenuCommand,
  PngBackground,
  PngScale,
  RecoveryEntryMeta,
  ResolvedTheme
} from '@shared/ipc'
import { getApi } from './api'
import { createDocumentStore, type DocumentTab } from './stores/documentStore'
import { createSettingsStore } from './stores/settingsStore'
import { createUiStore } from './stores/uiStore'
import { mermaidRenderer, type RenderOutcome } from './mermaid/MermaidRenderer'
import { backgroundFor, exportFileName, prepareSvgForExport } from './export/ExportService'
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

const api = getApi()
const documents = createDocumentStore(api)
const settings = createSettingsStore(api)
const ui = createUiStore()

const appInfo = ref<AppInfo | null>(null)
const recoveryEntries = ref<RecoveryEntryMeta[]>([])
const splitDragging = ref(false)
const errorDismissed = ref(false)
const workspace = ref<HTMLElement | null>(null)
const editorRef = ref<InstanceType<typeof EditorPane> | null>(null)
const previewRef = ref<InstanceType<typeof PreviewPane> | null>(null)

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
  const render = activeTab.value?.render
  if (!render) return null
  if (render.kind === 'error' && render.error) {
    return { message: render.error.message, line: render.error.line }
  }
  if (render.kind === 'timeout') {
    return {
      message: 'Рендеринг занимает слишком много времени. Попробуйте упростить диаграмму.',
      line: undefined
    }
  }
  return null
})

const unsubscribers: Array<() => void> = []
let sessionTimer: ReturnType<typeof setTimeout> | null = null
const renderKeys = new Map<string, string>()

function hashString(value: string): string {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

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
  const key = `${tab.docId}:${tab.content.length}:${hashString(tab.content)}:${theme.value}`
  if (renderKeys.get(tab.docId) === key) return
  renderKeys.set(tab.docId, key)
  documents.setRender(tab.docId, { kind: 'rendering' })
  mermaidRenderer.schedule(tab.docId, tab.content, theme.value, (outcome) => {
    applyOutcome(tab.docId, outcome)
  })
}

watch(
  [() => activeTab.value?.docId, () => activeTab.value?.content, theme],
  () => {
    if (activeTab.value) scheduleRender(activeTab.value)
    errorDismissed.value = false
  },
  { immediate: false }
)

watch(
  () => ui.state.dialog,
  () => undefined
)

watch(
  () => documents.dirtyCount.value,
  (count) => {
    void api.app.setDirtyCount(count)
  },
  { immediate: true }
)

watch(
  () => documents.state.tabs.map((tab) => `${tab.docId}:${tab.diskState}:${tab.saveState}`).join('|'),
  () => {
    if (ui.state.dialog === 'recovery') return
    const conflictTab = documents.state.tabs.find(
      (tab) => tab.diskState === 'external-change' && tab.pendingDisk && tab.saveState !== 'clean'
    )
    if (conflictTab && !ui.state.conflictDocId) ui.openConflict(conflictTab.docId)
  }
)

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
  if (sessionTimer) clearTimeout(sessionTimer)
  sessionTimer = setTimeout(() => {
    sessionTimer = null
    void api.app.setSession(documents.sessionPaths()).catch(() => undefined)
  }, SESSION_DEBOUNCE_MS)
}

watch(
  () =>
    documents.state.tabs.map((tab) => `${tab.docId}:${tab.path ?? ''}`).join('|') + documents.state.activeId,
  () => persistSession()
)

async function saveActiveDoc(saveAs = false): Promise<void> {
  const tab = activeTab.value
  if (!tab) return
  const ok = saveAs ? await documents.saveAs(tab.docId) : await documents.save(tab.docId)
  if (!ok) {
    if (tab.pendingDisk) {
      ui.openConflict(tab.docId)
    } else if (tab.errorMessage) {
      ui.toast(tab.errorMessage, 'error')
    }
  } else {
    ui.toast('Сохранено', 'success')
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
    case 'file.openRecent': {
      const payload = command.payload as { path?: string; clear?: boolean } | undefined
      if (payload?.clear) {
        settings.update({ recentFiles: [] })
        ui.toast('Список недавних файлов очищен')
        break
      }
      if (payload?.path) await documents.openPath(payload.path)
      break
    }
    case 'file.save':
      await saveActiveDoc(false)
      break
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
    case 'view.toggleEditor':
      settings.update({ ui: { showEditor: !showEditor.value } })
      break
    case 'view.togglePreview':
      settings.update({ ui: { showPreview: !showPreview.value } })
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
    ui.toast('Экспорт недоступен: исправьте ошибку в диаграмме', 'error')
    return
  }
  ui.openDialog('export')
}

async function runExport(options: {
  format: 'svg' | 'png'
  scale: PngScale
  background: PngBackground
}): Promise<void> {
  const tab = activeTab.value
  if (!tab?.render.svg || tab.render.kind !== 'ok') {
    ui.toast('Экспорт недоступен: исправьте ошибку в диаграмме', 'error')
    return
  }
  const background = options.format === 'png' ? backgroundFor(options.background, theme.value) : null
  const prepared = prepareSvgForExport(tab.render.svg, tab.render.width, tab.render.height, null)
  if (!prepared.ok) {
    ui.toast(prepared.reason, 'error')
    return
  }
  ui.closeDialog()
  if (options.format === 'svg') {
    const result = await api.export.svg({
      suggestedName: exportFileName(tab.displayName, 'svg'),
      svg: prepared.value.svg
    })
    if (result.ok) ui.toast(`SVG сохранён: ${result.path}`, 'success')
    else if (!('canceled' in result) || !result.canceled) ui.toast(result.message, 'error')
    return
  }
  const result = await api.export.png({
    suggestedName: exportFileName(tab.displayName, 'png'),
    svg: prepared.value.svg,
    width: prepared.value.width,
    height: prepared.value.height,
    scale: options.scale,
    background
  })
  if (result.ok) {
    ui.toast(`PNG сохранён: ${result.path}`, 'success')
  } else if (!('canceled' in result) || !result.canceled) {
    ui.toast(result.message, 'error')
  }
}

async function restoreRecovery(entry: RecoveryEntryMeta): Promise<void> {
  const full = await api.recovery.read(entry.docId)
  if (!full) {
    ui.toast('Резервная копия повреждена', 'error')
    return
  }
  await documents.restoreRecovery(full)
  await api.recovery.drop(entry.docId)
  recoveryEntries.value = recoveryEntries.value.filter((item) => item.docId !== entry.docId)
  if (recoveryEntries.value.length === 0) ui.closeDialog()
  ui.toast('Документ восстановлен', 'success')
}

async function discardRecovery(entry: RecoveryEntryMeta): Promise<void> {
  await api.recovery.drop(entry.docId)
  recoveryEntries.value = recoveryEntries.value.filter((item) => item.docId !== entry.docId)
  if (recoveryEntries.value.length === 0) ui.closeDialog()
}

async function resolveConflict(action: 'reload' | 'keep' | 'openCopy'): Promise<void> {
  const docId = ui.state.conflictDocId
  if (!docId) return
  await documents.resolveConflict(docId, action)
  ui.closeConflict()
  if (action === 'keep') ui.toast('Ваша версия останется; при сохранении файл будет перезаписан')
  if (action === 'reload') ui.toast('Загружена версия с диска')
  if (action === 'openCopy') ui.toast('Версия с диска открыта в новой вкладке')
}

function goToLine(line: number): void {
  editorRef.value?.goToLine(line)
}

onMounted(async () => {
  appInfo.value = await api.app.getInfo().catch(() => null)
  await settings.init()
  await mermaidRenderer.prepare(settings.state.resolvedTheme).catch(() => undefined)

  unsubscribers.push(api.app.onMenuCommand((command) => void handleMenuCommand(command)))
  unsubscribers.push(
    api.app.onCloseRequest(async () => {
      const canClose = await documents.closeAll()
      await api.app.respondClose(canClose ? 'close' : 'cancel')
    })
  )
  unsubscribers.push(api.doc.onChanged((event) => void documents.handleChanged(event)))
  unsubscribers.push(api.doc.onMissing((event) => documents.handleMissing(event)))
  unsubscribers.push(api.doc.onAppeared((event) => void documents.handleAppeared(event)))
  unsubscribers.push(api.doc.onWatchError(() => ui.toast('Не удалось отслеживать изменения файла', 'error')))

  const session = await api.app.getSession()
  let opened = 0
  const missing: string[] = []
  for (const path of session.openPaths) {
    const tab = await documents.openPath(path, true)
    if (tab) opened += 1
    else missing.push(path)
  }
  if (opened === 0) await documents.createNew('')
  for (const path of missing.slice(0, 3)) {
    ui.toast(`Не удалось открыть файл из прошлой сессии: ${path.split(/[\\/]/).pop() ?? path}`, 'error')
  }
  if (session.activePath) {
    const tab = documents.state.tabs.find((item) => item.path === session.activePath)
    if (tab) documents.activate(tab.docId)
  }

  recoveryEntries.value = await api.recovery.list().catch(() => [])
  if (recoveryEntries.value.length > 0) ui.openDialog('recovery')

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

onBeforeUnmount(() => {
  for (const unsubscribe of unsubscribers) unsubscribe()
  mermaidRenderer.cancel()
})
</script>

<template>
  <div class="app">
    <TabBar
      :tabs="documents.state.tabs"
      :active-id="documents.state.activeId"
      @select="documents.activate"
      @close="(docId) => void documents.close(docId)"
      @create="() => void documents.createNew('')"
    />

    <div ref="workspace" class="workspace" :class="{ 'is-dragging': splitDragging }">
      <div v-show="showEditor" class="pane-wrap" :style="editorStyle">
        <EditorPane
          ref="editorRef"
          :tab="activeTab"
          :theme="theme"
          @change="(docId, content) => documents.setContent(docId, content)"
          @cursor="(docId, line, column) => documents.setCursor(docId, { line, column })"
        />
      </div>
      <Splitter v-if="bothVisible" :dragging="splitDragging" @start="startDrag" />
      <div v-show="showPreview" class="pane-wrap" :style="previewStyle">
        <PreviewPane ref="previewRef" :tab="activeTab" @export="openExport" @locate="goToLine" />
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

    <AboutDialog v-if="ui.state.dialog === 'about'" :info="appInfo" @close="ui.closeDialog()" />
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
      :width="activeTab.render.width"
      :height="activeTab.render.height"
      :default-scale="settings.state.settings.export.pngScale"
      :default-background="settings.state.settings.export.pngBackground"
      @close="ui.closeDialog()"
      @export="(options) => void runExport(options)"
    />
    <ConflictDialog
      v-if="ui.state.conflictDocId && documents.findTab(ui.state.conflictDocId)"
      :file-name="documents.findTab(ui.state.conflictDocId)?.displayName ?? ''"
      @choose="(action) => void resolveConflict(action)"
      @close="ui.closeConflict()"
    />

    <ToastHost :toasts="ui.state.toasts" @dismiss="ui.dismissToast" />

    <BaseDialog v-if="ui.state.statusMessage" title="Статус" @close="ui.setStatus(null)">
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
