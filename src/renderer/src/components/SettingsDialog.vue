<script setup lang="ts">
import type { Settings, DeepPartial, ThemeMode } from '@shared/ipc'
import { t } from '../i18n'
import BaseDialog from './BaseDialog.vue'
defineProps<{ settings: Settings }>()
const emit = defineEmits<{ close: []; update: [patch: DeepPartial<Settings>] }>()
</script>
<template>
  <BaseDialog :title="t('settings')" @close="emit('close')">
    <div class="form-row">
      <label for="font-size">{{ t('fontSize') }}</label
      ><input
        id="font-size"
        type="number"
        min="10"
        max="32"
        :value="settings.editor.fontSize"
        @change="emit('update', { editor: { fontSize: Number(($event.target as HTMLInputElement).value) } })"
      />
    </div>
    <div class="form-row">
      <label for="line-wrap">{{ t('lineWrap') }}</label
      ><input
        id="line-wrap"
        type="checkbox"
        :checked="settings.editor.wrap"
        @change="emit('update', { editor: { wrap: ($event.target as HTMLInputElement).checked } })"
      />
    </div>
    <div class="form-row">
      <label for="indent-size">{{ t('indentSize') }}</label
      ><input
        id="indent-size"
        type="number"
        min="1"
        max="8"
        :value="settings.editor.indent"
        @change="emit('update', { editor: { indent: Number(($event.target as HTMLInputElement).value) } })"
      />
    </div>
    <div class="form-row">
      <label for="theme-mode">{{ t('theme') }}</label
      ><select
        id="theme-mode"
        :value="settings.ui.theme"
        @change="emit('update', { ui: { theme: ($event.target as HTMLSelectElement).value as ThemeMode } })"
      >
        <option value="system">{{ t('systemTheme') }}</option>
        <option value="light">{{ t('lightTheme') }}</option>
        <option value="dark">{{ t('darkTheme') }}</option>
      </select>
    </div>
    <div class="form-row">
      <label for="ui-language">{{ t('language') }}</label
      ><select
        id="ui-language"
        :value="settings.ui.language"
        @change="
          emit('update', { ui: { language: ($event.target as HTMLSelectElement).value as 'ru' | 'en' } })
        "
      >
        <option value="ru">Русский</option>
        <option value="en">English</option>
      </select>
    </div>
  </BaseDialog>
</template>
