<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { ResolvedTheme } from '@shared/ipc'
import type { RenderOutcome } from '@shared/render'
import { categories, filterExamples, type Example } from '../examples'
import { CONTROL_KEYWORDS } from '../editor/mermaidLanguage'
import type { createExamplePreview } from '../mermaid/examplePreview'
import { language, t } from '../i18n'
import BaseDialog from './BaseDialog.vue'

const props = defineProps<{
  theme: ResolvedTheme
  preview: ReturnType<typeof createExamplePreview>
  busy: boolean
  failed: boolean
  blocked: boolean
}>()
const emit = defineEmits<{ close: []; open: [example: Example] }>()
const query = ref('')
const category = ref<Example['category'] | ''>('')
const search = ref<HTMLInputElement | null>(null)
const list = ref<HTMLElement | null>(null)
const code = ref<HTMLElement | null>(null)
const canvas = ref<HTMLElement | null>(null)
const retryButton = ref<HTMLButtonElement | null>(null)
const opening = ref<HTMLElement | null>(null)
const matches = computed(() => filterExamples(query.value, category.value))
const selectedId = ref('')
const selected = computed(
  () => matches.value.find((item) => item.id === selectedId.value) ?? matches.value[0]
)
const result = ref<RenderOutcome | null>(null)
const activeId = computed(() => selected.value && `example-${selected.value.id}`)
const tokens = computed(() => selected.value?.source.split(/("[^"\n]*"|\b[a-zA-Z][\w-]*\b)/g))

const icons = {
  galleryProcesses: 'M7 3h10v5H7zM12 8v5M5 16v-3h14v3M2 16h6v5H2zM16 16h6v5h-6z',
  galleryDevelopment: 'M2 3h7v4H2zM15 3h7v4h-7zM5 7v14M19 7v14M5 11h11l-2-2M19 17H8l2 2',
  galleryPlanning: 'M3 3v18h18M7 6h7M9 11h11M14 16h6',
  galleryData: 'M10 3a9 9 0 1 0 11 11H10zM14 2v8h8a9 9 0 0 0-8-8Z',
  galleryAnalysis:
    'M9 10h6v4H9zM2 3h5v4H2zM17 3h5v4h-5zM2 17h5v4H2zM17 17h5v4h-5zM7 7l3 3m4 0 3-3M7 17l3-3m4 0 3 3',
  gallerySyntax: 'm7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  galleryUtility: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 7v1m0 4v5'
}

function focusSearch(): void {
  if (!props.busy) search.value?.focus()
}

function reset(): void {
  query.value = ''
  category.value = ''
  focusSearch()
}

function choose(item: Example): void {
  selectedId.value = item.id
  list.value?.focus()
}

function open(): void {
  if (selected.value && !props.busy) emit('open', selected.value)
}

function navigate(event: KeyboardEvent): void {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || !selected.value || props.busy)
    return
  const index = matches.value.indexOf(selected.value)
  let target = index
  if (event.key === 'ArrowDown') target++
  else if (event.key === 'ArrowUp') target--
  else if (event.currentTarget === list.value && event.key === 'Home') target = 0
  else if (event.currentTarget === list.value && event.key === 'End') target = matches.value.length - 1
  else if (event.key === 'Enter') {
    event.preventDefault()
    if (!event.repeat) open()
    return
  } else return
  event.preventDefault()
  selectedId.value = matches.value[target]?.id ?? selected.value.id
}

function render(): void {
  if (retryButton.value && retryButton.value === document.activeElement) list.value?.focus()
  result.value = null
  const item = selected.value
  if (!item) return props.preview.clear()
  props.preview.request({ code: item.source, theme: props.theme, language: language.value }, (outcome) => {
    result.value = outcome
  })
}

watch(
  matches,
  () => {
    selectedId.value = selected.value?.id ?? ''
  },
  { immediate: true }
)
watch([selected, () => props.theme, language], render, { immediate: true })
function reveal(): void {
  list.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
}
watch([matches, selected, language], reveal, { flush: 'post' })
const observer = new ResizeObserver(reveal)
watch(list, (element) => {
  observer.disconnect()
  if (element) observer.observe(element)
})
watch(selected, () => {
  if (code.value) code.value.scrollTop = 0
})
watch(
  result,
  (value) => {
    if (value?.kind !== 'ok' || !canvas.value) return
    const root = new DOMParser().parseFromString(value.svg, 'image/svg+xml').documentElement
    if (root.localName !== 'svg') {
      result.value = { kind: 'error', message: t('parseSvg') }
      return
    }
    if (!root.hasAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${value.width} ${value.height}`)
    const svg = document.importNode(root, true)
    svg.style.display = 'block'
    svg.style.width = svg.style.height = '100%'
    svg.style.maxWidth = 'none'
    const shadow = canvas.value.shadowRoot ?? canvas.value.attachShadow({ mode: 'open' })
    shadow.replaceChildren(svg)
  },
  { flush: 'post' }
)
watch([() => props.busy, () => props.blocked], async () => {
  await nextTick()
  if (props.blocked) return
  if (props.busy) opening.value?.focus()
  else if (props.failed) list.value?.focus()
  else if (document.activeElement === document.body) focusSearch()
})

// Нативное «Выделить всё» вне поля ввода захватывает также фоновый документ.
function limitSelection(event: Event): void {
  const focus = document.activeElement
  if (props.blocked || focus === search.value) return
  const selection = window.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed) return
  const target =
    focus === list.value
      ? list.value?.querySelector('[aria-selected="true"]')
      : focus === code.value
        ? code.value
        : null
  const ancestor = selection.getRangeAt(0).commonAncestorContainer
  if (target) {
    if (!target.contains(ancestor)) selection.selectAllChildren(target)
  } else if (!search.value?.closest('[role="dialog"]')?.contains(ancestor)) {
    selection.removeAllRanges()
    event.preventDefault()
  }
}
onMounted(() => {
  document.addEventListener('selectionchange', limitSelection)
  document.addEventListener('copy', limitSelection, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('selectionchange', limitSelection)
  document.removeEventListener('copy', limitSelection, true)
  observer.disconnect()
  props.preview.clear()
})
defineExpose({ focusSearch })
</script>

<template>
  <BaseDialog class="gallery" :title="t('gallery')" :busy="busy" :inert="blocked" @close="emit('close')">
    <template #title>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5" />
      </svg>
      {{ t('gallery') }} <span class="count">{{ matches.length }}</span>
    </template>
    <div class="filters" :inert="busy">
      <label>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="7" />
          <path d="m16 16 5 5" />
        </svg>
        <input
          ref="search"
          v-model="query"
          role="combobox"
          aria-autocomplete="list"
          :aria-controls="selected ? 'examples' : undefined"
          :aria-expanded="!!matches.length"
          :aria-activedescendant="activeId"
          type="text"
          data-autofocus="true"
          :placeholder="t('gallerySearch')"
          :aria-label="t('gallerySearch')"
          @keydown="navigate"
        />
      </label>
      <select v-model="category" :aria-label="t('galleryCategory')">
        <option value="">{{ t('galleryAll') }}</option>
        <option v-for="key in categories" :key="key" :value="key">{{ t(key) }}</option>
      </select>
    </div>
    <div v-if="selected" class="panels" :inert="busy">
      <div
        id="examples"
        ref="list"
        role="listbox"
        tabindex="0"
        :aria-label="t('gallery')"
        :aria-activedescendant="activeId"
        @keydown="navigate"
      >
        <div
          v-for="item in matches"
          :id="`example-${item.id}`"
          :key="item.id"
          role="option"
          :aria-selected="item.id === selected.id"
          @click="choose(item)"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="icons[item.category]" /></svg>
          <span
            >{{ item.label[language] }}<small>{{ item.keyword }}</small></span
          >
        </div>
      </div>
      <section>
        <div>
          <h3>{{ selected.label[language] }}</h3>
          <p>{{ selected.description[language] }}</p>
        </div>
        <div class="drawing">
          <div
            v-if="result?.kind === 'ok'"
            ref="canvas"
            role="img"
            :aria-label="selected.label[language]"
          ></div>
          <div v-else-if="result" role="alert">
            {{ t(result.kind === 'timeout' ? 'renderTimeout' : 'galleryFailed') }}
            <button ref="retryButton" class="btn" type="button" @click="render">
              {{ t('galleryRetry') }}
            </button>
          </div>
          <span v-else role="status">{{ t('rendering') }}</span>
        </div>
        <div class="source">
          <div>
            {{ t('galleryCode') }} <small>{{ selected.fixture }}</small>
          </div>
          <pre
            ref="code"
            tabindex="0"
            role="region"
            :aria-label="t('galleryCode')"
            @keydown.home.prevent="code!.scrollTop = 0"
            @keydown.end.prevent="code!.scrollTop = code!.scrollHeight"
          ><span v-for="(token, index) in tokens" :key="index" :class="{ keyword: token === selected.keyword || CONTROL_KEYWORDS.has(token) }">{{ token }}</span></pre>
        </div>
      </section>
    </div>
    <div v-else class="empty" role="status">
      {{ t('galleryEmpty') }}
      <button type="button" class="btn" @click="reset">{{ t('galleryReset') }}</button>
    </div>
    <template #footer>
      <span v-if="failed" role="alert">{{ t('galleryOpenFailed') }}</span>
      <span v-else-if="busy" ref="opening" tabindex="0" role="status">{{ t('galleryOpening') }}</span>
      <div v-else class="hints">
        <kbd>↑</kbd><kbd>↓</kbd> {{ t('gallerySelect') }} <kbd>Enter</kbd> {{ t('galleryEnter') }}
        <kbd>Esc</kbd> {{ t('close') }}
      </div>
      <button type="button" class="btn btn--primary" :disabled="!selected || busy" @click="open">
        {{ t('galleryOpen') }}
      </button>
    </template>
  </BaseDialog>
</template>

<style scoped>
.gallery :deep(.dialog) {
  width: min(960px, 100%);
  height: min(660px, calc(100vh - 48px));
  max-height: none;
}
.gallery :deep(.dialog__body) {
  display: flex;
  flex: 1;
  flex-direction: column;
  padding: 0;
  overflow: hidden;
}
.gallery :deep(.dialog__header) {
  border: none;
}
.gallery :deep(.dialog__title),
.filters,
label,
[role='option'],
.source > div,
.hints {
  display: flex;
  align-items: center;
  gap: 10px;
}
.gallery :deep(.dialog__title) {
  font-size: 17px;
}
svg {
  width: 20px;
  height: 20px;
  flex: none;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.gallery :deep(.dialog__title) svg {
  color: var(--accent);
}
.count {
  font-size: 12px;
  background: var(--bg-sunken);
  color: var(--fg-muted);
  padding: 2px 8px;
  border-radius: 12px;
}
.filters {
  padding: 0 18px 14px;
  border-bottom: 1px solid var(--border);
}
label,
select {
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--bg);
  color: var(--fg);
  height: 36px;
  padding: 0 10px;
  font: inherit;
}
label {
  flex: 1;
  min-width: 0;
  color: var(--fg-muted);
}
label svg {
  width: 16px;
}
label input[type='text'] {
  padding: 0;
  flex: 1;
  min-width: 0;
  font: inherit;
  color: var(--fg);
  background: transparent;
  border: 0;
  outline: none;
}
input::placeholder {
  color: var(--fg-muted);
}
label:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}
.panels {
  min-height: 0;
  flex: 1;
  display: grid;
  grid-template-columns: 34% minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
}
[role='listbox'],
pre {
  overflow: auto;
  scrollbar-width: thin;
}
[role='listbox'] {
  padding: 9px;
  border-right: 1px solid var(--border);
}
[role='listbox']:focus-visible,
pre:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
[role='option'] {
  font-weight: 550;
  line-height: 1.35;
  border-radius: 7px;
  cursor: pointer;
  padding: 10px;
  min-height: 58px;
  overflow-wrap: anywhere;
}
[role='option'] svg,
small {
  color: var(--fg-muted);
}
[role='option']:hover {
  background: var(--bg-sunken);
}
[role='option'][aria-selected='true'] {
  color: var(--accent);
  background: var(--accent-soft);
}
[aria-selected='true'] svg,
[aria-selected='true'] small {
  color: inherit;
}
small,
pre {
  font:
    12px/1.5 ui-monospace,
    Menlo,
    Consolas,
    monospace;
}
small {
  display: block;
  margin-top: 3px;
}
section {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) 38%;
  gap: 12px;
  padding: 16px 20px;
}
h3 {
  margin: 0;
  font-size: 16px;
}
p {
  margin: 3px 0 0;
  color: var(--fg-muted);
}
.drawing,
.source {
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
}
.drawing {
  display: grid;
  place-items: center;
  padding: 10px;
  background: radial-gradient(var(--border) 0.9px, transparent 1px) center/15px 15px var(--bg-elev);
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  color: var(--fg-muted);
}
[role='img'] {
  width: 100%;
  height: 100%;
}
.drawing [role='alert'],
.empty {
  text-align: center;
  max-height: 100%;
  overflow: auto;
}
.drawing button,
.empty button {
  display: block;
  margin: 6px auto;
}
.empty {
  margin: auto;
}
.source {
  display: flex;
  flex-direction: column;
}
.source > div {
  padding: 5px 12px;
  background: var(--bg-elev);
  border-bottom: 1px solid var(--border);
  font-size: 12px;
  font-weight: 550;
}
.source small {
  margin: 0 0 0 auto;
}
pre {
  margin: 0;
  padding: 8px 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
}
.keyword {
  font-weight: 650;
  color: var(--accent);
}
.gallery :deep(.dialog__footer) {
  align-items: center;
}
.gallery :deep(.dialog__footer) [role='alert'] {
  color: var(--danger);
}
.btn--primary {
  margin-left: auto;
  flex: none;
  height: 34px;
  font-size: 13px;
}
.hints {
  gap: 5px;
  font-size: 12px;
  color: var(--fg-muted);
}
kbd {
  font: inherit;
  padding: 1px 5px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
}
kbd:nth-child(n + 3) {
  margin-left: 10px;
}
@media (max-width: 800px), (max-height: 600px) {
  .gallery {
    padding: 10px;
  }
  .gallery :deep(.dialog) {
    height: calc(100vh - 20px);
  }
  .gallery :deep(.dialog__header),
  .gallery :deep(.dialog__footer) {
    padding: 7px 12px;
  }
  .filters {
    padding: 0 12px 9px;
  }
  [role='option'] {
    padding: 7px;
    gap: 6px;
    font-size: 12px;
  }
  section {
    gap: 7px;
    padding: 10px;
  }
  h3 {
    font-size: 14px;
  }
  p {
    font-size: 12px;
  }
  .drawing {
    padding: 5px;
  }
}
</style>
