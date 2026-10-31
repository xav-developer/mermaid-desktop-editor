<script setup lang="ts">
import type { DocumentTab } from '../stores/documentStore'

const props = defineProps<{
  tabs: DocumentTab[]
  activeId: string | null
}>()

const emit = defineEmits<{
  select: [docId: string]
  close: [docId: string]
  create: []
}>()

function onMiddleClick(event: MouseEvent, docId: string): void {
  if (event.button === 1) {
    event.preventDefault()
    emit('close', docId)
  }
}

function onKeydown(event: KeyboardEvent, docId: string): void {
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
  <div class="tabs" role="tablist" aria-label="Открытые документы">
    <div
      v-for="tab in props.tabs"
      :key="tab.docId"
      class="tab"
      :class="{ 'is-active': tab.docId === props.activeId }"
      role="tab"
      :aria-selected="tab.docId === props.activeId"
      :tabindex="tab.docId === props.activeId ? 0 : -1"
      :title="tab.path ?? tab.displayName"
      @click="emit('select', tab.docId)"
      @auxclick="onMiddleClick($event, tab.docId)"
      @keydown="onKeydown($event, tab.docId)"
    >
      <span v-if="tab.saveState !== 'clean'" class="tab__dirty" aria-label="Несохранённые изменения" />
      <span class="tab__title">{{ tab.displayName }}</span>
      <button
        class="tab__close"
        type="button"
        :aria-label="`Закрыть ${tab.displayName}`"
        @click.stop="emit('close', tab.docId)"
      >
        ×
      </button>
    </div>
    <button
      class="tabs__new"
      type="button"
      aria-label="Новый документ"
      title="Новый документ"
      @click="emit('create')"
    >
      +
    </button>
  </div>
</template>
