<script setup lang="ts">
import BaseDialog from './BaseDialog.vue'
import type { AppInfo } from '@shared/ipc'

defineProps<{ info: AppInfo | null }>()
const emit = defineEmits<{ close: [] }>()
</script>

<template>
  <BaseDialog title="О программе" @close="emit('close')">
    <p style="margin-top: 0"><strong>Mermaid Desktop Editor</strong></p>
    <p style="color: var(--fg-muted); margin-top: 0">
      Автономный редактор Mermaid-диаграмм. Работает без сети, аккаунта и установленного Node.js.
    </p>
    <table class="about-table">
      <tbody>
        <tr>
          <td>Версия приложения</td>
          <td>{{ info?.appVersion ?? '—' }}</td>
        </tr>
        <tr>
          <td>Mermaid</td>
          <td>{{ info?.mermaidVersion ?? '—' }}</td>
        </tr>
        <tr>
          <td>Electron</td>
          <td>{{ info?.electron ?? '—' }}</td>
        </tr>
        <tr>
          <td>Chromium</td>
          <td>{{ info?.chrome ?? '—' }}</td>
        </tr>
        <tr>
          <td>Node.js (встроенный)</td>
          <td>{{ info?.node ?? '—' }}</td>
        </tr>
        <tr>
          <td>Платформа</td>
          <td>{{ info?.platform ?? '—' }} / {{ info?.arch ?? '—' }}</td>
        </tr>
      </tbody>
    </table>
    <p style="color: var(--fg-muted); margin-bottom: 0">
      Лицензии сторонних компонентов: см. файл LICENSES.md в поставке.
    </p>
  </BaseDialog>
</template>
