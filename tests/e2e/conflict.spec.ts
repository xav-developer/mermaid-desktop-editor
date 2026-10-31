import { expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { activeTab, launchApp, setContent, state, waitForRender } from './helpers'

const SAMPLE = 'flowchart TD\n  A --> B'

async function saveAndFindFile(page: import('playwright').Page, workDir: string): Promise<string> {
  const saved = await page.evaluate(() =>
    (window as unknown as { __MDE_TEST__: { save: () => Promise<boolean> } }).__MDE_TEST__.save()
  )
  expect(saved).toBe(true)
  const files = await fs.readdir(workDir)
  const mmd = files.find((name) => name.endsWith('.mmd'))
  expect(mmd).toBeTruthy()
  return path.join(workDir, mmd as string)
}

test('чистый буфер обновляется с диска, грязный — показывает конфликт', async () => {
  const launched = await launchApp()
  const { page, workDir } = launched
  try {
    await setContent(page, SAMPLE)
    await waitForRender(page)
    const filePath = await saveAndFindFile(page, workDir)

    await fs.writeFile(filePath, 'flowchart LR\n  X-->Y', 'utf8')
    await page.waitForFunction(
      () =>
        (
          window as unknown as { __MDE_TEST__: { getState: () => { tabs: { content: string }[] } } }
        ).__MDE_TEST__
          .getState()
          .tabs[0]?.content.includes('X-->Y') === true,
      undefined,
      { timeout: 20_000 }
    )
    expect(await waitForRender(page)).toBe('ok')

    await setContent(page, 'flowchart TD\n  Local-->Edit')
    await fs.writeFile(filePath, 'flowchart TD\n  Disk-->Version', 'utf8')

    await expect(page.locator('.dialog')).toContainText('Файл изменён на диске', { timeout: 20_000 })
    await page.getByRole('button', { name: /Открыть дисковую копию/ }).click()

    const current = await state(page)
    expect(current.tabs).toHaveLength(2)
    expect(current.tabs.some((tab) => tab.content.includes('Local-->Edit'))).toBe(true)
    expect(current.tabs.some((tab) => tab.content.includes('Disk-->Version'))).toBe(true)
  } finally {
    await launched.close()
  }
})

test('удаление файла не теряет текст и позволяет сохранить заново', async () => {
  const launched = await launchApp()
  const { page, workDir } = launched
  try {
    await setContent(page, SAMPLE)
    await waitForRender(page)
    const filePath = await saveAndFindFile(page, workDir)

    await fs.rm(filePath)
    await expect(page.locator('.status-bar')).toContainText('Файл удалён', { timeout: 20_000 })

    const tab = await activeTab(page)
    expect(tab.content).toBe(SAMPLE)
    await setContent(page, SAMPLE + '\n  B --> C')
    const saved = await page.evaluate(() =>
      (window as unknown as { __MDE_TEST__: { save: () => Promise<boolean> } }).__MDE_TEST__.save()
    )
    expect(saved).toBe(true)
    expect((await fs.readFile(filePath, 'utf8')).includes('B --> C')).toBe(true)
  } finally {
    await launched.close()
  }
})
