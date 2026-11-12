import { expect, test } from '@playwright/test'
import { launchApp } from './helpers'

test('запускается с изолированным renderer и строгим CSP', async () => {
  const launched = await launchApp()
  const { page } = launched
  try {
    await expect(page.locator('.status-bar')).toBeVisible()
    expect(await page.title()).toContain('Mermaid Desktop Editor')

    expect(await page.evaluate(() => typeof (window as unknown as { require?: unknown }).require)).toBe(
      'undefined'
    )
    expect(await page.evaluate(() => typeof (window as unknown as { process?: unknown }).process)).toBe(
      'undefined'
    )
    expect(
      await page.evaluate(
        () => typeof (window as unknown as { api?: { doc?: { save?: unknown } } }).api?.doc?.save
      )
    ).toBe('function')

    const csp = await page.evaluate(
      () =>
        document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? ''
    )
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("script-src 'self'")
    expect(csp).toContain("connect-src 'none'")
    expect(csp).not.toContain('unsafe-eval')

    const prefs = await launched.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().endsWith('/index.html')
      )
      const contents = win?.webContents as unknown as
        { getLastWebPreferences: () => Record<string, unknown> } | undefined
      const webPreferences = contents?.getLastWebPreferences()
      return webPreferences
        ? {
            contextIsolation: webPreferences.contextIsolation,
            nodeIntegration: webPreferences.nodeIntegration,
            sandbox: webPreferences.sandbox,
            webSecurity: webPreferences.webSecurity
          }
        : null
    })
    expect(prefs).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    })

    const fetchResult = await page.evaluate(async () => {
      try {
        await fetch('https://example.com/')
        return 'allowed'
      } catch {
        return 'blocked'
      }
    })
    expect(fetchResult).toBe('blocked')

    const resources = await page.evaluate(() =>
      performance.getEntriesByType('resource').map((entry) => entry.name)
    )
    expect(resources.filter((url) => /^https?:/i.test(url))).toEqual([])
  } finally {
    await launched.close()
  }
})
