import { ref } from 'vue'
import { t as translate, setLanguage, type Language, type MessageKey } from '@shared/i18n'

export const language = ref<Language>('ru')
export function useLanguage(value: Language): void {
  language.value = value
  setLanguage(value)
  document.documentElement.lang = value
}
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  return translate(key, params, language.value)
}
