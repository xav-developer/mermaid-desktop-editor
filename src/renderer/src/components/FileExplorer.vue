<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { EXPLORER_MIN_WIDTH, EXPLORER_MAX_WIDTH, type ExplorerError } from '@shared/explorer'
import type { ExplorerStore, ExplorerNode } from '../stores/explorerStore'
import { t } from '../i18n'

const props = defineProps<{ store: ExplorerStore; activePath: string | null }>()
const emit = defineEmits<{ open: [path: string]; choose: [] }>()
const panel = ref<HTMLElement | null>(null)
const tree = ref<HTMLElement | null>(null)
const available = ref(window.innerWidth)
const maximum = computed(() =>
  Math.max(EXPLORER_MIN_WIDTH, Math.min(EXPLORER_MAX_WIDTH, available.value - 240))
)
const width = computed(() => Math.min(maximum.value, Math.max(EXPLORER_MIN_WIDTH, props.store.state.width)))
let observer: ResizeObserver | undefined
const drag = ref<{ x: number; width: number }>()
const detailSpace = ref<{ node: ExplorerNode; height: number }>()
const selectedIndex = computed(() =>
  props.store.rows.value.findIndex(({ node }) => node.relativePath === props.store.state.selected)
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
  props.store.select(node.relativePath)
  tree.value?.focus()
}
async function activate(node: ExplorerNode): Promise<void> {
  select(node)
  if (node.kind === 'file') emit('open', node.path)
  else if (node.kind === 'directory') await props.store.toggle(node.relativePath)
}
function toggleNode(node: ExplorerNode, event: MouseEvent): void {
  select(node)
  // Второй click pointer gesture не отменяет первое переключение; detail=0 — native activation.
  if (event.detail > 1) return
  void props.store.toggle(node.relativePath)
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
  if (node.relativePath !== '' && !props.store.state.expanded.has(node.relativePath))
    void props.store.toggle(node.relativePath)
  else void props.store.load(node.relativePath)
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
    if (!props.store.state.expanded.has(node.relativePath)) await props.store.toggle(node.relativePath)
    else if (rows[index + 1]?.depth === row.depth + 1) select(rows[index + 1]!.node)
  } else if (event.key === 'ArrowLeft') {
    if (props.store.state.expanded.has(node.relativePath)) props.store.collapse(node.relativePath)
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
onBeforeUnmount(() => observer?.disconnect())
watch(
  () => props.store.rows.value.map(({ node }) => node.relativePath),
  () => {
    if (detailSpace.value && !props.store.rows.value.some(({ node }) => node === detailSpace.value?.node))
      detailSpace.value = undefined
    if (selectedIndex.value < 0 && props.store.state.selected !== null) {
      let key = props.store.state.selected
      while (key && !props.store.rows.value.some(({ node }) => node.relativePath === key))
        key = key.slice(0, Math.max(0, key.lastIndexOf('/')))
      props.store.select(key)
    }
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
        @click="store.selectedFolder.value && store.collapse(store.selectedFolder.value.relativePath)"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <path d="M2 2h9v2M5 5h9v9H5zM7 9.5h5" />
        </svg>
      </button>
    </div>
    <button
      v-if="!store.state.rootPath"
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
      v-if="store.state.rootPath"
      ref="tree"
      class="explorer__tree"
      role="tree"
      tabindex="0"
      :aria-label="store.state.rootPath"
      :aria-activedescendant="activeDescendant"
      @keydown="keydown"
    >
      <div
        v-for="({ node, depth, position, size }, index) in store.rows.value"
        :id="`explorer-row-${index}`"
        :key="node.relativePath"
        role="treeitem"
        :aria-level="depth"
        :aria-posinset="position"
        :aria-setsize="size"
        :aria-selected="store.state.selected === node.relativePath"
        :aria-expanded="node.kind === 'directory' ? store.state.expanded.has(node.relativePath) : undefined"
        :aria-busy="node.loading"
        :data-path="node.relativePath"
        :data-active="node.kind === 'file' && node.canonicalPath === activePath"
        class="explorer__row"
        :style="{
          '--indent': `${Math.min(depth - 1, 12, Math.max(0, Math.floor((width - 100) / 12))) * 12}px`
        }"
        :title="`${node.path}${node.kind === 'directory-link' ? ` — ${t('explorerLink')}` : ''}`"
      >
        <div class="explorer__label" @click="select(node)" @dblclick="activate(node)">
          <button
            v-if="node.kind === 'directory'"
            class="tool-btn tool-btn--tree-chevron"
            type="button"
            tabindex="-1"
            :title="t(store.state.expanded.has(node.relativePath) ? 'collapseFolder' : 'expandFolder')"
            :aria-label="t(store.state.expanded.has(node.relativePath) ? 'collapseFolder' : 'expandFolder')"
            @click.stop="toggleNode(node, $event)"
            @dblclick.stop
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <path :d="store.state.expanded.has(node.relativePath) ? 'm4 6 4 4 4-4' : 'm6 4 4 4-4 4'" />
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
              v-else-if="node.kind === 'directory' && store.state.expanded.has(node.relativePath)"
              d="M14 6V4H7L5 2H1.5v12H13l1.5-8H4l-2.5 8"
            />
            <path v-else d="M1.5 3h4l1.5 2h7.5v9h-13z" />
            <path v-if="node.kind === 'directory-link'" d="M8 11l4-4m-4 0h4v4" />
          </svg>
          <span class="explorer__name">{{ node.name }}</span>
          <span
            v-if="node.kind === 'file' && node.canonicalPath === activePath"
            :title="t('explorerActive')"
            :aria-label="t('explorerActive')"
            class="explorer__active"
            ><svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="3" /></svg
          ></span>
        </div>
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
