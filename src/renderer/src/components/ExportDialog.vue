<script setup lang="ts">
import { t } from '../i18n'
import BaseDialog from './BaseDialog.vue'

defineProps<{ documentName: string }>()
const emit = defineEmits<{ close: []; export: [] }>()
</script>

<template>
  <BaseDialog :title="t('exportSvg')" @close="emit('close')">
    <p style="color: var(--fg-muted); margin-bottom: 0">{{ t('defaultName', { name: documentName }) }}</p>
    <template #footer>
      <button class="btn" type="button" @click="emit('close')">{{ t('cancel') }}</button>
      <button class="btn btn--primary" type="button" @click="emit('export')">{{ t('exportAction') }}</button>
    </template>
  </BaseDialog>
</template>
