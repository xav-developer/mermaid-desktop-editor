import { reactive } from 'vue'
import { useLanguage } from '../i18n'
import type { DeepPartial, ResolvedTheme, Settings, ThemeMode } from '@shared/ipc'
import { MAX_SPLIT_RATIO, MIN_SPLIT_RATIO } from '@shared/constants'
import { DEFAULT_SETTINGS, mergeSettings } from '@shared/settings'
import type { PreloadApi } from '../../../preload/index'

export interface SettingsStore {
  state: { settings: Settings; resolvedTheme: ResolvedTheme; ready: boolean }
  init: () => Promise<void>
  update: (patch: DeepPartial<Settings>) => void
  setTheme: (mode: ThemeMode) => void
  toggleTheme: () => void
  setSplitRatio: (ratio: number) => void
  flush: () => Promise<void>
  onSystemThemeChange: (callback: (theme: ResolvedTheme) => void) => () => void
}

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false
}

export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === 'light' || mode === 'dark') return mode
  return systemPrefersDark() ? 'dark' : 'light'
}

export function createSettingsStore(api: PreloadApi): SettingsStore {
  const state = reactive<{ settings: Settings; resolvedTheme: ResolvedTheme; ready: boolean }>({
    settings: structuredClone(DEFAULT_SETTINGS),
    resolvedTheme: 'light',
    ready: false
  })

  let saveTimer: ReturnType<typeof setTimeout> | null = null
  const listeners = new Set<(theme: ResolvedTheme) => void>()

  const applyDom = (): void => {
    useLanguage(state.settings.ui.language)
    if (typeof document === 'undefined') return
    document.documentElement.dataset['theme'] = state.resolvedTheme
    document.documentElement.classList.toggle('theme-dark', state.resolvedTheme === 'dark')
    document.documentElement.classList.toggle('theme-light', state.resolvedTheme === 'light')
  }

  const setResolved = (theme: ResolvedTheme): void => {
    if (state.resolvedTheme === theme) return
    state.resolvedTheme = theme
    applyDom()
    for (const listener of listeners) listener(theme)
  }

  const refresh = (): void => {
    useLanguage(state.settings.ui.language)
    setResolved(resolveTheme(state.settings.ui.theme))
  }

  /** Снимок настроек без reactive-прокси: прокси нельзя клонировать через IPC. */
  const plainSettings = (): Settings => JSON.parse(JSON.stringify(state.settings)) as Settings

  const persist = (): void => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      void api.app.updateSettings(plainSettings()).catch(() => undefined)
    }, 300)
  }

  const init = async (): Promise<void> => {
    const loaded = await api.app.getSettings()
    state.settings = loaded
    state.ready = true
    state.resolvedTheme = resolveTheme(state.settings.ui.theme)
    applyDom()
    if (typeof window !== 'undefined' && window.matchMedia) {
      const media = window.matchMedia('(prefers-color-scheme: dark)')
      media.addEventListener('change', () => {
        if (state.settings.ui.theme === 'system') refresh()
      })
    }
  }

  const update = (patch: DeepPartial<Settings>): void => {
    state.settings = mergeSettings(state.settings, patch)
    refresh()
    if (patch.ui?.language !== undefined) {
      // Runtime-язык должен предшествовать следующему dialog IPC; запись Main остаётся debounce.
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = null
      void api.app.updateSettings(plainSettings()).catch(() => undefined)
    } else persist()
  }

  const setTheme = (mode: ThemeMode): void => {
    update({ ui: { theme: mode } })
  }

  const toggleTheme = (): void => {
    setTheme(state.resolvedTheme === 'dark' ? 'light' : 'dark')
  }

  const setSplitRatio = (ratio: number): void => {
    const clamped = Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio))
    update({ ui: { splitRatio: clamped } })
  }

  const flush = async (): Promise<void> => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    await api.app.updateSettings(plainSettings()).catch(() => undefined)
  }

  const onSystemThemeChange = (callback: (theme: ResolvedTheme) => void): (() => void) => {
    listeners.add(callback)
    return () => listeners.delete(callback)
  }

  return { state, init, update, setTheme, toggleTheme, setSplitRatio, flush, onSystemThemeChange }
}

let store: SettingsStore | null = null

export function useSettingsStore(api?: PreloadApi): SettingsStore {
  if (!store) {
    if (!api) throw new Error('Settings store is not initialized')
    store = createSettingsStore(api)
  }
  return store
}
