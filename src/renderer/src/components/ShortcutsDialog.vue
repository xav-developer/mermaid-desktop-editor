<script setup lang="ts">
import { t } from '../i18n'
import { computed } from 'vue'
import BaseDialog from './BaseDialog.vue'

const props = defineProps<{ isMac: boolean }>()
const emit = defineEmits<{ close: [] }>()

const mod = props.isMac ? '⌘' : 'Ctrl'

const rows = computed<Array<[string, string]>>(() => [
  [t('newDocument'), `${mod}+N`],
  [t('open'), `${mod}+O`],
  [t('save'), `${mod}+S`],
  [t('saveAs'), `${mod}+Shift+S`],
  [t('closeTab'), `${mod}+W`],
  [`${t('undo')} / ${t('redo')}`, `${mod}+Z / ${mod}+Shift+Z`],
  [t('find'), `${mod}+F`],
  [t('replace'), `${mod}+Alt+F`],
  [`${t('zoomIn')} / ${t('zoomOut')}`, `${mod}+= / ${mod}+-`],
  [t('zoomReset'), `${mod}+0`],
  [t('fitScreen'), `${mod}+Shift+0`],
  [t('theme'), `${mod}+Alt+T`]
])
</script>

<template>
  <BaseDialog :title="t('shortcuts')" wide @close="emit('close')">
    <table class="shortcuts">
      <tbody>
        <tr v-for="row in rows" :key="row[0]">
          <td>{{ row[0] }}</td>
          <td>
            <kbd>{{ row[1] }}</kbd>
          </td>
        </tr>
      </tbody>
    </table>
  </BaseDialog>
</template>
