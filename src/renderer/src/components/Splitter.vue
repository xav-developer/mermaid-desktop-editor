<script setup lang="ts">
import { t } from '../i18n'
import { MIN_SPLIT_RATIO, MAX_SPLIT_RATIO } from '@shared/constants'
const props = defineProps<{ dragging: boolean; ratio: number }>()
const emit = defineEmits<{ start: [event: PointerEvent]; ratio: [value: number] }>()
function onKey(event: KeyboardEvent): void {
  const values: Record<string, number> = {
    ArrowLeft: props.ratio - 0.02,
    ArrowRight: props.ratio + 0.02,
    Home: MIN_SPLIT_RATIO,
    End: MAX_SPLIT_RATIO,
    Enter: 0.5
  }
  const value = values[event.key]
  if (value === undefined) return
  event.preventDefault()
  emit('ratio', Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, value)))
}
</script>

<template>
  <div
    class="splitter"
    :class="{ 'is-dragging': dragging }"
    role="separator"
    tabindex="0"
    :aria-valuemin="MIN_SPLIT_RATIO * 100"
    :aria-valuemax="MAX_SPLIT_RATIO * 100"
    :aria-valuenow="Math.round(ratio * 100)"
    aria-orientation="vertical"
    :aria-label="t('splitter')"
    @keydown="onKey"
    @dblclick="emit('ratio', 0.5)"
    @pointerdown="emit('start', $event)"
  />
</template>
