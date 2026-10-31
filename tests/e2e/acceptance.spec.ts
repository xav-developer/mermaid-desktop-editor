import { expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { activeTab, launchApp, setContent, state, waitForRender } from './helpers'

const SAMPLE = ['flowchart TD', '  A[Start] --> B{OK?}', '  B -->|yes| C[Done]', '  B -->|no| A'].join('\n')

test('создание, предпросмотр, сохранение и восстановление сессии', async () => {
  const launched = await launchApp()
  const { page, workDir, userData } = launched
  try {
    await setContent(page, SAMPLE)
    expect(await waitForRender(page)).toBe('ok')

    const tab = await activeTab(page)
    expect(tab.render.diagramType).toBe('flowchart-v2')
    expect(tab.render.svgLength).toBeGreaterThan(100)
    await expect(page.locator('.preview__canvas svg')).toHaveCount(1)
    await expect(page.locator('.preview__canvas svg')).toHaveAttribute('viewBox', /.+/)

    const saved = await page.evaluate(() =>
      (window as unknown as { __MDE_TEST__: { save: () => Promise<boolean> } }).__MDE_TEST__.save()
    )
    expect(saved).toBe(true)

    const files = await fs.readdir(workDir)
    const mmd = files.find((name) => name.endsWith('.mmd'))
    expect(mmd).toBeTruthy()
    const filePath = path.join(workDir, mmd as string)
    expect(await fs.readFile(filePath, 'utf8')).toBe(SAMPLE)

    await page.waitForTimeout(900)
    await launched.close({ keepProfile: true, keepFiles: true })

    const second = await launchApp({ userData })
    try {
      await expect(second.page.locator('.tab')).toHaveCount(1, { timeout: 20_000 })
      await second.page.waitForFunction(
        () =>
          (
            window as unknown as { __MDE_TEST__: { getState: () => { tabs: { content: string }[] } } }
          ).__MDE_TEST__
            .getState()
            .tabs[0]?.content.includes('A[Start]') === true
      )
      const restored = await state(second.page)
      expect(restored.tabs).toHaveLength(1)
      expect(restored.tabs[0]?.path).toBe(filePath)
    } finally {
      await second.close()
    }
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
})

test('ошибка синтаксиса не теряет текст и восстанавливается после исправления', async () => {
  const launched = await launchApp()
  const { page } = launched
  try {
    const broken = 'flowchart TD\n  A --> ]]]'
    await setContent(page, broken)
    expect(await waitForRender(page)).toBe('error')

    const failed = await activeTab(page)
    expect(failed.content).toBe(broken)
    await expect(page.locator('.error-panel')).toBeVisible()
    await expect(page.locator('.preview__placeholder')).toContainText('Ошибка')

    await setContent(page, SAMPLE)
    expect(await waitForRender(page)).toBe('ok')
    await expect(page.locator('.error-panel')).toHaveCount(0)
    await expect(page.locator('.preview__canvas svg')).toHaveCount(1)
  } finally {
    await launched.close()
  }
})

test('быстрые правки приводят только к актуальному результату', async () => {
  const launched = await launchApp()
  const { page } = launched
  try {
    const invalid = 'flowchart TD\n  A --> ]]]'
    const intermediate = 'sequenceDiagram\n  A->>B: hi'
    await setContent(page, invalid)
    await setContent(page, intermediate)
    await setContent(page, SAMPLE)
    expect(await waitForRender(page)).toBe('ok')
    const tab = await activeTab(page)
    expect(tab.render.diagramType).toBe('flowchart-v2')
    await page.waitForTimeout(600)
    const after = await activeTab(page)
    expect(after.render.diagramType).toBe('flowchart-v2')
    expect(after.render.kind).toBe('ok')
  } finally {
    await launched.close()
  }
})

test('вкладки: создание, переключение, закрытие', async () => {
  const launched = await launchApp()
  const { page } = launched
  try {
    await setContent(page, SAMPLE)
    await waitForRender(page)
    await page.locator('.tabs__new').click()
    await expect(page.locator('.tab')).toHaveCount(2)
    expect((await state(page)).tabs).toHaveLength(2)

    const firstId = (await state(page)).tabs[0]?.docId as string
    await page.locator('.tab').first().click()
    expect((await state(page)).activeId).toBe(firstId)

    await page.locator('.tab').nth(1).locator('.tab__close').click()
    await expect(page.locator('.tab')).toHaveCount(1)
  } finally {
    await launched.close()
  }
})
