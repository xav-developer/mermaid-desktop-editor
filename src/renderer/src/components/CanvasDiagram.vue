<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { t } from '../i18n'
import type { DocumentTab } from '../stores/documentStore'

const props = defineProps<{ tab: DocumentTab; active: boolean }>()
const emit = defineEmits<{ select: []; drag: [] }>()
const host = ref<HTMLDivElement | null>(null)
const status = computed(() => {
  switch (props.tab.render.kind) {
    case 'idle':
      return t('emptyDiagram')
    case 'rendering':
      return t('rendering')
    case 'timeout':
      return t('renderTimeout')
    case 'error':
      return t('diagramError')
    default:
      return ''
  }
})

function showSvg(): void {
  const target = host.value
  if (!target) return
  // Идентификаторы маркеров и CSS из разных SVG могут совпадать.
  const shadow = target.shadowRoot ?? target.attachShadow({ mode: 'open' })
  const { svg, width, height } = props.tab.render
  if (!svg) {
    shadow.replaceChildren()
    return
  }
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
  if (root.localName !== 'svg') return
  root.setAttribute('width', String(width || 800))
  root.setAttribute('height', String(height || 600))
  shadow.replaceChildren(document.importNode(root, true))
}

onMounted(showSvg)
// Отсоединяем крупное дерево SVG, даже если браузер ещё удерживает элемент карточки.
onBeforeUnmount(() => host.value?.shadowRoot?.replaceChildren())
watch(() => props.tab.render.svg, showSvg)
</script>

<template>
  <div
    class="canvas-diagram"
    :class="{ 'is-active': active }"
    :data-doc-id="tab.docId"
    :style="{ width: `${Math.max(200, tab.render.width || (tab.render.svg ? 800 : 240))}px` }"
  >
    <button
      type="button"
      class="canvas-diagram__header"
      :aria-pressed="active"
      :tabindex="active ? 0 : -1"
      :title="tab.path ?? tab.displayName"
      draggable="true"
      @dragstart.stop="emit('drag')"
      @click="emit('select')"
      @dblclick.stop
    >
      <span aria-hidden="true">⠿</span>
      <span>{{ tab.displayName }}</span>
    </button>
    <div ref="host" class="canvas-diagram__svg" role="img" :aria-label="tab.displayName" />
    <div v-if="status" class="canvas-diagram__status" :class="{ 'is-stale': tab.render.svg }">
      {{ status }}<span v-if="tab.render.svg"> · {{ t('previewStale') }}</span>
    </div>
  </div>
</template>
