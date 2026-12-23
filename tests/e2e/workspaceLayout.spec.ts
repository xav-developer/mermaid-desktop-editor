import { test, expect, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  launchApp,
  activeTab,
  closeCounters,
  pendingLaunches,
  state,
  waitForRender,
  type LaunchedApp
} from './helpers'

async function resize(run: LaunchedApp, width: number, height: number): Promise<void> {
  const contentSize = await run.app.evaluate(
    ({ BrowserWindow }, size) => {
      const window = BrowserWindow.getAllWindows().find((win) => win.isVisible())!
      window.setSize(size.width, size.height)
      return window.getContentSize()
    },
    { width, height }
  )
  await expect
    .poll(() => run.page.evaluate(() => [window.innerWidth, window.innerHeight]))
    .toEqual(contentSize)
}

async function geometry(page: Page) {
  return page.evaluate(() => {
    const rect = (el: Element) => {
      const { top, bottom, height } = el.getBoundingClientRect()
      return { top, bottom, height }
    }
    const toolbar = document.querySelector('.workspace-toolbar')!
    const buttons = [...toolbar.querySelectorAll('button')].map(rect)
    const style = getComputedStyle(toolbar)
    return {
      viewport: window.innerHeight,
      viewportWidth: window.innerWidth,
      appWidth: document.querySelector('.app')!.getBoundingClientRect().width,
      tabs: rect(document.querySelector('.tab-strip')!),
      toolbar: rect(toolbar),
      contentHeight:
        Math.max(...buttons.map((box) => box.bottom)) -
        Math.min(...buttons.map((box) => box.top)) +
        parseFloat(style.paddingTop) +
        parseFloat(style.paddingBottom) +
        parseFloat(style.borderTopWidth) +
        parseFloat(style.borderBottomWidth),
      buttonRows: new Set(buttons.map((box) => box.top)).size,
      workspace: rect(document.querySelector('.workspace')!),
      status: rect(document.querySelector('.status-bar')!),
      rows: [...document.querySelector('.app')!.children]
        .filter(
          (el) => el.getClientRects().length && !['fixed', 'absolute'].includes(getComputedStyle(el).position)
        )
        .map(rect),
      panes: [...document.querySelectorAll('.editor-host, .preview__viewport')]
        .filter((el) => el.getClientRects().length)
        .map(rect)
    }
  })
}

async function expectLayout(page: Page): Promise<void> {
  await expect(async () => {
    const layout = await geometry(page)
    expect(layout.appWidth).toBeLessThanOrEqual(layout.viewportWidth + 1)
    expect(Math.abs(layout.toolbar.height - layout.contentHeight)).toBeLessThanOrEqual(1)
    expect(Math.abs(layout.toolbar.top - layout.tabs.bottom)).toBeLessThanOrEqual(1)
    expect(Math.abs(layout.workspace.top - layout.toolbar.bottom)).toBeLessThanOrEqual(1)
    expect(layout.workspace.height).toBeGreaterThan(100)
    expect(layout.status.height).toBe(24)
    expect(layout.status.bottom).toBeLessThanOrEqual(layout.viewport + 1)
    let bottom = 0
    for (const row of layout.rows) {
      expect(Math.abs(row.top - bottom)).toBeLessThanOrEqual(1)
      bottom = row.bottom
    }
    expect(Math.abs(bottom - layout.viewport)).toBeLessThanOrEqual(1)
    for (const pane of layout.panes) {
      expect(pane.height).toBeGreaterThan(40)
      expect(pane.top).toBeGreaterThanOrEqual(layout.workspace.top)
      expect(pane.bottom).toBeLessThanOrEqual(layout.workspace.bottom + 1)
    }
  }).toPass({ timeout: 5000 })
}

test('layout: высота по содержимому, повторный render, resize, перенос кнопок и три режима панелей', async () => {
  const run = await launchApp()
  const { page } = run
  try {
    await resize(run, 1100, 800)
    await expectLayout(page)
    const initial = await geometry(page)
    for (const source of ['flowchart TD\n A-->B', 'sequenceDiagram\n A->>B: next', 'flowchart LR\n C-->D']) {
      await page.locator('.cm-content').fill(source)
      await expect.poll(() => waitForRender(page)).toBe('ok')
      await expectLayout(page)
      const current = await geometry(page)
      expect(current.toolbar).toEqual(initial.toolbar)
      expect(current.workspace).toEqual(initial.workspace)
      expect(current.tabs).toEqual(initial.tabs)
    }
    const file = path.join(run.workDir, 'layout.mmd')
    await fs.writeFile(file, 'flowchart TD\n A-->B\n')
    await page.evaluate(
      (file) =>
        (
          window as unknown as { __MDE_TEST__: { openPath: (file: string) => Promise<unknown> } }
        ).__MDE_TEST__.openPath(file),
      file
    )
    await expect.poll(() => waitForRender(page)).toBe('ok')
    for (const [width, height] of [
      [720, 480],
      [1100, 800],
      [720, 480]
    ]) {
      await resize(run, width!, height!)
      await expectLayout(page)
      for (const name of ['Код', 'Диаграмма']) {
        await page.getByRole('button', { name, exact: true }).click()
        await expect(page.locator(name === 'Код' ? '.pane--editor' : '.pane--preview')).toBeHidden()
        await expectLayout(page)
        await page.getByRole('button', { name, exact: true }).click()
        await expectLayout(page)
      }
    }
    // После удаления PNG кнопок меньше. Zoom сужает CSS viewport ниже новой
    // ширины строки, не обходя native minWidth: проверяем настоящий flex-wrap.
    await resize(run, 720, 800)
    await run.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((win) => win.isVisible())!
        .webContents.setZoomFactor(1.5)
    })
    await expect.poll(async () => (await geometry(page)).buttonRows).toBeGreaterThan(1)
    await expectLayout(page)
    await fs.rm(file)
    await expect(page.getByRole('button', { name: 'Указать перемещённый файл…' })).toBeVisible()
    await page.locator('.cm-content').fill('flowchart TD\n A[unterminated')
    await expect.poll(() => waitForRender(page)).toBe('error')
    await expect(page.locator('.error-panel')).toBeVisible()
    await expectLayout(page)
    for (const name of ['Код', 'Диаграмма']) {
      await page.getByRole('button', { name, exact: true }).click()
      await expectLayout(page)
      await page.getByRole('button', { name, exact: true }).click()
    }
    await page.locator('.cm-content').fill('flowchart TD\n A-->Recovered')
    await expect.poll(() => waitForRender(page)).toBe('ok')
    await expect(page.locator('.error-panel')).toHaveCount(0)
    await expectLayout(page)
  } finally {
    await run.close()
  }
})

test('layout: recovery alert и ошибка закрытия не вытесняют workspace и status', async () => {
  const run = await launchApp()
  try {
    await resize(run, 720, 480)
    await run.page.locator('.cm-content').fill('flowchart TD\n A-->KEPT')
    await expect.poll(() => waitForRender(run.page)).toBe('ok')
    const id = (await activeTab(run.page)).docId
    await run.app.evaluate((_electron, id) => {
      const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
      const original = fs.promises.rm
      fs.promises.rm = async (...args) => {
        if (String(args[0]).endsWith(`${id}.json`))
          throw Object.assign(new Error('EACCES'), { code: 'EACCES' })
        return original(...args)
      }
      ;(globalThis as unknown as { restoreRm: () => void }).restoreRm = () => {
        fs.promises.rm = original
      }
    }, id)
    await run.page.getByRole('tab', { selected: true }).locator('.tab__close').click()
    await expect(run.page.locator('.error-panel')).toBeVisible()
    await expect(run.page.locator('.app > [role="alert"]')).toBeVisible()
    await expectLayout(run.page)
    await run.page.locator('.error-panel button[aria-label]').click()
    await expect(run.page.locator('.error-panel')).toHaveCount(0)
    await expectLayout(run.page)
  } finally {
    await run.app.evaluate(() => (globalThis as unknown as { restoreRm?: () => void }).restoreRm?.())
    await run.close()
  }
})

test('табы: без селектора, горизонтальный доступ, мышь, клавиатура и reorder', async () => {
  const run = await launchApp()
  const { page } = run
  try {
    await resize(run, 720, 480)
    await expect(page.locator('.tab-strip select')).toHaveCount(0)
    for (let i = 0; i < 12; i++)
      await page.getByRole('button', { name: 'Новый документ', exact: true }).click()
    const tabs = page.getByRole('tab')
    const selected = page.getByRole('tab', { selected: true })
    const lastId = (await activeTab(page)).docId
    const expectActiveVisible = async () => {
      await expect
        .poll(() =>
          selected.evaluate((el) => {
            const tab = el.getBoundingClientRect(),
              list = el.parentElement!.getBoundingClientRect()
            return tab.left >= list.left - 1 && tab.right <= list.right + 1
          })
        )
        .toBe(true)
    }
    expect(await page.locator('.tabs').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
    await expectActiveVisible()
    for (const key of ['Home', 'ArrowRight', 'End', 'ArrowLeft']) {
      await selected.press(key)
      await expectActiveVisible()
      await expect(selected).toBeFocused()
    }
    await tabs.first().click()
    expect((await activeTab(page)).docId).toBe((await state(page)).tabs[0]!.docId)
    await expectActiveVisible()
    await selected.press('End')
    expect((await activeTab(page)).docId).toBe(lastId)
    await selected.press('Shift+Home')
    expect((await state(page)).tabs[0]!.docId).toBe(lastId)
    await expectActiveVisible()
    await tabs.first().dragTo(tabs.nth(1))
    expect((await state(page)).tabs[1]!.docId).toBe(lastId)
    await expectActiveVisible()
    await expectLayout(page)
    await resize(run, 1100, 800)
    await expectActiveVisible()
    await expectLayout(page)
    await expect(page.locator('.tab-strip select')).toHaveCount(0)
  } finally {
    await run.close()
  }
})

test('после Delete и Backspace стрелки работают без повторного выбора вкладки', async () => {
  const run = await launchApp()
  const { page } = run
  const tabs = page.getByRole('tab')
  const create = page.getByRole('button', { name: 'Новый документ', exact: true })
  try {
    for (const key of ['Delete', 'Backspace']) {
      await create.click()
      await create.click()
      await expect(tabs).toHaveCount(3)
      await tabs.last().press('ArrowLeft')
      await expect(tabs.nth(1)).toBeFocused()
      await page.keyboard.press(key)
      await expect(tabs).toHaveCount(2)
      await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
      await expect(tabs.last()).toBeFocused()
      await page.keyboard.press('ArrowLeft')
      await expect(tabs.first()).toBeFocused()
      await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('ArrowRight')
      await expect(tabs.last()).toBeFocused()
      await page.keyboard.press(key)
      await expect(tabs).toHaveCount(1)
      await expect(tabs).toBeFocused()
      await page.keyboard.press(key)
      await expect(tabs).toHaveCount(0)
      await expect(create).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(tabs).toHaveCount(1)
    }
  } finally {
    await run.close()
  }
})

test('закрытие не перехватывает фокус в другой области, отмена сохраняет вкладку и фокус', async () => {
  const run = await launchApp({ env: { MDE_E2E_CONFIRM: 'cancel' } })
  const { page } = run
  const tabs = page.getByRole('tab')
  try {
    await page.getByRole('button', { name: 'Новый документ', exact: true }).click()
    await expect(tabs).toHaveCount(2)
    const settings = page.getByRole('button', { name: 'Настройки', exact: true })
    // После обработчика вкладки, но до ответа IPC.
    await settings.evaluate((button) => {
      document.addEventListener('keydown', () => button.focus(), { once: true })
    })
    await tabs.last().press('Delete')
    await expect(tabs).toHaveCount(1)
    await expect(settings).toBeFocused()

    await page.locator('.cm-content').fill('flowchart TD\n A-->B')
    await expect(tabs.locator('.tab__dirty')).toBeVisible()
    await tabs.press('Backspace')
    // Второе подтверждение проходит через ту же очередь после первого.
    const closed = await page.evaluate(() =>
      (window as unknown as { __MDE_TEST__: { closeAll: () => Promise<boolean> } }).__MDE_TEST__.closeAll()
    )
    expect(closed).toBe(false)
    await expect(tabs).toBeFocused()
    await expect(tabs.locator('.tab__dirty')).toBeVisible()
  } finally {
    await run.close()
  }
})

// Диагностика утечки хендлов: печатает активные handle воркера перед его завершением.
test.afterAll(() => {
  const handles = (process as unknown as { _getActiveHandles: () => unknown[] })._getActiveHandles()
  const described = handles.map((handle) => {
    const value = handle as {
      constructor?: { name?: string }
      spawnfile?: string
      localAddress?: string
      remoteAddress?: string
    }
    const name = value.constructor?.name ?? 'unknown'
    const child = value.spawnfile ? ` child:${value.spawnfile}` : ''
    const socket = value.remoteAddress ? ` remote:${value.remoteAddress}` : ''
    return `${name}${child}${socket}`
  })
  console.log(`ACTIVE_HANDLES ${JSON.stringify(described)}`)
})

test.afterAll(() => {
  console.log(`PENDING_LAUNCHES ${JSON.stringify(pendingLaunches())}`)
  console.log(`CLOSE_COUNTERS ${JSON.stringify(closeCounters())}`)
})
