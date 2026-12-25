<script setup lang="ts">
import { t } from '../i18n'
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps<{ title: string; wide?: boolean; busy?: boolean }>()
const emit = defineEmits<{ close: [] }>()

const dialogEl = ref<HTMLDivElement | null>(null)
let previouslyFocused: HTMLElement | null = null

function focusables(): HTMLElement[] {
  const root = dialogEl.value
  if (!root) return []
  return [
    ...root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ].filter((element) => element.offsetParent !== null && !element.closest('[inert]'))
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    if (!props.busy) emit('close')
    return
  }
  if (event.key !== 'Tab') return
  const items = focusables()
  if (items.length === 0) return
  const first = items[0]
  const last = items[items.length - 1]
  if (!first || !last) return
  if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogEl.value)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

onMounted(() => {
  previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
  void nextTick(() => {
    const items = focusables()
    const target = items.find((element) => element.dataset['autofocus'] === 'true') ?? items[0]
    target?.focus()
  })
})

onBeforeUnmount(() => {
  // При закрытии нижнего диалога не уводим фокус из конфликта поверх него.
  const focused = document.activeElement?.closest('[role="dialog"]')
  if (!focused || focused === dialogEl.value) previouslyFocused?.focus()
})
</script>

<template>
  <div class="overlay" @pointerdown.self.prevent="!busy && emit('close')">
    <div
      ref="dialogEl"
      class="dialog"
      :class="{ 'dialog--wide': props.wide }"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      :aria-label="props.title"
      @keydown="onKeydown"
    >
      <header class="dialog__header">
        <h2 class="dialog__title">
          <slot name="title">{{ props.title }}</slot>
        </h2>
        <button
          class="dialog__close"
          type="button"
          :aria-label="t('close')"
          :aria-disabled="busy"
          @click="!busy && emit('close')"
        >
          ×
        </button>
      </header>
      <div class="dialog__body">
        <slot />
      </div>
      <footer v-if="$slots.footer" class="dialog__footer">
        <slot name="footer" />
      </footer>
    </div>
  </div>
</template>
