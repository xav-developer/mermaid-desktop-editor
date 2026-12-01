import { test, expect, type Page, type Locator } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { launchApp, state, activeTab, waitForRender, type LaunchedApp } from './helpers'

async function command(run: LaunchedApp, command: string, payload?: string) {
  await run.app.evaluate(
    ({ BrowserWindow }, message) => {
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/index.html'))!
        .webContents.send('menu:command', message)
    },
    { command, payload }
  )
}
async function resize(run: LaunchedApp, width: number, height: number, zoom: number) {
  const content = await run.app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().endsWith('/index.html')
      )!
      win.setSize(size.width, size.height)
      win.webContents.setZoomFactor(size.zoom)
      return win.getContentSize()
    },
    { width, height, zoom }
  )
  await expect.poll(() => run.page.evaluate(() => innerWidth)).toBe(Math.round(content[0]! / zoom))
}
async function geometry(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  return page.evaluate(() =>
    Object.fromEntries(
      ['.tab-strip', '.workspace-toolbar', '.workspace', '.explorer-workspace'].map((selector) => {
        const rect = document.querySelector(selector)!.getBoundingClientRect()
        // Округление до целых CSS-пикселей: при devicePixelRatio=1 и zoom 1.5
        // Chromium отдаёт дробные rect (52/1.5 = 34.666…), хотя layout не менялся.
        return [
          selector,
          { y: Math.round(rect.y), height: Math.round(rect.height), bottom: Math.round(rect.bottom) }
        ]
      })
    )
  )
}
const row = (page: Page, name: string) => page.locator(`[role="treeitem"][data-path=${JSON.stringify(name)}]`)

test('UI17: 0→1→0 не меняет boundaries в light/dark, ru/en, normal/min, zoom 1/1.5', async () => {
  const run = await launchApp()
  const measurements: unknown[] = []
  try {
    await run.page.locator('.tab__close').click()
    for (const theme of ['light', 'dark']) {
      await run.page.getByRole('button', { name: /Настройки|Settings/, exact: true }).click()
      await run.page.locator('#theme-mode').selectOption(theme)
      await run.page.keyboard.press('Escape')
      for (const language of ['ru', 'en']) {
        await command(run, 'view.language', language)
        await expect(run.page.locator('html')).toHaveAttribute('lang', language)
        for (const [width, height, zoom] of [
          [1280, 800, 1],
          [1280, 800, 1.5],
          [720, 480, 1],
          [720, 480, 1.5]
        ]) {
          await resize(run, width!, height!, zoom!)
          await expect(run.page.getByRole('tab')).toHaveCount(0)
          const before = await geometry(run.page)
          await run.page.locator('.tabs__new').click()
          await expect(run.page.getByRole('tab')).toHaveCount(1)
          const opened = await geometry(run.page)
          await run.page.locator('.tab__close').click()
          await expect(run.page.getByRole('tab')).toHaveCount(0)
          const closed = await geometry(run.page)
          expect(opened).toEqual(before)
          expect(closed).toEqual(before)
          expect(before['.tab-strip']!.height).toBe(40)
          expect(before['.workspace-toolbar']!.height).toBe(
            width === 720 && zoom === 1.5 && language === 'ru' ? 65 : 35
          )
          measurements.push({ theme, language, width, height, zoom, before, opened, closed })
        }
      }
    }
    await test
      .info()
      .attach('geometry', { body: JSON.stringify(measurements, null, 2), contentType: 'application/json' })
  } finally {
    await run.close()
  }
})

test('UI17: пустые/unsupported-only папки без detail; watcher добавляет файл, ошибка сохраняет retry', async () => {
  const run = await launchApp()
  try {
    const root = path.join(await fs.realpath(run.workDir), 'root')
    for (const name of ['empty', 'unsupported', 'error'])
      await fs.mkdir(path.join(root, name), { recursive: true })
    await fs.writeFile(path.join(root, 'unsupported', 'only.MD'), '# unchanged')
    await fs.writeFile(path.join(root, 'unsupported', 'other.txt'), 'ignored')
    await run.app.evaluate((_, root) => {
      process.env['MDE_E2E_OPEN_FOLDER'] = root
      const fs = process.getBuiltinModule('node:fs')!
      const path = process.getBuiltinModule('node:path')!
      const unreadable = path.join(root, 'error')
      const readdir = fs.promises.readdir
      fs.promises.readdir = (async (...args: Parameters<typeof readdir>) => {
        // Сравнение нормализованных путей: на Windows разделитель — `\`, а не `/`.
        if (path.resolve(String(args[0])) === unreadable)
          throw Object.assign(new Error('fixture'), { code: 'EACCES' })
        return readdir(...args)
      }) as typeof readdir
    }, root)
    await command(run, 'file.openFolder')
    for (const name of ['empty', 'unsupported']) {
      const folder = row(run.page, name)
      await folder.locator('.explorer__label').dblclick()
      await expect(folder).toHaveAttribute('aria-expanded', 'true')
      await expect(folder).toHaveAttribute('aria-busy', 'false')
      await expect(folder.locator('.explorer__detail')).toHaveCount(0)
      await expect(folder.locator('button path')).toHaveAttribute('d', 'm4 6 4 4 4-4')
      await folder.locator('button').click()
      await expect(folder).toHaveAttribute('aria-expanded', 'false')
      await folder.locator('button').click()
      await expect(folder).toHaveAttribute('aria-expanded', 'true')
    }
    await fs.writeFile(path.join(root, 'empty', 'new.mmd'), 'flowchart LR\n A-->B')
    await expect(row(run.page, 'empty/new.mmd')).toBeVisible()
    await row(run.page, 'error').locator('.explorer__label').dblclick()
    await expect(row(run.page, 'error').getByRole('alert')).toBeVisible()
    await expect(
      row(run.page, 'error').getByRole('button', { name: 'Повторить загрузку', exact: true })
    ).toBeVisible()
    expect(await fs.readFile(path.join(root, 'unsupported', 'only.MD'), 'utf8')).toBe('# unchanged')
  } finally {
    await run.close()
  }
})

async function appearance(button: Locator) {
  return button.evaluate((element) => {
    const style = getComputedStyle(element)
    return Object.fromEntries(
      [
        'backgroundColor',
        'color',
        'borderColor',
        'borderWidth',
        'borderRadius',
        'outline',
        'outlineOffset',
        'opacity',
        'cursor'
      ].map((key) => [key, style[key as keyof CSSStyleDeclaration]])
    )
  })
}

async function sampleAppearance(page: Page, button: Locator, interaction: string) {
  await page.mouse.move(1, 1)
  await button.evaluate((el: HTMLButtonElement) => {
    el.disabled = false
    el.blur()
  })
  if (interaction === 'hover' || interaction === 'pressed') await button.hover()
  if (interaction === 'pressed') await page.mouse.down()
  if (interaction === 'focus') {
    await page.keyboard.press('Tab')
    await button.focus()
    expect(await button.evaluate((el) => el.matches(':focus-visible'))).toBe(true)
  }
  if (interaction === 'disabled')
    await button.evaluate((el: HTMLButtonElement) => {
      el.disabled = true
    })
  const result = await appearance(button)
  if (interaction === 'pressed') {
    await page.mouse.move(1, 1)
    await page.mouse.up()
  }
  await button.evaluate((el: HTMLButtonElement) => {
    el.disabled = false
    el.blur()
  })
  return result
}

test('UI17: кнопки проводника используют общий variant во всех состояниях обеих тем', async () => {
  const run = await launchApp()
  try {
    await run.page.getByRole('button', { name: 'Проводник', exact: true }).click()
    const header = run.page.locator('.explorer__header button').first()
    const choose = run.page.locator('.explorer__choose')
    await run.page.evaluate(() => {
      const reference = document.createElement('button')
      reference.id = 'shared-reference'
      reference.className = 'tool-btn tool-btn--compact-icon'
      reference.textContent = '+'
      document.querySelector('.workspace-toolbar')!.append(reference)
    })
    const reference = run.page.locator('#shared-reference')
    for (const theme of ['light', 'dark']) {
      await run.page.getByRole('button', { name: 'Настройки', exact: true }).click()
      await run.page.locator('#theme-mode').selectOption(theme)
      await run.page.keyboard.press('Escape')
      for (const target of [header, choose]) {
        for (const interaction of ['default', 'hover', 'pressed', 'focus', 'disabled']) {
          expect(await sampleAppearance(run.page, target, interaction)).toEqual(
            await sampleAppearance(run.page, reference, interaction)
          )
        }
      }
      expect((await header.boundingBox())!.height).toBe(26)
      expect((await header.boundingBox())!.width).toBe(26)
    }
    const root = path.join(await fs.realpath(run.workDir), 'root')
    await fs.mkdir(path.join(root, 'error'), { recursive: true })
    await run.app.evaluate((_, root) => {
      process.env['MDE_E2E_OPEN_FOLDER'] = root
      const fs = process.getBuiltinModule('node:fs')!
      const path = process.getBuiltinModule('node:path')!
      const unreadable = path.join(root, 'error')
      const readdir = fs.promises.readdir
      fs.promises.readdir = (async (...args: Parameters<typeof readdir>) => {
        // Сравнение нормализованных путей: на Windows разделитель — `\`, а не `/`.
        if (path.resolve(String(args[0])) === unreadable && typeof args[1] === 'object' && !args[1]?.encoding)
          throw Object.assign(new Error('fixture'), { code: 'EACCES' })
        return readdir(...args)
      }) as typeof readdir
    }, root)
    await command(run, 'file.openFolder')
    const folder = row(run.page, 'error')
    await folder.locator('.explorer__label').dblclick()
    const retry = folder.getByRole('button', { name: 'Повторить загрузку', exact: true })
    await expect(retry).toBeVisible()
    const chevron = folder.locator('.tool-btn--tree-chevron')
    expect((await chevron.boundingBox())!.width).toBe(20)
    expect((await chevron.boundingBox())!.height).toBe(24)
    for (const theme of ['light', 'dark']) {
      await run.page.getByRole('button', { name: 'Настройки', exact: true }).click()
      await run.page.locator('#theme-mode').selectOption(theme)
      await run.page.keyboard.press('Escape')
      for (const target of [retry, chevron])
        for (const interaction of ['default', 'hover', 'pressed', 'focus', 'disabled']) {
          expect(await sampleAppearance(run.page, target, interaction)).toEqual(
            await sampleAppearance(run.page, reference, interaction)
          )
        }
    }
  } finally {
    await run.close()
  }
})

test('UI17: длинный Fit и все соседние actions доступны при узком preview вплоть до 29px', async () => {
  const run = await launchApp()
  try {
    await run.page.locator('.cm-content').fill('flowchart TD\n UI-->Main\n Main-->Disk')
    expect(await waitForRender(run.page)).toBe('ok')
    await run.page.getByRole('button', { name: 'Проводник', exact: true }).click()
    await run.page.locator('.explorer-separator').press('Home')
    for (const [width, height, zoom, explorer, ratio] of [
      [1280, 800, 1, 'Home', 'Enter'],
      [720, 480, 1.5, 'Home', 'Enter'],
      [720, 480, 1.5, 'End', 'Enter'],
      [720, 480, 1.5, 'End', 'End']
    ]) {
      await resize(run, Number(width), Number(height), Number(zoom))
      await run.page.locator('.explorer-separator').press(String(explorer))
      await run.page.locator('.splitter').press(String(ratio))
      const toolbar = run.page.locator('.preview__toolbar')
      const buttons = toolbar.locator('button')
      expect(await buttons.count()).toBe(5)
      const rects = await buttons.evaluateAll((elements) =>
        elements.map((el) => el.getBoundingClientRect().toJSON())
      )
      for (let i = 0; i < rects.length; i++)
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i]!,
            b = rects[j]!
          expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true)
        }
      for (const index of [0, 1]) expect(rects[index]!.width).toBe(28)
      const viewport = await run.page.locator('.preview__viewport').boundingBox()
      expect(viewport!.height).toBeGreaterThan(0)
      if (ratio === 'End') {
        expect(viewport!.width).toBeGreaterThan(29)
        expect(viewport!.width).toBeLessThan(30)
        expect(
          await toolbar.evaluate((el) => el.scrollWidth > el.clientWidth && el.scrollHeight > el.clientHeight)
        ).toBe(true)
      }
      expect((await toolbar.boundingBox())!.height).toBeLessThanOrEqual(
        (await run.page.locator('.preview').boundingBox())!.height / 2 + 1
      )
      for (let i = 0; i < 5; i++) {
        const button = buttons.nth(i)
        await button.focus()
        await expect(button).toBeFocused()
        await button.evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
        const visible = await button.evaluate((el) => {
          const a = el.getBoundingClientRect(),
            b = el.closest('.preview__toolbar')!.getBoundingClientRect()
          return {
            x: Math.min(a.right, b.right) - Math.max(a.left, b.left),
            y: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
          }
        })
        expect(visible.x).toBeGreaterThan(0)
        expect(visible.y).toBeGreaterThan(0)
        await button.press('Enter')
        if (i === 4) {
          await expect(run.page.getByRole('dialog')).toBeVisible()
          await run.page.keyboard.press('Escape')
        }
      }
      const fit = toolbar.getByRole('button', { name: 'Показать целиком', exact: true })
      await fit.click()
      expect(
        await run.page.evaluate(() => {
          const hooks = (
            window as unknown as {
              __MDE_TEST__: {
                getState: () => {
                  activeId: string
                  tabs: Array<{ docId: string; view: { preview: { mode: string } } }>
                }
              }
            }
          ).__MDE_TEST__
          const state = hooks.getState()
          return state.tabs.find((tab) => tab.docId === state.activeId)!.view.preview.mode
        })
      ).toBe('fit')
      await test.info().attach(`preview-${width}-${zoom}-${explorer}-${ratio}`, {
        body: await run.page.screenshot(),
        contentType: 'image/png'
      })
    }
    expect((await activeTab(run.page)).saveState).toBe('dirty')
    expect((await state(run.page)).tabs).toHaveLength(1)
  } finally {
    await run.close()
  }
})
