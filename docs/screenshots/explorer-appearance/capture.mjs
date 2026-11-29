// Реальный Electron UI; запуск из корня проекта после npm run build.
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { expect } from '@playwright/test'
import { launchApp, waitForRender, activeTab } from '../../../tests/e2e/helpers.ts'

const phase = process.argv[2]
if (!['baseline', 'final'].includes(phase)) throw new Error('Нужна фаза baseline или final')
const output = path.resolve('docs/screenshots/explorer-appearance', phase)
await fs.mkdir(output, { recursive: true })
const run = await launchApp()
const row = (key) => run.page.locator(`[role="treeitem"][data-path=${JSON.stringify(key)}]`)
const command = (command, payload) =>
  run.app.evaluate(
    ({ BrowserWindow }, message) => {
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/index.html'))
        .webContents.send('menu:command', message)
    },
    { command, payload }
  )
const records = []
async function capture(name, hover) {
  await run.page.bringToFront()
  await run.page.evaluate(() => document.fonts.ready)
  await expect.poll(async () => (await activeTab(run.page)).render.kind).not.toBe('rendering')
  if (hover) await row(hover).locator('.explorer__label').hover()
  else await run.page.mouse.move(700, 50)
  const native = await run.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith('/index.html'))
    return { size: win.getSize(), content: win.getContentSize(), zoom: win.webContents.getZoomFactor() }
  })
  const geometry = await run.page.evaluate(() => {
    const panel = document.querySelector('.explorer')
    const rect = (element) => element?.getBoundingClientRect().toJSON()
    const style = getComputedStyle(panel)
    const colors = Object.fromEntries(
      ['bg', 'hover', 'selection', 'selection-focused', 'fg', 'muted', 'focus', 'error'].map((key) => [
        key,
        style.getPropertyValue(`--explorer-${key}`).trim()
      ])
    )
    const luminance = (hex) => {
      const values = hex
        .slice(1)
        .match(/../g)
        .map((c) => parseInt(c, 16) / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722
    }
    const contrast = colors.bg
      ? ['bg', 'hover', 'selection', 'selection-focused'].flatMap((bg) =>
          ['fg', 'muted', 'focus'].map((fg) => {
            const a = luminance(colors[fg])
            const b = luminance(colors[bg])
            return { fg, bg, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) }
          })
        )
      : []
    if (colors.error) {
      const a = luminance(colors.error),
        b = luminance(colors.bg)
      contrast.push({ fg: 'error', bg: 'bg', ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) })
    }
    return {
      viewport: [innerWidth, innerHeight],
      theme: document.documentElement.className,
      language: document.documentElement.lang,
      focus: document.activeElement.className,
      panel: rect(panel),
      header: rect(panel.querySelector('.explorer__header')),
      buttons: [...panel.querySelectorAll('.explorer__header button')].map(rect),
      row: rect(panel.querySelector('.explorer__label')),
      overflow: document.documentElement.scrollWidth > innerWidth,
      colors,
      contrast,
      hover: [...panel.querySelectorAll('.explorer__label:hover')].map((el) => ({
        path: el.parentElement.dataset.path,
        background: getComputedStyle(el).backgroundColor
      })),
      text: [...panel.querySelectorAll('.explorer__header strong, .explorer__name, .explorer__detail')]
        .slice(0, 15)
        .map((el) => ({
          text: el.textContent.trim(),
          color: getComputedStyle(el).color,
          size: getComputedStyle(el).fontSize
        }))
    }
  })
  // При Electron zoom=1.5 CDP screenshot обрезает viewport; native capture сохраняет всю видимую страницу.
  const captureMethod = native.zoom === 1 && !hover ? 'page.screenshot' : 'BrowserWindow.capturePage'
  if (captureMethod === 'page.screenshot') {
    await run.page.screenshot({
      path: path.join(output, `${name}.png`),
      animations: 'disabled',
      caret: 'hide',
      scale: 'css'
    })
  } else {
    const png = await run.app.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().endsWith('/index.html')
      )
      return (await win.capturePage()).toPNG().toString('base64')
    })
    await fs.writeFile(path.join(output, `${name}.png`), Buffer.from(png, 'base64'))
  }
  records.push({ name, platform: process.platform, arch: process.arch, native, geometry, captureMethod })
  if (phase === 'final') {
    if (hover) expect(geometry.hover.map((item) => item.path)).toContain(hover)
    expect(geometry.overflow).toBe(false)
    for (const button of geometry.buttons) {
      expect(button.width).toBeGreaterThanOrEqual(24)
      expect(button.right).toBeLessThanOrEqual(geometry.panel.right)
      expect(button.bottom).toBeLessThanOrEqual(geometry.header.bottom)
    }
    if (geometry.row) expect(geometry.row.height).toBe(24)
    for (const { fg, ratio } of geometry.contrast)
      expect(ratio).toBeGreaterThanOrEqual(fg === 'focus' ? 3 : 4.5)
  }
}
try {
  if (phase === 'final') {
    await run.page.getByRole('button', { name: 'Проводник', exact: true }).click()
    await capture('empty-root')
  }
  let root = path.join(run.workDir, 'workspace')
  await fs.mkdir(path.join(root, 'diagrams', 'nested'), { recursive: true })
  await fs.mkdir(path.join(root, 'unavailable'))
  await fs.mkdir(path.join(root, 'empty'))
  root = await fs.realpath(root)
  await fs.writeFile(
    path.join(root, 'diagrams', 'architecture.mmd'),
    'flowchart TD\n UI-->Main\n Main-->Disk'
  )
  await fs.writeFile(path.join(root, 'diagrams', `${'Длинное-имя-'.repeat(8)}流程.mermaid`), '')
  await fs.symlink(path.join(root, 'diagrams'), path.join(root, 'linked-diagrams'), 'dir')
  await run.app.evaluate(
    (_, { root }) => {
      process.env['MDE_E2E_OPEN_FOLDER'] = root
      const fs = process.getBuiltinModule('node:fs')
      const original = fs.promises.readdir
      fs.promises.readdir = async (...args) => {
        if (String(args[0]) === `${root}/unavailable`)
          throw Object.assign(new Error('fixture'), { code: 'EACCES' })
        return original(...args)
      }
    },
    { root }
  )
  await command('file.openFolder')
  await expect(row('diagrams')).toBeVisible()
  await row('diagrams').click()
  await run.page.getByRole('tree').press('Enter')
  await row('diagrams/architecture.mmd').click()
  await run.page.getByRole('tree').press('Enter')
  await waitForRender(run.page)
  await row('unavailable').click()
  await run.page.getByRole('tree').press('Enter')
  await expect(row('unavailable').getByRole('alert')).toBeVisible()
  await row('diagrams').click()
  for (const theme of ['light', 'dark']) {
    const dark = await run.page.locator('html').evaluate((el) => el.classList.contains('theme-dark'))
    if (dark !== (theme === 'dark')) await command('view.toggleTheme')
    await expect(run.page.locator('html')).toHaveClass(theme === 'dark' ? /theme-dark/ : /theme-light/)
    for (const language of ['ru', 'en']) {
      await command('view.language', language)
      await expect(run.page.locator('html')).toHaveAttribute('lang', language)
      for (const focus of ['tree', 'editor']) {
        await run.page.locator(focus === 'tree' ? '.explorer__tree' : '.cm-content').focus()
        await capture(`${theme}-${language}-${focus}`)
      }
    }
    if (phase === 'final') await capture(`${theme}-hover`, 'diagrams/nested')
  }
  if (phase === 'final') {
    const separator = run.page.locator('.explorer-separator')
    for (const theme of ['light', 'dark']) {
      if (
        (await run.page.locator('html').evaluate((el) => el.classList.contains('theme-dark'))) !==
        (theme === 'dark')
      )
        await command('view.toggleTheme')
      await command('view.language', theme === 'light' ? 'ru' : 'en')
      for (const width of ['min', 'max']) {
        await separator.focus()
        await separator.press(width === 'min' ? 'Home' : 'End')
        await run.page.getByRole('tree').focus()
        await capture(`${theme}-${width}`)
      }
      await run.app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()
          .find((win) => win.webContents.getURL().endsWith('/index.html'))
          .webContents.setZoomFactor(1.5)
      })
      await separator.focus()
      await separator.press('Home')
      for (let i = 0; i < 10; i++) await separator.press('ArrowRight')
      await run.page.getByRole('tree').focus()
      await capture(`${theme}-normal-zoom1.5`)
      await run.app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((win) =>
          win.webContents.getURL().endsWith('/index.html')
        )
        win.setSize(720, 480)
      })
      for (const zoom of [1, 1.5]) {
        await run.app.evaluate(({ BrowserWindow }, zoom) => {
          BrowserWindow.getAllWindows()
            .find((win) => win.webContents.getURL().endsWith('/index.html'))
            .webContents.setZoomFactor(zoom)
        }, zoom)
        for (const width of ['min', 'max']) {
          await separator.focus()
          await separator.press(width === 'min' ? 'Home' : 'End')
          await run.page.getByRole('tree').focus()
          await capture(`${theme}-720-zoom${zoom}-${width}`)
        }
      }
      await run.app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows().find((win) =>
          win.webContents.getURL().endsWith('/index.html')
        )
        win.webContents.setZoomFactor(1)
        win.setSize(1280, 800)
      })
    }
    await separator.focus()
    await separator.press('Home')
    for (let i = 0; i < 10; i++) await separator.press('ArrowRight')
    await row('empty').locator('.explorer__label').dblclick()
    await capture('empty-folder')
    await run.app.evaluate(
      (_, target) => {
        const fs = process.getBuiltinModule('node:fs')
        const original = fs.promises.readdir
        let release
        const gate = new Promise((resolve) => {
          release = resolve
        })
        globalThis.appearanceRelease = release
        fs.promises.readdir = async (...args) => {
          if (String(args[0]) === target) await gate
          return original(...args)
        }
      },
      path.join(root, 'diagrams', 'nested')
    )
    await row('').locator('.explorer__label').click()
    await run.page
      .locator('.explorer__header')
      .getByRole('button', { name: 'Expand branch', exact: true })
      .click()
    await expect(row('diagrams/nested')).toHaveAttribute('aria-busy', 'true')
    await capture('loading')
    await run.app.evaluate(() => globalThis.appearanceRelease())
    await expect(run.page.locator('.explorer > [role="status"]')).toContainText('completed with errors')
    await capture('partial-error')
    const deep = Array.from({ length: 18 }, (_, i) => `level-${i}`).join('/')
    await fs.mkdir(path.join(root, deep), { recursive: true })
    await fs.writeFile(path.join(root, deep, '流程-диаграмма.mmd'), '')
    await fs.mkdir(path.join(root, 'bulk'))
    await Promise.all(
      Array.from({ length: 1000 }, (_, i) =>
        fs.writeFile(path.join(root, 'bulk', `${String(i).padStart(4, '0')}.mmd`), '')
      )
    )
    await expect(row('level-0')).toBeVisible()
    await row('level-0').click()
    await run.page
      .locator('.explorer__header')
      .getByRole('button', { name: 'Expand branch', exact: true })
      .click()
    await expect(row(`${deep}/流程-диаграмма.mmd`)).toBeAttached()
    await row(`${deep}/流程-диаграмма.mmd`).click()
    await capture('deep-unicode')
    await separator.focus()
    await separator.press('Home')
    await row(`${deep}/流程-диаграмма.mmd`).click()
    await capture('deep-unicode-min')
    await expect(row(`${deep}/流程-диаграмма.mmd`)).toHaveAttribute('aria-level', '20')
    await separator.focus()
    for (let i = 0; i < 10; i++) await separator.press('ArrowRight')
    await row('bulk').locator('.explorer__label').dblclick()
    await expect(run.page.locator('[data-path^="bulk/"]')).toHaveCount(1000)
    await row('bulk/0999.mmd').click()
    await capture('1000-files')
    await fs.rm(root, { recursive: true })
    await expect(row('').getByRole('button', { name: 'Retry loading', exact: true })).toBeVisible()
    await row('').getByRole('button', { name: 'Retry loading', exact: true }).scrollIntoViewIfNeeded()
    await capture('unavailable-root')
    await fs.mkdir(root)
    await fs.writeFile(path.join(root, 'restored.mmd'), '')
    await row('').getByRole('button', { name: 'Retry loading', exact: true }).click()
    await expect(row('restored.mmd')).toBeVisible()
    await capture('retry-restored')
  }
} finally {
  await fs.writeFile(path.join(output, 'measurements.json'), JSON.stringify(records, null, 2) + '\n')
  await run.close()
}
