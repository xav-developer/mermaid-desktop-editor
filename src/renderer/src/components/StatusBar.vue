<script setup lang="ts">
import { t, language } from '../i18n'
import { computed } from 'vue'
import type { DocumentTab } from '../stores/documentStore'
import { getDiagramLabel } from '@shared/mermaidTypes'

const props = defineProps<{
  tab: DocumentTab | null
  mermaidVersion: string
}>()

const diagramLabel = computed(() =>
  props.tab?.render.diagramType ? getDiagramLabel(props.tab.render.diagramType, language.value) : '—'
)

const renderStateText = computed(() => {
  const render = props.tab?.render
  if (!render) return '—'
  switch (render.kind) {
    case 'idle':
      return '—'
    case 'rendering':
      return t('rendering')
    case 'ok':
      return render.ms > 0 ? t('ms', { ms: render.ms }) : t('ready')
    case 'error':
      return t('error')
    case 'timeout':
      return t('timeout')
    default:
      return '—'
  }
})

const saveStateText = computed(() => {
  const tab = props.tab
  if (!tab) return ''
  if (tab.pending) return t('saving')
  if (tab.saveState === 'error') return t('saveError')
  if (tab.diskState === 'deleted') return t('fileDeleted')
  if (tab.diskState === 'unavailable') return t('fileUnavailable')
  if (tab.diskState === 'external-change') return t('externalChange')
  return ''
})
</script>

<template>
  <footer class="status-bar">
    <span class="status-bar__path" :title="props.tab?.path ?? ''">
      {{ props.tab ? (props.tab.path ?? props.tab.displayName) : t('noDocument') }}
    </span>
    <span v-if="props.tab && props.tab.saveState !== 'clean'" class="status-bar__item">
      <span class="status-bar__dot" aria-hidden="true" />
      {{ t('notSaved') }}
    </span>
    <span
      v-if="saveStateText"
      class="status-bar__item"
      :class="{ 'status-bar__error': props.tab?.saveState === 'error' }"
    >
      {{ saveStateText }}
    </span>
    <span v-if="props.tab" class="status-bar__item">
      Ln {{ props.tab.cursor.line }}, Col {{ props.tab.cursor.column }}
    </span>
    <span v-if="props.tab" class="status-bar__item">UTF-8</span>
    <span v-if="props.tab" class="status-bar__item">{{ props.tab.eol === 'crlf' ? 'CRLF' : 'LF' }}</span>
    <span v-if="props.tab" class="status-bar__item">{{ diagramLabel }}</span>
    <span class="status-bar__spacer" />
    <span v-if="props.tab" class="status-bar__item">{{ renderStateText }}</span>
    <span class="status-bar__item">Mermaid {{ props.mermaidVersion }}</span>
  </footer>
</template>
