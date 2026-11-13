import { test, expect, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { DocumentViewState } from '../../src/shared/ipc'
import { launchApp, activeTab, state, setContent, waitForRender, crashApp } from './helpers'

const selectAll = process.platform === 'darwin' ? 'Meta+a' : 'Control+a'
const undo = process.platform === 'darwin' ? 'Meta+z' : 'Control+z'
interface Hooks {
  openPath: (path: string) => Promise<unknown>
  save: () => Promise<boolean>
  getState: () => { tabs: { docId: string; closing: boolean; view: DocumentViewState }[] }
}
async function open(page: Page, file: string): Promise<void> {
  await page.evaluate(
    (file) => (window as unknown as { __MDE_TEST__: Hooks }).__MDE_TEST__.openPath(file),
    file
  )
}
async function replaceEditor(page: Page, content: string): Promise<void> {
  await page.locator('.cm-content').click()
  await page.keyboard.press(selectAll)
  await page.keyboard.insertText(content)
}
async function save(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as unknown as { __MDE_TEST__: Hooks }).__MDE_TEST__.save())
}

async function menu(app: Awaited<ReturnType<typeof launchApp>>['app'], command: string): Promise<void> {
  await app.evaluate(({ BrowserWindow }, command) => {
    BrowserWindow.getAllWindows()
      .find((win) => win.webContents.getURL().endsWith('/index.html'))!
      .webContents.send('menu:command', { command })
  }, command)
}

async function nativeMenu(app: Awaited<ReturnType<typeof launchApp>>['app'], label: string): Promise<void> {
  await app.evaluate(({ Menu, BrowserWindow }, label) => {
    const item = Menu.getApplicationMenu()
      ?.items.flatMap((item) => item.submenu?.items ?? [])
      .find((item) => item.label === label)
    if (!item || !item.enabled) throw new Error(`Недоступный menu item: ${label}`)
    item.click(
      item,
      BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith('/index.html'))!,
      {
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        triggeredByAccelerator: false
      }
    )
  }, label)
}

async function settleLayout(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready
    // Проверяем установившийся layout, а не первый случайно подходящий scrollTop.
    for (let frame = 0; frame < 20; frame++)
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  })
}

async function canonicalPreviewTransform(
  page: Page,
  expected: Pick<DocumentViewState['preview'], 'zoom' | 'x' | 'y'>
): Promise<string> {
  return page.evaluate(({ zoom, x, y }) => {
    // CSSOM сериализует expected тем же Chromium, не читая canvas под проверкой.
    const element = document.createElement('div')
    element.style.cssText = 'position: absolute; visibility: hidden; pointer-events: none;'
    element.style.transform = `matrix(${zoom}, 0, 0, ${zoom}, ${x}, ${y})`
    try {
      document.body.append(element)
      return getComputedStyle(element).transform
    } finally {
      element.remove()
    }
  }, expected)
}

test('preview transform oracle: CSSOM сохраняет различия координат и zoom', async () => {
  const run = await launchApp()
  try {
    const expected = { zoom: 1.2, x: 198.2, y: 201.10000000000002 }
    const canonical = await canonicalPreviewTransform(run.page, expected)
    expect(canonical).toBe('matrix(1.2, 0, 0, 1.2, 198.2, 201.1)')
    expect(await canonicalPreviewTransform(run.page, { ...expected, y: 201.1 })).toBe(canonical)
    for (const wrong of [
      { ...expected, x: expected.x + 1 },
      { ...expected, y: expected.y + 1 },
      { ...expected, zoom: expected.zoom + 0.01 }
    ]) {
      expect(await canonicalPreviewTransform(run.page, wrong), JSON.stringify(wrong)).not.toBe(canonical)
    }
  } finally {
    await run.close()
  }
})

test('два файла: точные cursor/scroll и manual preview после restart и переключений', async () => {
  const first = await launchApp()
  let second: Awaited<ReturnType<typeof launchApp>> | null = null
  try {
    const expected: { file: string; view: DocumentViewState }[] = []
    for (const [index, top] of [4.5, 300].entries()) {
      const file = path.join(first.workDir, `view-${index}.mmd`)
      await fs.writeFile(
        file,
        'flowchart TD\n A-->B\n' + Array.from({ length: 150 }, (_, i) => ` %% comment ${i}`).join('\n')
      )
      await open(first.page, file)
      await waitForRender(first.page)
      await first.page.locator('.cm-line').nth(index).click()
      await first.page.keyboard.press('Home')
      await first.page.keyboard.press('ArrowRight')
      await first.page.keyboard.press('ArrowRight')
      // Сначала завершаем scrollIntoView от клавиатурного перемещения cursor.
      await settleLayout(first.page)
      await first.page.locator('.cm-scroller').evaluate((el, top) => {
        el.scrollTop = top
      }, top)
      await first.page.getByRole('button', { name: 'Увеличить', exact: true }).click()
      await first.page
        .locator('.preview__viewport')
        .dispatchEvent('wheel', { deltaX: 17 + index, deltaY: 29 + index })
      await settleLayout(first.page)
      const tab = await activeTab(first.page)
      const view = await first.page.evaluate(
        (id) =>
          (window as unknown as { __MDE_TEST__: Hooks }).__MDE_TEST__
            .getState()
            .tabs.find((tab) => tab.docId === id)!.view,
        tab.docId
      )
      // Home на строке с отступом ставит cursor после отступа.
      expect(view.cursor).toEqual({ line: index + 1, column: index === 0 ? 3 : 4 })
      expect(Math.abs(view.scroll.top - top)).toBeLessThanOrEqual(1)
      expect(view.preview.mode).toBe('manual')
      expected.push({ file, view })
    }
    await first.close({ keepProfile: true, keepFiles: true })
    const saved = JSON.parse(await fs.readFile(path.join(first.userData, 'settings.json'), 'utf8'))
    for (const item of expected)
      expect(saved.session.views.find((entry: { path: string }) => entry.path === item.file).view).toEqual(
        item.view
      )
    second = await launchApp({ userData: first.userData })
    for (const item of [...expected, ...expected].reverse()) {
      await second.page.getByRole('tab', { name: new RegExp(path.basename(item.file)) }).click()
      await waitForRender(second.page)
      await settleLayout(second.page)
      const tab = await activeTab(second.page)
      expect(tab.cursor).toEqual(item.view.cursor)
      const scroll = await second.page
        .locator('.cm-scroller')
        .evaluate((el) => ({ top: el.scrollTop, left: el.scrollLeft }))
      // ≤1 CSS px — округление scroll offsets к device pixels; смещение строки не допускается.
      expect(Math.abs(scroll.top - item.view.scroll.top)).toBeLessThanOrEqual(1)
      expect(Math.abs(scroll.left - item.view.scroll.left)).toBeLessThanOrEqual(1)
      const actual = await second.page.evaluate(
        (id) =>
          (window as unknown as { __MDE_TEST__: Hooks }).__MDE_TEST__
            .getState()
            .tabs.find((tab) => tab.docId === id)!.view,
        tab.docId
      )
      expect(actual.preview).toEqual(item.view.preview)
      expect(Math.abs(actual.scroll.top - item.view.scroll.top)).toBeLessThanOrEqual(1)
      await expect(second.page.locator('.preview__canvas')).toHaveCSS(
        'transform',
        await canonicalPreviewTransform(second.page, item.view.preview)
      )
    }
    await second.close({ keepProfile: true })
    const after = JSON.parse(await fs.readFile(path.join(first.userData, 'settings.json'), 'utf8'))
    for (const item of expected)
      expect(after.session.views.find((entry: { path: string }) => entry.path === item.file).view).toEqual(
        item.view
      )
  } finally {
    if (second) await second.close()
    await first.close()
  }
})

for (const admission of ['create', 'open'] as const) {
  test(`actual quit отменяется при ${admission} во время session flush, новый dirty текст остаётся`, async () => {
    const launched = await launchApp()
    const { app, page, workDir } = launched
    try {
      const file = path.join(workDir, 'opened.mmd')
      await fs.writeFile(file, 'flowchart TD\n A-->B')
      await app.evaluate(async () => {
        const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
        const original = fs.promises.rename
        const probe = globalThis as unknown as { releaseFlush: () => void; flushBlocked: boolean }
        probe.flushBlocked = false
        fs.promises.rename = async (...args) => {
          if (String(args[1]).endsWith('settings.json')) {
            fs.promises.rename = original
            probe.flushBlocked = true
            await new Promise<void>((resolve) => {
              probe.releaseFlush = resolve
            })
          }
          return original(...args)
        }
      })
      await app.evaluate(({ app }) => app.quit())
      await expect
        .poll(() => app.evaluate(() => (globalThis as unknown as { flushBlocked: boolean }).flushBlocked))
        .toBe(true)
      if (admission === 'create')
        await page.getByRole('button', { name: 'Новый документ', exact: true }).click()
      else await open(page, file)
      await replaceEditor(page, 'flowchart TD\n A-->LOST')
      const id = (await activeTab(page)).docId
      await app.evaluate(() => (globalThis as unknown as { releaseFlush: () => void }).releaseFlush())
      await expect
        .poll(() =>
          page.evaluate(() =>
            (window as unknown as { __MDE_TEST__: Hooks }).__MDE_TEST__
              .getState()
              .tabs.every((tab) => !tab.closing)
          )
        )
        .toBe(true)
      expect((await activeTab(page)).content).toBe('flowchart TD\n A-->LOST')
      await expect
        .poll(
          async () =>
            JSON.parse(
              await fs
                .readFile(path.join(launched.userData, 'recovery', `${id}.json`), 'utf8')
                .catch(() => '{}')
            ).content
        )
        .toBe('flowchart TD\n A-->LOST')
      await replaceEditor(page, 'flowchart TD\n A-->KEPT')
      expect(await save(page)).toBe(true)
      expect(await fs.readFile((await activeTab(page)).path!, 'utf8')).toContain('KEPT')
    } finally {
      await launched.close()
    }
  })
}

test('Markdown: empty block ввод f/l, Undo без EOL и отдельная история каждого блока', async () => {
  const launched = await launchApp()
  const { page } = launched
  try {
    const target = path.join(launched.workDir, 'blocks.md')
    await fs.writeFile(target, '# title\n```mermaid\n```\n~~~mermaid\nsequenceDiagram\n~~~\nfooter')
    await open(page, target)
    await page.locator('.cm-content').click()
    await page.keyboard.type('f')
    await page.keyboard.type('l')
    await expect(page.locator('.cm-content')).toHaveText('fl')
    expect((await activeTab(page)).cursor).toEqual({ line: 1, column: 3 })
    expect((await activeTab(page)).content).toContain('```mermaid\nfl\n```')
    const selector = page.getByRole('combobox', { name: 'Mermaid-блок' })
    await selector.selectOption('1')
    await replaceEditor(page, 'sequenceDiagram\n A->>B: without EOL')
    await page.keyboard.press(undo)
    await expect(page.locator('.cm-content')).toHaveText('sequenceDiagram')
    await replaceEditor(page, 'sequenceDiagram\n A->>C: changed')
    await selector.selectOption('0')
    await expect(page.locator('.cm-content')).toHaveText('fl')
    await page.locator('.cm-content').focus()
    await page.keyboard.press(undo)
    await expect(page.locator('.cm-placeholder')).toBeVisible()
    expect((await activeTab(page)).content).toContain('```mermaid\n```')
    await selector.selectOption('1')
    await expect(page.locator('.cm-content')).toContainText('changed')
    await page.locator('.cm-content').focus()
    await page.keyboard.press(undo)
    await expect(page.locator('.cm-content')).toHaveText('sequenceDiagram')
    expect(await save(page)).toBe(true)
    expect(await fs.readFile(target, 'utf8')).toBe(
      '# title\n```mermaid\n```\n~~~mermaid\nsequenceDiagram\n~~~\nfooter'
    )
    await fs.writeFile(target, '# external\n```mermaid\nflowchart LR\n```\n')
    await expect.poll(async () => (await activeTab(page)).content).toContain('# external')
    await page.locator('.cm-content').focus()
    await page.keyboard.press(undo)
    expect((await activeTab(page)).content).toContain('# external')
    await expect(page.locator('.cm-content')).toHaveText('flowchart LR')
  } finally {
    await launched.close()
  }
})

test('ошибка recovery drop при quit оставляет обе вкладки доступными для редактирования и Save', async () => {
  const launched = await launchApp()
  const { app, page } = launched
  try {
    await setContent(page, 'flowchart TD\n A-->FIRST')
    const firstId = (await activeTab(page)).docId
    await page.getByRole('button', { name: 'Новый документ', exact: true }).click()
    await replaceEditor(page, 'flowchart TD\n A-->SECOND')
    await app.evaluate(async (_electron, id) => {
      const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
      const original = fs.promises.rm
      fs.promises.rm = async (...args) => {
        if (String(args[0]).endsWith(`${id}.json`)) {
          fs.promises.rm = original
          throw Object.assign(new Error('EACCES recovery drop'), { code: 'EACCES' })
        }
        return original(...args)
      }
    }, firstId)
    await app.evaluate(({ app }) => app.quit())
    await expect(page.getByText('Не удалось закрыть документы.', { exact: false })).toBeVisible()
    expect((await state(page)).tabs).toHaveLength(2)
    await replaceEditor(page, 'flowchart TD\n A-->AFTER_ERROR')
    expect((await activeTab(page)).content).toContain('AFTER_ERROR')
    expect(await save(page)).toBe(true)
    expect(await fs.readFile((await activeTab(page)).path!, 'utf8')).toContain('AFTER_ERROR')
  } finally {
    await launched.close()
  }
})

test('restore: отказ удаления исходной копии виден, обе копии остаются, диалог не предлагает повторный restore', async () => {
  const first = await launchApp()
  let second: Awaited<ReturnType<typeof launchApp>> | null = null
  try {
    const content = 'flowchart TD\n A-->RECOVERED'
    await setContent(first.page, content)
    const originalId = (await activeTab(first.page)).docId
    const recoveryDir = path.join(first.userData, 'recovery')
    await expect
      .poll(
        async () =>
          JSON.parse(
            await fs.readFile(path.join(recoveryDir, `${originalId}.json`), 'utf8').catch(() => '{}')
          ).content
      )
      .toBe(content)
    await crashApp(first)
    second = await launchApp({ userData: first.userData })
    const pageErrors: string[] = []
    second.page.on('pageerror', (error) => pageErrors.push(error.message))
    await second.app.evaluate((_electron, id) => {
      const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
      const original = fs.promises.rm
      fs.promises.rm = async (...args) => {
        if (String(args[0]).endsWith(`${id}.json`)) {
          fs.promises.rm = original
          throw Object.assign(new Error('EACCES recovery drop'), { code: 'EACCES' })
        }
        return original(...args)
      }
    }, originalId)
    await second.page.getByRole('button', { name: 'Восстановить', exact: true }).click()
    await expect(second.page.locator('.dialog')).toHaveCount(0)
    const tab = await activeTab(second.page)
    expect(tab.content).toBe(content)
    expect(tab.saveState).toBe('dirty')
    await expect(second.page.getByRole('alert')).toContainText('удалить')
    for (const id of [originalId, tab.docId])
      expect(JSON.parse(await fs.readFile(path.join(recoveryDir, `${id}.json`), 'utf8')).content).toBe(
        content
      )
    expect(pageErrors).toEqual([])
    await replaceEditor(second.page, 'flowchart TD\n A-->EDITABLE')
    expect(await save(second.page)).toBe(true)
  } finally {
    if (second) await second.close()
    await first.close()
  }
})

test('Markdown: закрывающий fence отклоняется до editor transaction; Save/Close/recovery видят только принятый текст', async () => {
  const launched = await launchApp({ env: { MDE_E2E_CONFIRM: 'cancel' } })
  const { page, app } = launched
  try {
    const file = path.join(launched.workDir, 'reject.md')
    await fs.writeFile(file, '# title\n```mermaid\nflowchart TD\n```\nfooter')
    await open(page, file)
    await replaceEditor(page, 'flowchart LR')
    await replaceEditor(page, 'flowchart LR\n```\nUNSAVED INPUT')
    await expect(page.getByRole('alert')).toContainText('Markdown')
    await expect(page.locator('.cm-content')).toHaveText('flowchart LR')
    const tab = await activeTab(page)
    expect(tab.saveState).toBe('dirty')
    expect(tab.content).not.toContain('UNSAVED INPUT')
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/index.html'))!
        .webContents.send('menu:command', { command: 'file.closeTab' })
    )
    await expect(page.locator('.cm-content')).toHaveText('flowchart LR')
    await expect
      .poll(
        async () =>
          JSON.parse(
            await fs
              .readFile(path.join(launched.userData, 'recovery', `${tab.docId}.json`), 'utf8')
              .catch(() => '{}')
          ).content
      )
      .toBe(tab.content)
    expect(await save(page)).toBe(true)
    expect(await fs.readFile(file, 'utf8')).toBe(tab.content)
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/index.html'))!
        .webContents.send('menu:command', { command: 'file.closeTab' })
    )
    await expect
      .poll(async () => (await state(page)).tabs.some((item) => item.docId === tab.docId))
      .toBe(false)
  } finally {
    await launched.close()
  }
})

test('язык следующего native Open/Save/Close соответствует немедленному переключению', async () => {
  const launched = await launchApp()
  const { app, page } = launched
  try {
    await setContent(page, 'flowchart TD\n A-->B')
    await app.evaluate(({ dialog }) => {
      delete process.env.MDE_E2E_CONFIRM
      delete process.env.MDE_E2E_SAVE_DIR
      const probe = globalThis as unknown as { dialogTitles: string[] }
      probe.dialogTitles = []
      const capture = (args: unknown[]): void => {
        const options = args.at(-1)
        if (
          !options ||
          typeof options !== 'object' ||
          !('title' in options) ||
          typeof options.title !== 'string'
        )
          throw new Error('Нет title в native dialog options')
        probe.dialogTitles.push(options.title)
      }
      dialog.showOpenDialog = async (...args: unknown[]) => {
        capture(args)
        return { canceled: true, filePaths: [] }
      }
      dialog.showSaveDialog = async (...args: unknown[]) => {
        capture(args)
        return { canceled: true, filePath: '' }
      }
      dialog.showMessageBox = async (...args: unknown[]) => {
        capture(args)
        return { response: 2, checkboxChecked: false }
      }
    })
    for (const [command, title] of [
      ['file.open', 'Open Mermaid / Markdown'],
      ['file.save', 'Save diagram'],
      ['file.closeTab', 'Unsaved changes']
    ]) {
      await app.evaluate(({ BrowserWindow }, command) => {
        const web = BrowserWindow.getAllWindows().find((win) =>
          win.webContents.getURL().endsWith('/index.html')
        )!.webContents
        web.send('menu:command', { command: 'view.language', payload: 'ru' })
        web.send('menu:command', { command: 'view.language', payload: 'en' })
        web.send('menu:command', { command })
      }, command)
      await expect
        .poll(() =>
          app.evaluate(() => (globalThis as unknown as { dialogTitles: string[] }).dialogTitles.at(-1))
        )
        .toBe(title)
    }
  } finally {
    await app
      .evaluate(() => {
        process.env.MDE_E2E_CONFIRM = 'discard'
      })
      .catch(() => undefined)
    await launched.close()
  }
})

test('скрытый editor: mouse scroll, переключение файлов, quit/restart hidden/show сохраняют offsets', async () => {
  const first = await launchApp()
  let second: Awaited<ReturnType<typeof launchApp>> | null = null
  try {
    const files = [path.join(first.workDir, 'hidden-a.mmd'), path.join(first.workDir, 'hidden-b.mmd')]
    const offsets = [480, 320]
    for (const [index, file] of files.entries()) {
      await fs.writeFile(
        file,
        'flowchart TD\n A-->B\n' + Array.from({ length: 180 }, (_, i) => ` %% comment ${i}`).join('\n')
      )
      await open(first.page, file)
      await waitForRender(first.page)
      await settleLayout(first.page)
      await first.page.locator('.cm-scroller').hover()
      await first.page.mouse.wheel(0, offsets[index]!)
      await expect
        .poll(async () =>
          Math.abs(
            (await first.page.locator('.cm-scroller').evaluate((el) => el.scrollTop)) - offsets[index]!
          )
        )
        .toBeLessThanOrEqual(1)
      await settleLayout(first.page)
    }
    await menu(first.app, 'view.toggleEditor')
    await expect(first.page.locator('.cm-scroller')).toBeHidden()
    for (const file of [...files, ...files]) {
      await first.page.getByRole('tab', { name: new RegExp(path.basename(file)) }).click()
      await settleLayout(first.page)
    }
    await first.close({ keepProfile: true, keepFiles: true })
    const saved = JSON.parse(await fs.readFile(path.join(first.userData, 'settings.json'), 'utf8'))
    expect(saved.ui.showEditor).toBe(false)
    for (const [index, file] of files.entries())
      expect(
        Math.abs(
          saved.session.views.find((entry: { path: string }) => entry.path === file).view.scroll.top -
            offsets[index]!
        )
      ).toBeLessThanOrEqual(1)

    second = await launchApp({ userData: first.userData })
    await expect(second.page.locator('.cm-scroller')).toBeHidden()
    for (const file of files) {
      await second.page.getByRole('tab', { name: new RegExp(path.basename(file)) }).click()
      await settleLayout(second.page)
      const tab = await activeTab(second.page)
      const view = await second.page.evaluate(
        (id) =>
          (window as unknown as { __MDE_TEST__: Hooks }).__MDE_TEST__
            .getState()
            .tabs.find((tab) => tab.docId === id)!.view,
        tab.docId
      )
      expect(Math.abs(view.scroll.top - offsets[files.indexOf(file)]!)).toBeLessThanOrEqual(1)
    }
    await menu(second.app, 'view.toggleEditor')
    await expect(second.page.locator('.cm-scroller')).toBeVisible()
    for (const [index, file] of files.entries()) {
      await second.page.getByRole('tab', { name: new RegExp(path.basename(file)) }).click()
      await settleLayout(second.page)
      expect(
        Math.abs((await second.page.locator('.cm-scroller').evaluate((el) => el.scrollTop)) - offsets[index]!)
      ).toBeLessThanOrEqual(1)
    }
  } finally {
    if (second) await second.close()
    await first.close()
  }
})

for (const when of ['running', 'stopped'] as const) {
  test(`Markdown blockIndex: удаление выбранного блока (${when}), restart и Save первого блока`, async () => {
    const first = await launchApp()
    let second: Awaited<ReturnType<typeof launchApp>> | null = null
    try {
      const file = path.join(first.workDir, 'selection.md')
      const remaining = '# Заголовок\r\n\n```mermaid\r\nflowchart TD\r\n A-->B\r\n```\nfooter\r\n'
      await fs.writeFile(file, remaining + '~~~mermaid\nsequenceDiagram\n A->>B: removed\n~~~\n')
      await open(first.page, file)
      await first.page.getByRole('combobox', { name: 'Mermaid-блок' }).selectOption('1')
      await expect(first.page.locator('.cm-content')).toContainText('removed')
      if (when === 'running') {
        await fs.writeFile(file, remaining)
        await expect(first.page.getByRole('combobox', { name: 'Mermaid-блок' })).toHaveValue('0')
        await expect(first.page.locator('.cm-content')).toContainText('flowchart TD')
      }
      await first.close({ keepProfile: true, keepFiles: true })
      const saved = JSON.parse(await fs.readFile(path.join(first.userData, 'settings.json'), 'utf8'))
      expect(saved.session.views.find((entry: { path: string }) => entry.path === file).view.blockIndex).toBe(
        when === 'running' ? 0 : 1
      )
      if (when === 'stopped') await fs.writeFile(file, remaining)
      second = await launchApp({ userData: first.userData })
      await expect(second.page.getByRole('combobox', { name: 'Mermaid-блок' })).toHaveValue('0')
      await expect(second.page.locator('.cm-content')).toHaveAttribute('contenteditable', 'true')
      await expect(second.page.locator('.cm-content')).toContainText('flowchart TD')
      await replaceEditor(second.page, 'flowchart LR\n A-->C\n')
      expect(await save(second.page)).toBe(true)
      expect(await fs.readFile(file, 'utf8')).toBe(
        remaining.replace('flowchart TD\r\n A-->B', 'flowchart LR\r\n A-->C')
      )
      const tab = await activeTab(second.page)
      expect(
        await second.page.evaluate(
          (id) =>
            (window as unknown as { __MDE_TEST__: Hooks }).__MDE_TEST__
              .getState()
              .tabs.find((tab) => tab.docId === id)!.view.blockIndex,
          tab.docId
        )
      ).toBe(0)
    } finally {
      if (second) await second.close()
      await first.close()
    }
  })
}

test('Dismiss скрывает application error; повторная и новая ошибки снова видны', async () => {
  const launched = await launchApp()
  const { app, page } = launched
  try {
    const file = path.join(launched.workDir, 'errors.mmd')
    await fs.writeFile(file, 'flowchart TD\n A-->B')
    await open(page, file)
    await replaceEditor(page, 'flowchart LR\n A-->C')
    await waitForRender(page)
    await app.evaluate(
      (_electron, target) => {
        const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
        const original = fs.promises.rename
        const probe = globalThis as unknown as { saveErrorCode: string }
        probe.saveErrorCode = 'EACCES'
        fs.promises.rename = async (...args) => {
          if (String(args[1]) === target)
            throw Object.assign(new Error(probe.saveErrorCode), { code: probe.saveErrorCode })
          return original(...args)
        }
      },
      await fs.realpath(file)
    )
    expect(await save(page)).toBe(false)
    const panel = page.locator('.error-panel')
    await expect(panel).toBeVisible()
    const firstMessage = await panel.locator('.error-panel__text').textContent()
    await panel.locator('button[aria-label]').click()
    await expect(panel).toHaveCount(0)
    await settleLayout(page)
    await expect(panel).toHaveCount(0)
    expect(await save(page)).toBe(false)
    await expect(panel).toBeVisible()
    await expect(panel.locator('.error-panel__text')).toHaveText(firstMessage!)
    await panel.locator('button[aria-label]').click()
    await expect(panel).toHaveCount(0)
    await app.evaluate(() => {
      ;(globalThis as unknown as { saveErrorCode: string }).saveErrorCode = 'ENOSPC'
    })
    expect(await save(page)).toBe(false)
    await expect(panel).toBeVisible()
    await expect(panel.locator('.error-panel__text')).not.toHaveText(firstMessage!)
  } finally {
    await launched.close()
  }
})

for (const extension of ['mmd', 'md']) {
  test(`hidden history ${extension}: native Undo/show/Redo и Undo/switch/return/Redo сохраняют историю и scroll`, async () => {
    const launched = await launchApp()
    const { app, page, workDir } = launched
    try {
      const body =
        'flowchart TD\n A-->BEFORE\n' + Array.from({ length: 180 }, (_, i) => ` %% comment ${i}\n`).join('')
      const changed = body.replace('BEFORE', 'CHANGED')
      const wrap = (source: string): string =>
        extension === 'md' ? `# title\n\`\`\`mermaid\n${source}\`\`\`\nfooter` : source
      const file = path.join(workDir, `history.${extension}`),
        other = path.join(workDir, 'other.mmd')
      await fs.writeFile(file, wrap(body))
      await fs.writeFile(other, body)
      await open(page, other)
      await open(page, file)
      await replaceEditor(page, changed)
      await settleLayout(page)
      await page.locator('.cm-scroller').evaluate((el) => {
        el.scrollTop = 0
      })
      await page.locator('.cm-scroller').hover()
      await page.mouse.wheel(0, 480)
      await expect.poll(() => page.locator('.cm-scroller').evaluate((el) => el.scrollTop)).toBe(480)
      await settleLayout(page)
      for (const switchTabs of [false, true]) {
        await nativeMenu(app, 'Показать редактор')
        await expect(page.locator('.cm-scroller')).toBeHidden()
        await nativeMenu(app, 'Отменить')
        await expect.poll(async () => (await activeTab(page)).content).toBe(wrap(body))
        if (switchTabs) {
          await page.getByRole('tab', { name: /other\.mmd/ }).click()
          await settleLayout(page)
          await page.getByRole('tab', { name: new RegExp(`history\\.${extension}`) }).click()
          await settleLayout(page)
          await nativeMenu(app, 'Повторить')
          await expect.poll(async () => (await activeTab(page)).content).toBe(wrap(changed))
        }
        await nativeMenu(app, 'Показать редактор')
        await expect(page.locator('.cm-scroller')).toBeVisible()
        await settleLayout(page)
        expect(
          Math.abs((await page.locator('.cm-scroller').evaluate((el) => el.scrollTop)) - 480)
        ).toBeLessThanOrEqual(1)
        if (!switchTabs) await nativeMenu(app, 'Повторить')
        await expect.poll(async () => (await activeTab(page)).content).toBe(wrap(changed))
        // CodeMirror виртуализирует строки: после Redo selection может оказаться в конце файла.
        await settleLayout(page)
        await page.locator('.cm-scroller').evaluate((el) => {
          el.scrollTop = 0
        })
        await expect(page.locator('.cm-content')).toContainText('CHANGED')
        // Redo вправе прокрутить к selection; перед следующим hide задаём пользовательский offset.
        await settleLayout(page)
        await page.locator('.cm-scroller').evaluate((el) => {
          el.scrollTop = 480
        })
        await settleLayout(page)
      }
      expect(await save(page)).toBe(true)
      expect(await fs.readFile(file, 'utf8')).toBe(wrap(changed))
    } finally {
      await launched.close()
    }
  })
}

for (const operation of ['close', 'quit']) {
  test(`повторный ${operation}: recovery drop EACCES после Dismiss снова показывает ошибку`, async () => {
    const launched = await launchApp()
    const { app, page } = launched
    try {
      await replaceEditor(page, 'flowchart TD\n A-->KEPT')
      await waitForRender(page)
      const id = (await activeTab(page)).docId
      await app.evaluate((_electron, id) => {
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
      const panel = page.locator('.error-panel')
      for (let attempt = 0; attempt < 2; attempt++) {
        if (operation === 'quit') await app.evaluate(({ app }) => app.quit())
        else await nativeMenu(app, 'Закрыть вкладку')
        await expect(panel).toBeVisible()
        await expect(panel).toContainText('Не удалось закрыть документы')
        await expect(page.locator('.cm-content')).toHaveAttribute('contenteditable', 'true')
        expect((await activeTab(page)).content).toContain('KEPT')
        await panel.locator('button[aria-label]').click()
        await expect(panel).toHaveCount(0)
      }
      await replaceEditor(page, 'flowchart TD\n A-->EDITABLE')
      expect((await activeTab(page)).content).toContain('EDITABLE')
    } finally {
      await app
        .evaluate(() => (globalThis as unknown as { restoreRm?: () => void }).restoreRm?.())
        .catch(() => undefined)
      await launched.close()
    }
  })
}

test('повторный manual rebind несовместимого формата после Dismiss снова показывает ошибку', async () => {
  const launched = await launchApp()
  const { app, page, workDir } = launched
  try {
    const file = path.join(workDir, 'missing.mmd'),
      invalid = path.join(workDir, 'wrong.md')
    await fs.writeFile(file, 'flowchart TD\n A-->KEPT')
    await fs.writeFile(invalid, '# title\n```mermaid\nflowchart LR\n```\n')
    await open(page, file)
    await fs.rm(file)
    const choose = page.getByRole('button', { name: 'Указать перемещённый файл…' })
    await expect(choose).toBeVisible()
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
    }, invalid)
    const panel = page.locator('.error-panel')
    for (let attempt = 0; attempt < 2; attempt++) {
      await choose.click()
      await expect(panel).toBeVisible()
      await expect(panel).toContainText('Не удалось')
      expect((await activeTab(page)).path).toBe(file)
      expect((await activeTab(page)).content).toBe('flowchart TD\n A-->KEPT')
      await panel.locator('button[aria-label]').click()
      await expect(panel).toHaveCount(0)
    }
    await replaceEditor(page, 'flowchart TD\n A-->EDITABLE')
    expect((await activeTab(page)).content).toContain('EDITABLE')
  } finally {
    await launched.close()
  }
})

for (const extension of ['mmd', 'md']) {
  for (const multiline of [false, true]) {
    test(`hidden cursor ${extension}/${multiline ? 'multiline-switch' : 'inline'}: Undo → Quit без show сохраняет selection`, async () => {
      const first = await launchApp()
      let second: Awaited<ReturnType<typeof launchApp>> | null = null
      try {
        const body =
          'flowchart TD\n' +
          Array.from({ length: 160 }, (_, i) => `%% comment ${i} abcdefghijklmnop\n`).join('')
        const prefix = '# title\r\n```mermaid\nflowchart LR\n```\r\n\n~~~mermaid\r\n'
        const wrap = (source: string): string =>
          extension === 'md' ? prefix + source.replaceAll('\n', '\r\n') + '~~~\nfooter\r\n' : source
        const file = path.join(first.workDir, `cursor.${extension}`),
          other = path.join(first.workDir, 'other-cursor.mmd')
        const cursor = multiline ? { line: 6, column: 2 } : { line: 3, column: 9 }
        const otherCursor = { line: 4, column: 4 }
        const position = async (page: Page, target: { line: number; column: number }): Promise<void> => {
          await page.locator('.cm-content').click()
          await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
          for (let line = 1; line < target.line; line++) await page.keyboard.press('ArrowDown')
          await page.keyboard.press('Home')
          for (let column = 1; column < target.column; column++) await page.keyboard.press('ArrowRight')
          await expect.poll(async () => (await activeTab(page)).cursor).toEqual(target)
          await settleLayout(page)
        }
        await fs.writeFile(file, wrap(body))
        await fs.writeFile(other, body)
        await open(first.page, other)
        await position(first.page, otherCursor)
        await open(first.page, file)
        if (extension === 'md')
          await first.page.getByRole('combobox', { name: 'Mermaid-блок' }).selectOption('1')
        await position(first.page, cursor)
        const offset =
          body
            .split('\n')
            .slice(0, cursor.line - 1)
            .reduce((sum, line) => sum + line.length + 1, 0) +
          cursor.column -
          1
        const inserted = multiline ? '\n'.repeat(20) : 'XYZ'
        await first.page.keyboard.insertText(inserted)
        await expect
          .poll(async () => (await activeTab(first.page)).cursor)
          .toEqual(multiline ? { line: 26, column: 1 } : { line: 3, column: 12 })
        expect((await activeTab(first.page)).content).toBe(
          wrap(body.slice(0, offset) + inserted + body.slice(offset))
        )
        await settleLayout(first.page)
        await first.page.locator('.cm-scroller').evaluate((el) => {
          el.scrollTop = 0
        })
        await first.page.locator('.cm-scroller').hover()
        await first.page.mouse.wheel(0, 480)
        await expect.poll(() => first.page.locator('.cm-scroller').evaluate((el) => el.scrollTop)).toBe(480)
        await settleLayout(first.page)
        await nativeMenu(first.app, 'Показать редактор')
        await expect(first.page.locator('.cm-scroller')).toBeHidden()
        await nativeMenu(first.app, 'Отменить')
        await expect.poll(async () => (await activeTab(first.page)).content).toBe(wrap(body))
        if (multiline) {
          await first.page.getByRole('tab', { name: /other-cursor\.mmd/ }).click()
          await settleLayout(first.page)
          expect((await activeTab(first.page)).cursor).toEqual(otherCursor)
          await first.page.getByRole('tab', { name: new RegExp(`^cursor\\.${extension}`) }).click()
          await settleLayout(first.page)
        }
        await expect(first.page.locator('.cm-scroller')).toBeHidden()
        // Quit без show: никакая видимая layout-фаза не должна исправлять session за тест.
        await first.close({ keepProfile: true, keepFiles: true })
        const saved = JSON.parse(await fs.readFile(path.join(first.userData, 'settings.json'), 'utf8'))
        expect(saved.ui.showEditor).toBe(false)
        const view = saved.session.views.find((entry: { path: string }) => entry.path === file).view
        expect(view.cursor).toEqual(cursor)
        expect(Math.abs(view.scroll.top - 480)).toBeLessThanOrEqual(1)
        if (extension === 'md') expect(view.blockIndex).toBe(1)
        expect(
          saved.session.views.find((entry: { path: string }) => entry.path === other).view.cursor
        ).toEqual(otherCursor)
        expect(await fs.readFile(file, 'utf8')).toBe(wrap(body))

        second = await launchApp({ userData: first.userData })
        await expect(second.page.locator('.cm-scroller')).toBeHidden()
        expect((await activeTab(second.page)).cursor).toEqual(cursor)
        await nativeMenu(second.app, 'Показать редактор')
        await expect(second.page.locator('.cm-scroller')).toBeVisible()
        await settleLayout(second.page)
        expect((await activeTab(second.page)).cursor).toEqual(cursor)
        expect(
          Math.abs((await second.page.locator('.cm-scroller').evaluate((el) => el.scrollTop)) - 480)
        ).toBeLessThanOrEqual(1)
        // Ввод без click/перемещения cursor проверяет реальную selection, а не только session model.
        await second.page.locator('.cm-content').focus()
        await second.page.keyboard.insertText('RESTORED')
        const edited = wrap(body.slice(0, offset) + 'RESTORED' + body.slice(offset))
        expect((await activeTab(second.page)).content).toBe(edited)
        expect(await save(second.page)).toBe(true)
        expect(await fs.readFile(file, 'utf8')).toBe(edited)
      } finally {
        if (second) await second.close()
        await first.close()
      }
    })
  }
}
