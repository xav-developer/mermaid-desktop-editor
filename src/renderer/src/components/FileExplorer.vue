<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { EXPLORER_MIN_WIDTH, EXPLORER_MAX_WIDTH, type ExplorerError } from '@shared/explorer'
import type { ExplorerStore, ExplorerNode } from '../stores/explorerStore'
import { t } from '../i18n'
import { shortenExplorerRootPath } from './explorerRootPath'

const props = defineProps<{ store: ExplorerStore; activePath: string | null }>()
const emit = defineEmits<{ open: [path: string]; choose: []; error: [error: ExplorerError] }>()
const panel = ref<HTMLElement | null>(null)
const tree = ref<HTMLElement | null>(null)
const chooseButton = ref<HTMLButtonElement | null>(null)
let removeToken = 0
let unmounted = false
const removeListeners = new Set<() => void>()
async function removeRoot(node: ExplorerNode): Promise<void> {
  const token = ++removeToken
  const initialFocus = document.activeElement
  const restoreFocus = initialFocus === document.body || Boolean(panel.value?.contains(initialFocus))
  let focusMoved = false
  const trackFocus = (event: FocusEvent): void => {
    if (event.target !== initialFocus) focusMoved = true
  }
  const trackPointer = (event: PointerEvent): void => {
    if (event.target instanceof Node && !panel.value?.contains(event.target)) focusMoved = true
  }
  const trackBlur = (): void => {
    focusMoved = true
  }
  const cleanup = (): void => {
    document.removeEventListener('focusin', trackFocus)
    document.removeEventListener('pointerdown', trackPointer, true)
    window.removeEventListener('blur', trackBlur)
    removeListeners.delete(cleanup)
  }
  document.addEventListener('focusin', trackFocus)
  document.addEventListener('pointerdown', trackPointer, true)
  window.addEventListener('blur', trackBlur)
  removeListeners.add(cleanup)
  try {
    const error = await props.store.remove(node.rootId)
    if (error) emit('error', error)
  } catch {
    emit('error', 'unavailable')
  } finally {
    await nextTick()
    cleanup()
    if (!unmounted && token === removeToken && !focusMoved && restoreFocus)
      (tree.value ?? chooseButton.value)?.focus()
  }
}
const available = ref(window.innerWidth)
const maximum = computed(() =>
  Math.max(EXPLORER_MIN_WIDTH, Math.min(EXPLORER_MAX_WIDTH, available.value - 240))
)
const width = computed(() => Math.min(maximum.value, Math.max(EXPLORER_MIN_WIDTH, props.store.state.width)))
let observer: ResizeObserver | undefined
const drag = ref<{ x: number; width: number }>()
const detailSpace = ref<{ node: ExplorerNode; height: number }>()
const selectedIndex = computed(() =>
  props.store.rows.value.findIndex(({ node }) => node.key === props.store.state.selected)
)
const activeDescendant = computed(() =>
  selectedIndex.value < 0 ? undefined : `explorer-row-${selectedIndex.value}`
)
const errorText = (error: ExplorerError): string =>
  t(
    {
      unavailable: 'explorerUnavailable',
      watch: 'explorerWatch',
      limit: 'explorerLimit',
      busy: 'explorerBusy'
    }[error] as 'explorerUnavailable' | 'explorerWatch' | 'explorerLimit' | 'explorerBusy'
  )

function select(node: ExplorerNode): void {
  props.store.select(node.key)
  tree.value?.focus()
}
async function activate(node: ExplorerNode): Promise<void> {
  select(node)
  if (node.kind === 'file') emit('open', node.path)
  else if (node.kind === 'directory') await props.store.toggle(node.key)
}
function toggleNode(node: ExplorerNode, event: MouseEvent): void {
  select(node)
  // Второй click pointer gesture не отменяет первое переключение; detail=0 — native activation.
  if (event.detail > 1) return
  void props.store.toggle(node.key)
}
function holdDetail(node: ExplorerNode, event: PointerEvent): void {
  if (!event.isPrimary || event.button !== 0) return
  // Read может завершиться между clicks: сохраняем hit area до ухода указателя с detail.
  const detail = event.currentTarget as HTMLElement
  detailSpace.value = { node, height: detail.getBoundingClientRect().height }
}
function retryNode(node: ExplorerNode): void {
  if (node.loading) return
  select(node)
  if (node.relativePath === '' && node.error) {
    void props.store.retry(node.rootId).then(
      (error) => {
        if (error) emit('error', error)
      },
      () => emit('error', 'unavailable')
    )
    return
  }
  if (node.relativePath !== '' && !props.store.state.expanded.has(node.key)) void props.store.toggle(node.key)
  else void props.store.load(node.key)
}
async function keydown(event: KeyboardEvent): Promise<void> {
  if (event.target !== tree.value) return
  const rows = props.store.rows.value
  const index = Math.max(0, selectedIndex.value)
  const row = rows[index]
  if (!row) return
  const node = row.node
  if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Enter', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  detailSpace.value = undefined
  if (event.key === 'Home') select(rows[0]!.node)
  else if (event.key === 'End') select(rows[rows.length - 1]!.node)
  else if (event.key === 'ArrowDown') select(rows[Math.min(rows.length - 1, index + 1)]!.node)
  else if (event.key === 'ArrowUp') select(rows[Math.max(0, index - 1)]!.node)
  else if (event.key === 'Enter') await activate(node)
  else if (event.key === 'ArrowRight' && node.kind === 'directory') {
    if (!props.store.state.expanded.has(node.key)) await props.store.toggle(node.key)
    else if (rows[index + 1]?.depth === row.depth + 1) select(rows[index + 1]!.node)
  } else if (event.key === 'ArrowLeft') {
    if (props.store.state.expanded.has(node.key)) props.store.collapse(node.key)
    else {
      const parent = rows
        .slice(0, index)
        .reverse()
        .find((item) => item.depth < row.depth)
      if (parent) select(parent.node)
    }
  }
  await nextTick()
  if (activeDescendant.value)
    document.getElementById(activeDescendant.value)?.scrollIntoView({ block: 'nearest' })
}
function resize(value: number): void {
  props.store.setWidth(Math.round(Math.max(EXPLORER_MIN_WIDTH, Math.min(maximum.value, value))))
}
function resizeKey(event: KeyboardEvent): void {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  resize(
    event.key === 'Home'
      ? EXPLORER_MIN_WIDTH
      : event.key === 'End'
        ? maximum.value
        : width.value + (event.key === 'ArrowLeft' ? -10 : 10)
  )
}
onMounted(() => {
  const parent = panel.value?.parentElement
  if (!parent) return
  observer = new ResizeObserver(() => {
    available.value = parent.clientWidth
  })
  observer.observe(parent)
})
onBeforeUnmount(() => {
  unmounted = true
  observer?.disconnect()
  for (const cleanup of removeListeners) cleanup()
})
watch(
  () => props.store.rows.value.map(({ node }) => node.key),
  () => {
    if (detailSpace.value && !props.store.rows.value.some(({ node }) => node === detailSpace.value?.node))
      detailSpace.value = undefined
  }
)
</script>

<template>
  <aside ref="panel" class="explorer" :style="{ flexBasis: `${width}px` }" :aria-label="t('explorer')">
    <div class="explorer__header">
      <strong>{{ t('explorer') }}</strong>
      <button
        class="tool-btn tool-btn--compact-icon"
        type="button"
        :title="t('openFolder')"
        :aria-label="t('openFolder')"
        @click="emit('choose')"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <path d="M9 4H6L4.5 2.5h-3v11h9l2-6H4l-2.5 6M12 1v5m-2-2 2 2 2-2" />
        </svg>
      </button>
      <button
        class="tool-btn tool-btn--compact-icon"
        type="button"
        :title="t('expandBranch')"
        :aria-label="t('expandBranch')"
        :disabled="!store.selectedFolder.value || store.state.running"
        @click="store.expandSelected()"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <path d="M2 2h9v2M5 5h9v9H5zM7 9.5h5M9.5 7v5" />
        </svg>
      </button>
      <button
        class="tool-btn tool-btn--compact-icon"
        type="button"
        :title="t('collapseBranch')"
        :aria-label="t('collapseBranch')"
        :disabled="!store.selectedFolder.value"
        @click="store.selectedFolder.value && store.collapse(store.selectedFolder.value.key)"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <path d="M2 2h9v2M5 5h9v9H5zM7 9.5h5" />
        </svg>
      </button>
    </div>
    <button
      v-if="!store.state.roots.length"
      ref="chooseButton"
      class="tool-btn explorer__choose"
      type="button"
      @click="emit('choose')"
    >
      {{ t('openFolder') }}
    </button>
    <div v-if="store.state.running" role="status">
      {{ t('explorerLoading', { count: store.state.processed }) }}
    </div>
    <div v-if="store.state.partial" role="status">{{ t('explorerPartial') }}</div>
    <div v-if="store.state.error" role="alert">{{ errorText(store.state.error) }}</div>
    <div
      v-if="store.state.roots.length"
      ref="tree"
      class="explorer__tree"
      role="tree"
      tabindex="0"
      :aria-label="t('explorer')"
      :aria-activedescendant="activeDescendant"
      @keydown="keydown"
    >
      <div
        v-for="({ node, depth, position, size }, index) in store.rows.value"
        :id="`explorer-row-${index}`"
        :key="node.key"
        role="treeitem"
        :aria-level="depth"
        :aria-posinset="position"
        :aria-setsize="size"
        :aria-selected="store.state.selected === node.key"
        :aria-expanded="node.kind === 'directory' ? store.state.expanded.has(node.key) : undefined"
        :aria-busy="node.loading"
        :aria-label="node.relativePath === '' ? `${node.name} [ ${node.path} ]` : undefined"
        :data-path="node.relativePath"
        :data-active="node.kind === 'file' && node.canonicalPath === activePath"
        class="explorer__row"
        :style="{
          '--indent': `${Math.min(depth - 1, 12, Math.max(0, Math.floor((width - 100) / 12))) * 12}px`
        }"
        :title="`${node.path}${node.kind === 'directory-link' ? ` — ${t('explorerLink')}` : ''}`"
      >
        <div
          class="explorer__label"
          :class="{ 'explorer__label--root': node.relativePath === '' }"
          @click="select(node)"
          @dblclick="activate(node)"
        >
          <button
            v-if="node.kind === 'directory'"
            class="tool-btn tool-btn--tree-chevron"
            type="button"
            tabindex="-1"
            :title="t(store.state.expanded.has(node.key) ? 'collapseFolder' : 'expandFolder')"
            :aria-label="t(store.state.expanded.has(node.key) ? 'collapseFolder' : 'expandFolder')"
            @click.stop="toggleNode(node, $event)"
            @dblclick.stop
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <path :d="store.state.expanded.has(node.key) ? 'm4 6 4 4 4-4' : 'm6 4 4 4-4 4'" />
            </svg>
          </button>
          <span v-else class="explorer__chevron-space" aria-hidden="true" />
          <span
            v-if="node.kind === 'directory' && node.loading"
            class="explorer__loader"
            aria-hidden="true"
          />
          <svg v-else class="explorer__icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <path v-if="node.kind === 'file'" d="M9.5 1.5h-7v13h11v-9zm0 0v4h4M5 8h6M5 11h2m0-3v3m0-1h4" />
            <path
              v-else-if="node.kind === 'directory' && store.state.expanded.has(node.key)"
              d="M14 6V4H7L5 2H1.5v12H13l1.5-8H4l-2.5 8"
            />
            <path v-else d="M1.5 3h4l1.5 2h7.5v9h-13z" />
            <path v-if="node.kind === 'directory-link'" d="M8 11l4-4m-4 0h4v4" />
          </svg>
          <span class="explorer__name" dir="auto">{{ node.name }}</span>
          <span v-if="node.relativePath === ''" class="explorer__root-path" aria-hidden="true" dir="ltr">
            <span class="explorer__root-bracket">[ </span>
            <span class="explorer__root-clip"
              ><bdi dir="ltr">{{ shortenExplorerRootPath(node.path, store.state.platform) }}</bdi></span
            >
            <span class="explorer__root-bracket"> ]</span>
          </span>
          <span
            v-if="node.kind === 'file' && node.canonicalPath === activePath"
            :title="t('explorerActive')"
            :aria-label="t('explorerActive')"
            class="explorer__active"
            ><svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="3" /></svg
          ></span>
        </div>
        <button
          v-if="node.relativePath === ''"
          class="tool-btn explorer__remove"
          type="button"
          :aria-label="`${t('explorerRemove')} ${node.path}`"
          :title="t('explorerRemove')"
          @click.stop="removeRoot(node)"
        >
          ×
        </button>
        <span
          v-if="node.error || detailSpace?.node === node"
          class="explorer__detail"
          :style="{ minHeight: detailSpace?.node === node ? `${detailSpace.height}px` : undefined }"
          :role="node.error ? 'alert' : undefined"
          @pointerdown="holdDetail(node, $event)"
          @pointerleave="detailSpace?.node === node && (detailSpace = undefined)"
          @pointercancel="detailSpace?.node === node && (detailSpace = undefined)"
          @keydown="detailSpace = undefined"
        >
          <template v-if="node.error">
            {{ errorText(node.error) }}
            <button class="tool-btn" type="button" @click.stop="retryNode(node)" @dblclick.stop>
              {{ t('explorerRetry') }}
            </button>
          </template>
        </span>
      </div>
    </div>
  </aside>
  <div
    class="explorer-separator"
    role="separator"
    tabindex="0"
    aria-orientation="vertical"
    :aria-label="t('explorerResize')"
    :aria-valuemin="EXPLORER_MIN_WIDTH"
    :aria-valuemax="maximum"
    :aria-valuenow="width"
    @keydown="resizeKey"
    @pointerdown="
      (event) => {
        event.preventDefault()
        drag = { x: event.clientX, width }
        ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
      }
    "
    @pointermove="
      (event) => {
        if (drag) resize(drag.width + event.clientX - drag.x)
      }
    "
    @pointerup="drag = undefined"
    @pointercancel="drag = undefined"
  />
</template>
