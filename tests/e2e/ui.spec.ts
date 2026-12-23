import { expect, test, type Locator, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { launchApp, quitApp, setContent, state, waitForRender } from './helpers'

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
    await quitApp(first)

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
    await first.close()
  }
})

async function checkLicenseScroll(page: Page, text: Locator, theme: string): Promise<void> {
  const probe = await text.evaluateHandle((el) => {
    const position = () => ({
      focused: document.activeElement === el,
      activeElement: document.activeElement?.className,
      documentFocused: document.hasFocus(),
      top: el.scrollTop,
      client: el.clientHeight,
      scroll: el.scrollHeight
    })
    const end: ReturnType<typeof position>[] = []
    el.addEventListener(
      'keydown',
      (event) => {
        if (event instanceof KeyboardEvent && event.key === 'End' && event.target === el) end.push(position())
      },
      { capture: true }
    )
    return () => ({ ...position(), end })
  })
  const read = () => probe.evaluate((snapshot) => snapshot())
  const beforeTab = await read()
  let beforeEnd: Awaited<ReturnType<typeof read>> | undefined
  try {
    await page.keyboard.press('Tab')
    await expect(text).toBeFocused()
    await expect(text).toBeInViewport()
    beforeEnd = await read()
    expect(beforeEnd.client).toBeLessThanOrEqual(200)
    expect(beforeEnd.scroll).toBeGreaterThan(beforeEnd.client)
    expect(beforeEnd.top).toBe(0)
    await page.keyboard.press('End')
    expect((await read()).end).toMatchObject([{ focused: true, top: 0 }])
    await expect.poll(async () => (await read()).top).toBeGreaterThan(0)
    await expect
      .poll(async () => {
        const { scroll, client, top } = await read()
        return Math.abs(scroll - client - top)
      })
      .toBeLessThanOrEqual(1)
    await expect(text).toBeFocused()
    await page.keyboard.press('Home')
    await expect.poll(async () => (await read()).top).toBe(0)
    // Синтетическое событие не прокручивает область средствами Chromium.
    const handled = await text.evaluate((el) => {
      const end = (shiftKey: boolean) =>
        el.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true, shiftKey })
        )
      const modified = end(true)
      const initial = el.scrollTop
      const plain = end(false)
      return { modified, initial, plain, remaining: el.scrollHeight - el.clientHeight - el.scrollTop }
    })
    expect(handled).toMatchObject({ modified: true, initial: 0, plain: false })
    expect(Math.abs(handled.remaining)).toBeLessThanOrEqual(1)
    await expect(text).toBeFocused()
  } finally {
    await test.info().attach(`about-scroll-${theme}`, {
      body: JSON.stringify({ beforeTab, beforeEnd, after: await read() }, null, 2),
      contentType: 'application/json'
    })
    await probe.dispose()
  }
}

test('About показывает сведения и полную лицензию с доступной клавиатуре прокруткой', async () => {
  const launched = await launchApp()
  const { page } = launched
  try {
    const license = (await fs.readFile('LICENSE', 'utf8')).replace(/\r\n/g, '\n')
    const info = await page.evaluate(() => window.api.app.getInfo())
    await page.setViewportSize({ width: 720, height: 400 })
    for (const [language, heading, theme] of [
      ['ru', 'Лицензия приложения', 'light'],
      ['en', 'Application license', 'dark']
    ] as const) {
      if ((await page.locator('html').getAttribute('data-theme')) !== theme) {
        await launched.app.evaluate(({ BrowserWindow }) => {
          BrowserWindow.getAllWindows()
            .find((win) => win.webContents.getURL().endsWith('/index.html'))
            ?.webContents.send('menu:command', { command: 'view.toggleTheme' })
        })
      }
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await launched.app.evaluate(({ BrowserWindow }, language) => {
        BrowserWindow.getAllWindows()
          .find((win) => win.webContents.getURL().endsWith('/index.html'))
          ?.webContents.send('menu:command', { command: 'view.language', payload: language })
      }, language)
      await expect(page.locator('html')).toHaveAttribute('lang', language)
      await page.locator('.cm-content').focus()
      await launched.app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()
          .find((win) => win.webContents.getURL().endsWith('/index.html'))
          ?.webContents.send('menu:command', { command: 'help.about' })
      })
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('heading', { name: heading })).toBeVisible()
      for (const version of [info.appVersion, info.mermaidVersion, info.electron, info.chrome, info.node]) {
        await expect(dialog).toContainText(version)
      }
      await expect(dialog).toContainText('LICENSES.md')
      const text = dialog.getByRole('region', { name: heading })
      expect((await text.textContent())?.replace(/\r\n/g, '\n')).toBe(license)
      await expect(dialog.getByRole('button')).toBeFocused()
      // Выделение всего текста меняет DOM Selection и может влиять на обработку End.
      await checkLicenseScroll(page, text, theme)
      expect(
        await text.evaluate((el) => {
          const range = document.createRange()
          range.selectNodeContents(el)
          const selection = window.getSelection()
          selection?.removeAllRanges()
          selection?.addRange(range)
          return selection?.toString()
        })
      ).toBe(license.replace(/\n$/, ''))
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(page.locator('.cm-content')).toBeFocused()
    }
  } finally {
    await launched.close()
  }
})
