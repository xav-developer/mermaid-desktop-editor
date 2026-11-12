<script setup lang="ts">
import { t, language } from '../i18n'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { DocumentTab } from '../stores/documentStore'
import type { DocumentViewState } from '@shared/ipc'
import { getDiagramLabel } from '@shared/mermaidTypes'

const props = defineProps<{ tab: DocumentTab | null }>()
const emit = defineEmits<{
  export: []
  locate: [line: number]
  view: [docId: string, patch: Partial<DocumentViewState['preview']>]
}>()

const viewport = ref<HTMLDivElement | null>(null)
const canvas = ref<HTMLDivElement | null>(null)

const zoom = computed({
  get: () => props.tab?.view.preview.zoom ?? 1,
  set: (value: number) => {
    if (props.tab) emit('view', props.tab.docId, { zoom: value })
  }
})
const pan = computed({
  get: () => ({ x: props.tab?.view.preview.x ?? 0, y: props.tab?.view.preview.y ?? 0 }),
  set: (value: { x: number; y: number }) => {
    if (props.tab) emit('view', props.tab.docId, value)
  }
})
const fitActive = computed({
  get: () => props.tab?.view.preview.mode !== 'manual',
  set: (value: boolean) => {
    if (props.tab) emit('view', props.tab.docId, { mode: value ? 'fit' : 'manual' })
  }
})
const panning = ref(false)
const svgSize = ref({ width: 0, height: 0 })

let observer: ResizeObserver | null = null
let dragStart: { pointerId: number; x: number; y: number; panX: number; panY: number } | null = null

const isRendering = computed(() => props.tab?.render.kind === 'rendering')
const isStale = computed(
  () => Boolean(props.tab?.render.svg) && ['error', 'timeout'].includes(props.tab?.render.kind ?? '')
)
const canExport = computed(() => Boolean(props.tab?.render.svg) && props.tab?.render.kind === 'ok')
const zoomPercent = computed(() => `${Math.round(zoom.value * 100)}%`)

const placeholder = computed(() => {
  const tab = props.tab
  if (!tab) return { title: t('preview'), text: t('openOrCreate') }
  const render = tab.render
  if (render.kind === 'idle') {
    return { title: t('emptyDiagram'), text: t('startTyping') }
  }
  if (render.kind === 'error' && !render.svg) {
    return {
      title: t('diagramError'),
      text: render.error?.message ?? t('fixSyntax')
    }
  }
  if (render.kind === 'timeout' && !render.svg) {
    return {
      title: t('renderTimeout'),
      text: t('simplify')
    }
  }
  if (render.kind === 'rendering' && !render.svg) {
    return { title: t('rendering'), text: t('pleaseWait') }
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
  const id = props.tab?.docId
  const block = props.tab?.blockIds[props.tab.selectedBlock]
  await nextTick()
  if (props.tab?.docId === id && props.tab?.blockIds[props.tab.selectedBlock] === block) applyFit()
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
  if (event.button !== 0 || !event.isPrimary || dragStart) return
  if (event.target instanceof Element && event.target.closest('button, input, select, a')) return
  const view = viewport.value
  if (!view) return
  event.preventDefault()
  dragStart = {
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    panX: pan.value.x,
    panY: pan.value.y
  }
  panning.value = true
  view.setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  if (!dragStart || dragStart.pointerId !== event.pointerId) return
  event.preventDefault()
  pan.value = {
    x: dragStart.panX + (event.clientX - dragStart.x),
    y: dragStart.panY + (event.clientY - dragStart.y)
  }
  fitActive.value = false
}

function onPointerUp(event: PointerEvent): void {
  if (dragStart?.pointerId !== event.pointerId) return
  stopPan()
}

function stopPan(): void {
  const pointerId = dragStart?.pointerId
  dragStart = null
  panning.value = false
  const view = viewport.value
  if (pointerId !== undefined && view?.hasPointerCapture(pointerId)) view.releasePointerCapture(pointerId)
}

function insertSvg(svg: string, width: number, height: number): void {
  const target = canvas.value
  if (!target) return
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const root = parsed.documentElement
  if (!root || root.localName.toLowerCase() !== 'svg') return
  root.setAttribute('role', 'img')
  root.setAttribute('aria-label', props.tab?.displayName ?? t('diagram'))
  const naturalWidth = width || Number(root.getAttribute('width')) || 800
  const naturalHeight = height || Number(root.getAttribute('height')) || 600
  svgSize.value = { width: naturalWidth, height: naturalHeight }
  target.replaceChildren(document.importNode(root, true))
  if (fitActive.value) void fit()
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
  () => `${props.tab?.docId}:${props.tab?.selectedBlock}`,
  () => {
    stopPan()
    if (fitActive.value) void fit()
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
  stopPan()
  observer?.disconnect()
  observer = null
})

defineExpose({ zoomIn, zoomOut, resetZoom, fit })
</script>

<template>
  <section class="pane pane--preview" :aria-label="t('preview')">
    <div class="preview">
      <div class="preview__toolbar">
        <button
          class="tool-btn tool-btn--icon"
          type="button"
          :aria-label="t('zoomOut')"
          :title="t('zoomOut')"
          @click="zoomOut"
        >
          −
        </button>
        <span class="zoom-label" aria-live="polite">{{ zoomPercent }}</span>
        <button
          class="tool-btn tool-btn--icon"
          type="button"
          :aria-label="t('zoomIn')"
          :title="t('zoomIn')"
          @click="zoomIn"
        >
          +
        </button>
        <button class="tool-btn" type="button" :title="t('fitScreen')" @click="fit">{{ t('fit') }}</button>
        <button class="tool-btn" type="button" :title="t('zoomReset')" @click="resetZoom">100%</button>
        <span class="spacer" />
        <span v-if="props.tab" class="zoom-label">{{
          getDiagramLabel(props.tab.render.diagramType, language)
        }}</span>
        <button
          class="tool-btn"
          type="button"
          :disabled="!canExport"
          :title="canExport ? t('exportHint') : t('exportDisabled')"
          @click="emit('export')"
        >
          {{ t('export') }}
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
        @lostpointercapture="onPointerUp"
        @dragstart.prevent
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
            {{ t('goToLine', { line: props.tab.render.error?.line ?? 1 }) }}
          </button>
        </div>
        <div v-if="isRendering" class="preview__spinner">
          <span class="spinner" aria-hidden="true" /> {{ t('rendering') }}
        </div>
        <div v-if="isStale" class="preview__stale-badge">{{ t('previewStale') }}</div>
      </div>
    </div>
  </section>
</template>
