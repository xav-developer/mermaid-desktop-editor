import { expect, it } from 'vitest'
import { DEFAULT_SETTINGS, mergeSettings, normalizeSettings } from '@shared/settings'
import { validateSettingsPatch } from '@shared/validators'

it('legacy defaults hidden/no root; ширина нормализуется', () => {
  expect(normalizeSettings({}).explorer).toEqual({ rootPaths: [], visible: false, width: 240 })
  expect(normalizeSettings({ explorer: { width: NaN } }).explorer.width).toBe(240)
  expect(normalizeSettings({ explorer: { width: -1 } }).explorer.width).toBe(140)
  expect(normalizeSettings({ explorer: { width: 9999 } }).explorer.width).toBe(480)
})

it('generic settings snapshot не принимает explorer/session/recent; narrow merge не теряет session', () => {
  const current = mergeSettings(DEFAULT_SETTINGS, {
    explorer: { rootPaths: ['/root'], visible: true },
    session: { openPaths: ['/outside.mmd'], activePath: '/outside.mmd' }
  })
  const stale = validateSettingsPatch({ ...DEFAULT_SETTINGS, explorer: { rootPaths: ['/stale'] } })
  expect(stale.ok).toBe(true)
  if (!stale.ok) throw new Error('Invalid fixture')
  expect(stale.value).not.toHaveProperty('explorer')
  expect(stale.value).not.toHaveProperty('session')
  expect(stale.value).not.toHaveProperty('recentFiles')
  const updated = mergeSettings(mergeSettings(current, stale.value), { explorer: { width: 180 } })
  expect(updated.explorer).toEqual({ rootPaths: ['/root'], visible: true, width: 180 })
  expect(updated.session).toEqual(current.session)
})
