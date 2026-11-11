<script setup lang="ts">
import { t } from '../i18n'
import type { Toast } from '../stores/uiStore'

defineProps<{ toasts: Toast[] }>()
const emit = defineEmits<{ dismiss: [id: number] }>()
</script>

<template>
  <div class="toasts" aria-live="polite">
    <div v-for="toast in toasts" :key="toast.id" class="toast" :class="`toast--${toast.kind}`" role="status">
      <span style="flex: 1">{{ toast.text }}</span>
      <button class="toast__close" type="button" :aria-label="t('close')" @click="emit('dismiss', toast.id)">
        ×
      </button>
    </div>
  </div>
</template>
