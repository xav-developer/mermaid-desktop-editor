import { expect, test } from '@playwright/test'
import { launchApp, setContent, state, waitForRender } from './helpers'

const isMac = process.platform === 'darwin'
const mod = isMac ? 'Meta' : 'Control'
// CodeMirror по умолчанию: redo = Mod-y на Windows/Linux, Mod-Shift-z на macOS.
const redoKey = isMac ? 'Meta+Shift+z' : 'Control+y'

test('undo/redo в редакторе', async () => {
  const launched = await launchApp()
  const { page } = launched
  try {
    await setContent(page, 'flowchart TD\n  A-->B')
    await waitForRender(page)
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${mod}+End`)
    await page.keyboard.type('\n  B-->C')
    await expect.poll(async () => (await state(page)).tabs[0]?.content).toContain('B-->C')

    await page.keyboard.press(`${mod}+z`)
    await expect.poll(async () => (await state(page)).tabs[0]?.content).not.toContain('B-->C')
    await page.keyboard.press(redoKey)
    await expect.poll(async () => (await state(page)).tabs[0]?.content).toContain('B-->C')
  } finally {
    await launched.close()
  }
})

test('поиск по тексту открывает панель CodeMirror', async () => {
  const launched = await launchApp()
  const { page } = launched
  try {
    await setContent(page, 'flowchart TD\n  Alpha-->Beta\n  Beta-->Alpha')
    await waitForRender(page)
    await page.locator('.cm-content').click()
    await page.keyboard.press(`${mod}+f`)
    await expect(page.locator('.cm-search')).toBeVisible()
    await page.locator('.cm-search input[name="search"]').fill('Alpha')
    await page.locator('.cm-search input[name="search"]').press('Enter')
    await expect.poll(() => page.locator('.cm-searchMatch').count()).toBeGreaterThan(0)
    await page.keyboard.press('Escape')
    await expect(page.locator('.cm-search')).toHaveCount(0)
  } finally {
    await launched.close()
  }
})

test('тема и раскладка сохраняются между запусками', async () => {
  const first = await launchApp()
  const { page, userData } = first
  try {
    await setContent(page, 'flowchart TD\n  A-->B')
    await waitForRender(page)

    const box = await page.locator('.splitter').boundingBox()
    expect(box).not.toBeNull()
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x - 250, box.y + box.height / 2)
      await page.mouse.up()
    }

    await first.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/index.html'))
        ?.webContents.send('menu:command', { command: 'view.toggleTheme' })
    })
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')

    const ratioBefore = await page
      .locator('.pane-wrap')
      .first()
      .evaluate((element) => (element as HTMLElement).style.flexBasis)
    expect(ratioBefore).not.toBe('')

    await page.waitForTimeout(900)
    await first.close({ keepProfile: true })

    const second = await launchApp({ userData })
    try {
      await expect.poll(() => second.page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
      const ratioAfter = await second.page
        .locator('.pane-wrap')
        .first()
        .evaluate((element) => (element as HTMLElement).style.flexBasis)
      expect(ratioAfter).toBe(ratioBefore)
    } finally {
      await second.close()
    }
  } finally {
    void userData
  }
})

test('About показывает версию Mermaid', async () => {
  const launched = await launchApp()
  const { page } = launched
  try {
    await launched.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/index.html'))
        ?.webContents.send('menu:command', { command: 'help.about' })
    })
    await expect(page.locator('.dialog')).toContainText('Mermaid')
    await expect(page.locator('.dialog')).toContainText('12.2.0')
    await page.keyboard.press('Escape')
    await expect(page.locator('.dialog')).toHaveCount(0)
  } finally {
    await launched.close()
  }
})
