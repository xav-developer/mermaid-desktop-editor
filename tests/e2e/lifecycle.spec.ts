import { expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { launchApp, setContent, state, waitForRender } from './helpers'

async function waitForFile(dir: string, extension: string, timeoutMs = 15_000): Promise<string> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const files = await fs.readdir(dir)
    const found = files.find((name) => name.endsWith(extension))
    if (found) return path.join(dir, found)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`No ${extension} file`)
}

test('меню: новая вкладка и переключение темы', async () => {
  const launched = await launchApp()
  const { page } = launched
  try {
    await launched.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/index.html'))
        ?.webContents.send('menu:command', { command: 'file.new' })
    })
    await expect(page.locator('.tab')).toHaveCount(2)

    await launched.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/index.html'))
        ?.webContents.send('menu:command', { command: 'view.toggleTheme' })
    })
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
  } finally {
    await launched.close()
  }
})

test('закрытие с несохранёнными изменениями сохраняет после подтверждения', async () => {
  const launched = await launchApp({ env: { MDE_E2E_CONFIRM: 'save' } })
  const { page, workDir } = launched
  try {
    const sample = 'flowchart TD\n  Сохранить-->ПриЗакрытии'
    await setContent(page, sample)
    await waitForRender(page)

    await launched.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/index.html'))
        ?.close()
    })
    const filePath = await waitForFile(workDir, '.mmd')
    expect(await fs.readFile(filePath, 'utf8')).toBe(sample)
  } finally {
    await launched.close()
  }
})

test('отмена закрытия оставляет окно и документ', async () => {
  const launched = await launchApp({ env: { MDE_E2E_CONFIRM: 'cancel' } })
  const { page } = launched
  try {
    await setContent(page, 'flowchart TD\n  Остаться-->Здесь')
    await waitForRender(page)

    await launched.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/index.html'))
        ?.close()
    })
    await page.waitForTimeout(1000)
    const current = await state(page)
    expect(current.tabs).toHaveLength(1)
    expect(current.tabs[0]?.saveState).toBe('dirty')
  } finally {
    // app.exit(0) убивает процесс, но не закрывает соединение Playwright: без close()
    // на Windows остаётся сокет инспектора и воркер не завершается.
    await launched.app.evaluate(({ app }) => app.exit(0)).catch(() => undefined)
    await launched.close()
  }
})

test('Save As создаёт новый файл и перепривязывает документ', async () => {
  const launched = await launchApp()
  const { page, workDir } = launched
  try {
    await setContent(page, 'sequenceDiagram\n  A->>B: Без файла')
    await waitForRender(page)
    const saved = await page.evaluate(() => {
      const test = (window as unknown as { __MDE_TEST__: { saveAs: () => Promise<boolean> } }).__MDE_TEST__
      return test.saveAs()
    })
    expect(saved).toBe(true)
    const files = await fs.readdir(workDir)
    expect(files.some((name) => name.endsWith('.mmd'))).toBe(true)
    const current = await state(page)
    expect(current.tabs[0]?.path).toBeTruthy()
  } finally {
    await launched.close()
  }
})
