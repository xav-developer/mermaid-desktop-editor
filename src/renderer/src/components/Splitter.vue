<script setup lang="ts">
defineProps<{ dragging: boolean }>()
const emit = defineEmits<{ start: [event: PointerEvent] }>()
</script>

<template>
  <div
    class="splitter"
    :class="{ 'is-dragging': dragging }"
    role="separator"
    aria-orientation="vertical"
    aria-label="Изменить ширину панелей"
    @pointerdown="emit('start', $event)"
  />
</template>
