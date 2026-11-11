<script setup lang="ts">
import { t } from '../i18n'
import { nextTick } from 'vue'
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
  if (event.target !== event.currentTarget) return
  const index = props.tabs.findIndex((tab) => tab.docId === docId)
  const targets: Record<string, number> = {
    ArrowLeft: (index - 1 + props.tabs.length) % props.tabs.length,
    ArrowRight: (index + 1) % props.tabs.length,
    Home: 0,
    End: props.tabs.length - 1
  }
  const target = targets[event.key]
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
  <div class="tabs" role="tablist" :aria-label="t('openDocuments')">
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
      <span v-if="tab.saveState !== 'clean'" class="tab__dirty" :aria-label="t('unsaved')" />
      <span class="tab__title">{{ tab.displayName }}</span>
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
</template>
