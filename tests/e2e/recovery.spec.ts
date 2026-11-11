import { expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { crashApp, launchApp, setContent, state } from './helpers'

test('восстанавливает несохранённый буфер после аварийного завершения', async () => {
  const first = await launchApp()
  const { page, userData } = first
  try {
    await setContent(page, 'flowchart TD\n  Восстановление-->Работает')
    await page.waitForTimeout(2600)

    const recoveryDir = path.join(userData, 'recovery')
    const entries = await fs.readdir(recoveryDir)
    expect(entries.length).toBe(1)
    const recoveryFile = path.join(recoveryDir, entries[0] as string)
    expect(await fs.readFile(recoveryFile, 'utf8')).toContain('Восстановление-->Работает')

    await crashApp(first)
    // Файл recovery должен пережить аварийное завершение.
    expect(await fs.readFile(recoveryFile, 'utf8')).toContain('Восстановление-->Работает')
    await fs.rm(first.workDir, { recursive: true, force: true }).catch(() => undefined)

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
      await expect(second.page.locator('.dialog')).toHaveCount(0)
      await crashApp(second)
      const third = await launchApp({ userData })
      try {
        await expect(third.page.locator('.dialog')).toContainText('Восстановление')
        await third.page.getByRole('button', { name: 'Восстановить' }).click()
        await expect
          .poll(async () =>
            (await state(third.page)).tabs.some((item) => item.content.includes('Восстановление-->Работает'))
          )
          .toBe(true)
      } finally {
        await third.close()
      }
    } finally {
      await second.close()
    }
  } finally {
    await fs.rm(userData, { recursive: true, force: true }).catch(() => undefined)
  }
})
