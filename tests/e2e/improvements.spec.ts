import { test, expect } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { launchApp, state, activeTab, setContent, waitForRender } from './helpers'

test('A-B-A во время debounce завершает preview; вкладки и splitter доступны с клавиатуры', async () => {
  const launched = await launchApp()
  const { page } = launched
  try {
    await setContent(page, 'flowchart TD\n A-->B')
    await page.getByRole('button', { name: 'Новый документ', exact: true }).click()
    await setContent(page, 'sequenceDiagram\n A->>B: hello')
    const tabs = page.getByRole('tab')
    await tabs.nth(0).click()
    await tabs.nth(1).click()
    await tabs.nth(0).click()
    expect(await waitForRender(page)).toBe('ok')
    await expect(page.locator('.preview__canvas svg')).toHaveCount(1)
    await tabs.nth(0).focus()
    await page.keyboard.press('End')
    await expect(tabs.nth(1)).toBeFocused()
    await page.keyboard.press('Home')
    await expect(tabs.nth(0)).toBeFocused()
    const splitter = page.getByRole('separator')
    await splitter.focus()
    await page.keyboard.press('ArrowRight')
    await expect(splitter).toHaveAttribute('aria-valuenow', '52')
    await splitter.dblclick()
    await expect(splitter).toHaveAttribute('aria-valuenow', '50')
  } finally {
    await launched.close()
  }
})

test('Markdown блок сохраняется без изменения окружающих bytes; ru/en меняет UI и меню', async () => {
  const launched = await launchApp()
  const { page, app, workDir } = launched
  try {
    const target = path.join(workDir, 'diagram.md')
    const source =
      '\uFEFF# Заголовок\r\n\n```mermaid\r\nflowchart TD\r\n A-->B\r\n```\n~~~mermaid\nsequenceDiagram\n A->>B: hello\n~~~\r\nfooter'
    await fs.writeFile(target, source)
    // Открытие через публичный renderer workflow, чтобы создать вкладку.
    await page.evaluate(
      (file) =>
        (
          window as unknown as { __MDE_TEST__: { openPath: (path: string) => Promise<unknown> } }
        ).__MDE_TEST__.openPath(file),
      target
    )
    await page.getByRole('combobox', { name: 'Mermaid-блок' }).selectOption('1')
    const editor = page.locator('.cm-content')
    await editor.click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
    await page.keyboard.insertText('sequenceDiagram\n A->>C: changed\n')
    await page.evaluate(() =>
      (window as unknown as { __MDE_TEST__: { save: () => Promise<boolean> } }).__MDE_TEST__.save()
    )
    expect(await fs.readFile(target, 'utf8')).toBe(source.replace(' A->>B: hello', ' A->>C: changed'))
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/index.html'))
        ?.webContents.send('menu:command', {
          command: 'view.language',
          payload: 'en'
        })
    )
    await expect(page.getByRole('button', { name: 'New document', exact: true })).toBeVisible()
    await expect
      .poll(async () =>
        app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.map((item) => item.label))
      )
      .toContain('File')
    expect((await activeTab(page)).content).toContain('Заголовок')
    expect((await state(page)).tabs.length).toBeGreaterThan(1)
  } finally {
    await launched.close()
  }
})

test('cursor/scroll/manual preview переживают restart; закрытие удаляет caches', async () => {
  const first = await launchApp()
  let second: Awaited<ReturnType<typeof launchApp>> | null = null
  try {
    await setContent(
      first.page,
      'flowchart TD\n A-->B\n' + Array.from({ length: 100 }, (_, i) => ` %% comment ${i}`).join('\n')
    )
    await waitForRender(first.page)
    await first.page.evaluate(() =>
      (window as unknown as { __MDE_TEST__: { saveAs: () => Promise<boolean> } }).__MDE_TEST__.saveAs()
    )
    await first.page.locator('.cm-line').first().click()
    await first.page.keyboard.press('End')
    await first.page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('.cm-scroller')
      if (el) el.scrollTop = 120
    })
    await first.page.getByRole('button', { name: 'Увеличить', exact: true }).click()
    const cursor = (await activeTab(first.page)).cursor
    await first.close({ keepProfile: true, keepFiles: true })
    const settings = JSON.parse(await fs.readFile(path.join(first.userData, 'settings.json'), 'utf8')) as {
      session: {
        views: {
          view: { cursor: unknown; scroll: { top: number }; preview: { mode: string; zoom: number } }
        }[]
      }
    }
    const view = settings.session.views[0]?.view
    expect(view?.cursor).toEqual(cursor)
    expect(view?.scroll.top).toBeGreaterThan(0)
    expect(view?.preview.mode).toBe('manual')
    second = await launchApp({ userData: first.userData })
    await waitForRender(second.page)
    expect((await activeTab(second.page)).cursor).toEqual(cursor)
    await expect
      .poll(async () => second!.page.locator('.cm-scroller').evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0)
    await expect(second.page.locator('.zoom-label').first()).toHaveText(
      `${Math.round((view?.preview.zoom ?? 0) * 100)}%`
    )
    await second.page.evaluate(() =>
      (window as unknown as { __MDE_TEST__: { closeAll: () => Promise<boolean> } }).__MDE_TEST__.closeAll()
    )
    await expect
      .poll(async () =>
        second!.page.evaluate(
          () =>
            (
              window as unknown as {
                __MDE_TEST__: { getState: () => { cacheSizes: { render: number; editor: number } } }
              }
            ).__MDE_TEST__.getState().cacheSizes
        )
      )
      .toEqual({ render: 0, editor: 0 })
  } finally {
    if (second) await second.close()
    await first.close()
  }
})

test('реальный rename сохраняет путь, локальные правки и Undo', async () => {
  const launched = await launchApp()
  try {
    const source = path.join(launched.workDir, 'a.mmd')
    const target = path.join(launched.workDir, 'b.mmd')
    await fs.writeFile(source, 'flowchart TD\n A-->B')
    await launched.page.evaluate(
      (file) =>
        (
          window as unknown as { __MDE_TEST__: { openPath: (path: string) => Promise<unknown> } }
        ).__MDE_TEST__.openPath(file),
      source
    )
    const editor = launched.page.locator('.cm-content')
    await editor.click()
    await launched.page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
    await launched.page.keyboard.insertText('flowchart LR\n A-->C')
    await fs.rename(source, target)
    await expect.poll(async () => (await activeTab(launched.page)).path).toBe(target)
    expect((await activeTab(launched.page)).content).toBe('flowchart LR\n A-->C')
    await launched.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/index.html'))
        ?.webContents.send('menu:command', { command: 'edit.undo' })
    )
    await expect.poll(async () => (await activeTab(launched.page)).content).toBe('flowchart TD\n A-->B')
  } finally {
    await launched.close()
  }
})
