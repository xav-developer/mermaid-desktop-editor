<script setup lang="ts">
import { t } from '../i18n'
import { computed, ref } from 'vue'
import BaseDialog from './BaseDialog.vue'
import type { PngBackground, PngScale } from '@shared/ipc'
import { MAX_PNG_SIDE } from '@shared/constants'
import { effectiveScale } from '../export/ExportService'

const props = defineProps<{
  documentName: string
  width: number
  height: number
  defaultScale: PngScale
  defaultBackground: PngBackground
}>()

const emit = defineEmits<{
  close: []
  export: [options: { format: 'svg' | 'png'; scale: PngScale; background: PngBackground }]
}>()

const format = ref<'svg' | 'png'>('svg')
const scale = ref<PngScale>(props.defaultScale)
const background = ref<PngBackground>(props.defaultBackground)

const estimate = computed(() => {
  const effective = effectiveScale(props.width, props.height, scale.value)
  return {
    width: Math.round(props.width * effective.scale),
    height: Math.round(props.height * effective.scale),
    limited: effective.limited
  }
})

function submit(): void {
  emit('export', { format: format.value, scale: scale.value, background: background.value })
}
</script>

<template>
  <BaseDialog :title="t('exportTitle')" @close="emit('close')">
    <div class="form-row">
      <label for="export-format">{{ t('format') }}</label>
      <select id="export-format" v-model="format">
        <option value="svg">{{ t('vector') }}</option>
        <option value="png">{{ t('raster') }}</option>
      </select>
    </div>
    <div v-if="format === 'png'" class="form-row">
      <label for="export-scale">{{ t('scale') }}</label>
      <select id="export-scale" v-model.number="scale">
        <option :value="1">1×</option>
        <option :value="2">2×</option>
        <option :value="3">3×</option>
      </select>
      <span style="color: var(--fg-muted); font-size: 12px">
        {{ estimate.width }} × {{ estimate.height }} px
        <template v-if="estimate.limited"> {{ t('pngLimit', { side: MAX_PNG_SIDE }) }}</template>
      </span>
    </div>
    <div v-if="format === 'png'" class="form-row">
      <label for="export-bg">{{ t('background') }}</label>
      <select id="export-bg" v-model="background">
        <option value="theme">{{ t('themeColor') }}</option>
        <option value="white">{{ t('white') }}</option>
        <option value="transparent">{{ t('transparent') }}</option>
      </select>
    </div>
    <p style="color: var(--fg-muted); margin-bottom: 0">{{ t('defaultName', { name: documentName }) }}</p>
    <template #footer>
      <button class="btn" type="button" @click="emit('close')">{{ t('cancel') }}</button>
      <button class="btn btn--primary" type="button" @click="submit">{{ t('exportAction') }}</button>
    </template>
  </BaseDialog>
</template>
