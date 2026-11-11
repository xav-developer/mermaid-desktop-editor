// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { createSettingsStore } from '@renderer/stores/settingsStore'

function createFakeApi() {
  const updateSettings = vi.fn(async (settings: unknown) => settings)
  const api = {
    app: {
      getSettings: vi.fn(async () => structuredClone(DEFAULT_SETTINGS)),
      updateSettings
    }
  }
  return { api, updateSettings }
}

beforeEach(() => {
  document.documentElement.dataset['theme'] = ''
  document.documentElement.classList.remove('theme-dark', 'theme-light')
})

describe('renderer settingsStore', () => {
  it('отправляет runtime-язык синхронно до следующей пользовательской операции', async () => {
    const { api, updateSettings } = createFakeApi()
    const store = createSettingsStore(api as never)
    await store.init()
    store.update({ ui: { language: 'en' } })
    expect(updateSettings).toHaveBeenCalledOnce()
    expect(updateSettings.mock.calls[0]?.[0]).toMatchObject({ ui: { language: 'en' } })
  })
  it('применяет тему к DOM сразу после init', async () => {
    const { api } = createFakeApi()
    const store = createSettingsStore(api as never)
    await store.init()
    expect(document.documentElement.dataset['theme']).toBe('light')
    expect(document.documentElement.classList.contains('theme-light')).toBe(true)
  })

  it('переключает тему и отправляет в Main обычный объект', async () => {
    const { api, updateSettings } = createFakeApi()
    const store = createSettingsStore(api as never)
    await store.init()
    store.setTheme('dark')
    expect(store.state.resolvedTheme).toBe('dark')
    expect(document.documentElement.dataset['theme']).toBe('dark')
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(updateSettings).toHaveBeenCalled()
    const payload = updateSettings.mock.calls.at(-1)?.[0] as { ui?: { theme?: string } }
    expect(payload.ui?.theme).toBe('dark')
    // payload должен быть простым объектом (не Vue Proxy)
    expect(() => structuredClone(payload)).not.toThrow()
  })

  it('зажимает splitRatio в допустимых границах', async () => {
    const { api } = createFakeApi()
    const store = createSettingsStore(api as never)
    await store.init()
    store.setSplitRatio(0.01)
    expect(store.state.settings.ui.splitRatio).toBe(0.15)
    store.setSplitRatio(0.99)
    expect(store.state.settings.ui.splitRatio).toBe(0.85)
  })
})
