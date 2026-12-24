<script setup lang="ts">
import { t } from '../i18n'
import { nextTick, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import type { DocumentTab } from '../stores/documentStore'

const props = defineProps<{
  tabs: DocumentTab[]
  activeId: string | null
}>()

const emit = defineEmits<{
  select: [docId: string]
  close: [docId: string]
  create: []
  move: [docId: string, index: number]
}>()

const listRef = ref<HTMLElement | null>(null)
let observer: ResizeObserver | undefined
const dragged = ref<string | null>(null)
function focusSelected(): void {
  listRef.value?.querySelector<HTMLElement>('[aria-selected="true"], .tabs__new')?.focus()
}
defineExpose({ focusSelected })

function reveal(): void {
  const list = listRef.value
  const active = list?.querySelector<HTMLElement>('[aria-selected="true"]')
  if (!list || !active) return
  const box = active.getBoundingClientRect()
  const area = list.getBoundingClientRect()
  if (box.left < area.left) list.scrollLeft -= area.left - box.left
  else if (box.right > area.right) list.scrollLeft += box.right - area.right
}
watch(
  () => [props.activeId, props.tabs.map((tab) => tab.docId).join(':')],
  async () => {
    const focused = document.activeElement
    const hadFocus = listRef.value?.contains(focused)
    await nextTick()
    reveal()
    if (!hadFocus || focused?.isConnected || document.activeElement !== document.body) return
    focusSelected()
  }
)
onMounted(() => {
  observer = new ResizeObserver(reveal)
  if (listRef.value) observer.observe(listRef.value)
})
onBeforeUnmount(() => observer?.disconnect())

function label(tab: DocumentTab): string {
  return props.tabs.some((other) => other.docId !== tab.docId && other.displayName === tab.displayName)
    ? (tab.path ?? `${tab.displayName} (${props.tabs.indexOf(tab) + 1})`)
    : tab.displayName
}

function onMiddleClick(event: MouseEvent, docId: string): void {
  if (event.button === 1) {
    event.preventDefault()
    emit('close', docId)
  }
}

function onKeydown(event: KeyboardEvent, docId: string): void {
  if (event.target !== event.currentTarget) return
  const index = props.tabs.findIndex((tab) => tab.docId === docId)
  const targets: Record<string, number> = {
    ArrowLeft: (index - 1 + props.tabs.length) % props.tabs.length,
    ArrowRight: (index + 1) % props.tabs.length,
    Home: 0,
    End: props.tabs.length - 1
  }
  const target = targets[event.key]
  if (event.shiftKey && target !== undefined) {
    event.preventDefault()
    emit('move', docId, target)
    return
  }
  if (target !== undefined && props.tabs[target]) {
    event.preventDefault()
    emit('select', props.tabs[target].docId)
    const list = (event.currentTarget as HTMLElement).parentElement
    void nextTick(() => list?.querySelectorAll<HTMLElement>('[role="tab"]')[target]?.focus())
  }
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    emit('select', docId)
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    emit('close', docId)
  }
}
</script>

<template>
  <div class="tab-strip">
    <div ref="listRef" class="tabs" role="tablist" :aria-label="t('openDocuments')">
      <div
        v-for="tab in props.tabs"
        :key="tab.docId"
        class="tab"
        :class="{ 'is-active': tab.docId === props.activeId }"
        role="tab"
        :aria-selected="tab.docId === props.activeId"
        :tabindex="tab.docId === props.activeId ? 0 : -1"
        :title="tab.path ?? tab.displayName"
        draggable="true"
        @dragstart="dragged = tab.docId"
        @dragend="dragged = null"
        @dragover.prevent
        @drop.prevent="dragged && emit('move', dragged, props.tabs.indexOf(tab))"
        @click="emit('select', tab.docId)"
        @auxclick="onMiddleClick($event, tab.docId)"
        @keydown="onKeydown($event, tab.docId)"
      >
        <span v-if="tab.saveState !== 'clean'" class="tab__dirty" :aria-label="t('unsaved')" />
        <span class="tab__title">{{ label(tab) }}</span>
        <button
          class="tab__close"
          type="button"
          :aria-label="t('closeName', { name: tab.displayName })"
          @click.stop="emit('close', tab.docId)"
        >
          ×
        </button>
      </div>
      <button
        class="tabs__new"
        type="button"
        :aria-label="t('newDocument')"
        :title="t('newDocument')"
        @click="emit('create')"
      >
        +
      </button>
    </div>
  </div>
</template>
