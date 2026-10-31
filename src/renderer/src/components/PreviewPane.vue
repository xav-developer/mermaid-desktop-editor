<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { DocumentTab } from '../stores/documentStore'
import { getDiagramLabel } from '@shared/mermaidTypes'

const props = defineProps<{ tab: DocumentTab | null }>()
const emit = defineEmits<{ export: []; locate: [line: number] }>()

const viewport = ref<HTMLDivElement | null>(null)
const canvas = ref<HTMLDivElement | null>(null)

const zoom = ref(1)
const pan = ref({ x: 0, y: 0 })
const fitActive = ref(true)
const panning = ref(false)
const svgSize = ref({ width: 0, height: 0 })

let observer: ResizeObserver | null = null
let dragStart: { x: number; y: number; panX: number; panY: number } | null = null

const isRendering = computed(() => props.tab?.render.kind === 'rendering')
const isStale = computed(
  () => Boolean(props.tab?.render.svg) && ['error', 'timeout'].includes(props.tab?.render.kind ?? '')
)
const canExport = computed(() => Boolean(props.tab?.render.svg) && props.tab?.render.kind === 'ok')
const zoomPercent = computed(() => `${Math.round(zoom.value * 100)}%`)

const placeholder = computed(() => {
  const tab = props.tab
  if (!tab) return { title: 'Предпросмотр', text: 'Откройте или создайте документ.' }
  const render = tab.render
  if (render.kind === 'idle') {
    return { title: 'Пустая диаграмма', text: 'Начните вводить Mermaid-код в редакторе.' }
  }
  if (render.kind === 'error' && !render.svg) {
    return {
      title: 'Ошибка в диаграмме',
      text: render.error?.message ?? 'Исправьте синтаксис — предпросмотр появится автоматически.'
    }
  }
  if (render.kind === 'timeout' && !render.svg) {
    return {
      title: 'Рендеринг занял слишком много времени',
      text: 'Упростите диаграмму или нажмите «Вписать».'
    }
  }
  if (render.kind === 'rendering' && !render.svg) {
    return { title: 'Рендеринг…', text: 'Подождите немного.' }
  }
  return null
})

function applyFit(): void {
  const view = viewport.value
  const size = svgSize.value
  if (!view || !size.width || !size.height) return
  const padding = 32
  const availableWidth = Math.max(1, view.clientWidth - padding)
  const availableHeight = Math.max(1, view.clientHeight - padding)
  const scale = Math.min(availableWidth / size.width, availableHeight / size.height, 1)
  zoom.value = Math.max(0.1, scale)
  pan.value = {
    x: (view.clientWidth - size.width * zoom.value) / 2,
    y: (view.clientHeight - size.height * zoom.value) / 2
  }
  fitActive.value = true
}

async function fit(): Promise<void> {
  await nextTick()
  applyFit()
}

function zoomTo(next: number, origin?: { x: number; y: number }): void {
  const clamped = Math.min(8, Math.max(0.1, next))
  const view = viewport.value
  if (!view) return
  const point = origin ?? { x: view.clientWidth / 2, y: view.clientHeight / 2 }
  const ratio = clamped / zoom.value
  pan.value = {
    x: point.x - (point.x - pan.value.x) * ratio,
    y: point.y - (point.y - pan.value.y) * ratio
  }
  zoom.value = clamped
  fitActive.value = false
}

function zoomIn(): void {
  zoomTo(zoom.value * 1.2)
}

function zoomOut(): void {
  zoomTo(zoom.value / 1.2)
}

function resetZoom(): void {
  zoom.value = 1
  fitActive.value = false
  const view = viewport.value
  if (!view) return
  pan.value = {
    x: (view.clientWidth - svgSize.value.width) / 2,
    y: (view.clientHeight - svgSize.value.height) / 2
  }
}

function onWheel(event: WheelEvent): void {
  event.preventDefault()
  const view = viewport.value
  if (!view) return
  if (event.ctrlKey || event.metaKey) {
    const rect = view.getBoundingClientRect()
    const factor = Math.exp(-event.deltaY * 0.0015)
    zoomTo(zoom.value * factor, { x: event.clientX - rect.left, y: event.clientY - rect.top })
    return
  }
  pan.value = { x: pan.value.x - event.deltaX, y: pan.value.y - event.deltaY }
  fitActive.value = false
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return
  const view = viewport.value
  if (!view) return
  dragStart = { x: event.clientX, y: event.clientY, panX: pan.value.x, panY: pan.value.y }
  panning.value = true
  view.setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  if (!dragStart) return
  pan.value = {
    x: dragStart.panX + (event.clientX - dragStart.x),
    y: dragStart.panY + (event.clientY - dragStart.y)
  }
  fitActive.value = false
}

function onPointerUp(event: PointerEvent): void {
  dragStart = null
  panning.value = false
  const view = viewport.value
  if (view?.hasPointerCapture(event.pointerId)) view.releasePointerCapture(event.pointerId)
}

function insertSvg(svg: string, width: number, height: number): void {
  const target = canvas.value
  if (!target) return
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const root = parsed.documentElement
  if (!root || root.localName.toLowerCase() !== 'svg') return
  root.setAttribute('role', 'img')
  root.setAttribute('aria-label', props.tab?.displayName ?? 'Mermaid-диаграмма')
  const naturalWidth = width || Number(root.getAttribute('width')) || 800
  const naturalHeight = height || Number(root.getAttribute('height')) || 600
  svgSize.value = { width: naturalWidth, height: naturalHeight }
  target.replaceChildren(document.importNode(root, true))
  if (fitActive.value) void fit()
  else {
    zoom.value = Math.min(zoom.value, 1)
  }
}

watch(
  () => props.tab?.render.svg,
  (svg) => {
    if (!svg) {
      canvas.value?.replaceChildren()
      svgSize.value = { width: 0, height: 0 }
      return
    }
    insertSvg(svg, props.tab?.render.width ?? 0, props.tab?.render.height ?? 0)
  }
)

watch(
  () => props.tab?.docId,
  () => {
    fitActive.value = true
    void fit()
  }
)

onMounted(() => {
  observer = new ResizeObserver(() => {
    if (fitActive.value) applyFit()
  })
  if (viewport.value) observer.observe(viewport.value)
  if (props.tab?.render.svg) {
    insertSvg(props.tab.render.svg, props.tab.render.width, props.tab.render.height)
  }
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
})

defineExpose({ zoomIn, zoomOut, resetZoom, fit })
</script>

<template>
  <section class="pane pane--preview" aria-label="Предпросмотр">
    <div class="preview">
      <div class="preview__toolbar">
        <button
          class="tool-btn tool-btn--icon"
          type="button"
          aria-label="Уменьшить"
          title="Уменьшить"
          @click="zoomOut"
        >
          −
        </button>
        <span class="zoom-label" aria-live="polite">{{ zoomPercent }}</span>
        <button
          class="tool-btn tool-btn--icon"
          type="button"
          aria-label="Увеличить"
          title="Увеличить"
          @click="zoomIn"
        >
          +
        </button>
        <button class="tool-btn" type="button" title="Вписать в экран" @click="fit">Вписать</button>
        <button class="tool-btn" type="button" title="Сбросить масштаб" @click="resetZoom">100%</button>
        <span class="spacer" />
        <span v-if="props.tab" class="zoom-label">{{ getDiagramLabel(props.tab.render.diagramType) }}</span>
        <button
          class="tool-btn"
          type="button"
          :disabled="!canExport"
          :title="canExport ? 'Экспорт SVG/PNG' : 'Экспорт недоступен: исправьте ошибку в диаграмме'"
          @click="emit('export')"
        >
          Экспорт…
        </button>
      </div>

      <div
        ref="viewport"
        class="preview__viewport"
        :class="{ 'is-panning': panning }"
        @wheel.prevent="onWheel"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @dblclick="fit"
      >
        <div
          ref="canvas"
          class="preview__canvas"
          :style="{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }"
        />
        <div v-if="placeholder" class="preview__placeholder">
          <strong>{{ placeholder.title }}</strong>
          <span>{{ placeholder.text }}</span>
          <button
            v-if="props.tab?.render.kind === 'error' && props.tab.render.error?.line"
            class="tool-btn"
            type="button"
            style="pointer-events: auto; margin: 0 auto"
            @click="emit('locate', props.tab.render.error!.line!)"
          >
            Перейти к строке {{ props.tab.render.error?.line }}
          </button>
        </div>
        <div v-if="isRendering" class="preview__spinner">
          <span class="spinner" aria-hidden="true" /> Рендеринг…
        </div>
        <div v-if="isStale" class="preview__stale-badge">Предпросмотр устарел</div>
      </div>
    </div>
  </section>
</template>
