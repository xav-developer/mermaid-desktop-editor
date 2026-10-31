<script setup lang="ts">
import BaseDialog from './BaseDialog.vue'

const props = defineProps<{ isMac: boolean }>()
const emit = defineEmits<{ close: [] }>()

const mod = props.isMac ? '⌘' : 'Ctrl'

const rows: Array<[string, string]> = [
  ['Новый документ', `${mod}+N`],
  ['Открыть…', `${mod}+O`],
  ['Сохранить', `${mod}+S`],
  ['Сохранить как…', `${mod}+Shift+S`],
  ['Закрыть вкладку', `${mod}+W`],
  ['Отменить / Повторить', `${mod}+Z / ${mod}+Shift+Z`],
  ['Найти', `${mod}+F`],
  ['Найти и заменить', `${mod}+Alt+F`],
  ['Увеличить / Уменьшить', `${mod}+= / ${mod}+-`],
  ['Сбросить масштаб', `${mod}+0`],
  ['Вписать в экран', `${mod}+Shift+0`],
  ['Переключить тему', `${mod}+Alt+T`]
]
</script>

<template>
  <BaseDialog title="Горячие клавиши" wide @close="emit('close')">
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
