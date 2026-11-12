<script setup lang="ts">
import { t } from '../i18n'
import BaseDialog from './BaseDialog.vue'
import { computed, ref } from 'vue'
import { multiLineDiff } from '@shared/multiLineDiff'
import type { DiskSnapshot } from '@shared/ipc'

const props = defineProps<{ fileName: string; local: string; disk: DiskSnapshot | null }>()
const shownLocal = props.local
const shownDisk = props.disk ? { ...props.disk } : null
const stale = computed(
  () =>
    props.local !== shownLocal ||
    props.disk?.hash !== shownDisk?.hash ||
    props.disk?.mtimeMs !== shownDisk?.mtimeMs ||
    props.disk?.path !== shownDisk?.path ||
    props.disk?.observation?.version !== shownDisk?.observation?.version ||
    props.disk?.observation?.binding !== shownDisk?.observation?.binding
)
const diff = multiLineDiff(shownLocal, shownDisk?.content ?? '')
const selected = ref(0)
const hunk = computed(() => diff.hunks[selected.value])
const emit = defineEmits<{
  choose: [action: 'reload' | 'keep' | 'openCopy', local: string, disk: DiskSnapshot | null]
  close: []
}>()
</script>

<template>
  <BaseDialog :title="t('conflictTitle')" @close="emit('close')">
    <p style="margin-top: 0">
      {{ t('conflictIntro', { name: fileName }) }}
    </p>
    <p v-if="stale" role="alert">{{ t('conflictStale') }}</p>
    <div v-if="diff.hunks.length">
      <button type="button" :disabled="selected === 0" @click="selected--">←</button> {{ selected + 1 }} /
      {{ diff.hunks.length }}
      <button type="button" :disabled="selected === diff.hunks.length - 1" @click="selected++">→</button>
    </div>
    <div v-if="hunk" class="version-diff">
      <section>
        <strong>{{ t('localVersion') }} · {{ hunk.localStart }}–{{ hunk.localEnd }}</strong>
        <pre>{{ hunk.local }}</pre>
      </section>
      <section>
        <strong>{{ t('diskVersion') }} · {{ hunk.diskStart }}–{{ hunk.diskEnd }}</strong>
        <pre>{{ hunk.disk }}</pre>
      </section>
    </div>
    <p v-if="diff.truncated">{{ t('diffLimited') }}</p>
    <p style="color: var(--fg-muted)">
      {{ t('conflictChoice') }}
    </p>
    <div class="conflict__actions">
      <button
        :disabled="stale"
        class="conflict__action"
        type="button"
        @click="emit('choose', 'openCopy', shownLocal, shownDisk)"
      >
        <strong>{{ t('openCopy') }}</strong>
        <span>{{ t('openCopyHint') }}</span>
      </button>
      <button
        :disabled="stale || !shownDisk?.hash"
        class="conflict__action"
        type="button"
        @click="emit('choose', 'keep', shownLocal, shownDisk)"
      >
        <strong>{{ t('keep') }}</strong>
        <span>{{ t('keepHint') }}</span>
      </button>
      <button
        :disabled="stale || shownDisk?.content == null"
        class="conflict__action"
        type="button"
        @click="emit('choose', 'reload', shownLocal, shownDisk)"
      >
        <strong>{{ t('reloadDisk') }}</strong>
        <span>{{ t('reloadHint') }}</span>
      </button>
    </div>
  </BaseDialog>
</template>

<style scoped>
.version-diff {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.version-diff section {
  min-width: 0;
}
pre {
  max-height: 200px;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
