import { expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { activeTab, launchApp, setContent, state, waitForRender } from './helpers'

const SAMPLE = 'flowchart TD\n  A[Start] --> B[Готово]'
const EDITED = 'flowchart TD\n  A[Start] --> B[Локальная правка]'
const DISK = 'flowchart TD\n  A[Start] --> B[Версия с диска]'

async function saveAndFindFile(page: import('playwright').Page, workDir: string): Promise<string> {
  const saved = await page.evaluate(() =>
    (window as unknown as { __MDE_TEST__: { save: () => Promise<boolean> } }).__MDE_TEST__.save()
  )
  expect(saved).toBe(true)
  const files = (await fs.readdir(workDir)).filter((name) => name.endsWith('.mmd'))
  expect(files.length).toBeGreaterThan(0)
  return path.join(workDir, files[files.length - 1] as string)
}

async function triggerConflict(
  page: import('playwright').Page,
  filePath: string,
  local: string,
  disk: string
): Promise<void> {
  await setContent(page, local)
  await fs.writeFile(filePath, disk, 'utf8')
  await expect(page.locator('.dialog')).toContainText('Файл изменён на диске', { timeout: 20_000 })
}

test('при ошибке сохраняется последний успешный предпросмотр', async () => {
  const launched = await launchApp()
  const { page } = launched
  try {
    await setContent(page, SAMPLE)
    expect(await waitForRender(page)).toBe('ok')
    await expect(page.locator('.preview__canvas svg')).toHaveCount(1)

    await setContent(page, 'flowchart TD\n  A --> ]]]')
    expect(await waitForRender(page)).toBe('error')
    await expect(page.locator('.preview__canvas svg')).toHaveCount(1)
    await expect(page.locator('.preview__stale-badge')).toBeVisible()
    await expect(page.locator('.error-panel')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Экспорт…' })).toBeDisabled()
  } finally {
    await launched.close()
  }
})

test('масштаб, панорамирование и вписывание', async () => {
  const launched = await launchApp()
  const { page } = launched
  try {
    await setContent(page, SAMPLE)
    await waitForRender(page)
    const label = page.locator('.zoom-label').first()
    const before = Number((await label.textContent())?.replace('%', '') ?? '0')
    await page.getByRole('button', { name: 'Увеличить' }).click()
    const after = Number((await label.textContent())?.replace('%', '') ?? '0')
    expect(after).toBeGreaterThan(before)

    await page.getByRole('button', { name: '100%' }).click()
    await expect(label).toHaveText('100%')

    const box = await page.locator('.preview__viewport').boundingBox()
    expect(box).not.toBeNull()
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60)
      await page.mouse.up()
    }
    const transform = await page
      .locator('.preview__canvas')
      .evaluate((element) => (element as HTMLElement).style.transform)
    expect(transform).toContain('translate')

    await page.getByRole('button', { name: 'Показать целиком' }).click()
    await expect(page.locator('.preview__canvas svg')).toHaveCount(1)
  } finally {
    await launched.close()
  }
})

test('конфликт: перезагрузка с диска применяет версию файла', async () => {
  const launched = await launchApp()
  const { page, workDir } = launched
  try {
    await setContent(page, SAMPLE)
    await waitForRender(page)
    const filePath = await saveAndFindFile(page, workDir)
    await triggerConflict(page, filePath, EDITED, DISK)

    await page.getByRole('button', { name: /Перезагрузить с диска/ }).click()
    await page.waitForFunction(
      (disk) =>
        (
          window as unknown as { __MDE_TEST__: { getState: () => { tabs: { content: string }[] } } }
        ).__MDE_TEST__.getState().tabs[0]?.content === disk,
      DISK,
      { timeout: 20_000 }
    )
    const tab = await activeTab(page)
    expect(tab.saveState).toBe('clean')
    expect(tab.diskState).toBe('ok')
  } finally {
    await launched.close()
  }
})

test('конфликт: «оставить мою версию» перезаписывает файл при сохранении', async () => {
  const launched = await launchApp()
  const { page, workDir } = launched
  try {
    await setContent(page, SAMPLE)
    await waitForRender(page)
    const filePath = await saveAndFindFile(page, workDir)
    await triggerConflict(page, filePath, EDITED, DISK)

    await page.getByRole('button', { name: /Оставить мою версию/ }).click()
    const saved = await page.evaluate(() =>
      (window as unknown as { __MDE_TEST__: { save: () => Promise<boolean> } }).__MDE_TEST__.save()
    )
    expect(saved).toBe(true)
    expect(await fs.readFile(filePath, 'utf8')).toBe(EDITED)
    expect((await activeTab(page)).saveState).toBe('clean')
  } finally {
    await launched.close()
  }
})

test('read-only файл: сохранение отклоняется, буфер и файл сохраняются', async () => {
  const launched = await launchApp()
  const { page, workDir } = launched
  try {
    await setContent(page, SAMPLE)
    await waitForRender(page)
    const filePath = await saveAndFindFile(page, workDir)
    await fs.chmod(filePath, 0o444)

    await setContent(page, EDITED)
    const saved = await page.evaluate(() =>
      (window as unknown as { __MDE_TEST__: { save: () => Promise<boolean> } }).__MDE_TEST__.save()
    )
    expect(saved).toBe(false)
    const tab = await activeTab(page)
    expect(tab.content).toBe(EDITED)
    expect(tab.saveState).toBe('error')
    expect(await fs.readFile(filePath, 'utf8')).toBe(SAMPLE)
    await fs.chmod(filePath, 0o644)
  } finally {
    await launched.close()
  }
})

test('слишком большой файл не открывается и не создаёт вкладку', async () => {
  const launched = await launchApp()
  const { page, workDir } = launched
  try {
    const bigPath = path.join(workDir, 'big.mmd')
    await fs.writeFile(bigPath, 'flowchart TD\n' + '  A --> B\n'.repeat(1_200_000), 'utf8')
    const before = (await state(page)).tabs.length
    const result = await page.evaluate(
      (target) =>
        (
          window as unknown as {
            api: { doc: { openPath: (request: { path: string; silent: boolean }) => Promise<unknown> } }
          }
        ).api.doc.openPath({ path: target, silent: true }),
      bigPath
    )
    expect(result).toBeNull()
    expect((await state(page)).tabs).toHaveLength(before)
  } finally {
    await launched.close()
  }
})

test('отмена Save As оставляет документ без файла и грязным', async () => {
  const launched = await launchApp({ env: { MDE_E2E_CANCEL_SAVE: '1' } })
  const { page } = launched
  try {
    await setContent(page, SAMPLE)
    await waitForRender(page)
    const saved = await page.evaluate(() =>
      (window as unknown as { __MDE_TEST__: { saveAs: () => Promise<boolean> } }).__MDE_TEST__.saveAs()
    )
    expect(saved).toBe(false)
    const tab = await activeTab(page)
    expect(tab.path).toBeNull()
    expect(tab.saveState).toBe('dirty')
    expect(tab.content).toBe(SAMPLE)
  } finally {
    await launched.close()
  }
})

test('пропавший файл сессии не открывается и даёт уведомление', async () => {
  const first = await launchApp()
  const { page, workDir, userData } = first
  try {
    await setContent(page, SAMPLE)
    await waitForRender(page)
    const filePath = await saveAndFindFile(page, workDir)
    await page.waitForTimeout(1000)
    await first.close({ keepProfile: true, keepFiles: true })
    await fs.rm(filePath)

    const second = await launchApp({ userData })
    try {
      await expect(second.page.locator('.toast')).toContainText('Не удалось открыть файл из прошлой сессии', {
        timeout: 20_000
      })
      const restored = await state(second.page)
      expect(restored.tabs.every((tab) => tab.path !== filePath)).toBe(true)
    } finally {
      await second.close()
    }
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
})

test('сессия восстанавливает несколько вкладок и активную', async () => {
  const first = await launchApp()
  const { page, workDir, userData } = first
  try {
    await setContent(page, SAMPLE)
    await waitForRender(page)
    const firstFile = await saveAndFindFile(page, workDir)

    await page.locator('.tabs__new').click()
    await setContent(page, 'sequenceDiagram\n  A->>B: Вторая')
    await waitForRender(page)
    const secondFile = await (async () => {
      const saved = await page.evaluate(() =>
        (window as unknown as { __MDE_TEST__: { save: () => Promise<boolean> } }).__MDE_TEST__.save()
      )
      expect(saved).toBe(true)
      const files = (await fs.readdir(workDir)).filter((name) => name.endsWith('.mmd'))
      return path.join(workDir, files[files.length - 1] as string)
    })()
    expect(secondFile).not.toBe(firstFile)

    await page.waitForTimeout(1200)
    await first.close({ keepProfile: true, keepFiles: true })

    const second = await launchApp({ userData })
    try {
      await expect(second.page.locator('.tab')).toHaveCount(2, { timeout: 20_000 })
      const restored = await state(second.page)
      expect(restored.tabs.map((tab) => tab.path).sort()).toEqual([firstFile, secondFile].sort())
      expect(restored.tabs.find((tab) => tab.docId === restored.activeId)?.path).toBe(secondFile)
    } finally {
      await second.close()
    }
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
})
