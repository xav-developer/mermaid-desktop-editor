import { _electron as electron, expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

function packagedExecutable(): string {
  // Локальная проверка свежей сборки вне release/, без перезаписи существующих артефактов.
  if (process.env['MDE_PACKAGED_EXECUTABLE']) return process.env['MDE_PACKAGED_EXECUTABLE']
  const root = process.cwd()
  if (process.platform === 'darwin') {
    return path.join(
      root,
      'release/mac-arm64/Mermaid Desktop Editor.app/Contents/MacOS/Mermaid Desktop Editor'
    )
  }
  if (process.platform === 'win32') {
    return path.join(root, 'release/win-unpacked/Mermaid Desktop Editor.exe')
  }
  return path.join(root, 'release/linux-unpacked/mermaid-desktop-editor')
}

async function checkThirdPartyLicenses(resourcesPath: string): Promise<void> {
  const resource = (file: string) => fs.readFile(path.join(resourcesPath, file), 'utf8')
  expect(await resource('LICENSES.md')).toBe(await fs.readFile('LICENSES.md', 'utf8'))
  const notices = await resource('THIRD-PARTY.txt')
  expect(notices).toBe(await fs.readFile('out/THIRD-PARTY.txt', 'utf8'))
  for (const file of [
    'mermaid/LICENSE',
    '@codemirror/view/LICENSE',
    'readdirp/LICENSE',
    'd3-sankey/node_modules/d3-array/LICENSE',
    'dompurify/LICENSE',
    'dompurify/LICENSE-MPL',
    'es-toolkit/NOTICE',
    'elkjs/LICENSE.md'
  ]) {
    expect(notices.includes(await fs.readFile(path.join('node_modules', file), 'utf8')), file).toBe(true)
  }
  for (const marker of [
    'elkjs@0.9.3 — EPL-2.0',
    'Copyright (c) 2017 Kiel University',
    'Copyright (c) 2021 Kiel University',
    'Copyright 2020 Google LLC',
    'Notices for Eclipse Layout Kernel',
    'fastdom@1.0.12',
    'langium@4.4.0',
    'Copyright Joyent, Inc.'
  ]) {
    expect(notices.includes(marker), marker).toBe(true)
  }
  expect(await resource('LICENSE.electron.txt')).toBe(
    await fs.readFile('node_modules/electron/LICENSE', 'utf8')
  )
  const credits = await resource('LICENSES.chromium.html')
  for (const marker of [
    'The Chromium Project',
    'The Chromium Authors',
    'Copyright Node.js contributors.',
    'Copyright Joyent, Inc.'
  ]) {
    expect(credits.includes(marker), marker).toBe(true)
  }
}

test('упакованная сборка загружает app:// и рендерит диаграмму', async () => {
  const executablePath = packagedExecutable()
  const exists = await fs
    .access(executablePath)
    .then(() => true)
    .catch(() => false)
  test.skip(
    !exists && !['1', 'true'].includes((process.env['MDE_PACKAGED_REQUIRED'] ?? '').toLowerCase()),
    'Нет упакованной сборки: выполните npm run dist:dir'
  )
  expect(exists, `Нет упакованной сборки: ${executablePath}`).toBe(true)

  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-packaged-'))
  const app = await electron.launch({
    executablePath,
    args: [],
    env: {
      ...process.env,
      MDE_USER_DATA: userData,
      MDE_E2E: '1',
      MDE_E2E_NO_SANDBOX: '1',
      MDE_E2E_CONFIRM: 'discard'
    }
  })
  try {
    const page = await app.firstWindow()
    await page.waitForSelector('.app', { timeout: 30_000 })
    await page.waitForFunction(() => Boolean((window as unknown as { __MDE_TEST__?: unknown }).__MDE_TEST__))

    expect(await app.evaluate(({ app: electronApp }) => electronApp.isPackaged)).toBe(true)
    const resourcesPath = await app.evaluate(() => process.resourcesPath)
    expect
      .soft(await fs.readFile(path.join(resourcesPath, 'LICENSE'), 'utf8').catch(() => null))
      .toBe(await fs.readFile('LICENSE', 'utf8'))
    await checkThirdPartyLicenses(resourcesPath)
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().startsWith('app://bundle/'))
        ?.webContents.send('menu:command', { command: 'help.about' })
    })
    const licenseText = page.locator('.about-license__text')
    await expect(licenseText).toBeVisible()
    expect((await licenseText.textContent())?.replace(/\r\n/g, '\n')).toBe(
      (await fs.readFile('LICENSE', 'utf8')).replace(/\r\n/g, '\n')
    )
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const url = page.url()
    expect(url.startsWith('app://bundle/')).toBe(true)

    await page.evaluate(() =>
      (
        window as unknown as {
          __MDE_TEST__: {
            setContent: (id: string, text: string) => void
            getActiveId: () => string
            waitForRender: () => Promise<string>
          }
        }
      ).__MDE_TEST__.setContent(
        (window as unknown as { __MDE_TEST__: { getActiveId: () => string } }).__MDE_TEST__.getActiveId(),
        'flowchart TD\n  App-->Packed'
      )
    )
    const outcome = await page.evaluate(() =>
      (
        window as unknown as { __MDE_TEST__: { waitForRender: () => Promise<string> } }
      ).__MDE_TEST__.waitForRender()
    )
    expect(outcome).toBe('ok')
    await expect(page.locator('.preview__canvas svg')).toHaveCount(1)

    const csp = await page.evaluate(
      () =>
        document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? ''
    )
    expect(csp).toContain("connect-src 'none'")
  } finally {
    await Promise.race([
      app.close().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 10_000))
    ])
    try {
      app.process().kill('SIGKILL')
    } catch {
      /* уже завершён */
    }
    await fs.rm(userData, { recursive: true, force: true }).catch(() => undefined)
  }
})
