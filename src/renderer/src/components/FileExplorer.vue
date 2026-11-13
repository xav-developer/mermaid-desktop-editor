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

function select(node: ExplorerNode, open = false): void {
  props.store.select(node.relativePath)
  tree.value?.focus()
  if (open && node.kind === 'file') emit('open', node.path)
}
function toggleNode(node: ExplorerNode): void {
  select(node)
  void props.store.toggle(node.relativePath)
}
function retryNode(node: ExplorerNode): void {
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
  if (event.key === 'Home') select(rows[0]!.node)
  else if (event.key === 'End') select(rows[rows.length - 1]!.node)
  else if (event.key === 'ArrowDown') select(rows[Math.min(rows.length - 1, index + 1)]!.node)
  else if (event.key === 'ArrowUp') select(rows[Math.max(0, index - 1)]!.node)
  else if (event.key === 'Enter') {
    select(node, true)
    if (node.kind === 'directory') await props.store.toggle(node.relativePath)
  } else if (event.key === 'ArrowRight' && node.kind === 'directory') {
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
      <button type="button" :title="t('openFolder')" :aria-label="t('openFolder')" @click="emit('choose')">
        …
      </button>
      <button
        type="button"
        :title="t('expandBranch')"
        :aria-label="t('expandBranch')"
        :disabled="!store.selectedFolder.value || store.state.running"
        @click="store.expandSelected()"
      >
        ⊞
      </button>
      <button
        type="button"
        :title="t('collapseBranch')"
        :aria-label="t('collapseBranch')"
        :disabled="!store.selectedFolder.value"
        @click="store.selectedFolder.value && store.collapse(store.selectedFolder.value.relativePath)"
      >
        ⊟
      </button>
    </div>
    <button v-if="!store.state.rootPath" class="explorer__choose" type="button" @click="emit('choose')">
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
        :style="{ paddingLeft: `${Math.min((depth - 1) * 12, 144, Math.max(0, width - 100)) + 4}px` }"
        :title="`${node.path}${node.kind === 'directory-link' ? ` — ${t('explorerLink')}` : ''}`"
        @click="select(node, true)"
      >
        <div class="explorer__label">
          <button
            v-if="node.kind === 'directory'"
            type="button"
            tabindex="-1"
            :title="t(store.state.expanded.has(node.relativePath) ? 'collapseBranch' : 'expandBranch')"
            :aria-label="t(store.state.expanded.has(node.relativePath) ? 'collapseBranch' : 'expandBranch')"
            @click.stop="toggleNode(node)"
          >
            {{ store.state.expanded.has(node.relativePath) ? '▾' : '▸' }}
          </button>
          <span v-else class="explorer__icon" aria-hidden="true">{{
            node.kind === 'directory-link' ? '↗' : '◇'
          }}</span>
          <span class="explorer__name">{{ node.name }}</span>
          <span
            v-if="node.kind === 'file' && node.canonicalPath === activePath"
            :title="t('explorerActive')"
            :aria-label="t('explorerActive')"
            >●</span
          >
        </div>
        <span v-if="node.loading" class="explorer__detail">{{
          t('explorerLoading', { count: store.state.processed })
        }}</span>
        <span v-else-if="node.error" class="explorer__detail" role="alert">
          {{ errorText(node.error) }}
          <button type="button" @click.stop="retryNode(node)">{{ t('explorerRetry') }}</button>
        </span>
        <span
          v-else-if="
            node.kind === 'directory' &&
            store.state.expanded.has(node.relativePath) &&
            node.children?.length === 0
          "
          class="explorer__detail"
          >{{ t('explorerEmpty') }}</span
        >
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
