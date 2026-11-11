<script setup lang="ts">
import { t } from '../i18n'
defineProps<{ message: string; line?: number }>()
const emit = defineEmits<{ locate: [line: number]; dismiss: [] }>()
</script>

<template>
  <div class="error-panel" role="alert">
    <div class="error-panel__text">{{ message }}</div>
    <button v-if="line" class="btn" type="button" @click="emit('locate', line)">
      {{ t('line', { line }) }}
    </button>
    <button class="btn" type="button" :aria-label="t('dismiss')" @click="emit('dismiss')">×</button>
  </div>
</template>
