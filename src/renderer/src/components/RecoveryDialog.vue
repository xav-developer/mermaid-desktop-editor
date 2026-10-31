<script setup lang="ts">
import BaseDialog from './BaseDialog.vue'
import type { RecoveryEntryMeta } from '@shared/ipc'

defineProps<{ entries: RecoveryEntryMeta[] }>()
const emit = defineEmits<{
  restore: [entry: RecoveryEntryMeta]
  discard: [entry: RecoveryEntryMeta]
  close: []
}>()

function formatTime(timestamp: number): string {
  if (!timestamp) return ''
  return new Date(timestamp).toLocaleString('ru-RU')
}
</script>

<template>
  <BaseDialog title="Восстановление несохранённых документов" wide @close="emit('close')">
    <p style="margin-top: 0">
      После предыдущего запуска остались несохранённые изменения. Восстановите их или удалите резервные копии.
    </p>
    <ul class="dialog__list">
      <li v-for="entry in entries" :key="entry.docId" class="dialog__list-item">
        <div>
          <div>
            <strong>{{ entry.displayName }}</strong>
          </div>
          <div class="meta">{{ entry.path ?? 'без файла' }} · {{ formatTime(entry.savedAt) }}</div>
        </div>
        <div style="display: flex; gap: 8px; flex: none">
          <button class="btn btn--primary" type="button" @click="emit('restore', entry)">Восстановить</button>
          <button class="btn" type="button" @click="emit('discard', entry)">Удалить</button>
        </div>
      </li>
    </ul>
  </BaseDialog>
</template>
