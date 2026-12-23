<script setup lang="ts">
import rawLicense from '../../../../LICENSE?raw'
import { t } from '../i18n'
import BaseDialog from './BaseDialog.vue'
import type { AppInfo } from '@shared/ipc'

// В Windows checkout файл приходит с CRLF; нормализуем один раз, чтобы textContent,
// Selection.toString() и копирование всегда отдавали LF.
const license = rawLicense.replace(/\r\n/g, '\n')

defineProps<{ info: AppInfo | null }>()
const emit = defineEmits<{ close: [] }>()

function scrollLicense(event: KeyboardEvent): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key !== 'Home' && event.key !== 'End') return
  // В Chromium на macOS End иногда оставляет сфокусированную область на месте.
  const text = event.currentTarget as HTMLElement
  event.preventDefault()
  text.scrollTop = event.key === 'Home' ? 0 : text.scrollHeight
}
</script>

<template>
  <BaseDialog :title="t('about')" @close="emit('close')">
    <p style="margin-top: 0"><strong>Mermaid Desktop Editor</strong></p>
    <p style="color: var(--fg-muted); margin-top: 0">
      {{ t('aboutIntro') }}
    </p>
    <table class="about-table">
      <tbody>
        <tr>
          <td>{{ t('appVersion') }}</td>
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
          <td>{{ t('embeddedNode') }}</td>
          <td>{{ info?.node ?? '—' }}</td>
        </tr>
        <tr>
          <td>{{ t('platform') }}</td>
          <td>{{ info?.platform ?? '—' }} / {{ info?.arch ?? '—' }}</td>
        </tr>
      </tbody>
    </table>
    <h3 id="about-license-title" class="about-license__title">{{ t('applicationLicense') }}</h3>
    <pre
      class="about-license__text"
      tabindex="0"
      role="region"
      aria-labelledby="about-license-title"
      @keydown="scrollLicense"
      >{{ license }}</pre>
    <p style="color: var(--fg-muted); margin-bottom: 0">
      {{ t('licenses') }}
    </p>
  </BaseDialog>
</template>
