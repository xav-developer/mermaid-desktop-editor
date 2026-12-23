<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { t, language } from '../i18n'
import BaseDialog from './BaseDialog.vue'
import type { RecoveryEntryMeta } from '@shared/ipc'

const props = defineProps<{ entries: RecoveryEntryMeta[] }>()
const emit = defineEmits<{
  restore: [entry: RecoveryEntryMeta]
  discard: [entry: RecoveryEntryMeta]
  close: []
}>()

const listRef = ref<HTMLUListElement | null>(null)
watch(
  () => props.entries.length,
  async () => {
    const list = listRef.value
    const focused = document.activeElement
    if (!list || !focused || !list.contains(focused)) return
    const index = [...list.children].findIndex((row) => row.contains(focused))
    await nextTick()
    if (focused.isConnected || document.activeElement !== document.body) return
    const neighbor = list.children[index] ?? list.lastElementChild
    const target =
      neighbor?.querySelector<HTMLButtonElement>('button:enabled') ??
      list.closest('[role="dialog"]')?.querySelector<HTMLButtonElement>('.dialog__close')
    target?.focus()
  }
)

function formatTime(timestamp: number): string {
  if (!timestamp) return ''
  return new Date(timestamp).toLocaleString(language.value === 'ru' ? 'ru-RU' : 'en-US')
}
</script>

<template>
  <BaseDialog :title="t('recoveryTitle')" wide @close="emit('close')">
    <p style="margin-top: 0">
      {{ t('recoveryIntro') }}
    </p>
    <ul ref="listRef" class="dialog__list">
      <li v-for="entry in entries" :key="entry.docId" class="dialog__list-item">
        <div>
          <div>
            <strong>{{ entry.displayName }}</strong>
          </div>
          <div class="meta">{{ entry.path ?? t('withoutFile') }} · {{ formatTime(entry.savedAt) }}</div>
          <template v-if="entry.restorable === false">
            <p>{{ t('recoveryUnsupported') }}</p>
            <code class="recovery-path">{{ entry.recoveryPath }}</code>
          </template>
        </div>
        <div style="display: flex; gap: 8px; flex: none">
          <button
            class="btn btn--primary"
            type="button"
            :disabled="entry.restorable === false"
            @click="emit('restore', entry)"
          >
            {{ t('restore') }}
          </button>
          <button class="btn" type="button" @click="emit('discard', entry)">{{ t('delete') }}</button>
        </div>
      </li>
    </ul>
  </BaseDialog>
</template>

<style scoped>
.recovery-path {
  user-select: text;
  overflow-wrap: anywhere;
}
.dialog__list-item > div:first-child {
  min-width: 0;
}
</style>
