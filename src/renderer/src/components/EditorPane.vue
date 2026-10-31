<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { EditorState } from '@codemirror/state'
import type { DocumentTab } from '../stores/documentStore'
import { createEditor, type EditorHandle } from '../editor/createEditor'
import type { ResolvedTheme } from '@shared/ipc'

const props = defineProps<{
  tab: DocumentTab | null
  theme: ResolvedTheme
}>()

const emit = defineEmits<{
  change: [docId: string, content: string]
  cursor: [docId: string, line: number, column: number]
}>()

const host = ref<HTMLDivElement | null>(null)
let handle: EditorHandle | null = null
let currentId: string | null = null
const states = new Map<string, EditorState>()
const scrolls = new Map<string, number>()

function persistCurrent(): void {
  if (!handle || !currentId) return
  states.set(currentId, handle.getState())
  scrolls.set(currentId, handle.view.scrollDOM.scrollTop)
}

function loadTab(tab: DocumentTab | null): void {
  if (!handle) return
  persistCurrent()
  currentId = tab?.docId ?? null
  if (!tab) {
    handle.setContent('', true)
    return
  }
  const existing = states.get(tab.docId)
  if (existing) {
    handle.setState(existing)
  } else {
    handle.setState(handle.createState(tab.content))
  }
  const scroll = scrolls.get(tab.docId)
  if (scroll !== undefined) {
    requestAnimationFrame(() => {
      if (handle) handle.view.scrollDOM.scrollTo({ top: scroll })
    })
  }
}

onMounted(() => {
  if (!host.value) return
  handle = createEditor({
    parent: host.value,
    theme: props.theme,
    initialDoc: props.tab?.content ?? '',
    onChange: (content) => {
      if (currentId) emit('change', currentId, content)
    },
    onCursor: (line, column) => {
      if (currentId) emit('cursor', currentId, line, column)
    }
  })
  currentId = props.tab?.docId ?? null
})

onBeforeUnmount(() => {
  handle?.view.destroy()
  handle = null
})

watch(
  () => props.tab?.docId,
  () => loadTab(props.tab)
)

watch(
  () => props.tab?.content,
  (content) => {
    if (!handle || !currentId || content === undefined) return
    if (handle.view.state.doc.toString() === content) return
    handle.setContent(content, true)
    states.delete(currentId)
  }
)

watch(
  () => props.theme,
  (theme) => {
    if (!handle) return
    handle.setTheme(theme)
    for (const [docId, editorState] of states) {
      states.set(docId, handle.applyThemeToState(editorState, theme))
    }
  }
)

defineExpose({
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
  <section class="pane pane--editor" aria-label="Редактор Mermaid">
    <div ref="host" class="editor-host" />
    <div v-if="!props.tab" class="empty-state">
      <h2>Нет открытых документов</h2>
      <p>Создайте новый документ (⌘/Ctrl+N) или откройте файл .mmd / .mermaid (⌘/Ctrl+O).</p>
    </div>
  </section>
</template>
