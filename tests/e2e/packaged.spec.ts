import { _electron as electron, expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import manifest from '../../package.json'
import { setContent, waitForRender } from './helpers'
import { expectLayoutLoaded } from './mermaidLayout'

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
  expect(notices.endsWith(await fs.readFile('scripts/licenses/embedded.txt', 'utf8'))).toBe(true)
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
    '=== mermaid@12.4.1 — MIT ===',
    '=== elkjs@0.12.2 — EPL-2.0 OR GPL-3.0-or-later ===',
    'GNU General Public License v3.0 or later',
    'Copyright (c) 2017 Kiel University',
    'Copyright (c) 2021 Kiel University',
    'web-worker@1.4.1',
    'Copyright 2020 Google LLC',
    'browser-pack@6.1.0',
    'umd@3.0.3',
    '@babel/helpers@7.29.7',
    'https://github.com/eclipse-elk/elk/blob/v0.12.2/NOTICE.md',
    '# Notices for Eclipse Layout Kernel',
    'Guava 33.3.0-jre',
    'MurmurHash3 was written by Austin Appleby',
    'GWT 2.13.0',
    'INCLUDES MODIFICATIONS BY RICHARD ZSCHECH AS WELL AS GOOGLE.',
    'Copyright © 1991-2018 Unicode, Inc.',
    'Copyright © 1991-2017 Unicode, Inc.',
    'EMF GWT 2.12.4',
    'Eclipse Public License - v 1.0',
    'The Apache Software License, Version 1.1',
    'This product includes software developed by the Apache Software Foundation (http://www.apache.org/).',
    '# Notices for Eclipse Xtext',
    'fastdom@1.0.12',
    'js-yaml@4.3.2',
    'langium@4.4.0',
    'path-browserify@1.0.1',
    'webpack@5.94.0',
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

    const svg = page.locator('.preview__canvas svg')
    await setContent(page, '---\nconfig:\n  layout: elk\n---\nflowchart TD\n  App --> PackedELK')
    expect(await waitForRender(page)).toBe('ok')
    await expect(svg).toContainText('PackedELK')
    await expectLayoutLoaded(app, 'elk')

    await setContent(page, 'info')
    expect(await waitForRender(page)).toBe('ok')
    await expect(svg.locator('text.version')).toHaveText(`v${manifest.dependencies.mermaid}`)

    await setContent(page, 'flowchart TD\n  App-->Packed')
    expect(await waitForRender(page)).toBe('ok')
    await expect(svg).toHaveCount(1)
    await expect(svg).toContainText('Packed')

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
