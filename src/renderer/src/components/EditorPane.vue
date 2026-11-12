<script setup lang="ts">
import { t, language } from '../i18n'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { mermaidBlocks, replaceBlock, changeBlocks, blockSource } from '@shared/markdown'
import { documentSource } from '../editor/documentSource'
import type { EditorState } from '@codemirror/state'
import { historyToken, type HistoryToken } from '../editor/historyToken'
import { copyBlockView, defaultBlockView } from '@shared/documentView'
import type { DocumentTab } from '../stores/documentStore'
import { createEditor, type EditorHandle } from '../editor/createEditor'
import type { ResolvedTheme, Settings } from '@shared/ipc'

const props = defineProps<{
  tab: DocumentTab | null
  tabs: DocumentTab[]
  theme: ResolvedTheme
  visible: boolean
  preferences: Settings['editor']
}>()

const emit = defineEmits<{
  change: [docId: string, content: string]
  cursor: [docId: string, line: number, column: number]
  block: [docId: string, index: number]
  scroll: [docId: string, scroll: { top: number; left: number }]
  raw: [docId: string, content: string]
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
const states = new Map<string, Map<string, CachedEditor>>()
let currentKey = ''
interface HistorySnapshot {
  content: string
  ids: string[]
  selected: number
  view: DocumentTab['view']
  views: DocumentTab['blockViews']
  states: Map<string, CachedEditor>
}
type HistoryEntry =
  | { kind: 'structure'; before: HistorySnapshot; after: HistorySnapshot }
  | { kind: 'edit'; block: string; before: HistoryToken; after: HistoryToken }
const histories = new Map<string, { revision: number; undo: HistoryEntry[]; redo: HistoryEntry[] }>()
const nativeRedos = new Map<string, Map<HistoryToken, string>>()
const canceledTokens = new WeakSet<HistoryToken>()
let routing = false
function discardRedo(docId: string, block?: string): void {
  const redos = nativeRedos.get(docId)
  for (const [token, owner] of redos ?? []) {
    if (block !== undefined && owner !== block) continue
    canceledTokens.add(token)
    redos?.delete(token)
  }
  if (!redos?.size) nativeRedos.delete(docId)
  const history = histories.get(docId)
  if (history) history.redo = []
}
function snapshot(): HistorySnapshot | null {
  const tab = props.tab
  if (!tab || tab.format !== 'markdown' || !handle) return null
  persistCurrent()
  const cached = new Map(
    [...(states.get(tab.docId) ?? [])].map(([key, value]) => [key, { ...value, scroll: { ...value.scroll } }])
  )
  cached.set(currentKey, {
    state: handle.getState(),
    source: currentSource,
    revision: tab.editorRevision,
    scroll: { ...tab.view.scroll }
  })
  const views = { ...tab.blockViews, [currentKey]: copyBlockView(tab.view) }
  return {
    content: tab.content,
    ids: [...tab.blockIds],
    selected: tab.selectedBlock,
    view: JSON.parse(JSON.stringify(tab.view)),
    views: JSON.parse(JSON.stringify(views)),
    states: cached
  }
}
function historyFor(tab: DocumentTab) {
  let history = histories.get(tab.docId)
  if (!history || history.revision !== tab.editorRevision) {
    history = { revision: tab.editorRevision, undo: [], redo: [] }
    histories.set(tab.docId, history)
  }
  return history
}
function edited(before: EditorState, after: EditorState, action: 'undo' | 'redo' | null): void {
  const tab = props.tab
  if (!tab || tab.format !== 'markdown' || currentId !== tab.docId || currentRevision !== tab.editorRevision)
    return
  const oldToken = before.field(historyToken),
    token = after.field(historyToken)
  if (action === 'undo') {
    let redos = nativeRedos.get(tab.docId)
    if (!redos) nativeRedos.set(tab.docId, (redos = new Map()))
    redos.set(oldToken, currentKey)
  } else if (action === 'redo') nativeRedos.get(tab.docId)?.delete(token)
  if (routing || action) return
  const history = historyFor(tab)
  const structural = [...history.undo, ...history.redo].some((entry) => entry.kind === 'structure')
  discardRedo(tab.docId, structural ? undefined : currentKey)
  // До первой structural boundary история принадлежит только native CodeMirror.
  if (!history.undo.some((entry) => entry.kind === 'structure')) return
  const last = history.undo.at(-1)
  if (last?.kind === 'edit' && last.block === currentKey && last.after === oldToken) last.after = token
  else history.undo.push({ kind: 'edit', block: currentKey, before: oldToken, after: token })
}
function restore(target: HistorySnapshot, tab: DocumentTab): void {
  emit('raw', tab.docId, target.content)
  tab.blockIds = [...target.ids]
  tab.selectedBlock = target.selected
  tab.view = JSON.parse(JSON.stringify(target.view))
  tab.blockViews = JSON.parse(JSON.stringify(target.views))
  tab.cursor = tab.view.cursor
  states.set(
    tab.docId,
    new Map([...target.states].map(([key, value]) => [key, { ...value, scroll: { ...value.scroll } }]))
  )
  currentId = null
  loadTab(tab)
}
function matches(target: HistorySnapshot, tab: DocumentTab): boolean {
  if (target.ids.length !== tab.blockIds.length || target.ids.some((id, index) => id !== tab.blockIds[index]))
    return false
  persistCurrent()
  for (const [key, cached] of target.states) {
    const current = states.get(tab.docId)?.get(key)
    if (!current || current.state.field(historyToken) !== cached.state.field(historyToken)) return false
  }
  if (tab.content !== target.content) {
    // CM хранит нормализованные EOL. На подтверждённой token boundary восстанавливаем
    // исходные bytes только тела блока, не маскируя изменения surrounding Markdown.
    const expectedBlocks = mermaidBlocks(target.content),
      currentBlocks = mermaidBlocks(tab.content)
    if (expectedBlocks.length !== currentBlocks.length) return false
    const chunks: string[] = []
    let end = 0
    for (let index = 0; index < currentBlocks.length; index++) {
      const current = currentBlocks[index]!,
        expected = expectedBlocks[index]!
      const key = tab.blockIds[index]
      const cached = key ? target.states.get(key) : undefined
      chunks.push(tab.content.slice(end, current.start))
      chunks.push(
        cached && blockSource(tab.content, current) === blockSource(target.content, expected)
          ? target.content.slice(expected.start, expected.end)
          : tab.content.slice(current.start, current.end)
      )
      end = current.end
    }
    chunks.push(tab.content.slice(end))
    if (chunks.join('') !== target.content) return false
    emit('raw', tab.docId, target.content)
  }
  return true
}
function routeUndo(redo = false): boolean {
  const tab = props.tab
  if (!tab || tab.format !== 'markdown') return false
  if (tab.closing) return true
  const history = histories.get(tab.docId)
  if (!history || history.revision !== tab.editorRevision || !handle) return false
  const from = redo ? history.redo : history.undo,
    to = redo ? history.undo : history.redo
  const entry = from.at(-1)
  if (!entry) return false
  if (entry.kind === 'edit') {
    const index = tab.blockIds.indexOf(entry.block)
    if (index < 0) return true
    if (currentKey !== entry.block) {
      persistCurrent()
      emit('block', tab.docId, index)
      loadTab(tab)
    }
    const before = handle.getState().field(historyToken)
    routing = true
    try {
      if (redo) handle.redo()
      else handle.undo()
    } finally {
      routing = false
    }
    const after = handle.getState().field(historyToken)
    if (after === before) return true
    from.pop()
    if (redo) {
      to.push({ ...entry, before, after })
      if (after !== entry.after) from.push({ ...entry, before: after })
    } else {
      to.push({ ...entry, before: after, after: before })
      if (after !== entry.before) from.push({ ...entry, after })
    }
    return true
  }
  // Native prehistory должна дойти до checkpoint, прежде чем доступен structural Redo.
  if (!matches(redo ? entry.before : entry.after, tab)) return false
  from.pop()
  if (!redo) entry.after = snapshot() ?? entry.after
  const target = redo ? entry.after : entry.before
  restore(target, tab)
  to.push(entry)
  return true
}
function structure(action: 'add' | 'duplicate' | 'delete'): void {
  const tab = props.tab
  if (!tab || tab.closing) return
  handle?.isolate()
  discardRedo(tab.docId)
  const before = snapshot()
  const changed = changeBlocks(tab.content, action, tab.selectedBlock)
  if (!changed) return
  const sourceId = tab.blockIds[tab.selectedBlock]
  if (sourceId) tab.blockViews[sourceId] = copyBlockView(tab.view)
  const ids = [...tab.blockIds]
  if (action === 'delete') ids.splice(tab.selectedBlock, 1)
  else ids.splice(changed.index, 0, crypto.randomUUID())
  emit('raw', tab.docId, changed.raw)
  tab.blockIds = ids
  tab.selectedBlock = changed.index
  tab.view = {
    ...copyBlockView(tab.blockViews[ids[changed.index] ?? ''] ?? defaultBlockView()),
    blockIndex: changed.index
  }
  tab.cursor = tab.view.cursor
  currentId = null
  loadTab(tab)
  const currentStates = states.get(tab.docId)
  for (const key of currentStates?.keys() ?? []) if (!ids.includes(key)) currentStates?.delete(key)
  for (const key of Object.keys(tab.blockViews)) if (!ids.includes(key)) delete tab.blockViews[key]
  handle?.isolate()
  const after = snapshot()
  if (before && after) {
    const history = historyFor(tab)
    history.undo.push({ kind: 'structure', before, after })
    let checkpoints = history.undo.filter(
      (entry): entry is Extract<HistoryEntry, { kind: 'structure' }> => entry.kind === 'structure'
    )
    while (
      checkpoints.length > 1 &&
      (checkpoints.length > 32 ||
        checkpoints.reduce(
          (size, entry) => size + entry.before.content.length + entry.after.content.length,
          0
        ) > 4_000_000)
    ) {
      const next = history.undo.indexOf(checkpoints[1]!)
      history.undo.splice(0, next)
      checkpoints = checkpoints.slice(1)
    }
  }
}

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
    : (cached.get(currentKey)?.scroll ?? { ...tab.view.scroll })
  cached.set(currentKey, {
    state: handle.getState(),
    source: currentSource,
    revision: currentRevision,
    scroll
  })
  if (captureScroll && tab.selectedBlock === currentBlock) emit('scroll', tab.docId, scroll)
}

function loadTab(tab: DocumentTab | null): void {
  if (!handle) return
  if (currentId !== tab?.docId || currentKey !== (tab?.blockIds[tab.selectedBlock] ?? 'document'))
    handle.isolate()
  persistCurrent()
  const generation = ++loadGeneration
  resumeRestore = null
  restoring = true
  currentId = tab?.docId ?? null
  currentBlock = tab?.selectedBlock ?? 0
  currentKey = tab?.blockIds[currentBlock] ?? 'document'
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
  const existing = cached?.get(currentKey)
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
    preferences: props.preferences,
    initialDoc: props.tab ? documentSource(props.tab) : '',
    afterChange: edited,
    allowRedo: (token) => !canceledTokens.has(token),
    undoRouter: routeUndo,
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
  () => props.preferences,
  (value) => {
    if (!handle) return
    handle.setPreferences(value)
    for (const cached of states.values())
      for (const entry of cached.values()) entry.state = handle.applyPreferencesToState(entry.state)
  },
  { deep: true }
)

watch(
  () => props.tabs.map((tab) => tab.docId),
  (ids) => {
    for (const id of states.keys()) if (!ids.includes(id)) states.delete(id)
    for (const id of histories.keys()) if (!ids.includes(id)) histories.delete(id)
    for (const id of nativeRedos.keys()) if (!ids.includes(id)) nativeRedos.delete(id)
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
  undo: () => {
    if (!routeUndo()) handle?.undo()
  },
  redo: () => {
    if (!routeUndo(true)) handle?.redo()
  },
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
        @change="
          ($event) => {
            persistCurrent()
            if (props.tab) emit('block', props.tab.docId, Number(($event.target as HTMLSelectElement).value))
          }
        "
      >
        <option v-for="(block, index) in blocks" :key="index" :value="index">
          {{ index + 1 }} · {{ block.line }}
        </option>
      </select>
      <span v-if="!blocks.length">{{ t('noBlocks') }}</span>
      <button type="button" :disabled="props.tab.closing" @click="structure('add')">
        {{ t('addBlock') }}
      </button>
      <button type="button" :disabled="props.tab.closing || !blocks.length" @click="structure('duplicate')">
        {{ t('duplicateBlock') }}
      </button>
      <button type="button" :disabled="props.tab.closing || !blocks.length" @click="structure('delete')">
        {{ t('deleteBlock') }}
      </button>
    </label>
    <div v-if="rejected" role="alert">{{ t('fenceRejected') }}</div>
    <div ref="host" class="editor-host" />
    <div v-if="!props.tab" class="empty-state">
      <h2>{{ t('noDocuments') }}</h2>
      <p>{{ t('createOrOpen') }}</p>
    </div>
  </section>
</template>
