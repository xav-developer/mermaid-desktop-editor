<script setup lang="ts">
import BaseDialog from './BaseDialog.vue'

defineProps<{ fileName: string }>()
const emit = defineEmits<{
  choose: [action: 'reload' | 'keep' | 'openCopy']
  close: []
}>()
</script>

<template>
  <BaseDialog title="Файл изменён на диске" @close="emit('close')">
    <p style="margin-top: 0">
      Файл <strong>{{ fileName }}</strong> был изменён внешней программой, а в редакторе есть несохранённые
      правки.
    </p>
    <p style="color: var(--fg-muted)">
      Выберите, что сделать. Ни один вариант не удаляет локальный текст без вашего подтверждения.
    </p>
    <div class="conflict__actions">
      <button class="conflict__action" type="button" @click="emit('choose', 'openCopy')">
        <strong>Открыть дисковую копию в новой вкладке</strong>
        <span
          >Безопасный вариант: локальные правки останутся, версия с диска откроется рядом для сравнения.</span
        >
      </button>
      <button class="conflict__action" type="button" @click="emit('choose', 'keep')">
        <strong>Оставить мою версию</strong>
        <span>При следующем сохранении файл на диске будет перезаписан вашей версией.</span>
      </button>
      <button class="conflict__action" type="button" @click="emit('choose', 'reload')">
        <strong>Перезагрузить с диска</strong>
        <span>Локальные несохранённые правки будут потеряны (перед этим создаётся резервная копия).</span>
      </button>
    </div>
  </BaseDialog>
</template>
