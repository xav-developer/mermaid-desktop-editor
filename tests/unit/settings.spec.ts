import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_SETTINGS, mergeSettings, normalizeSettings } from '@shared/settings'
import { SettingsStore } from '../../src/main/services/SettingsStore'
import { Logger } from '../../src/main/services/Logger'

describe('settings model', () => {
  it('returns defaults for empty input', () => {
    const normalized = normalizeSettings(null)
    expect(normalized.ui.theme).toBe('system')
    expect(normalized.export.pngScale).toBe(2)
    expect(normalized.session.openPaths).toEqual([])
  })

  it('clamps invalid values', () => {
    const normalized = normalizeSettings({
      ui: { splitRatio: 5, previewZoom: -1, theme: 'wild' },
      export: { pngScale: 9, pngBackground: 'pink' }
    })
    expect(normalized.ui.splitRatio).toBe(0.85)
    expect(normalized.ui.previewZoom).toBe(0.1)
    expect(normalized.ui.theme).toBe('system')
    expect(normalized.export.pngScale).toBe(2)
    expect(normalized.export.pngBackground).toBe('theme')
  })

  it('merges partial patches without dropping other keys', () => {
    const base = structuredClone(DEFAULT_SETTINGS)
    const merged = mergeSettings(base, { ui: { theme: 'dark' }, export: { pngScale: 3 } })
    expect(merged.ui.theme).toBe('dark')
    expect(merged.ui.splitRatio).toBe(base.ui.splitRatio)
    expect(merged.export.pngScale).toBe(3)
    expect(merged.ui.showEditor).toBe(true)
  })
})

describe('SettingsStore', () => {
  let dir: string
  let file: string

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-settings-'))
    file = path.join(dir, 'settings.json')
  })

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('persists updates atomically', async () => {
    const logger = new Logger(path.join(dir, 'logs'))
    const store = new SettingsStore(file, logger)
    await store.load()
    await store.update({ ui: { theme: 'dark' } })
    await store.flush()
    const raw = JSON.parse(await fs.readFile(file, 'utf8'))
    expect(raw.ui.theme).toBe('dark')
    const reloaded = new SettingsStore(file, logger)
    const settings = await reloaded.load()
    expect(settings.ui.theme).toBe('dark')
  })

  it('recovers from corrupted json', async () => {
    const logger = new Logger(path.join(dir, 'logs'))
    await fs.writeFile(file, '{ not json', 'utf8')
    const store = new SettingsStore(file, logger)
    const settings = await store.load()
    expect(settings.ui.theme).toBe('system')
    const files = await fs.readdir(dir)
    expect(files.some((name) => name.startsWith('settings.json.bad-'))).toBe(true)
  })

  it('keeps recent files unique and capped', async () => {
    const logger = new Logger(path.join(dir, 'logs'))
    const store = new SettingsStore(file, logger)
    await store.load()
    for (let i = 0; i < 25; i++) await store.addRecentFile(`/tmp/${i}.mmd`)
    await store.addRecentFile('/tmp/10.mmd')
    const settings = store.get()
    expect(settings.recentFiles.length).toBe(20)
    expect(settings.recentFiles[0]).toBe('/tmp/10.mmd')
    expect(settings.recentFiles.filter((p) => p === '/tmp/10.mmd').length).toBe(1)
    await store.flush()
  })
})
