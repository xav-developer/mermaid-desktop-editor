<script setup lang="ts">
import { t, language } from '../i18n'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { DocumentTab } from '../stores/documentStore'
import type { DocumentViewState } from '@shared/ipc'
import { getDiagramLabel } from '@shared/mermaidTypes'
import CanvasDiagram from './CanvasDiagram.vue'
import { fitScale } from './previewScale'

const props = defineProps<{ tab: DocumentTab | null; canvasTabs?: DocumentTab[]; canExport: boolean }>()
const emit = defineEmits<{
  select: [docId: string]
  move: [docId: string, index: number]
  export: []
  locate: [line: number]
  view: [docId: string, patch: Partial<DocumentViewState['preview']>]
}>()

const viewport = ref<HTMLDivElement | null>(null)
const canvas = ref<HTMLDivElement | null>(null)
const dragged = ref<string | null>(null)
const dropTarget = ref<number | null>(null)
let followSelection = true
const sharedView = ref({ zoom: 1, pan: { x: 0, y: 0 }, fit: true })

const zoom = computed({
  get: () => (props.canvasTabs ? sharedView.value.zoom : (props.tab?.view.preview.zoom ?? 1)),
  set: (value: number) => {
    if (props.canvasTabs) sharedView.value.zoom = value
    else if (props.tab) emit('view', props.tab.docId, { zoom: value })
  }
})
const pan = computed({
  get: () =>
    props.canvasTabs
      ? sharedView.value.pan
      : { x: props.tab?.view.preview.x ?? 0, y: props.tab?.view.preview.y ?? 0 },
  set: (value: { x: number; y: number }) => {
    if (props.canvasTabs) sharedView.value.pan = value
    else if (props.tab) emit('view', props.tab.docId, value)
  }
})
const fitActive = computed({
  get: () => (props.canvasTabs ? sharedView.value.fit : props.tab?.view.preview.mode !== 'manual'),
  set: (value: boolean) => {
    if (props.canvasTabs) sharedView.value.fit = value
    else if (props.tab) emit('view', props.tab.docId, { mode: value ? 'fit' : 'manual' })
  }
})
const panning = ref(false)
const svgSize = ref({ width: 0, height: 0 })

let observer: ResizeObserver | null = null
let dragStart: {
  pointerId: number
  x: number
  y: number
  panX: number
  panY: number
  docId?: string
  moved: boolean
} | null = null

const isRendering = computed(() => props.tab?.render.kind === 'rendering')
const isStale = computed(() => Boolean(props.tab?.render.svg) && props.tab?.render.kind !== 'ok')
const zoomPercent = computed(() => `${Number((zoom.value * 100).toFixed(zoom.value < 0.1 ? 2 : 0))}%`)

const placeholder = computed(() => {
  const tab = props.tab
  if (!tab) return { title: t('preview'), text: t('openOrCreate') }
  if (props.canvasTabs) return null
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
  if (!view?.clientWidth || !view.clientHeight || !size.width || !size.height) return
  zoom.value = fitScale(view, size, Boolean(props.canvasTabs))
  pan.value = {
    x: (view.clientWidth - size.width * zoom.value) / 2,
    y: (view.clientHeight - size.height * zoom.value) / 2
  }
  fitActive.value = true
}

async function fit(): Promise<void> {
  fitActive.value = true
  const id = props.tab?.docId
  await nextTick()
  if (props.tab?.docId === id) applyFit()
}

function zoomTo(next: number, origin?: { x: number; y: number }): void {
  const view = viewport.value
  if (!view) return
  const minimum = props.canvasTabs ? Math.min(0.1, zoom.value, fitScale(view, svgSize.value, true)) : 0.1
  const clamped = Math.min(8, Math.max(minimum, next))
  const point = origin ?? { x: view.clientWidth / 2, y: view.clientHeight / 2 }
  const ratio = clamped / zoom.value
  pan.value = {
    x: point.x - (point.x - pan.value.x) * ratio,
    y: point.y - (point.y - pan.value.y) * ratio
  }
  zoom.value = clamped
  fitActive.value = false
  trackSelection()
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
  if (props.canvasTabs && props.tab) reveal(props.tab.docId)
}

function cardAt(docId: string): HTMLElement | null {
  const index = props.canvasTabs?.findIndex((item) => item.docId === docId)
  const card = index === undefined ? null : canvas.value?.children[index]
  return card instanceof HTMLElement ? card : null
}

function visible(card: HTMLElement, view: HTMLElement): boolean {
  const left = card.offsetLeft * zoom.value + pan.value.x
  return (
    left < view.clientWidth &&
    left + card.offsetWidth * zoom.value > 0 &&
    pan.value.y < view.clientHeight &&
    pan.value.y + card.offsetHeight * zoom.value > 0
  )
}

// Если пользователь сам увёл выделение за экран, фоновый рендер не должен вернуть его назад.
function trackSelection(): void {
  if (!props.canvasTabs || !props.tab || !viewport.value) return
  const card = cardAt(props.tab.docId)
  followSelection = Boolean(card && visible(card, viewport.value))
}

function reveal(docId: string, onlyIfHidden = false): void {
  followSelection = true
  const view = viewport.value
  const card = cardAt(docId)
  if (!view?.clientWidth || !card || fitActive.value || (onlyIfHidden && visible(card, view))) return
  const x = card.offsetLeft * zoom.value
  const width = card.offsetWidth * zoom.value
  const height = card.offsetHeight * zoom.value
  pan.value = {
    x: Math.max(12, (view.clientWidth - width) / 2) - x,
    y: Math.max(12, (view.clientHeight - height) / 2)
  }
}

function focusHeader(event: FocusEvent, docId: string): void {
  if (!(event.target instanceof HTMLElement) || !event.target.matches(':focus-visible')) return
  const view = viewport.value?.getBoundingClientRect()
  const header = event.target.getBoundingClientRect()
  if (
    view &&
    (header.top < view.top ||
      header.bottom > view.bottom ||
      header.right <= view.left ||
      header.left >= view.right)
  ) {
    reveal(docId)
  }
}

function endDrag(): void {
  dragged.value = null
  dropTarget.value = null
}

function leaveRow(event: DragEvent): void {
  if (!(event.relatedTarget instanceof Node && canvas.value?.contains(event.relatedTarget))) {
    dropTarget.value = null
  }
}

function insertionIndex(event: DragEvent): number | null {
  const row = canvas.value
  const tabs = props.canvasTabs
  if (!dragged.value || !row || !tabs) return null
  const from = tabs.findIndex((tab) => tab.docId === dragged.value)
  if (from < 0) return null
  const target = [...row.children].findIndex((card) => card.getBoundingClientRect().right >= event.clientX)
  if (target < 0) return tabs.length - 1
  const gap = event.clientX < row.children[target]!.getBoundingClientRect().left
  return gap && from < target ? target - 1 : target
}

function drop(event: DragEvent): void {
  const index = insertionIndex(event)
  if (dragged.value && index !== null) emit('move', dragged.value, index)
  endDrag()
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
  trackSelection()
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
    panY: pan.value.y,
    moved: false,
    docId: (event.target as Element).closest<HTMLElement>('[data-doc-id]')?.dataset['docId']
  }
  panning.value = true
  view.setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  if (!dragStart || dragStart.pointerId !== event.pointerId) return
  event.preventDefault()
  if (!dragStart.moved && Math.hypot(event.clientX - dragStart.x, event.clientY - dragStart.y) < 4) return
  dragStart.moved = true
  pan.value = {
    x: dragStart.panX + (event.clientX - dragStart.x),
    y: dragStart.panY + (event.clientY - dragStart.y)
  }
  fitActive.value = false
}

function onPointerUp(event: PointerEvent): void {
  if (dragStart?.pointerId !== event.pointerId) return
  const select = event.type === 'pointerup' && !dragStart.moved && dragStart.docId
  stopPan()
  if (select) emit('select', select)
}

function stopPan(): void {
  const pointerId = dragStart?.pointerId
  if (dragStart?.moved) trackSelection()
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
    if (props.canvasTabs) return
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
  (id) => {
    stopPan()
    if (fitActive.value) void fit()
    else if (id && props.canvasTabs) reveal(id, true)
  },
  { flush: 'post' }
)

function followLayout(): void {
  if (props.canvasTabs && props.tab && followSelection && !dragStart) reveal(props.tab.docId, true)
}

watch(() => props.canvasTabs?.map((tab) => tab.docId), followLayout, { flush: 'post' })

onMounted(() => {
  observer = new ResizeObserver(() => {
    if (props.canvasTabs && canvas.value) {
      svgSize.value = { width: canvas.value.offsetWidth, height: canvas.value.offsetHeight }
    }
    if (fitActive.value) applyFit()
    else followLayout()
  })
  if (viewport.value) observer.observe(viewport.value)
  if (props.canvasTabs && canvas.value) observer.observe(canvas.value)
  else if (props.tab?.render.svg) {
    insertSvg(props.tab.render.svg, props.tab.render.width, props.tab.render.height)
  }
})

onBeforeUnmount(() => {
  stopPan()
  observer?.disconnect()
  observer = null
})

defineExpose({ zoomIn, zoomOut, resetZoom, fit, reveal })
</script>

<template>
  <section class="pane pane--preview" :aria-label="t('preview')">
    <div class="preview">
      <div class="preview__toolbar">
        <div class="preview__toolbar-inner">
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
      </div>

      <div
        ref="viewport"
        class="preview__viewport"
        :class="{ 'is-panning': panning, 'is-shared': canvasTabs }"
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
          v-if="canvasTabs"
          ref="canvas"
          class="preview__canvas canvas-row"
          :style="{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }"
          @dragend="endDrag"
          @dragover.prevent="dropTarget = insertionIndex($event)"
          @dragleave="leaveRow"
          @drop.prevent="drop"
        >
          <CanvasDiagram
            v-for="(item, index) in canvasTabs"
            :key="item.docId"
            :tab="item"
            :active="item.docId === tab?.docId"
            :class="{ 'is-target': dropTarget === index && dragged !== item.docId }"
            @select="emit('select', item.docId)"
            @focusin="focusHeader($event, item.docId)"
            @drag="dragged = item.docId"
          />
        </div>
        <div
          v-else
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
        <div v-if="!canvasTabs && isRendering" class="preview__spinner">
          <span class="spinner" aria-hidden="true" /> {{ t('rendering') }}
        </div>
        <div v-if="!canvasTabs && isStale" class="preview__stale-badge">{{ t('previewStale') }}</div>
      </div>
    </div>
  </section>
</template>
