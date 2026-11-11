<script setup lang="ts">
import { t, language } from '../i18n'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { mermaidBlocks, replaceBlock } from '@shared/markdown'
import { documentSource } from '../editor/documentSource'
import type { EditorState } from '@codemirror/state'
import type { DocumentTab } from '../stores/documentStore'
import { createEditor, type EditorHandle } from '../editor/createEditor'
import type { ResolvedTheme } from '@shared/ipc'

const props = defineProps<{
  tab: DocumentTab | null
  tabs: DocumentTab[]
  theme: ResolvedTheme
  visible: boolean
}>()

const emit = defineEmits<{
  change: [docId: string, content: string]
  cursor: [docId: string, line: number, column: number]
  block: [docId: string, index: number]
  scroll: [docId: string, scroll: { top: number; left: number }]
}>()

const host = ref<HTMLDivElement | null>(null)
let handle: EditorHandle | null = null
let currentId: string | null = null
let currentBlock = 0
let loadGeneration = 0
let restoring = false
let loadingState = false
let currentSource = ''
let currentRevision = 0
let resumeRestore: (() => void) | null = null
let resizeObserver: ResizeObserver | null = null
const rejected = ref(false)
const blocks = computed(() => (props.tab?.format === 'markdown' ? mermaidBlocks(props.tab.content) : []))
const readOnly = computed(
  () =>
    !props.tab ||
    props.tab.closing ||
    (props.tab.format === 'markdown' && !blocks.value[props.tab.selectedBlock])
)
interface CachedEditor {
  state: EditorState
  source: string
  revision: number
  scroll: { top: number; left: number }
}
const states = new Map<string, Map<number, CachedEditor>>()

function measurable(): boolean {
  const element = handle?.view.scrollDOM
  return Boolean(props.visible && element && element.clientHeight > 0 && element.clientWidth > 0)
}

function persistCursor(): void {
  if (!handle || loadingState) return
  const tab = props.tabs.find((item) => item.docId === currentId)
  if (!tab || tab.selectedBlock !== currentBlock || tab.editorRevision !== currentRevision) return
  const cursor = handle.getCursor()
  // Selection принадлежит EditorState и достоверна без layout, в том числе после hidden Undo.
  if (tab.cursor.line !== cursor.line || tab.cursor.column !== cursor.column)
    emit('cursor', tab.docId, cursor.line, cursor.column)
}

function persistCurrent(): void {
  if (!handle || !currentId) return
  const tab = props.tabs.find((item) => item.docId === currentId)
  if (!tab) return
  persistCursor()
  let cached = states.get(currentId)
  if (!cached) states.set(currentId, (cached = new Map()))
  const captureScroll = !restoring && measurable()
  // История меняется и при скрытом native Undo; DOM scroll в это время недостоверен.
  const scroll = captureScroll
    ? { top: handle.view.scrollDOM.scrollTop, left: handle.view.scrollDOM.scrollLeft }
    : (cached.get(currentBlock)?.scroll ?? { ...tab.view.scroll })
  cached.set(currentBlock, {
    state: handle.getState(),
    source: currentSource,
    revision: currentRevision,
    scroll
  })
  if (captureScroll && tab.selectedBlock === currentBlock) emit('scroll', tab.docId, scroll)
}

function loadTab(tab: DocumentTab | null): void {
  if (!handle) return
  persistCurrent()
  const generation = ++loadGeneration
  resumeRestore = null
  restoring = true
  currentId = tab?.docId ?? null
  currentBlock = tab?.selectedBlock ?? 0
  currentSource = tab ? documentSource(tab) : ''
  currentRevision = tab?.editorRevision ?? 0
  rejected.value = false
  if (!tab) {
    handle.setContent('', true)
    restoring = false
    return
  }
  const cached = states.get(tab.docId)
  if (cached && [...cached.values()].some((entry) => entry.revision !== tab.editorRevision)) cached.clear()
  const existing = cached?.get(currentBlock)
  const reusable = existing?.source === currentSource
  loadingState = true
  try {
    if (existing && reusable) {
      if (handle.getState() !== existing.state) handle.setState(existing.state)
    } else {
      handle.setState(handle.createState(documentSource(tab)))
      const line = handle.view.state.doc.line(Math.min(tab.view.cursor.line, handle.view.state.doc.lines))
      handle.view.dispatch({
        selection: { anchor: Math.min(line.to, line.from + tab.view.cursor.column - 1) }
      })
    }
  } finally {
    loadingState = false
  }
  persistCursor()
  const scroll = { ...(reusable ? existing!.scroll : tab.view.scroll) }
  handle.configureUi(readOnly.value)
  let stable = 0
  let geometry = ''
  const current = (): boolean =>
    Boolean(
      handle &&
      generation === loadGeneration &&
      restoring &&
      props.tabs.some((item) => item.docId === tab.docId)
    )
  const measure = (): void => {
    if (!current() || !handle || !measurable()) return
    handle.view.requestMeasure({
      key: handle,
      read: (view) => {
        const el = view.scrollDOM
        return {
          measurable: measurable(),
          geometry: `${view.contentHeight}:${el.clientHeight}:${el.scrollWidth}`,
          top: el.scrollTop,
          left: el.scrollLeft,
          maxTop: Math.max(0, el.scrollHeight - el.clientHeight),
          maxLeft: Math.max(0, el.scrollWidth - el.clientWidth)
        }
      },
      write: (measured, view) => {
        if (!current() || !props.visible || !measured.measurable) return
        const top = Math.min(scroll.top, measured.maxTop),
          left = Math.min(scroll.left, measured.maxLeft)
        stable =
          measured.geometry === geometry &&
          Math.abs(measured.top - top) <= 0.5 &&
          Math.abs(measured.left - left) <= 0.5
            ? stable + 1
            : 0
        geometry = measured.geometry
        view.scrollDOM.scrollTo({ top, left })
        // CodeMirror уточняет высоты строк после первого scroll. До стабилизации не пишем session.
        if (stable >= 3) {
          resumeRestore = null
          restoring = false
          persistCurrent()
        } else requestAnimationFrame(measure)
      }
    })
  }
  // Скрытый DOM не даёт scroll bounds. Restore продолжится после появления измеримого layout.
  resumeRestore = measure
  void document.fonts.ready.then(() => requestAnimationFrame(measure))
}

onMounted(() => {
  if (!host.value) return
  handle = createEditor({
    parent: host.value,
    theme: props.theme,
    initialDoc: props.tab ? documentSource(props.tab) : '',
    acceptChange: (content) => {
      const tab = props.tabs.find((item) => item.docId === currentId)
      if (!tab || tab.format !== 'markdown') return true
      const block = mermaidBlocks(tab.content)[currentBlock]
      const accepted = Boolean(block && replaceBlock(tab.content, block, content) !== null)
      rejected.value = !accepted
      return accepted
    },
    onChange: (content) => {
      if (currentId) {
        emit('change', currentId, content)
        const tab = props.tabs.find((item) => item.docId === currentId)
        if (tab) currentSource = documentSource(tab)
      }
    },
    onCursor: persistCursor
  })
  handle.view.scrollDOM.addEventListener('scroll', persistCurrent)
  const interruptRestore = (): void => {
    if (!restoring) return
    restoring = false
    resumeRestore = null
    loadGeneration++
  }
  for (const name of ['pointerdown', 'wheel', 'keydown'])
    handle.view.dom.addEventListener(name, interruptRestore)
  resizeObserver = new ResizeObserver(() => resumeRestore?.())
  resizeObserver.observe(handle.view.scrollDOM)
  loadTab(props.tab)
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resumeRestore = null
  handle?.view.destroy()
  handle = null
})

watch(
  () => props.visible,
  () => loadTab(props.tab),
  { flush: 'post' }
)

watch([language, readOnly], () => {
  handle?.configureUi(readOnly.value)
  for (const cached of states.values())
    for (const entry of cached.values()) if (handle) entry.state = handle.applyUiToState(entry.state, false)
})

watch(
  () => props.tabs.map((tab) => tab.docId),
  (ids) => {
    for (const id of states.keys()) if (!ids.includes(id)) states.delete(id)
  }
)

watch([() => props.tab?.docId, () => props.tab?.selectedBlock, () => props.tab?.editorRevision], () => {
  loadTab(props.tab)
})

watch(
  () => props.tab && documentSource(props.tab),
  (content) => {
    if (!handle || !currentId || content == null) return
    if (
      currentId !== props.tab?.docId ||
      currentBlock !== props.tab?.selectedBlock ||
      currentSource === content
    )
      return
    loadTab(props.tab)
  }
)

watch(
  () => props.theme,
  (theme) => {
    if (!handle) return
    handle.setTheme(theme)
    for (const cached of states.values())
      for (const entry of cached.values()) entry.state = handle.applyThemeToState(entry.state, theme)
  }
)

defineExpose({
  cacheSize: () => states.size,
  capture: persistCurrent,
  focus: () => handle?.focus(),
  undo: () => handle?.undo(),
  redo: () => handle?.redo(),
  find: () => handle?.openSearch(),
  replace: () => handle?.openReplace(),
  selectAll: () => handle?.selectAll(),
  goToLine: (line: number) => {
    if (!handle) return
    const target = Math.min(Math.max(1, line), handle.view.state.doc.lines)
    const pos = handle.view.state.doc.line(target).from
    handle.view.dispatch({ selection: { anchor: pos }, scrollIntoView: true })
    handle.focus()
  }
})
</script>

<template>
  <section class="pane pane--editor" :aria-label="t('editor')">
    <label v-if="props.tab?.format === 'markdown'"
      >{{ t('block') }}
      <select
        :value="props.tab.selectedBlock"
        :aria-label="t('block')"
        @change="emit('block', props.tab.docId, Number(($event.target as HTMLSelectElement).value))"
      >
        <option v-for="(block, index) in blocks" :key="index" :value="index">
          {{ index + 1 }} · {{ block.line }}
        </option>
      </select>
      <span v-if="!blocks.length">{{ t('noBlocks') }}</span>
    </label>
    <div v-if="rejected" role="alert">{{ t('fenceRejected') }}</div>
    <div ref="host" class="editor-host" />
    <div v-if="!props.tab" class="empty-state">
      <h2>{{ t('noDocuments') }}</h2>
      <p>{{ t('createOrOpen') }}</p>
    </div>
  </section>
</template>
