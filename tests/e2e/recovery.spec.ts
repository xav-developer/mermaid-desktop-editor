import { expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { launchApp, setContent, state } from './helpers'

test('восстанавливает несохранённый буфер после аварийного завершения', async () => {
  const first = await launchApp()
  const { page, userData } = first
  try {
    await setContent(page, 'flowchart TD\n  Восстановление-->Работает')
    await page.waitForTimeout(2600)

    const recoveryDir = path.join(userData, 'recovery')
    const entries = await fs.readdir(recoveryDir)
    expect(entries.length).toBe(1)

    first.app.process().kill('SIGKILL')
    await first.close({ keepProfile: true })

    const second = await launchApp({ userData })
    try {
      await expect(second.page.locator('.dialog')).toContainText('Восстановление', { timeout: 20_000 })
      await second.page.getByRole('button', { name: 'Восстановить' }).click()
      await second.page.waitForFunction(
        () =>
          (
            window as unknown as { __MDE_TEST__: { getState: () => { tabs: { content: string }[] } } }
          ).__MDE_TEST__
            .getState()
            .tabs.some((tab) => tab.content.includes('Восстановление-->Работает')) === true,
        undefined,
        { timeout: 20_000 }
      )
      const restored = await state(second.page)
      const tab = restored.tabs.find((item) => item.content.includes('Восстановление-->Работает'))
      expect(tab?.saveState).toBe('dirty')
    } finally {
      await second.close()
    }
  } finally {
    await fs.rm(path.join(userData, 'recovery'), { recursive: true, force: true }).catch(() => undefined)
  }
})
